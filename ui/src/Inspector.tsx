import { decimal, hex } from "./api";
import { EquationLine, definitions } from "./board/Equation";
import { COMPONENT, COMPONENTS } from "./board/layout";
import type { Selection } from "./board/Level";
import { writeEnable } from "./board/Storage";
import type { Live } from "./board/useSettling";
import { LevelDetails } from "./LevelDetails";
import { Address } from "./computer/Devices";
import { Coverage, StuckAt, type Bench } from "./Faults";
import { wireName } from "./board/faults";
import { SIGNALS, deviceOf, signalText, type GateType, type Model, type Probe } from "./hardware";

/** Definition of each gate: its output for inputs 00, 01, 10 and 11, or 0 and 1. */
const TRUTH: Partial<Record<GateType, string>> = {
  AND: "0001", OR: "0111", XOR: "0110", NAND: "1110", NOR: "1000", XNOR: "1001", NOT: "10", BUF: "01",
};
const OPERATOR: Partial<Record<GateType, string>> = { AND: "·", OR: "+", XOR: "⊕", NAND: "·", NOR: "+", XNOR: "⊕" };
const PORT: Record<string, string> = { Zero: "0", One: "1", Count: "shift count", Vector: "VEC × 2", Fetch: "fetch address" };

interface Props { path: string[]; model: Model; probe: Probe | null; live: Live; selection: Selection | null; select: (s: Selection) => void; bench: Bench }

export function Inspector({ path, model, probe, live, selection, select, bench }: Props) {
  if (selection?.kind === "gate") return <GateDetails {...{ model, live, selection, bench }} />;
  if (selection?.kind === "signal") return <SignalDetails {...{ model, probe, live, select, bench }} name={selection.name} />;
  if (path.length > 2) return <LevelDetails {...{ model, probe, live, bench }} level={path.at(-1)!} />;
  if (!selection) {
    return (
      <div className="inspector">
        <p className="lead">Choose a part on the board to enter it. Press Escape to come back out.</p>
        <p className="hint">Wheel to zoom, drag to move, double-click to fit the view.</p>
        <h3>Signals in this cycle</h3>
        {probe ? <SignalList model={model} probe={probe} select={select} names={SIGNALS.filter((s) => probe.sig(s.name)).map((s) => s.name)} />
          : <p className="hint">Step the clock to see which control signals are on.</p>}
      </div>
    );
  }
  const c = COMPONENT.get(selection.id)!;
  const signals = SIGNALS.filter((s) => s.target === c.id).map((s) => s.name);
  return (
    <div className="inspector">
      <h2>{c.kind === "mux" && c.name.length === 1 ? `ALU input ${c.name}` : c.name === "+2" ? "PC incrementer" : c.name === "±2" ? "Stack pointer adder" : c.name} <span className="silk-code">{c.code}</span></h2>
      <p className={`source s${c.source[0]}`}>{c.source}{c.part && c.kind !== "bank" && `, ${model.circuit(c.part).gates} gates`}</p>
      <p>{c.about}</p>
      {probe && c.reg && (
        <table className="facts"><tbody>
          <tr><th>Holds</th><td>{hex(probe.reg(c.reg))}</td><td>{decimal(probe.reg(c.reg))}</td></tr>
          <tr><th>After the edge</th><td>{hex(probe.cycle.after[model.register(c.reg)])}</td><td>{writeEnable(probe, c.reg) ? "stored" : "unchanged"}</td></tr>
        </tbody></table>
      )}
      {probe && c.choices && (
        <table className="facts"><thead><tr><th>Input</th><th>Value</th><th /></tr></thead><tbody>
          {c.choices.map((port, i) => {
            const on = probe.in(c.id, "Sel") === i;
            return <tr key={port} className={on ? "on" : ""}><th>{i}  {PORT[port] ?? port}</th><td>{hex(probe.in(c.id, port))}</td><td>{on ? "selected" : ""}</td></tr>;
          })}
        </tbody></table>
      )}
      {probe && c.part && !c.choices && c.kind !== "bank" && c.kind !== "unit" && (
        <table className="facts"><tbody>
          {model.circuit(c.part).in.map((port) => <tr key={port.name}><th>in {port.name}</th><td>{value(probe.in(c.part!, port.name), port.nodes.length)}</td></tr>)}
          {model.circuit(c.part).out.map((port) => <tr key={port.name} className="on"><th>out {port.name}</th><td>{value(probe.out(c.part!, port.name), port.nodes.length)}</td></tr>)}
        </tbody></table>
      )}
      {probe && (c.id === "address" || c.id === "devices") && <Access probe={probe} />}
      {probe && c.id === "interrupt" && (
        <table className="facts"><thead><tr><th>Device</th><th>Asks</th><th>Allowed</th></tr></thead><tbody>
          {["Keyboard", "Timer", "Sound", "Front panel"].map((name, i) => {
            const ask = probe.in("interrupt", "Ask") >> i & 1, may = probe.in("interrupt", "Enable") >> i & 1;
            return <tr key={name} className={ask && may ? "on" : ""}><th>{name}</th><td>{ask}</td><td>{may}</td></tr>;
          })}
          <tr><th>One is being handled</th><td>{probe.in("interrupt", "Busy")}</td><td /></tr>
          <tr className={probe.out("interrupt", "Take") ? "on" : ""}><th>Take it now</th><td>{probe.out("interrupt", "Take")}</td><td /></tr>
        </tbody></table>
      )}
      {signals.length > 0 && <><h3>Controlled by</h3><SignalList model={model} probe={probe} select={select} names={signals} /></>}
      {c.id === "control" && <><h3>Signals that are on</h3>{probe && <SignalList model={model} probe={probe} select={select} names={SIGNALS.filter((s) => probe.sig(s.name)).map((s) => s.name)} />}</>}
      {c.part && c.kind !== "bank" && <Coverage model={model} part={c.part} bench={bench} />}
    </div>
  );
}

