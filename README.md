# Skyfall

A wingsuit flight that runs in your browser: fly it yourself, or watch the two-minute film. A pilot jumps off a cliff at 3,314 m on the west side of the Jungfrau, dives down the face about ten metres above the rock at the closest, shoots over a second cliff, opens a parachute and lands in a meadow 2,300 m below.

**[Play it](https://skyfall-wingsuit.vercel.app)** — the first visit loads about 21 MB.

The mountain is real: measured heights and aerial photographs of the Swiss Alps, relit for the time of day in the film. Nothing is prerecorded. The flight is simulated from aerodynamic forces, and the pilot, trees, clouds, snow and sound are generated in code. There are no runtime dependencies.

![The jump](docs/edge.jpg)
![Through a gate on the face](docs/gates.jpg)
![The face under the exit](docs/wall.jpg)
![Close to the rock](docs/close.jpg)
![Low over snow and heath](docs/low.jpg)
![Off the mountain](docs/cliff.jpg)
![The second route, off the lower cliff](docs/lower.jpg)
![Under the parachute](docs/valley.jpg)
![Coming in over the meadow](docs/meadow.jpg)

## Run it

You need [Node.js](https://nodejs.org) (tested with version 22) and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/omergungor11/skyfall.git
cd skyfall
pnpm install
pnpm dev
```

Open the printed address in a desktop browser with WebGL2 and AVIF pictures, and choose **Fly it yourself** or **Watch the film**. The first visit loads about 21 MB (18 MB on the low picture). It has been tried in Chrome, Firefox and WebKit, the engine of Safari, on one Mac; not yet on a real phone.

**Picture** on the title screen has three levels. Auto picks one with a test of about 0.2 seconds on the first visit. If frames run late, the picture gets a little softer to keep up, and sharpens again when it can; if that is not enough, the next visit starts one level lower. Phones and tablets start on low.

**Two cliffs.** The long flight starts at the top of the face and takes about a minute in the suit. The short drop, off a lower cliff at about 1,750 m, takes 15 seconds. The film belongs to the first.

**A score.** Orange gates stand along both lines, and a circle lies on the meadow. A flight gives up to 10,000 points: 4,000 for the gates, 2,000 for passing close to the rock, 1,500 for speed, 1,500 for landing near the circle and 1,000 for a soft touchdown. The five best flights of each cliff are kept in your browser, and the best one flies beside you as a ghost. **Share this flight** makes a link: whoever opens it watches your flight, flown again from your key presses.

**In English and Turkish**, chosen by the browser's language or the button in the corner; `?lang=tr` and `?lang=en` fix it.

**Without a connection.** On the published page, *Save for offline* keeps the chosen cliff on the device. Nothing is kept unless you ask.

**In your own page.** Put it in an `iframe`; [public/embed.html](public/embed.html) shows how. `?fps` adds a readout of the frame rate.

**On a phone** drag anywhere to steer: up dives, down pulls up, sideways turns. The round button jumps, then opens the parachute.

| Key | Flying | Film |
|---|---|---|
| Space | jump, then open the parachute | play / pause |
| A, D | turn; tap to steer finely, hold for a full bank | |
| W | dive; under the parachute, speed up | |
| S | pull up; under the parachute, brake and flare | |
| C | camera: helmet, chase, free (drag and scroll) | camera: film, chase, helmet, orbit |
| R | start again | restart |
| P | pause | |
| H | flight data | flight data |
| M | sound | sound |
| Esc | menu | menu |

Arrow keys work too. The camera you pick on the title screen is remembered. Some advice: keep your hands still for the first few seconds, while the suit fills. Open the parachute with at least 200 m under you, and hold S from about seven metres up to land softly. A dive gets much faster than a glide, so start pulling out early.

## The flight

`src/physics` integrates the pilot at 240 Hz.

- **Lift and drag** come from a wingsuit polar, as functions of angle of attack. Best glide is about 2.5:1 at 156 km/h.
- **Air density** follows the ISA standard atmosphere, so the suit flies faster up high.
- **The suit has to inflate.** For the first seconds the pilot simply falls, until dynamic pressure fills the cells.
- **A dive** sweeps the arms back and closes the legs: less area, less drag. In our test, nine seconds of W reached 307 km/h. Pulling out loads the suit to about 3 g and turns speed back into height.
- **Body pitch** has inertia and is only as controllable as the airflow allows.
- **The parachute** opens over about four seconds, then flies as a ram-air wing with brakes and a landing flare.

In the film a small autopilot plays the pilot. It chooses angle of attack and bank to follow the terrain; it never sets position or speed directly. When you fly, your keys give the same two commands to the same simulation, and they answer weakly until the suit has speed. A short tap banks gently, holding the key banks all the way, and a hard turn loads the suit to about 1.5 g and costs speed.

What is simplified: the pilot is a point mass with pitch and bank states, not a full six-degree-of-freedom body. Coefficients are tuned to believable published figures, not to wind tunnel data. The height won back after a dive has no good published figure behind it and may be generous. The canopy's collapse on the ground is animated.

## The engine

`src/gfx` is a small WebGL2 renderer.

- measured terrain: one height per metre along the flight, four metres across the 8 km around it, 32 m out to a 49 km horizon, drawn as nested grids
- aerial photographs with their sunlight and shadows divided out, so the engine can light them again
- cliffs within 120 m of the flight are carved from a volume, because heights alone cannot make an overhang: beds that step back, joints, ledges that carry snow. They ship as a file, are drawn at three levels of detail in place of the grid, and are carved in Web Workers if the file does not arrive
- cliffs, which a photograph from above cannot show, are painted as weathered limestone, with the same beds and joints that shape them
- about 800 pieces of scanned rock stand out of the walls near the flight, seated on the drawn surface and painted with its colour
- what streams past close to the ground is laid out tile by tile from the place alone: pebbles, stone fans, grass tufts, dwarf shrubs, wind-packed snow, fields of boulders
- you hit what you see: eight swept spheres on the pilot against the triangles of carved walls, rocks and boulders, and trunks as cylinders. Bushes, small stones and tree crowns let you through
- fresh snow by altitude, slope and the ledges visible in the photograph
- about 183,000 trees of five kinds, standing where the photograph shows forest; the farm at the landing stands where it really is
- 27 streams found from the heights and the photograph, with flow, foam and gravel banks
- meadows with mown fields, tufts of grass, seed heads and flowers
- close by, a tree is branches hung with shoots that are painted on the graphics card at load; far off it is a picture of itself, taken from 16 directions, so nothing more is downloaded
- the light of the sky comes from its own sides, warm towards the sun and blue away from it, and the ground colours what faces down
- two shadow maps, to 60 and to 300 m, keep the shadow of a tree when the tree itself leaves the picture
- closed-form atmospheric scattering shared by sky and haze
- the pilot is modelled as a volume: distance functions for body, harness, gloves, boots and helmet are turned into one 190,000-triangle mesh at load (fewer on lower levels), then skinned on the GPU
- folds follow the pose at elbow, shoulder, waist and knee, computed the same way for shape and for shading
- wings are evaluated in the vertex shader from the joints: pressurised cells, seams, air inlets, flutter
- cloth with fibre sheen and light passing through it, clear-coated helmet, reflective visor
- broad rock relief pushed into the terrain along its normal, plus split boulders with snow caps on the flown line
- one measure of how close the rock is, now and a moment ahead, drives the player's camera, the snow and dust lifted off the ground, and the sound of the wall
- the player's cameras have weight: they fall behind when a dive starts, and are pressed down when it ends. They are worked out from the recorded flight, never from the frame before
- a parachute shaped in the vertex shader: 22 cells with open mouths, ribs and seams, cascaded lines, a slider that rides down them, risers and a pilot chute, 68,000 triangles
- sun shadows marched through the depth buffer, so every tree, boulder and ledge on screen casts one; they remove only the direct sunlight from a pixel
- horizon-based ambient occlusion, tree and cloud shadows, and shafts of light marched through the valley haze
- ray-marched volumetric clouds with several orders of scattering, high cirrus, and instanced grass
- temporal anti-aliasing with upscaling in live play: the scene is drawn at 75% per axis and gathered over frames into full resolution, with real motion vectors for body, suit and parachute; suspension lines, thinner than a pixel, are drawn last with their coverage as opacity
- stills and the rendered video use no earlier frames: 4x MSAA, and eight shifted drawings averaged per video frame
- exposure that closes towards the sun, per-object motion blur, depth of field, bloom and filmic grading
- logarithmic depth, from the helmet to the horizon
- few draw calls: all trees sit in one buffer and are drawn in stretches of it, and so do boulders, plants and terrain patches; about 100 to 210 calls a frame
- photographs and baked light are packed into block formats on the graphics card while loading

The film's flight is computed before the first frame, so `src/film/director.ts` can place cameras where the pilot is about to be, and time can be slowed or scrubbed freely.

## Checks

```bash
pnpm test        # physics limits, a simple bot flying with four keys, and every shot: framing, line of sight, no camera inside rock
pnpm typecheck
```

With `pnpm exec vite --port 4181` running (set `PORT` for the scripts if you use another one), `pnpm shots` saves stills, `pnpm play` uses the page with real key presses, `pnpm look` photographs the pilot from any angle, `pnpm perf` times frames (`PORT=4180,4181` compares two copies), `pnpm shimmer` measures how much a still picture boils, `pnpm exec tsx scripts/skim.ts` flies a low pass with the same keys every time, `pnpm exec tsx scripts/hear.ts` renders its sound to a file, `pnpm motion` compares moving frames with supersampled ones, `pnpm pure` checks that the same instant always gives the same pixels, `pnpm menu` goes through the title screen, the picture levels and phones, `pnpm exec tsx scripts/weight.ts --query "level=high"` measures download, time to the menu, graphics memory and draw calls, `pnpm exec tsx scripts/browsers.ts firefox` (or `webkit`) walks through the game in another engine, `pnpm exec tsx scripts/clip.ts` cuts the short video with sound, `pnpm exec tsx scripts/card.ts` takes the picture for links, and `pnpm render` writes the film as an MP4 without sound (needs Chrome and ffmpeg).

## Rebuilding the terrain

The files in `public/world` are ready to use. To make them again from the original data (about 365 MB of downloads):

```bash
uv run scripts/world/build.py <cache folder>
uv run scripts/world/scans.py <cache folder>
uv run scripts/world/river.py
uv run scripts/world/crags.py <cache folder>
uv run scripts/world/half.py
pnpm exec tsx scripts/world/walls.ts
pnpm exec tsx scripts/world/wood.ts public/world
pnpm exec tsx scripts/world/files.ts
```

The last four make the half-size photograph for the low level, the carved walls and the places of the trees, and list every file with its size and hash. `pnpm test` fails if they no longer match the terrain.

The snow is not in the photographs, which were taken in summer. A small ledge was levelled where the pilot stands, and the lip in front of it rounded.

## Versions

**v1.1** (25 December 2026)

- a score: gates to fly through, points for closeness, speed and landing, your five best flights, and the best of them beside you as a ghost
- a link that lets somebody else watch your flight
- a second route: a short, steep drop off the lower cliff
- trees with real branches from close by and real crowns on the broad-leaved ones; tufts of grass, now on low too
- light that depends on where it comes from, shadows that stay when the camera turns, footprints on the ledge, thin mist in the valley
- Turkish; a copy to keep offline; a page that behaves inside another page; the menu by keyboard alone; calmer cameras for whoever has asked their system for less motion
- fixed: with no walls loaded, part of a sheer cliff could be missing under the pilot; hints ran into the flight data on small windows
- faster than v1.0 for all that: clouds no longer look up detail where there is no cloud. The heaviest moment, film second 38, takes 9.8 ms on high, where v1.0 took 11.8, and 5.2 ms on low, where it took 5.9 (2160x1215, Apple M5); graphics memory is 317 and 157 MB, and the first visit still loads about 21 MB

**v1.0** (came out as part of v1.1)

- W and A or D together make a diving turn; before, the dive took away the lift that the turn needs, and the cameras first swung the wrong way
- flying on phones and tablets, with a thumb
- Firefox draws the ground as it should, and reads the cliffs three times faster; the menu and the film bar stand right in Safari
- rock seen from above looks broken, not molten
- the sources of the ground are named on the title screen

**v0.9** (23 December 2026)
- three picture levels, chosen by a short test or by hand; high looks as v0.8 did
- frames take 32 to 47% less time on high at the five moments we time (1920x1080, Apple M5): the heaviest went from 18.2 to 10.5 ms, and takes 5.8 ms on low
- graphics memory: 288 MB on high and 149 MB on low, where v0.8 took 658 MB
- the menu shows after about 4.6 seconds on a 50 Mbit/s line, where v0.8 took about 8; a still of the mountain stands there from the start
- phones and tablets can watch the film
- shrubs have pointed leaves from close by

**v0.8** (23 December 2026)
- cliffs with real shape: stepped beds, cracks and overhangs in place of angular folds; a rounded snow lip at the exit
- new rock and snow surfaces, also on the far walls of the valley, which used to be flat grey
- ground that reads at speed: heath, stone fans, boulder fields, wind-packed snow
- rocks, boulders and trees stop you, exactly where you see them
- as fast or faster than v0.6 at all six moments we time, on an Apple M5; loading takes half a second to a second longer
- the game still opens if the background workers fail

**v0.7** (22 December 2026)
- new pilot: slimmer build, cloth that folds with the pose, wings joined to the body with stitched cells, new helmet, harness, container, boots and gloves
- diving: arms sweep back, real speed, a heavy pull-out that wins height back, cameras and sound that follow
- flying close: the camera comes in, snow and dust lift off the ground, wind comes back off the wall, outcrops whoosh past
- the chase camera keeps out of rock
- fixed: parachute risers ran through the helmet, a false shadow across the ground in the helmet view

**v0.6** (22 December 2026)
- temporal anti-aliasing with upscaling: in our test on an Apple M5, film and flight now hold 60 fps at 2160x1215, where v0.5 fell back to a smaller picture
- parachute lines stay fine and unbroken
- cliffs: limestone colours in place of streaks from the aerial photograph
- scanned rock on the walls: ledges, blocks and broken edges
- picture size recovers after a slow moment; a message instead of a frozen page when the graphics card resets
- fixed: a memory leak when the window is resized, ledges lit from the wrong side

**v0.5** (22 December 2026)
- quicker controls: the suit rolls and pitches about twice as fast, levels out when you let go, and answers a tap with a gentle turn
- suit loads up in turns; parachute turns and brakes faster
- valley: flowing streams, five kinds of trees in autumn colour, meadows with flowers, a detailed farm
- sky: structured clouds, cirrus, clearer air with ridges fading in layers, less yellow snow
- rock: layered and jointed cliffs, split boulders, wind-shaped snow, a smooth snow lip at the exit
- smoother edges and less flicker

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

**Known rough edges**
- measured on one computer only, an Apple M5, in Chrome: the low level is made for weaker computers but has not run on one yet
- on low, a wing can touch rock up to a metre from where it is drawn
- the slope right under the jump still looks rounded from close by, and so do the big boulders in the meadow
- the leaves of broad-leaved trees look flat from about 15 m
- the shadow of rock that stands out of a wall goes when the rock leaves the picture
- tree crowns, bushes, houses and fences do not stop you
- the closeness effects fade out above about eight metres

**Next**
- a public demo, tried in more browsers and on weaker computers
- water that looks deep from close by
- houses, fences and water that you can touch

## License

Code: MIT. Terrain, photographs and scans keep their own terms, listed in [public/world/CREDITS.md](public/world/CREDITS.md): ©swisstopo; produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved; Poly Haven (CC0).
