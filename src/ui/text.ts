/** Everything the page says from code. What stands in index.html is still written there. */
const en = {
  loading: (percent: number) => `Loading the mountain, ${percent}%`,
  building: "Building the mountain",
  title: "2,300 metres to the meadow",
  play: "Play",
  pause: "Pause",
  paused: "Paused. P to go on",
  soundOn: "Sound on",
  soundOff: "Sound off",
  modes: { Film: "Film", Chase: "Chase", Helmet: "Helmet", Orbit: "Orbit" },
  levels: { low: "low", medium: "medium", high: "high" },
  now: (level: string) => `, now ${level}`,
  reopenAuto: "Opening again with the picture this computer can keep up with",
  reopen: (level: string) => `Opening again with the ${level} picture`,
  late: (level: string) => `That ran late. Next time the picture will be ${level}`,
  change: "Change it now",
  reset: "The graphics card was reset. Reload the page to go on.",
  hint: {
    jump: "Space to jump",
    fall: "Falling. The suit fills in a few seconds",
    open: ["Space now, open the parachute", "Open the parachute now"],
    fly: ["A and D turn, W dives, S pulls up", "Drag to steer: up dives, down pulls up"],
    high: "Space opens the parachute",
    flare: ["Hold S to flare", "Pull down to flare"],
    canopy: ["A and D steer, W speeds up, S brakes", "Drag to steer: up speeds up, down brakes"],
  },
  score: {
    gates: "gates",
  },
  next: { jump: "Jump", open: "Open" },
  end: {
    tree: "You hit a tree",
    rock: "You hit the mountain",
    after: (kmh: number, seconds: string) => `At ${kmh} km/h, after ${seconds} seconds in the air`,
    low: "Opened too low",
    lowWhy: "The parachute needs about four seconds",
    hard: "Hard landing",
    hardWhy: (speed: string, thumb: boolean) => `Down at ${speed} m/s. ${thumb ? "Pull down" : "Hold S"} just above the grass`,
    perfect: "Perfect landing",
    landed: "Landed",
    landedHow: (speed: string, close: string) => `Down at ${speed} m/s, ${close} m off the rock at the closest`,
  },
};
/** Pairs are for the keyboard and for the thumb. */
export type Words = typeof en;
export const T: Words = en;
