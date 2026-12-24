// Pictures packed into blocks of 4x4 pixels by the graphics card itself, while the page loads: a quarter to an eighth of the memory,
// and quicker to read. The mips are made first, in linear light, as they always were; every level is then packed on its own.
// A fragment is a block: its bits go into an integer target, from there into a buffer, from there into the packed texture.
import type { GL, Tex } from "./gl";
import { filtered, FULLSCREEN, fullscreen, keptProgram, use } from "./gl";

/** colour: a photograph. fine: one that is seen from close by and may cost twice as much. pair: two numbers from -1 to 1 that have nothing to do with each other. one: a single number from 0 to 1. */
type Kind = "colour" | "fine" | "pair" | "one";
interface Way {
  internal: number;
  /** bytes in a block */
  bytes: 8 | 16;
  code: string;
}

/** `?pack=bc1|etc|none` tries the ways this computer would not choose by itself */
const asked = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("pack");

/** Firefox keeps RGTC in single pictures only, not in layers, and says so only when asked to make one. */
const layered = new WeakMap<GL, boolean>();
const takesLayers = (gl: GL, internal: number): boolean => {
  const known = layered.get(gl);
  if (known !== undefined) return known;
  while (gl.getError() !== gl.NO_ERROR && !gl.isContextLost());
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, internal, 4, 4, 2);
  const yes = gl.getError() === gl.NO_ERROR;
  gl.deleteTexture(t);
  layered.set(gl, yes);
  return yes;
};

/** How this card can keep such a picture, or null. */
const wayFor = (gl: GL, kind: Kind): Way | null => {
  if (asked === "none") return null;
  if (asked !== "etc") {
    if (kind === "one") {
      const x = gl.getExtension("EXT_texture_compression_rgtc");
      return x && { internal: x.COMPRESSED_RED_RGTC1_EXT, bytes: 8, code: BC4 };
    } else if (kind === "pair") {
      const x = gl.getExtension("EXT_texture_compression_rgtc");
      if (x && takesLayers(gl, x.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT)) return { internal: x.COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT, bytes: 16, code: BC5 };
    } else {
      const y = kind === "fine" && asked !== "bc1" && gl.getExtension("EXT_texture_compression_bptc");
      if (y) return { internal: y.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT, bytes: 16, code: BC7 };
      const x = gl.getExtension("WEBGL_compressed_texture_s3tc_srgb");
      if (x) return { internal: x.COMPRESSED_SRGB_S3TC_DXT1_EXT, bytes: 8, code: BC1 };
    }
  }
  const x = gl.getExtension("WEBGL_compressed_texture_etc");
  if (!x || kind === "one") return null; // a single number is small enough as it is
  return kind === "pair" ? { internal: x.COMPRESSED_SIGNED_RG11_EAC, bytes: 16, code: EAC } : { internal: x.COMPRESSED_SRGB8_ETC2, bytes: 8, code: ETC2 };
};

const READ = `uniform highp sampler2D uSrc; uniform int uFrom, uPart; out uvec4 o;
vec4 texel(int i){ return texelFetch(uSrc, min(ivec2(gl_FragCoord.xy)*4 + ivec2(i&3,i>>2), textureSize(uSrc,uFrom)-1), uFrom); }
`;
const READ_COLOUR = `${READ}
vec3 px[16];
// the card turns these numbers back into light with the same curve
float curve(float c){ return c <= .0031308 ? c*12.92 : 1.055*pow(c,1./2.4)-.055; }
vec3 mean = vec3(0.);
void load(){ for(int i=0;i<16;i++){ vec3 c = texel(i).rgb; px[i] = vec3(curve(c.r),curve(c.g),curve(c.b)); mean += px[i]/16.; } }
// where the longest way through the block's colours begins and ends
void ends(out vec3 lo, out vec3 hi){
  vec3 a = vec3(1.), b = vec3(0.); mat3 C = mat3(0.);
  for(int i=0;i<16;i++){ vec3 d = px[i]-mean; a = min(a,px[i]); b = max(b,px[i]); C += outerProduct(d,d); }
  vec3 axis = b-a+1e-5; for(int i=0;i<6;i++){ axis = C*axis; axis /= max(1e-12,max(abs(axis.x),max(abs(axis.y),abs(axis.z)))); }
  lo = hi = mean; float l = length(axis); if (l < 1e-6) return;
  axis /= l; float s = 1e9, t = -1e9; for(int i=0;i<16;i++){ float d = dot(px[i]-mean,axis); s = min(s,d); t = max(t,d); }
  lo += axis*s; hi += axis*t;
}
`;
const READ_PAIR = `${READ}
float px[16];
// uPart 0: the slope as it is. 1: light and sky, 0..1 spread over the whole range
void load(int c){ for(int i=0;i<16;i++){ vec4 t = texel(i); float v = uPart == 0 ? t[c] : t[2+c]*2.-1.; px[i] = clamp(v,-1.,1.); } }
`;

