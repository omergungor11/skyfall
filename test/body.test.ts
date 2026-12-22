import { expect, it } from "vitest";
import { BODY_FLOATS, buildBody } from "../src/scene/body";

const t0 = performance.now();
const m = buildBody();
const n = m.v.length / BODY_FLOATS;
console.log("body", n, "verts", m.i.length / 3, "tris", Math.round(performance.now() - t0), "ms");

it("is a closed surface", () => {
  const e = new Map<number, number>();
  for (let k = 0; k < m.i.length; k += 3)
    for (let q = 0; q < 3; q++) {
      const a = m.i[k + q]!, b = m.i[k + ((q + 1) % 3)]!;
      const key = Math.min(a, b) * n + Math.max(a, b);
      e.set(key, (e.get(key) ?? 0) + (a < b ? 1 : -1));
    }
  expect([...e.values()].filter((x) => x !== 0).length).toBe(0);
});
it("has sane skin weights and proportions", () => {
  let lo = 9, hi = -9;
  for (let k = 0; k < n; k++) {
    const o = k * BODY_FLOATS;
    const w = m.v.subarray(o + 12, o + 16);
    expect(w[0]! + w[1]! + w[2]! + w[3]!).toBeCloseTo(1, 4);
    lo = Math.min(lo, m.v[o + 2]!);
    hi = Math.max(hi, m.v[o + 2]!);
  }
  expect(hi - lo).toBeGreaterThan(1.8);
  expect(hi - lo).toBeLessThan(1.98);
  expect(lo).toBeCloseTo(-0.95, 1);
});
it("spends its triangles sensibly", () => {
  expect(m.i.length / 3).toBeGreaterThan(60000);
  expect(m.i.length / 3).toBeLessThan(200000);
});
