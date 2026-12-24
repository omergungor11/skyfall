/**
 * How much of what throws, shakes and pulls the player's cameras is kept: all of it, unless the reader has asked for less motion.
 * The film's cameras do not ask.
 */
export const motion = { amount: 1 };

if (typeof matchMedia === "function") {
  const less = matchMedia("(prefers-reduced-motion: reduce)");
  const read = () => (motion.amount = less.matches ? 0.25 : 1);
  read();
  less.addEventListener("change", read);
}
