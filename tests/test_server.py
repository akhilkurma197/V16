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
