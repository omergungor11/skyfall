import { Q } from "../gfx/quality";
import type { Vec3 } from "../math/vec";
import type { BodyMesh } from "../scene/body";
import { carveCliffs } from "../scene/cliffs";
import { parseShapes, placeApart, placeCrags } from "../scene/crags";
import type { Crag, Shape } from "../scene/crags";
import { noises } from "../scene/noises";
import type { Noises } from "../scene/noises";
import type { Chunk } from "./cliff";
import { FILES } from "./files";
import { layGround, open, plantWood } from "./ground";
import type { Ground, Heights, Seeds, Wood } from "./ground";
import { openWalls, readPart } from "./wallfile";
import type { Part } from "./wallfile";
import { ask, share } from "./work";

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

export type Name = keyof typeof FILES;
export class Missing extends Error {}
/** Files asked for at the same time: few, or the first would come hardly sooner than the last. */
const ABREAST = 3;
/** Seconds without a byte before a file is asked for again, and how often it is asked for in all. */
const STALLED = 20;
const TRIES = 3;

const once = async (name: Name, came: (bytes: number) => void): Promise<Blob> => {
  const stop = new AbortController();
  let id: ReturnType<typeof setTimeout> | undefined;
  const alive = () => (clearTimeout(id), (id = setTimeout(() => stop.abort(), STALLED * 1000)));
  alive();
  try {
    // the hash changes with the file, so whatever a browser or a server has kept of an older one is passed by
    const r = await fetch(`${import.meta.env.BASE_URL}world/${String(name)}?${FILES[name][1]}`, { signal: stop.signal });
    if (!r.ok) throw new Missing(`Could not load ${String(name)} (${r.status}).`);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (const from = r.body!.getReader(); ; ) {
      const { done, value } = await from.read();
      if (done) break;
      alive();
      came(value.length);
      parts.push(value);
    }
    return new Blob(parts, { type: r.headers.get("content-type") ?? "" });
  } finally {
    clearTimeout(id);
  }
};

/**
 * Fetches files in the order they are asked for, a few at a time. A lost connection is tried again, a file that is not there is not.
 * `progress` hears how much of all that has been asked for is here, 0 to 1.
 */
export const fetcher = (progress: (share: number) => void, get = once, pause = 1000) => {
  const line: (() => Promise<void>)[] = [];
  let busy = 0;
  let want = 0;
  let have = 0;
  const next = () => {
    while (busy < ABREAST && line.length) busy++, void line.shift()!().then(() => (busy--, next()));
  };
  return (name: Name): Promise<Blob> => {
    want += FILES[name][0];
    return new Promise((ok, no) => {
      line.push(async () => {
        for (let i = 1; ; i++) {
          let mine = 0;
          try {
            return ok(await get(name, (n) => ((mine += n), (have += n), progress(Math.min(1, have / want)))));
          } catch (e) {
            have -= mine;
            if (e instanceof Missing) return no(e);
            if (i === TRIES) return no(new Error(`Could not load ${String(name)}: the connection was lost. Reload the page to try again.`));
            await new Promise((r) => setTimeout(r, pause * i));
          }
        }
      });
      queueMicrotask(next); // once all that is asked for in one go stands in line
    });
  };
};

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
  return { chunks: (read ?? parts.map(readPart)).flat(), crags };
};
/** The same worked out here, which takes several times as long. */
const carveWalls = async ({ terrain, flight, lay }: Ground, shapes: Shape[]) => {
  const [chunks, crags] = await Promise.all([carveCliffs(lay), placeApart(terrain, flight, shapes, lay)]);
  // without carved walls the crags sit on the grid's, and those are what a player hits
  return { chunks, crags: chunks ? crags : placeCrags(terrain, flight, shapes, { ...lay, mask: new Uint8Array(lay.mask.length) }) };
};

/** Sends for everything at once. `side` and `sun` are for the shade of the wood. */
export const loadWorld = (progress: (share: number) => void, side: number, sun: Vec3): World => {
  const get = fetcher(progress);
  const picture = async (name: Name) => {
    const b = await get(name);
    return createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }).catch(() => {
      throw new Error(`Could not open ${String(name)}. This browser may be too old for AVIF pictures.`);
    });
  };
  // in the order they stand in line: first whatever still takes long once it is here
  const files = Promise.all([get("base.bin"), get("strip.bin"), get("far.bin")]).then(([base, strip, far]): Heights => ({ base, strip, far }));
  const seeds = Promise.all([files, get("wood.bin")]).then(([heights, wood]): Seeds => ({ heights, wood, side, sun }));
  const shapes = get("crags.bin").then(open).then(parseShapes);
  const file = get("walls.bin");
  const photo = { base: picture(Q.coarse.photo ? "base-half.avif" : "base.avif"), strip: picture("strip.avif"), far: picture("far.avif") };
  const ground = files.then((f) => ask<Ground>("Laying the ground", helper.ground, f, () => layGround(f)));
  return {
    ground,
    noise: ask<Noises>("Making noise", helper.noise, undefined, noises),
    body: ask<BodyMesh>("Shaping the pilot", helper.body, undefined, async () => (await import("../scene/body")).buildBody()),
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
