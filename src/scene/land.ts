import type { GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import {
  bind, createMesh, createProgram, createTarget, filtered, fullscreen, FULLSCREEN, hdr, keptProgram, layers, photoTexture, texture2D, use,
} from "../gfx/gl";
import { ATMOS, DEPTH, FAR_PLANE, HEIGHT, NOISE, PHOTO, CLOUDCOVER } from "../gfx/glsl";
import { AMBIENT, groundGlow } from "../gfx/skylight";
import { packHeights } from "../gfx/heights";
import { Q } from "../gfx/quality";
import { pairs, squeeze, warmPackers } from "../gfx/squeeze";
import { BASE_N, FAR_N, SIZE, STRIP } from "../world/terrain";
import type { World } from "../world/load";
import type { Terrain } from "../world/terrain";
import { take } from "../steps";
import type { Steps } from "../steps";
import { DETAIL, detailNoise } from "./noises";
import type { Vec3 } from "../math/vec";
import type { Frustum } from "../gfx/gl";
import { REMEMBERED } from "./casts";
import { TRAIL, TRODDEN } from "./steps";
import { MEADOW } from "./meadow";
import type { Chunk } from "../world/cliff";
import { Cliffs, ridges } from "./cliffs";

/** What a wall is made of, shared with the rocks that stand out of it. Needs uDetail and the position's screen derivatives gX, gY. */
export const LIMESTONE = `// height within the beds: they dip a little and bend slowly
const vec3 DIP = vec3(.08,1.,-.05);
float bedAt(vec3 p){ return dot(p, DIP) + 8.*(textureLod(uDetail, vec2((p.x+p.z)/620., p.y/530.), 4.).b-.5); }
// 1 where a wall is read along z, 0 along x: nearly all of it faces one way and pays for one reading
float facing(vec3 F){ return smoothstep(.44,.56, abs(F.x)/max(1e-3, abs(F.x)+abs(F.z))); }
// noise laid out along a wall, never across the map.
// lod is that of one repeat per metre; plain lookups at a level are far cheaper than textureGrad
vec4 along(vec3 p, vec2 k, vec2 off, float wx, float lod){
  float l = lod + log2(max(k.x, k.y));
  vec4 a = vec4(0.), b = vec4(0.);
  if (wx > 0.) a = textureLod(uDetail, p.zy*k+off, l);
  if (wx < 1.) b = textureLod(uDetail, p.xy*k+off, l);
  return mix(b, a, wx);
}
// weathered limestone: cool grey by patch and bed, warm where a face broke off lately, dark where water runs
vec3 limestone(vec3 p, float bed, vec3 F){
  float lod = .5*log2(max(1e-6, .5*(dot(gX,gX) + dot(gY,gY)))) + 9., wx = smoothstep(.2,.8, abs(F.x)/max(1e-3, abs(F.x)+abs(F.z))); // colour turns a corner slowly, or the corner shows as a seam
  vec4 a = along(p, vec2(1./210.,1./150.), vec2(.17,.53), wx, lod), b = along(p, vec2(1./53.,1./41.), vec2(.61,.29), wx, lod);
  float upr = smoothstep(.66,.42,F.y); // on a slab these would be contour lines
  float layer = mix(.5, textureLod(uDetail, vec2(bed/97., .71), lod - 6.6).b, upr);
  vec3 c = mix(vec3(.080,.085,.093), vec3(.205,.206,.204), smoothstep(.34,.68, a.b*.42 + b.b*.26 + layer*.32));
  float fresh = smoothstep(.56,.64, a.r*.10 + b.b*.42 + a.b*.24 + layer*.24)*mix(1.,.6,smoothstep(1100.,1700.,p.y));
  c = mix(c, vec3(.265,.228,.172), fresh*(.15+.6*upr));
  c = mix(c, vec3(.215,.128,.066), fresh*smoothstep(.52,.62, b.g)*.5*upr);
  float run = along(p, vec2(1./23.,1./420.), vec2(.05,.37), wx, lod).b;
  c = mix(c, vec3(.040,.044,.050), smoothstep(.53,.63, run)*smoothstep(.44,.58,a.b)*upr*mix(.62,.30,smoothstep(700.,1500.,p.y)));
  return c;
}`;

const GRID = 128;
const LEVELS = 11;
const PATCH = 16;

const detailTexture = (gl: GL, noise = detailNoise()): Tex =>
  texture2D(gl, DETAIL, DETAIL, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, wrap: gl.REPEAT, mips: true }, noise);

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
  filtered(gl, gl.TEXTURE_2D, gl.REPEAT, 2); // cliffs are seen at a graze: eight taps cost more here than they show
  return t.color!;
};

/** A limestone wall, 128 m of it each way, tileable, drawn once on the GPU: rg = slope along and up, b = how far it stands out (8 m), a = tone.
 *  Clean faces between corners, cut by beds of uneven thickness; some zones broken into blocks, others left calm. */
