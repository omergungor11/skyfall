import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT } from "../gfx/glsl";
import { rng } from "../math/noise";
import type { Touch } from "../play/near";

type U = Record<string, UniformValue>;

/** Seconds a puff lives, puffs and crumbs per touch (sixty touches a second), and wisps of drifting snow round the camera. */
export const LIFE = 2.4;
const PUFFS = 32;
const CRUMBS = 12;
const WISPS = 420;
const FLOATS = 12;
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
  private powder: Program;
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
    const inst = { buffer: this.buffer, layout: [4, 4, 4] };
    this.puffs = createMesh(gl, [4, 2], quads(PUFFS), undefined, inst);
    this.crumbs = createMesh(gl, [4, 2], quads(CRUMBS), undefined, inst);
    this.wisps = createMesh(gl, [4, 2], quads(WISPS));
    this.powder = createProgram(gl, "powder", POWDER_VS, SOFT_FS);
    this.drift = createProgram(gl, "drift", DRIFT_VS, SOFT_FS);
    this.grit = createProgram(gl, "grit", GRIT_VS, GRIT_FS);
  }

  update(touches: readonly Touch[]) {
    this.n = Math.min(MOST, touches.length);
    if (!this.n) return;
    touches.slice(-this.n).forEach((k, i) => this.data.set([...k.p, k.lift, ...k.n, k.snow, ...k.v, k.t], i * FLOATS));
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

  /** Crumbs of snow and stone, drawn with the scene. */
  draw(frame: U) {
    if (!this.n) return;
    const gl = this.gl;
    this.blend(true);
    gl.depthMask(false);
    use(gl, this.grit, frame);
    drawMesh(gl, this.crumbs, this.n);
    gl.depthMask(true);
    this.blend(false);
  }

  /** The soft part, into the half-size cloud layer: it fades where it meets a surface, and occlusion leaves it alone. */
  drawSoft(frame: U, maps: U, src: U, grip: number) {
    if (!this.n && grip < 0.05) return;
    const gl = this.gl;
    this.blend(true);
    const own = { ...src, uGrip: grip, uMip: 0 };
    if (grip >= 0.05) {
      use(gl, this.drift, frame, maps, own);
      drawMesh(gl, this.wisps);
    }
    if (this.n) {
      use(gl, this.powder, frame, maps, own);
      drawMesh(gl, this.puffs, this.n);
    }
    this.blend(false);
  }
}

const HEAD = `layout(location=0) in vec4 aS; layout(location=1) in vec2 aQ; uniform mat4 uVP; uniform vec3 uCam; uniform float uTime, uPix; ${DEPTH}`;
const TOUCH = `layout(location=2) in vec4 iP; layout(location=3) in vec4 iN; layout(location=4) in vec4 iV;
// every touch scatters its own way: with the same offsets each time, a puff would draw a line along the track
vec4 own(){ return vec4(aS.x, fract(aS.yzw + fract(iV.w*60.*vec3(.7548777,.5698403,.3141593)))); }`;
/** Soft card: camera-facing, handed to SOFT_FS with everything it needs to look like a cloud of something. */
const CARD = `out vec2 vQ; out vec3 vRel, vTone; out float vA, vSeed, vSize, vUp;
void card(vec3 at, vec3 along, vec2 size, float a, float seed, vec3 tone){
  vRel = at - uCam; float d = length(vRel); a *= smoothstep(.7, 3., d); vA = a; vSeed = seed; vTone = tone; vSize = min(size.x,size.y); vQ = aQ; vUp = aQ.y;
  if (a < .004) { gl_Position = vec4(2.); return; }
  vec3 z = vRel/d, x = along - z*dot(along,z); float lx = length(x); x = mix(normalize(cross(z,vec3(0.,1.,0.))), x/max(lx,1e-3), step(.05,lx)); vec3 y = cross(x,z); size.x = mix(size.y, size.x, smoothstep(.05,.6,lx)); if (y.y < 0.) y = -y;
  vRel += x*aQ.x*size.x + y*aQ.y*size.y; gl_Position = logz(uVP*vec4(vRel,1.));
}`;

