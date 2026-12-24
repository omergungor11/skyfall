import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, frustum, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT, NOISE } from "../gfx/glsl";
import { AMBIENT } from "../gfx/skylight";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { rng } from "../math/noise";
import type { Vec3 } from "../math/vec";
import { CAST, REMEMBERED } from "./casts";
import type { Inside } from "./casts";
import { CLOUDSHADE } from "./land";
import { inStream } from "./water";

type U = Record<string, UniformValue>;
/** The farm by the landing meadow, read off the aerial photograph: centre, size, eaves height, roof colour. */
const FARM: [number, number, number, number, number, Vec3][] = [
  [488.2, -230.2, 9, 17, 4.6, [0.26, 0.065, 0.035]], [488.5, -244.8, 9.5, 11, 4, [0.15, 0.065, 0.045]], [497.8, -251.4, 9, 8, 3, [0.17, 0.105, 0.07]],
  [511.6, -238, 13, 15, 5.4, [0.12, 0.1, 0.09]], [513.8, -221.2, 11.5, 13, 5, [0.13, 0.12, 0.115]], [502, -201.4, 13, 11, 4.6, [0.11, 0.11, 0.105]], [455.2, -200.8, 12, 11, 3.6, [0.19, 0.16, 0.14]],
];
/** The track from the barn across the yard and out to the south. */
const TRACK: [number, number][] = [[461, -203], [478, -211], [495, -212], [500.5, -225], [500.5, -243], [496, -259], [488, -272], [484, -288]];

/** What a surface is made of, told to the shader. */
const ROOF = 0, BOARDS = 1, TRIM = 2, STONE = 3, GLASS = 4, GRAVEL = 5, YARD = 6;

