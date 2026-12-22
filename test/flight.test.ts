import { describe, expect, it } from "vitest";
import { EDGE_X, generateTerrain, heightAt, WATER_Y } from "../src/world/terrain";
import { Phase, simulate } from "../src/physics/flight";
import { airDensity, G, steadyGlide } from "../src/physics/aero";

const terrain = generateTerrain(2048);
const f = simulate(terrain);
const deg = Math.PI / 180;
const at = (t: number) => f.samples[Math.min(f.samples.length - 1, Math.round(t * f.hz))]!;
const flying = f.samples.filter((s) => s.phase === Phase.Flight);

describe("aerodynamics", () => {
  it("matches the standard atmosphere", () => {
    expect(airDensity(0)).toBeCloseTo(1.225, 3);
    expect(airDensity(2000)).toBeCloseTo(1.007, 2);
  });
  it("has a believable wingsuit polar", () => {
    const best = Math.max(...Array.from({ length: 50 }, (_, i) => steadyGlide((i + 1) * deg, 1000).ratio));
    expect(best).toBeGreaterThan(2.2);
    expect(best).toBeLessThan(3.2);
    const cruise = steadyGlide(16 * deg, 1000).v * 3.6;
    expect(cruise).toBeGreaterThan(130);
    expect(cruise).toBeLessThan(190);
  });
});

describe("flight", () => {
  it("falls like a stone in the first second", () => {
    const a = at(f.events.exit + 0.1);
    const b = at(f.events.exit + 0.9);
    expect((a.v[1] - b.v[1]) / 0.8).toBeCloseTo(G, 0);
  });
  it("never gains total energy beyond what the wind can give", () => {
    const e = (s: (typeof flying)[number]) => G * s.p[1] + 0.5 * (s.v[0] ** 2 + s.v[1] ** 2 + s.v[2] ** 2);
    for (let i = 60; i < flying.length; i += 60) expect(e(flying[i]!)).toBeLessThan(e(flying[i - 60]!) + 5);
  });
  it("stays off the rock but close to it", () => {
    expect(f.minClearance).toBeGreaterThan(6);
    const near = flying.filter((s) => s.agl < 45).length / flying.length;
    expect(near).toBeGreaterThan(0.4);
  });
  it("keeps speed and load factor humanly possible", () => {
    const v = Math.max(...flying.map((s) => Math.hypot(...s.v))) * 3.6;
    expect(v).toBeGreaterThan(190);
    expect(v).toBeLessThan(290);
    expect(Math.max(...f.samples.map((s) => s.g))).toBeLessThan(6);
  });
  it("opens high enough and lands softly on the meadow", () => {
    expect(at(f.events.open).agl).toBeGreaterThan(120);
    const l = at(f.events.land - 0.05);
    expect(-l.v[1]).toBeLessThan(3);
    expect(Math.hypot(l.v[0], l.v[2])).toBeLessThan(9);
    const slope = Math.abs(heightAt(terrain, l.p[0] + 5, l.p[2]) - heightAt(terrain, l.p[0] - 5, l.p[2])) / 10;
    expect(slope).toBeLessThan(0.1);
    expect(heightAt(terrain, l.p[0], l.p[2])).toBeGreaterThan(WATER_Y);
    expect(l.p[0]).toBeGreaterThan(EDGE_X + 2500);
  });
  it("is deterministic", () => {
    const g = simulate(terrain);
    expect(g.samples.length).toBe(f.samples.length);
    expect(g.samples.at(-1)!.p).toEqual(f.samples.at(-1)!.p);
  });
});
