import { clamp, mix, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { fbm, noise2, ridged, rng } from "../math/noise";

/** Inner, eroded tile. */
export const SIZE = 8192;
/** Coarse backdrop that carries the horizon. */
export const FAR_SIZE = 49152;
export const FAR_N = 768;
export const WATER_Y = 66;
/** x of the exit cliff's edge; the flight heads towards +x. */
export const EDGE_X = -2500;

export interface Terrain {
  n: number;
  cell: number;
  h: Float32Array;
  far: Float32Array;
  /** where the pilot stands */
  exit: Vec3;
}

const river = (z: number) => 520 + 230 * Math.sin(z / 900) + 60 * Math.sin(z / 310 + 1);

/** Lateral offset of the couloir the flight follows, s metres past the edge. */
export const couloir = (s: number) =>
  smoothstep(100, 700, s) * (170 * Math.sin((s - 100) / 390) + 40 * Math.sin(s / 170));

/** General shape of the range: a valley along z with walls on both sides. */
const range = (x: number, z: number): number => {
  const wx = x + 420 * fbm(x / 2400, z / 2400, 3);
  const wz = z + 420 * fbm(x / 2400 + 40, z / 2400 + 9, 3);
  const d = Math.abs(wx - (520 + 260 * Math.sin(z / 2300)));
  const up = smoothstep(650, 3400, d);
  const r = ridged(wx / 3300 + 3.1, wz / 3300 + 7.7, 7);
  const big = 0.75 + 0.5 * noise2(x / 9000 + 3, z / 9000);
  return 72 + up * (700 + 2500 * r) * big + 5 * fbm(x / 300, z / 300, 3);
};

/**
 * The flown face. Exit wall, a long couloir about as steep as a wingsuit
 * dives, then a second wall that drops into the valley.
 */
const face = (s: number, z: number): number => {
  const jag = 38 * fbm(z / 260, 3.3, 4) + 14 * fbm(z / 40, 8.1, 3);
  const e1 = s + jag * smoothstep(20, 160, Math.abs(z)) + 150 * fbm(z / 500, 6.1, 3) * smoothstep(60, 400, Math.abs(z)) + 0.0003 * Math.min(z * z, 9e5);
  let h: number;
  const wall2 = 2050 + 420 * fbm(z / 700, 1.2, 5) * smoothstep(60, 420, Math.abs(z));
  if (e1 < 0) h = 2620 - e1 * (0.2 + 0.35 * smoothstep(20, 220, -e1));
  else {
    // three buttressed tiers with snow ledges between them
    const l1 = 16 * fbm(z / 95, 2.7, 3) * smoothstep(8, 60, Math.abs(z));
    const l2 = 20 * fbm(z / 130, 5.9, 3) * smoothstep(8, 60, Math.abs(z));
    const drop1 =
      520 * (0.36 * smoothstep(-5, 9, e1) + 0.3 * smoothstep(17, 31, e1 + l1) + 0.34 * smoothstep(42, 60, e1 + l2));
    const t = clamp(s, 0, wall2);
    // slope eases from 0.80 to 0.52 along the couloir
    const run = 0.8 * t - 0.00007 * t * t;
    h = 2620 - drop1 - run;
  }
  const drop2 = 430 * smoothstep(wall2 - 10, wall2 + 80, s);
  h -= drop2 + 160 * smoothstep(wall2 + 60, wall2 + 620, s);
  // carve the couloir, with rock ribs either side
  const c = z - couloir(s);
  const rib = 1 - Math.exp(-(c * c) / (150 * 150));
  const body = smoothstep(120, 420, s) * (1 - smoothstep(wall2 - 60, wall2 + 260, s));
  const rough = ridged(s / 900 + 5, z / 420 + 2, 6);
  h += body * rib * (40 + 300 * rough);
  h += (0.25 + 0.75 * rib) * 26 * fbm(s / 130, z / 130, 5) * smoothstep(0, 200, Math.abs(s));
  return h;
};

const macro = (x: number, z: number): number => {
  // the massif the face belongs to: lifts the surrounding ridges to its height
  const mx = (x + 3050) / 1500;
  const mz = z / 2100;
  const lift = Math.exp(-(mx * mx + mz * mz));
  const crag = ridged(x / 1500 + 1.7, z / 1500 + 4.2, 7);
  const base = range(x, z) + lift * (650 + 1500 * crag);
  const s = x - EDGE_X;
  if (s < -1500 || s > 3000 || Math.abs(z) > 1700) return base;
  const az = Math.abs(z) + 330 * fbm(x / 520 + 9, z / 520, 4);
  const w =
    (1 - smoothstep(330, 1050, az)) * smoothstep(-900, -160, s) * (1 - smoothstep(2500, 3000, s));
  return w > 0 ? mix(base, face(s, z), w) : base;
};

/** Droplet erosion (after Beyer 2015): cuts gullies and lays down fans. */
const erode = (h: Float32Array, n: number, drops: number, cell: number) => {
  const rand = rng(77);
  const R = 2;
  const off: number[] = [];
  const wt: number[] = [];
  let sum = 0;
  for (let j = -R; j <= R; j++)
    for (let i = -R; i <= R; i++) {
      const w = Math.max(0, R + 0.5 - Math.hypot(i, j));
      if (w > 0) {
        off.push(j * n + i);
        wt.push(w);
        sum += w;
      }
    }
  for (let i = 0; i < wt.length; i++) wt[i]! /= sum;
  for (let d = 0; d < drops; d++) {
    let x = 4 + rand() * (n - 9);
    let y = 4 + rand() * (n - 9);
    let dx = 0;
    let dy = 0;
    let vel = 1;
    let water = 1;
    let sed = 0;
    for (let step = 0; step < 56; step++) {
      const xi = x | 0;
      const yi = y | 0;
      const fx = x - xi;
      const fy = y - yi;
      const k = yi * n + xi;
      const a = h[k]!;
      const b = h[k + 1]!;
      const c = h[k + n]!;
      const e = h[k + n + 1]!;
      const gx = (b - a) * (1 - fy) + (e - c) * fy;
      const gy = (c - a) * (1 - fx) + (e - b) * fx;
      const h0 = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + e * fx * fy;
      dx = dx * 0.08 - gx * 0.92;
      dy = dy * 0.08 - gy * 0.92;
      const l = Math.hypot(dx, dy);
      if (l < 1e-6) break;
      dx /= l;
      dy /= l;
      x += dx;
      y += dy;
      if (x < 4 || y < 4 || x > n - 5 || y > n - 5) break;
      const xj = x | 0;
      const yj = y | 0;
      const gx2 = x - xj;
      const gy2 = y - yj;
      const m = yj * n + xj;
      const h1 =
        h[m]! * (1 - gx2) * (1 - gy2) + h[m + 1]! * gx2 * (1 - gy2) +
        h[m + n]! * (1 - gx2) * gy2 + h[m + n + 1]! * gx2 * gy2;
      const dh = h1 - h0;
      const cap = Math.max(-dh / cell, 0.012) * vel * water * 7;
      if (sed > cap || dh > 0) {
        const dep = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.25;
        sed -= dep;
        h[k]! += dep * (1 - fx) * (1 - fy);
        h[k + 1]! += dep * fx * (1 - fy);
        h[k + n]! += dep * (1 - fx) * fy;
        h[k + n + 1]! += dep * fx * fy;
      } else {
        // bare walls shed water without being cut into flutes
        const er = Math.min((cap - sed) * 0.32, -dh) * (1 - smoothstep(1.0, 1.9, -dh / cell));
        for (let i = 0; i < off.length; i++) h[k + off[i]!]! -= er * wt[i]!;
        sed += er;
      }
      vel = Math.min(6, Math.sqrt(Math.max(0, vel * vel - (dh / cell) * 3)));
      water *= 0.975;
    }
  }
};

export const generateTerrain = (n = 2048, progress: (p: number) => void = () => {}): Terrain => {
  const cell = SIZE / n;
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const z = (j + 0.5) * cell - SIZE / 2;
    for (let i = 0; i < n; i++) h[j * n + i] = macro((i + 0.5) * cell - SIZE / 2, z);
    if ((j & 63) === 0) progress((0.55 * j) / n);
  }
  const drops = Math.round(n * n * 0.17);
  for (let k = 0; k < 8; k++) erode(h, n, drops / 8, cell), progress(0.55 + 0.05 * (k + 1));
  // river, lake and a level meadow are cut after erosion so silt can't fill them
  for (let j = 0; j < n; j++) {
    const z = (j + 0.5) * cell - SIZE / 2;
    const rx = river(z);
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (h[k]! > 200) continue;
      const x = (i + 0.5) * cell - SIZE / 2;
      const d = Math.abs(x - rx);
      const lake = Math.hypot((x - 480) / 420, (z + 1750) / 700) + 0.25 * fbm(x / 260, z / 260, 3);
      const meadow = 71 + 1.2 * noise2(x / 90, z / 90);
      h[k] = mix(h[k]!, meadow, (1 - smoothstep(76, 130, h[k]!)) * 0.8);
      h[k] = mix(58, h[k]!, smoothstep(9, 34, d));
      h[k] = mix(48, h[k]!, smoothstep(0.75, 1.08, lake));
    }
  }
  const far = new Float32Array(FAR_N * FAR_N);
  const fc = FAR_SIZE / FAR_N;
  for (let j = 0; j < FAR_N; j++)
    for (let i = 0; i < FAR_N; i++)
      far[j * FAR_N + i] = macro((i + 0.5) * fc - FAR_SIZE / 2, (j + 0.5) * fc - FAR_SIZE / 2);
  const t: Terrain = { n, cell, h, far, exit: [0, 0, 0] };
  t.exit = findExit(t);
  // trodden platform behind the lip
  const [ex, ey, ez] = t.exit;
  for (let j = -5; j <= 5; j++)
    for (let i = -6; i <= 0; i++) {
      const u = Math.floor((ex + SIZE / 2) / cell - 0.5) + i;
      const v = Math.floor((ez + SIZE / 2) / cell - 0.5) + j;
      const x = (u + 0.5) * cell - SIZE / 2;
      const z = (v + 0.5) * cell - SIZE / 2;
      const k = v * n + u;
      const w = 1 - smoothstep(9, 22, Math.hypot(x - ex, z - ez));
      h[k] = mix(h[k]!, ey + Math.max(0, ex - x) * 0.09 + 0.5 * noise2(x / 9, z / 9), w * 0.92);
    }
  t.exit[1] = heightAt(t, ex, ez);
  progress(1);
  return t;
};

