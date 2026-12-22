// What looks solid is solid: scanned crags, boulders, tree trunks and carved walls. The rest of the ground stays with heightAt.
// The body is a flat cross of balls; each is followed from one physics tick to the next, so nothing is flown through.

import { bounds, drawnPoint } from "../scene/crags";
import type { Crag, Shape } from "../scene/crags";
import { boulder, placeStone, SHAPES, SOLID } from "../scene/stones";
import type { Stone } from "../scene/stones";
import { len, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import type { Walls } from "./walls";

/** Balls that stand for the body: right, back, head (body axes, metres) and radius. A touch smaller than what is drawn. */
export const BODY: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0.68, 0.16], // head
  [0, 0, 0.3, 0.26], // chest
  [0, 0, -0.15, 0.24], // hips
  [0, 0, -0.6, 0.18], // knees
  [0.52, 0, 0.18, 0.14], [-0.52, 0, 0.18, 0.14], // wings at the elbows
  [0.3, 0, -0.62, 0.14], [-0.3, 0, -0.62, 0.14], // wing between the legs
];
const RADII = BODY.map((b) => b[3]);
/** and a radius round the middle that holds them all */
const REACH = 0.95;

/** Where the balls are for a body at p with axes x (right), y (back), z (head). */
export const bodyAt = (p: Vec3, x: Vec3, y: Vec3, z: Vec3, out = new Float64Array(BODY.length * 3)) => {
  for (let i = 0; i < BODY.length; i++) {
    const [a, b, c] = BODY[i]!;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = p[k]! + x[k]! * a + y[k]! * b + z[k]! * c;
  }
  return out;
};

export interface Trunk { x: number; y: number; z: number; size: number }
export type Struck = "rock" | "tree";
export interface Obstacles {
  /** What the body met moving from one set of ball places to the next, or null. */
  touch(from: Float64Array, to: Float64Array): Struck | null;
  /** the walls that are drawn carved: there heightAt is not what is seen */
  readonly walls?: Walls;
}

/** Floats a triangle: three corners, the middle of a ball round them and its radius. */
export const T = 13;
/** Triangles that lie together, under one ball, so that most are never looked at. */
const BUNCH = 20;
interface Solid {
  mid: Vec3;
  r: number;
  /** laid out on first approach */
  tris: { t: Float32Array; balls: Float32Array } | null;
  lay: () => Vec3[];
  /** a boulder, whose ball the camera is kept out of */
  stone?: boolean;
  /** a crag's box, far tighter than its ball: axes and half widths */
  box?: { mid: Vec3; axes: Vec3[]; e: Vec3 };
}
/** A trunk: a standing post. */
interface Post { x: number; z: number; lo: number; hi: number; r: number }

const CELL = 24;
const key = (i: number, k: number) => (i + 4096) * 8192 + k + 4096;

const pack = (corners: Vec3[]) => {
  const all = Array.from({ length: corners.length / 3 }, (_, i) => {
    const [a, b, c] = [corners[i * 3]!, corners[i * 3 + 1]!, corners[i * 3 + 2]!];
    const m: Vec3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    // neighbours in space end up next to each other: ordered by the cell of a coarse lattice they fall in
    let k = 0;
    for (let bit = 4; bit >= 0; bit--) for (let d = 0; d < 3; d++) k = k * 2 + ((Math.floor(m[d]! / 1.2) >> bit) & 1);
    return { k, v: [...a, ...b, ...c, ...m, Math.max(len(sub(a, m)), len(sub(b, m)), len(sub(c, m)))] };
  }).sort((a, b) => a.k - b.k);
  const t = new Float32Array(all.length * T);
  all.forEach((x, i) => t.set(x.v, i * T));
  const balls = new Float32Array(Math.ceil(all.length / BUNCH) * 4);
  for (let g = 0; g * BUNCH < all.length; g++) {
    const bunch = all.slice(g * BUNCH, (g + 1) * BUNCH);
    const m: Vec3 = [0, 1, 2].map((d) => bunch.reduce((s, x) => s + x.v[9 + d]!, 0) / bunch.length) as Vec3;
    balls.set([...m, Math.max(...bunch.map((x) => len(sub([x.v[9]!, x.v[10]!, x.v[11]!], m)) + x.v[12]!))], g * 4);
  }
  return { t, balls };
};

