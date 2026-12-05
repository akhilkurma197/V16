// The CPU workspace: the board, the clock cycles of the instruction on it, and the inspector.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, decimal, type Snapshot } from "./api";
import { Board } from "./board/Board";
import { COMPONENT } from "./board/layout";
import type { Selection } from "./board/Level";
import { levelOf } from "./board/levels";
import { useSettling, type Live } from "./board/useSettling";
import { pathTo } from "./board/faults";
import { FaultBar, type Bench } from "./Faults";
import { Probe, SIGNALS, type Model } from "./hardware";
import { Inspector } from "./Inspector";
import { MemoryPanel } from "./MemoryPanel";
import { narrate } from "./narrate";
import { Display } from "./computer/SmallDisplay";
import { COMPUTER, type MachineControls } from "./useMachine";

interface Props {
  model: Model; snap: Snapshot; machine: MachineControls; source: string; valid: boolean;
  line: string;                     // the instruction on the board, as written in the program
  idle: string;                     // what to say when nothing has run
  visible: boolean;
  inside: boolean;                  // begin inside the adder of the ALU
  tabs: ReactNode; fitted: ReactNode;
}

/** Parts whose gates are on screen. */
function partsIn(path: string[], selection: Selection | null): string[] {
  const parts = new Set<string>();
  for (const key of path.slice(1)) if (key.startsWith("g:")) parts.add(key.split(":")[1]);
  if (!path.length) parts.add("alu");
  if (selection?.kind === "signal" || path[0] === "control")
    parts.add(SIGNALS.find((s) => s.name === (selection?.kind === "signal" ? selection.name : "RegWrite"))!.part);
  if (selection?.kind === "gate") parts.add(selection.part);
  return [...parts].sort();
}

