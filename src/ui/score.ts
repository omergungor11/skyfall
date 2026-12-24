import type { Player } from "../play/player";

/** The scored flight on the page: what it shows is worked out from the player's recorded flight. */
export const scoring = (_el: HTMLElement, _player: Player) => ({
  /** a new flight begins */
  start() {},
  /** once a frame in the air */
  frame() {},
  /** the end card comes up */
  end() {},
});
