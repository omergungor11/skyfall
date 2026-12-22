/**
 * The parachute lives entirely on the GPU: static grids and lines, shaped in the vertex shader.
 * A 22-cell ram-air wing with cascaded lines, a slider that rides down them, risers, and the pilot chute on its bridle.
 */
const NU = 352; // 16 steps per cell
const NV = 44;
export const CELLS = 22;
const STATIONS = 12; // every second rib carries lines

/** Vertices: xyz + kind. Kinds: 0 sail (u, v, side), 1 slider, 2 pilot chute, 3+ lines (which, end, across). */
export const canopyMesh = () => {
  const v: number[] = [];
  const i: number[] = [];
  const grid = (nu: number, nv: number, side: number, kind: number) => {
    const base = v.length / 4;
    for (let b = 0; b <= nv; b++) for (let a = 0; a <= nu; a++) v.push(a / nu, b / nv, side, kind);
    for (let b = 0; b < nv; b++)
      for (let a = 0; a < nu; a++) {
        const q = base + b * (nu + 1) + a;
        i.push(q, q + 1, q + nu + 1, q + 1, q + nu + 2, q + nu + 1);
      }
  };
  grid(NU, NV, 1, 0);
  grid(NU, NV, -1, 0);
  for (const s of [1, -1]) grid(10, NV, s, 4); // closed end cells
  grid(24, 16, 1, 1);
  grid(48, 20, 1, 2);
  const lines = i.length;
  const line = (id: number) => {
    const n = 6; // segments, so a slack line can bow
    const base = v.length / 4;
    for (let k = 0; k <= n; k++) for (const s of [-1, 1]) v.push(id, k / n, s, 3);
    for (let k = 0; k < n; k++) i.push(...[0, 1, 2, 1, 3, 2].map((q) => base + k * 2 + q));
  };
  for (let s = 0; s < STATIONS; s++) for (let k = 0; k < 6; k++) line(s * 6 + k); // 4 upper lines, 2 lower
  for (let k = 0; k < 10; k++) line(100 + k); // steering lines
  for (let k = 0; k < 2; k++) line(117 + k); // toggles
  for (let k = 0; k < 4; k++) line(120 + k); // risers
  line(130); // bridle
  for (let k = 0; k < 12; k++) line(140 + k); // pilot chute lines
  return { v: new Float32Array(v), i: new Uint32Array(i), lines };
};

