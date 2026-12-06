"""Devices, interrupts and the program window, written from the tables in docs/COMPUTER.md."""

import itertools
import random

import pytest
from test_engine import machine

from v16 import isa
from v16.hardware import Hardware, evaluate

FRAME, MS, SECOND = 40_000, 2_400, 2_400_000
FIXED = list(range(0xF800, 0xF8E0, 2))
WAIT = "LOADI R7, {n}\nW{l}: DEC R7\nJNZ W{l}\n"


def finish(source, *keys, hardware=True):
    """Run a program with some keys waiting, in both models."""
    m = machine(source)
    for k in keys:
        m.press(k)
    if hardware:
        agreed, difference = Hardware().lockstep(m, 300_000)
        assert difference == ""
    else:
        m.run()
    assert m.state()["status"] == "halted", m.state()["fault_name"]
    return m


def registers(m):
    return m.state()["r"]


# ---------------------------------------------------------------- address decoding

def expected_device(address):
    """The address map, as ranges. The gates use bits."""
    if address < 0xF000:
        return "RAM"
    if address < 0xF800:
        return 0
    if address >= 0xFC00:
        return 1
    return 2 + (address - 0xF800) // 16 if address < 0xF900 else None     # blocks 14 and 15, MEMORY and FRAMES, end at F8FF


def test_address_decoder_for_every_address():
    for read, write, fetching in itertools.product((0, 1), repeat=3):
        rows = [(a, read, write, fetching) for a in range(0x10000)]
        for a, (select, ram, io, reg) in enumerate(evaluate("address", rows)):
            want = expected_device(a) if (read or write) and not fetching else "nothing"
            assert (ram, io) == (want == "RAM", want not in ("RAM", "nothing")), hex(a)
            assert select == (1 << want if isinstance(want, int) else 0), hex(a)
            assert reg == (a >> 1 & 7)


def test_interrupt_unit_for_every_input():
    cases = list(itertools.product(range(16), range(16), (0, 1), (0, 1), range(16), (0, 1), (0, 1)))
    for (ask, enable, busy, fetch, v, trap, bad), out in zip(cases, evaluate("interrupt", cases)):
        take = int(bool(ask & enable) and not busy and fetch)
        assert out[0] == take
        assert out[2:] == (trap | take, bad | take)
        if not take:
            assert out[1] == v
        elif v == 0:                        # the exception logic is silent in FETCH
            assert out[1] == (14 if ask & enable & 8 else 13)       # the front panel goes first


def test_sequencer_starts_a_trap_from_fetch():
    """The existing sequencer, given what the interrupt unit sends it."""
    from test_hardware import LINES, STATES, one_hot, table
    for op in LINES:
        for handler, no_room in itertools.product((0, 0x400), (0, 1)):
            [got] = table("sequencer", [(one_hot(LINES.index(op)), one_hot(STATES.index("FETCH")), 0, handler, 0, 1, no_room, 1, 0, 0)])
            good = handler != 0 and not no_room
            assert STATES[got["NS"]] == ("TRAP1" if good else "FAULT")
            assert got["EnterTrap"] == got["SPWrite"] == good and got["StopCPU"] == (not good)
            assert got["NPCWrite"] and not (got["IRWrite"] or got["PCWrite"] or got["RegWrite"] or got["EXTWrite"])


def test_unused_addresses_read_zero_and_keep_nothing():
    """F8E0-F8FF became the memory mapper's blocks (docs/MEMORY_BANKS.md); from F900 nothing answers, nor F8F4-F8FE."""
    m = finish("LOADI R1, 77\nSTORE R1, [0xF900]\nLOAD R2, [0xF900]\nSTORE R1, [0xFBFE]\nLOAD R3, [0xFBFE]\n"
               "STORE R1, [0xF806]\nLOAD R4, [0xF806]\nSTORE R1, [0xF8F4]\nLOAD R5, [0xF8F4]\nHALT")
    assert registers(m)[2:6] == [0, 0, 0, 0] and m.read(0xF800, 0x200) == [0] * 0x200


