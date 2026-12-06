#include "hardware.hpp"
#include <algorithm>
#include <cstdio>

namespace v16 {

const char* const REG_NAMES[REGS] = {"R0", "R1", "R2", "R3", "R4", "R5", "R6", "R7", "PC", "NPC", "SP",
                                     "FLAGS", "IR", "EXT", "ALUOut", "MDR", "STATE", "PEND", "VEC"};

// Output port numbers, in the order the circuits declare them
namespace control { enum { S, HasExt, ASrc, BSrc, AluS, Sub, WBSrc, FetchSrc, AddrSrc, DataSrc, MemRead, MemWrite, SPDown, FlagSrc }; }
namespace trap { enum { VEC, TrapReq, FetchBad }; }
namespace interrupt { enum { Take, VEC, TrapReq, FetchBad }; }
namespace address_decoder { enum { CS, RAM, IO, Reg }; }
namespace mapper { enum { Frame, Missing, DenyAccess, DenyStore, StackMissing }; }
namespace seq { enum { IRWrite, PendSet, EXTWrite, NPCWrite, AOWrite, FlagWrite, MDRWrite, RegWrite, SPWrite, PCWrite,
                       PCSrc, Taken, EnterTrap, StopCPU, NS }; }

Hardware::Hardware() {
    auto make = [](Circuit c) { return std::make_shared<const Circuit>(std::move(c)); };
    const auto read_mux = make(make_register_read());
    const auto bank = make(make_bank_mapper());
    parts_ = {
        {"decoder", "Instruction decoder", make(make_decoder())},
        {"control", "Control unit: selections", make(make_control())},
        {"readA", "Register read port A", read_mux},
        {"readB", "Register read port B", read_mux},
        {"readD", "Register read port D", read_mux},
        {"muxA", "ALU input A multiplexer", make(make_selector("mux_a", "ALU input A multiplexer", {"Ra", "Rd", "SP", "Zero"}))},
        {"muxB", "ALU input B multiplexer", make(make_selector("mux_b", "ALU input B multiplexer", {"Rb", "EXT", "Ra", "One", "Count", "Zero"}))},
        {"alu", "Arithmetic logic unit", make(make_alu(Adder::Ripple))},
        {"inc", "Program counter incrementer", make(make_incrementer())},
        {"trap", "Exception logic", make(make_trap())},
        {"sequencer", "Control unit: sequencer", make(make_sequencer())},
        {"muxAddr", "Memory address multiplexer", make(make_selector("mux_addr", "Memory address multiplexer", {"Fetch", "ALUOut", "SP", "Vector"}))},
        {"muxData", "Memory data multiplexer", make(make_selector("mux_data", "Memory data multiplexer", {"Rd", "NPC", "FLAGS"}))},
        {"muxWB", "Write-back multiplexer", make(make_selector("mux_wb", "Write-back multiplexer", {"ALUOut", "MDR", "Ra", "EXT"}))},
        {"muxPC", "Next-PC multiplexer", make(make_selector("mux_pc", "Next-PC multiplexer", {"NPC", "EXT", "Memory"}))},
        {"spStep", "Stack pointer adder", make(make_stack_step())},
        {"write", "Register write decoder", make(make_register_write())},
        {"muxFetch", "Fetch address multiplexer", make(make_selector("mux_fetch", "Fetch address multiplexer", {"PC", "NPC"}))},
        {"muxFlag", "Flag source multiplexer", make(make_selector("mux_flag", "Flag source multiplexer", {"ALU", "Memory"}))},
        {"address", "Address decoder", make(make_address_decoder())},
        {"interrupt", "Interrupt unit", make(make_interrupt())},
        {"mapper", "Memory mapper: the physical frame", bank},
        {"guard", "Memory mapper: what is refused", bank},
    };
    int total = 0;
    for (const Instance& p : parts_) {
        values_.push_back(p.circuit->blank());
        offset_.push_back(total);
        total += int(p.circuit->in.size() + p.circuit->out.size());
    }
    ports_.resize(total);
    stuck_.resize(PARTS);
}

void Hardware::load(const State& s, const Store& mem, const Store& executable,
                    const World& outside, const std::array<u16, REGS>* inner) {
    const std::array<u16, REGS> kept = inner ? *inner : std::array<u16, REGS>{};      // `inner` may be our own registers
    memory = mem;
    world = outside;
    devices = s.devices;
    executable_ = executable;
    cache = s.cache;
    regs = {};
    std::copy(s.r, s.r + 8, regs.begin());
    regs[X_PC] = regs[X_NPC] = s.pc;
    if (inner) for (Reg r : {X_NPC, X_AO, X_MDR, X_VEC}) regs[r] = kept[r];
    regs[X_SP] = s.sp;
    regs[X_FLAGS] = s.flags;
    regs[X_IR] = s.ir;
    regs[X_EXT] = s.ext;
    regs[X_STATE] = s.status == HALTED ? ST_HALTED : s.status == FAULT ? ST_FAULT : ST_FETCH;
    status = s.status;
    fault = s.fault;
    fault_address = s.fault_address;
    instructions = s.instructions;
    cycles = s.cycles;
    hung = false;
    pin_registers();
}

void Hardware::set_faults(const std::vector<Fault>& faults) {
    for (auto& list : stuck_) list.clear();
    register_faults_.clear();
    for (const Fault& f : faults) {
        if (f.part < 0) register_faults_.push_back(f);
        else stuck_[f.part].push_back({f.node, f.value});
    }
    pin_registers();
}

void Hardware::install_adder(Adder kind, const AdderCell* custom) {
    parts_[P_ALU].circuit = std::make_shared<const Circuit>(make_alu(kind, custom));
    values_[P_ALU] = parts_[P_ALU].circuit->blank();
    stuck_[P_ALU].clear();
}

void Hardware::pin_registers() {
    for (const Fault& f : register_faults_) {
        u16& r = regs[f.node / 16];
        const u16 bit = 1 << f.node % 16;
        r = f.value ? r | bit : r & ~bit;
    }
}

u64 Hardware::run(Part part, std::initializer_list<u64> inputs) { return run(part, inputs.begin(), int(inputs.size())); }

u64 Hardware::map(Part part, u16 address) {
    const Banks& b = devices.banks;
    u64 in[20] = {address, u64(regs[X_PC] >> 13)};
    for (int f = 4; f <= 14; f++) in[f - 2] = b.map[f];
    in[13] = b.base; in[14] = b.count; in[15] = b.window; in[16] = b.window_b; in[17] = b.kernel_frame; in[18] = b.control;
    return run(part, in, 19);
}

u64 Hardware::run(Part part, const u64* inputs, int count) {
    const Circuit& c = *parts_[part].circuit;
    Values& v = values_[part];
    u64* record = &ports_[offset_[part]];
    for (int p = 0; p < count; p++) {
        c.set(v, p, inputs[p]);
        *record++ = inputs[p];
    }
    c.evaluate(v, stuck_[part]);
    for (size_t o = 0; o < c.out.size(); o++) *record++ = c.get(v, int(o));
    return out(part, 0);
}

u64 Hardware::out(Part part, int port) const {
    return ports_[offset_[part] + int(parts_[part].circuit->in.size()) + port];
}

// Shift-and-add multiplication and restoring division, as a hardware block would do them.
External multiply_divide(u8 opcode, u16 a, u16 b) {
    if (opcode == MUL) {
        u32 product = 0;
        for (int i = 0; i < 16; i++) if (b >> i & 1) product += u32(a) << i;
        // The signed product is the unsigned one with each negative operand's excess removed.
        u32 is_signed = product;
        if (a & 0x8000) is_signed -= u32(b) << 16;
        if (b & 0x8000) is_signed -= u32(a) << 16;
        const u32 high = is_signed >> 15;
        return {u16(product), u8((product >> 16 ? 1 : 0) | (high != 0 && high != 0x1FFFF ? 2 : 0))};
    }
    if (opcode != DIV && opcode != MOD) return {0, 0};
    u32 remainder = 0;
    u16 quotient = 0;
    for (int i = 15; i >= 0; i--) {
        remainder = remainder << 1 | (a >> i & 1);
        if (remainder >= b) {
            remainder -= b;
            quotient |= 1 << i;
        }
    }
    return {opcode == DIV ? quotient : u16(remainder), 0};
}

// One state of the control unit. A state that has to wait (for memory, or for the multiply
// and divide block) is recorded once with `repeat`, followed by its final cycle.
void Hardware::clock_cycle(std::vector<Cycle>* trace) {
    std::array<u16, REGS>& r = regs;
    const std::array<u16, REGS> before = r;
    const u16 ir = r[X_IR];

    // ---- combinational logic, in the order signals flow
    const u64 lines = run(P_DECODER, {u64(ir >> 10)});
    const u64 state = run(P_CONTROL, {lines, r[X_STATE], u64(ir & 1), u64(ir >> 2 & 3)});
    const auto ctl = [&](int port) { return out(P_CONTROL, port); };

    const u64 ra = run(P_READ_A, {r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], u64(ir >> 4 & 7)});
    const u64 rb = run(P_READ_B, {r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], u64(ir >> 1 & 7)});
    const u64 rd = run(P_READ_D, {r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], u64(ir >> 7 & 7)});
    const u64 a = run(P_MUX_A, {ra, rd, r[X_SP], 0, ctl(control::ASrc)});
    const u64 b = run(P_MUX_B, {rb, r[X_EXT], ra, 1, u64(ir & 15), 0, ctl(control::BSrc)});
    const u8 operation = lines >> 10 & 1 ? MUL : lines >> 11 & 1 ? DIV : lines >> 15 & 1 ? MOD : NOP;
    const External ext = multiply_divide(operation, u16(a), u16(b));
    const u64 result = run(P_ALU, {a, b, ctl(control::Sub), ctl(control::AluS), ext.value, ext.flags});

    const u16 fetch = u16(run(P_MUX_FETCH, {r[X_PC], r[X_NPC], ctl(control::FetchSrc)}));
    const bool fetch_odd = fetch & 1, not_executable = !is_code(fetch);
    const u16 pushed = r[X_SP] - 2;
    map(P_GUARD, u16(result));                         // the address being computed
    run(P_TRAP, {lines, state, b, u64(ir & 15), r[X_PENDING], fetch_odd, not_executable, result & 1,
                 u64(is_code(u16(result))), pushed < STACK_LIMIT || r[X_SP] > STACK_TOP,
                 r[X_SP] >= STACK_TOP, r[X_SP] >= STACK_TOP - 2,
                 out(P_GUARD, mapper::DenyAccess), out(P_GUARD, mapper::DenyStore), out(P_GUARD, mapper::StackMissing)});
    run(P_INTERRUPT, {devices.asks(now_), devices.enabled(), devices.busy, state >> ST_FETCH & 1,
                      out(P_TRAP, trap::VEC), out(P_TRAP, trap::TrapReq), out(P_TRAP, trap::FetchBad)});
    const u16 vector = u16(out(P_INTERRUPT, interrupt::VEC) * 2);
    const bool trap_req = out(P_INTERRUPT, interrupt::TrapReq), fetch_bad = out(P_INTERRUPT, interrupt::FetchBad);
    const u64 next_pc = run(P_INC, {fetch, !fetch_bad});

    const u16 handler = read_at(at(vector));          // the vectors lie in frame 0, never mapped
    const bool no_room = r[X_SP] < TRAP_LIMIT + 4 || r[X_SP] > STACK_TOP || out(P_GUARD, mapper::StackMissing);
    const auto sequence = [&](bool wait) {
        run(P_SEQUENCER, {lines, state, u64(r[X_FLAGS] & 15), handler, wait, trap_req, no_room, fetch_bad,
                          ctl(control::HasExt), r[X_PENDING]});
    };
    const auto sig = [&](int port) { return out(P_SEQUENCER, port); };

    const u16 address = u16(run(P_MUX_ADDR, {fetch, r[X_AO], r[X_SP], u64(r[X_VEC] << 1), ctl(control::AddrSrc)}));
    const u16 store = u16(run(P_MUX_DATA, {rd, r[X_NPC], r[X_FLAGS], ctl(control::DataSrc)}));
    const bool reads = ctl(control::MemRead), writes = ctl(control::MemWrite);
    const bool fetching = (state >> ST_FETCH | state >> ST_FETCH2) & 1;
    const u64 select = run(P_ADDRESS, {address, reads, writes, fetching});
    const bool ram = out(P_ADDRESS, address_decoder::RAM), device = out(P_ADDRESS, address_decoder::IO);
    const int reg = int(out(P_ADDRESS, address_decoder::Reg));
    const u64 frame = map(P_MAPPER, address);
    const u32 place = address >> 12 == 15 ? VIDEO_AT + (address & 0xFFF)
                    : out(P_MAPPER, mapper::Missing) ? NOWHERE : u32(frame) << 12 | (address & 0xFFF);
    const u16 data = writes ? store : !reads ? 0 : fetching ? read_at(place) : bus_read(select, ram, place, address, reg);

    const u64 pc_next = [&] {
        sequence(false);
        return run(P_MUX_PC, {r[X_NPC], r[X_EXT], data, sig(seq::PCSrc)});
    }();
    const u64 back = run(P_MUX_WB, {r[X_AO], r[X_MDR], ra, r[X_EXT], ctl(control::WBSrc)});
    const u64 sp_next = run(P_SP, {r[X_SP], ctl(control::SPDown)});
    const u64 flags_next = run(P_MUX_FLAG, {out(P_ALU, 1), data, ctl(control::FlagSrc)});

    // ---- how long this state lasts (timing only)
    u16 duration = 1;
    u8 outcome = 0;
    if (device) {
        duration = DEVICE_CYCLES;
        if (writes) for (int unit = U_KEYS; unit < UNITS; unit++) if (select >> unit & 1) duration = std::max(duration, devices.write_cycles(unit, reg, data));
        outcome = DEVICE;
    } else if (ram) outcome = u8(cache.access(place, writes, duration));
    if (r[X_STATE] == ST_EXECUTE && operation != NOP && !trap_req) duration = operation == MUL ? 4 : 12;

    const auto record = [&](bool wait, u16 repeat) {
        if (!trace) return;
        Cycle c;
        c.number = cycles + 1;
        c.repeat = repeat;
        c.wait = wait;
        c.before = before;
        c.after = r;
        c.ports = ports_;
        c.address = address;
        c.data = data;
        c.access = writes ? 2 : reads ? 1 : 0;
        c.outcome = outcome;
        c.external = ext.value;
        trace->push_back(std::move(c));
    };
    if (duration > 1) {
        sequence(true);
        run(P_WRITE, {u64(ir >> 7 & 7), sig(seq::RegWrite)});
        record(true, duration - 1);
        cycles += duration - 1;
    }
    sequence(false);
    const u64 enables = run(P_WRITE, {u64(ir >> 7 & 7), sig(seq::RegWrite)});

    // ---- clock edge: everything below happens at once, from values settled above
    if (writes) bus_write(select, ram, place, address, reg, data);
    else if (reads && !fetching)
        for (int unit = U_KEYS; unit < UNITS; unit++) if (select >> unit & 1) devices.read_done(unit, reg);
    if (sig(seq::IRWrite)) { r[X_IR] = data; r[X_EXT] = 0; r[X_PENDING] = 0; }
    if (sig(seq::PendSet)) r[X_PENDING] = 1;
    if (sig(seq::EXTWrite)) r[X_EXT] = data;
    if (sig(seq::NPCWrite)) r[X_NPC] = u16(next_pc);
    if (sig(seq::AOWrite)) r[X_AO] = u16(result);
    if (sig(seq::FlagWrite)) r[X_FLAGS] = u16(flags_next);
    if (sig(seq::MDRWrite)) r[X_MDR] = data;
    if (sig(seq::SPWrite)) r[X_SP] = u16(sp_next);
    for (int i = 0; i < 8; i++) if (enables >> i & 1) r[i] = u16(back);
    if (sig(seq::PCWrite)) r[X_PC] = u16(pc_next);
    if (sig(seq::EnterTrap)) { r[X_VEC] = vector / 2; r[X_PENDING] = 0; devices.busy |= u16(out(P_INTERRUPT, interrupt::Take)); }
    r[X_STATE] = u16(sig(seq::NS));
    if (sig(seq::StopCPU)) {                         // latch the cause for the operator
        const int v = vector / 2, op = ir >> 10;
        const bool stack_op = out(P_GUARD, mapper::StackMissing) &&                 // refused: no RAM under the stack
                              (op == PUSH || op == POP || op == CALL || op == RET || op == IRET);
        fault = handler == 0 ? v : int(DOUBLE_FAULT);
        const bool software = before[X_STATE] == ST_EXECUTE && !before[X_PENDING] && lines >> 2 & 1;
        fault_address = software ? before[X_PC]
                      : before[X_STATE] == ST_FETCH2 ? fetch
                      : v == VEC_STACK_OVERFLOW ? pushed
                      : v == VEC_STACK_UNDERFLOW ? before[X_SP]
                      : v == VEC_BAD_MEMORY && !before[X_PENDING] && stack_op ? (op == PUSH || op == CALL ? pushed : before[X_SP])
                      : v == VEC_BAD_MEMORY && !before[X_PENDING] ? u16(result) : before[X_PC];
    }
    pin_registers();
    record(false, 1);
    cycles++;
}

