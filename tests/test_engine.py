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
