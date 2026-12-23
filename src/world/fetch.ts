import { FILES } from "./files";

export type Name = keyof typeof FILES;
export class Missing extends Error {}
/** Files asked for at the same time: few, or the first would come hardly sooner than the last. */
const ABREAST = 3;
/** Seconds without a byte before a file is asked for again, and how often it is asked for in all. */
const STALLED = 20;
const TRIES = 3;

const once = async (name: Name, came: (bytes: number) => void): Promise<Blob> => {
  const stop = new AbortController();
  let id: ReturnType<typeof setTimeout> | undefined;
  const alive = () => (clearTimeout(id), (id = setTimeout(() => stop.abort(), STALLED * 1000)));
  alive();
  try {
    // the hash changes with the file, so whatever a browser or a server has kept of an older one is passed by
    const r = await fetch(`${import.meta.env.BASE_URL}world/${String(name)}?${FILES[name][1]}`, { signal: stop.signal });
    if (!r.ok) throw new Missing(`Could not load ${String(name)} (${r.status}).`);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (const from = r.body!.getReader(); ; ) {
      const { done, value } = await from.read();
      if (done) break;
      alive();
      came(value.length);
      parts.push(value);
    }
    return new Blob(parts, { type: r.headers.get("content-type") ?? "" });
  } finally {
    clearTimeout(id);
  }
};

/**
 * Fetches files in the order they are asked for, a few at a time. A lost connection is tried again, a file that is not there is not.
 * `progress` hears how much of all that has been asked for is here, 0 to 1.
 */
export const fetcher = (progress: (share: number) => void, get = once, pause = 1000) => {
  const line: (() => Promise<void>)[] = [];
  let busy = 0;
  let want = 0;
  let have = 0;
  const next = () => {
    while (busy < ABREAST && line.length) busy++, void line.shift()!().then(() => (busy--, next()));
  };
  return (name: Name): Promise<Blob> => {
    want += FILES[name][0];
    return new Promise((ok, no) => {
      line.push(async () => {
        for (let i = 1; ; i++) {
          let mine = 0;
          try {
            return ok(await get(name, (n) => ((mine += n), (have += n), progress(Math.min(1, have / want)))));
          } catch (e) {
            have -= mine;
            if (e instanceof Missing) return no(e);
            if (i === TRIES) return no(new Error(`Could not load ${String(name)}: the connection was lost. Reload the page to try again.`));
            await new Promise((r) => setTimeout(r, pause * i));
          }
        }
      });
      next();
    });
  };
};