def test_device_access_takes_two_cycles_and_leaves_the_cache_alone():
    m = machine("LOADI R1, 5\nSTORE R1, [0xF000]\nLOAD R2, [0xF000]\nLOAD R3, [0xF870]\nHALT")
    m.run()
    s = m.state()
    assert [t["cycles"] for t in reversed(m.recent(5))] == [5, 6, 7, 7, 3]
    assert (s["cache_hits"], s["cache_misses"], s["mem_reads"], s["mem_writes"]) == (0, 0, 2, 1)
    assert registers(m)[2:4] == [5, 0x5616]


def test_odd_device_address_is_invalid():
    m = machine("LOAD R1, [0xF801]")
    m.run()
    assert m.state()["fault"] == 10


def test_random_device_traffic_in_lockstep():
    """Random loads and stores all over the device page, with keys arriving."""
    rng = random.Random(5)
    for _ in range(40):
        code = []
        for r in range(8):
            code += [isa.encode(0x09, rd=r), rng.randrange(0x10000)]
        for _ in range(300):
            address = rng.choice(FIXED * 8 + [0xF000 + 2 * rng.randrange(0x800)])
            if address in (0xF860, 0xF874, 0xF876, 0xF8B4):       # interrupts and the window have their own tests
                continue
            code += [isa.encode(rng.choice((0x0A, 0x0B)), rd=rng.randrange(8)), address]
        m = machine(f".org 0x100\n.word {', '.join(map(str, code))}\nHALT")
        m.set_time(rng.randrange(86400))
        hw = Hardware()
        while m.state()["status"] == "ready":
            for _ in range(rng.randrange(4)):
                (m.press if rng.random() < 0.7 else m.release)(rng.choice([1, 2, 3, 4, 5, 13, 65]))
            assert hw.lockstep(m, rng.randrange(1, 40))[1] == ""
        assert m.state()["status"] == "halted"


# ---------------------------------------------------------------- display

def test_picture_and_text_are_memory():
    m = finish("""
        LOADI R1, 0xF000
        LOADI R2, 0
P:      STORE R2, [R1]
        ADD   R1, 2
        INC   R2
        CMP   R1, 0xF800
        JC    P
        LOADI R1, 0xFC00
T:      STORE R2, [R1]
        ADD   R1, 2
        INC   R2
        CMP   R1, 0
        JNZ   T
        LOADI R3, 2
        STORE R3, [0xF810]
        LOADI R3, 0x8021
        STORE R3, [0xF812]
        LOAD  R4, [0xF810]
        LOAD  R5, [0xF812]
        HALT""")
    assert m.read(0xF000, 1024) == list(range(1024)) and m.read(0xFC00, 512) == list(range(1024, 1536))
    assert registers(m)[4:6] == [2, 0x8021] and (m.devices()["mode"], m.devices()["cursor"]) == (2, 0x8021)


# ---------------------------------------------------------------- keyboard

def test_keys_are_read_once_in_order():
    m = finish("LOAD R1, [0xF800]\nLOAD R2, [0xF802]\nLOAD R3, [0xF802]\nLOAD R4, [0xF800]\nLOAD R5, [0xF802]\nLOAD R6, [0xF806]\nHALT", 3, 65)
    assert registers(m)[1:7] == [1, 3, 65, 0, 0, 0b00100]


def test_reading_status_does_not_take_the_key():
    m = finish("LOAD R1, [0xF800]\nLOAD R1, [0xF800]\nLOAD R2, [0xF802]\nHALT", 9)
    assert registers(m)[1:3] == [1, 9]


def test_keyboard_holds_sixteen_presses():
    m = machine("HALT")
    for k in range(20):
        m.press(65 + k)
    m.step()
    assert m.devices()["keys"] == list(range(65, 81))


def test_held_keys_follow_press_and_release():
    m = machine("L: LOAD R1, [0xF806]\nJMP L")
    seen = []
    for action, code in ((m.press, 1), (m.press, 5), (m.release, 1), (m.press, 65), (m.release, 5)):
        action(code)
        m.run(2)
        seen.append(registers(m)[1])
    assert seen == [1, 0b10001, 0b10000, 0b10000, 0]


