import { useEffect, useRef, useState } from "react";
import { DOTS, frames, paint } from "./display";

/** The glass of the monitor. It redraws when a frame arrives, without rendering anything in React. */
export function Screen() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [k, setK] = useState(3);

  // As many canvas pixels for each dot as the place on the page needs, so dots keep sharp edges.
  useEffect(() => {
    const box = canvas.current!;
    const watch = new ResizeObserver(() => setK(Math.max(1, Math.min(8, Math.ceil(box.clientWidth * devicePixelRatio / DOTS.w)))));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const g = canvas.current!.getContext("2d")!;
    let waiting = 0;
    const draw = () => { waiting = 0; const frame = frames.get(); if (frame) paint(g, frame, k); };
    const ask = () => { waiting ||= requestAnimationFrame(draw); };
    draw();
    const stop = frames.subscribe(ask);
    return () => { stop(); cancelAnimationFrame(waiting); };
  }, [k]);

  return <canvas ref={canvas} className="glass" width={DOTS.w * k} height={DOTS.h * k} role="img" aria-label="Display of the V16 computer" />;
}
