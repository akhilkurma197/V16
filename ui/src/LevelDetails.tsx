// The inspector's page for a level deeper than the part itself.
import { useEffect, useState } from "react";
import { api, hex } from "./api";
import { EquationLine } from "./board/Equation";
import { levelOf } from "./board/levels";
import { writeEnable } from "./board/Storage";
import type { Live } from "./board/useSettling";
import { Coverage, StuckAt, type Bench } from "./Faults";
import { bitOf, type Circuit, type GateType, type Model, type Probe } from "./hardware";

const ABOUT: Record<string, string> = {
  "alu.adder": "Sixteen full adders in a chain. Each one needs the carry of the one to its right, so a long carry arrives last. The slider under the drawing shows the carry moving, one gate delay at a time.",
  "alu.pg": "For each bit, P says that a carry would pass through and G that a carry begins here. All sixteen pairs are ready after one gate delay.",
  "alu.groups": "Carries into each group of four, worked out directly from P and G instead of waiting for the carry to walk through the bits.",
  "alu.group": "Four sums. Each carry inside the group is a short expression of P, G and the carry into the group.",
  "alu.lookahead": "Carry-lookahead: more gates than a chain, so that no carry has to wait for all the bits to its right.",
  "alu.own": "Sixteen copies of the full adder you drew, with each carry going to the next. If it is wrong, wires that differ from a correct adder are red.",
  "alu.fa": "This is the circuit you drew, at work inside the ALU.",
  "alu.invert": "One XOR gate for each bit of B. When Sub is 1 every bit is inverted, and Sub also enters the first full adder as a carry. Together that adds −B, so one adder both adds and subtracts.",
  "alu.logic": "AND, OR, XOR and NOT of the two operands, one gate per bit. All four are always calculated. The result multiplexer ignores the three that were not asked for.",
  "alu.shl": "Four rows of multiplexers shift by 8, 4, 2 and 1. The low four bits of B turn each row on or off, so any distance from 0 to 15 takes the same time.",
  "alu.shr": "The same four rows as the left shifter, moving bits toward bit 0. Zeros enter from the left.",
  "alu.result": "Chooses one of eight possible results for each bit. AluS is decoded to one line, that line opens its AND gates, and OR gates join the columns.",
  "alu.flags": "Looks at the result. Z is the NOR of all sixteen bits, N is bit 15, C is the carry or borrow, and V says the signed result did not fit.",
  fa: "A full adder adds three bits: A, B and the carry from the right. P (propagate) is 1 when exactly one operand is 1. G (generate) is 1 when both are.",
  ha: "A half adder adds one bit and the carry from the right.",
  bit: "One bit of the multiplexer. Each input meets its select line in an AND gate, and OR gates join them. Only the selected input can reach the output.",
  decode: "Turns the select number into one line for each input. Exactly one line is 1.",
  operation: "The low three opcode bits raise one of eight lines.",
  group: "The high three opcode bits raise one of eight lines.",
  lines: "Each instruction line is the AND of one operation line and one group line.",
  state: "The four state bits raise one line for the state the CPU is in.",
  conditions: "One gate circuit for each thing that can go wrong.",
  encoder: "Several faults can appear at once. The encoder lets only the most important one set the vector number.",
  branch: "Tests the flag each conditional jump asks for.",
  gating: "While memory or the multiplier is busy, or a trap begins, these gates hold the write signals at 0.",
  writes: "Every signal that lets a register store on the clock edge.",
  next: "Works out the state the CPU enters on the next clock edge.",
  bank: "Loaded by the write decoder on the clock edge, and read by three multiplexers all the time.",
};

const SIGN: Partial<Record<GateType, [string, string]>> = {
  AND: ["·", ""], OR: ["+", ""], XOR: ["⊕", ""], NAND: ["·", "¬"], NOR: ["+", "¬"], XNOR: ["⊕", "¬"], NOT: ["", "¬"], BUF: ["", ""],
};

/** The expression a gate calculates, written out until it reaches named wires. */
function expression(c: Circuit, node: number, parent = ""): string {
  const [type, a, b, , label] = c.nodes[node];
  if (parent && label) return label;
  const [sign, not] = SIGN[type] ?? ["", ""];
  if (a < 0) return label || type;
  const one = (n: number) => expression(c, n, sign || "¬");
  if (!sign) return not + one(a);
  const body = `${one(a)}${sign}${one(b)}`;
  // Chains of one operator need no brackets, and AND binds tighter than OR.
  return not ? `¬(${body})` : !parent || parent === sign || (parent === "+" && sign === "·") ? body : `(${body})`;
}

interface Props { model: Model; probe: Probe | null; live: Live; level: string; bench: Bench }

