import type { Vec3 } from "../math/vec";
import type { Name } from "./fetch";

/** A way down the mountain: plain data, so that it reaches the workers inside the Terrain. */
export interface Route {
  id: string;
  /** Where the line is measured from, and metres past that where the slope breaks off into the valley; it heads towards +x. */
  from: number;
  end: number;
  /** The way of the jump, level and of length one. */
  leap: Vec3;
  /** The feet stand at the best edge in this box: x from and to, z from and to. */
  seek: [number, number, number, number];
  /** Lateral offset of the line every 40 m. */
  line: readonly number[];
  /** Where the parachute heads for: x and z. */
  target: [number, number];
  /** Metres past `from` that loose rock reaches, where the slope runs out into the meadow, and between which its large blocks stand. */
  rubble: { reach: number; foot: number; blocks: [number, number]; small: number };
  /** Metres above the meadow at which the parachute is due, and at which it is if the ground is already near. */
  pull: [number, number];
  /** The walls carved round this line. */
  walls: Name;
  /** Whether there is a film of it. */
  film: boolean;
}

/** From the top of the face; the film's. Its line was searched offline for slopes a wingsuit can follow closely. */
const a: Route = {
  id: "a",
  from: -2500,
  end: 2290,
  leap: [Math.cos(0.7), 0, -Math.sin(0.7)], // off a sheer wall at an angle to the line, then curving into it
  seek: [-2050, -2010, 115, 155],
  line: [0, 0, 0, 2, 4, 5, -4, -20, -36, -45, -49, -50, -50, -50, -50, -50, -51, -52, -56, -59, -60, -58, -51, -38, -22, -8, 0, 8, 17, 24, 21, 8, -10, -28, -41, -48, -50, -50, -50, -50, -50, -50, -51, -52, -56, -59, -60, -60, -60, -60, -60, -58, -55, -51, -49, -51, -54, -64, -79, -91, -91, -78, -60, -40, -20, 0, 20, 40, 58, 71, 78, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80, 80],
  target: [450, -308],
  rubble: { reach: 3000, foot: 2350, blocks: [450, 2350], small: 2600 },
  pull: [330, 620],
  walls: "walls.bin",
  film: true,
};

/** From the lip of the lower cliff, which the long way passes over: a short, steep drop to the same meadow. */
const b: Route = {
  id: "b",
  from: -230,
  end: 60,
  leap: [Math.cos(0.24), 0, Math.sin(0.24)], // of 92 who only glide, 88 get past the rib below: a few degrees either way and more of them do not
  seek: [-236, -224, -331, -319],
  line: [-325, -315, -300, -288, -280, -278, -280, -284, -288, -292, -296, -300, -296, -290, -282, -274, -268, -262, -262, -262, -262, -262],
  target: [460, -262], // no tree within 29 m
  rubble: { reach: 730, foot: 420, blocks: [140, 420], small: 760 },
  pull: [330, 330],
  walls: "walls-b.bin",
  film: false,
};

export const ROUTES = { a, b } as const satisfies Record<string, Route>;
export type RouteId = keyof typeof ROUTES;
/** The route a page address asks for, `?route=`; another one opens the page again, as another level does (D-012). */
export const routeOf = (search: string): RouteId => {
  const id = new URLSearchParams(search).get("route");
  return id && Object.hasOwn(ROUTES, id) ? (id as RouteId) : "a";
};
