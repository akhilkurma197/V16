// Sizes and places of windows, and where the mouse is on the picture. No state here, so tests/geometry.test.ts can check it.

export interface Place { x: number; y: number; w: number; h: number }
export const PICTURE = { w: 256, h: 192 };
/** What a window adds around its contents. */
export const FRAME = { w: 2, h: 37 };
export const LEAST = { w: 258, h: 180 };

/** How many pixels of the laptop make one dot: a whole number, so that all dots are the same size. */
export const zoomFor = (w: number, h: number, ratio: number) =>
  Math.max(1, Math.floor(Math.min(w * ratio / PICTURE.w, h * ratio / PICTURE.h) + 0.002));

/** The dot of the V16 display under a place on the page. Outside the picture it is the nearest dot. */
export function toDot(box: { left: number; top: number; width: number; height: number }, x: number, y: number): [number, number] {
  const at = (v: number, size: number, dots: number) => Math.max(0, Math.min(dots - 1, Math.floor(v * dots / size)));
  return [at(x - box.left, box.width, PICTURE.w), at(y - box.top, box.height, PICTURE.h)];
}

/** Size of a window that shows the picture without a margin. */
export const around = (zoom: number, ratio: number) => ({ w: PICTURE.w * zoom / ratio + FRAME.w, h: PICTURE.h * zoom / ratio + FRAME.h });

/** The size of this place at which the picture just fits. */
export function hug(p: Place, ratio: number): Place {
  return { ...p, ...around(zoomFor(p.w - FRAME.w + 12, p.h - FRAME.h + 12, ratio), ratio) };
}

/** Keeps the title bar where it can be taken hold of. */
export function keepInside(p: Place, area: { w: number; h: number }): Place {
  const w = Math.min(p.w, Math.max(LEAST.w, area.w)), h = Math.min(p.h, Math.max(LEAST.h, area.h));
  return { w, h, x: Math.round(Math.max(90 - w, Math.min(area.w - 90, p.x))), y: Math.round(Math.max(0, Math.min(area.h - 34, p.y))) };
}

export type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export function resized(p: Place, edge: Edge, dx: number, dy: number): Place {
  const next = { ...p };
  if (edge.includes("e")) next.w = Math.max(LEAST.w, p.w + dx);
  if (edge.includes("s")) next.h = Math.max(LEAST.h, p.h + dy);
  if (edge.includes("w")) { next.w = Math.max(LEAST.w, p.w - dx); next.x = p.x + p.w - next.w; }
  if (edge.includes("n")) { next.h = Math.max(LEAST.h, Math.min(p.h - dy, p.y + p.h)); next.y = p.y + p.h - next.h; }
  return next;
}

/** Where a window goes when it is dropped at an edge of the screen. */
export type Dock = "full" | "left" | "right" | "top left" | "top right" | "bottom left" | "bottom right";
export function dockAt(x: number, y: number, area: { w: number; h: number }): Dock | null {
  const near = 8, corner = 90, left = x <= near, right = x >= area.w - near;
  if (left || right) {
    const side = left ? "left" : "right";
    return y < corner ? `top ${side}` : y > area.h - corner ? `bottom ${side}` : side;
  }
  return y <= near - 4 ? "full" : null;
}
export function dockPlace(dock: Dock, area: { w: number; h: number }): Place {
  const w = dock === "full" ? area.w : area.w / 2, half = dock.includes("top") || dock.includes("bottom");
  return { w, h: half ? area.h / 2 : area.h, x: dock.includes("right") ? area.w / 2 : 0, y: dock.includes("bottom") ? area.h / 2 : 0 };
}

/** New windows go to the middle, each a little further down and to the right. */
export function cascade(size: { w: number; h: number }, count: number, area: { w: number; h: number }): Place {
  const step = 30 * (count % 7);
  return keepInside({ ...size, x: (area.w - size.w) / 2 - 60 + step, y: Math.max(8, (area.h - size.h) / 2 - 70 + step) }, area);
}
