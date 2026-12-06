// The memory mapper (docs/MEMORY_BANKS.md). The CPU's addresses stay 16 bits; between the CPU and the RAM the mapper
// turns the logical frame (A15-A12) into one of up to 4,096 physical frames of 4 KB (a 12-bit frame number, 16 MB).
// 4 MB are installed: frames 0 to FRAMES - 1. A RAM address is the frame and A11-A0, 22 bits with 4 MB.
// The gate-level mapper (make_memory_mapper in circuits.cpp) must give the same frame and the same refusals for every
// input; tests/test_banks.py checks them.
#pragma once
#include "isa.hpp"

namespace v16 {

constexpr u32 FRAME_BYTES = 0x1000;
constexpr u32 FRAMES = 1024;                             // installed: 4 MB. The mapper reaches 4,096 (16 MB)
constexpr u32 FRAME_LIMIT = 4096;                        // what a 12-bit frame number can name
constexpr u32 RAM_BYTES = FRAMES * FRAME_BYTES;          // 4 MB of RAM: 2,097,152 words
constexpr u32 VIDEO_AT = RAM_BYTES;                      // picture and text memory (0xF000-0xFFFF) are kept after
constexpr u32 STORAGE_BYTES = RAM_BYTES + 0x1000;        // the RAM in the engine's array: they are not RAM
constexpr u32 DEVICE_FRAME = 0x10000;                    // frame_of() for 0xF000-0xFFFF: not a frame of RAM
constexpr u32 NOWHERE = STORAGE_BYTES;                   // physical() of a frame that is not installed
constexpr u16 FIRST_BANK = 16;                           // BANK_BASE after reset
constexpr u16 KERNEL_CODE_END = 0x2000;                  // instructions fetched below this are kernel code
constexpr u16 CLEAR_CYCLES = 2 + FRAME_BYTES / 2 / 4;    // a CLEAR writes 2,048 words, four in a cycle: 514

// The MEMORY registers (0xF8E0-0xF8EE); FRAMES and CLEAR are the next block (0xF8F0, 0xF8F2).
enum MemoryRegister : int { MAP_AT, MAP_DATA, BANK_BASE, BANK_COUNT, WINDOW, WINDOW_B, KERNEL_FRAME, CONTROL };
enum : u16 { KERNEL_WINDOW = 1, SECOND_WINDOW = 2 };    // the bits of CONTROL

struct Banks {
    u16 map[16] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15};    // physical frame of logical frames 4-14
    u16 map_at = 0, base = FIRST_BANK, count = 1, window = 0, window_b = 0, kernel_frame = 0, control = 0;
};

inline bool kernel_code(u16 pc) { return pc < KERNEL_CODE_END; }

// The frame each logical frame shows: fixed for 0, 1 and 3; window A at 2, the kernel's frame while the kernel window
// is on; the map for 4-14, window B at 13 if it is on. A window's frame is BANK_BASE + its bank: 13 bits, so a sum past
// 4,095 is a frame that does not exist.
inline u32 frame_of(u16 address, const Banks& b) {
    const u32 f = address >> 12;
    if (f == 15) return DEVICE_FRAME;
    if (f == 2) return b.control & KERNEL_WINDOW ? b.kernel_frame : (u32(b.base) + (b.window & 0xFFF)) & 0x1FFF;
    if (f == 13 && b.control & SECOND_WINDOW) return (u32(b.base) + (b.window_b & 0xFFF)) & 0x1FFF;
    if (f >= 4) return b.map[f];
    return f;
}

inline bool missing(u32 frame) { return frame != DEVICE_FRAME && frame >= FRAMES; }

// Every stack and trap address (TRAP_LIMIT 0xEBC0 to STACK_TOP 0xF000) lies in logical frame 14.
static_assert(TRAP_LIMIT >> 12 == 14 && (STACK_TOP - 2) >> 12 == 14, "the stack must lie in logical frame 14");
inline bool stack_missing(const Banks& b) { return missing(b.map[14]); }

// Where a logical address is in the engine's storage: a RAM address, video memory after the RAM, or NOWHERE.
inline u32 physical(u16 address, const Banks& b) {
    const u32 f = frame_of(address, b);
    if (f == DEVICE_FRAME) return VIDEO_AT + (address & 0xFFF);
    return missing(f) ? NOWHERE : f << 12 | (address & 0xFFF);
}

// A window whose bank is not below BANK_COUNT.
inline bool outside(u16 address, const Banks& b) {
    const u32 f = address >> 12;
    if (f == 2 && !(b.control & KERNEL_WINDOW)) return b.window >= b.count;
    return f == 13 && b.control & SECOND_WINDOW && b.window_b >= b.count;
}

// The registers only kernel code may store to: all of MEMORY but WINDOW and WINDOW_B, and CLEAR.
inline bool kernel_register(u16 address) {
    if ((address & 0xFFF0) == 0xF8E0) return (address >> 1 & 7) != WINDOW && (address >> 1 & 7) != WINDOW_B;
    return address == 0xF8F2;
}

// What the mapper refuses a LOAD or STORE of an instruction fetched at `pc` (exception 10, before anything changes).
// Everyone: a frame that is not installed. User code also: a window outside the program's banks, window A while the
// kernel window is on, and a store to a kernel register. Kernel code may use any bank of the windows.
inline bool bank_denied(u16 address, bool write, u16 pc, const Banks& b) {
    if (address >> 12 != 15 && missing(frame_of(address, b))) return true;
    if (kernel_code(pc)) return false;
    if (outside(address, b)) return true;
    if (address >> 12 == 2 && b.control & KERNEL_WINDOW) return true;
    return write && kernel_register(address);
}

}  // namespace v16
