import type { Camera } from "../gfx/renderer";
import { povAt, sampleFlight } from "../film/director";
import { Phase } from "../physics/flight";
import type { Flight, Sample } from "../physics/flight";
import { add, addScaled, clamp, cross, dot, len, mix, norm, scale, smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import { motion } from "./motion";

/**
 * What a dive does to whoever is watching it. Everything is read off the recorded flight, never kept between frames,
 * so any instant gives the same answer however it was reached (motion blur asks for the one just before as well).
 */
export interface Feel {
  /** how much of this applies: a flying suit, neither the first seconds nor the parachute */
  on: number;
  speed: number;
  dir: Vec3;
  tuck: number;
  bank: number;
  /** how much faster than a moment ago, m/s, along the path */
  surge: number;
  /** the same across the path: down when tipping over, up when pulling out */
  heave: Vec3;
  /** a heavy pull-out, 0..1, as the body has felt it over the last moment */
  press: number;
  /** weightless, 0..1 */
  float: number;
}

const TAPS = 26;
const STEP = 0.045;
/** Weights of the recent past: mostly the last half second, fading to nothing before it ends so no sample drops out with a jump. */
const RECENT = Array.from({ length: TAPS }, (_, k) => Math.exp((-k * STEP) / 0.5) * (1 - k / TAPS));
const SUM = RECENT.reduce((a, b) => a + b);

export const feelAt = (f: Flight, t: number): Feel => {
  const s = sampleFlight(f, t);
  const e = f.events;
  const v: Vec3 = [0, 0, 0];
  let g = 0;
  for (let k = 0; k < TAPS; k++) {
    const u = clamp((t - k * STEP) * f.hz, 0, f.samples.length - 1.001);
    const i = Math.floor(u);
    const a = f.samples[i]!;
    const b = f.samples[i + 1]!;
    const w = RECENT[k]! / SUM;
    for (let c = 0; c < 3; c++) v[c]! += w * mix(a.v[c]!, b.v[c]!, u - i);
    g += w * mix(a.g, b.g, u - i);
  }
  const speed = len(s.v);
  const gain = sub(s.v, v);
  const dir = norm(s.v);
  const surge = dot(gain, dir);
  return {
    on: smoothstep(e.exit + 2.5, e.exit + 5.5, t) * (1 - smoothstep(e.deploy - 0.2, e.deploy + 0.7, t)),
    speed, dir, surge, tuck: s.tuck, bank: s.bank, heave: addScaled(gain, dir, -surge),
    press: smoothstep(1.5, 2.9, g), float: smoothstep(0.75, 0.35, g),
  };
};

/** Straight at first, then ever harder to push: x near zero, never beyond m. */
const soft = (x: number, m: number) => m * Math.tanh(x / m);
const soft3 = (v: Vec3, k: number, m: number): Vec3 => {
  const l = len(v);
  return l < 1e-6 ? [0, 0, 0] : scale(v, soft(l * k, m) / l);
};
/** The shaking of hard air: none in a glide, a fine fast tremble near top speed, coarser under load. */
const buffet = (f: Feel, t: number, seed: number) =>
  f.on * (smoothstep(58, 88, f.speed) * noise2(t * 15, seed) + 0.5 * f.press * noise2(t * 8, seed + 20));

/** Seconds the shutter stays open: a glide is crisp, a dive smears the ground past. */
export const shutter = (s: Sample) => 1 / mix(150, 72, smoothstep(48, 78, len(s.v)));

/**
 * The chase camera has weight. When the pilot tips over it is left behind above them and catches up as speed settles;
 * when they pull out it is pressed down behind them and closes in.
 */
export const chaseDive = (cam: Camera, f: Flight, t: number, pilot: Vec3): Camera => {
  const h = feelAt(f, t);
  h.on *= motion.amount;
  const back = norm(sub(cam.eye, pilot));
  const away = soft(h.surge * 0.45, 1.6) - 3.7 * smoothstep(45, 68, h.speed) - 0.3 * h.press;
  // over the pilot's back while they dive, so the swept arms show; a pull-out takes that height away again,
  // but no more, or the wings thrown wide would be seen edge on
  const over = norm(addScaled([0, 1, 0], h.dir, -h.dir[1]));
  const up = smoothstep(-1.5, 1, h.heave[1]); // blended: in a level turn the heave lies flat and flickers about zero
  const eye = add(add(addScaled(cam.eye, back, away * h.on), scale(over, 1.5 * h.tuck * h.on)), soft3(h.heave, -0.5 * h.on, mix(2.2, 0.4, up)));
  const target = add(cam.target, soft3(h.heave, -0.16 * h.on, mix(1, 0.6, up)));
  // banked, the suit is edge on from behind, most of all in a diving turn: from the inside of the turn its back shows.
  // Eye and target move together, so the camera does not swing for it
  const aside = scale(norm(cross(h.dir, [0, 1, 0])), (0.7 + 2.2 * h.tuck) * Math.sin(h.bank) * h.on);
  for (let c = 0; c < 3; c++) (eye[c]! += aside[c]!), (target[c]! += aside[c]!);
  for (let c = 0; c < 3; c++) target[c]! += 0.075 * buffet(h, t, 31 + c);
  const fov = cam.fov + h.on * (13 * smoothstep(48, 80, h.speed) + soft(Math.max(0, h.surge) * 1.2, 5) - 8 * h.press);
  return { ...cam, eye, target, fov, load: h.press * h.on };
};

/** From the helmet: the head goes in first, the field opens with speed, and a pull-out drags the head down before it can follow. */
export const helmetDive = (f: Flight, t: number, head: Vec3): Camera => {
  const h = feelAt(f, t);
  h.on *= motion.amount;
  const cam = povAt(f, t, head, true);
  // a heavy head follows the body late
  let look: Vec3 = [0, 0, 0];
  for (let k = 0; k < 6; k++) {
    const c = povAt(f, t - k * 0.055 * h.on, head, true);
    look = addScaled(look, norm(sub(c.target, c.eye)), 1 - k / 6);
  }
  look = norm(look);
  // into the dive, but never so far that the slopes across the valley leave the picture
  const flat = Math.hypot(look[0], look[2]) || 1e-3;
  const now = Math.atan2(look[1], flat);
  const lead = -soft(Math.max(0, -h.heave[1]) * 0.042, 0.24) - 0.12 * h.press;
  const low = -1.12;
  const want = now + lead;
  const pitch = mix(now, want < low + 0.2 ? low + 0.2 - soft(low + 0.2 - want, 0.2) : want, h.on);
  const c = Math.cos(pitch) / flat;
  look = [look[0] * c, Math.sin(pitch), look[2] * c];
  const eye = add(cam.eye, [0, h.on * (0.03 * h.float - 0.07 * h.press), 0]);
  const target = add(eye, look);
  for (let k = 0; k < 3; k++) target[k]! += 0.008 * buffet(h, t, 41 + k);
  return { ...cam, eye, target, fov: 92 + h.on * (15 * smoothstep(46, 80, h.speed) + 4 * h.tuck - 10 * h.press), load: h.press * h.on };
};

/** What the ear gets in a dive, as gains and frequencies. `rate` is the film's slow motion, `near` 0..1 how close the ear is. */
export const airSound = (s: Sample, rate: number, near: number) => {
  const v = len(s.v);
  const flying = s.phase === Phase.Exit || s.phase === Phase.Flight ? 1 : 0;
  // loudness follows the pressure of the air, the square of speed; pitch follows speed
  const q = (v / 75) ** 2;
  const fast = smoothstep(46, 82, v);
  const heavy = smoothstep(1.6, 3.1, s.g);
  const slow = 0.55 + 0.45 * rate;
  return {
    /** how much of the ordinary wind is left: it all but stops in the float over the top */
    hush: flying ? mix(1, 0.12, smoothstep(0.8, 0.4, s.g) * smoothstep(44, 30, v) * smoothstep(0.3, 0.9, s.inflate)) : 1,
    roar: { gain: flying * near * (1.15 * fast * Math.min(1.3, q) + 0.2 * s.tuck), freq: (180 + 9.5 * v) * slow },
    /** the whistle over helmet and arms, climbing with speed */
    scream: { gain: flying * near * 1.1 * fast * mix(0.35, 1, s.tuck), freq: (420 + 21 * v) * slow },
    /** loose cloth slaps slowly, tight cloth buzzes */
    cloth: { gain: flying * near * (0.10 * smoothstep(15, 45, v) + 0.2 * fast + 0.22 * heavy), beat: (7 + 0.26 * v + 10 * s.tuck) * slow, freq: 500 + 10 * v },
    rumble: { gain: flying * near * 0.85 * heavy, freq: 34 + 9 * s.g },
  };
};

/** The voices for the above, on top of whatever wind is already playing. */
export class DiveSound {
  private roar: Voice;
  private scream: Voice;
  private cloth: Voice;
  private rumble: Voice;
  private beat: OscillatorNode;
  constructor(private c: AudioContext, noise: AudioNode, out: AudioNode) {
    const voice = (type: BiquadFilterType, Q: number): Voice => {
      const f = c.createBiquadFilter();
      const g = c.createGain();
      f.type = type;
      f.Q.value = Q;
      g.gain.value = 0;
      noise.connect(f).connect(g).connect(out);
      return { f, g };
    };
    this.roar = voice("bandpass", 0.7);
    this.scream = voice("bandpass", 7);
    this.rumble = voice("lowpass", 2);
    this.cloth = voice("bandpass", 1.2);
    // the slap: an oscillator opens and shuts the cloth's own gate
    const gate = c.createGain();
    gate.gain.value = 0.5;
    this.cloth.g.disconnect();
    this.cloth.g.connect(gate).connect(out);
    this.beat = c.createOscillator();
    this.beat.type = "triangle";
    const depth = c.createGain();
    depth.gain.value = 0.5;
    this.beat.connect(depth).connect(gate.gain);
    this.beat.start();
  }
  /** Returns how much of the ordinary wind to keep. */
  update(s: Sample, rate: number, near: number, playing: boolean): number {
    const m = airSound(s, rate, playing ? near : 0);
    const t = this.c.currentTime;
    for (const k of ["roar", "scream", "cloth", "rumble"] as const) {
      this[k].g.gain.setTargetAtTime(m[k].gain, t, k === "rumble" ? 0.12 : 0.07);
      this[k].f.frequency.setTargetAtTime(m[k].freq, t, 0.08);
    }
    this.beat.frequency.setTargetAtTime(m.cloth.beat, t, 0.08);
    return m.hush;
  }
}
interface Voice {
  f: BiquadFilterNode;
  g: GainNode;
}
