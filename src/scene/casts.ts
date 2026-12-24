// Shadows of trees, boulders and houses round the camera, whether they are in the picture or not: two maps seen from the sun, a fine
// one for the first sixty metres and a coarse one out to three hundred. Only what throws a shadow is drawn into them, never the ground,
// so nothing shades itself by mistake. Past the second the ground knows the shade of its trees by heart (uShade).
//
// The sun never moves, so its axes are constants. A place in light space: across, up, and towards the sun, in metres from the camera.

import type { GL, Target, UniformValue } from "../gfx/gl";
import { bind, createTarget } from "../gfx/gl";
import { SUN } from "../gfx/glsl";
import { Q } from "../gfx/quality";
import { addScaled, cross, dot, norm } from "../math/vec";
import type { Vec3 } from "../math/vec";

const ACROSS = norm([SUN[2], 0, -SUN[0]]), UP = cross(SUN, ACROSS);
const AXES = [ACROSS, UP, SUN] as const;
const v3 = (c: Vec3) => `vec3(${c.map((x) => x.toFixed(7)).join(",")})`;

/** Metres from the camera each map reaches. */
export const REACH = [60, 300] as const;
/** What lies further towards the sun than this past a map's edge throws no shadow into it. */
const AHEAD = 110;
/** Share of the last map over which it hands over to the shade the ground remembers. */
const HAND = 0.76;

const LIGHT = `const vec3 ACROSS = ${v3(ACROSS)}, UPWARD = ${v3(UP)}, TOSUN = ${v3(SUN)};
vec3 inLight(vec3 rel){ return vec3(dot(rel,ACROSS), dot(rel,UPWARD), dot(rel,TOSUN)); }
`;
/** For whoever draws into the maps: `thrownTo` puts a place, `back` metres further from the sun than it is. uCast: middle, half width. */
export const CAST = `${LIGHT}uniform vec4 uCast;
vec4 thrownTo(vec3 rel, float back){ vec3 l = inLight(rel) - uCast.xyz; return vec4(l.xy/uCast.w, clamp((back-l.z)/(uCast.w+${AHEAD}.), -.999, .999), 1.); }
`;
/** 1 where the ground's own memory of the shade counts, 0 where the maps do. */
export const REMEMBERED = `float remembered(float dist){ return smoothstep(${(REACH[1] * HAND).toFixed(1)}, ${REACH[1].toFixed(1)}, dist); }`;
/** `castShadow`: how much sun the maps let through at a place seen from the camera. r1, r2: random numbers of the pixel. */
export const CASTSHADOW = `${LIGHT}${REMEMBERED}
uniform highp sampler2DShadow uCasts; uniform vec4 uCastAt[2];
float castShadow(vec3 rel, float r1, float r2){
  float far = remembered(length(rel)); if (far >= 1.) return 1.;
  vec3 l = inLight(rel); int k = 0; vec3 q = l - uCastAt[0].xyz; float e = max(abs(q.x),abs(q.y))/uCastAt[0].w;
  if (e > .84 + .14*r2) { k = 1; q = l - uCastAt[1].xyz; if (max(abs(q.x),abs(q.y)) > uCastAt[1].w*.99) return 1.; }
  float w = uCastAt[k].w; vec3 s = vec3(q.xy/w*.5+.5, .5-.5*q.z/(w+${AHEAD}.)); s.x = (s.x+float(k))*.5;
  float a = r1*6.2832, lit = 0.; vec2 d = vec2(cos(a), sin(a))*(k == 0 ? .11 : .30)/w*.5; d.x *= .5; vec2 c = vec2(-d.y*.5, d.x*2.);
  lit = texture(uCasts, vec3(s.xy+d,s.z)) + texture(uCasts, vec3(s.xy-d,s.z)) + texture(uCasts, vec3(s.xy+c*.5,s.z)) + texture(uCasts, vec3(s.xy-c*.5,s.z));
  return mix(lit*.25, 1., far);
}`;

/** Does a box (corners in the world) reach into the map being drawn? */
export type Inside = (lo: ArrayLike<number>, hi: ArrayLike<number>) => boolean;

/** What map k covers for a camera: its middle in light space from the camera, its half width, and a test for boxes. */
export const aim = (cam: Vec3, fwd: Vec3, k: 0 | 1): { at: number[]; inside: Inside } => {
  // a square about most of what can be seen within reach, moved by whole texels so that nothing crawls as the camera goes
  const w = REACH[k] * 0.8, step = (2 * w) / Q.shadow;
  const mid = addScaled(cam, fwd, REACH[k] * 0.56);
  const c = AXES.map((a, i) => (i < 2 ? Math.round(dot(a, mid) / step) * step : dot(a, mid)));
  return {
    at: [...AXES.map((a, i) => c[i]! - dot(a, cam)), w],
    inside: (lo, hi) =>
      AXES.every((a, i) => {
        let m = -c[i]!, r = i === 2 ? w + AHEAD : w;
        for (let q = 0; q < 3; q++) (m += (a[q]! * (lo[q]! + hi[q]!)) / 2), (r += (Math.abs(a[q]!) * (hi[q]! - lo[q]!)) / 2);
        return Math.abs(m) < r;
      }),
  };
};

export class Casts {
  private t: Target;
  constructor(private gl: GL) {
    this.t = createTarget(gl, Q.shadow * 2, Q.shadow, null, "shadow");
  }
  /** Draws both maps by asking `put` for each, and says what the shader above needs. */
  draw(cam: Vec3, fwd: Vec3, put: (set: Record<string, UniformValue>, inside: Inside, near: boolean) => void): Record<string, UniformValue> {
    const { gl, t } = this;
    const all = new Float32Array(8);
    bind(gl, t);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.CULL_FACE);
    for (const k of [0, 1] as const) {
      const { at, inside } = aim(cam, fwd, k);
      all.set(at, k * 4);
      gl.viewport(k * Q.shadow, 0, Q.shadow, Q.shadow);
      put({ uCam: cam, uCast: new Float32Array(at) }, inside, k === 0);
    }
    return { uCasts: t.depth!, uCastAt: all };
  }
}
