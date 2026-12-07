"""V16 Racing (docs/RACING.md): the physics, the rules and the other drivers are machine code of the V16, and the laptop
only reads what the program published through the SCENE device. These tests drive the program as a player would, with
keys, and read the published state. Where a situation is hard to reach by driving (a car on top of another, a skipped
checkpoint), the test moves a car by writing its words in the V16's memory, as a debugger would."""

import struct

import pytest
from racing import (BRAKING, CARS, CIRCUIT, FINISHED, GRASS, OUT, PATH, RESULT, RUSH, STEP, TRIAL, WRONG, Race, disk,
                    signed, spec_words)
from test_engine import machine

from v16 import system
from v16.engine import Machine
from v16.hardware import Hardware

X, Y, H, U, V, R, GEAR, BRAKE, HURT, LAP, AT, OFF, ALONG, VX, VY, NEXT, DONE = 0, 1, 8, 6, 9, 10, 23, 21, 31, 35, 2, 5, 4, 14, 15, 40, 3
CAR = 50                                                   # words of a car in the V16's memory
SAY_LATE = 7


def poke(r: Race, i: int, **words) -> None:
    """Change words of car i in the memory of the V16."""
    base = r.symbols["G_CARS"] + 4 * CAR * i // 2
    for name, value in words.items():
        r.machine._write(base + 2 * globals()[name], [value & 0xFFFF], False)


def peek(r: Race, i: int, name: str) -> int:
    return signed(r.machine.read(r.symbols["G_CARS"] + 2 * (CAR * i + globals()[name]))[0])


def place(r: Race, i: int, at: int, off: int = 0, turn: int = 0) -> None:
    """Car i stands still at point `at`, `off` left of the centre, turned by `turn` (65536 a full turn)."""
    x, y, _, h, *_ = r.points[at]
    import math
    a = h * math.tau / 65536
    poke(r, i, X=x - round(off * math.sin(a)), Y=y + round(off * math.cos(a)), H=h + turn, AT=at, ALONG=0, OFF=off, U=0, V=0, R=0, VX=0, VY=0)


def overlap(a: dict, b: dict) -> bool:
    """Do the boxes of two cars, 74 by 31 sixteenths of a metre around their centres, overlap by more than 3 sixteenths?
    Exactly, along the four axes of the two boxes (as apart() in test_collisions.py): two cars that touch at an angle
    are not inside each other."""
    import math
    best = -1e9
    for c in (a, b):
        h = c["h"] * math.tau / 65536
        for ax, ay in ((math.cos(h), math.sin(h)), (-math.sin(h), math.cos(h))):
            def reach(q):
                g = q["h"] * math.tau / 65536
                return 37 * abs(math.cos(g) * ax + math.sin(g) * ay) + 15.5 * abs(-math.sin(g) * ax + math.cos(g) * ay)
            best = max(best, abs((b["x"] - a["x"]) * ax + (b["y"] - a["y"]) * ay) - reach(a) - reach(b))
    return best < -3


# ---------------------------------------------------------------- the device

def test_scene_device_swaps_pages_and_marks_its_table():
    """The registers as docs/COMPUTER.md describes them, executed by the engine and by the gate-level hardware together."""
    m = machine("""
        LOADI R1, 1
        STORE R1, [0xF8D0]          ; a race
        LOADI R1, 0
        STORE R1, [0xF8D8]          ; the table changes
        LOADI R1, 300
        STORE R1, [0xF8D2]
        LOADI R1, 0x1234
        STORE R1, [0xF8D4]
        LOADI R1, 0x5678
        STORE R1, [0xF8D4]          ; words 300 and 301
        LOADI R1, 1
        STORE R1, [0xF8D8]
        LOADI R1, 0
        STORE R1, [0xF8D2]
        LOADI R1, 77
        STORE R1, [0xF8D4]          ; word 0 of the hidden page
        LOADI R1, 4095
        STORE R1, [0xF8D2]
        LOADI R1, 9
        STORE R1, [0xF8D4]          ; the last word, then 0 again
        LOAD R2, [0xF8D2]
        LOADI R1, 0
        STORE R1, [0xF8D2]
        LOAD R3, [0xF8D4]           ; the hidden page, read back
        STORE R1, [0xF8D6]          ; shown
        LOAD R4, [0xF8D6]
        LOAD R5, [0xF8D0]
        LOAD R6, [0xF8D8]
        HALT""")
    agreed, difference = Hardware().lockstep(m, 10_000)
    assert difference == "" and m.state()["status"] == "halted"
    r = m.state()["r"]
    assert r[2:7] == [0, 77, 1, 1, 1]
    d = m.devices()
    assert d["scene_shown"] == 1 and d["scene_time"] > 0 and d["scene_kind"] == 1
    shown = struct.unpack("<4096H", m.scene(0, 4096))
    assert shown[0] == 77 and shown[300:302] == (0x1234, 0x5678) and shown[4095] == 9


