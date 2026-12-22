import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { world } from "./world";
import { blocks, bounds, boxDistance, parseShapes, place, placeCrags, PROUD, sightlines, TUBE } from "../src/scene/crags";
import { simulate } from "../src/physics/flight";
import { heightAt } from "../src/world/terrain";
import { addScaled } from "../src/math/vec";

const terrain = world();
const flight = simulate(terrain);
const shapes = parseShapes(new Uint8Array(gunzipSync(readFileSync(new URL("../public/world/crags.bin", import.meta.url)))));
const t0 = performance.now();
const crags = placeCrags(terrain, flight, shapes);
console.log(crags.length, "crags placed in", Math.round(performance.now() - t0), "ms");
const boxed = crags.map((k) => ({ k, b: bounds(k, shapes[k.shape]!) }));

describe("crags", () => {
  it("stand on the walls, the same every time", () => {
    expect(crags.length).toBeGreaterThan(200);
    expect(placeCrags(terrain, flight, shapes)).toEqual(crags);
    for (const k of crags) expect(k.n[1]).toBeLessThan(0.75);
  }, 30000);
  it("keep a clear tube round the film's flight", () => {
    let nearest = Infinity;
    for (const { p } of flight.samples)
      for (const { k, b } of boxed) if (Math.hypot(p[0] - b.mid[0], p[1] - b.mid[1], p[2] - b.mid[2]) < b.r + 20) nearest = Math.min(nearest, boxDistance(k, b, p));
    expect(Math.sqrt(nearest)).toBeGreaterThanOrEqual(TUBE);
  });
  it("never hold a camera or come between it and the pilot", () => {
    const bad: number[] = [];
    sightlines(terrain, flight).forEach(([eye, face], i) => {
      if (boxed.some(({ k, b }) => boxDistance(k, b, eye) < 1 || blocks(k, b, eye, face))) bad.push(i / 12);
    });
    expect(bad).toEqual([]);
  });
  it("stand little proud of what the pilot collides with", () => {
    let out = 0, seen = 0;
    for (const k of crags) {
      const pos = shapes[k.shape]!.lods[0]!.pos;
      for (let i = 0; i < pos.length; i += 3 * 7) {
        if (pos[i + 2]! <= 0) continue;
        const q = addScaled(place(k, pos[i]!, pos[i + 1]!, pos[i + 2]!), k.n, -PROUD);
        seen++;
        if (q[1] > heightAt(terrain, q[0], q[2])) out++;
      }
    }
    expect(out / seen).toBeLessThan(0.01);
  });
});
