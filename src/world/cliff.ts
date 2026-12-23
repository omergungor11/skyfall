import { SIZE, STRIP } from "./terrain";
import type { Terrain } from "./terrain";
import { SUN } from "../gfx/glsl";
import { noise2, rng } from "../math/noise";
import { smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";

// Cliffs as solid rock instead of heights. Where the ground is steep near the flight, the heights are read as a volume:
// a point is rock or air. The volume is smoothed, which takes out the one-metre columns a map makes of a wall; then
// beds and blocks are set back into it, each by its own amount, which gives ledges, corners and overhangs. Its surface
// is drawn in place of the grid (scene/cliffs.ts), and a player collides with those very triangles (play/walls.ts). The
// film's flight never sees it: heightAt stays as measured, and rock is only ever taken away from it, bar a few decimetres.

const [W, D] = [STRIP.w, STRIP.d];
/** Metres from the flight line where the fine surface has given way to the coarse one for good. */
const COARSE = [32, 48] as const;
/** Metres from the flight within which walls are carved. */
export const REACH = 120;
/** Edge of a chunk in cells of one metre; the coarser levels' cells of two and four metres never straddle one. */
export const N = 48;
/** Heights further than this above or below a point count alike: how round a crest comes out. */
const T = 1.4;
/** The volume is only told apart this close to the surface, in metres; further off it is plain rock or plain air. */
const L = 1.6;

/** Everything about the strip the carving needs, worked out once and handed to the workers. */
export interface Lay {
  h: Float32Array;
  /** the wide ground at 8 m, for shadows from far off */
  wide: Float32Array;
  /** 0 gentle .. 255 wall */
  steep: Uint8Array;
  /** the same some metres further back, for the rock behind a wall: 0 where no wall is near */
  deep: Uint8Array;
  /** which way a wall faces on the map, 127 = one */
  nx: Int8Array;
  nz: Int8Array;
  /** 0 grid only .. 255 carved rock only; the grid is dropped above half */
  mask: Uint8Array;
  /** metres to the flight line on the map, every eight metres */
  aside: Float32Array;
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
  const far = new Float32Array(gw * gd);
  const aside = new Float32Array(gw * gd);
  for (let j = 0; j < gd; j++)
    for (let i = 0; i < gw; i++) {
      const [x, z] = [STRIP.x + (i + 0.5) * G, STRIP.z + (j + 0.5) * G];
      const y = h[Math.min(D - 1, j * G + 4) * W + Math.min(W - 1, i * G + 4)]!;
      let m = 1e9;
      let a = 1e9;
      for (let k = 0; k < path.length; k += 24) {
        const p = path[k]!;
        const dy = p[1] - y;
        const flat = (p[0] - x) ** 2 + (p[2] - z) ** 2;
        if (flat < a) a = flat;
        if (flat + dy * dy * 0.25 < m) m = flat + dy * dy * 0.25;
      }
      aside[j * gw + i] = Math.sqrt(a);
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
      g[k] = smoothstep(1.15, 2.1, Math.hypot(a, b));
    }
  const wide_ = blur(g, 1);
  const about = blur(g, 3);
  const steep = new Uint8Array(n);
  const want = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    if (!wide_[k]) continue;
    // a steep spot of a few metres on open ground is no wall: carved it would be a pit
    steep[k] = 255 * smoothstep(0.12, 0.6, wide_[k]!) * smoothstep(0.22, 0.42, about[k]!);
    const [i, j] = [k % W, (k / W) | 0];
    want[k] = wide_[k]! > 0.12 && i > 40 && j > 40 && i < W - 41 && j < D - 41 && far[((j / G) | 0) * gw + ((i / G) | 0)]! < REACH ? 1 : 0;
  }
  // the carved part reaches a few metres past every wall, onto ground gentle enough for both drawings to agree
  const spread = blur(want, 3);
  const mask = new Uint8Array(n);
  const deep = new Uint8Array(n);
  for (let k = 0; k < n; k++) if (spread[k]) deep[k] = 255 * smoothstep(0.02, 0.2, spread[k]!);
  for (let k = 0; k < n; k++) {
    if (!spread[k]) continue;
    mask[k] = Math.max(1, 255 * smoothstep(0, 0.22, spread[k]!)); // from 1 up it is meshed: the two overlap for some metres
  }
  const soft = blur(h, 3);
  const nx = new Int8Array(n);
  const nz = new Int8Array(n);
  for (let j = 2; j < D - 2; j++)
    for (let i = 2; i < W - 2; i++) {
      const k = j * W + i;
      if (!deep[k]) continue;
      const a = soft[k - 2]! - soft[k + 2]!;
      const b = soft[k - 2 * W]! - soft[k + 2 * W]!;
      const l = Math.hypot(a, b) + 1e-6;
      const s = (127 * smoothstep(1, 5, l)) / l; // on a knife edge there is no way out
      nx[k] = a * s;
      nz[k] = b * s;
    }
  const wide = new Float32Array(1024 * 1024);
  for (let j = 0; j < 1024; j++) for (let i = 0; i < 1024; i++) wide[j * 1024 + i] = t.h[j * 2 * t.n + i * 2]!;
  return { h, wide, steep, deep, nx, nz, mask, aside };
};

const hash = (a: number, b: number, c: number) => {
  let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1610612741);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = Math.imul(n ^ (n >>> 16), 1911520717);
  return (n ^ (n >>> 15)) >>> 0;
};
const unit = (n: number) => (n & 1023) / 1023;

