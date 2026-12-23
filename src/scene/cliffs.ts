import type { Frustum, GL, Program, Tex, UniformValue } from "../gfx/gl";
import { createProgram, texture2D, use } from "../gfx/gl";
import { DEPTH } from "../gfx/glsl";
import { Q } from "../gfx/quality";
import { columns, N, STRIDE, UNIT } from "../world/cliff";
import type { Chunk, Lay } from "../world/cliff";
import { share } from "../world/work";
import { STRIP } from "../world/terrain";
import type { Vec3 } from "../math/vec";

/** Metres over which each surface settles onto the next coarser one, which is drawn from there on. */
const BANDS = [[55, 90], [150, 230]] as const;

/** Carve every wall near the flight, off the main thread. Null when that fails: then the grid stays as it is. */
export const carveCliffs = (lay: Lay): Promise<Chunk[] | null> => {
  const n = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
  const make = () => new Worker(new URL("../world/cliff.worker.ts", import.meta.url), { type: "module" });
  return share<[number, number], Chunk[]>("Carving the cliffs", n, make, lay, columns(lay)).then((c) => c && c.flat());
};

/**
 * Tells what stands behind a ridge. From the lowest ground within some forty metres of each spot: a line of sight that runs
 * below that is inside the mountain, and so are its neighbours as far as a chunk is wide.
 */
export const ridges = (h: Float32Array) => {
  const G = 16;
  const [w, d] = [STRIP.w / G, STRIP.d / G];
  const low = new Float32Array(w * d).fill(Infinity);
  for (let j = 0; j < d * G; j++) for (let i = 0; i < w * G; i++) low[((j / G) | 0) * w + ((i / G) | 0)] = Math.min(low[((j / G) | 0) * w + ((i / G) | 0)]!, h[j * STRIP.w + i]!);
  const wide = low.map((_, k) => {
    const [i, j] = [k % w, (k / w) | 0];
    let m = Infinity;
    for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) m = Math.min(m, i + a < 0 || j + b < 0 || i + a >= w || j + b >= d ? -Infinity : low[(j + b) * w + i + a]!);
    return m;
  });
  /** Is all of a chunk out of sight from `cam`? `lo` and `hi` are its corners. */
  return (cam: Vec3, lo: Vec3, hi: Vec3): boolean => {
    const x = (lo[0] + hi[0]) / 2 - cam[0], z = (lo[2] + hi[2]) / 2 - cam[2];
    const far = Math.hypot(x, z);
    const r = Math.hypot(hi[0] - lo[0], hi[2] - lo[2]) / 2;
    if (far < r + 2 * G) return false;
    const up = hi[1] - cam[1];
    const rise = Math.max(up / (far - r), up / (far + r)); // the highest any line to it can run
    for (let s = 2 * G; s < far - r; s += 2 * G) {
      const i = Math.floor((cam[0] + (x / far) * s - STRIP.x) / G), j = Math.floor((cam[2] + (z / far) * s - STRIP.z) / G);
      if (i >= 0 && j >= 0 && i < w && j < d && cam[1] + rise * s < wide[j * w + i]! - 1) return true;
    }
    return false;
  };
};

/** Corners are numbered in pages of this many, each of one chunk only: so the shader can tell where a corner's chunk stands. */
const PAGE = 64;
const TABLE = 256; // pages in a row of the table
/** Triangles out of the picture that are drawn anyhow when they lie between others that are in it: another call costs more. */
const BRIDGE = 700;

/** A chunk: where each level's triangles are among those of its bank, `at[l]` up to `at[l] + n[l]`. */
interface Drawn { lo: Vec3; hi: Vec3; at: [number, number, number]; n: [number, number, number]; /** level drawn this frame, or -1 */ now: number }
/** As many neighbouring chunks as sixteen bits can number the corners of, in one draw where they are seen at one level. */
interface Bank { lo: Vec3; hi: Vec3; list: Drawn[]; vao: WebGLVertexArrayObject; /** its first page */ page: number; /** metres from the camera to the nearest seen */ d: number; /** seen at each level */ seen: [number, number, number] }

