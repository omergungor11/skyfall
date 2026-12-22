import type { Frustum, GL, Program, UniformValue } from "../gfx/gl";
import { createProgram, use } from "../gfx/gl";
import { DEPTH } from "../gfx/glsl";
import { columns, STRIDE, UNIT } from "../world/cliff";
import type { Chunk, Lay } from "../world/cliff";
import type { Vec3 } from "../math/vec";

/** Metres over which each surface settles onto the next coarser one, which is drawn from there on. */
const BANDS = [[55, 90], [150, 230]] as const;

/** Carve every wall near the flight, off the main thread. */
export const carveCliffs = (lay: Lay): Promise<Chunk[]> => {
  const jobs = columns(lay);
  const out: Chunk[][] = [];
  let next = 0;
  // each worker takes the next column when it is done with the last, so slow cores hold nobody up
  const run = () =>
    new Promise<void>((ok, no) => {
      const w = new Worker(new URL("../world/cliff.worker.ts", import.meta.url), { type: "module" });
      let k = -1;
      const more = () => (next < jobs.length ? w.postMessage(jobs[(k = next++)]) : (w.terminate(), ok()));
      w.onmessage = (e: MessageEvent<Chunk[]>) => ((out[k] = e.data), more());
      w.onerror = (e) => no(new Error(e.message));
      w.postMessage(lay);
      more();
    });
  const n = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
  return Promise.all(Array.from({ length: n }, run)).then(() => out.flat());
};

/** The carved walls, drawn with the ground's own fragment shader in place of its grid. */
export class Cliffs {
  private list: { at: Vec3; lo: Vec3; hi: Vec3; vao: WebGLVertexArrayObject; fine: number; mid: number; all: number }[];
  private prog: Program;
  bytes = 0;

  constructor(private gl: GL, chunks: Chunk[], ground: string) {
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
      return { at: k.at, lo: k.lo, hi: k.hi, vao, fine: k.fine, mid: k.mid, all: k.i.length };
    });
    gl.bindVertexArray(null);
  }

  draw(frame: Record<string, UniformValue>, maps: Record<string, UniformValue>, cam: Vec3, see: Frustum) {
    const gl = this.gl;
    const seen = [];
    for (const c of this.list) {
      const lo = [c.lo[0] - cam[0], c.lo[1] - cam[1], c.lo[2] - cam[2]] as const;
      const hi = [c.hi[0] - cam[0], c.hi[1] - cam[1], c.hi[2] - cam[2]] as const;
      if (see(lo, hi)) seen.push({ c, d: Math.hypot(...lo.map((v, k) => Math.max(0, v, -hi[k]!))) });
    }
    if (!seen.length) return;
    seen.sort((a, b) => a.d - b.d); // near first: they hide the rest
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    use(gl, this.prog, frame, maps);
    const at = this.prog.uniforms.get("uAt")!.loc;
    const band = this.prog.uniforms.get("uBand")!.loc;
    for (const { c, d } of seen) {
      gl.uniform3f(at, c.at[0] - cam[0], c.at[1] - cam[1], c.at[2] - cam[2]);
      gl.bindVertexArray(c.vao);
      const level = d < BANDS[0][1] && c.fine ? 0 : d < BANDS[1][1] ? 1 : 2;
      const [near, far] = BANDS[level === 0 ? 0 : 1];
      gl.uniform2f(band, near, far);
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
