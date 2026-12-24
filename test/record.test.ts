import { describe, expect, it } from "vitest";
import { fly, ringer } from "./bot";
import { full } from "./full";
import { Course, gatesOf } from "../src/play/gates";
import type { Run } from "../src/play/mode";
import { felt, lead, read, TICKS, VERSION, whole, write } from "../src/play/record";
import { heightAt } from "../src/world/terrain";
import { rng } from "../src/math/noise";

const w = full();
const course = new Course(gatesOf(w.film, w.terrain, w.solids));
const target = w.terrain.route.target;
const flown = (wait: number, frame?: () => number) => fly(w.player(), ringer(course, target, heightAt(w.terrain, ...target)), wait, frame);
const again = (run: Run, frame = () => 1 / 60, seconds = 400) => {
  const p = w.player();
  p.cue = run;
  p.restart();
  while (!p.over && p.clock < seconds) {
    p.input.turn = 1; // whatever the hands do meanwhile
    p.action();
    p.advance(frame());
  }
  return p;
};
/** The same way flown with a thumb: slower than a key, never quite still, off the screen now and then. */
const thumb = () => {
  const r = rng(3);
  const eyes = ringer(course, target, heightAt(w.terrain, ...target));
  let [x, y, held] = [0, 0, 0];
  return fly(w.player(), (p) => {
    eyes(p);
    held += (Math.abs(p.input.turn) + Math.abs(p.input.pitch) - held) * 0.05;
    [x, y] = [x + (0.8 * p.input.turn - x) * 0.12, y + (0.8 * p.input.pitch - y) * 0.12];
    p.input.turn = held > 0.1 ? x + (r() - 0.5) * 0.05 : 0;
    p.input.pitch = held > 0.1 ? y + (r() - 0.5) * 0.05 : 0;
  }, 2);
};

describe("a recorded run", () => {
  it("flies the same flight to the last bit, whatever the frames and hands do", () => {
    const r = rng(8);
    const uneven = () => 0.004 + r() * 0.04;
    for (const p of [flown(1), flown(4.7, uneven), thumb()]) {
      const run = read(write(p.run))!;
      expect(run).toEqual(p.run);
      const q = again(run, uneven, p.clock);
      const n = p.flight.samples.length;
      expect(q.flight.samples.slice(0, n)).toEqual(p.flight.samples);
      expect([q.sim.outcome, q.sim.struck, q.run.jump, q.run.pull]).toEqual([p.sim.outcome, p.sim.struck, p.run.jump, p.run.pull]);
    }
  }, 60000);
  it("fits a link", () => {
    expect(write(flown(1).run).length).toBeLessThan(1200);
    const t = thumb();
    console.log("under a thumb, all the way down in", Math.round(t.clock), "s:", t.run.keys.length, "changes,", write(t.run).length, "characters");
    expect(t.clock).toBeGreaterThan(30);
    expect(whole(t.run)).toBe(true);
    expect(write(t.run).length).toBeLessThan(8000);
  }, 30000);
  it("starts just before the jump", () => {
    const run = flown(20).run;
    const p = w.player();
    p.cue = run;
    p.restart();
    expect(p.clock).toBeCloseTo(run.jump / TICKS - 1.5, 1);
    expect(lead({ ...run, jump: 5 })).toBe(0);
    p.restart(); // and the next flight is one's own again
    expect([p.tape, p.clock]).toEqual([null, 0]);
  });
  it("does not feel a thumb tremble, but feels it let go", () => {
    expect([felt(0.5, 0.5625), felt(0, 0.0625), felt(1, 0.9375), felt(0.7), felt(NaN), felt(-7)]).toEqual([0.5625, 0, 1, 0.6875, 0, -1]);
    expect(Object.is(felt(-0.001), -0)).toBe(false);
  });
  it("still flies where it flew when links of this version were first made: raise VERSION in record.ts when this fails", () => {
    const p = again(read(KEPT)!);
    const s = p.flight.samples.at(-1)!;
    expect([VERSION, p.sim.outcome, p.flight.samples.length, ...s.p.map((v) => Math.round(v * 100))]).toEqual(KEPT_END);
  });
});

