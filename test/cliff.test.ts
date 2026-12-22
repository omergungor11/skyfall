import { describe, expect, it } from "vitest";
import { world } from "./world";
import { carve, columns, mesh, STRIDE, survey, UNIT } from "../src/world/cliff";
import type { Chunk } from "../src/world/cliff";
import { simulate } from "../src/physics/flight";
import { heightAt, STRIP } from "../src/world/terrain";
import { ridges } from "../src/scene/cliffs";
import { rng } from "../src/math/noise";
import { Director, sampleFlight } from "../src/film/director";
import { add, addScaled, len, quatRotate, sub } from "../src/math/vec";
import type { Vec3 } from "../src/math/vec";

const terrain = world();
const flight = simulate(terrain);
const lay = survey(terrain, flight.samples.map((s) => s.p));
// the wall under the jump and the next two hundred metres of it, whole, so that its seams can be checked
const cols = columns(lay).filter(([a]) => a < 18);
const chunks = cols.flatMap(([a, c]) => mesh(lay, a, c));
const maskAt = (p: Vec3) => lay.mask[Math.floor(p[2] - STRIP.z) * STRIP.w + Math.floor(p[0] - STRIP.x)]! / 255;
const at = (k: Chunk, pos: Int16Array, v: number, coarse: boolean): Vec3 => {
  const o = (v * STRIDE) / 2 + (coarse ? 4 : 0);
  return [k.at[0] + pos[o]! / UNIT, k.at[1] + pos[o + 1]! / UNIT, k.at[2] + pos[o + 2]! / UNIT];
};

describe("carved walls", () => {
  it("are the same every time", () => {
    const [a, c] = cols[3]!;
    expect(mesh(lay, a, c)).toEqual(mesh(lay, a, c));
  });

  it("stand nowhere proud of what the pilot collides with", () => {
    let out = 0, far = 0, seen = 0;
    for (const k of chunks) {
      const pos = new Int16Array(k.v);
      for (let v = 0; v < k.v.byteLength / STRIDE; v += 3) {
        const p = at(k, pos, v, false);
        // is there measured rock within d, below or to any side?
        const proud = (d: number) => {
          if (p[1] - d <= heightAt(terrain, p[0], p[2])) return false;
          for (let w = 0; w < 8; w++) if (p[1] <= heightAt(terrain, p[0] + d * Math.cos((w * Math.PI) / 4), p[2] + d * Math.sin((w * Math.PI) / 4))) return false;
          return true;
        };
        seen++;
        if (proud(0.45)) out++;
        if (proud(1.5)) far++;
      }
    }
    console.log(seen, "vertices,", ((100 * out) / seen).toFixed(2), "% over 0.45 m proud,", far, "over 1.5 m");
    expect(out / seen).toBeLessThan(0.002);
    expect(far).toBe(0);
  });

  it("have no holes at any distance, where the grid has made way for them", () => {
    for (const level of [0, 1, 2]) {
      const open = new Map<string, number>();
      const where = new Map<string, Vec3>();
      for (const k of chunks) {
        const pos = new Int16Array(k.v);
        const [from, to] = level === 2 ? [k.mid, k.i.length] : level === 1 || !k.fine ? [k.fine, k.mid] : [0, k.fine];
        const slid = level === 2; // as it lies when it is drawn: on its own cells
        for (let t = from; t < to; t += 3) {
          const id = [0, 1, 2].map((c) => {
            const p = at(k, pos, k.i[t + c]!, slid);
            const s = p.map((v) => Math.round(v * UNIT)).join();
            where.set(s, p);
            return s;
          });
          if (id[0] === id[1] || id[1] === id[2] || id[0] === id[2]) continue;
          for (let c = 0; c < 3; c++) {
            const [a, b] = [id[c]!, id[(c + 1) % 3]!];
            const n = open.get(`${b}|${a}`) ?? 0;
            if (n) open.set(`${b}|${a}`, n - 1);
            else open.set(`${a}|${b}`, (open.get(`${a}|${b}`) ?? 0) + 1);
          }
        }
      }
      // the last column has no neighbour here
      const end = STRIP.x + 18 * 48 - 4;
      const bad = [...open].filter(([e, n]) => n > 0 && maskAt(where.get(e.split("|")[0]!)!) > 0.5 && where.get(e.split("|")[0]!)![0] < end);
      console.log(`${2 ** level} m:`, bad.length, "open edges of", open.size);
      expect(bad.length).toBeLessThan(open.size * 1e-4);
    }
  }, 30000);

  it("keep clear of the film's flight, its cameras and what they look at", () => {
    const rock = carve(lay).any;
    const film = new Director(flight, terrain);
    const bad: string[] = [];
    // whatever the measured ground leaves free the drawn wall leaves free
    const free = (p: Vec3) => p[1] - heightAt(terrain, p[0], p[2]) > 0.5;
    for (let i = 0; i < flight.samples.length; i += 12) {
      const p = flight.samples[i]!.p;
      if (free(p) && rock(...p) > 0) bad.push(`flight ${i}`);
    }
    for (let s = 0; s < film.length; s += 1 / 12) {
      const f = film.at(s);
      const { eye } = f.shot.cam(f.sim, f.x);
      const h = sampleFlight(flight, f.sim);
      const d = sub(add(h.p, quatRotate(h.q, [0, 0, 0.6])), eye);
      const steps = Math.ceil(len(d) / 2);
      for (let k = 0; k <= steps; k++) {
        const p = addScaled(eye, d, k / Math.max(1, steps));
        if (free(p) && rock(...p) > 0) bad.push(`film ${s.toFixed(2)}`);
      }
    }
    expect(bad).toEqual([]);
  }, 30000);
});

describe("a chunk behind a ridge", () => {
  it("is left out only when no line of sight reaches it", () => {
    const behind = ridges(terrain.strip);
    const rand = rng(3);
    let out = 0, seen = 0;
    for (let t = 0; t < 60; t += 1.3) {
      const cam = add(sampleFlight(flight, t).p, [0, 1, 0]);
      for (let i = 0; i < 40; i++) {
        const k = chunks[Math.floor(rand() * chunks.length)]!;
        if (!behind(cam, k.lo, k.hi)) { seen++; continue; }
        out++;
        const pos = new Int16Array(k.v);
        for (let v = 0; v < k.v.byteLength / STRIDE; v += 97) {
          const p = at(k, pos, v, false), d = sub(p, cam);
          let hid = false;
          for (let s = 2, l = len(d); s < l && !hid; s += 2) { const q = addScaled(cam, d, s / l); hid = q[1] < heightAt(terrain, q[0], q[2]) - 6; } // deeper than anything is set back
          expect(hid).toBe(true);
        }
      }
    }
    console.log(out, "left out,", seen, "kept");
    expect(out).toBeGreaterThan(40);
  });
});
