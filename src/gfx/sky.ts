import { ATMOS, NOISE } from "./glsl";
import { Q } from "./quality";

export const SKY_VS = `out vec3 vDir; uniform mat4 uInv; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2)*2.-1.;
vec4 a = uInv*vec4(p,1.,1.); vDir = a.xyz/a.w; gl_Position = vec4(p,.9999999,1.); }`;

/** Clear air, high ice cloud in two forms (fibrous cirrus, rippled patches) and the sun. */
export const SKY_FS = `in vec3 vDir; out vec4 o; uniform vec3 uCam; uniform float uTime; uniform sampler2D uDetail; ${ATMOS}${NOISE}
float n(vec2 p){ return texture(uDetail, p).b; }
void main(){
  vec3 d = normalize(vDir); vec3 c = sky(d, uCam.y);
  if (d.y > .015) {
    vec2 q = d.xz/(d.y+.09) + vec2(-.0006,.0003)*uTime;
    // wind-drawn fibres: a gentle bend, noise drawn out along one axis, then broken up by fine grain so no line runs clean
    vec2 w = vec2(q.x*.91+q.y*.41, q.y*.91-q.x*.41);
    w.y += (n(w*.07+.31)-.5)*.55 + (n(w*.31+.7)-.5)*.16;
    float patch_ = smoothstep(.48,.72, n(q*.047+.62));
    float fibre = n(w*vec2(.075,.46)+.2)*.42 + n(w*vec2(.24,1.5))*.28 + n(w*vec2(.9,3.6)+.5)*.18 + n(w*vec2(3.1,5.3)+.1)*.12;
    float a = patch_*smoothstep(.40,.78,fibre)*(.30+.55*smoothstep(.3,.7,n(w*vec2(.6,.9))));
#if ${Q.cirrus ? 1 : 0}
    // small rippled patches higher up
    float field = smoothstep(.56,.74, n(q*.09+vec2(.17,.83)));
    float cells = n(w*vec2(1.7,2.3)+n(w*.6)*.35)*.55 + n(w*5.3)*.30 + n(w*13.)*.15;
    a = max(a, field*smoothstep(.48,.74,cells)*.36);
#endif
    a *= smoothstep(.015,.16,d.y);
    vec3 s = scatter(d);
    // thin ice glows towards the sun and is only a pale veil away from it
    c = mix(c, c*.62 + vec3(.98,.99,1.)*(1.9+5.*s.y), a);
  }
  float m = dot(d,SUN); c += vec3(1.,.86,.68)*(smoothstep(.99994,.99997,m)*900. + 5.*pow(max(0.,m),2200.));
  c *= 1. + (ign(gl_FragCoord.xy)-.5)*.012; // no bands in the long gradient
  o = vec4(c,0.);
}`;
