import { crosses, near, NEAREST, T } from "./hit";
import { carve, carvedIn, N, STRIDE, UNIT } from "../world/cliff";
import type { Chunk, Lay } from "../world/cliff";
import { STRIP } from "../world/terrain";
import type { Vec3 } from "../math/vec";

// The carved walls for whoever flies at them: the very triangles that are drawn, found by where they lie. Everything here
// answers only where carved rock has taken the place of the grid; the rest of the ground is heightAt's.

/** Edge of a box of triangles, metres, and how many go along a chunk with its overhang on either side. */
const CELL = 4;
const E = N / CELL + 2;
/** Chunks laid out at a time. */
const KEEP = 60;
/** Metres in rock, by the volume, where nothing can be right any more. */
const LOST = 0.9;

/** What is kept of a chunk: its finest triangles and their corners. The rest was only for drawing, five times as much. */
interface Kept { at: Vec3; p: Int16Array; i: Uint16Array }
interface Laid {
  /** triangles, a box at a time, as in hit.ts: corners, middle, radius */
  t: Float32Array;
  start: Int32Array;
  /** middle of what lies in each box */
  mid: Float32Array;
  /** the furthest any triangle reaches from its middle */
  r: number;
}
/** The nearest carved rock: how far, the way there, which way its face looks; and the nearest beside the way ahead. */
export interface Found { d: number; to: Vec3; n: Vec3; left: number; right: number }

const key = (a: number, e: number, c: number) => (a * 256 + e) * 256 + c;

export class Walls {
  /** is this spot on the map drawn as carved rock? */
  readonly carved: (x: number, z: number) => boolean;
  private volume: ReturnType<typeof carve>;
  private chunks = new Map<number, Kept>();
  private laid = new Map<number, Laid>();
  /** columns that hold any */
  private columns = new Set<number>();

  constructor(lay: Lay, chunks: readonly Chunk[]) {
    this.carved = carvedIn(lay);
    this.volume = carve(lay);
    for (const k of chunks) {
      const [a, e, c] = [Math.round((k.at[0] - STRIP.x - 0.5) / N), Math.round(k.at[1] / N), Math.round((k.at[2] - STRIP.z - 0.5) / N)];
      const i = k.fine ? k.i.slice(0, k.fine) : k.i.slice(0, k.mid);
      const v = new Int16Array(k.v);
      const p = new Int16Array((i.reduce((m, q) => Math.max(m, q), -1) + 1) * 3);
      for (let q = 0; q < p.length / 3; q++) for (let d = 0; d < 3; d++) p[q * 3 + d] = v[q * (STRIDE / 2) + d]!;
      this.chunks.set(key(a, e, c), { at: k.at, p, i });
      this.columns.add(key(a, 0, c));
    }
  }

  /** Above zero inside the rock, about metres: read at the corners of a cell, as the triangles were made. */
  rock(x: number, y: number, z: number): number {
    const u = x - STRIP.x - 0.5, w = z - STRIP.z - 0.5;
    const [i, j, k] = [Math.floor(u), Math.floor(w), Math.floor(y)];
    let sum = 0;
    for (let q = 0; q < 8; q++) {
      const [a, b, c] = [q & 1, (q >> 1) & 1, q >> 2];
      sum += this.volume.at(i + a, j + b, k + c, -1) * (a ? u - i : 1 - u + i) * (b ? w - j : 1 - w + j) * (c ? y - k : 1 - y + k);
    }
    return sum;
  }
  /** The same yes or no, for less in the open: `guess` and one reading at the very place, or all eight if either says rock. */
  within(p: Vec3, guess: boolean): boolean {
    return (guess || this.volume.any(...p) > 0) && this.rock(...p) > 0;
  }

  /** Is there carved rock within a few dozen metres on the map? */
  around(x: number, z: number, r: number): boolean {
    const [u, v] = [x - STRIP.x - 0.5, z - STRIP.z - 0.5];
    for (let a = Math.floor((u - r) / N); a <= Math.floor((u + r) / N); a++)
      for (let c = Math.floor((v - r) / N); c <= Math.floor((v + r) / N); c++) if (this.columns.has(key(a, 0, c))) return true;
    return false;
  }

