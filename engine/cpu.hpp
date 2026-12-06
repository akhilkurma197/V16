// The V16 processor: registers, memory, control unit and execution history.
#pragma once
#include <bitset>
#include <memory>
#include <vector>
#include "bank.hpp"
#include "cache.hpp"
#include "devices.hpp"
#include "isa.hpp"
#include "pipeline.hpp"
#include "store.hpp"

namespace v16 {

enum Phase : u16 { FETCH, DECODE, EXECUTE, MEMORY, WRITEBACK };

// Everything that moves inside the CPU during one instruction, in order. The
// interface replays these events to animate the datapath.
enum EventKind : u16 {
    EV_FETCH = 1,    // a=address b=word c=0 opcode word, 1 extension word
    EV_DECODE,       // a=opcode
    EV_REG_READ,     // a=register (8 = SP) b=value c=port (0 = A, 1 = B, 2 = store data)
    EV_IMMEDIATE,    // b=value c=destination (1 = ALU B, 2 = register, 3 = address)
    EV_ALU,          // a=opcode b=A c=B d=result
    EV_FLAGS,        // a=old b=new
    EV_MEM_READ,     // a=address b=value c=purpose d=cache outcome
    EV_MEM_WRITE,    // a=address b=new c=old d=cache outcome
    EV_REG_WRITE,    // a=register b=new c=old d=source (0 = ALU, 1 = memory, 2 = register, 3 = immediate)
    EV_PC,           // a=old b=new c=cause (0 next, 1 jump, 2 call, 3 return, 4 trap)
    EV_SP,           // a=old b=new
    EV_TRAP,         // a=vector b=related address
    EV_BRANCH,       // a=1 taken, 0 not taken b=target
    EV_HALT,
};

struct Event {
    u16 phase, kind, a, b, c, d;
};

constexpr int MAX_EVENTS = 24;

struct Trace {
    u16 pc = 0, word = 0, ext = 0, words = 1;      // words is 0 for a device interrupt
    u16 count = 0, cycles = 0;
    u16 pad[2] = {};
    u64 stage[5] = {};            // pipeline (with forwarding) stage entry cycles
    Event events[MAX_EVENTS] = {};
};

enum Status : u16 { READY, HALTED, FAULT };

// The complete state except main memory and storage. Copying it is a snapshot.
struct State {
    u16 r[8] = {};
    u16 pc = TEXT_BASE, sp = STACK_TOP, flags = 0, ir = 0, ext = 0;
    Status status = READY;
    u16 fault = 0, fault_address = 0;
    u64 instructions = 0, cycles = 0, mem_reads = 0, mem_writes = 0;
    Cache cache;
    Pipeline forwarded, stalled;
    Devices devices;
};

struct MemoryUndo { u32 address; u16 old; };      // address: physical (bank.hpp), so undo ignores the mapping

// One executed instruction: enough to show it again, and to undo it.
struct Record {
    State before;
    Trace trace;
    MemoryUndo undo[4];
    int undo_count = 0;
    u64 log = 0;             // its changes to disk and video memory begin here in the log
};

enum StopReason : int { STOP_LIMIT, STOP_HALTED, STOP_FAULT, STOP_BREAKPOINT, STOP_DEVICE };

// What the host is told about the data bus. Watching changes nothing in the machine.
struct BusUse {
    u64 reads, writes;
    u16 address, value, pc, wrote;       // the latest access
};

class Cpu {
public:
    static constexpr int HISTORY = 8192;
    static constexpr u64 LOG = 1 << 20;                  // changes of disk and video memory that are kept

    Cpu();

    void clear();                                        // blank memory and reset
    void load(u16 address, const u16* words, int count, bool executable);
    void set_entry(u16 pc);
    void configure_cache(u16 lines, u16 ways, u16 line_bytes);
    void enable_history(bool on);
    Cpu* copy_without_history() const;
    void set_breakpoint(u16 address, bool on) { breakpoints_[address] = on; }

