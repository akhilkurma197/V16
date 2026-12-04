"""Mouse, graphics controller, front panel and the larger disk, written from the tables in docs/SYSTEM.md.

Drawing is checked against a second, plain implementation in this file.
"""

import random
import re

import pytest
from test_devices import finish, registers
from test_engine import machine

from v16 import isa
from v16.disk import ROOT
from v16.hardware import Hardware

SECOND = 2_400_000
BLITTER = {name: 0xF8A0 + 2 * i for i, name in enumerate(("X", "Y", "W", "H", "COLOUR", "SX", "SY", "COMMAND"))}
GRAPHICS = {name: 0xF890 + 2 * i for i, name in enumerate(("SURFACE", "SHOW", "DRAW", "DATA", "DOT", "CHAR", "SIZE"))}
FILL, COPY, SHAPE, STAMP, FRAME = range(1, 6)


def store(**values):
    places = BLITTER | GRAPHICS
    return "".join(f"LOADI R1, {v & 0xFFFF}\nSTORE R1, [{places[name]}]\n" for name, v in values.items())


# ---------------------------------------------------------------- mouse

def test_mouse_position_buttons_and_events():
    m = machine("LOOP: JMP LOOP")
    for event in (("move", 10, 20), ("press", 11, 21, 1), ("move", 50, 60), ("press", 51, 61, 2), ("release", 52, 62, 1), ("wheel down", 53, 63)):
        m.mouse(*event)
    m.step()
    d = m.devices()
    assert (d["mouse_x"], d["mouse_y"], d["buttons"], d["inside"], d["event_count"]) == (53, 63, 2, 1, 4)
    m.mouse("leave")
    m.step()
    assert m.devices()["inside"] == 0 and m.devices()["mouse_x"] == 53


def test_a_program_reads_mouse_events_in_order():
    m = machine("""
        LOADI R5, 0x3000
NEXT:   LOAD R1, [0xF888]
        STORE R1, [R5]
        LOAD R2, [0xF88A]
        STORE R2, [R5+2]
        LOAD R3, [0xF88C]
        STORE R3, [R5+4]
        ADD R5, R5, 6
        CMP R1, 0
        JNZ NEXT
        HALT""")
    m.mouse("press", 1, 2, 3)
    m.mouse("wheel up", 200, 190)
    m.mouse("release", 5, 6, 3)
    assert Hardware().lockstep(m, 1000)[1] == ""
    assert m.read(0x3000, 9) == [0x301, 1, 2, 3, 200, 190, 0x302, 5, 6]
    assert m.read(0x3012, 3) == [0, 5, 6]


def test_lost_mouse_events_are_reported_once():
    m = machine("LOAD R1, [0xF880]\nLOAD R2, [0xF880]\nHALT")
    for i in range(17):
        m.mouse("press", i, i, 1)
    m.run()
    assert registers(m)[1:3] == [3, 1] and m.devices()["event_count"] == 16


def test_any_held_key_can_be_asked_for():
    m = machine("LOADI R1, 'w'\nSTORE R1, [0xF808]\nLOAD R2, [0xF808]\nLOADI R1, 's'\nSTORE R1, [0xF808]\nLOAD R3, [0xF808]\n"
                "LOADI R1, 300\nSTORE R1, [0xF808]\nLOAD R4, [0xF808]\nHALT")
    m.press(ord("w")), m.press(ord("s")), m.release(ord("s"))
    assert Hardware().lockstep(m, 100)[1] == ""
    assert registers(m)[2:5] == [1, 0, 0] and m.devices()["down"] == [ord("w")]


# ---------------------------------------------------------------- drawing, against a second implementation

class Picture:
    """The rules of docs/SYSTEM.md, one dot at a time."""

    def __init__(self, words):
        self.dots = [[w >> s & 15 for w in words[64 * y:64 * y + 64] for s in (12, 8, 4, 0)] for y in range(512)]

    def run(self, command, x, y, w, h, colour, sx, sy, draw):
        before = [row[:] for row in self.dots]
        for j in range(min(h, 512)):
            for i in range(min(w, 256)):
                if not (0 <= x + i < 256 and 0 <= y + j < 192 and draw + y + j < 512):
                    continue
                if command in (FILL, FRAME):
                    if command == FRAME and 0 < i < min(w, 256) - 1 and 0 < j < min(h, 512) - 1:
                        continue
                    self.dots[draw + y + j][x + i] = colour & 15
                elif sx + i < 256 and sy + j < 512:
                    value = before[sy + j][sx + i]
                    if command == COPY or value:
                        self.dots[draw + y + j][x + i] = colour & 15 if command == STAMP else value


