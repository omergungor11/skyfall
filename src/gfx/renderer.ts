import type { GL, Program, Target, Tex, UniformValue } from "./gl";
import {
  bind, createMsaa, createProgram, createTarget, freeTarget, frustum, fullscreen, FULLSCREEN, hdr, use,
} from "./gl";
import { DEPTH, FAR_PLANE, NOISE, SUN, TONEMAP } from "./glsl";
import { CLOUDS } from "./clouds";
import { SKY_FS, SKY_VS } from "./sky";
import { SMOOTH } from "./aa";
import { Land } from "../scene/land";
import type { BodyMesh } from "../scene/body";
import { Chalets } from "../scene/chalets";
import { Crags } from "../scene/crags";
import { Water } from "../scene/water";
import { Hero } from "../scene/hero";
import { Puff } from "../scene/puff";
import { cloudVolume, Flecks, Grass, Rocks, Smoke, Trees } from "../scene/things";
import type { World } from "../world/load";
import type { Terrain } from "../world/terrain";
import type { Flight, Sample } from "../physics/flight";
import { heightAt } from "../world/terrain";
import { add, clamp, cross, dot, invert4, len, lookAt, mul4, norm, ortho, perspective, scale, smoothstep, sub } from "../math/vec";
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
}

const BLOOM = 6;

export const viewProj = (c: Camera, aspect: number): { vp: Mat4; fwd: Vec3 } => {
  const fwd = norm(sub(c.target, c.eye));
  let up: Vec3 = c.up ?? [0, 1, 0];
  if (c.roll) {
    const r = norm(cross(fwd, up));
    const u = cross(r, fwd);
    up = add(scale(u, Math.cos(c.roll)), scale(r, Math.sin(c.roll)));
  }
  const view = lookAt([0, 0, 0], fwd, up);
  return { vp: mul4(perspective((c.fov * Math.PI) / 180, aspect, 0.1, FAR_PLANE), view), fwd };
};

export class Renderer {
  private land: Land;
  private hero: Hero;
  private trees: Trees;
  private rocks: Rocks;
  private crags: Crags;
  private chalets: Chalets;
  private water: Water;
  private grass: Grass;
  private smoke: Smoke;
  private flecks: Flecks;
  private puff: Puff;
  private volume: Tex;
  private shadow: Target;
  private p: Record<string, Program>;
  private msaa!: Target;
  private scene!: Target;
  private cloud!: Target;
  private ao!: Target;
  private cloud2!: Target;
  private ao2!: Target;
  private post!: Target;
  private graded!: Target;
  private bloom: Target[] = [];
  private w = 0;
  private h = 0;
  readonly treeCount: number;
  get head(): Vec3 {
    return this.hero.eye;
  }

