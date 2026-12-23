import { expect, it } from "vitest";
import { BODY_FLOATS, buildBody } from "../src/scene/body";
import { coarser, F } from "../src/scene/coarse";

const open = (i: Uint32Array, n: number) => {
  const e = new Map<number, number>();
  for (let k = 0; k < i.length; k += 3)
    for (let q = 0; q < 3; q++) {
      const a = i[k + q]!, b = i[k + ((q + 1) % 3)]!;
      e.set(Math.min(a, b) * n + Math.max(a, b), (e.get(Math.min(a, b) * n + Math.max(a, b)) ?? 0) + (a < b ? 1 : -1));
    }
  return [...e.values()].filter((x) => x !== 0).length;
};

const bodies = [1.3, 1.8].map((cell) => buildBody(cell));

it("knows the layout of the body", () => expect(F).toBe(BODY_FLOATS));
it("keeps the pilot closed at every level's cell size, with fewer triangles", () => {
  const n = bodies.map((m) => {
    expect(open(m.i, m.v.length / F)).toBe(0);
    return m.i.length / 3;
  });
  expect(n[0]).toBeLessThan(130000);
  expect(n[1]).toBeLessThan(80000);
});
it("thins out for shadow and velocity without tearing", () => {
  const m = bodies[1]!;
  const i = coarser(m, 0.02);
  expect(i.length).toBeLessThan(m.i.length * 0.5);
  expect(open(i, m.v.length / F)).toBe(0);
});
