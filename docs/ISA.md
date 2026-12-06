# V16 Instruction Set Architecture

This is the contract between the assembler (`v16/assembler.py`), the CPU engine
(`engine/`) and the simulator interface (`ui/`). If code and this document
disagree, one of them has a bug.

## 1. Programmer's model

| Item | Definition |
|---|---|
| Data width | 16 bits |
| General registers | `R0`–`R7`, 16 bits each, all equal (R0 is *not* hard-wired to zero) |
| Special registers | `PC` (program counter), `SP` (stack pointer), `IR` (instruction register), `FLAGS` |
| Memory | 64 KB address space, byte-addressed, accessed only as 16-bit **words at even addresses**, little-endian. Behind it, outside the CPU, a memory mapper reaches 4 MB of RAM, and is designed for 16 MB ([MEMORY_BANKS.md](MEMORY_BANKS.md)); addresses, registers and instructions stay 16 bits |
| Number format | Two's complement for signed values; arithmetic wraps modulo 2^16 |

After reset: R0–R7 = 0, FLAGS = 0, `SP = 0xF000`, `PC` = address of the first
`.text` instruction (normally `0x0100`).

### Flags

| Bit | Flag | Set when |
|---|---|---|
| 0 | `Z` zero | result is 0 |
| 1 | `C` carry | unsigned carry out of an addition, **borrow** in a subtraction, last bit shifted out |
| 2 | `N` negative | bit 15 of the result is 1 |
| 3 | `V` overflow | signed result does not fit in 16 bits |

### Memory map

| Range | Use |
|---|---|
| `0x0000`–`0x001F` | Vector table: 16 handler addresses, 2 bytes each |
| `0x0020`–`0x00FF` | Low data area, so short examples such as `STORE R1, [100]` work |
| `0x0100`– | Program code (`.text`). Executable and read-only while running |
| `0x2000`– | Program data (`.data`) |
| `0xEBC0`–`0xEBFF` | Reserve used only when entering a trap on a full stack |
| `0xEC00`–`0xEFFF` | Stack, 512 words, grows downward from `0xF000` |
| `0xF000`–`0xFFFF` | Devices: display, keyboard, timer, sound, disk and others. See [COMPUTER.md](COMPUTER.md) |

## 2. Instruction formats

An instruction is one 16-bit word, optionally followed by one 16-bit
**extension word** holding a full-width immediate or address.

```
         15      10 9   7 6   4 3   1  0
Format R [ opcode  | rd  | ra  | rb  | M ]   M=0: B = register rb
                                             M=1: B = extension word
Format S [ opcode  | rd  | ra  |  count  ]   shifts; count 0-15 in bits 3-0
Format M [ opcode  | rd  | ra  |mode| 00 ]   LOAD / STORE; mode in bits 3-2
Format J [ opcode  |          0          ]   + extension word = target
Format I [ opcode  |    0      | vector  ]   INT; vector 0-15 in bits 3-0
```

The six opcode bits are `group(3) : operation(3)`, so the decoder can pick the
functional unit from the top three bits alone.

### LOAD / STORE addressing modes

| Mode | Syntax | Effective address | Words |
|---|---|---|---|
| `00` direct | `[100]`, `[COUNT]` | extension word | 2 |
| `01` register indirect | `[R2]` | R2 | 1 |
| `10` indexed | `[R2+4]`, `[R2-2]`, `[R2+TABLE]` | R2 + extension word | 2 |
| `11` stack relative | `[SP]`, `[SP+2]` | SP + extension word | 2 |

## 3. Instructions

"ZCNV" = all flags updated; "–" = flags unchanged. `B` is a register or an immediate.

### Group 0 – processor control

| Opcode | Syntax | Operation | Flags |
|---|---|---|---|
| `0x00` | `NOP` | nothing | – |
| `0x01` | `HALT` | stop; PC stays on the HALT | – |
| `0x02` | `INT n` | push FLAGS, push next PC, PC ← vector[n] | – |
| `0x03` | `IRET` | pop PC, pop FLAGS | restored |

