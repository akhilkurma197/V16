"""VC: a small C-like language for V16, translated to V16 assembly. docs/VC.md describes it.

    source -> tokens -> syntax trees -> one assembly routine for each function that is used

Nothing is executed here. The result is ordinary assembly text for v16/assembler.py, with every
source line as a comment above its instructions, and what it does happens on the processor.

How the code works
* Every value is one 16-bit word. Expressions are worked out in R0 to R3. Up to four arguments go in
  R0 to R3, the others in the memory cells of the function's parameters. The result comes back in R0.
* The four most used variables of a function live in R4 to R7, which a function saves before it uses
  them. All others have a fixed memory cell, so a function cannot call itself (that is checked).
"""

import re
from dataclasses import dataclass, field
from pathlib import Path

LIBRARY = Path(__file__).resolve().parent.parent / "system" / "lib"


class CompileError(Exception):
    def __init__(self, message: str, line: int, file: str = ""):
        super().__init__(f"{file or 'Line'}{':' if file else ' '}{line}: {message}")
        self.message, self.line, self.file = message, line, file


# ---------------------------------------------------------------- tokens

_TOKEN = re.compile(r"""(?P<space>\s+|//[^\n]*|/\*.*?\*/)
  | (?P<number>0[xX][0-9A-Fa-f]+|\d+) | (?P<char>'(?:\\.|[^'\\])') | (?P<string>"(?:\\.|[^"\\\n])*")
  | (?P<name>[A-Za-z_]\w*)
  | (?P<op><<=|>>=|\+\+|--|&&|\|\||[-+*/%&|^]=|==|!=|<=|>=|<<|>>|[-+*/%&|^~!<>=(){}\[\],;?:])""", re.X | re.S)
_ESCAPE = {"n": "\n", "0": "\0", "t": "\t", "\\": "\\", "'": "'", '"': '"'}


@dataclass(frozen=True)
class Token:
    kind: str
    text: str
    value: int
    line: int
    file: str


def tokenize(source: str, file: str) -> list[Token]:
    out, at, line = [], 0, 1
    while at < len(source):
        m = _TOKEN.match(source, at)
        if not m:
            raise CompileError(f"'{source[at]}' is not part of the language", line, file)
        kind, text, value = m.lastgroup, m[0], 0
        if kind == "number":
            value = int(text, 0) if text[:2].lower() == "0x" else int(text)
            if value > 0xFFFF:
                raise CompileError("A number has at most 16 bits", line, file)
        elif kind in ("char", "string"):
            text = re.sub(r"\\(.)", lambda e: _ESCAPE.get(e[1], e[1]), text[1:-1])
            if kind == "char":
                kind, value = "number", ord(text)
        if kind != "space":
            out.append(Token(kind, text, value, line, file))
        line += m[0].count("\n")
        at = m.end()
    out.append(Token("end", "the end of the file", 0, line, file))
    return out


# ---------------------------------------------------------------- syntax trees

@dataclass
class Node:
    kind: str                 # num, text, name, unary, binary, and, or, not, call, index, at, set, if, while, ...
    line: int
    file: str
    value: object = None      # number, name or operator
    kids: list = field(default_factory=list)


@dataclass
class Function:
    name: str
    params: list[str]
    body: Node
    line: int
    file: str
    local: list[str] = field(default_factory=list)
    fast: bool = False                         # short asm functions are copied into it instead of called


@dataclass
class Variable:
    name: str
    size: int                 # words; 0 for a plain variable
    values: list              # numbers or Nodes


PRECEDENCE = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]]
KEYWORDS = {"int", "void", "const", "use", "if", "else", "while", "for", "return", "break", "continue", "asm", "fast"}


