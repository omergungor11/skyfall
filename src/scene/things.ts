import type { Frustum, GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import { bind, createMesh, createProgram, createTarget, drawMesh, frustum, texture2D, texture3D, updateMesh, use } from "../gfx/gl";
import { Q } from "../gfx/quality";
import { squeezeOne } from "../gfx/squeeze";
import { ATMOS, DEPTH, HEIGHT, NOISE, SUN } from "../gfx/glsl";
import { BROADLEAF, FADE, FIR, KIND, LARCH, plant, shadeOf, SNAG, Stand, SWAP, TREE } from "./wood";
import type { Reach } from "./wood";
import { MEADOW } from "./meadow";
import { Bins, Book, point, weld } from "./bins";
import { Scree } from "./scree";
import { boulder, placeStones, SHAPES, SOLID } from "./stones";
import type { Stone } from "./stones";
import { CLOUDSHADE, SHADOW } from "./land";
import type { World } from "../world/load";
import type { Terrain } from "../world/terrain";
import type { Flight, Sample } from "../physics/flight";
import { noise2, rng } from "../math/noise";
import { smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";

type U = Record<string, UniformValue>;
const COMMON = `uniform vec3 uCam; uniform mat4 uVP; uniform float uTime;`;

// --------------------------------------------------------------- trees ---
/** Spruce in unit height: whorls of drooping branch cards round a dark core. Floats: position, tint, along, across. */
const conifer = (whorls: number, arms: number): Float32Array => {
  const v: number[] = [];
  const r = rng(whorls * 7 + 1);
  const p = (a: number, d: number, y: number, tint: number, s: number, w: number) => v.push(Math.cos(a) * d, y, Math.sin(a) * d, tint, s, w);
  const core = (rad: number, tint: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832;
      p(a, rad, 0.06, tint, 0.5, 0); p((a + b) / 2, 0, 1, 0.9, 0.5, 0); p(b, rad, 0.06, tint, 0.5, 0);
    }
  };
  if (whorls === 1) {
    // three crossed cut-outs; the shader saws each kind's outline into them
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * 3.1416;
      // across is measured in units of a spruce's half width, so the shader can cut any crown from the card
      const L = () => p(a, -0.23, 0.03, 2, 0, -1), R = () => p(a, 0.23, 0.03, 2, 0, 1), l = () => p(a, -0.025, 1, 2, 1, -0.11), t = () => p(a, 0.025, 1, 2, 1, 0.11);
      R(); L(); l(); R(); l(); t();
    }
    return new Float32Array(v);
  }
  core(0.07, 0.2, 5);
  for (let k = 0; k < whorls; k++) {
    const q = k / whorls;
    const y = 0.09 + 0.88 * q;
    const R = 0.225 * Math.pow(1 - q, 0.8) + 0.012;
    for (let i = 0; i < arms; i++) {
      const a = ((i + (k % 2) * 0.5 + (r() - 0.5) * 0.5) / arms) * 6.2832;
      const l = R * (0.72 + 0.5 * r());
      const w = 0.42 + 1.3 / arms;
      const dy = -l * (0.55 - 0.35 * q) + (r() - 0.5) * 0.02;
      const c = 0.45 + 0.35 * q;
      for (const s of [-1, 1]) {
        p(a, 0, y + l * 0.22, c * 0.6, 0, 0); p(a, l, y + dy, c + 0.2, 1, 0); p(a + s * w, l * 0.66, y + dy * 0.72 - 0.012, c * 0.8, 0.6, s);
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * 6.2832, b = ((i + 1) / 4) * 6.2832;
    p(a, 0.013, -0.05, -1, 0, 0); p(a, 0, 0.5, -1, 0, 0); p(b, 0.013, -0.05, -1, 0, 0);
  }
  return new Float32Array(v);
};

const TREES: Reach = Q.trees;
const num = (v: number) => v.toFixed(1);
/** Side of the picture of the shade under the trees. */
const SHADE = 4096 >> Q.coarse.shade;
/** The baked light of a tree sits in a picture this wide, one dot a tree. */
const LIT = 512;

export class Trees {
  private prog: Program;
  readonly total: number;
  /** foot, height and draw of every tree, for whoever flies past */
  readonly trunks: { x: number; y: number; z: number; size: number }[] = [];
  /** where trees keep the sun off the ground, splatted once */
  readonly shade: Tex;
  private stand: Stand;
  private all: Mesh;
  private near: Mesh;
  private mid: Mesh;
  private card: Mesh;
  /** what `near` and `mid` read their trees from, filled anew for each picture */
  private picked: { near: WebGLBuffer; mid: WebGLBuffer };
  private lit: Tex | null = null;
  constructor(private gl: GL, world: World, f: Flight) {
    const trees = plant(world.terrain, world.colour, f.samples.at(-1)!.p);
    for (let i = 0; i < trees.length; i += TREE) this.trunks.push({ x: trees[i]!, y: trees[i + 1]!, z: trees[i + 2]!, size: trees[i + 3]! });
    this.shade = squeezeOne(gl, texture2D(gl, SHADE, SHADE, { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, mips: true }, shadeOf(trees, SUN, SHADE)));
    this.stand = new Stand(trees, TREES);
    this.total = this.stand.total;
    this.all = createMesh(gl, [4, 2], this.stand.data);
    this.picked = { near: gl.createBuffer(), mid: gl.createBuffer() };
    const shape = (v: Float32Array, buffer: WebGLBuffer) => {
      const { v: data, i } = weld(v, 6);
      const index = new Uint32Array(i);
      return createMesh(gl, [3, 3], data, index, { buffer, layout: [4, 2] });
    };
    this.near = shape(conifer(15, 9), this.picked.near);
    this.mid = shape(conifer(9, 5), this.picked.mid);
    this.card = shape(conifer(1, 5), this.all.vbo);
    this.prog = createProgram(gl, "trees",
      `layout(location=0) in vec3 aP; layout(location=1) in vec3 aT; layout(location=2) in vec4 iP; layout(location=3) in vec2 iR;
${COMMON}${DEPTH}${NOISE} uniform sampler2D uLit; uniform float uWide; uniform int uForm; out vec3 vRel, vN, vT, vQ; out float vR, vSun, vAo, vKind, vY;
// a shape grows inside the nearer one over the last of its range, before that one shrinks away: nothing pops
float fades(float d, float range){ return smoothstep(range, range*${SWAP}, d); }
float grows(float d, float range){ return range > 0. ? smoothstep(range*${FADE}, range*${SWAP}, d) : 1.; }
void main(){
  float d = distance(iP.xyz, uCam)*uWide;
  float there = uForm == 0 ? fades(d, ${num(TREES.near)}) : uForm == 1 ? grows(d, ${num(TREES.near)})*fades(d, ${num(TREES.mid)}) : grows(d, ${num(TREES.mid)});
  float size = iP.w*smoothstep(${num(TREES.gone)}, ${num(TREES.gone * 0.96)}, d), one = smoothstep(${num(TREES.lone * 0.8)}, ${num(TREES.lone)}, d);
  // of three crossed cards the first closes, turns to the camera behind the other two, and opens again to take their place
  bool turned = uForm == 2 && gl_VertexID < 4 && one > .5;
  if (uForm == 2) there *= gl_VertexID < 4 ? abs(2.*one-1.) : 1.-smoothstep(.6, 1., one);
  if (there*size <= 0.) { gl_Position = vec4(2.); return; }
  float a = iR.x*6.28; mat2 r = mat2(cos(a),sin(a),-sin(a),cos(a)); vec3 p = aP; vec3 T = aT; float kind = floor(iR.y/${num(KIND)}); int id = int(iR.y - kind*${num(KIND)});
  float wide = .8+.55*fract(iR.x*7.);
  if (kind == ${BROADLEAF}.) {
    // the cone's branches pushed out into a lumpy round crown
    float lump = .7+.6*hash12(vec2(aP.x*37.+aP.z*91., aP.y*53.)+iR.x*19.);
    float u = (p.y-.57)/.46, crown = .40*sqrt(max(0., 1.-u*u));
    if (aT.x > 1.5) { float to = .40/abs(aP.x == 0. && aP.z == 0. ? 1. : length(aP.xz)); p.xz *= to; T.z *= to; }
    else if (aT.x >= 0.) { float R = .225*pow(max(0.,1.-p.y), .8)+.012; p.xz *= min(2.2, crown/R)*lump; p.y += (lump-1.)*.09; }
    else p.xz *= 2.2;
    wide = .85+.4*fract(iR.x*7.);
  } else if (kind == ${FIR}.) wide *= .66;
  else if (kind == ${LARCH}.) wide *= .9;
  else if (kind == ${SNAG}. && aT.x >= 0. && aT.x < 1.5) p.xz *= aT.z == 0. && aT.y == .5 ? .22 : .5;
  p.xz = r*p.xz*wide;
  vN = kind == ${BROADLEAF}. ? normalize(vec3(p.x, (p.y-.5)*.8+.02, p.z)) : normalize(vec3(p.x, .10+.05*p.y, p.z));
  if (turned) {
    // lit as the round crown it stands for
    vec2 to = normalize(uCam.xz-iP.xz), side = vec2(-to.y, to.x); float across = dot(p.xz, r*vec2(1.,0.));
    p.xz = across*side; vN = normalize(vec3(side*sign(across)+to*.7, .10+.05*p.y).xzy);
  }
  p.xz *= there;
  vQ = p*size; vec3 P = iP.xyz + vQ; P.xz += .012*size*p.y*p.y*sin(uTime*1.3+iR.x*30.);
  vRel = P-uCam; vT = T; vR = iR.x; vKind = kind; vY = aP.y;
  vec2 light = texelFetch(uLit, ivec2(id%${LIT}, id/${LIT}), 0).rg; vSun = light.x; vAo = light.y; gl_Position = logz(uVP*vec4(vRel,1.));
}`,
      `in vec3 vRel, vN, vT, vQ; in float vR, vSun, vAo, vKind, vY; out vec4 o; uniform sampler2D uDetail; ${COMMON}${ATMOS}${CLOUDSHADE}
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist; vec3 N = normalize(vN); vec3 P = vRel+uCam;
  int kind = int(vKind+.5); bool leafy = kind == ${BROADLEAF}, bare = kind == ${SNAG};
  // clusters of leaves at their own size, whatever the card
  float leaf = leafy ? texture(uDetail, (vQ.xz + vQ.y*vec2(.71,.53))/3.1 + vR).a : 1.;
  if (leafy && vT.x >= 0. && leaf < .62*exp(-dist/110.)) discard;
  float cl = exp(-dist/90.), s = vT.y, a = abs(vT.z), ao, nd = texture(uDetail, vec2(s*1.3+vR*5., vT.z*.8+vT.x*2.3+vR)).b;
  if (vT.x > 1.5) {
    float y = s, e, full = 1.;
    if (leafy) { float u = (y-.58)/.45; full = 1.74*sqrt(max(0., 1.-u*u)) + (y < .2 ? .12 : 0.); e = a/max(.001,full); if (e > .86+(nd-.5)*1.1) discard; ao = mix(.45,1.,e)*mix(.5,1.,y); }
    else if (bare) { if (a > .11*(1.-.5*y) + .5*step(.86, fract(y*9.+vR*5.))*step(.4,y)*(1.-y)) discard; ao = .6; }
    else { e = a/max(.02,1.-y); float saw = fract(y*11.+vR*9.+a*.8); if (e > .42+.58*(1.-saw)+(nd-.5)*.5) discard; if (kind == ${LARCH} && nd < .44) discard; ao = mix(.35,1.,e)*mix(.55,1.,y); }
  } else {
    ao = clamp(vT.x,.12,1.)*mix(.55,1.,s);
    if (leafy) {
      // clumps of leaves: ragged cards, holes through to the dark inside
      float ragged = texture(uDetail, vec2(s*2.2+vR*7.+vT.x*3.1, vT.z*.9+vR*3.)).b;
      if (vT.x > 0. && ragged + .25*(1.-a) < .50*min(1.,.35+cl)+.10 && a > .02) discard;
      ao = mix(.5,1.,s)*mix(.45,1.,smoothstep(.15,.9,vY));
    } else if (bare) {
      if (vT.x > 0. && a > .02 && (s > .22+.5*step(.7,fract(nd*5.)) || nd < .5)) discard;
      ao = .7;
    } else {
      float twig = abs(fract(s*9. - a*2.6)-.5)*2.;
      if (vT.x > 0. && a > .02 && twig < (a*1.5-.25+(nd-.5)*1.4)*min(1.,cl*1.6) + (kind == ${LARCH} ? (.62-nd)*cl*1.5 : 0.)) discard;
    }
  }
  // colour runs in stands, then differs tree by tree
  float stand = texture(uDetail, (P.xz)/640.+.3).b, own = fract(vR*13.7);
  vec3 alb = mix(vec3(.022,.045,.024), vec3(.066,.084,.032), clamp(own*.7+stand-.35,0.,1.));
  if (kind == ${FIR}) alb = mix(vec3(.018,.040,.032), vec3(.034,.060,.038), own);
  if (kind == ${LARCH}) alb = mix(mix(vec3(.105,.115,.030), vec3(.21,.145,.032), smoothstep(.3,.75,own*.5+stand*.9-.2)), vec3(.17,.09,.028), step(.92,own));
  if (leafy) { float h = clamp(fract(vR*31.3)*.6 + (stand-.5)*1.6 + .2, 0., 1.); alb = h < .46 ? mix(vec3(.055,.095,.022), vec3(.115,.140,.030), h/.46) : h < .86 ? mix(vec3(.14,.14,.030), vec3(.23,.165,.030), (h-.46)/.4) : mix(vec3(.18,.082,.022), vec3(.115,.050,.022), (h-.86)/.14); }
  if (bare) alb = mix(vec3(.11,.10,.09), vec3(.24,.22,.19), own);
  alb *= .5+nd;
  if (leafy) alb *= mix(1., .55+.75*leaf, exp(-dist/70.));
  float sn = smoothstep(820.,1350.,P.y+260.*(vR-.5))*smoothstep(.62,.86, nd+.36*s*(1.-.8*a))*step(0.,vT.x)*(leafy || bare ? 0. : 1.);
  alb = mix(alb, vec3(.52,.56,.62), sn*.8); ao = mix(ao, max(ao,.7), sn);
  if (vT.x < 0.) { alb = leafy ? vec3(.13,.115,.09) : bare ? vec3(.17,.155,.135) : vec3(.05,.038,.030); ao = .5; }
  float nl = max(0., dot(N,SUN)*.75+.25), back = pow(max(0.,dot(-V,SUN)),4.)*(leafy ? .9 : .5)*(1.-sn)*(bare ? 0. : 1.);
  vec3 col = alb/PI*((SUNLIGHT*(nl+back))*vSun*cloudShade(P)*ao + SKYLIGHT*1.5*ao*vAo*(.6+.4*N.y));
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(alb/PI*SUNLIGHT*nl*vSun*cloudShade(P)*ao, col));
}`);
  }
  /** Sun and sky at the foot of every tree, read off the baked ground once: the whole tree stands in the same light. */
  private light(maps: U): Tex {
    const gl = this.gl;
    const [fbo, view, cut] = [gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null, gl.getParameter(gl.VIEWPORT) as Int32Array, gl.isEnabled(gl.SCISSOR_TEST)];
    const t = createTarget(gl, LIT, Math.max(1, Math.ceil(this.total / LIT)), { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT, filter: gl.NEAREST });
    bind(gl, t);
    gl.disable(gl.SCISSOR_TEST);
    const p = createProgram(gl, "treelight", `layout(location=0) in vec4 iP; ${HEIGHT} flat out vec2 v;
void main(){ vec3 n; surface(iP.xz, n, v.x, v.y); gl_Position = vec4((vec2(gl_VertexID%${LIT}, gl_VertexID/${LIT})+.5)/vec2(${t.w}., ${t.h}.)*2.-1., 0., 1.); gl_PointSize = 1.; }`,
      `flat in vec2 v; out vec4 o; void main(){ o = vec4(v, 0., 1.); }`);
    use(gl, p, maps);
    drawMesh(gl, this.all, 0, gl.POINTS);
    gl.deleteProgram(p.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.deleteFramebuffer(t.fbo);
    gl.viewport(view[0]!, view[1]!, view[2]!, view[3]!);
    if (cut) gl.enable(gl.SCISSOR_TEST);
    return t.color!;
  }
  draw(frame: U, maps: U, cam: Vec3, _see: Frustum, zoom: number) {
    const gl = this.gl;
    this.lit ??= this.light(maps);
    const s = this.stand;
    s.look(frame.uVP as Float32Array, cam, zoom);
    gl.disable(gl.CULL_FACE);
    use(gl, this.prog, frame, maps, { uLit: this.lit, uWide: 1 / zoom });
    const form = this.prog.uniforms.get("uForm")!.loc;
    for (const [k, mesh, buffer, { data, n }] of [[0, this.near, this.picked.near, s.near], [1, this.mid, this.picked.mid, s.mid]] as const) {
      if (!n) continue;
      gl.uniform1i(form, k);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, 0, n * TREE);
      drawMesh(gl, mesh, n);
    }
    gl.uniform1i(form, 2);
    gl.bindVertexArray(this.card.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.all.vbo);
    for (const [runs, corners] of [[s.cards, this.card.count], [s.lone, 6]] as const)
      for (const r of runs) {
        // WebGL2 cannot start at an instance, so the stretch is reached by moving the pointers
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, TREE * 4, r.first * TREE * 4);
        gl.vertexAttribPointer(3, 2, gl.FLOAT, false, TREE * 4, r.first * TREE * 4 + 16);
        gl.drawElementsInstanced(gl.TRIANGLES, corners, gl.UNSIGNED_INT, 0, r.n);
      }
  }
}

// --------------------------------------------------------------- rocks ---
const RC = 48;
/** Drawn pixels its size comes to at which a boulder takes its next finer shape: 8, 32, 128, then 512 triangles. */
const FINER = [3, 10, 30].map((px) => px * Q.rocks.coarse);
/** x, y, z, size; heading, lean, how deep it sits */
const ROCK = [4, 3];
/** Metres at which one of this size has shrunk to nothing; the shader's own rule. The solid ones keep it at every level. */
const gone = (size: number) => (420 / (1 - 0.6 * smoothstep(0.5, 2.5, size))) * (size < SOLID ? Q.rocks.reach : 1);
/** Boulders `from` up to `to` of the list, and the box round them. */
interface Pile { lo: Vec3; hi: Vec3; from: number; to: number; d: number }
/** Fallen blocks along the flown line: the thing that gives the ground its scale. */
export class Rocks {
  private piles: Pile[] = [];
  private prog: Program;
  /** every boulder, for whoever flies past */
  readonly stones: Stone[];
  /** the small stuff that only counts close by */
  private scree: Scree;
  /** the drawn ones as the shader takes them, pile by pile, and where each is gone */
  private data: Float32Array;
  private gone: Float32Array;
  private kind: Uint8Array;
  private book: Book;
  private bins: Bins;
  constructor(private gl: GL, t: Terrain, f: Flight) {
    this.stones = placeStones(t, f);
    this.scree = new Scree(gl, t, f, this.stones);
    // fewer of the small ones on a weak computer: some of these, never others
    const shown = this.stones.filter((q) => q.size >= SOLID || (q.turn * 173) % 1 < Q.rocks.share);
    const cells = new Map<string, Stone[]>();
    for (const q of shown) {
      const key = `${Math.floor(q.x / RC)},${Math.floor(q.z / RC)}`;
      const c = cells.get(key);
      if (c) c.push(q);
      else cells.set(key, [q]);
    }
    const F = ROCK[0]! + ROCK[1]!;
    this.data = new Float32Array(shown.length * F);
    this.gone = new Float32Array(shown.length);
    this.kind = new Uint8Array(shown.length);
    let n = 0;
    for (const list of cells.values()) {
      const pile: Pile = { lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], from: n, to: n + list.length, d: 0 };
      for (const q of list) {
        this.data.set([q.x, q.y, q.z, q.size, q.turn, q.tip, q.sunk], n * F);
        this.gone[n] = gone(q.size);
        this.kind[n++] = q.shape;
        [q.x, q.y, q.z].forEach((v, a) => ((pile.lo[a] = Math.min(pile.lo[a]!, v - 1.7 * q.size)), (pile.hi[a] = Math.max(pile.hi[a]!, v + 1.7 * q.size))));
      }
      this.piles.push(pile);
    }
    this.book = new Book(gl, 3, SHAPES.flatMap((s) => [0, 1, 2, 3].map((fine) => weld(boulder(s, fine), 3))), ROCK.length);
    this.bins = new Bins(gl, F, SHAPES.length * 4);
    this.prog = createProgram(gl, "rocks",
      `layout(location=0) in vec3 aP; layout(location=1) in vec4 iP; layout(location=2) in vec3 iR;
${COMMON}${DEPTH}${HEIGHT}uniform sampler2D uPhotoS; out vec3 vRel, vL, vTint, vGround; out float vSun, vAo, vH, vUp, vSize;
void main(){
  float a = iR.x*6.28, b = (iR.y-.5)*1.4; vec3 p = aP; b *= .5; p.xy = mat2(cos(b),sin(b),-sin(b),cos(b))*p.xy; p.xz = mat2(cos(a),sin(a),-sin(a),cos(a))*p.xz;
  float d = distance(iP.xyz,uCam); float s = iP.w*max(step(${SOLID}, iP.w), smoothstep(.3,1.2,d-iP.w))*smoothstep(420.,300.,d*(iP.w < ${SOLID} ? ${(1 / Q.rocks.reach).toFixed(3)} : 1.)*mix(1.,.4,smoothstep(.5,2.5,iP.w)));
  vec3 c = textureLod(uPhotoS,(iP.xz-ST.xy)/ST.zw,5.).rgb; vTint = mix(vec3(1.),c/max(.03,dot(c,vec3(.3,.55,.15))),.35); vL = p*iP.w; vH = p.y; vSize = iP.w; vec3 n; surface(iP.xz, n, vSun, vAo); vGround = n;
  if (s < .02) { gl_Position = vec4(2.); return; }
  vRel = iP.xyz + p*s - uCam; vUp = dot(p*s - vec3(0., iR.z*iP.w, 0.), n); gl_Position = logz(uVP*vec4(vRel,1.));
}`,
      `in vec3 vRel, vL, vTint, vGround; in float vSun, vAo, vH, vUp, vSize; out vec4 o; uniform sampler2D uRock, uDetail; ${COMMON}${ATMOS}${CLOUDSHADE}
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist; vec3 N = normalize(cross(dFdx(vRel),dFdy(vRel))); if (dot(N,V) < 0.) N = -N;
  vec3 P = vRel+uCam, w = pow(abs(N),vec3(4.)); w /= w.x+w.y+w.z; vec3 q = vL/1.15 + P/37.;
  vec4 x = texture(uRock,q.zy), y = texture(uRock,q.xz), z = texture(uRock,q.xy); vec4 r = x*w.x+y*w.y+z*w.z;
  vec3 G = vec3(0.,x.y-.5,x.x-.5)*w.x + vec3(y.x-.5,0.,y.y-.5)*w.y + vec3(z.x-.5,z.y-.5,0.)*w.z; /* the grain again at the size of a hand, near by */
  vec3 H = texture(uRock, (q.xz + q.y*.7)*4.3).rgb - .5;
  vec3 n = normalize(N - 1.3*G*exp(-dist/90.) - vec3(H.x, 0., H.y)*1.1*exp(-dist/30.));
  vec3 fine = texture(uDetail, P.xz/2.3 + P.y*.31).rgb - .5;
  // the same grey limestone as the walls they broke from
  vec3 alb = vTint*vec3(.202,.197,.184)*mix(.6,1.35,smoothstep(.2,.85,r.b))*mix(.55,1.,smoothstep(.55,1.,r.a))*(1.+.5*fine.z*exp(-dist/60.));
  // snow: a cap on whatever faces up, and a drift banked against the foot, shaded like the ground it joins
  float line = smoothstep(1100.,1900.,P.y);
  float cap = smoothstep(.80,.96, n.y+.45*(.5-r.b)+.8*fine.z+.10*vH);
  float bank = smoothstep(.13,-.06, vUp/vSize - .5*fine.z - .25*fine.x);
  float sn = line*max(cap, bank); alb = mix(alb, vec3(.60,.64,.69)*(1.+.12*fine.y), sn);
  vec3 g = normalize(vGround); n = normalize(mix(n, g, max(.8*bank*line, .35*sn)));
  float ao = vAo*mix(mix(.45,1.,smoothstep(-.02,.45,vUp/vSize)), 1., bank*line); float sun = vSun*cloudShade(P)*mix(smoothstep(-.6,-.05,vH), 1., sn);
  vec3 amb = SKYLIGHT*ao*mix(.35,1.,.5+.5*n.y) + SUNLIGHT*.085*ao*(1.-(.5+.5*n.y)*.6);
  vec3 col = alb/PI*(SUNLIGHT*max(0.,dot(n,SUN))*sun + amb*PI*.45);
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(alb/PI*SUNLIGHT*max(0.,dot(n,SUN))*sun, col));
}`);
  }
  /** Every boulder in the picture by shape and by how large it shows, near piles first: they hide the rest. */
  private gather(cam: Vec3, see: Frustum, m: Float32Array, pix: number) {
    const { data, bins, gone, kind } = this;
    const F = ROCK[0]! + ROCK[1]!;
    const [wide, tall] = [1 + Math.hypot(m[0]!, m[4]!, m[8]!), 1 + Math.hypot(m[1]!, m[5]!, m[9]!)];
    const seen: Pile[] = [];
    for (const p of this.piles) {
      const x = Math.max(0, p.lo[0] - cam[0], cam[0] - p.hi[0]), y = Math.max(0, p.lo[1] - cam[1], cam[1] - p.hi[1]), z = Math.max(0, p.lo[2] - cam[2], cam[2] - p.hi[2]);
      p.d = Math.hypot(x, y, z);
      if (p.d < 1050 && see(sub(p.lo, cam), sub(p.hi, cam))) seen.push(p);
    }
    seen.sort((a, b) => a.d - b.d);
    bins.clear();
    for (const p of seen)
      for (let i = p.from, o = i * F; i < p.to; i++, o += F) {
        const x = data[o]! - cam[0], y = data[o + 1]! - cam[1], z = data[o + 2]! - cam[2], size = data[o + 3]!;
        const d = Math.sqrt(x * x + y * y + z * z);
        if (d >= gone[i]!) continue;
        // outside the picture? no shape reaches 1.7 of its size from the middle
        const r = size * 1.7;
        const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
        if (w < -r || Math.abs(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) > w + r * wide || Math.abs(m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) > w + r * tall) continue;
        const px = size / Math.max(0.1, d - size) / pix;
        bins.add(kind[i]! * 4 + (px < FINER[0]! ? 0 : px < FINER[1]! ? 1 : px < FINER[2]! ? 2 : 3), data, o);
      }
  }

  draw(frame: U, maps: U, cam: Vec3, see: Frustum) {
    const { gl, bins, book } = this;
    this.gather(cam, see, frame.uVP as Float32Array, frame.uPix as number);
    if (bins.upload()) {
      use(gl, this.prog, frame, maps);
      gl.bindVertexArray(book.vao);
      for (let fine = 3; fine >= 0; fine--)
        for (let k = fine; k < bins.n.length; k += 4) {
          if (!bins.n[k]) continue;
          point(gl, bins.buffer, 1, ROCK, bins.first[k]!);
          book.draw(k, bins.n[k]!);
        }
    }
    this.scree.draw(frame, maps, cam, see);
  }
}