/** Needs place(), uHero, uPix, uTime from the shared vertex header. */
export const CANOPY_GLSL = `layout(location=0) in vec4 aP;
uniform vec3 uCU, uCF, uCR, uCRoot, uSh[2], uGrip[2], uAir; uniform vec4 uGround; uniform vec2 uBrake; uniform float uChute, uOut, uSlide, uWind, uThin; // uThin: 1 leaves out the thin lines, 2 draws nothing else, with soft edges
const float N = ${CELLS}., PI2 = 3.14159265;
float h1(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x), mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x), f.y)*2.-1.; }
float gSeam;
// the centre cells fill first, the tips follow
float fill(float s){ return smoothstep(0., 1., uChute*1.75 - .75*abs(s)); }
vec3 drape(vec3 q, float lift){ float d = dot(uGround.xyz,q) - uGround.w; if (d < lift) q += uGround.xyz*(lift-d); return q; }
vec3 sail(float u, float v, float side){
  float s = u*2.-1., as = abs(s), oc = fill(s), open = pow(uChute,.62);
  float A = .70*mix(.035,1.,open), a = s*A, L = 6.6*uOut;
  float chord = 2.95*(1.-.46*pow(as,2.4))*mix(.30,1.,oc);
  float c = abs(sin(PI2*N*u)), bulge = pow(c,.55); gSeam = 1.-bulge;
  float yt = 5.*.155*(.2969*sqrt(v+1e-4) - .126*v - .3516*v*v + .2843*v*v*v - .1036*v*v*v*v);
  float camber = .055*sin(PI2*pow(v,.62))*(1.-.35*v), h;
  if (side > 0.) h = camber + yt*(.80+.30*bulge); else h = camber - yt*.42*(.75+.35*bulge) - .004*bulge;
  // air pushes the skins apart between ribs; at the ribs the cloth gathers into short creases
  float crease = exp(-pow(min(fract(u*N),1.-fract(u*N))*6.,2.));
  h += side*.0022*crease*sin(v*130.+vn(vec2(u*N*3.,v*9.))*5.)*smoothstep(.02,.12,v)*smoothstep(1.,.8,v);
  h *= mix(.25,1.,oc);
  float br = mix(uBrake.x, uBrake.y, smoothstep(.38,.62,u)), tail = max(0.,v-.62)/.38;
  h -= oc*(br*.30*pow(tail,1.7) + .012*br*tail*bulge);
  float w = (1.-oc), fl = .004*uWind*tail*vn(vec2(uTime*9.+u*30.,v*4.));
  float up = L + chord*h + fl*chord + w*(.55*vn(vec2(u*9.+uTime*5., v*3.+side)) + .25*vn(vec2(u*31., v*7.-uTime*7.)));
  float out_ = w*.35*vn(vec2(v*4.+9., uTime*5.+u*6.)), x = (.30-v)*chord - .10*as*as*2.95*open + .38 + w*.3*vn(vec2(u*7.-uTime*3., v*2.));
  vec3 q = uCRoot + uCU*(up*cos(a)) + uCR*(up*sin(a)+out_) + uCF*x;
  return drape(q, .04+.10*abs(vn(q.xz*2.))+ (side > 0. ? .05 : 0.));
}
vec3 stab(float u, float v, float side){ // the end rib, closed and rounded
  float e = side > 0. ? 1. : 0.; vec3 t = sail(e,v,1.), b = sail(e,v,-1.); float k = sin(PI2*u);
  gSeam = 0.; return mix(t,b,u) + uCR*side*k*length(t-b)*.45;
}
vec3 corner(float i, float j){ // slider grommets
  float half_ = mix(.30,.24,uSlide); return uCRoot + uCU*mix(5.7*uOut, .62, uSlide) + uCR*(i*2.-1.)*half_ + uCF*((j*2.-1.)*-.11 - .05); }
vec3 slider(vec2 p){ vec3 q = mix(mix(corner(0.,0.),corner(1.,0.),p.x), mix(corner(0.,1.),corner(1.,1.),p.x), p.y);
  float b = sin(PI2*p.x)*sin(PI2*p.y); gSeam = 0.; return drape(q + uCU*b*(mix(.13,.05,uSlide)+.02*vn(vec2(uTime*8.,p.x*3.))) - uCF*b*.05, .03); }
vec3 pcAt(){ // pulled by the wind while it drags the bag out, then collapsed behind the wing
  float idle = smoothstep(.55,.95,uChute); vec3 top = sail(.5,.42,1.);
  vec3 a = mix(uCRoot, top, uOut); return drape(a + uAir*mix(mix(.3,3.4,uOut), 2.1, idle) + uCU*.25*idle, .12); }
vec3 pilotChute(vec2 p){ float idle = smoothstep(.55,.95,uChute), a = p.x*2.*PI2, r = .43*mix(1.,.38,idle)*smoothstep(0.,.25,uOut);
  vec3 X = normalize(cross(uAir, vec3(.13,1.,.21))), Y = cross(X,uAir); float th = p.y*1.65, gore = 1.-.06*pow(abs(cos(a*4.)),6.);
  r *= gore*(1.+.10*vn(vec2(uTime*11.,p.x*6.))); gSeam = pow(abs(cos(a*4.)),12.);
  return pcAt() + (X*cos(a)+Y*sin(a))*sin(th)*r + uAir*cos(th)*r*mix(.8,1.5,idle); }
void main(){
  int kind = int(aP.w+.5); vec3 p, n; vAO = 1.; vC = vec3(0.);
  if (kind == 3) {
    float id = aP.x, t = aP.y; vec3 a, b; float wd = .0011, sag = 0.;
    if (id < 99.) {
      float s = floor(id/6.), k = mod(id,6.), u = clamp(s/11.,.004,.996), L = s < 5.5 ? 0. : 1.;
      float fore = (k < 1.5 || k == 4.) ? 0. : 1.; vec3 g = corner(L,fore);
      vec3 mid = mix(g, sail(u, fore < .5 ? .20 : .66, -1.), .60);
      if (k < 3.5) { a = mid; b = sail(u, k == 0. ? .07 : k == 1. ? .32 : k == 2. ? .55 : .78, -1.); }
      else { a = g; b = mid; wd = .0014; }
      sag = 1.-uChute;
    } else if (id < 115.) { // steering lines: toggle, cat's eye, five fingers on the tail
      float k = id-100., L = floor(k/5.), f = mod(k,5.); vec3 g = corner(L,1.); vec3 mid = mix(g, sail(mix(.24,.76,L), .97, -1.), .62);
      if (f < .5) { a = uGrip[int(L)]; b = g; wd = .0018; } else if (f < 1.5) { a = g; b = mid; wd = .0016; }
      else { float q = (f-2.)*.17+.03; a = mid; b = sail(L < .5 ? q : 1.-q, .995, -1.); }
      sag = .4*(1.-uChute);
    } else if (id < 119.) { a = uGrip[int(id-117.)]; b = a + normalize(corner(id-117.,1.)-a+1e-6)*.12*smoothstep(.55,.95,uChute); wd = .010; }
    else if (id < 125.) { float k = id-120., L = floor(k/2.), f = mod(k,2.); a = uSh[int(L)] + uCF*(.035-.07*f); b = corner(L,f) - uCU*.03; wd = .013; }
    else if (id < 135.) { a = mix(uCRoot, sail(.5,.42,1.), smoothstep(.0,.6,uOut)); b = pcAt(); wd = .006; sag = .25*smoothstep(.5,1.,uChute); }
    else { float k = id-140.; b = pilotChute(vec2(k/12.,1.)); a = pcAt() - uAir*.45*smoothstep(0.,.25,uOut); wd = .0012; }
    vec3 q = mix(a,b,t), d = normalize(b-a+1e-6); float bow = 4.*t*(1.-t);
    q += (uAir*.35 + cross(d,uAir)*.2*vn(vec2(uTime*6.,id)))*bow*sag*length(b-a)*.25; q = drape(q,.02);
    vec3 see = normalize(q+uHero), e = normalize(cross(d,see)+1e-6);
    if (wd > .01 && uShadowPass < .5) wd *= smoothstep(.45,.8,length(q+uHero)); // straps right at the helmet would bar the view
    float px = uPix*length(q+uHero), hw = max(wd, uShadowPass > .5 ? .005 : .32*px); bool strap = id >= 116.5 && id < 125.;
    if (uThin > 1.5) { float r = hw/px; hw = (max(r,.5)+.5)*px; vB = vec3(aP.z*hw/px, r, 0.); }
    if (strap ? uThin > 1.5 : uThin > .5 && uThin < 1.5) hw = 0.;
    p = q + e*aP.z*hw; n = normalize(-see + e*aP.z*.7);
    vPart = 12.; vC = strap ? (id < 119. ? vec3(.45,.33,.06) : vec3(.022)) : id < 99. ? vec3(.42,.42,.40) : id < 119. ? vec3(.40,.30,.08) : vec3(.05); place(p,n); return;
  }
  const float e = .004; vec2 w = aP.xy, h = vec2(w.x > .5 ? -e*.25 : e*.25, w.y > .5 ? -e : e); vec3 pu, pv; float seam;
  if (kind == 0) { h.y = w.y < .02 ? .0012 : h.y; pu = sail(w.x+h.x,w.y,aP.z); pv = sail(w.x,w.y+h.y,aP.z); p = sail(w.x,w.y,aP.z); }
  else if (kind == 1) { h.x *= 4.; pu = slider(w+vec2(h.x,0.)); pv = slider(w+vec2(0.,h.y)); p = slider(w); }
  else if (kind == 2) { h.x *= 4.; h.y = w.y > .5 ? -.01 : .01; pu = pilotChute(w+vec2(h.x,0.)); pv = pilotChute(w+vec2(0.,h.y)); p = pilotChute(w); }
  else { h.x *= 4.; pu = stab(w.x+h.x,w.y,aP.z); pv = stab(w.x,w.y+h.y,aP.z); p = stab(w.x,w.y,aP.z); }
  seam = gSeam; n = cross((pu-p)/h.x, (pv-p)/h.y); if (dot(n,n) < 1e-12) n = uCU; n = normalize(n);
  vB = vec3(w, aP.z); vC = vec3(float(kind), seam, fill(w.x*2.-1.)); vPart = 11.; vAO = kind == 0 ? 1.-.30*seam*(aP.z > 0. ? .6 : 1.) : 1.;
  place(p,n);
}`;

