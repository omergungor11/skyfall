import { SIZE, STRIP } from "./terrain";
import type { Terrain } from "./terrain";
import { SUN } from "../gfx/glsl";
import { noise2 } from "../math/noise";
import { smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";

// Cliffs as solid rock instead of heights. Where the ground is steep near the flight, the heights are read as a volume:
// a point is rock or air. The volume is smoothed, which takes out the one-metre columns a map makes of a wall; then
// beds and blocks are set back into it, each by its own amount, which gives ledges, corners and overhangs. Its surface
// is drawn in place of the grid (scene/cliffs.ts). Physics never sees it: heightAt stays as measured, and rock is only
// ever taken away from it, bar a few decimetres.

const [W, D] = [STRIP.w, STRIP.d];
/** Metres from the flight within which walls are carved. */
export const REACH = 150;
/** Edge of a chunk in cells of one metre; even, so that the coarse level's 2x2x2 cells never straddle one. */
export const N = 48;
/** Heights further than this above or below a point count alike: how round a crest comes out. */
const T = 2.5;

/** Everything about the strip the carving needs, worked out once and handed to the workers. */
export interface Lay {
  h: Float32Array;
  /** the wide ground at 8 m, for shadows from far off */
  wide: Float32Array;
  /** 0 gentle .. 255 wall */
  steep: Uint8Array;
  /** which way a wall faces on the map, 127 = one */
  nx: Int8Array;
  nz: Int8Array;
  /** 0 grid only .. 255 carved rock only; the grid is dropped above half */
  mask: Uint8Array;
  exit: Vec3;
}

/** Separable triangle-ish blur: two box passes of 2r+1. */
const blur = (src: Float32Array, r: number): Float32Array => {
  let a = src;
  const k = 1 / (2 * r + 1);
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float32Array(a.length);
    for (let j = 0; j < D; j++) {
      let s = 0;
      const o = j * W;
      for (let i = -r; i <= r; i++) s += a[o + Math.max(0, i)]!;
      for (let i = 0; i < W; i++) {
        b[o + i] = s * k;
        s += a[o + Math.min(W - 1, i + r + 1)]! - a[o + Math.max(0, i - r)]!;
      }
    }
    const c = new Float32Array(a.length);
    const sum = new Float64Array(W);
    for (let j = -r; j <= r; j++) for (let i = 0; i < W; i++) sum[i]! += b[Math.max(0, j) * W + i]!;
    for (let j = 0; j < D; j++) {
      const [up, dn] = [Math.min(D - 1, j + r + 1) * W, Math.max(0, j - r) * W];
      for (let i = 0; i < W; i++) {
        c[j * W + i] = sum[i]! * k;
        sum[i]! += b[up + i]! - b[dn + i]!;
      }
    }
    a = c;
  }
  return a;
};