def test_the_monitor_clears_the_scene_for_every_program_it_starts():
    r = Race(start=False)
    assert r.machine.devices()["scene_kind"] == 1
    r.open("/PROGRAMS/UTILITIES/CALC.APP")
    assert r.machine.devices()["scene_kind"] == 0           # another program has the display
    r.focus(r.processes["list"][0]["number"])
    assert r.machine.devices()["scene_kind"] == 1           # and it is given back with the program


# ---------------------------------------------------------------- the cars

def test_the_table_of_the_cars_follows_from_their_measures():
    r = Race(start=False)
    table = r.words(3552, 4 * 28)
    assert [table[28 * i: 28 * i + 28] for i in range(4)] == [spec_words(c) for c in CARS]
    names = bytes(w & 255 for w in r.words(3488, 64)).split(b"\0")
    assert [n.decode() for n in names if n] == [c[0] for c in CARS]


def zero_to_100(model: int, track: int = 0, weather: int = 0) -> float:
    r = Race(model=model, mode=TRIAL, track=track, weather=weather)
    n = 0
    while r.car()["kmh"] < 100 and n < 600:
        r.drive(9)
        r.step()
        n += 1
    return n / 30


def stopping(model: int, weather: int = 0) -> float:
    """Metres from 100 km/h to standing, with the assists, on the start straight of Harbour."""
    import math
    r = Race(model=model, mode=TRIAL, weather=weather)
    while r.car()["kmh"] < 104:
        r.drive(9)
        r.step()
    while r.car()["kmh"] > 100:
        r.drive(9, pedal="s")
        r.step()
    a, n = r.car(), 0
    while r.car()["u"] > 0 and n < 300:
        r.drive(9, pedal="s")
        r.step()
        n += 1
    b = r.car()
    return math.hypot(b["x"] - a["x"], b["y"] - a["y"]) / 16


def test_acceleration_follows_power_weight_and_grip():
    times = [zero_to_100(m) for m in range(4)]
    assert all(2.5 < t < 6.5 for t in times), times
    rallye, brute = times[2], times[1]
    assert rallye == min(times) and brute == max(times)     # four-wheel drive and light; heavy with the rear wheels only


def test_braking_from_100_takes_a_tyre_length_of_road():
    dry = [stopping(m) for m in (0, 3)]
    assert all(27 < d < 42 for d in dry), dry               # 1.2 to 1.45 g
    wet = stopping(0, weather=1)
    assert wet > dry[0] * 1.15, (wet, dry)


def test_steering_turns_less_at_speed_and_both_ways():
    r = Race(mode=TRIAL)
    r.hold("w", "a")
    r.step(8)
    slow = r.car()["steer"]
    r.hold("w")
    turned = {}
    while r.car()["kmh"] < 140:
        r.drive(9)
        r.step()
    for side in "ad":
        h = r.car()["h"]
        r.hold("w", side)
        r.step(6)
        turned[side] = signed((r.car()["h"] - h) & 0xFFFF)
        r.hold("w", "d" if side == "a" else "a")
        r.step(6)
    r.hold("w", "a")
    r.step(3)
    fast = r.car()["steer"]
    assert slow > 400 and 0 < fast < slow / 1.8, (slow, fast)      # 512 at a walk, about 110 plus the help into a slide at 140 km/h
    assert turned["a"] > 0 > turned["d"], turned


