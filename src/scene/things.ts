import type { Frustum, GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import { bind, createMesh, createProgram, createTarget, drawMesh, frustum, texture2D, texture3D, updateMesh, use } from "../gfx/gl";
import { Q } from "../gfx/quality";
import { squeezeOne } from "../gfx/squeeze";
import { ATMOS, DEPTH, HEIGHT, NOISE } from "../gfx/glsl";
import { AMBIENT } from "../gfx/skylight";
import { VOLUME } from "./noises";
import { BROADLEAF, FADE, KIND, LARCH, SNAG, Stand, SWAP, TREE } from "./wood";
import { broadleaf, conifer, CORNER, paintTwigs } from "./boughs";
import { BARK, Cards, COAT, CROWN, LEAFLIT, takePictures } from "./impostor";
import type { Reach } from "./wood";
import { MEADOW } from "./meadow";
import { Bins, Book, point, weld } from "./bins";
import { Scree } from "./scree";
import { boulder, SHAPES, SOLID } from "./stones";
import type { Stone } from "./stones";
import { CAST, REMEMBERED } from "./casts";
import type { Inside } from "./casts";
import { CLOUDSHADE, SHADOW } from "./land";
import type { Wood } from "../world/ground";
import type { Flight, Sample } from "../physics/flight";
import { noise2, rng } from "../math/noise";
import { smoothstep, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";

type U = Record<string, UniformValue>;
const COMMON = `uniform vec3 uCam; uniform mat4 uVP; uniform float uTime;`;

// --------------------------------------------------------------- trees ---
const TREES: Reach = Q.trees;
const num = (v: number) => v.toFixed(1);
/** Side of the picture of the shade under the trees. */
export const SHADE = 4096 >> Q.coarse.shade;
/** The baked light of a tree sits in a picture this wide, one dot a tree. */
const LIT = 512;
/** Side of the picture of the twigs. */
const TWIGS = 2048 >> (Q.level === "low" ? 2 : 1);
// a shape grows inside the nearer one over the last of its range, before that one shrinks away: nothing pops
const FADES = `float fades(float d, float range){ return smoothstep(range, range*${SWAP}, d); }
float grows(float d, float range){ return range > 0. ? smoothstep(range*${FADE}, range*${SWAP}, d) : 1.; }`;

/** The near shapes: `picture` writes what the cards of far trees need instead of light. */
const boughProgram = (gl: GL, picture: boolean): Program => createProgram(gl, picture ? "treepictures" : "trees",
  `${picture ? "#define PICTURE" : ""}
layout(location=0) in vec3 aP; layout(location=1) in vec2 aU; layout(location=2) in vec3 aB; layout(location=3) in vec4 iP; layout(location=4) in vec2 iR;
uniform sampler2D uLit, uDetail; ${COMMON}${DEPTH}${NOISE}${ATMOS}${CLOUDSHADE}${CROWN} uniform float uWide; uniform int uForm; uniform vec3 uTo, uRight, uUp; uniform vec2 uHalf;
out vec3 vRel, vHull; out vec2 vUv; out vec4 vAt; flat out vec4 vTree; flat out vec3 vAlb; flat out vec2 vLight;
${COAT}${FADES}
void main(){
  int kind = int(iR.y/${num(KIND)}), id = int(iR.y - float(kind)*${num(KIND)}); float draw = iR.x, own = aB.y, along = aB.x; bool wood = aB.z > .5;
  float d = distance(iP.xyz, uCam)*uWide;
  float there = ${picture ? "1." : `uForm == 0 ? fades(d, ${num(TREES.near)}) : grows(d, ${num(TREES.near)})*fades(d, ${num(TREES.mid)})`};
  if (there <= 0.) { gl_Position = vec4(2.); return; }
  // no two trees alike: every bough has its own length and droop in each, and here and there one is missing
  vec3 p = aP; float h1 = hash12(vec2(own*173.3, draw*61.7)), h2 = hash12(vec2(own*91.1+3., draw*37.9)), out_ = length(p.xz);
  if (own > 0.) {
    if (leafy(kind)) { p.xz *= mix(.80,1.16,h1); p.y += (h2-.5)*.08; }
    else { p.xz *= mix(.76,1.14,h1)*(h2 > (bare(kind) ? .5 : .96) ? 0. : 1.); p.y += out_*(h1-.5)*.35; }
  }
  float wide = ${picture ? "1." : "spread(kind, draw)"}, r = girth(kind, p.y)*wide;
  if (own > 0.) p.xz *= wide;
  float inside = own == 0. ? 0. : clamp(length(p.xz)/max(.02,r), 0., 1.);
  float a = ${picture ? "0." : "draw*6.28"}, ca = cos(a), sa = sin(a); p.xz = mat2(ca,sa,-sa,ca)*p.xz;
  vec3 hull = leafy(kind) ? vec3(p.x, (p.y-.56)*.8, p.z) : vec3(p.x, .35*length(p.xz)+.004, p.z); vHull = normalize(hull+vec3(0.,.0001,0.));
  float size = iP.w; vAt = vec4(through(p, r, size, kind), (leafy(kind) ? mix(.5,1.,along*along)*mix(.6,1.,smoothstep(.15,.85,p.y)) : mix(.42,1.,inside)*mix(.72,1.,p.y)), p.y, wood ? 1. : 0.);
  vTree = vec4(size, draw, own, float(kind)); vUv = aU;
#ifdef PICTURE
  vec3 c = p - vec3(0.,.5,0.); vRel = p; vAlb = vec3(0.); vLight = vec2(0.);
  gl_Position = vec4(dot(c,uRight)/uHalf.x, dot(c,uUp)/uHalf.y, -dot(c,uTo), 1.);
#else
  p.xz *= there;
  vec3 P = iP.xyz + p*size;
  // wind at three sizes: the whole tree leans, boughs ride up and down, twigs tremble
  P.xz += .012*size*p.y*max(0.,p.y)*sin(uTime*1.3+draw*30.);
  if (own > 0.) { float far = along*min(1.,size/12.); P.y += .045*far*sin(uTime*(1.7+1.1*h1)+own*40.+draw*9.); P.xz += .010*far*vec2(sin(uTime*4.3+own*90.+aU.x*3.), cos(uTime*3.7+own*70.+aU.y*3.)); }
  vRel = P-uCam; vAlb = coat(kind, draw, iP.xz);
  vec2 light = texelFetch(uLit, ivec2(id%${LIT}, id/${LIT}), 0).rg; vLight = vec2(light.x*cloudShade(iP.xyz+vec3(0.,.6*size,0.)), light.y);
  gl_Position = logz(uVP*vec4(vRel,1.));
#endif
}`,
  `${picture ? "#define PICTURE" : ""}
in vec3 vRel, vHull; in vec2 vUv; in vec4 vAt; flat in vec4 vTree; flat in vec3 vAlb; flat in vec2 vLight; out vec4 o; uniform sampler2D uTwigs, uDetail; uniform vec3 uTo, uRight, uUp; ${COMMON}${ATMOS}${AMBIENT}${CROWN}${LEAFLIT}${BARK}
void main(){
  int kind = int(vTree.w+.5); bool wood = vAt.w > .5; vec3 hull = normalize(vHull), gN = cross(dFdx(vRel),dFdy(vRel)); gN = gN/max(1e-12,length(gN));
  int of = kind == ${BROADLEAF} ? 2 : kind == ${LARCH} ? 1 : kind == ${SNAG} ? 3 : 0;
#ifdef PICTURE
  vec3 V = uTo;
#else
  float dist = length(vRel); vec3 V = -vRel/dist;
#endif
  if (dot(gN,V) < 0.) gN = -gN;
  vec4 m; vec3 N = hull; float open = vAt.y;
  if (wood) {
    float furrow = texture(uDetail, vec2(vUv.x*1.7+vTree.y*7., (vAt.z*vTree.x+vTree.y*50.)*.16)).b;
    m = vec4(mix(.35,1.05,smoothstep(.3,.7,furrow)), .5, .5, 1.); open = vTree.z == 0. ? mix(.75,.5,smoothstep(.05,.3,vAt.z)) : .5; if (bare(kind)) open = .9; N = normalize(hull*.4+gN);
  } else {
    vec2 g = fwidth(vUv)*512.;
    m = texture(uTwigs, (clamp(vUv,.004,.996) + vec2(of&1, of>>1))*.5);
    float lod = max(0., log2(max(g.x,g.y)));
    // a picture seen from its edge is a line across the crown: let it go
    if (m.a < mix(.5, .28, min(1.,lod/3.)) + .55*smoothstep(.26,.04,abs(dot(gN,V)))) discard;
    vec2 lean = m.gb*2.-1.; vec3 x = normalize(cross(gN, vec3(.01,1.,.02)));
    N = normalize(hull*1.1 + gN*sign(dot(gN,hull)+.15)*.55 + x*lean.x*.7 + cross(gN,x)*lean.y*.5);
  }
  float ao = open*mix(.40,1.35,m.r);
#ifdef PICTURE
  vec3 n = normalize(N*.6+hull); o = vec4(wood && !bare(kind) ? .05 : min(1., .16+ao/1.6), dot(n,uRight)*.5+.5, dot(n,uUp)*.5+.5, 1.);
#else
  vec3 alb = wood ? leafy(kind) || bare(kind) ? barkOf(kind) : mix(barkOf(kind), vAlb, .65*smoothstep(.12,.45,vAt.z)) : vAlb; float sn = 0.;
  if (!leafy(kind) && !bare(kind)) { vec3 w = vRel+uCam; sn = snowOn(w.y, vTree.y, (w.xz+w.y*vec2(.8,-.6))/3.1, (1.-abs(vUv.x*2.-1.))*.52+m.r*.22+gN.y*.06+.04)*(wood ? 0. : 1.); alb = mix(alb, vec3(.52,.56,.62), sn*.8); }
  o = leaves(alb, N, V, ao, vAt.x, vLight, kind, wood ? 1. : sn, dist);
#endif
}`);

export class Trees {
  private prog: Program;
  readonly total: number;
  /** foot, height and draw of every tree, for whoever flies past */
  readonly trunks: { x: number; y: number; z: number; size: number }[] = [];
  /** where trees keep the sun off the ground, splatted once */
  readonly shade: Tex;
  private stand: Stand;
  private all: Mesh;
  /** near and further shapes, each as conifer and as broadleaf; and what they read their trees from, filled anew for each picture */
  private forms: { near: readonly [Mesh, Mesh]; mid: readonly [Mesh, Mesh] };
  private picked: WebGLBuffer;
  private sorted = new Float32Array(TREE * 1024);
  private twigs: Tex;
  private cards: Cards;
  private lit: Tex | null = null;
  constructor(private gl: GL, { trees, shade }: Wood) {
    for (let i = 0; i < trees.length; i += TREE) this.trunks.push({ x: trees[i]!, y: trees[i + 1]!, z: trees[i + 2]!, size: trees[i + 3]! });
    this.shade = squeezeOne(gl, texture2D(gl, SHADE, SHADE, { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, mips: true }, shade));
    this.stand = new Stand(trees, TREES);
    this.total = this.stand.total;
    this.all = createMesh(gl, [4, 2], this.stand.data);
    this.picked = gl.createBuffer();
    const shape = ({ v, i }: { v: Float32Array; i: Uint32Array }) => createMesh(gl, CORNER, v, i, { buffer: this.picked, layout: [4, 2] });
    const [fine, plain] = Q.level === "low" ? [84, 54] : [128, 64];
    this.forms = { near: [shape(conifer(fine, true)), shape(broadleaf(Q.level === "low" ? 150 : 270, 15, 0.14, 4))], mid: [shape(conifer(plain, false)), shape(broadleaf(75, 15, 0.235, 3))] };
    this.twigs = paintTwigs(gl, TWIGS);
    const camera = boughProgram(gl, true);
    const album = takePictures(gl, Q.level === "low" ? 96 : 160, (kind, set) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.picked);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 1, 0.37, (kind + 0.25) * KIND]), gl.STREAM_DRAW);
      use(gl, camera, set, { uTwigs: this.twigs, uDetail: this.twigs, uLit: this.twigs }); // every sampler needs a picture that is not being painted
      drawMesh(gl, this.forms.mid[kind === BROADLEAF ? 1 : 0], 1); // of the shape whose place they take
    });
    gl.deleteProgram(camera.prog);
    this.cards = new Cards(gl, this.all.vbo, [4, 2], album, { grows: `smoothstep(${num(TREES.mid * FADE)}, ${num(TREES.mid * SWAP)}, d)`, gone: `smoothstep(${num(TREES.gone)}, ${num(TREES.gone * 0.96)}, d)` }, LIT);
    this.prog = boughProgram(gl, false);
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
  cast(set: U, inside: Inside) {
    this.cards.cast(this.gl, this.stand.within(inside), TREE, set);
  }
  draw(frame: U, maps: U, cam: Vec3, zoom: number) {
    const gl = this.gl;
    this.lit ??= this.light(maps);
    const s = this.stand;
    s.look(frame.uVP as Float32Array, cam, zoom);
    gl.disable(gl.CULL_FACE);
    const own: U = { uLit: this.lit, uTwigs: this.twigs, uWide: 1 / zoom };
    use(gl, this.prog, frame, maps, own);
    const form = this.prog.uniforms.get("uForm")!.loc;
    ([["near", s.near], ["mid", s.mid]] as const).forEach(([which, { data, n }], k) => {
      if (!n) return;
      // conifers from the front, broadleaves from the back
      if (this.sorted.length < n * TREE) this.sorted = new Float32Array(n * TREE * 2);
      let a = 0, b = n;
      for (let o = 0; o < n * TREE; o += TREE) {
        const to = (Math.floor(data[o + 5]! / KIND) === BROADLEAF ? --b : a++) * TREE;
        for (let q = 0; q < TREE; q++) this.sorted[to + q] = data[o + q]!;
      }
      gl.uniform1i(form, k);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.picked);
      gl.bufferData(gl.ARRAY_BUFFER, this.sorted, gl.STREAM_DRAW, 0, n * TREE);
      this.forms[which].forEach((mesh, leaved) => {
        const count = leaved ? n - a : a;
        if (!count) return;
        gl.bindVertexArray(mesh.vao);
        point(gl, this.picked, CORNER.length, [4, 2], leaved ? a : 0);
        drawMesh(gl, mesh, count);
      });
    });
    this.cards.draw(gl, s.cards, TREE, frame, maps, own);
  }
}

