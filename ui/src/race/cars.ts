// The four cars of the V16's table, as bodies made of bent surfaces. +x is forward, +y up, -z is the driver's left.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as art from "./art";
import type { Car } from "./scene";

type Curve = [x: number, v: number][];
interface Shape {
  long: number; wide: number;                     // half the length, half the width
  top: Curve; side: Curve;                        // height of the bonnet and tail, and what share of the width the body has there
  round: number; floor: number; bulge: number; rise: number;       // of the cross section, sill, wheel arches
  front: number; rear: number; wheel: number; tyre: number;        // axles, radius, width
  cabin: { from: number; screen: number; end: number; to: number; high: number; base: number; roof: number; door: [number, number] };
  eye: [number, number, number]; wing: [x: number, high: number, wide: number, deep: number] | null; stripes: number;
}

const SHAPES: Shape[] = [
  { long: 2.28, wide: 0.97, top: [[2.28, 0.5], [2.12, 0.62], [1.6, 0.73], [1, 0.83], [0.3, 0.9], [-0.7, 0.94], [-1.5, 0.97], [-2.05, 1], [-2.28, 0.96]], side: [[2.28, 0.8], [2, 0.92], [1.3, 0.97], [0, 0.95], [-1.3, 1], [-2.28, 0.88]],
    round: 3.4, floor: 0.17, bulge: 0.035, rise: 0.06, front: 1.3, rear: -1.3, wheel: 0.335, tyre: 0.27,
    cabin: { from: 0.98, screen: 0.12, end: -0.72, to: -1.9, high: 1.25, base: 0.8, roof: 0.53, door: [0.42, -0.62] }, eye: [-0.2, 1.04, -0.34], wing: [-2.08, 1.24, 1.5, 0.3], stripes: 0 },
  { long: 2.3, wide: 0.98, top: [[2.3, 0.74], [2.2, 0.88], [1.5, 0.97], [0.6, 1], [-0.6, 1.02], [-1.5, 1.07], [-2.15, 1.09], [-2.3, 1.03]], side: [[2.3, 0.92], [2.05, 0.97], [1.2, 0.98], [0, 0.96], [-1.2, 1], [-2.3, 0.93]],
    round: 5.5, floor: 0.2, bulge: 0.025, rise: 0.02, front: 1.4, rear: -1.33, wheel: 0.35, tyre: 0.28,
    cabin: { from: 0.5, screen: -0.2, end: -0.98, to: -1.75, high: 1.37, base: 0.83, roof: 0.6, door: [0.1, -0.86] }, eye: [-0.46, 1.17, -0.36], wing: null, stripes: 1 },
  { long: 2.12, wide: 0.95, top: [[2.12, 0.66], [2, 0.8], [1.5, 0.93], [1, 0.99], [0, 1], [-1.2, 1.02], [-2, 1.02], [-2.12, 0.98]], side: [[2.12, 0.86], [1.85, 0.95], [1.2, 0.98], [0, 0.94], [-1.2, 0.99], [-2.12, 0.92]],
    round: 4.4, floor: 0.2, bulge: 0.06, rise: 0.02, front: 1.22, rear: -1.28, wheel: 0.335, tyre: 0.25,
    cabin: { from: 1.02, screen: 0.3, end: -1.55, to: -2.04, high: 1.46, base: 0.8, roof: 0.6, door: [0.5, -1.15] }, eye: [0, 1.2, -0.35], wing: [-1.98, 1.56, 1.5, 0.34], stripes: 2 },
  { long: 2.34, wide: 0.99, top: [[2.34, 0.3], [2.15, 0.43], [1.5, 0.55], [0.8, 0.62], [0, 0.66], [-1, 0.72], [-1.9, 0.72], [-2.34, 0.66]], side: [[2.34, 0.86], [2.05, 0.96], [1.2, 0.99], [0.2, 0.94], [-1.2, 1], [-2.34, 0.97]],
    round: 4.6, floor: 0.11, bulge: 0.02, rise: 0.2, front: 1.36, rear: -1.34, wheel: 0.335, tyre: 0.3,
    cabin: { from: 1, screen: 0.22, end: -0.5, to: -1.9, high: 1.06, base: 0.6, roof: 0.4, door: [0.3, -0.5] }, eye: [0.02, 0.88, 0], wing: [-2.2, 1.04, 1.72, 0.36], stripes: 3 },
];

export const COLOURS = ["#c2281f", "#f0b21a", "#1d5fbf", "#e8e8e4", "#1f7d58", "#3a3f48"];
const SECOND = ["#f4f2ea", "#17181b", "#f4f2ea", "#1d3f86", "#f2c230", "#e2632a"], NUMBERS = [16, 7, 24, 8, 51, 99];

const curve = (c: Curve, x: number) => {                   // through all points, without overshooting much
  let i = 0;
  while (i < c.length - 2 && x < c[i + 1][0]) i++;
  const [xa, a] = c[i], [xb, b] = c[i + 1], t = Math.min(1, Math.max(0, (x - xa) / (xb - xa))), d = xb - xa;
  const slope = (k: number) => (k <= 0 || k >= c.length - 1 ? 0 : (c[k + 1][1] - c[k - 1][1]) / (c[k + 1][0] - c[k - 1][0]));
  const ma = i ? slope(i) : (b - a) / d, mb = i + 1 < c.length - 1 ? slope(i + 1) : (b - a) / d, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * d * ma + (3 * t2 - 2 * t3) * b + (t3 - t2) * d * mb;
};
const bell = (d: number, w: number) => Math.exp(-(d * d) / (w * w));

