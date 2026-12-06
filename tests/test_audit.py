"""What the documents promise about the whole machine, checked on the whole machine.

Three kinds of evidence are used here, and nothing that only searches the source for words:
  - the gate-level hardware executes the same instructions and reaches the same state (`lockstep`),
  - a bare engine, without the server, gets only the recorded input and reaches the same state,
  - the complete state (memory, stack, video memory, disk, devices, registers) is compared, not a part of it.
"""

import hashlib
import re
from pathlib import Path

import pytest

from computer import KEYS, TERMINAL, Computer, Open
from test_desktop import HELLO, files, frame, opened, switched_on
from test_server import client, post
from v16 import server, system
from v16.engine import Machine
from v16.hardware import Hardware

DOCS = Path(__file__).resolve().parent.parent / "docs"


def whole(m: Machine) -> dict:
    """Everything the machine consists of."""
    h = lambda words: hashlib.md5(repr(words).encode()).hexdigest()
    s = m.state()
    return {**{k: s[k] for k in s if k != "history"}, "devices": m.devices(), "memory": m.read(0, 32768), "disk": h(m.read_disk()),
            "video": [h(m.read_video(i, 0, 512)) for i in range(8)], "sent": m.sent(0)}


def assert_same(a: dict, b: dict) -> None:
    assert [k for k in a if a[k] != b[k]] == []


# ---------------------------------------------------------------- one program at a time

def test_nothing_of_a_waiting_program_goes_on_while_another_runs():
    """A waits in WAITKEY. B gets the processor. Until A is back, not one word of A changes, and no instruction of A is executed."""
    body = "int n, seen; void main() { while (1) { n++; seen = wait_key(); %s } }"
    c = Computer(programs={"/PROGRAMS/A.APP": body % "", "/PROGRAMS/B.APP": "int k; void main() { while (1) { k++; *0x9000 = k; } }"})
    c.open("/PROGRAMS/A.APP")
    c.type("xy")
    c.open("/PROGRAMS/B.APP", 400)
    area = lambda: c.machine.read_disk((256 + 88 * 0) * 256, 88 * 256)
    before, row = area(), next(p for p in c.processes["list"] if p["number"] == 0)
    for _ in range(20):
        c.run(50)
        states = [p["state"] for p in c.processes["list"]]
        assert states == ["suspended", "running"]
    assert area() == before and next(p for p in c.processes["list"] if p["number"] == 0) == row
    assert c.machine.read(0x9000)[0] > 1000                    # B had the time
    c.focus(0)
    assert [p["state"] for p in c.processes["list"]] == ["running", "suspended"]
    c.type("z")
    symbols = system.build(body % "", "A").program.symbols
    assert c.machine.read(symbols["G_N"])[0] == 4 and c.machine.read(symbols["G_SEEN"])[0] == ord("z")


# ---------------------------------------------------------------- every program is executed

@pytest.mark.parametrize("path", sorted(system.programs()))
def test_every_program_is_executed_by_the_gate_level_hardware_too(path):
    """From its first instruction, and while it gets keys and clicks: registers, flags, memory and devices agree after each
    instruction. So what a program does follows from its machine code, whoever executes it."""
    c, hw, mine = Computer(history=True), Hardware(), 0
    code = range(0x4000, 0x4000 + 2 * system.programs()[path].code)
    c.machine.set_breakpoints({0x4000})
    c.machine.request(system.OPEN << 12 | c.disk.find(path).number)
    assert c.machine.run(5_000_000) == "breakpoint"
    c.machine.set_breakpoints(set())

    def together(n: int) -> int:
        agreed = hw.lockstep(c.machine, n)
        assert agreed == (n, "")
        return sum(t["pc"] in code for t in c.machine.recent(n))

    mine += together(4000)
    for key in ("<enter>", "<down>", "2", " ", "<left>", "a"):
        c.machine.press(KEYS.get(key) or ord(key))
        c.machine.mouse("move", 60, 90)
        c.machine.mouse("press", 60, 90, 1)
        for _ in range(3):
            mine += together(900)
            c.run(8)
        c.machine.release(KEYS.get(key) or ord(key))
        c.machine.mouse("release", 60, 90, 1)
    assert mine > (100 if path not in CONSOLE else 10), mine


