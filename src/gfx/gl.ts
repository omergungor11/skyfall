import { Q } from "./quality";

/** The whole engine core: programs, textures, targets, meshes. Nothing clever. */
export type GL = WebGL2RenderingContext;
export type UniformValue = number | readonly number[] | Float32Array | Tex;

export interface Tex {
  tex: WebGLTexture;
  target: number;
  w: number;
  h: number;
}

export interface Program {
  prog: WebGLProgram;
  uniforms: Map<string, { loc: WebGLUniformLocation; type: number; unit: number }>;
}

export const createContext = (canvas: HTMLCanvasElement): GL => {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: new URLSearchParams(location.search).has("bare"), // for scripts that read the picture; a copy of every frame otherwise
  });
  if (!gl) throw new Error("WebGL2 is not available in this browser.");
  if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("This GPU cannot render to float textures.");
  gl.getExtension("OES_texture_float_linear");
  gl.getExtension("EXT_texture_filter_anisotropic");
  return gl;
};

const compile = (gl: GL, type: number, src: string, name: string) => {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  const check = () => {
    if (gl.getShaderParameter(s, gl.COMPILE_STATUS) || gl.isContextLost()) return;
    const log = gl.getShaderInfoLog(s) ?? "";
    const line = Number(/ERROR: \d+:(\d+)/.exec(log)?.[1] ?? 0);
    const near = src.split("\n").slice(Math.max(0, line - 3), line + 2).join("\n");
    throw new Error(`shader ${name}: ${log}\n${near}`);
  };
  return { s, check };
};

const HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler3D; precision highp sampler2DArray; precision highp sampler2D; precision highp sampler2DShadow; precision highp usampler2D;\n";

/**
 * A mip bias for every picture a fragment shader reads, so a scene drawn small keeps the detail of the output.
 * WebGL2 has no sampler bias; overloads behind a macro reach the materials without touching them.
 * textureLod stays as written: whoever asks for a level means it.
 */
const BIAS = `uniform float uMip;
vec4 tex_(sampler2D s, vec2 p){ return texture(s,p,uMip); }
vec4 tex_(sampler2D s, vec2 p, float b){ return texture(s,p,b+uMip); }
vec4 tex_(sampler2DArray s, vec3 p){ return texture(s,p,uMip); }
vec4 tex_(sampler3D s, vec3 p){ return texture(s,p,uMip); }
float tex_(sampler2DShadow s, vec3 p){ return texture(s,p); }
vec4 grad_(sampler2D s, vec2 p, vec2 x, vec2 y){ float k = exp2(uMip); return textureGrad(s,p,x*k,y*k); }
vec4 grad_(sampler2DArray s, vec3 p, vec2 x, vec2 y){ float k = exp2(uMip); return textureGrad(s,p,x*k,y*k); }
#define texture tex_
#define textureGrad grad_
`;

/** Programs nobody has asked anything of yet. Asking waits until the driver has built them, and it builds several side by side. */
const unasked = new Set<{ prog: WebGLProgram; ask: () => void }>();
/** Goes on once every program so far is built, without waiting for the driver on this thread, and then speaks up for any that failed. */
export function* built(gl: GL): Generator<string | Promise<unknown>, void> {
  const ext = gl.getExtension("KHR_parallel_shader_compile");
  while (ext && !gl.isContextLost() && [...unasked].some((p) => !gl.getProgramParameter(p.prog, ext.COMPLETION_STATUS_KHR))) yield new Promise((r) => setTimeout(r, 8));
  yield "programs built";
  for (const p of unasked) {
    p.ask();
    yield "program";
  }
}

