// Trees too far off for boughs: one card a tree, turned to the camera, showing pictures of the near shapes themselves, taken from
// four sides and four heights when the page opens. The same words tell both how a crown stands in the light, so one hands over to the other.

import type { GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import { bind, createMesh, createProgram, createTarget, use } from "../gfx/gl";
import { ATMOS, DEPTH, NOISE, SUN } from "../gfx/glsl";
import { AMBIENT } from "../gfx/skylight";
import { TWIG_OF } from "./boughs";
import { CAST } from "./casts";
import { CLOUDSHADE } from "./land";
import { BROADLEAF, FIR, KIND, LARCH, SNAG } from "./wood";

const num = (v: number) => v.toFixed(3);
const COMMON = `uniform vec3 uCam; uniform mat4 uVP; uniform float uTime;`;

/** What every tree has in common, near or far. Heights and widths are shares of the tree's height; `draw` is its own random number. */
export const CROWN = `
bool leafy(int k){ return k == ${BROADLEAF}; } bool bare(int k){ return k == ${SNAG}; }
float girth(int k, float y){
  if (leafy(k)) { float u = (y-.56)/.45; return .42*sqrt(max(0., 1.-u*u)); }
  return .225*pow(max(0., 1.-y), .8)+.012;
}
float spread(int k, float draw){
  float w = .8+.55*fract(draw*7.);
  return k == ${BROADLEAF} ? .85+.4*fract(draw*7.) : k == ${FIR} ? w*.66 : k == ${LARCH} ? w*.86 : k == ${SNAG} ? w*.55 : w;
}
// how much sun is left at p (from the foot, in heights) after the way through its own crown, r wide there and size metres high
float through(vec3 p, float r, float size, int k){
  const vec2 s = normalize(SUN.xz); float b = dot(p.xz, s), t = -b + sqrt(max(0., b*b + r*r - dot(p.xz,p.xz)));
  return exp(-t*size*(leafy(k) ? .20 : k == ${LARCH} ? .16 : bare(k) ? .03 : .27));
}
`;
/** Colour runs in stands, then differs tree by tree. Needs uDetail. */
export const COAT = `
vec3 coat(int k, float draw, vec2 foot){
  float stand = textureLod(uDetail, foot/640.+.3, 0.).b, own = fract(draw*13.7);
  if (k == ${FIR}) return mix(vec3(.021,.046,.032), vec3(.042,.071,.040), own);
  if (k == ${LARCH}) return mix(mix(vec3(.105,.115,.030), vec3(.21,.145,.032), smoothstep(.3,.75,own*.5+stand*.9-.2)), vec3(.17,.09,.028), step(.92,own));
  if (k == ${BROADLEAF}) {
    float h = clamp(fract(draw*31.3)*.6 + (stand-.5)*1.6 + .2, 0., 1.);
    return h < .46 ? mix(vec3(.055,.095,.022), vec3(.115,.140,.030), h/.46) : h < .86 ? mix(vec3(.14,.14,.030), vec3(.23,.165,.030), (h-.46)/.4) : mix(vec3(.18,.082,.022), vec3(.115,.050,.022), (h-.86)/.14);
  }
  if (k == ${SNAG}) return mix(vec3(.13,.12,.105), vec3(.26,.24,.205), own);
  return mix(vec3(.026,.052,.023), vec3(.074,.095,.033), clamp(own*.7+stand-.35, 0., 1.));
}
`;
export const BARK = `
vec3 barkOf(int k){ return leafy(k) ? vec3(.13,.115,.09) : bare(k) ? vec3(.17,.155,.135) : vec3(.075,.055,.042); }
`;
/** Light on leaves: `ao` is how much of the sky reaches them, `self` how much of the sun its own boughs let by. */
export const LEAFLIT = `
vec4 leaves(vec3 alb, vec3 N, vec3 V, float ao, float self, vec2 light, int k, float wood, float dist){
  float nl = max(0., dot(N,SUN)*.72+.28)*(.10+.90*self);
  // the sun behind them shines through where the crown is thin
  float back = pow(max(0., dot(-V,SUN)), 5.)*(.25+.75*self)*(leafy(k) ? 1. : k == ${LARCH} ? .95 : .8)*(bare(k) ? 0. : 1.-wood);
  vec3 sun = SUNLIGHT*light.x*ao/PI, direct = alb*sun*nl;
  vec3 col = direct + alb*vec3(1.25,1.2,.65)*sun*back + alb/PI*ambient(-V*dist+uCam, N, light.y)*mix(2.7,1.5,smoothstep(.15,.45,alb.g))*ao; // light goes on from needle to needle, but not through snow
  return vec4(aerial(col, uCam.y, -V, dist), sunShare(direct, col));
}
// snow lies along the backs of the boughs, in lumps; back is how far up on one this is
float snowOn(float y, float draw, vec2 at, float back){
  return smoothstep(820.,1350.,y+260.*(draw-.5))*smoothstep(.52,.70, back + (texture(uDetail, at).b-.5)*.6);
}
`;

/** Sides and heights (degrees) the pictures are taken from. */
const SIDES = 4, FROM = [0, 24, 48, 78];
/** The second row of pictures is, near enough, how the sun sees a tree. */
const LOW = Math.asin(SUN[1]);
const KINDS = TWIG_OF.length;
/** Half a picture's width and height as shares of a tree's height. */
const HALF = { cone: 0.3, round: 0.5, high: 0.525 };

export interface Album { pics: Tex; tile: [number, number] }

/** `near` draws the shape of a kind with a program that writes brightness, lean and cover in the picture's own directions. */
export const takePictures = (gl: GL, tall: number, near: (kind: number, set: Record<string, UniformValue>) => void): Album => {
  const wide = tall / 2;
  const t = createTarget(gl, wide * SIDES * KINDS, tall * FROM.length, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, mips: true }, false);
  const depth = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, t.w, t.h);
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  bind(gl, t);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.clearColor(0.4, 0.5, 0.6, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  for (let k = 0; k < KINDS; k++)
    for (let j = 0; j < SIDES; j++)
      FROM.forEach((deg, i) => {
        const a = (j / SIDES) * 2 * Math.PI, e = (deg * Math.PI) / 180;
        const to = [Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)];
        const right = [Math.sin(a), 0, -Math.cos(a)];
        const up = [to[1]! * right[2]!, to[2]! * right[0]! - to[0]! * right[2]!, -to[1]! * right[0]!];
        const W = k === BROADLEAF ? HALF.round : HALF.cone;
        gl.viewport((k * SIDES + j) * wide, i * tall, wide, tall);
        near(k, { uTo: to, uRight: right, uUp: up, uHalf: [W, HALF.high * Math.cos(e) + W * Math.sin(e)] });
      });
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
  gl.deleteRenderbuffer(depth);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(t.fbo);
  gl.clearColor(0, 0, 0, 1);
  const pics = t.color!;
  gl.bindTexture(gl.TEXTURE_2D, pics.tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 4);
  gl.generateMipmap(gl.TEXTURE_2D);
  return { pics, tile: [wide, tall] };
};

