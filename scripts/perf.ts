// Frame cost at the size people actually watch: tsx scripts/perf.ts [film seconds...]
// Reports the best of many short runs: other work on the machine can only add time.
import { chromium } from "playwright";
const t = process.argv.slice(2).map(Number);
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=2160x1215` + (process.env.Q ?? ""));
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const broken = await p.evaluate(() => (window as any).skyfallError);
if (broken) { console.error(broken); await b.close(); process.exit(1); }
for (const s of t.length ? t : [8.5, 25, 46, 61, 81, 99])
  console.log(s, (await p.evaluate((x) => { const k = (window as any).skyfall; k.seek(x); k.gpu(5); let m = 1e9; for (let i = 0; i < 24; i++) m = Math.min(m, k.gpu(2)); return m; }, s)).toFixed(1), "ms");
await b.close();
