import type { Frustum, GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT, NOISE } from "../gfx/glsl";
import { AMBIENT } from "../gfx/skylight";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { STREAMS } from "../world/river";
import { clamp, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { REMEMBERED } from "./casts";
import { CLOUDSHADE } from "./land";
import { join } from "./runs";
import type { Run } from "./runs";

type U = Record<string, UniformValue>;
/** How far the gravel reaches past the pale bed, in half widths. */
const BANK = 1.6;
const ACROSS = 13;
const STRIDE = 8;
const RUN = 32; // points per stretch, for culling

/** Points of the bed with their half widths, hashed by 16 m cells, so trees can keep their feet dry. Each cell also lists what lies up to two cells away. */
let grid: Map<number, number[]> | null = null;
const cell = (x: number, z: number) => Math.floor(x / 16) * 4096 + Math.floor(z / 16);
export const inStream = (x: number, z: number, margin = 1.5): boolean => {
  if (!grid) {
    grid = new Map();
    for (const s of STREAMS)
      for (let i = 0; i < s.length; i += 3)
        for (let j = -2; j <= 2; j++)
          for (let h = -2; h <= 2; h++) {
            const k = cell(s[i]! + h * 16, s[i + 1]! + j * 16);
            let c = grid.get(k);
            if (!c) grid.set(k, (c = []));
            c.push(s[i]!, s[i + 1]!, s[i + 2]!);
          }
  }
  const c = grid.get(cell(x, z));
  if (c) for (let k = 0; k < c.length; k += 3) if (Math.hypot(x - c[k]!, z - c[k + 1]!) < c[k + 2]! + margin) return true;
  return false;
};

type Stretch = Run & { lo: Vec3; hi: Vec3 };
/** Streams as ribbons draped on the ground, and the stretches of their one index list. */
export interface Ribbons { v: Float32Array<ArrayBuffer>; i: Uint32Array<ArrayBuffer>; runs: Stretch[] }
export const drape = (t: Terrain): Ribbons => {
  const runs: Stretch[] = [];
  const v: number[] = [];
  const idx: number[] = [];
  for (const s of STREAMS) {
    // twice as fine as stored, so the ribbon follows the ground
    const p: [number, number, number][] = [];
    for (let i = 0; i < s.length; i += 3) {
      p.push([s[i]!, s[i + 1]!, s[i + 2]!]);
      if (i + 3 < s.length) p.push([(s[i]! + s[i + 3]!) / 2, (s[i + 1]! + s[i + 4]!) / 2, (s[i + 2]! + s[i + 5]!) / 2]);
    }
    const n = p.length;
    const at = (i: number) => p[clamp(i, 0, n - 1)]!;
    let along = 0;
    const rows: number[][] = [];
    for (let i = 0; i < n; i++) {
      const [x, z, w] = p[i]!;
      if (i) along += Math.hypot(x - at(i - 1)[0], z - at(i - 1)[1]);
      const dx = at(i + 2)[0] - at(i - 2)[0], dz = at(i + 2)[1] - at(i - 2)[1];
      const l = Math.hypot(dx, dz) || 1;
      const [a, b] = [at(i - 6), at(i + 6)];
      const fall = Math.abs(heightAt(t, a[0], a[1]) - heightAt(t, b[0], b[1])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
      const rapid = smoothstep(0.03, 0.3, fall);
      const row: number[] = [];
      const bed = heightAt(t, x, z);
      for (let k = 0; k < ACROSS; k++) {
        const q = ((k / (ACROSS - 1)) * 2 - 1) * BANK;
        const px = x + (-dz / l) * q * w, pz = z + (dx / l) * q * w;
        // the middle lies a little proud, so water wins over another stream's gravel where they meet
        const py = heightAt(t, px, pz);
        row.push(px, py + 0.1 + 0.08 * Math.max(0, 1 - Math.abs(q)), pz, q, w, along, rapid, py - bed);
      }
      rows.push(row);
    }
    const base = v.length / STRIDE;
    for (const row of rows) v.push(...row);
    for (let i0 = 0; i0 < n - 1; i0 += RUN) {
      const lo: Vec3 = [1e9, 1e9, 1e9], hi: Vec3 = [-1e9, -1e9, -1e9];
      const i1 = Math.min(n - 1, i0 + RUN);
      const first = idx.length;
      for (let i = i0; i <= i1; i++)
        for (let k = 0; k < ACROSS; k++)
          for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a]!, rows[i]![k * STRIDE + a]!)), (hi[a] = Math.max(hi[a]!, rows[i]![k * STRIDE + a]!));
      for (let i = i0; i < i1; i++)
        for (let k = 0; k < ACROSS - 1; k++) {
          const a = base + i * ACROSS + k, b = a + ACROSS;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      runs.push({ first, n: idx.length - first, d: 0, lo, hi });
    }
  }
  return { v: new Float32Array(v), i: new Uint32Array(idx), runs };
};

