// node --test ui/race.test.ts          (tests/test_desktop.py runs it with the others)
// The picture of a race must move as evenly as the race does, even when the states arrive unevenly: a car that runs at
// a steady speed must not seem to hurry, hesitate, stand or bounce. These are the conditions a busy laptop makes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CYCLES, History, M, SPEED, STEP, missedPictures, stand, type Point } from "./src/race/scene.ts";

let wall = 0;                                              // the clock of the page, in ms
Object.defineProperty(performance, "now", { value: () => wall, configurable: true });

/** One car on the race screen, `x` metres along, `u` m/s, then the words as the server sends them. */
function words(steps: number, x: number, u: number, z = 0, at = 0) {
  const w = new Uint16Array(72 + 24);
  w[0] = 1; w[1] = 3; w[2] = steps; w[13] = 1; w[14] = 32;
  const c = 72, units = x / M, whole = Math.floor(units);
  w[c] = whole & 0xffff; w[c + 1] = Math.min(255, Math.floor((units - whole) * 256));
  w[c + 3] = Math.round(z / M) & 0xffff; w[c + 5] = Math.round(u / SPEED); w[c + 19] = at;
  return Buffer.from(w.buffer).toString("base64");
}

/** The race as the V16 runs it: a step each 80,000 cycles, shown when its work is done (`work` cycles later), the car
 *  going `speed(k)` m/s in step k. The page asks every 1/60 s and the answer takes `trip` ms. Pictures every `refresh`
 *  ms. Returns the distance the car moved on the screen from each picture to the next, after a settling second. */
function race(work: (k: number) => number, trip: (n: number) => number, speed = (_k: number) => 30, seconds = 8, refresh = 1000 / 60) {
  const h = new History(), shown: [number, number, number][] = [];   // [cycle shown, steps, x]
  let x = 0;
  for (let k = 1; k <= seconds * 30 + 30; k++) { x += speed(k) / 30; shown.push([k * STEP + work(k), k, x]); }
  // As useMachine's live loop: one question at a time, the next 1/60 s after the one before or when the answer is
  // back if that is later; each runs the V16 for the time since the question before, so it is at `ask` x CYCLES.
  const answers: [number, number][] = [];                  // [ms it arrives, cycles of the machine then]
  for (let n = 0, ask = 0; ask < seconds * 1000; n++) { const back = ask + trip(n); answers.push([back, ask * CYCLES]); ask = Math.max(ask + 1000 / 60, back); }
  const moved: number[] = [];
  let next = 0, before: number | null = null, settled = 0;
  for (let t = 0; t < seconds * 1000; t += refresh) {
    while (next < answers.length && answers[next][0] <= t) {
      const [at, cycles] = answers[next++];
      wall = at;
      const last = [...shown].reverse().find((s) => s[0] <= cycles);
      if (last) h.take({ scene: { state: words(last[1], last[2], speed(last[1])), time: last[0], shown: last[1] }, state: { cycles } } as never);
    }
    wall = t;
    if (t < 3000) settled = h.timing.held;              // the first seconds are the countdown, where the wait finds its length
    const s = h.sample(t);
    if (!s) continue;
    if (before !== null && t > 1000) moved.push(s.cars[0].x - before);
    before = s.cars[0].x;
  }
  return { moved, h, held: h.timing.held - settled };
}

/** How far each picture is from the even pace that `speed` gives (0.03 is 3 %). */
const uneven = (moved: number[], each: number) => moved.map((d) => Math.abs(d / each - 1));
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

test("a steady car moves the same distance in every picture, though the V16 shows its steps unevenly", () => {
  seed = 7;
  const { moved, held } = race(() => 60000 + random() * 20000, () => 9 + random() * 14);
  const off = uneven(moved, 30 / 60);
  assert.ok(moved.every((d) => d > 0), "the car never stands still");
  assert.ok(held <= 5, `after the countdown the picture ran past the newest state ${held} times in 5 s`);
  assert.ok(Math.max(...off) < 0.06, `worst picture ${(Math.max(...off) * 100).toFixed(1)} % from the even pace`);
});

