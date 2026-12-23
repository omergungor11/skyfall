import { buildBody } from "./body";
onmessage = (e: MessageEvent<number>) => {
  const b = buildBody(e.data);
  postMessage(b, { transfer: [b.v.buffer, b.i.buffer] });
};
