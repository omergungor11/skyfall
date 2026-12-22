import { expect, it } from "vitest";
import { world } from "./world";
import { heightAt } from "../src/world/terrain";
import { simulate } from "../src/physics/flight";
import { Bone, BONES, poseAt, REST } from "../src/scene/rig";
import type { Vec3 } from "../src/math/vec";

const t = world();
const f = simulate(t);
const at = (m: Float32Array, b: number, p: Vec3): Vec3 =>
  [0, 1, 2].map((r) => m[b * 16 + r]! * p[0] + m[b * 16 + 4 + r]! * p[1] + m[b * 16 + 8 + r]! * p[2] + m[b * 16 + 12 + r]!) as Vec3;

it("keeps every joint together through the whole flight", () => {
  let gap = 0;
  for (let i = 0; i < f.samples.length; i += 20) {
    const p = poseAt(f.samples[i]!, f);
    expect(p.bones.length).toBe(BONES * 16);
    expect([...p.bones, ...p.joints].every(Number.isFinite)).toBe(true);
    for (let s = 0; s < 2; s++)
      for (const [a, b, j] of [[Bone.ArmL, Bone.ForeL, REST.elbow], [Bone.ForeL, Bone.HandL, REST.wrist], [Bone.ThighL, Bone.ShinL, REST.knee], [Bone.ShinL, Bone.FootL, REST.ankle]] as const) {
        const u = at(p.bones, a + s, j[s]!), v = at(p.bones, b + s, j[s]!);
        gap = Math.max(gap, Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]));
      }
  }
  expect(gap).toBeLessThan(1e-4);
});
it("stands on the ground, not in it or over it", () => {
  for (const s of [f.samples[60]!, f.samples.at(-1)!]) {
    const p = poseAt(s, f);
    for (let i = 0; i < 2; i++) {
      const sole = at(p.bones, Bone.FootL + i, [REST.ankle[i]![0], -0.05, REST.ankle[i]![2] - 0.08]);
      const g = heightAt(t, s.p[0] + sole[0], s.p[2] + sole[2]) - s.p[1];
      expect(Math.abs(sole[1] - g)).toBeLessThan(0.12);
      console.log("sole above ground", (sole[1] - g).toFixed(3));
    }
  }
});
