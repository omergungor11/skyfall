import { expect, it } from "vitest";
import { routeOf, ROUTES } from "../src/world/routes";

it("takes the route from the address, and the film's when it names none we have", () => {
  for (const id of Object.keys(ROUTES)) expect(routeOf(`?route=${id}`)).toBe(id);
  for (const odd of ["", "?route=", "?route=zz", "?route=toString", "?level=low"]) expect(routeOf(odd)).toBe("a");
});
it("keeps a route plain data, so that workers can have it", () => {
  for (const r of Object.values(ROUTES)) {
    expect(structuredClone(r)).toEqual(r);
    expect(Math.hypot(...r.leap)).toBeCloseTo(1, 12);
  }
});
