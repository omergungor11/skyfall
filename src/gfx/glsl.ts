import { FAR_SIZE, SIZE, STRIP } from "../world/terrain";
import { RAWH } from "./heights";
import { Q } from "./quality";

/** Direction to the sun: south-south-west, 22 degrees up. Low enough to rake the face, high enough to reach the meadow. */
export const SUN = (() => {
  const v = [0.317, 0.375, -0.871];
  const l = Math.hypot(...v);
  return v.map((x) => x / l) as [number, number, number];
})();
/** The sky's light where nothing says which way a thing faces: smoke, spray, the edge of a ghost. Everything else asks skylight.ts. */
export const SKYLIGHT = [0.56, 0.7, 0.95].map((x) => x * 4.1) as [number, number, number];
export const FAR_PLANE = 70000;

/** Logarithmic depth: millimetres at the helmet, kilometres at the horizon. */
export const DEPTH = `
const float LC = ${(1 / Math.log2(FAR_PLANE + 1)).toFixed(9)};
vec4 logz(vec4 p){ p.z = (2.*log2(max(1e-5, p.w + 1.))*LC - 1.)*p.w; return p; }
float viewZ(float d){ return exp2(d/LC) - 1.; }
`;

export const ATMOS = `
const vec3 SUN = vec3(${SUN.map((x) => x.toFixed(6)).join(",")});
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const float BM = 3.0e-5;
const float HR = 8000., HM = 1300.;
const float PI = 3.14159265;
const vec3 SUNLIGHT = vec3(1.0, .87, .71)*11.;
const vec3 SKYLIGHT = vec3(${SKYLIGHT.map((x) => x.toFixed(4)).join(",")});
// optical depth of an exponential medium along a straight segment
float depthExp(float h0, float dy, float dist, float H){
  float a = exp(-max(h0,-200.)/H);
  float k = dy*dist/H;
  return a*dist*(abs(k) < 1e-3 ? 1.-.5*k : (1.-exp(-clamp(k,-40.,40.)))/k);
}
vec3 scatter(vec3 dir){
  float c = dot(dir, SUN);
  float pr = .0597*(1.+c*c);
  float g = .69, g2 = g*g;
  float pm = .1194*(1.-g2)*(1.+c*c)/((2.+g2)*pow(max(1e-4,1.+g2-2.*g*c),1.5));
  return vec3(pr, pm, c);
}
// alpha carries how much of a pixel is direct sun, so shadows found later only take that part away
float sunShare(vec3 direct, vec3 all){ const vec3 L = vec3(.25,.6,.15); return clamp(dot(direct,L)/max(1e-4,dot(all,L)),0.,1.); }
// single scattering in closed form: used for haze and for the sky alike
vec3 aerial(vec3 col, float h0, vec3 dir, float dist){
  float dr = depthExp(h0, dir.y, dist, HR), dm = depthExp(h0, dir.y, dist, HM);
  vec3 tr = BR*dr; float tm = BM*dm;
  vec3 T = exp(-(tr + tm*1.1));
  vec3 s = scatter(dir);
  // the longer the path, the bluer the air's own light: distant ridges step back in layers and the horizon stays pale blue, not grey
  vec3 sun = mix(vec3(.92,.96,1.03), vec3(.70,.86,1.11), smoothstep(.05,.7,tr.b))*16.;
  const vec3 low = vec3(1.07,.95,.80)*12.; // haze takes the colour of the low sun
  vec3 ins = (tr*s.x*1.25*sun + vec3(tm)*(s.y*low+.030*sun))/(tr + tm*1.1 + 1e-9);
  return col*T + ins*(1.-T);
}
vec3 sky(vec3 dir, float h0){
  vec3 d = normalize(vec3(dir.x, max(dir.y, .0)+.012, dir.z));
  float dist = min(160000., 42000./max(d.y,.05));
  return aerial(vec3(0.), h0, d, dist) + vec3(.045,.072,.10);
}
`;

