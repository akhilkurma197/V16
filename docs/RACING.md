# V16 Racing

A 3D-style racing game for the V16 computer. The game itself is `apps/os/racing.vc`, compiled into
`/PROGRAMS/GAMES/RACING.APP`. Everything that decides the race is V16 machine code. The laptop draws and plays what
the program publishes through the SCENE device (docs/COMPUTER.md, `0xF8D0`), and nothing else.

The V16 does **not** render 3D graphics. A 16-bit processor at 2.4 MHz cannot draw a 3D picture 60 times a second,
and this game does not pretend that it does. The V16 works out where every car is, 30 times a second. The laptop's
graphics card turns those numbers into a picture.

## 1. Who does what

| On the V16 (machine code, `racing.vc`) | On the laptop (`ui/src/race`) |
|---|---|
| Engine, gears, clutch, RPM, torque curve | Drawing the track, cars, sky, rain, lights and shadows with WebGL (three.js) |
| Tyre forces, grip, slip, understeer and oversteer, drifting, handbrake | Placing the picture between two V16 states (interpolation) |
| Brakes, assists (traction control and ABS) | Cameras: chase, far, bonnet, cockpit, and the views of the menu and the finish |
| Air drag, downforce, rolling resistance, hills, grass, kerbs, rain | Smoke, skid marks and spray, sized from the slip and flags the V16 published |
| Barriers, car-to-car contact, damage | Head-up display, menus, controls page, results, drawn from the published words |
| Laps, checkpoints, sectors, timing, positions, results, points | Sound synthesis (WebAudio) from the 12 voice words the V16 published |
| Countdown, false start lights, rush timer | Mapping a controller onto the keys the V16 bound, and the mouse |
| The other five drivers: line, braking, overtaking, recovery | Quality settings, full screen, the frame rate counter |
| Fastest line and corner speeds, worked out from the track | |
| Best laps, the ghost, saved choices (`/DATA/RACING.HI`) | |
| Menus and controls page (the V16 also draws them in its own picture) | |

The laptop never writes the scene and never changes the V16's memory. It sends key presses and mouse events, exactly
as for every other program. A test checks this (section 9): every access to the SCENE device is a `LOAD` or `STORE` of
the racing program, and the car words the laptop reads are the words in the V16's memory.

The laptop may *interpolate*. It draws about 60 pictures a second from 30 states, so it shows each car somewhere
between the last two states (`History.sample` in `ui/src/race/scene.ts`). It also springs the car body, spins the
wheels and moves the camera smoothly. None of that goes back to the V16 or changes the race. How it keeps the motion
even (section 2, "Smooth pictures"):

* A picture is placed at the time `requestAnimationFrame` gives for the refresh of the screen, not at the moment the
  code runs, which varies by a few milliseconds.
* States are placed a whole number of steps apart (a step is always 1/30 s of the race), not at the cycle the V16
  showed them, which varies by up to 20,000 cycles with the work of the step.
* Where the V16 is now is taken from the answer of the last two seconds that came back soonest, so the round trip of
  each request (7 to 45 ms) does not shake the clock; the clock follows it gently, a few % at most.
* When the next state is late, the car goes on as it went for at most three quarters of a step, instead of standing
  and then jumping; how far behind the picture runs grows by 3 ms (up to 67 ms) each time that happens.
* Each car stands on the drawn road: its height and pitch come from the road under its front and rear wheels. The V16
  publishes the height in sixteenths of a metre, so on a hill that number climbs in 6 cm steps, and the car and the
  camera with it.

The track files (`apps/tracks/*.txt`) are turned into tables by `v16/track.py` when the disk is made. The tables hold
the shape of the road: points every 8 m, width, barriers and the kind of scenery. The fastest line, the corner speeds
and the braking points are worked out by the V16 when a race starts ("Finding the fastest line").

## 2. Time

One state every 80,000 cycles: 30 a second at 2.4 MHz. `next_step()` waits until two pictures of the `FRAME` counter
have passed since the step before. A step that takes longer than 80,000 cycles makes the next one start late, and
the next ones catch up only if they are shorter.

**Worst case, measured exactly.** Six cars, hard rivals, the test driver racing in the pack (`tests/racing.py`, skill
1.15), 900 steps (30 s) from the start, every track, dry and rain. The busy cycles of a step are counted from the
start of `simulate()` to the call of `next_step()`, on the engine, which has the cycle timing of the hardware. "Behind"
is how late the last step starts compared with 80,000 cycles × its number, the largest value in the run.

| Track, weather | Before: mean busy | Before: steps over 80,000 | Before: behind | Now: mean busy | p99 | max | Now: over | Now: behind |
|---|---|---|---|---|---|---|---|---|
| Harbour Ring, dry | 78,311 (97.9 %) | 393 of 900 | 10.1 ms | 75,082 (93.9 %) | 80,761 | 81,640 | 29 | 0.6 ms |
| Harbour Ring, rain | 78,763 (98.5 %) | 419 | 41.3 ms | 75,484 (94.4 %) | 81,477 | 83,340 | 52 | 1.6 ms |
| Neon City, dry | 78,538 (98.2 %) | 410 | 24.0 ms | 75,298 (94.1 %) | 80,884 | 82,332 | 39 | 0.6 ms |
| Neon City, rain | 78,952 (98.7 %) | 423 | 42.5 ms | 75,664 (94.6 %) | 81,106 | 83,915 | 30 | 1.6 ms |
| Alpine Pass, dry | 78,392 (98.0 %) | 411 | 11.4 ms | 75,139 (93.9 %) | 80,772 | 82,288 | 27 | 1.1 ms |
| Alpine Pass, rain | 78,826 (98.5 %) | 416 | 32.4 ms | 75,509 (94.4 %) | 81,116 | 82,770 | 42 | 1.0 ms |

