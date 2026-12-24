import { sampleFlight } from "../film/director";
import { NEVER } from "../physics/flight";
import type { Flight, Sample } from "../physics/flight";
import type { Vec3 } from "../math/vec";

// The way of an earlier flight, kept as places and poses ten times a second and never worked out again: it is played, not flown.
// Between two of them a pilot in a hard turn is drawn within a few centimetres of where they were.

const HZ = 10;
/** Seconds kept before the jump. It ends as the canopy comes out: the race is over by then, and a second canopy costs more than all the rest of a ghost. */
const BEFORE = 1;
/** The longest that is kept. */
const LONG = 400;
const EVENTS = ["exit", "flying", "deploy", "open", "land"] as const;
const HEAD = EVENTS.length + 3;
const EACH = 23;

const flat = (s: Sample) => [s.phase, ...s.p, ...s.v, ...s.q, ...s.canopyUp, s.inflate, s.chute, s.brake, s.g, s.alpha, s.bank, s.agl, s.tuck, s.flare];

/** As text, for the browser's own store: its clock starts a second before the jump. Null when there was no jump, or no end to it. */
export const pack = (f: Flight): string | null => {
  const e = f.events;
  if (e.exit === NEVER) return null;
  const from = Math.max(0, e.exit - BEFORE);
  const to = Math.min(f.samples.length / f.hz - 0.02, e.deploy, e.land, from + LONG);
  const n = Math.floor((to - from) * HZ) + 1;
  if (n < 4) return null;
  const out = new Float32Array(HEAD + n * EACH);
  out.set([...EVENTS.map((k) => (e[k] < NEVER / 2 ? e[k] - from : NEVER)), ...f.exit]);
  for (let i = 0; i < n; i++) out.set(flat(sampleFlight(f, from + i / HZ)), HEAD + i * EACH);
  let s = "";
  for (const b of new Uint8Array(out.buffer)) s += String.fromCharCode(b);
  return btoa(s);
};

/** The flight it was packed from, or null when the text is anything else. */
export const unpack = (text: string | null, leap: Vec3): Flight | null => {
  if (!text || text.length > ((HEAD + (LONG * HZ + 2) * EACH) * 16) / 3 + 4) return null;
  let raw: string;
  try {
    raw = atob(text);
  } catch {
    return null;
  }
  const n = (raw.length / 4 - HEAD) / EACH;
  if (!Number.isInteger(n) || n < 4) return null;
  const a = new Float32Array(Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer);
  if (!a.every((v) => Math.abs(v) <= NEVER)) return null;
  const at = (i: number) => Array.from(a.subarray(HEAD + i * EACH, HEAD + (i + 1) * EACH));
  const samples = Array.from({ length: n }, (_, i): Sample => {
    const [phase, px, py, pz, vx, vy, vz, qx, qy, qz, qw, ux, uy, uz, inflate, chute, brake, g, alpha, bank, agl, tuck, flare] = at(i) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
    return { t: i / HZ, phase, p: [px, py, pz], v: [vx, vy, vz], q: [qx, qy, qz, qw], canopyUp: [ux, uy, uz], inflate, chute, brake, g, alpha, bank, agl, tuck, flare };
  });
  const when = Object.fromEntries(EVENTS.map((k, i) => [k, a[i]!])) as Record<(typeof EVENTS)[number], number>;
  return { samples, hz: HZ, exit: [a[5]!, a[6]!, a[7]!], leap, events: { ...when, edge2: NEVER, end: (n - 1) / HZ }, minClearance: 0 };
};

/** The ghost's own clock while the player's stands at `t`: both jump together. Null before that, and once its flight is over. */
export const beside = (ghost: Flight, f: Flight, t: number): number | null => {
  if (f.events.exit === NEVER) return null;
  const u = t - f.events.exit + ghost.events.exit;
  return u < 0 || u > ghost.events.end ? null : u;
};