/** Cells of a bent surface. `pick` says to which part a cell belongs. The second surface is what it looks like when broken. */
function surface<K extends string>(rows: number, across: number, at: (i: number, j: number, bent: boolean) => THREE.Vector3, uv: (p: THREE.Vector3, i: number, j: number) => [number, number],
  pick: (i: number, j: number) => K | null, raise: Partial<Record<K, number>> = {}): Record<K, THREE.BufferGeometry> {
  const grid = [false, true].map((bent) => Array.from({ length: rows * across }, (_, k) => at(Math.floor(k / across), k % across, bent)));
  const normals = grid.map((g) => g.map((_, k) => {
    const i = Math.floor(k / across), j = k % across, p = (a: number, b: number) => g[Math.min(rows - 1, Math.max(0, a)) * across + Math.min(across - 1, Math.max(0, b))];
    const n = p(i + 1, j).clone().sub(p(i - 1, j)).cross(p(i, j + 1).clone().sub(p(i, j - 1)));
    return n.lengthSq() > 1e-12 ? n.normalize() : new THREE.Vector3(0, 1, 0);
  }));
  const parts = {} as Record<K, { pos: number[]; nor: number[]; uv: number[]; bent: number[]; bentNor: number[]; index: number[] }>;
  for (let i = 0; i + 1 < rows; i++) for (let j = 0; j + 1 < across; j++) {
    const name = pick(i, j);
    if (!name) continue;
    const o = (parts[name] ??= { pos: [], nor: [], uv: [], bent: [], bentNor: [], index: [] }), base = o.pos.length / 3, up = raise[name] ?? 0;
    for (const [a, b] of [[i, j], [i, j + 1], [i + 1, j], [i + 1, j + 1]]) {
      const k = a * across + b;
      [[grid[0][k], normals[0][k], o.pos, o.nor], [grid[1][k], normals[1][k], o.bent, o.bentNor]].forEach(([p, n, pos, nor]) => {
        const P = p as THREE.Vector3, N = n as THREE.Vector3;
        (pos as number[]).push(P.x + N.x * up, P.y + N.y * up, P.z + N.z * up); (nor as number[]).push(N.x, N.y, N.z);
      });
      o.uv.push(...uv(grid[0][k], i, j));
    }
    o.index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }
  const out = {} as Record<K, THREE.BufferGeometry>;
  for (const name of Object.keys(parts) as K[]) {
    const o = parts[name], g = new THREE.BufferGeometry(), f = (a: number[], n: number) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute("position", f(o.pos, 3)); g.setAttribute("normal", f(o.nor, 3)); g.setAttribute("uv", f(o.uv, 2)); g.setIndex(o.index);
    g.morphAttributes.position = [f(o.bent, 3)]; g.morphAttributes.normal = [f(o.bentNor, 3)];
    out[name] = g;
  }
  return out;
}

const RING = 15;                                  // points on each side of the cross section
interface Built { paint: THREE.BufferGeometry; dark: THREE.BufferGeometry; glass: THREE.BufferGeometry; frame: THREE.BufferGeometry; head: THREE.BufferGeometry; tail: THREE.BufferGeometry; extra: THREE.BufferGeometry; metal: THREE.BufferGeometry; round: THREE.BufferGeometry | null }

