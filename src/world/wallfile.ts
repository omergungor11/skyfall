import { A, B, N, S, STRIDE, UNIT } from "./cliff";
import type { Chunk } from "./cliff";
import { number, Reader, WIDTH, Writer } from "./coder";
import type { Coder } from "./coder";
import { STRIP } from "./terrain";
import type { Crag } from "../scene/crags";
import type { Vec3 } from "../math/vec";

// The carved walls as a file: what `mesh` in cliff.ts works out in seven seconds, to the last bit, in an eighth of its size.
// Told are only which lattice points are rock and what cannot be worked out from that. Which corners of a cell are rock fixes most of
// where its vertex lies and all of which triangles there are; the means of the coarser levels follow from the vertices.
// One walk, `chunk`, both writes and reads: whatever it asks for is known when writing, and told when reading.

/** What `mesh` had in hand before it packed a chunk. */
export interface Raw { live: number[]; rock: Uint8Array; tri: Int32Array }

const S2 = S * S, S3 = S * S * S;
const H = (B + 1) >> 1;
const NONE = 3; // of a lattice point: not known yet. 0 air, 1 rock, 2 outside the carved ground
const four = (c: number) => (((c / (B * B)) | 0) >> 1) * H * H + ((((c / B) | 0) % B) >> 1) * H + ((c % B) >> 1);

// contexts, one range for each kind of question
let next = 0;
const range = (n: number) => (next += n) - n;
const RAWBITS = range(1), GAP = range(WIDTH * 2), MORE = range(6), OUT = range(4), SIGN = range(4096), GONE = range(4), SPLIT = range(16), KIND = range(27);
const POS = range(WIDTH * 64), TURN = range(WIDTH * 16), LIGHT = range(WIDTH * 2 * 8);
const MEAN = range(WIDTH * 64), MTURN = range(WIDTH * 16), MLIGHT = range(WIDTH * 2 * 8), BLEND = range(WIDTH * 8), BTURN = range(WIDTH), BLIGHT = range(WIDTH);
const CONTEXTS = next;

/** One axis of a cell: which of its eight corners are the ends of the four edges along it. */
const ENDS = [[0, 1, 2, 3, 4, 5, 6, 7], [0, 4, 1, 5, 2, 6, 3, 7], [0, 2, 1, 3, 4, 6, 5, 7]] as const; // x, y (up), z
/** For each pattern of rock corners: edges crossed in all, along each axis, and those of other axes at the far side of this one. */
const CROSS = Array.from({ length: 256 }, (_, k) => {
  const along = [0, 0, 0], far = [0, 0, 0];
  ENDS.forEach((e, d) => {
    for (let i = 0; i < 8; i += 2) {
      const [p, q] = [e[i]!, e[i + 1]!];
      if (((k >> p) & 1) === ((k >> q) & 1)) continue;
      along[d]!++;
      // corner bits: 1 x, 2 z, 4 up
      if (d !== 0 && p & 1) far[0]!++;
      if (d !== 1 && p & 4) far[1]!++;
      if (d !== 2 && p & 2) far[2]!++;
    }
  });
  return { all: along[0]! + along[1]! + along[2]!, along, far };
});
/** Lattice steps along x, up and z. */
const STEP = [1, S2, S] as const;
const BSTEP = [1, B * B, B] as const;

const state = new Uint8Array(S3).fill(NONE);
const column = new Uint8Array(S2).fill(NONE);
const id = new Int32Array(S3).fill(-1);
const MOST = 40000;
const lat = new Int32Array(MOST); // lattice cell, pattern of rock corners and block of every vertex
const pat = new Uint8Array(MOST);
const blk = new Int32Array(MOST);
const kind = new Int8Array(MOST); // -1 not told yet, 0 as carved, 1 half way to the coarser surface, 2 on it
const pos = new Int16Array(MOST * 3); // in its cell
const byt = new Uint8Array(MOST * 4); // both bytes of the normal, sun, sky
// of every block: vertices, those known, sums of what is known, the mean
const many = new Int32Array(B * B * B), sum = new Float64Array(B * B * B * 7), told = new Uint8Array(B * B * B), mean = new Int16Array(B * B * B * 7);
const guess = new Float64Array(B * B * B * 3);
const cellAt = new Int32Array(B * B * B), fourAt = new Int32Array(H * H * H);
const mean4 = new Int16Array(H * H * H * 7), sum4 = new Float64Array(H * H * H * 8);
const F64 = new Float64Array(1), U32 = new Uint32Array(F64.buffer);

