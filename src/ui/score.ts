import type { Player } from "../play/player";
import { T } from "./text";

const W = T.score;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", words = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (words) e.textContent = words;
  return e;
};
const put = (e: HTMLElement, words: string) => e.textContent !== words && (e.textContent = words);

/** The scored flight on the page: what it shows is worked out from the player's recorded flight. */
export const scoring = (_el: HTMLElement, player: Player) => {
  const { gates } = player.course;
  const told = make("p");
  const count = make("b");
  told.append(count, make("span", "", W.gates));
  document.querySelector("#hud .tele")?.prepend(told); // first: a phone leaves out the last
  return {
    /** a new flight begins */
    start() {},
    /** once a frame in the air */
    frame() {
      put(count, `${player.course.passes(player.flight).filter((t) => t !== null && t <= player.clock).length}/${gates.length}`);
    },
    /** the end card comes up */
    end() {},
  };
};
