"""V16/OS seen from outside: its file system, its program format, and the disk it is delivered with.

The computer never calls anything here. Its kernel (system/kernel.asm) reads and writes the same
structures with its own instructions; docs/SYSTEM.md describes them. This module prepares a disk
before the computer is switched on, and lets the interface show what is on it.
"""

import os
import re
import time
from array import array
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from . import disk as monitor_disk
from . import isa, track
from .assembler import AsmError, Program, assemble
from .compiler import CompileError, compile_vc
from .engine import Machine

ROOT = Path(__file__).resolve().parent.parent
KERNEL_DATA = 0x3000
APP, APP_TOP = 0x4000, 0xEBC0                  # 21,984 words; 0xEBC0-0xEBFF is the reserve of the stack for traps
EXTRA, EXTRA_TOP = 0x2000, 0x3000              # 2,048 words of data for the one program with the flag EXTRA_MEMORY
FS, FAT, DIRECTORY, BLOCKS, DATA, ENTRIES = 960, 961, 968, 1088, 32, 192
MAGIC = "V16FS1"
FOLDER, PROGRAM, TEXT, PICTURE, OTHER, TABLE, RECORDS, SONG = range(1, 9)
KINDS = {"APP": PROGRAM, "TXT": TEXT, "VC": TEXT, "ASM": TEXT, "PIC": PICTURE, "TAB": TABLE, "REC": RECORDS, "SNG": SONG}
LAST = 0xFFFF
CONSOLE, ASK_TO_CLOSE, EXTRA_MEMORY = 1, 2, 4                 # flags of a program
OPEN, FOCUS, CLOSE, SLEEP = 1, 2, 3, 4                        # requests of the front panel
STATES = ("free", "running", "suspended", "waiting", "starting")
READY = 0x10                                                  # PANEL_POST when the self-test has finished
EPOCH = 10957                                                 # days from 1970 to 2000


# ---------------------------------------------------------------- the file system

@dataclass
class Entry:
    number: int
    kind: int
    parent: int
    name: str
    first: int
    length: int
    day: int = 0
    minute: int = 0
    protected: bool = False