/** Two ends in 5:6:5 bits and two colours between them. Ends from the longest way through the block's colours, then fitted to the choice made. */
const BC1 = `${READ_COLOUR}
const vec3 Q = vec3(31.,63.,31.);
uint word(vec3 q){ uvec3 u = uvec3(q+.5); return u.r<<11 | u.g<<5 | u.b; }
vec3 wide(vec3 q){ uvec3 u = uvec3(q+.5); return vec3(u.r<<3|u.r>>2, u.g<<2|u.g>>4, u.b<<3|u.b>>2)/255.; }
float best = 1e9; vec3 A, B; uint bits;
// what the two ends give, kept if it is the closest so far; share[] = how much of the first end each pixel took
float share[16];
void attempt(vec3 a, vec3 b){
  a = floor(clamp(a,0.,1.)*Q+.5); b = floor(clamp(b,0.,1.)*Q+.5);
  vec3 c0 = wide(a), c1 = wide(b), d = c0-c1; float dd = dot(d,d), err = 0.; uint w = 0u; float s[16];
  for(int i=0;i<16;i++){
    float t = dd > 0. ? clamp(floor(dot(px[i]-c1,d)/dd*3.+.5),0.,3.) : 3.; s[i] = t/3.;
    vec3 e = px[i]-c1-d*s[i]; err += dot(e,e);
    w |= (t > 2.5 ? 0u : t > 1.5 ? 2u : t > .5 ? 3u : 1u) << uint(2*i);
  }
  if (err < best) { best = err; A = a; B = b; bits = w; share = s; }
}
void main(){
  load();
  vec3 lo, hi; ends(lo, hi); attempt(hi-(hi-lo)/32., lo+(hi-lo)/32.); attempt(mean, mean);
  // the least squares ends for the choice made, twice
  for(int k=0;k<3;k++){
    float aa = 0., ab = 0., bb = 0.; vec3 ax = vec3(0.), bx = vec3(0.);
    for(int i=0;i<16;i++){ float s = share[i], r = 1.-s; aa += s*s; ab += s*r; bb += r*r; ax += s*px[i]; bx += r*px[i]; }
    float det = aa*bb-ab*ab; if (abs(det) < 1e-4) break;
    attempt((ax*bb-bx*ab)/det, (bx*aa-ax*ab)/det);
  }
  // a block of nearly one colour lies between the steps: put one end on each side of it
  vec3 f = floor(mean*Q), c = min(f+1.,Q);
  attempt(c/Q, f/Q); attempt(vec3(c.r,f.g,c.b)/Q, vec3(f.r,c.g,f.b)/Q); attempt(vec3(c.rg,f.b)/Q, vec3(f.rg,c.b)/Q); attempt(vec3(f.r,c.gb)/Q, vec3(c.r,f.gb)/Q);
  uint a = word(A), b = word(B);
  if (a < b) { uint t = a; a = b; b = t; bits ^= 0x55555555u; } // the first must be the greater, or the block means something else
  if (a == b) bits = 0u;
  o = uvec4(a, b, bits&0xffffu, bits>>16);
}`;

