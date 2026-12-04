import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Model, Settling } from "../hardware";
import type { Moment } from "../useMachine";

const UNIT_MS = 45;                       // screen time for one gate delay

export interface Live {
  /** Every wire of a part at the moment shown, or null until the simulator has answered. */
  values: (part: string) => number[] | null;
  time: number;                           // gate delays since the inputs changed
  last: number;                           // when the last wire changed
  replay: () => void;
  seek: (time: number) => void;
}

/** Asks the simulator how the gates of the parts in view settle, and plays that record back. */
export function useSettling(model: Model | null, moment: Moment | null, parts: string[], animate: boolean): Live {
  const [records, setRecords] = useState<Record<string, Settling>>({});
  const [time, setTime] = useState(Infinity);
  const frame = useRef(0);
  const cycle = moment?.step.cycles[moment.index];
  const first = moment?.step.cycles[0];
  const names = parts.join();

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
    if (!model || !cycle || !first || !names) { setRecords({}); return; }
    let stale = false;
    void Promise.all(names.split(",").map(async (part) => {
      const sets = [model.inputs(part, first), model.inputs(part, cycle)];
      return [part, await api.settle({ part: model.partIndex.get(part)! }, sets)] as const;
    })).then((replies) => {
      if (stale) return;
      const next = Object.fromEntries(replies);
      setRecords(next);
      play(animate ? Math.max(0, ...Object.values(next).map((r) => r.steps[0]?.changes.at(-1)?.[0] ?? 0)) : 0);
    }).catch(() => {});
    return () => { stale = true; cancelAnimationFrame(frame.current); };
  }, [model, cycle, first, names, animate]);

  const values = (part: string) => {
    const record = records[part];
    if (!record) return null;
    const out = [...record.start];
    for (const [t, node, value] of record.steps[0]?.changes ?? []) if (t <= time) out[node] = value;
    return out;
  };
  return {
    values, last, time: Math.min(time, last), replay: () => play(last),
    seek: (t) => { cancelAnimationFrame(frame.current); setTime(t >= last ? Infinity : t); },
  };
}
