# WORLD worker report (src/world/*) — read src/world/world.js and ballView.js headers for full detail

```js
createWorld(scene, { surface = 'hard', quality = 'high' | 'low' }) -> {
  group, scoreboard /* Object3D anchor, userData.size = {width:4, height:2} */,
  setSurface(id), update(dt, time) /* allocation-free */,
  addBounceMark(position, speed, velocity?) /* optional velocity orients the skid */,
  cheer(level 0..1), surface /* getter */, sunDirection: Vector3,
  lights: { hemi, sun }, crowdCount }
new BallView(scene); ballView.update(position, spin, dt, visible); // also: group, mesh, shadow, streak, velocity, groundY, maxSpinStep, dispose()
```
Budget: whole venue 8 draw calls, ~68k triangles (high), ball 3 draw calls.

Integrator notes:
- Renderer: antialias:true (net uses alpha-to-coverage), default sRGB output, toneMapping = NoToneMapping (lights balanced for it), no fog, no shadowMap.
- Sky draws on the far plane with renderOrder 10; keep your own opaque objects below 10; camera far >= 60 (200 fine).
- Scoreboard: add the board mesh as a child of world.scoreboard at local origin facing local +z. Anchor is at (-5.2, 4.8, -18.6) facing the near baseline.
  Intended size 4 x 2 m: a 3.2 x 1.6 board → mesh.scale.setScalar(1.25).
- setSurface: first switch to a surface paints textures (0.1–0.3 s on Quest) → do it behind a fade / in the menu. Clears bounce marks.
- addBounceMark(position, speed, ball.state.velocity) for oriented skids. Clay marks last 45 s + dust puff; hard/grass faint, 3.5–5 s.
- Sun comes from behind the near player's right (world.sunDirection); world.lights.sun/hemi light the characters too (they are added to the scene by createWorld).
- Umpire chair at x ≈ -7.35, z = 0; benches x = -8.15, z = ±2.6 (no collision).
- Preview page: tools/world-preview.html?surface=&quality=&view=baseline|broadcast|net|lines|crowd|ball|chair|far|top|side

## Venue polish pass (later)
- Still 8 draw calls; 83.6k triangles (high), 56.3k (low); ~21.6 MB GPU textures (high). createWorld takes 160–330 ms on desktop.
- Fictional "TENNISVR OPEN" branding baked into one 1024² atlas; chair umpire, line judges, ball kids, photographers and camera
  operators merged into the venue mesh (static, no collision, outside the playing area); richer crowd (975 people, baked sun/shade);
  vomitories, planters, players' tunnel, TV platform, roof truss, flags; per-surface wall/accent colours and wear; baked roof shadow.
- New files: src/world/branding.js, figures.js, sunlight.js. API and return shape of createWorld unchanged.
- Main TV camera (0, 8.7, 23.3) sits above the platform rail. Right wall is at x = 9.145 (replay cameras must stay inside it).
- If the ball needs more contrast against the back-wall lettering: lower LOGO_TINT in stadium.js.
- Preview: tools/world-preview.html has views wall, people, tunnel, roof, stand, post, vr, quest and &ball=x,y,z.

## Round 7: time of day

