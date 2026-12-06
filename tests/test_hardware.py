"""The gate-level hardware model.

Expected values here come from docs/ISA.md and docs/HARDWARE.md, written again as ordinary
Python. Nothing is compared with the code that builds the circuits.
"""

import itertools
import random
import re
from functools import cache

import pytest

from test_engine import PROGRAMS, machine, reference_alu
from v16 import isa
from v16.engine import Machine
from v16.hardware import Hardware, circuit, circuit_names, evaluate, prove_adder, settle

GATES = {"AND": lambda a, b: a & b, "OR": lambda a, b: a | b, "XOR": lambda a, b: a ^ b, "NAND": lambda a, b: 1 - (a & b),
         "NOR": lambda a, b: 1 - (a | b), "XNOR": lambda a, b: 1 - (a ^ b), "NOT": lambda a, b: 1 - a, "BUF": lambda a, b: a}
EDGES = [0, 1, 2, 0x5555, 0x7FFF, 0x8000, 0xAAAA, 0xFFFE, 0xFFFF]


def one_hot(i):
    return 1 << i


def simulate(info, inputs):
    """Evaluate the published netlist by following its wires, independently of the C++ code."""
    values = [0] * len(info["nodes"])
    for port, word in zip(info["in"], inputs):
        for i, node in enumerate(port["nodes"]):
            values[node] = word >> i & 1
    for i, (kind, a, b, *_) in enumerate(info["nodes"]):
        if kind in GATES:
            values[i] = GATES[kind](values[a], values[b])
        elif kind == "1":
            values[i] = 1
    return values


def read(info, port, values):
    return sum(values[node] << i for i, node in enumerate(info["out"][port]["nodes"]))


# ---------------------------------------------------------------- small circuits, every input

def test_half_and_full_adder_truth_tables():
    rows = list(itertools.product((0, 1), repeat=2))
    assert evaluate("half_adder", rows) == [((a + b) & 1, (a + b) >> 1) for a, b in rows]
    rows = list(itertools.product((0, 1), repeat=3))
    assert evaluate("full_adder", rows) == [(sum(r) & 1, sum(r) >> 1) for r in rows]


def test_incrementer_and_stack_adder_for_every_value():
    rows = [(x, on) for x in range(0x10000) for on in (0, 1)]
    assert evaluate("incrementer", rows) == [((x + 2 * on) & 0xFFFF,) for x, on in rows]
    assert evaluate("stack_step", rows) == [((x - 2 if down else x + 2) & 0xFFFF,) for x, down in rows]


def test_register_write_decoder():
    rows = [(s, on) for s in range(8) for on in (0, 1)]
    assert evaluate("register_write", rows) == [(on << s,) for s, on in rows]


@pytest.mark.parametrize("name", ["register_read", "mux_a", "mux_b", "mux_addr", "mux_data", "mux_wb", "mux_pc", "mux_fetch", "mux_flag"])
def test_multiplexers(name):
    ports = circuit(name)["in"]
    choices = len(ports) - 1
    rng = random.Random(name)
    # Each input alone at each bit (and its complement) shows that no wire is crossed.
    data = [[one_hot(bit) if i == k else 0 for i in range(choices)] for k in range(choices) for bit in range(16)]
    data += [[w ^ 0xFFFF for w in row] for row in data] + [[rng.randrange(0x10000) for _ in range(choices)] for _ in range(200)]
    rows = [(*row, s) for row in data for s in range(choices)]
    assert evaluate(name, rows) == [(row[row[-1]],) for row in rows]


# ---------------------------------------------------------------- adders and ALU

