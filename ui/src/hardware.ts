// Reading the hardware model's structure and trace (engine/hardware.hpp). Nothing here
// calculates a result: every value shown was produced by the C++ model.

export interface Port { name: string; nodes: number[]; equations: string[] }
export type GateType = "IN" | "0" | "1" | "BUF" | "NOT" | "AND" | "OR" | "XOR" | "NAND" | "NOR" | "XNOR";
/** A gate and the wire it drives: type, inputs, group, signal name, longest path from an input. */
export type GateNode = [type: GateType, a: number, b: number, group: number, label: string, depth: number];
export interface Group { name: string; title: string; parent: number }
export interface Circuit {
  name: string; title: string; gates: number; feedback: boolean;
  in: Port[]; out: Port[]; groups: Group[]; terms: [string, string][]; nodes: GateNode[];
}
export interface Structure {
  parts: { name: string; title: string; circuit: string }[];
  own_adder: boolean;                           // the ALU contains the user's full adder
  standard_alu: Circuit;                        // the ALU as V16 is designed
  circuits: Circuit[]; library: Circuit[]; registers: string[]; states: string[];
}

/** One clock cycle, or several identical waiting cycles folded together. */
export interface Cycle {
  number: number; repeat: number; wait: boolean;
  before: number[]; after: number[];            // registers, either side of the clock edge
  address: number; data: number; access: 0 | 1 | 2; outcome: 0 | 1 | 2 | 3; external: number;
  ports: number[];                              // each part's inputs and outputs
}
export interface HardwareStep {
  pc: number; difference: string; cycles: Cycle[];
  healthy?: Cycle[];                            // the same instruction on an unbroken board, when this one is broken
}
/** A wire held at 0 or 1. Part -1 is the registers, where the node is register * 16 + bit. */
export type Fault = [part: number, node: number, value: boolean];

/** Gate-by-gate settling. A change is [time in gate delays, node, value]. */
export interface Settling { start: number[]; steps: { stable: boolean; changes: [number, number, number][] }[] }

/** Bit i of a value that may be wider than 32 bits. */
export const bitOf = (value: number, i: number) => Math.floor(value / 2 ** i) % 2;

let models = 0;
export class Model {
  readonly id = ++models;
  readonly circuits = new Map<string, Circuit>();
  readonly partIndex = new Map<string, number>();
  /** Instruction names in the order of the decoder's output lines. */
  readonly instructions: string[];
  private readonly at = new Map<string, number>();
  private readonly signalOf = new Map<string, number>();
  private readonly registerIndex: Map<string, number>;

  constructor(readonly structure: Structure) {
    for (const c of [...structure.circuits, ...structure.library]) this.circuits.set(c.name, c);
    this.registerIndex = new Map(structure.registers.map((name, i) => [name, i]));
    let at = 0;
    structure.parts.forEach((part, index) => {
      this.partIndex.set(part.name, index);
      const c = this.circuits.get(part.circuit)!;
      for (const port of c.in) this.at.set(`${part.name}<${port.name}`, at++);
      for (const port of c.out) {
        if (part.name === "control" || part.name === "sequencer" || part.name === "trap") this.signalOf.set(port.name, at);
        this.at.set(`${part.name}>${port.name}`, at++);
      }
    });
    const decoder = this.circuit("decoder");
    this.instructions = decoder.out[0].nodes.map((n) => decoder.nodes[n][4]);
  }

  circuit(part: string): Circuit { return this.circuits.get(this.structure.parts[this.partIndex.get(part)!].circuit)!; }
  isPart(name: string) { return this.partIndex.has(name); }
  port(key: string) { return this.at.get(key)!; }
  signalAt(name: string) { return this.signalOf.get(name)!; }
  register(name: string) { return this.registerIndex.get(name)!; }
  /** The values at a part's inputs during a cycle. */
  inputs(part: string, cycle: Cycle): number[] {
    const c = this.circuit(part);
    const from = this.port(`${part}<${c.in[0].name}`);
    return cycle.ports.slice(from, from + c.in.length);
  }
}

/** One moment of the machine: a clock cycle, before or after its edge. */
export class Probe {
  constructor(readonly model: Model, readonly cycle: Cycle, readonly edge: boolean) {}

  in(part: string, port: string) { return this.cycle.ports[this.model.port(`${part}<${port}`)]; }
  out(part: string, port: string) { return this.cycle.ports[this.model.port(`${part}>${port}`)]; }
  /** A control signal, by name. */
  sig(name: string) { return this.cycle.ports[this.model.signalAt(name)]; }
  /** A register as it is now: before the edge it still holds the old value. */
  reg(name: string) { return (this.edge ? this.cycle.after : this.cycle.before)[this.model.register(name)]; }
  /** What a register held while the signals of this cycle were settling. */
  held(name: string) { return this.cycle.before[this.model.register(name)]; }
  get state() { return this.model.structure.states[this.held("STATE")] ?? "?"; }
  get instruction() {
    const lines = this.out("decoder", "I");
    return this.model.instructions.find((_, i) => bitOf(lines, i)) ?? "";
  }
}

// ---------------------------------------------------------------- devices

