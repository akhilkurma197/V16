// The road and what stands beside it, built from the table of points the V16 published. The V16 only knows the centre line,
// the widths, the barriers and the heights; everything farther away is decoration and cannot be touched.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as art from "./art";
import type { Table } from "./scene";

export const COAST = 0, CITY = 1, MOUNTAINS = 2;
const SUB = 4;

/** One slice across the road, every 2 m. `nx, ny` points to the left. */
export interface Slice { x: number; y: number; z: number; nx: number; ny: number; half: number; left: number; right: number; zone: number; s: number; bend: number; path: number; pace: number }

export function slices(t: Table): Slice[] {
  const p = t.points, n = p.length, out: Slice[] = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [p[(i + n - 1) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]];
    for (let k = 0; k < SUB; k++) {
      const u = k / SUB, curve = (k0: number, k1: number, k2: number, k3: number) => 0.5 * (2 * k1 + (k2 - k0) * u + (2 * k0 - 5 * k1 + 4 * k2 - k3) * u * u + (3 * k1 - k0 - 3 * k2 + k3) * u ** 3);
      const slope = (k0: number, k1: number, k2: number, k3: number) => 0.5 * ((k2 - k0) + 2 * (2 * k0 - 5 * k1 + 4 * k2 - k3) * u + 3 * (3 * k1 - k0 - 3 * k2 + k3) * u * u);
      const mix = (f: "z" | "half" | "left" | "right" | "path" | "pace") => b[f] + (c[f] - b[f]) * u;
      const x = curve(a.x, b.x, c.x, d.x), y = curve(a.y, b.y, c.y, d.y), tx = slope(a.x, b.x, c.x, d.x), ty = slope(a.y, b.y, c.y, d.y), l = Math.hypot(tx, ty) || 1;
      const before = out.at(-1);
      if (before) s += Math.hypot(x - before.x, y - before.y);
      out.push({ x, y, z: mix("z"), nx: -ty / l, ny: tx / l, half: mix("half"), left: mix("left"), right: mix("right"), zone: b.zone, s, bend: 0, path: mix("path"), pace: mix("pace") });
    }
  }
  // How much the road turns, positive to the left, in radians for each metre.
  const m = out.length;
  out.forEach((o, i) => {
    const a = out[(i + m - 5) % m], b = out[(i + 5) % m], turn = Math.atan2(a.nx * b.ny - a.ny * b.nx, a.nx * b.nx + a.ny * b.ny);
    o.bend = turn / 20;
  });
  return out;
}

/** A band along the whole road. `line` gives, for one slice, the points across it: distance to the left, height over the road, u. */
function band(all: Slice[], line: (s: Slice, i: number) => [number, number, number][], long: number, keep?: (s: Slice, i: number) => boolean): THREE.BufferGeometry {
  const n = all.length, wide = line(all[0], 0).length, pos: number[] = [], uv: number[] = [], index: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = all[i % n], v = (i === n ? all[n - 1].s + 2 : s.s) / long;
    for (const [off, up, u] of line(s, i % n)) { pos.push(s.x + s.nx * off, s.z + up, -(s.y + s.ny * off)); uv.push(u, v); }
    if (i < n && (!keep || keep(s, i))) for (let k = 0; k + 1 < wide; k++) { const a = i * wide + k; index.push(a, a + 1, a + wide, a + 1, a + wide + 1, a + wide); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Puts objects at many places. */
function many(geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], places: THREE.Matrix4[], shadow = true, colours?: THREE.Color[]) {
  const m = new THREE.InstancedMesh(geometry, material, places.length);
  places.forEach((p, i) => { m.setMatrixAt(i, p); if (colours) m.setColorAt(i, colours[i % colours.length]); });
  m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false;
  return m;
}
const place = (x: number, y: number, z: number, turn = 0, size: number | [number, number, number] = 1) => {
  const s = typeof size === "number" ? [size, size, size] : size;
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(...(s as [number, number, number])));
};
const tinted = (g: THREE.BufferGeometry, colour: string) => {
  const c = new THREE.Color(colour), n = g.attributes.position.count;
  g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
  return g.index ? g.toNonIndexed() : g;
};
const join = (parts: THREE.BufferGeometry[]) => { for (const p of parts) for (const a of Object.keys(p.attributes)) if (!["position", "normal", "uv", "color"].includes(a)) p.deleteAttribute(a); return mergeGeometries(parts)!; };

export interface Light { hour: number; wet: boolean }
export interface World {
  group: THREE.Group; all: Slice[]; height(x: number, y: number): number; line: THREE.Mesh | null; lamps: THREE.Mesh; water: THREE.Texture | null;
  lights: THREE.MeshBasicMaterial[]; places: THREE.Vector3[]; middle: THREE.Vector3;
}

