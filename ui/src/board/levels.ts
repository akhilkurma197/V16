// What is inside each part: a tree of levels, each with its own drawing area, placed inside
// its parent. The camera only needs these rectangles to travel from the board to a gate.
import type { Circuit, Model } from "../hardware";
import { COMPONENT, type Rect } from "./layout";

export interface Place extends Rect { key: string; title: string }
export interface Level { key: string; title: string; w: number; h: number; places: Place[]; source: "Gate simulation" | "Register transfer" }

/** Level keys: "g:alu:2" a group of gates in a part, "r:PC" a register, "f:PC:3" one stored bit, "control", "bank". */
export function firstLevel(id: string): string | null {
  const c = COMPONENT.get(id)!;
  if (!c.inside) return null;
  if (id === "control" || id === "bank") return id;
  return c.reg ? `r:${c.reg}` : `g:${c.part}:0`;
}

/** The part of a component that opens up. */
export function windowOf(id: string): Rect {
  const c = COMPONENT.get(id)!;
  if (id === "alu") return { x: c.x + 24, y: c.y + 112, w: c.w - 40, h: 176 };
  if (id === "control") return { x: c.x + 284, y: c.y + 32, w: 184, h: 110 };
  return { x: c.x + 4, y: c.y + 4, w: c.w - 8, h: c.h - 8 };
}

/** Fits a level into a rectangle without distorting it. */
export function fit(level: { w: number; h: number }, into: Rect) {
  const k = Math.min(into.w / level.w, into.h / level.h);
  return { k, x: into.x + (into.w - level.w * k) / 2, y: into.y + (into.h - level.h * k) / 2 };
}

const cache = new WeakMap<Model, Map<string, Level>>();
export function levelOf(model: Model, key: string): Level {
  const known = cache.get(model) ?? cache.set(model, new Map()).get(model)!;
  let level = known.get(key);
  if (!level) known.set(key, (level = build(model, key)));
  return level;
}

function build(model: Model, key: string): Level {
  const [kind, part, number] = key.split(":");
  const level = (title: string, w: number, h: number, places: Place[], source: Level["source"] = "Gate simulation"): Level =>
    ({ key, title, w, h, places, source });
  if (kind === "control")
    return level("Control unit", 1600, 960, [
      { key: "g:control:0", title: "Selection gates", x: 1140, y: 24, w: 200, h: 92 },
      { key: "g:sequencer:0", title: "Sequencer gates", x: 1364, y: 24, w: 200, h: 92 },
    ]);
  if (kind === "bank")
    return level("Register bank", 1600, 1080, [
      { key: "g:write:0", title: "Write decoder", x: 60, y: 420, w: 220, h: 240 },
      ...Array.from({ length: 8 }, (_, i) => ({ key: `r:R${i}`, title: `R${i}`, x: 420, y: 60 + i * 124, w: 560, h: 92 })),
      ...["A", "B", "D"].map((port, i) => ({ key: `g:read${port}:0`, title: `Read port ${port}`, x: 1180, y: 110 + i * 310, w: 240, h: 240 })),
    ], "Register transfer");
  if (kind === "r")
    return level(part, 1600, 420, Array.from({ length: 16 }, (_, i) =>
      ({ key: `f:${part}:${i}`, title: `Bit ${i}`, x: 32 + (15 - i) * 96 + (3 - (i >> 2)) * 8 - 8, y: 120, w: 84, h: 170 })), "Register transfer");
  if (kind === "f") return level(`Bit ${number}`, 1000, 560, []);
  const c = model.circuit(part), g = Number(number);
  const title = c.groups[g].title;
  const children = c.groups.map((_, i) => i).filter((i) => c.groups[i].parent === g);
  const place = (i: number, x: number, y: number, w: number, h: number): Place => ({ key: `g:${part}:${i}`, title: c.groups[i].title, x, y, w, h });
  if (part === "alu" && g === 0) {
    const at: Record<string, [number, number, number, number]> = {
      logic: [400, 70, 560, 150], adder: [400, 290, 560, 220], invert: [150, 400, 160, 200],
      shl: [400, 600, 265, 130], shr: [695, 600, 265, 130], result: [1110, 110, 170, 760], flags: [1380, 560, 180, 240],
    };
    return level(title, 1600, 960, children.map((i) => place(i, ...at[c.groups[i].name])));
  }
  if (children.length === 16 && c.groups[children[0]].name === "fa0")
    return level(title, 1600, 420, children.map((i, bit) => place(i, 32 + (15 - bit) * 97, 110, 78, 190)));
  if (children.length) {
    // Bit slices run from bit 15 on the left to bit 0 on the right, in two rows.
    const bits = children.filter((i) => /^(bit|ha|fa)\d/.test(c.groups[i].name)).reverse();
    const rest = children.filter((i) => !bits.includes(i));
    const places: Place[] = [];
    const restWidth = rest.length ? bits.length ? 180 : Math.min(620, (1340 - 40 * (rest.length - 1)) / rest.length) : 0;
    rest.forEach((i, n) => places.push(place(i, bits.length ? 220 : 230 + n * (restWidth + 40), bits.length ? 60 + n * 130 : 120, restWidth, bits.length ? 110 : 380)));
    const left = rest.length ? 440 : 220, columns = Math.ceil(bits.length / 2), width = (1380 - left) / columns;
    bits.forEach((i, n) => places.push(place(i, left + (n % columns) * width, 60 + Math.floor(n / columns) * 240, width - 14, 190)));
    return level(title, 1600, 600, places);
  }
  const s = schematic(c, g);
  return level(title, s.w, s.h, []);
}

