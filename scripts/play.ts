// Uses the real page like a person would: menu, flying with keys, cameras, crash, film. Console errors and frame rate.
import { chromium } from "playwright";
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const p = await b.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1.5 });
p.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log(m.type(), m.text()));
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.addInitScript("window.__name = (f) => f"); // tsx leaves this helper in evaluated code
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/`);
await p.waitForSelector("#menu:not([hidden])", { timeout: 60000 });
await p.waitForTimeout(400);
await p.screenshot({ path: "out/title.png" });
const fps = () => p.evaluate(() => new Promise<string>((ok) => { let n = 0; const t = performance.now(); const f = () => { n++; const e = performance.now() - t; if (e > 2000) ok(((n * 1000) / e).toFixed(0)); else requestAnimationFrame(f); }; f(); }));
const hint = () => p.textContent("#hint");

await p.click("#views label:nth-of-type(2)");
await p.click("#fly");
await p.waitForTimeout(300);
console.log("on the edge:", await hint());
await p.keyboard.press("Space");
await p.waitForTimeout(700);
await p.screenshot({ path: "out/play-jump.png" });
await p.waitForTimeout(6500);
console.log("flying:", await hint(), "| fps", await fps(), "| km/h", await p.textContent("#spd"));
await p.screenshot({ path: "out/play-fly.png" });
for (const v of ["Free", "Helmet", "Chase"]) { await p.keyboard.press("c"); await p.waitForTimeout(150); console.log("camera", v, await p.evaluate(() => localStorage.getItem("view"))); }
await p.keyboard.down("w");
await p.waitForSelector("#end:not([hidden])", { timeout: 40000 });
await p.keyboard.up("w");
console.log("end:", await p.textContent("#endh"), "/", await p.textContent("#endp"));
await p.screenshot({ path: "out/play-end.png" });
await p.keyboard.press("r");
await p.waitForTimeout(300);
console.log("again:", await hint());
await p.keyboard.press("Escape");
await p.click("#play");
for (const at of [0.02, 0.35, 0.95]) {
  await p.evaluate((v) => { const s = document.getElementById("seek") as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event("input")); }, at);
  console.log("film at", at, "fps", await fps(), await p.evaluate(() => { const c = document.querySelector("canvas")!; return c.width + "x" + c.height; }));
}
for (const m of ["Chase", "Helmet", "Orbit", "Film"]) { await p.keyboard.press("c"); await p.waitForTimeout(200); console.log(m, await p.textContent("#cam")); }
// Chrome sometimes leaves a helper behind that keeps the pipe open, and close() then waits for good
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 5000))]);
process.exit();
