import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { fly, ringer } from "./bot";
import { full } from "./full";
import { world } from "./world";
import { Director } from "../src/film/director";
import { NEVER, Phase, simulate } from "../src/physics/flight";
import type { Sample } from "../src/physics/flight";
import { Course, gatesOf } from "../src/play/gates";
import { Solids } from "../src/play/hit";
import { Player } from "../src/play/player";
import { read, VERSION, write } from "../src/play/record";
import { scoreOf } from "../src/play/score";
import { Walls } from "../src/play/walls";
import { bounds, parseShapes, placeCrags } from "../src/scene/crags";
import { packStones, placeStones } from "../src/scene/stones";
import { LATTICE, plant, TREE } from "../src/scene/wood";
import { worldFiles } from "../src/ui/offline";
import { addressOf } from "../src/ui/pick";
import { T, WORDS } from "../src/ui/text";
import { columns, mesh, survey } from "../src/world/cliff";
import type { Chunk } from "../src/world/cliff";
import { FILES } from "../src/world/files";
import { plantWood } from "../src/world/ground";
import { routeOf, ROUTES } from "../src/world/routes";
import { couloir, heightAt, SEA, STRIP } from "../src/world/terrain";
import { openWalls, readPart } from "../src/world/wallfile";
import { readWood } from "../src/world/woodfile";

const file = (n: string) => new Uint8Array(readFileSync(new URL(`../public/world/${n}`, import.meta.url)));
const sha = (a: ArrayBufferView | ArrayBuffer) => createHash("sha1").update(ArrayBuffer.isView(a) ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength) : new Uint8Array(a)).digest("hex");

describe("a route", () => {
  it("is taken from the address, and is the film's when that names none we have", () => {
    for (const id of Object.keys(ROUTES)) expect(routeOf(`?route=${id}`)).toBe(id);
    for (const odd of ["", "?route=", "?route=zz", "?route=toString", "?level=low"]) expect(routeOf(odd)).toBe("a");
  });
  it("is plain data, so that workers can have it", () => {
    for (const r of Object.values(ROUTES)) {
      expect(structuredClone(r)).toEqual(r);
      expect(Math.hypot(...r.leap)).toBeCloseTo(1, 12);
    }
  });
  it("is chosen by address, and whatever else the address asks for stays", () => {
    expect(addressOf("http://x/y/?level=low&steps", "b")).toBe("http://x/y/?level=low&steps=&route=b");
    expect(addressOf("http://x/y/?route=b&level=low#z", "a")).toBe("http://x/y/?level=low#z");
    expect(addressOf("http://x/y/?lang=tr&embed&level=low&fps", "b")).toBe("http://x/y/?lang=tr&embed=&level=low&fps=&route=b");
    for (const id of Object.keys(ROUTES) as (keyof typeof ROUTES)[]) expect(routeOf(new URL(addressOf("http://x/?route=b", id)).search)).toBe(id);
  });
  it("is kept offline with its own walls and nobody else's, and with all the rest", () => {
    const all = Object.keys(FILES);
    expect(all.filter((n) => !worldFiles("a").includes(n as never))).toEqual(["walls-b.bin"]);
    expect(all.filter((n) => !worldFiles("b").includes(n as never))).toEqual(["walls.bin"]);
  });
  it("has its name and its height in both languages, and the words of a link say which cliff", () => {
    for (const w of Object.values(WORDS)) for (const [id, m] of [["a", /2[.,]300/], ["b", /730/]] as const) {
      expect(w.route[id].title).toMatch(m);
      expect(w.score.sentText("6,100", w.route[id].down)).toContain(w.route[id].down);
    }
    expect(WORDS.tr.score.sentText("6.100", WORDS.tr.route.b.down)).toBe("Jungfrau’nun alt uçurumundan 6.100 puan. İzle");
  });
});

const a = world();
const b = world(ROUTES.b);
const film = simulate(b);
const lay = survey(b, film.samples.map((s) => s.p));
const shapes = parseShapes(new Uint8Array(gunzipSync(file("crags.bin"))));
const long = simulate(a);

