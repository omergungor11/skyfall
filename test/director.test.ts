import { describe, expect, it } from "vitest";
import { world } from "./world";
import { heightAt } from "../src/world/terrain";
import { simulate } from "../src/physics/flight";
import { Director, sampleFlight } from "../src/film/director";
import { viewProj } from "../src/gfx/renderer";
import { add, len, quatRotate, sub } from "../src/math/vec";

const terrain = world();
const flight = simulate(terrain);
const film = new Director(flight, terrain);
const BAR = 16 / 9 / 2.39; // visible half-height once the letterbox is on

let start = 0;
const shots = film.shots.map((s) => ({ s, start: (start += s.dur) - s.dur }));

/** The face is what a shot is framed on, not the hips. */
const head = (t: number) => {
  const h = sampleFlight(flight, t);
  return add(h.p, quatRotate(h.q, [0, 0, 0.6]));
};

describe.each(shots.filter((x) => x.s.name !== "pov"))("shot $s.name", ({ s, start }) => {
  const frames = Array.from({ length: Math.floor(s.dur * 24) }, (_, i) => {
    const at = film.at(start + i / 24 + 1e-3);
    return { cam: s.cam(at.sim, at.x), hero: head(at.sim) };
  });
  it("keeps the camera out of the rock", () => {
    for (const { cam } of frames) expect(cam.eye[1] - heightAt(terrain, cam.eye[0], cam.eye[2])).toBeGreaterThan(0.35);
  });
  it("keeps the pilot in frame", () => {
    let seen = 0;
    for (const { cam, hero } of frames) {
      const { vp } = viewProj(cam, 16 / 9);
      const p = sub(hero, cam.eye);
      const c = [0, 1, 3].map((r) => vp[r]! * p[0] + vp[4 + r]! * p[1] + vp[8 + r]! * p[2] + vp[12 + r]!);
      if (c[2]! > 0 && Math.abs(c[0]! / c[2]!) < 0.95 && Math.abs(c[1]! / c[2]!) < BAR) seen++;
    }
    expect(seen / frames.length).toBeGreaterThan(0.9);
  });
  it("has a clear line of sight most of the time", () => {
    let clear = 0;
    for (const { cam, hero } of frames) {
      let ok = true;
      const d = sub(hero, cam.eye);
      for (let k = 0.05; k < 0.96 && ok; k += 0.03)
        ok = cam.eye[1] + d[1] * k > heightAt(terrain, cam.eye[0] + d[0] * k, cam.eye[2] + d[2] * k);
      if (ok) clear++;
    }
    expect(clear / frames.length).toBeGreaterThan(0.85);
  });
  it("moves without jumps", () => {
    const step = frames.slice(1).map((f, i) => len(sub(f.cam.eye, frames[i]!.cam.eye)));
    for (let i = 1; i < step.length; i++) expect(Math.abs(step[i]! - step[i - 1]!)).toBeLessThan(0.9);
  });
});
