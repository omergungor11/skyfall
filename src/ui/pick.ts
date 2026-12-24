import { store } from "../gfx/choice";
import { ROUTES } from "../world/routes";
import type { RouteId } from "../world/routes";
import { focus } from "./host";
import { T } from "./text";

/** The address of this page on another route: everything else that was asked for stays. */
export const addressOf = (href: string, id: RouteId): string => {
  const u = new URL(href);
  if (id === "a") u.searchParams.delete("route");
  else u.searchParams.set("route", id);
  return u.href;
};

const BACK = "back.route"; // the keyboard goes on where it was

/** The choice of route on the title screen. Another one is another mountain to build, so it opens the page again. */
export const pick = (el: HTMLElement, now: RouteId) => {
  const make = (tag: string, on: object, ...inside: (Node | string)[]) => {
    const e = Object.assign(document.createElement(tag), on);
    e.append(...inside);
    return e;
  };
  const inputs = (Object.keys(ROUTES) as RouteId[]).map((id) => make("input", { type: "radio", name: "route", value: id, checked: id === now }) as HTMLInputElement);
  el.className = "pick";
  el.setAttribute("role", "radiogroup");
  el.setAttribute("aria-labelledby", "routes-name");
  el.setAttribute("aria-describedby", "routes-reload");
  el.replaceChildren(
    make("b", { id: "routes-name" }, T.route.name),
    ...inputs.map((i) => {
      const words = T.route[i.value as RouteId];
      return make("label", {}, i, make("span", {}, words.pick, make("small", {}, words.more)));
    }),
    make("small", { id: "routes-reload" }, T.route.reload),
  );
  el.hidden = false;
  if (store.get(BACK)) focus(inputs.find((i) => i.checked)!);
  store.set(BACK, null);

  // arrow keys pass over a choice on their way to the next, so with those the page waits until they rest
  let keyed = false;
  let turn = 0;
  el.onkeydown = () => (keyed = true);
  el.onpointerdown = () => (keyed = false);
  el.onchange = (e) => {
    const id = (e.target as HTMLInputElement).value as RouteId;
    const note = document.getElementById("note")!;
    clearTimeout(turn);
    note.textContent = id === now ? "" : T.route.reopen(T.route[id].pick);
    if (id === now) return;
    turn = window.setTimeout(() => {
      if (document.getElementById("title")!.classList.contains("off")) {
        // already in the air: this flight counts, and the menu goes back to saying which cliff it is from
        for (const i of inputs) i.checked = i.value === now;
        note.textContent = "";
        return;
      }
      if (keyed) store.set(BACK, "1");
      location.replace(addressOf(location.href, id));
    }, keyed ? 1500 : 150);
  };
};
