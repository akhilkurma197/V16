// What lies over the picture: instruments, times, menus. Every number is a word of the published state. A click on a menu
// goes to the V16 as a click on the same line of its own menu, and the V16 decides what it does.
import { useEffect, useRef } from "react";
import { COLOURS } from "./cars";
import { FLAG, MODE, SAY, SCREEN, clock, seconds, type State, type Table } from "./scene";

const MODES = ["Circuit race", "Time trial", "Checkpoint rush"], LEVELS = ["Easy", "Normal", "Hard"], TRACKS = ["Harbour Ring", "Neon City", "Alpine Pass"];
const ABOUT = ["Five rivals, and you start last", "Alone against your best lap", "Reach each checkpoint before the time runs out"];
const keyName = (k: number) => ({ 32: "Space", 14: "Shift", 10: "Enter", 9: "Tab", 1: "Up", 2: "Down", 3: "Left", 4: "Right" })[k] ?? String.fromCharCode(k).toUpperCase();
export interface Reach { click(x: number, y: number): void; key(code: number): void }

// ---------------------------------------------------------------- instruments

/** Draws the two dials that move all the time: revolutions with the speed, and the map. */
export function drawDials(dial: HTMLCanvasElement, map: HTMLCanvasElement, s: State, t: Table) {
  const me = s.cars[0], red = t.specs[me.type][12], top = Math.ceil((red + 400) / 1000) * 1000, k = devicePixelRatio;
  const fit = (c: HTMLCanvasElement) => { const w = Math.round(c.clientWidth * k), h = Math.round(c.clientHeight * k); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d")!; g.clearRect(0, 0, w, h); return { g, w, h }; };
  {
    const { g, w } = fit(dial); if (!w) return;
    const c = w / 2, R = w * 0.46, from = Math.PI * 0.75, span = Math.PI * 1.5, a = (rpm: number) => from + (rpm / top) * span, font = (size: number, weight = 600) => { g.font = `${weight} ${size * w}px "Segoe UI", system-ui, sans-serif`; };
    g.fillStyle = "rgba(8,10,13,.62)"; g.beginPath(); g.arc(c, c, R * 1.07, 0, 7); g.fill();
    g.lineWidth = w * 0.03; g.strokeStyle = "rgba(255,255,255,.1)"; g.beginPath(); g.arc(c, c, R * 0.95, from, from + span); g.stroke();
    g.strokeStyle = "#d8392c"; g.beginPath(); g.arc(c, c, R * 0.95, a(red - 500), from + span); g.stroke();
    g.strokeStyle = me.rpm > red - 700 ? "#ff5a48" : "#f2f4f6"; g.beginPath(); g.arc(c, c, R * 0.95, from, a(Math.min(top, me.rpm))); g.stroke();
    g.textAlign = "center"; g.textBaseline = "middle";
    for (let r = 0; r <= top; r += 500) { const q = a(r), big = r % 1000 === 0; g.strokeStyle = r >= red - 500 ? "#ff7a6b" : "#c9d0d8"; g.lineWidth = w * (big ? 0.008 : 0.004); g.beginPath(); g.moveTo(c + Math.cos(q) * R * 0.86, c + Math.sin(q) * R * 0.86); g.lineTo(c + Math.cos(q) * R * (big ? 0.78 : 0.82), c + Math.sin(q) * R * (big ? 0.78 : 0.82)); g.stroke(); if (big) { font(0.052, 500); g.fillStyle = "#c9d0d8"; g.fillText(String(r / 1000), c + Math.cos(q) * R * 0.68, c + Math.sin(q) * R * 0.68); } }
    font(0.19, 650); g.fillStyle = "#fff"; g.fillText(String(Math.round(Math.abs(me.u) * 3.6)), c, c - w * 0.02);
    font(0.05, 500); g.fillStyle = "#aab2bc"; g.fillText("km/h", c, c + w * 0.095);
    font(0.135, 700); g.fillStyle = me.rpm > red - 700 ? "#ff5a48" : "#f5c542"; g.fillText(me.u < -0.4 ? "R" : String(me.gear + 1), c, c + w * 0.25);
    const bar = (x: number, v: number, colour: string) => { g.fillStyle = "rgba(255,255,255,.14)"; g.fillRect(x, c + w * 0.19, w * 0.022, w * 0.15); g.fillStyle = colour; g.fillRect(x, c + w * (0.34 - 0.15 * v), w * 0.022, w * 0.15 * v); };
    bar(c - w * 0.16, me.brake, "#ff5a48"); bar(c + w * 0.138, me.gas, "#5fc487");
  }
  const { g, w, h } = fit(map); if (!w) return;
  const xs = t.points.map((p) => p.x), ys = t.points.map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), z = Math.min(w / (x1 - x0), h / (y1 - y0)) * 0.88, X = (x: number) => w / 2 + (x - (x0 + x1) / 2) * z, Y = (y: number) => h / 2 - (y - (y0 + y1) / 2) * z;
  for (const [colour, width] of [["rgba(6,8,11,.75)", 7], ["rgba(238,241,244,.92)", 3]] as [string, number][]) { g.strokeStyle = colour; g.lineWidth = width * k; g.lineJoin = "round"; g.beginPath(); t.points.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y)))); g.closePath(); g.stroke(); }
  const tick = (i: number, colour: string) => { const p = t.points[i], a = p.turn + Math.PI / 2; g.strokeStyle = colour; g.lineWidth = 2.5 * k; g.beginPath(); g.moveTo(X(p.x) + Math.cos(a) * 6 * k, Y(p.y) - Math.sin(a) * 6 * k); g.lineTo(X(p.x) - Math.cos(a) * 6 * k, Y(p.y) + Math.sin(a) * 6 * k); g.stroke(); };
  tick(0, "#fff"); for (const c of t.checks) tick(c, "#f5c542");
  if (s.screen !== SCREEN.race && s.screen !== SCREEN.result) return;
  if (s.ghost) { g.fillStyle = "#a8d8ff"; g.beginPath(); g.arc(X(s.ghost.x), Y(s.ghost.y), 3.5 * k, 0, 7); g.fill(); }
  for (let i = s.cars.length - 1; i >= 0; i--) { const c = s.cars[i]; g.fillStyle = COLOURS[i]; g.strokeStyle = i ? "#0b0d10" : "#fff"; g.lineWidth = (i ? 1 : 2) * k; g.beginPath(); g.arc(X(c.x), Y(c.y), (i ? 4 : 5.5) * k, 0, 7); g.fill(); g.stroke(); }
}

