# V16/OS: the software of the V16 computer

**One processor. One execution engine. One machine state. Many applications.**

V16/OS is a kernel, a terminal and 40 programs in V16 machine code. The desktop of the laptop
shows them as windows. The devices they use are specified in [COMPUTER.md](COMPUTER.md), the language
most of them are written in is described in [VC.md](VC.md).

## 1. Who does what

| | Executed by the V16 | Device simulation (`engine/devices.hpp`) | The laptop (`ui/`, `v16/server.py`) |
|---|---|---|---|
| Start | Self-test, finding the file system, recovery | Panel: two digits for the code | Puts the kernel into memory, as a ROM would |
| Programs | Loader, checksum, start, suspend, resume, end | Disk: one word at a time | Asks for a program through `PANEL_DATA` |
| Files | Folders, names, free blocks, times, protection | Disk | Keeps the disk as one file, `storage/disk.img` |
| Picture | Every dot: text, buttons, figures of games | Video memory, filling and copying rectangles, shapes of letters | Colours the dots, 60 pictures a second |
| Keyboard and mouse | What a key or click means | Queues of events | Passes on codes and positions |
| Sound | Which tone, when, how long | Tone registers | Plays the tone they describe |
| Games | Rules, opponents, collisions, scores, levels | `RANDOM` | Nothing |
| Racing | Physics, gears, laps, timing, the other drivers, sound levels (docs/RACING.md) | `SCENE`: 4,096 words that describe the race | Draws the race in 3D with its graphics card from those words, and plays the sound they describe |
| Terminal | Editing, history, completion, all commands | | Nothing |
| Windows | The picture inside | | Frames, positions, taskbar, start menu, wallpaper |
| Source to machine code | The programs `ASM` and `CC`, for texts on the V16 disk | | Assembler and VC translator in Python, for the programs of the system and for Studio |
| Serial line | Packets, sums, repeating, files | Bytes, one every 625 cycles | Carries bytes between two windows, like a wire |

Three things on the desktop are tools of the laptop and not V16 programs, and they say so: V16 Studio,
Snapshots and the System Monitor. *System Monitor → Who does what* shows a table like this one.

The laptop cannot write into the memory of a running program. Between the two there are only
keys, mouse events, the time of day and requests to the front panel. They are recorded, and the
instruction before which each one arrived is recorded with it. `tests/test_desktop.py` checks the
list of everything the server can do, and that the interface contains no logic of an application.

## 2. Memory

| Range | Use |
|---|---|
| `0x0000`–`0x001F` | Vector table |
| `0x0020` | 1: a program may return to the system |
| `0x0100`–`0x1FFF` | Kernel code, 2,340 lines of assembly. It ends at `0x1C1C`; the build refuses a kernel that reaches `0x2000` |
| `0x2000`–`0x2FFF` | **Extra memory**: 2,048 words of data for the one program whose header has flag 4 |
| `0x3000`–`0x3FFF` | Kernel data. The table of processes is at `0x3000` |
| `0x4000`–`0xEBBF` | The program: code first, then data. 21,984 words |
| `0xEBC0`–`0xEBFF` | Reserve of the stack: used only when a trap is entered with a full stack (ISA.md) |
| `0xEC00`–`0xEFFF` | Stack of the program, 512 words |
| `0xF000`–`0xFFFF` | Devices |

Four different amounts, so that none is mistaken for another. The address space is 65,536 bytes, 32,768 words. The
2,048 words from `0xF000` are the device address space (registers, picture and text memory). The remaining 30,720
words are RAM: 6,144 for the vectors and the kernel, 2,048 of **extra memory**, 21,984 of **program memory**, 32 of
reserve and 512 of **stack**.

