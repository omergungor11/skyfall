import { Q } from "../gfx/quality";
import type { Vec3 } from "../math/vec";
import type { BodyMesh } from "../scene/body";
import { carveCliffs } from "../scene/cliffs";
import { parseShapes, placeApart, placeCrags } from "../scene/crags";
import type { Crag, Shape } from "../scene/crags";
import { noises } from "../scene/noises";
import type { Noises } from "../scene/noises";
import type { Chunk } from "./cliff";
import { get, heard, heights } from "./early";
import type { Name } from "./fetch";
import { layGround, open, plantWood } from "./ground";
import type { Ground, Heights, Seeds, Wood } from "./ground";
import { openWalls, readPart } from "./wallfile";
import type { Part } from "./wallfile";
import { ask, share } from "./work";
import { ROUTES } from "./routes";
import type { RouteId } from "./routes";

/** Everything the picture is built from, each piece on its way until its own moment. */
export interface World {
  ground: Promise<Ground>;
  noise: Promise<Noises>;
  body: Promise<BodyMesh>;
  photo: { base: Promise<ImageBitmap>; strip: Promise<ImageBitmap>; far: Promise<ImageBitmap> };
  scans: Promise<ImageBitmap[]>;
  /** scanned rock for the walls: its shapes and their detail maps */
  shapes: Promise<Shape[]>;
  pics: Promise<ImageBitmap[]>;
  wood: Promise<Wood>;
  /** the carved walls and the crags on them; without walls the crags sit on the grid */
  walls: Promise<{ chunks: Chunk[] | null; crags: Crag[] }>;
}

const helper = {
  ground: () => new Worker(new URL("./ground.worker.ts", import.meta.url), { type: "module" }),
  walls: () => new Worker(new URL("./walls.worker.ts", import.meta.url), { type: "module" }),
  noise: () => new Worker(new URL("../scene/noises.worker.ts", import.meta.url), { type: "module" }),
  body: () => new Worker(new URL("../scene/body.worker.ts", import.meta.url), { type: "module" }),
};

/** As the file has them. */
const readWalls = async (file: Blob) => {
  const { parts, crags } = openWalls(await file.arrayBuffer());
  const read = await share<Part, Chunk[]>("Reading the cliffs", parts.length, helper.walls, null, parts);
  return { chunks: (read ?? parts.map((p) => readPart(p))).flat(), crags };
};
/** The same worked out here, which takes several times as long. */
const carveWalls = async ({ terrain, flight, lay }: Ground, shapes: Shape[]) => {
  const [chunks, crags] = await Promise.all([carveCliffs(lay), placeApart(terrain, flight, shapes, lay)]);
  // without carved walls the crags sit on the grid's, and those are what a player hits
  return { chunks, crags: chunks ? crags : placeCrags(terrain, flight, shapes, { ...lay, mask: new Uint8Array(lay.mask.length) }) };
};

/** Sends for everything at once. `side` and `sun` are for the shade of the wood. */
export const loadWorld = (progress: (share: number) => void, side: number, sun: Vec3, route: RouteId = "a"): World => {
  heard.progress = progress;
  const picture = async (name: Name) => {
    const b = await get(name);
    return createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }).catch(() => {
      throw new Error(`Could not open ${String(name)}. This browser may be too old for AVIF pictures.`);
    });
  };
  // in the order they stand in line: first whatever still takes long once it is here
  const files = Promise.all(heights).then(([base, strip, far]): Heights => ({ base, strip, far, route }));
  const seeds = Promise.all([files, get("wood.bin")]).then(([heights, wood]): Seeds => ({ heights, wood, side, sun }));
  const shapes = get("crags.bin").then(open).then(parseShapes);
  const file = get(ROUTES[route].walls);
  const photo = { base: picture(Q.coarse.photo ? "base-half.avif" : "base.avif"), strip: picture("strip.avif"), far: picture("far.avif") };
  const ground = files.then((f) => ask<Ground>("Laying the ground", helper.ground, f, () => layGround(f)));
  return {
    ground,
    noise: ask<Noises>("Making noise", helper.noise, undefined, noises),
    body: ask<BodyMesh>("Shaping the pilot", helper.body, Q.pilot.cell, async () => (await import("../scene/body")).buildBody(Q.pilot.cell)),
    wood: seeds.then((s) => ask<Wood>("Planting the wood", helper.ground, s, () => plantWood(s))),
    shapes,
    walls: file.then(readWalls).catch(async (e: Error) => {
      console.warn(`${e.message} The cliffs are carved here instead.`);
      return carveWalls(...(await Promise.all([ground, shapes])));
    }),
    photo,
    scans: Promise.all([picture("scan0.avif"), picture("scan1.avif"), picture("scan2.avif"), picture("scan3.avif"), picture("scan4.avif")]),
    pics: Promise.all([picture("crag0.avif"), picture("crag1.avif"), picture("crag2.avif"), picture("crag3.avif")]),
  };
};
