// Presentation of the display: turns picture and text memory into dots, as a display chip with
// its own character generator would. It decides nothing; the processor wrote every cell.
import { useSyncExternalStore } from "react";
import type { Frame } from "../api";

// ---------------------------------------------------------------- the latest picture

let latest: Frame | null = null, table: string | null = null;
const listeners = new Set<() => void>();
/** Up to 60 of these arrive each second, so they bypass the state of the application. */
export const frames = {
  get: () => latest,
  publish(frame: Frame) {
    // The picture is sent only when it can have changed, so keep the last one.
    if (!frame.video && frame.devices.mode === 3 && latest?.devices.surface === frame.devices.surface) frame.video = latest.video;
    if (frame.scene) table = frame.scene.table ??= table;
    latest = frame;
    for (const tell of listeners) tell();
  },
  subscribe(tell: () => void) { listeners.add(tell); return () => { listeners.delete(tell); }; },
};
export const useFrame = () => useSyncExternalStore(frames.subscribe, frames.get);

// ---------------------------------------------------------------- colours and characters

export const COLOURS = ["#000000", "#16265c", "#1f7a3c", "#1b7f86", "#7c1f2c", "#6a3580", "#8a5a24", "#a9b2ae",
  "#5d6765", "#3f7de0", "#5fe06a", "#63d8e6", "#f0564a", "#e070d0", "#f4d54a", "#f4f6f0"];

/** Five columns for each character from space to ~, bit 0 at the top. */
const FONT =
  "0000000000 00005f0000 0007000700 147f147f14 242a7f2a12 2313086462 3649562050 0008070300 001c224100 0041221c00 2a1c7f1c2a 08083e0808 " +
  "0080703000 0808080808 0000606000 2010080402 3e5149453e 00427f4000 7249494946 2141494d33 1814127f10 2745454539 3c4a494931 4121110907 " +
  "3649494936 464949291e 0000140000 0040340000 0008142241 1414141414 0041221408 0201590906 3e415d594e 7c1211127c 7f49494936 3e41414122 " +
  "7f4141413e 7f49494941 7f09090901 3e41415173 7f0808087f 00417f4100 2040413f01 7f08142241 7f40404040 7f021c027f 7f0408107f 3e4141413e " +
  "7f09090906 3e4151215e 7f09192946 2649494932 03017f0103 3f4040403f 1f2040201f 3f4038403f 6314081463 0304780403 6159494d43 007f414141 " +
  "0204081020 004141417f 0402010204 4040404040 0003070800 2054547840 7f28444438 3844444428 384444287f 3854545418 00087e0902 18a4a49c78 " +
  "7f08040478 00447d4000 2040403d00 7f10284400 00417f4000 7c04780478 7c08040478 3844444438 fc18242418 18242418fc 7c08040408 4854545424 " +
  "04043f4424 3c4040207c 1c2040201c 3c4030403c 4428102844 4c9090907c 4464544c44 0008364100 0000770000 0041360800 0201020402";
const GLYPHS = FONT.split(" ").map((g) => g.match(/../g)!.map((b) => parseInt(b, 16)));

// ---------------------------------------------------------------- drawing

export const DOTS = { w: 256, h: 192 };
const CELL = { w: 8, h: 12 };

const small = document.createElement("canvas");
small.width = DOTS.w; small.height = DOTS.h;
const dots = small.getContext("2d")!, image = dots.createImageData(DOTS.w, DOTS.h), pixels = new Uint32Array(image.data.buffer);

/** The picture of the graphics controller: four dots in a word, then 16 colours with 5 bits each for red, green and blue. */
export function paintVideo(g: CanvasRenderingContext2D, video: string, k: number) {
  const bytes = Uint8Array.from(atob(video), (c) => c.charCodeAt(0)), words = new Uint16Array(bytes.buffer), rows = DOTS.w * DOTS.h / 4;
  const five = (v: number) => (v & 31) * 255 / 31 | 0;
  const colours = Array.from(words.subarray(rows, rows + 16), (c) => (0xff000000 | five(c) << 16 | five(c >> 5) << 8 | five(c >> 10)) >>> 0);
  for (let i = 0, at = 0; i < rows; i++) {
    const w = words[i];
    pixels[at++] = colours[w >> 12]; pixels[at++] = colours[w >> 8 & 15]; pixels[at++] = colours[w >> 4 & 15]; pixels[at++] = colours[w & 15];
  }
  dots.putImageData(image, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(small, 0, 0, DOTS.w * k, DOTS.h * k);
}

/** Draws a frame, 256 by 192 dots, each `k` canvas pixels wide. */
export function paint(g: CanvasRenderingContext2D, frame: Frame, k: number) {
  const { mode, cursor } = frame.devices;
  if (mode === 3) {
    if (frame.video) paintVideo(g, frame.video, k);
    return;
  }
  g.fillStyle = COLOURS[0];
  g.fillRect(0, 0, DOTS.w * k, DOTS.h * k);
  if (mode !== 1) {
    const left = mode === 2 ? 0 : 32;
    for (let i = 0; i < 1024; i++) {
      const colour = parseInt(frame.picture[i], 16);
      if (!colour) continue;
      g.fillStyle = COLOURS[colour];
      g.fillRect((left + (i & 31) * 6) * k, (i >> 5) * 6 * k, 6 * k, 6 * k);
    }
  }
  if (mode === 1 || mode === 2) {
    for (let i = 0; i < 512; i++) {
      if (mode === 2 && (i & 31) < 24) continue;
      const word = parseInt(frame.text.slice(i * 4, i * 4 + 4), 16);
      const x = (i & 31) * CELL.w, y = (i >> 5) * CELL.h;
      let ink = word >> 8 & 15, paper = word >> 12;
      if (cursor & 0x8000 && (cursor & 511) === i && frame.state.cycles / 40000 % 32 < 18) [ink, paper] = [paper, ink || 7];
      if (paper) { g.fillStyle = COLOURS[paper]; g.fillRect(x * k, y * k, CELL.w * k, CELL.h * k); }
      const glyph = GLYPHS[(word & 0xff) - 32];
      if (!glyph) continue;
      g.fillStyle = COLOURS[ink];
      glyph.forEach((column, cx) => {
        for (let cy = 0; cy < 8; cy++) if (column >> cy & 1) g.fillRect((x + 1 + cx) * k, (y + 2 + cy) * k, k, k);
      });
    }
  }
}
