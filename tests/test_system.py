"""The kernel: self-test, files, processes and services, all on the engine.

The file system is compared with the one in v16/system.py, which is written separately in Python.
"""

import random

import pytest

from computer import TERMINAL, Computer, app
from v16 import system
from v16.hardware import Hardware

SPIN = """
//! flags: console
int i, x, total;
int mix(int a, int b) { return (a * 31) ^ (b + total); }
void main() { for (i = 0; i < 60000 || below(i, 60000); i++) { x = mix(x, i) + shift_left(i, 3); total += x & 255; } }
"""


# ---------------------------------------------------------------- self-test

def test_boot_checks_everything_and_reports_codes():
    c = Computer(boot=False)
    c.machine.watch("PANEL")                                   # stop at every access to the front panel
    seen = []
    while system.READY not in seen and len(seen) < 20:
        c.machine.run(5_000_000)
        seen.append(c.machine.devices()["post"])
    assert seen == [1, 2, 3, 4, 5, 6, system.READY]
    disk = c.disk
    free = disk.words[256 + system.DATA:256 + system.BLOCKS].count(0)
    assert f"{len(disk.entries())}, {free // 2} KB free" in " ".join(c.text().split())


def test_disk_without_files_is_recovered_by_the_kernel_itself():
    c = Computer(boot=False)
    c.machine.write_disk([0x1234] * system.FileSystem.WORDS, system.FS * 256)
    system.boot(c.machine)
    c.run(1000)
    assert c.machine.devices()["post"] == 0x85
    c.type("xf", 1500)
    assert c.machine.devices()["post"] == system.READY
    assert c.disk.check() == []
    assert [e.name for e in c.disk.entries()] == ["SYSTEM", "PROGRAMS", "DOCUMENTS", "DRAWINGS", "DATA", "TEMP"]


# ---------------------------------------------------------------- processes

ORDER = """
int s[40], n, i;
void main() {
    argument(s); n = 1000;
    while (1) { i = wait_key(); cls(); n = n * 3 + i; puts(s); putc(' '); putn(n); }
}"""


def test_programs_keep_their_state_while_others_run():
    c = Computer(programs={"/PROGRAMS/A.APP": ORDER, "/PROGRAMS/B.APP": ORDER})
    c.open("/PROGRAMS/A.APP")
    c.type("ab")
    a = (1000 * 3 + ord("a")) * 3 + ord("b") & 0xFFFF
    assert str(a) in c.text()
    c.open("/PROGRAMS/B.APP")
    assert c.running == "B.APP" and [p["state"] for p in c.processes["list"]] == ["suspended", "running"]
    c.type("x")
    assert str(3000 + ord("x")) in c.text()
    c.focus(0)
    assert c.running == "A.APP" and str(a) in c.text()
    c.type("c")
    assert str(a * 3 + ord("c") & 0xFFFF) in c.text()
    c.close(0)
    assert c.running == "B.APP" and str(3000 + ord("x")) in c.text()
    c.sleep()
    assert c.running is None and [p["state"] for p in c.processes["list"]] == ["suspended"]
    c.close(1)
    assert c.processes["list"] == []


@pytest.mark.parametrize("seed", range(6))
def test_suspending_at_any_instruction_changes_nothing(seed):
    """A calculation is suspended and continued at random moments and must end with the same memory."""
    r = random.Random(seed)
    source = SPIN.replace("//! flags: console\n", "").replace(
        "void main() {", 'int out[3]; void main() {').replace("& 255; } }", "& 255; if (!(i & 1023)) { cell(0, 0); putn(i); } }"
        ' out[0] = i; out[1] = x; out[2] = total; save_file("/DATA/OUT", out, 3); }').replace("60000", "20000")
    i = x = total = 0
    while i < 20000:
        x = ((x * 31 ^ i + total) + (i << 3)) & 0xFFFF
        total = total + (x & 255) & 0xFFFF
        i += 1
    c = Computer(programs={"/PROGRAMS/SPIN.APP": source, "/PROGRAMS/B.APP": ORDER})
    c.open("/PROGRAMS/B.APP", 100)
    c.open("/PROGRAMS/SPIN.APP", 0)
    switches = 0
    while not c.disk.find("/DATA/OUT") or not c.disk.find("/DATA/OUT").length:
        c.machine.run(r.randrange(1, 60_000))
        c.machine.request(r.choice([system.SLEEP << 12, system.FOCUS << 12, system.FOCUS << 12 | 1]))
        c.machine.run(r.randrange(1, 60_000))
        c.machine.request(system.FOCUS << 12 | 1)
        switches += 1
        assert switches < 3000 and c.processes["crash"]["count"] == 0
    assert c.content("/DATA/OUT") == [20000, x, total]
    assert switches > 20 and c.disk.check() == []


