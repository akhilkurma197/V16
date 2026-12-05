// The smaller tools of the laptop around the V16: settings, snapshots, the game library, help.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, COMPUTER_NUMBER, hex, type Frame, type OsFile, type SavedState } from "../api";
import { Keyboard } from "../computer/Keyboard";
import { paint, paintVideo } from "../computer/display";
import type { MachineControls } from "../useMachine";
import { Glyph, Icon, iconOf } from "./icons";
import { ACCENTS, useSlowly, type Look } from "./state";
import { Wallpaper, WALLPAPERS } from "./Wallpaper";

// ---------------------------------------------------------------- settings

export function Settings({ look, change, originalDisk }: { look: Look; change: (c: Partial<Look>) => void; originalDisk: () => void }) {
  const [sure, setSure] = useState(false);
  const connected = !!useSlowly(500)?.devices.line_cable;
  const other = 3 - COMPUTER_NUMBER;
  return (
    <div className="tool"><div className="page settings">
      <h3>Colours</h3>
      <div className="choice">
        {(["dark", "light"] as const).map((t) => <button key={t} aria-pressed={look.theme === t} onClick={() => change({ theme: t })}>{t === "dark" ? "Dark" : "Light"}</button>)}
        <span className="swatches">{Object.entries(ACCENTS).map(([name, colour]) => <button key={name} aria-pressed={look.accent === name} aria-label={name} title={name} style={{ background: colour }} onClick={() => change({ accent: name })} />)}</span>
      </div>
      <h3>Wallpaper</h3>
      <div className="papers">{Object.keys(WALLPAPERS).map((name) => <button key={name} aria-pressed={look.wallpaper === name} onClick={() => change({ wallpaper: name })}><span><Wallpaper name={name} /></span>{name}</button>)}</div>
      <h3>Desktop</h3>
      <label><input type="checkbox" checked={look.widget} onChange={(e) => change({ widget: e.target.checked })} />Show the processor at work</label>
      <label><input type="checkbox" checked={look.labels} onChange={(e) => change({ labels: e.target.checked })} />Show names in the taskbar</label>
      <h3>Sound</h3>
      <label><input type="checkbox" checked={look.sound} onChange={(e) => change({ sound: e.target.checked })} />Play the tones of the V16</label>
      <label>Volume of the laptop <input type="range" min="5" max="100" value={look.volume} disabled={!look.sound} onChange={(e) => change({ volume: +e.target.value })} /></label>
      <h3>Second computer</h3>
      <p className="quiet">This is computer {COMPUTER_NUMBER}. {connected ? `Computer ${other} is on, and a serial line connects the two. Open Link on both to send messages and files.` : `Computer ${other} is off or stands still. It opens in a window of its own and has its own processor and disk. Keep both windows in view: a browser stops a window that is covered.`}</p>
      <button disabled={connected} onClick={() => window.open(`/?computer=${other}`, `v16-computer-${other}`, "popup,width=960,height=720")}>Switch on computer {other}</button>
      <h3>Disk</h3>
      <p className="quiet">The V16 disk stays as it is when the computer is off. The original disk has all programs and samples, and none of your files.</p>
      {sure
        ? <p className="row"><span className="grow">This deletes every file you saved on the V16 disk.</span><button className="danger" onClick={() => { setSure(false); originalDisk(); }}>Delete my files</button><button onClick={() => setSure(false)}>Keep them</button></p>
        : <button onClick={() => setSure(true)}>Put in the original disk…</button>}
    </div></div>
  );
}

// ---------------------------------------------------------------- snapshots

function Picture({ of }: { of: SavedState }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = canvas.current!.getContext("2d")!;
    if (of.video) paintVideo(g, of.video, 1); else if (of.frame) paint(g, of.frame as Frame, 1);
  }, [of]);
  return <canvas ref={canvas} width={256} height={192} />;
}

export function Snapshots({ machine, nameOf, say }: { machine: MachineControls; nameOf: (path: string) => string; say: (text: string) => void }) {
  const [list, setList] = useState<SavedState[]>([]), [name, setName] = useState("");
  const refresh = () => api.os.snapshots().then(setList, () => {});
  useEffect(() => { void refresh(); }, []);
  const failed = (e: Error) => say(e.message);
  const take = async () => {
    await api.os.snapshot(name.trim() || `Snapshot ${(list.at(-1)?.number ?? 0) + 1}`).catch(failed);
    setName("");
    void refresh();
  };
  const restore = async (s: SavedState) => {
    await machine.alter((memory) => api.os.restore(memory, s.number)).catch(failed);
    say(`The computer is as it was in "${s.name}", with its disk.`);
  };
  return (
    <div className="tool"><div className="page">
      <form className="row" onSubmit={(e) => { e.preventDefault(); void take(); }}>
        <input className="grow" value={name} maxLength={40} placeholder="Name of the snapshot" aria-label="Name of the snapshot" onChange={(e) => setName(e.target.value)} />
        <button className="strong">Take a snapshot</button>
      </form>
      <p className="quiet">A snapshot holds the whole machine between two instructions: registers, memory, video memory, devices and the disk. Restoring one puts all of it back, also files saved since. They are not files: closing or reloading this page, or stopping the simulator, deletes them. Twelve at most.</p>
      <ul className="snapshots">
        {list.map((s) => (
          <li key={s.number}>
            <Picture of={s} />
            <b>{s.name}</b><small>{s.time}, {nameOf(s.program)}, {s.instructions.toLocaleString()} instructions, PC {hex(s.pc)}</small>
            <span className="row"><button onClick={() => void restore(s)}>Restore</button><button onClick={() => void api.os.forget(s.number).then(refresh, failed)}>Delete</button></span>
          </li>
        ))}
      </ul>
    </div></div>
  );
}

