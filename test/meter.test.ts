import { expect, it } from "vitest";
import { Tally } from "../src/ui/meter";

it("tells the mean rate and the worst whole second", () => {
  const t = new Tally();
  for (let i = 0; i < 120; i++) t.add(1000 / 60);
  for (let i = 0; i < 31; i++) t.add(1000 / 30);
  expect(t.mean).toBeGreaterThan(45);
  expect(t.mean).toBeLessThan(52);
  expect(t.worst).toBeCloseTo(30, 0);
  expect(t.seconds).toBeCloseTo(3, 0);
});
