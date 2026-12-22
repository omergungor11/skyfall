import type { GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, texture3D, updateMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT, NOISE } from "../gfx/glsl";
import { SHADOW } from "./land";
import { FLOATS, Jumper } from "./jumper";
import { couloir, EDGE_X, heightAt, normalAt, SIZE } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import type { Flight, Sample } from "../physics/flight";
import { fbm, noise2, rng } from "../math/noise";
import { add, cross, len, mix, norm, scale, smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";

type U = Record<string, UniformValue>;
const COMMON = `uniform vec3 uCam; uniform mat4 uVP; uniform float uTime;`;

// ---------------------------------------------------------------- hero ---
export class HeroMesh {
  readonly body = new Jumper();
  private mesh: Mesh;
  private prog: Program;
  private depth: Program;
  constructor(private gl: GL) {
    this.mesh = createMesh(gl, [3, 3, 3, 1], 90000 * FLOATS);
    this.prog = createProgram(gl, "hero",
      `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aC; layout(location=3) in float aG;
uniform vec3 uHero; ${COMMON}${DEPTH} out vec3 vRel, vN, vC, vL; out float vG;
void main(){ vL=aP; vRel = aP + uHero; vN=aN; vC=aC; vG=aG; gl_Position = logz(uVP*vec4(vRel,1.)); }`,
      `in vec3 vRel, vN, vC, vL; in float vG; out vec4 o; uniform float uSunVis;
${COMMON}${ATMOS}${NOISE}${SHADOW}
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist; vec3 N = normalize(vN); if (dot(N,V) < 0.) N = -N;
  float thin = smoothstep(2.,3.,length(vL)); // canopy cloth glows when backlit
  float sh = mix(heroShadow(vRel + N*.012, .0009), 1., thin*.6)*uSunVis;
  float nl = dot(N,SUN);
  float weave = 1. + .10*(hash12(floor(vL.xy*900.))-.5)*exp(-dist*.5);
  vec3 alb = vC*weave;
  vec3 snow = SUNLIGHT*.13*uSunVis;
  vec3 amb = mix(snow*vec3(.8,.85,1.), SKYLIGHT*1.5, .5+.5*N.y);
  vec3 col = alb/PI*(SUNLIGHT*max(0.,nl)*sh + SUNLIGHT*max(0.,-nl)*(.05+.42*thin)*uSunVis + amb*1.4);
  vec3 H = normalize(SUN+V); float F = .04+.96*pow(1.-max(0.,dot(N,V)),5.);
  float p = mix(14., 900., vG*vG);
  col += SUNLIGHT*sh*step(0.,nl)*pow(max(0.,dot(N,H)),p)*(p+8.)/50.*mix(.03,.09,vG);
  vec3 R = reflect(-V,N);
  vec3 env = mix(vec3(.55,.58,.62)*(.4+uSunVis), sky(normalize(vec3(R.x,abs(R.y),R.z)), uCam.y), smoothstep(-.15,.2,R.y));
  col += env*F*mix(.12, .95, smoothstep(.5,1.,vG));
  o = vec4(aerial(col, uCam.y, -V, dist),1.);
}`);
    this.depth = createProgram(gl, "heroDepth",
      `layout(location=0) in vec3 aP; uniform vec3 uHero; uniform mat4 uShadowM; void main(){ gl_Position = uShadowM*vec4(aP+uHero,1.); }`,
      `void main(){}`);
  }
  update(s: Sample, f: Flight, t: Terrain) {
    this.body.build(s, f, (x, z) => heightAt(t, x, z));
    updateMesh(this.gl, this.mesh, this.body.data, this.body.count * FLOATS);
    this.mesh.count = this.body.count;
  }
  draw(frame: U) {
    this.gl.disable(this.gl.CULL_FACE);
    use(this.gl, this.prog, frame);
    drawMesh(this.gl, this.mesh);
  }
  drawShadow(frame: U) {
    use(this.gl, this.depth, frame);
    drawMesh(this.gl, this.mesh);
  }
}

// --------------------------------------------------------------- trees ---
const CHUNK = 256;
interface Chunk { x: number; z: number; y: number; n: number; near: Mesh; far: Mesh }
const conifer = (tiers: number, seg: number): Float32Array => {
  const v: number[] = [];
  const cone = (y0: number, y1: number, r0: number, droop: number, tint: number) => {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * 6.2832 + y0 * 9;
      const b = ((i + 1) / seg) * 6.2832 + y0 * 9;
      const m = (a + b) / 2;
      const p = (g: number, r: number, y: number, t: number) => v.push(Math.cos(g) * r, y, Math.sin(g) * r, t);
      if (tiers > 1) {
        // jagged skirt: branch tips reach out and hang below the notches
        p(a, r0 * 0.62, y0 + droop, tint * 0.55); p(m, 0, y1, 1); p(m, r0, y0 - droop * 0.6, tint);
        p(m, r0, y0 - droop * 0.6, tint); p(m, 0, y1, 1); p(b, r0 * 0.62, y0 + droop, tint * 0.55);
      } else {
        p(a, r0, y0, tint * 0.6); p(m, 0, y1, 1); p(b, r0, y0, tint * 0.6);
      }
    }
  };
  if (tiers === 1) cone(0.02, 1, 0.17, 0, 0.7);
  else {
    for (let k = 0; k < tiers; k++) {
      const q = k / tiers;
      cone(0.1 + q * 0.8, Math.min(1, 0.1 + q * 0.8 + 0.34), 0.2 * (1 - q * 0.86), 0.035, 0.75 + 0.25 * q);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * 6.2832, b = ((i + 1) / 4) * 6.2832, r = 0.014;
      v.push(Math.cos(a) * r, -0.05, Math.sin(a) * r, -1, 0, 0.5, 0, -1, Math.cos(b) * r, -0.05, Math.sin(b) * r, -1);
    }
  }
  return new Float32Array(v);
};

