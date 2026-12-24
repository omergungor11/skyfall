import type { GL, Program, Target, Tex, UniformValue } from "./gl";
import {
  bind, createMsaa, createProgram, createTarget, freeTarget, frustum, fullscreen, FULLSCREEN, hdr, light, use,
} from "./gl";
import { DEPTH, FAR_PLANE, NOISE, SUN } from "./glsl";
import { GRADE } from "./grade";
import { Q } from "./quality";
import { CLOUDS } from "./clouds";
import { SKY_FS, SKY_VS } from "./sky";
import { SMOOTH } from "./aa";
import { JITTER, PACK, REL, RESOLVE } from "./taa";
import { take } from "../steps";
import type { Steps } from "../steps";
import { Scree } from "../scene/scree";
import { readStones } from "../scene/stones";
import { Land, prepare, warmLand } from "../scene/land";
import { Casts, CASTSHADOW } from "../scene/casts";
import { Chalets } from "../scene/chalets";
import { Crags } from "../scene/crags";
import { Solids } from "../play/hit";
import type { Walls } from "../play/walls";
import { Water } from "../scene/water";
import { Hero } from "../scene/hero";
import { Puff } from "../scene/puff";
import { Gates } from "../scene/gates";
import { Spray } from "../scene/spray";
import type { Touch } from "../play/near";
import type { Gate } from "../play/mode";
import { cloudVolume, Flecks, Grass, Rocks, Smoke, Trees } from "../scene/things";
import type { World } from "../world/load";
import type { Terrain } from "../world/terrain";
import { sampleFlight } from "../film/director";
import type { Flight, Sample } from "../physics/flight";
import { heightAt } from "../world/terrain";
import { add, clamp, cross, dot, invert4, len, lookAt, mix, mul4, norm, ortho, perspective, scale, smoothstep, sub } from "../math/vec";
import type { Mat4, Vec3 } from "../math/vec";

export interface Camera {
  eye: Vec3;
  target: Vec3;
  fov: number; // vertical, degrees
  roll?: number;
  up?: Vec3;
  /** focus on the pilot; 0 = everything sharp */
  blur?: number;
  hideHero?: boolean;
  /** a heavy pull-out, 0..1: the edges of the picture go dark */
  load?: number;
}
export interface FrameState {
  time: number; // simulation seconds
  sample: Sample;
  prevSample: Sample;
  cam: Camera;
  prevCam: Camera;
  fade: number;
  bars: number; // letterbox aspect, 0 = off
  grainSeed: number;
  /** changes whenever the picture jumps (another shot, view or flight): history from before is worthless */
  cut?: string;
  /** a player's flight close to the mountain: how close (0..1), and where the suit's air has touched it lately */
  near?: { grip: number; /** something is just going by, 0..1 */ burst: number; touches: readonly Touch[] };
  /** a player's flight has rings to fly through */
  gates?: readonly Gate[];
  /** and an earlier one beside it: its record and its own clock */
  ghost?: { flight: Flight; t: number } | null;
}

/** What the address asks for, read once. */
const asked = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
/** Blur by movement and by focus: a pass of its own, or none. */
const LENS = Q.lens[0] + Q.lens[1] > 0;
/** MSAA under TAA: the jitter does most of the work, this keeps thin lines from breaking up */
const TAA_MSAA = 1;

export const viewProj = (c: Camera, aspect: number): { vp: Mat4; fwd: Vec3; up: Vec3 } => {
  const fwd = norm(sub(c.target, c.eye));
  let up: Vec3 = c.up ?? [0, 1, 0];
  if (c.roll) {
    const r = norm(cross(fwd, up));
    const u = cross(r, fwd);
    up = add(scale(u, Math.cos(c.roll)), scale(r, Math.sin(c.roll)));
  }
  const view = lookAt([0, 0, 0], fwd, up);
  return { vp: mul4(perspective((c.fov * Math.PI) / 180, aspect, 0.1, FAR_PLANE), view), fwd, up };
};
/** REL's uRay: offsets from the camera at depth 1, for the lower left corner and along both sides. `jit` as the picture was shifted. */
const rays = (c: Camera, fwd: Vec3, up: Vec3, aspect: number, jit: readonly number[]): Float32Array => {
  const t = Math.tan((c.fov * Math.PI) / 360);
  const r = norm(cross(fwd, up));
  const u = cross(r, fwd);
  const out = new Float32Array(9);
  for (let k = 0; k < 3; k++) {
    out[3 + k] = 2 * t * aspect * r[k]!;
    out[6 + k] = 2 * t * u[k]!;
    out[k] = fwd[k]! - out[3 + k]! * (0.5 + jit[0]!) - out[6 + k]! * (0.5 + jit[1]!);
  }
  return out;
};