const POWDER_VS = `${HEAD}${HEIGHT}uniform sampler2D uPhotoS;${TOUCH}${CARD}
void main(){ vec4 S = own();
  float t = uTime - iV.w - S.x/60. + .05, side = S.y*2.-1., life = mix(.35, 1., S.w)*${LIFE.toFixed(1)};
  if (t < 0. || t > life) { vA = 0.; gl_Position = vec4(2.); return; }
  float r1 = fract(S.y*7.), r2 = S.z, r3 = fract(S.w*7.3+S.z*3.1);
  // white where the ground is: the photograph knows old snow that the slope alone would not tell
  vec3 ph = textureLod(uPhotoS, (iP.xz-ST.xy)/ST.zw, 3.).rgb; float lum = dot(ph, vec3(.3,.55,.15));
  float snow = max(iN.w, smoothstep(.30,.50,lum)*smoothstep(.4,.15,(max(ph.r,ph.b)-min(ph.r,ph.b))/max(.05,lum))*smoothstep(700.,1200.,iP.y));
  vec3 n = iN.xyz, R = normalize(cross(iV.xyz, n) + 1e-5);
  // the air is pushed down and leaves sideways along the ground, rolling up at the outside; it lifts in gusts, not in a ribbon
  vec2 g = (iP.xz + iV.xz*S.x/60.)/2.1 + R.xz*side*.8, gi = floor(g), gf = g-gi; gf *= gf*(3.-2.*gf);
#define RND(o) fract(sin(dot(gi+o, vec2(12.99,78.23)))*43758.5)
  float gust = mix(mix(RND(vec2(0.)),RND(vec2(1.,0.)),gf.x), mix(RND(vec2(0.,1.)),RND(vec2(1.)),gf.x), gf.y);
  float k = 3.1, e = (1.-exp(-k*t))/k, wide = 2.2+gust;
  vec3 p = iP.xyz + iV.xyz*(S.x/60. + .02) + R*side*wide;
  p += (R*side*mix(2.,11.,r2) + n*mix(.6,6.5,r3*r3)*(.4+.9*gust) + iV.xyz*mix(.02,.45,r3*r2))*e;
  p += (vec3(-1.2,.15,.6) + .6*vec3(sin(r1*40.+t*2.1), .6*sin(r2*40.+t*2.7), cos(r3*40.+t*1.9)))*t - n*.22*t*t;
  float size = mix(.22,.6,r2) + mix(.6,1.5,r3)*(1.-exp(-1.4*t));
  float a = iP.w*mix(.10, .19, snow)*smoothstep(.15,.8,gust)*smoothstep(0.,.04,t)*exp(-1.1*t)*smoothstep(life, life*.4, t);
  card(p + n*size*.35, normalize(iV.xyz), vec2(size*1.9,size), a, r1*3.+r2*5., mix(vec3(.30,.26,.20), vec3(.88,.92,.97), snow));
}`;

const DRIFT_VS = `${HEAD}${HEIGHT}uniform float uGrip;${CARD}
void main(){
  // a carpet of wisps that wraps round as the camera flies over it, lying on the snow and moving with the wind
  const float B = 52.; vec2 w = vec2(5.5,-2.6)*mix(.6,1.3,aS.w);
  vec2 q = mod(aS.xy*vec2(1.,1.)*B + aS.zw*vec2(37.,0.) + w*uTime - uCam.xz, B) - B*.5, g = q + uCam.xz;
  float d = length(q); vec3 n; float sun, ao; surface(g, n, sun, ao);
  float line = smoothstep(1050.,2050.,uCam.y), snow = smoothstep(mix(1.02,.68,line)-.12, mix(1.02,.68,line)+.05, n.y)*smoothstep(.3,.6,line);
  float y = heightAt(g, false), up = mix(.10,.8,aS.z*aS.z);
  float a = uGrip*snow*(.35+.65*sun)*mix(.30,.12,aS.z)*smoothstep(B*.5,B*.28,d);
  card(vec3(g.x, y+up, g.y), normalize(vec3(-q.y,0.,q.x)), vec2(mix(.8,2.1,aS.w), mix(.22,.5,aS.z)), a, aS.z*5.+aS.w, vec3(.88,.92,.97));
}`;

const SOFT_FS = `in vec2 vQ; in vec3 vRel, vTone; in float vA, vSeed, vSize, vUp; out vec4 o;
uniform sampler2D uDetail, uDepth; uniform float uSunVis; uniform vec3 uCam;
${DEPTH}${ATMOS}
void main(){
  float r = dot(vQ,vQ); if (r > 1.) discard;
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