const near = new Float64Array(9);
const face = new Float64Array(9);
/** which of the nine was nearest, as cell numbers */
const cell_ = { i: 0, j: 0 };
/** Blocks of one bed seen from above: cells with their own setback (0..1) and a slightly turned face; `soft` metres from one to the next. */
const blocks = (x: number, z: number, bed: number, size: number, soft: number, turn: number): number => {
  const o = hash(bed, 1, 7);
  const u = x / size + (o & 255) / 29;
  const v = z / size + ((o >>> 8) & 255) / 29;
  const i = Math.floor(u);
  const j = Math.floor(v);
  let least = 1e9;
  for (let k = 0; k < 9; k++) {
    const [a, b] = [i - 1 + (k % 3), j - 1 + ((k / 3) | 0)];
    const n = hash(a, b, bed);
    const dx = a + 0.5 + (unit(n) - 0.5) * 0.8 - u;
    const dz = b + 0.5 + (unit(n >>> 10) - 0.5) * 0.8 - v;
    const d = Math.sqrt(dx * dx + dz * dz) * size;
    near[k] = d;
    if (d < least) (least = d), (cell_.i = a), (cell_.j = b);
    face[k] = unit(n >>> 20) + turn * ((unit(n >>> 4) - 0.5) * dx + (unit(n >>> 14) - 0.5) * dz);
  }
  let sum = 0;
  let all = 0;
  let next = 1e9;
  for (let k = 0; k < 9; k++) {
    if (near[k]! > least && near[k]! < next) next = near[k]!;
    const w = 1 - (near[k]! - least) / (2 * soft);
    if (w <= 0) continue;
    sum += w * w * face[k]!;
    all += w * w;
  }
  // some joints have weathered open
  const joint = (o >>> 16) & 1 ? Math.max(0, 1 - (next - least) / 1.5) : 0;
  return sum / all + 0.45 * joint;
};

/** The beds the ground shader draws (bedAt and wallTexture in scene/land.ts), so that carved ledges and drawn ones are the same:
 *  their bend is its noise texture four levels down, their edges are its uneven 26 to 128 m. */