export class Renderer {
  land!: Land;
  private hero!: Hero;
  private ghost!: Hero;
  private trees!: Trees;
  private rocks!: Rocks;
  crags!: Crags;
  private chalets!: Chalets;
  private water!: Water;
  private grass!: Grass;
  private smoke!: Smoke;
  private flecks!: Flecks;
  private puff!: Puff;
  private gates!: Gates;
  private spray!: Spray;
  private volume!: Tex;
  private shadow!: Target;
  private casts!: Casts;
  private p!: Record<string, Program>;
  private msaa!: Target;
  private scene!: Target;
  private cloud!: Target;
  private ao!: Target;
  private cloud2!: Target;
  private ao2!: Target;
  private lit!: Target;
  private vel!: Target;
  private history: Target[] = [];
  private acc: Target | null = null;
  /** where the lens pass draws when there is no history to spare a target */
  private post: Target | null = null;
  private graded!: Target;
  private bloom: Target[] = [];
  private w = 0; // output
  private h = 0;
  private iw = 0; // the scene is drawn at this size
  private ih = 0;
  private samples = -1;
  /** share of the output's width and height the live scene is drawn at */
  scale = Number(asked.get("scale") ?? Q.scale);
  /** live frames gather into a history; `?taa=0` switches that off */
  readonly taa = asked.get("taa") !== "0";
  private maxSamples!: number;
  private frames = 0;
  private last: { vp: Mat4; eye: Vec3; time: number; cut: string } | null = null;
  treeCount!: number;
  /** what a player can fly into: everything drawn here that looks solid */
  solids(walls?: Walls): Solids {
    const crags = this.crags.boxes.map(({ k }) => ({ k, s: this.crags.shapes[k.shape]! }));
    return new Solids({ walls, crags, stones: this.rocks.stones, trunks: this.trees.trunks });
  }
  get head(): Vec3 {
    return this.hero.eye;
  }

  private terrain!: Terrain;
  /** the flight on screen: the film's, or the player's */
  flight!: Flight;
  constructor(private gl: GL) {}
  /** Everything it draws with, piece by piece: what needs nothing from the network first, so that the driver is at work meanwhile. */
  *build(world: World): Steps {
    const gl = this.gl;
    warmLand(gl);
    this.grass = new Grass(gl);
    this.smoke = new Smoke(gl);
    this.flecks = new Flecks(gl);
    this.puff = new Puff(gl);
    this.gates = new Gates(gl);
    this.spray = new Spray(gl);
    this.shadow = createTarget(gl, Q.shadow, Q.shadow, null, "shadow");
    this.casts = new Casts(gl);
    this.maxSamples = gl.getParameter(gl.MAX_SAMPLES) as number;
    const mk = (n: string, fs: string) => createProgram(gl, n, FULLSCREEN, fs);
    this.p = {
      sky: createProgram(gl, "sky", SKY_VS, SKY_FS),
      clouds: mk("clouds", CLOUDS),
      ao: mk("ao", OCCLUSION),
      calm: mk("calm", CALM),
      lit: mk("lit", COMBINE),
      resolve: mk("resolve", RESOLVE),
      ...(LENS ? { comp: mk("comp", COMPOSITE) } : {}),
      down: mk("down", `in vec2 uv; out vec4 o; uniform sampler2D uSrc; uniform float uFirst; ${PACK}void main(){ vec2 e = 1./vec2(textureSize(uSrc,0)); vec4 s = vec4(0.);
for(int y=${Q.fringe ? "-1;y<=2" : "0;y<2"};y++) for(int x=${Q.fringe ? "-1;x<=2" : "0;x<2"};x++){ vec4 c = min(vec4(READ(texture(uSrc, uv+(vec2(x,y)-.5)*e*${Q.fringe ? "1.4" : "2."}).rgb),1.), 60.); if(uFirst>.5){ float l=max(c.r,max(c.g,c.b)); c *= smoothstep(1.2,5.,l)/(1.+l*.03);} s += c; } o = s/${Q.fringe ? "16" : "4"}.; }`),
      up: mk("up", `in vec2 uv; out vec4 o; uniform sampler2D uSrc; void main(){ vec2 e = 1./vec2(textureSize(uSrc,0)); vec4 s = texture(uSrc,uv)*4.;
s += (texture(uSrc,uv+vec2(e.x,0))+texture(uSrc,uv-vec2(e.x,0))+texture(uSrc,uv+vec2(0,e.y))+texture(uSrc,uv-vec2(0,e.y)))*2.;
s += texture(uSrc,uv+e)+texture(uSrc,uv-e)+texture(uSrc,uv+vec2(e.x,-e.y))+texture(uSrc,uv-vec2(e.x,-e.y)); o = s/16.; }`),
      final: createProgram(gl, "final", FINAL_VS, FINAL),
      copy: mk("copy", `out vec4 o; uniform sampler2D uSrc; void main(){ o = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); }`),
      smooth: mk("smooth", SMOOTH),
    };
    yield "passes";
    const { terrain, flight } = yield* take(world.ground);
    this.terrain = terrain;
    this.flight = flight;
    const scree = new Scree(gl, terrain, flight);
    yield "scree";
    this.chalets = new Chalets(gl, terrain);
    yield "farm";
    this.volume = cloudVolume(gl, (yield* take(world.noise)).cloud);
    yield "clouds";
    this.land = new Land(gl, terrain, yield* prepare(gl, world));
    yield "land";
    this.hero = new Hero(gl, yield* take(world.body));
    this.ghost = this.hero.twin();
    yield "pilot";
    const wood = yield* take(world.wood);
    const stones = readStones(wood.stones);
    scree.boulders(stones);
    this.rocks = new Rocks(gl, stones, scree);
    yield "rocks";
    this.water = new Water(gl, wood.water);
    yield "water";
    this.trees = new Trees(gl, wood);
    this.treeCount = this.trees.total;
    this.land.maps.uShade = this.trees.shade;
    yield "trees";
    this.crags = new Crags(gl, yield* take(world.shapes), yield* take(world.pics));
    yield "crags";
    const { chunks, crags } = yield* take(world.walls);
    this.land.addCliffs(chunks);
    yield "cliffs";
    this.crags.stand(crags);
    yield "crags stand";
  }

  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    const gl = this.gl;
    for (const t of [this.post, this.graded, this.acc, ...this.history, ...this.bloom]) if (t) freeTarget(gl, t);
    this.w = w;
    this.h = h;
    this.acc = null;
    this.history = [];
    this.last = null;
    this.post = null;
    this.graded = createTarget(gl, w, h, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    this.bloom = Array.from({ length: Q.bloom.sizes }, (_, i) => createTarget(gl, Math.max(1, w >> (i + Q.bloom.from)), Math.max(1, h >> (i + Q.bloom.from)), light(gl)));
  }

