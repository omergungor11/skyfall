import "./score.css";
import { best, enter, ghostOf } from "../play/best";
import { pack, unpack } from "../play/ghost";
import { LINES } from "../play/mode";
import type { Line, Run, Score } from "../play/mode";
import type { Player } from "../play/player";
import { read, whole, write } from "../play/record";
import { scoreOf } from "../play/score";
import type { RouteId } from "../world/routes";
import { touchOnly } from "../gfx/choice";
import { lang, T } from "./text";

const W = T.score;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, words = "") => {
  const e = document.createElement(tag);
  if (words) e.textContent = words;
  return e;
};
const put = (e: HTMLElement, words: string) => e.textContent !== words && (e.textContent = words);
const many = (n: number) => n.toLocaleString(lang);
/** Seconds a split stays on screen. */
const SPLIT = 2.6;

/** The scored flight on the page: what it shows is worked out from the player's recorded flight. */
export const scoring = (el: HTMLElement, player: Player) => {
  const { course, terrain } = player;
  const route = terrain.route.id as RouteId;
  const told = make("p");
  const [count, label] = [make("b"), make("span", W.gates)];
  told.append(count, label);
  document.querySelector("#hud .tele")?.prepend(told); // first: a phone leaves out the last

  const table = make("table");
  const [rows, foot] = [make("tbody"), make("tfoot")];
  table.append(rows, foot);
  const side = make("div");
  side.className = "side";
  const [note, list, share] = [make("p"), make("ol"), make("button", W.share)];
  note.setAttribute("role", "status");
  side.append(note, list, share);
  el.append(table, side);

  // a flight someone sent. An address can hold anything: what is not a run of this route is passed over
  const sent = read(new URLSearchParams(location.search).get("run"));
  if (sent?.route === route) {
    const watch = make("button", W.watch);
    watch.id = "sent";
    const own = document.getElementById("fly");
    watch.onclick = () => ((player.cue = sent), own?.click());
    own?.before(watch);
  }

  /** seconds from the jump to each gate */
  const since = (f: Player["flight"]) => course.passes(f).map((t) => t && t - f.events.exit);
  let done: { score: Score; run: Run; place: number; note: string } | null = null;
  /** The flight has ended: its score, and its place among the others. One that was only watched has none. */
  const settle = () => {
    const run = player.tape ?? player.run;
    const score = scoreOf(player, course, terrain.route.target);
    const old = best(route)[0];
    let place = -1;
    let words: string = player.tape ? W.watched : "";
    if (!player.tape && whole(run)) {
      place = enter(route, { total: score.total, gates: score.gates, of: score.of, run: write(run) }, pack(player.flight));
      if (place === 0 && old) {
        const [mine, theirs] = [since(player.flight).at(-1), player.ghost && since(player.ghost).at(-1)];
        const quicker = mine && theirs ? theirs - mine : 0;
        words = W.best(many(score.total - old.total), quicker >= 0.05 ? quicker.toFixed(1) : "");
      } else if (place === 0) words = W.first;
      else if (old) words = W.short(many(old.total - score.total));
    }
    done = { score, run, place, note: words };
  };
  const value: Record<Line, (s: Score) => string> = {
    gates: (s) => `${s.gates}/${s.of}`,
    close: (s) => W.metres(s.close.toFixed(1)),
    fastest: (s) => W.speed(s.fastest.toFixed(0)),
    touch: (s) => (s.touch === null ? W.none : W.sink(s.touch.toFixed(1))),
    off: (s) => (s.off === null ? W.none : W.metres(s.off.toFixed(0))),
  };
  const row = (name: string, ...cells: string[]) => {
    const [r, th] = [make("tr"), make("th", name)];
    th.scope = "row";
    r.append(th, ...cells.map((c) => make("td", c)));
    return r;
  };
  const address = (run: Run) => {
    const u = new URL(location.pathname, location.href);
    if (route !== "a") u.searchParams.set("route", route);
    u.searchParams.set("run", write(run));
    return u.href;
  };
  share.onclick = async () => {
    const url = address(done!.run);
    try {
      if (touchOnly() && navigator.share) return await navigator.share({ title: "Skyfall", text: W.sentText(many(done!.score.total), T.route[route].down), url });
      await navigator.clipboard.writeText(url);
      put(note, W.copied);
    } catch (e) {
      if ((e as Error).name === "AbortError") return; // thought better of it
      const line = make("input");
      Object.assign(line, { readOnly: true, value: url, ariaLabel: W.link });
      share.replaceWith(line);
      line.select();
      put(note, W.link);
    }
  };
  return {
    /** a new flight begins */
    start() {
      done = null;
      el.hidden = true;
      player.ghost = player.tape ? null : unpack(ghostOf(route), terrain.route.leap);
    },
    /** once a frame in the air */
    frame() {
      const t = player.clock;
      const passed = course.passes(player.flight);
      const last = passed.reduce((a: number, at, i) => (at !== null && at <= t && at > (passed[a] ?? -1) ? i : a), -1);
      put(count, `${passed.filter((at) => at !== null && at <= t).length}/${passed.length}`);
      const theirs = player.ghost && last >= 0 && t - passed[last]! < SPLIT ? since(player.ghost)[last] : null;
      const ahead = theirs ? theirs - (passed[last]! - player.flight.events.exit) : null;
      put(label, ahead === null ? W.gates : ahead >= 0 ? W.ahead(ahead.toFixed(1)) : W.behind((-ahead).toFixed(1)));
      if (!done && player.sim.outcome !== "") settle(); // before the card: who starts again at once keeps it too
    },
    /** the end card comes up */
    end() {
      if (!done) return;
      const { score, run, place } = done;
      rows.replaceChildren(...LINES.map((k) => row(W.lines[k], value[k](score), many(score.points[k]))));
      foot.replaceChildren(row(W.total, "", many(score.total)));
      put(note, done.note);
      list.replaceChildren(...best(route).map((k, i) => {
        const li = make("li");
        if (i === place) li.setAttribute("aria-current", "true");
        li.append(make("b", `${i + 1}`), make("span", W.of(k.gates, k.of)), make("b", many(k.total)));
        return li;
      }));
      side.querySelector("input")?.replaceWith(share);
      share.hidden = !whole(run);
      el.hidden = false;
    },
  };
};
