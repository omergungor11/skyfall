import { clamp, mix, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";

/** Real ground: the west side of the Jungfrau, Switzerland. x runs west, z north. Built by scripts/world/build.py. */
export const SIZE = 8192;
export const BASE_N = 2048;
/** Coarse backdrop that carries the horizon. */
export const FAR_SIZE = 49152;
export const FAR_N = 1536;
/** The flown strip, one metre per sample: corner and size. */
export const STRIP = { x: -2620, z: -400, w: 3520, d: 800 };
/** Metres above sea level at y = 0. */
export const SEA = 780;
/** Where the flown line is measured from; the flight heads towards +x. */
export const EDGE_X = -2500;
/** The jump goes off a sheer wall at an angle to the line, then curves into it. */
export const LEAP: Vec3 = [Math.cos(0.7), 0, -Math.sin(0.7)];
/** Metres past the edge where the slope breaks off into the valley. */
export const EDGE2 = 2290;

export interface Terrain {
  n: number;
  cell: number;
  h: Float32Array;
  strip: Float32Array;
  far: Float32Array;
  /** where the pilot stands */
  exit: Vec3;
}

/** Lateral offset of the flown line every 40 m, searched offline for slopes a wingsuit can follow closely. */
const ROUTE = [0, 0, 0, 2, 4, 5, -4, -20, -36, -45, -49, -50, -50, -50, -50, -50, -51, -52, -56, -59, -60, -58, -51, -38, -22, -8, 0, 8, 17, 24, 21, 8, -10, -28, -41, -48, -50, -50, -50, -50, -50, -50, -51, -52, -56, -59, -60, -60, -60, -60, -60, -58, -55, -51, -49, -51, -54, -64, -79, -91, -91, -78, -60, -40, -20, 0, 20, 40, 58, 71, 78, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80];
export const couloir = (s: number) => {
  const u = clamp(s / 40, 0, ROUTE.length - 1.001);
  const i = Math.floor(u);
  const g = (k: number) => ROUTE[clamp(k, 0, ROUTE.length - 1)]!;
  const [a, b, c, d, t] = [g(i - 1), g(i), g(i + 1), g(i + 2), u - i];
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
};

const TAPS = 11;
/** Undo scripts/world/heights.py: weights, high bytes, low bytes; what is told of a height is how far it lies from the weighted mean of those round it. */
export const unpack = (raw: Uint8Array, w: number, d: number): Float32Array => {
  const n = w * d;
  if (raw.length !== n * 2 + TAPS * 2) throw new Error("terrain file has the wrong size");
  const k = Array.from({ length: TAPS }, (_, i) => ((raw[i * 2]! | (raw[i * 2 + 1]! << 8)) << 16) >> 16);
  const [a, b, c, e, f, g, h, i_, l, m, o] = k as [number, number, number, number, number, number, number, number, number, number, number];
  const all = k.reduce((s, x) => s + x, 0);
  const hi = raw.subarray(TAPS * 2), lo = raw.subarray(TAPS * 2 + n);
  const q = new Uint16Array(n);
  const out = new Float32Array(n);
  for (let j = 0, p = 0; j < d; j++)
    for (let i = 0; i < w; i++, p++) {
      const z = (hi[p]! << 8) | lo[p]!;
      const left = i ? q[p - 1]! : j ? q[p - w]! : 0;
      let v = left + ((z >> 1) ^ -(z & 1));
      if (j > 1 && i > 1 && i < w - 2) {
        const r = p - w, s = r - w;
        v += (a * q[s - 2]! + b * q[s - 1]! + c * q[s]! + e * q[s + 1]! + f * q[s + 2]! + g * q[r - 2]! + h * q[r - 1]! + i_ * q[r]! + l * q[r + 1]! + m * q[r + 2]! + o * q[p - 2]! - all * left + 2048) >> 12;
      }
      q[p] = v;
      out[p] = q[p]! / 16 - 200;
    }
  return out;
};

export const assemble = (base: Uint8Array, strip: Uint8Array, far: Uint8Array): Terrain => {
  const t: Terrain = {
    n: BASE_N, cell: SIZE / BASE_N, exit: [0, 0, 0],
    h: unpack(base, BASE_N, BASE_N), strip: unpack(strip, STRIP.w, STRIP.d), far: unpack(far, FAR_N, FAR_N),
  };
  t.exit = findExit(t);
  // trodden platform behind the lip, rounded snow in front of it
  const [ex, ey, ez] = t.exit;
  for (let j = -16; j <= 16; j++)
    for (let i = -16; i <= 16; i++) {
      const v = Math.floor(ez - STRIP.z) + j;
      const u = Math.floor(ex - STRIP.x) + i;
      const dx = u + 0.5 + STRIP.x - ex, dz = v + 0.5 + STRIP.z - ez;
      const ahead = dx * LEAP[0] + dz * LEAP[2];
      const r = Math.hypot(dx, dz);
      const k = v * STRIP.w + u;
      if (r > 16) continue;
      if (ahead <= 0.5) {
        t.strip[k] = mix(t.strip[k]!, ey + Math.max(0, -ahead) * 0.06, 1 - smoothstep(5, 11.5, r));
        continue;
      }
      // the raw edge is sheer and runs diagonally: sampled every metre it stands as a row of boxes.
      // Fill it out to one smooth lip, so that the steps end up below the crest, out of sight
      const lip = ahead < 2 ? ey - 0.3 * ahead * ahead : ey - 1.2 - 2.4 * (ahead - 2);
      if (ahead < 10) t.strip[k] = Math.min(t.strip[k]!, lip);
      t.strip[k] = mix(t.strip[k]!, Math.max(t.strip[k]!, lip), (1 - smoothstep(10.5, 14.5, r)) * (1 - smoothstep(2.8, 4.3, ahead)));
    }
  t.exit[1] = heightAt(t, ex, ez);
  return t;
};

/** Cubic through b..c, not allowed to ring: a cliff edge must not grow a false crest. */
const cr = (a: number, b: number, c: number, d: number, t: number) =>
  clamp(
    b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))),
    Math.min(b, c) - 0.25,
    Math.max(b, c) + 0.25,
  );