/** The chunks in the order they are stored: neighbours in space, that are seen together, one after another. */
export const order = <C extends { at: Vec3 }>(chunks: readonly C[]): C[] => {
  const key = (c: C) => {
    const [x, y, z] = [c.at[0] - STRIP.x, c.at[1], c.at[2] - STRIP.z].map((v) => Math.round(v / N) + 1) as Vec3;
    // along the strip in blocks of four, in each across it, then up
    return ((Math.floor(x / 4) * 64 + z) * 4 + (x % 4)) * 128 + y;
  };
  return chunks.map((c) => ({ c, k: key(c) })).sort((a, b) => a.k - b.k).map(({ c }) => c);
};

/** The carved walls, drawn with the ground's own fragment shader in place of its grid. */
export class Cliffs {
  private banks: Bank[] = [];
  private prog: Program;
  /** the corner of the chunk each page belongs to */
  private pages: Tex;
  bytes = 0;

  constructor(private gl: GL, chunks: Chunk[], ground: string, private behind: ReturnType<typeof ridges>) {
    this.prog = createProgram(gl, "cliffs", VS, "#define CARVED\n" + ground);
    // what the level leaves out never reaches the graphics card: a chunk's finest corners come first, its finest triangles too
    const parts = order(chunks).map((k) => {
      let skip = 0;
      if (Q.cliffs) for (let i = 0; i < k.fine; i++) skip = Math.max(skip, k.i[i]! + 1);
      return { k, skip, corners: k.v.byteLength / STRIDE - skip };
    });
    const paged = (n: number) => Math.ceil(n / PAGE) * PAGE;
    const groups: (typeof parts)[] = [];
    let room = 0;
    for (const p of parts) {
      if (room < paged(p.corners)) groups.push([]), (room = 65536);
      groups.at(-1)!.push(p);
      room -= paged(p.corners);
    }
    const all = parts.reduce((n, p) => n + paged(p.corners), 0);
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, all * STRIDE, gl.STATIC_DRAW);
    const table = new Float32Array(TABLE * Math.ceil(all / PAGE / TABLE) * 4);
    let page = 0;
    for (const g of groups) {
      const bank: Bank = { lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], list: [], vao: gl.createVertexArray(), page, d: 0, seen: [0, 0, 0] };
      const index = new Uint16Array(g.reduce((n, { k }) => n + k.i.length - (Q.cliffs ? k.fine : 0), 0));
      const bases = g.map(({ k, skip, corners }) => {
        const base = (page - bank.page) * PAGE;
        gl.bufferSubData(gl.ARRAY_BUFFER, page * PAGE * STRIDE, new Uint8Array(k.v, skip * STRIDE));
        for (let end = page + paged(corners) / PAGE; page < end; page++) table.set(k.at, page * 4);
        for (let a = 0; a < 3; a++) (bank.lo[a] = Math.min(bank.lo[a]!, k.lo[a]!)), (bank.hi[a] = Math.max(bank.hi[a]!, k.hi[a]!));
        bank.list.push({ lo: k.lo, hi: k.hi, at: [0, 0, 0], n: [0, 0, 0], now: -1 });
        return base - skip;
      });
      // level by level, so that chunks next to each other at the same one are a single run
      let o = 0;
      for (let l = Q.cliffs ? 1 : 0; l < 3; l++)
        g.forEach(({ k }, j) => {
          const [from, to] = l === 0 ? [0, k.fine] : l === 1 ? [k.fine, k.mid] : [k.mid, k.i.length];
          const c = bank.list[j]!;
          c.at[l] = o;
          c.n[l] = to - from;
          for (let i = from; i < to; i++) index[o++] = k.i[i]! + bases[j]!;
        });
      gl.bindVertexArray(bank.vao);
      for (const [loc, size, type, at] of [[0, 4, gl.SHORT, 0], [1, 4, gl.SHORT, 8], [2, 4, gl.BYTE, 16]] as const) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, type, loc === 2, STRIDE, bank.page * PAGE * STRIDE + at);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.bytes += index.byteLength;
      this.banks.push(bank);
    }
    this.bytes += all * STRIDE + table.byteLength;
    this.pages = texture2D(gl, TABLE, table.length / 4 / TABLE, { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST }, table);
  }

  draw(frame: Record<string, UniformValue>, maps: Record<string, UniformValue>, cam: Vec3, see: Frustum) {
    const gl = this.gl;
    const lo: Vec3 = [0, 0, 0], hi: Vec3 = [0, 0, 0];
    const visible = (c: { lo: Vec3; hi: Vec3 }) => {
      for (let a = 0; a < 3; a++) (lo[a] = c.lo[a]! - cam[a]!), (hi[a] = c.hi[a]! - cam[a]!);
      return see(lo, hi);
    };
    const seen: Bank[] = [];
    for (const b of this.banks) {
      if (!visible(b)) continue;
      b.d = Infinity;
      b.seen.fill(0);
      for (const c of b.list) {
        c.now = -1;
        if (!visible(c) || this.behind(cam, c.lo, c.hi)) continue;
        const x = Math.max(0, lo[0], -hi[0]), y = Math.max(0, lo[1], -hi[1]), z = Math.max(0, lo[2], -hi[2]);
        const d = Math.sqrt(x * x + y * y + z * z);
        c.now = Math.max(Q.cliffs, d < BANDS[0][1] && c.n[0] ? 0 : d < BANDS[1][1] ? 1 : 2);
        b.seen[c.now]!++;
        b.d = Math.min(b.d, d);
      }
      if (b.d < Infinity) seen.push(b);
    }
    if (!seen.length) return;
    seen.sort((a, b) => a.d - b.d); // near first: they hide the rest
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    use(gl, this.prog, frame, maps, { uPages: this.pages });
    const page = this.prog.uniforms.get("uPage")!.loc;
    const band = this.prog.uniforms.get("uBand")!.loc;
    for (let l = 0; l < 3; l++) {
      if (l < 2) gl.uniform2fv(band, BANDS[l]!);
      for (const b of seen) {
        if (!b.seen[l]) continue;
        gl.uniform1i(page, b.page);
        gl.bindVertexArray(b.vao);
        let from = -1, to = -1;
        const flush = () => void (to > from && gl.drawElements(gl.TRIANGLES, to - from, gl.UNSIGNED_SHORT, from * 2));
        for (const c of b.list) {
          if (c.now !== l || !c.n[l]) continue;
          if (from >= 0 && c.at[l]! - to <= BRIDGE * 3 && !clash(b, l, to, c.at[l]!)) to = c.at[l]! + c.n[l]!;
          else flush(), (from = c.at[l]!), (to = from + c.n[l]!);
        }
        flush();
      }
    }
    gl.disable(gl.CULL_FACE);
  }
}

