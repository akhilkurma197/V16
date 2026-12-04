// Turns the engine's event list for one instruction into "beats": short scenes the
// board plays one after another. Each beat lights some wires and updates the chips.
import { decimal, hex, type CpuEvent, type CpuState, type Trace } from "./api";

export const WIRES = {
  pcMem: "M105 90 V130",
  pcData: "M152 90 V130",
  memPc: "M58 130 V90",
  memIr: "M180 160 H215 V70 H250",
  irPc: "M250 45 H180",
  irMem: "M270 116 V195 H180",
  irCu: "M390 116 V150",
  immReg: "M560 50 H620",
  immB: "M545 116 V350",
  regA: "M620 290 H380 V350",
  regB: "M620 312 H505 V350",
  regMem: "M620 274 H232 V235 H180",
  cuAlu: "M450 262 V373",
  aluReg: "M450 470 V500 H882 V180 H870",
  aluFlags: "M540 430 H620",
  aluMem: "M410 470 V515 H215 V290 H180",
  memReg: "M180 310 H198 V532 H892 V140 H870",
  spMem: "M105 400 V330",
} as const;

export type WireName = keyof typeof WIRES;
export interface Signal { wire: WireName; label: string }

export interface BoardView {
  r: number[]; pc: number; sp: number; flags: number;
  ir: number; ext: number | null; mnemonic: string;
  alu: { op: string; a: number | null; b: number | null; result: number } | null;
  mar: number | null; mdr: number | null;
  access: "" | "read" | "write"; cache: number;      // 0 none, 1 hit, 2 miss
  phase: number;                                     // -1 when idle
  read: number[]; written: number[];                 // highlighted registers
  signals: Signal[];
  note: string;
  stores: boolean;                                   // a register is on its way to memory
}

export interface Beat { phase: number; events: CpuEvent[] }

const ALU_OPS: Record<number, string> = {
  0x10: "ADD", 0x11: "SUB", 0x12: "MUL", 0x13: "DIV", 0x14: "INC", 0x15: "DEC", 0x16: "NEG", 0x17: "MOD",
  0x18: "AND", 0x19: "OR", 0x1a: "XOR", 0x1b: "NOT", 0x1c: "SHL", 0x1d: "SHR", 0x20: "CMP",
};

const VECTORS: Record<number, string> = {
  8: "Division by zero", 9: "Invalid opcode", 10: "Invalid memory access", 11: "Stack overflow", 12: "Stack underflow",
};

export function restingView(state: CpuState, last?: Trace): BoardView {
  const view: BoardView = {
    r: state.r, pc: state.pc, sp: state.sp, flags: state.flags, ir: 0, ext: null, mnemonic: "",
    alu: null, mar: null, mdr: null, access: "", cache: 0, phase: -1, read: [], written: [], signals: [],
    note: "", stores: false,
  };
  if (!last) return view;
  // Replay the last instruction for the values left on the chips, then trust the real state.
  const end = beats(last).reduce((v, beat) => play(v, beat, last), view);
  return { ...end, r: state.r, pc: state.pc, sp: state.sp, flags: state.flags, phase: -1, signals: [], note: "" };
}

export function beats(trace: Trace): Beat[] {
  const out: Beat[] = [];
  for (const event of trace.events) {
    const last = out[out.length - 1];
    const starts = event.kind === "fetch" || event.kind === "mem_read" || event.kind === "mem_write" || event.kind === "trap";
    const joins = event.kind === "sp" && last && last.events[0].kind !== "trap";
    if (!last || starts || (event.phase !== last.phase && !joins)) out.push({ phase: event.phase, events: [event] });
    else last.events.push(event);
  }
  return out;
}

const reg = (index: number) => (index === 8 ? "SP" : `R${index}`);

/** Everything lit at once, for speeds too fast to show separate beats. */
export function playAll(view: BoardView, trace: Trace): BoardView {
  const signals: Signal[] = [], written: number[] = [];
  let v = view;
  for (const beat of beats(trace)) {
    v = play(v, beat, trace);
    signals.push(...v.signals);
    written.push(...v.written);
  }
  return { ...v, signals, written, phase: -1, note: "" };
}

