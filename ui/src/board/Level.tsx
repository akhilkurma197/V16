// The drawings inside each part, from the blocks of the ALU down to single gates.
import { hex } from "../api";
import { bitOf, type Circuit, type Fault, type Model, type Probe } from "../hardware";
import { marksOf } from "./faults";
import { trace } from "./layout";
import { fit, groupOutputs, levelOf, schematic, wire, GATE, type Level, type Place } from "./levels";
import { GateSymbol } from "./Gate";
import { ControlView } from "./ControlView";
import { BankView, FlipFlopView, RegisterView } from "./Storage";
import type { Live } from "./useSettling";

export type Selection =
  | { kind: "component"; id: string }
  | { kind: "signal"; name: string }
  | { kind: "gate"; part: string; node: number };

export interface LevelContext {
  model: Model; probe: Probe | null; live: Live; path: string[];
  faults: Fault[]; healthy: Probe | null;       // what is broken, and the same moment on an unbroken board
  open: (path: string[]) => void;
  selection: Selection | null;
  select: (s: Selection) => void;
}

export interface ViewProps {
  level: Level; ctx: LevelContext; part: string; number: number;
  /** Draws a place that can be opened. Once open, it holds the level inside it. */
  block: (place: Place, face?: React.ReactNode, className?: string) => React.ReactNode;
}

export type Points = [number, number][];
interface BusProps { points: Points; on?: boolean; label?: string; at?: [number, number]; tone?: string }
export function Bus({ points, on, label, at, tone = "data" }: BusProps) {
  return (
    <>
      <path className={`bus ${tone} ${on ? "on" : ""}`} d={trace(points, 12)} />
      {label && at && <text className={`tagtext ${tone} ${on ? "on" : ""}`} x={at[0]} y={at[1]}>{label}</text>}
    </>
  );
}

export function Dots({ value, x, y, gap, width = 16 }: { value: number | null; x: number; y: number; gap: number; width?: number }) {
  return <>{Array.from({ length: width }, (_, i) => (
    <circle key={i} className={value !== null && bitOf(value, width - 1 - i) ? "bit on" : "bit"} cx={x + i * gap + Math.floor(i / 4) * 6} cy={y} r={gap * 0.32} />
  ))}</>;
}

export function LevelView({ levelKey, depth, ctx }: { levelKey: string; depth: number; ctx: LevelContext }) {
  const level = levelOf(ctx.model, levelKey);
  const [kind, part, number] = levelKey.split(":");
  const nested = ctx.path[depth + 1];
  const block: ViewProps["block"] = (place, face, className = "") => {
    if (nested === place.key) {
      const f = fit(levelOf(ctx.model, nested), place);
      return (
        <g key={place.key} className="block opened">
          <rect x={place.x} y={place.y} width={place.w} height={place.h} rx={6} />
          <g transform={`translate(${f.x} ${f.y}) scale(${f.k})`}><LevelView levelKey={nested} depth={depth + 1} ctx={ctx} /></g>
        </g>
      );
    }
    const marks = marksOf(ctx.model, place.key, ctx.faults, ctx.live.wrong, ctx.probe, ctx.healthy);
    return (
      <g key={place.key} className={`block ${className} ${marks.wrong ? "wrong" : ""}`} transform={`translate(${place.x} ${place.y})`} role="button" aria-label={`Open ${place.title}`}
         onClick={(e) => { e.stopPropagation(); ctx.open([...ctx.path.slice(0, depth + 1), place.key]); }}>
        <title>{`Open ${place.title}`}</title>
        <rect width={place.w} height={place.h} rx={6} />
        {face}
        {marks.stuck && <Broken x={place.w - 4} y={4} size={Math.min(20, place.w / 5)} />}
      </g>
    );
  };
  const View = kind === "control" ? ControlView : kind === "bank" ? BankView : kind === "r" ? RegisterView : kind === "f" ? FlipFlopView
    : part === "alu" && number === "0" ? AluView
    : !level.places.length ? Schematic
    : level.places.length === 16 && level.places[0].title.startsWith("Full adder") ? AdderView
    : BlocksView;
  return (
    <g className="level">
      <rect className="die" width={level.w} height={level.h} rx={10} />
      <View level={level} ctx={ctx} block={block} part={part} number={Number(number)} />
    </g>
  );
}

// ---------------------------------------------------------------- ALU

/** Marks the place of a broken wire. */
export const Broken = ({ x, y, size = 14 }: { x: number; y: number; size?: number }) => (
  <g className="broken-mark" transform={`translate(${x} ${y}) scale(${size / 14})`}><title>The broken wire is here</title><circle r={14} /><path d="M-5 -5 L5 5 M5 -5 L-5 5" /></g>
);

