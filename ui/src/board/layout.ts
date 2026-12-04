// Where everything sits on the circuit board, and which copper trace carries what.
import type { Probe } from "../hardware";

export const BOARD = { w: 1860, h: 1064 };
export interface Rect { x: number; y: number; w: number; h: number }

export type Kind = "register" | "mux" | "alu" | "memory" | "bank" | "ir" | "unit" | "adder" | "word" | "clock";
export interface Component extends Rect {
  id: string; kind: Kind;
  name: string;                 // printed on the part
  code: string;                 // silkscreen designator
  about: string;
  reg?: string;                 // register it stores
  write?: string;               // signal that lets it store
  part?: string;                // gate-level part inside it
  select?: string;              // signal that steers a multiplexer
  choices?: string[];           // multiplexer inputs, as ports of the part
  flow?: "down" | "up" | "right";
  inside?: boolean;             // the camera can enter it
  source: "Gate simulation" | "Register transfer" | "Word-level block";
}

const reg = (id: string, name: string, code: string, x: number, y: number, r: string, write: string, about: string): Component =>
  ({ id, kind: "register", name, code, x, y, w: 190, h: 66, reg: r, write, about, inside: true, source: "Register transfer" });
const mux = (id: string, name: string, code: string, box: [number, number, number, number], flow: Component["flow"], select: string,
             choices: string[], about: string): Component =>
  ({ id, kind: "mux", name, code, x: box[0], y: box[1], w: box[2], h: box[3], flow, select, choices, part: id, about, inside: true, source: "Gate simulation" });

