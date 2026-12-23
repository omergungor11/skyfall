// Imported before anything else: the first visit starts with a test of the graphics card that holds this thread for a fifth of a
// second, and what every level needs can be on its way meanwhile. So nothing here may ask for the level.
import { fetcher } from "./fetch";

export const heard = { progress: (_share: number) => {} };
export const get = fetcher((share) => heard.progress(share));
export const heights = [get("base.bin"), get("strip.bin"), get("far.bin")] as const;
