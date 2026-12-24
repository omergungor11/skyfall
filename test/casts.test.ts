import { expect, test } from "vitest";
import { SUN } from "../src/gfx/glsl";
import { Q } from "../src/gfx/quality";
import { addScaled, cross, dot, norm } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";
import { aim } from "../src/scene/casts";

const cam: Vec3 = [1234.5, 240, -870.25];
const across = norm([SUN[2], 0, -SUN[0]]), up = cross(SUN, across);
const box = (p: Vec3, r: number): [Vec3, Vec3] => [[p[0] - r, p[1] - r, p[2] - r], [p[0] + r, p[1] + r, p[2] + r]];

test("a tree behind the camera whose shadow falls into the picture is drawn, whichever way the camera turns", () => {
  for (let a = 0; a < 6.28; a += 0.3) {
    const fwd: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    const { inside } = aim(cam, fwd, 1);
    for (const d of [10, 60, 150, 230]) {
      const shaded = addScaled(cam, fwd, d);
      for (const back of [5, 40, 90]) expect(inside(...box(addScaled(shaded, SUN, back), 3)), `${a} ${d} ${back}`).toBe(true);
    }
    expect(inside(...box(addScaled(cam, fwd, 1200), 3))).toBe(false);
  }
});

test("the maps move by whole texels, so shadows do not crawl", () => {
  for (const k of [0, 1] as const)
    for (let s = 0; s < 5; s += 0.37) {
      const c = addScaled(cam, [0.6, -0.1, 0.79], s), { at } = aim(c, norm([1, -0.3, s]), k);
      const step = (2 * at[3]!) / Q.shadow;
      for (const [i, axis] of [across, up].entries()) {
        const n = (at[i]! + dot(axis, c)) / step;
        expect(Math.abs(n - Math.round(n))).toBeLessThan(1e-3);
      }
    }
});
