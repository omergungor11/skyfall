import { createContext } from "./gfx/gl";
import { Renderer } from "./gfx/renderer";
import type { Camera } from "./gfx/renderer";
import { simulate } from "./physics/flight";
import { Director, sampleFlight } from "./film/director";
import { Sound } from "./audio/sound";
import type { BodyMesh } from "./scene/body";
import type { Terrain } from "./world/terrain";
import { clamp, len, smoothstep, sub } from "./math/vec";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const q = new URLSearchParams(location.search);
const MODES = ["Film", "Chase", "Helmet", "Orbit"] as const;

const loadTerrain = () =>
  new Promise<Terrain>((ok, no) => {
    const w = new Worker(new URL("./world/worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ p?: number; t?: Terrain }>) => {
      if (e.data.t) (ok(e.data.t), w.terminate());
      else $("sub").textContent = `Building the mountain, ${Math.round(e.data.p! * 100)}%`;
    };
    w.onerror = (e) => no(new Error(e.message));
  });

const loadBody = () =>
  new Promise<BodyMesh>((ok, no) => {
    const w = new Worker(new URL("./scene/body.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<BodyMesh>) => (ok(e.data), w.terminate());
    w.onerror = (e) => no(new Error(e.message));
  });

const start = async () => {
  const canvas = $<HTMLCanvasElement>("view");
  const gl = createContext(canvas);
  const [terrain, body] = await Promise.all([loadTerrain(), loadBody()]);
  const flight = simulate(terrain);
  const director = new Director(flight, terrain);
  const r = new Renderer(gl, terrain, flight, body);

  let film = 0;
  let sim = 0;
  let mode = 0;
  let playing = false;
  let started = false;
  let yaw = 2.6;
  let pitch = 0.25;
  let dist = 9;
  let scaleRes = Math.min(devicePixelRatio, 1.5);
  let sound: Sound | null = null;
  let muted = false;
  let frameNo = 0;

  const fixed = q.get("size")?.split("x").map(Number);
  const fit = () => {
    const w = fixed?.[0] ?? Math.round(innerWidth * scaleRes);
    const h = fixed?.[1] ?? Math.round(innerHeight * scaleRes);
    canvas.width = w;
    canvas.height = h;
    r.resize(w, h);
  };
  fit();
  addEventListener("resize", fit);

  /** Draw one instant. Everything is a pure function of time, so stills and video match playback. */
  const draw = (): { near: number; shot: number; rate: number } => {
    const at = director.at(film);
    if (mode === 0) sim = at.sim;
    const rate = mode === 0 ? at.rate : 1;
    const s = sampleFlight(flight, sim);
    r.pose(s);
    const head = r.head;
    const camAt = (t: number, x: number): Camera => {
      const m = MODES[mode];
      if (m === "Chase") return director.chase(t, 6, 1.8, 0, 58);
      if (m === "Helmet" || (m === "Film" && at.shot.name === "pov")) return director.pov(t, head);
      if (m === "Orbit") return director.orbit(t, yaw, pitch, dist);
      return at.shot.cam(t, x);
    };
    const cam = camAt(sim, at.x);
    const sh = rate / 50; // roughly a 180 degree shutter at 24 fps
    const prevCam = camAt(sim - sh, Math.max(0, at.x - sh / at.shot.dur / Math.max(rate, 0.1)));
    let fade = 1;
    if (mode === 0) fade = smoothstep(0, 1.6, film) * smoothstep(director.length, director.length - 1.8, film);
    r.render({ time: sim, sample: s, prevSample: sampleFlight(flight, sim - sh), cam, prevCam, fade, bars: mode === 0 ? 2.39 : 0, grainSeed: Math.floor((mode === 0 ? film : sim) * 60) });
    frameNo++;
    const text = (id: string, v: string) => ($(id).textContent = v);
    text("alt", s.p[1].toFixed(0));
    text("spd", (len(s.v) * 3.6).toFixed(0));
    text("agl", Math.max(0, s.agl - 0.9).toFixed(0));
    text("gee", s.g.toFixed(1));
    return { near: len(sub(cam.eye, s.p)), shot: at.index, rate };
  };

  // stills and offline rendering drive the page through this
  const api = {
    length: director.length,
    shots: director.shots.map((s) => ({ name: s.name, dur: s.dur })),
    trees: r.treeCount,
    seek: (t: number, m = 0) => {
      mode = m;
      if (m) sim = t;
      else film = t;
      draw();
      gl.finish();
    },
    /** Orbit the pilot: for inspecting the model. */
    look: (t: number, y: number, p: number, d: number) => {
      [yaw, pitch, dist] = [y, p, d];
      mode = 3;
      sim = t;
      draw();
    },
    gpu: (n: number) => {
      const px = new Uint8Array(4);
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        draw();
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

  $("sub").textContent = "2,600 metres to the meadow";
  $("play").hidden = false;
  film = 1.7;
  draw();

  const setPlaying = (p: boolean) => {
    playing = p;
    $("pp").textContent = p ? "Pause" : "Play";
  };
  const begin = () => {
    if (started) return;
    started = true;
    film = 0;
    sound = new Sound(flight);
    sound.resume();
    $("title").classList.add("off");
    $("bar").hidden = false;
    setPlaying(true);
  };
  const cycle = () => {
    mode = (mode + 1) % MODES.length;
    if (mode === 0) film = nearestFilm(sim);
    $("cam").textContent = MODES[mode]!;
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
    $("snd").textContent = muted ? "Sound off" : "Sound on";
  };
  const toggleData = () => ($("hud").hidden = !$("hud").hidden);
  $("play").onclick = begin;
  $("pp").onclick = () => setPlaying(!playing);
  $("cam").onclick = cycle;
  $("snd").onclick = toggleSound;
  $("data").onclick = toggleData;
  $<HTMLInputElement>("seek").oninput = (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (mode === 0) film = v * director.length;
    else sim = v * flight.events.end;
  };
  addEventListener("keydown", (e) => {
    if (!started) return void (e.code === "Space" && (e.preventDefault(), begin()));
    if (e.code === "Space") (e.preventDefault(), setPlaying(!playing));
    else if (e.code === "KeyC") cycle();
    else if (e.code === "KeyM") toggleSound();
    else if (e.code === "KeyD") toggleData();
    else if (e.code === "KeyR") (film = 0), (sim = 0), setPlaying(true);
  });
  let idle = 0;
  const wake = () => {
    $("bar").classList.remove("idle");
    clearTimeout(idle);
    idle = window.setTimeout(() => $("bar").classList.add("idle"), 2200);
  };
  addEventListener("pointermove", (e) => {
    wake();
    if (e.buttons && e.target === canvas && MODES[mode] === "Orbit") {
      yaw += e.movementX * 0.006;
      pitch = clamp(pitch + e.movementY * 0.005, -0.6, 1.4);
    }
  });
  canvas.addEventListener("wheel", (e) => (dist = clamp(dist * Math.exp(e.deltaY * 0.001), 2.5, 400)), { passive: true });

  let last = performance.now();
  let slow = 0;
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    const raw = now - last;
    last = now;
    if (playing) {
      if (mode === 0) film += dt;
      else sim += dt;
      if (film >= director.length || sim >= flight.events.end) {
        film = 0;
        sim = 0;
        setPlaying(false);
        started = false;
        $("title").classList.remove("off");
        $("play").textContent = "Jump again";
        film = 1.7;
        mode = 0;
        $("cam").textContent = MODES[0];
      }
    }
    if (started || frameNo < 3) {
      const d = draw();
      sound?.update(sampleFlight(flight, sim), film, d.shot, d.rate, d.near, playing);
      $<HTMLInputElement>("seek").value = String(mode === 0 ? film / director.length : sim / flight.events.end);
      // hold the frame rate by giving up pixels, never frames
      slow = raw > 24 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 40 && scaleRes > 0.6 && !fixed) {
        scaleRes *= 0.85;
        slow = 0;
        fit();
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};

start().catch((e: Error) => {
  $("sub").textContent = e.message;
  (window as unknown as { skyfallError: string }).skyfallError = e.message;
  console.error(e);
});