export class Chalets {
  private lo: Vec3 = [1e9, 1e9, 1e9];
  private hi: Vec3 = [-1e9, -1e9, -1e9];
  private mesh: Mesh;
  private prog: Program;
  private shadow: Program;
  constructor(private gl: GL, t: Terrain) {
    const v: number[] = [];
    const rand = rng(23);
    const quad = (p: Vec3[], n: Vec3, c: Vec3, kind: number, top?: Vec3) => {
      for (const k of p.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) v.push(...p[k]!, ...n, ...(top && k > 1 ? top : c), kind);
    };
    /** An upright board or beam: between two points on the ground plan, from y0 to y1. */
    const beam = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, thick: number, c: Vec3, kind = TRIM) => {
      const l = Math.hypot(x1 - x0, z1 - z0) || 1;
      const nx = (-(z1 - z0) / l) * thick * 0.5, nz = ((x1 - x0) / l) * thick * 0.5;
      const a: [number, number] = [x0 + nx, z0 + nz], b: [number, number] = [x1 + nx, z1 + nz], d: [number, number] = [x1 - nx, z1 - nz], e: [number, number] = [x0 - nx, z0 - nz];
      for (const [p, q] of [[a, b], [b, d], [d, e], [e, a]]) {
        const m = Math.hypot(q![0] - p![0], q![1] - p![1]) || 1;
        quad([[p![0], y0, p![1]], [q![0], y0, q![1]], [q![0], y1, q![1]], [p![0], y1, p![1]]], [-(q![1] - p![1]) / m, 0, (q![0] - p![0]) / m], c, kind);
      }
      quad([[a[0], y1, a[1]], [b[0], y1, b[1]], [d[0], y1, d[1]], [e[0], y1, e[1]]], [0, 1, 0], c, kind);
    };
    for (const [x, z, w, d, h, roof] of FARM) {
      const g = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => heightAt(t, x + (a! * w) / 2, z + (b! * d) / 2));
      const low = Math.min(...g) - 0.5;
      const sill = Math.max(...g) + 0.85; // where the stone ends and the timber begins
      const top = Math.max(...g) + h * 0.8;
      const ridge = top + w * 0.27;
      const X = w / 2, Z = d / 2;
      const age = rand();
      const wood: Vec3 = [0.10 + 0.07 * age, 0.055 + 0.04 * age, 0.028 + 0.028 * age];
      const eaveShade: Vec3 = [wood[0] * 0.45, wood[1] * 0.45, wood[2] * 0.45];
      const stone: Vec3 = [0.23, 0.22, 0.2];
      const shutter: Vec3 = rand() < 0.45 ? [0.035, 0.09, 0.045] : rand() < 0.5 ? [0.22, 0.035, 0.02] : [0.16, 0.085, 0.04];
      const white: Vec3 = [0.5, 0.48, 0.43];
      for (const s of [-1, 1]) {
        quad([[x + s * (X + 0.15), low, z - Z - 0.15], [x + s * (X + 0.15), low, z + Z + 0.15], [x + s * (X + 0.15), sill, z + Z + 0.15], [x + s * (X + 0.15), sill, z - Z - 0.15]], [s, 0, 0], stone, STONE);
        quad([[x - X - 0.15, low, z + s * (Z + 0.15)], [x + X + 0.15, low, z + s * (Z + 0.15)], [x + X + 0.15, sill, z + s * (Z + 0.15)], [x - X - 0.15, sill, z + s * (Z + 0.15)]], [0, 0, s], stone, STONE);
        quad([[x + s * X, sill, z - Z], [x + s * (X + 0.15), sill, z - Z], [x + s * (X + 0.15), sill, z + Z], [x + s * X, sill, z + Z]], [0, 1, 0], stone, STONE);
        quad([[x - X, sill, z + s * Z], [x + X, sill, z + s * Z], [x + X, sill, z + s * (Z + 0.15)], [x - X, sill, z + s * (Z + 0.15)]], [0, 1, 0], stone, STONE);
        quad([[x + s * X, sill, z - Z], [x + s * X, sill, z + Z], [x + s * X, top, z + Z], [x + s * X, top, z - Z]], [s, 0, 0], wood, BOARDS, eaveShade);
        quad([[x - X, sill, z + s * Z], [x + X, sill, z + s * Z], [x + X, top, z + s * Z], [x - X, top, z + s * Z]], [0, 0, s], wood, BOARDS);
        quad([[x - X, top, z + s * Z], [x + X, top, z + s * Z], [x, ridge, z + s * Z]], [0, 0, s], wood, BOARDS);
        // corner posts, where the timbers cross
        for (const u of [-1, 1]) beam(x + u * X, z + s * (Z - 0.2), x + u * X, z + s * (Z + 0.12), sill, top, 0.24, eaveShade);
        // a wide roof with a thick edge, its underside and the purlins that carry it
        const o = 1.3, y = top - o * 0.54, e = Z + 1.5, q = s * (X + o), n: Vec3 = [s * 0.475, 0.88, 0];
        quad([[x + q, y, z - e], [x + q, y, z + e], [x, ridge, z + e], [x, ridge, z - e]], n, eaveShade, TRIM);
        quad([[x + q, y + 0.3, z - e], [x + q, y + 0.3, z + e], [x, ridge + 0.3, z + e], [x, ridge + 0.3, z - e]], n, roof, ROOF);
        quad([[x + q, y, z - e], [x + q, y, z + e], [x + q, y + 0.3, z + e], [x + q, y + 0.3, z - e]], [s, 0, 0], wood, TRIM);
        for (const f of [-1, 1]) quad([[x + q, y, z + f * e], [x, ridge, z + f * e], [x, ridge + 0.32, z + f * e], [x + q, y + 0.32, z + f * e]], [0, 0, f], wood, TRIM);
        beam(x + s * X, z - e + 0.1, x + s * X, z + e - 0.1, top - 0.28, top - 0.04, 0.22, wood);
      }
      beam(x, z - Z - 1.45, x, z + Z + 1.45, ridge + 0.2, ridge + 0.42, 0.34, [roof[0] * 0.6, roof[1] * 0.6, roof[2] * 0.6]);

