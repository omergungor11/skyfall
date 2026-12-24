// What a tree near by is made of: pictures of twigs, painted once by the graphics card when the page opens, and the shapes that
// hang them on boughs. Nothing is downloaded, and the pictures for trees further off (impostor.ts) are taken of these shapes.

import type { GL, Tex } from "../gfx/gl";
import { bind, createProgram, createTarget, freeTarget, use } from "../gfx/gl";
import { rng } from "../math/noise";
import { mix } from "../math/vec";
import type { Vec3 } from "../math/vec";

// ------------------------------------------------------------ pictures ---
/** Four pictures in a square of two by two: spruce, larch, leaves, bare wood. Each twig grows from the middle of its lower edge. */
export const TWIG_OF = [0, 0, 1, 2, 3] as const; // by kind of tree
type Paint = number[];
type Rand = () => number;
/** x, y (0..1 within its picture), brightness, how the surface leans */
const DOT = 5;

/** A sliver from one point towards another, `w` wide at its root. */
const sliver = (to: Paint, x: number, y: number, a: number, l: number, w: number, tip: number, shade: number, lean: number) => {
  const cx = Math.cos(a), cy = Math.sin(a);
  const px = -cy * w * 0.5, py = cx * w * 0.5;
  const nx = -cy * lean, ny = cx * lean;
  const ex = x + cx * l, ey = y + cy * l;
  to.push(x - px, y - py, shade, nx, ny, x + px, y + py, shade, nx, ny, ex + px * tip, ey + py * tip, shade, nx, ny);
  if (tip > 0) to.push(x - px, y - py, shade, nx, ny, ex + px * tip, ey + py * tip, shade, nx, ny, ex - px * tip, ey - py * tip, shade, nx, ny);
};

interface Twig { x: number; y: number; a: number; l: number }
/** A flat spray: a stem, side twigs that shorten towards the tip, and twigs on those. */
const spray = (r: Rand, step: number, wide: number): Twig[] => {
  const out: Twig[] = [{ x: 0.5, y: 0.01, a: Math.PI / 2, l: 0.95 }];
  for (let s = 0.03, k = 0; s < 0.93; s += step * mix(1.15, 0.75, s), k++) {
    const side = k & 1 ? 1 : -1;
    const l = wide * Math.pow(1 - s, 0.7) * (0.6 + 0.55 * r()) * Math.min(1, 0.55 + s * 3) + 0.03;
    const a = Math.PI / 2 - side * mix(1.12, 0.66, s) - side * (r() - 0.5) * 0.4;
    const twig = { x: 0.5, y: 0.01 + 0.95 * s, a, l };
    out.push(twig);
    for (let q = 0.24 + 0.1 * r(), j = 0; q < 0.92; q += 0.045 / l * 0.55 + 0.1, j++) {
      const turn = (j & 1 ? 1 : -1) * (0.75 + 0.25 * r());
      out.push({ x: twig.x + Math.cos(a) * l * q, y: twig.y + Math.sin(a) * l * q, a: a + turn, l: l * (1 - q) * 0.42 + 0.018 });
    }
  }
  return out;
};
const bark = (to: Paint, twigs: Twig[], w: number) => {
  for (const t of twigs) sliver(to, t.x, t.y, t.a, t.l, Math.max(0.0028, w * t.l), 0.35, 0.04, 0.5);
};

const spruce = (r: Rand): Paint => {
  const to: Paint = [];
  const twigs = spray(r, 0.036, 0.4);
  // needles underneath, then the wood, then those on top: that is what gives a flat picture depth
  for (const top of [0, 1]) {
    if (top) bark(to, twigs, 0.011);
    for (const t of twigs)
      for (let q = 0; q < t.l; q += 0.0062) {
        const x = t.x + Math.cos(t.a) * q, y = t.y + Math.sin(t.a) * q;
        const fresh = q / t.l;
        for (const side of [-1, 1]) {
          const a = t.a + side * (top ? mix(0.75, 0.3, fresh) + 0.35 * r() : 0.95 + 0.4 * r());
          const l = (0.0145 + 0.008 * r()) * (top ? 0.9 : 1.1) * Math.min(1, 0.45 + (t.l - q) * 14);
          sliver(to, x, y, a, l, 0.0036, 0.3, top ? 0.5 + 0.3 * fresh + 0.2 * r() : 0.2 + 0.2 * r(), side * (0.35 + 0.4 * r()));
        }
      }
  }
  return to;
};

