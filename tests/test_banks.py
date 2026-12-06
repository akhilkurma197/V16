"""The memory mapper (docs/MEMORY_BANKS.md): 4 MB of RAM behind a CPU that keeps 16-bit addresses.

The gates against the engine for every kind of input; frames that are not installed and windows outside a program's
banks; what a program may not do; code protection through the mapper; the two windows; CLEAR; the cache and timing;
Step Back, copies and replay across mapping changes; and the monitor and V16/OS booting on it. Programs at 0x0100
are kernel code (fetched below 0x2000); code after `.org 0x4000` is user code. Every program runs in the engine and
the gate-level hardware side by side (`both`)."""

import hashlib
import random

from computer import Computer as OS
from v16 import disk, isa, system
from v16.assembler import assemble
from v16.engine import DEVICE_FRAME, Machine, bank_denied, banks, frame, ram_bytes
from v16.hardware import Hardware, evaluate

MAP_AT, MAP_DATA, BANK_BASE, BANK_COUNT = 0xF8E0, 0xF8E2, 0xF8E4, 0xF8E6
WINDOW, WINDOW_B, KERNEL_FRAME, CONTROL, FRAMES, CLEAR = 0xF8E8, 0xF8EA, 0xF8EC, 0xF8EE, 0xF8F0, 0xF8F2
KERNEL_REGISTERS = (MAP_AT, MAP_DATA, BANK_BASE, BANK_COUNT, KERNEL_FRAME, CONTROL, CLEAR)
INSTALLED = 1024                                          # frames of 4 KB: 4 MB
RAM_WORDS = INSTALLED * 2048


def program(source, text=isa.TEXT_BASE):
    built = assemble(source, text=text)
    assert built.ok, [e.as_dict() for e in built.errors]
    m = Machine()
    m.load(built)
    return m


def both(m, limit=3_000_000):
    """Run in the engine and the gate-level hardware side by side; they must agree after every instruction."""
    agreed, difference = Hardware().lockstep(m, limit)
    assert difference == "", difference
    return m


def halted(m):
    s = both(m).state()
    assert s["status"] == "halted", (s["status"], s.get("fault_name"), hex(s["pc"]))
    return s


def faulted(m, address):
    both(m)
    s = m.state()
    assert s["status"] == "fault" and s["fault"] == 10 and s["fault_address"] == address, s
    return s


def mapper(m):
    return m.devices()["banks"]


def frame_words(m, f, count=2048):
    return m.read_physical(f << 12, count)


# ---------------------------------------------------------------- after reset: the computer as it was

def test_after_reset_the_memory_is_where_it_was_and_the_registers_say_so():
    assert ram_bytes() == 4 << 20
    m = program(f"LOAD R1, [{FRAMES:#x}]\nLOAD R2, [0xF872]\nLOAD R3, [{BANK_BASE:#x}]\nLOAD R4, [{BANK_COUNT:#x}]\n"
                f"LOAD R5, [{CONTROL:#x}]\nLOADI R6, 0x2222\nSTORE R6, [0x2000]\nLOADI R6, 0x4444\nSTORE R6, [0x4000]\nHALT")
    s = halted(m)
    assert s["r"][1:6] == [INSTALLED, 0x3FFF, 16, 1, 0]        # DEVICES as before: the kernel's self-test expects it
    assert mapper(m) == {"map_at": 0, "base": 16, "count": 1, "window": 0, "window_b": 0, "kernel_frame": 0,
                         "control": 0, "map": list(range(16))}
    assert frame_words(m, 16, 1) == [0x2222] and frame_words(m, 4, 1) == [0x4444]    # window: bank 0 = frame 16
    reset = banks()
    assert [frame(f << 12, reset) for f in range(16)] == [0, 1, 16, *range(3, 15), DEVICE_FRAME]


# ---------------------------------------------------------------- the gates

PORTS = ("map_at", "base", "count", "window", "window_b", "kernel_frame", "control")


def gate_row(address, pc, b):
    return (address, pc >> 13, *(b.map[f] for f in range(4, 15)), b.base, b.count, b.window, b.window_b, b.kernel_frame, b.control)


def settings(rng):
    """Register values of every kind: reset, edges of the installed RAM and of 12 bits, windows at their bounds."""
    edge = [0, 1, 15, 16, 1022, 1023, 1024, 1025, 2047, 2048, 4094, 4095]
    out = [banks()]
    for _ in range(600):
        count = rng.choice([0, 1, 2, 115, 1023, 1024, 4095, rng.randrange(4096)])
        near = lambda: rng.choice([0, 1, max(count - 1, 0), count, count + 1, 0xFFF, 0x1000, 0xFFFF, rng.randrange(0x10000)])
        out.append(banks(map={f: rng.choice(edge + [rng.randrange(4096)]) for f in range(4, 15)},
                         base=rng.choice(edge + [rng.randrange(4096)]), count=count, window=near(), window_b=near(),
                         kernel_frame=rng.choice(edge), control=rng.randrange(4)))
    return out


