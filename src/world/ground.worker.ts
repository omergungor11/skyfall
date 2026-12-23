import { layGround, plantWood } from "./ground";
import type { Heights, Seeds } from "./ground";
import { AT_WORK } from "./work";

postMessage(AT_WORK);
const fail = (e: unknown) => setTimeout(() => { throw e; }); // out of the promise, to where the page hears of it
onmessage = (e: MessageEvent<Heights | Seeds>) => {
  if ("wood" in e.data) plantWood(e.data).then((w) => postMessage(w, { transfer: [w.trees.buffer, w.shade.buffer, w.stones.buffer, w.water.v.buffer, w.water.i.buffer] }), fail);
  else
    layGround(e.data).then((g) => {
      const { h, strip, far } = g.terrain, { wide, steep, deep, nx, nz, mask, aside } = g.lay;
      postMessage(g, { transfer: [h, strip, far, wide, steep, deep, nx, nz, mask, aside].map((a) => a.buffer as ArrayBuffer) });
    }, fail);
};
