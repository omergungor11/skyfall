// The wood: where every tree stands, the shade it throws, and which of them are worth drawing from a given place.
// Nothing here touches the graphics card, so any of it may run in a worker.

import { fbm, rng } from "../math/noise";
import { mix, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { couloir, EDGE_X, heightAt, normalAt, SIZE } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { Chalets } from "./chalets";
import { inStream } from "./water";

/** Kinds of tree: the same branches, shaped and coloured by the shader. */
export const SPRUCE = 0, FIR = 1, LARCH = 2, BROADLEAF = 3, SNAG = 4;
/** Numbers a tree is held in: foot, height, a draw of its own, kind. */
export const TREE = 6;
const HALF = SIZE / 2 - 100;

/** Every tree on the mountain, in the order they are planted: the same for every level, because they are solid. */
export const plant = (t: Terrain, colour: (x: number, z: number) => readonly [number, number, number], land: Vec3): Float64Array => {
  const rand = rng(4);
  const out: number[] = [];
  const step = 7.5;
  for (let z = -HALF; z < HALF; z += step)
    for (let x = -HALF; x < HALF; x += step) {
      const px = x + (rand() - 0.5) * step * 1.7;
      const pz = z + (rand() - 0.5) * step * 1.7;
      const keep = rand();
      const size = rand();
      const pick = rand();
      // a tree stands wherever the photograph shows dark green; asked first, for it is the cheapest question and turns most away
      const c = colour(px, pz);
      const r = c[0], g = c[1], b = c[2];
      const lum = 0.3 * r + 0.55 * g + 0.15 * b;
      const dense = smoothstep(0.1, 0.045, lum);
      // at the edge of the wood, where the photograph is only half dark, young growth and bushes
      const edge = keep > dense;
      if (g < Math.max(r, b) * 1.02 || (edge && (lum > 0.13 || keep > dense + 0.08))) continue;
      const h = heightAt(t, px, pz);
      if (h > 1350) continue;
      // small clearings: thinned to nothing in the middle, young trees round it
      const glade = smoothstep(0.2, 0.36, fbm(px / 55 + 7.3, pz / 55 - 2.1, 3));
      if (glade > 0.9 && pick > 0.05) continue;
      if (normalAt(t, px, pz, 5)[1] < 0.6) continue;
      const s = px - EDGE_X;
      if (s > 0 && s < 2300 && Math.abs(pz - couloir(s)) < 13) continue;
      if (Math.hypot(px - land[0], pz - land[2]) < 24 || Chalets.blocks(px, pz) || inStream(px, pz)) continue;
      const stand = fbm(px / 85 - 4.7, pz / 85 + 9.2, 3);
      const age = Math.min(1, Math.max(0, 0.55 + stand * 0.9 + (size - 0.5) * 0.9));
      let tall = mix(7, 27, age) * mix(1, 0.3, glade) * mix(1, 0.5, smoothstep(700, 1300, h));
      // broadleaf keeps to the warm valley floor and the water, larch takes the higher slopes in patches
      const mixed = fbm(px / 110 + 21, pz / 110 - 13, 3);
      const warm = smoothstep(330, 180, h + 90 * stand);
      const wet = h < 300 && inStream(px, pz, 26);
      const k = rand();
      let kind = k < 0.28 ? FIR : SPRUCE;
      if (rand() < warm * smoothstep(-0.08, 0.18, mixed) * 0.85 + (wet ? 0.45 : 0)) kind = BROADLEAF;
      else if (h > 230 && rand() < 0.03 + 0.75 * smoothstep(0.08, 0.3, fbm(px / 160 - 31, pz / 160 + 5, 3))) kind = LARCH;
      if (rand() < (h > 800 ? 0.05 : 0.014)) kind = SNAG;
      if (kind === BROADLEAF) tall *= 0.66;
      if (edge) (tall = 1.6 + 5 * size * size), (kind = pick < 0.6 ? BROADLEAF : kind === SNAG ? SPRUCE : kind);
      out.push(px, h - 0.3, pz, tall, rand(), kind);
    }
  return Float64Array.from(out);
};

/** Where trees keep the sun off the ground: `n` by `n` bytes over the whole map. */
export const shadeOf = (trees: Float64Array, sun: Vec3, n: number): Uint8Array => {
  const c = SIZE / n;
  const d = new Uint8Array(n * n);
  const [sx, sy, sz] = sun;
  for (let k = 0; k < trees.length; k += TREE) {
    const size = trees[k + 3]!;
    const kind = trees[k + 5]!;
    // a cone's shadow is a triangle: discs that shrink along it
    for (let q = 0; q < 6; q++) {
      const y = (q / 6) * size;
      const x = (trees[k]! - (sx / sy) * y + SIZE / 2) / c - 0.5;
      const z = (trees[k + 2]! - (sz / sy) * y + SIZE / 2) / c - 0.5;
      const spread = kind === BROADLEAF ? (q === 0 ? 0 : 0.36 * Math.sin((q / 6) * 3.14)) : (kind === SNAG ? 0.04 : kind === FIR ? 0.13 : 0.19) * (1 - q / 6);
      const rad = (spread * size) / c + 0.35;
      const [i0, i1] = [Math.max(0, Math.ceil(x - rad - 0.7)), Math.min(n - 1, x + rad + 0.7)];
      for (let j = Math.max(0, Math.ceil(z - rad - 0.7)); j <= Math.min(n - 1, z + rad + 0.7); j++)
        for (let i = i0; i <= i1; i++) {
          const v = 255 * Math.min(1, Math.max(0, rad + 0.5 - Math.sqrt((i - x) * (i - x) + (j - z) * (j - z))));
          const o = j * n + i;
          if (v > d[o]!) d[o] = v;
        }
    }
  }
  return d;
};

const CHUNK = 128;
/** One number holds a tree's kind and its place in the buffer; both stay exact in a float. */
export const KIND = 1 << 20;
/** How far a tree of a unit height reaches from its foot, sideways and up, leaning in the wind. */
const WIDE = 0.55, HIGH = 1.1;
/** A tree changes its shape over this last share of a distance: up to SWAP the next shape grows inside it, then it shrinks away itself. */
export const FADE = 0.84, SWAP = 0.92;

/** Metres (of an ordinary lens) to which a tree is drawn with all its branches, with fewer, as crossed cards; past `lone` one card has to do. */
export interface Reach { near: number; mid: number; lone: number; gone: number }
/** Trees that lie together in the buffer, `d` metres away at the nearest. */
export interface Run { first: number; n: number; d: number }
/** A square of the wood with everything in it, and the four it is made of. */
interface Plot extends Run { lo: Vec3; hi: Vec3; kids: Plot[] }

/** Joins neighbours, and then across the smallest gaps, until no more than `most` are left: a few trees too many cost less than a draw call. */
export const join = (runs: Run[], most: number): Run[] => {
  const gap = (i: number) => runs[i]!.first - runs[i - 1]!.first - runs[i - 1]!.n;
  let limit = 0;
  if (runs.length > most) limit = Math.max(0, runs.slice(1).map((_, i) => gap(i + 1)).sort((a, b) => a - b)[runs.length - most - 1]!);
  const out: Run[] = [];
  runs.forEach((r, i) => {
    const last = out.at(-1);
    if (last && gap(i) <= limit) (last.n = r.first + r.n - last.first), (last.d = Math.min(last.d, r.d));
    else out.push({ first: r.first, n: r.n, d: r.d });
  });
  return out;
};

/** All trees in one buffer, sorted so that a square of the wood is one stretch of it, and what of them a camera needs. */
export class Stand {
  /** as the graphics card holds them: foot, height, draw, kind and place */
  readonly data: Float32Array<ArrayBuffer>;
  readonly total: number;
  private root: Plot | null;
  /** chosen by `look`: trees near by, copied out one by one, and stretches of cards */
  near = { data: new Float32Array(TREE * 256), n: 0 };
  mid = { data: new Float32Array(TREE * 1024), n: 0 };
  cards: Run[] = [];
  lone: Run[] = [];
  private close: Plot[] = [];
  private planes = new Float64Array(20);

  constructor(trees: Float64Array, private reach: Reach) {
    const n = (this.total = trees.length / TREE);
    // along a Z-shaped curve through the squares, so that neighbours in the wood are neighbours in the buffer
    const at = (i: number) => {
      const a = Math.floor((trees[i * TREE]! + SIZE / 2) / CHUNK);
      const b = Math.floor((trees[i * TREE + 2]! + SIZE / 2) / CHUNK);
      let k = 0;
      for (let q = 0; q < 6; q++) k |= (((a >> q) & 1) << (2 * q)) | (((b >> q) & 1) << (2 * q + 1));
      return k;
    };
    const cells = 4 ** 6;
    const start = new Uint32Array(cells + 1);
    const cell = new Uint16Array(n);
    for (let i = 0; i < n; i++) start[(cell[i] = at(i)) + 1]!++;
    for (let k = 0; k < cells; k++) start[k + 1]! += start[k]!;
    const next = start.slice();
    this.data = new Float32Array(n * TREE);
    for (let i = 0; i < n; i++) {
      const to = next[cell[i]!]!++;
      for (let q = 0; q < 5; q++) this.data[to * TREE + q] = trees[i * TREE + q]!;
      this.data[to * TREE + 5] = trees[i * TREE + 5]! * KIND + to;
    }
    const plot = (k0: number, span: number): Plot | null => {
      const first = start[k0]!;
      const count = start[k0 + span]! - first;
      if (!count) return null;
      const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
      const kids: Plot[] = [];
      if (span > 1)
        for (let q = 0; q < 4; q++) {
          const kid = plot(k0 + (q * span) / 4, span / 4);
          if (!kid) continue;
          kids.push(kid);
          for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a]!, kid.lo[a]!)), (hi[a] = Math.max(hi[a]!, kid.hi[a]!));
        }
      else
        for (let i = first; i < first + count; i++) {
          const o = i * TREE, s = this.data[o + 3]!;
          for (let a = 0; a < 3; a++) {
            const v = this.data[o + a]!;
            lo[a] = Math.min(lo[a]!, v - s * (a === 1 ? 0.05 : WIDE));
            hi[a] = Math.max(hi[a]!, v + s * (a === 1 ? HIGH : WIDE));
          }
        }
      return { first, n: count, d: 0, lo, hi, kids };
    };
    this.root = plot(0, cells);
  }

  /** What is worth drawing for this camera, nearest first: near trees hide the rest. No more than `most` stretches of cards. */
  look(vp: ArrayLike<number>, cam: Vec3, zoom: number, most = 32) {
    for (let k = 0; k < 4; k++) {
      const p = this.planes, s = k & 1 ? -1 : 1, r = k >> 1;
      for (let q = 0; q < 4; q++) p[k * 5 + q] = vp[3 + 4 * q]! + s * vp[r + 4 * q]!;
      p[k * 5 + 4] = Math.hypot(p[k * 5]!, p[k * 5 + 1]!, p[k * 5 + 2]!);
    }
    this.cards = [];
    this.lone = [];
    this.close = [];
    this.near.n = this.mid.n = 0;
    if (this.root) this.walk(this.root, cam, zoom);
    // both kinds of card share the allowance
    const both = this.cards.length + this.lone.length;
    const some = both > most ? Math.min(most - 1, Math.max(this.lone.length ? 1 : most, Math.round((most * this.cards.length) / both))) : this.cards.length;
    const byDistance = (a: Run, b: Run) => a.d - b.d;
    this.cards = join(this.cards, Math.max(1, some)).sort(byDistance);
    this.lone = join(this.lone, Math.max(1, most - some)).sort(byDistance);
    for (const p of this.close.sort(byDistance)) this.pick(p, cam, zoom);
  }

  private walk(p: Plot, cam: Vec3, zoom: number) {
    const x0 = p.lo[0] - cam[0], y0 = p.lo[1] - cam[1], z0 = p.lo[2] - cam[2];
    const x1 = p.hi[0] - cam[0], y1 = p.hi[1] - cam[1], z1 = p.hi[2] - cam[2];
    const { near, mid, lone, gone } = this.reach;
    const d = Math.hypot(Math.max(0, x0, -x1), Math.max(0, y0, -y1), Math.max(0, z0, -z1)) / zoom;
    if (d >= gone) return;
    let whole = true;
    const P = this.planes;
    for (let k = 0; k < 20; k += 5) {
      const a = P[k]!, b = P[k + 1]!, c = P[k + 2]!, e = P[k + 3]!;
      if (a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z1 : z0) + e <= 0) return;
      whole &&= a * (a > 0 ? x0 : x1) + b * (b > 0 ? y0 : y1) + c * (c > 0 ? z0 : z1) + e > 0;
    }
    const end = Math.hypot(Math.max(-x0, x1), Math.max(-y0, y1), Math.max(-z0, z1)) / zoom;
    const closer = Math.max(near, mid);
    if (p.kids.length && !(whole && d >= closer && end <= gone && (d >= lone || end <= lone))) {
      for (const k of p.kids) this.walk(k, cam, zoom);
      return;
    }
    if (d < closer) (p.d = d), this.close.push(p);
    if (end > mid * FADE) (d >= lone ? this.lone : this.cards).push({ first: p.first, n: p.n, d });
  }

  /** Trees of a square that are near enough for branches, each by its own distance. */
  private pick(p: Plot, cam: Vec3, zoom: number) {
    const D = this.data, P = this.planes;
    const { near, mid } = this.reach;
    const [n2, f2, m2] = [(near * zoom) ** 2, (near * FADE * zoom) ** 2, (mid * zoom) ** 2];
    trees: for (let o = p.first * TREE; o < (p.first + p.n) * TREE; o += TREE) {
      const s = D[o + 3]!, x = D[o]! - cam[0], y = D[o + 1]! - cam[1], z = D[o + 2]! - cam[2];
      const d2 = x * x + y * y + z * z;
      if (d2 >= m2 && d2 >= n2) continue;
      for (let k = 0; k < 20; k += 5) if (P[k]! * x + P[k + 1]! * (y + s * 0.5) + P[k + 2]! * z + P[k + 3]! < -0.8 * s * P[k + 4]!) continue trees;
      if (d2 < n2) take(this.near, D, o);
      if (d2 < m2 && d2 >= f2) take(this.mid, D, o);
    }
  }
}

const take = (to: { data: Float32Array; n: number }, from: Float32Array, o: number) => {
  if ((to.n + 1) * TREE > to.data.length) {
    const more = new Float32Array(to.data.length * 2);
    more.set(to.data);
    to.data = more;
  }
  const at = to.n++ * TREE;
  for (let q = 0; q < TREE; q++) to.data[at + q] = from[o + q]!;
};
