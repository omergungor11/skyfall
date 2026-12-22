import { mesh } from "./cliff";
import type { Chunk, Lay } from "./cliff";
onmessage = (e: MessageEvent<{ lay: Lay; jobs: [number, number][] }>) => {
  const out: Chunk[] = [];
  for (const [a, c] of e.data.jobs) out.push(...mesh(e.data.lay, a, c));
  postMessage(out, { transfer: out.flatMap((k) => [k.v, k.i.buffer as ArrayBuffer]) });
};
