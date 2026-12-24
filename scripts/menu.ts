// The picture choice as a person meets it: first visit, keyboard, reload, frames that stay late, phones. Ends with 1 when something is off.
// All of it takes minutes; `menu.ts choice`, `late`, `hand`, `keys` and `phones` are its parts; all but `phones` may run at the same time.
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
  const p = await (await b.newContext({ locale: "en-US", ...o })).newPage();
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

// the whole menu, a flight and the film with nothing but a keyboard, and the same in the other language
if (part("keys")) {
  const p = await open(small);
  const at = () => p.evaluate(() => {
    const e = document.activeElement as HTMLInputElement;
    if (e === document.body) return { is: "BODY", ring: false, name: "" };
    const ring = e.matches("input[type=radio]") ? (e.nextElementSibling as HTMLElement) : e;
    return { is: e.id || e.name || e.textContent || e.tagName, ring: getComputedStyle(ring).outlineStyle === "solid" && getComputedStyle(ring).outlineWidth === "3px", name: e.getAttribute("aria-label") ?? e.textContent };
  });
  const walk = async (steps: number) => {
    const seen: string[] = [];
    for (let i = 0; i < steps; i++) {
      await p.keyboard.press("Tab");
      const a = await at();
      if (a.is !== "BODY") check(`${a.is} shows where the keyboard is`, a.ring, a);
      seen.push(a.is);
    }
    return seen;
  };
  const tabTo = async (id: string) => {
    for (let i = 0; i < 14 && (await at()).is !== id; i++) await p.keyboard.press("Tab");
    return (await at()).is === id;
  };
  const seen = await walk(8);
  check("Tab goes through all of the menu", ["fly", "play", "view", "level", "Credits", "Code", "lang"].every((x) => seen.includes(x)), seen);
  await p.reload();
  await ready(p);
  check("Fly is reached", await tabTo("fly"), await at());
  await p.keyboard.press("Enter");
  await p.keyboard.press("Space");
  await p.waitForTimeout(1500);
  check("Enter flies, Space jumps", await p.evaluate(() => (window as any).skyfall.player.flight.events.exit < 99), await p.textContent("#hint"));
  await p.keyboard.press("Escape");
  await p.waitForTimeout(200);
  check("Escape comes back, on Fly", (await at()).is === "fly", await at());
  await p.keyboard.press("Tab");
  await p.keyboard.press("Enter");
  await p.waitForTimeout(600);
  check("Enter plays the film", !(await p.isVisible("#play")) && (await p.isVisible("#bar")));
  check("its buttons are reached", (await tabTo("pp")) && (await tabTo("seek")) && (await tabTo("data")), await at());
  await p.keyboard.press("Escape");
  await p.waitForTimeout(200);
  check("and Escape goes back, on Watch", (await at()).is === "play", await at());
  check("the language button is reached", await tabTo("lang"), await at());
  await Promise.all([p.waitForEvent("load"), p.keyboard.press("Enter")]);
  await ready(p);
  const tr = await p.evaluate(() => ({ lang: document.documentElement.lang, fly: document.getElementById("fly")!.textContent, focus: document.activeElement?.id, kept: localStorage.getItem("lang"), search: location.search }));
  check("Turkish, kept, with the keyboard where it was", tr.lang === "tr" && tr.fly === "Kendin uç" && tr.focus === "lang" && tr.kept === "tr", tr);
  await p.goto(url);
  await ready(p);
  check("and the next visit is Turkish", (await p.textContent("#fly")) === "Kendin uç");
  await p.context().close();

  const t = await open({ ...small, locale: "tr-TR" });
  check("a Turkish browser starts in Turkish", (await t.textContent("#fly")) === "Kendin uç" && (await t.evaluate(() => document.documentElement.lang)) === "tr");
  await t.context().close();
}

if (part("phones")) for (const name of ["iPhone 13", "iPhone 13 landscape", "iPad Pro 11"]) {
  const { defaultBrowserType: _, ...o } = devices[name]!;
  const p = await open(o);
  const s = await state(p);
  check(`${name}: low, says how a thumb flies`, s.auto?.level === "low" && (await p.isVisible("#fly")) && (await p.isVisible("#nokeys")) && !(await p.isVisible("#keys")), s);
  // jump and steer with a finger
  // on a busy machine a fixed wait lasts long enough to fly into the ground: each step waits for what it needs
  const until = (what: () => boolean) => p.waitForFunction(what, null, { timeout: 30000, polling: 50 }).then(() => true, () => false);
  await p.tap("#fly");
  await p.waitForSelector("#act:not([hidden])");
  await p.tap("#act");
  await until(() => { const f = (window as any).skyfall.player; return f.clock > f.flight.events.flying; }); // the suit has filled
  const cdp = await p.context().newCDPSession(p), size = p.viewportSize()!;
  const touch = (type: string, ...at: [number, number][]) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const [x, y] = [size.width * 0.3, size.height * 0.6];
  await touch("touchStart", [x, y]);
  await touch("touchMove", [x + 30, y - 30]);
  await touch("touchMove", [x + 60, y - 60]);
  // read in the same frame in which the bank is there
  const flown = await p
    .waitForFunction(() => { const f = (window as any).skyfall.player, bank = f.flight.samples.at(-1).bank; return (bank > 0.5 || f.over) && { ...f.input, bank, act: document.getElementById("act")!.textContent, stick: !document.getElementById("stick")!.hidden }; }, null, { timeout: 30000, polling: 50 })
    .then((h) => h.jsonValue() as Promise<{ turn: number; pitch: number; bank: number; act: string; stick: boolean }>);
  check(`${name}: a thumb dives and turns at once`, flown.turn === 1 && flown.pitch === -1 && flown.bank > 0.5 && !!flown.stick && flown.act === "Open", flown);
  await p.screenshot({ path: `out/browsers/${name.replaceAll(" ", "-")}.png` });
  await touch("touchEnd");
  check(`${name}: and lets go`, await until(() => (window as any).skyfall.player.input.turn === 0 && !!document.getElementById("stick")!.hidden));
  // the flight may have ended meanwhile: then the end card lies over Menu, and has its own
  for (let i = 0; i < 4; i++) if (await p.tap((await p.isVisible("#end")) ? "#home" : "#leave", { timeout: 5000 }).then(() => true, () => false)) break;
  await p.waitForSelector("#title:not(.off) #play");
  await p.tap("#play");
  await p.waitForSelector("#bar:not([hidden])");
  check(`${name}: the film plays`, !(await p.isVisible("#play")));
  await p.touchscreen.tap(100, 100);
  await p.tap("#back");
  check(`${name}: and there is a way back`, await p.isVisible("#play"));
  await p.keyboard.press("a");
  check(`${name}: a keyboard brings its keys back`, (await p.isVisible("#keys")) && !(await p.isVisible("#nokeys")));
  await p.context().close();
}
// Chrome sometimes leaves a helper behind that keeps the pipe open, and close() then waits for good
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 5000))]);
process.exit();