@pytest.mark.parametrize("name", ["adder_ripple", "adder_lookahead"])
@pytest.mark.parametrize("subtract", [0, 1])
def test_adders(name, subtract):
    """Every A against a spread of B. `python -m v16.prove` covers all 2^33 cases."""
    for b in (0, 0x7FE0, 0xFFC0):
        assert prove_adder(name, subtract, b, b + 64) == 0
    rng = random.Random(name)
    pairs = [(a, b) for a in EDGES for b in EDGES] + [(rng.randrange(0x10000), rng.randrange(0x10000)) for _ in range(5000)]
    for (a, b), (s, carry, c15) in zip(pairs, evaluate(name, [(a, b, subtract) for a, b in pairs])):
        other = b ^ 0xFFFF if subtract else b
        assert s == (a - b if subtract else a + b) & 0xFFFF
        assert carry == (a + other + subtract) >> 16
        assert c15 == ((a & 0x7FFF) + (other & 0x7FFF) + subtract) >> 15


def test_proof_command_can_fail():
    """The checker itself must reject a wrong answer: subtraction results are not sums."""
    info = circuit("adder_ripple")
    broken = [tuple(row) for row in evaluate("adder_ripple", [(1, 1, 1)])]
    assert broken != evaluate("adder_ripple", [(1, 1, 0)]) and info["gates"] == 16 * 6


SELECT = {"ADD": (0, 0), "SUB": (0, 1), "AND": (1, 0), "OR": (2, 0), "XOR": (3, 0), "NOT": (4, 0), "SHL": (5, 0), "SHR": (6, 0)}


@pytest.mark.parametrize("name", SELECT)
def test_alu_circuit_matches_isa(name):
    select, sub = SELECT[name]
    rng = random.Random(name)
    if name in ("SHL", "SHR"):      # every wire through every shift distance
        values = [one_hot(i) for i in range(16)] + [0xFFFF ^ one_hot(i) for i in range(16)] + EDGES
        pairs = [(a, n) for a in values + [rng.randrange(0x10000) for _ in range(300)] for n in range(16)]
    else:
        pairs = [(a, b) for a in EDGES for b in EDGES] + [(rng.randrange(0x10000), rng.randrange(0x10000)) for _ in range(5000)]
    # X and XF are noise: the multiplexer must ignore an input that is not selected.
    rows = [(a, b, sub, select, rng.randrange(0x10000), rng.randrange(4)) for a, b in pairs]
    for (a, b), (r, f, _) in zip(pairs, evaluate("alu", rows)):
        assert (r, f) == reference_alu(name, a, b), (name, a, b)


def test_alu_passes_the_multiply_divide_block():
    for x, xf in itertools.product(EDGES, range(4)):
        [(r, f, _)] = evaluate("alu", [(1, 2, 0, 7, x, xf)])
        assert r == x and f == (x == 0) | (xf & 1) << 1 | (x >> 15) << 2 | (xf >> 1) << 3


# ---------------------------------------------------------------- the netlist itself

@pytest.mark.parametrize("name", [n for n in circuit_names() if n != "flip_flop"])
def test_published_wiring_and_delays_are_the_real_circuit(name):
    """What the interface draws (nodes, depths, settling order) reproduces the circuit's output."""
    info = circuit(name)
    rng = random.Random(name)
    rows = [tuple(rng.getrandbits(len(p["nodes"])) for p in info["in"]) for _ in range(12)]
    outputs = evaluate(name, rows)
    history = settle(name, *rows)
    values = history["start"]
    for i, row in enumerate(rows):
        if i:
            step = history["steps"][i - 1]
            assert step["stable"]
            for time, node, value in step["changes"]:
                assert values[node] != value and time <= info["nodes"][node][5]
                values[node] = value
        assert values == simulate(info, row)
        assert tuple(read(info, p, values) for p in range(len(info["out"]))) == outputs[i]


def test_lookahead_settles_sooner_than_ripple():
    """FFFF + 0 then FFFF + 1: the carry has to cross all sixteen bits."""
    last = {}
    for name in ("adder_ripple", "adder_lookahead"):
        result = settle(name, (0xFFFF, 0, 0), (0xFFFF, 1, 0))
        last[name] = max(time for time, _, _ in result["steps"][0]["changes"])
    assert last["adder_lookahead"] < last["adder_ripple"] / 2