/** One line through the colours as well, but its ends have eight bits and there are sixteen steps between them (BC7's mode 6). Twice the size. */
const BC7 = `${READ_COLOUR}
const int STEP[16] = int[16](0,4,9,13,17,21,26,30,34,38,43,47,51,55,60,64);
float best = 1e9; ivec3 A, B; int at[16];
// an end's three numbers share their lowest bit: the one that suits them better
ivec3 end(vec3 c){ c = clamp(c,0.,1.)*255.; vec3 e = clamp(floor(c*.5+.5),0.,127.)*2., f = clamp(floor(c*.5),0.,127.)*2.+1.; vec3 p = e-c, q = f-c; return ivec3(dot(p,p) <= dot(q,q) ? e : f); }
void attempt(vec3 a, vec3 b){
  ivec3 u = end(a), v = end(b); vec3 c = vec3(u), d = vec3(v-u); float dd = dot(d,d), err = 0.; int k[16];
  for(int i=0;i<16;i++){
    vec3 p = px[i]*255.; int s = dd > 0. ? int(clamp(floor(dot(p-c,d)/dd*15.+.5),0.,15.)) : 0;
    vec3 e = vec3(((64-STEP[s])*u + STEP[s]*v + 32)>>6)-p; err += dot(e,e); k[i] = s;
  }
  if (err < best) { best = err; A = u; B = v; at = k; }
}
void main(){
  load(); vec3 lo, hi; ends(lo, hi); attempt(lo, hi);
  for(int n=0;n<2;n++){
    float aa = 0., ab = 0., bb = 0.; vec3 ax = vec3(0.), bx = vec3(0.);
    for(int i=0;i<16;i++){ float r = float(STEP[at[i]])/64., s = 1.-r; aa += s*s; ab += s*r; bb += r*r; ax += s*px[i]; bx += r*px[i]; }
    float det = aa*bb-ab*ab; if (abs(det) < 1e-4) break;
    attempt((ax*bb-bx*ab)/det, (bx*aa-ax*ab)/det);
  }
  if (at[0] > 7) { ivec3 t = A; A = B; B = t; for(int i=0;i<16;i++) at[i] = 15-at[i]; } // the first pixel's top bit is not written: it must be 0
  uvec3 a = uvec3(A), b = uvec3(B), p = a>>1, q = b>>1;
  o = uvec4(64u | p.r<<7 | q.r<<14 | p.g<<21 | q.g<<28, q.g>>4 | p.b<<3 | q.b<<10 | 127u<<17 | 127u<<24 | a.r<<31, b.r&1u, 0u);
  for(int i=0;i<8;i++){ o.z |= uint(at[i])<<uint(i == 0 ? 1 : 4*i); o.w |= uint(at[i+8])<<uint(4*i); }
}`;

/** Six steps between two ends for the sixteen numbers in px, which count from `low` to `top` in whole steps. */
const STEPS = (low: string, top: string) => `
uvec2 steps(){
  float lo = 1., hi = -1.; for(int i=0;i<16;i++){ lo = min(lo,px[i]); hi = max(hi,px[i]); }
  float a = min(${top},ceil(hi*${top}-.02)), b = max(${low},floor(lo*${top}+.02)); if (a <= b) { if (a < ${top}) a = b+1.; else b = a-1.; }
  uvec2 w = uvec2(uint(int(a)&255) | uint(int(b)&255)<<8, 0u);
  for(int i=0;i<16;i++){
    int s = int(floor((a-px[i]*${top})/(a-b)*7.+.5)); uint k = s <= 0 ? 0u : s >= 7 ? 1u : uint(s+1); int at = 16+3*i;
    if (at < 32) w.x |= k<<uint(at); if (at > 29) w.y |= at < 32 ? k>>uint(32-at) : k<<uint(at-32);
  }
  return w;
}`;
/** Two numbers a pixel, each with its own ends. On smooth ground the ends are one step of 127 apart: finer than eight bits. */
const BC5 = `${READ_PAIR}${STEPS("-127.", "127.")}
void main(){ load(0); uvec2 a = steps(); load(1); o = uvec4(a, steps()); }`;
/** One number a pixel, in half a byte. */
const BC4 = `${READ}
float px[16];${STEPS("0.", "255.")}
void main(){ for(int i=0;i<16;i++) px[i] = texel(i).r; uvec2 w = steps(); o = uvec4(w.x&0xffffu, w.x>>16, w.y&0xffffu, w.y>>16); }`;

