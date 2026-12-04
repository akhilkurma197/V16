"""The circuit builder: drawings, truth tables, and the user's own full adder working inside the CPU."""

import random
from itertools import product
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from v16 import builder
from v16.assembler import assemble
from v16.builder import Drawing
from v16.engine import Machine
from v16.hardware import Cell, Custom, Hardware, circuit, evaluate, prove_adder, settle
from v16.server import app

PROGRAMS = sorted((Path(__file__).resolve().parent.parent / "programs").glob("*.asm"))
A, B, CIN = 0, 1, 2

HALF = Drawing("half", (("XOR", A, B), ("AND", A, B)), (2, 3))
# Gates in a scrambled order, as somebody may have drawn them: Cout = G + T first.
FULL = Drawing("full", (("OR", 5, 6), ("XOR", 7, CIN), ("AND", A, B), ("AND", 7, CIN), ("XOR", A, B)), (4, 3))
NANDS = Drawing("full", (("NAND", A, B), ("NAND", A, 3), ("NAND", B, 3), ("NAND", 4, 5), ("NAND", 6, CIN),
                         ("NAND", 6, 7), ("NAND", CIN, 7), ("NAND", 8, 9), ("NAND", 3, 7)), (10, 11))
NO_CARRY_IN = Drawing("full", (("XOR", A, B), ("XOR", 3, CIN), ("AND", A, B)), (4, 5))          # forgets a carry that passes through
GATE = {"NOT": lambda a, b: 1 - a, "AND": lambda a, b: a & b, "OR": lambda a, b: a | b, "XOR": lambda a, b: a ^ b,
        "NAND": lambda a, b: 1 - (a & b), "NOR": lambda a, b: 1 - (a | b), "XNOR": lambda a, b: 1 - (a ^ b)}


def machine(text):
    m = Machine()
    m.load(assemble(text))
    return m


@pytest.fixture
def post():
    client, name = TestClient(app), {"X-Session": "builder"}

    def call(path, code=200, **body):
        reply = client.post(f"/api/{path}", json=body, headers=name)
        assert reply.status_code == code, reply.text
        return reply.json()
    call.hardware = lambda: client.get("/api/hardware", headers=name).json()
    yield call
    call("adder", adder="ripple")
    call("faults", faults=[])


def as_json(d):
    return {"stage": d.stage, "gates": d.gates, "outs": d.outs}


# ---------------------------------------------------------------- drawings

@pytest.mark.parametrize("drawing, gates, depth", [(HALF, 2, 1), (FULL, 5, 3), (NANDS, 9, 6)])
def test_correct_drawings(drawing, gates, depth):
    r = builder.check(drawing)
    assert r["correct"] and r["complete"] and (r["gates"], r["depth"]) == (gates, depth)
    assert [tuple(row["in"]) for row in r["rows"]] == list(product((0, 1), repeat=len(r["inputs"])))
    for row in r["rows"]:
        assert row["out"][0] + 2 * row["out"][1] == sum(row["in"])


def test_every_wire_of_random_drawings_against_a_second_evaluation():
    rng = random.Random(16)
    for _ in range(150):
        inputs, count = rng.choice((2, 3)), rng.randint(1, builder.LIMIT)
        place = rng.sample(range(count), count)                          # the order in which they are drawn
        gates = [None] * count
        for i in range(count):
            earlier = [*range(inputs), *(inputs + place[k] for k in range(i))]
            kind = rng.choice(list(GATE))
            gates[place[i]] = (kind, rng.choice(earlier), None if kind == "NOT" else rng.choice(earlier))
        outs = (inputs + rng.randrange(count), inputs + rng.randrange(count))
        r = builder.check(Drawing("half" if inputs == 2 else "full", tuple(gates), outs))
        for row in r["rows"]:
            wires = {i: v for i, v in enumerate(row["in"])}
            for i in range(count):
                kind, a, b = gates[place[i]]
                wires[inputs + place[i]] = GATE[kind](wires[a], wires.get(b, 0))
            assert row["gates"] == [wires[inputs + g] for g in range(count)]
            assert row["out"] == [wires[w] for w in outs]


def texts(drawing):
    r = builder.check(drawing)
    assert not r["complete"] and not r["correct"]
    return " | ".join(p["text"] for p in r["problems"])


