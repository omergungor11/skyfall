import type { GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import {
  bind, createMesh, createProgram, createTarget, drawMesh, fullscreen, FULLSCREEN, hdr, texture2D, use,
} from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT, NOISE } from "../gfx/glsl";
import { FAR_N, FAR_SIZE, SIZE, WATER_Y } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { rng } from "../math/noise";
import type { Vec3 } from "../math/vec";
import type { Frustum } from "../gfx/gl";

const GRID = 128;
const LEVELS = 10;
const PATCH = 16;

/** Tileable detail noise: rg = gradient, b = fbm, a = cellular cracks. */
const detailTexture = (gl: GL): Tex => {
  const n = 512;
  const rand = rng(9);
  const f = new Float32Array(n * n);
  for (let o = 0, per = 6, amp = 1; o < 6; o++, per *= 2, amp *= 0.55) {
    const g = Array.from({ length: per * per }, () => rand() * 2 - 1);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = (x / n) * per;
        const v = (y / n) * per;
        const i = u | 0;
        const j = v | 0;
        let a = u - i;
        let b = v - j;
        a = a * a * (3 - 2 * a);
        b = b * b * (3 - 2 * b);
        const G = (p: number, q: number) => g[(q % per) * per + (p % per)]!;
        f[y * n + x]! +=
          amp * ((G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b);
      }
  }
  const cells = 14;
  const px = Array.from({ length: cells * cells * 2 }, () => rand());
  const out = new Uint8Array(n * n * 4);
  const c8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = y * n + x;
      const gx = f[y * n + ((x + 1) % n)]! - f[y * n + ((x + n - 1) % n)]!;
      const gy = f[((y + 1) % n) * n + x]! - f[((y + n - 1) % n) * n + x]!;
      const u = (x / n) * cells;
      const v = (y / n) * cells;
      let d1 = 9;
      let d2 = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const ci = Math.floor(u) + i;
          const cj = Math.floor(v) + j;
          const q = (((cj + cells) % cells) * cells + ((ci + cells) % cells)) * 2;
          const d = Math.hypot(ci + px[q]! - u, cj + px[q + 1]! - v);
          if (d < d1) (d2 = d1), (d1 = d);
          else if (d < d2) d2 = d;
        }
      out[k * 4] = c8(127.5 + gx * 700);
      out[k * 4 + 1] = c8(127.5 + gy * 700);
      out[k * 4 + 2] = c8(127.5 + f[k]! * 95);
      out[k * 4 + 3] = c8(Math.min(1, (d2 - d1) * 1.8) * 255);
    }
  return texture2D(gl, n, n, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, wrap: gl.REPEAT, mips: true }, out);
};

/** Fractured rock, tileable, drawn once on the GPU: rg = slope, b = height, a = cracks. */
const rockTexture = (gl: GL): Tex => {
  const n = 1024;
  const H = `float h1(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 h2(vec2 p){ return vec2(h1(p), h1(p+57.3)); }
float vn(vec2 p, float per){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h1(mod(i,per)),h1(mod(i+vec2(1,0),per)),f.x), mix(h1(mod(i+vec2(0,1),per)),h1(mod(i+vec2(1,1),per)),f.x), f.y); }
// broken blocks: every cell is a plane with its own tilt
vec2 blocks(vec2 p, vec2 per){ vec2 i = floor(p), f = p-i; float d1 = 9., d2 = 9.; vec2 c = vec2(0.), o = vec2(0.);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g = vec2(x,y), q = mod(i+g,per); vec2 r = g + h2(q+per.x*3.1) - f; float d = dot(r,r); if (d < d1) { d2 = d1; d1 = d; c = q; o = r; } else d2 = min(d2,d); }
  vec2 t = h2(c+9.7+per.y)-.5; return vec2(h1(c+per.x*1.7)*.6 + .2 - dot(t,o)*1.1, sqrt(d2)-sqrt(d1)); }
vec2 rock(vec2 uv){
  vec2 w = vec2(vn(uv*8.,8.), vn(uv*8.+31.,8.))*.11 + vec2(vn(uv*32.,32.), vn(uv*32.+7.,32.))*.010; vec2 u = uv + w;
  vec2 a = blocks(u*vec2(5,8),vec2(5,8)), b = blocks(u*vec2(13,19)+.3,vec2(13,19)), c = blocks(u*vec2(37,47)+.7,vec2(37,47));
  float f = vn(uv*64.,64.)*.5 + vn(uv*128.,128.)*.3 + vn(uv*256.,256.)*.2;
  float h = a.x*.50 + b.x*.27 + c.x*.12 + f*.11 - .025*smoothstep(.06,.0,a.y) - .03*smoothstep(.10,0.,b.y);
  return vec2(h, min(.6+.4*smoothstep(0.,.05,a.y), .5+.5*smoothstep(0.,.12,b.y))); }`;
  const p = createProgram(gl, "rock", FULLSCREEN, `in vec2 uv; out vec4 o; ${H}
void main(){ const float e = 1./${n}.; vec2 c = rock(uv); float x = rock(uv+vec2(e,0)).x-rock(uv-vec2(e,0)).x, y = rock(uv+vec2(0,e)).x-rock(uv-vec2(0,e)).x;
  o = vec4(clamp(vec2(x,y)*3.5+.5,0.,1.), clamp(c.x,0.,1.), c.y); }`);
  const t = createTarget(gl, n, n, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, wrap: gl.REPEAT, mips: true });
  gl.disable(gl.DEPTH_TEST);
  bind(gl, t);
  use(gl, p);
  fullscreen(gl);
  gl.bindTexture(gl.TEXTURE_2D, t.color!.tex);
  gl.generateMipmap(gl.TEXTURE_2D);
  return t.color!;
};

