import { useEffect, useRef, useState } from "react";
import { api, hex, type Assembly, type Comparison, type Snapshot } from "./api";
import { effect } from "./narrate";
import type { Model } from "./hardware";
import { Waves } from "./Waves";
import { COMPUTER, type MachineControls } from "./useMachine";

export const TABS = ["Logic analyser", "Execution trace", "Pipeline", "Performance"] as const;
export type Tab = (typeof TABS)[number];

interface Props { tab: Tab; model: Model | null; snap: Snapshot; assembly: Assembly | null; source: string; machine: MachineControls }

export function Analysis({ tab, model, snap, assembly, source, machine }: Props) {
  const sources = new Map(assembly?.rows.map((r) => [r.address, r.source]));
  if (tab === "Logic analyser") return model && <Waves model={model} machine={machine} sources={sources} />;
  return (
    <div className="scroll analysis" role="tabpanel" aria-label={tab}>
      {tab === "Execution trace" && <TraceTable snap={snap} sources={sources} machine={machine} />}
      {tab === "Pipeline" && <PipelineChart snap={snap} sources={sources} />}
      {tab === "Performance" &&
        <Performance snap={snap} source={source} machine={machine} valid={Boolean(assembly && !assembly.errors.length)} />}
    </div>
  );
}

function TraceTable({ snap, sources, machine }: { snap: Snapshot; sources: Map<number, string>; machine: MachineControls }) {
  const shown = machine.moment?.past ?? snap.state.instructions;
  if (!snap.log.length)
    return <p className="empty">Press Step to execute the first instruction. Each one is listed here with what it changed.</p>;
  return (
    <table className="trace">
      <thead><tr><th>No.</th><th>Address</th><th>Instruction</th><th>Effect</th><th>Cycles</th></tr></thead>
      <tbody>
        {snap.log.map((t, i) => (
          <tr key={snap.state.instructions - i} className={snap.state.instructions - i === shown ? "current" : ""}>
            <td>{snap.state.instructions - i}</td>
            <td>{hex(t.pc)}</td>
            <td><button disabled={machine.running} onClick={() => void machine.recall(i + 1)} title="Show what the hardware did">{(t.words && sources.get(t.pc)) || t.text}</button></td>
            <td>{effect(t)}</td>
            <td>{t.cycles}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const STAGES = ["IF", "ID", "EX", "MEM", "WB"];

function PipelineChart({ snap, sources }: { snap: Snapshot; sources: Map<number, string> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (box.current) box.current.scrollLeft = box.current.scrollWidth; }, [snap]);
  const rows = snap.log.slice(0, 10).reverse();
  if (!rows.length)
    return <p className="empty">Step through a program to see how a five-stage pipeline would overlap its instructions.</p>;
  const first = rows[0].stage[0];
  const last = rows[rows.length - 1].stage[4];
  const cycles = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  return (
    <>
      <p className="hint">
        <span className="source sT">Timing model</span> A different machine from the board: it calculates when each
        instruction would pass through five stages. Each column is one clock cycle. A faded cell means the instruction is still in that stage: waiting for data,
        for memory, or for the stage ahead.
      </p>
      <div className="pipeline" ref={box}>
        <table>
          <thead><tr><th>Cycle</th>{cycles.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {rows.map((t, r) => (
              <tr key={r}>
                <th>{(t.words && sources.get(t.pc)) || t.text}</th>
                {cycles.map((c) => {
                  if (c < t.stage[0] || c > t.stage[4]) return <td key={c} />;
                  const s = t.stage.findLastIndex((enter) => c >= enter);
                  return <td key={c} className={t.stage[s] === c ? `s${s}` : `s${s} held`}>{STAGES[s]}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const LOSSES = [
  ["Waiting for a register", "data_stalls"], ["Jumps taken", "control_stalls"],
  ["Memory access", "memory_stalls"], ["Multiply and divide", "execute_stalls"],
] as const;

function Performance({ snap, source, machine, valid }: {
  snap: Snapshot; source: string; machine: MachineControls; valid: boolean;
}) {
  const [result, setResult] = useState<Comparison | null>(null);
  const [busy, setBusy] = useState(false);
  const { state: s, cache } = snap;
  const [lines, ways, lineBytes] = cache.shape;
  useEffect(() => setResult(null), [source, lines, ways, lineBytes]);

  const compare = async () => {
    setBusy(true);
    try { setResult(await api.compare(source)); }
    catch (error) { machine.setMessage({ tone: "bad", text: (error as Error).message }); }
    finally { setBusy(false); }
  };
  const n = (value: number) => value.toLocaleString();
  const cpi = (cycles: number) => (s.instructions ? (cycles / s.instructions).toFixed(2) : "–");
  const accesses = s.cache_hits + s.cache_misses;
  const slowest = Math.max(1, ...(result?.designs.map((d) => d.cycles) ?? []));

  return (
    <div className="performance">
      <div>
        <h3>This run</h3>
        <table className="figures">
          <thead><tr><th /><th>Multi-cycle</th><th>Pipeline</th></tr></thead>
          <tbody>
            <tr><th>Clock cycles</th><td>{n(s.cycles)}</td><td>{n(s.forwarded.cycles)}</td></tr>
            <tr><th>Cycles per instruction</th><td>{cpi(s.cycles)}</td><td>{cpi(s.forwarded.cycles)}</td></tr>
          </tbody>
        </table>
        <h3>Pipeline cycles lost</h3>
        <table className="figures">
          <thead><tr><th /><th>Forwarding</th><th>Stalls only</th></tr></thead>
          <tbody>
            {LOSSES.map(([name, key]) => (
              <tr key={key}><th>{name}</th><td>{n(s.forwarded[key])}</td><td>{n(s.stalled[key])}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="hint">These can overlap, so they do not add up to the total.</p>
      </div>

      <div>
        <h3>Data cache</h3>
        <div className="selects">
          <Select label="Lines" value={lines} options={[0, 4, 8, 16, 32, 64]} text={(v) => (v ? String(v) : "Off")}
                  disabled={machine.running} onPick={(v) => void machine.configureCache(v, ways, lineBytes)} />
          <Select label="Ways" value={ways} options={[1, 2, 4]} disabled={machine.running || !lines}
                  onPick={(v) => void machine.configureCache(lines, v, lineBytes)} />
          <Select label="Line size" value={lineBytes} options={[2, 4, 8, 16, 32]} text={(v) => `${v} bytes`}
                  disabled={machine.running || !lines} onPick={(v) => void machine.configureCache(lines, ways, v)} />
        </div>
        {lines === 0
          ? <p>Every access goes to main memory and takes 10 cycles.</p>
          : (
            <>
              <p>
                {n(s.cache_hits)} hits, {n(s.cache_misses)} misses
                {accesses > 0 && `: ${((100 * s.cache_hits) / accesses).toFixed(1)}% hit rate`}
              </p>
              <div className="cache-lines">
                {cache.lines.map((line, i) => (
                  <span key={i} className={!line.valid ? "" : line.dirty ? "valid dirty" : "valid"}
                        title={!line.valid ? "Empty line" : line.dirty ? "Modified, not yet written back" : "Same as memory"}>
                    {line.valid ? hex(line.address) : "–"}
                  </span>
                ))}
              </div>
              <p className="hint">Address held by each line. Orange lines have been modified.</p>
            </>
          )}
      </div>

      <div>
        <h3>Compare processor designs</h3>
        <button onClick={compare} disabled={busy || !valid || source === COMPUTER}>{busy ? "Running…" : "Run on all four designs"}</button>
        {!result
          ? <p className="hint">{source === COMPUTER ? "Load a program of its own to compare. The monitor never ends, so it cannot be compared." : "Runs the whole program on each design and counts the clock cycles."}</p>
          : (
            <>
              <ul className="bars">
                {result.designs.map((d) => (
                  <li key={d.name}>
                    <span>{d.name}</span>
                    <div><i style={{ width: `${(100 * d.cycles) / slowest}%` }} /></div>
                    <b>{n(d.cycles)} cycles, CPI {d.cpi.toFixed(2)}</b>
                  </li>
                ))}
              </ul>
              <p className="hint">
                {result.stop === "limit"
                  ? "The program did not finish, so each run was cut off at 20 million instructions."
                  : `${n(result.instructions)} instructions in every case.`}
              </p>
            </>
          )}
      </div>
    </div>
  );
}

function Select({ label, value, options, onPick, disabled, text = String }: {
  label: string; value: number; options: number[]; onPick: (n: number) => void;
  disabled?: boolean; text?: (n: number) => string;
}) {
  return (
    <label>
      {label}
      <select value={value} disabled={disabled} onChange={(e) => onPick(Number(e.target.value))}>
        {options.map((v) => <option key={v} value={v}>{text(v)}</option>)}
      </select>
    </label>
  );
}