export function build(t: Table, light: Light): World {
  const all = slices(t), n = all.length, group = new THREE.Group(), theme = t.theme, night = light.hour === 2, dusk = light.hour > 0;
  const r = art.dice(97 + theme), wet = light.wet;
  const add = <T extends THREE.Object3D>(o: T, receive = true) => { o.receiveShadow = receive; group.add(o); return o; };
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o });
  const both = THREE.DoubleSide;

  // ------------------------------------------------------------ ground far away

  const xs = t.points.map((p) => p.x), ys = t.points.map((p) => p.y), far = 520;
  const x0 = Math.min(...xs) - far, x1 = Math.max(...xs) + far, y0 = Math.min(...ys) - far, y1 = Math.max(...ys) + far;
  const hills = art.noise(32, 5 + theme), rough = art.noise(64, 6 + theme);
  const low = Math.min(...t.points.map((p) => p.z));
  const wild = (x: number, y: number) => {                 // the land where no road is near
    const h = hills(x / 260 + 9, y / 260 + 9), d = rough(x / 70 + 9, y / 70 + 9);
    if (theme === CITY) return 0.2;
    if (theme === COAST) {                                 // sea in the north and west, hills in the south
      const shore = Math.min(1, Math.max(-1, (Math.min(405 - y, x + 620) + (d - 0.5) * 60) / 70));
      return shore < 0 ? -1 + shore * 9 : 3 * shore + shore * Math.max(0, h - 0.25) * (30 + Math.max(0, -y - 300) * 0.35);
    }
    const out = Math.max(0, Math.max(Math.abs(x + 50) - 420, Math.abs(y + 10) - 250)) / 300;
    return low - 6 + h * 34 + d * 9 + out ** 1.35 * (120 + 190 * h) + Math.max(0, y + 60) * 0.1;
  };
  const CELL = 9, gw = Math.ceil((x1 - x0) / CELL), gh = Math.ceil((y1 - y0) / CELL), land = new Float32Array((gw + 1) * (gh + 1)), near = new Float32Array(land.length);
  const flat = all.filter((_, i) => i % 2 === 0);
  for (let j = 0, k = 0; j <= gh; j++) for (let i = 0; i <= gw; i++, k++) {
    const x = x0 + i * CELL, y = y0 + j * CELL;
    let best = 1e9, sum = 0, total = 0, lowest = 1e9;
    for (const s of flat) {
      const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d2 > 40000) { if (d2 < best) best = d2; continue; }
      if (d2 < best) best = d2;
      const w = 1 / (d2 * d2 + 40);
      sum += w * s.z; total += w;
      if (d2 < 780) lowest = Math.min(lowest, s.z);
    }
    const d = Math.sqrt(best), road = total ? sum / total : 0, free = wild(x, y);
    const m = Math.min(1, Math.max(0, (d - 22) / (theme === MOUNTAINS ? 75 : 90))), soft = m * m * (3 - 2 * m);
    land[k] = total ? road * (1 - soft) + free * soft : free;
    if (d < 28) land[k] = Math.min(land[k], lowest) - (theme === CITY ? 0.35 : 0.9);
    near[k] = d;
  }
  const height = (x: number, y: number) => {
    const u = Math.min(gw - 0.001, Math.max(0, (x - x0) / CELL)), v = Math.min(gh - 0.001, Math.max(0, (y - y0) / CELL)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * (gw + 1) + i;
    return (land[k] * (1 - a) + land[k + 1] * a) * (1 - b) + (land[k + gw + 1] * (1 - a) + land[k + gw + 2] * a) * b;
  };
  const distance = (x: number, y: number) => near[Math.min(gh, Math.max(0, Math.round((y - y0) / CELL))) * (gw + 1) + Math.min(gw, Math.max(0, Math.round((x - x0) / CELL)))];
  {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(land.length * 3), uv = new Float32Array(land.length * 2), colour = new Float32Array(land.length * 3), bare = new Float32Array(land.length), index: number[] = [];
    const C = { grass: new THREE.Color("#ffffff"), sand: new THREE.Color("#f3dfae"), rock: new THREE.Color("#b9b1a6"), snow: new THREE.Color("#ffffff").multiplyScalar(2.1), dark: new THREE.Color("#9fb08c") }, c = new THREE.Color();
    for (let j = 0, k = 0; j <= gh; j++) for (let i = 0; i <= gw; i++, k++) {
      const x = x0 + i * CELL, y = y0 + j * CELL, h = land[k];
      pos.set([x, h, -y], k * 3); uv.set([x / 14, y / 14], k * 2);
      const e = Math.hypot(h - land[Math.min(land.length - 1, k + 1)], h - land[Math.min(land.length - 1, k + gw + 1)]) / CELL;
      c.copy(C.grass).lerp(C.dark, rough(x / 50, y / 50) * 0.8);
      if (theme === COAST) c.lerp(C.sand, Math.min(1, Math.max(0, (2.4 - h) / 1.4)));
      if (theme === MOUNTAINS) {
        const rock = Math.min(1, Math.max(0, (e + 0.25 * rough(x / 34, y / 34) - 0.62) * 4)), snow = Math.min(1, Math.max(0, (h - 215 - 70 * rough(x / 90, y / 90)) / 26));
        bare[k] = Math.max(rock, snow); c.lerp(C.rock, rock); c.lerp(C.snow, snow);
      }
      colour.set([c.r, c.g, c.b], k * 3);
      if (i < gw && j < gh) index.push(k, k + 1, k + gw + 1, k + 1, k + gw + 2, k + gw + 1);
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); g.setAttribute("color", new THREE.BufferAttribute(colour, 3)); g.setAttribute("bare", new THREE.BufferAttribute(bare, 1));
    g.setIndex(index); g.computeVertexNormals();
    const earth = std({ map: art.ground(theme === CITY ? "stone" : theme === COAST ? "dry" : "grass"), vertexColors: true, roughness: wet ? 0.7 : 1 });
    // The same picture in two sizes hides that it repeats. Where the ground is bare it loses its green.
    earth.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float bare; varying float vBare;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvBare = bare;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vBare;")
        .replace("#include <map_fragment>", `vec4 fine = texture2D(map, vMapUv), wide = texture2D(map, vMapUv * .113 + .37), huge = texture2D(map, vMapUv.yx * .021);
          vec3 earthy = fine.rgb * (wide.g * .9 + huge.g * .9 + .12) * 1.75;
          diffuseColor.rgb *= mix(earthy, vec3(dot(earthy, vec3(.3, .59, .11)) * 1.08) * vec3(.98, .97, .95), vBare);`);
    };
    add(new THREE.Mesh(g, earth));
  }

  let water: THREE.Texture | null = null;
  if (theme === COAST) {
    water = art.waves(); water.repeat.set(160, 160);
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), std({ color: night ? "#0a1a24" : "#1c4f63", roughness: 0.16, metalness: 0.35, normalMap: water, normalScale: new THREE.Vector2(0.55, 0.55) }));
    sea.rotation.x = -Math.PI / 2; sea.position.y = 0.1;
    add(sea);
  }
  if (theme === MOUNTAINS || theme === COAST) {            // ranges at the horizon
    for (let ring = 0; ring < 2; ring++) {
      const g = new THREE.BufferGeometry(), pos: number[] = [], colour: number[] = [], index: number[] = [], radius = 1500 + ring * 700, k = art.noise(64, 80 + ring), N = 220;
      for (let i = 0; i <= N; i++) {
        const a = i / N * 2 * Math.PI, u = i / N * 64, top = (theme === COAST ? 50 + 130 * ring : 210 + 190 * ring) * (0.35 + 0.8 * k(u, 3) + 0.35 * k(u * 3 % 64, 8)) * (theme === COAST ? Math.max(0.04, 0.4 - Math.sin(a) * 0.7) : 1);
        for (const [h, w] of [[-60, 0.25], [top * 0.62, 0.4], [top, 1]]) { pos.push(Math.cos(a) * radius, h, -Math.sin(a) * radius); const b = theme === MOUNTAINS && w === 1 ? 0.92 : 0.2 + ring * 0.08; colour.push(b, b * 1.06, b * (w === 1 && theme === MOUNTAINS ? 1.06 : 1.02)); }
        if (i < N) for (let j = 0; j < 2; j++) { const q = i * 3 + j; index.push(q, q + 3, q + 1, q + 1, q + 3, q + 4); }
      }
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3)); g.setIndex(index); g.computeVertexNormals();
      add(new THREE.Mesh(g, std({ vertexColors: true, side: both, flatShading: true, roughness: 1 })), false);
    }
  }

  // ------------------------------------------------------------ road

  const tar = art.asphalt(theme === CITY), road = std({ map: tar, normalMap: art.asphaltBumps(), normalScale: new THREE.Vector2(wet ? 0.12 : 0.5, wet ? 0.12 : 0.5), roughness: wet ? 0.5 : 0.93 });
  road.normalMap!.repeat.set(8, 9);
  if (wet) { road.roughnessMap = art.puddles(); road.roughnessMap.repeat.set(1, 0.45); road.color.set("#8d9096"); road.metalness = 0.12; road.envMapIntensity = 1.5; }
  add(new THREE.Mesh(band(all, (s) => [[s.half, 0.01, 0], [0, 0.03, 0.5], [-s.half, 0.01, 1]], 16), road));

  const tight = (s: Slice) => Math.abs(s.bend) > 0.006, near5 = all.map((_, i) => [-6, -3, 0, 3, 6].some((d) => tight(all[(i + d + n) % n])));
  const kerb = std({ map: art.kerbs(), roughness: wet ? 0.35 : 0.8 });
  for (const side of [1, -1]) add(new THREE.Mesh(band(all, (s) => side > 0 ? [[s.half + 1.15, 0.06, 1], [s.half + 0.1, 0.075, 0.1], [s.half - 0.04, 0.015, 0]] : [[-s.half + 0.04, 0.015, 0], [-s.half - 0.1, 0.075, 0.1], [-s.half - 1.15, 0.06, 1]], 4, (_, i) => near5[i]), kerb));

  const border = std({ map: art.ground(theme === CITY ? "stone" : theme === COAST ? "grass" : "grass"), roughness: wet ? 0.65 : 1, color: theme === CITY ? "#c9c9c9" : "#ffffff" });
  for (const side of [1, -1]) add(new THREE.Mesh(band(all, (s, i) => {
    const edge = side > 0 ? s.left : s.right, up = theme === CITY ? 0.1 : 0, under = height(s.x + s.nx * side * (edge + 9), s.y + s.ny * side * (edge + 9)) - s.z;
    const row: [number, number, number][] = [[s.half - 0.05, 0, 0], [s.half + (edge - s.half) * 0.5, up * 0.6 + (near5[i] ? 0.02 : 0), 0.45], [edge + 1.2, up, 1], [edge + 9, Math.min(0.2, under) - 0.12, 2.2], [edge + 12, Math.min(-1.5, under - 1.6), 2.7]];
    return side > 0 ? row.reverse() : row.map(([o, h, u]) => [-o, h, u]);
  }, 7), border));

  // ------------------------------------------------------------ barriers, all where the V16 stops the cars

  const wall = std({ roughness: 0.75, color: theme === CITY ? "#c8c6c0" : "#aeb4ba", metalness: theme === CITY ? 0 : 0.75, side: both });
  if (theme !== CITY) wall.roughness = 0.42;
  const shape: [number, number][] = theme === CITY ? [[-0.35, -0.2], [-0.35, 0.02], [-0.1, 0.35], [-0.02, 1.05], [0.28, 1.05], [0.5, -0.2]] : [[0.06, 0.34], [0, 0.4], [0.09, 0.5], [0, 0.6], [0, 0.66], [0.09, 0.76], [0, 0.86], [0.06, 0.9]];
  for (const side of [1, -1]) {
    const m = add(new THREE.Mesh(band(all, (s) => { const e = side > 0 ? s.left : s.right, row = shape.map(([o, h], k): [number, number, number] => [side * (e + o), h, k / (shape.length - 1)]); return side > 0 ? row.reverse() : row; }, 4), wall));
    m.castShadow = true;
  }
  if (theme !== CITY) add(many(new THREE.BoxGeometry(0.12, 1.05, 0.16).translate(0, 0.4, 0), std({ color: "#6d6a64" }), all.flatMap((s, i) => i % 2 ? [] : [1, -1].map((side) => { const e = side > 0 ? s.left : -s.right, o = e + side * 0.16; return place(s.x + s.nx * o, s.z, -(s.y + s.ny * o), Math.atan2(s.nx, -s.ny)); })), false));

  // Boards on the barriers of the straights, arrows outside the bends.
  {
    const panel = (list: { i: number; side: number; which: number }[], long: number, high: number, low: number, across: number, down: number, out: number) => {
      const pos: number[] = [], uv: number[] = [], index: number[] = [];
      for (const { i, side, which } of list) {
        const a = all[i], b = all[(i + long / 2) % n], at = (s: Slice) => side * ((side > 0 ? s.left : s.right) + out), k = pos.length / 3, c = which % across, d = Math.floor(which / across) % down;
        for (const [s, u] of [[a, side > 0 ? 0 : 1], [b, side > 0 ? 1 : 0]] as [Slice, number][]) for (const v of [0, 1]) { pos.push(s.x + s.nx * at(s), s.z + low + v * high, -(s.y + s.ny * at(s))); uv.push((c + u) / across, 1 - (d + 1 - v) / down); }
        index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(index); g.computeVertexNormals();
      return g;
    };
    const adverts: { i: number; side: number; which: number }[] = [], turns: typeof adverts = [];
    for (let i = 0; i + 4 < n; i += 4) {
      const calm = [0, 2, 4].every((d) => Math.abs(all[i + d].bend) < 0.004);
      if (calm && (Math.floor(i / 40) % 3 < 2 || all[i].zone)) for (const side of [1, -1]) if (r() < 0.8) adverts.push({ i, side, which: Math.floor(i / 12 + (side > 0 ? 3 : 0)) % 8 });
      if (Math.abs(all[i].bend) > 0.011) turns.push({ i, side: all[i].bend > 0 ? -1 : 1, which: 0 });
    }
    const board = std({ map: art.boards(), roughness: 0.6, side: both, emissive: night ? "#ffffff" : "#000000", emissiveIntensity: night ? 0.13 : 0 });
    if (night) board.emissiveMap = board.map;
    const b = add(new THREE.Mesh(panel(adverts, 8, 0.95, theme === CITY ? 1.06 : 0.02, 4, 2, theme === CITY ? 0.06 : -0.05), board)); b.castShadow = true;
    const arrow = art.arrows(), g = panel(turns, 4, 1.1, theme === CITY ? 1.1 : 0.95, 1, 1, 0.02), uv = g.attributes.uv;
    // Arrows point where the road goes. The board on the right reads from the road back to front, so its arrow is turned.
    turns.forEach(({ side }, k) => { if (side < 0) for (let v = 0; v < 4; v++) uv.setX(k * 4 + v, 1 - uv.getX(k * 4 + v)); });
    const m = std({ map: arrow, roughness: 0.6, side: both, emissiveMap: arrow, emissive: dusk ? "#ffffff" : "#000000", emissiveIntensity: night ? 0.45 : 0.15 });
    add(new THREE.Mesh(g, m)).castShadow = true;
  }

  // ------------------------------------------------------------ start, checkpoints, grid

  const steel = std({ color: "#2b2f36", metalness: 0.6, roughness: 0.45 }), lights: THREE.MeshBasicMaterial[] = [];
  const across = (i: number, off: number, up = 0) => { const s = all[(i + n) % n]; return new THREE.Vector3(s.x + s.nx * off, s.z + up, -(s.y + s.ny * off)); };
  const facing = (i: number) => { const s = all[(i + n) % n]; return Math.atan2(-s.nx, s.ny); };       // turned so that +x is along the road
  const gate = (i: number, label: string, paper: string, ink: string, start: boolean) => {
    const s = all[i], g = new THREE.Group(), wide = s.left + s.right + 2, mid = (s.left - s.right) / 2;
    g.position.copy(across(i, mid)); g.rotation.y = facing(i);
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
    for (const z of [wide / 2, -wide / 2]) box(0.5, 7, 0.5, 0, 3.4, z, steel);
    box(0.7, 0.18, wide, 0, 5.6, 0, steel); box(0.7, 0.18, wide, 0, 7, 0, steel);
    const sign = art.texture(art.canvas(1024, 96, (c, w, h) => {
      c.fillStyle = paper; c.fillRect(0, 0, w, h);
      if (start) for (let x = 0; x < 64; x++) for (let y = 0; y < 2; y++) if (x < 14 || x >= 50) { c.fillStyle = (x + y) % 2 ? "#f4f3ef" : "#111317"; c.fillRect(x * 16, y * 48, 16, 48); }
      c.fillStyle = ink; c.font = '800 62px "Segoe UI", system-ui, sans-serif'; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(label, w / 2, h / 2 + 3);
    }), { repeat: false });
    const m = std({ map: sign, emissiveMap: sign, emissive: "#ffffff", emissiveIntensity: dusk ? 0.5 : 0.08, roughness: 0.6 });
    for (const [x, turn] of [[-0.38, -Math.PI / 2], [0.38, Math.PI / 2]]) { const o = new THREE.Mesh(new THREE.PlaneGeometry(wide, 1.3), m); o.position.set(x, 6.3, 0); o.rotation.y = turn; g.add(o); }
    if (start) for (let k = 0; k < 5; k++) {               // the lights the V16 switches with its countdown
      const on = new THREE.MeshBasicMaterial({ color: "#1a0605" });
      lights.push(on);
      box(0.3, 1.05, 0.55, -0.1, 4.9, (k - 2) * 0.75, steel);
      for (const y of [5.12, 4.68]) { const o = new THREE.Mesh(new THREE.CircleGeometry(0.19, 20), on); o.position.set(-0.26, y, (k - 2) * 0.75); o.rotation.y = -Math.PI / 2; g.add(o); }
    }
    group.add(g);
  };
  gate(0, t.title.toUpperCase(), "#111317", "#f4f3ef", true);
  t.checks.forEach((c, k) => gate(c * SUB, `CHECKPOINT ${k + 1}`, "#e2a92c", "#17130a", false));
  const decal = (i: number, off: number, long: number, wide: number, map: THREE.Texture, opacity = 1) => {
    const g = new THREE.PlaneGeometry(long, wide); g.rotateX(-Math.PI / 2);
    const o = new THREE.Mesh(g, std({ map, transparent: true, opacity, polygonOffset: true, polygonOffsetFactor: -2, roughness: wet ? 0.4 : 0.85 }));
    o.position.copy(across(i, off, 0.035)); o.rotation.y = facing(i); o.receiveShadow = true; group.add(o);
  };
  decal(0, 0, 1.6, all[0].half * 2, art.texture(art.canvas(64, 512, (g, w, h) => { for (let x = 0; x < 4; x++) for (let y = 0; y < 32; y++) { g.fillStyle = (x + y) % 2 ? "#f1f0ea" : "#17181b"; g.fillRect(x * w / 4, y * h / 32, w / 4, h / 32); } }), { repeat: false }));
  const slot = art.texture(art.canvas(256, 128, (g, w, h) => { g.strokeStyle = "rgba(240,240,234,.9)"; g.lineWidth = 8; g.beginPath(); g.moveTo(w * 0.35, 6); g.lineTo(w - 6, 6); g.lineTo(w - 6, h - 6); g.lineTo(w * 0.35, h - 6); g.stroke(); }), { repeat: false });
  for (let k = 0; k < 6; k++) decal(n - (2 + k) * SUB + 1, k % 2 ? 2.62 : -2.62, 5.6, 2.8, slot);

  // ------------------------------------------------------------ what stands beside the road

  const lampHeads: THREE.Matrix4[] = [], poles: THREE.Matrix4[] = [], pools: THREE.Matrix4[] = [], places: THREE.Vector3[] = [];
  const clear = (x: number, y: number, room: number) => distance(x, y) > room;
  const beside = (i: number, side: number, out: number): [number, number] => { const s = all[(i + n) % n], o = side * ((side > 0 ? s.left : s.right) + out); return [s.x + s.nx * o, s.y + s.ny * o]; };

  if (theme === CITY || night) {
    const gap = theme === CITY ? 14 : 26;
    for (let i = 5; i < n; i += gap) {
      const side = Math.floor(i / gap) % 2 ? 1 : -1, s = all[i], [x, y] = beside(i, side, 1.1), turn = facing(i) + (side > 0 ? 0 : Math.PI);
      poles.push(place(x, s.z, -y, turn));
      const o = side * ((side > 0 ? s.left : s.right) - 2.4);
      lampHeads.push(place(s.x + s.nx * o, s.z + 8.1, -(s.y + s.ny * o), turn));
      pools.push(place(s.x + s.nx * o * 0.6, s.z + 0.05, -(s.y + s.ny * o * 0.6), turn, 1));
    }
    const pole = join([tinted(new THREE.CylinderGeometry(0.07, 0.13, 8.2, 8).translate(0, 4.1, 0), "#50555d"), tinted(new THREE.CylinderGeometry(0.05, 0.05, 3.6, 6).rotateX(Math.PI / 2).translate(0, 8.2, 1.75), "#50555d")]);
    add(many(pole, std({ vertexColors: true, metalness: 0.5, roughness: 0.5 }), poles));
    if (dusk) {
      const pool = new THREE.MeshBasicMaterial({ map: art.glow(), color: "#ffcf8a", transparent: true, opacity: night ? 0.32 : 0.08, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, fog: false });
      const m = many(new THREE.PlaneGeometry(38, 30).rotateX(-Math.PI / 2), pool, pools, false); m.receiveShadow = false; m.renderOrder = 2; group.add(m);
    }
  }
  const lamps = many(new THREE.BoxGeometry(0.34, 0.1, 0.85), new THREE.MeshBasicMaterial({ color: dusk ? new THREE.Color("#ffe2b0").multiplyScalar(2.4) : new THREE.Color("#888a8c") }), lampHeads.length ? lampHeads : [place(0, -900, 0)], false);
  add(lamps);

  {                                                        // stands at the start
    const people = art.crowd(); people.repeat.set(3, 1);
    const body: THREE.BufferGeometry[] = [], seats: THREE.BufferGeometry[] = [], roof: THREE.BufferGeometry[] = [], depth = 11, up = 7;
    for (const side of [1, -1]) for (let i = 0; i < n; i++) {
      const start = i % 18 === 0, s = all[i];
      if (!start || s.zone !== 1 || Math.abs(s.bend) > 0.003) continue;
      const [x, y] = beside(i + 8, side, 5 + depth / 2);
      if (!clear(x, y, 15)) continue;
      const m = place(x, s.z + 0.1, -y, facing(i + 8) + (side > 0 ? 0 : Math.PI)), long = 34;
      const seat = new THREE.PlaneGeometry(long, Math.hypot(depth, up)); seat.rotateX(-Math.PI / 2 + Math.atan2(up, depth)); seat.translate(0, up / 2 + 1.3, 0); seat.rotateY(0);
      seats.push(seat.applyMatrix4(m));
      body.push(new THREE.BoxGeometry(long, 1.6, depth).translate(0, 0.5, 0).applyMatrix4(m), new THREE.BoxGeometry(long, up + 1.6, 0.3).translate(0, up / 2 + 0.7, -depth / 2).applyMatrix4(m));
      for (const k of [-long / 2 + 0.5, 0, long / 2 - 0.5]) body.push(new THREE.BoxGeometry(0.3, 12, 0.3).translate(k, 5.6, -depth / 2 + 0.4).applyMatrix4(m));
      roof.push(new THREE.BoxGeometry(long + 1, 0.25, depth + 2).rotateX(-0.09).translate(0, 11.7, 0.6).applyMatrix4(m));
      places.push(new THREE.Vector3(x, s.z, -y));
    }
    if (seats.length) {
      add(new THREE.Mesh(join(seats), std({ map: people, side: both }))).castShadow = true;
      add(new THREE.Mesh(join(body), std({ color: "#b4b6b8" }))).castShadow = true;
      add(new THREE.Mesh(join(roof), std({ color: "#e9eaea", metalness: 0.3, roughness: 0.5 }))).castShadow = true;
    }
  }

  // ------------------------------------------------------------ trees

  // Each tree is a trunk and some dozens of cards with leaves, whose light comes from where they are on the crown.
  const PLAIN: [number, number] = [0.5, 0.015];
  const plain = (g: THREE.BufferGeometry) => { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, ...PLAIN); return g; };
  const trunk = (h: number, a: number, b: number, colour: string) => tinted(plain(new THREE.CylinderGeometry(a, b, h, 7).translate(0, h / 2, 0)), colour);
  /** One card: its middle, its two sides, the part of the picture, and the direction the light sees. */
  const cards = (list: { at: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; cell: [number, number]; normal: THREE.Vector3; colour: THREE.Color }[]) => {
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], colour: number[] = [];
    for (const c of list) {
      const p = [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]];
      for (const [a, b] of p) { const q = c.at.clone().addScaledVector(c.u, a / 2).addScaledVector(c.v, b); pos.push(q.x, q.y, q.z); nor.push(c.normal.x, c.normal.y, c.normal.z); uv.push(c.cell[0] + (c.cell[1] - c.cell[0]) * (a + 1) / 2, 0.07 + 0.91 * b); colour.push(c.colour.r, c.colour.g, c.colour.b); }
    }
    const g = new THREE.BufferGeometry();
    for (const [name, l, n] of [["position", pos, 3], ["normal", nor, 3], ["uv", uv, 2], ["color", colour, 3]] as [string, number[], number][]) g.setAttribute(name, new THREE.Float32BufferAttribute(l, n));
    return g;
  };
  const LEAF: [number, number] = [0.01, 0.49], FIR: [number, number] = [0.505, 0.745], PALM: [number, number] = [0.755, 0.995], V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const crown = (balls: [x: number, y: number, z: number, r: number][], each: number, colour: string) => cards(balls.flatMap(([x, y, z, size]) => Array.from({ length: each }, (_, i) => {
    const a = i * 2.39996, h = 1 - (2 * i + 1) / each, d = V3(Math.cos(a) * Math.sqrt(1 - h * h), h, Math.sin(a) * Math.sqrt(1 - h * h)), u = V3(r() - 0.5, r() - 0.5, r() - 0.5).cross(d).normalize().multiplyScalar(size * 1.35), v = d.clone().multiplyScalar(0.35).add(u.clone().cross(d).normalize()).normalize().multiplyScalar(size * 1.35);
    const c = new THREE.Color(colour).multiplyScalar(0.62 + 0.3 * (h + 1) + r() * 0.2);
    return { at: V3(x, y, z).addScaledVector(d, size * 0.62).addScaledVector(v, -0.5), u, v, cell: LEAF, normal: d.clone().add(V3(0, 0.35, 0)).normalize(), colour: c };
  })));
  const fir = () => join([trunk(9, 0.03, 0.2, "#5a4636"), cards(Array.from({ length: 78 }, (_, i) => {
    const k = i / 78, a = i * 2.39996, long = 3.1 * (1 - k) ** 0.85 + 0.35, d = V3(Math.cos(a), 0, Math.sin(a)), v = d.clone().multiplyScalar(long).add(V3(0, k > 0.94 ? 0.9 : -long * 0.3, 0)), u = V3(-d.z, 0, d.x).multiplyScalar(long * 0.78);
    return { at: V3(0, 1 + k * 8.2, 0), u, v, cell: FIR, normal: d.clone().multiplyScalar(0.8).add(V3(0, 0.75, 0)).normalize(), colour: new THREE.Color("#5f8a4c").multiplyScalar(0.55 + k * 0.5 + r() * 0.16) };
  }))]);
  const oak = () => join([trunk(3.6, 0.17, 0.32, "#6b5846"), crown([[0, 5.1, 0, 2.1], [1.5, 4.5, 0.5, 1.5], [-1.4, 4.4, -0.6, 1.6], [0.2, 6.3, -0.4, 1.5], [-0.3, 4.6, 1.5, 1.4]], 24, "#8fae58")]);
  const palm = () => {
    const parts: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 7; k++) parts.push(tinted(plain(new THREE.CylinderGeometry(0.15, 0.18, 1.15, 8).rotateZ(-0.03 * k).translate(0.035 * k * k, 0.5 + k * 1.05, 0)), k % 2 ? "#8d795d" : "#9c8767"));
    const list: Parameters<typeof cards>[0] = [];
    for (let k = 0; k < 17; k++) {                         // every branch is bent, in four pieces
      const a = k * 2.39996, d = V3(Math.cos(a), 0, Math.sin(a)), side = V3(-d.z, 0, d.x), up = 0.9 - (k / 17) * 1.5, long = 3.4;
      let at = V3(1.5, 7.55, 0), angle = up;
      for (let q = 0; q < 4; q++) { const v = d.clone().multiplyScalar(Math.cos(angle) * long / 4).add(V3(0, Math.sin(angle) * long / 4, 0)), c: [number, number] = PALM; list.push({ at: at.clone(), u: side.clone().multiplyScalar(1.5), v, cell: c, normal: V3(d.x * 0.3, 1, d.z * 0.3).normalize(), colour: new THREE.Color("#9bb866").multiplyScalar(0.7 + r() * 0.3) }); at = at.add(v); angle -= 0.42; }
    }
    const g = cards(list), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) { const q = Math.floor(i / 6) % 4, b = (uv.getY(i) - 0.07) / 0.91; uv.setY(i, 0.07 + 0.91 * (q + b) / 4); }
    parts.push(g);
    return join(parts);
  };
  const leafMap = art.foliage();
  const leaf = std({ vertexColors: true, map: leafMap, alphaTest: 0.42, side: both, roughness: 0.85 });
  const forest = (make: () => THREE.BufferGeometry, count: number, room: number, reach: number, size: [number, number], want: (x: number, y: number, h: number) => boolean) => {
    const at: THREE.Matrix4[] = [], tints = Array.from({ length: 12 }, () => new THREE.Color().setHSL(0.2 + r() * 0.06, 0.16, 0.74 + r() * 0.26));
    for (let tries = 0; at.length < count && tries < count * 12; tries++) {
      const i = Math.floor(r() * n), [x, y] = beside(i, r() < 0.5 ? 1 : -1, room - 10 + r() ** 2 * reach), h = height(x, y);
      if (!clear(x, y, room) || !want(x, y, h)) continue;
      const k = size[0] + r() * (size[1] - size[0]);
      at.push(place(x, h - 0.25, -y, r() * 7, [k * (0.88 + r() * 0.24), k * (0.9 + r() * 0.3), k * (0.88 + r() * 0.24)]));
    }
    if (at.length) add(many(make(), leaf, at, true, tints));
  };
  if (theme === MOUNTAINS) { forest(fir, 1500, 17, 190, [0.8, 1.7], (x, y, h) => h < 130 && rough(x / 45, y / 45) > 0.3); forest(oak, 160, 17, 90, [0.7, 1.1], (_, __, h) => h < 45); }
  if (theme === COAST) { forest(palm, 330, 16, 70, [0.8, 1.25], (_, __, h) => h > 1.6); forest(oak, 420, 18, 170, [0.6, 1.1], (x, y, h) => h > 2.6 && rough(x / 45, y / 45) > 0.42); }
  if (theme === CITY) forest(oak, 130, 11.6, 5, [0.5, 0.72], (x, y) => clear(x, y, 11.4) && !clear(x, y, 15));

  {                                                        // bushes and stones behind the barriers
    const bush = crown([[0, 0.45, 0, 0.8], [0.8, 0.35, 0.2, 0.6]], 13, "#86a052"), stone = (() => { const g = new THREE.IcosahedronGeometry(0.8, 1), p = g.attributes.position, k = art.noise(8, 14); for (let i = 0; i < p.count; i++) { const f = 0.65 + 0.7 * k(p.getX(i) * 2 + 3, p.getY(i) * 2 + p.getZ(i) + 3); p.setXYZ(i, p.getX(i) * f, p.getY(i) * f * 0.7, p.getZ(i) * f); } g.computeVertexNormals(); return tinted(g, "#8b867c"); })();
    const spots = (count: number, size: number) => { const at: THREE.Matrix4[] = []; for (let k = 0; k < count * 4 && at.length < count; k++) { const i = Math.floor(r() * n), [x, y] = beside(i, r() < 0.5 ? 1 : -1, 1.6 + r() * r() * 26), h = height(x, y); if (clear(x, y, 14) && h > 1.2) at.push(place(x, Math.max(h, clear(x, y, 22) ? h : all[i].z - 0.5), -y, r() * 7, size * (0.5 + r()))); } return at; };
    if (theme !== CITY) { const b = spots(700, 1), s = spots(theme === MOUNTAINS ? 420 : 160, theme === MOUNTAINS ? 1.3 : 0.8); if (b.length) add(many(bush, leaf, b, true)); if (s.length) add(many(stone, std({ vertexColors: true, flatShading: true }), s, true)); }
  }

  // ------------------------------------------------------------ houses

  const house = (list: { x: number; y: number; z: number; turn: number; w: number; h: number; d: number }[], seed: number, kind: 0 | 1 | 2) => {
    if (!list.length) return;
    const f = art.fronts(seed, kind), geo: THREE.BufferGeometry[] = [], tops: THREE.BufferGeometry[] = [], unit = 24;       // 8 windows on 24 m
    for (const b of list) {
      const m = place(b.x, b.z + b.h / 2 - 1, -b.y, b.turn), g = new THREE.BoxGeometry(b.w, b.h, b.d), uv = g.attributes.uv, shift = Math.floor(r() * 8) / 8, snap = (v: number) => Math.max(1, Math.round(v / unit * 8)) / 8;
      for (let i = 0; i < uv.count; i++) { const face = Math.floor(i / 4); uv.setXY(i, uv.getX(i) * snap(face < 2 ? b.d : b.w) + shift, face === 2 || face === 3 ? 0.001 : uv.getY(i) * snap(b.h) + shift); }
      geo.push(g.applyMatrix4(m));
      tops.push(new THREE.BoxGeometry(b.w + 0.6, 0.9, b.d + 0.6).translate(0, b.h / 2, 0).applyMatrix4(m), new THREE.BoxGeometry(b.w * 0.35, 2.4, b.d * 0.3).translate(b.w * 0.15, b.h / 2 + 1.2, b.d * 0.1).applyMatrix4(m));
    }
    add(new THREE.Mesh(join(geo), std({ map: f.map, emissiveMap: f.lights, emissive: "#ffffff", emissiveIntensity: [0, 0.7, 1.25][light.hour], roughness: kind === 1 ? 0.35 : 0.85, metalness: kind === 1 ? 0.25 : 0 }))).castShadow = true;
    add(new THREE.Mesh(join(tops), std({ color: "#6c6963" }))).castShadow = true;
  };
  if (theme === CITY) {
    const lists: Parameters<typeof house>[0][] = [[], [], []], taken: [number, number, number][] = [];
    const room = (x: number, y: number, s: number) => clear(x, y, s + 12.5) && taken.every(([a, b, q]) => Math.hypot(a - x, b - y) > (s + q) * 0.86);
    for (let pass = 0; pass < 5; pass++) for (let i = 0; i < n; i += 5) for (const side of [1, -1]) {
      const w = 16 + r() * 18, d = 14 + r() * 14, [x, y] = beside(i, side, 6 + d / 2 + pass * 30);
      if (!room(x, y, Math.max(w, d) * 0.55)) continue;
      taken.push([x, y, Math.max(w, d) * 0.55]);
      lists[Math.floor(r() * 3)].push({ x, y, z: height(x, y), turn: facing(i), w, d, h: (12 + r() * 26) * (1 + pass * 0.35) * (r() < 0.12 ? 2 : 1) });
    }
    lists.forEach((l, k) => house(l, 200 + k, k as 0 | 1 | 2));
    const names: [string, string][] = [["24 HOURS", "#ff3f7a"], ["V16", "#35d0ff"], ["NOODLES", "#ffb02e"], ["HOTEL CARRY", "#b36bff"], ["ARCADE", "#4dff9d"], ["CINEMA", "#ff5a3c"]];
    names.forEach(([text, colour], k) => {
      const map = art.neon(text, colour), at: THREE.Matrix4[] = [];
      for (let q = 0; q < 7; q++) { const i = Math.floor((k + q * names.length + 0.5) / (7 * names.length) * n), side = (q + k) % 2 ? 1 : -1, [x, y] = beside(i, side, 3.5); if (clear(x, y, 9)) at.push(place(x, all[i].z + 6 + (q % 3) * 1.6, -y, facing(i) - Math.PI / 2 - side * 0.35, 1)); }
      if (at.length) { const m = many(new THREE.PlaneGeometry(5.4, 1.7), new THREE.MeshBasicMaterial({ map, side: both, color: new THREE.Color(1, 1, 1).multiplyScalar([0.8, 1.2, 1.9][light.hour]) }), at, false); m.receiveShadow = false; group.add(m); add(many(new THREE.BoxGeometry(0.16, 9, 0.16).translate(0, -4, -0.1), steel, at, false)); }
    });
    if (dusk) for (let i = 0; i < n; i += 1) if (all[i].zone === 3 && i % 10 === 0) {        // arches of light over the long straight
      const s = all[i], wide = s.left + s.right, g = new THREE.TorusGeometry(wide / 2 + 0.4, 0.07, 8, 40, Math.PI); g.rotateY(Math.PI / 2);
      const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(["#ff3f7a", "#35d0ff", "#b36bff"][i / 10 % 3]).multiplyScalar(2) }));
      o.position.copy(across(i, (s.left - s.right) / 2, 0.5)); o.rotation.y = facing(i); group.add(o);
    }
  }
  if (theme === COAST) {
    // White houses on the slopes, boats and cranes in the harbour.
    const villas: THREE.BufferGeometry[] = [], roofs: THREE.BufferGeometry[] = [], panes: THREE.BufferGeometry[] = [];
    const taken: [number, number][] = [];
    for (let k = 0, made = 0; k < 900 && made < 70; k++) {
      const i = Math.floor(r() * n), [x, y] = beside(i, r() < 0.5 ? 1 : -1, 12 + r() * 120), h = height(x, y);
      if (!clear(x, y, 27) || h < 3 || taken.some(([a, b]) => Math.hypot(a - x, b - y) < 17)) continue;
      made++; taken.push([x, y]);
      const w = 8 + r() * 6, d = 7 + r() * 4, up = r() < 0.4 ? 6.2 : 3.4, m = place(x, h - 0.8, -y, facing(i) + (r() - 0.5) * 0.5);
      villas.push(new THREE.BoxGeometry(w, up + 1, d).translate(0, up / 2, 0).applyMatrix4(m));
      const roof = new THREE.ConeGeometry(0.72, 1, 4, 1).rotateY(Math.PI / 4).scale(w * 1.06, 2, d * 1.06).translate(0, up + 1.45, 0); roofs.push(roof.applyMatrix4(m));
      for (let q = 0; q < 3; q++) for (let f = 0; f < up / 3 - 0.5; f++) for (const z of [1, -1]) panes.push(new THREE.BoxGeometry(1.1, 1.3, 0.08).translate((q - 1) * w * 0.3, 2 + f * 2.9, z * d / 2).applyMatrix4(m));
    }
    if (villas.length) {
      add(new THREE.Mesh(join(villas), std({ color: "#eee6d8" }))).castShadow = true;
      add(new THREE.Mesh(join(roofs), std({ color: "#b2593a", flatShading: true }))).castShadow = true;
      add(new THREE.Mesh(join(panes), std({ color: "#2c3a44", roughness: 0.2, emissive: "#ffcf8a", emissiveIntensity: [0, 0.5, 1.1][light.hour] })));
    }
    const hull = (() => { const s = new THREE.Shape(); s.moveTo(-5, -1.5); s.lineTo(3, -1.5); s.quadraticCurveTo(6, -1.1, 7.4, 0); s.quadraticCurveTo(6, 1.1, 3, 1.5); s.lineTo(-5, 1.5); return new THREE.ExtrudeGeometry(s, { depth: 1.6, bevelEnabled: false }).rotateX(-Math.PI / 2); })();
    const boat = join([tinted(hull.clone(), "#f2f1ec"), tinted(new THREE.BoxGeometry(5, 1.2, 2.2).translate(-0.8, 2.1, 0), "#ffffff"), tinted(new THREE.BoxGeometry(3.6, 0.5, 2.24).translate(-0.6, 2.2, 0), "#24313c"), tinted(new THREE.CylinderGeometry(0.06, 0.09, 13, 6).translate(0.8, 8, 0), "#d9d9d4")].map((g) => (g.index ? g.toNonIndexed() : g)));
    const boats: THREE.Matrix4[] = [], cranes: THREE.Matrix4[] = [], boxes: THREE.Matrix4[] = [];
    for (let k = 0; k < 500 && boats.length < 46; k++) { const x = -560 + r() * 1060, y = 440 + r() * 190; if (height(x, y) < -2) boats.push(place(x, -0.5, -y, r() * 7, 0.8 + r() * 0.8)); }
    for (let k = 0; k < 3000 && boxes.length < 130; k++) { const i = Math.floor(r() * n); if (all[i].zone !== 2) continue; const side = r() < 0.5 ? 1 : -1, [x, y] = beside(i, side, 7 + r() * 26), h = height(x, y); if (!clear(x, y, 21) || h < 1.6) continue; for (let q = 0; q < 1 + r() * 3; q++) boxes.push(place(x, h + 1 + q * 2.6, -y, facing(i))); }
    for (let i = 0, k = 0; i < n && k < 4; i += 50) { if (all[i].zone !== 2) continue; const [x, y] = beside(i, 1, 34), [a, b] = beside(i, -1, 34), [cx, cy] = height(x, y) < height(a, b) ? [x, y] : [a, b]; if (!clear(cx, cy, 30)) continue; k++; cranes.push(place(cx, Math.max(0, height(cx, cy)), -cy, facing(i) + Math.PI / 2)); }
    if (boats.length) add(many(boat, std({ vertexColors: true, roughness: 0.5 }), boats));
    if (boxes.length) add(many(new THREE.BoxGeometry(12, 2.55, 2.45), std({ roughness: 0.7 }), boxes, true, ["#a6452f", "#2f5f86", "#c38f2d", "#5a6a5b", "#8c8f93", "#7a3340"].map((c) => new THREE.Color(c))));
    if (cranes.length) {
      const beam = (w: number, h: number, d: number, x: number, y: number, z: number) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), "#d0552f");
      add(many(join([beam(1, 34, 1, -8, 17, -8), beam(1, 34, 1, -8, 17, 8), beam(1, 34, 1, 8, 17, -8), beam(1, 34, 1, 8, 17, 8), beam(17, 1, 1, 0, 14, -8), beam(17, 1, 1, 0, 14, 8), beam(66, 1.6, 2, 12, 34, 0), beam(1, 14, 1, -4, 41, 0), beam(5, 3.4, 4, 4, 32, 0)]), std({ vertexColors: true, roughness: 0.6 }), cranes));
    }
  }
  if (theme === MOUNTAINS) {
    const walls: THREE.BufferGeometry[] = [], roofs: THREE.BufferGeometry[] = [];
    const huts: [number, number][] = [];
    for (let k = 0, made = 0; k < 900 && made < 26; k++) {
      const i = Math.floor(r() * n), [x, y] = beside(i, r() < 0.5 ? 1 : -1, 14 + r() * 60), h = height(x, y);
      if (!clear(x, y, 28) || huts.some(([a, b]) => Math.hypot(a - x, b - y) < 20)) continue;
      made++; huts.push([x, y]);
      const m = place(x, h - 0.8, -y, facing(i) + (r() - 0.5));
      walls.push(new THREE.BoxGeometry(10, 5, 8).translate(0, 2, 0).applyMatrix4(m));
      const s = new THREE.Shape(); s.moveTo(-5.6, 0); s.lineTo(5.6, 0); s.lineTo(0, 3.4);
      roofs.push(new THREE.ExtrudeGeometry(s, { depth: 11.6, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-5.8, 4.4, 0).applyMatrix4(m));
    }
    if (walls.length) { add(new THREE.Mesh(join(walls), std({ color: "#6b4a33", emissive: "#ff9a3c", emissiveIntensity: night ? 0.07 : 0 }))).castShadow = true; add(new THREE.Mesh(join(roofs), std({ color: "#4d4a4b" }))).castShadow = true; }
  }

  return { group, all, height, line: null, lamps, water, lights, places, middle: new THREE.Vector3((x0 + x1) / 2, 0, -(y0 + y1) / 2) };
}

