import { afterEach, expect, it } from "vitest";
import { world } from "./world";
import { simulate } from "../src/physics/flight";
import { chaseDive, helmetDive } from "../src/play/dive";
import { motion } from "../src/play/motion";
import { len, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

afterEach(() => void (motion.amount = 1));

it("throws the camera less for a reader who asks for less motion", () => {
  const f = simulate(world());
  const head: Vec3 = [0, 0, 0];
  const moved = () => {
    let sum = 0;
    for (let t = f.events.exit + 6; t < f.events.deploy - 1; t += 0.5) {
      const p = f.samples[Math.round(t * f.hz)]!.p;
      const cam = { eye: [p[0] - 5, p[1] + 2, p[2]] as Vec3, target: [...p] as Vec3, fov: 60 };
      const c = chaseDive(cam, f, t, p);
      sum += len(sub(c.eye, cam.eye)) + Math.abs(c.fov - 60) + Math.abs(helmetDive(f, t, head).fov - 92);
    }
    return sum;
  };
  const all = moved();
  motion.amount = 0.25;
  expect(moved()).toBeLessThan(all * 0.4);
});
