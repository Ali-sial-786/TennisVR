# INTEGRATOR report: TennisVR, wired end to end

**Status: done.** The real `AIPlayer` (src/ai, final per reports/ai.md) and `PlayerBody` (src/character) are wired in, and every result below comes from the final code. **Nothing has been tested on a physical headset.** To cover the XR code anyway, I ran main.js's real `xrFrame` from a scripted fake XRFrame in the browser, and dispatched sessionstart/sessionend events.

| Check | Result |
|---|---|
| Full suite, `node --test test/*.test.js` | 209/209 pass, 11.5 s |
| My tests (`game.test.js`, `robotHuman.test.js`) | 16/16 pass, about 1.9 s, seeded |
| Browser smoke run, `tools/shoot.mjs` | OK |
| `vite build` | Passes; the build loads from `vite preview` with no errors |
| Commits | None made by me |

## Files (all mine)

- **`src/main.js`** — the browser entry point.
  - Renderer: antialias, NoToneMapping, sRGB, `local-floor`, foveation 1, framebuffer scale 1.2, asks for 90 Hz, no shadows, camera 0.05–250 m.
  - XR session start, end and visibility handling.
  - Settings panel wiring and the pause menu.
  - A frame loop that never throws: the first error is logged once, then shown on `#status` and in `__tvr.lastError`.
  - The desktop modes, and the URL switches `?debug`, `?capture`, `?seed`, `?speed`, `?server=near|far`, `?robot=1`, `?fp=1`, `?fakexr=1`.
  - The XR handler is a plain function: `xrFrame(dt, frameLike, refSpaceLike)`.
- **`src/game/game.js`** — **TennisGame**, all of the game logic. No DOM, and it runs in Node.
  - Each step, in order: racket rig → toss → sweep the racket against the ball state at the start of the frame, then step the ball to the contact, resolve the impact and fly the rest of the frame → ball events to the referee → AI updates and their actions → point state machine.
  - Match, rally practice and serve practice modes.
  - Exposes `playerBounds`, `spawnRequest` / `spawnDone()`, `skip()`, `configure()` (live settings changes) and `restart()`.
  - Emits plain events plus a versioned `board` for the scoreboards.
- **`src/game/humanShell.js`** — turns rig-local tracked input into world poses.
  - Locomotion: off-hand stick moves, racket-hand stick turns, inside `game.playerBounds`.
  - Snap turns and teleports reset the racket and toss tracking.
  - Spawns happen behind a fade: fade out → teleport → `spawnDone` → fade in.
  - The headset, the fake-XR mode and RobotHuman all go through this one class.
- **`src/game/robotHuman.js`** — **RobotHuman**, a scripted player that writes XRInput-shaped data.
  - Moves with the stick through Locomotion.
  - Plans each return with `predict()` and `solveShotByClearance`.
  - Solves the racket face and speed numerically through `resolveImpact`, feeding the spin it actually produces back into the solver until the two agree.
  - Swings on a constant-twist arc and converts racket poses to grip poses with the inverse mount.
  - Serves by holding the trigger, lifting and releasing, so the real ServeToss decides the toss.
- **`src/game/presenter.js`** — turns game state and events into what you see, hear and feel.
  - Visuals: BallView; the bodies (far player, plus the near player in the exhibition); the racket mesh and off-hand glove.
  - Held ball: drawn at `toss.ballPosition()` for the human, or at `body.tossHand()` while the AI's `pose.ballInHand` is set.
  - Scoreboard: repainted only when `board.version` changes, never on the frame of a hit.
  - There is also a second view of the same scoreboard texture on the right side wall, about 17 m from the player instead of 31 m. It costs one extra draw call.
  - Callouts coloured by tone, bounce marks oriented by velocity, and a pulsing ring around close calls.
  - Audio (hits, bounces, net, crowd, hush, umpire voice), haptics, crowd cheer, and an audio listener updated only when the head moves.
  - A minimum on-screen ball size, used for desktop views only.
- **`src/game/broadcastCamera.js`** — the exhibition's TV director, plus `HeadCamera` for `?fp=1`.
- **`src/game/opponent.js`** — the only place that imports `AIPlayer`.
- **`src/app/fakeXR.js`** — a fake XRFrame with input sources, xr-standard gamepads and haptic actuators, driven by RobotHuman, with a scripted opening sequence.
- **`src/app/scoreBug.js`** — the desktop TV score bug.
- **`test/game.test.js`** (9 tests), **`test/robotHuman.test.js`** (7 tests).
- **`tools/shoot.mjs`** — Playwright screenshots and assertions.
- **`README.md`** — modelled on cricketvr's README.