test("a step that comes late does not make the car stand and then jump", () => {
  seed = 11;
  // every half second one answer of the page takes 45 ms (another request held the server), and one step in 40 of the
  // V16 is late by 12,000 cycles (a pile-up)
  const { moved, h } = race((k) => 66000 + random() * 12000 + (k % 40 === 0 ? 12000 : 0), (n) => (n % 30 === 0 ? 45 : 10 + random() * 8));
  const off = uneven(moved, 30 / 60);
  assert.ok(moved.every((d) => d > 0), "the car never stands still");
  assert.ok(Math.max(...off) < 0.35, `worst picture ${(Math.max(...off) * 100).toFixed(1)} % from the even pace`);
  assert.ok(off.filter((e) => e > 0.1).length < moved.length / 50, "nearly every picture is within 10 %");
  assert.ok(h.timing.restarts === 0);
});

test("a car that speeds up steadily is shown speeding up steadily", () => {
  seed = 5;
  const speed = (k: number) => 10 + k * 0.1;              // 3 m/s every second
  const { moved } = race(() => 60000 + random() * 20000, () => 9 + random() * 14, speed);
  for (let i = 2; i < moved.length; i++) assert.ok(Math.abs(moved[i] - 2 * moved[i - 1] + moved[i - 2]) < 0.02, `picture ${i}: ${moved.slice(i - 2, i + 1).map((d) => d.toFixed(3))}`);
});

test("on a hill the car climbs smoothly, not in sixteenths of a metre", () => {
  const points: Point[] = Array.from({ length: 40 }, (_, i) => ({ x: i * 8, y: 0, z: Math.max(0, i - 10) * 0.5, turn: 0, half: 6, left: 7, right: 7, zone: 0, path: 0, pace: 0 }));
  let last: number[] = [];
  for (let x = 100; x < 200; x += 0.25) {
    const at = Math.round(x / 8), g = stand(points, { x, y: 0.4, turn: 0, at } as never);
    last.push(g.z);
    const road = (x - 80) / 16;                             // the road climbs 1 m in 16 from x = 80
    assert.ok(Math.abs(g.z - Math.max(0, road)) < 0.02 + (x < 82 ? 0.05 : 0), `at ${x} m: ${g.z} against ${road}`);
    assert.ok(Math.abs(g.pitch - Math.atan(1 / 16)) < 1e-6 || x < 82);
  }
  const bumps = last.slice(2).filter((z, i) => Math.abs(z - 2 * last[i + 1] + last[i]) > 1e-6);
  assert.ok(bumps.length <= 4, `${bumps.length} kinks`);   // only where the hill starts
});

test("pictures that miss a refresh of the screen are counted, at any refresh rate", () => {
  for (const refresh of [1000 / 60, 1000 / 120, 1000 / 144]) {
    const gaps = Array.from({ length: Math.round(1000 / refresh) }, (_, i) => (i % 12 === 5 ? refresh * 2 : refresh + (i % 3) * 0.2));
    assert.equal(missedPictures(gaps), gaps.filter((g) => g > refresh * 1.5).length);
    assert.ok(missedPictures(gaps) >= 3);
    assert.equal(missedPictures(gaps.map((g) => Math.min(g, refresh + 0.4))), 0);
  }
});

