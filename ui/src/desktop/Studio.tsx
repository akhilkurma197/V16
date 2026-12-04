// V16 Studio: write a program in VC or assembly, translate it on the laptop, put the machine code on the V16 disk, run it there.
import { useEffect, useMemo, useState } from "react";
import { api, type Build, type OsFile } from "../api";
import { Editor } from "../Editor";

const DRAFT = "v16-studio";
const FIRST_VC = `//! title: Hello
//! about: My first window
//! folder: /PROGRAMS
//! icon: app

use ui;

void main() {
    int e, count;
    count = 0;
    fill(0, 0, 256, 192, NAVY);
    letters(2);
    centred(40, "Hello, V16", WHITE + CLEAR);
    letters(1);
    centred(90, "Click, or press a key", SILVER + CLEAR);
    while (1) {
        e = wait_event();
        if (e == KEY && ev_key == KEY_ESC) return;
        if (e == KEY || e == PRESS) {
            count++;
            number_at(116, 112, count, 4, YELLOW + 16 * NAVY);
            tone(440 + 20 * count, 40);
        }
    }
}
`;
const FIRST_ASM = `;! title: Hello
;! about: Writes a line in the terminal
;! flags: console
;! icon: console

; A program starts at its first instruction. Services are called with INT 15 (docs/SYSTEM.md).
start:  LOADI R1, text
        LOADI R0, 2             ; service 2, PUTS: write the text at R1
        INT   15
        LOADI R0, 0             ; service 0, EXIT
        INT   15
text:   .text "Hello from my own program\\n"
        .word 0
`;

interface Draft { name: string; source: string }
interface Props { files: OsFile[]; run: (path: string, lab: boolean) => void; installed: (path: string) => void; on: boolean }

export function Studio({ files, run, installed, on }: Props) {
  const [draft, setDraft] = useState<Draft>(() => { try { return JSON.parse(localStorage.getItem(DRAFT)!) ?? { name: "HELLO", source: FIRST_VC }; } catch { return { name: "HELLO", source: FIRST_VC }; } });
  const [opened, setOpened] = useState(0);                // a new text in the editor
  const [built, setBuilt] = useState<(Build & { of: string }) | null>(null);
  const [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  const [system, setSystem] = useState<{ path: string; file: string; source: string }[]>([]);
  const [side, setSide] = useState<"Problems" | "Assembly">("Problems");
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.os.sources().then(setSystem, () => {}); }, []);
  useEffect(() => {
    localStorage.setItem(DRAFT, JSON.stringify(draft));
    let stale = false;
    const timer = setTimeout(() => api.os.build(draft.name, draft.source).then((b) => { if (!stale) setBuilt({ ...b, of: draft.source }); }, () => {}), 350);
    return () => { stale = true; clearTimeout(timer); };
  }, [draft]);

  const vc = /\/\/!|\b(int|void)\s+main\s*\(/.test(draft.source);
  const mine = useMemo(() => files.filter((f) => f.path.startsWith("/PROGRAMS/SOURCE/")), [files]);
  const open = (d: Draft) => { setDraft(d); setOpened((n) => n + 1); setSaid(null); };
  const pick = async (value: string) => {
    if (value === "vc") return open({ name: "HELLO", source: FIRST_VC });
    if (value === "asm") return open({ name: "HELLOASM", source: FIRST_ASM });
    const s = system.find((p) => p.path === value);
    if (s) return open({ name: `MY${s.path.split("/").at(-1)!.replace(".APP", "")}`.slice(0, 8), source: s.source });
    const f = mine.find((m) => m.path === value);
    if (f) open({ name: f.name.replace(/\..*/, ""), source: (await api.os.text(f.number)).text });
  };
  /** Translates, writes the machine code and the source to the V16 disk, and starts it there. */
  const put = async (then: "" | "run" | "lab") => {
    setBusy(true);
    try {
      const r = await api.os.install(draft.name, draft.source);
      setSaid({ bad: false, text: `${r.path} is on the V16 disk: ${r.words.toLocaleString()} words, ${r.code.toLocaleString()} bytes of code.` });
      installed(r.path);
      if (then) run(r.path, then === "lab");
    } catch (e) { setSaid({ bad: true, text: (e as Error).message }); }
    setBusy(false);
  };
  const errors = built?.of === draft.source ? built.errors : [], fine = built?.of === draft.source && !errors.length;

  return (
    <div className="tool studio">
      <div className="studio-bar">
        <select aria-label="Open a program" value="" onChange={(e) => void pick(e.target.value)}>
          <option value="" disabled>Open…</option>
          <optgroup label="New"><option value="vc">Window program in VC</option><option value="asm">Terminal program in assembly</option></optgroup>
          {mine.length > 0 && <optgroup label="On the V16 disk">{mine.map((f) => <option key={f.path} value={f.path}>{f.name}</option>)}</optgroup>}
          <optgroup label="Copy a program of the system">{system.map((s) => <option key={s.path} value={s.path}>{s.file}</option>)}</optgroup>
        </select>
        <input value={draft.name} maxLength={8} aria-label="Name on the disk" spellCheck={false} onChange={(e) => setDraft({ ...draft, name: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })} />
        <span className="grow">{vc ? "VC" : "Assembly"}{fine ? `, ${built!.words.toLocaleString()} words` : ""}</span>
        <button disabled={!fine || !on || busy || !draft.name} onClick={() => void put("")}>Save to V16 disk</button>
        <button disabled={!fine || !on || busy || !draft.name} onClick={() => void put("lab")} title="Starts it and stops at its first instruction in CPU Lab, where you can step and set breakpoints">Debug</button>
        <button className="strong" disabled={!fine || !on || busy || !draft.name} onClick={() => void put("run")}>Run</button>
      </div>
      <div className="studio-edit"><Editor key={`${opened}${vc}`} vc={vc} source={draft.source} errors={errors} current={null} onChange={(source) => setDraft((d) => ({ ...d, source }))} onBreakpoints={() => {}} /></div>
      <nav className="tabs" role="tablist">
        {(["Problems", "Assembly"] as const).map((t) => <button key={t} role="tab" aria-selected={side === t} onClick={() => setSide(t)}>{t}{t === "Problems" && errors.length ? ` (${errors.length})` : ""}</button>)}
        {said && <span className={said.bad ? "said bad" : "said"} role="status">{said.text}</span>}
      </nav>
      <div className="studio-out">
        {side === "Problems"
          ? errors.length ? <ul>{errors.slice(0, 30).map((e, i) => <li key={i}><b>Line {e.line}</b> {e.message}</li>)}</ul>
            : <p className="quiet">{on ? "No problems. Translating happens on the laptop; the V16 gets only the machine code." : "Switch the V16 on to save and run this."}</p>
          : <pre>{built?.assembly}</pre>}
      </div>
    </div>
  );
}
