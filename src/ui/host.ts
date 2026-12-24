import { T } from "./text";

/** Inside somebody else's page. */
export const framed = typeof window !== "undefined" && window.self !== window.top;

/** Moves the keyboard to an element, but never takes it from the page around: that would also scroll it here. */
export const focus = (e: HTMLElement) => (!framed || document.hasFocus()) && e.focus({ preventScroll: true });

/**
 * What the place the page stands in asks of it. `gone` hears when nobody can see it: a hidden tab, or a frame scrolled
 * out of view. In a frame there is also a button for the whole screen, where the frame allows that, and a word about
 * the keyboard while the keys still go to the page around.
 */
export const host = (gone: (now: boolean) => void) => {
  let outside = false;
  let was = false;
  const tell = () => {
    const now = document.hidden || outside;
    if (now !== was) gone((was = now));
  };
  document.addEventListener("visibilitychange", tell);
  tell();
  if (!framed) return;
  document.documentElement.classList.add("framed");
  // with the page's own root the edge is the top window's, whoever's page is in between
  new IntersectionObserver((e) => ((outside = !e.at(-1)!.isIntersecting), tell())).observe(document.documentElement);

  const full = document.getElementById("full")!;
  if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
    full.hidden = false;
    full.onclick = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); // refused this once: the button stays for another try
    document.addEventListener("fullscreenchange", () => (full.textContent = document.fullscreenElement ? T.page.leaveFull : T.page.full));
  }
  if (matchMedia("(pointer: coarse)").matches) return; // a thumb needs no keyboard
  const word = document.getElementById("embed")!;
  word.textContent = T.keysHere;
  const keys = () => (word.hidden = document.hasFocus());
  addEventListener("focus", keys);
  addEventListener("blur", keys);
  keys();
};
