"""The serial line: its registers, the cable between two machines, and the program Link at both ends."""

import random

from test_devices import finish, registers
from test_engine import machine
from test_server import client, post

from v16 import server, system
from v16.engine import Machine
from v16.hardware import Hardware

BYTE = 625
SEND = "W{n}: LOAD R1, [0xF8C0]\nLOADI R6, 2\nAND R1, R6\nJZ W{n}\nLOADI R1, {v}\nSTORE R1, [0xF8C2]\n"


# ---------------------------------------------------------------- the registers

def test_status_without_a_cable():
    m = finish("LOAD R1, [0xF8C0]\nLOADI R2, 65\nSTORE R2, [0xF8C2]\nLOAD R3, [0xF8C0]\nLOAD R4, [0xF8C0]\nLOAD R5, [0xF8C2]\nHALT")
    assert registers(m)[1:6] == [0, 65, 8, 0, 0]               # lost, told once; nothing to read is 0
    assert m.sent(0) == b""


def test_bytes_are_received_in_order_and_taken_by_reading():
    m = machine("LOAD R1, [0xF8C0]\nLOAD R2, [0xF8C6]\nLOAD R3, [0xF8C2]\nLOAD R4, [0xF8C2]\nLOAD R5, [0xF8C2]\nLOAD R6, [0xF8C0]\nLOAD R7, [0xF8C6]\nHALT")
    m.receive(bytes([1, 255, 0]))
    assert Hardware().lockstep(m, 100)[1] == ""
    assert registers(m)[1:8] == [1, 3, 1, 255, 0, 0, 0]


def test_sixty_four_places():
    m = machine("LOAD R1, [0xF8C6]\nLOAD R2, [0xF8C0]\nLOAD R3, [0xF8C0]\nHALT")
    m.receive(bytes(range(100, 165)))
    m.run()
    assert registers(m)[1:4] == [64, 9, 1]                     # the 65th was lost
    assert m.devices()["line"] == list(range(100, 164))


def test_a_byte_takes_625_cycles():
    """The loop writes when the line says that it may. Between two bytes are at least 625 cycles, and little more."""
    m = machine("".join(SEND.format(n=n, v=n) for n in range(20)) + "HALT")
    m.cable(True, True)
    times = []
    while m.state()["status"] == "ready":
        before = m.devices()["line_sent"]
        m.step()
        if m.devices()["line_sent"] != before:
            times.append(m.state()["cycles"])
    assert m.sent(0) == bytes(range(20))
    gaps = [b - a for a, b in zip(times, times[1:])]
    assert all(BYTE <= g < BYTE + 40 for g in gaps), gaps


def test_too_fast_or_not_allowed_is_lost():
    m = machine("LOADI R1, 0x1FF\nSTORE R1, [0xF8C2]\nSTORE R1, [0xF8C2]\nLOAD R2, [0xF8C0]\nHALT")
    m.cable(True, True)
    assert Hardware().lockstep(m, 100)[1] == ""
    assert m.sent(0) == b"\xff" and registers(m)[2] == 12      # connected, one lost, the first still on its way
    m = machine("LOAD R2, [0xF8C0]\nSTORE R2, [0xF8C2]\nLOAD R3, [0xF8C0]\nHALT")
    m.cable(True, False)                                       # the other end is full
    m.run()
    assert m.sent(0) == b"" and registers(m)[2:4] == [4, 12]


def test_loop_back_stays_inside():
    m = machine("LOADI R1, 1\nSTORE R1, [0xF8C4]\n" + SEND.format(n=1, v=200) + "LOAD R2, [0xF8C2]\nLOAD R3, [0xF8C4]\nHALT")
    m.cable(True, True)
    assert Hardware().lockstep(m, 2000)[1] == ""
    assert registers(m)[2:4] == [200, 1] and m.sent(0) == b""


ECHO = """
L:      LOAD R1, [0xF8C0]
        MOV  R2, R1
        LOADI R6, 1
        AND  R2, R6
        JZ   L
        LOAD R3, [0xF8C2]
        INC  R3
W:      LOAD R1, [0xF8C0]
        LOADI R6, 2
        AND  R1, R6
        JZ   W
        STORE R3, [0xF8C2]
        JMP  L
"""


