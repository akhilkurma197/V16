// Turns the twelve voices of the scene into sound. The V16 worked out every pitch and every loudness (hear() in
// apps/os/racing.vc); here are only the instruments.
import type { State } from "./scene";

const V = { engine: 0, loud: 1, squeal: 2, brake: 3, wind: 4, rumble: 5, crash: 6, rain: 7, other: 8, otherLoud: 9, side: 10, signal: 11 };

function engineOf(a: AudioContext, to: AudioNode) {
  // The ignitions give the pitch. Half of it is the turning of the shaft, and makes it rough.
  const pulse = a.createPeriodicWave(new Float32Array([0, 0.5, 1, 0.22, 0.72, 0.14, 0.46, 0.1, 0.3, 0.07, 0.22, 0.05, 0.15, 0.04, 0.1]), new Float32Array(15).map((_, i) => (i % 3 ? 0.12 / (i + 1) : 0)));
  const out = new GainNode(a, { gain: 0 }), tone = new BiquadFilterNode(a, { type: "lowpass", frequency: 900, Q: 0.7 }), body = new BiquadFilterNode(a, { type: "peaking", frequency: 190, Q: 1.1, gain: 8 }), bark = new BiquadFilterNode(a, { type: "peaking", frequency: 1150, Q: 1.4, gain: 5 });
  const bite = new WaveShaperNode(a, { oversample: "2x", curve: Float32Array.from({ length: 513 }, (_, i) => { const x = (i - 256) / 256; return Math.tanh(x * 2.6) * 0.9 + 0.1 * x * x; }) }), mix = new GainNode(a, { gain: 0.55 });
  const voices = [[0.5, 0.75, 0], [0.5, 0.4, 7], [1, 0.3, -5], [0.25, 0.32, 3]].map(([k, g, detune]) => { const o = new OscillatorNode(a, { detune }); o.setPeriodicWave(pulse); const v = new GainNode(a, { gain: g }); o.connect(v).connect(mix); o.start(); return { o, k }; });
  mix.connect(bite).connect(body).connect(bark).connect(tone).connect(out).connect(to);
  return (hz: number, loud: number) => {
    const t = a.currentTime;
    for (const { o, k } of voices) o.frequency.setTargetAtTime(Math.max(8, hz * k), t, 0.022);
    tone.frequency.setTargetAtTime(500 + hz * 2.2 + loud * loud * 5200, t, 0.05); out.gain.setTargetAtTime(loud * 0.3, t, 0.04);
  };
}

export class RaceSound {
  private a = new AudioContext(); private master = new GainNode(this.a, { gain: 0 }); private said = 0; private crash = 0; private gear = 0;
  private hiss: AudioBuffer; private engine; private other; private pan = new StereoPannerNode(this.a);
  private squeal; private whine; private wind; private rumble; private rain; private beep; private brake; private people;

  constructor() {
    const a = this.a, n = a.sampleRate * 3, squash = new DynamicsCompressorNode(a, { threshold: -14, ratio: 5, attack: 0.004, release: 0.18 });
    this.hiss = a.createBuffer(1, n, a.sampleRate);
    const d = this.hiss.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.master.connect(squash).connect(a.destination);
    this.engine = engineOf(a, this.master); this.pan.connect(this.master); this.other = engineOf(a, this.pan);
    const noise = (type: BiquadFilterType, frequency: number, Q: number) => { const s = new AudioBufferSourceNode(a, { buffer: this.hiss, loop: true }), f = new BiquadFilterNode(a, { type, frequency, Q }), g = new GainNode(a, { gain: 0 }); s.connect(f).connect(g).connect(this.master); s.start(0, Math.random() * 2); return { f, g }; };
    this.squeal = noise("bandpass", 1050, 14); this.wind = noise("bandpass", 420, 0.5); this.rumble = noise("lowpass", 130, 2); this.rain = noise("highpass", 2600, 0.3); this.brake = noise("bandpass", 2500, 5); this.people = noise("bandpass", 700, 0.9);
    const tone = (type: OscillatorType, frequency: number) => { const o = new OscillatorNode(a, { type, frequency }), g = new GainNode(a, { gain: 0 }); o.connect(g).connect(this.master); o.start(); return { o, g }; };
    this.whine = tone("sawtooth", 900); this.beep = tone("sine", 440);
  }

