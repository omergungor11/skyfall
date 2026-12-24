import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { world } from "./world";
import { simulate } from "../src/physics/flight";
import { Solids } from "../src/play/hit";
import { Player } from "../src/play/player";
import { Walls } from "../src/play/walls";
import { bounds, parseShapes } from "../src/scene/crags";
import { packStones, placeStones, readStones } from "../src/scene/stones";
import { LATTICE, plant, TREE } from "../src/scene/wood";
import { survey } from "../src/world/cliff";
import { ROUTES } from "../src/world/routes";
import { openWalls, readPart } from "../src/world/wallfile";
import { readWood } from "../src/world/woodfile";

const file = (n: string) => new Uint8Array(readFileSync(new URL(`../public/world/${n}`, import.meta.url)));

/** Everything a player can hit, as the page puts it together: walls, crags, boulders and trunks. */
export const full = (terrain = world()) => {
  const film = simulate(terrain);
  const { parts, crags } = openWalls(file(terrain.route.walls).buffer);
  const walls = new Walls(survey(terrain, film.samples.map((s) => s.p)), parts.flatMap((p) => readPart(p)));
  const shapes = parseShapes(new Uint8Array(gunzipSync(file("crags.bin"))));
  const stones = readStones(packStones(placeStones(terrain, film)));
  const old = terrain.route === ROUTES.a ? terrain : world(); // one wood for every route, as in world/ground.ts
  const trees = plant(old, readWood(file("wood.bin"), LATTICE), (old === terrain ? film : simulate(old)).samples.at(-1)!.p);
  const trunks = Array.from({ length: trees.length / TREE }, (_, i) => ({ x: trees[i * TREE]!, y: trees[i * TREE + 1]!, z: trees[i * TREE + 2]!, size: trees[i * TREE + 3]! }));
  const boxes = crags.map((k) => ({ k, b: bounds(k, shapes[k.shape]!) }));
  const solids = new Solids({ walls, crags: crags.map((k) => ({ k, s: shapes[k.shape]! })), stones, trunks });
  return { terrain, film, solids, boxes, player: () => new Player(terrain, boxes, solids) };
};
