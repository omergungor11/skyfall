import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT } from "../gfx/glsl";
import { rng } from "../math/noise";
import type { Touch } from "../play/near";

type U = Record<string, UniformValue>;

/** Seconds a puff lives, puffs and crumbs per touch (sixty touches a second), and wisps of drifting snow round the camera. */
export const LIFE = 2.4;
const PUFFS = 24;
const CRUMBS = 12;
const WISPS = 850;
const WAKE = 26;
const CHIPS = 1500;
const FLOATS = 20;
const MOST = Math.ceil(LIFE * 60) + 4;

/**
 * What a suit passing close lifts off the mountain: powder or dust, crumbs of it, and the snow that already
 * drifts along the ground. Every grain is a closed-form path from the recorded instant that raised it.
 */
export class Spray {
  private buffer: WebGLBuffer;
  private data = new Float32Array(MOST * FLOATS);
  private puffs: Mesh;
  private crumbs: Mesh;
  private wisps: Mesh;
  private wake: Mesh;
  private chips: Mesh;
  private powder: Program;
  private curl: Program;
  private rush: Program;
  private grit: Program;
  private drift: Program;
  private n = 0;

  constructor(private gl: GL) {
    const r = rng(613);
    const quads = (n: number) => {
      const v: number[] = [];
      for (let i = 0; i < n; i++) {
        const s = [(i + r()) / n, r(), r(), r()];
        for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, -1], [1, 1], [-1, 1]]) v.push(...s, x!, y!);
      }
      return new Float32Array(v);
    };
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    const inst = { buffer: this.buffer, layout: [4, 4, 4, 4, 4] };
    this.puffs = createMesh(gl, [4, 2], quads(PUFFS), undefined, inst);
    this.crumbs = createMesh(gl, [4, 2], quads(CRUMBS), undefined, inst);
    this.wisps = createMesh(gl, [4, 2], quads(WISPS));
    this.wake = createMesh(gl, [4, 2], quads(WAKE), undefined, inst);
    this.chips = createMesh(gl, [4, 2], quads(CHIPS));
    this.curl = createProgram(gl, "wake", WAKE_VS, SOFT_FS);
    this.rush = createProgram(gl, "rush", RUSH_VS, GRIT_FS);
    this.powder = createProgram(gl, "powder", POWDER_VS, SOFT_FS);
    this.drift = createProgram(gl, "drift", DRIFT_VS, SOFT_FS);
    this.grit = createProgram(gl, "grit", GRIT_VS, GRIT_FS);
  }

  update(touches: readonly Touch[]) {
    this.n = Math.min(MOST, touches.length);
    if (!this.n) return;
    touches.slice(-this.n).forEach((k, i) => this.data.set([...k.p, k.lift, ...k.n, k.snow, ...k.v, k.t, ...k.c, 0, ...k.r, 0], i * FLOATS));
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * FLOATS);
  }

  private blend(on: boolean) {
    const gl = this.gl;
    if (on) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    } else gl.disable(gl.BLEND);
  }

  /** Crumbs of snow and stone, drawn with the scene: those the suit raises, and those in the air that the lens flies through. */
  draw(frame: U, maps: U, grip: number, burst: number) {
    if (!this.n && grip < 0.05) return;
    const gl = this.gl;
    this.blend(true);
    gl.depthMask(false);
    if (grip >= 0.05) {
      use(gl, this.rush, frame, maps, { uGrip: grip, uBurst: burst });
      drawMesh(gl, this.chips);
    }
    if (this.n) {
      use(gl, this.grit, frame);
      drawMesh(gl, this.crumbs, this.n);
    }
    gl.depthMask(true);
    this.blend(false);
  }

  /** The soft part, into the half-size cloud layer: it fades where it meets a surface, and occlusion leaves it alone. */
  drawSoft(frame: U, maps: U, src: U, grip: number, burst: number) {
    if (!this.n && grip < 0.05) return;
    const gl = this.gl;
    this.blend(true);
    const own = { ...src, uGrip: grip, uBurst: burst, uMip: 0 };
    if (grip >= 0.05) {
      use(gl, this.drift, frame, maps, own);
      drawMesh(gl, this.wisps);
    }
    if (this.n) {
      use(gl, this.powder, frame, maps, own);
      drawMesh(gl, this.puffs, this.n);
      use(gl, this.curl, frame, maps, own);
      drawMesh(gl, this.wake, this.n);
    }
    this.blend(false);
  }
}