A "Time of day" setting with three sessions of the same show court: **Day**
(today's look), **Golden hour** and **Night**. Settings key `time`
(`'day' | 'golden' | 'night'`, default Day; an unknown stored value is Day,
no settings version bump), `?time=` presets it like `?surface=`, the pause
menu has the row on Sound & display (Graphics · **Time of day** · Replay
close calls), the landing page a select next to Surface. Code:
`src/world/timeOfDay.js` (the sessions, the shared GLSL), `glow.js` (the
night glow), `playerShadow.js` (golden / night player shadows); edits in
`world.js` (`setTime`, `session`, `warmObjects`), `sky.js`, `stadium.js`
(venue material, `floodlights()`), `crowd.js`, `court.js`, `ballView.js`;
outside src/world: `src/main.js` (applySetting 'time', applyTimeExtras, the
warm-up list, rebuildWorld keeps the time), `src/game/presenter.js`
(`_sunShadow` hands non-Day shadows to playerShadow.js: 4 lines),
`src/ui/settings.js`, `src/ui/pauseMenu.js`, `index.html`,
`tools/shoot.mjs` (`time` scenario), `tools/xr-emu.mjs` (`--query`).

### Design

Nothing new is lit per pixel and nothing is rebuilt. A session is a set of
values for the lights the venue already has (the hemisphere and the one
directional light, which at night is the floodlights' key), for the sky
shader, and for one set of session uniforms that the court, the venue and
the crowd share (`uTod` = night, golden half-space, roof bounce gain, lamp
gain; `uTodPlane`; `uTodLed`). All session code in the shaders sits behind
`todOn()` (or `uTodLed > 0`), so at Day the shaders compute exactly what
they did: **the Day stills are pixel-identical** to the tree before
(`a32490f`), 0 of 576,000 pixels differ in each of 4 views (from your
baseline, the scoreboard end, the side stand, the broadcast camera), on the
full venue, the light venue and on clay with the ball and its shadow drawn.

- **Golden hour**: the sun at 24° over the day sun's azimuth (behind your
  right shoulder), warm (`#ffc07e`, 4.5), a cooler, weaker sky fill. Its
  shade is one analytic half-space, the near-right stands' shadow: a point
  is in the sun if `y > tan(24°)·(u − 2.5)`, `u` its position along the
  sun's ground direction. On the court the edge runs from the right
  sideline by the net to the near-left corner: the far court and the far
  and left stands in gold light, your baseline and the near-right in a cool
  shade, the right stand backlit with its top rows catching the sun. The
  court multiplies the baked day shadows by it (they lie inside it), the
  venue and the crowd use it instead of the baked sun (a low sun reaches
  under the left canopy). Long shadows: the players' blobs 2.25 m per metre
  of body along the sun, the ball's 2.25 m per metre of height and the
  net's (analytic in the court shader); in the shade both fall back to a
  soft blob straight under the ball / the feet, so the ball's height cue
  stays where you play. Peach horizon, warm-lit clouds, the floodlight lenses
  on (×1.6), a warm haze.
- **Night**: the directional light is the banks' key from high above and
  behind the near baseline (`#eef2ff`, 2.6), the hemisphere their fill.
  The court's direct light is a pool (even over the court, −20 % toward the
  walls) with the net's two short shadows; the stands' direct light and fill
  fall off with the distance behind the walls (front rows 0.5 / 0.7, back
  rows 0.12 / 0.28) and under the roof; the canopy's bounce at 0.32, the
  lamp lenses ×4, the signage in the atlas glowing (the fascia logotypes, the
  scoreboard tower's clock and header, the speed board's header, the tunnel
  and camera banners). The sky: a dark blue gradient (zenith 2.4 % luminance,
  never black above bright lights), the stadium's warm light dome over the
  horizon and a few still stars (one hashed cell in about 250 at 0.36°, a
  soft ~2 px dot in the headset, no twinkle, none on the light venue). The
  floodlight glow: one instanced draw of soft halos on the 28 lamp housings
  (14 on the light venue), additive, depth-tested, below white at its core.
  Under the banks the ball's shadow is straight under it, and each player has
  four faint crossing shadows: the body's own shadow quad and draw with a
  64 × 64 four-lobe texture instead of its round blob. The scoreboard and the
  speed display at 0.88 of their colour.
- **Ball**: its emissive floor 0.32 → 0.36 at golden hour, 0.42 at night;
  Easy's "swing now" green a bluer green at golden hour (the warm sun adds
  red), so it stays clear of the drill's lime targets.
- **Switching**: `world.setTime(t)` writes uniforms, light colours and
  directions and shows / hides the glow; main.js also sets the ball's session
  and the boards' level. From the pause menu in a headset it runs behind the
  same short fade as a surface change (a day-to-night jump in brightness is
  easier through a fade), only while the menu holds the game; on the 2D page
  at once. The glow's program and the four-lobe texture are prepared by the
  warm-up with everything else (`world.warmObjects`, the glow material's
  `userData.textures`), so a switch links nothing and uploads nothing.

