// Quick look at the generated world without a browser: hillshade + flight-line profile.
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { generateTerrain, heightAt, findExit, couloir, SIZE, EDGE_X } from "../src/world/terrain";
const t0 = performance.now();
const t = generateTerrain(2048);
console.log("gen ms", Math.round(performance.now() - t0));
const N = 1024;
const b = Buffer.alloc(N * N * 3);
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const x = (i / N - 0.5) * (SIZE - 40), z = (j / N - 0.5) * (SIZE - 40);
    const h = heightAt(t, x, z);
    const s = (heightAt(t, x + 8, z) - heightAt(t, x - 8, z)) / 16, q = (heightAt(t, x, z + 8) - heightAt(t, x, z - 8)) / 16;
    const l = Math.max(0, (0.5 * s - 0.5 * q + 0.7) / Math.hypot(s, q, 1));
    const c = h < 66 ? [40, 90, 160] : h < 1000 ? [90, 140, 80] : h < 1700 ? [150, 135, 115] : [240, 245, 250];
    for (let k = 0; k < 3; k++) b[(j * N + i) * 3 + k] = Math.min(255, c[k]! * l * 1.3);
  }
mkdirSync("out", { recursive: true });
writeFileSync("out/map.ppm", Buffer.concat([Buffer.from(`P6 ${N} ${N} 255\n`), b]));
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", "out/map.ppm", "out/map.png"]);
console.log("exit", findExit(t));
let row = "";
for (let s = -100; s <= 3600; s += 100) row += `${s}:${Math.round(heightAt(t, EDGE_X + s, couloir(s)))} `;
console.log(row);
