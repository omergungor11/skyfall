import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright";
import { world } from "../test/world";
import { skim } from "../test/skim";
import { bounds, parseShapes, placeCrags } from "../src/scene/crags";
import { simulate } from "../src/physics/flight";
import { sampleFlight } from "../src/film/director";
import { Player } from "../src/play/player";

// The sound of a scripted low flight, rendered faster than it plays: a WAV with the mountain and one without,
// and the level of each second. PORT=4193 tsx scripts/hear.ts [seconds]
const seconds = Number(process.argv[2] ?? 48);
const terrain = world();
const shapes = parseShapes(new Uint8Array(gunzipSync(readFileSync("public/world/crags.bin"))));
const boxes = placeCrags(terrain, simulate(terrain), shapes).map((k) => ({ k, b: bounds(k, shapes[k.shape]!) }));
const { p } = skim(terrain, 3, 0, seconds, new Player(terrain, boxes));
const steps = Array.from({ length: Math.floor((seconds - 1) * 50) }, (_, i) => {
  const t = 1 + i / 50;
  return { s: sampleFlight(p.flight, t), close: p.near.at(p.flight, t) };
});
const data = { steps, passes: p.near.passes(p.flight), events: p.flight.events };

const browser = await chromium.launch();
const page = await browser.newPage();
const root = `http://localhost:${process.env.PORT ?? 4181}`;
await page.route(`${root}/hear`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html>" })); // the game itself would reload under us
await page.goto(`${root}/hear`);
await page.evaluate("globalThis.__name = (f) => f"); // tsx wraps named functions
const hear = (rock: boolean) => page.evaluate(async ({ data, rock }) => {
  const rate = 44100;
  const ctx = new OfflineAudioContext(2, (data.steps.length / 50) * rate, rate);
  (window as { AudioContext: unknown }).AudioContext = function () { return ctx; };
  // the same noise both times
  let seed = 7;
  Math.random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const url = "/src/audio/sound.ts";
  const { Sound } = await import(url);
  const sound = new Sound({ events: data.events });
  for (const [i, x] of data.steps.entries()) {
    const run = () => sound.update(x.s, x.s.t, 0, 1, 4, true, rock ? { close: x.close, passes: data.passes } : null);
    if (i) void ctx.suspend(i / 50).then(() => (run(), ctx.resume()));
    else run();
  }
  const b = await ctx.startRendering();
  const [l, r] = [b.getChannelData(0), b.getChannelData(1)];
  let peak = 0;
  let late = 0;
  const pcm = new Int16Array(l.length * 2);
  const secs: number[][] = [];
  for (let i = 0; i < l.length; i++) {
    peak = Math.max(peak, Math.abs(l[i]!), Math.abs(r[i]!));
    if (i > rate * 9) late = Math.max(late, Math.abs(l[i]!), Math.abs(r[i]!));
    pcm[i * 2] = Math.max(-1, Math.min(1, l[i]!)) * 32767;
    pcm[i * 2 + 1] = Math.max(-1, Math.min(1, r[i]!)) * 32767;
    const k = (secs[Math.floor((i / rate) * 2)] ??= [0, 0, 0]);
    k[0]! += l[i]! ** 2 / (rate / 2);
    k[1]! += r[i]! ** 2 / (rate / 2);
    if (i) k[2]! += ((l[i]! + r[i]! - l[i - 1]! - r[i - 1]!) / 2) ** 2 / (rate / 2); // the bright end
  }
  let bin = "";
  const bytes = new Uint8Array(pcm.buffer);
  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { peak, late, secs, pcm: btoa(bin) };
}, { data, rock });

mkdirSync("out/final", { recursive: true });
const db = (x: number) => (10 * Math.log10(x + 1e-9)).toFixed(1).padStart(6);
const out: Awaited<ReturnType<typeof hear>>[] = [];
for (const [name, rock] of [["without", false], ["with", true]] as const) {
  const r = await hear(rock);
  const pcm = Buffer.from(r.pcm, "base64");
  const h = Buffer.alloc(44);
  h.write("RIFF"); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(44100, 24); h.writeUInt32LE(44100 * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  writeFileSync(`out/final/sound-${name}.wav`, Buffer.concat([h, pcm]));
  console.log(name, "peak", r.peak.toFixed(3), "after the exit", r.late.toFixed(3));
  out.push(r);
}
await browser.close();
console.log("passes", data.passes.map((x) => `${x.t.toFixed(1)}s ${x.side > 0.15 ? "right" : x.side < -0.15 ? "left" : "below"} ${x.strength.toFixed(2)}`).join(", "));
const mean = (name: string, pick: (c: { grip: number; relief: number; side: number; wall: number }) => boolean) => {
  const is = out[1]!.secs.map((_, i) => i).filter((i) => i > 16 && pick(data.steps[Math.min(data.steps.length - 1, i * 25 + 12)]!.close));
  const m = (o: number, k: number[]) => is.reduce((a, i) => a + k.reduce((x, j) => x + out[o]!.secs[i]![j]!, 0) / k.length, 0) / is.length;
  console.log(name.padEnd(12), `${is.length / 2} s`, "level", db(m(0, [0, 1])), "->", db(m(1, [0, 1])), " bright", db(m(0, [2])), "->", db(m(1, [2])));
};
mean("grip > 0.8", (c) => c.grip > 0.8);
mean("grip < 0.2", (c) => c.grip < 0.2 && c.relief < 0.2);
mean("relief > .35", (c) => c.relief > 0.35 && c.grip < 0.6);
if (process.argv[3]) console.log("  t   dist grip relief | level without, with, | bright without, with | right minus left");
if (process.argv[3]) for (let i = 0; i < out[1]!.secs.length; i++) {
  const [a, b] = [out[0]!.secs[i]!, out[1]!.secs[i]!];
  const c = data.steps[Math.min(data.steps.length - 1, i * 25 + 12)]!.close;
  console.log((1 + i / 2).toFixed(1).padStart(5), c.dist.toFixed(0).padStart(5), c.grip.toFixed(2), c.relief.toFixed(2), "|", db((a[0]! + a[1]!) / 2), db((b[0]! + b[1]!) / 2), "|", db(a[2]!), db(b[2]!), "|", (Number(db(b[1]!)) - Number(db(b[0]!))).toFixed(1));
}