  private terrain: Terrain;
  /** the flight on screen: the film's, or the player's */
  flight: Flight;
  constructor(private gl: GL, world: World, flight: Flight, body: BodyMesh) {
    const terrain = (this.terrain = world.terrain);
    this.flight = flight;
    this.land = new Land(gl, world);
    this.hero = new Hero(gl, body);
    this.trees = new Trees(gl, world, flight);
    this.treeCount = this.trees.total;
    this.land.maps.uShade = this.trees.shade;
    this.rocks = new Rocks(gl, terrain, flight);
    this.crags = new Crags(gl, world, flight);
    this.chalets = new Chalets(gl, terrain);
    this.water = new Water(gl, terrain);
    this.grass = new Grass(gl);
    this.smoke = new Smoke(gl);
    this.flecks = new Flecks(gl);
    this.puff = new Puff(gl);
    this.volume = cloudVolume(gl);
    this.shadow = createTarget(gl, 2048, 2048, null, "shadow");
    const mk = (n: string, fs: string) => createProgram(gl, n, FULLSCREEN, fs);
    this.p = {
      sky: createProgram(gl, "sky", SKY_VS, SKY_FS),
      clouds: mk("clouds", CLOUDS),
      ao: mk("ao", OCCLUSION),
      calm: mk("calm", CALM),
      comp: mk("comp", COMPOSITE),
      down: mk("down", `in vec2 uv; out vec4 o; uniform sampler2D uSrc; uniform float uFirst; void main(){ vec2 e = 1./vec2(textureSize(uSrc,0)); vec4 s = vec4(0.);
for(int y=-1;y<=2;y++) for(int x=-1;x<=2;x++){ vec4 c = min(texture(uSrc, uv+(vec2(x,y)-.5)*e*1.4), 60.); if(uFirst>.5){ float l=max(c.r,max(c.g,c.b)); c *= smoothstep(1.2,5.,l)/(1.+l*.03);} s += c; } o = s/16.; }`),
      up: mk("up", `in vec2 uv; out vec4 o; uniform sampler2D uSrc; void main(){ vec2 e = 1./vec2(textureSize(uSrc,0)); vec4 s = texture(uSrc,uv)*4.;
s += (texture(uSrc,uv+vec2(e.x,0))+texture(uSrc,uv-vec2(e.x,0))+texture(uSrc,uv+vec2(0,e.y))+texture(uSrc,uv-vec2(0,e.y)))*2.;
s += texture(uSrc,uv+e)+texture(uSrc,uv-e)+texture(uSrc,uv+vec2(e.x,-e.y))+texture(uSrc,uv-vec2(e.x,-e.y)); o = s/16.; }`),
      final: mk("final", FINAL),
      smooth: mk("smooth", SMOOTH),
    };
  }

  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    const gl = this.gl;
    for (const t of [this.msaa, this.scene, this.cloud, this.ao, this.cloud2, this.ao2, this.post, this.graded, ...this.bloom]) if (t) freeTarget(gl, t);
    this.w = w;
    this.h = h;
    this.msaa = createMsaa(gl, w, h, Math.min(Number(new URLSearchParams(location.search).get("aa") ?? 4), gl.getParameter(gl.MAX_SAMPLES) as number));
    this.scene = createTarget(gl, w, h, hdr(gl), "sample");
    this.cloud = createTarget(gl, w >> 1, h >> 1, hdr(gl));
    this.ao = createTarget(gl, w >> 1, h >> 1, { internal: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE });
    this.cloud2 = createTarget(gl, w >> 1, h >> 1, hdr(gl));
    this.ao2 = createTarget(gl, w >> 1, h >> 1, { internal: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE });
    this.post = createTarget(gl, w, h, hdr(gl));
    this.graded = createTarget(gl, w, h, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    this.bloom = Array.from({ length: BLOOM }, (_, i) => createTarget(gl, Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1)), hdr(gl)));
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

  render(f: FrameState) {
    const gl = this.gl;
    const { w, h } = this;
    const { vp, fwd } = viewProj(f.cam, w / h);
    const cam = f.cam.eye;
    const prev = viewProj(f.prevCam, w / h).vp;
    const heroRel = sub(f.sample.p, cam);

    const focus = add(heroRel, scale(f.sample.canopyUp, f.sample.chute > 0 ? 3.2 : 0));
    const size = f.sample.chute > 0 || f.sample.phase >= 3 ? 24 : 5;
    const shadowM = mul4(ortho(size, size, 0.1, 160), lookAt(add(focus, scale(SUN, 40)), focus, [0, 1, 0]));
    const frame: Record<string, UniformValue> = {
      uCam: cam, uVP: vp, uTime: f.time, uHero: heroRel, uFocus: f.sample.p, uShadowM: shadowM, uShadow: this.shadow.depth!,
      uSunVis: this.sunAt(f.sample.p), uExit: this.flight.exit, uDetail: this.land.maps.uDetail!, uRes: [w, h],
      uCamVel: scale(sub(cam, f.prevCam.eye), 60), uPix: (2 * Math.tan((f.cam.fov * Math.PI) / 360)) / h,
      uFleck: smoothstep(500, 1300, cam[1]) * 0.8 + 0.06,
    };

    bind(gl, this.shadow);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.CULL_FACE);
    this.hero.drawShadow(frame);

    bind(gl, this.msaa);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!f.cam.hideHero) this.hero.draw(frame);
    const see = frustum(vp);
    this.land.draw(frame, cam, see);
    this.rocks.draw(frame, this.land.maps, cam, see);
    this.crags.draw(frame, this.land.maps, cam, see, h / 2 / Math.tan((f.cam.fov * Math.PI) / 360));
    this.chalets.draw(frame, this.land.maps);
    this.water.draw(frame, this.land.maps, cam, see);
    this.grass.draw(frame, this.land.maps, cam, cam[1] - heightAt(this.terrain, cam[0], cam[2]));
    this.trees.draw(frame, this.land.maps, cam, see, 1 / Math.tan((f.cam.fov * Math.PI) / 360) / 1.7);
    use(gl, this.p.sky!, frame, { uInv: invert4(vp) });
    gl.disable(gl.CULL_FACE);
    fullscreen(gl);
    this.smoke.update(this.flight, f.time, cam);
    this.smoke.draw(frame, this.land.maps);
    this.flecks.draw(frame);
    this.puff.draw(frame, this.flight, f.time);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.scene.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);

    gl.disable(gl.DEPTH_TEST);
    const inv = invert4(vp);
    const src = { uScene: this.scene.color!, uDepth: this.scene.depth!, uInv: inv };
    bind(gl, this.cloud);
    use(gl, this.p.clouds!, frame, this.land.maps, src, { uVol: this.volume });
    fullscreen(gl);

    const zoom = 1 / Math.tan((f.cam.fov * Math.PI) / 360);
    bind(gl, this.ao);
    use(gl, this.p.ao!, frame, src, { uZoom: zoom });
    fullscreen(gl);

    // the marches above are dithered; average each pattern away without crossing an edge in depth
    // clouds get the narrower filter: a wide one rubs their edges off
    for (const [from, to, wide] of [[this.cloud, this.cloud2, 0], [this.ao, this.ao2, 1]] as const) {
      bind(gl, to);
      use(gl, this.p.calm!, { uSrc: from.color!, uDepth: this.scene.depth!, uWide: wide });
      fullscreen(gl);
    }

    bind(gl, this.post);
    use(gl, this.p.comp!, frame, src, {
      uCloud: this.cloud2.color!, uAO: this.ao2.color!, uPrev: prev, uCamD: sub(cam, f.prevCam.eye), uHeroD: sub(f.sample.p, f.prevSample.p),
      uFocusD: len(heroRel), uBlur: (f.cam.blur ?? 0) * zoom, uHeroR: f.sample.phase >= 3 ? 11 : 1.7, uSeed: f.grainSeed % 64,
    });
    fullscreen(gl);

    let from = this.post.color!;
    this.bloom.forEach((t, i) => {
      bind(gl, t);
      use(gl, this.p.down!, { uSrc: from, uFirst: i ? 0 : 1 });
      fullscreen(gl);
      from = t.color!;
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = BLOOM - 1; i > 0; i--) {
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
    use(gl, this.p.final!, {
      uSrc: this.post.color!, uBloom: this.bloom[0]!.color!, uDepth: this.scene.depth!, uSunP: sunClip,
      // the operator opens up as snow gives way to forest, and stops down when turning towards the sun
      uExpo: (1.16 - 0.64 * smoothstep(450, 1500, cam[1])) * (1 - 0.24 * smoothstep(0.35, 0.9, dot(fwd, SUN))),
      uAspect: w / h,
    });
    fullscreen(gl);

    bind(gl, null, w, h);
    use(gl, this.p.smooth!, { uSrc: this.graded.color!, uFade: clamp(f.fade, 0, 1), uBars: f.bars, uAspect: w / h, uSeed: f.grainSeed % 997 });
    fullscreen(gl);
  }
}