### Group 1 – data transfer

| Opcode | Syntax | Operation | Flags |
|---|---|---|---|
| `0x08` | `MOV Rd, Ra` | Rd ← Ra | – |
| `0x09` | `LOADI Rd, imm` | Rd ← imm (2 words) | – |
| `0x0A` | `LOAD Rd, [ea]` | Rd ← mem[ea] | – |
| `0x0B` | `STORE Rd, [ea]` | mem[ea] ← Rd | – |

### Group 2 – arithmetic

| Opcode | Syntax | Operation | Flags |
|---|---|---|---|
| `0x10` | `ADD Rd, Ra, B` | Rd ← Ra + B | ZCNV |
| `0x11` | `SUB Rd, Ra, B` | Rd ← Ra − B; C = borrow | ZCNV |
| `0x12` | `MUL Rd, Ra, B` | Rd ← low 16 bits. C: unsigned product > 65535. V: signed product does not fit | ZCNV |
| `0x13` | `DIV Rd, Ra, B` | unsigned quotient; B = 0 traps | ZN, C=V=0 |
| `0x14` | `INC Rd` | Rd ← Rd + 1 | ZCNV |
| `0x15` | `DEC Rd` | Rd ← Rd − 1; C = borrow | ZCNV |
| `0x16` | `NEG Rd` | Rd ← 0 − Rd; C = (Rd was not 0) | ZCNV |
| `0x17` | `MOD Rd, Ra, B` | unsigned remainder; B = 0 traps | ZN, C=V=0 |

### Group 3 – logic and shifts

| Opcode | Syntax | Operation | Flags |
|---|---|---|---|
| `0x18` | `AND Rd, Ra, B` | bitwise AND | ZN, C=V=0 |
| `0x19` | `OR Rd, Ra, B` | bitwise OR | ZN, C=V=0 |
| `0x1A` | `XOR Rd, Ra, B` | bitwise XOR | ZN, C=V=0 |
| `0x1B` | `NOT Rd` | complement | ZN, C=V=0 |
| `0x1C` | `SHL Rd, n` | shift left; C = last bit out | ZCN, V=0 |
| `0x1D` | `SHR Rd, n` | logical shift right; C = last bit out | ZCN, V=0 |

A shift count of 0 leaves the value unchanged and clears C.

### Group 4 – compare and branch

| Opcode | Syntax | Taken when |
|---|---|---|
| `0x20` | `CMP Ra, B` | computes Ra − B, sets ZCNV, discards the result |
| `0x21` | `JMP target` | always |
| `0x22` | `JZ target` | Z = 1 (equal) |
| `0x23` | `JNZ target` | Z = 0 (not equal) |
| `0x24` | `JC target` | C = 1 (after CMP: Ra < B, unsigned) |
| `0x25` | `JN target` | N = 1 |
| `0x26` | `JO target` | V = 1 |
| `0x27` | `JNC target` | C = 0 (after CMP: Ra ≥ B, unsigned) |

### Group 5 – stack and subroutines

| Opcode | Syntax | Operation |
|---|---|---|
| `0x28` | `PUSH Rd` | SP ← SP − 2; mem[SP] ← Rd |
| `0x29` | `POP Rd` | Rd ← mem[SP]; SP ← SP + 2 |
| `0x2A` | `CALL target` | push next PC; PC ← target |
| `0x2B` | `RET` | pop PC |

Total: **34 instructions**. `MOD` and `JNC` are additions to the original
proposal; every other opcode value is invalid.

### Assembler shorthand

`ADD R1, R2` means `ADD R1, R1, R2`, and the same holds for every three-operand
instruction. `SHL R1, R2, 3`, `NEG R1, R2` and `NOT R1, R2` give a separate
source. An immediate may be written `25` or `#25`.

### Calling convention

