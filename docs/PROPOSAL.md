# V16 phase 2: from CPU emulator to digital hardware project

Status: **proposal, awaiting approval.** No code has been changed.

## 1. Summary

Today V16 proves that a program runs correctly. It does not show *how logic makes it
run*: the engine computes `a + b` with a C++ `+`, and has no control signals at all.

The recommendation is to add one thing underneath everything else: a **hardware model of
V16, written in C++, in which control signals move values through multiplexers,
registers and a gate-level ALU**. It executes each instruction alongside the existing
engine, and the two results are compared every time.

That one addition supplies the real signals for the control-unit view, the ALU gate view,
the instruction journey, the waveforms, fault injection and the circuit builder. The
existing engine stays as it is and becomes the reference the hardware is checked against.
Chip teams verify real processors the same way.

The pixel display and Snake sit on top, as the proof that this hardware runs real
software and talks to peripherals.

**Build:** hardware model, gate-level ALU, control unit, component inspection, display
with Snake, fault injection, logic analyser, circuit builder, and a ripple-versus-lookahead
comparison. **Drop:** sound and the 3D city.

## 2. What exists now

I reviewed the whole project and ran the 101 tests, which all pass.

| Part | State | Consequence for this phase |
|---|---|---|
| `engine/cpu.cpp` | Correct and fast, but behavioural: a `switch` per instruction | Keep as the reference. Control signals cannot be "exposed" from it, because none exist |
| `engine/alu.hpp` | Pure function, checked against an independent model | Ideal reference for checking gates |
| History | Each step stores the full state before it and every memory word it changed | The hardware model can replay any recent step on demand, so normal execution pays nothing |
| Opcode format | `group(3) : operation(3)` | Decodes naturally with two 3-to-8 decoders |
| `0xF000`–`0xFFFF` | Already reserved for devices; plain RAM today | The display fits with no change to the instruction set |
| `ui/src/datapath.ts` | **Infers** which wires to light from event patterns | Must be replaced by real signals |

Two things on today's board are not strictly what the engine does, and this phase fixes both:

1. `MOV R1, R2` is drawn going through the ALU as "PASS". The engine never does that; the
   interface made it up. In the hardware model MOV uses the write-back multiplexer.
2. Wires are chosen by rules in TypeScript, not by control signals.

### Feasibility measurements

I tested the two riskiest assumptions in a scratch folder outside the project.

| Question | Result |
|---|---|
| Can a gate netlist reproduce the ALU? | Yes. 324 gates for ADD, SUB, AND, OR, XOR, NOT and the flags. 7,680,000 random cases against `engine/alu.hpp`: 0 mismatches |
| How big is the adder/subtractor? | 96 gates: 16 full adders of 5, plus 16 XOR gates that invert B for subtraction |
| How long does a carry take? | 34 gate delays from the inputs to the final carry |
| Is it fast enough? | 370 ns per ALU evaluation. 64 cases can be evaluated at once |
| Can the adder be proved, not just sampled? | All 2^33 add and subtract inputs need about 50 s of gate evaluation, plus the cost of comparing results |
| Can the display run smoothly? | 20,000 instructions plus the display contents take about 2 ms. One frame at 30 per second allows 33 ms |

## 3. Evaluation of the seven original ideas

Scores are out of 5. Effort: S, M, L, relative to each other.

| Idea | Technical value | ADLD relevance | Demo impact | Effort | Verdict |
|---|---|---|---|---|---|
| 1. Display and Snake | 4 | 3 | 5 | M | **Essential**, framed as memory-mapped I/O: address decoder, device registers, then the game |
| 2. Zoom into the ALU's gates | 5 | 5 | 5 | M | **Essential**. The heart of the project |
| 3. Be the CPU | 3 | 4 | 4 | M | **Optional**. Worth doing only because the hardware model can execute whatever signals the visitor sets. Without that it is a quiz |
| 4. Sound | 1 | 0 | 2 | S | **Drop**. Teaches no logic and is awkward in an exam room |
| 5. Break the hardware | 5 | 5 | 5 | M | **High value**. Stuck-at faults are standard digital-testing theory |
| 6. Time ribbon | 4 | 4 | 3 | M | **High value, changed into a logic analyser**: waveforms of clock, state, buses and control signals. Same replay, in the form hardware engineers use |
| 7. 3D city | 1 | 1 | 3 | L | **Drop**. A metaphor hides the very hardware we want to show |

