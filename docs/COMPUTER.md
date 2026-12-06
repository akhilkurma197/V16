# The V16 computer

V16 is one processor with two workspaces. **CPU Lab** shows how the processor works.
**V16 Computer** shows what it is for: a desktop with windows, a keyboard, a mouse, storage, sound and
programs. Both look at the same machine. There is no second processor and no second copy of the state.

This document is the specification of the devices. [SYSTEM.md](SYSTEM.md) describes the software that
uses them: the kernel, files, programs and the desktop. The computer can also be started with the
software of the first version, the *maintenance monitor*. Sections 8 and 9 are about that one.

## 1. Who does what

| Layer | Where | Responsibility |
|---|---|---|
| Application and operating software | `system/*.asm`, `apps/*.asm` | Every decision: movement, collisions, commands, arithmetic, text editing |
| Processor | `engine/cpu.cpp`, checked by `engine/hardware.cpp` | Executes the machine code |
| Devices | `engine/devices.hpp` | Registers of the peripherals: key queue, timer, tone, disk position |
| Presentation | `ui/` | Draws video memory as dots, plays the tone the sound registers describe, passes key presses to the keyboard registers |

The interface contains no game or command logic. If the processor stops, everything stops.

## 2. What the existing processor could already do

* Everything the applications calculate. **No new instruction was added** and no existing
  instruction changed.
* Memory-mapped input and output with ordinary `LOAD` and `STORE`.
* System services through `INT n`, and calls to a program at a fixed address with `CALL`.

## 3. What had to be added to the processor

1. **An address decoder.** Data accesses from `0xF000` upwards go to a device instead of main
   memory. They do not use the cache and take 2 cycles (one wait state). Built from gates in the
   hardware model.
2. **An interrupt request input.** Between two instructions the processor may be sent through
   vector 13 by a device, or through vector 14 by the front panel. The interrupt unit is built from gates and sits between the exception
   logic and the sequencer, both of which are unchanged. Interrupts are off until a program
   enables one, so every earlier program behaves exactly as before.
3. **A program window.** Code must lie in `.text`, which only the host's loader can fill. Two
   registers, `CODE_BASE` and `CODE_END`, mark one more range as code. A loader written in V16
   assembly opens the window, copies a program from storage, and closes the window again. Inside
   it memory is executable and protected from stores, exactly like `.text`. After reset it is empty.

## 4. Address map

With the maintenance monitor. [SYSTEM.md](SYSTEM.md) has the map of V16/OS; from `0xEC00` up they are equal.

| Range | Use |
|---|---|
| `0x0000`–`0x001F` | Vector table. 13 is the device interrupt |
| `0x0020`–`0x00FF` | Low data. `0x0020` is 1 when the monitor is running |
| `0x0100`–`0x1FFF` | Monitor program |
| `0x2000`–`0x3FFF` | Monitor data. `0x2000`–`0x2FFF` is window A of the memory mapper ([MEMORY_BANKS.md](MEMORY_BANKS.md)): frame `BANK_BASE + WINDOW` of the 4 MB of RAM, frame 16 after reset |
| `0x4000`–`0x5FFF` | Application, loaded from storage (up to 4096 words) |
| `0x6000`–`0xEBBF` | Free for applications |
| `0xEC00`–`0xEFFF` | Stack |
| `0xF000`–`0xF7FF` | Picture memory, 32 × 32 words |
| `0xF800`–`0xF8FF` | Device registers, sixteen blocks of eight registers |
| `0xF900`–`0xFBFF` | Nothing. Reads give 0, writes are lost |
| `0xFC00`–`0xFFFF` | Text memory, 32 columns × 16 rows |

Address bits select the device:

```
A15 A14 A13 A12 = 1111           a device, not main memory
A11 = 0                          PICTURE
A11 = 1, A10 = 1                 TEXT
A11 = 1, A10 = 0, A9 A8 = 00     register block A7 A6 A5 A4, 0 to 13
                                 A3 A2 A1 choose the register inside the block
```

## 5. Device registers

Every register is one 16-bit word. R = read, W = write.

### KEYBOARD `0xF800`

| Address | Name | | Meaning |
|---|---|---|---|
| `F800` | `KEY_STATUS` | R | Bit 0 is 1 while a key press is waiting |
| `F802` | `KEY_DATA` | R | Oldest waiting key press, and removes it. 0 if none. 1 up, 2 down, 3 left, 4 right, 5 action, 8 backspace, 10 enter, 27 escape, 32–126 ASCII |
| `F804` | `FRAME` | R | Picture number: +1 every 40,000 cycles, 60 times a second at 2.4 MHz |
| `F806` | `KEY_HELD` | R | Keys held down now: bit 0 up, 1 down, 2 left, 3 right, 4 action |
| `F808` | `KEY_ASK` | RW | Write the code of any key; reading gives 1 while that key is held down |

