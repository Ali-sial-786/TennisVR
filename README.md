# TennisVR

Real tennis in WebXR for Meta Quest 3 / 3S. Your controller is the racket:
every forehand, slice and serve is your own swing, the ball flies with real
drag, spin and bounce, and you move around a full show court with the
thumbstick against a CPU opponent who plays like a real player. Plain
three.js ES modules, no other runtime dependencies, and no asset files:
the court, crowd, players, textures and sounds are all generated in code.

On a desktop browser the same page plays an AI-vs-AI exhibition match
behind the landing panel, with a TV-style camera.

## How the physics is real

Everything the ball does comes from the same simulator, whether you, the
CPU or the shot planner is asking (`src/physics/`):

- **Flight.** Gravity, aerodynamic drag with C_D = 0.55 and Magnus lift with
  C_L = S/(2S + 1) capped at 0.35 (S = Rω/v, Cross & Lindsey), and spin
  decay dω/dt = −0.0067·v·ω. Integrated with RK4 at ≤ 2 ms sub-steps. It
  reproduces Cross's published trajectory tables to within 1.3 %. Topspin dips,
  slice floats, and sidespin curves.
- **Bounce.** Cross's grip-slip model in 3D. A flat ball skids and a topspin
  ball grips and kicks on. Slice skids, loses pace and stays low, and a kick
  serve jumps sideways. The vertical COR falls with impact speed. The three
  surfaces differ only in their numbers: hard COR 0.80 / μ 0.60, clay 0.83 /
  0.75, grass 0.78 / 0.58. That gives ITF court pace ratings of 42 (medium-fast),
  23 (slow) and 47 (fast). An ITF drop test rebounds 1.405 m (the spec is 1.35–1.47).
- **Net.** The band, cable, mesh and posts are real colliders. A ball that
  clips the tape can trickle over or fall back depending on its spin, and the
  mesh kills a ball dead.
- **Racket.** A 27 in, 320 g frame with 32.5 cm balance, 320 kg·cm²
  swingweight and a 100 in² head. Contact is swept continuously between
  frames, so a 55 m/s ball can't pass through a 35 m/s racket head at 72 Hz. The
  impact uses the free racket's effective mass at the exact contact point (the
  hand can't add mass in a 4 ms dwell), a ball–string COR of 0.85 that drops
  toward the frame, and string friction and snap-back for spin. A centred hit
  comes off much faster than the same swing off the tip or the throat. The
  racket's velocity comes from world poses, so running into a shot adds pace.
- **Feel.** Each contact sends a haptic pulse shaped by the impact. A clean
  hit is a short crisp tap; off-centre hits buzz longer and frame hits jar.
- **The CPU plays the same physics.** Every CPU shot is a launch velocity
  solved through the real flight model (`shotSolver.js`), with humanly
  possible speed and spin. It misses because of its execution error, not
  because a script decides it should.

## Controls (in the headset)

| Do this | To |
| --- | --- |
| Off-hand thumbstick | Move around the court, relative to where you look (a full tilt is a sprint of about 6.5 m/s) |
| Racket-hand thumbstick | Snap turn (30° or 45°) or smooth turn |
| Swing the racket-hand controller | Play a stroke. Every shot is your real swing |
| Serve | The ball sits in your off hand. Lift it and let go (holding trigger or grip is optional), then hit it on the way down. A dropped toss comes back to your hand with no fault. |
| B / Y | Pause menu. Point with the racket hand and pull the trigger. |
| A / X | Re-centre to your spot, or skip the wait after a point |

Left-handed players set *Racket hand: Left* and every hand role swaps. The
settings panel (and the in-VR menu) also has the grip alignment trims (roll,
pitch, slide along the handle), swing power, toss assist, turning style,
comfort vignette, volume and the umpire voice.

## Play on a Quest

```bash
npm install
npm run dev
```

Open the printed `https://<your-computer-ip>:5173` address in the Quest
Browser, accept the self-signed certificate warning, and press **Enter VR**.
WebXR needs a secure page, which is why the dev server uses HTTPS on your LAN.
Clear a space of about 2 × 2 m. `npm run build` makes a static `dist/` that
you can host anywhere over HTTPS.

## Modes

- **Match vs CPU.** Standard scoring: one set or best of three, a tiebreak at
  6–6, and correct serve rotation and sides. The opponent is Beginner, Club, Pro
  or Legend. A chair umpire calls the score before each serve, and there are
  line calls, lets, aces with the serve speed, and a crowd that hushes for the
  serve and reacts to the point.