  /** The targets of everything drawn before the history. Without multisampling the scene goes straight into `scene`. */
  private size(w: number, h: number, samples: number) {
    if (w === this.iw && h === this.ih && samples === this.samples) return;
    const gl = this.gl;
    for (const t of [this.msaa === this.scene ? null : this.msaa, this.scene, this.cloud, this.ao, this.cloud2, this.ao2, this.lit, this.vel]) if (t) freeTarget(gl, t);
    this.iw = w;
    this.ih = h;
    this.samples = samples;
    this.scene = createTarget(gl, w, h, hdr(gl), "sample");
    this.msaa = samples > 1 ? createMsaa(gl, w, h, samples) : this.scene;
    this.cloud = createTarget(gl, w >> 1, h >> 1, hdr(gl));
    this.ao = createTarget(gl, w >> 1, h >> 1, { internal: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE });
    this.cloud2 = createTarget(gl, w >> 1, h >> 1, hdr(gl));
    this.ao2 = createTarget(gl, w >> 1, h >> 1, { internal: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE });
    this.lit = createTarget(gl, w, h, light(gl));
    this.vel = createTarget(gl, w, h, { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT, filter: gl.NEAREST });
    // velocity is tested against the scene's own depth
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.vel.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.scene.depth!.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Fraction of sunlight reaching a point, marched on the CPU heightfield. */
  private sunAt(p: Vec3): number {
    let s = 1;
    for (let t = 6; t < 4000; t *= 1.18) {
      const y = p[1] + SUN[1] * t;
      if (y > 4200) break;
      s = Math.min(s, 0.5 + (y - heightAt(this.terrain, p[0] + SUN[0] * t, p[2] + SUN[2] * t)) / (t * 0.022 + 1.5));
    }
    return smoothstep(0, 1, s);
  }

  /** Rebuild the pilot first, so cameras bolted to the helmet can read `head`. */
  pose(s: Sample) {
    this.hero.update(s, this.flight, this.terrain);
  }

  /**
   * `live` gathers successive frames into a history: smoother and cheaper, but it depends on what was drawn before.
   * Otherwise the picture is a pure function of the state, and `samples` shifted drawings of it can be averaged.
   */
  render(f: FrameState, live = false, samples = 1) {
    const gl = this.gl;
    const { w, h } = this;
    const taa = live && this.taa;
    const k = taa ? this.scale : 1;
    const msaa = Number(asked.get("aa") ?? (taa ? TAA_MSAA : 4));
    this.size(Math.round(w * k), Math.round(h * k), Math.min(msaa, this.maxSamples));
    if (!taa) this.last = null;
    else if (!this.history.length) {
      if (this.post) freeTarget(gl, this.post);
      this.post = null;
      const kept = Q.taa.packed ? { internal: gl.RGB10_A2, format: gl.RGBA, type: gl.UNSIGNED_INT_2_10_10_10_REV } : hdr(gl);
      this.history = [createTarget(gl, w, h, kept), createTarget(gl, w, h, kept)];
    }
    if (samples > 1) this.acc ??= createTarget(gl, w, h, hdr(gl));
    for (let i = 0; i < samples; i++) {
      this.frame(f, taa, samples > 1 ? i : taa ? this.frames++ : -1);
      if (samples === 1) break;
      bind(gl, this.acc);
      if (!i) gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, 1 / samples);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE);
      use(gl, this.p.copy!, { uSrc: this.graded.color! });
      fullscreen(gl);
      gl.disable(gl.BLEND);
    }
    bind(gl, null, w, h);
    this.open({ w, h }, f.bars);
    use(gl, this.p.smooth!, { uSrc: (samples > 1 ? this.acc! : this.graded).color!, uFade: clamp(f.fade, 0, 1), uBars: f.bars, uAspect: w / h, uSeed: f.grainSeed % 997, uTaa: taa || samples > 1 ? 1 : 0, uSharp: taa ? 0.3 : 0 });
    fullscreen(gl);
    gl.disable(gl.SCISSOR_TEST);
  }

  /**
   * Only what the film's bars leave open is drawn, and a margin that blur and glow may read from: a sixth of the picture saved.
   * What lies beyond is cleared, or it would hold whatever was drawn before.
   */
  private open(t: { w: number; h: number }, bars: number, clear = true) {
    const gl = this.gl;
    const hidden = bars > 0 ? Math.floor(t.h * Math.max(0, 0.45 - (0.5 * this.w) / this.h / bars)) : 0;
    gl.disable(gl.SCISSOR_TEST);
    if (!hidden) return;
    if (clear) gl.clearColor(0, 0, 0, 1), gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, hidden, t.w, t.h - 2 * hidden);
  }

  /** One drawing of the scene, up to the graded picture. `shift` picks the jitter and dither; -1 keeps both still. */
  private frame(f: FrameState, taa: boolean, shift: number) {
    const gl = this.gl;
    const { w, h, iw, ih } = this;
    const { vp: still, fwd, up } = viewProj(f.cam, w / h);
    const [jx, jy] = shift < 0 ? [0, 0] : JITTER[shift % JITTER.length]!;
    const jit = [jx / iw, jy / ih]; // in uv
    const vp = still.slice();
    for (let c = 0; c < 16; c += 4) (vp[c]! += 2 * jit[0]! * vp[c + 3]!), (vp[c + 1]! += 2 * jit[1]! * vp[c + 3]!);
    const dither = Math.max(0, shift) % 32;
    const cam = f.cam.eye;
    const prev = viewProj(f.prevCam, w / h).vp;
    const heroRel = sub(f.sample.p, cam);
    const last = this.last;
    const cut = !last || last.cut !== (f.cut ?? "") || Math.abs(f.time - last.time) > 0.25;

    const focus = add(heroRel, scale(f.sample.canopyUp, f.sample.chute > 0 ? 3.2 : 0));
    const size = f.sample.chute > 0 || f.sample.phase >= 3 ? 24 : 5;
    const shadowM = mul4(ortho(size, size, 0.1, 160), lookAt(add(focus, scale(SUN, 40)), focus, [0, 1, 0]));
    const grip = f.near?.grip ?? 0;
    const frame: Record<string, UniformValue> = {
      uCam: cam, uVP: vp, uTime: f.time, uHero: heroRel, uFocus: f.sample.p, uShadowM: shadowM, uShadow: this.shadow.depth!,
      uSunVis: this.sunAt(f.sample.p), uExit: this.flight.exit, uLeap: this.flight.leap, uDetail: this.land.maps.uDetail!, uGlow: this.land.maps.uGlow!, uRes: [iw, ih],
      uCamVel: scale(sub(cam, f.prevCam.eye), f.near ? 60 / Math.sqrt(150 * Math.max(1e-4, f.time - f.prevSample.t)) : 60), uPix: (2 * Math.tan((f.cam.fov * Math.PI) / 360)) / ih,
      uFleck: smoothstep(500, 1300, cam[1]) * 0.8 + 0.06 + 0.7 * grip, uNear: grip, uMip: Math.log2(iw / w),
      uThin: taa ? 1 : 0,
    };

    bind(gl, this.shadow);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.CULL_FACE);
    this.hero.drawShadow(frame);

    const casts = this.casts.draw(cam, fwd, (set, inside, near) => {
      set.uTime = f.time;
      this.trees.cast(set, inside);
      this.rocks.cast(set, inside, near);
      this.chalets.cast(set, inside);
    });

    bind(gl, this.msaa);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.open(this.msaa, f.bars, false);
    if (!f.cam.hideHero) this.hero.draw(frame);
    const see = frustum(vp);
    this.land.draw(frame, cam, see);
    this.rocks.draw(frame, this.land.maps, cam, see);
    this.crags.draw(frame, this.land.maps, cam, see, h / 2 / Math.tan((f.cam.fov * Math.PI) / 360));
    this.chalets.draw(frame, this.land.maps);
    this.water.draw(frame, this.land.maps, cam, see);
    this.grass.draw(frame, this.land.maps, cam, cam[1] - heightAt(this.terrain, cam[0], cam[2]), this.flight, f.time);
    this.trees.draw(frame, this.land.maps, cam, 1 / Math.tan((f.cam.fov * Math.PI) / 360) / 1.7);
    if (f.gates) this.gates.draw(frame, this.land.maps, f.gates, see, this.terrain, (p) => this.sunAt(p));
    use(gl, this.p.sky!, frame, { uInv: invert4(vp) });
    gl.disable(gl.CULL_FACE);
    fullscreen(gl);
    // someone else's place is never where the player or the camera is
    const other = f.ghost && sampleFlight(f.ghost.flight, f.ghost.t);
    const there = other && { ...frame, uHero: sub(other.p, cam) };
    const shown = other ? smoothstep(2.5, 9, len(there!.uHero)) * smoothstep(1.5, 6, len(sub(other.p, f.sample.p))) * smoothstep(0, 1, f.ghost!.flight.events.end - f.ghost!.t) : 0;
    if (shown > 0) {
      this.ghost.update(other!, f.ghost!.flight, this.terrain);
      this.ghost.drawGhost(there!, shown);
    } else this.ghost.forget();
    this.smoke.update(this.flight, f.time, cam);
    this.smoke.draw(frame, this.land.maps);
    this.flecks.draw(frame, grip);
    this.spray.update(f.near?.touches ?? []);
    this.spray.draw(frame, this.land.maps, grip, f.near?.burst ?? 0);
    this.puff.draw(frame, this.flight, f.time);

    gl.disable(gl.SCISSOR_TEST);
    if (this.msaa !== this.scene) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.scene.fbo);
      gl.blitFramebuffer(0, 0, iw, ih, 0, 0, iw, ih, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    }
    if (taa) {
      bind(gl, this.vel);
      gl.clearBufferfv(gl.COLOR, 0, [9, 9, 0, 0]); // 9: nothing that moves on its own
      this.open(this.vel, f.bars, false);
      gl.depthMask(false);
      if (!f.cam.hideHero) this.hero.drawVelocity(frame, still, jit, cut);
      if (shown > 0) this.ghost.drawDrift(there!, still, jit, cut);
      gl.depthMask(true);
    }

    gl.disable(gl.DEPTH_TEST);
    const inv = invert4(vp);
    const src = { uScene: this.scene.color!, uDepth: this.scene.depth!, uInv: inv, uRay: rays(f.cam, fwd, up, w / h, jit) };
    bind(gl, this.cloud);
    this.open(this.cloud, f.bars);
    use(gl, this.p.clouds!, frame, this.land.maps, src, { uVol: this.volume, uMip: 0, uSeed: dither });
    fullscreen(gl);
    this.spray.drawSoft(frame, this.land.maps, src, grip, f.near?.burst ?? 0);

    const zoom = 1 / Math.tan((f.cam.fov * Math.PI) / 360);
    bind(gl, this.ao);
    this.open(this.ao, f.bars);
    use(gl, this.p.ao!, frame, src, casts, { uZoom: zoom, uMip: 0, uSeed: dither, uCoarse: w / iw });
    fullscreen(gl);

    // the marches above are dithered; average each pattern away without crossing an edge in depth
    // clouds get the narrower filter: a wide one rubs their edges off
    for (const [from, to, wide] of [[this.cloud, this.cloud2, 0], [this.ao, this.ao2, 1]] as const) {
      bind(gl, to);
      this.open(to, f.bars);
      use(gl, this.p.calm!, { uSrc: from.color!, uDepth: this.scene.depth!, uWide: wide });
      fullscreen(gl);
    }

    bind(gl, this.lit);
    this.open(this.lit, f.bars);
    use(gl, this.p.lit!, src, { uCloud: this.cloud2.color!, uAO: this.ao2.color!, uSeed: dither });
    fullscreen(gl);
    let seen = this.lit.color!;
    if (taa) {
      const [next, old] = this.history as [Target, Target];
      bind(gl, next);
      this.open(next, f.bars);
      use(gl, this.p.resolve!, {
        uNow: seen, uDepth: this.scene.depth!, uVel: this.vel.color!, uOld: old.color!, uRay: src.uRay, uPacked: 1, uSeed: dither, uPrev: (last ?? { vp: still }).vp,
        uCamD: sub(cam, (last ?? { eye: cam }).eye), uJit: jit, uCut: cut ? 1 : 0,
      });
      fullscreen(gl);
      this.history = [old, next];
      this.last = { vp: still, eye: cam, time: f.time, cut: f.cut ?? "" };
      seen = next.color!;
    }

    // the older history has just been read for the last time: the picture itself goes there
    const packed = Q.taa.packed && taa ? 1 : 0;
    const shot = LENS ? (this.history[0] ?? (this.post ??= createTarget(gl, w, h, hdr(gl)))) : null;
    if (shot) {
      bind(gl, shot);
      this.open(shot, f.bars);
      use(gl, this.p.comp!, frame, src, {
        uScene: seen, uJit: jit, uRes: [w, h], uMip: 0, uPrev: prev, // low over the ground a short streak keeps rock and snow apart; a dive may smear them
        uStreak: mix(0.045, mix(0.026, 0.038, smoothstep(56, 80, len(f.sample.v))), grip), uCamD: sub(cam, f.prevCam.eye), uHeroD: sub(f.sample.p, f.prevSample.p),
        uFocusD: len(heroRel), uBlur: (f.cam.blur ?? 0) * zoom, uHeroR: f.sample.phase >= 3 ? 11 : 1.7, uSeed: (f.grainSeed + (taa ? 0 : dither * 7)) % 64,
      });
      fullscreen(gl);

      seen = shot.color!;
    }
    // the operator opens up as snow gives way to forest, and stops down when turning towards the sun
    const grade = { uExpo: (1.16 - 0.64 * smoothstep(450, 1500, cam[1])) * (1 - 0.24 * smoothstep(0.35, 0.9, dot(fwd, SUN))), uLoad: f.cam.load ?? 0 };
    const lines = () => taa && !f.cam.hideHero && this.hero.drawLines({ ...frame, ...grade, uVP: still, uDepth: this.scene.depth!, uJit: jit, uRes: [w, h], uPix: (2 * Math.tan((f.cam.fov * Math.PI) / 360)) / h, uMip: 0 });
    if (shot) lines();

    let from = seen;
    gl.disable(gl.SCISSOR_TEST);
    this.bloom.forEach((t, i) => {
      bind(gl, t);
      use(gl, this.p.down!, { uSrc: from, uFirst: i ? 0 : 1, uPacked: i ? 0 : packed });
      fullscreen(gl);
      from = t.color!;
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.bloom.length - 1; i > 0; i--) {
      bind(gl, this.bloom[i - 1]!);
      use(gl, this.p.up!, { uSrc: this.bloom[i]!.color! });
      fullscreen(gl);
    }
    gl.disable(gl.BLEND);

    const sunClip = (() => {
      const m = vp;
      const x = m[0]! * SUN[0] + m[4]! * SUN[1] + m[8]! * SUN[2];
      const y = m[1]! * SUN[0] + m[5]! * SUN[1] + m[9]! * SUN[2];
      const k = m[3]! * SUN[0] + m[7]! * SUN[1] + m[11]! * SUN[2];
      return k > 0 ? [x / k, y / k, 1] : [0, 0, 0];
    })();
    bind(gl, this.graded);
    this.open(this.graded, f.bars);
    use(gl, this.p.final!, {
      uSrc: seen, uPacked: packed, uBloom: this.bloom[0]!.color!, uDepth: this.scene.depth!, uSunP: sunClip, ...grade, uAspect: w / h,
    });
    fullscreen(gl);
    if (!shot) lines();
    gl.disable(gl.SCISSOR_TEST);
  }
}