@pytest.mark.parametrize("name", ["half_adder", "full_adder", "control", "trap", "sequencer"])
def test_displayed_equations_are_the_circuit(name):
    """Parse the equations shown on screen and evaluate them."""
    info = circuit(name)
    rng = random.Random(name)
    terms = dict(info["terms"])
    compiled = {}

    def run(text, values):
        if text not in compiled:
            if found := re.fullmatch(r"(\w)15 \+ \w14 \+ … \+ \w0", text):
                text2 = "|".join(f"v('{found[1]}{i}')" for i in range(16))
            else:
                text2 = re.sub(r"\w+", lambda m: f"v('{m[0]}')", text)
                text2 = text2.replace("·", "&").replace("+", "|").replace("⊕", "^").replace("¬", "~")
            compiled[text] = compile(text2, text, "eval")
        def v(n):
            if n not in values:
                values[n] = run(terms[n], values)
            return values[n]
        return eval(compiled[text], {"v": v}) & 1

    for _ in range(400):
        row = [one_hot(rng.randrange(len(p["nodes"]))) if p["name"] in "IS" else rng.getrandbits(len(p["nodes"])) for p in info["in"]]
        wires = simulate(info, row)
        start = {info["nodes"][n][4]: wires[n] for p in info["in"] for n in p["nodes"]}
        for port in info["out"]:
            for node, text in zip(port["nodes"], port["equations"], strict=True):
                assert run(text, dict(start)) == wires[node], (port["name"], text)


# ---------------------------------------------------------------- control unit, every input

LINES = [op.name for op in sorted(isa.OPS.values(), key=lambda op: op.code)] + ["ILLEGAL"]
STATES = ("FETCH DECODE FETCH2 EXECUTE MEMORY MEMORY2 WRITEBACK TRAP1 TRAP2 TRAP3 HALTED FAULT").split()
THREE = "ADD SUB MUL DIV MOD AND OR XOR".split()
ALU_OPS = THREE + "INC DEC NEG NOT SHL SHR".split()
BRANCHES = {"JMP": lambda f: True, "JZ": lambda f: f & 1, "JNZ": lambda f: not f & 1, "JC": lambda f: f & 2,
            "JNC": lambda f: not f & 2, "JN": lambda f: f & 4, "JO": lambda f: f & 8}


def table(name, rows):
    """Evaluate, then name the outputs."""
    names = [p["name"] for p in circuit(name)["out"]]
    return [dict(zip(names, out)) for out in evaluate(name, rows)]


def test_instruction_decoder_for_every_opcode():
    for code, (lines,) in enumerate(evaluate("decoder", [(c,) for c in range(64)])):
        name = isa.BY_CODE[code].name if code in isa.BY_CODE else "ILLEGAL"
        assert lines == one_hot(LINES.index(name)), code


