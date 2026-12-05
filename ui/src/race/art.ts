// Surfaces, drawn when the race is opened. No pictures are loaded from anywhere, so the game works without a network.
import * as THREE from "three";

/** The same numbers every time, so that a track always looks the same. */
export function dice(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Smooth noise on a grid that repeats after `size` cells. */
export function noise(size: number, seed: number) {
  const r = dice(seed), grid = Float32Array.from({ length: size * size }, r);
  return (x: number, y: number) => {
    const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
    const g = (i: number, j: number) => grid[((j % size) + size) % size * size + ((i % size) + size) % size];
    return (g(a, b) * (1 - s) + g(a + 1, b) * s) * (1 - t) + (g(a, b + 1) * (1 - s) + g(a + 1, b + 1) * s) * t;
  };
}

type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;
export function canvas(w: number, h: number, draw: Draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d", { willReadFrequently: true })!, w, h);
  return c;
}
export function texture(c: HTMLCanvasElement, { colour = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  return t;
}

/** Changes every dot of a canvas: the function gets a place and the colour and returns by how much to multiply it. */
function shade(g: CanvasRenderingContext2D, w: number, h: number, f: (x: number, y: number) => number) {
  const d = g.getImageData(0, 0, w, h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const k = f(x, y);
    d.data[i] *= k; d.data[i + 1] *= k; d.data[i + 2] *= k;
  }
  g.putImageData(d, 0, 0);
}

/** A normal map of a height field that repeats. */
export function bumps(size: number, strength: number, f: (x: number, y: number) => number) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = f(x, y);
  const c = canvas(size, size, (g) => {
    const d = g.createImageData(size, size), at = (x: number, y: number) => h[((y + size) % size) * size + (x + size) % size];
    for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i += 4) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y - 1) - at(x, y + 1)) * strength, l = Math.hypot(dx, dy, 1);
      d.data[i] = 127.5 + 127.5 * dx / l; d.data[i + 1] = 127.5 - 127.5 * dy / l; d.data[i + 2] = 127.5 + 127.5 / l; d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  });
  return texture(c, { colour: false });
}

// ---------------------------------------------------------------- road

/** The whole width of the road, and 16 m of its length. */
export function asphalt(city: boolean) {
  const big = noise(16, 3), mid = noise(64, 4), r = dice(5);
  return texture(canvas(1024, 1024, (g, w, h) => {
    g.fillStyle = city ? "#56585c" : "#5c5d5f"; g.fillRect(0, 0, w, h);
    shade(g, w, h, (x, y) => {
      const u = x / w - 0.5, worn = Math.exp(-((Math.abs(u) - 0.17) ** 2) / 0.006) * 0.13;       // tyres have polished two tracks
      return (0.86 + 0.16 * big(x / 64, y / 64) + 0.1 * mid(x / 16, y / 16) - worn) * (0.84 + 0.32 * r());
    });
    g.lineCap = "round";
    for (let i = 0; i < 7; i++) {                          // sealed cracks
      let x = r() * w, y = r() * h;
      g.strokeStyle = "rgba(22,23,25,.55)"; g.lineWidth = 2 + r() * 2.5; g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 9; k++) { x += (r() - 0.5) * 60; y += (r() - 0.35) * 70; g.lineTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < 9; i++) {                          // marks of earlier races
      const x = w * (0.5 + (r() < 0.5 ? -1 : 1) * (0.12 + r() * 0.12)), l = 200 + r() * 500, y = r() * h;
      g.strokeStyle = `rgba(16,16,18,${0.12 + r() * 0.16})`; g.lineWidth = 14 + r() * 5; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 10, y + l / 3, x - 12, y + l * 0.66, x + (r() - 0.5) * 60, y + l); g.stroke();
    }
    const paint = (x: number, width: number, colour: string) => {
      g.fillStyle = colour; g.fillRect(x, 0, width, h);
      for (let i = 0; i < 700; i++) { g.fillStyle = "rgba(78,79,82,.4)"; g.fillRect(x + r() * width, r() * h, 1 + r() * 3, 1 + r() * 5); }
    };
    paint(w * 0.026, 13, city ? "#e3c65a" : "#e8e8e4"); paint(w * 0.974 - 13, 13, city ? "#e3c65a" : "#e8e8e4");
    if (city) for (let i = 0; i < 2; i++) { g.fillStyle = "rgba(226,226,220,.8)"; g.fillRect(w / 2 - 5, i * h / 2 + 60, 10, h / 4); }
  }));
}
export function asphaltBumps() {
  const fine = noise(128, 8), r = dice(9);
  return bumps(256, 1.5, (x, y) => fine(x / 2, y / 2) * 0.6 + r() * 0.5);
}
/** Where water stands on the road: dark is smooth. */
export function puddles() {
  const a = noise(8, 21), b = noise(32, 22);
  return texture(canvas(512, 512, (g, w, h) => {
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    shade(g, w, h, (x, y) => { const v = a(x / 64, y / 64) * 0.7 + b(x / 16, y / 16) * 0.3; return Math.min(1, Math.max(0.16, (v - 0.36) * 2.6)); });
  }), { colour: false });
}

