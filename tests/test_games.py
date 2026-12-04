"""The arcade: every game is a program of the processor. The players here read memory and press keys, nothing else."""

import pytest

from computer import KEYS, Computer
from v16 import system

GAMES = {p.rpartition("/")[2][:-4]: p for p in system.programs() if p.startswith("/PROGRAMS/GAMES/")}


class Player(Computer):
    """Somebody who plays one game. `self["name"]` is a variable of the game, `self.array(name, n)` several words."""

    def __init__(self, game: str, level: int = 2, **more):
        super().__init__(**more)
        self.path = GAMES[game]
        self.symbols = system.programs()[self.path].program.symbols
        self.open(self.path)
        self.type(f"{level}<enter>", 60)
        self.down = set()

    def __getitem__(self, name: str) -> int:
        v = self.machine.read(self.symbols[f"G_{name.upper()}"])[0]
        return v - 65536 if v & 0x8000 else v

    def array(self, name: str, n: int) -> list[int]:
        return [v - 65536 if v & 0x8000 else v for v in self.machine.read(self.symbols[f"G_{name.upper()}"], n)]

    def hold(self, *keys: str) -> None:
        """Exactly these keys are down."""
        for k in self.down - set(keys):
            self.machine.release(KEYS.get(k) or ord(k))
        for k in set(keys) - self.down:
            self.machine.press(KEYS.get(k) or ord(k))
        self.down = set(keys)

    def frames(self, n: int = 1) -> None:
        self.machine.run_cycles(n * 40_000)

    def best(self) -> int | None:
        name = self.path.rpartition("/")[2][:-4]
        content = self.content(f"/DATA/{name}.HI")
        return content[0] if content else None

    def dots(self):
        d = self.machine.devices()
        return self.machine.dots(d["surface"], d["show_row"], 192)


def test_there_are_thirteen_games_with_a_description_for_the_arcade():
    assert set(GAMES) == {"SNAKE", "PONG", "BREAKOUT", "MAZE", "INVADERS", "BLOCKS", "T2048", "MINES", "FOUR", "LANDER", "MUNCHER", "FROG", "ROCKS"}
    for path in GAMES.values():
        source = system.programs()[path].original
        for key in ("title", "about", "icon", "kind", "keys"):
            assert system.meta(source, key), (path, key)


@pytest.mark.parametrize("game", sorted(GAMES))
def test_life_of_a_game(game):
    """Started, played, stopped and left. It is executed by the processor, and the same keys give the same game."""
    def session():
        p = Player(game, history=True)
        p.run(700)
        before = p.machine.state()["instructions"]
        pcs = set()
        for keys in ("<left>", "<up>", " ", "<right>", "<down>", "<up>", " ", "<left>"):
            p.machine.press(KEYS.get(keys) or ord(keys))
            for _ in range(40):
                p.run(2)
                pcs |= {t["pc"] for t in p.machine.recent(60)}
            p.machine.release(KEYS.get(keys) or ord(keys))
            p.run(170)
        assert p.machine.state()["instructions"] - before > 20_000
        code = range(0x4000, 0x4000 + 2 * len(system.programs()[p.path].words))
        assert len([a for a in pcs if a in code]) > 40, "the program of the game is not what is executed"
        return p

    a = session()
    assert a.processes["crash"]["count"] == 0
    assert a.machine.read(0, 32768) == session().machine.read(0, 32768)

    if game not in ("T2048", "MINES", "FOUR"):                  # those wait for you anyway
        a.type("p")
        a.run(1000)
        stopped = a.dots()
        a.run(700)
        assert a.dots() == stopped
        a.type("p")
        a.run(200)
    a.type("<esc>")
    a.run(9000 if game == "FOUR" else 2500)                      # it finishes thinking first
    a.type("<esc>")                                              # from a message, if the game was over
    a.run(300)
    a.type("<esc>")                                              # the title page
    a.run(500)
    assert not [p for p in a.processes["list"] if a.disk.entry(p["file"]).name == game + ".APP"]
    assert a.machine.state()["status"] == "ready"