### Parameters per session (`SESSIONS`, timeOfDay.js)

| value | Day (the constants it replaced) | Golden hour | Night |
|---|---|---|---|
| hemisphere sky colour, intensity | `#d7e6f7`, 1.12 | `#a4b6e2`, 0.82 | `#c4d0ea`, 0.85 |
| hemisphere ground (× the surface's bounce) | 1 | 0.85 | 0.95 |
| directional light colour, intensity | `#fff2de`, 2.95 | `#ffc07e`, 4.5 | `#eef2ff`, 2.6 |
| its direction (toward it) | (0.505, 0.808, 0.303), 54° up | (0.783, 0.407, 0.470), 24° up | (0.100, 0.902, 0.421) |
| sky zenith / horizon / ground | `#2a66bd` / `#c9dcec` / `#6f7a72` | `#3a69bd` / `#f4c28e` / `#6a625e` | `#1f2b44` / `#2d3346` / `#1b1e26` |
| sun colour, disc, cloud glow | `#fff1d6`, 3.0, 0.35 | `#ffa95c`, 2.4, 0.6 | none |
| cloud cover, shade, lit | 0.47, (0.58, 0.63, 0.72), (1, 0.99, 0.97) | 0.5, (0.5, 0.48, 0.6), (1, 0.78, 0.52) | 0.6, (0.05, 0.058, 0.075), (0.15, 0.145, 0.15) |
| light dome, stars | 0, 0 | 0, 0 | `#2c2620`, 1 (0 on the light venue) |
| haze colour, range | `#c4d4e4`, 30-95 m, 0.13 | `#d8c2b4`, 28-95 m, 0.17 | `#171c28`, 24-80 m, 0.32 |
| uTod: night, half-space, roof bounce, lamps | 0, 0, 1, 1 | 0, 1, 0.82, 1.6 | 1, 0, 0.32, 4 |
| signage glow (uTodLed) | 0 | 0.12 | 0.85 |
| half-space (dir x, z, tan, u0) | none | (0.857, 0.514, 0.445, 2.5) | none |
| court sheen | ×1 | ×1.15 | ×0.85 |
| ball shadow: per m of height, stretch, darkness | 0.73, 1.24, 1 | 2.25, 2.46, 0.9 (under the ball in the shade) | 0 (straight down), 1, 0.8 |
| player shadow | along the sun, 1.28 m | along the sun, 3.9 m (a blob in the shade) | four lobes, 1.25 m each |
| ball emissive floor, "swing now" green | 0.32, (0.28, 1, 0.55) | 0.36, (0.10, 1, 0.68) | 0.42, (0.28, 1, 0.55) |
| scoreboard / speed display | ×1 | ×1 | ×0.88 |
| floodlight glow | hidden | hidden | 1 |

`test/timeOfDay.test.js` holds every session to the same set of values and
Day's to the constants (`grade.js LIGHT`, the sky's and the venue's uniforms
as built, `ballView.js` SHADOW_*), the shaders' session code behind
`todOn()`, the half-space's sun and shade points, the night sky's luminance,
the glow (hidden at Day, one instanced draw), both shadows, the ball (Day
to the bit through the session path; night's shadow under the ball, the
green cue over the floor; golden's shadow under the ball in the shade), the
setting (validation, storage, `?time=`, an unknown value is Day) and the
menu row.

### Budget (measured)

`tools/shoot.mjs --only time`, renderer.info on one frozen rally frame of
the exhibition (hard court, broadcast camera, both players, ball, boards),
switching through the sessions on the same frame; the Performance tier on
its own page (`&graphics=performance`: the light venue). Draws and
triangles are per view (three counts each eye in a headset: double them).

| | Day | Golden hour | Night |
|---|---|---|---|
| draws, Quality / Balanced (full venue) | 16 | 16 (+0) | 17 (+1: the glow) |
| triangles | 120,338 | 120,338 | 120,394 (+56) |
| draws, Performance (light venue) | 17 | 17 (+0) | 18 (+1) |
| triangles, Performance | 79,774 | 79,774 | 79,802 (+28: 14 halos) |
| programs (all sessions, after the warm-up) | 27 | 27 | 27 |
| scene textures | 31 | 31 | 31 |

- Programs 26 → 27 in every session: the glow's (compiled at the warm-up,
  hidden until night). The sky, court, venue and crowd keep one program
  each (their keys moved to `-v5/-v6`: the session code is in the same
  program, behind a uniform branch). Shader links during a switch: **0**.