/** A value spread over wires with the same name, low bit first. */
function busValue(c: Circuit, values: number[] | null, label: string): number | null {
  if (!values) return null;
  let total = 0;
  for (let i = 0; i < 16; i++) total += (values[wire(c, `${label}${i}`)] ?? 0) * 2 ** i;
  return total;
}
const show = (value: number | null) => (value === null ? "" : hex(value));
const groupOf = (place: Place) => Number(place.key.split(":")[2]);

const RESULT_INPUTS = ["adder", "AND", "OR", "XOR", "NOT", "shift left", "shift right", "mul / div"];
const LOGIC = ["AND", "OR", "XOR", "NOT"];

function AluView({ level, ctx, block }: ViewProps) {
  const c = ctx.model.circuit("alu");
  const v = ctx.live.values("alu");
  const place = (name: string) => level.places.find((p) => c.groups[groupOf(p)].name === name)!;
  const p = ctx.probe;
  const pick = p ? p.in("alu", "AluS") : -1, sub = p ? p.in("alu", "Sub") : 0;
  const on = (i: number) => pick === i;
  const inY = (i: number) => 157 + i * 95;
  // The shifted word without the extra position that catches the last bit shifted out.
  const shifted = (letter: string, skip: number) => v && Array.from({ length: 16 }, (_, i) => v[wire(c, `${letter}8_${i + skip}`)] * 2 ** i).reduce((a, b) => a + b, 0);
  const multiply = p ? hex(p.in("alu", "X")) : "";
  const buses: BusProps[] = [
    { points: [[0, 140], [400, 140]], on: pick >= 1 && pick <= 4 },
    { points: [[0, 140], [360, 140], [360, 340], [400, 340]], on: on(0) },
    { points: [[0, 140], [360, 140], [360, 640], [400, 640]], on: on(5) },
    { points: [[0, 140], [360, 140], [360, 752], [860, 752], [860, 730]], on: on(6) },
    { points: [[0, 140], [40, 140]], on: pick >= 0 && pick < 7, label: `A ${show(busValue(c, v, "A"))}`, at: [10, 124] },
    { points: [[0, 500], [150, 500]], on: on(0) },
    { points: [[0, 500], [112, 500], [112, 190], [400, 190]], on: pick >= 1 && pick <= 3 },
    { points: [[0, 500], [112, 500], [112, 690], [400, 690]], on: on(5) },
    { points: [[0, 500], [112, 500], [112, 776], [760, 776], [760, 730]], on: on(6) },
    { points: [[0, 500], [40, 500]], on: pick >= 0 && pick < 7 && pick !== 4, label: `B ${show(busValue(c, v, "B"))}`, at: [10, 484] },
    { points: [[310, 500], [400, 500]], on: on(0) },
    { points: [[230, 330], [230, 400]], on: sub === 1 && on(0), tone: "control", label: `Sub = ${p ? sub : ""}`, at: [180, 316] },
    { points: [[112, 690], [400, 690]], on: on(5), label: "count = B3…B0", at: [132, 676] },

    { points: [[960, 400], [1064, 400], [1064, inY(0)], [1110, inY(0)]], on: on(0) },
    ...LOGIC.map((_, i): BusProps => ({ points: [[960, 92 + i * 36], [1050 - i * 14, 92 + i * 36], [1050 - i * 14, inY(i + 1)], [1110, inY(i + 1)]], on: on(i + 1) })),
    { points: [[532, 730], [532, 804], [1040, 804], [1040, inY(5)], [1110, inY(5)]], on: on(5) },
    { points: [[960, 665], [1072, 665], [1072, inY(6)], [1110, inY(6)]], on: on(6) },
    { points: [[0, 900], [1088, 900], [1088, inY(7)], [1110, inY(7)]], on: on(7), label: `from the multiply/divide block  ${multiply}`, at: [10, 884] },
    { points: [[1280, 490], [1600, 490]], on: pick >= 0, label: `Result ${show(busValue(c, v, "R"))}`, at: [1298, 474] },
    { points: [[1280, 490], [1330, 490], [1330, 640], [1380, 640]], on: pick >= 0 },
    { points: [[680, 290], [680, 250], [980, 250], [980, 46], [1490, 46], [1490, 560]], on: on(0), label: "carries C16 and C15", at: [1216, 34] },
    { points: [[1560, 680], [1600, 680]], on: pick >= 0 },
    { points: [[1195, 74], [1195, 110]], on: pick > 0, tone: "control", label: `AluS = ${p ? pick : ""}`, at: [1216, 96] },
  ];
  return (
    <>
      {[...buses].sort((a, b) => Number(Boolean(a.on)) - Number(Boolean(b.on))).map((bus, i) => <Bus key={i} {...bus} />)}

      {block(place("logic"), <>
        <text className="block-title" x={16} y={30}>Logic unit</text>
        <text className="block-note" x={16} y={58}>all four at once</text>
        {LOGIC.map((name, i) => (
          <g key={name} transform={`translate(190 ${10 + i * 35})`} className={on(i + 1) ? "strip on" : "strip"}>
            <text x={0} y={21}>{name}</text><Dots value={busValue(c, v, name)} x={62} y={16} gap={17} />
          </g>
        ))}
      </>, pick >= 1 && pick <= 4 ? "on" : "")}
      {block(place("invert"), <>
        <text className="block-title" x={14} y={30}>B inverter</text>
        <text className="block-note" x={14} y={56}>16 XOR gates</text>
        <text className="block-note" x={14} y={108}>B' = B ⊕ Sub</text>
        <text className="block-value" x={14} y={160}>{show(busValue(c, v, "B'"))}</text>
      </>, on(0) ? "on" : "")}
      {block(place("adder"), <>
        <text className="block-title" x={16} y={30}>{place("adder").title}</text>
        <MiniAdder c={c} v={v} sub={sub} wrong={ctx.live.wrong("alu")} />
      </>, on(0) ? "on" : "")}
      {(["shl", "shr"] as const).map((name, i) => block(place(name), <>
        <text className="block-title" x={14} y={30}>{i ? "Right shifter" : "Left shifter"}</text>
        <text className="block-note" x={14} y={56}>by 1, 2, 4 and 8</text>
        <text className="block-value" x={14} y={104}>{show(i ? shifted("R", 1) : shifted("L", 0))}</text>
      </>, on(5 + i) ? "on" : ""))}
      {block(place("result"), <>
        {pick >= 0 && <path className="through" d={`M0 ${inY(pick) - 110} C90 ${inY(pick) - 110} 80 380 170 380`} />}
        {RESULT_INPUTS.map((name, i) => <text key={name} className={on(i) ? "choice on" : "choice"} x={12} y={inY(i) - 122}>{i} {name}</text>)}
      </>)}
      {block(place("flags"), <>
        <text className="block-title" x={14} y={30}>Flag logic</text>
        {["Z", "C", "N", "V"].map((name, i) => (
          <g key={name} transform={`translate(${16 + (i % 2) * 80} ${50 + Math.floor(i / 2) * 90})`} className={v?.[c.out[1].nodes[i]] ? "flag on" : "flag"}>
            <rect width={68} height={76} rx={4} /><text x={34} y={50}>{name}</text>
          </g>
        ))}
      </>, "on")}
    </>
  );
}