const wallTexture = (gl: GL): Tex => {
  const n = 1024;
  const p = createProgram(gl, "wall", FULLSCREEN, `in vec2 uv; out vec4 o; const float T = 128., NB = 26.;
float h1(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p, vec2 per){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h1(mod(i,per)),h1(mod(i+vec2(1,0),per)),f.x), mix(h1(mod(i+vec2(0,1),per)),h1(mod(i+vec2(1,1),per)),f.x), f.y); }
float bedge(float i){ return (i + .8*(h1(vec2(mod(i,NB),3.7))-.5))/NB; }
vec2 cells(vec2 p, vec2 per){ vec2 i = floor(p), f = p-i; float d1 = 9., d2 = 9.; vec2 c = vec2(0.), o = vec2(0.);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g = vec2(x,y), q = mod(i+g,per); vec2 r = g + vec2(h1(q+per.x*3.1), h1(q+per.x*3.1+57.3)) - f; float d = dot(r,r); if (d < d1) { d2 = d1; d1 = d; c = q; o = r; } else d2 = min(d2,d); }
  vec2 t = vec2(h1(c+9.7+per.y), h1(c+67.+per.y))-.5; return vec2(h1(c+per.x*1.7)*.6 + .2 - dot(t,o)*1.1, sqrt(d2)-sqrt(d1)); }
vec2 wall(vec2 uv){
  float calm = smoothstep(.36,.60, vn(uv*vec2(4.,5.)+.37, vec2(4.,5.)));
  // corners: long faces that lean out slowly and break back sharply, wandering a little on the way up
  float n0 = 5., cx = uv.x*n0 + (vn(uv*vec2(2.,9.), vec2(2.,9.))-.5)*.62 + (vn(uv*vec2(5.,31.), vec2(5.,31.))-.5)*.07, ci = floor(cx), cf = cx-ci;
  float turn = mix(.55,.86,h1(vec2(mod(ci,n0),21.))), amp = mix(1.2,4.2,h1(vec2(mod(ci,n0),23.)))*smoothstep(.12,.72, vn(vec2(mod(ci,n0), uv.y*6.), vec2(n0,6.)));
  float h = 1.2 + amp*(cf < turn ? cf/turn : (1.-cf)/(1.-turn));
  // beds
  float v = uv.y + (vn(uv*vec2(5.,5.), vec2(5.))-.5)*.010 + (vn(uv*vec2(40.,40.), vec2(40.))-.5)*.0022, k = floor(v*NB), i = k;
  if (v < bedge(k)) i = k-1.; else if (v >= bedge(k+1.)) i = k+1.;
  float lo = bedge(i), hi = bedge(i+1.), id = mod(i,NB), tb = (v-lo)*T, tt = (hi-v)*T, major = step(.62, h1(vec2(id,5.1)));
  h += (h1(vec2(id,7.3))-.5)*mix(1.5,.5,calm) - (.35+.75*major)*smoothstep(mix(.5,1.1,major), 0., tt) - .22*smoothstep(.22,0.,tb);
  // in broken zones the bed has come apart: uneven polygons, each its own plane
  vec2 w = uv + vec2(h1(vec2(id,13.3)), 0.) + (vec2(vn(uv*13.,vec2(13.)), vn(uv*13.+6.5,vec2(13.)))-.5)*.05
    + (vec2(vn(uv*47.,vec2(47.)), vn(uv*47.+23.5,vec2(47.)))-.5)*.022 + (vec2(vn(uv*131.,vec2(131.)), vn(uv*131.+65.5,vec2(131.)))-.5)*.004; // or the joints are ruled lines
  vec2 A = cells(w*vec2(9.,13.), vec2(9.,13.)), B = cells(w*vec2(31.,41.)+.3, vec2(31.,41.)); float loose = mix(1.,.10,calm);
  h += ((A.x-.5)*2.3 + (B.x-.5)*.75)*loose - .16*smoothstep(.05,0.,B.y)*loose;
  float f = vn(uv*96.,vec2(96.))*.5 + vn(uv*200.,vec2(200.))*.3 + vn(uv*410.,vec2(410.))*.2;
  h += (f-.5)*mix(.42,.18,calm);
  float tone = .5 + (h1(vec2(id,17.7))-.5)*.30 + ((A.x-.5)*.42 + (B.x-.5)*.34)*loose + (f-.5)*.18;
  tone *= (1.-.30*smoothstep(.07,.01,B.y)*loose)*(1.-.45*smoothstep(.34,.04,tb)*(.4+.6*major));
  return vec2(h, tone); }
void main(){ const float e = 1./${n}.; vec2 c = wall(uv); float m = 2.*e*T;
  vec2 g = vec2(wall(uv+vec2(e,0)).x-wall(uv-vec2(e,0)).x, wall(uv+vec2(0,e)).x-wall(uv-vec2(0,e)).x)/m;
  o = vec4(clamp(g/5.+.5,0.,1.), clamp(c.x/8.,0.,1.), clamp(c.y,0.,1.)); }`);
  const t = createTarget(gl, n, n, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, wrap: gl.REPEAT, mips: true });
  gl.disable(gl.DEPTH_TEST);
  bind(gl, t);
  use(gl, p);
  fullscreen(gl);
  gl.bindTexture(gl.TEXTURE_2D, t.color!.tex);
  gl.generateMipmap(gl.TEXTURE_2D);
  filtered(gl, gl.TEXTURE_2D, gl.REPEAT, 4);
  return t.color!;
};

const bakePass = (gl: GL) =>
  keptProgram(gl, "bake", FULLSCREEN, `in vec2 uv; out vec4 o; uniform float uMode;
${ATMOS}${HEIGHT}
void main(){
  vec2 p = uMode > 1.5 ? ST.xy+uv*ST.zw : (uv-.5)*(uMode > .5 ? FS : SZ);
  float e = uMode > 1.5 ? 1. : uMode > .5 ? 32. : ${(SIZE / 2048).toFixed(2)};
  float h = heightAt(p,false);
  float dx = heightAt(p+vec2(e,0),false)-heightAt(p-vec2(e,0),false), dz = heightAt(p+vec2(0,e),false)-heightAt(p-vec2(0,e),false);
  vec3 N = normalize(vec3(-dx, 2.*e, -dz));
  float sh = 1., t = e*1.5; vec2 sd = normalize(SUN.xz); float tn = SUN.y/length(SUN.xz);
  for(int i=0;i<150;i++){
    float d = h + 1. + t*tn - heightAt(p+sd*t,false);
    sh = min(sh, .5 + d/(t*.022+1.5));
    if (sh <= 0. || h + t*tn > 4400.) break;
    t += max(e*.8, t*.045);
  }
  sh = clamp(sh,0.,1.); sh = sh*sh*(3.-2.*sh);
  float ao = 0.;
  for(int a=0;a<12;a++){
    float th = (float(a)+.5)*PI/6.; vec2 d = vec2(cos(th), sin(th)); float m = 0.;
    for(int s=1;s<=(uMode > 1.5 ? 12 : 9);s++){ float r = e*pow(1.75,float(s))*.8; m = max(m, (heightAt(p+d*r,false)-h)/r); }
    ao += 1. - m/sqrt(1.+m*m);
  }
  o = vec4(N.x, N.z, sh, ao/12.);
}`);
/** Normals, sun shadow and sky visibility, marched once over the heightfield: 0 the base, 1 the far country, 2 the strip. */
export const bake = (gl: GL, src: Record<string, Tex>, which: number): Tex => {
  const p = bakePass(gl);
  gl.disable(gl.DEPTH_TEST);
  const [w, d] = [[BASE_N, BASE_N], [FAR_N, FAR_N], [STRIP.w, STRIP.d]][which]!.map((n) => n >> Q.coarse.bake);
  const t = createTarget(gl, w!, d!, { ...hdr(gl), mips: true });
  bind(gl, t);
  use(gl, p, { ...src, uMode: which });
  fullscreen(gl);
  gl.bindTexture(gl.TEXTURE_2D, t.color!.tex);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.deleteFramebuffer(t.fbo);
  return t.color!;
};

