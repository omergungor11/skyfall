import type { Camera } from "../gfx/renderer";
import { povAt, sampleFlight } from "../film/director";
import type { Flight } from "../physics/flight";
import { add, addScaled, clamp, dot, len, mix, norm, scale, smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";

/**
 * What a dive does to whoever is watching it. Everything is read off the recorded flight, never kept between frames,
 * so any instant gives the same answer however it was reached (motion blur asks for the one just before as well).
 */
export interface Feel {
  /** how much of this applies: a flying suit, neither the first seconds nor the parachute */
  on: number;
  speed: number;
  tuck: number;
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
    speed, surge, tuck: s.tuck, heave: addScaled(gain, dir, -surge),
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

/**
 * The chase camera has weight. When the pilot tips over it is left behind above them and catches up as speed settles;
 * when they pull out it sinks below and closes in.
 */
export const chaseDive = (cam: Camera, f: Flight, t: number, pilot: Vec3): Camera => {
  const h = feelAt(f, t);
  const back = norm(sub(cam.eye, pilot));
  const away = soft(h.surge * 0.55, 2.4) - 1.5 * smoothstep(55, 85, h.speed) - 0.6 * h.press;
  const eye = add(addScaled(cam.eye, back, away * h.on), soft3(h.heave, -0.42 * h.on, 2.3));
  const target = add(cam.target, soft3(h.heave, 0.12 * h.on, 0.7));
  for (let c = 0; c < 3; c++) target[c]! += 0.075 * buffet(h, t, 31 + c);
  const fov = cam.fov + h.on * (14 * smoothstep(50, 86, h.speed) + soft(Math.max(0, h.surge) * 1.6, 7) - 8 * h.press);
  return { ...cam, eye, target, fov, load: h.press * h.on };
};

/** From the helmet: the head goes in first, the field opens with speed, and a pull-out drags the head down before it can follow. */
export const helmetDive = (f: Flight, t: number, head: Vec3): Camera => {
  const h = feelAt(f, t);
  const cam = povAt(f, t, head);
  // a heavy head follows the body late
  let look: Vec3 = [0, 0, 0];
  for (let k = 0; k < 6; k++) {
    const c = povAt(f, t - k * 0.055 * h.on, head);
    look = addScaled(look, norm(sub(c.target, c.eye)), 1 - k / 6);
  }
  look = norm(look);
  // into the dive, but never so far that the far side of the valley leaves the picture
  const flat = Math.hypot(look[0], look[2]) || 1e-3;
  const now = Math.atan2(look[1], flat);
  const lead = clamp(h.heave[1] * 0.02, -0.17, 0) - 0.1 * h.press;
  const low = -0.86;
  const want = now + lead;
  const pitch = mix(now, want < low + 0.2 ? low + 0.2 - soft(low + 0.2 - want, 0.2) : want, h.on);
  const c = Math.cos(pitch) / flat;
  look = [look[0] * c, Math.sin(pitch), look[2] * c];
  const eye = add(cam.eye, [0, h.on * (0.03 * h.float - 0.07 * h.press), 0]);
  const target = add(eye, look);
  for (let k = 0; k < 3; k++) target[k]! += 0.008 * buffet(h, t, 41 + k);
  return { ...cam, eye, target, fov: 92 + h.on * (13 * smoothstep(50, 86, h.speed) + 4 * h.tuck - 8 * h.press), load: h.press * h.on };
};