const MESSAGE: Record<number, (s: State) => [string, string?]> = {
  [SAY.go]: () => ["GO"], [SAY.lap]: (s) => [`Lap ${s.cars[0].lap}`, s.last.steps ? clock(seconds(s.last)) : undefined], [SAY.last]: () => ["Last lap"], [SAY.check]: (s) => ["Checkpoint", `${Math.ceil(s.left / 30)} s left`],
  [SAY.best]: (s) => ["Best lap on this track", clock(seconds(s.record))], [SAY.done]: (s) => [s.mode === MODE.circuit ? `Finished: place ${s.cars[0].place}` : "Finished"], [SAY.late]: () => ["Out of time"], [SAY.reset]: () => ["Back on the road"],
  [SAY.sector]: (s) => (s.split ? [`${s.split > 0 ? "+" : "−"}${(Math.abs(s.split) / 30).toFixed(2)}`, s.split > 0 ? "slower than your best sector" : "faster than your best sector"] : ["Sector"]),
};

function Race({ s, t, reach }: { s: State; t: Table; reach: Reach }) {
  const me = s.cars[0], since = s.steps - s.said, long = [SAY.best, SAY.done, SAY.late].includes(s.say) ? 110 : 55, text = s.say > 0 && since < long ? MESSAGE[s.say]?.(s) : undefined, lap = Math.min(Math.max(1, me.lap), s.mode === MODE.trial ? 999 : s.laps);
  const wrong = me.flags & FLAG.wrong && s.going && !s.over, split = s.say === SAY.sector;
  return <>
    <div className="race-left">
      {s.mode === MODE.circuit && <p className="race-place"><b>{me.place}</b><span>of {s.cars.length}</span></p>}
      <p className="race-lap">{s.mode === MODE.trial ? <>Lap <b>{lap}</b></> : <>Lap <b>{lap}</b> of {s.laps}</>}</p>
      {s.mode === MODE.circuit && <ol className="race-order">{s.order.slice(0, s.cars.length).map((i, k) => <li key={i} className={i ? "" : "me"}><span>{k + 1}</span><i style={{ background: COLOURS[i] }} />{i ? t.cars[s.cars[i].type] : "You"}</li>)}</ol>}
    </div>
    <dl className="race-times">
      <dt>Time</dt><dd className="big">{clock(Math.max(0, me.lap && s.going ? (s.steps - s.since.steps) / 30 : 0)).slice(0, -1)}</dd>
      {s.last.steps > 0 && <><dt>Last</dt><dd>{clock(seconds(s.last))}</dd></>}
      {s.best.steps > 0 && <><dt>Best</dt><dd>{clock(seconds(s.best))}</dd></>}
      {s.record.steps > 0 && <><dt>Record</dt><dd>{clock(seconds(s.record))}</dd></>}
    </dl>
    <div className="race-middle">
      {s.mode === MODE.rush && s.going && <p className={`race-left-time ${s.left < 300 ? "few" : ""}`}>{(s.left / 30).toFixed(1)}</p>}
      {!s.going && s.count > 0 && s.count < 92 && <p className="race-count" key={Math.ceil(s.count / 30)}>{Math.ceil(s.count / 30)}</p>}
      {text && <p className={`race-say ${s.say === SAY.go ? "go" : split && s.split ? (s.split > 0 ? "slow" : "fast") : ""}`} key={s.said}>{text[0]}{text[1] && <small>{text[1]}</small>}</p>}
      {wrong ? <p className="race-wrong">Wrong way</p> : null}
    </div>
    {me.hurt > 0.06 && <p className="race-hurt">Damage <i><b style={{ width: `${me.hurt * 100}%`, background: me.hurt > 0.5 ? "#ff5a48" : "#f5c542" }} /></i></p>}
    {s.paused && <div className="race-veil"><section className="race-card narrow"><h2>Paused</h2>
      <button className="strong" onClick={() => reach.key(112)}>Go on<kbd>P</kbd></button><button onClick={() => reach.key(10)}>Start again<kbd>Enter</kbd></button><button onClick={() => reach.key(27)}>Menu<kbd>Esc</kbd></button></section></div>}
  </>;
}

