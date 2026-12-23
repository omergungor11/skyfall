// The picture choice as a person meets it: first visit, keyboard, reload, frames that stay late, phones. Ends with 1 when something is off.
// All of it takes minutes; `menu.ts choice`, `late`, `hand` and `phones` are its four parts, which may run at the same time.
import { chromium, devices } from "playwright";
import type { BrowserContextOptions, Page } from "playwright";
const url = `http://localhost:${process.env.PORT ?? 4181}/`;
const b = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const check = (what: string, ok: boolean, seen?: unknown) => {
  console.log(ok ? "ok  " : "BAD ", what, ok ? "" : JSON.stringify(seen));
  if (!ok) process.exitCode = 1;
};
const ready = async (p: Page) => {
  await p.waitForSelector("#menu:not([hidden])", { timeout: 90000 });
  await p.waitForTimeout(500);
};
const open = async (o: BrowserContextOptions, query = "") => {
  const p = await (await b.newContext(o)).newPage();
  p.on("pageerror", (e) => check("no page error", false, e.message));
  await p.addInitScript("window.__name = (f) => f"); // tsx leaves this helper in evaluated code
  // `lag`: a computer too slow for the picture, however few pixels it has
  await p.addInitScript("{ const r = requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => r(() => { const e = performance.now() + (window.lag || 0); while (performance.now() < e); f(performance.now()); }); }");
  await p.goto(url + query);
  await ready(p);
  return p;
};
const state = (p: Page) =>
  p.evaluate(() => ({
    chosen: document.querySelector<HTMLInputElement>("#levels input:checked")?.value,
    focus: (document.activeElement as HTMLInputElement | null)?.value,
    note: document.getElementById("note")!.textContent ?? "",
    hand: localStorage.getItem("level"),
    auto: JSON.parse(localStorage.getItem("level.auto") ?? "null") as { level: string; late?: boolean } | null,
    search: location.search,
  }));
const part = (name: string) => !process.argv[2] || process.argv[2] === name;
const small = { viewport: { width: 800, height: 450 } };

if (part("choice")) {
  const p = await open(small);
  let s = await state(p);
  check("first visit is tested and on Auto", s.chosen === "auto" && !!s.auto && !s.hand, s);
  console.log("     this computer:", s.auto?.level);
  let loads = 0;
  p.on("load", () => loads++);
  await p.focus("#levels input:checked");
  await p.keyboard.press("ArrowRight");
  await p.waitForTimeout(300);
  await p.keyboard.press("ArrowRight");
  await p.waitForTimeout(300);
  check("arrows pass over Low without a reload", loads === 0, loads);
  await p.waitForEvent("load");
  await ready(p);
  s = await state(p);
  check("Medium is kept, focus comes back to it", loads === 1 && s.hand === "medium" && s.chosen === "medium" && s.focus === "medium", s);
  await p.goto(url + "?level=low");
  await ready(p);
  await Promise.all([p.waitForEvent("load"), p.click("#levels label:nth-of-type(4)")]);
  await ready(p);
  s = await state(p);
  check("a choice wins over the address", s.hand === "high" && s.search === "", s);
  await p.context().close();
}

/** Fly on a computer that is late whatever is drawn, until the level comes down or 40 s have gone. */
const crawl = async (p: Page) => {
  let loads = 0;
  p.on("load", () => loads++);
  await p.click("#fly");
  await p.evaluate(() => ((window as unknown as { lag: number }).lag = 45));
  for (let i = 0; i < 40 && !(await state(p)).auto?.late; i++) await p.waitForTimeout(1000);
  check("no reload in flight", loads === 0, loads);
  await p.evaluate(() => ((window as unknown as { lag: number }).lag = 0));
  await p.keyboard.press("Escape");
  await p.waitForTimeout(800);
  return state(p);
};
if (part("late")) {
  // a computer that the test put on high, whatever else this one is busy with
  const p = await open(small);
  await p.evaluate(() => localStorage.setItem("level.auto", JSON.stringify({ ...JSON.parse(localStorage.getItem("level.auto")!), level: "high", late: undefined })));
  await p.reload();
  await ready(p);
  check("a level found earlier is kept", (await state(p)).auto?.level === "high", await state(p));
  const s = await crawl(p);
  check("late frames take the level down one step", s.auto?.late === true && s.auto.level === "medium", s);
  check("and the menu offers it", s.note.includes(s.auto!.level), s.note);
  await p.reload();
  await ready(p);
  const next = await state(p);
  check("the next visit starts there, untested, without a word", next.auto?.level === s.auto!.level && next.note === "", next);
  await p.context().close();
}
if (part("hand")) {
  const p = await open(small, "?level=high");
  const s = await crawl(p);
  check("a level chosen by hand is left alone", s.chosen === "high" && !s.auto && s.note === "", s);
  await p.context().close();
}

if (part("phones")) for (const name of ["iPhone 13", "iPhone 13 landscape", "iPad Pro 11"]) {
  const { defaultBrowserType: _, ...o } = devices[name]!;
  const p = await open(o);
  const s = await state(p);
  check(`${name}: low, says how a thumb flies`, s.auto?.level === "low" && (await p.isVisible("#fly")) && (await p.isVisible("#nokeys")) && !(await p.isVisible("#keys")), s);
  // jump and steer with a finger
  await p.tap("#fly");
  await p.waitForTimeout(500);
  await p.tap("#act");
  await p.waitForTimeout(6000);
  const cdp = await p.context().newCDPSession(p), size = p.viewportSize()!;
  const touch = (type: string, ...at: [number, number][]) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const [x, y] = [size.width * 0.3, size.height * 0.6];
  await touch("touchStart", [x, y]);
  await touch("touchMove", [x + 30, y - 30]);
  await touch("touchMove", [x + 60, y - 60]);
  await p.waitForTimeout(1200);
  const flown = await p.evaluate(() => { const f = (window as any).skyfall.player; return { ...f.input, bank: f.flight.samples.at(-1).bank, act: document.getElementById("act")!.textContent, stick: !document.getElementById("stick")!.hidden }; });
  check(`${name}: a thumb dives and turns at once`, flown.turn === 1 && flown.pitch === -1 && flown.bank > 0.5 && !!flown.stick && flown.act === "Open", flown);
  await p.screenshot({ path: `out/browsers/${name.replaceAll(" ", "-")}.png` });
  await touch("touchEnd");
  await p.waitForTimeout(100);
  check(`${name}: and lets go`, await p.evaluate(() => (window as any).skyfall.player.input.turn === 0 && !!document.getElementById("stick")!.hidden));
  await p.tap("#leave");
  await p.waitForTimeout(300);
  await p.tap("#play");
  await p.waitForTimeout(1500);
  check(`${name}: the film plays`, !(await p.isVisible("#play")));
  await p.touchscreen.tap(100, 100);
  await p.waitForTimeout(300);
  await p.tap("#back");
  check(`${name}: and there is a way back`, await p.isVisible("#play"));
  await p.keyboard.press("a");
  check(`${name}: a keyboard brings its keys back`, (await p.isVisible("#keys")) && !(await p.isVisible("#nokeys")));
  await p.context().close();
}
await b.close();