## 4. Additional ideas

From your list, A (ALU laboratory), B (control unit), C (instruction journey), E (faults)
and F (architecture exploration) are all adopted. D (circuit construction) is adopted in a
tightly limited form. My own additions:

| Idea | Why it belongs | Verdict |
|---|---|---|
| **Lockstep hardware model** | Makes every other feature genuine | Essential, the foundation |
| **Install your own adder in the CPU** | A circuit the visitor built runs a real program | High value, completes the builder |
| **Ripple versus carry-lookahead** | The classic speed-for-gates trade-off, measured on our own netlists | High value, small |
| **Priority encoder for exceptions** | A genuine use for an encoder: five fault lines become a vector number | Included in the control unit |
| **LFSR in Snake** | Food positions come from a linear-feedback shift register written in V16 assembly | Included in Snake |
| **Waveform file export (VCD)** | The waveforms open in GTKWave, so they can be examined outside our own software | Included in the logic analyser |
| **Gate-level multiplier** | Array of AND gates and full adders, roughly 1,700 gates | Optional |
| **Verilog export** | The same netlist, simulated by an independent tool | Optional |

## 5. Recommended feature set

| Priority | Features |
|---|---|
| **Essential** | E1 Hardware model · E2 Gate-level ALU laboratory · E3 Control unit · E4 Instruction journey and component inspection · E5 Memory-mapped display, keypad and Snake |
| **High value** | H1 Fault injection · H2 Logic analyser · H3 Circuit builder · H4 Adder comparison |
| **Optional** | O1 Drive the control unit yourself · O2 Gate-level multiplier · O3 Verilog export |

If time runs out, E1 to E5 are a complete project on their own.

### How it is organised on screen

One idea runs through the interface: **you can always zoom in one more level.**

```
Computer  →  Datapath  →  Component  →  Sub-circuit  →  Gate
(display,    (today's     (ALU, register  (full adder,     (truth table,
 keypad)      board)       bank, control)   mux, decoder)    live inputs)
```

A breadcrumb shows the level, and every level shows the same instruction at the same
moment. There are three workspaces instead of a tab for every feature: **CPU** (the board,
with zoom, faults and waveforms), **Logic lab** (ALU experiments and the builder) and
**Computer** (display and keypad beside a compact board).

## 6. What is real and what is not

Every panel will carry one of these labels, so nobody has to guess.

| Label | Meaning | Applies to |
|---|---|---|
| **Gate simulation** | Output computed gate by gate from Boolean equations | Adder, logic unit, shifters, flags, decoders, multiplexers, control equations, incrementers, address decoder, priority encoder, flip-flop, anything built in the lab |
| **Register transfer simulation** | Values moved by control signals on clock edges, one whole word at a time | Register storage, buses, state sequence, trap entry |
| **CPU engine** | The existing engine's actual state | Registers, memory, stack, trace, display contents, keypad |
| **Timing model** | Calculates when things would happen; executes nothing | Five-stage pipeline, cache, wait states |
| **Illustration** | Drawing only | Chip outlines, pin positions, packet animation speed |

Known limits, to be stated openly:

* Gate delay is one unit per gate. It shows the *order* in which signals settle and the
  length of the critical path, not nanoseconds.
* Main memory stays an array. Its address decoding is shown for the device region only.
* MUL, DIV and MOD remain word-level blocks unless O2 is built, and are labelled as such.
  A divider producing one bit per cycle needs 16 cycles, but the documented timing says 12,
  so a gate-level divider would require changing the published cycle counts. I recommend
  leaving it out.