/** `keep` names vertex outputs to be captured by transform feedback, interleaved. */
export const createProgram = (gl: GL, name: string, vs: string, fs: string, keep?: string[]): Program => {
  const prog = gl.createProgram()!;
  const parts = [compile(gl, gl.VERTEX_SHADER, HEAD + vs, name + ".vert"), compile(gl, gl.FRAGMENT_SHADER, HEAD + BIAS + fs, name + ".frag")];
  for (const p of parts) gl.attachShader(prog, p.s);
  if (keep) gl.transformFeedbackVaryings(prog, keep, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(prog);
  const uniforms: Program["uniforms"] = new Map();
  const me = { prog, ask: () => {
    unasked.delete(me);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
      for (const p of parts) p.check();
      throw new Error(`link ${name}: ${gl.getProgramInfoLog(prog)}`);
    }
    gl.useProgram(prog);
    let unit = 0;
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const u = gl.getActiveUniform(prog, i)!;
      const loc = gl.getUniformLocation(prog, u.name)!;
      const sampler = u.type === gl.SAMPLER_2D || u.type === gl.SAMPLER_3D || u.type === gl.SAMPLER_2D_SHADOW || u.type === gl.SAMPLER_2D_ARRAY || u.type === gl.UNSIGNED_INT_SAMPLER_2D;
      uniforms.set(u.name.replace("[0]", ""), { loc, type: u.type, unit: sampler ? unit : -1 });
      if (sampler) gl.uniform1i(loc, unit++);
    }
  } };
  unasked.add(me);
  return { prog, get uniforms() { return unasked.has(me) && me.ask(), uniforms; } };
};

const kept = new WeakMap<GL, Map<string, Program>>();
/** One program for all who ask with the same words: for passes that come up again and again while the maps are made. */
export const keptProgram = (gl: GL, name: string, vs: string, fs: string): Program => {
  let all = kept.get(gl);
  if (!all) kept.set(gl, (all = new Map()));
  let p = all.get(vs + fs);
  if (!p) all.set(vs + fs, (p = createProgram(gl, name, vs, fs)));
  return p;
};

/** Bind a program and set uniforms by name; names the shader dropped are ignored. */
export const use = (gl: GL, p: Program, ...sets: Record<string, UniformValue>[]) => {
  gl.useProgram(p.prog);
  for (const set of sets)
    for (const k in set) {
      const u = p.uniforms.get(k);
      if (!u) continue;
      const v = set[k]!;
      if (typeof v === "number") {
        if (u.type === gl.INT || u.type === gl.BOOL) gl.uniform1i(u.loc, v);
        else gl.uniform1f(u.loc, v);
      } else if ("tex" in v) {
        gl.activeTexture(gl.TEXTURE0 + u.unit);
        gl.bindTexture(v.target, v.tex);
      } else if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.loc, false, v as Float32Array);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, v as Float32Array);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.loc, v as Float32Array);
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(u.loc, v as Float32Array);
    }
};

export interface TexOpts {
  internal: number;
  format: number;
  type: number;
  filter?: number;
  wrap?: number;
  mips?: boolean;
}

/** How the texture bound last is read: blended between pixels and levels, with up to `taps` along a grazing view. */
export const filtered = (gl: GL, target: number, wrap: number, taps = 8) => {
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(target, p, wrap);
  const a = gl.getExtension("EXT_texture_filter_anisotropic");
  if (a) gl.texParameterf(target, a.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(taps, Q.aniso));
};

export const texture2D = (gl: GL, w: number, h: number, o: TexOpts, data: ArrayBufferView | ImageBitmap | null = null): Tex => {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  if (data instanceof ImageBitmap) gl.texImage2D(gl.TEXTURE_2D, 0, o.internal, w, h, 0, o.format, o.type, data);
  else gl.texImage2D(gl.TEXTURE_2D, 0, o.internal, w, h, 0, o.format, o.type, data);
  if (o.mips) {
    gl.generateMipmap(gl.TEXTURE_2D);
    filtered(gl, gl.TEXTURE_2D, o.wrap ?? gl.CLAMP_TO_EDGE);
  } else {
    for (const p of [gl.TEXTURE_MAG_FILTER, gl.TEXTURE_MIN_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, o.filter ?? gl.LINEAR);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, o.wrap ?? gl.CLAMP_TO_EDGE);
  }
  return { tex, target: gl.TEXTURE_2D, w, h };
};

