# V16 at hardware level

V16 exists twice in this project, both times in C++.

| | Engine (`engine/cpu.cpp`) | Hardware model (`engine/hardware.cpp`) |
|---|---|---|
| Describes | What each instruction does | How registers, multiplexers, gates and control signals do it |
| One step is | An instruction | A clock cycle |
| Role | The trusted reference; fast | What the board, the ALU view and the control view show |

The hardware model is given a starting state and a memory image. It then fetches and executes
by itself and never reads the engine's results. After every instruction the two are compared:
R0–R7, PC, SP, FLAGS, IR, EXT, status, fault code and address, all of memory, the device
registers, the disk, the instruction count and the cycle count. This is called **lockstep**.

## What is simulated at which level

| Level | Parts |
|---|---|
| **Gate simulation**: each output is calculated gate by gate | Adder, B inverter, logic unit, shifters, result multiplexer, flag logic, instruction decoder, control unit, sequencer, exception logic, address decoder, memory mapper, interrupt unit, PC incrementer, stack pointer adder, every multiplexer, register write decoder, the D flip-flop view |
| **Register transfer**: whole words move on a clock edge | Storage in the registers, the buses, the order of events inside one cycle |
| **Word level**: calculated by an algorithm, not by gates | Multiply and divide block, main memory, the inside of the devices, the range comparisons on SP, the lookup of which addresses hold code |
| **Timing model**: says how long something takes, executes nothing | Cache and memory wait states, five-stage pipeline chart |

## Netlists

`engine/netlist.hpp`. A circuit is a list of gates. Each gate is a *node*, and the node number
also names the wire it drives. A gate may only use earlier nodes, so a circuit cannot contain
a loop, and one pass through the list settles it. The flip-flop is the exception and is
simulated over time instead.

* `evaluate` calculates every gate once. Each wire holds 64 bits, which are 64 independent
  test cases, so exhaustive checks are fast.
* `settle` gives each gate a delay of one unit and records every change as (time, gate,
  value). Carry animations and the adder race are this record. A unit is not a number of
  nanoseconds: real gates of different kinds have different delays.

| Circuit | Gates | Longest path (gates) |
|---|---|---|
| Half adder / full adder | 2 / 5 | 1 / 3 |
| 16-bit ripple-carry adder with inverter | 96 | 34 |
| 16-bit carry-lookahead adder with inverter | 206 | 15 |
| ALU with ripple adder | 863 | 42 |

The program prints the current figures for every circuit; they are always counted from the
netlist, never typed in.

## Datapath

### Registers

| Register | Width | Holds |
|---|---|---|
| R0–R7, SP, FLAGS, PC | 16 | The programmer's registers |
| NPC | 16 | Address of the following instruction |
| IR, EXT | 16 | First and second instruction word |
| ALUOut | 16 | ALU result waiting for write-back, or a memory address |
| MDR | 16 | Word read from memory, waiting for write-back |
| STATE | 4 | Where the control unit is |
| PEND | 1 | The instruction fetch failed; EXECUTE will raise the exception |
| VEC | 4 | Number of the trap being entered |

All of them change together, only on the clock edge, and only when their write signal is 1.
PC changes in the *last* state of an instruction. Until then it still points at the
instruction, which is what makes exceptions precise.

FLAGS is 16 bits wide although four have a meaning, because `IRET` restores the whole word.

### Multiplexers

| Multiplexer | Signal | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|---|
| ALU input A | `ASrc` | Ra | Rd | SP | 0 | | |
| ALU input B | `BSrc` | Rb | EXT | Ra | 1 | shift count | 0 |
| ALU result | `AluS` | adder | AND | OR | XOR | NOT | SHL (6 = SHR, 7 = multiply/divide) |
| Write-back | `WBSrc` | ALUOut | MDR | Ra | EXT | | |
| Next PC | `PCSrc` | NPC | EXT | memory | | | |
| Fetch address | `FetchSrc` | PC | NPC | | | | |
| Memory address | `AddrSrc` | fetch address | ALUOut | SP | VEC × 2 | | |
| Memory data | `DataSrc` | Rd | NPC | FLAGS | | | |
| Flag source | `FlagSrc` | ALU | memory | | | | |

Each one is a decoder followed, for each bit, by AND gates and an OR.

### ALU