/** The fastest line, as the V16 found it: green where it stays at its speed, red where it has to brake. */
export function addLine(w: World, t: Table) {
  if (w.line) { w.group.remove(w.line); w.line.geometry.dispose(); w.line = null; }
  if (!t.line) return;
  const all = slices(t), n = all.length;
  const g = band(all, (s) => [[s.path + 0.22, 0.045, 0], [s.path - 0.22, 0.045, 1]], 3), m = g.attributes.position.count, colour = new Float32Array(m * 3), c = new THREE.Color();
  for (let i = 0; i <= n; i++) {
    const a = all[i % n], b = all[(i + 6) % n], slower = (a.pace - b.pace) / Math.max(6, a.pace) * 9;
    c.setHSL(0.34 - 0.34 * Math.min(1, Math.max(0, slower)), 0.85, 0.5);
    for (const k of [0, 1]) colour.set([c.r, c.g, c.b], (i * 2 + k) * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  const dash = art.texture(art.canvas(16, 64, (q) => { q.fillStyle = "#fff"; q.beginPath(); q.moveTo(0, 46); q.lineTo(8, 18); q.lineTo(16, 46); q.lineTo(16, 34); q.lineTo(8, 6); q.lineTo(0, 34); q.fill(); }));
  w.line = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, map: dash, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5 }));
  w.line.renderOrder = 1; w.line.visible = false;
  w.group.add(w.line);
}