Before, the delay grew during the run; now it stays below one picture (16.7 ms) because a long step is always followed
by a shorter one. On average 5.4–6.1 % of the time is free in this worst case. That is all that could be won without
changing the race; it is not much. An earlier version of this page said a quarter of the time was free: it counted
the calls of `frame()` in `next_step()`, which is at least one even when only a few cycles are left. That was wrong.

Where the time goes (Neon City, rain, 60 steps from step 120, inclusive cycles per step out of 80,000): the physics
`drive()` 40,000, the rivals 11,400, finding the cars on the track 7,800, publishing the scene 5,000, gears 3,500,
contact 2,000, sound 1,500 (odd steps), the order of the cars 1,300 (every fourth step). A step runs about 14,500
instructions; about 15 % of the loads and stores miss the data cache.

What was done, all without changing a single number of the race (the positions, speeds, angles, damage and laps of
all six cars are bit for bit the same in all six runs before and after, compared with a fingerprint of every step by
`tests/bench_racing.py`):

* The short assembly functions (the 8.8 fixed-point multiplication `m8`, the sines, `amount`, `smaller`, ...) are copied
  into the functions that run every step instead of being called (`fast`, VC.md). 3.4–3.5 % less on average. 1,416 more words (20,186 → 21,602).
* Steps alternate: three rivals decide on even steps, two on odd ones. Sound (`hear()`) and the order of the cars
  (`rank()`) moved from the even steps to the odd ones. Neither changes the physics; the place shown changes one step
  (33 ms) later than before. The longest steps lost 5,000 cycles, and the late steps nearly vanished.

Later, after the handling changes of section 4 had made a pile-up in Neon City in rain put the race 105.7 ms behind
(it plays out differently, because the player's car drives differently: 57 steps of contact averaging 84,000
cycles, damage +91; not the catch-up of the browser and not the scheduling), again without changing a number of the
race:

* The data that every step reads lies together. A car's first eight words are the ones read for the other cars (place,
  point, laps done, along, off, speed, finish), two lines of the data cache instead of five; the direction words of
  `face()`, `points`, `steps`, `many`, `wet`, `assists`, `lat`, `held_back`, `ux`, `uy` and `drifting` are side by
  side. About 320 cycles. The 16-line cache holds 128 bytes and a car is 100, so most of the 860 misses of a step
  remain.
* `rank()` compares each pair of cars once: one is ahead, the other a place further back. Same places, half the work.
* The scene: what was chosen and the keys cannot change during a race. They are written in the first two pictures of
  a race (one for each page, SHOW swaps them) and then left; another program's table resets that.
* `size_of()` (the sine table), `toward()` and `round_to()` are assembly, without words in memory and without saving
  registers on the stack, and the first two are copied into the `fast` functions. Checked against the VC versions for
  all 65,536 directions, 3,180 cases of `toward()` (edges included) and 79,800 of `round_to()`: no difference. About
  1,500 cycles.
* `bow()` and `shove()` are `fast`, so the multiplications of contact are in place: for the steps of a pile-up.

Each step a car's direction is computed once already (`face()` keeps the last one; the rival's look and `drive()` use
the same), and the rivals already decide on alternate steps, three and two. The motion fingerprints and the
fingerprints of every published word except the twelve of sound are the same as before in all six runs. Sound may
differ: `hear()` waits a step when a step is already late, so it follows the timing.

| Track, weather | Mean busy, before | Now | p99 before | Now | Longest before | Now | Over 80,000 before | Now | Behind before | Now |
|---|---|---|---|---|---|---|---|---|---|---|
| Harbour Ring, dry | 77,514 | 75,056 | 82,121 | 80,412 | 83,393 | 81,207 | 172 | 16 | 1.8 ms | 0.4 ms |
| Harbour Ring, rain | 77,431 | 75,061 | 82,115 | 80,491 | 84,708 | 81,460 | 160 | 11 | 2.2 ms | 0.4 ms |
| Neon City, dry | 77,648 | 75,330 | 84,808 | 83,148 | 90,643 | 87,609 | 194 | 60 | 44.8 ms | 12.5 ms |
| Neon City, rain | 77,740 | 75,294 | 87,006 | 83,772 | 91,662 | 87,495 | 201 | 64 | 105.7 ms | 30.4 ms |
| Alpine Pass, dry | 77,105 | 74,562 | 81,688 | 79,961 | 83,393 | 81,249 | 137 | 8 | 1.4 ms | 0.2 ms |
| Alpine Pass, rain | 77,273 | 74,821 | 81,579 | 79,945 | 82,568 | 80,929 | 160 | 6 | 1.6 ms | 0.3 ms |

The busy test of `tests/test_racing.py` (Neon City, rain, 600 steps): mean 76,894 → 74,399, longest 85,421 → 81,890,
late 6,515 → 1,670 cycles. The Neon City pile-up still puts the race 30.4 ms behind once (before the handling changes:
28.8 ms in a different pile-up); the browser holds about 33 ms of states in hand.

Not done, because it would change the race: fewer rival decisions, a coarser physics step, fewer cars, shorter
look-ahead. Not possible without the ISA: the V16 has no instruction for the upper 16 bits of a product, so `m8` splits a
number into its two bytes and needs two multiplications, shifts and a correction of the sign for one 8.8 product. The rest is ordinary VC code, about 2.5 times as long as careful
assembly; writing `drive()` in assembly would win most, but it is 300 lines of physics and was not rewritten.

Lap times count steps, so late steps never change results. Input is read once a step.

The laptop (Intel Arc, Edge, ANGLE on Direct3D 11) drew 60 pictures a second at 1536 px width, with 0.3 to 1.2 million
triangles, on all three tracks, day, evening and night, dry and rain. Building a track's world takes about 1 s and
happens only when the track, the light or the weather changes. A slower graphics card gets lower quality settings
(`auto` steps down by itself) but the same race.

**Measured in the browser, separately** (headless Edge, Neon City, hard rivals, rain, in the pack, 25 s, 5 December
2026):