// ---------------------------------------------------------------- menus

/** The lines of the V16's menu start at y = 34 and are 14 dots high, those of its key page at 22 and 11 dots. Left of 112 means back, right of it forward. */
function Choice({ s, row, name, value, reach }: { s: State; row: number; name: string; value: string; reach: Reach }) {
  const y = 34 + 14 * row + 3;
  return <li className={s.row === row ? "at" : ""}><span>{name}</span><button aria-label={`${name}: previous`} onClick={() => reach.click(60, y)}>‹</button><b onClick={() => reach.click(180, y)}>{value}</b><button aria-label={`${name}: next`} onClick={() => reach.click(180, y)}>›</button></li>;
}
const BARS: [string, (w: Uint16Array) => number][] = [["Acceleration", (w) => (w[23] - 600) / 320], ["Top speed", (w) => (w[27] - 250) / 110 * 0.6 + (130 - w[2]) / 130], ["Grip", (w) => (w[0] - 860) / 95], ["Downforce", (w) => w[1] / 290], ["Brakes", (w) => (w[8] - 900) / 180], ["In the rain", (w) => (w[13] - 160) / 60]];

function Menu({ s, t, reach }: { s: State; t: Table; reach: Reach }) {
  const w = t.specs[s.model];
  return <>
    <section className="race-card race-menu">
      <h1>V16 Racing</h1>
      <p className="quiet">{ABOUT[s.mode]}</p>
      <button className={`strong race-start ${s.row === 0 ? "at" : ""}`} onClick={() => reach.click(60, 37)}>Start<kbd>Enter</kbd></button>
      <ul>
        <Choice s={s} row={1} name="Mode" value={MODES[s.mode]} reach={reach} /><Choice s={s} row={2} name="Track" value={TRACKS[s.track]} reach={reach} /><Choice s={s} row={3} name="Car" value={t.cars[s.model]} reach={reach} />
        <Choice s={s} row={4} name="Laps" value={s.mode === MODE.trial ? "Any number" : String(s.laps)} reach={reach} /><Choice s={s} row={5} name="Rivals" value={LEVELS[s.level]} reach={reach} />
        <Choice s={s} row={6} name="Weather" value={s.weather ? "Rain" : "Dry"} reach={reach} /><Choice s={s} row={7} name="Light" value={["Day", "Evening", "Night"][s.hour]} reach={reach} />
      </ul>
      <button className={s.row === 8 ? "at" : ""} onClick={() => reach.click(60, 34 + 14 * 8 + 3)}>Controls</button>
    </section>
    <aside className="race-about">
      <div><h3>{t.cars[s.model]}</h3>{BARS.map(([name, f]) => <p key={name}><span>{name}</span><i><b style={{ width: `${Math.max(6, Math.min(100, f(w) * 100))}%` }} /></i></p>)}<small>From the table the V16 calculates with</small></div>
      <div><h3>{t.title}</h3><p><span>Length</span><em>{(t.length / 1000).toFixed(2)} km</em></p><p><span>Best lap</span><em>{s.record.steps ? `${clock(seconds(s.record))}, ${t.cars[s.record.car & 3]}` : "None yet"}</em></p><p><span>Points</span><em>{s.points}</em></p></div>
    </aside>
  </>;
}

