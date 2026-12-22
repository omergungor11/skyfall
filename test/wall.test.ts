import { describe, expect, it } from "vitest";
import { whoosh, wallSound } from "../src/audio/wall";
import { world } from "./world";
import { skim } from "./skim";
import { Phase } from "../src/physics/flight";

const { p } = skim(world(), 3, 0);
const f = p.flight;
const heard = f.samples.filter((s) => s.phase === Phase.Flight).map((s) => ({ s, c: p.near.at(f, s.t), m: wallSound(p.near.at(f, s.t), s) }));

describe("the sound of the wall", () => {
  const mean = (x: typeof heard, of: (h: (typeof heard)[number]) => number) => x.reduce((a, h) => a + of(h), 0) / x.length;
  const close = heard.filter((h) => h.c.grip > 0.8);
  const far = heard.filter((h) => h.c.grip < 0.15);
  it("is louder, brighter and nearer as rock comes near", () => {
    expect(mean(close, (h) => h.m.bright.gain)).toBeGreaterThan(20 * mean(far, (h) => h.m.bright.gain));
    expect(mean(close, (h) => h.m.bright.freq)).toBeGreaterThan(2 * mean(far, (h) => h.m.bright.freq));
    expect(mean(close, (h) => h.m.delay)).toBeLessThan(0.5 * mean(far, (h) => h.m.delay));
  });
  it("comes from the side the wall is on", () => {
    for (const { c, m } of heard) if (Math.abs(m.pan) > 0.02) expect(Math.sign(m.pan)).toBe(Math.sign(c.side));
    expect(Math.max(...heard.map((h) => Math.abs(h.m.pan)))).toBeGreaterThan(0.3);
  });
  it("opens up when the ground drops away, and only then", () => {
    expect(Math.max(...heard.map((h) => h.m.open.gain))).toBeGreaterThan(0.2);
    for (const { c, m } of heard) if (c.relief < 0.01) expect(m.open.gain).toBeLessThan(0.02);
  });
  it("never steps", () => {
    for (let i = 1; i < heard.length; i++) {
      expect(Math.abs(heard[i]!.m.bright.gain - heard[i - 1]!.m.bright.gain)).toBeLessThan(1);
      expect(Math.abs(heard[i]!.m.pan - heard[i - 1]!.m.pan)).toBeLessThan(0.25);
    }
  });
  it("sends a passing outcrop by with falling pitch, from its side, and starts and ends in silence", () => {
    const at = (u: number) => whoosh({ t: 0, side: -1, strength: 1 }, u);
    expect(at(0).gain).toBe(0);
    expect(at(1).gain).toBeCloseTo(0);
    expect(at(0.2).gain).toBeGreaterThan(1);
    for (let u = 0.1; u <= 1; u += 0.1) expect(at(u).freq).toBeLessThan(at(u - 0.1).freq);
    expect(at(0.5).pan).toBeLessThan(-0.5);
  });
});
