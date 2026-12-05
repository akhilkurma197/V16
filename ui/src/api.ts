// Types and calls for the local server (v16/server.py).
import type { Circuit, Fault, GateType, HardwareStep, Settling, Structure } from "./hardware";

export type EventKind =
  | "fetch" | "decode" | "reg_read" | "immediate" | "alu" | "flags" | "mem_read"
  | "mem_write" | "reg_write" | "pc" | "sp" | "trap" | "branch" | "halt";

/** Field meanings per kind are documented in engine/cpu.hpp. */
export interface CpuEvent { phase: number; kind: EventKind; a: number; b: number; c: number; d: number }

export interface Trace {
  pc: number; word: number; ext: number; words: number; cycles: number;
  text: string; stage: number[]; events: CpuEvent[];
}

export interface PipelineStats {
  cycles: number; data_stalls: number; control_stalls: number; memory_stalls: number; execute_stalls: number;
}

export interface CpuState {
  r: number[]; pc: number; sp: number; flags: number; ir: number; ext: number;
  status: "ready" | "halted" | "fault"; fault: number; fault_address: number; fault_name: string;
  instructions: number; cycles: number; mem_reads: number; mem_writes: number;
  cache_hits: number; cache_misses: number; cache_write_backs: number; history: number;
  forwarded: PipelineStats; stalled: PipelineStats;
}

export interface Check { name: string; expected: number; actual: number; ok: boolean }
export interface CacheLine { address: number; valid: boolean; dirty: boolean }

export const UNITS = ["PICTURE", "TEXT", "KEYBOARD", "VIDEO", "TIMER", "SOUND", "DISK", "RANDOM", "IRQ", "SYSTEM", "MOUSE", "GRAPHICS", "BLITTER", "PANEL", "LINE", "SCENE"] as const;
export type Unit = (typeof UNITS)[number];

/** Device registers as the engine holds them (engine/devices.hpp). */
export interface DeviceState {
  keys: number[]; key_count: number; held: number; mode: number; cursor: number; period: number; alarm: number;
  tone: number; length: number; sounding: number; tone_end: number; disk: number; random: number;
  enable: number; busy: number; code_base: number; code_end: number; inputs: number;
  day: number; midnight: number; volume: number; wave: number; events: number[]; event_count: number;
  mouse_x: number; mouse_y: number; buttons: number; inside: number;
  surface: number; show_row: number; draw_row: number; size: number; x: number; y: number; w: number; h: number; colour: number;
  requests: number[]; post: number; active: number; listen: number;
  line: number[]; line_count: number; line_lost: number; line_loop: number; line_cable: number; line_sent: number;
  scene_shown: number; scene_kind: number;
}

/** One line of the kernel's table of processes. */
export interface Process {
  number: number; state: "running" | "suspended" | "waiting" | "starting"; file: number; surface: number; parent: number;
  size: number; code: number; depth: number; folder: number; flags: number; mode: number;
}
export interface OsState {
  current: number | null; list: Process[]; post: number;
  crash: { count: number; exception: number; address: number; file: number };
  files: number;                    // changes when the directory on the disk does
}
export interface OsFile {
  number: number; path: string; name: string; kind: number; parent: number; words: number; day: number; minute: number; protected: boolean;
  title?: string; console?: boolean; language?: string; best?: number;
  info?: { about: string; icon: string; keys: string; kind: string; status: string };
}
export interface OsFiles { version: number; free: number; files: OsFile[] }
export interface SavedState { number: number; name: string; time: string; instructions: number; pc: number; program: string; video: string | null; frame: object | null }
export interface Build { errors: AsmError[]; words: number; code: number; memory: number; title: string; assembly: string }
export type MouseEvents = [event: "move" | "press" | "release" | "wheel up" | "wheel down" | "leave", x: number, y: number, button: number];
/** What goes to the computer with the next stretch of time. */
export interface Input { keys: [boolean, number][]; mouse: MouseEvents[]; requests: number[] }

/** 256 words that a program shows together, and a table that changes rarely. Both as 16-bit words in base64. */
export interface Scene { kind: number; shown: number; time: number; state: string; table: string | null }

