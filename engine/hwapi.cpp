// C interface to the hardware model and its circuits, called from v16/hardware.py.
// Structures are returned as JSON because they are for display, not for the fast path.
#include <algorithm>
#include <atomic>
#include <cstring>
#include <map>
#include <thread>
#include "hardware.hpp"

#if defined(_WIN32)
#define API extern "C" __declspec(dllexport)
#else
#define API extern "C" __attribute__((visibility("default")))
#endif

using namespace v16;

// A hardware machine plus the text of its last reply.
struct Bench {
    Hardware hw;
    std::string reply;
    std::string difference;
};

template <class T>
static std::string numbers(const T& items) {
    std::string out = "[";
    bool first = true;
    for (auto v : items) { out += (first ? "" : ",") + std::to_string(v); first = false; }
    return out + "]";
}

static std::string write(const Cycle& c) {
    return "{\"number\":" + std::to_string(c.number) + ",\"repeat\":" + std::to_string(c.repeat) +
           ",\"wait\":" + (c.wait ? "true" : "false") + ",\"before\":" + numbers(c.before) +
           ",\"after\":" + numbers(c.after) + ",\"address\":" + std::to_string(c.address) +
           ",\"data\":" + std::to_string(c.data) + ",\"access\":" + std::to_string(c.access) +
           ",\"outcome\":" + std::to_string(c.outcome) + ",\"external\":" + std::to_string(c.external) +
           ",\"ports\":" + numbers(c.ports) + "}";
}

static const std::map<std::string, Circuit>& library() {
    static const std::map<std::string, Circuit> circuits = [] {
        std::map<std::string, Circuit> all;
        auto add = [&](Circuit c) { std::string name = c.name; all.emplace(std::move(name), std::move(c)); };
        add(make_half_adder());
        add(make_full_adder());
        add(make_adder(Adder::Ripple));
        add(make_adder(Adder::Lookahead));
        add(make_flip_flop());
        const Hardware hw;
        for (int i = 0; i < PARTS; i++) add(*hw.part(i).circuit);
        return all;
    }();
    return circuits;
}

static const Circuit* find(const char* name) {
    const auto it = library().find(name);
    return it == library().end() ? nullptr : &it->second;
}

API Bench* v16_hw_create() { return new Bench; }
API void v16_hw_destroy(Bench* b) { delete b; }

API const char* v16_hw_describe(Bench* b) {
    b->reply = b->hw.describe();
    return b->reply.c_str();
}

