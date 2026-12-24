// The page in a frame, as somebody's blog would have it: tsx scripts/browsers.ts chrome|firefox|webkit embed
// The host page is served from here, at another address and so of another origin; the frame is the game served on PORT.
// Both on this computer: browsers keep a page out there from framing one in here.
import { createServer } from "node:http";
import type { Browser, Frame, Page } from "playwright";
import { QUIET } from "./quiet";

const game = `http://localhost:${process.env.PORT ?? 4181}/`;
const host = (allow: string) => `<!doctype html><meta charset=utf-8><body style="margin:0 auto;width:800px;padding:40px 0 1600px">
<p>Somebody's page</p><iframe src="${game}?level=low" ${allow} style="width:800px;height:450px;border:0"></iframe></body>`;
// keeps hold of the sound, to be asked whether it is running
const EARS = "{ const A = window.AudioContext; if (A) window.AudioContext = class extends A { constructor(...a) { super(...a); (window.ears ??= []).push(this); } }; }";
/** a browser that lets a frame on another site keep nothing */
const SHUT = "if (window !== window.top) Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });";

export const embed = async (b: Browser, name: string, out: string) => {
  let bad = 0;
  const check = (what: string, ok: boolean, seen?: unknown) => {
    console.log(name, ok ? "ok  " : "BAD ", what, ok ? "" : JSON.stringify(seen));
    if (!ok) bad++;
  };
  const server = createServer((q, r) => r.writeHead(200, { "content-type": "text/html" }).end(host(q.url === "/full" ? 'allow="fullscreen; autoplay"' : "")));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const open = async (path: string, ...scripts: string[]) => {
    const p = await b.newPage({ viewport: { width: 1000, height: 700 }, locale: "en-US" });
    // WebKit puts a line in the log when a frame without leave so much as asks whether the whole screen may be had; nothing is thrown
    p.on("pageerror", (e) => /Fullscreen|^\/localhost:\d+'\.$/.test(e.message) || check("no page error", false, e.stack ?? e.message));
    for (const s of ["globalThis.__name = (f) => f", QUIET, EARS, ...scripts]) await p.addInitScript(s);
    await p.goto(at + path);
    const f = p.frames()[1] ?? (await p.waitForEvent("frameattached"));
    await f.waitForSelector("#menu:not([hidden])", { timeout: 90000 });
    await p.waitForTimeout(800);
    return { p, f };
  };
  const seen = (f: Frame) =>
    f.evaluate(() => {
      const s = (window as any).skyfall.player;
      return { focus: document.hasFocus(), word: !document.getElementById("embed")!.hidden, full: !document.getElementById("full")!.hidden, exit: s.flight.events.exit as number, clock: s.clock as number, sound: ((window as any).ears ?? []).map((c: AudioContext) => c.state).join(), hint: document.getElementById("hint")!.textContent };
    });
  const scrolled = (p: Page) => p.evaluate(() => scrollY);

  const { p, f } = await open("full");
  let s = await seen(f);
  check("loading takes neither the keyboard nor the scroll", !s.focus && (await scrolled(p)) === 0, s);
  check("says to click for the keys, and offers the whole screen", s.word && s.full, s);
  await p.screenshot({ path: `${out}/${name}-embed-menu.png` });
  await p.mouse.move(400, 200);
  await p.mouse.wheel(0, 120);
  await p.waitForTimeout(500);
  check("a wheel over the frame scrolls the page around", (await scrolled(p)) > 0, await scrolled(p));
  await p.evaluate(() => scrollTo(0, 0));
  await p.waitForTimeout(300);

  await p.mouse.click(100, 200); // the picture, beside the menu
  await p.waitForTimeout(200);
  s = await seen(f);
  check("a click in the frame takes the keys", s.focus && !s.word, s);
  await p.keyboard.press("Space");
  await p.waitForTimeout(400);
  await p.keyboard.press("Space");
  await p.waitForTimeout(3000);
  s = await seen(f);
  check("Space flies and jumps, and the page around stays put", s.exit < 99 && s.clock > 1 && (await scrolled(p)) === 0, { ...s, scroll: await scrolled(p) });
  await p.screenshot({ path: `${out}/${name}-embed-fly.png` });

  await p.evaluate(() => scrollTo(0, 900));
  await p.waitForTimeout(800);
  const a = await seen(f);
  await p.waitForTimeout(1500);
  s = await seen(f);
  check("out of view the flight stands still and is silent", s.clock === a.clock && !s.sound.includes("running"), { a, s });
  await p.evaluate(() => scrollTo(0, 0));
  await p.waitForTimeout(800);
  s = await seen(f);
  check("back in view it waits, paused", Math.abs(s.clock - a.clock) < 0.01 && /Paused/.test(s.hint ?? ""), { a, s });
  await p.keyboard.press("p");
  await p.waitForTimeout(800);
  s = await seen(f);
  check("and P takes it up again, with its sound", s.clock > a.clock + 0.2 && s.sound === "running", s);

  // Chrome without a window refuses the whole screen to every page, framed or not: `chromium` in place of `chrome` can be asked
  if (name === "chrome") console.log(name, "--   the whole screen is not granted without a window: not checked here");
  else {
    await f.click("#full");
    await p.waitForTimeout(800);
    check("the whole screen", (await f.evaluate(() => !!document.fullscreenElement)) && (await f.textContent("#full")) === "Leave full screen", await f.textContent("#full"));
    await f.click("#full");
    await p.waitForTimeout(800);
    check("and back", await f.evaluate(() => !document.fullscreenElement));
  }
  await p.close();

  const shut = await open("", SHUT);
  s = await seen(shut.f);
  check("without leave for the whole screen there is no button", !s.full, s);
  await shut.f.click("#lang");
  await shut.p.waitForTimeout(500);
  const g = shut.p.frames()[1]!;
  await g.waitForSelector("#menu:not([hidden])", { timeout: 90000 });
  check("with no storage it still opens, and changes language", (await g.textContent("#fly")) === "Kendin uç", await g.textContent("#fly"));
  await shut.p.close();
  server.close();
  return bad;
};
