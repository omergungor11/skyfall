import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { world } from "./world";
import { join } from "../src/scene/runs";
import { byPhoto, FADE, KIND, plant, Stand, TREE } from "../src/scene/wood";
import { simulate } from "../src/physics/flight";
import { fbm, noise2 } from "../src/math/noise";
import { lookAt, mul4, perspective } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
/** Stands in for the photograph, which only a browser can open. */
const colour = (x: number, z: number): [number, number, number] => {
  const k = 0.09 + 0.08 * fbm(x / 300, z / 300, 2);
  const r = 0.03 * noise2(x / 40, z / 40);
  return [k + r, k, k * 0.8];
};
const trees = plant(terrain, byPhoto(colour), simulate(terrain).samples.at(-1)!.p);
const reach = { near: 60, mid: 200, lone: 1500, gone: 7000 };
const stand = new Stand(trees, reach);

describe("the wood", () => {
  it("stands where it stood in v0.8, tree by tree", () => {
    // trees are solid: this was taken from the loop as it was before there were levels
    expect(createHash("sha1").update(new Uint8Array(trees.buffer)).digest("hex")).toBe("f2bae4bee77cedd961ec25f478280e4804c0c0b1");
  });
  it("goes to the graphics card whole, every tree once", () => {
    expect(stand.total).toBe(trees.length / TREE);
    const of = (d: ArrayLike<number>, o: number) => [0, 1, 2, 3, 4].map((q) => Math.fround(d[o + q]!)).join();
    const before = new Set<string>();
    for (let o = 0; o < trees.length; o += TREE) before.add(`${of(trees, o)},${trees[o + 5]}`);
    let wrong = 0; // counted, for an expect a tree takes seconds
    for (let i = 0; i < stand.total; i++) {
      const k = stand.data[i * TREE + 5]!;
      if (k % KIND !== i || !before.delete(`${of(stand.data, i * TREE)},${Math.floor(k / KIND)}`)) wrong++;
    }
    expect(wrong).toBe(0);
    expect(before.size).toBe(0);
  });
  it("shows a camera every tree in its picture, in the shape its distance asks for, in few calls", () => {
    const views: [Vec3, Vec3, number][] = [
      [[-1191, 1641, -21], [900, -700, 60], 0.9], [[463, 225, -244], [-500, 60, 300], 0.7], [[463, 225, -244], [300, 200, -900], 0.5], [[-1454, 1792, -5], [900, -200, -900], 1.4], [[1500, 900, 1500], [10, -900, 5], 0.8],
    ];
    for (const [cam, to, fov] of views) {
      const vp = mul4(perspective(fov, 16 / 9, 0.1, 70000), lookAt([0, 0, 0], to, [0, 1, 0]));
      const zoom = 1 / Math.tan(fov / 2) / 1.7;
      stand.look(vp, cam, zoom);
      expect(stand.cards.length + stand.lone.length).toBeLessThanOrEqual(32);
      const card = new Uint8Array(stand.total);
      for (const r of stand.lone) card.fill(1, r.first, r.first + r.n);
      for (const r of stand.cards) card.fill(2, r.first, r.first + r.n);
      const ids = (l: { data: Float32Array; n: number }) => new Set(Array.from({ length: l.n }, (_, i) => l.data[i * TREE + 5]! % KIND));
      const [near, mid] = [ids(stand.near), ids(stand.mid)];
      let seen = 0, wrong = 0;
      for (let i = 0; i < stand.total; i++) {
        const [x, y, z] = [0, 1, 2].map((q) => stand.data[i * TREE + q]! - cam[q]!) as Vec3;
        const h = y + stand.data[i * TREE + 3]! / 2;
        const w = vp[3]! * x + vp[7]! * h + vp[11]! * z + vp[15]!;
        const at = (r: number) => Math.abs(vp[r]! * x + vp[r + 4]! * h + vp[r + 8]! * z + vp[r + 12]!) < w;
        const d = Math.hypot(x, y, z) / zoom;
        if (!at(0) || !at(1) || d > reach.gone) continue;
        seen++;
        if (d < reach.near && !near.has(i)) wrong++;
        if (d > reach.near * FADE + 0.01 && d < reach.mid && !mid.has(i)) wrong++;
        if (d > reach.mid * FADE && d < reach.lone && card[i] !== 2) wrong++;
        if (d >= reach.lone && !card[i]) wrong++;
      }
      expect(seen).toBeGreaterThan(100);
      expect(wrong).toBe(0);
    }
  });
  it("joins stretches across the smallest gaps first", () => {
    const runs = [{ first: 0, n: 5, d: 9 }, { first: 5, n: 5, d: 3 }, { first: 12, n: 1, d: 8 }, { first: 40, n: 2, d: 1 }];
    expect(join(runs, 9)).toEqual([{ first: 0, n: 10, d: 3 }, { first: 12, n: 1, d: 8 }, { first: 40, n: 2, d: 1 }]);
    expect(join(runs, 2)).toEqual([{ first: 0, n: 13, d: 3 }, { first: 40, n: 2, d: 1 }]);
    expect(join(runs, 1)).toEqual([{ first: 0, n: 42, d: 1 }]);
  });
});
