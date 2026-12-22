import { generateTerrain } from "./terrain";
const t = generateTerrain(2048, (p) => postMessage({ p }));
postMessage({ t }, { transfer: [t.h.buffer, t.far.buffer] });