export const COMPONENTS: Component[] = [
  { id: "clock", kind: "clock", name: "Clock", code: "X1", x: 60, y: 40, w: 190, h: 96, source: "Register transfer",
    about: "Every register listens to the clock and may change only when it rises. Between two edges, signals travel through the gates and settle." },
  { id: "ir", kind: "ir", name: "Instruction register", code: "U1", x: 330, y: 40, w: 340, h: 96, reg: "IR", write: "IRWrite", inside: true,
    source: "Register transfer",
    about: "Holds the instruction being executed. Its six opcode bits go to the decoder; the other fields name the registers." },
  { id: "decoder", kind: "unit", name: "Decoder", code: "U2", x: 735, y: 40, w: 180, h: 150, part: "decoder", inside: true, source: "Gate simulation",
    about: "Turns the six opcode bits into one line per instruction. Exactly one line is 1. An unused opcode raises the ILLEGAL line." },
  { id: "control", kind: "unit", name: "Control unit", code: "U3", x: 980, y: 40, w: 480, h: 150, part: "control", inside: true, source: "Gate simulation",
    about: "Boolean equations over the instruction line, the current state and the flags. They produce every control signal and the next state." },
  { id: "trap", kind: "unit", name: "Exceptions", code: "U4", x: 1530, y: 40, w: 180, h: 150, part: "trap", inside: true, source: "Gate simulation",
    about: "Watches for division by zero, bad opcodes, bad addresses and stack limits. A priority encoder turns the fault lines into a vector number." },

  { id: "interrupt", kind: "unit", name: "Interrupts", code: "U29", x: 1732, y: 40, w: 106, h: 150, part: "interrupt", inside: true, source: "Gate simulation",
    about: "Between two instructions, a device that is allowed to may ask for attention. This unit then makes the fetch look like an exception with vector 13, so the control unit saves FLAGS and PC and jumps to the handler. It needed no change to the control unit." },

  mux("muxPC", "Next PC", "U5", [75, 300, 160, 40], "down", "PCSrc", ["NPC", "EXT", "Memory"],
      "Chooses the next program counter: the following instruction, a jump target, or an address read from memory."),
  reg("pc", "PC", "U6", 60, 372, "PC", "PCWrite",
      "Program counter. It changes in the last state of an instruction, so until then it still points at the instruction being executed."),
  mux("muxFetch", "Fetch address", "U7", [75, 482, 160, 40], "down", "FetchSrc", ["PC", "NPC"],
      "Sends PC to memory for the first instruction word, and NPC for the second."),
  { id: "inc", kind: "adder", name: "+2", code: "U8", x: 75, y: 572, w: 160, h: 44, part: "inc", inside: true, source: "Gate simulation",
    about: "Adds 2 to the fetch address with a chain of half adders, because an instruction word is two bytes." },
  reg("npc", "NPC", "U9", 60, 652, "NPC", "NPCWrite", "Address of the following instruction, ready for PC and for CALL to save."),
  reg("sp", "SP", "U10", 60, 792, "SP", "SPWrite", "Stack pointer: the address of the top word of the stack."),
  { id: "spStep", kind: "adder", name: "±2", code: "U11", x: 75, y: 892, w: 160, h: 44, part: "spStep", inside: true, source: "Gate simulation",
    about: "Moves the stack pointer by one word. Adding −2 is adding 1111111111111110." },
  reg("vec", "VEC", "U12", 60, 966, "VEC", "EnterTrap", "Number of the exception or interrupt being entered. Its handler's address is stored at VEC × 2."),

  mux("muxAddr", "Address", "U13", [360, 302, 220, 40], "down", "AddrSrc", ["Fetch", "ALUOut", "SP", "Vector"],
      "Chooses the address sent to memory: an instruction, a calculated data address, the stack, or the vector table."),
  { id: "address", kind: "unit", name: "Address decoder", code: "U27", x: 384, y: 392, w: 206, h: 80, part: "address", inside: true, source: "Gate simulation",
    about: "Looks at the address of every LOAD, STORE and stack access. If its top four bits are 1111 the access goes to a device, otherwise to main memory. A STORE to the right address is all it takes to light a pixel or start a note." },
  { id: "memory", kind: "memory", name: "Memory  64 KB", code: "U14", x: 384, y: 484, w: 206, h: 120, source: "Word-level block",
    about: "Instructions, data and stack, as 16-bit words. This part is an array in the simulator, not gates. Hit or miss comes from the cache model, which only decides how many cycles an access takes." },
  { id: "devices", kind: "word", name: "Devices", code: "U28", x: 384, y: 616, w: 206, h: 80, source: "Word-level block",
    about: "Display and graphics controller, keyboard, mouse, timer, sound, disk, random numbers, interrupt control, front panel and system registers. The processor uses them like memory. The inside of a device is C++ code, not gates; choosing one is done by the gates of the address decoder." },
  mux("muxData", "Store data", "U15", [360, 762, 220, 40], "up", "DataSrc", ["Rd", "NPC", "FLAGS"],
      "Chooses the word to store: a register, the return address, or the flags."),
  reg("ext", "EXT", "U16", 675, 392, "EXT", "EXTWrite", "Second word of the instruction: a constant, an address or a jump target."),
  reg("mdr", "MDR", "U17", 675, 562, "MDR", "MDRWrite", "Memory data register: holds a word read from memory until it is written back."),

  { id: "bank", kind: "bank", name: "Registers", code: "U18", x: 925, y: 300, w: 265, h: 400, write: "RegWrite", part: "write", inside: true,
    source: "Register transfer",
    about: "Eight 16-bit registers. Three read multiplexers choose Ra, Rb and Rd all the time. The write decoder lets one register store, and only on the clock edge." },
  mux("muxWB", "Write back", "U19", [945, 772, 220, 40], "up", "WBSrc", ["ALUOut", "MDR", "Ra", "EXT"],
      "Chooses the value that will be stored in the destination register."),
  mux("muxA", "A", "U20", [1255, 310, 46, 136], "right", "ASrc", ["Ra", "Rd", "SP", "Zero"], "Chooses the first ALU operand."),
  mux("muxB", "B", "U21", [1255, 500, 46, 190], "right", "BSrc", ["Rb", "EXT", "Ra", "One", "Count", "Zero"], "Chooses the second ALU operand."),

  { id: "alu", kind: "alu", name: "ALU", code: "U22", x: 1350, y: 300, w: 300, h: 400, part: "alu", inside: true, source: "Gate simulation",
    about: "Adder, logic unit and shifters all work at the same time. The result multiplexer lets one of them through, and the flag logic examines it." },
  { id: "muldiv", kind: "word", name: "MUL DIV", code: "U23", x: 1698, y: 330, w: 124, h: 92, source: "Word-level block",
    about: "Multiply and divide. This block is calculated by shift-and-add and restoring division in C++, not by gates. It takes 4 cycles for MUL, and 12 for DIV and MOD." },
  reg("aluout", "ALUOut", "U24", 1500, 772, "ALUOut", "AOWrite", "Holds the ALU result for write-back, or as a memory address."),
  mux("muxFlag", "Flag source", "U25", [1515, 880, 160, 36], "down", "FlagSrc", ["ALU", "Memory"],
      "Flags normally come from the ALU. IRET restores them from the stack."),
  { ...reg("flags", "FLAGS", "U26", 1500, 950, "FLAGS", "FlagWrite", "Zero, Carry, Negative and Overflow. Conditional jumps test these bits."), h: 76 },
];
export const COMPONENT = new Map(COMPONENTS.map((c) => [c.id, c]));

