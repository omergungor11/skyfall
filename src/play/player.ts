import type { Camera } from "../gfx/renderer";
import { sampleFlight } from "../film/director";
import { chaseDive, helmetDive } from "./dive";
import { createSim, HZ, NEVER, Phase } from "../physics/flight";
import type { Flight, Input, Sim } from "../physics/flight";
import { add, addScaled, clamp, len, mix, norm, quatRotate, scale, smoothstep } from "../math/vec";
import type { Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import { heightAt } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { Near } from "./near";
import { T } from "../ui/text";
import type { Solids } from "./hit";
import type { Obstacles } from "./hit";
import type { Boxed } from "./near";
import { Course } from "./gates";
import { beside } from "./ghost";
import { blank, lead, take } from "./record";
import type { Run } from "./mode";
import type { RouteId } from "../world/routes";

/** Seconds from the jump until the suit does all that is asked of it: before that the wall just left is near for everybody. */
const FULL = 6.5;

export const VIEWS = ["Helmet", "Chase", "Free"] as const;
export type View = (typeof VIEWS)[number];

/** One flight with a person at the controls. */
export class Player {
  readonly input: Input = { turn: 0, pitch: 0 };
  sim!: Sim;
  /** what is on screen; the simulation runs two samples ahead so there is always something to blend towards */
  clock = 0;
  /** the rings on the way down */
  course = new Course([]);
  /** an earlier flight to be flown against */
  ghost: Flight | null = null;
  yaw = 0.6;
  pitch = 0.2;
  dist = 8;

  /** what the hands have done so far: this flight, to be flown again */
  run!: Run;
  /** a run that flies this one, the hands off; `cue` is the one for the next start */
  tape: Run | null = null;
  cue: Run | null = null;
  /** what the tape holds down, what the simulation feels, and its ticks so far */
  private taped: Input = { turn: 0, pitch: 0 };
  private hands: Input = { turn: 0, pitch: 0 };
  private tick = 0;
  private key = 0;

  /** how close the mountain is, and what that does to the camera */
  readonly near: Near;

  constructor(readonly terrain: Terrain, crags: readonly Boxed[] = [], private solids?: Obstacles & { push?: Solids["push"] }) {
    this.near = new Near(terrain, crags, solids?.walls);
    this.restart();
  }
  get flight() {
    return this.sim.flight;
  }
  restart() {
    this.input.turn = this.input.pitch = 0;
    this.taped = { turn: 0, pitch: 0 };
    this.sim = createSim(this.terrain, this.hands, this.solids);
    this.tick = this.key = this.clock = 0;
    this.run = blank(this.terrain.route.id as RouteId);
    this.tape = this.cue;
    this.cue = null;
    this.advance(this.tape ? lead(this.tape) : 0);
  }
  /** Crashed, or walked away. */
  get over() {
    const o = this.sim.outcome;
    return this.sim.phase === Phase.Done || o === "rock" || o === "low";
  }
  /** Metres to the rock at the closest, under the suit. */
  get close(): number {
    const e = this.flight.events;
    return this.near.closest(this.flight, e.exit + FULL, Math.min(e.deploy, this.flight.samples.length / HZ));
  }
  advance(dt: number) {
    const s = this.flight.samples;
    this.clock += dt;
    while (!this.over && s.length - 2 < this.clock * HZ) this.step();
    this.clock = clamp(this.clock, 0, (s.length - 1.01) / HZ);
  }
  /** One tick, by hand or by tape. */
  private step() {
    const t = this.tape;
    if (t) {
      while (t.keys[this.key] && t.keys[this.key]!.tick <= this.tick) this.taped = t.keys[this.key++]!;
      if (this.tick === t.jump || this.tick === t.pull) this.act();
    }
    take(this.run, this.tick, t ? this.taped : this.input, this.hands);
    this.sim.step();
    this.tick++;
  }
  private act() {
    const e = this.flight.events;
    if (this.sim.phase === Phase.Ready) {
      if (e.exit === NEVER) this.run.jump = this.tick;
      this.sim.jump();
    } else {
      this.sim.pull();
      if (e.deploy !== NEVER) this.run.pull ??= this.tick;
    }
  }
  /** Space does the next thing: jump, then open the parachute. */
  action() {
    if (!this.tape) this.act();
  }

  /** What is on screen at a moment besides this flight. */
  scene(t: number) {
    const g = this.ghost;
    const u = g && beside(g, this.flight, t);
    return { gates: this.course.gates, ghost: g && u !== null ? { flight: g, t: u } : null };
  }
  camera(view: View, t: number, head: Vec3): Camera {
    const cam = this.near.camera(view, this.follow(view, t, head), this.flight, t);
    if (view === "Helmet" || !this.solids?.push) return cam;
    return { ...cam, eye: this.solids.push(cam.eye) };
  }
  private follow(view: View, t: number, head: Vec3): Camera {
    const f = this.flight;
    if (view === "Helmet") return helmetDive(f, t, head);
    const s = sampleFlight(f, t);
    // only the past is known here, so the camera hangs on where the pilot has been heading
    // belly first when upright, head first when flat: forward either way. The bank is taken out, or the belly points out of the turn
    const b = s.phase < Phase.Deploy ? s.bank : 0;
    const face = quatRotate(s.q, [-Math.sin(b), -Math.cos(b), 1]);
    let way = scale(norm([face[0], -0.1, face[2]]), 7);
    for (let k = 0; k < 8; k++) way = addScaled(way, sampleFlight(f, t - k * 0.07).v, 1 / 8);
    const e = f.events;
    const open = smoothstep(e.deploy, e.deploy + 2.5, t) * (1 - smoothstep(e.land, e.land + 3, t));
    let eye: Vec3;
    let target: Vec3;
    if (view === "Free") {
      const c = Math.cos(this.pitch);
      eye = add(s.p, [Math.cos(this.yaw) * c * this.dist, Math.sin(this.pitch) * this.dist, Math.sin(this.yaw) * c * this.dist]);
      target = addScaled(s.p, s.canopyUp, 2.2 * open);
    } else {
      const flat = norm([way[0], way[1] * mix(0.85, 0.35, open), way[2]]);
      const d = mix(mix(4.2, 6.2, smoothstep(e.exit, e.exit + 3, t)), 13, open);
      eye = add(addScaled(s.p, flat, -d), [0, mix(1.7, 3.6, open), 0]);
      const buzz = 0.02 * smoothstep(25, 65, len(s.v));
      target = add(addScaled(addScaled(s.p, flat, 5), s.canopyUp, 2.6 * open), [buzz * noise2(t * 5, 1), buzz * noise2(t * 6, 2), buzz * noise2(t * 5, 3)]);
    }
    const cam: Camera = { eye, target, fov: view === "Free" ? 50 : mix(60, 72, smoothstep(20, 65, len(s.v))), roll: view === "Free" || s.phase >= Phase.Deploy ? 0 : -s.bank * 0.35 };
    if (view === "Chase") return chaseDive(cam, f, t, s.p);
    cam.eye[1] = Math.max(cam.eye[1], heightAt(this.terrain, cam.eye[0], cam.eye[2]) + 0.9);
    return cam;
  }

  /** The one thing worth telling the player right now. */
  hint(floor: number, thumb = false): string {
    if (this.tape) return "";
    const e = this.flight.events;
    const s = this.flight.samples.at(-1)!;
    const by = thumb ? 1 : 0;
    const [due, soon] = this.terrain.route.pull;
    switch (this.sim.phase) {
      case Phase.Ready: return e.exit === NEVER && !thumb ? T.hint.jump : "";
      case Phase.Exit: return T.hint.fall;
      case Phase.Flight:
        if (e.deploy !== NEVER) return "";
        if (s.p[1] - floor < due || (s.p[1] - floor < soon && s.agl < 240)) return T.hint.open[by]!;
        if (this.clock < e.flying + 7) return T.hint.fly[by]!;
        return s.agl > 250 && !thumb ? T.hint.high : "";
      case Phase.Canopy:
        if (s.agl < 14) return T.hint.flare[by]!;
        if (this.clock < e.open + 7) return T.hint.canopy[by]!;
        return "";
      default: return "";
    }
  }
  /** What the one button does now, or nothing. */
  get next(): string {
    if (this.over || this.tape) return "";
    if (this.sim.phase === Phase.Ready) return this.flight.events.exit === NEVER ? T.next.jump : "";
    return this.sim.phase === Phase.Flight && this.flight.events.deploy === NEVER ? T.next.open : "";
  }
  verdict(thumb = false): [string, string] {
    const v = this.flight.samples.at(-1)!;
    const kmh = Math.round(len(v.v) * 3.6);
    switch (this.sim.outcome) {
      case "rock": return [this.sim.struck === "tree" ? T.end.tree : T.end.rock, T.end.after(kmh, (this.clock - this.flight.events.exit).toFixed(0))];
      case "low": return [T.end.low, T.end.lowWhy];
      case "hard": return [T.end.hard, T.end.hardWhy(this.sim.touch.toFixed(1), thumb)];
      case "landed": return [this.sim.touch < 2 ? T.end.perfect : T.end.landed, T.end.landedHow(this.sim.touch.toFixed(1), this.close.toFixed(0))];
      default: return ["", ""];
    }
  }
}