def test_unfinished_drawings():
    assert "Nothing drives the output S" in texts(Drawing("half", (), (None, None)))
    missing = Drawing("half", (("XOR", A, B), ("AND", A, None), ("NOT", 3, None)), (2, 4))
    assert texts(missing) == "An AND gate has an input without a wire"
    r = builder.check(missing)
    # What does not depend on the missing wire already works.
    assert [row["gates"] for row in r["rows"]] == [[0, None, None], [1, None, None], [1, None, None], [0, None, None]]
    assert "only a wire from A" in texts(Drawing("half", (("AND", A, B),), (A, 2)))
    assert "same gate" in texts(Drawing("half", (("AND", A, B),), (2, 2)))


def test_loops_are_found_and_do_not_hang():
    loop = Drawing("half", (("OR", A, 3), ("AND", 2, B), ("XOR", A, B), ("NOT", 3, None)), (4, 5))
    r = builder.check(loop)
    assert r["problems"][0]["gates"] == [0, 1] and "loop" in r["problems"][0]["text"]
    assert r["rows"][1]["gates"] == [None, None, 1, None]
    assert "loop" in texts(Drawing("half", (("OR", A, 2), ("AND", A, B)), (2, 3)))


def test_impossible_drawings_are_refused(post):
    with pytest.raises(ValueError):
        builder.check(Drawing("half", (("AND", A, 9),), (2, 2)))
    with pytest.raises(ValueError):
        builder.full_adder(HALF)
    for cell in (Cell(3, (("AND", 0, 4),), 3, 3), Cell(3, (("AND", 0, 1),), 3, 9), Cell(3, (("AND", 0, 3),), 3, 3)):
        with pytest.raises(ValueError):
            Custom(cell)
        with pytest.raises(ValueError):
            Hardware().install_adder(cell)
    post("draw", 422, stage="half", gates=[["AND", 0, 9]], outs=[2, 2])
    post("draw", 422, stage="half", gates=[["LAMP", 0, 1]], outs=[2, 2])
    post("draw", 422, stage="full", gates=[["AND", 0, 1]] * 41, outs=[3, 4])
    post("adder", 422, adder=as_json(HALF))
    post("adder", 422, adder="psychic")


# ---------------------------------------------------------------- sixteen of them

@pytest.mark.parametrize("drawing", [FULL, NANDS])
def test_sixteen_correct_full_adders_add(drawing):
    cell = builder.full_adder(drawing)
    adder = Custom(cell, sixteen=True)
    f = builder.facts(cell)
    assert f["wrong"] == 0 and f["gates"] == 16 * len(drawing.gates) + 16 == circuit(adder)["gates"]
    rng = random.Random(1)
    rows = [(rng.randrange(65536), rng.randrange(65536), rng.randrange(2)) for _ in range(500)]
    assert evaluate(adder, rows) == evaluate("adder_ripple", rows)


def test_five_gate_adder_is_gate_for_gate_the_standard_one():
    own, standard = builder.facts(builder.full_adder(FULL)), builder.facts("ripple")
    for name in ("gates", "depth", "alu_gates", "alu_depth", "wrong"):
        assert own[name] == standard[name], name


def test_every_mistake_in_one_row_is_noticed_by_the_16_bit_check():
    """For each output and row: the same adder with that one answer inverted."""
    for out, row in product((0, 1), range(8)):
        gates = list(FULL.gates)
        invert = [i for i in (A, B, CIN) if not row >> (2 - i) & 1]
        wires = {}
        for i in invert:
            gates.append(("NOT", i, None))
            wires[i] = 3 + len(gates) - 1
        gates.append(("AND", wires.get(A, A), wires.get(B, B)))
        gates.append(("AND", 3 + len(gates) - 1, wires.get(CIN, CIN)))            # 1 in that row only
        gates.append(("XOR", FULL.outs[out], 3 + len(gates) - 1))
        outs = list(FULL.outs)
        outs[out] = 3 + len(gates) - 1
        bad = Drawing("full", tuple(gates), tuple(outs))
        r = builder.check(bad)
        assert r["complete"] and [i for i, x in enumerate(r["rows"]) if x["out"] != x["want"]] == [row]
        assert builder.facts(builder.full_adder(bad))["wrong"] > 0


def test_comparison_numbers_are_measured():
    ripple, lookahead = builder.facts("ripple"), builder.facts("lookahead")
    assert lookahead["gates"] > ripple["gates"] and lookahead["depth"] < ripple["depth"] and lookahead["alu_depth"] < ripple["alu_depth"]
    # The longest path is really taken by FFFF + 1 in the chain.
    record = settle("adder_ripple", (0, 0, 0), (0xFFFF, 1, 0))
    assert record["steps"][0]["changes"][-1][0] <= ripple["depth"]


# ---------------------------------------------------------------- in the CPU

