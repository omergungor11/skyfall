// The short video for posts, with its sound: tsx scripts/clip.ts [out.mp4] [--size 1920x1080] [--fps 60] [--samples 8] [--lang en]
// Film by its own clock, and flights played by the tests' bot with the figures on the screen. Needs the dev server on PORT.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { fly, ringer } from "../test/bot";
import { full } from "../test/full";
import { world } from "../test/world";
import { Course, gatesOf } from "../src/play/gates";
import { write } from "../src/play/record";
import { heightAt } from "../src/world/terrain";
import { ROUTES } from "../src/world/routes";

const a = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = a.indexOf("--" + k); return i < 0 ? d : a.splice(i, 2)[1]!; };
const size = opt("size", "1920x1080"), fps = Number(opt("fps", "60")), samples = Number(opt("samples", "8")), lang = opt("lang", "en") as "en" | "tr";
const out = a[0] ?? "out/clip.mp4";
const [w, h] = size.split("x").map(Number) as [number, number];
const root = `http://localhost:${process.env.PORT ?? 4181}`;
const SAY = {
  en: { real: "A real mountain in the Swiss Alps.", air: "Real aerodynamics. Nothing prerecorded.", you: "You fly it.", where: "In your browser. Free, nothing to install." },
  tr: { real: "İsviçre Alpleri'nde gerçek bir dağ.", air: "Gerçek aerodinamik, canlı hesap.", you: "Uçan sensin.", where: "Tarayıcında. Ücretsiz, kurulum yok." },
}[lang];
type From = "film" | "a" | "b"; // the film, or a flight off one of the two cliffs
const CUTS: [of: From, from: number, dur: number][] = [
  ["film", 6.9, 2.9], ["film", 13.3, 3.6], ["film", 19, 2.1], ["film", 23.4, 3], // the edge, the leap, the wall, the couloir
  ["a", 12.8, 4.2], ["b", 6.6, 3.3], ["a", 47.3, 3.5], // gates: by the rock, over the forest, off the second cliff
  ["film", 71.4, 2.8], ["film", 86.2, 2.8], ["film", 94.6, 5.8], // the valley, the parachute, the meadow
];
const start = (n: number) => CUTS.slice(0, n).reduce((t, c) => t + c[2], 0);
const total = start(CUTS.length), END = 4.2; // seconds the name stands
const WORDS: [text: string, from: number, to: number][] = [[SAY.real, 0.3, 2.8], [SAY.air, start(2) + 0.2, start(4) - 0.2], [SAY.you, start(4) + 0.2, start(5) - 0.4]];

const dir = mkdtempSync(join(tmpdir(), "clip-"));
mkdirSync("out", { recursive: true });
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"] });

// words, each a picture of its own
const u = Math.min(w, h * 1.2) / 100, card = await b.newPage({ viewport: { width: w, height: h } });
const paint = async (name: string, html: string) => {
  await card.setContent(`<meta charset="utf-8"><style>body{margin:0;height:100vh;color:#fff;font-family:"Avenir Next Condensed","Avenir Next",sans-serif;font-weight:700;letter-spacing:-.01em}
    .top{padding:${u * 5}px ${u * 5.5}px ${u * 14}px;font-size:${u * 7.2}px;line-height:1.08;text-wrap:balance;background:linear-gradient(#0009,#0000)}
    .end{height:100%;box-sizing:border-box;padding:${u * 6}px ${u * 5.5}px;display:flex;flex-direction:column;justify-content:end;background:linear-gradient(#0000 45%,#000c)}
    .end b{display:block;font-size:${u * 19}px;line-height:.95;letter-spacing:-.035em}.end span{display:block;font-size:${u * 4.8}px;margin-top:${u * 1.6}px}</style>${html}`);
  await card.screenshot({ path: join(dir, name), omitBackground: true });
};
for (const [i, [text]] of WORDS.entries()) await paint(`w${i}.png`, `<div class="top">${text}</div>`);
await paint("end.png", `<div class="end"><b>Skyfall</b><span>${SAY.where}</span><span>skyfall-wingsuit.vercel.app</span></div>`);
await card.close();

