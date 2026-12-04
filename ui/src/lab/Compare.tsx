// Ways to build a 16-bit adder, given the same numbers at the same moment.
// Gate counts come from the netlists, and every time from the unit-delay simulation of those gates.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, hex, type AdderChoice, type AdderFacts, type Drawing } from "../api";
import type { Circuit, Settling } from "../hardware";

type Kind = "ripple" | "lookahead" | "own";
interface Props { tabs: ReactNode; now: number; own: Drawing; fit: (adder: AdderChoice, show: boolean) => Promise<void>; build: () => void }
interface Run { record: Settling; average: number }
interface Entrant { kind: Kind; facts: AdderFacts; circuit: Circuit }

const ABOUT: Record<Kind, string> = {
  ripple: "Sixteen full adders in a row. Each waits for the carry of the one before.",
  lookahead: "Works out the carries from all the bits at once, with more gates.",
  own: "Sixteen copies of the full adder in the circuit builder.",
};
const TRY: [string, number, number, boolean][] = [
  ["Longest carry", 0xffff, 1, false], ["No carries", 0x5555, 0xaaaa, false], ["Short carries", 0x1234, 0x0ff1, false], ["Subtract", 0x8000, 1, true],
];
const MS = 110;                              // screen time for one gate delay
/** Inputs for the average: all different, and the same ones every time. */
const MANY = Array.from({ length: 64 }, (_, i) => [(i * 40503 + 12345) & 0xffff, (i * 30011 + 54321) & 0xffff, 0]);
const finish = (r: Settling, step: number) => r.steps[step].changes.at(-1)?.[0] ?? 0;
const number = (text: string) => (/^[0-9a-f]{1,4}$/i.test(text) ? parseInt(text, 16) : null);

export function Compare({ tabs, now, own, fit, build }: Props) {
  const [entrants, setEntrants] = useState<Entrant[]>([]);
  const [a, setA] = useState("FFFF");
  const [b, setB] = useState("0001");
  const [sub, setSub] = useState(false);
  const [race, setRace] = useState<{ key: string; runs: Map<Kind, Run> } | null>(null);
  const [time, setTime] = useState(Infinity);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const frame = useRef(0);
  const drawn = JSON.stringify(own), x = number(a), y = number(b), key = `${x} ${y} ${sub}`;

  const play = (last: number) => {
    cancelAnimationFrame(frame.current);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setTime(Infinity); return; }
    const start = performance.now();
    const tick = (t: number) => {
      const at = Math.max(0, Math.floor((t - start) / MS));
      setTime(at);
      if (at < last) frame.current = requestAnimationFrame(tick);
    };
    setTime(0);
    frame.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    let stale = false;
    const load = async () => {
      const facts = await api.adders(JSON.parse(drawn));                 // also builds the user's adder, so it comes first
      const circuits = await api.circuits();
      if (!stale) setEntrants((["ripple", "lookahead", "own"] as const).flatMap((kind) => {
        const f = facts[kind], circuit = circuits.find((c) => c.name === f?.circuit);
        return f && circuit ? [{ kind, facts: f, circuit }] : [];
      }));
    };
    load().catch((e: Error) => setError(e.message));
    return () => { stale = true; };
  }, [drawn, now]);

  useEffect(() => {
    if (x === null || y === null || !entrants.length) return;
    let stale = false;
    Promise.all(entrants.map(async ({ kind, circuit: { name } }): Promise<[Kind, Run]> => {
      const [record, many] = await Promise.all([api.settle({ circuit: name }, [[0, 0, 0], [x, y, Number(sub)]]), api.settle({ circuit: name }, MANY)]);
      return [kind, { record, average: many.steps.reduce((t, _, i) => t + finish(many, i), 0) / many.steps.length }];
    })).then((runs) => {
      if (stale) return;
      setRace({ key, runs: new Map(runs) });
      play(Math.max(...runs.map(([, r]) => finish(r.record, 0))));
    }).catch((e: Error) => { if (!stale) setError(e.message); });
    return () => { stale = true; cancelAnimationFrame(frame.current); };
  }, [key, entrants.map((e) => e.circuit.name + e.facts.gates + e.facts.wrong).join()]);

  const runs = race?.key === key ? race.runs : new Map<Kind, Run>();
  const end = Math.max(0, ...[...runs.values()].map((r) => finish(r.record, 0))), shown = Math.min(time, end);
  const put = async (k: Kind) => { setBusy(true); await fit(k === "own" ? own : k, false); setBusy(false); };

  return (
    <section className="lab-page">
      <div className="over">{tabs}<span className="source sG">Gate simulation</span></div>
      <div className="compare">
        <form className="sum-of" onSubmit={(e) => { e.preventDefault(); play(end); }}>
          <label>A <input value={a} maxLength={4} spellCheck={false} aria-invalid={x === null} onChange={(e) => setA(e.target.value.toUpperCase())} /></label>
          <button type="button" onClick={() => setSub(!sub)} aria-label={sub ? "Subtracting. Change to adding" : "Adding. Change to subtracting"}>{sub ? "−" : "+"}</button>
          <label>B <input value={b} maxLength={4} spellCheck={false} aria-invalid={y === null} onChange={(e) => setB(e.target.value.toUpperCase())} /></label>
          <span className="presets">{TRY.map(([name, p, q, s]) => <button key={name} type="button" onClick={() => { setA(hex(p)); setB(hex(q)); setSub(s); }}>{name}</button>)}</span>
          {(x === null || y === null) && <span className="bad">Type up to four hexadecimal digits.</span>}
          {error && <span className="bad">{error}</span>}
        </form>
        <div className="racers">
          {entrants.map((e) => <Racer key={e.kind} {...e} run={runs.get(e.kind) ?? null} time={shown} end={end} put={() => void put(e.kind)} busy={busy} />)}
          {entrants.length === 2 && (
            <div className="racer missing">
              <p>Your own adder can take part too, once the full adder in the circuit builder is complete.</p>
              <button onClick={build}>Open the circuit builder</button>
            </div>
          )}
        </div>
        <div className="gateclock">
          <button onClick={() => play(end)} disabled={!end}>Replay</button>
          <input type="range" min={0} max={end} value={shown} aria-label="Gate delays since the numbers arrived" onChange={(e) => { cancelAnimationFrame(frame.current); setTime(Number(e.target.value)); }} />
          <span><b>{shown}</b> of {end} gate delays after the inputs changed from 0000 + 0000. The adder does not change V16's clock, only how soon the answer is ready within a cycle.</span>
        </div>
      </div>
    </section>
  );
}

