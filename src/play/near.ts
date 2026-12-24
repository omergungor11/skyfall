import type { Camera } from "../gfx/renderer";
import { sampleFlight } from "../film/director";
import { boxDistance } from "../scene/crags";
import type { bounds, Crag } from "../scene/crags";
import { HZ, Phase } from "../physics/flight";
import type { Flight, Sample } from "../physics/flight";
import { add, addScaled, clamp, cross, damp, dot, len, mix, mix3, norm, quatRotate, scale, smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import { motion } from "./motion";
import type { Walls } from "./walls";
import { heightAt, normalAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";

// How close the mountain is, and what that does to the picture. Everything here is worked out from the recorded flight,
// once per recorded sample, so an instant looks the same however it was reached.

export type Boxed = { k: Crag; b: ReturnType<typeof bounds> };

/** One recorded instant, seen from the rock's side. */
export interface Close {
  /** metres to the nearest ground, wall or crag, now or in the next third of a second */
  dist: number;
  /** 0 open air .. 1 skimming it at speed: follows at once, lets go in half a second */
  grip: number;
  /** the same, unhurried: where the camera sits */
  hold: number;
  /** the ground has just dropped away: 0..1 */
  relief: number;
  /** rock on the left -1 .. on the right 1, and how much of it stands beside rather than below */
  side: number;
  wall: number;
  /** what the camera is thrown by when something goes past, metres in world axes */
  kick: Vec3;
  /** the way to the surface, settled: length 1 when hard on it. The camera leans this way */
  lean: Vec3;
}
/** Something went past within a few metres. */
export interface Pass { t: number; side: number; strength: number }
/** Where air pressed down by the suit meets the surface. */
export interface Touch { t: number; p: Vec3; n: Vec3; v: Vec3; lift: number; snow: number; /** the pilot, and the way to their right wing tip */ c: Vec3; r: Vec3 }

interface Entry extends Close { raw: number; string: number; detour: Vec3; toward: Vec3; kickV: Vec3; touch: Touch }

const REACH = [1.6, 3.4, 6, 10, 17, 30];
const DIRS = 10;
/** Metres kept between the chase camera and any surface. */
export const ROOM = 0.45;
/** Carved rock is felt exactly this far, in metres; further off the heights will do. */
const FELT = 12;
/** Metres from the pilot the chase camera comes to, hard on the ground. */
const CLOSE = 2.1;
/** and how far over their back. */
const OVER = 0.52;

/** How strongly the surface streams by: v / d is the rate the ground turns past the eye. */
export const gripOf = (dist: number, speed: number) =>
  clamp(Math.log(Math.max(1e-3, speed / Math.max(1.2, dist)) / 1.9) / Math.log(20 / 1.9), 0, 1) * smoothstep(16, 38, speed);

export class Near {
  /** for comparisons by script: as if the mountain were always far off */
  off = false;
  private grid = new Map<number, Boxed[]>();
  private known = new WeakMap<Flight, { list: Entry[]; passes: Pass[]; high: number; low: number; at: Entry | null; stir: number }>();

  constructor(private terrain: Terrain, crags: readonly Boxed[] = [], private walls?: Walls) {
    for (const c of crags) {
      const r = c.b.r + 12;
      const [x0, x1, z0, z1] = [c.b.mid[0] - r, c.b.mid[0] + r, c.b.mid[2] - r, c.b.mid[2] + r].map((v) => Math.floor(v / 32)) as [number, number, number, number];
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const key = x * 4096 + z;
          const l = this.grid.get(key);
          if (l) l.push(c);
          else this.grid.set(key, [c]);
        }
    }
  }
  private crags(p: Vec3): readonly Boxed[] {
    return this.grid.get(Math.floor(p[0] / 32) * 4096 + Math.floor(p[2] / 32)) ?? [];
  }

  /**
   * Distance to the ground, below zero inside it, and the way to the nearest point of it. The ground is read as a
   * polyline outwards in ten directions, which sees a wall beside a pilot as well as the slope below. Nothing beyond `far` is looked for,
   * and nothing behind without `back`. Where a wall is drawn as carved rock, that rock is what counts, not the heights.
   */
  ground(p: Vec3, ahead: Vec3 = [1, 0, 0], far = 99, back = true): { d: number; to: Vec3; left: number; right: number; n: Vec3 | null } {
    const walls = this.walls?.around(p[0], p[2], REACH.at(-1)! + 2) ? this.walls : undefined;
    const inside = walls?.carved(p[0], p[2]) ?? false;
    // the same readings again, of heights that carved rock has replaced
    const shy = { d: Infinity, to: [0, 0, 0] as Vec3, left: Infinity, right: Infinity };
    const h0 = heightAt(this.terrain, p[0], p[2]) - p[1];
    let best = Infinity;
    let to: Vec3 = [0, h0, 0];
    let left = Infinity;
    let right = Infinity;
    const a0 = Math.atan2(ahead[2], ahead[0]);
    for (let k = 0; k < DIRS; k++) {
      const a = a0 + ((k + 0.5) / DIRS) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      if (!back && Math.cos(a - a0) < -0.3) continue;
      let r0 = 0;
      let y0 = h0;
      let near = Infinity;
      let nearShy = Infinity;
      let was = inside;
      for (const r of REACH) {
        if (r0 > Math.min(far, Math.max(Math.min(best, shy.d), 12))) break;
        const y1 = heightAt(this.terrain, p[0] + c * r, p[2] + s * r) - p[1];
        const is = walls?.carved(p[0] + c * r, p[2] + s * r) ?? false;
        const [dr, dy] = [r - r0, y1 - y0];
        const u = clamp(-(r0 * dr + y0 * dy) / (dr * dr + dy * dy), 0, 1);
        const [qr, qy] = [r0 + dr * u, y0 + dy * u];
        const d = Math.hypot(qr, qy);
        const beside = qy > -0.55 * qr; // not below
        if (was || is) {
          if (beside && d < nearShy) nearShy = d;
          if (d < shy.d) (shy.d = d), (shy.to = [c * qr, qy, s * qr]);
        } else {
          if (beside && d < near) near = d;
          if (d < best) (best = d), (to = [c * qr, qy, s * qr]);
        }
        (r0 = r), (y0 = y1), (was = is);
      }
      // heading east, south is on the right: the first half of the turn
      const across = Math.sin(a - a0);
      if (across > 0.55) (right = Math.min(right, near)), (shy.right = Math.min(shy.right, nearShy));
      if (across < -0.55) (left = Math.min(left, near)), (shy.left = Math.min(shy.left, nearShy));
    }
    if (!walls || shy.d === Infinity) return { d: h0 > 0 ? -best : best, to, left, right, n: null };
    // the rock stands back from the heights, so it is never nearer than they say
    const felt = Math.min(FELT, far + 1);
    const rock = shy.d < felt ? walls.nearest(p, felt, a0) : null;
    const d = rock?.d ?? Math.max(shy.d, felt);
    left = Math.min(left, rock?.left ?? Infinity, Math.max(shy.left, felt));
    right = Math.min(right, rock?.right ?? Infinity, Math.max(shy.right, felt));
    if (d < best) (best = d), (to = rock?.to ?? shy.to);
    const deep = inside ? h0 > -1 && walls.within(p, !!rock && dot(rock.to, rock.n) > 0) : h0 > 0;
    return { d: deep ? -best : best, to, left, right, n: best === rock?.d ? rock.n : null };
  }

  /** The nearest crag: how far its box is and the way there. */
  private stone(p: Vec3): { d: number; to: Vec3 } | null {
    let best: { d: number; to: Vec3 } | null = null;
    for (const { k, b } of this.crags(p)) {
      if (len(sub(p, b.mid)) - b.r > (best?.d ?? 24)) continue;
      const d = Math.sqrt(boxDistance(k, b, p));
      if (best && d >= best.d) continue;
      const r = sub(p, b.mid);
      let q: Vec3 = [0, 0, 0];
      for (const [axis, e] of [[k.t, b.e[0]], [k.b, b.e[1]], [k.n, b.e[2]]] as const) q = addScaled(q, axis, clamp(dot(r, axis), -e, e));
      best = { d, to: sub(q, r) };
    }
    return best;
  }

  /** How far out from the wall a point must move to clear every crag. */
  private out(p: Vec3, room: number): Vec3 {
    let o: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      let moved = false;
      for (const { k, b } of this.crags(p)) {
        const q = add(p, o);
        if (boxDistance(k, b, q) >= room * room) continue;
        o = addScaled(o, k.n, room + 0.01 + b.e[2] - dot(sub(q, b.mid), k.n));
        moved = true;
      }
      if (!moved) break;
    }
    return o;
  }

  private entry(s: Sample, was: Entry | null, f: Flight): Entry {
    const v = len(s.v);
    const right = norm(cross([s.v[0], 0, s.v[2] + 1e-6], [0, 1, 0]));
    let raw = Infinity;
    let dist = Infinity;
    let string = Infinity;
    let toward: Vec3 = [0, -1, 0];
    let [left_, right_] = [Infinity, Infinity];
    let detour: Vec3 = [0, 0, 0];
    let face: Vec3 | null = null;
    // here, and where the pilot is about to be: what is still ahead counts as further off than it will be
    for (const [i, ahead] of [0, 0.1, 0.2, 0.35].entries()) {
      const p = addScaled(s.p, s.v, ahead);
      const g = this.ground(p, s.v, 99, !i); // behind a point further on is what the one before has seen
      const c = this.stone(p);
      const [d, to] = c && c.d < g.d ? [c.d, c.to] : [Math.max(0, g.d), g.to];
      if (c) {
        const across = dot(c.to, right) / Math.max(0.5, c.d);
        if (across > 0.4) g.right = Math.min(g.right, c.d);
        if (across < -0.4) g.left = Math.min(g.left, c.d);
      }
      if (!i) (raw = d), (toward = to), (face = g.n);
      dist = Math.min(dist, d + 9 * ahead);
      string = Math.min(string, Math.max(0, g.d) + 14 * ahead);
      left_ = Math.min(left_, g.left + 9 * ahead);
      right_ = Math.min(right_, g.right + 9 * ahead);
      const o = this.out(p, ROOM + 0.2);
      const k = Math.max(0, len(o) - 9 * ahead);
      if (k > len(detour)) detour = scale(norm(o), k);
    }
    const airborne = s.phase >= Phase.Exit && s.phase <= Phase.Deploy ? 1 - smoothstep(f.events.deploy, f.events.deploy + 1, s.t) : 0;
    const now = gripOf(dist, v) * airborne;
    const [gl, gr] = [gripOf(left_, v) * airborne, gripOf(right_, v) * airborne];
    const dt = 1 / HZ;
    const follow = (key: "grip" | "hold" | "side" | "wall", to: number, up: number, down: number) => mix(was?.[key] ?? 0, to, damp(1 / (to > (was?.[key] ?? 0) ? up : down), dt));
    const grip = follow("grip", now, 0.07, 0.3);
    // what the last second held on to and the air has now let go of
    const relief = clamp(mix(was ? was.relief : 0, 0, damp(1.1, dt)) + Math.max(0, (was?.grip ?? 0) - grip) * 1.5 - Math.max(0, grip - (was?.grip ?? 0)), 0, 1);
    // a knock is a spring struck once: position never jumps, only its speed
    let [kick, kickV]: [Vec3, Vec3] = [was?.kick ?? [0, 0, 0], was?.kickV ?? [0, 0, 0]];
    kickV = add(kickV, scale(add(scale(kick, -24 * 24), scale(kickV, -13)), dt));
    kick = addScaled(kick, kickV, dt);
    detour = mix3(was?.detour ?? [0, 0, 0], detour, damp(1 / 0.065, dt)); // a crag's edge comes into reach all at once
    const hold = follow("hold", now, 0.3, 0.7);
    const lean = mix3(was?.lean ?? [0, 0, 0], scale(norm(toward), hold), damp(1 / 0.16, dt));
    const n = face ?? normalAt(this.terrain, s.p[0], s.p[2], 1.5);
    const y = heightAt(this.terrain, s.p[0], s.p[2]);
    // the same rule of thumb the ground shader follows: high up it holds on slopes, lower down only on the flat
    const line = smoothstep(1050, 2050, y);
    const edge = mix(1.04, 0.7, line) - 0.06; // ledges and hollows hold it on slopes that would shed it on average
    const p: Vec3 = [s.p[0] + toward[0], s.p[1] + toward[1], s.p[2] + toward[2]];
    return {
      raw, dist, string, toward, detour, hold, lean, grip, relief, kick, kickV,
      side: follow("side", (gr - gl) / Math.max(0.12, gr + gl), 0.1, 0.1),
      wall: follow("wall", Math.max(gl, gr), 0.08, 0.35),
      touch: { t: s.t, p, n: norm(scale(toward, -1)), v: s.v, c: addScaled(s.p, quatRotate(s.q, [0, 0, 1]), -0.35), r: scale(quatRotate(s.q, [1, 0, 0]), 0.85), lift: airborne * smoothstep(8.5, 3, raw) * smoothstep(20, 45, v), snow: smoothstep(edge - 0.1, edge + 0.04, n[1]) * smoothstep(0, 0.12, line) },
    };
  }

  private read(f: Flight) {
    let k = this.known.get(f);
    if (!k) this.known.set(f, (k = { list: [], passes: [], high: 0, low: Infinity, at: null, stir: 0 }));
    while (k.list.length < f.samples.length) {
      const s = f.samples[k.list.length]!;
      const was = k.list.at(-1) ?? null;
      const e = this.entry(s, was, f);
      k.list.push(e);
      e.touch.lift = Math.min(1.5, e.touch.lift + k.stir * smoothstep(9, 3, e.raw)); // what an outcrop has just shed
      k.stir *= 0.88;
      // an outcrop: near, then nearer, then falling behind
      if (e.raw < k.low) (k.low = e.raw), (k.at = e);
      else if (e.raw > k.low + 0.9) {
        const last = k.passes.at(-1);
        const strength = smoothstep(5.5, 1.2, k.low) * smoothstep(20, 50, len(s.v)) * (e.touch.lift > 0 || e.grip > 0.2 ? 1 : 0);
        if (k.high - k.low > 1.3 && strength > 0.05 && k.at && s.t - (last?.t ?? -9) > 0.22) {
          const to = norm(k.at.toward);
          const right = norm(cross([s.v[0], 0, s.v[2] + 1e-6], [0, 1, 0]));
          k.stir = strength;
          k.passes.push({ t: s.t, side: clamp(dot(to, right) * 1.3, -1, 1), strength });
          // thrown away from it
          e.kickV = addScaled(e.kickV, to, -5.5 * strength);
        }
        k.high = k.low = e.raw;
        k.at = e;
      }
      k.high = Math.max(k.high, e.raw);
    }
    return k;
  }

  at(f: Flight, t: number): Close {
    const { list } = this.read(f);
    const u = clamp(t * f.hz, 0, list.length - 1.001);
    const i = Math.floor(u);
    const [a, b, k] = [list[i]!, list[i + 1] ?? list[i]!, u - i];
    const m = (key: "dist" | "grip" | "hold" | "relief" | "side" | "wall") => mix(a[key], b[key], k);
    return { dist: m("dist"), grip: m("grip"), hold: m("hold"), relief: m("relief"), side: m("side"), wall: m("wall"), kick: mix3(a.kick, b.kick, k), lean: mix3(a.lean, b.lean, k) };
  }
  /** Metres to the rock at the closest between two moments, from the pilot's middle; Infinity when nothing was recorded. */
  closest(f: Flight, from: number, to: number): number {
    const { list } = this.read(f);
    let d = Infinity;
    for (let i = Math.max(0, Math.ceil(from * f.hz)); i < list.length && i <= to * f.hz; i++) d = Math.min(d, list[i]!.raw);
    return d;
  }
  passes(f: Flight): readonly Pass[] {
    return this.read(f).passes;
  }
  touches(f: Flight, t: number, seconds: number): Touch[] {
    const { list } = this.read(f);
    const end = Math.min(list.length - 1, Math.floor(t * f.hz));
    const out: Touch[] = [];
    for (let i = Math.max(0, end - Math.ceil(seconds * f.hz)); i <= end; i++) if (list[i]!.touch.lift > 0.01) out.push(list[i]!.touch);
    return out;
  }

  /** Something has just gone by: swells and is gone within half a second, below zero on the left. */
  private event(f: Flight, t: number): number {
    let e = 0;
    const { passes } = this.read(f);
    for (let i = passes.length - 1; i >= 0 && passes[i]!.t > t - 0.65; i--) {
      const { t: at, side, strength } = passes[i]!;
      const x = strength * smoothstep(0, 0.2, t - at) * smoothstep(0.65, 0.2, t - at);
      if (x > Math.abs(e)) e = side < 0 ? -x : x;
    }
    return e;
  }

  /** For the renderer: how close, and what has been stirred up. */
  scene(f: Flight, t: number, seconds: number) {
    if (this.off) return { grip: 0, burst: 0, touches: [] };
    return { grip: this.at(f, t).grip, burst: Math.abs(this.event(f, t)), touches: this.touches(f, t, seconds) };
  }

  /** What closeness does to a camera that was set without knowing about it. Other effects may have moved it before. */
  camera(view: "Helmet" | "Chase" | "Free", cam: Camera, f: Flight, t: number): Camera {
    if (view === "Free") return cam;
    if (this.off) return { ...cam, eye: [cam.eye[0], Math.max(cam.eye[1], heightAt(this.terrain, cam.eye[0], cam.eye[2]) + 0.9), cam.eye[2]] };
    const calm = motion.amount; // below 1: less of what is thrown and pulled, and the chase camera comes in only half way
    const event = this.event(f, t) * calm;
    const roll = (cam.roll ?? 0) * calm + 0.09 * event; // leans away from what went by
    const c = this.at(f, t);
    const pull = calm < 1 ? c.hold * 0.5 : c.hold;
    const fwd = sub(cam.target, cam.eye);
    const reach = len(fwd);
    // a fine tremor, not a sway: fast, and small enough to blur rather than to steer
    const s = sampleFlight(f, t);
    // a fast dive already shakes and widens the picture: near the ground it gets the rest, not the sum
    const tremble = calm * (0.003 * c.grip + 0.003 * c.grip * c.grip) * reach * mix(1, 0.5, smoothstep(58, 85, len(s.v)));
    const wider = (most: number, from: number, to: number) => cam.fov + calm * (most * c.hold - 3 * c.relief) * (1 - smoothstep(from, to, cam.fov)) + 3 * Math.abs(event);
    const shake: Vec3 = [noise2(t * 13, 21), noise2(t * 15, 22), noise2(t * 13, 23)];
    if (view === "Helmet") {
      // the head is drawn a little towards what it must not touch
      const look = add(addScaled(addScaled(fwd, c.lean, 0.46 * calm * reach), shake, tremble), scale(c.kick, 0.18 * calm * reach));
      const eye = addScaled(cam.eye, c.kick, 0.35 * calm);
      return { ...cam, eye, target: add(eye, look), roll, fov: wider(9, 100, 114) };
    }
    let eye = cam.eye;
    let target = cam.target;
    // in open air it hangs well back; near the ground it comes in right behind the feet, low over the pilot's back
    // (level with them the wings are edge on and the suit stands against the far mountains, which looks high)
    const dir = norm(s.v);
    const back = quatRotate(s.q, [0, 1, 0]);
    const over = norm(add([0, 0.45, 0], scale(back, 0.55)));
    const near = add(scale(dir, -CLOSE), scale(over, OVER));
    let off = scale(sub(eye, s.p), 1 + 0.35 * c.relief * (1 - c.hold));
    off = mix3(off, near, pull);
    eye = add(s.p, off);
    target = mix3(target, addScaled(addScaled(s.p, dir, 5), c.lean, 1.7), pull);
    target = add(addScaled(target, shake, tremble), scale(c.kick, 0.7 * calm));
    eye = addScaled(eye, c.kick, 0.8 * calm);
    return { ...cam, eye: this.clear(eye, s, f, t), target, roll: roll - s.bank * 0.2 * calm * c.hold, fov: wider(4, 80, 98) };
  }

  /**
   * Keeps the chase camera out of rock without a jolt. The way the pilot came is known to be free, and so is a ball round
   * each point of it as wide as the clearance was there; the camera may stand off that way by as much as the narrowest ball allows.
   */
  private clear(eye: Vec3, s: Sample, f: Flight, t: number): Vec3 {
    const { list } = this.read(f);
    const v = len(s.v);
    const flown = smoothstep(12, 24, v);
    let q = eye;
    if (flown > 0) {
      const lag = clamp(len(sub(eye, s.p)) / Math.max(v, 8), 0, 0.5);
      const from = sampleFlight(f, t - lag);
      let room = Infinity;
      let way: Vec3 = [0, 0, 0];
      const last = Math.min(list.length - 1, Math.ceil(t * f.hz));
      for (let i = Math.max(0, Math.floor((t - lag - 0.25) * f.hz)); i <= last; i++) {
        const away = Math.abs(f.samples[i]!.t - (t - lag));
        room = Math.min(room, list[i]!.string + 14 * away);
        const o = list[i]!.detour;
        const k = len(o) - 14 * away;
        if (k > len(way)) way = scale(norm(o), k);
      }
      room = Math.max(0, room - ROOM);
      const o = sub(eye, from.p);
      const l = len(o);
      // eases into its limit instead of running against it
      const kept = l < 1e-4 ? 1 : (room * Math.tanh(l / Math.max(0.05, room))) / l;
      q = mix3(eye, add(addScaled(from.p, o, Math.min(1, kept)), way), flown);
    }
    // and whatever happens, not inside
    for (let i = 0; i < 3; i++) {
      const g = this.ground(q, undefined, 1);
      if (g.d < ROOM) q = addScaled(q, g.d > 0 ? scale(norm(g.to), -1) : norm(g.to), ROOM + 0.02 - g.d);
      const o = this.out(q, 0.3);
      if (len(o) > 0) q = add(q, o);
      else if (g.d >= ROOM) break;
    }
    const floor = heightAt(this.terrain, q[0], q[2]) + ROOM * 0.6;
    if (q[1] < floor && !this.walls?.carved(q[0], q[2])) q = [q[0], floor, q[2]];
    return q;
  }
}