export class Land {
  readonly maps: Record<string, UniformValue>;
  private terrain: Program;
  private water: Program;
  private grid: Mesh;
  private quad: Mesh;

  constructor(private gl: GL, t: Terrain) {
    const r32 = { internal: gl.R32F, format: gl.RED, type: gl.FLOAT, filter: gl.NEAREST };
    const uH = texture2D(gl, t.n, t.n, r32, t.h);
    const uFar = texture2D(gl, FAR_N, FAR_N, r32, t.far);
    const uDetail = detailTexture(gl);
    const bake = this.bake(uH, uFar, t.n);
    this.maps = { uH, uFar, uBake: bake[0]!, uFarBake: bake[1]!, uDetail, uRock: rockTexture(gl), uSunH: this.sunHeight(uH, uFar) };

    const v: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= GRID; j++) for (let i = 0; i <= GRID; i++) v.push(i - GRID / 2, j - GRID / 2);
    for (let q = 0; q < GRID / PATCH; q++)
      for (let p = 0; p < GRID / PATCH; p++)
        for (let j = q * PATCH; j < (q + 1) * PATCH; j++)
          for (let i = p * PATCH; i < (p + 1) * PATCH; i++) {
            const a = j * (GRID + 1) + i;
            const b = a + GRID + 1;
            if ((i + j) & 1) idx.push(a, b, a + 1, a + 1, b, b + 1);
            else idx.push(a, b, b + 1, a, b + 1, a + 1);
          }
    this.grid = createMesh(gl, [2], new Float32Array(v), new Uint32Array(idx));
    this.quad = createMesh(gl, [2], new Float32Array(v.map((x) => x / GRID)), new Uint32Array(idx));
    this.terrain = createProgram(gl, "terrain", TERRAIN_VS, TERRAIN_FS);
    this.water = createProgram(gl, "water", WATER_VS, WATER_FS);
  }

  /** Normals, sun shadow and sky visibility, marched once over the heightfield. */
  private bake(uH: Tex, uFar: Tex, n: number): Tex[] {
    const gl = this.gl;
    const dummy = texture2D(gl, 1, 1, hdr(gl));
    const p = createProgram(gl, "bake", FULLSCREEN, `in vec2 uv; out vec4 o; uniform float uSize, uMode;
${ATMOS}${HEIGHT}
void main(){
  vec2 p = (uv-.5)*uSize; bool inner = uMode < .5;
  float e = inner ? ${(SIZE / 2048).toFixed(2)} : 64.;
  float h = heightAt(p,false);
  float dx = heightAt(p+vec2(e,0),false)-heightAt(p-vec2(e,0),false), dz = heightAt(p+vec2(0,e),false)-heightAt(p-vec2(0,e),false);
  vec3 N = normalize(vec3(-dx, 2.*e, -dz));
  float sh = 1., t = e*1.5; vec2 sd = normalize(SUN.xz); float tn = SUN.y/length(SUN.xz);
  for(int i=0;i<110;i++){
    float d = h + 1. + t*tn - heightAt(p+sd*t,false);
    sh = min(sh, .5 + d/(t*.022+1.5));
    if (sh <= 0. || h + t*tn > 4400.) break;
    t += max(e*.8, t*.045);
  }
  sh = clamp(sh,0.,1.); sh = sh*sh*(3.-2.*sh);
  float ao = 0.;
  for(int a=0;a<12;a++){
    float th = (float(a)+.5)*PI/6.; vec2 d = vec2(cos(th), sin(th)); float m = 0.;
    for(int s=1;s<=9;s++){ float r = e*pow(1.75,float(s))*.8; m = max(m, (heightAt(p+d*r,false)-h)/r); }
    ao += 1. - m/sqrt(1.+m*m);
  }
  o = vec4(N.x, N.z, sh, ao/12.);
}`);
    gl.disable(gl.DEPTH_TEST);
    const out = [[n, SIZE], [FAR_N, FAR_SIZE]].map(([res, size], i) => {
      const t = createTarget(gl, res!, res!, hdr(gl));
      bind(gl, t);
      use(gl, p, { uH, uFar, uBake: dummy, uFarBake: dummy, uSize: size!, uMode: i });
      fullscreen(gl);
      return t.color!;
    });
    return out;
  }

  /** Lowest sunlit altitude above every point: what light shafts are marched against. */
  private sunHeight(uH: Tex, uFar: Tex): Tex {
    const gl = this.gl;
    const dummy = texture2D(gl, 1, 1, hdr(gl));
    const p = createProgram(gl, "sunHeight", FULLSCREEN, `in vec2 uv; out vec4 o; ${ATMOS}${HEIGHT}
void main(){ vec2 p = (uv-.5)*SZ; vec2 sd = normalize(SUN.xz); float tn = SUN.y/length(SUN.xz), m = heightAt(p,false), t = 12.;
  for(int i=0;i<90;i++){ m = max(m, heightAt(p+sd*t,false)-t*tn); t += max(12., t*.045); } o = vec4(m,0.,0.,1.); }`);
    const t = createTarget(gl, 1024, 1024, hdr(gl));
    bind(gl, t);
    use(gl, p, { uH, uFar, uBake: dummy, uFarBake: dummy });
    fullscreen(gl);
    return t.color!;
  }

  draw(frame: Record<string, UniformValue>, cam: Vec3, see: Frustum) {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    use(gl, this.terrain, frame, this.maps);
    const u = this.terrain.uniforms;
    for (let l = 0; l < LEVELS; l++) {
      const c = 0.75 * 2 ** l;
      const s = c * 2;
      gl.uniform4f(u.get("uLevel")!.loc, c, Math.floor(cam[0]! / s) * s, Math.floor(cam[2]! / s) * s, l === 0 ? 0 : 1);
      gl.bindVertexArray(this.grid.vao);
      const n = GRID / PATCH;
      const ox = Math.floor(cam[0]! / s) * s - cam[0];
      const oz = Math.floor(cam[2]! / s) * s - cam[2];
      for (let q = 0; q < n; q++)
        for (let p = 0; p < n; p++) {
          const x = (p - n / 2) * PATCH;
          const z = (q - n / 2) * PATCH;
          if (l > 0 && x >= -PATCH && x < PATCH && z >= -PATCH && z < PATCH) continue; // finer ring covers it
          const pad = c * 3;
          if (!see([ox + x * c - pad, -cam[1], oz + z * c - pad], [ox + (x + PATCH) * c + pad, 4300 - cam[1], oz + (z + PATCH) * c + pad])) continue;
          gl.drawElements(gl.TRIANGLES, PATCH * PATCH * 6, gl.UNSIGNED_INT, (q * n + p) * PATCH * PATCH * 24);
        }
    }
    gl.disable(gl.CULL_FACE);
    use(gl, this.water, frame, this.maps);
    drawMesh(gl, this.quad);
  }
}

