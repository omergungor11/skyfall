// What streams past close to the ground on the flown strip: scree, dry tufts, dwarf shrubs, wind-packed snow.
// Laid out tile by tile as the camera comes near, from the place alone, so an instant always looks the same.
// Nothing here stands higher than the ground check's own reach, so none of it is solid (boulders are: stones.ts).

import type { Frustum, GL, Program, UniformValue } from "../gfx/gl";
import { createProgram, use } from "../gfx/gl";
import { Q } from "../gfx/quality";
import { Bins, Book, point, weld } from "./bins";
import { ATMOS, DEPTH, HEIGHT } from "../gfx/glsl";
import { CLOUDSHADE } from "./land";
import { Chalets } from "./chalets";
import { inStream } from "./water";
import { boulder, SOLID } from "./stones";
import type { Stone } from "./stones";
import { keepOut } from "./keepout";
import { couloir, heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import type { Flight } from "../physics/flight";
import { fbm, noise2, rng } from "../math/noise";
import { add, addScaled, clamp, norm, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";

type U = Record<string, UniformValue>;

export const KINDS = ["pebble", "stone", "tuft", "shrub", "drift"] as const;
export type Kind = (typeof KINDS)[number];
const far = (range: number) => range * Q.scree.reach;
/** Metres apart the places tried are, and metres from the camera the last of a kind is gone. */
const SPEC: Record<Kind, { step: number; range: number }> = {
  pebble: { step: 0.8, range: far(42) },
  stone: { step: 1.6, range: far(130) },
  tuft: { step: 0.7, range: far(48) },
  shrub: { step: 1.9, range: far(135) },
  drift: { step: 6.5, range: far(200) },
};
/** and from the boulders to the last of the shadows under them */
const CAST = 190;
export const TILE = 24;
/** x, y, z, size, two draws */
export const FLOATS = 6;
/** Metres either side of the flown line that are dressed. */
const WIDE = 80;

const hash = (a: number, b: number, c: number) => {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return v - Math.floor(v);
};
/** Stone fans: here and there a spout of rubble, narrow at the head and spreading down the slope (which runs along x).
 *  0 outside one, and how far down it the place lies. */
const FAN = 22;
const fan = (x: number, z: number): [number, number] => {
  let best = 0;
  let down = 0;
  for (let i = Math.floor(x / FAN) - 1; i <= Math.floor(x / FAN); i++)
    for (let k = Math.floor(z / FAN) - 1; k <= Math.floor(z / FAN) + 1; k++) {
      if (hash(i, k, 1) > 0.55) continue;
      const dx = x - (i + hash(i, k, 2)) * FAN;
      const dz = z - (k + hash(i, k, 3)) * FAN - dx * (hash(i, k, 4) - 0.5) * 0.4;
      if (dx < 0 || dx > 20) continue;
      const half = 0.5 + dx * 0.2;
      const v = smoothstep(half, half * 0.45, Math.abs(dz)) * smoothstep(20, 13, dx);
      if (v > best) [best, down] = [v, dx / 20];
    }
  return [best, down];
};
/** Where heather and grass hold: broad patches with bare ground between, so that they still read at speed. */
const patch = (x: number, z: number) => smoothstep(0.0, 0.14, fbm(x / 14 + 11, z / 14 - 6, 3) + 0.14 * noise2(x / 4, z / 4));

/** The lie of the ground under a tile, on a coarse lattice: read once for all the kinds that grow there. */
const G = 3;
const N = TILE / G + 7;
const lies = new WeakMap<Terrain, Map<number, Float32Array>>();
const lie = (t: Terrain, i: number, k: number) => {
  let m = lies.get(t);
  if (!m) lies.set(t, (m = new Map()));
  const id = (i + 2048) * 4096 + k + 2048;
  let h = m.get(id);
  if (!h) {
    m.set(id, (h = new Float32Array(N * N)));
    for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) h[b * N + a] = heightAt(t, i * TILE + (a - 3) * G, k * TILE + (b - 3) * G);
  }
  return h;
};

/** Those of a tile's instances that are drawn when only a share is: a lower level leaves some out and adds nothing. */
export const thin = (data: Float32Array, share: number): Float32Array => {
  if (share >= 1) return data;
  const kept: number[] = [];
  for (let o = 0; o < data.length; o += FLOATS) if ((data[o + 4]! * 173) % 1 < share) kept.push(...data.subarray(o, o + FLOATS));
  return new Float32Array(kept);
};

/** The instances of one kind in one tile. */
export const layTile = (t: Terrain, f: Flight, kind: Kind, i: number, k: number, clear: (x: number, y: number, z: number) => boolean): { data: Float32Array; lo: number; hi: number } => {
  const none = { data: new Float32Array(0), lo: 0, hi: 0 };
  const x0 = i * TILE;
  const z0 = k * TILE;
  const { from: EDGE_X, line, rubble } = t.route;
  const s0 = x0 - EDGE_X;
  if (s0 < -TILE - 20 || s0 > rubble.small || Math.abs(z0 + TILE / 2 - couloir(Math.max(0, s0 + TILE / 2), line)) > WIDE + TILE) return none;
  // how steep, how hollow, and whether a wall stands above
  const h = lie(t, i, k);
  const H = (x: number, z: number) => {
    const u = clamp((x - x0) / G + 3, 0, N - 1.001);
    const v = clamp((z - z0) / G + 3, 0, N - 1.001);
    const [a, b] = [u | 0, v | 0];
    const [p, q] = [u - a, v - b];
    const o = b * N + a;
    return (h[o]! * (1 - p) + h[o + 1]! * p) * (1 - q) + (h[o + N]! * (1 - p) + h[o + N + 1]! * p) * q;
  };
  const spec = SPEC[kind];
  const out: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  const n = Math.round(TILE / spec.step);
  const rand = rng(((i * 73856093) ^ (k * 19349663) ^ ((KINDS.indexOf(kind) + 1) * 83492791)) >>> 0 || 1);
  for (let b = 0; b < n; b++)
    for (let a = 0; a < n; a++) {
      const x = x0 + ((a + rand()) / n) * TILE;
      const z = z0 + ((b + rand()) / n) * TILE;
      const [keep, big, r1, r2] = [rand(), rand(), rand(), rand()];
      const s = x - EDGE_X;
      if (s < -20 || s > rubble.small) continue;
      const aside = Math.abs(z - couloir(Math.max(0, s), line));
      if (aside > WIDE) continue;
      const gx = (H(x + 2, z) - H(x - 2, z)) / 4;
      const gz = (H(x, z + 2) - H(x, z - 2)) / 4;
      const g = Math.hypot(gx, gz);
      const up = 1 / Math.sqrt(1 + g * g); // the ground normal's y
      if (up < (kind === "drift" ? 0.72 : kind === "shrub" ? 0.7 : 0.6)) continue;
      // a gully: the ground all round stands higher than here
      const hollow = smoothstep(0.1, 1, (H(x + 6, z) + H(x - 6, z) + H(x, z + 6) + H(x, z - 6)) / 4 - H(x, z));
      // under a wall: much higher a little way uphill
      const under = g > 0.05 ? smoothstep(6, 16, H(x + (gx / g) * 9, z + (gz / g) * 9) - H(x, z) - g * 4) : 0;
      const edge = smoothstep(WIDE, WIDE - 30, aside);
      let chance: number;
      let size: number;
      switch (kind) {
        case "pebble": {
          const [in_] = fan(x, z);
          chance = 0.04 + 0.9 * in_ + 0.6 * Math.max(under, hollow);
          size = 0.07 + 0.18 * big * big;
          break;
        }
        case "stone": {
          // in fans and under walls with bare ground between: a group reads at speed, a sprinkle does not
          const [in_, down] = fan(x, z);
          chance = 0.012 + 0.95 * in_ + 0.7 * under + 0.45 * hollow;
          size = Math.min(0.58, 0.2 + 0.3 * big * big + 0.14 * in_ * down + 0.08 * Math.max(under, hollow));
          break;
        }
        case "tuft": {
          const in_ = patch(x + 9, z - 5);
          chance = 0.04 + 1.2 * in_;
          size = 0.9 + 0.8 * big * big + 0.35 * in_;
          break;
        }
        case "shrub": {
          const in_ = patch(x, z);
          chance = 0.012 + 0.95 * in_ + 0.1 * hollow;
          size = 0.8 + 0.45 * big * big + 0.35 * in_;
          break;
        }
        case "drift":
          chance = 0.04 + 1.1 * smoothstep(0, 0.18, fbm(x / 30 - 2, z / 30 + 8, 2));
          size = 1.7 + 2.4 * big * big;
          break;
      }
      if (keep >= chance * edge) continue;
      const y = heightAt(t, x, z);
      if (Math.hypot(x - f.exit[0], z - f.exit[2]) < 8 || Chalets.blocks(x, z) || (y < 500 && inStream(x, z)) || clear(x, y, z)) continue;
      out.push(x, y, z, size!, r1, r2);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
  return out.length ? { data: new Float32Array(out), lo, hi } : none;
};

// ------------------------------------------------------------ shapes ---
/** Floats a corner: position, a tint 0..1 along the thing. */
const tuftShape = (blades: number): Float32Array => {
  const v: number[] = [];
  const r = rng(12);
  for (let i = 0; i < blades; i++) {
    const a = r() * 6.2832;
    const root = 0.11 * Math.sqrt(r());
    const [cx, cz] = [Math.cos(a), Math.sin(a)];
    const lean = 0.06 + 0.26 * r();
    const h = 0.16 + 0.2 * r();
    const w = (0.009 + 0.005 * r()) * Math.sqrt(20 / blades);
    const p = (up: number, side: number) => {
      const out = root + lean * up * up;
      // gathered at the root, arching outwards and over
      v.push(cx * out - cz * side * w, h * up * (1 - 0.3 * up * up * lean * 3), cz * out + cx * side * w, up);
    };
    p(0, -1.3), p(0, 1.3), p(0.55, -0.8);
    p(0, 1.3), p(0.55, 0.8), p(0.55, -0.8);
    p(0.55, -0.8), p(0.55, 0.8), p(1, 0);
  }
  return new Float32Array(v);
};
/** A low, ragged cushion: hundreds of small leaves over a dark heart. Close by they are `pointed`, further off single triangles. */
const shrubShape = (leaves: number, pointed = false): Float32Array => {
  const v: number[] = [];
  const r = rng(31);
  const dome = (a: number, e: number, k: number): Vec3 => [Math.cos(a) * Math.cos(e) * k, Math.sin(e) * 0.75 * k, Math.sin(a) * Math.cos(e) * k];
  for (let i = 0; i < 8; i++) {
    const [a, b] = [(i / 8) * 6.2832, ((i + 1) / 8) * 6.2832];
    for (const p of [dome(a, -0.1, 0.34), dome(b, -0.1, 0.34), dome(0, 1.5708, 0.36)]) v.push(...p, 0.22);
  }
  const size = 0.082 * Math.sqrt(260 / leaves);
  for (let i = 0; i < leaves; i++) {
    const a = r() * 6.2832;
    const e = Math.asin(r() * 1.05 - 0.08);
    const lump = 0.75 + 0.35 * noise2(a * 2.2, e * 3) + 0.15 * r();
    const c = dome(a, e, 0.5 * lump);
    const tint = 0.25 + 0.75 * clamp((c[1] + 0.05) / 0.3, 0, 1) * (0.6 + 0.4 * r());
    const u = norm([r() - 0.5, r() - 0.2, r() - 0.5]);
    const w = norm([r() - 0.5, r() - 0.5, r() - 0.5]);
    // twice as long as wide, broadest before the middle; for the same cover as half as many triangles
    const outline = pointed ? ([[-0.95, 0], [-0.15, 0.45], [0.95, 0], [-0.95, 0], [0.95, 0], [-0.15, -0.45]] as const) : ([[1, 0], [-0.6, 0.55], [-0.6, -0.55]] as const);
    for (const [s, q] of outline) v.push(...add(c, addScaled([u[0] * s * size, u[1] * s * size, u[2] * s * size], w, q * size)), tint);
  }
  return new Float32Array(v);
};
/** A tongue of packed snow lying along x: a long back to windward, a sharp little lip in the lee. */
const driftShape = (): Float32Array => {
  const [N, M] = [12, 8];
  const at = (i: number, j: number): number[] => {
    const u = (i / N) * 2 - 1;
    const w = (j / M) * 2 - 1;
    const width = Math.pow(Math.max(0, 1 - u * u), 0.6) * (0.56 + 0.2 * noise2(u * 3.3, 5));
    const across = w < 0.35 ? smoothstep(-1, 0.35, w) : smoothstep(1, 0.35, w) ** 0.45;
    const tall = 0.19 * across * Math.pow(Math.max(0, 1 - u * u), 0.8) * (1 + 0.9 * noise2(u * 4.3 + 1, w * 2.5));
    // the rim runs well into the ground, so that no straight edge stands clear of a rounded slope
    const sink = 0.015 + 0.17 * Math.max((1 - across) ** 4, u ** 6);
    return [u * 1.1, tall - sink, w * width + 0.07 * noise2(u * 2.7, 2), w];
  };
  const v: number[] = [];
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) v.push(...at(i, j), ...at(i + 1, j), ...at(i, j + 1), ...at(i + 1, j), ...at(i + 1, j + 1), ...at(i, j + 1));
  return new Float32Array(v);
};
const stoneShape = (seed: number, detail: number): Float32Array => {
  const m = boulder(seed, detail);
  const v = new Float32Array((m.length / 3) * 4);
  for (let i = 0; i < m.length / 3; i++) v.set([m[i * 3]!, m[i * 3 + 1]!, m[i * 3 + 2]!, 1], i * 4);
  return v;
};
/** A round patch: centre and rim, the last float how dark. */
const discShape = (): Float32Array => {
  const v: number[] = [];
  for (let i = 0; i < 8; i++) {
    const [a, b] = [(i / 8) * 6.2832, ((i + 1) / 8) * 6.2832];
    v.push(0, 0, 0, 1, Math.cos(a), 0, Math.sin(a), 0, Math.cos(b), 0, Math.sin(b), 0);
  }
  return new Float32Array(v);
};

// ----------------------------------------------------------- shaders ---
/**
 * Where an instance stands: on the ground as it is drawn, with the colour and snow the terrain shader would give that spot.
 * The same for every corner of it, so it is worked out once an instance, by transform feedback, and only when it shows.
 * The push inwards repeats TERRAIN_VS in land.ts, and the snow rule follows TERRAIN_FS: change them together.
 */
const SEAT_VS = `layout(location=1) in vec4 iP; layout(location=2) in vec2 iR; 
uniform vec3 uCam, uExit; uniform float uTime; uniform sampler2D uDetail, uRock, uPhoto, uPhotoS, uPhotoF;
${DEPTH}${HEIGHT}
out vec4 oP, oN, oC; out vec2 oM;
vec3 pic(vec2 p, float blur){
  vec3 c = textureLod(uPhoto, p/SZ+.5, blur).rgb; float s = inStrip(p), k = farMix(p);
  if (s > 0.) c = mix(c, textureLod(uPhotoS, (p-ST.xy)/ST.zw, blur+1.).rgb, s);
  if (k > 0.) c = mix(c, textureLod(uPhotoF, p/FS+.5, max(0.,blur-4.)).rgb*1.15, k);
  return vec3(min(c.r,c.g*1.07), c.g, min(c.b,c.g*.93));
}
const vec3 LUM = vec3(.3,.55,.15);
void main(){
  vec3 at = iP.xyz; float dist = distance(at,uCam);
  gl_Position = vec4(2.);
  vec3 N; float sun, ao; surface(at.xz, N, sun, ao);
  vec3 P = at;
  float far = max(abs(at.x-uCam.x), abs(at.z-uCam.z));
  if (far < 420.) {
    float rock = smoothstep(.86,.62,N.y), lod = log2(max(3.2, far/14.)*27.);
    vec3 b = pow(abs(N), vec3(4.)); b /= b.x+b.y+b.z;
    float d = textureLod(uRock,at.zy/41.,lod).b*b.x + textureLod(uRock,at.xz/41.,lod).b*b.y + textureLod(uRock,at.xy/41.,lod).b*b.z;
    float amp = smoothstep(420.,150.,far)*smoothstep(5.,22.,distance(at.xz,uExit.xz));
    P -= N*amp*(rock*min(2., max(0.,.74-d)*4.) + (1.-rock)*max(0.,.6-d)*.3);
  }
  /* the ground over a few metres, and over ten */
  float strip = inStrip(at.xz);
  vec2 f = slopeAt(uBake, at.xz/SZ+.5, .6), g = slopeAt(uBake, at.xz/SZ+.5, 1.5);
  if (strip > 0.) { f = mix(f, slopeAt(uStripBake, (at.xz-ST.xy)/ST.zw, 1.8), strip); g = mix(g, slopeAt(uStripBake, (at.xz-ST.xy)/ST.zw, 3.4), strip); }
  float Fy = sqrt(max(.01,1.-dot(f,f))), smooth_ = sqrt(max(.01,1.-dot(g,g)));
  vec3 flat_ = pic(at.xz, 1.), soft = pic(at.xz, 5.), field = dist < 900. ? pic(at.xz, 3.2*smoothstep(900.,250.,dist)) : flat_;
  float lum = dot(flat_,LUM), gray = dot(soft,LUM), fl = dot(field,LUM), steep = smoothstep(.80,.60,Fy);
  float green = smoothstep(.02,.10, (flat_.g-max(flat_.r,flat_.b)*1.02)/max(.03,lum))*(1.-steep);
  float forest = green*smoothstep(.085,.045,lum);
  float white = smoothstep(.36,.52,fl)*smoothstep(.35,.12,(max(field.r,field.b)-min(field.r,field.b))/max(.05,fl))*(1.-steep)*smoothstep(150.,450.,at.y);
  white *= 1.-strip*(1.-green)*smoothstep(.13,.24,fl)*smoothstep(.55,.25,(max(field.r,field.b)-min(field.r,field.b))/max(.05,fl))*smoothstep(1180.,1040.,at.y)*smoothstep(420.,560.,at.y)*smoothstep(1100.,700.,dist);
  float n0 = textureLod(uDetail,at.xz/310.,0.).b, n1 = textureLod(uDetail,at.xz/47.,0.).b, n2 = textureLod(uDetail,at.xz/7.3,0.).b;
  float line = smoothstep(1050., 2050., at.y + 260.*(n0-.5) + 70.*(n1-.5));
  float lit = clamp(fl/max(.03,gray)-1., -.7, .7), lean = dot(N.xz, vec2(.944,-.330));
  float apart = smoothstep(.47,.61, n0*.55+n1*.45), bare = max(steep, (1.-green)*.75);
  float slab = textureLod(uRock, vec2(at.x*.79-at.z*.61, at.x*.61+at.z*.79)/71., 1.).b;
  slab = mix(slab, slab*.55+textureLod(uRock, at.xz/23., 1.).b*.45, smoothstep(700.,250.,dist));
  float hold = mix(Fy, smooth_, .65) - .06*lean - .16*abs(lit) + .12*lit + .22*(n1-.5) + .16*(n0-.5) + .05*(n2-.5);
  hold += .3*smoothstep(3.,.6,uExit.y-at.y)*smoothstep(40.,12.,distance(at,uExit))*smoothstep(.55,.80,Fy);
  float deep = (hold - mix(1.04,.67,line))*6. - (slab-.42)*mix(.5,4.,apart)*bare*smoothstep(.95,.78,smooth_);
  deep = mix(deep - 1.2*forest, 1., white);
  float snow = max(smoothstep(-.05,.08,deep)*smoothstep(0.,.12,line), white);
  oP = vec4(P, 1.); oN = vec4(N, snow); oC = vec4(flat_, sun);
  oM = vec2(ao, smoothstep(-.02,.12, (flat_.g-max(flat_.r,flat_.b)*.96)/max(.03,lum)));
}`;
/** what a seat takes: oP, oN, oC, oM */
const SEATED = [4, 4, 4, 2];
/** what the drawing shaders read it back with */
const SEAT = `layout(location=3) in vec4 sP; layout(location=4) in vec4 sN; layout(location=5) in vec4 sC; layout(location=6) in vec2 sM;
uniform vec3 uCam; uniform mat4 uVP; uniform float uTime; uniform sampler2D uDetail;
${DEPTH}
struct Seat { vec3 p; vec3 n; vec3 ground; float snow; float sun; float ao; float green; };
Seat seated(){ return Seat(sP.xyz, sN.xyz, sC.rgb, sN.w, sC.w, sM.x, sM.y); }
/* grows out of the ground as the camera comes, each at its own distance */
float grown(vec3 at, float range, float draw_){ return smoothstep(range, range*.68, distance(at,uCam)*(1.+.4*draw_)); }
mat2 spin(float a){ return mat2(cos(a),sin(a),-sin(a),cos(a)); }
`;
const HEAD = `layout(location=0) in vec4 aP; layout(location=1) in vec4 iP; layout(location=2) in vec2 iR;
out vec3 vRel, vAlb, vN; out float vSun, vAo, vSnow, vT, vY;
`;
const LIGHT = `in vec3 vRel, vAlb, vN; in float vSun, vAo, vSnow, vT, vY; out vec4 o; uniform sampler2D uDetail, uRock; uniform vec3 uCam; uniform float uTime;
${ATMOS}${CLOUDSHADE}
const vec3 SNOW = vec3(.60,.64,.69);
void shade(vec3 alb, vec3 n, float ao, float soft, float back){
  float dist = length(vRel); vec3 V = -vRel/dist, P = vRel+uCam;
  float sun = vSun*cloudShade(P);
  float nl = max(0., dot(n,SUN)); nl = mix(nl, nl*.6+.4, soft);
  float up = .5+.5*n.y;
  vec3 amb = SKYLIGHT*ao*mix(.35,1.,up) + SUNLIGHT*.085*ao*(1.-up*.6);
  vec3 direct = alb/PI*SUNLIGHT*(nl + back*pow(max(0.,dot(-V,SUN)),3.))*sun;
  vec3 col = direct + alb/PI*amb*PI*.45;
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(direct, col));
}`;

const STONE_VS = (range: number) => `${HEAD}${SEAT}
void main(){
  Seat s = seated(); float k = grown(iP.xyz, ${range.toFixed(1)}, fract(iR.y*7.)) ;
  vec3 p = aP.xyz; p.xy = spin((iR.y-.5)*.7)*p.xy; p.xz = spin(iR.x*6.28)*p.xz;
  p.y *= .85 + .7*fract(iR.x*13.);
  float sunk = .14 + .24*fract(iR.y*11.);
  vec3 rel = p*iP.w*k;
  /* laid to the slope, half in the ground */
  rel.y -= dot(rel.xz, s.n.xz)/s.n.y*.8;
  vec3 P = s.p + rel - vec3(0., sunk*iP.w*k, 0.);
  vY = p.y - sunk; vT = step(.75, fract(iR.x*29.)); vSnow = s.snow; vSun = s.sun; vAo = s.ao; vN = s.n;
  float l = dot(s.ground, vec3(.3,.55,.15));
  vAlb = vec3(.202,.197,.184)*mix(vec3(1.), s.ground/max(.03,l), .35)*mix(.28,.9,fract(iR.x*17.));
  if (k <= 0.) { gl_Position = vec4(2.); return; }
  vRel = P-uCam; gl_Position = logz(uVP*vec4(vRel,1.));
}`;
const STONE_FS = `${LIGHT}
void main(){
  float dist = length(vRel); vec3 V = -vRel/dist; vec3 N = normalize(cross(dFdx(vRel),dFdy(vRel))); if (dot(N,V) < 0.) N = -N;
  vec3 P = vRel+uCam;
  vec3 w = pow(abs(N),vec3(4.)); w /= w.x+w.y+w.z;
  vec4 r = texture(uRock,P.zy/1.7)*w.x + texture(uRock,P.xz/1.7)*w.y + texture(uRock,P.xy/1.7)*w.z;
  vec3 grit = texture(uDetail, P.xz/1.3 + P.y*.53).rgb - .5;
  /* wet and dark where it stands out of snow */
  vec3 alb = vAlb*(1.-.3*vSnow)*mix(.7,1.3,smoothstep(.2,.85,r.b))*(1.+.7*grit.z*exp(-dist/60.));
  /* snow settles on top, and banks against the foot */
  float cap = smoothstep(.66,.90, N.y + .6*grit.x + .45*(.5-r.b) + .15*vY);
  float bank = smoothstep(.16,-.02, vY + .25*grit.z);
  float sn = vSnow*max(cap*mix(.12, 1., vT), bank*.8);
  alb = mix(alb, vec3(.62,.66,.71), sn);
  vec3 n = normalize(mix(N, vN, max(.3*sn, .8*bank*vSnow)));
  float ao = vAo*mix(mix(.4,1.,smoothstep(-.1,.45,vY)), 1., bank*vSnow);
  shade(alb, n, ao, sn*.3, 0.);
}`;

const TUFT_VS = `${HEAD}${SEAT}
void main(){
  Seat s = seated();
  /* under deep snow only a few stalks get through */
  float thick = smoothstep(.65,1.,s.snow);
  float k = grown(iP.xyz, ${SPEC.tuft.range.toFixed(1)}, fract(iR.y*7.))*step(.4*thick, iR.x)*smoothstep(.68,.82,s.n.y)*smoothstep(360.,460.,iP.y);
  if (k <= 0.) { gl_Position = vec4(2.); return; }
  float d = distance(iP.xyz, uCam);
  vec3 p = aP.xyz; p.xz = spin(iR.x*6.28)*p.xz;
  float size = iP.w*k*(1.-.35*thick);
  p.xz *= 1.+.5*smoothstep(10.,45.,d); /* further off a tuft is drawn broader, so that it does not break into sparks */
  p *= size;
  p.xz += vec2(-.05,.035)*aP.w*aP.w*size*(1.+.5*fract(iR.y*31.));
  vec3 P = s.p + p; P.y -= dot(p.xz, s.n.xz)/s.n.y + .02;
  vec3 straw = mix(vec3(.34,.21,.055), vec3(.44,.33,.13), fract(iR.y*13.));
  float l = dot(s.ground, vec3(.3,.55,.15));
  vec3 turf = mix(s.ground, l*vec3(1.35,1.05,.55), .6);
  vAlb = mix(straw, turf*.9, .2 + .3*s.green*(1.-s.snow))*mix(.7,1.15,fract(iR.x*19.));
  vT = aP.w; vY = p.y; vSnow = s.snow; vSun = s.sun; vAo = s.ao; vN = normalize(s.n + vec3(p.x,0.,p.z)*2.5);
  vRel = P-uCam; gl_Position = logz(uVP*vec4(vRel,1.));
}`;
const TUFT_FS = `${LIGHT}
void main(){
  vec3 alb = vAlb*mix(.5,1.25,vT);
  alb = mix(alb, vec3(.6,.64,.69), vSnow*.55*smoothstep(.25,.0,vT));
  shade(alb, normalize(vN), vAo*mix(.45,1.,vT), .35, .9);
}`;

const SHRUB_VS = `${HEAD}${SEAT}
void main(){
  Seat s = seated();
  float k = grown(iP.xyz, ${SPEC.shrub.range.toFixed(1)}, fract(iR.y*7.))*(1.-.2*smoothstep(.6,.95,s.snow))*smoothstep(.68,.8,s.n.y);
  if (k <= 0.) { gl_Position = vec4(2.); return; }
  vec3 p = aP.xyz; p.xz = spin(iR.x*40.)*p.xz; p.xz *= vec2(1.+.3*fract(iR.y*3.), .9); p *= iP.w*k;
  vec3 P = s.p + p; P.y -= dot(p.xz, s.n.xz)/s.n.y + .03*iP.w;
  /* a thicket is mostly of one kind */
  float h = fract(textureLod(uDetail, iP.xz/190.+.2, 0.).b*5. + fract(iR.y*13.)*.3);
  /* alpine bilberry gone red, juniper, dry willow */
  vAlb = h < .4 ? vec3(.17,.05,.022) : h < .75 ? vec3(.075,.095,.042) : vec3(.19,.12,.026);
  vAlb *= .8+.5*fract(iR.x*23.);
  vT = aP.w; vY = aP.y; vSnow = s.snow; vSun = s.sun; vAo = s.ao; vN = normalize(vec3(aP.x, aP.y*2.2+.1, aP.z));
  vRel = P-uCam; gl_Position = logz(uVP*vec4(vRel,1.));
}`;
const SHRUB_FS = `${LIGHT}
void main(){
  vec3 P = vRel+uCam; float grit = texture(uDetail, P.xz*1.9 + P.y*2.3).b;
  vec3 alb = vAlb*mix(.62,1.2,vT)*(.82+.36*grit);
  float sn = .7*vSnow*smoothstep(.24,.42,vY + .12*(grit-.5))*smoothstep(3.,14.,length(vRel));
  alb = mix(alb, vec3(.62,.66,.71), sn);
  shade(alb, normalize(vN), vAo*mix(.62,1.,vT), .5, .5*(1.-sn));
}`;

const DRIFT_VS = `${HEAD}${SEAT}
void main(){
  Seat s = seated();
  float k = grown(iP.xyz, ${SPEC.drift.range.toFixed(1)}, fract(iR.y*7.))*smoothstep(.55,.85,s.snow);
  if (k <= 0.) { gl_Position = vec4(2.); return; }
  /* all lie the way the wind blows, give or take */
  float a = .40 + (iR.x-.5)*.5; mat2 m = spin(a);
  float w = aP.w, across = w < .35 ? smoothstep(-1.,.35,w) : pow(smoothstep(1.,.35,w), .45);
  /* however long, never more than a low step: nothing here is solid */
  vec3 p = aP.xyz; p.z *= .8+.7*fract(iR.y*5.); p.y *= (.8 + .5*fract(iR.y*17.))*min(1., 3./iP.w);
  vec3 q = p*iP.w; q.xz = m*q.xz; q.y *= k; q.xz *= .6+.4*k;
  vec3 P = s.p + q; P.y -= dot(q.xz, s.n.xz)/s.n.y + .05*(1.-k);
  /* the slope of the shape, from how it was built */
  float u = aP.x/1.1;
  vec2 lee = m*vec2(0.,1.);
  vec3 side = w < .35 ? vec3(-lee.x,0.,-lee.y)*.35 : vec3(lee.x,0.,lee.y)*1.1;
  vN = normalize(s.n + across*(side + vec3(m[0].x,0.,m[0].y)*u*.25));
  vT = across; vY = smoothstep(.3,.6,w)*smoothstep(1.,.85,w)*(1.-u*u); vSnow = s.snow; vSun = s.sun; vAo = s.ao; vAlb = vec3(fract(iR.x*11.));
  vRel = P-uCam; gl_Position = logz(uVP*vec4(vRel,1.));
}`;
const DRIFT_FS = `${LIGHT}
void main(){
  vec3 P = vRel+uCam;
  float rip = texture(uDetail, vec2(P.x*.92+P.z*.39, P.z*.92-P.x*.39)*vec2(.11,.6)).b;
  vec3 alb = vec3(.60,.64,.69)*mix(.90,1.08,rip)*mix(.93,1.04,vAlb.x);
  /* the lee face stands in its own shadow */
  float lee = smoothstep(.1,.55,vY + .2*(rip-.5));
  alb *= mix(vec3(1.), vec3(.60,.69,.86), lee);
  shade(alb, normalize(vN + vec3(rip-.5,0.,(rip-.5)*1.5)*.35), vAo*mix(1.,.75,lee), 0., 0.);
}`;

const SHADE_VS = (range: number, wide: number, tall: number) => `layout(location=0) in vec4 aP; layout(location=1) in vec4 iP; layout(location=2) in vec2 iR;
out float vK;
${SEAT}
const vec3 SUN_ = vec3(.317,.375,-.871);
void main(){
  Seat s = seated(); float k = grown(iP.xyz, ${range.toFixed(1)}, fract(iR.y*7.));
  float r = iP.w*${wide.toFixed(2)}*k;
  /* stretched away from the sun, as long as the thing is tall */
  vec2 away = -normalize(SUN_.xz); float reach = iP.w*${tall.toFixed(2)}*k;
  vec2 q = aP.x*away*(r+reach) + aP.z*vec2(-away.y,away.x)*r + away*reach;
  vec3 P = s.p + vec3(q.x, .035 - dot(q, s.n.xz)/s.n.y, q.y);
  vK = aP.w*s.sun*k;
  if (k <= 0.) { gl_Position = vec4(2.); return; }
  gl_Position = logz(uVP*vec4(P-uCam,1.));
}`;
/** Ragged brown ground round some of the shrubs: together they make patches broad enough to read at speed. */
const MAT_VS = (range: number, share: number, wide: number, long: number) => `layout(location=0) in vec4 aP; layout(location=1) in vec4 iP; layout(location=2) in vec2 iR;
out float vK; out vec2 vW;
${SEAT}
void main(){
  if (fract(iR.x*7.) > ${share.toFixed(2)}) { gl_Position = vec4(2.); return; }
  Seat s = seated(); float k = grown(iP.xyz, ${range.toFixed(1)}, fract(iR.y*7.))*smoothstep(.68,.8,s.n.y);
  vec2 q = spin((iR.y-.5)*.8)*(aP.xz*vec2(${long.toFixed(1)},1.))*iP.w*${wide.toFixed(1)};
  vec3 P = s.p + vec3(q.x, .12 - dot(q, s.n.xz)/s.n.y, q.y);
  /* each reads the pattern at a place and turn of its own: read by the ground's own metres, its repeat shows as rows from afar */
  vK = aP.w*k; vW = spin(iR.x*40.)*q + iR*vec2(97.,61.);
  if (k <= 0.) { gl_Position = vec4(2.); return; }
  gl_Position = logz(uVP*vec4(P-uCam,1.));
}`;
const MAT_FS = (one: string, two: string) => `in float vK; in vec2 vW; out vec4 o; uniform sampler2D uDetail;
void main(){
  float a = texture(uDetail, vW/4.7).b, b = texture(uDetail, vW/.83).b;
  float k = smoothstep(.2,.3, vK*.9 + (a-.5)*1.5 + (b-.5)*1.);
  o = vec4(mix(vec3(1.), mix(vec3(${one}), vec3(${two}), smoothstep(.4,.6,b)), k*.92), 1.);
}`;
const SHADE_FS = `in float vK; out vec4 o; void main(){ float k = min(1., vK*1.7); o = vec4(1.-vec3(.48,.41,.31)*k, 1.); }`;

// ----------------------------------------------------------- drawing ---
interface Tile { data: Float32Array; lo: number; hi: number }
/** What is drawn of a kind up to `to` metres from the camera, beyond the one before it. */
interface Batch { kind: Kind; prog: Program; to: number }
/** Discs laid under some batches, `from` up to `to`: shadows, and the bare ground between shrubs and stones. */
interface Under { prog: Program; from: number; to: number }

export class Scree {
  private tiles = new Map<number, Tile>();
  private batches: Batch[];
  private under: Under[];
  private clear: (x: number, y: number, z: number) => boolean;
  /** the boulders cast their own shadows here: where each meets the ground, its size and draws */
  private cast = new Float32Array(0);
  private sit: Program;
  /** a shape for every batch, and last the disc */
  private book: Book;
  /** a bin for every batch, and last the boulders */
  private bins: Bins;
  /** what the seat pass makes of each instance, in the same order */
  private out: WebGLBuffer;
  private room = 0;
  private from: WebGLVertexArrayObject;
  constructor(private gl: GL, private terrain: Terrain, private flight: Flight) {
    this.clear = keepOut(terrain, flight);
    const program = (name: string, vs: string, fs: string) => createProgram(gl, name, vs, fs);
    this.sit = createProgram(gl, "seat", SEAT_VS, "void main(){}", ["oP", "oN", "oC", "oM"]);
    const pebble = program("pebbles", STONE_VS(SPEC.pebble.range), STONE_FS);
    const stone = program("scree", STONE_VS(SPEC.stone.range), STONE_FS);
    const tuft = program("tufts", TUFT_VS, TUFT_FS);
    const shrub = program("shrubs", SHRUB_VS, SHRUB_FS);
    // the finer shapes give way sooner on a weak computer
    const near = (d: number) => d / Q.rocks.coarse;
    const all: [Batch, Float32Array][] = [
      [{ kind: "pebble", prog: pebble, to: near(16) }, stoneShape(5, 1)],
      [{ kind: "pebble", prog: pebble, to: Infinity }, stoneShape(5, 0)],
      [{ kind: "stone", prog: stone, to: near(26) }, stoneShape(23, 2)],
      [{ kind: "stone", prog: stone, to: near(64) }, stoneShape(23, 1)],
      [{ kind: "stone", prog: stone, to: Infinity }, stoneShape(23, 0)],
      [{ kind: "tuft", prog: tuft, to: near(22) }, tuftShape(18)],
      [{ kind: "tuft", prog: tuft, to: Infinity }, tuftShape(7)],
      [{ kind: "shrub", prog: shrub, to: near(5) }, shrubShape(4000, true)],
      [{ kind: "shrub", prog: shrub, to: near(14) }, shrubShape(2000)],
      [{ kind: "shrub", prog: shrub, to: near(34) }, shrubShape(380)],
      [{ kind: "shrub", prog: shrub, to: near(85) }, shrubShape(56)],
      [{ kind: "shrub", prog: shrub, to: Infinity }, shrubShape(20)],
      [{ kind: "drift", prog: program("drifts", DRIFT_VS, DRIFT_FS), to: Infinity }, driftShape()],
    ];
    this.batches = all.map(([b]) => b);
    this.book = new Book(gl, 4, [...all.map(([, s]) => s), discShape()].map((s) => weld(s, 4)), 6);
    this.bins = new Bins(gl, FLOATS, all.length + 1);
    const first = (kind: Kind) => all.findIndex(([b]) => b.kind === kind);
    const [stones0, shrubs0, end] = [first("stone"), first("shrub"), all.length];
    this.under = [
      { prog: program("screeShade", SHADE_VS(SPEC.stone.range, 1.3, 0.75), SHADE_FS), from: stones0, to: stones0 + 2 },
      /* the rubble a fan of stones lies in: a grey streak down the slope */
      { prog: program("spill", MAT_VS(SPEC.stone.range, 0.3, 3, 2.6), MAT_FS(".44,.43,.43", ".55,.50,.44")), from: stones0, to: first("tuft") },
      { prog: program("mats", MAT_VS(SPEC.shrub.range, 0.42, 2.3, 1.4), MAT_FS(".50,.33,.23", ".40,.33,.22")), from: shrubs0, to: first("drift") },
      { prog: program("boulderShade", SHADE_VS(CAST, 1.25, 1.1), SHADE_FS), from: end, to: end + 1 },
    ];
    this.out = gl.createBuffer();
    this.from = gl.createVertexArray();
    gl.bindVertexArray(this.from);
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    gl.bindVertexArray(null);
  }
  /** The boulders, once they have their places. */
  boulders(stones: readonly Stone[]) {
    const big = stones.filter((q) => q.size >= SOLID);
    this.cast = new Float32Array(big.length * FLOATS);
    big.forEach((q, i) => this.cast.set([q.x, q.y + q.size * q.sunk, q.z, q.size, q.turn, q.tip], i * FLOATS));
  }

  private id(kind: Kind, i: number, k: number) {
    return ((i + 2048) * 4096 + k + 2048) * 8 + KINDS.indexOf(kind);
  }
  private tile(kind: Kind, i: number, k: number): Tile {
    const id = this.id(kind, i, k);
    let t = this.tiles.get(id);
    if (!t) {
      t = layTile(this.terrain, this.flight, kind, i, k, this.clear);
      this.tiles.set(id, (t = { ...t, data: thin(t.data, Q.scree.share) }));
    }
    return t;
  }

  /** What is in reach of the camera and in the picture, each by its distance into the finer shapes or the coarser. */
  private gather(cam: Vec3, see: Frustum, m: Float32Array) {
    const { bins, batches } = this;
    bins.clear();
    const list = (data: Float32Array, range: number, first: number, last: number) => {
      for (let o = 0; o < data.length; o += FLOATS) {
        const x = data[o]! - cam[0], y = data[o + 1]! - cam[1], z = data[o + 2]! - cam[2];
        const d = Math.sqrt(x * x + y * y + z * z);
        if (d * (1 + 0.4 * ((data[o + 5]! * 7) % 1)) >= range) continue;
        const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
        if (w < -3 || Math.abs(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) > w * 1.1 + 6 || Math.abs(m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) > w * 1.1 + 6) continue;
        let b = first;
        while (b < last && d >= batches[b]!.to) b++;
        bins.add(b, data, o);
      }
    };
    // tiles just out of reach are laid ahead, a little each frame, so that crossing a border never costs a whole row at once.
    // Nothing of them shows until they are in reach, so the picture does not depend on it
    let ahead = 1.2;
    let first = 0;
    for (const kind of KINDS) {
      let last = first;
      while (batches[last + 1]?.kind === kind) last++;
      const range = SPEC[kind].range;
      const reach = range + TILE;
      for (let k = Math.floor((cam[2] - reach) / TILE); k <= Math.floor((cam[2] + reach) / TILE); k++)
        for (let i = Math.floor((cam[0] - reach) / TILE); i <= Math.floor((cam[0] + reach) / TILE); i++) {
          const x = i * TILE - cam[0];
          const z = k * TILE - cam[2];
          const flat = Math.hypot(Math.max(0, x, -x - TILE), Math.max(0, z, -z - TILE));
          if (flat > range) {
            if (flat <= reach && ahead > 0 && !this.tiles.has(this.id(kind, i, k))) {
              const t0 = performance.now();
              this.tile(kind, i, k);
              ahead -= performance.now() - t0;
            }
            continue;
          }
          const t = this.tile(kind, i, k);
          if (!t.data.length) continue;
          const [lo, hi] = [t.lo - cam[1] - 4, t.hi - cam[1] + 3];
          if (Math.hypot(flat, Math.max(0, lo, -hi)) > range || !see([x - 5, lo, z - 5], [x + TILE + 5, hi, z + TILE + 5])) continue;
          list(t.data, range, first, last);
        }
      first = last + 1;
    }
    list(this.cast, CAST, batches.length, batches.length);
  }

  /** Sit every listed instance on the ground: one point each, nothing drawn. */
  private seat(frame: U, maps: U, n: number) {
    const gl = this.gl;
    const bytes = SEATED.reduce((a, b) => a + b, 0) * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.out);
    if (n > this.room) gl.bufferData(gl.ARRAY_BUFFER, (this.room = Math.ceil(n * 1.5)) * bytes, gl.DYNAMIC_COPY);
    use(gl, this.sit, frame, maps);
    gl.bindVertexArray(this.from);
    point(gl, this.bins.buffer, 1, [4, 2], 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.out);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, n);
    gl.endTransformFeedback();
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.disable(gl.RASTERIZER_DISCARD);
  }

  draw(frame: U, maps: U, cam: Vec3, see: Frustum) {
    const { gl, bins, book } = this;
    this.gather(cam, see, frame.uVP as Float32Array);
    const n = bins.upload();
    if (!n) return;
    this.seat(frame, maps, n);
    gl.bindVertexArray(book.vao);
    /** one shape for all that lies in the bins `from` up to `to` */
    const lay = (prog: Program, shape: number, from: number, to: number) => {
      let count = 0;
      for (let b = from; b < to; b++) count += bins.n[b]!;
      if (!count) return;
      use(gl, prog, frame, maps);
      point(gl, bins.buffer, 1, [4, 2], bins.first[from]!);
      point(gl, this.out, 3, SEATED, bins.first[from]!);
      book.draw(shape, count);
    };
    gl.disable(gl.CULL_FACE);
    // shadows first, on the bare ground: darkened, not painted over, and only where the sun reached
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE);
    gl.depthMask(false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-2, -4);
    for (const u of this.under) lay(u.prog, this.batches.length, u.from, u.to);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    this.batches.forEach((b, i) => lay(b.prog, i, i, i + 1));
  }
}