// --------------------------------------------------------------- grass ---
const BLADES = Q.blades;
/** Metres between blades, and the lattice is laid in squares of this many a side: only those in the picture are drawn. */
const GAP = 0.15, PLOT = Math.max(1, Math.round(BLADES / 10));
/** Blades live on a world lattice that follows the camera; placed entirely on the GPU. */
export class Grass {
  private mesh?: Mesh;
  private prog?: Program;
  constructor(private gl: GL) {
    if (!BLADES) return;
    this.mesh = createMesh(gl, [2], new Float32Array([-1, 0, 1, 0, -0.6, 0.55, 1, 0, 0.6, 0.55, -0.6, 0.55, -0.6, 0.55, 0.6, 0.55, 0, 1]));
    this.prog = createProgram(gl, "grass",
      `layout(location=0) in vec2 aP; ${COMMON}${DEPTH}${HEIGHT}${NOISE} uniform sampler2D uDetail, uPhotoS, uShade; uniform vec2 uFrom; uniform int uAcross; out vec3 vRel, vC, vN; out float vS, vFar;
${ATMOS}${CLOUDSHADE}${MEADOW}
void main(){
  const float S = ${GAP}; vec2 g = uFrom + vec2(gl_InstanceID%uAcross, gl_InstanceID/uAcross); vec2 c = floor(uCam.xz/S) + g;
  float a = hash12(c), b = hash12(c+71.3), e = hash12(c+13.9); vec2 w = (c + vec2(a,b)*1.6)*S; float d = distance(w,uCam.xz);
  float h = heightAt(w,false);
  // most of the lattice is behind the camera or past the last blade: leave before the costly part
  vec4 root = uVP*vec4(vec3(w.x,h,w.y)-uCam, 1.);
  if (d > ${((BLADES * GAP) / 2).toFixed(1)} || root.w < -1. || abs(root.x) > root.w*1.1+1.5 || root.y > root.w*1.1+1.5 || root.y < -root.w*1.1-2.5) { gl_Position = vec4(2.); return; }
  vec3 ph = textureLod(uPhotoS,(w-ST.xy)/ST.zw,1.).rgb; float grows = inStrip(w)*smoothstep(1.02,1.2,ph.g/max(.01,max(ph.r,ph.b)))*smoothstep(1300.,900.,h);
  if (grows <= 0.) { gl_Position = vec4(2.); return; }
  vec3 nn; float sun, ao; surface(w,nn,sun,ao); grows *= smoothstep(.7,.9,nn.y);
  Meadow m = meadowAt(w, smoothstep(.9,.97,nn.y)*smoothstep(330.,230.,h), texture(uDetail,w/310.).b, texture(uDetail,w/47.).b, texture(uDetail,w/7.3).b);
  // tufts: blades stand thicker and taller in clumps
  float clump = smoothstep(.40,.66, texture(uDetail, w/5.3).b);
  float tall = (.06 + .14*e*e + .13*clump + .08*m.lush)*(1.-.35*m.dry);
  tall = mix(tall, .035+.035*e, m.mown);
  float pick = fract(a*91.+e*7.);
  float flower = step(pick, .085*m.drift), seed = (1.-flower)*(1.-m.mown)*step(1.-(.006+.04*max(m.dry, clump*.4)), pick);
  if (flower > 0.) tall = .09+.16*e;
  if (seed > 0.) tall = .22+.18*e;
  tall *= grows*smoothstep(${((BLADES * GAP) / 2).toFixed(1)}, 8., d);
  if (tall < .012) { gl_Position = vec4(2.); return; }
  float th = a*6.28; vec2 r = vec2(cos(th),sin(th)); float wid = .006+.0011*d;
  float y = aP.y, x = aP.x*wid; bool head = gl_VertexID >= 6 && flower+seed > 0.;
  if (flower+seed > 0.) { if (head) { x = aP.x == 0. ? 0. : sign(aP.x)*(flower > 0. ? .016+.0012*d : .004+.0006*d); y = aP.y > .9 ? 1. : flower > 0. ? .93 : .86; } else { x *= .45; y *= 1.5; } }
  float bend = y*y*tall*(.3+.5*b)*(1.-.6*flower); vec2 wind = vec2(-.6,.4)*(.3+.3*sin(uTime*2.1+w.x*.6+w.y*.4)+.2*sin(uTime*5.+a*20.));
  vec3 P = vec3(w.x,h-.02,w.y); P.xz += r*x + (vec2(-r.y,r.x)+wind)*bend; P.y += y*tall;
  if (head && flower > 0.) P.xz += vec2(-r.y,r.x)*(aP.y > .9 ? .022+.0014*d : -.012);
  vRel = P-uCam; vN = normalize(vec3(-r.y,1.3,r.x));
  float tree = texture(uShade, w/SZ+.5).r*smoothstep(.45,.7,nn.y);
  vS = sun*(1.-.85*tree)*cloudShade(P);
  ph = mix(ph, dot(ph,vec3(.3,.55,.15))*vec3(1.02,1.12,.62), .55);
  vec3 ground = ph*.62*m.tint;
  vC = ground*mix(vec3(.86,.95,.9), vec3(1.22,1.12,.82), b)*mix(.45+.95*aP.y, .8+.4*aP.y, m.mown);
  if (seed > 0. && head) vC = mix(ground*1.3, vec3(.17,.125,.055), .4+.5*b);
  if (flower > 0. && head) vC = m.bloom*(.8+.4*e);
  // far blades fade into the colour of the ground under them
  vFar = smoothstep(6., 19., d); if (!(head && flower > 0.)) vC = mix(vC, ground, vFar*.75);
  gl_Position = logz(uVP*vec4(vRel,1.));
}`,
      `in vec3 vRel, vC, vN; in float vS, vFar; out vec4 o; uniform vec3 uFocus; ${COMMON}${ATMOS}${SHADOW}
void main(){ float d = length(vRel); vec3 V = -vRel/d; float sh = vS*heroShadow(vRel,.002); vec3 N = normalize(vN);
  float lit = mix(.35+.6*max(0.,dot(N,SUN)) + .7*pow(max(0.,dot(-V,SUN)),3.), .5, vFar);
  vec3 c = vC/PI*(SUNLIGHT*sh*lit + SKYLIGHT*1.45);
  o = vec4(aerial(c,uCam.y,-V,d), sunShare(vC/PI*SUNLIGHT*sh*lit, c)); }`);
  }
  draw(frame: U, maps: U, cam: Vec3, above: number) {
    if (!this.mesh || !this.prog || above > 14 || cam[1] > 1300) return;
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    use(gl, this.prog, frame, maps);
    const see = frustum(frame.uVP as Float32Array);
    const half = BLADES / 2;
    for (let j = 0; j < BLADES; j += PLOT) {
      // this row of squares, from the first that shows to the last; the ground may rise or fall steeply within reach
      const z = (j - half) * GAP;
      let from = -1, to = 0;
      for (let i = 0; i < BLADES; i += PLOT) {
        const x = (i - half) * GAP, w = PLOT * GAP;
        if (Math.hypot(Math.max(0, x, -x - w), Math.max(0, z, -z - w)) > half * GAP + 1 || !see([x - 1, -above - 60, z - 1], [x + w + 1, 45, z + w + 1])) continue;
        if (from < 0) from = i;
        to = Math.min(BLADES, i + PLOT);
      }
      if (from >= 0) use(gl, this.prog, { uFrom: [from - half, j - half], uAcross: to - from }), drawMesh(gl, this.mesh, (to - from) * Math.min(PLOT, BLADES - j));
    }
  }
}

