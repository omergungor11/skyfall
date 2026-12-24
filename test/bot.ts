import { Phase } from "../src/physics/flight";
import type { Course } from "../src/play/gates";
import type { Player } from "../src/play/player";
import type { Vec3 } from "../src/math/vec";

/** Someone with four keys and ordinary eyes: heads for the next ring in front, W when it lies below where they are going and S when above. */
export const ringer = (course: Course, target: readonly [number, number], floor: number) => {
  let next = 0;
  let was = 0;
  return (p: Player) => {
    const s = p.flight.samples.at(-1)!;
    const h = Math.hypot(s.v[0], s.v[2]) || 1;
    const turn = (to: readonly [number, number], dead: number) => {
      const [dx, dz] = [to[0] - s.p[0], to[1] - s.p[2]];
      const off = (s.v[0] * dz - s.v[2] * dx) / h / (Math.hypot(dx, dz) || 1);
      if (s.v[0] * dx + s.v[2] * dz < 0) return off > 0 ? 1 : -1; // it lies behind
      return off > dead ? 1 : off < -dead ? -1 : 0;
    };
    if (p.sim.phase <= Phase.Flight) {
      const g = course.gates;
      const past = (q: { p: Vec3; way: Vec3 }) => q.way.reduce((n, w, d) => n + w * (s.p[d]! - q.p[d]!), 0) > -8;
      while (g[next] && past(g[next]!)) next++;
      const to = g[next];
      // not at the ring but at the way into it: lined up some time before
      const far = to ? Math.hypot(...to.p.map((v, k) => v - s.p[k]!)) : 0;
      const at = to ? (to.p.map((v, k) => v - to.way[k]! * 0.25 * far) as Vec3) : s.p;
      const off = to ? (at[1] - s.p[1]) / Math.max(1, Math.hypot(at[0] - s.p[0], at[2] - s.p[2])) - s.v[1] / h : 0;
      const soon = s.agl + (s.agl - was) * 60 * 0.9; // how high over the ground in a moment, going on like this
      was = s.agl;
      p.input.turn = to ? turn([at[0], at[2]], 0.05) : turn(target, 0.06);
      p.input.pitch = to && s.t > p.flight.events.flying + 1 ? (soon < 9 ? 1 : off < -0.06 && soon > 18 ? -1 : off > 0.04 ? 1 : 0) : 0;
      if (p.hint(floor).startsWith("Space now")) p.action();
    } else {
      // round and round over the circle, then straight in
      p.input.turn = s.agl < 25 ? 0 : turn(target, 0.3);
      p.input.pitch = s.agl < 7 ? 1 : 0;
    }
  };
};
export const fly = (p: Player, steer: (p: Player) => void, wait = 1, frame = () => 1 / 60) => {
  p.advance(wait);
  p.action();
  const done = () => p.over || (p.sim.outcome !== "" && p.clock > p.flight.events.land + 1);
  for (let i = 0; i < 60 * 400 && !done(); i++) steer(p), p.advance(frame());
  return p;
};