/** Lines of the address decoder, in order, and the registers of each block (docs/COMPUTER.md). */
export const CHIPS = ["PICTURE", "TEXT", "KEYBOARD", "VIDEO", "TIMER", "SOUND", "DISK", "RANDOM", "IRQ", "SYSTEM", "MOUSE", "GRAPHICS", "BLITTER", "PANEL", "LINE", "SCENE"];
const REGISTERS: Record<string, string[]> = {
  KEYBOARD: ["KEY_STATUS", "KEY_DATA", "FRAME", "KEY_HELD", "KEY_ASK"], VIDEO: ["VIDEO_MODE", "CURSOR"],
  TIMER: ["MILLIS", "TIMER_PERIOD", "TIMER_DONE", "HOURS", "MINUTES", "SECONDS", "DAY"], SOUND: ["TONE", "LENGTH", "PLAYING", "VOLUME", "WAVE"],
  DISK: ["DISK_BLOCK", "DISK_WORD", "DISK_DATA"], RANDOM: ["RANDOM"], IRQ: ["IRQ_ENABLE", "IRQ_PENDING", "IRQ_DONE"],
  SYSTEM: ["MACHINE", "DEVICES", "CODE_BASE", "CODE_END", "CYCLES_LOW", "CYCLES_HIGH"],
  MOUSE: ["MOUSE_STATUS", "MOUSE_X", "MOUSE_Y", "BUTTONS", "MOUSE_EVENT", "EVENT_X", "EVENT_Y", "INSIDE"],
  GRAPHICS: ["SURFACE", "SHOW_ROW", "DRAW_ROW", "DATA", "DOT", "CHAR", "SIZE"],
  BLITTER: ["X", "Y", "W", "H", "COLOUR", "SX", "SY", "COMMAND"], PANEL: ["PANEL_STATUS", "PANEL_DATA", "LISTEN", "POST", "ACTIVE"],
  LINE: ["LINE_STATUS", "LINE_DATA", "LINE_LOOP", "LINE_COUNT"],
  SCENE: ["SCENE_KIND", "SCENE_AT", "SCENE_DATA", "SCENE_SHOW", "SCENE_MARK"],
};

/** The device chosen in this cycle by the gates of the address decoder, or null for main memory. */
export function deviceOf(p: Probe): { chip: string; register: string } | null {
  if (!p.out("address", "IO")) return null;
  const lines = p.out("address", "CS"), chip = CHIPS.find((_, i) => bitOf(lines, i)) ?? "nothing", a = p.cycle.address;
  if (chip === "PICTURE") return { chip, register: `row ${a >> 6 & 31}, column ${a >> 1 & 31}` };
  if (chip === "TEXT") return { chip, register: `row ${a >> 6 & 15}, column ${a >> 1 & 31}` };
  return { chip, register: REGISTERS[chip]?.[p.out("address", "Reg")] ?? "unused" };
}

// ---------------------------------------------------------------- control signals

export interface SignalInfo { name: string; part: "control" | "sequencer" | "trap"; target: string; about: string; values?: string[] }

const MUX = (target: string, what: string) => ({ target, about: `Chooses ${what}` });
/** Every signal that steers the datapath, and the component it goes to. */
export const SIGNALS: SignalInfo[] = [
  { name: "IRWrite", part: "sequencer", target: "ir", about: "Store the fetched word in IR on the clock edge" },
  { name: "EXTWrite", part: "sequencer", target: "ext", about: "Store the second instruction word in EXT" },
  { name: "PCWrite", part: "sequencer", target: "pc", about: "Store the next address in PC" },
  { name: "NPCWrite", part: "sequencer", target: "npc", about: "Store the incremented address in NPC" },
  { name: "RegWrite", part: "sequencer", target: "bank", about: "Store the write-back value in register Rd" },
  { name: "AOWrite", part: "sequencer", target: "aluout", about: "Store the ALU result in ALUOut" },
  { name: "FlagWrite", part: "sequencer", target: "flags", about: "Store new flags" },
  { name: "MDRWrite", part: "sequencer", target: "mdr", about: "Store the word read from memory in MDR" },
  { name: "SPWrite", part: "sequencer", target: "sp", about: "Store the moved stack pointer in SP" },
  { name: "EnterTrap", part: "sequencer", target: "vec", about: "Begin an exception or interrupt: latch its number" },
  { name: "MemRead", part: "control", target: "memory", about: "Memory puts a word on the data bus" },
  { name: "MemWrite", part: "control", target: "memory", about: "Memory stores the word at its data input" },
  { name: "PCSrc", part: "sequencer", ...MUX("muxPC", "where the next PC comes from"), values: ["NPC", "EXT", "memory"] },
  { name: "FetchSrc", part: "control", ...MUX("muxFetch", "the address to fetch from"), values: ["PC", "NPC"] },
  { name: "AddrSrc", part: "control", ...MUX("muxAddr", "the memory address"), values: ["fetch", "ALUOut", "SP", "VEC × 2"] },
  { name: "DataSrc", part: "control", ...MUX("muxData", "the word to store"), values: ["Rd", "NPC", "FLAGS"] },
  { name: "WBSrc", part: "control", ...MUX("muxWB", "the value to write back"), values: ["ALUOut", "MDR", "Ra", "EXT"] },
  { name: "ASrc", part: "control", ...MUX("muxA", "ALU input A"), values: ["Ra", "Rd", "SP", "0"] },
  { name: "BSrc", part: "control", ...MUX("muxB", "ALU input B"), values: ["Rb", "EXT", "Ra", "1", "count", "0"] },
  { name: "FlagSrc", part: "control", ...MUX("muxFlag", "where new flags come from"), values: ["ALU", "memory"] },
  { name: "AluS", part: "control", target: "alu", about: "Chooses which ALU block gives the result",
    values: ["adder", "AND", "OR", "XOR", "NOT", "shift left", "shift right", "mul/div"] },
  { name: "Sub", part: "control", target: "alu", about: "Invert B and carry in 1, so the adder subtracts" },
  { name: "SPDown", part: "control", target: "spStep", about: "Subtract 2 instead of adding 2", values: ["+2", "−2"] },
];

/** "1", or "2 (EXT)" for a signal that selects something. */
export const signalText = (info: SignalInfo, value: number) =>
  info.values ? `${value} (${info.values[value] ?? "unused"})` : String(value);