**Extra memory** (December 2026). `0x2000`–`0x2FFF` was free RAM between the kernel's code and its data: only the words
the host loads as code are code, so the area was never executable nor protected. A program asks for it with
`//! flags: extra` (flag 4 in its header). The kernel clears it when that program starts, and again when it ends in any
way (it returns, it crashes, or it is closed: all go through `REMOVE`), so no other program reads what it left. It
refuses to start a second such program while the first exists, so the area needs no place in the swap area: nobody
else writes it while its owner is suspended. A program reaches it through addresses (`int lx = 0x2000;` then
`lx[i]`), like the devices. V16 Racing keeps its racing line and the ghost of its best lap there (2,000 words, up to
`0x2FA0`).

The kernel's code is safe from it: the words the host loads as code are executable and protected from stores, so a
program that writes into them ends alone with exception 10, its extra memory cleared. The kernel's data from `0x3000`
is not protected from any program, with or without extra memory (as before). The ISA, the instruction timings, the
decoder, the devices, the `.APP` format (a flag bit that was 0) and the disk layout are unchanged; the kernel keeps
498 words to grow into. `tests/test_memory.py` checks: cleared at start and at the end, kept while suspended, one
owner, a write into the kernel's code ends only the program, Step Back and the gate-level hardware agree while the
owner is suspended, resumed and ends, and Racing's tables lie inside the area.
More RAM on the laptop changes none of this. The computer now has 4 MB of RAM behind a memory mapper, with 16-bit
addresses and the same ISA ([MEMORY_BANKS.md](MEMORY_BANKS.md)); the kernel does not use it yet (step 2), so the
mapper keeps its reset settings and the extra memory is bank 0, physical frame 16.

Until December 2026 a program ended at `0xDFFF` (20,480 words) and `0xE000`–`0xEBBF` was not used, because the swap
area of a process (section 5) holds 80 blocks of memory. Programs above 20,480 words now keep the other 1,504 words in
the blocks of the old picture of the process instead. The ISA, the decoder, the timings and the disk layout are the same.

Not done, and why. *Moving code*: the kernel data ends at `0x39D6`, so 789 more words below `0x4000` are free. Loading
programs lower than `0x4000` (every program is linked for that address, and the program window of COMPUTER.md starts
there) would change the format of every `.APP` file; data can use the extra memory instead, code cannot. The stack and the 32-word
reserve (the trap entry of ISA.md) cannot shrink.
*More memory*: approved as a memory mapper, 4 MB installed and designed for 16 MB; the engine and hardware are
built (step 1 of [MEMORY_BANKS.md](MEMORY_BANKS.md)). The kernel still swaps programs to the disk as described below
until step 2.

All programs are linked for the same address, so only one is in memory. The code of a program is
protected against stores and its data cannot be executed (the program window of COMPUTER.md). The
data of the kernel is **not** protected from a program.

## 3. Start

1. Reset. The processor begins at `0x0100`.
2. The kernel writes a code to the two digits of the front panel before each step:

| Code | Step |
|---|---|
| 01 | Display and kernel data |
| 02 | Processor: adding, subtracting, multiplying, dividing, XOR, shifting and comparing |
| 03 | Memory from `0x4000` to `0xEBBF`: every 16th word is written with its address and read back |
| 04 | Devices: `MACHINE`, `DEVICES`, and `RANDOM` gives two different numbers |
| 05 | Disk: is there a file system? |
| 06 | Files: entries and free blocks are counted |
| 10 | Ready |

3. A step that fails sets bit 7 of its code, and the processor halts. Only a disk without files can be
   helped: code 85, and the key F writes an empty file system. *Original disk* in the settings of the
   desktop puts the delivered disk in.
4. The kernel sets `PANEL_LISTEN` and waits. The desktop appears.

This takes 364,000 instructions and 0.72 s, including 0.1 s for each step so that it can be read.

**Four different things.** *Reset of the processor* keeps the disk. *Restart* asks open programs to
close first, then resets. *Restoring a snapshot* puts the whole machine back, the disk included.
*Formatting* is done by the kernel and deletes the files.

## 4. Files

The disk has 2,048 blocks of 256 words.

