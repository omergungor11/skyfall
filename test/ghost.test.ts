import { expect, test } from "vitest";
import { sampleFlight } from "../src/film/director";
import { NEVER } from "../src/physics/flight";
import { beside, pack, unpack } from "../src/play/ghost";
import { Course, gatesOf } from "../src/play/gates";
import { heightAt } from "../src/world/terrain";
import { len, sub } from "../src/math/vec";
import { fly, ringer } from "./bot";
import { full } from "./full";

const w = full();
const course = new Course(gatesOf(w.film, w.terrain, w.solids));
const { target, leap } = w.terrain.route;
const flown = fly(w.player(), ringer(course, target, heightAt(w.terrain, ...target)), 2.3);
const way = pack(flown.flight)!;
const ghost = unpack(way, leap)!;
const e = flown.flight.events;

test("a kept way is where the pilot was, to a hand's breadth", () => {
  let worst = 0;
  for (let t = e.exit; t < e.deploy - 0.2; t += 0.031) {
    const at = beside(ghost, flown.flight, t)!;
    worst = Math.max(worst, len(sub(sampleFlight(ghost, at).p, sampleFlight(flown.flight, t).p)));
  }
  expect(worst).toBeLessThan(0.15);
  expect(way.length).toBeLessThan(100_000);
});

test("both jump together, and it is gone before the jump and once its canopy is out", () => {
  const other = fly(w.player(), () => {}, 6);
  const x = other.flight.events.exit;
  expect(beside(ghost, other.flight, x)).toBeCloseTo(ghost.events.exit, 6);
  expect(beside(ghost, other.flight, x - 3)).toBeNull();
  expect(beside(ghost, other.flight, x + e.deploy - e.exit + 1)).toBeNull();
  expect(beside(ghost, w.player().flight, 0)).toBeNull(); // still standing there
});

test("it went through the same gates at the same times", () => {
  const mine = course.passes(flown.flight).map((t) => t! - e.exit);
  const theirs = course.passes(ghost).map((t) => t! - ghost.events.exit);
  theirs.forEach((t, i) => expect(Math.abs(t - mine[i]!)).toBeLessThan(0.05));
});

test("nothing is kept of a flight without a jump, and nothing read from other text", () => {
  const stood = w.player();
  stood.advance(5);
  expect(stood.flight.events.exit).toBe(NEVER);
  expect(pack(stood.flight)).toBeNull();
  const bits = (v: number[]) => btoa(String.fromCharCode(...new Uint8Array(new Float32Array(v).buffer)));
  for (const bad of [null, "", "x", "%%%", way.slice(0, 1000), way + way + way + way + way + way, bits(Array(8 + 23 * 5).fill(NaN)), bits(Array(8 + 23 * 5).fill(Infinity))]) expect(unpack(bad, leap)).toBeNull();
});