const COMMON = `uniform vec3 uCam; uniform mat4 uVP; uniform float uTime;`;
export const SHADOW = `
uniform highp sampler2DShadow uShadow; uniform mat4 uShadowM;
float heroShadow(vec3 rel, float bias){
  vec4 s = uShadowM*vec4(rel,1.); vec3 q = s.xyz*.5+.5;
  if (any(lessThan(q, vec3(0.))) || any(greaterThan(q, vec3(1.)))) return 1.;
  float r = 0.; vec2 e = 1.3/vec2(textureSize(uShadow,0));
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) r += texture(uShadow, vec3(q.xy+vec2(x,y)*e, q.z-bias));
  return r/9.;
}`;

/** Soft patches of shadow under the cloud deck, from the same coverage the clouds use. */
export const CLOUDSHADE = `
float cloudShade(vec3 P){
  if (P.y > 1700.) return 1.; vec3 q = P + SUN*((1950.-P.y)/SUN.y); float lane = smoothstep(700.,1900., abs(q.z-40.) + max(0.,q.x-600.)*.55); q += vec3(-6.,0.,3.)*uTime;
  float cov = texture(uDetail, q.xz/11000.+.13).b*.75 + texture(uDetail, q.xz/3700.).b*.25;
  return 1.-.80*smoothstep(.50,.66,cov)*lane; }`;

