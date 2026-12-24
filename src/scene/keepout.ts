// Where nothing new may stand on the ground: the film's flight, its cameras and what they look at.

import { Director, sampleFlight } from "../film/director";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import type { Flight } from "../physics/flight";
import { add, addScaled, len, quatRotate, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";

/** Places near the film's flight, its cameras and its lines of sight, where nothing new may stand. */
const made = new WeakMap<Flight, (x: number, y: number, z: number) => boolean>();
export const keepOut = (t: Terrain, f: Flight) => {
  let known = made.get(f);
  if (!known) made.set(f, (known = read(t, f)));
  return known;
};
const clear = (cells: Map<number, [number, number, number, number][]>, key: (x: number, z: number) => number) =>
  (x: number, y: number, z: number): boolean => !!cells.get(key(x, z))?.some(([a, b, c, r]) => Math.hypot(x - a, z - c) < r && y + 1 > b - r);
const read = (t: Terrain, f: Flight) => {
  const cells = new Map<number, [number, number, number, number][]>(); // x, y, z, radius
  const key = (x: number, z: number) => (Math.floor(x / 8) + 4096) * 8192 + Math.floor(z / 8) + 4096;
  const put = (p: Vec3, r: number) => {
    // only what comes near enough to the ground for something on it to matter
    if (p[1] - heightAt(t, p[0], p[2]) > r + 1.2) return;
    for (let i = -1; i <= 1; i++)
      for (let k = -1; k <= 1; k++) {
        const id = key(p[0] + i * r, p[2] + k * r);
        const l = cells.get(id);
        if (!l) cells.set(id, [[p[0], p[1], p[2], r]]);
        else if (l.at(-1)![0] !== p[0] || l.at(-1)![2] !== p[2]) l.push([p[0], p[1], p[2], r]);
      }
  };
  for (let i = 0; i < f.samples.length; i += 3) put(f.samples[i]!.p, 3);
  if (!t.route.film) return clear(cells, key);
  const film = new Director(f, t);
  for (let s = 0; s < film.length; s += 1 / 12) {
    const at = film.at(s);
    const h = sampleFlight(f, at.sim);
    const eye = at.shot.cam(at.sim, at.x).eye;
    const face = add(h.p, quatRotate(h.q, [0, 0, 0.6]));
    put(eye, 3);
    const d = sub(face, eye);
    const n = Math.ceil(len(d) / 1.5);
    for (let k = 1; k <= n; k++) put(addScaled(eye, d, k / n), 1.6);
  }
  return clear(cells, key);
};

