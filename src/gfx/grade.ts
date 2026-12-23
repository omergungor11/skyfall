import { TONEMAP } from "./glsl";

/** From light to the picture on the screen: exposure, tone curve and colour. Whatever is drawn after the grading pass must go through it too. */
export const GRADE = `${TONEMAP}uniform float uExpo, uLoad;
vec3 grade(vec3 x, vec2 uv){
  vec2 c = uv-.5; float r2 = dot(c,c);
  x *= uExpo*vec3(.975,1.,1.035); x = aces(x); // a little cooler than the sun, as a camera would be set on snow
  x = x*.996+.0035; // the toe: shaded forest keeps its shapes
  float l = dot(x, vec3(.2126,.7152,.0722));
  x = mix(x, x*mix(vec3(.94,1.01,1.05), vec3(1.012,1.,.985), smoothstep(.06,.6,l)), .8); // cool shadows, barely warm lights
  x = mix(vec3(l), x, 1.12); x = mix(x, x*x*(3.-2.*x), .15);
  x *= 1. - r2*.32;
  x *= 1. - uLoad*.62*smoothstep(.05,.42,r2);
  return mix(x*12.92, 1.055*pow(max(x,vec3(.0031308)),vec3(1./2.4))-.055, step(.0031308,x));
}`;
