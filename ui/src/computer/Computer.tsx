// V16 Computer: the same machine as CPU Lab, seen from the chair in front of it.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, hex, type Assembly, type ComputerFile, type DiskFile, type Unit } from "../api";
import { COMPUTER, type MachineControls } from "../useMachine";
import { Devices } from "./Devices";
import { frames } from "./display";
import { Keyboard } from "./Keyboard";
import { useKeyboard } from "./keys";
import { Screen } from "./Screen";
import { useSound } from "./sound";

interface Props {
  machine: MachineControls; visible: boolean; sound: boolean;
  files: ComputerFile[]; own: Assembly | null;     // the monitor and its disk, or the program from CPU Lab
  title: string;                                  // what is loaded when it is not the monitor
  switchOn: () => void; examine: () => void; stopAt: (unit: Unit) => void;
}

export function Computer({ machine, visible, sound, files, own, title, switchOn, examine, stopAt }: Props) {
  const { snap, loaded, running, speed, message } = machine;
  const on = loaded !== null, booted = loaded === COMPUTER;
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  useSound(sound && on);

  const send = useCallback((down: boolean, code: number) => {
    setHeld((old) => {
      if (old.has(code) === down) return old;
      const next = new Set(old);
      if (down) next.add(code); else next.delete(code);
      return next;
    });
    machine.key(down, code);
  }, [machine.key]);
  useKeyboard(visible && on, send);

  const program = snap?.computer.program ?? "";
  const source = useCallback((pc: number) => {
    const code = booted ? files.find((f) => f.name === (pc >= 0x4000 ? program : "MONITOR"))?.assembly : own;
    return code?.rows.find((r) => r.address === pc && r.kind === "code")?.source ?? "";
  }, [booted, files, own, program]);

  const pc = snap?.state.pc ?? 0, status = snap?.state.status;
  const name = booted ? (program === "MONITOR" ? "Monitor" : program) : title;
  const state = status === "halted" ? "has halted" : status === "fault" ? "stopped by a fault" : running ? (speed === "real" ? "is running" : "is running slowly") : "is paused";

  return (
    // A mouse click must not leave the focus on a button, or Enter would press it again.
    <main className="computer" hidden={!visible} onClick={(e) => { if (e.detail) (document.activeElement as HTMLElement | null)?.blur(); }}>
      <div className="shelf">
        <Disk machine={machine} files={files} booted={booted} program={program} />
        <Memory machine={machine} files={files} booted={booted} />
      </div>

      <section className="desk">
        <div className="display">
          <div className="bezel">
            <Screen />
            {!on && (
              <div className="off">
                <p>A 16-bit computer with a screen, keyboard, disk, timer and sound.<br />Everything on it is machine code for the processor in CPU Lab.</p>
                <button className="primary" onClick={switchOn}>Switch on</button>
              </div>
            )}
            <footer><b>V16</b><span><i className={on ? (running ? "lamp on" : "lamp hold") : "lamp"} />{!on ? "Off" : running ? "Running" : "Paused"}</span></footer>
          </div>
        </div>
        <Keyboard held={held} send={send} />
        <div className={`status ${message?.tone ?? ""}`} role="status">
          {on ? (
            <>
              <p><b>{name}</b> {state}<Rate running={running} /></p>
              <p className="next">
                {running ? "Last seen at" : "Next instruction"} <code className="address">{hex(pc)}</code> <code>{source(pc)}</code>
                <button onClick={examine}>{running ? "Pause and open in CPU Lab" : "Open in CPU Lab"}</button>
              </p>
              {message && <p className="said">{message.text}</p>}
            </>
          ) : <p>{message?.text ?? "The computer is off."}</p>}
        </div>
      </section>

      <Devices on={on} source={source} stopAt={stopAt} />
    </main>
  );
}

