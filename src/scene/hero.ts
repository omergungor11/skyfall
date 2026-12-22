import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH, NOISE } from "../gfx/glsl";
import { SHADOW } from "./land";
import { CANOPY_GLSL, CANOPY_PAINT, canopyMesh } from "./canopy";
import type { BodyMesh } from "./body";
import { BONES, poseAt } from "./rig";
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
uniform mat4 uBones[${BONES}]; uniform float uPack; ${VS}
void main(){
  mat4 m = uBones[int(aI.x)]*aW.x + uBones[int(aI.y)]*aW.y + uBones[int(aI.z)]*aW.z + uBones[int(aI.w)]*aW.w;
  vec3 p = aP; if (aA.y == 5. && p.y > .12) p.y = .12 + (p.y-.12)*mix(1., .5, uPack); // the empty container goes flat
  vB = aP; vC = vec3(0.); vPart = aA.y; vAO = aA.x;
  place((m*vec4(p,1.)).xyz, normalize(mat3(m)*aN));
}`;

/**
 * Ram-air wings, evaluated on the GPU from the joints. The arm sits inside the leading edge.
 * Grid: g runs from leading to trailing edge, v along the span, side = back/belly skin, k = left arm, right arm, legs.
 */
const WING_VS = `layout(location=0) in vec4 aW;
uniform vec3 uJ[14], uAx[3]; uniform float uInflate, uUnzip, uFlutter; ${VS}
float h1(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x), mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x), f.y)*2.-1.; }
vec3 seg(vec3 a, vec3 b, vec3 c, float t){ return t < .5 ? mix(a,b,t*2.) : mix(b,c,t*2.-1.); }
float gx, gc, gs; // metres from the leading edge, chord, rib seam
vec3 wing(vec2 w, float side, float k){
  float u = w.x*w.x, v = w.y; vec3 X = uAx[0], Y = uAx[1], Z = uAx[2]; vec3 a, b; float R, ribs, loose = 1.-uInflate;
  if (k < 1.5) {
    int o = int(k)*7; float d = k*2.-1.; vec3 S = uJ[o], E = uJ[o+1], W = uJ[o+2];
    vec3 dir = normalize(mix(normalize(E-S), normalize(W-E), smoothstep(.3,.7,v)));
    a = seg(S,E,W,v) + (X*(-dot(dir,Z)*d) + Z*(dot(dir,X)*d))*mix(.074,.056,v);
    vec3 root = mix(uJ[o+3],uJ[o+4],.52) + X*d*.05, tip = W - Z*.11;
    b = mix(root, tip, v) + Z*(.05+.07*uInflate)*sin(3.1416*v);
    b = mix(b, a - Z*(.20-.07*v) + Y*.03, uUnzip); R = mix(.071,.050,smoothstep(0.,.9,v)); ribs = 7.;
  } else {
    // legs: chord runs down between them, span across
    vec3 l = seg(uJ[3],uJ[4],uJ[5],u), r = seg(uJ[10],uJ[11],uJ[12],u); a = mix(l,r,v);
    float arch = sin(3.1416*v); a += Z*(.03+.10*uInflate)*arch*u*u;
    gc = .84; gx = u*gc; ribs = 6.; float c = pow(abs(sin(3.1416*ribs*v)),.7); gs = 1.-c;
    float h = mix(.085,.045,u)*pow(1.-u*u*u,.6)*smoothstep(0.,.05,u)*mix(.55,1.,uInflate);
    h *= 1.-.26*uInflate*gs*smoothstep(0.,.08,min(v,1.-v)); h += .0035*uInflate*gs*vn(vec2(gx*70.,floor(v*ribs+.5)));
    h += .016*loose*abs(vn(vec2(v*5.+u*2.,u*3.)))*arch;
    if (side < 0.) h -= .016*smoothstep(.02,.04,gx-.09)*smoothstep(.15,.13,gx)*smoothstep(.55,.8,c)*uInflate;
    float fl = uFlutter*mix(.05,.007,uInflate)*u*u*arch*vn(vec2(uTime*13.+v*3.,u*3.+7.));
    return a + Y*(side*h + fl + .02*uInflate*arch*u);
  }
  gc = max(length(b-a), .08); gx = u*gc; float n = .078, q = clamp((gx-n)/(gc-n),0.,1.);
  float c = pow(abs(sin(3.1416*ribs*v)),.7), aft = smoothstep(.0,.25,q); gs = 1.-c;
  float nose = sqrt(max(0.,1.-pow(1.-min(gx/n,1.),2.)));
  float body = mix(R, 0., pow(q,1.15)) + gc*.05*sin(3.1416*pow(q,.7))*mix(.1,1.,uInflate);
  body = mix(body*mix(.45,1.,uInflate), body, 1.-aft);
  float h = nose*body*(1.-.24*uInflate*gs*aft);
  h += aft*(1.-q)*(.0035*uInflate*gs*vn(vec2(gx*70.,floor(v*ribs+.5))) + .018*loose*abs(vn(vec2(v*4.+u*2.,u*3.5+k*9.))));
  h += .0028*nose*(1.-aft)*vn(vec2(v*46.,gx*22.+k*5.)); // sleeve creases
  if (side < 0.) h -= .016*smoothstep(.095,.108,gx)*smoothstep(.155,.142,gx)*smoothstep(.5,.75,c)*smoothstep(.05,.12,v)*smoothstep(.93,.86,v)*uInflate;
  float fl = uFlutter*mix(.06,.008,uInflate)*u*u*sin(3.1416*v)*vn(vec2(uTime*13.+k*7.+v*3.,u*3.+k));
  return mix(a,b,u) + Y*(side*h*(side > 0. ? 1. : .86) + fl + .025*uInflate*sin(3.1416*v)*u*(1.-u)*2.);
}
void main(){
  float side = aW.z, k = aW.w; const float e = .006;
  vec2 w = aW.xy; vec2 du = vec2(w.x > .5 ? -e : e, 0.), dv = vec2(0., w.y > .5 ? -e : e);
  vec3 pu = wing(w+du,side,k), pv = wing(w+dv,side,k), p = wing(w,side,k);
  vec3 n = cross((pu-p)/du.x, (pv-p)/dv.y)*(-side*(k < .5 ? -1. : 1.));
  vB = vec3(gx, w.y, k); vC = vec3(side, gs, gc); vPart = 10.; vAO = 1.-.35*gs*uInflate;
  place(p, normalize(n + 1e-9));
}`;

const CANOPY_VS = `${VS}${CANOPY_GLSL}`;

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
void main(){ ${was.join(" ")} shape(); vWas = gl_Position; ${now.join(" ")} shape(); vNow = gl_Position; }`;
};
const VELOCITY = `in vec4 vNow, vWas; out vec4 o; uniform vec2 uJit;
void main(){ o = vec4((vNow.xy/vNow.w)*.5 - uJit - (vWas.xy/vWas.w)*.5, 0., 1.); }`;