describe("the lower cliff", () => {
  it("changes the ground only where its own pilot stands, and the film's keeps no trace of it", () => {
    const [ex, , ez] = b.exit;
    expect([ex, ez]).toEqual([-224, -319]);
    expect(b.exit[1] + SEA).toBeCloseTo(1735.35, 1);
    expect(sha(b.h)).toBe(sha(a.h));
    for (let k = 0; k < a.strip.length; k++) {
      if (a.strip[k] === b.strip[k]) continue;
      const [x, z] = [STRIP.x + (k % STRIP.w) + 0.5, STRIP.z + Math.floor(k / STRIP.w) + 0.5];
      expect(Math.min(...[a.exit, b.exit].map((e) => Math.hypot(x - e[0], z - e[2])))).toBeLessThan(17);
    }
  });
  it("is flown from the edge to the meadow on its line", () => {
    const e = film.events;
    expect(e.deploy - e.exit).toBeGreaterThan(17);
    expect(e.deploy - e.exit).toBeLessThan(20);
    expect(film.minClearance).toBeGreaterThan(40);
    for (const s of film.samples) {
      if (s.phase !== Phase.Flight || s.p[0] > 200) continue;
      expect(Math.abs(s.p[2] - couloir(s.p[0] - ROUTES.b.from, ROUTES.b.line))).toBeLessThan(25);
    }
    const end = film.samples.at(-1)!;
    expect(e.end).toBeLessThan(NEVER);
    expect(Math.hypot(end.p[0] - 474, end.p[2] + 146)).toBeLessThan(3);
    expect(Math.abs(heightAt(b, end.p[0], end.p[2]) - heightAt(b, ...ROUTES.b.target))).toBeLessThan(12);
  });
  it("has no film, only the view behind the menu", () => {
    const d = new Director(film, b);
    expect(d.shots.map((s) => s.name)).toEqual(["range"]);
    const { eye } = d.shots[0]!.cam(0.5, 0.26);
    expect(eye[1]).toBeGreaterThan(heightAt(b, eye[0], eye[2]) + 1);
    expect(Math.hypot(eye[0] - b.exit[0], eye[2] - b.exit[2])).toBeLessThan(200);
  });
  it("is in a file of its own, small enough, with the walls that would be carved here without it: scripts/world/walls.ts", () => {
    expect(FILES["walls-b.bin"][0]).toBeLessThan(4e6);
    expect(new Set(Object.values(ROUTES).map((r) => r.walls)).size).toBe(Object.keys(ROUTES).length);
    const { parts, crags } = openWalls(file(ROUTES.b.walls).buffer);
    expect(crags).toEqual(placeCrags(b, film, shapes, lay));
    const told = (k: Chunk) => ({ ...k, v: sha(k.v), i: sha(k.i) });
    const read = parts.flatMap((p) => readPart(p));
    let n = 0;
    for (const [x, c] of columns(lay)) for (const k of mesh(lay, x, c)) expect(told(read[n++]!)).toEqual(told(k));
    expect(read.length).toBe(n);
  }, 180_000);
  it("stands in the same wood, with stones of its own", async () => {
    const at = (n: string) => new Blob([file(n)]);
    const w = await plantWood({ heights: { base: at("base.bin"), strip: at("strip.bin"), far: at("far.bin"), route: "b" }, wood: at("wood.bin"), side: 64, sun: [0, 1, 0] });
    expect(sha(w.trees)).toBe(sha(plant(a, readWood(file("wood.bin"), LATTICE), long.samples.at(-1)!.p)));
    expect(sha(w.stones)).toBe(sha(packStones(placeStones(b, film))));
    // none so near the edge that the pilot stands in it, none where the flight comes down
    for (let i = 0; i < w.trees.length; i += TREE)
      for (const p of [b.exit, film.samples.at(-1)!.p]) expect(Math.hypot(w.trees[i]! - p[0], w.trees[i + 2]! - p[2])).toBeGreaterThan(6);
  }, 60_000);
});

