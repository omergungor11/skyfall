// How much this computer is asked for: one table, read once when the page opens. Changing the level reloads the page.
// "high" is the picture as it was before there were levels. Whoever owns a part adds its numbers here, for all three levels at once.

import { isLevel, LEVELS } from "./level";
import type { Level } from "./level";
import { settled } from "./choice";
export { isLevel, LEVELS };
export type { Level };

export interface Quality {
  level: Level;
  /** most device pixels per page pixel, and the share of the output's width and height the live scene is drawn at */
  sharp: number;
  scale: number;
  /** steps of the ray marches: clouds, light shafts, screen-space sun shadow */
  clouds: number;
  shafts: number;
  sunSteps: number;
  /** side of the pilot's shadow map */
  shadow: number;
  /** metres to which a tree is drawn with all its branches, then with fewer, then not at all (flat cards between) */
  trees: { near: number; mid: number; gone: number };
  /** grass blades along one side of the lattice round the camera */
  blades: number;
  /** share of the ground's small stuff that is laid out, and of the distance it is seen from */
  scree: { share: number; reach: number };
  /** finest level the carved walls are drawn at: 0 is one metre, 1 two, 2 four. What a player hits stays the finest */
  cliffs: 0 | 1 | 2;
  /** occlusion: directions, and samples along each; 0 leaves only the screen-space sun shadow */
  ao: readonly [dirs: number, taps: number];
  /** reach of the filter that takes the grain out of occlusion, in pixels */
  calm: number;
  /** colour fringes towards the edge of the picture, and glow gathered from sixteen places at each size instead of four */
  fringe: boolean;
  /** glow: sizes it is gathered at, the first being the output halved this many times */
  bloom: { sizes: number; from: number };
  /** the lens: samples of motion blur and of depth of field. Without both that pass is left out */
  lens: readonly [streak: number, focus: number];
  /** neighbours the history looks at, 9 or 5, and whether it is kept in 4 bytes a pixel instead of 8 */
  taa: { near: 5 | 9; packed: boolean };
  /** high cloud in the sky: with rippled patches and the finest fibres, or without */
  cirrus: boolean;
  /** the pilot: size of the body's cells (1 is the finest), and the grid of each wing */
  pilot: { cell: number; wing: readonly [along: number, across: number] };
}

/** The screen's own share: what each pass after the scene may cost. */
type Screen = Pick<Quality, "ao" | "calm" | "fringe" | "bloom" | "lens" | "taa" | "cirrus" | "pilot">;
const SCREEN: Record<Level, Screen> = {
  low: { ao: [0, 0], calm: 1, fringe: false, bloom: { sizes: 4, from: 2 }, lens: [0, 0], taa: { near: 5, packed: true }, cirrus: false, pilot: { cell: 1.8, wing: [30, 42] } },
  medium: { ao: [4, 2], calm: 2, fringe: true, bloom: { sizes: 6, from: 1 }, lens: [6, 10], taa: { near: 9, packed: false }, cirrus: true, pilot: { cell: 1.3, wing: [40, 56] } },
  high: { ao: [4, 3], calm: 2, fringe: true, bloom: { sizes: 6, from: 1 }, lens: [10, 18], taa: { near: 9, packed: false }, cirrus: true, pilot: { cell: 1, wing: [60, 84] } },
};

const TABLE: Record<Level, Omit<Quality, "level" | keyof Screen>> = {
  low: { sharp: 1, scale: 0.6, clouds: 32, shafts: 6, sunSteps: 8, shadow: 1024, trees: { near: 0, mid: 60, gone: 3500 }, blades: 0, scree: { share: 0.4, reach: 0.5 }, cliffs: 1 },
  medium: { sharp: 1.25, scale: 0.67, clouds: 42, shafts: 12, sunSteps: 14, shadow: 2048, trees: { near: 12, mid: 110, gone: 7000 }, blades: 180, scree: { share: 0.7, reach: 0.75 }, cliffs: 0 },
  high: { sharp: 1.5, scale: 0.75, clouds: 52, shafts: 18, sunSteps: 20, shadow: 2048, trees: { near: 22, mid: 170, gone: 7000 }, blades: 290, scree: { share: 1, reach: 1 }, cliffs: 0 },
};

export const qualityOf = (level: Level): Quality => ({ level, ...TABLE[level], ...SCREEN[level] });
/** Tests and workers have no page to ask and get "high". */
export const Q: Quality = qualityOf(settled());
