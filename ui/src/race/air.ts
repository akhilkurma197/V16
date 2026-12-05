// Sky, light, rain, smoke, sparks and tyre marks. They appear where the published state of a car says so and change nothing.
import * as THREE from "three";
import * as art from "./art";
import type { Car } from "./scene";

export interface Mood { sun: THREE.Vector3; sunColour: string; sunPower: number; top: string; low: string; cloud: string; clouds: number; sky: number; fog: number; exposure: number; stars: number }
const way = (turn: number, up: number) => new THREE.Vector3(Math.cos(up) * Math.cos(turn), Math.sin(up), Math.cos(up) * Math.sin(turn));
export function mood(hour: number, wet: boolean): Mood {
  const dry: Mood[] = [
    { sun: way(0.9, 0.82), sunColour: "#fff1dc", sunPower: 3.3, top: "#2f6cb8", low: "#bcd4e6", cloud: "#ffffff", clouds: 0.46, sky: 0.75, fog: 0.00062, exposure: 0.92, stars: 0 },
    { sun: way(2.5, 0.2), sunColour: "#ffb07a", sunPower: 3, top: "#3a5a8c", low: "#ecc09c", cloud: "#f7cfb2", clouds: 0.46, sky: 0.8, fog: 0.00085, exposure: 1.04, stars: 0.04 },
    { sun: way(0.7, 0.7), sunColour: "#9db6e6", sunPower: 0.38, top: "#070b18", low: "#1c2740", cloud: "#27314a", clouds: 0.42, sky: 0.6, fog: 0.0013, exposure: 1.22, stars: 1 }];
  const m = dry[hour];
  return wet ? { ...m, sunPower: m.sunPower * 0.16, top: ["#6f7b86", "#4a4c5c", "#090c15"][hour], low: ["#a9b2b9", "#a78b80", "#1b2233"][hour], cloud: ["#8b949c", "#7a6c70", "#1b2130"][hour], clouds: 0.86, sky: m.sky * 1.35, fog: m.fog * 3.4 + 0.0012, stars: 0 } : m;
}

export class Sky {
  mesh: THREE.Mesh; private m: THREE.ShaderMaterial;
  constructor() {
    this.m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
      uniforms: { top: { value: new THREE.Color() }, low: { value: new THREE.Color() }, cloud: { value: new THREE.Color() }, sunColour: { value: new THREE.Color() }, sun: { value: new THREE.Vector3() }, clouds: { value: 0 }, power: { value: 0 }, stars: { value: 0 }, time: { value: 0 } },
      vertexShader: "varying vec3 at; void main() { at = position; gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.); gl_Position.z = gl_Position.w * .99999; }",
      fragmentShader: `varying vec3 at; uniform vec3 top, low, cloud, sunColour, sun; uniform float clouds, power, stars, time;
        float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
        void main() {
          vec3 d = normalize(at); float h = max(d.y, 0.), s = max(dot(d, sun), 0.);
          vec3 c = mix(low, top, 1. - pow(1. - h, 3.2));
          c += sunColour * power * (pow(s, 6.) * .05 + pow(s, 60.) * .12);
          if (stars > 0.) { vec2 g = d.xz / (d.y + .4) * 190.; float k = hash(floor(g)); c += stars * step(.9968, k) * smoothstep(.5, .1, length(fract(g) - .5)) * smoothstep(.05, .4, d.y) * (.4 + hash(floor(g) + 3.)) * 1.4; }
          if (d.y > .015) { vec2 p = d.xz / (d.y + .13) * 1.15 + time * .004; float n = fbm(p), q = fbm(p + sun.xz * .13), a = smoothstep(1. - clouds - .05, 1. - clouds + .27, n) * smoothstep(.015, .16, d.y);
            vec3 b = cloud * (.62 + .75 * clamp(n - q + .25, 0., 1.)) + sunColour * power * pow(s, 9.) * .16; c = mix(c, b, a * .93); }
          c += sunColour * smoothstep(.9996, .99985, s) * power * 4. * (1. - clouds * .8);
          gl_FragColor = vec4(c, 1.); }` });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), this.m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -10;
  }
  set(m: Mood) { const u = this.m.uniforms; u.top.value.set(m.top); u.low.value.set(m.low); u.cloud.value.set(m.cloud); u.sunColour.value.set(m.sunColour); u.sun.value.copy(m.sun); u.clouds.value = m.clouds; u.power.value = Math.min(2.2, m.sunPower); u.stars.value = m.stars; }
  tick(t: number) { this.m.uniforms.time.value = t; }
}

// ---------------------------------------------------------------- smoke, spray, dust, sparks

