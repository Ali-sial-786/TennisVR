# Performance pass (round 3): frame cost, startup, flaky tests, governor

Scope: the frame cost at a Quest 3's CPU speed, startup, the two flaky
allocation tests and the frame-rate governor. Gameplay and physics are
untouched: `test/assist.test.js`'s fingerprints pass as pinned by the other
workers this round, and no file under `src/physics`, `src/ai` or `src/game`
changed for performance.

## How it was measured

The machine is a shared 4-core container. Three other workers ran tests and
browsers at the same time, so the load average sat between 2 and 16 and an
absolute timing can move 2-3x from one run to the next. So:

- **A/B inside one session.** For a render change, both variants are built
  into the same emulated XR session and swapped on alternate frames, so they
  see the same load (`abrender.mjs`, below). The xr-emu figures are kept for
  the record, not to judge a change.
- **Counts that do not depend on load.** Draw calls, programs, textures,
  uploads, allocation per call, pixel diffs.
- **The xr-emu `play` scenario** before (the tree as this round began) and
  after (today's tree, with every worker's changes), at 1x, 4x and 6x CPU
  throttling.

The emulator draws with SwiftShader (software GL) at 3-15 frames a second.
The game clamps a long frame to 1/30 s, so each emulated frame does 2-2.5x the
logic of a real 72-90 Hz frame. iwer's own JavaScript (the emulated runtime)
is counted in the input and render phases. A Quest 3's CPU is roughly 4-6x
slower than this desktop, and its GPU is not modelled at all.

Scratch tools (not in the repo; in the session scratchpad `r3perf/`):

- `probe.mjs`: a session with RobotHuman. It reports per-phase percentiles,
  can dump the render list, take CPU and heap-sampling profiles, and log
  spike frames with their game events.
- `abrender.mjs`: the alternate-frame render A/B.
- `racketcheck.mjs`: pixel diff of `tools/racket-preview.html` between two
  servers.
- `menucheck.mjs`: the VR menu's band uploads against a full repaint, both
  canvas and GPU texture bytes; it also times a hover change.
- `racketcost.mjs`, `startup.mjs`: startup costs against a built `dist`.
- `steptime.mjs`, `resync.mjs`: Node timing of `game.step`.

## Before / after: xr-emu `play`

Each cell is p50 / p90 / p99 / max in ms, live-rally frames only.

AFTER_TABLE

GL counts (stereo, both eyes, one frame of play):

| | before | after |
|---|---|---|
| draw calls | 40 (range 32-50) | 36 (range 32-42) |
| triangles | 215,892 | 223,724 (other workers' venue and crowd changes; the racket adds about 1k, below) |
| shader programs | 24 | 23 |
| textures counted from the scene's materials | 29, 51.2 MB | 27, 44.5 MB |
| programs linked during play | 0 | 0 |
| texture uploads during play | every frame: the 12 x 12 bone texture (576 B) | the same |

The "after" tree also holds the other workers' changes this round (crowd,
venue, character, AI), so the xr-emu rows are not a clean A/B of this pass.
The machine load differed between the runs as well. The A/B rows below are
the clean comparisons.

## What changed

### 1. The racket: one draw instead of five (`src/racket/racketModel.js`)

The human's racket was five meshes, each with its own `MeshStandardMaterial`:
frame, bumper, strings, grip and cap. That meant up to five draws per eye
(three to five survive culling), each re-binding the standard program's
lights and environment.

The parts differed only in colour, roughness, metalness and which texture
they wear. These now ride on the vertices of one merged geometry:

- `color`: the part's colour, in linear space;
- `aPart`: roughness, metalness and which texture (none, frame paint, grip
  wrap).

One `MeshStandardMaterial` draws them all. Its `onBeforeCompile` samples
both textures for every fragment, with no branch, so the mipmap derivatives
are those of a plain textured mesh, and keeps the part's own texture. It
reads roughness and metalness from the vertex. It has one program cache key
for every racket, and `userData.textures` lists the grip map so `warmGPU`
uploads it at startup.

- **Pixels.** `tools/racket-preview.html`, before against after, in four
  views (hand, face, side, throat) at 800 x 800:
  - three views are identical;
  - one view has 17 pixels that differ by 1/255, from varying
    interpolation.
- **Draws.** In a sampled frame of play, 40 stereo draws became 36. The
  racket draws 1 per eye instead of 3; the grip and cap were often culled
  before. The merged mesh is never partly culled, so it draws about 1k more
  triangles than the visible parts did; that vertex cost is negligible.
- **render() A/B**, the five-mesh racket against the merged one on
  alternate frames of one session (about 600 frames each):

  | run (machine load) | 1x p50 / mean | 6x p50 / p90 / p99 / mean |
  |---|---|---|
  | load about 7 | 1.40 → 1.50 / 2.91 → 2.88 | 7.8 → 7.4 / 24.0 → 22.6 / 38.6 → 41.4 / 10.8 → 10.4 |
  | load about 14 | 1.30 → 1.20 / 2.82 → 2.61 | 15.2 → 13.1 / 34.8 → 27.9 / 62.5 → 48.4 / 18.2 → 14.7 |

  The mean at 6x falls by 0.5-3.4 ms. At 1x the difference is within the
  noise.