function body(s: Shape): Built {
  const R = s.wheel + 0.055, stations: number[] = [], L = s.long;
  for (let k = 0; k <= 92; k++) stations.push(L - (2 * L * k) / 92);
  const arch = (x: number) => { let h = s.floor; for (const w of [s.front, s.rear]) { const d = x - w; if (Math.abs(d) < R) h = Math.max(h, s.wheel + Math.sqrt(R * R - d * d)); } return h; };
  const crush = art.noise(16, 77 + s.stripes);
  const bend = (p: THREE.Vector3, bent: boolean) => {       // what a damaged car looks like
    if (!bent) return p;
    const end = Math.max(0, (Math.abs(p.x) - L * 0.5) / (L * 0.5)), k = crush(p.x * 3.1 + 8, p.z * 3.1 + p.y * 2.7 + 8);
    p.x -= Math.sign(p.x) * end * end * (0.04 + 0.2 * k); p.y += (k - 0.62) * 0.13 * (0.3 + end); p.z *= 1 - 0.1 * k * (0.35 + end);
    return p;
  };
  const point = (x: number, j: number, bent: boolean) => {
    const side = j < RING ? -1 : 1, k = j < RING ? j : 2 * RING - 1 - j;        // k: 0 at the sill, RING - 1 at the middle of the deck
    const flare = Math.max(bell(x - s.front, 0.42), bell(x - s.rear, 0.46)), end = Math.max(0, (Math.abs(x) - (L - 0.22)) / 0.22);
    const w = s.wide * curve(s.side, x) * (1 - 0.09 * end * end) - s.bulge + s.bulge * flare, top = curve(s.top, x) - 0.05 * end * end, low = arch(x) + end * 0.03;
    const mid = Math.max(low + 0.015, Math.min(top - 0.1, s.floor + (top - s.floor) * 0.56));
    let y: number, l: number;
    if (k < 5) { const t = k / 5; y = low + (mid - low) * t; l = w * (1 - 0.055 * (1 - (y - s.floor) / (mid - s.floor)) ** 2); }
    else {
      const a = (k - 5) / (RING - 6) * Math.PI / 2, c = Math.cos(a), q = Math.sin(a);
      l = w * (k === RING - 1 ? 0 : c ** (2 / s.round)); y = mid + (top - mid) * q ** (2 / (s.round * 0.62));
      y += s.rise * flare * (l / w) ** 3 * Math.min(1, q * 2) + 0.018 * (1 - (l / w) ** 2);
    }
    return bend(new THREE.Vector3(x, y, side * l), bent);
  };
  const N = stations.length, uvTop = (p: THREE.Vector3): [number, number] => [(p.x + 2.4) / 4.8, 0.75 - p.z / 4.4], uvSide = (p: THREE.Vector3): [number, number] => [(p.x + 2.4) / 4.8, (p.z < 0 ? 0.25 : 0) + Math.min(0.249, Math.max(0.002, p.y / 1.3 * 0.25))];
  const kOf = (j: number) => Math.min(j, 2 * RING - 2 - j);
  const main = surface(N, 2 * RING, (i, j, b) => point(stations[i], j, b), (p, _, j) => (kOf(j) >= 8 ? uvTop(p) : uvSide(p)), (i, j) => {                    // below the cabin there is no deck: the driver sits there
    const x = (stations[i] + stations[i + 1]) / 2, out = Math.max(Math.abs(point(stations[i], j, false).z), Math.abs(point(stations[i], j + 1, false).z));
    return kOf(j) >= 8 && x < s.cabin.from - 0.1 && x > s.cabin.to + 0.5 && out < s.cabin.base * 0.88 ? null : "paint" as const;
  });
  const lamps = surface(N, 2 * RING, (i, j, b) => point(stations[i], j, b), (p) => uvTop(p), (i, j) => {
    const x = (stations[i] + stations[i + 1]) / 2, k = kOf(j), low = s.stripes === 3;
    if (x < L - 0.1 && x > L - (low ? 0.62 : 0.44) && k >= (low ? 9 : 7) && k <= (low ? 10 : 8)) return "head";
    if (x > -L && x < -L + 0.12 && k >= 5 && k <= 8) return "tail";
    if (low && x < 0.9 && x > -0.2 && k >= 1 && k <= 3) return "dark";
    return null;
  }, { head: 0.006, tail: 0.006, dark: 0.006 } as never) as Record<"head" | "tail" | "dark", THREE.BufferGeometry>;

  // The front and the back, flat with a little bend.
  const cap = (end: 1 | -1) => surface(6, 2 * RING, (i, j, b) => { const p = point(end * L, j, b), f = 1 - i / 5, cy = (curve(s.top, end * L) + s.floor) / 2; return new THREE.Vector3(p.x + end * 0.05 * (1 - f * f), cy + (p.y - cy) * f, p.z * f); }, (p) => [(end * (L - 0.08) + 2.4) / 4.8, 0.25 + Math.min(0.249, Math.max(0.002, p.y / 1.3 * 0.25))], () => "paint" as const).paint;
  const front = cap(1), back = cap(-1);

  // The cabin: a second shape on the deck. Cells are glass or sheet metal.
  const c = s.cabin, cab: number[] = [], brk = [c.from, c.screen, c.end, c.to], parts = [12, 12, 12];
  for (let q = 0; q < 3; q++) for (let k = 0; k < parts[q]; k++) cab.push(brk[q] + ((brk[q + 1] - brk[q]) * k) / parts[q]);
  cab.push(c.to);
  const roofAt = (x: number) => { const t = x > c.screen ? (c.from - x) / (c.from - c.screen) : x < c.end ? (x - c.to) / (c.end - c.to) : 1, deck = curve(s.top, x) - 0.02; return deck + (c.high + (x <= c.screen && x >= c.end ? 0.022 * Math.sin((c.screen - x) / (c.screen - c.end) * Math.PI) : 0) - deck) * Math.sin(Math.max(0, t) * Math.PI / 2) ** (s.stripes === 2 || s.stripes === 1 ? 0.95 : 1.02); };
  const C = 12, dome = (x: number, j: number, bent: boolean) => {
    const side = j < C ? -1 : 1, k = j < C ? j : 2 * C - 1 - j, a = (k / (C - 1)) * Math.PI / 2, deck = curve(s.top, x) - 0.02, top = roofAt(x), h = Math.max(0.001, top - deck), full = h / (c.high - deck);
    const l = k === C - 1 ? 0 : Math.cos(a) ** 0.42, y = Math.sin(a) ** 0.62, end = x > c.screen ? 1 - ((x - c.screen) / (c.from - c.screen)) ** 2 * 0.1 : x < c.end ? 1 - ((c.end - x) / (c.end - c.to)) ** 2 * 0.2 : 1;
    return bend(new THREE.Vector3(x, deck + h * y, side * l * end * (c.base + (c.roof - c.base) * y * Math.min(1, full))), bent);
  };
  const kC = (j: number) => Math.min(j, 2 * C - 2 - j);
  const cabin = surface(cab.length, 2 * C, (i, j, b) => dome(cab[i], j, b), uvTop, (i, j) => {
    const x = (cab[i] + cab[i + 1]) / 2, k = kC(j);
    if (x > c.screen) return k >= 6 ? "glass" : k >= 4 ? "frame" : x < c.door[0] + 0.3 && k >= 1 ? "glass" : "frame";
    if (x < c.end) return k >= 6 && x > c.to + 0.14 ? (s.stripes === 3 ? "frame" : "glass") : "frame";
    if (k >= 6) return "frame";
    return x < c.door[0] && x > c.door[1] && k < 5 && k >= 1 ? (Math.abs(x - (c.door[0] + c.door[1]) / 2 + 0.22) < 0.035 ? "frame" : "glass") : x >= c.door[0] && k < 5 && k >= 1 ? "glass" : "frame";
  }) as Record<"glass" | "frame", THREE.BufferGeometry>;

  // Parts made of simple forms.
  const dark: THREE.BufferGeometry[] = [], metal: THREE.BufferGeometry[] = [], tail: THREE.BufferGeometry[] = [], head: THREE.BufferGeometry[] = [];
  const box = (list: THREE.BufferGeometry[], w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0) => list.push(new THREE.BoxGeometry(w, h, d).rotateZ(tilt).translate(x, y, z));
  const noseTop = curve(s.top, L), tailTop = curve(s.top, -L), W = s.wide;
  box(dark, 2 * L - 0.35, 0.36, 2 * (W - 0.34), 0, 0.33 + s.floor - 0.1, 0);
  box(dark, 0.42, 0.03, 2 * W * 0.96, L - 0.12, s.floor - 0.01, 0);                                        // splitter
  for (const z of [-1, 1]) box(dark, s.front - s.rear - 2 * R - 0.06, 0.06, 0.05, (s.front + s.rear) / 2, s.floor + 0.01, z * W * 0.935);
  box(dark, 0.4, 0.2, W * 1.5, -L + 0.12, s.floor + 0.12, 0, -0.35);                                        // diffuser
  for (let k = -3; k <= 3; k++) box(dark, 0.36, 0.17, 0.02, -L + 0.04, s.floor + 0.05, k * 0.19, -0.2);
  const mouth = Math.max(0.12, (noseTop - s.floor) * 0.42);
  box(dark, 0.05, mouth, W * (s.stripes === 1 ? 1.35 : 1.05), L + 0.028, s.floor + 0.05 + mouth / 2 + (s.stripes === 1 ? 0.18 : 0), 0);
  if (s.stripes === 1) { box(dark, 0.05, 0.12, W * 0.9, L + 0.03, s.floor + 0.1, 0); for (const z of [-1, 1]) head.push(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 20).rotateZ(Math.PI / 2).translate(L + 0.045, s.floor + 0.23 + mouth / 2, z * W * 0.56)); }
  else for (const z of [-1, 1]) box(dark, 0.06, mouth * 0.8, W * 0.22, L + 0.0, s.floor + 0.05 + mouth / 2, z * W * 0.66);
  if (s.stripes === 2) for (const k of [-1.5, -0.5, 0.5, 1.5]) { dark.push(new THREE.CylinderGeometry(0.105, 0.09, 0.1, 20).rotateZ(Math.PI / 2).translate(L - 0.02, 0.8, k * 0.25)); head.push(new THREE.CylinderGeometry(0.088, 0.088, 0.02, 20).rotateZ(Math.PI / 2).translate(L + 0.04, 0.8, k * 0.25)); }
  const rows = s.stripes === 1 ? [0.36, 0.52, 0.68] : [0.5];
  for (const z of [-1, 1]) for (const q of rows) box(tail, 0.03, s.stripes === 1 ? 0.11 : 0.055, W * (s.stripes === 1 ? 0.13 : s.stripes === 3 ? 0.5 : 0.4), -L - 0.04, tailTop - (s.stripes === 1 ? 0.2 : 0.17), z * W * (s.stripes === 3 ? 0.56 : q));
  box(dark, 0.02, 0.13, 0.52, -L - 0.05, (tailTop + s.floor) / 2 + 0.02, 0);
  for (const z of s.stripes === 3 ? [0] : [-1, 1]) metal.push(new THREE.CylinderGeometry(0.052, 0.052, 0.16, 16, 1, true).rotateZ(Math.PI / 2).translate(-L - 0.04, s.floor + 0.17, z * W * (s.stripes === 0 ? 0.16 : 0.55)));
  for (const z of [-1, 1]) {                                // mirrors
    const x = c.door[0] + 0.1, y = curve(s.top, x) + 0.1;
    const m = new THREE.SphereGeometry(0.085, 16, 12).scale(0.62, 0.62, 1.05).translate(x, y, z * (W + 0.06)); (s.stripes === 3 ? dark : dark).push(m);
    box(dark, 0.04, 0.025, 0.24, x, y - 0.05, z * (W - 0.1));
  }
  if (s.stripes === 1) box(dark, 0.62, 0.07, 0.5, 1.05, curve(s.top, 1.05) + 0.03, 0);                        // scoop
  if (s.stripes === 0 || s.stripes === 3) for (const z of [-1, 1]) for (let k = 0; k < 4; k++) box(dark, 0.045, 0.01, 0.26, s.front - 0.13 + k * 0.085, curve(s.top, s.front - 0.13 + k * 0.085) + s.rise * 0.22 + 0.008, z * W * 0.52, 0.12);
  if (s.wing) {
    const [x, y, w, deep] = s.wing, f = new THREE.Shape();
    f.moveTo(deep / 2, 0); f.quadraticCurveTo(0, 0.055, -deep / 2, 0.09); f.lineTo(-deep / 2, 0.07); f.quadraticCurveTo(0, -0.02, deep / 2, 0);
    dark.push(new THREE.ExtrudeGeometry(f, { depth: w, bevelEnabled: false }).translate(x, y, -w / 2));
    for (const z of [-1, 1]) { box(dark, deep + 0.12, 0.24, 0.018, x - 0.02, y - 0.02, z * w / 2); const deck = s.stripes === 2 ? c.high - 0.1 : curve(s.top, Math.max(-L, x)) - 0.04; box(dark, 0.1, y - deck, 0.02, x + 0.06, (y + deck) / 2, z * w * 0.28, 0.12); }
  }
  if (s.stripes === 3) { const f = new THREE.Shape(); f.moveTo(-0.5, 1.02); f.lineTo(-2.2, 1.06); f.lineTo(-2.25, 0.68); f.lineTo(-0.9, 0.7); dark.push(new THREE.ExtrudeGeometry(f, { depth: 0.025, bevelEnabled: false }).translate(0, 0, -0.0125)); }
  for (const x of [s.front, s.rear]) for (const z of [-1, 1]) dark.push(new THREE.TorusGeometry(R - 0.004, 0.02, 6, 30, Math.PI).translate(x, s.wheel, z * (W * curve(s.side, x) - 0.012)));
  const simple = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map((g) => { const q = g.index ? g.toNonIndexed() : g; for (const a of Object.keys(q.attributes)) if (!["position", "normal", "uv"].includes(a)) q.deleteAttribute(a); return q; }))!;
  const paint = mergeGeometries([main.paint, front, flip(back)])!;
  return { paint, dark: simple(dark), glass: cabin.glass, frame: cabin.frame, head: lamps.head, tail: lamps.tail, extra: simple(tail), metal: simple(metal), round: head.length ? simple(head) : null };
}
function flip(g: THREE.BufferGeometry) {                    // the other side is the outer one
  const i = g.index!.array, n = g.attributes.normal as THREE.BufferAttribute, m = g.morphAttributes.normal![0] as THREE.BufferAttribute;
  for (let k = 0; k < i.length; k += 3) { const a = i[k + 1]; i[k + 1] = i[k + 2]; i[k + 2] = a; }
  for (const q of [n, m]) for (let k = 0; k < q.array.length; k++) q.array[k] *= -1;
  return g;
}

