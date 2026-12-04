"""Local web server: connects the interface to the assembler and the CPU engine.

    python -m v16.server        then open http://127.0.0.1:8016
"""

import threading
from collections import OrderedDict
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import isa
from .assembler import Program, assemble
from .engine import Machine, compare
from .hardware import Hardware, circuit, circuit_names
from .hardware import settle as circuit_settle

ROOT = Path(__file__).resolve().parent.parent
PORT = 8016
MEMORY_WINDOW = 128      # words
LOG_LENGTH = 24
LOCKSTEP_LIMIT = 100_000   # instructions, about seven seconds

app = FastAPI(title="V16")


# ---------------------------------------------------------------- sessions

class Session:
    """Each browser tab drives its own machine."""

    def __init__(self):
        self.machine = Machine()
        self.hardware = Hardware()
        self.lock = threading.Lock()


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
    sets: list[list[Annotated[int, Field(ge=0, lt=2**64)]]] = Field(min_length=1, max_length=64)


class Past(BaseModel):
    """An instruction that has finished: 1 is the latest."""
    back: int = Field(1, ge=1, le=LOG_LENGTH)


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


def snapshot(session: Session, view: View, **extra) -> dict:
    machine = session.machine
    state = machine.state()
    steps = session.hardware.replay(machine, 1) if view.trace else []
    memory = min(view.memory & 0xFFF0, isa.MEMORY_SIZE - 2 * MEMORY_WINDOW)
    stack = max(0, state["sp"])
    return {
        "state": state,
        "log": machine.recent(LOG_LENGTH),
        "memory": {"base": memory, "words": machine.read(memory, MEMORY_WINDOW)},
        "stack": machine.read(stack, max(0, min(64, (isa.STACK_TOP - stack) // 2))),
        "cache": {"shape": machine.cache, "lines": machine.cache_lines()},
        "checks": machine.check_expectations() if state["status"] == "halted" else [],
        "hardware": steps[0] if steps else None,
        **extra,
    }


# ---------------------------------------------------------------- endpoints

@app.get("/api/programs")
def programs() -> list[dict]:
    out = []
    for path in sorted((ROOT / "programs").glob("*.asm")):
        source = path.read_text(encoding="utf-8")
        meta = assemble(source).meta
        out.append({"name": path.stem, "title": meta["title"] or path.stem, "about": meta["about"], "source": source})
    return out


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
        steps = session.hardware.replay(session.machine, body.back)
    if len(steps) < body.back:
        raise HTTPException(422, "That instruction is no longer saved")
    return steps[0]


@app.post("/api/run")
def run(body: Run, session: Current) -> dict:
    with session.lock:
        stop = session.machine.run(body.limit, body.resume)
        return snapshot(session, body, stop=stop)


@app.post("/api/reset")
def reset(body: View, session: Current) -> dict:
    with session.lock:
        session.machine.reset()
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
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
        return snapshot(session, body)


@app.get("/api/hardware")
def hardware(session: Current) -> dict:
    """Structure of the hardware model: parts, gates, registers and states."""
    with session.lock:
        info = session.hardware.describe()
    placed = {c["name"] for c in info["circuits"]}
    return info | {"library": [circuit(name) for name in circuit_names() if name not in placed]}


@app.post("/api/settle")
def settle(body: Settle, session: Current) -> dict:
    """Unit-delay simulation of one part as its inputs change."""
    with session.lock:
        try:
            return circuit_settle(body.circuit, *body.sets) if body.circuit else session.hardware.settle(body.part, *body.sets)
        except (KeyError, ValueError, IndexError):
            raise HTTPException(422, "Those are not inputs of a hardware part") from None


@app.post("/api/lockstep")
def lockstep(body: Source) -> dict:
    """Run a whole program in the engine and the hardware model, comparing after each instruction."""
    program = assemble(body.source)
    if not program.ok:
        raise HTTPException(422, "The program has errors")
    machine = Machine(history=False)
    machine.load(program)
    agreed, difference = Hardware().lockstep(machine, LOCKSTEP_LIMIT)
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
