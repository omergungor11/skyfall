import type { GL, Mesh, Program, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, use } from "../gfx/gl";
import { ATMOS, DEPTH } from "../gfx/glsl";
import { rng } from "../math/noise";
import { LEAP } from "../world/terrain";
import type { Flight } from "../physics/flight";

const N = 900;

/** Snow thrown off the lip by the push. Every grain is a closed-form arc, so any instant can be drawn on its own. */
export class Puff {
  private mesh: Mesh;
  private prog: Program;
  constructor(private gl: GL) {
    const r = rng(77);
    const v: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < N; i++) {
      const s = [r(), r(), r(), r()];
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) v.push(...s, x!, y!);
      idx.push(...[0, 1, 2, 1, 3, 2].map((k) => i * 4 + k));
    }
    this.mesh = createMesh(gl, [4, 2], new Float32Array(v), new Uint32Array(idx));
    this.prog = createProgram(gl, "puff",
      `layout(location=0) in vec4 aS; layout(location=1) in vec2 aQ; uniform mat4 uVP; uniform vec3 uCam, uExit; uniform float uAge, uPix; ${DEPTH}
out vec2 vQ; out float vA; out vec3 vRel;
void main(){
  float dust = step(.55,aS.w), t = max(0., uAge + .16 - aS.z*.16), side = (aS.x-.5)*2.; const vec3 F = vec3(${LEAP.map((x) => x.toFixed(4)).join(",")}); vec3 R = vec3(-F.z,0.,F.x);
  // the feet push back and down, so most of it goes backwards and sideways, some falls over the edge
  vec3 v = F*mix(-2.6,1.7,aS.y) + R*side*1.5 + vec3(0.,.5+2.2*aS.z*aS.y,0.); float drag = mix(.6, 3.2, dust);
  vec3 p = uExit + R*side*.22 + F*.05 + v*(1.-exp(-drag*t))/drag; p.y += .03 - mix(4.9,.35,dust)*t*t; p += vec3(1.2,.2,-.4)*dust*t*t*.5;
  float size = mix(.007+.014*aS.x, .10+.5*t, dust); vRel = p-uCam; float d = length(vRel); size = max(size, uPix*d*.7);
  vec3 z = vRel/d, x = normalize(cross(z,vec3(0.,1.,0.))), y = cross(x,z);
  vQ = aQ; vA = mix(1., .038, dust)*step(1e-4,t)*smoothstep(mix(2.6,2.2,dust), .2, t)*smoothstep(.3,1.2,d); vRel += (x*aQ.x+y*aQ.y)*size; gl_Position = logz(uVP*vec4(vRel,1.)); }`,
      `in vec2 vQ; in float vA; in vec3 vRel; out vec4 o; uniform float uSunVis; ${ATMOS}
void main(){ float r = dot(vQ,vQ); float a = vA*smoothstep(1.,.0,r); if (a < .003) discard; float k = .5+1.6*pow(max(0.,dot(normalize(vRel),SUN)),4.);
  o = vec4((SUNLIGHT*uSunVis*.30*k + SKYLIGHT*.28)*a, a); }`);
  }
  draw(frame: Record<string, UniformValue>, f: Flight, t: number) {
    const age = t - f.events.exit;
    if (age < -0.16 || age > 2.8) return;
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    use(gl, this.prog, frame, { uAge: age });
    drawMesh(gl, this.mesh);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}