// ---------------------------------------------------------------- paint

function livery(type: number, who: number) {
  const a = COLOURS[who], b = SECOND[who], number = String(NUMBERS[who]), s = SHAPES[type], X = (x: number) => (x + 2.4) / 4.8 * 1024;
  return art.texture(art.canvas(1024, 1024, (g, w) => {
    g.fillStyle = a; g.fillRect(0, 0, w, w);
    const ring = (x: number, y: number, r: number, turn: number, mirror = false) => {
      g.save(); g.translate(x, y); g.rotate(turn); if (mirror) g.scale(-1, 1);
      g.fillStyle = "#f6f5f0"; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.lineWidth = 3; g.strokeStyle = "#15171b"; g.stroke();
      g.fillStyle = "#15171b"; g.font = `800 ${r * 1.15}px "Segoe UI", system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(number, 0, r * 0.07); g.restore();
    };
    // From above: the first 512 rows, the left side of the car at the top.
    const mid = 256, k = 1024 / 4.4;
    g.fillStyle = b;
    if (s.stripes === 0) { g.beginPath(); g.moveTo(X(2.4), mid - 30); g.lineTo(X(2.4), mid + 30); g.lineTo(X(-2.4), mid + 92); g.lineTo(X(-2.4), mid - 92); g.fill(); g.fillStyle = a; g.beginPath(); g.moveTo(X(2.4), mid - 8); g.lineTo(X(2.4), mid + 8); g.lineTo(X(-2.4), mid + 58); g.lineTo(X(-2.4), mid - 58); g.fill(); }
    if (s.stripes === 1) { g.fillRect(0, mid - 72, w, 56); g.fillRect(0, mid + 16, w, 56); }
    if (s.stripes === 2) { g.beginPath(); g.moveTo(X(2.4), 0); g.lineTo(X(0.9), 0); g.lineTo(X(-0.5), 512); g.lineTo(X(1.4), 512); g.fill(); g.beginPath(); g.moveTo(X(0.55), 0); g.lineTo(X(0.3), 0); g.lineTo(X(-1.1), 512); g.lineTo(X(-0.85), 512); g.fill(); }
    if (s.stripes === 3) { g.fillRect(0, 0, w, mid - 130); g.fillRect(0, mid + 130, w, 260); g.fillStyle = "#15171b"; g.fillRect(0, mid - 138, w, 9); g.fillRect(0, mid + 129, w, 9); }
    ring(X(s.cabin.from + (s.long - s.cabin.from) * 0.5), mid, 48, -Math.PI / 2);
    if (s.stripes !== 3) ring(X((s.cabin.screen + s.cabin.end) / 2), mid, 46, -Math.PI / 2);
    g.strokeStyle = "rgba(10,10,12,.65)"; g.lineWidth = 2;                // gaps of bonnet and boot
    const hood = s.wide * 0.74 * k; g.strokeRect(X(s.cabin.from + 0.1), mid - hood, X(s.long - 0.16) - X(s.cabin.from + 0.1), 2 * hood);
    g.beginPath(); g.moveTo(X(s.cabin.to + 0.02), mid - hood); g.lineTo(X(-s.long + 0.05), mid - hood); g.moveTo(X(s.cabin.to + 0.02), mid + hood); g.lineTo(X(-s.long + 0.05), mid + hood); g.stroke();
    // Both sides: 256 rows each, 1.3 m high.
    for (const left of [true, false]) {
      const base = left ? 768 : 1024, Y = (y: number) => base - y / 1.3 * 256;
      g.save(); g.beginPath(); g.rect(0, base - 256, w, 256); g.clip();
      g.fillStyle = b;
      if (s.stripes === 0) { g.beginPath(); g.moveTo(X(2.4), Y(0.42)); g.lineTo(X(-2.4), Y(0.72)); g.lineTo(X(-2.4), Y(0)); g.lineTo(X(2.4), Y(0.3)); g.fill(); g.fillStyle = "#15171b"; g.fillRect(0, Y(0.3), w, 60); }
      if (s.stripes === 1) { g.fillRect(0, Y(0.36), w, 12); g.fillRect(0, Y(0.3), w, 40); }
      if (s.stripes === 2) for (const x of [1.35, -0.35]) { g.beginPath(); g.moveTo(X(x), Y(1.3)); g.lineTo(X(x - 0.45), Y(0)); g.lineTo(X(x - 1.1), Y(0)); g.lineTo(X(x - 0.5), Y(1.3)); g.fill(); }
      if (s.stripes === 3) { g.fillRect(0, Y(1.3), w, 256); g.fillStyle = a; g.fillRect(0, Y(0.5), w, 34); g.fillStyle = "#15171b"; g.fillRect(0, Y(0.24), w, 50); }
      ring(X((s.cabin.door[0] + s.cabin.door[1]) / 2 + 0.05), Y(s.stripes === 3 ? 0.44 : 0.6), s.stripes === 3 ? 30 : 44, 0, left);
      const word = (t: string, x: number, y: number, size: number) => { g.save(); g.translate(X(x), Y(y)); if (left) g.scale(-1, 1); g.font = `800 ${size}px "Segoe UI", system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#f3f2ec"; g.strokeStyle = "rgba(15,16,20,.75)"; g.lineWidth = 3; g.strokeText(t, 0, 0); g.fillText(t, 0, 0); g.restore(); };
      word("V16", s.front - 0.66, 0.55, 30); word("HALT OIL", s.rear + 0.72, 0.36, 20);
      g.strokeStyle = "rgba(10,10,12,.6)"; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(X(s.cabin.door[0] + 0.02), Y(1.2)); g.lineTo(X(s.cabin.door[0] + 0.05), Y(0.3)); g.lineTo(X(s.cabin.door[1]), Y(0.3)); g.lineTo(X(s.cabin.door[1] - 0.06), Y(1.2)); g.stroke();
      g.fillStyle = "rgba(10,10,12,.7)"; g.fillRect(X(s.cabin.door[1] + 0.1), Y(0.8), 24, 5);
      g.restore();
    }
  }));
}