/** Sum and carry of all sixteen stages, at the size of the ALU view. */
function MiniAdder({ c, v, sub, wrong }: { c: Circuit; v: number[] | null; sub: number; wrong: Set<number> | null }) {
  return (
    <g transform="translate(16 48)">
      {Array.from({ length: 16 }, (_, i) => {
        const carry = v?.[wire(c, `C${i + 1}`)] ?? 0, s = v?.[wire(c, `S${i}`)] ?? 0;
        const bad = (label: string) => (wrong?.has(wire(c, label)) ? "wrong" : "");
        return (
          <g key={i} transform={`translate(${496 - i * 33} 0)`}>
            <rect className={`cell ${s ? "one" : ""} ${bad(`S${i}`)}`} width={25} height={68} rx={3} />
            <text className="cell-bit" x={12.5} y={43}>{v && s}</text>
            <path className={`carry ${carry ? "on" : ""} ${bad(`C${i + 1}`)}`} d="M25 88 H-8" />
            <text className={carry ? "carry-bit on" : "carry-bit"} x={12.5} y={114}>{v && carry}</text>
          </g>
        );
      })}
      <text className="block-note" x={0} y={146}>sum above, carry below, bit 0 on the right{sub ? ", carry in 1" : ""}</text>
    </g>
  );
}

// ---------------------------------------------------------------- sixteen full adders

