// The short video for posts, with its sound: tsx scripts/clip.ts [out.mp4] [--size 1920x1080] [--fps 60] [--samples 8]
// PORT is a build (pictures), DEV a dev server (it hands out the sound's source). ADDRESS stands under the name at the end.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
const a = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = a.indexOf("--" + k); return i < 0 ? d : a.splice(i, 2)[1]!; };
const size = opt("size", "1920x1080"), fps = Number(opt("fps", "60")), samples = Number(opt("samples", "8"));
const out = a[0] ?? "out/clip.mp4";
const [w, h] = size.split("x").map(Number) as [number, number];
/** [camera, from, seconds]. Camera 0 is the film, by its own clock; 1 hangs behind the pilot, by the flight's. */
const CUTS: [mode: number, from: number, dur: number][] = [
  [0, 6.7, 3.6], [0, 13.2, 4.3], [0, 22.6, 5.8], // the edge, the leap, down the couloir
  [1, 58.5, 6.5], [0, 77.6, 6.2], [0, 90.6, 4.4], [0, 95.7, 8.2], // the valley, the parachute, the meadow
];
const total = CUTS.reduce((n, c) => n + c[2], 0);
const END = 2.6; // seconds the name stands
mkdirSync("out/clip", { recursive: true });

const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
await p.goto(`http://localhost:${process.env.PORT ?? 4195}/?bare&full&level=high&size=${size}`);
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const broken = await p.evaluate(() => (window as any).skyfallError);
if (broken) { console.error(broken); await b.close(); process.exit(1); }

const card = await b.newPage({ viewport: { width: w, height: h } });
await card.setContent(`<style>body{margin:0;height:100vh;display:grid;place-content:center start;padding:0 0 ${h * 0.12}px ${w * 0.06}px;box-sizing:border-box;color:#f4f1ea;font-family:"Avenir Next Condensed","Avenir Next",sans-serif;text-shadow:0 ${h / 400}px ${h / 40}px #0009}
b{font-size:${h * 0.24}px;line-height:.95;letter-spacing:-.035em}span{font-size:${h * 0.045}px;font-weight:600;margin-top:${h * 0.03}px}</style><b>Skyfall</b><span>${process.env.ADDRESS ?? "Fly it in your browser"}</span>`);
await card.screenshot({ path: "out/clip/name.png", omitBackground: true });

const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-r", String(fps), "-i", "-", "-loop", "1", "-r", String(fps), "-i", "out/clip/name.png",
  "-filter_complex", `[1]format=rgba,fade=in:st=${total - END}:d=0.5:alpha=1[n];[0][n]overlay=shortest=1:enable='gte(t,${total - END})',fade=out:st=${total - 0.35}:d=0.35,scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p`, // the pictures use all 256 steps, players of posts expect fewer
  "-c:v", "libx264", "-crf", "19", "-maxrate", "20M", "-bufsize", "40M", "-preset", "slow", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "out/clip/mute.mp4"], { stdio: ["pipe", "inherit", "inherit"] });
const steps: { s: unknown; near: number; rate: number; cut: number; t: number }[] = [];
let events: unknown, n = 0, t0 = 0;
for (const [cut, [mode, from, dur]] of CUTS.entries()) {
  for (let i = 0; i < Math.round(dur * fps); i++, n++) {
    const r = await p.evaluate(([t, m, k]) => {
      const d = (window as any).skyfall.seek(t, m, k);
      return { jpg: (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/jpeg", 0.95), s: d.s, near: d.near, rate: d.rate, events: d.events };
    }, [from + i / fps, mode, samples] as const);
    events ??= r.events;
    steps.push({ s: r.s, near: r.near, rate: r.rate, cut, t: t0 + i / fps });
    if (!ff.stdin.write(Buffer.from(r.jpg.split(",")[1]!, "base64"))) await once(ff.stdin, "drain");
  }
  t0 += dur;
  console.log(`cut ${cut + 1} of ${CUTS.length}`);
}
ff.stdin.end();
await once(ff, "close");

// the sound of the same instants, as hear.ts does it
const root = `http://localhost:${process.env.DEV ?? 4181}`;
await p.route(`${root}/hear`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
await p.goto(`${root}/hear`);
await p.evaluate("globalThis.__name = (f) => f"); // tsx wraps named functions
const pcm = await p.evaluate(async ({ steps, events, total }) => {
  const rate = 48000, ctx = new OfflineAudioContext(2, Math.ceil(total * rate), rate);
  (window as { AudioContext: unknown }).AudioContext = function () { return ctx; };
  const { Sound } = await import("/src/audio/sound.ts" as string);
  const sound = new Sound({ events });
  let last = -1;
  for (const x of steps) {
    if (x.t - last < 0.0199 && last >= 0) continue;
    last = x.t;
    const run = () => sound.update(x.s, x.t, x.cut, x.rate, x.near, x.t < total - 0.8);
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
await b.close();
writeFileSync("out/clip/sound.pcm", Buffer.from(pcm, "base64"));
const mux = spawn("ffmpeg", ["-y", "-loglevel", "error", "-i", "out/clip/mute.mp4", "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "out/clip/sound.pcm", "-c:v", "copy", "-af", `loudnorm=I=-16:TP=-1.5,afade=out:st=${total - 0.8}:d=0.8`, "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", out], { stdio: "inherit" });
await once(mux, "close");
console.log("wrote", out, `${total.toFixed(1)} s, ${n} pictures`);