const FS = `in vec3 vRel, vN, vB, vC; in float vPart, vAO; out vec4 o; uniform float uSunVis, uTime, uInflate; uniform vec3 uCam; uniform sampler2D uDetail;
${ATMOS}${NOISE}${SHADOW}
const vec3 RED = vec3(.60,.018,.020), INK = vec3(.020,.022,.026), CHALK = vec3(.68,.69,.71), GREY = vec3(.075,.08,.09);
float band(float x, float w){ float a = fwidth(x)+1e-5; return smoothstep(w+a, w-a, abs(x)); }
float ggx(float nh, float r){ float a = r*r; a *= a; float d = nh*nh*(a-1.)+1.; return a/(PI*d*d); }
float vis(float nl, float nv, float r){ float k = (r+1.)*(r+1.)/8.; return .25/((nl*(1.-k)+k)*(nv*(1.-k)+k)); }
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist; vec3 N = normalize(vN); if (dot(N,V) < 0.) N = -N;
  vec3 alb = INK; float rough = .72, sheen = 1., f0 = .04, coat = 0., thin = 0., ao = vAO; vec3 P = vB; float near = exp(-dist*.45);
  float stitch = 0.; int part = int(vPart+.5);
  if (part == 0) { // suit
    float ax = abs(P.x), arm = smoothstep(.19,.21,ax)*step(-.05,P.z);
    float yoke = P.z - .37 - .35*max(0.,ax-.05);
    float side = ax - .125 - .03*sin(P.z*5.);
    alb = mix(INK, RED, max(smoothstep(-.002,.002,yoke), arm)*step(P.z,.555));
    alb = mix(alb, CHALK, band(yoke+.012,.006)*step(P.z,.6));
    float leg = step(P.z,-.12); alb = mix(alb, RED, leg*smoothstep(.0,.004,side-.02-.05*smoothstep(-.3,-.8,P.z)));
    alb = mix(alb, GREY, leg*step(P.y,0.)*smoothstep(.075,.07,abs(P.z+.475))); // knee pads
    float zip = band(ax-.082-.03*smoothstep(.3,-.2,P.z),.0035)*step(P.y,0.)*step(P.z,.5)*step(-.8,P.z);
    alb = mix(alb, vec3(.012), zip); rough = mix(rough,.35,zip);
    stitch = band(yoke-.008,.0008)+band(abs(ax-.082-.03*smoothstep(.3,-.2,P.z))-.011,.0008)*step(P.y,0.)*step(-.8,P.z);
  } else if (part == 1) { alb = vec3(.022); rough = .55; sheen = .5; alb = mix(alb, RED*.8, step(.005,P.y)*band(fract(P.z*9.)-.5,.10)*.0); }
  else if (part == 2) { alb = P.z < -.947 ? vec3(.045) : vec3(.028,.029,.032); rough = .5; sheen = .2; alb = mix(alb, RED, band(P.z+.79,.008)); }
  else if (part == 3) { // helmet
    alb = RED; rough = .28; coat = 1.; sheen = 0.; float s = abs(P.x);
    alb = mix(alb, CHALK, band(s-.040,.007)*step(.0,P.z-.70)); alb = mix(alb, INK, step(s,.030)*step(.80,P.z));
    alb = mix(alb, INK, smoothstep(.668,.666,P.z)*step(P.y,.02)); alb = mix(alb, vec3(.02), step(P.z,.638));
  } else if (part == 4) { alb = vec3(.006,.007,.010); rough = .06; coat = 1.; sheen = 0.; f0 = .10; }
  else if (part == 5) { alb = INK*1.3; rough = .62; float z = P.z; alb = mix(alb, GREY, step(.16,P.y)*step(abs(P.x),.075)); alb = mix(alb, RED, step(.17,P.y)*band(P.x,.012)*0. + step(.15,P.y)*band(z-.10,.007));
    stitch = band(abs(P.x)-.080,.0008)*step(.14,P.y)+band(z-.33+abs(P.x)*.4,.0008)*step(.14,P.y); }
  else if (part == 6) { alb = vec3(.014); rough = .35; sheen = 0.; if (P.y < -.0665 && length(P.xz-vec2(.012,.927)) < .0088) { rough = .04; coat = 1.; f0 = .12; alb = vec3(.004,.006,.016); } }
  else if (part == 7) { alb = P.z < .30 && P.z > .19 ? (P.x > 0. ? RED : vec3(.42)) : vec3(.35,.36,.38); rough = .32; f0 = .5; sheen = 0.; }
  else if (part == 10) { // wings: P = metres from the leading edge, span, panel; vC = side, seam, chord
    float q = P.x/max(.01,vC.z), v = P.y; thin = .5; float back = step(0.,vC.x);
    if (P.z < 1.5) {
      float e = q + (v-.5)*.55 - .52; alb = mix(RED, INK, smoothstep(-.003,.003,e)); alb = mix(alb, CHALK, band(e,.028)+band(e-.075,.008));
      alb = mix(alb, INK, smoothstep(.963,.967,v)); alb = mix(alb, CHALK*.9, band(v-.955,.008));
      float mouth = uInflate*(1.-back)*smoothstep(.098,.104,P.x)*smoothstep(.150,.144,P.x)*smoothstep(.40,.46,1.-vC.y)*step(.09,v)*step(v,.9);
      alb = mix(alb, vec3(.003), mouth); sheen *= 1.-mouth; thin *= 1.-mouth; ao *= 1.-.7*mouth;
      float lip = uInflate*(1.-back)*band(P.x-.097,.004)*step(.09,v)*step(v,.9); alb = mix(alb, GREY, lip);
      stitch = band(q-.965,.0025);
    } else {
      float s = abs(v-.5); alb = mix(INK, RED, smoothstep(.003,-.003, s-.05-.30*q)*step(.28,q)); alb = mix(alb, CHALK, band(s-.065-.30*q,.012)*step(.28,q));
      float mouth = uInflate*(1.-back)*smoothstep(.10,.106,P.x)*smoothstep(.142,.136,P.x)*smoothstep(.45,.5,1.-vC.y);
      alb = mix(alb, vec3(.003), mouth); sheen *= 1.-mouth; thin *= 1.-mouth; stitch = band(q-.965,.002);
    }
    stitch += band(vC.y-.86,.03)*.8;
  }${CANOPY_PAINT} else { alb = vC; sheen = 0.; rough = .8; }
  bool cloth = sheen > .4;
  if (cloth && part < 11) { // ripstop grid, weave and thread
    vec2 g = part == 10 ? vec2(P.x, P.y*.55) : abs(N.y) > .5 ? P.xz : P.yz;
    vec2 r = abs(fract(g*160.)-.5); float fade = near*smoothstep(1.2,.3,max(fwidth(g.x),fwidth(g.y))*160.);
    alb *= 1. + fade*(.35*step(.42,max(r.x,r.y)) - .10);
    float dirt = texture(uDetail, g*1.7).b; alb *= .82+.36*dirt; rough = clamp(rough+.12*(dirt-.5),.3,1.);
  }
  alb = mix(alb, alb*1.5+.05, clamp(stitch,0.,1.)*near*.8);
  float cs = heroShadow(vRel + N*.010, .0008); float sh = mix(cs, 1., part == 11 ? .6 : 0.)*uSunVis;
  float nlr = dot(N,SUN), nl = max(0.,nlr), nv = max(.02,dot(N,V)); vec3 H = normalize(SUN+V); float nh = max(0.,dot(N,H)), vh = max(0.,dot(V,H));
  vec3 snow = SUNLIGHT*.13*uSunVis;
  vec3 amb = mix(snow*vec3(.8,.85,1.), SKYLIGHT*1.5, .5+.5*N.y)*1.4;
  ao = ao*ao*.75+.25*ao;
  vec3 col = alb/PI*(SUNLIGHT*nl*sh + amb*ao);
  col += alb/PI*SUNLIGHT*max(0.,-nlr)*uSunVis*thin*(part == 11 ? .47 : .30); // light through the cloth
  float F = f0+(1.-f0)*pow(1.-vh,5.);
  col += SUNLIGHT*sh*nl*ggx(nh,rough)*vis(nl,nv,rough)*F;
  // Charlie sheen: fibres catch light at grazing angles
  if (sheen > 0.) { float s2 = max(0.,1.-nh*nh), ia = 1./.45; float D = (2.+ia)*pow(s2,ia*.5)/(2.*PI);
    vec3 sc = mix(vec3(.05), alb, .7)*sheen; col += SUNLIGHT*sh*nl*D*sc/(4.*(nl+nv-nl*nv)+.02) + amb/PI*sc*pow(1.-nv,3.)*1.6*ao; }
  if (coat > 0.) {
    vec3 R = reflect(-V,N); float rx = max(0.,R.y);
    vec3 land = mix(vec3(.10,.115,.14), vec3(.62,.66,.72), smoothstep(-.05,-.5,R.y))*(.25+uSunVis)*1.6;
    vec3 env = mix(land, sky(normalize(vec3(R.x,max(.02,R.y),R.z)), uCam.y), smoothstep(-.03,.05,R.y));
    float Fc = max(f0,.05)+(1.-max(f0,.05))*pow(1.-nv,5.); float occ = mix(ao,1.,.5);
    col = col*(1.-Fc) + env*Fc*occ + SUNLIGHT*sh*ggx(nh,.09)*vis(nl,nv,.09)*nl*Fc;
  }
  o = vec4(aerial(min(col,vec3(300.)), uCam.y, -V, dist),0.);
}`;
const LINES = `${DEPTH}uniform sampler2D uDepth; uniform vec2 uRes, uJit;
${FS.replace("void main(){", `void main(){
  if (viewZ(gl_FragCoord.z) > viewZ(textureLod(uDepth, gl_FragCoord.xy/uRes+uJit, 0.).r)*1.002+.02) discard;`).replace(/,0\.\);\s*\}$/, `,clamp(max(vB.y,.5)+.5-abs(vB.x),0.,1.)*min(1.,vB.y*2.));\n}`)}`;