def test_step_back_undoes_what_a_game_did():
    p = Player("SNAKE", history=True)
    p.run(500)
    at = p["x"], p["y"]
    while (p["x"], p["y"]) == at:
        p.machine.run(500)
    memory, state, dots = p.machine.read(0, 32768), p.machine.state(), p.dots()
    p.machine.run(3000)                                          # the move and its drawing
    assert p.machine.read(0, 32768) != memory
    while p.machine.state()["instructions"] > state["instructions"]:
        assert p.machine.step_back()
    assert p.machine.read(0, 32768) == memory and p.dots() == dots
    assert p.machine.state()["cycles"] == state["cycles"]


# ---------------------------------------------------------------- players

def test_snake_eats_grows_and_leaves_a_high_score():
    p = Player("SNAKE", 2)
    W, H = 32, 22
    for _ in range(4000):
        grid = p.array("grid", W * H)
        at = p["y"] * W + p["x"]
        target = [c for c in range(W * H) if grid[c] in (3, 4)]
        # Breadth first from the head to something to eat
        came, queue = {at: None}, [at]
        for c in queue:
            for d, n in (("<left>", c - 1 if c % W else -1), ("<right>", c + 1 if c % W < W - 1 else -1), ("<up>", c - W), ("<down>", c + W)):
                if 0 <= n < W * H and n not in came and grid[n] not in (1, 2):
                    came[n] = (c, d)
                    queue.append(n)
        goal = next((c for c in queue if c in target), None)
        if p["size"] >= 25 or goal is None:
            break
        path = []
        while came[goal]:
            goal, key = came[goal]
            path.append(key)
        p.type(path[-1], 17)
        while p["y"] * W + p["x"] == at:
            p.run(2)
        p.run(8)                                                  # until this move is finished
    size, score = p["size"], p["score"]
    assert size >= 20 and score > 0
    assert sum(v == 1 for v in p.array("grid", W * H)) == size    # the body is as long as it says
    p.run(8000)                                                   # straight on into a wall
    assert p.best() == p["best"] >= score


def test_pong_can_be_won_and_lost():
    p = Player("PONG", 1)
    for _ in range(20_000):
        if p["mine"] == 7 or p["theirs"] == 7:
            break
        ball, me = p["by"] >> 4, p["me"]
        off = 10 if p["rally"] % 2 else -10                      # not with the middle, so that it leaves at an angle
        p.hold(*(["<down>"] if ball + 2 > me + 16 + off else ["<up>"] if ball + 2 < me + 12 + off else []))
        p.frames()
    assert p["mine"] == 7
    q = Player("PONG", 3)
    q.run(60_000)
    assert q["theirs"] == 7 and q["mine"] == 0


def test_breakout_every_brick_counts():
    p = Player("BREAKOUT", 1)
    p.run(300)
    bricks = p["left"]
    assert bricks == sum(v > 0 for v in p.array("brick", 112)) == 84
    for _ in range(4000):
        if p["stuck"]:
            p.type(" ", 17)
        ball, paddle = p["bx"] // 16, p["px"] + p["wide"] // 2
        p.hold(*(["<right>"] if ball > paddle + 3 else ["<left>"] if ball < paddle - 3 else []))
        p.frames()
    left = p["left"]
    assert left < bricks - 15 and left == sum(v > 0 for v in p.array("brick", 112))
    assert p["score"] > 0 and p["lives"] >= 3


