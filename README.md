# Skyfall

A two-minute wingsuit film that runs in your browser. A pilot steps off a 2,600 m wall, dives down a couloir a few metres above the rock, shoots over a second cliff, opens a parachute and lands in a meadow.

Nothing is prerecorded. The flight is simulated from aerodynamic forces, and the mountain, pilot, forest, clouds and sound are all generated in code. There are no runtime dependencies and no asset files.

![Leaving the wall](docs/leap.jpg)
![Over the valley](docs/valley.jpg)

## Run it

```bash
pnpm install
pnpm dev
```

Open the printed address in a desktop browser with WebGL2 and press **Jump**.

| Key | |
|---|---|
| Space | play / pause |
| C | camera: film, chase, helmet, orbit (drag and scroll) |
| D | flight data |
| M | sound |
| R | restart |

## The flight

`src/physics` integrates the pilot at 240 Hz.

- **Lift and drag** come from a wingsuit polar, as functions of angle of attack. Best glide is about 2.5:1 at 156 km/h.
- **Air density** follows the ISA standard atmosphere, so the suit flies faster up high.
- **The suit has to inflate.** For the first seconds the pilot simply falls, until dynamic pressure fills the cells.
- **Body pitch** has inertia and is only as controllable as the airflow allows.
- **The parachute** opens over about four seconds, then flies as a ram-air wing with brakes and a landing flare.

A small autopilot plays the pilot. It chooses angle of attack and bank to follow the terrain; it never sets position or speed directly.

What is simplified: the pilot is a point mass with pitch and bank states, not a full six-degree-of-freedom body. Coefficients are tuned to believable published figures, not to wind tunnel data. The canopy's collapse on the ground is animated.

## The engine

`src/gfx` is a small WebGL2 renderer.

- 2048² heightfield shaped by 700,000 erosion droplets, drawn as nested grids out to a 49 km horizon
- closed-form atmospheric scattering shared by sky and haze
- ray-marched volumetric clouds, instanced forest and grass
- 4x MSAA in HDR, per-object motion blur, depth of field, bloom and filmic grading
- logarithmic depth, from the helmet to the horizon

The whole flight is computed before the first frame, so `src/film/director.ts` can place cameras where the pilot is about to be, and time can be slowed or scrubbed freely.

## Checks

```bash
pnpm test        # physics limits, and every shot: framing, line of sight, no camera inside rock
pnpm typecheck
```

With `pnpm exec vite --port 4181` running, `pnpm shots` saves stills and `pnpm render` writes the film as an MP4 without sound (needs Chrome and ffmpeg).

## Versions

**v0.1** (22 December 2026)
- first complete film: 20 shots, 112 seconds
- flight physics, eroded mountain, forest, clouds, smoke, parachute, synthesised sound
- film, chase, helmet and orbit cameras

**Next, v0.2**
- a realistic pilot and wingsuit in place of the current simple figure
- finer rock, snow and ground detail
- better lighting and anti-aliasing

## License

MIT
