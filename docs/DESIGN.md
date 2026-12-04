# V16 visual design direction

## The idea

**One board, one camera.** V16 is a physical circuit board on a dark instrument bench.
There are no pop-up cards about the hardware: you move the camera closer and the hardware
itself is there. Zoom into the ALU and its package opens onto the blocks inside; zoom again
and there are 16 full adders; again, and there are five gates with live wires.

## What changes from phase 1

| Problem | Change |
|---|---|
| Pale panels of equal weight surround the board | A dark bench. The board takes most of the screen and panels recede |
| Chips are identical black rectangles | Each part has its own form: wide memory package, register bank with visible rows, notched ALU, multiplexers as trapezoids |
| All wires look alike | Copper traces with pads, in separate families for data, address and control |
| The ALU is a label | A circuit that opens down to gates |
| Control signals do not exist | A control unit with named outputs running to what they steer |
| The clock is invisible | Stepping by clock cycle, with registers changing only on the edge |

## Colour

Colour carries meaning and nothing else. Anything bright on the board is a signal.

| Token | Value | Meaning |
|---|---|---|
| Bench | `#15191a` | Application ground |
| Panel / raised | `#1d2223` / `#272d2e` | Instruments around the board |
| Rule | `#373f40` | Dividers |
| Text / quiet text | `#e6e8e2` / `#9aa5a3` | |
| Soldermask | `#0e342a` | The board |
| Copper, idle | `#2c6653` | A trace with nothing on it |
| **Data** | `#ffc862` | Values on data paths, and logic 1 |
| **Address** | `#7cc7ee` | Values on address paths |
| **Control** | `#c9a0f5` | Control signals that are on |
| **Clock edge** | `#ffffff` | Registers that have just latched |
| **Fault** | `#ff6252` | Injected fault, mismatch, exception, error |
| **Verified** | `#6fd39a` | Hardware and engine agree, expected result met |

Logic 0 is dim rather than a second colour. Colour is never the only cue: values are written
next to the wire, and faults and edges also change outline.

## Type and spacing

B612, designed for aircraft instrument displays, for interface text. B612 Mono for code,
values and silkscreen. Sizes 11, 12, 13, 15 and 20 px. Spacing in steps of 4 px. Corners of
2 to 4 px: instruments, not bubbles.

## States of a component

| State | Look |
|---|---|
| Idle | Package at rest, quiet label |
| Active | Its outputs are used in this cycle: values at full brightness |
| Latched | White outline that fades once, on the clock edge only |
| Selected | Bright corner brackets, details in the inspector |
| Faulted | Red outline and a marker at the faulty wire |

## Motion

Motion exists only to show a hardware event or to move the camera.

| Event | Motion |
|---|---|
| Values settle during a cycle | Values travel from source to destination |
| Clock edge | Registers with write enabled change together, then fade |
| Carry | Each gate changes at the gate delay calculated by the simulator |
| Camera | About half a second, eased, always from where you were |

Waiting cycles are counted, not animated one by one. With "reduce motion" turned on in
Windows, states change without travel.

## Navigation

Two workspaces, always at the top: **CPU Lab** (green) and **V16 Computer** (blue). They show the
same machine, so the row of execution controls below them never moves. In CPU Lab a breadcrumb
shows depth (Board / ALU / Adder / Stage 5). Click goes in and Escape comes out.

V16 Computer is a desktop with its own look, so that nobody confuses the two: neutral surfaces, one accent
colour, light or dark, the typeface of the laptop, a drawn wallpaper. The green of the board is not used here.
What the V16 draws is inside the windows, with whole pixels and its own palette. What the laptop draws is
around them. Lamps light only when the engine counted an access. A window that says *Suspended* is.

## Honesty labels

Each view names its source: Gate simulation, Register transfer, CPU engine, Timing model or
Illustration. The interface only draws values sent by the C++ model. It never computes logic.

## Order of work

There is no calendar. Each item starts when what it depends on is tested.

| Item | Depends on |
|---|---|
| Netlists and gate-level ALU | |
| Hardware model, control equations, lockstep | Netlists |
| CPU workspace: board, camera, control unit, ALU zoom | Lockstep |
| Display, keypad, Snake, Computer workspace | Nothing new in hardware model beyond the device bus |
| Fault injection | Lockstep |
| Logic analyser, replay, VCD | Lockstep, devices |
| Logic lab: adder comparison, builder, install in CPU | Netlists, fault injection's separate machine |
| Optional: drive the control unit, gate-level multiplier, Verilog export | All above |