// ---------------------------------------------------------------- traces

export type Family = "data" | "address" | "control";
export interface Wire {
  id: string; family: Family; from: string; to: string;
  points: [number, number][];
  tag: [number, number];                      // where its value is written
  via?: [number, number];                     // where it leaves another trace
  on: (p: Probe, u: Usage) => boolean;        // does this cycle use it?
  value: (p: Probe) => number | string;
}

/** What the current cycle is doing, read from its control signals. */
export interface Usage { io: boolean; fetch: boolean; read: boolean; write: boolean; alu: boolean; wb: boolean; pc: boolean; sp: boolean; flags: boolean; decode: boolean }

const CALCULATES = new Set("ADD SUB MUL DIV MOD INC DEC NEG AND OR XOR NOT SHL SHR CMP LOAD STORE".split(" "));
export function usage(p: Probe): Usage {
  const state = p.state;
  return {
    io: p.out("address", "IO") === 1,
    fetch: state === "FETCH" || state === "FETCH2",
    read: p.sig("MemRead") === 1, write: p.sig("MemWrite") === 1,
    alu: state === "EXECUTE" && CALCULATES.has(p.instruction) && p.held("PEND") === 0,
    wb: p.sig("RegWrite") === 1, pc: p.sig("PCWrite") === 1, sp: p.sig("SPWrite") === 1, flags: p.sig("FlagWrite") === 1,
    decode: state === "DECODE",
  };
}

const pick = (mux: string, index: number, when: (u: Usage) => boolean) => (p: Probe, u: Usage) =>
  when(u) && p.in(mux, "Sel") === index;
const addr = (u: Usage) => u.read || u.write;
const input = (part: string, port: string) => (p: Probe) => p.in(part, port);
const output = (part: string, port = "Y") => (p: Probe) => p.out(part, port);

const w = (id: string, family: Family, from: string, to: string, points: Wire["points"], tag: Wire["tag"],
           on: Wire["on"], value: Wire["value"], via?: [number, number]): Wire => ({ id, family, from, to, points, tag, on, value, via });

