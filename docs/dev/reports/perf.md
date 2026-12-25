# PERFORMANCE pass report (src/physics/*, src/ai/*, src/character/*, tools/bench.mjs)

A seeded match plays bit-identically before and after (the aiMatch stats table is byte-for-byte the same).
Re-measure with `node tools/bench.mjs [--points N] [--only step,match,body] [--pairs pro,legend,coop]`.

## How
- Each AI has a resumable Predictor: onBallHit flies only as far as needed at once (to the first bounce), update() flies 40
  intervals of 1/60 s per call. Shot solving runs as generators: a SolveJob flies at most 1,500 RK4 steps per update().
- Nothing random is deferred (the shared rng is drawn at the original moments), so slicing gives the same result bit for bit.
- Doubles crossing non-inlined calls go through typed-array scratch; Math.hypot (allocates in V8) replaced by src/physics/hypot.js.
- Public APIs unchanged (additions only).

## AI call cost (desktop Node, 60 points per pairing, 1/72 s) — median / p99.9 / max, calls over 0.6 ms
| | Before | After |
|---|---|---|
| pro update | 0.34 µs / 0.35 ms / 4.2 ms, 42 | 0.25 µs / 0.29 ms / 1.3 ms, 1 |
| pro onBallHit | 0.32 / 1.30 / 1.30 ms, 8 | 0.08 / 0.23 / 0.23 ms, 0 |
| coop update | p99.9 2.63 ms, max 18 ms, 4,195 | p99.9 0.41 ms, max 6.8 ms, 87 |
Remaining maxima are GC pauses.

## Garbage
| | Before | After |
|---|---|---|
| BallSim.step(1/72) alone | 861 B/step | 3.5 B |
| in-match step, no ball event | ~2.5 KB/frame | ≤ 16 B |
| AI update(), steady frames | 176–672 B | ~16–32 B |
| onBallHit (predict) | 370–500 KB | 0.6–3 KB |
| PlayerBody.update | 4.2–4.8 KB | 2.3–2.5 KB (idle ≈ 1.4 KB) |

## One visible difference
For a few frames after the stroke commits (−0.26 s) the swing direction/spin/power shown is provisional until the solve finishes
(p50 0 frames, p90 3 frames; ~6 for the cooperative partner). Outcomes are unaffected.

## Remaining hot spots
- Planning garbage ~1–3 KB per hit (generator objects, solver results, bounce events).
- Body: locomotion BaseLayer.update (~650 B), armIK/elbowPole/handFor (~400 B), trunkAt (~240 B).
- JIT warm-up: the first minutes of play run less optimised code that boxes more.

---

# Round 9: the frame on a Quest 3 (allocation, draws, audio, loading, governor)

Goal: 90 Hz on a Quest 3, 11.1 ms a frame, with no visible GC judder. Nothing
here was measured on a headset: absolute times below come from a shared
container with software GL and are only good for comparisons; counts (bytes
allocated, draw calls, nodes, links, uploads) are exact. Behaviour is
unchanged: the pinned fingerprints in `test/assist.test.js` and every other
test pass as they were (the audio tests' voice-pool assertions were updated
for the new voice rules, below).

## The budget for a Quest 3 frame (90 Hz, 11.1 ms)

| | budget | where it stands (see below) |
|---|---|---|
| XR input + game.step + presenter (main thread) | ≤ 3 ms | round 6: p50 ~0.4 ms at 1x on this desktop, ~2-3 ms at the Quest's 4-6x |
| three's render submission (CPU) | ≤ 4 ms | 32 stereo draws in a rally (was 36), ~0.08-0.12 ms each on Quest |
| GC | a young-generation scavenge (0.5-2 ms) at most every ~30 s | 1.7 KB/frame once optimised: ~150 KB/s at 90 Hz, a scavenge every ~1-2 min of a 16 MB young generation |
| GPU (both eyes, tile resolve) | ≤ 9 ms | not measurable here: the GRAPHICS / FRAMES lines of the session report on a headset |
| audio thread | (its own core) | 6 HRTF panners at most (was 16), one source node per sound |

## 1. Allocation per frame

### How it is measured (`tools/alloc-profile.mjs`, new)

`node tools/alloc-profile.mjs [--frames 30000] [--warm 3000] [--top 40] [--v8 "<flags>"] [--json out.json]`
runs a scripted Easy rally (RobotHuman vs the Beginner, seed 7, 1/72 s) through
exactly what `main.js`'s `xrFrame` calls each frame: `HumanShell.update`,
`TennisGame.step`, `Presenter.update` (bodies, ball, cues, captions, shadows,
footsteps, boards; a fake world and a fake 2D canvas) and the small per-frame
helpers (`SessionStats`, `PauseHold`, `OkButton`). The scripted player
(`RobotHuman`) stands in for XRInput and is not counted. Two readings:

- **bytes per frame** from V8's used-heap counter read before and after each
  part (re-run with `test/helpers/allocFlags.js`: a 64 MB young generation, so
  no scavenge falls inside the window, single-threaded so nothing is timing
  dependent; the counter is read through Node's v8 binding, which allocates
  nothing). Frames with the ball in play only.
- **who allocates**: V8's sampling heap profiler (64 B interval, collected
  objects included) over the same frames, charged to the deepest `src/`
  function on the stack and to the entry point (shell / step / presenter).

Two V8 settings, because the answer depends on the JIT:

- **"optimised"**: `--v8 "--invocation-count-for-turbofan=100 --minimum-invocations-after-ic-update=20"`.
  Functions go back to optimised code quickly after a deopt, so this shows
  what the code itself allocates once compiled: the sites a code change can
  remove.
- **"Node default"**: V8's own tiering. TurboFan needs **3000 calls** of a
  function (`--invocation-count-for-turbofan`) before it optimises it, and
  again after every deopt. A function called once or twice a frame therefore
  runs 20-40 s unoptimised after each deopt, and unoptimised code allocates
  a heap number for every double it computes. Node runs without Maglev, so
  between deopt and re-optimisation it runs baseline code; Chrome (Quest
  Browser) has Maglev in between, so the real figure lies between the two
  columns, nearer the first once a session has warmed up.

The round 8 audit's "~16 KB a frame" was this second reading over a short
window (the first minute of a session).

### What was found

1. **Fields that changed representation mid-session.** V8 stores a field as a
   Smi while it has only held integers; the first fraction it gets (0 → 0.37)
   deprecates the object's hidden class, and every optimised function that
   used it deopts ("wrong map") and starts its 3000 calls again. A scan of the
   live object graph's hidden classes every 2000 frames over 60 000 frames
   (`%DebugPrint` map addresses, scratch tool) found these, each firing a
   cascade of 10-40 deopts in the character and AI code: the body's racket
   twirl (`BaseLayer.twirlT`, `ctx.twirl / twirlLoose`, after 2.6 s standing
   still), the serve's dribble (`Dribble` fields), `StrokeLayer.compact`,
   `SkeletonSolver.pelvisVMax`, the AI's first slice (`_sliceBias`,
   `opts.sliceBias`), its serve routine (`_preUntil`, `_serveYaw`,
   `_yawGoal`), `_intent.sidespin`, `_pr.runFrac`, the ball's net-cord record
   (`BallSim._hit` gap / rate / speed / tau / nx..nz), the presenter's replay
   clip (`_clipDue`, `_ringT`, `_clipAt`, `clip.bounceT / bx / by / bz`).
   **Fix**: `src/core/shape.js` `seedDoubles(obj, keys)` stores 0.5 and puts
   the value back when the object is built (load time), so the field is a
   double from the start. No value changes, so no outcome can. After it the
   same scan finds no hidden-class change in 60 000 frames.