* The pipeline chart and the hardware model are different machines. The hardware model is
  the multi-cycle CPU. The pipeline remains a timing model.

## 7. Feature specifications

### E1. Hardware model

* **The user sees:** a "hardware matches engine" indicator that counts the instructions checked.
  Everything in E2 to E4 gets its data from here.
* **Internally:** a state machine (fetch, decode, fetch second word, execute, memory, write
  back, trap entry) issues a **control word** of about 20 signals in each clock cycle. The
  signals steer multiplexers and write-enables; combinational blocks are evaluated as gates;
  registers change together on the clock edge. For each step it starts from the state the
  engine saved before that instruction, executes it, and compares registers, PC, SP, flags,
  memory writes and cycle count with the engine's result.
* **Concepts:** datapath and control path, finite state machines, edge-triggered registers,
  multi-cycle execution.
* **Connection:** reads the engine's existing history records. Normal running does not
  execute it, so speed is unaffected.
* **Complexity:** L. The largest and riskiest item, so it comes first.
* **Verification:** lockstep over all 11 programs, every instruction form with random
  operands, and every exception. Any mismatch fails the tests.

Is this "a second CPU"? It is a second *description* of the same CPU, in C++, at hardware
level. You ruled out a second CPU in JavaScript or Python, and this respects that. The
alternative is to bolt signal names onto the existing `switch`. That is cheaper, but the
signals would be decoration: deleting one would change nothing. In the hardware model,
removing `RegWrite` means the register does not change.

### E2. Gate-level ALU laboratory

* **The user sees:** click the ALU and it opens into the operand inverter, adder, logic unit,
  shifter, result multiplexer and flag logic. Open the adder to see 16 full adders with live
  bits; open a full adder to see its five gates; click a gate for its truth table with the
  current row marked. Play shows the carry moving stage by stage. In the lab, the user can
  also type operands and pick any operation.
* **Internally:** one netlist, defined by equations. For each bit:
  `B' = B ⊕ Sub`, `P = A ⊕ B'`, `S = P ⊕ Cin`, `Cout = A·B' + P·Cin`, and the first carry
  in is `Sub`. Then `C = C16 ⊕ Sub`, `V = C16 ⊕ C15`, `N = R15`, and Z is the NOR of all
  result bits. Subtraction is therefore visibly the same adder with B inverted and 1 carried
  in. A unit-delay simulator starts from the previous inputs and records when each gate changes.
* **Concepts:** gates, half and full adders, two's complement, carry propagation, critical
  path, multiplexers, flag generation.
* **Connection:** on the CPU board the operands and ALU select lines come from the
  instruction being executed. Typed operands in the lab use the same netlist and are
  labelled "lab input".
* **Complexity:** M. The feasibility test already covers the core.
* **Verification:** random and edge cases against `alu.hpp` in the normal test run; a
  separate command that checks every add and subtract input.

### E3. Control unit

* **The user sees:** the opcode bits entering two 3-to-8 decoders, the state register, and
  the control signals as labelled lamps grouped by what they steer. Clicking a signal shows
  its Boolean equation with live values, and lights the part of the datapath it controls. A
  table shows which signals each instruction uses in each state.
* **Internally:** signals are sum-of-products equations over the decoded opcode, the current
  state and the flags. The same equations produce the control word that drives E1. Branches
  are visibly `taken = (selected flag) ⊕ (invert)`. A priority encoder turns fault lines
  into a vector number.
* **Concepts:** decoders, encoders, hardwired control, state transitions, control path
  versus datapath.
* **Connection:** the control word shown is the one that moved the data in that cycle.
* **Complexity:** M.
* **Verification:** equations compared with a written control table for every opcode, state
  and flag combination (exhaustive, as the input space is small); unused opcodes must raise
  the invalid-opcode line.

### E4. Instruction journey and component inspection

