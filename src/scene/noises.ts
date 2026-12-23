// Tileable noises worked out once at the start. They take a while, so a worker does it.
import { rng } from "../math/noise";

/** Sides in pixels. */
export const VOLUME = 64, DETAIL = 512;

/** The clouds' billows: r for their shape, g for what eats into it. */
export const cloudNoise = (): Uint8Array<ArrayBuffer> => {
  const n = VOLUME;
  const r = rng(21);
  const layer = (cells: number) => {
    const p = Array.from({ length: cells ** 3 * 3 }, () => r());
    const out = new Float32Array(n ** 3);
    const w = (v: number) => ((v % cells) + cells) % cells;
    for (let z = 0, k = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++, k++) {
          const u = [(x / n) * cells, (y / n) * cells, (z / n) * cells];
          const c = u.map(Math.floor);
          let m = 9;
          for (let a = -1; a <= 1; a++)
            for (let b = -1; b <= 1; b++)
              for (let e = -1; e <= 1; e++) {
                const i = ((w(c[2]! + a) * cells + w(c[1]! + b)) * cells + w(c[0]! + e)) * 3;
                const dx = c[0]! + e + p[i]! - u[0]!;
                const dy = c[1]! + b + p[i + 1]! - u[1]!;
                const dz = c[2]! + a + p[i + 2]! - u[2]!;
                m = Math.min(m, dx * dx + dy * dy + dz * dz);
              }
          out[k] = 1 - Math.min(1, Math.sqrt(m));
        }
    return out;
  };
  const [a, b, c] = [layer(4), layer(8), layer(16)];
  // smooth value noise joins the billows together, so big clouds are bodies rather than a heap of balls
  const value = (cells: number) => {
    const g = Array.from({ length: cells ** 3 }, () => r());
    const out = new Float32Array(n ** 3);
    const at = (x: number, y: number, z: number) => g[((z % cells) * cells + (y % cells)) * cells + (x % cells)]!;
    const s = (t: number) => t * t * (3 - 2 * t);
    const mix = (p: number, q: number, t: number) => p + (q - p) * t;
    for (let z = 0, k = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++, k++) {
          const u = (x / n) * cells, v = (y / n) * cells, w = (z / n) * cells;
          const i = u | 0, j = v | 0, l = w | 0;
          const fx = s(u - i), fy = s(v - j), fz = s(w - l);
          const low = mix(mix(at(i, j, l), at(i + 1, j, l), fx), mix(at(i, j + 1, l), at(i + 1, j + 1, l), fx), fy);
          const high = mix(mix(at(i, j, l + 1), at(i + 1, j, l + 1), fx), mix(at(i, j + 1, l + 1), at(i + 1, j + 1, l + 1), fx), fy);
          out[k] = mix(low, high, fz);
        }
    return out;
  };
  const [v4, v8] = [value(4), value(8)];
  const shape = new Float32Array(n ** 3);
  const erosion = new Float32Array(n ** 3);
  for (let i = 0; i < n ** 3; i++) {
    shape[i] = (a![i]! * 0.55 + b![i]! * 0.3 + c![i]! * 0.15) * 0.7 + (v4[i]! * 0.65 + v8[i]! * 0.35) * 0.5;
    erosion[i] = b![i]! * 0.45 + c![i]! * 0.55;
  }
  // stretch both to the full range, so the thresholds in the shader mean the same whatever the noise
  const d = new Uint8Array(n ** 3 * 2);
  [shape, erosion].forEach((f, ch) => {
    const sorted = Float32Array.from(f).sort();
    const lo = sorted[(f.length * 0.01) | 0]!, hi = sorted[(f.length * 0.99) | 0]!;
    for (let i = 0; i < f.length; i++) d[i * 2 + ch] = 255 * Math.max(0, Math.min(1, (f[i]! - lo) / (hi - lo)));
  });
  return d;
};

/** Tileable detail noise: rg = gradient, b = fbm, a = cellular cracks. */
export const detailNoise = (): Uint8Array<ArrayBuffer> => {
  const n = DETAIL;
  const rand = rng(9);
  const f = new Float32Array(n * n);
  for (let o = 0, per = 6, amp = 1; o < 6; o++, per *= 2, amp *= 0.55) {
    const g = Array.from({ length: per * per }, () => rand() * 2 - 1);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = (x / n) * per;
        const v = (y / n) * per;
        const i = u | 0;
        const j = v | 0;
        let a = u - i;
        let b = v - j;
        a = a * a * (3 - 2 * a);
        b = b * b * (3 - 2 * b);
        const G = (p: number, q: number) => g[(q % per) * per + (p % per)]!;
        f[y * n + x]! +=
          amp * ((G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b);
      }
  }
  const cells = 14;
  const px = Array.from({ length: cells * cells * 2 }, () => rand());
  const out = new Uint8Array(n * n * 4);
  const c8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = y * n + x;
      const gx = f[y * n + ((x + 1) % n)]! - f[y * n + ((x + n - 1) % n)]!;
      const gy = f[((y + 1) % n) * n + x]! - f[((y + n - 1) % n) * n + x]!;
      const u = (x / n) * cells;
      const v = (y / n) * cells;
      let d1 = 9;
      let d2 = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const ci = Math.floor(u) + i;
          const cj = Math.floor(v) + j;
          const q = (((cj + cells) % cells) * cells + ((ci + cells) % cells)) * 2;
          const d = Math.hypot(ci + px[q]! - u, cj + px[q + 1]! - v);
          if (d < d1) (d2 = d1), (d1 = d);
          else if (d < d2) d2 = d;
        }
      out[k * 4] = c8(127.5 + gx * 700);
      out[k * 4 + 1] = c8(127.5 + gy * 700);
      out[k * 4 + 2] = c8(127.5 + f[k]! * 95);
      out[k * 4 + 3] = c8(Math.min(1, (d2 - d1) * 1.8) * 255);
    }
  return out;
};
export interface Noises { cloud: Uint8Array<ArrayBuffer>; detail: Uint8Array<ArrayBuffer> }
export const noises = (): Noises => ({ cloud: cloudNoise(), detail: detailNoise() });
