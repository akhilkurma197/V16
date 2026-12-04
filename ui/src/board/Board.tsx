import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { bits, hex, type CpuState } from "../api";
import { CHIPS, Probe, SIGNALS, bitOf, deviceOf, signalText, type Fault, type Model } from "../hardware";
import type { Moment } from "../useMachine";
import { BOARD, COMPONENTS, WIRES, settleOrder, trace, usage, type Component, type Rect, type Wire } from "./layout";
import { componentOf, healthyCycle, wrongRegister } from "./faults";
import { Broken, LevelView, type LevelContext, type Selection } from "./Level";
import { fit, firstLevel, levelOf, windowOf } from "./levels";
import { writeEnable } from "./Storage";
import type { Live } from "./useSettling";

interface Props {
  model: Model; state: CpuState; moment: Moment | null; live: Live; faults: Fault[];
  path: string[];                               // component, then the levels entered
  open: (path: string[]) => void;
  selection: Selection | null;
  select: (s: Selection | null) => void;
}

/** Where a level is on the board. */
function placeOf(model: Model, path: string[]): Rect {
  if (path.length < 2) return { x: 0, y: 0, ...BOARD };
  let box = windowOf(path[0]), k = 1, x = 0, y = 0, level = levelOf(model, path[1]);
  for (let i = 1; i < path.length; i++) {
    level = levelOf(model, path[i]);
    const f = fit(level, box);
    k = f.k; x = f.x; y = f.y;
    const next = level.places.find((p) => p.key === path[i + 1]);
    if (next) box = { x: x + next.x * k, y: y + next.y * k, w: next.w * k, h: next.h * k };
  }
  return { x, y, w: level.w * k, h: level.h * k };
}