def test_step_back_and_replay():
    m = machine(ECHO)
    m.cable(True, True)
    m.receive(b"ab")
    m.run(40)
    m.receive(b"z")
    m.run(2000)
    end, sent, devices = m.state(), m.sent(0), m.devices()
    assert sent == b"bc{"
    for _ in range(2010):
        assert m.step_back()
    assert m.sent(0) == b"b" and m.ahead
    m.run(2010)
    assert m.state()["cycles"] == end["cycles"] and m.devices() == devices and m.sent(0) == sent and not m.ahead
    twin = machine(ECHO)                                       # the same inputs at the same instructions
    twin.inputs = m.inputs
    twin.run(2040)
    assert twin.devices() == devices and twin.sent(0) == sent


def test_random_traffic_in_both_models():
    rng = random.Random(5)
    for _ in range(12):
        source = ["LOADI R1, 1"]
        for _ in range(150):
            register, r = rng.choice([0, 0, 2, 2, 4, 6, 8]), rng.randint(1, 6)
            source.append(f"LOAD R{r}, [0x{0xF8C0 + register:X}]" if rng.random() < .6 else f"STORE R{r}, [0x{0xF8C0 + register:X}]")
        m = machine("\n".join(source + ["HALT"]))
        twin = Hardware()
        for _ in range(8):
            m.receive(rng.randbytes(rng.randint(0, 30)))
            m.cable(rng.random() < .8, rng.random() < .8)
            assert twin.lockstep(m, rng.randint(5, 30))[1] == ""


# ---------------------------------------------------------------- two machines and a wire

class Wire:
    """Carries the bytes between two machines as the server does, but every `step` milliseconds and with errors if wanted."""

    def __init__(self, a, b, step=4, damage=0.0, seed=1):
        self.machines, self.taken, self.waiting = (a, b), [0, 0], [bytearray(), bytearray()]
        self.step, self.damage, self.rng, self.damaged = step, damage, random.Random(seed), 0
        for m in self.machines:
            m.cable(True, True)
        self.taken = [m.devices()["line_sent"] for m in self.machines]

    def run(self, ms):
        for _ in range(int(ms / self.step)):
            for i, m in enumerate(self.machines):
                m.run_cycles(int(self.step * 2400))
                for byte in m.sent(self.taken[i]):
                    if self.rng.random() < self.damage:
                        self.damaged += 1
                        if self.rng.random() < .5:
                            continue
                        byte ^= 1 << self.rng.randrange(8)
                    self.waiting[1 - i].append(byte)
                self.taken[i] = m.devices()["line_sent"]
            for i, m in enumerate(self.machines):
                room = 64 - m.devices()["line_count"]
                m.receive(bytes(self.waiting[i][:room]))
                del self.waiting[i][:room]
                clear = len(self.waiting[1 - i]) <= 64
                if m.devices()["line_cable"] != 1 + 2 * clear:
                    m.cable(True, clear)


def test_two_machines_talk():
    a = machine("".join(SEND.format(n=n, v=n * 7) for n in range(30)) + "Z: JMP Z")
    b = machine(ECHO)
    Wire(a, b).run(60)
    assert a.devices()["line"] == [n * 7 + 1 & 255 for n in range(30)]


# ---------------------------------------------------------------- the program Link on two computers

LINK = "/PROGRAMS/UTILITIES/LINK.APP"


def pair(both=True, **wire):
    from computer import Computer, Open
    a, b = Open(LINK), Open(LINK) if both else Computer()
    w = Wire(a.machine, b.machine, **wire)
    a.run = b.run = w.run                                      # time passes for both
    w.run(1500 if not wire.get("damage") else 8000)
    return a, b, w


def put_file(c, path, words):
    """Into the disk of a computer that is on."""
    fs = c.disk
    fs.put(path, words)
    system.insert(c.machine, fs.words)


def test_link_finds_the_other_computer_and_notices_when_it_goes():
    a, b, w = pair()
    assert a["known"] == b["known"] == 1
    b.type("<esc>")
    w.run(1000)
    a.type("hello<enter>")
    w.run(9000)
    assert a["known"] == 0                                     # nobody answered
    b.open(LINK)
    w.run(2500)
    assert a["known"] == b["known"] == 1
    a.machine.cable(False, False)
    a.machine.run_cycles(240_000)
    assert a["cable"] == 0 and a["known"] == 0