export class Trees {
  private chunks: Chunk[] = [];
  private prog: Program;
  readonly total: number;
  constructor(private gl: GL, t: Terrain, f: Flight) {
    const near = conifer(8, 9);
    const far = conifer(1, 5);
    const rand = rng(4);
    const land = f.samples.at(-1)!.p;
    const half = SIZE / 2 - 100;
    const cells = new Map<number, number[]>();
    let total = 0;
    const step = 7.5;
    for (let z = -half; z < half; z += step)
      for (let x = -half; x < half; x += step) {
        const px = x + (rand() - 0.5) * step * 1.7;
        const pz = z + (rand() - 0.5) * step * 1.7;
        const keep = rand();
        const size = rand();
        const h = heightAt(t, px, pz);
        if (h > 1420 || h < 70) continue;
        const patch = fbm(px / 420, pz / 420, 4);
        let dens = smoothstep(-0.16, 0.1, patch) * (1 - smoothstep(1080, 1400, h + 160 * noise2(px / 140, pz / 140)));
        if (h < 110) dens *= smoothstep(0.12, 0.3, patch) * 0.6; // meadows keep only copses
        if (keep > dens) continue;
        const n = normalAt(t, px, pz, 5);
        if (n[1] < 0.7) continue;
        const s = px - EDGE_X;
        if (s > 0 && s < 2100 && Math.abs(pz - couloir(s)) < 13) continue;
        if (Math.hypot(px - land[0], pz - land[2]) < 130) continue;
        const key = Math.floor((px + half) / CHUNK) * 100 + Math.floor((pz + half) / CHUNK);
        let c = cells.get(key);
        if (!c) cells.set(key, (c = []));
        c.push(px, h - 0.3, pz, (9 + 15 * size) * mix(1, 0.5, smoothstep(700, 1350, h)), rand(), 0);
        total++;
      }
    this.total = total;
    for (const [key, list] of cells) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW);
      const inst = { buffer, layout: [4, 2] };
      this.chunks.push({
        x: Math.floor(key / 100) * CHUNK - half + CHUNK / 2, z: (key % 100) * CHUNK - half + CHUNK / 2, y: list[1]!,
        n: list.length / 6, near: createMesh(gl, [3, 1], near, undefined, inst), far: createMesh(gl, [3, 1], far, undefined, inst),
      });
    }
    this.prog = createProgram(gl, "trees",
      `layout(location=0) in vec3 aP; layout(location=1) in float aT; layout(location=2) in vec4 iP; layout(location=3) in vec2 iR;
${COMMON}${DEPTH}${HEIGHT} out vec3 vRel, vN, vL; out float vT, vR, vSun, vAo;
void main(){
  vL = aP*iP.w; float a = iR.x*6.28; mat2 r = mat2(cos(a),sin(a),-sin(a),cos(a)); vec3 p = aP; p.xz = r*p.xz*(.8+.5*fract(iR.x*7.));
  vec3 P = iP.xyz + p*iP.w; P.xz += .012*iP.w*p.y*p.y*sin(uTime*1.3+iR.x*30.);
  vRel = P-uCam; vN = normalize(vec3(p.x, .09+.05*p.y, p.z)); vT=aT; vR=iR.x;
  vec3 n; surface(iP.xz, n, vSun, vAo); gl_Position = logz(uVP*vec4(vRel,1.));
}`,
      `in vec3 vRel, vN, vL; in float vT, vR, vSun, vAo; out vec4 o; uniform sampler2D uDetail; ${COMMON}${ATMOS}
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist; vec3 N = normalize(vN);
  float nd = texture(uDetail, vec2(atan(vL.x,vL.z)*.9, vL.y*.16+vR)).b; float cl = exp(-dist/140.);
  if (vT > 0. && nd + vT*.55 < .74*cl) discard;
  vec3 alb = (.55+.9*mix(.5,nd,cl))*mix(vec3(.018,.034,.014), vec3(.05,.066,.022), fract(vR*13.7)); float ao = max(vT,.25);
  if (vT < 0.) { alb = vec3(.06,.04,.028); ao = .5; }
  float nl = max(0., dot(N,SUN)*.7+.3), back = pow(max(0.,dot(-V,SUN)),4.)*.5;
  vec3 col = alb/PI*((SUNLIGHT*(nl+back))*vSun*ao + SKYLIGHT*1.5*ao*vAo*(.6+.4*N.y));
  o = vec4(aerial(col, uCam.y, -V, dist), 1.);
}`);
  }
  draw(frame: U, maps: U, cam: Vec3, fwd: Vec3, zoom: number) {
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    use(gl, this.prog, frame, maps);
    for (const c of this.chunks) {
      const d: Vec3 = [c.x - cam[0], c.y - cam[1], c.z - cam[2]];
      const l = len(d);
      if (l > 420 && d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2] < l * 0.2) continue;
      if (l / zoom > 7000) continue;
      drawMesh(gl, l / zoom < 620 ? c.near : c.far, c.n);
    }
  }
}