def test_a_crash_ends_only_the_program():
    c = Computer(programs={"/PROGRAMS/BAD.APP": "int z; void main() { z = *1; }", "/PROGRAMS/A.APP": ORDER})
    c.open("/PROGRAMS/A.APP")
    c.open("/PROGRAMS/BAD.APP")
    crash = c.processes["crash"]
    assert crash["count"] == 1 and crash["exception"] == 10
    assert c.disk.entry(crash["file"]).name == "BAD.APP" and c.running == "A.APP"
    c.type("k")
    assert str(3000 + ord("k")) in c.text()


@pytest.mark.parametrize("body, number", [
    ("z = 1 / z;", 8), ("z = *0x4001;", 10), ("*0x4000 = 1;", 10), ("*0x0200 = 1;", 10)])
def test_exceptions_are_named_in_the_terminal(body, number):
    c = Computer(programs={"/PROGRAMS/DEMOS/BAD.APP": f"//! flags: console\nint z; void main() {{ {body} }}"})
    c.open(TERMINAL)
    c.command("bad")
    assert c.processes["crash"]["exception"] == number
    assert ("divided by zero" if number == 8 else "used a wrong address") in c.text()
    c.command("echo still here")
    assert c.text().splitlines()[-2] == "still here"


def test_damaged_program_is_refused():
    disk = system.FileSystem(list(system.original()))
    words = list(app(ORDER).words)
    words[40] ^= 4
    disk.put("/PROGRAMS/DEMOS/HURT.APP", words)
    disk.put("/PROGRAMS/DEMOS/SHORT.APP", words[:30])
    disk.put("/PROGRAMS/DEMOS/WRONG.APP", [1, 2, 3])
    c = Computer(disk.words)
    c.open(TERMINAL)
    c.command("hurt")
    assert c.processes["crash"]["exception"] == 16 and "is damaged" in c.text()
    c.command("short")
    assert "This is not a program" in c.text()
    c.command("cls")
    c.command("wrong")
    assert "This is not a program" in c.text() and c.running == "TERMINAL.APP"


def test_eight_processes_and_no_more():
    c = Computer(programs={"/PROGRAMS/A.APP": ORDER})
    for _ in range(10):
        c.open("/PROGRAMS/A.APP", 200)
    assert len(c.processes["list"]) == 8
    c.focus(3)
    c.type("a")
    assert str(3000 + ord("a")) in c.text()
    for i in range(8):
        c.close(i, 300)
    assert c.processes["list"] == [] and c.disk.check() == []


# ---------------------------------------------------------------- files