Arguments in `R1`, `R2`, …; result in `R0` unless the routine documents another
register. `CALL` places the return address on top of the stack, so a routine must
pop everything it pushed before `RET`. Never `POP` an argument that was pushed
before the `CALL`: that would remove the return address. Use `[SP+2]` to read it.

## 4. Interrupts and exceptions

| Vector | Source |
|---|---|
| 0–7 | Software interrupts (`INT n`) |
| 8 | Division by zero |
| 9 | Invalid opcode |
| 10 | Invalid memory access |
| 11 | Stack overflow |
| 12 | Stack underflow |
| 13 | Device interrupt, only after a program enables one |
| 14 | Interrupt of the front panel, only after the kernel enables it |
| 15 | Free for software. V16/OS has its services there (`INT 15`) |

* A memory access is invalid when the address is odd, when a store targets
  `.text`, or when the CPU fetches an instruction from outside `.text`. The program window of
  [COMPUTER.md](COMPUTER.md) adds one more range that counts as `.text`; it is empty after reset.
* Exceptions are **precise**: the faulting instruction changes no register, flag
  or memory word before the trap.
* Trap entry pushes FLAGS, then PC, then jumps through the vector. The saved PC is
  the instruction *after* the faulting one, so `IRET` continues the program. The
  exception is a failed instruction fetch, which saves the bad address itself.
* If the vector is 0 (no handler), the CPU stops in the **fault** state with PC on
  the offending instruction.
* Trap entry may use a 64-byte reserve below the stack limit, so a stack overflow
  can be handled. If that is exhausted too, the CPU stops with a double fault. So it
  does when the stack's frame has no RAM installed under it (the memory mapper,
  [MEMORY_BANKS.md](MEMORY_BANKS.md)): stack instructions are then exception 10.

## 5. Timing models

Timing never changes results; it is an observer of the instructions that execute.

**Multi-cycle CPU.** Cycles = instruction words + 1 (decode) + execute + memory +
1 if a register is written. Execute is 1, MUL 4, DIV and MOD 12.

**Data memory.** 10 cycles without a cache. With the cache, a hit costs 1 and a
miss 10, plus 10 when a modified line must be written back. The cache is
write-back, write-allocate with LRU replacement, 16 lines × 8 bytes, 2-way by
default. Instruction fetch is assumed to take 1 cycle per word. A device access (from `0xF000`
upwards) takes 2 cycles and never uses the cache. Entering a device interrupt takes 1 cycle and
three memory accesses.

**Five-stage pipeline (IF ID EX MEM WB).** In-order, one instruction per stage.

* IF takes one cycle per instruction word.
* With forwarding, an ALU result is usable by the next EX, and a loaded value after
  MEM finishes. Without it, an instruction waits for the producer's WB.
* SP and FLAGS are tracked as registers for hazards.
* Branches are predicted not taken. A taken conditional branch redirects fetch
  after EX; `JMP` and `CALL` after ID; `RET`, `IRET`, `INT` and traps after MEM.

## 6. Assembly language

```
; comment
LABEL:  ADD R1, R2, 0x10      ; label, instruction, comment
```

Mnemonics, registers and labels are case-insensitive. Numbers: `25`, `-5`,
`0x19`, `0b11001`, `'A'`. A label, a constant, or a sum such as `TABLE+4` may be
used wherever a number is accepted.

| Directive | Meaning |
|---|---|
| `.text` / `.data` | switch section (start at `0x0100` / `0x2000`) |
| `.org addr` | move the current section's address |
| `.word v, v, …` | emit 16-bit values |
| `.space n` | reserve n zeroed **words** |
| `.string "text"` | one character per word, followed by a zero word |
| `.equ NAME, value` | define a constant |
| `.vector n, LABEL` | install LABEL as the handler for vector n |

### Expected results

Comments beginning with `;!` describe a program to the simulator and test suite:

```
;! title: Sum of 1 to 10
;! about: Loops, comparison and conditional branching.
;! expect: R3 = 55, [0x64] = 500
```
