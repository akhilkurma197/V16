// From the keys of the laptop to the codes the keyboard device understands.
import { useEffect, useRef } from "react";

const NAMED: Record<string, number> = {
  ArrowUp: 1, ArrowDown: 2, ArrowLeft: 3, ArrowRight: 4, Backspace: 8, Enter: 10, Escape: 27,
};

export function codeOf(key: string): number {
  if (NAMED[key]) return NAMED[key];
  return key.length === 1 && key >= " " && key <= "~" ? key.charCodeAt(0) : 0;
}

/** Passes key presses to the computer while `on`, except those meant for a form or the browser. */
export function useKeyboard(on: boolean, send: (down: boolean, code: number) => void) {
  const pass = useRef(send);
  pass.current = send;
  useEffect(() => {
    if (!on) return;
    const down = new Map<string, number>();              // physical key -> code it sent
    const press = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || (e.target as Element).closest?.(".cm-editor, input:not([type=radio]), select")) return;
      const code = codeOf(e.key);
      if (!code) return;
      e.preventDefault();                                // also keeps Space from pressing a button that has the focus
      down.set(e.code, code);
      pass.current(true, code);
    };
    const release = (e: KeyboardEvent) => {
      const code = down.get(e.code);
      if (!code) return;
      e.preventDefault();
      down.delete(e.code);
      pass.current(false, code);
    };
    const letGo = () => { for (const code of down.values()) pass.current(false, code); down.clear(); };
    addEventListener("keydown", press);
    addEventListener("keyup", release);
    addEventListener("blur", letGo);
    return () => { removeEventListener("keydown", press); removeEventListener("keyup", release); removeEventListener("blur", letGo); letGo(); };
  }, [on]);
}
