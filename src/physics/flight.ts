import {
  add, addScaled, clamp, cross, damp, dot, len, mix, norm, quatFromBasis, rotate, scale, smoothstep, sub,
} from "../math/vec";
import type { Quat, Vec3 } from "../math/vec";
import { noise2 } from "../math/noise";
import { couloir, heightAt, normalAt, SEA } from "../world/terrain";
import type { Terrain } from "../world/terrain";
import { bodyAt } from "../play/hit";
import type { Obstacles, Struck } from "../play/hit";
import { airDensity, alphaForCL, CANOPY, canopyCD, canopyCL, G, SUIT, suitCD, suitCL } from "./aero";

export const enum Phase {
  Ready,
  Exit, // off the wall, suit not yet flying
  Flight,
  Deploy, // canopy out, inflating
  Canopy,
  Run, // feet on the ground
  Done,
}

/** One recorded instant. */
export interface Sample {
  t: number;
  phase: Phase;
  p: Vec3; // centre of mass
  v: Vec3;
  /** body axes: +x right, +y back (spine side up), +z towards the head */
  q: Quat;
  inflate: number; // suit
  chute: number; // canopy, 0..1
  brake: number;
  canopyUp: Vec3;
  g: number; // load factor felt by the pilot
  alpha: number;
  bank: number;
  agl: number;
  /** arms swept back and legs together, 0..1 */
  tuck: number;
  /** wings thrown wide against the air, 0..1 */
  flare: number;
}

export interface Flight {
  samples: Sample[];
  hz: number;
  exit: Vec3;
  /** which way the jump went */
  leap: Vec3;
  events: { exit: number; flying: number; edge2: number; deploy: number; open: number; land: number; end: number };
  minClearance: number;
}

const DT = 1 / 240;
export const HZ = 60;
const READY = 7;
/** Hip height above ground when standing. */
export const STAND = 0.95;

/** The push-off: sink into the knees, then drive out. Seconds before the feet leave. */
export const WINDUP = 0.8;
export const DRIVE = 0.25;
const PUSH = { out: 3.8, up: 1.5 };
/** How far the hips have moved out and up, k seconds before the feet leave. */
const windup = (k: number): [number, number] => {
  if (k > DRIVE) return [0, -0.32 * smoothstep(WINDUP, DRIVE + 0.04, k)];
  const s = (1 - k / DRIVE) ** 2; // constant push, so it hands over to free flight without a jerk
  return [0.5 * PUSH.out * DRIVE * s, -0.32 + 0.5 * PUSH.up * DRIVE * s];
};
/** Stands for "has not happened yet"; finite, so blends against it stay numbers. */
export const NEVER = 1e6;

/**
 * What the keys ask for. W and S each want a flight path and pull or push the load that leads there:
 * W pushes over until the pilot hangs weightless, S loads the suit as far as arms can hold it.
 */
const HOLD = { dive: -1.15, climb: 0.6, push: -0.35, pull: 3.3, rest: 1.7 };
/**
 * W with A or D. Weightless there would be nothing to turn with, and enough lift to turn at the usual bank holds the nose up
 * as well. So the pilot rolls further, `over` radians more: the lift then points along the turn and gravity has the dive to itself.
 */
const CARVE = { over: 0.38, alpha: 0.34, load: 1.9 };

/** What the player holds down. turn: right is positive. pitch: up is positive. */
export interface Input {
  turn: number;
  pitch: number;
}
export type Outcome = "" | "rock" | "low" | "hard" | "landed";

/** Steady valley breeze plus eddies; enough to keep the suit working. */
const windAt = (p: Vec3, t: number, agl: number): Vec3 => {
  const k = smoothstep(0, 120, agl) * 1.3 + 0.2;
  return [
    -1.2 + k * noise2(p[0] / 70 + t * 0.2, p[2] / 70),
    k * 0.8 * noise2(p[0] / 55, t * 0.35 + 9),
    0.6 + k * noise2(p[2] / 60 + 5, t * 0.22 + p[0] / 90),
  ];
};

