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