// Runs the latest `count` instructions of the engine's history through the hardware model,
// starting from the engine's state before the first of them, and compares after each one.
// `keep` stops after that many of them. After a mistake the board starts again from the correct state.
// A few instructions before them are run first, so that registers which the engine does not
// have (ALUOut, MDR, ...) hold what they really held. Only a broken board makes use of them.
API const char* v16_hw_replay(Bench* b, const Cpu* cpu, int count, int keep) {
    count = std::min(count, cpu->history_size());
    const int total = std::min(count + 16, cpu->history_size());
    Store memory = cpu->memory();
    World world = cpu->world();
    std::vector<std::vector<MemoryUndo>> redo(total);
    std::vector<std::vector<World::Change>> drawn(total);       // the same for the memories of the devices
    for (int age = 0; age < total; age++) {
        const Record& r = cpu->record(age);
        for (int i = r.undo_count - 1; i >= 0; i--) {
            const u32 a = r.undo[i].address;
            redo[age].insert(redo[age].begin(), {a, memory[a >> 1]});
            memory.set(a >> 1, r.undo[i].old);
        }
        cpu->changes(age, [&](const World::Change& c) {
            if (c.kind == World::RAM) {                      // CLEAR: RAM, kept with the undo of stores
                redo[age].insert(redo[age].begin(), {c.at << 1, memory[c.at]});
                memory.set(c.at, c.old);
                return;
            }
            drawn[age].push_back({c.at, world.of(c.kind)[c.at], c.kind});
            world.undo(c);
        });
    }
    b->reply = "[";
    bool correct = false;                                    // the board may go on from where it is
    for (int age = total - 1; age >= std::max(0, count - keep); age--) {
        if (age >= count - 1 || !correct)
            b->hw.load(cpu->record(age).before, memory, cpu->executable(), world, age == total - 1 ? nullptr : &b->hw.regs);
        std::vector<Cycle> cycles;
        const u16 pc = b->hw.regs[X_PC];
        b->hw.step(age < count ? &cycles : nullptr);
        for (const MemoryUndo& w : redo[age]) memory.set(w.address >> 1, w.old);
        for (auto c = drawn[age].rbegin(); c != drawn[age].rend(); ++c) world.undo(*c);
        if (age >= count) continue;
        if (age) cpu->deliver(b->hw.devices, b->hw.instructions, b->hw.cycles);     // the next state already has them
        if (age && b->hw.status == READY) b->hw.devices.tick(b->hw.cycles);
        const State& after = age ? cpu->record(age - 1).before : cpu->state();
        std::string text;
        for (const Cycle& c : cycles) text += (text.empty() ? "" : ",") + write(c);
        const std::string difference = b->hw.compare(after, memory, world);
        correct = difference.empty();
        b->reply += std::string(age == count - 1 ? "" : ",") + "{\"pc\":" + std::to_string(pc) + ",\"difference\":" +
                    quote(difference) + ",\"cycles\":[" + text + "]}";
    }
    b->reply += "]";
    return b->reply.c_str();
}

// Starts the hardware from the engine's current state, then runs both independently,
// comparing everything after every instruction. Returns how many instructions agreed.
API u64 v16_hw_lockstep(Bench* b, Cpu* cpu, u64 limit) {
    b->difference.clear();
    b->hw.load(cpu->state(), cpu->memory(), cpu->executable(), cpu->world());
    for (u64 i = 0; i < limit; i++) {
        if (cpu->state().status == READY) cpu->deliver(b->hw.devices, b->hw.instructions, b->hw.cycles);
        if (!cpu->step()) return i;
        b->hw.step();
        b->difference = b->hw.compare(cpu->state(), cpu->memory(), cpu->world());
        if (!b->difference.empty()) return i;
    }
    return limit;
}
API const char* v16_hw_difference(Bench* b) { return b->difference.c_str(); }

// Starts the hardware from the engine's current state and lets it execute alone, right or wrong.
API const char* v16_hw_alone(Bench* b, const Cpu* cpu, u64 limit) {
    b->hw.load(cpu->state(), cpu->memory(), cpu->executable(), cpu->world());
    for (u64 i = 0; i < limit && b->hw.step(); i++) {}
    const Hardware& h = b->hw;
    b->reply = "{\"status\":" + std::to_string(int(h.status)) + ",\"hung\":" + (h.hung ? "true" : "false") +
               ",\"fault\":" + std::to_string(h.fault) + ",\"instructions\":" + std::to_string(h.instructions) +
               ",\"pc\":" + std::to_string(h.regs[X_PC]) + ",\"r\":" + numbers(std::vector<u16>(h.regs.begin(), h.regs.begin() + 8)) + "}";
    return b->reply.c_str();
}
API int v16_hw_read(const Bench* b, int address) {
    return address < 0 || address > 0xFFFE ? 0 : b->hw.peek(u16(address));
}