/** The camera: a smooth flight to a rectangle, wheel to zoom, drag to move. */
function useCamera(target: Rect, depth: number) {
  const svg = useRef<SVGSVGElement>(null);
  const view = useRef({ cx: BOARD.w / 2, cy: BOARD.h / 2, w: BOARD.w });
  const frame = useRef(0);
  const started = useRef(false);

  const apply = useCallback(() => {
    const el = svg.current;
    if (!el) return;
    const aspect = el.clientHeight / Math.max(1, el.clientWidth) || 0.6;
    const { cx, cy, w } = view.current;
    el.setAttribute("viewBox", `${cx - w / 2} ${cy - (w * aspect) / 2} ${w} ${w * aspect}`);
  }, []);
  const goal = useCallback(() => {
    const el = svg.current!;
    const ratio = el.clientWidth / Math.max(1, el.clientHeight) || 1.6;
    return { cx: target.x + target.w / 2, cy: target.y + target.h / 2, w: Math.max(target.w, target.h * ratio) * (depth ? 1.03 : 1.01) };
  }, [target.x, target.y, target.w, target.h, depth]);

  const fly = useCallback((to: { cx: number; cy: number; w: number }) => {
    cancelAnimationFrame(frame.current);
    const from = { ...view.current };
    const ratio = Math.log(to.w / from.w);
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : Math.min(900, 420 + 110 * Math.abs(ratio));
    const start = performance.now();
    const tick = (now: number) => {
      const s = ms ? Math.min(1, Math.max(0, (now - start) / ms)) : 1;
      const e = s < 0.5 ? 4 * s ** 3 : 1 - (2 - 2 * s) ** 3 / 2;
      const w = from.w * Math.exp(ratio * e);
      // Zooming keeps the destination on a straight line across the screen.
      const t = Math.abs(ratio) < 0.01 ? e : (w - from.w) / (to.w - from.w);
      view.current = { w, cx: from.cx + (to.cx - from.cx) * t, cy: from.cy + (to.cy - from.cy) * t };
      apply();
      if (s < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [apply]);

  useEffect(() => {
    if (started.current) fly(goal());
    else { view.current = goal(); apply(); started.current = true; }
  }, [goal, fly, apply]);

  useEffect(() => {
    const el = svg.current!;
    const watcher = new ResizeObserver(() => { cancelAnimationFrame(frame.current); view.current = goal(); apply(); });
    watcher.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(frame.current);
      const box = el.getBoundingClientRect();
      const { cx, cy, w } = view.current;
      const next = Math.min(BOARD.w * 1.6, Math.max(0.4, w * Math.exp(Math.max(-80, Math.min(80, e.deltaY)) * 0.003)));
      const px = (e.clientX - box.left) / box.width - 0.5, py = ((e.clientY - box.top) / box.height - 0.5) * (box.height / box.width);
      view.current = { w: next, cx: cx + px * (w - next), cy: cy + py * (w - next) };
      apply();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { watcher.disconnect(); el.removeEventListener("wheel", onWheel); cancelAnimationFrame(frame.current); };
  }, [apply, goal]);

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const handlers = {
    onPointerDown: (e: React.PointerEvent) => { if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, moved: false }; },
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => {
      const d = drag.current;
      if (!d || !e.buttons) { drag.current = null; return; }
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      if (!d.moved) { d.moved = true; cancelAnimationFrame(frame.current); e.currentTarget.setPointerCapture(e.pointerId); }
      const scale = view.current.w / e.currentTarget.clientWidth;
      view.current.cx -= (e.clientX - d.x) * scale;
      view.current.cy -= (e.clientY - d.y) * scale;
      d.x = e.clientX; d.y = e.clientY;
      apply();
    },
    // A drag must not count as a click on whatever is under the pointer.
    onClickCapture: (e: React.MouseEvent) => { if (drag.current?.moved) e.stopPropagation(); drag.current = null; },
  };
  return { svg, handlers, refit: () => fly(goal()) };
}

export function Board({ model, state, moment, live, faults, path, open, selection, select }: Props) {
  const target = useMemo(() => placeOf(model, path), [model, path]);
  const camera = useCamera(target, path.length);
  const cycle = moment?.step.cycles[moment.index];
  const probe = useMemo(() => (cycle ? new Probe(model, cycle, moment!.edge) : null), [model, cycle, moment?.edge]);
  const healthy = useMemo(() => {
    const twin = moment && healthyCycle(model, moment.step, moment.index);
    return twin && new Probe(model, twin, moment.edge);
  }, [model, moment]);
  const broken = new Set(faults.map(([part, node]) => componentOf(model, part, node)));
  const ctx: LevelContext = { model, probe, live, path, open, selection, select, faults, healthy };
  const inside = path.length > 1;

  return (
    <svg ref={camera.svg} className={inside ? "board deep" : "board"} role="img" aria-label="Circuit board of the V16 processor"
         {...camera.handlers} onClick={() => select(null)} onDoubleClick={camera.refit}>
      <Substrate />
      <Copper moment={moment} probe={probe} healthy={healthy} model={model} />
      {COMPONENTS.map((c) => {
        const chosen = (selection?.kind === "component" && selection.id === c.id) || (selection?.kind === "signal" && SIGNALS.find((s) => s.name === selection.name)!.target === c.id);
        const opened = path[0] === c.id && inside;
        return (
          <g key={c.id} className={`part ${c.kind} ${chosen ? "chosen" : ""} ${opened ? "opened" : ""} ${broken.has(c.id) ? "broken" : ""}`} role="button" tabIndex={-1} aria-label={c.name}
             onClick={(e) => {
               e.stopPropagation();
               if (opened) return;
               select({ kind: "component", id: c.id });
               const first = firstLevel(c.id);
               if (first) open([c.id, first]);
             }}>
            <Face c={c} p={probe} healthy={healthy} state={state} model={model} opened={opened} />
            {(opened || (c.id === "alu" && !inside)) && <Inside c={c} ctx={opened ? ctx : { ...ctx, path: ["alu", "g:alu:0"] }} mini={!opened} />}
            {chosen && !opened && <Corners {...c} />}
            {broken.has(c.id) && !opened && <Broken x={c.x + c.w} y={c.y + (c.kind === "alu" ? 70 : 0)} />}
          </g>
        );
      })}
      <Tags moment={moment} probe={probe} healthy={healthy} />
    </svg>
  );
}

function Inside({ c, ctx, mini }: { c: Component; ctx: LevelContext; mini: boolean }) {
  const key = ctx.path[1], f = fit(levelOf(ctx.model, key), windowOf(c.id));
  return (
    <g className={mini ? "mini" : undefined} transform={`translate(${f.x} ${f.y}) scale(${f.k})`}>
      <LevelView levelKey={key} depth={1} ctx={ctx} />
    </g>
  );
}

const Corners = ({ x, y, w, h }: Rect) => (
  <path className="corners" d={`M${x - 8} ${y + 10} v-18 h18 M${x + w - 10} ${y - 8} h18 v18 M${x + w + 8} ${y + h - 10} v18 h-18 M${x + 10} ${y + h + 8} h-18 v-18`} />
);

// ---------------------------------------------------------------- the bare board

const PATHS = new Map(WIRES.map((wire) => [wire.id, trace(wire.points)]));

const Substrate = memo(function Substrate() {
  return (
    <g className="substrate">
      <rect className="mask" x={-14} y={-14} width={BOARD.w + 28} height={BOARD.h + 28} rx={16} />
      <rect className="outline" x={-6} y={-6} width={BOARD.w + 12} height={BOARD.h + 12} rx={11} />
      {[[14, 14], [BOARD.w - 14, 14]].map(([x, y]) => <g key={x}><circle className="pad" cx={x} cy={y} r={13} /><circle className="hole" cx={x} cy={y} r={7.5} /></g>)}
      {WIRES.map((wire) => <path key={wire.id} className={`copper ${wire.family}`} d={PATHS.get(wire.id)} />)}
      {WIRES.map((wire) => wire.via && <g key={wire.id}><circle className="pad" cx={wire.via[0]} cy={wire.via[1]} r={5.5} /><circle className="hole" cx={wire.via[0]} cy={wire.via[1]} r={2.4} /></g>)}
      {COMPONENTS.map((c) => {
        const horizontal = c.kind !== "mux" || c.flow !== "right";
        const n = Math.max(2, Math.round((horizontal ? c.w : c.h) / 21));
        return (
          <g key={c.id}>
            {c.kind !== "alu" && Array.from({ length: n }, (_, i) => {
              const at = ((i + 0.5) / n) * (horizontal ? c.w : c.h);
              return horizontal
                ? <g key={i} className="pin"><rect x={c.x + at - 3} y={c.y - 7} width={6} height={9} /><rect x={c.x + at - 3} y={c.y + c.h - 2} width={6} height={9} /></g>
                : <g key={i} className="pin"><rect x={c.x - 7} y={c.y + at - 3} width={9} height={6} /><rect x={c.x + c.w - 2} y={c.y + at - 3} width={9} height={6} /></g>;
            })}
            {c.id !== "address" && c.id !== "memory" && <text className="silk" x={c.x + c.w + (c.kind === "mux" && c.flow !== "right" ? 8 : 4)} y={c.y + c.h + 21} textAnchor="end">{c.code}</text>}
          </g>
        );
      })}
      <text className="silk name" x={1000} y={1016} textAnchor="middle">V16  16-BIT PROCESSOR</text>
    </g>
  );
});

// ---------------------------------------------------------------- live traces

function activeWires(model: Model, moment: Moment | null): Wire[] {
  if (!moment) return [];
  const cycles = moment.whole ? moment.step.cycles : [moment.step.cycles[moment.index]];
  return WIRES.filter((wire) => cycles.some((c) => { const p = new Probe(model, c, false); return wire.on(p, usage(p)); }));
}

function controlRoute(index: number, target: Component): [number, number][] {
  const control = COMPONENTS.find((c) => c.id === "control")!;
  const px = control.x + 20 + index * 20, lane = 197 + index * 1.8;
  if (target.kind === "ir" || target.y < 250) return [[px, 190], [px, lane], [target.x + target.w - 30, lane], [target.x + target.w - 30, target.y + target.h]];
  const side = target.kind === "mux" && target.flow !== "right" || target.kind === "register" || target.kind === "adder" || target.kind === "memory";
  if (!side) { const x = target.x + target.w / 2 + (index % 5) * 8; return [[px, 190], [px, lane], [x, lane], [x, target.y]]; }
  const x = target.x + target.w + 12 + (index % 3) * 4, y = target.y + (target.kind === "mux" ? target.h / 2 : 16 + (index % 3) * 5);
  return [[px, 190], [px, lane], [x, lane], [x, y], [target.x + target.w, y]];
}

/** Does this trace carry another value than on a healthy board? */
const wrongWire = (wire: Wire, p: Probe | null, healthy: Probe | null) => Boolean(p && healthy && wire.value(p) !== wire.value(healthy));

function Copper({ moment, probe, healthy, model }: { moment: Moment | null; probe: Probe | null; healthy: Probe | null; model: Model }) {
  const active = useMemo(() => activeWires(model, moment), [model, moment]);
  const touched = new Set(active.flatMap((w) => [w.from, w.to]));
  const order = useMemo(() => settleOrder(active), [active]);
  const hops = Math.max(0, ...order.values()) + 1, ms = moment?.ms ?? 0, each = ms / hops;
  const name = moment ? `${moment.step.cycles[moment.index].number}${moment.whole ? "w" : ""}` : "";
  return (
    <g>
      {probe && !moment!.whole && SIGNALS.map((s, i) => {
        const target = COMPONENTS.find((c) => c.id === s.target)!;
        const steers = target.kind === "mux" || s.target === "alu" || s.target === "spStep";
        const wrong = healthy !== null && probe.sig(s.name) !== healthy.sig(s.name);
        return (wrong || (probe.sig(s.name) > 0 && (!steers || touched.has(s.target))))
          && <path key={s.name} className={`copper control live ${wrong ? "wrong" : ""}`} d={trace(controlRoute(i, target), 6)} />;
      })}
      {active.map((wire) => {
        const delay = `${order.get(wire.id)! * each}ms`, duration = `${each}ms`;
        const d = PATHS.get(wire.id);
        return (
          <g key={wire.id + name}>
            <path className={`copper ${wire.family} live ${ms ? "travel" : ""} ${!moment?.whole && wrongWire(wire, probe, healthy) ? "wrong" : ""}`} d={d} pathLength={1} style={ms ? { animationDelay: delay, animationDuration: duration } : undefined} />
            {ms > 0 && <path className={`head ${wire.family}`} d={d} pathLength={1} style={{ animationDelay: delay, animationDuration: duration }} />}
          </g>
        );
      })}
    </g>
  );
}

/** Values written beside the traces that carry them. */
function Tags({ moment, probe, healthy }: { moment: Moment | null; probe: Probe | null; healthy: Probe | null }) {
  const active = useMemo(() => (probe && moment && !moment.whole ? activeWires(probe.model, moment) : []), [moment, probe]);
  const order = useMemo(() => settleOrder(active), [active]);
  if (!probe || !moment) return null;
  const hops = Math.max(0, ...order.values()) + 1, each = moment.ms / hops;
  return (
    <g className="tags">
      {active.map((wire) => {
        const value = wire.value(probe);
        if (value === "") return null;
        const say = (v: string | number) => (typeof v === "string" ? v : wire.id === "trapVec" ? String(v) : hex(v));
        const wrong = wrongWire(wire, probe, healthy);
        const text = wrong ? `${say(value)} not ${say(wire.value(healthy!)) || "0"}` : say(value);
        const width = text.length * 12.6 + 14;
        return (
          <g key={wire.id + moment.step.cycles[moment.index].number} className={`tag ${wire.family} ${moment.ms ? "arrive" : ""} ${wrong ? "wrong" : ""}`}
             transform={`translate(${wire.tag[0]} ${wire.tag[1]})`} style={moment.ms ? { animationDelay: `${(order.get(wire.id)! + 0.6) * each}ms` } : undefined}>
            <rect x={-width / 2} y={-13} width={width} height={26} rx={3} /><text y={7}>{text}</text>
          </g>
        );
      })}
    </g>
  );
}

// ---------------------------------------------------------------- faces of the parts

interface FaceProps { c: Component; p: Probe | null; healthy: Probe | null; state: CpuState; model: Model; opened: boolean }

function Cells({ value, x, y, size = 8, rows = 2, width = 16 }: { value: number; x: number; y: number; size?: number; rows?: number; width?: number }) {
  const perRow = width / rows;
  return <>{bits(value, width).map((b, i) => (
    <rect key={i} className={b ? "bit on" : "bit"} x={x + (i % perRow) * (size + 3) + Math.floor((i % perRow) / 4) * 4} y={y + Math.floor(i / perRow) * (size + 5)} width={size} height={size} />
  ))}</>;
}

/** What a register shows before anything has run. */
function resting(state: CpuState, name: string): number {
  const known: Record<string, number> = { PC: state.pc, NPC: state.pc, SP: state.sp, FLAGS: state.flags, IR: state.ir, EXT: state.ext };
  return known[name] ?? (/^R\d$/.test(name) ? state.r[Number(name[1])] : 0);
}

function Face({ c, p, healthy, state, model, opened }: FaceProps) {
  const value = c.reg ? (p ? p.reg(c.reg) : resting(state, c.reg)) : 0;
  const store = p && c.reg ? writeEnable(p, c.reg) === 1 : false;
  const latched = store && p!.edge;
  const bad = c.reg && wrongRegister(p, healthy, c.reg) ? "wrong" : "";
  const { x, y, w, h } = c;
  const body = <rect className="body" x={x} y={y} width={w} height={h} rx={5} />;
  const flash = latched && <rect key={p!.cycle.number} className="edge" x={x} y={y} width={w} height={h} rx={5} />;
  if (opened) return c.id === "alu" ? <path className="body" d={aluShape(c)} /> : body;
  switch (c.kind) {
    case "register":
      return (
        <>
          {body}{flash}
          <text className="label" x={x + 12} y={y + 23}>{c.name}</text>
          {store && !p!.edge && <text className="ready" x={x + w - 10} y={y + 21} textAnchor="end">store</text>}
          <text className={`value ${bad}`} x={x + 11} y={y + h - 13}>{hex(value)}</text>
          {c.id === "flags"
            ? ["Z", "C", "N", "V"].map((name, i) => <g key={name} className={value >> i & 1 ? "flag on" : "flag"} transform={`translate(${x + 92 + i * 23} ${y + h - 34})`}><rect width={20} height={24} rx={2} /><text x={10} y={18}>{name}</text></g>)
            : <Cells value={value} x={x + 90} y={y + h - 30} />}
          <path className="triangle" d={`M${x} ${y + h - 18} l9 6 l-9 6`} />
        </>
      );
    case "ir": {
      const fields = [["opcode", 6, 0], ["Rd", 3, 6], ["Ra", 3, 9], ["Rb  mode", 4, 12]] as const;
      return (
        <>
          {body}{flash}
          <text className="label" x={x + 12} y={y + 23}>{c.name}</text>
          <text className={`value small ${bad}`} x={x + w - 12} y={y + 24} textAnchor="end">{hex(value)}</text>
          {fields.map(([name, count, first], f) => {
            const left = x + 12 + first * 18.4 + f * 7;
            return (
              <g key={name} className={`field f${f}`}>
                <rect x={left} y={y + 34} width={count * 18.4} height={30} rx={2} />
                {bits(value).slice(first, first + count).map((b, i) => <text key={i} className={b ? "fbit on" : "fbit"} x={left + i * 18.4 + 9} y={y + 56}>{b}</text>)}
                <text className="note" x={left} y={y + 84}>{name}</text>
              </g>
            );
          })}
        </>
      );
    }
    case "mux": {
      const n = c.choices!.length, select = p ? p.in(c.id, "Sel") : -1;
      const used = p && SIGNALS.find((s) => s.name === c.select)!;
      const inset = 16;
      const shape = c.flow === "down" ? `M${x} ${y} H${x + w} L${x + w - inset} ${y + h} H${x + inset} Z`
        : c.flow === "up" ? `M${x + inset} ${y} H${x + w - inset} L${x + w} ${y + h} H${x} Z`
        : `M${x} ${y} L${x + w} ${y + inset} V${y + h - inset} L${x} ${y + h} Z`;
      const busy = p && WIRES.some((wire) => wire.from === c.id && wire.on(p, usage(p)));
      const incoming = WIRES.filter((wire) => wire.to === c.id);
      const port = (i: number): [number, number] | null => {
        const wire = incoming.find((candidate) => MUX_INPUT[candidate.id] === i);
        return wire ? wire.points.at(-1)! : c.flow === "right" ? [x, y + ((i + 0.5) / n) * h] : null;
      };
      const from = select >= 0 ? port(select) : null;
      const out = c.flow === "down" ? [x + w / 2, y + h] : c.flow === "up" ? [x + w / 2, y] : [x + w, y + h / 2];
      return (
        <>
          <path className="body" d={shape} />
          {from && <path className={busy ? "through" : "through idle"} d={c.flow === "right" ? `M${from} C${x + w * 0.6} ${from[1]} ${x + w * 0.4} ${out[1]} ${out}` : `M${from} C${from[0]} ${y + h / 2} ${out[0]} ${y + h / 2} ${out}`} />}
          {c.flow === "right"
            ? <text className="label" x={x + w / 2 + 1} y={y + h / 2 + 8} textAnchor="middle">{c.name}</text>
            : <text className="label small" x={x + w / 2} y={y + h / 2 + 6} textAnchor="middle">{c.name}</text>}
          {used && <title>{`${c.select} = ${signalText(used, p.sig(c.select!))}`}</title>}
        </>
      );
    }
    case "adder":
      return <>{body}<text className="label" x={x + 14} y={y + 29}>{c.name}</text>
        {p && <text className="value small" x={x + w - 12} y={y + 30} textAnchor="end">{hex(p.out(c.part!, "Y"))}</text>}</>;
    case "unit": {
      if (c.id === "control") {
        const now = p ? (p.edge ? model.structure.states[p.cycle.after[model.register("STATE")]] : p.state) : "";
        return (
          <>
            {body}
            <text className="label" x={x + 14} y={y + 26}>{c.name}</text>
            <text className={`state ${wrongRegister(p, healthy, "STATE") ? "alarm" : ""}`} x={x + 14} y={y + 66}>{now || "idle"}</text>
            <text className="note" x={x + 14} y={y + 92}>{!p ? "" : p.state === "FETCH" ? "reading the next instruction" : `executing ${p.instruction}`}</text>
            {model.structure.states.slice(0, 10).map((name, i) => <rect key={name} className={name === now ? "bit violet on" : "bit"} x={x + 14 + i * 25} y={y + 112} width={19} height={19} rx={2}><title>{name}</title></rect>)}
            {SIGNALS.map((s, i) => <rect key={s.name} className={p && p.sig(s.name) ? "bit violet on" : "bit"} x={x + 286 + (i % 8) * 22} y={y + 36 + Math.floor(i / 8) * 36} width={17} height={26} rx={2}><title>{p ? `${s.name} = ${signalText(s, p.sig(s.name))}` : s.name}</title></rect>)}
          </>
        );
      }
      if (c.id === "decoder") {
        const lines = p ? p.out("decoder", "I") : 0;
        return (
          <>
            {body}
            <text className="label" x={x + 14} y={y + 26}>{c.name}</text>
            <text className="state" x={x + 14} y={y + 64}>{p?.instruction}</text>
            {model.instructions.map((name, i) => <rect key={name} className={bitOf(lines, i) ? "bit violet on" : "bit"} x={x + 14 + (i % 9) * 17.5} y={y + 82 + Math.floor(i / 9) * 14} width={12} height={9}><title>{name}</title></rect>)}
          </>
        );
      }
      if (c.id === "address") {
        const there = p && deviceOf(p), ram = p?.out("address", "RAM") === 1, lines = p ? p.out("address", "CS") : 0;
        return (
          <>
            {body}
            <text className="label small" x={x + 12} y={y + 22}>{c.name}</text>
            {["RAM", ...CHIPS].map((name, i) => <rect key={name} className={(i ? bitOf(lines, i - 1) : ram) ? "bit violet on" : "bit"} x={x + 12 + i * 12 + (i ? 4 : 0)} y={y + 32} width={9} height={14}><title>{name}</title></rect>)}
            <text className={there || ram ? "pickname" : "note"} x={x + 12} y={y + 68}>{there ? there.chip : ram ? "main memory" : p && usage(p).fetch ? "fetch" : "not used"}</text>
          </>
        );
      }
      if (c.id === "interrupt") {
        const take = p?.out("interrupt", "Take") === 1, ask = p ? p.in("interrupt", "Ask") : 0, may = p ? p.in("interrupt", "Enable") : 0;
        return (
          <>
            {body}
            <text className="label small" x={x + 9} y={y + 26}>{c.name}</text>
            <text className="state" x={x + 9} y={y + 62}>{take ? "IRQ" : "none"}</text>
            <text className="note tiny" x={x + 44} y={y + 82}>asks may</text>
            {["key", "time", "tone", "panel"].map((name, i) => (
              <g key={name}>
                <text className="note tiny" x={x + 9} y={y + 98 + i * 14}>{name}</text>
                <rect className={ask >> i & 1 ? "bit violet on" : "bit"} x={x + 50} y={y + 88 + i * 14} width={15} height={11} />
                <rect className={may >> i & 1 ? "bit violet on" : "bit"} x={x + 78} y={y + 88 + i * 14} width={15} height={11} />
              </g>
            ))}
          </>
        );
      }
      const raised = p?.sig("TrapReq") === 1;
      return (
        <>
          {body}
          <text className="label" x={x + 14} y={y + 26}>{c.name}</text>
          <text className={raised ? "state alarm" : "state"} x={x + 14} y={y + 66}>{raised ? "TRAP" : "none"}</text>
          <text className="note" x={x + 14} y={y + 94}>{raised ? `vector ${p!.out("trap", "VEC")}` : "priority encoder"}</text>
          <Cells value={raised ? p!.out("trap", "VEC") : 0} x={x + 14} y={y + 110} size={14} rows={1} width={4} />
        </>
      );
    }
    case "clock": {
      const high = p?.edge ?? false;
      return (
        <>
          {body}
          <text className="label" x={x + 12} y={y + 23}>{c.name}</text>
          <path className={high ? "wave high" : "wave"} d={`M${x + 12} ${y + 56} h18 v-22 h22 v22 h22 v-22 h22 v22 h22`} />
          <path className="wave now" d={high ? `M${x + 118} ${y + 56} v-22 h54` : `M${x + 118} ${y + 56} h54`} />
          <text className="note" x={x + 12} y={y + 84}>{p ? `cycle ${p.cycle.number.toLocaleString()}${p.cycle.wait ? ` to ${(p.cycle.number + p.cycle.repeat - 1).toLocaleString()}` : ""}` : "stopped"}</text>
        </>
      );
    }
    case "memory": {
      const access = p?.cycle.access ?? 0, stage = p ? usage(p) : null;
      const data = stage && (stage.read || stage.write) && !stage.io;
      return (
        <>
          {body}
          <text className="label small" x={x + 12} y={y + 22}>{c.name}</text>
          <text className="note tiny" x={x + 12} y={y + 42}>address</text>
          <text className="note tiny" x={x + 112} y={y + 42}>data</text>
          <text className="value" x={x + 12} y={y + 68}>{data ? hex(p!.cycle.address) : "----"}</text>
          <text className="value" x={x + 112} y={y + 68}>{data ? hex(p!.cycle.data) : "----"}</text>
          <g className={data && access === 1 ? "lamp on" : "lamp"}><rect x={x + 12} y={y + 82} width={58} height={28} rx={3} /><text x={x + 41} y={y + 102}>read</text></g>
          <g className={data && access === 2 ? "lamp on" : "lamp"}><rect x={x + 76} y={y + 82} width={58} height={28} rx={3} /><text x={x + 105} y={y + 102}>write</text></g>
          {data && <text className="note strong" x={x + 146} y={y + 102}>{p!.cycle.outcome === 1 ? "hit" : p!.cycle.outcome === 2 ? "miss" : ""}<title>Answer of the cache model. A miss takes longer.</title></text>}
        </>
      );
    }
    case "bank":
      return (
        <>
          {body}
          {Array.from({ length: 8 }, (_, i) => {
            const held = p ? p.reg(`R${i}`) : state.r[i];
            const writes = p ? bitOf(p.out("write", "WE"), i) === 1 : false;
            const u = p && usage(p);
            const read = p && u && !p.edge && (u.alu || u.write || u.wb || u.decode) && ((["A", "B", "D"] as const).some((port) => readsPort(p, port) && p.in(`read${port}`, "Sel") === i));
            const top = y + 10 + i * 48;
            return (
              <g key={i} className={`row ${read ? "read" : ""}`}>
                <rect className="cellrow" x={x + 8} y={top} width={w - 16} height={43} rx={3} />
                {writes && (p!.edge ? <rect key={p!.cycle.number} className="edge" x={x + 8} y={top} width={w - 16} height={43} rx={3} /> : <rect className="waiting" x={x + 8} y={top} width={w - 16} height={43} rx={3} />)}
                <text className="label" x={x + 18} y={top + 29}>R{i}</text>
                <Cells value={held} x={x + 60} y={top + 11} size={8} />
                <text className={`value ${wrongRegister(p, healthy, `R${i}`) ? "wrong" : ""}`} x={x + w - 17} y={top + 31} textAnchor="end">{hex(held)}</text>
              </g>
            );
          })}
        </>
      );
    case "word":
      if (c.id === "devices") {
        const there = p && deviceOf(p);
        return (
          <>
            {body}
            <text className="label small" x={x + 12} y={y + 22}>{c.name}</text>
            <text className="pickname" x={x + w - 12} y={y + 22} textAnchor="end">{there?.chip}</text>
            <text className="value" x={x + 12} y={y + 64}>{there ? hex(p!.cycle.data) : "----"}</text>
            <text className="note tiny" x={x + 88} y={y + 46}>{there ? (p!.cycle.access === 2 ? "write" : "read") : ""}</text>
            <text className="note tiny strong" x={x + 88} y={y + 64}>{there?.register}</text>
          </>
        );
      }
      return <>{body}<text className="label small" x={x + 12} y={y + 24}>{c.name}</text><text className="note" x={x + 12} y={y + 48}>word level</text>
        <text className="value small" x={x + 12} y={y + 78}>{p && p.sig("AluS") === 7 ? hex(p.cycle.external) : "----"}</text></>;
    case "alu": {
      const u = p && usage(p);
      const names = ["add", "AND", "OR", "XOR", "NOT", "shift left", "shift right", p?.instruction ?? ""];
      const op = !u?.alu ? "ALU" : p!.sig("AluS") === 0 ? (p!.sig("Sub") ? "subtract" : "add") : names[p!.sig("AluS")];
      return (
        <>
          <path className="body" d={aluShape(c)} />
          <text className="state" x={x + 46} y={y + 92}>{op}</text>
          <text className="note" x={x + 12} y={y + 56}>A</text><text className="note" x={x + 12} y={y + 338}>B</text>
          <text className="value" x={x + 30} y={y + 340}>{u?.alu ? hex(p!.in("alu", "B")) : ""}</text>
          <text className="value" x={x + 30} y={y + 58}>{u?.alu ? hex(p!.in("alu", "A")) : ""}</text>
          <text className="note" x={x + 154} y={y + 316}>result</text>
          <text className={`value large ${u?.alu && healthy && p!.out("alu", "R") !== healthy.out("alu", "R") ? "wrong" : ""}`} x={x + 154} y={y + 350}>{u?.alu ? hex(p!.out("alu", "R")) : "----"}</text>
        </>
      );
    }
  }
}

const aluShape = ({ x, y, w, h }: Rect) =>
  `M${x} ${y} L${x + w} ${y + 70} V${y + h - 70} L${x} ${y + h} V${y + 232} L${x + 22} ${y + 200} L${x} ${y + 168} Z`;

/** Which multiplexer input each trace is soldered to. */
const MUX_INPUT: Record<string, number> = {
  npcPC: 0, extPC: 1, memPC: 2, pcFetch: 0, npcFetch: 1, fetchAddr: 0, aoAddr: 1, spAddr: 2, vecAddr: 3,
  rdData: 0, npcData: 1, flagsData: 2, aoWB: 0, mdrWB: 1, raWB: 2, extWB: 3, raA: 0, rdA: 1, spA: 2,
  rbB: 0, extB: 1, raB: 2, countB: 4, aluFlag: 0, memFlag: 1,
};

/** Is the value at this read port used in the cycle? */
function readsPort(p: Probe, port: "A" | "B" | "D"): boolean {
  const u = usage(p);
  if (u.decode) return true;
  if (port === "A") return (u.alu && (p.in("muxA", "Sel") === 0 || p.in("muxB", "Sel") === 2)) || (u.wb && p.in("muxWB", "Sel") === 2);
  if (port === "B") return u.alu && p.in("muxB", "Sel") === 0;
  return (u.alu && p.in("muxA", "Sel") === 1) || (u.write && p.in("muxData", "Sel") === 0);
}