// ---------------------------------------------------------------- wheels

const wheelOf = new Map<string, { rubber: THREE.BufferGeometry; rim: THREE.BufferGeometry }>();
function wheel(s: Shape) {
  const id = `${s.wheel} ${s.tyre} ${s.stripes}`, old = wheelOf.get(id);
  if (old) return old;
  const R = s.wheel, w = s.tyre / 2, r = R * 0.72, p = (a: number, b: number) => new THREE.Vector2(a, b);
  const rubber = new THREE.LatheGeometry([p(r, -w * 0.9), p(R * 0.9, -w), p(R * 0.975, -w * 0.9), p(R, -w * 0.62), p(R, -w * 0.12), p(R * 0.985, -w * 0.1), p(R * 0.985, w * 0.1), p(R, w * 0.12), p(R, w * 0.62), p(R * 0.975, w * 0.9), p(R * 0.9, w), p(r, w * 0.9)], 40).rotateX(Math.PI / 2);
  const rim: THREE.BufferGeometry[] = [new THREE.LatheGeometry([p(r * 1.01, -w * 0.9), p(r * 0.94, -w * 0.82), p(r * 0.93, w * 0.82), p(r * 1.01, w * 0.9)], 40).rotateX(Math.PI / 2), new THREE.CylinderGeometry(0.055, 0.065, 0.07, 18).rotateX(Math.PI / 2).translate(0, 0, w * 0.72)];
  const spokes = [10, 5, 7, 12][s.stripes];
  for (let k = 0; k < spokes; k++) {
    const f = new THREE.Shape(), a = s.stripes === 1 ? 0.055 : 0.022, b = s.stripes === 1 ? 0.03 : 0.013;
    f.moveTo(0.03, -a); f.lineTo(r * 0.96, -b); f.lineTo(r * 0.96, b); f.lineTo(0.03, a);
    const g = new THREE.ExtrudeGeometry(f, { depth: 0.035, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 1 }); g.rotateY(-0.1); g.translate(0, 0, w * 0.56); g.rotateZ(k / spokes * 2 * Math.PI);
    rim.push(g);
  }
  rim.push(new THREE.CylinderGeometry(r * 0.7, r * 0.7, 0.03, 28).rotateX(Math.PI / 2).translate(0, 0, w * 0.1));
  const made = { rubber, rim: mergeGeometries(rim.map((g) => { const q = g.index ? g.toNonIndexed() : g; return q; }))! };
  wheelOf.set(id, made);
  return made;
}