const cubic = (h: Float32Array, w: number, d: number, u: number, v: number) => {
  const i = clamp(Math.floor(u), 1, w - 3);
  const j = clamp(Math.floor(v), 1, d - 3);
  const row = (k: number) => cr(h[k - 1]!, h[k]!, h[k + 1]!, h[k + 2]!, u - i);
  const k = j * w + i;
  return cr(row(k - w), row(k), row(k + w), row(k + 2 * w), v - j);
};
/** 1 inside the strip, fading out over its last 24 m. */
const inStrip = (x: number, z: number) =>
  smoothstep(4, 28, Math.min(x - STRIP.x, STRIP.x + STRIP.w - x, z - STRIP.z, STRIP.z + STRIP.d - z));

/** Ground height; matches heightAt in glsl.ts. */
export const heightAt = (t: Terrain, x: number, z: number): number => {
  const half = SIZE / 2;
  const e = Math.max(Math.abs(x), Math.abs(z));
  if (e < half - 60) {
    const w = inStrip(x, z);
    const s = w > 0 ? cubic(t.strip, STRIP.w, STRIP.d, x - STRIP.x - 0.5, z - STRIP.z - 0.5) : 0;
    return w >= 1 ? s : mix(cubic(t.h, t.n, t.n, (x + half) / t.cell - 0.5, (z + half) / t.cell - 0.5), s, w);
  }
  const c = FAR_SIZE / FAR_N;
  return cubic(t.far, FAR_N, FAR_N, clamp((x + FAR_SIZE / 2) / c - 0.5, 1, FAR_N - 3), clamp((z + FAR_SIZE / 2) / c - 0.5, 1, FAR_N - 3));
};

export const normalAt = (t: Terrain, x: number, z: number, e = 4): Vec3 => {
  const dx = heightAt(t, x + e, z) - heightAt(t, x - e, z);
  const dz = heightAt(t, x, z + e) - heightAt(t, x, z - e);
  const l = Math.hypot(dx, 2 * e, dz);
  return [-dx / l, (2 * e) / l, -dz / l];
};

/** Best launch point: the spot on the lip with the deepest clean drop below it. */
export const findExit = (t: Terrain): Vec3 => {
  let best = -Infinity;
  let p: Vec3 = [-2030, 0, 135];
  for (let z = 115; z <= 155; z += 1)
    for (let x = -2050; x <= -2010; x += 1) {
      const h = heightAt(t, x, z);
      // nothing may stick out on the way down
      const drop = (d: number) => h - heightAt(t, x + d * LEAP[0], z + d * LEAP[2]);
      const score = Math.min(30, drop(2) * 3) + Math.min(60, drop(6)) + Math.min(120, drop(20)) + 0.3 * drop(60) - 5 * Math.abs(drop(-4)) - 3 * Math.abs(drop(-1.5));
      if (score > best) (best = score), (p = [x, h, z]);
    }
  return p;
};