const MOST = 900;
export class Particles {
  points: THREE.Points; private next = 0;
  private pos = new Float32Array(MOST * 3); private look = new Float32Array(MOST * 4); private size = new Float32Array(MOST);
  private move = new Float32Array(MOST * 3); private life = new Float32Array(MOST * 4);           // age, length, grows, opacity
  private hard = new Uint8Array(MOST); private m: THREE.ShaderMaterial;
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3)); g.setAttribute("look", new THREE.BufferAttribute(this.look, 4)); g.setAttribute("size", new THREE.BufferAttribute(this.size, 1));
    this.m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { map: { value: art.puff() }, high: { value: 600 } },
      vertexShader: "attribute vec4 look; attribute float size; varying vec4 c; uniform float high; void main() { c = look; vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; gl_PointSize = min(900., size * high * projectionMatrix[1][1] * .5 / max(.3, -p.z)); }",
      fragmentShader: "varying vec4 c; uniform sampler2D map; void main() { float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(c.rgb, a * c.a); if (gl_FragColor.a < .004) discard; }" });
    this.points = new THREE.Points(g, this.m); this.points.frustumCulled = false; this.points.renderOrder = 5;
  }
  high(h: number) { this.m.uniforms.high.value = h; }
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, life: number, opacity: number, r: number, g: number, b: number, spark = false) {
    const i = this.next; this.next = (i + 1) % MOST;
    this.pos.set([x, y, z], i * 3); this.move.set([vx, vy, vz], i * 3); this.size[i] = size; this.life.set([0, life, grow, opacity], i * 4); this.look.set([r, g, b, opacity], i * 4); this.hard[i] = spark ? 1 : 0;
  }
  tick(dt: number) {
    for (let i = 0; i < MOST; i++) {
      const l = i * 4, p = i * 3;
      if (this.life[l + 1] <= 0) continue;
      const age = (this.life[l] += dt) / this.life[l + 1];
      if (age >= 1) { this.life[l + 1] = 0; this.look[l + 3] = 0; this.size[i] = 0; continue; }
      if (this.hard[i]) this.move[p + 1] -= 9.8 * dt; else { const slow = Math.exp(-dt * 1.6); this.move[p] *= slow; this.move[p + 2] *= slow; }
      for (let k = 0; k < 3; k++) this.pos[p + k] += this.move[p + k] * dt;
      this.size[i] += this.life[l + 2] * dt;
      this.look[l + 3] = this.life[l + 3] * (this.hard[i] ? 1 - age : Math.min(1, age * 7) * (1 - age) ** 1.3);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.look.needsUpdate = a.size.needsUpdate = true;
  }
  clear() { this.life.fill(0); this.look.fill(0); this.size.fill(0); }
}

// ---------------------------------------------------------------- rubber on the road

const QUADS = 2600;
export class Marks {
  mesh: THREE.Mesh; private pos = new Float32Array(QUADS * 12); private colour = new Float32Array(QUADS * 16); private next = 0; private last = new Map<number, THREE.Vector3[]>();
  constructor() {
    const g = new THREE.BufferGeometry(), index = new Uint32Array(QUADS * 6);
    for (let i = 0; i < QUADS; i++) index.set([0, 1, 2, 1, 3, 2].map((k) => k + i * 4), i * 6);
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(this.colour, 4)); g.setIndex(new THREE.BufferAttribute(index, 1));
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
  }
  /** The wheel `id` drags at this place, or not (strength 0). */
  add(id: number, x: number, y: number, z: number, nx: number, nz: number, strength: number, dirt: boolean) {
    if (strength <= 0) { this.last.delete(id); return; }
    const w = 0.12, now = [new THREE.Vector3(x + nx * w, y, z + nz * w), new THREE.Vector3(x - nx * w, y, z - nz * w)], old = this.last.get(id);
    if (old && old[0].distanceToSquared(now[0]) < 0.09) return;
    this.last.set(id, now);
    if (!old || old[0].distanceToSquared(now[0]) > 9) return;
    const i = this.next; this.next = (i + 1) % QUADS;
    [old[0], old[1], now[0], now[1]].forEach((p, k) => { p.toArray(this.pos, i * 12 + k * 3); this.colour.set(dirt ? [0.16, 0.12, 0.07, strength * 0.7] : [0.015, 0.015, 0.017, strength * 0.62], i * 16 + k * 4); });
    const a = this.mesh.geometry.attributes;
    (a.position as THREE.BufferAttribute).needsUpdate = (a.color as THREE.BufferAttribute).needsUpdate = true;
  }
  clear() { this.colour.fill(0); this.last.clear(); this.mesh.geometry.attributes.color.needsUpdate = true; }
}

// ---------------------------------------------------------------- rain

