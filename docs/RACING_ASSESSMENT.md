# V16 Racing: where the limits are, and what would move them

A technical assessment before any change to the architecture. Nothing in it has been built on the main line except
where it says so. Every number was measured on this laptop on 5 December 2026 (commit 2a64c01) unless it is marked
*estimate*. Gameplay stays on the V16: nothing here moves a decision of the race to the laptop.

## 1. Memory, exactly

The V16 has 32,768 words of address space (SYSTEM.md section 2): 8,192 for vectors and kernel, **21,984 of program
memory**, 32 of stack reserve, 512 of stack, 2,048 of devices. Racing uses all 21,984 words: 12,258 of code and
9,726 of data. **0 words are free.** The breakdown, from the symbol table of the build (`F_` and `G_`/`V_`/`T_`
symbols, the size of each up to the next one), adds up to exactly 21,984:

| Part | Code | Data | Total | What the data is |
|---|---|---|---|---|
| Track position, laps, order (`locate`, `passed`, `rank`, `load_track`) | 1,207 | 4,444 | **5,651** | the track file 3,232; direction and length tables `tx`/`ty`/`path` 1,200 (400 each) |
| Rivals and racing line (`rival`, `find_pace`, `smooth`, `prepare`, `driver`) | 2,255 | 1,211 | **3,466** | racing line `lx`/`ly` 800, pace 400 |
| Ghost, records, files | 584 | 2,516 | **3,100** | two ghost laps of 1,200 words each |
| Physics (`drive` 1,657, `grip`, `slip`, gears) | 2,288 | 286 | **2,574** | the car table 112, tyre curve 66, steering limits 32, torque curve 36 |
| Menu, text, keys | 1,411 | 433 | **1,844** | words of the menu and the key list |
| Collision (`touch` 616, `barrier` 598, `put_on_road`) | 1,435 | 10 | **1,445** | |
| Output to the laptop (scene, sound, V16 map) | 1,370 | 30 | **1,400** | |
| Race loop and timing (`simulate`, `race`, `result`) | 1,241 | 0 | **1,241** | |
| Arithmetic helpers (`m8`, sine, cosine, `face`, `size_of`) | 464 | 66 | **530** | quarter sine table 66 |
| Car state, 6 cars × 50 words | 0 | 300 | **300** | |
| Single variables (state of the race and menu) | | 56 | **56** | |
| Locals of functions (VC locals are static) | | 85 | **85** | |
| Constants the compiler places (strings, tables in code) | | 289 | **289** | |
| Startup | 3 | | **3** | |
| **Sum** | **12,258** | **9,726** | **21,984** | |

The stack is separate (512 words at `0xEC00`); Racing's deepest use measured over a race is **26 words**. There is
no heap and no temporary buffer: every temporary is a static local. The scene (what the laptop draws) is not in
program memory; it goes out through the SCENE device registers.

**Overhead and duplicates.**
* The compiler's `fast` (short assembly helpers copied into 17 hot functions) costs **966 words** of code: the same
  program without `fast` is 11,292 words of code. It buys speed: without it the step does not fit in 80,000 cycles.
* Derived tables: `tx`/`ty`/`path` (1,200) are computed from the track file at load; `lx`/`ly`/`pace` (1,200) are
  the rivals' line. They could be recomputed on demand instead of stored, but each costs time in every step, which
  there is none of either (section 2).
* The ghost (2,400 words) is used only in time trial; the menu (1,844 words) only outside a race. Neither is needed
  at the same moment as the other, which is what overlays (section 3) would use.

## 2. Where the time goes

A step is 80,000 cycles (30 Hz at 2.4 MHz). In the worst case (six hard cars in a pack, 900 steps, all tracks and
weathers, `tests/bench_racing.py`) a step takes **76,600–77,300 cycles on average (96 %)**; 1 in 7 steps is longer
than 80,000 and the next ones catch up. When the pack is in contact for seconds (Neon City, dry) the race falls up to
59.5 ms behind, once (before option A; section 10 has the numbers after it).

