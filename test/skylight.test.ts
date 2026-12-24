import { expect, test } from "vitest";
import { SKYLIGHT, SUN } from "../src/gfx/glsl";
import { dome, facing, gather, SKY } from "../src/gfx/skylight";
import { dot, norm } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

/** Light falling on a surface that faces n, counted straight from the dome. */
const counted = (n: Vec3): Vec3 => {
  const s: Vec3 = [0, 0, 0], N = 60;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < 4 * N; j++) {
      const y = (i + 0.5) / N, r = Math.sqrt(1 - y * y), a = ((j + 0.5) / (4 * N)) * 2 * Math.PI;
      const d: Vec3 = [r * Math.cos(a), y, r * Math.sin(a)];
      const k = Math.max(0, dot(d, n)) * ((2 * Math.PI) / (4 * N * N));
      dome(d).forEach((c, q) => (s[q]! += c * k));
    }
  return s;
};
const south = norm([SUN[0], 0, SUN[2]]), north: Vec3 = [-south[0], 0, -south[2]];

test("nine numbers a colour say what the whole sky does", () => {
  const sh = gather(dome), top = counted([0, 1, 0]);
  for (const n of [[0, 1, 0], south, north, norm([1, 1, 0]), norm([-1, 0.5, 1])] as Vec3[]) counted(n).forEach((c, q) => expect(Math.abs(facing(sh, n)[q]! - c)).toBeLessThan(0.06 * top[q]!));
});

test("a shadow is as bright as before on level ground, warmer towards the sun and bluer away from it", () => {
  const up = facing(SKY, [0, 1, 0]), s = facing(SKY, south), n = facing(SKY, north), L: Vec3 = [0.25, 0.6, 0.15];
  expect(dot(up, L) / dot(SKYLIGHT, L)).toBeCloseTo(1.6, 2);
  expect(dot(s, L)).toBeGreaterThan(1.4 * dot(n, L));
  expect(n[2] / n[0]).toBeGreaterThan(1.3 * (s[2] / s[0]));
  for (const c of facing(SKY, [0, -1, 0])) expect(Math.abs(c)).toBeLessThan(0.05 * up[2]);
});
