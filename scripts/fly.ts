import { world } from "../test/world";
import { EDGE_X } from "../src/world/terrain";
import { simulate, Phase } from "../src/physics/flight";
import { steadyGlide } from "../src/physics/aero";
for (const a of [6, 10, 16, 22, 30, 40]) { const s = steadyGlide((a * Math.PI) / 180, 1200); console.log("alpha", a, "glide", s.ratio.toFixed(2), "km/h", (s.v * 3.6).toFixed(0)); }
const f = simulate(world());
console.log(f.events, "minClear", f.minClearance.toFixed(1), "exit", f.exit);
let i = 0, last = -1;
for (const s of f.samples) if (i++ % 240 === 0 || s.phase !== last) { last = s.phase;
  const V = Math.hypot(...s.v), H = Math.hypot(s.v[0], s.v[2]);
  console.log(s.t.toFixed(1).padStart(6), ["ready","exit","flight","deploy","canopy","run","done"][s.phase as Phase]!.padEnd(7), `s=${(s.p[0]-EDGE_X).toFixed(0)} z=${s.p[2].toFixed(0)} y=${s.p[1].toFixed(0)} agl=${s.agl.toFixed(1)} kmh=${(V*3.6).toFixed(0)} glide=${(H/Math.max(.1,-s.v[1])).toFixed(2)} a=${(s.alpha*57.3).toFixed(0)} bank=${(s.bank*57.3).toFixed(0)} g=${s.g.toFixed(2)} inf=${s.inflate.toFixed(2)} br=${s.brake.toFixed(2)}`); }