| Block | Equation for bit *i* |
|---|---|
| B inverter | `B'ᵢ = Bᵢ ⊕ Sub` |
| Full adder | `Pᵢ = Aᵢ ⊕ B'ᵢ`, `Sᵢ = Pᵢ ⊕ Cᵢ`, `Cᵢ₊₁ = Aᵢ·B'ᵢ + Pᵢ·Cᵢ`, with `C₀ = Sub` |
| Lookahead carry | `C₁ = G₀ + P₀·C₀`, `C₂ = G₁ + P₁·G₀ + P₁·P₀·C₀`, … within groups of four, and again between groups |
| Logic unit | AND, OR, XOR and NOT, calculated all the time |
| Shifter | Four stages that move by 8, 4, 2 and 1, over 17 bits so the last bit shifted out is kept |
| Zero | `Z = ¬(R15 + … + R0)` |
| Carry | adder: `C₁₆ ⊕ Sub`; shifter: the bit shifted out |
| Negative | `N = R15` |
| Overflow | `V = C₁₆ ⊕ C₁₅` for the adder |

Subtraction is therefore the same adder with B inverted and a 1 carried in. All blocks work at
the same time and the result multiplexer chooses one, as in real hardware.

**Multiply and divide** are a word-level block: shift-and-add, and restoring division. It takes
the documented 4 and 12 cycles. Its result enters input 7 of the result multiplexer, and its
carry and overflow enter the flag logic.

### Other adders

* The PC incrementer adds 2 with a chain of half adders starting at bit 1.
* The stack pointer adder adds +2 or −2. In two's complement −2 is `1111111111111110`, so bit 1
  is always 1 and every higher bit is the signal `SPDown`.

## Control unit

Hardwired: opcode → instruction lines → equations → control signals. There is no microcode.

1. **Instruction decoder.** Opcode bits 5–3 and 2–0 enter two 3-to-8 decoders. One AND gate for
   each instruction joins a group line and an operation line. `ILLEGAL` is 1 when no line is.
2. **Selections** (`make_control`) depend on the instruction, the state and the mode bits.
3. **Exception logic** (`make_trap`) turns fault conditions into a request and, through a
   priority encoder, a vector number. Priority: 12, 11, 10, 9, 8.
4. **Sequencer** (`make_sequencer`) decides the write enables and the next state.

Equations are written once, in a small notation in `circuits.cpp` that creates the gates and
the text on screen together. A test parses the displayed text, evaluates it and compares it
with the gates.

### Address decoder

Every data access passes through `make_address_decoder` (59 gates). Instruction fetches do not:
code always comes from main memory.

| Output | Equation |
|---|---|
| `ACCESS` | `(MemRead + MemWrite)·¬Fetching` |
| `IO` | `ACCESS·A15·A14·A13·A12` |
| `RAM` | `ACCESS·¬(A15·A14·A13·A12)` |
| `PICTURE` | `IO·¬A11` |
| `TEXT` | `IO·A11·A10` |
| `REGISTERS` | `IO·A11·¬A10·¬(A9 + A8)·¬A7` |
| `REGISTERS2` | `IO·A11·¬A10·¬(A9 + A8)·A7` |
| blocks 0 to 7 | `REGISTERS·Yk`, where a 3-to-8 decoder makes `Yk` from A6 A5 A4 |
| blocks 8 to 15 | `REGISTERS2·Yk`, k = 0 to 7, with the same decoder (13 is SCENE, 14 is MEMORY, 15 is FRAMES) |

At most one of the 19 select lines, main memory included, is 1. Device accesses do not use the cache and take 2 cycles.

### Memory mapper

`make_bank_mapper` (587 gates, 40 deep; the ALU is 863 and 42) sits between the CPU's 16-bit address and the 4 MB of
RAM ([MEMORY_BANKS.md](MEMORY_BANKS.md)). The CPU's address bus stays 16 bits; the mapper turns the logical frame
A15–A12 into a 12-bit physical frame (4,096 frames, 16 MB; 1,024 installed) from the MEMORY registers. It holds no
state of its own and adds no cycle. Two copies of the same circuit are used: **mapper** on the memory bus, for fetches
and data alike, and **guard** on the address that EXECUTE computes, for the exception logic.

