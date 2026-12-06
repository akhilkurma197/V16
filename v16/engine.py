"""Python binding for the C++ engine (engine/capi.cpp)."""

import ctypes as C
import sys
from pathlib import Path

from . import isa
from .assembler import Program
from .build import LIBRARY

u16, u32, u64 = C.c_uint16, C.c_uint32, C.c_uint64
MAX_EVENTS = 24
MAX_LINES = 64

STATUS = ("ready", "halted", "fault")
STOP = ("limit", "halted", "fault", "breakpoint", "device")
INPUTS = ("down", "up", "time", "mouse", "request", "date", "line", "cable")
MOUSE = ("move", "press", "release", "wheel up", "wheel down", "leave")
EVENT_KINDS = ("", "fetch", "decode", "reg_read", "immediate", "alu", "flags", "mem_read",
               "mem_write", "reg_write", "pc", "sp", "trap", "branch", "halt")


class _Pipeline(C.Structure):
    _fields_ = [(n, u64) for n in
                ("cycles", "data_stalls", "control_stalls", "memory_stalls", "execute_stalls")]

    def as_dict(self) -> dict:
        return {name: getattr(self, name) for name, _ in self._fields_}


class _State(C.Structure):
    _fields_ = [
        ("r", u16 * 8), ("pc", u16), ("sp", u16), ("flags", u16), ("ir", u16), ("ext", u16),
        ("status", u16), ("fault", u16), ("fault_address", u16),
        ("instructions", u64), ("cycles", u64), ("mem_reads", u64), ("mem_writes", u64),
        ("cache_hits", u64), ("cache_misses", u64), ("cache_write_backs", u64),
        ("history", u32), ("pad", u32), ("forwarded", _Pipeline), ("stalled", _Pipeline),
    ]


class _Event(C.Structure):
    _fields_ = [(n, u16) for n in ("phase", "kind", "a", "b", "c", "d")]


class _Trace(C.Structure):
    _fields_ = [("pc", u16), ("word", u16), ("ext", u16), ("words", u16), ("count", u16), ("cycles", u16),
                ("pad", u16 * 2), ("stage", u64 * 5), ("events", _Event * MAX_EVENTS)]


class _CacheLine(C.Structure):
    _fields_ = [("block", u32), ("valid", C.c_uint8), ("dirty", C.c_uint8), ("last_used", u32)]    # block: physical address / line


class _Input(C.Structure):
    _fields_ = [("at", u64), ("value", u32), ("kind", u16), ("pad", u16)]


class _Banks(C.Structure):
    """Same layout as Banks in engine/bank.hpp: the MEMORY registers of the memory mapper."""
    _fields_ = [("map", u16 * 16), *((n, u16) for n in ("map_at", "base", "count", "window", "window_b", "kernel_frame", "control"))]


def banks(**registers) -> _Banks:
    """MEMORY registers as after reset, with some changed: map (a dict of logical frame to physical frame), map_at, base,
    count, window, window_b, kernel_frame, control."""
    b = _Banks()
    for f in range(16):
        b.map[f] = f
    b.base, b.count = 16, 1
    for name, value in registers.items():
        if name == "map":
            for f, physical in value.items():
                b.map[f] = physical
        else:
            setattr(b, name, value)
    return b


class _Devices(C.Structure):
    """Same layout as Devices in engine/devices.hpp."""
    _fields_ = [
        ("keys", C.c_uint8 * 16), ("key_count", u16), ("held", u16), ("mode", u16), ("cursor", u16),
        ("period", u16), ("alarm", u16), ("next_alarm", u64), ("midnight", u32),
        ("tone", u16), ("length", u16), ("sounding", u16), ("tone_end", u64), ("disk", u32), ("random", u16),
        ("enable", u16), ("busy", u16), ("code_base", u16), ("code_end", u16), ("inputs", u32),
        ("day", u32), ("volume", u16), ("wave", u16), ("down", u64 * 4), ("ask", u16), ("events", u32 * 16),
        *((n, u16) for n in ("event_count", "lost", "mouse_x", "mouse_y", "buttons", "inside", "event_x", "event_y",
                             "surface", "show_row", "draw_row", "size", "x", "y", "w", "h", "colour", "sx", "sy")),
        ("requests", u16 * 8), ("request_count", u16), ("listen", u16), ("post", u16), ("active", u16),
        ("line", C.c_uint8 * 64), *((n, u16) for n in ("line_count", "line_lost", "line_loop", "line_cable")), ("line_free", u64), *((n, u32) for n in ("line_sent", "scene_shown", "scene_edits")), ("scene_time", u64),
        *((n, u16) for n in ("scene_kind", "scene_at", "scene_page", "scene_mark")),
        ("banks", _Banks),
    ]