- **Rally practice.** A cooperative partner feeds you a ball and rallies.
  The board counts the rally and your best.
- **Serve practice.** You serve every point, alternating deuce and ad. The
  board shows the last speed, how many landed in, and your best.
- **Desktop exhibition** (no headset). Two CPU players play a match, with a
  broadcast camera that follows the play and cuts to other angles between
  points, and a top-down replay of close line calls. Sound starts after the
  first click.

## Developer switches (URL parameters)

| Parameter | Effect |
| --- | --- |
| `?robot=1` | Puts **RobotHuman** on the near side of the desktop view. It is a scripted player that drives the *real* human pipeline: thumbstick through Locomotion, grip poses through the racket rig, sweep and impact, and the off hand and trigger through the serve toss. Add `&fp=1` to watch from its eyes. |
| `?fakexr=1` | Runs main.js's XR frame handler with a scripted fake `XRFrame`. It walks, snap-turns, opens the pause menu, clicks an item with the laser, then plays. |
| `?debug` | Exposes `window.__tvr` (game, stats: draw calls, triangles, fps, step time, last error). |
| `?seed=N` `?speed=K` `?server=near\|far` | Seeds the run, fast-forwards K sim steps per frame, or picks the first server. |
| `?surface=clay&difficulty=pro&mode=rally&hand=left …` | Presets any setting. |
| `?nopanel` `?capture` | Hides the landing panel, or keeps the drawing buffer for screenshots. |

## Project layout

| Path | What it is |
| --- | --- |
| `src/core/constants.js` | Court, ball, air and surfaces. One world frame: the net is z = 0, you play the z > 0 half. |
| `src/physics/` | Flight, bounce, net, ball simulator with prediction, shot solver. Pure; runs in Node. |
| `src/racket/` | Racket spec, controller → racket rig (One-Euro filtered), swept collision and impact physics, haptics, procedural mesh. |
| `src/player/` | XR input, thumbstick locomotion, comfort vignette and fades, serve toss, off-hand glove. |
| `src/game/score.js`, `referee.js` | Tennis scoring and the umpire and line judges. |
| `src/ai/` | The CPU player's brain: reaction, split step, movement, stroke and shot choice, errors, serve. |
| `src/character/` | The animated procedural player: locomotion, strokes, serve, IK, head tracking. |
| `src/world/` | The show court, net, stands with an instanced crowd, sky, bounce marks, ball view. |
| `src/ui/`, `src/audio/` | Settings, scoreboard, callouts, VR menu; synthesised sound and the umpire voice. |
| `src/game/game.js` | **TennisGame**: all game logic and the point state machine. No DOM; the same code in VR, on desktop and in tests. |
| `src/game/humanShell.js` | Turns tracked input into world poses, moves the player and carries out spawns behind a fade. |
| `src/game/presenter.js` | Game state and events → meshes, scoreboard, callouts, sound, haptics, crowd. |
| `src/game/robotHuman.js` | The scripted human used by the tests, `?robot=1` and `?fakexr=1`. |
| `src/game/broadcastCamera.js` | The exhibition's TV director, and the robot's first-person camera. |
| `src/main.js` | Browser entry: renderer, WebXR session, the frame loop, menu and settings wiring. |
| `src/app/` | Fake-XR driver and the desktop score bug. |
| `tools/shoot.mjs` | Playwright smoke test and screenshots of every mode (see below). |
| `test/` | `node --test` unit and end-to-end tests. |

## Tests

```bash
npm test                                             # everything
node --test test/game.test.js test/robotHuman.test.js # the whole game, headless
```

`game.test.js` plays complete AI-vs-AI matches at several seeds and checks
every event against an independent score keeper: serve order and sides,
faults, second serves, double faults and replayed lets (via a scripted
server), the practice modes, pause, and settings changed mid-match.
`robotHuman.test.js` has RobotHuman play a full match against the CPU
through the real human pipeline. It checks that the robot wins points, that
at least 50 % of its serves and 60 % of its comfortable groundstrokes go in,
and that its shot speeds and spins are realistic. It also covers the
dropped-toss retry, the foot-fault bounds while serving, controller tracking
loss and a left-hander.

Browser smoke test with screenshots (Chromium via Playwright, software GL):

```bash
NO_SSL=1 npx vite --port 5201 &
node tools/shoot.mjs --base http://localhost:5201 --out shots
```

It fails on any console error or warning from the app, a page error, a
recorded frame error, or a match that stops scoring.

Nothing here has been tested on a physical headset by the automated checks;
the XR path is exercised through the fake-XR mode.
