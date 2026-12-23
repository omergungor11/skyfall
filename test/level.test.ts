import { describe, expect, it } from "vitest";
import { below, frameTime, parseKept, pick, settle, Watch } from "../src/gfx/level";
import type { Hints, Pace } from "../src/gfx/level";

const mac: Hints = { card: "ANGLE (Apple, ANGLE Metal Renderer: Apple M5, Unspecified Version)", cores: 10, touch: false, width: 1512, height: 860, dpr: 2 };
const pc = (card: string, cores = 8): Hints => ({ card: `ANGLE (${card} Direct3D11 vs_5_0 ps_5_0, D3D11)`, cores, touch: false, width: 1920, height: 960, dpr: 1 });
const pace = (v: number, p = v): Pace => ({ vertices: v, pixels: p });

describe("the level a computer starts at", () => {
  it("is high on the machine this was made on, also when the test comes out a little slow", () => {
    expect(pick(pace(1), mac)).toBe("high");
    expect(pick(pace(0.85), mac)).toBe("high");
  });
  it("is high on a big graphics card and low on a small shared one", () => {
    expect(pick(pace(3), pc("NVIDIA, NVIDIA GeForce RTX 3070"))).toBe("high");
    expect(pick(pace(0.1), pc("Intel, Intel(R) UHD Graphics 620", 8))).toBe("low");
    expect(pick(pace(0.5), pc("Intel, Intel(R) Iris(R) Xe Graphics"))).toBe("medium");
  });
  it("needs both vertices and pixels", () => {
    expect(pick(pace(0.12, 3), pc("Unknown"))).toBe("low");
    expect(pick(pace(3, 0.08), pc("Unknown"))).toBe("low");
  });
  it("counts the pixels of the window", () => {
    const small = { ...pc("Unknown"), width: 1000, height: 700 };
    expect(pick(pace(0.6), small)).toBe("high");
    expect(pick(pace(0.6), { ...small, width: 3840, height: 2160 })).not.toBe("high");
  });
  it("takes the lower one when unsure", () => {
    expect(pick(null, mac)).toBe("low"); // no test, no word
    expect(pick(pace(9), { ...mac, card: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)" })).toBe("low");
    expect(pick(pace(1.5), pc("Intel, Intel(R) UHD Graphics 770", 16))).toBe("medium"); // a shared card does not keep that up
    expect(pick(pace(1.5), pc("Unknown", 4))).toBe("medium"); // the page's own work would run late
    expect(pick(pace(2), { ...mac, touch: true })).toBe("low");
  });
  it("does not take a card of its own for a shared one", () => {
    expect(pick(pace(2), pc("Intel, Intel(R) Arc(TM) A770 Graphics"))).toBe("high");
    expect(pick(pace(2), pc("AMD, AMD Radeon RX 7800 XT"))).toBe("high");
    expect(pick(pace(2), pc("AMD, AMD Radeon(TM) Graphics"))).toBe("medium");
  });
  it("asks less of a computer the lower the level", () => {
    const t = (["low", "medium", "high"] as const).map((l) => frameTime(l, pace(0.5), mac));
    expect(t[0]).toBeLessThan(t[1]!);
    expect(t[1]).toBeLessThan(t[2]!);
  });
});

describe("between visits", () => {
  it("keeps what it found, without testing again", () => {
    const kept = settle(null, "card", () => "high");
    expect(settle(parseKept(JSON.stringify(kept)), "card", () => "low")).toEqual(kept);
  });
  it("never goes back up after late frames, whatever the test would say", () => {
    expect(settle({ level: "medium", card: "card", late: true }, "card", () => "high").level).toBe("medium");
  });
  it("tests again on another card, and after nonsense in the storage", () => {
    expect(settle({ level: "low", card: "old", late: true }, "new", () => "high")).toEqual({ level: "high", card: "new" });
    for (const t of [null, "", "{", "7", '{"level":"ultra","card":"x"}', '{"level":"low"}']) expect(parseKept(t)).toBe(null);
  });
  it("has nowhere to go below low", () => {
    expect([below("high"), below("medium"), below("low")]).toEqual(["medium", "low", null]);
  });
});

describe("watching a flight", () => {
  const run = (w: Watch, ms: number, seconds: number, spent = true) => {
    let n = 0;
    for (let t = 0; t < seconds * 1000; t += ms) if (w.frame(ms, spent)) n++;
    return n;
  };
  it("speaks up once when frames stay late with nothing left to give", () => {
    const w = new Watch();
    expect(run(w, 40, 5)).toBe(0);
    expect(run(w, 40, 2)).toBe(1);
    expect(run(w, 40, 60)).toBe(0);
  });
  it("says nothing while there are pixels to give up, or when frames are on time", () => {
    const w = new Watch();
    expect(run(w, 40, 30, false)).toBe(0);
    expect(run(w, 16.7, 60)).toBe(0);
  });
  it("forgives a hitch, a hidden tab and a short heavy stretch", () => {
    const w = new Watch();
    for (let k = 0; k < 20; k++) {
      expect(w.frame(400, true)).toBe(false);
      expect(w.frame(20000, true)).toBe(false);
      expect(run(w, 16.7, 4)).toBe(0);
    }
    for (let k = 0; k < 6; k++) expect(run(w, 40, 3) + run(w, 16.7, 6)).toBe(0);
  });
  it("does not blame the computer for a browser that draws 30 times a second to save power", () => {
    const w = new Watch();
    for (let i = 0; i < 80; i++) w.idle(33.3);
    expect(run(w, 33.4, 60)).toBe(0);
    expect(run(w, 60, 8)).toBe(1);
  });
});