| Blocks | Use |
|---|---|
| 0–255 | Files of the maintenance monitor. V16/OS does not touch them |
| 256–959 | Suspended programs: 8 areas of 88 blocks |
| 960 | `V16FS1`, one character for each word |
| 961–965 | Block table: one word for each of 1,088 blocks. 0 free, `0xFFFF` last of its file, else the next |
| 968–991 | Directory: 192 entries of 32 words. Entry 0 is the folder `/` |
| 992–2047 | Contents |

Block numbers in the table count from block 960.

| Word of an entry | Meaning |
|---|---|
| 0 | 0 free, 1 folder, 2 program, 3 text, 4 picture, 5 other data, 6 table, 7 records, 8 song |
| 1 | The folder it is in |
| 2–13 | Name: up to 12 characters in capitals, with the ending |
| 14 | First block, 0 if empty |
| 15 | Length in words |
| 16 | Icon |
| 17, 18 | Day since 1 January 2000 and minute of the last change |
| 19 | Bit 0: protected, cannot be changed, renamed or deleted |

Text files hold one character in each word. A file has at most 65,535 words. The kernel checks names,
folders, free space and whether somebody else has the file open. `Disk` is a V16 program that checks
that every block belongs to exactly one file, and repairs the table.

```
/SYSTEM/BIN        the terminal
/SYSTEM/LIB        the libraries of VC, for the compiler on the V16
/PROGRAMS          your own programs, and folders for EDITORS, GAMES, UTILITIES, DEMOS and CLASSIC
/PROGRAMS/SOURCE   source of programs written in V16 Studio
/DOCUMENTS /DRAWINGS /MUSIC /DATA /TEMP
```

High scores and the notes of the calendar are files in `/DATA`. The history of the terminal is
`/SYSTEM/CONFIG/HISTORY.TXT`.

| File | Words |
|---|---|
| `.TXT` | Characters, 10 at the end of a line |
| `.PIC` | Picture of Paint |
| `.TAB` | `0x5441`, then for each filled cell: row × 12 + column, length, characters |
| `.REC` | `0x5245`, number of cards, then cards of 5 × 24 characters. Card 0 holds the names of the fields |
| `.ARC` | Archive of Pack: `0x4152`, 1, then for each file the length of its name, the name, its length, the sum of its words, and parts of up to 2,048 words. A part begins with its length, plus `0x8000` if it is not packed. A length of 0 ends the archive |
| `.SNG` | `0x534E`, tempo, wave, number of notes, then pitch × 256 + length in sixteenths. Pitch 0 is C3, 63 a rest |

## 5. Programs

A `.APP` file has a header of 16 words and then the memory image for `0x4000`.

| Word | Meaning |
|---|---|
| 0 | `0x5631` |
| 1 | Version of the format, 1 |
| 2 | Words in the file after the header |
| 3 | How many of them are code |
| 4 | Words of memory, the zeros after the image included |
| 5 | Bit 0: writes into the window of the terminal. Bit 1: is told before it is closed. Bit 2: uses the extra memory |
| 6 | Sum of all words after the header |
| 7 | 0 |
| 8–15 | Title, two characters in each word |

**Loading** is done by the kernel: it checks the first word, the sizes and the sum, clears the memory, opens the
program window, copies word after word from `DISK_DATA`, closes the window behind the code, makes an empty
stack and jumps to `0x4000`. A damaged file is refused with a message.

**States of a process.** There are eight at most. Each is 16 words at `0x3000`: free, running, suspended,
waiting for its child, or not loaded yet.

**Suspending.** When the desktop asks for another program, the front panel interrupts the processor
through vector 14. The kernel pushes the registers and the device registers of the program, writes its
memory and stack to the swap area of the disk and reads the other one back. The pictures stay in video
memory, where each process has its own surface. The window of a suspended program shows its last picture
and the word *Suspended*.

An area has 88 blocks: 80 for memory from `0x4000` (20,480 words), 2 for the stack, and 6 for the old picture and
text memory (`0xF000`–`0xF7FF`, `0xFC00`–`0xFFFF`) of a program that draws there. A program bigger than 20,480 words
keeps the rest of its memory, from `0xE000`, in those 6 blocks instead (1,504 of their 1,536 words). Its old picture
memory is then not kept while it is suspended, so such a program must draw with the graphics controller (mode 3),
whose surfaces are kept anyway. V16 Racing is such a program. `tests/test_memory.py` checks both ways.

