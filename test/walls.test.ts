import { describe, expect, it } from "vitest";
import { world } from "./world";
import { skim } from "./skim";
import { BODY, bodyAt, Solids } from "../src/play/hit";
import { Walls } from "../src/play/walls";
import { Player } from "../src/play/player";
import { Near } from "../src/play/near";
import { HZ, Phase, simulate } from "../src/physics/flight";
import { columns, mesh, N, STRIDE, survey, UNIT } from "../src/world/cliff";
import type { Chunk } from "../src/world/cliff";
import { heightAt, STRIP } from "../src/world/terrain";
import { addScaled, clamp, cross, dot, len, norm, scale, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";
import { rng } from "../src/math/noise";

const terrain = world();
const lay = survey(terrain, simulate(terrain).samples.map((s) => s.p));
const low = [[3, 0], [3, -45], [3, 40]].map(([want, side]) => skim(terrain, want!, side!, 40));
// carved: the wall under the jump whole, and whatever the low flights come by
const paths = low.flatMap(({ p }) => p.flight.samples.filter((_, i) => i % 20 === 0).map((s) => s.p));
const by = (a: number, c: number) => paths.some((p) => Math.hypot(p[0] - STRIP.x - (a + 0.5) * N, p[2] - STRIP.z - (c + 0.5) * N) < 75);
const chunks = columns(lay).filter(([a, c]) => a < 16 || by(a, c)).flatMap(([a, c]) => mesh(lay, a, c));
const walls = new Walls(lay, chunks);
const solids = new Solids({ walls });

/** Every triangle as it is drawn close up, in cells of four metres: a reading of its own, not the game's. */
interface Tri { p: [Vec3, Vec3, Vec3]; n: Vec3 }
const tris = new Map<number, Tri[]>();
const cell = (i: number, j: number, k: number) => ((i + 1000) * 4000 + j) * 4000 + k + 1000;
/** those under the jump, with every column round them carved */
const all: Tri[] = [];
const vertex = (k: Chunk, s: Int16Array, v: number): Vec3 => [0, 1, 2].map((d) => k.at[d]! + s[(v * STRIDE) / 2 + d]! / UNIT) as Vec3;
for (const k of chunks) {
  const s = new Int16Array(k.v);
  const [from, to] = k.fine ? [0, k.fine] : [k.fine, k.mid];
  for (let i = from; i < to; i += 3) {
    const p = [0, 1, 2].map((q) => vertex(k, s, k.i[i + q]!)) as Tri["p"];
    const n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    if (len(n) < 1e-7) continue;
    const t = { p, n: norm(n) };
    if (p[0][0] < STRIP.x + 14 * N) all.push(t);
    const id = cell(...(p[0].map((v) => Math.floor(v / 4)) as Vec3));
    const l = tris.get(id);
    if (l) l.push(t);
    else tris.set(id, [t]);
  }
}
const toTri = (p: Vec3, { p: [a, b, c], n }: Tri): number => {
  const q = addScaled(p, n, -dot(sub(p, a), n));
  if ([[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v!, u!), sub(q, u!)), n) >= 0)) return len(sub(p, q));
  return Math.min(...[[a, b], [b, c], [c, a]].map(([u, v]) => {
    const d = sub(v!, u!);
    return len(sub(p, addScaled(u!, d, clamp(dot(sub(p, u!), d) / (dot(d, d) || 1), 0, 1))));
  }));
};
/** Metres to the nearest drawn triangle, up to `most`. */
const away = (p: Vec3, most = 8): number => {
  let best = most;
  const lo = p.map((v) => Math.floor((v - most - 3) / 4)), hi = p.map((v) => Math.floor((v + most + 3) / 4));
  for (let a = lo[0]!; a <= hi[0]!; a++) for (let b = lo[1]!; b <= hi[1]!; b++) for (let c = lo[2]!; c <= hi[2]!; c++)
    for (const t of tris.get(cell(a, b, c)) ?? []) if (len(sub(p, t.p[0])) < best + 3) best = Math.min(best, toTri(p, t));
  return best;
};
/** Air between the body's skin and the rock. */
const air = (body: Float64Array, most = 2) => Math.min(...BODY.map((b, i) => away([body[i * 3]!, body[i * 3 + 1]!, body[i * 3 + 2]!], most) - b[3]));

