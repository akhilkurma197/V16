// The picture of one V16 program. The processor drew every dot of it; this turns them into pixels and
// reports where the mouse is on them.
import { useEffect, useRef, useState } from "react";
import { api, type Frame } from "../api";
import { frames, paint, paintVideo } from "../computer/display";
import type { MachineControls } from "../useMachine";
import { PICTURE, toDot, zoomFor } from "./geometry";

const BUTTON = [1, 3, 2];                        // left, middle, right of the browser -> those of the mouse device
const WHEEL = 90;

interface Props {
  surface: number;                               // the part of video memory this program draws in
  shown: boolean;                                // it is the one on the V16 display now
  active: boolean;                               // and its window is in front, so the mouse belongs to it
  machine: MachineControls;
  cursor?: string;
}

export function AppScreen({ surface, shown, active, machine, cursor }: Props) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(2);
  const last = useRef<Frame | string | null>(null);        // what is on the canvas, to draw it again in another size
  const wheel = useRef(0), pressed = useRef(0);

  useEffect(() => {
    const box = host.current!, measure = () => setZoom(zoomFor(box.clientWidth, box.clientHeight, devicePixelRatio));
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    addEventListener("resize", measure);                   // zooming the page changes the ratio
    return () => { watch.disconnect(); removeEventListener("resize", measure); };
  }, []);

  useEffect(() => {
    const g = canvas.current!.getContext("2d")!;
    const show = () => { const l = last.current; if (typeof l === "string") paintVideo(g, l, zoom); else if (l) paint(g, l, zoom); };
    show();
    if (!shown) {
      // Another program has the display. This one left its picture in video memory.
      if (!last.current) api.os.surface(surface).then((r) => { last.current ??= r.video; show(); }, () => {});
      return;
    }
    let waiting = 0, drawn: Frame | string | null = null;
    const draw = () => {
      waiting = 0;
      const f = frames.get();
      if (!f || f.devices.mode === 3 && (f.devices.surface !== surface || !f.video)) return;
      const next = f.devices.mode === 3 ? f.video! : f;
      if (next === drawn) return;
      drawn = last.current = next;
      show();
    };
    const ask = () => { waiting ||= requestAnimationFrame(draw); };
    draw();
    const stop = frames.subscribe(ask);
    return () => { stop(); cancelAnimationFrame(waiting); };
  }, [shown, surface, zoom]);

  const tell = (event: "move" | "press" | "release" | "leave", e: React.PointerEvent | React.MouseEvent, button = 0) => {
    if (active && shown) machine.mouse(event, ...toDot(canvas.current!.getBoundingClientRect(), e.clientX, e.clientY), button);
  };
  const size = { width: PICTURE.w * zoom, height: PICTURE.h * zoom };
  return (
    <div className="app-screen" ref={host}>
      <canvas ref={canvas} {...size} style={{ width: size.width / devicePixelRatio, height: size.height / devicePixelRatio, cursor: active ? cursor : undefined }}
              role="img" aria-label="Picture of the program"
              onContextMenu={(e) => e.preventDefault()}
              onPointerMove={(e) => tell("move", e)}
              onPointerDown={(e) => {
                if (!active || !shown) return;             // this click only brings the window to the front
                e.currentTarget.setPointerCapture(e.pointerId);
                pressed.current |= 1 << e.button;
                tell("press", e, BUTTON[e.button] ?? 1);
              }}
              onPointerUp={(e) => {
                if (!(pressed.current >> e.button & 1)) return;
                pressed.current &= ~(1 << e.button);
                tell("release", e, BUTTON[e.button] ?? 1);
              }}
              onPointerCancel={(e) => { if (pressed.current) tell("release", e, 1); pressed.current = 0; }}
              onPointerLeave={(e) => { if (!pressed.current) tell("leave", e); }}
              onWheel={(e) => {
                if (!active || !shown) return;
                wheel.current += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
                const at = toDot(canvas.current!.getBoundingClientRect(), e.clientX, e.clientY);
                for (let n = 0; Math.abs(wheel.current) >= WHEEL && n < 4; n++) {
                  machine.mouse(wheel.current < 0 ? "wheel up" : "wheel down", ...at, 0);
                  wheel.current -= Math.sign(wheel.current) * WHEEL;
                }
              }} />
    </div>
  );
}