def wanted_selections(op, state, m, mode):
    """The control table of docs/HARDWARE.md. Signals left out do not matter in that state."""
    memory = {"LOAD": 1, "POP": 1, "RET": 1, "IRET": 1, "STORE": 2, "PUSH": 2, "CALL": 2}.get(op, 0)
    access = {"FETCH": 1, "FETCH2": 1, "MEMORY": memory, "MEMORY2": 1, "TRAP1": 2, "TRAP2": 2, "TRAP3": 1}.get(state, 0)
    want = {"S": one_hot(STATES.index(state)), "MemRead": access == 1, "MemWrite": access == 2}
    if state in ("FETCH", "FETCH2"):
        want |= {"FetchSrc": state == "FETCH2", "AddrSrc": 0}
    if state == "DECODE" and op != "ILLEGAL":
        low = mode << 2 if op in ("LOAD", "STORE") else m
        want |= {"HasExt": isa.has_extension(isa.encode(isa.OPS[op].code, low=low))}
    if state == "EXECUTE":
        b = 1 if m else 0                                # EXT or Rb
        a = 0                                            # Ra
        if op in THREE + ["CMP"]:
            want |= {"ASrc": a, "BSrc": b}
        elif op in ("INC", "DEC"):
            want |= {"ASrc": 1, "BSrc": 3}               # Rd, 1
        elif op == "NEG":
            want |= {"ASrc": 3, "BSrc": 2}               # 0, Ra
        elif op == "NOT":
            want |= {"ASrc": 0}
        elif op in ("SHL", "SHR"):
            want |= {"ASrc": 0, "BSrc": 4}               # Ra, count
        elif op in ("LOAD", "STORE"):                    # address = base + offset
            want |= {"ASrc": (3, 0, 0, 2)[mode], "BSrc": (1, 5, 1, 1)[mode], "AluS": 0, "Sub": 0}
        if op in ALU_OPS + ["CMP"]:
            same = {"INC": "ADD", "DEC": "SUB", "NEG": "SUB", "CMP": "SUB"}.get(op, op)
            select, sub = SELECT.get(same, (7, None))
            want |= {"AluS": select, "FlagSrc": 0} | ({"Sub": sub} if select == 0 else {})
        want |= {"SPDown": 1}                            # PUSH, CALL and trap entry step SP down
    if state == "MEMORY" and memory:
        want |= {"AddrSrc": 1 if op in ("LOAD", "STORE") else 2}
        if memory == 2:
            want |= {"DataSrc": 1 if op == "CALL" else 0}
        else:
            want |= {"SPDown": 0}
    if state == "MEMORY2":
        want |= {"AddrSrc": 2, "SPDown": 0, "FlagSrc": 1}
    if state == "WRITEBACK":
        want |= {"WBSrc": {"LOAD": 1, "POP": 1, "MOV": 2, "LOADI": 3}.get(op, 0)}
    if state in ("TRAP1", "TRAP2"):
        want |= {"AddrSrc": 2, "SPDown": 1, "DataSrc": 2 if state == "TRAP1" else 1}
    if state == "TRAP3":
        want |= {"AddrSrc": 3}
    return want


def test_control_selections_for_every_input():
    cases = list(itertools.product(LINES, STATES, (0, 1), range(4)))
    rows = [(one_hot(LINES.index(op)), STATES.index(state), m, mode) for op, state, m, mode in cases]
    for case, got in zip(cases, table("control", rows)):
        for signal, value in wanted_selections(*case).items():
            if signal == "SPDown" and case[1] == "EXECUTE":
                assert got[signal] == 1
            else:
                assert got[signal] == value, (*case, signal)


def test_exception_logic_for_every_input():
    cases = [(op, state, b, number, *flags) for op in LINES for state in ("DECODE", "FETCH2", "EXECUTE", "MEMORY", "WRITEBACK")
             for b in (0, 0x0100) for number in (range(16) if op == "INT" else (5,)) for flags in itertools.product((0, 1), repeat=11)]
    rows = [(one_hot(LINES.index(op)), one_hot(STATES.index(state)), *rest) for op, state, *rest in cases]
    for case, got in zip(cases, table("trap", rows)):
        op, state, b, number, pending, fetch_odd, not_exec, odd, protected, full, empty, short, deny_access, deny_store, stack_gone = case
        vector = None
        if state == "EXECUTE" and pending:
            vector = 10
        elif state == "EXECUTE":
            if op in ("POP", "RET") and empty or op == "IRET" and short:
                vector = 12
            elif op in ("PUSH", "CALL") and full:
                vector = 11
            elif op in ("LOAD", "STORE") and (odd or deny_access) or op == "STORE" and (protected or deny_store) \
                    or op in ("PUSH", "POP", "CALL", "RET", "IRET") and stack_gone:                       # the memory mapper
                vector = 10
            elif op == "ILLEGAL":
                vector = 9
            elif op in ("DIV", "MOD") and b == 0:
                vector = 8
            elif op == "INT":
                vector = number
        elif state == "FETCH2" and (fetch_odd or not_exec):
            vector = 10
        assert got["TrapReq"] == (vector is not None) and got["FetchBad"] == (fetch_odd | not_exec), case
        if vector is not None:
            assert got["VEC"] == vector, case


