"""The whole computer, used from outside: keys go in, and the screen, sound and disk are looked at."""

from collections import deque

import pytest

from v16 import disk
from v16.assembler import assemble
from v16.disk import assemble_app, screen
from v16.engine import Machine
from v16.hardware import Hardware

MS, SECOND = 2_400, 2_400_000
UP, DOWN, LEFT, RIGHT, ACTION, ENTER, ESCAPE = 1, 2, 3, 4, 5, 10, 27


class Computer:
    """A machine with somebody at the keyboard."""

    def __init__(self, seconds=0):
        self.m = Machine()
        disk.boot(self.m, seconds, new_disk=True)
        self.settle()

    def settle(self, cycles=SECOND):
        self.m.run_cycles(cycles)
        assert self.m.state()["status"] == "ready", (self.m.state()["fault_name"], hex(self.m.state()["pc"]))

    def keys(self, *codes):
        for code in codes:
            self.m.press(code)
            self.m.release(code)
            self.settle(60_000)

    def type(self, line, wait=SECOND):
        self.keys(*map(ord, line))
        self.settle(wait)

    @property
    def lines(self):
        return screen(self.m)

    @property
    def at_prompt(self):
        return [line for line in self.lines if line][-1] == ">"

    def picture(self):
        return [self.m.read(0xF000 + 64 * y, 32) for y in range(32)]

    def panel(self):
        return [line[24:] for line in self.lines]


# ---------------------------------------------------------------- boot and monitor

def test_boot_tests_memory_and_lists_the_devices():
    c = Computer()
    assert c.lines[:7] == ["V16 COMPUTER", "MEMORY   OK", "KEYBOARD OK   VIDEO    OK", "TIMER    OK   SOUND    OK",
                           "DISK     OK   RANDOM   OK", "IRQ      OK   SYSTEM   OK", "10 FILES ON DISK"]
    assert c.at_prompt and c.m.devices()["mode"] == 1 and c.m.devices()["tone"] == 880


def test_every_command_returns_to_the_prompt_with_the_same_stack():
    c = Computer()
    stack = c.m.state()["sp"]
    for command in ("help", "files", "type readme", "type nothing", "delete nothing", "devices", "mem", "dump 4000",
                    "dump xyz", "dump", "time", "cls", "nonsense", "", "   ", "readme", "PRIMES", "reboot"):
        c.type(command + "\n", 2 * SECOND)
        assert c.at_prompt and c.m.state()["sp"] == stack, command


def test_commands_show_the_truth():
    c = Computer(seconds=12 * 3600 + 34 * 60)
    c.type("cls\n")
    c.type("time\n")
    hours, minutes, seconds = map(int, c.lines[1].split(":"))
    assert (hours, minutes) == (12, 34) and 0 <= seconds < 10
    c.type("cls\n")
    c.type("dump 100\n")
    words = [int(w, 16) for line in c.lines[1:9] for w in line.split()[1:]]
    assert words == c.m.read(0x100, 32)
    c.type("cls\n")
    c.type("files\n")
    shown = " ".join(c.lines[1:6]).split()
    there = disk.files(c.m.read_disk()).values()
    assert dict(zip(shown[::2], map(int, shown[1::2]))) == {f.name: len(f.words) for f in there}


def test_line_editing():
    c = Computer()
    c.type("cls\n")
    c.keys(8, *map(ord, "tiz"), 8, *map(ord, "mee"), 8)
    assert c.lines[0] == "> time"
    c.type("\n")
    assert len(c.lines[1]) == 8
    c.keys(UP)                                             # the last line comes back
    assert c.lines[2] == "> time"
    c.type(" " + "x" * 60)                                 # more than fits
    assert c.lines[2] == "> time " + "x" * 24 and c.lines[3] == ""


def test_the_screen_scrolls():
    c = Computer()
    for _ in range(3):
        c.type("help\n")
    assert c.at_prompt and c.lines[14] == "PROGRAM WITH THAT NAME" and c.lines[15] == ">"


def test_files_can_be_read_and_deleted():
    c = Computer()
    c.type("cls\n")
    c.type("type readme\n")
    text = (disk.ROOT / "apps" / "readme.txt").read_text(encoding="utf-8").splitlines()
    assert c.lines[1:1 + len(text)] == text
    c.type("delete readme\n")
    assert "README" not in [f.name for f in disk.files(c.m.read_disk()).values()]
    c.type("cls\n")
    c.type("type readme\n")
    assert c.lines[1] == "NO SUCH FILE"


