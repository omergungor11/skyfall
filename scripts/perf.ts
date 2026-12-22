// Frame times: tsx scripts/perf.ts [film seconds...]. PORT=4181,4182 compares two running copies, turn by turn:
// a lone number is worth little on a busy machine. Each figure is the best of many; "+" is how far the median sits above it.
import { chromium } from "playwright";
const t = process.argv.slice(2).map(Number);
const at = t.length ? t : [8.5, 24, 46, 66, 97];
const ports = (process.env.PORT ?? "4181").split(",");
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const pages = [];
for (const port of ports) {
  const p = await b.newPage();
  p.on("pageerror", (e) => console.log(port, "page error:", e.message));
  const t0 = Date.now();
  await p.goto(`http://localhost:${port}/?bare&size=${process.env.SIZE ?? "2160x1215"}` + (process.env.Q ?? ""));
  await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
  const broken = await p.evaluate(() => (window as any).skyfallError);
  if (broken) { console.error(broken); await b.close(); process.exit(1); }
  console.log(port, "ready after", Date.now() - t0, "ms");
  pages.push(p);
}
const got = pages.map(() => at.map(() => [] as number[]));
const end = Date.now() + 40000;
for (let r = 0; r < 4 || Date.now() < end; r++)
  for (const [k, s] of at.entries())
    for (const i of pages.keys())
      got[(i + r) % pages.length]![k]!.push(await pages[(i + r) % pages.length]!.evaluate((x) => { const k = (window as any).skyfall; k.seek(x); k.gpu(2); let m = 1e9; for (let i = 0; i < 6; i++) m = Math.min(m, k.gpu(2)); return m; }, s));
for (const [k, s] of at.entries())
  console.log(String(s).padStart(5), ...pages.map((_, i) => { const v = got[i]![k]!.sort((x, y) => x - y); return `| ${ports[i]} ${v[0]!.toFixed(1)} ms +${(v[v.length >> 1]! - v[0]!).toFixed(1)}`; }));
await b.close();