CONSOLE = {p for p, built in system.programs().items() if built.words[5] & system.CONSOLE and p != TERMINAL}      # over at once without an argument


@pytest.mark.parametrize("path, command", [
    ("/PROGRAMS/UTILITIES/PACK.APP", "pack /DOCUMENTS /TEMP/X.ARC"), ("/PROGRAMS/UTILITIES/ASM.APP", "asm /TEMP/S.ASM"), ("/PROGRAMS/UTILITIES/CC.APP", "cc /TEMP/S.VC")])
def test_tools_of_the_terminal_are_executed_by_the_hardware(path, command):
    c = Computer(history=True)
    fs = c.disk
    for name, text in (("/TEMP/S.VC", "void main() { putn(6 * 7); }\n"), ("/TEMP/S.ASM", "start: LOADI R0, 0\nINT 15\n")):
        fs.put(name, [ord(x) for x in text])
    system.insert(c.machine, fs.words)
    c.machine.enable_history()
    c.open(TERMINAL)
    c.type(command + "<enter>")
    code, hw, mine, name = range(0x4000, 0x4000 + 2 * system.programs()[path].code), Hardware(), 0, path.rpartition("/")[2]
    for _ in range(400):
        if c.running == name:
            break
        c.run(5)
    for _ in range(60):
        if c.running != name or mine > 1000:
            break
        assert hw.lockstep(c.machine, 1500) == (1500, "")
        mine += sum(t["pc"] in code for t in c.machine.recent(1500))
        c.run(20)
    assert mine > 1000


# ---------------------------------------------------------------- the kernel does the work of the system

def test_every_word_of_the_disk_is_moved_by_an_instruction_of_the_kernel():
    """Starting, loading, the file system and the shell: who touches the disk controller? Always STORE or LOAD, always at a kernel address."""
    c = Computer(history=True, boot=False)
    m, top = c.machine, 0x3000
    m.watch("DISK")
    seen = {"reads": 0, "writes": 0}

    def follow(ms: float) -> None:
        end = m.state()["cycles"] + int(ms * 2400)
        while m.state()["cycles"] < end:
            if m.run_cycles(end - m.state()["cycles"]) == "device":
                t = m.recent(1)[0]
                assert 0x100 <= t["pc"] < top and t["text"].startswith(("LOAD", "STORE")), t
                seen["writes" if t["text"].startswith("STORE") else "reads"] += 1

    follow(1500)
    assert m.devices()["post"] == system.READY and seen["reads"] > 1000
    m.request(system.OPEN << 12 | c.disk.find(TERMINAL).number)
    follow(300)
    assert c.running == "TERMINAL.APP"
    before = dict(seen)
    for key in "mkdir /temp/new\n":
        m.press(10 if key == "\n" else ord(key))
        follow(30)
        m.release(10 if key == "\n" else ord(key))
    follow(400)
    assert c.disk.find("/TEMP/NEW").kind == 1 and seen["writes"] > before["writes"] and c.disk.check() == []


def test_a_command_is_executed_by_the_gate_level_hardware_from_the_key_to_the_disk():
    """MKDIR from the Enter key to the changed directory: terminal, system call, file system and disk, all in lockstep."""
    c = Computer(history=True)
    c.open(TERMINAL)
    c.type("mkdir /temp/new")
    hw = Hardware()
    c.machine.press(10)
    for _ in range(60):
        assert hw.lockstep(c.machine, 4000) == (4000, "")
        if c.disk.find("/TEMP/NEW"):
            break
    assert c.disk.find("/TEMP/NEW") and c.disk.check() == []


# ---------------------------------------------------------------- the laptop adds nothing

