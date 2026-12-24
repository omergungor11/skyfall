// Flying with a thumb: wherever it comes down is the middle of a stick. Up dives, down pulls, as W and S do.

/** How far the thumb goes for all of it, and how little is not meant, in CSS pixels. */
export const REACH = 58;
const REST = 7;

const axis = (d: number) => Math.sign(d) * Math.min(1, Math.max(0, Math.abs(d) - REST) / (REACH - REST));

export class Stick {
  /** right is positive, up is positive: as the player's input has them */
  turn = 0;
  pitch = 0;
  /** the finger that holds it */
  id: number | null = null;
  /** its middle, and where the thumb is from there */
  at: [number, number] = [0, 0];
  off: [number, number] = [0, 0];

  take(id: number, x: number, y: number): boolean {
    if (this.id !== null) return false;
    this.id = id;
    this.at = [x, y];
    this.move(id, x, y);
    return true;
  }
  /** Each way on its own, so that a dive and a turn can both be had in full. Past its reach the middle comes along: turning back works at once. */
  move(id: number, x: number, y: number) {
    if (id !== this.id) return;
    const pull = (d: number) => Math.sign(d) * Math.max(0, Math.abs(d) - REACH);
    this.at = [this.at[0] + pull(x - this.at[0]), this.at[1] + pull(y - this.at[1])];
    this.off = [x - this.at[0], y - this.at[1]];
    this.turn = axis(this.off[0]);
    this.pitch = axis(this.off[1]);
  }
  drop(id: number | null = this.id) {
    if (id !== this.id) return;
    this.id = null;
    this.turn = this.pitch = 0;
    this.off = [0, 0];
  }
}
