import type { Frustum, GL, Mesh, Program, Tex, UniformValue } from "../gfx/gl";
import { createMesh, createProgram, drawMesh, layers, use } from "../gfx/gl";
import { ATMOS, DEPTH, HEIGHT, NOISE } from "../gfx/glsl";
import { CLOUDSHADE, LIMESTONE } from "./land";
import { Director, sampleFlight } from "../film/director";
import { heightAt, normalAt, STRIP } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { bedOf, carve, survey } from "../world/cliff";
import type { Lay } from "../world/cliff";
import type { Flight } from "../physics/flight";
import { fbm, rng } from "../math/noise";
import { add, addScaled, clamp, smoothstep, cross, dot, len, norm, quatRotate, scale, sub } from "../math/vec";
import type { Vec3 } from "../math/vec";

// Scanned rock standing out of the walls. The heightfield cannot hold a ledge or a block on a sheer face, so
// broken fronts are sunk into it wherever the flight passes close: placed here, packed by scripts/world/crags.py.

const Q = 16000; // position units per width, as packed

export interface Shape {
  /** half width and height; the longer one is one half */
  half: [number, number];
  lo: Vec3;
  hi: Vec3;
  lods: { pos: Float32Array; idx: Uint32Array }[];
}

/** One crag: model x, y, z run along t, b and n from c, scaled by size; then bent to lie along the wall. */
export interface Crag {
  shape: number;
  c: Vec3;
  t: Vec3;
  b: Vec3;
  n: Vec3;
  size: number;
  /** drawn out along the beds: width times this, height divided by it */
  wide: number;
  /** depth of the relief relative to size */
  deep: number;
  mirror: 1 | -1;
  bend: Vec3; // xx, xy, yy, in 1/metres
}

export const parseShapes = (bin: Uint8Array): Shape[] => {
  const d = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  let o = 0;
  const u32 = () => ((o += 4), d.getUint32(o - 4, true));
  const f32 = () => ((o += 4), d.getFloat32(o - 4, true));
  return Array.from({ length: u32() }, () => {
    const half: [number, number] = [f32(), f32()];
    const lo: Vec3 = [f32(), f32(), f32()];
    const hi: Vec3 = [f32(), f32(), f32()];
    const lods = Array.from({ length: 3 }, () => {
      const nv = u32();
      const nt = u32();
      const pos = new Float32Array(nv * 3);
      for (let i = 0; i < nv * 3; i++, o += 2) pos[i] = d.getInt16(o, true) / Q;
      if (nv % 2) o += 2;
      const idx = new Uint32Array(nt * 3);
      for (let i = 0; i < nt * 3; i++, o += 2) idx[i] = d.getUint16(o, true);
      if (nt % 2) o += 2;
      return { pos, idx };
    });
    return { half, lo, hi, lods };
  });
};

/** Where a point of the unit model lands in the world; matches the vertex shader, apart from the tucked rim. */
export const place = (k: Crag, x: number, y: number, z: number): Vec3 => {
  const X = x * k.size * k.wide * k.mirror;
  const Y = (y * k.size) / k.wide;
  const Z = z * k.size * k.deep + k.bend[0] * X * X + k.bend[1] * X * Y + k.bend[2] * Y * Y;
  return [
    k.c[0] + k.t[0] * X + k.b[0] * Y + k.n[0] * Z,
    k.c[1] + k.t[1] * X + k.b[1] * Y + k.n[1] * Z,
    k.c[2] + k.t[2] * X + k.b[2] * Y + k.n[2] * Z,
  ];
};

/** The same with the ragged rim tucked back, as the vertex shader draws a crag seen from in front. */
export const drawnPoint = (k: Crag, s: Shape, x: number, y: number, z: number): Vec3 => {
  const q = Math.pow((x / s.half[0]) ** 4 + (y / s.half[1]) ** 4, 0.25);
  return addScaled(place(k, x, y, z), k.n, -TUCK * smoothstep(0.6, 0.95, q));
};

/** Oriented box round everything a crag draws: centre and half extents along t, b, n. */
export const bounds = (k: Crag, s: Shape): { mid: Vec3; e: Vec3; r: number } => {
  const [hx, hy] = [s.half[0] * k.size * k.wide, (s.half[1] * k.size) / k.wide];
  const sag = [k.bend[0] * hx * hx, k.bend[2] * hy * hy, Math.abs(k.bend[1]) * hx * hy];
  const lo = s.lo[2] * k.size * k.deep + Math.min(0, sag[0]!) + Math.min(0, sag[1]!) - sag[2]! - TUCK;
  const hi = s.hi[2] * k.size * k.deep + Math.max(0, sag[0]!) + Math.max(0, sag[1]!) + sag[2]!;
  const e: Vec3 = [Math.max(-s.lo[0], s.hi[0]) * k.size * k.wide, (Math.max(-s.lo[1], s.hi[1]) * k.size) / k.wide, (hi - lo) / 2];
  return { mid: addScaled(k.c, k.n, (hi + lo) / 2), e, r: len(e) };
};

