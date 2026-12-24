import { FILES } from "../world/files";
import type { Name } from "../world/fetch";
import { ROUTES } from "../world/routes";
import type { Route, RouteId } from "../world/routes";
import { framed } from "./host";
import { num, T } from "./text";

// Keeping the page for when there is no connection. Nothing is stored and no service worker runs until a person asks.

/** The name sw.js reads from. */
const KEPT = "skyfall-offline";
const ABREAST = 3;

/** The world files one route needs, at any level: the walls of other routes are left out. */
export const worldFiles = (route: RouteId) => {
  const others = new Set((Object.values(ROUTES) as Route[]).filter((r) => r.id !== route && r.walls !== ROUTES[route].walls).map((r) => r.walls));
  return (Object.keys(FILES) as Name[]).filter((n) => !others.has(n));
};
const bytes = (names: readonly Name[]) => names.reduce((n, f) => n + FILES[f][0], 0);

type State = "none" | "part" | "old" | "kept";

export const offline = (route: RouteId) => {
  if (!import.meta.env.PROD || framed || !window.isSecureContext || !("serviceWorker" in navigator) || !("caches" in window)) return;
  const keep = document.getElementById("keep") as HTMLButtonElement;
  const drop = document.getElementById("drop") as HTMLButtonElement;
  const word = document.getElementById("kept")!;
  const w = T.offline;
  const at = (path: string) => new URL(import.meta.env.BASE_URL + path, location.origin).href;
  const names = worldFiles(route);
  const world = names.map((n) => at(`world/${n}?${FILES[n][1]}`));
  const size = num((bytes(names) + 1e6) / 1e6, 0); // and the page itself

  /** The page as it is published now, and all the addresses that go with it. */
  const published = async () => {
    const get = async (url: string) => {
      const r = await fetch(url, { cache: "no-cache" });
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.text();
    };
    const [page, list] = await Promise.all([get(at("")), get(at("offline.json"))]);
    const built = (JSON.parse(list) as string[]).map(at);
    return { page, list, built, fresh: ["offline.json", "title.webp", "manifest.webmanifest", "icon.svg"].map(at) };
  };
  const state = async (): Promise<State> => {
    if (!(await caches.has(KEPT))) return "none";
    const c = await caches.open(KEPT);
    const page = await c.match(at(""), { ignoreVary: true });
    if (!page) return "part";
    const now = await published();
    const all = await Promise.all([...now.built, ...world, ...now.fresh].map((u) => c.match(u, { ignoreVary: true })));
    return all.every(Boolean) && (await page.text()) === now.page ? "kept" : "old";
  };

  const show = (s: State, said = "") => {
    keep.hidden = s === "kept";
    keep.disabled = drop.disabled = false;
    keep.textContent = s === "part" ? w.finish : s === "old" ? w.update : w.save(size);
    drop.hidden = s === "none";
    word.textContent = said || (s === "kept" ? w.kept : "");
  };
  const look = (said = "") => state().then((s) => show(s, said), () => show("none", said));

  const save = async () => {
    keep.disabled = drop.disabled = true;
    word.textContent = "";
    keep.textContent = w.saving("0");
    await navigator.serviceWorker.register(at("sw.js"));
    const room = await navigator.storage?.estimate?.();
    const c = await caches.open(KEPT);
    const now = await published();
    // what a file with a hash in its name holds never changes: one that is there stays
    const missing = async (u: string) => !(await c.match(u, { ignoreVary: true }));
    const wanted = [...now.built, ...world];
    const gaps = await Promise.all(wanted.map(missing));
    const line = [...wanted.filter((_, i) => gaps[i]), ...now.fresh];
    const need = line.reduce((n, u) => n + (world.includes(u) ? FILES[names[world.indexOf(u)]!][0] : 0), 1e6);
    if (room?.quota && room.quota - (room.usage ?? 0) < need) throw new DOMException("no room", "QuotaExceededError");
    let done = bytes(names.filter((_, i) => !gaps[now.built.length + i]));
    const worker = async () => {
      for (let u = line.shift(); u; u = line.shift()) {
        const r = await fetch(u, now.fresh.includes(u) ? { cache: "no-cache" } : {});
        if (!r.ok) throw new Error(`${u}: ${r.status}`);
        await c.put(u, r);
        const i = world.indexOf(u);
        if (i >= 0) keep.textContent = w.saving(num((100 * (done += FILES[names[i]!][0])) / bytes(names), 0));
      }
    };
    // one that fails stops; the others bring in what they can, so there is less to finish
    const failed = (await Promise.allSettled(Array.from({ length: ABREAST }, worker))).find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
    // the page itself last: until it is there, the copy does not count; after that, what belonged to an older one goes
    await c.put(at(""), new Response(now.page, { headers: { "content-type": "text/html; charset=utf-8" } }));
    const all = new Set([at(""), ...wanted, ...now.fresh]);
    await Promise.all((await c.keys()).filter((k) => !all.has(k.url)).map((k) => c.delete(k)));
  };

  keep.onclick = () =>
    void save().then(
      () => look(),
      async (e: Error) => {
        console.warn(e);
        const full = e.name === "QuotaExceededError";
        // a copy that cannot be finished only takes up room; a whole older one is left as it is
        if (full && !(await caches.match(at(""), { cacheName: KEPT, ignoreVary: true }))) await caches.delete(KEPT);
        await look(full ? w.full : w.lost);
      },
    );
  drop.onclick = async () => {
    keep.disabled = drop.disabled = true;
    await caches.delete(KEPT);
    await (await navigator.serviceWorker.getRegistration(at("")))?.unregister();
    await look(w.removed);
  };
  void look();
};