/** Clock speed actually reached, from the cycles the engine reports. */
function Rate({ running }: { running: boolean }) {
  const [rate, setRate] = useState(0);
  const last = useRef({ cycles: 0, time: 0 });
  useEffect(() => {
    if (!running) { setRate(0); last.current.time = 0; return; }
    const timer = setInterval(() => {
      const cycles = frames.get()?.state.cycles ?? 0, time = performance.now(), l = last.current;
      if (l.time && cycles >= l.cycles) setRate((cycles - l.cycles) / (time - l.time) * 1000);
      last.current = { cycles, time };
    }, 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!rate) return null;
  return <span className="rate">{rate >= 1e5 ? `${(rate / 1e6).toFixed(2)} MHz` : `${Math.round(rate).toLocaleString()} Hz`}</span>;
}

/** The directory of the disk. Clicking a file types its name on the keyboard, as a person would. */
function Disk({ machine, files, booted, program }: { machine: MachineControls; files: ComputerFile[]; booted: boolean; program: string }) {
  const [list, setList] = useState<DiskFile[]>([]);
  const position = machine.snap?.computer.devices.disk;
  useEffect(() => {
    if (!booted) return setList([]);
    let stale = false;
    api.disk().then((l) => { if (!stale) setList(l); }, () => {});
    return () => { stale = true; };
  }, [booted, files, program, position, machine.checked.count === 0]);

  const open = (file: DiskFile) => {
    machine.type(`${file.kind === "text" ? "type " : ""}${file.name.toLowerCase()}\n`);
    if (!machine.running) machine.run();
  };
  return (
    <section className="panel disk">
      <header><h2>Disk</h2><span>{booted ? `${list.length} of 15 files` : ""}</span></header>
      {!booted
        ? <p className="empty">{machine.loaded === null ? "Switch the computer on to use its disk." : "Only the monitor uses the disk. Restart the computer to load it."}</p>
        : (
          <ul className="scroll">
            {list.map((f) => (
              <li key={f.slot}>
                <button disabled={program !== "MONITOR"} aria-current={f.name === program}
                        title={program === "MONITOR" ? `Types ${f.kind === "text" ? "TYPE " : ""}${f.name} on the keyboard` : `Leave ${program} first. Most programs end with Esc`} onClick={() => open(f)}>
                  <b>{f.name}</b><span>{f.name === program ? "running" : f.kind}</span><code>{f.words.toLocaleString()} words</code>
                </button>
              </li>
            ))}
          </ul>
        )}
      <footer>{booted ? "Or type HELP on the keyboard" : ""}</footer>
    </section>
  );
}

/** What is where in the 64 KB, from the registers and files that decide it. */
function Memory({ machine, files, booted }: { machine: MachineControls; files: ComputerFile[]; booted: boolean }) {
  const s = machine.snap;
  if (!s) return null;
  const { code_base, code_end } = s.computer.devices;
  const size = (name: string) => files.find((f) => f.name === name)?.assembly.rows.reduce((n, r) => n + r.words.length * 2, 0) ?? 0;
  const monitor = size("MONITOR"), app = code_end > code_base ? size(s.computer.program) || code_end - code_base : 0;
  const stack = Math.max(0, 0xf000 - s.state.sp), pc = s.state.pc;
  const areas: [string, string, number, number, boolean][] = [
    ["Vectors", "0000", 0x100, 0x20, false],
    ["Monitor", "0100", 0x3f00, monitor, pc >= 0x100 && pc < 0x4000],
    ["Program", "4000", 0x2000, app, pc >= 0x4000 && pc < 0x6000],
    ["Free", "6000", 0x8c00, 0, false],
    ["Stack", "EC00", 0x400, stack, false],
    ["Devices", "F000", 0x1000, 0, false],
  ];
  return (
    <section className="panel map">
      <header><h2>Memory</h2><span>bytes used</span></header>
      {!booted ? <p className="empty">{machine.loaded === null ? "Empty." : "Holds the program from CPU Lab."}</p> : (
        <ul>
          {areas.map(([name, at, bytes, used, here]) => (
            <li key={name} className={here ? "here" : ""}>
              <code>{at}</code><b>{name}</b><span>{used ? `${used.toLocaleString()} of ${bytes.toLocaleString()}` : bytes.toLocaleString()}</span>
              <i><i style={{ width: `${Math.min(100, used / bytes * 100)}%` }} /></i>
            </li>
          ))}
        </ul>
      )}
      {booted && <footer>The marked area holds the next instruction</footer>}
    </section>
  );
}
