"""The applications of V16/OS. What they work out on the processor is compared with the same thing done in Python here."""

import random
import re
from fractions import Fraction

import pytest

from computer import Open
from v16 import system

U, E, D = "/PROGRAMS/UTILITIES/", "/PROGRAMS/EDITORS/", "/PROGRAMS/DEMOS/"
GAMES = "/PROGRAMS/GAMES/"


@pytest.mark.parametrize("path", sorted(p for p in system.programs() if not p.startswith(GAMES) and not p.startswith("/PROGRAMS/CLASSIC")))
def test_every_program_stands_random_use(path):
    """Keys and mouse at random do not crash a program, and leave the disk in order."""
    c = Open(path)
    r = random.Random(path)
    for _ in range(50):
        if r.random() < 0.6:
            c.type(r.choice(["<up>", "<down>", "<left>", "<right>", "<enter>", "<tab>", "<back>", "<pgup>", "<pgdn>", " ", "a", "n", "s", "1", "7", "=", "+"]), 30)
        else:
            c.click(r.randrange(256), r.randrange(192), 25)
        c.run(40)
    assert c.processes["crash"]["count"] == 0
    assert c.machine.state()["status"] == "ready"
    assert c.disk.check() == []


# ---------------------------------------------------------------- editors

def test_notes_writes_a_text_file():
    c = Open(E + "NOTES.APP")
    c.type("Carry is a+b>=65536<enter>secund<back><back><back>ond line<home>the ")
    c.type("\x93")                                                # Ctrl+S
    c.type("CARRY<enter>")
    c.run(600)
    assert "".join(map(chr, c.content("/DOCUMENTS/CARRY.TXT"))) == "Carry is a+b>=65536\nthe second line"
    c.close(c.processes["current"])
    c.open("/DOCUMENTS/CARRY.TXT")
    assert c.string("name") == "/DOCUMENTS/CARRY.TXT" and c["n"] == 35


def test_paint_lines_and_fill_are_where_the_mouse_was():
    c = Open(E + "PAINT.APP")
    m = c.machine
    c.type("r")
    m.mouse("move", 40, 60); m.mouse("press", 40, 60, 1); c.run(60)
    m.mouse("move", 120, 110); c.run(60); m.mouse("release", 120, 110, 1); c.run(100)
    c.type("f")
    c.click(80, 80)
    c.run(1500)
    d = c.dots()
    ink = c["colour"]
    assert all(d[y][x] == ink for y in range(61, 110) for x in range(41, 120))
    assert d[58][80] == d[80][38] == 15
    c.type("u")
    c.run(200)
    assert c.dots()[80][80] == 15 and c.dots()[60][80] == ink
    c.type("\x93"); c.type("BOX<enter>"); c.run(800)
    assert c.disk.find("/DRAWINGS/BOX.PIC").kind == system.PICTURE


def value(cells: dict, text: str):
    """The formulas of Sheet again, with Python's numbers."""
    class Problem(Exception):
        pass

    def cell(name):
        t = cells.get(name, "")
        if not t:
            return 0
        if t.startswith("="):
            return formula(t[1:])
        if not re.fullmatch(r"-?\d+", t):
            raise Problem("text")
        return int(t)

    def numbers(a, b):
        out = []
        for row in range(int(a[1:]), int(b[1:]) + 1):
            for c in range(ord(a[0]), ord(b[0]) + 1):
                if cells.get(f"{chr(c)}{row}"):
                    try:
                        out.append(cell(f"{chr(c)}{row}"))
                    except Problem as e:
                        if str(e) != "text":
                            raise
        return out

    def near(a, b):
        if b == 0:
            raise Problem("zero")
        q = (2 * abs(a) + abs(b)) // (2 * abs(b))
        return -q if (a < 0) != (b < 0) else q

    class Whole(int):
        __truediv__ = lambda a, b: Whole(near(a, b))
        __add__ = lambda a, b: Whole(int(a) + int(b))
        __sub__ = lambda a, b: Whole(int(a) - int(b))
        __mul__ = lambda a, b: Whole(int(a) * int(b))
        __neg__ = lambda a: Whole(-int(a))

    def formula(t):
        t = re.sub(r"(SUM|AVERAGE|MIN|MAX|COUNT)\((\w+):(\w+)\)", r"\1_('\2','\3')", t)
        t = re.sub(r"(?<![\w'])([A-L]\d+)", r"cell_('\1')", t)
        t = re.sub(r"(?<![\w'])(\d+)", r"W(\1)", t)
        return eval(t, {"W": Whole, "cell_": lambda n: Whole(cell(n)), "SUM_": lambda a, b: Whole(sum(numbers(a, b))),
                        "AVERAGE_": lambda a, b: Whole(near(sum(numbers(a, b)), len(numbers(a, b)))), "MIN_": lambda a, b: Whole(min(numbers(a, b))),
                        "MAX_": lambda a, b: Whole(max(numbers(a, b))), "COUNT_": lambda a, b: Whole(len(numbers(a, b)))})

    return int(formula(text[1:]))


