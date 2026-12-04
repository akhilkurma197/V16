// The logic analyser: every signal of the hardware model, clock cycle by clock cycle. Its cursor is
// the present moment, so moving it moves the whole computer.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, hex, type WaveStep } from "./api";
import { SIGNALS, type Cycle, type Model } from "./hardware";
import type { MachineControls } from "./useMachine";

const COUNT = 40;                          // instructions on one page
const ROW = 22, RULER = 38;
const ZOOMS = [14, 26, 60];                // pixels for a clock cycle
const MHZ = 2.4;

interface Channel {
  id: string; name: string; title: string;
  kind: "register" | "port" | "address" | "data" | "memory"; index: number;      // how the server finds it
  width: number;
  value: (c: Cycle) => number | null;      // null when nothing uses the wires
  text?: (value: number) => string;
  tone: "data" | "address" | "control";
}

const inUse = (c: Cycle) => c.access !== 0;

/** Everything that can be shown, by group. */
function catalogue(model: Model): [string, Channel[]][] {
  const port = (id: string, name: string, title: string, at: number, width: number, tone: Channel["tone"], text?: Channel["text"]): Channel =>
    ({ id, name, title, kind: "port", index: at, width, tone, text, value: (c) => c.ports[at] });
  const output = (part: string, name: string, label: string, title: string, tone: Channel["tone"] = "data") => {
    const c = model.circuit(part), from = c.out.find((o) => o.name === name) ? ">" : "<";
    return port(`${part}${from}${name}`, label, title, model.port(`${part}${from}${name}`), (from === ">" ? c.out : c.in).find((o) => o.name === name)!.nodes.length, tone);
  };
  return [
    ["Buses", [
      { id: "address", name: "Address", title: "Address sent to memory or a device", kind: "address", index: 0, width: 16, tone: "address", value: (c) => (inUse(c) ? c.address : null) },
      { id: "data", name: "Data", title: "Word read or written", kind: "data", index: 0, width: 16, tone: "data", value: (c) => (inUse(c) ? c.data : null) },
    ]],
    ["Registers", model.structure.registers.map((name, i): Channel => ({
      id: `r:${name}`, name, title: `Register ${name}. It changes only on a clock edge`, kind: "register", index: i, value: (c) => c.before[i],
      width: name === "PEND" ? 1 : name === "STATE" || name === "FLAGS" || name === "VEC" ? 4 : 16,
      tone: name === "STATE" || name === "VEC" || name === "PEND" ? "control" : /PC|SP/.test(name) ? "address" : "data",
      text: name === "STATE" ? (v) => model.structure.states[v] ?? "?" : undefined,
    }))],
    ["Control signals", SIGNALS.map((s) => port(`s:${s.name}`, s.name, s.about, model.signalAt(s.name),
      model.circuit(s.part).out.find((o) => o.name === s.name)!.nodes.length, "control", s.values && ((v) => s.values![v] ?? String(v))))],
    ["Inside the datapath", [
      output("alu", "A", "ALU A", "First input of the ALU"), output("alu", "B", "ALU B", "Second input of the ALU"),
      output("alu", "R", "ALU result", "What the ALU calculates, wanted or not"), output("alu", "F", "ALU flags", "Z, C, N and V from the ALU"),
      output("muxWB", "Y", "Write back", "The word waiting at the register bank"),
      output("trap", "TrapReq", "TrapReq", "An exception begins", "control"), output("interrupt", "Take", "Interrupt", "A device interrupt is taken", "control"),
      output("address", "IO", "Device access", "The address belongs to a device", "control"), output("sequencer", "Wait", "Wait", "Memory or the multiplier is not ready", "control"),
    ]],
  ];
}

const memoryWord = (address: number): Channel => ({
  id: `m:${address}`, name: `[${hex(address)}]`, title: `Words stored at address ${hex(address)}`, kind: "memory", index: address, width: 16, tone: "data",
  value: (c) => (c.access === 2 && c.address === address && !c.wait ? c.data : null),
});

