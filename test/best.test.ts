import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { VERSION, write } from "../src/play/record";

const run = (jump: number, v = VERSION) => write({ v, route: "a", keys: [], jump, pull: null });
const kept = (total: number, jump = total) => ({ total, gates: 3, of: 8, run: run(jump) });

let box: Map<string, string>;
let full = false;
beforeEach(() => {
  vi.resetModules(); // as if the page had been opened again
  box = new Map();
  full = false;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => box.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error("full"); box.set(k, v); },
    removeItem: (k: string) => box.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());
const open = () => import("../src/play/best");

test("the five best stay, in order, and one opened again finds them", async () => {
  const b = await open();
  expect([500, 900, 700, 100, 300].map((t) => b.enter("a", kept(t), `way${t}`))).toEqual([0, 0, 1, 3, 3]);
  expect(b.enter("a", kept(50), null)).toBe(-1);
  expect(b.enter("a", kept(800), null)).toBe(1);
  vi.resetModules();
  const again = await open();
  expect(again.best("a").map((k) => k.total)).toEqual([900, 800, 700, 500, 300]);
  expect(again.ghostOf("a")).toBe("way900");
});

test("the same run twice stands once", async () => {
  const b = await open();
  b.enter("a", kept(500), null);
  expect(b.enter("a", kept(500), null)).toBe(0);
  expect(b.best("a")).toHaveLength(1);
  expect(b.enter("a", { ...kept(700), run: run(500) }, null)).toBe(0); // and with what it is worth now
  expect(b.best("a").map((k) => k.total)).toEqual([700]);
});

test("a storage that is shut or full: the list lasts as long as the page", async () => {
  full = true;
  const b = await open();
  b.enter("a", kept(500), "w");
  expect(b.best("a")).toHaveLength(1);
  expect(b.ghostOf("a")).toBe("w");
  expect(box.size).toBe(0);
  vi.stubGlobal("localStorage", undefined);
  expect(b.enter("a", kept(600), "v")).toBe(0);
  expect(b.best("a")).toHaveLength(2);
  expect(b.ghostOf("a")).toBe("v");
});

test("whatever else stands there is passed over", async () => {
  const b = await open();
  for (const bad of ["", "{", "null", "7", "{}", "[null,1,{}]", JSON.stringify([{ ...kept(5), run: "zz" }, { ...kept(5), total: 1e9 }, { ...kept(5), total: "<b>" }, { ...kept(6), run: run(6, VERSION + 1) }])]) {
    box.set("best.a", bad);
    expect(b.best("a"), bad).toEqual([]);
    expect(b.ghostOf("a")).toBeNull();
  }
  box.set("best.a", JSON.stringify([kept(9)]));
  box.set("ghost.a", `${VERSION}:8:old`); // of another run than the best
  expect(b.ghostOf("a")).toBeNull();
});
