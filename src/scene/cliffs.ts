import type { Frustum, GL, Program, UniformValue } from "../gfx/gl";
import { createProgram, use } from "../gfx/gl";
import { DEPTH } from "../gfx/glsl";
import { columns, STRIDE, UNIT } from "../world/cliff";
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

interface Drawn { at: Vec3; lo: Vec3; hi: Vec3; vao: WebGLVertexArrayObject; fine: number; mid: number; all: number; /** metres from the camera to its box */ d: number }

/** The carved walls, drawn with the ground's own fragment shader in place of its grid. */
export class Cliffs {
  private list: Drawn[];
  /** the same by columns, each with the box round it, so that most are ruled out together */
  private columns: { lo: Vec3; hi: Vec3; list: Drawn[] }[] = [];
  private seen: Drawn[] = [];
  private prog: Program;
  bytes = 0;

  constructor(private gl: GL, chunks: Chunk[], ground: string, private behind: ReturnType<typeof ridges>) {
    this.prog = createProgram(gl, "cliffs", VS, "#define CARVED\n" + ground);
    this.list = chunks.map((k) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, k.v, gl.STATIC_DRAW);
      for (const [loc, size, type, at] of [[0, 4, gl.SHORT, 0], [1, 4, gl.SHORT, 8], [2, 4, gl.BYTE, 16]] as const) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, type, loc === 2, STRIDE, at);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, k.i, gl.STATIC_DRAW);
      this.bytes += k.v.byteLength + k.i.byteLength;
      return { at: k.at, lo: k.lo, hi: k.hi, vao, fine: k.fine, mid: k.mid, all: k.i.length, d: 0 };
    });
    const at = new Map<string, (typeof this.columns)[number]>();
    for (const c of this.list) {
      const key = `${c.at[0]} ${c.at[2]}`;
      const k = at.get(key);
      if (!k) at.set(key, { lo: [...c.lo], hi: [...c.hi], list: [c] });
      else {
        for (let a = 0; a < 3; a++) (k.lo[a] = Math.min(k.lo[a]!, c.lo[a]!)), (k.hi[a] = Math.max(k.hi[a]!, c.hi[a]!));
        k.list.push(c);
      }
    }
    this.columns = [...at.values()];
    gl.bindVertexArray(null);
  }

  draw(frame: Record<string, UniformValue>, maps: Record<string, UniformValue>, cam: Vec3, see: Frustum) {
    const gl = this.gl;
    const seen = this.seen;
    seen.length = 0;
    const lo: Vec3 = [0, 0, 0], hi: Vec3 = [0, 0, 0];
    const visible = (c: { lo: Vec3; hi: Vec3 }) => {
      for (let a = 0; a < 3; a++) (lo[a] = c.lo[a]! - cam[a]!), (hi[a] = c.hi[a]! - cam[a]!);
      return see(lo, hi);
    };
    for (const k of this.columns) {
      if (!visible(k) || this.behind(cam, k.lo, k.hi)) continue;
      for (const c of k.list) {
        if (!visible(c) || this.behind(cam, c.lo, c.hi)) continue;
        const x = Math.max(0, lo[0], -hi[0]), y = Math.max(0, lo[1], -hi[1]), z = Math.max(0, lo[2], -hi[2]);
        c.d = Math.sqrt(x * x + y * y + z * z);
        seen.push(c);
      }
    }
    if (!seen.length) return;
    seen.sort((a, b) => a.d - b.d); // near first: they hide the rest
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    use(gl, this.prog, frame, maps);
    const at = this.prog.uniforms.get("uAt")!.loc;
    const band = this.prog.uniforms.get("uBand")!.loc;
    let was = -1;
    for (const c of seen) {
      gl.uniform3f(at, c.at[0] - cam[0], c.at[1] - cam[1], c.at[2] - cam[2]);
      gl.bindVertexArray(c.vao);
      const level = c.d < BANDS[0][1] && c.fine ? 0 : c.d < BANDS[1][1] ? 1 : 2;
      if (level !== was) gl.uniform2fv(band, BANDS[level === 0 ? 0 : 1]);
      was = level;
      const [from, to] = level === 0 ? [0, c.fine] : level === 1 ? [c.fine, c.mid] : [c.mid, c.all];
      gl.drawElements(gl.TRIANGLES, to - from, gl.UNSIGNED_SHORT, from * 2);
    }
    gl.disable(gl.CULL_FACE);
  }
}

const VS = `layout(location=0) in vec4 aP; layout(location=1) in vec4 aQ; layout(location=2) in vec4 aN;
uniform vec3 uAt; uniform vec2 uBand; uniform mat4 uVP; ${DEPTH}
out vec3 vRel, vCarved; out vec2 vLight;
vec3 oct(vec2 e){ vec3 n = vec3(e.x, 1.-abs(e.x)-abs(e.y), e.y); float t = max(-n.y, 0.); n.xz -= t*vec2(n.x < 0. ? -1. : 1., n.z < 0. ? -1. : 1.); return normalize(n); }
vec2 two(float w){ int v = int(w) & 65535; return vec2(v & 255, v >> 8)/255.; }
void main(){
  vec3 p = aP.xyz/${UNIT}. + uAt, q = aQ.xyz/${UNIT}. + uAt;
  // further off, every vertex has slid onto the coarser surface before that is drawn instead
  float k = smoothstep(uBand.x, uBand.y, length(p));
  vRel = mix(p, q, k); vCarved = mix(oct(aN.xy), oct(aN.zw), k); vLight = mix(two(aP.w), two(aQ.w), k);
  gl_Position = logz(uVP*vec4(vRel,1.));
}`;