# ---------------------------------------------------------------- time

def test_frame_and_milliseconds_follow_the_cycle_count():
    m = machine("L: LOAD R1, [0xF804]\nLOAD R2, [0xF820]\nJMP L")
    for _ in range(40):
        m.run(1234)
        while m.recent(1)[0]["pc"] != 0x104:
            m.step()
        t = m.recent(1)[0]
        start = m.state()["cycles"] - t["cycles"]
        assert registers(m)[2] == start // MS
        assert registers(m)[1] == (start - m.recent(2)[1]["cycles"]) // FRAME


def test_clock_tells_the_time():
    m = machine("L: LOAD R1, [0xF826]\nLOAD R2, [0xF828]\nLOAD R3, [0xF82A]\nJMP L")
    m.run_cycles(5 * SECOND + 1000)
    assert registers(m)[1:4] == [0, 0, 5]
    m.set_time(23 * 3600 + 59 * 60 + 58)
    m.run(8)
    assert registers(m)[1:4] == [23, 59, 58]
    m.run_cycles(3 * SECOND)
    assert registers(m)[1:4] == [0, 0, 1]


def test_timer_goes_off_every_period():
    m = machine("LOADI R1, 10\nSTORE R1, [0xF822]\nL: LOAD R2, [0xF824]\nCMP R2, 0\nJZ L\nSTORE R2, [0xF824]\nLOAD R3, [0xF820]\nINC R4\nJMP L")
    times = []
    for _ in range(5):
        before = registers(m)[4]
        while registers(m)[4] == before:
            m.step()
        times.append(registers(m)[3])
    assert times == [10, 20, 30, 40, 50]


def test_timer_can_be_stopped():
    m = finish("LOADI R1, 1\nSTORE R1, [0xF822]\nLOADI R1, 0\nSTORE R1, [0xF822]\n" + WAIT.format(n=2000, l=1) + "LOAD R2, [0xF824]\nHALT")
    assert registers(m)[2] == 0


# ---------------------------------------------------------------- sound

def test_note_plays_for_its_length():
    m = machine("LOADI R1, 440\nSTORE R1, [0xF830]\nLOADI R2, 25\nSTORE R2, [0xF832]\nL: LOAD R3, [0xF834]\nCMP R3, 0\nJNZ L\nLOAD R4, [0xF820]\nHALT")
    m.run(6)
    assert registers(m)[3] == 1 and m.devices()["tone"] == 440
    m.run()
    assert registers(m)[4] == 25


def test_sound_can_be_stopped():
    m = finish("LOADI R2, 500\nSTORE R2, [0xF832]\nLOADI R2, 0\nSTORE R2, [0xF832]\nLOAD R3, [0xF834]\nLOAD R4, [0xF862]\nHALT")
    assert registers(m)[3:5] == [0, 0]


# ---------------------------------------------------------------- storage and random numbers

def test_disk_moves_one_word_at_a_time():
    m = machine("""
        LOADI R1, 3
        STORE R1, [0xF840]
        LOAD  R2, [0xF844]
        LOAD  R3, [0xF844]
        LOADI R4, 255
        STORE R4, [0xF842]
        STORE R4, [0xF844]
        LOAD  R5, [0xF840]
        LOAD  R6, [0xF842]
        HALT""")
    m.write_disk([111, 222], 3 * 256)
    agreed, difference = Hardware().lockstep(m)
    assert difference == "" and registers(m)[2:7] == [111, 222, 255, 4, 0]
    assert m.read_disk(3 * 256 + 255, 1) == [255]
    m.reset()
    assert m.read_disk(3 * 256 + 255, 1) == [255]          # a reset does not erase a disk


def test_step_back_undoes_disk_writes():
    m = machine("LOADI R1, 7\nSTORE R1, [0xF844]\nSTORE R1, [0xF844]\nHALT")
    m.write_disk([1, 2, 3])
    m.run()
    assert m.read_disk(0, 3) == [7, 7, 3]
    m.step_back()
    m.step_back()
    assert m.read_disk(0, 3) == [7, 2, 3]
    m.step_back()
    assert m.read_disk(0, 3) == [1, 2, 3] and m.devices()["disk"] == 0


