// What the sky sends to a surface that the sun does not reach.
//
// It is the drawn sky itself (ATMOS `sky` with the thin ice cloud of sky.ts), gathered over the whole dome once and kept
// as nine numbers a colour: exact to about a percent for anything dull, and a few multiplications a pixel.
import { clamp, dot, norm, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { SKYLIGHT, SUN } from "./glsl";

/** `sky` of ATMOS, number for number. */
export const skyAt = (dir: Vec3, h0: number): Vec3 => {
  const BR = [5.8e-6, 13.5e-6, 33.1e-6], BM = 3e-5;
  const d = norm([dir[0], Math.max(dir[1], 0) + 0.012, dir[2]]);
  const dist = Math.min(160000, 42000 / Math.max(d[1], 0.05));
  const depth = (H: number) => {
    const k = (d[1] * dist) / H;
    return Math.exp(-Math.max(h0, -200) / H) * dist * (Math.abs(k) < 1e-3 ? 1 - 0.5 * k : (1 - Math.exp(-clamp(k, -40, 40))) / k);
  };
  const dr = depth(8000), tm = BM * depth(1300);
  const [pr, pm] = phase(d);
  const far = smoothstep(0.05, 0.7, BR[2]! * dr);
  return [0, 1, 2].map((i) => {
    const tr = BR[i]! * dr, a = [0.92, 0.96, 1.03][i]!, b = [0.7, 0.86, 1.11][i]!;
    const sun = (a + (b - a) * far) * 16, low = [1.07, 0.95, 0.8][i]! * 12;
    return ((tr * pr * 1.25 * sun + tm * (pm * low + 0.03 * sun)) / (tr + tm * 1.1 + 1e-9)) * (1 - Math.exp(-(tr + tm * 1.1))) + [0.045, 0.072, 0.1][i]!;
  }) as Vec3;
};
const phase = (d: Vec3) => {
  const c = dot(d, SUN), g = 0.69, g2 = g * g;
  return [0.0597 * (1 + c * c), (0.1194 * (1 - g2) * (1 + c * c)) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * c, 1.5))] as const;
};
/** Share of the sky under thin ice cloud, whose white is most of what falls into a shadow. */
const VEIL = 0.14;
/** The sky as a surface sees it: that, and the high cloud as sky.ts draws it, spread evenly. Nothing from below. */
export const dome = (d: Vec3): Vec3 => {
  if (d[1] <= 0) return [0, 0, 0];
  const a = VEIL * smoothstep(0.015, 0.16, d[1]), glow = 1.9 + 5 * phase(d)[1];
  return skyAt(d, 1200).map((c, i) => c * (1 - 0.38 * a) + a * glow * [0.98, 0.99, 1][i]!) as Vec3;
};

/** The nine shapes, as plain polynomials of the direction, and what each is worth to a dull surface facing that way. */
const SHAPES: readonly ((n: Vec3) => number)[] = [
  () => 0.282095, (n) => 0.488603 * n[1], (n) => 0.488603 * n[2], (n) => 0.488603 * n[0],
  (n) => 1.092548 * n[0] * n[1], (n) => 1.092548 * n[1] * n[2], (n) => 1.092548 * n[0] * n[2], (n) => 0.315392 * (3 * n[2] * n[2] - 1), (n) => 0.546274 * (n[0] * n[0] - n[1] * n[1]),
];
const WORTH = [Math.PI, ...Array<number>(3).fill((2 * Math.PI) / 3), ...Array<number>(5).fill(Math.PI / 4)];

/** Nine colours for a dome of light: multiplied by SHAPES at n and added up they are the light falling on a surface that faces n. */
export const gather = (light: (d: Vec3) => Vec3): Vec3[] => {
  const out = SHAPES.map((): Vec3 => [0, 0, 0]);
  const N = 48;
  for (let j = 0; j < 2 * N; j++)
    for (let i = 0; i < 4 * N; i++) {
      const y = (j + 0.5) / N - 1, r = Math.sqrt(1 - y * y), a = ((i + 0.5) / (4 * N)) * 2 * Math.PI;
      const d: Vec3 = [r * Math.cos(a), y, r * Math.sin(a)];
      const c = light(d);
      SHAPES.forEach((s, k) => {
        const w = s(d) * WORTH[k]! * ((4 * Math.PI) / (8 * N * N));
        for (let q = 0; q < 3; q++) out[k]![q]! += c[q]! * w;
      });
    }
  return out;
};
export const facing = (sh: readonly Vec3[], n: Vec3): Vec3 => [0, 1, 2].map((q) => SHAPES.reduce((s, f, k) => s + f(n) * sh[k]![q]!, 0)) as Vec3;

const LUM: Vec3 = [0.25, 0.6, 0.15];
/** Light on level ground in the shade comes to this many SKYLIGHTs: the pictures were always exposed for that. */
const LEVEL = 1.6;
export const SKY: Vec3[] = (() => {
  const sh = gather(dome);
  const k = (LEVEL * dot(SKYLIGHT, LUM)) / dot(facing(sh, [0, 1, 0]), LUM);
  return sh.map((c) => c.map((x) => x * k) as Vec3);
})();

const v3 = (c: Vec3, k = 1) => `vec3(${c.map((x) => (x * k).toFixed(5)).join(",")})`;
const [k0, k1, k2, k3, k4, k5, k6, k7, k8] = SKY as [Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3];
/** `skylight`: from the sky alone, on a surface facing n. `ambient`: with a little that the land throws back. Both are to be multiplied by albedo/PI. */
export const AMBIENT = `
vec3 skylight(vec3 n){
  return max(vec3(0.), ${v3(k0, 0.282095)} + ${v3(k1, 0.488603)}*n.y + ${v3(k2, 0.488603)}*n.z + ${v3(k3, 0.488603)}*n.x
    + (${v3(k4, 1.092548)}*n.y + ${v3(k6, 1.092548)}*n.z)*n.x + ${v3(k5, 1.092548)}*(n.y*n.z) + ${v3(k7, 0.315392)}*(3.*n.z*n.z-1.) + ${v3(k8, 0.546274)}*(n.x*n.x-n.y*n.y));
}
vec3 ambient(vec3 P, vec3 n, float ao){ return skylight(n)*ao + SUNLIGHT*(.10*(1.-n.y)*ao); }
`;
