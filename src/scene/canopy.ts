import { add, addScaled, clamp, cross, dot, len, mix, norm, quatRotate, scale, smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import type { Flight, Sample } from "../physics/flight";
import { Phase } from "../physics/flight";

export const FLOATS = 10; // position, normal, colour, gloss
export const MAX = 24000;
type Paint = (u: number, v: number) => readonly [number, number, number, number];

const RED = [0.6, 0.018, 0.02, 0.25] as const;
const WHITE = [0.68, 0.69, 0.71, 0.25] as const;
const BLACK = [0.02, 0.022, 0.026, 0.3] as const;
const GREY = [0.09, 0.095, 0.105, 0.25] as const;

/** The parachute, rebuilt on the CPU every frame. Positions are relative to the pilot. */
export class Canopy {
  readonly data = new Float32Array(MAX * FLOATS);
  count = 0;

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

  build(s: Sample, f: Flight, ground: (x: number, z: number) => number, sh: [Vec3, Vec3]) {
    this.count = 0;
    if (s.phase < Phase.Deploy) return;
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
      return m === 0 ? WHITE : m === 1 ? GREY : m === 4 && top ? WHITE : RED;
    };
    for (const top of [1, 0]) this.patch(72, 16, (u, v) => surf(u, v, top), paint(top));
    // lines
    if (out > 0.05) {
      const rise = [sh[0], sh[1]].map((q) => addScaled(q, U, 0.42));
      const line = (a: Vec3, b: Vec3, w: number, col: readonly number[]) => {
        // centre line plus a direction; the shader keeps it at least a pixel wide
        const d = norm(sub(b, a));
        for (const e of [norm(cross(d, F)), norm(cross(d, R))]) {
          const o = scale(e, -1);
          const q: [Vec3, Vec3][] = [[a, o], [a, e], [b, o], [b, e]];
          for (const i of [0, 1, 2, 1, 3, 2]) this.tri(q[i]![0], q[i]![1], [col[0]!, col[1]!, col[2]!, -w]);
        }
      };
      const grey = [0.5, 0.5, 0.48, 0.1];
      for (let i = 0; i < 2; i++) for (const e of [-0.035, 0.035]) line(addScaled(sh[i]!, F, e), addScaled(rise[i]!, F, e * 2), 0.014, BLACK);
      for (let i = 0; i <= 9; i++)
        for (const v of [0.06, 0.33, 0.62, 0.97]) line(rise[i < 5 ? 0 : 1]!, surf(clamp(i / 9, 0.01, 0.99), v, 0), 0.005, grey);
    }
  }
}
