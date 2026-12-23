import { describe, expect, it } from "vitest";
import { world } from "./world";
import { Player } from "../src/play/player";
import { dot, len, norm, quatRotate, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
const START = 44; // a steady glide, high over the couloir
const DEG = 180 / Math.PI;
/** Holds each [seconds, pitch, turn] from 44 s on. */
const fly = (...keys: [seconds: number, pitch: number, turn: number][]) => {
  const p = new Player(terrain);
  p.advance(1);
  p.action();
  while (p.clock < START) p.advance(1 / 60);
  for (const [s, pitch, turn] of keys) {
    p.input.pitch = pitch;
    p.input.turn = turn;
    for (let i = 0; i < Math.round(s * 60); i++) p.advance(1 / 60);
  }
  const s = p.flight.samples;
  const at = (t: number) => s[Math.round((START + t) * 60)]!;
  const yaw = (v: Vec3) => Math.atan2(v[2], v[0]) * DEG; // x forward, z to the right
  const see = (view: "Chase" | "Helmet", t: number) => {
    const c = p.camera(view, START + t, [0, 0, 0]);
    return yaw([c.target[0] - c.eye[0], 0, c.target[2] - c.eye[2]]);
  };
  return {
    at, see, cam: (t: number) => p.camera("Chase", START + t, [0, 0, 0]),
    /** degrees turned to the right since the keys went down */
    turned: (t: number) => yaw(at(t).v) - yaw(at(0).v),
    sunk: (t: number) => at(0).p[1] - at(t).p[1],
    speed: (t: number) => len(at(t).v) * 3.6,
    path: (t: number) => Math.asin(at(t).v[1] / len(at(t).v)) * DEG,
    all: s.filter((x) => x.t >= START),
  };
};
const D = fly([4, 0, 1]);
const W = fly([4, -1, 0]);
const WD = fly([4, -1, 1]);

describe("W and D together", () => {
  it("turn nearly as far as D alone", () => {
    // v0.9: 24 degrees in three seconds against 44
    expect(WD.turned(3)).toBeGreaterThan(0.75 * D.turned(3));
    expect(WD.turned(1)).toBeGreaterThan(4.5); // v0.9: 3
  });
  it("and dive: down, steep and faster, where D alone slows", () => {
    expect(WD.sunk(3)).toBeGreaterThan(D.sunk(3) + 18);
    expect(WD.path(3)).toBeLessThan(-43); // v0.9: -38
    expect(WD.speed(3)).toBeGreaterThan(D.speed(3) + 28);
    expect(WD.speed(4)).toBeGreaterThan(WD.speed(0) + 18);
    expect(WD.path(3)).toBeGreaterThan(W.path(3)); // the turn is paid for
  });
  it("show both keys in the body within half a second", () => {
    expect(WD.at(0.5).bank).toBeGreaterThan(D.at(0.5).bank + 0.12);
    expect(WD.at(0.5).tuck).toBeGreaterThan(0.5);
  });
  it("mirror to the left, at loads and banks a pilot can fly", () => {
    const left = fly([3, -1, -1]);
    expect(-left.turned(3)).toBeGreaterThan(0.75 * D.turned(3));
    for (const s of [...fly([9, -1, 1]).all, ...left.all]) {
      expect(s.g).toBeLessThan(2);
      expect(Math.abs(s.bank)).toBeLessThan(1.6);
    }
  });
  it("add up in either order, and each leaves the other as it was", () => {
    const late = fly([2.5, -1, 0], [2, -1, 1]);
    expect(late.turned(4.5) - late.turned(2.5)).toBeGreaterThan(24); // v0.9: 17
    const down = fly([1.5, 0, 1], [2, -1, 1]);
    const level = fly([3.5, 0, 1]);
    expect(down.speed(3.5)).toBeGreaterThan(level.speed(3.5) + 12);
    expect(down.path(3.5)).toBeLessThan(level.path(3.5) - 9);

    const onlyD = fly([2, -1, 1], [2, 0, 1]);
    expect(onlyD.at(4).bank).toBeCloseTo(D.at(4).bank, 1);
    expect(onlyD.at(4).g).toBeGreaterThan(1.4);
    const onlyW = fly([2, -1, 1], [2, -1, 0]);
    expect(Math.abs(onlyW.turned(4) - onlyW.turned(2.7))).toBeLessThan(1);
    expect(onlyW.at(4).g).toBeCloseTo(W.at(4).g, 1);
  });
});

it("one key alone flies as it did in v0.9", () => {
  const now = (f: typeof D) => [f.turned(3), f.speed(3), f.sunk(3), f.at(3).g, f.at(3).bank * DEG];
  [[D, [44.0, 144.0, 54.0, 1.37, 62]], [W, [0, 202, 90, 0.37, 0]]].forEach(([f, was]) =>
    now(f as typeof D).forEach((x, i) => expect(Math.abs(x - (was as number[])[i]!)).toBeLessThan(i === 3 ? 0.02 : 0.7)));
});

it("the cameras never swing out of the turn", () => {
  // the belly points out of a turn, and both used to look there: up to 9 degrees the wrong way as the bank came on
  const still = fly([1.2, 0, 0]);
  const dive = fly([1.2, -1, 0]);
  for (const view of ["Chase", "Helmet"] as const)
    for (const [f, plain] of [[D, still], [WD, dive]] as const) {
      for (let t = 0; t <= 1; t += 0.05) expect(f.see(view, t) - plain.see(view, t)).toBeGreaterThan(-1);
      expect(f.see(view, 1.2) - plain.see(view, 1.2)).toBeGreaterThan(view === "Chase" ? 5 : 3.5);
    }
});

it("the chase camera sees the pilot's back in a carve, with the pilot well in the picture", () => {
  for (const t of [1, 2, 3, 4]) {
    const c = WD.cam(t);
    const s = WD.at(t);
    const off = norm(sub(c.eye, s.p));
    expect(Math.asin(dot(off, quatRotate(s.q, [0, 1, 0]))) * DEG).toBeGreaterThan(9); // 4 from straight behind: edge on
    expect(Math.acos(-dot(off, norm(sub(c.target, c.eye)))) * DEG).toBeLessThan(20);
  }
});
