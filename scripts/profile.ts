// The film's flight from the side, drawn to scale for the README: tsx scripts/profile.ts
import { writeFileSync } from "node:fs";
import { world } from "../test/world";
import { simulate, type Sample } from "../src/physics/flight";
import { heightAt, SEA } from "../src/world/terrain";

const w = world(), f = simulate(w);
const way: { s: Sample; d: number; ground: number }[] = [];
let d = 0, last = f.samples[0]!;
for (const [i, s] of f.samples.entries()) {
  d += Math.hypot(s.p[0] - last.p[0], s.p[2] - last.p[2]);
  last = s;
  if (i % 60 === 0) way.push({ s, d, ground: heightAt(w, s.p[0], s.p[2]) + SEA });
}
const W = 1000, L = 64, K = (W - L - 24) / d, TOP = 3440, LOW = 900, H = (TOP - LOW) * K + 56;
const x = (m: number) => (L + m * K).toFixed(1), y = (alt: number) => (24 + (TOP - alt) * K).toFixed(1);
const kmh = (s: Sample) => Math.hypot(...s.v) * 3.6;
const at = (t: number) => way.reduce((a, b) => (Math.abs(b.s.t - t) < Math.abs(a.s.t - t) ? b : a));
const suit = way.filter((p) => p.s.t > f.events.flying + 10 && p.s.t < f.events.edge2);
const near = suit.reduce((a, b) => (b.s.p[1] + SEA - b.ground < a.s.p[1] + SEA - a.ground ? b : a));
const fast = way.reduce((a, b) => (kmh(b.s) > kmh(a.s) ? b : a));
const n = (v: number) => Math.round(v).toLocaleString("en-US");
const time = (t: number) => `${Math.round(t - f.events.exit)} s`;
const alt = (p: (typeof way)[0]) => p.s.p[1] + SEA;
const land = at(f.events.land), out = way[0]!, open = at(f.events.deploy);
const marks: [typeof out, string, string][] = [
  [out, "The jump", `${n(out.ground)} m above the sea`],
  [near, `Closest to the rock: ${Math.round(f.minClearance)} m`, `${time(near.s.t)} after the jump, ${n(kmh(near.s))} km/h`],
  [fast, "Fastest, just before the second cliff", `${time(fast.s.t)}, ${n(kmh(fast.s))} km/h`],
  [open, "The parachute", `${time(open.s.t)}, ${n(alt(open) - open.ground)} m over the ground`],
];
const draw = (c: { ink: string; soft: string; grid: string; rock: string; line: string; ring: string }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H.toFixed(0)}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif" font-size="15" fill="${c.soft}" role="img" aria-label="Side view of the flight: from ${n(out.ground)} m down to a meadow at ${n(land.ground)} m">
${[1000, 1500, 2000, 2500, 3000].map((a) => `<path d="M${L} ${y(a)}H${W - 24}" stroke="${c.grid}"/><text x="${L - 10}" y="${Number(y(a)) + 5}" text-anchor="end">${n(a)}</text>`).join("\n")}
<path d="M${x(0)} ${y(LOW)}${way.map((p) => `L${x(p.d)} ${y(p.ground)}`).join("")}L${x(d)} ${y(LOW)}Z" fill="${c.rock}"/>
${[0, 1, 2, 3].map((k) => `<text x="${x(k * 1000)}" y="${Number(y(LOW)) + 22}" text-anchor="middle">${k} km</text>`).join("")}
<path d="M${way.map((p) => `${x(p.d)} ${y(alt(p))}`).join("L")}" fill="none" stroke="${c.line}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
${[...marks, [land, "", ""] as const].map(([p]) => `<circle cx="${x(p.d)}" cy="${y(alt(p))}" r="5.5" fill="${c.line}" stroke="${c.ring}" stroke-width="2"/>`).join("")}
${marks.map(([p, a, b]) => `<text x="${Number(x(p.d)) + 14}" y="${Number(y(alt(p))) - 24}" fill="${c.ink}" font-size="17" font-weight="600">${a}</text><text x="${Number(x(p.d)) + 14}" y="${Number(y(alt(p))) - 5}">${b}</text>`).join("\n")}
<text x="${x(land.d)}" y="${Number(y(alt(land))) - 70}" text-anchor="end" fill="${c.ink}" font-size="17" font-weight="600">The meadow</text><text x="${x(land.d)}" y="${Number(y(alt(land))) - 51}" text-anchor="end">${time(land.s.t)}, ${n(land.ground)} m</text>
</svg>
`;
writeFileSync("docs/profile-light.svg", draw({ ink: "#191919", soft: "#59636e", grid: "#e7e7e7", rock: "#d5d9de", line: "#e8541e", ring: "#ffffff" }));
writeFileSync("docs/profile-dark.svg", draw({ ink: "#f0f0f0", soft: "#9aa4af", grid: "#262c34", rock: "#30363f", line: "#ff7a45", ring: "#0d1117" }));
console.log(marks.map((m) => m.slice(1).join(" - ")).join("\n"), d.toFixed(0), "m");