def test_a_different_disk_word_is_noticed():
    """A stuck address line sends the write to another block."""
    from test_hardware import output_node, part
    m, hw = machine("LOADI R1, 7\nSTORE R1, [0xF844]\nHALT"), Hardware()
    hw.set_faults([(part("address"), output_node("address", "CS", 6), 0)])
    assert hw.lockstep(m) == (1, "Disk position: hardware 0000, engine 0001")


def test_random_numbers_are_the_documented_sequence():
    def shift(x):
        return x >> 1 ^ (0xB400 if x & 1 else 0)
    want, x = [], 0x1234
    for _ in range(5):
        want.append(x)
        for _ in range(16):
            x = shift(x)
    m = finish("LOADI R7, 0x1234\nSTORE R7, [0xF850]\n" + "".join(f"LOAD R{r}, [0xF850]\n" for r in range(5)) + "HALT")
    assert registers(m)[:5] == want
    seen, x = set(), 1
    while x not in seen:
        seen.add(x)
        x = shift(x)
    assert len(seen) == 65535                              # every number except 0, and 16 shifts skip none


def test_seed_zero_gives_the_seed_used_after_reset():
    m = finish("LOAD R1, [0xF850]\nLOADI R2, 0\nSTORE R2, [0xF850]\nLOAD R3, [0xF850]\nHALT")
    assert registers(m)[1] == registers(m)[3] == 0xACE1


# ---------------------------------------------------------------- interrupts

KEY_PROGRAM = """
        .vector 13, ON_KEY
        LOADI R1, 1
        STORE R1, [0xF860]
        LOADI R6, 0
L:      INC   R6
        CMP   R6, 200
        JNZ   L
        HALT
ON_KEY: PUSH  R0
        LOAD  R0, [0xF802]
        ADD   R5, R5, R0
        INC   R4
        STORE R0, [0xF864]
        POP   R0
        IRET
"""


def test_keyboard_interrupt_leaves_the_program_unharmed():
    for at in range(1, 60):                                # arrive before every instruction of several turns
        m, hw = machine(KEY_PROGRAM), Hardware()
        assert hw.lockstep(m, at)[1] == ""
        m.press(40)
        m.press(2)
        assert hw.lockstep(m)[1] == ""
        s = m.state()
        assert (s["status"], s["r"][4], s["r"][5], s["r"][6], s["sp"]) == ("halted", 2, 42, 200, 0xF000)


def test_interrupt_entry_cost_and_stack():
    m = machine(KEY_PROGRAM, cache=(0, 2, 8))
    m.run(5)
    s = m.state()
    m.press(1)
    m.step()
    t = m.recent(1)[0]
    assert t["text"] == "device interrupt" and t["cycles"] == 1 + 3 * 10
    assert m.read(m.state()["sp"], 2) == [s["pc"], s["flags"]]
    assert m.state()["instructions"] == 6 and m.devices()["busy"] == 1


def test_no_second_interrupt_until_done():
    m = machine(".vector 13, H\nLOADI R1, 1\nSTORE R1, [0xF860]\nL: JMP L\nH: INC R2\nJMP H")
    m.press(1)
    m.run(500)
    assert registers(m)[2] > 100 and m.state()["sp"] == 0xEFFC


def test_devices_are_silent_until_enabled():
    m = machine("L: LOAD R1, [0xF862]\nINC R2\nJMP L")
    m.press(5)
    m.run(50)
    assert registers(m)[1] == 1 and m.state()["sp"] == 0xF000


@pytest.mark.parametrize("bit,setup", [(2, "LOADI R1, 1\nSTORE R1, [0xF822]"), (4, "LOADI R1, 1\nSTORE R1, [0xF832]")])
def test_timer_and_sound_interrupts(bit, setup):
    clear = "STORE R0, [0xF824]" if bit == 2 else "LOADI R0, 0\nSTORE R0, [0xF832]"
    m = finish(f".vector 13, H\n{setup}\nLOADI R1, {bit}\nSTORE R1, [0xF860]\nL: CMP R4, 1\nJNZ L\nHALT\n"
               f"H: LOAD R3, [0xF862]\nINC R4\n{clear}\nSTORE R0, [0xF864]\nIRET")
    assert registers(m)[3] == bit
    assert MS <= m.state()["cycles"] < MS + 400


