# TennisVR — integration design (decisions already made; implement these)

Read with SPEC.md and the worker reports in scratchpad/reports/*.md. Where a report and SPEC.md
disagree, the report + the actual source win (the module authors documented their deviations).

## Architecture

```
src/game/game.js        TennisGame — ALL game logic, no DOM, no rendering, runs in Node.
src/game/robotHuman.js  RobotHuman — scripted "human" that produces head + controller poses and stick
                        input, so the full human pipeline can be exercised without a headset.
src/game/presenter.js   (name free) turns TennisGame events/state into visuals + audio + haptics.
src/main.js             Browser entry: renderer, XR session, settings panel, input → game → presenter.
test/game.test.js       Headless full matches (robot human vs AI, AI vs AI) through TennisGame.
```

### TennisGame (pure logic)
- Owns: BallSim, Referee (new per serve attempt), MatchScore, the far-side AIPlayer, optionally a
  near-side AIPlayer (exhibition mode), RacketRig for the human, ServeToss, the point state machine.
- `step(dt, humanInput)` once per frame. `humanInput` (all WORLD space, or null fields when untracked):
  `{ head:{position, quaternion}, racketGrip:{position, quaternion}|null, offGrip:{…}|null,
     off:{trigger, squeeze}, canAct:boolean }`. Locomotion stays outside (main.js / robot) because
  it moves the XR rig; the game only needs world poses. The game exposes what locomotion needs:
  `game.playerBounds` (current allowed head area: normal play vs serving) and
  `game.spawnRequest` (a pending {position, yaw} the shell must teleport the player to — with a
  fade in XR — then acknowledge via `game.spawnDone()`).
- Emits events into `game.events` (array cleared by the consumer each frame) — the presenter and
  tests read them: `{type:'hit', by, position, speed, spin, quality, serve, stroke}`,
  `{type:'bounce', position, speedIn, velocity, inCourt}`, `{type:'net', kind, position, speed}`,
  `{type:'toss', by}`, `{type:'call', text, sub, tone}`, `{type:'decision', decision}`,
  `{type:'score', snapshot, events}`, `{type:'say', text}`, `{type:'crowd', kind}`,
  `{type:'haptic', intensity, duration}`, `{type:'state', state}`, `{type:'serveSpeed', kmh}` …
- Sim order per frame: racket rig update → (if ball live or tossed) racket sweep against the ball
  state at frame start → ball step (split at the contact time) → ball events to referee → AI
  update(s) and their actions → state machine. Hit cooldown 0.1 s for the human racket.
- Pausing: `game.paused = true` freezes everything.

### Point state machine (match mode)
`setup → ready → (toss ⇄ ready) → live → pointOver → setup … → matchOver`
- setup: decide server/side from MatchScore; `spawnRequest` for the human: serving → head at
  x = ±1.0 (deuce: +1.0 for NEAR, i.e. right of the centre mark), z = 11.885 + 0.45; receiving
  → x = ±3.0 on the side the serve will come to (deuce serve from FAR lands at x > 0), z = 12.9
  (1 m behind the baseline; 0.4 m closer on second serves). `ai.beginPoint(...)`.
  Second serves after a fault do NOT respawn the human (stay where you are).
- ready, human serving: ServeToss armed, ball drawn in the off hand; player bounds restricted to
  behind the baseline on the correct side of the centre mark (head z ≥ 11.885 + 0.15, x within
  [0.1, 4.6] for deuce / mirrored for ad) — that is the foot-fault rule made physical. A toss
  launches the ball (state toss). In toss: racket contact → `referee.onHit(NEAR)` → live; ball
  touches the ground or 4 s pass → back to ready, ball returns to the hand (no penalty).
- ready, AI serving: `ctx.canServe` true once the human has been spawned and ≥ 1.2 s have passed
  (and, in XR, the human's head is within the court bounds) → AI plays toss + hit actions.
- live: ball events → referee; racket/AI hits → referee.onHit + ai.onBallHit. A Decision ends it:
  fault → call 'FAULT' → ready with serveNumber 2 (same server); let → call 'LET' → ready, same
  serve number; point → MatchScore.pointWonBy → pointOver.
- pointOver (≈ 2.6 s; 4 s after a game, set): calls + umpire `say(score.callText(...))`, crowd
  reaction scaled by rally length / ace / winner (applause, bigApplause on set/match, groan on
  double fault…), AI `onPointOver`. Then setup. matchOver: final callout, crowd, scoreboard FINAL;
  A/X or menu 'Restart match' starts a new one.
- Ends are not changed (the human always plays the NEAR half).
- Serve speed (km/h at launch) and rally length go to the scoreboard info strip; a human hit shows
  "104 km/h · 1850 rpm topspin" in the info strip (not as a toast).

### Other modes
- `rally` (practice): no score. Cooperative AI (`cooperative:true`) feeds (`beginFeed`) and rallies;
  when the ball dies the AI feeds a new one after ~1.5 s. Scoreboard shows current rally and best.
  The human spawns at the centre of the baseline once at mode start.
- `serve` (practice): the human always serves, alternating deuce/ad; AI is a normal receiver; the
  point is played out, but no score is kept: scoreboard shows last serve speed, in/total counts, best speed.
- Changing mode/difficulty/surface/sets restarts cleanly (surface swap behind a fade).

### Shell (main.js) responsibilities
- Renderer: `antialias:true`, `NoToneMapping`, sRGB output, `xr.enabled`, reference space
  'local-floor', `renderer.xr.setFoveation(1)`, `renderer.xr.setFramebufferScaleFactor(1.2)` before
  the session starts, desktop pixel ratio ≤ 2, try `session.updateTargetFrameRate(90)` when
  `supportedFrameRates` includes 90. No shadow maps. Camera near 0.05, far 250.
- Rig: `rig = new THREE.Group()` in the scene with the camera as its child (three's XR camera
  honours the parent transform). Locomotion moves the rig. Controller poses from XRInput are
  rig-local → `loco.poseToWorld`.
- XR frame: input.update → pause-menu toggle (B/Y on either hand, or the menu button) → locomotion
  (off-hand stick moves, racket-hand stick turns; `bounds: game.playerBounds`) → on `loco.jumped`
  reset rigs → build humanInput → `game.step(min(dt, 1/30), humanInput)` → presenter → render.
  A/X = re-centre to the current spawn spot (and skip the pointOver wait).
- Spawns: `fade.fadeOut(0.18)` → `loco.teleport` → `game.spawnDone()` → `fade.fadeIn(0.22)`. Skip
  the fade/teleport when the head is already within 0.75 m of the spot.
- Pause menu (VRMenu): Resume, Restart match, Mode, Opponent, Surface, Racket hand, Exit VR —
  values cycle with `cycleSetting`; applying them saves settings and reconfigures the game.
- Desktop (no XR session): exhibition — AI vs AI through the same TennisGame (near side = second
  AIPlayer + PlayerBody), cinematic broadcast camera (behind and above the near baseline, gently
  tracking the ball's x, occasional slow alternate angle between points), the scoreboard live,
  sounds on after the first click. This is what plays behind the landing-page panel.
  `?robot=1` replaces the near AI with RobotHuman driving the real human pipeline (racket visible,
  first-person camera optional via `?fp=1`), for end-to-end verification.
- Debug hooks: `?debug` → `window.__tvr = { game, world, settings, stats: {calls, triangles, fps,
  frameMs, stepMs}, events }`; `?capture` → preserveDrawingBuffer; `?seed=N` seeds the game rng;
  `?speed=K` runs K sim steps per frame; `?nopanel` hides the panel (already handled by index.html).
- Presenter: racket mesh at `rig.pose.matrix` (matrixAutoUpdate=false), off-hand mesh, held ball,
  BallView, far PlayerBody (and near PlayerBody in exhibition), scoreboard mesh on
  `world.scoreboard`, Callout, bounce marks, audio (hit/bounce/net/crowd/say), haptics via
  `input.pulse`, crowd `cheer`, audio listener from the camera each frame.
- Zero per-frame allocations in the steady state of main loop, game.step and presenter.

### RobotHuman
Produces, each frame, a believable set of human inputs for the NEAR side: a head position it moves
with realistic speed limits toward where it needs to be (as if using the stick), a racket grip pose
that performs a swing whose string bed meets the ball at the right time with the face angle and
head velocity needed to send the ball to a chosen target (solve the required racket normal + speed
numerically with `resolveImpact` + `solveShotByClearance`; generate the pose path, then convert with
`gripPoseForRacket`), and for serves an off-hand pose + trigger sequence that performs a toss through
ServeToss followed by a serve swing. It does not have to look pretty; it has to exercise the real
human code path deterministically and land a healthy fraction of its shots in (≥ 60 % of
groundstrokes in comfortable positions, ≥ 50 % of serves).
