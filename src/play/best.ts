import { store } from "../gfx/choice";
import type { RouteId } from "../world/routes";
import { read, VERSION } from "./record";

// The five best runs of a route, and the way of the first. They stay in this browser; one that keeps nothing has them until the page closes.

export interface Kept { total: number; gates: number; of: number; run: string }
export const FIVE = 5;

const memory = new Map<string, string>();
const get = (k: string) => memory.get(k) ?? store.get(k);
const set = (k: string, v: string) => {
  store.set(k, v);
  if (store.get(k) === v) memory.delete(k);
  else memory.set(k, v); // shut, or full
};

const whole = (x: unknown, most: number): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= most;
/** Whatever does not look like one of ours, or was flown over other rock, is as good as not there. */
export const best = (route: RouteId): Kept[] => {
  try {
    const all = JSON.parse(get(`best.${route}`) ?? "[]") as unknown;
    if (!Array.isArray(all)) return [];
    return all.filter((k: Partial<Kept> | null): k is Kept => !!k && whole(k.total, 10000) && whole(k.gates, 99) && whole(k.of, 99) && typeof k.run === "string" && read(k.run)?.route === route)
      .map(({ total, gates, of, run }) => ({ total, gates, of, run })).sort((a, b) => b.total - a.total).slice(0, FIVE);
  } catch {
    return [];
  }
};
/** Puts a run where it belongs. Its place counted from 0, or -1 for one that is not among the best; the same run twice stands once. */
export const enter = (route: RouteId, k: Kept, way: string | null): number => {
  const old = best(route).filter((o) => o.run !== k.run);
  const at = old.filter((o) => o.total >= k.total).length;
  if (at >= FIVE) return -1;
  set(`best.${route}`, JSON.stringify([...old.slice(0, at), k, ...old.slice(at)].slice(0, FIVE)));
  if (at === 0) set(`ghost.${route}`, way ? `${VERSION}:${k.total}:${way}` : "");
  return at;
};
/** The way of the best run, if it is still that one's. */
export const ghostOf = (route: RouteId): string | null => {
  const [v, total, way] = (get(`ghost.${route}`) ?? "").split(":");
  return Number(v) === VERSION && way && Number(total) === best(route)[0]?.total ? way : null;
};