/** Metres the rim is pushed further back than it was modelled, to stay under the wall that is drawn. */
const TUCK = 0.7;
/** and the whole crag, to sit in that wall rather than on it. */
const SINK = 0.15;
/** Clear room kept round the film's flight, and how far a crag may stand out of the collision surface. */
export const TUBE = 6;
export const PROUD = 2.5;
const REACH = 80;

/** A spatial hash of points: everything within `cell` of a place is found among its neighbours. */
const hash = (pts: Vec3[], cell: number) => {
  const m = new Map<number, Vec3[]>();
  const key = (i: number, j: number, k: number) => ((i + 2048) * 4096 + (k + 2048)) * 4096 + j + 2048;
  for (const p of pts) {
    const id = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell));
    let l = m.get(id);
    if (!l) m.set(id, (l = []));
    l.push(p);
  }
  return (p: Vec3, r: number, hit: (q: Vec3) => boolean): boolean => {
    const at = (v: number) => Math.floor(v / cell);
    for (let i = at(p[0] - r); i <= at(p[0] + r); i++)
      for (let j = at(p[1] - r); j <= at(p[1] + r); j++)
        for (let k = at(p[2] - r); k <= at(p[2] + r); k++)
          for (const q of m.get(key(i, j, k)) ?? []) if (hit(q)) return true;
    return false;
  };
};

/** Height for searching: plain bilinear inside the strip, which is all the accuracy a placement needs. */
const ground = (t: Terrain, x: number, z: number): number => {
  const u = x - STRIP.x - 0.5;
  const v = z - STRIP.z - 0.5;
  if (u < 30 || v < 30 || u > STRIP.w - 32 || v > STRIP.d - 32) return heightAt(t, x, z);
  const i = u | 0;
  const k = (v | 0) * STRIP.w + i;
  const h = t.strip;
  const a = h[k]! + (h[k + 1]! - h[k]!) * (u - i);
  const b = h[k + STRIP.w]! + (h[k + STRIP.w + 1]! - h[k + STRIP.w]!) * (u - i);
  return a + (b - a) * (v - (v | 0));
};

/** Points spread over every steep face near the flown line, searched across the edges the map only shows as jumps. */
const wallPoints = (t: Terrain, path: Vec3[]): Vec3[] => {
  const G = 2.4;
  const near = new Set<number>();
  for (let k = 0; k < path.length; k += 8) {
    const [x, , z] = path[k]!;
    for (let j = Math.floor((z - REACH) / G); j <= (z + REACH) / G; j++)
      for (let i = Math.floor((x - REACH) / G); i <= (x + REACH) / G; i++)
        if (Math.hypot(i * G - x, j * G - z) < REACH && i * G > STRIP.x && i * G < STRIP.x + STRIP.w) near.add((j + 4096) * 8192 + i + 4096);
  }
  const close = hash(path.filter((_, k) => k % 4 === 0), 40);
  const out: Vec3[] = [];
  for (const id of near) {
    const x = ((id % 8192) - 4096) * G;
    const z = (Math.floor(id / 8192) - 4096) * G;
    const gx = (ground(t, x + 1.2, z) - ground(t, x - 1.2, z)) / 2.4;
    const gz = (ground(t, x, z + 1.2) - ground(t, x, z - 1.2)) / 2.4;
    const g = Math.hypot(gx, gz);
    if (g < 1.3) continue;
    // walk down the fall line across this cell, dropping a point every few metres of rock passed
    let run = 0;
    let last: Vec3 | null = null;
    for (let s = -G / 2; s <= G / 2 + 1e-6; s += G / 12) {
      const px = x + (gx / g) * s;
      const pz = z + (gz / g) * s;
      const p: Vec3 = [px, ground(t, px, pz), pz];
      if (last) run += len(sub(p, last));
      if (!last || run > 3) {
        run = 0;
        if (close(p, REACH, (q) => len(sub(p, q)) < REACH)) out.push(p);
      }
      last = p;
    }
  }
  return out;
};

/** Vertex spacing of the terrain ring that draws a wall from 50 to 100 m away, where most are seen. */
const MESH = 1.5;
/**
 * The wall as it is drawn. On a sheer face a metre and a half between vertices is tens of metres of height, and the
 * triangles cut corners by more than a ledge sticks out: crags seated on the measured surface would hang or drown.
 */
