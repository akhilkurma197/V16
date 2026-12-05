"""The compiler that runs on the V16 (apps/os/cc.vc). Its programs do what those of the compiler on the laptop do, and what this
file works out on its own in Python."""

import random
from pathlib import Path

import pytest

from computer import TERMINAL, Computer, Open
from v16 import system
from v16.compiler import CompileError, compile_vc

ROOT = Path(__file__).resolve().parent.parent
CC = "/PROGRAMS/UTILITIES/CC.APP"


def wait(c, most=800):
    for _ in range(most):
        if c.text().endswith(">") and c.running == "TERMINAL.APP":
            return c.text()
        c.run(250)
    raise AssertionError(c.text())


def cc(source, name="T"):
    """The computer after `CC T`, and what it said."""
    disk = Computer(boot=False).disk
    disk.put(f"/{name}.VC", [ord(x) for x in source])
    c = Computer(disk.words)
    c.open(TERMINAL)
    c.command(f"cc {name}")
    return c, wait(c)


def printed(words):
    """What a program for the terminal prints."""
    disk = Computer(boot=False).disk
    disk.put("/X.APP", words)
    c = Computer(disk.words)
    c.open(TERMINAL)
    c.command("cls")
    c.command("x 12 -5")
    return wait(c).partition("\n")[2]


def here(source):
    c, said = cc(source)
    words = c.content("/T.APP")
    assert words, said
    return words


def laptop(source):
    built = system.build(source, "T", True)
    assert built.program.ok, built.program.errors[:3]
    return built.words