// Horizon-based ambient occlusion, half resolution: seats boulders, trees and limbs on what they touch.
const OCCLUSION = `out vec4 o; uniform sampler2D uDepth; uniform mat4 uVP; uniform vec2 uRes; uniform vec3 uHero; uniform float uZoom, uSeed, uCoarse; // uCoarse: output pixels per drawn one; coarser depth needs more room before it counts as a shadow
${DEPTH}${NOISE}${REL}${CASTSHADOW}
const vec3 SUN = vec3(${SUN.map((x) => x.toFixed(6)).join(",")});
// always read and rebuild at texel centres: a half-res pixel otherwise sits exactly between four
vec3 at(vec2 p){ ivec2 i = clamp(ivec2(p*uRes), ivec2(0), ivec2(uRes)-1); return rel((vec2(i)+.5)/uRes, viewZ(texelFetch(uDepth,i,0).r)); }
void main(){
  vec2 uv = (floor(gl_FragCoord.xy)*2.+.5)/uRes; float z = viewZ(texelFetch(uDepth,ivec2(uv*uRes),0).r); o = vec4(1.); if (z > 1400.) return;
  vec3 P = rel(uv,z), N = vec3(0.,1.,0.);
  if (z < 260.) { vec2 e = 1./uRes; vec3 a = at(uv+vec2(e.x,0.))-P, b = P-at(uv-vec2(e.x,0.)), c = at(uv+vec2(0.,e.y))-P, d = P-at(uv-vec2(0.,e.y));
    N = normalize(cross(dot(a,a)<dot(b,b)?a:b, dot(c,c)<dot(d,d)?c:d)); if (dot(N,P) > 0.) N = -N; }
  // sun shadows of whatever is on screen: every tree, boulder and ledge, marched towards the sun
  { float own = length(uHero) < 1.5 ? 1.8 : 0.; // seen from the helmet, the wing at the edge of the picture hides the sun from nothing (its real shadow comes from the shadow map)
    float L = clamp(z*.16, .5, 46.), j = fract(ign(gl_FragCoord.xy+uSeed*2.7)), lit = 1.; vec4 from = uVP*vec4(P,1.), way = uVP*vec4(SUN,0.);
    for(int i=0;i<${Q.sunSteps};i++){ float k = (float(i)+.25+.75*j)/${Q.sunSteps}., t = L*k*k + z*.0012*uCoarse; vec4 q = from + way*t; if (q.w < .1) break; vec2 s = q.xy/q.w*.5+.5; if (any(lessThan(s,vec2(0.)))||any(greaterThan(s,vec2(1.)))) break;
      float zz = viewZ(textureLod(uDepth,s,0.).r), d = q.w - zz; if (zz > own && d > (.02*t + z*.0009)*uCoarse && d < .55*t + .25 + z*.004) {
        if (z < 260. && dot(rel(s,zz)-P, N) < .03*t + z*.002) continue; // flat ground seen at a low angle: one pixel of it spans more depth than the ray has climbed
        lit = smoothstep(.55,1.,k); break; } }
    o.g = mix(lit, 1., smoothstep(900.,1400.,z)); }
  o.g = min(o.g, castShadow(P, fract(ign(gl_FragCoord.xy+uSeed*3.3)), fract(ign(gl_FragCoord.yx+uSeed*1.9))));
#if ${Q.ao[0]}
  if (z > 260.) return;
  float R = mix(.35, 1.6, smoothstep(2.,25.,z)); R = min(R, mix(.24, 1.6, smoothstep(1.3,2.2,distance(P,uHero)))); // on a person, what is a hand away counts, not a metre
  float pr = min(.09, R*uZoom*.5/z); if (pr*uRes.y < 1.5) return;
  float th = ign(gl_FragCoord.xy+uSeed*5.588)*1.5708, j = fract(ign(gl_FragCoord.yx+uSeed*3.1)+.5), occ = 0.;
  for(int k=0;k<${Q.ao[0]};k++){ vec2 dir = vec2(cos(th),sin(th)); th += ${(6.2832 / Math.max(1, Q.ao[0])).toFixed(4)}; float m = 0.;
    for(int i=0;i<${Q.ao[1]};i++){ float r = (float(i)+.3+.7*j)/${Q.ao[1]}.; vec3 v = at(uv + dir*vec2(uRes.y/uRes.x,1.)*pr*r) - P; float l = length(v); m = max(m, (dot(v,N)/max(l,1e-3)-.12)*smoothstep(R*1.6,R*.4,l)); }
    occ += m; }
  o.r = mix(1., clamp(1.-occ*.42,0.,1.), smoothstep(260.,120.,z));
#endif
}`;

