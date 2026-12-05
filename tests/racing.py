"""V16 Racing driven as a player would: keys in, the published SCENE state out (docs/RACING.md)."""

import struct

from computer import KEYS, Open
from v16 import system

PATH = "/PROGRAMS/GAMES/RACING.APP"
STEP = 80_000                                              # cycles between two states, 30 a second
MENU, KEYS_PAGE, WORKING, RACE, RESULT = range(5)
CIRCUIT, TRIAL, RUSH = range(3)
BRAKING, SPINNING, LOCKED, GRASS, KERB, WRONG, OUT, FINISHED = (1 << i for i in range(8))
CAR = ("x", "f", "y", "z", "h", "u", "v", "r", "steer", "rpm", "gear", "gas", "brake", "hurt", "push", "side", "slip", "lap", "place", "at", "off", "type", "fin", "part")
BOUND = [ord("w"), ord("s"), ord("a"), ord("d"), ord(" "), 14, ord("q"), ord("c"), ord("r"), ord("b")]


def disk(track=0, model=0, level=1, weather=0, mode=CIRCUIT, laps=2, hour=0, assists=1, manual=0):
    """The original disk, with the choices of the menu already saved in /DATA/RACING.HI."""
    fs = system.FileSystem(list(system.original()))
    kept = [0] * 48
    kept[0] = 2
    kept[16:28] = [mode, track, model, laps, level, weather, hour, assists, manual, 0, 0, 1]
    kept[28:38] = BOUND
    fs.put("/DATA/RACING.HI", kept)
    return fs.words


def signed(v: int) -> int:
    return v - 65536 if v & 0x8000 else v


