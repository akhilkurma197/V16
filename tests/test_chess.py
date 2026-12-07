"""Chess: the moves are counted and compared with the numbers every chess program must reach, and the search finds what it must."""

import re
from pathlib import Path

import pytest

from computer import TERMINAL, Computer, Open
from v16 import system

PATH = "/PROGRAMS/GAMES/CHESS.APP"
SOURCE = (Path(__file__).resolve().parent.parent / "apps" / "os" / "chess.vc").read_text(encoding="utf-8")
PIECES = " PNBRQK  pnbrqk"


def run(fen: str, body: str, seconds: float = 60) -> list[str]:
    """What `body` prints in this position. The rest is the game as it is on the disk."""
    rows, side, castling, passing, quiet, _ = fen.split()
    square = lambda name: "abcdefgh".index(name[0]) + 16 * (int(name[1]) - 1)
    lines, s = ["first_position(); clear(board, 128); worth = 0;"], 112
    for row in rows.split("/"):
        for c in row:
            if c.isdigit():
                s += int(c)
            else:
                lines.append(f"put({s}, {PIECES.index(c)});" + (f" kings[{int(c == 'k')}] = {s};" if c in "kK" else ""))
                s += 1
        s = (s - 1 & ~15) - 16
    lines.append(f"side = {8 * (side == 'b')}; rights = {sum(1 << i for i, c in enumerate('KQkq') if c in castling)};")
    lines.append(f"passing = {square(passing) if passing != '-' else -1}; quiet = {quiet};")
    head, _, _ = SOURCE.partition("void main() {")
    source = head.replace("//! title", "//! flags: console\n//! title", 1) + """
int at[PLIES], end[PLIES], counts[PLIES], first[PLIES];
void perft(int depth) {                               // counts[d]: positions after d moves
    int d, m;
    clear(counts, PLIES); ply = 0; mn = 0; d = 0;
    first[0] = 0; generate(1); at[0] = 0; end[0] = mn;
    while (d >= 0) {
        if (at[d] == end[d]) { mn = first[d]; d--; if (d >= 0) { unmake(moves[at[d]]); at[d] = at[d] + 1; } continue; }
        m = moves[at[d]];
        if (!make(m)) { at[d] = at[d] + 1; continue; }
        counts[d + 1] = counts[d + 1] + 1;
        if (!counts[d + 1]) counts[d + 9] = counts[d + 9] + 1;
        if (d + 1 == depth) { unmake(m); at[d] = at[d] + 1; continue; }
        d++; first[d] = mn; generate(1); at[d] = first[d]; end[d] = mn;
    }
}
void number_of(int v) { putn(v); putc('\\n'); }
void main() { int i, n; """ + " ".join(lines) + body + " puts(\"done\\n\"); }"
    built = system.build(source, "T", True)
    assert built.program.ok, built.program.errors[:3]
    disk = Computer(boot=False).disk
    disk.put("/T.APP", built.words)
    c = Computer(disk.words)
    c.open(TERMINAL)
    c.command("cls", 100)
    c.command("t")
    for _ in range(int(seconds)):
        if "done" in c.text():
            return re.sub(r"\n/>.*", "", c.text().partition("\n")[2], flags=re.S).split()[:-1]
        c.run(1000)
    raise AssertionError(c.text())


START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


@pytest.mark.parametrize("fen, want", [
    (START, [20, 400, 8902]),
    ("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", [48, 2039, 97862]),
    ("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", [14, 191, 2812, 43238]),
    ("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", [6, 264, 9467]),
    ("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", [44, 1486, 62379]),
    ("r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 b - - 0 10", [46, 2079, 89890]),
], ids=["start", "castling", "en passant", "promotion", "check", "middle game"])
def test_number_of_positions(fen, want):
    depth = len(want)
    body = f"i = worth; perft({depth}); for (n = 1; n <= {depth}; n++) {{ number_of(counts[n + 8]); number_of(counts[n]); }} number_of(i == worth && side == {8 * (' b ' in fen)} && ply == 0);"
    out = list(map(int, run(fen, body, 4000)))
    assert [out[2 * i] * 65536 + out[2 * i + 1] for i in range(depth)] == want
    assert out[-1] == 1                                          # everything was taken back


@pytest.mark.parametrize("fen, depth, best", [
    ("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", 2, "a1a8"), ("7k/5Q2/6K1/8/8/8/8/8 w - - 0 1", 2, None),
    ("rnbqkbnr/ppp2ppp/8/3pp3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3", 2, None),
    ("k7/8/8/3q4/4P3/8/8/K7 w - - 0 1", 1, "e4d5"), ("r5k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1", 2, None),
    ("kbK5/pp6/1P6/8/8/8/8/R7 w - - 0 1", 4, "a1a6")])
def test_search_finds_the_move(fen, depth, best):
    body = f"until = 0; noise = 0; best_move = 0; i = search({depth}); number_of(i); number_of(best_move >> 7 & 127); number_of(best_move & 127);"
    value, a, b = map(int, run(fen, body, 200))
    name = lambda s: "abcdefgh"[s & 7] + str((s >> 4) + 1)
    if best:
        assert name(a) + name(b) == best
    if fen.startswith(("6k1", "7k", "kbK5")):
        assert value > 19000                                     # it sees the mate