// pages: the film, and one for each cliff that waits to be moved on by hand
const page = async (q: string, options = {}) => {
  const p = await b.newPage(options);
  p.on("pageerror", (e) => console.log("page error:", e.message));
  await p.addInitScript(`globalThis.__name = (f) => f; localStorage.setItem("view", "Chase");
    { const now = performance.now.bind(performance), raf = requestAnimationFrame.bind(window); let held = 0, asked = [];
      performance.now = () => held || now(); window.requestAnimationFrame = (f) => held ? asked.push(f) : raf(f);
      window.hold = () => { held = now(); }; window.step = (ms) => { held += ms; const all = asked; asked = []; for (const f of all) f(held); }; }`);
  await p.goto(`${root}/?level=high&lang=${lang}&${q}`);
  await p.waitForFunction(() => ("skyfall" in window && (location.search.includes("bare") || !document.getElementById("menu")!.hidden)) || "skyfallError" in window, null, { timeout: 60000 });
  const broken = await p.evaluate(() => (window as any).skyfallError);
  if (broken) throw new Error(broken);
  return p;
};
const flight = async (id: "a" | "b") => {
  const f = id === "a" ? full() : full(world(ROUTES.b)), to = f.terrain.route.target;
  const flown = fly(f.player(), ringer(new Course(gatesOf(f.film, f.terrain, f.solids)), to, heightAt(f.terrain, ...to)), 1);
  const p = await page(`route=${id}&run=${encodeURIComponent(write(flown.run))}`, { viewport: { width: Math.round(w / 1.5), height: Math.round(h / 1.5) }, deviceScaleFactor: 1.5 });
  await p.waitForTimeout(400);
  await p.evaluate(() => { document.getElementById("sent")!.click(); (window as any).hold(); });
  await p.waitForTimeout(100);
  return p;
};
const pages: Record<From, Page> = { film: await page(`bare&full&size=${size}`), a: await flight("a"), b: await flight("b") };

