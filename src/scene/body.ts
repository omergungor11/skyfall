import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import { BONES, FORE, REST, SHIN, THIGH, UPPER } from "./rig";
import { Bone } from "./rig";

/** Vertex: position 3, normal 3, ambient occlusion 1, part 1, bone index 4, weight 4. */
export const BODY_FLOATS = 16;
export const enum Part { Suit, Glove, Boot, Shell, Visor, Rig, Camera, Trim }
export interface BodyMesh { v: Float32Array; i: Uint32Array }

// ------------------------------------------------------------ distances ---
const { hypot, min, max, abs, exp } = Math;
const smin = (a: number, b: number, k: number) => {
  const h = max(0, k - abs(a - b)) / k;
  return min(a, b) - h * h * k * 0.25;
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
const step = (a: number, b: number, x: number) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const ell = (x: number, y: number, z: number, c: Vec3, r: Vec3) => {
  const a = (x - c[0]) / r[0], b = (y - c[1]) / r[1], d = (z - c[2]) / r[2];
  const k0 = hypot(a, b, d);
  const k1 = hypot(a / r[0], b / r[1], d / r[2]);
  return k1 < 1e-9 ? -min(...r) : (k0 * (k0 - 1)) / k1;
};
/** Tapered capsule. */
const cone = (x: number, y: number, z: number, a: Vec3, b: Vec3, ra: number, rb: number) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
  const px = x - a[0], py = y - a[1], pz = z - a[2];
  const t = min(1, max(0, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return hypot(px - bx * t, py - by * t, pz - bz * t) - (ra + (rb - ra) * t);
};
const box = (x: number, y: number, z: number, c: Vec3, h: Vec3, r: number) => {
  const a = abs(x - c[0]) - h[0] + r, b = abs(y - c[1]) - h[1] + r, d = abs(z - c[2]) - h[2] + r;
  return hypot(max(a, 0), max(b, 0), max(d, 0)) + min(max(a, b, d), 0) - r;
};
const on = (a: Vec3, d: Vec3, k: number, off: Vec3 = [0, 0, 0]): Vec3 => [a[0] + d[0] * k + off[0], a[1] + d[1] * k + off[1], a[2] + d[2] * k + off[2]];

// ---------------------------------------------------------------- suit ---
const L = [0, 1].map((i) => {
  const a = REST.arm[i]!, g = REST.leg[i]!, s = REST.shoulder[i]!, h = REST.hip[i]!, e = REST.elbow[i]!, k = REST.knee[i]!;
  return {
    s, e, h, k, w: REST.wrist[i]!, n: REST.ankle[i]!,
    bi: on(s, a, UPPER * 0.5, [0, -0.012, 0]), fo: on(e, a, FORE * 0.28), mid: on(s, a, UPPER * 0.95),
    quad: on(h, g, THIGH * 0.36, [0, -0.02, 0]), calf: on(k, g, SHIN * 0.3, [0, 0.024, 0]), glute: [h[0] * 0.85, 0.055, -0.05] as Vec3,
  };
});
const grp = new Float64Array(BONES);
/** Limb groups; also the source of the skin weights. */
const groups = (x: number, y: number, z: number) => {
  grp.fill(9);
  let d = ell(x, y, z, [0, 0.008, 0.33], [0.172, 0.118, 0.19]);
  d = smin(d, cone(x, y, z, [-0.15, 0.014, 0.455], [0.15, 0.014, 0.455], 0.07, 0.07), 0.07);
  d = smin(d, cone(abs(x), y, z, [0.03, 0.03, 0.55], [0.15, 0.022, 0.485], 0.05, 0.045), 0.05);
  d = smin(d, ell(abs(x), y, z, [0.08, -0.065, 0.385], [0.085, 0.055, 0.075]), 0.05);
  grp[Bone.Chest] = d;
  d = ell(x, y, z, [0, 0.0, 0.13], [0.148, 0.106, 0.17]);
  d = smin(d, ell(x, y, z, [0, 0.008, -0.01], [0.165, 0.112, 0.115]), 0.07);
  d = smin(d, ell(abs(x), y, z, [0.078, 0.055, -0.055], [0.088, 0.085, 0.09]), 0.05);
  grp[Bone.Pelvis] = d;
  grp[Bone.Head] = cone(x, y, z, [0, 0.014, 0.53], [0, -0.002, 0.64], 0.074, 0.064);
  for (let i = 0; i < 2; i++) {
    const q = L[i]!;
    if ((x < 0) !== (i === 0) && abs(x) > 0.05) continue;
    d = cone(x, y, z, q.s, q.e, 0.064, 0.05);
    d = smin(d, ell(x, y, z, q.s, [0.074, 0.07, 0.074]), 0.03);
    grp[Bone.ArmL + i] = smin(d, ell(x, y, z, q.bi, [0.058, 0.056, 0.075]), 0.04);
    d = cone(x, y, z, q.e, q.w, 0.049, 0.036);
    grp[Bone.ForeL + i] = smin(d, ell(x, y, z, q.fo, [0.056, 0.052, 0.075]), 0.04);
    d = cone(x, y, z, q.h, q.k, 0.088, 0.06);
    grp[Bone.ThighL + i] = smin(d, ell(x, y, z, q.quad, [0.09, 0.088, 0.17]), 0.05);
    d = cone(x, y, z, q.k, q.n, 0.059, 0.044);
    grp[Bone.ShinL + i] = smin(d, ell(x, y, z, q.calf, [0.056, 0.058, 0.115]), 0.05);
  }
};
const ridge = (u: number, v: number) => 1 - abs(noise2(u, v));
const suit = (x: number, y: number, z: number): number => {
  groups(x, y, z);
  let d = smin(grp[Bone.Pelvis]!, grp[Bone.Chest]!, 0.09);
  d = smin(d, grp[Bone.Head]!, 0.05);
  const near = (p: Vec3, r: number) => exp(-((x - p[0]) ** 2 + (y - p[1]) ** 2 + (z - p[2]) ** 2) / (r * r));
  let fold = 0.3;
  for (let i = 0; i < 2; i++) {
    const q = L[i]!;
    d = smin(d, smin(grp[Bone.ArmL + i]!, grp[Bone.ForeL + i]!, 0.035), 0.055);
    d = smin(d, smin(grp[Bone.ThighL + i]!, grp[Bone.ShinL + i]!, 0.04), 0.06);
    fold += near(q.e, 0.1) + 0.8 * near(q.s, 0.1) + 1.1 * near(q.k, 0.11) + 0.9 * near(q.h, 0.12) + 0.9 * near(q.n, 0.09) + 0.7 * near(q.w, 0.07);
  }
  if (d > 0.05 || d < -0.05) return max(d, z - 0.635, -0.868 - z);
  // cloth over the body: folds run across the limbs and bunch at the joints
  const a = Math.atan2(y, x - Math.sign(x) * 0.1);
  const arm = step(0.2, 0.3, abs(x)) * step(-0.12, 0.05, z);
  const along = arm ? abs(x) * 0.72 - z * 0.69 : z;
  const w = 0.5 * noise2(x * 6 + 3, z * 5) + 0.35 * noise2(y * 9, z * 7 + 5);
  const f = ridge(along * 15 + w * 2.2, a * 0.9 + 3) ** 3 * 0.65 + ridge(along * 31 + w * 3, a * 1.7 + 9) ** 3 * 0.35;
  d -= min(fold, 1.5) * 0.0085 * (f - 0.3);
  // harness webbing pressed into the suit
  const strap = max(
    step(0.026, 0.02, abs(abs(x) - 0.115 + 0.25 * max(0, z - 0.3))) * step(0.06, 0.09, z) * step(0.53, 0.5, z),
    step(0.017, 0.012, abs(z - 0.335)) * step(0.03, 0.0, y) * step(0.12, 0.11, abs(x)),
    step(0.026, 0.02, abs(z + 0.1 + abs(x) * 0.5 + y * 0.35)) * step(0.2, 0.18, abs(x)) * step(-0.24, -0.2, z),
  );
  return max(d - 0.0045 * strap, z - 0.635, -0.868 - z);
};

// ---------------------------------------------------------------- gear ---
const glove = (i: number) => {
  const w = REST.wrist[i]!, a = REST.arm[i]!;
  const s = i ? 1 : -1;
  const b: Vec3 = [a[2] * -s, 0, a[0] * s]; // across the palm, thumb side forward/up
  return (x: number, y: number, z: number) => {
    const px = x - w[0], pz = z - w[2];
    const u = px * a[0] + pz * a[2]; // along the hand
    const v = px * b[0] + pz * b[2];
    const t = y - w[1];
    let d = box(u, v, t, [0.05, 0, 0], [0.05, 0.042, 0.018], 0.017);
    d = smin(d, cone(u, v, t, [-0.06, 0, 0], [0.012, 0, 0], 0.047, 0.036), 0.02); // gauntlet
    for (let f = 0; f < 4; f++) {
      const o = (f - 1.5) * 0.0215;
      const l = 0.062 - 0.007 * abs(f - 1.4);
      const m: Vec3 = [0.1 + l * 0.55, o * 1.08, -0.014];
      d = smin(d, min(cone(u, v, t, [0.09, o, 0], m, 0.0125, 0.0115), cone(u, v, t, m, [0.1 + l, o * 1.05, -0.04], 0.0115, 0.0095)), 0.009);
    }
    d = smin(d, min(cone(u, v, t, [0.025, 0.036, -0.004], [0.062, 0.064, -0.018], 0.015, 0.0125), cone(u, v, t, [0.062, 0.064, -0.018], [0.09, 0.066, -0.034], 0.0125, 0.01)), 0.012);
    return d - 0.0025 * step(0.012, 0.004, abs(u + 0.012)); // wrist strap
  };
};
const boot = (i: number) => {
  const n = REST.ankle[i]!;
  return (x: number, y: number, z: number) => {
    const px = x - n[0], py = y, pz = z - n[2]; // toe towards -y, sole at -0.075
    const wid = 0.043 + 0.012 * step(0.02, -0.12, py) - 0.022 * step(-0.12, -0.21, py);
    let d = box(px, py, pz, [0, -0.055, -0.042], [wid, 0.145, 0.034], 0.03);
    d = smin(d, cone(px, py, pz, [0, 0.02, -0.02], [0, 0.022, 0.12], 0.05, 0.057), 0.045);
    d = smin(d, ell(px, py, pz, [0, -0.13, -0.035], [0.045, 0.07, 0.035]), 0.03);
    const sole = box(px, py, pz, [0, -0.055, -0.068], [wid + 0.007, 0.153, 0.013], 0.009) + 0.003 * step(-0.2, 0.4, Math.sin(py * 260)) * step(-0.066, -0.076, pz);
    d = min(d, sole);
    d -= 0.003 * step(0.2, 0.9, Math.sin(pz * 170 + py * 90)) * step(0.0, -0.03, py) * step(0.035, 0.03, abs(px)) * step(-0.03, 0, pz); // laces
    return d - 0.004 * step(0.012, 0.006, abs(pz - 0.115)); // cuff
  };
};
const HC: Vec3 = [0, 0.002, 0.752];
const shellRaw = (x: number, y: number, z: number) => {
  let d = ell(x, y, z, HC, [0.124, 0.15, 0.142]);
  d = smin(d, ell(x, y, z, [0, -0.075, 0.668], [0.096, 0.097, 0.066]), 0.045); // chin bar
  d = smin(d, ell(x, y, z, [0, 0.06, 0.69], [0.098, 0.082, 0.07]), 0.05); // nape
  return smax(d, 0.632 - z, 0.012);
};
const visorCut = (x: number, y: number, z: number) => max(box(x, y, z, [0, -0.12, 0.752 + y * 0.06], [0.112, 0.1, 0.05], 0.03), -shellRaw(x, y, z) - 0.02);
const shell = (x: number, y: number, z: number) => {
  let d = shellRaw(x, y, z);
  // raised brow and side ridges, chin vents
  d -= 0.004 * step(0.012, 0.0, abs(z - 0.822 - 0.25 * max(0, y + 0.02) + 0.5 * x * x)) * step(0.05, -0.02, y);
  d -= 0.0035 * step(0.03, 0.018, abs(x)) * step(0.0, 0.05, y) * step(0.7, 0.76, z);
  d = max(d, -(box(abs(x), y, z, [0.034, -0.17, 0.665 + 0.0], [0.02, 0.03, 0.006], 0.005)));
  return smax(d, -visorCut(x, y, z), 0.006);
};
const visor = (x: number, y: number, z: number) => max(shellRaw(x, y, z) + 0.0075, box(x, y, z, [0, -0.12, 0.752 + y * 0.06], [0.118, 0.1, 0.056], 0.03));
const camera = (x: number, y: number, z: number) => {
  let d = box(x, y, z, [0, -0.045, 0.921], [0.031, 0.017, 0.023], 0.004);
  d = min(d, box(x, y, z, [0.012, -0.064, 0.927], [0.0125, 0.006, 0.0125], 0.004));
  d = min(d, box(x, y, z, [0, -0.04, 0.892], [0.012, 0.014, 0.014], 0.003));
  return min(d, box(x, y, z, [0, -0.035, 0.884], [0.026, 0.03, 0.007], 0.005));
};
const rig = (x: number, y: number, z: number) => {
  const back = 0.128 + 0.03 * step(0.0, 0.2, z) * step(0.5, 0.3, z);
  let d = box(x, y, z, [0, back + 0.02, 0.26], [0.128 - 0.12 * max(0, 0.1 - z), 0.056, 0.205], 0.036);
  d -= 0.006 * ridge(x * 7 + 2, z * 6) ** 2;
  // closing flaps: three overlapping steps and the pin cover
  d -= 0.004 * step(0.0, 0.008, z - 0.2 - abs(x) * 0.5) + 0.004 * step(0.0, 0.008, z - 0.33 + abs(x) * 0.4);
  d = min(d, box(x, y, z, [0, back + 0.078, 0.3], [0.036, 0.008, 0.055], 0.008));
  // yoke over the shoulders
  d = smin(d, cone(abs(x), y, z, [0.085, 0.115, 0.44], [0.112, 0.0, 0.548], 0.026, 0.022), 0.025);
  d = smin(d, cone(abs(x), y, z, [0.112, 0.0, 0.548], [0.108, -0.085, 0.485], 0.02, 0.012), 0.02);
  return d;
};
/** Buckles and release handles. */
const trim = (x: number, y: number, z: number) => {
  let d = box(abs(x), y, z, [0.0, -0.127, 0.335], [0.022, 0.006, 0.013], 0.003);
  d = min(d, cone(abs(x), y, z, [0.116, -0.108, 0.27], [0.122, -0.104, 0.215], 0.0095, 0.0095));
  return min(d, box(abs(x), y, z, [0.104, -0.1, 0.45], [0.02, 0.008, 0.012], 0.003));
};

// ------------------------------------------------------------- meshing ---
type Sdf = (x: number, y: number, z: number) => number;
/** Naive surface nets: one vertex per crossed cell, quads across crossed edges. */
const nets = (f: Sdf, lo: Vec3, hi: Vec3, h: number, part: Part, skin: (p: Vec3) => [number, number][], out: { v: number[]; i: number[] }) => {
  const n = [0, 1, 2].map((k) => Math.ceil((hi[k]! - lo[k]!) / h) + 1) as Vec3;
  const [nx, ny, nz] = n;
  const g = new Float32Array(nx * ny * nz);
  for (let k = 0, q = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) g[q++] = f(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  const id = new Int32Array(g.length).fill(-1);
  const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  const base = out.v.length / BODY_FLOATS;
  let count = 0;
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let c = 0, sx = 0, sy = 0, sz = 0;
        const v = (a: number, b: number, d: number) => g[at(i + a, j + b, k + d)]!;
        const edge = (a: number, b: number, d: number, e: number, p: number, q: number) => {
          const s = v(a, b, d), t = v(e, p, q);
          if (s < 0 === t < 0) return;
          const m = s / (s - t);
          sx += a + (e - a) * m; sy += b + (p - b) * m; sz += d + (q - d) * m; c++;
        };
        const z0 = v(0, 0, 0) < 0;
        if (z0 === v(1, 0, 0) < 0 && z0 === v(0, 1, 0) < 0 && z0 === v(1, 1, 0) < 0 && z0 === v(0, 0, 1) < 0 && z0 === v(1, 0, 1) < 0 && z0 === v(0, 1, 1) < 0 && z0 === v(1, 1, 1) < 0) continue;
        for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { edge(0, a, b, 1, a, b); edge(a, 0, b, a, 1, b); edge(a, b, 0, a, b, 1); }
        const p: Vec3 = [lo[0] + (i + sx / c) * h, lo[1] + (j + sy / c) * h, lo[2] + (k + sz / c) * h];
        const e = h * 0.35;
        const grad = (): Vec3 => {
          const q: Vec3 = [f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e)];
          const l = hypot(...q) || 1;
          return [q[0] / l, q[1] / l, q[2] / l];
        };
        let N = grad();
        const d = f(...p);
        if (abs(d) < h) { p[0] -= N[0] * d; p[1] -= N[1] * d; p[2] -= N[2] * d; N = grad(); }
        let ao = 0;
        for (const r of [0.012, 0.03, 0.065, 0.12]) ao += min(1, max(0, whole(p[0] + N[0] * r, p[1] + N[1] * r, p[2] + N[2] * r) / r));
        const s = skin(p).sort((a, b) => b[1] - a[1]).slice(0, 4);
        while (s.length < 4) s.push([0, 0]);
        const sum = s.reduce((x, y) => x + y[1], 0);
        out.v.push(...p, ...N, ao / 4, part, ...s.map((x) => x[0]), ...s.map((x) => x[1] / sum));
        id[at(i, j, k)] = base + count++;
      }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (min(a, b, c, d) < 0) return;
    if (flip) out.i.push(a, c, b, a, d, c);
    else out.i.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = g[at(i, j, k)]! < 0;
        if (s !== g[at(i + 1, j, k)]! < 0) quad(id[at(i, j - 1, k - 1)]!, id[at(i, j, k - 1)]!, id[at(i, j, k)]!, id[at(i, j - 1, k)]!, !s);
        if (s !== g[at(i, j + 1, k)]! < 0) quad(id[at(i - 1, j, k - 1)]!, id[at(i - 1, j, k)]!, id[at(i, j, k)]!, id[at(i, j, k - 1)]!, !s);
        if (s !== g[at(i, j, k + 1)]! < 0) quad(id[at(i - 1, j - 1, k)]!, id[at(i, j - 1, k)]!, id[at(i, j, k)]!, id[at(i - 1, j, k)]!, !s);
      }
};
const whole: Sdf = (x, y, z) => min(z > 0.6 ? 9 : suit(x, y, z), z > 0.55 ? min(shell(x, y, z), visor(x, y, z)) : 9, y > 0.02 ? rig(x, y, z) : 9);