def test_a_bare_engine_with_the_recorded_input_becomes_the_same_computer():
    """A session of the server with the interface's requests, against an engine that never saw the server."""
    switched_on("audit", new_disk=True)
    session = server._sessions["audit"]
    bare = Machine(history=False)
    system.insert(bare, system.original())
    system.boot(bare)
    opened("audit", "/PROGRAMS/GAMES/SNAKE.APP")
    for i in range(30):
        frame("audit", 100_000, keys=[[True, 10 + i % 2 * -7], [False, 10 + i % 2 * -7]], mouse=[["move", 5 * i, 100, 0], ["press", 5 * i, 100, 1], ["release", 5 * i, 100, 1]])
        for path, body in (("view", {"trace": True}), ("os/surface", {"surface": 1}), ("breakpoints", {"addresses": []})):
            post(path, "audit", **body)
    opened("audit", TERMINAL)
    for c in "mkdir /temp/x\n":
        frame("audit", 90_000, keys=[[True, ord(c)], [False, ord(c)]])
    frame("audit", 600_000)
    assert "/TEMP/X" in files("audit")
    m = session.machine
    bare.inputs = m.inputs
    bare.run(m.state()["instructions"])
    assert_same(whole(m), whole(bare))


def test_no_request_changes_the_machine_except_those_that_say_so():
    """Every other address of the server is called while the computer stands still, and the complete state stays."""
    switched_on("still")
    opened("still", "/PROGRAMS/UTILITIES/CALC.APP")
    machine = server._sessions["still"].machine
    before = whole(machine)
    gate = {"part": 0, "node": 1, "value": True}
    changing = {"load", "step", "back", "seek", "run", "reset", "boot", "frame", "rewind", "install", "cache", "os/install", "os/restore"}
    bodies = {"assemble": {"source": "HALT"}, "past": {"back": 1}, "waves": {"first": 0, "count": 1}, "breakpoints": {"addresses": [0x4000]}, "settle": {"part": 0, "sets": [[0]]},
              "os/text": {"number": 3}, "os/surface": {"surface": 0}, "os/source": {"name": "KERNEL"}, "os/build": {"name": "A", "source": "void main() { }"},
              "os/snapshot": {"name": "x"}, "os/forget": {"number": 1}, "faults": {"faults": []}, "adder": {"adder": "ripple"}, "lockstep": {"source": "HALT"}, "compare": {"source": "HALT"},
              "coverage": {"source": "HALT", "part": 0}, "diagnose": {"source": "HALT"}, "draw": {"stage": "half", "gates": [], "outs": [None, None]}}
    called = 0
    for route in server.app.routes:
        path = getattr(route, "path", "")
        name = path.removeprefix("/api/")
        if not path.startswith("/api/") or name in changing:
            continue
        for method in route.methods & {"GET", "POST"}:
            reply = client.request(method, path, headers={"X-Session": "still"}, **({"json": bodies.get(name, {})} if method == "POST" else {}))
            assert reply.status_code < 500, path
            called += reply.status_code == 200
            assert server._sessions["still"].machine is machine, path
            assert_same(before, whole(machine))
    assert called > 20


# ---------------------------------------------------------------- time, and back

def test_step_back_over_suspension_input_disk_and_line_together():
    """In windows of 5,000 instructions from a key to a file on the disk and a change of programs. The complete state is compared."""
    c = Computer(history=True)
    m = c.machine
    c.open("/PROGRAMS/UTILITIES/CALC.APP")
    c.open(TERMINAL)
    c.type("mkdir /temp/q")
    m.press(10)
    m.receive(b"abc")
    events, kinds = [lambda: m.mouse("press", 9, 9, 1), lambda: m.request(system.FOCUS << 12 | (i > 24)), lambda: m.cable(True, True), lambda: m.press(ord("7")), lambda: None], set()
    for i in range(60):
        m.step()                                               # what has arrived is seen by the next instruction
        m.step_back()
        before = whole(m)
        m.run(2500)
        events[i % 5]()
        m.run(2500)
        after = whole(m)
        for _ in range(after["instructions"] - before["instructions"]):
            assert m.step_back()
        assert_same(whole(m), before)
        m.run(5000)
        assert_same(whole(m), after)
        kinds |= {k for k in ("disk", "video") if before[k] != after[k]} | {f"running {c.running}"}
    assert {"disk", "video", "running TERMINAL.APP", "running CALC.APP"} <= kinds and c.disk.find("/TEMP/Q")