| What | Result |
|---|---|
| Pictures drawn | 60.0 a second, about 440,000 triangles |
| Time between pictures | median 16.7 ms, 99 % below 16.9 ms, longest 17.0 ms, none above 25 ms |
| States from the V16 | 30.02 a second; the arrival of a state varies by up to 68 ms around its time and does not drift |
| Key to state | from a key press in the browser to the first published state in which the V16 has used it: 48–99 ms, median 84 ms (twelve presses). Up to 17 ms until the next request takes the key, up to 33 ms until the next step reads it, the step itself, then the reply. The picture shows it up to one state later, because it interpolates |

The V16 itself was on time (above), but the browser at first got only 29.0 states a second: the desktop gave the
machine no cycles for the time it spent fetching the side panel every 400 ms, about 3 % of the time. Every program ran
at about 2.33 MHz instead of 2.4. The desktop now gives that time to the machine in the next frame (each frame is
still limited to 100 ms), and it runs at 2.40 MHz.

**Smooth pictures, in a visible window.** The table above is headless Edge, which does not show its pictures and so
never waits for the screen. In a real window (Edge, 1913 × 1088 at 150 % scaling, Intel Arc, Neon City, six cars,
rain, the test driver, 25–30 s), the old page at its highest quality drew 45–47 pictures a second and missed 322–359
refreshes of the screen; between the misses the car moved more than 20 % too far or too short in 30–37 % of the
pictures. That is the steady jerk seen while simply accelerating. Measured (`ui` as of this change, the same window):

| Setting | Pictures a second | Missed refreshes | Pictures off the even pace by more than 20 % |
|---|---|---|---|
| Before, high | 47.2 | 322 in 25 s | 29.7 % |
| High | 45.5 | 359 in 25 s | 36.7 % |
| Medium (1.5 pixels a dot) | 59.4 | 27 in 25 s | 15.5 % |
| Medium, one pixel a dot | 60.0 | 0 in 30 s | 0.0 % (Alpine Pass, rain) |
| Low | 60.0 | 0 in 25 s | 0.3 % |
| Automatic, after it has settled | 60.0 | 1 in 30 s | 0.4 % |

The automatic setting used to step down only below 42 pictures a second, which this laptop never reached while it
missed 13 refreshes a second. It now also steps down after three seconds with three or more missed refreshes each
(longer than 1.5 times the usual time between pictures, so at 60, 120 or 144 Hz alike): high, medium, medium with one
pixel for each dot, low. Where it got to is kept (`v16-race-auto` in the browser), so the next race starts there. The
Rates line shows the missed refreshes and the setting. `ui/race.test.ts` checks the pacing without a browser.

**Fewer missed refreshes, the same picture** (6 December 2026, the same window, Neon City, six cars, the test driver,
25 s each, the processor otherwise idle: 10–20 % in all, mostly the game). High drew 48–49 pictures a second and missed
10.6–12.5 refreshes a second; the server answered a frame request in up to 0.5 s and the race ran at 0.83–0.97 of its
speed, so the car stood still in 2–13 % of the pictures and went backwards between pictures 5–29 times. Changes:

* Windows lowers the power of a process without a window when the laptop is busy (EcoQoS), and the server then ran
  40,000 cycles in up to 0.5 s instead of 17 ms. `keep_pace()` in `v16/server.py` turns that off for the server,
  raises its priority a step and asks for 1 ms timers.
* The same picture for less work: the glow (bloom) is worked out from a quarter of the pixels (it is a wide blur), the
  smear of speed is skipped while it is zero, and a wheel's rim casts no shadow (it falls within the tyre's).
* When the V16 falls behind and catches up, the picture never jumps or goes backwards: it runs on at most 0.75 of a
  step past the newest state (where it was going), then waits, and afterwards runs at most 30 % fast (50 % when more
  than 6 steps behind) until it is back (`History.sample`; it keeps 40 states, 1.3 s). It starts again only when a
  second (30 steps) off. A car the V16 puts back on the road is drawn where it is put, not slid there. `ui/race.test.ts`
  checks servers that stand still for 250 ms and 0.6 s: no step backwards, no step more than 1.45 or 1.6 times the
  usual, no restart, never more than 0.75 step past the newest state.
* The desktop fetches the side panel every 400 ms beside the frames, and its answer was published as a picture too.
  One that came back after a newer frame took the race a moment back: the history of states was dropped and the car
  drawn 0.1–2.6 m behind where it had been, 1 to 6 times in 25 s on high. While the machine runs, that answer now
  updates only the side panel (`settle()` in `ui/src/useMachine.ts`); the frames are the only pictures. Measured with
  every state and picture logged (about 45,000 pictures, high, 25 s to 5 minutes): no picture where the car went back
  against its heading, no restart, no jump.
* The chase camera follows the car's heading at 13/s (was 7.5) and 0.3 of its slip (was 0.55), so the car stays square
  in the picture, and the push of gas and brakes moves it only slowly (a shift moved it 0.2 m in one picture).

| Setting | Pictures a second | Missed refreshes a second | Longest picture | Car off its pace > 50 % | Backwards |
|---|---|---|---|---|---|
| Before, high (two runs) | 49.1, 48.2 | 10.6, 12.5 | 58, 89 ms | 4.4 %, 19.8 % | 5, 29 |
| High (three runs) | 57.5, 54.4, 53.5 | 2.5, 5.4, 6.4 | 35, 60, 89 ms | 0.6 %, 7.0 %, 8.2 % | 0, 1, 0 |
| High with two samples for edges instead of four (three runs) | 60.0, 58.9, 57.5 | 0, 1.0, 1.8 | 17.5, 62, 110 ms | 0.3 %, 2.9 %, 2.4 % | 0, 0, 1 |
| Medium (two runs) | 59.5, 59.9 | 0.5, 0 | 33.5, 17.0 ms | 0.3 %, 0.5 % | 1, 0 |
| Low | 59.9 | 0 | 17.5 ms | 0.3 % | 0 |

