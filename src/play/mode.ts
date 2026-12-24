import type { Vec3 } from "../math/vec";
import type { RouteId } from "../world/routes";

// What a scored flight is made of. Nothing here keeps state: a score is worked out from the recorded flight (D-010).

/** What the hands did, by tick of the simulation: enough to fly the same flight again. */
export interface Run {
  v: number;
  route: RouteId;
  /** the input from this tick on; a thumb gives values between -1 and 1 */
  keys: { tick: number; turn: number; pitch: number }[];
  jump: number;
  /** tick of the pull, or null when the parachute stayed shut */
  pull: number | null;
}
/** A ring to fly through, `r` metres from its middle to its rim, facing `way`. */
export interface Gate {
  p: Vec3;
  way: Vec3;
  r: number;
}
export const LINES = ["gates", "close", "fastest", "touch", "off"] as const;
export type Line = (typeof LINES)[number];
export interface Score {
  total: number;
  /** what each line of the card is worth; they add up to the total */
  points: Record<Line, number>;
  gates: number;
  of: number;
  /** metres off the rock at the closest while the suit flew at full, 0 for one who hit it */
  close: number;
  /** km/h */
  fastest: number;
  /** m/s into the ground, null without a landing on the feet */
  touch: number | null;
  /** metres from the middle of the landing circle, null likewise */
  off: number | null;
}
