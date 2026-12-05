"""The assembler that runs on the V16 (apps/os/asm.vc) writes what the one on the laptop writes, word for word."""

import random
import re
from pathlib import Path

import pytest

from computer import TERMINAL, Computer
from v16 import isa, system

ROOT = Path(__file__).resolve().parent.parent


def asm(source, name="T", most=600):
    """Types ASM. Returns what it printed and the words of the program, or None."""
    disk = Computer(boot=False).disk
    disk.put(f"/{name}.ASM", [ord(x) for x in source])
    c = Computer(disk.words)
    c.open(TERMINAL)
    c.command(f"asm {name}.ASM")
    for _ in range(most):
        if c.text().endswith(">") and c.running == "TERMINAL.APP":
            e = c.disk.find(f"/{name}.APP")
            return c.text(), c.disk.content(e) if e else None
        c.run(500)
    raise AssertionError(c.text())


def same(source, name="T"):
    want = system.build(source, name, False)
    assert want.program.ok, want.program.errors[:3]
    said, got = asm(source, name)
    assert got is not None, said
    assert got == want.words, next((i, a, b) for i, (a, b) in enumerate(zip(got + [None], want.words + [None])) if a != b)


CLASSIC = [p for p in sorted((ROOT / "apps").glob("*.asm"))]


@pytest.mark.parametrize("path", CLASSIC, ids=lambda p: p.stem)
def test_programs_of_the_project(path):
    source = path.read_text(encoding="utf-8")
    if re.search(r"^\s*\.(org|vector)", source, re.M | re.I):
        said, got = asm(source)
        assert "cannot use this" in said and got is None
    else:
        same(source)


def test_examples_of_the_documents():
    for source in re.findall(r"```asm\n(.*?)```", (ROOT / "docs" / "SYSTEM.md").read_text(encoding="utf-8"), re.S):
        same(source)


def test_first_program_of_studio():
    studio = (ROOT / "ui" / "src" / "desktop" / "Studio.tsx").read_text(encoding="utf-8")
    same(re.search(r"FIRST_ASM = `(.*?)`", studio, re.S)[1].replace("\\\\", "\\"))


def every_form():
    """Every instruction with every kind of operand."""
    values = ["5", "-1", "0xFFFF", "#0b101", "'a'", "' '", r"'\n'", r"'\''", "HERE", "THERE+2", "there - here", "N-1+2", "-N"]
    for op in isa.OPS.values():
        match op.form.name:
            case "NONE":
                yield op.name
            case "INT":
                yield from (f"{op.name} {n}" for n in (0, 15, "N"))
            case "REG":
                yield from (f"{op.name} R{n}" for n in range(8))
            case "MOVE":
                yield from (f"{op.name} R{n}, r{7 - n}" for n in range(8))
            case "LOADI":
                yield from (f"{op.name} R{n % 8}, {v}" for n, v in enumerate(values))
            case "JUMP":
                yield from (f"{op.name} {v}" for v in ("HERE", "here+4", "0x4000", "START"))
            case "UNARY":
                yield from (f"{op.name} R3", f"{op.name} R3, R5")
            case "CMP":
                yield from (f"{op.name} R{n % 8}, {v}" for n, v in enumerate(["R1", "R7", *values]))
            case "ALU3":
                yield from (f"{op.name} R{n % 8},{v}" for n, v in enumerate(["R1", "R7", *values]))
                yield from (f"{op.name} R{n % 8},R{n * 3 % 8} , {v}" for n, v in enumerate(["R1", "R7", *values]))
            case "SHIFT":
                yield from (f"{op.name} R2, 0", f"{op.name} R2, 15", f"{op.name} R2, R6, N")
            case "MEMORY":
                yield from (f"{op.name} R4, [{a}]" for a in ("THERE", "100", "0xF800+2", "R0", "R7", " R3 ", "R3+4", "R3 - 2", "R3+THERE-2",
                                                              "SP", "SP+6", "sp - N", "-2"))
            case other:
                raise AssertionError(other)


def test_every_instruction_with_every_operand():
    lines = list(every_form())
    assert {line.split()[0] for line in lines} == set(isa.OPS)
    same("\n".join([";! title: All", ".equ N, 3", "START: HERE: NOP", *lines, ".data", "THERE: .word 1, HERE, THERE, N, -1", '.string "a;\\"b\\\\\\t:"',
                    "ROOM: .space 7", ".word 2", ".text", "LAST: HALT", ".data", ".word LAST, ROOM-THERE", ".space 40"]))


