import { add, addScaled, clamp, cross, len, mix, mix3, nlerp, norm, quatRotate, scale, smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import { Phase } from "../physics/flight";
import type { Flight, Sample } from "../physics/flight";
import type { Camera } from "../gfx/renderer";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";

export interface Shot {
  name: string;
  from: number; // simulation time at the cut
  dur: number; // screen seconds
  rate: number | ((x: number) => number); // time scale over the shot, x in 0..1
  cam: (t: number, x: number) => Camera;
}

export const sampleFlight = (f: Flight, t: number): Sample => {
  const u = clamp(t * f.hz, 0, f.samples.length - 1.001);
  const i = Math.floor(u);
  const a = f.samples[i]!;
  const b = f.samples[i + 1]!;
  const k = u - i;
  return {
    t, phase: a.phase, p: mix3(a.p, b.p, k), v: mix3(a.v, b.v, k), q: nlerp(a.q, b.q, k),
    inflate: mix(a.inflate, b.inflate, k), chute: mix(a.chute, b.chute, k), brake: mix(a.brake, b.brake, k),
    canopyUp: norm(mix3(a.canopyUp, b.canopyUp, k)), g: mix(a.g, b.g, k), alpha: mix(a.alpha, b.alpha, k),
    bank: mix(a.bank, b.bank, k), agl: mix(a.agl, b.agl, k),
    tuck: mix(a.tuck, b.tuck, k), flare: mix(a.flare, b.flare, k),
  };
};

/** Averages the path so tracking cameras feel operated, not bolted on. */
const smoothPath = (f: Flight, t: number, w: number): Vec3 => {
  let s: Vec3 = [0, 0, 0];
  for (let i = -3; i <= 3; i++) s = add(s, sampleFlight(f, t + (i / 3) * w).p);
  return scale(s, 1 / 7);
};

/** From the helmet: along the flight once flying, out over the edge while standing.
 *  `level`: the head stays level with the turn instead of looking where the belly points, which is out of it. */
export const povAt = (f: Flight, t: number, head: Vec3, level = false): Camera => {
  const s = sampleFlight(f, t);
  const hung = s.phase >= Phase.Deploy;
  const ev = f.events;
  const off = smoothstep(ev.exit - 0.3, ev.exit + 1, t);
  const ahead = norm(add(quatRotate(s.q, [0, -1, 0]), [0, hung ? -0.35 : -0.5, 0]));
  const flying = norm(add(quatRotate(s.q, level ? [-0.28 * Math.sin(s.bank), -0.28 * Math.cos(s.bank), 1] : [0, -0.28, 1]), scale(norm(s.v), 0.55)));
  const dir = hung ? ahead : norm(mix3(ahead, flying, off));
  const up: Vec3 = hung ? [0, 1, 0] : norm(mix3([0, 1, 0], quatRotate(s.q, [0, 1, 0.3]), off));
  const eye = add(s.p, head);
  const k = 0.012 * smoothstep(25, 70, len(s.v));
  return { eye, target: add(eye, add(dir, [k * noise2(t * 9, 1), k * noise2(t * 11, 2), k * noise2(t * 10, 3)])), up, fov: 82 };
};

export class Director {
  readonly shots: Shot[];
  readonly length: number;
  private table: Float64Array[] = [];

  constructor(private f: Flight, private terrain: Terrain) {
    this.shots = this.script();
    for (const s of this.shots) {
      const n = Math.ceil(s.dur * 120);
      const a = new Float64Array(n + 1);
      a[0] = s.from;
      for (let i = 0; i < n; i++) a[i + 1] = a[i]! + (typeof s.rate === "number" ? s.rate : s.rate((i + 0.5) / n)) * (s.dur / n);
      this.table.push(a);
    }
    this.length = this.shots.reduce((x, s) => x + s.dur, 0);
  }

  /** Screen time -> shot and simulation time. */
  at(film: number): { shot: Shot; index: number; x: number; sim: number; rate: number } {
    let t = clamp(film, 0, this.length - 1e-4);
    let i = 0;
    while (t >= this.shots[i]!.dur) t -= this.shots[i++]!.dur;
    const shot = this.shots[i]!;
    const a = this.table[i]!;
    const x = t / shot.dur;
    const u = Math.min(a.length - 1.001, x * (a.length - 1));
    const k = Math.floor(u);
    return { shot, index: i, x, sim: mix(a[k]!, a[k + 1]!, u - k), rate: typeof shot.rate === "number" ? shot.rate : shot.rate(x) };
  }

  /** Lift a camera out of the ground and add operator shake. */
  private rig(c: Camera, t: number, shake = 1, clear = 1.2): Camera {
    const e: Vec3 = [...c.eye];
    e[1] = Math.max(e[1], heightAt(this.terrain, e[0], e[2]) + clear);
    const d = len(sub(c.target, e));
    const k = shake * 0.0045 * d * (c.fov / 45);
    const n = (s: number) => noise2(t * 1.1, s) + 0.45 * noise2(t * 4.7, s + 9);
    return { ...c, eye: e, target: add(c.target, [k * n(1), k * n(2), k * n(3)]), roll: (c.roll ?? 0) + shake * 0.006 * n(4) };
  }

  chase(t: number, dist: number, up: number, side: number, fov: number, lag = 0.35): Camera {
    const s = sampleFlight(this.f, t);
    const p = smoothPath(this.f, t, 0.12);
    const a = smoothPath(this.f, t - lag, 0.3);
    const b = smoothPath(this.f, t + 0.25, 0.3);
    const dir = norm(sub(b, a));
    const right = norm(cross(dir, [0, 1, 0]));
    const eye = add(add(addScaled(p, dir, -dist), [0, up, 0]), scale(right, side));
    return this.rig({ eye, target: addScaled(s.p, dir, dist * 0.55), fov, roll: -s.bank * 0.28 }, t, 0.7);
  }

  pov(t: number, head: Vec3): Camera {
    return povAt(this.f, t, head);
  }

  orbit(t: number, yaw: number, pitch: number, dist: number, lift = 3): Camera {
    const s = sampleFlight(this.f, t);
    const p = addScaled(s.p, s.canopyUp, lift * s.chute); // under canopy the wing belongs in the picture too
    const c = Math.cos(pitch);
    return this.rig({ eye: add(p, [Math.cos(yaw) * c * dist, Math.sin(pitch) * dist, Math.sin(yaw) * c * dist]), target: p, fov: 45 }, t, 0);
  }

  /**
   * A camera perched on the couloir's flank, about level with the pilot, that
   * whips round as they pass. The far wall fills the frame behind them.
   */
  private flyby(tPass: number, side: number, ahead: number, size: number, rise = 3) {
    const s = sampleFlight(this.f, tPass);
    const h = norm([s.v[0], 0, s.v[2]]);
    const right = cross(h, [0, 1, 0]);
    const base = addScaled(s.p, h, ahead);
    let e = base;
    for (let d = 14; d < 90; d += 1) {
      e = addScaled(base, right, side * d);
      if (heightAt(this.terrain, e[0], e[2]) > s.p[1] + rise - 2.5) break;
    }
    e = [e[0], Math.max(heightAt(this.terrain, e[0], e[2]) + 1.6, s.p[1] + rise), e[2]];
    const near = len(sub(s.p, e));
    return (t: number): Camera => {
      const p = smoothPath(this.f, t, 0.05);
      return this.rig({ eye: e, target: p, fov: this.frame(len(sub(p, e)), size, near) }, t, 0.6, 1);
    };
  }

  /** Zoom that keeps about `size` metres in frame, loosening with distance. */
  private frame(d: number, size: number, near: number): number {
    const s = size * Math.pow(Math.max(d, near) / near, 0.45);
    return clamp((2 * Math.atan((s * 0.5) / Math.max(d, 1)) * 180) / Math.PI, 3, 62);
  }

  private script(): Shot[] {
    const f = this.f;
    const ev = f.events;
    const [x0, LEAP] = [f.exit, f.leap];
    const P = (t: number) => sampleFlight(f, t);
    const stand: Vec3 = [x0[0], x0[1] + 1.1, x0[2]];
    /** ahead of the jumper, up, to their right */
    const off = (a: number, u: number, r: number): Vec3 => [LEAP[0] * a - LEAP[2] * r, u, LEAP[2] * a + LEAP[0] * r];
    const passA = this.flyby(ev.exit + 23, 1, 4, 14, -3);
    const passB = this.flyby(ev.exit + 36, 1, 4, 9);
    const edge = ((): ((t: number) => Camera) => {
      // hovering just past the lip, looking back at it
      const s = P(ev.edge2 - 0.2);
      const h = norm([s.v[0], 0, s.v[2]]);
      const e = add(addScaled(s.p, h, 26), add(scale(cross(h, [0, 1, 0]), -17), [0, -7, 0]));
      return (t) => {
        const p = smoothPath(f, t, 0.05);
        return this.rig({ eye: e, target: p, fov: this.frame(len(sub(p, e)), 15, 24) }, t, 0.6);
      };
    })();
    const land = P(ev.land).p;
    const end = f.samples.at(-1)!.p;
    const slow = (at: number, w: number, lo: number, hi: number) => (x: number) => mix(hi, lo, Math.exp(-(((x - at) / w) ** 2)));
    const hips = (t: number, x: number, dist: number): Camera => {
      const s = P(t);
      const dir = norm(s.v);
      const right = norm(cross(dir, [0, 1, 0]));
      const eye = add(add(addScaled(smoothPath(f, t, 0.1), dir, dist), scale(right, mix(-1.4, 1.2, x))), [0, -0.5, 0]);
      return this.rig({ eye, target: s.p, fov: 50, blur: 0.5, roll: -s.bank * 0.3 }, t, 0.5);
    };
    const shots: Shot[] = [
      { name: "range", from: 0, dur: 6.5, rate: 0.3, cam: (t, x) => {
        // rise past the lip: wall and sky first, then the figure on top of it
        const k = smoothstep(0, 1, x);
        const a = mix(-0.95, -0.5, x);
        const d = 190 * Math.pow(0.1, k);
        return this.rig({ eye: add(stand, off(Math.cos(a) * d, mix(-62, -1.2, k), Math.sin(a) * d)), target: add(stand, [0, mix(14, 1.2, k), 0]), fov: 46 }, t, 0.25);
      } },
      { name: "edge", from: 2, dur: 4, rate: 0.6, cam: (t, x) => this.rig({ eye: add(stand, off(mix(-3.6, -2.4, x), mix(1.5, 1.2, x), mix(1.9, 1.2, x))), target: add(stand, off(5, -1.9, -1.3)), fov: 50, blur: 0.4 }, t, 0.3, 0.5) },
      { name: "face", from: 4.4, dur: 2.6, rate: 0.6, cam: (t, x) => this.rig({ eye: add(stand, off(2.1, 0.35, mix(-1.2, -0.7, x))), target: add(stand, [0, 0.38, 0]), fov: 34, blur: 1.2 }, t, 0.4, -900) },
      { name: "leap", from: ev.exit - 1.05, dur: 4.6, rate: (x) => mix(0.9, 0.42, smoothstep(0.1, 0.4, x)) + 0.8 * smoothstep(0.75, 1, x), cam: (t, x) => {
        const p = P(t).p;
        return this.rig({ eye: add(stand, off(mix(1.4, 2.6, x), mix(3.4, 4.2, x), -2.6)), target: mix3(stand, p, smoothstep(0, 0.3, x)), fov: mix(52, 44, x), up: off(0.5, 1, 0) }, t, 0.6, -900);
      } },
      { name: "wall", from: ev.exit + 1.7, dur: 4.4, rate: 0.8, cam: (t) => {
        const p = smoothPath(f, t, 0.1);
        return this.rig({ eye: add(P(ev.exit + 4.0).p, off(46, 10, -40)), target: p, fov: 15 }, t, 0.6);
      } },
      { name: "pull-out", from: ev.exit + 5.0, dur: 6.5, rate: 1, cam: (t, x) => this.chase(t, mix(6.5, 4.6, x), mix(2.2, 1.4, x), mix(1.8, -1.2, x), 58) },
      { name: "long lens", from: ev.exit + 11.5, dur: 5, rate: 1, cam: (t) => {
        const p = smoothPath(f, t, 0.15);
        return this.rig({ eye: add(p, [30, 7, -38]), target: addScaled(p, norm(P(t).v), 1.2), fov: 13 }, t, 0.45);
      } },
      { name: "pov", from: ev.exit + 16.3, dur: 5.2, rate: 1, cam: (t) => this.pov(t, [0, 0, 0]) },
      { name: "pass A", from: ev.exit + 20.6, dur: 4.4, rate: slow(0.6, 0.17, 0.22, 1.05), cam: passA },
      { name: "low chase", from: ev.exit + 23.6, dur: 6.4, rate: 1, cam: (t, x) => this.chase(t, mix(4.2, 7, x), mix(0.9, 1.9, x), mix(-2.2, 2.0, x), 64) },
      { name: "face to face", from: ev.exit + 30, dur: 4.2, rate: 0.75, cam: (t, x) => hips(t, x, 4.2) },
      { name: "pass B", from: ev.exit + 33.4, dur: 4.6, rate: slow(0.62, 0.16, 0.2, 1.05), cam: passB },
      { name: "treetops", from: ev.exit + 37.6, dur: 7, rate: 1, cam: (t, x) => this.chase(t, mix(8, 5, x), mix(3.2, 1.5, x), mix(2.4, -1.6, x), 62) },
      { name: "second edge", from: ev.edge2 - 3.6, dur: 5.6, rate: slow(0.55, 0.18, 0.35, 1), cam: edge },
      { name: "valley", from: ev.edge2 + 0.6, dur: 6.4, rate: 1, cam: (t, x) => this.chase(t, mix(6, 24, x), mix(1.6, 9, x), mix(-2, 9, x), 50) },
      { name: "deploy", from: ev.deploy - 1.0, dur: 6.6, rate: (x) => mix(0.75, 1, x), cam: (t, x) => {
        const p = smoothPath(f, t, 0.25);
        const h = norm([P(ev.deploy).v[0], 0, P(ev.deploy).v[2]]);
        const r = cross(h, [0, 1, 0]);
        return this.rig({ eye: add(add(p, scale(r, mix(9, 17, x))), add(scale(h, mix(-3, 7, x)), [0, mix(1, 5, x), 0])), target: add(p, [0, mix(0.2, 2.9, smoothstep(0.2, 0.65, x)), 0]), fov: 50 }, t, 0.8);
      } },
      { name: "canopy", from: ev.open + 26, dur: 6.5, rate: 1, cam: (t, x) => {
        const p = smoothPath(f, t, 0.4);
        const a = mix(0.9, -0.1, x);
        return this.rig({ eye: add(p, [Math.cos(a) * 21, 6, Math.sin(a) * 21]), target: add(p, [0, 2.6, 0]), fov: 46 }, t, 0.3);
      } },
      { name: "final", from: ev.land - 9, dur: 5, rate: 1, cam: (t) => {
        const p = smoothPath(f, t, 0.3);
        const e = add(land, [-16, 0, 30]);
        e[1] = heightAt(this.terrain, e[0], e[2]) + 1.5;
        return this.rig({ eye: e, target: add(p, [0, 2.8, 0]), fov: 25 }, t, 0.5);
      } },
      { name: "touchdown", from: ev.land - 3.2, dur: 8.6, rate: (x) => (x < 0.6 ? 0.72 : 1), cam: (t, x) => {
        const p = smoothPath(f, t, 0.2);
        const e = add(land, [6.5, 0, mix(9.5, 8, x)]);
        e[1] = heightAt(this.terrain, e[0], e[2]) + 0.55;
        return this.rig({ eye: e, target: add(p, [0, mix(1.9, 0.25, smoothstep(0.2, 0.6, x)), 0]), fov: 46, blur: 0.15 }, t, 0.6, 0.4);
      } },
      { name: "crane", from: ev.land + 5.6, dur: 8.4, rate: 0.95, cam: (t, x) => {
        const k = smoothstep(0, 1, x);
        const a = mix(-0.35, -0.75, k); // away from the farm
        const d = mix(7, 34, k * k);
        return this.rig({ eye: add(end, [Math.cos(a) * d, mix(1.2, 5, k), Math.sin(a) * d]), target: add(end, [mix(0, -14, k * k), mix(0.6, 5.5, k * k), 0]), fov: mix(42, 52, k) }, t, 0.3);
      } },
    ];
    return this.terrain.route.film ? shots : shots.slice(0, 1); // without a film, the view behind the menu
  }
}

