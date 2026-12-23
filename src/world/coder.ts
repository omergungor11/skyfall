// An adaptive range coder, as in LZMA: every yes or no is told with as little as it was expected to need. The same walk over the
// data drives both ends: `bit` returns what it was given when packing, and what was packed when reading.

export interface Coder {
  /** one yes or no, expected from what came before under the same number `c` */
  bit(c: number, b: number): number;
}

/** Two memories for each, a quick one and a slow one. */
const expect = (n: number) => [new Uint16Array(n).fill(32768), new Uint16Array(n).fill(32768)] as const;
const learn = (a: Uint16Array, b: Uint16Array, c: number, bit: number) => {
  if (bit) (a[c]! -= a[c]! >> 4), (b[c]! -= b[c]! >> 7);
  else (a[c]! += (65535 - a[c]!) >> 4), (b[c]! += (65535 - b[c]!) >> 7);
};
/** chance of a zero, of 4096 */
const chance = (a: number, b: number) => Math.min(4080, Math.max(16, (a + b) >> 5));

export class Reader implements Coder {
  private range = 0xffffffff;
  private code = 0;
  private at = 0;
  private a: Uint16Array;
  private b: Uint16Array;
  constructor(private from: Uint8Array, contexts: number) {
    [this.a, this.b] = expect(contexts);
    for (let i = 0; i < 5; i++) this.code = ((this.code << 8) | this.from[this.at++]!) >>> 0;
  }
  bit(c: number): number {
    const { a, b } = this;
    const bound = (this.range >>> 12) * chance(a[c]!, b[c]!);
    let bit = 0;
    if (this.code < bound) this.range = bound;
    else (this.code -= bound), (this.range -= bound), (bit = 1);
    learn(a, b, c, bit);
    while (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | (this.at < this.from.length ? this.from[this.at++]! : 0)) >>> 0;
    }
    return bit;
  }
}

export class Writer implements Coder {
  private range = 0xffffffff;
  private low = 0;
  private held = 0;
  private more = 1;
  private out: number[] = [];
  private a: Uint16Array;
  private b: Uint16Array;
  constructor(contexts: number) {
    [this.a, this.b] = expect(contexts);
  }
  private shift() {
    if (this.low < 0xff000000 || this.low > 0xffffffff) {
      const carry = this.low > 0xffffffff ? 1 : 0;
      for (; this.more; this.more--) this.out.push((this.held + carry) & 255), (this.held = 255);
      this.held = Math.floor(this.low / 0x1000000) & 255;
    }
    this.more++;
    this.low = (this.low % 0x1000000) * 256;
  }
  bit(c: number, bit: number): number {
    const { a, b } = this;
    const bound = (this.range >>> 12) * chance(a[c]!, b[c]!);
    if (bit) (this.low += bound), (this.range -= bound);
    else this.range = bound;
    learn(a, b, c, bit);
    while (this.range < 0x1000000) (this.range = (this.range << 8) >>> 0), this.shift();
    return bit;
  }
  end(): Uint8Array {
    for (let i = 0; i < 5; i++) this.shift();
    return Uint8Array.from(this.out);
  }
}

/** Contexts taken by one kind of `number`. */
export const WIDTH = 48;
/** A whole number near zero: its size in doublings, each expected apart, then its upper digits, then the sign. `c` is a multiple of WIDTH. */
export const number = (io: Coder, c: number, v: number): number => {
  const m = v < 0 ? -v : v;
  let n = 0;
  const size = 32 - Math.clz32(m);
  while (n < 15 && io.bit(c + n, n < size ? 1 : 0)) n++;
  if (!n) return 0;
  let r = 1;
  for (let i = n - 2; i >= 0; i--) r = r * 2 + io.bit(c + (i === n - 2 ? 16 + n : i === n - 3 ? 32 + Math.min(n, 7) * 2 + (r & 1) : 32), (m >> i) & 1);
  return io.bit(c + 15, v < 0 ? 1 : 0) ? -r : r;
};