# ---------------------------------------------------------------- loading programs

def test_loader_copies_exactly_the_program_and_protects_it():
    c = Computer()
    c.type("snake\n")
    program = assemble_app(disk.app_sources()["SNAKE"])
    words, code = disk.image(program)
    assert c.m.read(0x4000, code) == words[:code]
    d = c.m.devices()
    assert (d["code_base"], d["code_end"]) == (0x4000, 0x4000 + 2 * code)
    c.keys(ESCAPE)
    c.settle()
    assert c.at_prompt and c.m.devices()["code_end"] == 0x4000


@pytest.mark.parametrize("name", sorted(disk.app_sources()))
def test_every_program_starts_ends_and_leaves_the_computer_as_it_was(name):
    c = Computer()
    stack = c.m.state()["sp"]
    for _ in range(2):
        c.type(name.lower() + "\n", 2 * SECOND)
        c.keys(ENTER if name in ("CALC", "EDIT") else ESCAPE if name != "PRIMES" else ord(" "))
        c.settle()
        c.keys(8)
        d = c.m.devices()
        assert c.at_prompt and c.m.state()["sp"] == stack
        assert (d["mode"], d["enable"], d["period"], d["sounding"], d["code_end"]) == (1, 0, 0, 0, 0x4000)


@pytest.mark.parametrize("name", sorted(n for n, s in disk.app_sources().items() if ";! needs: monitor" not in s))
def test_programs_that_use_only_devices_also_run_without_the_monitor(name):
    program = assemble(disk.app_sources()[name])
    assert program.ok
    m = Machine()
    m.load(program)
    m.run_cycles(SECOND)
    assert m.state()["status"] == "ready" and any(m.read(0xF000, 1024) + m.read(0xFC00, 512))
    m.press(ESCAPE)
    m.run_cycles(SECOND)
    assert m.state()["status"] == "halted"


def test_a_new_program_can_be_put_on_the_disk():
    c = Computer()
    words, code = disk.image(assemble_app("LOADI R1, TEXT\nINT 1\nRET\n.data\nTEXT: .string \"IT WORKS\\n\""))
    image = c.m.read_disk()
    disk.put(image, disk.File("MINE", disk.PROGRAM, tuple(words), code))
    c.m.write_disk(image)
    c.type("cls\n")
    c.type("mine\n")
    assert c.lines[1] == "IT WORKS" and c.at_prompt


def test_disk_refuses_what_does_not_fit():
    assert "start at 0x4000" in assemble_app(".org 0x5000\nRET").errors[0].message
    assert "cannot use .vector" in assemble_app(".vector 1, X\nX: RET").errors[0].message
    assert "larger" in assemble_app("RET\n.data\n.space 4096").errors[0].message
    image = list(disk.original())
    for i in range(5):
        disk.put(image, disk.File(f"F{i}", disk.TEXT, (65,)))
    with pytest.raises(ValueError, match="no free file"):
        disk.put(image, disk.File("F9", disk.TEXT, (65,)))
    assert disk.put(image, disk.File("F3", disk.TEXT, (66, 67))) == 14          # the same name is replaced
    for bad in ("", "NINELETTERS", "A B", "É"):
        with pytest.raises(ValueError):
            disk.clean_name(bad)


# ---------------------------------------------------------------- Snake, played to the end

SNAKE = assemble_app(disk.app_sources()["SNAKE"]).symbols
STEPS = {UP: (0, -1), DOWN: (0, 1), LEFT: (-1, 0), RIGHT: (1, 0)}


