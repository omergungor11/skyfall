import { HZ } from "../physics/flight";
import type { Input } from "../physics/flight";
import { ROUTES } from "../world/routes";
import type { RouteId } from "../world/routes";
import type { Run } from "./mode";

// A flight as what the hands did, by tick. The simulation reads nothing else, so the same run flies the same flight.

/** Raise this whenever the player's flight, the rock or the trees change: a run of before would fly somewhere else. test/record.test.ts tells. */
export const VERSION = 1;
export const TICKS = 240;
/** A thumb is felt in steps this fine. The simulation itself gets the rounded value, or the record would not be what was flown. */
const STEPS = 16;
/** What is taken in from outside: the longest wait on the edge and flight after it in ticks, changes of hand, characters. */
const WAIT = 300 * TICKS;
const LONG = 600 * TICKS;
const MOST = 9000;
const CHARS = 14000;

/** What is felt of a hand at `v` that was felt at `was`: a thumb that only trembles changes nothing, letting go and all the way always do. */
export const felt = (v: number, was = 0) => {
  const x = Math.max(-1, Math.min(1, v || 0));
  if (x && Math.abs(x) < 1 && Math.abs(x - was) < 1.5 / STEPS) return was;
  return Math.round(x * STEPS) / STEPS || 0; // never -0
};

export const blank = (route: RouteId): Run => ({ v: VERSION, route, keys: [], jump: 0, pull: null });

/** Before each tick while flying: takes down what the hands do now, if it is anything new, and hands it on. */
export const take = (run: Run, tick: number, now: Input, out: Input) => {
  const { turn, pitch } = run.keys.at(-1) ?? { turn: 0, pitch: 0 };
  out.turn = felt(now.turn, turn);
  out.pitch = felt(now.pitch, pitch);
  if (turn !== out.turn || pitch !== out.pitch) run.keys.push({ tick, turn: out.turn, pitch: out.pitch });
};

/** Whether it may be kept or sent on: what `read` would refuse is not offered. */
export const whole = (r: Run) => r.jump <= WAIT && (r.keys.at(-1)?.tick ?? 0) <= r.jump + LONG && r.keys.length <= MOST;

// The link: version, route, jump, pull, then every change of hand, and a sum at the end. Numbers go seven bits to a byte, the lowest first.
// A change is one byte where a thumb moves on a little within five samples, since there are thousands of those; keys take a byte and
// their wait; anything else is told in full.
const SAMPLE = TICKS / HZ;
const SIDE = 2 * STEPS + 1;
const NEAR = 3, SPAN = 2 * NEAR + 1, SOON = 5;
const KEYS = SPAN * SPAN * SOON;
const FULL = 255;

const sum = (b: ArrayLike<number>, n: number) => {
  let [p, q] = [1, 0];
  for (let i = 0; i < n; i++) (p = (p + b[i]!) % 251), (q = (q + p) % 241);
  return [p, q];
};
export const write = (r: Run): string => {
  const b: number[] = [];
  const put = (n: number) => {
    for (; n > 127; n = Math.floor(n / 128)) b.push((n % 128) + 128);
    b.push(n);
  };
  put(r.v);
  put(r.route.length);
  for (const c of r.route) put(c.charCodeAt(0));
  put(r.jump);
  put(r.pull === null ? 0 : r.pull - r.jump);
  let was = { tick: 0, turn: 0, pitch: 0 };
  for (const k of r.keys) {
    const wait = k.tick - was.tick;
    const [x, y] = [(k.turn - was.turn) * STEPS, (k.pitch - was.pitch) * STEPS];
    if (wait % SAMPLE === 0 && wait > 0 && wait <= SOON * SAMPLE && Math.max(Math.abs(x), Math.abs(y)) <= NEAR) b.push(((wait / SAMPLE - 1) * SPAN + x + NEAR) * SPAN + y + NEAR);
    else if (Number.isInteger(k.turn) && Number.isInteger(k.pitch)) b.push(KEYS + (k.turn + 1) * 3 + k.pitch + 1), put(wait);
    else b.push(FULL), put(wait), put((k.turn + 1) * STEPS * SIDE + (k.pitch + 1) * STEPS);
    was = k;
  }
  b.push(...sum(b, b.length));
  return btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

/** A run from outside, or null for anything that is not one to the letter. */
export const read = (text: string | null): Run | null => {
  if (!text || text.length > CHARS || !/^[\w-]+$/.test(text)) return null;
  let raw: string;
  try {
    raw = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  } catch {
    return null;
  }
  const b = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const end = b.length - 2;
  if (end < 5) return null;
  const [p, q] = sum(b, end);
  if (b[end] !== p || b[end + 1] !== q) return null;
  let at = 0;
  /** NaN once there is nothing left, or a number longer than any that is written: every check below fails on it */
  const get = () => {
    for (let n = 0, k = 1; at < end && k < 2 ** 28; k *= 128) {
      const c = b[at++]!;
      n += (c & 127) * k;
      if (c < 128) return n;
    }
    return NaN;
  };
  if (get() !== VERSION) return null;
  const letters = get();
  if (!(letters >= 1 && letters <= 16)) return null;
  const route = String.fromCharCode(...Array.from({ length: letters }, get));
  if (!Object.hasOwn(ROUTES, route)) return null;
  const jump = get();
  const pull = get();
  if (!(jump <= WAIT) || !(pull <= LONG)) return null;
  const run: Run = { v: VERSION, route: route as RouteId, keys: [], jump, pull: pull ? jump + pull : null };
  let was = { tick: 0, turn: 0, pitch: 0 };
  while (at < end) {
    const c = b[at++]!;
    let [wait, turn, pitch] = [0, 0, 0];
    if (c < KEYS) {
      wait = (Math.floor(c / SPAN / SPAN) + 1) * SAMPLE;
      turn = was.turn + ((Math.floor(c / SPAN) % SPAN) - NEAR) / STEPS;
      pitch = was.pitch + ((c % SPAN) - NEAR) / STEPS;
    } else if (c < FULL) {
      if (c >= KEYS + 9) return null;
      wait = get();
      turn = Math.floor((c - KEYS) / 3) - 1;
      pitch = ((c - KEYS) % 3) - 1;
    } else {
      wait = get();
      const both = get();
      turn = Math.floor(both / SIDE) / STEPS - 1;
      pitch = (both % SIDE) / STEPS - 1;
    }
    const tick = was.tick + wait;
    if (!(tick <= jump + LONG) || (run.keys.length && !wait) || !(Math.abs(turn) <= 1 && Math.abs(pitch) <= 1) || run.keys.length >= MOST) return null;
    if (turn === was.turn && pitch === was.pitch) return null; // no change is never written
    was = { tick, turn, pitch };
    run.keys.push(was);
  }
  return run;
};
/** Seconds on the edge before the jump that are worth watching. */
export const lead = (r: Run) => Math.max(0, r.jump / TICKS - 1.5);
if (TICKS % HZ) throw new Error("a sample is a whole number of ticks");
