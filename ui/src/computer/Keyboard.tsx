import { memo } from "react";

const ROWS: [string, number, string?][][] = [
  [["Esc", 27, "w"], ..."1234567890".split("").map((c) => [c, c.charCodeAt(0)] as [string, number]), ["−", 45], ["+", 43], ["Back", 8, "w"]],
  [..."QWERTYUIOP".split("").map((c) => [c, c.charCodeAt(0) + 32] as [string, number]), ["*", 42], ["/", 47], ["Enter", 10, "ww"]],
  [..."ASDFGHJKL".split("").map((c) => [c, c.charCodeAt(0) + 32] as [string, number]), [".", 46], [",", 44], ["(", 40], ["↑", 1], [")", 41]],
  [..."ZXCVBNM".split("").map((c) => [c, c.charCodeAt(0) + 32] as [string, number]), ["Space", 32, "www"], ["←", 3], ["↓", 2], ["→", 4]],
];
const NAMES: Record<string, string> = { "−": "Minus", "↑": "Up", "↓": "Down", "←": "Left", "→": "Right" };

/** Shows the keys that are down, and works with a mouse. Every press goes to the keyboard device. */
export const Keyboard = memo(function Keyboard({ held, send }: { held: ReadonlySet<number>; send: (down: boolean, code: number) => void }) {
  return (
    <div className="keyboard" role="group" aria-label="Keyboard">
      {ROWS.map((row, i) => (
        <div key={i}>
          {row.map(([label, code, wide]) => {
            const down = held.has(code) || (code >= 97 && code <= 122 && held.has(code - 32));
            return (
              <button key={label} tabIndex={-1} aria-label={NAMES[label] ?? label} className={`${wide ?? ""} ${down ? "down" : ""}`}
                      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); send(true, code); }}
                      onLostPointerCapture={() => send(false, code)}>
                {label}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
});
