import { expect, test } from "vitest";
import { packHeights, unpackHeight } from "../src/gfx/heights";
import { world } from "./world";

test("the graphics card gets the heights the simulation has", () => {
  const t = world();
  for (const h of [t.h, t.far, t.strip]) {
    const q = packHeights(h);
    let off = 0, worst = 0;
    for (let i = 0; i < h.length; i++) {
      const e = Math.abs(unpackHeight(q[i]!) - h[i]!);
      if (e > 0) off++;
      if (e > worst) worst = e;
    }
    expect(off).toBeLessThan(h === t.strip ? 400 : 1); // only what was smoothed round the jump
    expect(worst).toBeLessThan(0.0095);
  }
});
