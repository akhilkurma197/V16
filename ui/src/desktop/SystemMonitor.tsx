// Figures of the running machine. Every number comes from the engine or from the kernel's own table in V16 memory.
import { useState } from "react";
import { hex, type Frame, type OsFile } from "../api";
import { useRates, useSlowly, type Rates } from "./state";

const many = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e4 ? `${(n / 1e3).toFixed(0)} k` : Math.round(n).toLocaleString());
const TABS = ["Processor", "Programs", "Memory", "Who does what"] as const;

interface Props { fileOf: (n: number) => OsFile | undefined; running: boolean; show: (process: number) => void; end: (process: number) => void; lab: () => void; source: (pc: number) => string }

export function SystemMonitor(props: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Processor");
  const f = useSlowly(400), rates = useRates();
  return (
    <div className="tool">
      <nav className="tabs" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={t === tab} onClick={() => setTab(t)}>{t}</button>)}</nav>
      <div className="page">
        {!f ? null : tab === "Processor" ? <Processor f={f} rates={rates} {...props} /> : tab === "Programs" ? <Programs f={f} {...props} /> : tab === "Memory" ? <Memory f={f} {...props} /> : <Shares />}
      </div>
    </div>
  );
}

function Processor({ f, rates, running, lab, source }: Props & { f: Frame; rates: Rates }) {
  const s = f.state, top = Math.max(1, ...rates.history), step = 300 / 59;
  const line = rates.history.map((v, i) => `${i ? "L" : "M"}${(300 - (rates.history.length - 1 - i) * step).toFixed(1)} ${(70 - v / top * 62).toFixed(1)}`).join("");
  return (
    <>
      <figure className="plot-line">
        <figcaption><b>{many(rates.ips)}</b> instructions a second<small>the last minute, up to {many(top)}</small></figcaption>
        <svg viewBox="0 0 300 72" preserveAspectRatio="none" aria-hidden="true"><path d={`${line}L300 72L${300 - Math.max(0, rates.history.length - 1) * step} 72Z`} className="area" /><path d={line} className="line" /></svg>
      </figure>
      <dl className="facts">
        <div><dt>Clock</dt><dd>{running ? `${rates.mhz.toFixed(2)} MHz` : "stopped"}</dd></div>
        <div><dt>Data accesses</dt><dd>{many(rates.loads)}/s</dd></div>
        <div><dt>Device accesses</dt><dd>{many(rates.devices)}/s</dd></div>
        <div><dt>Cache hits</dt><dd>{(rates.hits * 100).toFixed(1)} %</dd></div>
        <div><dt>Instructions so far</dt><dd>{s.instructions.toLocaleString()}</dd></div>
        <div><dt>Clock cycles so far</dt><dd>{s.cycles.toLocaleString()}</dd></div>
      </dl>
      <h3>Registers</h3>
      <div className="regs">{[...s.r.map((v, i) => [`R${i}`, v] as const), ["PC", s.pc] as const, ["SP", s.sp] as const].map(([n, v]) => <span key={n}><small>{n}</small><code>{hex(v)}</code></span>)}</div>
      <p className="row"><code className="grow">{hex(s.pc)}&ensp;{source(s.pc)}</code><button onClick={lab}>{running ? "Pause in CPU Lab" : "Open in CPU Lab"}</button></p>
    </>
  );
}

const STATE = { running: "Running", suspended: "Suspended", waiting: "Waits for another", starting: "Starting" };

function Programs({ f, fileOf, show, end }: Props & { f: Frame }) {
  const list = f.system?.list ?? [];
  return (
    <>
      <table className="list">
        <thead><tr><th>No.</th><th>Program</th><th>State</th><th className="n">Memory</th><th className="n">Stack</th><th>Picture</th><th /></tr></thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.number} className={p.number === f.system!.current ? "now" : ""}>
              <td>{p.number}</td><td><b>{fileOf(p.file)?.title ?? `File ${p.file}`}</b></td><td>{STATE[p.state]}</td>
              <td className="n">{p.size.toLocaleString()} bytes</td><td className="n">{p.depth}</td><td>{p.surface}</td>
              <td className="acts"><button onClick={() => show(p.number)}>Show</button><button onClick={() => end(p.number)}>Close</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!list.length && <p className="quiet">No program is open. The kernel waits in a loop.</p>}
      <p className="quiet">One program runs at a time. The kernel saves the registers, the memory and the stack of the others on the disk, and puts them back when they are shown again. There is room for eight.</p>
    </>
  );
}

function Memory({ f, fileOf }: Props & { f: Frame }) {
  const s = f.state, now = f.system?.list.find((p) => p.number === f.system!.current), pc = s.pc;
  const areas: [at: number, end: number, name: string, used: number, what: string][] = [
    [0x0000, 0x0100, "Vectors", 0x100, "Where interrupts go"],
    [0x0100, 0x3000, "Kernel", 0x2f00, "Code and texts of V16/OS"],
    [0x3000, 0x4000, "Kernel data", 0x1000, "Processes, open files, buffers"],
    [0x4000, 0xebc0, now ? fileOf(now.file)?.title ?? "Program" : "Program", now?.size ?? 0, now ? `${now.code.toLocaleString()} bytes of code, then data` : "Free"],
    [0xebc0, 0xec00, "Reserve", 0, "For entering a trap on a full stack"],
    [0xec00, 0xf000, "Stack", 0xf000 - s.sp, "Grows downwards"],
    [0xf000, 0x10000, "Devices", 0, "Not memory: addresses that reach devices"],
  ];
  return (
    <>
      <ul className="areas">
        {areas.map(([at, end, name, used, what]) => (
          <li key={at} className={pc >= at && pc < end ? "now" : ""}>
            <code>{hex(at)}</code><b>{name}</b><span>{what}</span><small>{used && used < end - at ? `${used.toLocaleString()} of ` : ""}{(end - at).toLocaleString()} bytes</small>
            <i><i style={{ width: `${Math.min(100, used / (end - at) * 100)}%` }} /></i>
          </li>
        ))}
      </ul>
      <p className="quiet">The marked area holds the next instruction, at {hex(pc)}. Nothing keeps a program out of the kernel's memory: this processor has no protection.</p>
    </>
  );
}

const SHARES: [title: string, about: string, points: string[]][] = [
  ["Executed by the V16 processor", "Machine code, one instruction after the other, which CPU Lab can stop and show.",
    ["The kernel: starting, suspending and ending programs, the file system, the self-test", "The terminal with its commands, history and completion", "Every program: what a key or a click means, all arithmetic, game rules, scores", "Every dot and letter inside a program's window"]],
  ["Simulated as devices", "Registers at fixed addresses, modelled in the engine together with the processor, so stepping back restores them too.",
    ["Display and graphics controller, rectangle unit", "Keyboard, mouse, timer, sound, random numbers", "The disk, its blocks and its position", "The front panel, which asks the kernel to open and show programs"]],
  ["Done by the laptop", "The frame around the computer. It never reads or changes what a program calculates.",
    ["Running the engine, and turning video memory into pixels and tones into sound", "Windows, taskbar, start menu, wallpaper, and the tools with this look", "Passing keys and the mouse to the device registers", "Keeping the disk in a file when the computer is off", "Translating programs written in V16 Studio"]],
];
function Shares() {
  return <>{SHARES.map(([title, about, points]) => <section key={title} className="share"><h3>{title}</h3><p className="quiet">{about}</p><ul>{points.map((p) => <li key={p}>{p}</li>)}</ul></section>)}</>;
}