class Sheet(Open):
    def put(self, name: str, text: str):
        col, row = ord(name[0]) - 65, int(name[1:]) - 1
        while (self["col"], self["row"]) != (col, row):
            dx, dy = col - self["col"], row - self["row"]
            self.type("<right>" if dx > 0 else "<left>" if dx < 0 else "<down>" if dy > 0 else "<up>", 25)
            self.run(60)
        self.type(text + "<enter>", 20)
        self.run(700)

    def cell(self, name: str):
        i = (int(name[1:]) - 1) * 12 + ord(name[0]) - 65
        states = self.array("state", 384)
        return self.array("value", 384)[i] if states[i] == 1 else ["", 0, "text", "zero", "wrong", "loop", "too big"][states[i]]


def test_sheet_agrees_with_python():
    c = Sheet(E + "SHEET.APP", "/DOCUMENTS/BUDGET.TAB")
    assert c.cell("D9") == 2 * 340 + 2 * 510 + 4 * 95 + 12 * 28 + 3 * 24 + 1450 and c.cell("D13") == 1
    cells = {}
    c = Sheet(E + "SHEET.APP")
    for name, text in (("A1", "17"), ("A2", "-40"), ("A3", "1200"), ("B1", "=A1+A2*3"), ("B2", "=(A1+A2)*3"), ("B3", "=A3/A1-A2/7"),
                       ("C1", "=SUM(A1:A3)"), ("C2", "=AVERAGE(A1:B2)"), ("C3", "=MAX(A1:B3)-MIN(A1:B3)"), ("D1", "=-(A1-B1)*-2"),
                       ("D2", "=COUNT(A1:C9)*C1/2"), ("D3", "=((A1))")):
        cells[name] = text
        c.put(name, text)
    for name, text in cells.items():
        if text.startswith("="):
            assert c.cell(name) == value(cells, text), (name, text)
    c.put("A2", "100")                                            # everything that depends on it changes
    cells["A2"] = "100"
    for name, text in cells.items():
        if text.startswith("="):
            assert c.cell(name) == value(cells, text), (name, text)


def test_sheet_names_its_problems():
    c = Sheet(E + "SHEET.APP")
    for name, text, want in (("A1", "=B1+1", 1), ("B1", "=A1", "loop"), ("C1", "=5/0", "zero"), ("C2", "=200*200", "too big"), ("C3", "=3+", "wrong"),
                             ("C4", "=(3", "wrong"), ("C5", "=32767+1", "too big"), ("C6", "=32767+0", 32767), ("D1", "hello", "text"), ("D2", "=D1*2", "wrong"),
                             ("D3", "=IF(2>1,7,8)", 7), ("D4", "=IF(1=2,7,C6)", 32767), ("D5", "=C1+1", "zero")):
        c.put(name, text)
        assert c.cell(name) == want, (name, text)
    assert c.cell("A1") == "loop"


def test_sheet_copies_formulas_and_keeps_files():
    c = Sheet(E + "SHEET.APP")
    for name, text in (("A1", "5"), ("A2", "6"), ("A3", "7"), ("B1", "=A1*$A$1")):
        c.put(name, text)
    c.type("\x84\x84", 30)                                        # Ctrl+D twice, in B2 and B3
    c.run(800)
    assert [c.cell(f"B{i}") for i in (1, 2, 3)] == [25, 30, 35]
    c.type("\x93"); c.type("SQUARES<enter>"); c.run(800)
    words = c.content("/DOCUMENTS/SQUARES.TAB")
    assert words[0] == 0x5441 and len(words) == 1 + 3 * 3 + 3 * (2 + 8)
    again = Sheet(E + "SHEET.APP", "/DOCUMENTS/SQUARES.TAB", words=c.disk.words)
    assert [again.cell(f"B{i}") for i in (1, 2, 3)] == [25, 30, 35]


