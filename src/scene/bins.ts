// Many copies of a few shapes, for little: every shape of a family in one buffer, and what is seen of it this frame
// gathered by shape into one other. One upload a frame, one draw a shape.

import type { GL } from "../gfx/gl";

export interface Shape3 { v: Float32Array; i: ArrayLike<number> }

/** Corners that are the same in every float become one, in the order they first come. */
export const weld = (corners: Float32Array, floats: number): Shape3 => {
  const seen = new Map<string, number>();
  const v: number[] = [];
  const i: number[] = [];
  for (let o = 0; o < corners.length; o += floats) {
    const c = corners.subarray(o, o + floats);
    const key = c.join();
    let k = seen.get(key);
    if (k === undefined) seen.set(key, (k = v.length / floats)), v.push(...c);
    i.push(k);
  }
  return { v: new Float32Array(v), i };
};

/** Shapes in one vertex array. Its first location holds `floats` a corner, the ones after it take instances: see `Bins.point`. */
export class Book {
  readonly vao: WebGLVertexArrayObject;
  private parts: { from: number; n: number }[] = [];
  private type: number;
  constructor(private gl: GL, floats: number, shapes: Shape3[], instanced: number) {
    const corners = shapes.reduce((n, s) => n + s.v.length, 0);
    const v = new Float32Array(corners);
    const small = corners / floats <= 65536;
    const i = new (small ? Uint16Array : Uint32Array)(shapes.reduce((n, s) => n + s.i.length, 0));
    this.type = small ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    let [a, b] = [0, 0];
    for (const s of shapes) {
      v.set(s.v, a);
      for (let k = 0; k < s.i.length; k++) i[b + k] = s.i[k]! + a / floats;
      this.parts.push({ from: b * i.BYTES_PER_ELEMENT, n: s.i.length });
      a += s.v.length;
      b += s.i.length;
    }
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, floats, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, i, gl.STATIC_DRAW);
    for (let k = 1; k <= instanced; k++) gl.enableVertexAttribArray(k), gl.vertexAttribDivisor(k, 1);
    gl.bindVertexArray(null);
  }
  /** `vao` must be bound, and point at the first of the copies. */
  draw(shape: number, copies: number) {
    const p = this.parts[shape]!;
    this.gl.drawElementsInstanced(this.gl.TRIANGLES, p.n, this.type, p.from, copies);
  }
}

/** Point the bound vertex array's attributes from `loc` on at item `first` of a buffer of packed floats. */
export const point = (gl: GL, buffer: WebGLBuffer, loc: number, sizes: readonly number[], first: number) => {
  const stride = sizes.reduce((a, b) => a + b, 0) * 4;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  let o = first * stride;
  for (const s of sizes) {
    gl.vertexAttribPointer(loc++, s, gl.FLOAT, false, stride, o);
    o += s * 4;
  }
};

/** Instances of `floats` numbers each, sorted into bins that end up one after another in `buffer`. */
export class Bins {
  readonly buffer: WebGLBuffer;
  readonly n: Int32Array;
  /** where each bin starts, in instances, once uploaded */
  readonly first: Int32Array;
  private lists: Float32Array[];
  private all = new Float32Array(0);
  constructor(private gl: GL, private floats: number, bins: number) {
    this.buffer = gl.createBuffer();
    this.n = new Int32Array(bins);
    this.first = new Int32Array(bins);
    this.lists = Array.from({ length: bins }, () => new Float32Array(64 * floats));
  }
  clear() {
    this.n.fill(0);
  }
  /** Copy the instance at `src[at]`; `last` takes the place of its last number. */
  add(bin: number, src: Float32Array, at: number, last?: number) {
    const F = this.floats;
    const o = this.n[bin]!++ * F;
    let l = this.lists[bin]!;
    if (o === l.length) {
      this.lists[bin] = new Float32Array(o * 2);
      this.lists[bin]!.set(l);
      l = this.lists[bin]!;
    }
    for (let i = 0; i < F; i++) l[o + i] = src[at + i]!;
    if (last !== undefined) l[o + F - 1] = last;
  }
  /** Returns how many there are in all. */
  upload(): number {
    const { gl, n, first, floats } = this;
    let total = 0;
    for (let b = 0; b < n.length; b++) (first[b] = total), (total += n[b]!);
    if (!total) return 0;
    if (this.all.length < total * floats) this.all = new Float32Array(Math.ceil(total * 1.5) * floats);
    for (let b = 0; b < n.length; b++) if (n[b]) this.all.set(this.lists[b]!.subarray(0, n[b]! * floats), first[b]! * floats);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.all, gl.STREAM_DRAW, 0, total * floats);
    return total;
  }
}