**Only one program runs.** There is no time sharing. Suspended programs do nothing: a game does not go on,
music stops, and the alarm of the Clock rings only while the Clock is running. This was chosen on purpose. Saving a program takes 80 to 250 ms, so switching many times a second would leave
no time for the programs.

**Closing.** A program with bit 1 in its header gets key 28 and can ask whether to save. Closing the window once more ends it without asking. A program that divides by zero, uses a wrong address or overflows its stack is
ended by the kernel, and the others are not affected. The kernel notes the exception and the address; the
terminal and the desktop show them.

## 6. Services

`INT 15`, with the number in `R0` and values in `R1` to `R3`. The result comes back in `R0`; all other registers
stay as they are. `0xFFFF` means that it was not possible, unless the table says something else.

| R0 | Name | Values | Result |
|---|---|---|---|
| 0 | EXIT | R1 result | Does not return. `RET` from the program does the same |
| 1 | PUTC | R1 character | 10 new line, 13 start of the line, 8 erases one |
| 2 | PUTS | R1 address of a text, 0 at its end | |
| 3 | PUTN | R1 number | Printed in decimal, without sign |
| 4 | CLS | | Clears the screen |
| 5 | INK | R1 colour + 16 × colour behind | |
| 6 | GOTO | R1 column 0–41, R2 line | |
| 7 | KEY | | The next key, 0 if there is none |
| 8 | WAITKEY | | The next key. Waits for it: the processor repeats a short loop in the kernel. If the desktop asks for another program meanwhile, this one is suspended here and does not go on until it has the display again |
| 9 | WHERE | | Line × 256 + column |
| 10 | FRAME | | Waits for the next picture, 60 in a second. Returns its number. Like WAITKEY, a place where the program may be suspended |
| 11 | OPEN | R1 path, R2 0 read or 1 write a new file | Number of the open file |
| 12 | READ | R1 file, R2 address, R3 words | Words read, 0 at the end |
| 13 | WRITE | R1 file, R2 address, R3 words | Words written, fewer if the disk is full |
| 14 | CLOSE | R1 file | |
| 15 | STAT | R1 path, R2 address for 32 words or 0 | Number of the entry |
| 16 | ENTRY | R1 number, R2 address for 32 words | Type, 0 if there is none |
| 17 | DELETE | R1 path of a file or empty folder | 0 |
| 18 | MKDIR | R1 path | Number of the entry |
| 19 | RENAME | R1 path, R2 new path | 0. Also moves to another folder |
| 20 | CHDIR | R1 path | 0 |
| 21 | FOLDER | | Number of the current folder |
| 22 | PATH | R1 number of an entry, R2 address | Writes the whole path there |
| 23 | RUN | R1 path, R2 argument or 0 | Result of a terminal program, else its process number. `0xFFFE` if it cannot start. A document is opened with its program |
| 24 | ARG | R1 address for up to 40 words, so 39 characters | Length of the argument |
| 25 | KILL | R1 process, not the own one | 0 |
| 26 | FREE | | Free blocks |
| 27 | PROCS | | Address of the table of processes |
| 28 | TERMINAL | | Keeps what scrolls off the screen |
| 29 | NOTES | | Address of the note about the last crash |
| 30 | PROTECT | R1 path, R2 1 or 0 | 0 |

`INT 0` to `INT 7` are the services of the maintenance monitor, so programs written for it run unchanged:
they are in `/PROGRAMS/CLASSIC`.

A program draws by itself: it writes to GRAPHICS and BLITTER directly. The kernel saves and restores their
registers when programs change. An interrupt handler of a program must not call services.

### Example: print a file