class _BusUse(C.Structure):
    _fields_ = [("reads", u64), ("writes", u64), ("address", u16), ("value", u16), ("pc", u16), ("wrote", u16)]


def _open(kind=C.CDLL) -> C.CDLL:
    if not LIBRARY.exists():
        raise SystemExit("The CPU engine is not built yet. Run: python -m v16.build")
    lib = kind(str(LIBRARY))
    cpu = C.c_void_p
    signatures = {
        "create": (cpu, []), "clone": (cpu, [cpu, C.c_int]), "destroy": (None, [cpu]), "clear": (None, [cpu]),
        "load": (None, [cpu, u16, C.POINTER(u16), C.c_int, C.c_int]),
        "set_entry": (None, [cpu, u16]),
        "configure_cache": (None, [cpu, u16, u16, u16]),
        "enable_history": (None, [cpu, C.c_int]),
        "set_breakpoint": (None, [cpu, u16, C.c_int]),
        "step": (C.c_int, [cpu]), "run": (C.c_int, [cpu, u64, C.c_int]), "step_back": (C.c_int, [cpu]),
        "run_cycles": (C.c_int, [cpu, u64, C.c_int]),
        "input": (None, [cpu, C.c_int, u32]), "input_count": (C.c_int, [cpu]),
        "get_inputs": (None, [cpu, C.POINTER(_Input)]), "set_inputs": (None, [cpu, C.POINTER(_Input), C.c_int]),
        "devices": (None, [cpu, C.POINTER(_Devices)]), "is_code": (C.c_int, [cpu, u16]),
        "bus": (None, [cpu, C.POINTER(_BusUse), C.c_int]), "watch": (None, [cpu, u32]),
        "storage": (None, [cpu, C.c_int, C.c_int, C.POINTER(u16), C.c_int]),
        "video": (None, [cpu, C.c_int, C.c_int, C.POINTER(u16)]),
        "line": (None, [cpu, u32, C.c_int, C.POINTER(u16)]),
        "scene": (None, [cpu, C.c_int, C.c_int, C.POINTER(u16)]),
        "state": (None, [cpu, C.POINTER(_State)]),
        "read": (None, [cpu, u16, C.c_int, C.POINTER(u16)]),
        "read_physical": (None, [cpu, u32, C.c_int, C.POINTER(u16)]),
        "frame": (u32, [u16, C.POINTER(_Banks)]), "bank_denied": (C.c_int, [u16, C.c_int, u16, C.POINTER(_Banks)]),
        "ram_bytes": (u32, []),
        "recent": (C.c_int, [cpu, C.c_int, C.POINTER(_Trace)]),
        "cache_lines": (None, [cpu, C.POINTER(_CacheLine)]),
        "alu": (u16, [C.c_uint8, u16, u16, C.POINTER(u16)]),
        "is_valid": (C.c_int, [C.c_uint8]),
    }
    for name, (result, arguments) in signatures.items():
        function = getattr(lib, f"v16_{name}")
        function.restype, function.argtypes = result, arguments
    return lib


lib = _open()
# The same functions, called without letting go of Python's interpreter lock. A call through `lib` releases the lock and
# must take it back afterwards; while another thread of the server runs Python code, that can wait up to 5 ms each time,
# and a frame makes about 30 short calls. Measured: 30 calls took 31 ms at p99 that way, 0.02 ms through `quick`.
# Long work (a run of many cycles, the gate-level hardware) still goes through `lib`, so that other requests go on.
quick = _open(C.PyDLL)
SHORT = 300_000                                       # cycles (about 0.1 s of V16 time) that are run without letting go


