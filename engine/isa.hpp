// V16 opcodes, flags and memory map. Mirrors docs/ISA.md and v16/isa.py;
// tests/test_engine.py checks that the two opcode tables agree.
#pragma once
#include <cstdint>

namespace v16 {

using u8 = std::uint8_t;
using u16 = std::uint16_t;
using i16 = std::int16_t;
using u32 = std::uint32_t;
using u64 = std::uint64_t;

enum Op : u8 {
    NOP = 0x00, HALT, INT, IRET,
    MOV = 0x08, LOADI, LOAD, STORE,
    ADD = 0x10, SUB, MUL, DIV, INC, DEC, NEG, MOD,
    AND = 0x18, OR, XOR, NOT, SHL, SHR,
    CMP = 0x20, JMP, JZ, JNZ, JC, JN, JO, JNC,
    PUSH = 0x28, POP, CALL, RET,
};

inline bool is_valid(u8 op) {
    return op <= IRET || (op >= MOV && op <= STORE) || (op >= ADD && op <= SHR) ||
           (op >= CMP && op <= RET);
}

enum Flag : u16 { Z = 1, C = 2, N = 4, V = 8 };

enum Mode : u8 { DIRECT, REGISTER, INDEXED, STACK };

enum Vector : u16 {
    VEC_DIV_ZERO = 8, VEC_BAD_OPCODE, VEC_BAD_MEMORY, VEC_STACK_OVERFLOW, VEC_STACK_UNDERFLOW,
    VEC_DEVICE,          // taken between instructions when an enabled device asks (devices.hpp)
    VEC_PANEL,           // the same for a request of the front panel
    DOUBLE_FAULT = 16,
};

constexpr u16 TEXT_BASE = 0x0100;
constexpr u16 STACK_TOP = 0xF000;
constexpr u16 STACK_LIMIT = 0xEC00;
constexpr u16 TRAP_LIMIT = 0xEBC0;   // trap entry may go this far below STACK_LIMIT

}  // namespace v16
