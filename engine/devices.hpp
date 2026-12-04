// The peripherals of the V16 computer: their registers and what reading or writing one does.
// docs/COMPUTER.md is the specification.
//
// Time is the number of CPU cycles when the current instruction began, so a program with the
// same key presses always behaves the same. Picture and text memory are ordinary bytes in the
// machine's memory; everything here is small enough to be saved before every instruction.
#pragma once
#include <vector>
#include "isa.hpp"

namespace v16 {

constexpr u16 DEVICE_BASE = 0xF000, REGISTER_BASE = 0xF800, TEXT_BASE_ADDRESS = 0xFC00;
constexpr u16 DEVICE_CYCLES = 2;                 // one wait state
constexpr u32 FRAME_CYCLES = 40000;              // 60 pictures a second at 2.4 MHz
constexpr u32 MILLISECOND = 2400;
constexpr u32 SECOND = 2400000;
constexpr int DISK_WORDS = 0x10000;
constexpr u16 DEFAULT_SEED = 0xACE1;

// In the order of the address decoder's select lines
enum Unit : int { U_PICTURE, U_TEXT, U_KEYS, U_VIDEO, U_TIMER, U_SOUND, U_DISK, U_RANDOM, U_IRQ, U_SYSTEM, UNITS };

enum Source : u16 { IRQ_KEYBOARD = 1, IRQ_TIMER = 2, IRQ_SOUND = 4 };
enum InputKind : u16 { KEY_DOWN, KEY_UP, TIME_OF_DAY };

// Something that arrives from outside the computer
struct Input {
    u64 at = 0;            // instructions executed before it arrived
    u32 value = 0;         // key code, or seconds since midnight
    InputKind kind = KEY_DOWN;
    u16 pad = 0;
};

struct Devices {
    static constexpr int KEYS = 16;
    u8 keys[KEYS] = {};    // waiting key presses, oldest first
    u16 key_count = 0, held = 0;
    u16 mode = 0, cursor = 0;
    u16 period = 0, alarm = 0;
    u64 next_alarm = 0;
    u32 midnight = 0;      // seconds since midnight at cycle 0
    u16 tone = 0, length = 0, sounding = 0;      // sounding: a note was started and not stopped
    u64 tone_end = 0;
    u16 disk = 0;          // position in words
    u16 random = DEFAULT_SEED;
    u16 enable = 0, busy = 0;
    u16 code_base = 0, code_end = 0;
    u32 inputs = 0;        // how many inputs have arrived

    // Calls f(name, value) for every register, for comparison and display.
    template <class F> void each(F f) const {
        for (int i = 0; i < KEYS; i++) f("Key queue", u64(i < key_count ? keys[i] : 0));
        f("Keys waiting", key_count); f("KEY_HELD", held); f("VIDEO_MODE", mode); f("CURSOR", cursor);
        f("TIMER_PERIOD", period); f("TIMER_DONE", alarm); f("Next alarm", next_alarm); f("Clock", midnight);
        f("TONE", tone); f("LENGTH", length); f("Sounding", sounding); f("End of note", tone_end);
        f("Disk position", disk); f("RANDOM", random); f("IRQ_ENABLE", enable); f("IRQ_DONE", busy);
        f("CODE_BASE", code_base); f("CODE_END", code_end); f("Inputs", inputs);
    }

    bool is_code(u16 address) const { return address >= code_base && address < code_end; }

    // Called when an instruction is about to begin.
    void tick(u64 now) {
        if (period == 0 || now < next_alarm) return;
        const u64 length = u64(period) * MILLISECOND;
        next_alarm += length * ((now - next_alarm) / length + 1);
        alarm = 1;
    }

    u16 pending(u64 now) const {
        return (key_count ? IRQ_KEYBOARD : 0) | (alarm ? IRQ_TIMER : 0) | (sounding && now >= tone_end ? IRQ_SOUND : 0);
    }

