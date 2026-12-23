import { describe, expect, it } from "vitest";
import { FILES } from "../src/world/files";
import { fetcher, Missing } from "../src/world/fetch";
import type { Name } from "../src/world/fetch";
import { run, take } from "../src/steps";
import type { Steps } from "../src/steps";

const names = Object.keys(FILES) as Name[];
/** A server: brings a file in two halves, or fails as told. */
const server = (how: (name: Name, time: number) => "fine" | "cut" | "gone" = () => "fine") => {
  const log: Name[] = [];
  let open = 0;
  let most = 0;
  const get = async (name: Name, came: (n: number) => void) => {
    log.push(name);
    most = Math.max(most, ++open);
    try {
      await new Promise((r) => setTimeout(r, 1));
      const what = how(name, log.filter((n) => n === name).length);
      if (what === "gone") throw new Missing(`Could not load ${name} (404).`);
      const half = FILES[name][0] >> 1;
      came(half);
      if (what === "cut") throw new TypeError("network error");
      came(FILES[name][0] - half);
      return new Blob([name]);
    } finally {
      open--;
    }
  };
  return { get, log, most: () => most };
};

describe("the download", () => {
  it("is on its way before the thread is free again", () => {
    const s = server();
    const get = fetcher(() => {}, s.get, 1);
    for (const n of names) void get(n);
    expect(s.log).toEqual(names.slice(0, 3));
  });
  it("goes in the order asked, three at a time, and tells the share of bytes that is here", async () => {
    const s = server();
    const told: number[] = [];
    const get = fetcher((p) => told.push(p), s.get, 1);
    const all = await Promise.all(names.map((n) => get(n)));
    expect(await all[3]!.text()).toBe(names[3]);
    expect(s.log).toEqual(names);
    expect(s.most()).toBe(3);
    expect(told).toEqual([...told].sort((a, b) => a - b));
    expect(told.at(-1)).toBe(1);
  });
  it("tries again when the connection breaks, and counts no byte twice", async () => {
    const s = server((n, time) => (n === "far.bin" && time < 3 ? "cut" : "fine"));
    let last = 0;
    const get = fetcher((p) => (last = p), s.get, 1);
    await Promise.all(names.map((n) => get(n)));
    expect(s.log.filter((n) => n === "far.bin").length).toBe(3);
    expect(last).toBe(1);
  });
  it("gives up with words for the player, and still brings the rest", async () => {
    const s = server((n) => (n === "far.bin" ? "cut" : n === "wood.bin" ? "gone" : "fine"));
    const get = fetcher(() => {}, s.get, 1);
    const r = await Promise.allSettled(names.map((n) => get(n)));
    const why = (n: Name) => (r[names.indexOf(n)] as PromiseRejectedResult).reason.message;
    expect(why("far.bin")).toBe("Could not load far.bin: the connection was lost. Reload the page to try again.");
    expect(why("wood.bin")).toBe("Could not load wood.bin (404).");
    expect(s.log.filter((n) => n === "wood.bin").length).toBe(1);
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(names.length - 2);
  });
});

describe("steps", () => {
  it("run in order, wait for what is on its way and let others have their turn", async () => {
    const said: string[] = [];
    function* some(): Steps<number> {
      yield "first";
      const n = yield* take(new Promise<number>((r) => setTimeout(() => r(20), 5)));
      yield "second";
      return n + 1;
    }
    let other = 0;
    const id = setInterval(() => other++, 0);
    expect(await run(some(), (name) => said.push(name))).toBe(21);
    clearInterval(id);
    expect(said).toEqual(["first", "second"]);
    expect(other).toBeGreaterThan(0);
  });
  it("end with whatever goes wrong in them or in what they wait for", async () => {
    function* bad(): Steps {
      yield* take(Promise.reject(new Error("lost")));
    }
    await expect(run(bad())).rejects.toThrow("lost");
  });
});