// ---------------------------------------------------------------- a car that stands in the picture

const bodies = new Map<number, Built>();
const M = {
  rubber: new THREE.MeshStandardMaterial({ color: "#17181a", roughness: 0.92 }), rim: new THREE.MeshStandardMaterial({ color: "#a9adb3", roughness: 0.3, metalness: 0.9 }),
  dark: new THREE.MeshStandardMaterial({ color: "#131417", roughness: 0.55, metalness: 0.2 }), glass: new THREE.MeshPhysicalMaterial({ color: "#0b0e12", roughness: 0.04, metalness: 0, clearcoat: 1, envMapIntensity: 1.6 }),
  metal: new THREE.MeshStandardMaterial({ color: "#d4d8dd", roughness: 0.2, metalness: 0.85, }), inside: new THREE.MeshStandardMaterial({ color: "#191b1f", roughness: 0.9, side: THREE.DoubleSide }),
};

export class CarModel {
  group = new THREE.Group(); shell = new THREE.Group();     // the shell leans on its springs, the wheels do not
  wheels: THREE.Group[] = []; spin = 0; rumble = 0; lean = { roll: 0, pitch: 0, heave: 0 };
  private head = new THREE.MeshStandardMaterial({ color: "#aab6c2", roughness: 0.08, metalness: 0.7, emissive: "#fff2d8", emissiveIntensity: 0 });
  private tail = new THREE.MeshStandardMaterial({ color: "#7c1410", roughness: 0.25, emissive: "#ff1a0c", emissiveIntensity: 0.3 });
  paint: THREE.MeshPhysicalMaterial; private bent: THREE.Mesh[] = []; private cover: THREE.Object3D[] = []; private inside: THREE.Mesh; shape: Shape;
  halo: THREE.Mesh | null = null; shadow: THREE.Mesh;

