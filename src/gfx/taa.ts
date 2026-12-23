import { DEPTH, NOISE } from "./glsl";
import { Q } from "./quality";

/** From a place in the picture and its depth to an offset from the camera. uRay: that offset at depth 1, for the corner and along each side. */
export const REL = `uniform vec3 uRay[3]; vec3 rel(vec2 uv, float z){ return (uRay[0]+uRay[1]*uv.x+uRay[2]*uv.y)*z; }`;

/**
 * A history kept in 10 bits a channel: squeezed into 0..1 and spaced as the eye sees it. Whoever reads the history asks READ for the light in it;
 * uPacked is 0 where a frame came without one.
 */
export const PACK = Q.taa.packed
  ? `
uniform float uPacked;
vec3 pack(vec3 c){ return sqrt(c/(1.+max(c.r,max(c.g,c.b)))); }
vec3 unpack(vec3 s){ s *= s; return s/max(1./500., 1.-max(s.r,max(s.g,s.b))); }
#define READ(c) (uPacked > .5 ? unpack(c) : (c))
`
  : `
#define READ(c) (c)
`;

/**
 * Temporal anti-aliasing and upscaling: each frame is drawn small and shifted by part of a pixel,
 * and gathered into a history at output size.
 */

/** Halton (2,3): eight shifts in -0.5..0.5 of a drawn pixel that cover it evenly. */
export const JITTER = (() => {
  const halton = (i: number, b: number) => {
    let f = 1;
    let r = 0;
    for (; i > 0; i = Math.floor(i / b)) r += (f /= b) * (i % b);
    return r - 0.5;
  };
  return Array.from({ length: 8 }, (_, i) => [halton(i + 1, 2), halton(i + 1, 3)] as const);
})();

/**
 * uNow, uDepth, uVel: this frame, drawn small and shifted by uJit (uv). uOld: the history; its alpha marks what moves on its own.
 * Velocity comes from uVel where the pilot wrote it, else from depth and last frame's camera (uPrev, uCamD).
 */
export const RESOLVE = `// how far outside its neighbourhood the history may stay, in standard deviations
#define GAMMA 1.1
// share of the new frame: at rest, and once the picture moves (resampling blurs a history that is kept long)
#define STILL .1
#define MOVING .3
// 0.5 is Catmull-Rom; a little more gives back what repeated resampling takes
#define SHARPNESS .6
in vec2 uv; out vec4 o; uniform sampler2D uNow, uDepth, uVel, uOld; uniform mat4 uPrev; uniform vec3 uCamD; uniform vec2 uJit; uniform float uCut, uSeed;
${DEPTH}${REL}${NOISE}${PACK}
float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
// bright pixels are weighed down first, or one glint would flicker through the whole average
vec3 enc(vec3 c){ c /= 1.+lum(c); return vec3(dot(c,vec3(.25,.5,.25)), dot(c,vec3(.5,0.,-.5)), dot(c,vec3(-.25,.5,-.25))); }
vec3 dec(vec3 y){ vec3 c = max(vec3(0.), vec3(y.x+y.y-y.z, y.x+y.z, y.x-y.y-y.z)); return c/max(1e-3, 1.-lum(c)); }
// bicubic out of five bilinear reads: plain bilinear would blur the history a little more every frame
vec3 past(vec2 p){
  vec2 n = vec2(textureSize(uOld,0)), q = p*n, c = floor(q-.5)+.5, f = q-c;
  vec2 w0 = -SHARPNESS*f*(1.-f*(2.-f)), w1 = 1.+f*f*((SHARPNESS-3.)+(2.-SHARPNESS)*f), w2 = f*(SHARPNESS+f*((3.-2.*SHARPNESS)-(2.-SHARPNESS)*f)), w3 = SHARPNESS*f*f*(f-1.), w = w1+w2;
  vec2 a = (c-1.)/n, b = (c+w2/w)/n, d = (c+2.)/n;
  vec4 s = vec4(textureLod(uOld,vec2(b.x,a.y),0.).rgb,1.)*w.x*w0.y + vec4(textureLod(uOld,vec2(a.x,b.y),0.).rgb,1.)*w0.x*w.y
    + vec4(textureLod(uOld,b,0.).rgb,1.)*w.x*w.y + vec4(textureLod(uOld,vec2(d.x,b.y),0.).rgb,1.)*w3.x*w.y + vec4(textureLod(uOld,vec2(b.x,d.y),0.).rgb,1.)*w.x*w3.y;
  return READ(max(vec3(0.), s.rgb/s.a));
}
vec4 keep(vec3 c, float own){ ${Q.taa.packed ? "return vec4(pack(c) + (ign(gl_FragCoord.xy+uSeed*5.588)-.5)/1023., own); /* or small changes would be rounded away for good */" : "return vec4(c, own);"} }
void main(){
  vec2 small = vec2(textureSize(uNow,0)), big = vec2(textureSize(uOld,0));
  ivec2 c = ivec2(floor((uv+uJit)*small)), last = ivec2(small)-1, front = c;
  float z = 2., wsum = 0., hit = 0.; vec3 now = vec3(0.), m1 = vec3(0.), m2 = vec3(0.);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ ${Q.taa.near === 5 ? "if (x*y != 0) continue;" : ""} ivec2 q = clamp(c+ivec2(x,y), ivec2(0), last);
    float d = texelFetch(uDepth,q,0).r; if (d < z) { z = d; front = q; } // the nearest of nine leads, so edges travel with what is in front
    vec3 s = enc(texelFetch(uNow,q,0).rgb); m1 += s; m2 += s*s;
    vec2 off = ((vec2(q)+.5)/small - uJit - uv)*big; float w = ${Q.taa.near === 5 ? "1./(1.+dot(off,off)*(2.+2.*dot(off,off)))" : "exp(-2.*dot(off,off))"} + 1e-5; // samples that landed near this pixel count
    now += s*w; wsum += w; hit = max(hit,w); }
  now /= wsum; m1 /= ${Q.taa.near}.; m2 /= ${Q.taa.near}.;
  vec2 v = texelFetch(uVel,front,0).xy; float own = step(v.x, 4.);
  if (own < .5) { vec2 at = (vec2(front)+.5)/small; float zz = viewZ(z); vec3 R = rel(at,zz);
    vec4 q = uPrev*vec4(zz > 50000. ? R : R+uCamD, 1.); v = q.w > 0. ? at-uJit - (q.xy/q.w*.5+.5) : vec2(2.); }
  vec2 p = uv - v;
  if (uCut > .5 || any(lessThan(p,vec2(0.))) || any(greaterThan(p,vec2(1.)))) { o = keep(dec(now), own); return; }
  vec3 old = enc(past(p)), sd = sqrt(max(vec3(0.), m2-m1*m1))*GAMMA + 1e-4, away = old-m1;
  vec3 k = abs(away)/sd; old = m1 + away/max(1., max(k.x,max(k.y,k.z))); // pull towards the neighbourhood, along a straight line
  float a = mix(STILL, MOVING, min(1., length(v*big)/1.5))*mix(.1, 1., hit);
  a = mix(a, .7, smoothstep(12., 40., length(v*big))); // rushing past the lens: the shutter blurs it anyway, resampling would make it mud
  if (own < .5 && texelFetch(uOld, ivec2(p*big), 0).a > .5) a = max(a, .65); // what the pilot has just uncovered
  if (own > .5) a = max(a, .6*min(1., length(v*big)/4.)); // lines and cloth whip about: their past is soon worthless
  o = keep(dec(mix(old, now, a)), own);
}`;
