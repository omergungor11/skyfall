// What the page weighs: tsx scripts/weight.ts [--mbit 50] [--query "level=low"] [--size 1920x1080]
// Bytes on the wire, time until the menu shows on a line of that speed, graphics memory by owner, draw calls a frame.
// Memory is counted from the calls that allocate it, so it is what was asked for; a driver may round up.
import { chromium } from "playwright";
const a = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = a.indexOf("--" + k); return i < 0 ? d : a.splice(i, 2)[1]!; };
const mbit = Number(opt("mbit", "50"));
const query = opt("query", "");
const [w, h] = opt("size", "1920x1080").split("x").map(Number) as [number, number];
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on("pageerror", (e) => console.log("page error:", e.message));
await p.addInitScript("globalThis.__name = (f) => f"); // tsx marks functions with it
await p.addInitScript(() => {
  const G = WebGL2RenderingContext.prototype as any;
  const live = new Map<object, { bytes: number; what: string }>();
  const bound: Record<number, object | null> = {};
  const count = { draws: 0, tris: 0 };
  const px: Record<number, number> = { 0x8c43: 4, 0x8058: 4, 0x881a: 8, 0x822e: 4, 0x8229: 1, 0x822b: 2, 0x822f: 4, 0x8cac: 4, 0x88f0: 4, 0x81a6: 4, 0x8c3a: 4, 0x822d: 2, 0x822a: 2, 0x81a5: 2, 0x8d62: 2, 0x8814: 16, 0x8230: 8, 0x8234: 2, 0x8d76: 8, 0x8d70: 16, 0x8c4c: 0.5, 0x8dbe: 1, 0x8dbb: 0.5, 0x8e8c: 1, 0x8e8d: 1, 0x9275: 0.5, 0x9273: 1 }; // the last seven are packed in blocks
  const name: Record<number, string> = { 0x8c43: "SRGB8_A8", 0x8058: "RGBA8", 0x881a: "RGBA16F", 0x822e: "R32F", 0x8229: "R8", 0x822b: "RG8", 0x822f: "RG16F", 0x8cac: "DEPTH32F", 0x822d: "R16F", 0x8234: "R16UI", 0x8c4c: "BC1", 0x8dbe: "BC5", 0x8dbb: "BC4", 0x8e8c: "BC7", 0x8e8d: "BC7", 0x9275: "ETC2", 0x9273: "EAC" };
  const wrap = (f: string, before: (self: any, x: any[]) => void) => { const o = G[f]; G[f] = function (...x: any[]) { before(this, x); return o.apply(this, x); }; };
  const set = (k: object | null | undefined, bytes: number, what: string) => k && live.set(k, { bytes, what });
  const size = (f: number) => px[f] ?? (console.log("unknown format", f.toString(16)), 4);
  wrap("bindTexture", (_, [t, o]) => (bound[t] = o));
  wrap("bindBuffer", (_, [t, o]) => (bound[t] = o));
  wrap("bindRenderbuffer", (_, [t, o]) => (bound[t] = o));
  wrap("texImage2D", (_, x) => { if (x[1] === 0) { const pic = x.length === 6; const W = pic ? x[5].width : x[3], H = pic ? x[5].height : x[4]; set(bound[x[0]], W * H * size(x[2]), `texture ${W}x${H} ${name[x[2]] ?? x[2]}`); } });
  wrap("texImage3D", (_, x) => x[1] === 0 && set(bound[x[0]], x[3] * x[4] * x[5] * size(x[2]), `texture ${x[3]}x${x[4]}x${x[5]} ${name[x[2]] ?? x[2]}`));
  wrap("texStorage2D", (_, x) => set(bound[x[0]], x[3] * x[4] * size(x[2]) * (x[1] > 1 ? 4 / 3 : 1), `texture ${x[3]}x${x[4]} ${name[x[2]] ?? x[2]}${x[1] > 1 ? " mips" : ""}`));
  wrap("texStorage3D", (_, x) => set(bound[x[0]], x[3] * x[4] * x[5] * size(x[2]) * (x[1] > 1 ? 4 / 3 : 1), `texture ${x[3]}x${x[4]}x${x[5]} ${name[x[2]] ?? x[2]}${x[1] > 1 ? " mips" : ""}`));
  wrap("compressedTexImage2D", (_, x) => { const k = bound[x[0]]; const was = k && x[1] > 0 ? (live.get(k)?.bytes ?? 0) : 0; const d = x[6]; set(k, was + (d?.byteLength ?? 0), x[1] ? live.get(k!)!.what : `texture ${x[3]}x${x[4]} compressed`); });
  wrap("generateMipmap", (_, [t]) => { const l = bound[t] && live.get(bound[t]!); if (l && !l.what.endsWith("mips")) (l.bytes *= 4 / 3), (l.what += " mips"); });
  wrap("bufferData", (_, x) => set(bound[x[0]], typeof x[1] === "number" ? x[1] : (x[1]?.byteLength ?? 0), "buffer"));
  wrap("renderbufferStorageMultisample", (_, x) => set(bound[x[0]], x[1] * x[3] * x[4] * size(x[2]), `msaa ${x[1]}x ${x[3]}x${x[4]} ${name[x[2]] ?? x[2]}`));
  for (const f of ["deleteTexture", "deleteBuffer", "deleteRenderbuffer"]) wrap(f, (_, [o]) => o && live.delete(o));
  for (const [f, n, i] of [["drawArrays", 2, -1], ["drawElements", 1, -1], ["drawArraysInstanced", 2, 3], ["drawElementsInstanced", 1, 4]] as const)
    wrap(f, (_, x) => { count.draws++; if (x[0] === 4) count.tris += (x[n] / 3) * (i < 0 ? 1 : x[i]); });
  (window as any).weight = { live: () => [...live.values()], count };
});
const c = await p.context().newCDPSession(p);
await c.send("Network.enable");
await c.send("Network.setCacheDisabled", { cacheDisabled: true });
await c.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: (mbit * 1e6) / 8, uploadThroughput: 1e6 });
let wire = 0;
c.on("Network.loadingFinished", (e) => (wire += e.encodedDataLength));
const t0 = Date.now();
await p.goto(`http://localhost:${process.env.PORT ?? 4181}/?${query}`, { waitUntil: "commit" });
await p.waitForFunction(() => !document.getElementById("menu")?.hidden || "skyfallError" in window, null, { timeout: 180000 });
console.log(`menu after ${((Date.now() - t0) / 1000).toFixed(1)} s at ${mbit} Mbit/s, ${(wire / 1e6).toFixed(1)} MB on the wire`);
await p.waitForTimeout(500);
const r = await p.evaluate(() => {
  const W = (window as any).weight, s = (window as any).skyfall;
  const each: Record<string, unknown> = {};
  for (const t of [8.5, 24, 38, 46, 66, 97]) { s.live(t, 2); W.count.draws = W.count.tris = 0; s.live(t, 1); each[t] = [W.count.draws, Math.round(W.count.tris / 1000)]; }
  return { live: W.live() as { bytes: number; what: string }[], each };
});
const sum = new Map<string, [number, number]>();
for (const { bytes, what } of r.live) { const s = sum.get(what) ?? [0, 0]; sum.set(what, [s[0] + bytes, s[1] + 1]); }
const total = r.live.reduce((n, l) => n + l.bytes, 0);
console.log(`graphics memory ${(total / 1e6).toFixed(0)} MB at ${w}x${h}`);
for (const [what, [bytes, n]] of [...sum].sort((x, y) => y[1][0] - x[1][0]).slice(0, 26)) console.log(`${(bytes / 1e6).toFixed(1).padStart(7)} MB  ${n > 1 ? n + " x " : ""}${what}`);
console.log("draw calls and thousand triangles a frame:", Object.entries(r.each).map(([t, [d, k]]: any) => `${t}s ${d}/${k}`).join("  "));
await b.close();
