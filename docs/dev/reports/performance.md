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

| phase | rate | before | after |
|---|---|---|---|
| logic (input + step + presenter) | 1x | 0.40 / 0.80 / 3.30 / 11.2 | 0.40 / 0.90 / 6.60 / 9.7 |
| | 4x | 1.80 / 5.60 / 15.2 / 33.0 | 2.00 / 8.00 / 19.7 / 38.2 |
| | 6x | 2.90 / 11.9 / 26.2 / 69.2 | 2.70 / 8.70 / 25.4 / 38.7 |
| game.step | 1x | 0.10 / 0.40 / 1.50 / 4.5 | 0.10 / 0.40 / 1.90 / 7.3 |
| | 4x | 0.10 / 1.80 / 9.00 / 28.9 | 0.10 / 2.50 / 10.1 / 15.2 |
| | 6x | 0.10 / 3.40 / 14.7 / 54.6 | 0.10 / 3.40 / 17.5 / 34.6 |
| presenter | 1x | 0.30 / 0.40 / 2.30 / 6.3 | 0.30 / 0.50 / 4.30 / 9.6 |
| | 4x | 1.10 / 2.80 / 9.20 / 15.9 | 1.20 / 5.40 / 12.5 / 36.3 |
| | 6x | 1.70 / 7.50 / 16.7 / 31.2 | 1.60 / 5.20 / 14.3 / 21.1 |
| input | 6x | 0.10 / 1.50 / 10.1 / 15.7 | 0.10 / 1.40 / 6.90 / 12.2 |
| render() | 1x | 0.80 / 2.10 / 9.50 / 13.4 | 1.70 / 8.10 / 14.8 / 20.4 |
| | 4x | 5.90 / 15.6 / 27.8 / 43.2 | 8.50 / 22.5 / 43.5 / 88.9 |
| | 6x | 12.6 / 29.5 / 49.5 / 71.5 | 10.4 / 24.9 / 49.0 / 70.9 |

The machine's load average was 2-8 during the "before" run and 10-16
during the "after" run. That is why the 1x and 4x rows got worse while the
6x rows improved: these two columns cannot be compared change by change.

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

Time to the first frame and to "Enter VR ready". The built `dist` is
served statically, with iwer as `navigator.xr`, in Chromium at 1280 x 700.
Runs alternate before / after:

| | before | after |
|---|---|---|
| 1x first frame (4 runs) | 5.7-7.3 s, median 6.2 s | 4.3-6.0 s, median 5.7 s |
| 1x Enter VR ready | 2.7-3.7 s, median 3.1 s | 2.3-3.4 s, median 2.9 s |
| 6x first frame (2 runs) | 20.7, 23.8 s | 23.4, 22.0 s |
| 6x Enter VR ready | 16.4, 18.9 s | 19.2, 17.6 s |
| both rackets built and their textures uploaded (1x, median of 8) | 137 ms | 84 ms |

Under this load the run-to-run spread is 1-1.5 s, larger than any change
here. The direct measure (the last row) is the change this pass made to
startup.

Where startup goes. This is a CPU profile from navigation to the first
frame on the dev server at 1x: 6.4 s, of which 2.3 s is the app's
JavaScript.

- **`warmGPU`, 1.80 s (29 %).** Of this, 1.37 s (22 %) is texture uploads:
  23 textures, 44.5 MB with mipmaps. The largest are:
  - the court surface, 1024 x 2048, 10.7 MB;
  - the venue atlas and the menu canvas, 1024 x 1024 each;
  - the racket paint, 2048 x 512;
  - the callout card, 1024 x 1152;
  - the scoreboard, 1024 x 512.
- **The first draws (`primeBuffers`), 0.40 s.** Of this, 0.33 s is each
  program's first use: reading its uniforms and waiting for the link.
- **`createWorld`, 0.33 s.**
  - stadium, 0.16 s: the stands 0.12 s, sun-visibility rays 0.09 s;
  - sky clouds, 0.06 s;
  - court, 0.04 s.
- **`Presenter`, 0.16 s.** The bodies, the hands and the ball's felt.
- **Native work outside JavaScript, 3.5 s.** The GPU process (software GL
  here), parsing and compiling.

The obvious next step is to spread `warmGPU`'s uploads over the desktop
frames before Enter VR. That would show the first frame about 1.4 s sooner
at 1x. It was not done: it moves uploads to frames where a session may
already be starting, in `main.js`, a file other workers are editing, and
it needs a headset to judge.

Bundle (one file; `vite build`):

| | raw | gzip |
|---|---|---|
| before | 1,170,204 B | 353,978 B |
| after, this pass's files only | 1,173,560 B | 355,116 B: +3.4 kB raw, the racket merge and the band uploads |
| today's whole tree (every worker) | 1,198,423 B | 363,981 B |

Both gzip figures are `gzip -9`.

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

The presenter has a p99 of 9-17 ms at 4-6x. In the 6x profile, about 65 %
of it is the two bodies' `PlayerBody.update` (skeleton solve, arm IK,
locomotion: character code). The rest is the ball view, the hands, and the
scoreboard and callout repaints when they change. Its slow frames
(12-14 ms at 6x) fall in rallies as well as at point ends.

## The governor (`src/app/perfGovernor.js`)

This round it reacted as designed. In the emulator at software-GL speed
(180-210 ms per frame), the 'auto' governor stepped from quality at 90 Hz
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

This is a CPU profile of 312 live frames at 6x on this pass's tree, with
the per-phase p50 / p99:

- **`render()`, 10.1 / 40.9 ms.** 36 stereo draws. The time is three's
  per-draw path (`renderBufferDirect` → `setProgram` → uniform uploads)
  plus the GL calls into software GL. three's WebGLRenderer has no
  multiview, so every draw is issued once per eye. Draw count is the lever
  left; the items under "Looked at, not changed" are about 6 more stereo
  draws.
