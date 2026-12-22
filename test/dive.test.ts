import { describe, expect, it } from "vitest";
import { world } from "./world";
import { Player } from "../src/play/player";
import { Phase } from "../src/physics/flight";
import type { Sample } from "../src/physics/flight";
import { airSound, shutter } from "../src/play/dive";
import { poseAt } from "../src/scene/rig";
import { cross, dot, len, norm, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
/** Seconds of [pitch, turn] from 44 s on, high over the couloir. */
const START = 44;
const fly = (keys: [seconds: number, pitch: number, turn?: number][]) => {
  const p = new Player(terrain);
  p.advance(1);
  p.action();
  while (p.clock < START) p.advance(1 / 60);
  for (const [s, pitch, turn = 0] of keys) {
    p.input.pitch = pitch;
    p.input.turn = turn;
    for (let i = 0; i < s * 60; i++) p.advance(1 / 60);
  }
  const since = p.flight.samples.filter((s) => s.t >= START);
  return { p, since, at: (k: number) => since[Math.round(k * 60)]! };
};
const kmh = (s: Sample) => len(s.v) * 3.6;
const path = (s: Sample) => (Math.asin(s.v[1] / len(s.v)) * 180) / Math.PI;

describe("a dive", () => {
  const arc = fly([[5, -1], [7, 1], [1, 0]]);
  it("gains speed far sooner than the open suit did", () => {
    // v0.6: 189 km/h and 40 degrees down after 3 s, 214 and 47 after 5
    expect(kmh(arc.at(3))).toBeGreaterThan(200);
    expect(kmh(arc.at(5))).toBeGreaterThan(238);
    expect(path(arc.at(3))).toBeLessThan(-50);
    expect(path(arc.at(5))).toBeLessThan(-60);
  });
  it("takes the weight off at once", () => {
    for (let k = 0.5; k < 3; k += 0.25) expect(arc.at(k).g).toBeLessThan(0.45);
  });
  it("never beats the fastest wingsuit flight on record", () => {
    const long = fly([[14, -1]]).since;
    expect(Math.max(...long.map(kmh))).toBeGreaterThan(300);
    expect(Math.max(...long.map(kmh))).toBeLessThan(397);
  });
  it("turns into height when pulled out, heavily but within what a body stands", () => {
    const pull = arc.since.slice(300);
    const low = Math.min(...pull.map((s) => s.p[1]));
    const after = pull.slice(pull.findIndex((s) => s.p[1] === low));
    expect(Math.max(...after.map((s) => s.p[1])) - low).toBeGreaterThan(25); // v0.6: none
    const g = Math.max(...pull.map((s) => s.g));
    expect(g).toBeGreaterThan(2.7);
    expect(g).toBeLessThan(3.6);
    expect(Math.min(...after.map((s) => s.g))).toBeLessThan(0.6); // the float over the top
  });
  it("comes out gently when the key is only let go", () => {
    const s = fly([[5, -1], [3, 0]]).since.slice(300);
    expect(Math.max(...s.map((x) => x.g))).toBeLessThan(2);
    expect(path(s.at(-1)!)).toBeGreaterThan(-50);
  });
  it("still turns while diving", () => {
    const h = (turn: number) => {
      const v = fly([[5, -1, turn]]).since.at(-1)!.v;
      return Math.atan2(v[2], v[0]);
    };
    expect(h(1) - h(0)).toBeGreaterThan(0.5);
    expect(h(-1) - h(0)).toBeLessThan(-0.5);
  });
  it("shows in the body within a fifth of a second and without a step", () => {
    expect(arc.at(0.2).tuck).toBeGreaterThan(0.25);
    expect(arc.at(5.2).flare).toBeGreaterThan(0.25);
    for (let i = 1; i < arc.since.length; i++)
      for (const k of ["tuck", "flare"] as const) expect(Math.abs(arc.since[i]![k] - arc.since[i - 1]![k])).toBeLessThan(0.11);
    expect(arc.since.every((s) => s.phase === Phase.Flight)).toBe(true);
  });
});

describe("the cameras in a dive", () => {
  const { p } = fly([[5, -1], [7, 1], [2, 0], [1.5, -1, 1], [1.5, 1, -1], [2, 0]]);
  const f = p.flight;
  const from = START - 0.5;
  const to = f.samples.at(-2)!.t;
  const see = (view: "Chase" | "Helmet", t: number) => {
    const c = p.camera(view, t, [0, 0, 0]);
    const s = f.samples[Math.round(t * f.hz)]!;
    return { ...c, off: sub(c.eye, s.p), dir: norm(sub(c.target, c.eye)) };
  };
  const angle = (a: Vec3, b: Vec3) => (Math.atan2(len(cross(a, b)), dot(a, b)) * 180) / Math.PI;
  it("move without a jump", () => {
    for (const view of ["Chase", "Helmet"] as const) {
      let was = see(view, from);
      let turned = 0;
      for (let i = Math.round(from * 60) + 1; i < to * 60; i++) {
        const now = see(view, i / 60);
        expect(len(sub(now.off, was.off))).toBeLessThan(0.3); // the pilot's own path not counted
        expect(Math.abs(now.fov - was.fov)).toBeLessThan(0.75);
        expect(Math.abs((now.load ?? 0) - (was.load ?? 0))).toBeLessThan(0.08);
        turned = Math.max(turned, angle(now.dir, was.dir));
        was = now;
      }
      expect(turned).toBeLessThan(2.2); // degrees in a sixtieth of a second
    }
  });
  it("answer for any instant, whatever was asked before", () => {
    for (const view of ["Chase", "Helmet"] as const)
      for (const t of [45.31, 49.2, 51]) {
        const a = p.camera(view, t, [0, 0, 0]);
        p.camera(view, 60, [0, 0, 0]);
        expect(p.camera(view, t, [0, 0, 0])).toEqual(a);
        expect(len(sub(p.camera(view, t - shutter(f.samples[0]!), [0, 0, 0]).eye, a.eye))).toBeLessThan(1);
      }
  });
  it("tell the story: left behind, wide open, pressed in", () => {
    const still = see("Chase", START);
    const full = see("Chase", START + 5);
    const pull = see("Chase", START + 6.5);
    expect(full.fov).toBeGreaterThan(still.fov + 9);
    expect(len(full.off)).toBeLessThan(len(still.off) - 1);
    expect(see("Chase", START + 0.8).off[1]).toBeGreaterThan(still.off[1] + 1.5);
    expect(pull.off[1]).toBeLessThan(full.off[1] - 2);
    expect(see("Helmet", START + 5).fov).toBeGreaterThan(see("Helmet", START).fov + 9);
    expect(pull.load!).toBeGreaterThan(0.6);
    expect(still.load!).toBeLessThan(0.05);
  });
  it("leave the glide alone", () => {
    const calm = fly([[1, 0]]).p;
    expect(calm.camera("Helmet", START, [0, 0, 0]).fov).toBeCloseTo(92, 0);
    expect(calm.camera("Chase", START, [0, 0, 0]).load).toBeLessThan(0.02);
  });
});

it("never folds a wing through the body", () => {
  const { p, since } = fly([[4, -1], [2, 1], [0.5, 0], [3, -1, 1], [2, 1, -1]]);
  for (const s of since) {
    const { joints: j, axes: [X, , Z] } = poseAt(s, p.flight);
    const at = (i: number): Vec3 => [j[i * 3]!, j[i * 3 + 1]!, j[i * 3 + 2]!];
    [-1, 1].forEach((d, i) => {
      const [elbow, wrist, hip, knee, ankle] = [1, 2, 3, 4, 5].map((k) => at(i * 7 + k)) as [Vec3, Vec3, Vec3, Vec3, Vec3];
      const out = (v: Vec3) => dot(v, X) * d;
      expect(out(sub(elbow, hip))).toBeGreaterThan(0.12); // arms stay outside the trunk
      expect(out(sub(wrist, knee))).toBeGreaterThan(0.1); // and hands outside the legs
      expect(out(ankle)).toBeGreaterThan(0.08); // legs do not cross
      // the trailing edge stays behind the arm all along the span: root on the thigh, tip below the wrist
      const root = hip.map((h, k) => h * 0.48 + knee[k]! * 0.52) as Vec3;
      expect(dot(sub(elbow, root), Z)).toBeGreaterThan(0.25);
    });
  }
});

it("sounds like the arc feels", () => {
  const { at } = fly([[5, -1], [7, 1], [1.5, 0]]);
  const hear = (k: number) => airSound(at(k), 1, 1);
  const [glide, full, pull, top] = [hear(0), hear(5), hear(6.5), hear(13)];
  expect(full.roar.gain).toBeGreaterThan(4 * glide.roar.gain);
  expect(full.scream.gain).toBeGreaterThan(4 * glide.scream.gain);
  expect(full.scream.freq).toBeGreaterThan(1.3 * glide.scream.freq);
  expect(full.cloth.beat).toBeGreaterThan(1.5 * glide.cloth.beat);
  expect(pull.rumble.gain).toBeGreaterThan(0.5);
  expect(full.rumble.gain).toBe(0);
  expect(top.hush).toBeLessThan(0.35);
  expect(top.roar.gain + top.scream.gain + top.rumble.gain).toBeLessThan(0.05);
  expect(glide.hush).toBe(1);
});