* **The user sees:** today's board, now with its real multiplexers and a clock. Stepping
  moves one **clock cycle** or one instruction. For `MOV R1, R2`: the read decoder selects
  R2, its value waits at R1's input, `RegWrite` is on, and nothing changes until the clock
  edge. For `ADD R1, R2`: both registers feed the ALU, the gates settle, the flags form, and
  the result is written on the edge. Selecting any component shows its function, inputs,
  outputs, controlling signals and connections, and offers "zoom in" where a lower level exists.
* **Internally:** the board draws the hardware trace directly. The inference rules in
  `datapath.ts` are removed, along with the invented "PASS".
* **Concepts:** register bank (read multiplexers, and a write decoder that acts as a
  demultiplexer for the write enable), D flip-flops built from NAND gates, buses, setup
  before the clock edge, program counter incrementer made of half adders.
* **Connection:** uses E1's trace of the real instruction. The flip-flop view loads the real
  stored bit and the real incoming bit.
* **Complexity:** M, mostly interface work.
* **Verification:** tests that each lit wire has an active driver and its value equals the
  trace; a browser check of MOV, ADD, LOAD, PUSH, CALL and a trap.

### E5. Memory-mapped display, keypad and Snake

Proposed memory map, inside the region already reserved:

| Address | Device register | Behaviour |
|---|---|---|
| `0xF000`–`0xF7FF` | Display, 32 × 32 pixels | One word per pixel, low 4 bits select one of 16 colours. Address = `0xF000 + 64·y + 2·x` |
| `0xF800` | `KEY_STATUS` | Bit 0 is 1 when a key is waiting |
| `0xF802` | `KEY_DATA` | 1 up, 2 down, 3 left, 4 right, 5 action. Reading it clears the status bit |
| `0xF804` | `FRAME` | Counts up once every 40,000 CPU cycles, so games run at a steady speed |

* **The user sees:** a small screen and keypad wired to the board's bus. Slowly stepping
  `STORE R1, [0xF000]` shows the address decoder select the display instead of RAM, and one
  pixel lights. At full speed the same mechanism is Snake. Other programs: a colour pattern,
  a bouncing ball, and a keypad-controlled drawing program.
* **Internally:** stores go to display memory through the engine's normal path, and the
  screen is drawn only from that memory. The address decoder is gates: five XNOR gates
  compare the top address bits with `11110`, and an AND combines them. Device accesses
  bypass the cache. Key presses are recorded with the cycle in which they arrived, so Step
  Back and replay stay exact.
* **Concepts:** memory-mapped I/O, address decoding, chip select, status and data registers,
  polling, a side effect on a read.
* **Connection:** the only change to the existing engine: a device check in its memory read
  and write, and a few words of device state inside the saved state. Snake, including its
  random numbers, is entirely V16 assembly.
* **Complexity:** M.
* **Verification:** pixel and key-register tests; Step Back across a key press; a scripted
  Snake game with fixed keys that must reach an exact score and an exact final picture;
  tests for wall and self collision. The existing tests must pass unchanged.

`0xF800`–`0xF805` will stop behaving as plain RAM. No existing program or test uses them.

### H1. Fault injection

* **The user sees:** "Break something": pick a wire, gate, register bit or control signal and
  set it stuck at 0 or 1, or flip a memory bit. A faulty board runs beside the healthy one.
  It stops at the first difference and names it, for example "first difference: carry out of
  bit 4 at cycle 212", then shows the wrong value spreading. One click repairs it.
* **Internally:** the fault is applied inside the hardware model, which here runs with its
  own state and its own copy of memory. The normal engine runs the same program as the
  healthy reference and has no fault code in it at all.
* **Concepts:** stuck-at fault model, fault propagation, masking (a fault that does no harm
  to some programs), testing.
* **Connection:** possible only because control signals and gates genuinely drive E1.
* **Complexity:** M once E1 exists.
* **Verification:** with no fault, zero differences over all programs; hand-worked faults
  with a predicted result (ADD with result bit 0 stuck at 1; `RegWrite` stuck at 0); a test
  that the healthy engine's state is identical before and after a fault session.

