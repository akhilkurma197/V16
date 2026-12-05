"""VC: programs are translated, run on the engine, and compared with values worked out in Python."""

import random

import pytest

from v16 import system
from v16.assembler import assemble
from v16.compiler import CompileError, compile_vc
from v16.engine import Machine

M = 0xFFFF


def run(source: str, out: int = 1, cycles: int = 30_000_000) -> list[int]:
    """The first `out` words of the global variable `out` after main has returned."""
    text = compile_vc(source, "test").replace("        RET", "        HALT", 1)
    program = assemble(text, 0x0100, 0x9000)
    assert program.ok, [(e.line, e.message, text.splitlines()[e.line - 1]) for e in program.errors[:3]]
    m = Machine()
    m.load(program)
    m.run_cycles(cycles)
    state = m.state()
    assert state["status"] == "halted", (state["status"], state["fault_name"], hex(state["pc"]))
    assert state["sp"] == 0xF000
    return m.read(next(a for n, a in program.symbols.items() if n.upper() == "G_OUT"), out)


# ---------------------------------------------------------------- random expressions

def signed(v):
    return v - 0x10000 if v & 0x8000 else v


BINARY = {
    "+": lambda a, b: a + b, "-": lambda a, b: a - b, "*": lambda a, b: a * b, "&": lambda a, b: a & b, "|": lambda a, b: a | b,
    "^": lambda a, b: a ^ b, "==": lambda a, b: a == b, "!=": lambda a, b: a != b,
    "<": lambda a, b: signed(a) < signed(b), ">": lambda a, b: signed(a) > signed(b),
    "<=": lambda a, b: signed(a) <= signed(b), ">=": lambda a, b: signed(a) >= signed(b),
    "&&": lambda a, b: bool(a and b), "||": lambda a, b: bool(a or b),
}