- **Presenter, 2.6 / 17.0 ms.** About 65 % is the two bodies'
  `PlayerBody.update`: skeleton solve, arm IK and locomotion, in character
  code.
- **`game.step`, 1.0 / 10.9 ms.** The spikes are:
  - the AI's resync after your hits and its serve planning (above);
  - point-end frames. One `pointOver` frame (with bounce, decision, score,
    call and crowd events) took 47 ms at 6x.
- **Not app cost.** iwer's emulated runtime is 17 % of the profile; its
  `getParameter` calls alone are 7 %. Every emulated frame also carries
  2-2.5x a real frame's logic (the 1/30 s clamp).

The targets were logic p99 well under 6 ms and render p99 under 11 ms at 6x.
They are not reached in the emulator: logic p99 is 25 ms and render p99
49 ms in the "after" run, under a load of 10-16. With software GL, iwer and
this load, the emulator cannot show whether a Quest 3 meets them. A
headset trace (`ovrgpuprofiler`, or the browser's performance panel over
adb) is the measurement still missing.

## Re-measure

```bash
NO_SSL=1 npx vite --port 5281 &
node tools/xr-emu.mjs --base http://localhost:5281 --only play --out shots/xr-emu
```

# Round 4: performance II

Scope: the five leads the round-3 pass left (the AI's resync after your
hits, 6 more stereo draws, the bodies' cost in the presenter, `warmGPU` at
startup, GC). Visual output is unchanged (pixel diffs below), and so is
gameplay apart from the AI reacting from your true contact time. There is
no texture upload or shader link in play (xr-emu).

How it was measured: as in round 3, on the same shared 4-core container
(other workers' tests and browsers ran alongside). Every A/B compares the
round-3 tree (HEAD `36e8103`) with that tree plus only this pass's patches,
served side by side (two dev servers), so other workers' changes are not in
either figure. Scratch tools are in the session scratchpad `r4perf/tools/`
(`resync.mjs`, `steptime.mjs`, `pixdiff.mjs`, `bodyab.mjs`, `startup.mjs`,
`earlyvr.mjs`, `heapsample.mjs`, `probe.mjs --heap`).

## Before / after: xr-emu `play` (round 4)

The round-3 tree against the same tree with this pass's patches only,
`tools/xr-emu.mjs --only play`, p50 / p99 in ms (live-rally frames):

| | 1x before | 1x after | 4x before | 4x after | 6x before | 6x after |
|---|---|---|---|---|---|---|
| logic | 0.4 / 1.7 | 0.3 / 2.0 | 1.6 / 11.0 | 1.2 / 9.1 | 2.3 / 9.4 | 1.8 / 11.0 |
| game.step | 0.1 / 1.0 | 0.1 / 0.7 | 0.1 / 3.9 | 0.1 / 7.1 | 0.1 / 4.9 | 0.1 / 5.4 |
| game.step max | 4.6 | 2.8 | 20.8 | 21.7 | 28.3 | 13.0 |
| presenter | 0.3 / 0.8 | 0.2 / 0.6 | 1.1 / 6.0 | 0.9 / 5.6 | 1.5 / 5.4 | 1.3 / 7.8 |
| render() | 0.7 / 3.1 | 0.6 / 6.2 | 3.8 / 21.1 | 3.2 / 18.0 | 5.3 / 18.6 | 4.8 / 26.1 |

Counts: stereo draws 36 (range 32-42) → 30 (range 24-36), programs
23 → 21, geometries 34 → 31, triangles unchanged (223.7 k → 223.5 k).
Shader links in play: 0 and 0. Uploads in play: the same list (the
speed display with the ball going away, the 12 x 12 bone texture, the
scoreboard and cards between points). The governor stepped quality →
balanced at 72 Hz in both runs, as in round 3.

Every p50 went down 8-33 %. The p99s and maxima move both ways: with the
1/30 s clamp, software GL and a load of 2-4 from other workers, single
slow frames are noise here (round 3's note). The direct measures below
are the ones to judge the changes by.

## 1. The AI's resync after your hits (`src/game/game.js`)

A racket sweep meets the ball inside the frame, but `game.js` handed the
AIs the ball state at the contact with the time at the end of the frame
(`this.time`). The AI flew its prediction from the wrong instant, found the
live ball off it by more than its 0.05 m tolerance on the next frame, and
re-predicted and re-planned from scratch (`AIPlayer._sync` → `_settle`),
synchronously.

Fix: `_stepBall` passes the contact's own time (`this.time - rest`, rest
being the part of the frame after the contact) through `_humanContact` to
`_onHit` (`info.at`), which gives it to `far.onBallHit` / `nearAI.onBallHit`.
An AI's own launch still happens at the end of the frame (unchanged).
No time-slicing was needed.

Resyncs in 4 minutes of RobotHuman play (Node, 1/72 s, `resync.mjs`):

| | Beginner | Club | Pro |
|---|---|---|---|
| before | 40 per 48 human hits | 54 per 62 | 54 per 64 |
| after | 0 per 48 | 0 per 55 | 0 per 52 |
| after, today's whole tree | 0 per 48 | 0 per 59 | 0 per 70 |

`game.step` in Node (Beginner, 3-4 min, after warm-up, `steptime.mjs`):

| | before | after |
|---|---|---|
| frames over 0.5 ms | 61 | 21 |
| frames over 1 ms | 11 | 6 |
| p99.9 | 0.94 ms | 0.55 ms |
| max | 7.9 ms | 4.5 ms |

What is left in the slow frames: GC scavenges, the AI's solve slices
(about 1 ms), a re-plan at the bounce (1-1.5 ms) and serve planning
between points (about 3 ms at 1x).

Fingerprints (`test/assist.test.js`, 150 s each). The fix changes when the
AI decides after your hit, and the resync no longer re-rolls
`_judgeIncoming`'s random draw, so the AI's random stream shifts:

| run | round 3 pin | this fix alone | other round-4 changes alone | today's tree |
|---|---|---|---|---|
| robotRookie | `ac1318a3…` | `9808408d…` | `ac1318a3…` (unchanged) | `9808408d…` |
| robotClub | `3623b888…` | `05c1bd3a…` | `e07a046b…` | `f94a31ca…` |
| aiPro (AI vs AI) | `41d61223…` | `41d61223…` (unchanged) | `199fa52c…` | `199fa52c…` |

The three are re-pinned to the last column in `test/assist.test.js`.
AI vs AI is untouched by this fix: `ai-stats.mjs` (4 levels, 150 points)
prints the same table before and after, apart from the seconds it took.
The aiPro change is the opponent worker's (`src/ai/profiles.js`,
`shotMaker.js`; `52bd6e3b…` at the checkpoint `904e51c`, `199fa52c…`
with their later edits). The pins hold at the checkpoint `3c8da17`. A
further change in `src/ai` moves robotClub and aiPro again; robotRookie
does not depend on it.