### H2. Logic analyser

* **The user sees:** waveforms of clock, state, PC, buses, control signals and flags. A cursor
  dragged along them moves the whole simulator to that clock cycle, including registers,
  memory and the display. Changes to a chosen register or address are marked so they can be
  jumped to. Export saves a VCD file.
* **Internally:** seeking uses the engine's existing Step Back history (8,192 instructions)
  and runs forward again from recorded keys. Waveforms come from replaying that window
  through the hardware model.
* **Concepts:** timing diagrams, clock edges, state transitions, hardware debugging practice.
* **Connection:** extends the current Step Back.
* **Complexity:** M.
* **Verification:** seeking to any point and back gives identical state and display; the VCD
  file is read back and compared with the trace.

### H3. Circuit builder

* **The user sees:** a small workbench with seven gate types and three guided builds: half
  adder, full adder, then "repeat 16 times" to make a ripple-carry adder. **Check** compares
  the full truth table and points to the first wrong row. **Install in CPU** puts the
  visitor's full adder into the ALU's 16 positions and runs a real program with it.
* **Internally:** the drawing becomes a netlist evaluated by the same C++ simulator as the
  ALU. Installing it uses the mechanism from H1. A wrong adder makes the program fail
  visibly, and the comparison shows where.
* **Concepts:** combinational design, truth tables, hierarchy, design verification.
* **Connection:** same evaluator and hardware model; the engine remains the judge.
* **Complexity:** L, because editing wires comfortably takes interface work. It is limited to
  about 40 gates, with no feedback loops.
* **Verification:** correct and deliberately wrong reference circuits; rejection of loops and
  unconnected inputs; an installed correct adder passes lockstep on every program.

### H4. Ripple versus carry-lookahead

* **The user sees:** two adders given the same inputs, racing in gate delays, with gate count
  and critical path beside each. `FFFF + 1` is the dramatic case.
* **Internally:** a second adder netlist with 4-bit lookahead groups, run by the same
  unit-delay simulator.
* **Concepts:** generate and propagate, critical path, trading area for speed.
* **Connection:** either adder can be installed in the hardware model. Results are identical;
  only the settling time differs.
* **Complexity:** S.
* **Verification:** both adders against `alu.hpp`; gate counts and depths computed from the
  netlist, never typed in.

### Optional features

| | O1. Drive the control unit | O2. Gate-level multiplier | O3. Verilog export |
|---|---|---|---|
| **User sees** | The instruction is shown but its signals are blank. The visitor sets them and clocks the machine | A 16 × 16 array multiplier with partial products | A `.v` file of the ALU |
| **Internally** | Their control word is executed by E1, right or wrong | AND array and full adders in the netlist | The netlist printed as structural Verilog |
| **Concept** | Control signals, their purpose and don't-cares | Shift-and-add, array structures | Hardware description |
| **Connection** | Compared with the engine's result, so any correct set of signals is accepted | Replaces the MUL block in E1 | Same netlist as E2 |
| **Complexity** | M | M | S |
| **Verification** | The standard control word always succeeds; known wrong ones fail | Against `alu.hpp`, including flags | Simulate in Icarus Verilog, which is not installed here |

## 8. Where each ADLD topic appears

| Topic | Where it does real work |
|---|---|
| AND, OR, NOT, XOR | Adder, logic unit, control equations |
| NAND | D flip-flop in the register bank |
| NOR | Zero flag |
| XNOR | Device address comparator |
| Half adder | Program counter incrementer; first guided build |
| Full adder, ripple carry | ALU adder, carry animation, builder |
| Multiplexers | Register read, ALU inputs, result select, write-back select, address select |
| Demultiplexer | Write enable steered to one of eight registers |
| Decoders | Opcode, register select, device address |
| Encoder | Exception lines to vector number |
| Flip-flops, sequential logic | Register bits, state register, clocked stepping |
| PC, IR, register bank | Inspectable components driven by write-enables |
| Control unit, state transitions | E3, and the waveforms in H2 |
| Buses, memory addressing | Datapath, E5 address decoder |
| Fetch to write-back | States of the hardware model |
| Pipeline and hazards | Existing timing model, relabelled, with the register that caused each stall named |

