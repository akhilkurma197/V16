import type { GateType } from "../hardware";
import { GATE } from "./levels";

const { w, h } = GATE;
const r = h / 2;
const BODY: Partial<Record<GateType, string>> = {
  AND: `M0 ${-r} H${w - r - 8} A${r} ${r} 0 0 1 ${w - r - 8} ${r} H0 Z`,
  OR: `M0 ${-r} Q${w * 0.62} ${-r} ${w - 8} 0 Q${w * 0.62} ${r} 0 ${r} Q12 0 0 ${-r} Z`,
  NOT: `M8 ${-r + 4} L${w - 16} 0 L8 ${r - 4} Z`,
};
const SHAPE: Partial<Record<GateType, string>> = {
  ...BODY, NAND: BODY.AND, NOR: BODY.OR, XOR: BODY.OR, XNOR: BODY.OR, BUF: BODY.NOT,
};
const INVERTS = new Set<GateType>(["NAND", "NOR", "XNOR", "NOT"]);

/** Standard gate symbol. Its left edge is at 0 and its output leaves at (GATE.w, 0). */
export function GateSymbol({ type }: { type: GateType }) {
  const pointed = type === "NOT" || type === "BUF";
  const tip = pointed ? w - 16 : w - 8;
  return (
    <>
      {pointed ? <path className="lead" d="M0 0 H8" /> : (type !== "AND" && type !== "NAND") && <path className="lead" d={`M0 -10 H7 M0 10 H7`} />}
      {(type === "XOR" || type === "XNOR") && <path className="lead" d={`M-6 ${-r} Q6 0 -6 ${r}`} />}
      <path className="lead" d={`M${tip} 0 H${w}`} />
      <path className="gate-body" d={SHAPE[type]} />
      {INVERTS.has(type) && <circle className="gate-body" cx={tip + 4} cy={0} r={4} />}
      <text className="gate-type" x={type === "AND" || type === "NAND" ? 6 : 13} y={4}>{pointed ? "" : type}</text>
    </>
  );
}