Assisted play (`assist-stats.mjs`, seeds 1-4, 300 points per cell, mean):

| cell | contact | landed in | serve in | rally | won |
|---|---|---|---|---|---|
| off vs Beginner | 71.0 → 70.5 % | 5.8 → 6.2 % | 2.2 → 1.8 % | 0.55 → 0.55 | 1.8 → 2.5 % |
| Light vs Beginner | 82.8 → 83.0 % | 58.0 → 58.8 % | 84.8 → 84.5 % | 2.64 → 2.67 | 14.0 → 13.8 % |
| Assisted vs Beginner | 95.2 → 95.0 % | 95.2 → 95.8 % | 100 → 100 % | 6.19 → 6.35 | 69.5 → 69.0 % |
| Assisted vs Club | 94.8 → 94.8 % | 90.8 → 89.5 % | 100 → 100 % | 3.31 → 3.21 | 25.5 → 23.0 % |

Every difference is inside the seed-to-seed spread (Assisted vs Club won
22-28 % across seeds, before and after).

## 2. Draw calls: 36 → 30 stereo

| what | before (per eye) | after |
|---|---|---|
| far player's racket (`src/character/bodyMesh.js`) | frame (Lambert) + strings (Basic, DoubleSide) | 1 |
| scoreboard + side panel (`src/game/presenter.js`) | 2 | 1 |
| bounce marks + landing ring, and clay dust (`src/world/marks.js`) | 2, always drawn | 1, and 0 while nothing is on the court |

- **Far racket.** The string disc is appended to the frame's geometry
  (both faces, so no DoubleSide), with uv and a per-vertex `aStr` flag.
  The material stays `MeshLambertMaterial` with vertex colours; an
  `onBeforeCompile` patch samples the string texture and skips the lighting
  only where `aStr` is 1, which is exactly what the `MeshBasicMaterial`
  did (`alphaTest` 0.35 as before).
- **Side panel.** The panel's geometry is baked into the scoreboard's, in
  the board's local space (`bakeSideBoard`). Both used the same canvas
  texture and material.
- **Marks and dust.** One instanced draw: instances 0-23 are the marks,
  24 the ring, the rest the dust puffs (`gl_InstanceID` selects). The
  mesh hides itself when no mark, ring or puff is alive. It is drawn once
  before that (programs and buffers up at the warm-up).
- Programs: 23 → 21. Triangles about the same (the strings' back face
  is now real geometry: +40 per far racket).

Pixel diffs against the round-3 tree (same page on two servers): the far
player's racket in `tools/character-preview.html`, 9 views: 0 pixels differ
outside the triangle count in the HUD. Scoreboard and side panel, 5 views:
0, 45 pixels at 1/255, 0, 4 pixels at 1/255, 0. Marks, ring and dust on
clay, hard, grass and the low venue, 6 views: 0.

## 3. The presenter: the bodies

The 6x profile put 69 % of the presenter in `PlayerBody.update`. Two pieces
of it were three.js overhead, not animation:

- **Two matrix passes over the skeleton.** `PlayerBody.update` ended with
  `group.updateMatrixWorld(true)`, and the render updates the scene's
  matrices again (10.6 % of the presenter). The presenter now sets
  `updateWorld = false` on its two bodies (`src/character/playerBody.js`;
  default true, so tests and tools that read bones right after `update`
  are unchanged). Nothing in the presenter reads a bone's `matrixWorld`
  (the held ball uses `tossHand`, body-frame maths).
- **The bones' Euler angles.** `bone.quaternion.copy()` also re-derives
  `bone.rotation` (a matrix and atan2s per bone, 3.8 %). `writeRig` writes
  the quaternion's components directly; nothing reads a bone's `rotation`.

Result, both trees in one Node process, same poses, alternating order each
frame (`bodyab.mjs`, two bodies + the scene matrix update, 3 x 3 min):
mean 0.090 / 0.077 / 0.080 ms → 0.079 / 0.066 / 0.072 ms, 10-15 % less.
Bone world matrices are bit-identical, and 5 presenter frames rendered
from a seeded AI-vs-AI match (`r4-body` page) differ by 0 pixels.
`test/character.test.js` and `test/characterMotion.test.js` pass, on the
round-3 tree with this pass's patches and on the round-4 checkpoint
`3c8da17`. (While the opponent work was in progress, two seeded-match
guarantees failed there with or without this pass's changes.)

The rest of the body's cost is the animation itself (locomotion, arm IK,
the skeleton solve, stroke contact), in character code being changed this
round; not touched.

## 4. Startup: `warmGPU` spread over the 2D page's frames (`src/main.js`)