### 2. The racket textures, painted once (`src/racket/racketModel.js`)

A match builds two rackets in the same colours: yours, and the near body's
for the desktop exhibition. Each one painted its own 2048 x 512 frame canvas
and 256 x 1024 grip canvas, and uploaded both.

They are now painted once per colour scheme and shared. Nothing disposes a
racket's textures, and a disposed texture would simply upload again on its
next use.

- 2 fewer textures and 7.0 MB less GPU memory (2048 x 512 and 256 x 1024
  RGBA, with mipmaps). xr-emu shows 29 textures and 51.2 MB before, 27 and
  44.5 MB after.
- Building both rackets and uploading their textures (`racketcost.mjs`, 1x,
  median of 8 interleaved runs): 137 ms before, 84 ms after.

### 3. One pass for flat transparent DoubleSide materials (`src/world/ballView.js`, `src/player/comfort.js`)

three r187 draws a transparent `DoubleSide` material twice per eye: back
faces, then front faces. It sets `material.needsUpdate = true` before each
draw, which rebuilds the program parameters and the cache key, four times a
frame in stereo.

The ball streak (a flat ribbon) and the comfort vignette and fade
(screen-space shapes that never overlap themselves) now set
`forceSinglePass: true`. They draw the same pixels in one pass.

- While the streak shows: 2 fewer draws per eye and 4 fewer program
  re-resolutions a frame.
- render() A/B on alternate frames: at 1x, p50 1.80 → 1.70 and mean
  3.30 → 3.25 ms. At 6x, p50 17.3 → 16.0, p90 35.7 → 30.1 and mean
  19.3 → 17.8 ms. The streak shows only while a ball is fast, so this is
  smaller than the racket's gain.

### 4. The VR menu uploads only the rows a hover changes (`src/ui/vrMenu.js`, `src/main.js`)

Every hover change repainted the 1024 x 1024 menu canvas and uploaded all of
it: 4 MB, plus mipmap generation, during interaction with the laser.

It still repaints the canvas the same way. Now only the bands of the two rows
whose look changed go to the GPU: the old and the new hovered row, each with
64 px above and below for the glow. They go through
`renderer.copyTextureToTexture` from a band-sized canvas, flushed in the
panel's `onBeforeRender`.

- Without a renderer, with more than 4 bands waiting, or with a full upload
  already pending, it uploads the whole canvas as before.
- `main.js` gives the menu the renderer: `menu.renderer = renderer`.

A first version repainted only the bands, under a clip. Chrome blurs a
shadow from the clipped shape, so the rows' shadows came out lighter within
about 25 px of a clip edge: 623 pixels differed, by up to 128. The canvas is
now always repainted whole, which costs the same as the clipped paint, and
only the upload is partial.

- **Pixels.** A walk over 13 hover changes on the main page plus 6 on the
  racket page made 32 band uploads. Its canvas and its GPU texture bytes
  (read back with `readPixels`) are identical to a full repaint and full
  upload: 0 differing bytes.
- **Cost of a hover change** (`menucheck.mjs`): the paint, plus the next
  `render()` with `gl.finish()`, which includes the upload. Median of 24:

  | | band upload | full upload (before) |
  |---|---|---|
  | 1x | 0.5 + 4.1 ms | 0.5 + 30.6 ms |
  | 6x | 2.9 + 27.8 ms | 5.0 + 169.4 ms |

  SwiftShader generates mipmaps on the CPU, so this overstates the saving
  on a headset. Even so, a Quest driver still has to copy 4 MB and build
  the mipmaps for a full upload.

### 5. The flaky allocation tests (`test/perfGovernor.test.js`, `test/feel.test.js`, `test/helpers/allocFlags.js`)

These two tests failed only under the full suite's CPU load:

- "feed allocates nothing (coarse guard)";
- "impact flash … no allocation per frame".

The cause is V8's concurrent recompilation. Under load, the background
TurboFan thread had not finished when the measured loop ran, so the loop ran
unoptimised code that boxes doubles: 16-114 B per call instead of 0. Running
the child with `--concurrent-recompilation-delay=200` reproduces the failure
on an idle machine every time.

The fix:

- The children run with `--single-threaded`, which compiles on the main
  thread, so tier-up happens at a deterministic point in the warm-up.
- They also get `--expose-gc` and a fixed 64 MB semi-space.
- `test/helpers/allocFlags.js` holds the flags.
- Each test takes the least of 3 measured windows after `gc()`.

The thresholds are unchanged: < 4 B per feed, idle < 1 B and live < 32 B
per frame. Under load they now read 0.0 B.

### 6. xr-emu: no false "upload while a ball was in play" (`tools/xr-emu.mjs`)

In the play scenario, the no-match-point summary-card branch waited for the
ball to be dead, then froze the game and painted the card in a separate
evaluate. A new point could start in between, and the card's upload
(1024 x 1152) was then flagged as a large upload during a live rally. The
check and the paint are now one atomic evaluate that retries until the ball
is dead.

## Looked at, not changed