// ---------------------------------------------------------------- the game library

export function Arcade({ files, open, lab }: { files: OsFile[]; open: (f: OsFile) => void; lab: (f: OsFile) => void }) {
  const games = files.filter((f) => f.kind === 1 + 1 && f.path.startsWith("/PROGRAMS/GAMES/"));
  const kinds = [...new Set(games.map((g) => g.info?.kind || "Other"))].sort();
  const [kind, setKind] = useState("All"), [picked, setPicked] = useState<string | null>(null);
  const shown = games.filter((g) => kind === "All" || (g.info?.kind || "Other") === kind);
  const game = games.find((g) => g.path === picked) ?? shown[0];
  return (
    <div className="tool arcade">
      <nav className="tabs">{["All", ...kinds].map((k) => <button key={k} role="tab" aria-selected={k === kind} onClick={() => setKind(k)}>{k}</button>)}</nav>
      <div className="library">
        <ul>
          {shown.map((g) => (
            <li key={g.path}><button aria-pressed={g === game} onClick={() => setPicked(g.path)} onDoubleClick={() => open(g)}>
              <Icon name={iconOf(g)} size={52} /><b>{g.title}</b><small>{g.best ? `Best ${g.best.toLocaleString()}` : "Not played yet"}</small>
            </button></li>
          ))}
        </ul>
        {game && (
          <aside>
            <Icon name={iconOf(game)} size={76} />
            <h3>{game.title}</h3>
            {game.info?.status && <em>{game.info.status}</em>}
            <p>{game.info?.about}</p>
            <dl className="facts">
              <div><dt>Best score</dt><dd>{game.best ? game.best.toLocaleString() : "–"}</dd></div>
              <div><dt>Keys</dt><dd>{game.info?.keys || "–"}</dd></div>
              <div><dt>Size</dt><dd>{game.words.toLocaleString()} words</dd></div>
              <div><dt>Written in</dt><dd>{game.language || "your own source"}</dd></div>
            </dl>
            <button className="strong" onClick={() => open(game)}>Play</button>
            <button onClick={() => lab(game)} title="Starts the game, then stops the clock in CPU Lab">Start in CPU Lab</button>
          </aside>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- keyboard

export function KeyboardTool({ machine }: { machine: MachineControls }) {
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const send = useCallback((down: boolean, code: number) => {
    setHeld((old) => { const next = new Set(old); if (down) next.add(code); else next.delete(code); return next; });
    machine.key(down, code);
  }, [machine.key]);
  return <div className="tool keys-tool"><Keyboard held={held} send={send} /></div>;
}

// ---------------------------------------------------------------- help

const KEYS: [string, string][] = [
  ["Ctrl Space", "Start menu"], ["F11", "Full screen"], ["Alt Enter", "One program fills everything. Esc leaves"], ["Alt 1 to 9", "Programs in the taskbar"],
  ["F8", "Stop and start the processor"], ["F7  F10  F9", "One clock cycle, one instruction, one back"],
  ["Tab  ↑ ↓", "In the terminal: complete a name, earlier commands"], ["Ctrl S", "Save, in programs that have files"],
];
export function Help() {
  return (
    <div className="tool"><div className="page help">
      <h3>This computer</h3>
      <p>The V16 is a 16-bit processor with 64 KB of memory, designed for this project. The programs in the windows are its machine code. It runs one program at a time; the others wait on its disk, exactly where they were.</p>
      <p>Stop it at any moment with the chip button of a window. CPU Lab then shows the instruction it was about to execute, down to the gates. Come back, and the program goes on from there.</p>
      <h3>Keys</h3>
      <dl>{KEYS.map(([k, what]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>)}</dl>
      <h3>First things to try</h3>
      <ul>
        <li>Open the Terminal and type HELP. DIR lists files, a file name opens it.</li>
        <li>Draw something in Paint, stop it in CPU Lab while you draw, and look at the STORE that sends a dot to the graphics controller.</li>
        <li>Take a snapshot, make a mess, restore it.</li>
        <li>Change a program in V16 Studio and put it on the disk under your own name.</li>
      </ul>
    </div></div>
  );
}

// ---------------------------------------------------------------- menus

export interface MenuItem { label: string; act: () => void; off?: boolean; line?: boolean }
export function Menu({ at, items, close }: { at: { x: number; y: number }; items: MenuItem[]; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);
  useEffect(() => {
    const r = ref.current!.getBoundingClientRect(), desk = ref.current!.offsetParent!.getBoundingClientRect();
    setPlace({ x: Math.min(at.x, innerWidth - r.width - 6) - desk.left, y: (at.y + r.height > innerHeight - 6 ? at.y - r.height : at.y) - desk.top });
    ref.current!.querySelector("button")?.focus();
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      const all = [...ref.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")], i = all.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Escape") close();
      else if (e.key === "ArrowDown") all[(i + 1) % all.length].focus();
      else if (e.key === "ArrowUp") all[(i + all.length - 1) % all.length].focus();
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    addEventListener("pointerdown", away, true);
    addEventListener("keydown", key, true);
    return () => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", key, true); };
  }, []);
  return (
    <div className="menu" role="menu" ref={ref} style={{ left: place.x, top: place.y }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((i) => <button key={i.label} role="menuitem" className={i.line ? "line" : ""} disabled={i.off} onClick={() => { close(); i.act(); }}>{i.label}</button>)}
    </div>
  );
}

export const Round = ({ glyph, label, act, on, off }: { glyph: string; label: string; act: (e: React.MouseEvent) => void; on?: boolean; off?: boolean }) =>
  <button className="round" onClick={act} aria-label={label} title={label} aria-pressed={on} disabled={off}><Glyph name={glyph} /></button>;
