// The desktop of the V16 computer. The laptop draws the windows, the taskbar and the menus. What is inside a
// window of a program, and which programs exist, comes from the V16 alone (docs/SYSTEM.md).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { COMPUTER_NUMBER, hex, type OsFile, type Unit } from "../api";
import { Devices } from "../computer/Devices";
import { frames } from "../computer/display";
import { useKeyboard } from "../computer/keys";
import { Screen } from "../computer/Screen";
import { useSound } from "../computer/sound";
import { COMPUTER, type MachineControls } from "../useMachine";
import { Display, useDriving } from "./Display";
import { around, cascade, hug, keepInside, zoomFor, type Place } from "./geometry";
import { Icon, iconOf, Logo } from "./icons";
import { StartMenu, type Tool } from "./StartMenu";
import { ACCENTS, clockOf, PANEL, READY, useFiles, useLook, useSeen, useSlowly } from "./state";
import { Studio } from "./Studio";
import { SystemMonitor } from "./SystemMonitor";
import { Arcade, Help, KeyboardTool, Menu, Round, Settings, Snapshots, type MenuItem } from "./tools";
import { Wallpaper } from "./Wallpaper";
import { Window, type Win } from "./Window";
import "./desktop.css";

const TOOLS: (Tool & { size: { w: number; h: number }; passive?: boolean })[] = [
  { id: "arcade", title: "Arcade", icon: "arcade", about: "All games on the disk, with their best scores", size: { w: 760, h: 500 } },
  { id: "studio", title: "V16 Studio", icon: "studio", about: "Write, translate and run your own programs", size: { w: 800, h: 580 } },
  { id: "monitor", title: "System Monitor", icon: "monitor", about: "Processor, programs and memory at work", size: { w: 600, h: 520 }, passive: true },
  { id: "devices", title: "Devices", icon: "devices", about: "Registers and use of every device", size: { w: 380, h: 600 }, passive: true },
  { id: "snapshots", title: "Snapshots", icon: "snapshot", about: "Keep the whole machine and return to it", size: { w: 640, h: 470 } },
  { id: "keyboard", title: "Keyboard", icon: "keyboard", about: "The V16 keyboard for the mouse", size: { w: 620, h: 230 }, passive: true },
  { id: "settings", title: "Settings", icon: "settings", about: "Colours, wallpaper, sound, disk", size: { w: 560, h: 560 } },
  { id: "help", title: "Help", icon: "help", about: "Keys, and first things to try", size: { w: 560, h: 520 } },
];
const TERMINAL = "/SYSTEM/BIN/TERMINAL.APP";
const ON_DESK = ["/PROGRAMS/UTILITIES/FILES.APP", TERMINAL, "/PROGRAMS/EDITORS/NOTES.APP", "/PROGRAMS/EDITORS/PAINT.APP", "arcade", "studio", "monitor"];
const idOf = (p: { number: number; file: number }) => `app:${p.number}:${p.file}`;
const numberOf = (id: string) => +id.split(":")[1];

interface Props {
  machine: MachineControls; visible: boolean;
  source: (pc: number) => string;                 // the line of assembly at an address
  title: string;                                  // of a program from CPU Lab
  examine: () => void; stopAt: (unit: Unit) => void; catchStart: () => void; installed: (path: string) => void;
  full: boolean; setFull: (on: boolean) => Promise<boolean>;
}

