import ctypes
import random
from pathlib import Path

import pytest

from v16 import isa
from v16.assembler import assemble
from v16.engine import Machine, compare, lib

PROGRAMS = sorted((Path(__file__).parent.parent / "programs").glob("*.asm"))


def machine(source, **options):
    program = assemble(source)
    assert program.ok, [e.as_dict() for e in program.errors]
    m = Machine(**options)
    m.load(program)
    return m


def run(source):
    m = machine(source)
    m.run()
    return m, m.state()


# ---------------------------------------------------------------- ALU

def reference_alu(op, a, b):
    """Independent model written from docs/ISA.md using unbounded integers."""
    signed = lambda x: x - 0x10000 if x & 0x8000 else x
    fits = lambda x: -0x8000 <= x <= 0x7FFF
    c = v = False
    if op in ("ADD", "INC"):
        full, c, v = a + b, a + b > 0xFFFF, not fits(signed(a) + signed(b))
    elif op in ("SUB", "DEC", "CMP", "NEG"):
        full, c, v = a - b, a < b, not fits(signed(a) - signed(b))
    elif op == "MUL":
        full, c, v = a * b, a * b > 0xFFFF, not fits(signed(a) * signed(b))
    elif op == "SHL":
        full, c = a << b, bool((a << b) & 0x10000)
    elif op == "SHR":
        full, c = a >> b, bool((a << 1 >> b) & 1) and b > 0
    else:
        full = {"DIV": lambda: a // b, "MOD": lambda: a % b, "AND": lambda: a & b, "OR": lambda: a | b,
                "XOR": lambda: a ^ b, "NOT": lambda: ~a}[op]()
    r = full & 0xFFFF
    return r, (r == 0) * isa.FLAG_Z | c * isa.FLAG_C | (r >> 15) * isa.FLAG_N | v * isa.FLAG_V


@pytest.mark.parametrize("name", "ADD SUB MUL DIV INC DEC NEG MOD AND OR XOR NOT SHL SHR CMP".split())
def test_alu_matches_reference(name):
    rng = random.Random(name)
    edges = [0, 1, 2, 0x7FFE, 0x7FFF, 0x8000, 0x8001, 0xFFFE, 0xFFFF]
    cases = [(a, b) for a in edges for b in edges] + [(rng.randrange(65536), rng.randrange(65536)) for _ in range(5000)]
    flags = ctypes.c_uint16()
    for a, b in cases:
        if name in ("SHL", "SHR"):
            b &= 15
        if name in ("DIV", "MOD") and b == 0:
            continue
        result = lib.v16_alu(isa.OPS[name].code, a, b, flags)
        assert (result, flags.value) == reference_alu(name, a, b), (name, a, b)


def test_opcode_tables_agree():
    assert {c for c in range(64) if lib.v16_is_valid(c)} == set(isa.BY_CODE)


# ---------------------------------------------------------------- instructions

@pytest.mark.parametrize("path", PROGRAMS, ids=lambda p: p.stem)
def test_sample_programs(path):
    m, state = run(path.read_text(encoding="utf-8"))
    assert state["status"] == "halted"
    checks = m.check_expectations()
    assert checks and all(c["ok"] for c in checks), checks


@pytest.mark.parametrize("setup, jump, taken", [
    ("CMP R0, 0", "JZ", True), ("CMP R0, 1", "JZ", False),
    ("CMP R0, 1", "JNZ", True), ("CMP R0, 0", "JNZ", False),
    ("CMP R0, 1", "JC", True), ("CMP R0, 0", "JC", False),
    ("CMP R0, 0", "JNC", True), ("CMP R0, 1", "JNC", False),
    ("CMP R0, 1", "JN", True), ("CMP R0, 0", "JN", False),
    ("LOADI R1, 0x7FFF\nINC R1", "JO", True), ("INC R1", "JO", False),
    ("NOP", "JMP", True),
])
def test_branches(setup, jump, taken):
    _, s = run(f"{setup}\n{jump} T\nHALT\nT: LOADI R7, 1\nHALT")
    assert bool(s["r"][7]) == taken


def test_data_transfer_leaves_flags_alone():
    _, s = run("CMP R0, 0\nLOADI R1, 5\nMOV R2, R1\nSTORE R2, [100]\nLOAD R3, [100]\nPUSH R3\nPOP R4\nHALT")
    assert s["flags"] == isa.FLAG_Z and s["r"][4] == 5


def test_stack_relative_argument():
    _, s = run("LOADI R1, 77\nPUSH R1\nCALL F\nPOP R1\nHALT\nF: LOAD R0, [SP+2]\nRET")
    assert s["r"][0] == 77 and s["sp"] == isa.STACK_TOP


# ---------------------------------------------------------------- exceptions

