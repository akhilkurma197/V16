// node --test ui/geometry.test.ts          (tests/test_desktop.py runs it with the others)
import assert from "node:assert/strict";
import { test } from "node:test";
import { around, cascade, dockAt, dockPlace, hug, keepInside, LEAST, resized, toDot, zoomFor, type Edge } from "./src/desktop/geometry.ts";

test("every dot of the picture is hit by the pixels that show it, whatever the size and the place", () => {
  for (const ratio of [1, 1.25, 1.5, 2, 3]) for (const zoom of [1, 2, 3, 5]) {
    const box = { left: 17.4, top: -33.2, width: 256 * zoom / ratio, height: 192 * zoom / ratio };
    for (let x = 0; x < 256; x += 5) for (let y = 0; y < 192; y += 7) for (const part of [0.02, 0.5, 0.98])
      assert.deepEqual(toDot(box, box.left + (x + part) * zoom / ratio, box.top + (y + part) * zoom / ratio), [x, y]);
  }
});
test("outside the picture it is the nearest dot", () => {
  const box = { left: 100, top: 50, width: 512, height: 384 };
  assert.deepEqual(toDot(box, -500, 60), [0, 5]);
  assert.deepEqual(toDot(box, 9999, 9999), [255, 191]);
  assert.deepEqual(toDot(box, 612, 434), [255, 191]);
});
test("a dot is a whole number of pixels", () => {
  assert.equal(zoomFor(512, 384, 1), 2);
  assert.equal(zoomFor(511, 384, 1), 1);
  assert.equal(zoomFor(614.4, 460.8, 1.25), 3);
  assert.equal(zoomFor(50, 50, 1), 1);
  for (const ratio of [1, 1.25, 1.5, 2]) for (const zoom of [1, 2, 3, 4]) {
    const s = around(zoom, ratio), h = hug({ x: 0, y: 0, w: s.w + 30, h: s.h + 9 }, ratio);
    assert.ok(Math.abs(h.w - s.w) < 0.01 && Math.abs(h.h - s.h) < 0.01);
  }
});
test("edges move and the opposite side stays", () => {
  const p = { x: 300, y: 200, w: 500, h: 400 };
  for (const edge of ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as Edge[]) for (const d of [-900, -40, 0, 25, 180]) {
    const q = resized(p, edge, d, d);
    assert.ok(q.w >= LEAST.w && q.h >= LEAST.h && q.y >= 0 || edge.includes("n") === false);
    if (edge.includes("w")) assert.equal(q.x + q.w, p.x + p.w); else assert.equal(q.x, p.x);
    if (edge.includes("n")) assert.equal(q.y + q.h, p.y + p.h); else assert.equal(q.y, p.y);
  }
});
test("title bars stay in reach", () => {
  const area = { w: 1000, h: 600 };
  for (const x of [-5000, -10, 980, 5000]) for (const y of [-400, 0, 590, 5000]) {
    const p = keepInside({ x, y, w: 500, h: 300 }, area);
    assert.ok(p.x + p.w >= 90 && p.x <= area.w - 90 && p.y >= 0 && p.y <= area.h - 34);
  }
  for (let i = 0; i < 20; i++) { const p = cascade({ w: 600, h: 500 }, i, area); assert.ok(p.x >= 0 && p.y >= 0 && p.y < 600); }
});
test("docking", () => {
  const area = { w: 1000, h: 600 };
  assert.equal(dockAt(500, 0, area), "full");
  assert.equal(dockAt(2, 300, area), "left");
  assert.equal(dockAt(999, 10, area), "top right");
  assert.equal(dockAt(3, 590, area), "bottom left");
  assert.equal(dockAt(500, 300, area), null);
  assert.deepEqual(dockPlace("bottom right", area), { x: 500, y: 300, w: 500, h: 300 });
});
