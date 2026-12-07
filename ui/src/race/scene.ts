// The words of the SCENE device, as docs/RACING.md describes them. Nothing is decided here: the V16 worked all of it out.
// This file only gives the words names and puts pictures between two states the V16 published.
import type { Frame } from "../api";

export const CYCLES = 2400;                       // of the V16 in a millisecond
export const STEP = 80000;                        // between two states, when the V16 keeps its pace of 30 a second
export const NONE = 0x7fff;
export const M = 1 / 16, SPEED = 30 / 4096;       // a word of length in metres, a word of speed in metres in a second
const TURN = Math.PI / 32768;

export const SCREEN = { menu: 0, keys: 1, working: 2, race: 3, result: 4 };
export const MODE = { circuit: 0, trial: 1, rush: 2 };
export const SAY = { go: 1, lap: 2, last: 3, check: 4, best: 5, done: 6, late: 7, reset: 8, sector: 9 };
export const FLAG = { braking: 1, spinning: 2, locked: 4, grass: 8, kerb: 16, wrong: 32, out: 64, finished: 128 };

const words = (s: string) => new Uint16Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);
const signed = (v: number) => (v & 0x8000 ? v - 0x10000 : v);
const letters = (w: Uint16Array, at: number, n: number) => { let s = ""; for (let i = at; i < at + n && w[i]; i++) s += String.fromCharCode(w[i]); return s; };

// ---------------------------------------------------------------- the table: what stays the same during a race

export interface Point { x: number; y: number; z: number; turn: number; half: number; left: number; right: number; zone: number; path: number; pace: number }
export interface Table { id: string; title: string; theme: number; length: number; checks: [number, number]; points: Point[]; cars: string[]; specs: Uint16Array[]; line: boolean }

export function readTable(text: string): Table | null {
  const w = words(text), n = w[1];
  if (w[0] !== 0x5452 || !n || n > 400) return null;
  const points = Array.from({ length: n }, (_, i): Point => {
    const p = 32 + i * 8, l = w[3408 + i];
    return { x: signed(w[p]) * M, y: signed(w[p + 1]) * M, z: signed(w[p + 2]) * M, turn: w[p + 3] * TURN, half: w[p + 4] * M, left: w[p + 5] * M, right: w[p + 6] * M, zone: w[p + 7],
      path: signed(l & 0xff00) / 256 * M, pace: (l & 255) * 128 * SPEED };
  });
  return { id: text, title: letters(w, 8, 17), theme: w[4], length: w[5], checks: [w[2], w[3]], points,
    cars: [0, 1, 2, 3].map((i) => letters(w, 3232 + i * 16, 16)), specs: [0, 1, 2, 3].map((i) => w.slice(3296 + i * 28, 3324 + i * 28)), line: points.some((p) => p.path) };
}

// ---------------------------------------------------------------- the state

export interface Car {
  x: number; y: number; z: number; turn: number;  // metres and radians
  u: number; v: number; r: number;                // speed forward and to the left, how fast it turns
  steer: number; rpm: number; gear: number; flags: number; gas: number; brake: number; hurt: number;       // the last three from 0 to 1
  push: number; side: number; slip: number; lap: number; place: number; at: number; off: number; type: number; hand: boolean; fin: number; part: number;
  pitch?: number;                                 // of the road under it, nose up; added here, not by the V16
}
export interface Time { steps: number; part: number }
export interface State {
  time: number;                                   // cycle of the V16 at which it was shown
  screen: number; steps: number; row: number; mode: number; track: number; model: number; laps: number; level: number; weather: number; hour: number;
  count: number; camera: number; back: boolean;
  paused: boolean; assists: boolean; manual: boolean; stick: boolean; line: boolean; going: boolean;
  ready: number; points: number; since: Time; last: Time; best: Time; record: Time & { car: number };
  left: number; say: number; said: number; split: number; award: number; waiting: number;
  ghost: { x: number; y: number; turn: number } | null; over: number; order: number[]; keys: number[]; voices: number[]; cars: Car[];
}

