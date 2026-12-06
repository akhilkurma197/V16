#include "cpu.hpp"
#include "alu.hpp"

namespace v16 {

// Which device answers an address from 0xF000 upwards. UNITS: none.
static int unit_at(u16 address) {
    if (address < REGISTER_BASE) return U_PICTURE;
    if (address >= TEXT_BASE_ADDRESS) return U_TEXT;
    const int block = (address - REGISTER_BASE) / 16;
    return block < 16 ? U_KEYS + block : UNITS;
}

Cpu::Cpu() { enable_history(true); }

void Cpu::clear() {
    const Cache old = s_.cache;
    memory_.clear();
    executable_.clear();
    s_ = State{};
    s_.stalled.forwarding = false;
    s_.cache.lines = old.lines;
    s_.cache.ways = old.ways;
    s_.cache.line_bytes = old.line_bytes;
    head_ = size_ = 0;
    inputs_.clear();
    world_.reset_video();
    world_.scene.clear();
}

void Cpu::load(u16 address, const u16* words, int count, bool executable) {
    for (int i = 0; i < count; i++, address += 2) {     // where the mapper puts it now
        const u32 p = at(address);
        if (p >= STORAGE_BYTES) continue;
        memory_.set(p >> 1, words[i]);
        executable_.set(p >> 1, executable);
    }
}

void Cpu::set_entry(u16 pc) { s_.pc = pc; }

void Cpu::configure_cache(u16 lines, u16 ways, u16 line_bytes) {
    s_.cache = Cache{};
    s_.cache.lines = lines;
    s_.cache.ways = ways;
    s_.cache.line_bytes = line_bytes;
}

void Cpu::enable_history(bool on) {
    keep_history_ = on;
    std::vector<Record>().swap(history_);                // clear() would keep the 8,192 records (about 14 MB) allocated
    if (on) history_.resize(HISTORY);
    log_.clear();
    log_.shrink_to_fit();
    logged_ = 0;
    head_ = size_ = 0;
}

// A copy for going back in time, made once a second: everything but the record of the last instructions, which is
// neither copied nor kept. The machine itself is left exactly as it was.
Cpu* Cpu::copy_without_history() const {
    Cpu& self = const_cast<Cpu&>(*this);
    std::vector<Record> history;
    std::vector<World::Change> log;
    history.swap(self.history_);
    log.swap(self.log_);
    Cpu* copy = new Cpu(*this);
    history.swap(self.history_);
    log.swap(self.log_);
    copy->enable_history(false);
    return copy;
}

u16 Cpu::peek(u16 address) const { return peek_physical(at(address)); }

// ------------------------------------------------------------ building blocks

void Cpu::event(Phase phase, EventKind kind, u16 a, u16 b, u16 c, u16 d) {
    if (trace_.count < MAX_EVENTS) trace_.events[trace_.count++] = {phase, kind, a, b, c, d};
}

u16 Cpu::fetch(u16 address, u16 index) {
    if (address & 1 || !is_code(address)) throw Trap{VEC_BAD_MEMORY, address, address};
    const u16 word = peek(address);
    event(FETCH, EV_FETCH, address, word, index);
    return word;
}

u16 Cpu::read_reg(int index, u16 port) {
    const u16 value = index == REG_SP ? s_.sp : s_.r[index];
    retired_.reads |= 1 << index;
    event(EXECUTE, EV_REG_READ, index, value, port);
    return value;
}

void Cpu::write_reg(int index, u16 value, u16 source) {
    event(WRITEBACK, EV_REG_WRITE, index, value, s_.r[index], source);
    s_.r[index] = value;
    retired_.writes |= 1 << index;
    if (source == 1) retired_.from_memory |= 1 << index;
    trace_.cycles++;
}

void Cpu::set_flags(u16 value) {
    if (value != s_.flags) event(EXECUTE, EV_FLAGS, s_.flags, value);
    s_.flags = value;
    retired_.writes |= 1 << REG_FLAGS;
}

void Cpu::set_sp(u16 value) {
    event(EXECUTE, EV_SP, s_.sp, value);
    s_.sp = value;
    retired_.writes |= 1 << REG_SP;
}

u16 Cpu::run_alu(u8 op, u16 a, u16 b, bool update_flags) {
    const AluResult out = alu(op, a, b);
    event(EXECUTE, EV_ALU, op, a, b, out.value);
    retired_.execute = alu_cycles(op);
    if (update_flags) set_flags(out.flags);
    return out.value;
}

void Cpu::check_address(u16 address, bool write) const {
    if (address & 1 || (write && is_code(address)) || bank_denied(address, write, s_.pc, s_.devices.banks))
        throw Trap{VEC_BAD_MEMORY, address, next_};
}

u16 Cpu::read_memory(u16 address, u16 purpose) {
    u16 cycles = DEVICE_CYCLES, value = 0;
    CacheOutcome outcome = DEVICE;
    const int unit = address < DEVICE_BASE ? int(UNITS) : unit_at(address);
    if (address < DEVICE_BASE) {
        outcome = s_.cache.access(at(address), false, cycles);
        value = peek(address);
    } else if (unit <= U_TEXT) {
        value = peek(address);                         // video memory
    } else if (unit < UNITS) {
        const int reg = address / 2 % 8;
        value = s_.devices.read(unit, reg, now_, world_);
        s_.devices.read_done(unit, reg);
    }
    if (address < DEVICE_BASE || unit < UNITS) note(unit, address, value, false);
    event(MEMORY, EV_MEM_READ, address, value, purpose, outcome);
    s_.mem_reads++;
    retired_.memory += cycles;
    return value;
}

void Cpu::write_memory(u16 address, u16 value, u16) {
    u16 cycles = DEVICE_CYCLES, old = 0;
    CacheOutcome outcome = DEVICE;
    const int unit = address < DEVICE_BASE ? UNITS : unit_at(address);
    if (address < DEVICE_BASE) outcome = s_.cache.access(at(address), true, cycles);
    if (address < DEVICE_BASE || unit <= U_TEXT) {
        const u32 p = at(address);
        old = peek_physical(p);
        if (p < STORAGE_BYTES) {                       // a frame that is not installed keeps nothing
            undo_[undo_count_++] = {p, old};
            memory_.set(p >> 1, value);
        }
    } else if (unit < UNITS) {
        const int reg = address / 2 % 8;
        old = s_.devices.read(unit, reg, now_, world_);
        cycles = s_.devices.write_cycles(unit, reg, value);
        const auto log = [this](const World::Change& c) {
            if (!keep_history_) return;
            if (log_.empty()) log_.resize(LOG);
            log_[logged_++ % LOG] = c;
        };
        s_.devices.write(unit, reg, value, now_, world_, log);
        if (unit == U_FRAMES && reg == 1 && value < FRAMES) {
            clear_frame(memory_, executable_, value, log);
            s_.cache.forget(u32(value) * FRAME_BYTES, FRAME_BYTES);
        }
    }
    if (address < DEVICE_BASE || unit < UNITS) note(unit, address, value, true);
    event(MEMORY, EV_MEM_WRITE, address, value, old, outcome);
    s_.mem_writes++;
    retired_.memory += cycles;
}

void Cpu::note(int unit, u16 address, u16 value, bool wrote) {
    BusUse& use = bus_[unit];
    (wrote ? use.writes : use.reads)++;
    use.address = address; use.value = value; use.pc = trace_.pc; use.wrote = wrote;
    if (watch_ >> unit & 1) watched_ = true;
}

void Cpu::push(u16 value, u16 purpose) {
    retired_.reads |= 1 << REG_SP;
    const u16 sp = s_.sp - 2;
    if (sp < STACK_LIMIT || s_.sp > STACK_TOP) throw Trap{VEC_STACK_OVERFLOW, sp, next_};
    if (stack_missing(s_.devices.banks)) throw Trap{VEC_BAD_MEMORY, sp, next_};       // no RAM under the stack
    set_sp(sp);
    write_memory(sp, value, purpose);
}

u16 Cpu::pop(u16 purpose) {
    retired_.reads |= 1 << REG_SP;
    if (s_.sp >= STACK_TOP) throw Trap{VEC_STACK_UNDERFLOW, s_.sp, next_};
    if (stack_missing(s_.devices.banks)) throw Trap{VEC_BAD_MEMORY, s_.sp, next_};
    const u16 value = read_memory(s_.sp, purpose);
    set_sp(s_.sp + 2);
    return value;
}

void Cpu::jump(u16 target, u16 cause) {
    event(WRITEBACK, EV_PC, s_.pc, target, cause);
    s_.pc = target;
}

// ------------------------------------------------------------ one instruction

// Every check that can trap happens before the first state change, so an
// exception leaves registers, flags and memory untouched.
void Cpu::execute() {
    next_ = s_.pc;
    const u16 w = fetch(s_.pc, 0);
    const u8 op = w >> 10;
    const int rd = w >> 7 & 7, ra = w >> 4 & 7, rb = w >> 1 & 7;
    const bool b_is_immediate = w & 1;
    trace_.word = s_.ir = w;
    s_.ext = 0;
    next_ += 2;
    event(DECODE, EV_DECODE, op);
    if (!is_valid(op)) throw Trap{VEC_BAD_OPCODE, s_.pc, next_};

    // Format R instructions take an extension word only when M = 1.
    const bool format_r = (op >= ADD && op <= DIV) || op == MOD || (op >= AND && op <= XOR) || op == CMP;
    const Mode mode = Mode(w >> 2 & 3);
    const bool memory_op = op == LOAD || op == STORE;
    const bool jump_op = (op >= JMP && op <= JNC) || op == CALL;
    u16 ext = 0;
    if (op == LOADI || jump_op || (format_r && b_is_immediate) || (memory_op && mode != REGISTER)) {
        ext = fetch(next_, 1);
        next_ += 2;
        trace_.ext = s_.ext = ext;
        trace_.words = retired_.words = 2;
    }

    auto immediate = [&](u16 destination) {
        event(EXECUTE, EV_IMMEDIATE, 0, ext, destination);
        return ext;
    };
    auto operand_b = [&] { return b_is_immediate ? immediate(1) : read_reg(rb, 1); };

    if (format_r) {
        const u16 a = read_reg(ra, 0), b = operand_b();
        if ((op == DIV || op == MOD) && b == 0) throw Trap{VEC_DIV_ZERO, s_.pc, next_};
        const u16 result = run_alu(op, a, b);
        if (op != CMP) write_reg(rd, result, 0);
        return jump(next_, 0);
    }
    if (memory_op) {
        u16 address;
        if (mode == DIRECT) {
            address = immediate(3);
        } else {
            address = read_reg(mode == STACK ? REG_SP : ra, 0);
            if (mode != REGISTER) address = run_alu(ADD, address, immediate(1), false);
        }
        check_address(address, op == STORE);
        if (op == LOAD) write_reg(rd, read_memory(address, 0), 1);
        else write_memory(address, read_reg(rd, 2), 0);
        return jump(next_, 0);
    }

    switch (op) {
        case NOP: break;
        case HALT:
            s_.status = HALTED;
            event(EXECUTE, EV_HALT);
            return;                                    // PC stays on the HALT
        case MOV: write_reg(rd, read_reg(ra, 0), 2); break;
        case LOADI: write_reg(rd, immediate(2), 3); break;
        case INC: case DEC: write_reg(rd, run_alu(op, read_reg(rd, 0), 1), 0); break;
        case NEG: write_reg(rd, run_alu(op, 0, read_reg(ra, 1)), 0); break;
        case NOT: write_reg(rd, run_alu(op, read_reg(ra, 0), 0), 0); break;
        case SHL: case SHR: write_reg(rd, run_alu(op, read_reg(ra, 0), w & 15), 0); break;
        case PUSH: push(read_reg(rd, 2), 1); break;
        case POP: write_reg(rd, pop(1), 1); break;
        case JMP: case JZ: case JNZ: case JC: case JNC: case JN: case JO: {
            const u16 f = s_.flags;
            const bool taken = op == JMP || (op == JZ && f & Z) || (op == JNZ && !(f & Z)) ||
                               (op == JC && f & C) || (op == JNC && !(f & C)) ||
                               (op == JN && f & N) || (op == JO && f & V);
            if (op != JMP) retired_.reads |= 1 << REG_FLAGS;
            event(EXECUTE, EV_BRANCH, taken, ext);
            if (!taken) break;
            retired_.redirect = op == JMP ? AFTER_ID : AFTER_EX;
            return jump(ext, 1);
        }
        case CALL:
            push(next_, 2);
            retired_.redirect = AFTER_ID;
            return jump(ext, 2);
        case RET:
            retired_.redirect = AFTER_MEM;
            return jump(pop(2), 3);
        case IRET: {
            // Both words must be present before either is popped.
            if (s_.sp >= STACK_TOP - 2) throw Trap{VEC_STACK_UNDERFLOW, s_.sp, next_};
            const u16 target = pop(2);
            set_flags(pop(3));
            retired_.from_memory |= 1 << REG_FLAGS;
            retired_.redirect = AFTER_MEM;
            return jump(target, 3);
        }
        case INT: return enter_trap(w & 15, s_.pc, next_);
    }
    jump(next_, 0);
}

void Cpu::enter_trap(u16 vector, u16 address, u16 resume) {
    event(EXECUTE, EV_TRAP, vector, address);
    const u16 handler = peek(vector * 2);
    // No room, or no RAM under the stack: the trap cannot save anything, so the CPU stops (double fault) instead
    // of trapping again, which could only fail the same way.
    const bool no_room = s_.sp < TRAP_LIMIT + 4 || s_.sp > STACK_TOP || stack_missing(s_.devices.banks);
    if (handler == 0 || no_room) {
        s_.status = FAULT;                             // PC stays on the offending instruction
        s_.fault = handler == 0 ? vector : u16(DOUBLE_FAULT);
        s_.fault_address = address;
        return;
    }
    retired_.reads |= 1 << REG_SP | 1 << REG_FLAGS;
    set_sp(s_.sp - 2);
    write_memory(s_.sp, s_.flags, 3);
    set_sp(s_.sp - 2);
    write_memory(s_.sp, resume, 2);
    read_memory(vector * 2, 4);
    retired_.redirect = AFTER_MEM;
    jump(handler, 4);
}

// Taken instead of an instruction, after one fetch cycle whose word is thrown away.
void Cpu::interrupt(u16 vector) {
    trace_.words = 0;
    enter_trap(vector, s_.pc, s_.pc);
    if (s_.status == READY) s_.devices.busy = 1;
    trace_.cycles = 1 + retired_.memory;
}

// ------------------------------------------------------------ the world outside

void Cpu::input(InputKind kind, u32 value) {
    while (!inputs_.empty() && inputs_.back().at > s_.instructions) inputs_.pop_back();      // a new future
    inputs_.push_back({s_.instructions, value, kind});
}

void Cpu::deliver(Devices& to, u64 instructions, u64 now) const {
    while (to.inputs < inputs_.size() && inputs_[to.inputs].at <= instructions) to.input(inputs_[to.inputs], now);
}

// ------------------------------------------------------------ stepping

bool Cpu::step() {
    if (s_.status != READY) return false;
    now_ = s_.cycles;
    deliver(s_.devices, s_.instructions, now_);
    s_.devices.tick(now_);
    Record* record = nullptr;
    if (keep_history_) {
        record = &history_[head_];
        record->before = s_;
        record->log = logged_;
    }
    trace_ = Trace{};
    trace_.pc = s_.pc;
    retired_ = Retired{};
    undo_count_ = 0;

    const u16 asking = s_.devices.asks(now_) & s_.devices.enabled();
    if (asking && !s_.devices.busy) {
        interrupt(asking & IRQ_PANEL ? VEC_PANEL : VEC_DEVICE);
    } else {
        try {
            execute();
        } catch (const Trap& trap) {
            retired_.writes = retired_.from_memory = 0;
            enter_trap(trap.vector, trap.address, trap.resume);
        }
        trace_.cycles += trace_.words + 1 + retired_.execute + retired_.memory;
    }
    s_.cycles += trace_.cycles;
    s_.instructions++;
    s_.forwarded.retire(retired_);
    s_.stalled.retire(retired_);
    std::copy(s_.forwarded.stage, s_.forwarded.stage + 5, trace_.stage);

    if (record) {
        record->trace = trace_;
        std::copy(undo_, undo_ + undo_count_, record->undo);
        record->undo_count = undo_count_;
        head_ = (head_ + 1) % HISTORY;
        if (size_ < HISTORY) size_++;
        while (size_ && logged_ - this->record(size_ - 1).log > LOG) size_--;      // the oldest changes were overwritten
    }
    return true;
}

StopReason Cpu::run(u64 limit, bool resume) {
    for (u64 i = 0; i < limit; i++) {
        if (s_.status == HALTED) return STOP_HALTED;
        if (s_.status == FAULT) return STOP_FAULT;
        if (breakpoints_[s_.pc] && !(resume && i == 0)) return STOP_BREAKPOINT;
        watched_ = false;
        step();
        if (watched_ && s_.status == READY) return STOP_DEVICE;
    }
    if (s_.status == HALTED) return STOP_HALTED;
    return s_.status == FAULT ? STOP_FAULT : STOP_LIMIT;
}

StopReason Cpu::run_cycles(u64 cycles, bool resume) {
    const u64 end = s_.cycles + cycles;
    StopReason stop = STOP_LIMIT;
    while (s_.cycles < end && stop == STOP_LIMIT) {
        stop = run(1, resume);
        resume = false;
    }
    return stop;
}

bool Cpu::step_back() {
    if (size_ == 0) return false;
    changes(0, [this](const World::Change& c) { c.kind == World::RAM ? memory_.set(c.at, c.old) : world_.undo(c); });
    head_ = (head_ + HISTORY - 1) % HISTORY;
    size_--;
    const Record& record = history_[head_];
    for (int i = record.undo_count - 1; i >= 0; i--) {
        const MemoryUndo& u = record.undo[i];
        memory_.set(u.address >> 1, u.old);
    }
    logged_ = record.log;
    s_ = record.before;
    return true;
}

const Trace* Cpu::recent(int age) const {
    if (age < 0 || age >= size_) return nullptr;
    return &history_[(head_ + HISTORY - 1 - age) % HISTORY].trace;
}

}  // namespace v16
