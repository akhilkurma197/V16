"""Two-pass assembler for V16.

    source text -> tokenizer -> parser -> pass 1 (addresses, labels)
                                       -> pass 2 (machine code) -> Program

All errors in a file are collected, so the editor can mark every one at once.
"""

import re
from dataclasses import dataclass, field
from difflib import get_close_matches

from . import isa
from .isa import Form


class AsmError(Exception):
    def __init__(self, message: str, line: int = 0, start: int = 0, end: int = 0):
        super().__init__(message)
        self.message, self.line, self.start, self.end = message, line, start, end

    def as_dict(self) -> dict:
        return {"line": self.line, "start": self.start, "end": self.end, "message": self.message}


# ---------------------------------------------------------------- tokenizer

@dataclass(frozen=True)
class Token:
    kind: str      # number, string, name, directive, or the punctuation itself
    text: str
    value: object
    line: int
    start: int
    end: int

    def error(self, message: str) -> AsmError:
        return AsmError(message, self.line, self.start, self.end)


_TOKEN = re.compile(
    r"""(?P<space>\s+)
      | (?P<comment>;.*)
      | (?P<number>0[xX][0-9A-Fa-f]+\b|0[bB][01]+\b|\d+\b)
      | (?P<char>'(?:\\.|[^'\\])')
      | (?P<string>"(?:\\.|[^"\\])*")
      | (?P<name>[A-Za-z_]\w*)
      | (?P<directive>\.[A-Za-z]+)
      | (?P<punct>[\[\],:+\-#])
    """,
    re.VERBOSE,
)
_ESCAPES = {"n": "\n", "t": "\t", "0": "\0", "\\": "\\", "'": "'", '"': '"'}


def _unescape(text: str) -> str:
    return re.sub(r"\\(.)", lambda m: _ESCAPES.get(m[1], m[1]), text)


def tokenize(text: str, line: int) -> list[Token]:
    tokens, pos = [], 0
    while pos < len(text):
        m = _TOKEN.match(text, pos)
        if not m:
            word = re.match(r"\w+|.", text[pos:])[0]
            what = "number" if word[0].isdigit() else "character" if len(word) == 1 else "text"
            raise AsmError(f"Unrecognised {what} '{word}'", line, pos, pos + len(word))
        kind, raw = m.lastgroup, m[0]
        if kind not in ("space", "comment"):
            value = raw
            if kind == "number":
                base = {"0x": 16, "0b": 2}.get(raw[:2].lower(), 10)
                value = int(raw[2:] if base != 10 else raw, base)
            elif kind == "char":
                kind, value = "number", ord(_unescape(raw[1:-1]))
            elif kind == "string":
                value = _unescape(raw[1:-1])
            elif kind in ("name", "directive"):
                value = raw.upper()
            elif kind == "punct":
                kind = raw
            tokens.append(Token(kind, raw, value, line, pos, m.end()))
        pos = m.end()
    return tokens


# ---------------------------------------------------------------- parser

@dataclass
class Expr:
    """A sum of signed terms. Each term is a number or a symbol token."""
    terms: list[tuple[int, Token]]
    first: Token
    last: Token

    def error(self, message: str) -> AsmError:
        return AsmError(message, self.first.line, self.first.start, self.last.end)


@dataclass
class Reg:
    index: int
    token: Token


@dataclass
class Address:
    mode: int
    base: int
    offset: Expr | None


@dataclass
class Item:
    """One thing that occupies memory: an instruction or a data directive."""
    line: int
    address: int
    size: int                 # bytes
    section: str
    op: isa.Op | None = None
    word: int = 0
    ext: Expr | None = None
    data: list = field(default_factory=list)   # Expr or int


def _register(token: Token) -> int | None:
    m = re.fullmatch(r"R([0-7])", token.value) if token.kind == "name" else None
    return int(m[1]) if m else None


_RESERVED = set(isa.OPS) | {f"R{i}" for i in range(8)} | {"SP", "PC"}


