// Where the level comes from on this page: the address, then a choice by hand, then the test and what play taught.
import { below, isLevel, parseKept, pick, probe, settle } from "./level";
import type { Hints, Kept, Level } from "./level";

const HAND = "level"; // chosen in the menu
const AUTO = "level.auto"; // found by the test, or taken down after a flight that ran late

const page = typeof document !== "undefined";
/** Browsers that keep nothing throw at the mere mention of the storage; the game goes on without. */
export const store = {
  get: (k: string): string | null => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  /** null takes it away */
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      // nothing to be done
    }
  },
};
const query = () => new URLSearchParams(location.search);

/** Nothing here points finer than a finger. A keyboard may still turn up later; the first key pressed tells. */
export const touchOnly = () => page && matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;

/** A test on a context of its own, which is let go of at once: the page's stays clean. */
const test = (): Kept => {
  const kept = parseKept(store.get(AUTO));
  const gl = document.createElement("canvas").getContext("webgl2", { powerPreference: "high-performance" });
  if (!gl) return { level: "low", card: "" };
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const hints: Hints = { card, cores: navigator.hardwareConcurrency ?? 4, touch: touchOnly(), width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
  const found = settle(kept, card, () => pick(probe(gl)?.pace ?? null, hints));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return found;
};

let auto: Kept | null = null;
/** What the menu shows as chosen: a level, or null for "Auto". */
export const byHand = (): Level | null => {
  if (!page) return null;
  const asked = query().get("level");
  const kept = store.get(HAND);
  return isLevel(asked) ? asked : isLevel(kept) ? kept : null;
};
/** The level for this visit. Scripts that draw stills (`?bare`) are not tested: they get "high" unless they ask. */
export const settled = (): Level => {
  if (!page) return "high";
  const hand = byHand();
  if (hand) return hand;
  if (query().has("bare")) return "high";
  auto = test();
  store.set(AUTO, JSON.stringify(auto));
  return auto.level;
};
let chosen: Level | null = null;
/** Remember a choice made in the menu, for the next time the page opens. Going back to "Auto" tests afresh. */
export const choose = (level: Level | null) => {
  chosen = level;
  store.set(HAND, level);
  if (!level) store.set(AUTO, null);
};
/** Open the page again with what was chosen; an address that names a level would win over it, so that part goes. */
export const reopen = () => {
  const u = new URL(location.href);
  u.searchParams.delete("level");
  // a browser that keeps nothing (a frame with storage shut off) can only be told by the address
  if (chosen && store.get(HAND) !== chosen) u.searchParams.set("level", chosen);
  if (u.href === location.href) location.reload();
  else location.replace(u.href);
};
/** Frames ran late with no pixels left to give: the next visit starts a level lower. Never touches a choice by hand. */
export const takeDown = (now: Level): Level | null => {
  const next = below(now);
  if (!auto || !next) return null;
  auto = { ...auto, level: next, late: true };
  store.set(AUTO, JSON.stringify(auto));
  return next;
};
