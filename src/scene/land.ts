import type { GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import {
  bind, createMesh, createProgram, createTarget, fullscreen, FULLSCREEN, hdr, layers, photoTexture, texture2D, use,
} from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT, NOISE, PHOTO, CLOUDCOVER } from "../gfx/glsl";
import { FAR_N, SIZE, STRIP } from "../world/terrain";
import type { World } from "../world/load";
import { rng } from "../math/noise";
import type { Vec3 } from "../math/vec";
import type { Frustum } from "../gfx/gl";
import { MEADOW } from "./meadow";
import type { Chunk, Lay } from "../world/cliff";
import { Cliffs } from "./cliffs";

/** What a wall is made of, shared with the rocks that stand out of it. Needs uDetail and the position's screen derivatives gX, gY. */
export const LIMESTONE = `// noise laid out along a wall, never across the map: along z where it faces x, along x where it faces z.
// lod is that of one repeat per metre; plain lookups at a level are far cheaper than textureGrad
vec4 along(vec3 p, vec2 k, vec2 off, float wx, float lod){
  float l = lod + log2(max(k.x, k.y));
  vec4 a = vec4(0.), b = vec4(0.); // most of a wall faces one way and pays for one reading
  if (wx > 0.) a = textureLod(uDetail, p.zy*k+off, l);
  if (wx < 1.) b = textureLod(uDetail, p.xy*k+off, l);
  return mix(b, a, wx);
}
// weathered limestone: grey by patch and bed, ochre seeps, pale scars where a slab came off, dark water streaks under ledges, lichen
vec3 limestone(vec3 p, float bed, vec3 F){
  float lod = .5*log2(max(1e-6, .5*(dot(gX,gX) + dot(gY,gY)))) + 9.;
  float wx = smoothstep(.4,.6, abs(F.x)/max(1e-3, abs(F.x)+abs(F.z)));
  vec4 a = along(p, vec2(1./170.,1./110.), vec2(.17,.53), wx, lod), b = along(p, vec2(1./47.,1./33.), vec2(.61,.29), wx, lod);
  float layer = textureLod(uDetail, vec2(bed/61., .71), lod - 5.9).b;
  float upr = smoothstep(.74,.48,F.y); // on a slab these are contour lines
  vec3 c = mix(vec3(.175,.175,.173), vec3(.262,.251,.228), smoothstep(.36,.66, a.b*.45 + b.b*.25 + layer*.30));
  vec4 m = along(p, vec2(1./17.,1./12.), vec2(.4,.8), wx, lod); // the small patches: rust, scars, lichen
  float ochre = smoothstep(.52,.67, a.a*.12 + b.b*.38 + layer*.50)*(.35+.65*upr);
  c = mix(c, vec3(.250,.178,.100), ochre*.75);
  c = mix(c, vec3(.180,.095,.046), ochre*smoothstep(.55,.70, m.b)*.6);
  c = mix(c, vec3(.335,.300,.240), smoothstep(.63,.68, b.b*.55 + m.a*.10 + a.b*.45)*.8);
  float drop = fract(bed/23. + 1.3*a.b); // 1 just below the ledge the water comes off, gone further down
  float run = along(p, vec2(1./19.,1./280.), vec2(.05,.37), wx, lod).b*.82 + m.b*.18;
  c = mix(c, vec3(.042,.044,.047), smoothstep(.515,.595, run)*smoothstep(.40,.60,b.b)*smoothstep(.0,.6,drop)*smoothstep(1.,.95,drop)*upr*.66);
  c = mix(c, vec3(.110,.110,.082), smoothstep(.57,.72, 1.-m.b)*smoothstep(.45,.65,a.b)*.4);
  return c;
}`;

const GRID = 128;
const LEVELS = 11;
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
  // cliffs are seen at a graze: eight taps of anisotropy cost more here than they show
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 2);
  return t.color!;
};

export class Land {
  readonly maps: Record<string, UniformValue>;
  private terrain: Program;
  private grid: Mesh;
  /** the walls near the flight, carved from a volume; they arrive from the workers after everything else is built */
  private cliffs: Cliffs | null = null;