High is limited by the graphics in the processor, which share its power: one run in a row after another gets worse
as the laptop warms. Drawing the shadows every other picture helped only a little (29–32 missed refreshes in 20 s
instead of 40–75) and makes each car's shadow trail it by a picture, so it is not done.

**120 pictures a second.** The page has no frame cap: it draws on every `requestAnimationFrame`, so on a 120 Hz
display it draws 120 pictures a second if a picture costs less than 8.3 ms. Measured (headless Edge, Neon City, hard
rivals, rain, 30 s, the work of each animation frame on the main thread): median 1.7 ms, 99 % below 4.8 ms, longest
6.5 ms. The graphics card's own time is not in that number; the Arc drew 440,000 triangles at 60 a second with time
to spare. These are pictures, not states: the race itself still changes 30 times a second (below).

**Why the race runs at 30 states a second and not 120.** A step of six cars takes about 76,000 of its 80,000 cycles
(section 2). 120 authoritative steps a second would need 4 × 76,000 = 304,000 cycles in each 1/30 s, about
9.1 MHz instead of 2.4 MHz. Drawing more pictures between the same states would only look smoother; it would not
make the physics react faster, so it is not done in the name of 120 Hz physics. The ways to get there all change
the published machine and need a decision first:

| Way | What it costs |
|---|---|
| A faster clock (9.6 MHz, 4 ×) | A change of the published machine: everything that counts cycles as time would run 4 × faster. The engine itself would keep up: it ran a race at 105 million cycles a second on this laptop (measured) |
| An instruction for the upper 16 bits of a product | ISA change. `m8` is 11 instructions on the positive path (13 with a negative factor); it would be about 3. Not measured how much of a step that is; it cannot be 4 × |
| Fewer cars or simpler rivals at 60 or 120 Hz | Changes the race |
| `drive()` in assembly | No change to the machine. If it were 2.5 × shorter (the ratio above), a step would take about 52,000 cycles: free time, but not even 60 Hz, which needs 40,000 |

## 3. Units

| Quantity | Unit | |
|---|---|---|
| Length | 1/16 m | positions are signed 16-bit, so a track fits in ±2 km |
| Speed | 1/256 of a length unit per step | 1 m/s is 136.5 |
| Acceleration | 1/16 of a speed unit per step | 1 m/s² is 72.8 |
| Direction | 65536 for a full turn | |
| Steering, slip | 1/1024 radian | |
| Fractions | of 256 | `m8(a, b)` is a·b/256 |

All arithmetic is 16-bit integer. Products use the hardware `MUL`, sines come from a quarter table, square roots
from a short loop. The hot functions (`m8`, `by_sin`, `by_cos`, `slip`) are `asm` bodies inside the VC source.

## 4. The physics, one step of one car (`drive()`)

1. **Speed in the car's frame.** `u` along the car, `v` to the side, from the world velocity.
2. **Gears** (`shift_gears`). The automatic box shifts up at `UP_AT` rpm with the gas pressed, and down when the
   lower gear would stay below `UP_AT − 2100`. The clutch slips at the start. The limiter cuts the drive at `RED_AT`.
   With gears by hand, Shift and Q change gear. A downshift that would turn the engine past the red line by more than
   300 rpm is refused.
3. **Grip.** The tyres' grip plus downforce (∝ speed²), times the wet factor in rain, less on kerbs, much less on
   grass, less with heavy damage. Braking moves load to the front axle, and its grip with it, but only half as much as
   the load (a tyre with more load grips less than in proportion: load sensitivity). The rear axle has a sixteenth more
   grip than its share and the front a sixteenth less (wider rear tyres).
4. **Engine and brakes.** Drive force = gear drive × torque curve(rpm) × gas, less with damage. Brake force =
   brakes × pedal, split front and rear by `BIAS`. Four-wheel drive (`PULL`) splits the drive.
5. **Friction circle.** What an axle uses for driving or braking it cannot use to the side (`circle[]`). Without
   assists, a tyre asked for more than 7/8 of its grip spins or locks and keeps only 3/4. With assists, the car's
   computer gives less gas or brake, more so when the tyre is at an angle. These are the flags `SPINNING` and `LOCKED`.
   The player's car with assists sets them only for the handbrake: a tyre the computer holds back is just below
   sliding, so it gives no smoke, no squeal and no 900 extra rpm. Before, they were set in 37–60 of 60 steps of an
   ordinary full-lock turn at 110 km/h, and the smoke, the jump of the revs and an upshift it could bring read as a
   drift the car was not doing (its body slip was 3–5°). The rivals keep the flags, and their race is unchanged.
   **Drifting with assists.** The help used to give the rear wheels only a quarter of their grip for driving once
   they slid more than about 3°, so a drift could not be held with the gas: every slide straightened by itself. Now a
   drift starts with the handbrake, or when the rear is flicked 8° out (a lift, a flick of the wheel), and lasts until
   the rear grips again (less than 3° out); while it lasts and the gas is more than half pressed, the help lets the gas
   keep the rear out, as a driver does with the throttle. Lifting or counter-steering ends it. Beyond 24° it is no
   longer a drift and the help cuts the gas again to catch the car. A corner taken with the gas does not start one: a
   full-lock turn at 110 km/h with the gas held slides 2.5–2.9° dry and 2.9–4.6° in rain, as before (it was 7–13° with
   the gas holding the rear out from 3°). Instead of a cap on the slide, the player's car has a stability help that
   brakes the way one wheel would: beyond about 10° of slide its turning is damped by an eighth each step (it does not
   swing from one side to the other), beyond 15° turning that would make the slide larger is damped by a quarter, and
   beyond 25° the tyres take the side speed (at most 256 a step), so it does not spin. Within 4 m of a barrier the side
   speed is left alone: the barrier turns the car, and the help must not steer it in. Measured on the engine with the
   car put back on the same spot each step (an endless skid pad):

   * A scripted driver, four cars × 20, 28 and 36 m/s × dry and rain × a handbrake kick or a steering kick, then 2 s
     aiming at 12° with steering and gas, then the gas lifted: 48 runs, no spin, 9 handbrake drifts held at 8° or more
     (the steering kicks do not start a drift), all straight within 1.5 s of lifting, the most 16°. In rain the Falcon,
     the Brute and the Apex hold 11–14° at 28 and 36 m/s (7–10° at 20); dry, 5–9° on average, as the drift fades over
     about 2 s; the Rallye 4 (the most grip) 3–6°.
   * The key sequences of a player (handbrake, left and gas, then opposite lock with gas, then nothing; full lock and
     gas; full lock, then the gas lifted), four cars × 20, 28 and 36 m/s × dry and rain: the most 16.7° (84.8° before),
     none beyond 45° (22 before), 69 of 72 straight within 1.5 s of letting go (61 before).
   * The test driver at full pace, 600 steps on each track, dry and rain, each car: more than 6° of body slip 8.4 % of
     the time (8.2 % before).
   All of this is for the player's car with assists only; the rivals drive as before.
