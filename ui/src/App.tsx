import { useEffect, useMemo, useRef, useState } from "react";
import { api, decimal, hex, type Assembly, type Sample } from "./api";
import { Analysis } from "./Analysis";
import { Board } from "./Board";
import { Editor } from "./Editor";
import { Listing } from "./Listing";
import { MemoryPanel } from "./MemoryPanel";
import { BEAT_MS, useMachine, type Speed } from "./useMachine";

const SPEEDS: [Speed, string, string][] = [
  ["slow", "Slow", "Every phase, slow enough to explain"],
  ["normal", "Normal", "Every phase, animated"],
  ["quick", "Quick", "Several instructions a second"],
  ["turbo", "Turbo", "As fast as the engine can go"],
];
const STORAGE = "v16-source";

export function App() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [source, setSource] = useState(() => localStorage.getItem(STORAGE) ?? "");
  const [assembly, setAssembly] = useState<{ source: string; result: Assembly } | null>(null);
  const [breakLines, setBreakLines] = useState<number[]>([]);
  const file = useRef<HTMLInputElement>(null);

  const current = assembly?.source === source ? assembly.result : null;
  const breakpoints = useMemo(() => {
    const rows = assembly?.result.rows.filter((r) => r.kind === "code") ?? [];
    return breakLines.flatMap((line) => rows.find((r) => r.line === line)?.address ?? []).sort((a, b) => a - b);
  }, [assembly, breakLines]);

  const machine = useMachine(source, breakpoints);
  const { snap, view, running, speed, message } = machine;

  useEffect(() => {
    api.samples().then((list) => {
      setSamples(list);
      setSource((text) => text || list[0]?.source || "");
    }).catch((e: Error) => machine.setMessage({ tone: "bad", text: e.message }));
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
  const canStep = !running && !broken && (!isLoaded || status === "ready");
  const pc = isLoaded && snap ? snap.state.pc : null;
  const next = pc === null ? undefined : current?.rows.find((r) => r.address === pc && r.kind === "code");

  const keys = useRef<Record<string, () => void>>({});
  keys.current = {
    F8: () => { if (running) machine.pause(); else if (!broken) machine.run(); },
    F9: () => { if (!running && snap?.state.history) void machine.back(); },
    F10: () => { if (canStep) void machine.step(); },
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

  // The line under the board: what is happening now, else the last result, else what to do next.
  const about = samples.find((s) => s.source === source)?.about;
  const idle = pc === null
    ? about ?? "Press Step to load this program and execute its first instruction."
    : status === "ready" ? `Next instruction: ${next?.source ?? hex(pc)}` : "";
  const status_line = view?.note || message?.text || idle;
  const tone = view?.note ? "" : message?.tone ?? "";
  const checks = isLoaded && status === "halted" && !view?.note ? snap!.checks : [];

  return (
    <div className="app">
      <header className="top">
        <h1>V16</h1>
        <div className="group">
          <button onClick={assemble} disabled={!source.trim()}>Assemble</button>
          <button onClick={() => void machine.load()} disabled={running || broken}>Load</button>
        </div>
        <div className="group">
          <button onClick={() => void machine.back()} disabled={running || !snap?.state.history} title="F9">Step back</button>
          <button onClick={() => void machine.step()} disabled={!canStep} title="F10">Step</button>
          {running
            ? <button className="primary" onClick={machine.pause} title="F8">Pause</button>
            : <button className="primary" onClick={machine.run} disabled={broken} title="F8">Run</button>}
          <button onClick={() => void machine.reset()} disabled={running}>Reset</button>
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
          <span><b>{(snap?.state.instructions ?? 0).toLocaleString()}</b> instructions</span>
          <span><b>{(snap?.state.cycles ?? 0).toLocaleString()}</b> cycles</span>
        </p>
      </header>

      <main>
        <div className="column left">
          <section className="panel source">
            <header>
              <h2>Assembly</h2>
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
            </header>
            <Editor source={source} errors={current?.errors ?? NO_ERRORS} current={next?.line ?? null}
                    onChange={setSource} onBreakpoints={setBreakLines} />
            <footer>{breakpoints.length
              ? `${breakpoints.length} ${breakpoints.length === 1 ? "breakpoint" : "breakpoints"} set`
              : "Click left of a line number to set a breakpoint"}</footer>
          </section>
          <section className="panel code">
            <header><h2>Machine code</h2></header>
            <div className="scroll"><Listing assembly={assembly?.result ?? null} pc={pc} /></div>
          </section>
        </div>

        <div className="column centre">
          <section className="pcb">
            {view && <Board view={view} beatMs={BEAT_MS[speed] ?? 0} />}
            <div className={`status ${tone}`} role="status">
              <p>{status_line}</p>
              {checks.length > 0 && (
                <ul>{checks.map((c) => (
                  <li key={c.name} className={c.ok ? "ok" : "wrong"}>
                    {c.name} = {decimal(c.actual)}{c.ok ? " ✓" : `, expected ${decimal(c.expected)}`}
                  </li>
                ))}</ul>
              )}
            </div>
          </section>
          {snap && <Analysis snap={snap} assembly={current} source={source} machine={machine} />}
        </div>

        <div className="column right">{snap && <MemoryPanel snap={snap} look={machine.look} />}</div>
      </main>
    </div>
  );
}

const NO_ERRORS: never[] = [];
