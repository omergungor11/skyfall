// Things that share one buffer are drawn in stretches of it: fewer calls, and nothing uploaded.

/** A stretch of a buffer, `d` metres away at the nearest. */
export interface Run { first: number; n: number; d: number }

/** Joins neighbours, and then across the smallest gaps, until no more than `most` are left: a few things too many cost less than a draw call. */
export const join = (runs: Run[], most: number): Run[] => {
  const gap = (i: number) => runs[i]!.first - runs[i - 1]!.first - runs[i - 1]!.n;
  let limit = 0;
  if (runs.length > most) limit = Math.max(0, runs.slice(1).map((_, i) => gap(i + 1)).sort((a, b) => a - b)[runs.length - most - 1]!);
  const out: Run[] = [];
  runs.forEach((r, i) => {
    const last = out.at(-1);
    if (last && gap(i) <= limit) (last.n = r.first + r.n - last.first), (last.d = Math.min(last.d, r.d));
    else out.push({ first: r.first, n: r.n, d: r.d });
  });
  return out;
};