def test_link_carries_messages_in_both_directions():
    a, b, w = pair()
    a.type("Hi there, 16 bits?<enter>")
    b.type("Yes!<enter>")
    w.run(400)
    assert b.string("get")[:18] == "Hi there, 16 bits?" and a.string("get")[:4] == "Yes!"
    assert a["waiting"] == b["waiting"] == 0 and not a.string("ready")
    lit = [sum(row.count(15) for row in c.dots()[17:167]) for c in (a, b)]
    assert lit[0] > 30 and lit[1] > 100                        # in white: what the other one wrote


def send_file(a, w, path, ms):
    a.type("<tab>" + "<back>" * 11 + path + "<enter>", 20)
    w.run(ms)


def test_link_sends_a_program_and_never_writes_over_a_file():
    a, b, w = pair()
    words = a.content("/PROGRAMS/UTILITIES/UNITS.APP")
    send_file(a, w, "/PROGRAMS/UTILITIES/UNITS.APP", 9000)
    assert b.content("/DOCUMENTS/UNITS.APP") == words
    send_file(a, w, "/PROGRAMS/UTILITIES/UNITS.APP", 9000)
    assert b.content("/DOCUMENTS/UNITS-2.APP") == words and b.content("/DOCUMENTS/UNITS.APP") == words
    assert b.disk.check() == [] and not a["sending"] and not b["taking"]


def test_link_sends_files_of_every_size():
    a, b, w = pair()
    rng = random.Random(8)
    for n in (0, 1, 63, 64, 65, 300):
        words = [rng.randrange(65536) for _ in range(n)]
        name = f"N{n}.DAT"
        b_before = b.content("/DOCUMENTS/" + name)
        assert b_before is None
        put_file(a, "/DATA/" + name, words)
        send_file(a, w, "/DATA/" + name, 1500)
        assert b.content("/DOCUMENTS/" + name) == words, n


def test_link_repeats_what_was_damaged_on_the_way():
    a, b, w = pair(damage=0.002, seed=4)
    words = [i * 2654 + 7 & 0xFFFF for i in range(1500)]
    put_file(a, "/DATA/BIG.DAT", words)
    send_file(a, w, "/DATA/BIG.DAT", 45_000)
    assert w.damaged > 4
    assert b.content("/DOCUMENTS/BIG.DAT") == words


def test_link_stops_when_the_other_one_goes_away():
    a, b, w = pair()
    send_file(a, w, "/PROGRAMS/GAMES/CHESS.APP", 2000)
    assert a["sending"] == 1 and b["taking"] == 1
    b.type("<esc>")
    w.run(10_000)
    assert a["sending"] == a["known"] == 0
    assert b.content("/DOCUMENTS/CHESS.APP") is None and b.disk.check() == []
    a, b, w = pair()
    send_file(a, w, "/PROGRAMS/GAMES/CHESS.APP", 2000)
    a.type("<esc>")
    w.run(11_000)
    assert b["taking"] == 0 and b.content("/DOCUMENTS/CHESS.APP") is None and b.disk.check() == []


def test_link_is_refused_by_a_full_disk():
    a, b, w = pair()
    fs = b.disk
    while True:
        try:
            fs.put(f"/DATA/FULL{len(fs.entries())}.DAT", [1] * 256 * (40 if len(fs.entries()) < 185 else 1))
        except Exception:
            break
    system.insert(b.machine, fs.words)
    before = {e.name for e in b.disk.entries()}
    send_file(a, w, "/PROGRAMS/GAMES/CHESS.APP", 3000)
    assert a["sending"] == 0 and {e.name for e in b.disk.entries()} == before


def test_link_says_when_there_is_no_such_file():
    a, b, w = pair()
    for path in ("/NOTHING.TXT", "/DOCUMENTS"):
        send_file(a, w, path, 300)
        assert not a["sending"] and not a.string("wanted") and a["known"]


# ---------------------------------------------------------------- the cable of the server

