import type { Vec3 } from "../math/vec";
import { simulate } from "../physics/flight";
import type { Flight } from "../physics/flight";
import { LATTICE, plant, shadeOf } from "../scene/wood";
import { packStones, placeStones } from "../scene/stones";
import { drape } from "../scene/water";
import type { Ribbons } from "../scene/water";
import { survey } from "./cliff";
import type { Lay } from "./cliff";
import { assemble } from "./terrain";
import type { Terrain } from "./terrain";
import { ROUTES } from "./routes";
import type { RouteId } from "./routes";
import { readWood } from "./woodfile";

// What is worked out from the heights before anything can be built. Workers do it; the page itself only if they fail.

export const open = async (b: Blob): Promise<Uint8Array> => {
  // some servers already undo gzip on the way
  const head = new Uint8Array(await b.slice(0, 2).arrayBuffer());
  const s = head[0] === 0x1f && head[1] === 0x8b ? b.stream().pipeThrough(new DecompressionStream("gzip")) : b.stream();
  return new Uint8Array(await new Response(s).arrayBuffer());
};
export interface Heights { base: Blob; strip: Blob; far: Blob; route?: RouteId }
const heights = async (f: Heights): Promise<Terrain> => {
  const [base, strip, far] = await Promise.all([open(f.base), open(f.strip), open(f.far)]);
  return assemble(base, strip, far, ROUTES[f.route ?? "a"]);
};

export interface Ground { terrain: Terrain; flight: Flight; lay: Lay }
export const layGround = async (f: Heights): Promise<Ground> => {
  const terrain = await heights(f);
  const flight = simulate(terrain);
  return { terrain, flight, lay: survey(terrain, flight.samples.map((s) => s.p)) };
};

/** `side`: of the picture of the shade; `sun`: which way it stands */
export interface Seeds { heights: Heights; wood: Blob; side: number; sun: Vec3 }
/** What stands, lies and runs on the ground: the boulders as packStones() has them, the streams as drape() does. */
export interface Wood { trees: Float64Array<ArrayBuffer>; shade: Uint8Array<ArrayBuffer>; stones: Float32Array<ArrayBuffer>; water: Ribbons }
export const plantWood = async (f: Seeds): Promise<Wood> => {
  const t = await heights(f.heights);
  const flight = simulate(t);
  // one wood for every route: it was fitted to the film's ground and landing, and one tree more or less would shift all that follow
  const old = t.route === ROUTES.a ? t : await heights({ ...f.heights, route: "a" });
  const glade = (old === t ? flight : simulate(old)).samples.at(-1)!.p;
  const trees = plant(old, readWood(new Uint8Array(await f.wood.arrayBuffer()), LATTICE), glade) as Float64Array<ArrayBuffer>;
  return { trees, shade: shadeOf(trees, f.sun, f.side) as Uint8Array<ArrayBuffer>, stones: packStones(placeStones(t, flight)), water: drape(t) };
};
