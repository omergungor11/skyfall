import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH, NOISE } from "../gfx/glsl";
import { GRADE } from "../gfx/grade";
import { Q } from "../gfx/quality";
import { SHADOW } from "./land";
import { CANOPY_GLSL, CANOPY_PAINT, canopyMesh } from "./canopy";
import { coarser } from "./coarse";
import type { BodyMesh } from "./body";
import { JOINTS, NOISES, PORT, SUIT_FOLDS, WING_FOLDS } from "./cloth";
import { BONES, Bone, REST, poseAt } from "./rig";
import { heightAt, normalAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import type { Flight, Sample } from "../physics/flight";
import { Phase } from "../physics/flight";
import { addScaled, cross, dot, len, norm, quatRotate, scale, smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";

type U = Record<string, UniformValue>;

const OUT = `out vec3 vRel, vN, vB, vC; out float vPart, vAO;`;
const VS = `uniform vec3 uHero, uCam; uniform mat4 uVP, uShadowM; uniform float uShadowPass, uPix, uTime;
${DEPTH}${OUT}
void place(vec3 p, vec3 n){ vRel = p+uHero; vN = n; gl_Position = uShadowPass > .5 ? uShadowM*vec4(vRel,1.) : logz(uVP*vec4(vRel,1.)); }`;

/** Skinned body: bones carry bind space straight to offsets from the pilot. */
const BODY_VS = `layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aA; layout(location=3) in vec4 aI; layout(location=4) in vec4 aW;
uniform mat4 uBones[${BONES}]; uniform float uPack, uInflate, uFist; ${VS}${SUIT_FOLDS}
/* the four fingers roll around whatever the hand holds: measured along the hand from the knuckles, and up from the palm */
void fist(inout vec3 p, inout vec3 n){
  vec3 w = vec3(sign(p.x)*${REST.wrist[1]![0].toFixed(5)}, ${REST.wrist[1]![1].toFixed(5)}, ${REST.wrist[1]![2].toFixed(5)}), a = vec3(sign(p.x)*${REST.arm[1]![0].toFixed(5)}, 0., ${REST.arm[1]![2].toFixed(5)});
  float u = dot(p-w,a), s = u-.088, t = p.y-w.y, v = dot(p-w, vec3(a.z*-sign(p.x),0.,a.x*sign(p.x)));
  if (s <= 0. || v > .052) return;
  float R = .027/uFist, h = R + t + uFist*(s*.32 + max(0.,s-.044)*.55), q = s/R, c = cos(q), k = sin(q), nu = dot(n,a);
  p += a*(h*k-s); p.y = w.y - R + h*c;
  n += a*(nu*c+n.y*k-nu); n.y = n.y*c-nu*k;
}
float fold_ = -9.; // found once: the velocity pass runs all this twice, and folds hardly change within a frame
void main(){
  mat4 m = uBones[int(aI.x)]*aW.x + uBones[int(aI.y)]*aW.y + uBones[int(aI.z)]*aW.z + uBones[int(aI.w)]*aW.w;
  vec3 p = aP; if (aA.y == 5. && p.y > .12) p.y = .12 + (p.y-.12)*mix(1., .5, uPack); // the empty container goes flat
  if (aA.y == 0.) { if (fold_ < -8.) { float seen = (1.-uShadowPass)*smoothstep(14.,9.,length(uHero))*smoothstep(.60,.55,p.z); fold_ = seen > 0. ? suitFold(p, false)*seen : 0.; fold_ -= .014*uInflate*smoothstep(.25,.29,abs(p.x))*step(0.,p.z); } /* the arm stays inside a full sleeve */ p += aN*fold_; }
  vec3 an = aN; if (aA.y == 1. && uFist > .01) fist(p, an);
  vB = aP; vC = aN; vPart = aA.y; vAO = aA.x;
  place((m*vec4(p,1.)).xyz, normalize(mat3(m)*an));
}`;

/**
 * Ram-air wings, evaluated on the GPU from the joints. The arm sits inside the leading edge while there is air in it;
 * without, the cloth sinks into the sleeve and hangs from it.
 * Grid: g runs from leading to trailing edge, v along the span, side = back/belly skin, k = left arm, right arm, legs.
 */
const WING_VS = `layout(location=0) in vec4 aW;
uniform vec3 uJ[14], uAx[3]; uniform float uInflate, uUnzip, uFlutter; ${VS}${WING_FOLDS}
vec3 seg(vec3 a, vec3 b, vec3 c, float t){ return t < .5 ? mix(a,b,t*2.) : mix(b,c,t*2.-1.); }
float gx, gc, gs; // metres from the leading edge, chord, rib seam
float folds(vec2 p, float c, float v, float k){ float seen = smoothstep(22.,14.,length(uHero)); return seen > 0. ? seen*wingFold(p,c,v,k,1.,uInflate) : 0.; } // further off they are less than a pixel
#ifdef BARE
float fold_ = -9.;
#define FOLD(p,c,v,k) (fold_ < -8. ? (fold_ = folds(p,c,v,k)) : fold_)
#else
#define FOLD folds
#endif
vec3 wing(vec2 w, float side, float k){
  float u = pow(w.x,1.6), v = w.y; vec3 X = uAx[0], Y = uAx[1], Z = uAx[2]; vec3 a, b; float R, ribs, loose = 1.-uInflate;
  if (k < 1.5) {
    int o = int(k)*7; float d = k*2.-1.; vec3 S = uJ[o], E = uJ[o+1], W = uJ[o+2], H = uJ[o+3], K = uJ[o+4];
    vec3 dir = normalize(mix(normalize(E-S), normalize(W-E), smoothstep(.3,.7,v)));
    a = seg(S,E,W,v) + (X*(-dot(dir,Z)*d) + Z*(dot(dir,X)*d))*mix(.070,.052,v)*mix(.1,1.,uInflate);
    vec3 root = mix(H,K,.94) + X*d*.045, tip = W - Z*.155 + dir*.012; ribs = 7.;
    float rib = pow(abs(sin(3.1416*ribs*v)),.7);
    b = mix(root, tip, v) + Z*((.045+.075*uInflate)*sin(3.1416*v) + .010*uInflate*rib);
    b = mix(b, a - Z*(.20-.07*v) + Y*.03, uUnzip); R = mix(.070,.050,smoothstep(0.,.9,v))*mix(.84,1.,smoothstep(0.,.18,v))*mix(.55,1.,uInflate);
    gc = max(length(b-a), .08); gx = u*gc; float n = .078, q = clamp((gx-n)/(gc-n),0.,1.);
    float aft = smoothstep(.0,.25,q), in_ = pow(1.-v,5.); gs = 1.-rib;
    float nose = sqrt(max(0.,1.-pow(1.-min(gx/n,1.),2.)));
    float body = mix(R, .003, pow(q,1.1)) + gc*.055*sin(3.1416*pow(q,.7))*mix(.05,1.,uInflate);
    body = mix(body*mix(.45,1.,uInflate), body, 1.-aft);
    float h = nose*body*(1.-.44*uInflate*gs*smoothstep(0.,.12,q))*(1.-.45*in_*aft)*smoothstep(1.,.985,q);
    h += .0028*nose*(1.-aft)*n2(vec2(v*46.,gx*22.+k*5.));
    if (side < 0.) h -= .020*smoothstep(.095,.108,gx)*smoothstep(.160,.145,gx)*smoothstep(.5,.75,rib)*smoothstep(.05,.12,v)*smoothstep(.93,.86,v)*uInflate;
    // stretched, each skin has its own creases; slack, both fall into the same folds and cannot cut through each other
    float fold = FOLD(vec2(gx,v*.55), gc, v, k)*smoothstep(.02,.10,gx)*mix(1., side, uInflate*(1.-.7*(k < .5 ? uSlack.x : uSlack.y)));
    float fl = uFlutter*mix(.06,.009,uInflate)*u*u*sin(3.1416*v)*n2(vec2(uTime*13.+k*7.+v*3.,u*3.+k));
    vec3 p = mix(a,b,u);
    // the panel is sewn to the flank and the thigh: no daylight between wing and body
    float hz = dot(H,Z), fall = clamp((hz-dot(p,Z))/max(.05,hz-dot(K,Z)),0.,1.), x = dot(p,X)*d, to = mix(.085, dot(mix(H,K,fall),X)*d, smoothstep(0.,.15,fall));
    p -= X*d*max(0.,x-to)*in_*smoothstep(.03,.14,gx)*(1.-uUnzip);
    return p + Y*(side*h*(side > 0. ? 1. : .86) + fold + fl + .025*uInflate*sin(3.1416*v)*u*(1.-u)*2.);
  }
  // legs: chord runs down between them past the ankles, span across
  vec3 dl = normalize(uJ[5]-uJ[4]), dr = normalize(uJ[12]-uJ[11]);
  vec3 l = seg(uJ[3],uJ[4],uJ[5]+dl*.055,u), r = seg(uJ[10],uJ[11],uJ[12]+dr*.055,u); a = mix(l,r,v);
  float arch = sin(3.1416*v); ribs = 6.; float c = pow(abs(sin(3.1416*ribs*v)),.7);
  a += Z*((.03+.055*uInflate)*arch*u*u + .008*uInflate*c*u*u*u);
  gc = .88; gx = u*gc; gs = 1.-c;
  float open = mix(1.,.45,uSlack.z), h = (mix(.092,.052,u)*pow(1.-u*u*u,.6)*open + .002)*smoothstep(0.,.05,u)*mix(.5,1.,uInflate)*smoothstep(1.,.99,u);
  h *= 1.-.42*uInflate*gs*smoothstep(0.,.08,min(v,1.-v));
  float fold = FOLD(vec2(gx,v*(.12+.42*u)), gc, v, 2.)*arch*mix(1., side, uInflate*(1.-.7*uSlack.z));
  if (side < 0.) h -= .018*smoothstep(.02,.04,gx-.09)*smoothstep(.15,.13,gx)*smoothstep(.55,.8,c)*uInflate;
  float fl = uFlutter*mix(.05,.008,uInflate)*u*u*arch*n2(vec2(uTime*13.+v*3.,u*3.+7.));
  return a + Y*(side*h + fold + fl + .02*uInflate*arch*u);
}
void main(){
  float side = aW.z, k = aW.w; const float e = .006;
  vec2 w = aW.xy; vec2 du = vec2(w.x > .5 ? -e : e, 0.), dv = vec2(0., w.y > .5 ? -e : e);
#ifdef BARE
  vec3 p = wing(w,side,k), n = vec3(0.,1.,0.);
#else
  vec3 pu = wing(w+du,side,k), pv = wing(w+dv,side,k), p = wing(w,side,k);
  vec3 n = cross((pu-p)/du.x, (pv-p)/dv.y)*(-side*(k < .5 ? -1. : 1.));
#endif
  vB = vec3(gx, w.y, k); vC = vec3(side, gs, gc); vPart = 10.; vAO = 1.-.45*gs*uInflate;
  place(p, normalize(n + 1e-9));
}`;

const CANOPY_VS = `${VS}${CANOPY_GLSL}`;

/** metres by which the pass for velocity stands in front of the picture: its coarser body must not sink into the one on screen */
const PROUD = 0.03;
/**
 * The same vertex shader run twice, on this frame's pose and on the last one's, for the velocity of every point.
 * Each uniform becomes a plain variable filled from two copies of it: name_0 now, name_1 before.
 */
const moving = (vs: string) => {
  const now: string[] = [];
  const was: string[] = [];
  const src = vs.replace(/uniform (\w+) ([^;]+);/g, (_, type: string, list: string) =>
    list.split(",").map((item) => {
      const [, n, size = ""] = /(\w+)(\[\d+\])?/.exec(item)!;
      now.push(`${n} = ${n}_0;`);
      was.push(`${n} = ${n}_1;`);
      return `uniform ${type} ${n}_0${size}, ${n}_1${size}; ${type} ${n}${size};`;
    }).join(" "));
  return `out vec4 vNow, vWas;\n${src.replace("void main()", "void shape()")}
void main(){ ${now.join(" ")} shape(); vNow = gl_Position; ${was.join(" ")} shape(); vWas = gl_Position; float w = vNow.w; gl_Position = vec4(vNow.xy, (2.*log2(w - min(${PROUD}, w*.5) + 1.)*LC - 1.)*w, w); }`;
};
/** The same for a pilot too far off for one limb's own motion to count: worked out once, and moved as a whole. */
const drifting = (vs: string) => `out vec4 vNow, vWas; uniform mat4 uVPWas; uniform vec3 uHeroWas;\n${vs.replace("void main()", "void shape()")}
void main(){ shape(); vNow = gl_Position; vWas = uVPWas*vec4(vRel-uHero+uHeroWas,1.); float w = vNow.w; gl_Position = vec4(vNow.xy, (2.*log2(w - min(${PROUD}, w*.5) + 1.)*LC - 1.)*w, w); }`;
const VELOCITY = `in vec4 vNow, vWas; out vec4 o; uniform vec2 uJit;
void main(){ o = vec4((vNow.xy/vNow.w)*.5 - uJit - (vWas.xy/vWas.w)*.5, 0., 1.); }`;

const FS = `in vec3 vRel, vN, vB, vC; in float vPart, vAO; out vec4 o; uniform float uSunVis, uTime, uInflate, uPix; uniform vec3 uCam; uniform sampler2D uDetail;
${ATMOS}${NOISE}${SHADOW}${SUIT_FOLDS}${WING_FOLDS.replace(NOISES, "")}
const vec3 RED = vec3(.46,.012,.015), INK = vec3(.020,.0215,.025), CHALK = vec3(.66,.67,.69), GREY = vec3(.085,.09,.10), WEB = vec3(.050,.052,.056);
float band(float x, float w){ float a = fwidth(x)+1e-5; return smoothstep(w+a, w-a, abs(x)); }
float ggx(float nh, float r){ float a = r*r; a *= a; float d = nh*nh*(a-1.)+1.; return a/(PI*d*d); }
float vis(float nl, float nv, float r){ float k = (r+1.)*(r+1.)/8.; return .25/((nl*(1.-k)+k)*(nv*(1.-k)+k)); }
float px; // metres one pixel covers here
float thin_(float x, float w){ return smoothstep(w+px, w-px, abs(x))*min(1., w/(.6*px)); } // a line that fades instead of growing fat
float keep(float l){ return smoothstep(.55,.18, px/l); } // detail of wavelength l, gone before it can sparkle
// a sewn seam: x across it, s along it, metres. Adds to the height, the thread and the grime in the groove
float H, thread, groove;
void seam(float x, float s, float m){
  float k = keep(.012)*m; H -= .0016*k*exp(-x*x/6e-6); H += .0011*keep(.03)*m*exp(-abs(x)/.012)*n2(vec2(s*95.,x*30.));
  groove = max(groove, m*thin_(x,.0012)); thread += m*thin_(abs(x)-.0042,.0006)*mix(.6, step(.32,fract(s*210.)), keep(.005));
}
float port(vec2 p){ float a = abs(p.y-${PORT.z}-${PORT.tilt}*p.x)-${PORT.half}-${PORT.grow}*clamp(-p.x,0.,.15), b = p.x-${PORT.end}, h = max(0.,.03-abs(a-b))/.03; return max(a,b)+h*h*.0075; }
// the mountains as a mirror sees them: wall behind, ranges across the valley, snow or meadow below
vec3 around(vec3 R, float snowy){
  vec2 a = normalize(R.xz+1e-5); float el = R.y/max(.05,length(R.xz)), az = atan(a.y,a.x);
  float ridge = .10 + .06*sin(az*3.+1.) + .035*sin(az*7.+.4) + .02*sin(az*17.) + .012*sin(az*41.) + .55*smoothstep(.1,-.9,a.x);
  float up = smoothstep(-.012,.012, el-ridge); vec3 s = sky(normalize(vec3(R.x,max(.02,R.y),R.z)), uCam.y);
  float t = clamp(el/ridge,0.,1.); vec2 w = vec2(a.x-a.y,a.x+a.y)*4.; float rib = .5+.8*n3(vec3(w,el*9.))+.25*n3(vec3(w*2.7,el*21.+3.)); vec3 lit = vec3(.60,.65,.74)*(.35+uSunVis);
  vec3 rock = mix(vec3(.09,.11,.15), lit*1.5, smoothstep(.15,1.05,rib*.6+t*.45)*step(0.,el));
  vec3 low = mix(vec3(.05,.075,.05), vec3(.10,.12,.15), snowy); vec3 land = mix(low, mix(vec3(.10,.14,.06),lit*1.6,snowy), smoothstep(-.10,-.8,R.y));
  return mix(mix(land, rock, smoothstep(-.06,.03,el)), s, up);
}
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist; vec3 N = normalize(vN); float face_ = dot(N,V) < 0. ? -1. : 1.; N *= face_; vec3 Ng = N;
  vec3 alb = INK; float rough = .66, sheen = 1., f0 = .04, coat = 0., thin = 0., ao = vAO, metal = 0.; vec3 P = vB; float near = exp(-dist*.45);
  float stitch = 0., weave = 0., cavity = 0.; int part = int(vPart+.5); H = 0.; thread = 0.; groove = 0.;
  px = dist*uPix/max(.3,dot(N,V)); float ax = abs(P.x), g = P.x < 0. ? -1. : 1.; vec2 cloth_ = P.xz;
  if (part == 0) { // suit
    float fold = suitFold(P, true)*smoothstep(.60,.55,P.z); H = fold*keep(.05); cavity = fold; weave = 1.;
    vec3 M = vec3(ax,P.yz), d = M-vec3(.185,.012,.47); float t = dot(d,vec3(.7220,0.,-.6919)), fr = dot(d,vec3(.6919,0.,.7220)), arm = smoothstep(.0,.004,t-.012)*step(-.02,P.z)*step(-.095,fr);
    float yoke = P.z - .37 - .35*max(0.,ax-.05), back = step(0.,P.y);
    cloth_ = arm > .5 ? vec2(t,P.y+fr) : abs(vC.y) > .5 ? P.xz : P.yz;
    float lx = ax-(.092+.0702*(-.045-P.z)), leg = step(P.z,-.115-.4*max(0.,.10-ax));
    if (arm > .5) {
      alb = RED; float guard = min(fr-.026-.012*sin(t*9.), t-.070); // tough black panel along the front of the sleeve
      alb = mix(alb, INK*1.2, smoothstep(-px,px,guard)); alb = mix(alb, CHALK, thin_(guard,.0028)); seam(guard+.006, t, 1.);
      alb = mix(alb, INK*1.2, smoothstep(-px,px,t-.505)); alb = mix(alb, CHALK, thin_(t-.500,.004)); seam(t-.29, P.y+fr, 1.-smoothstep(0.,.01,guard)); 
      float pad = smoothstep(.055,.050,abs(t-.29))*smoothstep(.0,.004,guard); H += pad*.0022*keep(.02)*sin(t*420.); rough = mix(rough,.5,pad);
    } else if (leg > .5) {
      float edge = lx-.022-.05*smoothstep(-.3,-.8,P.z)+.03*smoothstep(-.35,-.1,P.z); alb = mix(INK, RED, smoothstep(-px,px,edge)); alb = mix(alb, CHALK, thin_(edge,.0028)); seam(edge-.007, P.z, 1.);
      seam(lx+.052, P.z, 1.); float kz = abs(P.z+.478), pad = (1.-back)*smoothstep(.078,.072,kz)*smoothstep(.055,.051,abs(lx));
      alb = mix(alb, GREY, pad); H += pad*.0030*keep(.03)*abs(sin((P.z+.478)*150.)); H -= .002*keep(.02)*(1.-back)*exp(-pow(kz-.080,2.)/8e-6); rough = mix(rough,.5,pad);
      float calf = back*smoothstep(-.60,-.62,P.z)*thin_(lx,.0035); alb = mix(alb, vec3(.10), calf); rough = mix(rough,.35,calf); H += .0016*keep(.008)*calf*step(.5,fract(P.z*170.)); // zip
      alb = mix(alb, GREY*.9, smoothstep(-px,px,-.80-P.z)); seam(P.z+.80, lx, 1.);
    } else {
      alb = mix(INK, RED, max(smoothstep(-px,px,yoke),smoothstep(-px,px,P.y-.012)*step(-.012-.35*ax,P.z))*step(P.z,.562)); alb = mix(alb, CHALK, thin_(yoke+.012,.006)*step(P.y,.016)); seam(yoke-.006, ax, 1.);
      float flank = ax-.098-.05*smoothstep(.1,.33,P.z)-.03*smoothstep(.05,-.12,P.z); alb = mix(alb, GREY, smoothstep(-px,px,flank)*smoothstep(px,-px,yoke+.018)*smoothstep(px,-px,P.y-.012)); seam(flank, P.z, step(yoke,-.02)*step(P.y,.01)); seam(P.y-.012, P.z, step(yoke,-.02));
      // two long zips down the front: teeth between dark tapes
      float zx = ax-.078-.03*smoothstep(.3,-.2,P.z), z_ = (1.-back)*step(P.z,.5); alb = mix(alb, vec3(.012), z_*smoothstep(.009+px,.009-px,abs(zx)));
      float teeth = z_*thin_(zx,.0028); alb = mix(alb, vec3(.30,.31,.33), teeth*.8); metal = teeth*.7; rough = mix(rough,.38,teeth); H += .0018*keep(.007)*teeth*step(.45,fract(P.z*190.)); thread += z_*thin_(abs(zx)-.0115,.0006);
      seam(ax, P.z, back*step(P.z,.05)); float seat = back*smoothstep(.02,.016,P.z+.35*ax)*smoothstep(-.115,-.11,P.z); alb = mix(alb, GREY*.8, seat); seam(P.z+.35*ax-.018, ax, back);
      float col = P.z-.578+P.y*.25; alb = mix(alb, INK*.9, smoothstep(-px,px,col+.016)); alb = mix(alb, RED, thin_(col-.016,.0035)); alb = mix(alb, vec3(.014), smoothstep(-px,px,col-.021)); // collar over a neoprene neck
    }
    // harness webbing: lift webs, chest strap, leg straps
    float w1 = abs(ax-.115+.05*max(0.,P.z-.3))-.0215, w2 = abs(P.z-.335)-.0135, w3 = abs(P.z+.1+ax*.5+P.y*.35)-.0215; float lw = arm > .5 ? 0. : 1.;
    float in1 = lw*step(.065,P.z)*step(P.z,.52)*smoothstep(px,-px,w1), in2 = lw*step(P.y,.01)*step(ax,.115)*smoothstep(px,-px,w2), in3 = step(ax,.2)*step(-.24,P.z)*smoothstep(px,-px,w3), web = max(in1,max(in2,in3));
    if (web > 0.) { vec2 q = in1 >= web ? vec2(w1+.0215,P.z) : in2 >= web ? vec2(P.z-.335,P.x) : vec2(w3+.0215,ax+P.y); q.x = in1 >= web ? ax-.115+.05*max(0.,P.z-.3) : q.x; if (in3 >= web && in1 < web && in2 < web) q.x = P.z+.1+ax*.5+P.y*.35;
      alb = mix(alb, WEB, web); rough = mix(rough,.52,web); weave *= 1.-web; H = mix(H, .0009*keep(.006)*sin(q.y*900.)*sin(q.x*520.), web);
      thread = mix(thread, thin_(abs(q.x)-.014,.0008)*.7, web); ao *= mix(1.,.9,web); }
    else ao *= 1.-.35*lw*smoothstep(.010,0.,min(P.z > .065 && P.z < .52 ? w1 : 1., min(ax < .115 && P.y < .01 ? w2 : 1., ax < .2 && P.z > -.24 ? w3 : 1.)));
  } else if (part == 1) { // glove
    float k = P.y; alb = mix(vec3(.030,.031,.034), vec3(.060,.062,.066), smoothstep(-.004,-.010,k)); rough = .55; sheen = .4; weave = .5; cloth_ = P.xz;
    vec3 d = vec3(ax,P.yz)-vec3(.5857,.012,.0860); float t = dot(d,vec3(.7220,0.,-.6919)), a = dot(d,vec3(.6919,0.,.7220)); H = .0035*keep(.03)*crest(n3(P*42.))*step(t,.09);
    float kn = smoothstep(.006,.010,k)*smoothstep(.030,.027,abs(t-.066)); alb = mix(alb, RED, kn*smoothstep(.036,.033,abs(a))); H += .0025*keep(.02)*kn*abs(sin(t*260.));
    alb = mix(alb, WEB, thin_(t+.012,.010)); alb = mix(alb, CHALK, thin_(t+.045,.0025)); seam(t+.028, a+k, 1.);
  } else if (part == 2) { // boot: rubber tread, pale midsole, leather, laces
    vec2 q = vec2(ax-(.092+.0702*.833), P.z+.878); float sole = smoothstep(-.056,-.058,q.y), tread = smoothstep(-.0755,-.0775,q.y); weave = 0.; sheen = .25; rough = .5; alb = vec3(.034,.034,.037); cloth_ = P.xy;
    H = .0016*keep(.02)*n3(P*70.); float toe = smoothstep(-.135,-.139,P.y+q.y*.4); alb = mix(alb, vec3(.05), toe); seam(P.y+q.y*.4+.133, q.x+q.y, 1.-sole); seam(P.y-.035+q.y*.3, q.y+q.x, 1.-sole);
    float lace = smoothstep(.026,.023,abs(q.x))*step(P.y,-.02)*step(-.03,q.y); alb = mix(alb, vec3(.012), lace); alb = mix(alb, vec3(.20), lace*thin_(fract((P.z*1.+P.y*.55)*52.+abs(q.x)*9.)/52.-.0096,.0022));
    alb = mix(alb, RED, thin_(q.y-.090,.007)); alb = mix(alb, WEB, smoothstep(.098-px,.098+px,q.y));
    alb = mix(alb, vec3(.26,.27,.28), sole); alb = mix(alb, RED*.9, sole*thin_(q.y+.0605,.0018)); rough = mix(rough,.7,sole);
    float lug = step(.0, sin(P.y*260.)); vec3 rub = mix(vec3(.030), vec3(.085), lug*.5); rub = mix(rub, RED*.75, smoothstep(.024,.021,abs(q.x))*(smoothstep(.034,.031,abs(P.y+.125))+smoothstep(.026,.023,abs(P.y-.045)))); alb = mix(alb, rub, tread); rough = mix(rough,.8,tread);
    H += tread*.003*keep(.02)*lug; ao *= 1.-.45*tread*(1.-lug);
  } else if (part == 3) { // helmet: lacquer over paint, rubber lip and gasket
    alb = RED; rough = .30; coat = 1.; sheen = 0.; float pt = port(P.yz);
    float crown = ax+.1*max(0.,.1-P.y), up = smoothstep(.70,.72,P.z+max(0.,-P.y)*.0);
    float swoop = P.z-.70-.55*max(0.,P.y+.02)+.9*P.y*P.y; // white flash from the temple to the nape
    alb = mix(alb, INK, smoothstep(px,-px,swoop+.030)); alb = mix(alb, CHALK, smoothstep(px,-px,abs(swoop+.016)-.012)*smoothstep(-.10,-.09,P.y)); alb = mix(alb, CHALK, thin_(swoop-.004,.0022)*smoothstep(-.10,-.09,P.y));
    alb = mix(alb, INK, up*smoothstep(px,-px,crown-.026)); alb = mix(alb, CHALK, up*thin_(crown-.032,.0045));
    float slot = smoothstep(px,-px,abs(ax-.05-.12*max(0.,.82-P.z))-.006)*smoothstep(.03,.05,P.y)*smoothstep(.70,.715,P.z)*smoothstep(.848,.835,P.z); alb = mix(alb, vec3(.006), slot); coat *= 1.-slot;
    float rub = max(smoothstep(px,-px,P.z-.6465), smoothstep(px,-px,pt-.0065)*step(P.y,.03)); rub = max(rub, step(P.y,-.14)*smoothstep(.057,.05,ax)*smoothstep(.012,.009,abs(P.z-.664)));
    alb = mix(alb, vec3(.016), rub); coat *= 1.-rub; rough = mix(rough,.6,rub); ao *= 1.-.4*smoothstep(.010,.006,pt)*step(P.y,.03);
    float piv = length(P.yz-vec2(.034,.756)); float pin = smoothstep(.0172+px,.0172-px,piv)*step(.09,ax); alb = mix(alb, vec3(.34,.35,.37), pin); metal = pin; rough = mix(rough,.34,pin); coat *= 1.-pin; H -= .003*pin*(thin_(piv-.0120,.0012)+thin_(P.y-.034-(P.z-.756)*.6,.0016)*step(piv,.009)); 
  } else if (part == 4) { // visor: smoked mirror, a black border where it is glued to its frame
    float pt = port(P.yz); alb = vec3(.004,.005,.007); rough = .05; coat = 2.; sheen = 0.; f0 = .20; float frit = smoothstep(-.0085-px,-.0085+px,pt); f0 = mix(f0,.05,frit); ao = mix(1.,.55,smoothstep(-.012,.0,pt));
  } else if (part == 5) { // container
    float back = .124+.028*smoothstep(0.,.2,P.z)*smoothstep(.52,.3,P.z), y = P.y-back, flat_ = smoothstep(.028,.036,y); weave = 1.4; rough = .58; alb = INK*1.25; cloth_ = abs(vC.y) > .6 ? P.xz : P.yz;
    bool res = P.z > .274; float f = res ? .092-.45*max(0.,P.z-.31) : .088-.35*abs(P.z-.17), lip = res ? P.z-.287 : .262-P.z, e1 = min(f-ax,lip), e2 = min(f-.026-ax, min(lip-.012, res ? .42-P.z : P.z-.09));
    float yoke = step(y,.028)*step(.40,P.z); H = .003*keep(.05)*n3(P*vec3(26.,26.,19.));
    alb = mix(alb, GREY*1.05, flat_*smoothstep(-px,px,e1)); alb = mix(alb, res ? RED : GREY*.62, flat_*smoothstep(-px,px,e2));
    alb = mix(alb, CHALK*.9, flat_*thin_(e1,.0026)); if (flat_ > .5) { seam(e1-.007, P.z+P.x, 1.); seam(e2-.005, P.z+P.x, 1.); }
    float rim = abs(y-.026)-.0035; alb = mix(alb, RED, smoothstep(px,-px,rim)*(1.-yoke)*step(.05,P.z)*step(y,.05)); seam(y-.036, P.z+P.x, (1.-yoke)*step(ax,.2)*step(.09,ax));
    float gap = exp(-pow((P.z-.274)/.007,2.))*step(0.,y); alb *= 1.-.6*gap; ao *= 1.-.5*gap;
    float pin = max(step(.0795,y)*step(.302,P.z)*step(P.z,.388)*step(ax,.0305), step(.0700,y)*step(.159,P.z)*step(P.z,.233)*step(ax,.0265)); alb = mix(alb, INK*1.1, pin); alb = mix(alb, CHALK*.85, pin*thin_(ax-.018,.0016)); weave *= 1.-.7*pin;
    if (P.z < .053 && y > -.004) { alb = ax > .080 || P.x < .024 ? vec3(.05) : RED; weave = 0.; rough = .5; }
    if (yoke > .5) { alb = WEB*.9; weave = 0.; thread += thin_(abs(ax-.100)-.013,.0009)*.8; H = .0008*keep(.006)*sin(P.z*900.)*sin(ax*520.); rough = .52; }
  } else if (part == 6) { alb = vec3(.022); rough = .4; sheen = 0.; alb = mix(alb, vec3(.10), step(.935,P.z)*step(-.055,P.y)); if (P.y < -.0665 && length(P.xz-vec2(.012,.927)) < .0088) { rough = .04; coat = 1.; f0 = .16; alb = vec3(.004,.006,.016); } }
  else if (part == 7) { metal = 1.; alb = vec3(.52,.53,.55); rough = .30; sheen = 0.; if (P.z < .30 && P.z > .19) { metal = P.x > 0. ? 0. : 1.; alb = P.x > 0. ? RED*1.1 : alb; rough = .38; } }
  else if (part == 10) { // wings: P = metres from the leading edge, span, panel; vC = side, seam, chord
    float gc = max(.01,vC.z), q = P.x/gc, v = P.y, span = P.z < 1.5 ? .55 : .12+.42*q, back = step(0.,vC.x), ribs = P.z < 1.5 ? 7. : 6.; thin = .45; weave = 1.; cloth_ = vec2(P.x, v*span);
    float id = floor(v*ribs), tone = .90+.20*hash12(vec2(id*3.+P.z*17., back*5.+2.)), rx = (fract(v*ribs+.5)-.5)/ribs*span, inner = step(.5/ribs,v)*step(v,1.-.5/ribs), hem = gc-P.x, aft = smoothstep(.055,.10,P.x);
    H = wingFold(vec2(P.x,v*span), gc, v, P.z + (back > .5 ? .1 : .35), 2.1, uInflate)*.8*keep(.03)*aft; cavity = H*1.5;
    float pk = inner*aft; seam(rx, P.x, pk); H += pk*uInflate*keep(.035)*.0030*exp(-abs(rx)/.016)*n2(vec2(P.x*62., id+floor(v*ribs+.5)*7.)); // gathered along the ribs
    if (P.z < 1.5) {
      float e = q + (v-.5)*.50 - .60; alb = mix(RED*tone, INK*1.15*tone, smoothstep(-.003,.003,e)); alb = mix(alb, CHALK, max(band(e+.012,.026), band(e-.052,.0075))); seam((e+.045)*gc, v*span, 1.); 
      float guard = .040-P.x; alb = mix(alb, INK*1.2, smoothstep(-px,px,guard)*smoothstep(.05,.06,v)); alb = mix(alb, CHALK, thin_(guard,.0028)*step(.05,v)); seam(guard+.006, v*span, step(.05,v));
      alb = mix(alb, INK*1.2, smoothstep(.955,.959,v)); alb = mix(alb, CHALK, band(v-.948,.007)); seam((v-.93)*span, P.x, 1.);
      float mouth = uInflate*(1.-back)*smoothstep(.098,.104,P.x)*smoothstep(.155,.149,P.x)*smoothstep(.40,.46,1.-vC.y)*step(.09,v)*step(v,.9);
      alb = mix(alb, vec3(.004), mouth); sheen *= 1.-mouth; thin *= 1.-mouth; ao *= 1.-.75*mouth; weave *= 1.-mouth;
      alb = mix(alb, CHALK*.8, uInflate*(1.-back)*thin_(P.x-.096,.0035)*step(.09,v)*step(v,.9)*smoothstep(.40,.46,1.-vC.y));
      ao *= 1.-.30*exp(-v*span/.03)*aft;
    } else {
      float s = abs(v-.5); alb = mix(INK*1.15*tone, RED*tone, smoothstep(.003,-.003, s-.03-.33*q)*smoothstep(.24,.245,q)); alb = mix(alb, CHALK, band(s-.045-.33*q,.012)*step(.22,q)); alb = mix(alb, CHALK, band(q-.232,.007)*step(s,.05+.33*q));
      alb = mix(alb, INK*1.15*tone, smoothstep(-.003,.003,q-.80-.25*s)); alb = mix(alb, CHALK, band(q-.795-.25*s,.006)*step(s,.03+.33*q)); seam((q-.80-.25*s)*gc-.012, v*span, 1.);
      float mouth = uInflate*(1.-back)*smoothstep(.10,.106,P.x)*smoothstep(.142,.136,P.x)*smoothstep(.45,.5,1.-vC.y);
      alb = mix(alb, vec3(.004), mouth); sheen *= 1.-mouth; thin *= 1.-mouth; ao *= 1.-.7*mouth;
    }
    // the hem: doubled cloth with a tape in it, bound in white
    float hx = hem-.030; seam(hx, v*span, 1.); H += .0012*keep(.03)*smoothstep(.002,-.002,hx); alb = mix(alb, CHALK*.92, smoothstep(.0085+px*.5,.0085-px*.5,hem)); thin *= mix(1.,.35,smoothstep(.032,.028,hem)); alb *= 1.-.45*pk*exp(-rx*rx/2.2e-5)*(1.-.4*uSunVis);
  }${CANOPY_PAINT} else { alb = vC; sheen = 0.; rough = .8; }
  bool suit_ = part < 11;
  if (suit_) {
    if (weave > 0.) { // ripstop grid, and the grime of a few seasons
      vec2 r = abs(fract(cloth_*170.)-.5); float fade = keep(.0036)*weave, line = smoothstep(.34,.48,max(r.x,r.y)); H += .00022*fade*line; alb *= 1. + fade*(.24*line - .06);
    }
    vec3 dt = texture(uDetail, cloth_*1.7).rgb; float dirt = dt.b; alb *= .86+.28*dirt; rough = clamp(rough+.18*(dirt-.5),.05,1.);
    if (coat < .5) { alb = mix(alb, alb*.8+vec3(.018,.017,.015), smoothstep(.55,.8,texture(uDetail, cloth_*6.3+.3).b)*.5); }
    alb *= 1.-.5*groove; ao *= 1.-.3*groove; alb = mix(alb, alb*.7+.16, clamp(thread,0.,1.)*keep(.006));
    ao *= clamp(1.+cavity*85., .42, 1.12);
    // bend the normal by the height field (Mikkelsen)
    vec3 dx = dFdx(vRel), dy = dFdy(vRel), a = cross(dy,N), b = cross(N,dx); float det = dot(dx,a); vec3 gr = (dFdx(H)*a + dFdy(H)*b)*(det < 0. ? -1. : 1.);
    float m = length(gr)/max(1e-9,abs(det)); gr *= min(1., 1.3/max(m,1e-6)); N = normalize(abs(det)*N - gr*face_); if (dot(N,V) < .02) N = normalize(N + V*(.02-dot(N,V)));
  } else {
    if (sheen > .4) { vec2 h = abs(N.y) > .5 ? P.xz : P.yz; float dirt = texture(uDetail, h*1.7).b; alb *= .82+.36*dirt; rough = clamp(rough+.12*(dirt-.5),.3,1.); }
    alb = mix(alb, alb*1.5+.05, clamp(stitch,0.,1.)*near*.8);
  }
  float cs = heroShadow(vRel + Ng*(suit_ ? mix(.028,.010,smoothstep(.0,.45,dot(Ng,SUN))) : .010), .0008); float sh = mix(cs, 1., part == 11 ? .6 : 0.)*uSunVis;
  float nlr = dot(N,SUN), nl = max(0.,nlr), nv = max(.02,dot(N,V)); vec3 Hv = normalize(SUN+V); float nh = max(0.,dot(N,Hv)), vh = max(0.,dot(V,Hv));
  float snowy = smoothstep(700.,1300.,uCam.y);
  vec3 snow = SUNLIGHT*.13*uSunVis, amb;
  if (suit_) { // sky above, sunlit snow or grass below, the bright side of the valley against the dark wall
    vec3 low = mix(snow*vec3(.45,.55,.28), snow*vec3(.95,1.,1.12), snowy)+SKYLIGHT*.30; amb = mix(low, SKYLIGHT*1.55, smoothstep(-1.,1.,N.y));
    amb *= .92+.42*dot(N, vec3(.62,.12,-.77)); amb *= 1.25;
  } else amb = mix(snow*vec3(.8,.85,1.), SKYLIGHT*1.5, .5+.5*N.y)*1.4;
  ao = ao*ao*.75+.25*ao;
  nl *= clamp((dot(Ng,SUN)+.12)*6.,0.,1.);
  vec3 dif = alb*(1.-metal), F0 = mix(vec3(f0), alb, metal);
  vec3 col = dif/PI*(SUNLIGHT*nl*sh + amb*ao);
  col += dif/PI*SUNLIGHT*max(0.,-nlr)*uSunVis*thin*(part == 11 ? .47 : .30); // light through the cloth
  vec3 F = F0+(1.-F0)*pow(1.-vh,5.);
  if (coat < 1.5) col += SUNLIGHT*sh*nl*ggx(nh,rough)*vis(nl,nv,rough)*F;
  // Charlie sheen: fibres catch light at grazing angles
  if (sheen > 0.) { float s2 = max(0.,1.-nh*nh), ia = 1./.45; float D = (2.+ia)*pow(s2,ia*.5)/(2.*PI);
    vec3 sc = mix(vec3(suit_ ? .022 : .05), alb, .7)*sheen; col += SUNLIGHT*sh*nl*D*sc/(4.*(nl+nv-nl*nv)+.02) + amb/PI*sc*pow(1.-nv,3.)*1.6*ao; }
  if (suit_) { // what the surroundings leave on every surface, dull or not: this is what gives black cloth its shape
    vec3 R = reflect(-V,N); float so = clamp(pow(nv+ao,2.)-1.+ao,0.,1.);
    vec4 r = rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04); float a4 = min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y; vec2 AB = vec2(-1.04,1.04)*a4+r.zw;
    vec3 env = coat > .5 ? around(R,snowy) : mix(mix(snow*mix(vec3(.3,.4,.2),vec3(1.),snowy)*.45+vec3(.16,.18,.21), vec3(.80,.92,1.08), smoothstep(-.5,.15,R.y)), SKYLIGHT*.42, smoothstep(.1,.9,R.y));
    col += env*(F0*AB.x+AB.y)*so*(coat > .5 ? 0. : 1.4);
    if (coat > .5) {
      float base = max(f0,.05), Fc = base+(1.-base)*pow(1.-nv,5.); vec3 tint = coat > 1.5 ? mix(vec3(.72,.88,1.12), vec3(1.12,.86,.62), smoothstep(.2,.9,1.-nv)) : vec3(1.);
      if (coat > 1.5) { // a second, dimmer picture from the inside of the pane, and the dark of the padding behind it
        vec3 R2 = reflect(-V, normalize(N+.12*vec3(.3,1.,.2))); col += around(R2,snowy)*.05*(1.-Fc); }
      col = col*(1.-Fc*min(coat,1.)) + (env*tint*mix(ao,1.,.4) + SUNLIGHT*sh*ggx(nh,.08)*vis(nl,nv,.08)*nl)*Fc*min(coat,1.);
    }
  } else if (coat > 0.) {
    float Fc = .05+.95*pow(1.-nv,5.); col = col*(1.-Fc) + SKYLIGHT*.3*Fc;
  }
  o = vec4(aerial(min(col,vec3(300.)), uCam.y, -V, dist),0.);
}`;
/** An earlier flight beside the player's: the same pilot in plain blue. The mountain shows through, but never the far side of the body. */
const GHOST = `in vec3 vRel; out vec4 o; uniform float uSunVis; uniform vec3 uCam;
${ATMOS}
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist, N = normalize(cross(dFdx(vRel), dFdy(vRel))); if (dot(N,V) < 0.) N = -N;
  vec3 alb = mix(vec3(.030,.095,.22), vec3(.22,.32,.42), pow(1.-max(0.,dot(N,V)),2.)); float nl = dot(N,SUN); vec3 direct = alb/PI*SUNLIGHT*(max(0.,nl)+.4*max(0.,-nl))*uSunVis;
  vec3 col = direct + alb/PI*SKYLIGHT*(1.1+.5*N.y); o = vec4(aerial(col, uCam.y, -V, dist), sunShare(direct, col));
}`;
/** Drawn after the lens pass, into light; where a level has no such pass they come last and are graded here. */
const LINES = `${DEPTH}${Q.lens[0] + Q.lens[1] > 0 ? "" : GRADE}uniform sampler2D uDepth; uniform vec2 uRes, uJit;
${FS.replace("void main(){", `void main(){
  if (viewZ(gl_FragCoord.z) > viewZ(textureLod(uDepth, gl_FragCoord.xy/uRes+uJit, 0.).r)*1.002+.02) discard;`).replace(/,0\.\);\s*\}$/, `,clamp(max(vB.y,.5)+.5-abs(vB.x),0.,1.)*min(1.,vB.y*2.));\n${Q.lens[0] + Q.lens[1] > 0 ? "" : "o.rgb = grade(o.rgb, gl_FragCoord.xy/uRes);"}}`)}`;

const [GX, GV] = Q.pilot.wing; // on "high" 12 steps per cell of the arm wings
const wingGrid = () => {
  const v: number[] = [];
  const i: number[] = [];
  for (const k of [0, 1, 2])
    for (const side of [1, -1]) {
      const base = v.length / 4;
      for (let b = 0; b <= GV; b++) for (let a = 0; a <= GX; a++) v.push(a / GX, b / GV, side, k);
      for (let b = 0; b < GV; b++)
        for (let a = 0; a < GX; a++) {
          const q = base + b * (GX + 1) + a;
          i.push(q, q + 1, q + GX + 1, q + 1, q + GX + 2, q + GX + 1);
        }
    }
  const fine = i.length;
  // every other line of the grid, for passes that only need the place
  for (let base = 0; base < v.length / 4; base += (GV + 1) * (GX + 1))
    for (let b = 0; b < GV; b += 2)
      for (let a = 0; a < GX; a += 2) {
        const q = base + b * (GX + 1) + a;
        const up = q + 2 * (GX + 1);
        i.push(q, q + 2, up, q + 2, up + 2, up);
      }
  return { v: new Float32Array(v), i: new Uint32Array(i), fine };
};
/** Two sets of triangles over the same corners, one after the other in the index buffer. */
interface Lod {
  mesh: Mesh;
  fine: number;
}

export class Hero {
  eye: Vec3 = [0, 0, 0];
  private flying = false;
  private body: Lod;
  private wings: Lod;
  private lines: Program;
  private firstLine: number;
  private sail: Mesh;
  private progs: Record<"body" | "wing" | "sail", Program>[];
  /** uniforms of the frame before, for velocity */
  private was: U = {};
  private u: U = {};
  private moved: U = {};
  private pairs: Record<string, [string, string]> = {};
  constructor(private gl: GL, mesh: BodyMesh) {
    const rough = coarser(mesh, 0.012 * Q.pilot.cell);
    const both = new Uint32Array(mesh.i.length + rough.length);
    both.set(mesh.i);
    both.set(rough, mesh.i.length);
    this.body = { mesh: createMesh(gl, [3, 3, 2, 4, 4], mesh.v, both), fine: mesh.i.length };
    const g = wingGrid();
    this.wings = { mesh: createMesh(gl, [4], g.v, g.i), fine: g.fine };
    const c = canopyMesh();
    this.sail = createMesh(gl, [4], c.v, c.i);
    this.lines = createProgram(gl, "lines", CANOPY_VS, LINES);
    this.firstLine = c.lines;
    // the shadow pass must not reference the shadow map it is writing
    this.progs = ([[FS], ["void main(){}"], [VELOCITY, moving], [GHOST], [VELOCITY, drifting]] as [string, ((v: string) => string)?][]).map(([fs, turn]) => {
      const vs = (v: string) => (fs === FS ? v : "#define BARE\n" + (turn ? turn(v) : v)); // no normals where only the place counts
      return {
        body: createProgram(gl, "body", vs(BODY_VS), fs),
        wing: createProgram(gl, "wing", vs(WING_VS), fs),
        sail: createProgram(gl, "sail", vs(CANOPY_VS), fs),
      };
    });
  }
  /** Another pilot from the same meshes and programs, with a pose and a past of their own. */
  twin(): Hero {
    return Object.assign(Object.create(this) as Hero, { u: {}, was: {}, moved: {}, flying: false });
  }
  /** Over what is there already. `seen`: 0 gone .. 1 as much there as a ghost gets. */
  drawGhost(frame: U, seen: number) {
    const gl = this.gl;
    this.u.uShadowPass = 0;
    gl.colorMask(false, false, false, false);
    this.pass(3, frame, this.u, true); // the near side alone
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.blendColor(0, 0, 0, 0.62 * seen);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    this.pass(3, frame, this.u, true);
    gl.disable(gl.BLEND);
  }
  /** `drawVelocity` for a ghost, at half its cost. */
  drawDrift(frame: U, vp: Float32Array, jit: number[], cut: boolean) {
    const past = !cut && this.was.uVPWas ? this.was : { uVPWas: vp, uHeroWas: frame.uHero! };
    this.pass(4, frame, { ...this.u, ...past, uJit: jit }, true);
    this.was = { uVPWas: vp, uHeroWas: frame.uHero! };
  }
  /** Not drawn this time: the next time it comes from nowhere. */
  forget() {
    this.was = {};
  }
  /** For the folds: which way and how far each joint is bent, in the bind space of the limb above it. */
  private folds(bones: Float32Array) {
    const out = new Float32Array(JOINTS * 4);
    const col = (b: number, c: number): Vec3 => [bones[b * 16 + c * 4]!, bones[b * 16 + c * 4 + 1]!, bones[b * 16 + c * 4 + 2]!];
    const set = (i: number, from: Bone, to: Bone, ax: Vec3) => {
      const [a, b, c] = [col(to, 0), col(to, 1), col(to, 2)];
      const w: Vec3 = [0, 1, 2].map((k) => a[k]! * ax[0] + b[k]! * ax[1] + c[k]! * ax[2]) as Vec3;
      const f: Vec3 = [dot(w, col(from, 0)), dot(w, col(from, 1)), dot(w, col(from, 2))];
      const k = dot(f, ax);
      const side = addScaled(f, ax, -k);
      const l = len(side);
      if (l > 1e-4) out.set([...scale(side, 1 / l), Math.min(1, Math.atan2(l, k) / 1.3)], i * 4);
    };
    for (const i of [0, 1]) {
      set(i, Bone.ArmL + i, Bone.ForeL + i, REST.arm[i]!);
      set(2 + i, Bone.ThighL + i, Bone.ShinL + i, REST.leg[i]!);
      set(4 + i, Bone.Chest, Bone.ArmL + i, REST.arm[i]!);
      set(6 + i, Bone.Pelvis, Bone.ThighL + i, REST.leg[i]!);
    }
    set(8, Bone.Pelvis, Bone.Chest, [0, 0, 1]);
    return out;
  }
  /** How much of each wing the limbs leave unstretched: arms against the body, legs together. */
  private slack(j: Float32Array) {
    const at = (i: number): Vec3 => [j[i * 3]!, j[i * 3 + 1]!, j[i * 3 + 2]!];
    const angle = (o: number, a: number, b: number, p = o) => Math.acos(Math.max(-1, Math.min(1, dot(norm(sub(at(a), at(o))), norm(sub(at(b), at(p)))))));
    return [1 - smoothstep(0.3, 0.95, angle(0, 2, 4)), 1 - smoothstep(0.3, 0.95, angle(7, 9, 11)), 1 - smoothstep(0.08, 0.5, angle(3, 5, 12, 10))];
  }
  update(s: Sample, f: Flight, t: Terrain) {
    const p = poseAt(s, f);
    const ev = f.events;
    this.eye = p.eye;
    this.u = {
      uBones: p.bones, uJ: p.joints, uAx: new Float32Array(p.axes.flat()), uInflate: s.inflate, uFlutter: p.flutter,
      uFold: this.folds(p.bones), uSlack: this.slack(p.joints), uLoose: 1 - 0.4 * s.inflate,
      uFist: smoothstep(ev.open - 0.7, ev.open, s.t) * (1 - smoothstep(ev.land + 1.2, ev.land + 2, s.t)),
      uUnzip: smoothstep(ev.open - 1.4, ev.open + 0.6, s.t) , uPack: smoothstep(ev.deploy + 0.3, ev.deploy + 0.9, s.t),
    };
    this.flying = s.phase >= Phase.Deploy;
    if (!this.flying) return;
    const up = s.canopyUp;
    const h = quatRotate(s.q, [0, -1, 0]);
    let F = addScaled(h, up, -dot(h, up));
    F = len(F) < 0.05 ? norm(cross([0, 0, 1], up)) : norm(F);
    const [a, b] = p.shoulders;
    const root = scale([a[0] + b[0], a[1] + b[1], a[2] + b[2]], 0.5);
    // the wing touches down on the slope under it
    const at: Vec3 = [s.p[0] + up[0] * 4, 0, s.p[2] + up[2] * 4];
    const n = normalAt(t, at[0], at[2], 3);
    const o: Vec3 = sub([at[0], heightAt(t, at[0], at[2]), at[2]], s.p);
    const since = s.t - ev.deploy;
    const v = len(s.v);
    const air = v > 1 ? scale(s.v, -1 / v) : norm([-F[0], -0.35, -F[2]]);
    const j = p.joints;
    Object.assign(this.u, {
      uCU: up, uCF: F, uCR: cross(F, up), uCRoot: root, 
      // the canopy counts from the pilot's left, the rig from the right
      uSh: new Float32Array([...b, ...a]), uGrip: new Float32Array([j[39]!, j[40]!, j[41]!, j[18]!, j[19]!, j[20]!]),
      uAir: air, uGround: [...n, dot(n, o)], uBrake: [Math.min(1, s.brake + 0.5 * Math.max(0, -s.bank)), Math.min(1, s.brake + 0.5 * Math.max(0, s.bank))],
      uChute: s.chute, uOut: smoothstep(0, 0.85, since), uSlide: smoothstep(1.5, 4.4, since), uWind: smoothstep(3, 12, v),
    });
  }
  private lod({ mesh, fine }: Lod, rough: boolean) {
    const gl = this.gl;
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, rough ? mesh.count - fine : fine, gl.UNSIGNED_INT, rough ? fine * 4 : 0);
  }
  private pass(kind: number, frame: U, own: U, rough: boolean) {
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    const progs = this.progs[kind]!;
    use(gl, progs.body, frame, own);
    this.lod(this.body, rough);
    use(gl, progs.wing, frame, own);
    this.lod(this.wings, kind > 0);
    if (!this.flying) return;
    use(gl, progs.sail, frame, own);
    drawMesh(gl, this.sail);
  }
  draw(frame: U) {
    this.u.uShadowPass = 0;
    // once a pixel covers most of a cell the smaller triangles are only cost
    this.pass(0, frame, this.u, len(frame.uHero as Vec3) * (frame.uPix as number) > 0.008);
  }
  /** Suspension lines are thinner than a pixel: drawn last, at output size, with their coverage as opacity. */
  drawLines(frame: U) {
    if (!this.flying) return;
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    this.u.uShadowPass = 0;
    use(gl, this.lines, frame, this.u, { uThin: 2 });
    gl.bindVertexArray(this.sail.vao);
    gl.drawElements(gl.TRIANGLES, this.sail.count - this.firstLine, gl.UNSIGNED_INT, this.firstLine * 4);
    gl.disable(gl.BLEND);
  }
  drawShadow(frame: U) {
    this.u.uShadowPass = 1;
    this.pass(1, frame, this.u, true);
  }
  /** Screen motion since the frame before. `vp` is this frame's matrix without jitter, kept for the next; `cut` drops the old pose. */
  drawVelocity(frame: U, vp: Float32Array, jit: number[], cut: boolean) {
    this.u.uShadowPass = 0;
    const kept: U = { ...frame, ...this.u, uVP: vp };
    const own = this.moved;
    own.uJit = jit;
    for (const k in kept) {
      const n = (this.pairs[k] ??= [k + "_0", k + "_1"]);
      own[n[0]] = k === "uVP" ? frame.uVP! : kept[k]!;
      own[n[1]] = (cut ? kept : this.was)[k] ?? kept[k]!;
    }
    this.pass(2, own, {}, true);
    this.was = kept;
  }
}
