"""Local web server: connects the interface to the assembler and the CPU engine.

    python -m v16.server        then open http://127.0.0.1:8016
"""

import threading
import time
from collections import OrderedDict, deque
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import builder, disk, isa
from . import waves as waveforms
from .assembler import Program, assemble
from .engine import Machine, compare
from .hardware import Cell, Custom, Hardware, circuit, circuit_names
from .hardware import settle as circuit_settle

ROOT = Path(__file__).resolve().parent.parent
PORT = 8016
MEMORY_WINDOW = 128      # words
LOG_LENGTH = 24
LOCKSTEP_LIMIT = 100_000   # instructions, about seven seconds
ALONE_LIMIT = 10_000      # instructions a broken board may run by itself
SECOND = 2_400_000         # clock cycles

app = FastAPI(title="V16")


# ---------------------------------------------------------------- sessions

class Session:
    """Each browser tab drives its own machine."""

    def __init__(self):
        self.machine = Machine()
        self.hardware = Hardware()                           # the board on screen, with its faults
        self.healthy = Hardware()                            # the standard board, right in everything
        self.unbroken = Hardware()                           # the board on screen without its faults
        self.faults: list[tuple[int, int, bool]] = []
        self.adder: str | Cell = "ripple"                    # in the ALU of the board on screen
        self.wrong = False                                   # that adder gives wrong sums
        self.fitted = 0                                      # how often an adder was installed
        self.circuits: dict[str, Custom] = {}                # the user's own
        self.lock = threading.Lock()
        self.saved: deque[Machine] = deque(maxlen=90)        # the machine once a second, to go back in time
        self.newest = 0                                      # instructions recorded, also after stepping back from there
        self.take = 0                                        # number of the recording
        self.computer = False                                # the monitor was started, not a single program
        self.images = dict(disk.original_images())           # programs we can recognise in memory
        self.sources = {"MONITOR": disk.monitor_source(), **disk.app_sources()}

    def board(self) -> Hardware:
        """Another board with the same adder and faults, free to run away from the one on screen."""
        twin = Hardware()
        twin.install_adder(self.adder)
        twin.set_faults(self.faults)
        return twin

    def replay(self, back: int) -> dict | None:
        """An instruction as the board on screen executes it, and as a healthy one does if they may differ."""
        steps = self.steps(self.machine, back, 1)
        return steps[0] if steps and back <= self.machine.state()["history"] else None

    def steps(self, machine: Machine, back: int, keep: int) -> list[dict]:
        steps = self.hardware.replay(machine, back, keep)
        if self.faults or self.wrong:
            for step, healthy in zip(steps, self.healthy.replay(machine, back, keep)):
                step["healthy"] = healthy["cycles"]
        for step, trace in zip(steps, reversed(machine.recent(len(steps), back - len(steps)))):
            step["text"] = trace["text"]
        return steps

    def record(self, first: int, end: int) -> list[dict]:
        """Instructions first + 1 to end of the recording, as the board on screen executes them."""
        machine, now = self.machine, self.machine.state()["instructions"]
        if end > now:                                        # stepped back: the rest will happen again
            machine = machine.copy(history=True)
            machine.set_breakpoints(set())
            machine.run(end - now)
            now = end
        return self.steps(machine, now - first, end - first)

    def install(self, adder: str | Cell) -> None:
        """Change the adder. The ALU gets new wires, so its broken ones are gone."""
        self.hardware.install_adder(adder)
        self.unbroken.install_adder(adder)
        self.wrong = builder.facts(adder)["wrong"] > 0
        alu = next(i for i, p in enumerate(self.hardware.describe()["parts"]) if p["name"] == "alu")
        self.faults = [f for f in self.faults if f[0] != alu]
        self.adder = adder
        self.fitted += 1
        if isinstance(adder, Cell):
            self.circuits["full_adder_installed"] = Custom(adder)

    def forget(self) -> None:
        """What was recorded after the present moment is no longer what will happen."""
        self.newest = 0
        self.take += 1

    def recording(self) -> tuple[int, int]:
        """The instructions that can be looked at again: after the first number, up to the second."""
        state = self.machine.state()
        return state["instructions"] - state["history"], max(self.newest, state["instructions"])

    def seek(self, instructions: int) -> None:
        """Go to the moment when so many instructions had been executed."""
        machine = self.machine
        marks, machine.breakpoints = set(machine.breakpoints), machine.breakpoints
        machine.set_breakpoints(set())
        while machine.state()["instructions"] > instructions and machine.step_back():
            pass
        ahead = instructions - machine.state()["instructions"]
        if ahead > 0:
            machine.run(ahead)
        machine.set_breakpoints(marks)

    def boot(self, new_disk: bool = False) -> None:
        now = time.localtime()
        self.saved.clear()
        self.forget()
        disk.boot(self.machine, now.tm_hour * 3600 + now.tm_min * 60 + now.tm_sec, new_disk)
        self.computer = True

    def run(self, cycles: int, resume: bool) -> str:
        """Run, keeping a copy of the machine for every second of its time."""
        now = self.machine.state()["cycles"]
        while self.saved and self.saved[-1].state()["cycles"] > now:       # stepped back or started again
            self.saved.pop()
        if not self.saved or now - self.saved[-1].state()["cycles"] >= SECOND:
            self.saved.append(self.machine.copy())
        return self.machine.run_cycles(cycles, resume)

    def rewind(self, seconds: float) -> None:
        """Go back in time: take the last copy before that moment and run it up to there with the same keys."""
        target = max(0, self.machine.state()["cycles"] - int(seconds * SECOND))
        while len(self.saved) > 1 and self.saved[-1].state()["cycles"] > target:
            self.saved.pop()
        if not self.saved:
            return
        past = self.saved[-1].copy()
        past.enable_history()
        past.inputs = self.machine.inputs
        past.set_breakpoints(set())
        past.run_cycles(max(0, target - past.state()["cycles"]))
        past.set_breakpoints(self.machine.breakpoints)
        self.machine = past
        self.forget()

    def program(self) -> str:
        """Name of the program the computer is executing, found by comparing memory with the files we know."""
        if not self.computer:
            return ""
        d = self.machine.devices()
        size = (d["code_end"] - d["code_base"]) // 2
        if size <= 0:
            return "MONITOR"
        code = tuple(self.machine.read(d["code_base"], size))
        return next((name for name, words in self.images.items() if words == code), "PROGRAM")


