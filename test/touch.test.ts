import { describe, expect, it } from "vitest";
import { REACH, Stick } from "../src/play/touch";

describe("the thumb's stick", () => {
  it("rests where the thumb comes down and minds small tremors not at all", () => {
    const s = new Stick();
    s.take(1, 300, 200);
    s.move(1, 304, 196);
    expect(Math.abs(s.turn) + Math.abs(s.pitch)).toBe(0);
  });
  it("gives a dive and a turn in full at once, as W and D do", () => {
    const s = new Stick();
    s.take(1, 300, 200);
    s.move(1, 300 + REACH, 200 - REACH);
    expect([s.turn, s.pitch]).toEqual([1, -1]);
    s.move(1, 300 - REACH, 200 + REACH);
    expect([s.turn, s.pitch]).toEqual([-1, 1]);
  });
  it("turns back at once however far the thumb had gone", () => {
    const s = new Stick();
    s.take(1, 100, 100);
    s.move(1, 400, 100);
    expect(s.turn).toBe(1);
    s.move(1, 400 - REACH, 100);
    expect(s.turn).toBe(0);
  });
  it("belongs to one finger until that is lifted", () => {
    const s = new Stick();
    s.take(1, 100, 100);
    expect(s.take(2, 500, 100)).toBe(false);
    s.move(2, 900, 100);
    s.drop(2);
    s.move(1, 160, 100);
    expect(s.turn).toBeGreaterThan(0.9);
    s.drop(1);
    expect([s.turn, s.pitch, s.id]).toEqual([0, 0, null]);
  });
});
