// The same instant must give the same pixels, whatever was drawn before it. Q="&level=low" asks for a level.
import { createHash } from "node:crypto";
import { chromium } from "playwright";
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=960x540` + (process.env.Q ?? ""));
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const grab = async (t: number) => {
  await p.evaluate((x) => (window as any).skyfall.seek(x), t);
  return createHash("sha1").update(await p.screenshot({ type: "png" })).digest("hex");
};
const T = [8.5, 30, 51, 81, 104];
const a: string[] = [];
for (const t of T) a.push(await grab(t));
let bad = 0;
for (const t of [...T].reverse()) if ((await grab(t)) !== a[T.indexOf(t)]) (bad++, console.log("differs at", t));
console.log(bad ? "NOT pure" : "pure");
await b.close();
process.exit(bad ? 1 : 0);
