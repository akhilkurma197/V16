import { useState } from "react";
import { hex } from "../api";
import type { MachineControls } from "../useMachine";
import { useFrame } from "./display";
import { useKeyboard } from "./keys";
import { Screen } from "./Screen";

/** The computer's monitor, small enough to watch while working in CPU Lab. */
export function Display({ machine }: { machine: MachineControls }) {
  const [focus, setFocus] = useState(false);
  useKeyboard(focus, machine.key);
  return (
    <div className="scroll small-display">
      <div className={focus ? "bezel focus" : "bezel"} tabIndex={0} aria-label="Display. Keys you press here go to the V16 keyboard"
           onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>
        <Screen />
      </div>
      <p className="hint">{focus ? "Your keys go to the V16 keyboard registers." : "Click the display to use the V16 keyboard."}</p>
      <Registers />
    </div>
  );
}

function Registers() {
  const f = useFrame();
  if (!f) return null;
  const d = f.devices;
  const rows: [string, string, string][] = [
    ["F800", "Key waiting", d.key_count ? `yes, ${d.key_count}` : "no"],
    ["F806", "Keys held", hex(d.held)],
    ["F810", "Video mode", `${d.mode} ${["picture", "text", "both", "graphics"][d.mode] ?? ""}`],
    ["F812", "Cursor", d.cursor & 0x8000 ? `row ${d.cursor >> 5 & 15}, column ${d.cursor & 31}` : "hidden"],
    ["F822", "Timer period", `${d.period} ms`],
    ["F830", "Tone", `${d.tone} Hz`],
    ["F840", "Disk position", `${d.disk >> 8}, ${d.disk & 255}`],
    ["F860", "May interrupt", d.enable ? ["keyboard", "timer", "sound"].filter((_, i) => d.enable >> i & 1).join(", ") : "nobody"],
    ["F874", "Program window", d.code_end > d.code_base ? `${hex(d.code_base)}–${hex(d.code_end - 1)}` : "empty"],
  ];
  return (
    <>
      <h3>Device registers</h3>
      <table className="figures"><tbody>{rows.map(([at, name, value]) => <tr key={at}><th><code>{at}</code> {name}</th><td>{value}</td></tr>)}</tbody></table>
    </>
  );
}