def test_interrupt_without_a_handler_stops_the_processor():
    m = machine("LOADI R1, 1\nSTORE R1, [0xF860]\nL: JMP L")
    m.press(1)
    agreed, difference = Hardware().lockstep(m, 50)
    s = m.state()
    assert difference == "" and (s["status"], s["fault"], s["fault_name"], s["pc"]) == ("fault", 13, "Device interrupt", 0x108)


def test_random_interrupts_in_random_programs():
    """Interrupts between arbitrary instructions, with every exception also possible."""
    from test_hardware import random_program, raw_machine
    rng, taken = random.Random(13), 0
    for _ in range(150):
        code = random_program(rng)
        handler = 0x100 + 2 * len(code)
        code += [isa.encode(0x03)]
        device = handler + 2                               # take the key, then end the interrupt
        code += [isa.encode(0x28, rd=0), isa.encode(0x0A), 0xF802, isa.encode(0x0B), 0xF864, isa.encode(0x29, rd=0), isa.encode(0x03)]
        start = [isa.encode(0x09, rd=1), 1, isa.encode(0x0B, rd=1), 0xF860]
        m = raw_machine(start + code[4:], [(v, handler) for v in range(13)] + [(13, device)])
        hw = Hardware()
        for _ in range(60):
            if rng.random() < 0.4:
                m.press(rng.randrange(1, 100))
            assert hw.lockstep(m, 5)[1] == ""
        taken += sum(t["text"] == "device interrupt" for t in m.recent(300))
    assert taken > 500


# ---------------------------------------------------------------- program window

LOADER = """
        LOADI R1, 0x4000
        STORE R1, [0xF874]
        LOADI R2, 0x{first:04X}
        STORE R2, [0x4000]
        LOADI R2, 0x{second:04X}
        STORE R2, [0x4002]
        LOADI R1, {end}
        STORE R1, [0xF876]
        CALL  0x4000
        HALT
"""
INC5, RET = isa.encode(0x14, rd=5), isa.encode(0x2B)


def test_a_program_can_load_another_and_call_it():
    m = finish(LOADER.format(first=INC5, second=RET, end=0x4004))
    assert registers(m)[5] == 1


@pytest.mark.parametrize("end,fault_pc", [(0x4000, 0x4000), (0x4002, 0x4002)])
def test_code_outside_the_window_does_not_run(end, fault_pc):
    m = machine(LOADER.format(first=INC5, second=RET, end=end))
    assert Hardware().lockstep(m)[1] == ""
    assert (m.state()["fault"], m.state()["pc"]) == (10, fault_pc)


def test_the_window_protects_the_program():
    for address, allowed in ((0x3FFE, True), (0x4000, False), (0x4004, False), (0x4006, True)):
        m = machine(f"LOADI R1, 0x4000\nSTORE R1, [0xF874]\nLOADI R1, 0x4006\nSTORE R1, [0xF876]\nSTORE R1, [{address}]\nHALT")
        assert Hardware().lockstep(m)[1] == ""
        assert (m.state()["status"] == "halted") == allowed


# ---------------------------------------------------------------- step back and replay

BUSY = """
        .vector 13, H
        LOADI R1, 3
        STORE R1, [0xF860]
        LOADI R1, 1
        STORE R1, [0xF822]
        LOADI R6, 0xF000
L:      LOAD  R2, [0xF850]
        STORE R2, [R6]
        STORE R2, [0xF844]
        LOAD  R3, [0xF806]
        ADD   R6, R6, 2
        AND   R6, R6, 0xF7FE
        JMP   L
H:      PUSH  R0
        LOAD  R0, [0xF802]
        ADD   R5, R5, R0
        STORE R0, [0xF824]
        STORE R0, [0xF864]
        POP   R0
        IRET
"""


