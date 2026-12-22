// Frame-exact film render: tsx scripts/render.ts [out.mp4] [--size 1920x1080] [--fps 24] [--from 0] [--to end]
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
const a = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = a.indexOf("--" + k); return i < 0 ? d : a.splice(i, 2)[1]!; };
const size = opt("size", "1920x1080");
const fps = Number(opt("fps", "24"));
const from = Number(opt("from", "0"));
const to = Number(opt("to", "1e9"));
const out = a[0] ?? "out/skyfall.mp4";
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=${size}`);
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const broken = await p.evaluate(() => (window as any).skyfallError);
if (broken) { console.error(broken); await b.close(); process.exit(1); }
const len = Math.min(to, await p.evaluate(() => (window as any).skyfall.length));
const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-r", String(fps), "-i", "-", "-c:v", "libx264", "-crf", "25", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
const n = Math.floor((len - from) * fps);
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  const url = await p.evaluate((t) => { (window as any).skyfall.seek(t, 0, 8); return (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/jpeg", 0.95); }, from + i / fps);
  if (!ff.stdin.write(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"))) await once(ff.stdin, "drain");
  if (i % 240 === 0) console.log(`${i}/${n} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
ff.stdin.end();
await once(ff, "close");
await b.close();
console.log("wrote", out);
