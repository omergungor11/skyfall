import { describe, expect, it } from "vitest";
import { world } from "./world";
import { Player } from "../src/play/player";
import { NEVER, Phase, STAND } from "../src/physics/flight";
import type { Sample } from "../src/physics/flight";
import { couloir, EDGE_X, heightAt } from "../src/world/terrain";

const terrain = world();
const floor = heightAt(terrain, 450, -308);
const fly = (steer: (p: Player, s: Sample) => void, seconds = 200) => {
  const p = new Player(terrain);
  p.advance(1);
  p.action();
  const done = () => p.over || (p.sim.outcome !== "" && p.clock > p.flight.events.land + 1);
  for (let i = 0; i < seconds * 60 && !done(); i++) {
    steer(p, p.flight.samples.at(-1)!);
    p.advance(1 / 60);
  }
  return p;
};
/** Someone with four keys and ordinary eyes: aims 120 m down the line, taps left or right, pulls when told to. */
const person = (flare: number) => (p: Player, s: Sample) => {
  const h = Math.hypot(s.v[0], s.v[2]) || 1;
  if (p.sim.phase <= Phase.Flight) {
    const x = s.p[0] + 120;
    const dz = (x < 0 ? couloir(x - EDGE_X) : -308) - s.p[2];
    const off = (s.v[0] * dz - s.v[2] * 120) / h / Math.hypot(120, dz);
    p.input.turn = off > 0.06 ? 1 : off < -0.06 ? -1 : 0;
    // a dive is let go two seconds of sink before the old 60 m mark: it is much faster than it was
    p.input.pitch = s.agl < 25 ? 1 : s.agl > 60 + 2 * Math.max(0, -s.v[1] - 20) && s.p[0] < -300 ? -1 : 0;
    if (p.hint(floor).startsWith("Space now")) p.action();
  } else {
    p.input.turn = 0;
    p.input.pitch = s.agl < flare ? 1 : 0;
  }
};

describe("the player's flight", () => {
  it("waits on the edge until told to jump", () => {
    const p = new Player(terrain);
    p.advance(0.5);
    for (let i = 0; i < 600; i++) p.advance(1 / 60);
    expect(p.sim.phase).toBe(Phase.Ready);
    expect(p.flight.events.exit).toBe(NEVER);
    p.action();
    for (let i = 0; i < 90; i++) p.advance(1 / 60);
    expect(p.sim.phase).toBe(Phase.Exit);
  });
  it("leaves the rock without a jerk", () => {
    const s = fly(() => {}, 3).flight.samples;
    for (let i = 1; i < s.length; i++) expect(Math.hypot(...s[i]!.p.map((x, k) => x - s[i - 1]!.p[k]!))).toBeLessThan(0.45);
  });
  it("clears the wall hands-off", () => {
    const p = fly(() => {}, 40);
    expect(p.over).toBe(false);
  });
  it("turns the way the key says", () => {
    const heading = (turn: number) => {
      const p = fly((q) => (q.input.turn = q.clock > 40 ? turn : 0), 43);
      const v = p.flight.samples.at(-1)!.v;
      return Math.atan2(v[2], v[0]);
    };
    // x forward, z to the right
    expect(heading(1)).toBeGreaterThan(heading(0) + 0.3);
    expect(heading(-1)).toBeLessThan(heading(0) - 0.3);
  });
  it("answers a key at once, a tap gently, and lets go as fast", () => {
    const bank = (hold: number, at: number) => {
      const p = fly((q) => (q.input.turn = q.clock > 40 && q.clock < 40 + hold ? 1 : 0), 39 + at);
      return p.flight.samples.at(-1)!.bank;
    };
    expect(bank(9, 0.5)).toBeGreaterThan(0.6);
    expect(Math.max(bank(0.1, 0.2), bank(0.1, 0.3), bank(0.1, 0.4))).toBeLessThan(0.45);
    expect(Math.abs(bank(1, 1.6))).toBeLessThan(0.15);
  });
  it("loads the suit in a turn, within what a body stands", () => {
    const s = fly((q) => (q.input.turn = q.clock > 40 ? 1 : 0), 42).flight.samples.at(-1)!;
    expect(s.g).toBeGreaterThan(1.25);
    const all = fly((q) => { q.input.turn = Math.sin(q.clock * 2) > 0 ? 1 : -1; q.input.pitch = Math.sin(q.clock * 3.1) > 0 ? 1 : -1; }, 60).flight.samples;
    for (const x of all) if (x.phase === Phase.Flight) expect(x.g).toBeLessThan(4);
  });
  it("can be flown to the meadow with four keys, and a flare makes the difference", () => {
    const soft = fly(person(7));
    expect(soft.sim.outcome).toBe("landed");
    expect(soft.sim.touch).toBeLessThan(4.5);
    const none = fly(person(0));
    expect(none.sim.touch).toBeGreaterThan(soft.sim.touch + 1.5);
  });
  it("ends at the rock", () => {
    const p = fly((q) => (q.input.pitch = -1));
    expect(p.sim.outcome).toBe("rock");
    const n = p.flight.samples.length;
    p.advance(1);
    expect(p.flight.samples.length).toBe(n);
    p.restart();
    expect(p.sim.phase).toBe(Phase.Ready);
    expect(p.flight.samples.at(-1)!.agl).toBeCloseTo(STAND, 1);
  });
});