describe("a link from outside", () => {
  const good = write(flown(1).run);
  it("is refused when anything about it is off", () => {
    expect(read(good)).not.toBeNull();
    for (const bad of [null, "", "x", "<img src=x onerror=alert(1)>", "%00", good + "A", good.slice(0, -1), good.slice(0, 200), good.slice(4), good.replace(/^./, "z"), "A".repeat(20000), good.repeat(20), "🪂".repeat(9)]) expect(read(bad), String(bad).slice(0, 30)).toBeNull();
    const r = rng(5);
    for (let i = 0; i < 4000; i++) {
      const at = Math.floor(r() * good.length);
      const c = "ABCDEFabcdef0189-_"[Math.floor(r() * 18)]!;
      if (good[at] !== c && at < good.length - 1) expect(read(good.slice(0, at) + c + good.slice(at + 1))).toBeNull();
    }
  });
  it("is refused with a sum that is right and numbers that are not", () => {
    const run = read(good)!;
    const off = (o: object) => read(write({ ...run, ...o } as Run));
    expect(off({})).toEqual(run);
    for (const o of [
      { v: VERSION + 1 }, { v: 0 }, { route: "zz" }, { route: "" }, { route: "toString" }, { route: "__proto__" }, { route: "a".repeat(40) },
      { jump: 1e6, pull: null }, { jump: 1e12, pull: null }, { pull: run.jump + 1e6 },
      { keys: [{ tick: 5, turn: 0, pitch: 0 }] }, { keys: [{ tick: 5, turn: 1.0625, pitch: 0.5 }] }, { keys: [{ tick: 5, turn: 2.5, pitch: 0 }] },
      { keys: [{ tick: 5, turn: 1, pitch: 0 }, { tick: 5, turn: 0, pitch: 0 }] }, { keys: [{ tick: 1e7, turn: 1, pitch: 0 }] },
      { keys: Array.from({ length: 9500 }, (_, i) => ({ tick: i * 4 + 4, turn: i % 2 ? 0 : 0.125, pitch: 0 })) },
    ]) expect(off(o), JSON.stringify(o).slice(0, 60)).toBeNull();
  });
  it("never makes the reader stumble, whatever the bytes", () => {
    const r = rng(11);
    const hash = (b: number[]) => { let [p, q] = [1, 0]; for (const x of b) (p = (p + x) % 251), (q = (q + p) % 241); return [...b, p, q]; };
    let taken = 0;
    for (let i = 0; i < 20000; i++) {
      const body = [VERSION, 1, 97, ...Array.from({ length: 2 + Math.floor(r() * 30) }, () => Math.floor(r() * 256))];
      const got = read(btoa(String.fromCharCode(...hash(body))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""));
      if (!got) continue;
      taken++;
      expect(whole(got)).toBe(true);
      let was = -1;
      for (const k of got.keys) expect(k.tick > was && Math.abs(k.turn) <= 1 && Math.abs(k.pitch) <= 1 && Number.isInteger(k.turn * 16) && Number.isInteger(k.pitch * 16)).toBe(true), (was = k.tick);
    }
    expect(taken).toBeGreaterThan(20);
  });
});

const KEPT = "AQFh9QHEXfbVCPewAfps9-wC-jz5tAH4LPkM-AT5NPgE9Qz9OPqMAfdA9iD3LPYI-Qj4EPlc-MAB-wz8TPlM-DT5hAH4oAH7OPw8_VD8CPtI_AT7GPwM-wz8CPsM_Aj9BPwI_ST8JPsE_BT9BPwI_QT5DPgI-Qz6BPkQ-AT1EPcI9jj3BPUM-Bj6DPgE-gj4EPpg-AT6QPgE-pAB-AT70AH8JPsY_BD9BPwE-ST6KPgI9Vj2LPlM-gz5LPoE_Qz8BP0I_Aj9BPwM_QT8CP0E_Az9BPwE_QT8GP0I_Aj9BPwQ-gT3BPq4Afkg_CT9HPwI_Rj8BPoQ-QT6CPkE-DT5CPgI-Qz4KPkQ-Az6WPcE9Qj4vAH5tAH4BPkE9ij1jAH2BPUI9gT1BPYE9Qz2BPUQ-BD5cPYE9QT3BPYE9QT2CPcU9gT1FP0I_IgB-ST6FPkI-gT5CPY49Rj4LPoM-Aj5OPiIAflU-KAB-WD4oAH5jAH8DP1E_DD5EPiUAflQ9hz5NPhc-Vj4pAH5WPaIAfUQ-ED5JPgE-Tz2KPdU9gj5CPgE_Fj9EPwQ_Rj8DP0E_Az9NPwE-SD4KPmIAfYY-Tz4TPkk-Aj5EPoM-QT4GPkE-AT5DPoI-QT4CPlw-hz5EPoI-Qj6MPkI-AT6FPgI-TT6BPgI-Qz6GPkE-Az5EPgE-Rz4CPUg9lD3EPYI-TT8NP0E-ij5CPoE-Qj6CPkI-Aj1CPYw9wT1BPhA-sAB-AT6OPgE9fwB92D1CPgg-WT4CPnoA_oE-Az6EPgQ-Vz2BPcI9jD5SPykRPk8_MQL-UD8-Af5TPyMBvlc_LgE-ZgB_OAC-YwP9ugC-bgf_LgC-YgQ9pAC-fAF-uAF1Ls";
const KEPT_END: unknown[] = [1, "landed", 9949, 40310, 24026, -34657];