class Machine:
    """One V16 computer: CPU, memory, loaded program and breakpoints."""

    def __init__(self, history: bool = True, cache: tuple[int, int, int] = (16, 2, 8)):
        self._cpu = quick.v16_create()
        quick.v16_enable_history(self._cpu, history)
        self.cache = cache
        self.breakpoints: set[int] = set()
        self.program: Program | None = None
        self.reset()

    def __del__(self):
        if getattr(self, "_cpu", None):
            quick.v16_destroy(self._cpu)
            self._cpu = None

    def copy(self, history: bool = False) -> "Machine":
        """A second machine in exactly the same state, with the same history or none."""
        twin = Machine.__new__(Machine)
        twin._cpu = quick.v16_clone(self._cpu, history)
        twin.cache, twin.breakpoints, twin.program = self.cache, set(self.breakpoints), self.program
        return twin

    def enable_history(self) -> None:
        """Start keeping a history, from this moment on."""
        quick.v16_enable_history(self._cpu, True)

    def load(self, program: Program) -> None:
        if not program.ok:
            raise ValueError("cannot load a program that has errors")
        self.program = program
        self.reset()

    def reset(self) -> None:
        """Clear everything and place the loaded program in memory again."""
        quick.v16_clear(self._cpu)
        quick.v16_configure_cache(self._cpu, *self.cache)
        if self.program:
            for row in self.program.rows:
                self._write(row.address, row.words, row.kind == "code")
            for vector, target in self.program.vectors.items():
                self._write(vector * 2, [target], False)
            quick.v16_set_entry(self._cpu, self.program.entry)

    def _write(self, address: int, words: list[int], executable: bool) -> None:
        quick.v16_load(self._cpu, address, (u16 * len(words))(*words), len(words), executable)

    def configure_cache(self, lines: int, ways: int, line_bytes: int) -> None:
        if lines and not (lines in (4, 8, 16, 32, 64) and ways in (1, 2, 4) and line_bytes in (2, 4, 8, 16, 32)):
            raise ValueError("unsupported cache shape")
        self.cache = (lines, ways, line_bytes)
        self.reset()

    def set_breakpoints(self, addresses: set[int]) -> None:
        for address in self.breakpoints ^ addresses:
            quick.v16_set_breakpoint(self._cpu, address, address in addresses)
        self.breakpoints = set(addresses)

    def step(self) -> bool:
        return bool(quick.v16_step(self._cpu))

    def step_back(self) -> bool:
        return bool(quick.v16_step_back(self._cpu))

    def run(self, limit: int = 10_000_000, resume: bool = True) -> str:
        return STOP[(quick if limit <= SHORT // 4 else lib).v16_run(self._cpu, limit, resume)]

    def run_cycles(self, cycles: int, resume: bool = True) -> str:
        return STOP[(quick if cycles <= SHORT else lib).v16_run_cycles(self._cpu, cycles, resume)]

    # -- devices

    def press(self, code: int) -> None:
        """A key goes down. The program sees it from the next instruction."""
        quick.v16_input(self._cpu, INPUTS.index("down"), code)

    def release(self, code: int) -> None:
        quick.v16_input(self._cpu, INPUTS.index("up"), code)

    def set_time(self, seconds: int) -> None:
        """Tell the clock how many seconds have passed since midnight."""
        quick.v16_input(self._cpu, INPUTS.index("time"), seconds)

    def set_date(self, days: int) -> None:
        """Tell the clock how many days have passed since 1 January 2000."""
        quick.v16_input(self._cpu, INPUTS.index("date"), days)

    def mouse(self, event: str, x: int = 0, y: int = 0, button: int = 0) -> None:
        """The mouse is at a dot of the display (0-255, 0-191). Buttons: 1 left, 2 right, 3 middle."""
        quick.v16_input(self._cpu, INPUTS.index("mouse"), x | y << 8 | MOUSE.index(event) << 16 | button << 24)

    def request(self, word: int) -> None:
        """Something was pressed on the front panel."""
        quick.v16_input(self._cpu, INPUTS.index("request"), word)

    def receive(self, data: bytes) -> None:
        """Bytes arrive on the serial line. Those that do not fit into its 64 places are lost."""
        for i in range(0, len(data), 3):
            part = data[i:i + 3]
            quick.v16_input(self._cpu, INPUTS.index("line"), int.from_bytes(part, "little") | len(part) << 24)

    def cable(self, connected: bool, clear: bool) -> None:
        """Is there another computer on the serial line, and does it take bytes now?"""
        quick.v16_input(self._cpu, INPUTS.index("cable"), connected | (connected and clear) << 1)

    def sent(self, since: int) -> bytes:
        """What was sent on the serial line, from byte number `since` on. The last 65,536 bytes are kept."""
        count = min(max(0, self.devices()["line_sent"] - since), 0x10000)
        buffer = (u16 * count)()
        quick.v16_line(self._cpu, self.devices()["line_sent"] - count, count, buffer)
        return bytes(list(buffer))

    def scene(self, at: int = 0, count: int = 256) -> bytes:
        """What the SCENE device shows: the state of the last SCENE_SHOW in words 0 to 255, then the table."""
        buffer = (u16 * count)()
        quick.v16_scene(self._cpu, at, count, buffer)
        return bytes(buffer)

    @property
    def ahead(self) -> bool:
        """After going back in time: things that came from outside will come once more."""
        return self.devices()["inputs"] < quick.v16_input_count(self._cpu)

    @property
    def inputs(self) -> list[tuple[int, str, int]]:
        """Everything that arrived from outside: (instructions executed before it, kind, value)."""
        buffer = (_Input * quick.v16_input_count(self._cpu))()
        quick.v16_get_inputs(self._cpu, buffer)
        return [(i.at, INPUTS[i.kind], i.value) for i in buffer]

    @inputs.setter
    def inputs(self, items: list[tuple[int, str, int]]) -> None:
        buffer = (_Input * len(items))(*(_Input(at, value, INPUTS.index(kind)) for at, kind, value in items))
        quick.v16_set_inputs(self._cpu, buffer, len(items))

    def devices(self) -> dict:
        d = _Devices()
        quick.v16_devices(self._cpu, d)
        mapper = {name: getattr(d.banks, name) for name, _ in _Banks._fields_ if name != "map"} | {"map": list(d.banks.map)}
        return {name: getattr(d, name) for name, _ in _Devices._fields_ if name not in ("keys", "down", "events", "requests", "line", "banks")} | {
            "banks": mapper,
            "keys": list(d.keys[:d.key_count]), "events": list(d.events[:d.event_count]), "requests": list(d.requests[:d.request_count]), "line": list(d.line[:d.line_count]),
            "down": [code for code in range(256) if d.down[code >> 6] >> (code & 63) & 1]}

    def bus(self, clear: bool = False) -> dict[str, dict]:
        """Data accesses for each device, and for memory ("RAM"), since the last clear."""
        buffer = (_BusUse * (len(isa.UNITS) + 1))()
        quick.v16_bus(self._cpu, buffer, clear)
        return {name: {f: getattr(use, f) for f, _ in _BusUse._fields_} | {"wrote": bool(use.wrote)}
                for name, use in zip((*isa.UNITS, "RAM"), buffer)}

    def watch(self, *units: str) -> None:
        """Make run() stop after the next access to one of these devices. None: do not stop."""
        quick.v16_watch(self._cpu, sum(1 << isa.UNITS.index(u) for u in units))

    def read_video(self, surface: int = 0, row: int = 0, rows: int = 192) -> list[int]:
        """Words of the graphics controller's memory, 64 for each row of 256 dots."""
        if not (0 <= surface < isa.SURFACES and 0 <= row and 0 <= rows and row + rows <= 512):
            raise ValueError("outside the video memory")
        buffer = (u16 * (rows * 64))()
        quick.v16_video(self._cpu, surface * isa.SURFACE_WORDS + row * 64, rows * 64, buffer)
        return list(buffer)

    def dots(self, surface: int = 0, row: int = 0, rows: int = 192) -> list[list[int]]:
        """The same as colours, one list for each row."""
        words = self.read_video(surface, row, rows)
        return [[w >> s & 15 for w in words[64 * y:64 * y + 64] for s in (12, 8, 4, 0)] for y in range(rows)]

    def video_bytes(self, surface: int = 0, row: int = 0, rows: int = 192) -> bytes:
        """The same words as two bytes each, low byte first, for the interface."""
        buffer = (u16 * (rows * 64))()
        quick.v16_video(self._cpu, surface * isa.SURFACE_WORDS + min(row, 512 - rows) * 64, rows * 64, buffer)
        return bytes(buffer)

    def disk_bytes(self, at: int, count: int) -> bytes:
        self._check_disk(at, count)
        buffer = (u16 * count)()
        quick.v16_storage(self._cpu, at, count, buffer, False)
        return bytes(buffer)

    def read_disk(self, at: int = 0, count: int = isa.DISK_WORDS) -> list[int]:
        self._check_disk(at, count)
        buffer = (u16 * count)()
        quick.v16_storage(self._cpu, at, count, buffer, False)
        return list(buffer)

    def write_disk(self, words: list[int], at: int = 0) -> None:
        """Change the disk from outside, as if another one were put in."""
        self._check_disk(at, len(words))
        quick.v16_storage(self._cpu, at, len(words), (u16 * len(words))(*words), True)

    @staticmethod
    def _check_disk(at: int, count: int) -> None:
        if at < 0 or count < 0 or at + count > isa.DISK_WORDS:
            raise ValueError("outside the disk")

    def read(self, address: int, count: int = 1) -> list[int]:
        """Words from a 16-bit address, as the CPU sees them now (through the bank mapper)."""
        buffer = (u16 * count)()
        quick.v16_read(self._cpu, address, count, buffer)
        return list(buffer)

    def read_physical(self, address: int, count: int = 1) -> list[int]:
        """Words of the 4 MB RAM from a physical address (docs/MEMORY_BANKS.md), whatever is mapped. 0 past the RAM."""
        buffer = (u16 * count)()
        quick.v16_read_physical(self._cpu, address, count, buffer)
        return list(buffer)

    def state(self) -> dict:
        s = _State()
        quick.v16_state(self._cpu, s)
        out = {name: getattr(s, name) for name, _ in _State._fields_ if name not in ("r", "pad", "forwarded", "stalled")}
        out["r"] = list(s.r)
        out["status"] = STATUS[s.status]
        out["fault_name"] = ""
        if out["status"] == "fault":
            out["fault_name"] = ("Double fault: the stack is full or has no RAM under it, and no trap can be entered"
                                 if s.fault == isa.DOUBLE_FAULT
                                 else isa.VECTOR_NAMES.get(s.fault, f"Interrupt {s.fault}"))
        out["forwarded"], out["stalled"] = s.forwarded.as_dict(), s.stalled.as_dict()
        return out

    def recent(self, count: int = 1, skip: int = 0) -> list[dict]:
        """The latest executed instructions, newest first."""
        out, t = [], _Trace()
        for age in range(skip, skip + count):
            if not quick.v16_recent(self._cpu, age, t):
                break
            out.append({
                "pc": t.pc, "word": t.word, "ext": t.ext, "words": t.words, "cycles": t.cycles,
                "text": isa.disassemble(t.word, t.ext) if t.words else "device interrupt", "stage": list(t.stage),
                "events": [{"phase": e.phase, "kind": EVENT_KINDS[e.kind], "a": e.a, "b": e.b, "c": e.c, "d": e.d}
                           for e in t.events[:t.count]],
            })
        return out

    def cache_lines(self) -> list[dict]:
        buffer = (_CacheLine * MAX_LINES)()
        quick.v16_cache_lines(self._cpu, buffer)
        return [{"address": line.block * self.cache[2], "valid": bool(line.valid), "dirty": bool(line.dirty)}
                for line in buffer[:self.cache[0]]]

    def check_expectations(self) -> list[dict]:
        """Compare the machine with the program's ';! expect' lines."""
        results = []
        for item in self.program.meta["expect"] if self.program else []:
            target = item["target"]
            actual = self.read(target)[0] if isinstance(target, int) else self.state()["r"][int(target[1])]
            name = f"[0x{target:04X}]" if isinstance(target, int) else target
            results.append({"name": name, "expected": item["value"], "actual": actual,
                            "ok": actual == item["value"]})
        return results


def compare(program: Program, cache: tuple[int, int, int], limit: int = 20_000_000) -> dict:
    """Run one program under four processor organisations and collect the costs."""
    shape = cache if cache[0] else (16, 2, 8)
    designs, stop = [], ""
    for label, config in (("no cache", (0, 2, 8)), ("cache", shape)):
        machine = Machine(history=False, cache=config)
        machine.load(program)
        stop = machine.run(limit)
        s = machine.state()
        runs = [(f"Multi-cycle, {label}", s["cycles"])]
        if label == "cache":
            runs += [("Pipeline, cache, stalls only", s["stalled"]["cycles"]),
                     ("Pipeline, cache, forwarding", s["forwarded"]["cycles"])]
        designs += [{"name": name, "cycles": cycles, "cpi": cycles / max(1, s["instructions"])}
                    for name, cycles in runs]
    return {"instructions": s["instructions"], "stop": stop, "designs": designs,
            "hits": s["cache_hits"], "misses": s["cache_misses"]}


DEVICE_FRAME = 0x10000


def frame(address: int, registers: _Banks) -> int:
    """The engine's memory mapper: the physical frame of a 16-bit address (up to 13 bits: 4,096 and above do not exist),
    DEVICE_FRAME for 0xF000-0xFFFF."""
    return quick.v16_frame(address, C.byref(registers))


def bank_denied(address: int, write: bool, pc: int, registers: _Banks) -> bool:
    """Whether the mapper refuses this LOAD or STORE to an instruction fetched at `pc` (exception 10)."""
    return bool(quick.v16_bank_denied(address, write, pc, C.byref(registers)))


def ram_bytes() -> int:
    return quick.v16_ram_bytes()
