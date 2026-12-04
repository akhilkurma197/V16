import { memo, useEffect, useRef } from "react";
import { bits, hex, signed } from "./api";
import { WIRES, type BoardView, type Signal, type WireName } from "./datapath";

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A value travelling along a wire. */
function Packet({ signal, duration }: { signal: Signal; duration: number }) {
  const group = useRef<SVGGElement>(null);
  const path = useRef<SVGPathElement>(null);
  useEffect(() => {
    const wire = path.current!, g = group.current!;
    const length = wire.getTotalLength();
    const place = (t: number) => {
      const p = wire.getPointAtLength(length * t);
      g.setAttribute("transform", `translate(${p.x} ${p.y})`);
    };
    if (reducedMotion()) { place(0.5); return; }
    place(0);
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(time) {
      const t = Math.min(1, Math.max(0, (time - start) / duration));
      place(t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [duration]);
  const width = Math.max(26, signal.label.length * 8.4 + 10);
  return (
    <>
      <path ref={path} d={WIRES[signal.wire]} fill="none" />
      <g ref={group} className="packet">
        <rect x={-width / 2} y={-10} width={width} height={20} rx={4} />
        <text y={4.5}>{signal.label}</text>
      </g>
    </>
  );
}

function Leds({ value, x, y, gap = 8 }: { value: number; x: number; y: number; gap?: number }) {
  return (
    <g>
      {bits(value).map((bit, i) => (
        <circle key={i} className={bit ? "led on" : "led"} cx={x + i * gap + Math.floor(i / 4) * 3} cy={y} r={2.9} />
      ))}
    </g>
  );
}

function Lamp({ x, y, on, label, tone = "" }: { x: number; y: number; on: boolean; label: string; tone?: string }) {
  return (
    <g>
      <circle className={on ? `led on ${tone}` : "led"} cx={x} cy={y} r={5} />
      <text className="small" x={x + 11} y={y + 4}>{label}</text>
    </g>
  );
}

function Chip({ x, y, w, h, title, active, children }: {
  x: number; y: number; w: number; h: number; title: string; active?: boolean; children?: React.ReactNode;
}) {
  const pins = Math.floor((w - 16) / 14);
  return (
    <g className={active ? "chip active" : "chip"} transform={`translate(${x} ${y})`}>
      {Array.from({ length: pins }, (_, i) => (
        <g key={i} className="pin">
          <rect x={12 + i * ((w - 24) / (pins - 1)) - 2} y={-4} width={4} height={4} />
          <rect x={12 + i * ((w - 24) / (pins - 1)) - 2} y={h} width={4} height={4} />
        </g>
      ))}
      <rect className="body" width={w} height={h} rx={4} />
      <text className="title" x={10} y={17}>{title}</text>
      {children}
    </g>
  );
}

const PHASES = ["Fetch", "Decode", "Execute", "Memory", "Write"];
const FIELDS = [                       // name, bits, first bit from the left
  ["opcode", 6, 0], ["Rd", 3, 6], ["Ra", 3, 9], ["Rb / mode", 4, 12],
] as const;
const FLAG_NAMES = ["Zero", "Carry", "Negative", "Overflow"];

export const Board = memo(function Board({ view, beatMs }: { view: BoardView; beatMs: number }) {
  const live = new Set<WireName>(view.signals.map((s) => s.wire));
  const num = (value: number | null | undefined) => (value == null ? "" : hex(value));
  return (
    <svg className="board" viewBox="16 8 890 536" role="img" aria-label="CPU datapath">
      {Object.entries(WIRES).map(([name, d]) => <path key={name} className="wire" d={d} />)}
      {[...live].map((name) => <path key={name} className="wire live" d={WIRES[name]} />)}

      <Chip x={30} y={24} w={150} h={66} title="Program counter"
            active={live.has("pcMem") || live.has("irPc") || live.has("memPc")}>
        <text className="value" x={10} y={40}>{hex(view.pc)}</text>
        <Leds value={view.pc} x={11} y={54} />
      </Chip>

      <Chip x={30} y={130} w={150} h={200} title="Memory, 64 KB" active={view.phase === 3 || live.has("pcMem")}>
        <text className="legend" x={10} y={48}>Address</text>
        <text className="value" x={10} y={68}>{num(view.mar) || "----"}</text>
        <text className="legend" x={10} y={96}>Data</text>
        <text className="value" x={10} y={116}>{num(view.mdr) || "----"}</text>
        <text className="small" x={62} y={115}>{view.mdr ?? ""}</text>
        <Lamp x={16} y={142} on={view.access === "read"} label="Read" />
        <Lamp x={80} y={142} on={view.access === "write"} label="Write" />
        <text className="legend" x={10} y={168}>Cache</text>
        <Lamp x={16} y={184} on={view.cache === 1} label="Hit" tone="green" />
        <Lamp x={80} y={184} on={view.cache === 2} label="Miss" />
      </Chip>

      <Chip x={30} y={400} w={150} h={66} title="Stack pointer" active={live.has("spMem")}>
        <text className="value" x={10} y={40}>{hex(view.sp)}</text>
        <Leds value={view.sp} x={11} y={54} />
      </Chip>

      <Chip x={250} y={24} w={310} h={92} title="Instruction register" active={live.has("memIr")}>
        {FIELDS.map(([name, count, first], f) => {
          const left = 10 + first * 17 + f * 6;
          return (
            <g key={name} className={`field f${f}`}>
              <rect x={left} y={27} width={count * 17} height={24} rx={2} />
              {bits(view.ir).slice(first, first + count).map((bit, i) => (
                <text key={i} className="bit" x={left + i * 17 + 8.5} y={44}>{bit}</text>
              ))}
              <text className="legend" x={left} y={64}>{name}</text>
            </g>
          );
        })}
        <text className="small" x={10} y={83}>
          {view.ext === null ? hex(view.ir) : `${hex(view.ir)}, second word ${hex(view.ext)} = ${view.ext}`}
        </text>
      </Chip>

      <Chip x={290} y={150} w={236} h={112} title="Control unit" active={view.phase === 1}>
        <text className="mnemonic" x={10} y={54}>{view.mnemonic || "Idle"}</text>
        {PHASES.map((name, i) => (
          <g key={name} className={view.phase === i ? "phase on" : "phase"}>
            <circle className={view.phase === i ? "led on" : "led"} cx={26 + i * 46} cy={78} r={5} />
            <text className="legend" x={26 + i * 46} y={100} textAnchor="middle">{name}</text>
          </g>
        ))}
      </Chip>

      <Chip x={620} y={24} w={250} h={306} title="Registers" active={view.phase === 4 && view.written.length > 0}>
        {view.r.map((value, i) => (
          <g key={i} transform={`translate(0 ${28 + i * 34})`}
             className={view.written.includes(i) ? "reg written" : view.read.includes(i) ? "reg read" : "reg"}>
            <rect x={5} y={0} width={240} height={31} rx={3} />
            <text className="name" x={12} y={21}>R{i}</text>
            <Leds value={value} x={42} y={16} gap={5.9} />
            <text className="value" x={150} y={21}>{hex(value)}</text>
            <text className="small" x={240} y={20} textAnchor="end">{signed(value)}</text>
          </g>
        ))}
      </Chip>

      <g className={view.phase === 2 && view.alu ? "chip active" : "chip"}>
        <path className="body" d="M330 350 H425 L450 375 L475 350 H570 L525 470 H375 Z" />
        <text className="legend" x={345} y={366}>A</text>
        <text className="legend" x={548} y={366}>B</text>
        <text className="value" x={390} y={386} textAnchor="middle">{num(view.alu?.a)}</text>
        <text className="value" x={510} y={386} textAnchor="middle">{num(view.alu?.b)}</text>
        <text className="mnemonic" x={450} y={425} textAnchor="middle">{view.alu?.op || "ALU"}</text>
        <text className="value" x={450} y={456} textAnchor="middle">{num(view.alu?.result)}</text>
      </g>

      <Chip x={620} y={392} w={250} h={74} title="Flags" active={live.has("aluFlags")}>
        {FLAG_NAMES.map((name, i) => (
          <g key={name}>
            <circle className={(view.flags >> i) & 1 ? "led on" : "led"} cx={34 + i * 61} cy={38} r={7} />
            <text className="legend" x={34 + i * 61} y={62} textAnchor="middle">{name}</text>
          </g>
        ))}
      </Chip>

      {beatMs > 0 && view.signals.map((s) => (
        <Packet key={`${s.wire}-${s.label}-${view.phase}-${view.mar}`} signal={s} duration={beatMs * 0.75} />
      ))}
    </svg>
  );
});
