import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { world } from "./world";
import { simulate } from "../src/physics/flight";

/** Every number of the film's flight, to the last bit. A change here moves the film's cameras, crags and shots (D-008). */
it("leaves the film's flight exactly as it was", () => {
  const f = simulate(world());
  const row = f.samples.flatMap((s) => [s.t, s.phase, ...s.p, ...s.v, ...s.q, s.inflate, s.chute, s.brake, ...s.canopyUp, s.g, s.alpha, s.bank, s.agl]);
  const h = createHash("sha256").update(new Float64Array([...row, ...Object.values(f.events), f.minClearance])).digest("hex");
  expect(h).toBe("34d42277178d7485c7f9ce47fd6ff498c75d029e158a130752fee7063fc452a9");
});