/** From the triangle's nearest point to p, after a call of `near`. */
export const NEAREST = new Float64Array(3);
/** Squared distance from p to the triangle at t[o]. */
export const near = (t: Float32Array, o: number, px: number, py: number, pz: number): number => {
  const ax = t[o]!, ay = t[o + 1]!, az = t[o + 2]!;
  const abx = t[o + 3]! - ax, aby = t[o + 4]! - ay, abz = t[o + 5]! - az;
  const acx = t[o + 6]! - ax, acy = t[o + 7]! - ay, acz = t[o + 8]! - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let v = 0, w = 0;
  if (d1 > 0 || d2 > 0) {
    const bb = abx * abx + aby * aby + abz * abz, bc = abx * acx + aby * acy + abz * acz, cc = acx * acx + acy * acy + acz * acz;
    const d3 = d1 - bb, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - cc;
    const va = d3 * d6 - d5 * d4, vb = d5 * d2 - d1 * d6, vc = d1 * d4 - d3 * d2;
    if (d3 >= 0 && d4 <= d3) v = 1;
    else if (d6 >= 0 && d5 <= d6) w = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) (w = (d4 - d3) / (d4 - d3 + d5 - d6)), (v = 1 - w);
    else (v = vb / (va + vb + vc)), (w = vc / (va + vb + vc));
  }
  const x = apx - abx * v - acx * w, y = apy - aby * v - acy * w, z = apz - abz * v - acz * w;
  NEAREST[0] = x;
  NEAREST[1] = y;
  NEAREST[2] = z;
  return x * x + y * y + z * z;
};

/** Does the way from p to q pass through the triangle at t[o]? */
export const crosses = (t: Float32Array, o: number, px: number, py: number, pz: number, qx: number, qy: number, qz: number): boolean => {
  const dx = qx - px, dy = qy - py, dz = qz - pz;
  const ax = t[o]!, ay = t[o + 1]!, az = t[o + 2]!;
  const ex = t[o + 3]! - ax, ey = t[o + 4]! - ay, ez = t[o + 5]! - az;
  const fx = t[o + 6]! - ax, fy = t[o + 7]! - ay, fz = t[o + 8]! - az;
  const hx = dy * fz - dz * fy, hy = dz * fx - dx * fz, hz = dx * fy - dy * fx;
  const det = ex * hx + ey * hy + ez * hz;
  if (Math.abs(det) < 1e-12) return false;
  const sx = px - ax, sy = py - ay, sz = pz - az;
  const u = (sx * hx + sy * hy + sz * hz) / det;
  if (u < 0 || u > 1) return false;
  const gx = sy * ez - sz * ey, gy = sz * ex - sx * ez, gz = sx * ey - sy * ex;
  const v = (dx * gx + dy * gy + dz * gz) / det;
  if (v < 0 || u + v > 1) return false;
  const k = (fx * gx + fy * gy + fz * gz) / det;
  return k >= 0 && k <= 1;
};

export class Solids implements Obstacles {
  private solids = new Map<number, Solid[]>();
  private posts = new Map<number, Post[]>();
  readonly walls?: Walls;

  constructor(of: { walls?: Walls; crags?: readonly { k: Crag; s: Shape }[]; stones?: readonly Stone[]; trunks?: readonly Trunk[] }) {
    this.walls = of.walls;
    const unit = SHAPES.map((s) => boulder(s, 2));
    for (const { k, s } of of.crags ?? []) {
      // the middle level of detail: within a few centimetres of the finest, a quarter of its triangles
      const { pos, idx } = s.lods[1]!;
      const size = k.size * Math.max(k.wide, 1 / k.wide);
      const b = bounds(k, s);
      this.add({ mid: k.c, box: { mid: b.mid, axes: [k.t, k.b, k.n], e: b.e }, r: size * 0.8 + 3, tris: null, lay: () => Array.from(idx, (i) => drawnPoint(k, s, pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!)) });
    }
    for (const q of of.stones ?? []) {
      if (q.size < SOLID) continue;
      const m = unit[q.shape]!;
      this.add({ mid: [q.x, q.y, q.z], r: q.size * 1.75, tris: null, stone: true, lay: () => Array.from({ length: m.length / 3 }, (_, i) => placeStone(q, m[i * 3]!, m[i * 3 + 1]!, m[i * 3 + 2]!)) });
    }
    for (const t of of.trunks ?? []) {
      if (t.size < 4) continue; // bushes and saplings give way
      const p: Post = { x: t.x, z: t.z, lo: t.y, hi: t.y + 0.8 * t.size, r: Math.max(0.15, 0.015 * t.size) };
      const k = key(Math.floor(t.x / CELL), Math.floor(t.z / CELL));
      const l = this.posts.get(k);
      if (l) l.push(p);
      else this.posts.set(k, [p]);
    }
  }