At startup `warmGPU(true)` now compiles the programs as before, but queues
the texture uploads: `pumpWarm()` uploads for up to 6 ms per 2D frame (at
least one texture), then draws everything once (`primeBuffers`). The
desktop governor ignores those frames. Every other caller (hand change,
venue rebuild) still warms everything at once, which also completes a
spread warm-up still going.

Nothing reaches a session's play: `finishWarm()` runs in `sessionstart`,
before the session's first frame, and finishes whatever is left (the
uploads, then the draw of everything into the hidden 2D canvas with XR
disabled for that one call; the programs are the same, so nothing links).
This covers the browser's own prompt too: three's VRButton also offers the
session (`navigator.xr.offerSession`), so gating the Enter VR button alone
would not have been a guarantee. A first version did gate the button; it
made Enter VR ready 1.6 s later than before, so it was dropped.

Checked: a session forced at the very first frame (`earlyvr.mjs`) did 6
texture uploads and 0 links inside `sessionstart`, and afterwards exactly
what the round-3 tree does at the same moment (2 scoreboard / card
repaints, 1 link at the session's second frame, in 'ready'; programs
21 → 21).

Built `dist`, 1x, Chromium 1280 x 700, 4 runs each, alternating:

| | before | after |
|---|---|---|
| first frame | 2.9-3.8 s, median 3.3 s | 2.4-3.0 s, median 2.6 s |
| Enter VR ready | 1.7-2.0 s, median 1.75 s | 1.4-1.8 s, median 1.6 s |
| long tasks before the first frame (sum) | 3.0-3.7 s | 1.6-2.1 s |
| longest task before the first frame | 1.6-1.8 s | 0.9-1.3 s |

## 5. GC: where the garbage comes from

Allocation per frame, sampled with the heap profiler including objects
already collected (round 3's sampling left those out):

- **Node** (RobotHuman + `game.step` + the far body + scene matrices, club,
  2 min): 17.0 KB per frame. Character code 10.9 KB, physics 1.5, V8
  builtins 1.2, AI 0.9, game and the test harness 0.9, racket 0.8,
  three 0.6.
- **Chromium, emulated session** (`probe.mjs --heap 1`, 1x, 40 s, 236
  and 356 frames): 36.4 KB per frame before, 37.5 KB after, the same within
  the sampling noise.
  - The emulated XR runtime (iwer's `getPose`, `getViewerPose`, `XRFrame`):
    about 21 KB. 11.7 KB of it is under `XRInput`'s own calls: a `getPose`
    per controller space and a second `getViewerPose` (three already makes
    one each frame). A Quest's native runtime allocates less, but still
    new pose objects per call.
  - three's render path: 8.4 → 7.8 KB (fewer draws). Most of it is the
    uniform setters (`setValueV3f`, `setValueM4`): doubles are boxed at the
    WebGL call.
  - The app: 7-9 KB, spread over about 50 functions. The largest are
    `strokes.solveContact` (about 0.8 KB), `racketPhysics.sweepBallAssisted`
    (0.7 KB) and `intercept.planIntercept` (0.4 KB).

The app's per-frame code is already written allocation-free (scratch
vectors, typed arrays, "no double crosses a call"). What is left is most
likely V8 boxing doubles where optimised code still passes or loads them
tagged, and it differs between Node and Chromium: the character's 10.9 KB
in Node is 2.4-4.3 KB in Chromium. No single site is worth more than about 2 % of the
total, so nothing was changed for it this round. In Node most scavenges
take 0.2-0.9 ms. Single ones take 1.6-3.4 ms in the same run, with the same
garbage, and up to 7.6 ms while other workers load the machine: their
length follows the load more than the amount of garbage.

Next steps, if a headset trace shows GC pauses: read the head pose from
three's per-frame viewer pose instead of a second `getViewerPose`
(`src/player/xrInput.js`), and look at `solveContact` and the assisted
sweep in Chromium's own heap profile.

## Remaining biggest costs (round 4)

- **render()**: three's per-draw path, once per eye (no multiview).
  30 stereo draws now. What else could merge is small: the two player
  shadows, the ball and its shadow.
- **The bodies' animation itself** (locomotion, arm IK, the skeleton
  solve, stroke contact): most of the presenter, in character code.
- **game.step**: the AI's solve slices (about 1 ms at 1x), its re-plan at
  the bounce and its serve planning between points; point-end frames.
- **GC**: the XR pose objects, three's uniform calls, then the app's
  diffuse boxing (above).
- Still not measured: a headset trace. The emulator cannot say whether a
  Quest 3 holds logic p99 < 6 ms and render p99 < 11 ms.

Files changed this pass: `src/game/game.js`, `src/character/bodyMesh.js`,
`src/character/playerBody.js`, `src/game/presenter.js`,
`src/world/marks.js`, `src/world/world.js` (a comment),
`src/main.js`, `test/venueCrowd.test.js` (marks.js makes 1 material),
`test/assist.test.js` (fingerprints).

# Round 6: performance III

Scope: the seven leads the round-4 pass left: the XR pose garbage, the
in-play uploads and links, the AI's logic spikes, stereo (multiview), the
GPU budget per tier, the governor, and startup. Nobody has a headset, so
every number here is from this machine (Node, or headless Chromium with
software GL and Meta's emulated Quest 3, iwer); the last part lists what
only a headset can settle.

How it was measured: every A/B is the tree as this round began (`5a6e73a`)
against that tree plus only this pass's changes, served side by side (two
dev servers), so the other workers' round-6 changes (coach, drills, AI
tuning) are in neither. The machine ran other workers' tests, emulators and
browsers at a load average of 3-10 the whole time, so wall-clock numbers
alternate before / after and count-based measures (calls, bytes, uploads,
pixels) carry the conclusions. Scratch tools (session scratchpad
`r6perf/tools/`): `stepmin.mjs` (game.step per frame, the minimum over 3
identical seeded runs: preemption and GC hit different frames in different
runs, so the per-frame minimum is the frame's own cost), `jobs.mjs` (the AI's
solve jobs), `r6probe.mjs` (XR calls, heap, uploads, links in an emulated
session), `earlyvr.mjs` (a session forced at the first frame, with link
stacks), `boardcheck.mjs` (scoreboard GPU bytes), `still.mjs` (pixel stills),
`gpucount.mjs` (per-venue counts), `startup.mjs` (built dist).