const HEAD = `layout(location=0) in vec4 aS; layout(location=1) in vec2 aQ; uniform mat4 uVP; uniform vec3 uCam; uniform float uTime, uPix; ${DEPTH}`;
const TOUCH = `layout(location=2) in vec4 iP; layout(location=3) in vec4 iN; layout(location=4) in vec4 iV; layout(location=5) in vec4 iC; layout(location=6) in vec4 iR;
// every touch scatters its own way: with the same offsets each time, a puff would draw a line along the track
vec4 own(){ return vec4(aS.x, fract(aS.yzw + fract(iV.w*60.*vec3(.7548777,.5698403,.3141593)))); }`;
/** Soft card: camera-facing, handed to SOFT_FS with everything it needs to look like a cloud of something. */
const CARD = `out vec2 vQ; out vec3 vRel, vTone; out float vA, vSeed, vSize, vUp;
void card(vec3 at, vec3 along, vec2 size, float a, float seed, vec3 tone){
  vRel = at - uCam; float d = length(vRel); a *= smoothstep(.7, 3., d); vA = a; vSeed = seed; vTone = tone; vSize = min(size.x,size.y); vQ = aQ; vUp = aQ.y;
  if (a < .008) { gl_Position = vec4(2.); return; }
  vec3 z = vRel/d, x = along - z*dot(along,z); float lx = length(x); x = mix(normalize(cross(z,vec3(0.,1.,0.))), x/max(lx,1e-3), step(.05,lx)); vec3 y = cross(x,z); size.x = mix(size.y, size.x, lx); if (y.y < 0.) y = -y;
  vRel += x*aQ.x*size.x + y*aQ.y*size.y; gl_Position = logz(uVP*vec4(vRel,1.));
}`;

/** What lies at a place, 0 rock and turf .. 1 snow: the ground's own rule of thumb, and the photograph for old snow. */
const SNOW = `${HEIGHT}uniform sampler2D uPhotoS;
float white(vec2 p, float y){ vec3 ph = textureLod(uPhotoS, (p-ST.xy)/ST.zw, 3.).rgb; float lum = dot(ph, vec3(.3,.55,.15));
  return smoothstep(.36,.56,lum)*smoothstep(.34,.13,(max(ph.r,ph.b)-min(ph.r,ph.b))/max(.05,lum))*smoothstep(700.,1200.,y); }
float snowAt(vec2 p, float y, float up){ float line = smoothstep(1050.,2050.,y), e = mix(1.04,.70,line)-.05; return max(smoothstep(e-.08,e+.06,up)*smoothstep(0.,.12,line), white(p,y)); }`;
const DUST = `vec3(.36,.29,.20)`, POWDER = `vec3(.88,.92,.97)`;

const POWDER_VS = `${HEAD}${SNOW}${TOUCH}${CARD}
void main(){ vec4 S = own();
  float t = uTime - iV.w - S.x/60. + .05, side = S.y*2.-1., life = mix(.35, 1., S.w)*${LIFE.toFixed(1)};
  if (t < 0. || t > life) { vA = 0.; gl_Position = vec4(2.); return; }
  float r1 = fract(S.y*7.), r2 = S.z, r3 = fract(S.w*7.3+S.z*3.1);
  float snow = max(iN.w, white(iP.xz, iP.y));
  vec3 n = iN.xyz, R = normalize(cross(iV.xyz, n) + 1e-5);
  // the air is pushed down and leaves sideways along the ground, rolling up at the outside; it lifts in gusts, not in a ribbon
  vec2 g = (iP.xz + iV.xz*S.x/60.)/2.1 + R.xz*side*.8, gi = floor(g), gf = g-gi; gf *= gf*(3.-2.*gf);
#define RND(o) fract(sin(dot(gi+o, vec2(12.99,78.23)))*43758.5)
  float gust = mix(mix(RND(vec2(0.)),RND(vec2(1.,0.)),gf.x), mix(RND(vec2(0.,1.)),RND(vec2(1.)),gf.x), gf.y);
  float k = 3.1, e = (1.-exp(-k*t))/k, wide = 2.2+gust;
  vec3 p = iP.xyz + iV.xyz*(S.x/60. + .02) + R*side*wide;
  p += (R*side*mix(2.,11.,r2) + n*mix(.6,6.5,r3*r3)*(.4+.9*gust) + iV.xyz*mix(.05,1.5,r3*r2))*e;
  p += (vec3(-1.2,.15,.6) + .6*vec3(sin(r1*40.+t*2.1), .6*sin(r2*40.+t*2.7), cos(r3*40.+t*1.9)))*t - n*.22*t*t;
  float size = mix(.22,.6,r2) + mix(.6,1.5,r3)*(1.-exp(-1.4*t));
  float a = iP.w*mix(.125, .235, snow)*smoothstep(.15,.8,gust)*smoothstep(0.,.04,t)*exp(-1.1*t)*smoothstep(life, life*.4, t);
  card(p + n*size*.35, normalize(iV.xyz), vec2(size*1.9,size), a, r1*3.+r2*5., mix(${DUST}, ${POWDER}, snow));
}`;