@pytest.mark.parametrize("source, vector, address", [
    ("DIV R1, R1, R0", 8, 0x100), ("MOD R1, R1, 0", 8, 0x100),
    (".word 0xFC00", 9, 0x100),
    ("LOAD R1, [101]", 10, 101), ("STORE R1, [0x100]", 10, 0x100), ("JMP 0x3000", 10, 0x3000),
    ("NOP", 10, 0x102),
    ("F: CALL F", 11, 0xEBFE), ("POP R1", 12, 0xF000), ("RET", 12, 0xF000), ("INT 3", 3, 0x100),
])
def test_unhandled_faults_stop_the_cpu(source, vector, address):
    _, s = run(source)
    assert (s["status"], s["fault"], s["fault_address"]) == ("fault", vector, address)
    assert s["fault_name"]


def test_exceptions_are_precise():
    m = machine(".vector 8, H\nLOADI R1, 9\nCMP R1, 9\nDIV R1, R1, R0\nHALT\nH: IRET")
    for _ in range(3):
        m.step()
    s = m.state()
    assert s["r"][1] == 9 and s["pc"] == m.program.symbols["H"]
    saved_pc, saved_flags = m.read(s["sp"], 2)
    assert saved_flags == isa.FLAG_Z and saved_pc == m.program.symbols["H"] - 2


def test_double_fault():
    _, s = run(".vector 11, H\nF: CALL F\nH: PUSH R0\nIRET")
    assert s["status"] == "fault" and s["fault"] == isa.DOUBLE_FAULT


# ---------------------------------------------------------------- debugger

@pytest.mark.parametrize("path", PROGRAMS, ids=lambda p: p.stem)
def test_step_back_restores_everything(path):
    m = machine(path.read_text(encoding="utf-8"))
    snapshot = lambda: (m.state(), m.read(0, 0x8000), m.cache_lines())
    snapshots = []
    for _ in range(300):
        snapshots.append(snapshot())
        if not m.step():
            snapshots.pop()
            break
    while snapshots:
        assert m.step_back()
        assert snapshot() == snapshots.pop()
    assert not m.step_back()


def test_history_is_bounded():
    m = machine("L: INC R1\nJMP L")
    assert m.run(100_000) == "limit"
    count = 0
    while m.step_back():
        count += 1
    assert count == 8192 and m.state()["instructions"] == 100_000 - 8192


def test_breakpoints():
    m = machine("LOADI R2, 3\nL: INC R1\nCMP R1, R2\nJNZ L\nHALT")
    m.set_breakpoints({m.program.symbols["L"]})
    for expected in (0, 1, 2):
        assert m.run() == "breakpoint" and m.state()["r"][1] == expected
    # Without `resume`, a breakpoint at the current PC stops at once.
    assert m.run(resume=False) == "breakpoint" and m.state()["r"][1] == 2
    m.set_breakpoints(set())
    assert m.run() == "halted"


# ---------------------------------------------------------------- timing

def stages(source):
    m = machine(source)
    m.run()
    return [t["stage"] for t in reversed(m.recent(100))], m.state()


def test_pipeline_ideal_and_forwarding():
    s, state = stages("INC R1\nINC R2\nINC R2\nHALT")
    assert s == [[1, 2, 3, 4, 5], [2, 3, 4, 5, 6], [3, 4, 5, 6, 7], [4, 5, 6, 7, 8]]
    assert state["forwarded"]["data_stalls"] == 0
    assert state["stalled"]["data_stalls"] == 2    # ID waits for the producer's WB


def test_pipeline_load_use_hazard():
    # The miss holds MEM for 10 cycles (4-13); the dependent INC enters EX in cycle 14.
    s, _ = stages("LOAD R1, [R0]\nINC R1\nHALT")
    assert s[0] == [1, 2, 3, 4, 14]
    assert s[1][2] == 14


def test_pipeline_branch_penalties():
    for source, penalty in (("JMP T\nT: HALT", 1), ("JNZ T\nT: HALT", 2), ("JZ T\nT: HALT", 0)):
        _, state = stages(source)
        assert state["forwarded"]["control_stalls"] == penalty, source


def test_multi_cycle_counts():
    _, s = run("LOADI R1, 3\nMUL R2, R1, R1\nSTORE R2, [100]\nHALT")
    # LOADI 2+1+1+1, MUL 1+1+4+1, STORE 2+1+1+10 (cold miss), HALT 1+1+1
    assert s["cycles"] == 5 + 7 + 14 + 3


def test_cache_behaviour():
    m = machine("LOAD R1, [0]\nLOAD R1, [6]\nLOAD R1, [8]\nSTORE R1, [0x80]\nSTORE R1, [0x100]\nHALT"
                .replace("[0x100]", "[0x2000]"), cache=(4, 1, 8))
    m.run()
    s = m.state()
    # 0 miss, 6 hit (same line), 8 miss, 0x80 evicts a clean line, 0x2000 evicts the dirty one
    assert (s["cache_hits"], s["cache_misses"], s["cache_write_backs"]) == (1, 4, 1)