    void input(const Input& in, u64 now) {
        inputs++;
        const u16 bit = in.value >= 1 && in.value <= 5 ? 1 << (in.value - 1) : 0;
        switch (in.kind) {
            case KEY_DOWN:
                held |= bit;
                if (key_count < KEYS) keys[key_count++] = u8(in.value);
                break;
            case KEY_UP: held &= ~bit; break;
            case TIME_OF_DAY: midnight = u32((in.value + 86400 - now / SECOND % 86400) % 86400); break;
        }
    }

    // The value a register shows. Nothing changes until read_done.
    u16 read(int unit, int reg, u64 now, const std::vector<u16>& storage) const {
        const u32 clock = u32((midnight + now / SECOND) % 86400);
        switch (unit << 3 | reg) {
            case U_KEYS << 3 | 0: return key_count != 0;
            case U_KEYS << 3 | 1: return key_count ? keys[0] : 0;
            case U_KEYS << 3 | 2: return u16(now / FRAME_CYCLES);
            case U_KEYS << 3 | 3: return held;
            case U_VIDEO << 3 | 0: return mode;
            case U_VIDEO << 3 | 1: return cursor;
            case U_TIMER << 3 | 0: return u16(now / MILLISECOND);
            case U_TIMER << 3 | 1: return period;
            case U_TIMER << 3 | 2: return alarm;
            case U_TIMER << 3 | 3: return u16(clock / 3600);
            case U_TIMER << 3 | 4: return u16(clock / 60 % 60);
            case U_TIMER << 3 | 5: return u16(clock % 60);
            case U_SOUND << 3 | 0: return tone;
            case U_SOUND << 3 | 1: return length;
            case U_SOUND << 3 | 2: return sounding && now < tone_end;
            case U_DISK << 3 | 0: return disk >> 8;
            case U_DISK << 3 | 1: return disk & 0xFF;
            case U_DISK << 3 | 2: return storage[disk];
            case U_RANDOM << 3 | 0: return random;
            case U_IRQ << 3 | 0: return enable;
            case U_IRQ << 3 | 1: return pending(now);
            case U_IRQ << 3 | 2: return busy;
            case U_SYSTEM << 3 | 0: return 0x5616;
            case U_SYSTEM << 3 | 1: return 0x00FF;
            case U_SYSTEM << 3 | 2: return code_base;
            case U_SYSTEM << 3 | 3: return code_end;
        }
        return 0;
    }

    // What reading a register changes.
    void read_done(int unit, int reg) {
        switch (unit << 3 | reg) {
            case U_KEYS << 3 | 1:
                if (key_count == 0) break;
                for (int i = 1; i < key_count; i++) keys[i - 1] = keys[i];
                keys[--key_count] = 0;
                break;
            case U_DISK << 3 | 2: disk++; break;
            case U_RANDOM << 3 | 0:
                for (int i = 0; i < 16; i++) random = random >> 1 ^ (random & 1 ? 0xB400 : 0);
                break;
        }
    }

    void write(int unit, int reg, u16 value, u64 now, std::vector<u16>& storage) {
        switch (unit << 3 | reg) {
            case U_VIDEO << 3 | 0: mode = value; break;
            case U_VIDEO << 3 | 1: cursor = value; break;
            case U_TIMER << 3 | 1:
                period = value;
                next_alarm = now + u64(value) * MILLISECOND;
                alarm = 0;
                break;
            case U_TIMER << 3 | 2: alarm = 0; break;
            case U_SOUND << 3 | 0: tone = value; break;
            case U_SOUND << 3 | 1:
                length = value;
                sounding = value != 0;
                tone_end = now + u64(value) * MILLISECOND;
                break;
            case U_DISK << 3 | 0: disk = u16(value << 8); break;
            case U_DISK << 3 | 1: disk = (disk & 0xFF00) | (value & 0xFF); break;
            case U_DISK << 3 | 2: storage[disk++] = value; break;
            case U_RANDOM << 3 | 0: random = value ? value : DEFAULT_SEED; break;
            case U_IRQ << 3 | 0: enable = value & 7; break;
            case U_IRQ << 3 | 2: busy = 0; break;
            case U_SYSTEM << 3 | 2: code_base = value; break;
            case U_SYSTEM << 3 | 3: code_end = value; break;
        }
    }
};

}  // namespace v16