const TERRAIN_VS = `layout(location=0) in vec2 aG; uniform vec4 uLevel; uniform vec3 uExit;
${COMMON}${DEPTH}${HEIGHT}uniform sampler2D uRock;
out vec3 vRel, vFace; out float vHole;
void main(){
  float c = uLevel.x; vec2 g = aG;
  vec2 w = uLevel.yz + g*c;
  vec2 off = abs(w - uCam.xz)/c; float m = max(off.x, off.y);
  // slide odd vertices onto the coarser lattice towards the ring's rim
  float k = clamp((m - ${(GRID / 2) * 0.68})/${(GRID / 2) * 0.24}, 0., 1.);
  w -= fract(g*.5)*2.*c*k;
  // everything below depends on position only, so neighbouring rings agree and no cracks open
  float far = max(abs(w.x-uCam.x), abs(w.y-uCam.z));
  float h = heightAt(w, far < 170.); vec3 P = vec3(w.x, h, w.y);
  // close up the baked normal is too soft at a cliff's lip, and a per-triangle one combs the rock into strips
  vFace = far < 165. ? normalize(vec3(h-heightAt(w+vec2(1.5,0.),true), 1.5, h-heightAt(w+vec2(0.,1.5),true))) : vec3(0.);
  if (far < 420.) {
    // broken relief pushed in along the normal; only ever inwards, so cameras stay out of the rock
    vec3 n; float s, a; surface(w, n, s, a);
    float rock = smoothstep(.86,.62,n.y), lod = log2(max(.75, far/60.)*27.);
    vec3 b = pow(abs(n), vec3(5.)); b /= b.x+b.y+b.z;
    float d = textureLod(uRock,P.zy/41.,lod).b*b.x + textureLod(uRock,P.xz/41.,lod).b*b.y + textureLod(uRock,P.xy/41.,lod).b*b.z;
    float e = textureLod(uRock,P.zy/11.,lod+1.9).b*b.x + textureLod(uRock,P.xz/11.,lod+1.9).b*b.y + textureLod(uRock,P.xy/11.,lod+1.9).b*b.z;
    float amp = smoothstep(420.,150.,far)*smoothstep(5.,22.,distance(w,uExit.xz))*step(WATER+4.,h);
    P -= n*amp*(rock*(max(0.,.80-d)*4.2 + max(0.,.75-e)*1.1) + (1.-rock)*max(0.,.7-d)*.28);
  }
  vRel = P - uCam;
  vHole = uLevel.w > .5 ? max(off.x,off.y) : 1e3;
  gl_Position = logz(uVP*vec4(vRel,1.));
}`;