/** A flight that advances one tick at a time. With `input` a person flies it, without it the autopilot does. */
export const createSim = (terrain: Terrain, input?: Input, solids?: Obstacles) => {
  const exit = terrain.exit;
  const { from: EDGE_X, end: EDGE2, leap: LEAP, line: LINE } = terrain.route;
  const ground = (x: number, z: number) => heightAt(terrain, x, z);

  let p: Vec3 = [exit[0], exit[1] + STAND, exit[2]];
  let v: Vec3 = [0, 0, 0];
  let phase = Phase.Ready as Phase;
  let t = 0;
  let since = 0;
  let theta = 1.45; // body pitch above horizontal; upright at the edge
  let thetaDot = 0;
  let heading: Vec3 = [...LEAP];
  let bank = 0;
  let bankDot = 0;
  let inflate = 0;
  let chute = 0;
  let brake = 0;
  let canopyUp: Vec3 = [0, 1, 0];
  let hang: Vec3 = [0, 1, 0]; // where the pilot's head points under canopy
  let g = 1;
  let alpha = 0;
  let minClearance = Infinity;
  let circling = 1;
  let final = false;
  const ev = { exit: NEVER, flying: NEVER, edge2: NEVER, deploy: NEVER, open: NEVER, land: NEVER, end: NEVER };
  if (!input) ev.exit = READY;
  let outcome: Outcome = "";
  let ticks = 0;
  let dive = 0;
  let tuck = 0;
  let flare = 0;
  let touch = 0;
  // what a person can fly into besides the ground: where the body was a tick ago
  const solid = input ? solids : undefined;
  let struck: Struck | null = null;
  /** height of the ground under the pilot: where a wall is drawn as carved rock, of that rock */
  const under = (): number => {
    const h = ground(p[0], p[2]);
    const w = solid?.walls;
    if (!w?.carved(p[0], p[2])) return h;
    const f = w.floor(p[0], p[1], p[2], h + 1);
    return Number.isNaN(f) ? Math.min(h, p[1] - 60) : f;
  };
  let body: ReturnType<typeof bodyAt> | null = null;
  let spare: ReturnType<typeof bodyAt> | undefined;
  // hands take a moment
  let turn = 0;
  let held = 0;
  let lastTurn = 0;
  let pitch = 0;
  const samples: Sample[] = [];
  const go = (n: Phase) => ((phase = n), (since = 0));

  const line = (s: number) => {
    // blend from the launch point into the couloir
    const d = s + EDGE_X - exit[0];
    return mix(exit[2] + (d * LEAP[2]) / LEAP[0], couloir(s, LINE), smoothstep(40, 230, d));
  };
  /** Height the pilot wants to be at, s metres down the line. */
  const wanted = (x: number, spd: number) => {
    const s = x - EDGE_X;
    let hi = -Infinity;
    for (let k = 0; k <= 6; k++) hi = Math.max(hi, ground(x + k * 9, line(s + k * 9)) + k * 5);
    const tight = 22 + 20 * (1 - smoothstep(750, 1050, s)) + 6 * Math.sin(s / 210);
    return hi + tight + spd * 0.02;
  };
  const target: Vec3 = [terrain.route.target[0], 0, terrain.route.target[1]];
  target[1] = ground(target[0], target[2]);
  const finalDir: Vec3 = norm([0.12, 0, 1]);

  const step = () => {
    if (phase === Phase.Done || (outcome && outcome !== "landed" && outcome !== "hard")) return;
    if (input) {
      // a key is all or nothing: a tap asks for a half bank, holding it for all of it
      const want = clamp(input.turn, -1, 1);
      held = want !== 0 && Math.sign(want) === Math.sign(lastTurn) ? held + DT : 0;
      lastTurn = want;
      turn += (want * mix(0.5, 1, smoothstep(0.12, 0.5, held)) - turn) * damp(14, DT);
      pitch += (clamp(input.pitch, -1, 1) - pitch) * damp(14, DT);
    }
    const was = p;
    const agl = p[1] - under();
    const wind = windAt(p, t, agl);
    const air = sub(v, wind);
    const V = Math.max(0.01, len(air));
    const vd = scale(air, 1 / V);
    const rho = airDensity(p[1] + SEA);
    const qd = 0.5 * rho * V * V;
    let force: Vec3 = [0, -SUIT.mass * G, 0];

    if (phase === Phase.Ready) {
      // breathe, crouch, then a run-less push off the lip
      const k = Math.max(0, ev.exit - t);
      const [out, up] = windup(k);
      p = [exit[0] + LEAP[0] * out, exit[1] + STAND + up, exit[2] + LEAP[2] * out];
      theta = 1.45 - 0.5 * smoothstep(WINDUP, DRIVE, k) + 0.12 * smoothstep(DRIVE, 0, k);
      g = 1 + 1.3 * smoothstep(DRIVE, DRIVE * 0.5, k);
      if (t >= ev.exit) {
        v = [LEAP[0] * PUSH.out, PUSH.up, LEAP[2] * PUSH.out];
        thetaDot = -0.75;
        ev.exit = t;
        go(Phase.Exit);
      }
    } else if (phase === Phase.Exit || phase === Phase.Flight) {
      const gamma = Math.asin(clamp(vd[1], -1, 1));
      const horiz: Vec3 = [vd[0], 0, vd[2]];
      if (len(horiz) > 0.08) {
        const h = norm(horiz);
        heading = norm(add(scale(heading, 1), scale(h, damp(4, DT) * clamp(qd / 120, 0, 1))));
      }
      alpha = theta - gamma;
      // cells fill through the inlets once there is dynamic pressure
      inflate += (smoothstep(20, 170, qd) - inflate) * damp(2.2, DT);

      // --- pilot ---
      const s = p[0] - EDGE_X;
      const spd = Math.max(12, Math.hypot(v[0], v[2]));
      let aCmd: number;
      const [swept, wide] = input ? [tuck, flare] : [0, 0]; // the film shows the pose but keeps flying the plain suit
      const S = mix(mix(SUIT.area, SUIT.tuckArea, swept), SUIT.wideArea, wide);
      // a half-filled suit barely answers; full control comes with speed, clear of the wall
      const say = inflate * smoothstep(2.5, 6.5, t - ev.exit);
      const look = clamp(spd * 1.6, 25, 110);
      const past2 = s > EDGE2;
      if (input) {
        const load = (n: number) => alphaForCL((n * SUIT.mass * G) / Math.max(1, qd * S * inflate));
        const toward = (path: number) => Math.cos(gamma) + (1.2 * (path - gamma) * V) / G;
        // in a turn a pilot loads the suit, or the bank only slides them sideways and down
        const steep = 1 / Math.max(0.5, Math.cos(bank));
        const rest = Math.min(0.27 + 0.26 * (steep - 1), load(HOLD.rest * steep));
        const to = pitch < 0
          ? clamp(load(Math.max(HOLD.push * (1 - Math.abs(turn)), toward(HOLD.dive))), -0.2, 0.27) * Math.cos(bank)
            + Math.min(CARVE.alpha, load(CARVE.load)) * mix(Math.sin(bank) ** 2, Math.abs(Math.sin(bank)), Math.abs(turn))
          : Math.min(mix(0.62, 0.43, smoothstep(38, 58, V)) + 0.04 * (steep - 1), load(clamp(toward(HOLD.climb), 1, HOLD.pull)));
        aCmd = mix(rest, pitch < 0 ? to : Math.max(rest, to), Math.abs(pitch) * say);
      }
      else if (qd < 260 && phase === Phase.Exit) aCmd = clamp(theta - gamma, 0.1, 0.62);
      else if (past2) aCmd = 0.29; // best glide out over the valley
      else {
        const dy = wanted(p[0] + look * heading[0], spd) - p[1];
        const gd = Math.max(-1.0, Math.atan2(dy, look)); // never chase the line steeper than this
        // required curvature -> required lift
        const n = Math.cos(gamma) + ((gd - gamma) * V * 1.15) / G;
        const cl = (n * SUIT.mass * G) / Math.max(1, qd * SUIT.area * Math.max(0.5, Math.cos(bank)));
        aCmd = clamp(0.5 * Math.asin(clamp(cl, 0.03, 0.95)), 0.03, 0.6);
      }
      // stand off the wall while the suit is still filling: head-low, then pitch up
      // the body says it first: arms go back at once and further as the air gets hard, or out wide against the load
      const [asksDive, asksPull] = input ? [Math.max(0, -pitch) * say, Math.max(0, pitch) * say] : [0.7 * smoothstep(0.22, 0.05, aCmd) * inflate, 0.6 * smoothstep(0.36, 0.6, aCmd) * inflate];
      tuck += (asksDive * mix(0.62, 1, smoothstep(45, 80, V)) - tuck) * damp(input ? 8 : 3, DT);
      flare += (asksPull * mix(0.6, 1, smoothstep(1.1, 2.4, g)) - flare) * damp(input ? 12 : 3, DT);
      const thetaCmd = phase === Phase.Exit && qd < 260 ? mix(0.15, -0.62, smoothstep(0, 1.6, since)) : gamma + aCmd;
      const auth = clamp(qd / 350, 0.12, 1);
      // a person flies with arms and legs at full authority; the film's autopilot is gentler
      const [stiff, calm] = input && phase === Phase.Flight ? [80, 13] : [34, 8.5];
      thetaDot += (auth * stiff * (thetaCmd - theta) - (2.2 + calm * Math.sqrt(auth)) * thetaDot) * DT;
      theta += thetaDot * DT;

      const lx = p[0] + look * 1.25;
      const home = Math.hypot(target[0] - p[0], target[2] - p[2]);
      const want: Vec3 = !past2 ? norm([lx - p[0], 0, line(lx - EDGE_X) - p[2]]) : home > 90 ? norm([target[0] - p[0], 0, target[2] - p[2]]) : heading;
      const side = heading[0] * want[2] - heading[2] * want[0];
      const bCmd = input ? turn * (1.08 + CARVE.over * Math.max(0, -pitch) * smoothstep(HOLD.dive, HOLD.dive + 0.4, gamma)) * say : phase === Phase.Exit ? 0 : clamp(Math.atan((2.2 * side * spd * spd) / (look * G)), -1.0, 1.0);
      const wob = 0.05 * noise2(t * 0.9, 3) + 0.02 * noise2(t * 3.1, 8);
      bankDot += (input ? 62 * (bCmd + wob - bank) - 12.5 * bankDot : 16 * (bCmd + wob - bank) - 7 * bankDot) * DT;
      bank += bankDot * DT;

      // --- aerodynamics ---
      const right = norm(cross(vd, [0, 1, 0]));
      const lift0 = cross(right, vd);
      const liftDir = rotate(lift0, vd, bank);
      const cl = suitCL(alpha) * inflate;
      const cdA = mix(SUIT.bodyCdA * (0.45 + 0.55 * Math.abs(Math.sin(alpha))), mix(suitCD(alpha) * SUIT.area, SUIT.tuckCdA + (suitCD(alpha) - suitCD(0)) * S, swept), inflate) - wide * inflate * SUIT.wideGain * suitCL(alpha) ** 2;
      force = addScaled(force, liftDir, qd * S * cl);
      force = addScaled(force, vd, -qd * cdA);

      if (phase === Phase.Exit && inflate > 0.85 && since > 2) {
        ev.flying = t;
        go(Phase.Flight);
      }
      if (phase === Phase.Flight) {
        if (s < EDGE2) minClearance = Math.min(minClearance, agl);
        if (input) minClearance = Math.min(minClearance, agl);
        else if (ev.edge2 === NEVER && agl > 170 && s > EDGE2 - 60) ev.edge2 = t;
        if (!input && t - ev.edge2 > 3.5 && p[1] - target[1] < 440) {
          ev.deploy = t;
        }
      }
      if (t >= ev.deploy) {
        ev.deploy = t;
        ev.open = t + 4.2;
        canopyUp = scale(vd, -1);
        hang = norm(add(scale(heading, Math.cos(theta)), [0, Math.sin(theta), 0]));
        go(Phase.Deploy);
      }
      if (input && p[1] - under() < 0.45 && t > ev.exit + 0.4) outcome = "rock";
    } else if (phase === Phase.Deploy || phase === Phase.Canopy) {
      tuck -= tuck * damp(5, DT);
      flare -= flare * damp(5, DT);
      // pilot chute and lines take ~0.9 s, then the slider holds the opening back
      if (phase === Phase.Deploy) {
        chute = Math.pow(smoothstep(0.7, 4.0, since), 1.6);
        if (since > 4.2) {
          ev.open = t;
          go(Phase.Canopy);
        }
      } else chute = 1;
      inflate += (0 - inflate) * damp(0.8, DT);

      const right = norm(cross(vd, [0, 1, 0]));
      const lift0 = cross(right, vd);
      // --- pilot: fly to the start of final, burn height there, then land ---
      let bCmd = 0;
      const h = norm([v[0], 0, v[2]]);
      const start = addScaled(target, finalDir, -150);
      const to = sub(start, p);
      if (phase === Phase.Canopy) {
        const dist = Math.hypot(to[0], to[2]);
        if (!final && p[1] - target[1] < 78) final = true;
        let want: Vec3;
        if (final) {
          const rel = sub(target, p);
          const across = dot(rel, [finalDir[2], 0, -finalDir[0]]);
          want = norm(addScaled(finalDir, [finalDir[2], 0, -finalDir[0]], clamp(across / 45, -1.2, 1.2)));
        }
        else if (dist > 40) want = norm([to[0], 0, to[2]]);
        else want = [-h[2] * circling, 0, h[0] * circling];
        const side = h[0] * want[2] - h[2] * want[0];
        const ahead = h[0] * want[0] + h[2] * want[2];
        const err = Math.atan2(side, ahead);
        bCmd = input ? 0.75 * turn : clamp(err * 0.7, -0.42, 0.42) * smoothstep(4, 14, agl);
        const flare = agl < STAND + 2.6 ? smoothstep(STAND + 2.6, STAND + 0.2, agl) : 0;
        const hold = input ? Math.max(0, pitch) : flare;
        brake += (Math.max(hold, 0.12 * Math.abs(bCmd)) - brake) * damp(hold > 0 ? (input ? 10 : 7) : input ? 5 : 2, DT);
        dive = input ? Math.max(0, -pitch) : 0;
      }
      bankDot += (input ? 15 * (bCmd - bank) - 6.2 * bankDot : 5 * (bCmd - bank) - 3.6 * bankDot) * DT;
      bank += bankDot * DT;
      const liftDir = rotate(lift0, vd, bank);
      const S = CANOPY.area;
      const c2 = chute * chute;
      const cl = canopyCL(brake) * (1 - 0.38 * dive) * c2; // front risers down: steeper and faster
      const cd = mix(0.75, canopyCD(brake) * (1 + 0.5 * dive), c2) * chute + 0.02;
      force = addScaled(force, liftDir, qd * S * cl);
      force = addScaled(force, vd, -(qd * (S * cd * (0.12 + 0.88 * chute) + 0.7 + inflate * 0.5)));
      heading = norm(add(heading, scale(h, damp(2, DT))));
      alpha = 0.12 + brake * 0.4;

      if (input && agl <= STAND) {
        const up = normalAt(terrain, p[0], p[2], 3);
        touch = -dot(v, up);
        if (phase === Phase.Deploy) outcome = "low";
        else if (up[1] < 0.72 || touch > 9) outcome = "rock";
        else outcome = touch > 4.5 ? "hard" : "landed";
      }
      if (agl <= STAND && phase === Phase.Canopy && (!outcome || outcome === "landed" || outcome === "hard")) {
        ev.land = t;
        go(Phase.Run);
      }
    } else if (phase === Phase.Run) {
      // run it out and collapse the canopy behind
      const sp = Math.hypot(v[0], v[2]);
      const ns = Math.max(0, sp - (1.6 + sp * 0.55) * DT);
      const h = sp > 0.05 ? norm([v[0], 0, v[2]]) : heading;
      heading = h;
      v = scale(h, ns);
      p = addScaled(p, v, DT);
      p[1] += (ground(p[0], p[2]) + STAND - p[1]) * damp(14, DT);
      bank *= 1 - damp(5, DT);
      brake = 1;
      chute = 1 - 0.85 * smoothstep(1.2, 5, since);
      g = 1;
      if (since > 14) {
        ev.end = t;
        go(Phase.Done);
      }
    }

    if (phase !== Phase.Ready && phase !== Phase.Run) {
      const a = scale(force, 1 / SUIT.mass);
      const felt: Vec3 = [a[0], a[1] + G, a[2]];
      g += (len(felt) / G - g) * damp(18, DT);
      v = addScaled(v, a, DT);
      p = addScaled(p, v, DT);
      if (phase === Phase.Deploy || phase === Phase.Canopy) {
        // suspended weight: spine follows the load, slightly behind (pendulum)
        const f = norm(felt);
        canopyUp = norm(add(canopyUp, scale(f, damp(phase === Phase.Deploy ? 3 : 2.4, DT))));
        hang = norm(add(hang, scale(canopyUp, damp(1.1 + 2.5 * chute, DT))));
      }
    } else if (phase === Phase.Run) {
      hang = norm(add(hang, scale([0, 1, 0] as Vec3, damp(6, DT))));
      const lay: Vec3 = norm([-heading[0] * 1.2, 1.1 - 1.4 * smoothstep(0.8, 3.6, since), -heading[2] * 1.2]);
      canopyUp = norm(add(canopyUp, scale(lay, damp(1.6, DT))));
    }

    if (solid && !outcome && phase >= Phase.Exit && phase <= Phase.Canopy) {
      const [x, y, z] = axes();
      const now = bodyAt(p, x, y, z, spare);
      if (body && (struck = solid.touch(body, now))) {
        outcome = "rock";
        p = was; // the last place clear of it
      }
      spare = body ?? undefined;
      body = now;
    }

    // the moment of a crash is kept, whether or not its tick was due
    if (ticks++ % (240 / HZ) === 0 || struck) samples.push(record());
    t += DT;
    since += DT;
  };

  /** body axes: right, back, head */
  function axes(): [Vec3, Vec3, Vec3] {
    let z: Vec3;
    let y: Vec3;
    if (phase >= Phase.Deploy) {
      z = hang; // head up
      const back = scale(heading, -1);
      y = norm(addScaled(back, z, -dot(back, z)));
    } else {
      z = [heading[0] * Math.cos(theta), Math.sin(theta), heading[2] * Math.cos(theta)];
      y = [-heading[0] * Math.sin(theta), Math.cos(theta), -heading[2] * Math.sin(theta)];
      y = rotate(y, z, bank);
    }
    return [cross(y, z), y, z];
  }

  function record(): Sample {
    const [x, y, z] = axes();
    return {
      t, phase, p: [...p], v: [...v], q: quatFromBasis(x, y, z), inflate, chute, brake,
      canopyUp: [...canopyUp], g, alpha, bank, agl: p[1] - under(), tuck, flare,
    };
  }

  return {
    step,
    flight: { samples, hz: HZ, exit, leap: LEAP, events: ev, get minClearance() { return minClearance; } } as Flight,
    get phase() { return phase; },
    get outcome() { return outcome; },
    /** what was flown into, if it was not the ground */
    get struck() { return struck; },
    /** speed into the ground at touchdown */
    get touch() { return touch; },
    jump: () => void (phase === Phase.Ready && ev.exit === NEVER && (ev.exit = t + WINDUP)),
    /** The hand needs a moment to reach the pilot chute. */
    pull: () => void (phase === Phase.Flight && ev.deploy === NEVER && (ev.deploy = t + 0.35)),
  };
};
export type Sim = ReturnType<typeof createSim>;

/** The film's flight, start to finish. */
export const simulate = (terrain: Terrain): Flight => {
  const s = createSim(terrain);
  for (let i = 0; i < 240 * 400 && s.phase !== Phase.Done; i++) s.step();
  return s.flight;
};

/** Ground slope helper for camera placement. */
export const upAt = (t: Terrain, x: number, z: number) => normalAt(t, x, z, 6);
