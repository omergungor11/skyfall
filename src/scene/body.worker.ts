import { AT_WORK } from "../world/work";
import { buildBody } from "./body";
postMessage(AT_WORK);
onmessage = (e: MessageEvent<number>) => {
  const b = buildBody(e.data);
  postMessage(b, { transfer: [b.v.buffer, b.i.buffer] });
};