export function Desktop({ machine, visible, source, title, examine, stopAt, catchStart, installed, full, setFull }: Props) {
  const seen = useSeen(), [look, change] = useLook();
  const { running, loaded, speed } = machine;
  const [off, setOff] = useState(false);
  const on = loaded !== null && !off, os = on && loaded === COMPUTER && seen.kind === "system" ? seen.system : null;
  const ready = os?.post === READY;
  const { files } = useFiles(ready ? os!.files : undefined);
  const byNumber = useMemo(() => new Map(files.map((f) => [f.number, f])), [files]);
  const fileOf = useCallback((n: number) => byNumber.get(n), [byNumber]);
  useSound(look.sound && on, look.volume / 100);

  // ---------------------------------------------------------------- messages

  const [toasts, setToasts] = useState<{ id: number; text: string; bad?: boolean; act?: { label: string; do: () => void } }[]>([]);
  const say = useCallback((text: string, bad = false, act?: { label: string; do: () => void }) => {
    const id = performance.now();
    setToasts((all) => [...all.slice(-2), { id, text, bad, act }]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), act ? 12000 : 5000);
  }, []);
  const { message } = machine;
  useEffect(() => { if (message && visible && on) say(message.text, message.tone === "bad"); }, [message]);
  const crash = os?.crash, crashes = useRef<number | null>(null);
  useEffect(() => {
    if (!crash) { crashes.current = null; return; }
    if (crashes.current !== null && crash.count > crashes.current) {
      const what = ["a division by zero", "an instruction that does not exist", "an access to memory that is not allowed", "a stack overflow", "more POPs than PUSHes"][crash.exception - 8] ?? `exception ${crash.exception}`;
      say(`${fileOf(crash.file)?.title ?? "A program"} was ended: ${what} at ${hex(crash.address)}. The kernel went on.`, true);
    }
    crashes.current = crash.count;
  }, [crash?.count]);

  // ---------------------------------------------------------------- windows

  const desk = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ w: 1200, h: 650 });
  const [wins, setWins] = useState<Win[]>([]);             // the last one is in front
  const [immersed, setImmersed] = useState<string | null>(null);
  const areaNow = useRef(area); areaNow.current = area;
  useLayoutEffect(() => {
    const el = desk.current;
    if (!el) return;
    const measure = () => {
      if (!el.clientWidth) return;
      const next = { w: el.clientWidth, h: el.clientHeight };
      setArea(next);
      setWins((all) => all.map((w) => ({ ...w, place: keepInside(w.place, next) })));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    measure();
    return () => watch.disconnect();
  }, [on, ready]);

  const alter = useCallback((id: string, part: Partial<Win>) => setWins((all) => all.map((w) => (w.id === id ? { ...w, ...part } : w))), []);
  const raise = useCallback((id: string) => setWins((all) => {
    const w = all.find((v) => v.id === id);
    return !w || all.at(-1) === w && !w.hidden ? all : [...all.filter((v) => v !== w), { ...w, hidden: false }];
  }), []);

  // Every picture the kernel has given out gets a window, and loses it when the kernel takes it back.
  const apps = useMemo(() => (os && ready ? os.list.filter((p) => p.surface === p.number) : []), [os, ready]);
  const current = os?.list.find((p) => p.number === os.current) ?? null, front = apps.find((p) => p.surface === current?.surface) ?? null;
  const ids = apps.map(idOf).join();
  const lookNow = useRef(look); lookNow.current = look;
  const key = useCallback((id: string) => (id.startsWith("app:") ? fileOf(+id.split(":")[2])?.path ?? "" : id), [fileOf]);
  useEffect(() => {
    const now = ids ? ids.split(",") : [];
    setWins((all) => {
      const kept = all.filter((w) => !w.id.startsWith("app:") || now.includes(w.id));
      for (const id of now) {
        if (kept.some((w) => w.id === id)) continue;
        const a = areaNow.current, old = lookNow.current.places[key(id)];
        const zoom = Math.max(1, zoomFor(a.w * 0.66, a.h * 0.8, devicePixelRatio));
        const wide = fileOf(+id.split(":")[2])?.info?.icon === "racing", most = Math.min(a.w * 0.9, (a.h * 0.9 - 40) * 16 / 9);
        const size = old ? { w: old[2], h: old[3] } : wide ? { w: most, h: most * 9 / 16 + 36 } : around(zoom, devicePixelRatio);
        const place = old && !kept.some((w) => Math.abs(w.place.x - old[0]) < 12 && Math.abs(w.place.y - old[1]) < 12)
          ? keepInside({ x: old[0], y: old[1], ...size }, a) : cascade(size, kept.length, a);
        kept.push({ id, place, dock: null, hidden: false });
      }
      return kept;
    });
  }, [ids]);
  const frontId = front ? idOf(front) : "";
  useEffect(() => { if (frontId) raise(frontId); }, [frontId]);
  useEffect(() => { if (immersed && !wins.some((w) => w.id === immersed)) setImmersed(null); }, [wins, immersed]);

  // Where a window was is remembered for the next time.
  useEffect(() => {
    const timer = setTimeout(() => {
      const places = { ...lookNow.current.places };
      for (const w of wins) { const k = key(w.id), { x, y, w: width, h } = w.place; if (k) places[k] = [x, y, width, h]; }
      if (JSON.stringify(places) !== JSON.stringify(lookNow.current.places)) change({ places });
    }, 800);
    return () => clearTimeout(timer);
  }, [wins]);

  // ---------------------------------------------------------------- asking the kernel

  const ask = useCallback((word: number) => {
    machine.request(word);
    if (speed !== "real") machine.setSpeed("real");
    if (!running) machine.run();
  }, [machine.request, machine.run, machine.setSpeed, running, speed]);

  const open = useCallback((f: OsFile, another = false) => {
    const there = apps.find((p) => p.file === f.number);
    if (there && !another) { raise(idOf(there)); ask(PANEL.focus(there.number)); return; }
    if (os && os.list.length >= 8) { say("Eight programs are open, and there is room for no more. Close one first.", true); return; }
    ask(PANEL.open(f.number));
    change({ recent: [f.path, ...lookNow.current.recent.filter((p) => p !== f.path)].slice(0, 12) });
  }, [apps, ask, change, os, raise, say]);

  const tool = useCallback((id: string) => {
    const t = TOOLS.find((v) => v.id === id)!;
    setWins((all) => {
      const there = all.find((w) => w.id === id);
      if (there) return [...all.filter((w) => w !== there), { ...there, hidden: false }];
      const a = areaNow.current, old = lookNow.current.places[id];
      return [...all, { id, dock: null, hidden: false, place: old ? keepInside({ x: old[0], y: old[1], w: old[2], h: old[3] }, a) : cascade(t.size, all.length, a) }];
    });
  }, []);

  const focus = (id: string) => {
    raise(id);
    if (id.startsWith("app:") && id !== frontId) ask(PANEL.focus(numberOf(id)));
  };
  const close = (id: string) => {
    if (id.startsWith("app:")) ask(PANEL.close(numberOf(id)));
    else setWins((all) => all.filter((w) => w.id !== id));
  };
  const minimise = (id: string) => {
    alter(id, { hidden: true });
    if (id !== frontId) return;
    const next = wins.filter((w) => w.id !== id && !w.hidden && w.id.startsWith("app:")).at(-1);
    ask(next ? PANEL.focus(numberOf(next.id)) : PANEL.sleep);
  };
  /** Stops the processor in this program and shows it in CPU Lab. */
  const toLab = useCallback(async (id: string) => {
    const number = numberOf(id), there = () => { const s = frames.get()?.system; return s?.list.find((p) => p.number === s.current)?.surface === number; };
    if (!there()) {
      ask(PANEL.focus(number));
      for (let i = 0; i < 80 && !there(); i++) await new Promise((r) => setTimeout(r, 25));
    }
    examine();
  }, [ask, examine]);
  const openInLab = useCallback(async (path: string) => {
    const file = files.find((f) => f.path === path);
    if (!file) return;
    catchStart();
    await new Promise((r) => setTimeout(r, 120));              // the breakpoint gets to the simulator first
    open(file, true);
  }, [catchStart, files, open]);

  // A program that was just written has no number until the directory has been read again.
  const [wanted, setWanted] = useState<{ path: string; lab: boolean } | null>(null);
  useEffect(() => {
    const f = wanted && files.find((v) => v.path === wanted.path);
    if (!f) return;
    setWanted(null);
    if (wanted.lab) void openInLab(f.path); else open(f, true);
  }, [wanted, files]);

  // ---------------------------------------------------------------- power

  const [asking, setAsking] = useState<null | { what: string; then: () => void }>(null);
  const start = useCallback((what: "system" | "monitor" = "system", newDisk = false) => {
    setOff(false); setImmersed(null); setAsking(null);
    setWins((all) => all.filter((w) => !w.id.startsWith("app:")));
    void machine.boot(what, newDisk);
  }, [machine.boot]);
  /** Asks the programs to close, as they may have something to save. */
  const afterClosing = async (what: string, then: () => void) => {
    const list = () => frames.get()?.system?.list ?? [];
    for (const p of [...list()].reverse()) if (p.surface === p.number) ask(PANEL.close(p.number));
    for (let i = 0; i < 30 && list().length; i++) await new Promise((r) => setTimeout(r, 50));
    if (!list().length) then();
    else setAsking({ what, then });
  };
  const shut = () => { machine.pause(); setOff(true); setAsking(null); };
  const power = [
    { label: "Shut down", act: () => void afterClosing("Shut down", shut) },
    { label: "Restart", act: () => void afterClosing("Restart", () => start()) },
    { label: "Reset at once", act: () => start() },
    { label: "Snapshots…", act: () => tool("snapshots"), line: true },
    { label: "Start the maintenance monitor", act: () => void afterClosing("Start the monitor", () => start("monitor")) },
  ];

  // ---------------------------------------------------------------- keyboard and shortcuts

  const [startOpen, setStart] = useState(false), [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const shownWins = wins.filter((w) => !w.hidden), top = shownWins.at(-1);
  const passive = !top || TOOLS.some((t) => t.id === top.id && t.passive) && front !== null;
  const typing = ready ? front !== null && !startOpen && !menu && !asking && (top?.id === frontId || passive) : on;
  const driving = useDriving();                            // the program in front uses the SCENE device, so Shift and Esc are keys of its own
  useKeyboard(visible && typing, machine.key, seen.kind === "system", driving);

  const bar = useMemo(() => {
    const pinned = look.pinned.slice(0, 5).filter((p) => files.some((f) => f.path === p));
    const open = wins.map((w) => w.id).sort((a, b) => (a.startsWith("app:") ? 0 : 1) - (b.startsWith("app:") ? 0 : 1) || (a < b ? -1 : 1));
    return { pinned: pinned.filter((p) => !open.some((id) => key(id) === p)), open };
  }, [files, key, look.pinned, wins]);
  const choose = (id: string) => { const w = wins.find((v) => v.id === id); if (w && w === top && !w.hidden) minimise(id); else focus(id); };

  const short = useRef<(e: KeyboardEvent) => void>(() => {});
  short.current = (e) => {
    if (!visible) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "F11") { done(); void goFull(); }
    else if (ready && e.ctrlKey && e.code === "Space") { done(); setStart(!startOpen); }
    else if (ready && e.altKey && e.key === "Enter" && top?.id.startsWith("app:")) { done(); setImmersed(immersed ? null : top.id); }
    else if (ready && e.altKey && /^[1-9]$/.test(e.key) && bar.open[+e.key - 1]) { done(); focus(bar.open[+e.key - 1]); }
    else if (e.key === "Escape" && immersed && !driving) { done(); setImmersed(null); }
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => short.current(e);
    addEventListener("keydown", listen, true);
    return () => removeEventListener("keydown", listen, true);
  }, []);
  const goFull = async () => { if (!await setFull(!full)) say("This browser did not allow full screen. F11 of the browser itself may work.", true); };

  // ---------------------------------------------------------------- drawing

  const nameOf = (path: string) => files.find((f) => f.path === path)?.title ?? (path === "KERNEL" ? "Kernel" : path);
  const titleOf = (id: string) => (id.startsWith("app:") ? fileOf(+id.split(":")[2])?.title ?? "Program" : TOOLS.find((t) => t.id === id)!.title);
  const iconFor = (id: string) => { const f = id.startsWith("app:") ? fileOf(+id.split(":")[2]) : undefined; return f ? iconOf(f) : TOOLS.find((t) => t.id === id)?.icon ?? "app"; };
  const pin = (path: string) => {
    const there = look.pinned.includes(path);
    change({ pinned: there ? look.pinned.filter((p) => p !== path) : [...look.pinned, path] });
    say(`${nameOf(path)} ${there ? "is no longer pinned" : "is pinned to the start menu"}.`);
  };
  const windowMenu = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    const w = wins.find((v) => v.id === id)!, app = id.startsWith("app:"), f = app ? fileOf(+id.split(":")[2]) : undefined;
    setMenu({ x: e.clientX, y: e.clientY, items: [
      { label: w.hidden ? "Show" : "Minimise", act: () => (w.hidden ? focus(id) : minimise(id)) },
      { label: w.dock === "full" ? "Restore" : "Maximise", act: () => { focus(id); alter(id, { dock: w.dock === "full" ? null : "full" }); } },
      { label: "Left half", act: () => { focus(id); alter(id, { dock: "left" }); } }, { label: "Right half", act: () => { focus(id); alter(id, { dock: "right" }); } },
      ...(app ? [{ label: "Fill the whole screen", act: () => { focus(id); setImmersed(id); }, line: true }, { label: "Open in CPU Lab", act: () => void toLab(id) },
        ...(f ? [{ label: "New window", act: () => open(f, true) }, { label: look.pinned.includes(f.path) ? "Unpin" : "Pin", act: () => pin(f.path) }] : [])] : []),
      { label: "Close", act: () => close(id), line: true },
    ] });
  };

  const body = (id: string) => {
    switch (id) {
      case "arcade": return <Arcade files={files} open={(f) => open(f)} lab={(f) => void openInLab(f.path)} />;
      case "studio": return <Studio files={files} on={ready} installed={installed} run={(path, lab) => setWanted({ path, lab })} />;
      case "monitor": return <SystemMonitor fileOf={fileOf} running={running} source={source} lab={examine} show={(n) => ask(PANEL.focus(n))} end={(n) => ask(PANEL.close(n))} />;
      case "devices": return <div className="lab-colours"><Devices on={on} source={source} stopAt={stopAt} /></div>;
      case "snapshots": return <Snapshots machine={machine} nameOf={nameOf} say={say} />;
      case "keyboard": return <KeyboardTool machine={machine} />;
      case "settings": return <Settings look={look} change={change} originalDisk={() => start("system", true)} />;
      default: return <Help />;
    }
  };

  const style = { "--accent": ACCENTS[look.accent] ?? ACCENTS.Blue } as React.CSSProperties;
  const frame = `desktop ${look.theme}`;
  const kept = useSlowly(500)?.kept;
  const toastList = <div className="toasts" role="status">
    {on && kept === false && <p className="bad">This computer was switched on in another window, and that one has the disk now. What you save here from now on is lost when this window closes.<button onClick={() => start()}>Restart here with the disk</button></p>}
    {toasts.map((t) => <p key={t.id} className={t.bad ? "bad" : ""}>{t.text}{t.act && <button onClick={t.act.do}>{t.act.label}</button>}</p>)}</div>;

  if (!on) return (
    <main className={`${frame} off-screen`} hidden={!visible} style={style}>
      <button className="power-button" onClick={() => start()} aria-label="Switch on"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 8v16M15.500 13.500a14 14 0 1 0 17 0" /></svg></button>
      <h2><Logo size={22} />V16{COMPUTER_NUMBER === 2 && " second computer"}</h2>
      <p>{off ? "The computer is off. Its disk keeps your files." : "A 16-bit computer that runs its own machine code."}</p>
    </main>
  );

  // Until the kernel has finished its self-test, and when something else was loaded, the display is all there is.
  if (!ready) {
    const boots = os !== null, failed = boots && (os.post & 0x80) !== 0;
    return (
      <main className={`${frame} console ${boots ? "boots" : ""}`} hidden={!visible} style={style}>
        <div className="console-screen"><Screen /></div>
        {boots
          ? <p className="console-bar"><span className="quiet">{os.post === 0x85 ? "The disk has no file system. Press F to make one, or put in the original disk with all programs."
              : failed ? `The kernel stopped with code ${hex(os.post, 2)}. CPU Lab shows where.` : `Self-test, code ${hex(os.post, 2)}. The processor is drawing this screen.`}</span>
              {os.post === 0x85 && <button onClick={() => start("system", true)}>Original disk</button>}
              {failed && os.post !== 0x85 && <><button onClick={examine}>Open in CPU Lab</button><button className="strong" onClick={() => start()}>Restart</button></>}</p>
          : <p className="console-bar">
              <b>{seen.kind === "monitor" ? "Maintenance monitor" : title}</b>
              <span className="quiet">{seen.kind === "monitor" ? "The first system of this computer, in text mode. Type HELP." : "A program from CPU Lab has the whole machine."}</span>
              <button onClick={() => (running ? machine.pause() : machine.run())}>{running ? "Pause" : "Run"}</button>
              <button onClick={examine}>Open in CPU Lab</button>
              <button className="strong" onClick={() => start()}>Start V16/OS</button>
            </p>}
        {toastList}
      </main>
    );
  }

  return (
    <main className={`${frame} ${immersed ? "has-immersed" : ""}`} hidden={!visible} style={style}>
      <Wallpaper name={look.wallpaper} />
      <div className="windows" ref={desk}
           onContextMenu={(e) => {
             if ((e.target as Element).closest(".window")) return;
             e.preventDefault();
             setMenu({ x: e.clientX, y: e.clientY, items: [
               { label: "Open a terminal", act: () => { const f = files.find((v) => v.path === TERMINAL); if (f) open(f, true); } },
               { label: "Take a snapshot", act: () => tool("snapshots") }, { label: "System Monitor", act: () => tool("monitor") },
               { label: look.widget ? "Hide the processor" : "Show the processor", act: () => change({ widget: !look.widget }), line: true },
               { label: "Wallpaper and colours", act: () => tool("settings") },
             ] });
           }}>
        <ul className="desk-icons">
          {ON_DESK.map((id) => {
            const f = files.find((v) => v.path === id), t = TOOLS.find((v) => v.id === id);
            if (!f && !t) return null;
            const act = () => (f ? open(f) : tool(id));
            return <li key={id}><button onDoubleClick={act} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); act(); } }}><Icon name={f ? iconOf(f) : t!.icon} size={44} /><span>{f?.title ?? t?.title}</span></button></li>;
          })}
        </ul>
        {look.widget && <Processor running={running} program={nameOf(seen.program)} source={source} examine={examine} />}
        {wins.map((w, i) => {
          const app = w.id.startsWith("app:"), mine = app && w.id === frontId, active = w === top && (!app || mine), p = apps.find((v) => idOf(v) === w.id);
          const surface = p ? p.surface : 0, child = mine && current && current.number !== front!.number ? fileOf(current.file)?.title : "";
          return (
            <Window key={w.id} win={w} z={i + 10} active={active} area={area} title={titleOf(w.id)} icon={iconFor(w.id)}
                    note={!app ? undefined : child ? `runs ${child}` : mine ? (running ? undefined : "Processor stopped") : "Suspended"}
                    change={alter} focus={() => focus(w.id)} close={() => close(w.id)} minimise={() => minimise(w.id)} menu={(e) => windowMenu(w.id, e)}
                    settle={app && iconFor(w.id) !== "racing" ? (p: Place) => hug(p, devicePixelRatio) : undefined} immersed={immersed === w.id}
                    buttons={app && <Round glyph="chip" label="Stop here and open in CPU Lab" act={() => void toLab(w.id)} />}>
              {app ? <Display surface={surface} shown={mine} active={active} machine={machine} cursor={iconFor(w.id) === "paint" ? "crosshair" : "default"}
                                sound={look.sound ? look.volume / 100 : 0} immersed={immersed === w.id} immerse={() => setImmersed(immersed ? null : w.id)} /> : body(w.id)}
            </Window>
          );
        })}
        {immersed && <p className="leave" key={immersed}>{driving ? "Alt Enter returns" : "Esc returns"} to the desktop</p>}
      </div>

      {startOpen && <StartMenu files={files} tools={TOOLS} pinned={look.pinned} recent={look.recent} power={power} open={(f) => open(f)} tool={tool} pin={pin} close={() => setStart(false)} />}

      <nav className="taskbar" aria-label="Taskbar">
        <div className="bar-left">
          <Round glyph={running ? "pause" : "play"} label={running ? "Stop the processor (F8)" : "Let the processor run (F8)"} act={() => { if (running) machine.pause(); else { machine.setSpeed("real"); machine.run(); } }} on={!running} />
          <Round glyph="back" label="Go back 5 seconds. What you did since then is repeated until you do something new" act={() => void machine.rewind(5)} />
        </div>
        <div className="bar-apps">
          <button className="start-button" aria-expanded={startOpen} title="Start (Ctrl Space)" aria-label="Start" onClick={() => setStart(!startOpen)}><Logo size={20} /></button>
          {bar.pinned.map((p) => { const f = files.find((v) => v.path === p)!; return <button key={p} title={f.title} aria-label={f.title} onClick={() => open(f)}><Icon name={iconOf(f)} size={26} /></button>; })}
          {bar.open.map((id) => (
            <button key={id} className={`open ${top?.id === id ? "top" : ""} ${id === frontId ? "runs" : ""}`} title={titleOf(id)} aria-label={titleOf(id)} onClick={() => choose(id)} onContextMenu={(e) => windowMenu(id, e)}>
              <Icon name={iconFor(id)} size={24} />{look.labels && <span>{titleOf(id)}</span>}
            </button>
          ))}
        </div>
        <div className="bar-right">
          <Round glyph={look.sound ? "sound" : "mute"} label={look.sound ? "Sound is on" : "Sound is off"} act={() => change({ sound: !look.sound })} />
          <Round glyph={full ? "shrink" : "full"} label={full ? "Leave full screen (F11)" : "Full screen (F11)"} act={() => void goFull()} />
          <button className="to-lab" onClick={examine} title="Stop the processor and look at the instruction it was about to execute">CPU Lab</button>
          <Clock />
        </div>
      </nav>

      {toastList}
      {menu && <Menu at={menu} items={menu.items} close={() => setMenu(null)} />}
      {asking && (
        <div className="dialog-back"><section className="dialog" role="alertdialog" aria-label="Programs are still open">
          <h3>A program is still open</h3>
          <p>It may be asking whether to save. Go back to answer it, or end everything now and lose what is not saved.</p>
          <p className="row"><span className="grow" /><button autoFocus onClick={() => setAsking(null)}>Go back</button><button className="danger" onClick={asking.then}>{asking.what} anyway</button></p>
        </section></div>
      )}
    </main>
  );
}