// --------------------------------------------------------------- smoke ---
const TRAIL = 420;
/** Two camera-facing ribbons laid along the path the ankles took. */
export class Smoke {
  private mesh: Mesh;
  private prog: Program;
  private buf = new Float32Array(TRAIL * 2 * 2 * 8);
  private corners: number;
  constructor(private gl: GL) {
    const index: number[] = [];
    for (let k = 0; k < 2; k++)
      for (let i = 1; i < TRAIL; i++) {
        const c = (k * TRAIL + i) * 2;
        index.push(c - 2, c - 1, c, c - 1, c + 1, c);
      }
    this.mesh = createMesh(gl, [3, 4, 1], this.buf.length, new Uint32Array(index));
    this.corners = index.length;
    this.prog = createProgram(gl, "smoke",
      `layout(location=0) in vec3 aP; layout(location=1) in vec4 aU; layout(location=2) in float aA; ${COMMON}${DEPTH}
out vec3 vRel; out vec4 vU; out float vA; void main(){ vRel=aP; vU=aU; vA=aA; gl_Position = logz(uVP*vec4(aP,1.)); }`,
      `in vec3 vRel; in vec4 vU; in float vA; out vec4 o; uniform sampler2D uDetail; uniform float uSunVis;
uniform float uNear;
${COMMON}${ATMOS}
void main(){
  float r = abs(vU.x); float age = vU.z;
  float n = texture(uDetail, vec2(vU.y*.035+vU.w, vU.x*.16+age*.02+vU.w)).b*.6 + texture(uDetail, vec2(vU.y*.011, vU.x*.07-age*.03+vU.w)).b*.4;
  n = mix(n, texture(uDetail, vec2(vU.y*.11, vU.x*.35+age*.05+vU.w)).b, .35);
  float dens = smoothstep(1., .0, r*1.05 + (n-.46)*2.6*min(1.,.3+age*.9));
  float a = dens*vA; if (a < .004) discard;
  float dist = length(vRel); vec3 V = -vRel/dist;
  float hg = .35+1.6*pow(max(0.,dot(-V,SUN)),6.);
  vec3 alb = mix(vec3(.95,.13,.025), vec3(.95,.42,.25), smoothstep(0.,6.,age)*.7);
  vec3 col = alb/PI*(SUNLIGHT*uSunVis*(.55+.45*vU.x*.6+.25*n)*(.6+hg*.6) + SKYLIGHT*1.3);
  a *= smoothstep(mix(1.2,.6,uNear), mix(6.,2.4,uNear), dist); // clear of the lens, but not gone when the camera comes in close
  o = vec4(aerial(col, uCam.y, -V, dist)*a, a);
}`);
  }
  update(f: Flight, t: number, cam: Vec3) {
    const s0 = f.events.exit + 2.4;
    const s1 = f.events.deploy + 0.4;
    const end = Math.min(t, s1);
    const start = Math.max(s0, t - 14);
    this.mesh.count = 0;
    if (end <= start + 0.05) return;
    const b = this.buf;
    const span = end - start;
    // 840 points a frame: worked out in plain numbers, or the garbage collector would be heard
    for (let i = 0; i < TRAIL; i++) {
      // finer steps next to the pilot
      const q = 1 - i / (TRAIL - 1);
      const te = end - span * (1 - q) * (1 - q);
      const s = sampleAt(f, te);
      const age = t - te;
      const qz = quatZ(s);
      const qx = quatX(s);
      const drift = Math.min(age, 14);
      const w = 0.07 + 1.25 * Math.pow(age, 0.7);
      const a = smoothstep(s0, s0 + 0.5, te) * (1 - smoothstep(s1 - 0.6, s1, te)) * 0.6 * Math.exp(-age * 0.42) * smoothstep(14, 11, age);
      const [dx, dy, dz] = s.v;
      for (let k = 0; k < 2; k++) {
        const side = (k ? 1 : -1) * (0.27 + 0.1 * Math.min(age, 3));
        const x = s.p[0] - qz[0] * 0.95 + qx[0] * side - 1.2 * drift + 0.5 * drift * noise2(te * 1.7, 3 + k) - cam[0];
        const y = s.p[1] - qz[1] * 0.95 + qx[1] * side - 0.25 * drift + 0.55 * drift * noise2(te * 1.9, 13 + k) - cam[1];
        const z = s.p[2] - qz[2] * 0.95 + qx[2] * side + 0.6 * drift + 0.5 * drift * noise2(te * 1.5, 23 + k) - cam[2];
        // across the way flown and the line of sight
        const cx = dy * z - dz * y;
        const cy = dz * x - dx * z;
        const cz = dx * y - dy * x;
        const l = w / Math.max(1e-9, Math.sqrt(cx * cx + cy * cy + cz * cz));
        for (let e = 0; e < 2; e++) {
          const o = ((k * TRAIL + i) * 2 + e) * 8;
          const m = e ? l : -l;
          b[o] = x + cx * m;
          b[o + 1] = y + cy * m;
          b[o + 2] = z + cz * m;
          b[o + 3] = e ? 1 : -1;
          b[o + 4] = te * 60;
          b[o + 5] = age;
          b[o + 6] = k * 0.37;
          b[o + 7] = a;
        }
      }
    }
    updateMesh(this.gl, this.mesh, b, b.length);
    this.mesh.count = this.corners;
  }
  draw(frame: U, maps: U) {
    if (!this.mesh.count) return;
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    use(gl, this.prog, frame, maps);
    drawMesh(gl, this.mesh);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}
const quatZ = (s: Sample): Vec3 => {
  const [x, y, z, w] = s.q;
  return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
};
const quatX = (s: Sample): Vec3 => {
  const [x, y, z, w] = s.q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
};
const sampleAt = (f: Flight, t: number): Sample =>
  f.samples[Math.max(0, Math.min(f.samples.length - 1, Math.round(t * f.hz)))]!;

// -------------------------------------------------------------- flecks ---
/** Ice crystals hanging in the air: the only thing that shows speed high up. */
export class Flecks {
  private mesh: Mesh;
  private prog: Program;
  private n = 3200; // the first 1400 are always there, the rest near the ground
  constructor(private gl: GL) {
    const r = rng(5);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(Array.from({ length: this.n * 4 }, () => r())), gl.STATIC_DRAW);
    this.mesh = createMesh(gl, [2], new Float32Array([-1, 0, 1, 0, -1, 1, 1, 0, 1, 1, -1, 1]), undefined, { buffer, layout: [4] });
    this.prog = createProgram(gl, "flecks",
      `layout(location=0) in vec2 aP; layout(location=1) in vec4 iR; ${COMMON}${DEPTH} uniform vec3 uCamVel; uniform vec2 uRes; uniform float uNear; out float vA; out vec2 vP;
void main(){
  const float B = 36.; vec3 p = mod(iR.xyz*B - uCam + vec3(-1.2,-.7,.6)*uTime, B) - B*.5;
  vec3 q = p + uCamVel*.012; vec4 a = uVP*vec4(p,1.), b = uVP*vec4(q,1.);
  if (a.w < .4 || b.w < .4) { gl_Position = vec4(2.); return; }
  vec2 d = (b.xy/b.w - a.xy/a.w)*uRes; float l = length(d); vec2 t = l > .5 ? d/l : vec2(0,1); vec2 s = vec2(-t.y,t.x);
  float w = max(.7, (.004+.006*iR.w)*(1.+.5*uNear)*uRes.y/a.w); vec4 c = aP.y > .5 ? b : a; c.xy += (s*aP.x*w + t*(aP.y*2.-1.)*w)/uRes*c.w;
  vP = aP; vA = smoothstep(18.,6.,a.w)*smoothstep(.5,2.5,a.w)*(.25+.75*iR.w)*min(1., 5./max(1.,l)+.12+.3*uNear); gl_Position = logz(c);
}`,
      `in float vA; in vec2 vP; out vec4 o; uniform float uSunVis, uFleck; void main(){ float a = vA*(1.-vP.x*vP.x)*uFleck; o = vec4(vec3(1.2,1.15,1.05)*(.3+uSunVis)*a, a*.6); }`);
  }
  draw(frame: U, near = 0) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    use(gl, this.prog, frame);
    drawMesh(gl, this.mesh, near > 0.1 ? this.n : 1400);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}