_sessions: OrderedDict[str, Session] = OrderedDict()
_sessions_lock = threading.Lock()


def current_session(x_session: Annotated[str, Header(max_length=64)] = "default") -> Session:
    with _sessions_lock:
        session = _sessions.pop(x_session, None) or Session()
        _sessions[x_session] = session
        while len(_sessions) > 16:
            _sessions.popitem(last=False)
        return session


Current = Annotated[Session, Depends(current_session)]


# ---------------------------------------------------------------- requests and replies

class Source(BaseModel):
    source: str = Field(max_length=200_000)


class View(BaseModel):
    """What the interface currently shows, sent with every command."""
    memory: int = Field(0x2000, ge=0, le=0xFFFE)
    trace: bool = False      # also execute the latest instruction in the hardware model


class Settle(BaseModel):
    """Input values of one hardware part, or of a library circuit, one list for each moment."""
    part: int = -1
    circuit: str = ""
    unbroken: bool = False   # the part as it would be without stuck wires
    sets: list[list[Annotated[int, Field(ge=0, lt=2**64)]]] = Field(min_length=1, max_length=64)


class Past(BaseModel):
    """An instruction that has finished: 1 is the latest."""
    back: int = Field(1, ge=1, le=LOG_LENGTH)


class Frame(BaseModel):
    """Let the computer run for a while, after some keys went down or up."""
    cycles: int = Field(0, ge=0, le=24_000_000)
    keys: list[tuple[bool, Annotated[int, Field(ge=1, le=255)]]] = Field([], max_length=64)      # (down, code)
    resume: bool = True
    watch: list[str] = Field([], max_length=len(isa.UNITS))
    trace: bool = False


class Faults(View):
    """Wires held at 0 or 1: (part, node, value). Part -1 is a register bit, node = register * 16 + bit."""
    faults: list[tuple[int, int, bool]] = Field(max_length=8)


class Drawing(BaseModel):
    """Gates as (type, wire, wire). Wires are numbered: inputs first, then each gate's output."""
    stage: Literal["half", "full"]
    gates: list[tuple[Literal["NOT", "AND", "OR", "XOR", "NAND", "NOR", "XNOR"], int | None, int | None]] = Field(max_length=builder.LIMIT)
    outs: tuple[int | None, int | None]

    def drawing(self) -> builder.Drawing:
        return builder.Drawing(self.stage, tuple(self.gates), self.outs)


class Adders(BaseModel):
    own: Drawing | None = None


