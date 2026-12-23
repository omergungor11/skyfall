// Which level a computer gets: decided once from a short test of the graphics card, corrected by how real frames ran.
// Everything that decides is pure; only `probe` touches the card, and `choice.ts` the page.
export const LEVELS = ["low", "medium", "high"] as const;
export type Level = (typeof LEVELS)[number];
export const isLevel = (v: unknown): v is Level => LEVELS.includes(v as Level);

/** Measured speed of the card, where an idle Apple M5 is 1. */
export interface Pace {
  vertices: number;
  pixels: number;
}
export interface Hints {
  /** the card's own name, where the browser tells it */
  card: string;
  cores: number;
  /** no mouse and no keyboard to speak of: a phone or a tablet */
  touch: boolean;
  /** device pixels of the window */
  width: number;
  height: number;
  dpr: number;
}

/** What a heavy frame (film second 38) takes on an M5, in ms: the part that no resolution helps against, and that of each million output pixels.
 *  Measured at 960x540, 1920x1080 and 2880x1620 and rounded up;
 *  `sharp` is the level's limit on device pixels per page pixel. Generous on purpose: a level too low looks plainer, one too high stutters. */
const COST: Record<Level, { fixed: number; pixels: number; sharp: number }> = {
  low: { fixed: 3.5, pixels: 1.4, sharp: 1 },
  medium: { fixed: 5, pixels: 2, sharp: 1.25 },
  high: { fixed: 6.5, pixels: 2.5, sharp: 1.5 },
};
/** A little over a frame at 60 Hz: the scene behind the picture can still shrink by a third before anything looks poor. */
const BUDGET = 20;

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i;
/** Shares the computer's memory and has few cores: the test may flatter it, since it is over before the chip gets warm. */
const SHARED = /\bintel\b(?!.*\barc\b)|\bu?hd graphics\b|\biris\b|radeon(\(tm\))? (vega|graphics|r[2-7])|\bmali\b|\badreno\b|\bpowervr\b/i;

const lower = (a: Level, b: Level): Level => (LEVELS.indexOf(a) < LEVELS.indexOf(b) ? a : b);

export const frameTime = (level: Level, pace: Pace, h: Pick<Hints, "width" | "height" | "dpr">): number => {
  const c = COST[level];
  const mpx = (h.width * h.height * Math.min(h.dpr, c.sharp) ** 2) / 1e6;
  return c.fixed / pace.vertices + (c.pixels * mpx) / pace.pixels;
};

/** The highest level that should run smoothly; the lower one wherever the signs disagree. */
export const pick = (pace: Pace | null, h: Hints): Level => {
  if (!pace || h.touch || SOFTWARE.test(h.card)) return "low";
  let best: Level = "low";
  for (const l of LEVELS) if (frameTime(l, pace, h) <= BUDGET) best = l;
  if (SHARED.test(h.card) || h.cores <= 4) best = lower(best, "medium");
  return best;
};

/** What is kept between visits, apart from a choice by hand. `late` says that frames came late and took the level down. */
export interface Kept {
  level: Level;
  card: string;
  late?: boolean;
}
export const parseKept = (text: string | null): Kept | null => {
  try {
    const k = JSON.parse(text ?? "null") as Kept | null;
    return k && isLevel(k.level) && typeof k.card === "string" ? k : null;
  } catch {
    return null;
  }
};
/** The test runs again only on another card: a level once taken down stays down, so visits never go back and forth. */
export const settle = (kept: Kept | null, card: string, test: () => Level): Kept => (kept && kept.card === card ? kept : { level: test(), card });