/** Aerial photograph: sRGB, sharp up close, mipped into the distance. */
export const photoTexture = (gl: GL, b: ImageBitmap): Tex =>
  texture2D(gl, b.width, b.height, { internal: gl.SRGB8_ALPHA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, mips: true }, b);

/** Equal-sized tiling pictures in one texture unit; without their finest level where the quality table says so. */
export const layers = (gl: GL, pics: ImageBitmap[]): Tex => {
  const T = gl.TEXTURE_2D_ARRAY, n = pics.length;
  const make = (w: number, h: number) => {
    const tex = gl.createTexture();
    gl.bindTexture(T, tex);
    gl.texStorage3D(T, Math.floor(Math.log2(w)) + 1, gl.RGBA8, w, h, n);
    return { tex, target: T, w, h };
  };
  let t = make(pics[0]!.width, pics[0]!.height);
  pics.forEach((b, i) => gl.texSubImage3D(T, 0, 0, 0, i, t.w, t.h, 1, gl.RGBA, gl.UNSIGNED_BYTE, b));
  if (Q.coarse.scans) {
    const big = t, from = gl.createFramebuffer(), to = gl.createFramebuffer();
    t = make(big.w >> 1, big.h >> 1);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    for (let i = 0; i < n; i++) {
      gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, big.tex, 0, i);
      gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t.tex, 0, i);
      gl.blitFramebuffer(0, 0, big.w, big.h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.LINEAR); // exactly half: the mean of four
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(from);
    gl.deleteFramebuffer(to);
    gl.deleteTexture(big.tex);
  }
  gl.generateMipmap(T);
  filtered(gl, T, gl.REPEAT);
  return t;
};

export const texture3D = (gl: GL, n: number, data: Uint8Array): Tex => {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG8, n, n, n, 0, gl.RG, gl.UNSIGNED_BYTE, data);
  for (const p of [gl.TEXTURE_MAG_FILTER, gl.TEXTURE_MIN_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.LINEAR);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.REPEAT);
  return { tex, target: gl.TEXTURE_3D, w: n, h: n };
};

export interface Target {
  fbo: WebGLFramebuffer;
  color?: Tex;
  depth?: Tex;
  /** multisampled storage */
  buffers?: WebGLRenderbuffer[];
  w: number;
  h: number;
}

export const hdr = (gl: GL): TexOpts => ({ internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT });

/** Light without alpha in half the space. Six bits of precision: dither whatever is smooth. */
export const light = (gl: GL): TexOpts => ({ internal: gl.R11F_G11F_B10F, format: gl.RGB, type: gl.HALF_FLOAT });

export const createTarget = (
  gl: GL, w: number, h: number, color: TexOpts | null, depth: false | "sample" | "shadow" = false,
): Target => {
  const fbo = gl.createFramebuffer();
  const t: Target = { fbo, w, h };
  if (color) t.color = texture2D(gl, w, h, color);
  if (depth) {
    t.depth = texture2D(gl, w, h, {
      // 16 bits are 2 mm of the shadow map's 160 m, a fiftieth of its bias
      internal: depth === "shadow" ? gl.DEPTH_COMPONENT16 : gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: depth === "shadow" ? gl.UNSIGNED_SHORT : gl.FLOAT,
      filter: depth === "shadow" ? gl.LINEAR : gl.NEAREST,
    });
    if (depth === "shadow") {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    }
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  if (t.color) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.color.tex, 0);
  else gl.drawBuffers([gl.NONE]);
  if (t.depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.depth.tex, 0);
  const s = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (s !== gl.FRAMEBUFFER_COMPLETE) throw new Error("framebuffer incomplete " + s);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return t;
};

