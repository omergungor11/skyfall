import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { world } from "./world";
import { simulate } from "../src/physics/flight";
import { parseShapes, placeCrags } from "../src/scene/crags";
import { packStones, placeStones, readStones } from "../src/scene/stones";
import { LATTICE, plant, TREE } from "../src/scene/wood";
import { columns, mesh, survey } from "../src/world/cliff";
import type { Chunk } from "../src/world/cliff";
import { FILES } from "../src/world/files";
import { openWalls, readPart } from "../src/world/wallfile";
import { readWood } from "../src/world/woodfile";

const dir = new URL("../public/world/", import.meta.url);
const file = (n: string) => new Uint8Array(readFileSync(new URL(n, dir)));
const sha = (a: ArrayBufferView | ArrayBuffer) => createHash("sha1").update(ArrayBuffer.isView(a) ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength) : new Uint8Array(a)).digest("hex");
const terrain = world();
const flight = simulate(terrain);

describe("what is downloaded", () => {
  it("is listed with its size and hash: run scripts/world/files.ts after changing a file", () => {
    const names = readdirSync(dir).filter((n) => !n.endsWith(".md")).sort();
    expect(Object.fromEntries(names.map((n) => [n, [file(n).length, sha(file(n)).slice(0, 8)]]))).toEqual(FILES);
  });
  it("gives the heights of v0.8 to the last bit", () => {
    expect([terrain.h, terrain.strip, terrain.far].map(sha)).toEqual(["2235b5adad747e541ce2c7394f1f8d7c74ae84c2", "29de7d4e2cf8fab957df3ba8a9297f105c1a144d", "3c97481aab561bfd8ffcbe39ee51cc53598695b5"]);
  });
  it("gives the walls and crags that would be worked out here: run scripts/world/walls.ts after changing how", () => {
    const { parts, crags } = openWalls(file("walls.bin").buffer);
    const lay = survey(terrain, flight.samples.map((s) => s.p));
    expect(crags).toEqual(placeCrags(terrain, flight, parseShapes(new Uint8Array(gunzipSync(file("crags.bin")))), lay));
    const told = (k: Chunk) => ({ ...k, v: sha(k.v), i: sha(k.i) });
    const read = parts.flatMap((p) => readPart(p));
    let n = 0;
    for (const [a, c] of columns(lay)) for (const k of mesh(lay, a, c)) expect(told(read[n++]!)).toEqual(told(k));
    expect(read.length).toBe(n);
  }, 180_000);
  it("plants the wood as v0.8 saw it in the photographs", () => {
    // the hash is of the trees planted from v0.8's own pictures, as Chrome unpacks them
    const trees = plant(terrain, readWood(file("wood.bin"), LATTICE), flight.samples.at(-1)!.p);
    expect(trees.length / TREE).toBe(183365);
    expect(sha(trees)).toBe("9746f23394a7b4a1bf2d9ac2673695419f26d126");
  });
  it("hands boulders over as they are", () => {
    const stones = placeStones(terrain, flight);
    expect(readStones(packStones(stones))).toEqual(stones);
  });
});