Further codes: 6 home, 7 end, 9 tab, 11 and 12 page up and down, 127 delete, and 128 + a letter for that
letter with Ctrl.

The keyboard remembers up to 16 presses. Further presses are lost until a program reads some.
A press can be seen in `KEY_DATA`; a release can be seen in `KEY_HELD`.

### VIDEO `0xF810`

| Address | Name | | Meaning |
|---|---|---|---|
| `F810` | `VIDEO_MODE` | RW | 0 picture, 1 text, 2 picture with text columns 24–31 beside it, 3 the picture of the graphics controller |
| `F812` | `CURSOR` | RW | Bit 15 shows the cursor; bits 8–0 are its cell, row × 32 + column |

Picture memory: the pixel in column x, row y is the word at `0xF000 + 64y + 2x`. Bits 3–0 are its
colour. Text memory: the cell in column x, row y is the word at `0xFC00 + 64y + 2x`. Bits 7–0 are
the character, 11–8 its colour, 15–12 the colour behind it.

Colours: 0 black, 1 navy, 2 green, 3 teal, 4 maroon, 5 purple, 6 brown, 7 light grey, 8 grey,
9 blue, 10 lime, 11 cyan, 12 red, 13 magenta, 14 yellow, 15 white.

### TIMER `0xF820`

| Address | Name | | Meaning |
|---|---|---|---|
| `F820` | `MILLIS` | R | Milliseconds since reset, 16 bits. One is 2,400 cycles |
| `F822` | `TIMER_PERIOD` | RW | Milliseconds between alarms. Writing starts a new period; 0 stops the timer |
| `F824` | `TIMER_DONE` | RW | 1 after an alarm. Any write clears it |
| `F826` | `HOURS` | R | Time of day |
| `F828` | `MINUTES` | R | |
| `F82A` | `SECONDS` | R | |
| `F82C` | `DAY` | R | Days since 1 January 2000 |

### SOUND `0xF830`

| Address | Name | | Meaning |
|---|---|---|---|
| `F830` | `TONE` | RW | Frequency in hertz for the next note; 0 is silence |
| `F832` | `LENGTH` | RW | Writing starts a note lasting this many milliseconds. 0 stops the sound |
| `F834` | `PLAYING` | R | 1 until the note is over |
| `F836` | `VOLUME` | RW | 0 to 15 |
| `F838` | `WAVE` | RW | Shape of the tone: 0 square, 1 triangle, 2 sawtooth, 3 sine |

### DISK `0xF840`

2,048 blocks of 256 words, 1 MB. The processor moves every word itself; there is no direct memory access.

| Address | Name | | Meaning |
|---|---|---|---|
| `F840` | `DISK_BLOCK` | RW | Writing goes to the first word of that block |
| `F842` | `DISK_WORD` | RW | Word inside the block, 0–255 |
| `F844` | `DISK_DATA` | RW | Reads or writes the current word, then moves to the next one, also into the next block |

### RANDOM `0xF850`

| Address | Name | | Meaning |
|---|---|---|---|
| `F850` | `RANDOM` | RW | Reading gives the next number of a 16-bit linear feedback shift register (taps `0xB400`, 16 shifts for each number). Writing sets the seed; 0 sets the seed used after reset |

### IRQ `0xF860`

| Address | Name | | Meaning |
|---|---|---|---|
| `F860` | `IRQ_ENABLE` | RW | Devices allowed to interrupt: bit 0 keyboard, 1 timer, 2 sound |
| `F862` | `IRQ_PENDING` | R | Devices asking now, enabled or not |
| `F864` | `IRQ_DONE` | RW | 1 while an interrupt is being handled. A handler writes it, with any value, before `IRET` |

* The keyboard asks while a press is waiting, the timer while `TIMER_DONE` is 1, and the sound
  device from the end of a note until another is started or stopped.
* An interrupt is taken before the next instruction when an enabled device asks and none is being
  handled. FLAGS and the address of that instruction are pushed, and the handler address is read
  from vector 13. This takes 1 cycle and three memory accesses, and counts as one step.
* The front panel is the fourth input of the interrupt unit. It has its own enable, `PANEL_LISTEN`,
  its own vector, 14, and goes first. So a program may use vector 13 for itself while the kernel still
  hears the desktop.
* `HALT` stops the processor for good. Interrupts do not wake it.

### SYSTEM `0xF870`

