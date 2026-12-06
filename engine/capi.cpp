// Plain C interface to the engine, called from Python through ctypes
// (see v16/engine.py, which declares the same structures).
#include "alu.hpp"
#include "cpu.hpp"

#if defined(_WIN32)
#define API extern "C" __declspec(dllexport)
#else
#define API extern "C" __attribute__((visibility("default")))
#endif

using namespace v16;

struct PipelineInfo {
    u64 cycles, data_stalls, control_stalls, memory_stalls, execute_stalls;
};

struct StateInfo {
    u16 r[8];
    u16 pc, sp, flags, ir, ext, status, fault, fault_address;
    u64 instructions, cycles, mem_reads, mem_writes;
    u64 cache_hits, cache_misses, cache_write_backs;
    u32 history, pad;
    PipelineInfo forwarded, stalled;
};

static PipelineInfo info(const Pipeline& p) {
    return {p.cycles, p.data_stalls, p.control_stalls, p.memory_stalls, p.execute_stalls};
}

API Cpu* v16_create() { return new Cpu; }
API Cpu* v16_clone(const Cpu* cpu, int history) {                // a copy that can run on without touching this one
    Cpu* copy = history ? new Cpu(*cpu) : cpu->copy_without_history();
    copy->watch(0);
    return copy;
}
API void v16_destroy(Cpu* cpu) { delete cpu; }
API void v16_clear(Cpu* cpu) { cpu->clear(); }
API void v16_load(Cpu* cpu, u16 address, const u16* words, int count, int executable) {
    cpu->load(address, words, count, executable != 0);
}
API void v16_set_entry(Cpu* cpu, u16 pc) { cpu->set_entry(pc); }
API void v16_configure_cache(Cpu* cpu, u16 lines, u16 ways, u16 line_bytes) {
    cpu->configure_cache(lines, ways, line_bytes);
}
API void v16_enable_history(Cpu* cpu, int on) { cpu->enable_history(on != 0); }
API void v16_set_breakpoint(Cpu* cpu, u16 address, int on) { cpu->set_breakpoint(address, on != 0); }
API int v16_step(Cpu* cpu) { return cpu->step(); }
API int v16_run(Cpu* cpu, u64 limit, int resume) { return cpu->run(limit, resume != 0); }
API int v16_run_cycles(Cpu* cpu, u64 cycles, int resume) { return cpu->run_cycles(cycles, resume != 0); }
API int v16_step_back(Cpu* cpu) { return cpu->step_back(); }

API void v16_state(const Cpu* cpu, StateInfo* out) {
    const State& s = cpu->state();
    *out = {};
    std::copy(s.r, s.r + 8, out->r);
    out->pc = s.pc; out->sp = s.sp; out->flags = s.flags; out->ir = s.ir; out->ext = s.ext;
    out->status = s.status; out->fault = s.fault; out->fault_address = s.fault_address;
    out->instructions = s.instructions; out->cycles = s.cycles;
    out->mem_reads = s.mem_reads; out->mem_writes = s.mem_writes;
    out->cache_hits = s.cache.hits; out->cache_misses = s.cache.misses;
    out->cache_write_backs = s.cache.write_backs;
    out->history = cpu->history_size();
    out->forwarded = info(s.forwarded);
    out->stalled = info(s.stalled);
}

API void v16_read(const Cpu* cpu, u16 address, int count, u16* out) {      // as the CPU sees it now
    for (int i = 0; i < count; i++, address += 2) out[i] = cpu->peek(address);
}
API void v16_read_physical(const Cpu* cpu, u32 address, int count, u16* out) {   // RAM by physical address (bank.hpp)
    for (int i = 0; i < count; i++, address += 2) out[i] = cpu->peek_physical(address);
}
// The engine's mapper for any setting of its registers, for tests: the frame, and whether it refuses the access.
API u32 v16_frame(u16 address, const Banks* banks) { return frame_of(address, *banks); }
API int v16_bank_denied(u16 address, int write, u16 pc, const Banks* banks) { return bank_denied(address, write != 0, pc, *banks); }
API u32 v16_ram_bytes() { return RAM_BYTES; }

API int v16_recent(const Cpu* cpu, int age, Trace* out) {
    const Trace* trace = cpu->recent(age);
    if (trace) *out = *trace;
    return trace != nullptr;
}

API void v16_cache_lines(const Cpu* cpu, CacheLine* out) {
    std::copy(cpu->state().cache.line, cpu->state().cache.line + MAX_LINES, out);
}

// ------------------------------------------------------------ devices

API void v16_input(Cpu* cpu, int kind, u32 value) { cpu->input(InputKind(kind), value); }
API int v16_input_count(const Cpu* cpu) { return int(cpu->inputs().size()); }
API void v16_get_inputs(const Cpu* cpu, Input* out) { std::copy(cpu->inputs().begin(), cpu->inputs().end(), out); }
API void v16_set_inputs(Cpu* cpu, const Input* in, int count) { cpu->set_inputs({in, in + count}); }
API void v16_devices(const Cpu* cpu, Devices* out) { *out = cpu->state().devices; }
API void v16_storage(Cpu* cpu, int at, int count, u16* words, int write) {
    Store& disk = cpu->world().disk;
    for (int i = 0; i < count; i++) if (write) disk.set(at + i, words[i]); else words[i] = disk[at + i];
}
// The scene as it is shown: its state, then its table
API void v16_scene(const Cpu* cpu, int at, int count, u16* words) {
    const int page = cpu->state().devices.scene_page;
    for (int i = at; i < at + count; i++) *words++ = cpu->world().scene[i < SCENE_STATE && page ? SCENE_WORDS + i : i];
}
// The bytes that were sent on the serial line, from number `from` on
API void v16_line(const Cpu* cpu, u32 from, int count, u16* out) {
    for (int i = 0; i < count; i++) out[i] = cpu->world().line[(from + i) % 0x10000];
}
API void v16_video(const Cpu* cpu, int at, int count, u16* words) {
    for (int i = 0; i < count; i++) words[i] = cpu->world().video[at + i];
}
API void v16_bus(Cpu* cpu, BusUse* out, int clear) {
    std::copy(cpu->bus(), cpu->bus() + UNITS + 1, out);
    if (clear) std::fill(cpu->bus(), cpu->bus() + UNITS + 1, BusUse{});
}
API void v16_watch(Cpu* cpu, u32 units) { cpu->watch(units); }
API int v16_is_code(const Cpu* cpu, u16 address) { return cpu->is_code(address); }

// Direct access for tests
API u16 v16_alu(u8 op, u16 a, u16 b, u16* flags) {
    const AluResult out = alu(op, a, b);
    *flags = out.flags;
    return out.value;
}
API int v16_is_valid(u8 op) { return is_valid(op); }
