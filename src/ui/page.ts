import { store } from "../gfx/choice";
import { lang, T } from "./text";

/** The words at a dotted name, such as "page.fly". */
export const wordsAt = (words: unknown, name: string) => name.split(".").reduce((o, k) => (o as Record<string, unknown>)?.[k], words) as string;

/** Puts the language into what index.html wrote in English, and sets up the button for the other one. */
export const translate = () => {
  document.documentElement.lang = lang;
  if (lang !== "en") {
    for (const e of document.querySelectorAll<HTMLElement>("[data-t]")) e.textContent = wordsAt(T, e.dataset.t!);
    for (const e of document.querySelectorAll<HTMLElement>("[data-t-aria]")) e.setAttribute("aria-label", wordsAt(T, e.dataset.tAria!));
  }
  const b = document.getElementById("lang")!;
  const other = lang === "en" ? "tr" : "en";
  b.lang = other;
  b.onclick = () => {
    store.set("lang", other);
    store.set("back", "lang"); // the keyboard goes on where it was
    // in the address too: where the browser keeps nothing, that is all that is left of the choice
    const u = new URL(location.href);
    u.searchParams.set("lang", other);
    location.replace(u.href);
  };
};