class Parser:
    def __init__(self):
        self.constants: dict[str, int] = {}
        self.variables: dict[str, Variable] = {}
        self.functions: dict[str, Function] = {}
        self.used: set[str] = set()

    def read(self, source: str, file: str) -> None:
        self.tokens, self.at = tokenize(source, file), 0
        while self.now.kind != "end":
            self.top()

    # -- tokens

    @property
    def now(self) -> Token:
        return self.tokens[self.at]

    def fail(self, message: str):
        raise CompileError(message, self.now.line, self.now.file)

    def take(self, text: str) -> bool:
        if self.now.text == text and self.now.kind in ("op", "name"):
            self.at += 1
            return True
        return False

    def need(self, text: str) -> None:
        if not self.take(text):
            self.fail(f"Expected '{text}' before '{self.now.text}'")

    def name(self) -> str:
        if self.now.kind != "name" or self.now.text in KEYWORDS:
            self.fail(f"Expected a name instead of '{self.now.text}'")
        self.at += 1
        return self.tokens[self.at - 1].text

    def node(self, kind: str, value=None, *kids) -> Node:
        t = self.tokens[max(0, self.at - 1)]
        return Node(kind, t.line, t.file, value, list(kids))

    # -- declarations

    def new(self, name: str) -> str:
        if name in self.constants or name in self.variables or name in self.functions:
            self.fail(f"'{name}' exists already")
        return name

    def top(self) -> None:
        if self.take("use"):
            library = self.name()
            self.need(";")
            if library not in self.used:
                self.used.add(library)
                path = LIBRARY / f"{library}.vc"
                if not path.exists():
                    self.fail(f"There is no library '{library}'")
                saved = self.tokens, self.at
                self.read(path.read_text(encoding="utf-8"), path.name)
                self.tokens, self.at = saved
        elif self.take("const"):
            while True:
                name = self.new(self.name())
                self.need("=")
                self.constants[name] = self.constant()
                if not self.take(","):
                    break
            self.need(";")
        elif self.take("fast"):
            if not (self.take("int") or self.take("void")):
                self.fail("fast belongs before a function: fast void name(...) { }")
            name = self.new(self.name())
            if not self.take("("):
                self.fail("fast belongs before a function: fast void name(...) { }")
            self.function(name)
            self.functions[name].fast = True
        elif self.take("int") or self.take("void"):
            name = self.new(self.name())
            if self.take("("):
                self.function(name)
                return
            while True:
                self.variable(name)
                if not self.take(","):
                    break
                name = self.new(self.name())
            self.need(";")
        else:
            self.fail(f"Expected a declaration instead of '{self.now.text}'")

    def constant(self) -> int:
        value = fold(self.expression(), self.constants)
        if value is None:
            self.fail("This must be a constant")
        return value

    def variable(self, name: str) -> None:
        size, values, array = 0, [], False
        if self.take("["):
            array = True
            if not self.take("]"):
                size = self.constant()
                self.need("]")
        if self.take("="):
            if array and self.now.kind == "string":
                values = [*map(ord, self.now.text), 0]
                self.at += 1
            elif array:
                self.need("{")
                while not self.take("}"):
                    values.append(self.expression())
                    if not self.take(","):
                        self.need("}")
                        break
            else:
                values = [self.expression()]
        if array:
            size = max(size, len(values))
            if not size:
                self.fail("The array needs a size")
        self.variables[name] = Variable(name, size, values)

    def function(self, name: str) -> None:
        line, file, params = self.now.line, self.now.file, []
        while not self.take(")"):
            self.take("int")
            params.append(self.name())
            if not self.take(","):
                self.need(")")
                break
        self.need("{")
        f = self.functions[name] = Function(name, params, Node("block", line, file), line, file, list(params))
        self.inside = f
        if self.take("asm"):
            f.body = self.assembly()
        else:
            f.body = self.block()

    def assembly(self) -> Node:
        """asm "LOADI R1, 5; ADD R0, R0, R1" "RET"; } is the whole function. Its values come in R0 to R3, the result goes back in R0."""
        out = self.node("asm", [])
        while self.now.kind == "string":
            out.value += [line.strip() for line in self.now.text.split(";") if line.strip()]
            out.kids += [self.node("name", name) for name in re.findall(r"bG_(\w+)", self.now.text)]
            self.at += 1
        self.need(";")
        self.need("}")
        return out

    # -- statements

    def block(self) -> Node:
        out = self.node("block")
        while not self.take("}"):
            if self.now.kind == "end":
                self.fail("A '}' is missing")
            out.kids.append(self.statement())
        return out

    def statement(self) -> Node:
        line = self.now.line
        out = self._statement()
        out.line = line
        return out

    def _statement(self) -> Node:
        if self.take("{"):
            return self.block()
        if self.take("int"):
            out = self.node("block")
            while True:
                name = self.name()
                if name not in self.inside.local:
                    self.inside.local.append(name)
                if self.take("["):
                    self.fail("Arrays are declared outside functions")
                if self.take("="):
                    out.kids.append(self.node("set", "=", self.node("name", name), self.expression()))
                if not self.take(","):
                    break
            self.need(";")
            return out
        if self.take("if"):
            self.need("(")
            test = self.expression()
            self.need(")")
            then = self.statement()
            return self.node("if", None, test, then, *([self.statement()] if self.take("else") else []))
        if self.take("while"):
            self.need("(")
            test = self.expression()
            self.need(")")
            return self.node("loop", None, test, self.statement(), None)
        if self.take("for"):
            self.need("(")
            start = None if self.now.text == ";" else self.simple()
            self.need(";")
            test = None if self.now.text == ";" else self.expression()
            self.need(";")
            after = None if self.now.text == ")" else self.simple()
            self.need(")")
            loop = self.node("loop", None, test, self.statement(), after)
            return self.node("block", None, *([start] if start else []), loop)
        if self.take("return"):
            value = None if self.now.text == ";" else self.expression()
            self.need(";")
            return self.node("return", None, value)
        for word in ("break", "continue"):
            if self.take(word):
                self.need(";")
                return self.node(word)
        if self.take(";"):
            return self.node("block")
        out = self.simple()
        self.need(";")
        return out

    def simple(self) -> Node:
        if self.now.text == "int":
            self.fail("Declare the variable before the loop")
        out = self.expression()
        while self.take(","):
            out = self.node("block", None, out, self.expression())
        return out

    # -- expressions

    def expression(self) -> Node:
        left = self.choice()
        for op in ("=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="):
            if self.take(op):
                if left.kind not in ("name", "index", "at"):
                    self.fail("Nothing can be stored there")
                return self.node("set", op, left, self.expression())
        return left

    def choice(self) -> Node:
        test = self.binary(0)
        if not self.take("?"):
            return test
        yes = self.expression()
        self.need(":")
        return self.node("choice", None, test, yes, self.choice())

    def binary(self, level: int) -> Node:
        if level == len(PRECEDENCE):
            return self.unary()
        left = self.binary(level + 1)
        while self.now.kind == "op" and self.now.text in PRECEDENCE[level]:
            op = self.now.text
            self.at += 1
            right = self.binary(level + 1)
            left = self.node({"&&": "and", "||": "or"}.get(op, "binary"), op, left, right)
        return left

    def unary(self) -> Node:
        for op in ("-", "~", "!"):
            if self.take(op):
                return self.node("not" if op == "!" else "unary", op, self.unary())
        if self.take("*"):
            return self.node("at", None, self.unary())
        if self.take("&"):
            inside = self.unary()
            if inside.kind not in ("index", "name"):
                self.fail("This has no address")
            return self.node("address", None, inside)
        for op in ("++", "--"):
            if self.take(op):
                return self.node("set", op[0] + "=", self.unary(), self.node("num", 1))
        out = self.primary()
        while True:
            if self.take("["):
                index = self.expression()
                self.need("]")
                out = self.node("index", None, out, index)
            elif self.now.text in ("++", "--") and self.now.kind == "op":
                op = self.now.text
                self.at += 1
                out = self.node("set", op[0] + "=", out, self.node("num", 1))
            else:
                return out

    def primary(self) -> Node:
        t = self.now
        if self.take("("):
            out = self.expression()
            self.need(")")
            return out
        self.at += 1
        if t.kind == "number":
            return self.node("num", t.value)
        if t.kind == "string":
            text = t.text
            while self.now.kind == "string":
                text += self.now.text
                self.at += 1
            return self.node("text", text)
        if t.kind == "name" and t.text not in KEYWORDS:
            if not self.take("("):
                return self.node("name", t.text)
            args = []
            while not self.take(")"):
                args.append(self.expression())
                if not self.take(","):
                    self.need(")")
                    break
            return self.node("call", t.text, *args)
        self.at -= 1
        self.fail(f"Expected a value instead of '{t.text}'")


