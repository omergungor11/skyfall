// A low flight in the player's cameras, the same keys every time: tsx scripts/skim.ts [name] [--from 24] [--to 28] [--every 0.2] [--want 3] [--side 0]
// Writes out/skim/<name>-<view>.jpg, a sheet of frames, or with --video 1 a 30 fps film of it. PORT picks the running copy, so two versions compare.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { world } from "../test/world";
import { skim, START } from "../test/skim";
const a = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = a.indexOf("--" + k); return i < 0 ? d : a.splice(i, 2)[1]!; };
const [from, to, every, want, side, cols] = [["from", "24"], ["to", "28"], ["every", "0.2"], ["want", "3"], ["side", "0"], ["cols", "4"]].map(([k, d]) => Number(opt(k!, d!))) as [number, number, number, number, number, number];
const video = opt("video", "");
const [w, h] = opt("size", "1280x720").split("x").map(Number) as [number, number];
const views = opt("views", "Chase,Helmet").split(",");
const name = a[0] ?? "skim";
const { moves } = skim(world(), want, side, to + 0.2);
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on("pageerror", (e) => console.log("page error:", e.message));
p.on("console", (m) => m.type() === "error" && console.log("page:", m.text()));
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&size=${w}x${h}${process.env.Q ?? ""}`);
await p.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 60000 });
for (const view of views) {
  const dir = `out/skim/${name}-${view}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const fly = (o: object) => p.evaluate((q) => JSON.stringify((window as any).skyfall.fly(q)), o);
  await fly({ restart: true, view, for: START });
  let n = 0;
  let t = 1;
  let first = true;
  for (const m of moves) {
    // a tenth of a second per decision; thirds of it when every frame of a film is wanted
    for (let i = 0; i < 3; i++) {
      const blind = t < from - 0.5; // too early to matter for what is kept
      await fly({ ...m, press: first, blind, for: 1 / 30 });
      first = false;
      t += 1 / 30;
      if (t < from || t > to + 1e-6 || (!video && t < from + n * every - 1e-6)) continue;
      const url = await p.evaluate(() => (document.getElementById("view") as HTMLCanvasElement).toDataURL("image/jpeg", 0.93));
      writeFileSync(`${dir}/${String(n++).padStart(4, "0")}.jpg`, Buffer.from(url.split(",")[1]!, "base64"));
    }
  }
  const out = `out/skim/${name}-${view}.${video ? "mp4" : "jpg"}`;
  const how = video ? ["-c:v", "libx264", "-crf", "22", "-pix_fmt", "yuv420p", "-movflags", "+faststart"] : ["-vf", `scale=${w / 2}:-1,tile=${cols}x${Math.ceil(n / cols)}:padding=4`, "-frames:v", "1", "-q:v", "3"];
  spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "30", "-i", `${dir}/%04d.jpg`, ...how, out], { stdio: "inherit" });
  console.log(n, "frames:", out, await fly({}));
}
await b.close();
