// Carves the walls and hangs the crags of a route, as the browser would without the file, and writes its file in public/world:
//   pnpm exec tsx scripts/world/walls.ts [route ...] && pnpm exec tsx scripts/world/files.ts
// Every route when none is named.
// Run it whenever the terrain, the flight, world/cliff.ts or the placing in scene/crags.ts changes; test/files.test.ts says so.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { world } from "../../test/world";
import { simulate } from "../../src/physics/flight";
import { parseShapes, placeCrags } from "../../src/scene/crags";
import { columns, mesh, survey } from "../../src/world/cliff";
import type { Chunk } from "../../src/world/cliff";
import { ROUTES } from "../../src/world/routes";
import { packWalls } from "../../src/world/wallfile";
import type { Raw } from "../../src/world/wallfile";

const PARTS = 4; // read side by side
const at = (n: string) => new URL(`../../public/world/${n}`, import.meta.url);
const asked = process.argv.slice(2);
for (const route of Object.values(ROUTES)) {
  if (asked.length && !asked.includes(route.id)) continue;
  const t = world(route);
  const flight = simulate(t);
  const lay = survey(t, flight.samples.map((s) => s.p));
  const list: { k: Chunk; raw: Raw }[] = [];
  for (const [a, c] of columns(lay)) {
    const raws: Raw[] = [];
    const chunks = mesh(lay, a, c, (live, f, tri) => raws.push({ live: [...live], tri, rock: Uint8Array.from(f, (v) => (v !== v ? 2 : v > 0 ? 1 : 0)) }));
    chunks.forEach((k, i) => list.push({ k, raw: raws[i]! }));
  }
  const crags = placeCrags(t, flight, parseShapes(new Uint8Array(gunzipSync(readFileSync(at("crags.bin"))))), lay);
  const out = packWalls(list, crags, PARTS);
  writeFileSync(at(route.walls), out);
  console.log(route.id, list.length, "chunks,", crags.length, "crags,", (out.length / 1e6).toFixed(2), "MB");
}
