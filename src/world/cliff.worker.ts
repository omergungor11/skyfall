import { mesh } from "./cliff";
import type { Lay } from "./cliff";

// first the ground, then one column of chunks at a time
let lay: Lay;
onmessage = (e: MessageEvent<Lay | [number, number]>) => {
  if (!Array.isArray(e.data)) return void (lay = e.data);
  const out = mesh(lay, ...e.data);
  postMessage(out, { transfer: out.flatMap((c) => [c.v, c.i.buffer as ArrayBuffer]) });
};