| Address | Name | | Meaning |
|---|---|---|---|
| `F870` | `MACHINE` | R | `0x5616` |
| `F872` | `DEVICES` | R | Devices present, one bit for each block 0–13: `0x3FFF`. The MEMORY and FRAMES blocks (14, 15) are not reported yet: the kernel's self-test expects `0x3FFF` until step 2 of [MEMORY_BANKS.md](MEMORY_BANKS.md) |
| `F874` | `CODE_BASE` | RW | Program window: first address |
| `F876` | `CODE_END` | RW | Program window: address after the last. Empty if not above `CODE_BASE` |
| `F878` | `CYCLES_LOW` | R | Clock cycles since reset, bits 15–0 |
| `F87A` | `CYCLES_HIGH` | R | Bits 31–16 |

### MOUSE `0xF880`

Positions are dots of the display, 0 to 255 and 0 to 191. The laptop says only where the pointer is and
which button moved. What a click means is decided by the program that reads it.

| Address | Name | | Meaning |
|---|---|---|---|
| `F880` | `MOUSE_STATUS` | R | Bit 0: an event is waiting. Bit 1: events were lost; reading clears it |
| `F882` | `MOUSE_X` | R | Where the pointer is now |
| `F884` | `MOUSE_Y` | R | |
| `F886` | `MOUSE_BUTTONS` | R | Held now: bit 0 left, 1 right, 2 middle |
| `F888` | `MOUSE_EVENT` | R | Oldest event, and removes it. Bits 7–0: 1 pressed, 2 released, 3 wheel up, 4 wheel down; bits 9–8: the button, 1 left, 2 right, 3 middle. 0 if none |
| `F88A` | `EVENT_X` | R | Where the pointer was at the event read last |
| `F88C` | `EVENT_Y` | R | |
| `F88E` | `MOUSE_INSIDE` | R | 1 while the pointer is on the picture |

Sixteen events wait at most. Movements are not events; they only change `MOUSE_X` and `MOUSE_Y`. The
mouse does not interrupt.

### GRAPHICS `0xF890`

Video memory is separate from main memory: 8 surfaces of 256 × 512 dots with 16 colours, four dots in a
word. The display shows 192 rows of one surface, so a surface has room for two pages and for sprites.

| Address | Name | | Meaning |
|---|---|---|---|
| `F890` | `SURFACE` | RW | The surface that is shown and drawn on, 0–7 |
| `F892` | `SHOW_ROW` | RW | First row the display shows |
| `F894` | `DRAW_ROW` | RW | Row of the surface that is y = 0 for drawing |
| `F896` | `VIDEO_DATA` | RW | The four dots at `X`, `Y`, the left one in bits 15–12. Then `X` goes to the next four, and to the next row at the edge |
| `F898` | `DOT` | RW | The colour of the one dot at `X`, `Y` |
| `F89A` | `CHAR` | W | Draws a character of 6 × 8 dots at `X`, `Y` and moves `X` on. `COLOUR`: bits 3–0 ink, 7–4 paper, bit 8 leaves what is behind |
| `F89C` | `CHAR_SIZE` | RW | Dots of a character are 1 to 4 times as big |

Row 511 of a surface holds its palette: 16 words with 5 bits each for red, green and blue.

### BLITTER `0xF8A0`

| Address | Name | | Meaning |
|---|---|---|---|
| `F8A0` | `X` | RW | Where to draw. Also used by GRAPHICS. Signed, so a shape may hang over the edge |
| `F8A2` | `Y` | RW | |
| `F8A4` | `W` | RW | Size |
| `F8A6` | `H` | RW | |
| `F8A8` | `COLOUR` | RW | |
| `F8AA` | `SOURCE_X` | RW | Where to copy from, as rows of the surface |
| `F8AC` | `SOURCE_Y` | RW | |
| `F8AE` | `COMMAND` | W | 1 fill, 2 copy, 3 copy without dots of colour 0, 4 the same shape in one colour, 5 a frame |

The `STORE` that starts a drawing keeps the bus until it is finished. Four dots take a cycle; a copy
takes twice as long because it reads and writes. Filling the display takes 12,290 cycles, 5 ms.

### PANEL `0xF8B0`

The front panel carries the wishes of the desktop to the kernel. The laptop can only ask.

| Address | Name | | Meaning |
|---|---|---|---|
| `F8B0` | `PANEL_STATUS` | R | Requests waiting, 8 at most |
| `F8B2` | `PANEL_DATA` | R | Oldest request, and removes it. Bits 15–12: 1 open a file, 2 bring a program to the front, 3 close one, 4 sleep. Bits 11–0: which |
| `F8B4` | `PANEL_LISTEN` | RW | 1 lets requests interrupt through vector 14 |
| `F8B6` | `PANEL_POST` | RW | Two digits of a self-test display |
| `F8B8` | `PANEL_ACTIVE` | RW | Lamp: the program that is running |