class Adder(View):
    adder: Literal["ripple", "lookahead"] | Drawing


class Boot(View):
    new_disk: bool = False


class Rewind(View):
    seconds: float = Field(5, gt=0, le=90)


class Install(Source):
    name: str = Field(max_length=32)


class Check(Source):
    here: bool = False       # from the present state of this session's machine, not from the start of the source


class Diagnose(View, Check):
    pass


class Coverage(Check):
    part: int


class Seek(View):
    instructions: int = Field(ge=0)


class Waves(BaseModel):
    """Instructions first + 1 to first + count."""
    first: int = Field(ge=0)
    count: int = Field(ge=1, le=256)


class Find(BaseModel):
    """The next or previous change of a channel, from a clock cycle of an instruction."""
    kind: str
    index: int = Field(0, ge=0, le=0xFFFF)
    instruction: int = Field(ge=0)
    cycle: int = Field(ge=0)
    forward: bool


class Run(View):
    limit: int = Field(1, ge=1, le=2_000_000)
    resume: bool = True


class Load(View, Source):
    pass


class Breakpoints(BaseModel):
    addresses: list[int] = Field(max_length=4096)


class CacheShape(View):
    lines: int
    ways: int
    line_bytes: int


def describe(program: Program) -> dict:
    return {
        "errors": [e.as_dict() for e in program.errors],
        "rows": [vars(row) for row in program.rows],
        "symbols": program.symbols,
        "vectors": program.vectors,
        "entry": program.entry,
        "meta": program.meta,
    }


def look(session: Session) -> dict:
    """What somebody in front of the computer sees, and the state of each device."""
    machine = session.machine
    d = machine.devices()
    cycles = machine.state()["cycles"]
    return {
        "program": session.program(),
        "picture": "".join(f"{w & 15:x}" for w in machine.read(0xF000, 1024)),
        "text": "".join(f"{w:04x}" for w in machine.read(0xFC00, 512)),
        "playing": max(0, d["tone_end"] - cycles) // 2400 if d["sounding"] else 0,
        "devices": d,
        "bus": machine.bus(clear=True),       # since the last reply
    }


