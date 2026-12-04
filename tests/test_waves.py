"""The logic analyser: recording, moving through time, searching, and VCD files."""

import re
from bisect import bisect_right
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from v16 import waves
from v16.assembler import assemble
from v16.engine import Machine
from v16.hardware import Hardware, circuit
from v16.server import app

PROGRAMS = Path(__file__).resolve().parent.parent / "programs"
INFO = Hardware().describe()
REGISTERS = INFO["registers"]
PARTS = [p["name"] for p in INFO["parts"]]
CHANNELS = {(scope, name): (kind, index) for scope, name, _, kind, index in waves.channels(INFO)}


def source(name):
    return next(PROGRAMS.glob(f"*{name}.asm")).read_text(encoding="utf-8")


def machine(text):
    m = Machine()
    m.load(assemble(text))
    return m


@pytest.fixture
def post():
    client, name = TestClient(app), {"X-Session": "waves"}

    def call(path, code=200, **body):
        reply = client.post(f"/api/{path}", json=body, headers=name)
        assert reply.status_code == code, reply.text
        return reply.json()
    call.vcd = lambda: client.get("/api/vcd", headers=name).text
    yield call
    call("faults", faults=[])


def visible(reply):
    """Everything in a snapshot that belongs to the machine. The bus counts are since the last reply."""
    return {k: v for k, v in reply.items() if k in ("state", "memory", "stack", "cache", "log")} | {
        "look": {k: v for k, v in reply["computer"].items() if k != "bus"}}


# ---------------------------------------------------------------- VCD

def read_vcd(text):
    """A separate reader: {scope.name: [(time, value)]}, with value None for high impedance."""
    names, scope, out, time = {}, [], {}, 0
    head, body = text.split("$enddefinitions $end")
    for word, rest in re.findall(r"\$(scope module|upscope|var)\s*(.*?)\s*\$end", head):
        if word == "upscope":
            scope.pop()
        elif word == "var":
            _, width, identifier, name = rest.split()[:4]
            key = ".".join([*scope[1:], name])
            assert key not in out and identifier not in names
            names[identifier], out[key] = (key, int(width)), []
        else:
            scope.append(rest)
    assert scope == []
    for line in body.split("\n"):
        if not line:
            continue
        if line[0] == "#":
            assert int(line[1:]) > time or not time
            time = int(line[1:])
            continue
        value, identifier = line[1:].split() if line[0] == "b" else (line[0], line[1:])
        key, width = names[identifier]
        assert value == "z" or len(value) <= width
        out[key].append((time, None if value == "z" else int(value, 2)))
    return out


@pytest.mark.parametrize("program", ["arithmetic", "subroutine", "exceptions", "interrupt"])
def test_vcd_file_read_back_is_the_trace(program):
    m = machine(source(program))
    m.run(300)
    steps = Hardware().replay(m, m.state()["instructions"])
    dump = read_vcd(waves.vcd(INFO, steps))
    cycles = [(c["number"] + k, c) for s in steps for c in s["cycles"] for k in range(c["repeat"])]
    edges = [t for t, v in dump["clock"] if v]
    assert len(edges) == m.state()["cycles"] + 1
    assert len(dump) == 1 + len(CHANNELS)
    for (scope, name), (kind, index) in CHANNELS.items():
        changes = dump[f"{scope}.{name}"]
        times = [t for t, _ in changes]
        for edge, (_, c) in zip(edges, cycles):
            if kind in ("address", "data"):
                want = c[kind] if c["access"] else None
            else:
                want = c["before" if kind == "register" else "ports"][index]
            assert changes[bisect_right(times, edge) - 1][1] == want, (scope, name, edge)
    # The last edge leaves the registers as the engine has them.
    state = m.state()
    assert [dump[f"registers.R{i}"][-1][1] for i in range(8)] == state["r"]
    assert (dump["registers.PC"][-1][1], dump["registers.SP"][-1][1]) == (state["pc"], state["sp"])


def test_vcd_times_are_those_of_the_clock(post):
    post("load", source=source("arithmetic"))
    post("run", limit=100)
    edges = [t for t, v in read_vcd(post.vcd())["clock"] if v]
    assert edges[0] == 0 and abs(edges[-1] - (len(edges) - 1) * 1e12 / 2.4e6) < 1


# ---------------------------------------------------------------- moving through time

def test_seeking_back_and_forward_restores_everything(post):
    post("load", source=source("factorial"))
    moments = [visible(post("view"))]
    for _ in range(40):
        moments.append(visible(post("step")))
    for at in (3, 39, 0, 17, 40, 16):
        reply = post("seek", instructions=at)
        assert visible(reply) == moments[at] and reply["recorded"][:2] == [0, 40]
    post("seek", 422, instructions=41)


def test_seeking_in_the_running_computer_repeats_keys_and_picture(post):
    post("boot")
    post("frame", cycles=4_000_000)
    for key in "help\n":
        post("frame", cycles=40_000, keys=[[True, ord(key)], [False, ord(key)]])
    end = visible(post("view"))
    first, last, take = post("view")["recorded"]
    assert last - first == 8192 and last == end["state"]["instructions"]
    middle = visible(post("seek", instructions=last - 5000))
    assert middle["look"]["text"] != end["look"]["text"]
    assert visible(post("seek", instructions=last)) == end
    assert visible(post("seek", instructions=last - 5000)) == middle
    # A new key begins a new future, so the old one is forgotten.
    post("frame", keys=[[True, 27]])
    assert post("view")["recorded"] == [first, last - 5000, take + 1]


