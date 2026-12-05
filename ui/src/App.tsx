import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { COMPUTER_NUMBER, api, hex, type AdderChoice, type Assembly, type ComputerFile, type Sample, type Unit } from "./api";
import { Analysis, TABS, type Tab } from "./Analysis";
import { CpuWorkspace } from "./CpuWorkspace";
import { Editor } from "./Editor";
import { Model } from "./hardware";
import { Listing } from "./Listing";
import { Desktop } from "./desktop/Desktop";
import { COMPUTER, useMachine, type Speed } from "./useMachine";
import { frames } from "./computer/display";
import { Builder } from "./lab/Builder";
import { Compare } from "./lab/Compare";
import { LabTabs, readDrawing, type LabView } from "./lab/drawing";
import { Workspaces, type Workspace } from "./Workspaces";

const SPEEDS: [Speed, string, string][] = [
  ["slow", "Slow", "Every clock cycle, slow enough to explain"],
  ["normal", "Normal", "Every clock cycle, animated"],
  ["quick", "Quick", "Several instructions a second"],
  ["real", "Real time", "2.4 million clock cycles a second, as a real one would run"],
  ["turbo", "Turbo", "As fast as the engine can go"],
];
const STORAGE = "v16-source";

const FIRST = 0x4000;
const short = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function App() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [source, setSource] = useState(() => localStorage.getItem(STORAGE) ?? "");
  const [assembly, setAssembly] = useState<{ source: string; result: Assembly } | null>(null);
  const [breakLines, setBreakLines] = useState<number[]>([]);
  const [model, setModel] = useState<Model | null>(null);
  const [left, setLeft] = useState<"Program" | "Machine code">("Program");
  const [drawer, setDrawer] = useState<Tab | null>(null);
  const [space, setSpace] = useState<Workspace>(COMPUTER_NUMBER === 2 ? "computer" : "lab");
  const [view, setView] = useState<LabView>("board");
  const [inside, setInside] = useState(false);            // show the adder of the ALU first
  // The monitor and the programs of its disk. While they execute, CPU Lab shows them.
  const [onComputer, setOnComputer] = useState(false);
  const [monitorFiles, setMonitorFiles] = useState<ComputerFile[]>([]);
  const [osFiles, setOsFiles] = useState<Record<string, ComputerFile | null>>({});        // null: the source is not known
  const [full, setFull] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [fileMarks, setFileMarks] = useState<Record<string, number[]>>({});
  const resume = useRef(false);                          // carry on when the user goes back to the computer
  const file = useRef<HTMLInputElement>(null);

  // All programs run at the same address, so only the breakpoints of the one in memory count.
  const [inMemory, setInMemory] = useState({ kind: "", program: "" });
  const rom = inMemory.kind === "system" ? "KERNEL" : "MONITOR", { program } = inMemory;
  const files = useMemo(() => (inMemory.kind === "system" ? Object.values(osFiles).filter((f) => f !== null) : monitorFiles), [inMemory.kind, osFiles, monitorFiles]);
  // Debug starts a program and stops at its first instruction, which is always here.
  const [catching, setCatching] = useState(false);
  const breakpoints = useMemo(() => {
    const at = (result: Assembly | undefined, lines: number[]) =>
      lines.flatMap((line) => result?.rows.find((r) => r.line === line && r.kind === "code")?.address ?? []);
    const all = onComputer ? files.filter((f) => f.name === rom || f.name === program).flatMap((f) => at(f.assembly, fileMarks[f.name] ?? [])) : at(assembly?.result, breakLines);
    if (catching) all.push(FIRST);
    return all.sort((a, b) => a - b);
  }, [assembly, breakLines, onComputer, files, fileMarks, rom, program, catching]);

  const machine = useMachine(onComputer ? COMPUTER : source, breakpoints);
  const { snap, running, speed, moment } = machine;

  const isLoaded = machine.loaded !== null && machine.loaded === (onComputer ? COMPUTER : source);
  // The line to mark: the instruction being clocked through, otherwise the next one.
  const pc = !isLoaded || !snap ? null : machine.clocking || moment?.past || (running && moment) ? moment!.step.pc : snap.state.pc;
  // The file that holds it. At full speed that changes all the time, so the program stays in view.
  const executing = !running && pc !== null && pc < 0x4000 ? rom : program;
  const shownFile = onComputer ? files.find((f) => f.name === (pinned ?? executing)) ?? files.find((f) => f.name === rom) : undefined;
  const shownSource = shownFile ? shownFile.source : source;
  const current = shownFile ? shownFile.assembly : assembly?.source === source ? assembly.result : null;

  useEffect(() => {
    const failed = (e: Error) => machine.setMessage({ tone: "bad", text: e.message });
    api.samples().then((list) => {
      setSamples(list);
      setSource((text) => text || list[0]?.source || "");
    }).catch(failed);
    api.hardware().then((structure) => setModel(new Model(structure))).catch(failed);
    api.files().then(setMonitorFiles).catch(failed);
    void machine.reset();
  }, []);

  // Which program is in memory, and its source as soon as it is.
  useEffect(() => frames.subscribe(() => {
    const { kind, program } = frames.get()!;
    setInMemory((old) => (old.kind === kind && old.program === program ? old : { kind, program }));
  }), []);
  useEffect(() => {
    if (inMemory.kind !== "system") return;
    for (const name of new Set(["KERNEL", program, ...(pinned ? [pinned] : [])])) {
      if (!name || name in osFiles) continue;
      api.os.source(name).then((f) => setOsFiles((all) => ({ ...all, [name]: f })), () => setOsFiles((all) => ({ ...all, [name]: null })));
    }
  }, [inMemory, pinned, osFiles]);
  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const fullScreen = async (want: boolean) => {
    try { await (want ? root.current!.requestFullscreen() : document.exitFullscreen()); return true; } catch { return false; }
  };
  const sourceAt = useCallback((address: number) => {
    const code = onComputer || machine.loaded === COMPUTER ? files.find((f) => f.name === (address >= 0x4000 ? program : rom))?.assembly
      : assembly?.source === machine.loaded ? assembly?.result : undefined;
    return code?.rows.find((r) => r.address === address && r.kind === "code")?.source ?? "";
  }, [files, program, rom, assembly, onComputer, machine.loaded]);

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

  const broken = !onComputer && (Boolean(current?.errors.length) || !source.trim());
  const status = snap?.state.status ?? "ready";
  const canStep = !running && !broken && (!isLoaded || status === "ready" || machine.clocking);
  const rowAt = (address: number | null) => (address === null ? undefined : current?.rows.find((r) => r.address === address && r.kind === "code"));
  const marked = running && speed === "real" ? undefined : rowAt(pc);
  const shown = isLoaded && moment
    ? moment.step.cycles.length && rowAt(moment.step.pc)?.source || files.find((f) => onComputer && f.name === (moment.step.pc < 0x4000 ? rom : program))
      ?.assembly.rows.find((r) => r.address === moment.step.pc && r.kind === "code")?.source || hex(moment.step.pc)
    : "";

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

  const choose = (text: string) => { if (running && machine.loaded === COMPUTER) resume.current = true; machine.pause(); machine.setMessage(null); setOnComputer(false); setSource(text); };

  // ---------------------------------------------------------------- two workspaces, one machine

  const go = (to: Workspace) => {
    setSpace(to);
    if (to !== "computer") return;
    if (machine.loaded === COMPUTER) setOnComputer(true);
    if (resume.current && !running && snap?.state.status === "ready") { machine.setSpeed("real"); machine.run(); }
    resume.current = false;
  };
  useEffect(() => { if (machine.loaded === COMPUTER) { resume.current = false; setPinned(null); setOnComputer(true); } }, [machine.loaded]);
  const examine = () => { resume.current = running; machine.pause(); setPinned(null); setSpace("lab"); };
  const catchStart = useCallback(() => setCatching(true), []);
  useEffect(() => {
    if (!catching) return;
    if (!running && snap?.state.pc === FIRST) { resume.current = true; setCatching(false); setPinned(null); setSpace("lab"); return; }
    const timer = setTimeout(() => setCatching(false), 5000);          // it did not start
    return () => clearTimeout(timer);
  }, [catching, running, snap?.state.pc === FIRST]);
  const stopAt = (unit: Unit) => { resume.current = true; setPinned(null); machine.catchDevice(unit); };
  useEffect(() => { if (machine.caught) setSpace("lab"); }, [machine.caught]);

  /** Puts another adder into the ALU. Its gates are new, so their structure is fetched again. */
  const fit = async (adder: AdderChoice, show: boolean) => {
    try {
      await machine.alter(async (memory) => {
        const next = await api.fit(memory, adder);
        setModel(new Model(await api.hardware()));
        return next;
      });
      setInside(show);
      if (show) setView("board");
    } catch (e) {
      machine.setMessage({ tone: "bad", text: (e as Error).message });
    }
  };
  const tabs = <LabTabs view={view} choose={(to) => { setInside(false); setView(to); }} />;

  const install = async (name: string) => {
    try {
      if (inMemory.kind === "system") {
        const made = await api.os.install(name, source);
        installed(made.path);
        machine.setMessage({ tone: "good", text: `${made.path} is on the disk: ${made.words.toLocaleString()} words. Open it from the start menu of the V16 computer.` });
        return;
      }
      const made = await api.install(name, source);
      setMonitorFiles(await api.files());
      machine.setMessage({ tone: "good", text: `${made.name} is on the disk of the maintenance monitor: ${made.words.toLocaleString()} words. Type its name there to run it.` });
    } catch (e) {
      machine.setMessage({ tone: "bad", text: (e as Error).message });
    }
  };
  const installed = (path: string) => setOsFiles(({ [path]: _, ...rest }) => rest);
  const save = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([source], { type: "text/plain" }));
    link.download = `${samples.find((s) => s.source === source)?.name ?? "program"}.asm`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const about = onComputer ? shownFile?.assembly.meta.about : samples.find((s) => s.source === source)?.about;
  const idle = pc === null || !moment
    ? about ?? "Press Clock to load this program and run its first clock cycle."
    : status === "ready" ? `Next instruction: ${marked?.source ?? hex(pc)}` : "";

  return (
    <div className="app" ref={root}>
      {!(full && space === "computer") && <Workspaces shown={space} choose={go} online={machine.online} />}
      <header className="top" hidden={space === "computer"}>
        <div className="group">
          <button onClick={assemble} disabled={onComputer || !source.trim()}>Assemble</button>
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

      <Desktop machine={machine} visible={space === "computer"} source={sourceAt} examine={examine} stopAt={stopAt} catchStart={catchStart} installed={installed} full={full} setFull={fullScreen}
               title={samples.find((s) => s.source === machine.loaded)?.title ?? "Your program"} />

      <main className={drawer ? "with-drawer" : ""} hidden={space !== "lab"}>
        <section className="panel program">
          <header role="tablist">
            {(["Program", "Machine code"] as const).map((name) => (
              <button key={name} role="tab" aria-selected={left === name} onClick={() => setLeft(name)}>{name}</button>
            ))}
          </header>
          <div className="files">
            <select aria-label="Sample programs" value={onComputer ? `:${pinned ?? ""}` : samples.find((s) => s.source === source)?.name ?? ""}
                    onChange={(e) => {
                      const name = e.target.value;
                      if (name[0] === ":") { setOnComputer(true); setPinned(name.slice(1) || null); }
                      else choose(samples.find((s) => s.name === name)!.source);
                    }}>
              <option value="" disabled>Your program</option>
              {machine.loaded === COMPUTER && (
                <optgroup label="In the V16 computer">
                  <option value=":">Executing: {short(shownFile?.name ?? rom)}</option>
                  {files.map((f) => <option key={f.name} value={`:${f.name}`}>{short(f.name)}</option>)}
                </optgroup>
              )}
              <optgroup label="The processor">
                {samples.filter((s) => s.group === "processor").map((s) => <option key={s.name} value={s.name}>{s.title}</option>)}
              </optgroup>
              <optgroup label="Display, keyboard and sound">
                {samples.filter((s) => s.group === "devices").map((s) => <option key={s.name} value={s.name}>{s.title}</option>)}
              </optgroup>
            </select>
            {shownFile
              ? <button onClick={() => choose(shownFile.source)} title="Programs in the computer are fixed. This makes a copy you can change">Edit a copy</button>
              : <><button onClick={() => file.current!.click()}>Open</button><button onClick={save} disabled={!source}>Save</button></>}
            <input ref={file} type="file" accept=".asm,.s,.txt" hidden onChange={async (e) => {
              const picked = e.target.files?.[0];
              const text = await picked?.text();
              e.target.value = "";
              if (text !== undefined) choose(text.replace(/\r\n/g, "\n"));
            }} />
          </div>
          <div className="pane" hidden={left !== "Program"}>
            {shownFile
              ? <Editor key={shownFile.name} source={shownSource} errors={NO_ERRORS} current={marked?.line ?? null} fixed marks={fileMarks[shownFile.name]}
                        onChange={() => {}} onBreakpoints={(lines) => setFileMarks((all) => ({ ...all, [shownFile.name]: lines }))} />
              : <Editor key="own" source={source} errors={current?.errors ?? NO_ERRORS} current={marked?.line ?? null} marks={breakLines}
                        onChange={setSource} onBreakpoints={setBreakLines} />}
          </div>
          {left === "Machine code" && <div className="scroll"><Listing assembly={current ?? assembly?.result ?? null} pc={pc} recall={recall} /></div>}
          <footer>{breakpoints.length
            ? `${breakpoints.length} ${breakpoints.length === 1 ? "breakpoint" : "breakpoints"} set`
            : "Click left of a line number to set a breakpoint"}</footer>
          {!onComputer && <ToDisk install={install} ready={!broken} />}
        </section>

        {snap && view === "builder" ? <Builder tabs={tabs} fitted={snap.adder.kind === "own"} fit={fit} compare={() => setView("adders")} />
          : snap && view === "adders" ? <Compare tabs={tabs} now={snap.adder.fitted} own={readDrawing("full")} fit={fit} build={() => setView("builder")} />
          : snap && model
          ? <CpuWorkspace key={model.id} inside={inside} tabs={tabs}
              fitted={snap.adder.kind !== "ripple" && <span className="fitted">ALU: {snap.adder.kind === "own" ? "your adder" : "carry-lookahead"} <button onClick={() => void fit("ripple", false)}>Standard adder</button></span>}
              model={model} snap={snap} machine={machine} source={onComputer ? COMPUTER : source} valid={!broken} line={shown} idle={idle} visible={space === "lab"} />
          : <section className="bench"><p className="empty">{machine.message?.text ?? "Connecting to the hardware model…"}</p></section>}

        <section hidden={view !== "board"} className={`panel drawer ${drawer ? "open" : ""} ${drawer === "Logic analyser" ? "tall" : ""}`}>
          <header role="tablist">
            {TABS.map((name) => (
              <button key={name} role="tab" aria-selected={drawer === name} onClick={() => setDrawer(drawer === name ? null : name)}>{name}</button>
            ))}
          </header>
          {drawer && snap && <Analysis tab={drawer} model={model} snap={snap} assembly={current} source={onComputer ? COMPUTER : source} machine={machine} />}
        </section>
      </main>
    </div>
  );
}

/** Puts the user's own program on the disk of the computer. */
function ToDisk({ install, ready }: { install: (name: string) => Promise<void>; ready: boolean }) {
  const [name, setName] = useState("");
  return (
    <form className="to-disk" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void install(name); }}>
      <input value={name} maxLength={8} placeholder="Name" aria-label="File name" onChange={(e) => setName(e.target.value.toUpperCase())} />
      <button disabled={!ready || !name.trim()} title="Assembles this program for address 4000 and writes it to the disk of the system that is running: V16/OS, or otherwise the maintenance monitor">Put on V16 disk</button>
    </form>
  );
}

const NO_ERRORS: never[] = [];