function Clock() {
  const { time, date } = clockOf(useSlowly(500));
  return <time title="The clock of the V16 timer. It stands still while the processor does">{time}<small>{date}</small></time>;
}

/** What the processor is doing now, always in view. */
function Processor({ running, program, source, examine }: { running: boolean; program: string; source: (pc: number) => string; examine: () => void }) {
  const f = useSlowly(160), old = useRef<{ cycles: number; at: number; mhz: number }>({ cycles: 0, at: 0, mhz: 0 });
  if (!f) return null;
  const s = f.state, o = old.current, now = performance.now();
  if (now - o.at > 900) { o.mhz = o.at && s.cycles >= o.cycles ? (s.cycles - o.cycles) / (now - o.at) / 1000 : 0; o.cycles = s.cycles; o.at = now; }
  return (
    <section className="processor" aria-label="The processor now">
      <header><i className={running ? "dot" : "dot stop"} /><b>{running ? program || "Kernel" : "Stopped"}</b><span>{running ? `${o.mhz.toFixed(2)} MHz` : program}</span></header>
      <p><code>{hex(s.pc)}</code><code>{source(s.pc) || "…"}</code></p>
      <div className="regs">{s.r.map((v, i) => <span key={i}><small>R{i}</small><code>{hex(v)}</code></span>)}</div>
      <button onClick={examine}>Look inside</button>
    </section>
  );
}
