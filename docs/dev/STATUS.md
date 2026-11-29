# TennisVR — build status

The game is complete and plays end to end. See the top-level README for what
it is, how to run it and what to check on a first headset session.

## Verified

- `npm test`: 276 tests pass (physics, racket, rules, AI, character, VR shell,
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

## Hands and the courtside speed display

- **Hands** (`src/player/hands.js`): the white mitts with a blue blob cuff
  are replaced by bare hands in a skin tone (palm loft with heel, hollow and
  hypothenar pad; one continuous tapered tube per finger and thumb with
  rounded joints, knuckle bulge, nails; thenar and thumb web) ending in a
  closed, ribbed towelling sweatband with the event emblem. The fingers are
  posed by a contact solver (each joint flexes until it touches the handle
  or the ball, within joint limits). Poses: `grip` on the handle, `hold`
  cupping the ball, and a new `open` hand; the off hand swaps open / cupped
  on the same mesh (`setHandPose`) when the ball is in it. Still one draw
  call per hand (2 in all, as before); 2,762 triangles each (was 3,010 grip
  and 1,946 hold); one shared 256 × 128 texture; MeshStandardMaterial under
  the scene's hemisphere + sun. `BALL_OFFSET` and the grip mount are
  unchanged, so the toss and the racket are untouched. Preview:
  `tools/hands-preview.html` (`?set=angles`).
- **Speed display** (`src/ui/speedBoard.js`): an LED board 1.6 m × 0.6 m on
  a post in front of the umpire chair (near side of the net, ~13 m from the
  near baseline, digits 0.45 m ≈ 2° tall), its own 256 × 96 canvas (one
  draw call; the housing is in the merged venue mesh and its baked shadow).
  It shows the last serve for either player and your groundstrokes' speed
  and spin, and repaints only when the readout changes, at a moment clear of
  your contact (`speedBoardSafe`: 0.2 s after any hit, never during your
  toss, never with a ball coming at you, mid-rally only with your shot on
  the far half going away). A queue keeps the CPU's serve on the board when
  you return it, and holds each readout 0.6–1.5 s. The big scoreboard rule
  is unchanged. `tools/xr-emu.mjs` now allows this one 256 × 96 upload
  during play, and only in that window.
- A first-person frame (fake XR, looking at both hands): 18 → 19 draw calls
  (the speed display), 102.2k → 102.8k triangles.

## Hands, second pass: fingers that follow the controller

- **Responsive fingers** (`src/player/hands.js`, `HandRig`): each hand is
  now one GPU-skinned mesh with 16 bones (palm, 3 per finger, 3 for the
  thumb). Off hand: index = analog trigger, middle / ring / little = grip,
  thumb = max(grip, 0.6 x trigger, 0.45 while the thumb touches the stick,
  A / B / X / Y or the thumbrest; `XRInput` now reports `thumb`), from
  relaxed-open to a loose fist, each input followed with a 25 ms time
  constant (95 % in 75 ms). With the serve ball in it, the hand blends into
  the ball cup over 0.12 s (smoothstep) and back out over 0.1 s as the toss
  leaves; while the ball is there no finger closes past touching it (a
  per-frame contact clamp in each finger's plane). Racket hand: stays on
  the handle; its index opens 14° up the handle when the trigger is
  released, and the fist tightens a few degrees with the grip; the relaxed
  pose is the wrapped one with every joint opened, so nothing reaches the
  handle at any value. The fingers keep following in the pause menu (real
  frame time). `HumanShell` passes the racket hand's trigger / grip
  (`racketButtons`) for this; the game ignores them.
- **Why skinning, not morph targets:** a phalanx blended linearly between
  two morph targets D apart shrinks by 1 − cos(D/2) half-way; open → fist is
  ~200° summed down a finger, so < 2 % shrink needs ~9 targets for the index,
  9 for the other fingers, ~5 for the thumb (~25 targets x 1.9k vertices x
  position + normal ≈ 1.5 MB of morph texture per hand), and the cup blend
  from an arbitrary button pose cannot be built from independent targets at
  all (open → cup shrinks a fingertip ~30 % half-way). Rigid bones keep
  every length at any blend and blend in joint-angle space, where the
  contact limits apply exactly. Cost: 16 mat4 uniforms per hand (1 KB, a
  uniform update; not three's SkinnedMesh, which re-uploads a bone texture
  every frame), two matrix fetches per vertex, ~15 matrix products per hand
  per frame, no allocation (tested: < 8 B / frame for both hands, measured
  ~0). Linear-blend skinning thins only the crease ring of a joint, by
  cos(dθ/2) for a flex dθ away from the bind pose (off hand bound in its
  cup, mid-way between open and fist; racket hand on the handle).
- **Wristband:** slimmer (5.8 x 4.2 cm, was 6.1 x 4.7), 7.7 cm long (was
  6.5), tapering 5 % toward the elbow, towelling down to a hem that rolls in
  to a recessed dish of skin in shadow: from your eye you see a cuff with the
  wrist going into it, then knuckles and handle, instead of the closed white
  oval. Checked in the preview and from the eye in fake-XR play (ready,
  forehand and backhand take-back, serve trophy).
- **Skin tone setting "Hands"** (Light, Fair, Medium (default, the previous
  tone), Tan, Brown, Deep): landing panel (Player), the VR menu's Game page
  beside Racket hand, `?handTone=`; saved like every setting. The vertex
  colours are now paint weights (palm, nail, shade) and the tone is four
  colour uniforms, so a change rebuilds and uploads nothing. The Game page
  now has 8 rows; the menu halves the gap between rows on an 8-row page so
  every row stays ≥ 84 px.
- **First use on the GPU:** `warmGPU()` (2D page only) now also draws the
  hidden hands once, shrunk to nothing, so their vertex buffers are uploaded
  with the program. `?debug`'s `__tvr.prof` now also counts buffer uploads
  (`bufferUploads`, `bufferEvents`, apart from the texture `events` the
  emulated run checks). Measured in the fake-XR session: before, 81 KB of
  hand vertex data went up three times mid-serve (the cupped geometry when
  the ball was put in the hand, and again at the toss and in the rally);
  now all 210 KB goes up at load and nothing after: no buffer upload,
  texture upload or shader link at the first visible hands, the first cup,
  the first trigger squeeze or the first toss (all 21 programs link at
  load). The hands preview with `?gl=1` counts 0 uploads and 0 links over
  120 frames of squeezing, cupping and tone changes.
- Budget: 2,932 triangles per hand (was 2,762), 1 draw call each, the same
  256 x 128 texture, no new texture.
- Tests: `test/hands.test.js` (monotonic in trigger / squeeze and within
  joint limits; no vertex more than 1 mm into the handle at any trigger /
  squeeze on a 9 x 9 grid with three trim sets, nor into the ball at any
  input x 11 cup-blend steps or frame by frame as the ball arrives; the cup
  completes within its time; allocation; the setting round-trips).
- Preview: `tools/hands-preview.html?set=strip|cup|play|tones|lefty`.

## Not verified

**Nothing has run on a physical headset.** Racket alignment and feel,
locomotion comfort, toss timing, haptics, audio and speech on the device,
how the hands, their finger response and the speed display look and feel through the lenses, and real Quest
frame rate are unknown. The emulated session proves the WebXR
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
