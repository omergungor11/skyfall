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
    this.maps = { uH, uFar, uBake: bake[0]!, uFarBake: bake[1]!, uDetail };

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

const TERRAIN_VS = `layout(location=0) in vec2 aG; uniform vec4 uLevel; uniform vec3 uExit;
${COMMON}${DEPTH}${HEIGHT}uniform sampler2D uDetail;
out vec3 vRel; out float vHole;
void main(){
  float c = uLevel.x; vec2 g = aG;
  vec2 w = uLevel.yz + g*c;
  vec2 off = abs(w - uCam.xz)/c; float m = max(off.x, off.y);
  // slide odd vertices onto the coarser lattice towards the ring's rim
  float k = clamp((m - ${(GRID / 2) * 0.68})/${(GRID / 2) * 0.24}, 0., 1.);
  w -= fract(g*.5)*2.*c*k;
  float h = heightAt(w, c < 3.);
  if (c < 7.) {
    vec3 n; float s, a; surface(w, n, s, a);
    float rock = smoothstep(.82,.6,n.y)*smoothstep(8.,26.,distance(w,uExit.xz));
    float d = textureLod(uDetail, w/61., 0.).b*2.-1. + .5*(textureLod(uDetail, (w+h*.7)/17., 0.).a*2.-1.);
    h += rock*d*1.5*(1.-smoothstep(2.5,6.5,c));
  }
  vRel = vec3(w.x, h, w.y) - uCam;
  vHole = uLevel.w > .5 ? max(off.x,off.y) : 1e3;
  gl_Position = logz(uVP*vec4(vRel,1.));
}`;

const TERRAIN_FS = `in vec3 vRel; in float vHole; out vec4 o; uniform vec4 uLevel; uniform sampler2D uDetail; uniform vec3 uFocus;
${COMMON}${ATMOS}${HEIGHT}${NOISE}${SHADOW}
// triplanar, but only along the axes that matter here
vec4 tri(vec3 p, vec3 w){
  vec3 dx = dFdx(p), dy = dFdy(p); vec4 s = vec4(0.);
  if (w.x > .02) s += textureGrad(uDetail,p.zy,dx.zy,dy.zy)*w.x;
  if (w.y > .02) s += textureGrad(uDetail,p.xz,dx.xz,dy.xz)*w.y;
  if (w.z > .02) s += textureGrad(uDetail,p.xy,dx.xy,dy.xy)*w.z;
  return s;
}
void main(){
  if (vHole < ${(GRID / 4 - 2).toFixed(1)}) discard;
  vec3 P = vRel + uCam; float dist = length(vRel); vec3 V = -vRel/dist;
  vec3 N; float sun, ao; surface(P.xz, N, sun, ao);
  // project by the drawn facet: baked normals are too soft right at a cliff's lip
  vec3 gN = normalize(cross(dFdx(vRel), dFdy(vRel))); gN *= sign(gN.y+1e-6);
  vec3 w = pow(abs(normalize(mix(N, gN, .85*exp(-dist/600.)*smoothstep(.8,.45,gN.y)))), vec3(7.)); w /= w.x+w.y+w.z; w = max(w-.02,0.); w /= w.x+w.y+w.z;
  float near = exp(-dist/90.), mid = exp(-dist/900.);
  vec4 d0 = tri(P/310., w), d1 = tri(P/47., w), d2 = tri(P/7.3, w), d3 = tri(P/1.1, w);
  // second, rotated reading at an odd scale hides the tile
  vec3 Q = vec3(P.x*.79-P.z*.61, P.y+P.x*.13, P.x*.61+P.z*.79);
  vec4 e0 = tri(Q/1130., w), e1 = tri(Q/137., w); d0 = mix(d0, e0, .55); d1 = mix(d1, e1, .5);
  float steep = 1.-N.y;
  // rock: bedding planes bent by large noise, cracked at two scales
  float bed = P.y + 26.*(d0.b-.5) + .22*P.x - .12*P.z;
  float strata = texture(uDetail, vec2(bed/95., .37)).b*.6 + texture(uDetail, vec2(bed/17., .71)).b*.4;
  vec3 rock = mix(vec3(.105,.098,.095), vec3(.29,.265,.24), smoothstep(.25,.78,strata*.38 + d1.b*.62));
  rock = mix(rock, vec3(.33,.25,.18), .45*smoothstep(.55,.8,d0.b));
  vec3 dd = tri(P.zxy/2.9 + d2.b*.5, w.zxy).rgb;
  rock *= mix(1., .66+.68*d2.b, .8*mid) * mix(1., .6+.8*d3.b, near) * mix(1.,.55+.9*dd.b,near) * mix(.75,1.12,d1.a);
  rock *= 1. - .45*near*smoothstep(.07,.0,d3.a)*smoothstep(.45,.6,dd.b);
  rock *= vec3(.46,.49,.54);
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
  float hold = N.y + .3*(d1.b-.5) + .22*(d2.b-.5)*mid;
  float snow = line*smoothstep(.70-.16*line, .80-.14*line, hold);
  snow = max(snow, smoothstep(1250.,1700.,alt)*smoothstep(.50,.62,hold)*.9);
  vec3 g = (d1.rgb*2.-1.)*.5 + (d2.rgb*2.-1.)*.75*mix(.35,1.,mid) + (d3.rgb*2.-1.)*.7*near + (d0.rgb*2.-1.)*.45;
  vec3 T = normalize(cross(N, vec3(0,.02,1))), B = cross(T,N);
  float rough = mix(mix(.35,1.35,smoothstep(.15,.4,steep)), .62, snow);
  vec3 n = normalize(N - (T*g.x + B*g.y)*rough);
  float rip = texture(uDetail, vec2(P.x*.9+P.z*.42, P.z*.9-P.x*.42)*vec2(.035,.16) + d2.b*.12).b; // wind crust
  n = normalize(n + snow*mid*(texture(uDetail, vec2(P.x*.9+P.z*.42, P.z*.9-P.x*.42)*vec2(.035,.16)).rgr-.5)*vec3(.8,0.,1.4));
  vec3 sn = mix(vec3(.30,.37,.47), vec3(.50,.54,.59), clamp(d1.b*.5+rip*.35+d2.b*.3,0.,1.));
  alb = mix(alb, sn, snow);
  float hs = distance(P, uFocus) < 40. ? heroShadow(vRel, .0012) : 1.;
  float cs = sun*hs;
  float nl = max(0., dot(n,SUN)); nl = mix(nl, nl*.75+.25*max(0.,dot(N,SUN)), snow);
  vec3 L = SUNLIGHT*nl*cs;
  float up = .5+.5*n.y;
  vec3 amb = SKYLIGHT*ao*mix(.35,1.,up) + SUNLIGHT*.05*ao*(1.-up*.6)*mix(vec3(.5,.45,.4), vec3(1.), line);
  vec3 col = alb/PI*(L + amb*PI*.45);
  vec3 H = normalize(SUN+V);
  col += snow*cs*SUNLIGHT*.05*pow(max(0.,dot(n,H)),24.);
  float glint = step(.9965, hash12(floor(P.xz*38.)))*snow*near*pow(max(0.,dot(normalize(n+.35*(d3.rgb-.5)),H)),60.);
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