export function readState(text: string, time: number): State | null {
  const w = words(text);
  if (w[0] !== 1) return null;
  const at = (i: number): Time => ({ steps: w[i], part: w[i + 1] });
  return {
    time, screen: w[1], steps: w[2], row: w[3], mode: w[4], track: w[5], model: w[6], laps: w[7], level: w[8], weather: w[9], hour: w[10],
    count: w[11], camera: w[12] & 3, back: (w[12] & 8) > 0,
    paused: (w[14] & 1) > 0, assists: (w[14] & 2) > 0, manual: (w[14] & 4) > 0, stick: (w[14] & 8) > 0, line: (w[14] & 16) > 0, going: (w[14] & 32) > 0,
    ready: w[15], points: w[16], since: at(17), last: at(19), best: at(21), record: { ...at(23), car: w[25] },
    left: w[26], say: w[27], said: w[28], split: signed(w[29]), award: w[30], waiting: w[31],
    ghost: w[32] === NONE ? null : { x: signed(w[32]) * M, y: signed(w[33]) * M, turn: w[34] * TURN },
    over: w[35], order: Array.from(w.subarray(36, 42)), keys: Array.from(w.subarray(42, 52)), voices: Array.from(w.subarray(52, 64), (v, i) => (i === 10 ? signed(v) : v)),
    cars: Array.from({ length: Math.min(6, w[13]) }, (_, i): Car => {
      const c = w.subarray(72 + i * 24, 96 + i * 24), s = (k: number) => signed(c[k]);
      return { x: (s(0) + (c[1] & 255) / 256) * M, y: (s(2) + (c[1] >> 8) / 256) * M, z: s(3) * M, turn: c[4] * TURN, u: s(5) * SPEED, v: s(6) * SPEED, r: s(7) * TURN * 30,
        steer: s(8) / 1024, rpm: c[9], gear: c[10] & 255, flags: c[10] >> 8, gas: c[11] / 256, brake: c[12] / 256, hurt: Math.min(1, c[13] / 256),
        push: s(14) / 72.8, side: s(15) / 72.8, slip: s(16) / 1024, lap: c[17], place: c[18], at: c[19], off: s(20) * M, type: c[21] & 3, hand: c[21] >> 8 > 0, fin: c[22], part: c[23] };
    }),
  };
}

/** The road under a place, as the 3D road is drawn: its height goes straight from point to point, and it is level
 *  across. The road is cut at each point square to its direction there (as the drawn road is), so on a bend no place
 *  falls between two pieces, and the height has no flat spots or steps. `at` is the point the V16 placed the car at, so
 *  only the pieces of road beside it are looked at. */
export function heightAt(points: Point[], at: number, x: number, y: number) {
  const n = points.length;
  if (!n) return 0;
  const P = (k: number) => points[((k % n) + n) % n];
  const along = (k: number) => {                          // how far past point k, in its own direction
    const a = P(k - 1), b = P(k + 1), dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, p = P(k);
    return ((x - p.x) * dx + (y - p.y) * dy) / l;
  };
  let best = Infinity, z = P(at).z;
  for (let k = at - 2; k <= at + 1; k++) {
    const d0 = along(k), d1 = -along(k + 1), out = Math.max(0, -d0) + Math.max(0, -d1);
    if (out < best) { best = out; const f = Math.max(0, Math.min(1, d0 / (d0 + d1 || 1))); z = P(k).z + (P(k + 1).z - P(k).z) * f; }
    if (!out) break;
  }
  return z;
}

/** Height and nose-up angle of a car standing on that road: the mean of where its front and its rear wheels are. The V16
 *  gives the height in sixteenths of a metre, so on a hill its number climbs in steps; the road itself does not. */
export function stand(points: Point[], c: Car, reach = 1.3) {
  const cs = Math.cos(c.turn) * reach, sn = Math.sin(c.turn) * reach;
  const front = heightAt(points, c.at, c.x + cs, c.y + sn), rear = heightAt(points, c.at, c.x - cs, c.y - sn);
  return { z: (front + rear) / 2, pitch: Math.atan2(front - rear, 2 * reach) };
}

/** Of the times between pictures in one second, how many took clearly longer than one refresh of the screen (whatever
 *  its rate: the refresh is the usual short time, the tenth shortest of each hundred). */