const KEYS = ["Accelerate", "Brake, reverse", "Left", "Right", "Handbrake", "Gear up", "Gear down", "Camera", "Back to the road", "Look back"];
function Keys({ s, reach }: { s: State; reach: Reach }) {
  const at = (row: number) => () => reach.click(60, 22 + 11 * row + 3), set = (row: number, name: string, value: string) => <li key={row} className={s.row === row ? "at" : ""}><button onClick={at(row)}><span>{name}</span><b>{value}</b></button></li>;
  return <section className="race-card race-keys">
    <h2>Controls</h2>
    <ul className="two">{KEYS.map((name, i) => set(i, name, s.waiting === i + 1 ? "Press a key" : keyName(s.keys[i])))}</ul>
    <ul>{set(10, "Assists: brakes and gas leave some grip", s.assists ? "On" : "Off")}{set(11, "Gears", s.manual ? "By hand" : "Automatic")}{set(12, "Steering", s.stick ? "Mouse or stick" : "Keys")}{set(13, "Show the fastest line", s.line ? "On" : "Off")}</ul>
    <p className="quiet">Arrows always drive too. P pauses, Esc leaves. A game controller works when it is connected: triggers for gas and brake, A handbrake, bumpers for gears.</p>
    <button className="strong" onClick={at(14)}>Back</button>
  </section>;
}

function Result({ s, t, reach }: { s: State; t: Table; reach: Reach }) {
  const me = s.cars[0], late = s.mode === MODE.rush && !me.fin;
  return <section className="race-card race-result">
    <h2>{late ? "Out of time" : s.mode === MODE.circuit ? ["You won", "Second place", "Third place", "Fourth place", "Fifth place", "Last place"][me.place - 1] : "Finished"}</h2>
    <table><thead><tr><th /><th>Car</th><th>Time</th><th>Best lap</th></tr></thead><tbody>
      {s.order.slice(0, s.cars.length).filter((i) => s.mode !== MODE.rush || !i).map((i, k) => { const c = s.cars[i]; return <tr key={i} className={i ? "" : "me"}><td>{k + 1}</td><td><i style={{ background: COLOURS[i] }} />{t.cars[c.type]}{i ? "" : " (you)"}</td><td>{c.fin ? clock(seconds({ steps: c.fin, part: c.part })) : "On the way"}</td><td>{i ? "" : s.best.steps ? clock(seconds(s.best)) : "–"}</td></tr>; })}
    </tbody></table>
    <p>{s.award ? <>+{s.award} points, {s.points} in all</> : <>{s.points} points in all</>}{s.record.steps > 0 && <>. Record of this track: {clock(seconds(s.record))}</>}</p>
    <p className="row"><button className="strong" onClick={() => reach.key(10)}>Race again<kbd>Enter</kbd></button><button onClick={() => reach.key(27)}>Menu<kbd>Esc</kbd></button></p>
  </section>;
}

export function Hud({ s, t, reach, dials }: { s: State; t: Table; reach: Reach; dials: (dial: HTMLCanvasElement | null, map: HTMLCanvasElement | null) => void }) {
  const dial = useRef<HTMLCanvasElement>(null), map = useRef<HTMLCanvasElement>(null);
  const race = s.screen === SCREEN.race, inside = race && s.camera === 3 && !s.back, showMap = race || s.screen === SCREEN.menu;
  useEffect(() => { dials(race && !inside ? dial.current : null, showMap ? map.current : null); });
  return <div className={`race-hud ${race ? "driving" : ""}`}>
    {race && <Race s={s} t={t} reach={reach} />}
    {s.screen === SCREEN.menu && <Menu s={s} t={t} reach={reach} />}
    {s.screen === SCREEN.keys && <Keys s={s} reach={reach} />}
    {s.screen === SCREEN.result && <Result s={s} t={t} reach={reach} />}
    {s.screen === SCREEN.working && <section className="race-card narrow race-working"><h2>The V16 is looking for the fastest line</h2><p className="race-bar"><b style={{ width: `${s.ready}%` }} /></p><p className="quiet">It moves {t.points.length} points of the road until the bends are as wide as possible. The rivals drive along the result.</p></section>}
    {showMap && <canvas className="race-map" ref={map} aria-label="Map of the track" />}
    {race && !inside && <canvas className="race-dial" ref={dial} aria-label="Revolutions, speed and gear" />}
  </div>;
}
