import { Player } from "../src/play/player";
import { Phase } from "../src/physics/flight";
import { clamp } from "../src/math/vec";
import { couloir, EDGE_X, heightAt } from "../src/world/terrain";
import type { Terrain } from "../src/world/terrain";

export interface Move { turn: number; pitch: number }

/** Half a sample off the beat: then rounding never decides whether a tick falls before or after a key. */
export const START = 1 + 1 / 120;

/**
 * Flies `want` metres off the ground, `side` metres off the usual line, with keys only: a decision every tenth of a second.
 * The moves it made come back too, so a browser can fly the very same flight.
 */
export const skim = (terrain: Terrain, want: number, side = 0, seconds = 48, player = new Player(terrain)) => {
  const moves: Move[] = [];
  const p = player;
  p.advance(START);
  p.action();
  while (!p.over && p.clock < seconds) {
    const s = p.flight.samples.at(-1)!;
    const h = Math.hypot(s.v[0], s.v[2]) || 1;
    const m: Move = { turn: 0, pitch: 0 };
    if (p.sim.phase === Phase.Flight || p.clock > 6) {
      const x = s.p[0] + 90;
      const dz = couloir(x - EDGE_X) + side - s.p[2];
      const off = (s.v[0] * dz - s.v[2] * 90) / h / Math.hypot(90, dz);
      m.turn = off > 0.07 ? 1 : off < -0.07 ? -1 : 0;
      // the steepest climb the ground ahead asks for, against where the pilot is going
      let need = -9;
      for (let d = 12; d <= 110; d += 7) need = Math.max(need, (heightAt(terrain, s.p[0] + (s.v[0] / h) * d, s.p[2] + (s.v[2] / h) * d) + want - s.p[1]) / d);
      const e = need - s.v[1] / h;
      m.pitch = clamp(Math.round(e / 0.045), -1, 1);
    }
    moves.push(m);
    p.input.turn = m.turn;
    p.input.pitch = m.pitch;
    for (let i = 0; i < 6; i++) p.advance(1 / 60);
  }
  return { p, moves };
};
