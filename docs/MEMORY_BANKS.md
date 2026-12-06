# More memory for V16, staying 16-bit: an expandable memory mapper

Status: **version 2 approved: 4 MB installed, mapper designed for 16 MB. Step 1 (engine and gate-level hardware) is
built and tested, not committed, waiting for review. Steps 2–4 (kernel, compiler, laptop view) are not started.**
Version 1 (1 MB, a fixed formula from `PROCESS` and `WINDOW`) was replaced before it was committed.

V16 stays a 16-bit computer. The registers, the ALU, the instruction formats, the ISA, the instruction timings, the
execution model and the **16-bit logical address bus of the CPU** are all unchanged. The CPU never sees an address
wider than 16 bits. A **memory mapper** between the CPU and the RAM chooses which 4 KB of a large RAM each 4 KB of the
CPU's address space shows, as the memory management units of 16-bit computers did (the Z180 MMU, the 6809's MMU in
the Tandy CoCo 3, MSX memory mappers).

## 1. The figures, kept apart

| Figure | Before | **Version 2** |
|---|---|---|
| Physical RAM | 64 KB | **4 MB**: 1,024 frames of 4 KB, 2,097,152 words |
| What the mapper can address without a change | – | **16 MB** (4,096 frames). More RAM is the constant `FRAMES`, not a redesign |
| Addressable by the CPU at one moment | 64 KB | **64 KB**, unchanged. A 16-bit address cannot name more |
| A program's banked data seen at one moment | 2,048 words (one program) | **2,048 words**, or **4,096** with window B |
| A program's code and data addressed directly | 21,984 words + 512 stack | the same (19,936 if it takes window B) |
| A program's banked data in all, eight programs equal | – | **115 banks each, 235,520 words (460 KB)** |
| A program's banked data in all, one large program, seven small | – | **up to about 940 banks, 1.9 million words (3.7 MB)** |

What a program can use is the last three rows. 4 MB is worth advertising because one program can reach almost all
of it (no fixed share), a bank switch is one store (6 cycles with the instruction), and two windows let a program copy
between banks without switching for every word (section 7). Until the kernel uses the mapper (step 2), programs see
exactly the memory they saw before.

## 2. Why not the version 1 formula, made wider

Version 1 built the physical frame from bits (`1ppp wwww` for the window). That gives every program a fixed share and
leaves RAM no setting reaches: 148 KB at 1 MB, 660 KB (32 %) at 2 MB, 1,684 KB (41 %) at 4 MB, and every size needs
new register widths, gates and tests. Version 2 uses a table and an adder: every frame can be reached, shares are
whatever the kernel gives, and the size is a constant.

## 3. The mapper

The CPU's address is cut into 16 frames of 4 KB by A15–A12. The physical frame number has **12 bits** (4,096 frames,
16 MB); 4 MB are installed (frames 0–1023). A RAM address is the frame and A11–A0: 22 bits with 4 MB, 24 at most. It
exists only between the mapper and the RAM; the CPU's bus keeps 16 bits.

| Logical frame | Addresses | Physical frame |
|---|---|---|
| 0, 1 | `0x0000`–`0x1FFF` vectors, kernel code | 0, 1, always |
| 2 | `0x2000`–`0x2FFF` **window A** | `BANK_BASE + WINDOW`; `KERNEL_FRAME` while the kernel window is on |
| 3 | `0x3000`–`0x3FFF` kernel data | 3, always |
| 4–14 | `0x4000`–`0xEFFF` program, reserve, stack | `MAP[f]`, set by the kernel. Frame 13 is **window B** (`BANK_BASE + WINDOW_B`) while bit 1 of `CONTROL` is set |
| 15 | `0xF000`–`0xFFFF` devices | not RAM, as before |

The sum `BANK_BASE + bank` has 13 bits (the adder's carry included); the 12-bit bank used is bits 11–0 of the window
register, and the bounds check (rule 2) uses all 16.

**The registers**: two device blocks that were unused, MEMORY (`0xF8E0`) and FRAMES (`0xF8F0`). K: only kernel code
(an instruction fetched from `0x0000`–`0x1FFF`) may store to it; a store by other code is exception 10 and changes
nothing. Every register can be read by anyone.

| Address | Name | | Meaning |
|---|---|---|---|
| `F8E0` | `MAP_AT` | K | Which logical frame `MAP_DATA` reads and writes (bits 3–0) |
| `F8E2` | `MAP_DATA` | K | The physical frame shown at logical frame `MAP_AT` (bits 11–0). For `MAP_AT` 0–3 and 15 it reads the fixed frame and a store is ignored |
| `F8E4` | `BANK_BASE` | K | First physical frame of the running program's banks (bits 11–0) |
| `F8E6` | `BANK_COUNT` | K | How many banks it has, 0–4,095 (bits 11–0) |
| `F8E8` | `WINDOW` | RW | Its bank in window A. Any 16-bit value may be stored; it is checked when used |
| `F8EA` | `WINDOW_B` | RW | Its bank in window B, the same way |
| `F8EC` | `KERNEL_FRAME` | K | The physical frame window A shows while bit 0 of `CONTROL` is set (bits 11–0) |
| `F8EE` | `CONTROL` | K | Bit 0: kernel window on. Bit 1: frame 13 is window B |
| `F8F0` | `FRAMES` | R | Frames of RAM installed: 1,024. A store is lost |
| `F8F2` | `CLEAR` | K | Storing a frame number fills that frame with zeros (section 6) |
| `F8F4`–`F8FE` | | | Read 0, stores are lost |

`DEVICES` (`0xF872`) still reads `0x3FFF`: the kernel's self-test checks that exact value, so the bits of the two new
blocks are announced in step 2, together with the kernel that uses them.

**The refusals**, all in the mapper's gates, all exception 10 before anything changes (the instruction is refused as a
whole, as an odd address or a store into code is):