const larch = (r: Rand): Paint => {
  const to: Paint = [];
  const twigs = spray(r, 0.05, 0.42);
  bark(to, twigs, 0.012);
  // needles in tufts, with air between
  for (const t of twigs)
    for (let q = 0.012; q < t.l; q += 0.021 + 0.01 * r()) {
      const x = t.x + Math.cos(t.a) * q, y = t.y + Math.sin(t.a) * q;
      const l = 0.017 + 0.011 * r(), start = r() * 6.28, shade = 0.42 + 0.5 * r();
      for (let k = 0; k < 11; k++) sliver(to, x, y, start + k * 0.571 + 0.3 * r(), l * (0.75 + 0.4 * r()), 0.0043, 0.35, Math.min(1, shade * (0.7 + 0.5 * r())), 0.5);
    }
  return to;
};

const leaves = (r: Rand): Paint => {
  const to: Paint = [];
  const twigs = spray(r, 0.12, 0.47);
  bark(to, twigs, 0.012);
  const N = 560;
  for (let i = 0; i < N; i++) {
    // clumps within a ragged round
    const t = twigs[Math.floor(r() * twigs.length)]!;
    const q = t.l * Math.sqrt(r());
    const x = t.x + Math.cos(t.a) * q + (r() - 0.5) * 0.13, y = 0.03 + t.y + Math.sin(t.a) * q + (r() - 0.5) * 0.13;
    if (Math.hypot(x - 0.5, y - 0.5) > 0.46) continue;
    const a = r() * 6.28, l = 0.052 + 0.026 * r(), w = l * (0.5 + 0.35 * r());
    const turn = 0.35 + 0.65 * r(); // seen more or less from the edge
    const over = i / N; // later ones lie on top, in the light
    const shade = mix(0.24, 0.78, over) + 0.22 * r();
    const c = Math.cos(a), s = Math.sin(a);
    const at = (u: number, v: number): [number, number] => [x + c * (u - 0.5) * l - s * v * w * turn, y + s * (u - 0.5) * l + c * v * w * turn];
    const half = [[0, 0], [0.16, 0.34], [0.42, 0.5], [0.72, 0.34], [1, 0]] as const;
    for (const side of [-1, 1]) {
      const bright = Math.min(1, shade * (side < 0 ? 1.08 : 0.86)), nx = -s * side * 0.3 + (r() - 0.5) * 0.5, ny = c * side * 0.3 + (r() - 0.5) * 0.5;
      for (let k = 1; k < 4; k++) for (const p of [half[0], half[k]!, half[k + 1]!]) to.push(...at(p[0], p[1] * side), bright, nx, ny);
    }
  }
  return to;
};

const bare = (r: Rand): Paint => {
  const to: Paint = [];
  const grow = (x: number, y: number, a: number, l: number, w: number, deep: number) => {
    let left = l;
    while (left > 0) {
      const step = Math.min(left, 0.05 + 0.03 * r());
      sliver(to, x, y, a, step * 1.05, w * (0.35 + 0.65 * (left / l)), 0.85, 0.45 + 0.4 * r(), 0.6);
      x += Math.cos(a) * step, y += Math.sin(a) * step, left -= step;
      if (deep < 3 && r() < 0.86) grow(x, y, a + (r() < 0.5 ? -1 : 1) * (0.5 + 0.6 * r()), left * (0.4 + 0.3 * r()) + 0.02, w * 0.55, deep + 1);
      a += (r() - 0.5) * 0.35;
      if (deep === 0) a = mix(a, Math.PI / 2, 0.4);
    }
  };
  grow(0.5, 0.01, Math.PI / 2, 0.92, 0.016, 0);
  return to;
};

