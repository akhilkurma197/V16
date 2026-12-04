// Types and calls for the local server (v16/server.py).
import type { HardwareStep, Settling, Structure } from "./hardware";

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

export interface Snapshot {
  state: CpuState;
  log: Trace[];
  memory: { base: number; words: number[] };
  stack: number[];
  cache: { shape: [number, number, number]; lines: CacheLine[] };
  checks: Check[];
  hardware: HardwareStep | null;
  moved?: boolean;
  stop?: "limit" | "halted" | "fault" | "breakpoint";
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

export interface Sample { name: string; title: string; about: string; source: string }

export interface Comparison {
  instructions: number; stop: string; hits: number; misses: number;
  designs: { name: string; cycles: number; cpi: number }[];
}

const session = crypto.randomUUID();

async function call<T>(path: string, body?: unknown): Promise<T> {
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
  if (!reply.ok) throw new Error(`The server could not do that (${path}, error ${reply.status}).`);
  return reply.json();
}

export const api = {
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
  settle: (target: { part: number } | { circuit: string }, sets: number[][]) => call<Settling>("settle", { ...target, sets }),
  lockstep: (source: string) => call<{ agreed: number; difference: string; finished: boolean }>("lockstep", { source }),
};

export const hex = (value: number, digits = 4) => value.toString(16).toUpperCase().padStart(digits, "0");
export const signed = (value: number) => (value & 0x8000 ? value - 0x10000 : value);
/** Decimal, with the signed reading added when the sign bit is set: "65526 (-10)". */
export const decimal = (value: number) => (value & 0x8000 ? `${value} (${signed(value)})` : String(value));
export const bits = (value: number, width = 16) =>
  Array.from({ length: width }, (_, i) => (value >> (width - 1 - i)) & 1);