  /** The finest triangles of a chunk, sorted into boxes on first approach. */
  private open(k: number): Laid | null {
    const known = this.laid.get(k);
    if (known) return known;
    const c = this.chunks.get(k);
    if (!c) return null;
    const p = c.p;
    const n = c.i.length / 3;
    const box = new Int32Array(n).fill(-1);
    const start = new Int32Array(E * E * E + 1);
    const cell = (v: number) => Math.min(E - 1, Math.max(0, Math.floor(v / UNIT / CELL) + 1));
    for (let i = 0; i < n; i++) {
      const [a, b, d] = [c.i[i * 3]! * 3, c.i[i * 3 + 1]! * 3, c.i[i * 3 + 2]! * 3];
      const e = (q: number, o: number) => p[q + o]! - p[a + o]!;
      // slivers without any area have nothing to say that their neighbours do not
      if (e(b, 1) * e(d, 2) === e(b, 2) * e(d, 1) && e(b, 2) * e(d, 0) === e(b, 0) * e(d, 2) && e(b, 0) * e(d, 1) === e(b, 1) * e(d, 0)) continue;
      const at = (o: number) => cell((p[a + o]! + p[b + o]! + p[d + o]!) / 3);
      box[i] = (at(1) * E + at(2)) * E + at(0);
      start[box[i]! + 1]!++;
    }
    for (let i = 0; i < E * E * E; i++) start[i + 1]! += start[i]!;
    const next = start.slice();
    const t = new Float32Array(start[E * E * E]! * T);
    const mid = new Float32Array(E * E * E * 3);
    let r = 0;
    for (let i = 0; i < n; i++) {
      if (box[i]! < 0) continue;
      const o = next[box[i]!]!++ * T;
      for (let q = 0; q < 3; q++) {
        const v = c.i[i * 3 + q]! * 3;
        for (let d = 0; d < 3; d++) {
          const x = c.at[d]! + p[v + d]! / UNIT;
          t[o + q * 3 + d] = x;
          t[o + 9 + d]! += x / 3;
        }
      }
      let far = 0;
      for (let q = 0; q < 3; q++) far = Math.max(far, Math.hypot(t[o + q * 3]! - t[o + 9]!, t[o + q * 3 + 1]! - t[o + 10]!, t[o + q * 3 + 2]! - t[o + 11]!));
      t[o + 12] = far;
      r = Math.max(r, far);
      for (let d = 0; d < 3; d++) mid[box[i]! * 3 + d]! += t[o + 9 + d]! / (start[box[i]! + 1]! - start[box[i]!]!);
    }
    const out = { t, start, mid, r };
    this.laid.set(k, out);
    if (this.laid.size > KEEP) this.laid.delete(this.laid.keys().next().value!);
    return out;
  }

  /** Calls back for every box of triangles that may come within r of a point: least distance squared, chunk, box. */
  private boxes(x: number, y: number, z: number, r: number, see: (d2: number, k: Laid, b: number) => boolean | void) {
    const u = x - STRIP.x - 0.5, w = z - STRIP.z - 0.5;
    const more = 2; // no triangle hangs further out of its chunk
    const far = r + more;
    for (let e = Math.floor((y - far) / N); e <= Math.floor((y + far) / N); e++)
      for (let c = Math.floor((w - far) / N); c <= Math.floor((w + far) / N); c++)
        for (let a = Math.floor((u - far) / N); a <= Math.floor((u + far) / N); a++) {
          const k = this.open(key(a, e, c));
          if (!k) continue;
          const px = u - a * N, py = y - e * N, pz = w - c * N;
          const s = r + k.r;
          const lo = (v: number) => Math.min(E - 1, Math.max(0, Math.floor((v - s) / CELL) + 1));
          const hi = (v: number) => Math.min(E - 1, Math.max(0, Math.floor((v + s) / CELL) + 1));
          const [x0, x1, z0, z1] = [lo(px), hi(px), lo(pz), hi(pz)];
          for (let h = lo(py), h1 = hi(py); h <= h1; h++)
            for (let j = z0; j <= z1; j++)
              for (let i = x0; i <= x1; i++) {
                const b = (h * E + j) * E + i;
                if (k.start[b] === k.start[b + 1]) continue;
                const gap = (v: number, q: number) => Math.max(0, (q - 1) * CELL - v, v - q * CELL);
                const d = Math.max(0, Math.hypot(gap(px, i), gap(py, h), gap(pz, j)) - k.r);
                if (d < r && see(d * d, k, b)) return;
              }
        }
  }

  /** Does the body, moving from one set of ball places to the next, meet the rock? `radius` of each ball. */
  touch(from: Float64Array, to: Float64Array, radius: readonly number[], all: number): boolean {
    const x = to[3]!, y = to[4]!, z = to[5]!;
    if (!this.around(x, z, all + 2)) return false;
    let hit = false;
    this.boxes(x, y, z, all, (_, k, b) => {
      const { t, start } = k;
      for (let o = start[b]! * T, end = start[b + 1]! * T; o < end; o += T) {
        const mx = x - t[o + 9]!, my = y - t[o + 10]!, mz = z - t[o + 11]!;
        const reach = t[o + 12]! + all;
        if (mx * mx + my * my + mz * mz > reach * reach) continue;
        for (let i = 0, q = 0; i < radius.length; i++, q += 3) {
          const r = radius[i]!;
          if (near(t, o, to[q]!, to[q + 1]!, to[q + 2]!) < r * r || crosses(t, o, from[q]!, from[q + 1]!, from[q + 2]!, to[q]!, to[q + 1]!, to[q + 2]!)) return (hit = true);
        }
      }
      return false;
    });
    // whoever got in without meeting a face, at a seam say, is not let any further
    return hit || (this.carved(x, z) && this.volume.any(x, y, z) > LOST && this.rock(x, y, z) > LOST);
  }

