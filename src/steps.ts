// The start in small pieces. Whatever takes long is a generator: it yields the name of what it has just done, and the page
// answers in between, or a promise, and goes on once that is kept.

export type Steps<T = void> = Generator<string | Promise<unknown>, T>;

/** Within steps: waits for `p` without holding up the page. */
export function* take<T>(p: Promise<T>): Steps<T> {
  let v!: T;
  yield p.then((x) => void (v = x));
  return v;
}

/** Lets the page answer and draw. Unlike a timer it is not slowed down in a tab that nobody looks at. */
const breathe = () =>
  new Promise<void>((ok) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => (c.port1.close(), ok());
    c.port2.postMessage(0);
  });

/** Goes through steps one after the other. `heard` gets the name of each and the milliseconds it took. */
export const run = async <T>(steps: Steps<T>, heard: (name: string, ms: number) => void = () => {}): Promise<T> => {
  for (;;) {
    const t = performance.now();
    const s = steps.next();
    if (s.done) return s.value;
    if (typeof s.value === "string") heard(s.value, performance.now() - t);
    else await s.value;
    await breathe();
  }
};
