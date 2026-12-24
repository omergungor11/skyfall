import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ask, AT_WORK, PATIENCE, share } from "../src/world/work";
import type { Hand } from "../src/world/work";

/** A worker that answers `job` with `job * 2`, unless it is told to fail. */
const hand = (how: "works" | "throws" | "silent" | "garbled" | "dies later", every = 10): Hand => {
  let told = 0, gone = false;
  const w: Hand = {
    onmessage: null, onerror: null, onmessageerror: null,
    terminate: () => void (gone = true),
    postMessage: (m: unknown) => {
      if (typeof m !== "number") return;
      const bad = how === "dies later" ? told++ > 1 : true;
      setTimeout(() => {
        if (gone || how === "silent") return;
        if (how === "garbled") w.onmessageerror?.call(w as Worker, {} as MessageEvent);
        else if (how !== "works" && bad) w.onerror?.call(w as Worker, { message: "boom" } as ErrorEvent);
        else w.onmessage?.call(w as Worker, { data: m * 2 } as MessageEvent);
      }, every);
    },
  };
  return w;
};
const jobs = Array.from({ length: 30 }, (_, i) => i);
const want = jobs.map((j) => j * 2);
let said: ReturnType<typeof vi.spyOn>;
beforeEach(() => (vi.useFakeTimers(), (said = vi.spyOn(console, "warn").mockImplementation(() => {}))));
afterEach(() => (vi.useRealTimers(), said.mockRestore()));
/** What comes of it, and after how many seconds. */
const see = async <T>(p: Promise<T>) => {
  const t0 = Date.now();
  let r: { v: T; s: number } | null = null;
  void p.then((v) => (r = { v, s: (Date.now() - t0) / 1000 }));
  for (let i = 0; i < 400 && !r; i++) await vi.advanceTimersByTimeAsync(100);
  return r as { v: T; s: number } | null;
};

describe("work for other threads", () => {
  it("comes back in order", async () => {
    expect((await see(share("t", 4, () => hand("works"), {}, jobs)))?.v).toEqual(want);
    expect((await see(ask("t", () => hand("works"), 4, () => 0)))?.v).toBe(8);
    expect(said).not.toHaveBeenCalled();
  });
  it("is taken over from a worker that fails", async () => {
    for (const bad of ["throws", "garbled", "dies later"] as const) {
      let n = 0;
      expect((await see(share("t", 4, () => hand(n++ < 3 ? bad : "works"), {}, jobs)))?.v).toEqual(want);
      expect(said).toHaveBeenCalled();
    }
  });
  it("is taken over from a worker that hangs, without a long wait", async () => {
    let n = 0;
    const r = await see(share("t", 4, () => hand(n++ < 2 ? "silent" : "works"), {}, jobs));
    expect(r?.v).toEqual(want);
    expect(r!.s).toBeLessThan(3);
  });
  it("is given up when nobody is left or nobody answers", async () => {
    expect((await see(share("t", 4, () => hand("throws"), {}, jobs)))?.v).toBeNull();
    expect((await see(share("t", 4, () => { throw new Error("no workers here"); }, {}, jobs)))?.v).toBeNull();
    const r = await see(share("t", 4, () => hand("silent"), {}, jobs));
    expect(r?.v).toBeNull();
    expect(r!.s).toBeLessThan(PATIENCE.silent + 1);
    // and all of them answering, but far too slowly
    const slow = await see(share("t", 1, () => hand("works", 5000), {}, jobs));
    expect(slow?.v).toBeNull();
    expect(slow!.s).toBeLessThan(PATIENCE.all + 1);
  });
  it("waits for workers that take long over a job, as long as they are heard from", async () => {
    const busy = (beats: boolean): Hand => {
      const w: Hand = { onmessage: null, onerror: null, onmessageerror: null, terminate: () => clearInterval(id), postMessage: (m) => void (typeof m === "number" && setTimeout(() => say(m * 2), 40_000)) };
      const say = (data: unknown) => w.onmessage?.call(w as Worker, { data } as MessageEvent);
      const id = setInterval(() => beats && say(AT_WORK), 3000);
      return w;
    };
    const slow = await see(share("t", 4, () => busy(true), {}, jobs.slice(0, 4)));
    expect(slow?.v).toEqual(want.slice(0, 4));
    expect((await see(share("t", 4, () => busy(false), {}, jobs.slice(0, 4))))?.v).toBeNull();
  });
  it("is done on this thread when its only worker fails or says nothing", async () => {
    for (const bad of ["throws", "garbled", "silent"] as const) expect((await see(ask("t", () => hand(bad), 4, () => 7)))?.v).toBe(7);
    expect((await see(ask("t", () => { throw new Error("no"); }, 4, () => 7)))?.v).toBe(7);
    expect(said).toHaveBeenCalledTimes(4);
  });
  it("has all the time it needs on a slow computer once it has begun, but not for ever", async () => {
    const begun = (after: number): Hand => {
      const w = hand("silent");
      setTimeout(() => w.onmessage?.call(w as Worker, { data: AT_WORK } as MessageEvent), 100);
      if (after) setTimeout(() => w.onmessage?.call(w as Worker, { data: 7 } as MessageEvent), after);
      return w;
    };
    const slow = await see(ask("t", () => begun(30_000), 4, () => 0));
    expect(slow?.v).toBe(7);
    expect(said).not.toHaveBeenCalled();
    let r: number | null = null;
    void ask("t", () => begun(0), 4, () => 5).then((v) => (r = v));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(r).toBe(5);
  });
});
