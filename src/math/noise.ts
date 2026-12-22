/** Deterministic PRNG (mulberry32). */
export const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const P = new Uint8Array(512);
{
  const r = rng(1312);
  for (let i = 0; i < 256; i++) P[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = P[i]!;
    P[i] = P[j]!;
    P[j] = t;
  }
  for (let i = 0; i < 256; i++) P[i + 256] = P[i]!;
}
const GX = new Float32Array(256);
const GY = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  GX[i] = Math.cos((i / 256) * Math.PI * 2);
  GY[i] = Math.sin((i / 256) * Math.PI * 2);
}

/** 2D gradient noise, roughly [-1, 1]. */
export const noise2 = (x: number, y: number): number => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const X = xi & 255;
  const Y = yi & 255;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = P[P[X]! + Y]!;
  const b = P[P[X + 1]! + Y]!;
  const c = P[P[X]! + Y + 1]!;
  const d = P[P[X + 1]! + Y + 1]!;
  const na = GX[a]! * fx + GY[a]! * fy;
  const nb = GX[b]! * (fx - 1) + GY[b]! * fy;
  const nc = GX[c]! * fx + GY[c]! * (fy - 1);
  const nd = GX[d]! * (fx - 1) + GY[d]! * (fy - 1);
  const l = na + (nb - na) * u;
  return (l + (nc + (nd - nc) * u - l) * v) * 1.45;
};

export const fbm = (x: number, y: number, oct: number): number => {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x, y);
    const t = 1.6 * x + 1.2 * y;
    y = -1.2 * x + 1.6 * y + 17.3;
    x = t + 5.1;
    a *= 0.5;
  }
  return s;
};

/** Ridged multifractal, 0..1: sharp crests with smoother valleys. */
export const ridged = (x: number, y: number, oct: number): number => {
  let s = 0;
  let a = 0.55;
  let w = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(noise2(x, y));
    n *= n;
    n *= w;
    w = Math.min(1, Math.max(0, n * 1.7));
    s += n * a;
    const t = 1.6 * x + 1.2 * y;
    y = -1.2 * x + 1.6 * y + 31.7;
    x = t + 11.9;
    a *= 0.48;
  }
  return Math.min(1, s);
};