def test_cards_insert_find_sort_delete_save():
    c = Open(E + "CARDS.APP", "/DOCUMENTS/PARTS.REC")
    names = lambda: [c.string("cards", 120 * (i + 1)) for i in range(c["count"])]
    parts = names()
    assert len(parts) == 13 and parts[0] == "74181"
    c.type("n"); c.type("6502<enter>CPU<enter>Not this one<esc>"); c.run(300)
    assert c["count"] == 14 and names()[-1] == "6502"
    c.type("s", 100); c.run(2500)
    key = lambda s: (0, int(s), "") if s.isdigit() else (1, 0, s)
    numbers = [n for n in names() if n.isdigit()]
    assert numbers == sorted(numbers, key=int)
    assert sorted(names()) == sorted([*parts, "6502"])
    c.type("f"); c.type("counter<enter>"); c.run(200)
    assert c["shown"] == 0
    c.type("f"); c.type("<back><back><back><back><back><back><back>CPU<enter>"); c.run(300)
    assert c["shown"] == 1
    c.type("<del>"); c.run(300)
    assert "6502" not in names() and c["count"] == 13
    c.type("\x93"); c.run(800)
    words = c.content("/DOCUMENTS/PARTS.REC")
    assert words[:2] == [0x5245, 13] and len(words) == 2 + 14 * 120


def test_music_plays_the_song_in_time():
    c = Open(E + "MUSIC.APP", "/MUSIC/SCALE.SNG")
    assert (c["count"], c["tempo"], c["shape"]) == (17, 160, 2)
    hertz = c.array("hertz", 37)
    notes = c.array("song", 21)[4:]
    c.type(" ", 20)
    heard = []
    for _ in range(1000):
        c.run(5)
        d = c.machine.devices()
        if d["sounding"] and (not heard or heard[-1][0] != (d["tone"], d["tone_end"])):
            heard.append(((d["tone"], d["tone_end"]), c.machine.state()["cycles"]))
        if not c["playing"]:
            break
    assert [t for (t, _), _ in heard if t] == [hertz[n >> 8] for n in notes if n >> 8 != 63]
    total = (heard[-1][1] - heard[0][1]) / 2400
    assert abs(total - sum(n & 255 for n in notes[:-1]) * 15000 / 160) < 40
    assert c.machine.devices()["wave"] == 2
    c.type("<end>zxc", 60)
    assert c["count"] == 20 and [n >> 8 for n in c.array("song", 24)[21:]] == [0, 2, 4]


# ---------------------------------------------------------------- utilities

