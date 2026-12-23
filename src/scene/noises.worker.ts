import { AT_WORK } from "../world/work";
import { noises } from "./noises";

postMessage(AT_WORK);
const n = noises();
postMessage(n, { transfer: [n.cloud.buffer, n.detail.buffer] });