6. **Side forces.** The slip angle of each axle (`slip()`) goes through a tyre curve (`tyre[]`): it grows, is best at
   about 7°, and falls. The rear tyres are wider (1/16 more grip, the front 1/16 less), and braking moves only half as
   much load to the front as it once did, so the rear keeps more grip than the front also off the gas: the cars
   understeer a little at the limit and settle when the gas is lifted in a corner (item 3, and the table below). Power
   or the handbrake at the rear breaks the rear loose, so they oversteer and can be drifted. The steering turns into a
   slide by itself a little (more with assists).

   **How far the wheels turn** depends on speed (`most_steer[]`, one value per 3.75 m/s): the angle of the path a car
   can hold with 14 m/s² on a 2.6 m wheelbase, plus 2.2° of slip. Before, it stayed at 5.9° from 35 m/s up; at 50 m/s
   that asked the tyres for about ten times their grip, so the rear let go and the car kept sliding after the key was
   released. Measured on the engine (Neon City straight, full lock for 0.8 s and then released, body slip angle at
   the end of 2.5 s; `beta` = angle between where the car points and where it goes):

   | Car, dry / rain | 20 m/s before → now | 40 m/s before → now | 50 m/s before → now |
   |---|---|---|---|
   | Falcon GT, dry | 0.5° → 0.3° | 9.2° → 1.7° | 19.4° → 1.1° |
   | Falcon GT, rain | 0.4° → 0.5° | 13.4° → 3.4° | 23.3° → 2.9° |
   | Brute V8, dry | 0.7° → 0.6° | 11.3° → 1.1° | 18.9° → 0.8° |
   | Brute V8, rain | 0.5° → 0.5° | 15.1° → 2.4° | 22.8° → 0.7° |
   | Rallye 4, dry | 0.5° → 0.3° | 3.7° → 2.0° | 15.8° → 2.4° |
   | Rallye 4, rain | 0.2° → 0.3° | 4.5° → 3.0° | 16.4° → 4.3° |
   | Apex LM, dry | 0.5° → 0.0° | 10.0° → 1.6° | 20.1° → 0.6° |
   | Apex LM, rain | 0.5° → 0.8° | 13.5° → 2.8° | 23.7° → 0.0° |

   **Lifting the gas in a corner.** Until December 2026 the grip moved with the load in full, and the rear had only
   its share. Lifting the gas or braking in a corner moved so much grip to the front that the front held more than the
   rear (487 against 476 at 40 m/s), and the car turned into a slide that went on after the key was released: a
   drift in nearly every corner. Measured on the engine (Neon City straight, full key 0.8 s, then released; mean of the
   four cars; body slip angle 1.7 s after the release, and the most during the turn):

   | | Gas held, 30 / 40 m/s | No gas, 30 / 40 m/s, dry | No gas, 30 / 40 m/s, rain |
   |---|---|---|---|
   | Before, after release | 0.5° / 1.2° | 13.9° / 14.7° | 18.8° / 19.5° |
   | Now, after release | 0.5° / 1.2° | 0.1° / 1.2° | 1.0° / 2.5° |
   | Before, most | 4.3° / 5.8° | 13.9° / 14.7° | 18.8° / 19.5° |
   | Now, most | 3.8° / 4.5° | 4.8° / 5.2° | 6.3° / 6.5° |

   The test driver on the line at full pace (900 steps on each track, dry and rain, each car): more than 6° of body
   slip 15.5 % of the time before, 7.9 % now, and what is left is the driver on the grass or against a barrier;
   tyre smoke (rear slip above 0.12) 15.7 % → 7.6 %; it covers 5 % more road in the same time. The handbrake still
   swings the rear out; with assists, opposite lock and the gas held keep it a drift of 6–20° (item 5), not a spin. Tried and not kept: a stability control that cuts the drive when the rear
   slides more than the front (no clear change; the cause was not the gas), steering along the front axle's path
   instead of 8 m ahead (less effect than the grip), the front an eighth weaker (slower, and still sliding).

   The peak slip during the turn is now 6–9° at 40–50 m/s (it was 10–24°). Below 20 m/s nothing changed. A handbrake
   drift at 25 m/s (handbrake and full lock 0.4 s, then counter-steer) is unchanged: 35–71° of slip depending on the car,
   held with gas. The grip itself, the tyre curve and the car table were not changed.
7. **Along the car.** Air drag (∝ speed²), rolling resistance, grass, and the slope of the road. Grass holds a car
   that runs onto it fast (2.6 m/s², above 10 m/s) but little one that drives off it slowly (0.7 m/s²).
8. **Turning.** The two side forces, times their arms, turn the car (`TURN_F`, `TURN_R`). Then the velocity and
   position are integrated, with a 1/256 fraction carried in `FX`/`FY`.