/** Seconds of late frames, with every pixel already given up, that take the level down. */
const PATIENCE = 6;
/** Watches a flight for frames that stay late although the picture has shrunk as far as it may. */
export class Watch {
  private late = 0;
  private quiet: number[] = [];
  /** the time between frames when nothing is drawn: 16.7 ms on most screens, 33 where the browser saves power */
  floor = 1000 / 60;
  /** A frame of the menu, where nothing is drawn. */
  idle(ms: number) {
    this.quiet.push(ms);
    if (this.quiet.length < 40) return;
    this.floor = Math.min(40, this.quiet.sort((a, b) => a - b)[20]!);
    this.quiet = [];
  }
  /** Later than the eye forgives, and later than the browser itself would have been. */
  isLate(ms: number): boolean {
    return ms > Math.max(24, this.floor * 1.4);
  }
  /** `spent`: no pixels are left to give up. True once, when the level should come down. */
  frame(ms: number, spent: boolean): boolean {
    if (ms > 1000) return false; // the tab was away
    if (!spent) this.late = 0;
    else if (this.isLate(ms)) this.late += ms / 1000;
    else this.late = Math.max(0, this.late - ms / 2000);
    if (this.late < PATIENCE) return false;
    this.late = -Infinity;
    return true;
  }
}
export const below = (l: Level): Level | null => LEVELS[LEVELS.indexOf(l) - 1] ?? null;

const PROBE_VS = `#version 300 es
uniform float uWork; out vec2 vP;
void main(){ vec3 p = vec3(float(gl_VertexID%3), float(gl_VertexID/3%512), float(gl_VertexID/1536)); vec4 s = vec4(p*.013,1.);
  if (uWork > .5) { for(int i=0;i<24;i++) s = vec4(sin(s.yzx*1.7+s.w)*.5+s.xyz*.5, fract(s.w*1.618+s.x));
    gl_Position = vec4(p.y/256.-1.+s.x*.002, p.z/256.-1.+s.y*.002, 0., 1.); vP = s.xy; }
  else { vP = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(vP*2.-1., 0., 1.); } }`;
const PROBE_FS = `#version 300 es
precision highp float; in vec2 vP; out vec4 o; uniform float uWork; uniform sampler2D uT;
void main(){ vec3 s = vec3(vP, .5); if (uWork < .5) for(int i=0;i<24;i++) s = s*.6 + texture(uT, s.xy*1.3+float(i)*.071).rgb*sin(s.yzx*2.+float(i));
  o = vec4(abs(s)*.1, .1); }`;

/** Milliseconds the two tests take on an idle M5. */
const M5 = { vertices: 0.0275, pixels: 1 };

/**
 * About 150 ms: many small triangles, then many reads of a picture, each drawn over and over until it takes long enough to time.
 * `finish` does not wait in every browser; reading a pixel back does.
 */
export const probe = (gl: WebGL2RenderingContext, budget = 150): { pace: Pace; raw: Pace } | null => {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, make(gl.VERTEX_SHADER, PROBE_VS));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, PROBE_FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const N = 256;
  const texture = (level0: number, format: number, type: number, data: ArrayBufferView | null) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, level0, N, N, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return t;
  };
  const target = texture(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  const noise = new Uint8Array(N * N * 4);
  for (let i = 0, x = 1; i < noise.length; i++) noise[i] = (x = (x * 16807) % 2147483647) >> 8;
  texture(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, noise);
  gl.viewport(0, 0, N, N);
  gl.bindVertexArray(gl.createVertexArray());
  gl.enable(gl.BLEND); // nothing may hide what was drawn before it
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const work = gl.getUniformLocation(prog, "uWork");
  const px = new Uint8Array(4);
  const wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const run = (kind: number, n: number) => {
    const t = performance.now();
    if (kind) gl.uniform1f(work, 1), gl.drawArraysInstanced(gl.TRIANGLES, 0, 3 * 512 * 32, n);
    else gl.uniform1f(work, 0), gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, n);
    wait();
    return performance.now() - t;
  };
  const best = [0, 1].map((kind) => {
    let n = 1;
    let each = Infinity;
    run(kind, 1); // the first use compiles
    const end = performance.now() + budget / 2;
    do {
      const t = run(kind, n);
      if (t > 6) each = Math.min(each, t / n); // less is lost in the grain of the clock
      if (t < 12) n = Math.min(4096, n * 2); // short work is over before a sleeping chip has woken up
    } while (performance.now() < end);
    return each;
  });
  const raw = { pixels: best[0]!, vertices: best[1]! };
  return { raw, pace: { pixels: M5.pixels / raw.pixels, vertices: M5.vertices / raw.vertices } };
};