## 9. Technical architecture

```
                       React interface (draws; computes no logic)
        CPU workspace          Logic lab            Computer workspace
              └───────────────────┼───────────────────────┘
                          FastAPI (sessions, JSON)
                                  │ ctypes
 ┌────────────────────────────────┴──────────────────────────────────────────┐
 │ C++                                                                        │
 │  Existing engine  ── saved state, memory changes ──►  Hardware model (new) │
 │  cpu.cpp, alu.hpp                                     control word, muxes, │
 │  + device hook (new)  ◄──── results compared ─────    registers, faults    │
 │       │                                                     │ uses         │
 │  Devices (new)                                        Netlists (new)       │
 │  display, keypad, frame                               gates, unit delay    │
 └────────────────────────────────────────────────────────────────────────────┘
```

Dependencies point one way: the existing engine knows nothing about the hardware model or
the netlists. Deleting the new files, except the devices, would leave today's simulator working.

### The tracing interface

For each clock cycle the hardware model reports the state name, the control word, the value
and source of every bus, the register inputs and write-enables, and the values after the
edge. Gate values are requested separately, for one component in one cycle, because sending
every gate for every step would be wasteful. Netlist structure (gates, names, connections,
grouping) is sent once. The interface therefore has no copy of the circuit that could drift
from the real one.

### Changes by layer

| Layer | New | Changed | Untouched |
|---|---|---|---|
| **C++** | `netlist` (gates, evaluator, unit-delay simulation), `circuits` (adder, ALU, decoders, control equations), `hardware` (state machine, datapath, faults, lockstep), `devices` | `cpu.*`: device hook and device state, seek. `capi.cpp`: new functions | `alu.hpp`, `pipeline.hpp`, `cache.hpp`, opcodes |
| **Assembler** | Nothing in the language | Nothing: `.equ` already names device addresses | All |
| **Python** | `hardware.py` binding | `engine.py`: devices, seek. `server.py`: new endpoints | `isa.py` |
| **Programs** | `snake`, `pattern`, `bounce`, `draw` | None | All 11 |
| **React** | Zoom levels, gate view, control view, component panel, waveforms, display, builder | `Board`, `datapath.ts` (draws the trace), `App` (workspaces) | Editor, listing, memory |
| **Docs** | `HARDWARE.md`: every signal, state and equation | `ISA.md`: device map. `README.md` | |

New endpoints: hardware trace of a step; gate values for a component; netlist structure; lab
evaluation; key press; seek; faults; waveform export; circuit check and install.

Running games needs one more speed, **Real time**: each screen update runs the CPU until the
`FRAME` register advances, using the normal engine.

## 10. Roadmap

Each stage ends with something that can be demonstrated, and the tests stay green throughout.

| Stage | Work | Needs | Finished when |
|---|---|---|---|
| **0** | Put the project under Git, tag today's version | | The working version can always be restored |
| **1** | Netlist library and gate-level ALU (E2, C++ part) | 0 | Gates match `alu.hpp` |
| **2** | Hardware model and control equations (E1, E3, C++ part) | 1 | Lockstep passes on every program and exception |
| **3** | Board driven by real signals, clock stepping, inspection, control view, ALU zoom (E2 to E4, interface) | 2 | MOV and ADD journeys work end to end |
| **4** | Devices, Real time speed, Snake and the other display programs (E5) | 0 | The scripted Snake game passes |
| **5** | Fault injection (H1), adder comparison (H4) | 3 | Hand-worked faults behave as predicted |
| **6** | Logic analyser (H2) | 3, 4 | Seek is exact, VCD verified |
| **7** | Circuit builder (H3) | 5 | A built adder runs a program in the CPU |
| **8** | Rehearsal, performance, documentation, optional items | All above | The full demonstration runs twice without a hitch |

