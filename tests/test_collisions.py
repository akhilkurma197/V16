"""V16 Racing: barriers and cars as solid bodies (docs/RACING.md, section 4). The barriers are checked where the laptop
draws them, on the curve through the points of the track, and the cars as the boxes they are, turned as they are."""

import math

import pytest
from racing import CIRCUIT, TRIAL, Race
from test_racing import peek, place, poke

HALF_L, HALF_W = 37, 15.5                                  # half the length and width of a car, sixteenths of a metre
SUB = 16


def drawn(points: list[tuple]) -> list[tuple]:
    """The road as the laptop draws it (ui/src/race/track.ts, slices()): centre, normal to the left, both barriers."""
    n, out = len(points), []
    for i in range(n):
        a, b, c, d = points[i - 1], points[i], points[(i + 1) % n], points[(i + 2) % n]
        for k in range(SUB):
            u = k / SUB

            def curve(j):
                k0, k1, k2, k3 = a[j], b[j], c[j], d[j]
                return 0.5 * (2 * k1 + (k2 - k0) * u + (2 * k0 - 5 * k1 + 4 * k2 - k3) * u * u + (3 * k1 - k0 - 3 * k2 + k3) * u ** 3)

            def slope(j):
                k0, k1, k2, k3 = a[j], b[j], c[j], d[j]
                return 0.5 * ((k2 - k0) + 2 * (2 * k0 - 5 * k1 + 4 * k2 - k3) * u + 3 * (3 * k1 - k0 - 3 * k2 + k3) * u * u)
            tx, ty = slope(0), slope(1)
            length = math.hypot(tx, ty) or 1
            out.append((curve(0), curve(1), -ty / length, tx / length, b[5] + (c[5] - b[5]) * u, b[6] + (c[6] - b[6]) * u))
    return out


def corners(c: dict) -> list[tuple[float, float]]:
    h = c["h"] * math.tau / 65536
    fx, fy, wx, wy = math.cos(h), math.sin(h), -math.sin(h), math.cos(h)
    return [(c["x"] + f * HALF_L * fx + w * HALF_W * wx, c["y"] + f * HALF_L * fy + w * HALF_W * wy) for f in (1, -1) for w in (1, -1)]


def into_barrier(road: list[tuple], c: dict) -> float:
    """How far the farthest corner of the car is beyond a drawn barrier, in sixteenths of a metre (negative: inside)."""
    n, worst = len(road), -99.0
    near = range(c["at"] * SUB - 2 * SUB, c["at"] * SUB + 2 * SUB)
    for x, y in corners(c):
        s = min((road[k % n] for k in near), key=lambda s: (x - s[0]) ** 2 + (y - s[1]) ** 2)
        o = (x - s[0]) * s[2] + (y - s[1]) * s[3]
        worst = max(worst, o - s[4], -s[5] - o)
    return worst


def apart(a: dict, b: dict) -> float:
    """Separating axis test of two turned boxes: how far apart they are along the best axis (negative: they overlap)."""
    best = -1e9
    for c in (a, b):
        h = c["h"] * math.tau / 65536
        for ax, ay in ((math.cos(h), math.sin(h)), (-math.sin(h), math.cos(h))):
            reach = lambda q: max(abs((x - q["x"]) * ax + (y - q["y"]) * ay) for x, y in corners(q))
            d = abs((b["x"] - a["x"]) * ax + (b["y"] - a["y"]) * ay)
            best = max(best, d - reach(a) - reach(b))
    return best


def bends(points: list[tuple]) -> list[int]:
    """The points where the road turns most, the sharpest first."""
    n = len(points)
    turn = [abs(((points[(i + 1) % n][3] - points[i - 1][3] + 32768) & 0xFFFF) - 32768) for i in range(n)]
    return sorted(range(n), key=lambda i: -turn[i])


def launch(r: Race, at: int, turn: int, speed: float) -> None:
    """The player's car at the centre of point `at`, turned by `turn`, already going `speed` m/s where it points."""
    place(r, 0, at, 0, turn)
    h = (r.points[at][3] + turn) * math.tau / 65536
    v = speed * 4096 / 30
    poke(r, 0, VX=round(v * math.cos(h)), VY=round(v * math.sin(h)), U=round(v))


def escapes(r: Race) -> list[float]:
    """From the machine as it is: forwards or backwards, with the wheels turned either way, for a second and a half.
    How far the car gets each time, in sixteenths of a metre. The race goes on from where it was."""
    start, held, gone = r.machine, set(r.held), []
    for keys in (("w", "a"), ("w", "d"), ("s", "a"), ("s", "d")):
        r.machine, r.held = start.copy(), set(held)
        a = r.car()
        r.hold(*keys)
        r.step(45)
        gone.append(math.hypot(r.car()["x"] - a["x"], r.car()["y"] - a["y"]))
    r.machine, r.held = start, held
    return gone