// --------------------------------------------------------------- grass ---
const BLADES = 360;
/** Blades live on a world lattice that follows the camera; placed entirely on the GPU. */
export class Grass {
  private mesh: Mesh;
  private prog: Program;
  constructor(private gl: GL) {
    this.mesh = createMesh(gl, [2], new Float32Array([-1, 0, 1, 0, -0.6, 0.55, 1, 0, 0.6, 0.55, -0.6, 0.55, -0.6, 0.55, 0.6, 0.55, 0, 1]));
    this.prog = createProgram(gl, "grass",
      `layout(location=0) in vec2 aP; ${COMMON}${DEPTH}${HEIGHT}${NOISE} uniform sampler2D uDetail; out vec3 vRel, vC, vN; out float vS;
void main(){
  const float S = .135; int n = ${BLADES}; vec2 g = vec2(gl_InstanceID%n, gl_InstanceID/n) - float(n)*.5; vec2 c = floor(uCam.xz/S) + g;
  float a = hash12(c), b = hash12(c+71.3), e = hash12(c+13.9); vec2 w = (c + vec2(a,b)*1.6)*S; float d = distance(w,uCam.xz);
  vec3 nn; float sun, ao; surface(w,nn,sun,ao); float h = heightAt(w,false);
  float patchy = texture(uDetail, w/19.).b; float tall = (.07+.20*e*e+.12*smoothstep(.5,.8,patchy))*smoothstep(${((BLADES * 0.135) / 2).toFixed(1)}, 9., d)*step(68.8,h)*step(h,190.)*smoothstep(.8,.93,nn.y);
  if (tall < .01) { gl_Position = vec4(2.); return; }
  float th = a*6.28; vec2 r = vec2(cos(th),sin(th)); float wid = .007+.0011*d;
  float bend = aP.y*aP.y*tall*(.35+.4*b); vec2 wind = vec2(-.6,.4)*(.3+.3*sin(uTime*2.1+w.x*.6+w.y*.4)+.2*sin(uTime*5.+a*20.));
  vec3 P = vec3(w.x,h-.02,w.y); P.xz += r*aP.x*wid + (vec2(-r.y,r.x)+wind)*bend; P.y += aP.y*tall;
  vRel = P-uCam; vN = normalize(vec3(-r.y,1.3,r.x)); vS = sun;
  vC = mix(vec3(.066,.105,.028), vec3(.17,.165,.06), .5*b+.5*smoothstep(.35,.7,patchy))*(.35+1.0*aP.y);
  if (fract(a*91.) > .994) vC = mix(vC, fract(b*7.)>.5 ? vec3(.7,.6,.08) : vec3(.65,.65,.7), step(.9,aP.y));
  gl_Position = logz(uVP*vec4(vRel,1.));
}`,
      `in vec3 vRel, vC, vN; in float vS; out vec4 o; uniform vec3 uFocus; ${COMMON}${ATMOS}${SHADOW}
void main(){ float d = length(vRel); vec3 V = -vRel/d; float sh = vS*heroShadow(vRel,.002); vec3 N = normalize(vN);
  vec3 c = vC/PI*(SUNLIGHT*sh*(.35+.6*max(0.,dot(N,SUN)) + .7*pow(max(0.,dot(-V,SUN)),3.)) + SKYLIGHT*1.5);
  o = vec4(aerial(c,uCam.y,-V,d),1.); }`);
  }
  draw(frame: U, maps: U, cam: Vec3, above: number) {
    if (above > 14 || cam[1] > 200) return;
    this.gl.disable(this.gl.CULL_FACE);
    use(this.gl, this.prog, frame, maps);
    drawMesh(this.gl, this.mesh, BLADES * BLADES);
  }
}