class Race(Open):
    def __init__(self, history=False, start=True, **choices):
        super().__init__(PATH, words=disk(**choices), wait=900, history=history)
        self.held: set[int] = set()
        if start:
            self.start()

    # what the V16 published
    def words(self, at=0, count=256) -> list[int]:
        return list(struct.unpack(f"<{count}H", self.machine.scene(at, count)))

    @property
    def state(self) -> list[int]:
        return self.words()

    def car(self, i=0, w=None) -> dict:
        w = w or self.state
        c = dict(zip(CAR, w[72 + 24 * i: 96 + 24 * i]))
        for k in ("x", "y", "z", "u", "v", "r", "steer", "push", "side", "slip", "off"):
            c[k] = signed(c[k])
        c["flags"], c["gear"], c["hand"], c["type"] = c["gear"] >> 8, c["gear"] & 255, c["type"] >> 8, c["type"] & 255
        c["kmh"] = c["u"] / 4096 * 30 * 3.6
        return c

    def step(self, n=1) -> None:
        """Until the V16 has shown its state n more times."""
        for _ in range(n):
            shown = self.machine.devices()["scene_shown"]
            while self.machine.devices()["scene_shown"] == shown:
                self.machine.run_cycles(4000)

    def start(self) -> None:
        self.type("<enter>", 60)
        while not (self.state[1] == RACE and self.state[14] & 32):
            self.step()

    def hold(self, *keys) -> None:
        """Exactly these keys are down from now on."""
        codes = {KEYS.get(k) or (k if isinstance(k, int) else ord(k)) for k in keys}
        for c in self.held - codes:
            self.machine.release(c)
        for c in codes - self.held:
            self.machine.press(c)
        self.held = codes

    # the track, from the table the V16 published
    @property
    def points(self) -> list[tuple]:
        t = self.words(256, 32 + 400 * 8)
        return [tuple(signed(v) for v in t[32 + 8 * i: 40 + 8 * i]) for i in range(t[1])]

    def drive(self, skill=0.85, pedal=None):
        """A test driver: aims at the line the V16 published, as far ahead as the speed asks, and holds keys like a person."""
        import math
        w, c = self.state, None
        c = self.car(0, w)
        pts, line = self.points, self.words(3664, 400)
        n = len(pts)
        ahead = (c["at"] + 2 + max(0, c["u"]) // 2048) % n
        x, y, z, d, *_ = pts[ahead]
        path = signed(line[ahead] & 0xFF00) / 256
        d *= math.tau / 65536
        tx, ty = x - math.sin(d) * path, y + math.cos(d) * path
        h = c["h"] * math.tau / 65536
        dx, dy = tx - c["x"], ty - c["y"]
        f, s = math.cos(h) * dx + math.sin(h) * dy, -math.sin(h) * dx + math.cos(h) * dy
        want = 2 * s / (f * f + s * s) * 2.6 * 16 if f > 0 else math.copysign(1, s)
        e = want - c["steer"] / 1024
        pace = (line[(c["at"] + 1 + max(0, c["u"]) // 4096) % n] & 255) * 128 * skill
        keys = (["a"] if e > 0.02 else ["d"] if e < -0.02 else []) + (["w"] if c["u"] < pace else ["s"] if c["u"] > pace + 200 else [])
        if pedal is not None:
            keys = [k for k in keys if k not in "ws"] + list(pedal)
        self.hold(*keys)


# ---------------------------------------------------------------- the cars, from what a person can measure (docs/RACING.md)

import math

VU = 4096 / 30                                             # speed units for 1 m/s
AU = VU / 30 * 16                                          # acceleration units for 1 m/s2
YU = 65536 / math.tau / 900 * 16
# name, kg, kW, rpm of most power, red line, shift up at, peak torque Nm, km/h at the red line in each gear, grip g,
# downforce g at 89 m/s, drag m/s2 at 89 m/s, part of the mass on the front wheels, radius of gyration m, wheelbase m,
# brakes g, part of the braking on the front, part of the drive on the front, grip in the wet, cylinders, torque curve
CARS = [
    ("Falcon GT", 1250, 380, 7400, 8200, 7900, 560, (78, 118, 160, 205, 255, 312), 1.32, .40, 2.9, .50, 1.30, 2.60, 1.45, .62, 0, .74, 8, 1),
    ("Brute V8", 1480, 470, 6400, 7000, 6700, 760, (84, 126, 170, 218, 268, 325), 1.25, .25, 2.6, .53, 1.42, 2.75, 1.35, .62, 0, .70, 8, 0),
    ("Rallye 4", 1150, 310, 7000, 7800, 7400, 520, (66, 100, 138, 180, 228, 282), 1.30, .30, 3.0, .54, 1.32, 2.50, 1.45, .60, .45, .84, 4, 0),
    ("Apex LM", 930, 350, 8200, 9000, 8700, 430, (82, 122, 164, 208, 256, 308), 1.24, .85, 3.7, .46, 1.38, 2.70, 1.50, .58, 0, .76, 6, 1),
]
WHEEL = 0.33                                               # radius in m


def spec_words(car) -> list[int]:
    """The 28 words of a car in the V16's table."""
    name, m, kw, rpm, red, up, tq, gears, g, down, drag, wf, k, L, br, bias, df, wet, cyl, curve = car
    a, b = L * (1 - wf), L * wf                            # front and rear axle from the centre of mass
    q = (int(89 * VU) >> 6) ** 2 >> 6                      # what the V16 computes for the square of 89 m/s
    yaw = lambda arm: round(256 * arm / (k * k) * YU / AU / 2)
    angle = lambda arm: round(256 * arm * math.tau / 65536 * 4096)
    words = [round(g * 9.81 * AU), round(down * 9.81 * AU * 256 / q), round(drag * AU * 256 / q), round(256 * wf), yaw(a), yaw(b),
             angle(a), angle(b), round(br * 9.81 * AU), round(256 * bias), round(256 * df), up, red, round(256 * wet), cyl, 18 * curve]
    revs, drive = [], []
    for top in gears:
        ratio = red / (top / 3.6 * 60 / (math.tau * WHEEL))           # engine turns for one turn of the wheel
        revs.append(round(64 * ratio * 60 / (math.tau * WHEEL) / VU))
        drive.append(round(tq * ratio * .92 / (WHEEL * m) * AU))      # 92 % of the torque reaches the road
    return words + revs + drive