/** The cards, over all trees at once: `Stand` says which stretches of the buffer are in the picture. */
export class Cards {
  readonly mesh: Mesh;
  readonly prog: Program;
  /** the same trees as the sun sees them */
  private shadow: Program;
  constructor(gl: GL, private buffer: WebGLBuffer, layout: number[], private album: Album, from: { grows: string; gone: string }, lit: number) {
    this.mesh = createMesh(gl, [2], new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), new Uint32Array([0, 1, 2, 2, 1, 3]), { buffer, layout });
    const [w, h] = album.tile;
    this.prog = createProgram(gl, "treecards",
      `layout(location=0) in vec2 aP; layout(location=1) in vec4 iP; layout(location=2) in vec2 iR;
uniform sampler2D uLit, uDetail; ${COMMON}${DEPTH}${ATMOS}${CLOUDSHADE}${CROWN} uniform float uWide;
out vec3 vRel; out vec2 vUv; flat out vec3 vAlb, vTo, vRight; flat out vec4 vAt, vTree; flat out vec3 vLight;
${COAT}
void main(){
  float d = distance(iP.xyz, uCam)*uWide, size = iP.w*${from.gone}, there = ${from.grows};
  if (there*size <= 0.) { gl_Position = vec4(2.); return; }
  int kind = int(iR.y/${num(KIND)}), id = int(iR.y - float(kind)*${num(KIND)}); float draw = iR.x;
  vec3 to = uCam - iP.xyz - vec3(0.,.5*size,0.); float dist = length(to); to /= dist;
  to = normalize(vec3(to.x, max(0., to.y), to.z)); // from below it is seen as from the side
  vec3 right = normalize(vec3(to.z,0.,-to.x)), up = cross(to, right);
  float wide = spread(kind, draw), W = (leafy(kind) ? ${HALF.round} : ${HALF.cone})*wide, el = asin(min(.9999,to.y));
  float H = ${HALF.high}*cos(el) + W*sin(el); vec2 q = aP;
  // a cone fills no square: from the side the card narrows with it
  if (!leafy(kind) && q.y > 0.) q.x *= mix(.34, 1., smoothstep(.1,.9,el));
  vec3 p = right*(q.x*W*there) + up*(q.y*H); p.y += .5;
  vec3 P = iP.xyz + p*size; P.xz += .012*size*p.y*max(0.,p.y)*sin(uTime*1.3+draw*30.);
  vRel = P-uCam; vUv = q*.5+.5; vTo = to; vRight = right; vTree = vec4(size, wide, draw, H);
  // between which pictures: side by side, and from how high
  float turn = (atan(to.z,to.x) - draw*6.28)*${num(SIDES / (2 * Math.PI))}, f = floor(turn);
  float row = el < ${rad(1)} ? el/${rad(1)} : el < ${rad(2)} ? 1.+(el-${rad(1)})/${rad(2, 1)} : 2.+min(1.,(el-${rad(2)})/${rad(3, 2)}), i = min(2., floor(row));
  vAt = vec4(float(kind*${SIDES}) + mod(f,${SIDES}.), i, smoothstep(.2,.8,turn-f), row-i);
  vAlb = coat(kind, draw, iP.xz); vec2 light = texelFetch(uLit, ivec2(id%${lit}, id/${lit}), 0).rg; vLight = vec3(light.x*cloudShade(iP.xyz+vec3(0.,.6*size,0.)), light.y, float(kind)+.5);
  vec4 c = uVP*vec4(vRel,1.); gl_Position = logz(c);
  // the card stands where the trunk is; to whatever it touches it is as near as the front of the crown
  gl_Position.z = logz(vec4(0.,0.,0.,max(.1, c.w - W*size*.6))).z/max(.1, c.w - W*size*.6)*c.w;
}`,
      `in vec3 vRel; in vec2 vUv; flat in vec3 vAlb, vTo, vRight; flat in vec4 vAt, vTree; flat in vec3 vLight; out vec4 o; uniform sampler2D uPics, uDetail; ${COMMON}${ATMOS}${AMBIENT}${NOISE}${CROWN}${LEAFLIT}${BARK}
vec4 pic(vec2 at){ return texture(uPics, (at + clamp(vUv, .012, .988))/vec2(${SIDES * KINDS}.,${FROM.length}.)); }
void main(){
  int kind = int(vLight.z); float s0 = vAt.x, s1 = s0 + (mod(s0,${SIDES}.) == ${SIDES - 1}. ? ${1 - SIDES}. : 1.);
  vec4 m = mix(mix(pic(vec2(s0,vAt.y)), pic(vec2(s1,vAt.y)), vAt.z), mix(pic(vec2(s0,vAt.y+1.)), pic(vec2(s1,vAt.y+1.)), vAt.z), vAt.w);
  // smaller copies of a picture thin out what is fine in it: ask less of them
  vec2 g = fwidth(vUv)*vec2(${w}.,${h}.); float lod = max(0., log2(max(g.x,g.y)));
  if (m.a < mix(.5, .36, min(1.,lod/2.5))) discard;
  float dist = length(vRel), y = clamp(.5+(vUv.y*2.-1.)*vTree.w/1.05, 0., 1.); vec3 V = -vRel/dist, up = cross(vTo, vRight);
  vec2 lean = m.gb*2.-1.; vec3 N = normalize(vRight*lean.x + up*lean.y + vTo*sqrt(max(.04, 1.-dot(lean,lean))));
  float wood = bare(kind) ? 0. : smoothstep(.13,.06,m.r), r = girth(kind,y)*vTree.y;
  float self = through(vec3(N.x*r, y, N.z*r), r, vTree.x, kind);
  vec3 alb = mix(vAlb, barkOf(kind), wood); float sn = leafy(kind) || bare(kind) ? 0. : snowOn(vRel.y+uCam.y, vTree.z, vUv*vTree.y*vec2(.13,.33)+vTree.z*37., m.r*.95+.10+.12*V.y);
  alb = mix(alb, vec3(.42,.46,.52), sn*.8);
  o = leaves(alb, N, V, mix(bare(kind) ? .9*m.r : max(.1, (m.r-.16)*(leafy(kind) ? 1.4 : 1.52)), .7, wood), self, vLight.xy, kind, max(wood,sn), dist);
}`);
    this.shadow = createProgram(gl, "treecasts",
      `layout(location=0) in vec2 aP; layout(location=1) in vec4 iP; layout(location=2) in vec2 iR; ${COMMON}${ATMOS}${CAST}${CROWN} out vec2 vUv; flat out vec2 vAt;
void main(){
  int kind = int(iR.y/${num(KIND)}); float draw = iR.x, size = iP.w, wide = spread(kind, draw), W = (leafy(kind) ? ${HALF.round} : ${HALF.cone})*wide;
  float H = ${HALF.high}*${num(Math.cos(LOW))} + W*${num(Math.sin(LOW))}; vec2 q = aP; if (!leafy(kind) && q.y > 0.) q.x *= .42;
  vec3 p = ACROSS*(q.x*W) + UPWARD*(q.y*H); p.y += .5; vec3 P = iP.xyz + p*size; P.xz += .012*size*p.y*max(0.,p.y)*sin(uTime*1.3+draw*30.);
  float turn = (${num(Math.atan2(SUN[2], SUN[0]))} - draw*6.28)*${num(SIDES / (2 * Math.PI))};
  vUv = q*.5+.5; vAt = vec2(float(kind*${SIDES}) + mod(floor(turn+.5), ${SIDES}.), 1.);
  gl_Position = thrownTo(P-uCam, W*size*.75); // behind its own crown, which through() has shaded already
}`,
      `in vec2 vUv; flat in vec2 vAt; uniform sampler2D uPics; void main(){ if (texture(uPics, (vAt + clamp(vUv, .012, .988))/vec2(${SIDES * KINDS}.,${FROM.length}.)).a < .42) discard; }`);
  }
  cast(gl: GL, runs: readonly { first: number; n: number }[], floats: number, set: Record<string, UniformValue>) {
    use(gl, this.shadow, set, { uPics: this.album.pics });
    this.lay(gl, runs, floats);
  }
  draw(gl: GL, runs: readonly { first: number; n: number }[], floats: number, ...sets: Record<string, UniformValue>[]) {
    use(gl, this.prog, ...sets, { uPics: this.album.pics });
    this.lay(gl, runs, floats);
  }
  private lay(gl: GL, runs: readonly { first: number; n: number }[], floats: number) {
    gl.bindVertexArray(this.mesh.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    for (const r of runs) {
      // WebGL2 cannot start at an instance, so the stretch is reached by moving the pointers
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, floats * 4, r.first * floats * 4);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, floats * 4, r.first * floats * 4 + 16);
      gl.drawElementsInstanced(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_INT, 0, r.n);
    }
  }
}
const rad = (i: number, less?: number) => num(((FROM[i]! - (less === undefined ? 0 : FROM[less]!)) * Math.PI) / 180);