## 1. XR pose garbage (`src/app/viewerPoseShare.js`, `src/player/xrInput.js`, `src/main.js`)

Every `getPose` / `getViewerPose` makes the runtime build new pose objects.
Per frame, XRInput asked for a second viewer pose (three already asks for
one) and for both target-ray poses whatever the frame needed.

- **One viewer pose a frame.** three keeps its pose to itself, so
  `viewerPoseShare.js` wraps `getViewerPose` once on the frame's prototype:
  a second call on the same frame object with the same space returns the
  pose the first call got. `main.js` calls `frameStart(frame)` at the top of
  its XR frame callback and `frameEnd()` at the end, which forgets it (a
  runtime that reused one XRFrame object would still get a fresh pose each
  frame). The values are the runtime's own: XRInput is unchanged.
- **The aim pose on demand.** A hand's `aim` (the target ray: the menu's
  laser, the 'hand' movement direction, the report's once-a-second sample)
  is now a getter that reads the pose from the frame the first time it is
  read in that frame (`XRInput._readAim`); every reader runs inside the XR
  frame callback, so the values are those an eager read gave (checked in
  `test/perfRound6.test.js`). With the menu closed nobody reads it.

| per frame, menu closed (emulated runtime) | before | after |
|---|---|---|
| `getViewerPose` calls | 2.00 | 1.00 |
| `getPose` calls by the app | 4.00 | 2.00 (the two grips) |
| sampled allocation under the XR calls | 16.5 / 16.6 KB | 8.4 / 8.5 KB |
| ... of which under XRInput | 11.3 / 11.6 KB | 3.2 / 3.1 KB |
| all sampled allocation (with the probe's own wrappers) | 75.6 / 70.1 KB | 62.5 / 65.7 KB |

(two runs each; heap sampling at 256 B including collected objects.)
`tools/xr-emu.mjs --only play` now asserts at most one viewer pose and, with
the menu closed, two `getPose` calls a frame (it measured 1.00 and 2.00).

## 2. Uploads and links in play

**The link at the session's second frame is not the game's.** A session
forced at the very first frame (`earlyvr.mjs`, with a stack captured at
`linkProgram`) shows it comes from `new ProjectionRenderer` in the
injected layers polyfill: Meta's polyfill compiles its own blit program
for the emulated XRProjectionLayer. Quest Browser has native layers, so a
headset has no such program; `renderer.info.programs` stays at 23. The
emulator now counts links by who made them; since Enter VR: **0 by the
game, 1 by the polyfill** (asserted).

**The scoreboard goes up in bands** (`src/ui/scoreboard.js`,
`src/game/presenter.js`). A board change was one 1024 x 512 texImage2D
(2 MB plus mipmaps) in one frame, between points (pointOver or ready).
Now, after its first upload, a repaint queues only the part that changed
(the player rows, canvas rows 0-336, or the info strip, 336-512) in bands
of 64 rows (256 KB, a caption's size); the presenter uploads one band a
frame and only while `_boardSafe` (never with a ball in play), through
`copyTextureToTexture` from a band-sized canvas as the VR menu does. The
mipmaps are rebuilt once, with the last band (`mipmapsAutoUpdate` off for
the others), so the board, always seen minified, switches to the new score
at once. Without a renderer (tests, tools) it uploads whole as before.

- GPU bytes, banded against whole uploads after three board changes (rows
  only, strip only, both), mip levels 0-3 read back: **0 differing bytes**
  (`boardcheck.mjs`).
- In play (`xr-emu`): 57 band uploads, all in pointOver / ready; 0 whole
  1024 x 512 uploads. Before: 1024 x 512 whole in pointOver and ready.
- `tools/xr-emu.mjs` now fails on any upload during a live rally or a toss
  other than the speed display (256 x 96, with the ball on the far half
  going away) and three's 12 x 12 bone texture (576 B a frame, per skinned
  body: three always uses a bone texture on WebGL2); it was any upload of
  16 KB or more.

## 3. Logic spikes (`src/ai/aiPlayer.js`: scheduling only)

Measured properly (the per-frame minimum of 3 identical seeded runs,
RobotHuman, 4 min, Node, 1x), today's `game.step` has **no frame over
1 ms** at 72 Hz; the worst is 0.85-0.96 ms. Round 4's "> 1 ms" frames
(solve slices about 1 ms, the bounce re-plan 1-1.5 ms, serve planning
about 3 ms) were wall-clock samples under load: preemption and GC. Serve
planning is 0.30-0.35 ms; the bounce re-plan never shows above 0.4 ms
except when it coincides with a solve slice. What is over 0.4 ms:

| frames over 0.4 ms (72 Hz, 4 min) | Beginner | Club | Pro |
|---|---|---|---|
| your contact (`hit:near`) | 39 of 43 | 52 of 53 | 56 of 56 |
| the AI's solve slices (1500 RK4 steps, 0.40-0.50 ms) | 206 | 63 | 25 |
| the AI's own contact (solve finished on the spot) | 1 (0.85 ms) | 0 | 0 |

- **Your contact frame (0.45-0.9 ms):** `assistShot` (the Play style's
  solve of your shot: 0.15-0.45 ms, another worker's code, and needed that
  frame) plus the AI's in/out judgement: `onBallHit` flies the prediction
  to the first bounce (0.17-0.25 ms) because the judgement's random draw
  depends on it. Moving that flight to the next frame moves the draw after
  the near AI's draws in AI-vs-AI matches (one shared rng): a behavioural
  change (the aiPro fingerprint), left for the AI's owner to decide.
- **Solve slices:** a smaller slice cannot finish the Beginner's biggest
  solves (its feeding solves run up to 30k RK4 steps) in the 18 frames
  between the freeze and the contact at 72 Hz: at 1300 steps 5 of 53
  solves finish on the spot (one with 6.8k steps left, about 2 ms), at
  1500 one (3.2k left). The 72 Hz slice stays.
- **What changed:** a 1/72 s frame keeps its budget; a shorter frame gets
  its share, at least 0.9 of it (90 Hz: 1350 steps and 36 prediction
  intervals, was 1500 and 40); a longer one no more. Results are
  bit-identical however the work is sliced (the planner's design), and at
  72 Hz and below every slice is unchanged: on the base tree plus this
  change all 13 `test/assist.test.js` tests pass with the pinned hashes
  (robotRookie, robotClub, aiPro unchanged by it).

| 90 Hz, Beginner, 4 min (min of 3 runs; two repeats) | before | after |
|---|---|---|
| frames over 0.4 ms | 128 / 136 | 33-43 |
| p99 | 0.39 ms | 0.31-0.35 ms |
| max | 2.11 / 0.55 ms | 0.58 ms |
| solves finished on the spot | 0-1 | 3, about 1.1k steps (0.3 ms) each |

Club and Pro at 90 Hz: no change (54-64 frames over 0.4 ms before and
after: their slow frames are your contact frames). A first version that
scaled the slice to the frame (1200 at 90 Hz) left 3 solves of 4.5k steps
to the contact (1.3 ms): the 0.9 floor keeps the per-second work at least
that of 72 Hz.

## 4. Stereo: multiview

**three r187's WebGLRenderer has no multiview.** `src/renderers/WebGLRenderer.js`,
`src/renderers/webxr/WebXRManager.js` and `src/renderers/webgl/*` contain no
`multiview` / `OVR_multiview` / `OCULUS_multiview` code. WebXRManager builds
the XRProjectionLayer (`WebXRManager.js:487-516`) as one side-by-side
texture (`setRenderTargetTextures` for view 0 only, `:893-906`) and sets one
camera per view (`:910-938`); WebGLRenderer then renders the scene once per
sub-camera. Multiview exists only in the node-based renderer:
`src/renderers/common/Renderer.js:146,824` (`multiview` option),
`src/renderers/common/XRManager.js:402,787-793,1256-1295`
(`_useMultiviewIfPossible`, `renderer.hasFeature('OVR_multiview2')`, an
array render target of depth 2), `gl_ViewID_OVR` in
`src/nodes/accessors/Camera.js:107` and `ModelNode.js:184`, and
`GLSLNodeBuilder.enableMultiview` (`webgl-fallback/nodes/GLSLNodeBuilder.js:1641`).
That is `WebGPURenderer` on its WebGL 2 backend, with node materials: the
game's 11 `onBeforeCompile` patches and its `ShaderMaterial`s (court, venue,
crowd, racket, far racket, hands, net, marks, sky, comfort overlays, ball
streak, hit flash, menu, Hawk-Eye) would all have to be rewritten as node
materials. Not hand-rolled, so no "Stereo rendering" setting was added.

## 5. GPU budget per tier (counts, not a measurement)

From an emulated session on the default tier (`gpucount.mjs`, live play,
both eyes per frame as three counts them; the eye buffer is computed for
Quest 3 assuming Quest Browser's recommended 1680 x 1760 per eye at scale
1.0, which only a headset can confirm):

| tier | rate | framebuffer | eye buffer (per eye) | Mpx a second | MSAA | fixed foveation | venue | draws (both eyes) | triangles (both eyes) | scene textures |
|---|---|---|---|---|---|---|---|---|---|---|
| Quality | 90 Hz | x1.2 | 2016 x 2112 | 766 | 4x | 0.5 | full | 30 (26-36) | 224k (211-236k) | 26, 47.9 MB |
| Balanced | 72 Hz | x1.1 | 1848 x 1936 | 515 | 4x | 1 | full | 30 (26-36) | 224k | 26, 47.9 MB |
| Performance | 72 Hz | x1.0 | 1680 x 1760 | 426 | 4x | 1 | lighter | 30 (26-36) | 142k (130-154k) | 26, 35.9 MB |

- **What three asks for on Quest.** The WebXR Layers path (VRButton
  requests 'layers'; three uses `XRWebGLBinding.createProjectionLayer` with
  `scaleFactor` = the tier's framebuffer scale, colour RGBA8, depth
  DEPTH_COMPONENT24) and `fixedFoveation` on that layer
  (`renderer.xr.setFoveation`, applied when the layer is made and on a
  step). MSAA is the render target's `samples: 4`. The refresh rate is
  `updateTargetFrameRate(tier.hz)` when the session lists it (Quest 3:
  72 / 80 / 90 / 120).
- **The one cost only the headset can say: how the MSAA resolves.** three
  renders into the layer with `WEBGL_multisampled_render_to_texture`
  (samples resolved on the tile, no extra memory) only if the layer does
  not want its depth (`ignoreDepthValues` true). If Quest Browser's layer
  reports `ignoreDepthValues: false`, three falls back to a multisampled
  renderbuffer and a blit each frame (`WebGLRenderer.setRenderTargetTextures`,
  `__useRenderToTexture = false`): about 32 B a pixel more, 272 MB at
  Quality (230 / 189 MB at Balanced / Performance), and a full-screen
  colour and depth resolve per frame. The emulator's polyfill reports
  `false` and has no render-to-texture extension, so here it is the blit
  path. Nothing was changed: not resolving depth would hand the compositor
  no depth, which only a headset can show is harmless. The landing page's
  copy of the Session report now carries a GRAPHICS line saying which path
  the headset took (below).
- **Overdraw.** Every large surface is opaque: the crowd (one instanced
  opaque Lambert mesh), the stands, the court; the sky is drawn after the
  opaques (depth rejects it). The net is alpha-to-coverage (opaque pass, no
  blending). Blended: the comfort vignette (a ring over the periphery only,
  only while you move or turn, hidden otherwise), the fade (full screen,
  only during a spawn or a blink), the bounce marks (one instanced draw,
  hidden with nothing on the court), the hit flash (2 triangles, additive,
  a moment), the ball and player shadow quads, the scoreboard (4 triangles,
  far away), and the callout, menu, lesson and Hawk-Eye panels when they
  show. None is worth alpha-test + alpha-to-coverage: they are small, or
  soft-edged overlays a test would cut.
- **Looked at, not changed:** foveation is never 0 (0.5 at Quality, 1
  below); the framebuffer scale above 1 at Quality (the default tier of a
  first launch) is close to the panel's own density (2064 x 2208 per eye),
  and lowering it would lower the top tier's look; the governor's step
  lowers it for the next session. Texture sizes: the court (1024 x 2048)
  is magnified at your feet, the scoreboard (1024 x 512) is always
  minified (its levels 0-1 are rarely sampled) but small; nothing large
  is larger than it is seen. No GPU state changed this round, so the
  default-tier stills (three views: from your baseline, the scoreboard end,
  the stands) are **pixel-identical** to the round's start (0 of 576,000
  pixels differ in each, `still.mjs`; the same page against itself: 0).

