# TennisVR — build status and how to resume

Work was paused part-way through the build at the owner's request. This file
records where everything stands so the work can continue from the repo alone,
even if the session that produced it is gone.

## How the build is organised

- `docs/dev/SPEC.md` — the module contract every worker coded against
  (world frame, spin convention, every module's API, performance budget).
- `docs/dev/INTEGRATION.md` — the design for wiring the modules into the game
  (TennisGame logic class, point state machine, modes, shell, RobotHuman).
- `docs/dev/research/` — the physics reference and the stroke/footwork
  reference the workers used, plus the trajectory scripts behind the test vectors.
  Web search worked but pages could not be opened from the build environment,
  so numbers tagged [MEM]/[M] are unverified.
- `docs/dev/reports/` — each finished worker's API summary and integration notes.
  Inside SPEC.md and INTEGRATION.md the paths point at the original scratchpad;
  the same files are the ones in this folder.

## Finished, tested, reviewed

| Area | Files | Tests |
|---|---|---|
| Constants, stroke spec | `src/core/constants.js`, `src/character/strokeSpec.js` | – |
| Ball physics | `src/physics/*` | flight, bounce, net, ballSim, shotSolver (62) |
| Racket | `src/racket/*` | racketRig, racketPhysics (30) |
| Rules | `src/game/score.js`, `src/game/referee.js` | score, referee (24) |
| XR input, locomotion, toss | `src/player/*` | locomotion, serveToss (18) |
| UI and audio | `index.html`, `src/ui/*`, `src/audio/audio.js` | settings (9) |
| World | `src/world/*` | visual (tools/world-preview.html) |
| Animated player | `src/character/*` | character (22) |

Nothing has been tried on a physical headset.

## Paused mid-task (incomplete, unreviewed)

- **AI brain** — `src/ai/*` (aiPlayer, intercept, movement, profiles, shotMaker,
  tactics, random) and `test/helpers/headlessMatch.js` exist. Still to do:
  `test/aiPlayer.test.js`, `test/aiMatch.test.js`, profile calibration against
  the tennis statistics in the brief, the report `docs/dev/reports/ai.md`.
  Its brief is the "AI BRAIN" section of SPEC.md plus the behaviour list in the
  original worker prompt (movement limits, intercept planning, leaving out
  balls, shot selection and errors, serve, return, cooperative mode).
- **Integration** — `src/game/game.js`, `presenter.js`, `robotHuman.js`,
  `humanShell.js`, `broadcastCamera.js`, `standInAI.js`, `opponent.js` exist.
  Still to do: `src/main.js` (so the game does not run in a browser yet), the
  fake-XR driver, `test/game.test.js`, `test/robotHuman.test.js`, `README.md`,
  `tools/shoot.mjs`, wiring the real AIPlayer in place of the stand-in,
  browser verification with screenshots, production build check.
- `docs/dev/scratch/` holds the two workers' probe scripts.

## Not started

- Review of the assembled game (screenshots, headless matches, draw-call and
  step-cost numbers) and the polish passes that follow.
- Known polish items already noted: the player's hands are mittens and the
  off hand never opens; the ball is not drawn in the server's hand by the body
  (the game must draw it at `body.tossHand()`); ends are never changed.

## Next steps, in order

1. Finish the AI brain and its tests; check the printed match statistics look like tennis.
2. Finish integration: `src/main.js`, tests, README, browser verification.
3. Review the running game and fix what falls short of a professional standard.
4. Try it on a Quest and tune the things only a headset can show
   (grip trims, toss thresholds, vignette, locomotion speed).