Measured on the engine over 600 steps of six cars in rain (share of instructions executed):

| Where | Share |
|---|---|
| `drive()` (the physics of one car), without its helpers | 28 % |
| `m8()`: fixed-point multiplication (a × b / 256), built from 16-bit `MUL` | 13 % |
| `rival()` | 11 % |
| `locate()` (where on the track) | 10 % |
| sine and cosine (`by_sin`, `by_cos`) | 8.6 % |
| `shift_gears`, `grip`, `hold`, `size_of`, `face` | 17 % together |
| sending the scene, sound, the V16 map | 9 % |
| the kernel (interrupts, system calls) | 2.6 % |

Per step in the worst case: **14,391 instructions, 5.56 cycles each** (multi-cycle CPU), **19 % of data accesses miss
the cache** (16 lines × 8 bytes, 2-way; a miss costs 10 cycles).

**Why.**
1. *Fixed-point multiplication is emulated.* `MUL` gives only the low 16 bits of the product. A physics value × a
   factor of 256 needs the high bits, so `m8()` splits both numbers and multiplies four times. With sine and cosine
   that is about **22 %** of all instructions.
2. *Cycles per instruction.* The multi-cycle CPU takes 4–6 cycles for an ordinary instruction. The five-stage
   pipeline model of ISA.md, with forwarding, needs **38,220 cycles** for the same worst step instead of about 77,000.
3. *Cache.* 128 bytes of data cache for 9,726 words of data. Measured with larger caches (the engine's cache is
   configurable; the race is the same, only the time changes): **512 B −7 %, 1 KB −10.7 %, 2 KB −13 %** of the cycles.
4. *Collisions* cost most when several cars touch at once: each pair is a turned-box test (`touch`, 616 words).
5. *AI scheduling* is already halved: each rival decides 15 times a second, alternating.

The compiler's output is not the main problem: `fast` already inlines the short helpers in the hot functions, and
locals are static (no stack frames). Hand-written assembly for `drive()` would be shorter but needs program memory
that is not there.

## 3. Memory: what could be added

| Option | Words gained for Racing | Changes | Approval |
|---|---|---|---|
| **A. Extra memory at `0x2000`–`0x2FFF`** for one program at a time. *Approved and merged (745272e); the kernel also clears it when its program ends (7cf4700).* | **2,048** (the branch moves the racing line and one ghost there: 2,000 words free in program memory) | the published map (that range was "kernel code"; the kernel ends at `0x1C1C`, the build now refuses a kernel past `0x2000`), a program flag `extra`, the kernel refuses a second such program and clears the area. ISA, `.APP` layout, decoder, Step Back unchanged. | **yes** (published map) |
| B. Load programs lower / pack the kernel | about 3,400 | the load address of every `.APP`, the program window of COMPUTER.md, the map | yes |
| C. **Banks**: a device register selects which 16 KB of a larger RAM appear in a window (for example `0x8000`–`0xBFFF`) | 8,192 per bank, as many banks as wanted (e.g. 64 KB = 4 banks) | memory system of the engine and the gate-level hardware, the decoder, Step Back, snapshots, the swap of each process; programs must switch banks (the compiler would need to know) | yes |
| D. Wider addresses (24-bit) | up to 8 M words | the ISA, every instruction that addresses memory, the assembler and compiler | yes; not recommended |
| E. Overlays: load the menu code or the race code from disk as needed | about 1,800 (menu) | only the program and the toolchain (a linker feature); no hardware change | no (architecture kept), but a large toolchain job |

*The laptop's RAM as backing store.* Banks (C) live in the engine's memory on the laptop: 64 KB of extra V16 RAM is
nothing for the laptop (the server uses about 200 MB, section 9). Swapping to the V16 disk already exists for
processes. RAM on the laptop is not the limit; the V16's 16-bit address is.