1. A `LOAD` or `STORE` to a frame that is not installed (1,024 and above), by any code, the kernel included.
2. By user code (fetched from `0x2000` or above): a `LOAD` or `STORE` in a window whose bank is not below
   `BANK_COUNT`. Kernel code may use any bank.
3. By user code: a `LOAD` or `STORE` in window A while the kernel window is on.
4. By user code: a `STORE` to a K register.

A program can therefore reach only the shared frames (kernel code is executable and protected from stores as before;
kernel data see section 5), the frames the kernel mapped into its program area, and its own banks.

**Fetches and the stack.** An instruction is fetched only from a word that was loaded as code or lies in the running
program's code range (`CODE_BASE`–`CODE_END`), as before, and never from a frame that is not installed. The whole
stack, the trap reserve included (`0xEBC0`–`0xEFFF`), lies in logical frame 14. If `MAP[14]` names a frame that is
not installed, `PUSH`, `POP`, `CALL`, `RET` and `IRET` are exception 10 (the address is the word they would have
reached), like a `LOAD` or `STORE` there, and change nothing. Entering a trap would have to push onto that same
stack, so it is not attempted: with a handler the CPU stops with a double fault, as when the stack's reserve is
used up; without one it stops on the exception, as always. A trap therefore never fails and traps again: nothing
can loop, and no word is written anywhere. (The gates: the mapper's output `StackMissing` is
`MAP14_11 + MAP14_10`, a frame from 1,024 up; the exception logic and the sequencer's no-room test use it.)

**After reset** the map is the identity (`MAP[f] = f`), `BANK_BASE` is 16, `BANK_COUNT` 1, `WINDOW`, `WINDOW_B`,
`KERNEL_FRAME` and `CONTROL` 0: the monitor and every existing program see exactly the memory they saw, with
`0x2000`–`0x2FFF` (the extra memory, the monitor's data) as bank 0, frame 16.

## 4. 1 MB, 2 MB and 4 MB with this mapper

The mapper is the same for all three; only the constant `FRAMES` differs.

**Fixed needs** (frames of 4 KB): shared kernel code and data 3; saved state of each suspended program 1, 8 in all;
program areas up to 11 each, 88 if all eight programs are large (step 2 gives a program only what it uses).

| | 1 MB | 2 MB | **4 MB (built)** |
|---|---|---|---|
| Frames | 256 | 512 | **1,024** |
| Pool for banks, eight large programs | 157 frames | 413 frames | **925 frames, 3.6 MB** |
| Banks each, eight programs equal | 19 (38,912 words) | 51 (104,448 words) | **115 (235,520 words)** |
| Banks of one large program, seven small (3 frames each) | about 170 | about 430 | **about 940** |
| RAM no setting reaches | none | none | **none** |

## 5. Protection and isolation

* **Between programs:** a program reaches only frames the kernel mapped for it. That each physical frame has at most
  one owner is the kernel's job (step 2, with a test of its frame table); the mapper's refusals make it sufficient.
  `tests/test_banks.py` checks two programs whose banks lie side by side: neither window reaches the other's.
* **The saved state** of a suspended program is in a frame that is in no map and no run of banks. The kernel reaches it
  through `KERNEL_FRAME`.
* **Known limits.** "Kernel code" is decided by the address of the instruction; the CPU has no privilege levels and the
  ISA is not changed to add them. A program that jumps into the middle of the kernel at a store to a K register gets it
  done (a test shows it). Its own instructions are always refused.
* **Kernel data at `0x3000` is still writable by programs**, as today. Making it read-only to programs is proposed for
  step 2.

## 6. `CLEAR`

* A kernel store of frame number *n* to `CLEAR` writes 0 into the 2,048 words of frame *n*, except words that were
  loaded as code: no store may change code, and `CLEAR` keeps that rule.
* It lasts **514 cycles** instead of a device store's 2 (four words a cycle, like the graphics controller's fills):
  0.21 ms at 2.4 MHz. 115 banks: 59,110 cycles, 24.6 ms. A frame number that is not installed does nothing and takes 2.
* It drops the cache's lines of that frame, dirty ones without writing them back: what they held is replaced by the
  zeros. The next access there is a miss that fetches the cleared RAM, so no old word can be seen through the cache,
  in the engine or the gates. (In this model the cache decides only timing and the words are always the RAM's, so
  stale data could never be returned; dropping the lines makes the timing what a real cache would show, and stays
  correct if the cache ever holds data.) Lines of other frames stay.
* Why the marks of code stay: they mark words loaded as code, the kernel's (frames 0 and 1) and programs loaded with
  them. Every store into such a word is exception 10 for everyone; `CLEAR` is a store and keeps that rule, so a
  mistaken `CLEAR 0` cannot erase the kernel, and code that still has a mark still runs. A program the kernel copies
  into a frame at run time has no marks (it is fetched because it lies in `CODE_BASE`–`CODE_END`): `CLEAR` empties
  it, and jumping there again runs zeros, never old code. Both are tested.
* Step Back restores every word it cleared (the engine logs each word that was not 0, as it logs the disk and the
  video memory).

## 7. What a program pays

* Inside a window a load or store costs what it costs anywhere in RAM (a cache hit 1 cycle, a miss 10).
* Switching a window: one `STORE`, 6 cycles with the instruction; the next instruction sees the new bank.
* Copying between banks: with window B, no switch per word; with window A alone, two switches per word.
* Both windows may show the same bank: one memory at two addresses.

## 8. Timings and gates (measured)

| | |
|---|---|
| Instruction timings | Unchanged. The mapper is combinational, inside the memory access. Device accesses 2 cycles; `CLEAR` 514 |
| Mapper gates | **587** (the ALU: 863). Two copies placed: on the memory bus, and on the address EXECUTE computes |
| Longest path | **40 gates** (the ALU: 42): the 12-bit adder, the frame selection, the not-installed test |
| Address decoder | 59 gates, 19 select lines (MEMORY and FRAMES added) |
| Inputs of the mapper | 221 bits: A15–A0, PC15–PC13, eleven 12-bit map entries, `BANK_BASE`, `BANK_COUNT`, both windows, `KERNEL_FRAME`, `CONTROL` |

The map and registers, like every device register in this model, are device state, not drawn as flip-flops.

## 9. Step Back, snapshots and replay

* An undo record keeps the **physical** address (up to 24 bits) and the old word. Cache tags and the marks of code
  are by physical address too, so a bank switch never hits a line of another bank.
* The map, `BANK_BASE`, `BANK_COUNT`, the windows, `KERNEL_FRAME` and `CONTROL` are device state, part of the state
  saved before every instruction: Step Back restores them.
* A copy for going back in time and a snapshot hold the whole RAM as shared pages of 2 KB. Replaying the recorded input
  gives the same machine word for word; the gate-level model replays the history, `CLEAR` included.

**Engine memory, measured.** What is measured: the growth of the process's private bytes (Windows, `PrivateUsage`)
while the copies are made, so every byte the copies own, page tables and allocator overhead included. Units: MiB
(2^20 bytes) and MB (10^6) are both given where it matters; an earlier draft said "MB" for MiB.

How the copies hold the RAM: the RAM is a list of **2 KB pages** (1,024 words), two to a 4 KB frame, held by
reference counts. A copy **shares** every page with the running machine and copies none. The first write to a shared
page afterwards gives the running machine a private copy of that page; the copy keeps the old one. So each copy
**owns uniquely** exactly the pages written in the following second, each counted once however many words of it were
written, plus its own page tables (about 92 KiB: the list of 2,050 pages of the RAM and video, the same for the marks
of code, and the devices). Pages never written stay one shared page of zeros.

| | Version 2 | HEAD |
|---|---|---|
| A machine without history | 0.09 MiB | 0.06 MiB |
| A machine with its history of 8,192 instructions | 16.2 MiB | 13.7 MiB |
| One copy (going back in time, snapshot) | 88 KiB, 0.08 ms | 91 KiB, 0.07 ms |
| 90 copies, 1 frame written between copies (programs of today) | 7.2–8.1 MiB | 8.0 MiB |
| 90 copies, 64 frames written between copies, one word each (64 pages) | 21.2 MiB | – |
| 90 copies, 64 whole frames written between copies (128 pages) | 35.8 MiB | – |
| 90 copies, 1,008 frames written between copies, one word each (1,008 pages) | **199.2 MiB** (208.9 MB) | – |
| 90 copies, all 1,008 frames written whole between copies (2,016 pages, 4 MB) | **393.5 MiB** (412.6 MB) | – |

The 199 MiB reported first and the ~371 MB of 1,008 frames × 4 KB × 90 measure different things. The first program
wrote **one word per frame**, which dirties one of the frame's two 2 KB pages: 1,008 × 2 KB × 90 = 177.2 MiB of words,
plus the copies' page tables (90 × ~92 KiB = 8.1 MiB) and the allocator's overhead (about 8 % a page: 2,208 bytes
each, measured) = 199 MiB. Writing **both halves of every frame** dirties the whole 4 MB each second:
1,008 × 4,096 × 90 = 371.6 MB = 354.4 MiB of words, and with the same tables and overhead **393.5 MiB measured**. That
is the true worst case for 90 copies; the earlier "about 370 MB" was an estimate of the words alone and is replaced.
(Measured again for this review with `rewind.py`: per copy 2,266 KiB for 1,008 pages and 4,477 KiB for 2,016.)

The server keeps 90 copies, one a second. Today's programs write only frames 0–16, so a session costs what it did.
A program that rewrites megabytes every second would make going back in time cost up to about 400 MiB: step 2 or 4
should keep the copies within a budget of bytes as well as of seconds.

**Speed of the engine** (host time; best of 3, three alternating runs; a loop of `ADD`, `STORE`, `LOAD`, `PUSH`,
`POP`, `JMP`): 20.6–21.8 million instructions a second against 22.4–25.1 for HEAD, **about 7–13 % slower**; with
history (Step Back on) 8.0–8.7 against 9.3–9.9, about 12–19 %. The cost is the shared pages and the mapping on each
access. Simulated cycles are unchanged: V16 Racing's benchmark gives the same fingerprints and cycle counts for all
six races as HEAD.

## 10. The operating system and the compiler (steps 2 and 3)

* **Kernel:** a table of the 1,024 frames; program areas of only the size a program needs; its banks as one run of
  frames, with `BANK_BASE` and `BANK_COUNT`; saved state in kernel frames; switching without the disk (about 26 stores,
  roughly 160 cycles); `DEVICES` with the new blocks; optionally kernel data read-only to programs.
* **`.APP` header:** a field that is 0 today says how many banks a program wants, and a flag asks for window B.
* **Compiler:** `bank()`, `bank_b()`, documentation; `far` arrays deferred.

## 11. Growth without redesign

| Want later | What changes |
|---|---|
| 8 MB or 16 MB | The constant `FRAMES` (engine/bank.hpp). The gates take it from there |
| More than 16 MB | The frame number widens from 12 bits (the registers are already 16 bits wide) |
| More than eight programs | The kernel's table only: the mapper has no process number |
| More windows | A program gives up more frames of its program area, as frame 13 for window B |
| A bigger disk | **Separate:** the disk holds 1 MB. A larger disk is a disk format change, to be proposed on its own |

## 12. Details the design left open, decided in step 1 (for review)

| Detail | Decided |
|---|---|
| An access to a frame that is not installed | `LOAD`/`STORE`: exception 10 for everyone (rule 1). Fetch: refused. `PUSH`, `POP`, `CALL`, `RET`, `IRET` with the stack's frame not installed: exception 10; a trap is then not entered (double fault with a handler). Nothing is ever written or read there (section 3) |
| `CLEAR` and code | Words loaded as code are kept |
| `CLEAR` of a frame that is not installed | Nothing; 2 cycles |
| `CLEAR` and the cache | The cache's lines of that frame are dropped, dirty ones unwritten (section 6) |
| `MAP_DATA` with `MAP_AT` 0–3 or 15 | Reads the fixed frame; a store is ignored |
| A store to `FRAMES` | Lost, no exception |
| The second block | A select line of its own in the address decoder, `FRAMES` |

## 13. Steps

| Step | Parts | State |
|---|---|---|
| 1. Engine and hardware | The mapper in the engine and in gates, 4 MB, `CLEAR`, the refusals, lockstep, Step Back and copy tests, measurements | Built, tested, not committed |
| 2. Kernel | Frame table, program areas by size, banks as runs, saved state in kernel frames, switching without the disk, the header fields, `DEVICES` | Not started |
| 3. Compiler | `bank()`, `bank_b()`, one program that uses many banks | Not started |
| 4. Laptop | Physical view of the RAM | Not started |

## 14. Other ways, and why not

| Way | Why not |
|---|---|
| Wider addresses | Not a 16-bit CPU. Excluded |
| Version 1's formula, wider | Fixed shares, 32–41 % of the RAM unreachable at 2–4 MB, a redesign at every size |
| A page table that programs write themselves | Any program could map any frame: no isolation without privilege levels |
| A page table in RAM that the mapper reads by itself | A memory read inside every access changes the timings. Excluded |
| A memory device with an address register and a data port | Two device accesses per word: too slow for working data |
