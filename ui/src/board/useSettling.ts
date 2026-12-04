import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Circuit, Fault, Model, Settling } from "../hardware";
import { wire } from "./levels";
import type { Moment } from "../useMachine";

const UNIT_MS = 45;                       // screen time for one gate delay

export interface Live {
  /** Every wire of a part at the moment shown, or null until the simulator has answered. */
  values: (part: string) => number[] | null;
  /** Wires of a broken part that have settled to another value than in a healthy one. */
  wrong: (part: string) => Set<number> | null;
  time: number;                           // gate delays since the inputs changed
  last: number;                           // when the last wire changed
  replay: () => void;
  seek: (time: number) => void;
}

function settled(record: Settling, until = Infinity): number[] {
  const out = [...record.start];
  for (const [t, node, value] of record.steps[0]?.changes ?? []) if (t <= until) out[node] = value;
  return out;
}

/** Wires of an ALU with a wrong adder that differ from the wires of the same name in the standard ALU. */
function misnamed(c: Circuit, now: number[], standard: Circuit, should: number[]): number[] {
  return now.flatMap((v, n) => {
    const label = c.nodes[n][4], same = label ? wire(standard, label) : -1;
    return same >= 0 && should[same] !== v ? [n] : [];
  });
}

/** Asks the simulator how the gates of the parts in view settle, and plays that record back. */
export function useSettling(model: Model | null, moment: Moment | null, parts: string[], animate: boolean, faults: Fault[], wrongAdder: boolean): Live {
  const [records, setRecords] = useState<Record<string, Settling>>({});
  const [errors, setErrors] = useState<Record<string, Set<number>>>({});
  const [time, setTime] = useState(Infinity);
  const frame = useRef(0);
  const cycle = moment?.step.cycles[moment.index];
  const first = moment?.step.cycles[0];
  const names = parts.join(), broken = faults.join(";");

  const last = Math.max(0, ...Object.values(records).flatMap((r) => r.steps[0]?.changes.at(-1)?.[0] ?? 0));
  const play = (end: number) => {
    cancelAnimationFrame(frame.current);
    if (!end || matchMedia("(prefers-reduced-motion: reduce)").matches) { setTime(Infinity); return; }
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.max(0, Math.floor((now - start) / UNIT_MS));
      setTime(t >= end ? Infinity : t);
      if (t < end) frame.current = requestAnimationFrame(tick);
    };
    setTime(0);
    frame.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    if (!model || !cycle || !first || !names) { setRecords({}); setErrors({}); return; }
    let stale = false;
    void Promise.all(names.split(",").map(async (part) => {
      const sets = [model.inputs(part, first), model.inputs(part, cycle)];
      const index = model.partIndex.get(part)!, stuck = faults.some((f) => f[0] === index);
      const [record, healthy, standard] = await Promise.all([
        api.settle({ part: index }, sets),
        stuck ? api.settle({ part: index, unbroken: true }, sets) : null,
        wrongAdder && part === "alu" ? api.settle({ circuit: "alu" }, sets) : null,
      ]);
      const now = settled(record), should = healthy && settled(healthy);
      return { part, record, wrong: new Set([
        ...should ? now.flatMap((v, n) => (v === should[n] ? [] : [n])) : [],
        ...standard ? misnamed(model.circuit(part), now, model.structure.standard_alu, settled(standard)) : [],
      ]) };
    })).then((replies) => {
      if (stale) return;
      const next: Record<string, Settling> = Object.fromEntries(replies.map((r) => [r.part, r.record]));
      setRecords(next);
      setErrors(Object.fromEntries(replies.map((r) => [r.part, r.wrong])));
      play(animate ? Math.max(0, ...Object.values(next).map((r) => r.steps[0]?.changes.at(-1)?.[0] ?? 0)) : 0);
    }).catch(() => {});
    return () => { stale = true; cancelAnimationFrame(frame.current); };
  }, [model, cycle, first, names, animate, broken, wrongAdder]);

  const values = (part: string) => {
    const record = records[part];
    return record ? settled(record, time) : null;
  };
  return {
    values, last, wrong: (part) => (time < last ? null : errors[part] ?? null), time: Math.min(time, last), replay: () => play(last),
    seek: (t) => { cancelAnimationFrame(frame.current); setTime(t >= last ? Infinity : t); },
  };
}