export const survey = (t: Terrain, path: readonly Vec3[]): Lay => {
  const h = t.strip;
  const n = W * D;
  // how far the flight is, on a coarse grid
  const G = 8;
  const [gw, gd] = [Math.ceil(W / G), Math.ceil(D / G)];
  const far = new Float32Array(gw * gd).fill(1e9);
  for (let j = 0; j < gd; j++)
    for (let i = 0; i < gw; i++) {
      const [x, z] = [STRIP.x + (i + 0.5) * G, STRIP.z + (j + 0.5) * G];
      const y = h[Math.min(D - 1, j * G + 4) * W + Math.min(W - 1, i * G + 4)]!;
      let m = 1e9;
      for (let k = 0; k < path.length; k += 24) {
        const p = path[k]!;
        const dy = p[1] - y;
        m = Math.min(m, (p[0] - x) ** 2 + (p[2] - z) ** 2 + dy * dy * 0.25);
      }
      far[j * gw + i] = Math.sqrt(m);
    }
  // steepness, spread a little so that the lip above and the foot below a wall belong to it
  const g = new Float32Array(n);
  for (let j = 1; j < D - 1; j++)
    for (let i = 1; i < W - 1; i++) {
      const k = j * W + i;
      if (far[(j >> 3) * gw + (i >> 3)]! > REACH + 40) continue;
      const a = Math.max(Math.abs(h[k + 1]! - h[k]!), Math.abs(h[k]! - h[k - 1]!));
      const b = Math.max(Math.abs(h[k + W]! - h[k]!), Math.abs(h[k]! - h[k - W]!));
      g[k] = smoothstep(0.9, 1.9, Math.hypot(a, b));
    }
  const wide_ = blur(g, 1);
  const steep = new Uint8Array(n);
  const want = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    if (!wide_[k]) continue;
    steep[k] = 255 * smoothstep(0.12, 0.6, wide_[k]!);
    want[k] = wide_[k]! > 0.12 ? 1 : 0;
  }
  // the carved part reaches a few metres past every wall, onto ground gentle enough for both drawings to agree
  const spread = blur(want, 3);
  const mask = new Uint8Array(n);
  for (let j = 32; j < D - 32; j++)
    for (let i = 32; i < W - 32; i++) {
      const k = j * W + i;
      if (!spread[k]) continue;
      mask[k] = 255 * Math.min(smoothstep(0, 0.16, spread[k]!), smoothstep(REACH + 12, REACH - 12, far[(j >> 3) * gw + (i >> 3)]!));
    }
  const soft = blur(h, 2);
  const nx = new Int8Array(n);
  const nz = new Int8Array(n);
  for (let j = 2; j < D - 2; j++)
    for (let i = 2; i < W - 2; i++) {
      const k = j * W + i;
      if (!steep[k]) continue;
      const a = soft[k - 2]! - soft[k + 2]!;
      const b = soft[k - 2 * W]! - soft[k + 2 * W]!;
      const l = Math.hypot(a, b) + 1e-6;
      const s = (127 * smoothstep(1, 5, l)) / l; // on a knife edge there is no way out
      nx[k] = a * s;
      nz[k] = b * s;
    }
  const wide = new Float32Array(1024 * 1024);
  for (let j = 0; j < 1024; j++) for (let i = 0; i < 1024; i++) wide[j * 1024 + i] = t.h[j * 2 * t.n + i * 2]!;
  return { h, wide, steep, nx, nz, mask, exit: t.exit };
};

const hash = (a: number, b: number, c: number) => {
  let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1610612741);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = Math.imul(n ^ (n >>> 16), 1911520717);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
};

/** Blocks of one bed seen from above: cells with their own setback (0..1) and a slightly turned face, corners a step wide. */
const blocks = (x: number, z: number, bed: number, size: number, crisp: number): number => {
  const u = x / size + hash(bed, 1, 7) * 9;
  const v = z / size + hash(bed, 2, 7) * 9;
  const i = Math.floor(u);
  const j = Math.floor(v);
  let sum = 0;
  let all = 1e-9;
  for (let q = -1; q <= 1; q++)
    for (let p = -1; p <= 1; p++) {
      const [a, b] = [i + p, j + q];
      const r = hash(a, b, bed);
      const dx = a + 0.5 + (r - 0.5) * 0.8 - u;
      const dz = b + 0.5 + (hash(b, a, bed + 31) - 0.5) * 0.8 - v;
      const d = Math.sqrt(dx * dx + dz * dz) * size;
      if (d > size * 1.3) continue;
      const w = Math.exp(-crisp * d);
      const s = hash(a + 7, b, bed + 5);
      sum += w * (s + ((r * 7) % 1 - 0.5) * 0.5 * dx + ((s * 13) % 1 - 0.5) * 0.5 * dz);
      all += w;
    }
  return sum / all;
};

/** The slow bend of the beds; the same the ground shader draws, up to its noise. */
const bedOf = (x: number, y: number, z: number) => y + 0.16 * x - 0.09 * z + 5 * noise2((x + z) / 87 + 3.7, y / 72 - 1.2);
const BED = 6.4;

/** Metres the rock is set back at a point of a wall. */
export const setback = (x: number, y: number, z: number): number => {
  const b = bedOf(x, y, z);
  // broken walls and quiet ones
  const wild = 0.55 + 0.6 * smoothstep(-0.35, 0.45, noise2((x + z) / 46 + 9.1, y / 38 + 2.2));
  const step = (size: number, thick: number, crisp: number, seed: number, edge: number) => {
    const t = b / thick + seed * 0.37;
    const k = Math.floor(t);
    // some beds run together with the one above
    const of = (i: number) => (hash(i, seed, 3) < 0.35 ? i + 1 : i) * 5 + seed;
    const f = (t - k) * thick;
    let v = blocks(x, z, of(k), size, crisp);
    if (f < edge || f > thick - edge) {
      const other = of(f < edge ? k - 1 : k + 1);
      if (other !== of(k)) {
        const w = 0.5 * smoothstep(edge, 0, Math.min(f, thick - f));
        v += (blocks(x, z, other, size, crisp) - v) * w;
      }
    }
    return v;
  };
  const big = step(11, BED * 1.5, 1.6, 1, 0.7);
  const small = step(4.2, BED / 2, 2.2, 2, 0.5);
  return 0.35 + wild * (2.3 * smoothstep(0.1, 0.9, big) + 1.0 * small);
};

