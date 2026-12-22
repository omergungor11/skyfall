import { placeCrags } from "./crags";

onmessage = (e: MessageEvent<Parameters<typeof placeCrags>>) => postMessage(placeCrags(...e.data));