/** What somebody in front of the computer sees. */
export interface Look {
  kind: "system" | "monitor" | "";  // what was booted, or "" for a single program from CPU Lab
  kept: boolean;                    // files saved here reach the disk that stays. False after another window took it
  program: string;                  // KERNEL or MONITOR, the name or path of a program, or ""
  video: string | null;             // 192 rows and 16 colours of the graphics controller, if they may have changed
  system: OsState | null;
  picture: string;                  // 1024 colours, one hexadecimal digit each
  scene: Scene | null;              // what a program gave to the SCENE device
  text: string;                     // 512 cells, four hexadecimal digits each
  playing: number;                  // milliseconds of the note that are left
  devices: DeviceState;
  bus: Record<Unit | "RAM", BusUse>;  // data accesses since the last reply
}

export interface BusUse { reads: number; writes: number; address: number; value: number; pc: number; wrote: boolean }
export type Stop = "limit" | "halted" | "fault" | "breakpoint" | "device" | "";
export interface Frame extends Look { state: CpuState; stop: Stop }

export interface ComputerFile { name: string; source: string; assembly: Assembly }
export interface DiskFile { slot: number; name: string; kind: "program" | "text"; words: number; code: number }

export interface Snapshot {
  state: CpuState;
  log: Trace[];
  memory: { base: number; words: number[] };
  stack: number[];
  cache: { shape: [number, number, number]; lines: CacheLine[] };
  checks: Check[];
  hardware: HardwareStep | null;
  faults: Fault[];
  adder: { kind: "ripple" | "lookahead" | "own"; fitted: number; wrong: boolean };
  recorded: [first: number, last: number, take: number];      // instructions that can be looked at again
  computer: Look;
  moved?: boolean;
  stop?: Stop;
}

export interface AsmError { line: number; start: number; end: number; message: string }
export interface Row { address: number; words: number[]; line: number; source: string; kind: "code" | "data" }

export interface Assembly {
  errors: AsmError[];
  rows: Row[];
  symbols: Record<string, number>;
  vectors: Record<string, number>;
  entry: number;
  meta: { title: string; about: string; expect: { target: string | number; value: number }[] };
}

export interface Sample { name: string; title: string; about: string; source: string; group: "processor" | "devices" }

export interface Comparison {
  instructions: number; stop: string; hits: number; misses: number;
  designs: { name: string; cycles: number; cpi: number }[];
}

/** A half or full adder as it is drawn. Wires 0, 1 (and 2) are the inputs, then one number for each gate. */
export interface Drawing { stage: "half" | "full"; gates: [type: GateType, a: number | null, b: number | null][]; outs: [number | null, number | null] }
export interface DrawingCheck {
  inputs: string[]; outputs: string[];
  rows: { in: number[]; gates: (number | null)[]; out: (number | null)[]; want: number[] }[];
  problems: { text: string; gates: number[] }[];
  complete: boolean; correct: boolean; gates: number; depth: number | null;
}
export interface AdderFacts {
  title: string; circuit: string; gates: number; depth: number; alu_gates: number; alu_depth: number;
  tried: number; wrong: number;                 // sums that were checked
  fitted: boolean;                              // in the ALU now
}
export type AdderChoice = "ripple" | "lookahead" | Drawing;

/** One instruction in the logic analyser. */
export interface WaveStep extends HardwareStep { text: string }

/** How a broken board first goes wrong, and how it ends when nobody corrects it. */
export interface Diagnosis {
  agreed: number; difference: string;
  alone: { status: "ready" | "halted" | "fault" | "never finishes an instruction"; instructions: number; pc: number; r: number[]; checks: Check[] } | null;
  snapshot: Snapshot | null;
}

const session = crypto.randomUUID();

/** There are two V16 computers, each with its own disk: this one, and another in a second window. A serial line connects them. */
export const COMPUTER_NUMBER = new URLSearchParams(location.search).get("computer") === "2" ? 2 : 1;
if (COMPUTER_NUMBER === 2) document.title = "Second V16 Computer";