interface Step { s: any; near: number; rate: number; cut: number; t: number; rock: unknown }
const steps: Step[] = [], events: unknown[] = [];
const shoot: Record<"film" | "play", (p: Page, t: number) => Promise<{ jpg: Buffer; s: any; near: number; rate: number; rock: unknown; events: unknown }>> = {
  film: async (p, t) => {
    const r = await p.evaluate(([t, k]) => {
      const d = (window as any).skyfall.seek(t, 0, k);
      return { jpg: (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/jpeg", 0.95), s: d.s, near: d.near, rate: d.rate, events: d.events, rock: null };
    }, [t, samples] as const);
    return { ...r, jpg: Buffer.from(r.jpg.split(",")[1]!, "base64") };
  },
  play: async (p, t) => {
    const r = await p.evaluate(async (t) => {
      const { sampleFlight } = await import("/src/film/director.ts" as string);
      const x = window as any, me = x.skyfall.player, view = document.getElementById("view") as HTMLCanvasElement;
      // always a sixtieth: longer steps look like late frames, and the game gives up pixels for those
      do x.step(1000 / 60); while (me.clock < t - 1e-4);
      // the canvas is only sure to hold its picture until this task ends: a copy stands in for it under the figures
      const copy = (document.getElementById("copy") ?? view.parentElement!.insertBefore(Object.assign(new Image(), { id: "copy" }), view.nextSibling)) as HTMLImageElement;
      copy.style.cssText = "position:fixed;inset:0;width:100%;height:100%";
      copy.src = view.toDataURL("image/jpeg", 0.97);
      await copy.decode();
      return { s: sampleFlight(me.flight, me.clock), near: 7, rate: 1, events: me.flight.events, rock: { close: me.near.at(me.flight, me.clock), passes: me.near.passes(me.flight) } };
    }, t);
    return { ...r, jpg: await p.screenshot({ type: "jpeg", quality: 95 }) };
  },
};

const pic = (f: string) => ["-loop", "1", "-r", String(fps), "-i", join(dir, f)];
const shown = [...WORDS.map(([, from, to]) => [from, to] as const), [total - END, total + 1] as const];
const mute = join(dir, "mute.mp4");
const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-r", String(fps), "-i", "-", ...WORDS.flatMap((_, i) => pic(`w${i}.png`)), ...pic("end.png"),
  "-filter_complex", shown.map(([from, to], i) => `[${i + 1}]format=rgba,fade=in:st=${from}:d=0.3:alpha=1,fade=out:st=${to - 0.3}:d=0.3:alpha=1[t${i}];[${i ? `v${i}` : "0"}][t${i}]overlay=shortest=1:enable='between(t,${from},${to})'[v${i + 1}]`).join(";")
    // the pictures use all 256 steps, players of posts expect fewer
    + `;[v${shown.length}]fade=out:st=${total - 0.35}:d=0.35,scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p`,
  "-c:v", "libx264", "-crf", "19", "-maxrate", "20M", "-bufsize", "40M", "-preset", "slow", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", mute], { stdio: ["pipe", "inherit", "inherit"] });
for (const [cut, [of, from, dur]] of CUTS.entries()) {
  for (let i = 0; i < Math.round(dur * fps); i++) {
    const r = await shoot[of === "film" ? "film" : "play"](pages[of], from + i / fps);
    events[cut] ??= r.events;
    steps.push({ s: r.s, near: r.near, rate: r.rate, rock: r.rock, cut, t: start(cut) + i / fps });
    if (!ff.stdin.write(r.jpg)) await once(ff.stdin, "drain");
  }
  console.log(`cut ${cut + 1} of ${CUTS.length}`);
}
ff.stdin.end();
await once(ff, "close");

// the sound of the same instants, as hear.ts does it
const p = await b.newPage();
await p.addInitScript("globalThis.__name = (f) => f"); // tsx wraps named functions
await p.route(`${root}/hear`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
await p.goto(`${root}/hear`);
const pcm = await p.evaluate(async ({ steps, events, total }) => {
  const rate = 48000, ctx = new OfflineAudioContext(2, Math.ceil(total * rate), rate);
  (window as { AudioContext: unknown }).AudioContext = function () { return ctx; };
  const { Sound } = await import("/src/audio/sound.ts" as string);
  const sound = new Sound({ events: events[0] });
  let last = -1;
  for (const x of steps) {
    if (x.t - last < 0.0199 && last >= 0) continue;
    last = x.t;
    const run = () => { sound.f = { events: events[x.cut] }; sound.update(x.s, x.t, x.cut, x.rate, x.near, x.t < total - 0.8, x.rock); };
    if (x.t) void ctx.suspend(x.t).then(() => (run(), ctx.resume()));
    else run();
  }
  const r = await ctx.startRendering(), [l, q] = [r.getChannelData(0), r.getChannelData(1)], o = new Int16Array(l.length * 2);
  for (let i = 0; i < l.length; i++) (o[i * 2] = Math.max(-1, Math.min(1, l[i]!)) * 32767), (o[i * 2 + 1] = Math.max(-1, Math.min(1, q[i]!)) * 32767);
  let bin = "";
  const bytes = new Uint8Array(o.buffer);
  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(bin);
}, { steps, events, total });
writeFileSync(join(dir, "sound.pcm"), Buffer.from(pcm, "base64"));
const mux = spawn("ffmpeg", ["-y", "-loglevel", "error", "-i", mute, "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", join(dir, "sound.pcm"), "-c:v", "copy", "-af", `loudnorm=I=-16:TP=-1.5,afade=out:st=${total - 0.8}:d=0.8`, "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", out], { stdio: "inherit" });
await once(mux, "close");
console.log("wrote", out, `${total.toFixed(1)} s, ${steps.length} pictures`);
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 5000))]);
process.exit();