// Injects every possible single fault of one part in turn, while the program runs from the
// engine's present state. `noticed` holds two numbers for each node, for stuck at 0 and stuck
// at 1: the instructions that still agreed, -1 if nothing differed within `limit` instructions,
// or -2 if the node is a constant.
//
// A fault can only matter in an instruction where it changes an output of its part. The healthy
// run records the inputs of the part in every cycle, and 64 cycles at a time show where that is.
// Only those instructions are then executed on the broken board and compared with the engine. The
// board goes on with the next instruction if a register the engine does not have is now different.
API int v16_hw_coverage(const Bench* b, const Cpu* cpu, int part, int limit, int* noticed) {
    if (part < 0 || part >= PARTS) return 0;
    const Circuit& c = *b->hw.part(part).circuit;
    const int total = int(c.cells.size()) * 2;

    struct Batch { Values inputs; std::vector<u64> outputs; std::vector<int> instruction; };
    std::vector<Batch> batches;
    std::vector<std::array<u16, REGS>> before;               // healthy registers before each instruction
    size_t offset = 0;
    for (int i = 0; i < part; i++) offset += b->hw.part(i).circuit->in.size() + b->hw.part(i).circuit->out.size();
    {
        Hardware hw = b->hw;
        hw.set_faults({});
        Cpu engine = *cpu;
        hw.load(engine.state(), engine.memory(), engine.executable(), engine.world());
        std::vector<Cycle> cycles;
        for (int done = 0; done < limit; done++) {
            before.push_back(hw.regs);
            if (!hw.step(&cycles)) break;
            for (const Cycle& cycle : cycles) {
                if (batches.empty() || batches.back().instruction.size() == 64) batches.push_back({Values(c.cells.size()), {}, {}});
                Batch& to = batches.back();
                const int lane = int(to.instruction.size());
                for (size_t p = 0; p < c.in.size(); p++)
                    for (size_t i = 0; i < c.in[p].nodes.size(); i++)
                        to.inputs[c.in[p].nodes[i]] |= (cycle.ports[offset + p] >> i & 1) << lane;
                to.instruction.push_back(done);
            }
            cycles.clear();
        }
        for (Batch& to : batches) {
            Values v = to.inputs;
            c.evaluate(v);
            for (const Port& port : c.out) for (int n : port.nodes) to.outputs.push_back(v[n]);
        }
    }

    std::atomic<int> next{0};
    const auto work = [&] {
        Hardware hw = b->hw;
        for (int i; (i = next++) < total;) {
            const Gate type = c.cells[i / 2].type;
            noticed[i] = type == Gate::Zero || type == Gate::One ? -2 : -1;
            if (noticed[i] == -2) continue;
            hw.set_faults({{part, i / 2, i % 2 != 0}});
            Cpu engine = *cpu;
            engine.enable_history(false);
            int at = 0;                                      // instructions the engine has executed
            bool running = false;                            // the board is at the same place, with its own inner registers
            const auto execute = [&](int instruction) {
                if (!running) {
                    for (; at < instruction; at++) engine.step();
                    hw.load(engine.state(), engine.memory(), engine.executable(), engine.world(), &before[instruction]);
                }
                engine.step();
                hw.step();
                at++;
                if (!hw.compare(engine.state(), engine.memory(), engine.world()).empty()) noticed[i] = instruction;
                running = at < int(before.size()) && hw.regs != before[at];
            };
            for (const Batch& batch : batches) {
                Values v = batch.inputs;
                c.evaluate(v, {{i / 2, i % 2 != 0}});
                u64 changed = 0;
                size_t o = 0;
                for (const Port& port : c.out) for (int n : port.nodes) changed |= v[n] ^ batch.outputs[o++];
                for (size_t lane = 0; lane < batch.instruction.size() && noticed[i] == -1; lane++) {
                    const int instruction = batch.instruction[lane];
                    while (running && at < instruction && noticed[i] == -1) execute(at);
                    if (noticed[i] == -1 && at <= instruction && (running || changed >> lane & 1)) execute(instruction);
                }
            }
        }
    };
    std::vector<std::thread> crew(std::max(1u, std::thread::hardware_concurrency()));
    for (std::thread& t : crew) t = std::thread(work);
    for (std::thread& t : crew) t.join();
    return total;
}

