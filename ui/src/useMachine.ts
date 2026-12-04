import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Snapshot } from "./api";
import type { HardwareStep } from "./hardware";

export type Speed = "slow" | "normal" | "quick" | "turbo";
/** Screen time for one clock cycle. */
const CYCLE_MS: Partial<Record<Speed, number>> = { slow: 1900, normal: 650 };
const QUICK_MS = 110;
const TURBO_BATCH = 50_000;

export interface Message { tone: "info" | "good" | "bad"; text: string }

/** The clock cycle on show: while signals settle, or after the edge that stored them. */
export interface Moment {
  step: HardwareStep; index: number; edge: boolean;
  ms: number;                             // time the signals have to travel; 0 shows them in place
  whole?: boolean;                        // light everything the instruction used
  past?: number;                          // number of an earlier instruction called back to the board
}

/**
 * Drives the CPU. Commands run one at a time: a command given while an instruction
 * is being animated finishes that animation at once, then runs.
 */
export function useMachine(source: string, breakpoints: number[]) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [moment, setMoment] = useState<Moment | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>("normal");
  const [message, setMessage] = useState<Message | null>(null);
  const [checked, setChecked] = useState({ count: 0, difference: "" });

  // The run loop outlives renders, so it reads the current values from here. `pending` is an
  // instruction the engine has finished while the board is still clocking through it.
  const now = useRef({
    source, speed, memoryBase: 0x2000, loaded, snap, running: false,
    moment: null as Moment | null, pending: null as Snapshot | null,
  });
  Object.assign(now.current, { source, speed });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const hurry = useRef<(() => void) | null>(null);
  const skipping = useRef(false);

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      if (skipping.current) return resolve();
      const timer = setTimeout(done, ms);
      function done() { clearTimeout(timer); hurry.current = null; resolve(); }
      hurry.current = done;
    });

  const enqueue = useCallback((task: () => Promise<void>) => {
    skipping.current = true;
    hurry.current?.();
    const next = queue.current.then(async () => {
      skipping.current = false;
      try {
        await task();
      } catch (error) {
        now.current.running = false;
        setRunning(false);
        setMessage({ tone: "bad", text: error instanceof Error ? error.message : String(error) });
      }
    });
    queue.current = next;
    return next;
  }, []);

  const look = useCallback((moment: Moment | null) => {
    now.current.moment = moment;
    setMoment(moment);
  }, []);

  /** The instruction is over: show the real state, with its last clock cycle still on the board. */
  const settle = useCallback((next: Snapshot) => {
    now.current.snap = next;
    now.current.pending = null;
    setSnap(next);
    const step = next.hardware;
    look(step && { step, index: step.cycles.length - 1, edge: true, ms: 0 });
  }, [look]);

  const verify = useCallback((next: Snapshot) => {
    const step = next.hardware;
    if (step) setChecked((c) => ({ count: c.count + 1, difference: c.difference || step.difference }));
  }, []);

  const announce = useCallback((next: Snapshot) => {
    const { status, instructions, fault_name, fault, pc } = next.state;
    if (status === "halted") {
      const wrong = next.checks.filter((c) => !c.ok).length;
      const count = `Halted after ${instructions.toLocaleString()} instructions.`;
      if (!next.checks.length) setMessage({ tone: "info", text: count });
      else if (wrong) setMessage({ tone: "bad", text: `${count} ${wrong} of ${next.checks.length} expected results are wrong.` });
      else setMessage({ tone: "good", text: `${count} ${next.checks.length === 1 ? "The result is" : `All ${next.checks.length} results are`} as expected.` });
    } else if (status === "fault") {
      const help = fault < 16 ? ` No handler is installed for vector ${fault}.` : "";
      setMessage({ tone: "bad", text: `CPU fault at ${pc.toString(16).toUpperCase().padStart(4, "0")}: ${fault_name}.${help}` });
    }
  }, []);

  /** Plays the rest of an instruction, clock cycle by clock cycle. */
  const play = useCallback(async (next: Snapshot) => {
    const step = next.hardware;
    const ms = CYCLE_MS[now.current.speed];
    const at = now.current.pending ? now.current.moment : null;
    if (step && ms) {
      for (let index = at?.index ?? 0; index < step.cycles.length && !skipping.current; index++) {
        if (!(at && index === at.index)) {
          look({ step, index, edge: false, ms: ms * 0.6 });
          await sleep(ms * 0.75);
        }
        look({ step, index, edge: true, ms: 0 });
        await sleep(ms * 0.25);
      }
    } else if (step && now.current.speed === "quick") {
      now.current.snap = next;
      setSnap(next);
      look({ step, index: step.cycles.length - 1, edge: true, ms: 0, whole: true });
      await sleep(QUICK_MS);
    }
    settle(next);
  }, [look, settle]);

  const loadNow = useCallback(async () => {
    const text = now.current.source;
    const next = await api.load(text, now.current.memoryBase);
    now.current.loaded = text;
    setLoaded(text);
    setChecked({ count: 0, difference: "" });
    settle(next);
  }, [settle]);

  const ensureLoaded = useCallback(async () => {
    if (now.current.loaded !== now.current.source) await loadNow();
  }, [loadNow]);

  const load = useCallback(() => enqueue(async () => {
    await loadNow();
    setMessage({ tone: "info", text: "Program loaded into memory. The CPU is ready." });
  }), [enqueue, loadNow]);

  const step = useCallback(() => enqueue(async () => {
    await ensureLoaded();
    setMessage(null);
    let next = now.current.pending;
    if (!next) {
      next = await api.step(now.current.memoryBase);
      if (!next.moved) { settle(next); return; }
      verify(next);
    }
    await play(next);
    announce(next);
  }), [announce, enqueue, ensureLoaded, play, settle, verify]);

  /** One clock edge, then the signals of the following cycle. */
  const clock = useCallback(() => enqueue(async () => {
    await ensureLoaded();
    setMessage(null);
    const n = now.current, travel = 620;
    if (!n.pending) {
      const next = await api.step(n.memoryBase);
      if (!next.moved || !next.hardware) { settle(next); announce(next); return; }
      verify(next);
      n.pending = next;
      look({ step: next.hardware, index: 0, edge: false, ms: travel });
      return;
    }
    const m = n.moment!;
    look({ ...m, edge: true, ms: 0 });
    if (m.index === m.step.cycles.length - 1) {
      const next = n.pending;
      settle(next);
      announce(next);
      return;
    }
    await sleep(420);
    look({ step: m.step, index: m.index + 1, edge: false, ms: travel });
  }), [announce, enqueue, ensureLoaded, look, settle, verify]);

  const back = useCallback(() => enqueue(async () => {
    const next = await api.back(now.current.memoryBase);
    settle(next);
    setMessage(next.moved ? null : { tone: "info", text: "This is the earliest saved state." });
  }), [enqueue, settle]);

  const reset = useCallback(() => enqueue(async () => {
    settle(await api.reset(now.current.memoryBase));
    setMessage(null);
  }), [enqueue, settle]);

  /** Look at another cycle of the instruction on the board. */
  const inspect = useCallback((index: number) => enqueue(async () => {
    const m = now.current.moment;
    if (!m) return;
    // Cycles that have not happened yet on the board cannot be shown as finished.
    const finished = !now.current.pending;
    setMessage(null);
    look({ step: m.step, index, edge: finished && !m.past && index === m.step.cycles.length - 1, ms: finished ? 620 : 0, past: m.past });
  }), [enqueue, look]);

  /** Put an instruction that has already finished back on the board. 1 is the latest. */
  const recall = useCallback((back: number) => enqueue(async () => {
    if (now.current.pending) settle(now.current.pending);
    const step = await api.past(back);
    setMessage(null);
    look({ step, index: 0, edge: false, ms: 620, past: now.current.snap!.state.instructions - back + 1 });
  }), [enqueue, look, settle]);

  const pause = useCallback(() => {
    now.current.running = false;
    setRunning(false);
  }, []);

  const run = useCallback(() => {
    if (now.current.running) return;
    now.current.running = true;
    setRunning(true);
    setMessage(null);
    void enqueue(async () => {
      await ensureLoaded();
      if (now.current.pending) settle(now.current.pending);
      if (now.current.snap?.state.status !== "ready") settle(await api.reset(now.current.memoryBase));
      let resume = true;
      while (now.current.running) {
        const turbo = now.current.speed === "turbo";
        const next = await api.run(now.current.memoryBase, turbo ? TURBO_BATCH : 1, resume);
        resume = false;
        if (next.stop !== "breakpoint" || turbo) verify(next);
        if (turbo || next.stop === "breakpoint") settle(next);
        else await play(next);
        if (next.stop !== "limit") {
          if (next.stop === "breakpoint") setMessage({ tone: "info", text: "Stopped at a breakpoint." });
          else announce(next);
          break;
        }
        if (turbo) await sleep(30);
      }
      now.current.running = false;
      setRunning(false);
    });
  }, [announce, enqueue, ensureLoaded, play, settle, verify]);

  const configureCache = useCallback((lines: number, ways: number, lineBytes: number) => enqueue(async () => {
    settle(await api.cache(now.current.memoryBase, lines, ways, lineBytes));
    setMessage({ tone: "info", text: "Cache changed. The program restarted so the counts are fair." });
  }), [enqueue, settle]);

  const lookAtMemory = useCallback((address: number) => {
    const base = Math.max(0, Math.min(0xff00, address & 0xfff0));
    now.current.memoryBase = base;
    if (now.current.running) return;                     // the loop will pick it up
    void enqueue(async () => {
      const { memory } = await api.view(base);
      if (now.current.pending) now.current.pending = { ...now.current.pending, memory };
      const next = now.current.snap && { ...now.current.snap, memory };
      now.current.snap = next;
      setSnap(next);
    });
  }, [enqueue]);

  const key = breakpoints.join();
  useEffect(() => {
    void api.breakpoints(key ? key.split(",").map(Number) : []).catch(() => {});
  }, [key]);

  const clocking = now.current.pending !== null;
  return {
    snap, moment, loaded, running, speed, message, checked, clocking,
    setSpeed, setMessage, load, step, clock, back, reset, run, pause, inspect, recall, configureCache, look: lookAtMemory,
  };
}

export type MachineControls = ReturnType<typeof useMachine>;