export function LevelDetails({ model, probe, live, level, bench }: Props) {
  const [kind, part, number] = level.split(":");
  const { title, source } = levelOf(model, level);
  if (kind === "r" || kind === "f") return <Stored {...{ model, probe, title, bench, register: part, bit: kind === "f" ? Number(number) : null }} />;
  const c = model.circuit(part), g = Number(number), v = live.values(part);
  const name = c.groups[g].name;
  const within = (n: number): boolean => n === g || (n > 0 && within(c.groups[n].parent));
  const gates = c.nodes.filter((n) => n[1] >= 0 && within(n[3])).length;
  const leaf = !c.groups.some((x) => x.parent === g);
  const shown = leaf ? c.nodes.flatMap((n, i) => (n[3] === g && n[1] >= 0 && n[4] ? [i] : [])).slice(0, 40) : [];
  const own = part === "alu" && model.structure.own_adder, plain = name.replace(/\d+$/, "");
  const about = part !== "alu" ? undefined
    : name === "adder" ? ABOUT[own ? "alu.own" : c.groups.some((x) => x.name === "pg") ? "alu.lookahead" : "alu.adder"]
    : plain === "fa" && own || plain === "group" ? ABOUT[`alu.${plain}`] : undefined;
  const adder = /^fa\d/.test(name) ? own ? "full_adder_installed" : "full_adder" : /^ha\d/.test(name) ? "half_adder" : null;
  return (
    <div className="inspector">
      <h2>{title}</h2>
      <p className={`source s${source[0]}`}>{source}, {gates} gates</p>
      <p>{about ?? ABOUT[`${part}.${name}`] ?? ABOUT[name.replace(/\d+$/, "")] ?? (g ? "" : `All ${gates} gates of this part, in groups. Choose a group to see its gates.`)}</p>
      {adder && <TruthTable circuit={adder} model={model} c={c} v={v} bit={Number(name.slice(2))} />}
      {shown.length > 0 && <>
        <h3>{shown.length > 1 ? "Equations" : "Equation"}</h3>
        {shown.map((i) => <EquationLine key={i} c={c} values={v} name={c.nodes[i][4]} text={expression(c, i)} />)}
        <p className="hint">Bright names are 1. Choose a gate in the drawing for its truth table, or to break its wire.</p>
      </>}
      {g === 0 && <Coverage model={model} part={part} bench={bench} />}
    </div>
  );
}

/** Every row comes from the gate simulator. The bright row is what the adder on the board sees. */
function TruthTable({ circuit, model, c, v, bit }: { circuit: string; model: Model; c: Circuit; v: number[] | null; bit: number }) {
  const table = model.circuits.get(circuit)!;
  const inputs = table.in.length;
  const [rows, setRows] = useState<number[][] | null>(null);
  useEffect(() => {
    let stale = false;
    const sets = Array.from({ length: 2 ** inputs }, (_, i) => Array.from({ length: inputs }, (_, k) => i >> (inputs - 1 - k) & 1));
    void api.settle({ circuit }, [sets[0], ...sets]).then((r) => {
      if (stale) return;
      const now = [...r.start];
      setRows(r.steps.map((step, i) => {
        for (const [, n, x] of step.changes) now[n] = x;
        return [...sets[i], ...table.out.map((port) => now[port.nodes[0]])];
      }));
    }).catch(() => {});
    return () => { stale = true; };
  }, [circuit, inputs, table]);
  // Match the inputs of this adder's own gates with the columns of the table.
  const at = (label: string) => c.nodes.findIndex((n) => n[4] === label);
  const own = circuit.startsWith("full_adder") ? [at(`A${bit}`), at(`B'${bit}`), bit ? at(`C${bit}`) : at("Sub")] : [];
  const seen = v && own.length && own.every((n) => n >= 0) ? own.reduce((sum, n) => sum * 2 + v[n], 0) : -1;
  return (
    <table className="truth">
      <thead><tr>{[...table.in, ...table.out].map((p) => <th key={p.name}>{p.name}</th>)}</tr></thead>
      <tbody>{rows?.map((row, i) => <tr key={i} className={i === seen ? "on" : ""}>{row.map((x, k) => <td key={k}>{k >= inputs ? <b>{x}</b> : x}</td>)}</tr>)}</tbody>
    </table>
  );
}

function Stored({ model, probe, title, register, bit, bench }: { bench: Bench; model: Model; probe: Probe | null; title: string; register: string; bit: number | null }) {
  const index = model.register(register);
  const text = (value: number) => (bit === null ? hex(value) : String(bitOf(value, bit)));
  return (
    <div className="inspector">
      <h2>{bit === null ? title : `${register} ${title.toLowerCase()}`}</h2>
      <p className={bit === null ? "source sR" : "source sG"}>{bit === null ? "Register transfer" : "Gate simulation, 7 gates"}</p>
      <p>{bit === null
        ? "Sixteen flip-flops share one clock and one write signal. Choose a bit to see the gates that remember it."
        : "A positive-edge D flip-flop made from NAND gates. Two pairs of gates hold each other in place, and that loop is the memory. The old bit and the new bit loaded into it here are the real ones."}</p>
      {probe && (
        <table className="facts"><tbody>
          <tr><th>Before the edge</th><td>{text(probe.cycle.before[index])}</td></tr>
          <tr><th>After the edge</th><td>{text(probe.cycle.after[index])}</td></tr>
          <tr className={writeEnable(probe, register) ? "on" : ""}><th>Write signal</th><td>{writeEnable(probe, register)}</td></tr>
        </tbody></table>
      )}
      {bit !== null && <>
        <h3>Break it</h3>
        <StuckAt bench={bench} part={-1} node={index * 16 + bit} name={`${register} bit ${bit}`} />
        <p className="hint">A bit that is stuck reads the same whatever was stored in it.</p>
      </>}
    </div>
  );
}
