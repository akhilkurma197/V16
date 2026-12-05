"""Program memory from 0x4000 to 0xEBBF: 21,984 words (docs/SYSTEM.md, section 2). The 1,504 words from 0xE000 were not
used before. A program bigger than 20,480 words keeps them, while it is suspended, where a smaller one keeps its old
picture memory; such a program draws with the graphics controller."""

import pytest
from computer import TERMINAL, Computer, Open, app
from test_audit import assert_same, whole
from test_engine import machine

from v16 import system
from v16.hardware import Hardware

BIG = """
//! title: Big
int a[21300];                                 // with the code, beyond 20,480 words: up to 0xEBxx
int ok, last;
void main() {
    int i, k;
    *0xF810 = 3;                              // the graphics controller draws
    for (i = 0; i < 21300; i++) a[i] = i * 7 + 1;
    last = a + 2 * 21299;
    while (1) {
        k = wait_key();
        if (k == 'v') {
            ok = 1;
            for (i = 0; i < 21300; i++) if (a[i] != i * 7 + 1) ok = 2;
        }
        if (k == 'q') return;
    }
}
"""


def big() -> Open:
    c = Open.__new__(Open)
    Computer.__init__(c, programs={"/PROGRAMS/BIG.APP": BIG}, history=True)
    c.path = "/PROGRAMS/BIG.APP"
    c.symbols = app(BIG).program.symbols
    return c


def test_the_limit_is_0xEBBF_for_the_assembler_the_loader_and_the_kernel():
    built = system.build(BIG, "BIG")
    assert built.program.ok and built.words[4] > 20_480 and 0x4000 + 2 * built.words[4] <= 0xEBC0
    fits = system.build(BIG.replace("21300", "21900"), "BIG")
    assert fits.program.ok and fits.words[4] == 21_984                  # to the last word, 0xEBBE
    too = system.build(BIG.replace("21300", "21901"), "BIG")
    assert not too.program.ok and "21,984 words" in too.program.errors[0].message
    # A file that claims one word more is refused by the kernel itself.
    words = list(built.words)
    words[4] = 21_985
    c = Computer()
    disk = c.disk
    disk.put("/PROGRAMS/LIAR.APP", words)
    c = Computer(words=disk.words)
    c.open("/PROGRAMS/LIAR.APP")
    assert c.running is None and not c.processes["list"]


def test_a_program_above_20480_words_keeps_all_its_memory_while_it_is_suspended():
    c = big()
    m = c.machine
    c.open("/PROGRAMS/BIG.APP", 3000)
    assert c.running == "BIG.APP" and c["last"] & 0xFFFF > 0xE000
    top = m.read(0xE000, 64)
    c.open(TERMINAL)                                          # BIG is written to the disk
    c.command("dir /programs")
    c.command("mkdir /temp/m")
    m._write(0xE000, [0xDEAD] * 1504, False)                  # as another big program would use it
    assert c.running == "TERMINAL.APP" and m.read(0xE000, 64) != top
    c.focus(next(p["number"] for p in c.processes["list"] if c.disk.entry(p["file"]).name == "BIG.APP"), 1500)
    assert c.running == "BIG.APP" and m.read(0xE000, 64) == top
    c.type("v", 60)
    c.run(4000)
    assert c["ok"] == 1 and c.processes["crash"]["count"] == 0 and c.disk.check() == []


SMALL = """
//! title: Small
void main() {
    int i;
    *0xF810 = 0;                              // the old picture memory
    for (i = 0; i < 1024; i++) *(0xF000 + 2 * i) = i * 5 & 15;
    while (wait_key() != 'q') ;
}
"""


def test_small_programs_still_keep_their_old_picture():
    """The way of a program up to 20,480 words is unchanged: memory in blocks 0-79, its picture in 82-87."""
    c = Computer(programs={"/PROGRAMS/SMALL.APP": SMALL})
    c.open("/PROGRAMS/SMALL.APP", 1500)
    picture = c.machine.read(0xF000, 1024)
    assert picture[:4] == [0, 5, 10, 15]
    c.open(TERMINAL)
    c.command("dir")
    c.machine._write(0xF000, [0] * 1024, False)
    c.focus(next(p["number"] for p in c.processes["list"] if c.disk.entry(p["file"]).name == "SMALL.APP"), 1000)
    assert c.running == "SMALL.APP" and c.machine.read(0xF000, 1024) == picture