def snapshot(session: Session, view: View, **extra) -> dict:
    machine = session.machine
    state = machine.state()
    session.newest = max(session.newest, state["instructions"])
    memory = min(view.memory & 0xFFF0, isa.MEMORY_SIZE - 2 * MEMORY_WINDOW)
    stack = max(0, state["sp"])
    return {
        "state": state,
        "log": machine.recent(LOG_LENGTH),
        "memory": {"base": memory, "words": machine.read(memory, MEMORY_WINDOW)},
        "stack": machine.read(stack, max(0, min(64, (isa.STACK_TOP - stack) // 2))),
        "cache": {"shape": machine.cache, "lines": machine.cache_lines()},
        "checks": machine.check_expectations() if state["status"] == "halted" else [],
        "hardware": session.replay(1) if view.trace else None,
        "faults": session.faults,
        "adder": {"kind": "own" if isinstance(session.adder, Cell) else session.adder, "fitted": session.fitted, "wrong": session.wrong},
        "recorded": [*session.recording(), session.take],
        "computer": look(session),
        **extra,
    }


# ---------------------------------------------------------------- endpoints

@app.get("/api/programs")
def programs() -> list[dict]:
    out = []
    for path in sorted((ROOT / "programs").glob("*.asm")):
        out.append(sample(path.stem, path.read_text(encoding="utf-8"), "processor"))
    out += [sample(name, source, "devices") for name, source in disk.app_sources().items() if ";! needs: monitor" not in source]
    return out


def sample(name: str, source: str, group: str) -> dict:
    meta = assemble(source).meta
    return {"name": name, "title": meta["title"] or name, "about": meta["about"], "source": source, "group": group}


@app.get("/api/isa")
def instruction_set() -> list[dict]:
    return [{"name": op.name, "code": op.code, "usage": op.usage} for op in isa.OPS.values()]


@app.post("/api/assemble")
def assemble_source(body: Source) -> dict:
    return describe(assemble(body.source))


@app.post("/api/load")
def load(body: Load, session: Current) -> dict:
    program = assemble(body.source)
    if not program.ok:
        raise HTTPException(422, "The program has errors")
    with session.lock:
        session.machine.load(program)
        session.computer = False
        session.forget()
        session.saved.clear()
        return snapshot(session, body)


@app.post("/api/view")
def view(body: View, session: Current) -> dict:
    with session.lock:
        return snapshot(session, body)


@app.post("/api/step")
def step(body: View, session: Current) -> dict:
    with session.lock:
        moved = session.machine.step()
        return snapshot(session, body, moved=moved)


@app.post("/api/back")
def back(body: View, session: Current) -> dict:
    with session.lock:
        moved = session.machine.step_back()
        return snapshot(session, body, moved=moved)


@app.post("/api/past")
def past(body: Past, session: Current) -> dict:
    """Execute an earlier instruction again in the hardware model, from the state saved before it."""
    with session.lock:
        step = session.replay(body.back)
    if step is None:
        raise HTTPException(422, "That instruction is no longer saved")
    return step


@app.post("/api/seek")
def seek(body: Seek, session: Current) -> dict:
    """Move the whole computer to another moment of the recording."""
    with session.lock:
        first, last = session.recording()
        if not first <= body.instructions <= last:
            raise HTTPException(422, "That moment is not in the recording")
        session.seek(body.instructions)
        return snapshot(session, body)


@app.post("/api/waves")
def waves(body: Waves, session: Current) -> dict:
    """Every signal in every clock cycle of some recorded instructions."""
    with session.lock:
        first, last = session.recording()
        begin, end = max(first, body.first), min(last, body.first + body.count)
        return {"first": begin, "steps": session.record(begin, end) if begin < end else []}


@app.post("/api/find")
def find(body: Find, session: Current) -> dict | None:
    """Where a signal changed before or after a moment, anywhere in the recording."""
    with session.lock:
        first, last = session.recording()
        here = (body.instruction, body.cycle)
        at = body.instruction - 1 if body.forward else min(last, body.instruction)
        size = 16                                            # instructions at a time
        while first <= at < last if body.forward else at > first:
            # One more instruction before the block says what the signal was when the block began.
            begin, end = (at, min(last, at + size)) if body.forward else (max(first, at - size), at)
            lead = max(first, begin - 1)
            try:
                found = [(lead + s + 1, c) for s, c in waveforms.changes(session.record(lead, end), body.kind, body.index)]
            except (ValueError, IndexError):
                raise HTTPException(422, "There is no such channel") from None
            found = [f for f in found if f[0] > begin and (f > here if body.forward else f < here)]
            if found:
                instruction, cycle = found[0] if body.forward else found[-1]
                return {"instruction": instruction, "cycle": cycle}
            at, size = end if body.forward else begin, min(512, size * 2)
    return None


@app.get("/api/vcd")
def vcd(session: Current) -> Response:
    """The last thousand recorded instructions for another waveform viewer."""
    with session.lock:
        first, last = session.recording()
        text = waveforms.vcd(session.hardware.describe(), session.record(max(first, last - 1000), last))
    return Response(text, media_type="text/plain")


@app.post("/api/run")
def run(body: Run, session: Current) -> dict:
    with session.lock:
        stop = session.machine.run(body.limit, body.resume)
        return snapshot(session, body, stop=stop)


@app.post("/api/reset")
def reset(body: View, session: Current) -> dict:
    with session.lock:
        session.boot() if session.computer else session.machine.reset()
        session.forget()
        session.saved.clear()
        return snapshot(session, body)


@app.post("/api/breakpoints")
def breakpoints(body: Breakpoints, session: Current) -> dict:
    if any(not 0 <= a < isa.MEMORY_SIZE for a in body.addresses):
        raise HTTPException(422, "A breakpoint address is outside memory")
    with session.lock:
        session.machine.set_breakpoints(set(body.addresses))
    return {"count": len(body.addresses)}


@app.post("/api/cache")
def cache(body: CacheShape, session: Current) -> dict:
    with session.lock:
        try:
            session.machine.configure_cache(body.lines, body.ways, body.line_bytes)
            session.forget()
            if session.computer:
                session.boot()
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
        return snapshot(session, body)


@app.get("/api/hardware")
def hardware(session: Current) -> dict:
    """Structure of the hardware model: parts, gates, registers and states."""
    with session.lock:
        info = session.hardware.describe()
        fitted = session.circuits["full_adder_installed"].info if isinstance(session.adder, Cell) else None
    placed = {c["name"] for c in info["circuits"]}
    library = [circuit(name) for name in circuit_names() if name not in placed]
    if fitted:
        library.append(fitted | {"name": "full_adder_installed"})
    return info | {"own_adder": bool(fitted), "library": library, "standard_alu": circuit("alu")}


@app.post("/api/settle")
def settle(body: Settle, session: Current) -> dict:
    """Unit-delay simulation of one part as its inputs change."""
    with session.lock:
        try:
            if body.circuit:
                return circuit_settle(session.circuits.get(body.circuit, body.circuit), *body.sets)
            return (session.unbroken if body.unbroken else session.hardware).settle(body.part, *body.sets)
        except (KeyError, ValueError, IndexError):
            raise HTTPException(422, "Those are not inputs of a hardware part") from None


# ---------------------------------------------------------------- the computer

@app.post("/api/boot")
def boot(body: Boot, session: Current) -> dict:
    """Switch the computer on."""
    with session.lock:
        session.boot(body.new_disk)
        return snapshot(session, body)


@app.post("/api/frame")
def frame(body: Frame, session: Current) -> dict:
    """The fast path while the computer runs: keys in, time passes, screen out."""
    if not set(body.watch) <= set(isa.UNITS):
        raise HTTPException(422, "There is no such device")
    with session.lock:
        machine = session.machine
        for down, code in body.keys:
            machine.press(code) if down else machine.release(code)
        if body.keys:
            session.forget()                                 # from here on things may happen differently
        machine.watch(*body.watch)
        stop = session.run(body.cycles, body.resume) if body.cycles else ""
        machine.watch()
        return {"state": machine.state(), "stop": stop, **look(session)}


@app.post("/api/rewind")
def rewind(body: Rewind, session: Current) -> dict:
    """Go back some seconds. Keys pressed since then are pressed again, until a new one is."""
    with session.lock:
        session.rewind(body.seconds)
        return snapshot(session, body)


@app.get("/api/computer")
def computer(session: Current) -> list[dict]:
    """The programs on the disk and the monitor, each assembled for the address it runs at."""
    with session.lock:
        sources = dict(session.sources)
    out = []
    for name, source in sources.items():
        program = assemble(source) if name == "MONITOR" else disk.assemble_app(source)
        out.append({"name": name, "source": source, "assembly": describe(program)})
    return out


@app.get("/api/disk")
def directory(session: Current) -> list[dict]:
    with session.lock:
        there = disk.files(session.machine.read_disk(0, disk.MONITOR_WORDS))
    return [{"slot": slot, "name": f.name, "kind": "program" if f.kind == disk.PROGRAM else "text", "words": len(f.words), "code": f.code}
            for slot, f in there.items()]


@app.post("/api/install")
def install(body: Install, session: Current) -> dict:
    """Assemble a program for address 0x4000 and write it to the disk as a file."""
    program = disk.assemble_app(body.source)
    if not program.ok:
        raise HTTPException(422, f"Line {program.errors[0].line}: {program.errors[0].message}")
    words, code = disk.image(program)
    with session.lock:
        if not any(session.machine.read_disk(0, 8)):
            session.machine.write_disk(list(disk.original()))
        contents = session.machine.read_disk(0, disk.MONITOR_WORDS)
        try:
            file = disk.File(disk.clean_name(body.name), disk.PROGRAM, tuple(words), code)
            if file.name in ("MONITOR", *disk.COMMANDS):
                raise ValueError(f"{file.name} is the name of a command")
            slot = disk.put(contents, file)
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
        session.machine.write_disk(contents)
        session.images[file.name] = file.words[:code]
        session.sources[file.name] = body.source
    return {"name": file.name, "slot": slot, "words": len(words), "code": code}


def start(body: Check, session: Session) -> Machine:
    """A machine about to run the given program, or a copy of this session's machine as it is now."""
    if body.here:
        return session.machine.copy()
    program = assemble(body.source)
    if not program.ok:
        raise HTTPException(422, "The program has errors")
    machine = Machine(history=False, cache=session.machine.cache)
    machine.load(program)
    return machine


@app.post("/api/faults")
def faults(body: Faults, session: Current) -> dict:
    """Break the board on screen, or repair it with an empty list. The engine is never touched."""
    with session.lock:
        try:
            session.hardware.set_faults(body.faults)
        except ValueError as error:
            raise HTTPException(422, str(error).capitalize()) from None
        session.faults = body.faults
        return snapshot(session, body)


@app.post("/api/draw")
def draw(body: Drawing) -> dict:
    """The truth table of a drawing, next to the one it should have."""
    try:
        return builder.check(body.drawing())
    except ValueError as error:
        raise HTTPException(422, str(error)) from None


@app.post("/api/adders")
def adders(body: Adders, session: Current) -> dict:
    """The 16-bit adders that can go into the ALU: both standard ones, and one made of the user's full adder."""
    with session.lock:
        fitted = session.adder
    out = {name: builder.facts(name) | {"fitted": fitted == name} for name in ("ripple", "lookahead")}
    if body.own:
        try:
            cell = builder.full_adder(body.own.drawing())
        except ValueError:
            return out                                       # it is not finished
        out["own"] = builder.facts(cell) | {"fitted": fitted == cell}
        with session.lock:
            session.circuits["adder_custom"] = Custom(cell, sixteen=True)
    return out


@app.get("/api/circuits")
def circuits(session: Current) -> list[dict]:
    """Structure of the 16-bit adders that can be compared."""
    with session.lock:
        own = session.circuits.get("adder_custom")
    return [circuit("adder_ripple"), circuit("adder_lookahead")] + ([own.info] if own else [])


@app.post("/api/adder")
def adder(body: Adder, session: Current) -> dict:
    """Put an adder into the ALU of the board on screen, right or wrong. The engine is never touched."""
    try:
        chosen = body.adder if isinstance(body.adder, str) else builder.full_adder(body.adder.drawing())
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    with session.lock:
        session.install(chosen)
        return snapshot(session, body)


@app.post("/api/diagnose")
def diagnose(body: Diagnose, session: Current) -> dict:
    """Find the first instruction the board gets wrong, put it on screen, and see how the board ends up."""
    with session.lock:
        first = start(body, session)
        agreed, difference = session.board().lockstep(first.copy(), LOCKSTEP_LIMIT)
        if not difference:
            return {"agreed": agreed, "difference": "", "alone": None, "snapshot": None}
        board = session.board()
        alone = board.alone(first, ALONE_LIMIT)
        alone["instructions"] -= first.state()["instructions"]
        alone["checks"] = [] if body.here or alone["status"] != "halted" else [
            {"name": f"[0x{e['target']:04X}]" if isinstance(e["target"], int) else e["target"], "expected": e["value"],
             "actual": actual, "ok": actual == e["value"]}
            for e in first.program.meta["expect"]
            for actual in [board.read(e["target"]) if isinstance(e["target"], int) else alone["r"][int(e["target"][1])]]]
        # Up to here both machines agreed, so the engine's state is also the board's.
        marks = session.machine.breakpoints
        session.machine.set_breakpoints(set())
        if not body.here:
            session.machine.load(first.program)
            session.forget()
            session.computer = False
            session.saved.clear()
        session.machine.run(agreed + 1)
        session.machine.set_breakpoints(marks)
        return {"agreed": agreed, "difference": difference, "alone": alone, "snapshot": snapshot(session, body)}


@app.post("/api/coverage")
def coverage(body: Coverage, session: Current) -> dict:
    """Which broken wires of a part would this program notice?"""
    with session.lock:
        machine = start(body, session)
        if not 0 <= body.part < len(session.hardware.describe()["parts"]):
            raise HTTPException(422, "There is no such part")
        fitted, wrong = session.adder, session.wrong
    if wrong:
        raise HTTPException(422, "Your adder gives wrong sums already, so broken wires cannot be told apart")
    board = Hardware()
    board.install_adder(fitted)
    found = board.coverage(machine, body.part)
    tried = [n for pair in found for n in pair if n != -2]
    return {"tried": len(tried), "noticed": sum(n >= 0 for n in tried),
            "missed": [[node, value] for node, pair in enumerate(found) for value in (0, 1) if pair[value] == -1]}


@app.post("/api/lockstep")
def lockstep(body: Check, session: Current) -> dict:
    """Run a program in the engine and the hardware model, comparing after each instruction."""
    with session.lock:
        machine, board = start(body, session), session.board()
    agreed, difference = board.lockstep(machine, LOCKSTEP_LIMIT)
    return {"agreed": agreed, "difference": difference, "finished": machine.state()["status"] != "ready"}


@app.post("/api/compare")
def compare_designs(body: Source, session: Current) -> dict:
    program = assemble(body.source)
    if not program.ok:
        raise HTTPException(422, "The program has errors")
    return compare(program, session.machine.cache)


_ui = ROOT / "ui" / "dist"
if _ui.exists():
    app.mount("/", StaticFiles(directory=_ui, html=True))


if __name__ == "__main__":
    import uvicorn

    print(f"V16 simulator: http://127.0.0.1:{PORT}  (press Ctrl+C to stop)")
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