After all cars moved, `touch()` checks every pair that is near: each car is a box of 4.6 × 1.95 m, turned as it is.
They touch only if the boxes overlap along all four axes of both cars (the separating axis test); they are pushed
apart along the axis where they overlap least, and exchange the speed with which they meet, 1.2 times it shared by mass
(1,250, 1,480, 1,150 and 930 kg), so a light car is pushed harder than a heavy one. The directions of the two cars are
cosine and sine of 256 (`unit()`), 0.01 m at the size of a car: each product is one `m8()` copied in place (`touch` is
`fast`), not a call of `by_sin()` with three multiplications, and a car's direction is kept in its record (`UH`, `UX`,
`UY`, words that were unused) until it turns, so a car in contact with three others computes it once, not three times.

`locate()` finds each car's point on the track, its offset, checkpoint and lap. Near a barrier `barrier()` measures as
the laptop draws the road: on the curve through the points (the centre lies bend × e² / 2 to the side of the straight
line of the nearest point), with the barriers' distances between the two points, and with the corner of the car that
reaches farthest to the side (19 + 37 × sin of its angle to the road, in sixteenths of a metre). The parabola is not
quite the drawn curve where the road bends sharply and far from a point, so the margin grows with the bend and the
distance: 3 + bend/1024 + 16 × |distance ahead| + 37 × |sideways| (sixteenths of a metre, distances in 16 m). The
corner that reaches farthest is up to 2.3 m ahead of or behind the centre, and on the outside of a sharp bend the
barrier comes nearer there (`bow()`, the parabola where that corner is): that much more room, never less. Without it a
car pressed nose first at 55° into the outside of Harbour's sharpest bend put a corner 2 cm beyond. Measured
(`tests/test_collisions.py`): no corner beyond a drawn barrier on any track, bend, angle or speed tested (it was 0.14 m);
on a straight, a car pressed against the barrier stays 0.11–0.29 m from it.
When a corner touches:
* the car is put back against the barrier, and the speed into it is lost. A hit (above 2.2 m/s) gives a quarter back;
  pressing against it only stops.
* rubbing along it costs speed by friction, a quarter of the push.
* the barrier pushes at that corner, not at the centre, so it turns the car as a body with 1.3 m radius of gyration
  does (with the mass that turning adds). A hit turns it faster and adds damage; pressing turns it about the corner.
  The old way halved the turning while a car pressed against the barrier and turned it by a fixed amount that did not
  depend on where the car touched; a car could stay pinned.

The direction table `tx[]`/`ty[]` holds at most 256 (it held up to 258). `m8()` needs that: `m8(-1, -258)` was −257,
which moved a car 16 m sideways when the barrier pushed it back by one unit.

The exact measure runs only when a corner can reach a barrier: within 26 + angle/256 of it (a corner reaches 19 +
angle/282, the bend adds up to 6). Two cars are compared only closer than 80.2 (two half diagonals); `simulate()` checks
the square around that before it calls `touch()`, so far pairs cost no call.

What it costs, worst case (`tests/bench_racing.py`, six hard cars, the test driver in the pack, 900 steps of 80,000
cycles). Before: commit 2a64c01 (all of program memory used). Now: with the extra memory (SYSTEM.md section 2) and
cheaper contact.

| Track, weather | Mean busy, before | Now | p99 before | Now | Longest before | Now | Over 80,000 before | Now | Behind before | Now |
|---|---|---|---|---|---|---|---|---|---|---|
| Harbour Ring, dry | 77,027 | 76,366 | 81,630 | 81,369 | 83,518 | 82,223 | 130 | 93 | 1.1 ms | 0.9 ms |
| Harbour Ring, rain | 77,258 | 76,878 | 82,166 | 81,719 | 84,954 | 82,976 | 153 | 123 | 2.0 ms | 1.1 ms |
| Neon City, dry | 77,079 | 76,509 | 86,071 | 81,571 | 89,891 | 83,799 | 136 | 100 | 59.5 ms | 3.8 ms |
| Neon City, rain | 76,728 | 76,818 | 81,582 | 85,556 | 82,104 | 92,258 | 106 | 140 | 0.8 ms | 56.0 ms |
| Alpine Pass, dry | 76,643 | 76,188 | 81,658 | 81,433 | 82,674 | 83,033 | 102 | 81 | 0.8 ms | 1.2 ms |
| Alpine Pass, rain | 76,907 | 76,812 | 81,668 | 83,039 | 82,460 | 84,742 | 115 | 131 | 1.1 ms | 5.5 ms |

Contact now costs about 3,500 cycles less in a step where a pack touches, and every step about 300–700 less. In Neon
City dry the pile-up that put the race 59.5 ms behind now stays within 3.8 ms. But the cars' contact is computed a
little differently (sine and cosine of 256 instead of 65,536), so the races are not the same races as before: in
Neon City in rain the pack now piles up against a barrier in one bend for about a second (steps 619–646), and the
race falls up to 56 ms behind, once, before it catches up. That is the limit of this processor at this rate: an
ordinary step uses 96 % of its time, so a second of steps 5 % longer adds up. What would move it needs approval
(RACING_ASSESSMENT.md: cache, `MULH`, clock). Sound, like the V16's own map, waits a step when a step is already late;
neither moves a car (the motion fingerprints are the same with and without it).

Tried and not kept: `barrier` as `fast` (647 words for about 1 % in a pile-up), the car's direction from `unit()` in
`barrier` (it made ordinary steps longer: `face()` there was usually already done by `drive()`), `shift_gears` as `fast`
again (no gain), and the places (`rank`) waiting for a step that is not late (it moved the work to other steps and made
the first 20 s later). Later: `barrier` as `fast` again (it no longer fits in program memory), and one function for both
products of a rotation in `drive()` and `rival()` (165 cycles, not worth a second copy of the sine code).