@pytest.mark.parametrize("path", PROGRAMS, ids=lambda p: p.stem)
def test_programs_agree_with_the_engine_on_the_users_nand_adder(path):
    board = Hardware()
    board.install_adder(builder.full_adder(NANDS))
    agreed, difference = board.lockstep(machine(path.read_text(encoding="utf-8")), 3000)
    assert difference == "" and agreed


def test_wrong_adder_really_gives_wrong_results_in_the_cpu():
    board = Hardware()
    board.install_adder(builder.full_adder(NO_CARRY_IN))
    text = "LOADI R1, 1\nADD R2, R1, 2\nADD R3, R1, 1\nADD R4, R3, 6\nHALT"
    # 1+2 and 1+1 need no carry that passes through a stage: 2+6 = 0010 + 0110 does.
    agreed, difference = board.lockstep(machine(text), 100)
    assert agreed == 3 and difference.startswith("R4")
    end = board.alone(machine(text), 100)
    assert end["status"] == "halted" and end["r"][2:5] == [3, 2, 0]               # carry lost after bit 1... so 0, not 8


def test_installing_through_the_server(post):
    source = "LOADI R1, 2\nADD R2, R1, 6\nADD R3, R1, 1\nHALT\n;! expect: R2 = 8"
    post("load", source=source)
    post("run", limit=10)
    assert post("view")["adder"]["kind"] == "ripple"
    before = post("view", trace=True)["hardware"]
    assert "healthy" not in before

    wrong = post("adder", adder=as_json(NO_CARRY_IN), trace=True)
    assert wrong["adder"]["kind"] == "own" and wrong["hardware"]["difference"] == ""
    assert wrong["state"]["r"][2] == 8                                            # the engine is not touched
    bad = post("past", back=3)
    assert bad["difference"].startswith("R2") and bad["healthy"][-1]["after"][2] == 8 and bad["cycles"][-1]["after"][2] == 0
    found = post("diagnose", source=source)
    assert found["agreed"] == 1 and found["difference"].startswith("R2") and found["alone"]["r"][2] == 0
    assert post("lockstep", source=source)["difference"]
    post("coverage", 422, source=source, part=7)
    steps = post("waves", first=0, count=2)["steps"]
    assert steps[1]["difference"].startswith("R2")

    info = post.hardware()
    alu = next(c for c in info["circuits"] if c["name"] == "alu")
    assert info["own_adder"] and alu["gates"] == 863 - 16 * 2
    # The truth table of the installed circuit is the user's, mistakes included.
    record = post("settle", circuit="full_adder_installed", sets=[[0, 0, 0], [1, 0, 1]])
    assert record["steps"][0]["changes"]

    good = post("adder", adder=as_json(NANDS))
    assert good["adder"]["fitted"] == wrong["adder"]["fitted"] + 1
    assert post("lockstep", source=source) == {"agreed": 4, "difference": "", "finished": True}
    assert post("coverage", source=source, part=7)["tried"] > 2 * 863


def test_changing_the_adder_repairs_the_alu_only(post):
    parts = [p["name"] for p in post.hardware()["parts"]]
    post("faults", faults=[[parts.index("alu"), 800, True], [parts.index("inc"), 3, True], [-1, 5, False]])
    reply = post("adder", adder="lookahead")
    assert [f[0] for f in reply["faults"]] == [parts.index("inc"), -1]
    last = len(next(c for c in post.hardware()["circuits"] if c["name"] == "alu")["nodes"]) - 1
    post("faults", faults=[[parts.index("alu"), last, True]])                     # nodes of the new circuit
    post("adder", adder="ripple")
    assert last >= 900 and post("faults", 422, faults=[[parts.index("alu"), last, True]])


def test_comparison_through_the_server(post):
    assert set(post("adders")) == {"ripple", "lookahead"}
    assert set(post("adders", own=as_json(Drawing("full", (), (None, None))))) == {"ripple", "lookahead"}
    both = post("adders", own=as_json(NANDS))
    assert both["own"]["wrong"] == 0 and both["own"]["depth"] > both["ripple"]["depth"]
    for name in both:
        record = post("settle", circuit=both[name]["circuit"], sets=[[0, 0, 0], [0xFFFF, 1, 0]])
        assert record["steps"][0]["stable"]


def test_prove_adder_with_the_users_circuit():
    adder = Custom(builder.full_adder(NANDS), sixteen=True)
    assert prove_adder(adder, False, 0x1234, 0x1244) == 0 and prove_adder(adder, True, 0x1234, 0x1244) == 0
