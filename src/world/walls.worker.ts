import { readPart } from "./wallfile";
import type { Part } from "./wallfile";
import { AT_WORK } from "./work";

postMessage(AT_WORK);
onmessage = (e: MessageEvent<Part | null>) => {
  if (!e.data) return;
  const out = readPart(e.data, () => postMessage(AT_WORK)); // a slow computer takes many seconds for a part
  postMessage(out, { transfer: out.flatMap((c) => [c.v, c.i.buffer as ArrayBuffer]) });
};
