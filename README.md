# V16: a custom 16-bit computer in software

V16 is a complete computer system built from scratch: its own instruction set,
assembler, machine code, processor, memory, and an interactive simulator that shows
every value moving through the CPU.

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
| `programs/` | 11 demonstration programs with their expected results |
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
set a breakpoint. Use Slow while explaining and Turbo for long programs.

### Looking inside

- Click a part to move into it, and Escape to come out. The ALU opens to its blocks, the
  blocks to full adders, and those to gates. Registers open to flip-flops.
- The slider under a gate drawing replays how the gates settled, one gate delay at a time.
- In the control unit, choose a signal to see its Boolean equation with live values.
- Choose a clock cycle in the strip under the board to look at it again.
- Choose an instruction in the execution trace or the machine code to put it back on the board.
- *Check whole program* runs the program on the engine and the hardware model together.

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
7. Type an instruction the evaluator chooses, clock it, then *Check whole program*.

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
is assumed to take one cycle per word. There are no hardware interrupts or I/O devices yet.
