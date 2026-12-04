from fastapi.testclient import TestClient

from v16.server import app

client = TestClient(app)


def post(path, session="a", **body):
    reply = client.post(f"/api/{path}", json=body, headers={"X-Session": session})
    assert reply.status_code == 200, reply.text
    return reply.json()


def test_step_run_and_back():
    post("load", source=";! expect: R1 = 2\nINC R1\nINC R1\nHALT")
    reply = post("step")
    assert reply["state"]["r"][1] == 1
    assert [e["kind"] for e in reply["log"][0]["events"]] == [
        "fetch", "decode", "reg_read", "alu", "reg_write", "pc"]
    reply = post("run", limit=100)
    assert reply["stop"] == "halted" and reply["checks"] == [{"name": "R1", "expected": 2, "actual": 2, "ok": True}]
    assert post("back")["state"]["status"] == "ready"
    assert post("reset")["state"]["instructions"] == 0


def test_sessions_are_separate():
    post("load", "x", source="INC R1\nHALT")
    post("load", "y", source="INC R2\nHALT")
    assert post("step", "x")["state"]["r"][1] == 1
    assert post("step", "y")["state"]["r"][1] == 0


def test_breakpoint_holds_across_batches():
    post("load", source="L: INC R1\nJMP L")
    post("breakpoints", addresses=[0x100])
    assert post("run", limit=2, resume=True)["stop"] == "limit"
    assert post("run", limit=2, resume=False)["stop"] == "breakpoint"


def test_errors_and_limits():
    assert post("assemble", source="FOO")["errors"][0]["line"] == 1
    for path, body in (("load", {"source": "FOO"}), ("cache", {"lines": 5, "ways": 1, "line_bytes": 8}),
                       ("breakpoints", {"addresses": [70000]})):
        assert client.post(f"/api/{path}", json=body).status_code == 422


def test_sample_list_and_comparison():
    samples = client.get("/api/programs").json()
    assert len(samples) >= 6 and all(s["title"] and s["about"] for s in samples)
    assert len(post("compare", source=samples[0]["source"])["designs"]) == 4


def test_hardware_trace_and_structure():
    info = client.get("/api/hardware", headers={"X-Session": "h"}).json()
    names = [p["name"] for p in info["parts"]]
    circuits = {c["name"]: c for c in info["circuits"]}
    post("load", "h", source="LOADI R1, 5\nADD R2, R1, 7\nHALT")
    assert post("view", "h", trace=True)["hardware"] is None
    post("step", "h")
    assert post("view", "h")["hardware"] is None
    step = post("step", "h", trace=True)["hardware"]
    assert step["difference"] == "" and step["pc"] == 0x104
    assert [info["states"][c["before"][info["registers"].index("STATE")]] for c in step["cycles"]] == [
        "FETCH", "DECODE", "FETCH2", "EXECUTE", "WRITEBACK"]

    # Feed the recorded ALU inputs back through the gates and read 5 + 7 from the output wires.
    part = names.index("alu")
    at = sum(len(circuits[p["circuit"]]["in"]) + len(circuits[p["circuit"]]["out"]) for p in info["parts"][:part])
    alu = circuits["alu"]
    inputs = [c["ports"][at:at + len(alu["in"])] for c in step["cycles"]]
    result = post("settle", "h", part=part, sets=[inputs[0], inputs[3]])
    values = result["start"]
    for _, node, value in result["steps"][0]["changes"]:
        values[node] = value
    assert sum(values[n] << i for i, n in enumerate(alu["out"][0]["nodes"])) == 12
    for body in ({"part": part, "sets": [[1]]}, {"part": 99, "sets": [[1]]}, {"part": part, "sets": []}):
        assert client.post("/api/settle", json=body).status_code == 422


def test_earlier_instructions_can_be_replayed():
    post("load", "p", source="LOADI R1, 5\nADD R1, R1, 2\nSUB R1, R1, 1\nHALT")
    shown = [post("step", "p", trace=True)["hardware"] for _ in range(3)]
    for back in (1, 2, 3):
        assert post("past", "p", back=back) == shown[-back]
    post("back", "p")
    assert post("past", "p", back=1) == shown[1]
    for back in (0, 3, 25):      # none, more than have run, more than are listed
        assert client.post("/api/past", json={"back": back}, headers={"X-Session": "p"}).status_code == 422


def test_lockstep_endpoint():
    assert post("lockstep", source="LOADI R1, 5\nHALT") == {"agreed": 2, "difference": "", "finished": True}
    assert client.post("/api/lockstep", json={"source": "FOO"}).status_code == 422


# ---------------------------------------------------------------- the computer