def test_calculator_agrees_with_python():
    c = Open(U + "CALC.APP")
    r = random.Random(5)
    for _ in range(30):
        a, b = r.choice([r.randrange(65536), r.randrange(300)]), r.choice([r.randrange(65536), r.randrange(1, 200)])
        op = r.choice("+-*/%&|^")
        c.type(f"<esc>{a}{op}{b}<enter>", 20)
        c.run(60)
        exact = {"+": a + b, "-": a - b, "*": a * b, "/": a // (b or 1), "%": a % (b or 1), "&": a & b, "|": a | b, "^": a ^ b}[op]
        if op in "/%" and not b:
            assert c["error"]
        else:
            assert (c["x"] & 0xFFFF, bool(c["overflow"])) == (exact & 0xFFFF, not 0 <= exact < 65536), (a, op, b)


def test_files_copies_renames_and_deletes():
    c = Open(U + "FILES.APP")

    def choose(name):
        for _ in range(60):
            e = c.disk.entry(c.array("ids", 192)[c["chosen"]])
            if e and e.name == name:
                return
            c.type("<down>", 25)
            c.run(30)
        raise AssertionError(name)

    def into(*folders):
        for f in folders:
            c.type("<home>"); choose(f); c.type("<enter>"); c.run(400)

    c.run(200)
    while c["here"]:
        c.type("<back>"); c.run(300)
    into("DOCUMENTS")
    choose("WELCOME.TXT")
    c.type("c"); c.type("COPY.TXT<enter>"); c.run(800)
    assert c.content("/DOCUMENTS/COPY.TXT") == c.content("/DOCUMENTS/WELCOME.TXT")
    choose("COPY.TXT")
    c.type("r"); c.type("<back>" * 8 + "NEW.TXT<enter>"); c.run(600)
    assert c.disk.find("/DOCUMENTS/NEW.TXT") and not c.disk.find("/DOCUMENTS/COPY.TXT")
    choose("NEW.TXT")
    c.type("<del>"); c.type("y"); c.run(600)
    assert not c.disk.find("/DOCUMENTS/NEW.TXT") and c.disk.check() == []


def test_clock_stopwatch_and_countdown():
    c = Open(U + "CLOCK.APP")
    c.run(1100)
    d = c.machine.devices()
    c.type("2 ", 20)
    c.run(3000)
    c.type(" ", 20)
    c.run(100)
    ms = c["seconds_gone"] * 1000 + c["passed"]
    assert 2950 < ms < 3100
    c.run(1000)
    assert c["seconds_gone"] * 1000 + c["passed"] == ms           # it stands still
    c.type("3", 20); c.type("<down><down><down><right>", 30)
    assert c["left_s"] == 10
    c.type(" ", 20); c.run(9500)
    assert c["left_s"] == 1
    c.run(1500)
    assert c["left_s"] == 0 and not c["counting"] and c.machine.devices()["tone"]


def test_calendar_days_are_right_until_2089():
    import datetime
    c = Open(U + "CALENDAR.APP")
    start = datetime.date(2000, 1, 1)
    r = random.Random(1)
    for _ in range(25):
        c.type(r.choice(["<pgdn>", "<pgdn>", "<pgdn>", "<pgup>", "<right>", "<down>"]), 25)
        c.run(250)
        day = start + datetime.timedelta(c["day"])
        assert (c["year"], c["month"] + 1, c["day"] - c["first"] + 1) == (day.year, day.month, day.day)
    c.type("<enter>"); c.type("Review<enter>"); c.run(500)
    words = c.content("/DATA/CALENDAR.DAT")
    assert words[0] == c["day"] and "".join(map(chr, words[1:7])) == "Review"


def test_units_agree_with_exact_fractions():
    c = Open(U + "UNITS.APP")
    metres = {"millimetre": Fraction(1, 1000), "centimetre": Fraction(1, 100), "inch": Fraction(254, 10000), "foot": Fraction(3048, 10000),
              "metre": 1, "kilometre": 1000}
    names = list(metres)
    for typed, unit in ((25, "metre"), (9999, "inch"), (73, "foot"), (1000, "kilometre"), (3, "millimetre")):
        while names[min(c["unit"], 5)] != unit:
            c.type("<down>" if c["unit"] < names.index(unit) else "<up>", 25)
            c.run(500)
        c.type("".join("<back>" for _ in range(5)), 25)
        c.type(str(typed), 25)
        c.run(900)
        assert c["typed"] == typed
        # The last one that was worked out is the mile, so each is asked for through the picture of the program: its text `out`
        exact = typed * metres[unit] * 10000 / Fraction(16093000)
        assert c.string("out").replace(" ", "") == f"{int(exact * 1000) // 1000}.{int(exact * 1000) % 1000:03}"


def test_device_tests_pass_on_a_good_machine():
    c = Open(U + "DEVICES.APP")
    c.type("a")
    c.run(16_000)
    assert c.array("result", 12) == [1] * 10 + [0, 0]
    c.type("<down><enter>", 60); c.type("x"); c.run(200)
    c.type("<down><enter>", 60); c.click(30, 40)
    assert c.array("result", 12) == [1] * 12


def test_disk_check_finds_and_repairs_lost_blocks():
    words = system.FileSystem(list(system.original()))
    words.words[256 + 900] = 0xFFFF                               # two blocks that no file has
    words.words[256 + 901] = 900
    assert words.check() == ["2 blocks belong to no file"]
    c = Open(U + "DISK.APP", words=words.words)
    c.run(3000)
    assert (c["lost"], c["wrong"], c["files"]) == (2, 0, len(words.entries()))
    c.type("r")
    c.run(4000)
    assert c["lost"] == 0 and c.disk.check() == []
    bad = system.FileSystem(list(system.original()))
    e = bad.find("/DOCUMENTS/PARTS.REC")
    bad.words[256 + bad.chain(e.first)[1]] = 0xFFFF               # a file that ends too early
    c = Open(U + "DISK.APP", words=bad.words)
    c.run(3000)
    assert c["wrong"] == 1


def test_benchmark_measures_what_the_engine_counts():
    c = Open(U + "BENCH.APP")
    c.type("1")
    c.run(1200)
    low, high = c["low"] & 0xFFFF, c["high"]
    own = high << 16 | low
    assert c["done"] == 1 and 100_000 < own < 400_000
    again = Open(U + "BENCH.APP")
    again.type("1")
    again.run(1200)
    assert again["low"] & 0xFFFF == low                           # the same program takes the same time


def test_tasks_shows_the_table_of_the_kernel():
    c = Open(U + "CLOCK.APP")
    c.open(U + "TASKS.APP")
    c.symbols = system.programs()[U + "TASKS.APP"].program.symbols
    c.type("<del>")
    c.run(200)
    assert [p["number"] for p in c.processes["list"]] == [1]


def test_hex_changes_memory_only_when_allowed():
    c = Open(U + "HEX.APP")
    at = 0xD000
    before = c.machine.read(at)
    c.type("g"); c.type("D000<enter>"); c.run(300)
    c.type("1234", 25)                                            # nothing: not allowed
    assert c.machine.read(at) == before
    c.type("e"); c.type("y"); c.run(300)
    c.type("g"); c.type("D000<enter>"); c.run(300)
    c.type("12CF", 25); c.run(100)
    assert c.machine.read(at)[0] == 0x12CF


# ---------------------------------------------------------------- demonstrations

@pytest.mark.parametrize("how", range(6))
def test_sorting(how):
    c = Open(D + "ALGOLAB.APP")
    c.type("s")
    c.run(200)
    before = c.array("a", 120)
    c.type(str(how + 1))
    for _ in range(400):
        c.run(100)
        if c.array("a", 120) == sorted(before):
            break
    assert c.array("a", 120) == sorted(before) != before
    c.run(300)
    if how == 2:
        assert c["compared"] == 120 * 119 // 2                    # selection sort always compares that often
    if how == 1:                                                  # insertion sort moves two words for each pair in the wrong order
        assert c["moved"] == 2 * sum(a > b for i, a in enumerate(before) for b in before[i + 1:])


def test_the_way_that_is_found_is_the_shortest():
    c = Open(D + "ALGOLAB.APP")
    c.type("<tab>")
    c.run(600)
    walls = c.array("field", 704)
    c.type(" ")
    c.run(12_000)
    start, goal = 323, 348
    far, queue = {start: 0}, [start]
    for a in queue:
        for n in ([a - 1] if a % 32 else []) + ([a + 1] if a % 32 < 31 else []) + [a - 32, a + 32]:
            if 0 <= n < 704 and n not in far and not walls[n]:
                far[n] = far[a] + 1
                queue.append(n)
    came = c.array("from", 704)
    if goal in far:
        at, steps = goal, 0
        while at != start:
            at, steps = came[at], steps + 1
        assert steps == far[goal]
    else:
        assert came[goal] < 0


def test_game_of_life_follows_its_rule():
    c = Open(D + "ALGOLAB.APP")
    c.type("<tab><tab>", 100)
    c.run(1500)
    cells = c.array("now", 2816)
    for _ in range(3):
        want = cells[:]
        for y in range(1, 43):
            for x in range(1, 63):
                i = y * 64 + x
                n = sum(cells[i + d] for d in (-65, -64, -63, -1, 1, 63, 64, 65))
                want[i] = int(n == 3 or n == 2 and cells[i])
        c.type("n")
        c.run(900)
        cells = c.array("now", 2816)
        assert cells == want


def test_physics_agrees_with_the_formulas():
    import math
    c = Open(D + "PHYSICS.APP")
    c.type("<tab>")
    c.run(9000)
    period = 2 * math.pi * math.sqrt(1 / 9.81) * (1 + math.radians(30) ** 2 / 16)
    assert abs(c["period"] / 60 - period) < 0.035
    c.type("<tab>")
    c.run(1500)
    c.type("<up>", 20)
    c.run(1500)
    a, b, g, d = c.array("c", 4)
    assert (a, b, g, d) == (2, 0, -16, 5)
    ys = [97 - 16 * (a * (x / 16) ** 3 + g * (x / 16) + d) / 10 for x in range(-40, 41)]
    dots = c.dots()
    for x, y in zip(range(-40, 41), ys):
        if 30 < y < 170:
            assert any(dots[round(y) + k][128 + x] in (11, 14) for k in range(-2, 3)), (x, y)
