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
  private clock = 0; private arrived = 0; private cycles = 0; private drawn = 0; private text = "";
  delay = 1.35 * STEP; private calm = 0; private grown = 0;                 // how far behind the newest moment the picture is, in cycles

  take(f: Frame) {
    const s = f.scene;
    if (!s) return;
    const now = performance.now();
    if (f.state.cycles !== this.cycles) { this.arrived = now; this.cycles = f.state.cycles; }
    if (s.table && s.table !== this.text) { const t = readTable(s.table); if (t) { this.table = t; this.text = s.table; } }
    const last = this.states.at(-1);
    if (last && last.time === s.time) return;
    if (last && s.time < last.time) this.states = [];             // the V16 was set back
    const next = readState(s.state, s.time);
    if (next) {
      this.states.push(next); if (this.states.length > 6) this.states.shift();
      if (this.drawn) { const l = this.timing.leads; l.push((next.time - this.clock) / CYCLES); if (l.length > 600) l.splice(0, l.length - 600); }
    }
  }

  get newest() { return this.states.at(-1) ?? null; }

  /** The state to draw now. Positions and dials are between two published states, everything else is from the later one. */
  sample(now: number): State | null {
    const all = this.states, last = all.at(-1);
    if (!last) return null;
    const want = this.cycles + Math.min(60, now - this.arrived) * CYCLES - this.delay;
    this.clock += Math.min(100, now - this.drawn) * CYCLES;
    this.drawn = now;
    const gap = want - this.clock;
    if (Math.abs(gap) > 4 * STEP) { this.clock = want; this.timing.restarts++; } else this.clock += gap * 0.08;
    this.timing.pictures++;
    if (this.clock >= last.time || all.length < 2) {
      if (all.length >= 2 && last.screen === SCREEN.race) {
        this.timing.held++;
        if (now - this.grown > 250) { this.delay = Math.min(1.75 * STEP, this.delay + 2 * CYCLES); this.grown = now; }
        this.calm = now;
      }
      return last;
    }
    if (now - this.calm > 1000) { this.delay = Math.max(1.05 * STEP, this.delay - CYCLES); this.calm = now; }
    let i = all.length - 2;
    while (i > 0 && all[i].time > this.clock) i--;
    const a = all[i], b = all[i + 1];
    if (a.screen !== b.screen || a.cars.length !== b.cars.length) return b;
    const t = Math.max(0, Math.min(1, (this.clock - a.time) / (b.time - a.time)));
    return { ...b, cars: b.cars.map((c, k) => {
      const o = a.cars[k];
      if (Math.hypot(c.x - o.x, c.y - o.y) > 12) return c;        // it was put back on the road
      return { ...c, x: mix(o.x, c.x, t), y: mix(o.y, c.y, t), z: mix(o.z, c.z, t), turn: around(o.turn, c.turn, t), u: mix(o.u, c.u, t), v: mix(o.v, c.v, t), r: mix(o.r, c.r, t),
        steer: mix(o.steer, c.steer, t), rpm: mix(o.rpm, c.rpm, t), push: mix(o.push, c.push, t), side: mix(o.side, c.side, t), slip: mix(o.slip, c.slip, t) };
    }), ghost: a.ghost && b.ghost ? { x: mix(a.ghost.x, b.ghost.x, t), y: mix(a.ghost.y, b.ghost.y, t), turn: around(a.ghost.turn, b.ghost.turn, t) } : b.ghost };
  }
}