// --------------------------------------------------------------- smoke ---
const TRAIL = 420;
/** Two camera-facing ribbons laid along the path the ankles took. */
export class Smoke {
  private mesh: Mesh;
  private prog: Program;
  private buf = new Float32Array(TRAIL * 2 * 6 * 8);
  constructor(private gl: GL) {
    this.mesh = createMesh(gl, [3, 4, 1], this.buf.length);
    this.prog = createProgram(gl, "smoke",
      `layout(location=0) in vec3 aP; layout(location=1) in vec4 aU; layout(location=2) in float aA; ${COMMON}${DEPTH}
out vec3 vRel; out vec4 vU; out float vA; void main(){ vRel=aP; vU=aU; vA=aA; gl_Position = logz(uVP*vec4(aP,1.)); }`,
      `in vec3 vRel; in vec4 vU; in float vA; out vec4 o; uniform sampler2D uDetail; uniform float uSunVis;
${COMMON}${ATMOS}
void main(){
  float r = abs(vU.x); float age = vU.z;
  float n = texture(uDetail, vec2(vU.y*.035+vU.w, vU.x*.16+age*.02+vU.w)).b*.6 + texture(uDetail, vec2(vU.y*.011, vU.x*.07-age*.03+vU.w)).b*.4;
  n = mix(n, texture(uDetail, vec2(vU.y*.11, vU.x*.35+age*.05+vU.w)).b, .35);
  float dens = smoothstep(1., .0, r*1.05 + (n-.46)*2.6*min(1.,.3+age*.9));
  float a = dens*vA; if (a < .004) discard;
  float dist = length(vRel); vec3 V = -vRel/dist;
  float hg = .35+1.6*pow(max(0.,dot(-V,SUN)),6.);
  vec3 alb = mix(vec3(.95,.13,.025), vec3(.95,.42,.25), smoothstep(0.,6.,age)*.7);
  vec3 col = alb/PI*(SUNLIGHT*uSunVis*(.55+.45*vU.x*.6+.25*n)*(.6+hg*.6) + SKYLIGHT*1.3);
  a *= smoothstep(1.2, 6., dist);
  o = vec4(aerial(col, uCam.y, -V, dist)*a, a);
}`);
  }
  update(f: Flight, t: number, cam: Vec3) {
    const s0 = f.events.exit + 2.4;
    const s1 = f.events.deploy + 0.4;
    const end = Math.min(t, s1);
    const start = Math.max(s0, t - 14);
    this.mesh.count = 0;
    if (end <= start + 0.05) return;
    const b = this.buf;
    let o = 0;
    const span = end - start;
    for (let k = 0; k < 2; k++) {
      let prev: number[][] | null = null;
      for (let i = 0; i < TRAIL; i++) {
        // finer steps next to the pilot
        const q = 1 - i / (TRAIL - 1);
        const te = end - span * (1 - q) * (1 - q) - (0);
        const s = sampleAt(f, te);
        const age = t - te;
        const qz = quatZ(s);
        const qx = quatX(s);
        const side = (k ? 1 : -1) * (0.27 + 0.1 * Math.min(age, 3));
        const drift = Math.min(age, 14);
        const c: Vec3 = [
          s.p[0] - qz[0] * 0.95 + qx[0] * side - 1.2 * drift + 0.5 * drift * noise2(te * 1.7, 3 + k),
          s.p[1] - qz[1] * 0.95 + qx[1] * side - 0.25 * drift + 0.55 * drift * noise2(te * 1.9, 13 + k),
          s.p[2] - qz[2] * 0.95 + qx[2] * side + 0.6 * drift + 0.5 * drift * noise2(te * 1.5, 23 + k),
        ];
        const rel = sub(c, cam);
        const dir = norm(s.v);
        const wide = norm(cross(dir, norm(rel)));
        const w = 0.07 + 1.25 * Math.pow(age, 0.7);
        const a = smoothstep(s0, s0 + 0.5, te) * (1 - smoothstep(s1 - 0.6, s1, te)) * 0.85 * Math.exp(-age * 0.3) * smoothstep(14, 11, age);
        const arc = te * 60;
        const L = add(rel, scale(wide, -w));
        const R = add(rel, scale(wide, w));
        const cur = [[...L, -1, arc, age, k * 0.37, a], [...R, 1, arc, age, k * 0.37, a]];
        if (prev) for (const v of [prev[0]!, prev[1]!, cur[0]!, prev[1]!, cur[1]!, cur[0]!]) (b.set(v, o), (o += 8));
        prev = cur;
      }
    }
    updateMesh(this.gl, this.mesh, b, o);
    this.mesh.count = o / 8;
  }
  draw(frame: U, maps: U) {
    if (!this.mesh.count) return;
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    use(gl, this.prog, frame, maps);
    drawMesh(gl, this.mesh);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}
const quatZ = (s: Sample): Vec3 => {
  const [x, y, z, w] = s.q;
  return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
};
const quatX = (s: Sample): Vec3 => {
  const [x, y, z, w] = s.q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
};
const sampleAt = (f: Flight, t: number): Sample =>
  f.samples[Math.max(0, Math.min(f.samples.length - 1, Math.round(t * f.hz)))]!;

// -------------------------------------------------------------- flecks ---
/** Ice crystals hanging in the air: the only thing that shows speed high up. */
export class Flecks {
  private mesh: Mesh;
  private prog: Program;
  private n = 1400;
  constructor(private gl: GL) {
    const r = rng(5);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Array.from({ length: this.n * 4 }, () => r())), gl.STATIC_DRAW);
    this.mesh = createMesh(gl, [2], new Float32Array([-1, 0, 1, 0, -1, 1, 1, 0, 1, 1, -1, 1]), undefined, { buffer, layout: [4] });
    this.prog = createProgram(gl, "flecks",
      `layout(location=0) in vec2 aP; layout(location=1) in vec4 iR; ${COMMON}${DEPTH} uniform vec3 uCamVel; uniform vec2 uRes; out float vA; out vec2 vP;
void main(){
  const float B = 36.; vec3 p = mod(iR.xyz*B - uCam + vec3(-1.2,-.7,.6)*uTime, B) - B*.5;
  vec3 q = p + uCamVel*.012; vec4 a = uVP*vec4(p,1.), b = uVP*vec4(q,1.);
  if (a.w < .4 || b.w < .4) { gl_Position = vec4(2.); return; }
  vec2 d = (b.xy/b.w - a.xy/a.w)*uRes; float l = length(d); vec2 t = l > .5 ? d/l : vec2(0,1); vec2 s = vec2(-t.y,t.x);
  float w = max(.7, (.004+.006*iR.w)*uRes.y/a.w); vec4 c = aP.y > .5 ? b : a; c.xy += (s*aP.x*w + t*(aP.y*2.-1.)*w)/uRes*c.w;
  vP = aP; vA = smoothstep(18.,6.,a.w)*smoothstep(.5,2.5,a.w)*(.25+.75*iR.w)*min(1., 5./max(1.,l)+.12); gl_Position = logz(c);
}`,
      `in float vA; in vec2 vP; out vec4 o; uniform float uSunVis, uFleck; void main(){ float a = vA*(1.-vP.x*vP.x)*uFleck; o = vec4(vec3(1.2,1.15,1.05)*(.3+uSunVis)*a, a*.6); }`);
  }
  draw(frame: U) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    use(gl, this.prog, frame);
    drawMesh(gl, this.mesh, this.n);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}