class FileSystem:
    """The file system on an image: words of the disk from block `FS` to its end."""

    WORDS = BLOCKS * 256

    def __init__(self, words: list[int] | None = None):
        self.words = list(words) if words else self.empty()
        if len(self.words) != self.WORDS:
            raise ValueError("A file system has 278,528 words")

    @classmethod
    def empty(cls) -> list[int]:
        words = [0] * cls.WORDS
        words[:len(MAGIC)] = map(ord, MAGIC)
        words[256:256 + DATA] = [LAST] * DATA
        words[(DIRECTORY - FS) * 256] = FOLDER
        return words

    @property
    def valid(self) -> bool:
        return "".join(map(chr, self.words[:len(MAGIC)])) == MAGIC

    def _at(self, number: int) -> int:
        return (DIRECTORY - FS) * 256 + 32 * number

    def entry(self, number: int) -> Entry | None:
        e = self.words[self._at(number):self._at(number) + 32]
        if not e[0]:
            return None
        return Entry(number, e[0], e[1], "".join(chr(c) for c in e[2:14] if c), e[14], e[15], e[17], e[18], bool(e[19] & 1))

    def entries(self) -> list[Entry]:
        return [e for n in range(1, ENTRIES) if (e := self.entry(n))]

    def path(self, number: int) -> str:
        parts = []
        while number and len(parts) < 9 and (e := self.entry(number)):
            parts.append(e.name)
            number = e.parent
        return "/" + "/".join(reversed(parts))

    def find(self, path: str) -> Entry | None:
        at = self.entry(0)
        for part in filter(None, path.upper().split("/")):
            at = next((e for e in self.entries() if e.parent == at.number and e.name == part), None)
            if not at:
                return None
        return at

    def chain(self, first: int) -> list[int]:
        out = []
        while DATA <= first < BLOCKS and len(out) < BLOCKS:
            out.append(first)
            first = self.words[256 + first]
        return out

    def content(self, e: Entry) -> list[int]:
        return [w for b in self.chain(e.first) for w in self.words[b * 256:b * 256 + 256]][:e.length]

    def make(self, path: str, kind: int) -> Entry:
        parent_path, _, name = path.upper().rpartition("/")
        if not re.fullmatch(r"[A-Z0-9._-]{1,12}", name):
            raise ValueError("A name has 1 to 12 letters, digits, dots or hyphens")
        parent = self.find(parent_path)
        if not parent or parent.kind != FOLDER:
            parent = self.make(parent_path, FOLDER)
        number = next((n for n in range(1, ENTRIES) if not self.entry(n)), None)
        if number is None:
            raise ValueError("The disk holds at most 191 files and folders")
        now = time.localtime()
        self.words[self._at(number):self._at(number) + 32] = [
            kind, parent.number, *map(ord, name), *[0] * (12 - len(name)), 0, 0, 0,
            int(time.time() // 86400) - EPOCH, now.tm_hour * 60 + now.tm_min, *[0] * 13]
        return self.entry(number)

    def put(self, path: str, words: list[int], protected: bool = False) -> Entry:
        """Write a file, over the old one if there is one."""
        e = self.find(path)
        if e and e.kind == FOLDER:
            raise ValueError("There is a folder with that name")
        e = e or self.make(path, KINDS.get(path.upper().rpartition(".")[2], OTHER))
        for b in self.chain(e.first):
            self.words[256 + b] = 0
        free = [b for b in range(DATA, BLOCKS) if not self.words[256 + b]]
        need = (len(words) + 255) // 256
        if need > len(free):
            raise ValueError("The disk is full")
        for i, b in enumerate(free[:need]):
            self.words[256 + b] = free[i + 1] if i + 1 < need else LAST
            part = words[i * 256:i * 256 + 256]
            self.words[b * 256:b * 256 + 256] = [*part, *[0] * (256 - len(part))]
        at = self._at(e.number)
        self.words[at + 14:at + 16] = [free[0] if need else 0, len(words)]
        self.words[at + 19] = int(protected)
        return self.entry(e.number)

    def remove(self, path: str) -> None:
        """Delete a file, if there is one."""
        if (e := self.find(path)) and e.kind != FOLDER:
            for b in self.chain(e.first):
                self.words[256 + b] = 0
            self.words[self._at(e.number):self._at(e.number) + 32] = [0] * 32

    def check(self) -> list[str]:
        """What is wrong with the structures. Every block must belong to one file, or to none and be free."""
        if not self.valid:
            return ["There is no file system"]
        problems, owner = [], {}
        for e in self.entries():
            parent = self.entry(e.parent)
            if not parent or parent.kind != FOLDER:
                problems.append(f"{e.name} is in no folder")
            blocks = self.chain(e.first)
            if len(blocks) != (e.length + 255) // 256 or (blocks and self.words[256 + blocks[-1]] != LAST):
                problems.append(f"{self.path(e.number)} has {len(blocks)} blocks for {e.length} words")
            for b in blocks:
                if b in owner:
                    problems.append(f"Block {b} is in {owner[b]} and in {e.name}")
                owner[b] = e.name
        lost = [b for b in range(DATA, BLOCKS) if self.words[256 + b] and b not in owner]
        if lost:
            problems.append(f"{len(lost)} blocks belong to no file")
        return problems


# ---------------------------------------------------------------- programs

@dataclass
class App:
    """A program for the disk: where it came from and what it became."""
    source: str               # assembly, also if it was written in VC
    original: str             # what was written
    program: Program
    words: list[int] = field(default_factory=list)            # the whole file, header first
    code: int = 0
    title: str = ""


def meta(source: str, key: str, default: str = "") -> str:
    m = re.search(rf"^\s*(?:;!|//!)\s*{key}\s*:\s*(.+)$", source, re.M | re.I)
    return m[1].strip() if m else default


def build(source: str, name: str = "program", vc: bool | None = None) -> App:
    """Assemble a program (after translating it, if it is VC) and give it a header."""
    original = source
    if vc if vc is not None else "//!" in source or re.search(r"\b(int|void)\s+main\s*\(", source):
        try:
            source = compile_vc(source, name)
        except CompileError as e:
            return App(original, original, Program(errors=[AsmError(e.message, e.line if e.file == name else 1)]))
    first = assemble(source, APP, 0x9000)
    end = max((r.address + 2 * len(r.words) for r in first.rows if r.kind == "code"), default=APP)
    program = assemble(source, APP, end)
    if program.ok:
        last = program.rows[-1]
        if program.vectors:
            program.errors.append(AsmError("A program on the disk cannot use .vector. Store the handler address in the vector table instead", 1))
        elif program.rows[0].address != APP or program.entry != APP:
            program.errors.append(AsmError("A program on the disk must start at 0x4000, so it cannot use .org here", 1))
        elif last.address + 2 * len(last.words) > APP_TOP:
            program.errors.append(AsmError("The program needs more than the 21,984 words between 4000 and EBBF", 1))
    if not program.ok:
        return App(source, original, program)
    memory, code = monitor_disk.image(program)
    size = len(memory)
    while len(memory) > code and not memory[-1]:              # zeros at the end need no place in the file
        memory.pop()
    title = meta(original, "title", name.title())[:16]
    flags = sum(bit for word, bit in (("console", CONSOLE), ("ask", ASK_TO_CLOSE), ("extra", EXTRA_MEMORY)) if word in meta(original, "flags"))
    padded = title + " " * (len(title) % 2)
    packed = [ord(padded[i]) | ord(padded[i + 1]) << 8 for i in range(0, len(padded), 2)]
    header = [0x5631, 1, len(memory), code, size, flags, sum(memory) & 0xFFFF, 0, *packed, *[0] * (8 - len(packed))]
    return App(source, original, program, header + memory, code, title)


def title_of(words: list[int]) -> str:
    return "".join(chr(w & 255) + chr(w >> 8) for w in words[8:16]).replace("\0", "").strip()


def sources() -> dict[str, tuple[str, str]]:
    """Every program of the system: path on the disk -> (file it comes from, its text)."""
    out = {}
    for path in sorted((ROOT / "apps" / "os").glob("*.*")):
        if path.suffix in (".vc", ".asm"):
            text = path.read_text(encoding="utf-8")
            out[f"{meta(text, 'folder', '/PROGRAMS')}/{path.stem.upper()}.APP"] = (path.name, text)
    for name in ("bounce", "lights", "music", "snake", "primes"):
        text = (ROOT / "apps" / f"{name}.asm").read_text(encoding="utf-8")
        out[f"/PROGRAMS/CLASSIC/{name.upper()}.APP"] = (f"{name}.asm", text)
    return out


@lru_cache
def programs() -> dict[str, App]:
    """Every program of the system, built. Raises if one has an error."""
    out = {}
    for path, (file, text) in sources().items():
        app = out[path] = build(text, file, file.endswith(".vc"))
        if not app.program.ok:
            e = app.program.errors[0]
            raise ValueError(f"{file}, line {e.line}: {e.message}")
    return out


def supplied() -> dict[str, list[int]]:
    """The files that belong to the system: its programs, the libraries for the compiler that runs on the V16, and the race tracks."""
    out = {path: app.words for path, app in programs().items()}
    for path in sorted((ROOT / "system" / "lib").glob("*.vc")):
        out[f"/SYSTEM/LIB/{path.name.upper()}"] = [ord(c) for c in path.read_text(encoding="utf-8")]
    for path in sorted((ROOT / "apps" / "tracks").glob("*.txt")):
        out[f"/DATA/{path.stem.upper()}.TRK"] = track.table(path.read_text(encoding="utf-8"))
    return out


# The examples on the disk are written as plain text in apps/files. The formats are those of the programs that open them.

def _song(text: str) -> list[int]:
    first, *lines = text.splitlines()
    _, tempo, _, shape = first.split()
    notes = []
    for note in " ".join(lines).split():
        name, length = note.split("/")
        pitch = 63 if name == "-" else ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"].index(name[:-1]) + 12 * (int(name[-1]) - 3)
        notes.append(pitch << 8 | int(length))
    return [0x534E, int(tempo), int(shape), len(notes), *notes]


def _table(text: str) -> list[int]:
    out = [0x5441]
    for line in text.splitlines():
        cell, content = line.split(" ", 1)
        out += [(int(cell[1:]) - 1) * 12 + ord(cell[0]) - 65, len(content), *map(ord, content)]
    return out


def _records(text: str) -> list[int]:
    rows = [line.split("|") for line in text.splitlines()]
    return [0x5245, len(rows) - 1, *(ord(c) for row in rows for value in row for c in value.ljust(24, "\0"))]


@lru_cache
def original() -> tuple[int, ...]:
    """The file system the computer is delivered with."""
    fs = FileSystem()
    for folder in ("/SYSTEM/BIN", "/SYSTEM/CONFIG", "/PROGRAMS/GAMES", "/PROGRAMS/UTILITIES", "/PROGRAMS/EDITORS", "/PROGRAMS/DEMOS",
                   "/PROGRAMS/CLASSIC", "/DOCUMENTS", "/DRAWINGS", "/DATA", "/TEMP"):
        if not fs.find(folder):
            fs.make(folder, FOLDER)
    for path, words in supplied().items():
        fs.put(path, words, protected=True)
    files = ROOT / "apps" / "files"
    for path in sorted(files.rglob("*.*")) if files.exists() else []:
        text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
        name = "/" + path.relative_to(files).as_posix().upper()
        fs.put(name, {".sng": _song, ".tab": _table, ".rec": _records}.get(path.suffix, lambda t: [ord(c) for c in t])(text))
    return tuple(fs.words)


@lru_cache
def kernel() -> Program:
    program = assemble(kernel_source(), isa.TEXT_BASE, KERNEL_DATA)
    if not program.ok:
        raise ValueError(f"kernel.asm, line {program.errors[0].line}: {program.errors[0].message}")
    end = max(r.address + 2 * len(r.words) for r in program.rows if r.kind == "code")
    if end > EXTRA:                                # the kernel's code may grow up to the extra memory, not into it
        raise ValueError(f"kernel.asm: the code reaches {end:#06x}, past {EXTRA:#06x} where the extra memory begins")
    return program


def kernel_source() -> str:
    return (ROOT / "system" / "kernel.asm").read_text(encoding="utf-8")


# ---------------------------------------------------------------- the running computer

def insert(machine: Machine, words) -> None:
    """Put a disk with this file system into the drive."""
    machine.write_disk(list(words), FS * 256)


def taken_out(machine: Machine) -> list[int]:
    return machine.read_disk(FS * 256, FileSystem.WORDS)


def boot(machine: Machine, seconds: int = 0, day: int = 0) -> None:
    """Switch on with the kernel in memory, as if it were in a ROM."""
    machine.load(kernel())
    machine.set_time(seconds)
    machine.set_date(day)


def processes(machine: Machine) -> dict:
    """The kernel's table of processes. Only read, never written."""
    symbols = kernel().symbols
    table = machine.read(symbols["PROCS"], 128)
    names = ("state", "file", "surface", "parent", "size", "code", "depth", "folder", "flags", "mode", "result", "total", "closing")
    rows = []
    for i in range(8):
        row = dict(zip(names, table[16 * i:16 * i + 16]))
        if row["state"]:
            row["state"] = STATES[row["state"]]
            rows.append({"number": i, **row})
    current = machine.read(symbols["CURRENT"])[0]
    count, what, where, file = machine.read(symbols["NOTES"], 4)
    return {"current": current if current < 8 else None, "list": rows, "crash": {"count": count, "exception": what, "address": where, "file": file}}


# ---------------------------------------------------------------- what stays when everything is switched off

def renewed(words: list[int]) -> list[int]:
    """A kept disk with the programs and libraries of this version. Files of the user and their other programs stay as they are."""
    fs = FileSystem(words)
    if not fs.valid:
        return words
    for path, content in supplied().items():
        e = fs.find(path)
        if e and (not e.protected or fs.content(e) == content):
            continue
        try:
            fs.put(path, content, protected=True)
        except ValueError:                                     # no room: the old one stays
            break
    return fs.words


class Drive:
    """The disk of the computer as a file of this project. Only the file system is kept, not the swap area."""

    def __init__(self, name: str = "disk.img"):
        self.path = Path(os.environ.get("V16_STORAGE") or ROOT / "storage") / name
        self.saved: bytes | None = None

    def load(self) -> list[int]:
        """The kept disk, or a new original one."""
        try:
            data = self.path.read_bytes()
        except OSError:
            data = b""
        if len(data) != 2 * FileSystem.WORDS:
            return list(original())
        self.saved = data
        return renewed(list(array("H", data)))

    def save(self, machine: Machine) -> bool:
        """Keep the file system if it has changed. The old file is replaced only when the new one is complete."""
        data = machine.disk_bytes(FS * 256, FileSystem.WORDS)
        if data == self.saved:
            return False
        self.path.parent.mkdir(parents=True, exist_ok=True)
        new = self.path.with_suffix(".new")
        new.write_bytes(data)
        for attempt in range(5):                               # another program may be looking at the file
            try:
                new.replace(self.path)
                break
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.05)
        self.saved = data
        return True


def settled(machine: Machine) -> None:
    """Run until the kernel is not in the middle of a service, so that the disk can be changed from outside."""
    busy = kernel().symbols["BUSY"]
    marks = set(machine.breakpoints)
    machine.set_breakpoints(set())
    for _ in range(20_000):
        if not machine.read(busy)[0] or machine.state()["status"] != "ready":
            break
        machine.run(20)
    machine.set_breakpoints(marks)


def screen(machine: Machine, surface: int = 0, row: int = 0) -> list[str]:
    """The 24 lines of text on a surface, recognised from its dots, like a person would read them."""
    font = _shapes()
    dots = machine.dots(surface, row, 192)
    lines = []
    for y in range(0, 192, 8):
        line = ""
        for x in range(2, 254, 6):
            cell = [dots[y + j][x + i] for i in range(5) for j in range(8)]
            paper = dots[y][x + 5]
            line += font.get(tuple(c != paper for c in cell), "?")
        lines.append(line.rstrip())
    return lines


@lru_cache
def _shapes() -> dict:
    table = re.findall(r"\{((?:0x..,?){5})\}", (ROOT / "engine" / "font.hpp").read_text())
    shapes = {tuple(bool(int(column, 16) >> j & 1) for column in glyph.split(",") for j in range(8)): chr(32 + i) for i, glyph in enumerate(table)}
    shapes[(True,) * 40] = "#"                                # a filled cell, such as a cursor
    return shapes