- **`matrixAutoUpdate` off for static objects.**
  `scene.updateMatrixWorld` costs 0.007-0.011 ms a frame at 1x, about
  0.05 ms at 6x, for 92-106 objects. Turning it off saves less than the
  noise floor of any measurement here, and risks a stale matrix.
- **The 12 x 12 bone texture uploaded every frame.** It is 576 B through
  `texSubImage2D` per skinned body. three's `SkinnedMesh` always uses a bone
  texture on WebGL2, so this is not worth a custom path.
- **Per-eye frustum culling.** three culls against the union of the two eye
  frustums. The stands (31k triangles) and the crowd (60k) are one mesh
  each and lie in both eyes' view whenever either sees them, so per-eye
  culling would cull nothing.
- **Further merged draws.** These were left for their owners:
  - the far player's racket: frame and strings, 2 draws, character code;
  - the scoreboard and its side panel: 2 draws of one material;
  - the bounce marks and dust: 2 transparent draws.
- **Transparent overdraw.** The transparent list is the scoreboard, two
  shadow quads, bounce marks and dust: a few hundred triangles of small
  screen area. The big transparent layers are the menu and the comfort
  overlays, and those draw only when shown. Software GL cannot measure GPU
  fill, so nothing changed.
- **Splitting dev-only code out of the bundle.** I tried loading
  `robotHuman.js` and `fakeXR.js` with a dynamic `import()` only for
  `?robot` / `?fakexr`. rolldown then split the shared modules into four
  chunks:
  - the main path went from 1 file to 4 requests;
  - it saved 10 kB raw, 1.1 kB gzip.

  That is not measurable at startup, so it was reverted.
- **three.js tree-shaking.** three is 399 kB of the 1.17 MB bundle (a
  sourcemap attribution) and is already tree-shaken through
  `import * as THREE`. The renderer core it keeps is what the app uses.

## Startup

STARTUP_TABLE

Bundle (one file; `vite build`):

| | raw | gzip |
|---|---|---|
| before | 1,170,204 B | 353,978 B |
| after (this pass's files only) | 1,173,560 B | 360,740 B (vite's own figure; about 3 kB is the racket merge and the band uploads) |

## Logic spikes (game.step and the presenter)

At 6x in the emulator, `game.step` has a p99 of 9-15 ms and a max of
29-55 ms. All the large frames are the far AI. Node at 1/72 s, on the
quieter machine earlier this round, attributed them as follows:

- **The AI's resync after your hits.** `AIPlayer._sync` re-predicts the ball
  from scratch whenever the live ball is more than its tolerance from the
  prediction. The comment says this is rare (a net cord). In fact it fires
  after nearly every human hit: 40 resyncs for 48 human hits in 4 minutes of
  RobotHuman play (`resync.mjs`).

  `game.js` hands the AI the ball state at contact time with
  `time = this.time` at the end of the frame, so the first sample is off by
  up to a frame of flight. Each resync runs the whole prediction and a
  re-plan synchronously through `_settle()`: 0.5-1.5 ms at 1x, so 3-9 ms at
  6x, in the frame after your hit.

  Time-slicing it, or passing the contact time, changes when the AI
  decides, and so the fingerprints. It is left to the owner of `src/ai` and
  `src/game/game.js`.
- **Serve planning.** About 5 ms frames at 1x in `AIPlayer.update` around
  ready → toss. These fall between points, with no ball in play.
- **GC pauses.** Up to 2.8-5.7 ms, 22 pauses over 4 minutes.
- **Human contact and assist.** 0.3-0.9 ms.

The presenter has a p99 of 9-17 ms at 4-6x. It is the two bodies' skeleton
solve and locomotion (character code) plus the scoreboard and callout
repaints when they change. Spike frames cluster on `pointOver` and `ready`,
not in rallies.

## The governor (`src/app/perfGovernor.js`)

This round it reacted as designed. In the emulator at software-GL speed
(about 210 ms per frame), the 'auto' governor stepped from quality at 90 Hz
to balanced. The session's frame rate really changed to 72 Hz, through
`updateTargetFrameRate`, and foveation went to 1.

The policy, checked against its tests and the emulator:

- **Step down.** It steps after 2 windows of 2.5 s with more than 10 % late
  frames (late is over 1.5x the target), about 5 s of trouble. It steps
  again after 1 s of settling plus 2 more bad windows if 72 Hz still fails.
- **Ignored intervals.** Single hitches, the pause menu, fades and the
  first 3 s are ignored.
- **Recovery.** It never steps up within a session, which would oscillate.
  The next session probes one tier higher after one that ran 3 minutes or
  more with under 1 % late frames. A failed probe backs off for several
  sessions.

One weakness is the cost of the no-in-session-recovery rule: a transient
overload costs the rest of that session at 72 Hz. On a Quest 3, 72 Hz is
still comfortable, and recovery by the next session is tested, so the
policy is unchanged.

## Remaining biggest costs at 6x (the floor)

FLOOR

## Re-measure

```bash
NO_SSL=1 npx vite --port 5281 &
node tools/xr-emu.mjs --base http://localhost:5281 --only play --out shots/xr-emu
```