- Textures: +1, the four-lobe player shadow, 64 × 64 RGBA without mipmaps
  = **16 kB** in every session (uploaded at the warm-up). The stars, the
  glow, the half-space and the night pool are analytic: no texture.
- A switch (`applySetting('time')`, 2D page): **0.1-0.3 ms** of script,
  **0 links, 0 kB uploaded** (the counter saw only three's 12 × 12 bone
  textures of the frames around it). In the headset it runs behind the
  0.15 s fade-out and the 0.25 s fade-in a surface change uses.
- Day's draw calls equal the tree before (the stills: 7 / 7 on the same
  frozen view; the glow is hidden, so it is not drawn).
- Per frame: nothing new on the CPU at Day; at golden / night the two player
  shadows go through playerShadow.js (a few multiplies, no allocation).
- GPU per pixel: the court and the venue add one uniform branch at Day; at
  golden hour a dot product and a clamp per pixel; at night the pool and
  fall-off (two smoothsteps); the crowd's are per vertex; the sky's stars a
  three-hash cell test on the open sky (skipped where uStars is 0); the glow
  is 28 additive quads high on the roof edges.

### Ball contrast (measured)

`r7/tools/contrast.mjs` (session scratchpad): per session x surface, the
game frozen, the players and UI hidden, the ball at its true size, its
normal glow and no shadow at the far baseline (24 m), seen from the near
baseline eye (0, 1.7, 12.3) through a 2.2° lens (the shading per pixel is the
headset's; only the magnification differs), rendered with and without the
ball. Lit side = 85th percentile of the ball pixels' luminance; background
= median of an annulus 1.7-3.2 ball radii round it (the crowd band: the
whole 1.15 m window, and its brightest 10 %: a light shirt right behind the
ball); luminance from the sRGB pixels, linearised, Rec. 709 weights.
**Weber contrast** (L_ball − L_bg) / L_bg; Michelson after the slash.

| session | surface | court (through the net) | back wall | crowd band | crowd, its brightest 10 % | sky | worst |
|---|---|---|---|---|---|---|---|
| Day | hard | 7.84 / 0.80 | 88.9 / 0.98 | 60.2 / 0.97 | 1.92 | 1.29 / 0.39 | **1.29** (sky) |
| Day | clay | 3.11 / 0.61 | 70.2 / 0.97 | 58.4 / 0.97 | 1.92 | 1.29 / 0.39 | **1.29** (sky) |
| Day | grass | 4.33 / 0.68 | 89.6 / 0.98 | 68.1 / 0.97 | 1.92 | 1.30 / 0.39 | **1.30** (sky) |
| Golden hour | hard | 14.67 / 0.88 | 86.8 / 0.98 | 52.1 / 0.96 | 1.68 | 1.77 / 0.47 | **1.68** (crowd) |
| Golden hour | clay | 4.54 / 0.69 | 65.1 / 0.97 | 48.2 / 0.96 | 1.68 | 1.76 / 0.47 | **1.68** (crowd) |
| Golden hour | grass | 8.04 / 0.80 | 85.7 / 0.98 | 54.2 / 0.96 | 1.68 | 1.77 / 0.47 | **1.68** (crowd) |
| Night | hard | 8.43 / 0.81 | 84.3 / 0.98 | 206.6 / 0.99 | 10.1 | 22.5 / 0.92 | **8.43** (court) |
| Night | clay | 3.79 / 0.66 | 69.1 / 0.97 | 199.7 / 0.99 | 10.1 | 22.4 / 0.92 | **3.79** (court) |
| Night | grass | 4.95 / 0.71 | 88.2 / 0.98 | 237.1 / 0.99 | 10.1 | 22.5 / 0.92 | **4.95** (court) |

- Night's worst case (3.79, clay) is 2.9x Day's worst (1.29, the sky), and
  at night every background is at least Day's for the same surface. Golden
  hour's worst (1.68, a light shirt behind the ball) is also above Day's.
- The help (the ball's emissive floor 0.32 → 0.36 golden / 0.42 night),
  measured by the same tool with Day's floor: night court 7.63 / 3.39 / 4.47
  → 8.43 / 3.79 / 4.95, night sky 20.0 → 22.5, golden court 14.2 / 4.38 /
  7.79 → 14.7 / 4.54 / 8.04, golden bright crowd 1.58 → 1.68. The ball's lit
  side's luminance stays 0.79-0.90 (linear) in every session.
- The far-ball legibility scaling (presenter, VR only) is unchanged; it
  multiplies the pixel count, not the contrast.

The ball's colours as rendered (mean of its pixels, against the wall) and
CIELAB ΔE76: Easy's "swing now" green against the drill's lit target
(`#d9f23e`, unlit) and against the ball at rest:

| session | ball at rest | "in reach" warm glow | "swing now" green | ΔE now–target | ΔE now–rest |
|---|---|---|---|---|---|
| Day | (174, 193, 71) | (228, 238, 79) | (177, 244, 86) | 17-19 | 27-29 |
| Golden hour | (191, 192, 64) | (230, 237, 71) | (164, 244, 85) | 21-23 | 36 |
| Night | (178, 200, 77) | (226, 237, 80) | (169, 244, 87) | 20-21 | 26-27 |

(With Day's green at golden hour the warm sun pulled it to ΔE 12-13 from
the target: hence golden's bluer cue.) The warm "in reach" glow sits at
ΔE 8-9 from the lit target in every session, Day included, as before.

### Screens and readability

The scoreboard (with the side board baked into it) and the speed display are unlit (`toneMapped:
false`): at night they read as LED panels against the dark; they run at 0.88
of their colour there so the 5.6 m board is not the glare in the view.
The VR menu, the callouts and the cards are unchanged (their dark panels
already sit well on a night scene; checked in the fake-XR menu shots). At
golden hour nothing is brighter than the boards, so they are as at Day.

### Screenshots

`tools/shoot.mjs --only time` → `shots/r7-night/` (session scratchpad):
`time-{day,golden,night}-fp-{hard,clay,grass}-incoming.png` (the robot's
eyes, an incoming ball), `time-*-exh-rally.png` (the broadcast camera),
`time-*-fakexr-menu.png` (Sound & display with the Time of day row),
`time-*-performance.png` (the light venue). Day before / after stills:
`r7/shots/stills/day-{0..3}-{a,b}.png` (identical).

### What only a headset can settle

- Glare: whether the floodlight halos (soft, below white) and the stars
  (2 px, dim) cause god rays or ghosting in Quest 3's pancake lenses against
  the 2.4 % sky, and whether the night sky should be lifted a little more.
- Whether the night stands are too dim or too bright at the panel's real
  contrast and brightness (they were tuned on a monitor), and how the far
  stand's dark top rows read with the head turning.
- Whether golden hour's shade edge across the court is a pleasant cue or a
  distraction as the ball crosses it at speed, and whether the opponent,
  lit by the low sun even when standing in the shade (characters are not
  shaded per position; only their shadows are), looks wrong.
- The comfort of the switch: a 0.4 s fade for a day-to-night jump in
  brightness.

## Round 8 (art pass: grounding, night, the trophy)

An independent art-director audit ranked eleven items; the ones in src/world
(plus the presenter's shadow and ceremony hooks) are below; the players'
shading, the hands and the motion are in character.md "Round 8", the
footsteps in audio.md "Round 8". Renders: the session scratchpad
`shots/r8-art/` (`before*/` from the tree at c70cf0e, `s1`-`s11` after,
`cmp-*.png` side by side).

### Your own shadows in first person (item 1)

You had no shadow: the presenter cast `_sunShadow` only for the bodies, so
the ball had a shadow and you and your racket did not. Now, while a person
plays (presenter `_humanShadows`, 2 draws):

- **Body**: a blob under the headset (`bodyMesh.buildShadow`, the bodies'
  own quad and texture), a standing body's size (`HUMAN_BLOB`), 6 cm behind
  your eyes, cast exactly like the players' blob: `_sunShadow` (the Day
  stretch along the sun) or `castPlayerShadow` (golden hour's long one, in
  the stands' shade only the soft blob; night's four crossing lobes).
- **Racket**: `playerShadow.js` `racketShadowPose` projects the racket's
  head-and-throat plane (racket frame y 0.20-0.71 m, 0.30 m across) along
  the session's light onto the court: the quad's centre and its two axes,
  so the shadow is the racket's own projection, not a blob
  (`racketShadowLight`: the sun at Day and golden hour, straight down at
  night, 1.12x bigger and 0.55x as dark there). Texture
  (`racketShadowTexture`, 64 x 128 RGBA, 32 kB + mips): the frame's ring
  full, the string bed 0.45 (strings let light through: it reads as a racket,
  not a black cut-out), the throat's arms and the shaft. Strength 0.38 x the
  session's shadow opacity, fading as the head rises from 1.6 to 2.4 m (a
  serve's contact) and as a projected axis stretches past 2.4-4x (a grazing
  smear); golden hour x `planeLit` (no sun shadow in the shade). The quad is
  flipped across when the racket turns over (symmetric texture), so it is
  always front-facing: no DoubleSide pass.
- Cost: +2 draws per eye in play, +4 triangles, 0 programs (MeshBasicMaterial
  + map = the bodies' blob program), +43 kB texture (uploaded at the warm-up:
  `presenter.drillObjects`), no per-frame allocation.
- Look: `cmp-fp-golden.png`, `s1/fp-hard-day-nearhit-down.png` and
  `-close.png` (the frame, the lighter bed and the throat beside the ball's
  shadow), `s1/fp-hard-night-nearhit-down.png`.
- Tests: `test/round8Art.test.js` (the quad against the racket plane
  projected point by point for four poses and four lights; the fades; the
  texture's frame > bed > corner; the material).

### The session's uniforms, shared (items 3, 4)

`todUniforms.js`: one set of `uTod` / `uTodPlane` / `uTodLed` that
`world.setTime` writes (world.js uses it as its `tod`; `world.tod` exposes
it), so the bodies, the hands and the rackets (src/character/charShade.js)
read the same objects as the court. A rebuilt world (venue detail) writes it
again in its own `setTime`.

### Night reads as night (item 6)

Measured (`r8c/luma.mjs`: the broadcast view, mean sRGB luma, Rec. 709; court
= inside the doubles lines, run-off = the court surface between the lines
and the walls, stands = the top-left window, player = the far player's box
with the court round them):

| | court | run-off | left stands | player box |
|---|---|---|---|---|
| Day (before = after) | 93 | 83 | 75 | 79 / 80 |
| Night before | 89 | **90** | 35 | 73 |
| Night after | 98 | **77** | 35 | 63 |
| Golden after | 54 | 56 | 80 | 68 |

The run-off was brighter at night than by day; now it is darker than Day's
and than the court, the court is the brightest thing in view.

- `court.js` `NIGHT`: in the night branch (`uTod.x > 0`, nothing at Day or
  golden hour) the light on the court surface outside the doubles lines x
  **0.55** (easing in from 0.1 to 1.4 m past the lines: the banks aim at the
  court). 0.7 (the audit's figure) measured run-off 85, still above Day's 83.
- The windscreens x 0.75 at night (world.js `setSurface`: a colour uniform).
- The banks' reflections: four analytic lobes (`bankAlongX/Z`), each a
  Blinn-Phong lobe (exponent 90) at the bank's point nearest the mirrored
  view ray, so each is a streak along its bank, with Schlick's Fresnel (1 at
  80° incidence: from a player's eye a glossy band across the court ahead,
  from the TV camera only a sheen). x `SURFACE_LOOK.nightSpec`: hard 0.15,
  clay 0.02, grass 0. Exponent 40 (the audit's) washed the court pale from
  every view (court luma 125), so it is tighter.
- One program (`tennis-ground-v6`, one more uniform), 0 draws, 0 textures.
- Ball contrast at night, re-measured with `r7/tools/contrast.mjs` (the
  table above), before → after: hard court 8.43 → 8.04, clay court 3.79 →
  **3.79** (the worst case: unchanged), grass court 4.95 → 4.95; the back
  wall 84 / 69 / 88 → 112 / 92 / 120 (the darker windscreens); crowd and sky
  unchanged. Day and golden hour run no new code.
- Look: `cmp-night-fp.png` (the eye view: darker run-off and walls, the
  banks' gloss), `cmp-night-bc.png`.

### The trophy moment (item 10)

`ceremony.js`: a footed gold cup (LatheGeometry, two handles) on a black
plinth on a round table with a white cloth, 0.8 m in front of you (your view's
horizontal forward when it starts), 768 triangles in one mesh; gold from a
matcap-style term (the view reflected about the normal picks the session's
hemisphere sky / a desaturated ground, a horizon band, the sun's highlight,
a little Fresnel), no environment texture. Confetti: 520 paper quads (gold
and white) in one merged mesh falling at 1.05 m/s from 3.0-5.2 m within 3.2 m
of you, swaying and turning in the vertex shader (attributes: place, start,
seed; uniforms: the clock and the origin), all down within the 7 s. One
ShaderMaterial for both (one program), DoubleSide (opaque: one pass).
Round 7's gold sparks (a second drill-targets mesh) are gone.

- Cost, ceremony only: +2 draws (round 7's sparks were 1), 768 + 1040
  triangles, +1 program (compiled at the warm-up), no texture; nothing in a
  rally (hidden: the tournament test counts the visible ceremony meshes).
- Hook: presenter `startCeremony` (unchanged call site: the champion's end
  screen) and `_ceremonyFrame`; no change in tourFlow.js.
- Look: `cmp-cer.png`, `cmp-cer2.png` (day hard, night clay).

### Officials (item 11): not done

The umpire's, the line judges' and the ball kids' heads already turn to the
ball (venue shader, since round 4). The line judge's arm on an "out" and the
ball kids' crouch-shifts need per-part ids for the arms in figures.js and a
call uniform: left for a later round.

### Budget, measured (tools/xr-emu.mjs --only play, XREMU_WAIT_SCALE=5)

| | draw calls (stereo, range) | triangles (range) | programs | textures |
|---|---|---|---|---|
| before (round 7) | 30 (24-36) | 223,828 | 26-27 | 49.4 MB |
| after (the whole round-8 tree) | 36 (28-42) | 231,384 (212,488-239,128) | 28 | 50.5 MB (34) |

Of that, this pass: +2 draws per eye (your blob and your racket's shadow),
+4 triangles for them and +842 per hand (both hands: +1,688 per eye), +1
program (the ceremony's, compiled at the warm-up, never drawn in a rally),
+43 kB texture; the rest is the other round-8 workers'. 0 shader programs
linked and no upload >= 16 kB in play (the run asserts both); the hand,
body and racket programs changed keys, not count.

### What only a headset can judge

- Your racket's shadow as a contact cue at real scale and stereo depth: is
  0.38 dark enough under the hard court's sheen, and does the 1.6-2.4 m
  fade lose it on high volleys you would want it for.
- Your own blob: whether a shadow under you that ignores your real crouch
  reads as yours.
- The night lobes' streak moving with your head (it should feel glossy, not
  like a light patch sliding on the court); the 4 x 4 dither of the far
  strings and the forearm's fade at Quest pixel density.
- The cup's gold in the headset (a matcap without an environment can look
  plastic up close) and whether confetti at 0.5-3.2 m is pleasant or busy.