  constructor(private gl: GL, world: World, lay: Lay) {
    const t = world.terrain;
    const r32 = { internal: gl.R32F, format: gl.RED, type: gl.FLOAT, filter: gl.NEAREST };
    const uH = texture2D(gl, t.n, t.n, r32, t.h);
    const uFar = texture2D(gl, FAR_N, FAR_N, r32, t.far);
    const uStrip = texture2D(gl, STRIP.w, STRIP.d, r32, t.strip);
    const uDetail = detailTexture(gl);
    const bake = this.bake({ uH, uFar, uStrip }, t.n);
    const { photo, scans } = world;
    const uCarved = texture2D(gl, STRIP.w, STRIP.d, { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE }, lay.mask);
    this.maps = {
      uH, uFar, uStrip, uBake: bake[0]!, uFarBake: bake[1]!, uStripBake: bake[2]!, uDetail, uRock: rockTexture(gl), uSunH: this.sunHeight({ uH, uFar, uStrip }),
      uCarved, uPhoto: photoTexture(gl, photo.base), uPhotoS: photoTexture(gl, photo.strip), uPhotoF: photoTexture(gl, photo.far), uScan: layers(gl, scans),
    };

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
    this.terrain = createProgram(gl, "terrain", TERRAIN_VS, CLAY + TERRAIN_FS);
  }

  addCliffs(chunks: Chunk[]) {
    this.cliffs = new Cliffs(this.gl, chunks, CLAY + TERRAIN_FS);
  }

