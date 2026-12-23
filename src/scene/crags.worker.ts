import { AT_WORK } from "../world/work";
import { placeCrags } from "./crags";

postMessage(AT_WORK);
onmessage = (e: MessageEvent<Parameters<typeof placeCrags>>) => postMessage(placeCrags(...e.data));
