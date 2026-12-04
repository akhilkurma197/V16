// What the circuit builder keeps: gates with their places and wires. Nothing here calculates logic.
import type { Drawing } from "../api";
import type { GateType } from "../hardware";

export type LabView = "board" | "builder" | "adders";
export type Stage = Drawing["stage"];
export const GATES: GateType[] = ["AND", "OR", "XOR", "NOT", "NAND", "NOR", "XNOR"];
export const INPUTS: Record<Stage, string[]> = { half: ["A", "B"], full: ["A", "B", "Cin"] };
export const OUTPUTS: Record<Stage, string[]> = { half: ["S", "C"], full: ["S", "Cout"] };
export const LIMIT = 40;

/** A wire comes from an input ("A") or from the gate with that number. */
export type Source = string | number | null;
export interface Placed { id: number; type: GateType; x: number; y: number; from: [Source, Source] }
export interface Sketch { gates: Placed[]; outs: [Source, Source] }
export const EMPTY: Sketch = { gates: [], outs: [null, null] };

const VIEWS: [LabView, string][] = [["board", "Board"], ["builder", "Circuit builder"], ["adders", "Adder comparison"]];
export function LabTabs({ view, choose }: { view: LabView; choose: (v: LabView) => void }) {
  return (
    <nav className="lab-tabs" aria-label="CPU Lab views">
      {VIEWS.map(([id, name]) => <button key={id} aria-current={view === id ? "page" : undefined} onClick={() => choose(id)}>{name}</button>)}
    </nav>
  );
}

export function toDrawing(stage: Stage, s: Sketch): Drawing {
  const wire = (from: Source) => {
    if (from === null) return null;
    if (typeof from === "string") return INPUTS[stage].indexOf(from);
    return INPUTS[stage].length + s.gates.findIndex((g) => g.id === from);
  };
  return { stage, gates: s.gates.map((g) => [g.type, wire(g.from[0]), g.type === "NOT" ? null : wire(g.from[1])]), outs: [wire(s.outs[0]), wire(s.outs[1])] };
}

const KEY = (stage: Stage) => `v16-circuit-${stage}`;
export function readSketch(stage: Stage): Sketch {
  try {
    const s = JSON.parse(localStorage.getItem(KEY(stage)) ?? "") as Sketch;
    if (Array.isArray(s.gates) && s.outs.length === 2) return s;
  } catch { /* nothing drawn yet */ }
  return EMPTY;
}
export const keepSketch = (stage: Stage, s: Sketch) => localStorage.setItem(KEY(stage), JSON.stringify(s));
export const readDrawing = (stage: Stage) => toDrawing(stage, readSketch(stage));

const gate = (id: number, type: GateType, a: Source, b: Source): Placed => ({ id, type, x: 0, y: 0, from: [a, b] });
const SUM = [gate(1, "XOR", "A", "B"), gate(2, "XOR", 1, "Cin"), gate(3, "AND", "A", "B"), gate(4, "AND", 1, "Cin")];
export const EXAMPLES: Record<Stage, [string, Sketch][]> = {
  half: [
    ["XOR and AND", { gates: [gate(1, "XOR", "A", "B"), gate(2, "AND", "A", "B")], outs: [1, 2] }],
    ["NAND gates only", { gates: [gate(1, "NAND", "A", "B"), gate(2, "NAND", "A", 1), gate(3, "NAND", "B", 1), gate(4, "NAND", 2, 3), gate(5, "NAND", 1, 1)], outs: [4, 5] }],
    ["With a mistake", { gates: [gate(1, "OR", "A", "B"), gate(2, "AND", "A", "B")], outs: [1, 2] }],
  ],
  full: [
    ["Five gates", { gates: [...SUM, gate(5, "OR", 3, 4)], outs: [2, 5] }],
    ["Nine NAND gates", { gates: [
      gate(1, "NAND", "A", "B"), gate(2, "NAND", "A", 1), gate(3, "NAND", "B", 1), gate(4, "NAND", 2, 3), gate(5, "NAND", 4, "Cin"),
      gate(6, "NAND", 4, 5), gate(7, "NAND", "Cin", 5), gate(8, "NAND", 6, 7), gate(9, "NAND", 1, 5)], outs: [8, 9] }],
    ["With a mistake", { gates: [...SUM, gate(5, "AND", 3, 4)], outs: [2, 5] }],
  ],
};

export const AREA = { w: 1000, h: 560, left: 70, right: 920 };
export const inputY = (stage: Stage, i: number) => AREA.h * (i + 1) / (INPUTS[stage].length + 1);
export const outputY = (i: number) => AREA.h * (i + 1) / 3;

/** Puts the gates in columns, each after the gates it uses. */
export function tidy(stage: Stage, s: Sketch): Sketch {
  const byId = new Map(s.gates.map((g) => [g.id, g])), column = new Map<number, number>();
  const depth = (from: Source, seen: Set<number>): number => {
    if (typeof from !== "number" || seen.has(from)) return 0;
    const known = column.get(from);
    if (known) return known;
    const next = new Set(seen).add(from), d = 1 + Math.max(...byId.get(from)!.from.map((f) => depth(f, next)));
    column.set(from, d);
    return d;
  };
  for (const g of s.gates) depth(g.id, new Set());
  const last = Math.max(1, ...column.values()), y = new Map<Source, number>(INPUTS[stage].map((n, i) => [n, inputY(stage, i)]));
  const placed = new Map<number, Placed>();
  for (let c = 1; c <= last; c++) {
    const here = s.gates.filter((g) => column.get(g.id) === c).map((g) => {
      const from = g.from.filter((f) => f !== null).map((f) => y.get(f) ?? AREA.h / 2);
      return { g, want: from.length ? from.reduce((a, b) => a + b, 0) / from.length : AREA.h / 2 };
    }).sort((a, b) => a.want - b.want);
    const gap = Math.min(88, (AREA.h - 60) / Math.max(1, here.length));
    // Wires from earlier columns to later ones cross this column, and a gate should not sit on them.
    const crossing = [...y].filter(([from]) => s.gates.some((g) => column.get(g.id)! > c && g.from.includes(from))).map(([, at]) => at);
    let at = -Infinity;
    here.forEach(({ g, want }, i) => {
      const room = AREA.h - 40 - gap * (here.length - 1 - i);          // leaves space for the gates below
      const low = at + gap, aim = Math.min(room, Math.max(low, want));
      const tries = Array.from({ length: 40 }, (_, k) => aim + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 8);
      at = tries.find((t) => t >= Math.max(low, 40) && t <= room && crossing.every((w) => Math.abs(w - t) > 28)) ?? aim;
      y.set(g.id, at);
      placed.set(g.id, { ...g, x: Math.round(AREA.left + (AREA.right - AREA.left) * c / (last + 1) - 31), y: Math.round(at) });
    });
  }
  return { ...s, gates: s.gates.map((g) => placed.get(g.id)!) };
}