// faults: triples of part, node, value
API int v16_hw_set_faults(Bench* b, const int* f, int count) {
    std::vector<Fault> faults;
    for (int i = 0; i < count; i++, f += 3) {
        const int nodes = f[0] < 0 ? REGS * 16 : f[0] < PARTS ? int(b->hw.part(f[0]).circuit->cells.size()) : 0;
        if (f[0] < -1 || f[1] < 0 || f[1] >= nodes) return 0;
        faults.push_back({f[0], f[1], f[2] != 0});
    }
    b->hw.set_faults(faults);
    return 1;
}

// Reads a drawing: triples of gate type and two nodes. Every gate must come after the gates it uses,
// so there can be no loop.
static bool read_cell(AdderCell& cell, int inputs, const int* gates, int count, int sum, int carry) {
    if (inputs < 2 || inputs > 3 || count < 0 || count > 1000) return false;
    for (int i = 0; i < count; i++, gates += 3) {
        const bool known = gates[0] >= int(Gate::Not) && gates[0] <= int(Gate::Xnor);
        if (!known || gates[1] < 0 || gates[1] >= inputs + i || gates[2] < 0 || gates[2] >= inputs + i) return false;
        cell.gates.push_back({Gate(gates[0]), gates[1], gates[2]});
    }
    cell.sum = sum;
    cell.carry = carry;
    return sum >= 0 && sum < inputs + count && carry >= 0 && carry < inputs + count;
}

// kind: 0 ripple, 1 lookahead, 2 a ripple adder made of sixteen copies of the full adder that follows
API int v16_hw_install_adder(Bench* b, int kind, const int* gates, int count, int sum, int carry) {
    AdderCell cell;
    if (kind < 0 || kind > 2 || (kind == 2 && !read_cell(cell, 3, gates, count, sum, carry))) return 0;
    b->hw.install_adder(Adder(kind), kind == 2 ? &cell : nullptr);
    return 1;
}

// ------------------------------------------------------------ single circuits

// A circuit of the library, or null. It is never destroyed.
API const Circuit* v16_circuit_find(const char* name) { return find(name); }

// A circuit from a drawing: the half or full adder itself, or sixteen full adders in a row.
API const Circuit* v16_circuit_create(int inputs, const int* gates, int count, int sum, int carry, int sixteen) {
    AdderCell cell;
    if (!read_cell(cell, inputs, gates, count, sum, carry) || (sixteen && inputs != 3)) return nullptr;
    return new Circuit(sixteen ? make_adder(Adder::Custom, &cell) : make_cell(cell, inputs));
}
API void v16_circuit_destroy(const Circuit* c) { delete c; }

API const char* v16_circuit_names() {
    static const std::string names = [] {
        std::string out;
        for (const auto& c : library()) out += (out.empty() ? "" : " ") + c.first;
        return out;
    }();
    return names.c_str();
}

API const char* v16_circuit_json(const Circuit* c) {
    static thread_local std::string reply;
    reply = c->json();
    return reply.c_str();
}

// Evaluates `count` input sets, 64 at a time. Inputs and outputs are one u64 per port.
API int v16_circuit_evaluate(const Circuit* c, int count, const u64* inputs, u64* outputs) {
    if (c->feedback) return 0;
    Values v = c->blank();
    const size_t ins = c->in.size(), outs = c->out.size();
    for (int base = 0; base < count; base += 64) {
        const int lanes = std::min(64, count - base);
        std::fill(v.begin(), v.end(), 0);
        for (int lane = 0; lane < lanes; lane++)
            for (size_t p = 0; p < ins; p++)
                for (size_t i = 0; i < c->in[p].nodes.size(); i++)
                    v[c->in[p].nodes[i]] |= (inputs[(base + lane) * ins + p] >> i & 1) << lane;
        c->evaluate(v);
        for (int lane = 0; lane < lanes; lane++)
            for (size_t p = 0; p < outs; p++) outputs[(base + lane) * outs + p] = c->get(v, int(p), lane);
    }
    return 1;
}

