import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { world } from "./world";

const sha = (a: Float32Array) => createHash("sha1").update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest("hex");

it("heights come out of their files to the last bit as they did in v0.8", () => {
  const t = world();
  expect([t.h, t.strip, t.far].map(sha)).toEqual(["2235b5adad747e541ce2c7394f1f8d7c74ae84c2", "29de7d4e2cf8fab957df3ba8a9297f105c1a144d", "3c97481aab561bfd8ffcbe39ee51cc53598695b5"]);
});