**What option A bought** (December 2026). Racing went from 21,984 of 21,984 words to 20,027 after the merge (the
racing line and the best ghost moved; indexing them through an address costs 40 words of code), and to 20,842 with
cheaper car contact (section 10): **1,142 words free**.

**Per-car handling tables, investigated.** The steering limit (`most_steer[]`) is one table for all cars, worked out
for 14 m/s² of side grip. What the cars can really hold, from the car table (grip + downforce at that speed, × the
wet factor):

| m/s² | 20 m/s | 35 m/s | 50 m/s | 70 m/s |
|---|---|---|---|---|
| Falcon GT, dry / rain | 13.1 / 9.7 | 13.6 / 10.0 | 14.2 / 10.5 | 15.4 / 11.4 |
| Brute V8 | 12.4 / 8.7 | 12.6 / 8.8 | 13.0 / 9.1 | 13.8 / 9.6 |
| Rallye 4 | 12.9 / 10.8 | 13.2 / 11.1 | 13.7 / 11.5 | 14.6 / 12.2 |
| Apex LM | 12.6 / 9.6 | 13.5 / 10.2 | 14.8 / 11.2 | 17.3 / 13.2 |

In the dry the shared table is 11 % too generous (Brute V8, slow) to 24 % too strict (Apex LM, fast, its downforce);
in rain it asks 6–60 % more than the tyres hold. Four tables (128 words) would fix the dry and still be wrong in the
rain. Better and smaller: `drive()` already knows the car's grip at this speed and in this weather every step, so the
path part of the limit can be scaled by it (about 20 words, no table). That changes how every car steers, so it needs
its own telemetry before and after (as in RACING.md section 4); it is proposed, not built.

## 4. Simulation frequency

| Target | Cycles per step | Needed speed-up | How |
|---|---|---|---|
| 30 Hz now | 80,000 | (96 % used) | |
| 30 Hz with room for more | 80,000 | 1.3× | cache 2 KB (−13 %) + `MULH` (*estimate* −13 %, from the 22 % that multiplication and sine take) |
| 60 Hz | 40,000 | 2× | pipeline CPU (38,220, measured: no room left), or clock 4.8 MHz, or pipeline + cache + `MULH` (*estimate* about 2.6×, with room) |
| 120 Hz | 20,000 | 4× | clock 4.8 MHz **and** pipeline + cache; or clock 9.6 MHz |

The picture is already drawn at up to 120 frames a second by the laptop, between V16 states. What a higher V16 rate
gives is shorter input delay (33 ms now in the worst case) and finer collisions, not smoother pictures.

The engine simulates the V16 at about 105 million V16 cycles a second on this laptop; 2.4 MHz is about 2 % of
that. The whole server, which also sends the states and pictures to the browser, uses about 0.55 of a core during a
race (section 9); a 4× faster V16 would add about 7 % of a core for the engine (*estimate*, from the 105 MHz), plus
more states to send if the rate rises. The limit for a faster clock
is the gate-level hardware, which runs the race in lockstep in the tests, and the fact that the clock is published.

**Substeps.** Physics at 60 Hz with rivals at 15 Hz would need the physics part (`drive`, `touch`, `barrier`,
`locate`, about 60 % of a step: *estimate* from the table in section 2) twice per 33 ms: about 125,000 cycles at
2.4 MHz. It does not fit without one of the speed-ups above.

## 5. Is the ISA enough?

For correctness, yes: the whole game runs on it and the tests prove the same race on the engine and the gate-level
hardware. For speed, two things are missing:
* **A multiply that gives the high word** (`MULH`, or a 32-bit product into two registers). It is the largest single
  cost (section 2). It is an ISA change: new opcode, decoder, ALU, the hardware model, the timing table, the compiler.