const CALM = `out vec4 o; uniform sampler2D uSrc, uDepth; uniform float uWide; ${DEPTH}
void main(){ int R = uWide > .5 ? ${Q.calm} : 1; float fall = uWide > .5 ? .16 : .55; ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(uSrc,0)-1; float z = viewZ(texelFetch(uDepth,p*2,0).r); vec4 s = vec4(0.); float w = 0.;
  for(int y=-R;y<=R;y++) for(int x=-R;x<=R;x++){ ivec2 q = clamp(p+ivec2(x,y),ivec2(0),m); float d = viewZ(texelFetch(uDepth,q*2,0).r);
    float k = exp(-float(x*x+y*y)*fall)*max(1e-4, 1.-abs(d-z)/(z*.04+.05)); s += texelFetch(uSrc,q,0)*k; w += k; } o = s/w; }`;

// Scene, cloud, occlusion and screen shadow in one, before the history gathers them.
const COMBINE = `in vec2 uv; out vec4 o; uniform sampler2D uScene, uCloud, uAO; uniform float uSeed; ${NOISE}
vec3 grab(vec2 p){
  vec2 e = .75/vec2(textureSize(uAO,0));
  vec4 c = texture(uCloud,p);
  vec2 a = (texture(uAO,p+e).rg+texture(uAO,p-e).rg+texture(uAO,p+vec2(e.x,-e.y)).rg+texture(uAO,p+vec2(-e.x,e.y)).rg)*.25;
  vec4 s = texture(uScene,p); float sun = clamp(s.a,0.,1.); // occlusion dims the sky's light, shadow removes the sun's
  float k = sun*a.y*mix(1.,a.x,.35) + (1.-sun)*a.x;
  return max(vec3(0.), min(s.rgb, 400.)*k*c.a + c.rgb);
}
// the target keeps six bits of red and green and five of blue: spread the steps, or a clear sky shows them
void main(){ o = vec4(grab(uv)*(1.+(ign(gl_FragCoord.xy+uSeed*5.588)-.5)*vec3(.0156,.0156,.0312)),1.); }`;