export const kerbs = () => texture(canvas(64, 256, (g, w, h) => {
  g.fillStyle = "#e9e7e2"; g.fillRect(0, 0, w, h); g.fillStyle = "#b8322b"; g.fillRect(0, 0, w, h / 2);
  const r = dice(31), n = noise(16, 32);
  shade(g, w, h, (x, y) => 0.78 + 0.2 * n(x / 4, y / 16) + 0.08 * r() - (y % 128 < 3 ? 0.35 : 0));
}));

// ---------------------------------------------------------------- ground

export function ground(kind: "grass" | "dry" | "stone" | "rock") {
  const base = { grass: "#5f7a3a", dry: "#86894f", stone: "#85837e", rock: "#77736c" }[kind], other = { grass: "#7f8d49", dry: "#a79a63", stone: "#77756f", rock: "#8d887e" }[kind];
  const big = noise(8, 41), mid = noise(32, 42), r = dice(43);
  return texture(canvas(512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    if (kind === "stone") {                                // slabs of a pavement
      g.strokeStyle = "rgba(40,40,42,.5)"; g.lineWidth = 2;
      for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(0, i * 64); g.lineTo(w, i * 64); for (let j = 0; j < 8; j++) { const x = j * 64 + (i % 2) * 32; g.moveTo(x, i * 64); g.lineTo(x, i * 64 + 64); } g.stroke(); }
    } else if (kind === "rock") {
      for (let i = 0; i < 900; i++) { const v = r(); g.fillStyle = `rgba(${v < 0.5 ? "50,47,43" : "168,162,150"},${0.1 + r() * 0.2})`; g.beginPath(); const x = r() * w, y = r() * h, s = 3 + r() * 22; g.moveTo(x, y); g.lineTo(x + s, y + s * (r() - 0.2)); g.lineTo(x + s * r(), y + s); g.fill(); }
    } else for (let i = 0; i < 26000; i++) {               // blades
      const v = r(), x = r() * w, y = r() * h;
      g.strokeStyle = v < 0.45 ? `rgba(44,60,24,${0.2 + r() * 0.3})` : v < 0.9 ? other + "66" : "rgba(204,196,130,.35)"; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 4, y - 2 - r() * 6); g.stroke();
    }
    shade(g, w, h, (x, y) => 0.8 + 0.26 * big(x / 64, y / 64) + 0.12 * mid(x / 16, y / 16));
  }));
}

export function waves() {
  const a = noise(16, 51), b = noise(32, 52), c = noise(64, 53);
  return bumps(256, 5, (x, y) => a(x / 16, y / 16) + b(x / 8, y / 8) * 0.5 + c(x / 4, y / 4) * 0.22);
}

// ---------------------------------------------------------------- beside the road

