# V16: a custom 16-bit computer in software

V16 is a complete computer system built from scratch: its own instruction set,
assembler, machine code, processor, memory, devices, operating software and applications.

It has one processor and two workspaces:

* **CPU Lab** shows how the processor works, down to single gates.
* **V16 Computer** is the same processor as a small personal computer: a desktop with windows, files, a
  terminal, editors, 15 games including a 3D-style racing game, an assembler and a compiler. The kernel and all these programs are V16
  machine code. Pause any of them and look at the instruction it is executing.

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
| `docs/COMPUTER.md` | The computer: address map, device registers, interrupts, disk |
| `engine/devices.hpp` | The devices |
| `docs/SYSTEM.md` | V16/OS: who does what, files, programs, services with examples, limits, tests |
| `system/kernel.asm` | The kernel: self-test, files, loader, processes, services |
| `docs/VC.md` | How to write programs, and the language VC |
| `docs/RACING.md` | V16 Racing: what the V16 computes, what the laptop draws, the SCENE interface, benchmark, limits |
| `apps/os/racing.vc`, `ui/src/race/` | The race on the V16, and the drawing of it on the laptop |
| `v16/compiler.py`, `system/lib/` | VC to V16 assembly, and its libraries |
| `apps/os/` | The programs of V16/OS |
| `v16/system.py` | Builds the disk image, and reads the file system for tests and the desktop |
| `ui/src/desktop/` | The desktop of the laptop: windows, taskbar, studio, system monitor |
| `system/monitor.asm`, `apps/*.asm` | The maintenance monitor and the programs of the first version |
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

1. Open *V16 Computer* and press the power button. The kernel tests the processor, memory, devices and disk.
2. Open programs from the desktop or the start menu (Ctrl+Space). One program runs at a time; the others are
   suspended and go on where they were.
3. The chip in a title bar stops the clock in that program and opens CPU Lab. *V16 COMPUTER* goes on with the
   next instruction.
4. *Devices*: choose one to see who uses it, at which address, and how the address bits choose it. *Stop at the
   next use* runs until an instruction touches it, then opens CPU Lab on that clock cycle.
5. The arrow at the left of the taskbar goes back 5 seconds and repeats your keys and clicks.
6. *V16 Studio* translates your own program, puts it on the V16 disk and runs it. *Debug* stops at its first
   instruction.
7. *Snapshots* keeps the whole machine under a name. *System Monitor* shows who does what.
8. The V16 can also translate programs itself: `CC /PROGRAMS/SOURCE/HELLO.VC /TEMP/H.APP` in the terminal, then `/TEMP/H.APP`.
9. *Settings → Switch on computer 2* opens a second V16 in another window. Put the windows side by side and open
   *Link* on both to send messages and files through the serial line.

| Key | |
|---|---|
| F11 | Full screen |
| Alt+Enter | One program fills the screen; Esc returns |
| Alt+1 to Alt+9 | Window 1 to 9 |

Files stay on the V16 disk, which is the file `storage/disk.img` (`disk2.img` for the second computer). *Settings* can put back the original one.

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
7. **V16 Computer**: switch on and watch the self-test. Open Snake from *Arcade* and play. Open *Devices*, choose
   BLITTER and *Stop at the next use*: the snake is about to draw a square, and the clock stops at the first
   `STORE` of it. Follow the value from the register through the address decoder, press *Step* until the `STORE` to
   `F8AE`, which draws, then go back and keep playing. (The snake must be moving: when it has crashed nothing is drawn.)
8. In *V16 Studio*, change a word of the first program, press *Debug*, and step through its first instructions.
9. Step to a `STORE`, then open *Logic analyser*: the address bus, the data bus and `MemWrite` in one
   clock cycle. Drag back to see where the program calculated the address.
10. **Arithmetic and the ALU** again: open the ALU, the adder and full adder 3, break `S3`, then
   *Find the first error*. Repair it, and compare *Try every fault* with **ALU self-test**.
11. *Circuit builder*: draw a full adder, or take *With a mistake* from the examples, install it and
    find the first error. Then *Adder comparison*, *Longest carry*.
12. Two computers: switch on computer 2 in *Settings*, open *Link* on both, send a message, then
    *Send a file*, for example `/PROGRAMS/GAMES/SNAKE.APP`. Start it on the other one from `/DOCUMENTS`.
13. Type an instruction the evaluator chooses, clock it, then *Check whole program*.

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
SYSTEM.md lists the limits of the computer: one program runs at a time, and there is no memory protection.
