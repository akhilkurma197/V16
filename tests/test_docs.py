"""The examples in the documents are programs that work, and their tables agree with the code."""

import re
from pathlib import Path

import pytest

from computer import TERMINAL, Computer
from v16 import system

DOCS = Path(__file__).resolve().parent.parent / "docs"
SYSTEM, VC = (DOCS / "SYSTEM.md").read_text(encoding="utf-8"), (DOCS / "VC.md").read_text(encoding="utf-8")
show, click = re.findall(r"```asm\n(.*?)```", SYSTEM, re.S)
hello, addup, ball = re.findall(r"```c\n(.*?)```", VC, re.S)


def test_example_show_prints_a_file():
    c = Computer(programs={"/PROGRAMS/DEMOS/SHOW.APP": show})
    c.open(TERMINAL)
    c.command("show /DOCUMENTS/WELCOME.TXT", 800)
    first = "".join(map(chr, c.content("/DOCUMENTS/WELCOME.TXT"))).split("\n")[0]
    assert first[:40] in c.text()
    c.command("show nothing")
    assert "There is no such file" in c.text()


def test_example_click_waits_for_the_mouse():
    c = Computer(programs={"/PROGRAMS/CLICK.APP": click})
    c.open("/PROGRAMS/CLICK.APP")
    assert c.machine.dots(0, 0, 192)[110][110] == 14 and c.running == "CLICK.APP"
    c.click(20, 20)
    assert c.running is None


def test_example_hello_counts():
    # On black, so that the test can read the letters of the picture.
    c = Computer(programs={"/PROGRAMS/HELLO.APP": hello.replace("NAVY", "BLACK")})
    c.open("/PROGRAMS/HELLO.APP")
    c.type("ab")
    c.click(50, 50)
    assert "0003" in c.text()
    c.type("<esc>", 200)
    assert c.running is None


def test_example_addup_uses_its_argument():
    c = Computer(programs={"/PROGRAMS/DEMOS/ADDUP.APP": addup})
    c.open(TERMINAL)
    c.command("addup 12 30")
    assert "42" in c.text().splitlines()[-2]


def test_example_ball_moves():
    c = Computer(programs={"/PROGRAMS/BALL.APP": ball})
    c.open("/PROGRAMS/BALL.APP")
    seen = set()
    for _ in range(5):
        c.run(200)
        d = c.machine.devices()
        rows = c.machine.dots(d["surface"], d["show_row"], 192)
        seen.add(next(((x, y) for y, r in enumerate(rows) for x, v in enumerate(r) if v == 11), None))
    assert len(seen) >= 4
    c.type("<esc>", 300)
    assert c.running is None


def test_services_in_the_document_are_those_of_the_kernel():
    kernel = system.kernel_source()
    table = re.search(r"SYSTABLE:((?:\s+\.word[^\n]*\n)+)", kernel)[1]
    routines = re.findall(r"\b[A-Z_]+\b", table)
    listed = re.findall(r"^\| (\d+) \| ([A-Z]+) \|", SYSTEM, re.M)
    assert [int(n) for n, _ in listed] == list(range(len(routines)))


@pytest.mark.parametrize("library", ["core", "gfx", "ui", "game", "doc", "wide", "trig"])
def test_names_in_the_document_exist(library):
    """Every `name(` of a library section is a function of that library or of one it includes."""
    everything = "".join(p.read_text(encoding="utf-8") for p in (DOCS.parent / "system" / "lib").glob("*.vc"))
    functions = set(re.findall(r"^(?:int|void) (\w+)\(", everything, re.M))
    section = re.search(rf"^\*\*{library}\*\*(.*?)(?=^\*\*\w+\*\*|^The libraries)", VC, re.S | re.M)[1]
    assert set(re.findall(r"`(\w+)\(", section)) <= functions


def test_every_program_is_in_the_document():
    section = re.search(r"## 9\. Programs(.*?)## 10", SYSTEM, re.S)[1].lower()
    for path, built in system.programs().items():
        if not path.startswith("/SYSTEM"):
            assert built.title.lower() in section, built.title