I used a temporary stand-in brain while src/ai was unfinished. It has been deleted.

## Edits to other workers' files

**None.** Every interface between modules fitted as documented. Things other workers may want to act on are listed under known issues.

## How each mode works

### Headset

Each XR frame runs:
1. XRInput reads the controllers and head.
2. B or Y on either controller opens or closes the pause menu. The laser is on the racket hand's aim pose; if that hand is untracked, the other hand takes over. Hovering an item gives a light haptic tick.
3. With the menu closed, A or X calls `game.skip()`: re-centre while waiting to serve, skip the pause after a point, or restart after match point.
4. HumanShell turns the input into world poses and moves the player.
5. `game.step(min(dt, 1/30))`.
6. Vignette and fade update.
7. Presenter.

Positions and serving:
- **Spawn spots.** When serving, your head is placed at x = ±1.0, z = 12.335. When receiving, at x = ±3.0, z = 12.885. After a fault you stay where you are, unless you have walked out of the legal serving area.
- **Foot-fault rule.** While you serve, your head is held behind the baseline on the correct half, even if you push the stick toward the net.
- **Serve toss.** It goes through ServeToss, with or without assist per your setting. If the ball touches the ground, or nobody hits it within 4 s, it returns to your hand with no fault.
- **CPU serve timing.** The CPU serves only when you have been in place for 1.2 s, you are free to act, and any CPU receiver reports `readyToReceive`.

Calls and voice:
- **Callouts:** FAULT, LET, OUT, NET, `ACE · 187 km/h`, WINNER, BREAK, GAME, SET, GAME SET & MATCH.
- **Before the serve:** DEUCE, ADVANTAGE, BREAK POINT, SET POINT, MATCH POINT.
- **Close calls** add a sub-line such as "2 cm out".
- **Umpire voice:** says Fault, Out or Let immediately, and the score about 1 s after each point ("Thirty–fifteen", "Game You").

Crowd:
- Hushes before every serve.
- Applause scales with excitement: rally length, aces, winners, break points and sets.
- Groans at a double fault and gasps at a net cord.

Session behaviour:
- **First session.** Shows a MOVE / SWING / SERVE / PAUSE how-to sequence, once per device. All hand references swap for left-handers.
- **Losing focus.** Pauses the game and opens the menu.
- **Menu settings.** Apply immediately. A surface change happens behind a fade. Changing the mode or match length restarts the match.

### Rally practice

The cooperative AI starts each rally with `beginFeed`. The game treats the feed as a rally ball that must land in your half. A new feed follows 1.5 s after the ball dies. The board shows the current rally count and your best.

### Serve practice

You always serve, alternating deuce and ad. Points are played out but not scored. The board shows serves in out of total, the percentage, your best speed, and the last speed.

### Desktop exhibition

- **Players.** Two AI players, the fictional "Lindqvist" and "Okafor", both at pro level, play through the same TennisGame.
- **Camera.** High behind the near baseline, in front of the stand's canopy, tracking smoothly. Between points it sometimes cuts to beside the net, the umpire's chair, or a close-up of the server. A close call cuts to a top-down view of the mark.
- **Graphics.** The TV score bug, and callouts as a lower-third.
- **Timing.** The sim runs in fixed 1/90 s sub-steps. A new match starts 10 s after match point.
- **Landing page.** With the settings panel open, the picture is shifted so the court sits beside the panel. The VR button is greyed out when no headset is available.

### Debug modes

- `?robot=1` and `?fp=1`: RobotHuman on the near side through the real pipeline, optionally seen from its eyes.
- `?fakexr=1`: the real XR handler, fed by the scripted fake frame.

## Test results

**`game.test.js`**
- **AI vs AI, best of one, seeds 1–3.** Every match completes with a valid set score. Each event is checked against a separate MatchScore that the test keeps itself:
  - the right player serves, from the right side, standing on the correct side of the centre mark;
  - every decision follows a serve;
  - a fault is always followed by a second serve;
  - a double fault happens only on a second serve;
  - every score update matches the test's own count.

  There is a hard step limit, and the AI never launched the ball from a position away from the real ball.
- **Scripted server.** Feeds this exact sequence and checks every ruling and the final score:

  | Serve | Ruling |
  |---|---|
  | out | FAULT |
  | out | DOUBLE FAULT, point to the receiver |
  | net | FAULT |
  | in | point |
  | let | LET |
  | let | LET, same serve number |
  | in | point |