const COMPOSITE = `in vec2 uv; out vec4 o; uniform sampler2D uScene, uDepth; uniform vec2 uJit; uniform mat4 uPrev; uniform vec3 uCamD, uHero, uHeroD; uniform vec2 uRes;
uniform float uFocusD, uBlur, uHeroR, uSeed, uStreak;
${DEPTH}${NOISE}${REL}
// the depth of the small jittered drawing, asked for at an unshifted place
float depthAt(vec2 p){ return viewZ(textureLod(uDepth,p+uJit,0.).r); }
vec3 world(vec2 p, float z){ return rel(p+uJit, z); }
vec3 grab(vec2 p){ return textureLod(uScene,p,0.).rgb; }
float coc(float z){ return clamp(uBlur*abs(1./max(.3,z)-1./uFocusD)*uFocusD*.004, 0., .011); }
void main(){
  float z = depthAt(uv); vec3 R = world(uv,z);
  // where was this surface when the shutter opened? the pilot moves on their own
  vec3 P = R + uCamD; if (z < 50000. && distance(R,uHero) < uHeroR) P -= uHeroD; if (z > 50000.) P = R;
  vec4 q = uPrev*vec4(P,1.); vec2 v = q.w > 0. ? uv - (q.xy/q.w*.5+.5) : vec2(0.);
  float l = length(v*uRes); v *= min(1., uRes.y*uStreak/max(1e-3,l));
  float j = ign(gl_FragCoord.xy + uSeed*5.588) - .5; vec3 c = vec3(0.); float w = 0.;
  int n = l > 1.2 ? ${Math.max(1, Q.lens[0])} : 1;
  for (int i=0;i<n;i++){
    float k = n == 1 ? 0. : (float(i)+.5+j)/float(n)-.5; vec2 p = uv - v*k;
    vec3 rr = world(p, depthAt(p)); // keep the pilot from smearing into the background
    float same = (distance(rr,uHero) < uHeroR) == (distance(R,uHero) < uHeroR) ? 1. : .05;
    c += grab(p)*same; w += same;
  }
  c /= w; float b = coc(z);
  if (b > .0012) { vec3 s = c; float sw = 1.; for(int i=0;i<${Q.lens[1]};i++){ float a = (float(i)+j)*2.399963, r = sqrt((float(i)+.5)/${Math.max(1, Q.lens[1])}.); vec2 p = uv + vec2(cos(a)*uRes.y/uRes.x, sin(a))*r*b;
      float zz = depthAt(p); float k = smoothstep(0., .6, coc(zz)/b); s += grab(p)*k; sw += k; } c = s/sw; }
  o = vec4(c,1.);
}`;

