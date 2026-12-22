/**
 * Folds of the suit and the wings, as heights in metres. Vertex shaders push the cloth out by them, the fragment
 * shader bends the normal by the same field, so what is shaded is what stands there.
 */
export const JOINTS = 9;

export const NOISES = `
float h13(vec3 p){ p = fract(p*.1031); p += dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float n3(vec3 p){ vec3 i = floor(p), f = p-i; f = f*f*f*(f*(f*6.-15.)+10.); const vec2 e = vec2(0.,1.);
  return mix(mix(mix(h13(i),h13(i+e.yxx),f.x), mix(h13(i+e.xyx),h13(i+e.yyx),f.x), f.y),
             mix(mix(h13(i+e.xxy),h13(i+e.yxy),f.x), mix(h13(i+e.xyy),h13(i+e.yyy),f.x), f.y), f.z)*2.-1.; }
float h12(vec2 p){ vec3 q = fract(p.xyx*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float n2(vec2 p){ vec2 i = floor(p), f = p-i; f = f*f*f*(f*(f*6.-15.)+10.); const vec2 e = vec2(0.,1.);
  return mix(mix(h12(i),h12(i+e.yx),f.x), mix(h12(i+e.xy),h12(i+e.yy),f.x), f.y)*2.-1.; }
float crest(float n){ float r = 1.-sqrt(n*n+.012); return r*r; } // a rounded fold where the noise crosses zero
`;

/** Folds in bind space. uFold: per joint the side it bends towards and how far (0..1); elbows, knees, shoulders, hips, waist. */
export const SUIT_FOLDS = `${NOISES}
uniform vec4 uFold[${JOINTS}]; uniform float uLoose;
// cloth gathered at a bent joint: creases fan out from the inside of the bend, over the outside it is pulled smooth
float fan(vec3 P, vec3 J, vec3 ax, vec4 b, float R, float n, inout float calm){
  vec3 d = P-J; float t = dot(d,ax); if (b.w < .02 || abs(t) > R*3.4) return 0.;
  vec3 q = d-ax*t; float s = clamp(dot(q,b.xyz)/R,-1.,1.), g = exp(-t*t/(R*R*2.4)), r = R*(1.3-s);
  calm *= 1.-.85*g*b.w*smoothstep(.1,-.7,s);
  return b.w*g*smoothstep(-.8,.5,s)*r*.62/n*(abs(sin(atan(t,r)*n + .8*n3(P*13.)))-.6);
}
// loose cloth round a limb: tilted folds that come and go
float hang(float t, float a, float b, float F, float seed, bool fine){
  float s = t + .85*a - .35*b; float n = n3(vec3(s*F+seed, a*8., b*8.)), m = fine ? n3(vec3(s*F*2.1-seed, a*13.+4., b*13.)) : .36;
  return (crest(n)-.42 + .34*(crest(m)-.42))*(.35+.65*smoothstep(-.35,.45,n3(vec3(t*7.+seed, a*5., b*5.))));
}
float suitFold(vec3 P, bool fine){ // fine: also the folds too small to move vertices
  float g = P.x < 0. ? -1. : 1.; int i = P.x < 0. ? 0 : 1; vec3 M = vec3(P.x*g, P.yz); float calm = 1., h = 0.;
  vec4 m = vec4(g,1.,1.,1.); vec3 A = vec3(.7220,0.,-.6919), F = vec3(.6919,0.,.7220), L = vec3(.0698,0.,-.9976);
  float arm = smoothstep(.17,.25,M.x)*smoothstep(-.02,.06,M.z), leg = smoothstep(-.06,-.16,M.z), body = (1.-arm)*(1.-leg);
  h += fan(M, vec3(.185,.012,.47), A, uFold[4+i]*m, .066, 4., calm);
  h += fan(M, vec3(.092,.005,-.045), L, uFold[6+i]*m, .088, 4.5, calm);
  h += body*fan(P, vec3(0.,.01,.12), vec3(0.,0.,1.), uFold[8], .125, 8., calm);
  if (arm > 0.) { vec3 d = M-vec3(.185,.012,.47); h += fan(M, vec3(.3944,.012,.2694), A, uFold[i]*m, .052, 4.2, calm);
    float t = dot(d,A); h += arm*.0125*calm*max(.3,uLoose*1.75-.75)*hang(t, d.y, dot(d,F), 17., g*7., fine)*(1.+.6*smoothstep(.40,.52,t)); }
  if (leg > 0.) { vec3 d = M-vec3(.092,.005,-.045); h += fan(M, vec3(.122,.005,-.474), L, uFold[2+i]*m, .062, 4.2, calm);
    float t = dot(d,L); h += leg*.0165*calm*uLoose*hang(t, d.y, d.x, 18., g*3.+20., fine)*(1.+.8*smoothstep(.62,.76,t))*(1.-.7*smoothstep(-.02,-.05,d.y)*smoothstep(.10,.05,abs(t-.43))); }
  if (body > 0.) h += body*.0190*calm*uLoose*hang(P.z, P.y+.35*M.x, P.x*.6, 15., 40., fine);
  return h;
}`;

/** Wings in metres: x from the leading edge, y along the span. */
export const WING_FOLDS = `${NOISES}
uniform vec3 uSlack; // left arm, right arm, legs: 0 stretched, 1 the panel has nothing to hold it open
float rays(vec2 d, float n, float reach, float seed){ // creases running out of a corner that carries load
  float r = length(d); return crest(n2(vec2(atan(d.y,d.x)*n+seed, r*4.+seed)))*r*exp(-r/reach)*smoothstep(.02,.07,r); }
// n: how fine, 1 for the shape, more for the shading on top of it
float wingFold(vec2 p, float chord, float v, float k, float n, float air){
  float sl = k < .5 ? uSlack.x : k < 1.5 ? uSlack.y : uSlack.z, q = clamp(p.x/chord,0.,1.), h = 0., span = k < 1.5 ? .55 : .12+.42*q;
  float taut = air*air*(1.-.7*sl), loose = max(1.-air, sl);
  if (taut > .02) { if (k < 1.5) h += taut*(.115*rays(vec2(p.x-.01, span-p.y), 5.*n, .13, 3.+k) + .085*rays(vec2(chord-p.x, p.y+.02), 5.*n, .12, 11.+k) + .07*rays(vec2(p.x-.06, p.y+.02), 4.5*n, .10, 19.+k));
  else h += taut*(.10*rays(vec2(chord-p.x, p.y+.01), 5.*n, .13, 5.) + .10*rays(vec2(chord-p.x, span-p.y+.01), 5.*n, .13, 9.)); }
  float s = p.x + .35*p.y; // a slack panel falls into a few broad, soft folds along the arm, never into creases
  if (loose > .02 && n < 1.5) h += loose*.016*n2(vec2(s*7.5+k*5., p.y*2.6))*smoothstep(.03,.12,p.x)*smoothstep(0.,.12,v+q*.1);
  return h*smoothstep(1.,.93,q);
}`;

/** The helmet's eye port, cut by body.ts and painted round by hero.ts. */
export const PORT = { z: 0.756, tilt: 0.05, half: 0.03, grow: 0.2, end: 0.016 };