class SnakePlayer(Computer):
    """Looks at the picture like a person would; only the moment of each move is read from memory."""

    def __init__(self):
        super().__init__()
        self.type("snake\n")

    def word(self, name):
        return self.m.read(SNAKE[name])[0]

    def head(self):
        return next((x, y) for y, row in enumerate(self.picture()) for x, colour in enumerate(row) if colour == 10)

    def cells(self, colour):
        return {(x, y) for y, row in enumerate(self.picture()) for x, c in enumerate(row) if c == colour}

    def move(self, key=None):
        """Press a key and wait for the next move."""
        if key:
            self.m.press(key)
            self.m.release(key)
        before = self.word("LAST")
        for _ in range(400):
            self.m.run_cycles(2_000)
            if self.word("LAST") != before:
                self.m.run_cycles(12_000)                  # let it finish drawing
                return
        raise AssertionError("the snake stopped")

    def way_to_food(self):
        picture, start = self.picture(), self.head()
        queue, seen = deque([(start, None)]), {start}
        while queue:
            (x, y), first = queue.popleft()
            for key, (dx, dy) in STEPS.items():
                there = x + dx, y + dy
                if there in seen:
                    continue
                colour = picture[there[1]][there[0]]
                if colour == 12:
                    return first or key
                if colour == 0:
                    seen.add(there)
                    queue.append((there, first or key))
        return None


def test_snake_moves_turns_and_never_reverses():
    p = SnakePlayer()
    p.move()
    x, y = p.head()
    for key, (dx, dy) in ((UP, (0, -1)), (DOWN, (0, -1)), (LEFT, (-1, 0)), (RIGHT, (-1, 0)), (DOWN, (0, 1)), (None, (0, 1))):
        p.move(key)
        x, y = x + dx, y + dy
        assert p.head() == (x, y), key
    assert len(p.cells(2) | p.cells(10)) == 4 and len(p.cells(12)) == 1
    assert len(p.cells(1)) == 124                          # the walls are untouched


def test_a_whole_game_of_snake():
    p = SnakePlayer()
    eaten, notes = 0, 0
    while eaten < 12:
        food = p.cells(12)
        p.move(p.way_to_food())
        assert "CRASHED" not in p.panel()[10]
        if p.cells(12) != food:
            eaten += 1
            notes += p.m.devices()["tone"] == 988
            assert p.panel()[4] == f"{eaten:04}" and len(p.cells(2) | p.cells(10)) == 4 + eaten
    assert notes == 12 and p.word("DELAY") == 140 - 4 * 12
    while "CRASHED" not in p.panel()[10]:                  # straight on until it hits something
        p.move()
    assert p.m.devices()["tone"] == 110 and p.panel()[7] == "0012"
    p.keys(ENTER)                                          # a new game keeps the best score
    p.settle(200_000)
    assert p.panel()[4] == "0000" and p.panel()[7] == "0012" and p.panel()[10] == ""
    p.keys(ESCAPE)
    p.settle()
    assert p.at_prompt


def test_snake_may_follow_its_tail_but_not_bite_itself():
    p = SnakePlayer()
    for key in (UP, LEFT, DOWN, RIGHT) * 3:                # four cells going round in a square
        p.move(key)
    assert "CRASHED" not in p.panel()[10]
    while len(p.cells(2) | p.cells(10)) < 8:
        p.move(p.way_to_food())
    x, y = p.head()
    while not (3 < x < 28 and 3 < y < 28):                 # somewhere with room to turn
        p.move(p.way_to_food())
        x, y = p.head()
    first = p.way_to_food()
    p.move(first)
    turns = [UP, LEFT, DOWN, RIGHT] if p.word("DIR") == 2 else [LEFT, DOWN, RIGHT, UP] if p.word("DIR") == 0xFFC0 \
        else [DOWN, RIGHT, UP, LEFT] if p.word("DIR") == 0xFFFE else [RIGHT, UP, LEFT, DOWN]
    for key in turns[:3]:
        p.m.press(key)
    for _ in range(3):
        p.move()
        if "CRASHED" in p.panel()[10]:
            break
        p.m.run_cycles(5_000)
    assert "CRASHED" in p.panel()[10]