  constructor(readonly type: number, readonly who: number, ghost = false) {
    const s = this.shape = SHAPES[type];
    let b = bodies.get(type);
    if (!b) bodies.set(type, b = body(s));
    this.paint = new THREE.MeshPhysicalMaterial({ map: livery(type, who), roughness: 0.34, metalness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide });
    const put = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D = this.shell, shadow = true) => { const o = new THREE.Mesh(g, m); o.castShadow = shadow; o.receiveShadow = true; to.add(o); return o; };
    this.bent.push(put(b.paint, this.paint), put(b.head, this.head, this.shell, false), put(b.tail, this.tail, this.shell, false));
    const frame = put(b.frame, this.paint), glass = put(b.glass, M.glass); this.bent.push(frame, glass); this.cover.push(frame, glass);
    put(b.dark, M.dark); put(b.metal, M.metal, this.shell, false); if (b.round) put(b.round, this.head, this.shell, false); put(b.extra, this.tail, this.shell, false);
    this.inside = put(b.frame, M.inside, this.shell, false); this.inside.visible = false; this.bent.push(this.inside);
    for (const [x, z] of [[s.front, -1], [s.front, 1], [s.rear, -1], [s.rear, 1]]) {
      const g = new THREE.Group(), w = wheel(s), roll = new THREE.Group();
      put(w.rubber, M.rubber, roll); put(w.rim, M.rim, roll, false);   // the rim's shadow falls within the tyre's if (z < 0) roll.rotation.y = Math.PI;
      const turn = new THREE.Group(); turn.add(roll); g.add(turn);
      g.position.set(x, s.wheel, z * (s.wide - s.tyre / 2 - 0.03)); this.group.add(g); this.wheels.push(g);
    }
    this.group.add(this.shell);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 2.7).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: art.contact(), transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 }));
    this.shadow.position.y = 0.05; this.shadow.renderOrder = 1; this.group.add(this.shadow);
    if (ghost) {
      const m = new THREE.MeshBasicMaterial({ color: "#a8d8ff", transparent: true, opacity: 0.2, depthWrite: false });
      this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.material = m; o.castShadow = false; } });
      this.shadow.visible = false;
    }
  }

  /** Puts the car where the V16 says it is. Only springs, turning wheels and lamps are added here. */
  set(c: Car, slope: number, dt: number, lit: boolean) {
    this.group.position.set(c.x, c.z + 0.03, -c.y);
    this.group.rotation.set(0, c.turn, slope, "YXZ");
    const k = 1 - Math.exp(-dt * 11), clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v)), shake = c.flags & 8 ? 0.02 : c.flags & 16 ? 0.008 : 0, fast = Math.min(1, Math.abs(c.u) / 12);
    this.lean.roll += (clamp(c.side * 0.0034, 0.06) - this.lean.roll) * k; this.lean.pitch += (clamp(c.push * 0.0032, 0.045) - this.lean.pitch) * k;
    // Kerbs and grass shake the body: an even tremble of about 8 and 5 a second, not a new random height every picture,
    // which on a fast screen looks like flicker and on a slow one like jumps.
    this.rumble += dt;
    this.lean.heave += ((Math.sin(this.rumble * 53) * 0.6 + Math.sin(this.rumble * 31 + 1.7) * 0.4) * shake * fast - this.lean.heave) * Math.min(1, dt * 30);
    this.shell.rotation.set(this.lean.roll + this.lean.heave * 0.4, 0, this.lean.pitch + this.lean.heave * 0.5); this.shell.position.y = this.lean.heave - Math.abs(this.lean.roll) * 0.2;
    this.spin += c.u / this.shape.wheel * dt;
    this.wheels.forEach((w, i) => {
      const turn = w.children[0], roll = turn.children[0], stuck = i > 1 && c.hand, left = i % 2 === 0;
      turn.rotation.y = i < 2 ? c.steer : 0;
      if (!stuck) roll.rotation.z = (left ? 1 : -1) * (this.spin + (i > 1 && c.flags & 2 ? this.spin * 0.6 : 0)), roll.rotation.order = "YXZ";
    });
    for (const m of this.bent) if (m.morphTargetInfluences) m.morphTargetInfluences[0] = c.hurt * 0.9;
    this.paint.color.setScalar(1 - c.hurt * 0.35);
    this.head.emissiveIntensity = lit ? 5 : 0.15;
    this.tail.emissiveIntensity = c.flags & 1 || c.brake > 0.1 ? 4.5 : lit ? 1.1 : 0.2;
  }
  /** From the driver's seat the roof is seen from below and the windows not at all. */
  within(on: boolean) { for (const o of this.cover) o.visible = !on; this.inside.visible = on; }
}

// ---------------------------------------------------------------- the driver's place

