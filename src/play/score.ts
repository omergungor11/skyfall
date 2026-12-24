import { NEVER } from "../physics/flight";
import { clamp, len } from "../math/vec";
import type { Course } from "./gates";
import type { Score } from "./mode";
import type { Player } from "./player";

/** The most each line gives: 10,000 in all. */
export const MOST = { gates: 4000, close: 2000, fastest: 1500, touch: 1000, off: 1500 } as const;

/** What a flight was worth. Worked out from the record alone, so a run flown again gives the same (D-010). */
export const scoreOf = (p: Pick<Player, "flight" | "close" | "sim">, course: Course, target: readonly [number, number]): Score => {
  const f = p.flight;
  const e = f.events;
  const { outcome, touch } = p.sim;
  const gates = course.passes(f).filter((t) => t !== null).length;
  const of = course.gates.length;
  const down = (outcome === "landed" || outcome === "hard") && e.land !== NEVER;
  const close = outcome === "rock" && e.deploy === NEVER ? 0 : p.close;
  let fastest = 0;
  for (const s of f.samples) fastest = Math.max(fastest, len(s.v) * 3.6);
  const at = down ? f.samples[Math.min(f.samples.length - 1, Math.round(e.land * f.hz))]!.p : null;
  const off = at && Math.hypot(at[0] - target[0], at[2] - target[1]);
  const give = (most: number, share: number) => Math.round(most * clamp(share, 0, 1));
  const points = {
    gates: give(MOST.gates, gates / Math.max(1, of)),
    // all of it at 2 m, none from 30: the last metres count most. Only for who came away from it
    close: down ? give(MOST.close, Math.log(30 / Math.max(2, close)) / Math.log(15)) : 0,
    fastest: give(MOST.fastest, (fastest - 150) / 200),
    touch: down ? give(MOST.touch, (6 - touch) / 5) : 0,
    off: off === null ? 0 : give(MOST.off, 1 - (off - 5) / 145),
  };
  return {
    total: Object.values(points).reduce((a, b) => a + b, 0), points, gates, of, fastest,
    close: Number.isFinite(close) ? close : 0, touch: down ? touch : null, off,
  };
};