// The choice survives closing the analyser.
const kept = { ids: ["r:STATE", "r:PC", "address", "data", "s:MemRead", "s:MemWrite", "s:AOWrite", "r:ALUOut", "s:RegWrite", "r:R1"], zoom: 2 };

interface Column { instruction: number; index: number; cycle: Cycle; healthy: Cycle | null }
interface Place { instruction: number; cycle: number }

export function Waves({ model, machine, sources }: { model: Model; machine: MachineControls; sources: Map<number, string> }) {
  const { latest, moment } = machine;
  const groups = useMemo(() => catalogue(model), [model]);
  const all = useMemo(() => new Map(groups.flatMap(([, list]) => list.map((c) => [c.id, c]))), [groups]);
  const [ids, setIds] = useState(kept.ids);
  const [zoom, setZoom] = useState(kept.zoom);
  Object.assign(kept, { ids, zoom });
  const [chosen, setChosen] = useState("r:PC");
  const [first, setFirst] = useState(0);
  const [page, setPage] = useState<{ first: number; take: number; steps: WaveStep[] }>({ first: 0, take: -1, steps: [] });
  const [marker, setMarker] = useState<{ take: number; number: number } | null>(null);
  const [busy, setBusy] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const [oldest, newest, take] = latest?.recorded ?? [0, 0, 0];
  const at: Place = { instruction: moment?.past ?? latest?.state.instructions ?? 0, cycle: moment?.index ?? 0 };
  const faults = latest?.faults.join(";") ?? "";
  const channels = ids.map((id) => all.get(id) ?? memoryWord(Number(id.slice(2))));
  const picked = channels.find((c) => c.id === chosen);
  const W = ZOOMS[zoom];

  // Keep the present moment on the page, with a little of what comes after it if that is known.
  useEffect(() => {
    setFirst((now) => (at.instruction > now && at.instruction <= now + COUNT && now >= oldest ? now : Math.max(oldest, Math.min(newest, at.instruction + 8) - COUNT, 0)));
  }, [at.instruction, newest, oldest, take]);

  const end = Math.min(newest, first + COUNT);
  useEffect(() => {
    let stale = false;
    if (end <= first) setPage({ first, take, steps: [] });
    else api.waves(first, COUNT).then((p) => { if (!stale) setPage({ ...p, take }); }, () => {});
    return () => { stale = true; };
  }, [first, end, take, faults]);

  const columns = useMemo(() => {
    const state = model.register("STATE");
    return page.steps.flatMap((step, i) => step.cycles.map((cycle, index): Column => {
      const twin = step.healthy?.[index];
      return { instruction: page.first + i + 1, index, cycle, healthy: twin && twin.before[state] === cycle.before[state] ? twin : null };
    }));
  }, [model, page]);
  const now = columns.findIndex((c) => c.instruction === at.instruction && c.index === at.cycle);
  const here = columns[now];

  useEffect(() => {
    const el = box.current;
    if (!el || now < 0) return;
    const x = now * W, room = el.clientWidth - NAMES;
    if (x < el.scrollLeft + W || x + 2 * W > el.scrollLeft + room) el.scrollLeft = Math.max(0, x - room * 0.7);
  }, [now, columns, W]);

  // Dragging asks for many moments. Only the latest one matters.
  const wanted = useRef<Place | null>(null), moving = useRef(false), drag = useRef(false);
  const move = async (to: Place) => {
    wanted.current = to;
    if (moving.current) return;
    moving.current = true;
    while (wanted.current) {
      const next: Place = wanted.current;
      wanted.current = null;
      await machine.seek(next.instruction, next.cycle);
    }
    moving.current = false;
  };
  const place = (c: Column | undefined) => { if (c) void move({ instruction: c.instruction, cycle: c.index }); };
  const under = (e: React.PointerEvent<HTMLElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    return columns[Math.max(0, Math.min(columns.length - 1, Math.floor(x / W)))];
  };
  const last = useRef<Column | undefined>(undefined);

  const find = async (forward: boolean) => {
    if (!picked) return;
    setBusy("find");
    try {
      const found = await api.find(picked.kind, picked.index, at, forward);
      if (found) await move(found);
      else machine.setMessage({ tone: "info", text: `${picked.name} does not change ${forward ? "after" : "before"} this moment in the recording.` });
    } catch (e) { machine.setMessage({ tone: "bad", text: (e as Error).message }); }
    setBusy("");
  };
  const save = async () => {
    setBusy("save");
    try {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([await api.vcd()], { type: "text/plain" }));
      link.download = "v16.vcd";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (e) { machine.setMessage({ tone: "bad", text: (e as Error).message }); }
    setBusy("");
  };

  const mark = marker?.take === take ? marker : null;
  const apart = mark && here ? here.cycle.number - mark.number : null;
  const markAt = mark ? columns.findIndex((c) => mark.number >= c.cycle.number && mark.number < c.cycle.number + c.cycle.repeat) : -1;
  const still = machine.running;
  const width = columns.length * W;

  return (
    <div className="analyser">
      <div className="tools">
        <select value="" aria-label="Add a signal" onChange={(e) => { const id = e.target.value; setIds((l) => (l.includes(id) ? l : [...l, id])); setChosen(id); }}>
          <option value="" disabled>Add a signal</option>
          {groups.map(([name, list]) => <optgroup key={name} label={name}>{list.filter((c) => !ids.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
        </select>
        <Watch add={(address) => { const id = `m:${address}`; setIds((l) => (l.includes(id) ? l : [...l, id])); setChosen(id); }} />
        <span className="group">
          <button disabled={still || !picked || !!busy} onClick={() => void find(false)} title={`Goes back to the latest change of ${picked?.name ?? "the chosen signal"}`}>{busy === "find" ? "Searching…" : "Previous change"}</button>
          <button disabled={still || !picked || !!busy} onClick={() => void find(true)} title={`Goes on to the next change of ${picked?.name ?? "the chosen signal"}`}>Next change</button>
        </span>
        <span className="group">
          <button disabled={first <= oldest} onClick={() => setFirst(Math.max(oldest, first - COUNT + 5))}>Earlier</button>
          <button disabled={end >= newest} onClick={() => setFirst(Math.min(newest - COUNT, first + COUNT - 5))}>Later</button>
        </span>
        <span className="group">
          <button disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} aria-label="Show more cycles">−</button>
          <button disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} aria-label="Show fewer cycles">+</button>
        </span>
        <button className={mark ? "apart" : ""} disabled={!here && !mark} aria-pressed={!!mark} onClick={() => setMarker(mark || !here ? null : { take, number: here.cycle.number })}
                title={mark ? "Time from the marker to the cursor. Press to remove the marker" : "Measures the time from here to the cursor"}>{!mark ? "Set marker" : apart === null ? "Remove marker" : `${Math.abs(apart).toLocaleString()} ${Math.abs(apart) === 1 ? "cycle" : "cycles"}, ${(Math.abs(apart) / MHZ).toFixed(1)} µs`}</button>
        <button className="save" disabled={!newest || still || !!busy} onClick={() => void save()} title="The last 1,000 instructions with every signal, for GTKWave and other waveform viewers">{busy === "save" ? "Saving…" : "Save VCD"}</button>
      </div>
      {!columns.length
        ? <p className="empty">{newest ? "Reading the recording…" : "Press Clock, Step or Run. Every signal is recorded, and the cursor moves the whole computer through the recording."}</p>
        : (
          <div className="scroll waves" ref={box}>
            <div className="names" style={{ width: NAMES }}>
              <div className="corner" style={{ height: RULER }}><span className="source sR">Cycle accurate</span></div>
              <div className="name" style={{ height: ROW }}><b>Clock</b></div>
              {channels.map((c) => {
                const value = here && (moment?.edge && c.kind === "register" ? here.cycle.after[c.index] : c.value(here.cycle));
                return (
                  <div key={c.id} className={c.id === chosen ? "name chosen" : "name"} style={{ height: ROW }}>
                    <button onClick={() => setChosen(c.id)} aria-pressed={c.id === chosen} title={c.title}><b>{c.name}</b><span className={c.tone}>{value == null ? "" : show(c, value)}</span></button>
                    <button className="remove" aria-label={`Remove ${c.name}`} onClick={() => setIds((l) => l.filter((id) => id !== c.id))}>×</button>
                  </div>
                );
              })}
            </div>
            <div className="plot" style={{ width }} role="slider" tabIndex={0} aria-label="Present moment" aria-valuemin={1} aria-valuemax={newest} aria-valuenow={at.instruction}
                 aria-valuetext={`Instruction ${at.instruction}, clock cycle ${here?.cycle.number ?? ""}`}
                 onPointerDown={(e) => { if (still || e.button) return; drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); last.current = under(e); place(last.current); }}
                 onPointerMove={(e) => { if (!drag.current) return; const c = under(e); if (c !== last.current) { last.current = c; place(c); } }}
                 onPointerUp={() => { drag.current = false; }} onPointerCancel={() => { drag.current = false; }}
                 onKeyDown={(e) => {
                   const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                   if (!by || still || now < 0) return;
                   e.preventDefault();
                   const next = columns[now + by];
                   if (next) place(next);
                   else if (by > 0 && at.instruction < newest) void move({ instruction: at.instruction + 1, cycle: 0 });
                   else if (by < 0 && at.instruction - 1 > oldest) void move({ instruction: at.instruction - 1, cycle: 99 });
                 }}>
              <Ruler columns={columns} steps={page.steps} first={page.first} sources={sources} W={W} />
              <svg width={width} height={ROW * (channels.length + 1)}>
                <Grid columns={columns} W={W} height={ROW * (channels.length + 1)} />
                <ClockRow columns={columns} W={W} />
                {channels.map((c, i) => <Trace key={c.id} channel={c} columns={columns} W={W} y={ROW * (i + 1)} />)}
              </svg>
              {now >= 0 && now < columns.length - 1 && <i className="future" style={{ left: (now + 1) * W, width: width - (now + 1) * W }} />}
              {markAt >= 0 && <i className="marker" style={{ left: markAt * W }} />}
              {now >= 0 && <i className="cursor" style={{ left: now * W, width: W }} />}
            </div>
          </div>
        )}
    </div>
  );
}
const NAMES = 176;

const show = (c: Channel, value: number) => (c.text ? c.text(value) : c.width === 1 ? String(value) : c.width === 4 ? value.toString(2).padStart(4, "0") : c.width < 4 ? String(value) : hex(value));

/** A word of memory to watch. */
function Watch({ add }: { add: (address: number) => void }) {
  const [text, setText] = useState("");
  const address = /^[0-9a-f]{1,4}$/i.test(text) ? parseInt(text, 16) & 0xfffe : null;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (address !== null) { add(address); setText(""); } }}>
      <input value={text} onChange={(e) => setText(e.target.value.trim())} maxLength={4} placeholder="Address" aria-label="Memory address in hexadecimal" title="Shows every word stored at this address" />
      <button disabled={address === null}>Watch</button>
    </form>
  );
}

