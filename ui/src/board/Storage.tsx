// Where bits are kept: the register bank, one register, and one flip-flop.
import { useEffect, useState } from "react";
import { api, hex } from "../api";
import { bitOf, type Probe } from "../hardware";
import { GateSymbol } from "./Gate";
import { COMPONENTS, trace } from "./layout";
import { Bus, Dots, type Points, type ViewProps } from "./Level";
import { GATE } from "./levels";

/** Will this register store something on the edge of this cycle? */
export function writeEnable(p: Probe, register: string): number {
  if (/^R[0-7]$/.test(register)) return bitOf(p.out("write", "WE"), Number(register[1]));
  if (register === "EXT" && p.sig("IRWrite")) return 1;                     // a new instruction clears it
  const signal = COMPONENTS.find((c) => c.reg === register)?.write;
  return signal ? p.sig(signal) : 0;
}

export function RegisterView({ level, ctx, part, block }: ViewProps) {
  const p = ctx.probe;
  const index = ctx.model.register(part);
  const before = p ? p.cycle.before[index] : 0, after = p ? p.cycle.after[index] : 0, now = p ? p.reg(part) : 0;
  const enable = p ? writeEnable(p, part) : 0;
  return (
    <>
      <text className="heading" x={32} y={42}>
        {part} holds {hex(now)}. {!enable ? "Its write signal is 0, so the clock edge leaves it alone."
          : p!.edge ? "The clock edge has just stored the value at D." : `Its write signal is 1: ${hex(after)} waits at D for the clock edge.`}
      </text>
      <path className={p?.edge ? "clockline on" : "clockline"} d="M16 350 H1584" />
      <text className="block-note" x={32} y={386}>clock</text>
      {level.places.map((place) => {
        const i = Number(place.key.split(":")[2]);
        const d = bitOf(enable ? after : before, i), q = bitOf(now, i);
        return (
          <g key={place.key}>
            <path className={d ? "net on" : "net"} d={`M${place.x + 24} 78 V${place.y}`} />
            <path className={p?.edge ? "clockline on" : "clockline"} d={`M${place.x + place.w / 2} 350 V${place.y + place.h}`} />
            {block(place, <>
              <text className="block-note" x={12} y={30}>D {d}</text>
              <text className={q ? "bit-large one" : "bit-large"} x={place.w / 2} y={102}>{q}</text>
              <text className="block-note" x={place.w / 2} y={136} textAnchor="middle">bit {i}</text>
              <path className="triangle" d={`M${place.w / 2 - 10} ${place.h} l10 -14 l10 14`} />
            </>, p?.edge && enable && bitOf(before, i) !== q ? "latched" : "")}
          </g>
        );
      })}
    </>
  );
}

const FLIP_FLOP: { at: [number, number, number][]; nets: [number, Points][] } = {
  at: [[2, 200, 110], [3, 440, 150], [4, 440, 370], [5, 200, 450], [6, 690, 180], [7, 690, 340], [8, 300, 330]],   // node, x, y
  nets: [
    [2, [[262, 110], [400, 110], [400, 140], [440, 140]]], [3, [[502, 150], [600, 150], [600, 170], [690, 170]]],
    [3, [[502, 150], [530, 150], [530, 60], [170, 60], [170, 120], [200, 120]]], [3, [[502, 150], [530, 150], [530, 215], [272, 215], [272, 320], [300, 320]]],
    [1, [[70, 250], [370, 250], [370, 160], [440, 160]]], [1, [[70, 250], [250, 250], [250, 340], [300, 340]]],
    [8, [[362, 330], [400, 330], [400, 360], [440, 360]]], [5, [[262, 450], [420, 450], [420, 380], [440, 380]]],
    [5, [[262, 450], [290, 450], [290, 512], [140, 512], [140, 100], [200, 100]]], [4, [[502, 370], [560, 370], [560, 408], [180, 408], [180, 440], [200, 440]]],
    [4, [[502, 370], [620, 370], [620, 330], [690, 330]]], [0, [[70, 460], [200, 460]]],
    [6, [[752, 180], [790, 180], [790, 268], [646, 268], [646, 350], [690, 350]]], [7, [[752, 340], [812, 340], [812, 244], [664, 244], [664, 190], [690, 190]]],
    [6, [[752, 180], [880, 180]]], [7, [[752, 340], [880, 340]]],
  ],
};