### LINE `0xF8C0`

A serial line to a second V16 computer. It carries bytes in both directions at the same time.

| Address | Name | | Meaning |
|---|---|---|---|
| `F8C0` | `LINE_STATUS` | R | Bit 0: a byte has arrived. Bit 1: a byte may be sent. Bit 2: there is another computer. Bit 3: a byte was lost; reading clears it |
| `F8C2` | `LINE_DATA` | RW | Reading takes the oldest byte that arrived, 0 if there is none. Writing sends bits 7–0 |
| `F8C4` | `LINE_LOOP` | RW | 1: what is sent arrives here again at once, and nothing leaves. For tests, also without a second computer |
| `F8C6` | `LINE_COUNT` | R | Bytes that have arrived and wait, 64 at most |

* A byte takes 625 cycles, so 3,840 go through in a second.
* Bit 1 is 0 while a byte is on its way, without a second computer, and while the other end has no room. A byte that is written
  then is lost and sets bit 3. So does one that arrives when 64 are waiting.
* The line does not interrupt. Programs look at `LINE_STATUS`.
* `LINE_LOOP` is saved with a suspended program. The bytes that wait are not: they belong to the computer.

The laptop is only the wire. It hands the bytes over in their order, up to 60 times a second, and can hold some that the
other end has no room for yet. It may be late but changes nothing. What protects a message from being lost is the work of the programs at both ends.

### SCENE `0xF8D0`

A description of a three-dimensional scene that the laptop draws: the V16 says where things are, the laptop's graphics
card draws them. 4,096 words of scene memory: words 0–255 are the *state* and exist twice, words 256–4095 are the *table*
and exist once.

| Address | Name | | Meaning |
|---|---|---|---|
| `F8D0` | `SCENE_KIND` | RW | What the words describe. 0 nothing: the laptop shows the picture of `VIDEO_MODE`. 1 a race (see RACING.md) |
| `F8D2` | `SCENE_AT` | RW | The word that `SCENE_DATA` reads or writes next, 0–4095 |
| `F8D4` | `SCENE_DATA` | RW | Reading and writing both go to word `SCENE_AT`, then add 1 to it (4095 is followed by 0) |
| `F8D6` | `SCENE_SHOW` | RW | Writing anything shows the state that was written and starts a new one. Reading gives how often that happened, bits 15–0 |
| `F8D8` | `SCENE_MARK` | RW | 0 while the program changes the table. The laptop takes a new table only while it is not 0 |

* The state is double-buffered. `SCENE_DATA` writes words 0–255 into a hidden page; `SCENE_SHOW` swaps the pages, so
  the laptop never sees half a state. Reading words 0–255 gives the hidden page too.
* `SCENE_SHOW` also records the cycle count, so a picture can be placed in time between two states.
* The table has no second page. A program sets `SCENE_MARK` to 0, writes it, then sets `SCENE_MARK` to 1.
* `SCENE_KIND` and `SCENE_AT` are saved with a suspended program, and the monitor sets `SCENE_KIND` to 0 for every program
  it starts. The 4,096 words belong to the computer, as the picture memory does.
* Nothing in the scene changes the V16. The laptop only reads it.

### MEMORY `0xF8E0` and FRAMES `0xF8F0`

The memory mapper: the CPU keeps 16-bit addresses, and these registers choose which 4 KB frames of the 4 MB of RAM it
sees ([MEMORY_BANKS.md](MEMORY_BANKS.md), which gives every rule). *Kernel only*: a store by an instruction
fetched from `0x2000` or above is exception 10 and changes nothing.

| Address | Name | | Meaning |
|---|---|---|---|
| `F8E0` | `MAP_AT` | RW | *Kernel only.* Which logical frame (4–14) `MAP_DATA` reads and writes |
| `F8E2` | `MAP_DATA` | RW | *Kernel only.* The physical frame (0–4,095) shown at that logical frame |
| `F8E4` | `BANK_BASE` | RW | *Kernel only.* First physical frame of the running program's banks |
| `F8E6` | `BANK_COUNT` | RW | *Kernel only.* How many banks it has |
| `F8E8` | `WINDOW` | RW | Its bank shown at `0x2000`–`0x2FFF` (window A). Checked when used: not below `BANK_COUNT` is exception 10 for a program |
| `F8EA` | `WINDOW_B` | RW | Its bank shown at `0xD000`–`0xDFFF` (window B) while bit 1 of `CONTROL` is set |
| `F8EC` | `KERNEL_FRAME` | RW | *Kernel only.* The frame window A shows while bit 0 of `CONTROL` is set; programs may not reach it then |
| `F8EE` | `CONTROL` | RW | *Kernel only.* Bit 0: kernel window. Bit 1: window B |
| `F8F0` | `FRAMES` | R | Frames installed: 1,024 (4 MB) |
| `F8F2` | `CLEAR` | W | *Kernel only.* Storing a frame number fills it with zeros, words loaded as code excepted. 514 cycles |

