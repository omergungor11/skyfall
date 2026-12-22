# Skyfall

A wingsuit flight that runs in your browser: fly it yourself, or watch the two-minute film. A pilot jumps off a cliff at 3,314 m on the west side of the Jungfrau, dives down the face about ten metres above the rock at the closest, shoots over a second cliff, opens a parachute and lands in a meadow 2,300 m below.

The mountain is real: measured heights and aerial photographs of the Swiss Alps, relit for the time of day in the film. Nothing is prerecorded. The flight is simulated from aerodynamic forces, and the pilot, trees, clouds, snow and sound are generated in code. There are no runtime dependencies.

![The jump](docs/edge.jpg)
![Down the couloir](docs/couloir.jpg)
![Under the parachute](docs/valley.jpg)

## Run it

```bash
pnpm install
pnpm dev
```

Open the printed address in a desktop browser with WebGL2 and choose **Fly it yourself** or **Watch the film**. The first visit loads about 22 MB of terrain.

| Key | Flying | Film |
|---|---|---|
| Space | jump, then open the parachute | play / pause |
| A, D | turn | |
| W | dive; under the parachute, speed up | |
| S | pull up; under the parachute, brake and flare | |
| C | camera: helmet, chase, free (drag and scroll) | camera: film, chase, helmet, orbit |
| R | start again | restart |
| P | pause | |
| H | flight data | flight data |
| M | sound | sound |
| Esc | menu | menu |

Arrow keys work too. The camera you pick on the title screen is remembered. Some advice: keep your hands still for the first few seconds, while the suit fills. Open the parachute with at least 200 m under you, and hold S from about seven metres up to land softly.

## The flight

`src/physics` integrates the pilot at 240 Hz.

- **Lift and drag** come from a wingsuit polar, as functions of angle of attack. Best glide is about 2.5:1 at 156 km/h.
- **Air density** follows the ISA standard atmosphere, so the suit flies faster up high.
- **The suit has to inflate.** For the first seconds the pilot simply falls, until dynamic pressure fills the cells.
- **Body pitch** has inertia and is only as controllable as the airflow allows.
- **The parachute** opens over about four seconds, then flies as a ram-air wing with brakes and a landing flare.

In the film a small autopilot plays the pilot. It chooses angle of attack and bank to follow the terrain; it never sets position or speed directly. When you fly, your keys give the same two commands to the same simulation, and they answer weakly until the suit has speed.

What is simplified: the pilot is a point mass with pitch and bank states, not a full six-degree-of-freedom body. Coefficients are tuned to believable published figures, not to wind tunnel data. The canopy's collapse on the ground is animated.

## The engine

`src/gfx` is a small WebGL2 renderer.

- measured terrain: one height per metre along the flight, four metres across the 8 km around it, 32 m out to a 49 km horizon, drawn as nested grids
- aerial photographs with their sunlight and shadows divided out, so the engine can light them again
- cliffs, which a photograph from above cannot show, are covered with scanned rock tinted by the photograph
- fresh snow by altitude, slope and the ledges visible in the photograph
- 176,000 spruces, standing where the photograph shows forest; the farm at the landing stands where it really is
- closed-form atmospheric scattering shared by sky and haze
- the pilot is modelled as a volume: distance functions for body, harness, gloves, boots and helmet are turned into one 190,000-triangle mesh at load, then skinned on the GPU
- wings are evaluated in the vertex shader from the joints: pressurised cells, seams, air inlets, flutter
- cloth with fibre sheen and light passing through it, clear-coated helmet, reflective visor
- small rock relief pushed into the terrain along its normal, plus scattered boulders on the flown line
- a parachute shaped in the vertex shader: 22 cells with open mouths, ribs and seams, cascaded lines, a slider that rides down them, risers and a pilot chute, 68,000 triangles
- sun shadows marched through the depth buffer, so every tree, boulder and ledge on screen casts one; they remove only the direct sunlight from a pixel
- horizon-based ambient occlusion, tree and cloud shadows, and shafts of light marched through the valley haze
- ray-marched volumetric clouds and instanced grass
- 4x MSAA in HDR, per-object motion blur, depth of field, bloom and filmic grading
- logarithmic depth, from the helmet to the horizon

The film's flight is computed before the first frame, so `src/film/director.ts` can place cameras where the pilot is about to be, and time can be slowed or scrubbed freely.

## Checks

```bash
pnpm test        # physics limits, a simple bot flying with four keys, and every shot: framing, line of sight, no camera inside rock
pnpm typecheck
```

With `pnpm exec vite --port 4181` running (set `PORT` for the scripts if you use another one), `pnpm shots` saves stills, `pnpm play` uses the page with real key presses, `pnpm look` photographs the pilot from any angle, `pnpm perf` times frames, `pnpm pure` checks that the same instant always gives the same pixels, and `pnpm render` writes the film as an MP4 without sound (needs Chrome and ffmpeg).

## Rebuilding the terrain

The files in `public/world` are ready to use. To make them again from the original data (about 365 MB of downloads):

```bash
uv run scripts/world/build.py <cache folder>
uv run scripts/world/scans.py <cache folder>
```

The snow is not in the photographs, which were taken in summer. A small ledge was levelled where the pilot stands, and the lip in front of it rounded.

## Versions

**v0.4** (22 December 2026)
- fly it yourself: Space to jump and to open the parachute, WASD to fly and land
- choose the camera: helmet, chase or free
- a real jump: knees, arm swing, push-off, trailing legs, snow kicked off the lip
- new parachute with staged opening, about fourteen times the triangles
- new light: a lower, warmer sun, screen-space sun shadows, clearer haze and calmer clouds
- the landing canopy falls to the ground

**v0.3** (22 December 2026)
- a real mountain: measured heights and aerial photographs replace the generated terrain
- scanned rock, gravel, grass and snow for close views
- forest and farm placed from the photograph
- new exit off a sheer wall, new line, low afternoon sun, exposure that follows the pilot into the valley
- distant trees with a branched outline; drawing them costs far less


**v0.2** (22 December 2026)
- new pilot: a single skinned body with real proportions, full-face helmet, harness, gloved hands and boots
- new wingsuit: the arm sits inside an inflated leading edge, with cells, inlets, seams and creases
- new look: cold northern light, dark rock, heavy snow, red suit
- mountain: broken rock relief, boulders, snow that settles in hollows, snow-laden spruces
- light: ambient occlusion, tree and cloud shadows, light shafts
- fixed: grain and jitter now depend on time only, so a frame is identical however you reach it

**v0.1** (22 December 2026)
- first complete film: 20 shots, 112 seconds
- flight physics, eroded mountain, forest, clouds, smoke, parachute, synthesised sound
- film, chase, helmet and orbit cameras

**Next**
- temporal anti-aliasing
- sharper rock on the walls outside the flown strip
- broadleaf trees and flowers in the valley

## License

Code: MIT. Terrain, photographs and scans keep their own terms, listed in [public/world/CREDITS.md](public/world/CREDITS.md): ©swisstopo; produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved; Poly Haven (CC0).
