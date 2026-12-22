// Plays the real page for a few seconds: console errors, frame rate, UI.
import { chromium } from "playwright";
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const p = await b.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1.5 });
p.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log(m.type(), m.text()));
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.addInitScript("window.__name = (f) => f"); // tsx leaves this helper in evaluated code
await p.goto("http://localhost:4181/");
await p.waitForSelector("#play:not([hidden])", { timeout: 60000 });
await p.waitForTimeout(400);
await p.screenshot({ path: "out/title.png" });
await p.click("#play");
for (const at of [0.02, 0.35, 0.95]) {
  await p.evaluate((v) => { const s = document.getElementById("seek") as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event("input")); }, at);
  const fps = await p.evaluate(() => new Promise<number>((ok) => { let n = 0; const t = performance.now(); const f = () => { n++; const e = performance.now() - t; if (e > 3000) ok((n * 1000) / e); else requestAnimationFrame(f); }; f(); }));
  console.log("at", at, "fps", fps.toFixed(0), "canvas", await p.evaluate(() => { const c = document.querySelector("canvas")!; return c.width + "x" + c.height; }));
}
await p.evaluate(() => { const s = document.getElementById("seek") as HTMLInputElement; s.value = "0.4"; s.dispatchEvent(new Event("input")); });
await p.keyboard.press("d");
await p.mouse.move(500, 500);
await p.waitForTimeout(500);
await p.screenshot({ path: "out/hud.png" });
for (const m of ["Chase", "Helmet", "Orbit", "Film"]) { await p.keyboard.press("c"); await p.waitForTimeout(250); console.log(m, await p.textContent("#cam")); await p.screenshot({ path: `out/mode-${m}.png` }); }
await b.close();