  private add(s: Solid) {
    const at = (v: number) => Math.floor(v / CELL);
    for (let i = at(s.mid[0] - s.r - REACH); i <= at(s.mid[0] + s.r + REACH); i++)
      for (let k = at(s.mid[2] - s.r - REACH); k <= at(s.mid[2] + s.r + REACH); k++) {
        const l = this.solids.get(key(i, k));
        if (l) l.push(s);
        else this.solids.set(key(i, k), [s]);
      }
  }

  touch(from: Float64Array, to: Float64Array): Struck | null {
    // the chest stands for the middle; a tick moves it well under a metre
    const x = to[3]!, y = to[4]!, z = to[5]!;
    const step = Math.hypot(x - from[3]!, y - from[4]!, z - from[5]!);
    const all = REACH + step + 0.35;
    if (this.walls?.touch(from, to, RADII, all)) return "rock";
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    for (const s of this.solids.get(key(i, j)) ?? []) {
      const dx = x - s.mid[0], dy = y - s.mid[1], dz = z - s.mid[2];
      if (dx * dx + dy * dy + dz * dz > (s.r + all) ** 2) continue;
      if (s.box && s.box.axes.some((a, k) => Math.abs((x - s.box!.mid[0]) * a[0] + (y - s.box!.mid[1]) * a[1] + (z - s.box!.mid[2]) * a[2]) > s.box!.e[k]! + all)) continue;
      const { t, balls } = (s.tris ??= pack(s.lay()));
      for (let o = 0, g = 0; o < t.length; o += T) {
        if (o === g * BUNCH * T) {
          const q = g++ * 4;
          if ((x - balls[q]!) ** 2 + (y - balls[q + 1]!) ** 2 + (z - balls[q + 2]!) ** 2 > (balls[q + 3]! + all) ** 2) {
            o += (BUNCH - 1) * T;
            continue;
          }
        }
        const mx = x - t[o + 9]!, my = y - t[o + 10]!, mz = z - t[o + 11]!;
        const reach = t[o + 12]! + all;
        if (mx * mx + my * my + mz * mz > reach * reach) continue;
        for (let b = 0, k = 0; b < BODY.length; b++, k += 3) {
          const r = BODY[b]![3];
          if (near(t, o, to[k]!, to[k + 1]!, to[k + 2]!) < r * r || crosses(t, o, from[k]!, from[k + 1]!, from[k + 2]!, to[k]!, to[k + 1]!, to[k + 2]!)) return "rock";
        }
      }
    }
    for (let a = -1; a <= 1; a++)
      for (let c = -1; c <= 1; c++)
        for (const p of this.posts.get(key(i + a, j + c)) ?? []) {
          if (Math.hypot(x - p.x, z - p.z) > p.r + all) continue;
          for (let b = 0, k = 0; b < BODY.length; b++, k += 3) {
            // the nearest the ball comes to the post's axis on its way, seen from above
            const ax = from[k]! - p.x, az = from[k + 2]! - p.z;
            const vx = to[k]! - from[k]!, vz = to[k + 2]! - from[k + 2]!;
            const u = Math.max(0, Math.min(1, -(ax * vx + az * vz) / (vx * vx + vz * vz || 1)));
            const h = from[k + 1]! + (to[k + 1]! - from[k + 1]!) * u;
            const r = BODY[b]![3];
            if (h > p.lo - r && h < p.hi + r && Math.hypot(ax + vx * u, az + vz * u) < p.r + r) return "tree";
          }
        }
    return null;
  }

  /** `eye` pushed out of any boulder or trunk it stands in. Crags and ground are the chase camera's own business. */
  push(eye: Vec3, room = 0.3): Vec3 {
    let p = eye;
    const i = Math.floor(p[0] / CELL), j = Math.floor(p[2] / CELL);
    for (const s of this.solids.get(key(i, j)) ?? []) {
      if (!s.stone) continue;
      // the ball inside most of the broken block
      const R = s.r * 0.72 + room;
      const d = sub(p, s.mid);
      const l = len(d);
      if (l >= R || l < 1e-4) continue;
      p = [s.mid[0] + (d[0] * R) / l, s.mid[1] + (d[1] * R) / l, s.mid[2] + (d[2] * R) / l];
    }
    for (const q of this.posts.get(key(i, j)) ?? []) {
      const d = Math.hypot(p[0] - q.x, p[2] - q.z);
      const R = q.r + room;
      if (d >= R || d < 1e-4 || p[1] < q.lo || p[1] > q.hi) continue;
      p = [q.x + ((p[0] - q.x) * R) / d, p[1], q.z + ((p[2] - q.z) * R) / d];
    }
    return p;
  }
}
