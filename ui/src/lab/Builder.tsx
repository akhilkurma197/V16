// The circuit builder: draw a half adder, then a full adder, and put sixteen of them into the CPU.
// Every 0 and 1 on the drawing and in the table comes from the gate simulator.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type AdderChoice, type DrawingCheck } from "../api";
import { GateSymbol } from "../board/Gate";
import { GATE } from "../board/levels";
import type { GateType } from "../hardware";
import { AREA, EMPTY, EXAMPLES, GATES, INPUTS, LIMIT, OUTPUTS, inputY, keepSketch, outputY, readSketch, tidy, toDrawing, type Placed, type Sketch, type Source, type Stage } from "./drawing";

interface Props { tabs: ReactNode; fitted: boolean; fit: (adder: AdderChoice, show: boolean) => Promise<void>; compare: () => void }
/** Where a wire ends: an input of a gate, or an output of the drawing. */
type End = { gate: number; pin: 0 | 1 } | { out: 0 | 1 };
const PINS = (type: GateType): readonly (0 | 1)[] => (type === "NOT" ? [0] : [0, 1]);
const TASK: Record<Stage, string> = {
  half: "Add two bits. S is the sum and C is the carry, so that A + B = 2C + S.",
  full: "Add three bits, so that A + B + Cin = 2Cout + S. Cin is the carry from the bit on the right.",
};