* **More than 32,768 words** need banks (device-level, the opcodes stay) or wider addresses (ISA).
Nothing else is needed. Sine and cosine are tables already; division is rare in a step.

## 6. Changes that keep the architecture

* Program work: overlays; recomputing derived tables; more `fast` in places where the time is (costs words).
* Host-side graphics (already separate: the laptop draws the SCENE; nothing in the race depends on it).
* The tests and the benchmark (done: section 9 of RACING.md, `tests/test_collisions.py`).

## 7. Changes that need approval

1. ~~Merging `extra-memory` (option A)~~: approved and done.
2. Banks (C), lower load address (B), wider addresses (D).
3. A `MULH` instruction.
4. A larger default cache (a published timing).
5. A faster clock (published: `FRAME` every 40,000 cycles at 2.4 MHz).
6. The pipeline as the executing hardware model (now it is a timing chart beside the multi-cycle CPU).

## 8. Recommended strategy

In order, each step useful alone, none a rewrite:

1. ~~**Merge `extra-memory`**~~: done (section 10). Next with its words: steering scaled by each car's grip (section 3).
2. **Cache 1–2 KB and `MULH`**: about 25 % of the cycles (cache measured, `MULH` estimated). That makes the worst case
   fit with room and allows 8 cars or richer physics at 30 Hz. Both are small in hardware (a bigger cache array; one
   ALU operation) and good subjects for a digital-logic project.
3. **60 Hz**: either double the clock (simplest; only numbers change, and the gate-level tests take twice as long) or
   make the pipeline the executing CPU (the largest work, the most interesting digital logic). 120 Hz needs both.
4. **Banks** only when content (more tracks, more cars) needs more than option A gives.

Each needs a yes before it is built.

## 9. The laptop: measured resources

Measured with Windows performance counters once a second (`Get-Counter`: CPU of every process and every logical core,
GPU engine use and GPU memory per process, private memory, free RAM), while a script drove V16 in headless Edge on
the laptop's GPU (Intel Arc Graphics, Direct3D 11, confirmed by WebGL) at 1536 × 864, Racing in "Full size". The
server was a separate copy on port 8017; only its processes and only the measuring Edge's processes are counted.
The laptop: Intel Core Ultra 9 185H, 22 logical cores, 31.4 GB of RAM (about 15.5 GB free during the run).

Racing has no three-car mode: the "one car" row is a time trial. The race rows are the test driver racing.

| Scenario | Seconds | V16 server CPU, % of one core (avg / p95 / max) | Browser CPU, % of one core (avg / p95 / max) | V16 + browser, % of the laptop | GPU 3D, browser (avg / p95 / max) | GPU shared memory, browser | Server RAM | Browser RAM |
|---|---|---|---|---|---|---|---|---|
| Idle desktop | 34 | 45 / 69 / 74 | 25 / 56 / 61 | 3.2 % | 0.4 % / 0.8 / 0.9 | 72 MB | 226 MB | 234 MB |
| Terminal in use | 37 | 95 / 110 / 111 | 66 / 104 / 114 | 7.3 % | 2.3 % / 5.0 / 5.7 | 131 MB | 198 MB | 431 MB |
| Racing, one car | 24 | 55 / 62 / 64 | 189 / 217 / 220 | 11.1 % | 73 % / 78 / 87 | 632 MB | 200 MB | 1,054 MB |
| Racing, six cars | 30 | 53 / 63 / 64 | 228 / 252 / 255 | 12.8 % | 80 % / 87 / 88 | 805 MB | 200 MB | 1,285 MB |
| Six hard rivals, rain | 43 | 53 / 63 / 68 | 221 / 245 / 283 | 12.4 % | 80 % / 82 / 83 | 941 MB | 200 MB | 1,456 MB |
| Long race, 5 min (rain, hard) | 223 | 58 / 71 / 77 | 196 / 239 / 257 | 11.5 % | 81 % / 89 / 94 | 929 MB | 203 MB | 1,499 MB |

