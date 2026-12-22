import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { world } from "./world";
import { bounds, drawnPoint, parseShapes, placeCrags } from "../src/scene/crags";
import type { Crag } from "../src/scene/crags";
import { placeStone, placeStones, SOLID, boulder, SHAPES } from "../src/scene/stones";
import type { Stone } from "../src/scene/stones";
import { BODY, bodyAt, Solids } from "../src/play/hit";
import type { Obstacles } from "../src/play/hit";
import { Player } from "../src/play/player";
import { Phase, simulate } from "../src/physics/flight";
import type { Sample } from "../src/physics/flight";
import { couloir, EDGE_X, heightAt } from "../src/world/terrain";
import { add, addScaled, cross, len, norm, quatRotate, scale, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
const film = simulate(terrain);
const shapes = parseShapes(new Uint8Array(gunzipSync(readFileSync(new URL("../public/world/crags.bin", import.meta.url)))));
const crags = placeCrags(terrain, film, shapes).map((k) => ({ k, b: bounds(k, shapes[k.shape]!), s: shapes[k.shape]! }));
const stones = placeStones(terrain, film);

/** Distance from a point to a triangle, by the textbook's seven regions: its own reading, not the game's. */
const toTri = (p: Vec3, a: Vec3, b: Vec3, c: Vec3): number => {
  const dot = (x: Vec3, y: Vec3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const n = norm(cross(sub(b, a), sub(c, a)));
  const q = addScaled(p, n, -dot(sub(p, a), n));
  const inside = [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v!, u!), sub(q, u!)), n) >= 0);
  if (inside) return len(sub(p, q));
  return Math.min(...[[a, b], [b, c], [c, a]].map(([u, v]) => {
    const d = sub(v!, u!);
    const k = Math.min(1, Math.max(0, dot(sub(p, u!), d) / dot(d, d)));
    return len(sub(p, addScaled(u!, d, k)));
  }));
};
/** The finest mesh of a crag, as the GPU lays it. */
const drawnTris = (k: Crag): Vec3[][] => {
  const s = shapes[k.shape]!;
  const { pos, idx } = s.lods[0]!;
  const at = (i: number) => drawnPoint(k, s, pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
  return Array.from({ length: idx.length / 3 }, (_, i) => [at(idx[i * 3]!), at(idx[i * 3 + 1]!), at(idx[i * 3 + 2]!)]);
};
const stoneTris = (q: Stone): Vec3[][] => {
  const m = boulder(SHAPES[q.shape]!, 3);
  const at = (i: number) => placeStone(q, m[i]!, m[i + 1]!, m[i + 2]!);
  return Array.from({ length: m.length / 9 }, (_, i) => [at(i * 9), at(i * 9 + 3), at(i * 9 + 6)]);
};
/** Metres of air between the body's skin and the nearest of the triangles. */
const air = (body: Float64Array, tris: Vec3[][]): number => {
  let best = Infinity;
  BODY.forEach((s, i) => {
    const p: Vec3 = [body[i * 3]!, body[i * 3 + 1]!, body[i * 3 + 2]!];
    for (const [a, b, c] of tris) if (len(sub(p, a!)) - 8 < best) best = Math.min(best, toTri(p, a!, b!, c!) - s[3]);
  });
  return best;
};

/** A body lying flat, head towards `way`, flown in a straight line a physics tick at a time; stops at the first touch. */
const run = (solids: Solids, from: Vec3, way: Vec3, metres: number, speed = 60, offset = 0) => {
  const z = norm(way);
  const x = norm(cross(Math.abs(z[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], z));
  const y = cross(z, x);
  const step = speed / 240;
  let prev = bodyAt(addScaled(from, z, offset * step), x, y, z);
  for (let d = step * (1 + offset); d <= metres; d += step) {
    const now = bodyAt(addScaled(from, z, d), x, y, z);
    const hit = solids.touch(prev, now);
    if (hit) return { hit, last: prev, at: now, d };
    prev = now;
  }
  return null;
};

/** Crags whose front can be reached square on without running into anything else first. */
const fronts = crags.filter((_, i) => i % 9 === 0).map(({ k, s }) => ({ k, s, from: addScaled(k.c, k.n, 9) }));

describe("a crag", () => {
  it("is solid where it is seen: the body stops at its surface", () => {
    const gaps: number[] = [];
    for (const { k, s, from } of fronts.slice(0, 40)) {
      const solids = new Solids({ crags: [{ k, s }] });
      const got = run(solids, from, scale(k.n, -1), 14);
      if (!got) continue;
      gaps.push(air(got.at, drawnTris(k)));
    }
    gaps.sort((a, b) => a - b);
    const [lo, mid, hi] = [gaps[0]!, gaps[gaps.length >> 1]!, gaps.at(-1)!];
    console.log("air left on contact with a crag:", gaps.length, "tries,", lo.toFixed(2), "to", hi.toFixed(2), "m, median", mid.toFixed(2));
    expect(gaps.length).toBeGreaterThan(25);
    expect(hi).toBeLessThan(0.3);
    expect(lo).toBeGreaterThan(-0.4);
  }, 60000);
  it("lets a pilot past at 1.5 m", () => {
    let tried = 0;
    for (const { k, s } of fronts.slice(0, 40)) {
      // the furthest any of it stands out along its own normal
      const front = Math.max(...drawnTris(k).flat().map((p) => (p[0] - k.c[0]) * k.n[0] + (p[1] - k.c[1]) * k.n[1] + (p[2] - k.c[2]) * k.n[2]));
      const solids = new Solids({ crags: [{ k, s }] });
      const way = norm(cross(k.n, [0, 1, 0]));
      // the body's nearest skin is 0.3 m towards the rock when it flies wings level past the face
      const from = addScaled(addScaled(k.c, k.n, front + 1.5 + 0.8), way, -14);
      expect(run(solids, from, way, 28)).toBeNull();
      tried++;
    }
    expect(tried).toBe(40);
  }, 60000);
  it("is not tunnelled through at 85 m/s, wherever the ticks fall", () => {
    for (const { k, s, from } of fronts.slice(0, 8)) {
      const solids = new Solids({ crags: [{ k, s }] });
      if (!run(solids, from, scale(k.n, -1), 14)) continue;
      for (let i = 0; i < 12; i++) expect(run(solids, from, scale(k.n, -1), 14, 85, i / 12)).not.toBeNull();
    }
  });
});

const big = stones.filter((q) => q.size >= 1.4).slice(0, 12);
describe("a boulder", () => {
  it("is solid where it is seen, and only there", () => {
    const gaps: number[] = [];
    for (const q of big) {
      const solids = new Solids({ stones: [q] });
      const mid: Vec3 = [q.x, q.y + 0.4 * q.size, q.z];
      const got = run(solids, add(mid, [-9, 0, 0]), [1, 0, 0], 12);
      expect(got).not.toBeNull();
      gaps.push(air(got!.at, stoneTris(q)));
      const top = Math.max(...stoneTris(q).flat().map((p) => p[1]));
      expect(run(solids, [q.x - 9, top + 1.5 + 0.3, q.z], [1, 0, 0], 18)).toBeNull();
      for (let i = 0; i < 8; i++) expect(run(solids, add(mid, [-9, 0, 0]), [1, 0, 0], 12, 85, i / 8)).not.toBeNull();
    }
    console.log("air left on contact with a boulder:", Math.min(...gaps).toFixed(2), "to", Math.max(...gaps).toFixed(2), "m");
    expect(Math.max(...gaps)).toBeLessThan(0.3);
    expect(Math.min(...gaps)).toBeGreaterThan(-0.4);
  }, 30000);
  it("is flown through while it is small", () => {
    const q = stones.find((s) => s.size < SOLID && s.size > 0.4)!;
    expect(run(new Solids({ stones: [q] }), [q.x - 5, q.y + 0.3 * q.size, q.z], [1, 0, 0], 10)).toBeNull();
  });
});

describe("a tree", () => {
  const tree = { x: 100, y: 500, z: -20, size: 24 };
  const solids = new Solids({ trunks: [tree] });
  it("stops the pilot at its trunk, not at its branches", () => {
    const got = run(solids, [tree.x - 8, tree.y + 6, tree.z], [1, 0, 0], 12)!;
    expect(got.hit).toBe("tree");
    // the head is the furthest of the body forward
    const head = got.at[0]!;
    expect(tree.x - head).toBeGreaterThan(0.2);
    expect(tree.x - head).toBeLessThan(1);
    expect(run(solids, [tree.x - 8, tree.y + 6, tree.z + 1.5 + 0.7], [1, 0, 0], 16)).toBeNull();
    expect(run(solids, [tree.x - 8, tree.y + 30, tree.z], [1, 0, 0], 16)).toBeNull();
  });
  it("is not tunnelled through at 85 m/s", () => {
    for (let i = 0; i < 24; i++) expect(run(solids, [tree.x - 8, tree.y + 6, tree.z + 0.4], [1, 0, 0], 16, 85, i / 24)).not.toBeNull();
  });
  it("is left standing alone when it is a bush", () => {
    expect(run(new Solids({ trunks: [{ ...tree, size: 2 }] }), [tree.x - 8, tree.y + 1, tree.z], [1, 0, 0], 16)).toBeNull();
  });
});

// ---------------------------------------------------------- in flight ---
const floor = heightAt(terrain, 450, -308);
const fly = (solids: Obstacles | undefined, steer: (p: Player, s: Sample) => void = () => {}, seconds = 40, frame = 1 / 60) => {
  const p = new Player(terrain, [], solids);
  p.advance(1);
  p.action();
  const done = () => p.over || (p.sim.outcome !== "" && p.clock > p.flight.events.land + 1);
  while (p.clock < seconds && !done()) {
    steer(p, p.flight.samples.at(-1)!);
    p.advance(frame);
  }
  return p;
};
const free = fly(undefined);
const there = free.flight.samples[20 * 60]!;
const way = norm(there.v);

describe("in flight", () => {
  it("ends at a crag in the way, at its surface", () => {
    const n = scale(way, -1);
    const t = norm(cross([0, 1, 0], n));
    const k: Crag = { shape: 0, c: there.p, t, b: cross(n, t), n, size: 12, wide: 1, deep: 1, mirror: 1, bend: [0, 0, 0] };
    const p = fly(new Solids({ crags: [{ k, s: shapes[0]! }] }));
    expect(p.sim.outcome).toBe("rock");
    expect(p.sim.struck).toBe("rock");
    const end = p.flight.samples.at(-1)!;
    const axis = (a: Vec3) => quatRotate(end.q, a);
    const gap = air(bodyAt(end.p, axis([1, 0, 0]), axis([0, 1, 0]), axis([0, 0, 1])), drawnTris(k));
    console.log("flew into a crag, came to rest", gap.toFixed(2), "m from it");
    expect(gap).toBeGreaterThan(-0.3);
    expect(gap).toBeLessThan(0.5);
    const n0 = p.flight.samples.length;
    p.advance(1);
    expect(p.flight.samples.length).toBe(n0);
  });
  it("ends at a boulder and at a trunk, and says which", () => {
    const stone: Stone = { x: there.p[0], y: there.p[1], z: there.p[2], size: 2, turn: 0.3, tip: 0.5, sunk: 0.2, shape: 1 };
    const rock = fly(new Solids({ stones: [stone] }));
    expect([rock.sim.outcome, rock.sim.struck]).toEqual(["rock", "rock"]);
    expect(rock.verdict()[0]).toBe("You hit the mountain");
    const tree = fly(new Solids({ trunks: [{ x: there.p[0], y: there.p[1] - 10, z: there.p[2], size: 30 }] }));
    expect([tree.sim.outcome, tree.sim.struck]).toEqual(["rock", "tree"]);
    expect(tree.verdict()[0]).toBe("You hit a tree");
    expect(len(sub(tree.flight.samples.at(-1)!.p, there.p))).toBeLessThan(2);
  });
  it("is the same flight however the frames fall", () => {
    const solids = new Solids({ trunks: [{ x: there.p[0], y: there.p[1] - 10, z: there.p[2], size: 30 }] });
    const a = fly(solids), b = fly(solids, undefined, 40, 1 / 23);
    expect(a.flight.samples).toEqual(b.flight.samples);
  });
  const all = new Solids({ crags, stones });
  it("stays safe hands-off", () => {
    expect(fly(all).over).toBe(false);
  });
  it("still reaches the meadow with four keys", () => {
    const p = fly(all, (p, s) => {
      const h = Math.hypot(s.v[0], s.v[2]) || 1;
      if (p.sim.phase <= Phase.Flight) {
        const x = s.p[0] + 120;
        const dz = (x < 0 ? couloir(x - EDGE_X) : -308) - s.p[2];
        const off = (s.v[0] * dz - s.v[2] * 120) / h / Math.hypot(120, dz);
        p.input.turn = off > 0.06 ? 1 : off < -0.06 ? -1 : 0;
        p.input.pitch = s.agl < 25 ? 1 : s.agl > 60 + 2 * Math.max(0, -s.v[1] - 20) && s.p[0] < -300 ? -1 : 0;
        if (p.hint(floor).startsWith("Space now")) p.action();
      } else {
        p.input.turn = 0;
        p.input.pitch = s.agl < 7 ? 1 : 0;
      }
    }, 200);
    expect(p.sim.outcome).toBe("landed");
  });
  it("costs next to nothing, even among the crags", () => {
    // every tick of a flight, moved in among the densest rock
    const solids = new Solids({ crags, stones });
    const crowd = new Map(crags.map(({ k }) => [k.c, crags.filter((o) => len(sub(o.k.c, k.c)) < 20).length]));
    const dense = [...crowd].sort((a, b) => b[1] - a[1])[0]![0];
    const z: Vec3 = [1, 0, 0], x: Vec3 = [0, 0, 1], y: Vec3 = [0, 1, 0];
    const runs = () => {
      let prev = bodyAt(add(dense, [-20, 0, 0]), x, y, z);
      const t0 = performance.now();
      for (let i = 1; i <= 960; i++) {
        const now = bodyAt(add(dense, [-20 + (i % 160) * 0.25, 0, 4]), x, y, z);
        solids.touch(prev, now);
        prev = now;
      }
      return (performance.now() - t0) / 960;
    };
    runs(); // shapes are laid out on first approach
    // against a plain look at the ground, so that a busy machine does not fail it
    let sum = 0;
    const looks = () => {
      const t0 = performance.now();
      for (let i = 0; i < 40000; i++) sum += heightAt(terrain, dense[0] + (i % 200) * 0.3, dense[2] - (i % 70) * 0.2);
      return (performance.now() - t0) / 40000;
    };
    const each = Math.min(...Array.from({ length: 5 }, runs));
    const look = Math.min(...Array.from({ length: 5 }, looks));
    console.log("collision among the densest crags", (each * 1000).toFixed(0), "us a tick,", Math.round(each / look), "looks at the ground", sum ? "" : "?");
    // a quiet machine makes that well under 0.2 ms a frame, at the worst place there is
    expect(each / look).toBeLessThan(1500);
  }, 30000);
});
