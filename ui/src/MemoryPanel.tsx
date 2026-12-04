import { useEffect, useState } from "react";
import { decimal, hex, type Snapshot } from "./api";

const PLACES: [string, number][] = [["Vectors", 0], ["Low", 0x60], ["Code", 0x100], ["Data", 0x2000], ["Stack", 0xef00], ["Devices", 0xf800]];
const STACK_TOP = 0xf000;

interface Props { snap: Snapshot; look: (address: number) => void }

export function MemoryPanel({ snap, look }: Props) {
  const [follow, setFollow] = useState(true);
  const [asDecimal, setAsDecimal] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [goto, setGoto] = useState("");

  const { base, words } = snap.memory;
  const reads = new Set<number>(), writes = new Set<number>();
  let latest: number | null = null;
  for (const e of snap.log[0]?.events ?? []) {
    if (e.kind === "mem_write") writes.add(e.a);
    else if (e.kind === "mem_read") reads.add(e.a);
    else continue;
    latest = e.a;
  }

  // Keep the last data access in view. Stack traffic has its own list below.
  const target = latest !== null && latest < 0xeb00 && latest >= 0x20 ? latest : null;
  useEffect(() => {
    if (follow && target !== null && (target < base || target >= base + words.length * 2)) look(target & 0xff00);
  }, [follow, target, base]);

  const jump = (address: number) => { setFollow(false); look(address); };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^(0x)?[0-9a-f]{1,4}$/i.test(goto.trim())) return;
    const value = parseInt(goto, 16);
    jump(value);
    setPicked(value & 0xfffe);
  };

  const value = picked === null ? undefined : words[(picked - base) / 2];

  return (
    <>
      <section className="panel memory">
        <header>
          <h2>Memory</h2>
          <label title="Move the view to each data access">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />Follow
          </label>
          <label><input type="checkbox" checked={asDecimal} onChange={(e) => setAsDecimal(e.target.checked)} />Decimal</label>
        </header>
        <div className="places">
          {PLACES.map(([name, address]) => <button key={name} onClick={() => jump(address)}>{name}</button>)}
          <form onSubmit={submit}>
            <input value={goto} onChange={(e) => setGoto(e.target.value)} placeholder="Hex address" aria-label="Go to hex address" />
          </form>
        </div>
        <div className="scroll">
          <table className={asDecimal ? "hexdump decimal" : "hexdump"}>
            <thead><tr><th />{Array.from({ length: 8 }, (_, i) => <th key={i}>+{hex(i * 2, 1)}</th>)}</tr></thead>
            <tbody>
              {Array.from({ length: words.length / 8 }, (_, row) => (
                <tr key={row}>
                  <th>{hex(base + row * 16)}</th>
                  {words.slice(row * 8, row * 8 + 8).map((word, i) => {
                    const address = base + row * 16 + i * 2;
                    const state = writes.has(address) ? "write" : reads.has(address) ? "read" : word ? "" : "zero";
                    return (
                      <td key={i} className={address === picked ? `${state} picked` : state}
                          onMouseEnter={() => setPicked(address)}>{asDecimal ? word : hex(word)}</td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer>
          {value === undefined
            ? "Point at a word to inspect it"
            : `${hex(picked!)}: ${hex(value)} = ${decimal(value)}`}
        </footer>
      </section>

      <section className="panel stack">
        <header>
          <h2>Stack</h2>
          <span>{Math.max(0, (STACK_TOP - snap.state.sp) / 2)} of 512 words</span>
        </header>
        <div className="scroll">
          {snap.stack.length === 0
            ? <p className="empty">Empty. PUSH, CALL and INT add words here.</p>
            : (
              <ol>
                {snap.stack.map((word, i) => {
                  const address = snap.state.sp + i * 2;
                  return (
                    <li key={address} className={writes.has(address) ? "write" : ""}>
                      <span>{hex(address)}</span><b>{hex(word)}</b><span>{word}</span>{i === 0 && <em>SP</em>}
                    </li>
                  );
                })}
              </ol>
            )}
        </div>
      </section>
    </>
  );
}