/** Off each wing tip, in the air the pilot drags along: it lags, widens and turns over as it falls behind, past both sides of the lens. */
const WAKE_VS = `${HEAD}${SNOW}${TOUCH}${CARD}
void main(){ vec4 S = own();
  float t = uTime - iV.w - S.x/60.; if (t < 0. || t > .55) { vA = 0.; gl_Position = vec4(2.); return; }
  float side = S.y < .5 ? -1. : 1., r1 = fract(S.y*2.), snow = max(iN.w, white(iP.xz, iP.y));
  vec3 d = normalize(iV.xyz), R = normalize(iR.xyz), up = normalize(cross(R, d));
  float turn = side*(r1*6.28 + t*11.), wide = (.05+.10*S.z) + t*mix(.5,1.9,S.z);
  vec3 p = iC.xyz + iV.xyz*(S.x/60. + .19*(1.-exp(-5.*t))) + iR.xyz*side*(1.+.7*t) + (R*cos(turn) + up*sin(turn))*wide;
  float size = mix(.05,.13,S.w) + t*mix(.5,1.5,S.w), a = min(1.,iP.w)*mix(.125,.25,snow)*smoothstep(0.,.05,t)*exp(-2.6*t)*smoothstep(.55,.35,t);
  card(p, d, vec2(size*2.4,size), a, S.z*5.+S.w*3., mix(${DUST}, ${POWDER}, snow));
}`;

const DRIFT_VS = `${HEAD}${SNOW}uniform float uGrip, uBurst; uniform vec3 uCamVel; uniform sampler2D uDetail;${CARD}
void main(){
  // carpets that wrap round as the camera flies over them: a sheet creeping along the surface, and, nearer, what the wind has torn off it
  bool high = aS.x > .62; float B = high ? 22. : 46.; vec2 w = vec2(6.5,-3.1)*mix(.7,1.4,aS.w);
  vec2 q = mod(vec2(aS.x*7.13, aS.y)*B + aS.zw*vec2(37.,0.) + w*uTime - uCam.xz, B) - B*.5, g = q + uCam.xz;
  float d = length(q); vec3 n; float sun, ao; surface(g, n, sun, ao);
  float y = heightAt(g, false), snow = snowAt(g, y, n.y);
  // it comes in streamers drawn out along the wind, not evenly
  vec2 k = vec2(dot(g-w*uTime, normalize(w)), dot(g, normalize(vec2(-w.y,w.x))));
  float gust = smoothstep(.40,.62, textureLod(uDetail, k*vec2(.006,.035), 2.).b);
  float rise = high ? mix(.4,4.6,aS.z) : mix(.1,.9,aS.z*aS.z);
  float a = uGrip*(.4+.6*sun)*mix(.45,1.,snow)*(high ? mix(.03,.23,gust)*(1.+1.6*uBurst)*(1.-.55*aS.z) : mix(.02,.195,gust)*mix(1.,.5,aS.z))*smoothstep(B*.5,B*.3,d);
  vec3 along = high ? normalize(uCamVel+1e-4) : normalize(vec3(w.x,0.,w.y));
  vec2 size = high ? vec2(mix(1.2,2.6,aS.w), mix(.25,.7,fract(aS.w*5.))) : vec2(mix(2.6,5.5,aS.w), mix(.45,1.1,aS.z));
  card(vec3(g.x, y+rise, g.y), along, size, a, aS.z*5.+aS.w, mix(${DUST}, ${POWDER}, snow));
}`;

const SOFT_FS = `in vec2 vQ; in vec3 vRel, vTone; in float vA, vSeed, vSize, vUp; out vec4 o;
uniform sampler2D uDetail, uDepth; uniform float uSunVis; uniform vec3 uCam;
${DEPTH}${ATMOS}
void main(){
  float r = dot(vQ,vQ); if (vA*1.6*(1.-r) < .003) discard;
  // torn by noise that belongs to the puff, so that many of them read as one ragged cloud
  float n = texture(uDetail, vQ*vec2(.05,.09)+vSeed*.37).b*.5 + texture(uDetail, vQ*vec2(.16,.30)+vSeed*.71).b*.32 + texture(uDetail, vQ*vec2(.5,.9)+vSeed*.13).b*.18;
  float a = vA*smoothstep(.40,.92, n + .52*(1.-r)*(1.-r) - .18*r)*1.6*(1.-r);
  float z = viewZ(gl_FragCoord.z), s = viewZ(texelFetch(uDepth, ivec2(gl_FragCoord.xy)*2, 0).r);
  a *= clamp((s-z)/(vSize*.7), 0., 1.); if (a < .003) discard;
  float dist = length(vRel); vec3 V = vRel/dist; float k = .62+1.7*pow(max(0.,dot(V,SUN)),5.);
  vec3 col = vTone/PI*(SUNLIGHT*uSunVis*k*(.72+.28*vUp+.5*(n-.5)) + SKYLIGHT*1.25);
  o = vec4(col*a, a);
}`;