// Unit-delay simulation through a sequence of input sets. Reply: the settled value of every
// node after the first set, then for each later set its changes as [time, node, value].
static std::string settle(const Circuit& c, const u64* inputs, int count, const std::vector<Stuck>& faults) {
    Values v = c.blank();
    const size_t ins = c.in.size();
    std::vector<Change> changes;
    c.settle(v, std::vector<u64>(inputs, inputs + ins), changes, faults);
    std::vector<int> start;
    for (u64 w : v) start.push_back(int(w & 1));
    std::string steps;
    for (int i = 1; i < count; i++) {
        changes.clear();
        const bool stable = c.settle(v, std::vector<u64>(inputs + i * ins, inputs + (i + 1) * ins), changes, faults);
        std::string list;
        for (const Change& ch : changes)
            list += (list.empty() ? "[" : ",[") + std::to_string(ch.time) + "," + std::to_string(ch.node) + "," + (ch.value ? "1" : "0") + "]";
        steps += std::string(i > 1 ? "," : "") + "{\"stable\":" + (stable ? "true" : "false") + ",\"changes\":[" + list + "]}";
    }
    return "{\"start\":" + numbers(start) + ",\"steps\":[" + steps + "]}";
}

API const char* v16_circuit_settle(const Circuit* c, const u64* inputs, int count) {
    static thread_local std::string reply;
    reply = settle(*c, inputs, count, {});
    return reply.c_str();
}

// Same, for a part of a particular machine, with its faults and installed adder.
API const char* v16_hw_settle(Bench* b, int part, const u64* inputs, int count) {
    b->reply = part >= 0 && part < PARTS ? settle(*b->hw.part(part).circuit, inputs, count, b->hw.faults_in(part)) : "";
    return b->reply.c_str();
}

// ------------------------------------------------------------ exhaustive adder check

// Checks every A for each B in [b_from, b_to) against integer arithmetic, 64 values of A at
// a time. Returns the number of wrong cases. All 65536 B values cover every possible input.
API u64 v16_prove_adder(const Circuit* c, int subtract, int b_from, int b_to) {
    if (c->name.compare(0, 6, "adder_") != 0) return ALL;
    Values v = c->blank();
    c->evaluate(v);
    u64 low[6];
    for (int k = 0; k < 6; k++) { low[k] = 0; for (int l = 0; l < 64; l++) low[k] |= u64(l >> k & 1) << l; }
    for (int k = 0; k < 6; k++) v[c->in[0].nodes[k]] = low[k];
    c->set(v, 2, subtract);
    u64 wrong = 0;
    for (int b = b_from; b < b_to; b++) {
        c->set(v, 1, u64(b));
        for (u32 a = 0; a < 0x10000; a += 64) {
            for (int k = 6; k < 16; k++) v[c->in[0].nodes[k]] = a >> k & 1 ? ALL : 0;
            c->evaluate(v);
            // Expected sums for the 64 values of A are x, x+1, ... x+63.
            const u32 x = a + (subtract ? 0x10000u - u32(b) : u32(b)), x15 = (a & 0x7FFF) + (subtract ? (~u32(b) & 0x7FFF) + 1 : u32(b) & 0x7FFF);
            const auto column = [&](u32 start, int bit) -> u64 {     // bit `bit` of start+l for each l
                const int shift = start & 63;
                if (bit < 6) return shift ? low[bit] >> shift | low[bit] << (64 - shift) : low[bit];
                const u64 rolled = shift ? ALL << (64 - shift) : 0;  // lanes where the low 6 bits wrapped
                const u32 high = start >> 6;
                return (high >> (bit - 6) & 1 ? ~rolled : 0) | ((high + 1) >> (bit - 6) & 1 ? rolled : 0);
            };
            u64 bad = v[c->out[1].nodes[0]] ^ column(x, 16);
            for (int bit = 0; bit < 16; bit++) bad |= v[c->out[0].nodes[bit]] ^ column(x, bit);
            bad |= v[c->out[2].nodes[0]] ^ column(x15, 15);
            for (; bad; bad &= bad - 1) wrong++;
        }
    }
    return wrong;
}