class Parser:
    """Reads the operands of a single source line."""

    def __init__(self, tokens: list[Token], end: int, line: int):
        self.tokens, self.pos, self.end, self.line = tokens, 0, end, line

    def peek(self, kind: str | None = None) -> Token | None:
        token = self.tokens[self.pos] if self.pos < len(self.tokens) else None
        return token if token and (kind is None or token.kind == kind) else None

    def take(self, kind: str) -> Token | None:
        token = self.peek(kind)
        if token:
            self.pos += 1
        return token

    def fail(self, message: str) -> AsmError:
        token = self.peek()
        if token:
            return token.error(f"{message}, found '{token.text}'")
        return AsmError(f"{message}, but the line ends here", self.line, max(0, self.end - 1), self.end)

    def comma(self) -> None:
        if not self.take(","):
            raise self.fail("Expected ','")

    def finish(self) -> None:
        if self.peek():
            raise self.fail("Expected the end of the instruction")

    def register(self) -> Reg:
        token = self.peek("name")
        if token:
            index = _register(token)
            if index is not None:
                self.pos += 1
                return Reg(index, token)
            if re.fullmatch(r"R\d+", token.value):
                raise token.error(f"There is no register {token.text}; V16 has R0 to R7")
        raise self.fail("Expected a register (R0-R7)")

    def expression(self) -> Expr:
        self.take("#")
        terms, sign, first = [], 1, self.peek()
        if self.take("-"):
            sign = -1
        else:
            self.take("+")
        while True:
            token = self.take("number") or self.take("name")
            if not token:
                raise self.fail("Expected a number or label")
            if token.value in _RESERVED:
                raise token.error(f"'{token.text}' cannot be used as a value here")
            terms.append((sign, token))
            if self.take("+"):
                sign = 1
            elif self.take("-"):
                sign = -1
            else:
                return Expr(terms, first, token)

    def register_or_value(self) -> Reg | Expr:
        token = self.peek("name")
        return self.register() if token and re.fullmatch(r"R\d+", token.value) else self.expression()

    def address(self) -> Address:
        if not self.take("["):
            raise self.fail("Expected a memory address in brackets, such as [100] or [R2]")
        token = self.peek("name")
        base, mode = 0, isa.MODE_DIRECT
        if token and token.value == "SP":
            self.pos += 1
            mode = isa.MODE_STACK
        elif token and re.fullmatch(r"R\d+", token.value):
            base, mode = self.register().index, isa.MODE_REGISTER
        offset = None
        if mode == isa.MODE_DIRECT:
            offset = self.expression()
        elif self.peek("+") or self.peek("-"):
            offset = self.expression()
            if mode == isa.MODE_REGISTER:
                mode = isa.MODE_INDEXED
        if not self.take("]"):
            raise self.fail("Expected ']'")
        return Address(mode, base, offset)


# ---------------------------------------------------------------- program

@dataclass
class Row:
    """One line of the machine-code listing."""
    address: int
    words: list[int]
    line: int
    source: str
    kind: str      # code or data


@dataclass
class Program:
    rows: list[Row] = field(default_factory=list)
    symbols: dict[str, int] = field(default_factory=dict)
    vectors: dict[int, int] = field(default_factory=dict)
    errors: list[AsmError] = field(default_factory=list)
    meta: dict = field(default_factory=lambda: {"title": "", "about": "", "expect": []})

    @property
    def entry(self) -> int:
        return min((r.address for r in self.rows if r.kind == "code"), default=isa.TEXT_BASE)

    @property
    def ok(self) -> bool:
        return not self.errors