/** Gaussian weights for a point between samples, at 64 places. */
const K = new Float32Array(64 * 6);
for (let f = 0; f < 64; f++) {
  let s = 0;
  for (let p = 0; p < 6; p++) s += K[f * 6 + p] = Math.exp(-((p - 2 - f / 64) ** 2) / (2 * 1.15 * 1.15));
  for (let p = 0; p < 6; p++) K[f * 6 + p]! /= s;
}

/** The carved ground: above zero in rock, below in the air, in units of roughly two thirds of a metre near the surface. */
export const carve = (l: Lay) => {
  const { h, steep, nx, nz, mask } = l;
  const soft = (u: number, v: number, y: number): number => {
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = ((u - i) * 64 | 0) * 6;
    const b = ((v - j) * 64 | 0) * 6;
    let sum = 0;
    for (let q = 0; q < 6; q++) {
      let r = 0;
      const k = (j - 2 + q) * W + i - 2;
      for (let p = 0; p < 6; p++) {
        const d = h[k + p]! - y;
        r += K[a + p]! * (d > T ? T : d < -T ? -T : d);
      }
      sum += K[b + q]! * r;
    }
    return sum;
  };
  return (x: number, y: number, z: number): number => {
    const u = x - STRIP.x - 0.5;
    const v = z - STRIP.z - 0.5;
    const i = Math.round(u);
    const j = Math.round(v);
    if (i < 8 || j < 8 || i > W - 9 || j > D - 9) return -T;
    const k = j * W + i;
    const m = mask[k]! / 255;
    const s = steep[k]! / 255;
    let plain = h[k]! - y;
    if (u !== i || v !== j) {
      const [a, b] = [Math.floor(u), Math.floor(v)];
      const q = b * W + a;
      const [fx, fz] = [u - a, v - b];
      plain = (h[q]! * (1 - fx) + h[q + 1]! * fx) * (1 - fz) + (h[q + W]! * (1 - fx) + h[q + W + 1]! * fx) * fz - y;
    }
    // where the grid takes over it lies just above, then dives under
    plain += 0.05 - Math.max(0, 0.5 - m) * 1.6;
    if (s === 0) return plain > T ? T : plain < -T ? -T : plain;
    let f = soft(u, v, y);
    if (f > -T * 0.98 || s < 1) {
      const [ax, az] = [nx[k]! / 127, nz[k]! / 127];
      if (soft(u + ax * 4, v + az * 4, y) < T * 0.98) {
        const c = setback(x, y, z) * smoothstep(0.2, 0.8, m) * s;
        f = soft(u + ax * c, v + az * c, y);
      }
    }
    f = plain + (f - plain) * s;
    return f > T ? T : f < -T ? -T : f;
  };
};

/** One chunk as the GPU takes it. */
export interface Chunk {
  /** corner in metres */
  at: Vec3;
  lo: Vec3;
  hi: Vec3;
  /** per vertex 20 bytes: position, light; position and light one level coarser; both normals */
  v: ArrayBuffer;
  /** triangles, fine then coarse */
  i: Uint16Array;
  fine: number;
}
export const STRIDE = 20;
/** position units per metre */
export const UNIT = 512;

/** Columns of chunks that hold carved ground, nearest the start of the flight first. */
export const columns = (l: Lay): [number, number][] => {
  const out: [number, number][] = [];
  for (let c = 0; c * N < D; c++)
    for (let a = 0; a * N < W; a++) {
      let any = false;
      for (let j = c * N; j < Math.min(D, (c + 1) * N) && !any; j++)
        for (let i = a * N; i < Math.min(W, (a + 1) * N) && !any; i++) any = l.mask[j * W + i]! > 25;
      if (any) out.push([a, c]);
    }
  return out;
};