## 6. The governor (`src/app/perfGovernor.js`, `src/main.js`, `src/app/sessionStats.js`, `src/ui/sessionReport.js`)

- **Within about 2 s.** Windows are now 1 s (were 2.5 s); two bad windows in
  a row (more than 10 % of frames over 1.5x the target) step down. A
  sustained miss steps 1-3 s after it starts wherever it starts relative
  to the windows (`test/perfGovernor.test.js`, new test); it was 5-7.5 s.
  A window needs 9 late frames at 90 Hz, so single hitches and a burst of
  8 late frames still never step (existing tests).
- **No popping mid-rally.** A step's refresh rate (90 -> 72 Hz) applies at
  once (the remedy: 13.9 ms a frame instead of 11.1, switched by the
  compositor); its stronger foveation, the visible part, waits until no
  ball is in play (`pendingFoveation`, applied in `xrPerfFrame`); the
  framebuffer scale and the venue detail change at the next session, as
  before. In the emulator the 'auto' governor stepped quality -> balanced,
  72 Hz, foveation 1.
- **Recovery** is unchanged and conservative: never up within a session;
  the next session starts at the lowest tier that held, and probes one tier
  higher only after a session of at least 3 minutes at that tier with under
  1 % late frames; a failed probe backs off for 3 sessions.
