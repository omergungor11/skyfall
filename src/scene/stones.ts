// The fallen blocks: where each lies and what it looks like. Read by the renderer (things.ts) and by collision (play/hit.ts).

import { fbm, noise2, rng } from "../math/noise";
import { add, norm, scale, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { couloir, EDGE_X, heightAt, normalAt } from "../world/terrain";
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
  const cuts = Array.from({ length: 17 }, (_, i) => ({ n: norm([r() - 0.5, r() - 0.5, r() - 0.5]), d: i < 5 ? 0.34 + 0.2 * r() : 0.55 + 0.35 * r() }));
  const sq: Vec3 = [1.15, 0.55 + 0.35 * r(), 0.65 + 0.45 * r()];
  const f = (v: Vec3): Vec3 => {
    let p = norm(v);
    for (const c of cuts) {
      const d = p[0] * c.n[0] + p[1] * c.n[1] + p[2] * c.n[2];
      if (d > c.d) p = sub(p, scale(c.n, d - c.d));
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
  for (let i = 0; i < 90000; i++) {
    // most lie in the couloir and at the foot of its walls, in drifts
    const s = -60 + 3000 * rand();
    const off = (rand() - 0.5) * 2;
    const x = EDGE_X + s;
    if (s > 2350 && rand() < 0.8) continue;
    const z = couloir(Math.max(0, s)) + Math.sign(off) * Math.pow(Math.abs(off), 1.3) * 190;
    const drift = fbm(x / 38, z / 38, 3) + 0.25 * noise2(x / 9, z / 9);
    if (drift + 0.35 * rand() < 0.16) continue;
    put(x, z, Math.min(3.6, 0.16 / Math.pow(1 - rand() * 0.9985, 0.52)), 0.6, rand);
  }
  const land = f.samples.at(-1)!.p;
  for (let i = 0; i < 500; i++) {
    const a = rand() * 6.283, d = 14 + 260 * Math.sqrt(rand());
    put(land[0] + Math.cos(a) * d, land[2] + Math.sin(a) * d, 0.12 / Math.pow(1 - rand() * 0.99, 0.5), 0.8, rand);
  }
  // fields of larger blocks on the open slopes beside the line, on their own draws so that the rest stay where they were
  const more = rng(29);
  const clear = keepOut(t, f);
  for (let i = 0; i < 230; i++) {
    const s = 450 + 1900 * more();
    const off = (more() < 0.5 ? -1 : 1) * (4 + 42 * more() ** 1.4);
    const [x, z] = [EDGE_X + s, couloir(s) + off];
    for (let n = 2 + Math.floor(6 * more()); n > 0; n--) {
      const [px, pz, size] = [x + 14 * (more() - 0.5), z + 9 * (more() - 0.5), 0.62 + 0.85 * more() ** 2];
      // not on the film's flight nor before its cameras
      const y = heightAt(t, px, pz);
      if ([-2, 0, 2].some((d) => clear(px + d * size, y + size, pz) || clear(px, y + size, pz + d * size))) continue;
      put(px, pz, size, 0.7, more);
    }
  }
  return out;
};