def _corner(model: int, wet: int, speed: float, keys: list[list[str]]) -> list[float]:
    """Body slip angle (degrees, between where the car points and where it goes) each step, from `speed` m/s on the
    straightest part of Neon City, holding keys[k] in step k (the last list after that), until it touches a barrier."""
    import math
    r = Race(mode=TRIAL, track=1, model=model, weather=wet)
    n, pts = len(r.points), r.points
    at = min(range(n), key=lambda i: sum(abs(((pts[(i + k + 1) % n][3] - pts[(i + k) % n][3] + 32768) & 0xFFFF) - 32768) for k in range(10)))
    place(r, 0, at)
    h, v = pts[at][3] * math.tau / 65536, speed * 4096 / 30
    poke(r, 0, VX=round(v * math.cos(h)), VY=round(v * math.sin(h)), U=round(v))
    slip = []
    for k in range(75):
        r.hold(*keys[min(k, len(keys) - 1)])
        r.step()
        if r.machine.read(r.symbols["G_CARS"] + 2 * 32)[0]:            # CRASH: it reached a barrier
            break
        c = r.car()
        slip.append(math.degrees(math.atan2(c["v"], max(1, c["u"]))))
    return slip


@pytest.mark.parametrize("model", range(4))
def test_a_car_that_turns_in_off_the_gas_grips_and_straightens(model):
    """Full key for 0.8 s at 30 and 40 m/s without gas, dry and rain, then let go. The car leans into its tyres (a few
    degrees of body slip) and is straight again soon after: it does not slide on as it did when lifting the gas moved
    more grip to the front than the rear had (up to 23 degrees, still 15-20 degrees 1.7 s after the key; RACING.md 4)."""
    for wet in (0, 1):
        for speed in (30, 40):
            slip = _corner(model, wet, speed, [["a"]] * 24 + [[]])
            assert len(slip) > 30, (wet, speed, len(slip))
            assert max(map(abs, slip)) < 9, (wet, speed, [round(s, 1) for s in slip])
            assert abs(slip[-1]) < 4, (wet, speed, [round(s, 1) for s in slip])


@pytest.mark.parametrize("model", range(4))
def test_the_handbrake_still_breaks_the_rear_loose(model):
    """A drift is still there when it is asked for: handbrake and full lock at 25 m/s swing the rear out. Then full
    opposite lock with the gas held: with assists the stability help keeps it a drift (about 15 degrees), not a spin."""
    for wet in (0, 1):
        slip = _corner(model, wet, 25, [["w", "a", " "]] * 12 + [["w", "d"]] * 12 + [["w"]])
        assert 6 < max(map(abs, slip)) < 20, (wet, [round(s, 1) for s in slip])


def test_grass_slows_and_the_barriers_hold_the_car():
    """Straight on, where the road bends: over the grass into the barrier."""
    r = Race(mode=TRIAL)
    r.hold("w")
    points, seen, on_grass, settled = r.points, set(), 0, []
    for _ in range(600):
        r.step()
        c = r.car()
        p = points[c["at"]]
        assert 18 - p[6] - 2 <= c["off"] <= p[5] - 18 + 2, (c["off"], p)
        on_grass = on_grass + 1 if c["flags"] & GRASS else 0
        if on_grass > 90:                                   # three seconds on the grass with full gas
            settled.append(c["kmh"])
        if c["hurt"]:
            seen.add("hurt")
    assert seen == {"hurt"} and settled and max(settled) < 100, settled[:5]


def test_a_car_on_another_is_pushed_apart_and_both_feel_it():
    r = Race(mode=CIRCUIT)
    r.step(5)
    a = r.car(1)
    poke(r, 0, X=a["x"] + 10, Y=a["y"] + 6, H=a["h"], AT=a["at"])
    r.step(2)
    cars = [r.car(i) for i in range(6)]
    assert not any(overlap(cars[i], cars[j]) for i in range(6) for j in range(i + 1, 6))
    for _ in range(600):                                    # and in twenty seconds of racing: never inside one another
        r.drive(1.2)
        r.step()
        cars = [r.car(i) for i in range(6)]
        assert not any(overlap(cars[i], cars[j]) for i in range(6) for j in range(i + 1, 6))


def test_damage_comes_from_hard_hits_and_costs_power():
    r = Race(mode=TRIAL)
    r.step(3)
    at = r.car()["at"]
    place(r, 0, at, 0, 16384)                               # turned toward the left barrier
    r.hold("w")
    for _ in range(150):
        r.step()
        if r.car()["hurt"]:
            break
    assert r.car()["hurt"] > 0


# ---------------------------------------------------------------- gears

