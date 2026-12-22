import { describe, expect, it } from "vitest";
import { world } from "./world";
import { FLOATS, KINDS, layTile, TILE } from "../src/scene/scree";
import { keepOut } from "../src/scene/keepout";
import { placeStones, SOLID } from "../src/scene/stones";
import type { Kind } from "../src/scene/scree";
import { simulate } from "../src/physics/flight";
import { Director, sampleFlight } from "../src/film/director";
import { couloir, EDGE_X, heightAt } from "../src/world/terrain";
import { add, addScaled, len, quatRotate, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
const film = simulate(terrain);
const clear = keepOut(terrain, film);

/** Everything of one kind along the flown line. */
const along = (kind: Kind, every = 1) => {
  const out: { p: Vec3; size: number }[] = [];
  for (let i = Math.floor(EDGE_X / TILE); i <= Math.floor((EDGE_X + 2500) / TILE); i += every) {
    const z = couloir(Math.max(0, i * TILE - EDGE_X));
    for (let k = Math.floor((z - 50) / TILE); k <= Math.floor((z + 50) / TILE); k++) {
      const { data } = layTile(terrain, film, kind, i, k, clear);
      for (let o = 0; o < data.length; o += FLOATS) out.push({ p: [data[o]!, data[o + 1]!, data[o + 2]!], size: data[o + 3]! });
    }
  }
  return out;
};

describe("the ground's small stuff", () => {
  it("is laid the same every time, on the ground", () => {
    for (const kind of KINDS) {
      const [i, k] = [Math.floor(-1000 / TILE), Math.floor(couloir(-1000 - EDGE_X) / TILE)];
      const a = layTile(terrain, film, kind, i, k, clear);
      expect(a.data.length).toBeGreaterThan(0);
      expect(layTile(terrain, film, kind, i, k, clear).data).toEqual(a.data);
      for (let o = 0; o < a.data.length; o += FLOATS) expect(a.data[o + 1]!).toBeCloseTo(heightAt(terrain, a.data[o]!, a.data[o + 2]!), 2);
    }
  });
  it("is nowhere large enough to need to be solid", () => {
    // half again its size is the most a stone's shape reaches; it is half sunk, so what stands out stays under the ground check's reach
    for (const q of along("stone", 3)) expect(q.size).toBeLessThan(0.6);
  }, 30000);
  it("has whole fields of boulders to fly between, none on the film's flight", () => {
    const rocks = placeStones(terrain, film).filter((q) => q.size >= SOLID && q.x > EDGE_X + 450 && q.x < EDGE_X + 2350 && Math.abs(q.z - couloir(q.x - EDGE_X)) < 50);
    expect(rocks.length).toBeGreaterThan(400);
    for (const { p } of film.samples)
      for (const q of rocks) if (Math.abs(p[0] - q.x) < 8) expect(Math.hypot(p[0] - q.x, p[1] - q.y, p[2] - q.z)).toBeGreaterThan(q.size * 1.3 + 1);
  }, 30000);
  it("stands clear of the film's cameras and of what they look at", () => {
    const things = KINDS.flatMap((k) => along(k, 4));
    expect(things.length).toBeGreaterThan(5000);
    const cells = new Map<string, Vec3[]>();
    const key = (x: number, z: number) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
    for (const { p } of things) (cells.get(key(p[0], p[2])) ?? cells.set(key(p[0], p[2]), []).get(key(p[0], p[2]))!).push(p);
    const touching = (q: Vec3, r: number) => {
      for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const p of cells.get(key(q[0] + i * 4, q[2] + k * 4)) ?? []) if (len(sub(add(p, [0, 0.3, 0]), q)) < r) return true;
      return false;
    };
    const director = new Director(film, terrain);
    let bad = 0;
    // its own reading of the film, twice as fine as the one the layout used
    for (let s = 0; s < director.length; s += 1 / 24) {
      const at = director.at(s);
      const eye = at.shot.cam(at.sim, at.x).eye;
      const h = sampleFlight(film, at.sim);
      const face = add(h.p, quatRotate(h.q, [0, 0, 0.6]));
      if (touching(eye, 1.5)) bad++;
      const d = sub(face, eye);
      for (let k = 0.5; k < len(d); k += 0.5) if (touching(addScaled(eye, d, k / len(d)), 0.5)) { bad++; break; }
    }
    expect(bad).toBe(0);
    for (const { p } of film.samples) expect(touching(p, 1.5)).toBe(false);
  }, 60000);
});