- **Rally practice.** The counter reaches at least 6. When the robot stops returning, the ball dies and a new feed arrives in under 5 s.
- **Serve practice.** At least 6 serves; sides alternate; no score is kept; the stats line shows.
- **Pause** freezes the clock, the ball and the state.
- **Settings changed mid-match** (surface, difficulty, hand, grip trims, swing power, toss assist) keep the match running. Mode and match-length changes restart it cleanly.
- `game.step` timing assertions.

**`robotHuman.test.js`**
- The impact solver's residual is under 0.02 m/s.
- **Full match against the club AI**, through the real pipeline. Thresholds checked:
  - the robot wins at least 8 points;
  - at least 50 % of serves and at least 60 % of comfortable groundstrokes land in;
  - rallies of 4 or more shots occur;
  - ball speeds and spins are plausible;
  - every contact produces a haptic event.
- **Dropped toss** returns to the hand with no fault, and the first serve follows.
- **Serve bounds.** The head stays behind z = 12.035 on the correct half, even while the robot pushes the stick toward the net.
- **Tracking loss** hides the racket and does not break the game.
- **Left-handed** play works through the same pipeline.
- **The far AI** receives `opponentPosition` = the human's head projected to the ground.

**Measured, final AI**

| | Score | Rallies | Serves | Shots |
|---|---|---|---|---|
| Robot vs club AI, seed 21 | 6–0 | longest 35 | 12/12 in, best 156 km/h | 114/114 comfortable groundstrokes in |
| Robot vs club AI, seed 3 | 6–0 | longest 64 | 12/12 in | 184/184 comfortable groundstrokes in |
| AI vs AI, pro, seed 3 | 3–6 | longest 11 | up to 200 km/h; 18 faults, 2 double faults, 1 let, 4 aces | — |

Robot shot quality:
- Groundstrokes: 65–142 km/h (median 109), topspin median about 1580 rpm, racket-head speed median about 78 km/h.
- Serves: 108–156 km/h.

## Browser verification

All runs were in headless Chromium through Playwright, which renders with software GL.

**Scenarios run** with `tools/shoot.mjs`:
- the landing page;
- the exhibition on hard, clay and grass, capturing the serve toss, a rally hit and a callout;
- the robot in broadcast view;
- first-person on all three surfaces;
- the fake-XR run;
- session start/end, twice;
- two fast-forwarded long runs: the exhibition (303 s of match time, 20 points) and the robot (302 s, 15 points).

**Every scenario:** no console errors or warnings from the app, no page errors, an empty `__tvr.lastError`, and points and the score kept advancing.

**What the fake-XR run proved.** Every scripted step ran: walk forward, snap turn right, snap turn back, open the menu with Y, aim the laser, pull the trigger, close the menu. The menu click changed the surface from hard to clay, behind the fade. Haptic pulses reached the fake actuator (6). The racket hit the ball through XRInput (2 hits).

**What it does not exercise:**
- a real XRSession or reference space;
- three's XR camera and per-eye projection;
- real controller tracking noise and latency;
- Quest frame timing and foveation;
- real haptics, WebAudio and speech on the device;
- Quest CPU and GPU cost.

**Production build:** 66 modules, 907 kB of JavaScript (263 kB gzipped). It loads from `vite preview` and plays points with no errors.

## Measured cost

**Draw calls and triangles** (from `renderer.info`, per render):

| View | Draw calls | Triangles |
|---|---|---|
| Exhibition | 12–24 | 75k–92k |
| VR view, one eye (fake XR) | 19–24 | about 84k |
| VR view, both eyes, estimated (no multiview) | about 40–48 | about 170k |
| Robot first-person | 15–16 | about 76k |

All of these are inside the budget of 120 draw calls and 250k triangles.

**Time per call** in Node, on this machine, with the final AI:

| Call | Median | p90 | p99 | p99.9 | Max |
|---|---|---|---|---|---|
| `BallSim.step(1/72)` | 2.3 µs | — | — | — | — |
| Exhibition `game.step`, 2 AIs | 2.0 µs | 3.6 µs | 0.15 ms | 0.88 ms | 6.6 ms |
| Headset path: `HumanShell.update` + `game.step` | 2.9 µs | 5.9 µs | 0.24 ms | 0.92 ms | 4.1 ms |

