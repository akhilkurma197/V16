import { useEffect, useRef, useState } from "react";
import { bits, hex, UNITS, type BusUse, type DeviceState, type Frame, type Unit } from "../api";
import { frames } from "./display";

interface Info { range: string; about: string; facts: (f: Frame) => string }

const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;
const asked = (d: DeviceState) => (d.enable ? ["keyboard", "timer", "sound"].filter((_, i) => d.enable >> i & 1).join(", ") : "nobody");

const INFO: Record<Unit, Info> = {
  PICTURE: { range: "F000–F7FF", about: "One word for each of the 32 × 32 pixels. A STORE here changes a pixel.", facts: (f) => `${plural([...f.picture].filter((c) => c !== "0").length, "pixel")} lit` },
  TEXT: { range: "FC00–FFFF", about: "One word for each character: its code and two colours.", facts: (f) => `${plural(f.text.match(/..../g)!.filter((w) => parseInt(w.slice(2), 16) > 32).length, "character")} on the screen` },
  KEYBOARD: { range: "F800–F80F", about: "Remembers key presses until a program reads them, one LOAD each.", facts: (f) => `${plural(f.devices.key_count, "key")} waiting` },
  VIDEO: { range: "F810–F81F", about: "Chooses picture or text, and places the cursor.", facts: (f) => `Mode ${f.devices.mode}: ${["picture", "text", "picture with text beside it", "graphics controller"][f.devices.mode] ?? "unknown"}` },
  TIMER: { range: "F820–F82F", about: "Counts milliseconds, and can ring at regular intervals.", facts: (f) => (f.devices.period ? `Rings every ${f.devices.period} ms` : "No alarm set") },
  SOUND: { range: "F830–F83F", about: "Two STOREs play a note: its pitch, then its length.", facts: (f) => (f.playing ? `Playing ${f.devices.tone} Hz for ${f.playing} ms more` : "Silent") },
  DISK: { range: "F840–F84F", about: "2,048 blocks of 256 words. The program moves every word itself.", facts: (f) => `At block ${f.devices.disk >> 8}, word ${f.devices.disk & 255}` },
  RANDOM: { range: "F850–F85F", about: "A shift register with feedback gives a new number at each LOAD.", facts: (f) => `Next state follows ${hex(f.devices.random)}` },
  IRQ: { range: "F860–F86F", about: "Decides which devices may interrupt the processor.", facts: (f) => `May interrupt: ${asked(f.devices)}${f.devices.busy ? ". One is being handled" : ""}` },
  SYSTEM: { range: "F870–F87F", about: "Identifies the computer, and marks the memory that holds a loaded program.", facts: (f) => (f.devices.code_end > f.devices.code_base ? `Program in ${hex(f.devices.code_base)}–${hex(f.devices.code_end - 1)}` : "No program loaded") },
  MOUSE: { range: "F880–F88F", about: "Where the mouse is, which buttons are down, and presses and releases in the order they happened.", facts: (f) => `At ${f.devices.mouse_x}, ${f.devices.mouse_y}. ${plural(f.devices.event_count, "event")} waiting` },
  GRAPHICS: { range: "F890–F89F", about: "Its own memory holds 8 pictures of 256 × 512 dots. Chooses one, and which rows are shown and drawn on.", facts: (f) => `Surface ${f.devices.surface}, shown from row ${f.devices.show_row}, drawn from row ${f.devices.draw_row}` },
  BLITTER: { range: "F8A0–F8AF", about: "Fills and copies rectangles of dots. The STORE that starts it takes longer for a bigger one.", facts: (f) => `Rectangle ${f.devices.w} × ${f.devices.h} at ${f.devices.x}, ${f.devices.y}` },
  PANEL: { range: "F8B0–F8BF", about: "The buttons outside the display: open, show and close programs. It interrupts the processor with vector 14.", facts: (f) => `Self-test code ${hex(f.devices.post, 2)}. ${f.devices.active ? `Process ${f.devices.active - 1} has the display` : "No program has the display"}` },
  LINE: { range: "F8C0–F8CF", about: "A serial line to a second V16 computer, 3,840 bytes a second, one LOAD or STORE for each.", facts: (f) => `${["No other computer", "The other computer is full", "", "Connected"][f.devices.line_cable]}. ${plural(f.devices.line_count, "byte")} waiting, ${f.devices.line_sent.toLocaleString()} sent` },
  SCENE: { range: "F8D0–F8DF", about: "4,096 words that describe a 3D scene for the laptop to draw. The program writes them; the laptop only reads.", facts: (f) => (f.devices.scene_kind ? `Scene of kind ${f.devices.scene_kind}, shown ${f.devices.scene_shown.toLocaleString()} times` : "No scene") },
};