- **The first seconds cannot trip it:** the first 4 s of a session (was
  3 s) are not counted (the browser's entry fade; the warm-up has
  finished in 'sessionstart', before the first frame), nor anything during
  a fade and 1 s after it (the spawn), the menu, a hidden or blurred
  session and 1 s after it, or a gap over 0.5 s. A session's first 4 s at
  20 Hz followed by smooth frames never makes a bad window (new test).
- **Session diagnostics:** `frame.p95` (the 95th percentile of the XR
  frame's own CPU time: input, logic, presenter and the render call, from a
  0.25 ms histogram, no allocation) and `gfx.tier` (the tiers the session
  ran, 'Q', 'Q>B', ...). The FRAMES row reads
  `FRAMES  72 Hz · late 1 % · CPU 9 ms · Q>B` and the eye height moves to
  the end of the PADS row (FRAMES stays one menu line; without the keys,
  old snapshots read as before). Late frames with a CPU p95 well under the
  frame (13.9 / 11.1 ms) mean a GPU-bound headset; a CPU p95 at the frame
  means CPU-bound. The landing page's copy of the report adds a GRAPHICS
  line: the tiers, the rate asked for, and what three built (layer kind and
  size, MSAA samples and "on tile" or "blit", the layer's foveation, "depth
  out" when the compositor takes the depth).

## 7. Startup (`src/main.js`, `src/audio/audio.js`, `index.html`)

Where the time goes before Enter VR (dev server, 1x; the built page at 6x in
brackets): the module's own evaluation about 0.3 s (0.7-0.9 s), the venue
(`createWorld`) 0.3-0.5 s (2.2 s: the stands and their sun-visibility rays,
the sky's cloud texture, the court's textures), then Chromium rasterising
the venue's procedural 2D canvases, about 1 s (8 s at 6x: software canvas
here; a Quest rasterises accelerated canvases in the GPU process), the
players, rackets, hands and menus 0.13-0.3 s, and the first draw's wait for
the 23 programs to link (0.4-1.5 s here, in one long task). Audio
synthesis already ran in idle slices.

- **Progress:** the heavy steps now run one per task (top-level `await`
  between the venue, the players and the rest), with the page painted in
  between and "Getting the court ready… 5 / 55 / 80 %" in the Enter VR slot
  (`#vr-slot[data-loading]`), and a performance mark per step
  ('tvr:renderer', 'tvr:world', 'tvr:presenter', 'tvr:shaders').