| Output | Equation |
|---|---|
| `L0`–`L15` | A 4-to-16 decoder of A15–A12 |
| `KW`, `WA`, `WB` | `L2·KERNEL_WINDOW`, `L2·¬KERNEL_WINDOW`, `L13·SECOND_WINDOW` |
| `BANK` | `WB ? WINDOW_B : WINDOW`, 16 bits |
| `S` | `BANK_BASE + BANK11..0`: a 12-bit ripple-carry adder, 13 bits with its carry |
| `GE` | the carry of `BANK + ¬BANK_COUNT + 1` over 16 bits: the bank is not below `BANK_COUNT` |
| `Frame` F12–F0 | `L1`, `L3` as constants, `Lf·MAPf` for f = 4–14 (13 only while ¬`SECOND_WINDOW`), `KW·KERNEL_FRAME`, `(WA + WB)·S` |
| `Missing` | `¬L15·(F10 + F11 + F12)`: a frame from 1,024 up, not installed |
| `USER` | `PC15 + PC14 + PC13`: the instruction was fetched from `0x2000` or above |
| `DenyAccess` | `Missing + USER·((WA + WB)·GE + KW)` |
| `DenyStore` | `USER·(MEMORY·¬(A3·¬A2) + FRAMES·¬A3·¬A2·A1)`: a store to a kernel register; `MEMORY` is A15–A4 = `F8E`, `FRAMES` A15–A4 = `F8F` |
| `StackMissing` | `MAP14_11 + MAP14_10`: the stack's frame (the whole stack lies in logical frame 14) is not installed |

The exception logic makes `DenyAccess` (any `LOAD` or `STORE`), `DenyStore` (a `STORE`) and `StackMissing` (a `PUSH`,
`POP`, `CALL`, `RET` or `IRET`) exception 10, like an odd address or a store into code. `StackMissing` is also part of
the sequencer's no-room test, so a trap is never entered onto a stack with no RAM under it: the CPU stops (double
fault with a handler) instead of trapping again. The address decoder still decides RAM or device: frame 15 never
reaches the RAM. No access reaches a frame that is not installed; the bus would read 0 there. `CLEAR` (a store to `0xF8F2`) zeroes a frame in the RAM and drops the cache's lines of that frame; its
514 cycles come from the device timing, as a fill of the graphics controller.

### Interrupt unit

`make_interrupt` (19 gates) sits between the exception logic and the sequencer, and neither of
them knows about it:

```
REQUEST  = ASK_KEYBOARD·EN_KEYBOARD + ASK_TIMER·EN_TIMER + ASK_SOUND·EN_SOUND
PANEL    = ASK_PANEL·EN_PANEL
Take     = (REQUEST + PANEL)·¬Busy·FETCH
TrapReq  = Trap + Take
VEC0     = V0 + Take·¬PANEL          13 = 1101, the devices
VEC1     = V1 + Take·PANEL           14 = 1110, the front panel
VEC2     = V2 + Take
VEC3     = V3 + Take
FetchBad = Bad + Take
```

To the sequencer, an interrupt is a fetch that failed and trapped at once. The word that was read
is dropped, NPC keeps the address of the instruction that did not start, and TRAP1 to TRAP3 save
FLAGS and that address as for any trap.

### States

| State | What happens | Next |
|---|---|---|
| FETCH | IR ← mem[PC], NPC ← PC + 2 | DECODE |
| DECODE | Instruction lines and settings settle | FETCH2 if there is a second word, else EXECUTE |
| FETCH2 | EXT ← mem[NPC], NPC ← NPC + 2 | EXECUTE |
| EXECUTE | ALUOut ← ALU; flags for arithmetic, logic and CMP; SP ← SP − 2 for PUSH and CALL. Branches set PC | WRITEBACK, MEMORY, FETCH or HALTED |
| MEMORY | One data access. POP, RET and IRET also do SP ← SP + 2 | WRITEBACK, FETCH, or MEMORY2 for IRET |
| MEMORY2 | FLAGS ← mem[SP], SP ← SP + 2 | FETCH |
| WRITEBACK | Rd ← chosen value, PC ← NPC | FETCH |
| TRAP1 | mem[SP] ← FLAGS, SP ← SP − 2 | TRAP2 |
| TRAP2 | mem[SP] ← NPC | TRAP3 |
| TRAP3 | PC ← mem[VEC × 2] | FETCH |
| HALTED, FAULT | Nothing, for ever | |

