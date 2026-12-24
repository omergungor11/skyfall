// The fallen blocks: where each lies and what it looks like. Read by the renderer (things.ts) and by collision (play/hit.ts).

import { fbm, noise2, rng } from "../math/noise";
import { add, norm, scale, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { couloir, heightAt, normalAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import type { Flight } from "../physics/flight";
import { keepOut } from "./keepout";

/** A boulder this large or larger reads as something to hit, and is. Metres of `size`: about two and a half times that across. */
export const SOLID = 0.6;
export const SHAPES = [3, 11, 29];

export interface Stone {
  x: number;
  y: number;
  z: number;
  size: number;
  /** 0..1, as the shader takes them: heading and lean */
  turn: number;
  tip: number;
  /** how deep it sits, as a share of its size */
  sunk: number;
  shape: number;
}

/** Unit boulder: a broken block, a sphere cleaved flat by random planes, a few of them deep. Three floats a corner. */
export const boulder = (seed: number, detail: number): Float32Array => {
  const r = rng(seed);
  const cut = (_: unknown, i: number) => ({ n: norm([r() - 0.5, r() - 0.5, r() - 0.5]), d: i < 5 ? 0.34 + 0.2 * r() : i < 17 ? 0.55 + 0.35 * r() : 0.74 + 0.2 * r() });
  const cuts = Array.from({ length: 17 }, cut);
  const sq: Vec3 = [1.15, 0.55 + 0.35 * r(), 0.65 + 0.45 * r()];
  // and many shallow ones, on their own draws, which break the broad faces up
  cuts.push(...Array.from({ length: 22 }, (_, i) => cut(_, i + 17)));
  const f = (v: Vec3): Vec3 => {
    let p = norm(v);
    for (const c of cuts) {
      const d = p[0] * c.n[0] + p[1] * c.n[1] + p[2] * c.n[2];
      // the edge of a cut is worn round
      const over = d - c.d + 0.05;
      if (over > 0) p = sub(p, scale(c.n, over < 0.1 ? (over * over) / 0.2 : over - 0.05));
    }
    p = scale(p, 1.1 + 0.16 * noise2(p[0] * 2.3 + seed, p[1] * 2.3 + p[2] * 1.7) + 0.09 * noise2(p[0] * 6 - seed, p[2] * 6 + p[1] * 5));
    return [p[0] * sq[0], p[1] * sq[1], p[2] * sq[2]];
  };
  let tris: Vec3[][] = [];
  const O: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
  for (const [a, b, c] of [[0, 1, 2], [1, 3, 2], [3, 4, 2], [4, 0, 2], [1, 0, 5], [3, 1, 5], [4, 3, 5], [0, 4, 5]]) tris.push([O[a!]!, O[b!]!, O[c!]!]);
  for (let k = 0; k < detail; k++)
    tris = tris.flatMap(([a, b, c]) => {
      const [x, y, z] = [norm(add(a!, b!)), norm(add(b!, c!)), norm(add(c!, a!))];
      return [[a!, x, z], [x, b!, y], [z, y, c!], [x, y, z]];
    });
  return new Float32Array(tris.flat().flatMap(f));
};

/** A point of a unit boulder in the world; matches the vertex shader of Rocks. */
export const placeStone = (s: Stone, x: number, y: number, z: number): Vec3 => {
  const a = s.turn * 6.28;
  const b = (s.tip - 0.5) * 1.4 * 0.5;
  const [u, v] = [Math.cos(b) * x - Math.sin(b) * y, Math.sin(b) * x + Math.cos(b) * y];
  const [p, q] = [Math.cos(a) * u - Math.sin(a) * z, Math.sin(a) * u + Math.cos(a) * z];
  return [s.x + p * s.size, s.y + v * s.size, s.z + q * s.size];
};

/** Fallen blocks along the flown line: the same every time for the same ground and flight. */
export const placeStones = (t: Terrain, f: Flight): Stone[] => {
  const out: Stone[] = [];
  const rand = rng(17);
  const { from: EDGE_X, line, rubble } = t.route;
  const put = (x: number, z: number, size: number, steepest: number, rand: () => number) => {
    const n = normalAt(t, x, z, 5);
    if (n[1] < steepest || Math.hypot(x - f.exit[0], z - f.exit[2]) < 7) return;
    const h = heightAt(t, x, z);
    const shape = Math.floor(rand() * 3);
    const sunk = 0.1 + 0.35 * rand();
    // as the GPU will hold them: single precision
    const F = Math.fround;
    out.push({ x: F(x), y: F(h - size * sunk), z: F(z), size: F(size), turn: F(rand()), tip: F(rand()), sunk: F(sunk), shape });
  };
  for (let i = 0; i < 30 * rubble.reach; i++) {
    // most lie in the couloir and at the foot of its walls, in drifts
    const s = -60 + rubble.reach * rand();
    const off = (rand() - 0.5) * 2;
    const x = EDGE_X + s;
    if (s > rubble.foot && rand() < 0.8) continue;
    const z = couloir(Math.max(0, s), line) + Math.sign(off) * Math.pow(Math.abs(off), 1.3) * 190;
    const drift = fbm(x / 38, z / 38, 3) + 0.25 * noise2(x / 9, z / 9);
    if (drift + 0.35 * rand() < 0.16) continue;
    put(x, z, Math.min(3.6, 0.16 / Math.pow(1 - rand() * 0.9985, 0.52)), 0.6, rand);
  }
  const land = f.samples.at(-1)!.p;
  for (let i = 0; i < 500; i++) {
    const a = rand() * 6.283, d = 14 + 260 * Math.sqrt(rand());
    put(land[0] + Math.cos(a) * d, land[2] + Math.sin(a) * d, 0.12 / Math.pow(1 - rand() * 0.99, 0.5), 0.8, rand);
  }
  // clusters of larger blocks beside the line, one big one with its pieces round it, on their own draws so that the rest
  // stay where they were. Never nearer the low line than a few metres: no wall across it
  const more = rng(29);
  const clear = keepOut(t, f);
  const [near, far] = rubble.blocks;
  for (let i = 0; i < Math.round((far - near) * (17 / 190)); i++) {
    const s = near + (far - near) * more();
    const off = (more() < 0.5 ? -1 : 1) * (6 + 32 * more() ** 1.3);
    const [x, z] = [EDGE_X + s, couloir(s, line) + off];
    for (let n = 4 + Math.floor(5 * more()), lead = true; n > 0; n--, lead = false) {
      const a = more() * 6.283;
      const d = lead ? 0 : 1.4 + 3.2 * more();
      const [px, pz] = [x + Math.cos(a) * d * 1.6, z + Math.sin(a) * d * 0.8];
      const size = lead ? 0.85 + 0.45 * more() : 0.28 + 0.5 * more() ** 2;
      if (Math.abs(pz - couloir(Math.max(0, px - EDGE_X), line)) < 4) continue;
      // not on the film's flight nor before its cameras
      const y = heightAt(t, px, pz);
      if ([-2, 0, 2].some((e) => clear(px + e * size, y + size, pz) || clear(px, y + size, pz + e * size))) continue;
      put(px, pz, size, 0.7, more);
    }
  }
  return out;
};

/** Boulders as plain numbers and back: tens of thousands of objects would take the page long to receive. */
export const packStones = (all: Stone[]) => Float32Array.from(all.flatMap((q) => [q.x, q.y, q.z, q.size, q.turn, q.tip, q.sunk, q.shape]));
export const readStones = (d: Float32Array): Stone[] =>
  Array.from({ length: d.length / 8 }, (_, k) => {
    const o = k * 8;
    return { x: d[o]!, y: d[o + 1]!, z: d[o + 2]!, size: d[o + 3]!, turn: d[o + 4]!, tip: d[o + 5]!, sunk: d[o + 6]!, shape: d[o + 7]! };
  });
