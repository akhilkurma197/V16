// V16 at hardware level: registers joined by multiplexers and a gate-level ALU, moved one
// clock cycle at a time by control signals. docs/HARDWARE.md is the full description.
//
// This model never reads the behavioural engine's results. It is given a starting state and
// a memory image, executes by itself, and is compared with the engine afterwards.
#pragma once
#include <array>
#include <memory>
#include "circuits.hpp"
#include "cpu.hpp"

namespace v16 {

// One placed copy of a circuit. The order defines the trace layout.
enum Part : int {
    P_DECODER, P_CONTROL, P_READ_A, P_READ_B, P_READ_D, P_MUX_A, P_MUX_B, P_ALU, P_INC, P_TRAP, P_SEQUENCER,
    P_MUX_ADDR, P_MUX_DATA, P_MUX_WB, P_MUX_PC, P_SP, P_WRITE,
    P_MUX_FETCH, P_MUX_FLAG, P_ADDRESS, P_INTERRUPT, P_MAPPER, P_GUARD, PARTS
};

struct Instance {
    const char* name;
    const char* title;
    std::shared_ptr<const Circuit> circuit;
};

// Registers, in trace order
enum Reg : int { X_R0, X_PC = 8, X_NPC, X_SP, X_FLAGS, X_IR, X_EXT, X_AO, X_MDR, X_STATE, X_PENDING, X_VEC, REGS };
extern const char* const REG_NAMES[REGS];

struct Fault {                       // a permanent fault
    int part;                        // a Part, or -1 for a register bit
    int node;                        // node in the circuit, or register * 16 + bit
    bool value;
};

struct Cycle {
    u64 number = 0;                  // clock cycle, counted from reset
    u16 repeat = 1;                  // identical waiting cycles folded into this record
    bool wait = false;
    std::array<u16, REGS> before{}, after{};
    std::vector<u64> ports;          // every part's inputs then outputs, in Part order
    u16 address = 0, data = 0;       // memory bus
    u8 access = 0;                   // 0 none, 1 read, 2 write
    u8 outcome = 0;                  // cache: 0 none, 1 hit, 2 miss, 3 a device (timing model)
    u16 external = 0;                // output of the multiply/divide block
};

class Hardware {
public:
    Hardware();

    // NPC, ALUOut, MDR and VEC are not part of the architecture, so the engine does not know them.
    // They start as 0, or as they were after another instruction if `inner` is given.
    void load(const State& start, const Store& memory, const Store& executable,
              const World& world, const std::array<u16, REGS>* inner = nullptr);
    // Executes one instruction. Returns false if the CPU is stopped, or never finishes
    // (possible only with a fault injected).
    bool step(std::vector<Cycle>* cycles = nullptr);

    void set_faults(const std::vector<Fault>& faults);
    void install_adder(Adder kind, const AdderCell* custom = nullptr);
    const Instance& part(int i) const { return parts_[i]; }
    std::vector<Stuck> faults_in(int part) const { return stuck_[part]; }

    std::array<u16, REGS> regs{};
    Status status = READY;
    u16 fault = 0, fault_address = 0;
    u64 instructions = 0, cycles = 0;
    bool hung = false;
    Store memory{int(STORAGE_BYTES / 2)};   // words by physical address / 2: 4 MB of RAM, then video memory (bank.hpp)
    Cache cache;
    Devices devices;                 // its own set, reached through the gates of the address decoder
    World world;

    // Empty if this machine's architectural state equals the engine's, else the first difference.
    std::string compare(const State& engine, const Store& engine_memory, const World& engine_world) const;
    std::string describe() const;    // JSON: parts, circuits, registers
    u16 peek(u16 address) const { return read_at(at(address)); }      // as its CPU sees it now

private:
    u64 run(Part part, std::initializer_list<u64> inputs);    // returns output port 0
    u64 run(Part part, const u64* inputs, int count);
    u64 map(Part part, u16 address);                  // the memory mapper on an address, with the MEMORY registers
    u64 out(Part part, int port) const;
    void clock_cycle(std::vector<Cycle>* trace);
    u16 read_at(u32 at) const { return at < STORAGE_BYTES ? memory[at >> 1] : 0; }
    u32 at(u16 address) const { return physical(address, devices.banks); }
    u16 bus_read(u64 select, bool ram, u32 place, u16 address, int reg) const;
    void bus_write(u64 select, bool ram, u32 place, u16 address, int reg, u16 value);
    bool is_code(u16 address) const {
        const u32 p = at(address);
        return p < STORAGE_BYTES && (executable_[p >> 1] || devices.is_code(address));
    }
    void pin_registers();

    std::vector<Instance> parts_;
    std::vector<Values> values_;
    std::vector<std::vector<Stuck>> stuck_;
    std::vector<Fault> register_faults_;
    std::vector<int> offset_;        // where each part starts in Cycle::ports
    std::vector<u64> ports_;
    Store executable_{int(STORAGE_BYTES / 2)};   // by physical address / 2
    u64 now_ = 0;                    // cycle in which the instruction began
};

// Word-level multiply and divide block (not gates). Returns result, carry and overflow.
struct External { u16 value; u8 flags; };
External multiply_divide(u8 opcode, u16 a, u16 b);

}  // namespace v16
