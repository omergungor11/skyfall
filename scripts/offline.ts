// "Save for offline" as a person meets it, on the built page: pnpm build, then PORT=... tsx scripts/offline.ts [chrome|firefox|webkit] [a|b]
// Saves, takes the server away, opens again, flies; then a new version, a broken download, a full device, and taking it off.
import { QUIET } from "./quiet";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, firefox, webkit } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { preview } from "vite";

const name = process.argv[2] ?? "chrome";
const port = Number(process.env.PORT ?? 4181);
const route = process.argv[3] ?? "a";
const url = `http://localhost:${port}/?level=low&route=${route}`;
const check = (what: string, ok: boolean, seen?: unknown) => {
  console.log(name, ok ? "ok  " : "BAD ", what, ok ? "" : JSON.stringify(seen));
  if (!ok) process.exitCode = 1;
};
const serve = () => preview({ preview: { port, strictPort: true }, logLevel: "error" });
let server = await serve();
const stop = async () => {
  (server.httpServer as import("node:http").Server).closeAllConnections();
  await server.close();
};
const profile = mkdtempSync(join(tmpdir(), "skyfall-offline-"));
// Playwright's WebKit keeps no profile on disk: there the one context stays up and only its pages are closed
let still: BrowserContext | null = null;
let engine: Browser | null = null;
const launch = async () => {
  if (name === "chrome") return chromium.launchPersistentContext(profile, { channel: "chrome", locale: "en-US", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  if (name === "firefox") return firefox.launchPersistentContext(profile, { locale: "en-US" });
  still ??= await (engine = await webkit.launch()).newContext({ locale: "en-US" });
  return still;
};
const shut = async (c: BrowserContext) => {
  if (c !== still) return c.close();
  for (const p of c.pages()) await p.close();
};
const open = async (c: BrowserContext) => {
  const p = await c.newPage();
  p.on("pageerror", (e) => check("no page error", false, e.message));
  await p.addInitScript(QUIET);
  await p.addInitScript("globalThis.__name = (f) => f"); // tsx marks functions with it
  await p.goto(url);
  await p.waitForSelector("#menu:not([hidden])", { timeout: 90000 });
  await p.waitForTimeout(500);
  return p;
};
const corner = (p: Page) =>
  p.evaluate(async () => ({
    keep: document.getElementById("keep")!.hidden ? null : document.getElementById("keep")!.textContent,
    drop: !document.getElementById("drop")!.hidden,
    word: document.getElementById("kept")!.textContent,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
    walls: (await caches.has("skyfall-offline")) ? (await (await caches.open("skyfall-offline")).keys()).map((k) => new URL(k.url).pathname).filter((n) => n.includes("walls") && n.endsWith(".bin")).join() : "",
    files: (await caches.has("skyfall-offline")) ? (await (await caches.open("skyfall-offline")).keys()).length : 0,
  }));
const settle = (p: Page, words: RegExp) => p.waitForFunction((w) => new RegExp(w).test(document.getElementById("kept")!.textContent! + document.getElementById("keep")!.textContent), words.source, { timeout: 120000 });

const page = readFileSync("dist/index.html", "utf8");
try {
  let c = await launch();
  let p = await open(c);
  let s = await corner(p);
  check("nothing is stored or running before it is asked for", !!s.keep?.startsWith("Save") && !s.drop && !s.workers && !s.files, s);
  console.log(name, "    ", s.keep);
  await p.click("#keep");
  await settle(p, /Saved:/);
  s = await corner(p);
  check("saved, with a way to take it off", s.keep === null && s.drop && s.workers === 1 && s.files > 25, s);
  console.log(name, "    ", s.files, "files kept");
  check("of the walls only those of the chosen cliff", s.walls === `/world/${route === "a" ? "walls" : `walls-${route}`}.bin`, s.walls);
  await shut(c);

  await stop();
  c = await launch(); // the browser shut and opened again, and nobody serving
  p = await open(c);
  s = await corner(p);
  check("opens with no server at all", s.word!.startsWith("Saved") && s.drop, s);
  await p.click("#fly");
  await p.keyboard.press("Space");
  await p.waitForTimeout(2500);
  check("and flies", await p.evaluate(() => (window as any).skyfall.player.clock > 1.5));
  await p.screenshot({ path: `out/offline-${name}.png` });
  await shut(c);

  // a new version is published
  writeFileSync("dist/index.html", page.replace("<title>Skyfall</title>", "<title>Skyfall 2</title>"));
  server = await serve();
  c = await launch();
  p = await open(c);
  s = await corner(p);
  check("a new version shows at once, not the kept one", (await p.title()) === "Skyfall 2", await p.title());
  check("and the old copy is offered an update", !!s.keep?.startsWith("Update") && s.drop, s);
  await p.click("#keep");
  await settle(p, /Saved:/);
  await shut(c);
  await stop();
  c = await launch();
  p = await open(c);
  check("after the update it is the new one without a server", (await p.title()) === "Skyfall 2", await p.title());
  await p.click("#drop");
  await settle(p, /gone/);
  s = await corner(p);
  check("taken off: no files, no worker", !s.files && !s.workers && !s.drop && !!s.keep?.startsWith("Save"), s);
  await shut(c);

  writeFileSync("dist/index.html", page);
  server = await serve();
  c = await launch();
  // one file that does not arrive
  p = await c.newPage();
  await p.addInitScript(QUIET);
  await p.addInitScript("{ const f = window.fetch; window.fetch = (u, ...a) => window.broken && String(u).includes(window.broken) ? Promise.reject(new TypeError('cut')) : f(u, ...a); }");
  await p.goto(url);
  await p.waitForSelector("#menu:not([hidden])", { timeout: 90000 });
  await p.evaluate(() => ((window as any).broken = "strip.avif"));
  await p.click("#keep");
  await settle(p, /connection was lost/);
  s = await corner(p);
  check("a broken download says so and can be finished", !!s.keep?.startsWith("Finish") && s.drop, s);
  await p.evaluate(() => ((window as any).broken = ""));
  await p.click("#keep");
  await settle(p, /Saved:/);
  check("and finishes", (await corner(p)).drop);
  await p.click("#drop");
  await settle(p, /gone/);
  // a device with next to no room
  await p.evaluate(() => (navigator.storage.estimate = async () => ({ quota: 5e6, usage: 0 })));
  await p.click("#keep");
  await settle(p, /Not enough room/);
  s = await corner(p);
  check("a full device says so and is left empty", !s.files && !s.drop, s);
  await shut(c);
} finally {
  writeFileSync("dist/index.html", page);
  await stop().catch(() => {});
  await (engine as Browser | null)?.close();
  rmSync(profile, { recursive: true, force: true });
}