LANGUAGE = r"""
//! title: Language
//! flags: console
/* Everything the document says about the language. */
const FIVE = 5, NEG = -FIVE * 2 + (1 << 3), MASK = ~0xF;
int plain, other = 7;
int few[] = {1, FIVE, -1, 'a', 0xFFFF};
int text[] = "Array\n";
int names[] = {"one", "two" " and three", text};
int room[6] = {9};
int big[300];
int line[41];

void say(int s) { puts(s); putc(' '); }
void n(int v) { puts(signed_number(v)); putc(' '); }
void nl() { putc('\n'); }
int later(int a) { return early(a, 1) + early(a, 2); }
int early(int a, int b) { if (b == 1) return a * 10; else if (b == 2) { return a; } return 0; }
int six(int a, int b, int c, int d, int e, int f) { return a + 2 * b + 3 * c + 4 * d + 5 * e + 6 * f; }
int bump() { plain++; return plain; }
int nothing() { }

void main() {
    int i, j, k = 3, p;
    say("consts"); n(FIVE); n(NEG); n(MASK); n('\\'); n('\''); nl();
    say("tables"); for (i = 0; i < 5; i++) n(few[i]); puts(names[0]); puts(names[1]); puts(names[2]);
    n(room[0]); n(room[5]); n(other); nl();
    say("loops");
    i = 0;
    while (1) { i++; if (i == 3) continue; if (i > 6) break; n(i); }
    for (i = 10; i; i -= 3) if (i < 2) break; else n(i);
    for (;;) { if (i++ , i > 4) break; }
    n(i);
    for (i = 0, j = 10; i < j; i++, j--) ;
    n(i); n(j);
    for (i = 0; i < 3; i++) { for (j = 0; j < 3; j++) { if (j == 1) continue; if (i == 1) break; n(i * 10 + j); } }
    nl();
    say("if"); if (k) if (k == 2) say("a"); else say("b"); if (!k) say("c"); else { say("d"); } nl();
    say("store"); p = big; big[0] = 1; big[k] = 5; p[k + 1] = 6; *(p + 10) = 7; *p += 4; big[k] *= 3; p[k + 1]--; big[5]++; big[k + 2] <<= 4; p[6] = big[3] = 0;
    nl();
}
"""
# One of these is an error on the V16: a store inside another. The rest of the program is the same.
LANGUAGE_HERE = LANGUAGE.replace("p[6] = big[3] = 0;", "").replace("if (i++ , i > 4) break;", "i++; if (i > 4) break;")
MORE = r"""
//! flags: console
use wide;
int plain, big[40], calls;
void n(int v) { puts(signed_number(v)); putc(' '); }
int bump() { plain++; return plain; }
int f(int a) { calls++; return a; }
int six(int a, int b, int c, int d, int e, int g) { return a + 2 * b + 3 * c + 4 * d + 5 * e + 6 * g; }
void main() {
    int i, p, k = 3;
    p = big;
    big[0] = 1; big[k] = 5; p[k + 1] = 6; *(p + 10) = 7; *p += 4; big[k] *= 3; p[k + 1]--; big[6]++; big[k + 2] |= 4; i = f(70); big[f(7)] = i; big[k + 5] = big[k] - big[k + 1];
    for (i = 0; i < 12; i++) n(big[i]);
    big[k] %= 4; big[k + 1] <<= 2; big[k + 2] >>= 1; big[0] /= 2; big[1] -= k; p[2] ^= 0xF0; i = 3; big[i + 8] &= 6; n(big[3]); n(big[4]); n(big[5]); n(big[0]); n(big[1]); n(big[2]); n(big[11]);
    putc('\n');
    n(six(1, f(2), k, six(1, 1, 1, 1, 1, 1), 5, big[3])); n(f(f(f(4)) + f(1)));
    plain = 10; n(plain + bump()); n(plain * 100 + (k - bump())); n(bump() - bump()); plain += 5; n(plain);
    n((k > 2) + (k < 2) * 8 + (k == 3) * 4); n(!k); n(!!k); n(-(k > 1)); n((k > 1) == (k < 9)); n(~k);
    putc('\n');
    calls = 0; i = f(0) && f(1) || f(0); n(i); n(calls);
    calls = 0; i = (f(1) || f(1)) && (f(0) || f(2)) && !(f(3) && f(0)); n(i); n(calls);
    calls = 0; i = k > 1 ? f(5) ? 50 : 60 : f(7); n(i); n(calls); n(k == 1 ? 1 : k == 2 ? 2 : k == 3 ? 33 : 4);
    n(100 + (k > 5 ? 1 : 2) * (k && 0 ? 3 : 4)); n(big[k > 1 ? 0 : 1]); n((k & 1) && (k & 2) && 1);
    if (k && (f(0) || (k > 2 && !(k == 9)))) n(1); else n(2);
    if (!(k == 3 || f(1))) n(3); else n(4);
    while (k && !(k == 1)) k--; n(k);
    putc('\n');
    wide_product(1000, 1000); puts(wide_text()); putc(' '); n(ratio(300, 400, 120)); n(shift_left(3, k + 2)); n(1 << k + 1); n(0xFF00 >> k * 4); n(random(5) < 5);
    n(*0xF800 == *0xF800); *0xF840 = 1; n(parse("-123")); puts(hexadecimal(0xBEEF)); putc(' '); n(length("twelve chars")); n(same("ab", "ab")); n(below(1, 0x9000));
}
"""


def test_the_language():
    with pytest.raises(AssertionError, match="Only one value"):
        here(LANGUAGE.replace("if (i++ , i > 4) break;", "i++; if (i > 4) break;"))
    out = printed(here(LANGUAGE_HERE))
    assert "consts 5 -2 -16 92 39" in out and "tables 1 5 -1 97 -1 onetwo and threeArray" in out
    assert out == printed(laptop(LANGUAGE_HERE))


def test_more_of_the_language():
    out = printed(here(MORE))
    assert "1 000 000 1000 " in out
    assert out == printed(laptop(MORE))


# ---- random expressions, worked out here as well

def to16(v):
    return v & 0xFFFF


def signed(v):
    return v - 65536 if v & 0x8000 else v


BINARY = {
    "+": lambda a, b: a + b, "-": lambda a, b: a - b, "*": lambda a, b: a * b, "&": lambda a, b: a & b, "|": lambda a, b: a | b, "^": lambda a, b: a ^ b,
    "==": lambda a, b: a == b, "!=": lambda a, b: a != b, "<": lambda a, b: signed(a) < signed(b), ">": lambda a, b: signed(a) > signed(b),
    "<=": lambda a, b: signed(a) <= signed(b), ">=": lambda a, b: signed(a) >= signed(b)}