export const WIRES: Wire[] = [
  // ---- program counter loop
  w("pcNext", "address", "muxPC", "pc", [[155, 340], [155, 372]], [155, 356], (_, u) => u.pc, output("muxPC")),
  w("pcFetch", "address", "pc", "muxFetch", [[115, 438], [115, 482]], [115, 458], pick("muxFetch", 0, (u) => u.fetch), input("muxFetch", "PC")),
  w("npcFetch", "address", "npc", "muxFetch", [[60, 676], [42, 676], [42, 462], [195, 462], [195, 482]], [42, 590], pick("muxFetch", 1, (u) => u.fetch), input("muxFetch", "NPC")),
  w("npcPC", "address", "npc", "muxPC", [[60, 694], [26, 694], [26, 278], [105, 278], [105, 300]], [26, 420], pick("muxPC", 0, (u) => u.pc), input("muxPC", "NPC")),
  w("fetchInc", "address", "muxFetch", "inc", [[155, 522], [155, 572]], [155, 558], (_, u) => u.fetch, output("muxFetch")),
  w("incNpc", "address", "inc", "npc", [[155, 616], [155, 652]], [155, 634], (p) => p.sig("NPCWrite") === 1, output("inc")),
  // ---- memory address
  w("fetchAddr", "address", "muxFetch", "muxAddr", [[155, 522], [155, 541], [275, 541], [275, 268], [385, 268], [385, 302]], [275, 452], pick("muxAddr", 0, addr), input("muxAddr", "Fetch"), [155, 541]),
  w("spAddr", "address", "sp", "muxAddr", [[250, 812], [291, 812], [291, 278], [485, 278], [485, 302]], [291, 620], pick("muxAddr", 2, addr), input("muxAddr", "SP")),
  w("vecAddr", "address", "vec", "muxAddr", [[250, 1000], [307, 1000], [307, 288], [535, 288], [535, 302]], [307, 712], pick("muxAddr", 3, addr), input("muxAddr", "Vector")),
  w("addrDec", "address", "muxAddr", "address", [[470, 342], [470, 392]], [470, 367], (_, u) => addr(u), (p) => p.cycle.address),
  w("addrMem", "address", "muxAddr", "memory", [[470, 342], [470, 367], [617, 367], [617, 510], [590, 510]], [0, 0], (_, u) => addr(u) && !u.io, () => "", [470, 367]),
  w("addrDev", "address", "muxAddr", "devices", [[470, 342], [470, 367], [617, 367], [617, 636], [590, 636]], [0, 0], (_, u) => addr(u) && u.io, () => "", [617, 510]),
  w("selMem", "control", "address", "memory", [[430, 472], [430, 484]], [0, 0], (p) => p.out("address", "RAM") === 1, () => ""),
  w("selDev", "control", "address", "devices", [[384, 440], [368, 440], [368, 656], [384, 656]], [0, 0], (_, u) => u.io, () => ""),
  // ---- stack pointer loop
  w("spStepIn", "address", "sp", "spStep", [[155, 858], [155, 892]], [155, 875], (_, u) => u.sp, input("spStep", "X")),
  w("spStepOut", "address", "spStep", "sp", [[75, 914], [42, 914], [42, 825], [60, 825]], [42, 870], (_, u) => u.sp, output("spStep")),
  // ---- stored data
  w("npcData", "data", "npc", "muxData", [[250, 685], [323, 685], [323, 884], [470, 884], [470, 802]], [323, 780], pick("muxData", 1, (u) => u.write), input("muxData", "NPC")),
  w("rdData", "data", "bank", "muxData", [[1190, 362], [1206, 362], [1206, 916], [400, 916], [400, 802]], [640, 916], pick("muxData", 0, (u) => u.write), input("muxData", "Rd")),
  w("flagsData", "data", "flags", "muxData", [[1500, 988], [540, 988], [540, 802]], [760, 988], pick("muxData", 2, (u) => u.write), input("muxData", "FLAGS")),
  w("dataMem", "data", "muxData", "memory", [[470, 762], [470, 728], [352, 728], [352, 560], [384, 560]], [420, 728], (_, u) => u.write && !u.io, output("muxData")),
  w("dataDev", "data", "muxData", "devices", [[470, 762], [470, 696]], [470, 728], (_, u) => u.write && u.io, output("muxData"), [470, 728]),
  // ---- memory data out
  w("memIr", "data", "memory", "ir", [[590, 540], [630, 540], [630, 136]], [630, 214], (p) => p.sig("IRWrite") === 1, (p) => p.cycle.data),
  w("memExt", "data", "memory", "ext", [[590, 540], [630, 540], [630, 425], [675, 425]], [652, 410], (p) => p.sig("EXTWrite") === 1, (p) => p.cycle.data, [630, 425]),
  w("memMdr", "data", "memory", "mdr", [[590, 540], [630, 540], [630, 595], [675, 595]], [630, 568], (p, u) => p.sig("MDRWrite") === 1 && !u.io, (p) => p.cycle.data, [630, 540]),
  w("devMdr", "data", "devices", "mdr", [[590, 670], [630, 670], [630, 595], [675, 595]], [630, 634], (p, u) => p.sig("MDRWrite") === 1 && u.io, (p) => p.cycle.data, [630, 595]),
  w("memPC", "address", "memory", "muxPC", [[590, 540], [630, 540], [630, 245], [205, 245], [205, 300]], [330, 245], pick("muxPC", 2, (u) => u.pc), (p) => p.in("muxPC", "Memory"), [630, 245]),
  w("memFlag", "data", "memory", "muxFlag", [[590, 540], [630, 540], [630, 738], [1440, 738], [1440, 866], [1550, 866], [1550, 880]], [1340, 738], pick("muxFlag", 1, (u) => u.flags), (p) => p.in("muxFlag", "Memory")),
  // ---- EXT and MDR
  w("extPC", "address", "ext", "muxPC", [[720, 392], [720, 232], [155, 232], [155, 300]], [430, 232], pick("muxPC", 1, (u) => u.pc), input("muxPC", "EXT")),
  w("extB", "data", "ext", "muxB", [[865, 425], [892, 425], [892, 722], [1226, 722], [1226, 548], [1255, 548]], [892, 630], pick("muxB", 1, (u) => u.alu), input("muxB", "EXT")),
  w("extWB", "data", "ext", "muxWB", [[865, 425], [892, 425], [892, 884], [1140, 884], [1140, 812]], [1010, 884], pick("muxWB", 3, (u) => u.wb), input("muxWB", "EXT"), [892, 722]),
  w("mdrWB", "data", "mdr", "muxWB", [[770, 628], [770, 852], [1030, 852], [1030, 812]], [770, 760], pick("muxWB", 1, (u) => u.wb), input("muxWB", "MDR")),
  // ---- register outputs
  w("raA", "data", "bank", "muxA", [[1190, 330], [1255, 330]], [1222, 330], pick("muxA", 0, (u) => u.alu), input("muxA", "Ra")),
  w("rdA", "data", "bank", "muxA", [[1190, 362], [1255, 362]], [1230, 362], pick("muxA", 1, (u) => u.alu), input("muxA", "Rd"), [1206, 362]),
  w("rbB", "data", "bank", "muxB", [[1190, 520], [1255, 520]], [1222, 520], pick("muxB", 0, (u) => u.alu), input("muxB", "Rb")),
  w("raB", "data", "bank", "muxB", [[1190, 330], [1216, 330], [1216, 576], [1255, 576]], [1216, 450], pick("muxB", 2, (u) => u.alu), input("muxB", "Ra"), [1216, 330]),
  w("raWB", "data", "bank", "muxWB", [[1190, 330], [1216, 330], [1216, 838], [1085, 838], [1085, 812]], [1150, 838], pick("muxWB", 2, (u) => u.wb), input("muxWB", "Ra"), [1216, 576]),
  w("spA", "data", "sp", "muxA", [[250, 812], [291, 812], [291, 948], [1236, 948], [1236, 394], [1255, 394]], [900, 948], pick("muxA", 2, (u) => u.alu), input("muxA", "SP"), [291, 812]),
  w("countB", "data", "ir", "muxB", [[655, 136], [655, 222], [1246, 222], [1246, 632], [1255, 632]], [880, 222], pick("muxB", 4, (u) => u.alu), input("muxB", "Count")),
  // ---- ALU
  w("aAlu", "data", "muxA", "alu", [[1301, 378], [1350, 378]], [1325, 378], (_, u) => u.alu, output("muxA")),
  w("bAlu", "data", "muxB", "alu", [[1301, 595], [1350, 595]], [1325, 595], (_, u) => u.alu, output("muxB")),
  w("aMul", "data", "muxA", "muldiv", [[1301, 378], [1318, 378], [1318, 274], [1735, 274], [1735, 330]], [1560, 274], (p, u) => u.alu && p.sig("AluS") === 7, output("muxA"), [1318, 378]),
  w("bMul", "data", "muxB", "muldiv", [[1301, 595], [1334, 595], [1334, 258], [1785, 258], [1785, 330]], [1640, 258], (p, u) => u.alu && p.sig("AluS") === 7, output("muxB"), [1334, 595]),
  w("mulAlu", "data", "muldiv", "alu", [[1760, 422], [1760, 456], [1650, 456]], [1715, 456], (p, u) => u.alu && p.sig("AluS") === 7, (p) => p.cycle.external),
  w("aluOut", "data", "alu", "aluout", [[1650, 530], [1716, 530], [1716, 805], [1690, 805]], [1716, 640], (p, u) => u.alu && p.sig("AOWrite") === 1, output("alu", "R")),
  w("aluFlag", "data", "alu", "muxFlag", [[1650, 600], [1746, 600], [1746, 858], [1640, 858], [1640, 880]], [1746, 730],
    pick("muxFlag", 0, (u) => u.flags), (p) => flagText(p.out("alu", "F"))),
  w("flagIn", "data", "muxFlag", "flags", [[1595, 916], [1595, 950]], [1595, 933], (_, u) => u.flags, (p) => flagText(p.out("muxFlag", "Y"))),
  w("aoWB", "data", "aluout", "muxWB", [[1500, 805], [1476, 805], [1476, 868], [975, 868], [975, 812]], [1290, 868], pick("muxWB", 0, (u) => u.wb), input("muxWB", "ALUOut")),
  w("aoAddr", "address", "aluout", "muxAddr", [[1500, 805], [1476, 805], [1476, 1044], [336, 1044], [336, 256], [435, 256], [435, 302]], [880, 1044], pick("muxAddr", 1, addr), input("muxAddr", "ALUOut"), [1476, 868]),
  w("wbBank", "data", "muxWB", "bank", [[1055, 772], [1055, 700]], [1055, 738], (_, u) => u.wb, output("muxWB")),
  // ---- into the control unit
  w("irDec", "control", "ir", "decoder", [[670, 88], [735, 88]], [702, 88], (_, u) => u.decode, (p) => (p.held("IR") >> 10).toString(2).padStart(6, "0")),
  w("decCtl", "control", "decoder", "control", [[915, 88], [980, 88]], [947, 88], (_, u) => u.decode, (p) => p.instruction),
  w("irBank", "control", "ir", "bank", [[560, 136], [560, 212], [1000, 212], [1000, 300]], [790, 212], (_, u) => u.decode || u.wb,
    (p) => `Rd=${p.held("IR") >> 7 & 7}`),
  w("flagCtl", "control", "flags", "control", [[1690, 988], [1840, 988], [1840, 218], [1425, 218], [1425, 190]], [1840, 640],
    (p) => p.state === "EXECUTE" && /^J(?!MP)/.test(p.instruction), (p) => flagText(p.held("FLAGS"))),
  w("trapIrq", "control", "trap", "interrupt", [[1710, 115], [1732, 115]], [0, 0], (p) => p.sig("TrapReq") === 1, () => ""),
  w("devIrq", "control", "devices", "interrupt", [[590, 686], [606, 686], [606, 1036], [1831, 1036], [1831, 190]], [1300, 1036], (p) => p.out("interrupt", "Take") === 1, () => "ask"),
  w("trapVec", "control", "interrupt", "vec", [[1838, 115], [1852, 115], [1852, 1056], [12, 1056], [12, 1000], [60, 1000]], [1100, 1056],
    (p) => p.sig("EnterTrap") === 1, (p) => p.out("interrupt", "VEC")),
  w("trapCtl", "control", "interrupt", "control", [[1784, 190], [1784, 208], [1495, 208], [1495, 115], [1460, 115]], [1620, 208], (p) => p.out("interrupt", "TrapReq") === 1, () => "trap"),
];