export const buildBody = (): BodyMesh => {
  const out = { v: [] as number[], i: [] as number[] };
  const rigid = (b: Bone) => (): [number, number][] => [[b, 1]];
  nets(suit, [-0.64, -0.2, -0.88], [0.64, 0.2, 0.65], 0.0085, Part.Suit, (p) => {
    groups(...p);
    const low = min(...grp);
    return Array.from(grp, (d, b): [number, number] => [b, exp(-(d - low) * 60)]).filter((x) => x[1] > 0.004);
  }, out);
  for (let i = 0; i < 2; i++) {
    const w = REST.wrist[i]!, n = REST.ankle[i]!;
    nets(glove(i), [w[0] - 0.16, -0.08, w[2] - 0.18], [w[0] + 0.16, 0.08, w[2] + 0.1], 0.0048, Part.Glove, rigid((Bone.HandL + i) as Bone), out);
    // the shaft follows the shin, the foot turns at the ankle
    nets(boot(i), [n[0] - 0.08, -0.23, n[2] - 0.1], [n[0] + 0.08, 0.12, n[2] + 0.2], 0.0055, Part.Boot, (p) => {
      const w = step(-0.035, 0.06, p[2] - n[2] - 0.25 * min(0, p[1] + 0.03));
      return w <= 0 ? [[Bone.FootL + i, 1]] : w >= 1 ? [[Bone.ShinL + i, 1]] : [[Bone.FootL + i, 1 - w], [Bone.ShinL + i, w]];
    }, out);
  }
  nets(shell, [-0.15, -0.21, 0.6], [0.15, 0.18, 0.92], 0.0052, Part.Shell, rigid(Bone.Head), out);
  nets(visor, [-0.15, -0.2, 0.66], [0.15, 0.02, 0.85], 0.0052, Part.Visor, rigid(Bone.Head), out);
  nets(camera, [-0.045, -0.085, 0.865], [0.045, 0.01, 0.955], 0.0028, Part.Camera, rigid(Bone.Head), out);
  nets(rig, [-0.17, -0.12, 0.02], [0.17, 0.26, 0.6], 0.0065, Part.Rig, rigid(Bone.Chest), out);
  nets(trim, [-0.14, -0.145, 0.19], [0.14, -0.08, 0.48], 0.0035, Part.Trim, rigid(Bone.Chest), out);
  return { v: new Float32Array(out.v), i: new Uint32Array(out.i) };
};