class Random:
    def __init__(self, seed):
        self.r = random.Random(seed)
        r = self.r
        pick = lambda: r.choice([0, 1, 2, 3, 7, 8, 100, 0x7FFF, 0x8000, 0x8001, 0xFFFF, r.randrange(65536)])
        self.vars = {v: pick() for v in ("a", "b", "c", "x", "y")}
        self.table = [pick() for _ in range(8)]
        self.pick = pick

    def make(self, depth):
        """Text and value of an expression."""
        r = self.r
        if not depth or r.random() < 0.1:
            kind = r.randrange(4)
            if kind == 0:
                v = self.pick()
                return (str(v) if r.random() < 0.7 else hex(v)), v
            if kind < 3:
                v = r.choice(list(self.vars))
                return v, self.vars[v]
            i = r.randrange(8)
            return r.choice([f"t[{i}]", f"p[{i}]", f"*(t + {2 * i})", f"*(p + {2 * i})"]), self.table[i]
        kind = r.random()
        a, va = self.make(depth - 1)
        if kind < 0.08:
            return f"(-{a})" if a[0] != "-" else a, to16(-va) if a[0] != "-" else va
        if kind < 0.12:
            return f"(~{a})", to16(~va)
        if kind < 0.17:
            return f"(!{a})", int(not va)
        if kind < 0.22:
            n = r.randrange(16)
            return (f"({a} << {n})", to16(va << n)) if r.random() < 0.5 else (f"({a} >> {n})", va >> n)
        if kind < 0.27:
            return f"{r.choice('tp')}[{a} & 7]", self.table[va & 7]
        b, vb = self.make(depth - 1)
        if kind < 0.33:
            return f"({a} && {b})", int(bool(va and vb))
        if kind < 0.39:
            return f"({a} || {b})", int(bool(va or vb))
        if kind < 0.45:
            c, vc = self.make(depth - 1)
            return f"({a} ? {b} : {c})", vb if va else vc
        if kind < 0.52:
            return f"mix({a}, {b})", to16(va * 3 - vb)
        if kind < 0.6:
            op = r.choice("/%")
            return f"({a} {op} ({b} | 1))", va // (vb | 1) if op == "/" else va % (vb | 1)
        op = r.choice(list(BINARY))
        return f"({a} {op} {b})", to16(int(BINARY[op](va, vb)))


@pytest.mark.parametrize("seed", range(16))
def test_random_expressions(seed):
    g = Random(seed)
    lines, want = [], []
    for i in range(45):
        text, v = g.make(g.r.randrange(1, 5))
        how = g.r.randrange(4)
        if how == 0:
            lines.append(f"z = {text}; show(z);")
        elif how == 1:
            lines.append(f"if ({text}) show(1); else show(0);")
            v = int(bool(v))
        elif how == 2:
            lines.append(f"q[{i % 5}] = {text}; show(q[{i % 5}]);")
        else:
            lines.append(f"show({text});")
        want.append(v)
    v = g.vars
    source = f"""//! flags: console
int a = {v['a']}, b, c = {v['c']}, q[5], p, t[] = {{{', '.join(map(str, g.table))}}};
int mix(int l, int r) {{ return l * 3 - r; }}
void show(int n) {{ putn(n); putc(' '); }}
void first(int x, int y) {{ int z; {' '.join(lines[:25])} }}
void main() {{ b = {v['b']}; p = t; first({v['x']}, {v['y']}); second({v['x']}, {v['y']}); }}
void second(int x, int y) {{ int z; {chr(10).join(lines[25:])} }}
"""
    out = printed(here(source)).replace("\n", "").replace(">", "").replace("/", "").split()
    # A number can be split at the end of a line of the terminal, so the digits are compared.
    assert "".join(out) == "".join(map(str, want))


# ---- programs of the system