class Random:
    """An expression as VC text together with its value."""

    def __init__(self, seed):
        self.r = random.Random(seed)
        self.names = {n: self.r.choice([self.r.randrange(65536), self.r.randrange(8), 0x8000, 0x7FFF, 0xFFFF]) for n in "abcdefgh"}
        self.table = [self.r.randrange(65536) for _ in range(8)]

    def leaf(self):
        k = self.r.randrange(8)
        if k < 4:
            n = self.r.choice(list(self.names))
            return n, self.names[n]
        if k < 6:
            v = self.r.choice([0, 1, 2, 7, 8, 255, 0x7FFF, 0x8000, 0xFFFF, self.r.randrange(65536)])
            return str(v), v
        i = self.r.randrange(8)
        if k == 6:
            return f"t[{i}]", self.table[i]
        n = self.r.choice(list(self.names))
        return f"t[{n} & 7]", self.table[self.names[n] & 7]

    def make(self, depth):
        if depth == 0 or self.r.random() < 0.15:
            return self.leaf()
        k = self.r.randrange(20)
        a, av = self.make(depth - 1)
        if k == 0:
            return f"(-{a})", -av & M
        if k == 1:
            return f"(~{a})", ~av & M
        if k == 2:
            return f"(!{a})", int(not av)
        if k == 3:
            b, bv = self.make(depth - 1)
            c, cv = self.make(depth - 1)
            return f"({a} ? {b} : {c})", bv if av else cv
        if k == 4:
            n = self.r.randrange(18)
            return self.r.choice([(f"({a} << {n})", av << n & M), (f"({a} >> {n})", av >> n)])
        if k == 5:
            b, bv = self.make(depth - 1)
            return self.r.choice([(f"({a} << ({b} & 15))", av << (bv & 15) & M), (f"({a} >> ({b} & 15))", av >> (bv & 15))])
        if k == 6:
            b, bv = self.make(depth - 1)
            return self.r.choice([(f"({a} / ({b} | 1))", av // (bv | 1)), (f"({a} % ({b} | 1))", av % (bv | 1))])
        if k == 7:
            n = self.r.choice([1, 2, 3, 8, 10, 256, 1000])
            return self.r.choice([(f"({a} / {n})", av // n), (f"({a} % {n})", av % n)])
        if k == 8:
            b, bv = self.make(depth - 1)
            return f"mix({a}, {b})", (av * 3 - bv) & M
        if k == 9:
            return f"t[{a} & 7]", self.table[av & 7]
        op = self.r.choice(list(BINARY))
        b, bv = self.make(depth - 1)
        return f"({a} {op} {b})", int(BINARY[op](av, bv)) & M


@pytest.mark.parametrize("seed", range(25))
def test_random_expressions(seed):
    r, lines, expected = Random(seed), [], []
    while len(expected) < 40:
        text, value = r.make(r.r.choice([1, 2, 2, 3, 3, 4]))
        source = f"void f{len(expected)}(int a, int b, int c, int d) {{ int e = {r.names['e']}, f = {r.names['f']}; out[{len(expected)}] = {text}; }}"
        try:
            compile_vc(head(r) + source + f"void main() {{ f{len(expected)}(1, 2, 3, 4); }}", "t")
        except CompileError as e:
            assert "too deep" in e.message, (e.message, text)
            continue
        lines.append(source)
        expected.append(value)
    calls = "".join(f"f{i}({', '.join(str(r.names[n]) for n in 'abcd')});" for i in range(len(expected)))
    assert run(head(r) + "\n".join(lines) + f"\nvoid main() {{ {calls} }}", len(expected)) == expected


def head(r):
    return (f"int out[40];\nint g = {r.names['g']}, h = {r.names['h']};\nint t[] = {{{', '.join(map(str, r.table))}}};\n"
            "int mix(int x, int y) { return x * 3 - y; }\n")


# ---------------------------------------------------------------- statements

def test_statements():
    assert run("""
        int out[12], total, words[10];
        int add(int a, int b, int c, int d, int e, int f) { return a + 2 * b + 4 * c + 8 * d + 16 * e + 32 * f; }
        void main() {
            int i, j, p;
            for (i = 0; i < 10; i++) { if (i == 3) continue; if (i == 8) break; total += i; }
            out[0] = total;
            i = 5; while (i) { out[1] += i; i--; }
            out[2] = add(1, 1, 0, 1, 0, 1);
            out[3] = add(add(1, 0, 0, 0, 0, 0), add(0, 0, 1, 0, 0, 0), 0, 0, 1, 0);
            for (i = 0; i < 10; i++) words[i] = i * i;
            p = words + 6; out[4] = *p; out[5] = p[2]; *p = 7; out[6] = words[3];
            p = &words[4]; p[1] += 100; p[1] <<= 1; out[7] = words[5];
            for (i = 0, j = 9; i < j; i++, j--) ;
            out[8] = i * 16 + j;
            out[9] = i++; out[10] = -7 < 3; out[11] = 40000 < 3;
        }""", 12) == [0 + 1 + 2 + 4 + 5 + 6 + 7, 15, 1 + 2 + 8 + 32, 1 + 2 * 4 + 16, 9, 25, 7, 250, 5 * 16 + 4, 6, 1, 1]


def test_library_functions():
    text = run("""
        int out[60], s[20], at;
        void say(int t) { while (*t) { out[at] = *t; at++; t += 2; } out[at] = ' '; at++; }
        void main() {
            say(number(0)); say(number(65535)); say(signed_number(-32768)); say(signed_number(77)); say(hexadecimal(0xBEEF));
            copy(s, "ab"); append(s, "cd"); say(s); say(number(length(s)));
            say(number(same(s, "abcd"))); say(number(same(s, "abc"))); say(number(parse("-12x") + 20));
            say(number(below(5, 60000))); say(number(below(60000, 5))); say(number(below(7, 7))); say(number(below(6, 7)));
            move_words(s + 2, s, 4); s[5] = 0; say(s);
        }""", 60)
    assert "".join(map(chr, text)).rstrip("\0 ") == "0 65535 -32768 77 BEEF abcd 4 1 0 8 1 0 0 1 aabcd"


@pytest.mark.parametrize("source, message", [
    ("void main() { x = 1; }", "no 'x'"), ("void main() { f(); }", "no function 'f'"), ("int main() { return 1 }", "Expected ';'"),
    ("int f() { return main(); } void main() { f(); }", "call itself"), ("int f(int a) { return a; } void main() { f(); }", "needs 1"),
    ("const A = 1; void main() { A = 2; }", "cannot be changed"), ("void main() { break; }", "inside a loop"),
    ("int a; int a; void main() { }", "exists already"), ("void main() { if (1) {", "missing"), ("int a[3];", "function main"),
    ("void main() { int a = 70000; }", "16 bits"), ("use nothing; void main() { }", "no library"), ("void main() { 3 = 4; }", "Nothing can be stored"),
])
def test_mistakes_are_reported(source, message):
    with pytest.raises(CompileError, match=message) as e:
        compile_vc("\n" + source, "test")
    assert e.value.line == 2 or "function main" in message


@pytest.mark.parametrize("body, wrong", [
    ("int a; a++;", "a"), ("int a, b; b = a;", "a"), ("int a; while (a) a--;", "a"), ("int a; if (a) a = 1;", "a"),
    ("int a; a = 0; a++;", None), ("int a, b; for (a = 0; a < 3; a++) b = a;", None), ("int a = 4; putn(a);", None)])
def test_reading_a_variable_without_a_value_is_reported(body, wrong):
    built = system.build(f"void main() {{ {body} }}", "T")
    assert [e.message for e in built.program.errors] == ([f"'{wrong}' has no value yet"] if wrong else [])


# ---------------------------------------------------------------- fast: short asm functions copied in place

FAST = """
int out[4];
int amount(int a) { asm "CMP R0, 0; JN AMOUNT; RET" "AMOUNT: NEG R0" "RET"; }
int twice(int a, int b) { asm "ADD R0, R0, R1" "ADD R0, R0, R0" "RET"; }
int far(int a) { asm "JMP F_amount"; }
@ int sum(int n) {
    int i, s;
    s = 0;
    for (i = -n; i <= n; i++) s = s + amount(i) + twice(i, 1) + far(i);
    return s;
}
void main() { out[0] = sum(9); out[1] = amount(-7) + amount(5); out[2] = twice(3, amount(-2)); out[3] = far(-4); }
"""


def test_fast_copies_short_asm_functions_and_changes_no_result():
    slow, quick = FAST.replace("@ ", ""), FAST.replace("@ ", "fast ")
    assert run(slow, 4) == run(quick, 4) == [90 + 38 + 90, 12, 10, 4]
    text = compile_vc(quick, "test")
    body = text.split("F_sum:")[1].split("F_main:")[0]
    assert "amount() in place" in body and "twice() in place" in body
    assert "CALL  F_far" in body                                # it jumps into another function: still called
    assert "CALL  F_amount" not in body and "CALL  F_amount" in text.split("F_main:")[1]      # main is not fast


@pytest.mark.parametrize("source, message", [
    ("fast int x;\nvoid main() { }", "fast belongs before a function"),
    ("fast main() { }", "fast belongs before a function"),
])
def test_fast_is_only_for_functions(source, message):
    with pytest.raises(CompileError, match=message):
        compile_vc(source, "test")
