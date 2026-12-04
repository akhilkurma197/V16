// Arithmetic Logic Unit: a pure function from (operation, A, B) to (result, flags).
#pragma once
#include "isa.hpp"

namespace v16 {

struct AluResult {
    u16 value;
    u16 flags;
};

inline u16 zero_negative(u16 r) {
    return (r == 0 ? Z : 0) | (r & 0x8000 ? N : 0);
}

inline AluResult add(u16 a, u16 b) {
    const u32 wide = u32(a) + b;
    const u16 r = u16(wide);
    u16 f = zero_negative(r);
    if (wide > 0xFFFF) f |= C;
    if (~(a ^ b) & (a ^ r) & 0x8000) f |= V;   // same-sign inputs, different-sign result
    return {r, f};
}

inline AluResult subtract(u16 a, u16 b) {
    const u16 r = u16(a - b);
    u16 f = zero_negative(r);
    if (a < b) f |= C;                         // borrow
    if ((a ^ b) & (a ^ r) & 0x8000) f |= V;
    return {r, f};
}

inline AluResult multiply(u16 a, u16 b) {
    const u32 wide = u32(a) * b;
    const std::int32_t product = std::int32_t(std::int16_t(a)) * std::int16_t(b);
    const u16 r = u16(wide);
    u16 f = zero_negative(r);
    if (wide > 0xFFFF) f |= C;
    if (product != std::int16_t(r)) f |= V;
    return {r, f};
}

// DIV and MOD require b != 0; the CPU traps before calling the ALU otherwise.
inline AluResult alu(u8 op, u16 a, u16 b) {
    u16 r = 0, carry = 0;
    switch (op) {
        case ADD: case INC: return add(a, b);
        case SUB: case DEC: case CMP: case NEG: return subtract(a, b);
        case MUL: return multiply(a, b);
        case DIV: r = a / b; break;
        case MOD: r = a % b; break;
        case AND: r = a & b; break;
        case OR:  r = a | b; break;
        case XOR: r = a ^ b; break;
        case NOT: r = ~a; break;
        case SHL:
            r = u16(a << b);
            if (b && (a >> (16 - b) & 1)) carry = C;
            break;
        case SHR:
            r = a >> b;
            if (b && (a >> (b - 1) & 1)) carry = C;
            break;
    }
    return {r, u16(zero_negative(r) | carry)};
}

inline u16 alu_cycles(u8 op) {
    return op == MUL ? 4 : (op == DIV || op == MOD) ? 12 : 1;
}

}  // namespace v16
