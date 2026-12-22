import { clamp, len, mix, smoothstep } from "../math/vec";
import type { Sample } from "../physics/flight";
import type { Close, Pass } from "../play/near";

/** Metres of air a sound crosses in a second. */
const C = 340;

/**
 * What a surface gives back of the wind, as gains, frequencies and places in the stereo field.
 * The echo is the wind again, a moment late: 2 d / c. Mixed with itself it combs, and the comb climbs as rock comes near.
 */
export const wallSound = (c: Close, s: Sample) => {
  const v = len(s.v);
  const air = Math.min(1.2, (v / 60) ** 1.5);
  return {
    /** the hard, bright part: only what is really close gives the high notes back */
    bright: { gain: 4.2 * c.grip ** 1.6 * air, freq: mix(900, 4200, c.grip) },
    /** the body of it, felt before it is heard */
    body: { gain: 1.9 * c.grip * air, freq: mix(240, 520, c.grip) },
    delay: clamp((2 * c.dist) / C, 0.004, 0.09),
    pan: clamp(c.side * c.wall * 1.6, -0.85, 0.85),
    /** open space: the low roar falls away and a wide, soft, high air is left */
    open: { gain: 1.1 * c.relief * (1 - c.grip) * air, freq: mix(700, 1900, c.relief) },
    /** how much of the ordinary wind stays: the echo takes its place, so the sum keeps its level */
    duck: 1 - 0.25 * c.grip - 0.6 * c.relief * (1 - c.grip),
  };
};

export const WHOOSH = 0.42;
/** A passing outcrop, `u` 0..1 through its short life: up fast, falling in pitch as it drops behind, gone. */
export const whoosh = (p: Pass, u: number) => ({
  gain: 7 * p.strength * smoothstep(0, 0.16, u) * (1 - smoothstep(0.2, 1, u)),
  freq: 2500 * (480 / 2500) ** u,
  pan: clamp(p.side * 0.9, -0.9, 0.9),
});

/** The voices for the above. */
export class WallSound {
  private bright: BiquadFilterNode;
  private brightG: GainNode;
  private body: BiquadFilterNode;
  private bodyG: GainNode;
  private open: BiquadFilterNode;
  private openG: GainNode;
  private delay: DelayNode;
  private pan: StereoPannerNode;
  private last = 0;
  private curve = Array.from({ length: 24 }, (_, i) => i / 23);

  constructor(private c: BaseAudioContext, private noise: AudioNode, private out: AudioNode) {
    const voice = (type: BiquadFilterType, Q: number, to: AudioNode): [BiquadFilterNode, GainNode] => {
      const f = c.createBiquadFilter();
      const g = c.createGain();
      f.type = type;
      f.Q.value = Q;
      g.gain.value = 0;
      noise.connect(f).connect(g).connect(to);
      return [f, g];
    };
    this.pan = c.createStereoPanner();
    this.pan.connect(out);
    const both = c.createGain();
    both.gain.value = 0.62;
    both.connect(this.pan);
    this.delay = c.createDelay(0.12);
    both.connect(this.delay).connect(this.pan);
    [this.bright, this.brightG] = voice("bandpass", 0.8, both);
    [this.body, this.bodyG] = voice("bandpass", 0.9, both);
    [this.open, this.openG] = voice("bandpass", 0.35, out);
  }

  /** Returns how much of the ordinary wind to keep. */
  update(close: Close | null, passes: readonly Pass[], s: Sample, playing: boolean): number {
    const t = this.c.currentTime;
    const on = close && playing ? 1 : 0;
    const m = close && wallSound(close, s);
    this.brightG.gain.setTargetAtTime(on * (m?.bright.gain ?? 0), t, 0.04);
    this.bodyG.gain.setTargetAtTime(on * (m?.body.gain ?? 0), t, 0.05);
    this.openG.gain.setTargetAtTime(on * (m?.open.gain ?? 0), t, 0.12);
    if (!m || !on) return (this.last = s.t), 1;
    this.bright.frequency.setTargetAtTime(m.bright.freq, t, 0.05);
    this.body.frequency.setTargetAtTime(m.body.freq, t, 0.06);
    this.open.frequency.setTargetAtTime(m.open.freq, t, 0.15);
    this.delay.delayTime.setTargetAtTime(m.delay, t, 0.06);
    this.pan.pan.setTargetAtTime(m.pan, t, 0.05);
    // only what has gone by since the last frame; a restart or a jump in time stays silent
    if (s.t > this.last && s.t - this.last < 0.3) for (const p of passes) if (p.t > this.last && p.t <= s.t) this.pass(p, t);
    this.last = s.t;
    return m.duck;
  }

  private pass(p: Pass, t: number) {
    const f = this.c.createBiquadFilter();
    const g = this.c.createGain();
    const pan = this.c.createStereoPanner();
    f.type = "bandpass";
    f.Q.value = 1.4;
    const k = this.curve.map((u) => whoosh(p, u));
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(k.map((x) => x.gain), t, WHOOSH);
    f.frequency.setValueCurveAtTime(k.map((x) => x.freq), t, WHOOSH);
    pan.pan.value = k[0]!.pan;
    this.noise.connect(f).connect(g).connect(pan).connect(this.out);
    setTimeout(() => (this.noise.disconnect(f), pan.disconnect()), WHOOSH * 1000 + 100);
  }
}