/** Boards along the road. Every name is one of the V16's own words. */
export function boards() {
  const all: [string, string, string][] = [["V16", "#f3f3ef", "#16181d"], ["HALT OIL", "#e8b22e", "#1d1a12"], ["RIPPLE CARRY", "#1f4fa8", "#f1f4fa"], ["OPCODE", "#16181d", "#eee"],
    ["STACK", "#b3312b", "#fff"], ["FLIP-FLOP", "#f3f3ef", "#b3312b"], ["LATCH TYRES", "#20242c", "#f0c434"], ["ONE CLOCK", "#2b7d74", "#f4fbf9"]];
  return texture(canvas(2048, 256, (g, w, h) => {
    all.forEach(([text, paper, ink], i) => {
      const x = (i % 4) * w / 4, y = Math.floor(i / 4) * h / 2;
      g.fillStyle = paper; g.fillRect(x, y, w / 4, h / 2);
      g.fillStyle = ink; g.font = `800 ${text.length > 9 ? 60 : 76}px "Segoe UI", system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(text, x + w / 8, y + h / 4 + 4, w / 4 - 40);
      g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(x, y + h / 2 - 6, w / 4, 6);
    });
  }));
}
export const arrows = () => texture(canvas(256, 128, (g, w, h) => {
  g.fillStyle = "#b8322b"; g.fillRect(0, 0, w, h); g.fillStyle = "#f4f2ec";
  for (let i = 0; i < 2; i++) { const x = 24 + i * 112; g.beginPath(); g.moveTo(x, 12); g.lineTo(x + 46, 12); g.lineTo(x + 92, 64); g.lineTo(x + 46, 116); g.lineTo(x, 116); g.lineTo(x + 46, 64); g.fill(); }
}));
export const crowd = () => texture(canvas(512, 256, (g, w, h) => {
  const r = dice(61);
  g.fillStyle = "#4b4f57"; g.fillRect(0, 0, w, h);
  const coats = ["#c94a3f", "#e7e4da", "#3d68b3", "#e0b23c", "#2f333b", "#6a9a5b", "#b98ac0", "#8a5a3c", "#dadfe6", "#262a31"];
  for (let row = 0; row < 8; row++) {
    g.fillStyle = "rgba(0,0,0,.3)"; g.fillRect(0, row * 32 + 27, w, 5);
    for (let i = 0; i < 64; i++) {
      if (r() < 0.14) continue;
      const x = i * 8 + r() * 3, y = row * 32 + 7 + r() * 4;
      g.fillStyle = coats[Math.floor(r() * coats.length)]; g.fillRect(x, y + 7, 7, 15);
      g.fillStyle = ["#e2b48f", "#b8825a", "#7a5138", "#f0c8a6"][Math.floor(r() * 4)]; g.beginPath(); g.arc(x + 3.5, y + 4, 3.2, 0, 7); g.fill();
    }
  }
}));

/** Fronts of houses: 8 windows across, 8 floors. The second canvas says which windows are lit. */
export function fronts(seed: number, kind: 0 | 1 | 2) {
  const r = dice(seed), wall = ["#8f887c", "#5d6570", "#a08672"][kind], glass = ["#39424c", "#2c3a49", "#3a3f45"][kind], size = 512, cell = size / 8;
  const lit = canvas(size, size, (g) => { g.fillStyle = "#000"; g.fillRect(0, 0, size, size); });
  const l = lit.getContext("2d")!;
  const day = canvas(size, size, (g, w, h) => {
    g.fillStyle = wall; g.fillRect(0, 0, w, h);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const [a, b, c, d] = kind === 1 ? [2, 6, cell - 4, cell - 16] : kind === 0 ? [14, 14, cell - 28, cell - 26] : [10, 12, cell - 20, cell - 30];
      g.fillStyle = glass; g.fillRect(x * cell + a, y * cell + b, c, d);
      g.fillStyle = `rgba(190,214,235,${0.05 + r() * 0.2})`; g.fillRect(x * cell + a, y * cell + b, c, d * (0.3 + r() * 0.5));
      if (kind !== 1) { g.fillStyle = "rgba(255,255,255,.22)"; g.fillRect(x * cell + a - 3, y * cell + b + d, c + 6, 4); g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(x * cell + cell / 2 - 1, y * cell + b, 2, d); }
      if (r() < 0.42) { l.fillStyle = ["#ffd89a", "#ffe9c4", "#cfe4ff", "#ffc57a"][Math.floor(r() * 4)]; l.globalAlpha = 0.3 + r() * 0.6; l.fillRect(x * cell + a, y * cell + b, c, d); l.globalAlpha = 1; l.fillStyle = "rgba(0,0,0,.45)"; l.fillRect(x * cell + a, y * cell + b + d * (0.55 + r() * 0.3), c, d); if (r() < 0.5) l.fillRect(x * cell + a, y * cell + b, c * r() * 0.5, d); l.fillStyle = "#000"; l.fillRect(x * cell + cell / 2 - 1.5, y * cell + b, 3, d); }
    }
    const n = noise(16, seed);
    shade(g, w, h, (x, y) => 0.86 + 0.2 * n(x / 32, y / 32));
  });
  return { map: texture(day), lights: texture(lit) };
}

/** Leaves, branches of a fir and of a palm, side by side. The lowest strip is plain, for trunks. */
export const foliage = () => {
  const t = texture(canvas(1024, 512, (g, w, h) => {
    const r = dice(91), leaf = (x: number, y: number, l: number, a: number, light: number, wide = 0.42) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = `rgb(${light * 0.96},${light},${light * 0.8})`; g.beginPath(); g.ellipse(0, 0, l, l * wide, 0, 0, 7); g.fill(); g.restore(); };
    g.save(); g.beginPath(); g.rect(0, 0, 512, 480); g.clip();
    for (let i = 0; i < 1500; i++) { const a = r() * 7, d = Math.sqrt(r()) * 215 * (0.8 + 0.2 * Math.sin(a * 5)); leaf(256 + Math.cos(a) * d, 240 + Math.sin(a) * d, 8 + r() * 11, r() * 7, 95 + (i / 1500) * 110 + r() * 50); }
    g.restore();
    const branch = (x0: number, needle: number, count: number, wide: number) => {
      g.strokeStyle = "#8a7a62"; g.lineWidth = 5; g.beginPath(); g.moveTo(x0, 470); g.lineTo(x0, 20); g.stroke();
      for (let i = 0; i < count; i++) { const y = 470 - (i / count) * 455, l = needle * Math.sin(Math.PI * Math.min(1, 0.14 + (i / count) * 0.84)), k = i % 2 ? 1 : -1; g.strokeStyle = `rgb(${110 + r() * 90},${130 + r() * 95},${90 + r() * 60})`; g.lineWidth = wide; g.beginPath(); g.moveTo(x0, y); g.quadraticCurveTo(x0 + k * l * 0.6, y - 14, x0 + k * l, y - 36 + r() * 24); g.stroke(); }
    };
    branch(640, 112, 520, 4); branch(896, 112, 150, 6);
    g.fillStyle = "#fff"; g.fillRect(0, 488, w, h - 488);
  }), { repeat: false });
  return t;
};

export const neon = (text: string, colour: string) => texture(canvas(512, 160, (g, w, h) => {
  g.fillStyle = "#07080c"; g.fillRect(0, 0, w, h);
  g.font = '700 92px "Segoe UI", system-ui, sans-serif'; g.textAlign = "center"; g.textBaseline = "middle"; g.shadowColor = colour; g.lineWidth = 5; g.strokeStyle = colour;
  for (const b of [34, 18, 6]) { g.shadowBlur = b; g.strokeText(text, w / 2, h / 2 + 6, w - 60); }
  g.strokeRect(14, 14, w - 28, h - 28);
  g.shadowBlur = 0; g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.strokeText(text, w / 2, h / 2 + 6, w - 60);
}), { repeat: false });

// ---------------------------------------------------------------- soft dots

export const puff = () => texture(canvas(128, 128, (g, w, h) => {
  const n = noise(8, 71), d = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const r = Math.hypot(x - 63.5, y - 63.5) / 64, a = Math.max(0, 1 - r) ** 1.4 * (0.55 + 0.75 * n(x / 16, y / 16));
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 255; d.data[i + 3] = 255 * Math.min(1, a);
  }
  g.putImageData(d, 0, 0);
}), { repeat: false });
export const glow = () => texture(canvas(128, 128, (g) => {
  const l = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  l.addColorStop(0, "rgba(255,255,255,1)"); l.addColorStop(0.12, "rgba(255,255,255,.75)"); l.addColorStop(0.35, "rgba(255,255,255,.16)"); l.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = l; g.fillRect(0, 0, 128, 128);
}), { repeat: false });
export const contact = () => texture(canvas(128, 64, (g, w, h) => {
  g.filter = "blur(7px)"; g.fillStyle = "#000"; g.fillRect(14, 12, w - 28, h - 24);
}), { repeat: false });