ARITHMETIC = {
    "+": lambda a, b: a + b, "-": lambda a, b: a - b, "*": lambda a, b: a * b, "&": lambda a, b: a & b, "|": lambda a, b: a | b,
    "^": lambda a, b: a ^ b, "<<": lambda a, b: a << b, ">>": lambda a, b: a >> b,
    "/": lambda a, b: a // b if b else None, "%": lambda a, b: a % b if b else None,
}


def fold(e: Node, constants: dict[str, int]) -> int | None:
    """The value of an expression made of constants."""
    if e.kind == "num":
        return e.value & 0xFFFF
    if e.kind == "name":
        return constants.get(e.value)
    if e.kind == "unary":
        a = fold(e.kids[0], constants)
        return None if a is None else (-a if e.value == "-" else ~a) & 0xFFFF
    if e.kind == "binary" and e.value in ARITHMETIC:
        a, b = (fold(k, constants) for k in e.kids)
        if a is None or b is None:
            return None
        value = ARITHMETIC[e.value](a, b)
        return None if value is None else value & 0xFFFF
    return None


# ---------------------------------------------------------------- code

OPS = {"+": "ADD", "-": "SUB", "*": "MUL", "/": "DIV", "%": "MOD", "&": "AND", "|": "OR", "^": "XOR"}


def walk(e: Node | None):
    if e is not None:
        yield e
        for k in e.kids:
            yield from walk(k)


def without_value(f: "Function") -> Node | None:
    """The first place, in the order of the text, where a variable of the function is read before it was given a value."""
    known = set(f.params)

    def visit(e: Node | None) -> Node | None:
        if e is None:
            return None
        if e.kind == "set":
            target, value = e.kids[:2]
            wrong = visit(value) or (visit(target) if target.kind != "name" or e.value != "=" else None)
            if target.kind == "name":
                known.add(target.value)
            return wrong
        if e.kind == "address" and e.kids[0].kind == "name":
            known.add(e.kids[0].value)
        if e.kind == "name" and e.value in f.local and e.value not in known:
            return e
        for k in e.kids:
            if wrong := visit(k):
                return wrong
        return visit(e.value) if isinstance(e.value, Node) else None

    return visit(f.body)


def log2(n: int) -> int | None:
    return n.bit_length() - 1 if n > 0 and n & (n - 1) == 0 else None