interface Use { last: BusUse | null; rate: number; lit: boolean }
type Uses = Record<Unit, Use>;
const HALF_SECOND = 1_200_000;

/** Adds up what the bus did. The engine counts every access; this only divides by time. */
function useUses(): Uses {
  const blank = () => Object.fromEntries(UNITS.map((u) => [u, { last: null, rate: 0, lit: false }])) as Uses;
  const [uses, setUses] = useState(blank);
  const sum = useRef({ since: -1, count: {} as Record<string, number>, lit: new Set<Unit>(), next: blank() });
  useEffect(() => {
    const stop = frames.subscribe(() => {
      const f = frames.get()!, s = sum.current, now = f.state.cycles;
      if (s.since < 0 || now < s.since) { s.since = now; s.count = {}; if (now < 100) s.next = blank(); }
      for (const unit of UNITS) {
        const use = f.bus[unit], n = use.reads + use.writes;
        if (!n) continue;
        s.count[unit] = (s.count[unit] ?? 0) + n;
        s.lit.add(unit);
        s.next[unit] = { ...s.next[unit], last: use };
      }
      if (now - s.since >= HALF_SECOND) {
        for (const unit of UNITS) s.next[unit] = { ...s.next[unit], rate: Math.round((s.count[unit] ?? 0) / ((now - s.since) / 2_400_000)) };
        s.since = now;
        s.count = {};
      }
    });
    const timer = setInterval(() => {
      const s = sum.current;
      setUses(Object.fromEntries(UNITS.map((u) => [u, { ...s.next[u], lit: s.lit.has(u) }])) as Uses);
      s.lit.clear();
    }, 200);
    return () => { stop(); clearInterval(timer); };
  }, []);
  return uses;
}

/** Which address bits choose what, as the address decoder on the board sees them. */
export function Address({ unit, address }: { unit: string; address: number }) {
  const all = bits(address), block = unit !== "PICTURE" && unit !== "TEXT";
  const groups: [string, number, number][] = block
    ? [["device", 0, 4], ["registers", 4, 8], [unit.toLowerCase(), 8, 12], ["which one", 12, 15], ["", 15, 16]]
    : unit === "PICTURE" ? [["device", 0, 4], ["picture", 4, 5], ["row", 5, 10], ["column", 10, 15], ["", 15, 16]]
      : [["device", 0, 4], ["text", 4, 6], ["row", 6, 10], ["column", 10, 15], ["", 15, 16]];
  return (
    <div className="decode" aria-label={`Address ${hex(address)} in binary`}>
      {groups.map(([name, from, to], i) => (
        <span key={i} style={{ flexGrow: to - from }} className={i < (block ? 3 : 2) ? "chooses" : ""}>
          <b>{all.slice(from, to).map((bit, k) => <i key={k} className={bit ? "on" : ""}>{bit}</i>)}</b>
          <small>{name}</small>
        </span>
      ))}
    </div>
  );
}

interface Props {
  on: boolean;
  source: (pc: number) => string;              // the line of assembly at an address
  stopAt: (unit: Unit) => void;
}

export function Devices({ on, source, stopAt }: Props) {
  const uses = useUses();
  const [unit, setUnit] = useState<Unit>("KEYBOARD");
  const frame = frames.get();
  const { last } = uses[unit], info = INFO[unit];
  return (
    <section className="panel devices">
      <header><h2>Devices</h2><span>used like memory, with LOAD and STORE</span></header>
      <ul className="units">
        {UNITS.map((u) => (
          <li key={u}>
            <button aria-pressed={u === unit} onClick={() => setUnit(u)}>
              <i className={uses[u].lit ? "lamp on" : "lamp"} />
              <b>{u}</b><code>{INFO[u].range}</code>
              <span>{uses[u].rate ? `${uses[u].rate.toLocaleString()}/s` : "–"}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="scroll unit">
        <h3>{unit}</h3>
        <p>{info.about}</p>
        {on && frame && <p className="fact">{info.facts(frame)}</p>}
        {last ? (
          <>
            <h4>Latest access</h4>
            <p className="access">
              <span className={last.wrote ? "wrote" : "read"}>{last.wrote ? "STORE" : "LOAD"}</span>
              <code className="data">{hex(last.value)}</code>{last.wrote ? "to" : "from"}<code className="address">{hex(last.address)}</code>
            </p>
            <Address unit={unit} address={last.address} />
            <p className="by">by <code>{source(last.pc) || "the instruction"}</code> at <code>{hex(last.pc)}</code></p>
          </>
        ) : <p className="hint">No program has used it yet.</p>}
        <button disabled={!on} onClick={() => stopAt(unit)} title="Runs until an instruction uses this device, then opens CPU Lab on that clock cycle">
          Stop at the next use
        </button>
      </div>
    </section>
  );
}