export function flagText(flags: number) {
  return ["Z", "C", "N", "V"].map((name, i) => (flags >> i & 1 ? name : "·")).join("");
}

/** An orthogonal route with the 45° corners of a real board. */
export function trace(points: [number, number][], corner = 9): string {
  let d = `M${points[0]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [p, q, r] = [points[i - 1], points[i], points[i + 1]];
    const size = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    const c = Math.min(corner, size(p, q) / 2, size(q, r) / 2);
    const toward = (a: number[]) => [q[0] + Math.sign(a[0] - q[0]) * c, q[1] + Math.sign(a[1] - q[1]) * c];
    d += ` L${toward(p)} L${toward(r)}`;
  }
  return `${d} L${points[points.length - 1]}`;
}

/** Order in which the active traces settle: each starts when everything feeding it has arrived. */
export function settleOrder(active: Wire[]): Map<string, number> {
  const order = new Map(active.map((wire) => [wire.id, 0]));
  const combinational = (id: string) => { const k = COMPONENT.get(id)!.kind; return k !== "register" && k !== "ir" && k !== "bank"; };
  for (let pass = 0; pass < active.length; pass++) {
    let moved = false;
    for (const wire of active) {
      if (!combinational(wire.from)) continue;
      const need = Math.max(-1, ...active.filter((v) => v.to === wire.from).map((v) => order.get(v.id)!)) + 1;
      if (need > order.get(wire.id)!) { order.set(wire.id, need); moved = true; }
    }
    if (!moved) break;
  }
  return order;
}
