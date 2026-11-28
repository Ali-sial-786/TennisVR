# INTEGRATOR report: TennisVR wired end to end

**Status.** Complete and verified in Node and in headless Chromium. The real
`AIPlayer` (src/ai) and `PlayerBody` (src/character) are wired in and every
check below was run against them. **Nothing has been tested on a physical
headset.** The XR path was exercised through a scripted fake XRFrame
(`?fakexr=1`), and session start/end through dispatched events.

## Files (all mine, no commits made)

| File | What it does |
| --- | --- |
| `src/main.js` | Browser entry. Renderer (antialias, NoToneMapping, sRGB, local-floor, foveation 1, framebuffer scale 1.2, 90 Hz request), XR session start/end/visibility, settings panel, pause menu, the never-throwing frame loop, and the debug hooks (`?debug`, `?capture`, `?seed`, `?speed`, `?server`, `?robot`, `?fp`, `?fakexr`). The XR handler is the plain `xrFrame(dt, frameLike, refSpaceLike)`. |
| `src/game/game.js` | **TennisGame**: all game logic. It owns the BallSim, a referee per serve attempt, MatchScore, the AI(s), the human's RacketRig and ServeToss, and the point state machine. Order per step: racket rig, toss, sweep/impact split at contact time, ball events to the referee, AI updates and actions, timers. Runs the match, rally practice and serve practice modes. Emits plain events and a versioned `board`. Allocation-free in the steady state. |
| `src/game/humanShell.js` | **HumanShell**: rig-local tracked input → world poses. Off-hand stick moves, racket-hand stick turns (snap/smooth), inside `game.playerBounds`. Snap turns and teleports reset the rig and toss history. Carries out spawns behind a fade (fade out → teleport → `spawnDone` → fade in). The headset, fake XR and the robot all go through it. |
| `src/game/robotHuman.js` | **RobotHuman**: a scripted "human" that writes XRInput-shaped head and controller data. It moves with the stick through Locomotion. It plans contacts from `predict()`, solves the outgoing velocity with `solveShotByClearance`, then solves the racket face and speed numerically through `resolveImpact`, feeding the real spin back until the two agree. It swings on a screw arc and converts racket poses to grip poses with the inverse mount. It serves with a trigger hold, lift and release through ServeToss. Options: `dropFirstToss`, `cheatServe`. `summary()` gives the test statistics. |
| `src/game/presenter.js` | **Presenter**: events and state → BallView, the far body (plus the near body in the exhibition), racket and glove meshes, held ball at `toss.ballPosition()` or `body.tossHand()` while `pose.ballInHand`, scoreboard (redrawn only when `board.version` changes, never on a hit frame), callouts by tone, bounce marks oriented by velocity, a pulsing close-call ring, audio (hit/bounce/net/crowd/hush/say), haptics, crowd cheer, and a throttled audio listener. It can enforce a minimum on-screen ball size, used only on desktop. |
| `src/game/broadcastCamera.js` | The exhibition director. Main shot high behind the near baseline, in front of the canopy, with critically damped tracking. Between points it sometimes cuts to the net-side, chair or server close-up angles. A close call cuts to a top-down shot of the mark. Also `HeadCamera` for `?fp=1`, with pitch-limited head tracking. |
| `src/game/opponent.js` | The single place that imports `AIPlayer`. |
| `src/app/fakeXR.js` | Fake XRFrame, inputSources, gamepads and haptic actuators driven by RobotHuman. A scripted prologue walks, snap-turns right and back, presses Y to open the menu, aims the laser at "Surface" and pulls the trigger, then presses Y to close. Haptic pulses are recorded. |
| `src/app/scoreBug.js` | The desktop TV score bug (DOM writes only when the board changes). |
| `test/game.test.js` | 9 tests (see below). |
| `test/robotHuman.test.js` | 7 tests (see below). |
| `tools/shoot.mjs` | Playwright smoke test and screenshots of every mode, with assertions. |
| `README.md` | Modelled on cricketvr's. |

`src/game/standInAI.js` was a temporary brain with the AIPlayer interface while
src/ai was being written. It was removed once the real one was verified.

## Edits to other workers' files

**None.** Every seam fitted as documented. Findings for other workers are under
known issues.

## How each mode works

