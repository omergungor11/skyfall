import { AT_WORK } from "../world/work";
import { buildBody } from "./body";
postMessage(AT_WORK);
const b = buildBody();
postMessage(b, { transfer: [b.v.buffer, b.i.buffer] });