def test_random_drawing_agrees_with_the_rules():
    rng = random.Random(16)
    for surface in (0, 5):
        commands = []
        for _ in range(60):
            c = dict(x=rng.randrange(-30, 270), y=rng.randrange(-30, 200), w=rng.choice([0, 1, 5, 16, 40, 300]), h=rng.choice([0, 1, 7, 16, 60]),
                     colour=rng.randrange(0x10000), sx=rng.randrange(256), sy=rng.randrange(500))
            if rng.random() < 0.5:                           # overlapping copies
                c["sx"], c["sy"] = max(0, min(255, c["x"] + rng.randrange(-5, 6))), max(0, c["y"] + rng.randrange(-5, 6))
            commands.append((rng.randrange(1, 6), c, rng.choice([0, 0, 192, 384])))
        m = machine(store(SURFACE=surface) + "".join(
            store(DRAW=draw, X=c["x"], Y=c["y"], W=c["w"], H=c["h"], COLOUR=c["colour"], SX=c["sx"], SY=c["sy"], COMMAND=command) + "NOP\n"
            for command, c, draw in commands) + "HALT")
        picture = Picture(m.read_video(surface, 0, 512))
        assert Hardware().lockstep(m.copy(), 100_000)[1] == ""
        for command, c, draw in commands:
            while m.recent(1) == [] or m.recent(1)[0]["text"] != "NOP":
                m.step()
            picture.run(command, draw=draw, **c)
            assert m.dots(surface, 0, 512) == picture.dots, (command, c, draw)
            m.step()


def test_characters_come_from_the_table_of_the_display():
    """Both tables are compared, and then the dots of every character."""
    js = (ROOT / "ui/src/computer/display.ts").read_text(encoding="utf-8").split("const FONT =")[1].split(";")[0]
    font = "".join(re.findall(r'"([0-9a-f ]+)"', js)).split()
    cpp = re.findall(r"\{((?:0x..,?){5})\}", (ROOT / "engine/font.hpp").read_text())
    assert [g.replace("0x", "").replace(",", "") for g in cpp] == font
    for scale in (1, 2):
        m = finish(store(SIZE=scale, COLOUR=0x2A, X=0, Y=0) + "LOADI R2, 32\nNEXT: STORE R2, [0xF89A]\nINC R2\nCMP R2, 52\nJNZ NEXT\nHALT")
        dots = m.dots(0, 0, 8 * scale)
        for k in range(20):
            columns = bytes.fromhex(font[k])
            for x in range(6):
                for y in range(8):
                    want = 10 if x < 5 and columns[x] >> y & 1 else 2
                    assert dots[y * scale + scale - 1][(6 * k + x) * scale] == want
        assert m.devices()["x"] == 120 * scale


def test_transparent_paper_leaves_the_picture():
    m = finish(store(X=0, Y=0, W=12, H=8, COLOUR=3, COMMAND=FILL, SIZE=1) + store(COLOUR=0x10F, CHAR=ord("H")) + "HALT")
    assert {d for row in m.dots(0, 0, 8) for d in row[:6]} == {3, 15}


def test_data_register_moves_four_dots_at_a_time():
    m = finish(store(X=248, Y=5, DATA=0x1234) + store(DATA=0x5678) + store(DATA=0x9ABC) +
               store(X=248, Y=5) + "LOAD R2, [0xF896]\nLOAD R3, [0xF896]\nLOAD R4, [0xF896]\nHALT")
    assert registers(m)[2:5] == [0x1234, 0x5678, 0x9ABC]
    dots = m.dots(0, 5, 2)
    assert dots[0][248:] == [1, 2, 3, 4, 5, 6, 7, 8] and dots[1][:4] == [9, 10, 11, 12]
    assert (m.devices()["x"], m.devices()["y"]) == (4, 6)


def test_drawing_takes_time_in_both_models():
    """One clock cycle for each word of four dots, twice that for a copy, on top of the access itself."""
    for command, dots in ((FILL, 64 * 32), (COPY, 2 * 64 * 32), (FRAME, 2 * 96), (9, 0)):
        m = finish(store(X=0, Y=0, W=64, H=32) + f"LOADI R1, {command}\nSTORE R1, [0xF8AE]\nHALT")
        assert m.recent(2)[1]["cycles"] == 6 + dots // 4, command


def test_step_back_undoes_drawing_and_redoing_gives_the_same():
    m = machine(store(X=3, Y=3, W=90, H=70, COLOUR=9, COMMAND=FILL) + store(SX=0, SY=0, X=40, Y=50, COMMAND=COPY) + "HALT")
    states = []
    while m.state()["status"] == "ready":
        states.append((m.read_video(0, 0, 192), m.devices(), m.state()["pc"]))
        m.step()
    end = m.read_video(0, 0, 192)
    for video, devices, pc in reversed(states):
        assert m.step_back()
        assert (m.read_video(0, 0, 192), m.devices(), m.state()["pc"]) == (video, devices, pc)
    m.run()
    assert m.read_video(0, 0, 192) == end
    # The recording can also be replayed by the hardware model, drawing included.
    assert all(step["difference"] == "" for step in Hardware().replay(m, m.state()["history"], 100))