function Ruler({ columns, steps, first, sources, W }: { columns: Column[]; steps: WaveStep[]; first: number; sources: Map<number, string>; W: number }) {
  let x = 0;
  const digits = columns.at(-1)!.cycle.number.toLocaleString().length, apart = Math.ceil((digits * 6.2 + 10) / W);
  return (
    <svg className="ruler" width={columns.length * W} height={RULER}>
      {steps.map((s, i) => {
        const from = x, w = s.cycles.length * W;
        x += w;
        const text = (s.text !== "device interrupt" && sources.get(s.pc)) || s.text, fits = Math.floor((w - 10) / 6.7);
        return (
          <g key={i}>
            <title>{`${(first + i + 1).toLocaleString()}. ${text}`}</title>
            <path d={`M${from + 0.5} 0 V${RULER}`} />
            <text className={s.difference ? "wrong" : "op"} x={from + 6} y={15}>{text.length > fits ? text.slice(0, Math.max(0, fits)) : text}</text>
          </g>
        );
      })}
      {columns.map((c, i) => i % apart === 0 && <text key={i} x={i * W + W / 2} y={32} textAnchor="middle">{c.cycle.number.toLocaleString()}</text>)}
    </svg>
  );
}

function Grid({ columns, W, height }: { columns: Column[]; W: number; height: number }) {
  return <path className="grid" d={columns.map((c, i) => (c.index ? "" : `M${i * W + 0.5} 0 V${height}`)).join("")} />;
}

