import { describe, expect, it } from "vitest";
import { world } from "./world";
import { Player } from "../src/play/player";
import { Phase } from "../src/physics/flight";
import type { Sample } from "../src/physics/flight";
import { len } from "../src/math/vec";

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
