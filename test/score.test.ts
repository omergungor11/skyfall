import { describe, expect, it } from "vitest";
import { fly, ringer } from "./bot";
import { full } from "./full";
import { NEVER } from "../src/physics/flight";
import { Course, gatesOf, RADIUS } from "../src/play/gates";
import type { Player } from "../src/play/player";
import { read, write } from "../src/play/record";
import { MOST, scoreOf } from "../src/play/score";
import { heightAt } from "../src/world/terrain";
import { cross, len, norm, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const w = full();
const course = new Course(gatesOf(w.film, w.terrain, w.solids));
const target = w.terrain.route.target;
const flown = (wait: number, over?: (p: Player) => void) => {
  const eyes = ringer(course, target, heightAt(w.terrain, ...target));
  return fly(w.player(), (p) => (eyes(p), over?.(p)), wait);
};
const score = (p: Player, c = course) => scoreOf(p, c, target);

describe("the gates", () => {
  it("are eight on the film's route, a few seconds apart, and the film flies in sight of them", () => {
    expect(course.gates.length).toBe(8);
    expect(course.passes(w.film).every((t) => t !== null)).toBe(true);
    const far = course.gates.slice(1).map((g, i) => len(sub(g.p, course.gates[i]!.p)));
    expect(Math.min(...far)).toBeGreaterThan(200);
    expect(Math.max(...far)).toBeLessThan(500);
  });
  it("stand clear of the ground, of rock and of trees", () => {
    for (const g of course.gates) {
      const right = norm(cross(g.way, [0, 1, 0])), up = cross(right, g.way);
      for (let a = 0; a < 6.28; a += 0.05) {
        const at = (r: number) => g.p.map((v, k) => v + r * (right[k]! * Math.cos(a) + up[k]! * Math.sin(a))) as Vec3;
        const q = at(RADIUS + 1);
        expect(q[1] - heightAt(w.terrain, q[0], q[2])).toBeGreaterThan(1);
        expect(w.player().near.closest({ ...w.film, samples: [{ ...w.film.samples[1000]!, p: at(RADIUS) }] }, 0, 1)).toBeGreaterThan(1);
      }
    }
  });
  it("are the same without walls to hit, for a computer that has none", () => {
    expect(gatesOf(w.film, w.terrain)).toEqual(course.gates);
  });
  it("can all be flown through with four keys, on one flight", () => {
    for (const wait of [1, 2.3, 4, 9]) expect(course.passes(flown(wait).flight).filter((t) => t !== null).length, `after ${wait} s on the edge`).toBe(8);
  }, 30000);
  it("know who went by outside", () => {
    const p = flown(1, (q) => q.clock > 25 && (q.input.turn = 0));
    const n = course.passes(p.flight).filter((t) => t !== null).length;
    expect(n).toBeGreaterThan(1);
    expect(n).toBeLessThan(8);
  });
});

describe("the score", () => {
  const p = flown(1);
  const s = score(p);
  it("tells what was flown", () => {
    console.log(s);
    expect(p.sim.outcome).toBe("landed");
    expect([s.gates, s.of]).toEqual([8, 8]);
    expect(s.total).toBe(Object.values(s.points).reduce((a, b) => a + b, 0));
    expect(Object.values(MOST).reduce((a, b) => a + b, 0)).toBe(10000);
    expect(s.close).toBeGreaterThan(1);
    expect(s.close).toBeLessThanOrEqual(p.flight.minClearance + 0.5);
    expect(s.touch).toBe(p.sim.touch);
    expect(s.off).toBeLessThan(120);
  });
  it("is the same for the same record, however it is flown again", () => {
    for (const frame of [1 / 60, 0.031, 0.007]) {
      const q = w.player();
      q.cue = read(write(p.run));
      q.restart();
      while (q.flight.samples.length < p.flight.samples.length) q.advance(frame);
      expect(score(q, new Course(course.gates))).toEqual(s);
    }
  }, 30000);
  it("gives nothing for landing or closeness to one who hit the mountain", () => {
    const q = flown(1, (o) => o.clock > 30 && (o.input.pitch = -1));
    expect(q.sim.outcome).toBe("rock");
    const c = score(q);
    expect([c.touch, c.off, c.close, c.points.touch, c.points.off, c.points.close]).toEqual([null, null, 0, 0, 0, 0]);
    expect(c.total).toBeGreaterThan(0);
    expect(c.total).toBeLessThan(s.total);
  });
  it("holds for one who went nowhere", () => {
    const q = w.player();
    q.advance(2);
    expect(q.flight.events.exit).toBe(NEVER);
    expect(score(q)).toMatchObject({ total: 0, gates: 0, close: 0, touch: null });
  });
});