```asm
;! title: Show
;! about: Prints the file that is named after the command
;! flags: console

start:  LOADI R1, name
        LOADI R0, 24            ; ARG: copy the argument
        INT   15
        LOADI R1, name
        LOADI R2, 0             ; to read
        LOADI R0, 11            ; OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    missing
        MOV   R4, R0            ; R4: the open file

next:   MOV   R1, R4
        LOADI R2, buffer
        LOADI R3, 64
        LOADI R0, 12            ; READ
        INT   15
        CMP   R0, 0
        JZ    done
        MOV   R5, R0
        LOADI R6, buffer
print:  LOAD  R1, [R6]
        LOADI R0, 1             ; PUTC
        INT   15
        ADD   R6, R6, 2
        DEC   R5
        JNZ   print
        JMP   next

done:   MOV   R1, R4
        LOADI R0, 14            ; CLOSE
        INT   15
        LOADI R1, 0
        LOADI R0, 0             ; EXIT with result 0
        INT   15

missing: LOADI R1, sorry
        LOADI R0, 2             ; PUTS
        INT   15
        LOADI R1, 1
        LOADI R0, 0
        INT   15

        .data                   ; a program cannot write into its code
sorry:  .string "There is no such file\n"
name:   .space 40
buffer: .space 64
```

### Example: draw a rectangle and wait for a click

```asm
;! title: Click

        LOADI R1, 100
        STORE R1, [0xF8A0]      ; X
        STORE R1, [0xF8A2]      ; Y
        LOADI R1, 40
        STORE R1, [0xF8A4]      ; W
        STORE R1, [0xF8A6]      ; H
        LOADI R1, 14
        STORE R1, [0xF8A8]      ; COLOUR: yellow
        LOADI R1, 1
        STORE R1, [0xF8AE]      ; COMMAND: fill. 1,600 dots, 400 cycles
wait:   LOADI R0, 10            ; FRAME: wait for the next picture
        INT   15
        LOAD  R1, [0xF888]      ; MOUSE_EVENT
        AND   R1, R1, 0xFF
        CMP   R1, 1             ; pressed
        JNZ   wait
        RET
```

Both examples are executed by `tests/test_docs.py`.

## 7. Terminal

`/SYSTEM/BIN/TERMINAL.APP`, in assembly. The current line can be changed anywhere, also in front of the cursor. Up and Down bring
back commands, which are kept in a file across restarts. Tab completes commands, programs, folders and
files, and lists the choices if there are several. Ctrl+R searches the history, Ctrl+C drops the line or stops
a long listing, Page Up shows what has scrolled away.

```
HELP  DIR LS  CD  LIST TYPE  EDIT  SAVE  COPY  MOVE REN  DEL  MKDIR  LOAD  RUN  GAMES  PS  KILL
HISTORY  MEM  CPU  FREE  SYSINFO  DUMP  DATE  ECHO  CLS  VER  ALIAS  SET  EXIT  !!  !number
```

`ALIAS G=RUN SNAKE` makes a command `G`; what follows it is added. `SET WORK=/DOCUMENTS` makes a variable, and
`$WORK` is replaced by its text in every later command. Both are lines of `/SYSTEM/CONFIG/TERMINAL.TXT`.

`HELP command` says more about one. A name that is no command is looked for as a program, here and in the folders
of programs. At most 39 characters may follow the name of a program.

## 8. The desktop and the processor

| On the desktop | What reaches the V16 |
|---|---|
| Open a program or document | Request 1 with the number of its directory entry |
| Bring a window to the front | Request 2 with the number of the process |
| Close a window | Request 3. A second one ends the program at once |
| Show only tools of the laptop | Request 4: the running program is suspended |
| Keys, clicks, wheel in the front window | Codes and dots for KEYBOARD and MOUSE |
| Move, resize, dock, full screen | Nothing. The picture is shown bigger or somewhere else |

The list of windows is read from the table of processes at `0x3000`. The taskbar can therefore not show a program
that does not exist.

**Display modes.** A window makes dots a whole number of pixels big. F11 fills the screen with the desktop. Alt+Enter fills it
with one program, Esc goes back. `ui/geometry.test.ts` checks the place of the mouse for all of them.

