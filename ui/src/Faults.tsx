// Breaking a wire, finding out what it does, and measuring how well a program tests a part.
import { useState } from "react";
import { api } from "./api";
import { faultName, wireName } from "./board/faults";
import type { Fault, Model } from "./hardware";
import { COMPUTER, type MachineControls } from "./useMachine";

export interface Bench {
  faults: Fault[];
  stick: (part: number, node: number, value: boolean | null) => void;      // null repairs the wire
  enter: (part: number, node: number) => void;                             // goes to the wire on the board
  source: string; valid: boolean;
}

/** Healthy, stuck at 0 or stuck at 1. */
export function StuckAt({ bench, part, node, name }: { bench: Bench; part: number; node: number; name: string }) {
  const fault = bench.faults.find(([p, n]) => p === part && n === node);
  const now = fault ? Number(fault[2]) : -1;
  return (
    <fieldset className={fault ? "segments broken" : "segments"}>
      <legend>{name}</legend>
      <div>
        {([[-1, "Healthy"], [0, "Stuck at 0"], [1, "Stuck at 1"]] as const).map(([value, text]) => (
          <label key={value}>
            <input type="radio" name={`stuck${part}-${node}`} checked={now === value} onChange={() => bench.stick(part, node, value < 0 ? null : value === 1)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What is broken, above the board, with the way to find out what that does. */
export function FaultBar({ model, machine, bench }: { model: Model; machine: MachineControls; bench: Bench }) {
  const { faults } = bench, first = faults[0], here = bench.source === COMPUTER;
  const [busy, setBusy] = useState(false);
  return (
    <span className="lockstep bad">
      {!first ? <span>The ALU has an adder that is wrong</span> : <button className="link" onClick={() => bench.enter(first[0], first[1])} title={faults.map((f) => faultName(model, f)).join("\n")}>
        {faultName(model, first)}{faults.length > 1 && ` and ${faults.length - 1} more`}
      </button>}
      <button disabled={busy || !bench.valid} title="Runs this broken board beside the engine until they differ, then shows that instruction"
              onClick={async () => { setBusy(true); await machine.diagnose(here ? "" : bench.source, here); setBusy(false); }}>
        {busy ? "Looking…" : here ? "Find the next error" : "Find the first error"}
      </button>
      {first && <button onClick={() => void machine.setFaults([])}>Repair</button>}
    </span>
  );
}

const SHOWN = 6;
interface Found { key: string; tried: number; noticed: number; missed: [number, number][]; error?: string }

/** Breaks every wire of a part in turn and runs the program each time. */
export function Coverage({ model, part, bench }: { model: Model; part: string; bench: Bench }) {
  const index = model.partIndex.get(part)!, here = bench.source === COMPUTER, key = `${part} ${bench.source}`;
  const [result, setResult] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true);
    try { setResult({ key, ...await api.coverage(here ? "" : bench.source, here, index) }); }
    catch (e) { setResult({ key, tried: 0, noticed: 0, missed: [], error: (e as Error).message }); }
    setBusy(false);
  };
  const r = result?.key === key ? result : null, share = r?.tried ? r.noticed / r.tried * 100 : 0;
  return (
    <section className="coverage">
      <h3>How well is it tested?</h3>
      <p className="hint">Holds each wire at 0, then at 1, and runs {here ? "the next 1,000 instructions" : "the program"} again for every one of those faults.</p>
      <button onClick={test} disabled={busy || !bench.valid}>{busy ? "Trying…" : "Try every fault"}</button>
      {r?.error && <p className="wrong">{r.error}</p>}
      {r && !r.error && (
        <>
          <p role="status"><b>{r.noticed.toLocaleString()}</b> of {r.tried.toLocaleString()} faults cause an error <b>({share.toFixed(1)}%)</b></p>
          <i className="meter"><i style={{ width: `${share}%` }} /></i>
          {r.missed.length > 0 && (
            <>
              <p className="hint">Not noticed{r.missed.length > SHOWN ? `, ${SHOWN} of ${r.missed.length.toLocaleString()}` : ""}:</p>
              <ul className="missed">
                {r.missed.filter((_, i) => i % Math.ceil(r.missed.length / SHOWN) === 0).map(([node, value]) => (
                  <li key={`${node}-${value}`}><button className="link" onClick={() => bench.enter(index, node)}>{wireName(model, index, node)}</button> stuck at {value}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