/** Paint the twigs. Red is how bright, green and blue how the surface leans across and along, alpha where there is any. */
export const paintTwigs = (gl: GL, side: number): Tex => {
  const big = 2048;
  const plain = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, mips: true };
  const from = createTarget(gl, big, big, plain);
  const p = createProgram(gl, "twigs", `layout(location=0) in vec2 aP; layout(location=1) in vec3 aC; uniform vec2 uAt; out vec3 vC; void main(){ vC = aC; gl_Position = vec4((aP*.5 + uAt)*2.-1., 0., 1.); }`,
    `in vec3 vC; out vec4 o; void main(){ o = vec4(vC.x, vC.yz*.5+.5, 1.); }`);
  bind(gl, from);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.BLEND);
  const vao = gl.createVertexArray(), vbo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, DOT * 4, 0);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, DOT * 4, 8);
  gl.enable(gl.SCISSOR_TEST);
  [spruce, larch, leaves, bare].forEach((draw, k) => {
    const at: [number, number] = [(k & 1) / 2, (k >> 1) / 2];
    gl.scissor(at[0] * big, at[1] * big, big / 2, big / 2);
    gl.clearColor([0.5, 0.55, 0.5, 0.6][k]!, 0.5, 0.5, 0); // what the smaller copies mix in where there is nothing
    gl.clear(gl.COLOR_BUFFER_BIT);
    const d = new Float32Array(draw(rng(11 + k)));
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.STREAM_DRAW);
    use(gl, p, { uAt: at });
    gl.drawArrays(gl.TRIANGLES, 0, d.length / DOT);
  });
  gl.disable(gl.SCISSOR_TEST);
  gl.bindVertexArray(null);
  gl.deleteBuffer(vbo);
  gl.deleteVertexArray(vao);
  gl.deleteProgram(p.prog);
  return shrink(gl, from, side);
};

/** A smaller copy of a painted target, every pixel the mean of those it covers, with its mips; the target itself is given back. */
const shrink = (gl: GL, from: ReturnType<typeof createTarget>, side: number): Tex => {
  const to = createTarget(gl, side, side, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, mips: true });
  gl.bindTexture(gl.TEXTURE_2D, from.color!.tex);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo);
  gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, from.color!.tex, Math.log2(from.w / side));
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo);
  gl.blitFramebuffer(0, 0, side, side, 0, 0, side, side, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, to.color!.tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, Math.log2(side) - 4); // smaller than this neighbours run into each other
  gl.generateMipmap(gl.TEXTURE_2D);
  freeTarget(gl, from);
  gl.deleteFramebuffer(to.fbo);
  return to.color!;
};

// -------------------------------------------------------------- shapes ---
/** Floats of a corner: place in a tree of unit height, place in the twig's picture, how far out on its bough, the bough's own number, what it is. */
export const CORNER = [3, 2, 3];
const LEAF = 0, WOOD = 1;
/** Half width of a spruce at a height, as the shaders have it. */
const girth = (y: number) => 0.225 * Math.pow(Math.max(0, 1 - y), 0.8) + 0.012;