const BEND = ((): Float32Array => {
  const [n, m, rand] = [32, 8, rng(9)];
  const out = new Float32Array(n * n);
  for (let o = 0, per = 6, amp = 1; o < 3; o++, per *= 2, amp *= 0.55) {
    const g = Array.from({ length: per * per }, () => rand() * 2 - 1);
    const G = (p: number, q: number) => g[(q % per) * per + (p % per)]!;
    for (let y = 0; y < n * m; y++)
      for (let x = 0; x < n * m; x++) {
        const [u, v] = [(x / n / m) * per, (y / n / m) * per];
        const [i, j] = [u | 0, v | 0];
        const [a, b] = [smoothstep(0, 1, u - i), smoothstep(0, 1, v - j)];
        out[((y / m) | 0) * n + ((x / m) | 0)]! += (amp * ((G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b)) / (m * m);
      }
  }
  return out.map((f) => (8 * f * 95) / 255);
})();
export const bedOf = (x: number, y: number, z: number) => {
  const u = ((x + z) / 620) * 32 - 0.5;
  const v = (y / 530) * 32 - 0.5;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const a = u - i;
  const b = v - j;
  const at = (p: number, q: number) => BEND[(q & 31) * 32 + (p & 31)]!;
  return y + 0.08 * x - 0.05 * z + (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
};
const NB = 26;
const EDGE = Float64Array.from({ length: NB }, (_, i) => {
  const q = [(i * 0.1031) % 1, (3.7 * 0.1031) % 1, (i * 0.1031) % 1] as const;
  const d = q[0] * (q[1] + 33.33) + q[1] * (q[2] + 33.33) + q[2] * (q[0] + 33.33);
  return ((i + 0.8 * ((((q[0] + q[1] + 2 * d) * (q[2] + d)) % 1) - 0.5)) * 128) / NB;
});
/** Lower edge of a bed, or of a thick one made of `of` beds. */
const edgeOf = (k: number, of: number) => {
  k *= of;
  const t = Math.floor(k / NB);
  return EDGE[k - t * NB]! + t * 128;
};

const [LEAST, DEEPEST] = [0.5, 4.8];
/** Metres the rock is set back at a point of a wall. */
export const setback = (x: number, y: number, z: number, column = -1): number => {
  const b = bedOf(x, y, z);
  // broken walls and quiet ones
  const wild = 0.55 + 0.6 * smoothstep(-0.35, 0.45, noise2((x + z) / 46 + 9.1, y / 38 + 2.2));
  const big = step(b, x, z, 11, 2, 0.6, 1, 0.5, 2.8, column);
  block.bed = last.bed;
  block.k = last.k;
  block.i = last.i;
  block.j = last.j;
  const small = step(b, x, z, 4.4, 1, 0.5, 2, 0.4, 1.8, column);
  return Math.min(DEEPEST, LEAST + wild * (3.4 * smoothstep(0.05, 0.95, big) + 1.1 * Math.max(0, small)));
};
/** the large block the last answer came from: its cell on the map, its bed, and which of the thick beds that is */
const block = { i: 0, j: 0, bed: 0, k: 0 };
const last = { i: 0, j: 0, bed: 0, k: 0 };
/** One size of block over beds, each made of `of` drawn ones; `edge` is half the height of the step from bed to bed. */
const step = (b: number, x: number, z: number, size: number, of: number, soft: number, seed: number, edge: number, turn: number, column: number) => {
  let k = Math.floor((b * NB) / 128 / of);
  if (b < edgeOf(k, of)) k--;
  else if (b >= edgeOf(k + 1, of)) k++;
  const lo = edgeOf(k, of);
  const thick = edgeOf(k + 1, of) - lo;
  const f = b - lo;
  const t = f / thick;
  edge = Math.min(edge, thick * 0.3);
  const bed = run(k, seed);
  let v = recall(x, z, bed, size, soft, seed, turn, column);
  last.bed = bed;
  last.k = k;
  last.i = cell_.i;
  last.j = cell_.j;
  if (f < edge || f > thick - edge) {
    const other = run(f < edge ? k - 1 : k + 1, seed);
    if (other !== bed) v += (recall(x, z, other, size, soft, seed, turn, column) - v) * 0.5 * (1 - Math.min(f, thick - f) / edge);
  }
  // each bed leans its own way, out over the one below or back as a slab; its foot is softer and has weathered in under the rest
  return v + ((hash(bed, seed, 9) & 255) / 255 - 0.35) * 0.7 * (0.5 - t) + 0.3 * smoothstep(0.26, 0.06, t);
};
/** Seen from above a block is the same all the way up its bed, so a column asks once: two beds of each size are kept. */
const kept = { bed: new Int32Array(55 * 55 * 4), v: new Float64Array(55 * 55 * 4), i: new Int32Array(55 * 55 * 4), j: new Int32Array(55 * 55 * 4) };
const recall = (x: number, z: number, bed: number, size: number, soft: number, seed: number, turn: number, column: number) => {
  if (column < 0) return blocks(x, z, bed, size, soft, turn);
  const k = column * 4 + (seed - 1) * 2 + (((bed - seed) / 5) & 1);
  if (kept.bed[k] !== bed) (kept.bed[k] = bed), (kept.v[k] = blocks(x, z, bed, size, soft, turn)), (kept.i[k] = cell_.i), (kept.j[k] = cell_.j);
  cell_.i = kept.i[k]!;
  cell_.j = kept.j[k]!;
  return kept.v[k]!;
};
/** Some beds run together with the one above. */
const run = (i: number, seed: number) => ((hash(i, seed, 3) & 1023) < (seed === 1 ? 100 : 330) ? i + 1 : i) * 5 + seed; // seldom with large blocks: their sides would stand as one straight edge through four beds

/** Gaussian weights for a point between samples, at 64 places. */
const K = new Float32Array(64 * 6);
for (let f = 0; f < 64; f++) {
  let s = 0;
  for (let p = 0; p < 6; p++) s += K[f * 6 + p] = Math.exp(-((p - 2 - f / 64) ** 2) / 2);
  for (let p = 0; p < 6; p++) K[f * 6 + p]! /= s;
}

/**
 * The carved ground: above zero in rock, below in the air, about metres from the surface, L at most.
 */
export const carve = (l: Lay) => {
  const { h, steep, deep, nx, nz, mask } = l;
  // a wide, soft reading: taps two metres apart, each clamped, so a drop of a hundred metres weighs no more than one of three
  const soft = (u: number, v: number, y: number): number => {
    u *= 0.5;
    v *= 0.5;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = (((u - i) * 64) | 0) * 6;
    const b = (((v - j) * 64) | 0) * 6;
    let sum = 0;
    let k = (j * 2 - 4) * W + i * 2 - 4;
    for (let q = 0; q < 6; q++, k += 2 * W) {
      let r = 0;
      for (let p = 0; p < 6; p++) {
        const d = h[k + 2 * p]! - y;
        r += K[a + p]! * (d > T ? T : d < -T ? -T : d);
      }
      sum += K[b + q]! * r;
    }
    return sum * 1.8;
  };
  // Every large block has one flat face, laid through the smooth ground at its middle: bulges are cut off along it. Without that a
  // wall that swells and hollows bends every bed on it into curves, and looks molten
  const faces = new Map<string, Float64Array | null>();
  const flat = (): Float64Array | null => {
    const id = `${block.i} ${block.j} ${block.bed} ${block.k}`;
    let q = faces.get(id);
    if (q !== undefined) return q;
    q = null;
    const o = hash(block.bed, 1, 7);
    const n = hash(block.i, block.j, block.bed);
    const x = (block.i + 0.5 + (unit(n) - 0.5) * 0.8 - (o & 255) / 29) * 11;
    const z = (block.j + 0.5 + (unit(n >>> 10) - 0.5) * 0.8 - ((o >>> 8) & 255) / 29) * 11;
    const u = x - STRIP.x - 0.5, v = z - STRIP.z - 0.5;
    const i = Math.round(u), j = Math.round(v);
    if (i > 24 && j > 24 && i < W - 25 && j < D - 25) {
      const k = j * W + i;
      const l = Math.hypot(nx[k]!, nz[k]!);
      if (l > 60) {
        const [ax, az] = [nx[k]! / l, nz[k]! / l];
        const off = bedOf(x, 0, z);
        const mid = edgeOf(block.k, 2) - off;
        const high = edgeOf(block.k + 1, 2) - off;
        // how far out from the middle the ground ends at the foot and at the head of the bed
        const end = (y: number): number => {
          let was = soft(u - 7 * ax, v - 7 * az, y);
          if (was <= 0) return NaN;
          for (let d = -6; d <= 7; d++) {
            const f = soft(u + d * ax, v + d * az, y);
            if (f <= 0) return d - 1 + was / (was - f);
            was = f;
          }
          return NaN;
        };
        const a = end(mid + 0.5), b = end(high - 0.5);
        if (a === a && b === b) q = Float64Array.of(u, v, ax, az, mid, a, (b - a) / (high - mid - 1));
        // on a slope that is no wall the face goes deeper in, and one block stands over the next like a step
        if (q) q[5]! -= 2.5 * smoothstep(0.15, 0.6, -q[6]!);
      }
    }
    faces.set(id, q);
    return q;
  };
  /** is there air on both sides of a crest, `d` samples away? */
  const open = (k: number, d: number, crest: number) => {
    const fall = crest - Math.max(h[k - d]!, h[k + d]!);
    return smoothstep(0, 3, fall) * smoothstep(11, 7, fall); // one that stood higher than it is thick would be a blade, and has long since fallen
  };
  /** at sample (i, j), or off it by less than one when `plain` was read between samples */
  const read = (k: number, u: number, v: number, y: number, plain: number, column: number): number => {
    const m = mask[k]! / 255;
    // the top of a plateau is left as measured, the rock under it is not
    let s = steep[k]! / 255;
    if (plain > 1 && deep[k]) {
      // only by a drop: under an open slope there would be a hollow below a crust, and the coarse mesh falls through it
      const r = 5 / (Math.hypot(nx[k]!, nz[k]!) || 1);
      const ahead = h[k + Math.round(nx[k]! * r) + Math.round(nz[k]! * r) * W]! - y;
      s += (deep[k]! / 255 - s) * smoothstep(1, 4, plain) * smoothstep(-2, -6, ahead);
    }
    s *= smoothstep(0.5, 0.7, m); // as measured where the grid takes over, or there would be a step between the two
    // where the grid takes over it lies just above, then dives under
    plain += 0.05 - Math.max(0, 0.5 - m) * 1.6;
    let f = plain;
    if (s > 0) {
      const ax = nx[k]! / 127, az = nz[k]! / 127;
      // a thin fin is not carved through from both sides, and a crest keeps its line
      const behind = h[k - Math.round(ax * 8) - Math.round(az * 8) * W]! - y;
      const own = smoothstep(0.2, 0.8, m) * s * (0.6 + 0.4 * smoothstep(-4, 1, behind));
      // most points are clear of the surface however far the rock is set back: the dear part is for the rest
      let g = soft(u + ax * LEAST * own, v + az * LEAST * own, y);
      const least = g > -L ? soft(u + ax * DEEPEST * own, v + az * DEEPEST * own, y) : L;
      if (g > -L && least < L) {
        const c = setback(u + STRIP.x + 0.5, y, v + STRIP.z + 0.5, column) * own;
        g = soft(u + ax * c, v + az * c, y);
        const q = g > least ? flat() : null;
        if (q) {
          const out = q[5]! + q[6]! * (y - q[4]!) - (u - q[0]!) * q[2]! - (v - q[1]!) * q[3]! - c;
          if (out < g) g += (Math.max(out, least) - g) * own;
        }
      }
      if (plain > 0 && g < L) {
        // a fin only a few samples wide is air to the soft reading: there the measured rock stays, less its outer column,
        // and all the way down, or its top would hang in the air
        const crest = Math.min(h[k]!, h[k - 1]!, h[k + 1]!, h[k - W]!, h[k + W]!);
        const thin = Math.max(open(k, 6, crest), open(k, 6 * W, crest), open(k, 4 * W + 4, crest), open(k, 4 * W - 4, crest));
        if (thin > 0.5 && g < L && soft(u, v, crest - 4) < 0) g = Math.max(g, Math.min(crest - y + 0.2, 5 * (thin - 0.5)));
      }
      // smoothing fills a notch: never further than a sample out of the measured rock, which is what a pilot collides with
      const most = Math.max(h[k]!, h[k - Math.round(ax) - Math.round(az) * W]!) - y + 0.2;
      if (g > most) g = most;
      f = s < 1 ? (plain > L ? L : plain < -L ? -L : plain) * (1 - s) + g * s : g;
    }
    return f > L ? L : f < -L ? -L : f;
  };
  const any = (x: number, y: number, z: number): number => {
    const u = x - STRIP.x - 0.5;
    const v = z - STRIP.z - 0.5;
    const i = Math.round(u), j = Math.round(v), a = Math.floor(u), b = Math.floor(v);
    if (i < 14 || j < 14 || i > W - 15 || j > D - 15) return -L;
    const q = b * W + a;
    const fx = u - a, fz = v - b;
    return read(j * W + i, u, v, y, (h[q]! * (1 - fx) + h[q + 1]! * fx) * (1 - fz) + (h[q + W]! * (1 - fx) + h[q + W + 1]! * fx) * fz - y, -1);
  };
  return { any, at: (i: number, j: number, y: number, column: number) => read(j * W + i, i, j, y, h[j * W + i]! - y, column) };
};

/** Is a spot on the map drawn as carved rock, and not as the grid? */
export const carvedIn = (l: Lay) => (x: number, z: number): boolean => {
  const i = Math.floor(x - STRIP.x);
  const j = Math.floor(z - STRIP.z);
  return i >= 0 && j >= 0 && i < W && j < D && l.mask[j * W + i]! > 127;
};

/** One chunk as the GPU takes it. */
export interface Chunk {
  /** corner in metres */
  at: Vec3;
  lo: Vec3;
  hi: Vec3;
  /** per vertex 20 bytes: position, light; position and light one level coarser; both normals */
  v: ArrayBuffer;
  /** triangles of one metre (none away from the flight line), of two, of four: `fine` and `mid` are where the second and third start */
  i: Uint16Array;
  fine: number;
  mid: number;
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
        for (let i = a * N; i < Math.min(W, (a + 1) * N) && !any; i++) any = l.mask[j * W + i]! > 0;
      if (any) out.push([a, c]);
    }
  return out;
};

export const A = 4; // cells of apron before a chunk: its first vertices belong to a cell of four metres that the neighbour shares
export const S = N + A + 3; // lattice points along a chunk; `kept` holds a layer of them
export const B = (S - 1) / 2; // two-metre blocks along it
const f = new Float32Array(S * S * S);
const id = new Int32Array(S * S * S);
const need = new Uint8Array(S * S * S);
const whole = new Uint8Array(S * S * S);
const MOST = 40000;
const pos = new Float32Array(MOST * 3);
const nor = new Float32Array(MOST * 3);
const cell = new Int32Array(MOST);
const tri = new Int32Array(MOST * 9);
const [PAD, R] = [12, 5];
const E_ = S + 2 * PAD;
/** The lowest and highest reading within R samples, separably. */
const window_ = (l: Lay, i0: number, j0: number) => {
  const run = (pick: (a: number, b: number) => number) => {
    const a = new Float32Array(E_ * E_);
    const b = new Float32Array(E_ * E_);
    for (let q = 0; q < E_; q++)
      for (let p = 0; p < E_; p++) {
        const j = Math.min(D - 1, Math.max(0, j0 - PAD + q));
        const x = i0 - PAD + p;
        let m = l.h[j * W + Math.min(W - 1, Math.max(0, x))]!;
        for (let w = Math.max(0, x - R); w <= Math.min(W - 1, x + R); w++) m = pick(m, l.h[j * W + w]!);
        a[q * E_ + p] = m;
      }
    for (let q = R; q < E_ - R; q++)
      for (let p = 0; p < E_; p++) {
        let m = a[q * E_ + p]!;
        for (let w = -R; w <= R; w++) m = pick(m, a[(q + w) * E_ + p]!);
        b[q * E_ + p] = m;
      }
    return b;
  };
  return { lo: run((a, b) => (a < b ? a : b)), hi: run((a, b) => (a > b ? a : b)) };
};

/** Surface nets over one column of chunks. `see` is shown what each came from, before it is packed: for scripts/world/walls.ts. */
export const mesh = (l: Lay, a: number, c: number, see?: (live: number[], f: Float32Array, tri: Int32Array) => void): Chunk[] => {
  const F = carve(l);
  const { mask, deep, h } = l;
  const i0 = a * N - A, j0 = c * N - A;
  const win = window_(l, i0, j0);
  // rock below lo and air above hi, column by column, without asking
  const lo = new Float32Array(S * S).fill(NaN);
  const hi = new Float32Array(S * S);
  let bottom = 1e9, top = -1e9;
  for (let q = 0; q < S; q++)
    for (let p = 0; p < S; p++) {
      const i = i0 + p, j = j0 + q;
      if (i < 14 || j < 14 || i > W - 15 || j > D - 15 || !mask[j * W + i]) continue;
      const k = j * W + i;
      const g = q * S + p;
      lo[g] = h[k]! - 1 - L;
      hi[g] = h[k]! + 0.1 + L;
      if (deep[k]) {
        // the reading is moved out by up to four metres
        const e = (q + PAD) * E_ + p + PAD;
        const x = l.nx[k]! / 127, z = l.nz[k]! / 127;
        hi[g] = Math.max(hi[g]!, win.hi[e]! + T, win.hi[e + Math.round(5 * x) + Math.round(5 * z) * E_]! + T);
        for (let d = 0; d <= 5; d += 2.5) lo[g] = Math.min(lo[g]!, win.lo[e + Math.round(d * x) + Math.round(d * z) * E_]! - T);
      }
      bottom = Math.min(bottom, lo[g]!);
      top = Math.max(top, hi[g]!);
    }
  kept.bed.fill(-1e9);
  const out: Chunk[] = [];
  const at = (p: number, q: number, r: number) => (r * S + q) * S + p; // r up
  for (let e = Math.floor(bottom / N); e <= Math.floor(top / N); e++) {
    const y0 = e * N - A;
    const value = (p: number, q: number, r: number): number => {
      const g = q * S + p;
      const y = y0 + r;
      const m = lo[g]!;
      return m !== m ? NaN : y < m ? L : y > hi[g]! ? -L : F.at(i0 + p, j0 + q, y, g);
    };
    // every other point first; only blocks with something in them are read in full
    for (let r = 0; r < S; r += 2) for (let q = 0; q < S; q += 2) for (let p = 0; p < S; p += 2) f[at(p, q, r)] = value(p, q, r);
    need.fill(0);
    const live: number[] = [];
    for (let r = 0; r < B; r++)
      for (let q = 0; q < B; q++)
        for (let p = 0; p < B; p++) {
          const k = at(2 * p, 2 * q, 2 * r);
          let some = false, none = false;
          for (let v = 0; v < 8; v++) {
            const x = f[k + (v & 1 ? 2 : 0) + (v & 2 ? 2 * S : 0) + (v & 4 ? 2 * S * S : 0)]!;
            if (x > -L) some = true;
            if (x < L) none = true;
          }
          if (some && none) {
            live.push(k);
            for (let w = 0; w <= 2; w++) for (let v = 0; v <= 2; v++) for (let u = 0; u <= 2; u++) need[k + u + v * S + w * S * S] = 1;
          }
        }
    if (!live.length) continue;
    for (let r = 0, k = 0; r < S; r++)
      for (let q = 0; q < S; q++)
        for (let p = 0; p < S; p++, k++)
          if (p & 1 || q & 1 || r & 1) f[k] = need[k] ? value(p, q, r) : f[at(p & ~1, q & ~1, r & ~1)]!;
    // and where the surface leaves a block through a side, the block behind that side has it too
    whole.fill(0);
    for (const k of live) whole[k] = 1;
    for (let e = 0; e < live.length; e++) {
      const o = live[e]!;
      const p = o % S, q = ((o / S) | 0) % S, r = (o / (S * S)) | 0;
      for (const [d, along, u, v] of [[1, p, S, S * S], [S, q, 1, S * S], [S * S, r, 1, S]] as const)
        for (const side of [0, 1]) {
          if (side ? along + 4 > S - 1 : along < 2) continue;
          const to = o + (side ? 2 * d : -2 * d);
          if (whole[to]) continue;
          const s = o + (side ? 2 * d : 0);
          let up = 0;
          for (let a = 0; a <= 2; a++) for (let b = 0; b <= 2; b++) up += f[s + a * u + b * v]! > 0 ? 1 : 0;
          if (up === 0 || up === 9) continue;
          whole[to] = 1;
          live.push(to);
          for (let w = 0; w <= 2; w++) for (let b = 0; b <= 2; b++) for (let a = 0; a <= 2; a++) {
            const k = to + a + b * S + w * S * S;
            if (!need[k]) (need[k] = 1), (f[k] = value(k % S, ((k / S) | 0) % S, (k / (S * S)) | 0));
          }
        }
    }
    // a vertex in every cell the surface passes through, on whole units: neighbours must come to the very same means
    id.fill(-1);
    let n = 0;
    for (const o of live)
      for (let w = 0; w < 8; w++) {
        const k = o + (w & 1) + (w & 2 ? S : 0) + (w & 4 ? S * S : 0);
        const g0 = f[k]!, g1 = f[k + 1]!, g2 = f[k + S]!, g3 = f[k + S + 1]!;
        const u = k + S * S;
        const g4 = f[u]!, g5 = f[u + 1]!, g6 = f[u + S]!, g7 = f[u + S + 1]!;
        const up = +(g0 > 0) + +(g1 > 0) + +(g2 > 0) + +(g3 > 0) + +(g4 > 0) + +(g5 > 0) + +(g6 > 0) + +(g7 > 0);
        const all = g0 + g1 + g2 + g3 + g4 + g5 + g6 + g7;
        if (up === 0 || up === 8 || all !== all || n >= MOST) continue;
        let x = 0, y = 0, z = 0, m = 0;
        if (g0 > 0 !== g1 > 0) (x += g0 / (g0 - g1)), m++;
        if (g2 > 0 !== g3 > 0) (x += g2 / (g2 - g3)), z++, m++;
        if (g4 > 0 !== g5 > 0) (x += g4 / (g4 - g5)), y++, m++;
        if (g6 > 0 !== g7 > 0) (x += g6 / (g6 - g7)), z++, y++, m++;
        if (g0 > 0 !== g2 > 0) (z += g0 / (g0 - g2)), m++;
        if (g1 > 0 !== g3 > 0) (z += g1 / (g1 - g3)), x++, m++;
        if (g4 > 0 !== g6 > 0) (z += g4 / (g4 - g6)), y++, m++;
        if (g5 > 0 !== g7 > 0) (z += g5 / (g5 - g7)), x++, y++, m++;
        if (g0 > 0 !== g4 > 0) (y += g0 / (g0 - g4)), m++;
        if (g1 > 0 !== g5 > 0) (y += g1 / (g1 - g5)), x++, m++;
        if (g2 > 0 !== g6 > 0) (y += g2 / (g2 - g6)), z++, m++;
        if (g3 > 0 !== g7 > 0) (y += g3 / (g3 - g7)), x++, z++, m++;
        const gx = g0 + g2 + g4 + g6 - g1 - g3 - g5 - g7;
        const gz = g0 + g1 + g4 + g5 - g2 - g3 - g6 - g7;
        const gy = g0 + g1 + g2 + g3 - g4 - g5 - g6 - g7;
        const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
        const r = (k / (S * S)) | 0;
        const q = ((k / S) | 0) % S;
        const p = k % S;
        id[k] = n;
        pos[n * 3] = p - A + Math.round((x / m) * UNIT) / UNIT;
        pos[n * 3 + 1] = r - A + Math.round((y / m) * UNIT) / UNIT;
        pos[n * 3 + 2] = q - A + Math.round((z / m) * UNIT) / UNIT;
        nor[n * 3] = gx / len;
        nor[n * 3 + 1] = gy / len;
        nor[n * 3 + 2] = gz / len;
        cell[n++] = o;
      }
    // four cells round every edge that crosses the surface; the chunk owns the edges that start inside it
    let t = 0;
    const far2 = (m: number, k: number) => (pos[m * 3]! - pos[k * 3]!) ** 2 + (pos[m * 3 + 1]! - pos[k * 3 + 1]!) ** 2 + (pos[m * 3 + 2]! - pos[k * 3 + 2]!) ** 2;
    const quad = (k: number, da: number, db: number, flip: boolean) => {
      const A = id[k - da - db]!, C = id[k]!;
      let P = id[k - db]!, Q = id[k - da]!;
      if (A < 0 || P < 0 || C < 0 || Q < 0 || t > MOST * 9 - 6) return;
      if (flip) [P, Q] = [Q, P];
      // split along the shorter diagonal: ledges keep their edges
      if (far2(A, C) < far2(P, Q)) (tri[t++] = A), (tri[t++] = P), (tri[t++] = C), (tri[t++] = A), (tri[t++] = C), (tri[t++] = Q);
      else (tri[t++] = A), (tri[t++] = P), (tri[t++] = Q), (tri[t++] = P), (tri[t++] = C), (tri[t++] = Q);
    };
    for (const o of live)
      for (let w = 0; w < 8; w++) {
        const k = o + (w & 1) + (w & 2 ? S : 0) + (w & 4 ? S * S : 0);
        const s = f[k]!;
        const p = k % S;
        if (s !== s || p < A || p >= N + A || k < A * S * S || k >= (N + A) * S * S) continue;
        const q = ((k / S) | 0) % S;
        if (q < A || q >= N + A) continue;
        const x = f[k + 1]!, z = f[k + S]!, y = f[k + S * S]!;
        if (x === x && s > 0 !== x > 0) quad(k, S, S * S, s > 0);
        if (z === z && s > 0 !== z > 0) quad(k, S * S, 1, s > 0);
        if (y === y && s > 0 !== y > 0) quad(k, 1, S, s > 0);
      }
    t = swept(n, t);
    if (t) see?.(live, f, tri.slice(0, t));
    if (t) out.push(pack(l, F.any, [STRIP.x + i0 + A + 0.5, y0 + A, STRIP.z + j0 + A + 0.5], n, t));
  }
  return out;
};

const root = new Int32Array(MOST);
const size = new Int32Array(MOST);
const loose = new Uint8Array(MOST);
/** Takes away the crumbs: closed bits of a few metres hanging in the air or shut in the rock. Those that reach the edge of the chunk stay, the neighbour draws them too. */
const swept = (n: number, tris: number): number => {
  for (let v = 0; v < n; v++) (root[v] = v), (size[v] = 0), (loose[v] = 1);
  const top = (v: number): number => {
    while (root[v] !== v) v = root[v] = root[root[v]!]!;
    return v;
  };
  for (let t = 0; t < tris; t += 3) {
    const a = top(tri[t]!);
    root[top(tri[t + 1]!)] = a;
    root[top(tri[t + 2]!)] = a;
  }
  for (let v = 0; v < n; v++) {
    const a = top(v);
    size[a]!++;
    for (let d = 0; d < 3; d++) if (pos[v * 3 + d]! < 1 || pos[v * 3 + d]! > N - 1) loose[a] = 0;
  }
  let to = 0;
  for (let t = 0; t < tris; t += 3) {
    const a = top(tri[t]!);
    if (loose[a] && size[a]! < 60) continue;
    for (let q = 0; q < 3; q++) tri[to++] = tri[t + q]!;
  }
  return to;
};

const TAN = SUN[1] / Math.hypot(SUN[0], SUN[2]);
const [SX, SZ_] = [SUN[0] / Math.hypot(SUN[0], SUN[2]), SUN[2] / Math.hypot(SUN[0], SUN[2])];
/** How much of the sun gets past the heights further off. */
const sunAt = (l: Lay, x: number, y: number, z: number): number => {
  let sh = 1;
  for (let t = 7; t < 2500 && sh > 0; t += Math.max(2, t * 0.08)) {
    const px = x + SX * t, pz = z + SZ_ * t;
    const y1 = y + t * TAN;
    if (y1 > 3500) break;
    const i = Math.round(px - STRIP.x - 0.5), j = Math.round(pz - STRIP.z - 0.5);
    let g: number;
    if (i >= 0 && j >= 0 && i < W && j < D) g = l.h[j * W + i]!;
    else {
      const a = Math.floor((px + SIZE / 2) / 8), b = Math.floor((pz + SIZE / 2) / 8);
      if (a < 0 || b < 0 || a > 1023 || b > 1023) break;
      g = l.wide[b * 1024 + a]!;
    }
    const s = 0.5 + (y1 - g) / (t * 0.022 + 1.5);
    if (s < sh) sh = s;
  }
  return sh < 0 ? 0 : sh;
};

const light = new Float32Array(MOST * 2);
const sums = new Float32Array(B * B * B * 9);
const used = new Int32Array(MOST);
const settled = new Float32Array(MOST);
const first = new Int32Array(B * B * B);
const H = (B + 1) >> 1; // four-metre cells along it
const sums4 = new Float32Array(H * H * H * 9);
const first4 = new Int32Array(H * H * H);
const four = (c: number) => (((c / (B * B)) | 0) >> 1) * H * H + ((((c / B) | 0) % B) >> 1) * H + ((c % B) >> 1);
/** Drop what the chunk does not use, add light and the coarser level, and squeeze it all into bytes. */
const pack = (l: Lay, F: (x: number, y: number, z: number) => number, at: Vec3, n: number, tris: number): Chunk => {
  // the volume near a point: from the lattice where it reaches, or worked out afresh
  const rock = (x: number, y: number, z: number): number => {
    const a = x + A, b = y + A, c = z + A;
    if (a < 0 || b < 0 || c < 0 || a >= S - 1 || b >= S - 1 || c >= S - 1) return F(at[0] + x, at[1] + y, at[2] + z);
    const p = a | 0, r = b | 0, q = c | 0;
    const u = a - p, w = b - r, v = c - q;
    const k = (r * S + q) * S + p;
    const lower = (f[k]! * (1 - u) + f[k + 1]! * u) * (1 - v) + (f[k + S]! * (1 - u) + f[k + S + 1]! * u) * v;
    const m = k + S * S;
    const g = lower * (1 - w) + ((f[m]! * (1 - u) + f[m + 1]! * u) * (1 - v) + (f[m + S]! * (1 - u) + f[m + S + 1]! * u) * v) * w;
    return g === g ? g : -L;
  };
  // coarse cells first: every fine vertex in them counts, also those only the neighbour draws
  sums.fill(0);
  const block = (v: number) => {
    const o = cell[v]!;
    return ((((o / (S * S)) | 0) >> 1) * B + ((((o / S) | 0) % S) >> 1)) * B + ((o % S) >> 1);
  };
  const touched: number[] = [];
  let was = -1;
  let wide = 0;
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3]!, y = pos[v * 3 + 1]!, z = pos[v * 3 + 2]!, a = nor[v * 3]!, b = nor[v * 3 + 1]!, c = nor[v * 3 + 2]!;
    const k = (cell[v] = block(v));
    // the vertices of a coarse cell come one after another; the far horizon is the same for all of them
    if (k !== was) (was = k), (wide = sunAt(l, at[0] + x + a, at[1] + y + b, at[2] + z + c));
    let sh = wide;
    if (a * SUN[0] + b * SUN[1] + c * SUN[2] < -0.2) sh = 0;
    for (let i = 0; i < 4 && sh > 0; i++) {
      const t = REACHES[i]!;
      sh = Math.min(sh, 0.62 - rock(x + a * 0.5 + SUN[0] * t, y + b * 0.5 + SUN[1] * t, z + c * 0.5 + SUN[2] * t) / (0.8 + t * 0.35));
    }
    sh = Math.max(0, sh);
    light[v * 2] = sh * sh * (3 - 2 * sh);
    // open to the sky: how much rock stands round the place, felt for a few metres out in front of it
    let shut = 0;
    const tx = -c, tz = a; // along the wall
    for (let i = 0; i < 6; i++) {
      const out = FEEL[i * 3]!, up = FEEL[i * 3 + 1]!, side = FEEL[i * 3 + 2]!;
      shut += smoothstep(-1.5, 1.2, rock(x + a * out + tx * side, y + b * out + up, z + c * out + tz * side));
    }
    light[v * 2 + 1] = 1 - shut / 6;
    const s = k * 9;
    if (!sums[s + 8]) touched.push(k);
    for (let i = 0; i < 3; i++) (sums[s + i]! += pos[v * 3 + i]!), (sums[s + 3 + i]! += nor[v * 3 + i]!);
    sums[s + 6]! += light[v * 2]!;
    sums[s + 7]! += light[v * 2 + 1]!;
    sums[s + 8]!++;
  }
  // away from the flight line the fine surface lies on the coarse one from the start, and is not kept where all of it does
  const gw = Math.ceil(W / 8);
  const gone = (v: number) => {
    const a = (at[0] + pos[v * 3]! - STRIP.x) / 8 - 0.5, b = (at[2] + pos[v * 3 + 2]! - STRIP.z) / 8 - 0.5;
    const i = Math.floor(a), j = Math.floor(b);
    const u = a - i, w = b - j;
    const k = j * gw + i;
    return smoothstep(...COARSE, (l.aside[k]! * (1 - u) + l.aside[k + 1]! * u) * (1 - w) + (l.aside[k + gw]! * (1 - u) + l.aside[k + gw + 1]! * u) * w);
  };
  let fine = false;
  for (let v = 0; v < n; v++) {
    const g = (settled[v] = gone(v));
    if (g < 1) fine = true;
  }
  // cells of four metres, from those of two
  sums4.fill(0);
  for (const c of touched) {
    const s = four(c) * 9;
    for (let i = 0; i < 9; i++) sums4[s + i]! += sums[c * 9 + i]!;
  }
  // the fine surface keeps its own vertices; the coarser two share one for every cell of two metres
  used.fill(-1, 0, n);
  first.fill(-1);
  first4.fill(-1);
  const own: number[] = [];
  const cells: number[] = [];
  const i1: number[] = [];
  const i2: number[] = [];
  const i4: number[] = [];
  if (fine)
    for (let t = 0; t < tris; t++) {
      const v = tri[t]!;
      if (used[v]! < 0) (used[v] = own.length), own.push(v);
      i1.push(used[v]!);
    }
  for (let t = 0; t < tris; t += 3) {
    const p = cell[tri[t]!]!, q = cell[tri[t + 1]!]!, r = cell[tri[t + 2]!]!;
    if (p === q || q === r || p === r) continue;
    for (const c of [p, q, r]) {
      if (first[c]! < 0) (first[c] = own.length + cells.length), cells.push(c);
      i2.push(first[c]!);
    }
    const P = four(p), Q = four(q), R = four(r);
    if (P === Q || Q === R || P === R) continue;
    for (const c of [p, q, r]) {
      const w = four(c);
      if (first4[w]! < 0) first4[w] = first[c]!;
      i4.push(first4[w]!);
    }
  }
  const count = own.length + cells.length;
  const buf = new ArrayBuffer(count * STRIDE);
  const s16 = new Int16Array(buf);
  const s8 = new Int8Array(buf);
  const u8 = new Uint8Array(buf);
  const lo: Vec3 = [1e9, 1e9, 1e9];
  const hi: Vec3 = [-1e9, -1e9, -1e9];
  const oct = (x: number, y: number, z: number, o: number) => {
    const s = 127 / (Math.abs(x) + Math.abs(y) + Math.abs(z) || 1);
    const a = x * s, b = z * s;
    s8[o] = Math.round(y >= 0 ? a : (127 - Math.abs(b)) * (a < 0 ? -1 : 1));
    s8[o + 1] = Math.round(y >= 0 ? b : (127 - Math.abs(a)) * (b < 0 ? -1 : 1));
  };
  /** a cell's mean as position (`o` 0) or as where that will slide to (1) */
  const mean = (k: number, o: number, of: Float32Array, s: number) => {
    const w = of[s + 8]!;
    for (let a = 0; a < 3; a++) {
      const q = of[s + a]! / w;
      s16[k * 10 + o * 4 + a] = Math.round(q * UNIT);
      lo[a] = Math.min(lo[a]!, at[a]! + q);
      hi[a] = Math.max(hi[a]!, at[a]! + q);
    }
    u8[k * STRIDE + o * 8 + 6] = Math.round((of[s + 6]! / w) * 255);
    u8[k * STRIDE + o * 8 + 7] = Math.round((of[s + 7]! / w) * 255);
    oct(of[s + 3]!, of[s + 4]!, of[s + 5]!, k * STRIDE + 16 + o * 2);
  };
  own.forEach((v, k) => {
    const s = cell[v]! * 9;
    mean(k, 1, sums, s);
    const w = sums[s + 8]!;
    const g = settled[v]!;
    const l = Math.hypot(sums[s + 3]!, sums[s + 4]!, sums[s + 5]!) || 1;
    const turn = (a: number) => nor[v * 3 + a]! + (sums[s + 3 + a]! / l - nor[v * 3 + a]!) * g;
    for (let a = 0; a < 3; a++) {
      const p = pos[v * 3 + a]! + (sums[s + a]! / w - pos[v * 3 + a]!) * g;
      s16[k * 10 + a] = Math.round(p * UNIT);
      lo[a] = Math.min(lo[a]!, at[a]! + p);
      hi[a] = Math.max(hi[a]!, at[a]! + p);
    }
    for (let a = 0; a < 2; a++) u8[k * STRIDE + 6 + a] = Math.round((light[v * 2 + a]! + (sums[s + 6 + a]! / w - light[v * 2 + a]!) * g) * 255);
    oct(turn(0), turn(1), turn(2), k * STRIDE + 16);
  });
  cells.forEach((c, k) => (mean(own.length + k, 0, sums, c * 9), mean(own.length + k, 1, sums4, four(c) * 9)));
  const i = new Uint16Array(i1.length + i2.length + i4.length);
  i.set(i1);
  i.set(i2, i1.length);
  i.set(i4, i1.length + i2.length);
  return { at, lo, hi, v: buf, i, fine: i1.length, mid: i1.length + i2.length };
};
const FEEL = [1.4, 0.6, 0, 2, 2.6, 0, 1.6, 1, 2.4, 1.6, 1, -2.4, 3, 3.6, 0, 1.8, -1.6, 0];
const REACHES = [1.2, 2.4, 4, 6];
