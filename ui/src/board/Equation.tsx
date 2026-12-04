import type { Circuit } from "../hardware";
import { wire } from "./levels";

export interface Token { text: string; value: number | null }

/** Splits an equation into signal names with their live values, and operators. */
export function tokens(c: Circuit, values: number[] | null, text: string): Token[] {
  return (text.match(/[\p{L}\p{N}_']+|[^\p{L}\p{N}_']+/gu) ?? []).map((part) => {
    const node = /^[\p{L}\p{N}_']+$/u.test(part) ? wire(c, part) : -1;
    return { text: part, value: node < 0 || !values ? null : values[node] };
  });
}

/** The named steps an equation uses, each with its own equation, nearest first. */
export function definitions(c: Circuit, text: string): [string, string][] {
  const terms = new Map(c.terms);
  const found = new Map<string, string>();
  const visit = (t: string) => {
    for (const name of t.match(/[\p{L}\p{N}_]+/gu) ?? []) {
      const meaning = terms.get(name);
      if (meaning && !found.has(name) && !/Q\d/.test(meaning)) { found.set(name, meaning); visit(meaning); }
    }
  };
  visit(text);
  return [...found];
}

const tone = (t: Token) => (t.value === null ? "op" : t.value ? "one" : "nought");
const nameTone = (c: Circuit, values: number[] | null, name: string) => (values?.[wire(c, name)] ? "name one" : "name");

/** An equation in a drawing, wrapped to a number of characters. */
export function EquationText({ c, values, name, text, x, y, size, width }: {
  c: Circuit; values: number[] | null; name: string; text: string; x: number; y: number; size: number; width: number;
}) {
  const lines: Token[][] = [[]];
  let used = name.length + 3;
  for (const t of tokens(c, values, text)) {
    if (used + t.text.length > width) { lines.push([]); used = 3; }
    lines.at(-1)!.push(t);
    used += t.text.length;
  }
  return (
    <text className="equation" x={x} y={y} fontSize={size}>
      <tspan className={nameTone(c, values, name)}>{name}</tspan><tspan className="op"> = </tspan>
      {lines.map((line, i) => (
        <tspan key={i} {...(i ? { x: x + size * 1.2, dy: size * 1.35 } : {})}>
          {line.map((t, k) => <tspan key={k} className={tone(t)}>{t.text}</tspan>)}
        </tspan>
      ))}
    </text>
  );
}

/** The same in the inspector. */
export function EquationLine({ c, values, name, text }: { c: Circuit; values: number[] | null; name: string; text: string }) {
  return (
    <p className="equation">
      <b className={nameTone(c, values, name)}>{name}</b> = {tokens(c, values, text).map((t, i) => <span key={i} className={tone(t)}>{t.text}</span>)}
    </p>
  );
}