// -------------------------------------------------------------- clouds ---
/** Tileable volume: r = billows (inverted Worley fbm joined by value noise), g = fine erosion. */
export const cloudVolume = (gl: GL): Tex => {
  const n = 64;
  const r = rng(21);
  const layer = (cells: number) => {
    const p = Array.from({ length: cells ** 3 * 3 }, () => r());
    const out = new Float32Array(n ** 3);
    const w = (v: number) => ((v % cells) + cells) % cells;
    for (let z = 0, k = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++, k++) {
          const u = [(x / n) * cells, (y / n) * cells, (z / n) * cells];
          const c = u.map(Math.floor);
          let m = 9;
          for (let a = -1; a <= 1; a++)
            for (let b = -1; b <= 1; b++)
              for (let e = -1; e <= 1; e++) {
                const i = ((w(c[2]! + a) * cells + w(c[1]! + b)) * cells + w(c[0]! + e)) * 3;
                const dx = c[0]! + e + p[i]! - u[0]!;
                const dy = c[1]! + b + p[i + 1]! - u[1]!;
                const dz = c[2]! + a + p[i + 2]! - u[2]!;
                m = Math.min(m, dx * dx + dy * dy + dz * dz);
              }
          out[k] = 1 - Math.min(1, Math.sqrt(m));
        }
    return out;
  };
  const [a, b, c] = [layer(4), layer(8), layer(16)];
  // smooth value noise joins the billows together, so big clouds are bodies rather than a heap of balls
  const value = (cells: number) => {
    const g = Array.from({ length: cells ** 3 }, () => r());
    const out = new Float32Array(n ** 3);
    const at = (x: number, y: number, z: number) => g[((z % cells) * cells + (y % cells)) * cells + (x % cells)]!;
    const s = (t: number) => t * t * (3 - 2 * t);
    const mix = (p: number, q: number, t: number) => p + (q - p) * t;
    for (let z = 0, k = 0; z < n; z++)
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++, k++) {
          const u = (x / n) * cells, v = (y / n) * cells, w = (z / n) * cells;
          const i = u | 0, j = v | 0, l = w | 0;
          const fx = s(u - i), fy = s(v - j), fz = s(w - l);
          const low = mix(mix(at(i, j, l), at(i + 1, j, l), fx), mix(at(i, j + 1, l), at(i + 1, j + 1, l), fx), fy);
          const high = mix(mix(at(i, j, l + 1), at(i + 1, j, l + 1), fx), mix(at(i, j + 1, l + 1), at(i + 1, j + 1, l + 1), fx), fy);
          out[k] = mix(low, high, fz);
        }
    return out;
  };
  const [v4, v8] = [value(4), value(8)];
  const shape = new Float32Array(n ** 3);
  const erosion = new Float32Array(n ** 3);
  for (let i = 0; i < n ** 3; i++) {
    shape[i] = (a![i]! * 0.55 + b![i]! * 0.3 + c![i]! * 0.15) * 0.7 + (v4[i]! * 0.65 + v8[i]! * 0.35) * 0.5;
    erosion[i] = b![i]! * 0.45 + c![i]! * 0.55;
  }
  // stretch both to the full range, so the thresholds in the shader mean the same whatever the noise
  const d = new Uint8Array(n ** 3 * 2);
  [shape, erosion].forEach((f, ch) => {
    const sorted = Float32Array.from(f).sort();
    const lo = sorted[(f.length * 0.01) | 0]!, hi = sorted[(f.length * 0.99) | 0]!;
    for (let i = 0; i < f.length; i++) d[i * 2 + ch] = 255 * Math.max(0, Math.min(1, (f[i]! - lo) / (hi - lo)));
  });
  return texture3D(gl, n, d);
};
