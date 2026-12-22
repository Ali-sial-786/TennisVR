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
