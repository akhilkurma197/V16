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
| `programs/` | 11 demonstration programs with their expected results |
| `tests/` | Automated tests |

The CPU engine reports every internal transfer (register read, ALU operation, memory
access and so on) as an event. The board animates those events, so what you see is
what the engine did, not a separate drawing of it.

## Using the simulator

| Control | Key | What it does |
|---|---|---|
| Assemble | | Translate the source and report errors |
| Load | | Put the machine code in memory and reset the CPU |
| Step | F10 | Execute one instruction |
| Step back | F9 | Undo one instruction (up to 8192) |
| Run / Pause | F8 | Execute continuously |
| Reset | | Restart the loaded program |

Step and Run load the program first if it has changed. Click left of a line number to
set a breakpoint. Use Slow while explaining and Turbo for long programs.

## Suggested demonstration

1. **Arithmetic and the ALU**, Slow: step through `ADD` and name each phase.
2. **Sum of 1 to 10**, Quick: watch the Zero flag end the loop.
3. **Recursive factorial**, Quick: the stack grows and shrinks.
4. **Processor exceptions**, Slow for the first trap, then Turbo: four faults caught, and the program still finishes.
5. **Matrix by rows**, then **by columns**, Turbo: same instructions, different cache hit
   rate. Use *Performance → Run on all four designs*.
6. Type an instruction the evaluator chooses, and step it.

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
