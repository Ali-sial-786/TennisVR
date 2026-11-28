# TennisVR — build status

The game is complete and plays end to end. See the top-level README for what
it is, how to run it and what to check on a first headset session.

## Verified

- `npm test`: 262 tests pass (physics, racket, rules, AI, character, VR shell,
  full headless matches through the real human pipeline, performance guards).
- `NO_SSL=1 npx vite build` succeeds; the built page loads and plays.
- `node tools/shoot.mjs` (headless Chromium): exhibition on all three
  surfaces, robot human, first-person, the scripted fake-XR run (move, snap
  turn, pause menu, racket setup, serve and hit), session start/end, the
  graphics governor and two soak runs pass with no console or page errors.
- `npm run xr-emu` (headless Chromium): the game has run in a genuine,
  emulated WebXR session (Meta's Immersive Web Emulation Runtime emulating a
  Quest 3 with Touch Plus controllers), entered through the real Enter VR
  button and played by RobotHuman through the real XRInputSource / Gamepad
  objects: stereo rendering on the WebXR Layers path, walking, snap turns,
  the pause menu and racket setup by laser, serves and rallies over minutes
  of play, haptics, the system menu pausing the game, Exit VR and re-entry,
  the frame-rate governor stepping through the real session; plus the
  per-frame CPU cost under 4× / 6× CPU throttling. See
  `docs/dev/reports/xr-emu.md`.

## Not verified

**Nothing has run on a physical headset.** Racket alignment and feel,
locomotion comfort, toss timing, haptics, audio and speech on the device, and
real Quest frame rate are unknown. The emulated session proves the WebXR
plumbing, not any of these: it has no tracking noise or latency, no real
compositor, software GL instead of the Quest GPU, and nobody to feel it. The
README's "Your first session on the headset" section lists what to check and
which setting to change for each.

The physics and animation research could search the web but not open pages
from the build environment; numbers tagged [MEM] / [M] in
`docs/dev/research/` are unverified. Flight is validated against Cross's
published trajectory tables, the ITF drop test and court pace bands; the
racket-impact and net-cord constants rest on weaker sources.

## Known gaps

- Players never change ends (the human always plays the near half).
- A missed swing at your own toss is not a fault (forgiving by design).
- The animated body still allocates about 2 KB per frame (short-lived).
- Kick serves clear the net by less than real ones at the same speed and spin.

## Where things are

- `docs/dev/SPEC.md` — the module contract the build was coded against.
- `docs/dev/INTEGRATION.md` — the game-flow design.
- `docs/dev/research/` — physics and biomechanics references.
- `docs/dev/reports/` — each worker's API summary, findings and measurements
  (`vr.md` and `perf.md` are the most useful for further tuning).
  Paths inside these files that point at a scratchpad refer to copies in this folder.
