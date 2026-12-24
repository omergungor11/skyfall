/**
 * What grows where on the meadows, shared by the flat ground and the blades standing on it,
 * so that one hands over to the other. Needs uDetail declared before it.
 */
export const MEADOW = `
struct Meadow { vec3 tint; vec3 bloom; float drift; float mown; float dry; float lush; };
// a, b, c: detail noise at w/310, w/47 and w/7.3, which the ground has read already
// flat: 0 on slopes and up high, where nobody mows
Meadow meadowAt(vec2 w, float flat_, float a, float b, float c){
  Meadow m;
  m.dry = smoothstep(.50,.66, a*.45+b*.55);
  m.lush = smoothstep(.48,.34, b*.55+c*.45);
  // fields: skewed strips and blocks, each cut or left at its own time
  vec2 q = vec2(w.x*.93+w.y*.37, w.y*.93-w.x*.37) + (vec2(a,b)-.5)*9.;
  vec2 row = vec2(q.x/44., q.y/27.); row.x += fract(floor(row.y)*.37);
  vec2 id = floor(row); float h = fract(sin(dot(id, vec2(12.99,78.23)))*4375.85);
  vec2 f = abs(fract(row)-.5); float edge = min((.5-f.x)*44., (.5-f.y)*27.) + (c-.5)*5.;
  m.mown = step(.66, h)*flat_*smoothstep(0., 2.5, edge);
  m.tint = vec3(1.0,.93,.95)*(.78+.34*c);
  m.tint *= mix(vec3(1.), vec3(1.42,1.12,.72), m.dry);
  m.tint *= mix(vec3(1.), vec3(.66,.84,.72), m.lush);
  float stripe = step(.5, fract(q.y/3.4));
  m.tint = mix(m.tint, vec3(1.14,1.10,.84)*(.93+.11*stripe)*(.9+.2*c), m.mown);
  // fields left standing differ from each other too
  m.tint *= mix(vec3(1.), mix(vec3(.88,.95,.9), vec3(1.14,1.04,.86), fract(h*7.3)), flat_*(1.-m.mown));
  m.drift = smoothstep(.54,.64, c*.55+(1.-b)*.45)*(1.-m.mown);
  float k = fract(h*13.7 + a*3.);
  m.bloom = k < .45 ? vec3(.62,.62,.54) : k < .78 ? vec3(.72,.50,.035) : vec3(.24,.16,.30);
  return m;
}
vec3 meadowGround(vec3 alb, vec2 w, float amount, float flat_, float dist, float a, float b, float c){
  if (amount < .01) return alb;
  Meadow m = meadowAt(w, flat_, a, b, c);
  vec3 col = alb*m.tint;
  // tufts and bare bits close to, the speckle of flowers a little further
  float near = exp(-dist/70.);
  float tuft = near > .03 ? textureLod(uDetail, w/.9+.4, log2(max(1., dist/4.))).b : .5;
  if (near > .03) col *= 1. + ((c-.5)*.5 + tuft - .5)*1.2*near*(1.-.6*m.mown);
  if (m.drift > 0.) {
    float speck = exp(-dist/90.);
    float dots = speck > .05 ? smoothstep(.62,.74, textureLod(uDetail, w/3.1+.23, log2(max(1., dist/8.))).b) : 0.;
    dots = mix(dots, smoothstep(.70,.80, tuft)*.8, smoothstep(26.,9.,dist)); // patches of flowers from afar, close by one by one
    col = mix(col, m.bloom*.55, m.drift*mix(.035, dots*.3, speck));
  }
  return mix(alb, col, amount);
}`;
