// The same walk in another browser engine: tsx scripts/browsers.ts firefox|webkit|chrome|chromium [level]
// `embed` in place of the level: the page inside a frame on another site's page (scripts/embed.ts).
// Q="&steps" adds to the address. Menu, jump, a few seconds of flight, two moments of the film. Says what the engine offers, prints every error, keeps stills.
import { mkdirSync } from "node:fs";
import { chromium, firefox, webkit } from "playwright";
import { embed } from "./embed";
import { QUIET } from "./quiet";
const [name = "firefox", level] = process.argv.slice(2);
const gpu = ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"];
const b = name === "chrome" || name === "chromium"
  ? await chromium.launch({ channel: name === "chrome" ? "chrome" : undefined, headless: true, args: gpu })
  : await (name === "webkit" ? webkit : firefox).launch({ headless: true });
const out = "out/browsers";
mkdirSync(out, { recursive: true });
if (level === "embed") {
  const bad = await embed(b, name, out);
  await b.close();
  process.exit(bad ? 1 : 0);
}
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
let bad = 0;
const say = (...x: unknown[]) => console.log(name, ...x);
const seen = new Set<string>();
p.on("console", (m) => { const t = m.text().slice(0, 500); if (/error|warning/.test(m.type()) && !seen.has(t)) seen.add(t), say(m.type() + ":", t); });
p.setDefaultTimeout(8000);
p.on("pageerror", (e) => (bad++, say("page error:", e.message.slice(0, 700))));
await p.addInitScript(QUIET);
await p.addInitScript("globalThis.__name = (f) => f"); // tsx marks functions with it
const t0 = Date.now();
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?${level ? "level=" + level : ""}${process.env.Q ?? ""}`);
await p.waitForFunction(() => !document.getElementById("menu")?.hidden || "skyfallError" in window, null, { timeout: 60000 }).catch(() => (bad++, say("no menu after 60 s")));
const has = await p.evaluate(() => {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return "no WebGL2";
  const i = gl.getExtension("WEBGL_debug_renderer_info");
  const all = gl.getSupportedExtensions() ?? [];
  const want = ["EXT_color_buffer_float", "OES_texture_float_linear", "EXT_texture_filter_anisotropic", "WEBGL_compressed_texture_s3tc_srgb", "EXT_texture_compression_rgtc", "EXT_texture_compression_bptc", "WEBGL_compressed_texture_etc", "KHR_parallel_shader_compile"];
  return `${i ? gl.getParameter(i.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)} | missing: ${want.filter((w) => !all.includes(w)).join(", ") || "nothing"}`;
});
say(has);
say(`menu after ${((Date.now() - t0) / 1000).toFixed(1)} s |`, (await p.locator("#levels label").first().textContent()), "| error:", await p.evaluate(() => (window as any).skyfallError ?? "none"));
await p.screenshot({ path: `${out}/${name}-menu.png` });
const fps = () => p.evaluate(() => new Promise<string>((ok) => { let n = 0; const t = performance.now(); const f = () => { n++; const e = performance.now() - t; if (e > 1500) ok(((n * 1000) / e).toFixed(0)); else requestAnimationFrame(f); }; f(); }));
if (await p.isVisible("#fly")) {
  await p.click("#views label:nth-of-type(2)");
  await p.click("#fly");
  await p.waitForTimeout(300);
  await p.keyboard.press("Space");
  await p.waitForTimeout(6000);
  say("flying:", await p.textContent("#spd"), "km/h | fps", await fps());
  await p.screenshot({ path: `${out}/${name}-fly.png` });
  await p.keyboard.press("Escape");
  const film = await p.isVisible("#play"); // only the first cliff has one
  if (film) await p.click("#play");
  for (const at of film ? [0.41, 0.87] : []) {
    await p.evaluate((v) => { const s = document.getElementById("seek") as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event("input")); }, at);
    say("film at", at, "fps", await fps());
    await p.screenshot({ path: `${out}/${name}-film${at}.png` });
  }
} else (bad++, say("cannot fly here"));
await b.close();
process.exit(bad ? 1 : 0);