  /** Normals, sun shadow and sky visibility, marched once over the heightfield. */
  private bake(src: Record<string, Tex>, n: number): Tex[] {
    const gl = this.gl;
    const dummy = texture2D(gl, 1, 1, hdr(gl));
    const p = createProgram(gl, "bake", FULLSCREEN, `in vec2 uv; out vec4 o; uniform float uMode;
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
    gl.disable(gl.DEPTH_TEST);
    const out = [[n, n], [FAR_N, FAR_N], [STRIP.w, STRIP.d]].map(([w, d], i) => {
      const t = createTarget(gl, w!, d!, { ...hdr(gl), mips: true });
      bind(gl, t);
      use(gl, p, { ...src, uBake: dummy, uFarBake: dummy, uStripBake: dummy, uMode: i });
      fullscreen(gl);
      gl.bindTexture(gl.TEXTURE_2D, t.color!.tex);
      gl.generateMipmap(gl.TEXTURE_2D);
      return t.color!;
    });
    return out;
  }

  /** Lowest sunlit altitude above every point: what light shafts are marched against. */
  private sunHeight(src: Record<string, Tex>): Tex {
    const gl = this.gl;
    const dummy = texture2D(gl, 1, 1, hdr(gl));
    const p = createProgram(gl, "sunHeight", FULLSCREEN, `in vec2 uv; out vec4 o; ${ATMOS}${HEIGHT}
void main(){ vec2 p = (uv-.5)*SZ; vec2 sd = normalize(SUN.xz); float tn = SUN.y/length(SUN.xz), m = heightAt(p,false), t = 12.;
  for(int i=0;i<90;i++){ m = max(m, heightAt(p+sd*t,false)-t*tn); t += max(12., t*.045); } o = vec4(m,0.,0.,1.); }`);
    const t = createTarget(gl, 1024, 1024, hdr(gl));
    bind(gl, t);
    use(gl, p, { ...src, uBake: dummy, uFarBake: dummy, uStripBake: dummy });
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
      const c = 0.375 * 2 ** l;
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
    this.cliffs?.draw(frame, this.maps, cam, see);
  }
}

const CLAY = new URLSearchParams(location.search).has("clay") ? "#define CLAY\n" : "";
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
  gl_Position = logz(uVP*vec4(vRel,1.));
}`;

const TERRAIN_FS = `in vec3 vRel; in float vHole; uniform sampler2D uCarved;
#ifdef CARVED
in vec3 vCarved; in vec2 vLight;
vec3 carvedNormal(){ vec3 c = normalize(vCarved), f = normalize(cross(dFdx(vRel), dFdy(vRel))); return normalize(mix(c, dot(f,c) < 0. ? -f : f, .5)); }
#endif
 out vec4 o; uniform vec4 uLevel; uniform sampler2D uDetail, uShade, uRock; uniform highp sampler2DArray uScan; uniform vec3 uFocus;
uniform vec3 uExit; ${COMMON}${ATMOS}${HEIGHT}${PHOTO}${NOISE}${SHADOW}${CLOUDSHADE}
vec3 gX, gY; // screen derivatives of position, taken once
${MEADOW}
// scanned surface, triplanar: xyz = slope in world space, w = brightness around 1
vec4 scan(vec3 p, vec3 w, float size, float layer){
  float k = 1./size; p *= k; vec3 dx = gX*k, dy = gY*k; vec4 s = vec4(0.); vec3 t;
  if (w.x > .02) { t = textureGrad(uScan,vec3(p.z,-p.y,layer),vec2(dx.z,-dx.y),vec2(dy.z,-dy.y)).rgb; t.xy = t.xy*2.-1.; s += vec4(0.,t.y,t.x,t.z*2.)*w.x; }
  if (w.y > .02) { t = textureGrad(uScan,vec3(p.x,-p.z,layer),vec2(dx.x,-dx.z),vec2(dy.x,-dy.z)).rgb; t.xy = t.xy*2.-1.; s += vec4(t.x,0.,t.y,t.z*2.)*w.y; }
  if (w.z > .02) { t = textureGrad(uScan,vec3(p.x,-p.y,layer),vec2(dx.x,-dx.y),vec2(dy.x,-dy.y)).rgb; t.xy = t.xy*2.-1.; s += vec4(t.x,t.y,0.,t.z*2.)*w.z; }
  return s;
}
${LIMESTONE}
// the middle scale of a wall: ribs, gullies and hanging blocks taller than wide, with the shadows they throw on each other.
// xy = slope along the wall and up, z = how far out it stands, w = in the shadow of a neighbour
vec4 ribs(vec2 q, vec2 dx, vec2 dy, vec2 toSun){
  float lod = .5*log2(max(1e-6, .5*(dot(dx,dx) + dot(dy,dy)))) + log2(1024./26.) + 2.;
  const vec2 k = 1./vec2(26.,47.);
  vec4 t = textureGrad(uRock, q*k, dx*k, dy*k);
  // shadows are read coarse: the sharp steps between blocks would cast shards
  float h0 = textureLod(uRock, q*k, lod).b;
  float a = textureLod(uRock, (q+toSun*2.4)*k, lod).b - h0;
  return vec4(t.rg-.5, t.b, smoothstep(.0,.15, a-.05));
}
// fractured limestone, triplanar with flattened beds: xyz = slope in world space, h = height of the block face, c = joints
void stone(vec3 p, float bed, vec3 w, vec2 size, out vec3 G, out float h, out float c){
  G = vec3(0.); h = 0.; c = 0.;
  vec2 k = 1./size; vec3 dx = gX, dy = gY; vec4 t;
  if (w.x > .2) { t = textureGrad(uRock, vec2(p.z,bed)*k, vec2(dx.z,dx.y)*k, vec2(dy.z,dy.y)*k); G += vec3(0.,t.g-.5,t.r-.5)*w.x; h += t.b*w.x; c += t.a*w.x; }
  if (w.y > .2) { t = textureGrad(uRock, p.xz*k, dx.xz*k, dy.xz*k); G += vec3(t.r-.5,0.,t.g-.5)*w.y; h += t.b*w.y; c += t.a*w.y; }
  if (w.z > .2) { t = textureGrad(uRock, vec2(p.x,bed)*k, vec2(dx.x,dx.y)*k, vec2(dy.x,dy.y)*k); G += vec3(t.r-.5,t.g-.5,0.)*w.z; h += t.b*w.z; c += t.a*w.z; }
  float sum = dot(w, step(vec3(.2), w)); h /= sum; c /= sum; G /= sum;
}
void main(){
  gX = dFdx(vRel); gY = dFdy(vRel);
  if (vHole < ${(GRID / 4 - 2).toFixed(1)}) discard;
  vec3 P = vRel + uCam;
#ifndef CARVED
  if (inStrip(P.xz) > 0. && texture(uCarved, (P.xz-ST.xy)/ST.zw, -9.).r > .5) discard; // a carved wall stands here instead
#endif
  float dist = length(vRel); vec3 V = -vRel/dist;
  vec3 N; float sun, ao; surface(P.xz, N, sun, ao);
  // a wall is only a few samples wide from above: read it coarser, or their columns show as stripes
  float cliff = smoothstep(.72,.45,N.y)*(1.-inStrip(P.xz)*.6);
  if (cliff > 0. && farMix(P.xz) <= 0.) { vec4 c = textureLod(uBake, P.xz/SZ+.5, 2.6); N = normalize(mix(N, vec3(c.x, sqrt(max(.01,1.-dot(c.xy,c.xy))), c.y), cliff)); sun = mix(sun, c.z, cliff); ao = mix(ao, c.w, cliff); }
  // project along the slope of the heights themselves, which the bake holds sample by sample at its finest level:
  // the filtered normal is too soft at a cliff and smears the texture down it, drawn triangles show as pyramids
  vec3 F = N;
  if (dist < 2500.) {
    float k = inStrip(P.xz);
    vec2 f = textureLod(uBake, P.xz/SZ+.5, 0.).xy;
    if (k > 0.) f = mix(f, textureLod(uStripBake, (P.xz-ST.xy)/ST.zw, 0.).xy, k);
    F = normalize(vec3(f.x, sqrt(max(.01,1.-dot(f,f))), f.y));
    F = normalize(mix(F, N, smoothstep(900.,2500.,dist)));
  }
  // at the crest and foot of a wall one sample of the map calls it half flat while what is drawn hangs: believe the drawing.
  // Otherwise the photograph's turf runs down the face and the rock is projected from above
  vec3 drawn = normalize(cross(gX, gY)); if (drawn.y < 0.) drawn = -drawn;
  // Only the steepness is taken from the triangle: which way the wall faces, and its light, stay smooth, or every facet shows
  vec3 lit_ = F;
  float upright = mix(F.y, drawn.y, smoothstep(.72,.45,drawn.y)*smoothstep(.05,.30,F.y-drawn.y)*smoothstep(600.,300.,dist)); // further off, the photograph's snow and gullies say more than one facet
  F = vec3(normalize(F.xz + drawn.xz*.15 + 1e-4)*sqrt(max(0.,1.-upright*upright)), upright).xzy;
#ifdef CARVED
  float mapped = lit_.y; // what the map makes of the place: under a wall that leans, the photograph shows the wall
  { vec3 c = carvedNormal(); float k = smoothstep(.86,.72,min(N.y,c.y)); N = F = lit_ = normalize(mix(N, c, k)); drawn = N; sun = mix(sun, vLight.x, k); ao = mix(ao, .8, k)*mix(.25,1.,vLight.y); }
#endif
  vec3 w = pow(abs(F), vec3(6.)); w /= w.x+w.y+w.z; w = max(w-.1,0.); w /= w.x+w.y+w.z;
  float near = exp(-dist/45.), mid = exp(-dist/320.), wide = exp(-dist/2600.);
  // a second, rotated reading at an odd scale hides the tile
  vec3 Q = vec3(P.x*.79-P.z*.61, P.y+P.x*.13, P.x*.61+P.z*.79);
  float steep = smoothstep(.80,.56,F.y);
  vec4 n0 = texture(uDetail,P.xz/310.), n1 = texture(uDetail,P.xz/47.), n2 = texture(uDetail,P.xz/7.3);
  { vec4 a = texture(uDetail,Q.xz/2300.), b = texture(uDetail,Q.xz/710.+.4); float f = smoothstep(900.,4500.,dist); n0 = mix(n0, a, f*.7); n1 = mix(n1, mix(b,vec4(.5),.4), f); n2 = mix(n2, vec4(.5), f); }

  // colour: the photograph, except on walls it only grazed; there its average tints the scanned rock
  vec3 flat_ = photo(P.xz, -.5), soft = photo(P.xz, 5.);
  flat_ = vec3(min(flat_.r,flat_.g*1.07), flat_.g, min(flat_.b,flat_.g*.93)); soft = vec3(min(soft.r,soft.g*1.07), soft.g, min(soft.b,soft.g*.93)); // no violet left from lifted shadows
  float gray = dot(soft, vec3(.3,.55,.15));
  vec3 wall = mix(vec3(.202,.197,.184), soft*vec3(1.01,1.,.92)*(.21/max(.05,gray)), .45);
  // beds bend slowly, and along the wall itself: noise laid out on the map would smear down a cliff into zigzags
  float bed = P.y + .16*P.x - .09*P.z + 14.*(textureLod(uDetail, vec2((P.x+P.z)/520., P.y/430.), 4.).b-.5);
  // close by, a wall's colour is all rock: the photograph saw it edge on and only lends how light this side of the valley is
  if (steep > 0. && dist < 800.) {
    float tone = clamp(gray/.12, .85, 1.15);
    wall = mix(limestone(P, bed, F)*tone, wall, smoothstep(350.,800.,dist));
  }
#ifdef CARVED
  wall *= mix(.34, 1.12, vLight.y); // dirt and damp gather in corners
#endif
  float lum = dot(flat_, vec3(.3,.55,.15));
  // shadows the camera caught are not paint: lift them towards the colour around
  vec3 open = mix(flat_, soft*clamp(lum/max(.02,gray), .55, 1.), smoothstep(.075,.02,lum)*.85); open = max(open, vec3(.035,.038,.034));
  float leaf = smoothstep(1.02,1.3, open.g/max(.01,max(open.r,open.b))); open = mix(open, dot(open,vec3(.3,.55,.15))*vec3(1.02,1.12,.62), leaf*.55);
  vec3 alb = mix(open*.62, wall, steep);
  float green = smoothstep(.02,.10, (flat_.g-max(flat_.r,flat_.b)*1.02)/max(.03,lum))*(1.-steep);
  float forest = green*smoothstep(.085,.045,lum);
  float white = smoothstep(.38,.60,lum)*smoothstep(.35,.12,(max(flat_.r,flat_.b)-min(flat_.r,flat_.b))/max(.05,lum))*(1.-steep)*mix(smoothstep(.2,.5,abs(normalize(cross(gX, gY)).y)), 1., smoothstep(300.,700.,dist));
#ifdef CARVED
  white *= smoothstep(.35,.7,mapped);
#endif
  white *= smoothstep(150.,450.,P.y); // in the valley what is pale is road and gravel, not snow

  // relief and grain from the scans
  vec4 r0 = scan(Q, w, 58., 0.), r1 = vec4(0.,0.,0.,1.), r2 = r1, g0 = r1, g1 = r1;
  if (wide > .03) r1 = scan(P, w, 13., 0.);
  if (mid > .03 && F.y > .6) r2 = scan(Q, w, 3.7, 1.); // on walls the fractured stone below does this job
  float bare = max(steep, (1.-green)*.75);
  if (mid > .03 && steep < .98) g0 = scan(P, w, 5.1, green > .5 ? 3. : 2.);
  if (near > .03 && steep < .98) g1 = scan(Q, w, 1.3, green > .5 ? 3. : 2.);
  float grain = mix(1., r0.w, .75*bare) * mix(1., r1.w, .75*bare*wide) * mix(1., r2.w, .65*bare*mid) * mix(1., g0.w, .6*(1.-steep)*mid) * mix(1., g1.w, .6*(1.-steep)*near);
  vec3 G = (r0.xyz*.55 + r1.xyz*.70*wide + r2.xyz*.6*mid)*bare + (g0.xyz*.45*mid + g1.xyz*.5*near)*(1.-steep);
  // the photograph's own contrast is relief too: dark side of every ledge
  alb *= mix(clamp(grain, .25, 1.9), 1., .55*steep*smoothstep(50.,140.,dist)); // further off, walls live on their own grain: the scans boil there

  // the rock itself: beds that dip a little, ledges on them, joints and broken blocks across
  float rocky = smoothstep(.84,.62,F.y)*(1.-green*.8), far_ = smoothstep(1000.,400.,dist), ledge = 0., under = 0., bumpUp = 0., blockH = .5;
  vec3 RG = vec3(0.);
  if (rocky*far_ > .06) {
    vec3 g1_, g2_; float h1, h2, c1, c2;
    stone(P, bed, w, vec2(34.,19.), g1_, h1, c1);
    float m2 = smoothstep(340.,90.,dist); // small blocks further out only weave a pattern
    g2_ = vec3(0.); h2 = h1; c2 = 1.;
    if (m2 > 0.) stone(Q, bed*1.13, w, vec2(8.3,5.4), g2_, h2, c2);
    // shelves: a lit, snow-holding top over a shadowed overhang, broken into lengths
    float t = bed/6.4 + .45*(h1-.5), L = fract(t), aa = clamp((abs(dot(gX, vec3(.16,1.,-.09))) + abs(dot(gY, vec3(.16,1.,-.09))))/6.4, .01, .5);
    float keep = smoothstep(.40,.58, textureLod(uDetail, vec2((P.x+P.z)/19., floor(t)*.137), 1.5).b)*smoothstep(.45,.2,aa)*smoothstep(.72,.48,F.y); // on gentle ground a bed is a contour line, not a shelf
    ledge = smoothstep(0.,.02+aa,L)*smoothstep(.20+aa,.08,L)*keep;
    under = smoothstep(.70,.99,L)*smoothstep(1.,.99-aa,L)*keep;
    float wally = smoothstep(.78,.50,F.y);
    float tone = textureLod(uDetail, vec2(bed/47., (P.x-P.z)/1400.), 1.5).b, thin = textureLod(uDetail, vec2(bed/11.+.3, (P.x+P.z)/600.), 1.5).b;
    blockH = mix(h1, h2, .4*m2);
    float shade_ = mix(1., mix(.55,1.45,smoothstep(.22,.82,h1)), .75) * mix(1., mix(.65,1.35,smoothstep(.22,.82,h2)), .7*m2)
      * mix(.86,1.,smoothstep(.6,1.,c1)) * mix(1., mix(.80,1.,smoothstep(.55,1.,c2)), m2)
      * mix(1., mix(.72,1.28,smoothstep(.3,.7,tone)) * mix(.85,1.15,smoothstep(.35,.65,thin)), wally) * (1.-.45*under) * (1.+.2*ledge); // bed colours only where beds crop out: on gentle ground they are contour lines
    float amt = max(0., rocky*far_-.06)/.94; // starts from nothing where the branch does
    alb *= mix(1., shade_, amt);
    RG = (g1_*1.5 + g2_*1.3*m2 + vec3(0., under*.9 - ledge*1.3, 0.))*amt;
    bumpUp = normalize(F - RG).y - F.y;
    if (near > .03) { vec4 r3 = scan(P, w, 1.6, 1.); alb *= mix(1., clamp(r3.w,.4,1.7), .7*near*rocky); RG -= r3.xyz*.6*near*rocky; }
  }
  float cast_ = 0.;
  float tall = steep*smoothstep(.74,.50,F.y)*smoothstep(280.,140.,dist);
  if (tall > 0.) {
    vec2 h = normalize(F.xz + 1e-4);
    float wx = smoothstep(.4,.6, abs(h.x)/(abs(h.x)+abs(h.y))), facing = max(.3, dot(h, SUN.xz)/length(vec2(1.,SUN.y)));
    vec4 a = wx > 0. ? ribs(P.zy, gX.zy, gY.zy, SUN.zy/facing) : vec4(0.), b = wx < 1. ? ribs(P.xy+17., gX.xy, gY.xy, SUN.xy/facing) : vec4(0.);
    vec3 lean_ = vec3(b.x*(1.-wx), a.y*wx + b.y*(1.-wx), a.x*wx);
    RG += lean_*.9*tall;
    float out_ = a.z*wx + b.z*(1.-wx);
    alb *= mix(1., mix(.92,1.12,smoothstep(.2,.8,out_)), tall);
    cast_ = (a.w*wx + b.w*(1.-wx))*tall;
  }
  // autumn: grass has gone tawny up high
  float alt = P.y + 260.*(n0.b-.5) + 70.*(n1.b-.5);
  alb = mix(alb, dot(alb,vec3(.3,.6,.1))*vec3(1.42,1.05,.52), green*(1.-forest)*smoothstep(450.,1100.,alt)*.75);
  alb = mix(alb, alb*vec3(1.15,1.25,1.0), forest);
  alb = meadowGround(alb, P.xz, green*(1.-forest)*smoothstep(.62,.85,N.y), smoothstep(.9,.97,N.y)*smoothstep(330.,230.,P.y), dist, n0.b, n1.b, n2.b);

  // fresh snow: lies on ledges, thins out downhill, blown off what faces the wind
  float line = smoothstep(1050., 2050., alt);
  float lit = clamp(lum/max(.03,gray)-1., -.7, .7); // ledges, gullies and slabs as the camera saw them
  float lean = dot(N.xz, normalize(vec2(1.,-.35)));
  // a sheer wall is one or two samples wide on the map, so a sample can call it flat: what is drawn there knows better
  float face = drawn.y;
  float hold = min(F.y, mix(face + .06, 1., smoothstep(300.,700.,dist))) + (ledge*.34*smoothstep(.44,.60,n2.b) + clamp(bumpUp,-.4,.4)*.22 + (blockH-.5)*.16)*rocky - .06*lean - .34*abs(lit) + .10*lit + .30*(n1.b-.5) + .22*(n2.b-.5) + .20*(1.-r0.w)*bare + .20*(1.-r1.w)*bare*wide + .16*(1.-r2.w)*mid + .12*(1.-g0.w)*mid;
  hold += .3*smoothstep(3.,.6,uExit.y-P.y)*smoothstep(40.,12.,distance(P,uExit))*smoothstep(.45,.75,F.y); // rime over the lip, not on the flanks below it
  float edge = mix(1.04, .70, line);
  float snow = smoothstep(edge-.05, edge+.07, hold)*smoothstep(0.,.12,line);
  snow = max(snow*(1.-.6*forest), white);
  vec4 s0 = snow > 0. ? scan(P, w, 9., 4.) : vec4(0.,0.,0.,1.), s1 = snow > 0. && near > .03 ? scan(Q, w, 1.9, 4.) : vec4(0.,0.,0.,1.);
  float rip = texture(uDetail, vec2(P.x*.9+P.z*.42+P.y*.7, P.z*.9-P.x*.42+P.y*.5)*vec2(.035,.16) + n2.b*.12).b; // wind crust
  vec3 sn = vec3(.60,.64,.69)*mix(.86,1.06,clamp(n1.b*.5+rip*.5,0.,1.))*mix(1.,s0.w,.35*mid);
  alb = mix(alb, sn, snow);
  // wind works the snow into long drifts and sharp little ridges lying across it
  vec2 dr = texture(uDetail, vec2(P.x*.92+P.z*.39, P.z*.92-P.x*.39)*vec2(.023,.11) + n1.b*.05, 1.6).rg - .5;
  vec2 dg = vec2(dr.x*.45*.92 - dr.y*1.2*.39, dr.x*.45*.39 + dr.y*1.2*.92);
  G = mix(G - RG*(1.-snow), s0.xyz*.55*mid + s1.xyz*.5*near + vec3(dg.x,0.,dg.y)*wide*.7 + vec3(rip-.5,0.,(rip-.5)*1.6)*.3*wide - RG*.18, snow);
  // on rock the light follows the true slope, not the softened one
  vec3 B = normalize(mix(N, lit_, .8*steep*smoothstep(700.,250.,dist)*(1.-snow*.7)));
  G -= B*dot(G,B);
  vec3 n = normalize(B + G);

  float hs = distance(P, uFocus) < 40. ? heroShadow(vRel, .0012) : 1.;
  float shade = texture(uShade, P.xz/SZ+.5).r*step(max(abs(P.x),abs(P.z)),SZ*.5);
  sun *= 1.-.85*shade*smoothstep(.45,.7,n.y); ao *= 1.-.35*shade;
  sun *= cloudShade(P)*(1.-.3*cast_*(1.-snow));
  ao *= mix(1., clamp(.55+.45*r1.w,.5,1.05), bare*wide*(1.-snow));
  float cs = sun*hs;
  float nl = max(0., dot(n,SUN)); nl = mix(nl, nl*.75+.25*max(0.,dot(N,SUN)), snow);
  float up = .5+.5*n.y;
  vec3 amb = SKYLIGHT*ao*mix(.35,1.,up) + SUNLIGHT*.085*ao*(1.-up*.6)*mix(vec3(.75,.7,.55), vec3(1.), line);
  vec3 col = alb/PI*(SUNLIGHT*nl*cs + amb*PI*.45);
  vec3 H = normalize(SUN+V);
  col += snow*cs*SUNLIGHT*.05*pow(max(0.,dot(n,H)),24.);
  float glint = step(.9965, hash12(floor(P.xz*38.)))*snow*smoothstep(.7,.85,N.y)*near*pow(max(0.,dot(normalize(n+.35*s1.xyz),H)),60.);
  col += glint*SUNLIGHT*3.*cs;
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(alb/PI*SUNLIGHT*nl*cs, col));
//CLAY
#ifdef CLAY
#ifdef CARVED
  { vec3 c = carvedNormal(); o = vec4(vec3(.22,.21,.2)/PI*(SUNLIGHT*max(0.,dot(c,SUN))*vLight.x + SKYLIGHT*PI*.45*mix(.25,1.,vLight.y)*(.5+.5*c.y))*mix(.5,1.,vLight.y), .5); }
#else
  o = vec4(vec3(.05,.12,.25)*(.5+n.y), .5);
#endif
#endif
}`;