export const HEIGHT = `
uniform highp usampler2D uH, uFar, uStrip;
uniform highp sampler2DArray uBake, uFarBake, uStripBake; // layer 0: the normal's x and z, layer 1: sun and open sky, 0..1 spread over -1..1
const float SZ = ${SIZE.toFixed(1)}, FS = ${FAR_SIZE.toFixed(1)};
const vec4 ST = vec4(${[STRIP.x, STRIP.z, STRIP.w, STRIP.d].map((v) => v.toFixed(1)).join(",")});
float inStrip(vec2 p){ vec2 a = p-ST.xy, b = ST.xy+ST.zw-p; return smoothstep(4., 28., min(min(a.x,a.y),min(b.x,b.y))); }
${RAWH}
float tapH(highp usampler2D t, vec2 p){ // bilinear by hand: whole numbers are not filtered
  vec2 f = fract(p); ivec2 i = ivec2(floor(p)); ivec2 m = textureSize(t,0)-1;
  float a = rawH(t, clamp(i,ivec2(0),m)), b = rawH(t, clamp(i+ivec2(1,0),ivec2(0),m));
  float c = rawH(t, clamp(i+ivec2(0,1),ivec2(0),m)), d = rawH(t, clamp(i+ivec2(1),ivec2(0),m));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
float cr(vec4 v, float t){ return clamp(v.y+.5*t*(v.z-v.x+t*(2.*v.x-5.*v.y+4.*v.z-v.w+t*(3.*(v.y-v.z)+v.w-v.x))), min(v.y,v.z)-.25, max(v.y,v.z)+.25); }
float cubicH(highp usampler2D t, vec2 p){
  vec2 f = fract(p); ivec2 i = ivec2(floor(p)); vec4 r, c;
  for(int y=0;y<4;y++){ for(int x=0;x<4;x++) r[x] = rawH(t, i+ivec2(x-1,y-1)); c[y] = cr(r, f.x); }
  return cr(c, f.y);
}
float farMix(vec2 p){ vec2 e = abs(p); return smoothstep(SZ*.5-420., SZ*.5-60., max(e.x,e.y)); }
float heightAt(vec2 p, bool fine){
  float k = farMix(p), h = 0.;
  if (k < 1.) { vec2 q = (p/SZ+.5)*vec2(textureSize(uH,0))-.5; float s = inStrip(p); vec2 r = p-ST.xy-.5;
    if (s < 1.) h = fine ? cubicH(uH,q) : tapH(uH,q);
    if (s > 0.) h = mix(h, fine ? cubicH(uStrip,r) : tapH(uStrip,r), s); }
  if (k > 0.) h = mix(h, tapH(uFar, (p/FS+.5)*vec2(textureSize(uFar,0))-.5), k);
  return h;
}
vec4 baked(sampler2DArray t, vec2 q){ return vec4(texture(t, vec3(q,0.)).rg, texture(t, vec3(q,1.)).rg*.5+.5); }
// at a level counted in the full-sized bakes, whatever size this computer has them in: all of it, or the slope alone
float bakeLod(float l){ return max(0., l-${Q.coarse.bake}.); }
vec4 bakeAt(sampler2DArray t, vec2 q, float l){ l = bakeLod(l); return vec4(textureLod(t, vec3(q,0.), l).rg, textureLod(t, vec3(q,1.), l).rg*.5+.5); }
vec2 slopeAt(sampler2DArray t, vec2 q, float l){ return textureLod(t, vec3(q,0.), bakeLod(l)).rg; }
void surface(vec2 p, out vec3 n, out float sun, out float ao){
#ifdef CARVED // a carved wall lies in the strip for certain: one reading instead of three
  vec4 a = baked(uStripBake, (p-ST.xy)/ST.zw);
#else
  float k = farMix(p);
  float s = inStrip(p); vec4 a = vec4(0.);
  if (k < 1. && s < 1.) a = baked(uBake, p/SZ+.5);
  if (k > 0.) a = mix(a, baked(uFarBake, p/FS+.5), k);
  if (s > 0.) a = mix(a, baked(uStripBake, (p-ST.xy)/ST.zw), s);
#endif
  n = normalize(vec3(a.x, sqrt(max(.01,1.-dot(a.xy,a.xy))), a.y)); sun = a.z; ao = a.w;
}
`;

export const NOISE = `
float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
`;

export const TONEMAP = `
vec3 aces(vec3 x){
  const mat3 A = mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
  const mat3 B = mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  x = A*x; x = (x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081); return clamp(B*x,0.,1.);
}
`;

/** The ground as photographed from the air, in linear light, sunlight already divided out. */
export const PHOTO = `
uniform sampler2D uPhoto, uPhotoS, uPhotoF;
vec3 photo(vec2 p, float blur){
#ifdef CARVED
  return texture(uPhotoS, (p-ST.xy)/ST.zw, blur+1.).rgb;
#endif
  vec3 c = texture(uPhoto, p/SZ+.5, blur).rgb; float s = inStrip(p), k = farMix(p);
  if (s > 0.) c = mix(c, texture(uPhotoS, (p-ST.xy)/ST.zw, blur+1.).rgb, s);
  if (k > 0.) c = mix(c, texture(uPhotoF, p/FS+.5, max(0.,blur-4.)).rgb*1.15, k);
  return c;
}
`;

/** Where the cumulus deck has cloud (0..1), at a ground position already moved by the wind.
 *  The clouds and their shadows on the ground both read this, so they stay under each other. Needs uDetail. */
export const CLOUDCOVER = `
float cloudCover(vec2 p){
  return smoothstep(.43,.67, texture(uDetail, p/11000.+.13).b*.75 + texture(uDetail, p/3700.).b*.25);
}
`;