// ---------------------------------------------------------------- schematic of a small group

export interface PlacedGate { node: number; x: number; y: number }
export interface Net { from: number; points: [number, number][] }
export interface Schematic { w: number; h: number; gates: PlacedGate[]; pins: PlacedGate[]; ends: PlacedGate[]; nets: Net[] }
export const GATE = { w: 62, h: 40 };

const drawings = new WeakMap<Circuit, Map<number, Schematic>>();
/** Places the gates of one group in columns by depth and routes the wires between them. */
export function schematic(c: Circuit, group: number): Schematic {
  const known = drawings.get(c) ?? drawings.set(c, new Map()).get(c)!;
  const ready = known.get(group);
  if (ready) return ready;
  const inside = c.nodes.map((_, i) => i).filter((i) => c.nodes[i][3] === group && c.nodes[i][1] >= 0);
  const member = new Set(inside);
  const inputsOf = (i: number) => [c.nodes[i][1], c.nodes[i][2]].filter((n) => n >= 0);
  const pins = [...new Set(inside.flatMap(inputsOf).filter((n) => !member.has(n)))].sort((a, b) => a - b);
  const column = new Map<number, number>(pins.map((n) => [n, 0]));
  for (const i of inside) column.set(i, 1 + Math.max(0, ...inputsOf(i).map((n) => column.get(n)!)));
  const last = Math.max(1, ...column.values());

  const GAP = 52, STEP = Math.max(150, 100 + 5 * Math.min(14, pins.length));
  const y = new Map<number, number>();
  const spread = (nodes: number[], wanted: (n: number) => number) => {
    const order = [...nodes].sort((a, b) => wanted(a) - wanted(b) || a - b);
    let previous = -Infinity, drift = 0;
    for (const n of order) { previous = Math.max(wanted(n), previous + GAP); y.set(n, previous); drift += previous - wanted(n); }
    for (const n of order) y.set(n, y.get(n)! - drift / order.length);
  };
  // Inputs that feed the same gate belong side by side.
  const firstUse = (pin: number) => inside.findIndex((i) => inputsOf(i).includes(pin));
  const pinOrder = [...pins].sort((a, b) => firstUse(a) - firstUse(b) || a - b);
  pinOrder.forEach((n, i) => y.set(n, i * GAP));
  for (let col = 1; col <= last; col++) {
    const here = inside.filter((i) => column.get(i) === col);
    spread(here, (n) => { const from = inputsOf(n).map((m) => y.get(m)!); return from.reduce((a, b) => a + b, 0) / from.length; });
  }
  const top = Math.min(...y.values());
  for (const [n, v] of y) y.set(n, v - top + 60);
  const x = (n: number) => (column.get(n) === 0 ? 150 : 150 + column.get(n)! * STEP);

  const used = new Set(c.nodes.flatMap((_, i) => (member.has(i) ? [] : inputsOf(i))));
  for (const port of c.out) for (const n of port.nodes) used.add(n);
  const ends = inside.filter((i) => used.has(i));
  // An output from an early column needs a free row to reach the right edge.
  const row = new Map<number, number>();
  for (const n of [...ends].sort((a, b) => column.get(b)! - column.get(a)!)) {
    const busy = [...inside.filter((i) => column.get(i)! > column.get(n)!).map((i) => y.get(i)!), ...row.values()];
    let at = y.get(n)!;
    if (busy.some((b) => Math.abs(b - at) < GAP * 0.7)) at = Math.max(...y.values(), ...row.values()) + GAP;
    row.set(n, at);
  }
  const w = 150 + last * STEP + GATE.w + 190, h = Math.max(...y.values(), ...row.values()) + 70;

  const nets: Net[] = [];
  const lane = new Map<string, number>();
  for (const i of inside) {
    const from = inputsOf(i);
    from.forEach((n, k) => {
      const ty = y.get(i)! + (from.length === 1 ? 0 : k === 0 ? -10 : 10), tx = x(i), sy = y.get(n)!;
      const sx = column.get(n) === 0 ? x(n) : x(n) + GATE.w;
      if (Math.abs(sy - ty) < 0.5) { nets.push({ from: n, points: [[sx, sy], [tx, ty]] }); return; }
      const slot = `${n}:${column.get(i)}`;                  // one vertical run for each source and column
      if (!lane.has(slot)) lane.set(slot, [...lane.keys()].filter((s) => s.endsWith(`:${column.get(i)}`)).length);
      const cx = tx - 14 - (lane.get(slot)! % 14) * 5;
      nets.push({ from: n, points: [[sx, sy], [cx, sy], [cx, ty], [tx, ty]] });
    });
  }
  for (const n of ends) {
    const sx = x(n) + GATE.w, from = y.get(n)!, to = row.get(n)!;
    nets.push({ from: n, points: from === to ? [[sx, from], [w - 120, from]] : [[sx, from], [sx + 10, from], [sx + 10, to], [w - 120, to]] });
  }
  const at = (n: number): PlacedGate => ({ node: n, x: x(n), y: y.get(n)! });
  const result = { w, h, gates: inside.map(at), pins: pins.map(at), ends: ends.map((n) => ({ node: n, x: w - 120, y: row.get(n)! })), nets };
  known.set(group, result);
  return result;
}

// ---------------------------------------------------------------- what a group passes on

const outputs = new WeakMap<Circuit, Map<number, number[]>>();
/** Nodes of a group (with its subgroups) that something outside uses. */
export function groupOutputs(c: Circuit, group: number): number[] {
  const known = outputs.get(c) ?? outputs.set(c, new Map()).get(c)!;
  let list = known.get(group);
  if (!list) {
    const within = (g: number): boolean => g === group || (g > 0 && within(c.groups[g].parent));
    const member = c.nodes.map((n) => within(n[3]) && n[1] >= 0);
    const used = new Set<number>(c.out.flatMap((p) => p.nodes));
    c.nodes.forEach((n, i) => { if (!member[i]) { used.add(n[1]); used.add(n[2]); } });
    known.set(group, (list = [...used].filter((n) => n >= 0 && member[n]).sort((a, b) => a - b)));
  }
  return list;
}

const labels = new WeakMap<Circuit, Map<string, number>>();
/** The wire with a given signal name. */
export function wire(c: Circuit, label: string): number {
  let index = labels.get(c);
  if (!index) labels.set(c, (index = new Map(c.nodes.map((n, i) => [n[4], i]))));
  return index.get(label) ?? -1;
}