- **Headset, match.** Each XR frame runs: XRInput → B/Y toggles the pause menu
  (laser on the racket hand's aim pose, the other hand if that one is missing,
  a hover haptic tick) → A/X calls `game.skip()` (re-centre in 'ready', skip
  the pause after a point, restart after match point) → HumanShell →
  `game.step(min(dt, 1/30))` → vignette, fade → presenter. Spawns: serving puts
  the head at x = ±1.0, z = 12.335; receiving at x = ±3.0, z = 12.885.
  Second serves don't respawn unless the head is outside the serve area.
  While serving, the head is held behind the baseline on the correct half
  (the foot-fault rule made physical). The toss goes through ServeToss with
  the assist setting. A toss that touches the ground or isn't hit within 4 s
  returns to the hand with no penalty. The AI serves once the human has been
  in place for 1.2 s, the human can act, and any AI receiver reports
  `readyToReceive`. Calls: FAULT/LET/OUT/NET, `ACE · 187 km/h`, WINNER, BREAK,
  GAME, SET, GAME SET & MATCH, plus DEUCE, ADVANTAGE, BREAK POINT, SET POINT
  and MATCH POINT before the serve. A close call shows "2 cm out". The umpire
  says Fault/Out/Let at once and the score 1 s after each point ("Thirty–fifteen",
  "Game You"…). The crowd hushes for each serve, then applauds with a level set
  by rally length, aces, winners, break points and sets; it groans at a double
  fault and gasps at a net cord. The first VR session shows a MOVE / SWING /
  SERVE / PAUSE how-to (once per device). Visibility blur pauses and opens the
  menu. Menu settings apply live; a surface change happens behind a fade.
  Mode or match length restarts the match.
- **Rally practice.** A cooperative AI uses `beginFeed`. The game treats a feed
  as a rally ball that must land in the near court. A new feed comes 1.5 s
  after a dead ball. The board shows the rally count and best.
- **Serve practice.** The human always serves, alternating deuce and ad. The
  point is played out with no score. The board shows `In n/m (pct) · Best km/h`
  and the last speed.
- **Desktop exhibition.** AI vs AI ("Lindqvist" vs "Okafor", fictional, both
  pro) through the same TennisGame, using the broadcast camera, the score bug
  and lower-third callouts. Each frame is split into fixed 1/90 s sub-steps (at
  most 4). A new match starts 10 s after match point. When the panel is open,
  the picture shifts so the court sits beside it.
- **`?robot=1`** puts RobotHuman on the near side through HumanShell (real
  pipeline). `&fp=1` gives the first-person view. **`?fakexr=1`** runs the real
  `xrFrame` with the scripted fake frame.

## Test results

`node --test test/game.test.js test/robotHuman.test.js`: **16/16 pass in about
2.4 s**, seeded, against the real AIPlayer.

- AI vs AI best of one at seeds 1, 2 and 3. Each completes with a valid set
  score. Every event is checked against an independent MatchScore: serve order,
  serve side, and the server standing on the correct side of the centre mark;
  every decision follows a serve; a fault is followed by a second serve; double
  faults happen only on the second serve; score snapshots match. There is a
  hard step limit, and 0 AI "teleport" hits.
- A scripted server checks out → FAULT, out → DOUBLE FAULT (point to the
  receiver), net → FAULT, in, let → LET, let → LET (same serve number), in.
  The resulting score is checked.
- Rally practice: the counter reaches 6 or more. When the robot stops
  returning, the ball dies and the partner feeds again in under 5 s. Serve
  practice: the human always serves, sides alternate, no score is kept, the
  stats line is shown and serves land in. Pause freezes time, the ball and the
  state. Surface, difficulty, hand, trims, swing power and toss assist changed
  mid-match keep it running; mode and sets restart cleanly.
- RobotHuman vs AI, full match through the real pipeline. In the last runs the
  robot won 6–3 (seed 21, club). Comfortable groundstrokes in: **96–99 %**;
  serves in: **100 %** (test thresholds: 60 % and 50 %). Rallies of 4 or more
  shots, up to 19–22. Groundstrokes are about 90–139 km/h (median ~117) with a
  median of ~1350 rpm topspin from ~80 km/h racket-head speed; serves are about
  100–163 km/h. Every human contact sends a haptic event.
- The dropped toss returns to the hand with no fault and a first serve follows.
  While serving, the head stays behind z = 12.035 on the correct half even
  when the robot pushes the stick toward the net. Controller tracking loss
  hides the racket. A left-hander plays through the same pipeline. The far AI
  gets `opponentPosition` = the human head projected to the ground.
- Full repository suite: all non-AI tests pass. At the time of my last full run,
  4 tests in the AI worker's in-progress `test/aiPlayer.test.js` were failing.
  That is their file and was still being edited.

## Browser verification (Chromium/Playwright, software GL)

`node tools/shoot.mjs --base http://localhost:5203 …` → **OK**. It covers the
landing page; the exhibition on hard, clay and grass (serve toss, rally hit,
callout); the robot; first-person on three surfaces; fake XR; session
start/end ×2; and soaks of about 5 simulated minutes each (exhibition at
?speed=8: 290 s of match time and 15 points; robot: 278 s and 9 points). In
every scenario there were no console errors or warnings from the app, no page
errors, `__tvr.lastError` was empty, and points and the score advanced.

The fake-XR run checks every prologue step: walk, snapRight, snapLeft,
menuOpen, aim, click and menuClose. The menu click changed the surface hard →
clay behind the fade. Haptic pulses reached the fake actuator (6), and the
racket hit the ball through XRInput (2 hits). **What it does not exercise:** a
real XRSession and reference space, three's XR camera and projection, real
controller tracking noise and latency, the Quest's frame timing and foveation,
real haptics and WebAudio/speech on the headset, and Quest GPU/CPU cost.