const s8 = (v: number) => (v << 24) >> 24;

const toBlock = (o: number) => ((((o / S2) | 0) >> 1) * B + ((((o / S) | 0) % S) >> 1)) * B + ((o % S) >> 1);

const chunk = (io: Coder, src: { k: Chunk; raw: Raw } | null): Chunk => {
  const raw = (v: number, bits: number) => {
    let r = 0;
    for (let i = 0; i < bits; i++) r += io.bit(RAWBITS, Math.floor(v / 2 ** i) & 1) * 2 ** i;
    return r;
  };
  const near = (c: number, pred: number, v: number) => pred + number(io, c, v - pred);
  const from16 = src && new Int16Array(src.k.v), from8 = src && new Uint8Array(src.k.v);
  const a = raw(src ? Math.round((src.k.at[0] - STRIP.x - 0.5) / N) : 0, 7);
  const e = raw(src ? src.k.at[1] / N + 64 : 0, 8) - 64;
  const c = raw(src ? Math.round((src.k.at[2] - STRIP.z - 0.5) / N) : 0, 5);
  const corner = (of: 0 | 1, d: number) => {
    if (src) F64[0] = (of ? src.k.hi : src.k.lo)[d]!;
    const [p, q] = [raw(U32[0]!, 32), raw(U32[1]!, 32)];
    U32[0] = p;
    U32[1] = q;
    return F64[0]!;
  };
  const lo = [corner(0, 0), corner(0, 1), corner(0, 2)] as [number, number, number], hi = [corner(1, 0), corner(1, 1), corner(1, 2)] as [number, number, number];
  const fine = raw(src && src.k.fine ? 1 : 0, 1);

  // the blocks of two metres the surface goes through: most in order, then those found by following it
  const live: number[] = [];
  const toPoint = (b: number) => 2 * ((((b / (B * B)) | 0) * S + (((b / B) | 0) % B)) * S + (b % B));
  let first = 0;
  if (src) while (first < src.raw.live.length && (!first || src.raw.live[first]! > src.raw.live[first - 1]!)) first++;
  first = raw(first, 15);
  for (let i = 0, was = -1, gap = 1; i < first; i++) {
    was += gap = 1 + number(io, GAP + (gap === 1 ? 0 : WIDTH), src ? toBlock(src.raw.live[i]!) - was - 1 : 0);
    live.push(toPoint(was));
    many[was] = 1; // for now: this one is in the list
  }
  for (let i = 0; i < live.length; i++) {
    const b = toBlock(live[i]!);
    const at = [b % B, ((b / B) | 0) % B, (b / (B * B)) | 0];
    for (let d = 0; d < 3; d++)
      for (let side = 0; side < 2; side++) {
        if (side ? at[d]! > B - 2 : !at[d]) continue;
        const to = b + (side ? 1 : -1) * (d === 0 ? 1 : d === 1 ? B : B * B);
        if (many[to] || !io.bit(MORE + d * 2 + side, src && src.raw.live[live.length] === toPoint(to) ? 1 : 0)) continue;
        many[to] = 1;
        live.push(toPoint(to));
      }
  }
  for (const o of live) many[toBlock(o)] = 0;

  // rock or air at their corners
  for (const o of live)
    for (let w = 0; w < 27; w++) {
      const k = o + (w % 3) + (((w / 3) | 0) % 3) * S + ((w / 9) | 0) * S2;
      if (state[k] !== NONE) continue;
      const p = k % S, q = ((k / S) | 0) % S;
      const x0 = p ? state[k - 1]! : NONE, x1 = p < S - 1 ? state[k + 1]! : NONE, z0 = q ? state[k - S]! : NONE, z1 = q < S - 1 ? state[k + S]! : NONE;
      const y0 = k >= S2 ? state[k - S2]! : NONE, y1 = k < S3 - S2 ? state[k + S2]! : NONE;
      const v = src ? src.raw.rock[k]! : 0;
      const g = q * S + p; // outside is outside all the way up
      if (column[g] === NONE) column[g] = io.bit(OUT + (x0 === 2 || x1 === 2 ? 1 : 0) + (z0 === 2 || z1 === 2 ? 2 : 0), v >> 1);
      state[k] = column[g] ? 2 : io.bit(SIGN + ((((x0 * 4 + x1) * 4 + z0) * 4 + z1) * 4 + y0) * 4 + y1, v);
    }

  // one vertex for every cell with both
  let n = 0;
  for (const o of live)
    for (let w = 0; w < 8; w++) {
      const k = o + (w & 1) + (w & 2 ? S : 0) + (w & 4 ? S2 : 0);
      const g = [state[k]!, state[k + 1]!, state[k + S]!, state[k + S + 1]!, state[k + S2]!, state[k + S2 + 1]!, state[k + S2 + S]!, state[k + S2 + S + 1]!];
      let m = 0, not = false;
      for (let i = 0; i < 8; i++) (m |= (g[i]! & 1) << i), (not ||= g[i] === 2);
      if (not || m === 0 || m === 255) continue;
      const b = toBlock(o);
      id[k] = n;
      lat[n] = k;
      pat[n] = m;
      blk[n] = b;
      kind[n] = -1;
      const x = CROSS[m]!;
      const at = [k % S & 1, (k / S2) & 1, ((k / S) | 0) % S & 1];
      for (let d = 0; d < 3; d++) guess[b * 3 + d]! += UNIT * (at[d]! + (x.far[d]! + x.along[d]! / 2) / x.all);
      many[b]!++;
      n++;
    }

  // two triangles for every edge that crosses the surface, less the crumbs that were swept away
  const quads: number[] = []; // its corners as vertices, then how it is split
  const used = new Uint8Array(n);
  let t = 0;
  let gone = 0;
  const quad = (k: number, da: number, db: number, flip: boolean) => {
    const a = id[k - da - db]!, c = id[k]!;
    let p = id[k - db]!, q = id[k - da]!;
    if (a < 0 || p < 0 || c < 0 || q < 0) return;
    if (flip) [p, q] = [q, p];
    let how = 0;
    if (src) {
      const T = src.raw.tri;
      if (T[t] === a && T[t + 1] === p && T[t + 2] === c && T[t + 3] === a && T[t + 4] === c && T[t + 5] === q) how = 1;
      else if (T[t] === a && T[t + 1] === p && T[t + 2] === q && T[t + 3] === p && T[t + 4] === c && T[t + 5] === q) how = 2;
      if (how) t += 6;
    }
    gone = io.bit(GONE + gone, how ? 0 : 1);
    if (gone) return;
    quads.push(a, p, c, q, how);
    used[a] = used[p] = used[c] = used[q] = 1;
  };
  for (const o of live)
    for (let w = 0; w < 8; w++) {
      const k = o + (w & 1) + (w & 2 ? S : 0) + (w & 4 ? S2 : 0);
      const s = state[k]!;
      const p = k % S;
      if (s === 2 || p < A || p >= N + A || k < A * S2 || k >= (N + A) * S2) continue;
      const q = ((k / S) | 0) % S;
      if (q < A || q >= N + A) continue;
      const x = state[k + 1]!, z = state[k + S]!, y = state[k + S2]!;
      if (x !== 2 && s !== x) quad(k, S, S2, s > 0);
      if (z !== 2 && s !== z) quad(k, S2, 1, s > 0);
      if (y !== 2 && s !== y) quad(k, 1, S, s > 0);
    }
  if (src && t !== src.raw.tri.length) throw new Error("a wall does not follow from its lattice");

  // when writing: where in the chunk each vertex and each block is found
  let own0: Int32Array | null = null, cell0: Int32Array | null = null, cells0: Int32Array | null = null;
  if (src) {
    own0 = new Int32Array(n).fill(-1);
    cell0 = new Int32Array(B * B * B).fill(-1);
    cells0 = new Int32Array(B * B * B).fill(-1);
    let m = 0;
    if (fine) for (const v of src.raw.tri) if (own0[v]! < 0) (own0[v] = m++), (cell0[blk[v]!] = own0[v]! * 10 + 4);
    const T = src.raw.tri;
    for (let i = 0; i < T.length; i += 3) {
      const [p, q, r] = [blk[T[i]!]!, blk[T[i + 1]!]!, blk[T[i + 2]!]!];
      if (p === q || q === r || p === r) continue;
      for (const c of [p, q, r]) if (cells0[c]! < 0) (cells0[c] = m * 10 + 4), (cell0[c] = m * 10), m++;
    }
  }
  /** position, normal and light at a place in the chunk's bytes: `o` 0 the first set, 4 the second */
  const read = (at: number, i: number) => (i < 3 ? from16![at + i]! : i < 5 ? s8(from8![(at - (at % 10)) * 2 + 16 + (at % 10 ? 2 : 0) + i - 3]!) : from8![at * 2 + 1 + i]!);

  // the fine vertices, as carved
  if (fine) {
    for (let v = 0, was = 0; v < n; v++) {
      if (!used[v]) continue;
      const k = lat[v]!, b = blk[v]!, m = CROSS[pat[v]!]!;
      const at = src ? own0![v]! * 10 : 0;
      const base = [((k % S) - A) * UNIT, (((k / S2) | 0) - A) * UNIT, ((((k / S) | 0) % S) - A) * UNIT];
      let how = 0;
      if (src) {
        how = 2;
        for (let i = 0; i < 7; i++) if (read(at, i) !== read(at + 4, i)) how = 1;
        if (how === 1) {
          how = 0;
          for (let d = 0; d < 3; d++) {
            const x = read(at, d) - base[d]!;
            if (x < 0 || x > UNIT || (!m.along[d] && x !== Math.round((m.far[d]! / m.all) * UNIT))) how = 1;
          }
        }
      }
      // like those round it
      const i0 = id[k - 1]!, i1 = id[k - S]!, i2 = id[k - S2]!;
      const n0 = i0 >= 0 ? kind[i0]! + 1 : 0, n1 = i1 >= 0 ? kind[i1]! + 1 : 0, n2 = i2 >= 0 ? kind[i2]! + 1 : 0;
      const kc = KIND + Math.min(8, Math.max(n0, n1, n2) * 2 + (was > 0 ? 1 : 0)) * 3;
      how = io.bit(kc, how ? 1 : 0) ? 1 + io.bit(kc + 1, how - 1) : 0;
      kind[v] = was = how;
      if (how) continue;
      for (let d = 0; d < 3; d++) {
        const low = m.far[d]! / m.all, span = m.along[d]! / m.all;
        let x: number;
        if (!m.along[d]) x = Math.round(low * UNIT);
        else {
          // the surface goes on as it did next door, to either side
          let got = 0, sum = 0, least = 1e9, most = -1e9;
          for (let g = 0; g < 3; g++) {
            if (g === d) continue;
            for (let w = -STEP[g]!; w <= STEP[g]!; w += 2 * STEP[g]!)
              for (let u = 0; u < 3; u++) {
                const o = u === 2 ? 1 : 0 - u; // level, then one down, then one up
                const i = id[k + w + o * STEP[d]!];
                if (i === undefined || i < 0 || kind[i] !== 0 || !CROSS[pat[i]!]!.along[d]) continue;
                const y = pos[i * 3 + d]! + o * UNIT;
                sum += y, got++;
                least = Math.min(least, y), most = Math.max(most, y);
                break;
              }
          }
          const pred = Math.round(Math.min((low + span) * UNIT, Math.max(low * UNIT, got ? sum / got : (low + span / 2) * UNIT)));
          const wild = got > 1 ? Math.min(3, 1 + Math.floor((most - least) / 100)) : 0;
          const ctx = (got ? 1 + Math.min(2, got - 1) : 0) * 4 + wild + (m.along[d] === m.all ? 16 : m.along[d]! * 2 >= m.all ? 32 : 48);
          x = near(POS + ctx * WIDTH, pred, src ? read(at, d) - base[d]! : 0);
        }
        pos[v * 3 + d] = x;
        sum[b * 7 + d]! += x + base[d]!;
      }
      for (let i = 0; i < 4; i++) {
        let got = 0, sum_ = 0, least = 1e9, most = -1e9;
        for (let d = 0; d < 3; d++) for (let w = -STEP[d]!; w <= STEP[d]!; w += 2 * STEP[d]!) {
          const j = id[k + w]!;
          if (!(j >= 0) || kind[j] !== 0) continue;
          const y = i < 2 ? s8(byt[j * 4 + i]!) : byt[j * 4 + i]!;
          sum_ += y, got++;
          least = Math.min(least, y), most = Math.max(most, y);
        }
        const pred = got ? Math.round(sum_ / got) : i < 2 ? 0 : 128;
        const wild = !got ? 0 : got === 1 ? 1 : most - least < 6 ? 2 : most - least < 20 ? 3 : most - least < 60 ? 4 : 5;
        const edge = pred > 252 ? 0 : pred < 3 ? 1 : 2;
        const x = i < 2 ? s8(near(TURN + wild * WIDTH, pred, src ? pred + s8(read(at, 3 + i) - pred) : 0)) : near(LIGHT + ((i - 2) * 8 + (edge < 2 ? edge : Math.min(7, 1 + wild))) * WIDTH, pred, src ? read(at, 3 + i) : 0);
        byt[v * 4 + i] = x;
        sum[b * 7 + 3 + i]! += x;
      }
      told[b]!++;
    }
  }

  // which way each pair of triangles is split: along the shorter diagonal
  const tri: number[] = [];
  const far2 = (m: number, k: number) => {
    let s = 0;
    const p = lat[m]!, q = lat[k]!;
    const off = [(p % S) - (q % S), ((p / S2) | 0) - ((q / S2) | 0), (((p / S) | 0) % S) - (((q / S) | 0) % S)];
    for (let d = 0; d < 3; d++) s += (off[d]! * UNIT + (kind[m] ? 256 : pos[m * 3 + d]!) - (kind[k] ? 256 : pos[k * 3 + d]!)) ** 2;
    return s;
  };
  for (let i = 0, was = 0; i < quads.length; i += 5) {
    const a = quads[i]!, p = quads[i + 1]!, c = quads[i + 2]!, q = quads[i + 3]!, how = quads[i + 4]!;
    const sure = !kind[a] && !kind[p] && !kind[c] && !kind[q];
    const d = far2(a, c) - far2(p, q);
    was = io.bit(SPLIT + (sure ? 0 : 8) + (d < 0 ? 0 : d > 0 ? 1 : 2 + was), how === 1 ? 1 : 0);
    if (was) tri.push(a, p, c, a, c, q);
    else tri.push(a, p, q, p, c, q);
  }

  // blocks the coarser surfaces need, in the order they are first drawn
  const own: number[] = [], cells: number[] = [], i1: number[] = [], i2: number[] = [], i4: number[] = [];
  const at = new Int32Array(n).fill(-1);
  if (fine) for (const v of tri) (at[v]! < 0 && ((at[v] = own.length), own.push(v))), i1.push(at[v]!);
  const wants = new Set<number>(own.map((v) => blk[v]!));
  for (let i = 0; i < tri.length; i += 3) {
    const p = blk[tri[i]!]!, q = blk[tri[i + 1]!]!, r = blk[tri[i + 2]!]!;
    if (p === q || q === r || p === r) continue;
    for (let j = 0; j < 3; j++) {
      const c = j === 0 ? p : j === 1 ? q : r;
      if (cellAt[c]! < 0) (cellAt[c] = own.length + cells.length), cells.push(c), wants.add(c);
      i2.push(cellAt[c]!);
    }
    const P = four(p), Q = four(q), R = four(r);
    if (P === Q || Q === R || P === R) continue;
    for (let j = 0; j < 3; j++) {
      const c = j === 0 ? p : j === 1 ? q : r;
      const w = four(c);
      if (fourAt[w]! < 0) fourAt[w] = cellAt[c]!;
      i4.push(fourAt[w]!);
    }
  }
  // their means: of the vertices just read, where all of them are known
  const order = [...wants].sort((p, q) => p - q);
  const done = new Set<number>();
  for (const b of order) {
    const x = src ? cell0![b]! : 0;
    const base = [((b % B) * 2 - A) * UNIT, (((b / (B * B)) | 0) * 2 - A) * UNIT, ((((b / B) | 0) % B) * 2 - A) * UNIT];
    const know = told[b]!, all = know === many[b];
    for (let i = 0; i < 7; i++) {
      let pred: number, ctx: number;
      if (know) (pred = Math.round(sum[b * 7 + i]! / know)), (ctx = all ? 0 : 1 + Math.min(3, many[b]! - know));
      else {
        let got = 0, s = 0;
        const g = i < 3 ? base[i]! + guess[b * 3 + i]! / many[b]! : 0;
        for (let d = 0; d < 3; d++) for (let w = -BSTEP[d]!; w <= BSTEP[d]!; w += 2 * BSTEP[d]!) {
          const j = b + w;
          if (!done.has(j)) continue;
          got++;
          if (i < 3) {
            const jb = (i === 0 ? j % B : i === 1 ? (j / (B * B)) | 0 : ((j / B) | 0) % B) * 2 - A;
            s += mean[j * 7 + i]! - (jb * UNIT + guess[j * 3 + i]! / many[j]!);
          } else s += mean[j * 7 + i]!;
        }
        pred = Math.round(i < 3 ? g + (got ? (s / got) * 0.5 : 0) : got ? s / got : i < 5 ? 0 : 128);
        ctx = 8 + Math.min(3, got);
        if (i >= 5) ctx = pred > 252 ? 5 : pred < 3 ? 6 : 7;
      }
      const v = src ? read(x, i) : 0;
      const got = i < 3 ? near(MEAN + (ctx + (i === 1 ? 16 : 0)) * WIDTH, pred, v) : i < 5 ? s8(near(MTURN + ctx * WIDTH, pred, src ? pred + s8(v - pred) : 0)) : near(MLIGHT + ((i - 5) * 8 + ctx) * WIDTH, pred, v);
      mean[b * 7 + i] = got;
      sum4[four(b) * 8 + i]! += got * many[b]!;
    }
    sum4[four(b) * 8 + 7]! += many[b]!;
    done.add(b);
  }
  for (const b of cells) {
    const f = four(b);
    if (sum4[f * 8 + 7]! < 0) continue;
    const x = src ? cells0![b]! : 0;
    // blocks of it that are not drawn here count too, and are not known
    let miss = 0;
    const [p, q, r] = [(b % B) & ~1, ((b / B) | 0) % B & ~1, ((b / (B * B)) | 0) & ~1];
    for (let w = 0; w < 8; w++) {
      const [u, v, h] = [p + (w & 1), q + ((w >> 1) & 1), r + (w >> 2)];
      if (u < B && v < B && h < B) { const j = (h * B + v) * B + u; if (many[j]! && !done.has(j)) miss++; }
    }
    for (let i = 0; i < 7; i++) {
      const pred = Math.round(sum4[f * 8 + i]! / sum4[f * 8 + 7]!);
      const ctx = miss ? 13 : 12;
      const v = src ? read(x, i) : 0;
      mean4[f * 7 + i] = i < 3 ? near(MEAN + ctx * WIDTH, pred, v) : i < 5 ? s8(near(MTURN + ctx * WIDTH, pred, src ? pred + s8(v - pred) : 0)) : near(MLIGHT + ((i - 5) * 8 + (miss ? 4 : 3)) * WIDTH, pred, v);
    }
    sum4[f * 8 + 7] = -1;
  }

  // and put together as the graphics card takes it
  const buf = new ArrayBuffer((own.length + cells.length) * STRIDE);
  const o16 = new Int16Array(buf), o8 = new Uint8Array(buf);
  const put = (at: number, i: number, v: number) => {
    if (i < 3) o16[at + i] = v;
    else if (i < 5) o8[(at - (at % 10)) * 2 + 16 + (at % 10 ? 2 : 0) + i - 3] = v;
    else o8[at * 2 + 1 + i] = v;
  };
  own.forEach((v, j) => {
    const b = blk[v]!, k = lat[v]!;
    const base = [((k % S) - A) * UNIT, (((k / S2) | 0) - A) * UNIT, ((((k / S) | 0) % S) - A) * UNIT];
    for (let i = 0; i < 7; i++) {
      const m = mean[b * 7 + i]!;
      put(j * 10 + 4, i, m);
      if (kind[v] === 2) put(j * 10, i, m);
      else if (kind[v] === 0) put(j * 10, i, i < 3 ? base[i]! + pos[v * 3 + i]! : byt[v * 4 + i - 3]!);
      else if (i < 3) put(j * 10, i, near(BLEND + WIDTH * i, Math.round(m * 0.5 + 0.5 * (base[i]! + 256)), src ? read(j * 10, i) : 0));
      else if (i < 5) put(j * 10, i, near(BTURN, m, src ? m + s8(read(j * 10, i) - m) : 0));
      else put(j * 10, i, near(BLIGHT, m, src ? read(j * 10, i) : 0));
    }
  });
  cells.forEach((b, j) => {
    const f = four(b);
    for (let i = 0; i < 7; i++) put((own.length + j) * 10, i, mean[b * 7 + i]!), put((own.length + j) * 10 + 4, i, mean4[f * 7 + i]!);
  });
  const i = new Uint16Array(i1.length + i2.length + i4.length);
  i.set(i1);
  i.set(i2, i1.length);
  i.set(i4, i1.length + i2.length);

  // leave the tables as they were found
  for (const o of live) {
    for (let w = 0; w < 27; w++) state[o + (w % 3) + (((w / 3) | 0) % 3) * S + ((w / 9) | 0) * S2] = NONE;
    const b = toBlock(o), f = four(b);
    many[b] = told[b] = 0;
    cellAt[b] = fourAt[f] = -1;
    sum.fill(0, b * 7, b * 7 + 7);
    guess.fill(0, b * 3, b * 3 + 3);
    sum4.fill(0, f * 8, f * 8 + 8);
  }
  for (let v = 0; v < n; v++) id[lat[v]!] = -1;
  column.fill(NONE);
  return { at: [STRIP.x + a * N + 0.5, e * N, STRIP.z + c * N + 0.5], lo, hi, v: buf, i, fine: i1.length, mid: i1.length + i2.length };
};
cellAt.fill(-1);
fourAt.fill(-1);