export function play(previous: BoardView, beat: Beat, trace: Trace): BoardView {
  const v: BoardView = { ...previous, r: [...previous.r], phase: beat.phase, read: [], written: [], signals: [] };
  const notes: string[] = [];
  const send = (wire: WireName, value: number | string) =>
    v.signals.push({ wire, label: typeof value === "number" ? hex(value) : value });
  const mnemonic = trace.text.split(" ")[0];

  for (const e of beat.events) {
    switch (e.kind) {
      case "fetch":
        Object.assign(v, { mar: e.a, mdr: e.b, access: "read", cache: 0 });
        send("pcMem", e.a);
        send("memIr", e.b);
        if (e.c === 0) {
          Object.assign(v, { ir: e.b, ext: null, mnemonic: "", alu: null, stores: false });
          notes.push(`Fetch: PC sends address ${hex(e.a)}, memory returns the instruction ${hex(e.b)}`);
        } else {
          v.ext = e.b;
          notes.push(`Fetch: the second word, ${hex(e.b)}, holds the value this instruction needs`);
        }
        break;
      case "decode":
        v.mnemonic = mnemonic === ".word" ? "???" : mnemonic;
        send("irCu", v.mnemonic);
        notes.push(mnemonic === ".word"
          ? `Decode: opcode ${hex(e.a, 2)} is not in the instruction set`
          : `Decode: opcode ${hex(e.a, 2)} means ${mnemonic}`);
        break;
      case "reg_read":
        v.read.push(e.a);
        if (e.c === 2) v.stores = true;
        else if (e.a !== 8) send(e.c === 0 ? "regA" : "regB", e.b);
        notes.push(`${reg(e.a)} gives ${decimal(e.b)}`);
        break;
      case "immediate":
        if (e.c === 1) {
          send("immB", e.b);
          notes.push(`the instruction supplies ${decimal(e.b)}`);
        } else if (e.c === 3) {
          notes.push(`the instruction supplies the address ${hex(e.b)}`);
        } else {
          notes.push(`the instruction supplies ${decimal(e.b)}`);
        }
        break;
      case "alu":
        v.alu = { op: ALU_OPS[e.a] ?? "", a: e.b, b: e.c, result: e.d };
        send("cuAlu", v.alu.op);
        notes.push(`the ALU computes ${v.alu.op} and gets ${decimal(e.d)}`);
        break;
      case "flags":
        v.flags = e.b;
        send("aluFlags", "ZCNV");
        notes.push("the flags change");
        break;
      case "mem_read":
      case "mem_write": {
        const write = e.kind === "mem_write";
        const onStack = write ? e.a === v.sp : e.c >= 1 && e.c <= 3;
        Object.assign(v, { mar: e.a, mdr: e.b, access: write ? "write" : "read", cache: e.d });
        const direct = trace.events.some((x) => x.kind === "immediate" && x.c === 3);
        if (onStack) send("spMem", e.a);
        else if (direct) send("irMem", e.a);
        else if (write || e.c === 0) send("aluMem", e.a);
        if (write) send(v.stores ? "regMem" : "pcData", e.b);
        const cache = e.d === 1 ? " (cache hit)" : e.d === 2 ? " (cache miss)" : "";
        notes.push(write
          ? `Memory: ${e.b} is written to ${onStack ? "the stack at " : ""}${hex(e.a)}${cache}`
          : `Memory: ${onStack ? "the stack at " : ""}${hex(e.a)} returns ${e.b}${cache}`);
        break;
      }
      case "reg_write":
        v.r[e.a] = e.b;
        v.written.push(e.a);
        if (e.d === 2) v.alu = { op: "PASS", a: e.b, b: null, result: e.b };
        send(e.d === 1 ? "memReg" : e.d === 3 ? "immReg" : "aluReg", e.b);
        notes.push(`Write back: R${e.a} becomes ${decimal(e.b)}`);
        break;
      case "sp":
        v.sp = e.b;
        break;
      case "branch":
        notes.push(e.a ? "the condition is true, so the jump is taken" : "the condition is false, so no jump");
        break;
      case "pc":
        v.pc = e.b;
        if (e.c === 1 || e.c === 2) send("irPc", e.b);
        else if (e.c >= 3) send("memPc", e.b);
        notes.push(`PC moves to ${hex(e.b)}`);
        break;
      case "trap":
        notes.push(`${VECTORS[e.a] ?? `Interrupt ${e.a}`}: the CPU saves its place and uses vector ${e.a}`);
        break;
      case "halt":
        notes.push("the CPU stops");
        break;
    }
  }
  const text = notes.join("; ");
  v.note = beat.phase === 2 && beat.events[0].kind !== "trap" ? `Execute: ${text}` : text[0]?.toUpperCase() + text.slice(1);
  return v;
}

/** One-line summary of what an instruction changed. */
export function effect(trace: Trace): string {
  const parts: string[] = [];
  for (const e of trace.events) {
    if (e.kind === "reg_write") parts.push(`R${e.a} = ${decimal(e.b)}`);
    else if (e.kind === "mem_write") parts.push(`[${hex(e.a)}] = ${decimal(e.b)}`);
    else if (e.kind === "trap") parts.push(VECTORS[e.a] ?? `interrupt ${e.a}`);
    else if (e.kind === "branch") parts.push(e.a ? "taken" : "not taken");
    else if (e.kind === "flags")
      parts.push(`flags ${["Z", "C", "N", "V"].filter((_, i) => (e.b >> i) & 1).join("") || "clear"}`);
    else if (e.kind === "pc" && e.c >= 2) parts.push(`to ${hex(e.b)}`);
    else if (e.kind === "halt") parts.push("stop");
  }
  return parts.join(", ");
}