def test_the_automatic_gearbox_shifts_up_and_down():
    r = Race(mode=TRIAL, model=0)
    gears, rpm = [], []
    for _ in range(330):
        r.drive(9)
        r.step()
        gears.append(r.car()["gear"])
        rpm.append(r.car()["rpm"])
    assert max(gears) >= 3 and max(rpm) <= 8200
    for _ in range(90):
        r.drive(9, pedal="s")
        r.step()
    assert r.car()["gear"] < max(gears)


def test_the_gears_by_hand_go_where_the_player_says_and_protect_the_engine():
    r = Race(mode=TRIAL, model=0, manual=1)
    for _ in range(120):
        r.drive(9)
        r.step()
    c = r.car()
    assert c["gear"] == 0 and 7800 <= c["rpm"] <= 8200     # at the limiter, and it stays in first
    for key in (14, 14):                                    # Shift, twice
        r.machine.press(key)
        r.step(2)
        r.machine.release(key)
        r.step(6)
    assert r.car()["gear"] == 2
    while r.car()["kmh"] < 110:
        r.drive(9)
        r.step()
    r.machine.press(ord("q"))
    r.step(2)
    r.machine.release(ord("q"))
    r.machine.press(ord("q"))
    r.step(2)
    r.machine.release(ord("q"))
    r.step(4)
    assert r.car()["gear"] == 1                             # the second q would make first gear go past 8,500 rpm


# ---------------------------------------------------------------- the rules