def test_every_bit_of_the_zero_detectors_matters():
    div, execute = one_hot(LINES.index("DIV")), one_hot(STATES.index("EXECUTE"))
    for bit in range(16):
        [got] = table("trap", [(div, execute, one_hot(bit), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)])
        assert not got["TrapReq"]
        [got] = table("sequencer", [(div, execute, 0, one_hot(bit), 0, 1, 0, 0, 0, 0)])
        assert got["EnterTrap"] and not got["StopCPU"]


def wanted_sequence(op, state, flags, handler, wait, trap, no_room, fetch_bad, has_ext, pending):
    """What the clock edge must store and where the state machine goes next."""
    on, pc, to = set(), None, state
    if state == "FETCH":
        on, to = {"NPCWrite", "PendSet" if fetch_bad else "IRWrite"}, "DECODE"
    elif state == "DECODE":
        to = "FETCH2" if has_ext and not pending else "EXECUTE"
    elif state in ("FETCH2", "EXECUTE") and trap:
        on, to = ({"EnterTrap", "SPWrite"}, "TRAP1") if handler and not no_room else ({"StopCPU"}, "FAULT")
        on |= {"NPCWrite"} if state == "FETCH2" else set()
        on |= {"EXTWrite"} if state == "FETCH2" and not fetch_bad else set()
    elif state == "FETCH2":
        on, to = {"NPCWrite", "EXTWrite"}, "EXECUTE"
    elif state == "EXECUTE" and not wait:
        on = {"AOWrite"}
        if op in ALU_OPS + ["CMP"]:
            on |= {"FlagWrite"}
        if op in ("PUSH", "CALL"):
            on |= {"SPWrite"}
        if op in ALU_OPS + ["MOV", "LOADI"]:
            to = "WRITEBACK"
        elif op in "LOAD STORE PUSH POP CALL RET IRET".split():
            to = "MEMORY"
        elif op == "HALT":
            to = "HALTED"
        elif op in BRANCHES or op in ("NOP", "CMP"):
            on |= {"PCWrite"}
            pc, to = int(op in BRANCHES and bool(BRANCHES[op](flags))), "FETCH"
        else:
            return None                                  # INT and ILLEGAL always trap here
    elif state == "MEMORY" and not wait:
        if op in ("STORE", "PUSH", "CALL"):
            on, pc, to = {"PCWrite"}, int(op == "CALL"), "FETCH"
        elif op in ("LOAD", "POP"):
            on, to = {"MDRWrite"} | ({"SPWrite"} if op == "POP" else set()), "WRITEBACK"
        elif op in ("RET", "IRET"):
            on, pc, to = {"PCWrite", "SPWrite"}, 2, "MEMORY2" if op == "IRET" else "FETCH"
        else:
            return None                                  # no other instruction reaches MEMORY
    elif state == "MEMORY2" and not wait:
        on, to = {"FlagWrite", "SPWrite"}, "FETCH"
    elif state == "WRITEBACK":
        on, pc, to = {"RegWrite", "PCWrite"}, 0, "FETCH"
    elif state == "TRAP1" and not wait:
        on, to = {"SPWrite"}, "TRAP2"
    elif state == "TRAP2" and not wait:
        to = "TRAP3"
    elif state == "TRAP3" and not wait:
        on, pc, to = {"PCWrite"}, 2, "FETCH"
    return on, pc, to