const GRIT_VS = `${HEAD}${TOUCH} uniform vec3 uCamVel; uniform vec2 uRes; out vec2 vP; out float vA; out vec3 vTone;
void main(){ vec4 S = own();
  float t = uTime - iV.w - S.x/60. + .05, side = S.y < .5 ? -1. : 1.;
  vP = aQ; vA = 0.; vTone = vec3(0.); if (t < 0. || t > 1.1) { gl_Position = vec4(2.); return; }
  float r1 = fract(S.y*2.), r2 = S.z, r3 = S.w;
  vec3 n = iN.xyz, R = normalize(cross(iV.xyz, n) + 1e-5), v0 = R*side*mix(.5,9.,r1) + n*mix(1.5,9.,r2*r2) + iV.xyz*mix(.05,.5,r3);
  float k = 1.6, e = (1.-exp(-k*t))/k;
  vec3 p = iP.xyz + iV.xyz*(S.x/60. + .02) + R*side*r2*.7 + v0*e - vec3(0.,4.6,0.)*t*t - uCam;
  // stretched along the way it moved across the picture while the shutter was open
  vec3 q = p - (v0*exp(-k*t) - vec3(0.,9.,0.)*t - uCamVel)*.0055;
  vec4 a = uVP*vec4(p,1.), b = uVP*vec4(q,1.); if (a.w < .3 || b.w < .3) { gl_Position = vec4(2.); return; }
  vec2 d = (b.xy/b.w - a.xy/a.w)*uRes; float l = length(d); vec2 u = l > .5 ? d/l : vec2(0.,1.), s = vec2(-u.y,u.x);
  float size = mix(.006,.022,r3*r3), w = max(.8, size*uRes.y/a.w); vec4 c = aQ.y > 0. ? b : a; c.xy += (s*aQ.x*w + u*aQ.y*w)/uRes*c.w;
  vA = iP.w*smoothstep(1.1,.5,t)*smoothstep(.3,1.4,a.w)*min(1., size*uRes.y/a.w*1.3+.25)*min(1., 9./max(1.,l)+.22);
  vTone = mix(vec3(.10,.095,.085), vec3(.8,.84,.9), step(r2*.8+.1, iN.w)); gl_Position = logz(c);
}`;
const GRIT_FS = `in vec2 vP; in float vA; in vec3 vTone; out vec4 o; uniform float uSunVis; ${ATMOS}
void main(){ float a = vA*(1.-vP.x*vP.x); if (a < .01) discard; o = vec4(vTone/PI*(SUNLIGHT*uSunVis*.8 + SKYLIGHT*1.2)*a, a); }`;

/** Ice and chips hanging in the air just over the ground, drawn out as the lens flies through them. */
const RUSH_VS = `${HEAD}${SNOW}uniform vec3 uCamVel; uniform vec2 uRes; uniform float uGrip, uBurst; out vec2 vP; out float vA; out vec3 vTone;
void main(){
  const float B = 15.; vP = aQ; vA = 0.; vTone = vec3(0.);
  vec3 p = mod(vec3(aS.x*61.7, aS.yz)*B + vec3(3.5,-.8,-1.7)*uTime - uCam, B) - B*.5, w = p + uCam;
  vec3 n; float sun, ao; surface(w.xz, n, sun, ao); float y = heightAt(w.xz, false), h = w.y - y, snow = snowAt(w.xz, y, n.y);
  vec4 a = uVP*vec4(p,1.), b = uVP*vec4(p + uCamVel*.017,1.);
  if (h < 0. || a.w < .35 || b.w < .35 || aS.w > mix(.4,.8,snow)+.2*uBurst) { gl_Position = vec4(2.); return; }
  vec2 d = (b.xy/b.w - a.xy/a.w)*uRes; float l = length(d); vec2 u = l > .5 ? d/l : vec2(0.,1.), s = vec2(-u.y,u.x);
  float r = fract(aS.w*17.), size = mix(.0035,.013,r*r*r), wide = max(.8, size*uRes.y/a.w); vec4 c = aQ.y > 0. ? b : a; c.xy += (s*aQ.x*wide + u*aQ.y*wide)/uRes*c.w;
  vA = uGrip*(1.+uBurst)*smoothstep(8.,1.5,h)*smoothstep(B*.5,B*.3,length(p))*smoothstep(.35,1.1,a.w)*min(1., size*uRes.y/a.w*.9+.2)*min(1., 14./max(1.,l)+.34);
  vTone = mix(mix(vec3(.10,.09,.075), vec3(.42,.38,.31), step(.5,fract(r*9.))), vec3(.92,.95,1.), step(aS.z*.7+.15, snow)); gl_Position = logz(c);
}`;