export function Builder({ tabs, fitted, fit, compare }: Props) {
  const [stage, setStage] = useState<Stage>("half");
  const [sketch, setSketch] = useState<Sketch>(() => readSketch("half"));
  const [check, setCheck] = useState<{ drawing: string; result: DrawingCheck } | null>(null);
  const [failed, setFailed] = useState("");
  const [row, setRow] = useState(1);
  const [chosen, setChosen] = useState<number | null>(null);
  const [from, setFrom] = useState<Source>(null);                    // a wire that has begun and has no end yet
  const [pointer, setPointer] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);
  const undo = useRef<Sketch[]>([]);
  const drag = useRef<{ id: number; dx: number; dy: number; before: Sketch } | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const drawing = toDrawing(stage, sketch), key = JSON.stringify(drawing);
  useEffect(() => keepSketch(stage, sketch), [stage, sketch]);
  useEffect(() => {
    let stale = false;
    api.draw(JSON.parse(key)).then((result) => { if (!stale) { setCheck({ drawing: key, result }); setFailed(""); } })
      .catch((e: Error) => { if (!stale) setFailed(e.message); });
    return () => { stale = true; };
  }, [key]);
  const r = check?.drawing === key ? check.result : null;
  const shown = r?.rows[Math.min(row, r.rows.length - 1)];

  const remember = (before: Sketch) => { undo.current = [...undo.current.slice(-99), before]; };
  const change = (next: Sketch) => { remember(sketch); setSketch(next); };
  const choose = (to: Stage) => {
    undo.current = [];
    setStage(to); setSketch(readSketch(to)); setCheck(null); setChosen(null); setFrom(null); setRow(1);
  };

  const add = (type: GateType) => {
    const id = Math.max(0, ...sketch.gates.map((g) => g.id)) + 1;
    // The first free place, column by column.
    const spots = Array.from({ length: 48 }, (_, i) => [200 + Math.floor(i / 6) * 84, 60 + (i % 6) * 88]);
    const [x, y] = spots.find(([x, y]) => sketch.gates.every((g) => Math.abs(g.x - x) > 70 || Math.abs(g.y - y) > 50)) ?? spots[0];
    change({ ...sketch, gates: [...sketch.gates, { id, type, x, y, from: [null, null] }] });
    setChosen(id);
  };
  const connect = (end: End, source: Source) => {
    change("out" in end
      ? { ...sketch, outs: sketch.outs.map((s, i) => (i === end.out ? source : s)) as Sketch["outs"] }
      : { ...sketch, gates: sketch.gates.map((g) => (g.id === end.gate ? { ...g, from: g.from.map((s, i) => (i === end.pin ? source : s)) as Placed["from"] } : g)) });
    setFrom(null);
  };
  const remove = (id: number) => {
    const cut = (s: Source) => (s === id ? null : s);
    change({ gates: sketch.gates.filter((g) => g.id !== id).map((g) => ({ ...g, from: [cut(g.from[0]), cut(g.from[1])] })), outs: [cut(sketch.outs[0]), cut(sketch.outs[1])] });
    setChosen(null);
    setFrom(null);
  };
  const back = () => { const last = undo.current.pop(); if (last) { setSketch(last); setChosen(null); setFrom(null); } };
  const move = useCallback((id: number, x: number, y: number) => setSketch((s) => ({ ...s, gates: s.gates.map((g) => (g.id === id
    ? { ...g, x: Math.round(Math.min(AREA.right - 110, Math.max(AREA.left + 40, x))), y: Math.round(Math.min(AREA.h - 26, Math.max(26, y))) } : g)) })), []);

  const at = (e: React.PointerEvent): [number, number] => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };
  const keys = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); back(); }
    else if (e.key === "Escape") { setFrom(null); setChosen(null); }
    else if (chosen !== null && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); remove(chosen); }
    else if (chosen !== null && e.key.startsWith("Arrow")) {
      const g = sketch.gates.find((g) => g.id === chosen);
      if (!g) return;
      e.preventDefault();
      move(chosen, g.x + (e.key === "ArrowRight" ? 10 : e.key === "ArrowLeft" ? -10 : 0), g.y + (e.key === "ArrowDown" ? 10 : e.key === "ArrowUp" ? -10 : 0));
    }
  };

  const index = (id: Source) => sketch.gates.findIndex((g) => g.id === id);
  const value = (s: Source) => (s === null || !shown ? null : typeof s === "string" ? shown.in[INPUTS[stage].indexOf(s)] : shown.gates[index(s)]);
  const place = (s: Source): [number, number] => {
    if (typeof s === "string") return [AREA.left, inputY(stage, INPUTS[stage].indexOf(s))];
    const g = sketch.gates[index(s)];
    return [g.x + GATE.w, g.y];
  };
  const target = (end: End): [number, number] => {
    if ("out" in end) return [AREA.right, outputY(end.out)];
    const g = sketch.gates[index(end.gate)];
    return [g.x, g.type === "NOT" ? g.y : g.y + (end.pin ? 10 : -10)];
  };
  const sources: Source[] = [...INPUTS[stage], ...sketch.gates.map((g) => g.id)];
  const route = ([x1, y1]: [number, number], [x2, y2]: [number, number], lane: number) => {
    if (x2 - x1 < 24) return `M${x1} ${y1} h10 V${Math.max(y1, y2) + 34 + lane * 3} H${x2 - 12 - lane * 2} V${y2} H${x2}`;
    return `M${x1} ${y1} H${Math.max(x1 + 8, x2 - 14 - (lane % 8) * 7)} V${y2} H${x2}`;
  };
  const wires: { end: End; from: Source }[] = [
    ...sketch.gates.flatMap((g) => PINS(g.type).map((pin) => ({ end: { gate: g.id, pin }, from: g.from[pin] }))),
    ...([0, 1] as const).map((out) => ({ end: { out }, from: sketch.outs[out] })),
  ];
  const trouble = new Set(r?.problems.flatMap((p) => p.gates.map((g) => sketch.gates[g]?.id)) ?? []);
  const pressed = (e: React.KeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), true);
  const starting = (s: Source) => ({
    role: "button", tabIndex: 0, className: from === s ? "pin armed" : "pin",
    "aria-label": typeof s === "string" ? `Wire from ${s}` : `Wire from ${sketch.gates[index(s)].type} gate ${index(s) + 1}`,
    onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); setFrom(from === s ? null : s); setPointer(at(e)); },
    onKeyDown: (e: React.KeyboardEvent) => { if (pressed(e)) { setFrom(from === s ? null : s); setPointer(null); } },
  });
  const ending = (end: End, now: Source, name: string) => ({
    role: "button", tabIndex: 0, className: from !== null ? "pin open" : "pin", "aria-label": `${name}${now === null ? ", no wire" : ""}`,
    onPointerUp: () => { if (from !== null) connect(end, from); },
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      if (from === null && now !== null) { connect(end, null); setFrom(now); setPointer(at(e)); }       // takes the end of the wire along
    },
    onKeyDown: (e: React.KeyboardEvent) => { if (pressed(e) && (from !== null || now !== null)) connect(end, from); },
  });

  const wrongRows = r?.complete ? r.rows.flatMap((x, i) => (x.out.some((v, k) => v !== x.want[k]) ? [i] : [])) : [];
  const name = stage === "half" ? "half adder" : "full adder";
  const mistaken = r?.complete && !r.correct;
  const put = async () => { setBusy(true); await fit(drawing, true); setBusy(false); };

  return (
    <section className="lab-page">
      <div className="over">{tabs}<span className="source sG">Gate simulation</span></div>
      <div className="builder" onKeyDown={keys}>
        <div className="palette">
          <div className="steps" role="tablist" aria-label="What to build">
            {(["half", "full"] as const).map((s, i) => <button key={s} role="tab" aria-selected={stage === s} onClick={() => choose(s)}>{i + 1}. {s === "half" ? "Half adder" : "Full adder"}</button>)}
          </div>
          {GATES.map((type) => (
            <button key={type} className="part" disabled={sketch.gates.length >= LIMIT} onClick={() => add(type)} aria-label={`Add ${type} gate`}>
              <svg viewBox="-8 -24 78 48" aria-hidden="true"><GateSymbol type={type} /></svg><span>{type}</span>
            </button>
          ))}
          <div className="edit">
            <button onClick={back} disabled={!undo.current.length}>Undo</button>
            <button onClick={() => change(tidy(stage, sketch))} disabled={!sketch.gates.length}>Tidy</button>
            <button onClick={() => change(EMPTY)} disabled={!sketch.gates.length}>Clear</button>
            <select aria-label="Examples" value="" onChange={(e) => { change(tidy(stage, EXAMPLES[stage][Number(e.target.value)][1])); setChosen(null); }}>
              <option value="" disabled>Examples</option>
              {EXAMPLES[stage].map(([title], i) => <option key={title} value={i}>{title}</option>)}
            </select>
          </div>
        </div>

        <svg ref={svg} className="drawing" viewBox={`0 0 ${AREA.w} ${AREA.h}`} aria-label={`Drawing of your ${name}`}
             onPointerDown={() => { setChosen(null); setFrom(null); }}
             onPointerMove={(e) => {
               const [x, y] = at(e);
               if (drag.current) move(drag.current.id, x - drag.current.dx, y - drag.current.dy);
               else if (from !== null) setPointer([x, y]);
             }}
             onPointerUp={() => {
               const d = drag.current;
               drag.current = null;
               if (d && d.before !== sketch) remember(d.before);
             }}>
          <defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="0.9" /></pattern></defs>
          <rect width={AREA.w} height={AREA.h} fill="url(#dots)" />
          {wires.map((w, i) => w.from !== null && <path key={i} className={value(w.from) ? "net on" : "net"} d={route(place(w.from), target(w.end), sources.indexOf(w.from))} />)}
          {from !== null && pointer && <path className="net begun" d={`M${place(from).join(" ")} L${pointer.join(" ")}`} />}
          {INPUTS[stage].map((n, i) => {
            const y = inputY(stage, i), v = value(n);
            return (
              <g key={n} className={v ? "terminal on" : "terminal"}>
                <text x={4} y={y + 6}>{n}</text><text className="v" x={AREA.left - 14} y={y + 6} textAnchor="end">{v}</text>
                <g {...starting(n)}><circle className="hit" cx={AREA.left} cy={y} r={15} /><circle cx={AREA.left} cy={y} r={6} /></g>
              </g>
            );
          })}
          {sketch.gates.map((g, i) => (
            <g key={g.id} transform={`translate(${g.x} ${g.y})`} className={`gate ${value(g.id) ? "on" : ""} ${g.id === chosen ? "chosen" : ""} ${trouble.has(g.id) ? "trouble" : ""}`}>
              <g role="button" tabIndex={0} aria-label={`${g.type} gate ${i + 1}`} onFocus={() => setChosen(g.id)}
                 onPointerDown={(e) => {
                   e.stopPropagation();
                   const [x, y] = at(e);
                   setChosen(g.id); setFrom(null);
                   drag.current = { id: g.id, dx: x - g.x, dy: y - g.y, before: sketch };
                 }}>
                <rect className="hit" x={-10} y={-24} width={GATE.w + 20} height={48} /><GateSymbol type={g.type} />
              </g>
              <text className="gate-value" x={GATE.w + 3} y={-9}>{value(g.id)}</text>
              <g {...starting(g.id)}><circle className="hit" cx={GATE.w} r={12} /><circle cx={GATE.w} r={5} /></g>
              {PINS(g.type).map((pin) => {
                const y = g.type === "NOT" ? 0 : pin ? 10 : -10;
                return (
                  <g key={pin} {...ending({ gate: g.id, pin }, g.from[pin], `${g.type} gate ${i + 1}, input ${pin + 1}`)}>
                    <rect className="hit" x={-20} y={y - 10} width={22} height={20} /><circle cy={y} r={4.5} className={g.from[pin] === null ? "free" : ""} />
                  </g>
                );
              })}
            </g>
          ))}
          {OUTPUTS[stage].map((n, i) => {
            const y = outputY(i), v = shown?.out[i] ?? null, wrong = v !== null && v !== shown!.want[i];
            return (
              <g key={n} className={`terminal ${v ? "on" : ""} ${wrong ? "wrong" : ""}`}>
                <g {...ending({ out: i as 0 | 1 }, sketch.outs[i], `Output ${n}`)}>
                  <circle className="hit" cx={AREA.right} cy={y} r={16} /><circle cx={AREA.right} cy={y} r={6} className={sketch.outs[i] === null ? "free" : ""} />
                </g>
                <text className="v" x={AREA.right + 12} y={y + 6}>{v}</text><text x={AREA.right + 30} y={y + 6}>{n}</text>
              </g>
            );
          })}
          {!sketch.gates.length && <text className="begin" x={AREA.w / 2 - 5} y={AREA.h / 2}>Choose a gate above. Then drag from an output dot to an input dot to connect them.</text>}
        </svg>

        <aside className="verdict">
          <h2>Your {name}</h2>
          <p>{TASK[stage]}</p>
          {r && (
            <table className="truth check">
              <thead><tr>{[...r.inputs, ...r.outputs].map((n) => <th key={n}>{n}</th>)}<th colSpan={2}>needed</th></tr></thead>
              <tbody>
                {r.rows.map((x, i) => (
                  <tr key={i} className={i === row ? "on" : ""} onClick={() => setRow(i)}>
                    {x.in.map((v, k) => <td key={k}>{k ? v : <button aria-label={`Try inputs ${x.in.join(" ")}`} aria-pressed={i === row}>{v}</button>}</td>)}
                    {x.out.map((v, k) => <td key={k} className={v === null ? "" : v === x.want[k] ? "right" : "wrong"}><b>{v ?? "·"}</b></td>)}
                    {x.want.map((v, k) => <td key={k} className="want">{v}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className={`said ${r?.correct ? "good" : wrongRows.length || failed ? "bad" : ""}`} role="status">
            {failed || (!r ? "" : !r.complete ? <ul>{r.problems.slice(0, 4).map((p, i) => <li key={i}>{p.text}.</li>)}</ul>
              : r.correct ? `Correct in all ${r.rows.length} rows.`
              : <>Wrong in {wrongRows.length} of {r.rows.length} rows. <button className="link" onClick={() => setRow(wrongRows[0])}>Show the first one</button></>)}
          </div>
          {r?.complete && <p className="hint">{r.gates} {r.gates === 1 ? "gate" : "gates"}. The slowest output waits for {r.depth} in a row.</p>}
          {stage === "half"
            ? <button className={r?.correct ? "primary" : ""} onClick={() => choose("full")}>Go on to the full adder</button>
            : <>
                <button className="primary" disabled={!r?.complete || busy} onClick={put}>{busy ? "Building the ALU…" : mistaken ? "Install it anyway" : "Install in the CPU"}</button>
                <p className="hint">{mistaken
                  ? "The ALU gets sixteen copies. The engine still knows the right answers, so the first wrong sum will be found and shown."
                  : "Puts sixteen copies into the ALU, each carry going to the next. Programs on the board then add with your gates."}{fitted && " One of your adders is in the ALU now."}</p>
                <button disabled={!r?.complete} onClick={compare}>Compare with other adders</button>
              </>}
        </aside>
      </div>
    </section>
  );
}