const S = N + 5; // lattice points along a chunk: two cells of apron before it, one after, for normals and coarse cells
/** Surface nets over one column of chunks. */
export const mesh = (l: Lay, a: number, c: number): Chunk[] => {
  const F = carve(l);
  const { h, mask } = l;
  const [i0, j0] = [a * N - 2, c * N - 2];
  // the reach of the rock in height, column by column
  const R = 6;
  const lo = new Float32Array(S * S);
  const hi = new Float32Array(S * S);
  let [bottom, top] = [1e9, -1e9];
  const open = new Uint8Array(S * S);
  for (let q = 0; q < S; q++)
    for (let p = 0; p < S; p++) {
      const [i, j] = [i0 + p, j0 + q];
      if (i < 10 || j < 10 || i > W - 11 || j > D - 11 || mask[j * W + i]! < 10) continue;
      const r = l.steep[j * W + i] ? R : 1;
      let [m, x] = [1e9, -1e9];
      for (let w = Math.max(0, j - r); w <= Math.min(D - 1, j + r); w += 1)
        for (let u = Math.max(0, i - r); u <= Math.min(W - 1, i + r); u += 1) {
          const y = h[w * W + u]!;
          if (y < m) m = y;
          if (y > x) x = y;
        }
      const k = q * S + p;
      open[k] = 1;
      lo[k] = m - 2;
      hi[k] = x + 1.5;
      bottom = Math.min(bottom, lo[k]!);
      top = Math.max(top, hi[k]!);
    }
  const out: Chunk[] = [];
  if (bottom > top) return out;
  const f = new Float32Array(S * S * S);
  const id = new Int32Array(S * S * S);
  const at = (p: number, q: number, r: number) => (r * S + q) * S + p; // r up
  for (let e = Math.floor(bottom / N); e <= Math.floor(top / N); e++) {
    const y0 = e * N - 2;
    let [some, none] = [false, false];
    for (let q = 0; q < S; q++)
      for (let p = 0; p < S; p++) {
        const k = q * S + p;
        for (let r = 0; r < S; r++) {
          const y = y0 + r;
          const g = !open[k] ? NaN : y > hi[k]! ? -T : y < lo[k]! ? T : F(STRIP.x + i0 + p + 0.5, y, STRIP.z + j0 + q + 0.5);
          f[at(p, q, r)] = g;
          if (g > 0) some = true;
          else none = true;
        }
      }
    if (!some || !none) continue;
    // a vertex in every cell the surface passes through
    id.fill(-1);
    const pos: number[] = [];
    const nor: number[] = [];
    const cell: number[] = [];
    const g = new Float64Array(8);
    for (let r = 0; r < S - 1; r++)
      for (let q = 0; q < S - 1; q++)
        for (let p = 0; p < S - 1; p++) {
          const k = at(p, q, r);
          let bits = 0;
          let bad = false;
          for (let v = 0; v < 8; v++) {
            const x = f[k + (v & 1) + (v & 2 ? S : 0) + (v & 4 ? S * S : 0)]!;
            g[v] = x;
            if (x > 0) bits |= 1 << v;
            if (x !== x) bad = true;
          }
          if (bad || bits === 0 || bits === 255) continue;
          let [x, y, z, n] = [0, 0, 0, 0];
          for (let v = 0; v < 8; v++)
            for (let ax = 0; ax < 3; ax++) {
              const w = v | (1 << ax);
              if (w === v || (g[v]! > 0) === (g[w]! > 0)) continue;
              const s = g[v]! / (g[v]! - g[w]!);
              x += (v & 1) + (ax === 0 ? s : 0);
              z += ((v >> 1) & 1) + (ax === 1 ? s : 0);
              y += ((v >> 2) & 1) + (ax === 2 ? s : 0);
              n++;
            }
          x /= n; y /= n; z /= n;
          const gx = (g[0]! + g[2]! + g[4]! + g[6]!) - (g[1]! + g[3]! + g[5]! + g[7]!);
          const gz = (g[0]! + g[1]! + g[4]! + g[5]!) - (g[2]! + g[3]! + g[6]! + g[7]!);
          const gy = (g[0]! + g[1]! + g[2]! + g[3]!) - (g[4]! + g[5]! + g[6]! + g[7]!);
          const L = Math.hypot(gx, gy, gz) || 1;
          id[k] = pos.length / 3;
          pos.push(p + x - 2, r + y - 2, q + z - 2);
          nor.push(gx / L, gy / L, gz / L);
          cell.push(((r >> 1) * S + (q >> 1)) * S + (p >> 1));
        }
    // four cells round every edge that crosses the surface; the chunk owns the edges that start inside it
    const tri: number[] = [];
    const face = (k: number, da: number, db: number, flip: boolean) => {
      const [A, B, C, E] = [id[k - da - db]!, id[k - db]!, id[k]!, id[k - da]!];
      if (A < 0 || B < 0 || C < 0 || E < 0) return;
      // split along the shorter diagonal: ledges keep their edges
      const len2 = (m: number, n: number) => (pos[m * 3]! - pos[n * 3]!) ** 2 + (pos[m * 3 + 1]! - pos[n * 3 + 1]!) ** 2 + (pos[m * 3 + 2]! - pos[n * 3 + 2]!) ** 2;
      const t = len2(A, C) < len2(B, E) ? [A, B, C, A, C, E] : [A, B, E, B, C, E];
      if (!flip) tri.push(t[0]!, t[2]!, t[1]!, t[3]!, t[5]!, t[4]!);
      else tri.push(...t);
    };
    for (let r = 2; r < N + 2; r++)
      for (let q = 2; q < N + 2; q++)
        for (let p = 2; p < N + 2; p++) {
          const k = at(p, q, r);
          const s = f[k]!;
          if (s !== s) continue;
          const [x, z, y] = [f[k + 1]!, f[k + S]!, f[k + S * S]!];
          if (x === x && s > 0 !== x > 0) face(k, S, S * S, !(s > 0));
          if (z === z && s > 0 !== z > 0) face(k, S * S, 1, !(s > 0));
          if (y === y && s > 0 !== y > 0) face(k, 1, S, !(s > 0));
        }
    if (!tri.length) continue;
    out.push(pack(l, F, [STRIP.x + i0 + 2.5, y0 + 2, STRIP.z + j0 + 2.5], pos, nor, cell, tri));
  }
  return out;
};