/** For cards without the two above (many phones, small ARM laptops). Two halves, each one colour made lighter or darker in four steps. */
const ETC2 = `${READ_COLOUR}
const ivec2 TABLE[8] = ivec2[8](ivec2(2,8),ivec2(5,17),ivec2(9,29),ivec2(13,42),ivec2(18,60),ivec2(24,80),ivec2(33,106),ivec2(47,183));
float err; uint table, low;
// one half around a base colour (0..255): flip says how the block is cut, side which half
void shade(vec3 base, int flip, int side){
  err = 1e9;
  for(int t=0;t<8;t++){
    float e = 0.; uint w = 0u; vec4 m = vec4(TABLE[t].x,TABLE[t].y,-TABLE[t].x,-TABLE[t].y);
    for(int i=0;i<16;i++){
      int x = i&3, y = i>>2; if ((flip == 1 ? y : x)/2 != side) continue;
      float near = 1e9; uint k = 0u;
      for(int j=0;j<4;j++){ vec3 d = px[i]*255.-clamp(base+m[j],0.,255.); float q = dot(d,d); if (q < near) { near = q; k = uint(j); } }
      e += near; int at = x*4+y; w |= (k&1u)<<uint(at) | (k>>1)<<uint(at+16);
    }
    if (e < err) { err = e; table = uint(t); low = w; }
  }
}
uint two(uint b){ return (b>>24&255u) | (b>>16&255u)<<8; } // the greatest byte lies first
void main(){
  load(); float best = 1e9; uint hi = 0u, lo = 0u;
  for(int flip=0;flip<2;flip++){
    vec3 a = vec3(0.), b = vec3(0.);
    for(int i=0;i<16;i++) if ((flip == 1 ? i>>2 : i&3) < 2) a += px[i]/8.; else b += px[i]/8.;
    ivec3 A = ivec3(a*31.+.5), B = ivec3(b*31.+.5), D = B-A; uint w = uint(flip);
    bool close_ = all(greaterThanEqual(D,ivec3(-4))) && all(lessThanEqual(D,ivec3(3)));
    if (close_) { uvec3 u = uvec3(A), d = uvec3(D&7); w |= 2u | u.r<<27 | d.r<<24 | u.g<<19 | d.g<<16 | u.b<<11 | d.b<<8; A = A<<3|A>>2; B = B<<3|B>>2; }
    else { A = ivec3(a*15.+.5); B = ivec3(b*15.+.5); uvec3 u = uvec3(A), v = uvec3(B); w |= u.r<<28 | v.r<<24 | u.g<<20 | v.g<<16 | u.b<<12 | v.b<<8; A *= 17; B *= 17; }
    shade(vec3(A), flip, 0); float e = err; w |= table<<5; uint l = low;
    shade(vec3(B), flip, 1); e += err; w |= table<<2; l |= low;
    if (e < best) { best = e; hi = w; lo = l; }
  }
  o = uvec4(two(hi), two(hi<<16), two(lo), two(lo<<16));
}`;

