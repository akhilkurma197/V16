import { memo, useEffect, useRef } from "react";
import { bits, hex, type Assembly } from "./api";

function grouped(word: number): string {
  const b = bits(word).join("");
  return `${b.slice(0, 6)} ${b.slice(6, 9)} ${b.slice(9, 12)} ${b.slice(12)}`;
}

/** The assembler's output: address, machine code in hex and binary, source. */
export const Listing = memo(function Listing({ assembly, pc, recall }: {
  assembly: Assembly | null; pc: number | null;
  /** Puts the latest run of the instruction at an address on the board, if it has run. */
  recall: (address: number) => (() => void) | null;
}) {
  const current = useRef<HTMLTableRowElement>(null);
  useEffect(() => { void current.current?.scrollIntoView({ block: "nearest", inline: "start" }); }, [pc]);
  if (!assembly) return <p className="empty">Write a program above to see its machine code.</p>;
  if (assembly.errors.length)
    return (
      <ul className="errors">
        {assembly.errors.map((e, i) => <li key={i}><b>Line {e.line}</b> {e.message}</li>)}
      </ul>
    );
  return (
    <table className="listing">
      <thead><tr><th>Address</th><th>Hex</th><th>Binary</th><th>Source</th></tr></thead>
      <tbody>
        {assembly.rows.map((row) => {
          const shown = row.words.slice(0, 4);
          const show = row.kind === "code" ? recall(row.address) : null;
          const hidden = row.words.length - shown.length;
          return (
            <tr key={row.address} className={row.address === pc ? "current" : row.kind}
                ref={row.address === pc ? current : undefined}>
              <td>{hex(row.address)}</td>
              <td>{shown.map((w, i) => <div key={i}>{hex(w)}</div>)}</td>
              <td className="binary">
                {shown.map((w, i) => <div key={i}>{row.kind === "code" && i === 0 ? grouped(w) : bits(w).join("")}</div>)}
                {hidden > 0 && <div>and {hidden} more words</div>}
              </td>
              <td>{show ? <button onClick={show} title="Show what the hardware did">{row.source}</button> : row.source}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
});
