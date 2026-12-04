// What the desktop knows: the kernel's table of processes, the files on the disk, and how the user likes things.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, type Frame, type OsFiles, type OsState } from "../api";
import { frames } from "../computer/display";

// ---------------------------------------------------------------- the running computer

export interface Seen { kind: Frame["kind"]; system: OsState | null; program: string; status: string }
let seen: Seen = { kind: "", system: null, program: "", status: "ready" }, text = "";
/** The part of a frame that changes rarely, so that the desktop is drawn again only when it does. */
function see(): Seen {
  const f = frames.get();
  if (!f) return seen;
  const next = { kind: f.kind, system: f.system, program: f.program, status: f.state.status }, t = JSON.stringify(next);
  if (t !== text) { text = t; seen = next; }
  return seen;
}
export const useSeen = () => useSyncExternalStore(frames.subscribe, see);

export function useFiles(version: number | undefined): OsFiles {
  const [files, setFiles] = useState<OsFiles>({ version: -1, free: 0, files: [] });
  useEffect(() => {
    if (version === undefined) return;
    let stale = false;
    api.os.files().then((f) => { if (!stale) setFiles(f); }, () => {});
    return () => { stale = true; };
  }, [version]);
  return files;
}

// ---------------------------------------------------------------- requests of the front panel (docs/SYSTEM.md)

export const PANEL = { open: (file: number) => 0x1000 | file, focus: (process: number) => 0x2000 | process, close: (process: number) => 0x3000 | process, sleep: 0x4000 };
export const READY = 0x10;

// ---------------------------------------------------------------- how the user likes the desktop

export interface Look {
  theme: "dark" | "light"; accent: string; wallpaper: string; labels: boolean; widget: boolean; sound: boolean; volume: number;
  pinned: string[]; recent: string[];
  places: Record<string, [x: number, y: number, w: number, h: number]>;       // where a window was the last time
}
export const ACCENTS: Record<string, string> = { Blue: "#5b92ea", Violet: "#9583e4", Teal: "#4ba8a0", Amber: "#dda044", Clay: "#dc7459", Graphite: "#8d97a8" };
export const PINNED = ["/PROGRAMS/UTILITIES/FILES.APP", "/SYSTEM/BIN/TERMINAL.APP", "/PROGRAMS/EDITORS/NOTES.APP", "/PROGRAMS/EDITORS/PAINT.APP",
  "/PROGRAMS/UTILITIES/CALC.APP", "/PROGRAMS/EDITORS/SHEET.APP", "/PROGRAMS/EDITORS/MUSIC.APP", "/PROGRAMS/UTILITIES/CLOCK.APP"];
const FIRST: Look = { theme: "dark", accent: "Blue", wallpaper: "Folds", labels: true, widget: true, sound: true, volume: 80, pinned: PINNED, recent: [], places: {} };
const KEY = "v16-desktop";

export function useLook(): [Look, (change: Partial<Look>) => void] {
  const [look, setLook] = useState<Look>(() => {
    try { return { ...FIRST, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return FIRST; }
  });
  const change = (part: Partial<Look>) => setLook((old) => {
    const next = { ...old, ...part };
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  });
  return [look, change];
}

// ---------------------------------------------------------------- small helpers

/** Calls back with the latest frame a few times a second, for figures a person reads. */
export function useSlowly(ms: number): Frame | null {
  const [frame, setFrame] = useState(frames.get);
  useEffect(() => {
    const timer = setInterval(() => setFrame(frames.get()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return frame;
}

export interface Rates { mhz: number; ips: number; devices: number; hits: number; loads: number; history: number[] }
/** Speeds worked out from the counters of the engine, once a second. */
export function useRates(): Rates {
  const [rates, setRates] = useState<Rates>({ mhz: 0, ips: 0, devices: 0, hits: 0, loads: 0, history: [] });
  const last = useRef<{ f: Frame; at: number } | null>(null), used = useRef(0);
  useEffect(() => {
    const stop = frames.subscribe(() => { for (const u of Object.entries(frames.get()!.bus)) if (u[0] !== "RAM") used.current += u[1].reads + u[1].writes; });
    const timer = setInterval(() => {
      const f = frames.get(), at = performance.now(), l = last.current;
      if (!f) return;
      if (l && f.state.cycles >= l.f.state.cycles) {
        const s = (at - l.at) / 1000, a = f.state, b = l.f.state, cached = a.cache_hits + a.cache_misses - b.cache_hits - b.cache_misses;
        const ips = (a.instructions - b.instructions) / s;
        const here = used.current;
        setRates((r) => ({
          mhz: (a.cycles - b.cycles) / s / 1e6, ips, devices: here / s, hits: cached ? (a.cache_hits - b.cache_hits) / cached : 0,
          loads: (a.mem_reads + a.mem_writes - b.mem_reads - b.mem_writes) / s, history: [...r.history.slice(-59), ips],
        }));
      }
      used.current = 0;
      last.current = { f, at };
    }, 1000);
    return () => { stop(); clearInterval(timer); };
  }, []);
  return rates;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The clock of the V16 timer, not that of the laptop. */
export function clockOf(f: Frame | null): { time: string; date: string; seconds: number } {
  if (!f) return { time: "", date: "", seconds: 0 };
  const all = f.devices.midnight + Math.floor(f.state.cycles / 2_400_000), s = all % 86400;
  const d = new Date(Date.UTC(2000, 0, 1 + f.devices.day + Math.floor(all / 86400)));
  return { time: `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`, seconds: s,
    date: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
}