**CPU Lab shows the same machine.** *CPU Lab* in the taskbar, or the chip in the title bar of a window, stops the
clock and shows the instruction that was about to execute, in the source of the program it belongs to. *Debug* in
Studio and *CPU Lab* in the Arcade stop a program at its first instruction. Every signal, register and gate is that of the running
application. Returning to the desktop continues with the next instruction. Nothing is reset and there is no second
processor.

**Step Back and replay** include the devices: the old value of every changed word of memory, video memory and
disk is recorded, up to 8,192 instructions back. *Back 5 s* goes to an earlier checkpoint and gives the same input at
the same instructions again. A snapshot is a copy of everything: registers, memory, video memory, devices, the disk and the recorded
input. Up to twelve are kept in the memory of the simulator, for this page only: closing or reloading the page, or stopping the
simulator, deletes them. Step Back cannot go behind the moment a snapshot was restored, or behind a program written to the disk by Studio.

## 9. Programs

| Group | Programs |
|---|---|
| Editors | Notes, Paint, Sheet (12 × 32 cells with formulas), Cards (a small database), Music |
| Utilities | Files, Calculator, Clock, Calendar, Units, Hex, Disk, Tasks, Device Tests, Benchmark, Pack (archives), Link (messages and files to a second computer), Assembler, Compiler |
| Laboratory | Algorithm Lab (six ways to sort, shortest path, Game of Life), Physics Lab |
| Games | V16 Racing, Snake, Pong, Breakout, Blocks, Invaders, Muncher, Rocks, Lunar Lander, Frog, Maze, Minesweeper, Four in a Row, 2048, Chess |
| Classic | Bounce, Lights, Music, Primes and Snake of the first V16 computer, unchanged |

Every game is its own machine code with its own rules and stores its best score in a file. P pauses and Esc leaves.

Benchmark measures seven small programs with `CYCLES_LOW` and `CYCLES_HIGH`. These are cycles of the V16. They are the
same on every laptop. How fast the laptop simulates them is another number, which the System Monitor shows separately.

**Chess** knows all rules: castling, en passant, promotion, stalemate, repetition, fifty moves and too few pieces. It
searches the moves ahead with alpha-beta and follows captures to their end: one move deep on Easy, two on Normal, up to 12
seconds of thinking on Hard. It looks at about 170 to 200 positions a second. T switches to two players at one board: both
sides move by hand, U takes back one move, the end names the winner and no points are given.

**Assembler and Compiler** translate on the V16 itself. [VC.md](VC.md) says how, and where they differ from the laptop's.

**Pack** makes `.ARC` files in the terminal: `PACK folder name.ARC`, `PACK LIST name.ARC`, `PACK OUT name.ARC folder`.

**Link** sends messages and files over the serial line. *Settings → Switch on computer 2* opens a second V16 in its own
window, with its own processor, memory and disk (`storage/disk2.img`). Open Link on both. A file takes about a second for
each 1,000 words and arrives in `/DOCUMENTS`, under a new name if there is one like it.

| Packet | |
|---|---|
| Form | `7E`, kind, number, length (0 to 128), the bytes, and two sums of all that after `7E` |
| `H` `C` | Hello after a start; a message |
| `F` `D` `E` | A file begins: its words and its name; 64 words of it; its end with the sum of all words |
| `A` `N` | Answer: arrived; refused, with the reason |

Every packet waits for the answer to the one before it. Without an answer it is sent again after a second, eight times.
A file that does not arrive whole is deleted.

## 10. Limits

* 2.4 MHz in real time, about 490,000 instructions a second.
* Starting a program takes 54 ms (Calculator) to 280 ms (Snake with its first picture). Switching takes 80 to
  250 ms, depending on how much memory both use.
* 21,984 words for each program (20,480 before December 2026), eight programs, 192 files and folders, 1,056 blocks (528 KB) for contents.
* No memory protection between a program and the data of the kernel. A program with a mistake can damage it.
  Reset helps. A processor with two privilege levels would be a change of the ISA.
* Whole numbers only. Programs that need fractions scale them.
* The picture the laptop shows is taken 60 times a second. A program that erases and draws in the middle of a
  picture can be seen doing it, as on a real display. Most games use two pages.
