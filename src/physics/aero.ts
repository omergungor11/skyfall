import { clamp, smoothstep } from "../math/vec";

export const G = 9.80665;

/** ISA troposphere density, kg/m^3. */
export const airDensity = (alt: number): number => {
  const T = 288.15 - 0.0065 * alt;
  return 1.225 * Math.pow(T / 288.15, 4.2559);
};

/**
 * Wingsuit polar. Low aspect ratio, so lift keeps building to ~45 deg and
 * stalls softly; the sin^4 term turns it into a flat plate when broadside.
 * Best glide is about 2.5:1 near 16 deg, in line with published flight tests.
 */
export const suitCL = (a: number): number => {
  const s = Math.sin(2 * a);
  return s * (1 - 0.25 * smoothstep(0.75, 1.2, Math.abs(a)));
};
export const suitCD = (a: number): number => {
  const cl = suitCL(a);
  const s = Math.sin(a);
  return 0.12 + 0.32 * cl * cl + 1.05 * s * s * s * s;
};

/** Ram-air canopy. brake: 0 = full glide, 1 = full flare. */
export const canopyCL = (brake: number): number => 0.55 + 0.75 * brake - 0.15 * brake * brake;
export const canopyCD = (brake: number): number => 0.19 + 0.42 * brake * brake;

export const SUIT = {
  mass: 92, // pilot, suit and rig
  area: 1.55,
  /** drag area of the body with the wings not yet pressurised */
  bodyCdA: 0.55,
  /**
   * Arms swept, legs closed. Straight down at 1500 m this drag settles near 405 km/h and at the dive's 66 degrees near 387,
   * just short of the fastest wingsuit flight on record: 396.88 km/h, Fraser Corsan 2017 (guinnessworldrecords.com).
   * No dive here lasts long enough to get there.
   */
  tuckArea: 1.0,
  tuckCdA: 0.135,
  /** Arms and legs stretched to the seams in a pull-out: more cloth, and less drag for the same lift. */
  wideArea: 1.8,
  wideGain: 0.12,
};
export const CANOPY = { area: 24 };

/** Trim angle for a wanted lift coefficient on the unstalled branch. */
export const alphaForCL = (cl: number): number => 0.5 * Math.asin(clamp(cl, -0.9, 0.98));

/** Steady glide solution: used by the tests and to seed the autopilot. */
export const steadyGlide = (alpha: number, alt: number) => {
  const cl = suitCL(alpha);
  const cd = suitCD(alpha);
  const ratio = cl / cd;
  const v = Math.sqrt(
    (2 * SUIT.mass * G) / (airDensity(alt) * SUIT.area * Math.hypot(cl, cd)),
  );
  return { ratio, v };
};