def test_maze_is_one_tree_and_the_way_out_gives_points():
    p = Player("MAZE", 2)
    p.run(6000)
    w, h, way = p["w"], p["h"], p.array("way", 640)
    near = {c: [] for c in range(w * h)}
    for c in range(w * h):
        for bit, n in ((1, c + 1), (2, c + w)):
            if way[c] & bit:
                near[c].append(n)
                near[n].append(c)
    assert sum(map(len, near.values())) == 2 * (w * h - 1)        # a tree: one way between any two places
    came, queue = {w * h - 1: None}, [w * h - 1]
    for c in queue:
        queue += [n for n in near[c] if n not in came]
        came |= {n: c for n in near[c] if n not in came}
    assert len(came) == w * h
    level = p["level"]
    while p["level"] == level:
        at = p["y"] * w + p["x"]
        step = came[at] - at
        p.type({1: "<right>", -1: "<left>", w: "<down>", -w: "<up>"}[step], 34)
        p.run(17)
        assert p["y"] * w + p["x"] != at or p["level"] != level
    assert p["score"] > 0


def test_invaders_shots_hit():
    p = Player("INVADERS", 1)
    p.run(300)
    worth = [30, 20, 20, 10, 10]
    for _ in range(40):
        p.type(" ", 40)
        p.run(500)
    alive = p.array("alive", 50)
    assert p["wave"] > 1 or p["count"] == sum(map(bool, alive)) < 50
    if p["wave"] == 1:
        assert p["score"] >= sum(worth[i // 10] for i in range(50) if not alive[i]) > 0


def test_blocks_full_rows_disappear():
    p = Player("BLOCKS", 1)
    shapes = p.array("pieces", 112)
    W, H = 10, 21

    def cells(what, turned):
        m = shapes[what * 4 + turned] & 0xFFFF
        return [(i & 3, i >> 2) for i in range(16) if m >> (15 - i) & 1]

    for _ in range(60):
        p.run(80)
        well = p.array("well", W * H)
        what = p["what"]
        best = None
        for turned in range(4):
            piece = cells(what, turned)
            for x in range(-2, W):
                fits = lambda y: all(0 <= x + a < W and y + b < H and (y + b < 0 or not well[(y + b) * W + x + a]) for a, b in piece)
                y = p["py"]
                if not fits(y):
                    continue
                while fits(y + 1):
                    y += 1
                full = [bool(v) for v in well]
                for a, b in piece:
                    if y + b >= 0:
                        full[(y + b) * W + x + a] = True
                rows = [full[r * W:r * W + W] for r in range(H)]
                clear = sum(all(r) for r in rows)
                rows = [[False] * W] * clear + [r for r in rows if not all(r)]
                tall = [next((H - r for r in range(H) if rows[r][c]), 0) for c in range(W)]
                holes = sum(tall[c] - sum(rows[r][c] for r in range(H)) for c in range(W))
                bad = 0.51 * sum(tall) - 0.76 * clear + 0.36 * 2 * holes + 0.18 * sum(abs(a - b) for a, b in zip(tall, tall[1:]))
                if best is None or bad < best[0]:
                    best = bad, turned, x
        _, turned, x = best
        for _ in range((turned - p["turned"]) & 3):
            p.type("<up>", 34)
        for _ in range(12):
            if p["px"] == x:
                break
            p.type("<left>" if p["px"] > x else "<right>", 20)
        p.type(" ", 34)
        p.run(350)
        if p["rows"] >= 5:
            break
    assert p["rows"] >= 5
    assert not any(all(p.array("well", W * H)[r * W:r * W + W]) for r in range(H))
    assert p["score"] > 0


def test_2048_pushes_by_the_rules():
    p = Player("T2048")
    p.run(400)

    def pushed(line):
        out, score = [], 0
        for v in filter(None, line):
            if out and out[-1] == v and not merged:
                out[-1] += 1
                score += 2 ** out[-1]
                merged = True
            else:
                out.append(v)
                merged = False
        return out + [0] * (4 - len(out)), score

    lines = {"<left>": [[r * 4 + c for c in range(4)] for r in range(4)], "<up>": [[r * 4 + c for r in range(4)] for c in range(4)]}
    lines["<right>"] = [x[::-1] for x in lines["<left>"]]
    lines["<down>"] = [x[::-1] for x in lines["<up>"]]
    moves = 0
    for k in ["<left>", "<down>", "<left>", "<down>", "<right>", "<up>"] * 14:
        before, score = p.array("b", 16), p["score"]
        want, gain = before[:], 0
        for line in lines[k]:
            values, more = pushed([before[i] for i in line])
            gain += more
            for i, v in zip(line, values):
                want[i] = v
        p.type(k, 60)
        p.run(250)
        now = p.array("b", 16)
        if want == before:
            assert now == before
            continue
        moves += 1
        new = [i for i in range(16) if now[i] != want[i]]
        assert len(new) == 1 and want[new[0]] == 0 and now[new[0]] in (1, 2)
        assert p["score"] == score + gain
    assert moves > 30


def test_mines_are_counted_and_can_all_be_avoided():
    p = Player("MINES", 1)
    p.run(300)
    w, h, S = p["w"], p["h"], 14
    middle = h // 2 * w + w // 2
    at = lambda i: (p["x0"] + i % w * S + 6, p["y0"] + i // w * S + 6)
    p.click(*at(middle))
    f = p.array("f", w * h)
    around = lambda i: [y * w + x for y in range(h) for x in range(w) if i != y * w + x and abs(x - i % w) < 2 and abs(y - i // w) < 2]
    assert sum(bool(v & 16) for v in f) == p["mines"] == 10
    assert not f[middle] & 31                                    # nothing around the first one
    for i in range(w * h):
        assert f[i] & 15 == sum(bool(f[j] & 16) for j in around(i))
    for i in range(w * h):
        if not p.array("f", w * h)[i] & 48:
            p.click(*at(i), 20)
    p.run(500)
    assert p["closed"] == 10 and p["score"] > 900 and p.best() == p["score"]
    q = Player("MINES", 1)
    q.run(300)
    q.click(*at(middle))
    q.click(*at(next(i for i in range(w * h) if q.array("f", w * h)[i] & 16)))
    q.run(3500)
    assert q["score"] == 0 and q["closed"] > 10


def test_four_in_a_row_sees_threats_and_wins():
    p = Player("FOUR", 2)
    p.run(400)

    def wins_at(b, who):
        out = set()
        for c in range(7):
            i = next((i for i in range(35 + c, -1, -7) if not b[i]), None)
            if i is None:
                continue
            t = b[:i] + [who] + b[i + 1:]
            for dx, dy in ((1, 0), (0, 1), (1, 1), (1, -1)):
                for y in range(6):
                    for x in range(7):
                        line = [(x + k * dx, y + k * dy) for k in range(4)]
                        if all(0 <= X < 7 and 0 <= Y < 6 and t[Y * 7 + X] == who for X, Y in line):
                            out.add(i)
        return out

    stopped, over = 0, False
    for n in (4, 5, 4, 3, 1, 2, 7, 6, 2, 1, 5, 3, 6, 7, 1, 2, 3, 4, 5, 6, 7):
        b = p.array("b", 42)
        if b[n - 1]:
            continue
        p.type(str(n), 60)
        same, now = 0, b
        while same < 8 and p.machine.state()["cycles"] < 4e9:     # its answer takes some seconds of thinking
            p.run(50)
            then, now = now, p.array("b", 42)
            same = same + 1 if now == then and now.count(1) == now.count(2) == b.count(1) + 1 else 0
        assert all(now[i + 7] for i in range(35) if now[i])       # nothing floats
        mine = [i for i in range(42) if now[i] == 1 and not b[i]]
        if len(mine) != 1 or now.count(1) != now.count(2):
            break
        between = b[:]
        between[mine[0]] = 1
        answer = next(i for i in range(42) if now[i] == 2 and not b[i])
        if chance := wins_at(between, 2):
            assert answer in chance
            over = True
            break
        if len(threat := wins_at(between, 1)) == 1:
            assert answer in threat
            stopped += 1
    assert over or stopped


def test_lander_lands_on_a_pad():
    p = Player("LANDER", 1)
    p.run(500)
    level = p["level"]
    sx = p["x"] >> 6
    pads, wide = p.array("pad_x", p["pads"]), p.array("pad_w", p["pads"])
    target, width = min(zip(pads, wide), key=lambda t: abs(t[0] - sx))
    middle = target + width // 2 - 6
    y = p.array("ground", 256)[target]
    for _ in range(3000):
        if p["score"] or p["level"] != level:
            break
        x, vx, vy, high = p["x"] / 64, p["vx"], p["vy"], y - 10 - p["y"] / 64
        want = max(-40, min(40, (middle - x) * 1.6))
        over = abs(middle - x) < width / 2 - 8
        fall = min(34, 10 + high * 0.8) if over else (6 if high > 45 else -25)
        keys = ["<up>"] if vy > fall else []
        keys += ["<right>"] if vx < want - 2 else ["<left>"] if vx > want + 2 else []
        p.hold(*keys)
        p.frames()
    assert p["score"] > 0 and p["level"] == level


def test_muncher_every_dot_counts_and_hunters_catch():
    p = Player("MUNCHER", 2)
    p.run(300)
    dots = sum(v in (1, 2) for v in p.array("field", 441))
    assert dots == p["dots"] > 150
    p.run(1800)
    for key in ("<left>", "<down>", "<left>", "<down>", "<right>") * 2:
        p.type(key)
        p.run(600)
    field = p.array("field", 441)
    eaten = dots - p["dots"]
    assert eaten > 5 and p["dots"] == sum(v in (1, 2) for v in field)
    assert p["score"] >= eaten
    p.run(90_000)
    assert p["lives"] == 0 and p.best() == p["score"]             # nobody played, so it ends


def test_frog_cars_kill_and_homes_count():
    p = Player("FROG", 1)
    S, speed, long, gap = 14, p.array("speed", 13), p.array("long", 13), p.array("gap", 13)
    died = False
    for _ in range(9000):
        x, lane, place = p["x"], p["lane"], p.array("place", 13)
        died = died or p["lives"] < 4
        if any(p.array("home", 5)):
            break
        n = lane - 1
        go = False
        if n == 0:
            go = (x + 6 - 12) % 52 in range(3, 21) and 12 <= x + 6 < 12 + 260
        elif not speed[n]:
            go = True
        else:
            a = [(place[n] >> 2) + k * gap[n] - 80 for k in range(400 // gap[n])]
            v = speed[n] * 2 / 4 / 2                              # dots in a picture on this level
            if n < 6:
                go = any(s + 4 < x + 6 + 2 * -v < s + long[n] - 4 for s in a)
            else:                                                 # free now and for the next half second
                go = all(x + 12 < s + min(0, v * 24) - 2 or x > s + long[n] + max(0, v * 24) + 2 for s in a)
        if go:
            p.type("<up>", 17)
            p.frames(3)
        elif lane < 6 and lane > 0 and (x > 215 or x < 20):
            p.type("<left>" if x > 215 else "<right>", 17)
        else:
            p.frames()
    assert sum(p.array("home", 5)) == 1 and p["score"] > 10
    q = Player("FROG", 3)
    q.type("<up>", 50)
    q.run(20_000)                                                # standing in the traffic
    assert q["lives"] < 4


def test_rocks_break_into_two():
    p = Player("ROCKS", 2)
    p.run(300)
    size = p.array("size", 28)
    assert p["count"] == sum(s < 3 for s in size) and set(size) == {0, 3}
    started = p["count"]
    for _ in range(600):
        if p["score"]:
            break
        p.hold("<right>", " ")
        p.frames(6)
        p.hold("<right>")
        p.frames(2)
    size = p.array("size", 28)
    broken = p["score"] // 2
    assert p["count"] == started + broken == sum(s < 3 for s in size) and size.count(1) == 2 * broken == p["score"]
