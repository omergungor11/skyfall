// The moving picture at the top of the README: tsx scripts/hero.ts [out.webp] [--quality 55]. Needs the dev server and img2webp.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
const a = process.argv.slice(2);
const qi = a.indexOf("--quality");
const quality = qi < 0 ? "55" : a.splice(qi, 2)[1]!;
const out = a[0] ?? "docs/hero.webp", FPS = 15;
/** [film second, seconds]: the leap, the wall, the couloir, face to face, the valley, the parachute, the meadow */
const CUTS = [[14, 1.7], [19, 1.4], [24.2, 1.9], [51.4, 1.7], [71.6, 1.6], [86.4, 1.5], [96.6, 1.9]] as const;
const dir = mkdtempSync(join(tmpdir(), "hero-"));
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage();
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&full&level=high&size=840x378`);
await p.waitForFunction(() => "skyfall" in window, null, { timeout: 60000 });
const files: string[] = [];
for (const [from, dur] of CUTS)
  for (let i = 0; i < Math.round(dur * FPS); i++) {
    const url = await p.evaluate((t) => { (window as any).skyfall.seek(t, 0, 8); return (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/png"); }, from + i / FPS);
    const f = join(dir, `${String(files.length).padStart(4, "0")}.png`);
    writeFileSync(f, Buffer.from(url.split(",")[1]!, "base64"));
    files.push(f);
  }
execFileSync("img2webp", ["-loop", "0", "-d", String(Math.round(1000 / FPS)), "-lossy", "-q", quality, "-m", "6", ...files, "-o", out]);
console.log("wrote", out, files.length, "pictures from", dir);
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 5000))]);
process.exit();