/** Is a chunk whose triangles lie between two places of this level's list drawn at another level? Then both would show. */
const clash = (b: Bank, l: number, from: number, to: number) => b.list.some((c) => c.now >= 0 && c.now !== l && c.n[l]! > 0 && c.at[l]! >= from && c.at[l]! < to);

const VS = `layout(location=0) in vec4 aP; layout(location=1) in vec4 aQ; layout(location=2) in vec4 aN;
uniform vec3 uCam; uniform vec2 uBand; uniform mat4 uVP; uniform highp sampler2D uPages; uniform int uPage; ${DEPTH}
out vec3 vRel, vCarved; out vec2 vLight;
vec3 oct(vec2 e){ vec3 n = vec3(e.x, 1.-abs(e.x)-abs(e.y), e.y); float t = max(-n.y, 0.); n.xz -= t*vec2(n.x < 0. ? -1. : 1., n.z < 0. ? -1. : 1.); return normalize(n); }
vec2 two(float w){ int v = int(w) & 65535; return vec2(v & 255, v >> 8)/255.; }
void main(){
  int page = uPage + gl_VertexID/${PAGE}; vec3 at = texelFetch(uPages, ivec2(page%${TABLE}, page/${TABLE}), 0).xyz - uCam;
  vec3 p = aP.xyz/${UNIT}. + at, q = aQ.xyz/${UNIT}. + at;
  // further off, every vertex has slid onto the coarser surface before that is drawn instead
  float k = smoothstep(uBand.x, uBand.y, length(p));
  vRel = mix(p, q, k); vCarved = mix(oct(aN.xy), oct(aN.zw), k); vLight = mix(two(aP.w), two(aQ.w), k);
  gl_Position = logz(uVP*vec4(vRel,1.));
}`;