def test_results_of_a_game():
    end = "sums(); h_one[0] = sum_one; h_two[0] = sum_two; played = 0; number_of(ending_of());"
    assert run("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1", end) == ["1"]
    assert run("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", end) == ["2"]
    assert run("7k/8/6K1/8/8/8/8/R7 b - - 100 90", end) == ["4"]
    assert run("7k/8/6K1/8/8/8/8/N7 w - - 0 1", end) == ["5"]
    assert run("7k/8/6K1/8/8/8/8/NN6 w - - 0 1", end) == ["0"]
    back = " ".join(f"perform({a} * 128 + {b}, 1);" for a, b in [(6, 37), (118, 85), (37, 6), (85, 118)] * 2)
    assert run(START, "back_to(0); number_of(ending_of()); " + back + " number_of(ending_of());") == ["0", "3"]


def test_notation():
    show = lambda a, b, more=0: f"played = 0; notation({a} * 128 + {b} + {more}); puts(h_text); putc('\\n');"
    assert run("r3k2r/1P6/8/3p4/4P3/8/8/R3K2R w KQkq - 0 1", show(4, 6) + show(4, 2) + show(52, 67) + show(97, 113) + show(97, 112, 0xC000) + show(0, 112)) \
        == ["O-O", "O-O-O", "exd5", "b8=Q", "bxa8=N", "Rxa8"]
    assert run("4k3/8/8/R7/8/8/8/R3K2N w - - 0 1", show(0, 32) + show(0, 3) + show(7, 38)) == ["R1a3", "Rd1", "Ng3"]
    assert run("4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1", show(1, 19)) == ["Nbd2"]


class Board(Open):
    def __init__(self, level="1"):
        super().__init__(PATH)
        self.type(level + "<enter>", 700)

    def at(self, name):
        return 13 + 22 * "abcdefgh".index(name[0]), 24 + 22 * (8 - int(name[1]))

    def move(self, a, b, ms=3000):
        self.click(*self.at(a))
        self.click(*self.at(b))
        self.run(ms)

    def moves(self):
        return [self.string("h_text", 8 * i) for i in range(self["played"])]


def test_a_game_with_the_mouse():
    b = Board()
    b.move("e2", "e5")
    assert b["played"] == 0                                      # a pawn cannot do that
    b.move("e2", "e4")
    assert b["played"] == 2 and b.moves()[0] == "e4" and b["side"] == 0
    x, y = b.at("g1")
    b.machine.mouse("move", x, y), b.machine.mouse("press", x, y, 1), b.run(60)
    x, y = b.at("f3")
    b.machine.mouse("move", x, y), b.run(60), b.machine.mouse("release", x, y, 1), b.run(3000)
    assert b["played"] == 4 and b.moves()[2] == "Nf3"
    b.type("u", 1500)
    assert b["played"] == 2 and b.array("board", 128)[6] == 2
    b.type("uc", 4000)                                           # now the processor has white
    assert b["played"] == 1 and b["human"] == 8
    b.type("<esc>", 500)
    b.type("<esc>", 500)
    assert b.running != "CHESS.APP" or "CHESS" not in b.text()


def test_keys_and_time_to_think():
    b = Board("2")
    b.type("<down><enter><up><up><enter>", 100)          # from e2 to e4
    b.run(8000)
    assert b["played"] == 2 and b.moves()[0] == "e4"


def test_two_players_result():
    mate = "sums(); h_one[0] = sum_one; h_two[0] = sum_two; played = 0; two = 1; i = result_of(ending_of()); puts(results[i]); putc('\n');"
    assert run("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1", mate) == ["WHITE", "WINS"]
    assert run("7K/6q1/6k1/8/8/8/8/8 w - - 0 1", mate) == ["BLACK", "WINS"]
    assert run("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", mate) == ["DRAW"]


def test_two_players_at_one_board():
    b = Board()
    b.type("t", 300)
    assert b["two"] == 1
    b.move("e2", "e4")
    assert b["played"] == 1 and b["side"] == 8                   # the processor did not answer
    b.move("e7", "e5")
    b.move("f1", "c4")
    assert b["played"] == 3 and b.moves()[1] == "e5" and b["turned"] == 0
    b.type("u", 1500)
    assert b["played"] == 2 and b["side"] == 0                   # one move back, not two
    for a, c in [("f1", "c4"), ("b8", "c6"), ("d1", "h5"), ("g8", "f6"), ("h5", "f7")]:
        b.move(a, c, 600)
    assert b["played"] == 7 and b.moves()[6].startswith("Qxf7")         # scholar's mate: white wins
    b.type("<enter>", 500)
    b.type("<enter>", 1500)                                      # again
    assert b["played"] == 0 and b["score"] == 0 and b["two"] == 1
    b.type("t", 300)
    assert b["two"] == 0