Production build: `NO_SSL=1 npx vite build` succeeds (66 modules, 903 kB JS,
261 kB gzipped). `vite preview` loads it and plays points with no errors.

## Measured cost

Draw calls and triangles come from `renderer.info` per render:

| View | Calls | Triangles |
| --- | --- | --- |
| Exhibition (broadcast) | 10–23 | 69k–92k |
| VR view (fake XR, one eye) | 18–20 | ~84k |
| VR view, stereo estimate (two eyes, no multiview) | ~36–40 | ~168k |
| Robot first-person | 15–20 | 75k–84k |

All are under the 120-call and 250k-triangle budget.

Time in Node, this machine, real AI:
- `BallSim.step(1/72)`: 2.3 µs median.
- Exhibition `game.step` with 2 AIs: median 2 µs, p90 4 µs, p99 0.16 ms,
  p99.9 0.96 ms, max 6.1 ms.
- Headset path (`HumanShell.update` + `game.step`, human + far AI): median
  2.7 µs, p90 5 µs, p99 0.21 ms, p99.9 0.85 ms, max 4.5 ms.

The rare spikes are AI planning on events (predict + shot solve).

Allocation, by counting scavenges with a 1 MB young generation:
- `TennisGame.step` with the AIs stubbed allocates about the same as
  `BallSim.step` alone, so the game code itself adds about 0.
- HumanShell's share is almost all `Locomotion.update` (~300 B/frame).
- Young-generation garbage in other modules: `BallSim.step` ~1.9 KB/frame
  (`stepFlight` ~300 B per 2 ms sub-step, from boxed doubles inside the RK4
  stepper and its module-level state); the AI brain ~0.5–1.4 KB/frame;
  `RacketRig.update` ~90 B; `ServeToss.update` ~115 B; `sweepBall` ~60 B.
  This is all short-lived; expect a minor GC every several seconds, each well
  under 1 ms.

## Screenshots (the 8 best)

All in /tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/shots/game/:
1. `exh-hard-serve-toss.png`: broadcast view, far player tossing, score bug
2. `exh-clay-rally-hit.png`: clay rally, near player at contact, clay marks
3. `exh-grass-callout.png`: grass, "WINNER" lower-third, scoreboard current
4. `fp-hard-incoming.png`: first-person (closest to the VR view), ball and shadow coming at you
5. `fakexr-menu.png`: the in-VR pause menu with laser and hover, through the real XR handler
6. `exh-close-call.png`: close-call replay: top-down on the mark with the ring
7. `landing-panel.png`: landing page, court framed beside the panel, VR button greyed out
8. `exh-scoreboard-late.png`: mid-match: in-world board and score bug in agreement (0–1, 40–AD, rally 15)

Also there: `robot-hit.png`, `fakexr-hit.png`, `fp-serve-toss.png`,
`fp-*-hit.png`, `exh-*-serve-toss/rally-hit/callout.png` for all three surfaces.

## Known issues and rough edges (worst first, for the "professional game" bar)

1. **Never run on a Quest.** Racket alignment and feel, thumbstick
   locomotion comfort, the serve toss timing, haptics, voice and audio on the
   device, 72/90 Hz frame timing: all unverified. This is the biggest risk.
2. **AI planning spikes.** The max is 4–6 ms on this desktop (p99.9 ~1 ms) in
   predict + shot solve on events. The Quest's CPU is several times slower, so a
   spike can cost a dropped frame at the moment the CPU commits to a shot (worker:
   ai/physics).
3. **Per-frame young-generation garbage** from flight.js (RK4) and the AI is a
   few KB per frame. It isn't from integration code, but it does mean minor GCs
   during play (worker: physics/ai).
4. **In VR the scoreboard is 31 m away.** It is readable but small. Callouts and
   the umpire voice carry the score, but a nearer secondary board would be better.
5. **The VR player has no body or racket hand.** The racket floats where the
   controller is and the off hand is a glove. That is standard for VR sports,
   but a hand on the grip would look more finished.
6. **The `?robot=1` desktop view shows a floating racket and glove.** It is a
   debug view of the VR user, who has no body. The first-person camera is an
   approximation of where a player looks.
7. **Forgiving by design.** A missed swing at your own toss is not a fault, and
   ends are never changed (the human always plays the near half).
8. **AI worker's own tests.** `test/aiPlayer.test.js` was failing 4 tests
   during my last full run (their in-progress file).

## Suggestions for the next polish pass

- On a headset: tune the default grip trims, the toss assist strength and the
  haptic curves, and check the callout distance and size and the spawn yaw.
- Time-slice or worker-thread the AI's shot solve. Move flight.js's state to
  Float64Array scratch (or cache `useEnv`) to remove the per-sub-step garbage.
- A second, nearer scoreboard on the side wall (or a wrist score) in VR. An
  in-VR "replay" panel for close calls, reusing the close-call ring and marks.
- A hand model wrapped on the racket grip. Optional footstep audio for the AI
  (GameAudio has `step()`).
- A short in-VR racket alignment helper: "hold the racket face flat, press A"
  sets the roll and pitch trims.
- Desktop: a replay of the last point from the broadcast camera between points.
