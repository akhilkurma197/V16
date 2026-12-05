// A game controller as keys and mouse of the V16: its buttons press the keys that were chosen in the game's own settings.
import type { MachineControls } from "../useMachine";
import type { State } from "./scene";

const ESC = 27, ENTER = 10, PAUSE = 112;

export class Pad {
  private down = new Set<number>(); private x = -1;
  constructor(private machine: MachineControls) {}

  read(s: State) {
    const p = navigator.getGamepads?.().find((g) => g?.connected);
    if (!p) { if (this.down.size) this.rest(); return; }
    const on = (i: number) => (p.buttons[i]?.value ?? 0) > 0.35, want = new Set<number>(), [x, y] = [p.axes[0] ?? 0, p.axes[1] ?? 0], k = s.keys, race = s.screen === 3;
    const press = (code: number, yes: boolean) => { if (yes && code) want.add(code); };
    if (race) {
      // gas, brake, handbrake, gears, camera, back to the road, look back
      [[7, 0], [6, 1], [0, 4], [5, 5], [4, 6], [3, 7], [2, 8], [11, 9]].forEach(([button, key]) => press(k[key], on(button)));
      press(PAUSE, on(9));
      if (!s.stick) { press(3, x < -0.35); press(4, x > 0.35); }
      press(3, on(14)); press(4, on(15));
    } else {
      press(1, on(12) || y < -0.6); press(2, on(13) || y > 0.6); press(3, on(14) || x < -0.6); press(4, on(15) || x > 0.6);
      press(ENTER, on(0) || on(9));
    }
    press(ESC, on(1) && !race || on(8));
    for (const c of want) if (!this.down.has(c)) this.machine.key(true, c);
    for (const c of this.down) if (!want.has(c)) this.machine.key(false, c);
    this.down = want;
    if (race && s.stick) {                                 // the V16 reads how far the stick is from the middle as a mouse
      const at = Math.round(128 + Math.sign(x) * Math.max(0, Math.abs(x) - 0.08) / 0.92 * 100);
      if (at !== this.x) { this.x = at; this.machine.mouse("move", at, 96, 0); }
    }
  }
  rest() { for (const c of this.down) this.machine.key(false, c); this.down.clear(); }
}