/** Rises where a cycle begins. Waiting cycles are folded into one column. */
function ClockRow({ columns, W }: { columns: Column[]; W: number }) {
  const high = 5, low = ROW - 5;
  return (
    <g>
      <path className="wave-line clock" d={columns.map((c, i) => (c.cycle.wait && c.cycle.repeat > 1 ? `M${i * W} ${low} H${i * W + W}` : `M${i * W} ${low} V${high} H${i * W + W / 2} V${low} H${i * W + W}`)).join("")} />
      {columns.map((c, i) => c.cycle.wait && c.cycle.repeat > 1 && <text key={i} className="wave-text" x={i * W + W / 2} y={ROW / 2 + 2} textAnchor="middle">{W < 20 ? "…" : `× ${c.cycle.repeat}`}</text>)}
    </g>
  );
}

/** One signal. Red where a broken board differs from a healthy one. */
function Trace({ channel, columns, W, y }: { channel: Channel; columns: Column[]; W: number; y: number }) {
  return useMemo(() => {
    const high = 4, low = ROW - 5, middle = (high + low) / 2;
    const spans: { from: number; to: number; value: number | null; wrong: boolean }[] = [];
    columns.forEach((c, i) => {
      const value = channel.value(c.cycle), wrong = c.healthy !== null && channel.value(c.healthy) !== value, before = spans.at(-1);
      // A word stored twice in a row is two events.
      if (before && before.value === value && before.wrong === wrong && !(channel.kind === "memory" && value !== null)) before.to = i + 1;
      else spans.push({ from: i, to: i + 1, value, wrong });
    });
    return (
      <g className={channel.tone} transform={`translate(0 ${y})`}>
        {spans.map(({ from, to, value, wrong }, k) => {
          const a = from * W, b = to * W, tone = wrong ? " wrong" : "", before = k ? spans[k - 1].value : value;
          if (channel.width === 1) {
            const level = value ? high : low;
            return <path key={k} className={`wave-line${value ? " on" : ""}${tone}`} d={`M${a} ${before ? high : low} V${level} H${b}`} />;
          }
          if (value === null) return <path key={k} className="wave-line" d={`M${a} ${middle} H${b}`} />;
          const text = show(channel, value), s = Math.min(3, W / 5);
          return (
            <g key={k}>
              <path className={`wave-bus${tone}`} d={`M${a} ${middle} L${a + s} ${high} H${b - s} L${b} ${middle} L${b - s} ${low} H${a + s} Z`} />
              {b - a > text.length * 6 + 4 && <text className={`wave-text${tone}`} x={(a + b) / 2} y={middle + 4} textAnchor="middle">{text}</text>}
            </g>
          );
        })}
      </g>
    );
  }, [channel.id, columns, W, y]);
}