const TERRAIN_FS = `in vec3 vRel, vFace; in float vHole; out vec4 o; uniform vec4 uLevel; uniform sampler2D uDetail, uRock, uShade; uniform vec3 uFocus;
uniform vec3 uExit; ${COMMON}${ATMOS}${HEIGHT}${NOISE}${SHADOW}${CLOUDSHADE}
// triplanar, but only along the axes that matter here
vec3 gX, gY; // screen derivatives of position, taken once
vec4 tri(vec3 p, vec3 w, float k){
  vec3 dx = gX*k, dy = gY*k; vec4 s = vec4(0.);
  if (w.x > .02) s += textureGrad(uDetail,p.zy,dx.zy,dy.zy)*w.x;
  if (w.y > .02) s += textureGrad(uDetail,p.xz,dx.xz,dy.xz)*w.y;
  if (w.z > .02) s += textureGrad(uDetail,p.xy,dx.xy,dy.xy)*w.z;
  return s;
}
// rock: xyz = world-space slope, w = height; cr = cracks
vec4 triRock(vec3 p, vec3 w, float k, out float cr){
  vec3 dx = gX*k, dy = gY*k; vec4 s = vec4(0.); cr = 0.; vec4 t;
  if (w.x > .02) { t = textureGrad(uRock,p.zy,dx.zy,dy.zy); s += vec4(0.,t.y-.5,t.x-.5,t.z)*w.x; cr += t.w*w.x; }
  if (w.y > .02) { t = textureGrad(uRock,p.xz,dx.xz,dy.xz); s += vec4(t.x-.5,0.,t.y-.5,t.z)*w.y; cr += t.w*w.y; }
  if (w.z > .02) { t = textureGrad(uRock,p.xy,dx.xy,dy.xy); s += vec4(t.x-.5,t.y-.5,0.,t.z)*w.z; cr += t.w*w.z; }
  return s;
}
void main(){
  gX = dFdx(vRel); gY = dFdy(vRel);
  if (vHole < ${(GRID / 4 - 2).toFixed(1)}) discard;
  vec3 P = vRel + uCam; float dist = length(vRel); vec3 V = -vRel/dist;
  vec3 N; float sun, ao; surface(P.xz, N, sun, ao);
  // project by the drawn facet: baked normals are too soft right at a cliff's lip
  vec3 gN = normalize(cross(gX, gY)); gN *= sign(gN.y+1e-6); if (dot(vFace,vFace) > .5) gN = normalize(vFace);
  vec3 w = pow(abs(normalize(mix(N, gN, .85*exp(-dist/600.)*smoothstep(.8,.45,gN.y)))), vec3(7.)); w /= w.x+w.y+w.z; w = max(w-.02,0.); w /= w.x+w.y+w.z;
  float near = exp(-dist/90.), mid = exp(-dist/900.);
  vec4 d0 = tri(P/310., w, 1./310.), d1 = tri(P/47., w, 1./47.), d2 = tri(P/7.3, w, 1./7.3), d3 = near > .02 ? tri(P/1.1, w, 1./1.1) : vec4(.5);
  // second, rotated reading at an odd scale hides the tile
  vec3 Q = vec3(P.x*.79-P.z*.61, P.y+P.x*.13, P.x*.61+P.z*.79);
  vec4 e0 = tri(Q/1130., w, 1./1130.), e1 = tri(Q/137., w, 1./137.); d0 = mix(d0, e0, .55); d1 = mix(d1, e1, .5);
  float steep = 1.-N.y;
  // rock: bedding planes bent by large noise, cracked at two scales
  float c0, c1 = 1., c2 = 1., c3; vec4 r3 = triRock(Q/390., w, 1./390., c3), r0 = triRock(P/41., w, 1./41., c0), r1 = vec4(0,0,0,.5), r2 = r1;
  if (mid > .05) r1 = triRock(P/11., w, 1./11., c1);
  if (near > .02) r2 = triRock(Q/2.3, w, 1./2.3, c2);
  float bed = P.y + 150.*(e0.b-.5) + 60.*(d0.b-.5) + .22*P.x - .12*P.z;
  float strata = texture(uDetail, vec2(bed/210., .37)).b*.6 + texture(uDetail, vec2(bed/31., e0.b*.6)).b*.4;
  strata = mix(.5, strata, smoothstep(.42,.62,e1.b));
  vec3 rock = mix(vec3(.040,.043,.050), vec3(.150,.150,.152), smoothstep(.22,.80,strata*.30 + d1.b*.25 + r0.w*.45));
  rock = mix(rock, vec3(.17,.130,.095), .38*smoothstep(.55,.8,d0.b));
  rock *= mix(1., .55+.9*r1.w, .85*mid) * mix(1., .55+.9*r2.w, near) * mix(.82,1.03,c0) * mix(1.,mix(.72,1.04,c1),mid) * mix(1.,mix(.72,1.04,c2),near) * (.8+.4*r3.w);
  float seep = texture(uDetail, vec2((P.x+P.z)/23., P.y/260.)).b; rock *= 1.-.42*smoothstep(.56,.72,seep)*smoothstep(.35,.6,steep);
  rock = mix(rock, vec3(.13,.135,.085), .5*near*smoothstep(.60,.75,d2.b)*smoothstep(1900.,1200.,P.y)); // lichen
  vec3 scree = mix(vec3(.095,.098,.105), vec3(.17,.175,.185), d2.b)*mix(1.,.7+.5*d3.a,near);
  float alt = P.y + 240.*(d0.b-.5) + 60.*(d1.b-.5);
  float green = smoothstep(1620.,1180.,alt);
  vec3 grass = mix(vec3(.050,.076,.024), vec3(.12,.13,.048), d1.b);
  grass = mix(grass, vec3(.17,.15,.07), smoothstep(700.,1500.,alt)*.8);
  grass *= .7+.6*d2.b; grass *= mix(1.,.55+.9*d3.b,near);
  vec3 floorC = mix(vec3(.066,.105,.028), vec3(.135,.150,.052), smoothstep(.35,.7,d0.b));
  floorC *= (.75+.5*d2.b)*mix(1.,.5+d3.b,near)*(.8+.4*e1.b);
  vec3 alb = mix(scree, grass, green*smoothstep(.34,.2,steep+.12*(d2.b-.5)));
  alb = mix(alb, rock, smoothstep(.2,.36, steep + .16*(d1.b-.5)));
  alb = mix(alb, floorC, smoothstep(135.,85.,P.y)*smoothstep(.1,.04,steep));
  float forest = green*smoothstep(1350.,1150.,alt)*smoothstep(80.,120.,P.y)*smoothstep(.42,.3,steep)*smoothstep(.40,.55,texture(uDetail,P.xz/1400.+.3).b);
  alb = mix(alb, vec3(.028,.047,.018)*(.6+.8*d2.b), forest*mix(.55,1.,smoothstep(1200.,3000.,dist)));
  float shore = smoothstep(WATER+2.6, WATER+.6, P.y); alb = mix(alb, vec3(.2,.185,.16)*(.6+.7*d3.b), shore);
  // snow settles on ledges and thins out with altitude
  float line = smoothstep(780., 1400., alt);
  float hold = N.y + .3*(d1.b-.5) + .22*(d2.b-.5)*mid + (.52-r0.w)*.42 + (.5-r1.w)*.28*mid + (.5-r3.w)*.25;
  hold += .5*smoothstep(3.6,.6,uExit.y-P.y+4.*(r0.w-.5)+3.*(d2.b-.5))*smoothstep(70.,20.,distance(P,uExit)); // rime over the lip
  float snow = line*smoothstep(.70-.16*line, .80-.14*line, hold);
  snow = max(snow, smoothstep(1250.,1700.,alt)*smoothstep(.50,.62,hold)*.9);
  vec3 g = (d1.rgb*2.-1.)*.5 + (d2.rgb*2.-1.)*.75*mix(.35,1.,mid) + (d3.rgb*2.-1.)*.7*near + (d0.rgb*2.-1.)*.45;
  vec3 T = normalize(cross(N, vec3(0,.02,1))), B = cross(T,N);
  float bare = smoothstep(.15,.4,steep)*(1.-snow);
  float rough = mix(.35, .62, snow)*(1.-.6*bare);
  vec3 G = r3.xyz*1.6 + r0.xyz*2.6 + r1.xyz*2.0*mid + r2.xyz*1.5*near; G -= N*dot(G,N);
  vec3 n = normalize(N - (T*g.x + B*g.y)*rough - G*mix(.12, 1., bare));
  float rip = texture(uDetail, vec2(P.x*.9+P.z*.42+P.y*.7, P.z*.9-P.x*.42+P.y*.5)*vec2(.035,.16) + d2.b*.12).b; // wind crust
  n = normalize(n + snow*mid*(texture(uDetail, vec2(P.x*.9+P.z*.42+P.y*.7, P.z*.9-P.x*.42+P.y*.5)*vec2(.035,.16)).rgr-.5)*vec3(.8,0.,1.4));
  vec3 sn = mix(vec3(.30,.37,.47), vec3(.50,.54,.59), clamp(d1.b*.5+rip*.35+d2.b*.3,0.,1.));
  alb = mix(alb, sn, snow);
  float hs = distance(P, uFocus) < 40. ? heroShadow(vRel, .0012) : 1.;
  float shade = texture(uShade, P.xz/SZ+.5).r*step(max(abs(P.x),abs(P.z)),SZ*.5);
  sun *= 1.-.88*shade*smoothstep(.45,.7,n.y); ao *= 1.-.35*shade;
  sun *= cloudShade(P);
  ao *= mix(1., mix(.8,1.,c0)*mix(1.,.75+.25*c1,mid)*(.7+.45*r0.w), bare);
  float cs = sun*hs;
  float nl = max(0., dot(n,SUN)); nl = mix(nl, nl*.75+.25*max(0.,dot(N,SUN)), snow);
  vec3 L = SUNLIGHT*nl*cs;
  float up = .5+.5*n.y;
  vec3 amb = SKYLIGHT*ao*mix(.35,1.,up) + SUNLIGHT*.05*ao*(1.-up*.6)*mix(vec3(.5,.45,.4), vec3(1.), line);
  vec3 col = alb/PI*(L + amb*PI*.45);
  vec3 H = normalize(SUN+V);
  col += snow*cs*SUNLIGHT*.05*pow(max(0.,dot(n,H)),24.);
  float glint = step(.9965, hash12(floor(P.xz*38.)))*snow*smoothstep(.7,.85,N.y)*near*pow(max(0.,dot(normalize(n+.35*(d3.rgb-.5)),H)),60.);
  col += glint*SUNLIGHT*3.*cs;
  o = vec4(aerial(col, uCam.y, -V, dist), 1.);
}`;

