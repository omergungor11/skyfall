// How much this computer is asked for: one table, read once when the page opens. Changing the level reloads the page.
// "high" is the picture as it was before there were levels. Whoever owns a part adds its numbers here, for all three levels at once.

export const LEVELS = ["low", "medium", "high"] as const;
export type Level = (typeof LEVELS)[number];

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
  /** metres to which a tree is drawn with all its branches, then with fewer; then as crossed cards, past `lone` as a single one, past `gone` not at all */
  trees: { near: number; mid: number; lone: number; gone: number };
  /** grass blades along one side of the lattice round the camera */
  blades: number;
  /** share of the ground's small stuff that is laid out, and of the distance it is seen from */
  scree: { share: number; reach: number };
  /** boulders and crags: how much larger on screen than on "high" one is before it takes a finer shape, and of the boulders too
   *  small to hit the share that is laid out, and of the distance they are seen from */
  rocks: { coarse: number; share: number; reach: number };
  /** finest level the carved walls are drawn at: 0 is one metre, 1 two, 2 four. What a player hits stays the finest */
  cliffs: 0 | 1 | 2;
  /** how many of the finest levels do without: the 8 km photograph, the baked light and slopes, the scans, the shade under the trees.
   *  strip: 1 packs the photograph under the flight as tightly as the others, 0 more carefully at twice the size */
  coarse: { photo: 0 | 1; bake: 0 | 1; scans: 0 | 1; strip: 0 | 1; shade: 0 | 1 };
  /** most taps along a grazing view, for every picture */
  aniso: number;
}

const TABLE: Record<Level, Omit<Quality, "level">> = {
  low: { sharp: 1, scale: 0.6, clouds: 20, shafts: 6, sunSteps: 8, shadow: 1024, trees: { near: 24, mid: 100, lone: 300, gone: 7000 }, blades: 0, scree: { share: 0.5, reach: 0.7 }, rocks: { coarse: 1.6, share: 0.5, reach: 0.4 }, cliffs: 1, coarse: { photo: 1, bake: 1, scans: 1, strip: 1, shade: 1 }, aniso: 2 },
  medium: { sharp: 1.25, scale: 0.67, clouds: 32, shafts: 12, sunSteps: 14, shadow: 2048, trees: { near: 50, mid: 160, lone: 900, gone: 7000 }, blades: 180, scree: { share: 0.75, reach: 0.85 }, rocks: { coarse: 1.25, share: 0.8, reach: 0.7 }, cliffs: 0, coarse: { photo: 0, bake: 0, scans: 0, strip: 1, shade: 0 }, aniso: 4 },
  high: { sharp: 1.5, scale: 0.75, clouds: 52, shafts: 18, sunSteps: 20, shadow: 2048, trees: { near: 90, mid: 200, lone: 1e5, gone: 7000 }, blades: 290, scree: { share: 1, reach: 1 }, rocks: { coarse: 1, share: 1, reach: 1 }, cliffs: 0, coarse: { photo: 0, bake: 0, scans: 0, strip: 0, shade: 0 }, aniso: 8 },
};

export const isLevel = (v: unknown): v is Level => LEVELS.includes(v as Level);
/** `?level=` first, then what was chosen before, else "high". Tests and workers have neither and get "high". */
const chosen = (): Level => {
  if (typeof location === "undefined" || typeof localStorage === "undefined") return "high";
  const asked = new URLSearchParams(location.search).get("level");
  const kept = localStorage.getItem("level");
  return isLevel(asked) ? asked : isLevel(kept) ? kept : "high";
};
export const qualityOf = (level: Level): Quality => ({ level, ...TABLE[level] });
export const Q: Quality = qualityOf(chosen());