export function missedPictures(gaps: number[]) {
  if (gaps.length < 10) return 0;
  const sorted = [...gaps].sort((a, b) => a - b), refresh = sorted[Math.floor(sorted.length / 10)];
  return gaps.filter((g) => g > refresh * 1.5).length;
}

export const seconds = (t: Time) => (t.steps + t.part / 256) / 30;
export const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;

// ---------------------------------------------------------------- pictures between two states

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const around = (a: number, b: number, t: number) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };

/** Keeps the last few states. The picture is drawn for a moment a little more than one step ago, between two of them.
 *  How much more depends on how evenly states arrive here: when the picture of a race catches up with the newest state
 *  (it would have to hold the car), it goes 2 ms further back, at most every quarter second; after a second without
 *  that, 1 ms closer again. So a laptop that delivers states evenly shows them sooner, and an uneven one does not make
 *  the cars stutter. */
export class History {
  states: State[] = [];
  table: Table | null = null;
  /** For the Rates line and the tests: pictures drawn, pictures that had no newer state to move towards (the car holds),
   *  restarts of the clock, and how far ahead of the picture each new state arrived, in milliseconds. */
  readonly timing = { pictures: 0, held: 0, restarts: 0, leads: [] as number[] };
  private clock = 0; private arrived = 0; private cycles = 0; private drawn = 0; private text = ""; private shown = -1;
  private ahead: [number, number][] = [];          // [ms, cycles of the V16 then less ms x CYCLES], the last two seconds
  delay = 1.35 * STEP; private calm = 0; private grown = 0;                 // how far behind the newest moment the picture is, in cycles

  take(f: Frame) {
    const s = f.scene;
    if (!s) return;
    const now = performance.now();
    if (f.state.cycles !== this.cycles) {
      this.arrived = now; this.cycles = f.state.cycles;
      const a = this.ahead; a.push([now, f.state.cycles - now * CYCLES]);
      while (a.length > 1 && a[0][0] < now - 2000) a.shift();
    }
    if (s.table && s.table !== this.text) { const t = readTable(s.table); if (t) { this.table = t; this.text = s.table; } }
    const last = this.states.at(-1);
    if (s.time === this.shown) return;
    if (last && s.time < this.shown) this.states = [];            // the V16 was set back
    this.shown = s.time;
    const next = readState(s.state, s.time);
    if (next && last && last.screen === SCREEN.race && next.screen === SCREEN.race) {
      // A step of the race is always a thirtieth of a second of the race, but the V16 shows it when its work is done,
      // which is sooner or later by some thousands of cycles. The car must move by the time of the race, or it seems to
      // hurry and to hesitate: so a state is put a whole number of steps after the one before. A state shown later than
      // that moves the times on by an eighth of the difference (the slowest steps set them, so states are rarely
      // late, and no picture changes its pace by more than a few %); when the V16 is two steps off, it starts again.
      const n = next.steps - last.steps, even = last.time + n * STEP;
      if (n >= 1 && n <= 4 && Math.abs(s.time - even) < 2 * STEP) next.time = s.time > even ? even + (s.time - even) / 8 : even;
    }
    if (next) {
      this.states.push(next); if (this.states.length > 40) this.states.shift();   // 1.3 s: room to catch up smoothly
      if (this.drawn) { const l = this.timing.leads; l.push((next.time - this.clock) / CYCLES); if (l.length > 600) l.splice(0, l.length - 600); }
    }
  }

  get newest() { return this.states.at(-1) ?? null; }