export function CpuWorkspace({ model, snap, machine, source, valid, line, idle, visible, inside, tabs, fitted }: Props) {
  const [path, setPath] = useState<string[]>(() => (inside ? ["alu", "g:alu:0", `g:alu:${model.circuit("alu").groups.findIndex((g) => g.name === "adder")}`] : []));
  const [selection, setSelection] = useState<Selection | null>(null);
  const [side, setSide] = useState<"Inspect" | "Memory" | "Display">("Inspect");
  const { moment } = machine;
  const cycle = moment?.step.cycles[moment.index];
  const probe = useMemo(() => (cycle ? new Probe(model, cycle, moment!.edge) : null), [model, cycle, moment?.edge]);
  const interrupted = moment ? new Probe(model, moment.step.cycles[0], false).out("interrupt", "Take") === 1 : false;
  const live = useSettling(model, moment, visible ? partsIn(path, selection) : [],         // nothing to settle while hidden
    path.length > 1, snap.faults, snap.adder.wrong);

  const open = (next: string[]) => {
    setPath(next);
    if (next.length > 1 && selection?.kind === "gate") setSelection({ kind: "component", id: next[0] });
    setSide("Inspect");
  };
  const select = (s: Selection | null) => { setSelection(s); if (s) setSide("Inspect"); };
  const bench: Bench = {
    faults: snap.faults, source, valid,
    stick: (part, node, value) => {
      const others = snap.faults.filter((f) => f[0] !== part || f[1] !== node);
      void machine.setFaults(value === null ? others : [...others, [part, node, value]]);
    },
    enter: (part, node) => {
      setPath(pathTo(model, part, node));
      setSelection(part < 0 ? null : { kind: "gate", part: model.structure.parts[part].name, node });
      setSide("Inspect");
    },
  };
  const shown = useRef(visible);
  shown.current = visible;
  const out = useRef(() => {});
  out.current = () => {
    if (selection?.kind === "gate" || (selection?.kind === "signal" && path.length < 2)) setSelection(path[0] ? { kind: "component", id: path[0] } : null);
    else if (path.length > 2) setPath(path.slice(0, -1));
    else { setPath([]); setSelection(null); }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && shown.current && !(e.target as Element).closest?.(".cm-editor, input, select, .small-display")) out.current(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const deep = path.length > 1;
  const label = !deep ? "Register transfer simulation" : `${levelOf(model, path.at(-1)!).source.replace("transfer", "transfer simulation")}`;
  const status = snap.state.status;
  const text = moment && !moment.whole && probe ? narrate(probe) : "";
  const said = machine.message?.text || text || idle;
  const tone = machine.message?.tone ?? "";
  const checks = machine.message?.checks ?? (status === "halted" && !machine.clocking ? snap.checks : []);

  return (
    <>
      <section className="bench">
        <div className="over">
          {tabs}
          <nav className="crumbs" aria-label="Depth" hidden={!deep}>
            <button onClick={() => { setPath([]); setSelection(null); }} aria-current={!deep}>Whole board</button>
            {path.slice(1).map((key, i) => (
              <button key={key} onClick={() => setPath(path.slice(0, i + 2))} aria-current={i === path.length - 2}>
                {i === 0 ? COMPONENT.get(path[0])!.name : levelOf(model, key).title}
              </button>
            ))}
          </nav>
          <span className={`source s${label[0]}`} title={SOURCES[label[0]]}>{label}</span>
          {fitted}
          {snap.faults.length || snap.adder.wrong ? <FaultBar model={model} machine={machine} bench={bench} /> : <Lockstep machine={machine} source={source} valid={valid} />}
        </div>
        <Board model={model} state={snap.state} moment={moment} live={live} faults={snap.faults} path={path} open={open} selection={selection} select={select} />
        {deep && <GateClock live={live} kind={path.at(-1)![0]} />}
      </section>

      <section className="strip">
        <div className="instruction">
          {moment?.past && <span className="past">No. {moment.past.toLocaleString()}, finished <button onClick={() => void machine.recall(1)}>Latest</button></span>}
          <code>{interrupted ? "Device interrupt" : line || "No instruction yet"}</code>
          {moment && (
            <ol className="cycles" aria-label="Clock cycles of this instruction">
              {moment.step.cycles.map((c, i) => {
                const now = i === moment.index, done = i < moment.index || (now && moment.edge) || !machine.clocking && !machine.running;
                return (
                  <li key={i} style={{ flexGrow: c.wait ? 1.6 : 1 }}>
                    <button className={`${now ? "now" : ""} ${done ? "done" : ""} ${c.wait ? "wait" : ""}`} disabled={machine.running || (machine.clocking && !done && !now)}
                            onClick={() => void machine.inspect(i)} title={c.wait ? `${c.repeat} waiting cycles` : `Clock cycle ${c.number}`}>
                      {c.wait ? `wait × ${c.repeat}` : model.structure.states[c.before[model.register("STATE")]]}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
        <div className={`status ${tone}`} role="status">
          <p>{said}</p>
          {checks.length > 0 && (
            <ul>{checks.map((c) => (
              <li key={c.name} className={c.ok ? "ok" : "wrong"}>{c.name} = {decimal(c.actual)}{c.ok ? " ✓" : `, expected ${decimal(c.expected)}`}</li>
            ))}</ul>
          )}
        </div>
      </section>

      <aside className="panel side">
        <header role="tablist">
          {(["Inspect", "Memory", "Display"] as const).map((name) => <button key={name} role="tab" aria-selected={side === name} onClick={() => setSide(name)}>{name}</button>)}
        </header>
        {side === "Inspect"
          ? <div className="scroll" role="tabpanel"><Inspector path={path} model={model} probe={probe} live={live} selection={selection} select={select} bench={bench} /></div>
          : side === "Memory" ? <MemoryPanel snap={snap} look={machine.look} />
          : <Display machine={machine} />}
      </aside>
    </>
  );
}

const SOURCES: Record<string, string> = {
  R: "Words move between real registers when control signals say so, one clock cycle at a time",
  G: "Every value here is the output of a gate, calculated from its inputs by the netlist simulator",
};

/** The independent hardware model checks itself against the engine after every instruction shown. */
function Lockstep({ machine, source, valid }: { machine: MachineControls; source: string; valid: boolean }) {
  const [whole, setWhole] = useState<{ source: string; text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const here = source === COMPUTER;                      // the monitor never ends: check from this moment on
  const { count, difference } = machine.checked;
  const result = whole?.source === source ? whole : null;
  const check = async () => {
    setBusy(true);
    try {
      const r = await api.lockstep(here ? "" : source, here);
      const n = r.agreed.toLocaleString();
      setWhole({ source, ok: !r.difference, text: r.difference ? `differs after ${n}: ${r.difference}` : here ? `next ${n} instructions agree` : r.finished ? `whole program agrees, ${n} instructions` : `first ${n} instructions agree` });
    } catch (e) {
      setWhole({ source, ok: false, text: (e as Error).message });
    } finally { setBusy(false); }
  };
  const bad = difference || (result && !result.ok);
  return (
    <span className={bad ? "lockstep bad" : count || result ? "lockstep good" : "lockstep"}>
      <span title="The hardware model executes each instruction by itself. Registers, flags, memory and cycle counts are then compared with the engine.">
        {difference ? `Hardware differs: ${difference}` : result ? `Hardware and engine: ${result.text}` : count ? `Hardware matches engine, ${count.toLocaleString()} checked` : "Hardware not checked yet"}
      </span>
      <button onClick={check} disabled={busy || !valid}>{busy ? "Checking…" : here ? "Check from here" : "Check whole program"}</button>
    </span>
  );
}

/** Plays the gates settling, one gate delay at a time. */
function GateClock({ live, kind }: { live: Live; kind: string }) {
  if (!live.last)
    return <div className="gateclock"><span>{kind === "f" ? "This flip-flop changes only when the clock rises. Press Clock to see it." : kind === "g" || kind === "c" ? "These gates have had the same inputs since the instruction began, so nothing here had to settle." : "Registers do not settle. They change all at once, on the clock edge."}</span></div>;
  return (
    <div className="gateclock">
      <button onClick={live.replay}>Replay</button>
      <input type="range" min={0} max={live.last} value={live.time} aria-label="Gate delays since the inputs changed" onChange={(e) => live.seek(Number(e.target.value))} />
      <span><b>{live.time}</b> of {live.last} gate delays after the inputs changed from their values in FETCH</span>
    </div>
  );
}
