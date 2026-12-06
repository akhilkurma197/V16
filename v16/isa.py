"""The V16 instruction set as data. See docs/ISA.md for the definition."""

from dataclasses import dataclass
from enum import Enum


class Form(Enum):
    NONE = "none"        # NOP, HALT, RET, IRET
    ALU3 = "alu3"        # ADD Rd, Ra, (Rb | imm)
    CMP = "cmp"          # CMP Ra, (Rb | imm)
    SHIFT = "shift"      # SHL Rd, [Ra,] n
    UNARY = "unary"      # NEG Rd [, Ra]
    REG = "reg"          # INC Rd, PUSH Rd
    MOVE = "move"        # MOV Rd, Ra
    LOADI = "loadi"      # LOADI Rd, imm
    MEMORY = "memory"    # LOAD Rd, [ea]
    JUMP = "jump"        # JMP target
    INT = "int"          # INT n


@dataclass(frozen=True)
class Op:
    name: str
    code: int
    form: Form
    usage: str


_TABLE = [
    ("NOP", 0x00, Form.NONE, "NOP"),
    ("HALT", 0x01, Form.NONE, "HALT"),
    ("INT", 0x02, Form.INT, "INT 1"),
    ("IRET", 0x03, Form.NONE, "IRET"),
    ("MOV", 0x08, Form.MOVE, "MOV R1, R2"),
    ("LOADI", 0x09, Form.LOADI, "LOADI R1, 25"),
    ("LOAD", 0x0A, Form.MEMORY, "LOAD R1, [100]"),
    ("STORE", 0x0B, Form.MEMORY, "STORE R1, [100]"),
    ("ADD", 0x10, Form.ALU3, "ADD R1, R2, R3"),
    ("SUB", 0x11, Form.ALU3, "SUB R1, R2, R3"),
    ("MUL", 0x12, Form.ALU3, "MUL R1, R2, R3"),
    ("DIV", 0x13, Form.ALU3, "DIV R1, R2, R3"),
    ("INC", 0x14, Form.REG, "INC R1"),
    ("DEC", 0x15, Form.REG, "DEC R1"),
    ("NEG", 0x16, Form.UNARY, "NEG R1"),
    ("MOD", 0x17, Form.ALU3, "MOD R1, R2, R3"),
    ("AND", 0x18, Form.ALU3, "AND R1, R2, R3"),
    ("OR", 0x19, Form.ALU3, "OR R1, R2, R3"),
    ("XOR", 0x1A, Form.ALU3, "XOR R1, R2, R3"),
    ("NOT", 0x1B, Form.UNARY, "NOT R1"),
    ("SHL", 0x1C, Form.SHIFT, "SHL R1, 1"),
    ("SHR", 0x1D, Form.SHIFT, "SHR R1, 1"),
    ("CMP", 0x20, Form.CMP, "CMP R1, R2"),
    ("JMP", 0x21, Form.JUMP, "JMP LOOP"),
    ("JZ", 0x22, Form.JUMP, "JZ END"),
    ("JNZ", 0x23, Form.JUMP, "JNZ LOOP"),
    ("JC", 0x24, Form.JUMP, "JC CARRY"),
    ("JN", 0x25, Form.JUMP, "JN NEGATIVE"),
    ("JO", 0x26, Form.JUMP, "JO OVERFLOW"),
    ("JNC", 0x27, Form.JUMP, "JNC LOOP"),
    ("PUSH", 0x28, Form.REG, "PUSH R1"),
    ("POP", 0x29, Form.REG, "POP R1"),
    ("CALL", 0x2A, Form.JUMP, "CALL FUNCTION"),
    ("RET", 0x2B, Form.NONE, "RET"),
]

OPS = {name: Op(name, code, form, usage) for name, code, form, usage in _TABLE}
BY_CODE = {op.code: op for op in OPS.values()}

MODE_DIRECT, MODE_REGISTER, MODE_INDEXED, MODE_STACK = range(4)

TEXT_BASE = 0x0100
DATA_BASE = 0x2000
STACK_TOP = 0xF000
MEMORY_SIZE = 0x10000

DISK_WORDS = 0x80000        # 2048 blocks of 256 words
SURFACES, SURFACE_WORDS = 8, 0x8000
APP_BASE = 0x4000         # where the monitor loads a program
APP_WORDS = 4096
UNITS = ("PICTURE", "TEXT", "KEYBOARD", "VIDEO", "TIMER", "SOUND", "DISK", "RANDOM", "IRQ", "SYSTEM",
         "MOUSE", "GRAPHICS", "BLITTER", "PANEL", "LINE", "SCENE", "MEMORY", "FRAMES")

FLAG_Z, FLAG_C, FLAG_N, FLAG_V = 1, 2, 4, 8

VECTOR_NAMES = {
    8: "Division by zero",
    9: "Invalid opcode",
    10: "Invalid memory access",
    11: "Stack overflow",
    12: "Stack underflow",
    13: "Device interrupt",
    14: "Front panel request",
}
DOUBLE_FAULT = 16


def encode(code: int, rd: int = 0, ra: int = 0, low: int = 0) -> int:
    """Pack the first instruction word; `low` is bits 3-0."""
    return code << 10 | rd << 7 | ra << 4 | low


def has_extension(word: int) -> bool:
    """True when the instruction starting with `word` is two words long."""
    op = BY_CODE.get(word >> 10)
    if op is None:
        return False
    if op.form in (Form.LOADI, Form.JUMP):
        return True
    if op.form in (Form.ALU3, Form.CMP):
        return bool(word & 1)
    if op.form is Form.MEMORY:
        return (word >> 2 & 3) != MODE_REGISTER
    return False


def disassemble(word: int, ext: int = 0) -> str:
    """Turn machine code back into assembly that re-encodes to the same words."""
    op = BY_CODE.get(word >> 10)
    if op is None:
        return f".word 0x{word:04X}"
    rd, ra, rb = word >> 7 & 7, word >> 4 & 7, word >> 1 & 7
    b = f"0x{ext:04X}" if word & 1 else f"R{rb}"
    match op.form:
        case Form.NONE:
            return op.name
        case Form.ALU3:
            return f"{op.name} R{rd}, R{ra}, {b}"
        case Form.CMP:
            return f"CMP R{ra}, {b}"
        case Form.SHIFT:
            return f"{op.name} R{rd}, R{ra}, {word & 15}"
        case Form.UNARY | Form.MOVE:
            return f"{op.name} R{rd}, R{ra}"
        case Form.REG:
            return f"{op.name} R{rd}"
        case Form.LOADI:
            return f"LOADI R{rd}, 0x{ext:04X}"
        case Form.JUMP:
            return f"{op.name} 0x{ext:04X}"
        case Form.INT:
            return f"INT {word & 15}"
        case Form.MEMORY:
            ea = (f"0x{ext:04X}", f"R{ra}", f"R{ra}+0x{ext:04X}", f"SP+0x{ext:04X}")
            return f"{op.name} R{rd}, [{ea[word >> 2 & 3]}]"
    raise AssertionError(op.form)
