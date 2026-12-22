// Frame cost at the size people actually watch: tsx scripts/perf.ts [film seconds...]
import { chromium } from "playwright";
const t = process.argv.slice(2).map(Number);
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.goto("http://localhost:4181/?bare&size=2160x1215" + (process.env.Q ?? ""));
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const broken = await p.evaluate(() => (window as any).skyfallError);
if (broken) { console.error(broken); await b.close(); process.exit(1); }
for (const s of t.length ? t : [8.5, 25, 46, 61, 81, 99])
  console.log(s, (await p.evaluate((x) => { const k = (window as any).skyfall; k.seek(x); k.gpu(5); return Math.min(k.gpu(15), k.gpu(15)); }, s)).toFixed(1), "ms");
await b.close();