function AdderView({ level, ctx, part, block }: ViewProps) {
  const c = ctx.model.circuit(part);
  const v = ctx.live.values(part);
  const value = (label: string) => (v ? v[wire(c, label)] : null);
  const wrong = ctx.live.wrong(part), bad = (label: string) => (wrong?.has(wire(c, label)) ? "wrong" : "");
  return (
    <>
      <text className="heading" x={32} y={40}>A and B' enter at the top, the carry moves from right to left, the sum leaves below</text>
      {level.places.map((p) => {
        const i = Number(p.title.split(" ").pop()), x = p.x + p.w / 2, y = p.y + 110;
        const a = value(`A${i}`), b = value(`B'${i}`), s = value(`S${i}`), cout = value(`C${i + 1}`);
        const cin = value(i ? `C${i}` : "Sub"), generate = value(`G${i}`), propagate = value(`P${i}`);
        return (
          <g key={p.key}>
            <path className={a ? "net on" : "net"} d={`M${x - 20} 82 V${p.y}`} /><path className={b ? "net on" : "net"} d={`M${x + 20} 82 V${p.y}`} />
            <text className={a ? "pin-value one" : "pin-value"} x={x - 20} y={76}>{a}</text><text className={b ? "pin-value one" : "pin-value"} x={x + 20} y={76}>{b}</text>
            <path className={`net wide ${cin ? "on" : ""} ${i ? bad(`C${i}`) : ""}`} d={`M${p.x + p.w + (i ? 19 : 22)} ${y} H${p.x + p.w}`} />
            {i === 15 && <path className={`net wide ${cout ? "on" : ""} ${bad("C16")}`} d={`M${p.x} ${y} H6`} />}
            <path className={`net ${s ? "on" : ""} ${bad(`S${i}`)}`} d={`M${x} ${p.y + p.h} V336`} />
            <text className={`sum ${s ? "one" : ""} ${bad(`S${i}`)}`} x={x} y={374}>{s}</text>
            {block(p, <>
              <text className="block-note" x={p.w / 2} y={26} textAnchor="middle">bit {i}</text>
              <text className={generate ? "stage on" : "stage"} x={p.w / 2} y={64}>{!v || generate === undefined ? "" : generate ? "generate" : propagate ? "propagate" : "stop"}</text>
              <text className={cout ? "cout on" : "cout"} x={p.w / 2} y={118}>{cout}</text>
              <text className="block-note" x={p.w / 2} y={148} textAnchor="middle">C{i + 1}</text>
            </>, cout ? "lit" : "")}
          </g>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- blocks of any other part

const portText = (value: number, width: number) =>
  width === 1 ? String(value) : width === 16 ? hex(value) : value.toString(2).padStart(width, "0");

function BlocksView({ level, ctx, part, number, block }: ViewProps) {
  const c = ctx.model.circuit(part);
  const v = ctx.live.values(part);
  const inputs = ctx.probe && ctx.model.inputs(part, ctx.probe.cycle);
  const made = new Map(level.places.map((p) => [p.key, groupOutputs(c, groupOf(p))]));
  const links: { from: Place; to: Place; on: boolean }[] = [];
  for (const to of level.places) {
    const within = (g: number): boolean => g === groupOf(to) || (g > 0 && within(c.groups[g].parent));
    const used = new Set(c.nodes.flatMap((n) => (n[1] >= 0 && within(n[3]) ? [n[1], n[2]] : [])));
    for (const from of level.places) {
      const shared = from === to ? [] : made.get(from.key)!.filter((n) => used.has(n));
      if (shared.length) links.push({ from, to, on: Boolean(v && shared.some((n) => v[n])) });
    }
  }
  return (
    <>
      <text className="heading" x={32} y={38}>{number === 0 ? "Inputs" : level.title}</text>
      {number === 0 && c.in.map((port, i) => {
        const y = 80 + i * Math.min(52, 440 / c.in.length);
        return (
          <g key={port.name}>
            <text className="port-name" x={32} y={y}>{port.name.replace("_", "")}</text>
            <text className="port-value" x={204} y={y}>{!inputs ? "" : port.nodes.length > 16 ? ctx.probe!.instruction : portText(inputs[i], port.nodes.length)}</text>
          </g>
        );
      })}
      {links.map(({ from, to, on }) => <path key={from.key + to.key} className={on ? "net on" : "net"} d={trace(between(from, to), 8)} />)}
      {level.places.map((p) => {
        const out = made.get(p.key)!;
        const lit = v && out.some((n) => v[n]);
        return block(p, <>
          <text className="block-title small" x={p.w / 2} y={28} textAnchor="middle">{p.title.replace(/^((Y|R) bit|(Half|Full) adder)/, "Bit")}</text>
          {out.length === 1
            ? <text className={lit ? "bit-large one" : "bit-large"} x={p.w / 2} y={p.h / 2 + 34}>{v?.[out[0]]}</text>
            : <Lines c={c} nodes={out} v={v} w={p.w} h={p.h} />}
        </>, lit ? "lit" : "");
      })}
      {number === 0 && ctx.probe && (
        <text className="heading" x={32} y={572}>
          Output{"  "}{c.out.map((port) => `${port.name} = ${portText(ctx.probe!.out(part, port.name), port.nodes.length)}`).reduce((line, part) => (line.length + part.length > 118 ? line : `${line}   ${part}`), "")}
        </text>
      )}
    </>
  );
}

/** Names of the lines a block drives, the active ones lit. */
function Lines({ c, nodes, v, w, h }: { c: Circuit; nodes: number[]; v: number[] | null; w: number; h: number }) {
  const columns = nodes.length > 18 ? 3 : nodes.length > 6 || h < 130 ? 2 : 1, rows = Math.ceil(nodes.length / columns);
  const size = Math.min(22, ((h - 46) / rows) * 0.78);
  return <>{nodes.map((n, i) => (
    <text key={n} className={v?.[n] ? "line on" : "line"} fontSize={size} x={12 + Math.floor(i / rows) * ((w - 16) / columns)}
          y={42 + size + (i % rows) * ((h - 50) / rows)}>{c.nodes[n][4] || "·"}</text>
  ))}</>;
}

function between(a: Place, b: Place): Points {
  const sameRow = Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < 1;
  if (sameRow && b.x >= a.x + a.w && b.x - a.x - a.w < 45) return [[a.x + a.w, a.y + a.h / 2], [b.x, b.y + b.h / 2]];
  if (sameRow && a.x >= b.x + b.w && a.x - b.x - b.w < 60) return [[a.x, a.y + a.h / 2], [b.x + b.w, b.y + b.h / 2]];
  const trunk = a.x + a.w + 10, above = b.y - 16, x = b.x + b.w / 2;
  return [[a.x + a.w, a.y + a.h / 2], [trunk, a.y + a.h / 2], [trunk, above], [x, above], [x, b.y]];
}

// ---------------------------------------------------------------- gates

function Schematic({ ctx, part, number }: ViewProps) {
  const c = ctx.model.circuit(part);
  const v = ctx.live.values(part);
  const s = schematic(c, number);
  const index = ctx.model.partIndex.get(part), wrong = ctx.live.wrong(part);
  const bad = (n: number) => (wrong?.has(n) ? "wrong" : "");
  const stuck = new Set(ctx.faults.filter((f) => f[0] === index).map((f) => f[1]));
  const chosen = ctx.selection?.kind === "gate" && ctx.selection.part === part ? ctx.selection.node : -1;
  const pick = (node: number) => (e: React.MouseEvent) => { e.stopPropagation(); ctx.select({ kind: "gate", part, node }); };
  return (
    <>
      {s.nets.map((net, i) => <path key={i} className={`net ${v?.[net.from] ? "on" : ""} ${net.from === chosen ? "chosen" : ""} ${bad(net.from)}`} d={trace(net.points, 5)} />)}
      {s.pins.map((p) => (
        <g key={p.node} className={`pin-in ${v?.[p.node] ? "on" : ""} ${bad(p.node)}`}>
          <circle cx={p.x} cy={p.y} r={5} />
          <text x={p.x - 34} y={p.y + 5}>{c.nodes[p.node][4]}</text><text className="v" x={p.x - 13} y={p.y + 5}>{v?.[p.node]}</text>
        </g>
      ))}
      {s.gates.map((g) => (
        <g key={g.node} transform={`translate(${g.x} ${g.y})`} onClick={pick(g.node)} role="button" aria-label={`${c.nodes[g.node][0]} gate ${c.nodes[g.node][4]}`}
           className={`gate ${v?.[g.node] ? "on" : ""} ${g.node === chosen ? "chosen" : ""} ${bad(g.node)}`}>
          <rect className="hit" x={-10} y={-24} width={GATE.w + 20} height={48} />
          <GateSymbol type={c.nodes[g.node][0]} />
          <text className="gate-value" x={GATE.w + 3} y={-6}>{v?.[g.node]}</text>
          {stuck.has(g.node) && <Broken x={GATE.w + 2} y={14} size={9} />}
        </g>
      ))}
      {s.ends.map((p) => (
        <g key={p.node} className={`pin-out ${v?.[p.node] ? "on" : ""} ${bad(p.node)}`}>
          <circle cx={p.x} cy={p.y} r={5} /><text className="v" x={p.x + 13} y={p.y + 5}>{v?.[p.node]}</text><text x={p.x + 32} y={p.y + 5}>{c.nodes[p.node][4]}</text>
        </g>
      ))}
    </>
  );
}