/** One stored bit as the six-NAND flip-flop, loaded with the real old and new bit. */
export function FlipFlopView({ ctx, part, number }: ViewProps) {
  const p = ctx.probe;
  const index = ctx.model.register(part);
  const old = p ? bitOf(p.cycle.before[index], number) : 0, next = p && writeEnable(p, part) ? bitOf(p.cycle.after[index], number) : old;
  const edge = p?.edge ?? false;
  const [values, setValues] = useState<number[] | null>(null);
  const c = ctx.model.circuits.get("flip_flop")!;
  useEffect(() => {
    let stale = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    // Store the old bit, lower the clock, present the new bit, then raise the clock.
    void api.settle({ circuit: "flip_flop" }, [[old, 0], [old, 1], [old, 0], [next, 0], [next, 1]]).then((r) => {
      if (stale) return;
      const v = [...r.start];
      const moment = edge ? 3 : 2;
      for (const step of r.steps.slice(0, moment)) for (const [, n, x] of step.changes) v[n] = x;
      setValues(v);
      for (const [t, n, x] of r.steps[moment].changes)
        timers.push(setTimeout(() => setValues((now) => now && now.map((w, i) => (i === n ? x : w))), 200 + t * 260));
    }).catch(() => {});
    return () => { stale = true; timers.forEach(clearTimeout); };
  }, [old, next, edge]);
  return (
    <>
      <text className="heading" x={32} y={34}>{part} bit {number}: {edge ? "the clock has risen, so Q takes the value of D" : "the clock is low, so D cannot reach Q"}</text>
      {FLIP_FLOP.nets.map(([n, points], i) => <path key={i} className={values?.[n] ? "net on" : "net"} d={trace(points, 6)} />)}
      {FLIP_FLOP.at.map(([n, x, y]) => (
        <g key={n} className={values?.[n] ? "gate on" : "gate"} transform={`translate(${x} ${y})`}>
          <GateSymbol type={c.nodes[n][0]} /><text className="gate-value" x={GATE.w + 2} y={-8}>{values?.[n]}</text>
        </g>
      ))}
      <g className={next ? "pin-in on" : "pin-in"}><circle cx={70} cy={460} r={6} /><text x={58} y={465}>D {next}</text></g>
      <g className={edge ? "pin-in on" : "pin-in"}><circle cx={70} cy={250} r={6} /><text style={{ textAnchor: "start" }} x={62} y={236}>clock {edge ? 1 : 0}</text></g>
      <g className={values?.[6] ? "pin-out on" : "pin-out"}><circle cx={880} cy={180} r={6} /><text x={896} y={185}>Q {values?.[6]}</text></g>
      <g className={values?.[7] ? "pin-out on" : "pin-out"}><circle cx={880} cy={340} r={6} /><text x={896} y={345}>Q̄ {values?.[7]}</text></g>
    </>
  );
}

const PORTS = [["A", "first operand, Ra"], ["B", "second operand, Rb"], ["D", "register to store, Rd"]];

export function BankView({ level, ctx, block }: ViewProps) {
  const p = ctx.probe;
  const at = (key: string) => level.places.find((x) => x.key === key)!;
  const we = p ? p.out("write", "WE") : 0;
  const rowY = (i: number) => 60 + i * 124 + 46;
  return (
    <>
      <text className="heading" x={60} y={44}>Writing, on the clock edge</text><text className="heading" x={1140} y={44}>Reading, all the time</text>
      {Array.from({ length: 8 }, (_, i) => (
        <g key={i}>
          <Bus points={[[0, 1040], [380, 1040], [380, rowY(i) + 16], [420, rowY(i) + 16]]} />
          <Bus points={[[280, 540], [340, 540], [340, rowY(i) - 18], [420, rowY(i) - 18]]} tone="control" />
        </g>
      ))}
      {Array.from({ length: 8 }, (_, i) => bitOf(we, i) === 1 && (
        <g key={i}>
          <Bus points={[[0, 1040], [380, 1040], [380, rowY(i) + 16], [420, rowY(i) + 16]]} on />
          <Bus points={[[280, 540], [340, 540], [340, rowY(i) - 18], [420, rowY(i) - 18]]} tone="control" on />
        </g>
      ))}
      <text className={we ? "tagtext data on" : "tagtext data"} x={40} y={1024}>write data {p ? hex(p.out("muxWB", "Y")) : ""}</text>
      {PORTS.map(([port, note], k) => {
        const x = 1030 + k * 44, y = 110 + k * 310 + 120, sel = p ? p.in(`read${port}`, "Sel") : -1;
        const path = (i: number): Points => [[980, rowY(i) + (k - 1) * 18], [x, rowY(i) + (k - 1) * 18], [x, y], [1180, y]];
        return (
          <g key={port}>
            {Array.from({ length: 8 }, (_, i) => <Bus key={i} points={path(i)} />)}
            {sel >= 0 && <Bus points={path(sel)} on />}
            <Bus points={[[1420, y], [1600, y]]} on={sel >= 0} label={p ? hex(p.out(`read${port}`, "Y")) : ""} at={[1450, y - 14]} />
            {block(at(`g:read${port}:0`), <>
              <text className="block-title" x={18} y={36}>Read port {port}</text>
              <text className="block-note" x={18} y={64}>{note}</text>
              <text className="block-note" x={18} y={124}>select</text>
              <text className="block-value" x={18} y={162}>{sel >= 0 ? `${sel.toString(2).padStart(3, "0")} = R${sel}` : ""}</text>
            </>, "on")}
          </g>
        );
      })}
      {block(at("g:write:0"), <>
        <text className="block-title" x={18} y={36}>Write decoder</text>
        <text className="block-note" x={18} y={64}>one line per register</text>
        <text className="block-note" x={18} y={118}>Rd = {p ? p.in("write", "Sel") : ""}</text>
        <text className="block-note" x={18} y={146}>RegWrite = {p ? p.in("write", "En") : ""}</text>
        <text className="block-value" x={18} y={204}>{we.toString(2).padStart(8, "0")}</text>
      </>, we ? "on" : "")}
      {Array.from({ length: 8 }, (_, i) => {
        const value = p ? p.reg(`R${i}`) : 0;
        return block(at(`r:R${i}`), <>
          <text className="block-title" x={18} y={56}>R{i}</text>
          <Dots value={value} x={96} y={48} gap={20} />
          <text className="block-value" x={454} y={58}>{hex(value)}</text>
        </>, p?.edge && bitOf(we, i) ? "latched" : "");
      })}
    </>
  );
}