A state that must wait (`Wait` = 1, for memory or the multiply/divide block) repeats with all
its write signals at 0. A trap is raised in EXECUTE or FETCH2 and replaces whatever that state
would have stored: `VEC` is latched and SP moves down, and nothing else the program can see
changes.

`EnterTrap` needs a handler (the vector word is not 0) and room on the stack. Otherwise
`StopCPU` is 1 and the next state is FAULT.

### Write signals

`IRWrite`, `EXTWrite`, `NPCWrite`, `AOWrite`, `FlagWrite`, `MDRWrite`, `RegWrite`, `SPWrite` and
`PCWrite` enable the registers of the same names. `PendSet` sets PEND, and `EnterTrap` latches
VEC. `RegWrite` passes through the write decoder, which turns Rd into one enable line per
register.

## D flip-flop

Each stored bit is drawn as the classic positive-edge flip-flop of six NAND gates (one has
three inputs, built as AND + NAND). Pairs of gates feed each other, and that is what remembers.
Changing D while the clock is steady alters the inner gates but never Q.

Register *storage* in the running model is a C++ array, not 16 × 19 of these circuits. The view
loads the real stored bit and the real incoming bit into one flip-flop and simulates that.

## Faults

A fault holds one wire of one circuit, or one register bit, at 0 or 1. The hardware model keeps
its own registers and memory, so a wrong value spreads as it would on a real board. The engine
contains no fault code and stays the healthy reference. If the state machine is trapped in a
loop, the model gives up after 32 states and reports that the instruction never finished.

A broken board is used in three ways:

* **Step and Run.** Each instruction starts from the engine's correct state, so every mistake is
  seen by itself. The instruction is also executed on a healthy board. Wires and registers that
  differ in the same clock cycle are red, with both values. Inside a broken part, its gates are
  settled a second time without the fault, from the same inputs, and the differing wires are red.
* **Find the first error.** The broken board and the engine run side by side, without corrections,
  until their architectural states differ. The clock stops at the edge that first stored or sent
  something wrong. From the start of the program, the broken board then also runs alone for up to
  10,000 instructions, and its results are compared with the ones the program expects.
* **Try every fault.** Each wire of one part is held at 0 and then at 1, and the program runs for
  up to 1,000 instructions with each of those faults. The share that causes a difference is the
  *fault coverage* of the program for that part. Constants in the netlist are left out.

Coverage does not run the whole CPU for every fault. The inputs of the part are recorded once, in
a healthy run. An instruction is executed again with the fault only if the fault changes an output
of the part for one of those inputs, or if the one before it left something different in a register
that the engine does not have, such as ALUOut. Otherwise both runs are identical, so this
gives the same answer, and a test compares it with the slow method for every fault of six parts in
four programs.

For the ALU, the first demonstration program notices 598 of 1,834 faults (33%). `12_self_test.asm`
uses chosen patterns and notices 1,789 (97.5%). It also checks itself: it combines all its results
into one number and compares that with the known answer, as a power-on self-test does.

## Logic analyser

The engine keeps the state before each of its last 8,192 instructions and every word they
changed. The waveforms are made from this when they are needed: the hardware model executes those
instructions again and reports its registers, buses and the ports of every part in each clock
cycle. Nothing is recorded while the computer runs at full speed, so it costs no time there.

* **Cycle accurate.** A trace has one value for each clock cycle, the one the gates settled to. The
  settling itself, gate delay by gate delay, is in the gate drawings. Waiting cycles, in which
  nothing changes, are folded into one column marked with their number.
* **Moving the cursor** takes the engine back through its history, or forward by executing again.
  Keys are stored with the instruction before which they arrived, so they are pressed again at the
  same moment. Pressing a new key, or starting a program again, ends the recording.
* **Searching** a register finds the cycle whose edge changes it. Any other signal is found in the
  first cycle with its new value, and a memory word in each cycle that stores it.
* **VCD files** follow IEEE 1364 section 18, with the real time of a 2.4 MHz clock in picoseconds.
  The rising edge begins a cycle. The address and data buses are `z` when nothing uses them.
* On a broken board each instruction starts from the correct state, as on the board drawing, and
  differences from a healthy board are red.

## Circuit builder and adder comparison