/** The same for two numbers of eleven bits: a base, and one of sixteen ladders of eight steps, stretched. */
const EAC = `${READ_PAIR}
const ivec4 DOWN[16] = ivec4[16](ivec4(3,6,9,15),ivec4(3,7,10,13),ivec4(2,5,8,13),ivec4(2,4,6,13),ivec4(3,6,8,12),ivec4(3,7,9,11),ivec4(4,7,8,11),ivec4(3,5,8,11),
  ivec4(2,6,8,10),ivec4(2,5,8,10),ivec4(2,4,8,10),ivec4(2,5,7,10),ivec4(3,4,7,10),ivec4(1,2,3,10),ivec4(4,6,8,9),ivec4(3,5,7,9)); // going up every step is one shorter
uint swap(uint b){ return b>>24 | (b>>8&0xff00u) | (b<<8&0xff0000u) | b<<24; }
uvec2 half_(int c){
  load(c); float lo = 1023., hi = -1023.; for(int i=0;i<16;i++){ px[i] *= 1023.; lo = min(lo,px[i]); hi = max(hi,px[i]); }
  float best = 1e9; uvec2 w = uvec2(0u);
  for(int t=0;t<16;t++) for(int r=0;r<2;r++){
    float span = float(2*DOWN[t].w-1); int mul = min(15, int((hi-lo)/span/8.)+r);
    float step_ = mul == 0 ? 1. : float(mul*8); int base = clamp(int(floor(((lo+hi)*.5+step_*.5)/8.+.5)),-127,127);
    float e = 0.; uvec2 u = uvec2(uint(base&255)<<24 | uint(mul)<<20 | uint(t)<<16, 0u);
    for(int i=0;i<16;i++){
      float near = 1e9; uint k = 0u;
      for(int j=0;j<8;j++){ int m = j < 4 ? -DOWN[t][j] : DOWN[t][j-4]-1; float d = abs(px[i]-clamp(float(base*8)+float(m)*step_,-1023.,1023.)); if (d < near) { near = d; k = uint(j); } }
      e += near*near; int at = 45-3*((i&3)*4+(i>>2)); // columns first, from the top bit down
      if (at >= 32) u.x |= k<<uint(at-32); else { u.y |= k<<uint(at); if (at > 29) u.x |= k>>uint(32-at); }
    }
    if (e < best) { best = e; w = u; }
  }
  return uvec2(swap(w.x), swap(w.y));
}
void main(){ o = uvec4(half_(0), half_(1)); }`;

/** Has the driver begin on all it takes to pack, well before the pictures are here. */
export const warmPackers = (gl: GL) => {
  for (const kind of ["colour", "fine", "pair", "one"] as const) {
    const way = wayFor(gl, kind);
    if (way) keptProgram(gl, "pack", FULLSCREEN, way.code);
  }
};
/** Works through one picture level by level; everything it needs on the way is thrown away by done(). */
const packer = (gl: GL, way: Way, w: number, h: number) => {
  const p = keptProgram(gl, "pack", FULLSCREEN, way.code);
  const small = way.bytes === 8;
  const page = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, page);
  gl.texStorage2D(gl.TEXTURE_2D, 1, small ? gl.RGBA16UI : gl.RGBA32UI, (w + 3) >> 2, (h + 3) >> 2);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, page, 0);
  const type = small ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
  // sixteen bit numbers may be read as they lie only if the driver offers it; whole words always may
  const direct = !small || (gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT) === gl.RGBA_INTEGER && gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) === type);
  const buf = gl.createBuffer();
  if (direct) {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, ((w + 3) >> 2) * ((h + 3) >> 2) * way.bytes, gl.STREAM_COPY);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }
  gl.disable(gl.DEPTH_TEST);
  return {
    /** the source's level `from` into level `to` of the texture bound last, `w` by `h` pixels there; layer -1: it has none */
    level(src: Tex, from: number, to: number, w: number, h: number, dst: Tex, layer = -1) {
      const bw = (w + 3) >> 2, bh = (h + 3) >> 2, size = bw * bh * way.bytes;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, bw, bh);
      use(gl, p, { uSrc: src, uFrom: from, uPart: Math.max(0, layer) });
      fullscreen(gl);
      gl.bindTexture(dst.target, dst.tex);
      let data: Uint16Array | null = null;
      if (direct) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
        gl.readPixels(0, 0, bw, bh, gl.RGBA_INTEGER, type, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, buf);
      } else {
        const words = new Uint32Array(bw * bh * 4);
        gl.readPixels(0, 0, bw, bh, gl.RGBA_INTEGER, gl.UNSIGNED_INT, words);
        data = Uint16Array.from(words);
      }
      if (layer < 0) {
        if (data) gl.compressedTexSubImage2D(dst.target, to, 0, 0, w, h, way.internal, data);
        else gl.compressedTexSubImage2D(dst.target, to, 0, 0, w, h, way.internal, size, 0);
      } else gl.compressedTexSubImage3D(dst.target, to, 0, 0, layer, w, h, 1, way.internal, size, 0); // these blocks are never small
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    },
    done() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(page);
      gl.deleteBuffer(buf);
    },
  };
};