  /** `crowd`: the published place of the car is beside the stands. */
  play(s: State, volume: number, crowd: boolean) {
    const t = this.a.currentTime, v = s.voices, part = (k: number) => Math.min(1, v[k] / 255), to = (g: GainNode, x: number, slow = 0.05) => g.gain.setTargetAtTime(x, t, slow);
    if (this.a.state === "suspended") void this.a.resume();
    this.said = performance.now();
    to(this.master, volume);
    this.engine(v[V.engine], part(V.loud)); this.other(v[V.other], part(V.otherLoud) ** 1.6 * 0.75); this.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, -v[V.side] / 100)), t, 0.08);
    const q = part(V.squeal), shake = Math.sin(performance.now() / 47) * 34 + Math.sin(performance.now() / 19) * 21;
    to(this.squeal.g, q * 0.85); this.squeal.f.frequency.setTargetAtTime(930 + q * 260 + shake, t, 0.03);
    to(this.whine.g, q * q * 0.035); this.whine.o.frequency.setTargetAtTime(820 + q * 210 + shake * 1.4, t, 0.03);
    to(this.brake.g, part(V.brake) * 0.12); to(this.wind.g, part(V.wind) ** 1.7 * 0.34); this.wind.f.frequency.setTargetAtTime(260 + part(V.wind) * 820, t, 0.1);
    to(this.rumble.g, part(V.rumble) * (0.75 + 0.25 * Math.sin(performance.now() / 23)) * 1.5); to(this.rain.g, part(V.rain) * 0.11, 0.4); to(this.people.g, crowd ? 0.07 : 0, 0.7);
    to(this.beep.g, v[V.signal] ? 0.22 : 0, 0.006); if (v[V.signal]) this.beep.o.frequency.setValueAtTime(v[V.signal], t);
    const hit = part(V.crash);
    if (hit > this.crash + 0.05) this.burst(hit);
    this.crash = hit;
    const gear = s.cars[0]?.gear ?? 0;
    if (gear !== this.gear && s.going) this.shot(0.09, 1700, 0.05, "bandpass");                      // the gearbox
    this.gear = gear;
  }
  /** When the V16 stands still nothing may go on sounding. */
  rest() { if (performance.now() - this.said > 160) this.master.gain.setTargetAtTime(0, this.a.currentTime, 0.03); }

  private shot(loud: number, frequency: number, long: number, type: BiquadFilterType) {
    const a = this.a, t = a.currentTime, s = new AudioBufferSourceNode(a, { buffer: this.hiss }), f = new BiquadFilterNode(a, { type, frequency, Q: 0.9 }), g = new GainNode(a, { gain: loud });
    g.gain.setTargetAtTime(0, t + 0.01, long); s.connect(f).connect(g).connect(this.master); s.start(t, Math.random() * 2, long * 6 + 0.1);
  }
  private burst(hard: number) {
    this.shot(hard * 1.3, 420, 0.1, "lowpass"); this.shot(hard * 0.6, 2400, 0.06, "bandpass"); if (hard > 0.3) this.shot(hard * 0.4, 4200, 0.22, "highpass");
    const a = this.a, t = a.currentTime, o = new OscillatorNode(a, { frequency: 130 }), g = new GainNode(a, { gain: hard * 0.8 });
    o.frequency.exponentialRampToValueAtTime(38, t + 0.16); g.gain.setTargetAtTime(0, t + 0.02, 0.07); o.connect(g).connect(this.master); o.start(); o.stop(t + 0.6);
  }
  close() { void this.a.close(); }
}
