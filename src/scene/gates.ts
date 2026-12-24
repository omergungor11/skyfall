import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT, NOISE } from "../gfx/glsl";
import { AMBIENT } from "../gfx/skylight";
import { REMEMBERED } from "./casts";
import { CLOUDSHADE } from "./land";
import { axes } from "../play/gates";
import type { Gate } from "../play/mode";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { addScaled, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";

type U = Record<string, UniformValue>;

/** Metres of the tube, and how many panels it is sewn from, every other one white. */
const TUBE = 0.75;
const PANELS = 16;
/** Kinds of cloth in the mesh. */
const RING = 0, CORD = 1, PAD = 2;

const VS = `layout(location=0) in vec4 aP; layout(location=1) in float aK;
uniform vec3 uCam, uAt, uX, uY, uZ; uniform mat4 uVP; uniform float uPix, uR; ${DEPTH}
out vec3 vRel, vN; out vec4 vP; flat out float vK;
void main(){
  vec3 mid = uAt-uCam; float far = max(length(mid), .1); vec3 p, n; vK = aK; vP = aP;
  if (aK == ${RING}.) { // around the ring, around the tube. From afar it stays wide enough to be seen
    float c = cos(aP.x), s = sin(aP.x), g = abs(sin(aP.x*${PANELS}.)); vec3 out_ = uX*c+uY*s;
    float r = max(${TUBE}, uPix*far*.9)*(1.-.10*pow(1.-g,3.)); // drawn in at every seam
    n = out_*cos(aP.y)+uZ*sin(aP.y); p = mid+out_*uR+n*r;
  } else if (aK == ${CORD}.) { // a cord, as wide as it must be: aP is where it runs, w which side
    p = aP.xyz-uCam; n = normalize(cross(normalize(p), vec3(0.,1.,0.))); p += n*aP.w*max(.03, uPix*length(p)*.45); n = -normalize(p);
  } else { p = aP.xyz-uCam; n = vec3(0.,1.,0.); p *= 1.-clamp(length(p)*.00002,.0002,.01); }
  vRel = p; vN = n; gl_Position = logz(uVP*vec4(p,1.));
}`;
const FS = `in vec3 vRel, vN; in vec4 vP; flat in float vK; out vec4 o; uniform vec3 uCam; uniform float uSun, uTime; uniform sampler2D uShade;
${ATMOS}${AMBIENT}${HEIGHT}${NOISE}uniform sampler2D uDetail;${CLOUDSHADE}${REMEMBERED}
void main(){
  vec3 P = vRel+uCam; float dist = length(vRel); vec3 V = -vRel/dist, N = normalize(vN); if (dot(N,V) < 0.) N = -N;
  const vec3 ORANGE = vec3(.72,.105,.012), WHITE = vec3(.66,.65,.62); vec3 alb = ORANGE; float sun = uSun, ao = 1., thin = .35;
  if (vK == ${RING}.) {
    float q = vP.x*${PANELS}./3.14159265, w = fwidth(q)+1e-4, k = fract(q*.5); // which panel, with a soft edge
    alb = mix(ORANGE, WHITE, smoothstep(-w,w,(abs(k-.5)-.36)*2.)); // white is lost on snow: there is less of it
    float seam = min(fract(q),1.-fract(q)); float close = exp(-dist/45.);
    ao = mix(1., .55+.45*smoothstep(.0,.07,seam), close); alb *= .82+.36*texture(uDetail, vec2(vP.x*3.1, vP.y*.35)).b; // dirt and folds
  } else if (vK == ${CORD}.) { alb = vec3(.10,.095,.085); thin = 0.; }
  else { alb = mix(WHITE, ORANGE, vP.w); vec3 n; float s; surface(P.xz, n, s, ao); N = n; sun = s*(1.-.85*texture(uShade, P.xz/SZ+.5).r*remembered(dist)); alb *= .8+.4*texture(uDetail,P.xz/2.3).b; thin = 0.; }
  sun *= cloudShade(P); float nl = dot(N,SUN); vec3 direct = alb/PI*SUNLIGHT*(max(0.,nl)+thin*max(0.,-nl))*sun;
  vec3 col = direct + alb/PI*ambient(P, N, ao);
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(direct, col));
}`;

/** Hoops of windsock cloth filled with helium, held down by cords, and a circle of the same cloth laid out on the meadow. Only a player's flight has them. */
export class Gates {
  private prog: Program;
  private hoop: Mesh;
  /** for the course on show: its cords and the circle, and how much sun reaches each hoop */
  private laid: { of: readonly Gate[]; mesh: Mesh; suns: number[] } | null = null;
  constructor(private gl: GL) {
    const [N, M] = [128, 10];
    const v: number[] = [];
    const quad = (k: number, at: (a: number, b: number) => number[]) => {
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]] as const) v.push(...at(a, b), k);
    };
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) quad(RING, (a, b) => [((i + a) / N) * Math.PI * 2, ((j + b) / M) * Math.PI * 2, 0, 0]);
    this.hoop = createMesh(gl, [4, 1], new Float32Array(v));
    this.prog = createProgram(gl, "gates", VS, FS);
  }
  private lay(gates: readonly Gate[], terrain: Terrain, sunAt: (p: Vec3) => number) {
    const v: number[] = [];
    const put = (p: Vec3, w: number, k: number) => v.push(...p, w, k);
    for (const g of gates) {
      const [x, y] = axes(g);
      for (const a of [-1, 0, 1].map((q) => q - Math.PI / 2)) {
        const from = addScaled(addScaled(g.p, x, Math.cos(a) * g.r), y, Math.sin(a) * g.r);
        const [tx, tz] = [from[0] + (from[0] - g.p[0]) * 0.8 + g.way[0] * 3, from[2] + (from[2] - g.p[2]) * 0.8 + g.way[2] * 3];
        const to: Vec3 = [tx, heightAt(terrain, tx, tz) - 0.5, tz];
        const n = 10;
        const at = (i: number): Vec3 => [0, 1, 2].map((d) => from[d]! + ((to[d]! - from[d]!) * i) / n - (d === 1 ? 0.02 * (from[1] - to[1]) * 4 * (i / n) * (1 - i / n) : 0)) as Vec3; // it sags a little
        for (let i = 0; i < n; i++) for (const [e, s] of [[0, -1], [1, -1], [0, 1], [1, -1], [1, 1], [0, 1]] as const) put(at(i + e), s, CORD);
      }
    }
    const [cx, cz] = terrain.route.target;
    for (const [r0, r1, orange] of [[0, 1.2, 1], [4, 5.2, 0], [9, 10.6, 1]] as const) {
      const n = Math.max(12, Math.round(r1 * 6));
      for (let i = 0; i < n; i++) for (const [e, s] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]] as const) {
        const a = ((i + e) / n) * Math.PI * 2, r = s ? r1 : r0;
        const [px, pz] = [cx + r * Math.cos(a), cz + r * Math.sin(a)];
        put([px, heightAt(terrain, px, pz) + 0.09, pz], orange, PAD);
      }
    }
    return { of: gates, mesh: createMesh(this.gl, [4, 1], new Float32Array(v)), suns: gates.map((g) => sunAt(g.p)) };
  }
  draw(frame: U, maps: U, gates: readonly Gate[], see: (lo: Vec3, hi: Vec3) => boolean, terrain: Terrain, sunAt: (p: Vec3) => number) {
    const { gl } = this;
    const laid = this.laid?.of === gates ? this.laid : (this.laid = this.lay(gates, terrain, sunAt));
    gl.disable(gl.CULL_FACE);
    gates.forEach((g, i) => {
      const at = sub(g.p, frame.uCam as Vec3);
      const [lo, hi] = [-1, 1].map((s) => at.map((q) => q + s * (g.r + 4)) as Vec3) as [Vec3, Vec3];
      if (!see(lo, hi)) return;
      const [x, y] = axes(g);
      use(gl, this.prog, frame, maps, { uAt: g.p, uX: x, uY: y, uZ: g.way, uR: g.r, uSun: laid.suns[i]! });
      drawMesh(gl, this.hoop);
    });
    use(gl, this.prog, frame, maps, { uAt: frame.uCam as Vec3, uX: [1, 0, 0], uY: [0, 1, 0], uZ: [0, 0, 1], uR: 1, uSun: 1 });
    drawMesh(gl, laid.mesh);
  }
}
