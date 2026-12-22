import { add, addScaled, clamp, cross, dot, len, mix, mix3, norm, quatRotate, rotate, scale, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import type { Flight, Sample } from "../physics/flight";
import { DRIVE, Phase, WINDUP } from "../physics/flight";

/** Body frame: x right, y towards the back, z towards the head, origin at the hips. Metres. */
export const enum Bone {
  Pelvis, Chest, Head,
  ArmL, ArmR, ForeL, ForeR, HandL, HandR,
  ThighL, ThighR, ShinL, ShinR, FootL, FootR,
}
export const BONES = 15;

/** Bind pose: arms 45 degrees out so the armpits mesh cleanly. */
const armDir = (d: number): Vec3 => norm([d * 0.72, 0, -0.69]);
const legDir = (d: number): Vec3 => norm([d * 0.07, 0, -1]);
const S = (d: number): Vec3 => [d * 0.185, 0.012, 0.47];
const H = (d: number): Vec3 => [d * 0.092, 0.005, -0.045];
export const UPPER = 0.29;
export const FORE = 0.265;
export const THIGH = 0.43;
export const SHIN = 0.405;
/** Ankle height above the ground when standing. */
const SOLE = 0.075;
export const REST = {
  shoulder: [S(-1), S(1)],
  elbow: [-1, 1].map((d) => addScaled(S(d), armDir(d), UPPER)),
  wrist: [-1, 1].map((d) => addScaled(S(d), armDir(d), UPPER + FORE)),
  hip: [H(-1), H(1)],
  knee: [-1, 1].map((d) => addScaled(H(d), legDir(d), THIGH)),
  ankle: [-1, 1].map((d) => addScaled(H(d), legDir(d), THIGH + SHIN)),
  neck: [0, 0.01, 0.545] as Vec3,
  waist: [0, 0.01, 0.1] as Vec3,
  arm: [armDir(-1), armDir(1)],
  leg: [legDir(-1), legDir(1)],
};

type M3 = [Vec3, Vec3, Vec3]; // columns
const ID: M3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const app = (m: M3, v: Vec3): Vec3 => add(add(scale(m[0], v[0]), scale(m[1], v[1])), scale(m[2], v[2]));
const mul = (a: M3, b: M3): M3 => [app(a, b[0]), app(a, b[1]), app(a, b[2])];
const about = (k: Vec3, a: number): M3 => [rotate([1, 0, 0], k, a), rotate([0, 1, 0], k, a), rotate([0, 0, 1], k, a)];
/** Shortest rotation taking a onto b. */
const swing = (a: Vec3, b: Vec3): M3 => {
  const k = cross(a, b);
  const l = len(k);
  return l < 1e-6 ? ID : about(scale(k, 1 / l), Math.atan2(l, dot(a, b)));
};

export interface Pose {
  /** 15 column-major matrices, bind space -> camera-independent world offset from the pilot */
  bones: Float32Array;
  /** shoulder, elbow, wrist, hip, knee, ankle: left then right; then grip ends */
  joints: Float32Array;
  axes: [Vec3, Vec3, Vec3];
  shoulders: [Vec3, Vec3];
  eye: Vec3;
  /** folds at elbow L/R and knee L/R, 0 = straight */
  bend: [number, number, number, number];
  flutter: number;
}

export const poseAt = (s: Sample, f: Flight): Pose => {
  const t = s.t;
  const ev = f.events;
  const speed = len(s.v);
  const spread = smoothstep(ev.exit + 0.32, ev.exit + 1.5, t) * (1 - smoothstep(ev.deploy + 0.2, ev.deploy + 1.4, t));
  const reach = smoothstep(ev.open - 1.6, ev.open, t) * (1 - smoothstep(ev.land + 1.2, ev.land + 2.6, t));
  const pull = smoothstep(ev.deploy - 0.45, ev.deploy, t) * (1 - smoothstep(ev.deploy + 0.25, ev.deploy + 0.9, t));
  const e = t - ev.exit;
  const crouch = smoothstep(-WINDUP, -DRIVE - 0.05, e) - smoothstep(-DRIVE, -0.02, e);
  // arms swing back while sinking, then punch forward and up, and only then open into wings
  const back = smoothstep(-WINDUP, -DRIVE - 0.1, e) - smoothstep(-DRIVE - 0.06, -0.06, e);
  const punch = smoothstep(-DRIVE, 0.02, e) * (1 - smoothstep(0.2, 0.75, e));
  // legs trail off the rock, one a little behind the other
  const trail = smoothstep(0.02, 0.22, e) * (1 - smoothstep(0.45, 1.3, e));
  const planted = s.phase === Phase.Ready ? 1 : 1 - smoothstep(0, 0.12, e);
  const running = s.phase === Phase.Run ? clamp(speed / 5, 0, 1) : 0;
  const prep = s.phase === Phase.Canopy ? smoothstep(9, 2, s.agl) : 0;
  const joy = s.phase >= Phase.Run ? smoothstep(ev.land + 5, ev.land + 6, t) : 0;
  const stride = (t - ev.land) * 11;
  const buffet = (0.014 * smoothstep(20, 60, speed) + 0.016 * smoothstep(62, 90, speed)) * spread;
  const sway = (k: number) => buffet * noise2(t * 7, k * 5.3);
  const idle = 1 - spread;
  // a dive folds the body into a dart; a pull-out throws it open against the air
  const tuck = s.tuck * spread;
  const flare = s.flare * spread;

  // spine: a slight arch in flight, a slouch and shifting weight on the edge
  const arch = 0.1 * spread - 0.13 * tuck + 0.2 * flare + 0.26 * punch - 0.42 * crouch - 0.05 * idle + 0.006 * Math.sin(t * 1.9) * idle;
  const chest = mul(about([1, 0, 0], arch), about([0, 0, 1], 0.03 * noise2(t * 0.3, 4) * idle + s.bank * 0.05 * spread));
  const look = 0.72 * spread - 0.5 * tuck + 0.16 * flare + 0.62 * crouch + 0.3 * punch - 0.16 * idle * (1 - reach) - 0.35 * reach + 0.05 * noise2(t * 0.5, 7);
  const head = mul(chest, mul(about([0, 0, 1], 0.16 * noise2(t * 0.35, 2) * (0.4 + idle * 0.6)), about([1, 0, 0], look - arch)));

  const bones = new Float32Array(BONES * 16);
  const joints = new Float32Array(14 * 3);
  const X = quatRotate(s.q, [1, 0, 0]);
  const Y = quatRotate(s.q, [0, 1, 0]);
  const Z = quatRotate(s.q, [0, 0, 1]);
  const W: M3 = [X, Y, Z];
  const put = (b: Bone, m: M3, rest: Vec3, now: Vec3) => {
    const w = mul(W, m);
    const o = app(W, now);
    const d = app(w, rest);
    const k = b * 16;
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) bones[k + c * 4 + r] = w[c]![r]!;
    for (let r = 0; r < 3; r++) bones[k + 12 + r] = o[r]! - d[r]!;
    bones[k + 15] = 1;
  };
  const joint = (i: number, p: Vec3) => joints.set(app(W, p), i * 3);
  const via = (m: M3, pivot: Vec3, p: Vec3): Vec3 => add(pivot, app(m, addScaled(p, pivot, -1)));

  put(Bone.Pelvis, ID, [0, 0, 0], [0, 0, 0]);
  put(Bone.Chest, chest, REST.waist, REST.waist);
  const neck = via(chest, REST.waist, REST.neck);
  put(Bone.Head, head, REST.neck, add(neck, app(chest, [0, -0.012 * spread, -0.042])));

  const bend: Pose["bend"] = [0, 0, 0, 0];
  const shoulders: Vec3[] = [];
  [-1, 1].forEach((d, i) => {
    const steer = clamp(s.bank * d * 0.5, -0.25, 0.25) * spread;
    let up = norm([d * mix(0.3, 0.93, spread), 0.06 + steer * 0.3 + sway(i) * 3, mix(-1, -0.34 - steer, spread)]);
    let fore = norm([d * mix(0.14, 0.9, spread), mix(-0.3, 0.02, spread) + sway(i + 2) * 5, mix(-1, -0.42 - steer, spread)]);
    // swept: hands beside the thighs, still clear of them so the wing keeps its cloth. Wide: arms level with the shoulders, pushed up by the load
    up = norm(mix3(up, [d * 0.4, 0.1 + sway(i) * 3, -0.92 - steer * 0.5], tuck));
    fore = norm(mix3(fore, [d * 0.27, 0.03 + sway(i + 2) * 5, -0.96 - steer * 0.5], tuck));
    up = norm(mix3(up, [d * 0.97, 0.16 + sway(i) * 3, -0.1 - steer], flare));
    fore = norm(mix3(fore, [d * 0.93, 0.26 + sway(i + 2) * 5, -0.2 - steer], flare));
    up = norm(mix3(up, [d * 0.6, -0.14, mix(0.8, -0.15, s.brake * reach)], reach));
    fore = norm(mix3(fore, [d * -0.05, -0.14, mix(1, 0.75, s.brake)], reach));
    if (d > 0) {
      up = norm(mix3(up, [0.55, 0.5, -0.9], pull));
      fore = norm(mix3(fore, [-0.45, 0.6, -0.6], pull));
    }
    up = norm(mix3(up, [d * 0.75, -0.05, 0.8], joy));
    fore = norm(mix3(fore, [d * 0.25, -0.05, 1], joy));
    const sw = Math.sin(stride + (i ? 0 : Math.PI)) * running * (1 - reach);
    up = norm(add(up, [d * 0.12 * back, sw * 0.5 + back * 0.95, 0.2 * back]));
    fore = norm(add(fore, [0, back * 0.75, 0.15 * back]));
    up = norm(mix3(up, [d * 0.62, -0.62, 0.42], punch));
    fore = norm(mix3(fore, [d * 0.4, -0.55, 0.72], punch));

    // the shoulder girdle rises with the arm
    const lift = 0.055 * smoothstep(-0.5, 0.9, up[2]);
    const hang = smoothstep(-0.7, -0.95, up[2]) * idle; // and drops, a little inwards, when it just hangs
    const sh = add(via(chest, REST.waist, REST.shoulder[i]!), [d * (-0.12 * lift - 0.024 * hang), 0, lift - 0.03 * hang]);
    const mUp = swing(REST.arm[i]!, up);
    const mFore = mul(swing(app(mUp, REST.arm[i]!), fore), mUp);
    const el = addScaled(sh, up, UPPER);
    const wr = addScaled(el, fore, FORE);
    put((Bone.ArmL + i) as Bone, mUp, REST.shoulder[i]!, sh);
    put((Bone.ForeL + i) as Bone, mFore, REST.elbow[i]!, el);
    put((Bone.HandL + i) as Bone, mFore, REST.wrist[i]!, wr);
    bend[i] = Math.acos(clamp(dot(up, fore), -1, 1));

    const st = Math.sin(stride + (i ? Math.PI : 0)) * running;
    const kick = sway(i + 6) * 2;
    let th = norm([d * (mix(0.09, 0.31, spread) - 0.2 * tuck + 0.09 * flare), 0.02 * spread + 0.07 * flare + trail * (0.22 + 0.16 * d) - st * 0.55 - prep * 0.35 - 0.14 * reach * (1 - running) + kick, -1]);
    let shin = norm([d * (mix(0.05, 0.28, spread) - 0.2 * tuck + 0.09 * flare), 0.06 * spread + 0.1 * flare - 0.03 * tuck + 0.03 * idle + trail * (0.75 - 0.3 * d) + Math.max(0, -st) * 0.9 + 0.14 * reach * (1 - prep) + kick, -1]);
    let toe = norm([d * mix(0.18, 0.08, spread), -1, -2.2 * spread - 1.6 * trail - 0.55 * reach * (1 - prep) * (1 - running)]);
    if (planted > 0) {
      // feet stay on the rock while the hips move: two-bone reach, knee forward
      const inv = (v: Vec3): Vec3 => [dot(v, X), dot(v, Y), dot(v, Z)];
      const heel = smoothstep(-DRIVE * 0.7, 0, e);
      const side = norm([X[0], 0, X[2]]);
      const flat = norm(cross([0, 1, 0], side)); // horizontal, out over the edge
      const foot = addScaled(addScaled([f.exit[0] - s.p[0], f.exit[1] - s.p[1] + SOLE + 0.09 * heel, f.exit[2] - s.p[2]], side, d * 0.115), flat, 0.05 * heel - 0.02);
      const to = addScaled(inv(foot), REST.hip[i]!, -1);
      const D = clamp(len(to), 0.3, THIGH + SHIN - 0.002);
      const aim = norm(to);
      const A = Math.acos(clamp((THIGH * THIGH + D * D - SHIN * SHIN) / (2 * THIGH * D), -1, 1));
      const fwd = inv(addScaled(flat, side, d * 0.18));
      const pole = norm(addScaled(fwd, aim, -dot(fwd, aim)));
      const kth = norm(add(scale(aim, Math.cos(A)), scale(pole, Math.sin(A))));
      const ksh = norm(addScaled(scale(aim, D), kth, -THIGH));
      th = norm(mix3(th, kth, planted));
      shin = norm(mix3(shin, ksh, planted));
      toe = norm(mix3(toe, inv(add(addScaled(flat, side, d * 0.18), [0, -0.75 * heel, 0])), planted));
    }
    const mTh = swing(REST.leg[i]!, th);
    const mSh = mul(swing(app(mTh, REST.leg[i]!), shin), mTh);
    const mFt = swing([0, -1, 0], toe);
    const hp = REST.hip[i]!;
    const kn = addScaled(hp, th, THIGH);
    const an = addScaled(kn, shin, SHIN);
    put((Bone.ThighL + i) as Bone, mTh, hp, hp);
    put((Bone.ShinL + i) as Bone, mSh, REST.knee[i]!, kn);
    put((Bone.FootL + i) as Bone, mFt, REST.ankle[i]!, an);
    bend[2 + i] = Math.acos(clamp(dot(th, shin), -1, 1));
    [sh, el, wr, hp, kn, an, addScaled(wr, fore, 0.09)].forEach((p, k) => joint(i * 7 + k, p));
    shoulders.push(app(W, sh));
  });

  return {
    bones, joints, axes: [X, Y, Z], shoulders: shoulders as [Vec3, Vec3], bend,
    eye: app(W, add(neck, app(head, [0, -0.15, 0.44]))),
    flutter: smoothstep(8, 45, speed) + 1.2 * smoothstep(55, 90, speed) * spread,
  };
};