const bilinear = (a: Float32Array, n: number, u: number, v: number): number => {
  const x = clamp(u, 0, n - 1.001);
  const y = clamp(v, 0, n - 1.001);
  const i = x | 0;
  const j = y | 0;
  const fx = x - i;
  const fy = y - j;
  const k = j * n + i;
  return (
    (a[k]! * (1 - fx) + a[k + 1]! * fx) * (1 - fy) + (a[k + n]! * (1 - fx) + a[k + n + 1]! * fx) * fy
  );
};

/** Cubic through b..c, not allowed to ring: a cliff edge must not grow a false crest. */
const cr = (a: number, b: number, c: number, d: number, t: number) =>
  clamp(
    b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))),
    Math.min(b, c) - 0.25,
    Math.max(b, c) + 0.25,
  );

/** Catmull-Rom over the eroded tile, matching what the vertex shader draws up close. */
export const heightAt = (t: Terrain, x: number, z: number): number => {
  const half = SIZE / 2;
  const e = Math.max(Math.abs(x), Math.abs(z));
  if (e < half - 60) {
    const u = (x + half) / t.cell - 0.5;
    const v = (z + half) / t.cell - 0.5;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fx = u - i;
    const h = t.h;
    const row = (k: number) => cr(h[k - 1]!, h[k]!, h[k + 1]!, h[k + 2]!, fx);
    const k = j * t.n + i;
    return cr(row(k - t.n), row(k), row(k + t.n), row(k + 2 * t.n), v - j);
  }
  const c = FAR_SIZE / FAR_N;
  return bilinear(t.far, FAR_N, (x + FAR_SIZE / 2) / c - 0.5, (z + FAR_SIZE / 2) / c - 0.5);
};

export const normalAt = (t: Terrain, x: number, z: number, e = 4): Vec3 => {
  const dx = heightAt(t, x + e, z) - heightAt(t, x - e, z);
  const dz = heightAt(t, x, z + e) - heightAt(t, x, z - e);
  const l = Math.hypot(dx, 2 * e, dz);
  return [-dx / l, (2 * e) / l, -dz / l];
};

/** Best launch point: the spot on the edge with the deepest clean drop below it. */
export const findExit = (t: Terrain): Vec3 => {
  let best = -1;
  let p: Vec3 = [EDGE_X, 0, 0];
  for (let z = -90; z <= 90; z += 3)
    for (let x = EDGE_X - 70; x <= EDGE_X + 50; x += 2) {
      const h = heightAt(t, x, z);
      const flat = Math.max(Math.abs(heightAt(t, x - 6, z) - h), Math.abs(heightAt(t, x - 14, z) - h) * 0.6);
      const score = Math.min(90, h - heightAt(t, x + 14, z)) * 2 + (h - heightAt(t, x + 45, z)) - flat * 40;
      if (score > best) {
        best = score;
        p = [x, h, z];
      }
    }
  return p;
};
