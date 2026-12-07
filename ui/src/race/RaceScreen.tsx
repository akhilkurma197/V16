// A program that uses the SCENE device is shown here instead of its 256 by 192 dots. This file joins the parts: published
// states in, pictures and sound out, and keys and clicks back to the V16. It is loaded when such a program is opened.
import { useCallback, useEffect, useRef, useState } from "react";
import { frames } from "../computer/display";
import { AppScreen } from "../desktop/AppScreen";
import type { MachineControls } from "../useMachine";
import { Hud, drawDials, type Reach } from "./hud";
import { Pad } from "./pad";
import "./race.css";
import { History, SCREEN, missedPictures, type State, type Table } from "./scene";
import { RaceSound } from "./sound";
import { RaceView, type Quality } from "./view";

type Wish = Quality | "auto" | "sharpest";

const WISHES: Wish[] = ["auto", "sharpest", "high", "medium", "low"], NAMES: Record<Wish, string> = { auto: "Automatic", sharpest: "High, sharpest edges", high: "High", medium: "Medium", low: "Low" };
// High smooths edges with two samples a pixel: on a laptop whose graphics share the processor's power, four missed
// 2.5 to 6.4 refreshes a second. "High, sharpest edges" keeps four for a faster graphics card.
const choose = (v: RaceView, w: Exclude<Wish, "auto">) => w === "sharpest" ? v.set("high", true, 4) : v.set(w);
const stored = (): Wish => { const v = localStorage.getItem("v16-race-quality") as Wish; return WISHES.includes(v) ? v : "auto"; };
// Where the automatic setting got to on this laptop, so the next race does not start with seconds of missed pictures.
const AUTO = "v16-race-auto", LEVELS = ["high", "medium", "medium coarse", "low"];
const remembered = () => { const v = localStorage.getItem(AUTO) ?? "high"; return LEVELS.includes(v) ? v : "high"; };

interface Props { surface: number; shown: boolean; active: boolean; machine: MachineControls; sound: number; immersed: boolean; immerse: () => void }

