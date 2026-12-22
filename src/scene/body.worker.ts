import { buildBody } from "./body";
const b = buildBody();
postMessage(b, { transfer: [b.v.buffer, b.i.buffer] });