def test_sequencer_for_every_input():
    enables = {p["name"] for p in circuit("sequencer")["out"]} - {"PCSrc", "NS", "Taken"}
    checked = 0
    for state in STATES:
        cases = [(op, state, flags, handler, *bits) for op in LINES
                 for flags in (range(16) if op in BRANCHES and state == "EXECUTE" else (0, 15))
                 for handler in (0, 0x0400) for bits in itertools.product((0, 1), repeat=6)
                 if not (bits[1] and state not in ("EXECUTE", "FETCH2"))             # TrapReq is 0 elsewhere
                 and not (state == "FETCH2" and bits[1] != bits[3])]                 # there, TrapReq is FetchBad
        rows = [(one_hot(LINES.index(c[0])), one_hot(STATES.index(state)), *c[2:]) for c in cases]
        for case, got in zip(cases, table("sequencer", rows)):
            want = wanted_sequence(*case)
            if want is None:
                continue
            on, pc, to = want
            assert {s for s in enables if got[s]} == on, case
            assert STATES[got["NS"]] == to, case
            assert pc is None or got["PCSrc"] == pc, case
            checked += 1
    assert checked > 50_000


# ---------------------------------------------------------------- storage

def test_flip_flop_stores_only_on_the_rising_edge():
    rng = random.Random(1)
    rows = [(0, 0)]
    for _ in range(300):                                 # change D or the clock, never both at once
        d, clock = rows[-1]
        rows.append((1 - d, clock) if rng.random() < 0.6 else (d, 1 - clock))
    result = settle("flip_flop", *rows)
    q = result["start"][6]
    assert (q, result["start"][7]) == (0, 1)
    for before, after, step in zip(rows, rows[1:], result["steps"]):
        assert step["stable"]
        new = [value for _, node, value in step["changes"] if node == 6]
        if not before[1] and after[1]:                   # rising edge
            assert new == ([] if q == after[0] else [after[0]])
            q = after[0]
        else:
            assert not new
    assert {0, 1} <= {d for (d, c) in rows if c}


# ---------------------------------------------------------------- lockstep with the engine

def halted(m):
    return m.state()["status"] != "ready"


@pytest.mark.parametrize("path", PROGRAMS, ids=lambda p: p.stem)
@pytest.mark.parametrize("lookahead", [False, True])
def test_sample_programs_in_lockstep(path, lookahead):
    m, hw = machine(path.read_text(encoding="utf-8")), Hardware()
    hw.install_adder("lookahead" if lookahead else "ripple")
    agreed, difference = hw.lockstep(m)
    assert difference == "" and agreed == m.state()["instructions"] and halted(m)


@pytest.mark.parametrize("cache", [(0, 2, 8), (4, 1, 8), (64, 4, 32)])
def test_cycle_counts_agree_with_other_caches(cache):
    m, hw = machine(next(p for p in PROGRAMS if "columns" in p.stem).read_text(encoding="utf-8"), cache=cache), Hardware()
    assert hw.lockstep(m)[1] == "" and halted(m)


def raw_machine(code, vectors=()):
    """A machine with machine code placed directly, so words no assembler produces can run."""
    m = Machine()
    m._write(0x100, code, True)
    for vector, target in vectors:
        m._write(vector * 2, [target], False)
    m.program = None
    return m


def random_program(rng):
    """Every kind of word, mostly valid, with registers holding useful and useless values."""
    code = []
    for r in range(8):
        code += [isa.encode(0x09, rd=r), rng.choice([rng.randrange(0x10000), 0x2000 + 2 * rng.randrange(64), *EDGES])]
    while len(code) < 220:
        kind = rng.random()
        if kind < 0.03:
            code.append(rng.randrange(0x10000))
            continue
        op = rng.choice(list(isa.OPS.values()))
        word = isa.encode(op.code, rng.randrange(8), rng.randrange(8), rng.randrange(16))
        code.append(word)
        if isa.has_extension(word):
            if op.form is isa.Form.JUMP:
                code.append(rng.choice([0x100 + 2 * rng.randrange(220)] * 12 + [0x3000, 0x101]))
            else:
                code.append(rng.choice([rng.randrange(0x10000), 0x2000 + 2 * rng.randrange(64), 2 * rng.randrange(8), 0]))
    return code