/** Multisampled HDR target; resolved with a blit. */
export const createMsaa = (gl: GL, w: number, h: number, samples: number): Target => {
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  const add = (fmt: number, at: number) => {
    const rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, rb);
    return rb;
  };
  const buffers = [add(gl.RGBA16F, gl.COLOR_ATTACHMENT0), add(gl.DEPTH_COMPONENT32F, gl.DEPTH_ATTACHMENT)];
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, w, h, buffers };
};

export const freeTarget = (gl: GL, t: Target) => {
  if (t.color) gl.deleteTexture(t.color.tex);
  if (t.depth) gl.deleteTexture(t.depth.tex);
  for (const b of t.buffers ?? []) gl.deleteRenderbuffer(b);
  gl.deleteFramebuffer(t.fbo);
};

export const bind = (gl: GL, t: Target | null, w = t?.w ?? 0, h = t?.h ?? 0) => {
  gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
  gl.viewport(0, 0, w, h);
};

export interface Mesh {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  count: number;
  indexed: boolean;
}

/** Interleaved float vertices; `layout` lists component counts per location. */
export const createMesh = (
  gl: GL, layout: number[], data: Float32Array | number, index?: Uint32Array,
  instance?: { buffer: WebGLBuffer; layout: number[] },
): Mesh => {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  if (typeof data === "number") gl.bufferData(gl.ARRAY_BUFFER, data * 4, gl.DYNAMIC_DRAW);
  else gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const stride = layout.reduce((a, b) => a + b, 0);
  let off = 0;
  let loc = 0;
  for (const n of layout) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc++, n, gl.FLOAT, false, stride * 4, off * 4);
    off += n;
  }
  if (instance) {
    gl.bindBuffer(gl.ARRAY_BUFFER, instance.buffer);
    const st = instance.layout.reduce((a, b) => a + b, 0);
    let o = 0;
    for (const n of instance.layout) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, st * 4, o * 4);
      gl.vertexAttribDivisor(loc++, 1);
      o += n;
    }
  }
  let count = typeof data === "number" ? 0 : data.length / stride;
  if (index) {
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    count = index.length;
  }
  gl.bindVertexArray(null);
  return { vao, vbo, count, indexed: !!index };
};

export const updateMesh = (gl: GL, m: Mesh, data: Float32Array, floats: number) => {
  gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, floats);
};

export const drawMesh = (gl: GL, m: Mesh, instances = 0, mode: number = gl.TRIANGLES) => {
  gl.bindVertexArray(m.vao);
  if (instances > 0) {
    if (m.indexed) gl.drawElementsInstanced(mode, m.count, gl.UNSIGNED_INT, 0, instances);
    else gl.drawArraysInstanced(mode, 0, m.count, instances);
  } else if (m.indexed) gl.drawElements(mode, m.count, gl.UNSIGNED_INT, 0);
  else gl.drawArrays(mode, 0, m.count);
};

/** Fullscreen triangle: no buffers, position from gl_VertexID. */
export const FULLSCREEN = `out vec2 uv;
void main(){ uv = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(uv*2.-1.,1.,1.); }`;
let empty: WebGLVertexArrayObject | null = null;
export const fullscreen = (gl: GL) => {
  empty ??= gl.createVertexArray();
  gl.bindVertexArray(empty);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
};

/** Box test against a view-projection matrix; box corners are camera-relative. */
export type Frustum = (lo: readonly number[], hi: readonly number[]) => boolean;
export const frustum = (m: Float32Array): Frustum => {
  const row = (i: number) => [m[i]!, m[4 + i]!, m[8 + i]!, m[12 + i]!];
  const w = row(3);
  const planes = [0, 1].flatMap((i) => [1, -1].map((s) => row(i).map((v, k) => w[k]! + s * v)));
  planes.push(w);
  return (lo, hi) =>
    planes.every((p) => p[0]! * (p[0]! > 0 ? hi[0]! : lo[0]!) + p[1]! * (p[1]! > 0 ? hi[1]! : lo[1]!) + p[2]! * (p[2]! > 0 ? hi[2]! : lo[2]!) + p[3]! > 0);
};
