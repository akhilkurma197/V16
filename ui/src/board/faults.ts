// Broken wires: what they are called, where they are, and what they do wrong.
import { bitOf, type Cycle, type Fault, type HardwareStep, type Model, type Probe } from "../hardware";
import { COMPONENTS } from "./layout";

const bitName = (model: Model, node: number) => [model.structure.registers[node >> 4], node & 15] as const;

/** The wire as it is called in the drawings: "S3", or the kind and number of a gate without a name. */
export function wireName(model: Model, part: number, node: number): string {
  if (part < 0) { const [register, bit] = bitName(model, node); return `${register} bit ${bit}`; }
  const c = model.circuit(model.structure.parts[part].name), [type, , , , label] = c.nodes[node];
  // Control signals are known by the name of the port, which a gate of another name may drive.
  const port = c.out.find((o) => o.nodes.includes(node));
  return label || (port ? `${port.name}${port.nodes.length > 1 ? port.nodes.indexOf(node) : ""}` : `${type} gate ${node}`);
}

/** The component on the board that has the wire inside. */
export function componentOf(model: Model, part: number, node: number): string {
  if (part >= 0) {
    const name = model.structure.parts[part].name;
    return COMPONENTS.find((c) => c.part === name)?.id ?? (name.startsWith("read") ? "bank" : "control");
  }
  const [register] = bitName(model, node);
  return COMPONENTS.find((c) => c.reg === register)?.id ?? (/^R\d$/.test(register) ? "bank" : "control");
}

export function faultName(model: Model, [part, node, value]: Fault): string {
  const where = part < 0 ? "" : `${COMPONENTS.find((c) => c.id === componentOf(model, part, node))!.name}: `;
  return `${where}${wireName(model, part, node)} stuck at ${value ? 1 : 0}`;
}

/** The levels to enter to see the wire. */
export function pathTo(model: Model, part: number, node: number): string[] {
  const id = componentOf(model, part, node), outer = id === "bank" || id === "control" ? [id] : [];
  if (part < 0) {
    const [register, bit] = bitName(model, node);
    return id === "control" ? [id, id] : [id, ...outer, `r:${register}`, `f:${register}:${bit}`];
  }
  const name = model.structure.parts[part].name, c = model.circuit(name), levels: string[] = [];
  for (let g = c.nodes[node][3]; g > 0; g = c.groups[g].parent) levels.unshift(`g:${name}:${g}`);
  return [id, ...outer, `g:${name}:0`, ...levels];
}

/** What a healthy board does in the same clock cycle, or null once the two have parted. */
export function healthyCycle(model: Model, step: HardwareStep, index: number): Cycle | null {
  const twin = step.healthy?.[index], state = model.register("STATE");
  return twin && twin.before[state] === step.cycles[index].before[state] ? twin : null;
}

/** Is this register different from that of a healthy board? */
export const wrongRegister = (p: Probe | null, healthy: Probe | null, name: string) =>
  Boolean(p && healthy && p.reg(name) !== healthy.reg(name));

/** Does anything inside this level carry a wrong value, and is the broken wire in it? */
export function marksOf(model: Model, key: string, faults: Fault[], wrong: (part: string) => Set<number> | null, p: Probe | null, healthy: Probe | null): { wrong: boolean; stuck: boolean } {
  if (!faults.length && !healthy) return { wrong: false, stuck: false };
  const [kind, part, number] = key.split(":");
  if (kind === "r" || kind === "f") {
    const register = model.register(part), bit = kind === "f" ? Number(number) : -1;
    const change = p && healthy ? p.reg(part) ^ healthy.reg(part) : 0;
    return {
      wrong: bit < 0 ? change !== 0 : bitOf(change, bit) === 1,
      stuck: faults.some(([q, n]) => q < 0 && n >> 4 === register && (bit < 0 || (n & 15) === bit)),
    };
  }
  if (kind !== "g") return { wrong: false, stuck: false };
  const c = model.circuit(part), group = Number(number), index = model.partIndex.get(part)!;
  const within = (n: number) => {
    let g = c.nodes[n][3];
    while (g > 0 && g !== group) g = c.groups[g].parent;
    return g === group || group === 0;
  };
  return {
    wrong: [...wrong(part) ?? []].some((n) => c.nodes[n][1] >= 0 && within(n)),
    stuck: faults.some(([q, n]) => q === index && within(n)),
  };
}