/** How the gates of the address decoder used the address of this cycle. */
function Access({ probe }: { probe: Probe }) {
  const there = deviceOf(probe);
  if (!there) return <p className="hint">{probe.out("address", "RAM") ? `Address ${hex(probe.cycle.address)} does not begin with 1111, so this access goes to main memory.` : "No data access in this cycle. Step to the MEMORY state of a LOAD or STORE."}</p>;
  return (
    <>
      <h3>Address {hex(probe.cycle.address)}</h3>
      <Address unit={there.chip} address={probe.cycle.address} />
      <table className="facts"><tbody>
        <tr className="on"><th>Device</th><td>{there.chip}</td></tr>
        <tr><th>Inside it</th><td>{there.register}</td></tr>
        <tr><th>{probe.cycle.access === 2 ? "Stores" : "Answers"}</th><td>{hex(probe.cycle.data)}</td></tr>
      </tbody></table>
    </>
  );
}

const value = (v: number, width: number) => (width === 16 ? hex(v) : v.toString(2).padStart(width, "0"));

function SignalList({ model, probe, names, select }: { model: Model; probe: Probe | null; names: string[]; select: Props["select"] }) {
  if (!names.length) return <p className="hint">None.</p>;
  return (
    <ul className="signals">
      {names.map((name) => {
        const info = SIGNALS.find((s) => s.name === name)!;
        const v = probe?.sig(name) ?? 0;
        const target = COMPONENTS.find((c) => c.id === info.target)!;
        return (
          <li key={name}><button className={v ? "on" : ""} onClick={() => select({ kind: "signal", name })} title={info.about}>
            <b>{name}</b><span>{probe && model ? signalText(info, v) : ""}</span><em>{target.code}</em>
          </button></li>
        );
      })}
    </ul>
  );
}

