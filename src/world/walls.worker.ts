import { readPart } from "./wallfile";
import type { Part } from "./wallfile";

onmessage = (e: MessageEvent<Part | null>) => {
  if (!e.data) return;
  const out = readPart(e.data);
  postMessage(out, { transfer: out.flatMap((c) => [c.v, c.i.buffer as ArrayBuffer]) });
};