class Generator:
    def __init__(self, parser: Parser, sources: dict[str, list[str]]):
        self.p, self.sources = parser, sources
        self.lines: list[str] = []
        self.texts: dict[str, str] = {}
        self.labels = 0
        self.copies = 0
        self.inlined_ok: dict[str, bool] = {}

    def fail(self, e: Node, message: str):
        raise CompileError(message, e.line, e.file)

    def put(self, text: str) -> None:
        self.lines.append("        " + text)

    def label(self) -> str:
        self.labels += 1
        return f"L{self.labels}"

    def place(self, label: str) -> None:
        if self.lines and self.lines[-1].strip() == f"JMP   {label}":
            self.lines.pop()
        self.lines.append(f"{label}:")

    # -- which functions are needed

    def reachable(self) -> list[Function]:
        functions, done, path, order = self.p.functions, set(), [], []

        def visit(name: str, at: Node) -> None:
            if name in path:
                self.fail(at, f"{name} would call itself, and its variables exist only once")
            if name in done or name == "sys":
                return
            if name not in functions:
                self.fail(at, f"There is no function '{name}'")
            path.append(name)
            for e in walk(functions[name].body):
                if e.kind == "call":
                    visit(e.value, e)
                elif e.kind in ("binary", "set") and e.value in ("<<", ">>", "<<=", ">>=") and fold(e.kids[1], self.p.constants) is None:
                    visit("shift_left" if "<<" in e.value else "shift_right", e)
            path.pop()
            done.add(name)
            order.append(functions[name])

        if "main" not in functions:
            raise CompileError("The program needs a function main", 1)
        visit("main", functions["main"].body)
        return order[::-1]

    def program(self) -> str:
        functions = self.reachable()
        self.put("CALL  F_MAIN")
        self.put("RET")
        for f in functions:
            if wrong := without_value(f):
                self.fail(wrong, f"'{wrong.value}' has no value yet")
            self.function(f)
        self.lines += ["", "        .data"]
        names = {e.value for f in functions for e in walk(f.body) if e.kind == "name"}
        todo = [v for v in self.p.variables.values() if v.name in names]
        for v in todo:                                       # a table can name other variables
            for e in (e for value in v.values if isinstance(value, Node) for e in walk(value) if e.kind == "name"):
                other = self.p.variables.get(e.value)
                if other and other not in todo:
                    todo.append(other)
        for v in sorted(todo, key=lambda v: not v.values):
            if not v.values and self.texts:                  # zeros last: the file on the disk leaves them out
                self.put_texts()
            self.data(v)
        self.put_texts()
        return "\n".join(self.lines) + "\n"

    def put_texts(self) -> None:
        for text, label in self.texts.items():
            self.lines.append(f"{label}: .word " + ", ".join(map(str, [*map(ord, text), 0])))
        self.texts = {}

    def data(self, v: Variable) -> None:
        words = []
        for value in v.values:
            if isinstance(value, Node):
                number = fold(value, self.p.constants)
                if number is None and value.kind == "text":
                    number = self.text(value.value)
                elif number is None and value.kind == "name" and self.p.variables.get(value.value, v).size:
                    number = f"G_{value.value}"
                elif number is None:
                    self.fail(value, "This must be a constant")
                value = number
            words.append(str(value))
        label = f"G_{v.name}:"
        for i in range(0, len(words), 16):
            self.lines.append(f"{label} .word {', '.join(words[i:i + 16])}")
            label = "       "
        rest = max(1, v.size) - len(words)
        if rest > 0:
            self.lines.append(f"{label} .space {rest}")

    def text(self, text: str) -> str:
        return self.texts.setdefault(text, f"T_{len(self.texts)}")

    def function(self, f: Function) -> None:
        if f.body.kind == "asm":
            self.lines += ["", f"; ---- {f.name}({', '.join(f.params)})", f"F_{f.name}:"]
            self.lines += [line if ":" in line else f"        {line}" for line in f.body.value]
            return
        weight = dict.fromkeys(f.local, 0)
        for i, name in enumerate(f.params):
            weight[name] += 1 if i < 4 else 0

        def count(e: Node | None, times: int) -> None:
            if e is None:
                return
            if e.kind == "name" and e.value in weight:
                weight[e.value] += times
            for k in e.kids:
                count(k, min(times * 8, 4096) if e.kind == "loop" else times)
        count(f.body, 1)
        best = sorted((n for n in f.local if weight[n] > 1), key=lambda n: -weight[n])[:4]
        self.home = {name: f"R{4 + i}" for i, name in enumerate(best)}
        self.f, self.breaks, self.ends = f, [], self.label()
        start = len(self.lines)
        self.lines += ["", f"; ---- {f.name}({', '.join(f.params)})", f"F_{f.name}:"]
        saved = sorted(self.home.values()) if f.name != "main" else []
        for r in saved:
            self.put(f"PUSH  {r}")
        for i, name in enumerate(f.params):
            if i < 4 and name in self.home:
                self.put(f"MOV   {self.home[name]}, R{i}")
            elif i < 4:
                self.put(f"STORE R{i}, [{self.cell(name)}]")
            elif name in self.home:
                self.put(f"LOAD  {self.home[name]}, [{self.cell(name)}]")
        self.said = None
        self.statement(f.body)
        self.place(self.ends)
        for r in reversed(saved):
            self.put(f"POP   {r}")
        self.put("RET")
        self.tidy(start)
        self.cells = [n for i, n in enumerate(f.local) if n not in self.home or n in f.params[4:]]
        if self.cells:
            self.lines.append("        .data")
            self.lines += [f"{self.cell(n)}: .word 0" for n in self.cells]
            self.lines.append("        .text")

    def tidy(self, start: int) -> None:
        """Takes out instructions that do nothing new, from the function that begins at line `start`.

        Only neighbours are looked at, and a label between them means that somebody may jump there. Variables are ordinary
        memory. Device registers have numbers instead of names, and are read and written exactly as the program says.
        """
        lines = self.lines
        real = [i for i in range(start, len(lines)) if lines[i].strip() and not lines[i].startswith(";")]
        drop = set()

        def parts(k: int) -> tuple[str, str, str]:
            if k >= len(real) or not lines[real[k]].startswith(" "):
                return "", "", ""
            name, _, rest = lines[real[k]].strip().partition(" ")
            first, _, second = rest.strip().partition(", ")
            return name, first, second

        k = 0
        while k < len(real):
            (a, a1, a2), (b, b1, b2), (c, c1, c2) = parts(k), parts(k + 1), parts(k + 2)
            if a in ("STORE", "LOAD") and b == "LOAD" and a2 == b2 and re.fullmatch(r"\[[GV]_\w+\]", a2):
                if a1 == b1:
                    drop.add(real[k + 1])                    # it is still in the register
                    del real[k + 1]
                    continue
                lines[real[k + 1]] = f"        MOV   {b1}, {a1}"
            elif (a, a1, a2, b, b1) == ("MOV", "R1", "R0", "POP", "R0") and c in ("ADD", "SUB", "AND", "OR", "XOR", "MUL") and c2 == "R0, R1":
                lines[real[k + 1]], lines[real[k + 2]] = "        POP   R1", f"        {c:<5} {c1}, R1, R0"
                if c1 in ("R0", "R1"):
                    drop.add(real[k])
                    del real[k]
                    continue
            elif a in ("ADD", "SUB", "AND", "OR", "XOR", "SHL", "SHR", "MUL", "NEG") and (b, b1, b2) == ("CMP", a1, "0") and c in ("JZ", "JNZ"):
                drop.add(real[k + 1])                        # these set Z as well
                del real[k + 1]
                continue
            k += 1
        self.lines = [line for i, line in enumerate(lines) if i not in drop]

    def cell(self, name: str, f: str = "") -> str:
        return f"V_{f or self.f.name}_{name}"

    # -- statements

    def statement(self, s: Node | None) -> None:
        if s is None:
            return
        if s.kind not in ("block", "loop") and self.said != (s.file, s.line):
            self.said = s.file, s.line
            self.lines.append(f"; {self.sources[s.file][s.line - 1].strip()}")
        match s.kind:
            case "block":
                for k in s.kids:
                    self.statement(k)
            case "if":
                test, then, *other = s.kids
                no, end = self.label(), self.label()
                self.branch(test, no, False)
                self.statement(then)
                if other:
                    self.put(f"JMP   {end}")
                self.place(no)
                if other:
                    self.statement(other[0])
                self.place(end)
            case "loop":
                test, body, after = s.kids
                again, go_on, check, end = (self.label() for _ in range(4))
                if test:
                    self.put(f"JMP   {check}")
                self.lines.append(f"{again}:")
                self.breaks.append((end, go_on))
                self.statement(body)
                self.breaks.pop()
                self.place(go_on)
                self.statement(after)
                if test:
                    self.place(check)
                    self.lines.append(f"; {self.sources[s.file][s.line - 1].strip()}")
                    self.said = None
                    self.branch(test, again, True)
                else:
                    self.put(f"JMP   {again}")
                self.place(end)
            case "return":
                if s.kids[0] is not None:
                    self.value(s.kids[0], 0)
                self.put(f"JMP   {self.ends}")
            case "break" | "continue":
                if not self.breaks:
                    self.fail(s, f"'{s.value or s.kind}' belongs inside a loop")
                self.put(f"JMP   {self.breaks[-1][s.kind == 'continue']}")
            case _:
                self.value(s, 0, False)

    # -- expressions

    def constant(self, e: Node) -> int | None:
        if e.kind == "name" and e.value in self.f.local:
            return None
        return fold(e, self.p.constants) if not any(k.kind == "name" and k.value in self.f.local for k in walk(e)) else None

    def operand(self, e: Node) -> str | None:
        """A constant or a register that can be used as it is."""
        number = self.constant(e)
        if number is not None:
            return str(number)
        if e.kind == "name":
            if e.value in self.home:
                return self.home[e.value]
            if e.value not in self.f.local and (v := self.p.variables.get(e.value)) and v.size:
                return f"G_{e.value}"
        if e.kind == "text":
            return self.text(e.value)
        return None

    def register(self, e: Node, r: int) -> str:
        """The value of e in a register: the variable's own, or R<r>."""
        own = self.operand(e)
        if own and own[0] == "R" and own[1:].isdigit():
            return own
        self.value(e, r)
        return f"R{r}"

    def changes(self, e: Node) -> bool:
        return any(k.kind in ("call", "set") for k in walk(e))

    def need(self, e: Node, r: int) -> None:
        if r > 3:
            self.fail(e, "This expression is too deep. Put a part of it into a variable")

    def value(self, e: Node, r: int, wanted: bool = True) -> None:
        """Work out e into R<r>. R0 to R<r-1> hold values that are still needed."""
        self.need(e, r)
        number = self.operand(e)
        if number is not None:
            if wanted:
                self.put(f"MOV   R{r}, {number}" if number[0] == "R" else f"LOADI R{r}, {number}")
            return
        match e.kind:
            case "name":
                if e.value in self.f.local:
                    self.put(f"LOAD  R{r}, [{self.cell(e.value)}]")
                elif e.value in self.p.variables:
                    self.put(f"LOAD  R{r}, [G_{e.value}]")
                else:
                    self.fail(e, f"There is no '{e.value}'")
            case "unary":
                self.put(f"{'NEG' if e.value == '-' else 'NOT'}   R{r}, {self.register(e.kids[0], r)}")
            case "binary" if e.value in OPS or e.value in ("<<", ">>"):
                self.arithmetic(e.value, e.kids[0], e.kids[1], r, e)
            case "binary" | "and" | "or" | "not":
                no, end = self.label(), self.label()
                self.branch(e, no, False, r)
                self.put(f"LOADI R{r}, 1")
                self.put(f"JMP   {end}")
                self.place(no)
                self.put(f"LOADI R{r}, 0")
                self.place(end)
            case "choice":
                no, end = self.label(), self.label()
                self.branch(e.kids[0], no, False, r)
                self.value(e.kids[1], r)
                self.put(f"JMP   {end}")
                self.place(no)
                self.value(e.kids[2], r)
                self.place(end)
            case "index" | "at" | "address":
                place = self.address(e if e.kind != "address" else e.kids[0], r)
                if e.kind != "address":
                    self.put(f"LOAD  R{r}, [{place}]")
                elif place[0] != "R" or not place[1].isdigit():
                    self.put(f"LOADI R{r}, {place}")
                elif "+" in place:
                    self.put(f"ADD   R{r}, {place[:2]}, {place[3:]}")
                elif place != f"R{r}":
                    self.put(f"MOV   R{r}, {place}")
            case "set":
                self.assign(e, r, wanted)
            case "call":
                self.call(e, r)
            case _:
                self.fail(e, "This has no value")

    def arithmetic(self, op: str, a: Node, b: Node, r: int, e: Node) -> None:
        number = self.constant(b)
        if op in ("+", "*", "&", "|", "^") and number is None and self.constant(a) is not None:
            a, b, number = b, a, self.constant(a)
        if op in ("<<", ">>") and number is None:
            self.call(Node("call", e.line, e.file, "shift_left" if op == "<<" else "shift_right", [a, b]), r)
            return
        if number is not None:
            left, shift = self.register(a, r), log2(number)
            if op in ("<<", ">>"):
                self.put(f"{'SHL' if op == '<<' else 'SHR'}   R{r}, {left}, {number}" if number < 16 else f"LOADI R{r}, 0")
            elif op in "*/" and shift is not None:
                self.put(f"{'SHL' if op == '*' else 'SHR'}   R{r}, {left}, {shift}" if shift else f"MOV   R{r}, {left}")
            elif op == "%" and shift is not None:
                self.put(f"AND   R{r}, {left}, {number - 1}")
            else:
                self.put(f"{OPS[op]:<5} R{r}, {left}, {number}")
            return
        left, right = self.two(a, b, r)
        self.put(f"{OPS[op]:<5} R{r}, {left}, {right}")

    def two(self, a: Node, b: Node, r: int) -> tuple[str, str]:
        """Two values at the same time, in registers."""
        right = self.operand(b)
        if right:
            return self.register(a, r), right
        left = self.operand(a)
        if left and left[0] == "R" and left[1:].isdigit() and not self.changes(b):
            return left, self.register(b, r)
        if self.depth(b) > self.depth(a) and not self.changes(a) and not self.changes(b):
            right = self.register(b, r)
            return self.register(a, r + 1), right
        self.value(a, r)
        return f"R{r}", self.register(b, r + 1)

    def depth(self, e: Node) -> int:
        """Registers needed for an expression."""
        if self.operand(e):
            return 0
        kids = [self.depth(k) for k in e.kids if k is not None]
        if len(kids) == 2:
            return max(*kids, 1) if kids[0] != kids[1] else max(kids) + 1
        return max([*kids, 1])

    def address(self, e: Node, r: int) -> str:
        """Where something is in memory, as it is written between [ and ]. Only R<r> is used."""
        if e.kind == "name":
            if e.value in self.f.local:
                self.fail(e, f"'{e.value}' may live in a register and has no address")
            if e.value not in self.p.variables:
                self.fail(e, f"There is no '{e.value}'")
            return f"G_{e.value}"
        if e.kind == "at":
            number = self.operand(e.kids[0])
            if number:
                return number
            inside = e.kids[0]
            if inside.kind == "binary" and inside.value == "+" and (n := self.constant(inside.kids[1])) is not None:
                return f"{self.register(inside.kids[0], r)}+{n}"
            return self.register(inside, r)
        base, index = e.kids
        start, number = self.operand(base), self.constant(index)
        fixed = start is not None and not (start[0] == "R" and start[1:].isdigit())
        if number is not None:
            if fixed:
                return f"{start}+{2 * number & 0xFFFF}"
            return f"{self.register(base, r)}+{2 * number & 0xFFFF}"
        if fixed:
            if index.kind == "binary" and index.value in "+-" and (n := self.constant(index.kids[1])) is not None:
                self.put(f"SHL   R{r}, {self.register(index.kids[0], r)}, 1")          # a[i + 3]: the 3 goes into the address
                return f"R{r}+{start}{'+' if index.value == '+' else '-'}{2 * n & 0xFFFF}"
            self.put(f"SHL   R{r}, {self.register(index, r)}, 1")
            return f"R{r}+{start}"
        if start:
            self.put(f"SHL   R{r}, {self.register(index, r)}, 1")
            self.put(f"ADD   R{r}, R{r}, {start}")
            return f"R{r}"
        if base.kind == "name":                              # a pointer in memory
            self.need(e, r + 1)
            self.put(f"SHL   R{r}, {self.register(index, r)}, 1")
            self.put(f"LOAD  R{r + 1}, [{self.cell(base.value) if base.value in self.f.local else f'G_{base.value}'}]")
            self.put(f"ADD   R{r}, R{r}, R{r + 1}")
            return f"R{r}"
        self.value(base, r)
        self.need(e, r + 1)
        self.put(f"SHL   R{r + 1}, {self.register(index, r + 1)}, 1")
        self.put(f"ADD   R{r}, R{r}, R{r + 1}")
        return f"R{r}"

    def assign(self, e: Node, r: int, wanted: bool) -> None:
        target, value = e.kids
        if target.kind == "name" and target.value not in self.f.local:
            v = self.p.variables.get(target.value)
            if target.value in self.p.constants or (v and v.size):
                self.fail(e, f"'{target.value}' cannot be changed")
        op = e.value[:-1]
        if target.kind == "name":
            home = self.home.get(target.value)
            if home:
                if op:
                    number = self.constant(value)
                    if number == 1 and op in "+-":
                        self.put(f"{'INC' if op == '+' else 'DEC'}   {home}")
                    else:
                        self.arithmetic(op, target, value, r, e)
                        self.put(f"MOV   {home}, R{r}")
                        self.shorten(home, r)
                else:
                    own = self.operand(value)
                    if own:
                        self.put(f"MOV   {home}, {own}" if own[0] == "R" and own[1:].isdigit() else f"LOADI {home}, {own}")
                    else:
                        self.value(value, r)
                        self.put(f"MOV   {home}, R{r}")
                        self.shorten(home, r)
                if wanted:
                    self.put(f"MOV   R{r}, {home}")
                return
            if op:
                self.arithmetic(op, target, value, r, e)
            else:
                self.value(value, r)
            self.put(f"STORE R{r}, [{self.address(target, r) if target.value not in self.f.local else self.cell(target.value)}]")
            return
        if op:
            if self.changes(target) or any(k.kind == "call" for k in walk(value)):
                self.fail(e, "Work out the value before this statement")
            self.need(e, r + 1)
            place = self.address(target, r + 1)              # keep the address while the value changes
            if "+" in place and place[0] == "R" and place[1].isdigit():
                self.put(f"ADD   R{r + 1}, {place[:2]}, {place[3:]}")
                place = f"R{r + 1}"
            right = self.operand(value)
            if not right:
                self.need(e, r + 2)
                right = self.register(value, r + 2)
            self.put(f"LOAD  R{r}, [{place}]")
            number = self.constant(value)
            if op in ("<<", ">>"):
                if number is None:
                    self.fail(e, "Use x = x << n here")
                self.put(f"{'SHL' if op == '<<' else 'SHR'}   R{r}, {number}")
            else:
                self.put(f"{OPS[op]:<5} R{r}, R{r}, {right}")
            self.put(f"STORE R{r}, [{place}]")
            return
        own = self.operand(value)
        if own and own[0] == "R" and own[1:].isdigit():
            self.put(f"STORE {own}, [{self.address(target, r)}]")
            if wanted:
                self.put(f"MOV   R{r}, {own}")
            return
        if any(k.kind == "call" for k in walk(target)) and self.changes(value):
            self.fail(e, "Work out the place before this statement")
        self.value(value, r)
        self.need(e, r + 1)
        self.put(f"STORE R{r}, [{self.address(target, r + 1)}]")

    def shorten(self, home: str, r: int) -> None:
        """ADD R0, R4, 5 then MOV R4, R0 becomes ADD R4, R4, 5."""
        before = self.lines[-2].strip()
        if re.match(rf"(ADD|SUB|MUL|DIV|MOD|AND|OR|XOR|SHL|SHR|NEG|NOT|LOAD)\s+R{r}, ", before):
            name, rest = before.split(None, 1)
            self.lines[-2:] = [f"        {name:<5} {home}{rest[2:]}"]

    def call(self, e: Node, r: int) -> None:
        args, first, name = e.kids, 0, e.value
        if name == "sys":
            if not 1 <= len(args) <= 4 or self.constant(args[0]) is None:
                self.fail(e, "sys needs the number of a service and up to three values")
            number, args, first = self.constant(args[0]), args[1:], 1
        else:
            f = self.p.functions[name]
            if len(args) != len(f.params):
                self.fail(e, f"{name} needs {len(f.params)} values, not {len(args)}")
        for i in range(r):
            self.put(f"PUSH  R{i}")
        direct, extra = args[:4], args[4:]
        for x in extra:
            if any(k.kind == "call" for k in walk(x)):
                self.fail(x, "Only the first four values of a call may contain another call")
        if extra and any(k.kind == "call" for a in direct for k in walk(a)):
            for a in direct:
                self.value(a, 0)
                self.put("PUSH  R0")
            self.extras(name, extra, 0)
            for i in reversed(range(4)):
                self.put(f"POP   R{i}")
        else:
            self.extras(name, extra, 0)
            for i, a in enumerate(direct):
                self.value(a, first + i)
        if name == "sys":
            self.put(f"LOADI R0, {number}")
            self.put("INT   15")
        elif self.f.fast and self.inlinable(name):
            self.inline(name)
        else:
            self.put(f"CALL  F_{name}")
        if r:
            self.put(f"MOV   R{r}, R0")
        for i in reversed(range(r)):
            self.put(f"POP   R{i}")

    INLINE_MOST = 16                                  # instructions of an asm function that is put in place of its calls

    def inlinable(self, name: str) -> bool:
        """A short asm function that jumps only to its own labels can be copied where it is called.

        The values are in R0 to R3 as for a call, and the function may change only those, so the copy does exactly what
        the call did, without CALL and RET. The function itself stays in the program for anybody who jumps into it."""
        if name not in self.p.functions or self.p.functions[name].body.kind != "asm":
            return False
        if name not in self.inlined_ok:
            body = self.p.functions[name].body.value
            own = {m[1] for line in body if (m := re.match(r"\s*(\w+):", line))}
            last = re.sub(r"^\s*\w+:", "", body[-1]).strip()
            ok = len(body) <= self.INLINE_MOST and (last == "RET" or last.startswith("JMP"))      # it never runs on into the next
            for line in body:
                code = re.sub(r"^\s*\w+:", "", line).strip()
                word, _, rest = code.partition(" ")
                if word in ("PUSH", "POP", "CALL", "INT", "IRET"):
                    ok = False                       # nothing that uses the stack
                for n in re.findall(r"\b[A-Za-z_]\w*\b", rest):
                    if not (re.fullmatch(r"R[0-7]", n) or n.startswith("G_") or n in own):
                        ok = False                   # a jump into another function
            self.inlined_ok[name] = ok
        return self.inlined_ok[name]

    def inline(self, name: str) -> None:
        self.copies += 1
        body = self.p.functions[name].body.value
        own = {m[1] for line in body if (m := re.match(r"\s*(\w+):", line))}
        end, jumps = f"I{self.copies}_{name.upper()}", False
        self.put(f"; {name}() in place")
        for i, line in enumerate(body):
            for n in own:
                line = re.sub(rf"\b{n}\b", f"{n}_I{self.copies}", line)
            label, _, code = line.strip().rpartition(":") if re.match(r"\s*\w+:", line) else ("", "", line.strip())
            code = code.strip()
            if code == "RET":
                if i == len(body) - 1 and not label:
                    continue
                code, jumps = f"JMP   {end}", True
            if label:
                self.lines.append(f"{label}:")
            if code:
                self.put(code)
        if jumps:
            self.lines.append(f"{end}:")

    def extras(self, name: str, extra: list[Node], r: int) -> None:
        for i, x in enumerate(extra):
            self.put(f"STORE {self.register(x, r)}, [{self.cell(self.p.functions[name].params[4 + i], name)}]")

    def branch(self, e: Node, to: str, when: bool, r: int = 0) -> None:
        """Jump to a label if e is true (or false), else go on."""
        if e.kind == "not":
            return self.branch(e.kids[0], to, not when, r)
        if e.kind in ("and", "or"):
            if (e.kind == "or") == when:
                self.branch(e.kids[0], to, when, r)
                self.branch(e.kids[1], to, when, r)
            else:
                skip = self.label()
                self.branch(e.kids[0], skip, not when, r)
                self.branch(e.kids[1], to, when, r)
                self.place(skip)
            return
        if e.kind == "binary" and e.value in ("==", "!="):
            a, b = e.kids if self.constant(e.kids[0]) is None else e.kids[::-1]
            left, right = self.two(a, b, r)
            self.put(f"CMP   {left}, {right}")
            self.put(f"{'JZ ' if (e.value == '==') == when else 'JNZ'}   {to}")
            return
        if e.kind == "binary" and e.value in ("<", ">", "<=", ">="):
            a, b = e.kids
            if e.value in (">", "<="):
                a, b = b, a                                  # a > b is b < a, and a <= b is not (b < a)
            less = (e.value in ("<", ">")) == when
            number, other = self.constant(b), self.constant(a)
            if number == 0:                                  # the sign goes into C
                self.put(f"SHL   R{r}, {self.register(a, r)}, 1")
                self.put(f"{'JC ' if less else 'JNC'}   {to}")
                return
            # Adding 0x8000 turns the order of signed numbers into the order of unsigned ones, which C shows.
            if number is not None:
                self.put(f"ADD   R{r}, {self.register(a, r)}, 0x8000")
                self.put(f"CMP   R{r}, {number ^ 0x8000}")
            elif other is not None:
                self.put(f"ADD   R{r}, {self.register(b, r)}, 0x8000")
                if other == 0x7FFF:
                    self.put(f"CMP   R{r}, R{r}")                      # nothing is greater
                else:
                    self.put(f"CMP   R{r}, {((other + 1) & 0xFFFF) ^ 0x8000}")      # a < b is not (b < a + 1)
                    less = not less
            else:
                self.need(e, r + 1)
                left, right = self.two(a, b, r)
                if right == f"R{r}":                         # two() may have filled them in the other order
                    self.put(f"ADD   R{r}, {right}, 0x8000")
                    self.put(f"ADD   R{r + 1}, {left}, 0x8000")
                    left, right = f"R{r + 1}", f"R{r}"
                else:
                    self.put(f"ADD   R{r + 1}, {right}, 0x8000")
                    self.put(f"ADD   R{r}, {left}, 0x8000")
                    left, right = f"R{r}", f"R{r + 1}"
                self.put(f"CMP   {left}, {right}")
            self.put(f"{'JC ' if less else 'JNC'}   {to}")
            return
        number = self.constant(e)
        if number is not None:
            if bool(number) == when:
                self.put(f"JMP   {to}")
            return
        self.put(f"CMP   {self.register(e, r)}, 0")
        self.put(f"{'JNZ' if when else 'JZ '}   {to}")


def compile_vc(source: str, file: str = "program") -> str:
    """Translate a program to assembly, together with the library functions it uses."""
    parser = Parser()
    parser.used.add("core")
    core = (LIBRARY / "core.vc").read_text(encoding="utf-8")
    parser.read(core, "core.vc")
    parser.read(source, file)
    sources = {file: source.splitlines(), "core.vc": core.splitlines()}
    for name in parser.used:
        sources[f"{name}.vc"] = (LIBRARY / f"{name}.vc").read_text(encoding="utf-8").splitlines()
    head = "\n".join("; " + line[3:].strip() if line.startswith("//!") else "" for line in source.splitlines() if line.startswith("//!"))
    head = head.replace("; ", ";! ")
    return f"{head}\n; Translated from VC by v16/compiler.py\n\n" + Generator(parser, sources).program()
