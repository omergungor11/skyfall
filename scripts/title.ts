// Writes public/title.webp, the menu's first view that stands in while the mountain loads: PORT=... pnpm exec tsx scripts/title.ts
// Run it again when that view has changed enough for the change-over to show.
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&level=high&size=2064x864`); // as wide as the film: no bars in it
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const url = await p.evaluate(() => {
  (window as any).skyfall.waver(1.7, 0, 8); // without grain, which costs most of the bytes
  return (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/webp", 0.72);
});
const file = Buffer.from(url.split(",")[1]!, "base64");
writeFileSync(new URL("../public/title.webp", import.meta.url), file);
console.log((file.length / 1e3).toFixed(0), "KB");
await b.close();
