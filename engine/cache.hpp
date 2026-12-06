// Data-cache timing model. It tracks which lines would be present and dirty; the
// data itself always lives in main memory, so the cache can never change a result.
#pragma once
#include "isa.hpp"

namespace v16 {

constexpr u16 HIT_CYCLES = 1;
constexpr u16 MEMORY_CYCLES = 10;
constexpr int MAX_LINES = 64;

struct CacheLine {
    u32 block;      // physical address / line size
    u8 valid;
    u8 dirty;
    u32 last_used;
};

enum CacheOutcome : u16 { NO_CACHE, HIT, MISS, DEVICE };     // DEVICE: not memory, so never cached

struct Cache {
    u16 lines = 16, ways = 2, line_bytes = 8;   // lines == 0 disables the cache
    u32 clock = 0;
    u64 hits = 0, misses = 0, write_backs = 0;
    CacheLine line[MAX_LINES] = {};

    CacheOutcome access(u32 address, bool write, u16& cycles) {   // a physical address (bank.hpp)
        if (lines == 0) {
            cycles = MEMORY_CYCLES;
            return NO_CACHE;
        }
        const u32 block = address / line_bytes;
        CacheLine* set = line + (block % (lines / ways)) * ways;
        CacheLine* victim = set;
        clock++;
        for (int i = 0; i < ways; i++) {
            if (set[i].valid && set[i].block == block) {
                set[i].last_used = clock;
                set[i].dirty |= write;
                hits++;
                cycles = HIT_CYCLES;
                return HIT;
            }
            if (victim->valid && (!set[i].valid || set[i].last_used < victim->last_used))
                victim = set + i;
        }
        misses++;
        cycles = MEMORY_CYCLES;
        if (victim->valid && victim->dirty) {
            write_backs++;
            cycles += MEMORY_CYCLES;
        }
        *victim = {block, 1, u8(write), clock};
        return MISS;
    }

    // CLEAR wrote [first, first + bytes) behind the cache: its lines are dropped, dirty ones without being written
    // back (what they held is superseded by the zeros), so the next access is a miss that fetches the cleared RAM.
    void forget(u32 first, u32 bytes) {
        for (int i = 0; i < lines && i < MAX_LINES; i++) {
            const u32 at = line[i].block * line_bytes;
            if (line[i].valid && at >= first && at < first + bytes) line[i].valid = line[i].dirty = 0;
        }
    }
};

}  // namespace v16
