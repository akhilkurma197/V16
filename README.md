# V16: a custom 16-bit computer in software

V16 is a complete computer system built from scratch: its own instruction set,
assembler, machine code, processor, memory, devices, operating software and applications.

It has one processor and two workspaces:

* **CPU Lab** shows how the processor works, down to single gates.
* **V16 Computer** is the same processor with a monitor, keyboard, disk, timer and sound. Its
  command interpreter and all its programs, Snake included, are V16 machine code.

Switching between them never changes what is being executed.

## Run it

1. Install [Python](https://www.python.org/) 3.10 or newer and [Node.js](https://nodejs.org/) 20.19 or newer.
2. Double-click `setup.bat` once. It installs everything, including a C++ compiler, and runs the tests.
3. Double-click `start.bat`. The simulator opens at http://127.0.0.1:8016 and works without internet.

## How it fits together

```
 ui/ (React)  ──HTTP──  v16/server.py (FastAPI)  ──┬──  v16/assembler.py   source → machine code
 editor, board,                                    └──  v16/engine.py  ──  engine/*.cpp
 memory, analysis                                       (ctypes)           CPU, ALU, cache, pipeline
```

| Path | Contents |
|---|---|
| `docs/ISA.md` | The architecture: registers, formats, all 34 instructions, flags, traps, timing |
| `v16/isa.py` | Opcode table, encoder helpers, disassembler |
| `v16/assembler.py` | Tokenizer, parser, label resolver, machine-code generator |
| `engine/alu.hpp` | Arithmetic and flags |
| `engine/cpu.cpp` | Fetch, decode, execute, traps, step back |
| `engine/cache.hpp`, `engine/pipeline.hpp` | Timing models |
| `docs/HARDWARE.md` | The gate-level CPU: datapath, states, control equations, proofs, limits |
| `engine/netlist.cpp`, `engine/circuits.cpp` | Gate simulator and the circuits built from gates |
| `engine/hardware.cpp` | The clocked machine: registers, control unit, datapath |
| `v16/waves.py` | Waveform search and VCD files |
| `docs/COMPUTER.md` | The computer: address map, device registers, interrupts, disk, monitor |
| `engine/devices.hpp` | The devices |
| `system/monitor.asm` | Operating software: boot, commands, program loader, services |
| `apps/` | Snake, lights, draw, bounce, music, clock, calculator, text editor, primes |
| `programs/` | 12 demonstration programs with their expected results |
| `tests/` | Automated tests |

There are two CPUs in `engine/`. The **engine** is the fast reference. The **hardware
model** is a second machine made of registers, multiplexers and gates, and it works out
each instruction by itself, one clock cycle at a time. After every instruction the two
are compared. The board shows the hardware model.

## Using the simulator

| Control | Key | What it does |
|---|---|---|
| Assemble | | Translate the source and report errors |
| Load | | Put the machine code in memory and reset the CPU |
| Clock | F7 | One clock edge |
| Step | F10 | Execute one instruction |
| Step back | F9 | Undo one instruction (up to 8192) |
| Run / Pause | F8 | Execute continuously |
| Reset | | Restart the loaded program |

Step and Run load the program first if it has changed. Click left of a line number to
set a breakpoint. Use Slow while explaining, Real time for programs with a display, and Turbo
for long calculations.

### The computer

1. Open *V16 Computer* and choose *Switch on*. The monitor tests memory and devices.
2. Type `HELP`, or click a file. Clicking types its name on the V16 keyboard for you.
3. Choose a device on the right to see who uses it, at which address, and how the address bits
   choose it.
4. *Stop at the next use* runs until an instruction touches that device, then opens CPU Lab on
   that clock cycle.
5. *Back 5 s* goes back in time and presses your keys again. *Step back* undoes one instruction.

In CPU Lab, *Display* beside *Inspect* shows the monitor while you step. *Put on V16 disk* turns
your own program into a file that the computer can run. It is linked for address `0x4000` and
returns to the monitor with `RET`.

### Looking inside

- Click a part to move into it, and Escape to come out. The ALU opens to its blocks, the
  blocks to full adders, and those to gates. Registers open to flip-flops.
- The slider under a gate drawing replays how the gates settled, one gate delay at a time.
- In the control unit, choose a signal to see its Boolean equation with live values.
- Choose a clock cycle in the strip under the board to look at it again.
- Choose an instruction in the execution trace or the machine code to put it back on the board.
- *Check whole program* runs the program on the engine and the hardware model together.

### Logic analyser

Open *Logic analyser* under the board. It shows every signal of the last 8,192
instructions, about 17 ms at full speed.

- Drag across the waveforms, or use the arrow keys, to move the whole computer to that clock
  cycle: registers, memory and display. Step and Run go on from there.
- Choose a signal, then *Previous change* or *Next change*. To find who stored a word, type its
  address, choose *Watch*, then *Previous change*.
- *Set marker* measures time in clock cycles and microseconds.
- *Save VCD* writes a file for GTKWave and other waveform viewers.

### Breaking it

- Choose a gate, a control signal or a bit of a register, and set it to *Stuck at 0* or *Stuck at
  1*. Only the hardware model breaks. The engine stays correct, so mistakes show in red.
- *Find the first error* runs both until they differ and stops the clock at the edge where it
  happened. It also says how the program ends if nobody corrects the broken board.
- *Try every fault*, on the page of a part made of gates, breaks each of its wires in turn and
  counts how many of those faults the program notices. *ALU self-test* is written to notice them.

### Building your own adder

- *Circuit builder*, above the board: draw a half adder, then a full adder, from seven kinds of
  gate. Drag from an output dot to an input dot. The truth table is checked while you draw.
- *Install in the CPU* puts sixteen copies of your full adder into the ALU. Programs on the board
  then add with your gates. A wrong one can be installed too: *Find the first error* shows the first
  instruction it spoils, and the wires that differ from a correct adder are red.
- *Adder comparison* gives the same sum to a ripple-carry adder, a carry-lookahead adder and yours,
  and shows when each bit is final. Any of them can go into the ALU.

The label beside the breadcrumb says what you are looking at: gate simulation, register
transfer, or a timing model.

## Suggested demonstration

1. **Arithmetic and the ALU**: press Clock through `ADD`. Nothing is stored until the edge.
2. Click the ALU, then the adder, and replay the carry of `SUB`. Open one full adder.
3. Click the control unit and choose `RegWrite`, then `PCWrite`.
4. **Recursive factorial**, Quick: the stack grows and shrinks.
5. **Processor exceptions**: press Clock through the `DIV` to see a trap being entered, then Turbo.
6. **Matrix by rows**, then **by columns**, Turbo: same instructions, different cache hit
   rate. Use *Performance → Run on all four designs*.
7. **V16 Computer**: switch on, start Snake, then choose PICTURE and *Stop at the next use*. One
   STORE, one pixel: follow it from the register through the address decoder.
8. On that same `STORE`, open *Logic analyser*: the address bus, the data bus and `MemWrite` in one
   clock cycle. Drag back to see where the program calculated the address.
9. **Arithmetic and the ALU** again: open the ALU, the adder and full adder 3, break `S3`, then
   *Find the first error*. Repair it, and compare *Try every fault* with **ALU self-test**.
10. *Circuit builder*: draw a full adder, or take *With a mistake* from the examples, install it and
    find the first error. Then *Adder comparison*, *Longest carry*.
11. Type an instruction the evaluator chooses, clock it, then *Check whole program*.

## Development

Commands use the Python environment made by `setup.bat`, in `%LOCALAPPDATA%\v16-venv`.

```
python -m pytest                          run the tests
python -m v16 programs/02_loop_sum.asm    run a program in the terminal (--listing shows machine code)
python -m v16.build                       rebuild the engine after changing C++ (stop the server first)
npm run dev                               in ui/, live-reloading interface; needs the server running too
```

To add an instruction: update `docs/ISA.md`, `v16/isa.py`, `engine/isa.hpp`,
`engine/cpu.cpp`, and the keyword list in `ui/src/Editor.tsx`, then add a test.

## Modelling limits

The pipeline and cache are timing models driven by the instructions the CPU executes.
They calculate when each step would happen; they never change results. Instruction fetch
is assumed to take one cycle per word. The inside of a device is C++ code, not gates; the
address decoder and the interrupt unit that connect devices to the processor are gates.
