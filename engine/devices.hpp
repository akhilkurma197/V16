// The peripherals of the V16 computer: their registers and what reading or writing one does.
// docs/COMPUTER.md is the specification.
//
// Time is the number of CPU cycles when the current instruction began, so a program with the
// same input always behaves the same. Picture and text memory are ordinary bytes in the machine's
// memory, and the disk and the video memory are in World. Everything in Devices is small enough to
// be saved before every instruction.
#pragma once
#include <algorithm>
#include "bank.hpp"
#include "font.hpp"
#include "isa.hpp"
#include "store.hpp"

namespace v16 {

constexpr u16 DEVICE_BASE = 0xF000, REGISTER_BASE = 0xF800, TEXT_BASE_ADDRESS = 0xFC00;
constexpr u16 DEVICE_CYCLES = 2;                 // one wait state
constexpr u32 FRAME_CYCLES = 40000;              // 60 pictures a second at 2.4 MHz
constexpr u32 MILLISECOND = 2400;
constexpr u32 SECOND = 2400000;
constexpr int DISK_WORDS = 0x80000;                // 2048 blocks of 256 words: 1 MB
constexpr int SURFACES = 8;                      // pictures of 256 by 512 dots, 16 colours
constexpr int SURFACE_WORDS = 0x8000;            // four dots in each word, the leftmost in the highest bits
constexpr int VIDEO_WORDS = SURFACES * SURFACE_WORDS;
constexpr int WIDTH = 256, ROWS = 512, HEIGHT = 192;
constexpr u16 PALETTE_AT = 511 * 64;             // the last row of a surface begins with its 16 colours
constexpr u16 DEFAULT_SEED = 0xACE1;
constexpr int SCENE_WORDS = 4096, SCENE_STATE = 256;                 // of the scene, its first words change together
constexpr u32 BYTE_CYCLES = 625;                 // a byte on the serial line: 3840 in a second

// In the order of the address decoder's select lines
enum Unit : int { U_PICTURE, U_TEXT, U_KEYS, U_VIDEO, U_TIMER, U_SOUND, U_DISK, U_RANDOM, U_IRQ, U_SYSTEM,
                  U_MOUSE, U_GRAPHICS, U_BLITTER, U_PANEL, U_LINE, U_SCENE, U_MEMORY, U_FRAMES, UNITS };

enum Source : u16 { IRQ_KEYBOARD = 1, IRQ_TIMER = 2, IRQ_SOUND = 4, IRQ_PANEL = 8 };
enum InputKind : u16 { KEY_DOWN, KEY_UP, TIME_OF_DAY, MOUSE, REQUEST, DATE, LINE_BYTES, LINE_CABLE };
enum MouseEvent : u16 { MOUSE_MOVED, MOUSE_PRESSED, MOUSE_RELEASED, WHEEL_UP, WHEEL_DOWN, MOUSE_LEFT };
enum Command : u16 { FILL = 1, COPY, COPY_SHAPE, STAMP, FRAME };

// 5 bits each for red, green and blue
constexpr u16 rgb(u32 colour) { return u16((colour >> 19 & 31) << 10 | (colour >> 11 & 31) << 5 | (colour >> 3 & 31)); }
constexpr u16 PALETTE[16] = {rgb(0x12161C), rgb(0x22344F), rgb(0x2F7D5B), rgb(0x2A7F8E), rgb(0x8E3640), rgb(0x6B4C94), rgb(0x9A6A3A), rgb(0xB9C0C8),
                             rgb(0x5C6672), rgb(0x4E86D8), rgb(0x67C587), rgb(0x6CCFE0), rgb(0xE8695C), rgb(0xD487C4), rgb(0xEFC75E), rgb(0xF6F7F5)};

// Something that arrives from outside the computer
struct Input {
    u64 at = 0;            // instructions executed before it arrived
    u32 value = 0;         // key code, seconds since midnight, days since 1 January 2000, a request, up to three bytes from
                           // the line with their number in the highest 8 bits, the state of its cable, or for the mouse: x, y, event and button, 8 bits each from the lowest
    InputKind kind = KEY_DOWN;
    u16 pad = 0;
};

// The large memories the devices work on. A log, if there is one, is told every old value.
struct World {
    enum Kind : u16 { DISK, VIDEO, SCENE, RAM };      // RAM: a word cleared by CLEAR, kept by the CPU (bank.hpp)
    struct Change { u32 at; u16 old; Kind kind; };
    Store disk{DISK_WORDS}, video{VIDEO_WORDS};
    Store scene{SCENE_WORDS + SCENE_STATE};          // the second page of its state comes after the table
    Store line{0x10000};   // the bytes that were sent, each at its number. Only the first `line_sent` mean something
    World() { reset_video(); }
    void reset_video() {
        video.clear();
        for (int s = 0; s < SURFACES; s++) for (int i = 0; i < 16; i++) video.set(s * SURFACE_WORDS + PALETTE_AT + i, PALETTE[i]);
    }
    Store& of(Kind kind) { return kind == DISK ? disk : kind == VIDEO ? video : scene; }
    template <class Log> void set(Kind kind, u32 at, u16 value, Log& log) {
        Store& store = of(kind);
        const u16 old = store[at];
        if (old == value) return;
        log(Change{at, old, kind});
        store.set(at, value);
    }
    void undo(const Change& c) { of(c.kind).set(c.at, c.old); }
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
    u32 disk = 0;          // position in words
    u16 random = DEFAULT_SEED;
    u16 enable = 0, busy = 0;
    u16 code_base = 0, code_end = 0;
    u32 inputs = 0;        // how many inputs have arrived
    u32 day = 0;           // days since 1 January 2000 at cycle 0
    u16 volume = 15, wave = 0;
    u64 down[4] = {};      // every key that is held, one bit for each code
    u16 ask = 0;
    static constexpr int EVENTS = 16, REQUESTS = 8;
    u32 events[EVENTS] = {};                     // of the mouse, as in Input
    u16 event_count = 0, lost = 0, mouse_x = 0, mouse_y = 0, buttons = 0, inside = 0, event_x = 0, event_y = 0;
    u16 surface = 0, show_row = 0, draw_row = 0, size = 1;
    u16 x = 0, y = 0, w = 0, h = 0, colour = 0, sx = 0, sy = 0;
    u16 requests[REQUESTS] = {};
    u16 request_count = 0, listen = 0, post = 0, active = 0;
    static constexpr int LINE = 64;
    u8 line[LINE] = {};    // received bytes, oldest first
    u16 line_count = 0, line_lost = 0, line_loop = 0, line_cable = 0;      // line_cable: 1 connected, 2 the other end takes bytes
    u64 line_free = 0;     // when the byte that is being sent is out
    u32 line_sent = 0;
    u32 scene_shown = 0, scene_edits = 0;            // how often the state was shown, and the table written
    u64 scene_time = 0;    // clock cycle of the last SCENE_SHOW
    u16 scene_kind = 0, scene_at = 0, scene_page = 0, scene_mark = 0;
    Banks banks;                                     // MEMORY: the memory mapper (bank.hpp, docs/MEMORY_BANKS.md)