export default function RaceScreen({ surface, shown, active, machine, sound, immersed, immerse }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null), host = useRef<HTMLDivElement>(null), view = useRef<RaceView | null>(null), past = useRef(new History());
  const [now, setNow] = useState<{ s: State; t: Table } | null>(null), [plain, setPlain] = useState(false), [broken, setBroken] = useState(""), [wish, setWish] = useState<Wish>(stored), [rates, setRates] = useState(false);
  const pair = useRef<[HTMLCanvasElement | null, HTMLCanvasElement | null]>([null, null]), line = useRef<HTMLParagraphElement>(null);
  const level = useRef(sound); level.current = sound;
  const live = useRef({ active, shown, rates, wish }); live.current = { active, shown, rates, wish };

  const reach = useRef<Reach>(null!);
  reach.current = {
    click: (x, y) => { if (!active) return; machine.mouse("move", x, y, 0); machine.mouse("press", x, y, 1); machine.mouse("release", x, y, 1); },
    key: (code) => { if (!active) return; machine.key(true, code); machine.key(false, code); },
  };
  const dials = useCallback((dial: HTMLCanvasElement | null, map: HTMLCanvasElement | null) => { pair.current = [dial, map]; }, []);

  // The renderer lives as long as the window.
  useEffect(() => {
    if (plain) return;
    let v: RaceView;
    try { v = view.current = new RaceView(canvas.current!); (window as unknown as { __v16view?: RaceView }).__v16view = v; } catch (e) { setBroken(String(e instanceof Error ? e.message : e)); setPlain(true); return; }
    if (live.current.wish === "auto") { const [q, coarse] = remembered().split(" "); v.set(q as Quality, !coarse); } else choose(v, live.current.wish);
    const box = host.current!, measure = () => { if (box.clientWidth) v.resize(box.clientWidth, box.clientHeight); }, watch = new ResizeObserver(() => { measure(); still(); });
    const still = () => { const s = past.current.newest, t = past.current.table; if (s && t && !live.current.shown) v.frame(s, t, 0, true); };
    watch.observe(box); measure();
    return () => { watch.disconnect(); v.dispose(); view.current = null; };
  }, [plain]);
  useEffect(() => { if (view.current && wish !== "auto") choose(view.current, wish); localStorage.setItem("v16-race-quality", wish); }, [wish]);

  // States arrive, pictures leave.
  useEffect(() => {
    if (!shown || plain) return;
    const h = past.current, pad = new Pad(machine), take = () => { const f = frames.get(); if (f?.scene && f.devices.surface === surface) h.take(f); };
    take();
    const stop = frames.subscribe(take);
    let on = true, before = performance.now(), count = 0, slow = 0, since = before, first = 0, drawn = 0, held = h.timing.held, gaps: number[] = [];
    (window as unknown as { __v16race?: History }).__v16race = h;                 // read by the browser tests
    let instrument: RaceSound | null = null, heard: State | null = null;
    const tick = (t: number) => {
      if (!on) return;
      requestAnimationFrame(tick);
      const dt = Math.min(0.1, Math.max(0, (t - before) / 1000)); gaps.push(t - before); before = t;
      const s = h.sample(t), table = h.table, v = view.current;
      if (!s || !table || !v) return;
      try { v.frame(s, table, dt); } catch (e) { on = false; setBroken(String(e instanceof Error ? e.message : e)); setPlain(true); return; }
      const [dial, map] = pair.current;
      if (dial || map) drawDials(dial ?? document.createElement("canvas"), map ?? document.createElement("canvas"), s, table);
      if (++count % 3 === 0 || h.newest!.screen !== heard?.screen) setNow({ s, t: table });
      if (live.current.active) pad.read(h.newest!); else pad.rest();
      // sound
      if (level.current > 0 && live.current.active) {
        instrument ??= new RaceSound();
        if (h.newest !== heard) instrument.play(h.newest!, level.current, s.screen === SCREEN.race && table.points[s.cars[0].at]?.zone === 1);
        else instrument.rest();
      } else if (instrument) { instrument.close(); instrument = null; }
      heard = h.newest;
      // rates, and less work when pictures take too long
      drawn++;
      const shows = frames.get()?.scene?.shown ?? 0;
      if (!first) first = shows;
      if (t - since > 1000) {
        const pictures = drawn * 1000 / (t - since), steps = (shows - first) * 1000 / (t - since), missed = missedPictures(gaps);
        if (line.current) line.current.textContent = `Laptop: ${pictures.toFixed(0)} pictures a second, ${missed} missed, ${v.level}, ${v.width} dots wide, ${v.calls.render.triangles.toLocaleString("en")} triangles. V16: ${steps.toFixed(1)} states a second. Held: ${h.timing.held - held}.`;
        held = h.timing.held; gaps = [];
        // Too few pictures, or a screen refresh missed again and again: each missed one shows the car standing for
        // a moment and then jumping. Three such seconds in a row and the picture is made cheaper.
        slow = (pictures < 42 || missed >= 3) && document.hasFocus() && !document.hidden ? slow + 1 : 0;
        if (slow >= 3 && live.current.wish === "auto" && v.cheaper()) { localStorage.setItem(AUTO, v.level); slow = -2; }
        since = t; drawn = 0; first = shows;
      }
    };
    requestAnimationFrame(tick);
    return () => { on = false; stop(); pad.rest(); instrument?.close(); };
  }, [shown, plain, surface, machine.key, machine.mouse]);

  if (plain) return (
    <div className="race">
      <AppScreen surface={surface} shown={shown} active={active} machine={machine} />
      <p className="race-tools"><button onClick={() => { setBroken(""); setPlain(false); }}>{broken ? "Try the 3D picture again" : "3D picture"}</button></p>
      {broken && <p className="race-broken">This browser could not draw the 3D picture. The V16 goes on with its own. ({broken})</p>}
    </div>
  );
  const s = now?.s, stick = s?.stick && s.screen === SCREEN.race;
  return (
    <div className="race" ref={host}
         onPointerMove={(e) => { if (!active || !shown || !stick) return; const b = e.currentTarget.getBoundingClientRect(); machine.mouse("move", Math.max(0, Math.min(255, Math.round((e.clientX - b.left) / b.width * 255))), 96, 0); }}>
      <canvas ref={canvas} className="race-view" role="img" aria-label="The race" />
      {now && <Hud s={now.s} t={now.t} reach={{ click: (x, y) => reach.current.click(x, y), key: (c) => reach.current.key(c) }} dials={dials} />}
      {s && (s.screen === SCREEN.menu || s.paused) && <p className="race-tools">
        <label>Graphics <select value={wish} onChange={(e) => { setWish(e.target.value as Wish); e.target.blur(); }}>{WISHES.map((w) => <option key={w} value={w}>{NAMES[w]}</option>)}</select></label>
        <button aria-pressed={rates} onClick={() => setRates(!rates)}>Rates</button>
        <button title="The 256 by 192 dots the V16 draws itself" onClick={() => setPlain(true)}>V16's own picture</button>
        <button onClick={immerse}>{immersed ? "Leave full size" : "Full size"}</button>
      </p>}
      {rates && <p className="race-rates" ref={line}>Measuring…</p>}
    </div>
  );
}