def test_a_recording_ends_when_the_program_starts_again(post):
    post("load", source=source("factorial"))
    post("run", limit=30)
    post("back")
    assert post("view")["recorded"][:2] == [0, 30]
    assert post("reset")["recorded"][:2] == [0, 0]
    assert post("waves", first=0, count=10) == {"first": 0, "steps": []}


# ---------------------------------------------------------------- the recording

def test_waves_are_the_same_before_and_after_stepping_back(post):
    """The part after the present moment is executed again in a copy."""
    post("load", source=source("factorial"))
    post("run", limit=50)
    whole = post("waves", first=0, count=50)
    assert len(whole["steps"]) == 50 and all(s["difference"] == "" for s in whole["steps"])
    assert [s["text"] for s in whole["steps"][:2]] == [t["text"] for t in machine_log(50)[:2]]
    for at in (0, 20, 45):
        post("seek", instructions=at)
        assert post("waves", first=0, count=50) == whole
        assert post("waves", first=30, count=10) == {"first": 30, "steps": whole["steps"][30:40]}
        assert post("view")["state"]["instructions"] == at


def machine_log(count):
    m = machine(source("factorial"))
    m.run(count)
    return m.recent(count)[::-1]


def test_waves_of_a_broken_board_show_each_instruction_as_the_board_does(post):
    alu = circuit("alu")
    post("load", source="LOADI R1, 10\nADD R2, R1, 1\nADD R3, R2, 1\nADD R4, R3, 1\nHALT")
    post("run", limit=10)
    post("faults", faults=[[PARTS.index("alu"), alu["out"][0]["nodes"][2], True]])           # result bit 2 at 1
    steps = post("waves", first=0, count=5)["steps"]
    assert steps == [post("past", back=b) for b in (5, 4, 3, 2, 1)]
    r = REGISTERS.index
    assert [s["cycles"][-1]["after"][r(f"R{i}")] for i, s in enumerate(steps[1:4], 2)] == [15, 12, 13]
    assert [s["healthy"][-1]["after"][r(f"R{i}")] for i, s in enumerate(steps[1:4], 2)] == [11, 12, 13]


# ---------------------------------------------------------------- searching

def all_changes(post, kind, index, total):
    """Collects the changes by asking again and again, in one direction and then in the other."""
    out = []
    for forward in (True, False):
        at, found = {"instruction": 1, "cycle": 0} if forward else {"instruction": total, "cycle": 99}, []
        while at := post("find", kind=kind, index=index, forward=forward, **at):
            found.append((at["instruction"], at["cycle"]))
        out.append(found if forward else found[::-1])
    return out


def test_search_finds_every_change_in_both_directions(post):
    total = 300                                                              # several blocks
    post("load", source=".org 0x100\nLOADI R2, 0x2000\nLOOP: INC R1\nSTORE R1, [R2]\nMOV R3, R1\nAND R3, R3, 7\nJNZ LOOP\nINC R4\nJMP LOOP")
    post("run", limit=total)
    m = machine(".org 0x100\nLOADI R2, 0x2000\nLOOP: INC R1\nSTORE R1, [R2]\nMOV R3, R1\nAND R3, R3, 7\nJNZ LOOP\nINC R4\nJMP LOOP")
    want = {"R1": [], "R4": [], "memory": []}                                # from the engine, one step at a time
    while m.state()["instructions"] < total:
        before = m.state()["r"]
        m.step()
        s = m.state()
        for i in (1, 4):
            if s["r"][i] != before[i]:
                want[f"R{i}"].append(s["instructions"])
        if m.recent()[0]["text"].startswith("STORE"):
            want["memory"].append(s["instructions"])
    for name, kind, index in (("R1", "register", 1), ("R4", "register", 4), ("memory", "memory", 0x2000)):
        forward, backward = all_changes(post, kind, index, total)
        assert forward == backward and [i for i, _ in forward] == want[name], name
    # A control signal: every change, against the complete recording.
    kind, index = CHANNELS["sequencer", "RegWrite"]
    steps = [s for first in range(0, total, 100) for s in post("waves", first=first, count=100)["steps"]]
    values = [(i + 1, k, c["ports"][index]) for i, s in enumerate(steps) for k, c in enumerate(s["cycles"])]
    edges = [(i, k) for (_, _, old), (i, k, new) in zip(values, values[1:]) if old != new]
    assert all_changes(post, kind, index, total) == [edges, edges]


def test_search_refuses_what_does_not_exist(post):
    post("load", source="NOP\nHALT")
    post("run", limit=5)
    for kind, index in (("port", 9999), ("register", 99), ("voltage", 0)):
        post("find", 422, kind=kind, index=index, instruction=1, cycle=0, forward=True)
    assert post("find", kind="register", index=3, instruction=1, cycle=0, forward=True) is None
