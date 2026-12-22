// Contact sheet of the pilot from all round: tsx scripts/look.ts [--out name] [--size 1000x640] t,yaw,pitch,dist[,lift] ...
// lift: how far above the pilot to aim under an open parachute; 3 shows the wing too, 0 the pilot alone
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
const args = process.argv.slice(2);
const oi = args.indexOf("--out");
const out = "out/" + (oi >= 0 ? args.splice(oi, 2)[1]! : "look");
const zi = args.indexOf("--size");
const size = zi >= 0 ? args.splice(zi, 2)[1]! : "1000x640";
const [width, height] = size.split("x").map(Number) as [number, number];
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width, height } });
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=${size}`);
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const broken = await p.evaluate(() => (window as any).skyfallError);
if (broken) { console.error(broken); await b.close(); process.exit(1); }
for (const [i, a] of args.entries()) {
  await p.evaluate((q) => (window as any).skyfall.look(...q), a.split(",").map(Number));
  await p.screenshot({ path: `${out}/${String(i).padStart(2, "0")}.jpg`, type: "jpeg", quality: 92 });
}
await b.close();