def test_step_back_does_not_go_behind_a_file_that_the_laptop_wrote():
    switched_on("w", new_disk=True)
    opened("w", TERMINAL)
    for c in "mkdir /temp/k\n":
        frame("w", 90_000, keys=[[True, ord(c)], [False, ord(c)]])
    frame("w", 300_000)
    post("os/install", "w", name="HELLO", source=HELLO)
    m = server._sessions["w"].machine
    while m.step_back():
        pass
    assert system.FileSystem(system.taken_out(m)).check() == [] and {"/TEMP/K", "/PROGRAMS/HELLO.APP"} <= set(files("w"))


def test_a_snapshot_is_the_whole_machine_and_goes_on_like_it():
    switched_on("snap")
    server._sessions["snap"].set_clock = lambda: None
    opened("snap", "/PROGRAMS/GAMES/SNAKE.APP")
    frame("snap", 400_000, keys=[[True, 10]])                  # Enter is still held when the snapshot is taken
    then = whole(server._sessions["snap"].machine)
    number = post("os/snapshot", "snap", name="now")["number"]
    server._sessions["snap"].machine.run_cycles(3_000_000)
    later = whole(server._sessions["snap"].machine)
    for _ in range(2):                                         # it can be used again
        frame("snap", 400_000, keys=[[False, 10], [True, 27]])
        opened("snap", "/PROGRAMS/EDITORS/NOTES.APP")
        post("os/restore", "snap", number=number)
        m = server._sessions["snap"].machine
        assert_same(whole(m), then)
        m.run_cycles(3_000_000)
        assert_same(whole(m), later)
    assert client.get("/api/os/snapshots", headers={"X-Session": "another page"}).json() == []


# ---------------------------------------------------------------- one kept disk, several windows

def make(session, name):
    for c in f"mkdir /temp/{name}\n":
        frame(session, 90_000, keys=[[True, ord(c)], [False, ord(c)]])
    f = frame(session, 600_000)
    assert f"/TEMP/{name}".upper() in files(session)
    return f


def test_an_old_window_cannot_overwrite_the_files_of_a_new_one():
    switched_on("old", new_disk=True)
    opened("old", TERMINAL)
    assert make("old", "a")["kept"]
    assert frame("old", 1)["kept"]
    switched_on("new")                                         # gets what the old one wrote, also in the last second
    assert "/TEMP/A" in files("new")
    opened("new", TERMINAL)
    assert make("new", "b")["kept"]
    server._sessions["old"].looked = 0
    assert not make("old", "c")["kept"]                        # it goes on, and is told
    server._sessions["old"].looked = 0
    frame("old", 400_000)
    switched_on("third")
    there = files("third")
    assert "/TEMP/A" in there and "/TEMP/B" in there and "/TEMP/C" not in there
    post("reset", "old")                                       # Restart here with the disk
    for _ in range(40):
        f = frame("old")
    assert f["kept"] and "/TEMP/B" in files("old") and "/TEMP/C" not in files("old")
    server._sessions["third"].looked, server._sessions["third"].written = 0, True
    assert not frame("third")["kept"]


# ---------------------------------------------------------------- the documents and the machine

COMPUTER, SYSTEM = ((DOCS / name).read_text(encoding="utf-8") for name in ("COMPUTER.md", "SYSTEM.md"))
REGISTERS = {int(a, 16): (name, use) for a, name, use in re.findall(r"^\| `(F8[0-9A-F]{2})` \| `(\w+)` \| (RW|R|W) \|", COMPUTER, re.M)}


def after(source: str) -> Machine:
    from test_engine import machine
    m = machine(source + "\nHALT")
    m.run()
    assert m.state()["status"] == "halted"
    return m