const REL = `vec3 rel(vec2 uv, float z){ vec4 a = uInv*vec4(uv*2.-1.,1.,1.); vec3 d = normalize(a.xyz/a.w); vec4 f = uInv*vec4(0.,0.,1.,1.);
return d*(z/max(.05,dot(d, normalize(f.xyz/f.w)))); }`;

// Horizon-based ambient occlusion, half resolution: seats boulders, trees and limbs on what they touch.
const OCCLUSION = `out vec4 o; uniform sampler2D uDepth; uniform mat4 uInv, uVP; uniform vec2 uRes; uniform float uZoom, uSeed;
${DEPTH}${NOISE}${REL}
const vec3 SUN = vec3(${SUN.map((x) => x.toFixed(6)).join(",")});
// always read and rebuild at texel centres: a half-res pixel otherwise sits exactly between four
vec3 at(vec2 p){ ivec2 i = clamp(ivec2(p*uRes), ivec2(0), ivec2(uRes)-1); return rel((vec2(i)+.5)/uRes, viewZ(texelFetch(uDepth,i,0).r)); }
void main(){
  vec2 uv = (floor(gl_FragCoord.xy)*2.+.5)/uRes; float z = viewZ(texelFetch(uDepth,ivec2(uv*uRes),0).r); o = vec4(1.); if (z > 1400.) return;
  // sun shadows of whatever is on screen: every tree, boulder and ledge, marched towards the sun
  { vec3 P = rel(uv,z); float L = clamp(z*.16, .5, 46.), j = fract(ign(gl_FragCoord.xy+uSeed*2.7)), lit = 1.;
    for(int i=0;i<20;i++){ float k = (float(i)+.25+.75*j)/20., t = L*k*k + z*.0012; vec4 q = uVP*vec4(P+SUN*t,1.); if (q.w < .1) break; vec2 s = q.xy/q.w*.5+.5; if (any(lessThan(s,vec2(0.)))||any(greaterThan(s,vec2(1.)))) break;
      float d = q.w - viewZ(textureLod(uDepth,s,0.).r); if (d > .02*t + z*.0009 && d < .55*t + .25 + z*.004) { lit = smoothstep(.55,1.,k); break; } }
    o.g = mix(lit, 1., smoothstep(900.,1400.,z)); }
  if (z > 260.) return;
  vec2 e = 1./uRes; vec3 P = rel(uv,z), a = at(uv+vec2(e.x,0.))-P, b = P-at(uv-vec2(e.x,0.)), c = at(uv+vec2(0.,e.y))-P, d = P-at(uv-vec2(0.,e.y));
  vec3 N = normalize(cross(dot(a,a)<dot(b,b)?a:b, dot(c,c)<dot(d,d)?c:d)); if (dot(N,P) > 0.) N = -N;
  float R = mix(.35, 1.6, smoothstep(2.,25.,z)), pr = min(.09, R*uZoom*.5/z); if (pr*uRes.y < 1.5) return;
  float th = ign(gl_FragCoord.xy+uSeed*5.588)*1.5708, j = fract(ign(gl_FragCoord.yx+uSeed*3.1)+.5), occ = 0.;
  for(int k=0;k<4;k++){ vec2 dir = vec2(cos(th),sin(th)); th += 1.5708; float m = 0.;
    for(int i=0;i<3;i++){ float r = (float(i)+.3+.7*j)/3.; vec3 v = at(uv + dir*vec2(uRes.y/uRes.x,1.)*pr*r) - P; float l = length(v); m = max(m, (dot(v,N)/max(l,1e-3)-.12)*smoothstep(R*1.6,R*.4,l)); }
    occ += m; }
  o.r = mix(1., clamp(1.-occ*.42,0.,1.), smoothstep(260.,120.,z));
}`;