@pytest.mark.parametrize("name, keys", [("calc", "12*34=<enter>"), ("units", "<down><down>25"), ("calendar", "<right><right><down>")])
def test_programs_of_the_system_show_the_same_picture(name, keys):
    path, (file, source) = next((p, s) for p, s in system.sources().items() if s[0] == f"{name}.vc")
    c, said = cc(source)
    words = c.content("/T.APP")
    assert words, said
    pictures = []
    for made in (words, system.programs()[path].words):
        disk = Computer(boot=False).disk
        disk.put("/T.APP", made)
        x = Computer(disk.words)
        x.open("/T.APP", 1500)
        x.type(keys, 300)
        x.run(1000)
        d = x.machine.devices()
        assert x.running == "T.APP"
        pictures.append(x.machine.dots(d["surface"], d["show_row"], 192))
    assert sum(map(sum, pictures[0])) and pictures[0] == pictures[1]


def test_a_game_made_here_can_be_played():
    c, said = cc((ROOT / "apps" / "os" / "t2048.vc").read_text(encoding="utf-8"))
    c.command("t", 1500)
    assert c.running == "T.APP"
    look = lambda: c.machine.dots(c.machine.devices()["surface"], c.machine.devices()["show_row"], 192)
    c.type("<enter>", 500)
    seen = [look()]
    for key in ("<left>", "<up>", "<right>", "<down>"):
        c.type(key, 700)
        seen.append(look())
    assert len({str(s) for s in seen}) >= 3 and c.running == "T.APP"


# ---- mistakes

@pytest.mark.parametrize("line, message", [
    ("x = 1;", "x does not exist"), ("f(1);", "f does not exist"), ("g(1);", "another number of values"), ("int a[5];", "outside functions"), ("5 = 4;", "Nothing can be stored"),
    ("t = 4;", "Nothing can be stored"), ("if (1 { }", "Expected ')'"), ("return 1", "Expected ';'"), ("break;", "inside a loop"), ('puts("a);', "is missing"),
    ("@;", "not part of the language"), ("int z = 99999;", "at most 16 bits"), ("z = ;", "Expected a value"), ("g;", "needs ( )"), ("t();", "is no function"),
    ("v = &v;", "has no address"), ("v = 1 ? 2;", "Expected ')'"), ("for (int i = 0; i < 5; i++) ;", "before the loop")])
def test_mistakes_are_reported_with_their_line(line, message):
    """The compiler on the laptop refuses the same programs."""
    source = f"//! flags: console\nint t[3];\nint g(int a, int b) {{ return a; }}\nvoid main() {{ int v;\n  {line}\n}}\n"
    with pytest.raises(CompileError):
        compile_vc(source)
    c, said = cc(source)
    said = said.replace("\n", "").replace(" ", "")
    assert "T.VCline5:" in said or "T.VCline6:" in said, said
    assert message.replace(" ", "") in said, said
    assert c.content("/T.APP") is None


@pytest.mark.parametrize("source, message", [
    ("int f(int n) { return n ? g(n) : 0; } int g(int n) { return f(n - 1); } void main() { f(3); }", "would call itself"),
    ("int f() { return 1; }", "needs a function main"), ("int a; int a; void main() { }", "a exists already"), ("use nothing; void main() { }", "no such"),
    ("int a[]; void main() { a[0] = 1; }", "needs a size"), ("int a[15000], b[15000]; void main() { a[0] = 1; b[0] = 1; }", "21,984 words"),
    ("int b; int a[b]; void main() { a[0] = 1; }", "must be a constant"), ("void main() { while (1) { }", "'}' is missing")])
def test_mistakes_of_the_whole_program(source, message):
    with pytest.raises((CompileError, AssertionError)):
        laptop(source)
    c, said = cc(source)
    assert message.replace(" ", "") in said.replace("\n", "").replace(" ", ""), said
    assert c.content("/T.APP") is None


def test_result_name_and_missing_files():
    disk = Computer(boot=False).disk
    disk.put("/DOCUMENTS/HI.VC", [ord(x) for x in "//! flags: console\nvoid main() { puts(\"Hi there\"); }"])
    c = Computer(disk.words)
    c.open(TERMINAL)
    c.command("cc /documents/hi.vc /programs/hello.app")
    assert "/PROGRAMS/HELLO.APP: " in wait(c)
    c.command("hello")
    assert "Hi there" in wait(c)
    c.command("cc nothing")
    assert "There is no such file" in wait(c)


def test_it_also_works_as_a_program_started_from_its_window():
    c = Computer()
    c.open(CC, 1500)
    assert "CC name.VC" in c.text()
