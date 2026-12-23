// What the packed maps lose, and what they cost at load: tsx scripts/pack.ts [--query "pack=etc"]
// Photographs are compared with the plain picture level by level, baked maps likewise, and heights with the simulation's own.
import { chromium } from "playwright";
const i = process.argv.indexOf("--query");
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.addInitScript("globalThis.__name = (f) => f"); // tsx marks functions with it
await p.route("**/pack-check?**", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html>" })); // the modules without the game
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/pack-check?${i < 0 ? "" : process.argv[i + 1]}`);
const lines = await p.evaluate(async () => {
  const from = (f: string) => import(/* @vite-ignore */ `/src/${f}.ts`);
  const [G, L, H, W, T] = await Promise.all(["gfx/gl", "scene/land", "gfx/glsl", "world/load", "world/terrain"].map(from));
  const gl: WebGL2RenderingContext = G.createContext(document.createElement("canvas"));
  // twice: the ground closes its pictures once they are on the card
  const [world, second] = [W.loadWorld(() => {}, 16, [0, 1, 0]), W.loadWorld(() => {}, 16, [0, 1, 0])];
  const again = { photo: { base: await second.photo.base, strip: await second.photo.strip, far: await second.photo.far } };
  const { terrain } = await world.ground;
  await Promise.all([world.noise, world.scans, ...Object.values(world.photo)]);
  const say: string[] = [];
  const lay = { mask: new Uint8Array(T.STRIP.w * T.STRIP.d) };

  // time of every step, the card's work included
  const wait = () => (gl.clear(gl.COLOR_BUFFER_BIT), gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)));
  const steps = L.prepare(gl, world, lay);
  let maps: any = null;
  for (;;) {
    const t0 = performance.now(), s = steps.next(), t1 = performance.now();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    wait();
    if (s.done) { maps = s.value; break; }
    if (typeof s.value !== "string") { await s.value; continue; }
    say.push(`${(s.value as string).padEnd(18)} ${(t1 - t0).toFixed(0).padStart(5)} ms on the thread, ${(performance.now() - t0).toFixed(0).padStart(5)} ms until the card is done`);
  }

  // every texel of a level, as floats
  const read = (tex: any, level: number, layer: number, w: number, h: number, curve: boolean) => {
    const array = tex.target === gl.TEXTURE_2D_ARRAY;
    const prog = G.createProgram(gl, "read", G.FULLSCREEN, `uniform highp ${array ? "sampler2DArray" : "sampler2D"} uT; uniform int uL, uK; out vec4 o;
float c_(float c){ return c <= .0031308 ? c*12.92 : 1.055*pow(c,1./2.4)-.055; }
void main(){ vec4 t = texelFetch(uT, ${array ? "ivec3(gl_FragCoord.xy,uK)" : "ivec2(gl_FragCoord.xy)"}, uL); o = ${curve ? "vec4(c_(t.r),c_(t.g),c_(t.b),1.)" : "t"}; }`);
    const t = G.createTarget(gl, w, h, { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST });
    gl.disable(gl.DEPTH_TEST);
    G.bind(gl, t);
    G.use(gl, prog, { uT: tex, uL: level, uK: layer });
    G.fullscreen(gl);
    const out = new Float32Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, out);
    G.freeTarget(gl, t);
    return out;
  };
  const error = (a: Float32Array, b: Float32Array, ca: number[], cb: number[], half = false) => {
    let sum = 0, bias = 0, worst = 0;
    for (let k = 0; k < a.length; k += 4)
      for (let c = 0; c < ca.length; c++) {
        const e = b[k + cb[c]!]! - (half ? a[k + ca[c]!]! * 2 - 1 : a[k + ca[c]!]!);
        sum += e * e; bias += e; worst = Math.max(worst, Math.abs(e));
      }
    const n = (a.length / 4) * ca.length;
    return { rms: Math.sqrt(sum / n), bias: bias / n, worst };
  };
  for (const [name, bitmap] of [["uPhoto", again.photo.base], ["uPhotoS", again.photo.strip], ["uPhotoF", again.photo.far]]) {
    const plain = G.photoTexture(gl, bitmap), drop = Math.log2(plain.w / maps[name].w);
    for (const l of [0, 1, 3, 5]) {
      const w = plain.w >> (l + drop), h = plain.h >> (l + drop);
      const e = error(read(plain, l + drop, 0, w, h, true), read(maps[name], l, 0, w, h, true), [0, 1, 2], [0, 1, 2]);
      say.push(`${name} level ${l} ${w}x${h}: ${(-20 * Math.log10(e.rms)).toFixed(1)} dB, bias ${(e.bias * 255).toFixed(3)}, worst ${(e.worst * 255).toFixed(0)} of 255`);
    }
    gl.deleteTexture(plain.tex);
  }
  for (const [k, name] of ["uBake", "uFarBake", "uStripBake"].entries()) {
    const plain = L.bake(gl, maps, k);
    for (const l of [0, 2, 4]) {
      const w = plain.w >> l, h = plain.h >> l, a = read(plain, l, 0, w, h, false);
      const s = error(a, read(maps[name], l, 0, w, h, false), [0, 1], [0, 1]), g = error(a, read(maps[name], l, 1, w, h, false), [2, 3], [0, 1], true);
      say.push(`${name} level ${l}: slope off by ${s.rms.toFixed(5)} (worst ${s.worst.toFixed(3)}), light by ${(g.rms / 2).toFixed(5)} (worst ${(g.worst / 2).toFixed(3)}), bias ${s.bias.toExponential(1)} ${g.bias.toExponential(1)}`);
    }
    gl.deleteTexture(plain.tex);
  }

  // heights: the card's against the simulation's, at places in between samples
  const n = 512, at = new Float32Array(n * n * 2), exit = terrain.exit;
  let seed = 1;
  const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let k = 0; k < n * n; k++) {
    const kind = k % 3; // the strip, round the jump, the whole base. Coordinates a float holds exactly
    const r = kind === 0 ? [T.STRIP.x + rand() * T.STRIP.w, T.STRIP.z + rand() * T.STRIP.d] : kind === 1 ? [exit[0] + (rand() - 0.5) * 34, exit[2] + (rand() - 0.5) * 34] : [(rand() - 0.5) * 7300, (rand() - 0.5) * 7300];
    at[k * 2] = Math.round(r[0]! * 64) / 64; at[k * 2 + 1] = Math.round(r[1]! * 64) / 64;
  }
  const uAt = G.texture2D(gl, n, n, { internal: gl.RG32F, format: gl.RG, type: gl.FLOAT, filter: gl.NEAREST }, at);
  const prog = G.createProgram(gl, "heights", G.FULLSCREEN, `uniform sampler2D uAt; out vec4 o; ${H.HEIGHT} void main(){ o = vec4(heightAt(texelFetch(uAt,ivec2(gl_FragCoord.xy),0).xy, true),0.,0.,1.); }`);
  const t = G.createTarget(gl, n, n, { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST });
  G.bind(gl, t);
  G.use(gl, prog, maps, { uAt });
  G.fullscreen(gl);
  const got = new Float32Array(n * n * 4);
  gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, got);
  for (const [kind, name] of ["the strip", "round the jump", "the base"].entries()) {
    const e: number[] = [];
    for (let k = kind; k < n * n; k += 3) e.push(Math.abs(got[k * 4]! - T.heightAt(terrain, at[k * 2]!, at[k * 2 + 1]!)));
    e.sort((x, y) => x - y);
    say.push(`heights on ${name}: median ${(e[e.length >> 1]! * 1000).toFixed(2)} mm, 99.9% within ${(e[Math.floor(e.length * 0.999)]! * 1000).toFixed(2)} mm, worst ${(e[e.length - 1]! * 1000).toFixed(1)} mm`);
  }
  say.push(`graphics error ${gl.getError()}`);
  return say;
});
console.log(lines.join("\n"));
await b.close();