The occasional spikes are the AI planning a shot: it predicts the ball and solves a shot when something happens.

**Memory allocation.** I counted garbage collections with a 1 MB young generation:
- My code adds essentially nothing per frame. With the AIs stubbed out, `TennisGame.step` allocates the same as `BallSim.step` alone, and almost all of HumanShell's share is `Locomotion.update` (about 300 B per frame).
- The remaining short-lived garbage comes from other modules:

  | Source | Garbage per frame |
  |---|---|
  | `BallSim.step` (RK4 stepper) | about 1.9 KB (about 300 B per 2 ms sub-step) |
  | AI brain | about 0.5–1.4 KB |
  | `RacketRig.update` | about 90 B |
  | `ServeToss.update` | about 115 B |
  | `sweepBall` | about 60 B |

  In the RK4 stepper this is V8 boxing numbers; caching `useEnv` alone only brings it down to about 230 B per sub-step. Expect occasional minor garbage collections, each well under 1 ms.

**No DOM writes per frame**: the score bug and status line only change on events. **Canvas textures are repainted only when they change.**

## Screenshots (the 8 best)

All are in /tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/shots/game/:
1. `exh-hard-serve-toss.png` — broadcast view, the far player tossing, the score bug.
2. `exh-grass-rally-hit.png` — grass rally at the moment of contact; both scoreboards current (the side-wall board is visible).
3. `exh-clay-rally-hit.png` — clay rally, the near player at contact.
4. `fp-hard-incoming.png` — first person, the closest thing to the VR view: the ball and its shadow coming at you.
5. `fakexr-menu.png` — the in-VR pause menu with the laser and hover highlight, driven through the real XR handler.
6. `exh-close-call.png` — the close-call replay: top-down on the mark, with the ring.
7. `landing-panel.png` — the landing page: court framed beside the panel, VR button greyed out.
8. `exh-scoreboard-late.png` — mid-match: the in-world board and the score bug agree.

Also there:
- `fakexr-hit.png` (the comfort vignette while moving);
- `robot-hit.png`;
- `fp-serve-toss.png`;
- `fp-*-hit.png` and `fp-*-incoming.png`;
- `exh-*` for each surface.

## Known issues, worst first (against the "professional game" bar)

1. **Never run on a Quest.** Unverified:
   - racket alignment and feel;
   - comfort of the thumbstick movement;
   - serve toss timing;
   - haptic strength;
   - speech and audio on the device;
   - holding 72/90 Hz.

   This is the biggest risk.
2. **Shot-planning spikes.** On this desktop the AI's shot planning (ball prediction plus shot solve) takes up to 4–7 ms (p99.9 about 0.9 ms). The Quest's CPU is several times slower, so it could drop a frame at the moment the CPU commits to a shot. This is inside the AI and physics modules.
3. **Short-lived garbage of a few KB per frame**, from flight.js and the AI. It means periodic small garbage collections. This is inside the physics and AI modules.
4. **RobotHuman is far steadier than a person.** It lands about 100 % of comfortable shots and beat the club AI 6–0. The robot tests prove that the human pipeline works; they say nothing about how hard a match will feel for a real player. That needs headset play-testing (and possibly AI tuning).
5. **No hand on the grip.** The VR player has no body; the racket floats where the controller is and the off hand is a glove. That is standard for VR sports games, but a hand on the grip would look more finished.
6. **The `?robot=1` broadcast view shows a floating racket and glove.** This is a debug view of a VR player, who has no body. The first-person camera is only an approximation of where a player would look.
7. **Forgiving by design.**
   - A missed swing at your own toss is not a fault.
   - The players never change ends; you always play the near half.
8. **Physics notes from the AI report.** Kick serves have limited dip (Magnus lift is capped at 0.35), and rally bounces sit a little low. These were not changed.

## Suggestions for the next polish pass

- **On a headset:** tune the default grip trims, the toss-assist strength and the haptic curves. Check the callout distance and size, and the spawn yaw.
- **Planning spikes:** spread the AI's shot solve over several frames, or move it to a worker thread.
- **Physics garbage:** hold the flight state in a Float64Array.
- **Close calls in VR:** a replay panel, reusing the close-call ring and the bounce marks.
- **Hands:** a hand model wrapped around the racket grip. Optionally, footstep sounds for the AI (`GameAudio.step()` exists).
- **Racket alignment:** a short in-VR helper ("hold the face flat, press A") that sets the roll and pitch trims.
- **Desktop:** an action replay of the last point between points.