* Each tab of the browser has its own machine, but there is one kept disk for each computer. It belongs to the tab that
  was switched on last. What the tab before had written is saved first. That tab can go on, but nothing more from it
  is saved, and it says so and offers to restart with the kept disk. The second computer has a disk of its own.
* A browser stops a window that is covered or minimised, and then that computer stands still. Two connected computers
  must both be in view. After two seconds without time the other one sees an empty line.
* Going back in time on one of two connected computers does not change the other. What it sent in its
  old future has arrived there, and a message it sends next may be taken for that one and be missing.
* The compiler and assembler on the V16 cannot translate the biggest programs, themselves included.
* The insides of the devices are C++ and not gates. The address decoder and the interrupt unit are gates.
* Everything needs the laptop. It simulates the processor and is not a separate computer.

## 11. Decisions and conflicts with the specification

| Wish | What was done, and why |
|---|---|
| No unnecessary change of the ISA | No instruction was added or changed. New are five register blocks, vector 14 for the panel, and a bigger disk. All earlier programs run and all earlier tests pass |
| Several applications at once | Suspended and resumed, and shown as suspended. Section 5 says why |
| Applications in machine code | Yes. Most are written in VC and translated before. The kernel and the terminal are written in assembly by hand |
| Desktop drawn by the V16 | No. 256 × 192 dots in 16 colours cannot show a modern desktop. The window frames belong to the laptop, the contents to the V16 |
| The laptop must not decide anything | It chooses the size and place of windows and which request it sends. The kernel may refuse |
| Persistent storage | The V16 writes to its disk and the laptop saves the disk as a file |

**Essential, finished:** self-test, kernel, files, loader, terminal, suspending, desktop, full screen, mouse, keyboard, sound, core
applications, replay and Step Back, inspection in CPU Lab.

**High value, finished:** 15 games, one of them a 3D-style racing game, with a library, Studio for own programs, snapshots, device tests, hex viewer, disk check,
benchmarks, process list, algorithm and physics laboratory.

**Optional, finished:** two computers connected by a serial line, chess, an archive program, variables and aliases in the
terminal, an assembler and a compiler that run on the V16.

**Not built:** memory protection between a program and the kernel. It needs two privilege levels, and so a change of the ISA.

## 12. Which tests prove it

| Claim | Test |
|---|---|
| Every program executes V16 instructions and draws its picture | `test_games.py`, `test_programs.py`: instructions with PC in `4000`–`DFFF`, and changes of video memory, for each one |
| The kernel agrees with the gate-level hardware | `test_system.py::test_system_runs_on_the_gate_level_hardware` |
| Suspending at any instruction changes nothing | `test_suspending_at_any_instruction_changes_nothing`: a calculation interrupted at random points equals the undisturbed one |
| The file system is correct | Random work compared with a second implementation in Python; a full disk; a program killed while writing |
| Step Back goes through a change of programs | `test_step_back_through_a_process_switch` |
| The same input gives the same computer | `test_the_same_input_gives_the_same_computer`, and a replay of each game |
| Changing the workspace changes nothing | `test_looking_from_the_other_workspace_changes_nothing` |
| The laptop has no way around | `test_the_laptop_has_no_way_to_write_into_the_running_machine`, `test_the_interface_knows_nothing_about_games_and_applications` |
| Games can be won and lost by their rules | Scripted players in `test_games.py`, which only press keys |
| The assembler on the V16 is right | `test_asm.py`: word for word the same files as the laptop's assembler, for all forms, random programs and the classic programs |
| The compiler on the V16 is right | `test_cc.py`: programs behave as those of the laptop's compiler, and random expressions as Python says |
| Chess knows the rules | `test_chess.py`: the number of positions after 1 to 4 moves equals the published numbers for six positions |
| Nothing is lost on the serial line | `test_line.py`: files arrive unchanged although bytes are damaged and lost; two windows on the server; going back in time |
| Results are right | Sheet, Calculator, Units, Cards and the six sorts against Python |
