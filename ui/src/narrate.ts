// Puts the trace into words. Every value comes from the hardware model or the engine.
import { decimal, hex, type Trace } from "./api";
import { bitOf, deviceOf, type Probe } from "./hardware";
import { usage } from "./board/layout";
import { flagText } from "./board/layout";

const VECTORS: Record<number, string> = {
  8: "Division by zero", 9: "Invalid opcode", 10: "Invalid memory access", 11: "Stack overflow", 12: "Stack underflow",
  13: "Device interrupt",
  14: "Front panel request",
};
const vectorName = (v: number) => VECTORS[v] ?? `Interrupt ${v}`;
const VERB = ["", "AND", "OR", "XOR", "NOT", "shifted left", "shifted right"];

/** What the machine is doing in this clock cycle. */
export function narrate(p: Probe): string {
  const { cycle: c, edge } = p;
  const u = usage(p), op = p.instruction, state = p.state;
  const rd = `R${p.held("IR") >> 7 & 7}`;
  const when = edge ? "The clock edge has" : "On the clock edge it";
  if (c.wait) {
    return state === "EXECUTE"
      ? `The ${op === "MUL" ? "multiplier" : "divider"} is working. Nothing is stored for ${c.repeat} clock ${c.repeat === 1 ? "cycle" : "cycles"}.`
      : c.outcome === 3 ? "The device needs one more clock cycle. The control unit waits with every write signal at 0."
      : `Memory is not ready. The control unit waits ${c.repeat} clock ${c.repeat === 1 ? "cycle" : "cycles"} with every write signal at 0.`;
  }
  const trapping = p.sig("TrapReq")
    ? `${vectorName(p.out("trap", "VEC"))}. ${p.sig("EnterTrap") ? "The instruction stores nothing; the trap begins instead." : "There is no usable handler, so the CPU stops."}` : "";
  switch (state) {
    case "FETCH":
      if (p.out("interrupt", "Take")) {
        const who = ["keyboard", "timer", "sound", "panel"].filter((_, i) => bitOf(p.in("interrupt", "Ask") & p.in("interrupt", "Enable"), i)).join(" and ");
        return `The ${who} device asks for attention. The word just read is dropped. The processor goes to vector ${p.out("interrupt", "VEC")} instead, and comes back to ${hex(p.held("PC"))} later.`;
      }
      if (p.sig("PendSet")) return `PC holds ${hex(c.address)}, where there is no instruction. The error is raised in EXECUTE.`;
      return edge ? `The clock edge has stored ${hex(c.data)} in IR, and NPC now points at ${hex(p.reg("NPC"))}.`
        : `PC sends address ${hex(c.address)}. Memory answers with ${hex(c.data)}, which waits at the input of IR.`;
    case "DECODE":
      return op === "ILLEGAL" ? "No instruction uses this opcode, so the ILLEGAL line is 1."
        : `Opcode ${(p.held("IR") >> 10).toString(2).padStart(6, "0")} raises the ${op} line. The register fields already select what is read.`;
    case "FETCH2":
      return trapping || (edge ? `The clock edge has stored ${hex(c.data)} in EXT.` : `The second word is at ${hex(c.address)}. Memory answers with ${hex(c.data)} (${decimal(c.data)}) for EXT.`);
    case "EXECUTE": {
      if (trapping) return trapping;
      const a = p.in("alu", "A"), b = p.in("alu", "B"), r = p.out("alu", "R"), select = p.sig("AluS");
      if (op === "LOAD" || op === "STORE") return `The adder works out the address: ${hex(a)} + ${hex(b)} = ${hex(r)}. ${when} ${edge ? "stored it in ALUOut" : "enters ALUOut"}.`;
      if (u.alu) {
        const sum = select === 0 ? `${decimal(a)} ${p.sig("Sub") ? "−" : "+"} ${decimal(b)} = ${decimal(r)}`
          : select === 7 ? `${op} gives ${decimal(r)}`
          : select === 4 ? `NOT ${hex(a)} = ${hex(r)}`
          : select >= 5 ? `${hex(a)} ${VERB[select]} by ${b & 15} = ${hex(r)}`
          : `${hex(a)} ${VERB[select]} ${hex(b)} = ${hex(r)}`;
        const raised = flagText(p.out("alu", "F")).replaceAll("·", "");
        const flags = raised ? `flag${raised.length > 1 ? "s" : ""} ${raised.split("").join(" and ")} set` : "all four flags clear";
        return `${sum}. ${op === "CMP" ? `The result is dropped and only the flags are kept, with ${flags}.` : `${when} ${edge ? "stored the result in ALUOut" : "enters ALUOut"}, with ${flags}.`}`;
      }
      if (op === "JMP") return `PC ${edge ? "now holds" : "will take"} the target ${hex(p.held("EXT"))}.`;
      if (op[0] === "J") return `${op}: the condition is ${p.sig("Taken") ? "true" : "false"}, so PC ${edge ? "has taken" : "takes"} ${p.sig("Taken") ? `the target ${hex(p.held("EXT"))}` : "the next address"}.`;
      if (op === "PUSH" || op === "CALL") return `SP moves down by 2 to ${hex(p.out("spStep", "Y"))} to make room on the stack.`;
      if (op === "HALT") return "HALT: the state machine enters HALTED and stays there.";
      if (op === "NOP") return "NOP: nothing happens except that PC moves on.";
      if (op === "MOV" || op === "LOADI") return "Nothing to calculate. The value is already waiting at the write-back multiplexer.";
      return `${op}: the stack pointer already holds the address it needs.`;
    }
    case "MEMORY": case "MEMORY2": {
      const there = deviceOf(p);
      if (there && there.chip !== "nothing") {
        const place = /^[A-Z]/.test(there.register) ? `${there.register} in ${there.chip}` : `${there.chip}, ${there.register}`;
        return u.write ? `The address decoder sends ${hex(c.address)} to ${place}. The device ${edge ? "has stored" : "will store"} ${decimal(c.data)}.`
          : `The address decoder sends ${hex(c.address)} to ${place}. It answers with ${hex(c.data)}, which ${edge ? "is now in MDR" : "enters MDR on the clock edge"}.`;
      }
      const stack = p.sig("AddrSrc") === 2 ? "The stack at" : "Memory at";
      if (u.write) return `${op === "CALL" ? `The return address ${hex(c.data)}` : decimal(c.data)} ${edge ? "has been" : "will be"} written to ${hex(c.address)}${op === "CALL" ? `, and PC ${edge ? "has taken" : "takes"} the target ${hex(p.held("EXT"))}` : ""}.`;
      const where = state === "MEMORY2" ? "FLAGS" : op === "RET" || op === "IRET" ? "PC" : "MDR";
      return `${stack} ${hex(c.address)} returns ${hex(c.data)}. ${when} ${edge ? `stored it in ${where}` : `enters ${where}`}.`;
    }
    case "WRITEBACK": {
      const value = decimal(p.out("muxWB", "Y"));
      return edge ? `The clock edge has stored ${value} in ${rd}, and PC now points at ${hex(p.reg("PC"))}.`
        : `${value} waits at the input of ${rd}. RegWrite is 1, but ${rd} changes only on the clock edge.`;
    }
    case "TRAP1": return `FLAGS are saved on the stack at ${hex(c.address)}.`;
    case "TRAP2": return `The return address ${hex(c.data)} is saved on the stack at ${hex(c.address)}.`;
    case "TRAP3": return `The vector table at ${hex(c.address)} gives the handler's address, ${hex(c.data)}, for PC.`;
  }
  return "";
}

/** One-line summary of what an instruction changed. */
export function effect(trace: Trace): string {
  const parts: string[] = [];
  for (const e of trace.events) {
    if (e.kind === "reg_write") parts.push(`R${e.a} = ${decimal(e.b)}`);
    else if (e.kind === "mem_write") parts.push(`[${hex(e.a)}] = ${decimal(e.b)}`);
    else if (e.kind === "trap") parts.push(vectorName(e.a));
    else if (e.kind === "branch") parts.push(e.a ? "taken" : "not taken");
    else if (e.kind === "flags") parts.push(`flags ${["Z", "C", "N", "V"].filter((_, i) => (e.b >> i) & 1).join("") || "clear"}`);
    else if (e.kind === "pc" && e.c >= 2) parts.push(`to ${hex(e.b)}`);
    else if (e.kind === "halt") parts.push("stop");
  }
  return parts.join(", ");
}