      /** Things fixed to a wall: its outward normal, and positions measured along it. */
      const wall = (nx: number, nz: number) => {
        const half = nx ? Z : X, off = nx ? X : Z;
        const at = (u: number, y: number, o: number): Vec3 => [x + nx * (off + o) + nz * u, y, z + nz * (off + o) - nx * u];
        const panel = (u0: number, u1: number, y0: number, y1: number, o: number, c: Vec3, kind = TRIM) =>
          quad([at(u0, y0, o), at(u1, y0, o), at(u1, y1, o), at(u0, y1, o)], [nx, 0, nz], c, kind);
        const window = (u: number, y: number, shut: boolean) => {
          panel(u - 0.55, u + 0.55, y - 0.66, y + 0.66, 0.05, white);
          panel(u - 0.45, u + 0.45, y - 0.56, y + 0.56, 0.07, [0.014, 0.018, 0.022], GLASS);
          panel(u - 0.025, u + 0.025, y - 0.56, y + 0.56, 0.09, white);
          panel(u - 0.45, u + 0.45, y + 0.08, y + 0.12, 0.09, white);
          panel(u - 0.66, u + 0.66, y - 0.78, y - 0.66, 0.14, wood);
          if (shut) for (const s of [-1, 1]) panel(u + s * 0.58, u + s * 1.02, y - 0.62, y + 0.62, 0.1, shutter, BOARDS);
        };
        return { half, at, panel, window };
      };
      const floors = Math.max(1, Math.floor((top - sill - 0.4) / 2.2));
      for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const f = wall(nx, nz);
        const n = Math.max(1, Math.floor((f.half * 2 - 1.2) / 2.7));
        for (let k = 0; k < floors; k++)
          for (let i = 0; i < n; i++) {
            const u = (i - (n - 1) / 2) * ((f.half * 2 - 1.2) / n);
            if (rand() < 0.16) continue;
            f.window(u, sill + 1.15 + k * 2.3, rand() < 0.85);
          }
        if (nz) f.window(0, top + (ridge - top) * 0.3, false);
      }
      // the front faces the meadow to the south: door, step and a balcony under the gable
      const south = wall(0, -1);
      const door = X * 0.55, ground = heightAt(t, x - door, z - Z - 0.4);
      south.panel(door - 0.65, door + 0.65, ground - 0.1, ground + 2.15, 0.2, [0.45, 0.43, 0.39]);
      south.panel(door - 0.52, door + 0.52, ground - 0.1, ground + 2.02, 0.23, [0.07, 0.035, 0.018], BOARDS);
      beam(x - door - 0.8, z - Z - 0.45, x - door + 0.8, z - Z - 0.45, low, ground + 0.12, 0.6, stone, STONE);
      if (top - sill > 2.2) {
        const y = Math.min(sill + 2.15, top - 0.45), out = z - Z - 1.0;
        beam(x - X - 0.2, z - Z - 0.5, x + X + 0.2, z - Z - 0.5, y - 0.16, y, 1.1, wood);
        for (let u = -X - 0.2; u <= X + 0.2; u += 0.3) beam(x + u, out, x + u + 0.17, out, y, y + 0.9, 0.05, wood, BOARDS);
        beam(x - X - 0.25, out, x + X + 0.25, out, y + 0.9, y + 1.02, 0.14, eaveShade);
        for (const u of [-1, 1]) beam(x + u * (X + 0.15), out, x + u * (X + 0.15), z - Z, y + 0.9, y + 1.0, 0.1, eaveShade);
      }
      // trodden earth round the walls, where the photograph only has the old roofs and their shade
      for (let pz = z - Z - 3.5; pz < z + Z + 3.5; pz += 1.5)
        for (let px = x - X - 3.5; px < x + X + 3.5; px += 1.5)
          for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
            const qx = px + a! * 1.5, qz = pz + b! * 1.5;
            const out = Math.hypot(Math.max(0, Math.abs(qx - x) - X), Math.max(0, Math.abs(qz - z) - Z)) / 3.5;
            v.push(qx, heightAt(t, qx, qz) + 0.045, qz, 0, 1, 0, out, 0, 0, YARD);
          }
      // split logs stacked along the east wall (x runs west)
      for (let j = 0; j < 4; j++) {
        const gy = heightAt(t, x - X - 0.55, z);
        beam(x - X - 0.5, z - Z * 0.6 + rand() * 0.3, x - X - 0.5, z + Z * 0.55 - rand() * 0.3, gy + j * 0.27 - 0.05, gy + j * 0.27 + 0.2, 0.55, [0.2 + 0.06 * rand(), 0.13, 0.07], STONE);
      }
      // chimney with its cap
      const cx = x + X * 0.4, cz = z + Z * 0.3;
      beam(cx - 0.4, cz, cx + 0.4, cz, top, ridge + 0.9, 0.75, [0.27, 0.26, 0.24], STONE);
      beam(cx - 0.55, cz, cx + 0.55, cz, ridge + 1.05, ridge + 1.18, 1.0, [0.09, 0.085, 0.08]);
    }

    // a rail fence round the farm, open where the track passes and where the stream runs
    const yard: [number, number][] = [[446, -190], [470, -188], [520, -190], [524, -215], [523, -250], [508, -262], [478, -258], [470, -225], [448, -213], [446, -190]];
    const nearTrack = (x: number, z: number) =>
      TRACK.slice(1).some(([bx, bz], i) => {
        const [ax, az] = TRACK[i]!;
        const k = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
        return Math.hypot(x - ax - (bx - ax) * k, z - az - (bz - az) * k) < 2.6;
      });
    for (let i = 1; i < yard.length; i++) {
      const [a, b] = [yard[i - 1]!, yard[i]!];
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.4);
      for (let k = 0; k < n; k++) {
        const p = [0, 1].map((e) => [a[0] + ((b[0] - a[0]) * (k + e)) / n, a[1] + ((b[1] - a[1]) * (k + e)) / n] as const);
        const [[x0, z0], [x1, z1]] = p as [[number, number], [number, number]];
        if (nearTrack(x0, z0) || nearTrack(x1, z1) || inStream(x0, z0, 1)) continue;
        const y0 = heightAt(t, x0, z0), y1 = heightAt(t, x1, z1);
        const c: Vec3 = [0.10 + 0.05 * rand(), 0.078 + 0.035 * rand(), 0.055];
        beam(x0, z0, x0 + 0.14, z0, y0 - 0.2, y0 + 1.05 + 0.1 * rand(), 0.14, c);
        const l = Math.hypot(x1 - x0, z1 - z0);
        const nx = -(z1 - z0) / l, nz = (x1 - x0) / l;
        for (const r of [0.45, 0.82]) quad([[x0, y0 + r, z0], [x1, y1 + r, z1], [x1, y1 + r + 0.13, z1], [x0, y0 + r + 0.13, z0]], [nx, 0, nz], c, TRIM);
      }
    }
    // two worn wheel tracks, laid on the ground
    for (let i = 1; i < TRACK.length; i++) {
      const [a, b] = [TRACK[i - 1]!, TRACK[i]!];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const sx = -(b[1] - a[1]) / l, sz = (b[0] - a[0]) / l;
      const n = Math.ceil(l / 1.5);
      for (let k = 0; k < n; k++) {
        const at = (e: number, q: number): Vec3 => {
          const x = a[0] + ((b[0] - a[0]) * (k + e)) / n + sx * q, z = a[1] + ((b[1] - a[1]) * (k + e)) / n + sz * q;
          return [x, heightAt(t, x, z) + 0.07, z];
        };
        // colour carries the place across the track, for ragged edges
        for (const [q0, q1] of [[-1.6, 0], [0, 1.6]] as const) {
          const vert = (e: number, q: number) => v.push(...at(e, q), 0, 1, 0, q / 1.6, 0, 0, GRAVEL);
          vert(0, q0), vert(1, q0), vert(1, q1), vert(0, q0), vert(1, q1), vert(0, q1);
        }
      }
    }

    for (let i = 0; i < v.length; i += 10) for (let a = 0; a < 3; a++) (this.lo[a] = Math.min(this.lo[a]!, v[i + a]!)), (this.hi[a] = Math.max(this.hi[a]!, v[i + a]!));
    this.mesh = createMesh(gl, [3, 3, 4], new Float32Array(v));
    this.shadow = createProgram(gl, "chaletcasts", `layout(location=0) in vec3 aP; layout(location=2) in vec4 aC; uniform vec3 uCam; ${CAST}
void main(){ gl_Position = aC.a > ${GRAVEL - 0.5} ? vec4(2.) : thrownTo(aP-uCam, .35); }`, "void main(){}");
    this.prog = createProgram(gl, "chalets", `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aC;
uniform vec3 uCam; uniform mat4 uVP;${DEPTH} out vec3 vRel, vN; out vec4 vC;
void main(){ vRel = aP-uCam; vN = aN; vC = aC; float d = length(vRel); gl_Position = logz(uVP*vec4(vRel*(1.-clamp(d*.00002, .0002, .01)),1.)); }`,
      `in vec3 vRel, vN; in vec4 vC; out vec4 o; uniform vec3 uCam; uniform float uTime; uniform sampler2D uDetail, uShade;${ATMOS}${AMBIENT}${HEIGHT}${NOISE}${CLOUDSHADE}${REMEMBERED}
void main(){
  vec3 P = vRel+uCam; float dist = length(vRel); vec3 V = -vRel/dist, N = normalize(vN); if (dot(N,V) < 0.) N = -N;
  vec3 n; float sun, ao; surface(P.xz, n, sun, ao); vec3 alb = vC.rgb; float near = exp(-dist/120.), along = abs(N.x) > .5 ? P.z : P.x;
  int kind = int(vC.a+.5); float shine = 0.;
  float d = texture(uDetail, vec2(along,P.y)/3.).b;
  if (kind == ${BOARDS}) { // weathered planks, each its own shade, with a shadow line and grain
    float row = P.y*4.4; float plank = hash12(vec2(floor(row), floor(along/3.7+hash12(vec2(floor(row),3.))*5.)));
    float grain = texture(uDetail, vec2(along*.09, P.y*1.9)).b;
    alb *= mix(1., (.72+.56*plank)*(.55+.9*grain)*(.45+.55*smoothstep(.0,.13,abs(fract(row)-.5))), near);
    alb = mix(alb, vec3(dot(alb,vec3(.33)))*1.25, smoothstep(.45,.7,d)*.4); // silvered by the weather
  } else if (kind == ${STONE}) {
    vec4 s = texture(uDetail, vec2(along, P.y*1.5)/3.3);
    alb *= mix(1., (.35+.65*smoothstep(.03,.35,s.a))*(.55+.9*d), near);
    alb = mix(alb, vec3(.06,.08,.02), smoothstep(.52,.68,s.b)*.4);
  } else if (kind == ${ROOF}) { // courses of shingles or tiles, moss where it stays damp
    float course = P.y*5.; float tile = hash12(vec2(floor(course), floor(P.z*2.6 + .5*floor(course))));
    alb *= mix(1., (.7+.6*tile)*(.55+.45*smoothstep(.0,.2,abs(fract(course)-.5))), near);
    alb *= .75+.5*texture(uDetail,P.xz/3.9).b;
    alb = mix(alb, vec3(.07,.085,.025), smoothstep(.55,.70,texture(uDetail,P.xz/6.3+.4).b)*.55);
  } else if (kind == ${TRIM}) alb *= .8+.4*d;
  else if (kind == ${GRAVEL} || kind == ${YARD}) {
    bool yard = kind == ${YARD}; float q = abs(vC.r);
    float edge = q + (texture(uDetail,P.xz/3.1).b-.5)*(yard ? 2.2 : 1.5);
    float rut = yard ? smoothstep(.55,.2,q)*.6 : smoothstep(.28,.0,abs(q-.45)), crown = yard ? 0. : smoothstep(.22,.05,q);
    if (edge > (yard ? .62 : .8) || (crown > .5 && texture(uDetail,P.xz/.9).b > .5)) discard;
    vec4 s = texture(uDetail,P.xz/.9), big = texture(uDetail,P.xz/4.7+.2);
    alb = mix(vec3(.105,.088,.058), vec3(.175,.155,.12), rut)*(.55+.9*big.b)*mix(1., .7+.6*s.b, near);
    alb = mix(alb, vec3(.055,.085,.022), smoothstep(.55,.72,texture(uDetail,P.xz/2.1+.6).b)*(yard ? .8 : .35));
    sun *= 1.-.85*texture(uShade, P.xz/SZ+.5).r*remembered(dist);
  } else if (kind == ${GLASS}) {
    vec3 R = reflect(-V, N);
    float F = .05 + .95*pow(1.-max(0.,dot(N,V)),5.);
    vec3 refl = mix(vec3(.04,.055,.04), sky(vec3(R.x, abs(R.y), R.z), P.y), smoothstep(-.1,.3,R.y));
    alb *= .6+.8*hash12(floor(vec2(along, P.y)/1.1));
    shine = F + .12;
    o = vec4(aerial(mix(alb, refl*.7, shine) + SUNLIGHT*sun*.4*pow(max(0.,dot(R,SUN)),200.), uCam.y, -V, dist), 0.); return;
  }
  float lit = max(0.,dot(N,SUN))*sun*cloudShade(P);
  vec3 col = alb/PI*(SUNLIGHT*lit + ambient(P, N, ao));
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(alb/PI*SUNLIGHT*lit, col));
}`);
  }
  cast(set: U, inside: Inside) {
    if (!inside(this.lo, this.hi)) return;
    use(this.gl, this.shadow, set);
    drawMesh(this.gl, this.mesh);
  }
  draw(frame: U, maps: U) {
    const cam = frame.uCam as Vec3;
    const from = (p: Vec3): Vec3 => [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
    if (!frustum(frame.uVP as Float32Array)(from(this.lo), from(this.hi))) return;
    this.gl.disable(this.gl.CULL_FACE);
    use(this.gl, this.prog, frame, maps);
    drawMesh(this.gl, this.mesh);
  }
  /** Inside a house or right against its wall. */
  static blocks = (x: number, z: number) => FARM.some(([a, b, w, d]) => Math.abs(x - a) < w / 2 + 3 && Math.abs(z - b) < d / 2 + 3);
}