// Everything selected drives the bus together; with a healthy decoder that is one thing.
u16 Hardware::bus_read(u64 select, bool ram, u32 place, u16 address, int reg) const {
    u16 data = ram ? read_at(place) : 0;
    if (select >> U_PICTURE & 1) data |= read_at(VIDEO_AT + (address & 0x7FF));
    if (select >> U_TEXT & 1) data |= read_at(VIDEO_AT + 0xC00 + (address & 0x3FF));
    for (int unit = U_KEYS; unit < UNITS; unit++)
        if (select >> unit & 1) data |= devices.read(unit, reg, now_, world);
    return data;
}

void Hardware::bus_write(u64 select, bool ram, u32 place, u16 address, int reg, u16 value) {
    const auto put = [&](u32 at) { if (at < STORAGE_BYTES) memory.set(at >> 1, value); };
    if (ram) put(place);
    if (select >> U_PICTURE & 1) put(VIDEO_AT + (address & 0x7FF));
    if (select >> U_TEXT & 1) put(VIDEO_AT + 0xC00 + (address & 0x3FF));
    for (int unit = U_KEYS; unit < UNITS; unit++)
        if (select >> unit & 1) {
            devices.write(unit, reg, value, now_, world, [](const World::Change&) {});
            if (unit == U_FRAMES && reg == 1 && value < FRAMES) {
                clear_frame(memory, executable_, value, [](const World::Change&) {});
                cache.forget(u32(value) * FRAME_BYTES, FRAME_BYTES);
            }
        }
}

