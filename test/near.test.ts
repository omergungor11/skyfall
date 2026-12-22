import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { world } from "./world";
import { skim } from "./skim";
import { blocks, bounds, boxDistance, parseShapes, placeCrags } from "../src/scene/crags";
import { HZ, Phase, simulate } from "../src/physics/flight";
import { gripOf, Near } from "../src/play/near";
import { Player } from "../src/play/player";
import { heightAt } from "../src/world/terrain";
import { len, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
const film = simulate(terrain);
const shapes = parseShapes(new Uint8Array(gunzipSync(readFileSync(new URL("../public/world/crags.bin", import.meta.url)))));
const boxes = placeCrags(terrain, film, shapes).map((k) => ({ k, b: bounds(k, shapes[k.shape]!) }));
const low = (want: number, side: number, seconds = 48) => skim(terrain, want, side, seconds, new Player(terrain, boxes)).p;
const HEAD: Vec3 = [0, 0.1, 0.7];

/** Low, lower, along either flank, and one into the rock. */
const flights = [[3, 0], [3, -60], [3, -30], [3, 25], [5, -60], [4, 50], [7, 0]].map(([w, s]) => ({ name: `${w} m up, ${s} m aside`, p: low(w!, s!) }));

describe("closeness", () => {
  const skimmed = flights[0]!.p;
  const near = skimmed.near;
  const s = skimmed.flight.samples;
  const mean = (pick: (i: number) => boolean, key: "grip" | "hold") => {
    const v = s.map((x, i) => (x.phase === Phase.Flight && pick(i) ? near.at(skimmed.flight, x.t)[key] : NaN)).filter((x) => !Number.isNaN(x));
    return v.reduce((a, b) => a + b, 0) / v.length;
  };
  it("rises with speed and falls with distance", () => {
    expect(gripOf(3, 55)).toBeGreaterThan(gripOf(3, 35));
    let last = 2;
    for (let d = 1; d < 60; d++) (expect(gripOf(d, 55)).toBeLessThanOrEqual(last), (last = gripOf(d, 55)));
    expect(gripOf(4, 55)).toBeGreaterThan(0.75);
    expect(gripOf(60, 55)).toBe(0);
  });
  it("grips low down and lets go in open air", () => {
    expect(mean((i) => s[i]!.agl < 5, "grip")).toBeGreaterThan(0.65);
    expect(mean((i) => s[i]!.agl > 35, "grip")).toBeLessThan(0.3);
  });
  it("barely stirs along the film's line, and not at all under the parachute", () => {
    const n = new Near(terrain, boxes);
    let sum = 0;
    let k = 0;
    for (const x of film.samples) if (x.phase === Phase.Flight) (sum += n.at(film, x.t).grip), k++;
    expect(sum / k).toBeLessThan(0.3);
    expect(n.at(film, film.events.open + 5).grip).toBeLessThan(0.02);
  }, 20000);
  it("is the same whichever way an instant is reached", () => {
    const a = new Near(terrain, boxes);
    const b = new Near(terrain, boxes);
    b.at(skimmed.flight, 45);
    for (const t of [12, 20.0033, 33.7]) expect(a.at(skimmed.flight, t)).toEqual(b.at(skimmed.flight, t));
  });
  it("costs little per recorded instant", () => {
    // against a plain look at the ground, so that a busy machine does not fail it
    const best = (run: () => void) => Math.min(...Array.from({ length: 4 }, () => { const t0 = performance.now(); run(); return performance.now() - t0; }));
    const each = best(() => new Near(terrain, boxes).at(skimmed.flight, 1)) / s.length;
    let sum = 0;
    const look = best(() => { for (const x of s) for (let k = 0; k < 40; k++) sum += heightAt(terrain, x.p[0] + k * 0.3, x.p[2] - k * 0.2); }) / s.length / 40;
    console.log("closeness", each.toFixed(3), "ms per sample,", Math.round(each / look), "looks at the ground", sum > 0 ? "" : "?");
    expect(each / look).toBeLessThan(900);
  });
});

describe.each(flights)("the chase camera, $name", ({ p }) => {
  const f = p.flight;
  const end = f.samples.length / HZ - 0.05;
  const cams = Array.from({ length: Math.floor((end - 1) * 60) }, (_, i) => {
    const t = 1 + i / 60 + 0.004;
    return { t, cam: p.camera("Chase", t, HEAD), s: f.samples[Math.min(f.samples.length - 1, Math.round(t * HZ))]! };
  });
  it("is never inside the ground or a crag", () => {
    for (const { cam } of cams) {
      expect(cam.eye[1] - heightAt(terrain, cam.eye[0], cam.eye[2])).toBeGreaterThan(0.2);
      for (const { k, b } of boxes) if (len(sub(b.mid, cam.eye)) < b.r + 1) expect(boxDistance(k, b, cam.eye)).toBeGreaterThan(0.01);
    }
  });
  it("sees the pilot past every crag, unless the pilot is in one", () => {
    let hid = 0;
    for (const { cam, s } of cams)
      for (const { k, b } of boxes) if (len(sub(b.mid, s.p)) < b.r + 12 && boxDistance(k, b, s.p) > 0.04 && blocks(k, b, cam.eye, s.p)) hid++;
    expect(hid / cams.length).toBeLessThan(0.004);
  });
  it("moves and zooms without a jump", () => {
    let worst = 0;
    for (let i = 1; i < cams.length; i++) {
      const [a, b] = [cams[i - 1]!, cams[i]!];
      const rel = (x: typeof a) => sub(x.cam.eye, p.flight.samples[0] && at(x.t));
      // the plain follow camera swings round as the pilot tips forward off the edge: that is its own business
      if (a.t < f.events.exit + 5) continue;
      // and through a crag, which v0.8 is to make solid, it has to get out of the way in a hurry
      const inRock = boxes.some(({ k, b: x }) => len(sub(x.mid, a.s.p)) < x.r + 12 && boxDistance(k, x, a.s.p) < 9);
      worst = Math.max(worst, len(sub(rel(b), rel(a))) * (inRock ? 0.6 : 1));
      expect(Math.abs(b.cam.fov - a.cam.fov)).toBeLessThan(1);
    }
    console.log("largest step against the pilot", worst.toFixed(2), "m");
    expect(worst).toBeLessThan(0.4);
  });
  const at = (t: number): Vec3 => {
    const u = t * HZ;
    const i = Math.min(f.samples.length - 2, Math.floor(u));
    return f.samples[i]!.p.map((x, k) => x + (f.samples[i + 1]!.p[k]! - x) * (u - i)) as Vec3;
  };
});