/** Corners and triangles of one shape as it grows. */
class Shape {
  v: number[] = [];
  i: number[] = [];
  put(p: Vec3, u: number, v: number, along: number, own: number, what: number) {
    this.v.push(p[0], p[1], p[2], u, v, along, own, what);
    return this.v.length / 8 - 1;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.i.push(a, b, c, c, b, d);
  }
  /** A twig's picture laid from `at` along `way`, `parts` long pieces, folded down along its middle like a roof and sagging towards the tip. */
  twig(at: Vec3, way: Vec3, side: Vec3, l: number, wide: number, fold: number, sag: number, parts: number, from: number, to: number, own: number) {
    let was: number[] = [];
    for (let k = 0; k <= parts; k++) {
      const t = k / parts;
      const row = [-1, 0, 1].map((s) => {
        const w = s * wide * l;
        return this.put([at[0] + way[0] * l * t + side[0] * w, at[1] + way[1] * l * t + side[1] * w - sag * l * t * t - Math.abs(w) * fold, at[2] + way[2] * l * t + side[2] * w], 0.5 + 0.5 * s, t, mix(from, to, t), own, LEAF);
      });
      if (k) this.quad(was[0]!, was[1]!, row[0]!, row[1]!), this.quad(was[1]!, was[2]!, row[1]!, row[2]!);
      was = row;
    }
  }
  /** A tapering stick with `n` sides. */
  stick(a: Vec3, b: Vec3, ra: number, rb: number, n: number, from: number, to: number, own: number) {
    const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const up = Math.abs(d[1]) > Math.hypot(d[0], d[2]);
    const l = Math.hypot(...d);
    const x: Vec3 = up ? [1, 0, 0] : [-d[2] / Math.hypot(d[0], d[2]), 0, d[0] / Math.hypot(d[0], d[2])];
    const y: Vec3 = [(d[1] * x[2] - d[2] * x[1]) / l, (d[2] * x[0] - d[0] * x[2]) / l, (d[0] * x[1] - d[1] * x[0]) / l];
    let was: number[] = [];
    for (let k = 0; k <= n; k++) {
      const c = Math.cos((k / n) * 6.2832), s = Math.sin((k / n) * 6.2832);
      const ring = [a, b].map((p, e) => {
        const r = e ? rb : ra;
        return this.put([p[0] + (x[0] * c + y[0] * s) * r, p[1] + (x[1] * c + y[1] * s) * r, p[2] + (x[2] * c + y[2] * s) * r], k / n, e, e ? to : from, own, WOOD);
      });
      if (k) this.quad(was[0]!, was[1]!, ring[0]!, ring[1]!);
      was = ring;
    }
  }
  done() {
    return { v: new Float32Array(this.v), i: new Uint32Array(this.i) };
  }
}

/**
 * A spruce: boughs set round the trunk in a spiral, each at its own length. `fine` gives a bough a twig at its end and two pairs
 * at its sides; otherwise one picture stands for all of it.
 */
export const conifer = (boughs: number, fine: boolean) => {
  const s = new Shape();
  const r = rng(boughs);
  // the drawn trunk is the solid one: play/hit.ts has a post of 0.015 of the height
  s.stick([0, -0.05, 0], [0, 0.5, 0], 0.0175, 0.011, fine ? 7 : 4, 0, 0, 0);
  s.stick([0, 0.5, 0], [0, 0.985, 0], fine ? 0.011 : 0.007, 0.0008, fine ? 5 : 3, 0, 0, 0);
  for (let i = 0; i < boughs; i++) {
    const q = Math.pow((i + 0.5) / boughs, 0.92);
    const y = 0.075 + 0.905 * q + (r() - 0.5) * 0.012;
    const a = i * 2.39996 + (r() - 0.5) * 0.7;
    const own = (i + 0.5) / boughs;
    const l = girth(y) * (0.84 + 0.42 * r()) * mix(1, 0.72, q * q);
    const out: Vec3 = [Math.cos(a), 0, Math.sin(a)], side: Vec3 = [-out[2], 0, out[0]];
    const rise = mix(0.02, 0.75, q * q), sag = mix(0.5, 0.42, q);
    const on = (t: number): Vec3 => [out[0] * l * t, y + l * (rise * t - sag * t * t), out[2] * l * t];
    if (!fine) {
      s.twig(on(0), [out[0], rise, out[2]], side, l * 1.06, 0.58, 0.72, sag, 2, 0, 1, own);
      continue;
    }
    const under = (t: number): Vec3 => [on(t)[0], on(t)[1] - 0.004, on(t)[2]];
    s.stick(under(0), under(0.5), 0.0026 * (1.2 - q), 0.0007, 3, 0, 0.5, own);
    const t0 = 0.36, end = on(1), root = on(t0), len = l * (1 - t0);
    s.twig(root, [out[0], (end[1] - root[1]) / len + 0.16, out[2]], side, len, 0.5, 0.55, 0.16, 2, t0, 1, own);
    for (const [t, turn, share] of [[0.1, 0.95, 0.52], [0.13, -0.95, 0.52], [0.42, 0.8, 0.47], [0.46, -0.8, 0.47]] as const) {
      const w = turn + (r() - 0.5) * 0.35;
      const c = Math.cos(w), d = Math.sin(w);
      const way: Vec3 = [out[0] * c + side[0] * d, rise * 0.6 - 0.12 - 0.2 * r(), out[2] * c + side[2] * d];
      const long = l * share * (0.85 + 0.3 * r());
      s.twig(on(t), way, [-way[2], 0, way[0]], long, 0.5, 0.35 + 0.65 * r(), 0.3, 2, t, t + share * 0.8, own);
    }
  }
  // the leader: a shoot or two standing up at the very top
  for (let k = 0; k < 2; k++) {
    const a = k * 1.57 + 0.4;
    s.twig([0, 0.93, 0], [0, 1, 0], [Math.cos(a), 0, Math.sin(a)], 0.08, 0.16, 0, 0, 1, 0.6, 1, 0.99);
  }
  return s.done();
};