async function call<T>(path: string, body?: unknown, text = false): Promise<T> {
  let reply: Response;
  try {
    reply = await fetch(`/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", "X-Session": session },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("The simulator server is not running. Start it with start.bat, then try again.");
  }
  if (!reply.ok) {
    const detail = await reply.json().then((r) => r.detail, () => null);
    throw new Error(typeof detail === "string" ? `${detail}.` : `The server could not do that (${path}, error ${reply.status}).`);
  }
  return text ? reply.text() as T : reply.json();
}

export const api = {
  isa: () => call<unknown>("isa"),
  samples: () => call<Sample[]>("programs"),
  assemble: (source: string) => call<Assembly>("assemble", { source }),
  load: (source: string, memory: number) => call<Snapshot>("load", { source, memory }),
  view: (memory: number) => call<Snapshot>("view", { memory, trace: true }),
  step: (memory: number) => call<Snapshot>("step", { memory, trace: true }),
  back: (memory: number) => call<Snapshot>("back", { memory, trace: true }),
  run: (memory: number, limit: number, resume: boolean) => call<Snapshot>("run", { memory, limit, resume, trace: true }),
  reset: (memory: number) => call<Snapshot>("reset", { memory, trace: true }),
  breakpoints: (addresses: number[]) => call<unknown>("breakpoints", { addresses }),
  cache: (memory: number, lines: number, ways: number, line_bytes: number) =>
    call<Snapshot>("cache", { memory, lines, ways, line_bytes }),
  compare: (source: string) => call<Comparison>("compare", { source }),
  hardware: () => call<Structure>("hardware"),
  past: (back: number) => call<HardwareStep>("past", { back }),
  seek: (memory: number, instructions: number) => call<Snapshot>("seek", { memory, instructions, trace: true }),
  waves: (first: number, count: number) => call<{ first: number; steps: WaveStep[] }>("waves", { first, count }),
  find: (kind: string, index: number, from: { instruction: number; cycle: number }, forward: boolean) =>
    call<{ instruction: number; cycle: number } | null>("find", { kind, index, ...from, forward }),
  vcd: () => call<string>("vcd", undefined, true),
  draw: (drawing: Drawing) => call<DrawingCheck>("draw", drawing),
  adders: (own: Drawing) => call<Partial<Record<"ripple" | "lookahead" | "own", AdderFacts>>>("adders", { own }),
  circuits: () => call<Circuit[]>("circuits"),
  fit: (memory: number, adder: AdderChoice) => call<Snapshot>("adder", { memory, adder, trace: true }),
  settle: (target: { part: number; unbroken?: boolean } | { circuit: string }, sets: number[][]) => call<Settling>("settle", { ...target, sets }),
  /** Checks a program from its start, or the machine from where it is now. */
  lockstep: (source: string, here: boolean) => call<{ agreed: number; difference: string; finished: boolean }>("lockstep", { source, here }),
  faults: (memory: number, faults: Fault[]) => call<Snapshot>("faults", { memory, faults, trace: true }),
  diagnose: (memory: number, source: string, here: boolean) => call<Diagnosis>("diagnose", { memory, source, here, trace: true }),
  coverage: (source: string, here: boolean, part: number) =>
    call<{ tried: number; noticed: number; missed: [number, number][] }>("coverage", { source, here, part }),
  boot: (memory: number, new_disk: boolean, what: "" | "system" | "monitor") => call<Snapshot>("boot", { memory, new_disk, what, number: COMPUTER_NUMBER, trace: true }),
  frame: (cycles: number, input: Input, resume: boolean, watch: Unit[]) =>
    call<Frame>("frame", { cycles, ...input, resume, watch }),
  rewind: (memory: number, seconds: number) => call<Snapshot>("rewind", { memory, seconds, trace: true }),
  files: () => call<ComputerFile[]>("computer"),
  disk: () => call<DiskFile[]>("disk"),
  install: (name: string, source: string) => call<{ name: string; slot: number; words: number; code: number }>("install", { name, source }),
  os: {
    files: () => call<OsFiles>("os/files"),
    surface: (surface: number) => call<{ video: string }>("os/surface", { surface }),
    source: (name: string) => call<ComputerFile>("os/source", { name }),
    text: (number: number) => call<{ text: string }>("os/text", { number }),
    sources: () => call<{ path: string; file: string; source: string }[]>("os/sources"),
    build: (name: string, source: string) => call<Build>("os/build", { name, source }),
    install: (name: string, source: string) => call<{ path: string; number: number; words: number; code: number }>("os/install", { name, source }),
    snapshots: () => call<SavedState[]>("os/snapshots"),
    snapshot: (name: string) => call<{ number: number }>("os/snapshot", { name }),
    restore: (memory: number, number: number) => call<Snapshot>("os/restore", { memory, number, trace: true }),
    forget: (number: number) => call<unknown>("os/forget", { memory: 0, number }),
  },
};

export const hex = (value: number, digits = 4) => value.toString(16).toUpperCase().padStart(digits, "0");
export const signed = (value: number) => (value & 0x8000 ? value - 0x10000 : value);
/** Decimal, with the signed reading added when the sign bit is set: "65526 (-10)". */
export const decimal = (value: number) => (value & 0x8000 ? `${value} (${signed(value)})` : String(value));
export const bits = (value: number, width = 16) =>
  Array.from({ length: width }, (_, i) => (value >> (width - 1 - i)) & 1);
