import { describe, expect, it } from "vitest";
import { world } from "./world";
import { weld } from "../src/scene/bins";
import { boulder, SHAPES } from "../src/scene/stones";
import { FLOATS, layTile, thin, TILE } from "../src/scene/scree";
import { keepOut } from "../src/scene/keepout";
import { order } from "../src/scene/cliffs";
import { columns, mesh, survey } from "../src/world/cliff";
import { Walls } from "../src/play/walls";
import { simulate } from "../src/physics/flight";
import { couloir, EDGE_X } from "../src/world/terrain";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
const film = simulate(terrain);

describe("what is drawn on a weaker computer", () => {
  it("shares corners without moving any", () => {
    for (const s of SHAPES) {
      const loose = boulder(s, 3);
      const { v, i } = weld(loose, 3);
      expect(i.length).toBe(loose.length / 3);
      expect(v.length / 3).toBe(258); // a closed surface of 512 triangles
      for (let k = 0; k < i.length; k++) for (let d = 0; d < 3; d++) expect(v[i[k]! * 3 + d]).toBe(loose[k * 3 + d]);
    }
  });
  it("leaves some of the ground's small stuff out, and puts nothing else in", () => {
    const clear = keepOut(terrain, film);
    const x = EDGE_X + 1400;
    const all = layTile(terrain, film, "shrub", Math.floor(x / TILE), Math.floor(couloir(1400) / TILE), clear).data;
    const rows = (d: Float32Array) => Array.from({ length: d.length / FLOATS }, (_, k) => d.subarray(k * FLOATS, (k + 1) * FLOATS).join());
    expect(thin(all, 1)).toBe(all);
    const [half, less] = [rows(thin(all, 0.75)), rows(thin(all, 0.5))];
    expect(less.length).toBeGreaterThan(0);
    expect(less.length).toBeLessThan(half.length);
    expect(rows(all)).toEqual(expect.arrayContaining(half));
    expect(half).toEqual(expect.arrayContaining(less));
  });
  it("shows walls a player hits where they are, also when drawn two metres coarse", () => {
    const lay = survey(terrain, film.samples.map((s) => s.p));
    const chunks = columns(lay).filter((_, k) => k % 9 === 0).flatMap(([a, c]) => mesh(lay, a, c));
    expect(new Set(order(chunks))).toEqual(new Set(chunks));
    const walls = new Walls(lay, chunks);
    const off: number[] = [];
    for (const k of chunks) {
      if (!k.fine) continue;
      const p = new Int16Array(k.v);
      for (let t = k.fine; t < k.mid; t += 3 * 40) {
        const at = [0, 1, 2].map((d) => k.at[d]! + (p[k.i[t]! * 10 + d]! + p[k.i[t + 1]! * 10 + d]! + p[k.i[t + 2]! * 10 + d]!) / 3 / 512) as Vec3;
        if (at.some((v, d) => d !== 1 && (v < k.at[d]! + 3 || v > k.at[d]! + 45))) continue; // the neighbours were left out
        off.push(walls.nearest(at, 4, 0)?.d ?? 4);
      }
    }
    off.sort((a, b) => a - b);
    expect(off.length).toBeGreaterThan(200);
    expect(off[Math.floor(off.length * 0.95)]!).toBeLessThan(0.35);
    expect(off.at(-1)!).toBeLessThan(1.3);
  }, 60000);
});
