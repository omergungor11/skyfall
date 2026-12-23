import { Director } from "./film/director";
import { built, createContext } from "./gfx/gl";
import type { GL } from "./gfx/gl";
import { SUN } from "./gfx/glsl";
import { Renderer } from "./gfx/renderer";
import type { Flight } from "./physics/flight";
import { Player } from "./play/player";
import { Walls } from "./play/walls";
import { SHADE } from "./scene/things";
import { run, take } from "./steps";
import type { Steps } from "./steps";
import { loadWorld } from "./world/load";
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
  const player = new Player(terrain, r.crags.boxes, r.solids(walls));
  yield "player";
  yield* built(gl);
  return { gl, r, terrain, flight, director, player };
}

const ASKED = new URLSearchParams(location.search);
/** `?steps` prints what each step took on this thread. */
const LOUD = ASKED.has("steps");

export const boot = async (canvas: HTMLCanvasElement, say: (words: string) => void): Promise<Game & { reveal: () => void }> => {
  const reveal = ASKED.has("bare") ? () => {} : curtain(canvas);
  const gl = createContext(canvas);
  const world = loadWorld((p) => say(p < 1 ? `Loading the mountain, ${Math.round(p * 100)}%` : "Building the mountain"), SHADE, SUN);
  // one piece that fails ends the start at once, whatever step it is at
  const all = Promise.all([world.ground, world.noise, world.body, world.wood, world.shapes, world.pics, world.scans, world.walls, ...Object.values(world.photo)]);
  const game = run(steps(gl, world), LOUD ? (name, ms) => console.log(`[step] ${performance.now().toFixed(0)} ms: ${name} took ${ms.toFixed(0)}`) : undefined);
  await Promise.race([all, game]);
  return { ...(await game), reveal };
};