def test_snake_pauses():
    p = SnakePlayer()
    p.keys(ord("p"))
    p.settle(SECOND)
    before = p.picture()
    p.settle(2 * SECOND)
    assert p.picture() == before
    p.keys(ord("p"))
    p.settle(SECOND // 2)
    assert p.picture() != before


def test_snake_steps_back_and_repeats_exactly():
    p = SnakePlayer()
    p.move(UP)
    p.m.run(1_000)
    at, then = p.m.state()["instructions"], (p.picture(), p.m.devices())
    p.m.press(LEFT)
    p.m.run(6_000)
    later, end = p.m.state()["instructions"], (p.picture(), p.m.devices(), p.m.state()["cycles"])
    while p.m.state()["instructions"] > at:
        assert p.m.step_back()
    assert p.picture() == then[0] and p.m.devices()["keys"] == [LEFT]
    p.m.run(later - at)
    assert (p.picture(), p.m.devices(), p.m.state()["cycles"]) == end


def test_the_hardware_model_agrees_while_the_computer_works():
    """Boot, commands, the loader and Snake, each stretch compared after every instruction."""
    m, hw = Machine(), Hardware()
    disk.boot(m, 1000, new_disk=True)
    assert hw.lockstep(m, 6_000) == (6_000, "")
    m.run_cycles(SECOND)
    for c in "time\n":
        m.press(ord(c))
    assert hw.lockstep(m, 6_000) == (6_000, "")
    m.run_cycles(SECOND)
    for c in "snake\n":
        m.press(ord(c))
    while m.devices()["disk"] < 4096:                      # until the loader starts to read the file
        m.step()
    assert hw.lockstep(m, 12_000) == (12_000, "")
    m.run_cycles(SECOND // 2)
    m.press(UP)
    assert hw.lockstep(m, 12_000) == (12_000, "")


# ---------------------------------------------------------------- the other programs

def test_primes():
    c = Computer()
    c.type("primes\n", 2 * SECOND)
    shown = [int(n) for line in c.lines if line and line != ">" for n in line.split()]
    assert shown == [n for n in range(2, 300) if all(n % d for d in range(2, n))]


@pytest.mark.parametrize("text,value", [
    ("2+3*4", 14), ("(2+3)*4", 20), ("10-4-3", 3), ("100/7", 14), ("100%7", 2), ("-7/2", -3), ("-7%3", -1), ("7/-2", -3),
    ("-(3-10)*2", 14), ("--5", 5), ("32767", 32767), ("-32767-1", -32768), (" 1 + 1 ", 2), ("((((7))))", 7),
    ("32767+1", "TOO LARGE FOR 16 BITS"), ("300*300", "TOO LARGE FOR 16 BITS"), ("99999", "TOO LARGE FOR 16 BITS"),
    ("1/0", "DIVISION BY ZERO"), ("5%(2-2)", "DIVISION BY ZERO"),
    ("2+", "I DO NOT UNDERSTAND THAT"), ("2 3", "I DO NOT UNDERSTAND THAT"), ("(1", "I DO NOT UNDERSTAND THAT"), ("x", "I DO NOT UNDERSTAND THAT"),
])
def test_calculator(text, value):
    c = Computer()
    c.type("calc\n")
    c.type(text + "\n")
    assert c.lines[5].strip() == str(value)


def test_clock_shows_the_time_and_keeps_it():
    c = Computer(seconds=23 * 3600 + 58 * 60 + 50)
    c.type("clock\n")
    shapes = ["111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001",
              "111100111001111", "111100111101111", "111001001001001", "111101111101111", "111101111001111"]

    def shown():
        p = c.picture()
        digit = lambda x: "".join("1" if p[8 + 2 * r][x + 2 * k] else "0" for r in range(5) for k in range(3))
        return "".join(str(shapes.index(digit(x))) for x in (1, 8, 17, 24))

    assert shown() == "2358"
    c.settle(60 * SECOND)
    assert shown() == "2359"
    c.settle(60 * SECOND)
    assert shown() == "0000"


def test_music_plays_the_tune():
    c = Computer()
    c.type("music\n", 0)
    notes = []
    for _ in range(600):
        d = c.m.devices()
        if d["sounding"] and d["tone"] != 880 and (not notes or notes[-1][0] != d["tone_end"]):
            notes.append((d["tone_end"], d["tone"], d["length"]))
        c.settle(20 * MS)
    assert [n[1] for n in notes[:15]] == [330, 330, 349, 392, 392, 349, 330, 294, 262, 262, 294, 330, 330, 294, 294]
    assert [n[2] for n in notes[12:15]] == [450, 150, 600]
    for (a, _, _), (b, _, length) in zip(notes[:14], notes[1:15]):
        assert 0 <= b - a - length * MS < MS               # no note is late by a millisecond
    assert {row[0] for row in c.picture()} - {0}


def test_drawing_is_kept_on_the_disk():
    c = Computer()
    c.type("draw\n")
    c.keys(ord("c"), ord(" "), RIGHT, RIGHT, DOWN, ord(" "), RIGHT, ord("s"))
    c.settle()
    picture = c.picture()
    assert [picture[16][x] for x in range(16, 19)] == [12, 12, 12] and picture[17][18] == 12
    saved = next(f for f in disk.files(c.m.read_disk()).values() if f.name == "PICTURE")
    assert len(saved.words) == 1024 and sum(w == 12 for w in saved.words) == 4
    c.keys(ord("x"), ESCAPE)
    c.settle()
    assert c.at_prompt
    c.type("draw\n")
    assert sum(w == 12 for row in c.picture() for w in row) == 0
    c.keys(ord("l"), LEFT)
    c.settle()
    assert [c.picture()[16][x] for x in range(17, 19)] == [12, 12] and c.picture()[17][18] == 12


def test_editor_writes_a_text_and_opens_it_again():
    c = Computer()
    c.type("edit\n")
    c.type("note\n")
    c.type("Helo\n\nsecond line")
    c.keys(UP, UP, *[LEFT] * 8, ord("l"))                  # into the first line, and repair it
    assert c.lines[0] == "Hello" and c.lines[2] == "second line"
    c.keys(ESCAPE, ord("y"))
    c.settle()
    assert c.at_prompt
    saved = next(f for f in disk.files(c.m.read_disk()).values() if f.name == "NOTE")
    assert "".join(map(chr, saved.words)) == "Hello\n\nsecond line\n" and saved.kind == disk.TEXT
    c.type("type note\n")
    assert "second line" in c.lines
    c.type("edit\n")
    c.type("note\n")
    assert c.lines[:3] == ["Hello", "", "second line"]
    c.keys(DOWN, DOWN, RIGHT, 8, 8, ESCAPE, ord("n"))      # changed, but not saved
    c.settle()
    again = next(f for f in disk.files(c.m.read_disk()).values() if f.name == "NOTE")
    assert again == saved


def test_editor_does_not_overwrite_a_program():
    c = Computer()
    before = c.m.read_disk()
    c.type("edit\n")
    c.type("snake\n")
    c.keys(ESCAPE, ord("y"))
    c.settle()
    assert "IT COULD NOT BE SAVED" in c.lines and c.m.read_disk() == before


def lights_solution(on):
    """Which lights to press, by Gaussian elimination modulo 2."""
    rows = []
    for i in range(25):
        x, y = i % 5, i // 5
        row = 0
        for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
            if 0 <= x + dx < 5 and 0 <= y + dy < 5:
                row |= 1 << (x + dx + 5 * (y + dy))
        rows.append(row | (i in on) << 25)
    pivots, at = [], 0
    for column in range(25):
        pivot = next((r for r in range(at, 25) if rows[r] >> column & 1), None)
        if pivot is None:
            continue
        rows[at], rows[pivot] = rows[pivot], rows[at]
        for r in range(25):
            if r != at and rows[r] >> column & 1:
                rows[r] ^= rows[at]
        pivots.append(column)
        at += 1
    assert not any(row >> 25 for row in rows[at:]), "cannot be solved"
    return [column for r, column in enumerate(pivots) if rows[r] >> 25]


def test_lights_can_be_solved():
    c = Computer()
    c.type("lights\n")
    p = c.picture()
    on = {x + 5 * y for y in range(5) for x in range(5) if p[6 * y][6 * x] == 14}
    assert on
    x = y = 2
    presses = lights_solution(on)
    for target in presses:
        while x != target % 5:
            c.keys(RIGHT if x < target % 5 else LEFT)
            x += 1 if x < target % 5 else -1
        while y != target // 5:
            c.keys(DOWN if y < target // 5 else UP)
            y += 1 if y < target // 5 else -1
        c.settle(300_000)
        c.keys(ord(" "))
        c.settle(300_000)
    assert c.panel()[8] == "SOLVED" and c.panel()[4] == f"{len(presses):04}"
    assert not any(cell == 14 for row in c.picture() for cell in row)


def test_bouncing_balls_stay_inside():
    c = Computer()
    c.type("bounce\n")
    seen = set()
    for _ in range(50):
        c.settle(5 * 40_000)
        p = c.picture()
        balls = {cell for row in p for cell in row} - {0}
        assert len(balls) >= 4 and sum(cell != 0 for row in p for cell in row) <= 24
        seen.add(str(p))
    assert len(seen) > 30                                  # the six balls repeat after 60 moves
