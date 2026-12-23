// Work handed to other threads, on the understanding that they may fail, or never answer: the game opens regardless.

/** What is needed of a Worker. */
export type Hand = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror" | "onmessageerror">;
/** Seconds without a word from any worker before they are given up on, and seconds for a job in all. */
export const PATIENCE = { silent: 8, all: 25 };
/** and after which those with nothing left to do take over what the others are stuck on. */
const STUCK = 2;
/** First word of a worker: it has loaded and is at work, so silence no longer means that it never will answer, only that the computer is slow. */
export const AT_WORK = "at work";
/** Seconds for one long job, once its worker has said so. */
const LONG = 90;
const BEAT = 250;

/** Gives up when nobody has called `heard` for a while. Beats are counted, not seconds: while this thread is busy the answers wait too. */
const watch = (give: (why: string) => void, stuck = () => {}) => {
  let { silent, all: most } = PATIENCE;
  let quiet = 0;
  let all = 0;
  const id = setInterval(() => {
    if (++quiet * BEAT === STUCK * 1000) stuck();
    if (quiet * BEAT > silent * 1000) stop(), give(`no answer for ${silent} s`);
    else if (++all * BEAT > most * 1000) stop(), give(`not done after ${most} s`);
  }, BEAT);
  const stop = () => clearInterval(id);
  return { heard: () => void (quiet = 0), wait: () => void (silent = most = LONG), going: () => void (most = LONG), stop };
};

/** One question to one worker; if that comes to nothing, `here` works it out on this thread. */
export const ask = <T>(what: string, make: () => Hand, question: unknown, here: () => T | Promise<T>): Promise<T> =>
  new Promise((ok, no) => {
    let w: Hand | null = null;
    let done = false;
    const end = (then: () => void) => {
      if (done) return;
      done = true;
      clock.stop();
      w?.terminate();
      then();
    };
    const fail = (why: string) =>
      end(() => {
        console.warn(`${what}: the worker failed (${why}); done on the main thread instead.`);
        Promise.resolve().then(here).then(ok, no);
      });
    const clock = watch(fail);
    try {
      w = make();
      w.onmessage = (e: MessageEvent<T>) => ((e.data as unknown) === AT_WORK ? clock.wait() : end(() => ok(e.data)));
      w.onerror = (e) => fail(e.message || "it did not load");
      w.onmessageerror = () => fail("its answer could not be read");
      if (question !== undefined) w.postMessage(question);
    } catch (e) {
      fail((e as Error).message);
    }
  });

/**
 * Many jobs shared out among `n` workers that have each been told `first`. A worker that fails, or is
 * stuck, has its job done by the others.
 * Null when that leaves nobody, or when they fall silent.
 */
export const share = <J, T>(what: string, n: number, make: () => Hand, first: unknown, jobs: readonly J[]): Promise<T[] | null> =>
  new Promise((ok) => {
    const out: T[] = [];
    const left = jobs.map((_, i) => i).reverse(); // taken from the end
    const ready = jobs.map(() => false);
    const crew = new Set<Hand>();
    const idle: (() => void)[] = [];
    let missing = jobs.length;
    let why = "";
    let over = false;
    const end = (r: T[] | null) => {
      if (over) return;
      over = true;
      clock.stop();
      for (const w of crew) w.terminate();
      crew.clear();
      if (!r) console.warn(`${what}: the workers failed (${why}); going on without.`);
      ok(r);
    };
    const clock = watch((w) => ((why = w), end(null)), () => {
      if (idle.length) console.warn(`${what}: a worker is stuck; the others take over.`);
      for (let i = 0; i < jobs.length; i++) if (!ready[i] && !left.includes(i)) left.push(i);
      idle.splice(0).forEach((go) => go());
    });
    const hire = () => {
      let k = -1;
      let w: Hand | null = null;
      const quit = (reason: string) => {
        if (w && !crew.delete(w)) return;
        w?.terminate();
        why = reason;
        if (k >= 0 && !ready[k]) left.push(k);
        console.warn(`${what}: a worker failed (${reason}).`);
        idle.splice(0).forEach((go) => go());
      };
      const more = () => {
        let next = left.pop();
        while (next !== undefined && ready[next]) next = left.pop();
        if (next === undefined) return void ((k = -1), idle.push(more)); // stays in case another fails or hangs
        w!.postMessage(jobs[(k = next)]);
      };
      try {
        w = make();
        crew.add(w);
        w.onmessage = (e: MessageEvent<T>) => {
          clock.heard();
          if ((e.data as unknown) === AT_WORK) return clock.going();
          if (!ready[k]) (out[k] = e.data), (ready[k] = true), missing--;
          if (!missing) end(out);
          else more();
        };
        w.onerror = (e) => (quit(e.message || "it did not load"), crew.size || !missing || end(null));
        w.onmessageerror = () => (quit("its answer could not be read"), crew.size || !missing || end(null));
        w.postMessage(first);
        more();
      } catch (e) {
        quit((e as Error).message);
      }
    };
    if (!missing) return end(out);
    for (let i = 0; i < n; i++) hire();
    if (!crew.size) end(null);
  });
