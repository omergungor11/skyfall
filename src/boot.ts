import { Director } from "./film/director";
import { built, createContext } from "./gfx/gl";
import type { GL } from "./gfx/gl";
import { SUN } from "./gfx/glsl";
import { Renderer } from "./gfx/renderer";
import type { Flight } from "./physics/flight";
import { Course, gatesOf } from "./play/gates";
import { Player } from "./play/player";
import { Walls } from "./play/walls";
import { SHADE } from "./scene/things";
import { run, take } from "./steps";
import type { Steps } from "./steps";
import { loadWorld } from "./world/load";
import { routeOf, ROUTES } from "./world/routes";
import { T } from "./ui/text";
import type { World } from "./world/load";
import type { Terrain } from "./world/terrain";

/** A picture of the menu's first view stands in for it until that can be drawn: as high as the window and with the same bars, so that nothing jumps. */
const curtain = (canvas: HTMLCanvasElement) => {
  const i = new Image();
  i.alt = "";
  i.src = `${import.meta.env.BASE_URL}title.webp`;
  i.style.cssText = "position:fixed; top:0; left:50%; height:100%; transform:translateX(-50%); clip-path:inset(max(0px, 50vh - 50vw/2.39) 0); transition:opacity .8s";
  canvas.after(i);
  return () => {
    i.style.opacity = "0";
    setTimeout(() => i.remove(), 1000);
  };
};

export interface Game { gl: GL; r: Renderer; terrain: Terrain; flight: Flight; director: Director; player: Player }

/** All that has to be in place before anyone may fly, in order. A new piece is a line here or in Renderer.build, and a yield after it. */
function* steps(gl: GL, world: World): Steps<Game> {
  const r = new Renderer(gl);
  yield* r.build(world);
  const { terrain, flight, lay } = yield* take(world.ground);
  const { chunks } = yield* take(world.walls);
  const director = new Director(flight, terrain);
  yield "film";
  const walls = chunks ? new Walls(lay, chunks) : undefined;
  yield "walls to hit";
  const solids = r.solids(walls);
  const player = new Player(terrain, r.crags.boxes, solids);
  player.course = new Course(gatesOf(flight, terrain, solids));
  yield "player";
  yield* built(gl);
  return { gl, r, terrain, flight, director, player };
}

const ASKED = new URLSearchParams(location.search);
/** `?steps` prints when each piece came and what each step took on this thread. */
const LOUD = ASKED.has("steps");

export const boot = async (canvas: HTMLCanvasElement, say: (words: string) => void): Promise<Game & { reveal: () => void }> => {
  const route = routeOf(location.search);
  const reveal = ASKED.has("bare") || !ROUTES[route].film ? () => {} : curtain(canvas); // the picture is of the film's cliff
  const gl = createContext(canvas);
  let over = false; // what is still coming in must not talk over the message of a failure
  const world = loadWorld((p) => over || say(p < 1 ? T.loading(Math.round(p * 100)) : T.building), SHADE, SUN, route);
  const { photo, ...rest } = world;
  const pieces = Object.entries({ ...rest, ...photo }) as [string, Promise<unknown>][];
  const tell = (words: string) => LOUD && console.log(`[step] ${performance.now().toFixed(0)} ms: ${words}`);
  for (const [name, p] of pieces) void p.then(() => tell(`${name} is here`), () => {});
  // one piece that fails ends the start at once, whatever step it is at
  const all = Promise.all(pieces.map(([, p]) => p));
  const game = run(steps(gl, world), (name, ms) => tell(`${name} took ${ms.toFixed(0)}`));
  await Promise.race([all, game]).finally(() => (over = true));
  return { ...(await game), reveal };
};