A drawing becomes a list of gates, sorted so that each comes after the gates it uses
(`v16/builder.py`). Loops, missing wires and outputs without a gate of their own are refused. The
result is an `AdderCell`, evaluated by the same netlist simulator as every other circuit. The only
thing written in Python is the order of the gates and what a sum must be.

Installing a full adder builds a new ALU netlist with sixteen copies of it (`make_alu`), so stuck
wires of the old ALU are gone. The engine is not touched and still judges every instruction. If the
adder gives wrong sums, the board is treated as a broken one: differences are red, and fault
coverage is refused because the healthy run is already wrong.

| 16-bit adder with inverter | Gates | Longest path | ALU gates | ALU longest path |
|---|---|---|---|---|
| Ripple-carry | 96 | 34 | 863 | 42 |
| Carry-lookahead | 206 | 15 | 973 | 24 |
| Nine NAND gates for each bit | 160 | measured in the program | | |

"Average time" is the settling time of 63 fixed sums, each starting from the one before. For such
ordinary sums the two standard adders are equally quick: lookahead improves the worst case, and the
worst case decides how fast a clock may be. V16's clock is fixed, so installing a faster adder
changes no cycle count.

The 16-bit check tries all 65,536 values of A with 128 values of B, adding and subtracting. Any
full adder that is wrong in a single row of its truth table fails it
(`test_every_mistake_in_one_row_is_noticed_by_the_16_bit_check`).

## Verification

| Check | Coverage |
|---|---|
| Half adder, full adder, PC incrementer, stack pointer adder, register write decoder, instruction decoder | Every input |
| Both 16-bit adders, adding and subtracting | Every input, 17 billion cases, with `python -m v16.prove` (about 90 s). The normal tests check a part of this |
| Control selections | Every instruction, state and mode against a separately written table |
| Exception logic | Every instruction and condition, the three of the memory mapper included, in five states; each bit of the zero detector |
| Sequencer | Every combination that can occur, against a separately written state machine |
| ALU | Every operation on edge values and 5,000 random pairs; every shift distance with each wire alone |
| Multiplexers | Each input wire alone, at each select value |
| Address decoder | Every address, reading, writing and fetching |
| Memory mapper | 120,200 cases against the engine's mapper: 601 settings of all registers (reset, the edges of the installed RAM and of 12 bits, windows at their bounds, all of `CONTROL`), an address in every logical frame and all of `0xF8D0`–`0xF8FE`, five PCs on both sides of kernel code; the frame, `Missing`, `StackMissing` and both refusals. Programs in lockstep for every rule (`tests/test_banks.py`) |
| Interrupt unit | Every input |
| Computer | Boot, every command, every application and a whole game of Snake, with parts of each in lockstep |
| V16/OS | Boot, kernel and desktop in lockstep, and parts of programs. [SYSTEM.md](SYSTEM.md) lists the tests |
| Flip-flop | 300 random changes of D and clock |
| Netlist shown on screen | Re-evaluated in Python from the published wiring |
| Lockstep | All programs with both adders and four cache shapes, every exception, and 400 random machine-code programs that must cover all 34 instructions, invalid opcodes and all vectors |
| Fault coverage | Every fault of six parts in four programs, against running each one from the start without shortcuts |
| Waveforms | VCD files of four programs read back by a separate reader and compared with the trace, for every signal in every cycle |
| Seeking | State, memory, cache, stack, log and picture equal at the same instruction, whatever the way there, also in the running computer with keys |
| Search | Every change in both directions against a separate step-by-step run |
| Circuit builder | 150 random drawings of up to 40 gates against a second evaluation, every single-row mistake, loops, and all programs in lockstep on a nine-NAND adder |
| Trace | A register changes only in a cycle where its write signal is 1 |

Random tests alone would not be evidence that a circuit is correct. That is why everything
small enough is checked completely.

## Known limits

* Everything in the "word level" row above is not made of gates.
* Delays are counted in gates, not nanoseconds, and wires have no delay.
* The state codes 12–15 are never entered and are not given a recovery path.
* The hardware model is the multi-cycle CPU. The pipeline chart describes a different machine
  and only calculates times.
* Cache hits and misses change how long MEMORY lasts. The cache holds no data of its own.
* Registers power up as zero, as in the engine. Real flip-flops would not.