const drawn = (t: Terrain) => {
  const w = Math.ceil(STRIP.w / MESH) + 2;
  const [i0, j0] = [Math.floor(STRIP.x / MESH), Math.floor(STRIP.z / MESH)];
  const kept = new Float32Array(w * (Math.ceil(STRIP.d / MESH) + 2)).fill(NaN);
  const vert = (i: number, j: number) => {
    const k = (j - j0) * w + i - i0;
    if (k < 0 || k >= kept.length) return heightAt(t, i * MESH, j * MESH);
    return Number.isNaN(kept[k]!) ? (kept[k] = heightAt(t, i * MESH, j * MESH)) : kept[k]!;
  };
  return (x: number, z: number) => {
    const i = Math.floor(x / MESH);
    const j = Math.floor(z / MESH);
    const u = x / MESH - i;
    const v = z / MESH - j;
    // the diagonals alternate, as in the terrain's grid
    if ((i + j) & 1) return u + v < 1 ? vert(i, j) * (1 - u - v) + vert(i + 1, j) * u + vert(i, j + 1) * v : vert(i + 1, j + 1) * (u + v - 1) + vert(i + 1, j) * (1 - v) + vert(i, j + 1) * (1 - u);
    return u > v ? vert(i, j) * (1 - u) + vert(i + 1, j) * (u - v) + vert(i + 1, j + 1) * v : vert(i, j) * (1 - v) + vert(i, j + 1) * (v - u) + vert(i + 1, j + 1) * u;
  };
};
/** Is a point in rock? */
type Rock = (x: number, y: number, z: number) => boolean;
/** The walls as they are drawn: carved near the flight, the grid's triangles further out. */
const standing = (t: Terrain, lay: Lay): { rock: Rock; carved: (x: number, z: number) => boolean } => {
  const h = drawn(t);
  const volume = carve(lay).any;
  const carved = (x: number, z: number) => {
    const i = Math.floor(x - STRIP.x);
    const j = Math.floor(z - STRIP.z);
    return i >= 0 && j >= 0 && i < STRIP.w && j < STRIP.d && lay.mask[j * STRIP.w + i]! > 127;
  };
  return { carved, rock: (x, y, z) => (carved(x, z) ? volume(x, y, z) > 0 : y <= h(x, z)) };
};

/** How far along -n from `o` the wall is, starting `lead` metres out; null if it is not there. */
const probe = (rock: Rock, o: Vec3, n: Vec3, lead: number): number | null => {
  const out = (s: number) => !rock(o[0] - n[0] * s, o[1] - n[1] * s, o[2] - n[2] * s);
  if (!out(-lead)) return null;
  for (let s = -lead + 1.5; s <= lead + 3; s += 1.5) {
    if (out(s)) continue;
    let a = s - 1.5;
    let b = s;
    for (let i = 0; i < 4; i++) out((a + b) / 2) ? (a = (a + b) / 2) : (b = (a + b) / 2);
    return (a + b) / 2;
  }
  return null;
};

/** Least-squares quadric d(u, v) over a 5x5 grid on [-1, 1]²: the grid is symmetric, so the terms part cleanly. */
const quadric = (d: number[]) => {
  const g = [-1, -0.5, 0, 0.5, 1];
  let c0 = 0, u = 0, v = 0, uu = 0, uv = 0, vv = 0;
  d.forEach((z, k) => {
    const x = g[k % 5]!;
    const y = g[Math.floor(k / 5)]!;
    c0 += z; u += z * x; v += z * y; uv += z * x * y; uu += z * (x * x - 0.5); vv += z * (y * y - 0.5);
  });
  const c = { u: u / 12.5, v: v / 12.5, uv: uv / 6.25, uu: uu / 4.375, vv: vv / 4.375 };
  return { ...c, c0: c0 / 25 - 0.5 * (c.uu + c.vv) };
};

