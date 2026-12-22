/**
 * What grows where on the meadows, shared by the flat ground and the blades standing on it,
 * so that one hands over to the other. Needs uDetail declared before it.
 */
export const MEADOW = `
struct Meadow { vec3 tint; vec3 bloom; float drift; float mown; float dry; float lush; };
// flat: 0 on slopes and up high, where nobody mows
Meadow meadowAt(vec2 w, float flat_){
  float a = texture(uDetail, w/173.).b, b = texture(uDetail, w/47.+.3).b, c = texture(uDetail, w/11.+.7).b;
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
  m.drift = smoothstep(.55,.68, texture(uDetail, w/37.+.61).b)*(1.-m.mown);
  float k = texture(uDetail, w/131.+.17).b;
  m.bloom = k < .47 ? vec3(.62,.62,.54) : k < .56 ? vec3(.72,.50,.035) : vec3(.24,.16,.30);
  return m;
}
vec3 meadowGround(vec3 alb, vec2 w, float amount, float flat_, float dist){
  if (amount < .01) return alb;
  Meadow m = meadowAt(w, flat_);
  vec3 c = alb*m.tint;
  // tufts and bare bits close to, the speckle of flowers a little further
  float near = exp(-dist/70.);
  float tuft = texture(uDetail, w/2.6).b*.6 + texture(uDetail, w/.83+.4).b*.4;
  c *= 1. + (tuft-.5)*1.5*near*(1.-.6*m.mown);
  float dots = smoothstep(.62,.74, texture(uDetail, w/3.1+.23).b);
  c = mix(c, m.bloom*.55, m.drift*mix(.035, dots*.3, exp(-dist/90.)));
  return mix(alb, c, amount);
}`;