function SignalDetails({ model, probe, live, name, select, bench }: Omit<Props, "selection" | "path"> & { name: string }) {
  const info = SIGNALS.find((s) => s.name === name)!;
  const c = model.circuit(info.part), v = live.values(info.part);
  const port = c.out.find((o) => o.name === name)!, equations = port.equations;
  const target = COMPONENT.get(info.target)!;
  return (
    <div className="inspector">
      <h2>{name}</h2>
      <p className="source sG">Gate simulation</p>
      <p>{info.about}.</p>
      <table className="facts"><tbody>
        <tr className={probe?.sig(name) ? "on" : ""}><th>Now</th><td>{probe ? signalText(info, probe.sig(name)) : ""}</td></tr>
        <tr><th>Goes to</th><td><button className="link" onClick={() => select({ kind: "component", id: target.id })}>{target.name} {target.code}</button></td></tr>
      </tbody></table>
      <h3>{equations.length > 1 ? "Equations, one for each bit" : "Equation"}</h3>
      {equations.map((e, i) => <EquationLine key={i} c={c} values={v} name={equations.length > 1 ? `${name}${i}` : name} text={e} />)}
      {[...new Map(equations.flatMap((e) => definitions(c, e)))].map(([n, text]) => <EquationLine key={n} c={c} values={v} name={n} text={text} />)}
      <p className="hint">Bright names are 1. · is AND, + is OR, ⊕ is XOR, ¬ is NOT.</p>
      <h3>Break it</h3>
      {port.nodes.map((node, i) => <StuckAt key={node} bench={bench} part={model.partIndex.get(info.part)!} node={node} name={port.nodes.length > 1 ? `${name}${i}` : name} />)}
    </div>
  );
}

function GateDetails({ model, live, selection, bench }: { model: Model; live: Live; selection: { part: string; node: number }; bench: Bench }) {
  const c = model.circuit(selection.part);
  const [type, a, b, , label, depth] = c.nodes[selection.node];
  const v = live.values(selection.part);
  const index = model.partIndex.get(selection.part)!, stuck = bench.faults.find((f) => f[0] === index && f[1] === selection.node);
  const name = (n: number) => c.nodes[n][4] || `${c.nodes[n][0]} gate ${n}`;
  const table = TRUTH[type] ?? "", two = table.length === 4;
  const row = v ? (two ? v[a] * 2 + v[b] : v[a]) : -1;
  return (
    <div className="inspector">
      <h2>{type} gate{label && ` ${label}`}</h2>
      <p className="source sG">Gate simulation</p>
      <p className="equation"><b>{label || "output"}</b> = {type === "NAND" || type === "NOR" || type === "XNOR" ? "¬(" : type === "NOT" ? "¬" : ""}{name(a)}{two && ` ${OPERATOR[type]} ${name(b)}`}{type === "NAND" || type === "NOR" || type === "XNOR" ? ")" : ""}</p>
      <table className="truth">
        <thead><tr><th>{name(a)}</th>{two && <th>{name(b)}</th>}<th>{label || "out"}</th></tr></thead>
        <tbody>{[...table].map((out, i) => (
          <tr key={i} className={i === row ? "on" : ""}>{two && <td>{i >> 1}</td>}<td>{i & 1}</td><td><b>{out}</b></td></tr>
        ))}</tbody>
      </table>
      <p className="hint">The bright row is what this gate sees now.</p>
      <p>Up to {depth} {depth === 1 ? "gate" : "gates"} from an input of this part, so it can take that many gate delays to settle.</p>
      <h3>Break it</h3>
      <StuckAt bench={bench} part={index} node={selection.node} name={`Wire ${wireName(model, index, selection.node)}`} />
      <p className="hint">{stuck ? `The gate still works, but its output wire is held at ${stuck[2] ? 1 : 0}. Red wires differ from those of a healthy part with the same inputs.`
        : "A wire that touches the supply or ground keeps one value, whatever its gate does. The engine is not affected, so a mistake shows as a difference."}</p>
    </div>
  );
}
