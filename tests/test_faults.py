"""Fault injection: one broken board, one healthy engine, and how well a program tells them apart."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from v16.assembler import assemble
from v16.engine import Machine
from v16.hardware import Hardware, circuit
from v16.server import app

PROGRAMS = Path(__file__).resolve().parent.parent / "programs"
PARTS = [p["name"] for p in Hardware().describe()["parts"]]


def source(name):
    return next(PROGRAMS.glob(f"*{name}.asm")).read_text(encoding="utf-8")


def machine(text):
    m = Machine(history=False)
    m.load(assemble(text))
    return m


def node(part, label):
    """Number of the named wire of a part."""
    name = Hardware().describe()["parts"][PARTS.index(part)]["circuit"]
    return next(i for i, n in enumerate(circuit(name)["nodes"]) if n[4] == label)


@pytest.mark.parametrize("program", ["arithmetic", "subroutine", "interrupt", "exceptions"])
@pytest.mark.parametrize("part", ["decoder", "sequencer", "trap", "muxAddr", "muxPC", "address"])
def test_coverage_equals_running_every_fault_from_the_start(program, part):
    """The fast method skips instructions in which the part's outputs are right. Compare with no shortcut."""
    text = source(program)
    index, found = PARTS.index(part), Hardware().coverage(machine(text), PARTS.index(part), 300)
    board, start = Hardware(), machine(text)
    for n, pair in enumerate(found):
        for value in (0, 1):
            if pair[value] == -2:
                continue
            board.set_faults([(index, n, value)])
            agreed, difference = board.lockstep(start.copy(), 300)
            assert pair[value] == (agreed if difference else -1), (n, value, difference)


def test_the_self_test_program_is_a_much_better_test_than_an_ordinary_one():
    def share(text):
        tried = [x for pair in Hardware().coverage(machine(text), PARTS.index("alu")) for x in pair if x != -2]
        return sum(x >= 0 for x in tried) / len(tried)
    assert share(source("arithmetic")) < 0.4 and share(source("self_test")) > 0.97


def test_the_self_test_notices_a_broken_alu_without_any_engine():
    """The program alone, on a board that runs alone, gives the verdict in R0."""
    text, board = source("self_test"), Hardware()
    assert board.alone(machine(text), 5000)["r"][0] == 1
    for label in ("S3", "C9", "R15", "Sel2"):
        board.set_faults([(PARTS.index("alu"), node("alu", label), 1)])
        end = board.alone(machine(text), 5000)
        assert (end["status"], end["r"][0]) != ("halted", 1), label          # a wrong address may also send it astray


def test_a_board_alone_equals_the_engine_when_healthy():
    for path in sorted(PROGRAMS.glob("*.asm")):
        m = machine(path.read_text(encoding="utf-8"))
        board = Hardware()
        end = board.alone(m, 20_000)
        m.run(20_000)
        s = m.state()
        assert (end["status"], end["r"], end["pc"], end["instructions"]) == (s["status"], s["r"], s["pc"], s["instructions"])
        assert all(board.read(a) == m.read(a)[0] for a in range(0x2000, 0x2100, 2))


# ---------------------------------------------------------------- server

@pytest.fixture
def post():
    client = TestClient(app)

    def call(path, code=200, **body):
        reply = client.post(f"/api/{path}", json=body, headers={"X-Session": "faults"})
        assert reply.status_code == code, reply.text
        return reply.json()
    yield call
    call("faults", faults=[])


ADD = "LOADI R1, 4\nADD R2, R1, 2\nMOV R3, R2\nHALT"


def test_a_fault_shows_on_the_board_and_not_in_the_engine(post):
    post("load", source=ADD)
    s3 = node("alu", "S3")
    post("faults", faults=[[PARTS.index("alu"), s3, True]])
    post("step")
    reply = post("step", trace=True)
    step = reply["hardware"]
    assert reply["state"]["r"][2] == 6 and step["difference"] == "R2: hardware 000E, engine 0006"
    assert len(step["healthy"]) == len(step["cycles"]) and step["healthy"] != step["cycles"]
    assert reply["faults"] == [[PARTS.index("alu"), s3, True]]
    assert post("past", back=1)["difference"] == step["difference"]
    repaired = post("faults", faults=[], trace=True)["hardware"]
    assert repaired["difference"] == "" and "healthy" not in repaired


def test_diagnosis_puts_the_first_wrong_instruction_on_the_board(post):
    post("faults", faults=[[PARTS.index("alu"), node("alu", "S3"), True]])
    reply = post("diagnose", source=ADD + "\n;! expect: R3 = 6", trace=True)
    assert reply["agreed"] == 1 and reply["difference"].startswith("R2")
    assert reply["snapshot"]["log"][0]["text"] == "ADD R2, R1, 0x0002" and reply["snapshot"]["hardware"]["difference"] == reply["difference"]
    assert reply["alone"]["status"] == "halted"
    assert reply["alone"]["checks"] == [{"name": "R3", "expected": 6, "actual": 14, "ok": False}]


def test_diagnosis_of_a_harmless_fault(post):
    post("faults", faults=[[PARTS.index("alu"), node("alu", "S3"), False]])
    reply = post("diagnose", source=ADD)
    assert reply["difference"] == "" and reply["snapshot"] is None
    assert post("lockstep", source=ADD) == {"agreed": 4, "difference": "", "finished": True}


def test_diagnosis_of_the_running_computer(post):
    """The same works from the middle of the monitor, and the computer is still there afterwards."""
    post("boot")
    post("frame", cycles=5_000_000)
    post("frame", keys=[[True, 97]])
    post("faults", faults=[[PARTS.index("address"), node("address", "KEYBOARD"), False]])
    reply = post("diagnose", source="", here=True, trace=True)
    assert "KEY_" in reply["snapshot"]["log"][0]["text"] or "0xF8" in reply["snapshot"]["log"][0]["text"]
    assert reply["snapshot"]["computer"]["program"] == "MONITOR"
    assert 0 < reply["alone"]["instructions"] <= 10_000                 # counted from where the search began
    post("faults", faults=[])
    assert post("lockstep", source="", here=True)["difference"] == ""


def test_coverage_endpoint(post):
    reply = post("coverage", source=source("self_test"), part=PARTS.index("alu"))
    assert reply["noticed"] + len(reply["missed"]) == reply["tried"] and reply["noticed"] / reply["tried"] > 0.97
    post("coverage", 422, source=ADD, part=99)
    post("faults", 422, faults=[[99, 0, True]])
