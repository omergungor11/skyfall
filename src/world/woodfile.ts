import { Reader, Writer } from "./coder";
import type { Coder } from "./coder";
import type { Grows } from "../scene/wood";

// What the photograph says about trees, as a file: for every spot of the wood's lattice nothing, a tree or young growth. All else
// about a tree is worked out from the ground. So the wood does not have to wait for the photograph, nor depend on who unpacks it.

const walk = (io: Coder, n: number, at: (k: number) => number): Uint8Array => {
  const out = new Uint8Array(n * n);
  for (let k = 0; k < n * n; k++) {
    const i = k % n;
    const [w, u, e] = [i ? out[k - 1]! : 0, k >= n ? out[k - n]! : 0, k >= n && i < n - 1 ? out[k - n + 1]! : 0];
    const far = (i > 1 && out[k - 2]! ? 1 : 0) + (k >= 2 * n && out[k - 2 * n]! ? 1 : 0) + (k >= n && i && out[k - n - 1]! ? 1 : 0);
    const c = (((w * 3 + u) * 3 + e) * 4 + far) * 2;
    const v = at(k);
    out[k] = io.bit(c, v ? 1 : 0) ? 1 + io.bit(c + 1, v - 1) : 0;
  }
  return out;
};
const CONTEXTS = 27 * 4 * 2;
export const packWood = (spots: Uint8Array): Uint8Array => {
  const io = new Writer(CONTEXTS);
  walk(io, Math.sqrt(spots.length), (k) => spots[k]!);
  return io.end();
};
/** `n` spots along a side; plant() asks for them one after the other. */
export const readWood = (file: Uint8Array, n: number): Grows => {
  const spots = walk(new Reader(file, CONTEXTS), n, () => 0);
  let k = 0;
  return () => spots[k++] as 0 | 1 | 2;
};