/** Paint and cloth for part 11. Reads vB (span, chord, side) and vC (kind, seam, inflation). */
export const CANOPY_PAINT = `
  else if (part == 11) {
    rough = .55; thin = 1.; sheen = .35; float u = vB.x, v = vB.y; int kind = int(vC.x+.5);
    if (kind == 0 || kind == 4) {
      if (kind == 4) u = vB.z > 0. ? 1. : 0.; float s = abs(u-.5)*2., cell = floor(u*${CELLS}.), sweep = s + (v-.5)*.34;
      alb = mix(RED, vec3(.70,.10,.02), smoothstep(.55,1.,s)*.35);
      alb = mix(alb, CHALK, smoothstep(.004,-.004, abs(sweep-.36)-.085)); alb = mix(alb, INK*1.6, smoothstep(.004,-.004, abs(sweep-.225)-.04));
      alb = mix(alb, INK*1.6, smoothstep(.79,.795,sweep)); alb = mix(alb, CHALK, band(sweep-.785,.008));
      if (vB.z < 0. && kind == 0) alb = mix(alb, alb*.82, 1.);
      // open mouths along the nose, dark inside, with a bound edge
      float mouth = kind == 0 && vB.z < 0. ? smoothstep(.040,.036,v)*smoothstep(.10,.22,1.-vC.y)*vC.z : 0.; alb = mix(alb, vec3(.006), mouth); thin *= 1.-mouth; ao *= 1.-.6*mouth;
      if (vB.z < 0.) alb = mix(alb, INK, band(v-.043,.0045)); alb = mix(alb, INK, smoothstep(.988,.992,v)*.8);
      // ribs show as darker lines when the sun is behind the wing
      float d = abs(fract(u*${CELLS}.+.5)-.5)/${CELLS}.; float r = band(d,.0009); stitch = band(d-.0016,.0003); thin *= 1.-.55*r; alb *= 1.-.25*r;
      float half_ = band(abs(fract(u*${CELLS}.)-.5)/${CELLS}.,.0005); thin *= 1.-.30*half_;
      vec2 g = vec2(u*9.2,v*2.9)*110.; float f = near*smoothstep(.8,.2,max(fwidth(g.x),fwidth(g.y))); alb *= 1.-.14*f*step(.40,max(abs(fract(g.x)-.5),abs(fract(g.y)-.5)));
      alb *= .90+.2*texture(uDetail, vec2(u*5.,v*1.7)).b;
    } else if (kind == 1) { alb = INK*1.8; alb = mix(alb, RED, step(.06,min(min(u,1.-u),min(v,1.-v)))*step(abs(u-.5),.16)); }
    else { alb = mix(INK*1.5, RED, step(.55,v)); alb = mix(alb, CHALK*.7, vC.y*.4); }
  }`;
