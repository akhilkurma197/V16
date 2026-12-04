import { useEffect, useMemo, useRef, useState } from "react";
import { api, hex, type Assembly, type Sample } from "./api";
import { Analysis, TABS, type Tab } from "./Analysis";
import { CpuWorkspace } from "./CpuWorkspace";
import { Editor } from "./Editor";
import { Model } from "./hardware";
import { Listing } from "./Listing";
import { useMachine, type Speed } from "./useMachine";

const SPEEDS: [Speed, string, string][] = [
  ["slow", "Slow", "Every clock cycle, slow enough to explain"],
  ["normal", "Normal", "Every clock cycle, animated"],
  ["quick", "Quick", "Several instructions a second"],
  ["turbo", "Turbo", "As fast as the engine can go"],
];
const STORAGE = "v16-source";

export function App() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [source, setSource] = useState(() => localStorage.getItem(STORAGE) ?? "");
  const [assembly, setAssembly] = useState<{ source: string; result: Assembly } | null>(null);
  const [breakLines, setBreakLines] = useState<number[]>([]);
  const [model, setModel] = useState<Model | null>(null);
  const [left, setLeft] = useState<"Program" | "Machine code">("Program");
  const [drawer, setDrawer] = useState<Tab | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const current = assembly?.source === source ? assembly.result : null;
  const breakpoints = useMemo(() => {
    const rows = assembly?.result.rows.filter((r) => r.kind === "code") ?? [];
    return breakLines.flatMap((line) => rows.find((r) => r.line === line)?.address ?? []).sort((a, b) => a - b);
  }, [assembly, breakLines]);

  const machine = useMachine(source, breakpoints);
  const { snap, running, speed, moment } = machine;

  useEffect(() => {
    const failed = (e: Error) => machine.setMessage({ tone: "bad", text: e.message });
    api.samples().then((list) => {
      setSamples(list);
      setSource((text) => text || list[0]?.source || "");
    }).catch(failed);
    api.hardware().then((structure) => setModel(new Model(structure))).catch(failed);
    void machine.reset();
  }, []);

  // Assemble as you type, so mistakes are underlined straight away.
  useEffect(() => {
    if (!source) return;
    localStorage.setItem(STORAGE, source);
    let stale = false;
    const timer = setTimeout(() => {
      api.assemble(source).then((result) => { if (!stale) setAssembly({ source, result }); }).catch(() => {});
    }, 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [source]);

  const assemble = async () => {
    try {
      const result = await api.assemble(source);
      setAssembly({ source, result });
      const n = result.errors.length;
      const bytes = result.rows.reduce((sum, r) => sum + r.words.length * 2, 0);
      const count = result.rows.filter((r) => r.kind === "code").length;
      machine.setMessage(n
        ? { tone: "bad", text: `${n} ${n === 1 ? "error" : "errors"}. Line ${result.errors[0].line}: ${result.errors[0].message}` }
        : { tone: "good", text: `Assembled ${count} instructions. Code and data take ${bytes} bytes.` });
    } catch (e) {
      machine.setMessage({ tone: "bad", text: (e as Error).message });
    }
  };

  const isLoaded = machine.loaded !== null && machine.loaded === source;
  const broken = Boolean(current?.errors.length) || !source.trim();
  const status = snap?.state.status ?? "ready";
  const canStep = !running && !broken && (!isLoaded || status === "ready" || machine.clocking);
  // The line to mark: the instruction being clocked through, otherwise the next one.
  const pc = !isLoaded || !snap ? null : machine.clocking || moment?.past || (running && moment) ? moment!.step.pc : snap.state.pc;
  const rowAt = (address: number | null) => (address === null ? undefined : current?.rows.find((r) => r.address === address && r.kind === "code"));
  const marked = rowAt(pc);
  const shown = isLoaded && moment ? rowAt(moment.step.pc)?.source ?? hex(moment.step.pc) : "";

  const recall = (address: number) => {
    const at = isLoaded && !running && snap ? snap.log.findIndex((t) => t.pc === address) : -1;
    return at < 0 ? null : () => void machine.recall(at + 1);
  };

  const keys = useRef<Record<string, () => void>>({});
  keys.current = {
    F8: () => { if (running) machine.pause(); else if (!broken) machine.run(); },
    F9: () => { if (!running && snap?.state.history) void machine.back(); },
    F10: () => { if (canStep) void machine.step(); },
    F7: () => { if (canStep) void machine.clock(); },
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = keys.current[e.key];
      if (action) { e.preventDefault(); action(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const choose = (text: string) => { machine.pause(); machine.setMessage(null); setSource(text); };
  const save = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([source], { type: "text/plain" }));
    link.download = `${samples.find((s) => s.source === source)?.name ?? "program"}.asm`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const about = samples.find((s) => s.source === source)?.about;
  const idle = pc === null || !moment
    ? about ?? "Press Clock to load this program and run its first clock cycle."
    : status === "ready" ? `Next instruction: ${marked?.source ?? hex(pc)}` : "";

  return (
    <div className="app">
      <header className="top">
        <h1>V16</h1>
        <div className="group">
          <button onClick={assemble} disabled={!source.trim()}>Assemble</button>
          <button onClick={() => void machine.load()} disabled={running || broken}>Load</button>
          <button onClick={() => void machine.reset()} disabled={running}>Reset</button>
        </div>
        <div className="group transport">
          <button onClick={() => void machine.back()} disabled={running || !snap?.state.history} title="Undo one instruction (F9)">Step back</button>
          <button onClick={() => void machine.clock()} disabled={!canStep} title="One clock cycle (F7)">Clock</button>
          <button onClick={() => void machine.step()} disabled={!canStep} title="One instruction (F10)">Step</button>
          {running
            ? <button className="primary" onClick={machine.pause} title="Pause (F8)">Pause</button>
            : <button className="primary" onClick={machine.run} disabled={broken} title="Run the program (F8)">Run</button>}
        </div>
        <fieldset className="speed">
          <legend>Speed</legend>
          {SPEEDS.map(([value, name, help]) => (
            <label key={value} title={help}>
              <input type="radio" name="speed" checked={speed === value} onChange={() => machine.setSpeed(value)} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
        <p className="counts">
          <span><b>{(snap?.state.instructions ?? 0).toLocaleString()}</b> {snap?.state.instructions === 1 ? "instruction" : "instructions"}</span>
          <span><b>{(snap?.state.cycles ?? 0).toLocaleString()}</b> cycles</span>
        </p>
      </header>

      <main className={drawer ? "with-drawer" : ""}>
        <section className="panel program">
          <header role="tablist">
            {(["Program", "Machine code"] as const).map((name) => (
              <button key={name} role="tab" aria-selected={left === name} onClick={() => setLeft(name)}>{name}</button>
            ))}
          </header>
          <div className="files">
            <select aria-label="Sample programs" value={samples.find((s) => s.source === source)?.name ?? ""}
                    onChange={(e) => choose(samples.find((s) => s.name === e.target.value)!.source)}>
              <option value="" disabled>Your program</option>
              {samples.map((s) => <option key={s.name} value={s.name}>{s.title}</option>)}
            </select>
            <button onClick={() => file.current!.click()}>Open</button>
            <button onClick={save} disabled={!source}>Save</button>
            <input ref={file} type="file" accept=".asm,.s,.txt" hidden onChange={async (e) => {
              const picked = e.target.files?.[0];
              const text = await picked?.text();
              e.target.value = "";
              if (text !== undefined) choose(text.replace(/\r\n/g, "\n"));
            }} />
          </div>
          <div className="pane" hidden={left !== "Program"}>
            <Editor source={source} errors={current?.errors ?? NO_ERRORS} current={marked?.line ?? null}
                    onChange={setSource} onBreakpoints={setBreakLines} />
          </div>
          {left === "Machine code" && <div className="scroll"><Listing assembly={assembly?.result ?? null} pc={pc} recall={recall} /></div>}
          <footer>{breakpoints.length
            ? `${breakpoints.length} ${breakpoints.length === 1 ? "breakpoint" : "breakpoints"} set`
            : "Click left of a line number to set a breakpoint"}</footer>
        </section>

        {snap && model
          ? <CpuWorkspace model={model} snap={snap} machine={machine} source={source} valid={!broken} line={shown} idle={idle} />
          : <section className="bench"><p className="empty">{machine.message?.text ?? "Connecting to the hardware model…"}</p></section>}

        <section className={drawer ? "panel drawer open" : "panel drawer"}>
          <header role="tablist">
            {TABS.map((name) => (
              <button key={name} role="tab" aria-selected={drawer === name} onClick={() => setDrawer(drawer === name ? null : name)}>{name}</button>
            ))}
          </header>
          {drawer && snap && <Analysis tab={drawer} snap={snap} assembly={current} source={source} machine={machine} />}
        </section>
      </main>
    </div>
  );
}

const NO_ERRORS: never[] = [];