const TAN = SUN[1] / Math.hypot(SUN[0], SUN[2]);
const [SX, SZ_] = [SUN[0] / Math.hypot(SUN[0], SUN[2]), SUN[2] / Math.hypot(SUN[0], SUN[2])];
/** How much of the sun a point sees: past the carved rock round it first, then past the heights further off. */
const sunAt = (l: Lay, F: (x: number, y: number, z: number) => number, x: number, y: number, z: number): number => {
  let sh = 1;
  for (const t of [1.2, 2.4, 4, 6]) sh = Math.min(sh, 0.62 - F(x + SUN[0] * t, y + SUN[1] * t, z + SUN[2] * t) / (0.8 + t * 0.35));
  for (let t = 7; t < 2500 && sh > 0; t += Math.max(1.5, t * 0.07)) {
    const [px, pz] = [x + SX * t, z + SZ_ * t];
    const y1 = y + t * TAN;
    if (y1 > 3500) break;
    const [i, j] = [Math.round(px - STRIP.x - 0.5), Math.round(pz - STRIP.z - 0.5)];
    let g: number;
    if (i >= 0 && j >= 0 && i < W && j < D) g = l.h[j * W + i]!;
    else {
      const [a, b] = [Math.floor((px + SIZE / 2) / 8), Math.floor((pz + SIZE / 2) / 8)];
      if (a < 0 || b < 0 || a > 1023 || b > 1023) break;
      g = l.wide[b * 1024 + a]!;
    }
    sh = Math.min(sh, 0.5 + (y1 - g) / (t * 0.022 + 1.5));
  }
  sh = Math.max(0, sh);
  return sh * sh * (3 - 2 * sh);
};