def test_checkpoints_count_only_in_their_order():
    r = Race(mode=TRIAL)
    n, checks = len(r.points), r.words(256, 4)[2:4]
    while r.car()["lap"] < 1:
        r.drive()
        r.step()

    def through(at: int) -> None:                           # placed shortly before a point, and driven through it
        place(r, 0, (at - 3) % n, r.car()["off"] // 4)
        for _ in range(150):
            r.drive()
            r.step()
            if r.car()["at"] in range(at + 1, at + 4):
                return
        raise AssertionError("did not get there")

    through(0)                                              # past the line without the checkpoints
    assert r.car()["lap"] == 1 and peek(r, 0, "NEXT") == 1
    through(checks[1])                                      # the second checkpoint before the first
    assert peek(r, 0, "NEXT") == 1
    through(checks[0])
    assert peek(r, 0, "NEXT") == 2
    through(0)
    assert r.car()["lap"] == 1
    through(checks[1])
    through(0)
    assert r.car()["lap"] == 2 and r.state[19] or r.state[20]      # and a time for the lap


def test_a_race_is_driven_to_the_end_with_result_points_and_best_lap():
    r = Race(mode=CIRCUIT, laps=1, level=0)
    steps = 0
    while r.state[1] != RESULT and steps < 6000:
        r.drive()
        r.step()
        steps += 1
    w, me = r.state, r.car()
    assert w[1] == RESULT and me["flags"] & FINISHED and me["fin"] > 0 and me["lap"] == 2
    assert sorted(w[36:42]) == list(range(6)) and w[36 + me["place"] - 1] == 0
    assert w[30] == (10, 8, 6, 4, 2, 1)[me["place"] - 1]       # points for the place, at the easy level
    kept = r.content("/DATA/RACING.HI")
    assert kept[14] == w[30] and kept[2] > 0 and kept[4] == 0     # points, then the best lap on Harbour (words 2-5), with car 0
    finished = [r.car(i) for i in range(6) if r.car(i)["fin"]]
    assert len(finished) >= 2 and all(c["flags"] & FINISHED for c in finished)
    r.type("<enter>", 100)
    r.step(130)
    assert r.state[1] == 3 and r.car()["lap"] == 0          # again


def test_the_time_trial_keeps_the_best_lap_and_its_ghost():
    r = Race(mode=TRIAL)
    while r.car()["lap"] < 2:
        r.drive()
        r.step()
    r.step(40)
    w = r.state
    assert w[21] > 0 and w[23:25] == w[21:23]               # best lap of the session is the record of the track
    assert w[32] != 0x7FFF                                  # a ghost drives
    ghost, me = (signed(w[32]), signed(w[33])), r.car()
    import math
    assert math.hypot(ghost[0] - me["x"], ghost[1] - me["y"]) < 16 * 120


def test_the_checkpoint_rush_ends_when_the_time_is_up():
    r = Race(mode=RUSH)
    assert r.state[13] == 6 and r.state[26] > 300
    r.machine._write(r.symbols["G_LEFT"], [20], False)
    r.step(30)
    w = r.state
    assert w[26] == 0 and w[35] > 0 and r.car()["flags"] & OUT and w[27] == SAY_LATE


# ---------------------------------------------------------------- the other drivers

def watch_rivals(level: int, seconds: int, track: int = 0) -> tuple[Race, list[list[dict]]]:
    r = Race(mode=CIRCUIT, level=level, track=track, laps=5)
    seen = []
    for _ in range(seconds * 30):
        r.step()
        seen.append([r.car(i) for i in range(1, 6)])
    return r, seen


def test_rivals_follow_the_line_and_brake_for_bends():
    r, seen = watch_rivals(1, 50)
    line = r.words(3664, len(r.points))
    away = sorted(abs(c["off"] - signed(line[c["at"]] & 0xFF00) / 256) for cars in seen[300:] for c in cars)
    assert away[len(away) // 2] < 40                        # half of the time within 2.5 m of the line, in traffic
    for i in range(5):
        u = [cars[i]["u"] for cars in seen[300:]]
        braked = [cars[i]["flags"] & BRAKING for cars in seen[300:]]
        assert any(braked) and min(u) < 0.7 * max(u), i       # each slows for some bend
        assert not any(cars[i]["flags"] & WRONG for cars in seen[300:])
    assert max(c["hurt"] for c in seen[-1]) < 128


def test_hard_rivals_are_faster_than_easy_ones():
    far = []
    for level in (0, 2):
        r, seen = watch_rivals(level, 40)
        far.append(sum(peek(r, i, "DONE") for i in range(1, 6)))
    assert far[1] > far[0] + 20, far                        # more than 160 m further together


def test_rivals_go_round_a_car_that_stands_on_their_line():
    r = Race(mode=CIRCUIT, level=2, laps=5)
    r.step(150)
    lead = max(range(1, 6), key=lambda i: peek(r, i, "DONE"))
    at = (r.car(lead)["at"] + 30) % len(r.points)
    line = r.words(3664, len(r.points))
    place(r, 0, at, signed(line[at] & 0xFF00) // 256)
    poke(r, 0, DONE=peek(r, lead, "DONE") + 30)
    r.hold()
    for _ in range(600):
        r.step()
    mine = peek(r, 0, "DONE")
    assert all(peek(r, i, "DONE") > mine for i in range(1, 6))
    assert r.car()["hurt"] < 64


def test_a_rival_that_was_turned_round_finds_its_way_again():
    r = Race(mode=CIRCUIT, laps=5)
    r.step(200)
    c = r.car(3)
    place(r, 3, c["at"], c["off"], 32768)
    done = peek(r, 3, "DONE")
    r.step(300)
    assert peek(r, 3, "DONE") > done + 10 and not r.car(3)["flags"] & WRONG


# ---------------------------------------------------------------- the V16 does it, and nothing else

def test_the_same_keys_give_the_same_race():
    def run():
        r, out = Race(mode=CIRCUIT, laps=3), []
        for i in range(400):
            r.hold(*["w", "", "a", "w", "d", " "][i // 30 % 6].strip())
            r.step()
            out.append(r.state)
        return out
    assert run() == run()


def test_a_bare_engine_with_the_recorded_keys_becomes_the_same_race():
    r = Race(mode=CIRCUIT, laps=3, weather=1)
    for _ in range(300):
        r.drive()
        r.step()
    m = r.machine
    bare = Machine(history=False)
    system.insert(bare, disk(mode=CIRCUIT, laps=3, weather=1))
    system.boot(bare, 50_000, 9_834)
    bare.inputs = m.inputs
    bare.run(m.state()["instructions"])
    assert bare.scene(0, 4096) == m.scene(0, 4096) and bare.read(0, 32768) == m.read(0, 32768)
    assert bare.state()["cycles"] == m.state()["cycles"]


def test_step_back_over_a_race_restores_the_machine_and_the_scene():
    r = Race(mode=CIRCUIT, history=True)
    m, kinds = r.machine, set()

    def whole():
        s = m.state()
        return {"state": {k: s[k] for k in s if k != "history"}, "devices": m.devices(), "memory": m.read(0, 32768), "scene": m.scene(0, 4096)}

    for i in range(24):
        before = whole()
        m.run(3000)
        (m.press if i % 2 else m.release)(ord("w"))
        m.run(3000)
        after = whole()
        for _ in range(after["state"]["instructions"] - before["state"]["instructions"]):
            assert m.step_back()
        assert whole() == before
        m.run(6000)
        assert whole() == after
        kinds |= {"shown"} if before["devices"]["scene_shown"] != after["devices"]["scene_shown"] else set()
        kinds |= {"scene"} if before["scene"] != after["scene"] else set()
    assert kinds == {"shown", "scene"}


def test_the_gate_level_hardware_executes_the_race_too():
    r = Race(mode=CIRCUIT)
    hw, m = Hardware(), r.machine
    shown = m.devices()["scene_shown"]
    for key in ("w", "a", "s"):
        m.press(ord(key))
        assert hw.lockstep(m, 15_000) == (15_000, "")
        m.release(ord(key))
    assert m.devices()["scene_shown"] > shown


def test_every_word_of_the_scene_is_written_by_the_racing_program():
    """Who writes SCENE_DATA and SCENE_SHOW: always a STORE of the program, never the laptop. What it shows of the cars is
    what the V16 has in its memory."""
    r = Race(mode=CIRCUIT, history=True)
    m = r.machine
    d = m.devices()
    code = range(d["code_base"], d["code_end"])
    m.watch("SCENE")
    end, shows, writes = m.state()["cycles"] + 30 * STEP, 0, 0
    while m.state()["cycles"] < end:
        if m.run_cycles(end - m.state()["cycles"]) != "device":
            continue
        t = m.recent(1)[0]
        assert t["pc"] in code and t["text"].startswith(("LOAD", "STORE")), t
        if t["text"].startswith("STORE"):
            writes += 1
        if "0xF8D6" in t["text"]:
            shows += 1
            for i in range(6):
                c, ram = r.car(i), m.read(r.symbols["G_CARS"] + 2 * CAR * i, CAR)
                assert [c[k] & 0xFFFF for k in ("x", "y", "h", "u", "v", "rpm", "lap", "at")] == [ram[k] for k in (X, Y, H, U, V, 24, LAP, AT)]
    m.watch()
    assert 29 <= shows <= 31 and writes > shows * 190


def test_a_full_race_keeps_up_with_real_time():
    """Six cars, rain, hard rivals, on the track that was the slowest when measured: 30 seconds of racing. A few steps in
    traffic are longer than 80,000 cycles, but the next ones catch up (docs/RACING.md, section 2): the program never
    falls behind real time by a picture, and the busy cycles of a step are measured exactly."""
    r = Race(mode=CIRCUIT, track=1, weather=1, laps=3, level=2)
    pictures = []                                           # the picture (40,000 cycles) in which each state was shown
    for _ in range(900):
        r.drive()
        r.step()
        pictures.append(r.machine.devices()["scene_time"] // (STEP // 2))
    # Step k begins at picture start + 2k and shows its state in that picture or the next. A step that finishes more than
    # a picture late makes the program count on from there, so every later state comes a picture behind.
    behind = [p - 2 * k for k, p in enumerate(pictures)]
    assert max(behind) - min(behind) <= 1, sorted(set(behind))


def test_the_busy_cycles_of_a_step_in_the_worst_case():
    """From the start of simulate() to the wait for the next step, per step of 80,000 cycles (docs/RACING.md, section 2)."""
    r = Race(mode=CIRCUIT, track=1, weather=1, laps=3, level=2)
    m, s = r.machine, r.symbols
    m.set_breakpoints({s["F_SIMULATE"], s["F_NEXT_STEP"]})

    def to(pc):
        while m.run_cycles(400_000) != "breakpoint" or m.state()["pc"] != pc:
            pass
        return m.state()["cycles"]
    busy, starts = [], []
    for _ in range(600):
        r.drive(1.15)
        starts.append(to(s["F_SIMULATE"]))
        busy.append(to(s["F_NEXT_STEP"]) - starts[-1])
    m.set_breakpoints(set())
    late = max(t - starts[0] - STEP * k for k, t in enumerate(starts))
    assert sum(busy) / len(busy) < 77_000 and max(busy) < 88_000 and late < 8_000, (sum(busy) / len(busy), max(busy), late)