Stage 4 does not depend on 1 to 3, so a teammate can do it in parallel. A natural split is:
one member on netlists and the ALU, one on the hardware model, control unit and faults, and
one on devices, Snake and the display. All three review `HARDWARE.md`.

If the schedule slips, cut from the end: stage 7 first, then 6. Do not cut stage 2.

### Risks

| Risk | Response |
|---|---|
| The hardware model needs a different number of cycles than the published figures | Cycle count is part of lockstep, so we find out in stage 2. The published figures win |
| The gate view becomes an unreadable tangle | Never draw all the gates at once. Show blocks, then one block's contents |
| The interface becomes crowded | Three workspaces, one zoom path, and details only for the selected component |
| The builder consumes the schedule | It is the last feature, has fixed limits, and nothing depends on it |
| Team members cannot explain generated code | Each stage ends with its owner explaining `HARDWARE.md` to the others |

## 11. Testing and validation

| Level | Tests |
|---|---|
| Existing | All 101 tests, unmodified, at every stage |
| Gates | Truth tables of all seven types; every small circuit exhaustively |
| ALU | Edge cases and random values against `alu.hpp`; full add/subtract check as a separate command |
| Control | Every opcode × state × flag combination against the written table |
| Hardware | Lockstep on all programs, random valid instructions and every exception, comparing state, memory writes and cycles |
| Delay simulation | Settled values equal direct evaluation; hand-worked carry timing |
| Devices | Register behaviour, cache bypass, Step Back across input, scripted Snake |
| Faults | No fault means no difference; predicted faults; the engine is never altered |
| Replay | Seek there and back is identical |
| Interface | Wire values equal the trace; browser run of the full demonstration |
| Performance | Turbo speed within 5% of today; a step with its hardware trace under 50 ms; Snake at a steady 30 frames per second |

## 12. Evaluator demonstration, about 12 minutes

| | Show | Say |
|---|---|---|
| 1 | The board, idle. Select the ALU, then the register bank | "This is a 16-bit CPU. Every part opens up." |
| 2 | Type `LOADI R1, 0x00FF`, `LOADI R2, 1`, `ADD R1, R2`. Assemble | "This is our own instruction set. Here are the opcode, register fields and second word." |
| 3 | Step `ADD` by clock cycle | "Fetch and decode. The opcode enters two decoders." |
| 4 | Open the control unit, click `RegWrite` | "This is its Boolean equation, and these are its inputs right now." |
| 5 | Zoom into the ALU, then the adder. Play the carry | "The carry crosses eight stages. These are the actual operands." |
| 6 | Open one full adder and one gate. Let the evaluator choose which | "This is the truth table, and this is the current row." |
| 7 | Clock edge: R1 becomes `0x0100` | "The result was ready before the edge, but the register changed on it." |
| 8 | Ripple versus lookahead with `FFFF + 1` | "Same answer, fewer gate delays, more gates." |
| 9 | Step one `STORE` to the display, then run Snake. Hand over the keys | "The address decoder picks the display, not RAM. The game is all V16 assembly." |
| 10 | Stick one carry wire at 0, run the sum program | "The hardware disagrees with the reference here, at this cycle." |
| 11 | Drag the waveform cursor to that cycle | "This is how a hardware engineer would find it." |
| 12 | Show the verification results | "The gates were checked against an independent reference, on every instruction." |

Backups: each step works alone, so any can be skipped. If the evaluator asks "is this real?",
show the label on the panel and section 6.

## 13. Decisions needed

1. **Hardware model in C++ running in lockstep** (E1). I strongly recommend it. The whole
   design depends on this.
2. **Feature set:** essential plus high value, without sound or 3D.
3. **Display:** 32 × 32 pixels, 16 colours, at the addresses in E5.
4. **DIV and MOD** stay as labelled word-level blocks.
5. **Your demonstration date**, which decides how far past stage 5 we should go.