bool Hardware::step(std::vector<Cycle>* trace) {
    if (status != READY || hung) return false;
    now_ = cycles;
    devices.tick(now_);
    for (int i = 0; i < 32; i++) {
        clock_cycle(trace);
        const u16 state = regs[X_STATE];
        if (state == ST_HALTED || state == ST_FAULT) {
            status = state == ST_HALTED ? HALTED : FAULT;
            instructions++;
            return true;
        }
        if (state == ST_FETCH) {
            instructions++;
            return true;
        }
    }
    hung = true;                                     // a fault has trapped the state machine in a loop
    return false;
}

std::string Hardware::compare(const State& e, const Store& engine_memory, const World& engine_world) const {
    char text[160];
    const auto differ = [&](const char* what, unsigned mine, unsigned theirs) {
        std::snprintf(text, sizeof text, "%s: hardware %04X, engine %04X", what, mine, theirs);
        return std::string(text);
    };
    if (hung) return "The hardware never finished the instruction";
    for (int i = 0; i < 8; i++) if (regs[i] != e.r[i]) return differ(REG_NAMES[i], regs[i], e.r[i]);
    if (regs[X_PC] != e.pc) return differ("PC", regs[X_PC], e.pc);
    if (regs[X_SP] != e.sp) return differ("SP", regs[X_SP], e.sp);
    if (regs[X_FLAGS] != e.flags) return differ("FLAGS", regs[X_FLAGS], e.flags);
    if (regs[X_IR] != e.ir) return differ("IR", regs[X_IR], e.ir);
    if (regs[X_EXT] != e.ext) return differ("EXT", regs[X_EXT], e.ext);
    if (status != e.status) return differ("Status", status, e.status);
    if (fault != e.fault) return differ("Fault code", fault, e.fault);
    if (fault_address != e.fault_address) return differ("Fault address", fault_address, e.fault_address);
    if (!(memory == engine_memory))
        for (u32 i = 0; i < STORAGE_BYTES / 2; i++)
            if (memory[i] != engine_memory[i]) {
                std::snprintf(text, sizeof text, "Memory [%05X physical]: hardware %04X, engine %04X", unsigned(i * 2), memory[i],
                              engine_memory[i]);
                return text;
            }
    std::array<u64, 256> mine{};                     // every register of Devices::each()
    int at = 0;
    devices.each([&](const char*, u64 v) { mine[at++] = v; });
    at = 0;
    std::string wrong;
    e.devices.each([&](const char* name, u64 v) {
        if (mine[at] != v && wrong.empty()) wrong = differ(name, unsigned(mine[at]), unsigned(v));
        at++;
    });
    if (!wrong.empty()) return wrong;
    if (!(world.disk == engine_world.disk)) return "Storage: a different word was written";
    if (!(world.video == engine_world.video)) return "Video memory: a different dot was drawn";
    if (!(world.scene == engine_world.scene)) return "Scene: a different word was written";
    if (!(world.line == engine_world.line)) return "Serial line: a different byte was sent";
    if (cycles != e.cycles) return "Cycle count: hardware " + std::to_string(cycles) + ", engine " + std::to_string(e.cycles);
    if (instructions != e.instructions) return "Instruction count";
    return "";
}

std::string Hardware::describe() const {
    std::string parts, circuits, names;
    std::vector<std::string> seen;
    for (const Instance& p : parts_) {
        parts += (parts.empty() ? "" : ",") + ("{\"name\":" + quote(p.name) + ",\"title\":" + quote(p.title) +
                 ",\"circuit\":" + quote(p.circuit->name) + "}");
        if (std::find(seen.begin(), seen.end(), p.circuit->name) == seen.end()) {
            seen.push_back(p.circuit->name);
            circuits += (circuits.empty() ? "" : ",") + p.circuit->json();
        }
    }
    for (const char* r : REG_NAMES) names += (names.empty() ? "" : ",") + quote(r);
    std::string states;
    for (const char* s : STATE_NAMES) states += (states.empty() ? "" : ",") + quote(s);
    return "{\"parts\":[" + parts + "],\"circuits\":[" + circuits + "],\"registers\":[" + names + "],\"states\":[" + states + "]}";
}

}  // namespace v16
