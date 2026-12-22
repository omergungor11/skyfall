// Stills from a flight flown by script, in the player's cameras: tsx scripts/hands.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on("pageerror", (e) => console.log("page error:", e.message));
p.on("console", (m) => m.type() === "error" && console.log("page:", m.text()));
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=1280x720`);
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
mkdirSync("out/hands", { recursive: true });
let n = 0;
const shot = async (o: object) => {
  const [url, state] = await p.evaluate((q) => {
    const r = (window as any).skyfall.fly(q);
    return [(document.getElementById("view") as HTMLCanvasElement).toDataURL("image/jpeg", 0.9), JSON.stringify(r)];
  }, o);
  writeFileSync(`out/hands/${String(n++).padStart(2, "0")}.jpg`, Buffer.from(url!.split(",")[1]!, "base64"));
  return state;
};
const both = async (o: object) => (await shot({ ...o, view: "Helmet" }), shot({ view: "Chase" }));
await both({ restart: true, for: 1 });
await both({ press: true, for: 0.95 });
await both({ for: 1.5 });
await both({ for: 9 });
await both({ for: 25 });
await shot({ for: 1.2, press: true, view: "Chase" });
await shot({ for: 1.6, view: "Chase" });
await both({ for: 5 });
await both({ for: 3, turn: 1 });
console.log(n, "stills,", await shot({ view: "Free" }));
await b.close();