test("on a hill that bends, the car climbs without flat spots between two pieces of road", () => {
  // a circle of 60 points, 8 m apart, climbing 0.4 m from each point to the next
  const n = 60, R = n * 8 / (2 * Math.PI);
  const points: Point[] = Array.from({ length: n }, (_, i) => ({ x: R * Math.cos(i * 2 * Math.PI / n), y: R * Math.sin(i * 2 * Math.PI / n), z: i * 0.4, turn: 0, half: 6, left: 7, right: 7, zone: 0, path: 0, pace: 0 }));
  for (const off of [-5, 0, 5]) {                          // 5 m to either side of the centre line
    const zs: number[] = [];
    for (let a = 0.5; a < 2.5; a += 0.004) {               // radians around the circle: about 0.1 m a picture
      const x = (R + off) * Math.cos(a), y = (R + off) * Math.sin(a), at = Math.round(a * n / (2 * Math.PI));
      zs.push(stand(points, { x, y, turn: a + Math.PI / 2, at } as never, 0).z);
    }
    const climb = zs.slice(1).map((z, i) => z - zs[i]);
    const even = climb.reduce((p, c) => p + c) / climb.length;
    assert.ok(climb.every((c) => Math.abs(c / even - 1) < 0.1), `${off} m from the centre: climbs ${Math.min(...climb).toFixed(4)} to ${Math.max(...climb).toFixed(4)} a picture`);
  }
});

test("after the server stood still for a quarter of a second, the car catches up without a jump", () => {
  seed = 13;
  // every two seconds one answer takes 250 ms (Windows gave the server no time): the V16 then runs those 250 ms at once
  const { moved, h } = race(() => 60000 + random() * 20000, (n) => (n % 120 === 60 ? 250 : 9 + random() * 14));
  const each = 30 / 60, most = Math.max(...moved) / each;
  assert.ok(moved.every((d) => d >= 0), "the car never goes back");
  assert.ok(most < 1.45, `the longest move of one picture is ${(most * 100).toFixed(0)} % of the even pace`);
  assert.ok(h.timing.restarts === 0, `the picture started again ${h.timing.restarts} times`);
});

test("after the server stood still for 0.6 s, the car catches up without a jump and never goes back", () => {
  seed = 17;
  const { moved, h } = race(() => 60000 + random() * 20000, (n) => (n % 150 === 75 ? 600 : 9 + random() * 14));
  const each = 30 / 60, most = Math.max(...moved) / each;
  assert.ok(moved.every((d) => d >= 0), "the car never goes back");
  assert.ok(most < 1.6, `the longest move of one picture is ${(most * 100).toFixed(0)} % of the even pace`);
  assert.ok(h.timing.restarts === 0, `the picture started again ${h.timing.restarts} times`);
});

test("the picture never shows the car further than three quarters of a step beyond the newest state", () => {
  seed = 19;
  // uneven steps, slow answers now and then, and two stalls: every picture is checked against what had arrived
  const h = new History(), speed = 30;
  const shown: [number, number, number][] = [];
  for (let k = 1, x = 0; k <= 8 * 30 + 30; k++) { x += speed / 30; shown.push([k * STEP + 60000 + random() * 20000, k, x]); }
  const answers: [number, number][] = [];
  for (let n = 0, ask = 0; ask < 8000; n++) { const back = ask + (n % 100 === 50 ? 350 : n % 37 === 0 ? 45 : 9 + random() * 14); answers.push([back, ask * CYCLES]); ask = Math.max(ask + 1000 / 60, back); }
  let next = 0, newest = -Infinity, worst = -Infinity, before: number | null = null, back = 0;
  for (let t = 0; t < 8000; t += 1000 / 60) {
    while (next < answers.length && answers[next][0] <= t) {
      const [at, cycles] = answers[next++];
      wall = at;
      const last = [...shown].reverse().find((s) => s[0] <= cycles);
      if (last) { h.take({ scene: { state: words(last[1], last[2], speed), time: last[0], shown: last[1] }, state: { cycles } } as never); newest = Math.max(newest, last[2]); }
    }
    wall = t;
    const s = h.sample(t);
    if (!s || t < 1000) continue;
    worst = Math.max(worst, s.cars[0].x - newest);
    if (before !== null && s.cars[0].x < before - 1e-6) back++;
    before = s.cars[0].x;
  }
  assert.ok(worst <= 0.75 * speed / 30 + 1e-3, `the car was drawn ${worst.toFixed(3)} m beyond the newest state`);
  assert.ok(back === 0, `the car went back ${back} times`);
});
