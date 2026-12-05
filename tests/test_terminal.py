"""Aliases and variables of the terminal."""

import pytest

from computer import TERMINAL, Computer

FILE = "/SYSTEM/CONFIG/TERMINAL.TXT"


@pytest.fixture
def c():
    c = Computer()
    c.open(TERMINAL)
    return c


def said(c, command, lines=1):
    """What the last command printed."""
    c.command("cls")
    c.command(command)
    return "\n".join(c.text().splitlines()[1:-1])


def stored(c):
    return "".join(map(chr, c.content(FILE) or []))


def test_a_variable_is_replaced_everywhere(c):
    assert said(c, "set work=/DOCUMENTS") == ""
    assert said(c, "echo $WORK and $work, $$5 $ $none.") == "/DOCUMENTS and /DOCUMENTS, $5 $ ."
    assert "WELCOME.TXT" in said(c, "dir $WORK")
    assert said(c, "set") == "WORK=/DOCUMENTS"
    assert said(c, "set sub=$WORK/X") == "" and said(c, "set sub") == "/DOCUMENTS/X"
    assert stored(c) == "S WORK=/DOCUMENTS\nS SUB=/DOCUMENTS/X\n"


def test_an_alias_is_a_command_with_arguments(c):
    said(c, "alias say=echo well,")
    assert said(c, "say hello") == "well, hello"
    said(c, "alias echo=echo $A")                       # itself is no endless loop, and $A is looked up later
    said(c, "set a=one")
    assert said(c, "echo x") == "one x"
    said(c, "set a=two")
    assert said(c, "echo x") == "two x"
    assert said(c, "alias").splitlines() == ["SAY=echo well,", "ECHO=echo $A"]
    said(c, "alias echo=")
    assert said(c, "echo x") == "x" and said(c, "alias") == "SAY=echo well,"


def test_an_alias_starts_a_program(c):
    said(c, "alias p=bounce")
    c.command("p")
    assert c.running == "BOUNCE.APP"


def test_they_are_kept_and_shared(c):
    said(c, "alias a1=echo first")
    c.open(TERMINAL)                                    # a second terminal
    said(c, "set v=9")
    c.focus(0)
    said(c, "alias a2=echo second")
    assert stored(c) == "A A1=echo first\nS V=9\nA A2=echo second\n"
    again = Computer(c.disk.words)
    again.open(TERMINAL)
    assert said(again, "a2 $v") == "second 9"


def test_mistakes_are_explained(c):
    for wrong in ("set a b=1", "set =1", "set abcdefghijklm=1", "alias x-y=dir"):
        assert "NAME=text" in said(c, wrong), wrong
    assert "none with this name" in said(c, "set nothing")
    said(c, "set long=" + "x" * 100)
    assert "too long" in said(c, "echo $long$long")
    assert stored(c) == "S LONG=" + "x" * 100 + "\n"


def test_the_table_can_be_filled_and_emptied(c):
    names = [f"N{i}" for i in range(20)]
    full = None
    for n in names:
        if "no more room" in said(c, f"set {n}=" + n * 35):
            full = n
            break
    assert full
    kept = names[:names.index(full)]
    assert stored(c) == "".join(f"S {n}={n * 35}\n" for n in kept)
    for n in kept[::2]:
        said(c, f"set {n}=")
    assert stored(c) == "".join(f"S {n}={n * 35}\n" for n in kept[1::2])


def test_a_damaged_file_does_no_harm():
    c = Computer()
    disk = c.disk
    disk.put(FILE, [ord(x) for x in "\n\nA\nA =\nS X\nS Y=ok\nnot finished"])
    c = Computer(disk.words)
    c.open(TERMINAL)
    assert said(c, "echo $Y$X") == "ok"
    said(c, "set")
    assert c.running == "TERMINAL.APP"


def test_an_argument_is_never_cut_off(c):
    assert "39 characters" in said(c, "units " + "x" * 40)
    c.command("units " + "x" * 39)
    assert c.running == "UNITS.APP"
