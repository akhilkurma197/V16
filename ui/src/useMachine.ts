import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Snapshot } from "./api";
import { beats, play, playAll, restingView, type BoardView } from "./datapath";

export type Speed = "slow" | "normal" | "quick" | "turbo";
export const BEAT_MS: Partial<Record<Speed, number>> = { slow: 1500, normal: 550 };
const QUICK_MS = 110;
const TURBO_BATCH = 50_000;

export interface Message { tone: "info" | "good" | "bad"; text: string }

/**
 * Drives the CPU. Commands run one at a time: a command given while an instruction
 * is being animated finishes that animation at once, then runs.
 */
export function useMachine(source: string, breakpoints: number[]) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [view, setView] = useState<BoardView | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>("normal");
  const [memoryBase, setMemoryBase] = useState(0x2000);
  const [message, setMessage] = useState<Message | null>(null);

  // The run loop outlives renders, so it reads the current values from here.
  const now = useRef({ source, speed, memoryBase, loaded, snap, running: false });
  Object.assign(now.current, { source, speed, memoryBase });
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

  const settle = useCallback((next: Snapshot) => {
    now.current.snap = next;
    setSnap(next);
    setView(restingView(next.state, next.log[0]));
  }, []);

  const show = useCallback(async (next: Snapshot) => {
    const trace = next.log[0];
    const before = now.current.snap;
    const ms = BEAT_MS[now.current.speed];
    if (!trace || !before) return settle(next);
    let v = restingView(before.state, before.log[0]);
    if (ms) {
      for (const beat of beats(trace)) {
        v = play(v, beat, trace);
        setView(v);
        await sleep(ms);
        if (skipping.current) break;
      }
    } else if (now.current.speed === "quick") {
      now.current.snap = next;
      setSnap(next);
      setView(playAll(v, trace));
      await sleep(QUICK_MS);
    }
    settle(next);
  }, [settle]);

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

  const loadNow = useCallback(async () => {
    const text = now.current.source;
    const next = await api.load(text, now.current.memoryBase);
    now.current.loaded = text;
    setLoaded(text);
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
    const next = await api.step(now.current.memoryBase);
    if (next.moved) await show(next);
    announce(next);
  }), [announce, enqueue, ensureLoaded, show]);

  const back = useCallback(() => enqueue(async () => {
    const next = await api.back(now.current.memoryBase);
    settle(next);
    setMessage(next.moved ? null : { tone: "info", text: "This is the earliest saved state." });
  }), [enqueue, settle]);

  const reset = useCallback(() => enqueue(async () => {
    settle(await api.reset(now.current.memoryBase));
    setMessage(null);
  }), [enqueue, settle]);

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
      if (now.current.snap?.state.status !== "ready") settle(await api.reset(now.current.memoryBase));
      let resume = true;
      while (now.current.running) {
        const turbo = now.current.speed === "turbo";
        const next = await api.run(now.current.memoryBase, turbo ? TURBO_BATCH : 1, resume);
        resume = false;
        if (turbo || next.stop === "breakpoint") settle(next);
        else await show(next);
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
  }, [announce, enqueue, ensureLoaded, settle, show]);

  const configureCache = useCallback((lines: number, ways: number, lineBytes: number) => enqueue(async () => {
    settle(await api.cache(now.current.memoryBase, lines, ways, lineBytes));
    setMessage({ tone: "info", text: "Cache changed. The program restarted so the counts are fair." });
  }), [enqueue, settle]);

  const look = useCallback((address: number) => {
    const base = Math.max(0, Math.min(0xff00, address & 0xfff0));
    setMemoryBase(base);
    now.current.memoryBase = base;
    if (now.current.running) return;                     // the loop will pick it up
    void enqueue(async () => {
      const next = await api.view(base);
      now.current.snap = next;
      setSnap(next);
    });
  }, [enqueue]);

  const key = breakpoints.join();
  useEffect(() => {
    void api.breakpoints(key ? key.split(",").map(Number) : []).catch(() => {});
  }, [key]);

  return {
    snap, view, loaded, running, speed, message, memoryBase,
    setSpeed, setMessage, load, step, back, reset, run, pause, configureCache, look,
  };
}

export type MachineControls = ReturnType<typeof useMachine>;
