import { NOISE } from "./glsl";

/**
 * Last pass: an edge search on the graded picture (after FXAA 3.11), then grain, fade and film bars.
 * It catches what 4x MSAA cannot once a bright sky has been tone mapped: stepped ridges and thin dark lines.
 * It reads this frame only. uSrc.a holds the brightness.
 * Under TAA the edges arrive smooth, and a second search would only soften them: a mild sharpening takes its place.
 */
export const SMOOTH = `in vec2 uv; out vec4 o; uniform sampler2D uSrc; uniform float uFade, uBars, uAspect, uSeed, uTaa, uSharp;
${NOISE}
float L(vec2 p){ return textureLod(uSrc,p,0.).a; }
vec3 smoothed(){
  vec2 e = 1./vec2(textureSize(uSrc,0));
  vec4 C = textureLod(uSrc,uv,0.); float m = C.a;
  float n = L(uv+vec2(0.,e.y)), s = L(uv-vec2(0.,e.y)), r = L(uv+vec2(e.x,0.)), l = L(uv-vec2(e.x,0.));
  float hi = max(m,max(max(n,s),max(r,l))), lo = min(m,min(min(n,s),min(r,l))), range = hi-lo;
  if (range < max(.045, hi*.11)) return C.rgb;
  float ne = L(uv+e), sw = L(uv-e), nw = L(uv+vec2(-e.x,e.y)), se = L(uv+vec2(e.x,-e.y));
  float horz = abs(nw+sw-2.*l) + 2.*abs(n+s-2.*m) + abs(ne+se-2.*r), vert = abs(nw+ne-2.*n) + 2.*abs(l+r-2.*m) + abs(sw+se-2.*s);
  bool h = horz >= vert;
  float a = h ? s : l, b = h ? n : r, ga = abs(a-m), gb = abs(b-m), grad = .25*max(ga,gb);
  vec2 across = (h ? vec2(0.,e.y) : vec2(e.x,0.)) * (ga >= gb ? -1. : 1.);
  float mid = .5*(m + (ga >= gb ? a : b));
  // walk along the edge both ways to find where it ends
  vec2 along = h ? vec2(e.x,0.) : vec2(0.,e.y), P = uv + across*.5, p = P, q = P; float dp = 0., dq = 0.; bool fp = false, fq = false;
  float step_ = 1., x = 0., y = 0.;
  for(int i=0;i<10;i++){
    if (!fp) { p += along*step_; dp = L(p)-mid; fp = abs(dp) >= grad; }
    if (!fq) { q -= along*step_; dq = L(q)-mid; fq = abs(dq) >= grad; }
    if (fp && fq) break;
    if (i > 2) step_ = i > 6 ? 4. : 2.;
  }
  float lp = h ? (p.x-uv.x)/e.x : (p.y-uv.y)/e.y, lq = h ? (uv.x-q.x)/e.x : (uv.y-q.y)/e.y;
  float near = min(lp,lq), endd = lp < lq ? dp : dq;
  float k = (endd < 0.) != (m-mid < 0.) ? .5 - near/(lp+lq) : 0.;
  // single bright or dark pixels: the sparkle of thin lines and grain
  float sub_ = clamp(abs((2.*(n+s+r+l)+ne+nw+se+sw)/12. - m)/range, 0., 1.); sub_ = sub_*sub_*(3.-2.*sub_); sub_ *= sub_;
  k = max(k, sub_*.6);
  return textureLod(uSrc, uv + across*k, 0.).rgb;
}
vec3 sharpened(){ // unsharp mask that may not leave the range of its neighbours, so no halos
  ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(uSrc,0)-1;
  vec3 c = texelFetch(uSrc,p,0).rgb, lo = c, hi = c, s = vec3(0.);
  for(int i=0;i<4;i++){ vec3 n = texelFetch(uSrc, clamp(p+ivec2(i<2 ? i*2-1 : 0, i<2 ? 0 : i*2-5), ivec2(0), m),0).rgb; lo = min(lo,n); hi = max(hi,n); s += n; }
  return clamp(c + (c-s*.25)*uSharp, lo, hi);
}
void main(){
  vec3 x = uTaa > .5 ? sharpened() : smoothed(); float l = dot(x, vec3(.2126,.7152,.0722));
  float g = hash12(gl_FragCoord.xy+uSeed*vec2(17.3,9.1))+hash12(gl_FragCoord.xy*1.3+uSeed*7.7)-1.; x += g*.022*(1.-l*.6);
  x *= uFade;
  if (uBars > 0.) x *= smoothstep(0., .0015, .5*uAspect/uBars - abs(uv.y-.5));
  o = vec4(x,1.);
}`;