    // Calls f(name, value) for every register, for comparison and display.
    template <class F> void each(F f) const {
        for (int i = 0; i < KEYS; i++) f("Key queue", u64(i < key_count ? keys[i] : 0));
        f("Keys waiting", key_count); f("KEY_HELD", held); f("VIDEO_MODE", mode); f("CURSOR", cursor);
        f("TIMER_PERIOD", period); f("TIMER_DONE", alarm); f("Next alarm", next_alarm); f("Clock", midnight);
        f("TONE", tone); f("LENGTH", length); f("Sounding", sounding); f("End of note", tone_end);
        f("Disk position", disk); f("RANDOM", random); f("IRQ_ENABLE", enable); f("IRQ_DONE", busy);
        f("CODE_BASE", code_base); f("CODE_END", code_end); f("Inputs", inputs);
        f("Day", day); f("VOLUME", volume); f("WAVE", wave); f("KEY_ASK", ask);
        for (u64 keys : down) f("Keys held", keys);
        for (int i = 0; i < EVENTS; i++) f("Mouse events", events[i]);
        f("Mouse events waiting", event_count); f("Mouse events lost", lost); f("MOUSE_X", mouse_x); f("MOUSE_Y", mouse_y);
        f("MOUSE_BUTTONS", buttons); f("MOUSE_INSIDE", inside); f("EVENT_X", event_x); f("EVENT_Y", event_y);
        f("SURFACE", surface); f("SHOW_ROW", show_row); f("DRAW_ROW", draw_row); f("CHAR_SIZE", size);
        f("BLIT_X", x); f("BLIT_Y", y); f("BLIT_W", w); f("BLIT_H", h); f("BLIT_COLOUR", colour); f("BLIT_SX", sx); f("BLIT_SY", sy);
        for (int i = 0; i < REQUESTS; i++) f("Requests", requests[i]);
        f("Requests waiting", request_count); f("PANEL_LISTEN", listen); f("PANEL_POST", post); f("PANEL_ACTIVE", active);
        for (int i = 0; i < LINE; i++) f("Bytes from the line", line[i]);
        f("LINE_COUNT", line_count); f("Bytes lost on the line", line_lost); f("LINE_LOOP", line_loop); f("Cable of the line", line_cable);
        f("End of the byte on the line", line_free); f("Bytes sent on the line", line_sent);
        f("SCENE_KIND", scene_kind); f("SCENE_AT", scene_at); f("SCENE_MARK", scene_mark); f("Page of the scene", scene_page);
        f("SCENE_SHOW", scene_shown); f("Words written to the scene's table", scene_edits); f("Time of the scene", scene_time);
        for (int i = 4; i < 15; i++) f("MAP", banks.map[i]);
        f("MAP_AT", banks.map_at); f("BANK_BASE", banks.base); f("BANK_COUNT", banks.count); f("WINDOW", banks.window);
        f("WINDOW_B", banks.window_b); f("KERNEL_FRAME", banks.kernel_frame); f("CONTROL", banks.control);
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

    // The requests of the interrupt unit: the three devices, and the front panel with its own vector.
    u16 asks(u64 now) const { return pending(now) | (request_count ? IRQ_PANEL : 0); }
    u16 enabled() const { return enable | (listen ? IRQ_PANEL : 0); }

    void input(const Input& in, u64 now) {
        inputs++;
        const u16 bit = in.value >= 1 && in.value <= 5 ? 1 << (in.value - 1) : 0;
        switch (in.kind) {
            case KEY_DOWN:
                held |= bit;
                down[in.value >> 6 & 3] |= u64(1) << (in.value & 63);
                if (key_count < KEYS) keys[key_count++] = u8(in.value);
                break;
            case KEY_UP:
                held &= ~bit;
                down[in.value >> 6 & 3] &= ~(u64(1) << (in.value & 63));
                break;
            case MOUSE: {
                const u16 event = in.value >> 16 & 255, button = in.value >> 24 & 3;
                inside = event != MOUSE_LEFT;
                if (event == MOUSE_LEFT) break;
                mouse_x = in.value & 255; mouse_y = in.value >> 8 & 255;
                if (event == MOUSE_PRESSED && button) buttons |= 1 << (button - 1);
                if (event == MOUSE_RELEASED && button) buttons &= ~(1 << (button - 1));
                if (event == MOUSE_MOVED) break;
                if (event_count < EVENTS) events[event_count++] = in.value;
                else lost = 1;
                break;
            }
            case REQUEST: if (request_count < REQUESTS) requests[request_count++] = u16(in.value); break;
            case LINE_BYTES: for (u32 i = 0; i < in.value >> 24; i++) receive(u8(in.value >> 8 * i)); break;
            case LINE_CABLE: line_cable = in.value & 3; break;
            case DATE: day = in.value - u32(now / SECOND / 86400); break;
            case TIME_OF_DAY: midnight = u32((in.value + 86400 - now / SECOND % 86400) % 86400); break;
        }
    }

    void receive(u8 byte) { if (line_count < LINE) line[line_count++] = byte; else line_lost = 1; }
    // The program writes the page of the state that is not shown. The table is there only once.
    u32 scene_word() const { return scene_at < SCENE_STATE && !scene_page ? SCENE_WORDS + scene_at : scene_at; }
    bool can_send(u64 now) const { return now >= line_free && (line_loop || line_cable == 3); }

    // The value a register shows. Nothing changes until read_done.
    u16 read(int unit, int reg, u64 now, const World& world) const {
        const u32 clock = u32((midnight + now / SECOND) % 86400);
        switch (unit << 3 | reg) {
            case U_KEYS << 3 | 0: return key_count != 0;
            case U_KEYS << 3 | 1: return key_count ? keys[0] : 0;
            case U_KEYS << 3 | 2: return u16(now / FRAME_CYCLES);
            case U_KEYS << 3 | 3: return held;
            case U_KEYS << 3 | 4: return ask < 256 && down[ask >> 6] >> (ask & 63) & 1;
            case U_VIDEO << 3 | 0: return mode;
            case U_VIDEO << 3 | 1: return cursor;
            case U_TIMER << 3 | 0: return u16(now / MILLISECOND);
            case U_TIMER << 3 | 1: return period;
            case U_TIMER << 3 | 2: return alarm;
            case U_TIMER << 3 | 3: return u16(clock / 3600);
            case U_TIMER << 3 | 4: return u16(clock / 60 % 60);
            case U_TIMER << 3 | 5: return u16(clock % 60);
            case U_TIMER << 3 | 6: return u16(day + (midnight + now / SECOND) / 86400);
            case U_SOUND << 3 | 0: return tone;
            case U_SOUND << 3 | 1: return length;
            case U_SOUND << 3 | 2: return sounding && now < tone_end;
            case U_SOUND << 3 | 3: return volume;
            case U_SOUND << 3 | 4: return wave;
            case U_DISK << 3 | 0: return u16(disk >> 8);
            case U_DISK << 3 | 1: return disk & 0xFF;
            case U_DISK << 3 | 2: return world.disk[disk];
            case U_RANDOM << 3 | 0: return random;
            case U_IRQ << 3 | 0: return enable;
            case U_IRQ << 3 | 1: return pending(now);
            case U_IRQ << 3 | 2: return busy;
            case U_SYSTEM << 3 | 0: return 0x5616;
            case U_SYSTEM << 3 | 1: return 0x3FFF;           // blocks 0-13; MEMORY (14, 15) is reported once the kernel uses it (step 2)
            case U_SYSTEM << 3 | 2: return code_base;
            case U_SYSTEM << 3 | 3: return code_end;
            case U_SYSTEM << 3 | 4: return u16(now);
            case U_SYSTEM << 3 | 5: return u16(now >> 16);
            case U_MOUSE << 3 | 0: return (event_count != 0) | lost << 1;
            case U_MOUSE << 3 | 1: return mouse_x;
            case U_MOUSE << 3 | 2: return mouse_y;
            case U_MOUSE << 3 | 3: return buttons;
            case U_MOUSE << 3 | 4: return event_count ? u16(events[0] >> 16 & 255) | u16(events[0] >> 24 & 3) << 8 : 0;
            case U_MOUSE << 3 | 5: return event_x;
            case U_MOUSE << 3 | 6: return event_y;
            case U_MOUSE << 3 | 7: return inside;
            case U_GRAPHICS << 3 | 0: return surface;
            case U_GRAPHICS << 3 | 1: return show_row;
            case U_GRAPHICS << 3 | 2: return draw_row;
            case U_GRAPHICS << 3 | 3: return on_surface() ? world.video[word_at(x, draw_row + y)] : 0;
            case U_GRAPHICS << 3 | 4: return on_surface() ? dot(world, x, draw_row + y) : 0;
            case U_GRAPHICS << 3 | 6: return size;
            case U_BLITTER << 3 | 0: return x;
            case U_BLITTER << 3 | 1: return y;
            case U_BLITTER << 3 | 2: return w;
            case U_BLITTER << 3 | 3: return h;
            case U_BLITTER << 3 | 4: return colour;
            case U_BLITTER << 3 | 5: return sx;
            case U_BLITTER << 3 | 6: return sy;
            case U_PANEL << 3 | 0: return request_count;
            case U_PANEL << 3 | 1: return request_count ? requests[0] : 0;
            case U_PANEL << 3 | 2: return listen;
            case U_PANEL << 3 | 3: return post;
            case U_PANEL << 3 | 4: return active;
            case U_LINE << 3 | 0: return (line_count != 0) | can_send(now) << 1 | (line_cable & 1) << 2 | line_lost << 3;
            case U_LINE << 3 | 1: return line_count ? line[0] : 0;
            case U_LINE << 3 | 2: return line_loop;
            case U_LINE << 3 | 3: return line_count;
            case U_SCENE << 3 | 0: return scene_kind;
            case U_SCENE << 3 | 1: return scene_at;
            case U_SCENE << 3 | 2: return world.scene[scene_word()];
            case U_SCENE << 3 | 3: return u16(scene_shown);
            case U_SCENE << 3 | 4: return scene_mark;
            case U_MEMORY << 3 | MAP_AT: return banks.map_at;
            case U_MEMORY << 3 | MAP_DATA: return banks.map[banks.map_at & 15];
            case U_MEMORY << 3 | BANK_BASE: return banks.base;
            case U_MEMORY << 3 | BANK_COUNT: return banks.count;
            case U_MEMORY << 3 | WINDOW: return banks.window;
            case U_MEMORY << 3 | WINDOW_B: return banks.window_b;
            case U_MEMORY << 3 | KERNEL_FRAME: return banks.kernel_frame;
            case U_MEMORY << 3 | CONTROL: return banks.control;
            case U_FRAMES << 3 | 0: return u16(FRAMES);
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
            case U_DISK << 3 | 2: disk = (disk + 1) % DISK_WORDS; break;
            case U_RANDOM << 3 | 0:
                for (int i = 0; i < 16; i++) random = random >> 1 ^ (random & 1 ? 0xB400 : 0);
                break;
            case U_MOUSE << 3 | 0: lost = 0; break;
            case U_MOUSE << 3 | 4:
                if (event_count == 0) break;
                event_x = events[0] & 255; event_y = events[0] >> 8 & 255;
                for (int i = 1; i < event_count; i++) events[i - 1] = events[i];
                events[--event_count] = 0;
                break;
            case U_GRAPHICS << 3 | 3: advance(); break;
            case U_PANEL << 3 | 1:
                if (request_count == 0) break;
                for (int i = 1; i < request_count; i++) requests[i - 1] = requests[i];
                requests[--request_count] = 0;
                break;
            case U_LINE << 3 | 0: line_lost = 0; break;
            case U_LINE << 3 | 1:
                if (line_count == 0) break;
                for (int i = 1; i < line_count; i++) line[i - 1] = line[i];
                line[--line_count] = 0;
                break;
            case U_SCENE << 3 | 2: scene_at = (scene_at + 1) % SCENE_WORDS; break;
        }
    }

    // ------------------------------------------------------------ the graphics controller

    bool on_surface() const { return x < WIDTH && y < ROWS && draw_row + y < ROWS; }
    u32 word_at(int px, int row) const { return u32(surface) * SURFACE_WORDS + row * 64 + px / 4; }
    u16 dot(const World& world, int px, int row) const { return world.video[word_at(px, row)] >> (12 - px % 4 * 4) & 15; }
    template <class Log> void put(World& world, int px, int row, u16 value, Log& log) const {
        const u32 at = word_at(px, row);
        const int shift = 12 - px % 4 * 4;
        world.set(World::VIDEO, at, u16((world.video[at] & ~(15 << shift)) | (value & 15) << shift), log);
    }
    // Dots outside the 192 rows that begin at DRAW_ROW are not drawn.
    template <class Log> void draw(World& world, int px, int py, u16 value, Log& log) const {
        if (px >= 0 && px < WIDTH && py >= 0 && py < HEIGHT && draw_row + py < ROWS) put(world, px, draw_row + py, value, log);
    }
    void advance() { x = (x & ~3) + 4; if (x >= WIDTH) { x = 0; y++; } }

    template <class Log> void blit(World& world, u16 command, Log& log) const {
        const int px = i16(x), py = i16(y), width = std::min<int>(w, WIDTH), height = std::min<int>(h, ROWS);
        if (command == FILL || command == FRAME) {
            for (int j = 0; j < height; j++) for (int i = 0; i < width; i++)
                if (command == FILL || i == 0 || j == 0 || i == width - 1 || j == height - 1) draw(world, px + i, py + j, colour, log);
            return;
        }
        if (command < COPY || command > STAMP) return;
        // Overlapping areas are copied in the order that keeps the source whole.
        const int to = draw_row + py, from = sy;
        const bool up = to < from || (to == from && px <= sx);
        for (int n = 0; n < height * width; n++) {
            const int k = up ? n : height * width - 1 - n, i = k % width, j = k / width;
            if (sx + i >= WIDTH || from + j >= ROWS) continue;
            const u16 value = dot(world, sx + i, from + j);
            if (command == COPY || value) draw(world, px + i, py + j, command == STAMP ? colour : value, log);
        }
    }
    // Six by eight dots. The paper is left alone if bit 8 of the colour is set.
    template <class Log> void character(World& world, u16 code, Log& log) const {
        const int scale = std::clamp<int>(size, 1, 4);
        const u8* shape = code >= 32 && code < 127 ? FONT[code - 32] : FONT[0];
        for (int i = 0; i < 6 * scale; i++) for (int j = 0; j < 8 * scale; j++) {
            const bool ink = i / scale < 5 && shape[i / scale] >> (j / scale) & 1;
            if (ink || !(colour & 256)) draw(world, i16(x) + i, i16(y) + j, ink ? colour : colour >> 4, log);
        }
    }

    // How long a STORE takes: the graphics controller keeps the bus until the drawing is finished.
    u16 write_cycles(int unit, int reg, u16 value) const {
        u32 dots = 0;
        if (unit == U_BLITTER && reg == 7) {
            const u32 width = std::min<u32>(w, WIDTH), height = std::min<u32>(h, ROWS);
            dots = value == FILL ? width * height : value == FRAME ? 2 * (width + height)
                 : value >= COPY && value <= STAMP ? 2 * width * height : 0;
        } else if (unit == U_FRAMES && reg == 1) {
            return value < FRAMES ? CLEAR_CYCLES : DEVICE_CYCLES;
        } else if (unit == U_GRAPHICS && reg == 5) {
            const u32 scale = std::clamp<u32>(size, 1, 4);
            dots = 48 * scale * scale;
        }
        return u16(std::min<u32>(DEVICE_CYCLES + dots / 4, 60000));
    }

    template <class Log> void write(int unit, int reg, u16 value, u64 now, World& world, Log log) {
        switch (unit << 3 | reg) {
            case U_KEYS << 3 | 4: ask = value; break;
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
            case U_SOUND << 3 | 3: volume = value & 15; break;
            case U_SOUND << 3 | 4: wave = value & 3; break;
            case U_DISK << 3 | 0: disk = u32(value) * 256 % DISK_WORDS; break;
            case U_DISK << 3 | 1: disk = (disk & ~255u) | (value & 255); break;
            case U_DISK << 3 | 2: world.set(World::DISK, disk, value, log); disk = (disk + 1) % DISK_WORDS; break;
            case U_RANDOM << 3 | 0: random = value ? value : DEFAULT_SEED; break;
            case U_IRQ << 3 | 0: enable = value & 7; break;
            case U_IRQ << 3 | 2: busy = 0; break;
            case U_SYSTEM << 3 | 2: code_base = value; break;
            case U_SYSTEM << 3 | 3: code_end = value; break;
            case U_GRAPHICS << 3 | 0: surface = value % SURFACES; break;
            case U_GRAPHICS << 3 | 1: show_row = std::min<u16>(value, ROWS - HEIGHT); break;
            case U_GRAPHICS << 3 | 2: draw_row = value % ROWS; break;
            case U_GRAPHICS << 3 | 3: if (on_surface()) world.set(World::VIDEO, word_at(x, draw_row + y), value, log); advance(); break;
            case U_GRAPHICS << 3 | 4: if (on_surface()) put(world, x, draw_row + y, value, log); break;
            case U_GRAPHICS << 3 | 5: character(world, value, log); x += 6 * std::clamp<u16>(size, 1, 4); break;
            case U_GRAPHICS << 3 | 6: size = value; break;
            case U_BLITTER << 3 | 0: x = value; break;
            case U_BLITTER << 3 | 1: y = value; break;
            case U_BLITTER << 3 | 2: w = value; break;
            case U_BLITTER << 3 | 3: h = value; break;
            case U_BLITTER << 3 | 4: colour = value; break;
            case U_BLITTER << 3 | 5: sx = value; break;
            case U_BLITTER << 3 | 6: sy = value; break;
            case U_BLITTER << 3 | 7: blit(world, value, log); break;
            case U_PANEL << 3 | 2: listen = value & 1; break;
            case U_PANEL << 3 | 3: post = value; break;
            case U_PANEL << 3 | 4: active = value; break;
            case U_LINE << 3 | 1:
                if (!can_send(now)) { line_lost = 1; break; }
                line_free = now + BYTE_CYCLES;
                if (line_loop) { receive(u8(value)); break; }
                world.line.set(line_sent++ % 0x10000, value & 255);
                break;
            case U_LINE << 3 | 2: line_loop = value & 1; break;
            case U_SCENE << 3 | 0: scene_kind = value; break;
            case U_SCENE << 3 | 1: scene_at = value % SCENE_WORDS; break;
            case U_SCENE << 3 | 2:
                if (scene_at >= SCENE_STATE) scene_edits++;
                world.set(World::SCENE, scene_word(), value, log);
                scene_at = (scene_at + 1) % SCENE_WORDS;
                break;
            case U_SCENE << 3 | 3: scene_page ^= 1; scene_shown++; scene_time = now; break;
            case U_SCENE << 3 | 4: scene_mark = value; break;
            // The mapper has refused what user code may not do (bank.hpp). CLEAR (U_FRAMES, 1) changes RAM, which the
            // CPU keeps: clear_frame() below, called by the CPU.
            case U_MEMORY << 3 | MAP_AT: banks.map_at = value & 15; break;
            case U_MEMORY << 3 | MAP_DATA: if (banks.map_at >= 4 && banks.map_at <= 14) banks.map[banks.map_at] = value & 0xFFF; break;
            case U_MEMORY << 3 | BANK_BASE: banks.base = value & 0xFFF; break;
            case U_MEMORY << 3 | BANK_COUNT: banks.count = value & 0xFFF; break;
            case U_MEMORY << 3 | WINDOW: banks.window = value; break;
            case U_MEMORY << 3 | WINDOW_B: banks.window_b = value; break;
            case U_MEMORY << 3 | KERNEL_FRAME: banks.kernel_frame = value & 0xFFF; break;
            case U_MEMORY << 3 | CONTROL: banks.control = value & 3; break;
        }
    }
};

// CLEAR: every word of a frame of RAM becomes 0, except words loaded as code, which no store may change. The log is
// told each old word that was not 0, so Step Back can restore it. `memory` and `executable` are by physical address / 2.
template <class Log> void clear_frame(Store& memory, const Store& executable, u16 frame, Log log) {
    if (frame >= FRAMES) return;
    const u32 first = u32(frame) * FRAME_BYTES / 2;
    for (u32 at = first; at < first + FRAME_BYTES / 2; at++) {
        const u16 old = memory[at];
        if (old == 0 || executable[at]) continue;
        log(World::Change{at, old, World::RAM});
        memory.set(at, 0);
    }
}

}  // namespace v16