/** Drop what the chunk does not use, add light and the coarser level, and squeeze it all into bytes. */
const pack = (l: Lay, F: (x: number, y: number, z: number) => number, at: Vec3, pos: number[], nor: number[], cell: number[], tri: number[]): Chunk => {
  const n = pos.length / 3;
  // coarse cells first: every fine vertex in them counts, also those only the neighbour draws
  const sums = new Map<number, number[]>();
  const light = new Float32Array(n * 2);
  for (let v = 0; v < n; v++) {
    const p = [at[0] + pos[v * 3]!, at[1] + pos[v * 3 + 1]!, at[2] + pos[v * 3 + 2]!] as const;
    const m = [nor[v * 3]!, nor[v * 3 + 1]!, nor[v * 3 + 2]!] as const;
    light[v * 2] = m[0] * SUN[0] + m[1] * SUN[1] + m[2] * SUN[2] < -0.15 ? 0 : sunAt(l, F, p[0] + m[0] * 0.5, p[1] + m[1] * 0.5, p[2] + m[2] * 0.5);
    // open to the sky: how much rock stands before the face, close by and a little further out
    const o = F(p[0] + m[0] * 1.6, p[1] + m[1] * 1.6 + 0.5, p[2] + m[2] * 1.6) + F(p[0] + m[0] * 2, p[1] + m[1] * 2 + 2.2, p[2] + m[2] * 2);
    light[v * 2 + 1] = 1 - 0.75 * smoothstep(-3.6, 1.2, o);
    let s = sums.get(cell[v]!);
    if (!s) sums.set(cell[v]!, (s = [0, 0, 0, 0, 0, 0, 0, 0, 0]));
    for (let k = 0; k < 3; k++) (s[k]! += pos[v * 3 + k]!), (s[k + 3]! += m[k]!);
    s[6]! += light[v * 2]!;
    s[7]! += light[v * 2 + 1]!;
    s[8]!++;
  }
  const used = new Int32Array(n).fill(-1);
  const order: number[] = [];
  for (const v of tri) if (used[v]! < 0) (used[v] = order.length), order.push(v);
  const buf = new ArrayBuffer(order.length * STRIDE);
  const s16 = new Int16Array(buf);
  const s8 = new Int8Array(buf);
  const u8 = new Uint8Array(buf);
  const lo: Vec3 = [1e9, 1e9, 1e9];
  const hi: Vec3 = [-1e9, -1e9, -1e9];
  const oct = (x: number, y: number, z: number, o: number) => {
    const s = 127 / (Math.abs(x) + Math.abs(y) + Math.abs(z) || 1);
    const [a, b] = [x * s, z * s];
    s8[o] = Math.round(y >= 0 ? a : (127 - Math.abs(b)) * (a < 0 ? -1 : 1));
    s8[o + 1] = Math.round(y >= 0 ? b : (127 - Math.abs(a)) * (b < 0 ? -1 : 1));
  };
  order.forEach((v, k) => {
    const s = sums.get(cell[v]!)!;
    const w = s[8]!;
    for (let a = 0; a < 3; a++) {
      s16[k * 10 + a] = Math.round(pos[v * 3 + a]! * UNIT);
      s16[k * 10 + 4 + a] = Math.round((s[a]! / w) * UNIT);
      lo[a] = Math.min(lo[a]!, at[a]! + Math.min(pos[v * 3 + a]!, s[a]! / w));
      hi[a] = Math.max(hi[a]!, at[a]! + Math.max(pos[v * 3 + a]!, s[a]! / w));
    }
    u8[k * STRIDE + 6] = Math.round(light[v * 2]! * 255);
    u8[k * STRIDE + 7] = Math.round(light[v * 2 + 1]! * 255);
    u8[k * STRIDE + 14] = Math.round((s[6]! / w) * 255);
    u8[k * STRIDE + 15] = Math.round((s[7]! / w) * 255);
    oct(nor[v * 3]!, nor[v * 3 + 1]!, nor[v * 3 + 2]!, k * STRIDE + 16);
    oct(s[3]!, s[4]!, s[5]!, k * STRIDE + 18);
  });
  const first = new Map<number, number>();
  const coarse: number[] = [];
  const rep = (v: number) => {
    const c = cell[v]!;
    let r = first.get(c);
    if (r === undefined) first.set(c, (r = used[v]!));
    return r;
  };
  for (let t = 0; t < tri.length; t += 3) {
    const [p, q, r] = [tri[t]!, tri[t + 1]!, tri[t + 2]!];
    if (cell[p] === cell[q] || cell[q] === cell[r] || cell[p] === cell[r]) continue;
    coarse.push(rep(p), rep(q), rep(r));
  }
  const i = new Uint16Array(tri.length + coarse.length);
  tri.forEach((v, k) => (i[k] = used[v]!));
  i.set(coarse, tri.length);
  return { at, lo, hi, v: buf, i, fine: tri.length };
};