/** Lay a shape on the wall round `p`: turned to its mean slope, bent to its curve, never far proud of it. */
const seat = (t: Terrain, { rock: wall, carved }: ReturnType<typeof standing>, s: Shape, shape: number, p: Vec3, size: number, roll: number, yaw: number, mirror: 1 | -1, wide: number): Crag | null => {
  let n = normalAt(t, p[0], p[2], 2);
  if (n[1] > 0.72) return null;
  const [hx, hy] = [s.half[0] * size * wide * 0.82, (s.half[1] * size * 0.82) / wide];
  const lead = 4 + size * 0.45;
  let c = p;
  let right: Vec3 = [1, 0, 0];
  let up: Vec3 = [0, 1, 0];
  let fit: ReturnType<typeof quadric> | null = null;
  const d = new Array<number>(25);
  // the first reading turns the frame to the wall's mean slope, the second measures it from there
  for (let pass = 0; pass < 2; pass++) {
    up = norm(addScaled([0, 1, 0], n, -n[1]));
    right = cross(up, n);
    for (let k = 0; k < 25; k++) {
      const u = ((k % 5) / 2 - 1) * hx;
      const v = (Math.floor(k / 5) / 2 - 1) * hy;
      const hit = probe(wall, add(add(c, scale(right, u)), scale(up, v)), n, lead);
      if (hit === null) return null;
      d[k] = -hit; // height above the plane through c, along n
    }
    fit = quadric(d);
    c = addScaled(c, n, fit.c0);
    if (pass === 0) {
      n = norm(sub(sub(n, scale(right, fit.u / hx)), scale(up, fit.v / hy)));
    }
  }
  const f = fit!;
  // carved rock is uneven itself and lies well inside the measured face: a crag comes out a little there, or it would drown
  const rough = carved(c[0], c[2]);
  if (n[1] > (rough ? 0.74 : 0.6) || n[1] < -0.2) return null;
  // what the quadric misses would leave the crag hanging in the air, or show a folded face it cannot follow
  let gap = 0, over = 0;
  d.forEach((z, k) => {
    const u = (k % 5) / 2 - 1;
    const v = Math.floor(k / 5) / 2 - 1;
    const miss = f.c0 + f.u * u + f.v * v + f.uu * u * u + f.uv * u * v + f.vv * v * v - z;
    gap = Math.max(gap, miss);
    over = Math.max(over, -miss);
  });
  if (rough ? gap > 1.2 + size * 0.16 || over > 2 + size * 0.2 : gap > 0.5 + size * 0.08 || over > 1 + size * 0.12) return null;
  // the wall has to carry on above it: a block standing over a crest reads as something set on top
  for (const u of [-0.7, 0, 0.7])
    if (probe(wall, add(add(c, scale(right, u * hx)), scale(up, 1.45 * hy)), n, lead) === null) return null;
  up = norm(addScaled([0, 1, 0], n, -n[1]));
  right = cross(up, n);
  // where the grid's triangles cut far across the true face, the wall moves with every step of the camera
  const fine: Rock = (x, y, z) => y <= ground(t, x, z);
  for (const [u, v] of [[0, 0], [-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) {
    const o = add(add(c, scale(right, u * hx)), scale(up, v * hy));
    if (carved(o[0], o[2])) continue;
    const a = probe(wall, o, n, lead);
    const b = probe(fine, o, n, lead);
    if (a === null || b === null || Math.abs(a - b) > 1 + size * 0.08) return null;
  }
  // lie along the beds, which dip a little across the face
  const tilt = Math.atan(-(0.08 * right[0] - 0.05 * right[2]) / Math.max(0.3, up[1])) + roll;
  const x = add(scale(right, Math.cos(tilt)), scale(up, Math.sin(tilt)));
  const y = add(scale(up, Math.cos(tilt)), scale(right, -Math.sin(tilt)));
  const tx = norm(add(scale(x, Math.cos(yaw)), scale(n, -Math.sin(yaw))));
  const tz = cross(tx, y);
  const bent = (v: number, r: number) => clamp(v / (r * r), -0.06, 0.06);
  const k: Crag = {
    shape, c, t: tx, b: y, n: tz, size, mirror, wide,
    deep: Math.min(1.15, 2.1 / (s.hi[2] * size)),
    bend: [bent(f.uu, hx), bent(f.uv, Math.sqrt(hx * hy)), bent(f.vv, hy)],
  };
  // the terrain's own relief is drawn up to 2 m inside the measured surface when near
  k.c = addScaled(k.c, k.n, rough ? Math.min(0.8, 0.1 + 0.25 * over) : -SINK);
  // and further, until nothing stands further out of the collision surface than allowed
  const pos = s.lods[2]!.pos;
  const most = rough ? 0.4 : PROUD - 0.3; // a carved wall leaves them room inside it
  for (let tries = 0; tries < 4; tries++) {
    let proud = false;
    for (let i = 0; i < pos.length && !proud; i += 3) {
      if (pos[i + 2]! <= 0.02) continue;
      const q = addScaled(place(k, pos[i]!, pos[i + 1]!, pos[i + 2]!), k.n, -most);
      proud = q[1] > heightAt(t, q[0], q[2]);
    }
    if (!proud) return k;
    k.c = addScaled(k.c, k.n, -0.45);
  }
  return null;
};

/** Squared distance from a point to a crag's box. */
export const boxDistance = (k: Crag, b: { mid: Vec3; e: Vec3 }, p: Vec3) => {
  const d = sub(p, b.mid);
  const x = Math.max(0, Math.abs(dot(d, k.t)) - b.e[0]);
  const y = Math.max(0, Math.abs(dot(d, k.b)) - b.e[1]);
  const z = Math.max(0, Math.abs(dot(d, k.n)) - b.e[2]);
  return x * x + y * y + z * z;
};

/** Does the segment pass through the box? */
export const blocks = (k: Crag, b: { mid: Vec3; e: Vec3; r: number }, from: Vec3, to: Vec3) => {
  const d = sub(to, from);
  const w = sub(b.mid, from);
  const u = clamp(dot(w, d) / Math.max(1e-6, dot(d, d)), 0, 1);
  if (len(sub(w, scale(d, u))) > b.r) return false;
  let a = 0;
  let z = 1;
  for (const [axis, e] of [[k.t, b.e[0]], [k.b, b.e[1]], [k.n, b.e[2]]] as const) {
    const o = -dot(w, axis);
    const v = dot(d, axis);
    if (Math.abs(v) < 1e-9) {
      if (Math.abs(o) > e) return false;
      continue;
    }
    const p = (-e - o) / v;
    const q = (e - o) / v;
    a = Math.max(a, Math.min(p, q));
    z = Math.min(z, Math.max(p, q));
  }
  return a <= z;
};

/** Every line of sight of the film: the camera and the face it is framed on. */
const sightlines = (t: Terrain, f: Flight): [Vec3, Vec3][] => {
  const film = new Director(f, t);
  const out: [Vec3, Vec3][] = [];
  for (let s = 0; s < film.length; s += 1 / 12) {
    const at = film.at(s);
    const h = sampleFlight(f, at.sim);
    out.push([at.shot.cam(at.sim, at.x).eye, add(h.p, quatRotate(h.q, [0, 0, 0.6]))]);
  }
  return out;
};

/** Where the crags stand: the same every time for the same ground and flight. */
export const placeCrags = (t: Terrain, f: Flight, shapes: Shape[], lay = survey(t, f.samples.map((s) => s.p))): Crag[] => {
  const path = f.samples.map((s) => s.p);
  const spots = wallPoints(t, path);
  const rand = rng(41);
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [spots[i], spots[j]] = [spots[j]!, spots[i]!];
  }
  const flown = hash(path, 16);
  const wall = standing(t, lay);
  const sight = sightlines(t, f);
  const crossed = new Map<number, number[]>();
  const bin = (x: number, y: number, z: number) => ((x + 2048) * 4096 + z + 2048) * 4096 + y + 2048;
  sight.forEach(([eye, face], i) => {
    const d = sub(face, eye);
    const steps = Math.ceil(len(d) / 8);
    for (let k = 0; k <= steps; k++) {
      const p = addScaled(eye, d, k / Math.max(1, steps));
      const id = bin(Math.floor(p[0] / 24), Math.floor(p[1] / 24), Math.floor(p[2] / 24));
      const l = crossed.get(id);
      if (!l) crossed.set(id, [i]);
      else if (l[l.length - 1] !== i) l.push(i);
    }
  });
  const tried = new Int32Array(sight.length);
  let stamp = 0;
  const inSight = (k: Crag, b: ReturnType<typeof bounds>): boolean => {
    stamp++;
    const r = b.r + 6;
    const at = (v: number) => Math.floor(v / 24);
    for (let x = at(b.mid[0] - r); x <= at(b.mid[0] + r); x++)
      for (let y = at(b.mid[1] - r); y <= at(b.mid[1] + r); y++)
        for (let z = at(b.mid[2] - r); z <= at(b.mid[2] + r); z++)
          for (const i of crossed.get(bin(x, y, z)) ?? []) {
            if (tried[i] === stamp) continue;
            tried[i] = stamp;
            const [eye, face] = sight[i]!;
            if (blocks(k, b, eye, face) || boxDistance(k, b, eye) < 4) return true;
          }
    return false;
  };
  const taken = new Map<number, Crag[]>();
  const cell = (p: Vec3, i = 0, j = 0, k = 0) => ((Math.floor(p[0] / 16) + i + 2048) * 4096 + Math.floor(p[2] / 16) + k + 2048) * 4096 + Math.floor(p[1] / 16) + j + 2048;
  const out: Crag[] = [];
  // big ones first, then what fills in round them
  for (const [from, to, share, apart, floor] of [[9, 13, 0.14, 0.8, 0.16], [5.5, 9, 0.18, 0.75, 0.16], [3, 5.5, 0.16, 0.8, 0.18]] as const) {
    for (const p of spots) {
      if (rand() > share) continue;
      // they gather along some beds and down some buttresses, with quiet wall between
      const bed = bedOf(p[0], p[1], p[2]);
      const along = p[0] + p[2];
      const beds = fbm(bed / 17 + 3.1, along / 160, 2);
      const ribs = fbm(along / 34 - 8.2, p[1] / 90, 2);
      if (Math.max(beds, ribs) + 0.3 * rand() < floor + 0.12) continue;
      const size = from + (to - from) * rand() * rand();
      // close to other crags already?
      let crowded = false;
      for (let i = -1; i <= 1 && !crowded; i++)
        for (let j = -1; j <= 1 && !crowded; j++)
          for (let k = -1; k <= 1 && !crowded; k++)
            crowded = !!taken.get(cell(p, i, j, k))?.some((o) => len(sub(o.c, p)) < apart * (o.size + size));
      if (crowded) continue;
      // mostly the two layered scans; the blocky ones for variety
      const pick = rand();
      const shape = pick < 0.35 ? 0 : pick < 0.7 ? 1 : pick < 0.85 ? 2 : 3;
      const mirror = rand() < 0.5 ? 1 : -1;
      const k = seat(t, wall, shapes[shape]!, shape, p, size, (rand() - 0.5) * 0.24, (rand() - 0.5) * 0.24, mirror, 1.05 + 0.55 * rand());
      if (!k) continue;
      let b = bounds(k, shapes[shape]!);
      // the lip stays as it was shaped, and nothing comes near the flight or between it and a camera
      if (Math.hypot(k.c[0] - f.exit[0], k.c[2] - f.exit[2]) < 16 + size && b.mid[1] + b.e[1] > f.exit[1] - 3) continue;
      const tooNear = () => flown(b.mid, b.r + TUBE, (q) => boxDistance(k, b, q) < TUBE * TUBE) || inSight(k, b);
      if (tooNear()) {
        // flatter, it may still fit
        k.deep *= 0.45;
        k.c = addScaled(k.c, k.n, -0.3);
        b = bounds(k, shapes[shape]!);
        if (tooNear()) continue;
      }
      const id = cell(k.c);
      let l = taken.get(id);
      if (!l) taken.set(id, (l = []));
      l.push(k);
      out.push(k);
    }
  }
  return out;
};

/** The same in a worker, while the pictures are still loading. */
export const placeApart = (t: Terrain, f: Flight, shapes: Shape[], lay: Lay): Promise<Crag[]> =>
  new Promise((ok, no) => {
    const w = new Worker(new URL("./crags.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<Crag[]>) => (ok(e.data), w.terminate());
    w.onerror = (e) => no(new Error(e.message));
    w.postMessage([t, f, shapes, lay]);
  });

// ------------------------------------------------------------ drawing ---
const CELL = 64;
const FLOATS = 16;
/** Pixels across at which a crag drops to the next level of detail, and vanishes. */
const STEPS = [560, 170, 12];
interface Cluster { lo: Vec3; hi: Vec3; list: { at: number; c: Vec3; n: Vec3; mid: Vec3; r: number; size: number; shape: number }[] }

export class Crags {
  /** solid, and handing over between levels */
  private progs: Program[];
  private tex: Tex;
  private clusters: Cluster[] = [];
  private data = new Float32Array(0);
  /** one per shape, level of detail and program: the instances drawn this frame */
  private bins: { mesh: Mesh; buffer: WebGLBuffer; list: Float32Array; n: number }[] = [];
  private half: [number, number][];
  count = 0;
  /** each crag and the box round it, for whoever flies past */
  readonly boxes: { k: Crag; b: ReturnType<typeof bounds> }[] = [];
  /** and the scans they are cut from */
  readonly shapes: Shape[];

  constructor(private gl: GL, shapes: Shape[], pics: ImageBitmap[]) {
    this.shapes = shapes;
    this.half = shapes.map((s) => s.half);
    this.tex = layers(gl, pics);
    this.progs = [createProgram(gl, "crags", VS, FS(false)), createProgram(gl, "cragsFading", VS, FS(true))];
  }

  /** Put the crags up once they have their places. */
  stand(all: Crag[]) {
    const { gl, shapes } = this;
    this.count = all.length;
    this.data = new Float32Array(all.length * FLOATS);
    const cells = new Map<string, Cluster>();
    all.forEach((k, i) => {
      this.data.set([...k.c, k.size, ...k.t, k.deep * k.mirror, ...k.n, k.wide, ...k.bend, 1], i * FLOATS);
      const b = bounds(k, shapes[k.shape]!);
      this.boxes.push({ k, b });
      const key = k.c.map((v) => Math.floor(v / CELL)).join();
      let c = cells.get(key);
      if (!c) cells.set(key, (c = { lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], list: [] }));
      for (let a = 0; a < 3; a++) {
        c.lo[a] = Math.min(c.lo[a]!, b.mid[a]! - b.r);
        c.hi[a] = Math.max(c.hi[a]!, b.mid[a]! + b.r);
      }
      c.list.push({ at: i * FLOATS, c: k.c, n: k.n, mid: b.mid, r: b.r, size: k.size, shape: k.shape });
    });
    this.clusters = [...cells.values()];
    for (const s of shapes)
      for (const lod of s.lods)
        for (let fading = 0; fading < 2; fading++) {
        const buffer = gl.createBuffer();
        const list = new Float32Array(all.length * FLOATS);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, list.byteLength, gl.DYNAMIC_DRAW);
        this.bins.push({ mesh: createMesh(gl, [3], lod.pos, lod.idx, { buffer, layout: [4, 4, 4, 4] }), buffer, list, n: 0 });
      }
  }

  /** `scale` turns metres at one metre's distance into pixels. */
  draw(frame: Record<string, UniformValue>, maps: Record<string, UniformValue>, cam: Vec3, see: Frustum, scale: number) {
    const gl = this.gl;
    for (const b of this.bins) b.n = 0;
    const seen = this.clusters
      .filter((c) => see(sub(c.lo, cam), sub(c.hi, cam)))
      .map((c) => ({ c, d: Math.hypot((c.lo[0] + c.hi[0]) / 2 - cam[0], (c.lo[1] + c.hi[1]) / 2 - cam[1], (c.lo[2] + c.hi[2]) / 2 - cam[2]) }))
      .sort((a, b) => a.d - b.d); // near first: they hide the rest
    const emit = (shape: number, lod: number, at: number, fade: number) => {
      const bin = this.bins[(shape * 3 + lod) * 2 + (fade < 1 ? 1 : 0)]!;
      const o = bin.n++ * FLOATS;
      for (let i = 0; i < FLOATS - 1; i++) bin.list[o + i] = this.data[at + i]!;
      bin.list[o + FLOATS - 1] = fade;
    };
    for (const { c } of seen)
      for (const k of c.list) {
        const [x, y, z] = [k.mid[0] - cam[0], k.mid[1] - cam[1], k.mid[2] - cam[2]];
        if (!see([x - k.r, y - k.r, z - k.r], [x + k.r, y + k.r, z + k.r])) continue;
        // from behind its wall a crag has drawn back in (see round_ in the shader); a corner of it could still poke through
        const back = sub(cam, k.c);
        if (dot(k.n, back) < -0.22 * len(back)) continue;
        const px = (k.size * scale) / Math.max(1, Math.hypot(x, y, z));
        // 0 finest .. 3 gone, with a dithered hand-over either side of each step
        let lod = 0;
        while (lod < 3 && px < STEPS[lod]! * 0.87) lod++;
        const over = lod < 3 ? clamp((STEPS[lod]! * 1.15 - px) / (STEPS[lod]! * 0.28), 0, 1) : 0;
        if (lod < 3) emit(k.shape, lod, k.at, over > 0 ? 1 - over || 1e-3 : 1);
        if (over > 0 && lod < 2) emit(k.shape, lod + 1, k.at, -over);
      }
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    this.progs.forEach((prog, fading) => {
      use(gl, prog, frame, maps, { uCrag: this.tex });
      const half = prog.uniforms.get("uHalf");
      const layer = prog.uniforms.get("uLayer");
      for (let i = fading; i < this.bins.length; i += 2) {
        const b = this.bins[i]!;
        if (!b.n) continue;
        const s = Math.floor(i / 6);
        if (half) gl.uniform2f(half.loc, this.half[s]![0], this.half[s]![1]);
        if (layer) gl.uniform1f(layer.loc, s);
        gl.bindBuffer(gl.ARRAY_BUFFER, b.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.list, 0, b.n * FLOATS);
        drawMesh(gl, b.mesh, b.n);
      }
    });
  }
}

const VS = `layout(location=0) in vec3 aP; layout(location=1) in vec4 iC; layout(location=2) in vec4 iT; layout(location=3) in vec4 iN; layout(location=4) in vec4 iB;
uniform vec3 uCam; uniform mat4 uVP; uniform vec2 uHalf; uniform float uTime; uniform sampler2D uPhoto, uPhotoS, uDetail, uCarved;
${DEPTH}${HEIGHT}${ATMOS}${CLOUDSHADE}
out vec3 vRel, vWall, vT, vB, vN; out vec2 vUv; out float vSun, vAo, vOut, vMirror, vFade, vPale, vCarve;
void main(){
  float m = sign(iT.w), size = iC.w; vec3 t = iT.xyz, n = iN.xyz, b = cross(n, t);
  float X = aP.x*size*iN.w*m, Y = aP.y*size/iN.w, bend = iB.x*X*X + iB.y*X*Y + iB.z*Y*Y;
  // the ragged rim goes further back than it was modelled: the wall drawn may lie inside the one measured
  vec2 q = abs(aP.xy)/uHalf; float rim = smoothstep(.6, .95, pow(dot(q*q, q*q), .25));
  float Z = aP.z*size*abs(iT.w) - ${TUCK.toFixed(2)}*rim;
  // seen from behind its wall only loose edges would show: it draws back into the wall as the camera comes round
  float round_ = smoothstep(-.22, .08, dot(n, normalize(uCam - iC.xyz)));
  Z = mix(min(Z, -${TUCK.toFixed(2)}), Z, round_);
  vec3 W = iC.xyz + t*X + b*Y + n*bend, P = W + n*Z;
  // light and shade of the wall behind this point, read as the terrain reads them on a cliff
  vec3 wn; float sun, ao; surface(W.xz, wn, sun, ao);
  { vec4 c = textureLod(uBake, W.xz/SZ+.5, 2.6); float cliff = smoothstep(.72,.45,wn.y)*(1.-inStrip(W.xz)*.6); sun = mix(sun, c.z, cliff); ao = mix(ao, c.w, cliff); wn = normalize(mix(wn, vec3(c.x, sqrt(max(.01,1.-dot(c.xy,c.xy))), c.y), cliff)); }
  vec3 soft = mix(textureLod(uPhoto, W.xz/SZ+.5, 5.).rgb, textureLod(uPhotoS, (W.xz-ST.xy)/ST.zw, 6.).rgb, inStrip(W.xz));
  soft = vec3(min(soft.r,soft.g*1.07), soft.g, min(soft.b,soft.g*.93)); float gray = dot(soft,vec3(.3,.55,.15));
  vPale = clamp(gray/.12, .8, 1.2); // how light the photograph has this side of the valley
  vec2 at = (iC.xz-ST.xy)/ST.zw; vCarve = all(lessThan(abs(at-.5), vec2(.5))) ? step(.5, textureLod(uCarved, at, 0.).r) : 0.;
  vPale *= mix(1., .9, vCarve); // a carved wall is darker in its corners, and holds snow on its ledges only
  // the normal the ground round it is lit by: softer than the face itself
  vWall = wn;
  vSun = sun; vAo = ao; vOut = Z; vMirror = m; vFade = iB.w; vT = t; vB = b; vN = n; vUv = aP.xy/uHalf*.5+.5;
  vSun *= cloudShade(P);
  vRel = P - uCam; gl_Position = logz(uVP*vec4(vRel,1.));
}`;

const FS = (fading: boolean) => `${fading ? "#define FADING\n" : ""}in vec3 vRel, vWall, vT, vB, vN; in vec2 vUv; in float vSun, vAo, vOut, vMirror, vFade, vPale, vCarve; out vec4 o;
uniform vec3 uCam; uniform float uLayer; uniform sampler2D uRock, uDetail; uniform highp sampler2DArray uCrag, uScan;
${ATMOS}${NOISE}
vec3 gX, gY;
${LIMESTONE}
void main(){
#ifdef FADING
  float k = ign(gl_FragCoord.xy); if (vFade > 0. ? k >= vFade : k < 1.+vFade) discard;
#endif
  float dist = length(vRel); vec3 V = -vRel/dist, P = vRel+uCam;
  vec3 face = normalize(cross(dFdx(vRel),dFdy(vRel))); if (dot(face,V) < 0.) face = -face;
  vec4 tex = texture(uCrag, vec3(vUv, uLayer));
  vec2 s = (tex.xy*2.-1.)*1.35; vec3 fine = normalize(vT*s.x*vMirror + vB*s.y + vN*sqrt(max(.05, 1.-dot(s,s))));
  // the scan's normals where its front is seen; the broken sides and ledge tops take grain from the rock detail
  float front = smoothstep(.25,.75,dot(face,vN));
  vec3 N = normalize(mix(face, fine + (face - vN)*.6, front));
  vec3 w = pow(abs(face),vec3(4.)); w /= w.x+w.y+w.z; vec3 q = P/9.;
  vec4 x = texture(uRock,q.zy), y = texture(uRock,q.xz), z = texture(uRock,q.xy); vec4 r = x*w.x+y*w.y+z*w.z;
  vec3 G = vec3(0.,x.y-.5,x.x-.5)*w.x + vec3(y.x-.5,0.,y.y-.5)*w.y + vec3(z.x-.5,z.y-.5,0.)*w.z;
  N = normalize(N - G*(1.4-front)*exp(-dist/160.));
  // towards the contact it turns into the wall it stands in
  float seam = smoothstep(-.35, .7, vOut);
  // broken sides lean to the wall's light too: a sliver turned from the sun would read as a hole
  N = normalize(mix(vWall, N, (.25+.75*seam)*(.3+.7*front)));
  float bright = tex.b*2.;
  // the same grain as the wall round it
  float g1 = dot(w, vec3(texture(uScan,vec3(P.z,-P.y,0.)/vec3(13.,13.,1.)).b, texture(uScan,vec3(P.x,-P.z,0.)/vec3(13.,13.,1.)).b, texture(uScan,vec3(P.x,-P.y,0.)/vec3(13.,13.,1.)).b));
  vec3 grit = texture(uDetail, P.xz/2.3 + P.y*.31).rgb - .5;
  gX = dFdx(vRel); gY = dFdy(vRel);
  vec3 stone_ = limestone(P, bedAt(P), normalize(vec3(vWall.x, min(vWall.y, .25), vWall.z)))*vPale;
  vec3 alb = stone_*clamp(mix(1., 2.*g1, .7), .4, 1.6)
    *mix(1., clamp(bright,.35,1.6), (.65+.35*seam)*mix(.35,1.,front))*mix(.8,1.2,smoothstep(.2,.85,r.b))*mix(.62,1.,smoothstep(.55,1.,r.a))*(1.+.4*grit.z*exp(-dist/60.));
  // fresh snow on whatever faces up, from the same altitude as on the ground
  float line = smoothstep(1050., 2050., P.y);
  // by the true face first: the leaning normal would put snow under the ledges
  float up_ = mix(face.y, N.y, .25) + .12*step(.4, face.y);
  float sn = smoothstep(0.,.12,line)*smoothstep(-.07,.07, up_ + .35*grit.z + .2*grit.x + .25*(1.-bright) + 1.1*(texture(uDetail, P.xz/11. + P.y*.07).b-.5) - mix(1.15,.92,line) - .3*vCarve);
  // the rim is bent back into the wall: its slope is not a ledge, and capped it would read as icing
  vec2 e = vUv*2.-1.; sn *= 1. - .85*smoothstep(.55, .85, sqrt(sqrt(dot(e*e, e*e))));
  alb = mix(alb, vec3(.60,.64,.69)*(1.+.12*grit.y), sn);
  N = normalize(mix(N, face, .3*sn));
  // hollows, undersides and the root of each block see less sky
  float ao = vAo*mix(.6,1.,smoothstep(-.6,1.2,vOut))*mix(1., clamp(bright,.55,1.), .7*(1.-sn));
  float sun = vSun;
  float nl = max(0., dot(N,SUN)), up = .5+.5*N.y;
  vec3 amb = SKYLIGHT*ao*mix(.35,1.,up) + SUNLIGHT*.085*ao*(1.-up*.6);
  // the sunlit wall round a crag lights the faces turned from the sun
  amb += SUNLIGHT*.09*ao*max(0., dot(vWall,SUN))*sun*(1.-nl);
  vec3 col = alb/PI*(SUNLIGHT*nl*sun + amb*PI*.45);
  o = vec4(aerial(col, uCam.y, -V, dist), sunShare(alb/PI*SUNLIGHT*nl*sun, col));
}`;