/** Someone with four keys: down the line, no nearer the ground than they like, pulls when told to, then to the open strip of the meadow. */
const person = (floor: number, air: number, aside: number) => (p: Player, s: Sample) => {
  const to = (dx: number, dz: number) => {
    const off = Math.atan2(s.v[0] * dz - s.v[2] * dx, s.v[0] * dx + s.v[2] * dz);
    return Math.abs(off) < 0.07 ? 0 : Math.sign(off);
  };
  const { line, from, target } = p.flight.exit[0] === b.exit[0] ? ROUTES.b : ROUTES.a;
  p.input.turn = p.input.pitch = 0;
  if (p.sim.phase === Phase.Flight) {
    const h = Math.hypot(s.v[0], s.v[2]) || 1;
    const x = s.p[0] + 110;
    p.input.turn = to(110, (x < target[0] ? couloir(x - from, line) + aside : target[1]) - s.p[2]);
    let need = -9;
    for (let d = 12; d <= 130; d += 7) need = Math.max(need, (heightAt(b, s.p[0] + (s.v[0] / h) * d, s.p[2] + (s.v[2] / h) * d) + air - s.p[1]) / d);
    p.input.pitch = Math.max(-1, Math.min(1, Math.round((need - s.v[1] / h) / 0.12)));
    if (p.hint(floor) === T.hint.open[0]) p.action();
  } else if (p.sim.phase === Phase.Canopy) {
    const [dx, dz] = [440 - s.p[0], -225 - s.p[2]]; // no trees from here to 100 m up the valley
    if (s.p[1] - floor < 88) p.input.turn = to(0.04 + Math.max(-1, Math.min(1, dx / 45)), 1);
    else p.input.turn = Math.hypot(dx - 6, dz - 165) > 45 ? to(dx - 6, dz - 165) : 1;
    if (s.agl < 14) p.input.turn = 0;
    p.input.pitch = s.agl < 7 ? 1 : 0;
  }
};
it("the lower cliff can be jumped and landed from by hand, with everything there that can be hit", () => {
  const { parts, crags } = openWalls(file(ROUTES.b.walls).buffer);
  const trees = plant(a, readWood(file("wood.bin"), LATTICE), long.samples.at(-1)!.p);
  const trunks = [];
  for (let i = 0; i < trees.length; i += TREE) if (trees[i]! > -500 && trees[i]! < 1100) trunks.push({ x: trees[i]!, y: trees[i + 1]!, z: trees[i + 2]!, size: trees[i + 3]! });
  const solids = new Solids({ walls: new Walls(lay, parts.flatMap((p) => readPart(p))), crags: crags.map((k) => ({ k, s: shapes[k.shape]! })), stones: placeStones(b, film), trunks });
  const boxes = crags.map((k) => ({ k, b: bounds(k, shapes[k.shape]!) }));
  const floor = heightAt(b, ...ROUTES.b.target);
  for (const [air, aside] of [[30, -10], [30, 0], [30, 25], [60, 0]] as const) {
    const p = new Player(b, boxes, solids);
    p.advance(1);
    expect(p.hint(floor)).toBe(T.hint.jump);
    p.action();
    const steer = person(floor, air, aside);
    const done = () => p.over || (p.sim.outcome !== "" && p.clock > p.flight.events.land + 1);
    for (let i = 0; i < 1500 && !done(); i++) (steer(p, p.flight.samples.at(-1)!), p.advance(0.1));
    const e = p.flight.events;
    expect(["landed", "hard"], `air ${air} aside ${aside}: hit ${p.sim.struck}`).toContain(p.sim.outcome);
    expect(e.deploy - e.exit).toBeGreaterThan(12);
    expect(e.deploy - e.exit).toBeLessThan(16);
  }
}, 120_000);

describe("a scored flight off the lower cliff", () => {
  const w = full(b);
  const { target } = ROUTES.b;
  const course = new Course(gatesOf(w.film, b, w.solids));
  const flown = (wait: number) => fly(w.player(), ringer(course, target, heightAt(b, ...target)), wait);
  it("has three gates, the same ones on a computer without walls, and the pilot by itself goes through them", () => {
    expect(course.gates.length).toBe(3);
    expect(gatesOf(w.film, b)).toEqual(course.gates);
    expect(course.passes(w.film).every((t) => t !== null)).toBe(true);
    expect(course.gates.every((g, i) => i === 0 || g.p[0] - course.gates[i - 1]!.p[0] > 100)).toBe(true);
  });
  it("goes through all of them with four keys and ends on its feet near the circle", () => {
    for (const wait of [1, 2.3, 4, 9, 12]) {
      const p = flown(wait);
      const s = scoreOf(p, course, target);
      expect(s.gates, `after ${wait} s on the edge`).toBe(3);
      expect(["landed", "hard"], `after ${wait} s: hit ${p.sim.struck}`).toContain(p.sim.outcome);
      expect(s.off).toBeLessThan(90);
    }
  }, 60_000);
  it("has its circle on open meadow", () => {
    const wood = plant(a, readWood(file("wood.bin"), LATTICE), long.samples.at(-1)!.p);
    let near = Infinity;
    for (let i = 0; i < wood.length; i += TREE) near = Math.min(near, Math.hypot(wood[i]! - target[0], wood[i + 2]! - target[1]));
    expect(near).toBeGreaterThan(25);
    for (let r = 0; r < 6.28; r += 0.4) expect(Math.abs(heightAt(b, target[0] + 10 * Math.cos(r), target[1] + 10 * Math.sin(r)) - heightAt(b, ...target))).toBeLessThan(2);
  });
  it("still flies where it flew when links of this version were first made: raise VERSION in record.ts when this fails", () => {
    const p = w.player();
    p.cue = read(KEPT)!;
    expect(p.cue.route).toBe("b");
    p.restart();
    while (!p.over && p.clock < 400) p.advance(1 / 60);
    const s = p.flight.samples.at(-1)!;
    expect([VERSION, p.sim.outcome, p.flight.samples.length, ...s.p.map((v) => Math.round(v * 100))]).toEqual(KEPT_END);
    expect(read(write(p.run))).toEqual(p.run);
  });
});

const KEPT = "AQFi9QGEHvy5A_3ABvrIAfeYA_Yg9TD4DPVQ9zD2BPUE9yj6bP0o_Dj7RPgk-hD5CPgo9TD2KPlU-iz5DPww-zj9HPsE-jj3OPp4_VT8MPks-KwB-Uj2jCf5XPaUBfmUAfbwAvm8D_z4Afm8Efwk-bwN9tgC-YAE-rAGGyA";
const KEPT_END: unknown[] = [1, "landed", 5390, 45630, 23211, -31987];
