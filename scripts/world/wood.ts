// Asks the photograph where trees stand and writes public/world/wood.bin:
//   pnpm exec tsx scripts/world/wood.ts <folder> && pnpm exec tsx scripts/world/files.ts
// The folder holds base and strip as .avif from scripts/world/build.py, or, for the trees as they have always stood, as .jpg from
// v0.8 (git show v0.8:public/world/base.jpg). A browser unpacks them, because the trees of v0.8 were placed by what it saw.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { world } from "../../test/world";
import { simulate } from "../../src/physics/flight";
import { byPhoto, LATTICE, plant, TREE } from "../../src/scene/wood";
import type { Grows } from "../../src/scene/wood";
import { SIZE, STRIP } from "../../src/world/terrain";
import { packWood, readWood } from "../../src/world/woodfile";

const from = process.argv[2]!;
const b = await chromium.launch({ channel: "chrome", headless: true });
const p = await b.newPage();
const open = async (name: string) => {
  const kind = existsSync(`${from}/${name}.jpg`) ? "jpg" : "avif";
  const [w, h, parts] = await p.evaluate(async (data) => {
    const blob = await (await fetch(data)).blob();
    const i = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const c = new OffscreenCanvas(i.width, i.height).getContext("2d", { willReadFrequently: true })!;
    c.drawImage(i, 0, 0);
    const d = c.getImageData(0, 0, i.width, i.height).data;
    const parts: string[] = [];
    for (let k = 0; k < d.length; k += 49152) parts.push(btoa(String.fromCharCode(...d.subarray(k, k + 49152))));
    return [i.width, i.height, parts] as const;
  }, `data:image/${kind === "jpg" ? "jpeg" : kind};base64,${readFileSync(`${from}/${name}.${kind}`).toString("base64")}`);
  return { w, h, d: Buffer.concat(parts.map((s) => Buffer.from(s, "base64"))) };
};
const [base, strip] = [await open("base"), await open("strip")];
await b.close();
const at = (i: typeof base, u: number, v: number): [number, number, number] => {
  const k = (Math.min(i.h - 1, Math.max(0, Math.floor(v * i.h))) * i.w + Math.min(i.w - 1, Math.max(0, Math.floor(u * i.w)))) * 4;
  return [(i.d[k]! / 255) ** 2.2, (i.d[k + 1]! / 255) ** 2.2, (i.d[k + 2]! / 255) ** 2.2];
};
const photo = byPhoto((x, z) => {
  const [u, v] = [(x - STRIP.x) / STRIP.w, (z - STRIP.z) / STRIP.d];
  return u > 0.01 && u < 0.99 && v > 0.03 && v < 0.97 ? at(strip, u, v) : at(base, x / SIZE + 0.5, z / SIZE + 0.5);
});

const t = world();
const land = simulate(t).samples.at(-1)!.p;
// what it said of every spot, then only of those where a tree came of it
const said: number[] = [];
const where: string[] = [];
const ask: Grows = (x, z, keep) => {
  where.push(`${x} ${z}`);
  const g = photo(x, z, keep);
  said.push(g);
  return g;
};
const trees = plant(t, ask, land);
const stood = new Set<string>();
for (let i = 0; i < trees.length; i += TREE) stood.add(`${trees[i]} ${trees[i + 2]}`);
const file = packWood(Uint8Array.from(said, (g, i) => (stood.has(where[i]!) ? g : 0)));
const again = plant(t, readWood(file, LATTICE), land);
if (!Buffer.from(again.buffer).equals(Buffer.from(trees.buffer))) throw new Error("the file does not give the same wood");
writeFileSync(new URL("../../public/world/wood.bin", import.meta.url), file);
console.log(trees.length / TREE, "trees,", (file.length / 1e3).toFixed(0), "KB,", createHash("sha1").update(new Uint8Array(trees.buffer)).digest("hex"));
