import "./world/early"; // first
import { boot } from "./boot";
import { Q } from "./gfx/quality";
import { isLevel, Watch } from "./gfx/level";
import type { Level } from "./gfx/level";
import { byHand, choose, reopen, store, takeDown, touchOnly } from "./gfx/choice";
import { Phase } from "./physics/flight";
import type { Sample } from "./physics/flight";
import { sampleFlight } from "./film/director";
import { VIEWS } from "./play/player";
import { Stick } from "./play/touch";
import type { Camera } from "./gfx/renderer";
import type { View } from "./play/player";
import { shutter } from "./play/dive";
import { Sound } from "./audio/sound";
import { LIFE } from "./scene/spray";
import { heightAt, SEA } from "./world/terrain";
import { clamp, len, smoothstep, sub } from "./math/vec";
import { pick } from "./ui/pick";
import { scoring } from "./ui/score";
import { num, T } from "./ui/text";
import { translate } from "./ui/page";
import { focus, framed, host } from "./ui/host";
import { meter } from "./ui/meter";
import { offline } from "./ui/offline";
import { routeOf } from "./world/routes";
import type { RouteId } from "./world/routes";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search);
const MODES = ["Film", "Chase", "Helmet", "Orbit"] as const;

const start = async () => {
  translate();
  const canvas = $<HTMLCanvasElement>("view");
  const { gl, r, terrain, flight, director, player, reveal } = await boot(canvas, (words) => ($("sub").textContent = words));
  player.near.off = q.has("plain"); // for before-and-after pictures by script
  const floor = heightAt(terrain, ...terrain.route.target);

  let film = 0;
  let sim = 0;
  let mode = 0;
  let flying = false; // the player is in the suit, not the film
  let view: View = VIEWS.find((v) => v === store.get("view")) ?? "Helmet";
  let playing = false;
  let started = false;
  let yaw = 2.6;
  let pitch = 0.25;
  let dist = 9;
  let lift = 3;
  // a phone is held close and its pixels are three to one: worth more of them than the level gives, as long as frames keep up
  const sharp = Math.min(devicePixelRatio, touchOnly() ? Math.max(1.5, Q.sharp) : Q.sharp);
  let scaleRes = sharp;
  const fine = r.scale; // TAA draws the scene at this share of the output, and gives that up first when frames run late
  let sound: Sound | null = null;
  let muted = false;
  let frameNo = 0;
  // The menu stands before one still picture. "high" draws it once with every pixel sampled four times; below that a few
  // frames of the live way come together to the same, without the memory for it.
  const STILL = Q.level === "high" ? 0 : 16;
  let still = 0; // live frames left until the picture stands

  const fixed = q.get("size")?.split("x").map(Number);
  const fit = () => {
    const w = fixed?.[0] ?? Math.round(innerWidth * scaleRes);
    const h = fixed?.[1] ?? Math.round(innerHeight * scaleRes);
    canvas.width = w;
    canvas.height = h;
    r.resize(w, h);
  };
  fit();
  addEventListener("resize", () => (fit(), frameNo && !started && backdrop()));

  const text = (id: string, v: string) => $(id).textContent !== v && ($(id).textContent = v);
  const telemetry = (s: Sample) => {
    text("alt", (s.p[1] + SEA).toFixed(0));
    text("spd", (len(s.v) * 3.6).toFixed(0));
    text("agl", Math.max(0, s.agl - 0.9).toFixed(0));
    text("gee", num(s.g, 1));
  };

  /** Draw one instant. Everything is a pure function of time, so stills and video match playback. */
  const draw = (nudge?: (c: Camera) => Camera, live = false, samples = 1): { near: number; shot: number; rate: number } => {
    const at = director.at(film);
    if (mode === 0) sim = at.sim;
    const rate = mode === 0 ? at.rate : 1;
    const s = sampleFlight(flight, sim);
    r.flight = flight;
    r.pose(s);
    const head = r.head;
    const camAt = (t: number, x: number): Camera => {
      const m = MODES[mode];
      if (m === "Chase") return director.chase(t, 6, 1.8, 0, 58);
      if (m === "Helmet" || (m === "Film" && at.shot.name === "pov")) return director.pov(t, head);
      if (m === "Orbit") return director.orbit(t, yaw, pitch, dist, lift);
      return at.shot.cam(t, x);
    };
    let cam = camAt(sim, at.x);
    const sh = rate / 150; // a fast shutter: speed shows, and so does the ground
    let prevCam = camAt(sim - sh, Math.max(0, at.x - sh / at.shot.dur / Math.max(rate, 0.1)));
    if (nudge) cam = prevCam = nudge(cam);
    let fade = 1;
    if (mode === 0) fade = smoothstep(0, 1.6, film) * smoothstep(director.length, director.length - 1.8, film);
    r.render({ time: sim, sample: s, prevSample: sampleFlight(flight, sim - sh), cam, prevCam, fade, bars: mode === 0 && !q.has("full") && (started || q.has("bare") || innerWidth > innerHeight) ? 2.39 : 0, grainSeed: nudge ? 0 : Math.floor((mode === 0 ? film : sim) * 60), cut: `${mode} ${mode === 0 ? at.index : ""}` }, live, samples);
    frameNo++;
    telemetry(s);
    return { near: len(sub(cam.eye, s.p)), shot: at.index, rate };
  };

  const backdrop = () => {
    draw(undefined, STILL > 0);
    still = STILL;
  };

  /** The player's flight, live. */
  const drawFlight = () => {
    const f = player.flight;
    const t = player.clock;
    const s = sampleFlight(f, t);
    r.flight = f;
    r.pose(s);
    const sh = shutter(s);
    const cam = player.camera(view, t, r.head);
    const hit = player.sim.outcome === "rock" || player.sim.outcome === "low";
    r.render({ time: t, sample: s, prevSample: sampleFlight(f, t - sh), cam, prevCam: player.camera(view, t - sh, r.head), fade: hit ? 0.35 : 1, bars: 0, grainSeed: Math.floor(t * 60), cut: view, near: player.near.scene(f, t, LIFE), ...player.scene(t) }, true);
    frameNo++;
    telemetry(s);
    return { s, near: len(sub(cam.eye, s.p)) };
  };

  // stills and offline rendering drive the page through this
  const api = {
    length: director.length,
    shots: director.shots.map((s) => ({ name: s.name, dur: s.dur })),
    trees: r.treeCount,
    player,
    /** One instant on its own: the same pixels whatever came before. `samples` > 1 averages shifted drawings. */
    seek: (t: number, m = 0, samples = 1) => {
      mode = m;
      if (m) sim = t;
      else film = t;
      const d = draw(undefined, false, samples);
      gl.finish();
      return { ...d, s: sampleFlight(flight, sim), events: flight.events };
    },
    /** Frames 1/60 s apart ending at `t`, drawn as live play draws them. */
    live: (t: number, frames = 1, m = 0) => {
      mode = m;
      for (let i = frames - 1; i >= 0; i--) {
        if (m) sim = t - i / 60;
        else film = t - i / 60;
        draw(undefined, true);
      }
      gl.finish();
    },
    /** Time stands still, the camera wavers by less than a pixel: for measuring shimmer. */
    waver: (t: number, i: number, samples = 0) => {
      mode = 0;
      film = t;
      draw((c) => {
        const px = (len(sub(c.target, c.eye)) * 2 * Math.tan((c.fov * Math.PI) / 360)) / canvas.height;
        const a = ((i * 0.618) % 1) - 0.5;
        const b = ((i * 0.755) % 1) - 0.5;
        return { ...c, target: [c.target[0] + a * px, c.target[1] + b * px, c.target[2] - a * px] };
      }, !samples, samples || 1);
    },
    /** Orbit the pilot: for inspecting the model. */
    look: (t: number, y: number, p: number, d: number, up = 3) => {
      [yaw, pitch, dist, lift] = [y, p, d, up];
      mode = 3;
      sim = t;
      draw();
    },
    /** Fly by script: hold turn and pitch for some seconds, pressing the action key first if asked. */
    fly: (o: { view?: View; restart?: boolean; press?: boolean; turn?: number; pitch?: number; for?: number; blind?: boolean; from?: [yaw: number, pitch: number, dist: number] }) => {
      if (o.from) [player.yaw, player.pitch, player.dist] = o.from; // the Free camera
      if (o.restart) player.restart();
      view = o.view ?? view;
      if (o.press) player.action();
      player.input.turn = o.turn ?? 0;
      player.input.pitch = o.pitch ?? 0;
      if (o.blind) return void player.advance(o.for ?? 0);
      // the last quarter second frame by frame, as play would have drawn it
      const tail = Math.min(15, Math.floor((o.for ?? 0) * 60));
      player.advance((o.for ?? 0) - tail / 60);
      for (let i = 0; i < tail; i++) (player.advance(1 / 60), drawFlight());
      drawFlight();
      return { phase: player.sim.phase, outcome: player.sim.outcome, t: player.clock };
    },
    gpu: (n: number) => {
      const px = new Uint8Array(4);
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        draw(undefined, true);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
      return (performance.now() - t0) / n;
    },
  };
  (window as unknown as { skyfall: typeof api }).skyfall = api;
  if (q.has("bare")) {
    $("title").hidden = true;
    $("title").style.display = "none";
    return;
  }

  $("sub").textContent = T.route[terrain.route.id as RouteId].title;
  $("play").hidden = !terrain.route.film;
  offline(terrain.route.id as RouteId);
  const score = scoring($("score"), player);
  $("menu").hidden = false;
  pick($("routes"), routeOf(location.search));
  film = 1.7;
  backdrop();
  reveal();
  // flying asks for passes that the still picture did not, and the driver stops to build them: better now than at the jump
  setTimeout(() => started || (drawFlight(), backdrop()), 200);

  const setPlaying = (p: boolean) => {
    playing = p;
    $("pp").textContent = p ? T.pause : T.play;
  };
  const begin = () => {
    if (started) return;
    started = true;
    film = 0;
    flying = false;
    sound ??= new Sound(flight);
    sound.f = flight;
    sound.resume();
    $("hud").hidden = true;
    $("data").setAttribute("aria-pressed", "false");
    $("title").classList.add("off");
    $("bar").hidden = false;
    setPlaying(true);
  };
  const flyNow = () => {
    started = true;
    flying = true;
    paused = false;
    player.restart();
    score.start();
    held.clear();
    sound ??= new Sound(player.flight);
    sound.f = player.flight;
    sound.resume();
    $("title").classList.add("off");
    $("bar").hidden = true;
    $("end").hidden = true;
    $("hud").hidden = false;
    $("data").setAttribute("aria-pressed", "true");
    $("thumbs").hidden = false;
  };
  const nameCamera = () => {
    $("cam").textContent = T.modes[MODES[mode]!];
    $("cam").setAttribute("aria-label", T.camera(T.modes[MODES[mode]!]));
  };
  nameCamera();
  const home = () => {
    const wasFilm = started && !flying;
    started = false;
    flying = false;
    setPlaying(false);
    film = 1.7;
    mode = 0;
    nameCamera();
    $("title").classList.remove("off");
    for (const id of ["bar", "end", "hud", "thumbs"]) $(id).hidden = true;
    letGo(stick.id);
    text("hint", "");
    sound?.update(sampleFlight(flight, 0), 0, 0, 1, 9, false);
    backdrop();
    offer();
    focus($(wasFilm ? "play" : "fly")); // the keyboard goes on from where it was
  };
  const setView = (v: View) => {
    view = v;
    store.set("view", v);
    for (const i of document.querySelectorAll<HTMLInputElement>("#views input")) i.checked = i.value === v;
  };
  setView(view);
  $("views").onchange = (e) => setView((e.target as HTMLInputElement).value as View);

  const note = (words: string, press?: string, then?: () => void) => {
    $("note").textContent = words;
    if (!press || !words) return;
    const b = document.createElement("button");
    b.textContent = press;
    b.onclick = then!;
    $("note").append(b);
  };
  const again = () => {
    store.set("back", "1"); // the keyboard goes on where it was
    reopen();
  };
  const hand = byHand();
  for (const i of document.querySelectorAll<HTMLInputElement>("#levels input")) i.checked = i.value === (hand ?? "auto");
  if (!hand) $("now").textContent = T.now(T.levels[Q.level]);
  const back = store.get("back");
  if (back) focus(document.querySelector<HTMLElement>(back === "lang" ? "#lang" : "#levels input:checked")!);
  store.set("back", null);
  // arrow keys choose every level they pass, so with those the page waits until they rest
  let keyed = false;
  let turn = 0;
  $("levels").onkeydown = () => (keyed = true);
  $("levels").onpointerdown = () => (keyed = false);
  $("levels").onchange = (e) => {
    const v = (e.target as HTMLInputElement).value;
    choose(isLevel(v) ? v : null);
    clearTimeout(turn);
    if (v === (hand ?? "auto")) return note("");
    note(isLevel(v) ? T.reopen(T.levels[v]) : T.reopenAuto);
    turn = window.setTimeout(() => started || again(), keyed ? 1500 : 150);
  };
  const watch = new Watch();
  let lower: Level | null = null; // the level frames that stayed late have earned for next time
  const offer = () => lower && note(T.late(T.levels[lower]), T.change, again);

  // a phone or tablet is steered with a thumb; if a keyboard turns up after all, with that
  let thumb = touchOnly();
  const stick = new Stick();
  const byThumb = (on: boolean) => {
    thumb = on;
    document.body.classList.toggle("touch", on);
    if (!on) letGo(stick.id);
  };
  const letGo = (id: number | null) => {
    stick.drop(id);
    $("stick").hidden = stick.id === null;
  };
  const showStick = () => {
    const s = $("stick");
    s.hidden = false;
    s.style.translate = `${stick.at[0]}px ${stick.at[1]}px`;
    (s.firstElementChild as HTMLElement).style.translate = `${stick.off[0]}px ${stick.off[1]}px`;
  };
  byThumb(thumb);
  if (thumb && view === "Free") setView("Chase"); // its drag is the stick's
  addEventListener("keydown", () => byThumb(false), { once: true });
  canvas.addEventListener("pointerdown", (e) => {
    if (paused) paused = false; // a tap or a click goes on, as P does
    if (!flying || !thumb || !stick.take(e.pointerId, e.clientX, e.clientY)) return;
    canvas.setPointerCapture(e.pointerId);
    showStick();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== stick.id) return;
    stick.move(e.pointerId, e.clientX, e.clientY);
    showStick();
  });
  for (const k of ["pointerup", "pointercancel", "lostpointercapture"] as const) canvas.addEventListener(k, (e) => letGo(e.pointerId));

  let paused = false;
  const held = new Set<string>();
  const steer = () => {
    const on = (...k: string[]) => (k.some((x) => held.has(x)) ? 1 : 0);
    player.input.turn = on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft") + stick.turn;
    player.input.pitch = on("KeyS", "ArrowDown") - on("KeyW", "ArrowUp") + stick.pitch;
  };
  $("fly").onclick = flyNow;
  $("again").onclick = flyNow;
  $("home").onclick = home;
  $("act").onclick = () => (paused ? (paused = false) : player.action());
  $("leave").onclick = home;
  $("eye").onclick = () => setView(view === "Helmet" ? "Chase" : "Helmet");
  const cycle = () => {
    mode = (mode + 1) % MODES.length;
    if (mode === 0) film = nearestFilm(sim);
    nameCamera();
  };
  const nearestFilm = (t: number) => {
    let best = 0;
    let d = Infinity;
    for (let x = 0; x < director.length; x += 0.1) {
      const e = Math.abs(director.at(x).sim - t);
      if (e < d) (d = e), (best = x);
    }
    return best;
  };
  const toggleSound = () => {
    muted = !muted;
    sound?.mute(muted);
    $("snd").textContent = muted ? T.soundOff : T.soundOn;
  };
  const toggleData = () => $("data").setAttribute("aria-pressed", String(!($("hud").hidden = !$("hud").hidden)));
  $("play").onclick = begin;
  $("pp").onclick = () => setPlaying(!playing);
  $("cam").onclick = cycle;
  $("snd").onclick = toggleSound;
  $("data").onclick = toggleData;
  $("back").onclick = home;
  $<HTMLInputElement>("seek").oninput = (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (mode === 0) film = v * director.length;
    else sim = v * flight.events.end;
  };
  addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!started) return void (e.code === "Space" && !(e.target instanceof HTMLButtonElement) && (e.preventDefault(), flyNow()));
    if (e.code === "Escape") return home();
    if (flying) {
      held.add(e.code);
      if (/^(Space|Arrow)/.test(e.code) && !(e.target instanceof HTMLButtonElement && !$("end").hidden)) e.preventDefault();
      if (e.repeat) return;
      if (e.code === "Space" && !paused) player.action();
      else if (e.code === "KeyR") flyNow();
      else if (e.code === "KeyC") setView(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]!);
      else if (e.code === "KeyM") toggleSound();
      else if (e.code === "KeyH") toggleData();
      else if (e.code === "KeyP") paused = !paused;
      return;
    }
    if (e.code === "Space") (e.preventDefault(), setPlaying(!playing));
    else if (e.code === "KeyC") cycle();
    else if (e.code === "KeyM") toggleSound();
    else if (e.code === "KeyH") toggleData();
    else if (e.code === "KeyR") (film = 0), (sim = 0), setPlaying(true);
  });
  addEventListener("keyup", (e) => held.delete(e.code));
  addEventListener("blur", () => held.clear());
  // out of sight nothing moves or sounds, and a flight waits to be taken up again
  let gone = false;
  host((now) => {
    gone = now;
    sound?.sleep(now);
    if (!now) return;
    held.clear();
    letGo(stick.id);
    if (flying && !player.over && player.sim.phase !== Phase.Ready) paused = true;
  });
  let idle = 0;
  const wake = () => {
    $("bar").classList.remove("idle");
    clearTimeout(idle);
    idle = window.setTimeout(() => $("bar").classList.add("idle"), 2200);
  };
  addEventListener("pointerdown", wake);
  addEventListener("pointermove", (e) => {
    wake();
    if (e.buttons && e.target === canvas && flying && !thumb) {
      player.yaw += e.movementX * 0.006;
      player.pitch = clamp(player.pitch + e.movementY * 0.005, -0.6, 1.4);
    }
    if (e.buttons && e.target === canvas && MODES[mode] === "Orbit") {
      yaw += e.movementX * 0.006;
      pitch = clamp(pitch + e.movementY * 0.005, -0.6, 1.4);
    }
  });
  canvas.addEventListener("wheel", (e) => {
    if (framed && !document.hasFocus()) return; // that wheel is scrolling the page around
    if (flying) player.dist = clamp(player.dist * Math.exp(e.deltaY * 0.001), 2.5, 60);
    else dist = clamp(dist * Math.exp(e.deltaY * 0.001), 2.5, 400);
  }, { passive: true });

  const readout = q.has("fps") ? meter(gl, canvas, r) : null;
  let last = performance.now();
  let slow = 0;
  let easy = 0; // seconds without a late frame
  let patience = 5; // how many of those it takes to try more pixels
  let lost = false;
  canvas.addEventListener("webglcontextlost", () => {
    lost = true;
    home();
    $("menu").hidden = true;
    text("sub", T.reset);
  });
  const loop = (now: number) => {
    if (lost) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    const raw = now - last;
    last = now;
    if (gone) return void requestAnimationFrame(loop);
    readout?.(now, flying ? (!paused && !player.over && player.sim.phase !== Phase.Ready ? player.sim : null) : playing ? director : null);
    if (playing) {
      if (mode === 0) film += dt;
      else sim += dt;
      if (film >= director.length || sim >= flight.events.end) {
        sim = 0;
        home();
      }
    }
    if (started || frameNo < 3 || still > 0) {
      if (flying) {
        steer();
        if (!paused) player.advance(dt);
        const d = drawFlight();
        score.frame();
        const o = player.sim.outcome;
        sound?.update(d.s, player.clock, 0, 1, d.near, !paused && !player.over, { close: player.near.at(player.flight, player.clock), passes: player.near.passes(player.flight) });
        text("hint", paused ? (thumb ? T.pausedTouch : T.paused) : player.hint(floor, thumb));
        text("act", player.next);
        $("act").hidden = !player.next;
        const show = player.over || (o !== "" && player.clock > player.flight.events.land + 4);
        if (show && $("end").hidden) {
          const [h, p] = player.verdict(thumb);
          text("endh", h);
          text("endp", p);
          $("end").hidden = false;
          score.end();
          focus($("again"));
        }
      } else {
        const d = draw(undefined, started || STILL > 0);
        still--;
        sound?.update(sampleFlight(flight, sim), film, d.shot, d.rate, d.near, playing);
        const seek = $<HTMLInputElement>("seek"), at = String(mode === 0 ? film / director.length : sim / flight.events.end);
        seek.value = at;
        seek.style.setProperty("--at", at);
        const told = `${Math.round(Number(at) * (mode === 0 ? director.length : flight.events.end))} s`;
        if (seek.getAttribute("aria-valuetext") !== told) seek.setAttribute("aria-valuetext", told);
      }
      // hold the frame rate by giving up pixels, never frames
      const late = watch.isLate(raw);
      slow = late ? slow + 1 : Math.max(0, slow - 0.5);
      // under TAA the output stays sharp and the scene behind it shrinks first
      const shrink = r.taa && r.scale > 0.5;
      if (slow > 40 && (shrink || scaleRes > 0.6) && !fixed) {
        if (shrink) r.scale *= 0.85;
        else scaleRes *= 0.85;
        slow = 0;
        if (easy < 0) patience *= 2; // the last step up was one too many
        easy = 0;
        fit();
      }
      easy = late ? Math.min(easy, 0) : easy + dt;
      if (easy > patience && (scaleRes < sharp || (r.taa && r.scale < fine)) && !fixed) {
        if (scaleRes < sharp) scaleRes = Math.min(sharp, scaleRes / 0.85);
        else r.scale = Math.min(fine, r.scale / 0.85);
        easy = -10; // on trial
        fit();
      }
      // a ninth of the pixels makes a heavy frame only half as long again: the rest takes a lower level, and that a new page
      if (started && !paused && watch.frame(raw, !fixed && !shrink && scaleRes <= 0.6)) lower = takeDown(Q.level) ?? lower;
    } else watch.idle(raw);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};

start().catch((e: Error) => {
  $("sub").textContent = T.failed(e.message);
  (window as unknown as { skyfallError: string }).skyfallError = e.message;
  console.error(e);
});