def text(reply, row):
    cells = [int(reply["text"][i:i + 4], 16) & 0x7F for i in range(128 * row, 128 * row + 128, 4)]
    return "".join(map(chr, cells)).rstrip()


def type_line(line, session, wait=2_400_000):
    for c in line:
        post("frame", session, cycles=60_000, keys=[[True, ord(c)], [False, ord(c)]])
    return post("frame", session, cycles=wait)


def test_computer_boots_and_runs_a_program():
    reply = post("boot", "pc")
    assert reply["computer"]["program"] == "MONITOR"
    reply = post("frame", "pc", cycles=2_400_000)
    assert text(reply, 0) == "V16 COMPUTER" and reply["bus"]["TEXT"]["writes"] > 600
    reply = type_line("snake\n", "pc")
    assert reply["program"] == "SNAKE" and reply["devices"]["mode"] == 2 and "c" in reply["picture"]
    # The same machine, seen by the other workspace
    lab = post("step", "pc", trace=True)
    assert lab["state"]["cycles"] > reply["state"]["cycles"] and lab["hardware"]["difference"] == ""
    assert lab["computer"]["program"] == "SNAKE" and lab["computer"]["picture"]
    assert post("back", "pc")["state"]["cycles"] == reply["state"]["cycles"]
    assert post("load", "pc", source="HALT")["computer"]["program"] == ""


def test_stopping_at_a_device():
    post("boot", "watch")
    reply = post("frame", "watch", cycles=2_400_000, watch=["SOUND"])
    assert reply["stop"] == "device" and reply["bus"]["SOUND"]["writes"] == 1
    assert client.post("/api/frame", json={"watch": ["TOASTER"]}).status_code == 422


def test_installing_a_program_from_the_editor():
    post("boot", "inst")
    source = "LOADI R1, 'Z'\nINT 0\nL: LOAD R1, [0xF802]\nCMP R1, 0\nJZ L\nRET"
    assert post("install", "inst", source=source, name="mine")["name"] == "MINE"
    assert "MINE" in [f["name"] for f in client.get("/api/disk", headers={"X-Session": "inst"}).json()]
    post("frame", "inst", cycles=2_400_000)
    reply = type_line("mine\n", "inst")
    assert reply["program"] == "MINE"
    known = {p["name"]: p for p in client.get("/api/computer", headers={"X-Session": "inst"}).json()}
    assert known["MINE"]["source"] == source and known["MINE"]["assembly"]["rows"][0]["address"] == 0x4000
    assert all(not p["assembly"]["errors"] for p in known.values())
    for bad in ({"name": "help", "source": "RET"}, {"name": "x", "source": "FOO"}, {"name": "much too long", "source": "RET"}):
        assert client.post("/api/install", json=bad).status_code == 422


def test_lockstep_from_here_leaves_the_machine_alone():
    post("boot", "here")
    before = post("frame", "here", cycles=1_000_000)
    reply = post("lockstep", "here", source="", here=True)
    assert reply["difference"] == "" and reply["agreed"] == 100_000
    assert post("frame", "here")["state"] == before["state"]


def test_resetting_the_computer_starts_it_again():
    post("boot", "again")
    type_line("draw\n", "again")
    reply = post("reset", "again")
    assert reply["computer"]["program"] == "MONITOR" and reply["state"]["instructions"] == 0
    assert text(post("frame", "again", cycles=2_400_000), 0) == "V16 COMPUTER"


def test_going_back_in_time_and_living_it_again():
    post("boot", "time")
    post("frame", "time", cycles=2_400_000)
    type_line("snake\n", "time")
    for i in range(60):                                    # play for a while, steering in circles
        frame = post("frame", "time", cycles=120_000, keys=[[True, (1, 3, 2, 4)[i // 4 % 4]]] if i % 4 == 0 else [])
    then = post("rewind", "time", seconds=2)
    assert frame["state"]["cycles"] - 4_800_000 <= then["state"]["cycles"] <= frame["state"]["cycles"] - 4_790_000
    assert then["computer"]["program"] == "SNAKE" and then["computer"]["picture"] != frame["picture"]
    while then["state"]["cycles"] < frame["state"]["cycles"]:
        left = frame["state"]["cycles"] - then["state"]["cycles"]
        then = post("frame", "time", cycles=min(left, 40_000))
    same = lambda f: {k: v for k, v in f["state"].items() if k != "history"}
    assert same(then) == same(frame) and (then["picture"], then["text"], then["devices"]) == (frame["picture"], frame["text"], frame["devices"])
    assert post("back", "time")["moved"]                   # step back works after going back in time
    assert post("rewind", "time", seconds=90)["state"]["cycles"] < 100
