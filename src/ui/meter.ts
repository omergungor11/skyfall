import { byHand } from "../gfx/choice";
import { Q } from "../gfx/quality";
import { num, T } from "./text";

// `?fps` in the address: what a person with a phone in the hand can read off and write down.

/** Frames over a stretch of movement: how many a second, on the whole and in the worst whole second of it. */
export class Tally {
  private frames = 0;
  private time = 0;
  private second = 0;
  private inSecond = 0;
  worst = Infinity;
  add(ms: number) {
    this.frames++;
    this.time += ms;
    this.second += ms;
    this.inSecond++;
    if (this.second < 1000) return;
    this.worst = Math.min(this.worst, (this.inSecond * 1000) / this.second);
    this.second = this.inSecond = 0;
  }
  get seconds() {
    return this.time / 1000;
  }
  get mean() {
    return this.time ? (this.frames * 1000) / this.time : 0;
  }
}

/** Call once a frame. `moving` is what is on the move (a flight, the film): a new one starts a new tally, none keeps the last. */
export const meter = (gl: WebGL2RenderingContext, canvas: HTMLCanvasElement, r: { scale: number; taa: boolean }) => {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const box = document.createElement("pre");
  box.id = "fps";
  document.body.append(box);
  const menu = performance.now() / 1000;
  let tally = new Tally();
  let of: object | null = null;
  let last = 0;
  let since = 0;
  let count = 0;
  let longest = 0;
  return (now: number, moving: object | null) => {
    const ms = last ? now - last : 0;
    last = now;
    if (moving && moving !== of) (of = moving), (tally = new Tally()), (longest = 0);
    else if (moving && ms < 1000) tally.add(ms), (longest = Math.max(longest, ms)); // a second or more is a tab left and come back to
    count++;
    if (!since) since = now;
    if (now - since < 500) return;
    const w = T.fps;
    box.textContent = [
      `${num((count * 1000) / (now - since), 0)} fps`,
      tally.seconds > 1 ? w.run(num(tally.mean, 0), tally.worst < Infinity ? num(tally.worst, 0) : "-", num(longest, 0), num(tally.seconds, 0)) : w.noRun,
      `${w.level}: ${T.levels[Q.level]} (${byHand() ? w.byHand : w.auto})`,
      `${w.drawn}: ${canvas.width}x${canvas.height}${r.taa ? `, ${w.scene} ${num(r.scale * 100, 0)}%` : ""}`,
      `${w.window}: ${innerWidth}x${innerHeight} @${num(devicePixelRatio, 2)}`,
      w.menu(num(menu, 1)),
      card,
    ].join("\n");
    since = now;
    count = 0;
  };
};
