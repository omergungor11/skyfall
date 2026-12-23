// Writes public/card.jpg, the picture under a link to the game: PORT=... tsx scripts/card.ts
import { chromium } from "playwright";
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&level=high&size=2400x1004`); // the film's own shape: no bars
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const url = await p.evaluate(() => ((window as any).skyfall.seek(7.4, 0, 8), (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/png")));
await p.setContent(`<style>body{margin:0;height:630px;background:url(${url}) 46% 50%/auto 630px}b{position:absolute;right:56px;top:44px;font:700 170px/.9 "Avenir Next Condensed","Avenir Next",sans-serif;letter-spacing:-.035em;color:#f4f1ea;text-shadow:0 3px 30px #000a}</style><b>Skyfall</b>`);
await p.waitForTimeout(300);
await p.screenshot({ path: "public/card.jpg", type: "jpeg", quality: 88 });
await b.close();