const WATER_VS = `layout(location=0) in vec2 aG; ${COMMON}${DEPTH} out vec3 vRel;
void main(){ vec3 P = vec3(620.+aG.x*2200., ${WATER_Y.toFixed(1)}, aG.y*7700.); vRel = P-uCam; gl_Position = logz(uVP*vec4(vRel,1.)); }`;
const WATER_FS = `in vec3 vRel; out vec4 o; uniform sampler2D uDetail;
${COMMON}${ATMOS}${HEIGHT}
void main(){
  vec3 P = vRel+uCam; float dist = length(vRel); vec3 V = -vRel/dist;
  float depth = WATER - heightAt(P.xz,false); if (depth < 0.) discard;
  float f = exp(-dist/500.);
  vec2 a = texture(uDetail, P.xz/23.+vec2(.011,.03)*uTime).rg-.5, b = texture(uDetail, P.xz/9.-vec2(.02,-.05)*uTime).rg-.5;
  vec3 n = normalize(vec3((a+b*.6).x*.22*mix(.35,1.,f), 1., (a+b*.6).y*.22*mix(.35,1.,f)));
  vec3 bn; float sun, ao; surface(P.xz, bn, sun, ao);
  vec3 R = reflect(-V,n); R.y = abs(R.y)+.02;
  float F = .02+.98*pow(1.-max(0.,dot(n,V)),5.);
  // mountains fill the low part of the reflection
  vec3 refl = mix(vec3(.10,.13,.13)*1.6, sky(normalize(R), 100.), smoothstep(.12,.34,R.y));
  vec3 body = mix(vec3(.10,.21,.19), vec3(.012,.060,.068), 1.-exp(-depth*.28))*(1.2+1.6*sun);
  vec3 col = mix(body, refl, F) + SUNLIGHT*sun*pow(max(0.,dot(normalize(SUN+V),n)),500.)*2.;
  col = mix(vec3(.6), col, smoothstep(0.,.35,depth+.3*(a.x+b.x)));
  o = vec4(aerial(col, uCam.y, -V, dist), 1.);
}`;