def test_random_files_agree_with_the_second_implementation():
    """The same random operations in V16 code and in Python leave the same files."""
    r = random.Random(5)
    names = [f"/DATA/F{i}.TXT" for i in range(6)] + ["/TEMP/G.PIC"]
    files: dict[str, list[int]] = {}
    body = []
    for step in range(60):
        name = r.choice(names)
        if r.random() < 0.65:
            size, seed, chunk = r.choice([0, 1, 255, 256, 257, 700, r.randrange(2000)]), r.randrange(60000), r.choice([1, 100, 256, 300])
            body.append(f'put("{name}", {size}, {seed}, {chunk});')
            files[name] = [seed + 7 * k & 0xFFFF for k in range(size)]
        elif r.random() < 0.6:
            body.append(f'expect(delete("{name}") == {0 if name in files else 0xFFFF});')
            files.pop(name, None)
        elif name in files:
            other = r.choice(names)
            ok = other not in files
            body.append(f'expect(rename("{name}", "{other}") == {0 if ok else 0xFFFF});')
            if ok:
                files[other] = files.pop(name)
        if files:
            name = r.choice(list(files))
            body.append(f'total = 0; read_all("{name}"); expect(total == {sum(files[name]) & 0xFFFF}); ')
    source = """
int buffer[300], total, wrong;
void expect(int ok) { if (!ok) { wrong++; puts("wrong "); } }
void put(int name, int size, int value, int chunk) {
    int f, n, i;
    f = open(name, 1); expect(f != FAILED);
    while (size) {
        n = below(size, chunk) ? size : chunk;
        for (i = 0; i < n; i++) { buffer[i] = value; value += 7; }
        expect(write(f, buffer, n) == n);
        size -= n;
    }
    expect(close(f) == 0);
}
void read_all(int name) {
    int f, n, i;
    f = open(name, 0); expect(f != FAILED);
    while (1) { n = read(f, buffer, 300); if (!n) break; for (i = 0; i < n; i++) total += buffer[i]; }
    close(f);
}
void main() { """ + "\n".join(body) + ' puts("done"); wait_key(); }'
    c = Computer(programs={"/PROGRAMS/FILES.APP": source})
    c.open("/PROGRAMS/FILES.APP", 4000)
    assert c.text() == "done"
    assert c.disk.check() == []
    assert {n: c.content(n) for n in names if c.disk.find(n)} == files
    for name in files:
        assert c.disk.find(name).kind == system.KINDS[name[-3:]]


def test_full_disk_and_protected_files():
    c = Computer(programs={"/PROGRAMS/FULL.APP": """
int b[256], f, n, blocks;
void main() {
    blocks = free_blocks();
    f = open("/DATA/BIG", 1);
    while (write(f, b, 256) == 256) n++;
    close(f);
    putc(n == blocks && free_blocks() == 0 ? 'A' : 'a');
    putc(open("/DATA/MORE", 1) != FAILED && write(0, b, 1) == 0 ? 'B' : 'b');
    close(0);
    delete("/DATA/MORE");
    putc(delete("/DATA/BIG") == 0 && free_blocks() == blocks ? 'C' : 'c');
    putc(delete("/SYSTEM/BIN/TERMINAL.APP") == FAILED ? 'D' : 'd');
    putc(open("/SYSTEM/BIN/TERMINAL.APP", 1) == FAILED ? 'E' : 'e');
    putc(delete("/SYSTEM") == FAILED && rename("/PROGRAMS", "/PROGRAMS/GAMES/X") == FAILED ? 'F' : 'f');
    putc(open("/DATA", 0) == FAILED && open("/NO/WAY", 1) == FAILED ? 'G' : 'g');
    wait_key();
}"""})
    c.open("/PROGRAMS/FULL.APP", 12_000)
    assert c.text() == "ABCDEFG"
    assert c.disk.check() == []


def test_program_killed_while_writing_leaves_a_sound_disk():
    c = Computer(programs={"/PROGRAMS/W.APP": 'int b[100], f; void main() { f = open("/DATA/W", 1); while (1) { write(f, b, 100); wait_key(); } }'})
    c.open("/PROGRAMS/W.APP")
    c.type("abcd")
    c.close(0)
    assert c.disk.find("/DATA/W").length == 500 and c.disk.check() == []