export class Rain {
  lines: THREE.LineSegments; private m: THREE.ShaderMaterial;
  constructor(count = 2600) {
    const r = art.dice(5), pos: number[] = [], end: number[] = [];
    for (let i = 0; i < count; i++) { const p = [r() * 30, r() * 16, r() * 30]; pos.push(...p, ...p); end.push(0, 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("end", new THREE.Float32BufferAttribute(end, 1));
    this.m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { eye: { value: new THREE.Vector3() }, fall: { value: new THREE.Vector3() }, moved: { value: new THREE.Vector3() }, tint: { value: new THREE.Color() } },
      vertexShader: "attribute float end; uniform vec3 eye, fall, moved; varying float a; void main() { vec3 box = vec3(30., 16., 30.); vec3 p = mod(position + moved - eye, box) - box * .5; a = (1. - end) * smoothstep(15., 6., length(p.xz)) * smoothstep(.4, 2., length(p)); p += eye - fall * end * .022; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }",
      fragmentShader: "uniform vec3 tint; varying float a; void main() { gl_FragColor = vec4(tint, a * .34); }" });
    this.lines = new THREE.LineSegments(g, this.m); this.lines.frustumCulled = false; this.lines.renderOrder = 6;
  }
  private speed = new THREE.Vector3(); private old = new THREE.Vector3();
  tick(eye: THREE.Vector3, dt: number, tint: THREE.Color) {
    const u = this.m.uniforms, drop = new THREE.Vector3(1.2, -11, 0.6);
    if (dt > 0) { const v = eye.clone().sub(this.old).divideScalar(dt); if (v.length() < 120) this.speed.lerp(v, 0.2); }
    this.old.copy(eye);
    u.moved.value.addScaledVector(drop, dt); u.eye.value.copy(eye); u.fall.value.copy(drop).sub(this.speed); u.tint.value.copy(tint);
  }
}

// ---------------------------------------------------------------- what the wheels of one car throw up

export interface Surroundings { wet: boolean; bright: number; dirt: [number, number, number]; helped: boolean }
/** Rear wheels that slide leave marks and smoke, grass throws dust, a wet road throws spray, and a hit throws sparks. */
export function traces(c: Car, who: number, shape: { front: number; rear: number; wide: number }, marks: Marks, dust: Particles, dt: number, s: Surroundings, hitHard: number) {
  const cs = Math.cos(c.turn), sn = Math.sin(c.turn), fast = Math.abs(c.u), b = s.bright, rnd = () => Math.random() - 0.5, chance = (perSecond: number) => Math.random() < perSecond * dt;
  const grass = (c.flags & 8) > 0, slide = Math.min(1, Math.max(0, (Math.abs(c.slip) - 0.12) * 5.5)) * Math.min(1, fast / 6), held = s.helped && !c.hand, locked = c.flags & 4 && fast > 4 ? (held ? 0.14 : 0.75) : 0, spin = c.flags & 2 ? (held ? (fast < 9 ? 0.3 : 0.1) : 0.7) : 0,       // with help the tyres are kept just below sliding
     rear = Math.max(slide, spin, locked), vx = cs * c.u - sn * c.v, vy = sn * c.u + cs * c.v;
  for (let k = 0; k < 4; k++) {
    const back = k > 1, x = back ? shape.rear : shape.front, z = (k % 2 ? 1 : -1) * (shape.wide - 0.16), wx = c.x + cs * x + sn * z, wy = c.y + sn * x - cs * z;
    const strength = grass ? (fast > 3 ? 0.5 : 0) : back ? rear : c.hand ? 0 : locked * 0.8;
    marks.add(who * 4 + k, wx, c.z + 0.045, -wy, -sn, -cs, strength < 0.12 ? 0 : s.wet && !grass ? strength * 0.3 : strength, grass);
    if (back) {
      if (grass && fast > 4 && chance(26)) dust.add(wx, c.z + 0.15, -wy, vx * 0.25 + rnd() * 2, 1 + Math.random() * 1.4, -vy * 0.25 + rnd() * 2, 0.5, 2.6, 1.3, 0.3, s.dirt[0] * b, s.dirt[1] * b, s.dirt[2] * b);
      else if (!s.wet && rear > 0.22 && chance(34 * rear)) dust.add(wx, c.z + 0.45, -wy, vx * 0.22 + rnd() * 1.6, 0.6 + Math.random(), -vy * 0.22 + rnd() * 1.6, 0.6, 2.4, 1.2, 0.3 * rear, 0.86 * b, 0.87 * b, 0.9 * b);
    }
    if (s.wet && !grass && fast > 7 && chance(Math.min(40, fast * 0.8))) dust.add(wx - cs * 0.4, c.z + 0.12, -(wy - sn * 0.4), vx * 0.5 + rnd(), 0.8 + fast * 0.025, -vy * 0.5 + rnd(), 0.35, 2.4 + fast * 0.03, 0.75, Math.min(0.24, fast * 0.005), 0.78 * b, 0.82 * b, 0.87 * b);
  }
  if (c.hurt > 0.5 && chance(14 * c.hurt)) dust.add(c.x + cs * 1.7, c.z + 0.9, -(c.y + sn * 1.7), vx * 0.5, 1.6, -vy * 0.5, 0.4, 1.8, 1.2, 0.36 * c.hurt, 0.2 * b, 0.2 * b, 0.22 * b);
  for (let k = 0; k < Math.min(46, hitHard * 70); k++) dust.add(c.x + cs * rnd() * 4 + rnd(), c.z + 0.35 + Math.random() * 0.4, -(c.y + sn * rnd() * 4) + rnd(), vx * 0.7 + rnd() * 9, 1 + Math.random() * 4, -vy * 0.7 + rnd() * 9, 0.055, 0, 0.35 + Math.random() * 0.45, 1, 3, 1.5, 0.45, true);
}
