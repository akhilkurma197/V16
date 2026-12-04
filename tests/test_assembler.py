import random

import pytest

from v16 import isa
from v16.assembler import assemble
from v16.isa import Form


def words(source):
    program = assemble(source)
    assert program.ok, [e.as_dict() for e in program.errors]
    return [w for row in program.rows for w in row.words]


def error(source):
    program = assemble(source)
    assert program.errors, "expected an error"
    return program.errors[0]


def test_hand_encoded_instructions():
    # Worked out by hand from the formats in docs/ISA.md
    assert words("ADD R3, R1, R2") == [0b010000_011_001_010_0]
    assert words("ADD R3, R1, 500") == [0b010000_011_001_000_1, 500]
    assert words("LOADI R1, 25") == [0b001001_001_000_0000, 25]
    assert words("LOAD R1, [100]") == [0b001010_001_000_00_00, 100]
    assert words("STORE R1, [R2]") == [0b001011_001_010_01_00]
    assert words("LOAD R1, [R2-2]") == [0b001010_001_010_10_00, 0xFFFE]
    assert words("LOAD R1, [SP]") == [0b001010_001_000_11_00, 0]
    assert words("SHL R1, 4") == [0b011100_001_001_0100]
    assert words("INT 1\nHALT") == [0b000010_000_000_0001, 0b000001_000_000_0000]


def test_labels_resolve_forwards_and_backwards():
    program = assemble("JMP END\nBACK: NOP\nEND: JMP BACK")
    assert program.symbols == {"BACK": 0x104, "END": 0x106}
    assert [r.words[1] for r in program.rows if len(r.words) == 2] == [0x106, 0x104]


def test_shorthand_and_case():
    assert words("add r1, r2") == words("ADD R1, R1, R2")
    assert words("SUB R1, #5") == words("SUB R1, R1, 5")


def test_data_directives_and_meta():
    program = assemble(""";! title: T
;! expect: R1 = -1, [0x64] = 5
HALT
.data
A: .word 1, A+2, 'A', -1
S: .string "hi"
.equ N, 3
B: .space N
C:""")
    assert program.ok
    data = [w for r in program.rows if r.kind == "data" for w in r.words]
    assert data == [1, 0x2002, 65, 0xFFFF, 104, 105, 0, 0, 0, 0]
    assert program.symbols["C"] == 0x2014
    assert program.meta["expect"] == [{"target": "R1", "value": 0xFFFF}, {"target": 0x64, "value": 5}]


@pytest.mark.parametrize("source, text, where", [
    ("ADDD R1, R2, R3", "Did you mean 'ADD'", (0, 4)),
    ("ADD R1, R9, R2", "no register R9", (8, 10)),
    ("ADD R1 R2", "Expected ','", (7, 9)),
    ("LOADI R1, 70000", "out of range", (10, 15)),
    ("JMP NOWHERE", "not defined", (4, 11)),
    ("SHL R1, 16", "out of range", (8, 10)),
    ("LOAD R1, 100", "brackets", (9, 12)),
    ("INT 16", "out of range", (4, 6)),
    ("MOV R1, 5", "Expected a register", (8, 9)),
    ("HALT R1", "Expected the end", (5, 7)),
    ("ADD: HALT", "reserved", (0, 3)),
    ("JMP 0x101", "even", (4, 9)),
    ("LOADI R1, 12abc", "Unrecognised number", (10, 15)),
    ("LOADI R1,", "line ends here", None),
    ("MOV R1, @", "Unrecognised character", (8, 9)),
])
def test_errors_point_at_the_problem(source, text, where):
    e = error(source)
    assert text in e.message
    assert e.line == 1
    if where:
        assert (e.start, e.end) == where


def test_all_errors_are_reported_together():
    program = assemble("FOO\nHALT\nADD R1\nX: HALT\nX: HALT")
    assert [e.line for e in program.errors] == [1, 3, 5]


def test_layout_errors():
    assert "overlaps" in error("HALT\n.org 0x100\nHALT").message
    assert "no instructions" in error("; nothing here").message
    assert "past the end" in error(".org 0xFFFE\nLOADI R1, 5").message
    assert "vector table" in error(".org 0x10\nHALT").message


def test_disassembler_round_trip():
    rng = random.Random(16)
    for op in isa.OPS.values():
        for _ in range(50):
            rd, ra, rb, ext = rng.randrange(8), rng.randrange(8), rng.randrange(8), rng.randrange(0, 0x10000, 2)
            m = rng.randrange(2)
            word = {
                Form.NONE: isa.encode(op.code),
                Form.INT: isa.encode(op.code, low=rng.randrange(16)),
                Form.REG: isa.encode(op.code, rd),
                Form.MOVE: isa.encode(op.code, rd, ra),
                Form.UNARY: isa.encode(op.code, rd, ra),
                Form.LOADI: isa.encode(op.code, rd),
                Form.JUMP: isa.encode(op.code),
                Form.SHIFT: isa.encode(op.code, rd, ra, rng.randrange(16)),
                Form.ALU3: isa.encode(op.code, rd, ra, 1 if m else rb << 1),
                Form.CMP: isa.encode(op.code, 0, ra, 1 if m else rb << 1),
                Form.MEMORY: None,
            }[op.form]
            if word is None:
                mode = rng.randrange(4)
                word = isa.encode(op.code, rd, ra if mode in (1, 2) else 0, mode << 2)
            expected = [word, ext] if isa.has_extension(word) else [word]
            assert words(isa.disassemble(word, ext)) == expected