def test_data_just_below_the_reserve_survives_a_stack_overflow():
    """The stack ends at 0xEC00; entering the trap may use 0xEBC0-0xEBFF. A program's last word, 0xEBBE, is not touched."""
    m = machine(".vector 11, H\nLOADI R1, 0x1234\nSTORE R1, [0xEBBE]\nF: CALL F\nH: HALT")
    agreed, difference = Hardware().lockstep(m, 2000)
    assert difference == "" and m.state()["status"] == "halted"
    assert m.read(0xEBBE)[0] == 0x1234


def test_step_back_and_the_hardware_through_the_swap_of_a_big_program():
    c = big()
    m = c.machine
    c.open("/PROGRAMS/BIG.APP", 3000)
    m.request(system.OPEN << 12 | c.disk.find(TERMINAL).number)
    m.step()
    m.step_back()
    for _ in range(30):                                       # 150,000 instructions: the whole of BIG goes to the disk
        before = whole(m)
        m.run(5000)
        after = whole(m)
        for _ in range(after["instructions"] - before["instructions"]):
            assert m.step_back()
        assert_same(whole(m), before)
        m.run(5000)
        assert_same(whole(m), after)
    c.run(1500)
    assert c.running == "TERMINAL.APP"
    m.request(system.FOCUS << 12 | next(p["number"] for p in c.processes["list"] if c.disk.entry(p["file"]).name == "BIG.APP"))
    agreed, difference = Hardware().lockstep(m, 150_000)            # and back from the disk, gate by gate
    assert difference == "", difference
    c.run(1500)
    assert c.running == "BIG.APP"


EXTRA = """
//! title: Extra
//! flags: extra
int ok, zero;
void main() {
    int i, k;
    *0xF810 = 3;
    zero = 1;
    for (i = 0; i < 2048; i++) if (*(0x2000 + 2 * i)) zero = 0;
    for (i = 0; i < 2048; i++) *(0x2000 + 2 * i) = i * 3 + 7;
    while (1) {
        k = wait_key();
        if (k == 'v') {
            ok = 1;
            for (i = 0; i < 2048; i++) if (*(0x2000 + 2 * i) != i * 3 + 7) ok = 2;
        }
        if (k == 'q') return;
    }
}
"""


def test_the_extra_memory_is_cleared_kept_and_given_to_one_program_at_a_time():
    """0x2000-0x2FFF (docs/SYSTEM.md, section 2): the program with flag 4 finds it cleared, keeps it while it is
    suspended, and no second such program starts until the first has ended. The kernel's code ends below it."""
    kernel = system.kernel()
    assert max(r.address + 2 * len(r.words) for r in kernel.rows if r.kind == "code") <= system.EXTRA
    assert system.build(EXTRA, "EXTRA").words[5] & system.EXTRA_MEMORY
    c = Computer(programs={"/PROGRAMS/EXTRA.APP": EXTRA, "/PROGRAMS/OTHER.APP": EXTRA.replace("Extra", "Other")})
    m = c.machine
    m._write(0x2000, [0xBEEF] * 2048, False)                 # what was there before
    c.open("/PROGRAMS/EXTRA.APP", 1500)
    symbols = app(EXTRA).program.symbols
    assert c.running == "EXTRA.APP" and m.read(symbols["G_ZERO"])[0] == 1
    area = m.read(0x2000, 2048)
    c.open(TERMINAL)
    c.command("dir /programs")
    assert c.running == "TERMINAL.APP" and m.read(0x2000, 2048) == area
    c.open("/PROGRAMS/OTHER.APP", 1500)                       # refused: the memory is taken
    assert [c.disk.entry(p["file"]).name for p in c.processes["list"]].count("OTHER.APP") == 0
    extra = next(p["number"] for p in c.processes["list"] if c.disk.entry(p["file"]).name == "EXTRA.APP")
    c.focus(extra, 1500)
    c.type("v", 60)
    c.run(1000)
    assert c.running == "EXTRA.APP" and m.read(symbols["G_OK"])[0] == 1
    c.type("q", 60)
    c.run(1000)
    assert all(c.disk.entry(p["file"]).name != "EXTRA.APP" for p in c.processes["list"])
    c.open("/PROGRAMS/OTHER.APP", 1500)                       # now it may
    assert c.running == "OTHER.APP" and c.processes["crash"]["count"] == 0 and c.disk.check() == []
    assert m.read(symbols["G_ZERO"])[0] == 1                 # it found zeros where Extra had left its numbers