@pytest.mark.parametrize("seed", range(6))
def test_random_programs(seed):
    r = random.Random(seed)
    forms = list(every_form())
    names = [r.choice("ABCXYZ_") + "".join(r.choice("abcXYZ019_") for _ in range(r.randrange(2, 24))) for _ in range(40)]
    names = list({n.upper(): n for n in names}.values())
    out = [".equ N, 7", f";! title: {'Seven' * r.randrange(1, 5)}", f";! flags: {r.choice(['console', 'ask', 'console, ask', 'none'])}", "START: HERE:",
           "NOP ; a remark", ".data", "THERE:", ".text"]
    todo, data = list(names), False
    for _ in range(300):
        what = r.random()
        if todo and what < 0.15:
            out.append(todo.pop() + ":")
        elif what < 0.2:
            data = not data
            out.append(".data" if data else ".text")
        elif data:
            out.append(r.choice([f".word {r.randrange(65536)}, {r.choice(names)}", f".space {r.randrange(1, 30)}", '.string "Hello; you"', f"\t.word -{r.randrange(9)}"]))
        elif what < 0.4:
            out.append(f"  LOADI R{r.randrange(8)}, {r.choice(names)} {r.choice('+-')} {r.randrange(99)}")
        elif what < 0.5:
            out.append("")
        else:
            out.append("  " * r.randrange(3) + r.choice(forms))
    out += [".text", *(n + ":" for n in todo), "HALT"]
    same("\n".join(out))


@pytest.mark.parametrize("line, message", [
    ("MOVE R1, R2", "MOVE is no instruction"), ("JMP NOWHERE", "NOWHERE is not defined"), ("MOV R1", "Expected a comma"),
    ("ADD R1, R9", "R9 is not defined"), ("MOV R1, 5", "Expected a register"), ("LOADI R1, 70000", "at most 16 bits"), ("LOADI R1, 0x1G", "no number"),
    ("LOADI R1, 0xFFFF+1", "does not fit"), ("JMP 0x4001", "even address"), ("NOP NOP", "too much for one line"), ("LOAD R1, 5", "brackets"),
    ("LOAD R1, [R2", "Expected ]"), ("INT 16", "too big"), ("SHL R1, 16", "too big"), ("ADD: NOP", "ADD is reserved"), ("A: NOP", "A is already defined"),
    ('.string "a', 'is missing'), (".space 0", "does not fit"), (".org 0x5000", "cannot use this"), ("LOADI R1, 'a", "is missing"), (".word", "Expected a number"),
    (".space LATER", "LATER is not defined"), ("LOADI R1, R2", "cannot be used as a value"), ("X" * 41 + ": NOP", "too long"), ("NOP" + " " * 260 + ".", "too long"),
    ("?", "Expected an instruction"), (".space 20000\n.space 20000", "21,984 words")])
def test_mistakes_are_reported_with_their_line(line, message):
    """The assembler on the laptop refuses the same programs, except for the limits on lengths and .org."""
    source = f";! title: Wrong\nA: NOP\n\n{line}\nLATER: HALT\n"
    if "too long" not in message and ".org" not in line:
        assert not system.build(source, "T", False).program.ok
    said, got = asm(source)
    said = said.replace("\n", "")
    assert "Line 4: " in said or "Line 5: " in said and "21,984 words" in message, said
    assert message in said and "1 mistake. Nothing was written" in said, said
    assert got is None


def test_the_result_runs():
    disk = Computer(boot=False).disk
    disk.put("/HELLO.ASM", [ord(x) for x in ';! title: Hello\n;! flags: console\nLOADI R1, TEXT\nLOADI R0, 2\nINT 15\nLOADI R0, 0\nLOADI R1, 0\nINT 15\n.data\nTEXT: .string "Made here"\n'])
    c = Computer(disk.words)
    c.open(TERMINAL)
    c.command("asm hello", 1500)
    assert "HELLO.APP: " in c.text()
    c.command("hello", 500)
    assert "Made here" in c.text()
    c.command("asm nothing", 800)
    assert "There is no such file" in c.text()
    c.command("asm hello /temp/hi.app", 1500)
    assert c.content("/TEMP/HI.APP") == c.content("/HELLO.APP")