  /** The carved rock within r of a point, or null. `ahead`, an angle on the map, tells left from right. */
  nearest(p: Vec3, r: number, ahead: number): Found | null {
    const [x, y, z] = p;
    const best = { d: r * r, to: [0, 0, 0] as Vec3, n: [0, 1, 0] as Vec3, left: Infinity, right: Infinity };
    let found = false;
    const beside = (dx: number, dy: number, dz: number, d: number) => {
      const flat = Math.hypot(dx, dz);
      if (dy < -0.55 * flat || flat < 1e-6) return;
      const across = Math.sin(Math.atan2(dz, dx) - ahead);
      if (across > 0.55) best.right = Math.min(best.right, d);
      if (across < -0.55) best.left = Math.min(best.left, d);
    };
    const list: [number, Laid, number][] = [];
    this.boxes(x, y, z, r, (d2, k, b) => void list.push([d2, k, b]));
    list.sort((a, b) => a[0] - b[0]);
    for (const [d2, k, b] of list) {
      const { t, start, mid } = k;
      if (d2 >= best.d) {
        // too far to be the nearest: roughly will do for what stands beside
        const [dx, dy, dz] = [mid[b * 3]! - x, mid[b * 3 + 1]! - y, mid[b * 3 + 2]! - z];
        beside(dx, dy, dz, Math.hypot(dx, dy, dz));
        continue;
      }
      for (let o = start[b]! * T, end = start[b + 1]! * T; o < end; o += T) {
        const reach = Math.sqrt(best.d) + t[o + 12]!;
        if ((x - t[o + 9]!) ** 2 + (y - t[o + 10]!) ** 2 + (z - t[o + 11]!) ** 2 > reach * reach) continue;
        const d = near(t, o, x, y, z);
        if (d >= best.d) continue;
        found = true;
        best.d = d;
        best.to = [-NEAREST[0]!, -NEAREST[1]!, -NEAREST[2]!];
        const e = [t[o + 3]! - t[o]!, t[o + 4]! - t[o + 1]!, t[o + 5]! - t[o + 2]!, t[o + 6]! - t[o]!, t[o + 7]! - t[o + 1]!, t[o + 8]! - t[o + 2]!] as const;
        best.n = [e[1] * e[5] - e[2] * e[4], e[2] * e[3] - e[0] * e[5], e[0] * e[4] - e[1] * e[3]];
      }
    }
    if (!found) return null;
    const d = Math.sqrt(best.d);
    beside(...best.to, d);
    const l = Math.hypot(...best.n) || 1;
    return { d, to: best.to, n: best.n.map((v) => v / l) as Vec3, left: best.left, right: best.right };
  }

  /** Height of the first carved rock below a point, starting no higher than `top`; NaN when there is none within 60 m. */
  floor(x: number, y: number, z: number, top: number): number {
    const u = x - STRIP.x - 0.5, w = z - STRIP.z - 0.5;
    const from = Math.min(y, top);
    let best = -Infinity;
    // down the shaft of boxes over this spot, with those beside it, whose triangles may lean in
    for (let e = Math.floor((from + 2) / N); e >= Math.floor((from - 60) / N) && best === -Infinity; e--)
      for (let c = Math.floor((w - 2) / N); c <= Math.floor((w + 2) / N); c++)
        for (let a = Math.floor((u - 2) / N); a <= Math.floor((u + 2) / N); a++) {
          const k = this.open(key(a, e, c));
          if (!k) continue;
          const { t, start, r } = k;
          const cell = (v: number) => Math.min(E - 1, Math.max(0, Math.floor(v / CELL) + 1));
          const [x0, x1, z0, z1] = [cell(u - a * N - r), cell(u - a * N + r), cell(w - c * N - r), cell(w - c * N + r)];
          let stop = 0;
          for (let h = cell(from - e * N + r); h >= stop; h--)
            for (let j = z0; j <= z1; j++)
              for (let i = x0; i <= x1; i++) {
                const b = (h * E + j) * E + i;
                for (let o = start[b]! * T, end = start[b + 1]! * T; o < end; o += T) {
                  if ((x - t[o + 9]!) ** 2 + (z - t[o + 11]!) ** 2 > t[o + 12]! ** 2) continue;
                  const ax = t[o]!, az = t[o + 2]!, bx = t[o + 3]! - ax, bz = t[o + 5]! - az, cx = t[o + 6]! - ax, cz = t[o + 8]! - az;
                  const det = bx * cz - bz * cx;
                  if (Math.abs(det) < 1e-9) continue;
                  const f = ((x - ax) * cz - (z - az) * cx) / det, g = (bx * (z - az) - bz * (x - ax)) / det;
                  if (f < 0 || g < 0 || f + g > 1) continue;
                  const v = t[o + 1]! + (t[o + 4]! - t[o + 1]!) * f + (t[o + 7]! - t[o + 1]!) * g;
                  if (v > best && v <= from + 0.01) (best = v), (stop = Math.max(stop, h - 1));
                }
              }
        }
    return best === -Infinity ? NaN : best;
  }
}