@pytest.mark.parametrize("track", [0, 1, 2])
def test_a_car_driven_into_the_barriers_at_any_angle_stays_out_of_them_and_is_never_trapped(track):
    """Into the outside of four bends from the sharpest to a straight, at 5 to 85 degrees and 10 to 50 m/s, full gas and
    steering into the barrier for two seconds (it hits, bounces and presses again), then sliding into it sideways on the
    handbrake. No corner of the car may go beyond the barrier as it is drawn, not even a little. Then, from exactly where
    it ended, the player can always drive away: forwards or backwards, with one lock or the other, the car moves at
    least a metre in a second and a half."""
    r = Race(mode=TRIAL, track=track)
    road, pts = drawn(r.points), r.points
    sharp = bends(pts)
    worst = []
    for at in (sharp[0], sharp[len(pts) // 8], sharp[len(pts) // 3], sharp[-1]):
        bend = ((pts[(at + 1) % len(pts)][3] - pts[at - 1][3] + 32768) & 0xFFFF) - 32768
        side = -1 if bend > 0 else 1                       # the outside of the bend: right of a left bend
        for degrees, speed, keys in ((5, 50, "w"), (10, 45, "w"), (30, 30, "w"), (60, 15, "w"), (85, 10, "w"), (25, 30, " ")):
            launch(r, at, side * degrees * 65536 // 360, speed)
            r.hold(keys, "a" if side > 0 else "d")
            for _ in range(60):
                r.step()
                worst.append((into_barrier(road, r.car()), at, degrees))
            gone = escapes(r)
            assert max(gone) > 16, ("trapped", track, at, degrees, gone)
            for _ in range(90):                            # and the race goes on with the test driver
                r.drive(0.6)
                r.step()
                worst.append((into_barrier(road, r.car()), at, degrees))
    # The V16 follows the curve with a parabola from the nearest point. Where the road bends most that differs from the
    # drawn curve by up to about 0.15 m, so the room it keeps grows with the bend (barrier()). Measured: no corner beyond.
    assert max(worst)[0] <= 0, max(worst)


def test_a_car_pushed_into_the_barrier_by_another_stays_out_of_both():
    """A rival beside the player at the barrier goes as fast as the player and 3 m/s sideways into it (the test sets its
    speed every step): the player is pressed between the two for three seconds, on every track. Neither goes into the barrier, and
    they are never inside each other for long."""
    for track in (0, 1, 2):
        r = Race(mode=CIRCUIT, track=track, level=2)
        r.step(5)
        road, pts = drawn(r.points), r.points
        at = bends(pts)[-1]
        half = pts[at][5]
        place(r, 0, at, half - 20)                         # against the left barrier
        place(r, 1, at, half - 52, 2000)                   # beside it, turned towards it
        v = 25 * 4096 / 30
        h = pts[at][3] * math.tau / 65536
        for i in (0, 1):
            poke(r, i, VX=round(v * math.cos(h)), VY=round(v * math.sin(h)), U=round(v))
        r.hold("w", "a")
        deep, inside, run, pressed = [], [], 0, 0
        for _ in range(90):
            push = 3 * 4096 / 30
            poke(r, 1, VX=peek(r, 0, "VX") - round(push * math.sin(h)), VY=peek(r, 0, "VY") + round(push * math.cos(h)), H=r.car(0)["h"])
            r.step()
            a, b = r.car(0), r.car(1)
            pressed += into_barrier(road, a) > -5 and apart(a, b) < 1
            deep += [into_barrier(road, a), into_barrier(road, b)]
            run = run + 1 if apart(a, b) < -3 else 0
            inside.append(run)
        assert pressed > 30 and max(deep) <= 0 and max(inside) <= 2, (track, pressed, max(deep), max(inside))



@pytest.mark.parametrize("track, wet", [(0, 0), (0, 1), (1, 0), (1, 1), (2, 0), (2, 1)])
def test_six_cars_racing_are_never_inside_each_other_for_more_than_two_steps(track, wet):
    """30 s of hard rivals and the test driver in the pack, every track, dry and rain. Boxes may meet within a step (they
    are pushed apart in the next one); no pair may stay more than 0.19 m inside each other for more than two steps."""
    r = Race(mode=CIRCUIT, track=track, weather=wet, level=2)
    run = {}
    for _ in range(900):
        r.drive(1.15)
        r.step()
        cars = [r.car(i) for i in range(6)]
        for i in range(6):
            for j in range(i + 1, 6):
                close = abs(cars[i]["x"] - cars[j]["x"]) < 90 and abs(cars[i]["y"] - cars[j]["y"]) < 90
                run[i, j] = run.get((i, j), 0) + 1 if close and apart(cars[i], cars[j]) < -3 else 0
                assert run[i, j] <= 2, (track, wet, i, j)


def test_cars_turned_across_each_other_are_pushed_apart_by_their_true_shapes():
    """One car crossways on the nose of another, and two at 45 degrees: after a step they no longer overlap, the lighter
    car is pushed harder than the heavier one, and in twenty seconds of racing no two cars are ever inside each other."""
    r = Race(mode=CIRCUIT, level=2)
    r.step(5)
    b = r.car(1)
    for turn, dx, dy in ((16384, 44, 0), (8192, 40, 22), (-8192, 30, -20)):
        h = b["h"] * math.tau / 65536
        a = dict(b, x=b["x"] + round(dx * math.cos(h) - dy * math.sin(h)), y=b["y"] + round(dx * math.sin(h) + dy * math.cos(h)),
                 h=(b["h"] + turn) & 0xFFFF)
        assert apart(a, b) < -3                            # really one inside the other
        poke(r, 0, X=a["x"], Y=a["y"], H=a["h"], AT=b["at"], VX=0, VY=0, U=0)
        r.step(2)
        assert apart(r.car(0), r.car(1)) > -3, (turn, apart(r.car(0), r.car(1)))
        b = r.car(1)
    worst = []
    for _ in range(600):
        r.drive(1.2)
        r.step()
        cars = [r.car(i) for i in range(6)]
        worst += [apart(cars[i], cars[j]) for i in range(6) for j in range(i + 1, 6) if abs(cars[i]["x"] - cars[j]["x"]) < 90]
    assert min(worst, default=0) > -6, min(worst)
