// Where the pilot walked to the lip: one line of boot prints in the snow, worked out from the place and the way of the jump alone,
// so it is there wherever the lip has snow and needs nothing but the terrain's own shader.

/** Metres of trail behind the lip. */
export const TRAIL = 13;
/** Metres from one print to the next, off the middle line, and how deep a boot goes. */
const STEP = 0.36, OFF = 0.11, DEEP = 0.07;
const f = (x: number) => x.toFixed(4);

/** `trodden`: slope of the snow (xy), how deep in a print (0..1), and how much sun its wall keeps out. Needs hash12, uExit, uLeap. */
export const TRODDEN = `float pressed(vec2 q){ // q: metres back from the lip, metres to the side
  float k = max(0., floor(q.x/${f(STEP)}+.5)), odd = mod(k,2.)*2.-1.; if (k < 1.) odd = q.y < 0. ? -1. : 1.; // both feet at the lip
  if (k > ${f(Math.floor(TRAIL / STEP))}) return 0.;
  float r1 = hash12(vec2(k,3.7)), r2 = hash12(vec2(k,9.1)), a = odd*(.10+.16*r1);
  vec2 e = vec2(q.x - k*${f(STEP)} - (k < 1. ? 0. : (r2-.5)*.07), q.y - odd*${f(OFF)} - (r1-.5)*.05); e = mat2(cos(a),sin(a),-sin(a),cos(a))*e;
  float r = length(vec2(e.x/.165, e.y/(.066 - .010*smoothstep(-.02,.08,e.x)*smoothstep(.14,.06,e.x)))); // narrower at the instep
  return -${f(DEEP)}*smoothstep(1.18,.72,r) + .013*exp(-pow((r-1.45)/.32,2.))*(.5+r2);
}
vec4 trodden(vec2 p){
  vec2 f = normalize(uLeap.xz), s = vec2(-f.y,f.x), d = p-uExit.xz; vec2 q = vec2(-dot(d,f), dot(d,s)); q.y -= .5*sin(q.x*.33)*smoothstep(.5,4.,q.x);
  if (abs(q.y) > .45 || q.x < -.4) return vec4(0.);
  float h = pressed(q), x = pressed(q+vec2(.012,0.)), y = pressed(q+vec2(0.,.012)); vec2 g = vec2(x-h, y-h)/.012;
  vec2 S = normalize(SUN.xz), w = vec2(-dot(S,f), dot(S,s)); float rise = SUN.y/length(SUN.xz), dark = 0.;
  for (int i=1;i<=3;i++) { float t = .035*float(i); dark = max(dark, smoothstep(0.,.018, pressed(q+w*t) - h - rise*t)); }
  return vec4((-f*g.x + s*g.y)*.8, clamp(-h/${f(DEEP)},0.,1.), dark*.9);
}
`;