* After reset the map is the identity, `BANK_BASE` 16, `BANK_COUNT` 1, the rest 0: the monitor and every earlier
  program see the memory as before. A `LOAD` or `STORE` to a frame that is not installed is exception 10.
* A store takes effect from the next instruction. Step Back, snapshots and replay keep the registers with the other
  devices, and every frame by its physical address.

## 6. Time, and why everything can be replayed

Devices know one kind of time: the number of processor cycles since reset, taken when the current
instruction began. There is no other clock. The same program with the same key presses therefore
does the same thing every time, at any speed.

Input from outside is key presses, mouse events, requests of the front panel, the time and date, and the bytes and
the state of the serial line. The machine keeps a list of all of it with the instruction number at which each arrived. Because of this:

* **Step back** undoes device changes. The device registers are part of the state saved before each
  instruction; picture, text and storage writes are undone like any memory write.
* Going forward again after stepping back delivers the same keys at the same instructions. Pressing
  a different key starts a new future and drops the old one.
* The hardware model receives the same list and has its own devices, so lockstep covers device
  registers, video memory and storage.

**Back 5 s** goes further back than the 8,192 instructions that Step back can undo. While the
computer runs, the server keeps a copy of the machine for each second of its time, up to 90. Going
back takes the last copy before that moment and executes forward to it, delivering the same keys at
the same instructions. The result is the same state, not a recording of the screen.

**Two computers.** Each has its own time and list, and each can be replayed alone. While one lives its past again, it gets the
recorded bytes, the cable brings nothing new, and what it sends is not sent twice.

**Stopping at a device.** The engine can stop after the first instruction that uses a chosen device.
Nothing about the execution changes; only the run ends there.

In real time the interface asks for as many cycles as have passed on the clock on the wall: 2.4
million each second, up to 60 times a second. At any other speed the same programs run with the same
results, only slower or faster.

## 7. Independence of the hardware model

Each machine has its own set of devices. The engine chooses a device by comparing numbers; the
hardware model chooses it with the gates of the address decoder, so a wrong gate there sends the
access to the wrong device and is caught. The inside of a device is the same code in both machines,
as if both used the same chip. Lockstep therefore checks how the processor talks to the devices,
not the devices themselves. Those have their own tests (`tests/test_devices.py`), written from the
tables above.

## 8. Storage and files of the maintenance monitor

It uses the first 256 blocks of the disk. V16/OS never touches them.

The disk is divided into 16 slots of 16 blocks. Slot 0 holds the directory. Slots 1–15 hold one file
each, up to 4096 words. There is no allocation to get wrong.

Directory entry i is at word 16i of block 0:

| Word | Meaning |
|---|---|
| 0–7 | Name in capitals, one character for each word, filled with zeros |
| 8 | 0 free, 1 program, 2 text |
| 9 | Length in words |
| 10 | Words at the start that are code (programs only) |
| 11–15 | 0 |

A program is a memory image for `0x4000`: code first, then its data.

## 9. Boot and commands of the maintenance monitor

1. The host places `system/monitor.asm` at `0x0100`, as a ROM would hold it, and resets the processor.
2. The monitor sets up the screen, checks `MACHINE` and `DEVICES`, and prints what it found.
3. It reads commands from the keyboard registers, one key at a time.
4. A command that is not built in is looked up in the directory. If a program has that name, the
   monitor opens the program window, copies the file to `0x4000` word by word, closes the window,
   and executes `CALL 0x4000`.
5. The program returns to the monitor with `RET`.

Programs can use services of the monitor, for example to print or to read a line. They are listed
at the top of `system/monitor.asm`.

## 10. Limits

* The monitor runs one program at a time, at one fixed address. V16/OS can suspend programs.
* There is no relocation and no memory protection between a program and the system.
* A program that loops forever or executes `HALT` stops the computer until it is reset.
* Device access takes 2 cycles whatever the device. A real disk is far slower.
* The shape of the characters belongs to the presentation, as in a display chip with its own
  character generator. The processor only writes character codes.
