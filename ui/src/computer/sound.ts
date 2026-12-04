// Plays the tone that the sound registers describe. A frame is shorter than any useful note,
// so following the registers once a frame is close enough to hear every note.
import { useEffect, useRef } from "react";
import { frames } from "./display";

/** What the WAVE register chooses. */
const WAVES: OscillatorType[] = ["square", "triangle", "sawtooth", "sine"];

export function useSound(on: boolean, level = 1) {
  const volume = useRef(level);
  volume.current = level;
  useEffect(() => {
    if (!on) return;
    const audio = new AudioContext();
    const gain = new GainNode(audio, { gain: 0 });
    const tone = new OscillatorNode(audio, { type: "square" });
    tone.connect(gain).connect(audio.destination);
    tone.start();
    let last = 0;
    const listen = () => {
      const f = frames.get();
      if (!f) return;
      const loud = f.playing > 0 && f.devices.tone >= 20 && f.state.cycles !== last;       // silent while time stands still
      last = f.state.cycles;
      if (loud) {
        tone.frequency.setValueAtTime(f.devices.tone, audio.currentTime);
        const wave = WAVES[f.devices.wave & 3];
        if (tone.type !== wave) tone.type = wave;
      }
      const soft = tone.type === "square" || tone.type === "sawtooth" ? 1 : 2.2;        // these waves carry more at the same height
      gain.gain.setTargetAtTime(loud ? 0.07 * volume.current * soft * f.devices.volume / 15 : 0, audio.currentTime, 0.004);
      if (loud && audio.state === "suspended") void audio.resume();
    };
    const stop = frames.subscribe(listen);
    // The last frame before a pause must not go on sounding.
    const quiet = setInterval(() => { if (performance.now() - arrived > 150) gain.gain.setTargetAtTime(0, audio.currentTime, 0.004); }, 100);
    let arrived = 0;
    const note = frames.subscribe(() => { arrived = performance.now(); });
    return () => { stop(); note(); clearInterval(quiet); void audio.close(); };
  }, [on]);
}