const levelsOf = (w: number, h: number) => Math.floor(Math.log2(Math.max(w, h))) + 1;

/** The same photograph in blocks, without its `drop` finest levels; the plain one is deleted. Comes back as it is where it cannot be packed. */
export const squeeze = (gl: GL, t: Tex, drop = 0, fine = false): Tex => packed(gl, t, drop, fine ? "fine" : "colour");
/** The same for a picture of one number a pixel. */
export const squeezeOne = (gl: GL, t: Tex): Tex => packed(gl, t, 0, "one");
const packed = (gl: GL, t: Tex, drop: number, kind: Kind): Tex => {
  const way = wayFor(gl, kind);
  if (!way) return t;
  const w = t.w >> drop, h = t.h >> drop, n = levelsOf(w, h);
  const out: Tex = { tex: gl.createTexture(), target: gl.TEXTURE_2D, w, h };
  gl.bindTexture(out.target, out.tex);
  gl.texStorage2D(out.target, n, way.internal, w, h);
  const pack = packer(gl, way, w, h);
  for (let l = 0; l < n; l++) pack.level(t, l + drop, l, Math.max(1, w >> l), Math.max(1, h >> l), out);
  pack.done();
  filtered(gl, out.target, gl.CLAMP_TO_EDGE);
  gl.deleteTexture(t.tex);
  return out;
};

/** Four numbers a pixel (slope x and z, light, sky) as two layers of two; the plain one is deleted. */
export const pairs = (gl: GL, t: Tex): Tex => {
  const way = wayFor(gl, "pair"), { w, h } = t, n = levelsOf(w, h), T = gl.TEXTURE_2D_ARRAY;
  const out: Tex = { tex: gl.createTexture(), target: T, w, h };
  gl.bindTexture(T, out.tex);
  gl.texStorage3D(T, n, way ? way.internal : gl.RG16F, w, h, 2);
  if (way) {
    const pack = packer(gl, way, w, h);
    for (let l = 0; l < n; l++) for (const part of [0, 1]) pack.level(t, l, l, Math.max(1, w >> l), Math.max(1, h >> l), out, part);
    pack.done();
  } else {
    const p = keptProgram(gl, "halves", FULLSCREEN, `uniform highp sampler2D uSrc; uniform int uFrom, uPart; out vec4 o;
void main(){ vec4 t = texelFetch(uSrc, ivec2(gl_FragCoord.xy), uFrom); o = vec4(uPart == 0 ? t.xy : t.zw*2.-1., 0., 1.); }`);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.disable(gl.DEPTH_TEST);
    for (let l = 0; l < n; l++)
      for (const part of [0, 1]) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, out.tex, l, part);
        gl.viewport(0, 0, Math.max(1, w >> l), Math.max(1, h >> l));
        use(gl, p, { uSrc: t, uFrom: l, uPart: part });
        fullscreen(gl);
      }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
  }
  gl.bindTexture(T, out.tex);
  filtered(gl, T, gl.CLAMP_TO_EDGE);
  gl.deleteTexture(t.tex);
  return out;
};