def test_the_gates_of_the_mapper_give_the_engines_frame_and_refusals():
    """120,200 cases: 601 settings, each with an address in every logical frame as kernel and as user code, and
    all of 0xF800-0xF8FF, the registers' own addresses."""
    rng = random.Random(16)
    rows = []
    for b in settings(rng):
        addresses = [f << 12 | rng.randrange(0, 0x1000, 2) for f in range(16)] + list(range(0xF8D0, 0xF900, 2))
        rows += [gate_row(a, pc, b) for a in addresses for pc in (0x0100, 0x1FFE, 0x2000, 0x4000, 0xE000)]
    for row, (got, missing, access, store, stack) in zip(rows, evaluate("mapper", rows)):
        address, top = row[0], row[1]
        b = banks(map=dict(zip(range(4, 15), row[2:13])), **dict(zip(PORTS[1:], row[13:])))
        assert stack == (frame(0xE000, b) >= INSTALLED), row[2:]       # the stack's frame, 14
        f = frame(address, b)
        if f != DEVICE_FRAME:
            assert got == f and missing == (f >= INSTALLED), (hex(address), top, row[2:])
        assert access == bank_denied(address, False, top << 13, b), (hex(address), top, row[2:])
        assert (access or store) == bank_denied(address, True, top << 13, b), (hex(address), top, row[2:])


def test_the_mapper_is_shallow_enough_for_the_cycle():
    from v16.hardware import circuit
    info = circuit("mapper")
    depth = max(node[5] for node in info["nodes"])
    assert depth <= 42 and info["gates"] < 1000, (depth, info["gates"])                     # the ALU: 42 deep


# ---------------------------------------------------------------- frame bounds and what a program may not do

def test_kernel_code_reaches_frames_across_all_4_MB():
    """Through the map (logical frame 5) and through window A, every 16th frame from 16 to 1023 and the last one."""
    chosen = [*range(16, INSTALLED, 16), INSTALLED - 1]
    m = program(f"""
        LOADI R1, 5
        STORE R1, [{MAP_AT:#x}]
        LOADI R1, 0
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, {INSTALLED}
        STORE R1, [{BANK_COUNT:#x}]
        LOADI R5, LIST
NEXT:   LOAD  R1, [R5]
        CMP   R1, 0
        JZ    DONE
        STORE R1, [{MAP_DATA:#x}]
        STORE R1, [0x5000]                  ; through the map: the frame's number at its first word
        STORE R1, [{WINDOW:#x}]
        NOT   R2, R1
        STORE R2, [0x2FFE]                  ; through the window: its complement at its last word
        ADD   R5, R5, 2
        JMP   NEXT
DONE:   HALT
LIST:   .word {", ".join(map(str, chosen))}, 0
""")
    halted(m)
    for f in chosen:
        assert m.read_physical(f << 12) == [f] and m.read_physical(f << 12 | 0xFFE) == [~f & 0xFFFF], f
    assert m.read_physical(INSTALLED << 12) == [0]          # past the RAM: nothing