/** A gravel bed with glacial water running in it. */
export class Water {
  private mesh: Mesh;
  private runs: Stretch[];
  private prog: Program;
  constructor(private gl: GL, { v, i, runs }: Ribbons) {
    this.runs = runs;
    this.mesh = createMesh(gl, [3, 4, 1], v, i);
    this.prog = createProgram(gl, "water",
      `layout(location=0) in vec3 aP; layout(location=1) in vec4 aF; layout(location=2) in float aR; uniform vec3 uCam; uniform mat4 uVP;${DEPTH} out vec3 vRel; out vec4 vF; out float vRise;
void main(){ vRel = aP-uCam; vF = aF; vRise = aR;
  // the ground is drawn coarser far off: bring the ribbon towards the eye, which moves no pixel, only its depth
  float d = length(vRel); gl_Position = logz(uVP*vec4(vRel*(1.-clamp(d*.00003, .0008, .02)),1.)); }`,
      `in vec3 vRel; in vec4 vF; in float vRise; out vec4 o; uniform vec3 uCam; uniform float uTime; uniform sampler2D uDetail, uShade;
${ATMOS}${AMBIENT}${HEIGHT}${NOISE}${CLOUDSHADE}${REMEMBERED}
// xy: lean of the stone's top, z: its shade, w: how far inside its round outline
vec4 pebbles(vec2 p){
  vec2 i = floor(p), f = p-i; vec4 best = vec4(0.,0.,0.,-1.);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g = vec2(x,y), c = i+g; vec2 o = g + vec2(hash12(c), hash12(c+31.7)) - f;
    float w = 1. - length(o)/(.42+.4*hash12(c+7.1));
    if (w > best.w) best = vec4(-o, hash12(c+3.3), w);
  }
  return best;
}
void main(){
  vec3 P = vRel+uCam; float dist = length(vRel); vec3 V = -vRel/dist;
  float q = vF.x, w = vF.y, s = vF.z, rapid = vF.w;
  float e1 = texture(uDetail, P.xz/23.).b, e2 = texture(uDetail, P.xz/6.1).b;
  float x = abs(q + (e1-.5)*.55);
  if (x + (e2-.5)*.9 + (texture(uDetail,P.xz/1.7).b-.5)*.35 > 1.3) discard;
  if (x > .7 && vRise > .5 + 1.6*e2 + .8*(e1-.5)) discard; // gravel does not climb the banks
  vec3 n; float sun, ao; surface(P.xz, n, sun, ao);
  float tree = texture(uShade, P.xz/SZ+.5).r, near_ = 1.-remembered(dist);
  float lit = sun*cloudShade(P)*(1.-.8*tree*(1.-near_));
  float nl = max(0., dot(n,SUN)*.85+.15);
  vec3 amb = skylight(n)*ao*(1.-.4*tree)*.75;

  // gravel: rounded stones of two sizes, pale where dry, dark beside the water
  vec4 st = texture(uDetail, P.xz/9.);
  float near = exp(-dist/55.);
  vec3 gravel = mix(vec3(.20,.185,.155), vec3(.35,.34,.31), st.b)*(.75+.5*e2);
  vec2 slope = (st.rg-.5)*.5;
  if (near > .06) {
    vec4 a = pebbles(P.xz/.55), b = pebbles(P.xz/.17+19.);
    vec4 top = a.w > .25 ? a : b;
    float shade = top.w > 0. ? (.55+.7*top.z)*(.6+.4*smoothstep(0.,.5,top.w)) : .45;
    gravel *= mix(1., shade, near);
    slope = mix(slope, top.xy*1.3, near*step(0.,top.w));
  }
  vec2 jit = (texture(uDetail, P.xz/2.3+.37).rg-.5);

  // water lies in the middle, winding between bars of gravel
  float bar = texture(uDetail, vec2(s/110., q*.21+.5)).b;
  float half_ = .82 - .9*max(0., bar-.56) + .35*(e1-.5) + .25*rapid*0.;
  float deep = half_ - x + (texture(uDetail, P.xz/3.3).b-.5)*.22;
  float wet = smoothstep(-.02,.06,deep);
  gravel *= mix(1., .45, smoothstep(-.28,-.02,deep));
  vec3 gn = normalize(n + vec3(-slope.x, 0., -slope.y));
  vec3 col = gravel/PI*(SUNLIGHT*max(0.,dot(gn,SUN))*lit + amb);
  float share = sunShare(gravel/PI*SUNLIGHT*max(0.,dot(gn,SUN))*lit, col);

  if (wet > 0.) {
    const float speed = 2.4; // one speed: a changing one, times hours of uTime, would shear the ripples into streaks
    vec2 f = vec2(s - uTime*speed, q*w);
    vec4 a = texture(uDetail, f*vec2(.13,.16) + jit*.04), b = texture(uDetail, vec2(s - uTime*speed*1.6, q*w)*vec2(.34,.37)+.31 + jit*.06);
    float calm = exp(-dist/900.);
    vec2 r = ((a.rg-.5)*.30 + (b.rg-.5)*.22)*(.35+1.0*rapid)*calm;
    vec3 N = normalize(n*vec3(.35,1.,.35) + vec3(r.x,0.,r.y));
    vec3 R = reflect(-V, N); R.y = abs(R.y);
    float F = .025 + .975*pow(1.-max(0.,dot(N,V)),5.);
    // rock flour: an opaque pale turquoise-grey, greener and darker where it is deep
    vec3 body = mix(vec3(.19,.235,.22), vec3(.078,.135,.14), smoothstep(.05,.6,deep));
    body = mix(gravel*vec3(.55,.75,.72), body, smoothstep(0.,.28,deep));
    vec3 c = body/PI*(SUNLIGHT*max(0.,dot(n,SUN))*lit*.9 + amb*1.1);
    float csh = c.g;
    // the walls hide the low sky
    vec3 refl = mix(vec3(.05,.07,.055)*(.5+lit), sky(R, P.y), smoothstep(.04,.45,R.y));
    c = mix(c, refl, F);
    c += SUNLIGHT*lit*min(1.5, pow(max(0.,dot(R,SUN)), mix(60.,320.,calm))*mix(.3,1.6,calm))*.22*(.4+.6*smoothstep(10.,90.,dist));
    // white water: at rapids, round stones and along the edges
    float churn = a.b*.55 + b.b*.3 + texture(uDetail, f*vec2(.83,.9)+.6).b*.3 - .08;
    float thr = .80 - .30*rapid - .13*smoothstep(.22,0.,deep) - .10*smoothstep(.6,.85,st.b);
    float foam = smoothstep(thr-.07, thr+.09, churn);
    foam = max(foam, smoothstep(.55,1.,rapid)*smoothstep(.34,.62,churn));
    vec3 fc = vec3(.58,.63,.64)*(.7+.5*b.b)/PI*(SUNLIGHT*max(0.,dot(n,SUN)*.6+.4)*lit + amb*1.2);
    c = mix(c, fc, foam*.92);
    col = mix(col, c, wet);
    share = mix(share, sunShare(vec3(csh)*.5, vec3(csh)), wet);
  }
  o = vec4(aerial(col, uCam.y, -V, dist), share);
}`);
  }
  draw(frame: U, maps: U, cam: Vec3, see: Frustum) {
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    use(gl, this.prog, frame, maps);
    const seen = this.runs.filter((r) => see([r.lo[0] - cam[0], r.lo[1] - cam[1] - 2, r.lo[2] - cam[2]], [r.hi[0] - cam[0], r.hi[1] - cam[1] + 40, r.hi[2] - cam[2]]));
    gl.bindVertexArray(this.mesh.vao);
    for (const r of join(seen, 16)) gl.drawElements(gl.TRIANGLES, r.n, gl.UNSIGNED_INT, r.first * 4);
  }
}