const sunPass = (gl: GL) =>
  keptProgram(gl, "sunHeight", FULLSCREEN, `in vec2 uv; out vec4 o; ${ATMOS}${HEIGHT}
void main(){ vec2 p = (uv-.5)*SZ; vec2 sd = normalize(SUN.xz); float tn = SUN.y/length(SUN.xz), m = heightAt(p,false), t = 12.;
  for(int i=0;i<90;i++){ m = max(m, heightAt(p+sd*t,false)-t*tn); t += max(12., t*.045); } o = vec4(m,0.,0.,1.); }`);
/** Lowest sunlit altitude above every point: what light shafts are marched against. */
const sunHeight = (gl: GL, src: Record<string, Tex>): Tex => {
  const p = sunPass(gl);
  const t = createTarget(gl, 1024, 1024, { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT });
  bind(gl, t);
  use(gl, p, src);
  fullscreen(gl);
  return t.color!;
};

/** Has the driver begin on the programs that prepare() will want. */
export const warmLand = (gl: GL) => {
  bakePass(gl);
  sunPass(gl);
  warmPackers(gl);
};

/** Every map of the ground, one after the other: each step says what it has just made. See steps.ts.
 *  The photographs and scans are closed on the way: unpacked they hold more than 100 MB that nothing reads again. */
export function* prepare(gl: GL, world: World): Steps<Record<string, UniformValue>> {
  const maps: Record<string, UniformValue> = {};
  maps.uDetail = detailTexture(gl, (yield* take(world.noise)).detail);
  yield "detail";
  maps.uRock = rockTexture(gl);
  maps.uWall = wallTexture(gl);
  yield "rock";
  const { terrain: t, lay } = yield* take(world.ground);
  const height = (w: number, d: number, h: Float32Array) =>
    texture2D(gl, w, d, { internal: gl.R16UI, format: gl.RED_INTEGER, type: gl.UNSIGNED_SHORT, filter: gl.NEAREST }, packHeights(h));
  const uH = height(t.n, t.n, t.h), uFar = height(FAR_N, FAR_N, t.far), uStrip = height(STRIP.w, STRIP.d, t.strip);
  yield "heights";
  const src = { uH, uFar, uStrip };
  Object.assign(maps, src);
  maps.uCarved = texture2D(gl, STRIP.w, STRIP.d, { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE }, lay.mask);
  for (const [i, k] of ["uBake", "uFarBake", "uStripBake"].entries()) {
    const plain = bake(gl, src, i);
    yield k + " plain";
    maps[k] = pairs(gl, plain);
    yield k;
  }
  maps.uSunH = sunHeight(gl, src);
  yield "sun";
  const { photo } = world;
  for (const [k, pic] of [["uPhoto", photo.base], ["uPhotoS", photo.strip], ["uPhotoF", photo.far]] as const) {
    const b = yield* take(pic);
    const plain = photoTexture(gl, b);
    b.close();
    yield k + " plain";
    maps[k] = squeeze(gl, plain, 0, k === "uPhotoS" && Q.coarse.strip === 0);
    yield k;
  }
  maps.uGlow = groundGlow(gl, maps);
  yield "glow";
  const scans = yield* take(world.scans);
  maps.uScan = layers(gl, scans);
  for (const b of scans) b.close();
  yield "scans";
  return maps;
}

export class Land {
  readonly maps: Record<string, UniformValue>;
  private terrain: Program;
  private grid: Mesh;
  /** the walls near the flight, carved from a volume; they arrive from the workers after everything else is built */
  private cliffs: Cliffs | null = null;
  private strip: Float32Array;

  /** `maps`: what prepare() made */
  constructor(private gl: GL, t: Terrain, maps: Record<string, UniformValue>) {
    this.strip = t.strip;
    this.maps = maps;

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
    this.terrain = createProgram(gl, "terrain", TERRAIN_VS, TERRAIN_FS);
  }

  /** The carved walls take the grid's place where they stand; null leaves the grid whole. */
  addCliffs(chunks: Chunk[] | null) {
    const gl = this.gl;
    if (!chunks) {
      gl.deleteTexture((this.maps.uCarved as Tex).tex);
      this.maps.uCarved = texture2D(gl, 1, 1, { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE }, new Uint8Array(1));
      // a sheer face is triangles hundreds of metres tall now. With a corner behind the eye their depth cannot be told from
      // the corners, and the part in view was cut away: here every pixel works out its own, which costs too much elsewhere
      this.terrain = createProgram(gl, "terrain", "#define TALL\n" + TERRAIN_VS, "#define TALL\n" + TERRAIN_FS);
      return;
    }
    this.cliffs = new Cliffs(gl, chunks, TERRAIN_FS, ridges(this.strip));
  }

