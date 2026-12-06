"""The laptop's side of the V16 computer: what it passes on, what it keeps, and what it must not do."""

import re
import shutil
import subprocess

import pytest
from test_server import client, post

from v16 import server, system

ROOT = server.ROOT
HELLO = """//! title: Hello
//! folder: /PROGRAMS
use ui;
int clicks;
void main() {
    int e;
    fill(0, 0, 256, 192, NAVY);
    while (1) {
        e = wait_event();
        if (e == PRESS) { clicks++; dot(ev_x, ev_y, YELLOW); }
        if (e == KEY && ev_key == KEY_ESC) return;
    }
}
"""


def frame(session, cycles=240_000, **more):
    return post("frame", session, cycles=cycles, **more)


def switched_on(session, **more):
    post("boot", session, what="system", **more)
    for _ in range(40):
        f = frame(session)
        if f["system"]["post"] == system.READY:
            return f
    raise AssertionError("did not start")


def files(session):
    return {f["path"]: f for f in client.get("/api/os/files", headers={"X-Session": session}).json()["files"]}


def opened(session, path):
    number = files(session)[path]["number"]
    for _ in range(12):
        f = frame(session, requests=[system.OPEN << 12 | number] if _ == 0 else [])
    assert f["program"] == path
    return f


def test_geometry_of_windows_and_mouse():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is not installed")
    result = subprocess.run([node, "--test", str(ROOT / "ui" / "geometry.test.ts")], capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, result.stdout[-3000:]


def test_the_race_moves_evenly_and_on_the_road():
    """ui/race.test.ts: states that arrive unevenly, late steps and slow answers do not make a steady car hurry,
    hesitate, stand or jump; it climbs a hill on the drawn road, not in sixteenths of a metre; missed refreshes of the
    screen are counted at 60, 120 and 144 a second (they lower the automatic graphics)."""
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is not installed")
    result = subprocess.run([node, "--test", str(ROOT / "ui" / "race.test.ts")], capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, result.stdout[-3000:]


def test_programs_come_from_the_kernels_table_and_their_pictures_from_video_memory():
    f = switched_on("d1")
    assert f["system"]["list"] == [] and f["program"] == "KERNEL"
    opened("d1", "/PROGRAMS/UTILITIES/CALC.APP")
    f = opened("d1", "/PROGRAMS/EDITORS/NOTES.APP")
    assert [(p["number"], p["state"]) for p in f["system"]["list"]] == [(0, "suspended"), (1, "running")]
    machine = server._sessions["d1"].machine
    assert post("os/surface", "d1", surface=0)["video"] == server.picture(machine, 0, 0)
    before = machine.state()["instructions"]
    assert post("os/surface", "d1", surface=0) and machine.state()["instructions"] == before


def test_the_mouse_reaches_the_program_as_device_events():
    switched_on("d2")
    post("os/install", "d2", name="HELLO", source=HELLO)
    opened("d2", "/PROGRAMS/HELLO.APP")
    machine = server._sessions["d2"].machine
    frame("d2", mouse=[["move", 10, 20, 0], ["press", 200, 100, 1], ["release", 201, 100, 1], ["press", 3, 190, 1], ["release", 3, 190, 1]])
    d = machine.devices()
    dots = machine.dots(d["surface"], d["show_row"])
    assert dots[100][200] == dots[190][3] == 14 and dots[20][10] == 1
    built = server._sessions["d2"].built["/PROGRAMS/HELLO.APP"]
    clicks = next(a for s, a in built.program.symbols.items() if s.upper().endswith("CLICKS"))
    assert machine.read(clicks)[0] == 2


def test_own_programs_stay_on_the_disk_with_their_source():
    switched_on("d3")
    made = post("os/install", "d3", name="HELLO", source=HELLO)
    assert made["path"] == "/PROGRAMS/HELLO.APP"
    all_ = files("d3")
    assert all_["/PROGRAMS/HELLO.APP"]["title"] == "Hello" and all_["/PROGRAMS/HELLO.APP"]["language"] == "VC"
    assert post("os/text", "d3", number=all_["/PROGRAMS/SOURCE/HELLO.VC"]["number"])["text"] == HELLO
    # Another session starts later with the same disk, and CPU Lab still finds the source.
    switched_on("d4")
    assert "/PROGRAMS/HELLO.APP" in files("d4")
    source = post("os/source", "d4", name="/PROGRAMS/HELLO.APP")
    assert source["assembly"]["errors"] == [] and source["assembly"]["rows"][0]["address"] == system.APP
    assert system.FileSystem(system.taken_out(server._sessions["d4"].machine)).check() == []
    # The same name in the other language replaces it.
    post("os/install", "d4", name="HELLO", source="; a program\nLOADI R0, 0\nINT 15\n")
    assert "/PROGRAMS/SOURCE/HELLO.ASM" in files("d4") and "/PROGRAMS/SOURCE/HELLO.VC" not in files("d4")
    switched_on("d4", new_disk=True)
    assert "/PROGRAMS/HELLO.APP" not in files("d4")


def test_programs_of_the_system_are_protected():
    switched_on("d5")
    reply = client.post("/api/os/install", json={"name": "/PROGRAMS/UTILITIES/CALC.APP", "source": HELLO}, headers={"X-Session": "d5"})
    assert reply.status_code == 422 and "system" in reply.json()["detail"]
    bad = client.post("/api/os/install", json={"name": "X", "source": "void main() { y = 1; }"}, headers={"X-Session": "d5"})
    assert bad.status_code == 422 and bad.json()["detail"].startswith("Line 1")


def test_snapshots_bring_everything_back():
    switched_on("d6")
    opened("d6", "/SYSTEM/BIN/TERMINAL.APP")
    for c in "mkdir /temp/one\n":
        frame("d6", 80_000, keys=[[True, ord(c)], [False, ord(c)]])
    for _ in range(6):
        frame("d6")
    assert "/TEMP/ONE" in files("d6")
    machine = server._sessions["d6"].machine
    then, memory, disk = machine.state(), machine.read(0, 0x7000), machine.read_disk()
    number = post("os/snapshot", "d6", name="before")["number"]
    for c in "del /temp/one\n":
        frame("d6", 80_000, keys=[[True, ord(c)], [False, ord(c)]])
    for _ in range(6):
        frame("d6")
    assert "/TEMP/ONE" not in files("d6")
    post("os/restore", "d6", number=number)
    machine = server._sessions["d6"].machine
    now = machine.state()
    assert all(now[k] == then[k] for k in ("r", "pc", "sp", "flags", "instructions", "cycles"))
    assert machine.read(0, 0x7000) == memory and machine.read_disk() == disk
    assert "/TEMP/ONE" in files("d6")


def test_the_same_input_gives_the_same_computer():
    """Boot, open, click, type, switch: twice with the same clock, word for word."""
    def play(session):
        switched_on(session, new_disk=True)
        machine = server._sessions[session].machine
        server._sessions[session].set_clock = lambda: None
        opened(session, "/PROGRAMS/EDITORS/PAINT.APP")
        for i in range(12):
            frame(session, mouse=[["move", 40 + 9 * i, 60 + i, 0]] + ([["press", 40, 60, 1]] if i == 0 else []) + ([["release", 160, 80, 1]] if i == 11 else []))
        opened(session, "/SYSTEM/BIN/TERMINAL.APP")
        for c in "dir\n":
            frame(session, keys=[[True, ord(c)], [False, ord(c)]])
        s = machine.state()
        return [s[k] for k in ("r", "pc", "sp", "flags", "instructions")], machine.read_video(0), machine.read_video(1), machine.read(0x4000, 0x5000)
    clock = server.clock
    server.clock = lambda: (36_000, 9_834)
    try:
        assert play("d7") == play("d8")
    finally:
        server.clock = clock


def test_looking_from_the_other_workspace_changes_nothing():
    switched_on("d9")
    opened("d9", "/PROGRAMS/UTILITIES/CALC.APP")
    machine = server._sessions["d9"].machine
    state, memory = machine.state(), machine.read(0, 0x7000)
    for path, body in (("view", {}), ("os/surface", {"surface": 0}), ("os/source", {"name": "KERNEL"}), ("breakpoints", {"addresses": []}), ("settle", {"part": 0, "sets": []})):
        client.post(f"/api/{path}", json=body, headers={"X-Session": "d9"})
    assert server._sessions["d9"].machine is machine and machine.state() == state and machine.read(0, 0x7000) == memory
    post("step", "d9")
    post("back", "d9")
    assert machine.read(0, 0x7000) == memory and machine.state()["pc"] == state["pc"]


# ---------------------------------------------------------------- no application logic outside the V16

def test_the_laptop_has_no_way_to_write_into_the_running_machine():
    """The engine offers Python no function that changes registers or memory, except loading a program."""
    engine = (ROOT / "v16" / "engine.py").read_text(encoding="utf-8")
    reset = engine.split("    def reset", 1)[1].split("    def ", 1)[0]
    assert engine.count("self._write(") == reset.count("self._write(") == 2 and engine.count("v16_load(") == 1
    for name in ("server.py", "system.py"):
        text = (ROOT / "v16" / name).read_text(encoding="utf-8")
        assert "._write(" not in text and "set_register" not in text
    assert "os/write" not in (ROOT / "ui" / "src" / "api.ts").read_text(encoding="utf-8")


def test_the_interface_knows_nothing_about_games_and_applications():
    """Words that would appear if scores, boards or formulas were worked out in TypeScript."""
    text = "\n".join(p.read_text(encoding="utf-8") for p in (ROOT / "ui" / "src" / "desktop").glob("*.ts*"))
    for word in ("collision", "gravity", "velocity", "gameOver", "nextMove", "evaluate(", "eval(", "new Function", "putImageData"):
        assert word not in text, word
    assert not re.search(r"\b(score|best)\s*(\+=|\+\+|=\s*\w)", text)