/** A tree with leaves: a trunk that forks, and clumps of leaves about the ends, `cards` pictures in all. */
export const broadleaf = (cards: number, clumps: number, size: number, sides: number) => {
  const s = new Shape();
  const r = rng(cards);
  s.stick([0, -0.05, 0], [0, 0.34, 0], 0.021, 0.0145, sides + 2, 0, 0, 0);
  s.stick([0, 0.34, 0], [0.012, 0.74, -0.01], 0.0145, 0.004, sides, 0, 0.4, 0);
  const each = Math.round(cards / clumps);
  for (let c = 0; c < clumps; c++) {
    const own = (c + 0.5) / clumps;
    // spread over an egg with its thick end low
    const h = 1 - 2 * own, round = Math.sqrt(1 - h * h), a = c * 2.39996 + 0.5 * r();
    const mid: Vec3 = [Math.cos(a) * round * 0.235, 0.575 - h * 0.27, Math.sin(a) * round * 0.235];
    const big = 0.145 + 0.05 * r();
    s.stick([0, mix(0.2, 0.5, own), 0], [mid[0] * 0.8, mid[1] - 0.02, mid[2] * 0.8], 0.0075, 0.002, sides, 0.1, 0.7, own);
    for (let k = 0; k < each; k++) {
      const u = 1 - (2 * (k + 0.5)) / each, w = Math.sqrt(1 - u * u), b = k * 2.39996 + c;
      const n: Vec3 = [Math.cos(b) * w, u, Math.sin(b) * w];
      const far = big * (0.55 + 0.5 * r());
      const at: Vec3 = [mid[0] + n[0] * far, mid[1] + n[1] * far * 0.85, mid[2] + n[2] * far];
      // a picture stands across the way out of the clump, then leans at random
      const tilt = r() * 6.28, lean = 0.7 * (r() - 0.5);
      const ref: Vec3 = Math.abs(n[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0];
      const x = unit([ref[1] * n[2] - ref[2] * n[1], ref[2] * n[0] - ref[0] * n[2], ref[0] * n[1] - ref[1] * n[0]]);
      const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
      const cx = Math.cos(tilt), sx = Math.sin(tilt);
      const e1 = unit([0, 1, 2].map((d) => x[d]! * cx + y[d]! * sx + n[d]! * lean) as Vec3);
      const e2 = unit([0, 1, 2].map((d) => y[d]! * cx - x[d]! * sx + n[d]! * (r() - 0.5) * 0.7) as Vec3);
      const l = size * (0.8 + 0.45 * r());
      const out = Math.min(1, 0.45 + 0.6 * (far / big));
      const [p, q, t, o] = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i, j]) => s.put([0, 1, 2].map((d) => at[d]! + (e1[d]! * i! + e2[d]! * j!) * l * 0.5) as Vec3, 0.5 + 0.5 * i!, 0.5 + 0.5 * j!, out, own, LEAF)) as [number, number, number, number];
      s.quad(p, q, t, o);
    }
  }
  return s.done();
};
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
