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
    assert m.read(0x2000, 2048) == [0] * 2048                 # cleared as it ended, before anyone else runs
    c.open("/PROGRAMS/OTHER.APP", 1500)                       # now it may
    assert c.running == "OTHER.APP" and c.processes["crash"]["count"] == 0 and c.disk.check() == []
    assert m.read(symbols["G_ZERO"])[0] == 1                 # it found zeros where Extra had left its numbers


def test_a_program_with_the_extra_memory_cannot_write_into_the_kernel_and_a_crash_clears_it():
    """Kernel code is executable memory, protected from stores: a program that writes there from the extra memory's
    neighbourhood ends alone with exception 10, the kernel's code is unchanged, and its extra memory is cleared."""
    bad = EXTRA.replace("Extra", "Bad").replace("if (k == 'q') return;", "if (k == 'x') *0x1F00 = 1; if (k == 'k') *0x1B00 = 1;")
    c = Computer(programs={"/PROGRAMS/BAD.APP": bad, "/PROGRAMS/EXTRA.APP": EXTRA})
    m = c.machine
    end = max(r.address + 2 * len(r.words) for r in system.kernel().rows if r.kind == "code")
    assert 0x1B00 < end <= 0x1F00
    kernel = m.read(0x0100, (end - 0x0100) // 2)
    c.open("/PROGRAMS/BAD.APP", 1500)
    c.type("x", 60)                                           # 0x1F00: between the kernel's code and the extra memory
    c.run(500)
    assert c.running == "BAD.APP" and c.processes["crash"]["count"] == 0 and m.read(0x1F00)[0] == 1
    c.type("k", 60)                                           # 0x1B00: the kernel's code
    c.run(1000)
    crash = c.processes["crash"]
    assert crash["count"] == 1 and crash["exception"] == 10 and c.disk.entry(crash["file"]).name == "BAD.APP"
    assert m.read(0x0100, (end - 0x0100) // 2) == kernel
    assert m.read(0x2000, 2048) == [0] * 2048
    c.open("/PROGRAMS/EXTRA.APP", 1500)                       # the memory is free again
    assert c.running == "EXTRA.APP" and m.read(app(EXTRA).program.symbols["G_ZERO"])[0] == 1


def test_step_back_and_the_hardware_while_a_program_with_the_extra_memory_is_suspended_and_ends():
    c = Computer(programs={"/PROGRAMS/EXTRA.APP": EXTRA}, history=True)
    m = c.machine
    c.open("/PROGRAMS/EXTRA.APP", 1500)
    m.request(system.OPEN << 12 | c.disk.find(TERMINAL).number)
    m.step()
    m.step_back()
    def back_and_again(windows):                              # Step Back over every instruction, and forward again
        for _ in range(windows):
            before = whole(m)
            m.run(5000)
            after = whole(m)
            for _ in range(after["instructions"] - before["instructions"]):
                assert m.step_back()
            assert_same(whole(m), before)
            m.run(5000)
            assert_same(whole(m), after)
    back_and_again(6)                                         # it is suspended and the terminal comes in
    c.run(1500)
    assert c.running == "TERMINAL.APP"
    m.request(system.FOCUS << 12 | next(p["number"] for p in c.processes["list"] if c.disk.entry(p["file"]).name == "EXTRA.APP"))
    agreed, difference = Hardware().lockstep(m, 60_000)       # back to it, gate by gate
    assert difference == "", difference
    c.run(1000)
    assert c.running == "EXTRA.APP"
    assert m.read(0x2000, 2048) != [0] * 2048
    m.press(ord("q"))                                         # held through the windows: Step Back does not undo the laptop's input
    m.run(1)                                                  # the program sees a key from the next instruction
    twin = m.copy()
    agreed, difference = Hardware().lockstep(twin, 40_000)    # it ends and the kernel clears 2,048 words, gate by gate
    assert difference == "", difference
    assert twin.read(0x2000, 2048) == [0] * 2048
    back_and_again(8)                                         # and the same 40,000 instructions with Step Back
    assert m.read(0x2000, 2048) == [0] * 2048
    m.release(ord("q"))


def test_racing_keeps_its_extra_tables_inside_the_extra_memory():
    """The racing line (2 x 400 words) and the best ghost (1,200) in 0x2000-0x2FFF, apart, below the kernel's data."""
    import sys; sys.path.insert(0, str(system.ROOT / "tests"))
    from racing import Race
    r = Race()
    at = {n: r.machine.read(r.symbols[n])[0] for n in ("G_LX", "G_LY", "G_GHOST_BEST")}
    ends = sorted((at[n], at[n] + 2 * size) for n, size in (("G_LX", 400), ("G_LY", 400), ("G_GHOST_BEST", 1200)))
    assert ends[0][0] >= system.EXTRA and ends[-1][1] <= system.EXTRA_TOP
    assert all(a[1] <= b[0] for a, b in zip(ends, ends[1:]))
    assert system.build((system.ROOT / "apps/os/racing.vc").read_text(), "RACING").words[5] & system.EXTRA_MEMORY
