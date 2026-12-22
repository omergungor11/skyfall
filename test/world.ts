import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { assemble } from "../src/world/terrain";

/** The same ground the browser loads, for tests and scripts. */
export const world = () => {
  const [a, b, c] = ["base", "strip", "far"].map((n) => new Uint8Array(gunzipSync(readFileSync(new URL(`../public/world/${n}.bin`, import.meta.url)))));
  return assemble(a!, b!, c!);
};