def frames(n, *sessions, **first):
    for i in range(n):
        for s in sessions:
            post("frame", s, cycles=40_000, **(first.get(s, {}) if i == 0 else {}))


def open_link(*sessions):
    for s in sessions:
        number = next(f["number"] for f in client.get("/api/os/files", headers={"X-Session": s}).json()["files"] if f["path"] == LINK)
        frames(1, s, **{s: {"requests": [system.OPEN << 12 | number]}})
    frames(200, *sessions)


def variable(session, name, n=1):
    m = server._sessions[session].machine
    v = m.read(system.programs()[LINK].program.symbols[f"G_{name.upper()}"], n)
    return v[0] if n == 1 else v


def keys(session, text, *all_of_them):
    for c in text:
        code = 10 if c == "\n" else ord(c)
        frames(3, *all_of_them, **{session: {"keys": [(True, code), (False, code)]}})


def test_two_windows_are_connected_and_keep_their_own_disks():
    post("boot", "one", what="system", number=1)
    frames(90, "one")
    assert server._sessions["one"].machine.devices()["line_cable"] == 0
    post("boot", "two", what="system", number=2)
    frames(90, "one", "two")
    assert server._sessions["one"].machine.devices()["line_cable"] == 3
    open_link("one", "two")
    assert variable("one", "known") == variable("two", "known") == 1
    keys("one", "over the cable\n", "one", "two")
    frames(30, "one", "two")
    assert variable("two", "get", 14) == list(b"over the cable")
    before = server._sessions["two"].machine.devices()["line_sent"], len(server._sessions["two"].machine.inputs)

    post("rewind", "one", seconds=2)                           # computer 1 goes back and does the same again
    assert server._sessions["one"].machine.ahead
    given = server._sessions["one"].given
    while server._sessions["one"].machine.ahead:
        frames(1, "one", "two")
        if server._sessions["one"].machine.ahead:              # otherwise it is in its new future already
            assert server._sessions["one"].given == given      # nothing is sent twice
    frames(30, "one", "two")
    assert variable("one", "known") == variable("two", "known") == 1
    assert before[1] <= len(server._sessions["two"].machine.inputs)

    for s, number, name in (("one", 1, "disk.img"), ("two", 2, "disk2.img")):
        assert server._sessions[s].number == number and server.drives[number].path.name == name and server.drives[number].path.exists()
    assert server.drives[1].path != server.drives[2].path
    keys("one", "\x1b", "one", "two")


def test_a_closed_window_is_no_longer_connected(monkeypatch):
    for s, number in (("one", 1), ("two", 2)):
        post("boot", s, what="system", number=number)
    frames(60, "one", "two")
    assert server._sessions["one"].machine.devices()["line_cable"] == 3
    monkeypatch.setattr(server.cable, "AWAY", 0.0)
    frames(2, "one")
    assert server._sessions["one"].machine.devices()["line_cable"] == 0


def test_the_newest_window_of_a_computer_has_the_cable():
    for s, number in (("one", 1), ("two", 2), ("new", 1)):
        post("boot", s, what="system", number=number)
    frames(60, "one", "two", "new")
    assert [server._sessions[s].machine.devices()["line_cable"] for s in ("one", "two", "new")] == [0, 3, 3]


def test_files_of_the_second_computer_stay_on_its_own_disk():
    post("boot", "one", what="system", number=1)
    post("boot", "two", what="system", number=2)
    frames(60, "one", "two")
    made = post("os/install", "two", name="SECOND", source="void main() { }")
    assert made["path"] == "/PROGRAMS/SECOND.APP"
    post("boot", "one again", what="system", number=1)
    post("boot", "two again", what="system", number=2)
    there = [[f["path"] for f in client.get("/api/os/files", headers={"X-Session": s}).json()["files"]] for s in ("one again", "two again")]
    assert made["path"] not in there[0] and made["path"] in there[1]


def test_one_window_can_become_the_other_computer():
    post("boot", "x", what="system", number=1)
    post("boot", "x", what="system", number=2)
    assert server._sessions["x"].number == 2
    post("reset", "x")                                         # and stays it
    assert server._sessions["x"].number == 2
    assert client.post("/api/boot", json={"number": 3}, headers={"X-Session": "x"}).status_code == 422
