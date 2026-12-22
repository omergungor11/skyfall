import {
  add, addScaled, clamp, cross, dot, len, mix, mix3, norm, quatRotate, scale, smoothstep, sub,
} from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import type { Flight, Sample } from "../physics/flight";
import { Phase } from "../physics/flight";

export const FLOATS = 10; // position, normal, colour, gloss
const MAX = 90000;
type Paint = (u: number, v: number) => readonly [number, number, number, number];

const ORANGE = [0.86, 0.17, 0.025, 0.25] as const;
const WHITE = [0.8, 0.8, 0.78, 0.25] as const;
const BLACK = [0.022, 0.024, 0.03, 0.3] as const;
const TEAL = [0.02, 0.23, 0.3, 0.25] as const;
const SHELL = [0.85, 0.85, 0.84, 0.9] as const;
const GLASS = [0.012, 0.014, 0.018, 1] as const;

/**
 * Pilot, suit and canopy, rebuilt from a pose every frame.
 * Positions are relative to the pilot's centre of mass.
 */
export class Jumper {
  readonly data = new Float32Array(MAX * FLOATS);
  count = 0;
  feet: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]];
  eye: Vec3 = [0, 0, 0];

  private tri(p: Vec3, n: Vec3, c: readonly number[]) {
    if (this.count >= MAX) return;
    const o = this.count++ * FLOATS;
    const d = this.data;
    d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2];
    d[o + 3] = n[0]; d[o + 4] = n[1]; d[o + 5] = n[2];
    d[o + 6] = c[0]!; d[o + 7] = c[1]!; d[o + 8] = c[2]!; d[o + 9] = c[3]!;
  }

  /** Smooth parametric patch. */
  private patch(nu: number, nv: number, f: (u: number, v: number) => Vec3, paint: Paint) {
    const W = nu + 1;
    const p: Vec3[] = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) p.push(f(i / nu, j / nv));
    const n: Vec3[] = [];
    const wrap = len(sub(p[0]!, p[nu]!)) < 1e-5 && len(sub(p[W]!, p[W + nu]!)) < 1e-5;
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const l = i > 0 ? i - 1 : wrap ? nu - 1 : 0;
        const r = i < nu ? i + 1 : wrap ? 1 : nu;
        const a = sub(p[j * W + r]!, p[j * W + l]!);
        const b = sub(p[Math.min(nv, j + 1) * W + i]!, p[Math.max(0, j - 1) * W + i]!);
        n.push(norm(cross(a, b)));
      }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const c = paint((i + 0.5) / nu, (j + 0.5) / nv);
        const k = j * W + i;
        for (const q of [k, k + 1, k + W, k + 1, k + W + 1, k + W]) this.tri(p[q]!, n[q]!, c);
      }
  }

  /** Tube through points with elliptical sections. `flat` squashes along `flatDir`. */
  private limb(pts: Vec3[], r: number[], paint: Paint, side: Vec3, flat = 1, seg = 12) {
    const n = pts.length - 1;
    this.patch(seg, n * 5, (u, v) => {
      const x = Math.min(n - 1e-6, v * n);
      const i = Math.floor(x);
      const t = x - i;
      const s = t * t * (3 - 2 * t);
      const c = mix3(pts[i]!, pts[i + 1]!, t);
      const axis = norm(sub(pts[Math.min(n, i + 1)]!, pts[i]!));
      const a = norm(sub(side, scale(axis, dot(side, axis))));
      const b = cross(axis, a);
      const cap = Math.sqrt(clamp(Math.min(v * n, (1 - v) * n) * 5, 0.0001, 1));
      const rad = mix(r[i]!, r[i + 1]!, s) * cap;
      const th = u * Math.PI * 2;
      return add(c, add(scale(a, Math.cos(th) * rad), scale(b, Math.sin(th) * rad * flat)));
    }, paint);
  }

  private ball(c: Vec3, r: Vec3, X: Vec3, Y: Vec3, Z: Vec3, paint: Paint, seg = 18) {
    this.patch(seg, seg >> 1, (u, v) => {
      const a = u * Math.PI * 2;
      const b = (v - 0.5) * Math.PI;
      const k = Math.cos(b);
      return add(c, add(scale(X, r[0] * k * Math.cos(a)), add(scale(Y, r[1] * k * Math.sin(a)), scale(Z, r[2] * Math.sin(b)))));
    }, paint);
  }

  build(s: Sample, f: Flight, ground: (x: number, z: number) => number) {
    this.count = 0;
    const t = s.t;
    const ev = f.events;
    const X = quatRotate(s.q, [1, 0, 0]);
    const Y = quatRotate(s.q, [0, 1, 0]);
    const Z = quatRotate(s.q, [0, 0, 1]);
    const at = (x: number, y: number, z: number): Vec3 => [
      X[0] * x + Y[0] * y + Z[0] * z,
      X[1] * x + Y[1] * y + Z[1] * z,
      X[2] * x + Y[2] * y + Z[2] * z,
    ];
    const speed = len(s.v);
    const spread = smoothstep(ev.exit + 0.15, ev.exit + 1.5, t) * (1 - smoothstep(ev.deploy + 0.2, ev.deploy + 1.4, t));
    const reach = smoothstep(ev.open - 1.6, ev.open, t) * (1 - smoothstep(ev.land + 1.2, ev.land + 2.6, t));
    const pull = smoothstep(ev.deploy - 0.35, ev.deploy, t) * (1 - smoothstep(ev.deploy + 0.25, ev.deploy + 0.8, t));
    const crouch = s.phase === Phase.Ready ? smoothstep(ev.exit - 1.1, ev.exit - 0.45, t) - smoothstep(ev.exit - 0.3, ev.exit, t) : 0;
    const running = s.phase === Phase.Run ? clamp(speed / 5, 0, 1) : 0;
    const prep = s.phase === Phase.Canopy ? smoothstep(9, 2, s.agl) : 0;
    const joy = s.phase >= Phase.Run ? smoothstep(ev.land + 5, ev.land + 6, t) : 0;
    const stride = (t - ev.land) * 11;
    const buffet = 0.012 * smoothstep(20, 60, speed) * spread;
    const sway = (k: number) => buffet * noise2(t * 7, k * 5.3);
    const breathe = 0.006 * Math.sin(t * 1.9) * (1 - spread);

    // --- skeleton -------------------------------------------------------
    const sh = 0.19;
    const shoulder = [-1, 1].map((d) => at(d * sh, 0.01, 0.47 - crouch * 0.05 + breathe));
    const hip = [-1, 1].map((d) => at(d * 0.1, 0, -0.02));
    const elbow: Vec3[] = [];
    const wrist: Vec3[] = [];
    const knee: Vec3[] = [];
    const ankle: Vec3[] = [];
    [-1, 1].forEach((d, i) => {
      const steer = clamp(s.bank * d * 0.5, -0.25, 0.25) * spread;
      let up = norm([d * mix(0.24, 0.93, spread), 0.05 + steer * 0.3 + sway(i) * 3, mix(-1, -0.36 - steer, spread)] as Vec3);
      let fore = norm([d * mix(0.1, 0.9, spread), mix(-0.22, 0.0, spread) + sway(i + 2) * 5, mix(-1, -0.46 - steer, spread)] as Vec3);
      up = norm(mix3(up, [d * 0.55, -0.12, mix(0.85, -0.15, s.brake * reach)], reach));
      fore = norm(mix3(fore, [d * 0.02, -0.12, mix(1, 0.75, s.brake)], reach));
      if (d > 0) {
        up = norm(mix3(up, [0.5, 0.5, -0.9], pull));
        fore = norm(mix3(fore, [-0.3, 0.7, -0.6], pull));
      }
      up = norm(mix3(up, [d * 0.75, -0.05, 0.8], joy));
      fore = norm(mix3(fore, [d * 0.25, -0.05, 1], joy));
      const swing = Math.sin(stride + (i ? 0 : Math.PI)) * running * (1 - reach);
      up = norm(add(up, [0, swing * 0.5, 0]));
      elbow.push(add(shoulder[i]!, at(up[0] * 0.3, up[1] * 0.3, up[2] * 0.3)));
      wrist.push(add(elbow[i]!, at(fore[0] * 0.29, fore[1] * 0.29, fore[2] * 0.29)));

      const st = Math.sin(stride + (i ? Math.PI : 0)) * running;
      let th = norm([d * mix(0.06, 0.3, spread), 0.02 * spread - crouch * 0.75 - st * 0.55 - prep * 0.35 - 0.12 * reach * (1 - running), -1] as Vec3);
      let shin = norm([d * mix(0.03, 0.27, spread), 0.05 * spread + crouch * 0.45 + Math.max(0, -st) * 0.9 + 0.1 * reach * (1 - prep), -1] as Vec3);
      const kick = sway(i + 6) * 2;
      th = norm(add(th, [0, kick, 0]));
      shin = norm(add(shin, [0, kick, 0]));
      knee.push(add(hip[i]!, at(th[0] * 0.44, th[1] * 0.44, th[2] * 0.44)));
      ankle.push(add(knee[i]!, at(shin[0] * 0.42, shin[1] * 0.42, shin[2] * 0.42)));
    });
    this.feet = [ankle[0]!, ankle[1]!];

    // --- body -----------------------------------------------------------
    const torso: Paint = (u, v) => (v > 0.86 ? BLACK : Math.abs(u - 0.75) < 0.07 ? WHITE : v > 0.55 ? ORANGE : BLACK);
    this.limb(
      [at(0, 0.0, -0.1), at(0, 0.005, 0.06), at(0, 0.01, 0.26), at(0, 0.015, 0.43), at(0, 0.0, 0.55)],
      [0.15, 0.165, 0.175, 0.19, 0.07], torso, X, 0.68, 22,
    );
    // container on the back
    const pack = smoothstep(ev.deploy + 0.3, ev.deploy + 0.9, t);
    this.patch(20, 14, (u, v) => {
      const a = u * Math.PI * 2;
      const q = (v - 0.5) * 2;
      const e = Math.pow(1 - Math.pow(Math.abs(q), 6), 1 / 4);
      const sq = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 0.55);
      return at(sq(Math.cos(a)) * 0.135 * e, 0.13 + sq(Math.sin(a)) * mix(0.075, 0.03, pack) * e, 0.25 + q * 0.22);
    }, (u, v) => (Math.abs(v - 0.5) < 0.05 ? WHITE : u > 0.45 || v > 0.75 ? BLACK : TEAL));
    // head: looks ahead in flight, so tip it back
    const look = mix(0, 0.75, spread);
    const hz = norm(add(scale(Z, Math.cos(look)), scale(Y, Math.sin(look))));
    const hy = norm(add(scale(Y, Math.cos(look)), scale(Z, -Math.sin(look))));
    const hc = add(at(0, 0, 0.6), scale(hz, 0.13));
    this.limb([at(0, 0.0, 0.5), addScaled(hc, hz, -0.04)], [0.07, 0.07], () => BLACK, X);
    this.ball(hc, [0.118, 0.145, 0.15], X, hy, hz, (_, v) => (Math.abs(v - 0.8) < 0.035 ? ORANGE : SHELL), 48);
    this.ball(addScaled(addScaled(hc, hy, -0.045), hz, -0.004), [0.106, 0.112, 0.078], X, hy, hz, () => GLASS, 44);
    this.ball(addScaled(hc, hz, 0.158), [0.022, 0.036, 0.026], X, hy, hz, () => BLACK, 8); // camera
    this.eye = add(addScaled(hc, hz, 0.1), scale(hy, -0.19));

    for (let i = 0; i < 2; i++) {
      this.limb([shoulder[i]!, elbow[i]!, wrist[i]!], [0.072, 0.056, 0.042], (_, v) => (v > 0.42 && v < 0.5 ? WHITE : ORANGE), Y);
      const d = norm(sub(wrist[i]!, elbow[i]!));
      this.limb([addScaled(wrist[i]!, d, -0.02), addScaled(wrist[i]!, d, 0.08), addScaled(wrist[i]!, d, 0.17)], [0.038, 0.047, 0.024], () => BLACK, Y, 0.6, 9);
      this.limb([hip[i]!, knee[i]!, ankle[i]!], [0.105, 0.074, 0.054], (_, v) => (v > 0.5 && v < 0.57 ? WHITE : BLACK), X);
      const fd = norm(add(at(0, -1, 0), at(0, 0.25, -1.6 * spread)));
      this.limb([addScaled(ankle[i]!, fd, -0.07), addScaled(ankle[i]!, fd, 0.05), addScaled(ankle[i]!, fd, 0.19)], [0.05, 0.056, 0.036], () => BLACK, X, 0.8, 10);
    }

    // --- wings: two ram-air skins per panel, ribs showing through ----------
    const inf = s.inflate;
    const flap = (u: number, v: number, k: number) =>
      noise2(t * 13 + k * 7 + v * 2, u * 3.1 + k) * mix(0.055, 0.009, inf) * smoothstep(0, 25, speed) * v * v;
    const panel = (A: (v: number) => Vec3, B: (v: number) => Vec3, thick: number, ribs: number, k: number, paint: Paint, sag: number) => {
      for (const side of [1, -1])
        this.patch(24, 14, (u, v) => {
          const span = Math.sin(Math.PI * u);
          const base = mix3(A(v), B(v), u);
          const prof = Math.pow(v, 0.4) * Math.pow(1 - v, 0.75) * 1.9;
          const rib = 1 - 0.3 * inf * Math.pow(Math.abs(Math.cos(u * ribs * Math.PI)), 6);
          const h = side * thick * prof * Math.pow(span, 0.45) * rib * mix(0.12, 1, inf) + flap(u, v, k) * span * 2 + 0.03 * inf * span * v;
          // trailing edge pulls into a shallow arc
          return addScaled(addScaled(base, Y, h), Z, sag * span * v * v);
        }, paint);
    };
    // once the canopy flies the arm wings are unzipped and hang off the arms
    const zip = 1 - 0.8 * smoothstep(ev.open - 1, ev.open + 1.5, t);
    const slack = s.phase === Phase.Ready ? 0.6 : 1;
    for (let i = 0; i < 2; i++) {
      const d = i ? 1 : -1;
      const pit = at(d * 0.15, 0, 0.4);
      const armAt = (v: number): Vec3 => (v < 0.5 ? mix3(shoulder[i]!, elbow[i]!, v * 2) : mix3(elbow[i]!, addScaled(wrist[i]!, norm(sub(wrist[i]!, elbow[i]!)), 0.04), v * 2 - 1));
      const side = (v: number): Vec3 => (v < 0.6 ? mix3(pit, at(d * 0.13, 0, -0.05), v / 0.6) : mix3(at(d * 0.13, 0, -0.05), mix3(hip[i]!, knee[i]!, 0.85), (v - 0.6) / 0.4));
      const inner = (v: number) => mix3(armAt(v), side(v), zip * slack);
      panel(armAt, inner, 0.085, 6, i, (u, v) =>
        v > 0.93 ? WHITE : Math.abs(u + v * 0.35 - 0.62) < 0.07 ? WHITE : u + v * 0.35 < 0.62 ? ORANGE : BLACK, 0.09 * inf);
    }
    panel(
      (v) => mix3(hip[0]!, addScaled(ankle[0]!, Z, 0.02), v),
      (v) => mix3(hip[1]!, addScaled(ankle[1]!, Z, 0.02), v),
      0.085, 6, 5, (u, v) => (v > 0.92 ? WHITE : Math.abs(u - 0.5) < v * 0.28 ? TEAL : BLACK), 0.07 * inf,
    );

    if (s.phase >= Phase.Deploy) this.canopy(s, f, ground, shoulder as [Vec3, Vec3]);
  }

  private canopy(s: Sample, f: Flight, ground: (x: number, z: number) => number, sh: [Vec3, Vec3]) {
    const t = s.t;
    const c = s.chute;
    const out = smoothstep(0, 0.85, t - f.events.deploy);
    const U = s.canopyUp;
    const h: Vec3 = quatRotate(s.q, [0, -1, 0]);
    let F = norm(addScaled(h, U, -dot(h, U)));
    if (len(F) < 0.1) F = [1, 0, 0];
    const R = cross(F, U);
    const open = Math.pow(c, 0.6);
    const L = 6.9 * out;
    const chord = 2.95 * mix(0.35, 1, open);
    const arc = 0.66 * mix(0.05, 1, open);
    const root = scale(add(sh[0], sh[1]), 0.5);
    const crush = 1 - c;
    const lift = (q: Vec3): Vec3 => {
      if (s.agl > 14) return q;
      const y = ground(s.p[0] + q[0], s.p[2] + q[2]) + 0.05 - s.p[1];
      return q[1] < y ? [q[0], y + 0.1 * Math.abs(noise2(q[0] * 2, q[2] * 2)), q[2]] : q;
    };
    const cell = (u: number) => Math.pow(Math.abs(Math.sin(u * 9 * Math.PI)), 0.6);
    const surf = (u: number, v: number, top: number): Vec3 => {
      const a = (u - 0.5) * 2 * arc;
      const taper = 1 - 0.18 * Math.pow(Math.abs(u - 0.5) * 2, 4);
      const x = (0.36 - v) * chord * taper;
      const foil = 1.75 * (Math.sqrt(v + 0.015) * 0.95 - v * 0.62 - v * v * 0.32) * mix(0.35, 1, open);
      let up = top * foil * 0.62 * (0.86 + 0.14 * cell(u));
      if (!top) up = -0.05 * cell(u) * Math.sin(Math.PI * v) * open;
      up -= s.brake * open * 0.75 * Math.pow(Math.max(0, v - 0.6) / 0.4, 1.6);
      const w = crush * 0.9 + 0.012 * smoothstep(4, 12, len(s.v));
      up += w * noise2(u * 5 + t * 5, v * 3 + top);
      const side = w * 0.4 * noise2(v * 4 + 9, t * 5 + u * 6);
      const r = L + up;
      return lift(add(root, add(scale(U, r * Math.cos(a)), add(scale(R, r * Math.sin(a) + side), scale(F, x + 0.35)))));
    };
    const paint = (top: number): Paint => (u, v) => {
      const k = Math.floor(u * 9);
      if (v < 0.035) return BLACK;
      const m = Math.abs(k - 4);
      return m === 0 ? WHITE : m === 1 ? TEAL : m === 4 && top ? WHITE : ORANGE;
    };
    for (const top of [1, 0]) this.patch(72, 16, (u, v) => surf(u, v, top), paint(top));
    // lines
    if (out > 0.05) {
      const rise = [sh[0], sh[1]].map((q) => addScaled(q, U, 0.42));
      const line = (a: Vec3, b: Vec3, w: number, col: readonly number[]) => {
        const d = norm(sub(b, a));
        for (const e of [norm(cross(d, F)), norm(cross(d, R))]) {
          const o = scale(e, w);
          const n = cross(d, e);
          const q = [sub(a, o), add(a, o), sub(b, o), add(b, o)];
          for (const i of [0, 1, 2, 1, 3, 2]) this.tri(q[i]!, n, col);
        }
      };
      const grey = [0.5, 0.5, 0.48, 0.1];
      for (let i = 0; i < 2; i++) for (const e of [-0.035, 0.035]) line(addScaled(sh[i]!, F, e), addScaled(rise[i]!, F, e * 2), 0.014, BLACK);
      for (let i = 0; i <= 9; i++)
        for (const v of [0.06, 0.33, 0.62, 0.97]) line(rise[i < 5 ? 0 : 1]!, surf(clamp(i / 9, 0.01, 0.99), v, 0), 0.005, grey);
    }
  }
}
