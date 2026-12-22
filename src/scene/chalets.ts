import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT } from "../gfx/glsl";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import type { Vec3 } from "../math/vec";
import { CLOUDSHADE } from "./land";

type U = Record<string, UniformValue>;
/** The farm by the landing meadow, read off the aerial photograph: centre, size, eaves height, roof colour. */
const FARM: [number, number, number, number, number, Vec3][] = [
  [488.2, -230.2, 9, 17, 4.6, [0.3, 0.055, 0.03]], [488.5, -244.8, 9.5, 11, 4, [0.16, 0.055, 0.04]], [497.8, -251.4, 9, 8, 3, [0.18, 0.1, 0.07]],
  [511.6, -238, 13, 15, 5.4, [0.12, 0.1, 0.095]], [513.8, -221.2, 11.5, 13, 5, [0.13, 0.12, 0.12]], [502, -201.4, 13, 11, 4.6, [0.12, 0.11, 0.11]], [455.2, -200.8, 12, 11, 3.6, [0.2, 0.17, 0.15]],
];

export class Chalets {
  private mesh: Mesh;
  private prog: Program;
  constructor(private gl: GL, t: Terrain) {
    const v: number[] = [];
    for (const [x, z, w, d, h, roof] of FARM) {
      const g = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => heightAt(t, x + (a! * w) / 2, z + (b! * d) / 2));
      const base = Math.min(...g) - 0.5;
      const top = Math.max(...g) + h * 0.8;
      const ridge = top + w * 0.27;
      const quad = (p: Vec3[], n: Vec3, c: Vec3, kind: number) => {
        for (const k of p.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) v.push(...p[k]!, ...n, ...c, kind);
      };
      const X = w / 2, Z = d / 2;
      const wood: Vec3 = [0.085, 0.046, 0.026];
      for (const s of [-1, 1]) {
        quad([[x + s * X, base, z - Z], [x + s * X, base, z + Z], [x + s * X, top, z + Z], [x + s * X, top, z - Z]], [s, 0, 0], wood, 1);
        quad([[x - X, base, z + s * Z], [x + X, base, z + s * Z], [x + X, top, z + s * Z], [x - X, top, z + s * Z]], [0, 0, s], wood, 1);
        quad([[x - X, top, z + s * Z], [x + X, top, z + s * Z], [x, ridge, z + s * Z]], [0, 0, s], wood, 1);
        // roof with eaves, and its underside edge
        const o = 1.1, y = top - o * 0.54, e = Z + 1.2, q = s * (X + o);
        quad([[x + q, y, z - e], [x + q, y, z + e], [x, ridge, z + e], [x, ridge, z - e]], [s * 0.475, 0.88, 0], roof, 0);
        quad([[x + q, y + 0.28, z - e], [x + q, y + 0.28, z + e], [x, ridge + 0.28, z + e], [x, ridge + 0.28, z - e]], [s * 0.475, 0.88, 0], roof, 0);
        quad([[x + q, y, z - e], [x + q, y, z + e], [x + q, y + 0.28, z + e], [x + q, y + 0.28, z - e]], [s, 0, 0], wood, 2);
        for (const f of [-1, 1]) quad([[x + q, y, z + f * e], [x, ridge, z + f * e], [x, ridge + 0.28, z + f * e], [x + q, y + 0.28, z + f * e]], [0, 0, f], wood, 2);
      }
      const c = [x + X * 0.4, z + Z * 0.3] as const;
      for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
        quad([[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([a, b]) => [c[0] + 0.45 * (nx + nz * a!), b ? ridge + 0.9 : top, c[1] + 0.45 * (nz + nx * a!)] as Vec3), [nx, 0, nz], [0.3, 0.29, 0.27], 2);
    }
    this.mesh = createMesh(gl, [3, 3, 4], new Float32Array(v));
    this.prog = createProgram(gl, "chalets", `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aC;
uniform vec3 uCam; uniform mat4 uVP;${DEPTH} out vec3 vRel, vN; out vec4 vC;
void main(){ vRel = aP-uCam; vN = aN; vC = aC; gl_Position = logz(uVP*vec4(vRel,1.)); }`,
      `in vec3 vRel, vN; in vec4 vC; out vec4 o; uniform vec3 uCam; uniform float uTime; uniform sampler2D uDetail;${ATMOS}${HEIGHT}${CLOUDSHADE}
void main(){
  vec3 P = vRel+uCam; float dist = length(vRel); vec3 V = -vRel/dist, N = normalize(vN); if (dot(N,V) < 0.) N = -N;
  vec3 n; float sun, ao; surface(P.xz, n, sun, ao); vec3 alb = vC.rgb; float near = exp(-dist/120.), along = abs(N.x) > .5 ? P.z : P.x, d = texture(uDetail, vec2(along,P.y)/3.).b;
  if (vC.a > .5 && vC.a < 1.5) { // weathered boards, small windows with white frames
    alb *= (.6+.9*d)*mix(1., .55+.45*smoothstep(.0,.12,abs(fract(P.y*4.5)-.5)), near);
    vec2 w = vec2(abs(fract(along/2.9)-.5)*2.9, abs(fract(P.y/2.7)-.5)*2.7); float pane = step(w.x,.42)*step(w.y,.55), frame = step(w.x,.54)*step(w.y,.67)-pane;
    alb = mix(alb, vec3(.45,.43,.40), frame); alb = mix(alb, vec3(.012,.016,.02), pane);
  } else if (vC.a < .5) alb *= (.7+.6*texture(uDetail,P.xz/2.7).b)*mix(1., .7+.3*smoothstep(0.,.2,abs(fract(P.y*3.2)-.5)), near);
  float up = .5+.5*N.y;
  o = vec4(aerial(alb/PI*(SUNLIGHT*max(0.,dot(N,SUN))*sun*cloudShade(P) + SKYLIGHT*1.5*ao*mix(.4,1.,up)), uCam.y, -V, dist), .7*step(0.,dot(N,SUN))*sun);
}`);
  }
  draw(frame: U, maps: U) {
    this.gl.disable(this.gl.CULL_FACE);
    use(this.gl, this.prog, frame, maps);
    drawMesh(this.gl, this.mesh);
  }
  /** Inside a house or right against its wall. */
  static blocks = (x: number, z: number) => FARM.some(([a, b, w, d]) => Math.abs(x - a) < w / 2 + 3 && Math.abs(z - b) < d / 2 + 3);
}