const CALM = `out vec4 o; uniform sampler2D uSrc, uDepth; uniform float uWide; ${DEPTH}
void main(){ int R = uWide > .5 ? 2 : 1; float fall = uWide > .5 ? .16 : .55; ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(uSrc,0)-1; float z = viewZ(texelFetch(uDepth,p*2,0).r); vec4 s = vec4(0.); float w = 0.;
  for(int y=-R;y<=R;y++) for(int x=-R;x<=R;x++){ ivec2 q = clamp(p+ivec2(x,y),ivec2(0),m); float d = viewZ(texelFetch(uDepth,q*2,0).r);
    float k = exp(-float(x*x+y*y)*fall)*max(1e-4, 1.-abs(d-z)/(z*.04+.05)); s += texelFetch(uSrc,q,0)*k; w += k; } o = s/w; }`;

const COMPOSITE = `in vec2 uv; out vec4 o; uniform sampler2D uScene, uDepth, uCloud, uAO; uniform mat4 uInv, uPrev; uniform vec3 uCamD, uHero, uHeroD; uniform vec2 uRes;
uniform float uFocusD, uBlur, uHeroR, uSeed;
${DEPTH}${NOISE}${REL}
vec3 grab(vec2 p){
  vec2 e = .75/vec2(textureSize(uAO,0));
  vec4 c = texture(uCloud,p);
  vec2 a = (texture(uAO,p+e).rg+texture(uAO,p-e).rg+texture(uAO,p+vec2(e.x,-e.y)).rg+texture(uAO,p+vec2(-e.x,e.y)).rg)*.25;
  vec4 s = texture(uScene,p); float sun = clamp(s.a,0.,1.); // occlusion dims the sky's light, shadow removes the sun's
  float k = sun*a.y*mix(1.,a.x,.35) + (1.-sun)*a.x;
  return max(vec3(0.), min(s.rgb, 400.)*k*c.a + c.rgb);
}
float coc(float z){ return clamp(uBlur*abs(1./max(.3,z)-1./uFocusD)*uFocusD*.004, 0., .011); }
void main(){
  float z = viewZ(texture(uDepth,uv).r); vec3 R = rel(uv,z);
  // where was this surface when the shutter opened? the pilot moves on their own
  vec3 P = R + uCamD; if (z < 50000. && distance(R,uHero) < uHeroR) P -= uHeroD; if (z > 50000.) P = R;
  vec4 q = uPrev*vec4(P,1.); vec2 v = q.w > 0. ? uv - (q.xy/q.w*.5+.5) : vec2(0.);
  float l = length(v*uRes); v *= min(1., uRes.y*.045/max(1e-3,l));
  float j = ign(gl_FragCoord.xy + uSeed*5.588) - .5; vec3 c = vec3(0.); float w = 0.;
  int n = l > 1.2 ? 10 : 1;
  for (int i=0;i<n;i++){
    float k = n == 1 ? 0. : (float(i)+.5+j)/float(n)-.5; vec2 p = uv - v*k;
    vec3 rr = rel(p, viewZ(texture(uDepth,p).r)); // keep the pilot from smearing into the background
    float same = (distance(rr,uHero) < uHeroR) == (distance(R,uHero) < uHeroR) ? 1. : .05;
    c += grab(p)*same; w += same;
  }
  c /= w; float b = coc(z);
  if (b > .0012) { vec3 s = c; float sw = 1.; for(int i=0;i<18;i++){ float a = (float(i)+j)*2.399963, r = sqrt((float(i)+.5)/18.); vec2 p = uv + vec2(cos(a)*uRes.y/uRes.x, sin(a))*r*b;
      float zz = viewZ(texture(uDepth,p).r); float k = smoothstep(0., .6, coc(zz)/b); s += grab(p)*k; sw += k; } c = s/sw; }
  o = vec4(c,1.);
}`;