// -------------------------------------------------------------- clouds ---
/** Tileable volume: r = billowy (inverted Worley) fbm, g = fine erosion. */
export const cloudVolume = (gl: GL): Tex => {
  const n = 64;
  const r = rng(21);
  const layer = (cells: number) => {
    const p = Array.from({ length: cells ** 3 * 3 }, () => r());
    const out = new Float32Array(n ** 3);
    const w = (v: number) => ((v % cells) + cells) % cells;
    for (let z = 0, k = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++, k++) {
          const u = [(x / n) * cells, (y / n) * cells, (z / n) * cells];
          const c = u.map(Math.floor);
          let m = 9;
          for (let a = -1; a <= 1; a++)
            for (let b = -1; b <= 1; b++)
              for (let e = -1; e <= 1; e++) {
                const i = ((w(c[2]! + a) * cells + w(c[1]! + b)) * cells + w(c[0]! + e)) * 3;
                const dx = c[0]! + e + p[i]! - u[0]!;
                const dy = c[1]! + b + p[i + 1]! - u[1]!;
                const dz = c[2]! + a + p[i + 2]! - u[2]!;
                m = Math.min(m, dx * dx + dy * dy + dz * dz);
              }
          out[k] = 1 - Math.min(1, Math.sqrt(m));
        }
    return out;
  };
  const [a, b, c] = [layer(4), layer(8), layer(16)];
  const d = new Uint8Array(n ** 3 * 2);
  for (let i = 0; i < n ** 3; i++) {
    d[i * 2] = 255 * Math.min(1, a![i]! * 0.62 + b![i]! * 0.27 + c![i]! * 0.13);
    d[i * 2 + 1] = 255 * Math.min(1, b![i]! * 0.45 + c![i]! * 0.55);
  }
  return texture3D(gl, n, d);
};