    bool step();                                         // false if already stopped
    StopReason run(u64 limit, bool resume);              // resume: ignore a breakpoint on the first instruction
    StopReason run_cycles(u64 cycles, bool resume);      // at least this many clock cycles
    bool step_back();

    // ---- the world outside: these arrive before the next instruction and are remembered
    void input(InputKind kind, u32 value);
    void set_inputs(const std::vector<Input>& inputs) { inputs_ = inputs; }
    const std::vector<Input>& inputs() const { return inputs_; }
    void deliver(Devices& to, u64 instructions, u64 now) const;
    World& world() { return world_; }                    // the disk survives clear()
    const World& world() const { return world_; }
    template <class F> void changes(int age, F f) const {           // newest first, of one recorded instruction
        for (u64 i = age ? record(age - 1).log : logged_; i > record(age).log; i--) f(log_[(i - 1) % LOG]);
    }

    const State& state() const { return s_; }
    const Trace* recent(int age) const;                  // 0 = latest
    int history_size() const { return size_; }
    u16 peek(u16 address) const;                         // as the CPU sees it now, through the mapper
    u16 peek_physical(u32 address) const { return address < STORAGE_BYTES ? memory_[address >> 1] : 0; }
    u32 at(u16 address) const { return physical(address, s_.devices.banks); }
    bool is_code(u16 address) const {                    // may be fetched: loaded as code, or a program's code (CODE_BASE)
        const u32 p = at(address);
        return p < STORAGE_BYTES && (executable_[p >> 1] || s_.devices.is_code(address));
    }
    // ---- watching the devices; entry UNITS is main memory
    BusUse* bus() { return bus_; }
    void watch(u32 units) { watch_ = units; }            // run() stops after an access to one of these
    // Read-only access for the hardware model (hardware.hpp)
    const Record& record(int age) const { return history_[(head_ + HISTORY - 1 - age) % HISTORY]; }
    // Words by physical address / 2: 4 MB of RAM, then video memory. Pages shared with copies until written.
    const Store& memory() const { return memory_; }
    const Store& executable() const { return executable_; }   // 1: loaded as code, by physical address / 2

private:
    struct Trap { u16 vector, address, resume; };

    void execute();
    void interrupt(u16 vector);
    void note(int unit, u16 address, u16 value, bool wrote);
    void enter_trap(u16 vector, u16 address, u16 resume);
    void event(Phase phase, EventKind kind, u16 a = 0, u16 b = 0, u16 c = 0, u16 d = 0);
    u16 fetch(u16 address, u16 index);
    u16 read_reg(int index, u16 port);
    void write_reg(int index, u16 value, u16 source);
    u16 run_alu(u8 op, u16 a, u16 b, bool update_flags = true);
    u16 read_memory(u16 address, u16 purpose);
    void write_memory(u16 address, u16 value, u16 purpose);
    void check_address(u16 address, bool write) const;
    void push(u16 value, u16 purpose);
    u16 pop(u16 purpose);
    void set_sp(u16 value);
    void set_flags(u16 value);
    void jump(u16 target, u16 cause);

    State s_;
    Store memory_{int(STORAGE_BYTES / 2)};
    World world_;
    std::vector<Input> inputs_;
    Store executable_{int(STORAGE_BYTES / 2)};
    std::bitset<0x10000> breakpoints_;
    BusUse bus_[UNITS + 1] = {};
    u32 watch_ = 0;
    bool watched_ = false;

    // Scratch values for the instruction being executed
    Trace trace_;
    Retired retired_;
    u16 next_ = 0;          // address of the following instruction
    u64 now_ = 0;           // cycle in which it began: the time every device sees
    MemoryUndo undo_[4];
    int undo_count_ = 0;

    std::vector<Record> history_;
    std::vector<World::Change> log_;
    u64 logged_ = 0;
    int head_ = 0, size_ = 0;
    bool keep_history_ = true;
};

}  // namespace v16