export class Cockpit {
  group = new THREE.Group(); private wheel = new THREE.Group(); private g: CanvasRenderingContext2D; private map: THREE.CanvasTexture;
  constructor(s: Shape, readonly red: number) {
    const [ex, ey, ez] = s.eye, leather = new THREE.MeshStandardMaterial({ color: "#24262b", roughness: 0.85 }), soft = new THREE.MeshStandardMaterial({ color: "#15161a", roughness: 0.95 }), metal = new THREE.MeshStandardMaterial({ color: "#8b9097", roughness: 0.35, metalness: 0.8 });
    const put = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = this.group) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); to.add(o); return o; };
    const dash = new THREE.Shape(); dash.moveTo(0, 0); dash.lineTo(0.5, 0); dash.lineTo(0.5, 0.2); dash.quadraticCurveTo(0.3, 0.27, 0.06, 0.25); dash.quadraticCurveTo(-0.03, 0.22, 0, 0.1);
    const wide = s.cabin.base * 1.75; put(new THREE.ExtrudeGeometry(dash, { depth: wide, bevelEnabled: false }), soft, ex + 0.62, ey - 0.5, -wide / 2);
    const hood = new THREE.CylinderGeometry(0.24, 0.24, 0.22, 24, 1, true, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2);
    put(hood, new THREE.MeshStandardMaterial({ color: "#101114", side: THREE.DoubleSide }), ex + 0.64, ey - 0.33, ez).rotation.x = -Math.PI / 2;
    const c = art.canvas(512, 256, () => {}); this.g = c.getContext("2d")!; this.map = new THREE.CanvasTexture(c); this.map.colorSpace = THREE.SRGBColorSpace;
    const screen = put(new THREE.PlaneGeometry(0.36, 0.18), new THREE.MeshBasicMaterial({ map: this.map, toneMapped: false }), ex + 0.56, ey - 0.225, ez); screen.rotation.set(0, -Math.PI / 2, 0); screen.rotateX(-0.2);
    this.wheel.position.set(ex + 0.43, ey - 0.43, ez); this.wheel.rotation.set(0, -Math.PI / 2, 0); this.wheel.rotateX(-0.3);
    const turn = new THREE.Group(); this.wheel.add(turn); this.group.add(this.wheel);
    put(new THREE.TorusGeometry(0.17, 0.017, 12, 48), leather, 0, 0, 0, turn);
    for (const a of [0, Math.PI, -Math.PI / 2]) { const q = put(new THREE.BoxGeometry(0.14, 0.035, 0.014), metal, Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0, turn); q.rotation.z = a; }
    put(new THREE.CylinderGeometry(0.046, 0.046, 0.03, 24).rotateX(Math.PI / 2), soft, 0, 0, 0.006, turn);
    put(new THREE.BoxGeometry(0.018, 0.036, 0.04), new THREE.MeshStandardMaterial({ color: "#c2281f" }), 0, 0.17, 0, turn);
    const glove = new THREE.MeshStandardMaterial({ color: "#2e3138", roughness: 0.8 }), sleeve = new THREE.MeshStandardMaterial({ color: "#9c2a22", roughness: 0.9 });
    for (const z of [-1, 1]) {
      put(new THREE.SphereGeometry(0.038, 14, 10).scale(0.85, 1.25, 1), glove, z * 0.17, 0.01, 0.012, turn);
      const arm = put(new THREE.CylinderGeometry(0.036, 0.052, 0.34, 12), sleeve, ex + 0.3, ey - 0.47, ez + z * 0.22); arm.rotation.z = -1.05;
    }
    for (const z of [-1, 1]) put(new THREE.BoxGeometry(2, 0.6, 0.06), soft, ex + 0.2, ey - 0.5, z * (s.cabin.base + 0.01));
    put(new THREE.BoxGeometry(2.2, 0.05, 1.7), soft, ex + 0.2, ey - 0.8, 0);
    put(new THREE.BoxGeometry(0.02, 0.05, 0.19), new THREE.MeshStandardMaterial({ color: "#7f8a95", roughness: 0.06, metalness: 1 }), ex + 0.5, Math.min(ey + 0.15, s.cabin.high - 0.07), s.eye[2] ? 0.02 : 0.22);
  }
  set(c: Car) {
    this.wheel.children[0].rotation.z = c.steer * 5.2;
    const g = this.g, red = this.red;
    g.fillStyle = "#07090c"; g.fillRect(0, 0, 512, 256);
    const n = 24, on = Math.round(c.rpm / (red + 300) * n);
    for (let i = 0; i < n; i++) { g.fillStyle = i < on ? (i > n * 0.86 ? "#ff4030" : i > n * 0.7 ? "#f4c430" : "#e8edf2") : "#20262e"; g.fillRect(18 + i * 20, 18, 15, 34); }
    g.textAlign = "center"; g.textBaseline = "alphabetic"; g.fillStyle = "#f3f5f7"; g.font = '700 138px "Segoe UI", system-ui, sans-serif'; g.fillText(c.u < -0.5 ? "R" : String(c.gear + 1), 256, 172);
    g.font = '600 66px "Segoe UI", system-ui, sans-serif'; g.fillText(String(Math.round(Math.abs(c.u) * 3.6)), 104, 136); g.fillText((c.rpm / 1000).toFixed(1), 408, 136);
    g.fillStyle = "#8b95a1"; g.font = '500 26px "Segoe UI", system-ui, sans-serif'; g.fillText("km/h", 104, 170); g.fillText("rpm × 1000", 408, 170);
    g.fillStyle = "#e0463a"; g.fillRect(20, 190, 230 * c.brake, 10); g.fillStyle = "#58b978"; g.fillRect(262, 190, 230 * c.gas, 10);
    this.map.needsUpdate = true;
  }
}