def test_comparison_shows_locality():
    rows, columns = (compare(assemble(next(p for p in PROGRAMS if k in p.stem).read_text()), (16, 2, 8))
                     for k in ("rows", "columns"))
    assert rows["instructions"] == columns["instructions"]
    assert columns["misses"] > rows["misses"]
    cycles = [d["cycles"] for d in rows["designs"]]
    assert cycles == sorted(cycles, reverse=True) and cycles[-1] < cycles[0]


def test_short_engine_calls_do_not_wait_for_other_threads():
    """The server answers a frame with about 30 short calls into the engine while other threads run Python code. Calls
    that let go of the interpreter lock had to wait for it each time: 30 of them took 31 ms at p99 (docs/RACING.md).
    Python itself still hands the lock over every 5 ms, so the measure is the calls alone, as the old way and the new."""
    import threading
    import time
    from v16 import engine
    m = Machine()
    busy, running = [True], threading.Event()

    def other():
        while busy[0]:
            running.set()
            sum(range(2000))

    def p99(dll) -> float:
        call, cpu, times = dll.v16_input_count, m._cpu, []
        for _ in range(100):
            t = time.perf_counter()
            for _ in range(30):
                call(cpu)
            times.append(time.perf_counter() - t)
        return sorted(times)[98]
    threading.Thread(target=other, daemon=True).start()
    running.wait(5)                                         # the other thread runs before anything is measured
    time.sleep(0.02)
    try:
        for _ in range(5):                                  # the OS decides when the other thread runs: until it competes
            old, new = p99(engine.lib), p99(engine.quick)
            assert new < 0.002, new
            if old > 0.001:
                break
    finally:
        busy[0] = False
    if old <= 0.001:
        pytest.skip(f"the other thread never competed for the lock (old way {old * 1e6:.0f} us): nothing to compare")
    assert new < old / 5, (old, new)


def test_a_long_and_a_short_run_give_the_same_machine():
    """Runs up to 300,000 cycles keep the lock, longer ones let it go. The machine does not notice."""
    from v16 import engine
    program = assemble("LOADI R1, 0\nL: ADD R1, R1, 3\nXOR R2, R1, 0x55\nJMP L")
    a, b = Machine(), Machine()
    a.load(program), b.load(program)
    a.run_cycles(200_000)
    engine.SHORT, short = 0, engine.SHORT
    try:
        b.run_cycles(200_000)
    finally:
        engine.SHORT = short
    assert a.state() == b.state() and a.read(0, 256) == b.read(0, 256)


def _private_bytes() -> int:
    import ctypes.wintypes as W

    class Counters(ctypes.Structure):
        _fields_ = [("cb", W.DWORD), ("faults", W.DWORD), *((n, ctypes.c_size_t) for n in
                    ("peak_set", "set", "peak_paged", "paged", "peak_nonpaged", "nonpaged", "pagefile", "peak_pagefile", "private"))]
    k, p = ctypes.WinDLL("kernel32"), ctypes.WinDLL("psapi")
    k.GetCurrentProcess.restype = W.HANDLE
    p.GetProcessMemoryInfo.argtypes = [W.HANDLE, ctypes.POINTER(Counters), W.DWORD]
    c = Counters(cb=ctypes.sizeof(Counters))
    assert p.GetProcessMemoryInfo(k.GetCurrentProcess(), ctypes.byref(c), c.cb)
    return c.private


@pytest.mark.skipif(__import__("sys").platform != "win32", reason="reads the memory counters of Windows")
def test_copies_for_going_back_in_time_are_small_and_quick():
    """The simulator keeps a copy of the machine every second for 90 seconds. Each used to carry the room for 8,192
    records of instructions, 14 MB, and took 7-13 ms to make. Now memory and devices are shared until written."""
    import time
    m = Machine(history=True)
    m.load(assemble("LOADI R1, 0\nL: ADD R1, R1, 3\nSTORE R1, [0x5000]\nJMP L"))
    m.run_cycles(200_000)
    before, copies, t = _private_bytes(), [], time.perf_counter()
    for _ in range(90):
        copies.append(m.copy())
        m.run_cycles(20_000)
    took = (time.perf_counter() - t) / 90
    grew = _private_bytes() - before
    assert grew < 90 * 1_000_000 // 4, grew                  # below 250 KB a copy
    assert m.state()["history"] > 0 and copies[0].state()["history"] == 0
    assert copies[-1].read(0x5000)[0] != copies[0].read(0x5000)[0]
    assert took < 0.003, took
