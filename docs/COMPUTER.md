# The V16 computer

V16 is one processor with two workspaces. **CPU Lab** shows how the processor works.
**V16 Computer** shows what it is for: a monitor, a keyboard, storage, sound and programs.
Both look at the same machine. There is no second processor and no second copy of the state.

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
   vector 13 by a device. The interrupt unit is built from gates and sits between the exception
   logic and the sequencer, both of which are unchanged. Interrupts are off until a program
   enables one, so every earlier program behaves exactly as before.
3. **A program window.** Code must lie in `.text`, which only the host's loader can fill. Two
   registers, `CODE_BASE` and `CODE_END`, mark one more range as code. A loader written in V16
   assembly opens the window, copies a program from storage, and closes the window again. Inside
   it memory is executable and protected from stores, exactly like `.text`. After reset it is empty.

## 4. Address map

| Range | Use |
|---|---|
| `0x0000`–`0x001F` | Vector table. 13 is the device interrupt |
| `0x0020`–`0x00FF` | Low data. `0x0020` is 1 when the monitor is running |
| `0x0100`–`0x1FFF` | Monitor program |
| `0x2000`–`0x3FFF` | Monitor data |
| `0x4000`–`0x5FFF` | Application, loaded from storage (up to 4096 words) |
| `0x6000`–`0xEBBF` | Free for applications |
| `0xEC00`–`0xEFFF` | Stack |
| `0xF000`–`0xF7FF` | Picture memory, 32 × 32 words |
| `0xF800`–`0xF87F` | Device registers, eight blocks of eight registers |
| `0xF880`–`0xFBFF` | Nothing. Reads give 0, writes are lost |
| `0xFC00`–`0xFFFF` | Text memory, 32 columns × 16 rows |

Address bits select the device:

```
A15 A14 A13 A12 = 1111           a device, not main memory
A11 = 0                          PICTURE
A11 = 1, A10 = 1                 TEXT
A11 = 1, A10 = 0, A9..A7 = 000   register block A6 A5 A4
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

The keyboard remembers up to 16 presses. Further presses are lost until a program reads some.
A press can be seen in `KEY_DATA`; a release can be seen in `KEY_HELD`.

### VIDEO `0xF810`

| Address | Name | | Meaning |
|---|---|---|---|
| `F810` | `VIDEO_MODE` | RW | 0 picture, 1 text, 2 picture with text columns 24–31 beside it |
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

### SOUND `0xF830`

| Address | Name | | Meaning |
|---|---|---|---|
| `F830` | `TONE` | RW | Frequency in hertz for the next note; 0 is silence |
| `F832` | `LENGTH` | RW | Writing starts a note lasting this many milliseconds. 0 stops the sound |
| `F834` | `PLAYING` | R | 1 until the note is over |

### DISK `0xF840`

256 blocks of 256 words. The processor moves every word itself; there is no direct memory access.

| Address | Name | | Meaning |
|---|---|---|---|
| `F840` | `DISK_BLOCK` | RW | Writing goes to the first word of that block |
| `F842` | `DISK_WORD` | RW | Word inside the block, 0–255 |
| `F844` | `DISK_DATA` | RW | Reads or writes the current word, then moves to the next one |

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
* `HALT` stops the processor for good. Interrupts do not wake it.

### SYSTEM `0xF870`

| Address | Name | | Meaning |
|---|---|---|---|
| `F870` | `MACHINE` | R | `0x5616` |
| `F872` | `DEVICES` | R | Devices present, one bit for each block 0–7 |
| `F874` | `CODE_BASE` | RW | Program window: first address |
| `F876` | `CODE_END` | RW | Program window: address after the last. Empty if not above `CODE_BASE` |

## 6. Time, and why everything can be replayed

Devices know one kind of time: the number of processor cycles since reset, taken when the current
instruction began. There is no other clock. The same program with the same key presses therefore
does the same thing every time, at any speed.

Key presses are the only input from outside (with the time of day, once, at power on). The machine
keeps a list of them with the instruction number at which each arrived. Because of this:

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

## 8. Storage and files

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

## 9. Boot and the monitor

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

* One program at a time, at one fixed address. There is no relocation and no memory protection
  between a program and the monitor's data.
* A program that loops forever or executes `HALT` stops the computer until it is reset.
* Device access takes 2 cycles whatever the device. A real disk is far slower.
* The shape of the characters belongs to the presentation, as in a display chip with its own
  character generator. The processor only writes character codes.