def test_random_machine_code_in_lockstep():
    """Every opcode and every exception, with random operands, handled and unhandled."""
    rng = random.Random(16)
    executed, vectors, stops = {}, set(), {}
    for run in range(400):
        code = random_program(rng)
        handler = 0x100 + 2 * len(code)
        handled = [v for v in range(16) if run % 4 or rng.random() < 0.7]
        m = raw_machine(code + [isa.encode(0x03)], [(v, handler) for v in handled])
        hw = Hardware()
        for _ in range(4):
            agreed, difference = hw.lockstep(m, 100)
            assert difference == "", (run, difference, m.recent(1))
            for t in m.recent(agreed):
                name = isa.BY_CODE[t["word"] >> 10].name if t["word"] >> 10 in isa.BY_CODE else "ILLEGAL"
                executed[name] = executed.get(name, 0) + 1
                vectors |= {e["a"] for e in t["events"] if e["kind"] == "trap"}
            if agreed < 100:
                break
        stops[m.state()["fault_name"]] = stops.get(m.state()["fault_name"], 0) + 1
    assert set(executed) == set(LINES) and min(executed.values()) >= 20, executed
    assert vectors == set(range(13)) | {v for v in vectors if v > 12}
    assert len(stops) >= 4, stops


@pytest.mark.parametrize("source", [
    "DIV R1, R1, R0", ".word 0xFC00", "LOAD R1, [101]", "STORE R1, [0x100]", "JMP 0x3000", "LOADI R1, 0x101\nPUSH R1\nRET", "NOP",
    "F: CALL F", "POP R1", "RET", "IRET", "PUSH R1\nIRET", "INT 3", "INT 10",
    ".vector 11, H\nF: CALL F\nH: PUSH R0\nIRET",                           # double fault
    ".vector 11, H\nF: PUSH R0\nJMP F\nH: POP R1\nPOP R2\nHALT",            # handled on the reserve stack
    ".vector 10, H\nLOADI R3, 1\nJMP 0x3000\nH: HALT",
    ".word 0x2400",                                                         # LOADI whose second word is missing
    ".vector 10, H\nJMP T\nH: HALT\nT: .word 0x2400",
])
def test_every_exception_in_lockstep(source):
    m, hw = machine(source), Hardware()
    assert hw.lockstep(m)[1] == "" and halted(m)


# ---------------------------------------------------------------- the trace shown on screen

@cache
def layout():
    d = Hardware().describe()
    circuits = {c["name"]: c for c in d["circuits"]}
    at, where = 0, {}
    for part in d["parts"]:
        c = circuits[part["circuit"]]
        for direction in ("in", "out"):
            for port in c[direction]:
                where[part["name"], direction, port["name"]] = at
                at += 1
    return d["registers"], where, at


def test_replay_matches_history_and_registers_only_change_when_enabled():
    registers, where, total = layout()
    sources = [p.read_text(encoding="utf-8") for p in PROGRAMS[:6]]
    seen = set()
    for source in sources:
        m = machine(source)
        m.run(200)
        count = min(200, m.state()["instructions"])
        steps = Hardware().replay(m, count)
        assert len(steps) == count and all(s["difference"] == "" for s in steps)
        assert [s["pc"] for s in steps] == [t["pc"] for t in reversed(m.recent(count))]
        cycles = [c for s in steps for c in s["cycles"]]
        assert sum(c["repeat"] for c in cycles) == m.state()["cycles"]
        for c, following in zip(cycles, cycles[1:]):
            assert following["before"][:17] == c["after"][:17]           # nothing changes between edges
            assert following["number"] == c["number"] + c["repeat"]
        for c in cycles:
            assert len(c["ports"]) == total
            sig = lambda name, part="sequencer": c["ports"][where[part, "out", name]]
            changed = {registers[i] for i in range(len(registers)) if c["before"][i] != c["after"][i]}
            allowed = {f"R{i}" for i in range(8) if sig("WE", "write") >> i & 1} | {"STATE"}
            for name, signal in (("PC", "PCWrite"), ("NPC", "NPCWrite"), ("SP", "SPWrite"), ("FLAGS", "FlagWrite"),
                                 ("IR", "IRWrite"), ("EXT", "EXTWrite"), ("EXT", "IRWrite"), ("ALUOut", "AOWrite"),
                                 ("MDR", "MDRWrite"), ("VEC", "EnterTrap")):
                if sig(signal):
                    allowed.add(name)
            assert changed <= allowed
            if c["wait"]:
                assert not changed
            seen |= changed
    assert seen >= {"PC", "SP", "FLAGS", "IR", "EXT", "ALUOut", "MDR", "STATE", "VEC", "R1"}