/** How much of the sun's disc is free is the same for every pixel: asked once a corner. */
const FINAL_VS = `out vec2 uv; flat out float vis; uniform sampler2D uDepth; uniform vec3 uSunP; uniform float uAspect;
void main(){ uv = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(uv*2.-1.,1.,1.); vis = 0.;
  if (uSunP.z > 0. && all(lessThan(abs(uSunP.xy), vec2(1.1)))) { vec2 s = uSunP.xy*.5+.5; for(int i=0;i<8;i++){ float a = float(i)*.785; vis += step(.999, textureLod(uDepth, s+vec2(cos(a)/uAspect,sin(a))*.006, 0.).r); } vis /= 8.; } }`;
const FINAL = `in vec2 uv; flat in float vis; out vec4 o; uniform sampler2D uSrc, uBloom; uniform vec3 uSunP; uniform float uAspect;
${GRADE}${PACK}
vec3 at(vec2 p){ return READ(texture(uSrc,p).rgb); }
void main(){
  vec2 c = uv-.5; vec2 ca = c*dot(c,c)*.006; vec3 x = ${Q.fringe ? "vec3(at(uv+ca).r, at(uv).g, at(uv-ca).b)" : "at(uv)"};
  x += texture(uBloom,uv).rgb*${(0.168 / Q.bloom.sizes).toFixed(4)};
  if (vis > 0.) { // veiling glare and faint ghosts
    vec2 s = uSunP.xy*.5+.5, d = (uv-s)*vec2(uAspect,1.); x += vec3(1.,.8,.55)*vis*(.24*exp(-length(d)*3.6) + .05/(1.+length(d)*30.));
    for(int i=1;i<5;i++){ float k = float(i)*.42; vec2 g = (uv - mix(s, vec2(1.)-s, k*.8))*vec2(uAspect,1.); float R = .02+.028*fract(k*3.7);
      x += vis*.045*mix(vec3(.4,.8,1.),vec3(1.,.5,.25),fract(k*2.3))*smoothstep(R,R*.86,length(g)); }
  }
  x = grade(x, uv);
  o = vec4(x, dot(x, vec3(.299,.587,.114))); // alpha: brightness, for the edge pass
}`;