def test_a_frame_that_is_not_installed_is_refused_to_everyone():
    for setup, address in [(f"LOADI R1, 4\nSTORE R1, [{MAP_AT:#x}]\nLOADI R1, {INSTALLED}\nSTORE R1, [{MAP_DATA:#x}]", 0x4000),
                           (f"LOADI R1, 4\nSTORE R1, [{MAP_AT:#x}]\nLOADI R1, 4095\nSTORE R1, [{MAP_DATA:#x}]", 0x4FFE),
                           (f"LOADI R1, {INSTALLED - 1}\nSTORE R1, [{BANK_BASE:#x}]\nLOADI R1, 2\nSTORE R1, [{BANK_COUNT:#x}]\n"
                            f"LOADI R1, 1\nSTORE R1, [{WINDOW:#x}]", 0x2000),
                           (f"LOADI R1, 4095\nSTORE R1, [{BANK_BASE:#x}]\nLOADI R1, 3\nSTORE R1, [{BANK_COUNT:#x}]\n"
                            f"LOADI R1, 2\nSTORE R1, [{WINDOW:#x}]", 0x2000),          # 4,097: the adder's 13th bit
                           (f"LOADI R1, 2000\nSTORE R1, [{KERNEL_FRAME:#x}]\nLOADI R1, 1\nSTORE R1, [{CONTROL:#x}]", 0x2000)]:
        for access in (f"LOAD R2, [{address:#x}]", f"STORE R1, [{address:#x}]"):
            m = program(setup + f"\nLOADI R2, 0x5555\n{access}\nHALT")
            s = faulted(m, address)
            assert s["r"][2] == 0x5555 and not any(m.read_physical(0, RAM_WORDS // 4)[0x10000:])


def test_a_window_outside_the_programs_banks_is_refused():
    user = """
        LOADI R1, 40
        STORE R1, [{base}]
        LOADI R1, 3
        STORE R1, [{count}]
        JMP   USER
.org 0x4000
USER:   LOADI R1, 2
        STORE R1, [{window}]
        LOADI R2, 0x7777
        STORE R2, [0x2000]                  ; bank 2 of 3: frame 42
        LOADI R1, {bank}
        STORE R1, [{window}]                ; any value may be stored ...
        LOAD  R3, [0x2000]                  ; ... but the window is checked when it is used
        HALT
"""
    m = program(user.format(base=BANK_BASE, count=BANK_COUNT, window=WINDOW, bank=2))
    assert halted(m)["r"][3] == 0x7777 and frame_words(m, 42, 1) == [0x7777]
    for bank in (3, 4, 0x0FFF, 0x1000, 0xFFFF):
        m = program(user.format(base=BANK_BASE, count=BANK_COUNT, window=WINDOW, bank=bank))
        s = faulted(m, 0x2000)
        assert mapper(m)["window"] == bank and s["r"][3] == 0
    m = program(f"LOADI R1, 0\nSTORE R1, [{BANK_COUNT:#x}]\nLOADI R1, 5\nSTORE R1, [{WINDOW:#x}]\nLOADI R2, 0x4545\n"
                f"STORE R2, [0x2000]\nHALT")                   # kernel code is not held to BANK_COUNT (the design)
    halted(m)
    assert frame_words(m, 21, 1) == [0x4545]


def test_a_program_cannot_store_to_the_kernels_registers_but_may_read_them_and_choose_its_banks():
    for register in KERNEL_REGISTERS:
        m = program(f"        JMP USER\n.org 0x4000\nUSER:   LOADI R1, 1\n        STORE R1, [{register:#x}]\n        HALT")
        faulted(m, register)
        assert mapper(m) == mapper(program("HALT"))           # the refused store changed nothing
    reads = "".join(f"LOAD R1, [{r:#x}]\n" for r in (*KERNEL_REGISTERS, WINDOW, WINDOW_B, FRAMES))
    m = program(f"        JMP USER\n.org 0x4000\nUSER:   {reads}LOADI R1, 0\nSTORE R1, [{WINDOW:#x}]\n"
                f"STORE R1, [{WINDOW_B:#x}]\nSTORE R1, [{FRAMES:#x}]\nHALT")
    halted(m)


KERNEL_WINDOW = f"""
        LOADI R1, 900
        STORE R1, [{KERNEL_FRAME:#x}]
        LOADI R1, 1
        STORE R1, [{CONTROL:#x}]            ; the kernel window: 0x2000 shows frame 900
        LOADI R1, 0x1234
        STORE R1, [0x2000]
        LOADI R1, 0x5555
        JMP   USER                          ; a mistake of the kernel: it leaves the kernel window on
.org 0x4000
USER:   {{access}}
        HALT
"""


def test_a_program_cannot_reach_the_kernel_window_even_if_the_kernel_leaves_it_on():
    m = program(KERNEL_WINDOW.format(access="LOAD R1, [0x2000]"))
    assert faulted(m, 0x2000)["r"][1] == 0x5555
    m = program(KERNEL_WINDOW.format(access="STORE R1, [0x2FFE]"))
    faulted(m, 0x2FFE)
    assert frame_words(m, 900) == [0x1234] + [0] * 2047 and frame_words(m, 16, 1) == [0]   # nothing else was written


def test_the_known_limit_a_deliberate_jump_into_kernel_code_gets_a_kernel_store_done():
    """docs/MEMORY_BANKS.md section 5: without privilege levels, a program that jumps into the kernel's code at a store
    gets that store done. Its own instructions are refused (above); this needs a deliberate jump into the kernel."""
    m = program(f"        JMP USER\nKSTORE: STORE R1, [{BANK_COUNT:#x}]\n        HALT\n.org 0x4000\nUSER: LOADI R1, 77\n        JMP KSTORE")
    halted(m)
    assert mapper(m)["count"] == 77


# ---------------------------------------------------------------- code protection through the mapper

def test_code_is_protected_by_its_physical_place_whatever_address_reaches_it():
    """Code loaded at 0x4000 is frame 4. A window over frame 4 may read it but not change it."""
    source = f"""
        LOADI R1, 4
        STORE R1, [{BANK_BASE:#x}]          ; window A shows frame 4: the code below
        LOAD  R2, [0x2000]
        LOADI R1, 0
        {{access}}
        HALT
.org 0x4000
USER:   LOADI R7, 0x4242
        HALT
"""
    m = program(source.format(access="NOP"))
    assert halted(m)["r"][2] == m.read(0x4000)[0] != 0
    m = program(source.format(access="STORE R1, [0x2000]"))
    faulted(m, 0x2000)
    assert frame_words(m, 4, 4) == m.read(0x4000, 4)


def test_instructions_are_fetched_through_the_map_and_never_from_a_missing_frame():
    """Kernel code writes LOADI R1, n / HALT into frames 40 and 41 through the window, marks 0x5000-0x5006 as a
    program's code, maps logical frame 5 to one of them and jumps there."""
    loadi, halt = isa.encode(0x09, rd=1), isa.encode(0x01)
    for chosen, expected in ((40, 0x1111), (41, 0x2222), (INSTALLED, None)):
        writes = "".join(f"LOADI R1, {f}\nSTORE R1, [{BANK_BASE:#x}]\nLOADI R1, {loadi}\nSTORE R1, [0x2000]\n"
                         f"LOADI R1, {0x1111 * (f - 39)}\nSTORE R1, [0x2002]\nLOADI R1, {halt}\nSTORE R1, [0x2004]\n" for f in (40, 41))
        m = program(writes + f"LOADI R1, 0x5000\nSTORE R1, [0xF874]\nLOADI R1, 0x5006\nSTORE R1, [0xF876]\n"
                             f"LOADI R1, 5\nSTORE R1, [{MAP_AT:#x}]\nLOADI R1, {chosen}\nSTORE R1, [{MAP_DATA:#x}]\n"
                             f"LOADI R1, 0\nJMP 0x5000")
        if expected is None:
            faulted(m, 0x5000)                                # a program's code range, but no RAM there
        else:
            s = halted(m)
            assert s["r"][1] == expected and s["pc"] == 0x5004
    m = program(f"LOADI R1, 0x4242\nSTORE R1, [0x2000]\nJMP 0x2000")     # data is not code: the window is data
    faulted(m, 0x2000)


# ---------------------------------------------------------------- the two windows

TWO_WINDOWS = f"""
        LOADI R1, 100
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, 10
        STORE R1, [{BANK_COUNT:#x}]
        LOADI R1, 0x6D6D
        STORE R1, [0xD000]                  ; frame 13 of the program area, before window B
        LOADI R1, 2
        STORE R1, [{CONTROL:#x}]            ; window B on: 0xD000 is a window now
        JMP   USER
.org 0x4000
USER:   {{body}}
        HALT
"""

COPY = f"""LOADI R1, 3
        STORE R1, [{WINDOW:#x}]
        LOADI R1, 7
        STORE R1, [{WINDOW_B:#x}]
        LOADI R2, 0x2000
FILL:   ADD   R3, R2, 0x1000
        STORE R3, [R2]                      ; bank 3 holds its own addresses
        ADD   R2, R2, 2
        CMP   R2, 0x3000
        JNZ   FILL
        LOADI R2, 0x2000
COPY:   LOAD  R3, [R2]                      ; copy bank 3 to bank 7, no switch in between
        STORE R3, [R2 + 0xB000]
        ADD   R2, R2, 2
        CMP   R2, 0x3000
        JNZ   COPY
        LOADI R1, 9
        STORE R1, [{WINDOW:#x}]             ; window A moves; window B stays on bank 7
        LOAD  R4, [0xD002]
        LOADI R1, 7
        STORE R1, [{WINDOW:#x}]             ; both on bank 7: one memory, two addresses
        LOADI R1, 0x5A5A
        STORE R1, [0x2004]
        LOAD  R5, [0xD004]"""


def test_the_two_windows_work_independently_and_copy_between_banks():
    m = program(TWO_WINDOWS.format(body=COPY))
    s = halted(m)
    assert s["r"][4] == 0x3002 and s["r"][5] == 0x5A5A
    assert frame_words(m, 103) == [0x3000 + 2 * i for i in range(2048)]
    assert frame_words(m, 107) == [0x3000, 0x3002, 0x5A5A] + [0x3006 + 2 * i for i in range(2045)]
    assert frame_words(m, 13, 1) == [0x6D6D]                  # the program area's frame 13 is untouched, only hidden


def test_window_b_has_its_own_bounds_and_frame_13_returns_when_it_is_off():
    m = program(TWO_WINDOWS.format(body=f"LOADI R1, 9\nSTORE R1, [{WINDOW:#x}]\nLOADI R1, 10\nSTORE R1, [{WINDOW_B:#x}]\n"
                                        f"LOAD R2, [0x2000]\nLOAD R3, [0xD000]"))
    faulted(m, 0xD000)                                        # bank 9 is fine in A; bank 10 is outside in B
    m = program(TWO_WINDOWS.replace("        JMP   USER", f"        LOADI R1, 0\n        STORE R1, [{CONTROL:#x}]\n        JMP   USER")
                .format(body="LOAD R2, [0xD000]"))
    assert halted(m)["r"][2] == 0x6D6D


# ---------------------------------------------------------------- CLEAR

def test_clear_empties_a_frame_but_never_code_and_takes_514_cycles():
    m = program(f"""
        LOADI R1, 300
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, 0x1111
        STORE R1, [0x2000]
        STORE R1, [0x2FFE]
        LOADI R1, 0x4100
        STORE R1, [0x4100]                  ; frame 4: the code at 0x4000 and a data word after it
        LOADI R1, 300
        STORE R1, [{CLEAR:#x}]
        LOADI R1, 4
        STORE R1, [{CLEAR:#x}]
        LOADI R1, {INSTALLED}
        STORE R1, [{CLEAR:#x}]              ; no such frame: nothing, and the usual 2 cycles
        HALT
.org 0x4000
        LOADI R7, 1
        HALT
""")
    halted(m)
    assert frame_words(m, 300) == [0] * 2048 and m.read(0x4100) == [0] and m.read(0x4000, 3) != [0, 0, 0]
    recent = m.recent(20)
    device = next(t["cycles"] for t in recent if t["word"] >> 10 == 0x0B and t["ext"] == BANK_BASE)   # 2 cycles of device
    clears = [t["cycles"] - device for t in recent if t["word"] >> 10 == 0x0B and t["ext"] == CLEAR]
    assert sorted(clears) == [0, 512, 512], clears                                           # 514 instead of 2


def test_a_program_cannot_clear():
    m = program(f"        JMP USER\n.org 0x4000\nUSER:   LOADI R1, 16\n        STORE R1, [{CLEAR:#x}]\n        HALT")
    faulted(m, CLEAR)


# ---------------------------------------------------------------- the cache and timing

def test_the_cache_tags_physical_addresses():
    """The same logical address in two banks is two lines: a bank switch never hits a line of the other bank."""
    m = program(f"LOADI R1, 2\nSTORE R1, [{BANK_COUNT:#x}]\nLOADI R1, 0\nSTORE R1, [{WINDOW:#x}]\nLOADI R2, 5\n"
                f"STORE R2, [0x2000]\nLOAD R3, [0x2000]\nLOADI R1, 1\nSTORE R1, [{WINDOW:#x}]\nLOAD R4, [0x2000]\n"
                f"LOADI R1, 0\nSTORE R1, [{WINDOW:#x}]\nLOAD R5, [0x2000]\nHALT")
    s = halted(m)
    assert s["r"][3:6] == [5, 0, 5] and (s["cache_misses"], s["cache_hits"]) == (2, 2)


def test_the_memory_registers_take_two_cycles_like_every_device():
    m = program(f"LOADI R1, 0\nSTORE R1, [{WINDOW:#x}]\nSTORE R1, [0xF8B8]\nLOAD R2, [{MAP_DATA:#x}]\nLOAD R3, [0xF870]\nHALT")
    halted(m)
    store_memory, store_panel, load_memory, load_system = [t["cycles"] for t in reversed(m.recent(5))][:4]
    assert store_memory == store_panel and load_memory == load_system


# ---------------------------------------------------------------- Step Back, copies, replay

MIXED = f"""
        LOADI R1, 2
        STORE R1, [{CONTROL:#x}]
        LOADI R1, 500
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, 8
        STORE R1, [{BANK_COUNT:#x}]
        LOADI R6, 0
ROUND:  STORE R6, [{WINDOW:#x}]
        ADD   R1, R6, 1
        STORE R1, [{WINDOW_B:#x}]
        LOADI R1, 6
        STORE R1, [{MAP_AT:#x}]
        ADD   R1, R6, 700
        STORE R1, [{MAP_DATA:#x}]           ; logical frame 6 moves every round
        LOADI R2, 0
WORD:   ADD   R3, R2, R6
        STORE R3, [R2 + 0x2000]
        STORE R3, [R2 + 0xD000]
        STORE R3, [R2 + 0x6000]
        ADD   R2, R2, 2
        CMP   R2, 64
        JNZ   WORD
        ADD   R1, R6, 500
        STORE R1, [{CLEAR:#x}]              ; the bank before the next one is cleared again
        ADD   R6, R6, 1
        CMP   R6, 7
        JNZ   ROUND
        HALT
"""
WATCHED = [*range(500, 509), *range(700, 708), 4, 5, 6]


def fingerprint(m):
    h = hashlib.sha256()
    for f in WATCHED:
        h.update(bytes(str(frame_words(m, f, 64)), "ascii"))
    return h.hexdigest()


def test_step_back_undoes_mapping_changes_windows_and_clear_exactly():
    m = program(MIXED)
    start = m.read_physical(0, RAM_WORDS)
    seen = []
    while m.state()["status"] == "ready":
        s = m.state()
        seen.append((s["pc"], s["r"], s["cycles"], mapper(m), fingerprint(m)))
        m.step()
    assert len(seen) > 800 and m.state()["status"] == "halted"
    for pc, r, cycles, registers, print_ in reversed(seen):
        assert m.step_back()
        s = m.state()
        assert (s["pc"], s["r"], s["cycles"], mapper(m), fingerprint(m)) == (pc, r, cycles, registers, print_)
    assert m.read_physical(0, RAM_WORDS) == start


def test_copies_and_replays_keep_every_frame():
    m = program(MIXED)
    m.run(400)
    copy = m.copy()
    kept = copy.read_physical(0, RAM_WORDS)
    m.run()                                                   # the original goes on writing into the shared pages
    assert copy.read_physical(0, RAM_WORDS) == kept           # the copy keeps its own
    copy.run()
    assert copy.read_physical(0, RAM_WORDS) == m.read_physical(0, RAM_WORDS)
    assert copy.state() | {"history": 0} == m.state() | {"history": 0} and copy.devices() == m.devices()
    again = program(MIXED)
    again.run()
    assert again.read_physical(0, RAM_WORDS) == m.read_physical(0, RAM_WORDS) and again.state() == m.state()


def test_the_hardware_replays_mapping_changes_and_clear_from_the_history():
    m = program(MIXED)
    m.run()
    replayed = Hardware().replay(m, 400)
    assert len(replayed) == 400 and all(not r.get("difference") for r in replayed), [r for r in replayed if r.get("difference")][:1]


# ---------------------------------------------------------------- the monitor and V16/OS on the mapper

def test_the_monitor_boots_and_works_with_its_data_in_frame_16():
    m = Machine()
    disk.boot(m, 0, new_disk=True)
    both(m, 400_000)                                          # the start of the boot, gate by gate
    m.run_cycles(2_400_000)
    assert m.state()["status"] == "ready"
    lines = disk.screen(m)
    assert lines[:2] == ["V16 COMPUTER", "MEMORY   OK"] and [l for l in lines if l][-1] == ">"
    for key in map(ord, "mem\n"):
        m.press(key)
        m.release(key)
        m.run_cycles(60_000)
    m.run_cycles(2_400_000)
    assert m.state()["status"] == "ready" and mapper(m) == mapper(program("HALT"))
    assert m.read(0x2000, 2048) == frame_words(m, 16)       # the monitor's data at 0x2000 is bank 0: frame 16
    assert not any(m.read_physical(17 << 12, RAM_WORDS - (17 << 11)))        # nothing above it was touched


def test_v16_os_boots_its_self_test_passes_and_programs_run():
    c = OS(history=True)
    assert c.machine.devices()["post"] == system.READY and mapper(c.machine) == mapper(program("HALT"))
    replayed = Hardware().replay(c.machine, 2000)             # the latest instructions of the system, gate by gate
    assert all(not r.get("difference") for r in replayed), [r for r in replayed if r.get("difference")][:1]
    assert not any(c.machine.read_physical(17 << 12, RAM_WORDS - (17 << 11)))


# ---------------------------------------------------------------- ownership, atomic refusal, frame edges

NEIGHBOURS = f"""
        LOADI R1, 105                       ; the next program's banks: frames 105-109
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, 0x0B0B
        STORE R1, [0x2000]
        LOADI R1, 100                       ; this program's banks: frames 100-104
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, 5
        STORE R1, [{BANK_COUNT:#x}]
        JMP   USER
.org 0x4000
USER:   LOADI R1, 4
        STORE R1, [{WINDOW:#x}]
        LOADI R2, 0x0A0A
        STORE R2, [0x2FFE]                  ; its last bank, last word: frame 104
        LOADI R1, 5
        STORE R1, [{WINDOW:#x}]             ; the first bank of the next program
        {{access}}
        HALT
"""


def test_banks_next_to_each_other_stay_apart():
    """The kernel gives two programs runs of frames side by side. One program's windows end where its run ends."""
    for access in ("LOAD R3, [0x2000]", "STORE R2, [0x2000]"):
        m = program(NEIGHBOURS.format(access=access))
        faulted(m, 0x2000)
        assert frame_words(m, 104)[-1] == 0x0A0A and frame_words(m, 105, 1) == [0x0B0B]


def test_a_refused_access_changes_nothing_at_all():
    m = program(f"LOADI R1, 4\nSTORE R1, [{MAP_AT:#x}]\nLOADI R1, {INSTALLED}\nSTORE R1, [{MAP_DATA:#x}]\nLOADI R5, 9\n"
                f"CMP R5, 9\nPUSH R5\nSTORE R5, [0x4000]\nHALT")
    m.run(8)                                                   # up to the refused STORE
    before = (m.state(), mapper(m), m.read_physical(0, RAM_WORDS))
    faulted(m, 0x4000)
    s = m.state()
    for key in ("r", "sp", "flags", "pc"):
        assert s[key] == before[0][key], key
    assert mapper(m) == before[1] and m.read_physical(0, RAM_WORDS) == before[2]


def test_clear_stops_exactly_at_the_edges_of_its_frame():
    m = program(f"""
        LOADI R1, 0
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, {INSTALLED}
        STORE R1, [{BANK_COUNT:#x}]
        LOADI R2, 0x7777
        LOADI R1, 299
        STORE R1, [{WINDOW:#x}]
        STORE R2, [0x2FFE]                  ; last word of 299
        LOADI R1, 300
        STORE R1, [{WINDOW:#x}]
        STORE R2, [0x2000]
        STORE R2, [0x2FFE]
        LOADI R1, 301
        STORE R1, [{WINDOW:#x}]
        STORE R2, [0x2000]                  ; first word of 301
        LOADI R1, 300
        STORE R1, [{CLEAR:#x}]
        LOADI R1, {INSTALLED - 1}
        STORE R1, [{WINDOW:#x}]
        STORE R2, [0x2FFE]                  ; the very last word of the RAM
        STORE R1, [{CLEAR:#x}]
        HALT
""")
    halted(m)
    assert frame_words(m, 299)[-1] == 0x7777 and frame_words(m, 300) == [0] * 2048 and frame_words(m, 301, 1) == [0x7777]
    assert frame_words(m, INSTALLED - 1) == [0] * 2048


# ---------------------------------------------------------------- CLEAR, the cache and code

def test_clear_drops_the_cache_lines_of_its_frame_so_no_old_word_is_seen():
    """The cache of this model only decides timing; the words are always the RAM's. Still, after a CLEAR a line of that
    frame would hold the old words in a real cache, so CLEAR drops those lines (dirty ones unwritten) and the next access
    is a miss that fetches the zeros. Lines of other frames stay."""
    m = program(f"""
        LOADI R1, 300
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, 0x1234
        STORE R1, [0x2000]                  ; miss: the line of frame 300 is now in the cache, dirty
        LOAD  R2, [0x2000]                  ; hit
        STORE R1, [0x4100]                  ; miss: a line of frame 4
        LOADI R1, 300
        STORE R1, [{CLEAR:#x}]
        LOAD  R3, [0x2000]                  ; miss: the line was dropped; the RAM holds 0
        LOAD  R4, [0x4100]                  ; hit: frame 4 was not cleared
        HALT
""")
    s = halted(m)
    assert s["r"][2:5] == [0x1234, 0, 0x1234]
    assert (s["cache_misses"], s["cache_hits"], s["cache_write_backs"]) == (3, 2, 0)
    [line] = [l for l in m.cache_lines() if l["valid"] and l["address"] >> 12 == 300]
    assert not line["dirty"]                                 # fetched again after the CLEAR, not the old dirty line


CODE_FRAME = f"""
        CALL  0x4000                        ; the code in frame 4 sets R7
        MOV   R6, R7
        LOADI R7, 0
        LOADI R1, 0x5A5A
        STORE R1, [0x4100]                  ; a data word in the same frame
        LOADI R1, 4
        STORE R1, [{CLEAR:#x}]
        CALL  0x4000                        ; the same code again, after the CLEAR
        LOAD  R5, [0x4100]
        HALT
.org 0x4000
        LOADI R7, 0x4242
        RET
"""


def test_clear_keeps_code_that_was_loaded_and_it_still_runs():
    """Words loaded as code are read-only to every store (exception 10), so CLEAR, a store that writes RAM, keeps them:
    otherwise a mistaken CLEAR 0 or 1 would erase the kernel. Everything else in the frame is cleared."""
    m = program(CODE_FRAME)
    s = halted(m)
    assert s["r"][6] == s["r"][7] == 0x4242 and s["r"][5] == 0 and m.read(0x4000, 4) != [0] * 4


def test_code_a_kernel_wrote_into_a_frame_is_gone_after_clear_and_does_not_run():
    """A program's code that the kernel copied in (CODE_BASE-CODE_END, not marks of loaded code) is ordinary RAM: CLEAR
    empties it, and jumping there again runs zeros (NOP) until the fetch leaves the code range: exception 10, R1 unset."""
    loadi, ret = isa.encode(0x09, rd=1), isa.encode(0x2B)
    m = program(f"""
        LOADI R1, 40
        STORE R1, [{BANK_BASE:#x}]
        LOADI R1, {loadi}
        STORE R1, [0x2000]
        LOADI R1, 0x1111
        STORE R1, [0x2002]
        LOADI R1, {ret}
        STORE R1, [0x2004]
        LOADI R1, 0x5000
        STORE R1, [0xF874]
        LOADI R1, 0x5006
        STORE R1, [0xF876]
        LOADI R1, 5
        STORE R1, [{MAP_AT:#x}]
        LOADI R1, 40
        STORE R1, [{MAP_DATA:#x}]
        CALL  0x5000
        MOV   R2, R1                        ; 0x1111: it ran
        LOADI R1, 0
        LOADI R3, 40
        STORE R3, [{CLEAR:#x}]
        CALL  0x5000
        HALT
""")
    s = faulted(m, 0x5006)
    assert s["r"][2] == 0x1111 and s["r"][1] == 0 and frame_words(m, 40, 3) == [0, 0, 0]


# ---------------------------------------------------------------- the stack without RAM under it

def stack_gone(body, handler=False):
    """Kernel code maps the stack's frame (14) to a frame that is not installed, then does `body`."""
    vector = "LOADI R1, HANDLER\n        STORE R1, [20]\n" if handler else ""
    return program(f"""
        {vector}LOADI R1, 0x7777
        PUSH  R1                            ; two words on the stack while it is still RAM (IRET takes two)
        PUSH  R1
        LOADI R1, 14
        STORE R1, [{MAP_AT:#x}]
        LOADI R1, {INSTALLED}
        STORE R1, [{MAP_DATA:#x}]
        LOADI R1, 0x1234
        {body}
        HALT
HANDLER: HALT
""")


def test_the_stack_in_a_frame_that_is_not_installed_stops_the_cpu_cleanly():
    """PUSH, POP, CALL, RET, IRET and a LOAD or STORE of the stack are refused (exception 10, at the word they would
    reach). The trap cannot be entered either, since it must push onto that same stack: with a handler the CPU stops
    with a double fault at once, instead of trapping again and again; without one it stops on exception 10 as always.
    INT 3 has no handler here, so it stops on 3. Nothing was written anywhere: registers, SP and every frame of RAM
    are as before."""
    for body, address in (("PUSH R1", 0xEFFA), ("POP R2", 0xEFFC), ("CALL 0x0100", 0xEFFA), ("RET", 0xEFFC),
                          ("IRET", 0xEFFC), ("INT 3", None), ("LOAD R2, [0xEFFC]", 0xEFFC), ("STORE R1, [0xEFF0]", 0xEFF0)):
        for handler in (False, True):
            m = stack_gone(body, handler)
            m.run(10 if handler else 8)                         # up to the instruction that is refused
            before = (m.state(), m.read_physical(0, RAM_WORDS))
            both(m)
            s = m.state()
            vector = 3 if body == "INT 3" else 10
            expected = isa.DOUBLE_FAULT if handler and vector == 10 else vector
            assert s["status"] == "fault" and s["fault"] == expected, (body, handler, s["fault_name"])
            assert s["fault_address"] == (before[0]["pc"] if address is None else address), (body, hex(s["fault_address"]))
            assert s["pc"] == before[0]["pc"] and s["sp"] == before[0]["sp"] == 0xEFFC, (body, hex(s["pc"]), hex(s["sp"]))
            assert s["r"] == before[0]["r"] and m.read_physical(0, RAM_WORDS) == before[1], body
            assert m.read_physical(14 << 12 | 0xFFC, 2) == [0x7777] * 2, body     # the old stack frame keeps its words
