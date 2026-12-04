// Inside the control unit: opcode bits, decoder lines, state, signals and their equations.
import { bits } from "../api";
import { SIGNALS, bitOf, signalText } from "../hardware";
import { EquationText, definitions } from "./Equation";
import type { ViewProps } from "./Level";

const LARGE = { size: 24, width: 105 }, SMALL = { size: 18, width: 136 };
const height = (f: typeof LARGE, length: number) => Math.ceil(length / f.width) * f.size * 1.35;

export function ControlView({ level, ctx, block }: ViewProps) {
  const { model, probe: p } = ctx;
  const lines = p ? p.out("decoder", "I") : 0, flags = p?.held("FLAGS") ?? 0;
  const state = p?.state ?? "", next = p ? model.structure.states[p.sig("NS")] : "";
  const chosen = ctx.selection?.kind === "signal" ? ctx.selection.name : "RegWrite";
  const info = SIGNALS.find((s) => s.name === chosen)!;
  const c = model.circuit(info.part);
  const v = ctx.live.values(info.part);
  const equations = c.out.find((o) => o.name === chosen)!.equations;
  const steps = [...new Map(equations.flatMap((e) => definitions(c, e)))];
  const used = new Set([...equations, ...steps.map((s) => s[1])].join(" ").match(/\w+/g));

  let y = 726;
  const row = (f: typeof LARGE, name: string, text: string) => {
    const at = y;
    y += height(f, name.length + 3 + text.length);
    return <EquationText key={name} c={c} values={v} name={name} text={text} x={f === LARGE ? 36 : 60} y={at} size={f.size} width={f.width} />;
  };
  return (
    <>
      <text className="heading" x={36} y={42}>Opcode</text>
      {bits(p ? p.held("IR") >> 10 : 0, 6).map((b, i) => (
        <g key={i} transform={`translate(${150 + i * 46} 14)`} className={b ? "flag on" : "flag"}>
          <rect width={38} height={38} rx={4} /><text className="mid" x={19} y={27}>{b}</text>
        </g>
      ))}
      <text className="heading" x={36} y={96}>Decoder: one line for each instruction</text>
      {model.instructions.map((name, i) => (
        <g key={name} transform={`translate(${36 + (i % 5) * 100} ${110 + Math.floor(i / 5) * 46})`}
           className={`lamp ${bitOf(lines, i) ? "on" : ""} ${used.has(name) ? "used" : ""}`}>
          <rect width={92} height={38} rx={3} /><text x={46} y={25}>{name}</text>
        </g>
      ))}
      <text className="heading" x={36} y={468}>{p ? `State: ${state}, then ${next}` : "State"}</text>
      {model.structure.states.map((name, i) => (
        <g key={name} transform={`translate(${36 + (i % 4) * 125} ${484 + Math.floor(i / 4) * 46})`}
           className={`lamp ${name === state ? "on" : ""} ${name === next && name !== state ? "next" : ""} ${used.has(name) ? "used" : ""}`}>
          <rect width={117} height={38} rx={3} /><text x={58} y={25}>{name}</text>
        </g>
      ))}
      <text className="heading" x={36} y={656}>Flags tested by jumps</text>
      {["Z", "C", "N", "V"].map((name, i) => (
        <g key={name} transform={`translate(${290 + i * 62} 630)`} className={flags >> i & 1 ? "flag on" : "flag"}>
          <rect width={54} height={38} rx={4} /><text className="mid" x={27} y={27}>{name}</text>
        </g>
      ))}
      <path className="bus control on" d="M540 270 H592 M540 552 H566 V270" />
      <text className="heading" x={600} y={84}>Control signals. Choose one to see its equation</text>
      {SIGNALS.map((s, i) => {
        const value = p ? p.sig(s.name) : 0;
        return (
          <g key={s.name} transform={`translate(${600 + (i % 4) * 243} ${132 + Math.floor(i / 4) * 84})`} role="button" aria-label={`Signal ${s.name}`}
             className={`signal ${value ? "on" : ""} ${s.name === chosen ? "chosen" : ""}`}
             onClick={(e) => { e.stopPropagation(); ctx.select({ kind: "signal", name: s.name }); }}>
            <rect width={233} height={74} rx={4} />
            <text className="signal-name" x={14} y={31}>{s.name}</text><text className="signal-value" x={14} y={60}>{p ? signalText(s, value) : ""}</text>
          </g>
        );
      })}
      <path className="rule" d="M36 686 H1564" />
      {equations.map((e, i) => row(LARGE, equations.length > 1 ? `${chosen}${i}` : chosen, e))}
      {steps.map(([name, text]) => y < 930 && row(SMALL, name, text))}
      {level.places.map((place) => block(place, <>
        <text className="block-title small" x={14} y={36}>{place.title}</text>
        <text className="block-note" x={14} y={64}>{model.circuit(place.key.split(":")[1]).gates} gates</text>
      </>))}
    </>
  );
}