  /** The state to draw now, for the picture that is shown at `now` (the time requestAnimationFrame gives, which is the
   *  same for every picture of one refresh of the screen, not the moment this code happens to run). Positions and dials
   *  are between two published states, everything else is from the later one. When the next state is late, the car
   *  goes on as it went for at most three quarters of a step (a few millimetres from its path) instead of standing
   *  still and then jumping. */
  sample(now: number): State | null {
    const all = this.states, last = all.at(-1);
    if (!last) return null;
    // Where the V16 is now. Each answer runs it for the time since the question before, so its cycles keep pace with
    // the moment a question was sent; an answer only arrives later by the trip, which changes from one to the next. So
    // the answer of the last two seconds that came back soonest tells best how far the V16 is ahead of this clock.
    let ahead = -Infinity;
    for (const [, c] of this.ahead) if (c > ahead) ahead = c;
    const want = (this.ahead.length ? Math.min(ahead + now * CYCLES, this.cycles + Math.min(60, now - this.arrived) * CYCLES) : this.cycles) - this.delay;
    const passed = Math.min(100, now - this.drawn) * CYCLES;
    this.clock += passed;
    this.drawn = now;
    // Gently: a picture runs at most a few % fast or slow. Further off (the V16 fell behind and caught up, or ran ahead)
    // the picture runs up to 30 % fast or slow until it is back (50 % when more than 0.2 s off), so the car never
    // stands and then jumps, and never goes back. Only a whole second off (a hidden window, a pause) does it start
    // again from where the V16 is.
    const gap = want - this.clock, most = (Math.abs(gap) > 6 * STEP ? 0.5 : 0.3) * passed;
    if (Math.abs(gap) > 30 * STEP) { this.clock = want; this.timing.restarts++; }
    else if (Math.abs(gap) > 2 * STEP) this.clock += Math.max(-most, Math.min(most, gap * 0.1));
    else this.clock += gap * 0.02;
    this.timing.pictures++;
    let late = false;
    if (this.clock >= last.time || all.length < 2) {
      if (all.length < 2 || last.screen !== SCREEN.race || last.paused) return this.placed(last);
      this.timing.held++;
      if (now - this.grown > 250) { this.delay = Math.min(2 * STEP, this.delay + 3 * CYCLES); this.grown = now; }
      this.calm = now; late = true;
      this.clock = Math.min(this.clock, last.time + 0.75 * STEP);   // the picture waits where the car holds, and catches up after
    } else if (now - this.calm > 1000) { this.delay = Math.max(1.05 * STEP, this.delay - CYCLES); this.calm = now; }
    let i = all.length - 2;
    while (i > 0 && all[i].time > this.clock) i--;
    const a = all[i], b = all[i + 1];
    if (a.screen !== b.screen || a.cars.length !== b.cars.length) return this.placed(b);
    if (late && a.paused) return this.placed(b);
    const t = Math.max(0, Math.min(late ? 1.75 : 1, (this.clock - a.time) / (b.time - a.time)));
    return this.placed(this.between(a, b, t));
  }

  /** Every car on the drawn road, with its own pitch; the camera follows the same height. */
  private placed(s: State): State {
    const t = this.table;
    if (!t || !t.points.length) return s;
    return { ...s, cars: s.cars.map((c) => { const g = stand(t.points, c); return { ...c, z: g.z, pitch: g.pitch }; }) };
  }

  private between(a: State, b: State, t: number): State {
    const steps = Math.max(1, b.steps - a.steps);
    return { ...b, cars: b.cars.map((c, k) => {
      const o = a.cars[k];
      // Further than it could have driven in the steps between: it was put back on the road. (A fixed 12 m took the
      // states either side of a stall of the server for that, and the car jumped.)
      if (Math.hypot(c.x - o.x, c.y - o.y) > steps * (Math.max(Math.abs(o.u), Math.abs(c.u)) + 10) / 30 + 6) return c;
      return { ...c, x: mix(o.x, c.x, t), y: mix(o.y, c.y, t), z: mix(o.z, c.z, t), turn: around(o.turn, c.turn, t), u: mix(o.u, c.u, t), v: mix(o.v, c.v, t), r: mix(o.r, c.r, t),
        steer: mix(o.steer, c.steer, t), rpm: mix(o.rpm, c.rpm, t), push: mix(o.push, c.push, t), side: mix(o.side, c.side, t), slip: mix(o.slip, c.slip, t) };
    }), ghost: a.ghost && b.ghost ? { x: mix(a.ghost.x, b.ghost.x, t), y: mix(a.ghost.y, b.ghost.y, t), turn: around(a.ghost.turn, b.ghost.turn, t) } : b.ghost };
  }
}
