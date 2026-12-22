// How far the moving picture is from a perfect one: tsx scripts/motion.ts [film seconds...]
// Consecutive film frames against 16x supersampled ones, all shown at 1600x900. QS lists the ways to draw, as "size query" split by "|";
// a smaller size is stretched to fit, as the page does when frames run late. rmse and boil (what changes from frame to frame) in 8-bit levels.
import { chromium } from "playwright";
const t = process.argv.slice(2).map(Number);
const ways = (process.env.QS ?? "1600x900|1152x648 &taa=0|1600x900 &taa=0").split("|").map((x) => x.split(" "));
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
await p.addInitScript("globalThis.__name = (f) => f");
const root = `http://localhost:${process.env.PORT ?? 4181}/`;
await p.goto(root + "README.md");
await p.evaluate(async (urls) => {
  const all = [];
  for (const u of urls) {
    const f = document.createElement("iframe");
    f.src = u;
    document.body.append(f);
    while (!(f.contentWindow as any)?.skyfall) await new Promise((r) => setTimeout(r, 100));
    all.push(f.contentWindow);
  }
  (window as any).all = all;
}, [["1600x900"], ...ways].map(([size, more]) => `${root}?bare&size=${size}${more ?? ""}`));
for (const s of t.length ? t : [8.5, 24, 46, 66, 97, 104]) {
  const r = await p.evaluate((x) => {
    const W = 1600, H = 900, n = W * H, N = 10, c = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true })!;
    const at = (i: number) => x - (N - 1 - i) / 60;
    const read = (w: any) => {
      c.drawImage(w.document.getElementById("view"), 0, 0, W, H);
      const d = c.getImageData(0, 0, W, H).data, l = new Float32Array(n);
      for (let j = 0; j < n; j++) l[j] = d[j * 4]! * 0.299 + d[j * 4 + 1]! * 0.587 + d[j * 4 + 2]! * 0.114;
      return l;
    };
    const [ref, ...rest] = (window as any).all;
    const truth = Array.from({ length: N }, (_, i) => (ref.skyfall.seek(at(i), 0, 16), read(ref)));
    return rest.map((w: any) => {
      const a = new Float32Array(n), q = new Float32Array(n);
      for (let i = -14; i < N; i++) {
        if (w.location.search.includes("taa=0")) i < 0 || w.skyfall.seek(at(i));
        else w.skyfall.live(at(i));
        if (i < 0) continue;
        const l = read(w);
        for (let j = 0; j < n; j++) { const e = l[j]! - truth[i]![j]!; a[j]! += e; q[j]! += e * e; }
      }
      let se = 0, sum = 0;
      for (let j = 0; j < n; j++) (se += q[j]!), (sum += Math.sqrt(Math.max(0, q[j]! / N - (a[j]! / N) ** 2)));
      return `rmse ${Math.sqrt(se / n / N).toFixed(2)} boil ${(sum / n).toFixed(2)}`;
    });
  }, s);
  console.log(String(s).padStart(5), ways.map((w, i) => `| ${w.join(" ")}: ${r[i]}`).join(" "));
}
await b.close();