/** Walls and the crags on them, in parts that can be read side by side. First its numbers: how many parts and crags, then how many
 *  chunks and bytes each part has; then the crags as they are, then the parts. */
export const packWalls = (list: { k: Chunk; raw: Raw }[], crags: Crag[], parts: number): Uint8Array => {
  const made = Array.from({ length: parts }, (_, p) => {
    const some = list.slice(Math.round((p * list.length) / parts), Math.round(((p + 1) * list.length) / parts));
    const io = new Writer(CONTEXTS);
    for (const one of some) chunk(io, one);
    return { n: some.length, bytes: io.end() };
  });
  const head = Uint32Array.of(parts, crags.length, ...made.flatMap((m) => [m.n, m.bytes.length]));
  const rocks = Float64Array.from(crags.flatMap((c) => [c.shape, ...c.c, ...c.t, ...c.b, ...c.n, c.size, c.mirror, c.wide, c.deep, ...c.bend]));
  const all = [new Uint8Array(head.buffer), new Uint8Array(rocks.buffer), ...made.map((m) => m.bytes)];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of all) out.set(b, at), (at += b.length);
  return out;
};
const CRAG = 20;
export interface Part { n: number; bytes: Uint8Array }
export const openWalls = (file: ArrayBuffer): { parts: Part[]; crags: Crag[] } => {
  const [count = 0, rocks = 0] = new Uint32Array(file, 0, 2);
  const sizes = new Uint32Array(file, 8, count * 2);
  let at = 8 + count * 8;
  const d = new Float64Array(file.slice(at, (at += rocks * CRAG * 8)));
  const crags = Array.from({ length: rocks }, (_, i): Crag => {
    const v = d.subarray(i * CRAG, (i + 1) * CRAG);
    const three = (o: number): Vec3 => [v[o]!, v[o + 1]!, v[o + 2]!];
    return { shape: v[0]!, c: three(1), t: three(4), b: three(7), n: three(10), size: v[13]!, mirror: v[14] as 1 | -1, wide: v[15]!, deep: v[16]!, bend: three(17) };
  });
  const parts = Array.from({ length: count }, (_, i): Part => {
    const size = sizes[i * 2 + 1]!;
    at += size;
    return { n: sizes[i * 2]!, bytes: new Uint8Array(file.slice(at - size, at)) };
  });
  if (at !== file.byteLength) throw new Error("the walls' file has the wrong size");
  return { parts, crags };
};
/** `told` is called after every chunk. */
export const readPart = ({ n, bytes }: Part, told = () => {}): Chunk[] => {
  const io = new Reader(bytes, CONTEXTS);
  return Array.from({ length: n }, () => {
    const c = chunk(io, null);
    told();
    return c;
  });
};