About 1,300 cycles more a step, for barriers measured where they are drawn and cars as turned boxes. Two things keep
that from making the race late: the V16's own map (`draw_race()`, about 2,000 cycles, seen only when the laptop
cannot draw in 3D) is skipped in a step that has already used its 80,000 cycles, which changes nothing in the race
(every car's motion is bit for bit the same with and without it); and sound (`hear()`) is no longer `fast`, which
freed the program memory for the rest. In Harbour Ring in rain the race is once 18.6 ms behind, a little more than one
picture, for a moment; the browser holds about 33 ms of states in hand (section 2), so that is not seen. Damage costs power and
grip. R puts the car back on the road.

## 5. The cars

Each car is 28 words in the table `specs` of `racing.vc`. They follow from measures a person can check:

| | Falcon GT | Brute V8 | Rallye 4 | Apex LM |
|---|---|---|---|---|
| Mass | 1,250 kg | 1,480 kg | 1,150 kg | 930 kg |
| Power | 380 kW | 470 kW | 310 kW | 350 kW |
| Peak torque | 560 Nm | 760 Nm | 520 Nm | 430 Nm |
| Red line | 8,200 | 7,000 | 7,800 | 9,000 |
| Drive | rear | rear | four wheels, 45 % front | rear |
| Grip | 1.32 g | 1.25 g | 1.30 g | 1.24 g |
| Downforce at 320 km/h | 0.40 g | 0.25 g | 0.30 g | 0.85 g |
| Brakes | 1.45 g | 1.35 g | 1.45 g | 1.50 g |
| Grip in rain | 74 % | 70 % | 84 % | 76 % |
| Top speed (top gear at red line) | 312 km/h | 325 km/h | 282 km/h | 308 km/h |

The formulas are in `tests/racing.py` (`spec_words`) and the test `test_the_table_of_the_cars_follows_from_their_measures`
compares them with the table in the program. For example: grip word = grip × 9.81 × 72.8, and the drive of a gear =
torque × ratio × 0.92 / (0.33 m × mass) in acceleration units, where the ratio follows from the speed at the red line.

Measured on the V16 (time trial, assists on, a test driver steering): 0–100 km/h Rallye 4 3.1 s, Apex LM 4.7 s,
Falcon GT 4.7 s, Brute V8 5.4 s. 100–0 km/h about 33–36 m in the dry.

## 6. The race

* **Modes.** Circuit race (six cars, you start last), time trial (alone, with a ghost of your best lap), and checkpoint
  rush (time is added at each checkpoint; slower traffic on the road).
* **Laps and checkpoints.** Every track has two checkpoints at a third and two thirds of its length. A checkpoint or
  the line counts only when the one before it was passed, so short cuts and driving backwards do not count. Times are
  kept to 1/256 of a step, from where the car crossed the line inside the step.
* **Positions** from laps and distance, every four steps. Finished cars by their finishing time.
* **Points.** 10, 8, 6, 4, 2, 1 for the places, times (level + 1). In a rush: seconds left + 5, times (level + 1).
* **Before the start** the V16 works out the fastest line: 4.1 to 4.9 s of V16 time, measured, once for each track until another is chosen. Keys pressed meanwhile are dropped.
* **Saved** in `/DATA/RACING.HI` (48 words): word 0 the version (2), words 2–13 the best lap of each track (steps,
  1/256, car, spare), word 14 the points, words 16–27 the choices of the menu, words 28–37 the key bindings.

## 7. The other drivers (`rival()`)

Each rival decides 15 times a second, on the V16:

* **Line and pace.** Before the race the V16 smooths the centre line into a fastest line (`smooth()`), then works out
  how fast each point can be taken with the chosen car's grip and downforce, and from where it must brake (`find_pace()`).
  A rival aims at a point of the line ahead, further at higher speed, and wants the pace a little further ahead.
  This is how it brakes for bends.
* **Skill.** Easy, normal and hard take 226, 240 and 252 of 256 of the pace, each car a little less than the one
  before it. The pace is worked out for the player's car; a rival in a car with less grip (`grip_at()`: tyres,
  downforce, rain) takes less of it, half the difference in grip, because the speed of a bend grows with the root of
  grip. Before, a hard rival in a Brute V8 (least grip) took bends at the pace of the player's car and spun.
* **Traffic.** A car beside it is not turned into. A slower car ahead is passed on the side with more room. If
  there is no room, it slows down behind it. How far ahead it looks grows with the speed at which it closes in: about
  30 m behind a car as fast as itself, up to 80 m for a car that is much slower or stands still. (Looking further cost
  more processor time than the step has.)
* **Trouble.** It counter-steers into slides and lifts when the rear slides. It lets go of the brake while the car
  slides sideways faster than 3 m/s, and turns the wheels against a slide up to 0.7 of full lock in a step (it was
  0.43): before, hard rivals braked into the long bends of Harbour Ring with the rear stepping out and spun alone, three
  of five in 40 s. Now one of five, and none on the other tracks (`tests/test_racing.py`, hard against easy). If it
  stands still for 3 s (a crash, facing the wrong way), it puts itself back on the road.

## 8. The SCENE interface

The program writes 256 *state* words after each step, then `SCENE_SHOW`. The *table* is written when it changes
(new track or car), between `SCENE_MARK = 0` and `SCENE_MARK = mine`. The laptop takes the table only when the mark is
not 0, so it never reads half a table.

State words:

| Word | Meaning |
|---|---|
| 0 | 1: the layout of this table |
| 1 | Screen: 0 menu, 1 controls, 2 working, 3 race, 4 result |
| 2 | Steps since the start |
| 3 | Chosen row of the menu |
| 4–10 | Mode, track, car, laps, level, weather (0 dry, 1 rain), light (0 day, 1 evening, 2 night) |
| 11 | Countdown, in steps |
| 12 | Camera (bits 0–1), looking back (bit 3) |
| 13 | Number of cars |
| 14 | Bit 0 paused, 1 assists, 2 gears by hand, 3 mouse or stick steers, 4 racing line shown, 5 the race is on |
| 15 | Progress of "Finding the fastest line" |
| 16 | Points |
| 17–18 | Start of the current lap (step, 1/256) |
| 19–20 | Last lap |
| 21–22 | Best lap of this race |
| 23–25 | Record of the track: steps, 1/256, car |
| 26 | Rush: steps left |
| 27–28 | What to say (1 go, 2 lap, 3 last lap, 4 checkpoint, 5 best lap, 6 finished, 7 out of time, 8 back on the road, 9 sector) and when |
| 29 | Last sector against the best sector, in steps |
| 30 | Points of this race |
| 31 | Key being bound on the controls page |
| 32–34 | Ghost: x, y, direction (x = 0x7FFF: none) |
| 35 | Step at which the race ended for you |
| 36–41 | Cars in order of their places |
| 42–51 | Keys bound: accelerate, brake, left, right, handbrake, gear up, gear down, camera, back to the road, look back |
| 52–63 | Voices: engine firings a second, engine load, tyre squeal, brakes, wind, rumble of grass or kerbs, crash, rain, the nearest other engine's firings, its loudness, its side, the beep of the lights |
| 72 + 24·i | Car i: x, fraction, y, height, direction, u, v, turning, steering, rpm, gear + flags·256, gas, brake, damage, push, side force, rear slip, lap, place, point, offset, car + handbrake·256, finish step, finish fraction |

Car flags: 1 braking, 2 wheels spinning, 4 wheels locked, 8 on grass, 16 on a kerb, 32 wrong way, 64 out of the race,
128 finished.

Table words: 256 the track file (32 words of head, then 8 for each point: x, y, height, direction, half width,
left barrier, right barrier, scenery), 3488 the names of the cars, 3552 their 28 words each, 3664 the fastest line
(offset · 256 + pace / 128 for each point).

## 9. Tests

```
python -m pytest -q tests/test_racing.py tests/test_collisions.py
```

`tests/test_collisions.py` measures against the barriers as the laptop draws them (the same Catmull-Rom curve as
`slices()` in `ui/src/race/track.ts`) and the cars as turned boxes. On all three tracks, into the sharpest bends and a
straight at 10°, 30° and 60° and 15 to 45 m/s with full gas and steering into the barrier: no corner beyond a barrier,
and from exactly where it ended the car can always drive away (forwards or backwards, one lock or the other, at least
1 m in 1.5 s); also with the car drifting into the barrier (handbrake), at the four sharpest bends of each track.
Cars crossways and at 45° on each other are pushed apart; a car pushed into the barrier by another for more than a
second ends inside neither; and in six races of 30 s (every track, dry and rain) no two cars are inside each other
for more than two steps in a row.

Handling (`tests/test_racing.py`): each car, dry and rain, at 30 and 40 m/s on a straight of Neon City, turns in for
0.8 s with the gas released and straightens: the body never slides more than 9° and ends within 4° (with the earlier
grip it slid 14–20° and stayed sideways); the handbrake still breaks the rear loose (more than 12°).

`tests/racing.py` opens the program on the V16 computer with the choices already saved, presses keys and reads the
published state. It includes a simple test driver that steers along the published line. Covered: the SCENE device
registers (engine and gate-level hardware together), the monitor clearing the scene for another program, the car table
against the formulas, acceleration, braking, rain, steering at speed, grass and barriers, car contact, damage,
automatic and manual gears, checkpoints in order, a whole race to the result and the saved file, the ghost, the rush
timeout, rivals following the line and braking, hard rivals faster than easy ones, rivals passing a car that stands on
their line, a rival recovering, identical races from identical keys, a bare engine replaying the recorded input to the
same memory and scene, Step Back over a race (memory, devices and scene), the gate-level hardware executing the race
in lockstep, the execution audit, keeping up with real time with six cars in rain (less than a picture behind in
30 s), and the busy cycles of a step in that case (mean below 77,000, none above 88,000).

The benchmark of section 2: `python tests/bench_racing.py name` (all six, about 10 minutes) prints busy cycles, late
steps, the delay and two fingerprints for each: of all published states and of the motion of the cars alone.

`ui/race.test.ts` (run by `tests/test_desktop.py`, no browser): states shown unevenly by the V16, answers that take
7 to 45 ms, a step 12,000 cycles late and an answer held up by another request do not make a steady car hurry,
hesitate, stand or jump (each picture within 6 % of the even pace, 35 % at the worst moment of the late case); a car
that speeds up is shown speeding up evenly; it climbs a hill, also a bending one, on the drawn road without steps or
flat spots; missed refreshes are counted at 60, 120 and 144 Hz.

Browser checks are done with headless Edge on the laptop's GPU (screenshots of the menu, grid, countdown, every camera,
pause, results; the frame rate line).

## 10. Limitations

* The V16 runs the race at 30 states a second, not 60. The laptop interpolates between states for 60 pictures a second.
  Input is read by the V16 once a step, so a key press can take up to 33 ms longer than in a PC game.
* Six cars. With six in a pack in rain the V16 is busy about 96 % of the time, and about one step in six takes up to
  7 % longer than its 80,000 cycles; the next ones catch up. When the whole pack is in contact for a second (Neon City
  in rain, section 4) the race falls up to 56 ms behind, once. There is no spare capacity in that worst case. More would
  not fit in a step. The program's memory has room: 20,842 of 21,984 words, and 2,000 more in the extra memory.
* The physics is a two-axle ("bicycle") model with a simplified tyre curve, no suspension, no weight transfer to the
  side, and 16-bit numbers. It is plausible, not a simulator of real cars.
* Collisions are turned boxes, solved one pair at a time; a car against a barrier touches it at one corner. Damage changes power and grip, and the laptop dents the body, but
  parts do not fall off.
* The rivals follow one fastest line and the rules above. They are good, not clever.
* The laptop draws effects (smoke, spray, rain drops, the dented body) that follow from the published numbers, but
  their exact shapes are made up by the laptop. They change nothing in the race.
* The V16's own picture (the map and numbers it draws itself) is shown when WebGL is not available. It is a map, not 3D.
