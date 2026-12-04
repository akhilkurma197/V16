// Timing model of a classic five-stage pipeline: IF ID EX MEM WB.
//
// It watches the instructions the CPU actually executes and works out in which
// clock cycle each one would enter each stage. An instruction enters a stage once
// (a) it has finished the previous stage, (b) the instruction ahead has left the
// stage, and (c) for EX, its source operands are available.
#pragma once
#include <algorithm>
#include "isa.hpp"

namespace v16 {

constexpr int REG_SP = 8, REG_FLAGS = 9, TRACKED = 10;

enum Redirect : u8 { SEQUENTIAL, AFTER_ID, AFTER_EX, AFTER_MEM };

// What the pipeline needs to know about one executed instruction.
struct Retired {
    u16 reads = 0;        // bit per tracked register
    u16 writes = 0;
    u16 from_memory = 0;  // subset of writes whose value arrives from MEM
    u16 words = 1;
    u16 execute = 1;
    u16 memory = 0;       // cycles of data access, 0 if none
    Redirect redirect = SEQUENTIAL;
};

struct Pipeline {
    bool forwarding = true;
    u64 stage[5] = {};          // cycle in which the latest instruction entered each stage
    u64 ready[TRACKED] = {};    // first cycle an instruction may enter EX using this register
    u64 fetch_from = 1;         // earliest fetch after a control transfer
    u64 cycles = 0;
    u64 data_stalls = 0, control_stalls = 0, memory_stalls = 0, execute_stalls = 0;
    bool started = false;

    void retire(const Retired& r) {
        const u64 ex_free = stage[3], id_free = stage[2], if_free = stage[1];

        u64 fetch = started ? if_free : 1;
        if (fetch_from > fetch) {
            control_stalls += fetch_from - fetch;
            fetch = fetch_from;
        }
        const u64 decode = std::max(fetch + r.words, id_free);

        u64 execute = std::max(decode + 1, ex_free);
        u64 operands = 0;
        for (int i = 0; i < TRACKED; i++)
            if (r.reads >> i & 1) operands = std::max(operands, ready[i]);
        if (operands > execute) {
            data_stalls += operands - execute;
            execute = operands;
        }

        const u64 memory = std::max(execute + r.execute, stage[4]);
        const u64 memory_cycles = std::max<u64>(r.memory, 1);
        const u64 write_back = memory + memory_cycles;
        execute_stalls += r.execute - 1;
        memory_stalls += memory_cycles - 1;

        for (int i = 0; i < TRACKED; i++) {
            if (!(r.writes >> i & 1)) continue;
            if (!forwarding) ready[i] = write_back + 1;   // ID reads in the producer's WB cycle
            else ready[i] = r.from_memory >> i & 1 ? write_back : execute + r.execute;
        }
        switch (r.redirect) {
            case SEQUENTIAL: fetch_from = 0; break;
            case AFTER_ID:   fetch_from = decode + 1; break;
            case AFTER_EX:   fetch_from = execute + r.execute; break;
            case AFTER_MEM:  fetch_from = write_back; break;
        }
        stage[0] = fetch; stage[1] = decode; stage[2] = execute; stage[3] = memory; stage[4] = write_back;
        cycles = write_back;
        started = true;
    }
};

}  // namespace v16