def everything(m):
    return m.state(), m.devices(), m.read(0, 0x8000), m.read_disk()


def test_step_back_restores_devices_exactly_and_forward_repeats_the_keys():
    rng, m = random.Random(3), machine(BUSY)
    saved = []
    for _ in range(60):
        (m.press if rng.random() < 0.6 else m.release)(rng.choice([1, 2, 3, 70]))
        m.run(rng.randrange(1, 60))
        saved.append(everything(m))
    end = everything(m)
    # Back to an earlier moment, then forward without touching a key
    for _ in range(end[0]["instructions"] - saved[20][0]["instructions"]):
        assert m.step_back()
    forget = lambda e: ({k: v for k, v in e[0].items() if k != "history"}, *e[1:])
    assert forget(everything(m))[2:] == forget(saved[20])[2:] and m.state()["cycles"] == saved[20][0]["cycles"]
    m.run(end[0]["instructions"] - m.state()["instructions"])
    assert forget(everything(m)) == forget(end)


def test_a_recorded_session_repeats_on_another_machine():
    rng, first = random.Random(4), machine(BUSY)
    first.set_time(1000)
    for _ in range(40):
        first.press(rng.choice([1, 2, 3, 4, 5, 90]))
        first.run(rng.randrange(400))
    second = machine(BUSY)
    second.inputs = first.inputs
    second.run(first.state()["instructions"])
    assert everything(second) == everything(first) and len(first.inputs) == 41


def test_a_key_pressed_in_the_past_starts_a_new_future():
    m = machine("L: LOAD R1, [0xF802]\nADD R2, R2, R1\nJMP L")
    m.run(30)
    m.press(50)
    m.run(30)
    assert registers(m)[2] == 50
    for _ in range(45):
        m.step_back()
    m.press(7)
    m.press(8)
    m.run(60)
    assert registers(m)[2] == 15 and [i[2] for i in m.inputs] == [7, 8]


def test_hardware_replays_instructions_that_used_devices():
    m = machine(BUSY)
    for k in range(30):
        m.press(k + 1)
        m.run(37)
    steps = Hardware().replay(m, 900)
    assert len(steps) == 900 and all(s["difference"] == "" for s in steps)
    outcomes = {c["outcome"] for s in steps for c in s["cycles"]}
    assert 3 in outcomes                                   # device accesses appear as such


def test_wrong_device_selected_is_detected():
    """A stuck line in the address decoder: the keyboard never answers."""
    from test_hardware import output_node, part
    m, hw = machine("LOAD R1, [0xF802]\nHALT"), Hardware()
    m.press(9)
    hw.set_faults([(part("address"), output_node("address", "CS", 2), 0)])
    assert hw.lockstep(m) == (0, "R1: hardware 0000, engine 0009")


# ---------------------------------------------------------------- watching

def test_bus_use_is_counted_for_each_device():
    m = machine("LOADI R1, 9\nSTORE R1, [0xF004]\nSTORE R1, [0xF006]\nLOAD R2, [0xF804]\nSTORE R1, [0x3000]\nLOAD R3, [0xF900]\nHALT")
    m.run()
    bus = m.bus(clear=True)
    assert {name: (u["reads"], u["writes"]) for name, u in bus.items() if u["reads"] + u["writes"]} \
        == {"PICTURE": (0, 2), "KEYBOARD": (1, 0), "RAM": (0, 1)}
    assert bus["PICTURE"] == {"reads": 0, "writes": 2, "address": 0xF006, "value": 9, "pc": 0x108, "wrote": True}
    assert not any(u["reads"] + u["writes"] for u in m.bus().values())


def test_run_stops_after_a_watched_device_is_used():
    m = machine("L: LOAD R1, [0xF804]\nINC R2\nCMP R2, 50\nJNZ L\nSTORE R2, [0xF000]\nJMP L")
    m.watch("PICTURE")
    assert m.run(10_000) == "device" and registers(m)[2] == 50 and m.recent(1)[0]["pc"] == 0x10E
    assert m.run_cycles(60 * SECOND) == "device"
    m.watch()
    assert m.run(1000) == "limit"