2. **Allocating calls in optimised code**: `Math.hypot` (V8's builtin
   allocates an array per call) in the racket's shadow (`racketShadowPose`,
   360 B/frame: now `physics/hypot.js`'s bit-identical `hypot2` / `hypot3`);
   Vector3 / Quaternion methods that take a number and were not inlined
   (`computeScrew`: `multiplyScalar`, `addScaledVector`, `divideScalar`,
   `set`, 88 B/frame: written out in the same order of operations, so the
   racket's sweep is bit-identical); the new shadow quads hand their strength
   through a typed array.
3. What is left in optimised code is the AI's shot solver: `shotSolver.js`
   runs as generators (`yield*` creates a generator object and an iterator
   result per call), about 0.7 KB a frame averaged over a rally, all of it in
   the frames after a hit while the opponent plans. Rewriting the solver as a
   state machine would remove it; it is not done here (a large change to the
   AI's bit-exact planning).

### Before / after (B per live frame; 30 000 frames after 3000 of warm-up)

| | optimised, before | optimised, after | Node default, before | Node default, after |
|---|---|---|---|---|
| **shell** (HumanShell: player locomotion, rig, toss, Auto-move) | 5 | 5 | 149 | 149 |
| **game.step** (physics, AI, referee, Easy, contact feel) | 1401 | 1231 | 3408 | 3324 |
| **presenter** (bodies, ball, shadows, cues, captions, boards) | 937 | 454 | 6580 | 4645 |
| **total** | **2343** | **1691** | **10137** | **8117** |
| median frame | 608 | 144 | 5968 | 3680 |

Per function (sampled, B per frame; "-" under 10 B):

| site | opt. before | opt. after | default before | default after |
|---|---|---|---|---|
| character/locomotion.js `BaseLayer.update` | 54 | 43 | 977 | 992 |
| strokes.js `solveContact` | 54 | 32 | 627 | 464 |
| strokes.js `trunkAt` | 10 | 10 | 299 | 303 |
| strokes.js `setupSwing` | 14 | 10 | 266 | 203 |
| playerBody.js `updateLook` | 28 | 13 | 431 | 217 |
| playerBody.js `update` | 61 | 43 | 276 | 101 |
| world/playerShadow.js `racketShadowPose` | 362 | - | 360 | - |
| racketPhysics.js `computeScrew` | 88 | - | (in callers) | - |
| player/locomotion.js `update` | - | - | 80 | 79 |
| contactFeel.js `_forecast` | - | - | 111 | 111 |
| ai/aiPlayer.js `update` | 45 | 21 | 278 | 277 |
| shotSolver.js `shoot` (+ `fwdAt`, `flySome`, ...) | 399 (+330) | 400 (+330) | 422 | 421 |
| ui/speedBoard.js `paint` (your shot's speed, at each hit) | 235 | 233 | 232 | 233 |

The speed board's 233 B is mostly the test's fake 2D canvas (a Proxy) and
belongs to `src/ui` (another engineer's): in a browser it is a canvas repaint
of two lines per hit. Round 8's presenter additions (`_humanShadows`,
footsteps, the score caption, the caption slot, `okButton`, `PauseHold`)
measure under 10 B a frame once optimised; `charShade` / `todUniforms` are
world-side (not in the Node run) and write uniforms in place.

**Verdict.** Game + shell + presenter allocate 1.7 KB a frame once optimised
(target ≤ 2 KB: met). The Node-default column is the JIT's warm-up and its
recovery after deopts; the remaining deopts are "insufficient type feedback"
and polymorphic "wrong map" deopts when a new kind of point starts (a serve
after a long rally, a reaction): new code paths and new object shapes reaching
optimised code, which no field seeding can prevent. The next step, if a
headset trace shows GC pauses in the first minutes: a JIT warm-up on the 2D
page (run a throwaway `PlayerBody` pair through every stroke, serve and
reaction in idle slices before the first session), so the character code is
optimised with all its shapes before the first serve.

## 2. Draw calls (the emulator, stereo, `assist=full`, the `play` scenario's match)

Measured with a scratch copy of `tools/xr-emu.mjs` with one extra scenario
that wraps `renderer.renderBufferDirect` (each draw's object name) and
`renderer.render` (the frame's `info.render.calls`, grouped by
`game.state`): two simulated minutes of the play scenario's match, the same
frames before and after.

| state | before: mean / min / max | after: mean / min / max |
|---|---|---|
| live | 36.2 / 30 / 42 (38: 459 frames, 40: 109, 42: 12 of 1759) | 32.2 / 26 / 38 (34: 460, 36: 109, 38: 12 of 1758) |
| toss | 32.8 / 28 / 36 | 28.9 / 26 / 32 |
| ready (between points) | 34.5 / 32 / 42 | 30.5 / 28 / 38 |
| pointOver | 35.9 / 34 / 36 | 31.9 / 30 / 32 |

A 42-draw frame (before) was a rally frame with everything at once: venue,
windscreens, court, net, crowd, sky, scoreboard, speed board, ball, ball
shadow, bounce marks, your racket, both hands, the far player and racket,
**the far player's blob, your blob, your racket's shadow**, the hit flash and
the comfort vignette (21 objects, x2 eyes). Between points the extra ones are
the callout, the ball's streak and the spawn fade.

The emulator's own `play` scenario (`tools/xr-emu.mjs --only play`, this
tree, 3 simulated minutes, 10 points): **32 draw calls (range 26-38)**, round 8:
36 (28-42); 29 shader programs, 0 linked during play; the only uploads in a
live rally the speed display's (38, all with the ball going away).

**Merged**: the three shadows on the court are one mesh now
(`src/world/playerShadow.js` `ShadowQuads`): three quads, one 128 x 128 atlas
(the racket's 64 x 128 alpha, the round blob and night's four-lobe cross,
each region on a 64-texel boundary with a clear border, so no mip mixes two
regions), each quad's strength in a vertex alpha. The presenter places the
old meshes as before (`castPlayerShadow`, `racketShadowPose`, the body's own
blob) and copies their corners in each frame without allocation; the far
body's own blob mesh is no longer drawn. Same textures, same black, same
blend; one program (MeshBasicMaterial + map + vertex alpha) compiled at load
with the others. -4 stereo draws in every frame a person plays.

Already in place and checked: the swing cue's ring is drawn by the ball's own
material (a uniform); the score caption, callouts, the room marker and the
drill objects are `visible = false` when idle (none appears in a rally
frame's list); the crowd is one draw.

**Links and uploads in play**: 0 shader programs linked while a ball was in
play, before and after (one link in the whole XR session, in `ready` at the
session's start); the only uploads ≥ 16 KB in `live` are the courtside speed
display's 256 x 96 (its allowed mid-rally case). The shadow atlas (64 KB) goes
up with the other textures at load (`warmGPU`).

## 3. Audio graph (`src/audio/audio.js`)

| | before | after |
|---|---|---|
| static graph (connected nodes) | 77 | 75 |
| HRTF PannerNodes | 16 (12 voices + 4 crowd stands) | **6** (the ball's voices) |
| equal-power panners | 1 (the chair) | 11 (6 step voices, 4 stands, the chair) |
| nodes created per sound | 2 (source + gain) | 1 (source; the gain comes from a pool) |
| GainNodes made over 10 simulated minutes (5756 sounds: rally, steps, reactions, calls) | 5756 (one per sound) | 7 (the pool: the most sounds at once) |
| murmur bed sources | 2 (4 after a stop + start within 2.5 s) | 2, always |

Voice rules: the pool is 12 chains (lowpass air absorption, panner, room
send). The first 6 are HRTF and belong to the ball (hit, bounce, net, wall,
the CPU's breath, the swing cue's click, the drill's chime); footsteps and the
clay slide take the other 6, equal-power, so a burst of steps can never take
an HRTF voice from the ball. Within each half a sound takes the free voice
that last played nearest it (else the one freed soonest), as before. The
crowd's four stands are equal-power panners (they were HRTF, equalised back to
equal-power's level on average by the HRTF EQ, so their level is unchanged;
the four signals stay independent, so the crowd stays wide). The ball's
sounds keep HRTF, its EQ, levels and travel times; a step's travel time is now
the whole distance / 343 (no HRTF latency to subtract), the same arrival time
as before. Finished sources disconnect themselves and their gain, and the gain
goes back to the pool; `stats.playing` counts sources still playing. The
murmur bed's two layers (forward and reversed, each at 1/√2: an equal-power
mix) are made once: 'stop' fades them out and leaves them looping silently,
'ambient' fades the same two back in. `setListener` (every frame) creates
nothing. Proven by `test/perfRound9.test.js` (a running fake AudioContext,
10 minutes of rally sounds, steps, reactions, calls and bed stop / starts).

## 4. Loading

`npm run build`: one 1,582 KB chunk (505 KB gzip) and a 53 KB page. Measured
in headless Chromium (5-6 alternating loads each, 20 Mbit/s, 40 ms RTT, 4x CPU
throttle, no cache): the first boot step (`tvr:renderer`, the module running)
at 1254 ms median with one chunk and 1260 ms with three.js split out: no
difference on a first visit (the same bytes, and the page's own HTML is
interactive at once either way). Done anyway, because it is three lines and
safe with `base: './'`: `vite.config.js` puts three.js in its own chunk
(`three-*.js`, 587 KB / 148 KB gzip; the game 995 KB / 358 KB gzip; Vite adds
the `<link rel="modulepreload">` itself). The chunk warning is gone, and
three's chunk keeps its hash across deploys, so a returning player downloads
358 KB instead of 505 after each update. Dynamic imports of the tournament /
ceremony / drill pieces were not tried (not worth the risk: `main.js` builds
them at load).

## 5. Governor (`src/app/perfGovernor.js`)

(Superseded in part by "Polish pass 2: frame rate" below: the first answer to
missed frames is now the viewport scale, and the tiers' numbers changed.)

Re-read against the final feature set: tiers only step down within a session
(two bad 1 s windows in a row), never up; a short burst (a GC, a point's end)
cannot make two bad windows. New: `TIER_FX` / `tierFx(id)`, the extras by
tier: Performance drops your racket's shadow (a transparent quad's fill under
the swing) and draws half the champion's confetti (the confetti's pieces are
random and in order, so a draw range is a sparser fall). `main.js` hands the
tier's fx to `Presenter.setTierFx` at a session's start, at a step and at a
Graphics change; the presenter applies it between points only. The footsteps
(equal-power voices) and the cue's ring (in the ball's draw) cost too little
to switch. Tests: `test/perfRound9.test.js` (the fx table; sustained misses
step 0 → 1 → 2 one at a time and stay; a 12-frame burst every 2.2 s makes 129
bad windows in 5 minutes and never a step; the presenter applies fx between
points only).

## Files

`tools/alloc-profile.mjs` (new), `src/core/shape.js` (new),
`src/character/locomotion.js`, `strokes.js`, `skeleton.js`,
`src/ai/aiPlayer.js`, `src/physics/ballSim.js`, `src/game/review.js`,
`src/racket/racketPhysics.js` (seeds and boxing), `src/world/playerShadow.js`
(ShadowQuads), `src/game/presenter.js` (the shadow quads, `setTierFx`, seeds:
local edits), `src/main.js` (three `setTierFx` calls), `src/audio/audio.js`,
`src/app/perfGovernor.js`, `vite.config.js`, `test/perfRound9.test.js` (new),
`test/audio.test.js` (the voice-pool assertions follow the new rules).


---

# Polish pass 2: frame rate

Nothing here was measured on a headset. The browser available draws with
software GL on a shared 4-core machine, so no absolute time below says
anything about a Quest. What is valid: counts (pixels, fragments, draws,
links, bytes), the relative cost of one material against another or of one
version against another, and ratios of JavaScript time on this machine. No
frame rate is claimed.

An eye is taken as 1680 x 1760 px at framebuffer scale 1.0 (2.96 M px). That
is an assumption: the LAYER line of the Session report says what a real
headset gives.

## 1. Pixel cost (`tools/gpu-cost.mjs`, new)

**How.** The game's own page runs a seeded rally with its animation frames
stepped by the tool, and is held at a live ball (game time 14.278 s). The
scene is drawn from an eye with a Quest-like field of view with the programs a
session uses, and each draw is measured in the frame's own order:

- *fragments*: how many pass the depth test as it stood when the draw came, by
  a counting variant of the draw's own program (exact);
- *cost per fragment*: the CPU time software GL's threads spend on the draw at
  full size against half size, divided by that of a plain unlit textured quad
  timed next to it. "1" is one unlit textured pixel;
- *share*: fragments x cost over the frame's sum.

Not in it: MSAA's edge pixels, helper pixels of small triangles, binning,
tile load and resolve, foveation. A GPU weighs texture fetches and arithmetic
differently from a CPU, so read it as "where the work is" and "before against
after". Fragment counts are the solid half; cost per fragment is the
estimate.

**Repeatability.** Three runs of the baseline view in one go: the frame's
total spreads 3.5 %, its three largest materials 3-12 %. Between separate
invocations, with other work on the machine, the total moved by up to 11 % for
the same code: compare versions only side by side (the A/B below).

**What changed.** All of it in the shaders and the order of draws; the image is
the same (below).

- *Order* (`world.js` render orders, `builder.js` depth keys): windscreens,
  court, net, crowd, venue, sky last; the venue's own triangles sorted near to
  far. Fragments an eye 1.18x -> 1.07x its pixels at the baseline, venue 852 k
  -> 452 k.
- *Court* (`court.js`): anisotropy 8 -> 4 on the court map, 8 -> 2 on the
  detail, 4 -> 1 on the shade map; two detail layers from an isotropic copy with
  a sharper mip bias; layers skipped where the distance has faded them out;
  derivatives and the scuff zone computed once.
- *Sky*: a cloud is lit only where there is cloud. *Windscreens*: the logo atlas
  is read only where a logo is.

The baseline, M unlit pixels an eye, measured as A, B, A, B, A, B in one sitting, the
number to quote: **29.3, 29.4, 28.8 before; 20.7, 20.8, 21.7 after: -28 %**
(-25 to -30 %).

The other views, M unlit pixels an eye, one run each, before and after within six
minutes of each other (so good to about 10 %):

| view | before | after | |
|---|---|---|---|
| at the net | 28.4 | 20.9 | -27 % |
| looking at the side stand | 26.3 | 18.2 | -31 % |
| looking at your feet | 30.6 | 26.6 | -13 % |
| baseline, hard, night | 35.4 | 25.0 | -29 % |
| baseline, clay, golden hour | 30.3 | 20.6 | -32 % |
| baseline, grass, day | 28.8 | 22.2 | -23 % |

Baseline by material after: court 55-64 %, venue 13-16 %, sky 12-15 %, your
racket 4-5 %, windscreens 4 %, crowd 2-4 %, the rest under 1 %.

**The image.** The same frames as 4x MSAA PNGs, before against after: at most
0.031 % of the pixels differ by more than 2/255 in any case (at your feet the
largest difference of any pixel is 2). Enlarged crops side by side were looked
at: no visible difference.

**Your hand** (blended since the character pass, so the forearm fades out).
With the hand held 0.4 m from the eyes and looked at (`--cases hands:hard:day`):
65 k px an eye (2.2 %) at 4.7 unlit pixels each, 1.0 % of the frame. The depth
test still removes what is behind the racket (74 k px without the racket, 65 k
with it). Drawn opaque and early it would also hide 34 k px of court and 14 k
of ring behind it: blending costs about 1.2 % of the frame there and nothing in
the baseline view. Left as it is.

## 2. Viewport scaling: the first answer to missed frames

`src/app/viewScale.js`, `PerfGovernor` (`VIEW_SCALE`), wired in `main.js`.

WebXR lets a session draw into a smaller part of the same eye buffer from one
frame to the next (`XRView.requestViewportScale`; the compositor reads the same
rectangle): no new layer, no allocation, no program. By the source,
Chromium applies the request in `XRWebGLBinding.getViewSubImage`, which is what
three uses. three never asks but reads the viewport every frame, so the request
is made the moment three gets the pose.

- Two bad seconds in a row: 1 -> 0.9 (81 % of the pixels), then 0.8 (64 %). A
  step down waits for the point's end, at most 3 s. Only then does a tier step.
- Back up after 60 clean seconds (at most 2 % late), between points. The wait
  doubles with every step down, and again when a raise did not hold, so the
  picture cannot go back and forth.
- When the frame's own JavaScript averages over 80 % of the frame budget a
  smaller picture would not help: the tier steps at once.
- A browser may leave it out or ignore it. What came out is checked: a request
  the viewports have not followed after 6 frames counts as "not available", the
  governor steps tiers as before and the LAYER line says `no view scaling`.

Verified in the emulator (`node tools/xr-emu.mjs --only viewscale`, whose
viewports follow the request): 352x374 -> 316x336 -> 281x299 an eye, both eyes
equal, the same eye buffer, the tier unchanged, back to full, no program
linked; the pictures at 0.8 and 1 were looked at. The fallback is what the
`play` scenario runs (its emulated headset ignores the request). `?viewscale=0.8`
holds a scale by hand.

## 3. Tier defaults

Pixels a second, both eyes, at the assumed 1680 x 1760 (5.91 M px a frame):

| tier | Hz | framebuffer | foveation | MSAA | M px/s | why |
|---|---|---|---|---|---|---|
| Balanced (first launch) | 72 | 1.1 | 1 | 4x | 515 | the owner's first session is judged on being steady |
| Quality, at first | 90 | 1.0 | 1 | 4x | 532 | within 3 % of Balanced: a faster screen, not more pixels |
| Quality, 1 clean session | 90 | 1.1 | 0.75 | 4x | 644 | +21 % |
| Quality, 2 clean sessions | 90 | 1.2 | 0.5 | 4x | 766 | what Quality used to ask for at once |
| Performance | 72 | 1.0 | 1 | 2x | 426 | -17 % against Balanced, half the MSAA samples to store and resolve |

A clean session is 3 minutes at Quality with under 1 % late frames and the
viewport never lowered; one that stepped or shrank loses a level
(`recordQuality`). A Quality picked by hand follows the same levels. With the
viewport at 0.8 every number above falls to 64 % of itself.

A smaller crowd at Performance was considered and not done: the crowd is 1-4 %
of the pixel cost, and that tier's venue already draws the cheaper figures.

## 4. Allocation and the first minutes (`src/app/jitWarm.js`, `tools/session-cost.mjs`, new)

The old "~8 KB a frame" was default tiering's average over a session's start:
code that has not been optimised yet boxes its numbers, and objects whose
fields change kind (integer to fraction) or arrive late throw optimised code
away. Two changes:

- *Shapes*: `settleShapes` and seeded fields (`src/core/shape.js`, the
  presenter, shell, game, ball, AI): hidden-class changes in a cold session
  about 150 -> 14.
- *Warm-up*: on the landing page of a headset browser, a throwaway match (its
  own game, shell and body; no sound, no storage) plays 5700 frames in slices of
  about 6 ms between the page's frames, and stops when a session starts. Tests
  check that the real game plays the same with and without it. `?nowarm` skips it.

The headset's frame of logic (input, `game.step`, presenter; no drawing) in
Chromium, 120 s of play from the first frame, seed 7. The same seed plays the
same frames in every run, so a frame's *least* time over the runs is what the
code needs, without what else the machine was doing (4 runs at 1x, 3 at 4x, on
a busy machine; the plain percentiles are all runs together). 4x is Chromium's
CPU throttling, which stops and starts the thread in slices: its p95 and above
are coarse.

| ball in play | KB a frame | p50 / p95 / p99 ms | least: p50 / p95 / p99 / max ms |
|---|---|---|---|
| 1x, no warm-up | 6.7 | 0.10 / 0.50 / 0.90 | 0.10 / 0.40 / 0.60 / 3.9 |
| 1x, after it | 3.3 | 0.20 / 0.50 / 1.00 | 0.10 / 0.40 / 0.70 / 1.6 |
| 4x, no warm-up | 6.2 | 0.60 / 3.30 / 7.70 | 0.10 / 1.10 / 2.70 / 15.4 |
| 4x, after it | 3.2 | 0.50 / 3.00 / 7.50 | 0.10 / 1.10 / 2.40 / 9.2 |

KB a frame by age of the session, no warm-up -> after it: 0-15 s 33 -> 12;
15-30 s 12.5 -> 4.8; 30-60 s 3.9 -> 2.2; after a minute 2.8 -> 2.2. (Both columns
have the seeded constructors; `settleShapes` is part of the warm-up column.) The
percentiles do not move: the warm-up halves the garbage and shortens the first
heavy frames (your first serve's contact 3.9 -> 1.6 ms).

The opponent's shot solver was already spread over frames (1500 integration
steps an update): at 1x no frame of the game's logic needs 2 ms after the
warm-up, so its slice was left alone. The heaviest frames left are contacts of
yours (the assisted shot has to be solved in that frame): 1 ms at 1x, 4-8 at 4x.

A second presenter was tried in the warm-up and dropped: building one costs
144-220 ms in one piece and 9 MB.

## 5. Hitches

Looked for in two ways: a scripted match in the emulator (`--only play`: 5406
frames, 3 simulated minutes, stereo), and the seeded runs above.

- **Programs linked in the session's play: 0.** Uploads of 16 KB or more while
  a ball was in play: **0**. Draws in a rally 34 median, 42 at most; 375 k
  triangles, 30 programs, 52.6 MB of textures.
- *Speed display* (`src/ui/speedBoard.js`): its new readout was one 98 KB upload
  in a rally; now eight bands of 12 KB, one a frame.
- *Sound banks* (`src/audio/synthWorker.js`, new): the crowd's, steps' and
  stings' samples were synthesised on the page's thread between points when a
  session started before they were done. The slices asked for 2 ms but single
  steps took 10-34 ms here (murmur 34, rhythmic clapping 29, whoops 15). They
  are made in a worker now, byte for byte the same samples; the page only makes
  each into an audio buffer (one a slice, never in a rally: mostly under 3 ms here, the clapping's
  was 40 with its die-away measured on the page). Without workers, or if it
  fails, the old way.
- *Scoreboard*: bands of 16-64 rows, only between points (as before).
- *Captions* go up between points (400 KB); the match summary's card (5.8 MB)
  once, after match point.
- *Slow frames of logic.* The emulated match lists 282 of 6159 frames over
  twice the median and 2 ms. That machine ran four people's work: in the seeded
  runs, where a frame counts only if it is slow every time, none of 8185 live
  frames is, after the warm-up (one of 8640 in all: the first frame, 2.5 ms).
  Those are the frames to look at again on a headset.

## 6. The Session report

The GRAPHICS line now reads: rate, average fps, share on time, the worst 1 %,
the longest hitch, the tier and the part of the eye buffer drawn with
when each changed, and `keeps up`, `CPU-limited` or `GPU-limited` (a late
frame whose own JavaScript took over 80 % of the budget is the CPU's). The
LAYER line under it is what the browser built. The code's format is unchanged.

## 7. What only a headset can settle

- The frame rate, at any tier.
- Whether Quest Browser applies the viewport scale (LAYER: `no view scaling`),
  how 0.8 looks through the lenses, and whether fixed foveation stays centred
  on the smaller picture.
- How much of the draw order's gain is new there: Adreno rejects some hidden
  pixels by itself. The shader savings do not depend on that.
- The eye buffer's real size, and with it every M px/s above.
- Whether 2x MSAA is acceptable on the net and the lines at Performance.

## Files

New: `tools/gpu-cost.mjs`, `tools/session-cost.mjs`, `tools/session-cost-page.js`,
`src/app/viewScale.js`, `src/app/jitWarm.js`, `src/audio/synthWorker.js`,
`test/polishPerf.test.js`. Changed: `src/app/perfGovernor.js`, `sessionStats.js`,
`viewerPoseShare.js`, `src/main.js`, `src/core/shape.js`, `src/world/court.js`,
`sky.js`, `stadium.js`, `builder.js`, `world.js`, `src/ui/sessionReport.js`,
`speedBoard.js`, `src/audio/audio.js`, field seeds in `src/ai/aiPlayer.js`,
`src/game/game.js`, `humanShell.js`, `presenter.js`, `src/physics/ballSim.js`,
`src/character/locomotion.js`; `tools/xr-emu.mjs` (`viewscale`),
`tools/alloc-profile.mjs` (`--jit-warm`).

# Perf pass 3: the ground's shader, a governor that tests its guess, a light path

Same rules as above: nothing here was measured on a headset, no frame rate is
claimed. "Cost" is `tools/gpu-cost.mjs`: GPU-process time of software GL in units
of one unlit textured pixel. That renderer charges texture fetches and hardly any
arithmetic, a mobile GPU charges both, so the instruction counts are given beside it.

## 1. The ground (`src/world/court.js`)

It was 60 % of the pixel cost. Now two short programs, both compiled at the warm-up:

| | before | full | light |
|---|---|---|---|
| arithmetic instructions / textures | 752 / 6 | 253 / 4 | 209 / 3 |
| hard, day, from the baseline: ground, a pixel | 9.11 | 6.48 (-29 %) | 5.65 (-38 %) |
| ... the whole eye, M units | 20.7 | 17.1 (-18 %) | 15.6 (-25 %) |
| hard, day, at your feet: ground, a pixel | 8.67 | 5.78 (-33 %) | 4.90 (-43 %) |
| ... the whole eye | 27.3 | 18.9 (-31 %) | 16.2 (-41 %) |
| hard, night, baseline: ground / eye (one run) | 11.5 / 24.2 | 6.0 / 16.1 | 5.5 / 15.7 |
| clay, golden, baseline: ground / eye (one run) | 8.7 / 20.4 | 6.2 / 16.4 | 5.6 / 15.5 |

Medians of three rounds, the versions taken in turn (spread of a version: up to 10 %).

- Into the painted map: the medium noise, the squeegee's streaks, the sun-side gradient, the wear (alpha).
- One grain tile for the two (512 x 512, one channel), faded out within 5-10 texels a pixel (light: half that).
- The rubber marks: a painted 6 x 3 m tile, fewer and wider, in place of shader noise.
- Low frequencies (night pool, run-off, bank reflections, worn zones) in the vertex shader, on a 0.45 m grid.
- The same grid flags cells near a line; elsewhere the line arithmetic is skipped. The lines are analytic with a
  footprint of at least 4 mm; the change of colour at the court's edge lies under the middle of the line, so no
  sliver of the other colour shows beside it.

The grid is 6,724 triangles and 3,486 vertices, on every tier. A coarser one was looked at for Performance:
from the baseline the cells that evaluate lines hold 34 % of the ground's pixels at 0.45 m, 49 % at 0.6 m and
72 % at 0.9 m (at your feet 36, 55, 67 %; computed by projection). 0.9 m would save about 2,600 vertices and cost the
line arithmetic on about 500,000 more pixels an eye. The fine grid stays.

Textures: +1.0 MB (the rubber marks 1.33 MB and one grain tile of 0.33 MB, less the noise and
grain tiles they replace) and one program (`tennis-ground-v8-light`), counted against a copy from before this pass.
Baking takes longer once per surface: `createCourt` 60-160 ms before, about 190-300 ms now on this (loaded)
desktop. It happens while the page loads or behind the fade of a court change, never in play.

## 2. The governor tests whether pixels are the problem (`src/app/perfGovernor.js`)

It assumed so. A session with 15 ms frames whatever is drawn went to 0.9, 0.8, Performance, and stayed there, blurred,
100 % late, reported as GPU-limited. Now, when the two scale steps together remove less than 20 % of the late frames
(`PIXEL_TEST.cut`): back to full size at once, `not pixel-limited` in the report, and the other answers: the tier while
it has a refresh rate to give (90 -> 72 Hz), the light path, the tiers left. When the last tier is late too the scale gets
one more try. Simulated (constant 15 ms): 0.9, 0.8, full size and the light path at 12 s, at rest by 24 s, full size.
A load that does shrink with the pixels still ends at the scale that holds it.

## 3. The light path (`src/app/lightPath.js`)

What a running session can stop spending, with nothing linked, uploaded or allocated:

- level 1: the ground's light program, the front rows as the far crowd's figure, the Performance tier's small effects.
  Counted in the page: 187,207 -> 146,547 triangles (mono), 16 draws both ways, 0 links, 0 uploads.
- level 2 (the frame's own JavaScript is late, or pixels were not it): also the far body and the officials every other
  frame (every frame while that body plays a stroke or holds the ball) and the opponent's planning in half slices, which
  gives the same match (test/aiMatch.test.js).
- Never: the ball, your racket and hands, contact, the simulation's step.
- Taken back after a clean spell between points; the wait doubles every time, as for the scale. A session that needed it
  does not try a higher tier next time.
- The crowd's animation was not halved: it is a clock the vertex shader reads; at half rate it would cost the same and stutter.

## 4. The point's end

The frame a point ended did its events, sounds and score, painted the scoreboard and copied the first strip of it. Now a frame
does one of: a caption's paint, a part of the board (rows, then the strip), one band's upload, and none of them when it has
events. The speed display's 1,536 background dots are drawn once (they were redrawn in mid-rally with every readout).

| that frame (30 point ends, 5 runs of one match, desktop) | before | after |
|---|---|---|
| median | 4.3 ms | 1.2-1.4 ms |
| 90 % | 7.0 ms | 2.9-3.9 ms |

The rest is spread over the next 12 frames, between points; the worst of those is the one that copies the first band after a
paint (median 2.6 ms: the canvas is rasterised then). The machine was shared: single maxima (8-12 ms) moved from run to run and are not compared.
Slow frames left in play are first runs of a function; taking the least of five runs (before the change above), one frame of 14,000 was over 1.5 ms after the first 5 s.

## 5. Garbage in the first 15 s

12.3 -> 9.2 KB a live frame (three runs each, `tools/session-cost.mjs`, after the warm-up): the swing cue's and the racket shadow's
arithmetic now run in the JIT warm-up. Later seconds are unchanged (7.4, then 4.4 KB). What is left is spread thin.

## 6. Checked by

`test/perfPass3.test.js` (governor rules, light path there and back, half rate, the scoreboard in parts, the grid, the bake, the
shaders' textures), `test/polishPerf.test.js`, and `tools/shoot.mjs --only graphics`, which follows the governor's whole order at
36 Hz and back at 72 Hz. Pictures before and after were compared for the three surfaces at the three times of day from the
baseline, at your feet and at the net.

Only a headset can say what the ground costs there, and whether the grain reads well through the lenses.

# Perf pass 4: a steady small stutter, one fetch fewer on the ground, the slow frames of play

Same rules: no headset, no frame rate claimed.

## 1. The governor's slow test (`SLOW` in `src/app/perfGovernor.js`)

A GPU 2-8 % over budget gave 2-8 % late frames for as long as you played: under the 10 % of a bad window. Now 14 s that are over
3.7 % late, or 28 s over 3 %, with late frames in at least 70 % of the seconds, bring one step, by the same order of answers and
the same growing waits. A window counts for 10 % at most, and the first 4 s, the menu and loading not at all. Here 0.9 must
remove half of the late frames, or pixels were not it. The fast test also ignores one stall that straddles two windows (it took it for two bad seconds).

Simulated (`stutter()` in `test/perfPass3.test.js`: late work carries over to the next frame), 10 minutes, medians of 40-60 seeds:

| load | late before | late after | first answer after |
|---|---|---|---|
| GPU 2 % over | 2.0 % | 2.0 % | none (under the threshold) |
| GPU 3 % over | 3.0 % | 1.0 % | 72 s (72 Hz), 92 s (90 Hz) |
| GPU 4 / 6 / 8 % over | 4 / 6 / 8 % | 0.3 / 0.5 / 0.6 % | 18 s |
| JavaScript 4 % over | 4.1 % | 0.3 % | 18 s |
| 4 % over, not the pixels | 4.0 % | 0.4 % | 18 s; full size again at about 50 s |

One try upwards for each growing wait (3 steps down and 2 up in 10 minutes). Healthy sessions, 200 seeds each at 72 and 90 Hz: no step
with 0.5-1.5 % random misses, clumps of 5 every 8 s or a 0.4 s stall every 20 s; with 2 % random misses 11 of 200 at 72 Hz took one step to 0.9.

The Session report gives its frame-rate advice from 3 % late too (it was 10 %).

## 2. The ground's shadow map (`shadeGrid` in `src/world/court.js`)

The map is flat over most of the court. Its values now sit on the ground's 0.45 m grid; a cell where they give every texel within
2 of 255 is drawn from them, the others (edges of shadows, feet of the walls, the net, under people and furniture) fetch it.
Counted in the page: 3 % of the ground's pixels still fetch from the baseline, 1 % at your feet, 13 % beside the stand.

| software GL, medians, versions in turn | ground, a pixel | the eye |
|---|---|---|
| hard, day, baseline (4 rounds) | 6.12 -> 5.26 (-14 %) | -8 % |
| hard, night, baseline (4) | 6.26 -> 5.15 (-18 %) | -9 % |
| clay, golden, baseline (4) | 6.38 -> 4.97 (-22 %) | -12 % |
| hard, day, at your feet (4) | 5.59 -> 4.40 (-21 %) | -19 % |
| the light program (2) | -9 to -25 % | -1 to -22 % |

Pictures: 36 pairs (three surfaces, three times of day; baseline, feet, a line, the stand's shadow): no pixel differs by more than 3 of 255.
Same instructions and sampler count: the gain is the fetch not made, which a branch on a mobile GPU may give back in part. `createCourt` takes
20-40 ms longer, while loading.

Left alone: grain and marks in one texture (tiles of 0.77 m and 6 x 3 m; the marks are only fetched in the worn zones), the gloss at the vertices (about 4 %).

## 3. The slow frames of play

A seeded match on this shared desktop at 4x slowdown (90 s, 4 identical runs, the least of the four for each frame, so that what the machine did in between
drops out): median 0.2, p99 2.5, worst 8.6 ms (6.6 in play). The frames of play over 4 ms are nearly all your own contact: the assist's aim (1.2-3.1 ms),
the sound and spark events (0.1-1.7), the opponent's first look at your ball (0.4-1.2). A single run's worst, 12-30 ms, is another frame and another function each time,
0.2-7 ms in the other runs: the machine, the compiler or the collector, not a computation to move.

# Perf pass 5: your own hit, the sky, the ground's arithmetic, the warm-up

Same rules: no headset, no frame rate claimed. "Before" is a frozen copy of the tree at the start of the round, "after" that copy with
only this pass's changes, run in turn on the same machine.

## 1. Your own hit

The opponent's first look at your ball (its flight to the bounce, the judgement, the plan) waits 2-3 frames when a person plays
(`src/ai/aiPlayer.js` `spread`), from the state at the hit; between two computer players it does not wait. The assist remembers the
solves of one contact (`assist.js` `solveLow`), and its coarse solver starts its scan just under the drag-free answer
(`shotSolver.js`). The flight step is written out in locals (`flight.js`, about 10 % faster).

Node, 120 s seeded matches, shell and game, least of 7 passes, each version twice, ms (range of the two):

| | your hit p50 | p90 | your serve p50 | opponent's hit p50 | 2nd frame after your hit |
|---|---|---|---|---|---|
| Easy, Club | 0.43-0.44 -> 0.12-0.13 | 0.50-0.53 -> 0.20-0.21 | 0.53-0.56 -> 0.25-0.27 | 0.11 -> 0.03 | 0.04 -> 0.09 |
| Assisted, Pro | 0.48-0.49 -> 0.14-0.19 | 0.51-0.53 -> 0.16-0.22 | 0.38 -> 0.13-0.17 | 0.11 -> 0.03-0.04 | 0.00 -> 0.09-0.11 |
| Easy, Beginner | 0.46-0.47 -> 0.14-0.16 | 0.65-0.66 -> 0.29-0.30 | 0.55-0.57 -> 0.26 | 0.12 -> 0.03 | 0.05 -> 0.09 |

The same matches: events and the opponent's poses have the same hashes before and after in all three. 20,000 random shots: none differs.
Chromium at 4x slowdown, 60 s, the least of 4 runs a frame: live frames over 2 ms 21 -> 7 of 2421, p99 1.9 -> 1.4 ms; hits among the 14
slowest frames 8 -> 5, four of them serves.

## 2. The sky (`src/world/sky.js`)

Three fetches and a dozen `pow` / `exp` a pixel, for a nearly still picture. Now one drifting tile (768 texels, 3.1 MB; no upload when the
time of day changes): the clouds' two octaves, and how each session's sun lights them. The gradient, the haze and the wide glow come
from the dome's vertices (rings close together at the horizon); the disc is worked out near the sun only, the stars only at night.

| software GL, a pixel, 2-3 rounds in turn | before | after |
|---|---|---|
| hard, day | 3.28-3.45 | 2.09-2.14 |
| hard, night | 3.27-3.44 | 2.21-2.54 |
| clay, golden | 3.29-3.46 | 2.17-2.18 |
| beside the stand, day | 3.73-3.83 | 2.36-2.38 |

About -35 %; its share of the eye 15-18 % -> 11-12 %. Operations run by a clouded day pixel (counted from the source): 144 -> 39.
The clouds' edges have another shape (the fine octave had to tile); colours, sun, haze and stars are the same.

## 3. The ground (`src/world/court.js`): fewer operations, not shown to be cheaper

The satin lobe, its rise at a low look and the back-scatter come from the grid's vertices; the gloss, tighter than a cell, is still worked
out per pixel, only on hard and only where it shows. Lines are looked for in the cells within 0.22 x 0.3 m of one, not in every
neighbour of such a cell.

Operations run by a plain day pixel: hard 103 -> 51 (77 where the gloss shows), clay and grass 77 -> 51; the same two fetches, the same
number of interpolated values. **The software-GL cost did not move**: within 2 % of the old program in one page, at the baseline and at
your feet. That renderer charges the map (a third of the ground), the grain (15 %) and even branches not taken. A mobile GPU
charges `pow` and `inversesqrt` more, so it should gain; only a headset can say.

Pictures (three surfaces, three times of day, four views; the light program in five): the ground differs by at most 3 of 255 but for a few
pixels in a million on the lines' edges (12 at most).

## 4. Garbage and the warm-up (`src/app/jitWarm.js`)

Most of the garbage left was code V8 had thrown away: the first wide, low or late contact of a session took a branch the compiled code did
not have, and that function then ran uncompiled, every number an object. The warm-up now begins with a tour of what is rare (each
stroke in five places, each reaction, a slide, the serve's routine, balls into the net and the fence), then two short stretches against Pro and
Legend. Compiled functions thrown away in the first 120 s of a session: 33 -> 12.

| Chromium, KB a frame, mean / p50 (two runs each, equal) | before | after |
|---|---|---|
| 0-15 s | 11.6-11.8 / 7.5-7.7 | 10.1 / 7.9-8.0 |
| 15-30 s | 5.9 / 4.2 | 4.5-4.6 / 3.2 |
| 30-60 s | 5.3 / 3.4 | 4.0 / 3.0 |
| 60-120 s | 4.4 / 3.0-3.1 | 2.7 / 1.7 |

`solveContact` and the locomotion update, the two largest sources, no longer show. The warm-up does about 10 % more work.

The warm-up's parts are made one a turn. Its long first slice is `new PlayerBody`, which builds a mesh. `JitWarm` hands it a drawn body's
mesh data (`made`); the two lines this needs in `src/character/playerBody.js` are in. With them the longest slice at 4x slowdown went from 324-848 ms to
32-114.

## 5. Counts

Emulator, stereo, one minute of a match, before -> after: 36 draws (30-40) both; triangles at most 396.2 k -> 396.8 k; 31 programs; textures 56 -> 57.6 MB;
programs linked in play 0; uploads of 16 KB or more while a ball was in play 0. Triangles are within 1 % of the 400 k limit.

Only a headset can say: what the ground's and the sky's pixels cost there, whether the frame after a hit is ever late, and how often the collector stops
the game.

Checked by `test/perfPass5.test.js`, `perfPass3.test.js`, `polishPerf.test.js`.

# Perf pass 6: what you cannot see, the far end, the light path's second level

Same rules: no headset, no frame rate claimed. "Before" is a frozen copy of the tree at the start of the round. Counts are exact for
their pose; software GL times are only compared within one page or in turn.

## 1. Triangles

- **Zones** (`src/world/zones.js`): the crowd and the stand behind you are meshes with a box each, tested against the view in
  `scene.onBeforeRender` (**correction, pass 7**: this said "in a session: both eyes' union". It was the left eye's view only, and the
  right eye missed people at its outer edge until pass 7). The answer goes through three's own culling, so the warm-up (which turns
  that off) still draws everything once. A box, because a sphere round a 30 m stand reaches over your own place.
- **The far end** (401 people, about 30 m off): a 34-triangle figure instead of 76: the lite torso, head and legs with the full
  figure's sleeves and forearms. The Performance tier's 30-triangle one was tried first: whole arms in the sleeve's colour, no bare
  forearms, visible at 4x. What still differs: the undersides of cap brims.
- **The far player** (`src/app/farDetail.js`): a second index over the same vertices (cells of 20 mm; a pixel is 17 mm there), 14,136 ->
  9,149 triangles, picked by the draw range from 16 m, by projected size (the broadcast camera's long lens keeps all of it).
  51 pixels of the view change by more than 8 of 255.

| one eye, headless page, hard, day | before | now | now, light 1 | light 2 | (before, light 1 and 2) |
|---|---|---|---|---|---|
| baseline, ahead | 203,048 / 16 draws | 153,417 / 17 | 125,809 / 17 | 122,547 / 16 | 167,208 / 16 |
| 25 degrees left | 182,255 / 12 | 151,639 / 15 | 124,031 / 15 | 115,561 / 14 | 146,415 / 12 |
| 60 degrees right | 187,160 / 12 | 170,318 / 16 | 134,478 / 15 | 126,008 / 14 | 151,320 / 12 |
| turned round | 180,804 / 8 | 150,328 / 11 | 114,488 / 10 | 119,652 / 10 | 144,964 / 8 |

Emulated session, a rally, both eyes: 395,186 triangles (375,846-396,818) -> **295,304 (275,294-296,936)**; draws 36 (30-40) -> **38 at
the median (32-42)** (**correction, pass 7**: hard court, a player who looks at the net. Deep on clay it was 48 draws and 383k
triangles, over the limit of 44); 57.6 MB, 31 programs, no link and no upload of 16 KB in play, as before. The "before" row is pass 5's run.
The pass 5 tree already failed the tool's "at least 3 points a minute" on this seed (one long rally), and so does this one.

**The price is draws**: one more an eye ahead, 2-4 turned. They share a bound material: 6-7 us of JS each here, of a render of
about 300 us (the first crowd draw is 23); the whole render's JS did not change measurably (237-278 us before, 226-350 after).

Pictures: hard, clay, grass; day, golden, night; baseline, feet, the stand: 0.50-0.62 % of the baseline's pixels change by more than 4
(the far end's people and the far player), 0.01 % at your feet, 0.13 % from the stand.

## 2. The light path's second level

Level 2 now also draws everyone but the first rows as a 48-triangle figure, in one draw: flags only, warmed like the rest. A change is
seen if you look at the side stand for it (caps lose their peaks, long hair its fall); it comes between points, or after 3 s of a
rally that goes on. Over level 1 it saves one draw and 3-9k triangles an eye in most views; turned round it costs 5k more.

The governor's simulation (`test/perfPass3.test.js` `stutter`, ten minutes at Balanced), **if** the load were nothing but triangles and
followed their number exactly, sized by what the scene cost before:

| load before, ms | late before | late now | what the governor does now |
|---|---|---|---|
| 16 | 0.3 % (blur, blur, light path at 12 s) | 0.0 % | nothing |
| 17 | 1.2 % | 0.0 % | nothing |
| 18 | 7.1 % | 0.0 % | nothing |
| 20 | 19.0 %, down to Performance | 0.9 % | blur twice, then the light path |

**Not solved: a load that is nothing but draws.** 14.5 / 15 / 16 ms of them stays at 4.5 / 8.1 / 15.3 % late, as before (4.4 / 8.0 /
15.2): level 2 has the draws the scene had before (16), and nothing else here can be left out without being missed. Lower than 72 Hz
there is no rate. A constant load that follows neither count is not helped either.

## 3. The ground's texture reads

The program names four; its branches do fewer. Reads a pixel, counted by drawing them: baseline, near half 1.97 (hard), 1.77 (clay),
1.66 (grass); far half 1.33-1.42, and the far half is 3.5 % of the ground's pixels: there is nothing to save there. Baking one map into
another was not done: the marks need 6 mm a texel, the painted map has 20.

What was dear is the painted map's anisotropy, up to four taps a read: now 2 on every tier (the lines are the shader's; the map holds
wear and lettering). At most 0.05 % of the pixels change by more than 2. In one page, in turn, least of 25: the ground 91 % (baseline)
and 93 % (feet) of before. The grain at one tap would give 5-7 % more, and the clay goes soft: not done.

`tools/gpu-cost.mjs`, three rounds in turn, M unlit pixels an eye, least of three:

| | ground before | now | venue before | now |
|---|---|---|---|---|
| baseline, hard, day | 7.19 | 6.86 | 2.43 | 2.72 |
| baseline, hard, golden | 7.38 | 7.03 | 2.94 | 2.95 |
| baseline, hard, night | 6.37 | 6.38 | 2.51 | 3.28 |
| baseline, clay, day | 7.19 | 6.55 | 2.29 | 2.16 |
| baseline, grass, day | 7.02 | 6.58 | 1.97 | 2.14 |
| feet, hard, day | 13.39 | 12.85 | - | - |
| feet, hard, night | 13.41 | 12.95 | - | - |
| stand, hard, day | 5.62 | 5.44 | 3.40 | 3.37 |

The rounds scatter by 10-25 % (night: ground 6.4-8.1 and venue 2.5-3.7 before, venue 3.3-4.0 now), so only the ground on clay and grass
is clear of the noise here; the venue's shader did not change. A whole eye's cost is not measurably lower.

**The far crowd's fragment shader was left alone**: the whole crowd is about 3-5 % of an eye's pixel cost.

# Perf pass 7: the ground's shader, a step on trial, a third light level, every heading

No headset. Costs are software GL, compared in turn on one machine; counts are exact; the governor's figures are simulations.
"Before" is the tree at the start of the round.

## 1. Shaders

| static operations / textures a pixel | before | now |
|---|---|---|
| ground (the target was 180 and 2-3) | 273 / 4 | 146 / 3 |
| venue | 515 | 456 / 1 |
| windscreens | 82 | 53 / 2 |
| crowd | 811 | 780 here; about 575 with the venue artist's new figures |
| racket | 254 / 3 | 128 / 2 |
| hands | 289 / 2 | 159 / 1 |

Ground: wear and tone in one map, what is constant over an area at the vertices, grain and detail left out past about 8 m by a branch.
Hands: one blended draw each still, without `discard`; an opaque pass with only the forearm blended would cost a draw more a hand and an eye.
The count adds up every branch, so a pixel does less. What it costs, `tools/gpu-cost.mjs`, hard court, M unlit pixels an eye, least of
three rounds in turn (they scatter by 10-15 %; before the artist's changes were merged):

| | eye, day | eye, night | ground, day | ground, night |
|---|---|---|---|---|
| baseline | 13.36 -> 12.48 (-7 %) | 14.59 -> 12.98 (-11 %) | 6.41 -> 5.85 | 6.40 -> 5.83 |
| at the net | 13.88 -> 13.01 (-6 %) | 14.67 -> 13.16 (-10 %) | 7.04 -> 6.10 | 7.10 -> 6.09 |
| looking at the racket | 19.15 -> 15.37 (-20 %) | 18.96 -> 15.71 (-17 %) | 11.60 -> 9.02 | 11.34 -> 9.07 |
| at your feet | 14.66 -> 11.63 (-21 %) | 14.70 -> 11.57 (-21 %) | 12.53 -> 10.18 | 12.67 -> 10.11 |

The racket costs 62-69 % less in all of them, a hand 19-22 %. Venue and windscreens moved less than the scatter by day. The ground fell by
9-22 %, not by the 47 % of its operations: here texture reads weigh more than arithmetic. A Quest's share is not known.

## 2. Draws and triangles in every heading

The emulator's player looks at the net, so nobody saw what a turned head or a deep position costs. Counted in Node on the real scene
(`test/drawBudget.test.js`) with everything up that a rally can show, a caption and a blink over a vignette too; 10 places, 24
headings, 5 pitches; both eyes, clay at night:

| | before | now |
|---|---|---|
| baseline, ahead | 48 / 312,580 | 44 / 259,428 |
| 25 degrees left | 52 / 342,942 | 44 / 253,868 |
| 60 degrees left | 44 / 380,002 | 34 / 241,398 |
| at the net | 42 / 311,132 | 38 / 214,712 |
| turned round | 32 / 323,150 | 24 / 179,018 |
| against the stand (z 17.9), ahead | 54 / 412,062 | 44 / 297,594 |
| **worst** | **54 / 412,062** | **44 / 333,266**; up to z 16: 308,770 |

By day two draws fewer; hard has about 7k triangles less. The test holds 44 draws, 310k up to z 16 and 340k anywhere.

- **Each eye is asked** (`zones.js`). three's combined XR camera has only the left eye's projection: a defect of pass 6, see there.
- **The people of one figure are one draw of those in view** (`ringOf`): sorted by direction into 32 sectors, twice over in one buffer, so
  any run of sectors is one range. No first instance in WebGL 2: a geometry a sector, over the same buffers. A box a person; 7 us a
  frame on this desktop for all the tests, 0.7 before. Nothing is uploaded when you turn.
- **One draw instead of several**: the ball's shadow with the players'; the flash on the strings, the streak and the close call's ring with
  the impact effects; the stand behind you an end of the venue's index; a fade draws the vignette it covers.

Pictures: 864 views each on clay by day, hard at night, grass at golden hour: no pixel differs from drawing everybody in the same order. The merged shadow,
flash, streak and fade differ by at most a few of 255; the ring's edge is softer by about a pixel.

Emulated session, a minute of a match, both eyes, one overlay or caption at a time:

| | draws, median (a rally) | most, any moment | triangles |
|---|---|---|---|
| clay, night | 38 (32-42) | 44 | 198,644-271,388 |
| clay, day | 36 (30-40) | 42 | 198,532-271,276 |
| hard, night | 38 (32-42) | 42 | 193,918-234,568 |

55 MB of textures on clay, 59 on hard, 29 shader programs, no link and no upload of 16 KB or more in play. (Before this round, clay, by the artist's run: 48 draws, 383,084 triangles at most.)

## 3. The governor

- **A step on trial** (`TRIAL`). A small stutter nothing answered was left alone for the whole session. Now, after 60 s of it, the tier steps
  down on trial; the next 28 s decide: a third fewer late frames and it stays, else all goes back, once a session.
- **Light level 3** (`LIGHT.least`), with a step to Performance only: the whole crowd as that tier's figure in one draw, the light
  venue's people on court, no speed display, and that tier's eye buffer as a viewport. All warmed at the start; between points.
  MSAA and the buffer itself still wait for the next session.
- **Level 2** leaves the far end as it is: drawn with the sides it was more triangles than level 1.

| hard, day, ahead, both eyes, counted as above | full | light 1 | 2 | 3 |
|---|---|---|---|---|
| draws / triangles | 42 / 252,446 | 40 / 229,974 | 40 / 217,454 | 36 / 192,908 |

Simulated, 15 minutes at Balanced, share of late frames:

| load | before | now (last 5 min) |
|---|---|---|
| draw calls, 16 ms of them | 6.1 % | 0.8 % (0.0) |
| draw calls, 16.5 ms | 11.2 % | 0.3 % (0.0) |
| the same at Quality, 16 ms | 6.5 % | 1.1 % (0.0) |
| pixels, 60 % over | 3.7 % | 0.5 % (0.0) |
| pixels, 100 % over | 30.9 % | 0.7 % (0.0) |
| triangles, 14.8 ms | 2.2 % | 2.2 % |
| nothing here changes it, 14.6 ms | 9.1 % | 9.1 %: one trial at 133 s, taken back at 163 s |
| the same, 16 ms | 20.0 % | 20.0 % |

They assume a load that follows its count exactly, with 17 / 17 / 16 / 14 draws an eye at levels 0 to 3; now it is 21 / 20 / 20 / 18 with
everything up. If a lighter level gives a session nothing, it stays late, as the last two rows do.

## 4. Matrices

Objects that recompose their matrix every frame: 113 -> 93 in the emulator's list; hidden subtrees (menu, near player, warm-up) are skipped
whole, so 53 are really composed on the desktop page.

## 5. Not reached, not known

- An opaque pass for the hands with a separate blended forearm (section 1). A stutter under 3 % is not answered.
- What a draw, a pixel of the ground or a triangle costs on a Quest, and which of them a slow session is late for.

# Perf pass 8: the venue's texture, the display curve, a light level of few draws, the first minute's garbage

No headset. Costs are software GL, compared in turn on one machine; counts are exact; the governor's figures are simulations.
"Before" is the published tree (a363ce6).

## 1. Pixel cost

- **Venue** (`VENUE_FRAG` in `src/world/stadium.js`): its cost was the read of the brand atlas (8x anisotropy), made for every
  pixel, though nearly all of the venue is plain colour. A triangle now knows at its vertices whether it is plain, in the
  surface's accent, or printed (`plainOf`); only the last kind reads the atlas, inside a branch. Tested: every triangle of the three
  venues is one kind at all three corners.
- **The display curve** (`encode` in `src/world/grade.js`): three's exact sRGB curve is a `pow` for each of three channels in every lit
  pixel. Now a square root and a cubic, off by at most 0.52 of 255 (tested over the whole range).
- **Windscreens**: the dye lots' `sin` hash is a multiply.

`tools/gpu-cost.mjs`, unlit pixels a drawn pixel, median of three rounds in turn (the lowest "before" is above the highest "now" in each row
of the total):

| | eye | court | venue | sky |
|---|---|---|---|---|
| baseline, hard, day | 4.21 -> 3.54 (-16 %) | 4.02 -> 3.73 | 5.27 -> 2.49 | 2.20 -> 1.81 |
| baseline, clay, night | 4.36 -> 3.67 (-16 %) | 3.97 -> 3.59 | 5.92 -> 3.26 | 2.22 -> 1.97 |
| at the net, clay, day | 4.43 -> 3.73 (-16 %) | 4.37 -> 4.04 | 5.03 -> 2.76 | 2.11 -> 1.82 |
| at your feet, hard, day | 3.96 -> 3.67 (-7 %) | 3.49 -> 3.22 | | |

The curve alone: 4.30 -> 3.76 and 4.50 -> 3.92 (four rounds). "Now" holds the artist's grain and worn lines on the near court too.
Pictures at 25 px a degree, day, golden hour and night on three surfaces: the curve and the atlas branch each change nothing by more than
4 of 255, and at most 0.15 % of the pixels by more than 1 (the curve).

Tried on the court's far part and left out, no gain above the scatter: no marks read where the wear is low, 1x anisotropy on the painted map or on the
grain. What the court costs now is one map read and the grain near you. The court is still the largest part of a frame.

## 2. A session held up by draws

`LIGHT.few` (level 4): level 3 without the boards, the glow and the marks other than the landing ring. Both eyes, everything a rally can show,
the worst heading at each level: 44 / 44 / 42 / 38 / **32** draws; ahead, one eye, 21 / 20 / 20 / 18 / **16**. The governor tries it last, when the lowest tier and
the smallest view are given and frames are still late (at once when bad, after 60 s when mild), keeps it only if it helps, and tries once a session.

Simulated, 15 minutes, share of late frames:

| a driver that costs by the draw | before | now (last 5 min) |
|---|---|---|
| at Performance, 16 ms | 6.9 % | 1.0 % (0.0) |
| at Performance, 17.5 ms | 19.7 % | 0.5 % (0.0) |
| from Balanced, 17 ms | 3.3 % | 1.5 % (0.0) |
| from Balanced, 19 ms | 19.5 % | 6.1 % (5.5) |
| nothing here changes it, 14.6 / 16 / 22 ms | 9.1 / 20 / 58 % | the same: tried once, taken back |

There is no refresh rate under 72 Hz to fall back to; a load that follows neither pixels nor draws stays late.

## 3. Garbage

The 27 KB a frame of the audit is Node without the landing page's warm-up: numbers boxed by code V8 has not compiled yet, not objects the game makes.
Compiled, a live frame allocates 1.0 KB at the median, 0.6 KB of it in the presenter. The warm-up now also plays the
hands' fingers, the shadows' quads and the drawn ball, with parts of its own (`drawnParts`). Chromium, `tools/session-cost.mjs --warm on --throttle 1
--seconds 40`, three rounds in turn:

| | before | now |
|---|---|---|
| KB a live frame, median | 3.7, 3.7, 3.7 | 3.2, 3.3, 3.3 |
| KB, mean | 6.0, 5.9, 5.9 | 5.7, 5.5, 6.1 |
| live frames over 2 ms of logic, of 1551 | 13, 10, 12 | 1, 4, 3 |

Tried and left out, no gain: a caption and the sessions' own light in the warm-up. The guard is in `test/perfPass8.test.js`.

## 4. The report's code

Ten characters: the tier at the end, what limited the session, the highest light level, the smallest view (session-report.md). Old codes are still read.

## 5. Counts

Emulated session, a minute on clay at night, both eyes: 38 draws at the median, 32-42 in a rally, 44 at most; 198,970-276,778 triangles; 29
shader programs, 55 MB of textures; no shader linked by the game and no upload of 16 KB or more in play. Counted worst place and heading: 44 / 333,598.

## 6. The processor's side of render()

About 59 objects recompose a matrix every frame without having moved. Measured in Node: 93 such objects cost 3.1 us a frame, 34 cost 2.9, on this
desktop. Not worth a change. Each draw is made twice, once an eye; only multiview would end that, and it was not studied this round.

## Browser or native app (decision, 2026-12-23)

Decision: stay a WebXR page on GitHub Pages. Nothing here was measured on a headset.

- The host does not affect the frame rate: the page downloads once, then all work is on the headset.
- An installed (PWA) build uses the same rendering engine as Quest Browser (Meta's PWA docs): same
  frame rate, plus an icon and quicker start.
- The likely limit is pixels (docs above), and pixels cost the same chip the same time from a native app.
  A native app is mainly cheaper per draw call and per line of logic; we make about 34 draws a frame
  for both eyes.
- App SpaceWarp (half rate, synthesised frames) exists for WebXR only behind a browser flag, and does not
  work with translucent objects. In a game about judging a fast ball it is also a doubtful trade.
- A native version is a rewrite of about 66,000 lines of JavaScript in another engine, cannot be tested here,
  and would need developer mode or the store to install.

Reopen this if a headset session report (GRAPHICS line) says **CPU-limited** at Balanced, or the game misses
72 Hz at Performance with the view already at 0.8 and the report says GPU-limited. If Quest Browser enables
space warp by default, or three's WebGLRenderer gains multiview, look at those first.