interface RacerProps extends Entrant { run: Run | null; time: number; end: number; busy: boolean; put: () => void }
function Racer({ kind, facts, circuit, run, time, end, put, busy }: RacerProps) {
  const bits = useMemo(() => circuit.out[0].nodes.map((n) => ({
    first: run?.record.start[n] ?? 0, changes: run?.record.steps[0].changes.filter((c) => c[1] === n) ?? [],
  })), [circuit, run]);
  const done = run ? finish(run.record, 0) : 0, ready = run !== null && time >= done;
  const now = bits.map((b) => Number(b.changes.filter((c) => c[0] <= time).at(-1)?.[2] ?? b.first));
  const result = now.reduce((sum, v, i) => sum + v * 2 ** i, 0);
  const H = 96, scale = (t: number) => (end ? t / end * H : 0);
  return (
    <article className="racer">
      <header><h2>{facts.title}</h2>{facts.fitted ? <em>In the ALU now</em> : <button onClick={put} disabled={busy}>Put into the ALU</button>}</header>
      <p className="hint">{ABOUT[kind]}</p>
      <p className="caption">Gate delays until each bit of the sum is final</p>
      <svg viewBox="0 14 572 154" role="img" aria-label={`${facts.title}: ${hex(result)} ${ready ? `after ${done} gate delays` : "still changing"}`}>
        {bits.map((b, i) => {
          const last = b.changes.at(-1)?.[0] ?? 0, settled = time >= last, h = scale(Math.min(last, time));
          return (
            <g key={i} transform={`translate(${8 + (15 - i) * 34 + (3 - (i >> 2)) * 4} 0)`}>
              <rect className="track" y={24} width={24} height={H} />
              <rect className={settled ? "wait done" : "wait"} y={24 + H - h} width={24} height={h} />
              {last > 0 && settled && <text className="axis at" x={12} y={h > H - 16 ? 38 + H - h : 20 + H - h}>{last}</text>}
              <text className={now[i] ? "bit one" : "bit"} x={12} y={144}>{now[i]}</text>
              {i % 4 === 0 && <text className="axis at" x={12} y={163}>{i}</text>}
            </g>
          );
        })}
      </svg>
      <dl>
        <div><dt>Result</dt><dd className={!ready ? "" : facts.wrong ? "wrong" : "ready"}>{hex(result)}</dd></div>
        <div><dt>Time for this sum</dt><dd>{ready ? done : "…"}</dd></div>
        <div><dt title="63 different sums, one after another">Average time</dt><dd>{run ? run.average.toFixed(1) : "…"}</dd></div>
        <div><dt title="The most gates in a row between an input and an output">Longest path</dt><dd>{facts.depth}</dd></div>
        <div><dt>Gates</dt><dd>{facts.gates}</dd></div>
        <div><dt>Whole ALU</dt><dd>{facts.alu_gates}, path {facts.alu_depth}</dd></div>
      </dl>
      <p className={facts.wrong ? "tested bad" : "tested good"}>{facts.wrong
        ? `${facts.wrong.toLocaleString()} of ${facts.tried.toLocaleString()} sums are wrong.`
        : `${facts.tried.toLocaleString()} sums checked, all correct.`}</p>
    </article>
  );
}