class Assembler:
    def __init__(self, source: str, text: int = isa.TEXT_BASE, data: int = isa.DATA_BASE):
        self.lines = source.splitlines()
        self.program = Program()
        self.items: list[Item] = []
        self.vectors: list[tuple[Token, Expr, Expr]] = []
        self.cursor = {"text": text, "data": data}
        self.section = "text"

    def run(self) -> Program:
        for number, text in enumerate(self.lines, 1):
            try:
                self._read_meta(text, number)
                self._first_pass(text, number)
            except AsmError as error:
                self.program.errors.append(error)
        self._second_pass()
        self.program.errors.sort(key=lambda e: (e.line, e.start))
        return self.program

    # -- pass 1: sizes, addresses and labels

    def _first_pass(self, text: str, number: int) -> None:
        parser = Parser(tokenize(text, number), len(text.split(";")[0].rstrip()), number)
        tokens = parser.tokens
        while len(tokens) > parser.pos + 1 and tokens[parser.pos].kind == "name" \
                and tokens[parser.pos + 1].kind == ":":
            self._define(tokens[parser.pos], self.cursor[self.section])
            parser.pos += 2
        head = parser.peek()
        if not head:
            return
        parser.pos += 1
        if head.kind == "directive":
            self._directive(head, parser)
        elif head.kind == "name":
            self._instruction(head, parser)
        else:
            raise head.error(f"Expected an instruction, label or directive, found '{head.text}'")

    def _define(self, token: Token, value: int) -> None:
        if token.value in _RESERVED:
            raise token.error(f"'{token.text}' is reserved and cannot be used as a label")
        if token.value in self.program.symbols:
            raise token.error(f"'{token.text}' is already defined")
        self.program.symbols[token.value] = value

    def _emit(self, item: Item, where: Token) -> None:
        if item.address + item.size > isa.MEMORY_SIZE:
            raise where.error("This goes past the end of the 64 KB memory")
        self.items.append(item)
        self.cursor[self.section] = item.address + item.size

    def _directive(self, head: Token, p: Parser) -> None:
        here = self.cursor[self.section]
        data: list = []
        match head.value:
            case ".TEXT" | ".DATA":
                self.section = head.value[1:].lower()
                p.finish()
                return
            case ".ORG":
                expr = p.expression()
                p.finish()
                address = self._value(expr, 0, 0xFFFF)
                if address % 2:
                    raise expr.error("The address must be even, because V16 memory is made of 16-bit words")
                self.cursor[self.section] = address
                return
            case ".EQU":
                name = p.take("name")
                if not name:
                    raise p.fail("Expected a constant name")
                p.comma()
                expr = p.expression()
                p.finish()
                self._define(name, self._value(expr))
                return
            case ".VECTOR":
                number = p.expression()
                p.comma()
                target = p.expression()
                p.finish()
                self.vectors.append((head, number, target))
                return
            case ".WORD":
                data.append(p.expression())
                while p.take(","):
                    data.append(p.expression())
            case ".SPACE":
                expr = p.expression()
                data = [0] * self._value(expr, 1, 0x8000)
            case ".STRING":
                text = p.take("string")
                if not text:
                    raise p.fail('Expected text in double quotes')
                if any(ord(c) > 0xFFFF for c in text.value):
                    raise text.error("A character in this text does not fit in 16 bits")
                data = [ord(c) for c in text.value] + [0]
            case _:
                known = [".text", ".data", ".org", ".word", ".space", ".string", ".equ", ".vector"]
                raise head.error(f"Unknown directive '{head.text}'" + _suggest(head.text.lower(), known))
        p.finish()
        self._emit(Item(head.line, here, 2 * len(data), self.section, data=data), head)

    def _instruction(self, head: Token, p: Parser) -> None:
        op = isa.OPS.get(head.value)
        if not op:
            if p.peek() is None and not head.value.startswith("R"):
                hint = _suggest(head.value, isa.OPS) or ". If it is a label, add ':' after it"
            else:
                hint = _suggest(head.value, isa.OPS)
            raise head.error(f"Unknown instruction '{head.text}'{hint}")
        try:
            word, ext = self._operands(op, p)
            p.finish()
        except AsmError as error:
            if "Example:" not in error.message:
                error.message += f". Example: {op.usage}"
            # Reserve the space anyway so later labels keep sensible addresses.
            self.cursor[self.section] += 2
            raise
        size = 4 if ext is not None else 2
        self._emit(Item(head.line, self.cursor[self.section], size, self.section, op, word, ext), head)

    def _operands(self, op: isa.Op, p: Parser) -> tuple[int, Expr | None]:
        match op.form:
            case Form.NONE:
                return isa.encode(op.code), None
            case Form.INT:
                vector = self._value(p.expression(), 0, 15)
                return isa.encode(op.code, low=vector), None
            case Form.REG:
                return isa.encode(op.code, p.register().index), None
            case Form.MOVE:
                rd = p.register()
                p.comma()
                return isa.encode(op.code, rd.index, p.register().index), None
            case Form.LOADI:
                rd = p.register()
                p.comma()
                return isa.encode(op.code, rd.index), p.expression()
            case Form.JUMP:
                return isa.encode(op.code), p.expression()
            case Form.UNARY:
                rd = ra = p.register()
                if p.take(","):
                    ra = p.register()
                return isa.encode(op.code, rd.index, ra.index), None
            case Form.CMP:
                ra = p.register()
                p.comma()
                return self._with_b(op, 0, ra.index, p.register_or_value())
            case Form.ALU3:
                rd = p.register()
                p.comma()
                b = p.register_or_value()
                if not p.peek(","):
                    return self._with_b(op, rd.index, rd.index, b)
                if not isinstance(b, Reg):
                    raise b.error("The first source must be a register")
                p.comma()
                return self._with_b(op, rd.index, b.index, p.register_or_value())
            case Form.SHIFT:
                rd = ra = p.register()
                p.comma()
                if p.peek("name") and _register(p.peek("name")) is not None:
                    ra = p.register()
                    if not p.peek(","):
                        raise ra.token.error("The shift count must be a number from 0 to 15")
                    p.comma()
                count = self._value(p.expression(), 0, 15)
                return isa.encode(op.code, rd.index, ra.index, count), None
            case Form.MEMORY:
                rd = p.register()
                p.comma()
                a = p.address()
                ext = a.offset
                if a.mode == isa.MODE_STACK and ext is None:
                    zero = Token("number", "0", 0, p.line, 0, 0)
                    ext = Expr([(1, zero)], zero, zero)
                return isa.encode(op.code, rd.index, a.base, a.mode << 2), ext
        raise AssertionError(op.form)

    @staticmethod
    def _with_b(op: isa.Op, rd: int, ra: int, b: Reg | Expr) -> tuple[int, Expr | None]:
        if isinstance(b, Reg):
            return isa.encode(op.code, rd, ra, b.index << 1), None
        return isa.encode(op.code, rd, ra, 1), b

    # -- pass 2: machine code

    def _second_pass(self) -> None:
        program = self.program
        for item in self.items:
            try:
                if item.op:
                    words = [item.word]
                    if item.ext is not None:
                        target = self._value(item.ext)
                        if item.op.form is Form.JUMP and target % 2:
                            raise item.ext.error("A jump target must be an even address")
                        words.append(target)
                else:
                    words = [v if isinstance(v, int) else self._value(v) for v in item.data]
            except AsmError as error:
                program.errors.append(error)
                continue
            source = self.lines[item.line - 1].split(";")[0] if item.op else self.lines[item.line - 1]
            source = re.sub(r"^\s*(\w+\s*:\s*)+", "", source).strip()
            kind = "code" if item.section == "text" else "data"
            program.rows.append(Row(item.address, words, item.line, source, kind))
        for head, number, target in self.vectors:
            try:
                program.vectors[self._value(number, 0, 15)] = self._value(target, 0, 0xFFFE)
            except AsmError as error:
                program.errors.append(error)
        program.rows.sort(key=lambda r: r.address)
        self._check_layout()

    def _check_layout(self) -> None:
        previous = None
        for row in self.program.rows:
            if previous and row.address < previous.address + 2 * len(previous.words):
                self.program.errors.append(AsmError(
                    f"This overlaps the code or data from line {previous.line} at address 0x{row.address:04X}",
                    row.line, 0, len(self.lines[row.line - 1])))
            if row.kind == "code" and row.address < 0x20:
                self.program.errors.append(AsmError(
                    "Code cannot be placed in the vector table (0x0000-0x001F)",
                    row.line, 0, len(self.lines[row.line - 1])))
            previous = row
        if not self.program.errors and not any(r.kind == "code" for r in self.program.rows):
            self.program.errors.append(AsmError("The program has no instructions", max(1, len(self.lines))))

    def _value(self, expr: Expr, low: int = -0x8000, high: int = 0xFFFF) -> int:
        total = 0
        for sign, token in expr.terms:
            if token.kind == "number":
                total += sign * token.value
            elif token.value in self.program.symbols:
                total += sign * self.program.symbols[token.value]
            else:
                raise token.error(
                    f"'{token.text}' is not defined" + _suggest(token.value, self.program.symbols))
        if not low <= total <= high:
            raise expr.error(f"{total} is out of range; it must be between {low} and {high}")
        return total & 0xFFFF

    # -- ';!' comments

    def _read_meta(self, text: str, number: int) -> None:
        m = re.match(r"\s*;!\s*(title|about|expect)\s*:\s*(.+)", text, re.IGNORECASE)
        if not m:
            return
        key, value = m[1].lower(), m[2].strip()
        meta = self.program.meta
        if key == "title":
            meta["title"] = value
        elif key == "about":
            meta["about"] = f"{meta['about']} {value}".strip()
        else:
            for part in value.split(","):
                e = re.fullmatch(r"\s*(R[0-7]|\[\s*\w+\s*\])\s*=\s*(-?\w+)\s*", part, re.IGNORECASE)
                try:
                    target = e[1].upper()
                    if target[0] == "[":
                        target = int(target[1:-1], 0)
                    meta["expect"].append({"target": target, "value": int(e[2], 0) & 0xFFFF})
                except (TypeError, ValueError):
                    raise AsmError("Write expected results as 'R3 = 30' or '[0x64] = 500'",
                                   number, 0, len(text)) from None


def _suggest(word: str, options) -> str:
    close = get_close_matches(word, list(options), 1, 0.6)
    return f". Did you mean '{close[0]}'?" if close else ""


def assemble(source: str, text: int = isa.TEXT_BASE, data: int = isa.DATA_BASE) -> Program:
    return Assembler(source, text, data).run()
