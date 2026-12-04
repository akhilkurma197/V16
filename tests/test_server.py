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
