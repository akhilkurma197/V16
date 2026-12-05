"""The system over long use: programs that take turns many times, start and end many times, damage memory, and crash.
Single features are tested elsewhere; these look for what only shows after many changes (docs/SYSTEM.md, section 5)."""

from computer import TERMINAL, Computer, app

from v16 import system

BIG = """
//! title: Big
int a[21300];                                 // beyond 20,480 words with the code: up to 0xEBxx
int ok, rounds;
void main() {
    int i, k;
    *0xF810 = 3;
    for (i = 0; i < 21300; i++) a[i] = i * MUL + 1;
    while (1) {
        k = wait_key();
        if (k == 'v') {
            ok = 1; rounds++;
            for (i = 0; i < 21300; i++) if (a[i] != i * MUL + 1) ok = 2;
        }
        if (k == 'q') return;
    }
}
"""
ONE, TWO = BIG.replace("MUL", "7"), BIG.replace("MUL", "13")

SMALL = """
//! title: Small
void main() { while (wait_key() != 'q') ; }
"""

WRECK = """
//! title: Wreck
void main() {
    int at;
    *0xF810 = 3;
    for (at = 0x4000 + 2 * 3000; at != 0xEBC0; at += 2) *at = 0xDEAD;  // all program memory after its own (!=: 0xEBC0 is negative)
    while (wait_key() != 'q') ;
}
"""

DEEP = """
//! title: Deep
int down() { asm "DOWN: CALL DOWN" "RET"; }                // VC refuses a function that calls itself; assembly may
void main() { down(); }
"""


def number(c: Computer, name: str) -> int:
    return next(p["number"] for p in c.processes["list"] if c.disk.entry(p["file"]).name == name)


def value(c: Computer, source: str, name: str) -> int:
    return c.machine.read(app(source).program.symbols["G_" + name.upper()])[0]


def check(c: Computer, name: str, source: str, rounds: int) -> None:
    c.focus(number(c, name), 1500)
    assert c.running == name
    c.type("v", 60)
    c.run(4000)
    assert value(c, source, "ok") == 1 and value(c, source, "rounds") == rounds, (name, value(c, source, "ok"))


def test_two_big_programs_take_turns_many_times():
    """Both keep 1,504 words beyond 20,480 in the blocks of their old picture. Eight rounds through the terminal."""
    c = Computer(programs={"/PROGRAMS/ONE.APP": ONE, "/PROGRAMS/TWO.APP": TWO})
    c.open("/PROGRAMS/ONE.APP", 3000)
    c.open("/PROGRAMS/TWO.APP", 3000)
    c.open(TERMINAL, 1500)
    for k in range(1, 9):
        check(c, "ONE.APP", ONE, k)
        c.focus(number(c, "TERMINAL.APP"), 800)
        c.command("dir /programs")
        check(c, "TWO.APP", TWO, k)
    assert c.processes["crash"]["count"] == 0 and c.disk.check() == []


def test_a_program_started_and_ended_forty_times_leaves_nothing_behind():
    c = Computer(programs={"/PROGRAMS/SMALL.APP": SMALL})
    c.open(TERMINAL, 1500)
    before = c.processes["list"], c.disk.free() if hasattr(c.disk, "free") else None
    for _ in range(40):
        c.open("/PROGRAMS/SMALL.APP", 600)
        assert c.running == "SMALL.APP"
        c.type("q", 60)
        c.run(400)
        assert "SMALL.APP" not in [c.disk.entry(p["file"]).name for p in c.processes["list"]]
    assert len(c.processes["list"]) == len(before[0]) and c.disk.check() == []
    if before[1] is not None:
        assert c.disk.free() == before[1]
    c.focus(number(c, "TERMINAL.APP"), 800)
    c.command("dir")
    assert c.running == "TERMINAL.APP"


def test_a_program_that_overwrites_all_program_memory_cannot_touch_a_suspended_one():
    """Programs share the addresses, not the memory: a suspended one is on the disk. The kernel's own data is not
    protected from a program (docs/SYSTEM.md, section 10); program memory of another process is."""
    c = Computer(programs={"/PROGRAMS/ONE.APP": ONE, "/PROGRAMS/WRECK.APP": WRECK})
    c.open("/PROGRAMS/ONE.APP", 3000)
    c.open("/PROGRAMS/WRECK.APP", 2000)
    assert c.running == "WRECK.APP" and c.machine.read(0xEB00, 4) == [0xDEAD] * 4
    check(c, "ONE.APP", ONE, 1)
    assert c.processes["crash"]["count"] == 0 and c.disk.check() == []


def test_a_stack_overflow_ends_only_that_program_and_the_next_one_is_sound():
    c = Computer(programs={"/PROGRAMS/ONE.APP": ONE, "/PROGRAMS/DEEP.APP": DEEP})
    c.open("/PROGRAMS/ONE.APP", 3000)
    c.open("/PROGRAMS/DEEP.APP", 1500)
    assert c.processes["crash"]["count"] == 1
    assert "DEEP.APP" not in [c.disk.entry(p["file"]).name for p in c.processes["list"]]
    check(c, "ONE.APP", ONE, 1)
    for _ in range(3):                                         # and again: the crash left nothing behind
        c.open("/PROGRAMS/DEEP.APP", 1500)
    assert c.processes["crash"]["count"] == 4
    check(c, "ONE.APP", ONE, 2)
    assert c.disk.check() == [] and system.processes(c.machine)["list"]