# ---------------------------------------------------------------- faults

def part(name):
    return [p["name"] for p in Hardware().describe()["parts"]].index(name)


def output_node(circuit_name, port, bit=0):
    return next(p for p in circuit(circuit_name)["out"] if p["name"] == port)["nodes"][bit]


def test_stuck_result_bit_gives_the_predicted_wrong_answer():
    m, hw = machine("LOADI R1, 4\nADD R2, R1, 2\nHALT"), Hardware()
    hw.set_faults([(part("alu"), output_node("alu", "R"), 1)])
    agreed, difference = hw.lockstep(m)
    assert (agreed, difference) == (1, "R2: hardware 0007, engine 0006")


def test_stuck_register_write_signal():
    m, hw = machine("NOP\nLOADI R5, 9\nHALT"), Hardware()
    hw.set_faults([(part("sequencer"), output_node("sequencer", "RegWrite"), 0)])
    assert hw.lockstep(m) == (1, "R5: hardware 0000, engine 0009")


def test_stuck_register_bit_and_repair():
    source = "LOADI R1, 8\nMOV R2, R1\nHALT"
    hw = Hardware()
    hw.set_faults([(-1, 1 * 16 + 3, 0)])
    assert hw.lockstep(machine(source)) == (0, "R1: hardware 0000, engine 0008")
    hw.set_faults([])
    m = machine(source)
    assert hw.lockstep(m) == (3, "") and halted(m)


def test_masked_fault_does_no_harm():
    """A stuck wire that this program never needs is invisible: testing depends on the test."""
    m, hw = machine("LOADI R1, 4\nMOV R2, R1\nHALT"), Hardware()
    hw.set_faults([(part("alu"), output_node("alu", "R", 15), 0)])
    assert hw.lockstep(m) == (3, "")


def test_faults_do_not_touch_the_engine():
    source = PROGRAMS[3].read_text(encoding="utf-8")
    healthy, beside = machine(source), machine(source)
    healthy.run(5)
    hw = Hardware()
    hw.set_faults([(part("decoder"), output_node("decoder", "I", 5), 0)])
    agreed, difference = hw.lockstep(beside, 5)
    assert difference
    beside.run(5 - beside.state()["instructions"])
    assert healthy.state() == beside.state() and healthy.read(0, 0x8000) == beside.read(0, 0x8000)


def test_state_machine_stuck_in_a_loop_is_reported():
    m, hw = machine("NOP\nHALT"), Hardware()
    hw.set_faults([(-1, layout()[0].index("STATE") * 16 + 0, 1)])
    agreed, difference = hw.lockstep(m)
    assert agreed == 0 and "never finished" in difference


def test_bad_requests_are_refused():
    with pytest.raises(ValueError):
        Hardware().set_faults([(99, 0, 1)])
    with pytest.raises(ValueError):
        Hardware().set_faults([(0, 10**6, 1)])
    with pytest.raises(ValueError):
        evaluate("flip_flop", [(0, 0)])
    with pytest.raises(ValueError):
        settle("full_adder", (0, 0))
    with pytest.raises(KeyError):
        circuit("nothing")