Dedicated GPU memory is 0: the Arc is an integrated GPU and uses shared system memory.

**The bottleneck on the laptop is the GPU.** While racing, the browser's 3D work keeps the GPU 73–94 % busy; the CPU
is far from full (the V16 and the browser together use 11–13 % of the laptop; the busiest single core is the browser's
drawing thread). The V16 server needs about half a core in any race, one car or six, because the V16 runs at its fixed
2.4 MHz whatever it does; the browser needs about two cores.

**Long running.** Over the 5 minutes nothing grows: browser memory 1,454–1,530 MB, GPU memory 913–950 MB, server
203–205 MB, GPU use steady. **But browser memory and GPU memory grow from one race to the next** (1,054 → 1,285 →
1,456 MB; 632 → 805 → 941 MB): something of a finished race is not released in the browser. That is host-side and
does not touch the V16; it is the first thing to look at in the graphics.

**Caveats.** The laptop was not quiet: OneDrive synced the project folder (it is on the OneDrive desktop) at about two
cores during the whole run, and the counters themselves cost about half a core (PowerShell and WMI). Those are
outside the V16 numbers above but are in the "whole laptop" load, which was 22–42 %. A first run, before OneDrive was
this busy, measured the server at 25–36 % of a core idle and in apps, 32–52 % racing; the browser was not captured
in that run. Headless Edge draws without showing the picture, so presentation to the screen is not included in the
GPU figure.

## 10. After option A: car contact (December 2026)

Worst case, six hard cars, 900 steps (`tests/bench_racing.py`). Before: 2a64c01. Now: extra memory and cheaper contact
(details in RACING.md section 4).

| Track, weather | Mean busy | p99 | Longest | Steps over 80,000 | Behind |
|---|---|---|---|---|---|
| Harbour Ring, dry | 77,027 → 76,366 | 81,630 → 81,369 | 83,518 → 82,223 | 130 → 93 | 1.1 → 0.9 ms |
| Harbour Ring, rain | 77,258 → 76,878 | 82,166 → 81,719 | 84,954 → 82,976 | 153 → 123 | 2.0 → 1.1 ms |
| Neon City, dry | 77,079 → 76,509 | 86,071 → 81,571 | 89,891 → 83,799 | 136 → 100 | **59.5 → 3.8 ms** |
| Neon City, rain | 76,728 → 76,818 | 81,582 → 85,556 | 82,104 → 92,258 | 106 → 140 | **0.8 → 56.0 ms** |
| Alpine Pass, dry | 76,643 → 76,188 | 81,658 → 81,433 | 82,674 → 83,033 | 102 → 81 | 0.8 → 1.2 ms |
| Alpine Pass, rain | 76,907 → 76,812 | 81,668 → 83,039 | 82,460 → 84,742 | 115 → 131 | 1.1 → 5.5 ms |

The mean fell in five of six. The pile-up of Neon City dry is gone, but contact is computed a little differently, so
the races differ, and in Neon City rain a new one forms (the pack against a barrier for about a second): 56 ms
behind, once. Contact in such a step costs about 3,500 cycles less than before; what is left is that an ordinary step
uses 96 % of the time. The next real gain needs the items of section 7.

*Collisions.* `tests/test_collisions.py` (no corner past a drawn barrier on any track, bend, angle, speed or drift; cars
pushed apart; a car pushed into the barrier by another inside neither; six 30 s races with no two cars inside each
other more than two steps) and `tests/test_racing.py` pass.

*Determinism.* Changes that should not move a car did not: three builds that differ only in `fast` and in sound
waiting when late give the same motion fingerprint on every track. The full suite (859 tests) passes, including the
gate-level hardware in lockstep with the race and Step Back over it.

*Memory.* 20,842 of 21,984 words used, 1,142 free, plus 2,000 of 2,048 in the extra memory.

