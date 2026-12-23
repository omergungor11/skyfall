// Stills from the running page: tsx scripts/shots.ts [film seconds...] [--set] [--size 1280x720]
// --set: the twelve that every change to the picture is judged by
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
const args = process.argv.slice(2);
const set = args.indexOf("--set");
if (set >= 0) args.splice(set, 1, ..."7 12 18 24 32 46 50 66 76 92 97 104".split(" "));
const si = args.indexOf("--size");
const size = si >= 0 ? args.splice(si, 2)[1]! : "1280x720";
const mi = args.indexOf("--mode");
const mode = mi >= 0 ? Number(args.splice(mi, 2)[1]) : 0;
const oi = args.indexOf("--out");
const out = "out/" + (oi >= 0 ? args.splice(oi, 2)[1]! : "shots");
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on("console", (m) => m.type() === "error" && console.log("page:", m.text()));
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=${size}` + (process.env.Q ?? ""));
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
const broken = await p.evaluate(() => (window as any).skyfallError);
if (broken) { console.error(broken); await b.close(); process.exit(1); }
const info = await p.evaluate(() => {
  const s = (window as any).skyfall;
  return { length: s.length, shots: s.shots, trees: s.trees };
});
let times = args.map(Number);
if (!times.length) {
  let t = 0;
  for (const s of info.shots) { times.push(t + s.dur * 0.5); t += s.dur; }
}
console.log("film", info.length.toFixed(1), "s, trees", info.trees);
mkdirSync(out, { recursive: true });
for (const t of times) {
  const url = await p.evaluate(([t, m]) => { (window as any).skyfall.seek(t, m); return (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/jpeg", 0.9); }, [t, mode] as const);
  writeFileSync(`${out}/${t.toFixed(1).padStart(5, "0")}.jpg`, Buffer.from(url.split(",")[1]!, "base64"));
}
console.log("ms/frame", (await p.evaluate(() => (window as any).skyfall.gpu(20))).toFixed(1), "gpu", await p.evaluate(() => { const g = document.createElement("canvas").getContext("webgl2")!; const e = g.getExtension("WEBGL_debug_renderer_info"); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?"; }));
await b.close();
