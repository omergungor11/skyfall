import { NEVER, Phase } from "../physics/flight";
import type { Flight, Sample } from "../physics/flight";
import { addScaled, clamp, cross, dot, norm, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { BODY } from "./hit";
import type { Obstacles } from "./hit";
import type { Gate } from "./mode";

// Where the gates stand and who has flown through them. They are read off the flight that a route flies by itself, so every
// route has some, and off nothing that differs between two computers.

/** Metres from the middle of a ring to its tube. */
export const RADIUS = 11;
/** Air kept between a ring and anything solid. */
const ROOM = 2.5;
/** Seconds between one gate and the next, more or less. */
const APART = 6;
/** Whoever flies as the ring faces has this much way before it and after it, with this much ground clearance at either end: no ring hides right behind a ridge. */
const RUN = 45, BEFORE = 18, AFTER = 10;

/** Nothing solid in the ring, on it or just outside it. */
const free = (terrain: Terrain, solids: Obstacles | undefined, p: Vec3, way: Vec3): boolean => {
  for (const [d, high] of [[-RUN, BEFORE], [RUN, AFTER]] as const) {
    const q = addScaled(p, way, d);
    if (q[1] - heightAt(terrain, q[0], q[2]) < high) return false;
  }
  const right = norm(cross(way, [0, 1, 0]));
  const up = cross(right, way);
  const at = (r: number, a: number) => addScaled(addScaled(p, right, r * Math.cos(a)), up, r * Math.sin(a));
  for (let a = 0; a < 6.28; a += 0.2) {
    const q = at(RADIUS, a);
    for (const [x, z] of [[0, 0], [ROOM, 0], [-ROOM, 0], [0, ROOM], [0, -ROOM]] as const) if (q[1] - heightAt(terrain, q[0] + x, q[2] + z) < ROOM) return false;
  }
  if (!solids) return true;
  // the places of a body drawn together into one ball, moved round in circles that leave no gap a trunk could stand in
  const ball = (q: Vec3) => Float64Array.from({ length: BODY.length * 3 }, (_, i) => q[i % 3]!);
  for (let r = 0.5; r < RADIUS + ROOM; r += 0.5) {
    const n = Math.ceil((6.2832 * r) / 0.5);
    let was = ball(at(r, 0));
    for (let i = 1; i <= n; i++) {
      const now = ball(at(r, (6.2832 * i) / n));
      if (solids.touch(was, now)) return false;
      was = now;
    }
  }
  return true;
};

/** Along the part of the line where the suit flies at full and the mountain is near: as many as it is long, three to eight. */
export const gatesOf = (line: Flight, terrain: Terrain, solids?: Obstacles): Gate[] => {
  const e = line.events;
  const from = e.flying + 5;
  const to = Math.max(from + 1, Math.min(e.edge2 === NEVER ? Infinity : e.edge2, e.deploy - 4, line.samples.length / line.hz - 1));
  const n = clamp(Math.round((to - from) / APART) + 1, 3, 8);
  const out: Gate[] = [];
  for (let i = 0; i < n; i++) {
    const t = from + ((to - from) * i) / (n - 1);
    // as near to the line as there is room: up first, for the line itself runs lower than a ring is wide
    const tries = [0, -0.4, 0.4, -0.8, 0.8, -1.2, 1.2].flatMap((late) => Array.from({ length: 24 }, (_, lift) => ({ late, lift, cost: lift + 5 * Math.abs(late) }))).sort((a, b) => a.cost - b.cost);
    for (const { late, lift } of tries) {
      const s = line.samples[Math.round((t + late) * line.hz)];
      if (!s) continue;
      const p: Vec3 = [s.p[0], s.p[1] + lift, s.p[2]];
      const way = norm(s.v);
      if (!free(terrain, solids, p, way)) continue;
      out.push({ p, way, r: RADIUS });
      break;
    }
  }
  return out;
};

/** The moment the way from a to b goes through the gate, 0..1, or -1. */
const through = (g: Gate, a: Vec3, b: Vec3): number => {
  const [x, y] = [dot(sub(a, g.p), g.way), dot(sub(b, g.p), g.way)];
  if (x >= 0 || y < 0) return -1;
  const k = x / (x - y);
  const q = addScaled(sub(a, g.p), sub(b, a), k);
  return Math.hypot(...addScaled(q, g.way, -dot(q, g.way))) < g.r ? k : -1;
};

/** The gates of a route and when each was flown through. Every recorded sample is looked at once; the answer hangs on the flight alone (D-010). */
export class Course {
  private known = new WeakMap<Flight, { at: number; when: (number | null)[] }>();
  constructor(readonly gates: readonly Gate[]) {}
  /** seconds on the flight's clock, or null for one not flown through */
  passes(f: Flight): readonly (number | null)[] {
    let k = this.known.get(f);
    if (!k) this.known.set(f, (k = { at: 1, when: this.gates.map(() => null) }));
    for (; k.at < f.samples.length; k.at++) {
      const a: Sample = f.samples[k.at - 1]!, b: Sample = f.samples[k.at]!;
      if (b.phase !== Phase.Exit && b.phase !== Phase.Flight) continue;
      for (let i = 0; i < this.gates.length; i++) {
        if (k.when[i] !== null) continue;
        const u = through(this.gates[i]!, a.p, b.p);
        if (u >= 0) k.when[i] = (k.at - 1 + u) / f.hz;
      }
    }
    return k.when;
  }
}
/** the way a gate's own right and up point */
export const axes = (g: Gate): [Vec3, Vec3] => {
  const right = norm(cross(g.way, [0, 1, 0]));
  return [right, cross(right, g.way)];
};