const FINAL = `in vec2 uv; out vec4 o; uniform sampler2D uSrc, uBloom, uDepth; uniform vec3 uSunP; uniform float uExpo, uAspect;
${TONEMAP}${NOISE}
void main(){
  vec2 c = uv-.5; float r2 = dot(c,c);
  vec2 ca = c*r2*.006; vec3 x = vec3(texture(uSrc,uv+ca).r, texture(uSrc,uv).g, texture(uSrc,uv-ca).b);
  x += texture(uBloom,uv).rgb*.028;
  if (uSunP.z > 0. && all(lessThan(abs(uSunP.xy), vec2(1.1)))) { // veiling glare and faint ghosts
    vec2 s = uSunP.xy*.5+.5; float vis = 0.; for(int i=0;i<8;i++){ float a = float(i)*.785; vis += step(.999, texture(uDepth, s+vec2(cos(a)/uAspect,sin(a))*.006).r); } vis /= 8.;
    vec2 d = (uv-s)*vec2(uAspect,1.); x += vec3(1.,.8,.55)*vis*(.24*exp(-length(d)*3.6) + .05/(1.+length(d)*30.));
    for(int i=1;i<5;i++){ float k = float(i)*.42; vec2 g = (uv - mix(s, vec2(1.)-s, k*.8))*vec2(uAspect,1.); float R = .02+.028*fract(k*3.7);
      x += vis*.045*mix(vec3(.4,.8,1.),vec3(1.,.5,.25),fract(k*2.3))*smoothstep(R,R*.86,length(g)); }
  }
  x *= uExpo*vec3(.975,1.,1.035); x = aces(x); // a little cooler than the sun, as a camera would be set on snow
  x = x*.996+.0035; // the toe: shaded forest keeps its shapes
  float l = dot(x, vec3(.2126,.7152,.0722));
  x = mix(x, x*mix(vec3(.94,1.01,1.05), vec3(1.012,1.,.985), smoothstep(.06,.6,l)), .8); // cool shadows, barely warm lights
  x = mix(vec3(l), x, 1.12); x = mix(x, x*x*(3.-2.*x), .15);
  x *= 1. - r2*.32;
  x = mix(x*12.92, 1.055*pow(max(x,vec3(.0031308)),vec3(1./2.4))-.055, step(.0031308,x));
  o = vec4(x, dot(x, vec3(.299,.587,.114))); // alpha: brightness, for the edge pass
}`;