def test_history_is_shortened_before_its_changes_are_overwritten():
    loop = store(X=0, Y=0, W=256, H=192) + "LOADI R2, 0\nL: INC R2\nSTORE R2, [0xF8A8]\nLOADI R1, 1\nSTORE R1, [0xF8AE]\nJMP L"
    m = machine(loop)
    m.run(2000)
    kept = m.state()["history"]
    assert 100 < kept < 1000                             # 12,288 words for each picture, 1,048,576 words kept
    colours = set()
    while m.step_back():
        colours.add(m.dots(0, 100, 1)[0][100])
    assert len(colours) == 16


def test_copies_of_a_machine_do_not_share_what_they_change():
    m = machine(store(X=0, Y=0, W=8, H=8, COLOUR=5, COMMAND=FILL) + "LOADI R1, 77\nSTORE R1, [0xF844]\nHALT")
    twin = m.copy()
    m.run()
    assert m.dots(0, 0, 1)[0][0] == 5 and twin.dots(0, 0, 1)[0][0] == 0
    assert m.read_disk(0, 1) == [77] and twin.read_disk(0, 1) == [0]
    twin.run()
    assert twin.read_video(0) == m.read_video(0)


# ---------------------------------------------------------------- disk, panel, clock

def test_the_disk_has_2048_blocks_and_wraps():
    m = finish("LOADI R1, 2047\nSTORE R1, [0xF840]\nLOADI R1, 255\nSTORE R1, [0xF842]\nLOADI R1, 9\nSTORE R1, [0xF844]\nSTORE R1, [0xF844]\n"
               "LOAD R2, [0xF840]\nLOADI R1, 2048\nSTORE R1, [0xF840]\nLOAD R3, [0xF840]\nHALT")
    assert m.read_disk(isa.DISK_WORDS - 1, 1) == [9] and m.read_disk(0, 1) == [9]
    assert registers(m)[2:4] == [0, 0]


def test_a_request_interrupts_through_its_own_vector():
    m = machine("""
        .vector 14, PANEL
        LOADI R1, 1
        STORE R1, [0xF8B4]
WAIT:   INC R2
        JMP WAIT
PANEL:  LOAD R3, [0xF8B2]
        STORE R3, [0xF864]
        IRET""")
    hw = Hardware()
    assert hw.lockstep(m, 50)[1] == "" and registers(m)[3] == 0
    m.request(0x1234)
    assert hw.lockstep(m, 50)[1] == ""
    assert registers(m)[3] == 0x1234 and m.devices()["request_count"] == 0 and m.devices()["busy"] == 0
    back = registers(m)[2]
    assert back > 10


def test_requests_wait_until_they_are_listened_to():
    m = machine("LOADI R1, 0\nLOOP: INC R1\nJMP LOOP")
    for i in range(10):
        m.request(i)
    m.run(100)
    assert m.devices()["requests"] == list(range(8)) and m.state()["status"] == "ready"


def test_date_and_cycle_counter():
    m = machine("L: LOAD R1, [0xF82C]\nLOAD R2, [0xF878]\nLOAD R3, [0xF87A]\nJMP L")
    m.set_time(86398)
    m.set_date(9834)
    m.step()
    assert registers(m)[1] == 9834
    m.run_cycles(3 * SECOND)
    m.run(8)
    r, cycles = registers(m), m.state()["cycles"]
    assert r[1] == 9835 and abs((r[3] << 16 | r[2]) - cycles) < 60


@pytest.mark.parametrize("seed", range(3))
def test_random_traffic_on_the_new_registers_in_lockstep(seed):
    rng = random.Random(seed)
    places = [0xF880 + 2 * i for i in range(32) if i not in (25, 26)] + [0xF808, 0xF836, 0xF838, 0xF840, 0xF842, 0xF844]
    for _ in range(12):
        code = []
        for r in range(8):
            code += [isa.encode(0x09, rd=r), rng.choice([rng.randrange(0x10000), rng.randrange(200), rng.randrange(6)])]
        for _ in range(200):
            code += [isa.encode(rng.choice((0x0A, 0x0B)), rd=rng.randrange(8)), rng.choice(places)]
        m = machine(f".org 0x100\n.word {', '.join(map(str, code))}\nHALT")
        hw = Hardware()
        while m.state()["status"] == "ready":
            m.mouse(rng.choice(("move", "press", "release", "wheel up", "leave")), rng.randrange(256), rng.randrange(192), rng.randrange(1, 4))
            if rng.random() < 0.2:
                m.request(rng.randrange(0x10000))
            assert hw.lockstep(m, rng.randrange(1, 40))[1] == ""