const GX = 56;
const GV = 72;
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
  return { v: new Float32Array(v), i: new Uint32Array(i) };
};

export class Hero {
  eye: Vec3 = [0, 0, 0];
  private flying = false;
  private body: Mesh;
  private wings: Mesh;
  private lines: Program;
  private firstLine: number;
  private sail: Mesh;
  private progs: Record<"body" | "wing" | "sail", Program>[];
  /** uniforms of the frame before, for velocity */
  private was: U = {};
  private u: U = {};
  constructor(private gl: GL, mesh: BodyMesh) {
    this.body = createMesh(gl, [3, 3, 2, 4, 4], mesh.v, mesh.i);
    const g = wingGrid();
    this.wings = createMesh(gl, [4], g.v, g.i);
    const c = canopyMesh();
    this.sail = createMesh(gl, [4], c.v, c.i);
    this.lines = createProgram(gl, "lines", CANOPY_VS, LINES);
    this.firstLine = c.lines;
    // the shadow pass must not reference the shadow map it is writing
    this.progs = [FS, "void main(){}", VELOCITY].map((fs) => {
      const vs = (v: string) => (fs === VELOCITY ? moving(v) : v);
      return {
        body: createProgram(gl, "body", vs(BODY_VS), fs),
        wing: createProgram(gl, "wing", vs(WING_VS), fs),
        sail: createProgram(gl, "sail", vs(CANOPY_VS), fs),
      };
    });
  }
  update(s: Sample, f: Flight, t: Terrain) {
    const p = poseAt(s, f);
    const ev = f.events;
    this.eye = p.eye;
    this.u = {
      uBones: p.bones, uJ: p.joints, uAx: new Float32Array(p.axes.flat()), uInflate: s.inflate, uFlutter: p.flutter,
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
      uCU: up, uCF: F, uCR: cross(F, up), uCRoot: root, uSh: new Float32Array([...a, ...b]), uGrip: new Float32Array([j[18]!, j[19]!, j[20]!, j[39]!, j[40]!, j[41]!]),
      uAir: air, uGround: [...n, dot(n, o)], uBrake: [Math.min(1, s.brake + 0.5 * Math.max(0, -s.bank)), Math.min(1, s.brake + 0.5 * Math.max(0, s.bank))],
      uChute: s.chute, uOut: smoothstep(0, 0.85, since), uSlide: smoothstep(1.5, 4.4, since), uWind: smoothstep(3, 12, v),
    });
  }
  private pass(kind: number, frame: U, own: U) {
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    const progs = this.progs[kind]!;
    use(gl, progs.body, frame, own);
    drawMesh(gl, this.body);
    use(gl, progs.wing, frame, own);
    drawMesh(gl, this.wings);
    if (!this.flying) return;
    use(gl, progs.sail, frame, own);
    drawMesh(gl, this.sail);
  }
  draw(frame: U) {
    this.pass(0, frame, { ...this.u, uShadowPass: 0 });
  }
  /** Suspension lines are thinner than a pixel: drawn last, at output size, with their coverage as opacity. */
  drawLines(frame: U) {
    if (!this.flying) return;
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    use(gl, this.lines, frame, { ...this.u, uShadowPass: 0, uThin: 2 });
    gl.bindVertexArray(this.sail.vao);
    gl.drawElements(gl.TRIANGLES, this.sail.count - this.firstLine, gl.UNSIGNED_INT, this.firstLine * 4);
    gl.disable(gl.BLEND);
  }
  drawShadow(frame: U) {
    this.pass(1, frame, { ...this.u, uShadowPass: 1 });
  }
  /** Screen motion since the frame before. `vp` is this frame's matrix without jitter, kept for the next; `cut` drops the old pose. */
  drawVelocity(frame: U, vp: Float32Array, jit: number[], cut: boolean) {
    const now: U = { ...frame, ...this.u, uShadowPass: 0 };
    const kept: U = { ...now, uVP: vp };
    const own: U = { uJit: jit };
    for (const k in now) {
      own[k + "_0"] = now[k]!;
      own[k + "_1"] = (cut ? kept : this.was)[k] ?? kept[k]!;
    }
    this.pass(2, {}, own);
    this.was = kept;
  }
}
