import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Check, type Frame, type Input, type MouseEvents, type Snapshot, type Stop, type Unit } from "./api";
import { frames } from "./computer/display";
import type { Fault, HardwareStep } from "./hardware";

export type Speed = "slow" | "normal" | "quick" | "real" | "turbo";
/** Stands for the monitor and its disk where the source of a program is expected. */
export const COMPUTER = "\u0000computer";
/** The processor is clocked at 2.4 MHz in real time. */
const CYCLES_PER_MS = 2400;
/** Screen time for one clock cycle. */
const CYCLE_MS: Partial<Record<Speed, number>> = { slow: 1900, normal: 650 };
const QUICK_MS = 110;
const TURBO_BATCH = 50_000;

export interface Message { tone: "info" | "good" | "bad"; text: string; checks?: Check[] }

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
  const [online, setOnline] = useState(false);
  const [checked, setChecked] = useState({ count: 0, difference: "" });
  const [caught, setCaught] = useState<{ unit: Unit } | null>(null);

  // The run loop outlives renders, so it reads the current values from here. `pending` is an
  // instruction the engine has finished while the board is still clocking through it.
  const now = useRef({
    source, speed, memoryBase: 0x2000, loaded, snap, running: false,
    moment: null as Moment | null, pending: null as Snapshot | null, next: null as Snapshot | null,
    keys: [] as [boolean, number][], mouse: [] as MouseEvents[], requests: [] as number[], typing: [] as number[], watch: null as Unit | null, repeating: false,
  });
  Object.assign(now.current, { source, speed });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const hurry = useRef<(() => void) | null>(null);
  const wake = useRef<(() => void) | null>(null);           // ends the wait of the live loop early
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

  /** The instruction is over: show the real state, with its last clock cycle still on the board. `picture` false: the
   *  side panel only. While the machine runs live, the frames of the loop are the pictures; a view fetched beside them
   *  can come back after a newer frame, and publishing it would show the screen (and a race) a moment back in time. */
  const settle = useCallback((next: Snapshot, picture = true) => {
    now.current.snap = next;
    now.current.pending = null;
    now.current.next = null;
    setSnap(next);
    if (picture) frames.publish({ ...next.computer, state: next.state, stop: "" });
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

  /** Says what a broken board just did wrong. */
  const mistake = useCallback((next: Snapshot) => {
    const step = next.hardware;
    if ((next.faults.length || next.adder.wrong) && step?.difference)
      setMessage({ tone: "bad", text: `The broken board got this instruction wrong. ${step.difference}. The next instruction starts from the correct state again.` });
  }, []);

  /** Plays the rest of an instruction, clock cycle by clock cycle. */
  const play = useCallback(async (next: Snapshot) => {
    const step = next.hardware;
    const ms = CYCLE_MS[now.current.speed];
    const at = now.current.pending ? now.current.moment : null;
    now.current.next = next;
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
    const next = text === COMPUTER ? await api.boot(now.current.memoryBase, false, "") : await api.load(text, now.current.memoryBase);
    now.current.loaded = text;
    setLoaded(text);
    setChecked({ count: 0, difference: "" });
    settle(next);
  }, [settle]);

  const ensureLoaded = useCallback(async () => {
    if (now.current.loaded !== now.current.source) await loadNow();
  }, [loadNow]);

  // ---------------------------------------------------------------- keyboard and real time

  /** What happened outside, to go in with the next stretch of time. Typed lines go in one key at a time. */
  const takeInput = useCallback((): Input => {
    const n = now.current, keys = n.keys.splice(0, 60);
    if (n.typing.length && (frames.get()?.devices.key_count ?? 0) < 4) {
      const code = n.typing.shift()!;
      keys.push([true, code], [false, code]);
    }
    return { keys, mouse: n.mouse.splice(0, 60), requests: n.requests.splice(0, 8) };
  }, []);

  const key = useCallback((down: boolean, code: number) => {
    const n = now.current;
    if (!n.loaded) return;
    n.keys.push([down, code]);
    wake.current?.();                                      // a running machine gets it with the next request, now
    if (down && n.repeating) { n.repeating = false; setMessage(null); }
    if (!n.running) void enqueue(async () => { frames.publish(await api.frame(0, takeInput(), true, [])); });
  }, [enqueue, takeInput]);

  /** The mouse moved over the display, or a button changed. Only the last of several moves counts. */
  const mouse = useCallback((...event: MouseEvents) => {
    const list = now.current.mouse;
    if (event[0] === "move" && list.at(-1)?.[0] === "move") list.pop();
    if (now.current.running) list.push(event);
  }, []);
  /** Something was pressed on the front panel. */
  const request = useCallback((word: number) => { now.current.requests.push(word); }, []);

  /** Types a line on the keyboard of the computer. */
  const type = useCallback((line: string) => { now.current.typing.push(...[...line].map((c) => c.charCodeAt(0))); }, []);

  /** Lets the computer run as fast as a real one, until something stops it or the speed changes.
   *  A request goes out once a picture (60 a second), or at once when a key or the mouse changes, so that input does not
   *  wait for the next picture. Each request runs the machine for exactly the time that passed since the one before
   *  (at most 100 ms, so a tab that was hidden does not make it race). The side panel is fetched beside this, every
   *  400 ms, and never holds up the next request. */
  const live = useCallback(async (resume: boolean): Promise<Stop> => {
    const n = now.current;
    let before = performance.now(), looked = before, viewing: Promise<void> | null = null;
    let frame: Frame | null = null;
    while (n.running && n.speed === "real") {
      if (!n.keys.length && !n.mouse.length && !n.requests.length) {
        const wait = Math.max(0, before + 1000 / 60 - performance.now());
        await new Promise<void>((resolve) => {
          const done = () => { clearTimeout(timer); cancelAnimationFrame(picture); wake.current = null; resolve(); };
          // A hidden tab gets no pictures and so does not run on, as before.
          const timer = document.hidden ? 0 : setTimeout(done, wait), picture = document.hidden ? requestAnimationFrame(done) : 0;
          wake.current = done;
        });
      }
      const time = performance.now();
      const cycles = Math.max(1, Math.round(Math.min(100, time - before) * CYCLES_PER_MS));
      before = time;
      frame = await api.frame(cycles, takeInput(), resume, n.watch ? [n.watch] : []);
      resume = false;
      frames.publish(frame);
      if (frame.stop !== "limit") break;
      if (time - looked > 400 && !viewing) {               // the rest of the interface follows more slowly
        looked = time;
        viewing = api.view(n.memoryBase).then((next) => { if (n.running) { verify(next); settle(next, false); } }).catch(() => {}).finally(() => { viewing = null; });
      }
    }
    await viewing;
    settle(await api.view(n.memoryBase));
    return frame?.stop ?? "limit";
  }, [settle, takeInput, verify]);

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
    mistake(next);
  }), [announce, enqueue, ensureLoaded, mistake, play, settle, verify]);

  /** One clock edge, then the signals of the following cycle. */
  const clock = useCallback(() => enqueue(async () => {
    await ensureLoaded();
    setMessage(null);
    const n = now.current, travel = 620;
    if (!n.pending) {
      if (n.keys.length || n.requests.length) frames.publish(await api.frame(0, takeInput(), true, []));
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
      mistake(next);
      return;
    }
    await sleep(420);
    look({ step: m.step, index: m.index + 1, edge: false, ms: travel });
  }), [announce, enqueue, ensureLoaded, look, mistake, settle, verify]);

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

  /** Moves the whole computer to a clock cycle of the recording. */
  const seek = useCallback((instruction: number, index: number) => enqueue(async () => {
    const n = now.current;
    if (n.pending) settle(n.pending);
    setMessage(null);
    if (n.snap?.state.instructions !== instruction) settle(await api.seek(n.memoryBase, instruction));
    const step = n.snap?.hardware;
    if (!step) return;
    const last = step.cycles.length - 1;
    look({ step, index: Math.min(index, last), edge: index >= last, ms: 0 });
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
        if (now.current.speed === "real") {
          const stop = await live(resume);
          resume = false;
          if (stop === "limit") continue;
          if (stop === "device") {
            const step = now.current.snap?.hardware, at = step ? step.cycles.findIndex((c) => c.outcome === 3 && !c.wait) : -1;
            if (step && at >= 0) look({ step, index: at, edge: false, ms: 620 });
            setCaught({ unit: now.current.watch! });
            setMessage({ tone: "info", text: `Stopped: ${now.current.snap!.log[0]?.text ?? "this instruction"} used the ${now.current.watch} device.` });
            now.current.watch = null;
          } else if (stop === "breakpoint") setMessage({ tone: "info", text: "Stopped at a breakpoint." });
          else announce(now.current.snap!);
          break;
        }
        if (now.current.keys.length || now.current.typing.length || now.current.mouse.length || now.current.requests.length) await api.frame(0, takeInput(), true, []);
        const turbo = now.current.speed === "turbo";
        const next = await api.run(now.current.memoryBase, turbo ? TURBO_BATCH : 1, resume);
        resume = false;
        if (next.stop !== "breakpoint" || turbo) verify(next);
        if (turbo || next.stop === "breakpoint") settle(next);
        else await play(next);
        if (!turbo && (next.faults.length || next.adder.wrong) && next.hardware?.difference) { mistake(next); break; }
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
  }, [announce, enqueue, ensureLoaded, live, look, mistake, play, settle, takeInput, verify]);

  /** Switches the computer on, or off and on again. */
  const boot = useCallback(async (what: "" | "system" | "monitor" = "", newDisk = false) => {
    pause();
    setMessage(null);
    const n = now.current;
    Object.assign(n, { keys: [], mouse: [], requests: [], typing: [], watch: null });
    await enqueue(async () => {
      const next = await api.boot(n.memoryBase, newDisk, what);
      n.loaded = COMPUTER;
      setLoaded(COMPUTER);
      setChecked({ count: 0, difference: "" });
      settle(next);
    });
    if (n.loaded !== COMPUTER) return;
    n.source = COMPUTER;
    n.speed = "real";
    setSpeed("real");
    run();
  }, [enqueue, pause, run, settle]);

  /** Goes back in time. The keys pressed since then are pressed again, until a new one is. */
  const rewind = useCallback(async (seconds: number) => {
    const going = now.current.running;
    pause();
    await enqueue(async () => {
      settle(await api.rewind(now.current.memoryBase, seconds));
    });
    if (going) run();
    now.current.repeating = true;
    setMessage({ tone: "info", text: "Went back in time. Your key presses are repeated until you press a new key." });
  }, [enqueue, pause, run, settle]);

  /** Runs until the program next uses a device. */
  const catchDevice = useCallback((unit: Unit) => {
    now.current.watch = unit;
    now.current.speed = "real";
    setSpeed("real");
    setCaught(null);
    if (!now.current.running) run();
  }, [run]);

  /** Changes the hardware of the board, such as its faults or its adder. The instruction and the clock cycle on show stay where they are. */
  const alter = useCallback(async (request: (memory: number) => Promise<Snapshot>) => {
    const going = now.current.running;
    pause();
    await enqueue(async () => {
      const n = now.current, seen = n.moment, next = await request(n.memoryBase);
      setMessage(null);
      setChecked({ count: 0, difference: "" });
      verify(next);
      settle(next);
      if (!seen || seen.whole) return;
      const step = seen.past ? await api.past(next.state.instructions - seen.past + 1) : next.hardware;
      if (step) look({ ...seen, step, index: Math.min(seen.index, step.cycles.length - 1), ms: 0 });
    });
    if (going) run();
  }, [enqueue, look, pause, run, settle, verify]);
  const setFaults = useCallback((faults: Fault[]) => alter((memory) => api.faults(memory, faults)), [alter]);

  /** Runs the broken board beside the engine, and puts the first instruction it gets wrong on show. */
  const diagnose = useCallback((source: string, here: boolean) => {
    pause();
    return enqueue(async () => {
      const n = now.current;
      if (n.pending) settle(n.pending);
      const d = await api.diagnose(n.memoryBase, source, here);
      if (!d.snapshot || !d.alone) {
        const count = `${d.agreed.toLocaleString()} ${d.agreed === 1 ? "instruction agrees" : "instructions agree"}`;
        setMessage({ tone: "info", text: `The mistake changes nothing here: ${count}. ${here ? "Use the computer some more, then try again." : "Another program may notice it, such as ALU self-test."}` });
        return;
      }
      if (!here) { n.loaded = source; setLoaded(source); }
      setChecked({ count: 0, difference: "" });
      verify(d.snapshot);
      settle(d.snapshot);
      // Stop the clock at the edge that first stored something wrong.
      const step = d.snapshot.hardware, healthy = step?.healthy;
      const at = step && healthy ? step.cycles.findIndex((c, i) => {
        const h = healthy[i];
        return !h || c.after.some((v, r) => v !== h.after[r]) || c.access !== h.access || (c.access === 2 && (c.address !== h.address || c.data !== h.data));
      }) : -1;
      if (step && at >= 0) look({ step, index: at, edge: true, ms: 0 });
      const { alone } = d, wrong = alone.checks.some((c) => !c.ok), many = alone.instructions.toLocaleString();
      const end = alone.status === "halted" ? `it halts after ${many} instructions${!alone.checks.length ? "" : wrong ? " with a wrong result" : " and still gives the right results"}`
        : alone.status === "fault" ? `it stops with a CPU fault after ${many} instructions`
        : alone.status === "ready" ? `it was still running after ${many} instructions`
        : `it gets stuck in instruction ${(alone.instructions + 1).toLocaleString()} and never finishes it`;
      setMessage({ tone: "bad", checks: alone.checks, text: `First error: instruction ${(d.agreed + 1).toLocaleString()}${here ? " from there" : ""}, ${d.snapshot.log[0]?.text ?? "a device interrupt"}. ${d.difference}. Left alone, ${end}.` });
    });
  }, [enqueue, look, pause, settle, verify]);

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

  const stops = breakpoints.join();
  // Every reply shows that the server is there; when nothing is going on, ask now and then.
  useEffect(() => {
    const ask = () => api.isa().then(() => setOnline(true), () => setOnline(false));
    void ask();
    const timer = setInterval(ask, 3000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    void api.breakpoints(stops ? stops.split(",").map(Number) : []).catch(() => {});
  }, [stops]);

  const clocking = now.current.pending !== null;
  return {
    snap, moment, latest: now.current.pending ?? now.current.next ?? snap, loaded, running, online, speed, message, checked, clocking, caught,
    key, mouse, request, type, boot, rewind, catchDevice,
    setSpeed, setMessage, load, step, clock, back, reset, run, pause, inspect, recall, seek, setFaults, alter, diagnose, configureCache, look: lookAtMemory,
  };
}

export type MachineControls = ReturnType<typeof useMachine>;
