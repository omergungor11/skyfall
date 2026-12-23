import type { BodyMesh } from "./body";

/** floats of a corner: BODY_FLOATS, without bringing the whole modeller along */
export const F = 16;
/**
 * The same corners with fewer triangles: all corners of one part inside a cell give way to the one nearest its middle.
 * For passes where only the place counts.
 */
export const coarser = ({ v, i }: BodyMesh, cell: number): Uint32Array => {
  const n = v.length / F;
  const best = new Map<number, number>();
  const key = new Float64Array(n);
  const off = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const o = k * F;
    let q = v[o + 7]!;
    let d = 0;
    for (let a = 0; a < 3; a++) {
      const x = v[o + a]! / cell;
      const c = Math.floor(x);
      q = q * 1024 + c + 512;
      d += (x - c - 0.5) ** 2;
    }
    // a thin part has a front and a back in one cell: they stay apart
    q = q * 8 + (v[o + 3]! > 0 ? 1 : 0) + (v[o + 4]! > 0 ? 2 : 0) + (v[o + 5]! > 0 ? 4 : 0);
    key[k] = q;
    off[k] = d;
    const b = best.get(q);
    if (b === undefined || d < off[b]!) best.set(q, k);
  }
  const to = new Uint32Array(n);
  for (let k = 0; k < n; k++) to[k] = best.get(key[k]!)!;
  const out: number[] = [];
  for (let k = 0; k < i.length; k += 3) {
    const a = to[i[k]!]!;
    const b = to[i[k + 1]!]!;
    const c = to[i[k + 2]!]!;
    if (a !== b && b !== c && c !== a) out.push(a, b, c);
  }
  return new Uint32Array(out);
};
