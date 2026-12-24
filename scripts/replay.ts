// How far the same run strays from one browser engine to another: tsx scripts/replay.ts [chrome firefox webkit]
// Flown by the tests' own person here, flown again in each page from the link's text, compared place by place.
import { chromium, firefox, webkit } from "playwright";
import { fly, ringer } from "../test/bot";
import { full } from "../test/full";
import { Course, gatesOf } from "../src/play/gates";
import { write } from "../src/play/record";
import type { Player } from "../src/play/player";
import { scoreOf } from "../src/play/score";
import { heightAt } from "../src/world/terrain";
const w = full();
const course = new Course(gatesOf(w.film, w.terrain, w.solids));
const floor = heightAt(w.terrain, ...w.terrain.route.target);
const bot = () => ringer(course, w.terrain.route.target, floor);
/** a thumb is never quite still */
const thumb = () => {
  const b = bot();
  let [turn, pitch, i] = [0, 0, 0];
  return (p: Player) => {
    b(p);
    i++;
    turn += (p.input.turn - turn) * 0.2;
    pitch += (p.input.pitch - pitch) * 0.2;
    p.input.turn = Math.max(-1, Math.min(1, turn + 0.05 * Math.sin(i * 0.9)));
    p.input.pitch = Math.max(-1, Math.min(1, pitch + 0.05 * Math.sin(i * 1.3)));
  };
};
/** Turned hard into the wall soon after the jump; pushed into the slope; let go of from some moment on. */
const into = (turn: number, pitch: number, from: number) => {
  const b = bot();
  return (p: Player) => {
    b(p);
    if (p.clock > from) [p.input.turn, p.input.pitch] = [turn, pitch];
  };
};
const flights: [string, (p: Player) => void, number][] = [
  ["keys", bot(), 1], ["keys, later", bot(), 6.1], ["thumb", thumb(), 2], ["wall, left", into(-1, 0, 6), 1], ["wall, right", into(1, 0, 6), 1], ["slope", into(0, -1, 30), 1], ["low, into the wood", into(0, 0, 47), 1],
];
const flown = flights.map(([name, steer, wait]) => {
  const p = fly(w.player(), steer, wait);
  const text = write(p.run);
  console.log(name.padEnd(20), p.sim.outcome, p.sim.struck ?? "", "after", p.clock.toFixed(1), "s,", p.run.keys.length, "changes,", text.length, "characters");
  return { name, text, p, total: scoreOf(p, course, w.terrain.route.target).total };
});
const names = process.argv.slice(2);
let worst = 0;
await Promise.all((names.length ? names : ["chrome", "firefox", "webkit"]).map(async (engine) => {
  const b = engine === "chrome" ? await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] }) : await (engine === "webkit" ? webkit : firefox).launch({ headless: true });
  const page = await b.newPage({ viewport: { width: 320, height: 180 } });
  page.on("pageerror", (e) => console.log(engine, "page error:", e.message));
  await page.addInitScript("globalThis.__name = (f) => f");
  await page.goto(`http://localhost:${process.env.PORT ?? 4181}/?bare&level=low&size=320x180`);
  await page.waitForFunction(() => "skyfall" in window || "skyfallError" in window, null, { timeout: 120000 });
  for (const { name, text, p, total } of flown) {
    const got = await page.evaluate(async (r) => {
      const [{ read }, { scoreOf }] = await Promise.all([import("/src/play/record.ts" as string), import("/src/play/score.ts" as string)]);
      const q = (window as any).skyfall.player;
      q.cue = read(r);
      q.restart();
      q.advance(1000);
      const f = q.flight;
      return { at: f.samples.map((s: any) => s.p) as number[][], end: q.sim.outcome + (q.sim.struck ?? ""), total: scoreOf(q, q.course, q.terrain.route.target).total as number };
    }, text);
    const mine = p.flight.samples;
    let off = 0;
    for (let i = 0; i < Math.min(got.at.length, mine.length); i++) off = Math.max(off, Math.hypot(...got.at[i]!.map((v, k) => v - mine[i]!.p[k]!)));
    const same = got.total === total && got.end === p.sim.outcome + (p.sim.struck ?? "") && (p.over && p.sim.outcome === "rock" ? got.at.length === mine.length : got.at.length >= mine.length);
    worst = Math.max(worst, same ? off : Infinity);
    console.log(engine.padEnd(8), name.padEnd(20), `${off.toExponential(1)} m at most,`, same ? `same end, ${total} points` : `ANOTHER END: ${got.end}, ${got.total} points for ${total}, after ${got.at.length} samples, not ${mine.length}`);
  }
  await b.close();
}));
console.log(worst < 1 ? "ok" : "BAD", "furthest", worst.toExponential(1), "m");
process.exit(worst < 1 ? 0 : 1);