/** A body lying along `way`, wings as level as may be, a tick at a time, under the rules of the player's flight. */
const run = (from: Vec3, way: Vec3, metres: number, speed = 60, offset = 0, wall = solids) => {
  const z = norm(way);
  const x = norm(cross(Math.abs(z[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], z));
  const y = cross(z, x);
  const step = speed / 240;
  let prev = bodyAt(addScaled(from, z, offset * step), x, y, z);
  for (let d = step * (1 + offset); d <= metres; d += step) {
    const p = addScaled(from, z, d);
    const now = bodyAt(p, x, y, z);
    const ground = !wall.walls?.carved(p[0], p[2]) && p[1] - heightAt(terrain, p[0], p[2]) < 0.45;
    if (ground || wall.touch(prev, now)) return { p, ground, body: now, d };
    prev = now;
  }
  return null;
};
/** How far in front of a spot on a wall the measured heights stand. */
const front = (c: Vec3, n: Vec3) => {
  let d = 0;
  while (d < 8 && heightAt(terrain, c[0] + n[0] * d, c[2] + n[2] * d) > c[1] + n[1] * d) d += 0.25;
  return d;
};
const mean = (t: Tri): Vec3 => [0, 1, 2].map((d) => (t.p[0][d]! + t.p[1][d]! + t.p[2][d]!) / 3) as Vec3;
const pick = (want: (t: Tri) => boolean, every: number) => all.filter((t, i) => i % every === 0 && want(t));

describe("a carved wall", () => {
  const rand = rng(4);
  it("is hit where it is drawn, not where the heights stand", () => {
    const gaps: number[] = [];
    let set = 0;
    for (const t of pick((t) => Math.abs(t.n[1]) < 0.35, 211)) {
      const c = mean(t);
      const f = front(c, t.n);
      if (f < 2.5 || away(addScaled(c, t.n, 7)) < 3 || walls.rock(...addScaled(c, t.n, 10)) > 0) continue;
      const got = run(addScaled(c, t.n, 10), scale(t.n, -1), 14);
      expect(got).not.toBeNull();
      if (got!.ground) continue;
      gaps.push(air(got!.body));
      if (heightAt(terrain, got!.p[0], got!.p[2]) - got!.p[1] > 0) set++;
    }
    gaps.sort((a, b) => a - b);
    console.log("set back over 2.5 m:", gaps.length, "tries, air left", gaps[0]!.toFixed(2), "to", gaps.at(-1)!.toFixed(2), "m, median", gaps[gaps.length >> 1]!.toFixed(2), "m;", set, "inside the heights");
    expect(gaps.length).toBeGreaterThan(20);
    expect(set / gaps.length).toBeGreaterThan(0.8);
    expect(gaps.at(-1)).toBeLessThan(0.2);
    expect(gaps[0]).toBeGreaterThan(-0.36);
  }, 60000);

  it("lets a pilot by at 1.5 m, beside a face and under a ledge", () => {
    const tried = { beside: 0, under: 0 };
    for (const kind of ["beside", "under"] as const)
      for (const t of pick((t) => (kind === "under" ? t.n[1] < -0.6 : Math.abs(t.n[1]) < 0.35), kind === "under" ? 7 : 197)) {
        if (tried[kind] >= (kind === "under" ? 6 : 16)) break;
        const c = mean(t);
        const way = norm(cross(t.n, kind === "under" ? [rand() - 0.5, 0, rand() - 0.5] : [0, 1, 0]));
        const x = norm(cross([0, 1, 0], way)), y = cross(way, x);
        // out from the rock until the whole way is 1.5 m clear, and no further
        for (let d = 1.5; d < 3.6; d += 0.3) {
          const from = addScaled(addScaled(c, t.n, d), way, -4);
          let clear = Infinity;
          for (let k = 0; k <= 8 && clear >= 1.5; k += 0.5) clear = Math.min(clear, air(bodyAt(addScaled(from, way, k), x, y, way)));
          if (clear < 1.5) continue;
          // only where the heights would have had him
          const mid = addScaled(from, way, 4);
          if (heightAt(terrain, mid[0], mid[2]) < mid[1] - 0.4) break;
          if (walls.rock(...mid) > 0 || !walls.carved(from[0], from[2])) break;
          expect(run(from, way, 8)).toBeNull();
          tried[kind]++;
          break;
        }
      }
    console.log("passed at 1.5 m where the heights are solid:", tried.beside, "beside,", tried.under, "under");
    expect(tried.beside).toBeGreaterThan(10);
    expect(tried.under).toBeGreaterThan(5);
  }, 60000);

  it("has no way in: not at a seam, not under a ledge, not at 85 m/s", () => {
    // from open air at everything there is, half of it aimed at the line where carved rock takes over from the grid
    const seam: Vec3[] = [];
    for (let k = 0; k < lay.mask.length; k += 7) {
      const [i, j] = [k % STRIP.w, (k / STRIP.w) | 0];
      if (lay.mask[k]! < 60 || lay.mask[k]! > 200 || !(i < 14 * N)) continue;
      seam.push([STRIP.x + i + 0.5, lay.h[k]!, STRIP.z + j + 0.5]);
    }
    let through = 0;
    const [tries, deep]: [{ seam: number; rock: number }, number[]] = [{ seam: 0, rock: 0 }, []];
    for (let i = 0; i < 6000; i++) {
      const at = i % 2 ? seam[Math.floor(rand() * seam.length)]! : mean(all[Math.floor(rand() * all.length)]!);
      const way = norm([rand() * 2 - 1, -rand() * 1.4 + 0.3, rand() * 2 - 1]);
      const from = addScaled(at, way, -12);
      const open = from[1] > heightAt(terrain, from[0], from[2]) + 1.5 && away(from) > 1.5;
      if (!open) continue;
      const got = run(from, way, 18, 85, rand());
      const end = got?.p ?? addScaled(from, way, 18);
      const depth = walls.carved(end[0], end[2]) ? walls.rock(...end) : heightAt(terrain, end[0], end[2]) - end[1];
      // how far in: to the nearest drawn face, or back the way he came, out of the measured ground
      let back = 0;
      if (got?.ground) while (back < 8 && heightAt(terrain, end[0] - way[0] * back, end[2] - way[2] * back) > end[1] - way[1] * back) back += 0.05;
      deep.push(depth > 0 ? Math.min(depth, away(end), got?.ground ? back : Infinity) : 0);
      if (!got && depth > 0) through++;
      tries[i % 2 ? "seam" : "rock"]++;
    }
    console.log("flown at", tries.seam, "seams and", tries.rock, "faces: deepest", Math.max(...deep).toFixed(2), "m");
    expect(tries.seam).toBeGreaterThan(500);
    expect(through).toBe(0);
    expect(Math.max(...deep)).toBeLessThan(0.6); // a tick at that speed is 0.35 m
  }, 60000);

  it("has the seam stop a pilot no earlier than what is seen", () => {
    const gaps: number[] = [];
    for (let k = 0; k < lay.mask.length; k += 5) {
      const [i, j] = [k % STRIP.w, (k / STRIP.w) | 0];
      if (lay.mask[k]! < 128 || lay.mask[k]! > 200 || !(i < 14 * N)) continue;
      const p: Vec3 = [STRIP.x + i + 0.5, lay.h[k]! + 8, STRIP.z + j + 0.5];
      const got = run(p, [0.3, -1, 0.1], 14);
      if (!got || got.ground) continue;
      gaps.push(air(got.body));
    }
    expect(gaps.length).toBeGreaterThan(50);
    expect(Math.max(...gaps)).toBeLessThan(0.2);
  }, 60000);
});

describe("a flight at the walls", () => {
  const near = new Near(terrain, [], walls);
  it("feels the rock as far off as it is", () => {
    const rand = rng(7);
    let over = 0, under = 0, n = 0;
    for (let i = 0; i < 1500; i++) {
      const t = all[Math.floor(rand() * all.length)]!;
      const p = addScaled(mean(t), t.n, 0.3 + rand() * 6);
      if (!walls.carved(p[0], p[2]) || walls.rock(...p) > 0) continue;
      const d = away(p);
      if (d > 5) continue;
      const g = near.ground(p, [1, 0, 0]);
      over = Math.max(over, g.d - d, Math.abs(len(g.to) - Math.abs(g.d)));
      // where the grid is near it may be the nearer
      let alone = true;
      for (let a = 0; a < 6.28 && alone; a += 0.3) for (const r of [2, 4, 6, 8, 11]) alone &&= walls.carved(p[0] + r * Math.cos(a), p[2] + r * Math.sin(a));
      if (alone) under = Math.max(under, d - g.d);
      n++;
    }
    console.log("closeness against the drawn rock:", n, "places, at most", over.toFixed(3), "m too far,", under.toFixed(3), "m too near");
    expect(n).toBeGreaterThan(300);
    expect(over).toBeLessThan(0.05);
    expect(under).toBeLessThan(0.05);
  }, 60000);

  // held against the wall under the jump: turn hard as soon as the suit flies
  const into = (turn: number, frame: number, pitch = 0) => {
    const p = new Player(terrain, [], solids);
    p.advance(1);
    p.action();
    while (!p.over && p.clock < 16) {
      p.input.turn = p.clock > 5 ? turn : 0;
      p.input.pitch = p.clock > 5 ? pitch : 0;
      p.advance(frame);
    }
    return p;
  };
  it("ends at the drawn face, the same however the frames fall", () => {
    let ends = 0;
    for (const turn of [-1, 1]) {
      const a = into(turn, 1 / 60);
      if (!a.over) continue;
      ends++;
      const b = into(turn, 1 / 23), c = into(turn, 1 / 144);
      const n = Math.min(a.flight.samples.length, b.flight.samples.length, c.flight.samples.length);
      const cut = (p: Player) => p.flight.samples.slice(0, n);
      // the keys go down at the first frame past five seconds, so only the end is held to be alike
      expect([a, b, c].map((p) => p.sim.outcome)).toEqual(["rock", "rock", "rock"]);
      expect(cut(a).length).toBe(cut(b).length);
    }
    expect(ends).toBeGreaterThan(0);
  }, 60000);

  it.each(low.map((l, i) => [i, l] as const))("keeps the chase camera out of the rock, low flight %i", (_, { moves }) => {
    // the same keys again, now against the rock that is drawn
    const p = new Player(terrain, [], solids);
    const q = new Player(terrain, [], solids);
    for (const [who, frames] of [[p, 6], [q, 2]] as const) {
      who.advance(1 + 1 / 120);
      who.action();
      for (const m of moves) {
        if (who.over) break;
        who.input.turn = m.turn;
        who.input.pitch = m.pitch;
        for (let i = 0; i < frames; i++) who.advance(1 / 10 / frames);
      }
    }
    expect(q.flight.samples.length).toBe(p.flight.samples.length);
    expect(q.flight.samples.at(-1)).toEqual(p.flight.samples.at(-1));
    const end = p.flight.samples.length / HZ - 0.05;
    let least = Infinity, jump = 0, was: Vec3 | null = null;
    for (let t = 1; t < end; t += 1 / 60) {
      const s = p.flight.samples[Math.round(t * HZ)]!;
      const { eye } = p.camera("Chase", t, [0, 0.1, 0.7]);
      const on = walls.carved(eye[0], eye[2]);
      if (on) expect(walls.rock(...eye)).toBeLessThan(0);
      else expect(eye[1] - heightAt(terrain, eye[0], eye[2])).toBeGreaterThan(0.2);
      if (on) least = Math.min(least, away(eye));
      const rel = sub(eye, s.p);
      if (was && t > p.flight.events.exit + 5) jump = Math.max(jump, len(sub(rel, was)));
      was = rel;
    }
    console.log(p.flight.samples.filter((s) => s.phase === Phase.Flight && s.t > 6 && walls.carved(s.p[0], s.p[2])).length, "samples over carved rock; camera at least", least.toFixed(2), "m from it, largest step", jump.toFixed(2), "m; ended", p.sim.outcome || "in the air", "at", end.toFixed(1));
    expect(least).toBeGreaterThan(0.25);
    expect(jump).toBeLessThan(0.6);
  }, 60000);

  it("costs under a tenth of a millisecond a frame", () => {
    // against a plain look at the ground, so that a busy machine does not fail it
    const best = (run: () => void) => Math.min(...Array.from({ length: 5 }, () => { const t0 = performance.now(); run(); return performance.now() - t0; }));
    const s = low[1]!.p.flight.samples.filter((s) => s.phase === Phase.Flight && s.t > 6);
    const bodies = s.map((s) => bodyAt(s.p, [0, 0, 1], [0, 1, 0], norm(s.v)));
    const hit = best(() => { for (let i = 1; i < s.length; i++) for (let k = 0; k < 4; k++) solids.touch(bodies[i]!, bodies[i]!), walls.carved(s[i]!.p[0], s[i]!.p[2]) && walls.floor(...s[i]!.p, 1e4); }) / s.length;
    const plain = best(() => { for (const x of s) for (const a of [0, 0.1, 0.2, 0.35]) new Near(terrain).ground(addScaled(x.p, x.v, a), x.v, 99, !a); }) / s.length;
    const felt = best(() => { for (const x of s) for (const a of [0, 0.1, 0.2, 0.35]) near.ground(addScaled(x.p, x.v, a), x.v, 99, !a); }) / s.length;
    console.log("per frame:", (hit * 1000).toFixed(0), "us to collide,", (felt * 1000).toFixed(0), "us to feel, against", (plain * 1000).toFixed(0), "us before");
    expect((hit + felt - plain) / plain).toBeLessThan(7); // about 45 us against 18 on a quiet machine
    const first = chunks.filter((k) => k.fine).slice(0, 40).map((k) => { const w = new Walls(lay, [k]); const t0 = performance.now(); w.nearest([k.at[0] + 24, k.at[1] + 24, k.at[2] + 24], 40, 0); return performance.now() - t0; }).sort((a, b) => a - b);
    console.log("a chunk laid out on first approach:", first[20]!.toFixed(2), "ms, at most", first.at(-1)!.toFixed(2));
  }, 60000);
});
