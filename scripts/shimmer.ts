// How much a picture boils: tsx scripts/shimmer.ts [film seconds...]
// Time stands still and the camera wavers by less than a pixel. A perfect picture would hardly change.
// The figure is the mean over all pixels of the brightness' standard deviation, in 8-bit levels.
// It measures the live path (Q="&taa=0": without TAA). The camera does move, so even a perfect picture scores:
// FLOOR=16 draws each frame on its own from 16 shifted samples and shows that score.
import { chromium } from "playwright";
const t = process.argv.slice(2).map(Number);
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=1600x900` + (process.env.Q ?? ""));
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
for (const s of t.length ? t : [8.5, 24, 46, 66, 97, 104])
  console.log(String(s).padStart(5), (await p.evaluate(([x, samples]) => {
    const k = (window as any).skyfall, v = document.getElementById("view") as HTMLCanvasElement;
    const c = new OffscreenCanvas(v.width, v.height).getContext("2d", { willReadFrequently: true })!;
    const n = v.width * v.height, a = new Float32Array(n), q = new Float32Array(n), N = 24;
    for (let i = -16; i < N; i++) { // the first ones let a temporal filter settle
      k.waver(x, i + 16, samples);
      if (i < 0) continue;
      c.drawImage(v, 0, 0);
      const d = c.getImageData(0, 0, v.width, v.height).data;
      for (let j = 0; j < n; j++) { const l = d[j * 4]! * 0.299 + d[j * 4 + 1]! * 0.587 + d[j * 4 + 2]! * 0.114; a[j]! += l; q[j]! += l * l; }
    }
    let sum = 0;
    for (let j = 0; j < n; j++) sum += Math.sqrt(Math.max(0, q[j]! / N - (a[j]! / N) ** 2));
    return sum / n;
  }, [s, Number(process.env.FLOOR ?? 0)] as const)).toFixed(3));
await b.close();