// --------------------------------------------------------------- rocks ---
const RC = 48;
/** Drawn pixels its size comes to at which a boulder takes its next finer shape: 8, 32, 128, then 512 triangles. */
const FINER = [3, 10, 30].map((px) => px * Q.rocks.coarse);
/** A corner of a boulder turned to its heading and lean. */
const LAID = `vec3 laid(vec3 p, vec3 r){ float a = r.x*6.28, b = (r.y-.5)*.7; p.xy = mat2(cos(b),sin(b),-sin(b),cos(b))*p.xy; p.xz = mat2(cos(a),sin(a),-sin(a),cos(a))*p.xz; return p; }
`;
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
  private shadow: Program;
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
  constructor(private gl: GL, stones: Stone[], scree: Scree) {
    this.stones = stones;
    this.scree = scree;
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
    this.shadow = createProgram(gl, "rockcasts", `layout(location=0) in vec3 aP; layout(location=1) in vec4 iP; layout(location=2) in vec3 iR; uniform vec3 uCam; ${CAST}
${LAID} void main(){ gl_Position = thrownTo(iP.xyz + laid(aP, iR)*iP.w*.94 - uCam, .12*iP.w); }`, "void main(){}");
    this.prog = createProgram(gl, "rocks",
      `layout(location=0) in vec3 aP; layout(location=1) in vec4 iP; layout(location=2) in vec3 iR;
${COMMON}${DEPTH}${HEIGHT}${LAID}uniform sampler2D uPhotoS; out vec3 vRel, vL, vTint, vGround; out float vSun, vAo, vH, vUp, vSize;
void main(){
  vec3 p = laid(aP, iR);
  float d = distance(iP.xyz,uCam); float s = iP.w*max(step(${SOLID}, iP.w), smoothstep(.3,1.2,d-iP.w))*smoothstep(420.,300.,d*(iP.w < ${SOLID} ? ${(1 / Q.rocks.reach).toFixed(3)} : 1.)*mix(1.,.4,smoothstep(.5,2.5,iP.w)));
  vec3 c = textureLod(uPhotoS,(iP.xz-ST.xy)/ST.zw,5.).rgb; vTint = mix(vec3(1.),c/max(.03,dot(c,vec3(.3,.55,.15))),.35); vL = p*iP.w; vH = p.y; vSize = iP.w; vec3 n; surface(iP.xz, n, vSun, vAo); vGround = n;
  if (s < .02) { gl_Position = vec4(2.); return; }
  vRel = iP.xyz + p*s - uCam; vUp = dot(p*s - vec3(0., iR.z*iP.w, 0.), n); gl_Position = logz(uVP*vec4(vRel,1.));
}`,
      `in vec3 vRel, vL, vTint, vGround; in float vSun, vAo, vH, vUp, vSize; out vec4 o; uniform sampler2D uRock, uDetail; ${COMMON}${ATMOS}${AMBIENT}${CLOUDSHADE}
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
  vec3 col = alb/PI*(SUNLIGHT*max(0.,dot(n,SUN))*sun + ambient(P, n, ao));
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(alb/PI*SUNLIGHT*max(0.,dot(n,SUN))*sun, col));
}`);
  }
  /** The boulders that count in one of the sun's maps. */
  cast(set: U, inside: Inside, near: boolean) {
    const { gl, data, bins, book, kind } = this;
    const F = ROCK[0]! + ROCK[1]!, least = near ? 0.5 : 2;
    bins.clear();
    for (const p of this.piles) if (inside(p.lo, p.hi)) for (let i = p.from; i < p.to; i++) if (data[i * F + 3]! >= least) bins.add(kind[i]! * 4 + 1, data, i * F);
    if (!bins.upload()) return;
    use(gl, this.shadow, set);
    gl.bindVertexArray(book.vao);
    for (let k = 1; k < bins.n.length; k += 4) if (bins.n[k]) point(gl, bins.buffer, 1, ROCK, bins.first[k]!), book.draw(k, bins.n[k]!);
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
const { side: TUFTS, blades: BLADES } = Q.grass;
/** Metres between tufts, metres to the last of them, and the lattice is laid in squares of this many a side: only those in the picture are drawn. */
const GAP = 0.31, REACH = (TUFTS * GAP) / 2, PLOT = Math.max(1, Math.round(TUFTS / 10));
/** A tuft: blades of three triangles each, and one flower or seed head that few have. Floats: across, up, which blade. */
const tuft = (): { v: Float32Array; i: Uint32Array } => {
  const v: number[] = [], i: number[] = [];
  for (let b = 0; b < BLADES; b++) {
    v.push(-1, 0, b, 1, 0, b, -0.7, 0.5, b, 0.7, 0.5, b, 0, 1, b);
    i.push(...[0, 1, 2, 2, 1, 3, 2, 3, 4].map((k) => k + b * 5));
  }
  const o = BLADES * 5;
  v.push(-1, 0, -1, 1, 0, -1, 0, 1, -1, -1, 0, -2, 1, 0, -2, 0, -1, -2, 0, 1, -2);
  i.push(o, o + 1, o + 2, o + 3, o + 5, o + 4, o + 3, o + 4, o + 6);
  return { v: new Float32Array(v), i: new Uint32Array(i) };
};
/** Tufts live on a world lattice that follows the camera; placed entirely on the GPU. */
export class Grass {
  private mesh?: Mesh;
  private prog?: Program;
  constructor(private gl: GL) {
    if (!TUFTS) return;
    const { v, i } = tuft();
    this.mesh = createMesh(gl, [3], v, i);
    this.prog = createProgram(gl, "grass",
      `layout(location=0) in vec3 aP; ${COMMON}${DEPTH}${HEIGHT}${NOISE} uniform sampler2D uDetail, uPhotoS, uShade; uniform vec2 uFrom; uniform int uAcross; uniform vec4 uTrod; uniform float uFeet, uPix; out vec3 vRel, vC, vN; out float vS, vFar;
${ATMOS}${CLOUDSHADE}${MEADOW}${REMEMBERED}
void main(){
  const float S = ${GAP}, R = ${num(REACH)}; vec2 g = uFrom + vec2(gl_InstanceID%uAcross, gl_InstanceID/uAcross); vec2 c = floor(uCam.xz/S) + g;
  gl_Position = vec4(2.);
  float a = hash12(c), b = hash12(c+71.3), e = hash12(c+13.9); vec2 w = (c + vec2(a,b)*1.4)*S; float d = distance(w,uCam.xz);
  // one in the distance does with fewer blades, and wider ones
  if (d > R || aP.z > mix(${num(BLADES)}, 1.5, smoothstep(R*.2, R*.8, d))) return;
  float h = heightAt(w,false);
  // most of the lattice is behind the camera: leave before the costly part
  vec4 root = uVP*vec4(vec3(w.x,h,w.y)-uCam, 1.);
  if (root.w < -1. || abs(root.x) > root.w*1.1+1.5 || root.y > root.w*1.1+1.5 || root.y < -root.w*1.1-2.5) return;
  vec3 ph = textureLod(uPhotoS,(w-ST.xy)/ST.zw,1.).rgb; float grows = inStrip(w)*smoothstep(1.02,1.2,ph.g/max(.01,max(ph.r,ph.b)))*smoothstep(1300.,900.,h);
  if (grows <= 0.) return;
  vec3 nn; float sun, ao; surface(w,nn,sun,ao); grows *= smoothstep(.7,.9,nn.y);
  Meadow m = meadowAt(w, smoothstep(.9,.97,nn.y)*smoothstep(330.,230.,h), textureLod(uDetail,w/310.,0.).b, textureLod(uDetail,w/47.,0.).b, textureLod(uDetail,w/7.3,0.).b);
  // it stands thicker and taller in clumps: there the blades of a tuft spring from one foot, elsewhere they are strewn between
  float clump = smoothstep(.42,.62, textureLod(uDetail, w/5.3, 0.).b*.7 + .3*e)*(1.-m.mown), id = aP.z;
  float r1 = hash12(c*1.7+id*13.1), r2 = hash12(c+id*7.7+31.), th = (id + r1*.9)*6.2832/${num(BLADES)} + a*6.28; vec2 out_ = vec2(cos(th), sin(th));
  vec2 off = out_*mix(.04+.30*r2, .015+.07*r2, clump);
  float tall = (.055 + .13*r1*r1 + .15*clump*(.45+.55*r2) + .08*m.lush)*(1.-.35*m.dry);
  tall = mix(tall, .035+.035*r1, m.mown);
  float edge = grows*smoothstep(R, R*.4, d), wide = .0036+uPix*d; /* never thinner than two pixels, or it flickers */ bool stem = id < -.5, head = id < -1.5;
  float flower = step(a, .30*m.drift), seed = (1.-flower)*(1.-m.mown)*step(1.-(.02+.20*max(m.dry, clump*.4)), b);
  if (stem) { if (flower + seed <= 0.) return; off *= .5; tall = flower > 0. ? .10+.17*e : .24+.20*e; wide *= .7; }
  tall *= edge; if (tall < .012) return;
  // somebody stands here, or has slid along: blades lie down, away from his feet
  vec2 way = uTrod.zw, at = w + off - uTrod.xy; at -= way*clamp(dot(at,way)/max(1e-4,dot(way,way)), 0., 1.);
  float gone = length(at), trod = smoothstep(.75,.22,gone + .25*(r2-.5))*uFeet;
  float y = head ? 1. : aP.y, lean = mix(.18+.45*r2, .35+.55*r1, clump)*(stem ? .35 : 1.);
  vec2 wind = vec2(-.6,.4)*(.3+.3*sin(uTime*2.1+w.x*.6+w.y*.4)+.2*sin(uTime*5.+r1*20.));
  vec2 bend = (out_*lean*1.3 + wind*(.3+.5*r2))*y*y*tall, side = vec2(-out_.y, out_.x);
  bend = mix(bend, normalize(at+out_*.02)*y*tall*1.1, trod);
  vec2 P2 = off + bend + (head ? vec2(0.) : side*aP.x*wide);
  vec3 P = vec3(w.x+P2.x, h - dot(nn.xz,P2)/nn.y - .015 + y*tall*(1.-.25*lean*lean)*(1.-.88*trod), w.y+P2.y);
  if (head) { float big = flower > 0. ? .011+.0009*d : .005+.0006*d; P.xz += side*aP.x*big + out_*aP.y*big*(flower > 0. ? 1. : .4); P.y += aP.y*big*(flower > 0. ? .5 : 4.); }
  vRel = P-uCam; vN = normalize(vec3(out_.x*.8,1.2,out_.y*.8)+nn);
  float tree = texture(uShade, w/SZ+.5).r*smoothstep(.45,.7,nn.y);
  vS = sun*(1.-.85*tree*remembered(length(vRel)))*cloudShade(P);
  ph = mix(ph, dot(ph,vec3(.3,.55,.15))*vec3(1.02,1.12,.62), .55);
  vec3 ground = ph*.62*m.tint;
  vC = ground*mix(vec3(.84,.95,.88), vec3(1.26,1.14,.80), r1)*mix(.36+1.10*y, .8+.4*y, m.mown);
  if (seed > 0. && stem) vC = mix(ground*1.3, vec3(.17,.125,.055), head ? .4+.5*b : .3);
  if (flower > 0. && head) vC = m.bloom*(.8+.4*e);
  // far blades fade into the colour of the ground under them
  vFar = smoothstep(R*.20, R*.8, d); if (!(head && flower > 0.)) vC = mix(vC, ground, vFar*.75);
  gl_Position = logz(uVP*vec4(vRel,1.));
}`,
      `in vec3 vRel, vC, vN; in float vS, vFar; out vec4 o; uniform vec3 uFocus; ${COMMON}${ATMOS}${AMBIENT}${SHADOW}
void main(){ float d = length(vRel); vec3 V = -vRel/d; float sh = vS*heroShadow(vRel,.002); vec3 N = normalize(vN);
  float lit = mix(.35+.6*max(0.,dot(N,SUN)) + .7*pow(max(0.,dot(-V,SUN)),3.), .5, vFar);
  vec3 c = vC/PI*(SUNLIGHT*sh*lit + ambient(vRel+uCam, N, 1.)*.95);
  o = vec4(aerial(c,uCam.y,-V,d), sunShare(vC/PI*SUNLIGHT*sh*lit, c)); }`);
  }
  draw(frame: U, maps: U, cam: Vec3, above: number, flight: Flight, now: number) {
    if (!this.mesh || !this.prog || above > 14 || cam[1] > 1300) return;
    const gl = this.gl;
    gl.disable(gl.CULL_FACE);
    // from where he touched down to where he is: read off the flight, so that any moment can be drawn on its own
    const here = sampleAt(flight, now), first = sampleAt(flight, Math.min(now, flight.events.land)).p, feet = here.p;
    use(gl, this.prog, frame, maps, { uTrod: [first[0], first[2], feet[0] - first[0], feet[2] - first[2]], uFeet: smoothstep(0.45, 0.05, here.agl - 0.9) });
    const see = frustum(frame.uVP as Float32Array);
    const half = TUFTS / 2;
    for (let j = 0; j < TUFTS; j += PLOT) {
      // this row of squares, from the first that shows to the last; the ground may rise or fall steeply within reach
      const z = (j - half) * GAP;
      let from = -1, to = 0;
      for (let i = 0; i < TUFTS; i += PLOT) {
        const x = (i - half) * GAP, w = PLOT * GAP;
        if (Math.hypot(Math.max(0, x, -x - w), Math.max(0, z, -z - w)) > REACH + 1 || !see([x - 1, -above - 60, z - 1], [x + w + 1, 45, z + w + 1])) continue;
        if (from < 0) from = i;
        to = Math.min(TUFTS, i + PLOT);
      }
      if (from >= 0) use(gl, this.prog, { uFrom: [from - half, j - half], uAcross: to - from }), drawMesh(gl, this.mesh, (to - from) * Math.min(PLOT, TUFTS - j));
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
export const cloudVolume = (gl: GL, noise: Uint8Array): Tex => texture3D(gl, VOLUME, noise);