def test_paths_and_folders():
    c = Computer(programs={"/PROGRAMS/P.APP": """
int b[110], e[32];
void show(int r) { puts(r == FAILED ? "no" : "ok"); putc(' '); }
void where() { path_of(folder(), b); puts(b); putc(' '); }
void main() {
    where(); show(chdir("documents")); where(); show(mkdir("new")); show(chdir("New/")); where();
    show(chdir("../../data/./")); where(); show(chdir("..")); show(chdir("..")); where(); show(chdir("nowhere")); show(mkdir("documents"));
    show(stat("/documents/NEW", e)); putn(e[0]); putc(' '); show(stat("a name that is too long.txt", 0));
    show(delete("/documents/new")); show(stat("/documents/new", 0)); wait_key();
}"""})
    c.open("/PROGRAMS/P.APP", 2500)
    assert "".join(line.ljust(42) for line in c.text().split("\n")).split() == (
        "/ ok /DOCUMENTS ok ok /DOCUMENTS/NEW ok /DATA ok ok / no no ok 1 no ok no").split()


# ---------------------------------------------------------------- the machine below

def test_system_runs_on_the_gate_level_hardware():
    """The kernel starts a program, the panel suspends it: the hardware model agrees at every instruction."""
    c = Computer(programs={"/PROGRAMS/A.APP": ORDER, "/PROGRAMS/S.APP": SPIN.replace("//! flags: console\n", "")}, history=True)
    hw = Hardware()
    m = c.machine
    for request in (system.OPEN << 12 | c.disk.find("/PROGRAMS/A.APP").number, system.OPEN << 12 | c.disk.find("/PROGRAMS/S.APP").number,
                    system.FOCUS << 12, system.CLOSE << 12 | 1):
        m.request(request)
        assert hw.lockstep(m, 12_000) == (12_000, "")
        m.run(40_000)
        assert hw.lockstep(m, 2_000) == (2_000, "")


def test_step_back_through_a_process_switch():
    """Back through loading, clearing a surface and a disk access, then forward again to the same state."""
    c = Computer(programs={"/PROGRAMS/A.APP": ORDER}, history=True)
    m = c.machine
    everything = lambda: (m.state() | {"history": 0}, m.devices(), m.read(0x3000, 0x2000), system.taken_out(m), m.dots(0), m.dots(0, 192))
    m.request(system.OPEN << 12 | c.disk.find("/PROGRAMS/A.APP").number)
    m.step()
    for _ in range(7):
        before = everything()
        m.run(6_000)
        after = everything()
        for _ in range(m.state()["instructions"] - before[0]["instructions"]):
            assert m.step_back()
        assert everything() == before
        m.run(6_000)
        assert everything() == after
    assert c.running == "A.APP"


@pytest.mark.parametrize("wait", [0.3, 7, 40, 180, 500])
def test_closing_the_only_program_leaves_the_kernel_waiting(wait):
    """It is current and next at once, so nothing is left to go on with."""
    c = Computer()
    for path in ("/PROGRAMS/UTILITIES/FILES.APP", "/PROGRAMS/UTILITIES/CALC.APP", TERMINAL):
        c.open(path, wait)
        c.close(0, 300)
        assert c.machine.state()["status"] == "ready" and c.processes["list"] == [] and c.processes["crash"]["count"] == 0
    c.open(TERMINAL)
    c.command("ver")
    assert "V16/OS" in c.text()


def test_a_kept_disk_gets_the_programs_of_this_version_and_keeps_everything_else():
    fs = system.FileSystem(list(system.original()))
    path = "/PROGRAMS/UTILITIES/CLOCK.APP"
    fs.put(path, [1, 2, 3], protected=True)                       # an older version
    fs.remove("/PROGRAMS/GAMES/FROG.APP")
    fs.put("/PROGRAMS/GAMES/PONG.APP", [7] * 20)                  # the user wrote their own over it
    fs.put("/DOCUMENTS/MINE.TXT", [65, 66])
    new = system.FileSystem(system.renewed(fs.words))
    assert new.content(new.find(path)) == system.programs()[path].words and new.find("/PROGRAMS/GAMES/FROG.APP")
    assert new.content(new.find("/PROGRAMS/GAMES/PONG.APP")) == [7] * 20
    assert new.content(new.find("/DOCUMENTS/MINE.TXT")) == [65, 66] and new.check() == []