def test_registers_of_the_document_are_those_of_the_devices():
    """An address that is not in the document reads 0 and ignores a write. One marked R ignores a write, RW keeps at least a bit."""
    plain = after("NOP\nLOADI R1, 1\nNOP").devices()
    assert len(REGISTERS) > 60
    for a in range(0xF800, 0xF900, 2):
        name, use = REGISTERS.get(a, ("", ""))
        changed = after(f"LOADI R1, 1\nSTORE R1, [{a}]").devices()
        wrote = {k for k in plain if plain[k] != changed[k]}
        m = after(f"LOADI R1, 1\nSTORE R1, [{a}]\nLOAD R2, [{a}]")
        if not use:
            assert not wrote and m.state()["r"][2] == 0, hex(a)
        elif use == "R":
            assert not wrote, (hex(a), name, wrote)
        elif use == "RW" and name not in ("IRQ_DONE", "LINE_DATA", "RANDOM", "DISK_DATA", "VIDEO_DATA", "DOT", "TIMER_DONE", "PLAYING",
                                               "MAP_DATA"):    # MAP_DATA: the entry MAP_AT names; entry 0 is fixed
            assert m.state()["r"][2] == 1 or wrote, (hex(a), name)


def test_memory_map_disk_layout_and_vectors_of_the_document_are_those_of_the_kernel():
    k = system.kernel()
    value = lambda name: int(re.search(rf"\.equ {name},\s+(\w+)", k_source)[1], 0)
    k_source = system.kernel_source()
    ranges = {(int(a, 16), int(b, 16)) for a, b in re.findall(r"^\| `0x(\w{4})`–`0x(\w{4})` \|", SYSTEM, re.M)}
    code = [r.address + 2 * len(r.words) for r in k.rows if r.kind == "code"]
    data = [(r.address, r.address + 2 * len(r.words)) for r in k.rows if r.kind != "code"]
    assert {(0, 0x1F), (0x100, value("EXTRA") - 1), (value("EXTRA"), value("EXTRA_TOP") - 1), (0x3000, 0x3FFF),
            (value("APP"), value("APP_TOP") - 1), (value("STACKS"), 0xEFFF), (0xF000, 0xFFFF)} <= ranges
    assert (value("EXTRA"), value("EXTRA_TOP")) == (system.EXTRA, system.EXTRA_TOP) == (0x2000, 0x3000)
    assert max(code) <= value("EXTRA") and min(a for a, _ in data) >= 0x3000 and max(b for _, b in data) <= 0x4000
    assert k.symbols["PROCS"] == 0x3000
    blocks = re.findall(r"^\| (\d+)(?:–(\d+))? \|", SYSTEM.split("## 4. Files")[1].split("## 5.")[0], re.M)
    numbers = [(int(a), int(b or a)) for a, b in blocks]
    swap, each, fs = value("SWAP"), value("SWAP_EACH"), value("FS")
    assert (swap, swap + 8 * each - 1) in numbers and (fs, fs) in numbers and (value("FS_FAT"), value("FS_FAT") + 4) in numbers
    assert (value("FS_DIR"), value("FS_DIR") + value("ENTRIES") // 8 - 1) in numbers and (fs + value("FS_DATA"), 2047) in numbers
    assert fs + value("FS_BLOCKS") == 2048
    assert (system.FS, system.ENTRIES, system.BLOCKS) == (fs, value("ENTRIES"), value("FS_BLOCKS"))
    assert set(k.vectors) == {*range(13), 14, 15} and "vector 14" in SYSTEM and "`INT 15`" in SYSTEM


def test_the_address_map_of_the_document_is_that_of_the_decoder():
    rows = {(int(a, 16), int(b, 16)): text for a, b, text in re.findall(r"^\| `0x(\w{4})`–`0x(\w{4})` \| (.*?) \|", COMPUTER, re.M)}
    names = {"Picture": "PICTURE", "Text": "TEXT"}
    for (a, b), text in rows.items():
        if a < 0xF000:
            continue
        for address in range(a, b + 1, 32):
            m = after(f"LOAD R1, [{address}]")
            used = {u for u, v in m.bus().items() if v["reads"] and u != "RAM"}
            if text.startswith("Device"):
                from v16 import isa
                assert used == {isa.UNITS[2 + (address - 0xF800) // 16]}, hex(address)
            else:
                assert used == ({names[text.split()[0]]} if text.split()[0] in names else set()), (hex(address), used)
