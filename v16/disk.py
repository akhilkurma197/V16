"""Files on the V16 disk, as laid out in docs/COMPUTER.md, and the disk the computer starts with."""

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from . import isa
from .assembler import AsmError, Program, assemble
from .engine import Machine

ROOT = Path(__file__).resolve().parent.parent
SLOT_WORDS = 4096
MONITOR_WORDS = 0x10000      # the part of the disk with this layout; the rest belongs to the operating system (v16/system.py)
FREE, PROGRAM, TEXT = range(3)
COMMANDS = ("HELP", "FILES", "TYPE", "DELETE", "DEVICES", "MEM", "DUMP", "TIME", "CLS", "REBOOT")


@dataclass(frozen=True)
class File:
    name: str
    kind: int
    words: tuple[int, ...]
    code: int = 0            # words at the start that are code


def assemble_app(source: str) -> Program:
    """Assemble a program for the disk: code at 0x4000, its data directly after the code."""
    first = assemble(source, isa.APP_BASE, 0x8000)
    end = max((r.address + 2 * len(r.words) for r in first.rows if r.kind == "code"), default=isa.APP_BASE)
    program = assemble(source, isa.APP_BASE, end)
    if program.ok:
        if program.vectors:
            program.errors.append(AsmError("A program on the disk cannot use .vector. Store the handler address in the vector table instead", 1))
        elif program.rows[0].address != isa.APP_BASE or program.entry != isa.APP_BASE:
            program.errors.append(AsmError("A program on the disk must start at 0x4000, so it cannot use .org here", 1))
        elif program.rows[-1].address + 2 * len(program.rows[-1].words) > isa.APP_BASE + 2 * isa.APP_WORDS:
            program.errors.append(AsmError(f"The program is larger than the {isa.APP_WORDS} words a file can hold", 1))
    return program


def image(program: Program) -> tuple[list[int], int]:
    """Memory contents of an assembled app and the number of words that are code."""
    words = [0] * ((program.rows[-1].address - isa.APP_BASE) // 2 + len(program.rows[-1].words))
    code = 0
    for row in program.rows:
        at = (row.address - isa.APP_BASE) // 2
        words[at:at + len(row.words)] = row.words
        if row.kind == "code":
            code = at + len(row.words)
    return words, code


def clean_name(name: str) -> str:
    name = name.strip().upper()
    if not (1 <= len(name) <= 8 and name.isascii() and name.replace("-", "").isalnum()):
        raise ValueError("A file name has 1 to 8 letters, digits or hyphens")
    return name


def files(disk: list[int]) -> dict[int, File]:
    """The files on a disk, by slot."""
    out = {}
    for slot in range(1, 16):
        entry = disk[16 * slot:16 * slot + 16]
        if entry[8]:
            name = "".join(chr(c) for c in entry[:8] if c)
            start = slot * SLOT_WORDS
            out[slot] = File(name, entry[8], tuple(disk[start:start + entry[9]]), entry[10])
    return out


def put(disk: list[int], file: File) -> int:
    """Write a file into the first free slot, or over the one with the same name."""
    if len(file.words) > SLOT_WORDS:
        raise ValueError("A file holds at most 4096 words")
    there = files(disk)
    slot = next((s for s, f in there.items() if f.name == file.name), None) \
        or next((s for s in range(1, 16) if s not in there), None)
    if slot is None:
        raise ValueError("The disk has no free file. Delete one first")
    name = [ord(c) for c in file.name]
    disk[16 * slot:16 * slot + 16] = [*name, *[0] * (8 - len(name)), file.kind, len(file.words), file.code, 0, 0, 0, 0, 0]
    start = slot * SLOT_WORDS
    disk[start:start + SLOT_WORDS] = [*file.words, *[0] * (SLOT_WORDS - len(file.words))]
    return slot


def app_sources() -> dict[str, str]:
    """Source text of each program on the original disk, by file name."""
    return {p.stem.upper(): p.read_text(encoding="utf-8") for p in sorted((ROOT / "apps").glob("*.asm"))}


@lru_cache
def original() -> tuple[int, ...]:
    """The disk the computer is delivered with: every program in apps/ and every text in apps/*.txt."""
    disk = [0] * MONITOR_WORDS
    disk[0:8] = [ord(c) for c in "V16 DISK"]
    for name, source in app_sources().items():
        program = assemble_app(source)
        if not program.ok:
            raise ValueError(f"{name}: line {program.errors[0].line}: {program.errors[0].message}")
        words, code = image(program)
        put(disk, File(clean_name(name), PROGRAM, tuple(words), code))
    for path in sorted((ROOT / "apps").glob("*.txt")):
        text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
        put(disk, File(clean_name(path.stem), TEXT, tuple(map(ord, text))))
    return tuple(disk)


@lru_cache
def original_images() -> dict[str, tuple[int, ...]]:
    """The code words of each program on the original disk, to recognise it in memory."""
    return {f.name: f.words[:f.code] for f in files(list(original())).values() if f.kind == PROGRAM}


def monitor_source() -> str:
    return (ROOT / "system" / "monitor.asm").read_text(encoding="utf-8")


def boot(machine: Machine, seconds: int = 0, new_disk: bool = False) -> None:
    """Switch the computer on: monitor in memory, the disk in place, the clock set."""
    if new_disk or not any(machine.read_disk(0, 8)):
        machine.write_disk(list(original()))
    machine.load(assemble(monitor_source()))
    machine.set_time(seconds)


def screen(machine: Machine) -> list[str]:
    """Text memory as 16 lines."""
    cells = machine.read(0xFC00, 512)
    text = "".join(chr(c & 0x7F) if 32 <= c & 0x7F < 127 else " " for c in cells)
    return [text[i:i + 32].rstrip() for i in range(0, 512, 32)]
