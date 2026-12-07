// Draws the states the V16 publishes: the world from the table, six cars where the state has them, and a camera.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { Marks, Particles, Rain, Sky, mood, traces, type Mood } from "./air";
import * as art from "./art";
import { CarModel, Cockpit } from "./cars";
import { SCREEN, type Car, type State, type Table } from "./scene";
import { CITY, MOUNTAINS, addLine, build, type World } from "./track";

export type Quality = "low" | "medium" | "high";
const turnTo = (from: number, to: number, k: number) => { let d = (to - from) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return from + d * k; };

/** Things at the edge of the picture are smeared outwards when the car is fast. */
const RUSH = {
  uniforms: { tDiffuse: { value: null }, amount: { value: 0 } },
  vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
  fragmentShader: "uniform sampler2D tDiffuse; uniform float amount; varying vec2 at; void main() { vec2 d = at - vec2(.5, .54); float r = dot(d, d); vec4 c = vec4(0.); float k = amount * smoothstep(.03, .42, r); for (int i = 0; i < 8; i++) c += texture2D(tDiffuse, at - d * k * float(i) / 7.); gl_FragColor = c / 8.; }",
};

export class RaceView {
  private renderer: THREE.WebGLRenderer; private scene = new THREE.Scene(); private camera = new THREE.PerspectiveCamera(60, 1, 0.1, 5200);
  private composer: EffectComposer | null = null; private bloom: UnrealBloomPass | null = null; private rush: ShaderPass | null = null;
  private sky = new Sky(); private sun = new THREE.DirectionalLight(); private fill = new THREE.HemisphereLight(); private beam = new THREE.SpotLight("#fff1d6", 0, 120, 0.56, 0.8, 0.7);
  private dust = new Particles(); private marks = new Marks(); private rain: Rain | null = null;
  private world: World | null = null; private key = ""; private lineKey: Table | null = null; private mood: Mood = mood(0, false); private env: THREE.WebGLRenderTarget | null = null;
  private cars: CarModel[] = []; private ghost: CarModel | null = null; private pit: Cockpit | null = null; private pitType = -1; private pools: THREE.Mesh[] = []; private halos: THREE.Sprite[] = []; private streaks: THREE.Mesh[] = [];
  private yaw = 0; private lurch = 0; private eye = new THREE.Vector3(); private look = new THREE.Vector3(); private fov = 60; private cam = ""; private time = 0; private crashed = 0; private shake = 0; private size = { w: 2, h: 2 };
  quality: Quality = "high"; width = 0;
  fine = true;                                            // more pixels than dots where the screen has them (not on low)

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.sun.castShadow = true; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.sky.mesh, this.sun, this.sun.target, this.fill, this.beam, this.beam.target, this.dust.points, this.marks.mesh);
  }

  /** `edges`: samples a pixel for smooth edges on high (two by default, four as an option; medium always two). */
  set(quality: Quality, fine = true, edges = 2) {
    this.quality = quality; this.fine = fine;
    const s = this.sun.shadow, n = { low: 1024, medium: 2048, high: 3072 }[quality];
    s.mapSize.set(n, n); s.map?.dispose(); s.map = null;
    const reach = quality === "high" ? 70 : 48; Object.assign(s.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 420 }); s.camera.updateProjectionMatrix();
    this.composer?.dispose(); this.composer = null; this.bloom = null; this.rush = null;
    if (quality !== "low") {
      const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: quality === "high" ? edges : 2 });
      this.composer = new EffectComposer(this.renderer, target);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.5, 1));
      this.composer.addPass(this.rush = new ShaderPass(RUSH));
      this.composer.addPass(new OutputPass());
    }
    this.resize(this.size.w, this.size.h);
  }

  resize(w: number, h: number) {
    this.size = { w, h };
    const most = { low: 1280 * 720, medium: 1920 * 1080, high: 2560 * 1440 }[this.quality], ratio = Math.min(devicePixelRatio, this.quality === "low" || !this.fine ? 1 : 2, Math.sqrt(most / Math.max(1, w * h)));
    this.renderer.setPixelRatio(ratio); this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(ratio); this.composer?.setSize(w, h);
    // The glow is a wide blur, so it is worked out from a quarter of the pixels (the pass halves this once more).
    this.bloom?.setSize(Math.round(w * ratio / 2), Math.round(h * ratio / 2));
    this.camera.aspect = w / Math.max(1, h); this.camera.updateProjectionMatrix();
    this.dust.high(h * ratio); this.width = Math.round(w * ratio);
  }

  /** Everything that stays: the road of this track in this light. */
  private prepare(t: Table, s: State) {
    const wet = s.weather === 1, key = `${t.title} ${s.hour} ${wet}`;
    if (key !== this.key) {
      this.key = key;
      performance.mark("race world");
      if (this.world) { this.scene.remove(this.world.group); dispose(this.world.group); }
      this.mood = mood(s.hour, wet);
      this.world = build(t, { hour: s.hour, wet });
      this.scene.add(this.world.group);
      this.lineKey = null; this.marks.clear(); this.dust.clear(); this.cam = "";
      const m = this.mood;
      this.sky.set(m);
      this.sun.color.set(m.sunColour); this.sun.intensity = m.sunPower; this.sun.castShadow = m.sunPower > 0.3;
      this.fill.color.set(m.top).lerp(new THREE.Color("#ffffff"), 0.35); this.fill.groundColor.set("#5d5a4c"); this.fill.intensity = [0.5, 0.42, t.theme === CITY ? 1.5 : 0.75][s.hour]; if (s.hour === 2) { this.fill.color.set(t.theme === CITY ? "#8fa0d0" : "#7f93c4"); this.fill.groundColor.set(t.theme === CITY ? "#b58a5c" : "#39404f"); }
      this.scene.fog = new THREE.FogExp2(new THREE.Color(m.low).lerp(new THREE.Color(m.top), 0.12), t.theme === CITY ? m.fog * 1.7 : t.theme === MOUNTAINS ? m.fog * 0.9 : m.fog);
      this.renderer.toneMappingExposure = m.exposure;
      const only = new THREE.Scene(), sky = this.sky.mesh, pm = new THREE.PMREMGenerator(this.renderer); only.add(sky);
      this.env?.dispose(); this.env = pm.fromScene(only, 0, 0.1, 100); pm.dispose(); this.scene.add(sky);
      this.scene.environment = this.env.texture; this.scene.environmentIntensity = m.sky;
      if (wet && !this.rain) this.scene.add((this.rain = new Rain()).lines);
      if (this.rain) this.rain.lines.visible = wet;
    }
    if (this.lineKey === null) performance.measure("race world", "race world");
    if (this.lineKey !== t && this.world) {                // the V16 found another line for another car
      this.lineKey = t;
      addLine(this.world, t);
    }
  }

  private model(i: number, type: number) {
    const old = this.cars[i];
    if (old && old.type === type) return old;
    if (old) this.scene.remove(old.group);
    const m = this.cars[i] = new CarModel(type, i);
    this.scene.add(m.group);
    return m;
  }

  private slope(c: Car) {                                  // of the road under the car, seen in its own direction
    if (c.pitch !== undefined) return c.pitch;            // History put it on the drawn road
    const t = this.lineKey!.points, n = t.length, a = t[(c.at + n - 1) % n], b = t[(c.at + 2) % n], d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return Math.atan2(b.z - a.z, d) * ((b.x - a.x) * Math.cos(c.turn) + (b.y - a.y) * Math.sin(c.turn)) / d;
  }

  frame(s: State, t: Table, dt: number, still = false) {
    if (s.screen === SCREEN.working && this.world && !this.key.startsWith(t.title)) return;
    this.prepare(t, s);
    const w = this.world!, me = s.cars[0], wet = s.weather === 1, lit = s.hour > 0 || wet, driving = s.screen === SCREEN.race;
    if (!me) return;
    this.time += dt;
    if (w.line) w.line.visible = driving && s.line;

    // the cars
    s.cars.forEach((c, i) => { const m = this.model(i, c.type); m.group.visible = true; m.set(c, this.slope(c), dt, lit); });
    for (let i = s.cars.length; i < this.cars.length; i++) if (this.cars[i]) this.cars[i].group.visible = false;
    if (s.ghost && driving) {
      if (!this.ghost || this.ghost.type !== me.type) { if (this.ghost) this.scene.remove(this.ghost.group); this.scene.add((this.ghost = new CarModel(me.type, 2, true)).group); }
      const g = s.ghost, p = t.points.reduce((a, b) => (Math.hypot(b.x - g.x, b.y - g.y) < Math.hypot(a.x - g.x, a.y - g.y) ? b : a));
      this.ghost.group.visible = Math.hypot(g.x - me.x, g.y - me.y) > 3.5; this.ghost.group.position.set(g.x, p.z + 0.03, -g.y); this.ghost.group.rotation.set(0, g.turn, 0);
    } else if (this.ghost) this.ghost.group.visible = false;

    // what they throw up. A crash is a new, higher value of the crash voice.
    const crash = s.voices[6] / 255, hit = crash > this.crashed + 0.04 ? crash : 0; this.crashed = crash;
    const bright = [1, 0.75, 0.16][s.hour] * (wet ? 0.8 : 1);
    if (driving && !s.paused && !still) s.cars.forEach((c, i) => { if (Math.hypot(c.x - me.x, c.y - me.y) < 130) traces(c, i, this.cars[i].shape, this.marks, this.dust, dt, { wet, bright, helped: s.assists || i > 0, dirt: t.theme === CITY ? [0.6, 0.6, 0.6] : [0.5, 0.43, 0.28] }, i ? 0 : hit); });
    if (!s.paused && !still) this.dust.tick(dt);
    this.shake = Math.max(this.shake * Math.exp(-dt * 5), hit * 0.5);

    // lamps
    this.lamps(s, lit);
    w.lights.forEach((l, k) => { const stage = s.going || !driving ? 0 : s.count > 90 ? 0 : s.count > 60 ? 2 : s.count > 30 ? 4 : 5; l.color.set(s.going && s.steps < 75 && driving ? "#24ff5a" : k < stage ? "#ff2414" : "#1a0605").multiplyScalar(k < stage || s.going ? 2.2 : 1); });
    if (w.water) { w.water.offset.x = this.time * 0.012; w.water.offset.y = this.time * 0.007; }
    this.sky.tick(this.time);

    this.aim(s, t, dt);
    const at = new THREE.Vector3(me.x, me.z, -me.y), grid = 2;
    if (!driving) at.lerp(this.look, 0.0);
    at.x = Math.round(at.x / grid) * grid; at.z = Math.round(at.z / grid) * grid;
    this.sun.target.position.copy(at); this.sun.position.copy(at).addScaledVector(this.mood.sun, 200);
    this.rain?.tick(this.camera.position, s.paused ? 0 : dt, new THREE.Color("#cfd8e2").multiplyScalar(bright + 0.16));

    if (this.rush) {                                      // eight looks at each pixel: only while there is something to smear
      this.rush.uniforms.amount.value = driving && !s.paused ? Math.min(0.11, Math.max(0, Math.abs(me.u) - 22) * 0.0019) : 0;
      this.rush.enabled = this.rush.uniforms.amount.value > 0.001;
    }
    if (this.bloom) { this.bloom.strength = [0.1, 0.22, 0.42][s.hour]; this.bloom.threshold = [1.3, 1.1, 0.95][s.hour]; }
    this.renderer.info.reset();
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);
  }

  private lamps(s: State, lit: boolean) {
    const me = s.cars[0], cs = Math.cos(me.turn), sn = Math.sin(me.turn), shape = this.cars[0].shape;
    this.beam.intensity = lit ? [4, 14, 34][s.hour] : 0; this.beam.visible = lit;
    this.beam.position.set(me.x + cs * shape.long, me.z + 0.75, -(me.y + sn * shape.long));
    this.beam.target.position.set(me.x + cs * 26, me.z - 0.2, -(me.y + sn * 26));
    while (this.pools.length < 6) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(17, 9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: art.glow(), color: "#ffe6bd", transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5 }));
      p.renderOrder = 2; this.scene.add(p); this.pools.push(p);
    }
    while (this.halos.length < 24) { const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.pools[0].material instanceof THREE.MeshBasicMaterial ? this.pools[0].material.map : null, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); this.scene.add(h); this.halos.push(h); }
    for (const h of this.halos) h.visible = false;
    s.cars.forEach((c, i) => {
      const a = Math.cos(c.turn), b = Math.sin(c.turn), q = this.cars[i].shape, p = this.pools[i];
      p.visible = lit && s.hour > 0 && i > 0; p.position.set(c.x + a * 10, c.z + 0.12, -(c.y + b * 10)); p.rotation.set(0, c.turn, Math.max(-0.2, Math.min(0.2, this.slope(c))), "YXZ");
      if (!lit && !(c.flags & 1)) return;
      const to = this.camera.position;
      const front = (to.x - c.x) * a + (-to.z - c.y) * b > 0;
      for (const k of [0, 1]) {
        const h = this.halos[i * 4 + k], z = (k ? 1 : -1) * q.wide * (front ? 0.74 : 0.56), x = front ? q.long - 0.05 : -q.long - 0.1, size = front ? (lit ? 1.3 : 0) : (c.flags & 1 ? 0.95 : 0.5) * (i ? 1 : 0.7);
        h.visible = size > 0 && !(i === 0 && front && s.screen === SCREEN.race); h.position.set(c.x + a * x + b * z, c.z + (front ? [0.62, 0.72, 0.78, 0.46] : [0.8, 0.86, 0.84, 0.52])[c.type], -(c.y + b * x - a * z)); h.scale.setScalar(size);
        h.material.color.set(front ? "#fff0cf" : "#ff2a18"); h.material.opacity = front ? 0.75 : 0.6;
      }
    });
    for (let i = s.cars.length; i < 6; i++) this.pools[i].visible = false;
    // On a wet road the lamps have long reflections towards whoever looks.
    while (this.streaks.length < 12) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.55).rotateX(-Math.PI / 2).translate(0.5, 0, 0), new THREE.MeshBasicMaterial({ map: (this.pools[0].material as THREE.MeshBasicMaterial).map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 })); m.renderOrder = 2; this.scene.add(m); this.streaks.push(m); }
    this.streaks.forEach((m, k) => {
      const i = k >> 1, c = s.cars[i], h = this.halos[i * 4 + k % 2];
      m.visible = !!c && s.weather === 1 && h.visible;
      if (!m.visible) return;
      const to = this.camera.position, dx = to.x - h.position.x, dz = to.z - h.position.z, d = Math.hypot(dx, dz), long = Math.min(6.5, d * 0.5);
      m.position.set(h.position.x - dx / d * long * 0.2, c.z + 0.07, h.position.z - dz / d * long * 0.2); m.rotation.y = Math.atan2(-dz, dx); m.scale.set(long, 1, 1.1);
      (m.material as THREE.MeshBasicMaterial).color.copy(h.material.color); (m.material as THREE.MeshBasicMaterial).opacity = s.hour === 2 ? 0.5 : 0.22;
    });
  }

  /** Where the picture is taken from. */
  private aim(s: State, t: Table, dt: number) {
    const me = s.cars[0], model = this.cars[0], cam = this.camera, cs = Math.cos(me.turn), sn = Math.sin(me.turn), driving = s.screen === SCREEN.race, fast = Math.abs(me.u);
    const kind = !driving ? (s.screen === SCREEN.working ? "fly" : "show") : s.over && s.steps > s.over + 45 ? "end" : ["chase", "far", "bonnet", "cockpit"][s.camera];
    const now = `${kind}${s.back}${driving}`, cut = now !== this.cam; this.cam = now;
    const inside = kind === "cockpit" && !s.back;
    model.within(inside);
    if (this.pit) this.pit.group.visible = inside;
    if (inside && this.pitType !== me.type) { if (this.pit) this.pit.group.removeFromParent(); this.pit = new Cockpit(model.shape, t.specs[me.type][12]); this.pitType = me.type; }
    if (inside && this.pit) { if (this.pit.group.parent !== model.shell) model.shell.add(this.pit.group); this.pit.set(me); }
    const put = (x: number, y: number, z: number) => new THREE.Vector3(me.x + cs * x + sn * z, me.z + y, -(me.y + sn * x - cs * z));
    let want = 60, soft = 0;
    cam.up.set(0, 1, 0);
    if (kind === "chase" || kind === "far") {
      const near = kind === "chase", drift = fast > 4 ? Math.max(-0.5, Math.min(0.5, Math.atan2(me.v, Math.abs(me.u)))) : 0, target = me.turn + drift * 0.3;
      // Close behind the car, so it stays square in the picture and does not seem to slide; the push of gas and brakes
      // moves the camera only slowly, so kerbs and shifts do not make it bob.
      this.yaw = cut ? target : turnTo(this.yaw, target, 1 - Math.exp(-dt * 13));
      this.lurch = cut ? me.push : this.lurch + (me.push - this.lurch) * (1 - Math.exp(-dt * 3));
      const back = (near ? 5.5 : 8.6) + fast * 0.012 - Math.max(-0.5, Math.min(0.5, this.lurch * 0.03)), high = near ? 1.82 : 3, way = s.back ? -1 : 1, a = Math.cos(this.yaw), b = Math.sin(this.yaw);
      this.eye.set(me.x - a * back * way, me.z + high - Math.sin(this.slope(me)) * back * 0.75 * way, -(me.y - b * back * way));
      this.look.set(me.x + a * 5 * way, me.z + (near ? 0.92 : 1), -(me.y + b * 5 * way));
      want = 56 + Math.min(24, fast * 0.3); soft = 0.35;
    } else if (kind === "bonnet" || kind === "cockpit") {
      const [x, y, z] = kind === "cockpit" ? model.shape.eye : [0.55, 1.12, 0], way = s.back ? -1 : 1;
      const local = new THREE.Vector3(s.back ? -model.shape.long - 0.1 : x - Math.max(-0.05, Math.min(0.05, me.push * 0.003)), y, z + Math.max(-0.04, Math.min(0.04, me.side * 0.002)));
      model.group.updateMatrixWorld(true);
      (kind === "cockpit" ? model.shell : model.group).localToWorld(local);
      this.eye.copy(local);
      const far = new THREE.Vector3(way * 30, kind === "cockpit" ? y - 2.5 : 0.6, z + (kind === "cockpit" ? -me.steer * 5 * way : 0)); model.group.localToWorld(far); this.look.copy(far);
      want = (kind === "cockpit" ? 62 : 64) + Math.min(12, fast * 0.14); soft = kind === "cockpit" ? 0.2 : 0.5;
      cam.up.set(0, 1, 0);
    } else if (kind === "fly") {                           // over the track while the V16 looks for the fastest line
      const a = this.time * 0.12; this.eye.set(Math.cos(a) * 560, 230, Math.sin(a) * 430); this.look.set(0, 10, 0); want = 50;
    } else {
      const a = this.time * 0.13 + 0.7 + (kind === "end" ? this.time * 0.1 : 0), d = kind === "end" ? 8.5 : 7;
      this.eye.copy(put(Math.cos(a) * d, kind === "end" ? 2.2 : 1.35 + 0.35 * Math.sin(this.time * 0.21), Math.sin(a) * d)); this.look.copy(put(0, 0.62, 0)); want = 40;
    }
    if (driving && !s.paused) {                            // the road shakes the head
      const k = soft * (0.004 + (me.flags & 8 ? 0.05 : me.flags & 16 ? 0.022 : 0)) * Math.min(1, fast / 15) + this.shake * 0.25;
      this.eye.y += Math.sin(this.time * 61) * k + Math.sin(this.time * 37) * k * 0.7; this.eye.x += Math.sin(this.time * 47) * k * 0.6;
    }
    cam.position.copy(this.eye); cam.lookAt(this.look);
    if (inside) cam.rotateZ(-model.lean.roll * 0.5);
    this.fov = cut ? want : this.fov + (want - this.fov) * (1 - Math.exp(-dt * 3));
    const near = inside ? 0.04 : 0.15, tall = this.size.w < this.size.h ? 1.25 : 1;
    cam.near = near; cam.fov = Math.min(95, this.fov * tall);
    if (kind === "show" && s.screen !== SCREEN.working && this.size.w > 700) cam.setViewOffset(this.size.w, this.size.h, -this.size.w * 0.1, this.size.h * 0.09, this.size.w, this.size.h); else cam.clearViewOffset();
    cam.updateProjectionMatrix();
  }

  /** The automatic setting, one step cheaper: high, medium, medium with one pixel for each dot of the screen (the
   *  effects stay, the picture is less sharp on a sharp screen), low. False when it is already as cheap as it gets. */
  cheaper() {
    if (this.quality === "high") this.set("medium");
    else if (this.quality === "medium" && this.fine && devicePixelRatio > 1) this.set("medium", false);
    else if (this.quality === "medium") this.set("low");
    else return false;
    return true;
  }
  get level() { return `${this.quality}${this.fine ? "" : " coarse"}`; }

  get calls() { return this.renderer.info; }
  dispose() { this.composer?.dispose(); if (this.world) dispose(this.world.group); this.env?.dispose(); this.renderer.dispose(); }
}

function dispose(o: THREE.Object3D) {
  o.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    m.geometry.dispose();
    for (const q of [m.material].flat() as THREE.MeshStandardMaterial[]) { for (const t of [q.map, q.normalMap, q.roughnessMap, q.emissiveMap]) t?.dispose(); q.dispose(); }
  });
}