- **Shaders without blocking where the browser can:** with
  `KHR_parallel_shader_compile` the startup warm-up uses `compileAsync`
  and the first draw waits for the links (at most 4 s) while the textures
  go up; without it (this machine's SwiftShader) it compiles as before,
  because delaying the first draw behind the uploads was measured to bring
  it no sooner. Not verified on a device (the extension is not here).
- **Sound synthesis never in a rally:** the idle slices take a budget from
  `idleBudget`: 6 ms on the 2D page, none while a ball is in play in a
  session, 2 ms between points.
- A measurement trap found on the way: the page's `stats.calls` (what tools
  take as "the first frame") was 1 before anything was drawn, from the
  Hawk-Eye target's warm-up render; it now stays 0 until the scene is
  drawn.

Built dist, Chromium 1280 x 700, alternating runs (load 3-6):

| | before | after |
|---|---|---|
| 1x Enter VR ready (4 runs) | 1.66-1.87 s, median 1.80 | 1.70-1.82 s, median 1.73 |
| 1x first frame | 2.99-3.23 s, median 3.19 | 3.17-3.53 s, median 3.27 |
| 6x Enter VR ready (2 runs) | 11.4, 16.2 s | 13.0, 13.1 s |
| 6x first frame | 13.9, 21.4 s | 16.6, 15.7 s |
| longest task before the first frame, 1x / 6x | 1.3-1.4 s / 3.1-5.8 s | 1.5-1.7 s / 8.1-8.2 s |

So on this machine startup is the same within the noise: the work is the
same, now in steps with a progress line. The longest task got longer here
because the canvases' rasterisation, which used to fall into the texture
uploads after the first frame, now comes at the first paint after the venue
step (software canvas on the main thread here; on a Quest it is GPU work).

Bundle (`vite build`, gzip -9): 1,316,143 B / 405,633 B before,
1,322,021 B / 407,766 B after (+5.9 kB, +2.1 kB gzip); today's whole tree,
every worker: 1,403,866 B / 433,167 B.

## Before / after: xr-emu `play` (round 6)

`5a6e73a` against it plus this pass's changes, `tools/xr-emu.mjs --only
play`, live-rally p50 / p99 in ms. The two ran one after the other with a
load of 6-10 (the "after" run had the full test suite beside it at 1x), so
the p99 columns are noise; the p50s are equal. The direct measures above
are the ones to judge by.

| | 1x before | 1x after | 4x before | 4x after | 6x before | 6x after |
|---|---|---|---|---|---|---|
| logic | 0.3 / 2.4 | 0.3 / 7.0 | 1.6 / 14.4 | 1.6 / 19.9 | 2.4 / 19.2 | 2.4 / 13.1 |
| input | 0.1 / 0.2 | 0.1 / 0.2 | 0.1 / 5.9 | 0.1 / 3.7 | 0.1 / 8.9 | 0.1 / 4.6 |
| game.step | 0.1 / 1.3 | 0.1 / 2.9 | 0.1 / 9.5 | 0.1 / 14.6 | 0.1 / 11.4 | 0.1 / 7.9 |
| presenter | 0.2 / 0.7 | 0.2 / 4.3 | 1.0 / 8.8 | 1.0 / 10.2 | 1.5 / 14.7 | 1.5 / 8.1 |
| render() | 0.7 / 10.5 | 1.1 / 12.0 | 5.4 / 24.6 | 6.5 / 25.9 | 8.0 / 30.6 | 6.4 / 24.0 |

Both runs played the same match (4 points, a 33-shot rally, 43 racket
hits, 5 serves, 52 haptic pulses: the game is unchanged), and both failed
the tool's "at least 7 points in 3 minutes" check: on Easy (the default
since round 5) the scripted player returns nearly everything. Another
worker has since set the scenario to Assisted; on today's whole tree it
passes (9 points), with every round-6 assertion. Draws 32 (24-36),
triangles 224k, 23 programs, 47.9 MB of scene textures in both.

## What only a headset can settle

The landing page shows the last session's report after Exit VR; the
owner can read these two lines out (or photograph them):

- `FRAMES  72 Hz · late 1 % · CPU 9 ms · Q>B`: the rate the session ran
  at, the share of frames that came late, the 95th-percentile CPU time of
  one frame, and the tiers it went through. Late frames with CPU well under
  the frame (11.1 ms at 90, 13.9 at 72) mean the GPU is the limit (then the
  next line matters); CPU at or over it means the logic or three's draw
  submission is.
- `GRAPHICS  Q>B · 72 Hz asked · projection 4032x2112 · MSAA 4 on tile ·
  fov 1 · depth out` (example): whether Quest Browser took the layers path,
  the real eye-buffer size at that tier's scale (so the recommended size
  this report assumed), whether the 4x MSAA resolves on the tile or through
  a blit (+272 MB and a full-screen resolve a frame at Quality), whether
  the compositor takes the depth, and the foveation the layer reports.

Still open until then: the GPU time per tier (an `ovrgpuprofiler` or
browser trace), whether a 90 -> 72 Hz switch mid-rally is visible, whether
the 4 s warm-up covers Quest Browser's entry, how long the venue's canvases
take to rasterise on the Quest's GPU, whether Quest Browser exposes
KHR_parallel_shader_compile (the non-blocking shader path is untested
here), and the garbage a native runtime makes per pose (the emulator's
halved; a native one allocates less per call, but still per call).

Files changed this pass: `src/app/viewerPoseShare.js` (new),
`src/player/xrInput.js`, `src/main.js`, `src/ui/scoreboard.js`,
`src/game/presenter.js` (2 lines), `src/ai/aiPlayer.js` (the slice share,
3 lines), `src/app/perfGovernor.js`, `src/app/sessionStats.js`,
`src/ui/sessionReport.js` (FRAMES / PADS rows), `src/audio/audio.js`
(idleBudget), `index.html` (one CSS rule), `tools/xr-emu.mjs`,
`test/perfGovernor.test.js`, `test/perfRound6.test.js` (new).