  draw(frame: Record<string, UniformValue>, cam: Vec3, see: Frustum) {
    const gl = this.gl;
    this.cliffs?.draw(frame, this.maps, cam, see); // first: they stand in front of much of the rest
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    use(gl, this.terrain, frame, this.maps);
    const u = this.terrain.uniforms;
    for (let l = 0; l < LEVELS; l++) {
      const c = 0.375 * 2 ** l;
      const s = c * 2;
      gl.uniform4f(u.get("uLevel")!.loc, c, Math.floor(cam[0]! / s) * s, Math.floor(cam[2]! / s) * s, l === 0 ? 0 : 1);
      gl.bindVertexArray(this.grid.vao);
      const n = GRID / PATCH;
      const ox = Math.floor(cam[0]! / s) * s - cam[0];
      const oz = Math.floor(cam[2]! / s) * s - cam[2];
      // patches in view that follow each other in the index go in one call
      let [from, to] = [0, 0];
      const flush = () => to > from && gl.drawElements(gl.TRIANGLES, (to - from) * PATCH * PATCH * 6, gl.UNSIGNED_INT, from * PATCH * PATCH * 24);
      for (let q = 0; q < n; q++)
        for (let p = 0; p < n; p++) {
          const x = (p - n / 2) * PATCH;
          const z = (q - n / 2) * PATCH;
          if (l > 0 && x >= -PATCH && x < PATCH && z >= -PATCH && z < PATCH) continue; // finer ring covers it
          const pad = c * 3;
          if (!see([ox + x * c - pad, -cam[1], oz + z * c - pad], [ox + (x + PATCH) * c + pad, 4300 - cam[1], oz + (z + PATCH) * c + pad])) continue;
          const at = q * n + p;
          if (at !== to) flush(), (from = at);
          to = at + 1;
        }
      flush();
    }
    gl.disable(gl.CULL_FACE);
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
export const CLOUDSHADE = `${CLOUDCOVER}
float cloudShade(vec3 P){
  if (P.y > 1700.) return 1.; vec3 q = P + SUN*((1950.-P.y)/SUN.y); float lane = smoothstep(700.,1900., abs(q.z-40.) + max(0.,q.x-600.)*.55); q += vec3(-6.,0.,3.)*uTime;
  return 1.-.62*smoothstep(.30,.85,cloudCover(q.xz)*lane); }`;

const TERRAIN_VS = `layout(location=0) in vec2 aG; uniform vec4 uLevel; uniform vec3 uExit;
${COMMON}${DEPTH}${HEIGHT}uniform sampler2D uRock, uCarved;
out vec3 vRel; out float vHole;
#ifdef TALL
out float vAhead;
#endif
float carved(vec2 p){ vec2 q = (p-ST.xy)/ST.zw; return any(greaterThan(abs(q-.5),vec2(.5))) ? 0. : texture(uCarved, q).r; }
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
  if (far < 420.) {
    // broad buttresses and hollows pushed in along the normal; only ever inwards, so cameras stay out of the rock.
    // Nothing finer than a few grid cells: it would fold the mesh into spikes. Cracks and ledges are drawn per pixel
    vec3 n; float s, a; surface(w, n, s, a);
    float rock = smoothstep(.86,.62,n.y), lod = log2(max(3.2, far/14.)*27.);
    vec3 b = pow(abs(n), vec3(4.)); b /= b.x+b.y+b.z;
    float d = textureLod(uRock,P.zy/41.,lod).b*b.x + textureLod(uRock,P.xz/41.,lod).b*b.y + textureLod(uRock,P.xy/41.,lod).b*b.z;
    float amp = smoothstep(420.,150.,far)*smoothstep(5.,22.,distance(w,uExit.xz))*(1.-smoothstep(.0,.4,carved(w)));
    P -= n*amp*(rock*min(2., max(0.,.74-d)*4.) + (1.-rock)*max(0.,.6-d)*.3);
  }
  vRel = P - uCam;
  vHole = uLevel.w > .5 ? max(off.x,off.y) : 1e3;
#ifdef TALL
  gl_Position = uVP*vec4(vRel,1.); vAhead = gl_Position.w; gl_Position.z = 0.;
#else
  gl_Position = logz(uVP*vec4(vRel,1.));
#endif
}`;

const TERRAIN_FS = `in vec3 vRel; uniform sampler2D uCarved;
#ifdef TALL
in float vAhead;
#endif
#ifndef CARVED
in float vHole;
#else
in vec3 vCarved; in vec2 vLight;
// broken faces close by; further off the triangles are metres wide, and by their own light they would show as squares
vec3 carvedNormal(){ vec3 c = normalize(vCarved), f = normalize(cross(dFdx(vRel), dFdy(vRel))); return normalize(mix(c, dot(f,c) < 0. ? -f : f, .7*smoothstep(85.,40.,length(vRel)))); }
#endif
 out vec4 o; uniform vec4 uLevel; uniform sampler2D uDetail, uShade, uRock, uWall; uniform highp sampler2DArray uScan; uniform vec3 uFocus;
uniform vec3 uExit, uLeap; ${COMMON}${ATMOS}${AMBIENT}${HEIGHT}${PHOTO}${NOISE}${SHADOW}${CLOUDSHADE}${REMEMBERED}${TRODDEN}
vec3 gX, gY; // screen derivatives of position, taken once
${MEADOW}
${LIMESTONE}
// scans hold slope (rg) and brightness around 1 (b). Laid flat on the ground: xyz = slope in world space, w = brightness
vec4 flatScan(vec3 p, vec3 dx, vec3 dy, float size, float layer){
  float k = 1./size; vec3 t = textureGrad(uScan, vec3(p.x*k,-p.z*k,layer), vec2(dx.x,-dx.z)*k, vec2(dy.x,-dy.z)*k).rgb;
  return vec4(t.x*2.-1., 0., t.y*2.-1., t.z*2.);
}
// hung on a wall: x along, y up the beds
vec4 wallScan(vec3 p, float bed, vec2 bd, float wx, float size, float layer){
  float k = 1./size; vec4 s = vec4(0.); vec3 t;
  if (wx > 0.) { t = textureGrad(uScan, vec3(p.z*k,-bed*k,layer), vec2(gX.z,-bd.x)*k, vec2(gY.z,-bd.y)*k).rgb; s += vec4(0.,t.y*2.-1.,t.x*2.-1.,t.z*2.)*wx; }
  if (wx < 1.) { t = textureGrad(uScan, vec3(p.x*k,-bed*k,layer), vec2(gX.x,-bd.x)*k, vec2(gY.x,-bd.y)*k).rgb; s += vec4(t.x*2.-1.,t.y*2.-1.,0.,t.z*2.)*(1.-wx); }
  return s;
}
// faces, corners and beds of a wall. xy = slope along and up, z = metres it stands out, w = tone
vec4 faces(vec2 q, vec2 dx, vec2 dy, float size){
  float k = 1./size; vec4 t = textureGrad(uWall, q*k, dx*k, dy*k);
  return vec4((t.rg-.5)*5., t.b*size/16., t.a);
}
// what stands out towards the sun throws its shadow along the wall
float thrown(vec2 q, vec2 toSun, float h, float size, float lod){
  float k = 1./size, m = size/16.; vec2 r = toSun*size/128.;
  float a = textureLod(uWall, (q+r*.9)*k, lod).b*m - h, b = textureLod(uWall, (q+r*2.6)*k, lod).b*m - h;
  return max(smoothstep(.75,1.5, a*128./size), smoothstep(2.2,3.3, b*128./size));
}
void main(){
  gX = dFdx(vRel); gY = dFdy(vRel);
  vec3 P = vRel + uCam;
#ifndef CARVED // the carved walls never discard: that lets the GPU skip what they hide
  if (vHole < ${(GRID / 4 - 2).toFixed(1)}) discard;
  if (inStrip(P.xz) > 0. && texture(uCarved, (P.xz-ST.xy)/ST.zw, -9.).r > .5) discard; // a carved wall stands here instead
#endif
  float dist = length(vRel); vec3 V = -vRel/dist;
  vec3 N; float sun, ao; surface(P.xz, N, sun, ao);
  float strip = inStrip(P.xz);
#ifndef CARVED
  // a wall is only a few samples wide from above: read it coarser, or their columns show as stripes
  float cliff = smoothstep(.72,.45,N.y)*(1.-strip*.6);
  if (cliff > 0. && farMix(P.xz) <= 0.) { vec4 c = bakeAt(uBake, P.xz/SZ+.5, 2.6); N = normalize(mix(N, vec3(c.x, sqrt(max(.01,1.-dot(c.xy,c.xy))), c.y), cliff)); sun = mix(sun, c.z, cliff); ao = mix(ao, c.w, cliff); }
#endif
  // which way the ground lies, over a few metres: single samples of the map would turn the pattern at every step and melt the rock
  vec3 F = N; float smooth_ = N.y; // smooth_: over ten metres or so, which is what snow levels out to
  if (dist < 1500.) {
#ifdef CARVED
    vec2 f = slopeAt(uStripBake, (P.xz-ST.xy)/ST.zw, 1.8); vec4 g = bakeAt(uStripBake, (P.xz-ST.xy)/ST.zw, 3.4);
#else
    vec2 f = slopeAt(uBake, P.xz/SZ+.5, .6);
    if (strip > 0.) f = mix(f, slopeAt(uStripBake, (P.xz-ST.xy)/ST.zw, 1.8), strip);
    vec4 g = bakeAt(uBake, P.xz/SZ+.5, 1.5);
    if (strip > 0.) g = mix(g, bakeAt(uStripBake, (P.xz-ST.xy)/ST.zw, 3.4), strip);
#endif
    float k = smoothstep(700.,1500.,dist);
    F = normalize(mix(vec3(f.x, sqrt(max(.01,1.-dot(f,f))), f.y), N, k)); smooth_ = mix(sqrt(max(.01,1.-dot(g.xy,g.xy))), N.y, k);
    // the same columns stand in the baked shadow of a wall as long dark bars
    float c = smoothstep(.80,.62,smooth_)*(1.-k); sun = mix(sun, g.z, c); ao = mix(ao, g.w, c);
  }
  // at the crest and foot of a wall the map calls it half flat while what is drawn hangs: believe the drawing.
  // Only the steepness is taken from the triangle: which way the wall faces, and its light, stay smooth, or every facet shows
  vec3 drawn = normalize(cross(gX, gY)); if (drawn.y < 0.) drawn = -drawn;
  vec3 lit_ = F;
  float upright = mix(F.y, drawn.y, smoothstep(.56,.34,drawn.y)*smoothstep(.10,.32,F.y-drawn.y)*smoothstep(.96,.86,smooth_)*smoothstep(600.,300.,dist)); // further off, the photograph's snow and gullies say more than one facet
  F = vec3(normalize(F.xz + drawn.xz*.15 + 1e-4)*sqrt(max(0.,1.-upright*upright)), upright).xzy;
#ifdef CARVED
  float mapped = lit_.y; // what the map makes of the place: under a wall that leans, the photograph shows the wall
  { vec3 c = carvedNormal(), s = normalize(vCarved); float k = smoothstep(.86,.72,min(N.y,s.y)); F = lit_ = normalize(mix(N, s, k)); N = normalize(mix(N, c, k)); drawn = N; // snow and beds by the smooth shape, light by the broken one
    sun = mix(sun, vLight.x, k); ao = mix(ao, .8, k)*mix(.25,1.,vLight.y); }
#endif
  float near = exp(-dist/45.), mid = exp(-dist/320.), wide = exp(-dist/2600.);
  // a second, rotated reading at an odd scale hides the tile
  vec3 Q = vec3(P.x*.79-P.z*.61, P.y, P.x*.61+P.z*.79), qX = vec3(gX.x*.79-gX.z*.61, gX.y, gX.x*.61+gX.z*.79), qY = vec3(gY.x*.79-gY.z*.61, gY.y, gY.x*.61+gY.z*.79);
  vec4 n0 = texture(uDetail,P.xz/310.), n1 = texture(uDetail,P.xz/47.), n2 = dist < 4500. ? texture(uDetail,P.xz/7.3) : vec4(.5);
  float f_ = smoothstep(900.,4500.,dist);
  if (f_ > 0.) { vec4 a = texture(uDetail,Q.xz/2300.), b = texture(uDetail,Q.xz/710.+.4); n0 = mix(n0, a, f_*.7); n1 = mix(n1, mix(b,vec4(.5),.4), f_); n2 = mix(n2, vec4(.5), f_); }

  // colour: the photograph on open ground
  vec3 flat_ = photo(P.xz, -.5), soft = photo(P.xz, 5.);
  flat_ = vec3(min(flat_.r,flat_.g*1.07), flat_.g, min(flat_.b,flat_.g*.93)); soft = vec3(min(soft.r,soft.g*1.07), soft.g, min(soft.b,soft.g*.93)); // no violet left from lifted shadows
  float steep = smoothstep(.80,.60,F.y), gray = dot(soft, vec3(.3,.55,.15)), lum = dot(flat_, vec3(.3,.55,.15));
  // shadows the camera caught are not paint: lift them towards the colour around
  vec3 open = mix(flat_, soft*clamp(lum/max(.02,gray), .55, 1.), smoothstep(.075,.02,lum)*.85); open = max(open, vec3(.035,.038,.034));
  float leaf = smoothstep(1.02,1.3, open.g/max(.01,max(open.r,open.b))); open = mix(open, dot(open,vec3(.3,.55,.15))*vec3(1.02,1.12,.62), leaf*.55);
  float green = smoothstep(.02,.10, (flat_.g-max(flat_.r,flat_.b)*1.02)/max(.03,lum))*(1.-steep);
  float forest = green*smoothstep(.085,.045,lum);
  // snow lies in fields metres across, not in single pixels of the photograph
  vec3 field = steep >= 1. ? soft : dist < 900. ? photo(P.xz, 3.2*smoothstep(900.,250.,dist)) : flat_; float fl = dot(field, vec3(.3,.55,.15));
  float white = smoothstep(.36,.52,fl)*smoothstep(.35,.12,(max(field.r,field.b)-min(field.r,field.b))/max(.05,fl))*(1.-steep);
#ifdef CARVED
  white *= smoothstep(.55,.85,mapped)*smoothstep(.90,.97,smooth_); // among ledges the photograph's snow is a blur of several, and lay on them like puddles
#endif
  white *= smoothstep(150.,450.,P.y); // in the valley what is pale is road and gravel, not snow
  // under a wall the photograph is a pale blur of the wall itself: below the snow that ground is slabs too
  float blur = strip*(1.-green)*smoothstep(.13,.24,fl)*smoothstep(.55,.25,(max(field.r,field.b)-min(field.r,field.b))/max(.05,fl))*smoothstep(1180.,1040.,P.y)*smoothstep(420.,560.,P.y)*smoothstep(1100.,700.,dist);
#ifdef CARVED
  { float shade = smoothstep(.85,.60,mapped)*smoothstep(.10,.05,lum); blur = max(blur, shade); green *= 1.-shade; forest *= 1.-shade; } // and what is dark on a wall's ledges is its own shade, not a wood
#endif
  white *= 1.-blur;
  float bare = max(steep, (1.-green)*.75);

  // the rock. A wall is hung with faces, corners and beds; anything a man could walk up is broken slabs seen from above.
  // One or the other, never both on top of each other
  float lies = F.y;
#ifdef CARVED
  lies += .26*smoothstep(.22,.40,lies); // beds drawn round a slope that is no wall run like contour lines, and it looks molten: there it is broken slabs
#endif
  float hang = smoothstep(.62,.50, lies + .10*(n1.b-.5)), sheer = smoothstep(.62,.50, F.y + .10*(n1.b-.5)), cast_ = 0., slab = .5, cave = 1.;
#ifdef CARVED
  float blocky = 0., tall = 0.; // tall: where a wall is seen down its own fall line
  // seen from above, down the fall line, a wall's beds close up into contour lines round every bulge and it looks like wax.
  // What is drawn from above is stretched there, but the eye does not see it: take the one that is less out of shape on the screen
  if (steep > 0. && dist < 400. && V.y > .3) {
    float up = sqrt(max(.0025,1.-F.y*F.y)), down = (V.y - dot(V,F)*F.y)/up; // up: also how much of the fall line is height
    float r = sqrt((1.-min(1.,down*down))/(max(.02,F.y)*up)), k = smoothstep(400.,200.,dist)*smoothstep(.3,.65,V.y);
    tall = smoothstep(.70,.40, sqrt(1.-min(1.,down*down)))*k; hang *= mix(1., smoothstep(1.2,1.6,r), k); blocky = steep*smoothstep(1.7,1.3,r)*k;
  }
#endif
  vec3 RG = vec3(0.), rock = vec3(.2); float ragged = 0.; // ragged: where the wind has cleaned a ledge
  float bed = max(steep,blur) > 0. ? bedAt(P) : 0.;
  if (max(steep,blur) > 0.) {
    float tone = mix(1., clamp(gray/.12, .8, 1.2), .8);
#ifdef CARVED
    rock = limestone(P, bed, vec3(F.x,lies+.5*tall,F.z))*tone;
#else
    rock = limestone(P, bed, vec3(F.x,lies,F.z))*tone;
#endif
#ifdef CARVED
    rock *= mix(.34, 1.12, vLight.y); // dirt and damp gather in corners
#endif
  }
  if (steep > 0. && hang > 0.) {
    float wx = facing(F), a = wx > .5 ? P.z : P.x; vec2 bd = vec2(dot(gX,DIP), dot(gY,DIP));
    vec2 q = vec2(a, bed), dx = vec2(wx > .5 ? gX.z : gX.x, bd.x), dy = vec2(wx > .5 ? gY.z : gY.x, bd.y);
    // two sizes of the same thing: the small one near, the large one carries the far side of the valley
    float big = smoothstep(150.,900.,dist), lod = .5*log2(max(1e-6, .5*(dot(dx,dx)+dot(dy,dy)))) + 3.6;
    vec4 t = vec4(0.,0.,4.,.5), u = t; float s = 0.;
    vec2 h = normalize(F.xz + 1e-4); float out_ = dot(h, SUN.xz); vec2 toSun = vec2(wx > .5 ? SUN.z : SUN.x, SUN.y)/max(.3, out_);
    // what stands out hides what is behind it: seen aslant the beds break at every corner, as they do on a real wall
    if (dist < 500. && V.y > .2) {
      vec2 e = vec2(wx > .5 ? V.z : V.x, dot(V,DIP)) - vec2(wx > .5 ? F.z : F.x, dot(F,DIP))*dot(V,F);
      q += e*(textureLod(uWall, q/128., max(0.,lod-1.)).b*8.-3.3)/max(.35,dot(V,F))*smoothstep(500.,250.,dist)*smoothstep(.2,.6,V.y);
    }
    if (big < 1.) { t = faces(q, dx, dy, 128.); if (out_ > 0. && dist < 500.) s = thrown(q, toSun, t.z, 128., max(1.,lod))*smoothstep(500.,300.,dist); }
    if (big > 0.) { q += vec2(171.,63.); u = faces(q, dx, dy, 531.); if (out_ > 0.) s = max(s, big*thrown(q, toSun, u.z, 531., max(1.,lod-2.))); }
#ifdef CARVED
    // looking down it the beds are packed five to one: there the pattern is drawn as much taller, so that on the screen it keeps its shape
    const float K = .2;
    if (tall > 0.) { vec4 w = faces(vec2(a+37., bed*K), vec2(dx.x, dx.y*K), vec2(dy.x, dy.y*K), 61.); t = mix(t, vec4(w.x*1.4, w.y*K, w.z, w.w), tall); s *= 1.-tall; }
#endif
    vec2 g = t.xy*(1.-big*.6) + u.xy*big*.9; float tn = mix(t.w, u.w, big*.6);
    cast_ = s*hang; ragged = 1.3*(textureLod(uDetail, q*vec2(1./83.,1./29.), max(0.,lod-1.)).b - .42);
    vec3 rg = vec3(wx > .5 ? 0. : g.x, g.y, wx > .5 ? g.x : 0.);
    float shade_ = mix(.52,1.5,smoothstep(.12,.88,tn));
    cave = mix(1., mix(.55,1.12,smoothstep(.15,.75, mix(t.z/8., u.z/33., big))), hang);
    if (mid > .03) { vec4 r = wallScan(P, bed, bd, wx, 19., 0.);
#ifdef CARVED
      if (tall > 0.) r = mix(r, wallScan(P, bed*K, bd*K, wx, 19., 0.)*vec4(1.,K,1.,1.), tall);
#endif
      float m = smoothstep(700.,250.,dist); shade_ *= mix(1., clamp(r.w,.3,1.7), .7*m); rg -= r.xyz*.75*m; }
    if (dist < 130.) { vec4 r = wallScan(P, bed, bd, wx, 4.3, 1.);
#ifdef CARVED
      if (tall > 0.) r = mix(r, wallScan(P, bed*K, bd*K, wx, 4.3, 1.)*vec4(1.,K,1.,1.), tall);
#endif
      float m = smoothstep(130.,40.,dist); shade_ *= mix(1., clamp(r.w,.4,1.6), .7*m); rg -= r.xyz*.7*m; }
    rock *= mix(1., shade_, hang); RG += rg*hang;
  }
  if (hang < 1. && bare > .05 && smooth_ < .97) { // flatter than this the snow or the turf covers it
    float k = (1.-hang)*bare*smoothstep(.97,.92,smooth_); vec3 rg = vec3(0.); float shade_ = 1.;
    vec4 a = texture(uRock, Q.xz/71.); slab = a.b; rg.xz += (a.rg-.5)*2.; rg = vec3(rg.x*.79+rg.z*.61, 0., rg.z*.79-rg.x*.61);
    if (dist < 700.) { float m = smoothstep(700.,250.,dist); vec4 b = texture(uRock, P.xz/23.); slab = mix(slab, slab*.55+b.b*.45, m); rg.xz += (b.rg-.5)*1.5*m; shade_ *= mix(1., b.a, .6*m); }
    if (mid > .03) { vec4 r = flatScan(P, gX, gY, 11., 1.); shade_ *= mix(1., clamp(r.w,.35,1.7), .75*mid); rg -= r.xyz*.8*mid; slab += (r.w-1.)*.10*mid; }
    if (near > .03) { vec4 r = flatScan(Q, qX, qY, 2.7, 2.); shade_ *= mix(1., clamp(r.w,.4,1.6), .7*near); rg -= vec3(r.x*.79+r.z*.61, 0., r.z*.79-r.x*.61)*.6*near; }
#ifdef CARVED
    rg *= 1.+1.2*blocky; shade_ *= mix(1., mix(.42,1.25,smoothstep(.22,.60,slab)), blocky); // blocks with edges, where the mesh is round
#endif
    shade_ *= mix(.62,1.38,smoothstep(.25,.78,slab));
    rock *= mix(1., shade_, 1.-hang); open *= mix(1., shade_, k*.8); RG += rg*k;
  }
  float stone = steep;
#ifdef CARVED
  stone = mix(steep, smoothstep(0.,.35,steep), 1.-green); // on ledges too: there the photograph is a pale blur
#endif
  stone = max(stone, blur*smoothstep(.30,.55,.5+blur-.5*n2.b));
  vec3 alb = mix(open*.62, rock, stone);

  // turf: scans for the blades, and what a slope of it does over a few metres
  vec3 G = vec3(0.); float turf = (1.-steep)*(1.-.75*(1.-green));
  if (mid > .03 && steep < .98) {
    vec4 g0 = flatScan(P, gX, gY, 5.1, 3.); alb *= mix(1., g0.w, .6*turf*mid); G += g0.xyz*.45*mid*turf;
    if (near > .03) { vec4 g1 = flatScan(Q, qX, qY, 1.3, 3.); alb *= mix(1., g1.w, .6*turf*near); G += vec3(g1.x*.79+g1.z*.61, 0., g1.z*.79-g1.x*.61)*.5*near*turf; }
  }
  // autumn: grass has gone tawny up high
  float alt = P.y + 260.*(n0.b-.5) + 70.*(n1.b-.5);
  alb = mix(alb, dot(alb,vec3(.3,.6,.1))*vec3(1.42,1.05,.52), green*(1.-forest)*smoothstep(450.,1100.,alt)*.75);
  alb = mix(alb, alb*vec3(1.15,1.25,1.0), forest);
  alb = meadowGround(alb, P.xz, green*(1.-forest)*smoothstep(.62,.85,N.y), smoothstep(.9,.97,N.y)*smoothstep(330.,230.,P.y), dist, n0.b, n1.b, n2.b);
  // a slope of turf: heather and bilberry in patches, straw between, and the little steps that grazing and frost press into it
  float sod = turf*(1.-forest)*smoothstep(330.,520.,P.y)*smoothstep(600.,200.,dist);
  if (sod > .01) {
    float heath = smoothstep(.50,.57, n2.b*.62 + n1.b*.38), pale = smoothstep(.47,.40, n2.b*.55 + n1.b*.45);
    vec3 c = mix(vec3(1.), vec3(.74,.58,.56), heath); c = mix(c, vec3(1.34,1.34,1.30), pale);
    float t = P.y/1.3 + 2.2*n1.b + 1.5*n2.b, w = fwidth(t), step_ = smoothstep(.985,.94,smooth_), f = fract(t);
    step_ *= smoothstep(.40,.56,n0.b*.5+n1.b*.5)*smoothstep(.45,.12,w);
    float riser = smoothstep(0.,.10+w,f)*smoothstep(.42+w,.30,f);
    c *= mix(1., mix(1.16,.58,riser), step_*.8);
    alb *= mix(vec3(1.), c, sod); G += vec3(N.x,0.,N.z)*(riser-.3)*1.6*step_*sod + vec3(n2.r-.5,0.,n2.g-.5)*-1.1*sod;
  }

  // fresh snow, as a depth: it fills what lies flat, thins out downhill, and rock stands through where the slope or a block rises above it
  float line = smoothstep(1050., 2050., alt);
  float lit = clamp(fl/max(.03,gray)-1., -.7, .7); // ledges, gullies and slabs as the camera saw them
  float lean = dot(N.xz, normalize(vec2(1.,-.35)));
  float apart = smoothstep(.47,.61, n0.b*.55+n1.b*.45); // broken ground here, a clean field of snow there
  float shelf = mix(mix(F.y, smooth_, .65), normalize(F - RG).y*.92 - ragged, sheer);
  float hold = shelf - .5*smoothstep(.50,.28,drawn.y)*smoothstep(600.,300.,dist)*(1.-sheer) - .06*lean - .16*abs(lit) + .12*lit + .22*(n1.b-.5) + .16*(n0.b-.5) + .05*(n2.b-.5);
  hold += .3*smoothstep(3.,.6,uExit.y-P.y)*smoothstep(40.,12.,distance(P,uExit))*smoothstep(.55,.80,min(F.y,drawn.y)); // rime over the lip, not on the flanks below it
#ifndef CARVED
  // the wind keeps the rim of a drop bare. The drop is what falls away beyond the slope the place itself has
  if (strip > .9 && dist < 700. && line > 0. && F.y > .5) {
    vec2 a = vec2(17.,9.), b = vec2(-9.,17.);
    vec2 q = P.xz-ST.xy-.5; // from the strip's own map: naming the other two would take one picture more than a shader may read
    float low = min(min(tapH(uStrip,q+a), tapH(uStrip,q-a)), min(tapH(uStrip,q+b), tapH(uStrip,q-b)));
    float drop = P.y - low - 25.*sqrt(max(0.,1.-smooth_*smooth_))/max(.3,smooth_);
    float rim = smoothstep(9.,18., drop + 16.*(n1.b-.5) + 10.*(n2.b-.5))*smoothstep(700.,450.,dist), swept = rim*smoothstep(.38,.52, n1.b*.25+n2.b*.5+slab*.25);
    white *= 1.-swept; hold -= .34*swept; alb *= mix(1., .62+.5*smoothstep(.3,.7,slab), rim*(1.-steep));
  }
#endif
  float deep = (hold - mix(1.04, .67, line))*mix(6.,3.,sheer) - (slab-.42)*mix(.5,4.,apart)*bare*(1.-sheer)*smoothstep(.95,.78,smooth_);
  deep = mix(deep - 1.2*forest, 1., white);
  float soft_ = min(1.4, fwidth(deep)*.7); float snow = smoothstep(-.05-soft_,.08+soft_,deep)*smoothstep(0.,.12,line); snow = max(snow, white);
  // the edge has a thickness: it rounds off towards the rock, and shades what lies behind it
  vec3 toDeep = vec3(0.);
  { float rim = smoothstep(220.,90.,dist); if (rim > 0.) { vec3 r1 = cross(gY,drawn), r2 = cross(drawn,gX); float det = dot(gX,r1); vec3 g = (dFdx(deep)*r1 + dFdy(deep)*r2)/(abs(det) < 1e-7 ? 1e-7 : det); toDeep = g/(1.+length(g))*rim; } }
  if (snow > 0.) {
    vec4 s0 = mid > .03 ? flatScan(P, gX, gY, 9., 4.) : vec4(0.,0.,0.,1.);
    float rip = texture(uDetail, vec2(P.x*.9+P.z*.42+P.y*.7, P.z*.9-P.x*.42+P.y*.5)*vec2(.035,.16) + n2.b*.12).b; // wind crust
    float worked = mix(.35, 1.25, smoothstep(.40,.60, n1.b*.6+n0.b*.4)); // scoured here, a smooth pillow there
    // wind works the snow into long drifts and sharp little ridges lying across it
    vec2 dr = texture(uDetail, vec2(P.x*.92+P.z*.39, P.z*.92-P.x*.39)*vec2(.023,.11) + n1.b*.05, 1.6).rg - .5;
    vec2 dg = vec2(dr.x*.45*.92 - dr.y*1.2*.39, dr.x*.45*.39 + dr.y*1.2*.92);
    vec3 sG = s0.xyz*.5*mid + vec3(dg.x,0.,dg.y)*wide*1.5*worked + vec3(rip-.5,0.,(rip-.5)*1.6)*.55*wide*worked + vec3(n1.r-.5,0.,n1.g-.5)*-.55 - toDeep*.9*smoothstep(.75,.05,deep);
    if (near > .03) { vec4 s1 = flatScan(Q, qX, qY, 1.9, 4.); sG += vec3(s1.x*.79+s1.z*.61, 0., s1.z*.79-s1.x*.61)*.45*near; }
    alb = mix(alb*mix(1.,.72,smoothstep(-.35,0.,deep)), vec3(.585,.63,.69)*mix(.78,1.06,smoothstep(.25,.75, n1.b*.35+rip*.65))*mix(1.,s0.w,.3*mid), snow);
    cave = mix(cave,1.,snow);
    if (distance(P,uExit) < ${TRAIL + 2}.) { vec4 t = trodden(P.xz)*smoothstep(.4,.9,snow)*smoothstep(60.,30.,dist); sG -= vec3(t.x,0.,t.y); cave *= 1.-.55*t.z; sun *= 1.-t.w; }
    G = mix(G - RG, sG, snow);
  } else G -= RG;
  cast_ = max(cast_, (1.-snow)*smoothstep(-.55,0.,deep)*smoothstep(.0,.35, dot(toDeep,SUN))*line);
  // on rock the light follows the true slope, not the softened one
  vec3 B = normalize(mix(N, lit_, .8*steep*smoothstep(700.,250.,dist)*(1.-snow*.7)));
  G -= B*dot(G,B);
  vec3 n = normalize(B + G);

  float hs = distance(P, uFocus) < 40. ? heroShadow(vRel, .0012) : 1.;
  float shade = texture(uShade, P.xz/SZ+.5).r*step(max(abs(P.x),abs(P.z)),SZ*.5);
  sun *= 1.-.85*shade*remembered(dist)*smoothstep(.45,.7,n.y); ao *= (1.-.35*shade)*cave;
  sun *= cloudShade(P)*(1.-.75*cast_*(1.-snow));
  float cs = sun*hs;
  float nl = max(0., dot(n,SUN)); nl = mix(nl, nl*.75+.25*max(0.,dot(N,SUN)), snow);
  vec3 col = alb/PI*(SUNLIGHT*nl*cs + ambient(P, n, ao));
  vec3 H = normalize(SUN+V);
  col += snow*cs*SUNLIGHT*.05*pow(max(0.,dot(n,H)),24.);
  float glint = step(.9965, hash12(floor(P.xz*38.)))*snow*smoothstep(.7,.85,N.y)*near*pow(max(0.,dot(n,H)),60.);
  col += glint*SUNLIGHT*3.*cs;
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(alb/PI*SUNLIGHT*nl*cs, col));
#ifdef TALL
  gl_FragDepth = log2(max(0.,vAhead) + 1.)*${(1 / Math.log2(FAR_PLANE + 1)).toFixed(9)};
#endif
}`;
