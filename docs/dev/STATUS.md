# TennisVR — build status

The game is complete and plays end to end. See the top-level README for what
it is, how to run it and what to check on a first headset session.

## State of the game after the closing pass

**Done.** A full WebXR tennis game for Quest 3 / 3S in the browser: real
ball physics (flight, bounce, net, racket impact), four Play styles from
Easy (the default) to Simulation, matches against four CPU opponents in
four lengths, rally and serve practice, the ball machine, four tournaments
with a draw and a trophy, three courts at three times of day, a chair umpire
with a voice, line calls and Hawk-Eye challenges, a living venue (the crowd,
and since round 9 line judges who signal close calls, an umpire who looks
at the tablet between points, ball kids who fetch balls from the net), a
ready step and a one-minute lesson, a coach that adapts its help, a session
report with a support code, and a landing page that works on a phone, a
desktop and the Quest browser. Every line of text a player needs in the
headset is at least 1.2° tall (secondary lines 1.0°), measured from the
code's constants (`node tools/text-sizes.mjs`, `docs/dev/reports/ui.md`).

**Verified without a headset.** `npm test` (771 tests after round 9's final
pass, all passing; the two timing tests can fail only under load: run them
alone), the screenshot smoke run (`tools/shoot.mjs`), the built site under
`/TennisVR/` (`tools/dist-check.mjs`) and the emulated headset runs (`npm
run xr-emu`). Everything below "Only a headset can
settle" in each round has not been seen on a real device.

**Unverified on hardware** (the owner's checklist: `docs/dev/DEVICE-TEST.md`,
15 minutes): the frame rate and the MSAA path a real Quest takes; the comfort
of the blink and the glide; the feel of the haptics; whether the racket's
default tilt matches a real grip; the swing cue's timing for a first-timer;
whether the text is as readable in the lenses as its angle says; how the
officials' signals and the ball kid's run read from the baseline.

**Closing pass and its fixes** (details: "Closing pass" and "Closing fixes"
at the end of this file; `docs/dev/reports/playability.md`).
- *The ladder on Easy* is real: Club and up play better against a person on
  Easy, so a novice wins about 3 points in 4 against the Beginner and fewer
  against each level up (Legend about 2 in 5).
- *Assisted* is the middle step between Easy and Light: the game moves you to
  the ball (Auto-move at your setting), the toss floats, the ball lights up
  when it is in reach, you aim, and a small swing zone grows for a
  struggler. A player who had chosen Assisted is told once (settings v8);
  Recover to centre and Auto side-step show only with Auto-move off.
- *Auto-move* is a hybrid: short moves glide (slowly, when the glide has you
  set 0.25 s before the moment a carry plans, AUTO_MOVE_HYBRID.early), long
  ones blink once, right after the opponent's hit; never a blink under 0.8 m;
  against Club and up a blink reaches a quick player's run (from where you
  stand at the net). Out-of-reach balls in the first session are back at
  round 9's level (246 vs 260 over 186 sessions; the closing pass 349).
- *The serve gate*: the CPU starts its serve only once you can see it coming:
  the fade clear >= 1 s (a re-centre included), no card up (match, intro,
  set break, tournament, the lesson, "Ready…") and >= 1 s after one, the
  menu or a pause, the score's caption up >= 1.6 s, you placed; at most 6 s
  of holding. Its routine still runs during the walk back: the point to the
  CPU's serve 6.65 s at the median (round 9: 11.1 s), every CPU toss >= 2 s
  after the caption came up, none with a card up.
- *The CPU at the net*: it follows an approach in only behind a shot that
  lands deep or wide, gets to a volley position and covers the line: the net
  player wins ~67 % (Pro, Legend; the closing pass 51 / 56 %).
- *Visuals*: court detail, the CPU's strings, the near crowd, the serve's
  racket drop, grass, the trophy, the PA cue, golden hour's fill; the
  vignette capped near the shot (0.2) and not drawn at that cap, where it
  is outside the view.
- `npm test`: 799 tests after the closing fixes, all passing.

**Final pass (two reviews of round 9).**
- *The coach's edge* (Easy helping your aim a little less for a player it no
  longer challenges) is no longer a hidden handicap in a first session: it
  may rise only on Easy, in an ordinary match (never a tournament, the
  lesson, the ball machine or a serve), against an opponent you have beaten
  on Easy, after "You're ready for more" for it and a new match against it
  anyway, and only from this match's 10th point (≥ 70 % won, ≥ 95 %
  contact, no help in use); it goes down a step every point it is not earned
  (to 0 under 55 % or 90 %), is 0 again at every match start and opponent,
  Play style, mode or tournament change and on "New player", is capped at
  half of round 9's (your shot keeps at most 12.5 %), says so once a match
  in a caption and on the Paused page ("Aim help: reduced"), and is in the
  report (COACH EDGE row: its highest value, the points its shots lost out
  or in the net). In a first match the club player again wins nearly every
  point on Easy: Easy is for learning; the answer for an able player is the
  suggestion to move up.
- The coach's suggestions name the button (*B / Y › …*); a tournament no
  longer uses up the session's one "want more help" suggestion.
- The ball machine's Slow and Medium balls are taken at 0.9-1.15 m (Slow was
  the highest ball, 1.52 m); the approach ball is playable from the
  baseline; the lob follows the Speed; bests are kept per pattern and speed
  (`tennisvr.drillBest.v2`).
- The end screen fits +15° to -25° (5 stat rows, the actions under the
  score, the advice wrapped); the set-break card stays under the far server
  and goes when they toss; no instruction-size note over the lesson; the
  menu draws over confetti; the trophy table follows a hand change.
- Audio: the cue tick and the drill's chime no longer take HRTF voices; a
  contact or bounce always gets one (the oldest non-contact voice, a 5 ms
  ramp); the stands ahead and behind differ again (a gain and a lowpass by
  facing).
- The venue's vertex shader uses 95 of the 256 uniform vectors GL ES 3.0
  guarantees (tested ≤ 200); if it ever fails to link, the officials become
  statues and the report says "GL officials static".
- `tools/dist-check.mjs` checks the built site under `/TennisVR/` (as GitHub
  Pages serves it); the build uses Rolldown's `codeSplitting`.

**Known issues.** The far scoreboard's names and digits are 0.65-0.85° from
the near baseline (the score caption before each serve repeats them at
1.56°); the first-person shadows are two meshes (a merge is left for later);
a ball kid's run is skipped when the pause after the point is too short (by
design: play never waits for it); the kneeling kid's legs swing rigidly in
the run (no new geometry); a scripted player standing still half a step off
the ball machine's line (no Auto-move, no step) reaches the lower slow ball
less often than the old chest-high one (a step to the ball, or Auto-move,
and it is 98 %); see each round's "still open" lines below for the rest.

## Verified

- `npm test`: 694 tests pass (round 8, counted from its own output: physics,
  racket, rules, AI, character, VR shell, full headless matches through the
  real human pipeline, the Play style with a sloppy scripted beginner, the
  menus, performance guards), about 6 minutes on a shared machine (two
  timing tests can fail only under load: run them alone).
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

## Play style pass (the owner's first headset report)

The owner's first play on a real headset: *"The game is unplayable; even on
easy mode it's hard to hit a serve or return."* The game was a strict
simulation (true-size racket and ball, the real impact, only a toss assist),
and every automated player solved the exact racket pose, so no test had
shown it. This pass is the response; none of it has been verified by me on a
physical headset. Design, tables and numbers: `docs/dev/reports/assist.md`.

- **Play style setting** `assist`: Assisted (`'full'`, the default for new
  installs and, through a version-3 settings migration, existing ones, until
  round 5 made Easy the default: a version-5 migration moved a stored
  Assisted to Easy once),
  Light, Simulation (`'off'`: the old game, bit-identical: seeded runs hash
  the same as on commit c2f7109, `test/assist.test.js`). On the landing
  panel, the first page of the VR pause menu, live mid-point. All tunables
  in one table per level, `ASSIST` in `src/game/assist.js`.
- **Contact**: the human's sweep tests the head against a 2.5× ball and
  counts near misses within 12 cm (along) / 16 cm (across) of the hoop and
  10 cm of the string plane while swinging; frame and throat touches become
  strings hits toward the centre (Light: 1.8×, 7 cm, softened rim hits).
  Swept (no tunnelling), both faces, allocation-free per frame.
- **Aim and serve**: the real impact, then a launch solved through the flight
  model with your direction, pace from your swing (floor to 108 km/h; serves
  to 150 km/h into the right box), the swing's spin sense, safe clearance;
  blended 80 % (Light 40 %) with your physical shot; a push always goes in, a
  wild swipe usually. A competent player's shots stay within 4° of its aim.
- **Toss**: on Assisted a trigger click (or any release) sends the ball to an
  ideal apex above the racket shoulder, ~1 s to the contact height.
- **Beginner feeds you** (with help on): 45-51 km/h at the bounce, 75-81 % of
  balls within 1 m of your forehand (was 31 %), p10 1.64-1.74 s to your
  contact (was 1.44 s), serves 71-83 km/h well inside the box (were 87-121,
  a tenth of them faults); Club and above and all AI-vs-AI play unchanged.
- **Cues**: a landing ring (one more instance of the bounce marks' draw: no
  extra draw call, time-sliced prediction) and on Assisted the ball glowing
  as it comes into reach; the first-serve hint explains the toss and where
  Racket setup › Align to my hand is.
- **Measured** with a sloppy scripted beginner (`test/helpers/sloppyHuman.js`:
  10 cm / 50 ms / 15° errors, 3-20 m/s swings, walking pace), 300 points each
  vs Beginner: Simulation contact 72 %, in 6 %, serve in 1 %, won 2 %; Light
  78 / 55 / 86 %, won 12 %; Assisted 91 / 96 / 100 %, rally 5.6, won 62 %;
  Assisted vs Club 90 / 92 / 100 %, won 26 %.
- Checks: `npm test` 334 pass; `NO_SSL=1 npx vite build` passes;
  `tools/shoot.mjs` every scenario passes (both soak runs now too: 8 and 13
  points); `npm run xr-emu -- --only serve,lefty` passes.

## Venue and interface pass (judged at headset density)

Every claim below was measured at the Quest 3's ~25 px/deg (1280 px over
51 deg) from the player's eye at the near baseline (z = 12.3, 1.7 m), in
headless Chromium with software GL; none of it has been seen through a
headset's lenses.

- **Ball against the backdrop** (`src/world/stadium.js`, `layout.js`,
  `crowd.js`): the back-wall logotype is tone-on-tone (fabric x 1.9), the
  light lettering stays on the side walls, and the first three rows behind
  each baseline are a dark sight-screen block (charcoal steps, dark seats,
  dark clothes). Ball contrast (Michelson, ball luma ~179) over a grid of
  28,350 ball positions behind and over the far court, seven eyes
  (1.5-1.9 m, up to 17 m behind the baseline), against the far wall:
  5th percentile 0.41 -> 0.70 (hard; 0.68-0.72 on clay, grass and
  the Performance venue), positions under 0.3 2.2 % -> 0.3 % (what is left
  is the net tape and posts in front of the wall), the minimum against the
  old lettering was 0.09-0.10; against the rows above it: 5th percentile 0.13 -> 0.46 (0.52 Performance), under 0.3 14.7 % ->
  1.2 %. The big board was raised so its lower edge (4.0 m) is above the band.
  Scripts and images: the scratchpad's `venue2/band.cjs`, `band.py`.
- **Boards** (`src/ui/scoreboard.js`, `speedBoard.js`, `layout.js`): every
  letter meant to be read from the baseline is >= 0.6 deg (test/venueUi.test.js
  computes it from the layout and the placement): big board 5.6 x 1.82 m at
  31.4 m, rows only (names 0.65 deg, games 0.82 deg, points 0.88 deg);
  side board (rows + info strip, strip 0.68 deg at 15.6 m); speed display
  words 0.62 deg (was 0.33), digits 1.9 deg. Long names condense sideways,
  never shrink; the strip drops the tag, then " · " parts.
- **Side scoreboard** fully visible: it now hangs 1.6 m in from the side wall
  (x = 7.55, y = 4.55) instead of x = 9.03 where the planter covered its
  lower-right corner; checked from seven spots behind the near baseline and
  the main TV camera, and by a test (all corners in front of the wall line,
  above 3.6 m).
- **Captions** (`src/ui/callout.js`, presenter): a lower-third 16 x 4 deg
  (BREAK POINT was 31 x 9 deg) at 17 deg below eye level, translucent,
  depth-tested (racket and hands in front), held back during your toss and
  while a ball is coming at you (calls older than 2.5 s are dropped), calls
  in capitals and notes in sentence case, the match card on one aligned grid
  with Longest rally as a full-width row. Its canvas is 512 x 320 with no
  mipmaps (640 KB per paint, was 1.7 MB) and is painted only when a caption
  starts at a safe moment; the serve hint has its own canvas painted once.
- **Crowd** (`src/world/crowd.js`, `figures.js`, `stadium.js`): 975
  spectators on every tier (Performance drew 550): 62-triangle figures
  (Quality / Balanced) or 28-triangle ones (Performance), still one draw
  call; faces painted in the shader; every head in the stadium, crowd and
  officials, turns toward the ball from one smoothed uniform (no uploads).
- **Pause menu** (`src/ui/pauseMenu.js`): Restart, Exit VR and the racket
  Reset ask for a second pull within 4 s; Restart moved to the bottom.
  `tools/xr-emu.mjs` now clicks Exit twice.
- **Uploads** (`src/world/marks.js`, `src/main.js`): bounce marks and clay
  dust read uniform arrays (no buffer upload per frame or per bounce);
  `warmGPU()` now also draws every hidden mesh once (vignette, close-call
  ring, caption, racket cap and grip), and `__tvr.prof` counts
  `bufferSubData` correctly.
  Measured in fake-XR sessions on hard, clay and grass (and clay and hard
  on the Performance venue), with the menu closed and a ball in play: 0
  shader links; texture uploads only the speed display's 256 x 96 (1-2 per
  session, in its window) and the far body's small bone texture; no vertex
  buffer upload from the venue or the interface (before, on clay: the marks'
  fade attribute on 81 frames, the 1024 x 320 caption twice and first draws
  of the vignette and the racket's cap). One remains, outside this pass: the
  far body's hand-pose vertex blend (`src/character/playerBody.js`, a
  partial `bufferSubData` on up to 60 frames in 50 s).
- **Lighting** (`src/world/ballView.js`, `court.js`, presenter): the ball's
  shadow is offset along the sun's ground direction (0.73 m per metre of
  height) and stretched by 1/sin(elevation); the players' blobs are
  stretched and moved along the sun; the court has a soft sun-side
  gradient, a satin highlight broken by wear and the antisolar glow on clay
  and grass, in the existing draw call.
- Checks: `npm test` 313 pass (`test/venueUi.test.js` is new: the 0.6 deg
  rule from layout and placement, names and strip fitting, the side board
  in front of the wall line, the backdrop contrast on every surface, the
  crowd per tier, the menu confirm, the caption rule, the shadows);
  `NO_SSL=1 npx vite build` passes; `npm run xr-emu -- --only
  prologue,serve` passes (Exit VR now takes the second pull);
  `tools/shoot.mjs` (no file watching): every scenario passes except the two
  soak runs' 8-points-in-fixed-time threshold (6 and 7 points: the CPU's
  longer rallies, not this pass).
- Draw calls and triangles, whole scene without culling (`venue2/budget.cjs`):
  Quality / Balanced 24 draws, 107.0k -> 105.1k triangles (venue 83.6k ->
  81.8k); Performance 23 draws, 79.7k -> 71.9k (venue 56.4k -> 48.5k, with
  975 spectators instead of 550). No new draw call. From the baseline at
  25 px/deg: 14 -> 15 draws (the side board is now in view), 92.7k -> 90.8k
  triangles; Performance 13 -> 14, 65.4k -> 57.5k.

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
  beside Racket hand (round 8: Hands is on Settings › Sound & display, the
  racket hand on Settings › Controls), `?handTone=`; saved like every setting. The vertex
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

## Independent audit and the fixes that followed

An independent reviewer judged the game at Quest pixel density (25 px/deg)
against commercial VR sports titles and ranked 15 findings. Fixed since:

- **Opponent body** (findings 1, 5): no pelvis pops in 15-minute matches at
  every level at 90 and 72 Hz (was 56-63 % of strokes at Club and above),
  pelvis never below 0.52 m, planted stance at most about 1.1 m, steps
  instead of stretching, running forehand/backhand, weight shifts, racket
  twirls and ball bounces between points, a continuous serve through the
  trophy position; racket-to-ball error at contact still 0. Locked by
  `test/characterMotion.test.js`. `PlayerBody.update` now allocates about
  10 B per call (was about 2.2 KB), with bit-identical poses.
- **CPU brain** (1, 2, 10): groundstrokes hit on the run 38 % -> 7-10 % at
  Club and Pro; net approaches on about 13 % of Pro points on hard and 21 %
  on grass (was near zero volleys); Beginner lands about 85 % of rally shots
  against a steady player (was 59 %). Locked by `test/aiBehaviour.test.js`.
- **Audio** (3, 4): impacts and crowd rebuilt from noise models, synthesised
  in idle time; stadium reverb send; limiter and ceiling (worst-case mix
  -4.8 dBFS, the old mix clipped); umpire voice primed and cancel-safe, with
  non-speech cues when no local voice exists; one naming scheme with named
  opponents. See `docs/dev/reports/audio.md`. Judged by analysis only.
- **Venue and interface** (6, 7, 8, 9, 11, 12, 14, 15): see the section
  below.

Not acted on: finding 13 (clay's vertical bounce). Clay is modelled with a
higher vertical restitution than hard court on purpose; this follows the
research notes in `docs/dev/research/physics.md`, whose sources could not be
opened from the build environment.

## Not verified

**Nothing has been verified by me on a physical headset.** The owner has
played it once (the report above, which the Play style pass answers); the
Play style itself has not been on a headset. Racket alignment and feel,
locomotion comfort, toss timing, haptics, how any of the sound actually sounds (it was judged by analysis, never by ear), speech on the device,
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
- Even on Assisted the sloppy scripted beginner misses 9 % of its rally swings
  (the ball passing more than ~15 cm above or below the frame) and 22 % of
  its serve swings (no penalty: a re-toss); how a real person's timing
  compares is unknown.
- Each CPU level still beats the one below in nearly every set (73-83 % of
  the points); the levels are distinct steps, not a fine ladder
  (`docs/dev/reports/ai.md`).
- Very low volleys while moving sideways fold the opponent's trunk for about
  0.1 s; some overhead leaps move the pelvis 2 cm in a frame.
- The far body's hand-pose blend sends a small partial vertex-buffer update
  on some frames during play.
- Kick serves clear the net by less than real ones at the same speed and spin.

## Where things are

- `docs/dev/archive/SPEC.md` — the module contract the build was first coded against (archived in round 9: stale).
- `docs/dev/archive/INTEGRATION.md` — the first game-flow design (archived in round 9: stale).
- `docs/dev/research/` — physics and biomechanics references.
- `docs/dev/reports/` — each worker's API summary, findings and measurements
  (`vr.md` and `perf.md` are the most useful for further tuning).
  Paths inside these files that point at a scratchpad refer to copies in this folder.

## Feel in the hands (controls, comfort, tracking, hit feedback)

Judged from WebXR facts, measured in Node (sloppy beginner, 300 points a
cell, seed 7) and in the emulated session; nothing felt on a headset.

- **Tracking checked, unchanged.** The racket is the grip space read in the
  XR frame (the runtime's predicted display time), so racket and ball are
  shown and collided for the same instant. A synthetic forehand (22 m/s head
  speed, 72/90 Hz, 1.5 mm / 0.3 deg tracking noise) through RacketRig: the
  One-Euro filter lags the head by <= 3 mm and the swing-speed reading is
  within 2 % (one-frame screw: the exact derivative of the swept motion, no
  spike from noise). Default trims checked against Meta's Touch Plus grip
  offset (iwer): controller pointing ahead, the racket leans 20 deg up from
  the ray (a hammer hold would be 45), face square, left hand the exact
  mirror (`test/feel.test.js`).
- **Contact-time window** (`racketPhysics` TIME_WINDOW, `ASSIST.*.contact`
  lookBack / lookAhead / maxJump; Assisted 30 / 20 ms, <= 0.30 m; Light 20 /
  10 ms, <= 0.18 m; Simulation none): when a swing misses in its frame, the
  same racket motion is swept against the ball as it was a moment earlier
  (late) or will be (early, only if the next frame would not meet it anyway:
  without that guard 60 % of all contacts were taken a frame early). The
  ball is launched from the strings; never across a bounce; swing only.
  Allocation-free when the ball is away; 6 % of Assisted contacts use it.
- **Hit feedback, same frame as the contact:** haptic patterns
  (`impactHaptics`: a crisp 12-22 ms tap scaled by impact speed; off-centre a
  ringing buzz after it; frame a double jolt with a felt gap; a rescued near
  miss or converted frame touch a soft dull thud), played frame-locked by
  `XRInput.pulse(hand, i, ms, pulses)` on `hapticActuators[0]`, else
  `vibrationActuator.pulse`, else `'dual-rumble'`. Hit sound: off-centre
  lower and less clean with a little frame ring, rescued hits duller. A
  110 ms impact puff on your strings (`src/racket/hitFlash.js`: one quad,
  one draw call only while it shows, uniforms only, in the scene from the
  start so `warmGPU()` prepares it).
- **Movement:** `moveDir` (stick relative to head or off-hand controller),
  `recover` (Assisted: after your shot, stick idle, a <= 2.2 m/s glide back
  toward the middle that ends on any stick input or the opponent's hit),
  `stance` (seated lifts the floor so the eyes are at 1.62 m at each spawn).
  New settings in `src/ui/settings.js` (defaults head / off / standing;
  `recover` was on until the interface pass, see below).
- **Serve:** a trigger or grip already held when the ball arrives no longer
  tosses on release (a grip-squeezer got surprise tosses); a new squeeze and
  let-go does.
- **Controllers:** `ControllerWatch` pauses on the menu with a note when a
  controller is gone for 0.6 s (which one, battery / wake), or when only bare
  hands are tracked ("played with the Touch controllers"), and says when they
  are back. Gamepad-less sources (bare hands) are no longer taken for a
  controller.
- **Measured** (Assisted vs Beginner, before -> after): contact 91 -> 95 %,
  landed in 96 -> 96 %, serve in 100 -> 100 % (serve swings that touch the
  toss 78 -> 86 %, re-tosses per service point 0.28 -> 0.16), rally 5.60 ->
  6.70, points won 62 -> 69 %. Light 78 -> 83 % contact, 55 -> 61 % in, won
  12 -> 15 %. Assisted vs Club 90 -> 93 % contact, won 26 -> 27 %.
  Simulation identical (fingerprints pinned). A beginner who never walks
  back after a shot: rally 5.75 -> 6.41 with `recover` on.
- Checks: `npm test` (+ `test/feel.test.js`), `NO_SSL=1 npx vite build`,
  `npm run xr-emu -- --only serve,lefty` pass (run against a dev server with
  HMR off: other people's edits reloaded the page mid-scenario).

## Graphics pass: people, hard court, roof

Judged from screenshots (headless Chromium, software GL; not seen in a
headset). Fixed, in order of how amateur they looked:

- **People on court** (`src/world/figures.js`): the umpire, line judges,
  ball kids, media and aisle walkers were faceted boxes. Now smooth-shaded
  tapered 6-sided limbs, round shoulders / elbows / knees, an 8-sided torso
  loft with rounded shoulders, rounded hands, shoes and cap peaks, an
  80-triangle head, and ground occlusion up the legs. Anyone 20 m or more
  from the near baseline, and everyone on the light venue, gets a lighter
  figure (5-sided capped limbs, no joint balls, 20-triangle head).
- **Hard court** (`src/world/court.js`): the cloudy 2-5 cm "denim" mottling
  is gone (canvas grain 0.08 -> 0.035, detail 0.1 / 0.05 -> 0.07 / 0.022 at
  a finer scale); long squeegee passes down the court instead.
- **Roof underside** (`src/world/stadium.js`): the black void over every
  stand now has bounce light (aSun > 1 is emission in the venue material,
  with no direct sun), purlins across the ribs and lit floodlight lenses.
- Cost: no new draw call, texture or full-screen pass; the venue program's
  cache key changed (`tennis-venue-v4`, still compiled in `warmGPU()`).
  Merged venue 20.1k -> 27.6k triangles (light venue 20.1k -> 24.1k); whole
  frames: exhibition 25 draws, 105.1k -> 112.6k; first person 24 draws,
  100.1k -> 107.6k; fake XR 20 draws, 96.6k -> 104.1k.
- Checks: `npm test` 356 pass (`test/venueLook.test.js` is new: outward,
  smooth limbs and torsos, per-figure budgets and LOD, only roof parts
  self-lit, merged-venue budget); `NO_SSL=1 npx vite build` passes;
  `tools/shoot.mjs` landing, exhibition, robot, firstPerson, fakexr pass;
  `xr-emu --only prologue,serve` passes (no upload or compile in play).

## Animation pass: serve, follow-through release, joint ranges

Judged from frames (headless Chromium; not seen in a headset) and measured
over seeded matches (`test/characterMotion.test.js`, `MOTION_STATS=1`).
`src/character/*` only.

- **Serve** (`strokes.js`): the trophy position had a straight arm held out
  behind (elbow ~145 deg, hand 0.55 m from the shoulder); now the elbow is
  bent ~90 deg with the racket up behind the head, then the racket drops
  behind the back (head 0.3-0.4 m below the hand, elbow < 70 deg) before it
  comes up to the ball. After contact the arm used to fold back to the
  shoulder (elbow ~12 deg); it now sweeps long and pronated across the body.
- **Release** (`playerBody.js`, `strokes.js`): the last 0.14 s of every
  stroke whipped the racket from the finish back to the ready position at
  30-35 m/s (faster than the hitting swing). Finishes are now held, and past
  `follow` the clip plays on by itself (keys bringing the racket round the
  off side to ready) while the base layer takes over over 0.4 s, with a
  slerp that keeps the short way round unless it would flip.
- **Joint ranges**: elbow flexion limited to 148 deg in the arm IK (was down
  to 11-13 deg interior); hip-shoulder separation capped at 58 deg in the
  stroke trunk (running strokes reached 84-87 deg); between points the body
  turns at <= 4.5 rad/s, eased, instead of the brain's 8 rad/s.
- **Look**: a flatter trapezius line and smaller sleeve caps (shoulders no
  longer read as balls), a deeper ready stance; windups compressed at most
  1.5x when a stroke starts late (was 1.8x).
- Measured over the four seeded matches, before -> after: racket head
  outside the swing 32-34 -> 14-25 m/s; hands 15-30 -> 11-16 m/s; frames
  with a hand > 7 m/s 161-400 -> 40-114; min elbow 11-27 -> 32 deg; max
  hip-shoulder separation 84-87 -> 65 deg. Unchanged: racket-to-ball at
  contact 6e-8 m, planted-foot frames sliding > 0.25 m/s ~0.05 %, stance
  <= 1.1 m, no pelvis pops, `update()` 7.7 B per call, 19 bones, same draw
  calls; body 8,000 -> 8,048 triangles.
- Tests: `characterMotion` now also checks speeds outside the swing, foot
  creep p99, elbow / spine / neck ranges; `character.test.js` checks the
  trophy and racket drop, and the pace back to ready after every stroke
  (both fail on the previous code).
- Still weakest: a lunge at a ball beyond reach can still pop the racket
  (excluded from the speed check); rushed windups are just faster, not more
  compact; the neck reaches ~89 deg on the chest when walking.

## Interface and first-session pass

Judged from screenshots of every screen (landing page at desktop and phone
width, every VR menu page, captions, cards) before changing anything. What
read as amateur or confusing to a newcomer, and what changed:

- **No real onboarding.** A first session was five 3-second captions in a
  row (16 deg wide, ~0.7 deg text, gone before you could act on them), then a
  match. Now a **warm-up lesson** (`src/ui/tutorial.js`) runs on the first
  entry and from the pause menu: move, turn, serve, forehand, backhand, each
  ticked off from what the game really reports (a 0.8 m walk, a 25 deg turn,
  a `serveSpeed` event, a human rally hit on the racket side, then one on the
  other side), with a tick, a pulse and applause; tips after two misses; A / X
  skips a step, End warm-up ends it; remembered in `tennisvr.warmup`
  (`?warmup=1|0` forces it; the fake-XR mode only with `?warmup=1`;
  `tools/xr-emu.mjs` marks it done). No game-logic change: it uses the
  practice modes (`game.configure({mode})`), holds the game still while you
  read (main.js ORs `warmup.holding` into `game.paused`), and aims the rally
  partner's feed at your backhand through the AI's existing public
  `opponentHanded`. Its panel is one 768 x 384 canvas on a 1.0 m plane at
  1.9 m (body text ~1.0 deg), repainted only between balls (never while a
  ball is live or you toss), a ghost while a ball is in play; one draw call
  while it runs, none after. RobotHuman got an opt-in `backhands` preference
  so a test can play the backhand step for real.
- **Match flow.** A match **intro card** (you vs the opponent, level,
  surface, format, Play style, who serves first) at every headset match
  start; the **summary** gained errors and first serves in, waits for you in
  the headset with an action strip ("A / X Play again · B / Y Menu"), comes
  back after the menu closes, and leaves with its match. The first menu page
  after match point is **Play again · Next opponent (one level up)**.
- **Pause menu** regrouped so nothing is crowded and Restart can't be hit
  from the first page: Paused (Resume · Play style · Match › · Controls &
  comfort › · Sound & display › · Racket setup › · Warm-up lesson · Exit),
  Match (Mode, Opponent, Surface, Length, Toss assist, Restart), Controls &
  comfort (Racket hand, Turn, Move toward, Move speed, Play standing/seated,
  Recover, Vignette: the movement worker's new settings fit here), Sound &
  display (Volume, Voice, Hands, Graphics). The three movement settings are
  on the landing page's *More settings* too. `recover` now defaults to **off**
  (motion you didn't ask for is a comfort risk nobody has felt in a headset);
  settings version 4 drops the `true` every v3 save wrote without anyone
  choosing it. `node tools/assist-stats.mjs` with it off gives the same
  Assisted vs Beginner row as above (contact 95 %, in 96 %, rally 6.70, won
  69 %: the scripted beginner walks back by itself; `--stays` measures one
  that doesn't). The session line moved out of
  the rows into the title block's status (two lines, 30 px), so the first
  page keeps 8 full-height buttons.
- **Captions and cards.** Captions are now a 512 x 128 canvas (256 KB per
  paint, was 640 KB); cards have their own 512 x 424 canvas, cropped to what
  they draw; fact cards (intro, practice bests) use a label column instead
  of squeezing values into 120 px. All three textures are warmed up front.
- **Landing page** (`index.html`): a headline and a two-sentence pitch
  instead of a paragraph; one obvious action: Enter VR when a headset is
  there, otherwise a "Play it on your Quest" card with the address to copy
  and *Watch the exhibition* (a disabled "VR NOT SUPPORTED" button was the
  page's main element on every desktop); a controller map (both Touch
  controllers, roles that swap with the racket hand); a three-step "what
  happens" list; the Play style as a segmented control with a live
  description; the match settings; everything else folded under *More
  settings*; hint text raised to 5:1 contrast; visible focus rings; works at
  390 px. The developer-only URL-parameter note is gone from the footer.

Checks: `npm test` 359 pass (new `test/warmup.test.js`: the whole lesson
played by RobotHuman through the real pipeline, side detection, skip / stop
/ tips, legibility, no paint in a rally, allocation; menu, intro and summary
tests extended in `test/vr.test.js`, `venueUi.test.js`). `NO_SSL=1 npx vite
build` passes. `tools/shoot.mjs` (new `warmup` scenario) passes every
scenario against a dev server without HMR; against the shared HMR server
other workers' edits reload the pages mid-scenario. Not seen on a headset:
whether the panel's place (20 deg to the off-hand side, 3 deg up) is right,
and whether a beginner's backhand really lands on the other side of the head.

## Animation pass 2: far balls, rushed strokes, neck, feet, kit detail

Judged from frames (headless Chromium, HEAD snapshot vs this tree; not seen
in a headset) and measured over the four seeded matches. `src/character/*`
and its two tests only.

- **Ball beyond reach** (`strokes.js`, `playerBody.js`): the wrist target was
  aimed at the ball itself, up to 2.5-6 arm lengths away, and the stroke
  fade flipped the racket the long way round (64 m/s in one frame). The
  contact is now pulled in to the reachable point on the way to the ball
  (saturating 16 cm past the stroke's reach window, after the lunge), the
  fade blends the racket with the same flip-safe slerp as the release, and
  the head looks at the real ball. Racket speed outside the swing with no
  frames excluded: 64 -> 17-21 m/s; peak acceleration 644 -> 250-320 g;
  wrist target at contact <= 1.23 arm lengths in a match (was up to 6).
- **Late strokes** (`strokes.js`): instead of the full windup played 1.5x
  faster, a stroke that starts with > 25 % of its windup gone takes a
  compact take-back (less shoulder turn, hand kept nearer the body), and one
  started after the take-back should have finished blocks (shorter, slower
  swing, face set early). Forehand 60 % late: windup racket speed 41 ->
  12 m/s, turn 82 -> 29 deg; backhand 85 % late 75 -> 29 m/s. Contact still
  exact (the hit comes from the game).
- **Neck** (`playerBody.js`, `skeleton.js`): looking at the ball walking
  between points turned the head ~89 deg on the chest. The neck now takes
  at most 70 deg, the trunk turns for the rest out of a stroke (within the
  hip-shoulder limit), and a walking player looks back at the court in
  glances rather than holding the look. Frames > 75 deg: 2000-3100 -> 0.
- **Feet** (`skeleton.js`, `locomotion.js`): a planted foot the leg could no
  longer reach was dragged toward the hip (15-19 frames a match > 0.25 m/s).
  It now comes up off the court (<= 3.5 m/s up, 1.2 m/s down) and the
  stepper picks it up at once (a short flight). Slide frames: 0 per match;
  heel lift works on a lightly loaded foot too.
- **Between points** (`poses.js`, `locomotion.js`): won/lost reactions have
  three variants each (fist pump, racket raised, quiet fist; slump with
  hands on hips, hand on the back of the cap, looking at the strings),
  picked by a fixed sequence (deterministic, no feedback into the game);
  serve-ready pose no longer has the racket 3-16 % beyond the arm's reach.
  The server still bounces the ball before every serve.
- **Kit and face** (`bodyMesh.js`, vertex colours only, same draw calls):
  shaded eye sockets and thicker brows, hair fading into the nape and
  thinning to sideburns, a cap logo, darker shirt side panels, a piped yoke
  seam across the back, shorts side stripe and hem band, a sock stripe.
  Body 8,052 -> 8,572 triangles (with racket 9,066 -> 9,586; that test's
  budget 9.5k -> 9.75k).
- Tests: `characterMotion` no longer excludes the far-ball frames and checks
  their racket speed, neck <= 76 deg, foot vertical speed; `character.test`
  adds a compact / block take-back test and a racket-speed bound for balls
  out of reach. `update()` still ~7.8 B per call, 19 bones, contact error 0.
- Still weakest: a ball 3 m above a serve / overhead contact leaves the hand
  at full stretch short of the planned point (the leap cannot rise that
  far; never happens in a match); a block 80 ms before contact holds the
  racket low by the hip, which reads abrupt; the hair still reads as a dark
  cap from behind; faces are flat-shaded at close range.

## Graphics pass 2: colour pipeline, contact shadows, court furniture

Judged from close-ups (`tools/world-preview.html`, new views `bench`,
`umpire`, `overhead`) and `tools/shoot.mjs` frames, headless Chromium with
software GL; not seen in a headset. `src/world/*` plus one line in
`src/main.js`.

- **Colour pipeline** (`src/world/grade.js`, new): a highlight-only tone
  curve installed as three's `CustomToneMapping`, so it runs inside every
  lit shader, also when three renders straight into the XR framebuffer
  (r187 `WebGLPrograms` tone-maps materials with `toneMapped` true when the
  target is null or an XR render target); no post pass. Identity below
  linear 0.74, then a hue-keeping roll-off: sunlit whites (lines, canopies,
  clouds) keep gradation instead of clipping. Not ACES / AgX / Neutral: they
  move the yellow ball and Neutral's toe darkens and re-saturates the navy
  windscreens behind it. Measured in the `vr` view, the dark backdrop and
  the court are unchanged (wall luminance 0.011 before and after), clouds
  0.372 -> 0.365. `main.js` calls `applyGrade(renderer)` in place of its two
  colour lines. Every interface material in `src/ui/*` and the presenter
  already had `toneMapped: false` (no UI edit needed); the ball now has it
  too (`ballView.js`), so its tuned colour never moves.
  `test/venueGrade.test.js` scans `src/ui`, the presenter and the ball for
  any material without it.
- **Bounce light**: the hemisphere's ground colour is the court's bounce
  per surface (blue-green / warm clay / green) at the old brightness, a
  uniform change on a surface swap. Sun 2.75 -> 2.95, sky 1.2 -> 1.12.
- **Contact occlusion**: the court's baked shadow texture's B channel (it
  was unused) darkens a 0.32 m band at the foot of every wall and soft
  patches under the chair, benches, coolers, racks, bins, line chairs, net
  posts and people, taking all of the sky light and 55 % of the sun there.
  The furniture's cast shadows and contact patches now come from
  `furnitureShadows()` beside the geometry. Windscreens shade up their
  height (0.84 -> 1 sky occlusion above the 0.35 m contact band).
- **Court furniture** (`src/world/furniture.js`, moved out of
  `stadium.js`): umpire chair with round legs on feet, a ring and back X
  brace, a deck, bevelled branded skirt with a capping rail, a pedestal seat
  with a reclined padded back and padded arms, a gooseneck mic, a ladder
  with round rungs and handrail loops, and a fabric canopy (arched, white
  on top, accent beneath, valance) on masts with stays. Benches: trestle
  frame, padded seat and reclined back with the logotype in its plane,
  armrests, towels, a canopy on posts with stays; drinks cooler with a lid,
  handle and bottles; a round bin; a towel rack with hung towels. Line
  chairs: tubular legs, padded seat and back. New builder parts:
  `bevelBox` (44 triangles, bevels that shade round), `roundBox`, `tube`,
  `polyTube`; on the light venue (`b.lod = 'low'`) they become plain boxes
  and 4-sided tubes.
- **Crowd**: no new triangles. Limb and torso normals are bent out from
  each part's axis, and the ambient on each person is stronger toward the
  open bowl (front 1.1, sides 0.8, back 0.5), so bodies model round in the
  shade instead of reading as flat-lit boxes (`tennis-crowd-v4`).
- **Clay**: the 2 cm canvas grain halved (0.14 -> 0.07), fine detail 0.22 ->
  0.15, fewer sprinkled grains: close up it reads as fine grit, not blotches.
- Cost: draw calls unchanged (exhibition 25, first person 24, fake XR 22).
  Merged venue 27.6k -> 30.9k triangles (light venue 24.1k -> 24.8k); whole
  frames +3.26k (exhibition 112.7k -> 116.0k, first person 107.6k ->
  110.9k, fake XR 104.3k -> 107.5k). Program keys changed
  (`tennis-ground-v3`, `tennis-crowd-v4`); everything still compiles in
  `warmGPU()`; no new texture.
- Checks: `test/venueGrade.test.js` (new: curve, chunk patch, UI materials
  opt out, bounce hue, bevel boxes closed and outward, furniture budgets per
  tier, shadow patches under every piece); venue budget in
  `venueLook.test.js` raised to 31.5k. `npm test`: everything in this area
  passes; two AI / assist fingerprint tests failed while
  `src/ai/profiles.js` was being edited by another worker.
  `NO_SSL=1 npx vite build` passes. `tools/shoot.mjs` exhibition,
  firstPerson, fakexr pass; `xr-emu --only prologue,serve` passes (no
  upload or shader link in play).
- Still weakest: the windscreens and the apron are still large flat-
  coloured areas; the props have no specular, so metal and plastic read
  alike; the hard court's 3 m tonal blotches show from high views
  (broadcast, overhead); the crowd's silhouettes are still boxes up close.

## Interface pass 2: end screen, menu feedback, landing QR, backhand step

- **End of match**: a broadcast-style end screen (1.3 m wide, 1.9 m away)
  replaces the plain stats grid: a winner banner (accent, or slate when you
  lose) with a trophy, the score set by set with tiebreak points, longest
  rally / surface / level / minutes, then the two players side by side with
  bars: total points, aces, double faults, 1st serve in, won on 1st / 2nd
  serve, winners, unforced errors, break points and net points (only when
  there were any), fastest serve. Two action chips: A / X Play again, B / Y
  Next opponent · Menu. Its own 1024 x 1152 canvas, painted once at match
  point, warmed in `warmGPU()`. Stats come from `src/ui/matchStats.js`
  (pure, fed every game event by the presenter, no per-event allocation;
  unforced = an out or net error off an incoming ball under 85 km/h).
- **Set break**: after a set that is not the last, with a person playing,
  the changeover is 8 s (`GAME.setBreak`, was 4) and a transient card shows
  the set score and five numbers; it waits for the calls to clear and is
  dropped if the next point starts. Practice session cards are now one big
  number and three tiles.
- **VR menu**: an icon on every row (`src/ui/icons.js`, 32 canvas-stroke
  icons), the pointed row lit, and a pulled row (or a stepper's − / +)
  presses in through a shader uniform (no repaint), with a soft click and a
  0.24 / 14 ms haptic tick. Shared type and colours in `src/ui/theme.js`.
- **Warm-up backhand**: counts by the racket face the ball met (game hit
  events carry `face`), so a backhand reached across the body counts; a
  forehand run round the ball gets a "That was a forehand!" tip and after
  three the step passes ("Good hitting!"). The panel moves to the racket
  side during that step; progress pills are brighter.
- **Landing page**: a QR code of the page's own address on the "Play it on
  your Quest" card (`src/ui/qr.js`: byte mode, versions 1–10, L/M, real
  mask penalty; hidden on touch phones), and a one-off still of the
  headset's view rendered from the near baseline a few seconds in (scaled
  for narrow screens).
- Checks: new `test/matchStats.test.js` (events add up over a whole AI
  match, tiebreaks, allocation) and `test/qr.test.js` (Reed-Solomon vector
  from the standard, a whole symbol module for module against python-qrcode,
  structure / format bits); `venueUi.test.js` checks the end screen's size
  (stat lines >= 1° em at 1.9 m) and that the longest names and every row
  fit, and the set-break card; `warmup.test.js` the face-based backhand
  and the forehand fallback; `vr.test.js` the end-screen content. During
  development every QR version 1–10 at L and M decoded with ZXing, and the
  built page's QR decodes to its address.
- Still weakest: none of it seen in a headset (the end screen's size and
  distance, the press feel, the click level); "unforced" is a speed
  heuristic; the landing preview is a still, not live.

## Physics and opponent realism (round 2)

Full tables and sources: `docs/dev/reports/physics-realism.md`.

- **Physics audit** (`tools/physics-audit.mjs`, `test/physicsReference.test.js`):
  - Shots flown through the game's own solver and BallSim: flat, slice and
    kick serves; pro forehand and backhand; club forehand; flat drive;
    slice; two lobs; a drop shot. They are compared with Hawk-Eye, ITF and
    published lab data.
  - Lift matches the Stepanek fit within 0.003.
  - The flat serve keeps 0.70 of its speed to the bounce (published 0.69).
  - Rally balls land at 18° and 21.6 m/s (published 18.9° and 21.6 m/s).
  - Court Pace Rating: hard 41.9, clay 22.9, grass 46.9, in the ITF classes.
- **One fix: clay** (`src/physics/bounce.js`). Finding 13 is settled.
  - Clay's high vertical bounce at an oblique incidence is real (Cross 2003,
    2008) and is kept.
  - A ball dropped straight down rebounded 1.51 m from 2.54 m, above the
    rigid-floor reference. It now rebounds 1.32 m, through a clay-only loss
    near normal incidence.
  - The Court Pace Rating, serves and rally balls are unchanged.
- **Opponent** (`src/ai/*`, `test/aiRealism.test.js`, `tools/ai-stats.mjs`):
  - Pro and Legend ended 78–89 % of points with winners (tour about 33 %),
    and their landings scattered half as much as advanced players'.
  - Changes:
    - tour-like scatter and neutral errors;
    - faster acceleration;
    - deeper base positions;
    - cross-court weighting;
    - "away" placement only off comfortable balls;
    - stepping in to short balls;
    - defensive lobs when stretched;
    - per-level slice cost;
    - more drop shots and net rushes at the top;
    - faster first serves.
  - Now: winners 50 % (Pro) and 56 % (Legend); unforced errors 25 / 17 %;
    0–4-shot rallies 64 / 65 %.
  - The Beginner, and its feeding, are bit-identical.
- **Fingerprints.** `robotClub` and `aiPro` in `test/assist.test.js` are
  re-pinned because the Club and Pro play differently, not because of the
  physics. `robotRookie` is unchanged.
- **Assisted vs Beginner:** contact 95 %, in 96 %, won 73 %. This is the
  same as the round-1 AI on today's tree; the move from 69 % comes from
  changes outside `src/ai`.
- **Still weakest:**
  - top-level winners are still about 1.5× the tour's (players reach fewer
    wide balls);
  - too few cross-court balls (50 % against about 69 %);
  - groundstroke pace about 12–15 % below tour averages;
  - figures come from search extracts, because web pages could not be
    opened.

## Round 3 — crowd, court-side people, surfaces, materials (graphics)

- **Judged wrong:**
  - crowd torsos were boxes, and the Performance tier had diamond heads;
  - every spectator had the same build and shirt, and nobody stood or clapped;
  - the hard court showed ~3 m blotches from high views (sun sheen times
    a repeating wear tile at ±55 %);
  - the windscreens and apron were flat;
  - metal, plastic and vinyl props were all matte Lambert.
- **Crowd** (`src/world/crowd.js`, 62→64 tris full, 28→30 lite, one draw call):
  - hexagonal torso with shoulder slopes and a neck plateau, rounded
    normals; the lite head is a hexagonal octahedron;
  - per-instance `iVar`: build, head size, traits (stands, claps, phone,
    flag, sunglasses, wide brim) and shirt pattern (stripes, print, V-neck,
    open, raglan), painted in the fragment shader;
  - big points (cheer ≥ 0.8) stand part of the crowd up for 3.2 s;
    clapping forearms; a few phones and flags (none in the dark rows).
- **Figures** (`figures.js`): 8-sided near limbs; ball kids get socks.
  The TV camera and photographers' kit are rounded.
- **Surfaces:**
  - `court.js`: wear blends two incommensurate scales at ±24 %; the lines
    get more sheen; apron wordmarks, the changeover path and out-ball marks
    are added to the existing canvas.
  - `stadium.js`: windscreens get grommet wrinkles, stitching, a per-panel
    tone and tone-on-tone side emblems.
- **Gloss** (`builder.js` `GLOSS`, `stadium.js` venue shader): the venue
  shader gains Blinn-Phong plus a Fresnel hemisphere tint, read from a spare
  aMove channel. Metal, chrome, coated, plastic, glossy and vinyl are tagged
  in `furniture.js` / `net.js` / `stadium.js`. It fades out past 30 m.
- **Cost:**
  - venue triangles 30.9k→32.3k (high), 24.8k→24.8k (low);
  - crowd 60.5k→62.4k (high), 27.3k→29.3k (low);
  - totals +3.4k (high), +2.0k (low);
  - draw calls unchanged (8 high / 7 low venue-only), no new textures;
  - program keys are bumped (crowd v5, venue v5, ground v4, windscreen v4)
    with no new programs.
- **Tests:** `test/venueCrowd.test.js` covers the per-tier triangle budgets,
  instance variety, standing, shader patches, gloss classes and the material
  count per file (no new programs). Budgets in `venueLook.test.js`: figure
  ≤ 540, venue high ≤ 32.5k.
- **Still weakest:**
  - spectators are low-poly up close, and raised or filming arms are thin;
  - the photographers and far officials use 5-sided limbs;
  - the apron is still mostly flat green;
  - the gloss is subtle and has not been checked in a headset.

## Round 3: opponent realism (coverage, shot selection, pace)

Details and before/after tables: `docs/dev/reports/physics-realism.md`,
section "Round 3".

- **Coverage:** club and up play a ball at full stretch (`reach`, up to
  `BODY.maxReach` 0.9 m, `intercept.js`), read the percentage reply off the
  striker (`anticipation`), recover on the bisector of the real reply angle
  (`angle`), and Pro / Legend move faster (5 m in ~1.2 / 1.1 s).
- **Choices:** `risk` (more pace and depth off a comfortable ball),
  cross-court defence, returns and attacks, fewer balls to the middle, less
  net rushing, faster groundstrokes and first serves; rally execution error
  re-calibrated (Club 6 %, Pro 5 %, Legend 4 % per comfortable ball).
- **Animation:** a full-stretch lunge (`strokes.js` `STRETCH_*`): pelvis
  further out and lower over a wider front foot; contact error stays ~0 up
  to 0.9 m beyond the nominal contact. An unreachable planted foot rises at
  most 3.0 m/s (`skeleton.js` `FOOT_RISE`, was 3.5).
- **Hard, round 2 → 3:** winners Pro 50 → 34 %, Legend 57 → 35 % (tour
  ~33); unforced errors 25 → 33 %, 21 → 33 % (tour 33–46); FH 104 → 110,
  109 → 116 km/h; cross-court from a corner 52 → 56 %, 49 → 53 % (tour 69);
  net points won 58 → 62 %, 60 → 67 %; contact 0.16 → 0.39 m, 0.01 → 0.36 m
  behind the baseline. Ladder 75 / 75 / 62 %. Beginner bit-identical.
- **Tests:** `aiRealism` bands moved toward the tour; `aiPlayer` calibration
  checks execution error and the risk separately; error orderings in
  `aiMatch` / `aiBehaviour` relaxed for pros going for more; the
  `robotHuman` left-hander plays 3 minutes; `assist.test.js` `robotClub` /
  `aiPro` re-pinned (`robotRookie` unchanged).
- **Still weakest:** rallies a bit long (9+ ~18 % vs 10 %), cross-court
  54 % vs 69 %, no sliding on clay, contact still nearer the baseline than
  on the tour, Pro beats Club 75–78 %, Legend beats Pro only 62–63 %.

## Sound and atmosphere (round 3)

Full audit, method and tables: `docs/dev/reports/audio.md` ("Round 3").

- **Sound in the world, not in your head.** Before this round, turning your
  head changed nothing in the crowd or umpire renders, and a hit behind you
  sounded the same as one in front.
  - **Ball sounds:** 12 pooled HRTF voices, equalised for Chromium's
    measured HRTF tilt (+4 dB low, −3 dB high). Each sound starts after its
    travel time: the opponent's hit arrives 70 ms after the contact, a bounce
    at the net 35 ms.
  - **The crowd:** four stand sections, HRTF, kept around you as you move. A
    left-stand signal now swings from +8.6 to −3 dB across head yaws, and the
    crowd stays wide at every yaw (ear correlation 0.44–0.81).
  - **The umpire's cues** come from the chair.
- **Umpire timing:** line calls go at once. A score call waits (≤ 1.3 s) for
  the crowd's reaction to settle, and the next serve's hush flushes it. The
  crowd ducks 6 dB under every call; with speech, the duck lifts when the
  utterance ends.
- **Crowd:**
  - "ooh" on a ball out by ≤ 12 cm, on a first serve just out, and on an ace
    of 195 km/h or more;
  - "aww" when a rally of 9+ shots ends on an error (`src/audio/crowdCues.js`);
  - half of the reactions are led by the other stand;
  - two polite applause variants (clap-pattern repeat 0.84 → 0.23);
  - the murmur is two de-correlated layers (loop self-similarity 1.00 → 0.55).
- **Shots:** volleys are drier, with no brush. The CPU players breathe out on
  big shots: an unvoiced breath with no grunt, 15 dB under the hit.
- **New settings** (VR *Sound & display › Sound mix*, and on the landing
  page): *Ball & racket*, *Crowd*, *Umpire* levels, and *Opponent breathing*.
- **Mix:** whole-point loudness −21.8 LUFS at volume 1 (unchanged). The worst
  pile-up is −3.9 dBTP.
- **Cost:** per event, still 2 nodes per sound, now with no closure. Static
  graph 51 → 73 nodes, buffers 18 → 23 MB, `setListener` ~27 µs.
- **Checks:** `test/audio.test.js` has 12 new tests:
  - spatial positions follow the head pose;
  - travel delays;
  - voice choice;
  - stand routing;
  - the murmur layers;
  - held calls and ducking;
  - the breath;
  - crowd cues;
  - the bus levels;
  - the per-event node count and the shared handler.
  `settings.test.js` and `vr.test.js` were updated for the new settings and page.
- **Still weakest:**
  - the spoken umpire (speechSynthesis) cannot be placed or ducked
    sample-accurately;
  - none of this has been heard on a Quest: HRTF timbre, the stand lag, the
    breath level.

## Performance (round 3)

Full report: `docs/dev/reports/performance.md`. Nothing here changes
gameplay or physics, and the `test/assist.test.js` fingerprints pass.

- **Racket, one draw instead of five** (`src/racket/racketModel.js`).
  - The five parts are merged into one mesh. Colour, roughness, metalness
    and texture choice are per vertex, under one `MeshStandardMaterial`.
  - Pixel check against the five meshes: 3 of 4 views identical; 17 pixels
    off by 1/255 in the fourth.
  - Stereo draws in play: 40 → 36. render() at 6x, frames alternating in
    one session: mean −0.5 to −3.4 ms.
- **Racket textures painted once and shared** by the two rackets of a
  match: 2 fewer textures, 7 MB less GPU memory, 137 → 84 ms at startup
  (1x).
- **One pass** (`forceSinglePass`) for the ball streak and the comfort
  vignette and fade. three drew these transparent DoubleSide materials
  twice per eye and re-resolved their programs each time.
- **The VR menu uploads only the rows a hover changes** (`src/ui/vrMenu.js`;
  `main.js` passes the renderer).
  - The upload goes through `copyTextureToTexture`. The canvas and the GPU
    texture are byte-identical to a full repaint.
  - A hover change plus the next render: 1x 31 → 4.6 ms, 6x 174 → 31 ms
    (software GL).
- **The flaky allocation tests are fixed** (`test/perfGovernor.test.js`,
  `test/feel.test.js`, `test/helpers/allocFlags.js`).
  - Cause: concurrent JIT under load left the loop unoptimised.
  - Fix: the children run with `--single-threaded`, and each test takes the
    least of 3 windows after `gc()`. Thresholds are unchanged.
- **`tools/xr-emu.mjs`**: the summary-card paint no longer races a new
  point, so there is no false "upload during a rally".
- **Governor:** it steps quality → balanced at 72 Hz under load in the
  emulator, after about 5 s of late frames. It recovers across sessions, as
  designed and tested; unchanged.
- **Still the biggest costs at 6x** (emulator, software GL):
  - render(): p50 10 ms for 36 stereo draws; there is no multiview.
  - the two bodies' animation: about 65 % of the presenter.
  - the far AI re-predicting synchronously after nearly every human hit:
    40 resyncs per 48 hits, 3-9 ms at 6x. It is left to `src/ai` /
    `game.js`, because fixing it changes the fingerprints.
  - startup: `warmGPU`'s texture uploads, 22 % of the time to the first
    frame.
- **Not reached:** logic p99 < 6 ms and render p99 < 11 ms at 6x cannot be
  shown in the emulator under this load. This needs a headset trace.

## VR controls and your own game (round 4)

- **Volleys and overheads** (`src/game/assist.js` `ASSIST.*.volley` /
  `.smash`; `game.js` flags a volley: your contact before the bounce,
  within the service line + 1.5 m). Before, the aim assist treated them as
  groundstrokes: a block volley on Assisted landed inside the service line
  95 % of the time.
  - Block volley, Assisted: short 95 % → 20 %, depth 6.7 → 4.5 m inside the
    baseline, 40 → 53 km/h, 99 % in. Punch volley: short 57 % → 9 %.
  - Smash, Assisted: 91 → 116 km/h, 1870 → 620 rpm, 100 % in. Light: 90 →
    100 km/h, 92 → 86 % in (the scripted face aims low).
  - (400 scripted contacts each; Simulation unchanged.)
- **Serve kinds** (`SERVE_SPIN`, `serveKind`): flat / kick / slice from the
  spin the impact gave (the racket's brush). The assisted serve keeps the
  kind; the courtside board names it. The sloppy beginner hits 60-70 %
  flat, 20-35 % kick, 5-10 % slice.
- **Light second serve** (`ASSIST.light.second`): double faults 14.7 % →
  0 % (3 seeds). Assisted already served 100 % in.
- **Two-handed backhand** (`src/player/twoHand.js`, setting *Backhand*).
  - Engages with the off controller within 10 cm of the spot 10 cm up the
    handle; lets go beyond 17 cm, or when the hands come apart at 25° or
    8 cm.
  - The racket is the average of the two controllers' estimates, with the
    hands' relative pose re-captured with a 0.3 s time constant.
  - Face jitter with the 1.5 mm / 0.3° noise model: 0.48° → 0.35°.
  - The presenter draws the off hand wrapped round the handle.
- **Auto side-step** (Assisted, off by default; `HumanShell._sidestepDrift`).
  A sideways glide only, at most 1.6 m/s, toward the forehand (or the
  prepared backhand). The stick overrides it.
  - A stick-shy beginner vs Beginner: out-of-reach balls 170 → 121, won
    13 → 20 %.
- **Measure me** (`racketSetup.measurePlayer`): eye height and reach set
  the ideal toss's apex (`contactAboveEyes`) and the seated lift.
  - Emulator: eyes 1.72 m, reach 0.55 m.
- **Split-step tick** (off by default): a 10 ms, 0.1 pulse in the off hand
  at the opponent's contact.
- **Menus:** Controls & comfort gains *Backhand* and a *Body & movement ›*
  page: Measure me · Play · Recover · Auto side-step · Split-step tick.
- **Not done**
  - Sprint on stick click: a full tilt already sprints, and the click opens
    the menu.
  - Practice-serve cones (presenter / world).
  - The Beginner's feed height by player height (`src/ai`).
- **Checks**
  - assist-stats, 3 seeds, before → after:
    - Assisted vs Beginner: contact 94.7 → 95.3 %, in 95.3 → 95.3 %, won
      67.0 → 69.0 %, rally 5.9 → 6.5.
    - Assisted vs Club: won 24 → 23 %.
  - The robot's heading error is unchanged (3.5°).
  - Simulation fingerprints are identical to the tree without these
    changes. The fingerprint test fails from the opponent changes.
  - No allocation per frame (test/vrControls.test.js).
  - Emulator: serve, lefty, twohand (both hands), measure.
- **Risk on a headset:** the two-handed grip with real controllers. Two
  controllers stacked on one handle can occlude each other's rings, and the
  10 cm engage spot is a guess at where hands really sit.

## Performance II (round 4)

Full report: `docs/dev/reports/performance.md` (round 4 section). Visual
output is unchanged (pixel diffs); no texture upload or shader link in play.

- **The AI no longer re-plans after nearly every hit of yours**
  (`src/game/game.js`). The AIs get the ball at your contact with the
  contact's own time, not the end of the frame.
  - Resyncs in 4 min of RobotHuman play: 40 / 54 / 54 → 0 / 0 / 0
    (Beginner / Club / Pro).
  - `game.step` frames over 1 ms: 11 → 6; p99.9 0.94 → 0.55 ms (Node, 1x).
  - Fingerprints: robotRookie and robotClub change (the AI reacts from your
    true contact time, and the resync no longer draws from its random
    stream). AI vs AI is unchanged by this. Re-pinned with the other
    round-4 changes; see the report's table.
  - assist-stats (4 seeds) and ai-stats: unchanged within noise.
- **Stereo draws 36 → 30, programs 23 → 21**, pixel-identical:
  - the far player's racket is one draw (`src/character/bodyMesh.js`);
  - the side score panel is baked into the scoreboard
    (`src/game/presenter.js`);
  - bounce marks, the landing ring and clay dust are one instanced draw,
    hidden while nothing is on the court (`src/world/marks.js`).
- **Bodies 10-15 % cheaper** (`src/character/playerBody.js`): one skeleton
  matrix pass instead of two, and no Euler angles re-derived per bone.
  Bit-identical bone matrices.
- **Startup** (`src/main.js`): `warmGPU`'s texture uploads and the draw of
  everything are spread over the 2D page's first frames. A session that
  starts first finishes them in `sessionstart`, before its first frame.
  - Built dist at 1x: first frame 3.3 → 2.6 s (median of 4); long tasks
    before it 3.0-3.7 → 1.6-2.1 s.
- **GC:** measured, not changed: 36-38 KB per emulated frame, before and
  after. About 21 KB is the emulated XR runtime, 8 KB three's render path,
  7-9 KB the app, spread over about 50 functions (none over about 2 %).
- **Still the biggest costs:** render() per draw (no multiview); the
  bodies' animation itself; GC from the XR pose objects and three's
  uniform calls.

## Round 4: line-call challenges and the Hawk-Eye replay

- **Rules** (`src/game/review.js`, pure; hooks in `game.js`: `noteBounce`,
  `onDecision`, `update`, `challenge`, `_scorePoint`).
  - A close call (centre within 10 cm of the judged edge) against a player
    is offered for 3.2 s. The score waits.
  - 3 incorrect challenges per set, +1 in a tiebreak; correct ones are free
    (round 7 added the short formats' counts: Quick 2 + 1 in its tiebreak,
    Tiebreak to 7: 2; `REVIEW.perFormat`).
  - Overturned OUT or FAULT: the point is replayed from a first serve. A
    clear winner (`clearWinner`) is awarded instead.
  - Overturned IN: the correct call is applied (out, service winner, fault
    then second serve, or double fault).
  - The CPU challenges only calls within 5 cm, on its own RNG.
  - These rules were written from memory; the ITF site was unreachable.
- **Footprint:**
  - compression patch, b = sqrt(2Rd − d²) with d = v_n · 1.3 ms;
  - skid envelope over a 4.5 ms contact;
  - IN if any part touches the line.
  - It disagrees with the line judge's centre + 3 cm call as real reviews
    do: long baseline and service-line marks overturn OUT calls; narrow
    sideline marks overturn IN calls.
- **Replay** (`src/world/hawkEye.js`):
  - One 512×288 MSAA-4 render target, rendered only while shown.
  - Its own scene: one mesh and program for the court lines, the
    footprint, the edge hairline, a tube placed from 64 uniform nodes, and
    the ball.
  - One panel quad: the view plus atlas words.
  - Draw calls: +1 per view for the panel and +1 for the RT pass; 0 when
    hidden. Measured in the page: 16 → 17, plus 1.
  - `warmGPU` links both programs and makes the RT; no link during a
    review (shoot.mjs `hawkeye`).
  - Memory: about 5.3 MB for the RT (MSAA colour and depth plus resolve)
    and 2 MB for the atlas.
  - CPU per frame: `update` takes about 1.5 µs in Node, plus one
    `render()`. Start costs about 0.12 ms. GPU time on Quest is not
    measured.
  - The trail is a 256-sample Float32 ring and allocates nothing.
- **UI:**
  - Score bug pips; the Match page title ("Challenges left: you 3 ·
    Pemberton 3").
  - Settings: *Challenges* (on), *Replay close calls* (off).
  - End screen: *Challenges won* row; Net points drops first when there
    would be more than 11 rows.
- **Easy play style** (`game.assist === 'easy'`, from the Easy worker):
  - only your own challenge, a 1.5 s "CHALLENGE? · PRESS A / X" inside the
    usual pause; the point's pause is exactly as without challenges;
  - no CPU challenges and no automatic replays;
  - a replay only plays if you press A / X.
- **Tests:** test/review.test.js (19).
- **Weak spots:**
  - The rule text is unverified.
  - On a headset the panel's size (1.3 m at 2.3 m) and the 512×288 view's
    sharpness are unjudged.
  - At low frame rates the recorded trail is coarse; Catmull-Rom smooths
    it.

## Round 4: opponent movement and rally patterns

Measured in docs/dev/reports/physics-realism.md ("Round 4: clay slides and
rally patterns").

- **Clay slides.** Club and up slide when they brake on clay
  (`aiPlayer.js` `SLIDE`, `profiles.js` `slide`):
  - braking is capped at the slide's grip;
  - a ball met sliding is played from a low base;
  - a full stretch reaches a little further;
  - a push off the loaded leg follows.

  The body draws it (`locomotion.js` `SLIDE_FOOT`): the lead foot slides,
  the trail foot drags, the stance is low and open, and a dust puff goes
  up. There are about 10 slides a point, 45 % of Pro / Legend rally hits
  are made sliding, and the racket is on the ball at every sliding contact.
  Hard and grass have none.
- **Rally patterns.**
  - **Built points** (`construct`): short angles, the open court, slow
    replies attacked.
  - **Intention vs scatter.** Narrower aims, and pressure grows the depth
    and pace error more than the direction error (`errSplit`).
  - **Deeper rally positions** (`baseDepth`, `riseCost`, `holdBase`).
  - **Pace a notch up.**

  Hard court, Pro / Legend:

  | Metric | Before | After | Tour |
  | --- | --- | --- | --- |
  | 9+ shot rallies | 18–19 % | 13–14 % | ~10 % |
  | From a corner: cross / middle | 55 / 25 % | 61 / 18 % | 69 / 12 % |
  | Neutral contact behind the baseline (median) | 0.9 m | 1.2–1.3 m | |
  | Forehand (km/h) | 110 / 116 | 112 / 118 | |

- **Unchanged:**
  - The Beginner, seed for seed, and its Assisted feeding (`robotRookie`).
  - Assisted vs Club wins 22 % of points (was 24 %).
- **Fingerprints.** `robotClub` and `aiPro` include these changes. Their
  round-3-AI hashes are noted in `test/assist.test.js`.
- **Tests.**
  - `characterMotion.test.js` checks clay slides for continuity and keeps
    no-slide on hard and grass. Its left-handed runs now use a
    left-handed AI. The right-handed brain made the body reach across for
    every forehand.
  - `aiBehaviour.test.js`: the Pro on-the-run limit is now 0.23, and the
    "beginner misses the most" check has sampling tolerances.
- **Weak spots:**
  - **Pro beats Club 80–83 %** of points (target 65–75 %; round 3
    75–77 %). Legend beats Pro 64–65 %.
  - **Too few unforced errors.** Pro / Legend unforced errors are 26–27 %
    of points against the tour's ~33–46 %; errors are more often forced.
  - **Pro pace.** The Pro's forehand averages 112 km/h against the tour's
    117–122.
  - **Slide frequency.** Every hard stop on clay is a slide.

## Round 5: Easy, the playable default, and the headset audit

The owner played Assisted on a real Quest and asked again: "make the game
playable". Full report: `docs/dev/reports/easy-mode.md`. Nothing tried on a
headset.

- **Easy** (`assist: 'easy'`, the new default; `SETTINGS_VERSION` 5 turns a
  stored Assisted into Easy once). One table, `ASSIST.easy`.
  - Swing-to-hit (`src/game/easyHit.js`): a ball within reach of the
    swinging racket arm (0.6 m round the head, heights counting a quarter)
    is hit at the closest approach, from where it is (the drawn ball eases
    onto the strings, ≤ 1.2 m); ±150 ms window and the follow-through; a
    touch without a swing is bunted; always a sweet-spot hit.
  - Aim: strength 1, the swing's direction (look breaks a tie), 0.9 m inside,
    past the service line, ≥ 0.8 m over the net, 58-112 km/h from the swing.
  - Serve: a trigger press, the ball floats (1.6 s in the zone), any swing
    serves into the box, unhit it returns, no fault ever.
  - Auto-move (setting `autoMove`, 'auto' = Easy only): carried to the
    comfortable spot (ball 0.55 m to the racket side, knee to chest), ≤ 3.5
    m/s, stops for a swing, the stick overrides, steps add on; then back.
  - "Swing now": the ball turns green 0.45 s before your hitting spot.
  - Beginner on Easy: its serve 60 km/h to your comfortable zone
    (`FEEDING.easyServe`).
- **Measured with a far weaker player** (`NoviceHuman`: 30 cm, 150 ms, 35°,
  2-12 m/s, 10 % swings 300 ms off, no stick), 300 points, seed 7:
  - Easy vs Beginner: contact 93 %, in 100 %, no fault 100 %, rally 8.8,
    won 66 % (45 fps 67 %, 36 fps 71 %). Easy vs Club: 94 %, won 41 %.
  - Same player: Assisted 27 % contact, won 3 %; Light 20 %, won 1 %.
  - RobotHuman on Easy: heading error mean 2.1°, max 7.0°; pace follows the
    swing.
- **Headset robustness** (all Play styles; seeded runs unchanged):
  ControllerWatch 1.5 s and not while hidden; controllers win over hands
  (`isController`); tracking loss holds / carries the racket instead of
  hiding it after 0.25 s, and a regain, a tracked/dead-reckoned switch or a
  recenter is never a swing; analog triggers read from where they rest; the
  warm-up passes a step after 4 failures and moves on by itself; a wrong
  floor is corrected at the spawn. File:line in the report.
- **Unchanged**: Simulation, Assisted, Light and AI-vs-AI fingerprints
  (7 hashes identical to 138b69c).
- **Checks**: `npm test` (+ `easy.test.js` 19, `easyPlay.test.js` 4),
  `vite build`, `tools/assist-stats.mjs --novice` (72 / 45 / 36 fps),
  `tools/xr-emu.mjs --only serve,lefty,easy`.
- **Weak spots**: the snap (a hit 0.5-1 m from the racket) and being carried
  have never been seen or felt; vs Club 23 % of balls stay out of reach; the
  novice's errors are symmetric Gaussians, a real person may be
  consistently early.

## Round 5b: first-run flow, the Session report, review fixes

Two reviews of round 5 (a real-headset flow review and a code review); the
owner had still never seen the Easy lesson. Nothing tried on a headset.

- **The Easy lesson** (`src/ui/tutorial.js`): "seen" is stored per lesson
  version (`tennisvr.warmup` = `classic-1,easy-1`; the old `done` /
  `skipped` mean `classic-1`), so a returning player gets it once. Easy's
  quick start is three steps (Press either trigger → Swing when it's green →
  That's it: the menu, Play style, Auto-move; the stick in one line), each
  moving on by itself (30 / 35 / 12 s), at most ~85 s; the novice passes
  serve and rally for real in ~5 + ~10 s. Classic lesson: "tilt" not
  "push", the turn step counts the head's yaw in the world.
- **Warm-up traps:** skip = hold A / X 0.8 s with a fill bar (a second,
  untextured mesh); a stick click does nothing during the lesson until its
  last card; A / X never reaches the game (no challenge) during it.
- **Legible instructions:** a key line >= 1.6 deg everywhere in the first
  minutes (the panel's 60 px key line; the serve hint and the new `big`
  notes at 0.86 m, 1.8 m, 9 deg down, 44 px key / 28 px rest). The serve hint
  stays until you toss and comes back every serve until two serves are hit.
  "CHALLENGE?", the Easy toss help, "Height set", "Graphics adjusted",
  "Ready…" and the game's own toss prompt use the same instruction style.
- **Errors in the headset:** `src/app/frameGuard.js`: logic and render in
  separate tries (a frame handler that throws every frame still draws the
  world); the last error on the pause menu's first page and in the report.
- **Overlays:** `src/app/visibility.js`: `visible-blurred` / `hidden`
  pause without the menu; back to visible, "Ready…" for 1 s, then play.
- **Session report:** B / Y › Help & report › Session report (at match
  point on the first page); seven rows, "Try: …" by the dominant failure, an
  8-character code (40 bits, `docs/dev/reports/session-report.md`,
  `tools/decode-report.mjs`); a copy on the landing page after the session.
  Built on open, re-checked at most twice a second, repainted only on a
  change; SessionStats 0 B a frame.
- **Landing page:** Easy is the default in the pitch, facts and play-style
  text; "First time? What to do in the headset" (3 lines); Recover to centre
  says Auto-move covers it on Easy; Backhand, Auto side-step and Split-step
  tick controls; the last session's report.
- **Review fixes:** a net-cord serve called out and shown in is a let at the
  same serve number (`letPending` noted at the bounce); the line call comes
  before "CHALLENGE?", which leaves when the offer expires or is taken; on
  Easy a press counts only 0.25 s after the prompt shows, one buzz;
  Restart stops the Hawk-Eye panel; no stale challenge pips; the off hand on
  the grip hidden after leaving VR; an overturned ace adds `servesIn`; a
  replayed double fault counts its first serve once; "Call overturned …"
  said once; `restart()` clears Easy's floating toss, comfort and ball
  state; the settings migration reads `"v":"4"` as 4 and `"FULL"` as
  `full`; stale comments fixed; the "beginner misses the most" test renamed
  to what it asserts (four seeds: rookie 8.4 %, club 7.4 %, pro 9.9 %,
  legend 5.2 %).
- **Tools:** `tools/shoot.mjs`: the fake-XR waits were always too short on
  this machine (software GL draws ~4 fps here, fake time runs at ~0.13x;
  36e8103 measures the same), now 180 s (`--fakeWait`); new `report`
  scenario. `tools/xr-emu.mjs`: marks both lessons seen; the blurred check
  expects no menu and "Ready…".
- **Tests:** `test/sessionReport.test.js`, `test/sessionFlow.test.js`,
  `test/round5Fixes.test.js`, more in `review`, `warmup`, `vr`.
- **Weak spots:** the lesson's words and the panel's size have never been
  read in a headset; "Press either trigger" relies on the racket-hand toss
  (other worker, Easy and Assisted); the Ready second and the report's
  usefulness are unjudged; the report's numbers depend on the other worker's
  counters being fed where the brief says.

## Round 5b: Easy after an independent review (docs/dev/reports/easy-mode.md, "Round 5b")

- **All twelve review findings were real; all fixed**, each with a test that
  failed on the tree before (`test/easy5b.test.js`, 15 tests). Blockers: on
  Easy the trigger now tosses while the ball hand holds its grip (a guard
  per button), and on Easy and Assisted either hand's trigger tosses, from
  beside the head when the ball-hand controller is gone, with a one-line
  prompt after 8 s of waiting.
- **Auto-move:** racket speed relative to your body (being carried is no
  swing; the carry stops only for a real forward swing near the ball,
  smoothly, never a take-back); a jerk-limited S-curve (vs the Beginner at
  most 3 m/s, 4 m/s^2, no stop over 5 m/s^2; it was 3.5, 6 and 28 m/s^2
  stops chattering with a still hand); none when the ball comes within
  reach; a turn mid-carry no longer leaves you 0.5 m off; a short slow
  recovery; a drifting stick is learned away and never cancels it; new
  'blink' style (autoMove 'autoBlink' / 'onBlink', same menu row).
- **Easy contact:** a 1 m/s push counts, a held-out racket blocks (deep,
  away from the opponent), a hanging one never hits (0 of 34 false hits);
  balls going out need a deliberate swing; the floating toss stays within
  29.5 deg of the horizon (it was ~70).
- **Input:** analog rests learn by time and only when low and steady (a
  half-held grip stays held); a tracked/dead-reckoned switch mid-swing keeps
  that frame's contact; no snap turn mid-swing or with the ball within
  0.4 s, and a stick held through that must centre before it snaps (a
  first version snapped twice in one deflection: the prologue's 90 deg).
- **Measured:** novice variants (early take-back, grip holder, wrong hand,
  pusher, drifting stick, one controller, consistently early / late,
  seated, short, left-handed), `tools/assist-stats.mjs --variants`. Easy vs
  Beginner: every variant meets contact >= 88 %, in 100 %, serve 100 %,
  won 66-81 %, **except the pusher (46 % won; 3 % before)**. Easy vs Club
  with the glide: 19-30 % won (43 % before: the gentle carry reaches fewer
  of Club's balls); with the blink 63-72 %.
- **Diagnostics** for the Session report: the `toss.*`, `serve.hit`,
  `contact.*`, `miss.*` (one reason per ball you did not return),
  `automove.*`, `pad.*.rest`, `track.*` keys.
- **Unchanged:** every Simulation / Assisted / Light fingerprint (15
  hashes) and AI vs AI.
- **Verified:** `npm test` 506 / 506; the build; the emulator's prologue
  (snap 45 deg again), serve, lefty and easy (the trigger tossed with the
  grip held, the float 27.7 deg up, 23 carries, 0 stick cancels). This
  machine renders 0.15-0.7 s a frame: `XREMU_WAIT_SCALE=5` (new) lengthens
  the tool's waits, and Exit VR's second pull now waits for the trigger to
  be let go for a frame.
- **Weak spots:** nobody has felt the glide or a blink every ball; the
  pusher target is missed; Club is harder on the default glide; the toss
  prompt's and the serve hint's words ("Ball hand: press the trigger")
  should now say either trigger (the presenter's text, other worker).

## Round 6: the coach and the practice drills (docs/dev/reports/coach-and-drills.md)

The owner still found the game too hard and nobody here has a headset, so
the game now adapts to whoever plays, and has a relaxed way to practise.
Nothing tried on a headset.

- **Coach** (`src/game/coach.js`, setting `coach` 'on' by default, Easy and
  Assisted, a person only; off in `TennisGame` without settings, and then
  every fingerprint is unchanged). Timing: the median of your last 12
  swings' timing (`easyHit.js` `TimingProbe`: the swing's fastest moment vs
  the ball crossing your hitting plane, within ~30 ms of the scripted
  timing) moves Easy's window centre and the green cue, ±150 ms, 40 ms a
  swing, less a 50 ms dead band. Zone: contact < 75 % over 20 balls widens
  radii and window a 5 % step every 2 balls, to 1.35×; > 92 % for 20 balls
  steps back. Pace: Easy vs Beginner feeds (and its serve) 0.8-1.0× (a
  one-line hook in `src/ai`: `setFeedPace`, × `s.feedPace`). Serve: 2
  unhit floats → slower, lower. Suggestions after a game, once a session
  each. Persisted per style (`tennisvr.coach`, v1, clamped, 30 % decay a
  session); Help & report › Coach / Reset coach; Session report row
  "COACH  60 ms late · zone 1.2× · pace 0.9×" (dense report rows; the code
  unchanged: no spare bits).
- **Measured** (4 seeds × 150 points, Easy vs Beginner, coach off → on,
  contact balls 21-40 / won): late200 85 → 91 % / 49 → 63 %; early200 98 →
  99 / 77 → 84; late250 83 → 88 / 32 → 56; early250 91 → 99 / 72 → 82; tiny
  (45 cm) 86 → 93 / 63 → 66; slowReact 91 → 94 / 72 → 75; base novice 96 →
  98 / 72 → 79. RobotHuman and the sloppy human: identical with it on.
  `tools/assist-stats.mjs --coach [--seeds] [--trace]`, `--robot-check`.
- **Ball machine** (mode 'drill', `src/game/drill.js`): a procedural
  machine at the far baseline (1 draw call; the CPU player hidden),
  patterns forehand / backhand / alternating / random / approach + volley /
  lobs, Slow / Medium / Fast (5 / 4 / 3.2 s); three targets (deep cross,
  deep line, short angle) with a glowing curtain on the lit one, 10 × a
  streak multiplier, 2 in the court; chime (pre-rendered bank) and sparks;
  20-ball rounds with a summary card and a personal best per pattern
  (`tennisvr.drillBest`); big board rows and a glyph-atlas counter by the
  right net post (uniforms only). On Easy the drill's depth spans 6.2-1.8 m
  so the short angle is reachable. Serve practice: wide / body / T targets.
  Menu Match page (Mode · Pattern · Speed · Surface · Restart · Back),
  landing page, and the warm-up's last card (hold A / X).
- **Aiming matters on Easy**: RobotHuman aiming at the lit zone 95-100 %
  in every pattern; the novice not aiming 18-27 %.
- **Costs**: +0 draw calls in a match, −1 in a drill (+3 −4; the smoke
  measured +0 on its frame), +2 in Serve practice; nothing compiled or
  uploaded in play (warmGPU shows `presenter.drillObjects`); 0 B a frame
  (TimingProbe, counter, targets), 16 B a ball for the coach.
- **Checks**: `npm test` (+ `coach.test.js` 12, `drill.test.js` 8); the
  build; `tools/shoot.mjs --only drill` OK (screenshots in the session
  scratchpad, `shots/r6-drill`); `tools/xr-emu.mjs --only easy` (see the report).
- **Shared tree**: the failures `npm test` shows in AI realism, serving,
  motion, the 'off' fingerprint and `game.test.js` "pause freezes time" /
  "settings changed mid-match" come from the other worker's src/ai /
  src/character edits in progress: each passes on 5a6e73a + all the other
  changes of this round.
- **Weak spots**: the late snap (a 250 ms-late player's ball eased ~2 m
  onto the strings) has never been seen; the probe's swing model is the
  scripted arc's; late250 sits at the 88 % line; the drill's Easy depth
  differs from a match's.

## Round 6: performance III (docs/dev/reports/performance.md, "Round 6")

Nothing tried on a headset. A/B against 5a6e73a plus only this pass's changes.

- **XR pose garbage**: one viewer pose a frame, shared with three
  (`src/app/viewerPoseShare.js`), and a hand's `aim` read only when
  something reads it (`src/player/xrInput.js`): runtime calls a frame with
  the menu closed 2 + 4 -> 1 + 2; sampled garbage under them 16.5 -> 8.5 KB
  a frame (XRInput's part 11.5 -> 3.1 KB). Same values (tests).
- **In play**: the session's one link was the emulator's layers polyfill,
  not the game (now counted apart; the game's: 0). The scoreboard goes up
  in 64-row bands of what changed, one a frame, between points, mipmaps
  once at the end (GPU bytes identical). xr-emu now fails on any upload in
  a live rally or toss but the speed display and three's bone texture.
- **Logic**: measured as the per-frame minimum over 3 identical runs, no
  game.step frame is over 1 ms at 72 Hz (round 4's were load noise). At
  90 Hz the AI's slices get 0.9 of the 72 Hz budget (was all of it):
  Beginner frames over 0.4 ms 130 -> 40, nothing at 72 Hz changes
  (fingerprints pinned at 5a6e73a pass). Left: your contact frame
  (0.45-0.9 ms: the assist's solve, and the AI's in/out flight that its
  random draw needs: moving it is a behaviour change, AI owner's call).
- **Multiview**: not in three r187's WebGLRenderer / WebXRManager (only in
  the node-material WebGPURenderer); no setting added (file:line in the report).
- **GPU per tier** (counts): 30 draws and 224k triangles both eyes (142k
  on the lighter venue), 48 / 36 MB of textures; 766 / 515 / 426 Mpx a
  second at Quality / Balanced / Performance; MSAA 4x; foveation 0.5 / 1 /
  1. Nothing changed (stills pixel-identical). Unknown until a headset:
  whether the MSAA resolves on the tile or through a blit (+272 MB at
  Quality).
- **Governor**: 1 s windows (a sustained miss steps in 1-3 s, was 5-7.5 s),
  the rate at once and the foveation between points, 4 s warm-up;
  `frame.p95` (frame CPU time) and `gfx.tier` in the diagnostics; FRAMES
  row "72 Hz · late 1 % · CPU 9 ms · Q>B" (EYES moves to PADS); a GRAPHICS
  line on the landing page's copy of the report.
- **Startup**: steps with a progress line in the Enter VR slot; async
  shader compile where the browser has KHR_parallel_shader_compile; sound
  synthesis never in a rally. Same totals on this machine.
- **For the owner, from a headset**: the landing page's report after a
  session: FRAMES (rate, late %, CPU p95, tiers) and GRAPHICS (layer size,
  "MSAA 4 on tile" or "blit", "depth out", foveation).

## Round 6: the opponent's play and life (docs/dev/reports/physics-realism.md, "Round 6")

- **Ladder** (12 seeds x 200 points, hard / clay / grass): Pro vs Club
  82 / 80 / 83 % → 74.4 / 75.3 / 73.9 %; Club vs Beginner 74.9 / 69.8 /
  73.7 %; Legend vs Pro 65.3 / 64.1 / 67.4 %. Two clay cells sit on their
  band edges (within the sampling error).
- **Errors come from ambition** (`shotMaker.js` AMBITION): chosen pace,
  lines, changing direction down the line, the rise, attacking a low ball;
  counted unforced. Pro hard W/U/F 37/26/35 → 36/32/29, Legend 37/27/34 →
  36/35/26. Returns are compact swings. A stronger Club (serve, second
  serve, defence, returns, sensible attacks).
- **Costs of that**: Pro rallies are short (9+ shots 13 → 6 % on hard, tour
  ~10 %); Pro forehand 112 → 116 km/h (tour 117-122); from a corner Pro
  62/20/18 → 64/19/16 (tour 69/19/12).
- **The Beginner misses like a beginner** on soft floaters, sitters and
  short low balls, slow to wide / short balls, more as a rally drags on:
  the pusher on Easy wins 46.7 → 58.1 %, the standard novice 70.1 → 70.6 %,
  RobotHuman on Assisted 100 %.
- **Clay slides** only end real sprints: 10-12 → 1.7-3.6 a point; the puff
  is a billboard cluster in the same draw (`src/world/marks.js`).
- **Life** (`src/character`): serve routine (walk, 2-5 bounces per player,
  settle, eyes up; a shorter second serve), the receiver's adjusting steps
  and split step, reactions by situation (net cord, long rally, break point,
  ace, double fault, overturned call) and personality (Beginner showman,
  Club calm, Pro fiery, Legend calm; five new poses), breathing by
  exertion. Ball kids and line judges: not done (static venue mesh).
- **Checks**: `test/life.test.js` (new: reactions, routine, receiver, every
  reaction at 72 / 90 Hz both hands incl. racket-body clearance, breathing),
  `characterMotion.test.js` extended; `PlayerBody.update` cost unchanged
  within noise (23.5-24.1 → 23.6-24.3 us); fingerprints re-pinned
  (robotRookie, robotClub, aiPro).
- **Weak spots**: nothing seen in a headset; the routine adds ~2-3 s per AI
  service point; the reactions' timing and size are unjudged at 24 m.

## Round 6: review fixes (docs/dev/reports/coach-and-drills.md, "Round 6 review fixes")

- **Easy's contact**: the coach adds at most 0.4 m to the drawn ball's ease
  (1.0 m to a late swing's reach); the flash and the hit's sound come from
  the strings; the ease scales with the snap (0.12-0.4 s, (1 − t/T)²), never
  behind the racket or moving back. Coach table (contact 21-40 / won, off →
  on): late250 83 → 81 % / 32 → 55 % (was 88 % / 56 %), late200 89 → 88 % /
  50 → 58 % (was 86 % / 62 %).
- **Ball machine**: the warm-up's end card states both choices (hold A / X
  after 1 s; that session only); IN +2 / OUT / NET / MISS / +points captions
  and a soft out sound; a bigger counter (digits 1.29°, the target's name
  1.20° from the drill's spot) with the lit target and "A/X: AGAIN"; the
  first-round instruction and a round-over prompt that stays; "In court";
  void untouched feeds out; the volley feed clamped, and "Move up to the
  net" with another approach ball while you are back; the machine waits for
  a re-centre's fade; Serve practice's targets reset and hidden in the
  warm-up's serve step; bests only from a real headset session.
- **Coach**: restart clears its point tally and timing probe; a restored
  style starts at bias − dead band; Reset coach confirms and resets the pace
  at once; "ready for more" mid-match says Menu › Match › Opponent.
- **Opponent**: net cord only for a ball that went over and won; no show on
  a struggling player's own errors (Easy / Assisted); the receiver goes still
  at your toss; the Beginner's first two rally feeds mis-hit × 0.4 (errors
  on shots 2-5: 6.1 → 3.6 %). Novice vs Beginner on Easy (seeds 7-10 × 300):
  standard 70.6 → 70.8 %, pusher 58.1 → 56.3 %. Fingerprints unchanged.
- **Sound**: a rally's banks are made before the Enter VR button (~0.3 s
  desktop); xr-emu's serve asserts none was missing. Found doing it: on an
  AudioContext at 44.1 kHz the stadium IR (48 kHz) threw in the convolver and
  every bank after it stayed silent; it is resampled now.
- **Tests**: `test/round6Fixes.test.js` (22).

## Round 7: match lengths and the TennisVR Open (docs/dev/reports/tournament.md)

Nothing tried on a headset. The tennis rules were written from memory, not
checked against the ITF rulebook or the Fast4 rules.

- **Match length** (`matchLength`, settings v6; `src/game/score.js` FORMATS):
  Tiebreak to 7 (the new player's default: ~5 minutes), Quick: first to 4
  (Fast4: no-ad deciding point, tiebreak to 5 at 3-3, deciding point at
  4-4), One set, Best of 3. A stored `sets: 1 | 3` migrates to one / three;
  the exhibition keeps one set; `new MatchScore()` is unchanged (the pinned
  fingerprints pass untouched). Serving, ends, the umpire ("Deuce, deciding
  point"), the pressure captions, the board's tag, the end screen (a
  tiebreak-only match shows 7–5), challenges per set (Quick 2 + 1, Tiebreak
  only 2) and break points (a deciding point on serve is one) follow it.
  Toss assist moved to Help & report (the Match page has the Tournament row).
- **Tournaments** (`src/game/tournament.js`, `src/ui/tournamentCards.js`,
  `src/ui/tournamentMenu.js`, main.js "tournament"): four 8-player knockouts
  (Club Open / Beginner / hard, City Championship / Club / clay, National
  Masters / Pro / grass, Grand Final / Legend / hard), all open from the
  start with a recommended order; the draw from a seed (fictional names,
  hand, a style within the level, kit; the level's named opponent is the top
  seed), the other half simulated at once; the Club Open's QF and SF a
  tiebreak to 7 and its final Quick, the other events' QF and SF Quick and
  final one set; SF at golden hour, F at night (per-match overrides of court,
  length and the other worker's `time`). The draw panel (>= 1.25° type), a
  pre-match card, the round on the side board, a "through" / "well played"
  end screen with A / X next / again, the trophy moment (crowd, sparks: +1
  draw while it lasts, the opponent's raised hand), the champion panel, a
  trophy cabinet and a landing-page line and pick. Record
  `tennisvr.tournament` (validated, written only from a real headset session).
- **Styles in band** (`tools/style-stats.mjs`, 6 seeds × 150 points vs the
  level's own profile): 45.9-51.6 % across 16 cells.
- **src/ai hooks**: `resolveProfile(skill, surface, style)` (3 lines),
  `AIPlayer.setStyle`, `AIPlayer.setReaction` (a few lines each).
- **Tests**: `test/formats.test.js` (11), `test/tournament.test.js` (14);
  settings / vr menu tests updated; `tools/shoot.mjs --only tournament`.
- **Weak spots**: unseen in a headset; the big venue screens don't show the
  round (only the side board). (The pre-match card is the panel at 46 px,
  1.25°, since the round 7 review; round 8 shows every ordinary match's card
  on it too.)

## Round 7: time of day (docs/dev/reports/world.md, "Round 7: time of day")

- **Setting** `time`: Day / Golden hour / Night (Sound & display › Time of
  day, the landing page next to Surface, `?time=day|golden|night`); Day by
  default, an unknown stored value is Day, no settings version bump. Applied
  at once from the menu (behind the surface change's short fade in a
  headset), on the 2D page at once.
- **Day is unchanged**: the Day stills are pixel-identical to the tree before
  (4 views × full venue, light venue, clay with the ball: 0 pixels differ).
- **Golden hour**: a 24° warm sun from your right shoulder; the far court and
  the far and left stands in gold light, your end in a cool shade (one
  analytic half-space shared by the court, the venue and the crowd), long
  player / ball / net shadows that become a soft blob under the ball or the
  feet in the shade.
- **Night**: floodlights: the court an even pool and the brightest thing in
  view, the stands falling off behind the walls, a dark blue sky (2.4 %
  luminance at the zenith) with a light dome and a few still stars, a soft
  glow on the 28 lamps along the roof edges, the fascia signage and the clock
  lit, the ball's shadow straight under it and four faint crossing shadows
  under each player.
- **Cost**: uniforms only; Day draws nothing more; golden +0, night +1 draw
  (the glow); +1 program (the glow, compiled at the warm-up), +16 kB of
  texture (the four-lobe shadow); a switch: under 0.5 ms, no link, no upload.
- **Ball**: Weber contrast at the far baseline, worst case per session: Day
  1.29 (the sky), Golden hour 1.68 (a light shirt in the crowd), Night 3.79
  (clay court); every background is at least Day's at night.
- **Tests**: `test/timeOfDay.test.js` (11); `tools/shoot.mjs --only time`;
  `tools/xr-emu.mjs --query` (any scenario at e.g. `&time=night`).
- **Only a headset can settle**: glare of the glow and the stars on the
  pancake lenses, whether the night stands are too dim or too bright at
  Quest's contrast, and whether the golden shade edge distracts.

## Round 7: contact feel (docs/dev/reports/easy-mode.md, "Round 7: contact feel")

- **The drawn ball comes onto your strings** (Easy, `src/game/contactFeel.js`):
  a forecast of Easy's own contact from the racket's screw motion and the
  ball's prediction, an intercept steering of the drawn ball's offset (30
  m/s² across its motion, 90 in the last 0.05 s, 60 along; nothing vertical
  before the bounce), eased back out when no contact comes. The simulation
  is untouched by it (a seeded run hashes the same with it drawing).
- **The hit frame** draws the ball on the drawn strings (the bed point
  nearest where its approach was taking it), never more than 0.3 m from
  there; the flash and sound there; then the old ease out.
- **Easy takes the ball where the strings come nearest it** (`C.closest`,
  waiting ≤ 0.1 s) and your toss only with a racket not moving away from it,
  waiting ≤ 0.25 s (`C.tossClosing`, `C.tossWait`): Easy only, all other
  styles and every pinned fingerprint unchanged.
- **Hit-frame discontinuity** (novice, 22 variants pooled, groundstrokes,
  p50 / p90 / max): 0.55 / 0.98 / 1.72 → 0.03 / 0.15 / 0.30 m (coach on: 0.04
  / 0.20 / 0.30); serves 0.56 / 1.01 / 1.40 → 0.05 / 0.30 / 0.30 m. p90 ≤ 0.15
  m is met by 12 of 22 variants, not by the timing-biased ones, the new
  chopper / lobber or the serve (see the report). Contact, in and won: no
  drop beyond noise (base, 8 seeds × 300 points: 94 / 74 → 94 / 75 % coach
  on, 94 / 73 → 93 / 72 % off).
- **Also**: Approach + volley with Auto-move (up to the net after the approach
  ball, held there for the volley), the drill's first-ball instruction shown
  again after the menu, `tools/shoot.mjs report` waits for the fade, the
  coach's timing probe reads chops and upward swings (new novice variants
  `chopper`, `lobber`, `chopperLate`, `lobberLate`), `tools/xr-emu.mjs serve`
  checks Easy's float contact as Easy places it.
- **Tests**: `test/contactFeel.test.js` (10).
- **Only a headset can settle**: whether the bend reads as "onto the racket"
  or as a magnet; the serve (a swing 0.5-1 m from the float now pulls it at
  most 0.3 m: no teleport, but ~15 % of serves leave short of the strings;
  since the round 7 review the drawn toss moves at most 0.09 m before the
  hit frame and steps at most 0.3 m onto the strings at the hit frame);
  a 200 ms-late player's window hits.
- **Round 7 review fixes (contact feel)**: the floating toss is drawn still (≤ 9 cm, last 0.08 s, only outward; it slid 0.3-0.8 m before), and with the coach the float itself moves to where you serve (50 % a serve toward the median of your last 3, bounded, in view, remembered); the drawn ball never under the court, bounces within 6 cm of its mark, steps clamped like the game's (30-120 Hz, hitches), the flash on the drawn ball; night sky dithered; the warm-up's partner lets your ball go once a step is done (steps 5-12 s, were up to ~120 s).
- **Still open**: p90 ≤ 0.2 m by the 5th serve is not met (random-scatter novices; habitual servers' medians 0.75 → 0.33 m but their take-back serves the lowered float early: a stricter Easy toss rule, measured in docs/dev/reports/easy-mode.md "Round 7 review", awaits a decision); whether the hit-frame step (≤ 0.3 m) of the float reads as a hit is for a headset.
- **Round 7 review fixes, tournament and match flow** (docs/dev/reports/tournament.md "Round 7 review fixes"; `src/app/tourFlow.js`, `src/app/venue.js`, `test/round7Fixes.test.js`): a result counts only for the match the tournament is at (keyed games; Restart / Play again / the lesson can no longer record a replayed win as the next round) and is kept at match point; mid-match the Tournament page goes Back to the match, Restart / Length / Mode ask first; Quick calls the opponent's match point and "match point both ways"; the pre-match card and the end card's tournament lines at 46 px (1.25°), the pre-match card held until ready, the first match in a format explained; the round's light named and Time (this match); a new session resumes the tournament on its draw; the landing page asks before replacing one; no held panel without a way out.
- **Left / headset only**: the big venue screens still carry no round name (no low-risk hook); the far body's rebuild at a match start (20-35 ms in the fake page) now runs behind a fully dark fade with no program relinked, its cost on a Quest not measured.

## Round 8: the menus and what the player reads (the first hour's audit)

- **The menu's tree** (`src/ui/pauseMenu.js`, `src/ui/vrMenu.js`): at most 7
  rows a page (`MAX_ROWS`), every line at 42 px or more on the 1024 px /
  0.9 m panel 1.23 m away (`MIN_FONT`: 1.22° of cap height; row labels
  44-46 px, 1.28-1.33°; the page title 52 px, 1.51°; status, footer and text
  rows 42 px, 1.22°). Paused: Resume · Play style › · Auto-move · Match › ·
  Settings › · Help › · Exit VR (End lesson for Match › during the lesson;
  Play again · Next opponent first at match point). Play style: four
  explicit rows with a line each and a tick (a pull chooses that style,
  never the next) · Auto-move. Match: Tournament › · Mode · Opponent · Court
  · Match length · Restart. Settings: Controls › · Sound & display › ·
  Racket setup › · Graphics · Challenges (On / On + replays / Off). Controls:
  Racket hand · Backhand · Seated mode · Turn · Move toward · Movement &
  comfort ›. Help: Lesson · Coach · Reset coach · (Simulation) Toss assist ·
  Your session › · New player: reset everything. Play style, Auto-move,
  Match length, the lesson, the ball machine, the racket hand and seated
  play are at most two pulls away (tested). Assisted-only rows only on
  Assisted; Auto-move only where it works (Easy, Assisted), its values
  On (blink) / On (glide) / Off for the style you are on, the stored values
  unchanged.
- **Asks before a restart**: once a point is played, Mode, Match length and
  Opponent ask first ("Again to restart" with the value); a confirmed
  Opponent restarts the match.
- **The score in words** (`src/ui/scoreCall.js`): a caption before each
  serve ("15–30" / "Your serve", "Deuce · deciding point", "4–3 · tiebreak",
  games at a new game) for 1.6 s, started now or dropped
  (`callout.show({now})`: painted only in the pause before the serve); the
  first page's status has the score.
- **Your session** (`src/ui/sessionReport.js` summaryRows, frameVerdict;
  SessionStats counts serves in, the fastest serve and the longest rally):
  the player reads points won, serves in, the longest rally, the fastest
  serve, clean hits, the frame rate in words and the Try line; the
  diagnostic rows, the graphics line and the code are the Details (as many
  headset pages as they need; *Details for support* on the landing page).
  The code and its decoder are unchanged.
- **Errors** (`src/app/frameGuard.js`): words only for the player ("Something
  went wrong" with B / Y › Match › Restart match), the error in the Details;
  30 failed logic frames in a row restart the game behind a fade (3 times a
  session at most). Enter VR refused: a message and the button ready again
  (main.js wraps requestSession; three's VRButton has no catch); a start-up
  that throws: "Couldn't load the game" and Reload (index.html's guard),
  the error kept in `tennisvr.bootError` for the Details.
- **New player: reset everything** (Help, and the landing page): the
  defaults back, the coach, lesson and format markers and the drill bests
  forgotten, the trophies kept, the lesson again.
- **Sizes**: captions on a 640 px canvas as wide as their words (main 1.56°,
  sub 1.27°); instructions 0.96 m at 1.8 m (key 1.63°, the lines 1.22°); a
  card's footer one action a line at 36 px (1.25°); the end screen's
  actions and key chips 46 px (1.25°), facts 42 px (its canvas 1280 px tall
  for the two action rows); every ordinary match's card is the tournament's
  panel (46 px, 1.25°).
- **Landing page**: Play style first; a *Left-handed* switch on the
  Controls card; the QR says what it is for; on a phone the exhibition and
  the sound wait for *Watch the exhibition*; one name per thing (Lesson,
  Court, Match length, Match, Beginner / Club / Pro / Legend).
- **Stats cards**: an ace is a first serve in even without its speed event;
  a row with nothing on either side is left out. **Drill plate**: the cards'
  panel, proportional type, only the ball, the streak and the target.
- **Tests**: `test/round8Menus.test.js`; menu tests in `vr`, `settings`,
  `sessionReport`, `assist` (the menu test, not the fingerprints),
  `tournament`, `round6Fixes`, `round7Fixes`, `venueUi`, `sessionFlow`,
  `drill`, `perfGovernor` updated. Screenshots: `tools/shoot.mjs --only
  landing,menus,…`.
- **Round 8, real-device hardening** (docs/dev/reports/vr.md "Round 8"; `test/round8Device.test.js`): the glide reaches 3 m/s in 0.2 s (was 0.75-1 s) with the vignette on being carried and on acceleration (plus a world-fixed grid), your own steps shorten a carry, the stick is 4 m/s with 0.1 s ramps and a new default "Move toward: Court", a floor ring brings you back to the middle of your room between points, the costly MSAA blit path is detected and avoided (`?msaa=auto|tile|blit|off`), a first launch starts at Balanced, refresh-rate steps wait for the point's end, haptics are ≥ 30 ms / 0.35, slow frames and tracking switches no longer inflate racket speed, B / Y must be held mid-rally, NaN poses are rejected, the floor is checked against "Measure me", racket tilt −30°, audio stops when the headset is off.
- **Owner's next step**: the ten checks in docs/dev/DEVICE-TEST.md on a Quest 3; only a headset can settle the comfort numbers, the MSAA path Quest takes, the haptics' feel, the racket tilt and swingScale (the report now logs contact speeds and whether runtime pose velocities exist).
- **Round 8, the first ten minutes** (docs/dev/reports/easy-mode.md "Round 8: the first ten minutes"; `test/round8FirstTen.test.js`): the swing cue is light + a closing green ring + a racket-hand tick + a click from the ball, once a ball, read from the game's forecast and never through a blink ("when it lights up (green)" everywhere); a ready step asks which hand holds the racket (and "Playing seated?" under 1.35 m) before the lesson's clocks start; a step never times out while you try, tips come one at a time after 4 misses, an unfinished lesson ends on slow forehands; the coach's "more" on Easy is the next opponent (Assisted only after beating Pro); you serve first in a new format and after the lesson; the trigger is the OK on every waiting card, Easy's challenge is a 0.5 s hold; Auto-move blinks by default (stored 'auto' migrated once, with a notice); the lesson runs once even when storage throws.
- **Still open for a real first-timer**: the cue's ring and tick timing, the blink at the opponent's contact (it hides the ball for 0.19 s just as it leaves the racket), and whether 1.5 s of "Right hand — got it" and the seated question read naturally: only a headset can tell.
- **Round 8, art** (docs/dev/reports/world.md, character.md, audio.md "Round 8"; `test/round8Art.test.js`): your body and racket cast shadows in first person (the racket's is its projection along the session's light), the players, your hands and rackets go into golden hour's shade, a sky rim and baked occlusion separate the far player from the windscreen, a forearm closes the sweatband, night's run-off and walls are darker with the banks' gloss on the court, a real serve trophy, freer arms and more lean in the run, deeper knees at contact, far strings that no longer sparkle, footsteps / squeaks / clay slides, and a gold cup with confetti for the champion.
- **Round 8, art, open**: the officials' arms and the ball kids are still static (only heads turn); the shadow strength, the night gloss and the dithered fades need a headset to judge.

## Round 8 integration (the four passes together, and the two reviews)

- **Menu paths** are the final menu's everywhere: the lesson's tips and "Racket looks tilted?" say B / Y › Settings › Racket setup › Align to my hand, "Floor looks off" B / Y › Settings › Controls › Movement & comfort › Measure me, the drill's board Menu › Match › Pattern; the classic lesson's "Warm-up" title and kicker are "Lesson"; README, index.html and DEVICE-TEST.md walked against the menu. `test/round8Paths.test.js` extracts every "… › …" path from the player-facing strings of src/ and the landing page (and the coach's built ones) and walks it through the real PauseMenu in every Play style and state; `test/round8Menus.test.js`'s retired names now cover the lesson, the coach and the presenter too.
- **Cross-pass decisions**: the swing cue's tick is 30 ms at 0.35 (the device floor); the Session report's Try lines say "lights up" / "lit up" and "Try the next opponent up"; MSAA `auto` without `WEBGL_multisampled_render_to_texture` leaves three's blit with MSAA ("MSAA 4 blit (no extension)": desktop-class browsers), Quest keeps the forced tile; README's controls are true again (Move toward: Court, 4 m/s, the blink default, B / Y held mid-point, the trigger as the OK, the ready step); the ready step says "Either hand is fine — pull its trigger" after 20 s and pulses its key line (never advances by itself); "Your session" and Details start at the top of the panel.
- **The pre-match card's hold** (`src/app/tourFlow.js`): since round 8 every ordinary match's card is the flow's panel, so it held every match the CPU served first; it holds again only a tournament match or a format it explains (round 7's rule), you serve first in a new format from the menu too (main.js applySetting), and the hold belongs to its match (a restart, a new mode, another game, a session's end let it go); the card always carries "Trigger or A / X  Play", and the OK acts only on a card that is drawn.
- **The caption slot** has classes (urgent > card > call > notice), real-time ageing while the game is held, notices that wait for a quiet gap, get their reading time and are never lost (one-time flags cleared once read), nothing but urgent captions over the lesson; the table is in docs/dev/reports/ui.md "Round 8 integration: the caption slot".
- **Review A** (headset): a stopped blink never leaves the screen dark (and a 0.3 s backstop), the press that closes the menu is swallowed until let go, 'court' stick direction anchored on the spawn's target yaw, the slot (A4-A5), "practise first" offers the match, no recovery blink, "(the racket)" only once a hand is chosen, "Hold B / Y for the menu" and a hold through the point's end, the tiebreak caption yours first, the room ring on the court floor, A / X ignored on the hand question, no glide while paused, 1.5 s end-screen guard. **Review B** (logic): New player resets the page load's lesson and notices too (and the tournament in progress, the hand), a NaN ball after a point never re-decides it, long frames are jumps for the racket, the ceremony goes with its match, session counts (lets, the ball machine's rallies), Easy's tap of A / X skips the wait, a session that never started keeps no report, the robot's legs stay its own. Tests: `test/round8Review.test.js`, `test/round8Integration.test.js`.
- **Tools**: the emulator answers a held card with the racket trigger in every scenario (tools/xr-emu-driver.js `answerCards`), and two presses of one button no longer merge into one hold (a frame let go between: lefty's second B / Y never closed the menu); the fake-XR prologue holds and repeats its menu press until the menu opens (the ball machine feeds at once, so its 0.1 s press was a mid-point press); shoot.mjs: the tournament scenario reads an armed confirm in the click's own evaluate with the confirm clock frozen, and its trophy checks follow round 8's cup and confetti (round 7's sparks are gone); the graphics scenario follows the first launch at Balanced and ends the first session's lesson first (no notice over a lesson); the drill's note is "Trigger or A / X: another round"; the Hawk-Eye flat run uses seed 7 (seed 6's first close call came ~19 points in since round 7); the report's blink notice ends a never-ending Easy rally after 30 s and waits for the notice to have been read. The `report` scenario's `w.skipped.push` error did not reproduce on the combined tree (the lesson's arrays exist): a tree caught mid-edit.
- **Verification**: `npm test` 719/719 (+ new tests), the full smoke `tools/shoot.mjs` OK (17 scenarios, ~49 min), the emulator OK in three runs (prologue, serve, lefty; easy, twohand, measure; play). Play's gl line: 36 draw calls (28-42), 231,384 triangles, 28 programs, 34 textures 50.5 MB, live-rally logic p50 0.4 / p99 1.4 ms at 1x; round 7: 30 (24-38), 223,828, 27, 49.4 MB. The +4 at both ends of the range are the two first-person shadow quads (two meshes, both eyes); merging them is not clean (two textures, the night texture swap, a per-frame matrix each) and is left for a later pass.
- **Left for later**: the cup on its table sits where the racket rests in the trophy moment (the racket passes through it); the vignette can be caught on a frozen frame over the menu right after it opens mid-carry (it eases out in 0.25 s); the shadow merge above.

## Round 9 polish (text, copy, the last visual defects, life on court, the landing page)

- **Text sizes** (`docs/dev/reports/ui.md` "Round 9: text sizes"; `tools/text-sizes.mjs`,
  `test/round9Polish.test.js`): one table of every text style the player
  reads (world height, distance, angle), computed from the code's
  constants; body ≥ 1.2°, secondary ≥ 1.0°, enforced. Fixed: the lesson's
  panel (1.0 → 1.15 m: body 1.06 → 1.22°, tip 1.00 → 1.22°, footer 0.84 →
  1.03°, kicker 0.72 → 1.03°), the cards (set break, practice: 0.96 m at
  2.2 m → 1.12 m at 1.9 m, rows 0.90 → 1.22°, kicker 0.69 → 1.03°, a
  1.5× canvas), the end screen (names 1.09 → 1.22°, facts and stats rows
  1.14 → 1.22°, kickers and the tiebreak points 0.65-0.92 → 1.03°), the
  Hawk-Eye panel's words (0.42-0.54 → 1.04°, the distance and MM 1.04 / 0.65 → 1.36°, the verdict
  2.09°), the ball machine plate's word (0.78 → 1.02°). Every lesson card,
  tip, ready-step phase and success card painted at its longest: nothing
  squeezed below 80 %, nothing over the footer (a tip now replaces the
  body's sentence when both do not fit). The boards stay ambient (≥ 0.6°).
- **Copy** (`docs/dev/reports/ui.md` "one term per thing"): paths name the
  button ("B / Y › …"), the trigger is pulled ("Pull either trigger",
  "Pull again to confirm"), keys as "Key: what" in text ("Hold A / X: skip
  this step · B / Y: menu"), "A / X" with spaces everywhere (the plate's
  "A / X: AGAIN"), shorter lines where the bigger type needed them ("Pull
  the trigger on your racket hand", "Trigger: start", the end screen's facts
  without the minutes). Wanted in `src/game/coach.js` (not changed here): its
  two "Menu › …" suggestions as "B / Y › …".
- **Visual defects**: the trophy table 2.0 m from your head, 38° to your
  off-hand side, turned to you, clear of the end screen (its near edge
  ≥ 1.6 m from the head standing or seated, beyond an arm and a racket from
  either shoulder: `src/world/ceremony.js` trophyPlace); the comfort vignette
  drawn under the menu (renderOrder 950, the menu 990) and cleared the
  moment the menu opens (`src/main.js` openMenu) and while it is open;
  behind a card that waits (the lesson's held steps, a waiting card) only
  your own motion rings it, so the lesson's end card looks like every other
  card (the smoke's warmup shot also waits for the fake walk to stop); the
  render order written down once (`docs/dev/reports/ui.md` "render order")
  and tested.
- **Life on court** (`src/world/officials.js`; the parts marked in
  `figures.js`, moved in the venue shader, `stadium.js`): line judges lean
  in as the ball comes to their corner and signal a close call the way the
  game called it (OUT one arm out, IN both arms in front); the umpire looks
  at the tablet between points and up again before the serve; a ball kid
  runs along the net for a ball that died in it, only when the run fits in
  the pause after the point, and is back before the serve (the ball is not
  drawn once picked up); everyone still during the serve. No new mesh or
  draw, no allocation per frame, a few µs of logic. Not done: the kids' legs
  are swung as rigid pieces (a kneeling pose risen and swung reads as a
  crouched run at 13 m, not close up); the standing kids at the back fence
  keep their posed rest (hands behind the back).
- **Landing page** (`index.html`): the three things a first-timer needs
  under the button (clear space, the trigger is OK, B / Y is the menu), a
  live one-line summary of what Enter VR starts, "What's new", an honest
  note that it was built without a headset and how to send the session
  code; the WebXR check starts before the first paint (no jump of the card
  when it resolves), every animation off under `prefers-reduced-motion`,
  the hint colour lifted to ≥ 4.8:1 over the lightest court.
- **Docs**: README (at a glance, run / build / test, the URL flags as they
  are, the officials, the text sizes, the trophy), this section and the
  state at the top, `docs/dev/DEVICE-TEST.md` rewritten as the owner's
  15-minute checklist (do / expect / if not, final menu paths, ending with
  reading out the code); `SPEC.md` and `INTEGRATION.md` archived to
  `docs/dev/archive/` (round 1 designs the game has outgrown).


## Round 9 playability (docs/dev/reports/playability.md)

- **Measured**: 64 scripted players × 3 seeds through a brand-new player's
  whole first session on the defaults (the ready step, the Easy lesson, a
  tiebreak against the Beginner, 20 slow forehands from the ball machine),
  headless with the real presenter (`test/helpers/population.js`,
  `node tools/style-stats.mjs --playability` / `--table`). Axes: timing bias
  ±250 ms × σ 40 / 120 ms, swing speed 1.5-20 m/s, the strings ±35 cm off
  the ball's height, a forehand face at a backhand ball, short arms /
  seated / tall / short, left-handed, double swings, cue followers vs bounce
  swingers, walking ±0.5 m, 100-300 ms tracking loss at contact, 72 / 90 /
  120 Hz and 30-50 ms hitches, six serve motions, compounds, and two
  skilled references. Targets met by every player: in ≥ 65 % (100 %), the
  typical novice wins ≥ 35 % (72 %; lowest player 38 %), its first match 3-8
  min (4.0), nobody under 50 % contact (lowest 77 %), the ball machine ≥ 75
  % (88-100 %); serve ≥ 85 % by 63 of 64, contact ≥ 80 % by 62 of 64.
- **Fixed**: the ball machine never fed a slow ball (no slow or medium
  ground, approach or volley feed was solvable at its speed: all ~93 km/h
  (volleys 100), Fast the slowest; now by clearance per speed, slow 73 km/h
  with 0.53 s after the bounce; the slow reader 50 → 98 %); the coach's
  timing probe read a hitch frame with the last frame's step (~15 ms off);
  Easy was absurd for an able player (a club player won 100 % against every
  opponent): the coach's **edge**, for a player winning ≥ 70 % with ≥ 95 %
  contact only, keeps up to a quarter of their own shot (84 % against the
  Beginner over 150 points); the coach's suggestions now come at the end of
  the first match (7+ points), "more" at ≥ 65 %, "help" under 30 % (on Easy:
  the opponent before).
- **Frame rate**: 72 / 90 / 120 Hz and hitches within noise (contact ±1.5
  points, the cue follower's cue → contact ±8 ms, the float, the coach).
- **Ladder** (points won, novice / club player / robot): Easy vs Beginner 80
  / 84 / 100 %, Club 75 / 64 / 100, Pro 67 / 67 / 97, Legend 67 / 63 / 89;
  Assisted 0 / 67 / 100, Light 1 / 17 / 100, Simulation 0 / 1 / 100.
  Club → Pro → Legend is flat on Easy (Easy neutralises placement and pace;
  the AI's error rate on Easy's safe ball is the same): an AI-profile change
  for a later round.
- **Left**: fast / wild swingers 77-79 % contact in the first session (a
  fast swing 150 ms late meets a ball a metre behind you, deliberately not
  taken); the robot wins every point on every style; a competent player's
  first tiebreak is still 7-0 (the edge starts at the 4th point).
- **Fingerprints** unchanged (Easy and the ball machine only). Tests:
  `test/round9Playability.test.js` (9).
- **Only a headset can tell**: whether people use the cue, how a real swing
  combines these errors and learns, whether the edge reads as fair, whether
  the new slow ball machine reads as slow, Quest's real tracking and frame
  hitches (the report's last section).
- **Verification**: `npm test` 747 tests, 746 + "predict performance" (a
  timing test that fails only under the shared machine's load; it passes
  alone); `tools/shoot.mjs --only warmup,landing,menus,drill,tournament,hawkeye`
  OK on this tree (hawkeye's fake-XR half once timed out waiting 600 s for a
  close call on the loaded machine, then passed alone). Screenshots: the lesson's end
  card (no ring), the Hawk-Eye verdict, the end screen at its longest
  (Sandoval, three tiebreak sets, eleven rows, the coach's line), the set
  break, a practice card with five tiles, the ball machine plate, the
  tournament's panels, the landing page at desktop and phone widths, and the
  officials' poses (`tools/world-preview.html`, `world.officials` set by hand).

## Round 9 performance (docs/dev/reports/perf.md "Round 9")

- **Allocation**: `tools/alloc-profile.mjs` (new) measures a scripted Easy
  rally's garbage per frame (shell, game.step, presenter) with V8's heap
  counter and attributes it with the sampling heap profiler. Once optimised:
  2.3 → **1.7 KB a frame** (target ≤ 2 KB); with V8's default tiering (which
  re-optimises a function only after 3000 more calls after a deopt):
  10.1 → 8.1 KB. Fields that got their first fraction mid-session (the racket
  twirl, the dribble, the AI's first slice and serve routine, the net cord,
  the replay clip) deprecated hidden classes and threw away the body's and
  the AI's optimised code in cascades: they are doubles from the start now
  (`src/core/shape.js` `seedDoubles`: values unchanged). `Math.hypot` in the
  racket's shadow and boxing Vector3 calls in the racket's sweep are gone.
  Left: the AI solver's generators (~0.7 KB a frame after a hit) and the
  re-optimisation after polymorphic deopts at a point's start (a JIT warm-up
  on the 2D page would cover it). Fingerprints and outcomes unchanged.
- **Draws** (emulator, stereo, the play scenario's match): a rally frame
  36.2 → **32.2** on average, max 42 → **38** (32-34 usually, 36 in 6 %
  of rally frames, 38 in under 1 %). The far
  player's blob, your blob and your racket's shadow are one mesh and one
  draw (`ShadowQuads`, an atlas with night's cross). 0 shader links and no
  upload ≥ 16 KB in play other than the speed display's allowed one.
- **Audio**: 16 → **6 HRTF panners** (the ball's voices; steps and the
  crowd's stands equal-power, levels and timing kept), one node per sound
  (gains pooled), never more than two murmur beds; no node growth over a
  10-minute session (test with a running fake AudioContext).
- **Loading**: three.js in its own chunk (`vite.config.js`): no change on a
  first visit (measured), 148 KB of the 505 KB (gzip) stay cached across
  deploys; the chunk-size warning is gone.
- **Governor**: Performance tier drops your racket's shadow and half the
  confetti (`tierFx`, applied between points); stepping is still down-only.
- **Tests**: `test/perfRound9.test.js` (7); `test/audio.test.js` voice-pool
  assertions follow the new rules.


## Closing pass: visuals and comfort

After an independent audit of the live build (graphics 5.5/10, its
defects named at headset pixel density). Evidence: before / after renders
from the audit's own scripts, in the session scratchpad (`c2/`).

- **Hard court underfoot** (`src/world/court.js`): the acrylic's sand
  within 3 m (detail 0.07 → 0.16, the medium octave 0.022 → 0.05, a finer
  octave at 3.1x the detail scale from the detail map's B channel, faded
  out by its own pixel footprint), the squeegee's faint streaks along the
  court (analytic 1D noise, faded the same way), crisp rubber sole marks
  in the worn zones (baseline middles, service T's: analytic, box-filtered,
  `rubberMarks`), polished pale bands painted there, and a tighter gloss
  lobe broken up by the grit. One extra texture fetch, no extra draw, the
  same program. Feet-down view: Laplacian variance 4.8 → 18.7 (court) and
  4.5 → 64 (run-off); 1 cm camera steps: the far court's frame-to-frame
  difference and flicker unchanged (no shimmer), the feet-down residual
  after registering the shift 0.28 → 0.92 grey levels.
- **The CPU's strings** (`src/character/bodyMesh.js` `FAR_STRINGS`): an
  analytic grid (a box-filtered pulse train in the bed's uv: the exact
  share of each pixel a string covers), through the screen dither; under
  64 px across it blends to a see-through 45 % fill. No string texture.
  Near-white share of the head: 82 % (solid) → 43 % at 5 m; the frame reads
  at 12 and 24 m. The human's racket has real string geometry (unchanged).
- **Comfort vignette** (`src/player/comfort.js`): only sustained speed and
  a start's acceleration (capped at 0.5) close it in, never a stop or a
  cut; it eases in (at most 2.5 a second); while the ball is within 0.6 s
  of your reach or your racket head moves faster than 6 m/s it is held at
  ≤ 0.2 (`vignetteCap`, main.js). Fake headset: vignette 0 on every hit
  frame (it was up to 0.85, a 30° window, in the 0.3 s before contact).
- **Auto-move's blink** (`src/game/humanShell.js` `AUTO_MOVE_HYBRID`): the
  default ('autoBlink', the same value) is a hybrid. A move up to 1.2 m is
  a slow glide (≤ 2 m/s, eased, the vignette ≤ 0.2); a longer one blinks
  once a ball, within 80 ms of the opponent's contact (the flight
  prediction gets four more steps a frame for those first frames, so the
  spot is known in 1-2 frames, not ~100 ms), dark ≤ 120 ms (35 ms out,
  70 ms back), never in your swing; otherwise it glides. Scripted Easy
  rallies: 0.21 blinks a ball against the Beginner (was 0.70), 0.68
  against Club (0.89), at most one a ball, started 28 ms (median) / 42 ms
  (max) after the contact, dark ≤ 97 ms; arrival 100 % / 99 %. The menu row
  says *On (glide + blink)*; the one-time notice, the lesson's words, the
  README and DEVICE-TEST say what it does.
- **The crowd up close** (`src/world/crowd.js`): the first three rows of
  every stand (242 people) draw a 284-triangle figure (a lofted torso with
  rounded shoulders, a neck, an 80-triangle head with a narrower jaw,
  sleeves and bare forearms, hands on the lap, round legs, a soft shade
  baked per vertex; no painted sunglasses) in one more instanced draw with
  the same material and program; the Performance tier keeps the old
  figures. The umpire, line judges and ball kids get a 320-triangle head
  coloured per vertex (a soft hairline) and 80-triangle hands.
- **Serve** (`src/character/strokes.js`): the racket drop starts at
  −0.30 s and hangs straight down behind the back at the lowest point
  (head 1.56 → 1.23 m, elbow at head height), then the analytic throw;
  contact time and point unchanged (racket–ball distance 0). The volley's
  take-back is compact (in front of the shoulder); standing between points
  the weight shifts from leg to leg and the racket arm is a little bent.
- **Grass** (`src/core/constants.js`): COR 0.78 → 0.77, μ 0.58 → 0.55: a
  flat ball's apex after the bounce 14-16 % below hard's (was 7-9 %), a
  little more pace kept (64 vs 62 km/h). The suggested 0.75 / 0.52 gave
  23 % and a forehand rebounding flatter than it came in (outside the
  reference band). Hard and clay unchanged.
- **Trophy moment** (`src/world/ceremony.js`): a turned cup (32 sides,
  stepped foot, knop, rolled lip, inner wall) with ear handles, a lacquered
  plinth with a brass plate engraved with the event's name (an 8 KB
  one-channel texture drawn at the ceremony), a floor-length cloth with
  folds and a hem, a soft contact shadow; 3.5k triangles + 1k confetti,
  still two draws and one program.
- **Umpire's calls** (`src/audio/audio.js`, `synth.js`): a PA bed under
  every umpire call (a soft pop and the venue's convolution tail, 0.6 s,
  from the roof's speakers), spoken or not, so a call is an event in the
  stadium even where the voice is silent; one source and a pooled gain a
  call (tested over 300 calls with the fake AudioContext).
- **Golden hour** (`court.js` `GOLDEN_FILL`): the court in the stand's
  shadow gets the sky's cool fill: near court luminance 39 → 61 (day 87),
  the warm sunlit band and the shadow's edge kept.

## Closing pass: the ladder, Assisted and the CPU (docs/dev/reports/playability.md "Closing pass: the ladder", "Closing pass: the CPU")

- **The ladder on Easy is real.** Club and up against a person on Easy play
  their profile edited for it (`src/ai/profiles.js EASY_LADDER`, set by
  `game.js _applyFeeding` through `AIPlayer.setVsEasy`; never the Beginner,
  another Play style or AI vs AI): fewer errors on Easy's safe ball, better
  first serves, more pace and depth, the open court and the angle. Auto-move's
  blink against Club and up reaches a quick player's run, not the whole court
  (`humanShell.js BLINK_REACH`: 0.5 m + 5 m/s x the time left, from the ready
  position). Easy passes or lobs an opponent at the net (`assist.js NET_PLAY`).
  The novice: 74 / 72 / 70 / 65 % → 77 / 62 / 48 / 44 % against Beginner /
  Club / Pro / Legend; the club player (stayed) 90 / 85 / 83 / 81 → 91 / 84 /
  70 / 65 %. Easy's contact and aim are untouched (every contact lands in).
- **Assisted is a middle step.** Its contact is Easy's swing-to-hit zone,
  small (0.14 m, 45 ms; `ASSISTED_CONTACT`) and grown by the coach for a
  struggler up to 4x (`COACH.full`); your own aim as before; Easy's floating
  toss, quicker; the swing cue; Auto-move at your setting (every value but Off
  works on Assisted now); the slower Beginner feed for a struggler; "back to
  Easy" after any game from the 12th point. The novice against the Beginner:
  0 → 38 % of the points, contact 29 → 85 %, serves in 21 → 93 %; the club
  player 69 → 70 %; Light and Simulation untouched (1 / 16 %, 0 / 1 %).
- **The CPU** (the audit): it serves ~2 s after you are in place (decision →
  its serve 12.4 → 5.5 s at the median, 4.5 s after A / X; a person in a
  match only); it comes to the net more (Pro / Legend net points +50-65 %,
  the net player winning 56-66 %; volleys + overheads 1.6-1.9 → 1.5-6.8 %,
  short of the asked 5 % in like-for-like matches); Club and up meet a
  stretched ball planted instead of sprinting through it (Legend forehand
  feet speed p90 4.85 → 2.82 m/s, asked ≤ 2.5; points within ±3).
- **Fingerprints** re-pinned for the three CPU items only (test/assist.test.js
  says which moved which). **Tests:** `test/closingLadder.test.js`; seeded
  realism tests whose single-match bands the deliberate CPU changes moved
  were widened with the reason in place (aiBehaviour net points and the
  legend's neutral errors, aiRealism net approaches, incident speed and the
  first-serve margin, game.test's mid-match settings run); the classic
  lesson winds a rally down again if a new one started before its step moved
  on (`tutorial.js`).
- **Tools:** `tools/style-stats.mjs --ladder [--stayed]`; `playSession` now
  tallies how each point ended, the opponent's shots and Auto-move's carries.
- **Budget** (the emulator's play scenario, stereo; and the audit's
  first-person counts, one eye):

  | | before | after |
  |---|---|---|
  | draw calls, stereo (emulator) | 32 (26-38) | 32 (28-42) |
  | triangles, stereo (emulator) | 231k | 341k |
  | per eye, baseline / net / feet views | 15 / 11 / 11 draws, 115k / 105k / 104k | 16 / 12 / 12 draws, +55.7k each |
  | shader programs | 29 | 29 |
  | texture memory | 52 MB (39 MB first-person) | 52.2 MB (38.9 MB) |
  | shader links during play | 0 | 0 |

- **Tests**: `test/closingPass.test.js` (the vignette never closes in on a
  stop and is held near the shot; the hybrid's blinks in scripted Easy
  rallies and its rules), `test/audio.test.js` (the PA bed, pooled),
  `test/venueCrowd.test.js` (the near rows), and the updated budgets in
  `round8Art`, `round8Device`, `venueLook`. Fake headset (`?fakexr`, the
  robot on Easy, 7 minutes): 38 hits, the vignette 0 on every hit frame.

## Closing fixes (after the closing pass's independent review; docs/dev/reports/playability.md "Closing fixes")

- **The serve gate** (`src/game/game.js` SERVE_GATE / SERVE_HOLD,
  `holdServe`; `presenter.js _serveGate`; `humanShell.js clearFor`): with a
  person in a match the CPU starts its serve motion only once the fade has
  been clear 1.0 s, no card the player reads is up (match, intro, set break,
  tournament, "Ready…", the lesson; a notice does not count) and 1.0 s has
  passed since one, the menu or a pause, the score's caption has been up
  1.6 s (no caption, or one still waiting behind a notice: 2.0 s since
  serveReady), and Auto-move has placed you;
  never more than 6 s of holding. The caption waits for the spawn's fade and
  is never dropped before a CPU serve. Off in headless runs (main.js turns it
  on in the headset; `playSession` in tests): the fingerprints and AI vs AI
  are untouched. Point decided → CPU serve 6.65 s at the median (round 9
  11.1 s), every CPU toss ≥ 2.0 s after the caption came up, no toss with a
  card up, the fade clear ≥ 1.0 s before its motion.
- **Notices between quick points** (`src/ui/callout.js` NOTICE.resumeBack): a
  notice cut by a point's call comes back for what it had left (plus a
  second, at least 3 s), not from its start: with the CPU serving ~2 s after
  each call, the 8 s blink notice never finished and its flag stayed due
  (found by the smoke run's report scenario, whose expectation still waited
  for round 8's "quick blink" words: updated).
- **Re-centring** no longer makes the CPU serve at once: no `hurryServe` in
  'ready' (kept for the pause after a point); a forced re-centre restarts the
  fade clock (its motion ≥ 1.01 s after the re-centre's fade cleared, was
  0.01 s).
- **Auto-move's hybrid**: the slow glide only when it has you set in time
  (AUTO_MOVE_HYBRID.early), else a blink or the ordinary glide; no blink under
  0.8 m (minBlink; a BLINK_REACH-shortened one glides); the reach at the net
  from where you stand; `game.advanceLanding()` (public) instead of the
  private `_landingStep()`. First session: out of reach 246 (round 9 260,
  closing pass 349), contact 93.8 %.
- **Assisted, told once** (settings v8 `assistNotice`, a notice: "Assisted now
  moves you to the ball and floats your toss · Change it: B / Y › Auto-move");
  Recover to centre and Auto side-step only on Assisted with Auto-move off
  (VR menu and landing page); Auto-move's list without its duplicates (the
  legacy 'on' / 'onBlink' load as 'auto' / 'autoBlink'); the Assisted lesson
  says what it does (moved to the ball, swing when it lights up, you aim).
- **Tests restored**: round 9's "first serve worth more" and incident speed
  ≤ 24.5 m/s; "Legend's neutral errors < Beginner's" strict on a 2-seed mean;
  the net bands on 3-seed means; aiMatch's "clay slower than grass" on a
  3-seed mean.
- **The CPU at the net**: follows an approach in only behind a shot that lands
  deep or wide (aiPlayer.js APPROACH_OK per level), a safer approach shot,
  closer volley position, the line covered first; net player wins 0.669 /
  0.673 (Pro / Legend, 3 seeds; closing pass 0.508 / 0.559). The Pro's
  volleys + overheads 1.9 % of shots on those seeds (2.8 % over 8): short of
  the asked 3 %. A re-plan no longer jumps the stroke's drawn clock
  (`_strokeClock`).
- **The vignette's extra draw** (the emulator's stereo range rose 26-38 → 28-42
  in the closing pass): per-object draw counts at the busiest frames
  (`__tvr.prof.maxDraw` / `maxDrawLive`, printed by `tools/xr-emu.mjs`) put the
  +2 at the bottom of the range on the near crowd and the +2 at the top on the
  comfort vignette, drawn in a rally at the 0.2 hold cap (with the hit flash
  and the close-call marker, which were already transient). Under
  `VIGNETTE.minDraw` (0.21) it is no longer drawn: at 0.2 its edge starts 58°
  from the view's centre and darkens only the extreme corners of the Quest 3
  view, by at most about 3 %. Budget (emulator play scenario, stereo): median
  34, range 28-40, in a rally max 40 (closing pass: 28-42, rally max 42);
  the busiest rally frame is now the venue, crowds, players, boards, the ball
  and its shadow, the hit flash and the close-call marker.
- **Fingerprints**: unchanged (robotClub, robotRookie, aiPro pass as pinned).
- **Tests**: `test/closingFixes.test.js`; `test/closingLadder.test.js` 6
  rewritten (the caption on screen through the real presenter).

## Polish pass 2: characters

After the independent audit (animation 6.5/10, graphics 5.5/10: "mannequin-like
faces and a faceted cap", a stiff A-pose idle, a barely airborne split step,
backswing whips). Evidence and before / after renders in the session scratchpad
(`p2a/`: `before/`, `after/`, `cmp/`, `w1`-`w3/`; the audit's scripts re-run from
`p2a/tools/`, the "before" numbers from a copy of the committed `src/`).

- **Heads** (`src/character/headMesh.js`, new): one sculpted surface from the chin
  to the crown on a grid crowded toward the face (skull, jaw, cheekbones, brow
  ridge, nose bridge and tip with wings, eye sockets, muzzle, lips and the mouth
  line, chin), its occlusion in the vertex colours (sockets, nostrils, mouth, under
  the jaw), beard shadow per look; eyeballs in the sockets with upper and lower
  lids, raised brows, turned ears with a darker bowl, a neck that flares into the
  trapezius. Hair is a shell over the scalp that thins to nothing at an irregular
  hairline (temples, sideburns, nape): cuts `crop`, `quiff`, `curly`, `ponytail`,
  `buzz`; headwear `cap` (smooth crown, panel seams, logo, curved brim), `visor`,
  `headband`, `none`. `LOOKS` / `lookFor()`: the far CPU keeps a white cap, the
  exhibition's near player a headband, each tournament entrant a look of its own
  (`colors.look` overrides).
- **Skin and fabric shading** (`src/character/charShade.js` `addBodySkin`, `SKIN`;
  `src/character/meshKit.js` `MAT`): a 4-byte `aTvr` attribute per vertex (wrap,
  subsurface, sheen, gloss) read by the bodies' Lambert, whose direct-light
  function is replaced: a wrapped, warm terminator on skin (softer on cloth), a
  Blinn-Phong sheen (sweat, eyes, shoes) and a sky glint in the eyes. Same
  material, same program key (`tvr-body-shade-1`), no texture.
- **Kit and body** (`src/character/bodyMesh.js`): a chest that stands forward of
  the belly and shoulder blades (`chestShape`), a slimmer waist, folds and armpit
  shade baked in the shirt's colours, a crisp chest logo patch, slimmer sleeves.
  Mesh helpers moved to `src/character/meshKit.js`.
- **Ready position** (`src/character/poses.js` `athleticPose`, strokes.js
  `READY_RACKET` to match): the grip in front of the belly, elbows bent, the racket
  head up, the off hand on the throat (it hung at full stretch, arms straight).
  **Between points** (`relaxedPose`): once settled (~1 s still) the racket comes up
  in front of the hips with the off hand cradling the throat, the weight on one
  leg and changed over every ~8 s; walking it hangs at the side. The earlier attempt broke three tests because the stroke's take-back
  started from a pose ~half a turn away and its interpolation flipped; see below.
- **Split step** (`src/character/locomotion.js` `SPLIT`): 0.165 s off the court,
  hips up 3 cm, feet tucked: sole lift 44 → 99 mm (median, seed 7 pro hard),
  landing at the opponent's contact (median 0 s), unchanged timing.
- **Take-back** (`src/character/strokes.js`, `src/character/playerBody.js`
  `PURSUE`): the ground strokes' and volleys' racket keys are interpolated as
  orientations (a quaternion spline, `qTrack`), not as shaft and face vectors
  rebuilt every frame (they passed near parallel between keys: a 50°-a-frame flip);
  a block turns the face toward the contact always the same way round
  (`blockSign`); before the swing window (t < -0.35 s) the racket head follows the
  take-back at ≤ 8.5 m/s (body space) and makes up any lag on a smoothstep by the
  forward swing's start (contact untouched); the follow-through's residual turn
  ends at tB with no rate left; the volleys go back to ready over 0.32 s. Racket
  head outside the swing window (72 Hz, seed 7 pro hard, 10 min, relative to the
  body): > 9 m/s 253 → 59 frames (all the follow-through decelerating at
  t = 0.2-0.28 s), > 12 m/s 11 → 0, max 15.4 → 10.8 m/s; the audit's world-space
  count (`pops.mjs`, includes the run) > 12 m/s 46 → 3 (hard), 42 → 14 (clay).
- **Sleeves and shoulders** (`src/character/sleeveMesh.js`, new; bodyMesh.js,
  playerBody.js `writeSleeves`): the ball that showed at the shoulder in every arm
  position was the sleeve's closed end cap. The sleeve is now one open tube from an
  armhole inside the torso to the hem, on four helper bones (half and full swing
  each side) with a small visual shoulder-blade shift; elbow, hand and racket are
  untouched. Contact sheets: `p2a/final/cmp/2_shoulders_*.png`.
- **Arms out of the chest** (`src/character/skeleton.js`): the elbow swivel also
  weighs the chest's depth (`TORSO`). Before, arms went up to 12 cm inside the chest
  in every stroke (`p2a/tools/pen.mjs`); now 2.9 cm at worst (backhand), and frames
  with an arm in the torso over 10 min of play 7.6-7.9k -> 0.4-0.5k. (The first half
  of this pass had raised that count to 12.9k and called it a measuring artefact; it
  was real: the off hand's throat grip swung the elbow through the chest.
  `GRIP.throat` fixed.)
- **Faces**: darker, larger iris and shaded sclera, shorter softer nose, shorter
  lower face, crisp logo patches; a slim ponytail on its own lagging bone
  (`TAIL_BONE`); less curly volume.
- **Gait** (locomotion.js `HEEL`): heel strike, roll, toe-off; brake steps. Lean
  into starts and against stops, hips sink while braking (`BRAKE_DIP`).
- **Volley** (strokes.js): the out-of-reach correction starts from rest; the worst
  one-frame racket speed step at the forward swing's start +10 -> +6 m/s (in reach
  +3 -> +2), contact still exact.
- **Reactions** (poses.js `tapPose`, `hipsPose`; aiPlayer.js `REACT`, `_react`): the
  off palm taps the strings, hands on the hips after a long rally, a bigger double
  clench for the quiet fist, a rueful head shake, weight shifting in every held
  reaction. Ordinary points get one more often: calm 0.25/0.2 -> 0.5/0.45, fiery
  0.55/0.5 -> 0.75/0.7, showman 0.6/0.35 -> 0.8/0.6 (won/lost). Same single random
  draw, same time between points.
- **First person** (`src/player/hands.js`, `src/racket/racketModel.js`): the forearm
  fades by blending, not by a screen dither (it read as dots); it draws after the
  scene's blended things and before the interface (`renderOrder` 12). The grip's
  wrap is shaded in its existing texture (overlap edges, bow, perforations, wear);
  the frame's paint has edges and shade by the grommets and is glossier.
- **Measured** (10 simulated min per surface, before = the code before this pass):
  racket at the ball at every contact (0.000 m, 3 surfaces); fingerprints pass;
  racket head > 9 m/s relative to the body outside the swing 253 -> 21 frames,
  > 12 m/s 11 -> 0; planted-foot slide by the audit's ankle measure 5.0 -> 4.7 %
  (hard), 7.8 -> 7.5 % (clay), 5.5 -> 5.3 % (grass): essentially unchanged.
- **Budget**: 13.9-15.8k triangles per player with the built-in racket, by look
  (was 9.6k; +12.4k for both at most, of 20k); draw calls, programs, geometries and
  textures equal to before in the same frames (17 / 30 / 19 / 25, `count.cjs`).
- **Tests**: `test/polish2Characters.test.js`; `test/character.test.js` mesh budgets
  12k -> 16k and 9.75k -> 16k; `test/round8Art.test.js` the forearm's fade is
  blended (it asserted the dither).

Second review (defects seen in the close renders; where it differs from the list
above, this holds). Sheets: `p2a/final/r3/sheet_before_after.png`,
`finish_before_after.png`.

- **Blotchy face**: the shading normals of the sculpted relief crossed the
  terminator under a grazing sun, and Lambert's clamp gave the patches a hard edge
  (not the vertex occlusion). `headMesh.js` `FACE_RELIEF`: skin is lit mostly as a
  smooth egg (nose, mouth, brow keep more); `charShade.js`: the skin's N.L eases to
  zero instead of being clamped. Sharpest turn of a cheek normal 37 -> 17 rad/m.
- **Eyes** (`EYE`): off-white sclera under the upper lid's shade, iris, pupil, lash
  line; thicker, closer brows. **Marks**: the ball emblem (`meshKit.js` `emblem`) on
  chest and cap in place of the blank patches.
- **Shoulders** (`sleeveMesh.js` `weldShoulder`): torso and sleeve vertices are moved
  to their smooth union at build time and share normals. **Shirt** (`bodyMesh.js`
  `SHIRT`, `clothFold`): one smooth outline, straight waist, loose hem, broad folds in
  colour and normals. The elbow's torso avoidance (`skeleton.js` `TORSO`) follows it.
- **Finishes** (`strokes.js`; the forehand redone in a third review, where the arm was
  held almost straight across the chest): after contact the arm runs out after the
  ball, then folds with the elbow bent >= 75 degrees, below the chin and forward.
  Two finishes, chosen before contact by topspin (`FLAT_FINISH` 0.5): over the off
  shoulder (`post`), or lower round the upper arm (`postFlat`). The finish keys fade
  in over the swing from `flowT` (0.05 s), the trunk catches up after the arm, and the
  racket is back at ready by ~0.8 s; it never moves slower than ~1.5 m/s on the way
  (0.2 before). Swept over 72 spins/aims/heights, both hands, running and
  open/closed stances: at most 1 cm of arm in the shirt, nothing in head or neck.
  Back to the running pose (`playerBody.js` `slerpRacket`, `gripRound`): the grip goes
  round the front of the trunk and the head over the top. The old straight blend took
  the racket ~10 cm through the torso on 48 of 67 forehands in match play; now 2 of 67,
  up to 3.3 cm.
  Two-handed backhand (`strokes.js`), same treatment: out through the ball, then over
  the hitting shoulder, both hands on, elbows bent and below the chin, the racket head
  behind the back; the chest turns on to ~50 degrees so the off arm need not cross the
  neck (it was up to 11.7 cm in it on every one in match play; now at most 1.2 cm, and
  1.9 cm in the shirt). The arm solver's torso profile (`skeleton.js` `TORSO`) includes
  the neck. Slice: same shape, but the hand no longer stops at 0.1 s nor stands still
  from 0.28 to 0.44 s. Known: on balls hit close to the body an arm or the grip is
  still against the shirt within 0.05 s of contact (the ball's place decides it), and
  a two-hander picked up below knee height has its off upper arm up to 3.4 cm in it
  for a few frames at contact.
  Volleys and smash, swept at the heights they are hit at: the forehand volley's off
  hand opens in front of the chest (folded against its own shoulder it threw the elbow
  up to 9 cm through the chest on low balls); the follow-through keys of both volleys
  track the contact less, so a player running on past the ball no longer drags the arm
  across the chest; the smash has a key at 0.24 s (the racket went 4 cm into the body
  and its head jumped 12 m/s in a frame when moving in). All <= 1.5 cm now.
  Low groundstrokes: the first finish keys followed the contact's height although the
  chest they ride on is already lowered, so on a 0.42 m forehand the trunk dived 16 cm
  after contact and came back; now 3 cm (backhand 7 -> 0), with a test.
  The backhand take-back passes
  2-3 cm further out (wider shirt). Backhand volley: the off elbow no longer spins
  ~155 degrees in 0.1 s. Contact and timing unchanged.
- **Slump, strings**: breath, head and racket go on for as long as they are held.
- **Body update**: the swivel search skips the chest test where it cannot win and
  uses tabled angles (same result to the bit): trimmed mean about 11 % less than
  before this review on the same poses. Triangles at most 15,905 a player; draw
  calls, programs, geometries, textures as before.

### Characters: pass 3 (the blind audit, animation 7.6)

15-minute matches at 90 Hz (pro hard seed 5 / legend clay 11 / legend hard 14 /
club hard 12); contact stays exact, stroke specs and fingerprints untouched.

- **Trunk hitch on the run**: the lunge was solved every frame for the contact point as
  seen from the moving body. It is solved for the root as it will be at contact
  (`predictContact`: velocity, then braking toward the stroke's place), and it moves the
  chest at most 1.2 m/s against the root (`easeLunge`); the reach lean and the turn after a stroke
  are eased too. Strokes with a chest speed step over 2 m/s in a frame: 37/53/24/29 -> 0/0/0/0.
- **Running on the knees**: the pelvis drop is capped by the run's speed (42 cm standing, 10 cm at
  4 m/s; `RUN_DROP`), the rest is trunk hinge. Knee under 0.22 m for 3+ frames off clay slides:
  3/3/4/4 -> 0.
- **Serve**: elbow at contact 114-126 -> 159-162 deg (the contact is planned with the hand's
  real turn on the handle, `regrip`; the hand holds still on it for the last 45 ms), shoulder line
  26 -> 45 deg, ball 0.12 -> 0.29 m in front of the pelvis, lower leap; the turn, side bend, knee
  bend and hips differ a little from serve to serve (`vary`).
- **Strings**: blended by the grid's cover (`far-racket-v5`), no screen dither; fill 0.30 (0.17 since the last pass).
- **Joint pops** (a joint's step changing by more than 7 cm in a frame): 1492/1894/1954/1672 ->
  ~690/890/900/910. Knees keep their side and turn at 10 rad/s, the free elbow too, the free
  hand's cup and re-aim at 9 rad/s; the foot leaves the ground softly in a run; the shoulders no longer
  jump 20 deg as each serve begins (the look was counted twice in the fade).
- Two-handed backhand elbow at contact 77 -> ~96 deg; shorts one garment with the stripe
  outside; fuller calves.
- Test: "pass 3 audit" in test/polish2Characters.test.js.

### Characters: last pass (close-up and the high ball)

- **Strings** (`FAR_STRINGS`, `far-racket-v6`): width 0.085, far fill 0.17 (was 0.15 / 0.30), a
  darker neutral, and less stacking seen edge-on; the shirt shows through at 5-24 m, the grid still reads
  at 3-5 m. The fill limits in test/round8Art.test.js moved with it (0.15-0.18).
- **High ball**: over ~1.25 m the forehand's hand was level with the face, the racket hanging from it and the
  elbow up to 13 cm over the nose. From 0.9-1.3 m up the shaft now rises 38 deg out of the hand
  (`droop`), the shoulder lifts (`adapt.highLift`) and the trunk leans back (`adapt.highPitch`):
  elbow 9-29 cm below the nose for 1.1-1.75 m, aimed left, straight or right. The two-handed backhand has the same from 1.2-1.4 m.
- **Body**: skin tones in the vertex colours (`skinTones`: warm elbows, knees, knuckles, cheeks, nose,
  ears; paler inner arm and palm side), a broader sheen; deltoid, biceps, tapered forearm and
  wrist, a fuller high calf; a sewn neckband that follows the shirt; the kit's second colour down the flanks
  (the shorts'); crew socks with a cuff; shoes with outsole / midsole / line, a midfoot panel, heel tab, tongue and
  laces; stronger brows and lips. Colour edges are vertex pairs that share a normal (`smoothPairs`).
- Same draws, programs (one key bumped) and per-pixel work; 13.5-14.9k triangles a body by look, + 1,052 the racket:
  at most 15,971 of 16k.
- Touch-ups: the shoe's upper goes straight down into the sole, which follows its outline (no tray, no gap at the
  heel); a dark flank panel is lifted to a mid tone (`flankColor`, luminance ~0.08); the knee's two caps share one
  colour and radial normals (`kneeNormals`), so their crossing is not drawn; the tongue stands in front of the sock.
- **The stand's shade on the players** (src/character/sunLine.js): each body (and your hands and racket together) has one
  vec4, a plane in the world, placed each frame from a table of distances to the shade's outline (traced once at load from
  sunlight.js's occluders). The vertex shader takes it, the fragment clamps and multiplies the direct light down to
  `SHADOW_LEVEL`: no branch (it replaced golden hour's per-pixel one), same programs. The line crosses the body at its real
  height and slant; not eased in time, it would trail the court's. Golden hour: its half-space and the stand's painted
  shade. Night: lit. A running ball kid's baked sun changes with it (officials.js `kidSun`, uRigT.w).
- Test: "last pass" in test/polish2Characters.test.js.

### Characters: second animation audit

- **Smash on the run** (`LEAP`, strokes.js): the running gait goes on to a last step aimed at the take-off; the jump
  is ballistic, from under the hips, and the feet land ahead of where they will be. A contact in reach is hit from the court.
- **Hips**: pelvis height is acceleration-limited (`PELVIS_ACC`), a foot lifts before its leg is stretched
  (`FOOT_RISE`), the reach error is blended. Elbow swivel has hysteresis (`SW_STAY`); a serve's regrip is planned (`psiPlan`).
- **Five forehand finishes** (`FINISH`: over the shoulder, round, low wrap, over the head, block), picked at contact by
  `pickFinish` from height, stretch, run speed, time and shot; `shot` / `style` vary the off arm and timing per hit and per
  opponent (hashes, no Math.random). Tests can force one with `stroke.finishHeld`.
- **Backhand**: hands and elbows further from the chest (`across`, `clear`), the hips give way to a jammed ball (`ROOM`,
  part of the solved lunge so that it moves no faster than one).
- `STROKE_DEFS` share one hidden class (`oneShape`) and per-frame scalars live in typed arrays: anything else allocates.
- **Third audit** (tests: `third animation audit` in `polish2Characters.test.js`):
  - Serve and smash legs drive to 164 deg and push off the court (`SPRING`, `LEGS`, `leapAt`); contact unchanged.
  - `reachFixup` leans from the planned contact (`atHit`, `leanFor`), limited in acceleration, never relaxed before the
    hit; the contact's shaft angle stays in the branch of the frame before (`PHI_JUMP`).
  - First recovery step: `PUSH` (outside leg loads, hips dip, the inside foot leads).
  - Waiting: `HABIT` (spin, strings, shirt), mixed per player by `ctx.style`. `roarPose` is the big reaction: after a long
    rally, or when the pose has `big: 1` (break and set points: nothing sets it yet, it belongs in `aiPlayer.onPointOver`).
  - Hands between strokes stay under 5 m/s: modes blend through two easings, `OFF_FREE_RATE` lets go of the throat, and
    `turnEase` spreads the racket's change of sides between two carries half a turn apart (both hands jumped 10 cm).
- **Fourth audit** (tests: `swingSpeed.test.js`, forearm in `hands.test.js`):
  - One swing, not two beats: after the hit the racket follows one path (`strike`: a cubic from the contact with the arm's
    velocity, then the finish's keys) paced by the length it covers (`pacedAt`, head speed falling to the finish at `settle`).
    Forehand, backhand and slice come in on a path of their own (`ride`, `swingPath`), so the head is moving well before the
    hit. Both stay within the arm's length (`withinArm`; `solver.hitReach` over 1 = the hand is off the handle).
  - Head on the ball: less trunk turn in the take-back, `NECK_YAW` 74 deg, the neck gives back what the trunk turned.
  - Your own forearm (hands.js): bone 16, aimed at an elbow guessed from head and hand (`HandRig.aimArm`, from the hand's
    `onBeforeRender`), bent no further than `WRIST_RANGE`. Solid 13 cm past the band, gone 11 cm later (`FOREARM`); beyond the wrist's range
    the solid part gets up to 7 cm shorter. A rounded end shows only looking straight down the arm. `hands-preview.html?set=swing`.
  - Serve and smash (`test/serveArms.test.js`): the off arm folds to the chest beside the head (its poles are in the chest's
    frame), the racket's drop is a loop: the take-back passes its last key moving (`preOn`, the Track's third argument) and
    the swing starts with that speed (`flow`, under 1). The planned shaft of a serve turns at most `PHI_RATE` a second.
  - Return blocked back (`postBlock`, `CHIP_*`): short take-back, 11 m/s at the hit, back by ~0.35 s; only a return under
    power 0.6. The brain shows the shot ~0.24 s before the hit, so the compact take-back is chosen by taste beforehand.
- **Round for 9 out of 10** (tests: `swingSpeed.test.js`, last one; the grids in `polish2Characters.test.js`):
  - Longer forward swing: the keys before the hit lay the racket well back, hips first; `handle` is how far `swingPath` leaves along the
    take-back's direction. `TURN_MAX`: a handle of more than half a turn goes round the other way (the head reversed in one frame).
    The finishes' keys at 0.05 to 0.66 s are fitted by search on speed left, extension, arm length, elbow flicks and distance to head, neck
    and shirt together: change one by hand only with all of the grids at hand. In the forehand the shaft must not point back at 0.45-0.66 s
    (the release would draw the racket through the neck).
  - Trunk: `INTO` / `FOLLOW` (lean into the ball, spine and head late), `LEAN_LOW` caps a low ball's pitch, `LEAN_RATE` limits how fast a
    corrected contact may move it; the shoulder reaches (`adapt.reach`).
  - Feet: `BaseLayer.closing` (a ball just hit) brings the stance in after a block or a wide ball; not on the run to a smash.
  - Waiting: weight on one hip, feet apart and turned out, brow wipe added to `HABIT`. Run: the free arm swings more than the racket's.
  - Your hand (hands.js): knuckles, tendons, creases, nails and gaps are vertices and vertex shading; `SKIN_LIGHT` is one light for hand and forearm.
- **Braking, serve lift, waiting** (test: "blind audit, round 4" in `polish2Characters.test.js`):
  - `CHECK` (locomotion.js): a run is checked over a wide foot planted ahead. The stop is not in the pose: before a hit it is foreseen
    from the stroke clock (the brain always brakes after one), otherwise seen from the braking. `FootRequest.follow`: on the run the feet
    land where the lunge takes the hips (`RUN_LUNGE`), so a wide ball is met over the outside leg.
  - Sprint into a hit ("round 5" test there): the hips go out and down (`RUN_LUNGE`, `RUN_DEEP`), the trunk leans at most `RUN_TILT`,
    the last step is `CHECK.lunge`. `hipsAhead` tells the stepper where the hips will be when each foot lands (`hipTo`); fast sideways the
    back foot may cross over (`CROSS`). `dropNow` / `HIPS_RATE`: the contact plan never counts on lower hips than the legs can reach in time.
  - Eighth audit ("eighth audit" test there). `READY` (poses.js) is the ready position, ~28 deg from hips to head over feet ~0.5 m apart;
    wide feet only in the split's landing. Its `drop` is close to a limit of the "no snap ... into a ground stroke" test. Clay slides
    (`SLIDE_FOOT.drift/start/slack`, `slideHold`): the front foot slides from where it stands or lands, the back foot stands until the body is
    past it. `LATE`: the beat of the run waits for a foot still far behind (tiny "sitting" steps into wide balls). `softHips`: hips never
    change speed faster than `HIPS_ACC`; `HIP_TURN`: nor turn. `PHI_HOLD`: the serve's shaft angle is held for the last tenth of a second.
  - Round 6 ("round 6" test there). Serve trophy: a POSITIVE bend in the serve's trunk rows raises the tossing shoulder and leans away
    from the net (+34 at -0.5 s, 0 by -0.26, -29 at the drop). The elbow pole at -0.21 s sets how straight the arm is at the hit: with
    others the median elbow falls under 155 deg. `headLevel` (skeleton.js) and `HEAD_LEVEL`: the neck takes the trunk's side lean back.
  - Hands alive: `WAGGLE` / `wag()`, off during strokes and at a run. Sprint: `RUN_ARMS` (swing, shoulders against hips, `ARM_TURN`: how
    sharply the swing turns round; the shoulders wait until a finish is over, `ctx.shoulders`). `easeHips`: the hips come back slowly after a
    stroke, so the feet can brake them. `OVER`, `LAND_SOFT`: a foot is over its landing spot before it comes down (no skims).
  - Serve: the hips' height at the hit is the trunk row's; `reach` and `girdleAt` keep the arm at ~157 deg. The keys of the racket drop
    are reached only with the shoulder girdle up until then: lower it earlier and the trunk leans back into the hit (`reachFixup`).
    After it the back leg kicks up, swings through and lands ahead of the hips at 0.38 s (`spring`), then the front foot comes up beside it.
  - `EASY`: the receiver stands upright until what he looks at moves (the toss), then gets down and wide. Below 0.5 m/s a step has no lead.
  - `offCatch` / `offMeet`: the free hand takes the throat at the end of 70 % of the forehands (`CATCH`); over the head it balances.
  - `glide` / `GLIDE_WHIP`: the less, the longer the racket keeps its speed after the hit.

## Polish pass 2: feel and sound

After the independent audit (game feel and sound 6.5/10: plausible "pock"
shapes, a dry umpire outside the mix, a skilled player winning every point of
a first match on Easy with nothing to notice until the end). Renders, the sound
table, the population runs and the freeze frames are in the session scratchpad
(`p2c/`: `sound-table.md`, `renders/before|after/*.wav`, `dry/*.wav`,
`offer-pop12.jsonl`, `full-*.jsonl`; `shots/p2c/fx/`).

- **1. The right first match** (`src/game/coach.js` `FIRST_MATCH`,
  `firstMatchComfortable`, `STRONG_SUGGESTION`; `src/ui/tutorial.js`
  `lessonResult`, `offerChoices`, the done step; `src/main.js`
  `firstMatchOffer`, `onWarmupEnd`; `src/game/game.js` one line: the coach
  hears each swing's peak speed). The Easy lesson keeps what it saw: every
  step first time, each serve swing's fastest moment, each rally contact's
  head speed and how far Easy had to bring the ball to the strings, each rally
  swing's timing and peak (the coach's probe). A first session's lesson whose
  every serve swing reached 7.5 m/s and every rally swing met the ball at
  >= 11 m/s, peaked at >= 10 m/s, within 90 ms and within 30 cm, ends on
  *You look comfortable · Trigger: play the Club opponent · A / X: start with
  the Beginner* (doing nothing for 20 s: the Beginner). The opponent is this
  session's (`SessionMode.useForSession`: stored settings keep the Beginner;
  picking an opponent in the menu makes it yours); never from *Help ›
  Lesson*, in a tournament or off Easy. From the population (12 seeds a cell,
  the lesson's records):

  | player | offered | its first match, taking it (Club) | declining (A / X: Beginner) |
  | --- | --- | --- | --- |
  | skilled (robot) | 12 / 12 | 84 / 85 points, 6.1 min | 84 / 84, 5.4 min |
  | able first-timer (new cell: σ 60 ms, 12 cm, 10-15 m/s swings) | 9 / 12 | 63 / 63, 3.7 min | 63 / 66, 1.8 min |
  | club player (sloppy; its 3-20 m/s swing is often a push) | 4 / 12 | 28 / 28, 3.7 min | 28 / 28, 2.0 min |
  | every other cell (the novice, every struggling cell, their lucky lessons) | 0 / 12 each (63 cells) | – | – |

  The rule's margins: a novice swings 2-12 m/s, so its luckiest lessons meet
  the rally ball at 8-10.6 m/s with good timing (all excluded by the 11 m/s
  contact); fast and wild swingers are mistimed (> 90 ms) or need Easy to
  fetch the ball 33-90 cm. **"Ready for more", one step further**: at the end
  of a session's first match won >= 85 % with contact >= 95 % and full swings
  (the median peak of the last swings >= 10 m/s), the suggestion is *Try
  Assisted: you aim your own shots* (*B / Y › Play style › Assisted*), still
  one a session, never in a tournament: 25 / 25 of the offered sessions above,
  7 / 8 of the club player's others; the novices keep *Next opponent › Club*.
- **2. The contact** (`src/audio/audio.js` `OWN_HIT`, `hit()`;
  `src/audio/synth.js` `synthThock`, `synthCrack`, the frame's ring;
  `src/game/presenter.js` `_contactFx`, `_squash`, `SQUASH`;
  `src/world/impactFx.js` `contact`). Your own hit (a person's: the CPU's are
  as before) is layered: the pop, then 1.2 ms behind its transient a body
  ("thock", 200-600 Hz, -40 dB in ~70 ms) by speed and how clean (sweet 1,
  strings 0.55, less off-centre, a rescued near miss 0.35), and on a flat
  (< 160 rad/s), hard (from 24 m/s) clean hit a 2-5 kHz crack; heavy spin
  keeps its brush; a frame hit keeps its clack, now with a short ring (three
  bending modes, 25-40 ms) and no body. Sound table (before → after, in-graph,
  peak dB / attack / energy < 0.3, 0.3-1, 1-4, > 4 kHz): flat 35 m/s -7.4 →
  -6.4 dB / 1.4 → 1.4 ms / -5.6 -7.3 -2.9 -15.7 → -7.3 -4.0 -4.1 -16.7 (the
  body band up 3.3 dB, the pop still leading); serve 55 m/s -4.9 → -4.7 / 1.1
  → 1.0 ms; sweet 20 m/s c60 2742 → 2353 Hz; frame 30 m/s -20 dB at 14 → 32 ms
  (the ring), pitchiness 0.27 → 0.55; the opponent's drive, the bounces and
  the applause unchanged. Haptics: already on the contact frame (tested: every
  hit of yours has its 'haptic' in the same frame); no pre-contact tick (it
  would read as the cue's). Sight: the drawn ball (never the simulation)
  flattens against the strings for a frame (-22 % x its strength) and
  stretches along its way out for two (+30 %, easing back by 40 ms; volume
  kept; no time dilation); the string bed glows round the contact for ~0.12 s
  (carried with the racket, just off the face toward you); a heavy hit (>= 28
  m/s) throws a few felt motes. Freeze frames: `fx/bed-clean.png`,
  `fx/own-hit.png` (the ball is never hidden).
- **3. Bounces and the court** (`src/world/impactFx.js`, new: one instanced
  draw of up to 32 quads, a ShaderMaterial, no texture; each event writes a
  4-float range of five instance buffers, nothing per frame but a time
  uniform; every effect gone in <= 0.36 s). Hard: a quick white scuff along
  the skid; clay: a kick of grit motes and a low puff ahead of the venue's
  slow cloud (marks.js, unchanged); grass: a skid sheen and green flecks; a
  ball in on a line, any court: a chalk puff (the tell for "in"; never for a
  ball out, tested over 2 minutes of grass); the net: a ripple out from the
  impact clipped to the net, a tick of light on the cord and a streak along
  the tape. Performance tier: `TIER_FX.impactFx` 0.5 (the chalk or the main
  layer only, dimmer); 0 would be none. Freeze frames: `fx/clay-bounce.png`,
  `fx/grass-bounce.png`, `fx/hard-bounce.png`, `fx/line-hit-grass.png`,
  `fx/net-mesh.png`, `fx/net-cord.png`.
- **4. The crowd as a director would mix it** (`src/audio/crowdDirector.js`,
  new; `GameAudio.crowdPlan`, `tension`, `hush(s, deep)`, `menuAmbience`;
  presenter `_crowdReact`, `_rallyCrowd`, `_crowdFrame`). A point's reaction
  by its kind: polite applause; good for a winner; a cheer with whoops off a
  long rally (>= 9); a groan and a ripple of applause for a double fault or a
  ball that clipped the tape and fell back; a gasp then applause for a
  let-cord winner; a groan then applause for a long rally lost; "ooh" first
  for a ball out by <= 12 cm (and on Hawk-Eye reveals, as before); the end of
  a set or the match: the big applause with whoops, a second wave from the
  other stands at 2.1 s and rhythmic clapping that falls into step from 3.6
  s. A plan identical to the last (its banks' buffers and stands) plays from
  the other stands, and bank picks never repeat a variant: never the same
  pattern twice (tested over 200 points). The hushed murmur rises from the 6th
  shot (+7 dB at full tension); a CPU lunging get (>= 0.3 m stretch, shot 3
  on) draws one quiet intake a point; the hush before a set or match point
  serve is 6.4 dB deeper; between points one person in one stand now and then
  (3-6 claps, a cough, a distant "come on!"; 2.5-5.5 s apart, never the same
  kind from the same stand twice, from the left or right stand's channel);
  the whole crowd eases to 0.35 while the menu is open; everything ducks under
  the umpire and the line judges. New banks: `stand.clap|cough|shout`,
  `vocal.whoops`, `applause.rhythm` (rhythm RMS -29.8 dB, the good applause's
  -28.2).
- **5. The umpire and the PA** (`src/audio/speech.js`; `src/ui/scoreCall.js`
  `umpireCall`; presenter `_umpire`, `_flushSay`; `GameAudio.lineCall`,
  `say(text, {now})`, `cue`). The voice is chosen once and remembered
  (`tennisvr.umpireVoice`: the same umpire every session while that voice
  exists), Apple's character voices, child and novelty voices never; rate
  0.9, pitch 0.92 fixed. Calls as on tour: "Fifteen–love.", "Deuce.",
  "Advantage, Pemberton.", "Game, Pemberton. Pemberton leads two games to
  one, first set.", "Game to you. Two games all, first set.", "Game and set,
  Pemberton, six games to four.", "Let. First service."; the score call now
  **starts with its caption** (`_scoreDueFrame`; at the latest the serve's
  hush, or 6 s), so it is always called before the server's toss (tested: no
  score call while the ball is live). "Out" and "Fault" are the line judge's:
  a formant shout (synth.js `synthShout`: four resonators on a glottal
  source, two voices; measured F0 291-296 Hz and 432-449 Hz, "out" F1/F2
  586-858 / 1155-1337 Hz, "fault" 492-561 / 870-897 Hz, 0.48 s) from the
  chair nearest the bounce (the net judge's, the umpire's chair, for a net
  serve), through its own equal-power panner with distance (never an HRTF
  voice) and a room send by distance: -14 dBFS from the near judge, -22 dBFS
  from the far one. **Not heard by a person**: the WAVs are `p2c/dry/` and
  `p2c/renders/after/call_*.wav`; if they sound synthetic, `lineCall` falls
  back to the line-call beep by setting the voice off (the fallback is in
  place). No voice, or the voice turned off: a pattern per call so the event
  is still heard (a score: the mic's click and one soft E5; a let: D6 twice; a
  game G5-E5; a set C5-E5-G5; the match the arpeggio; Out / Fault the beep).
- **6. Small feel items.** Easy's float: a soft rising tone from the toss
  (440 → 660 Hz, `chime.rise`), cut on the frame the ball lights up, where
  the "now" tick, its 30 ms haptic and the green already are (tested: the
  same presenter frame). A two-note sting on the UI bus at each point of a
  match you play (won: a rising third; lost: a falling minor third; a game: a
  fifth; a set: an octave; the match: an octave and a fifth), 15-20 dB under
  your hit. The end of the match: the ovation above (no handshake hook is
  exposed by the characters yet: not blocked on it). The menu: one soft family
  (hover tick 0.1, select 0.22, back and toggle 0.18 on the UI bus; a setting's
  row toggles, a page selects, B / Y goes back).
- **7. Met or fetched** (`src/game/hitGrade.js`, new; the second half of the
  pass). Easy resolves every contact in its zone at the sweet spot, so a ball
  it fetched 80 cm away sounded, felt and looked exactly like one met clean
  (renders bit-identical). The hit's `assist.snap` now grades it, in sound,
  hand and sight at once (presentation only; Easy's zone and results are
  unchanged): from 0.3 to 0.7 m the crack goes, the body fades and past the
  middle the strings' dull bank plays (30 m/s: c60 1791 → 753 Hz, -40 dB
  decay 231 → 88 ms); one soft 85 ms thud in place of the crisp tap; a faint
  flash, no bed glow, little squash. A near miss turned into a hit uses the
  same dull bank (c60 1701 → 736 Hz). Scripted skilled players are ~95 %
  "clean" in a first match, novices 60-65 %.
- **8. Dead time.** Idle crowd people 2.5-5.5 s apart (was 7), and behind the
  end card too. Over four set-ups, 3 seeds each (419 gaps, before that last
  change): no ball in play p50 4.2-5.3 s, p90 7.1-7.8 s, longest 11.2 s;
  nothing on court or in sound: p90 <= 1.4 s, longest 5.0 s.
- **9. The Align offer** (`racketSetup.js` `faceRoll`, `RollCheck`; main.js;
  tutorial.js `alignOffer`). Every groundstroke contact measures how far the
  face is rolled from upright. A steady, one-sided error of 12 deg or more
  over the last 6-10 contacts brings one card between points, once ever
  (`tennisvr.alignOffered`), with the game held still: the trigger opens
  Align to my hand, A / X, B / Y or 20 s is "not now"; it never changes the
  racket by itself. Not in a tournament. On 390 scripted first matches with a
  right mount: 2 false offers of the 195 it was tuned on, 8 of the 195 unseen
  (all on one seed). With 20 deg of error added (unseen seeds): 6 of 6
  robots, 4 of 6 club players, 0 of 12 novices and able first-timers, whose
  scripted face scatters 20-30 deg: it misses rather than guesses. The old
  tip is the fallback for them (24 contacts without a steady upright face).
- **Budgets** (measured): draws +1 while an effect is alive (the impactFx
  quad batch; the hit flash was there before); triangles +64 at most (32
  quads); programs +1 (impactFx, in `presenter.drillObjects`, compiled by
  warmGPU: 30 programs before and after a run of effects in the page, none
  linked); textures none. Audio: HRTF panners still 6; +5 static nodes (the
  menu fade's gain; the judges' gain, air filter, panner and send), per event
  a source and a pooled gain (your own hit 2-5 sources, one voice), the graph
  constant over 10 simulated minutes (`test/polishFeel.test.js`); synthesis
  +170 ms in idle slices (+14 ms of it before Enter VR: the contact layers,
  the chimes, the menu sounds). Mixes: worst case (a 58 m/s serve, its
  bounce, the match ovation, the chime, a shout, a gasp, the sting) -4.5 dBFS
  peak, -4.1 dBTP; stress (six serves, two applauses, the post, the chime,
  two shouts) -3.3 dBFS: the limiter and the -1 dBFS ceiling unchanged and
  never reached.
- **Tests**: `test/polishFeel.test.js` (30: the rule and each of its
  conditions, the card and its fit, the population (who is and is not
  offered), both answers and doing nothing, the session-only opponent, the
  strong suggestion, the layered contact and the layers' character, the
  haptic frame and the squash, the effects (one draw, < 0.4 s, the chalk, the
  tier), the reaction per point type, never the same pattern twice, the
  living murmur, the tension / deep hush / ducking / menu fade, the umpire's
  words, the shouts from the chairs, the patterns with no voice, the shouts'
  voicing, the float on one frame and the stings, the menu sounds, the graph
  over 10 minutes and the limiter, a contact never dropped, the remembered
  voice, met or fetched in sound, hand and sight, the roll and its rule, the
  Align card, no 7 s with nothing on court or in sound); `test/audio.test.js` (a let is the double note, a score has its
  note, the voice off is a pattern, your own hit counted with its layers);
  `test/perfRound9.test.js` (the tier's `impactFx`); `test/venueCrowd.test.js`
  (`impactFx.js`: one material). `test/assist.test.js` fingerprints untouched.
- **What still feels weak**: (Club winning nothing on Easy: see "The contest
  on Easy" below); the shouts and the formant fan are measured to target formants and
  pitch but nobody has listened to them; the crowd's one-off people are 3-4
  variants per kind; the umpire still speaks through speechSynthesis outside
  WebAudio (no room on the voice itself, only the PA bed under it); the
  Align rule is tuned on scripted players, seldom speaks up for a scattered
  swing and cannot see a tilt (pitch) error.

## Polish pass 2: venue

After the audit's "good from a distance, amateur up close" (graphics 5.5/10),
then a second walk of the venue as that auditor would: every view a player
has (baseline ahead, left, right, behind, up; at the net the umpire, the bench,
the near rows; at the feet), 20-25 px/deg, three courts, three times of day.
Renders before (`9f87f8f`) and after, comparison sheets and tools are in the
session scratchpad (`p2b/`). Everything new is baked vertex data in meshes
that existed: no draw call, no program, no texture fetch added.

- **The crowd near you** (`src/world/crowd.js`): the 114 people within
  `NEAR_DIST` (8.2 m) of where you play draw a rigged 514-triangle figure in
  the instanced draw and program they had: arms posed in the vertex shader by
  two-bone IK toward a wrist target (`nearArmIK`, `nearWristTarget`), so the
  joints meet in every pose (lap, crossed, between the knees, armrest, hand to
  the chin, a drink with a sip, filming, clapping, waving); a smooth head under
  a hair shell (hair, a cap's crown with a level rim, long hair, bald); the
  face as soft shading that fades out under two pixels; round peaks and sun
  hats, sunglasses, jackets with collars, cups as geometry. Heads follow the
  ball in yaw and pitch; `uHush` holds the crowd still while the ball flies.
  The far end's first rows (30 m) have the far figure.
- **Seats** (`stadium.js`, atlas region `seats`): rows of single moulded seats;
  an empty row was one long blue box.
- **Above the stands** (`stadium.js` `concourse`): glazed hospitality levels
  with mullions, balustrades and people at the glass, lit from inside at night
  (they sit on the lamps' level, `sun` 2.02), where a near-black slab was; dim
  behind the far baseline, a lob's backdrop.
- **Walls** (`createWindscreens`): the court's bounce baked per side
  (now `WALL_LIGHT`, below): the right and near walls were black slabs filling a turn of
  the head; the far wall, every incoming ball's backdrop, is unchanged by day.
  The wall behind you carries the event between two partners' boards. All
  columns of a side share their rows: the T-junctions beside the boards showed
  as dotted lines of bright pixels. The planters and wall caps are closed
  underneath (you saw the crowd's legs through them).
- **Shade** (`timeOfDay.js` `venue.lift`, `uShadeLift`): the stands' and
  roof's shade gets sky and court bounce (levels below).
- **Partners** (`branding.js` `SPONSORS`): six fictional sponsors in the
  atlas's free strips: every other fascia logo bay, one board on each side
  wall, two behind you, the far bench. The event keeps the far wall, the net,
  the chair and the court.
- **Skyline** (`stadium.js` `addSkyline`): towers 134-148 m out over the far
  roof, geometry shaded by the session's sun, some windows lit at night. (Its
  first version, in the sky shader, is gone: nothing is computed per sky pixel.)
  The sun disc has a soft edge.
- **People on court** (`figures.js`): hair shells and real cap crowns over an
  80-triangle head for the 320-triangle head whose cap bled into the face; at
  most 220 triangles a head.
- **Players' shadows** (`playerShadow.js` `bodyShadowAlpha`): a sun shadow is a
  standing silhouette with its feet under the body, long at golden hour, in the
  one shadow draw; night keeps the four floodlight lobes.
- **Ball** (`ballView.js` `uRim`): a pale fuzz rim.
- **Courts** (`court.js`): grass has blades at your feet (the colour map's
  per-texel noise, 2 cm squares up close, went from 0.12 to 0.03; finer blades
  in the detail map's spare channel); clay has grains. Same fetches.
- **Benches** (`furniture.js`): a racket bag and a kit bag at each, a thicker
  microphone stem.

| measured | before | after |
|---|---|---|
| draws, stereo, rally typical / maximum | 32 / 40 | 34 / 42 (2 of them the impact effects, not the venue) |
| triangles, stereo | 341k | 374k (range 356k-383k, the players' new bodies included; +0.6k after the run) |
| programs / linked in play | 29 / 0 | 30 / 0 (the one more is the impact effects') |
| textures | 52 MB | 52.2 MB |
| light venue (Performance tier), merged venue / crowd triangles | 24 832 / 29 250 | 24 832 / 29 250 |
| pixels under 12/255: behind you / right, hard, day | 39 % / 50 % | 3 % / 7 % |
| the same, clay, golden hour | 84 % / 82 % | 17 % / 15 % |
| the same, grass, night | 88 % / 82 % | 18 % / 22 % |
| ball at 24 m on its weakest backdrop (day sky), ΔL* mean / peak | 10.8 / 27.3 | 13.7 / 30.1 |
| ball against the far crowd, day / golden, ΔL* | 57 / 55 | 48 / 41 |
| far stand flicker, 6 frames of 1 cm (2nd temporal difference) | 0.884 | 0.921 |
| side stand / stand behind you | 1.63 / 1.68 | 1.66 / 1.96 |
| grass ground near / mid | 2.95 / 3.01 | 2.20 / 2.59 |

- **Performance tier**: its light venue leaves all of it out (`tierFx`
  `venueExtras` records it): the same triangles as before, no skyline, no
  glazed levels, seats as before. The shade lift, the boards, the silhouette
  shadow and the ball's rim cost the same as what they replaced.
- **Tests**: `test/polishVenue.test.js` (new); `test/venueCrowd.test.js` (the
  near figure), `test/venueLook.test.js` (venue budget 35k → 40k),
  `test/venueGrade.test.js` (a bench 1250 → 1400), `test/venueUi.test.js` (the
  tone-on-tone rule holds for the far wall only), `test/round8Art.test.js`
  (night walls 0.75 → 0.95), `test/perfRound9.test.js` (the shadow atlas).
- **Not verified**: the emulator's play scenario gave all the figures above, then
  my 45-minute limit cut it in a later stage (waiting for spawns), so that stage
  was not seen to pass. It started before the last light and balustrade
  tweaks and before the court shader's `tennis-ground-v7` was final (a second
  256 px sampler copy of the detail map, about 0.35 MB more). Nothing has been seen on a headset.
- **Still weak**: people are low-poly under 3 m (mitten hands, no ears); the
  crowd outside 8.2 m is the 74-triangle figure, still visibly faceted at 9-12 m in
  the side stands' upper rows; the net and its posts were checked (no moiré
  at 5, 12 and 16 m) and left as they were.

### Venue: daylight in the shade (second round)

- **Light**: the shaded stands and walls were dusk under a bright sun.
  `venue.lift` is a colour per session (day 5.9/5.4/4.9, golden 14/9.7/5.4,
  night 5/4.9/4.7) x the hemisphere, its fourth value the share where the sun
  reaches; per fragment in the venue, per vertex in the crowd. The walls' light
  (`WALL_LIGHT`: fabric, lettering, boards per side) is written into vertex
  colours by `windscreens.userData.setLight` when the surface or the session
  changes: nothing per pixel. Lettering is normalised against the hemisphere, so
  it is white (warm at golden hour) over any court. The side walls ease down to
  the far wall (`WALL_FADE`), which keeps its darkness for the ball and is held
  to the surface's own navy or green (`pure`).
- **Far crowd figure**: 74 triangles (was 64): separate thighs sloping to the
  knees, tapered forearms on them, narrower sloped shoulders. Performance keeps 30.
- **Front row**: the first row is 14 cm higher, the planter a 6 cm trough with
  its foliage over the cap: heads and shoulders show. Seat rows are whole seats.
- **Clay at your feet**: 3 mm grains, light and dark, and brush streaks, in the grit octave it
  already fetched; gone by about 2.5 m.

| mean L*, published -> now | windscreen | crowd | structure |
|---|---|---|---|
| hard, day: right / left / behind | 4 / 13 / 4 -> 29 / 30 / 32 | 24 / 43 / 20 -> 50 / 45 / 50 | 5 / 14 / 5 -> 36 / 35 / 36 |
| hard, golden hour | 2 / 14 / 2 -> 22 / 22 / 24 | 18 / 48 / 15 -> 41 / 50 / 37 | 3 / 17 / 3 -> 29 / 38 / 24 |
| hard, night | 2 / 4 / 2 -> 20 / 20 / 22 | 15 / 19 / 10 -> 28 / 30 / 29 | 2 / 6 / 3 -> 23 / 24 / 20 |

Clay and grass are within 4 of these. Ball on its weakest backdrop (day sky):
13.7, unchanged; against the day crowd 31 (it was 48: the crowd is lighter).
Most triangles, an exhibition rally with both bodies in view: 398k stereo.

- **Flicker behind you went up, not down**: 1.68 published, 1.96 after the
  first round, 3.02 now (target 1.75, not met). Most of it is not aliasing: the
  same frames supersampled 4 x 4 give 2.72 (1.56 published), brighter people
  moving past each other. What is aliasing is 0.74 (0.41 published): 0.9 %
  of the picture's level against 1.8 %. Side stand 1.98 (1.63), far stand 1.00 (0.88),
  clay ground from 3 m on 2.07 (2.55); clay within 1.5 m of your feet 4.2 (2.1), the grain.

### Venue: people, sun and shade (third round)

After a blind audit (graphics 7.6: people like mannequins, daylight overcast,
the crowd still, the net speckled, golden-hour lines lavender in the shade).

- **People** (`src/world/people.js`, new; `figures.js`): officials are one skin
  from the collar over the shoulder to the cuff, with collars, two-tone
  clothes, a face with brow, eye sockets and nose, a soft hairline, hands with
  thumbs. The spectators nearest you have sloped shoulders, softer hairlines
  and ten shirt patterns, which fade to their mean before they would sparkle.
  `NEAR_DIST` went from 8.2 to 8 m (95 rigged people, was 114): that pays for it.
- **Day**: the sun is lower (48 deg, was 54), warmer and stronger (6.1, was
  2.95; the baked shade keeps its level: `SHADOW_LEVEL` 0.14), the sky weaker (0.92, was 1.12). The right stand throws one crisp edge
  over the right half of the court; the stand itself now blocks the sun
  (`sunlight.js` `rows`), which leaked through it. Vertex occlusion between
  tread and riser and under the roof. The far wall is 34-38 % lighter by day (measured).
- **Crowd** (`crowd.js` `CHEER`): applause holds 2.2 s (big points 3.4 s) and
  ends person by person, settles for the serve (`cheer(0)` on `hush`); weight
  shifts and glances between points.
- **Ball kids** (`officials.js` `OFFICIALS.fetch`): run for dead balls at the
  net and behind the baselines, with knees, a pick-up and a turn; never one
  that would run into the next toss. Their ground shadows are
  quads of the shadow draw (`playerShadow.js` `KidShadows`), no longer baked, so
  they run too; by day a body in the shade of the stand has only a soft blob
  (`DAY_CAST`, `courtSun`).
- **Net** (`net.js` `NET_FADE`): a blended grid, a soft weave under a pixel and
  an even dark veil from 0.2 px a cord (`NET_VEIL`); no alpha-to-coverage, no dither.
- **Golden lines** (`court.js` `GOLDEN_LINE`): neutral-warm in the shade.
- **Golden hour, people on the court** (`stadium.js` `COURT_SHADE`): the shade the
  court has there (the stand's baked one under the session's), at the ground's
  level instead of the stands' lift; per vertex, golden hour only.

| measured | second round | third round |
|---|---|---|
| venue + crowd triangles per eye, high / light | about 161.3k / 54.1k | 153.4k / 53.7k |
| emulator, stereo: draws typical / maximum | - | 34 / 40 |
| emulator, stereo: triangles | about 398k | 374k (357k-384k) |
| programs / linked in play / uploads >= 16 KB in play | 30 / 0 / 0 | 31 / 0 / 0 |
| textures | 52.2 MB | 55.9 MB (all of the tree's changes, not only the venue's) |
| ball on its weakest backdrop (day sky), mean / peak | 13.7 / 30.1 | 15.8 / 40.3 |
| net flicker, 5 / 12 / 24 m | 13.5 / 5.44 / 4.73 | 11.2 / 2.44 / 1.39 |
| sunlit court by day, L*: hard / clay / grass | 49.2 / 58.9 / 60.4 (the pass's first sun, 4.3) | 56.1 / 64.6 / 68.2 |
| stand flicker, behind / side / far | 3.02 / 1.98 / 1.00 | 2.94 / 2.29 / 1.07 |

- **Worse**: the side and far stands flicker a little more (stronger sun,
  more patterns). **Not verified**: nothing has been seen on a headset.

### Venue: who you play, and the rest of the second audit (fourth round)

- **The cast** (`src/character/cast.js`): 44 surnames (the four levels', the
  exhibition's two, the tournaments' field), each always the same person:
  skin, hair, cut, headwear, beard, kit, shoes, racket frame, height 0.95-1.05,
  a build. 16 are women: narrower shoulders, chest, waist and limbs, a ponytail
  or a bun, a pleated skirt, a dress or shorts. One mesh, one program, at most 16k
  triangles with the racket (`test/polishVenue.test.js`). An unknown surname
  hashes to one of them. The body is built when the opponent changes, behind the fade
  (`main.js` `syncOpponent`, `setFarNow`), or at a session's or the page's start.
- **Height** is one scale of the rig (`BodyFrame.scale`); the stroke solver
  works in the scaled space, so contact stays exact. Under 0.95 a few low
  stretches missed by 3 mm: that is the limit. Shoulders are drawn in by the
  sleeves only (elbow, hand and racket stay the rig's).
- **Shadows** (`playerShadow.js`): the silhouette is one smooth curve with a
  head inside the texture; arms are soft bars (`setLimb`), yours from the
  shoulder to the racket hand with the handle, both players' rackets cast one. A
  limb fades where the trunk's shadow already is. Same mesh, same draw.
- **Night** (`charShade.js`): players take 1.85 x the direct light and 1.3 x the
  fill (a red shirt's lit part 155 -> 191 of 255, 237 by day); the rim 0.5 -> 1.15.
  The rim takes the surface's own colour (`RIM.tint`, the root of its albedo): a white one drew pale
  outlines on dark skin and dark shorts. A palm and a nail are a paler shade of
  the same skin (`paler`), never a fixed pale pink.
- **Clothes**: men's shorts are longer, creased, close to the thigh at a double hem with its shade
  on the skin; a cap's crown is ten rows (six showed as facets); more shade under the cap and the jaw. The shirt hangs over the waistband. No weave: it
  would have cost a term per pixel.
- **Venue**: the far stand is full (`END_FILL`; the seats behind you give the
  people back), a partner's panel replaces the painted clock, 26 loose groups
  of ball marks replace 360 even dabs, golden hour has a warm horizon
  (`sky.horizonGlow`, in the night dome's own term) and the towers a lit side. The boards
  have the score before the first picture (`setGame`).

### Venue: the third audit (fifth round)

- **Officials** (`figures.js` `f.close`: the net's two kids, the umpire, the nearest
  judges; about 1,900 triangles each): sleeves in rings round the shoulder, a collar laid on
  the torso's own facets, a face, fingers, rounded shoes, a cap with a level rim
  (`people.js` `capSkin`). `hairFor` (stadium.js) pairs hair and skin: never grey on a
  child. The far ones have level caps and round shoulders (442 triangles).
- **Crowd**: far torsos with one round normal and no seam, hat and hair edges
  painted per pixel, fewer white shirts, heads of one scale. `NEAR_DIST` 8.7 m, measured
  from the service line back. A far sleeve starts with the torso's own normal and a baked shade in
  the armpit (the hard line down each side is gone), the light in the shade falls off more from front to side
  (`crOpen`), long hair narrows to its end and is never light grey, no white trousers. No triangle more.
- **Golden hour's court**: an orange sun has little that blue paint gives back, and
  the sky's fill was in the shade only. The sky fills both now and the sun's
  share is `GOLDEN_SUN`: 13 L* between sun and shade on hard (was 2), 19 on clay, 15 on grass.
- **Walls**: low boards (`DADO`) along the side walls and behind you, none behind the far
  baseline; an even basket weave in the fabric's own texture, gone by about 5 m (`WEAVE_BIAS`).
- **Night**: the pool is brightest over the middle (`todPool`), the run-off, the walls and
  the stands are darker, the lamps' haze is wider. The players' light is untouched.
- **Faces** (`headMesh.js` `faceShape`): nose, jaw, chin, mouth, cheekbones and brows from the
  player's own colours; a flush that is the skin's own colour, hair in locks with a broken edge.
- **Small**: white lines (cream before) worn at the baseline's middle, a rubber mark to
  each 60 cm, strings gathered in two of five at a distance, a dark tunnel (its floor
  had faced down: the sky showed through), tops on the towers, an icon on
  every menu row, the match-over rows as tall as there is room for.

## Polish pass 2: frame rate

After the audit's 7.5/10 for frame rate. Nothing was measured on a headset: the
numbers are counts, relative costs and JavaScript time on a desktop, and no
frame rate is claimed. Method, tables and what only a headset can settle:
docs/dev/reports/perf.md "Polish pass 2: frame rate".

- **Pixels** (`tools/gpu-cost.mjs`, new: every draw's fragments and cost, as a
  session draws it): the estimated cost of the view from the baseline is down
  28 % (three alternating runs), other views 13-31 %, with at most 0.031 % of the
  pixels differing by more than 2/255. Draw order near to far with the sky last,
  a cheaper court shader and lower anisotropy, clouds and logos shaded only
  where they are.
- **Missed frames shrink the viewport first** (`src/app/viewScale.js`): 0.9, then
  0.8 of the same eye buffer, inside the session; only then a tier steps. A
  browser that ignores the request is found out in 6 frames. Verified in the
  emulator; whether Quest Browser does it is open.
- **Tiers**: Quality starts at framebuffer 1.0 and earns 1.1 and 1.2 by clean
  sessions; Performance uses 2x MSAA; Balanced is still the first launch.
- **The first minutes** (`src/app/jitWarm.js`): a throwaway match on the landing
  page. Garbage with the ball in play over the first two minutes 6.7 -> 3.3 KB a
  frame, 2.2 once warm.
- **Hitches**: no program linked and no upload of 16 KB or more while a ball is
  in play (emulated match). The speed display goes up in 12 KB bands; the crowd's
  sound banks are made in a worker (`src/audio/synthWorker.js`).
- **Session report**: the GRAPHICS line says rate, fps, share on time, worst 1 %,
  longest hitch, tier and viewport with when they changed, and CPU- or
  GPU-limited; the LAYER line says what the browser built.
- **Tests**: `test/polishPerf.test.js` (new).

## Perf pass 3: ground, governor, light path

Not measured on a headset (docs/dev/reports/perf.md "Perf pass 3").

- **Ground**: 752 -> 253 instructions, 6 -> 4 textures (light program 209 / 3); in software GL -29 % a pixel from the
  baseline, -33 % at your feet. Crisper sand underfoot, fewer and wider rubber marks, no sliver beside the lines.
- **Governor**: when a smaller picture does not help it goes back to full size, says `not pixel-limited` and uses the other answers.
- **Light path** (`src/app/lightPath.js`, `?light=`): cheaper drawing and half-rate far work inside a session, and back.
- **Point's end**: one paint or upload a frame; median of that frame 4.3 -> 1.2-1.4 ms on this desktop.
- **First 15 s**: 12.3 -> 9.2 KB of garbage a live frame.

## Perf pass 4: small stutter, the ground's shadow fetch

Not measured on a headset (docs/dev/reports/perf.md "Perf pass 4").

- **Governor**: a steady 3-10 % late is answered too, after 14-28 s (it never was); one stall across two windows no longer counts as two.
- **Session report**: frame-rate advice from 3 % late.
- **Ground**: the shadow map is fetched for 1-13 % of its pixels, its grid carries the rest: -14 to -22 % a pixel in software GL, same pictures.

## Perf pass 8: the venue's texture, the display curve, light level 4, the warm-up

Not measured on a headset (docs/dev/reports/perf.md "Perf pass 8").

- **Pixels**, software GL: an eye costs 16 % less at the baseline and the net, 7 % looking at your feet. The venue reads its atlas only where
  something is printed; the sRGB curve is a square root and a cubic (at most 0.52 of 255 off).
- **Light level 4** (`LIGHT.few`): 38 -> 32 draws at the worst, on trial, kept only if it helps. A simulated 16 ms of draws: 6.9 -> 1.0 % late.
- **Garbage**: the audit's 27 KB a frame is code not compiled yet; the warm-up plays the hands, shadow quads and ball too. Guarded in
  `test/perfPass8.test.js`.
- **Report code**: ten characters, with the final tier, the limit, the light level and the view. Eight-character codes are still read.
- **Open**: the court is still the largest cost; a load that follows neither pixels nor draws stays late; no multiview.

## Perf pass 7: the ground's shader, a step on trial, light level 3, every heading

Not measured on a headset (docs/dev/reports/perf.md "Perf pass 7").

- **Ground** 273 -> 146 operations, 4 -> 3 textures; racket 254 -> 128, hands 289 -> 159. In software GL an eye costs 6-11 % less at the
  baseline and the net, 17-21 % less looking at the racket or your feet.
- **Every heading** (`test/drawBudget.test.js`): both eyes, everything up at once: 54 draws and 412k triangles at worst -> 44 and 333k
  (309k away from the stand). `ringOf` (`zones.js`) draws the people in view of one figure in one draw. At night 44 leaves no room: a new
  mesh in the scene fails the test.
- **Fixed**: spectators missing at the outer edge of the right eye (pass 6 asked the left eye only).
- **Governor**: a small stutter nothing helped gets the step to Performance on trial (`TRIAL`); that step now brings light level 3 at once.
- **Merged draws**: ball shadow into `ShadowQuads` (`joinShadows`); string flash, streak and close-call ring into `ImpactFx` (`joinFx`,
  `closeRing`); the stand behind you into the venue's index (`foldAway`); a fade draws the vignette under it (`joinVignette`).
- **Open**: a load nothing here changes stays late; MSAA and the eye buffer wait for the next session.

## Perf pass 6: what you cannot see, the far end, light level 2

Not measured on a headset (docs/dev/reports/perf.md "Perf pass 6").

- **Triangles**, both eyes in an emulated rally: 395k -> 295k. The stand behind you is not drawn (`src/world/zones.js`), the far end's people have 34 triangles, the far player 9k of his 14k (`src/app/farDetail.js`).
- **Draws** 36 -> 38 at the median, 42 at most (limit 44). (Correction, pass 7: hard court, looking at the net; deep on clay it was 48.)
- **Light level 2** also simplifies the rest of the crowd, in one draw, between points: no upload, no link.
- **Ground**: 7-9 % cheaper in software GL (2x anisotropy on the painted map), the same picture.
- **Open**: a session late for nothing but its draw calls gains nothing; whether that happens, and what the governor finds, only a Quest tells.

## Perf pass 5: your own hit, the sky, the warm-up

Not measured on a headset (docs/dev/reports/perf.md "Perf pass 5").

- **Your hit**: the frame's logic 0.43-0.49 -> 0.12-0.19 ms at the median (Node); the opponent looks at your ball 2-3 frames later, with the same result (seeded matches identical).
- **Sky**: one texture fetch instead of three, about -35 % a pixel in software GL; the clouds' edges have another shape.
- **Ground**: half the operations a plain pixel, the same picture; software GL shows no gain.
- **Garbage** at 60-120 s: 4.4 -> 2.7 KB a frame; the warm-up tours the rare moves first.
- **Warm-up's first slice**: cut with two lines in `src/character/playerBody.js` (`made`).

## The contest on Easy (Club and up against a person)

- **Why the player won everything.** On Easy every contact lands in, and
  Auto-move's reach (BLINK_REACH: 5 m/s from the middle, wherever you really
  stood) met 98-100 % of the balls. The opponent had no way to win a point:
  it sent the ball back until it missed.
- **What changed**, in a match on Easy against Club, Pro and Legend only:
  - *reach* (`humanShell.js` EASY_REACH, OWN_LEGS, `_overReach`): a rally ball
    is reached as a person runs, from where you have got back to since your
    last shot, less what your own stick covers. Serves keep BLINK_REACH. A
    ball more than 1.2 m beyond that (EASY_LOST) moves you not at all;
  - *the opponent* (`profiles.js` EASY_LADDER): nearer the lines, the open
    court, more attacks, fewer errors. Speed, reactions and reach untouched
    (fastest seen 5.0 / 5.4 / 5.9 m/s, as before);
  - *your gentle swing* (`assist.js` easyVs) lands shorter: under 3 m/s about
    0.7 m short of the service line (was 1.5 m past it), a middling swing up
    to ~3 m/s slower. From 11 m/s the shot is the same. Still always in.
    Club and Pro only: the Legend was too hard for a novice with it.
- **Beginner**: bit-identical (6 seeds x 5 players). Assisted, Light,
  Simulation and practice do not use any of it.
- **Measured** on seeds 501-516 (800 points a cell, standard error ~1.8
  points; before: 400 points), run once after the last change. Tuned on seeds
  1-8 and 11-18; three earlier held-out runs (201-208, 301-308, 401-408) each
  led to another change, so they count as tuning. Points won, before → after
  (median rally before → after):

  | | Club | Pro | Legend |
  |---|---|---|---|
  | novice | 61 → 49 (10 → 5) | 48 → 38 (8 → 7) | 38 → 32 (9 → 7) |
  | able first-timer | 96 → 62 (9 → 7) | 90 → 45 (16 → 11) | 90 → 46 (22 → 11) |
  | club player (sloppy) | 98 → 65 (10 → 6) | 91 → 47 (18 → 8) | 80 → 38 (16 → 8) |
  | skilled (person) | 100 → 72 (22 → 10) | 98 → 58 (26 → 15) | 93 → 52 (29 → 9) |
  | skilled (robot) | 100 → 72 (20 → 9) | 98 → 25 (22 → 6) | 93 → 29 (19 → 6) |

- **"Skilled (person)" is new** (`population.js`, `robotHuman.js` personLegs).
  The old robot sprints at 6.5 m/s, more than the game's stick gives, and
  gives up on a ball it cannot run to before Auto-move carries it there. The
  Pro and Legend figures were tuned on the new one; the old robot falls far
  under the 50-60 % aimed at.
- **What is not there**: for an able first-timer the Legend is no harder than
  Pro (46 and 45 %, the same within the error); a skilled player's rallies v
  Club are 10 (aim 4-8). Not tried by a person in a headset.
- **Blinks** a ball (the novice of `closingPass.test.js`, 14 seeds): Beginner
  0.29 → 0.29, Club 0.80 → 0.70, Pro 0.77 → 0.72, Legend 0.77 → 0.69: none is
  spent on a beaten ball. Up only for skilled (person) v Club, 0.09 → 0.28 a
  ball: it is moved about now.
- Tests: `test/easyContest.test.js` (bands wider than the aims).

## The audit pass: controls and feel

A blind audit scored controls 7.7 and feel 7.4. "Before" is the tree before
this pass, with the same scripted players (see "Players" below).

- **A harder swing is a harder ball** (`assist.js` swingPace, `knee` tables).
  Easy's rally ball stood at 98 km/h from 10 m/s of head speed on, its serve
  at 130 from 16. Past the knee the pace goes on, tapering; the ball lands in
  by more topspin and a lower, deeper path, never by a cap. A hard slice is
  driven, flatter and a third as much faster. Every one of 2160 swings from 36
  places (2-40 m/s) lands in. km/h by head speed (m/s):

  | | 8 | 12 | 15 | 18 | 22 | 26 | 40 |
  |---|---|---|---|---|---|---|---|
  | Easy, before | 94 | 98 | 98 | 98 | 98 | 98 | 98 |
  | Easy | 94 | 107 | 116 | 123 | 131 | 137 | 152 |
  | Assisted, before → after | 64 | 83 | 97 | 109 → 107 | 113 → 119 | 117 → 128 | 120 → 154 |

  Easy's serve at 16 / 20 / 25 / 30 m/s: 129 / 130 / 130 / 130 → 129 / 144 / 158 / 168.
- **Your own share of a clean hit** (`OWN_SHOT`, `ownShare`): 10-25 % of your
  launch direction and spin when Easy brought the ball less than 0.35 m and
  the head is over 8 m/s. A miss is possible only from 15 m/s, by at most
  0.5 m, never against the Beginner (but with the coach's edge). Balls missed:
  novice 0 %, able first-timer 0 %, skilled 0 %, club player 1.3 % (v Pro).
- **Auto-move blinks** (`humanShell.js` AUTO_MOVE_HYBRID): glides up to 2.5 m,
  back to the middle after your shot (not in the drill), and against Club and
  up starts as the opponent swings; a stick pushed the way it goes helps and
  no longer ends it (the glide-only setting is as before). A blink waits
  0.15 s after the opponent's contact and is over 0.15 s before the bounce;
  on Easy one a point against Pro, never for two balls running against Club
  and the Legend.
  Still full black (90-120 ms): whether a dim one hides the jump cannot be
  judged without a headset. Blinks a point, 4 held-out seeds, before → after:

  | | Beginner | Club | Pro | Legend |
  |---|---|---|---|---|
  | novice | 1.0 → 0.1 | 2.7 → 0.7 | 3.2 → 0.8 | 3.3 → 1.1 |
  | able first-timer | 0.8 → 0.1 | 3.6 → 0.6 | 5.5 → 0.8 | 5.6 → 1.1 |
  | club player | 1.0 → 0.1 | 3.4 → 0.5 | 5.6 → 0.7 | 4.6 → 1.1 |
  | skilled (person) | 0.1 → 0.3 | 2.1 → 0.3 | 6.5 → 0.6 | 5.2 → 0.3 |

  The price: with the blink spent, a glide goes as far as it gets, and
  against Pro and Legend 14-18 % of the carries end late or short.
- **The pull** (`coach.js` `tight`, `contactFeel.js` FEEL): while contact is
  >= 95 % the limit comes in toward 0.6 m, never under 1.15 x the player's own
  longest recent pull (without that a novice's contact fell to 89 %). The drawn
  ball bends from 0.45 s before the hit (0.34), at most 26 m/s² across (30),
  rising to 70 (90) over the last 0.2 s (0.12). Not earlier: the miss is known
  only once the swing has begun, and moving the ball before it would move the
  player's aim with it.
  **Measured on held-out seeds, the pull itself did not get shorter**: the
  scripted players miss by what they miss by, so the limit seldom comes in
  far. Seeds 801-806, before → after, median / p90 m: novice v Beginner
  0.44 / 0.84 → 0.45 / 0.79, v Club 0.44 / 0.84 → 0.44 / 0.86, v Pro
  0.46 / 0.87 → 0.47 / 0.92; able first-timer v Pro 0.20 / 0.47 → 0.21 / 0.62.
  What fell is the late kink: acceleration across the flight up to the hit,
  p90, novice v Beginner 61 → 61, v Club 84 → 67, v Pro 86 → 68 m/s². It is
  spread earlier (p90 before the last 0.12 s 30 → 38-50). Single balls still
  pass the bound (largest 468 → 390 m/s²): not traced.
- **Assisted in order**: the Beginner feeds an Assisted player too
  (`profiles.js` FEEDING.ease, assistedServe). Novice, 600 points a cell:
  Beginner / Club / Pro / Legend 36 / 55 / 40 / 36 → 49 / 46 / 30 / 23 %
  (seeds 801-812; Beginner and Club are within the error of each other; the
  novice's contact v the Beginner is 85 → 80 %).
  **Light**: a slightly bigger zone, more aim and serve help: the club player
  v the Beginner 14 → 43 %. No pinned fingerprint is on Light.
  **Simulation**: *Serve help* (Play style page, off by default) gives your own
  toss Light's help; offered once after three double faults in a match. Double
  faults for the scripted club player: every serve point → none.
- **Clean or fetched** (`hitGrade.js` REACH): from 0.2 m, full at 0.5 m (was
  0.3, 0.7); the duller sound from ~0.42 m.
- **Offers**: Two-handed, once ever, when the off hand joined the racket in two
  rallies; the next opponent at a change of ends or the end after 7 of the last
  8 points.
- **The opponents again** (`EASY_LADDER`, `EASY_REACH`): the harder swing and
  the glides changed every match on Easy, so Club, Pro and Legend were retuned
  (seeds 1-25; two earlier held-out runs, 601-612 and 701-712, were each
  followed by a change and count as tuning). Club swings 1.42 x its own pace: rally balls 76 / 110 / 134 km/h (p10
  / 50 / 90), still under Pro's 82 / 127 / 154; legs untouched. Points won on
  Easy, held-out seeds 801-812 (600 a cell, standard error ~2), before → after:

  | | Beginner | Club | Pro | Legend |
  |---|---|---|---|---|
  | novice | 78 → 77 | 47 → 43 | 40 → 36 | 35 → 27 |
  | able first-timer | 99 → 98 | 62 → 67 | 44 → 42 | 48 → 34 |
  | club player | 100 → 100 | 64 → 66 | 48 → 51 | 40 → 40 |
  | skilled (person) | 100 → 100 | 77 → 71 | 70 → 52 | 67 → 54 |

  A skilled player finds the Legend no harder than Pro (54 and 52 %).
- **Players** (`robotHuman.js` personLegs, `sloppyHuman.js`): both now look at
  the ball again while the glide carries them and reckon with it; before, they
  planned as if a blink had already placed them. The "before" columns use the
  same players, so they differ from the tables above.
- Tests: `test/auditPass.test.js`.

## Feel and controls pass

Tests: `test/feelPass.test.js` (a test a rule). Population players, 600 points a cell, seeds 901-912 (Light 925-936),
standard error 1-2.4; tuning used 1-24, 31-35 and 41-64. The table is in the README ("What scripted players win").

- **Relief** (`coach.js` COACH.relief, `profiles.js` RELIEF): from the last 14 points; Club and up only for a player who
  returns less than ~86 % of the balls. Mean relief v Club: novice 0.41, skilled 0.01 (a step now and then, not none).
- **Legend above Pro for the skilled**: 56 v 54 % -> 44 v 53 % (EASY_LADDER.legend: err 0.56, speed 1.05).
- **Assisted**: the return's zone x 6 v the Beginner, its serve 69 / 68 km/h nearer to you: a novice is aced on 3 % of
  the points (10-14 %). `assistPlay.test.js` keeps the serve at 65-95 km/h, so it was not slowed to Easy's 62.
- **Light**: the coach helps there too (zone, aim), the Beginner is steadier (FEEDING.steady), its serve comes up to
  someone who stands still. The return's zone must let go of a good player after 4 balls: it cost the skilled player
  30 points in 100 until it did.
- **Travel** (`humanShell.js` AUTO_MOVE_HYBRID.back, `skip`): most of it was the glide back after your own shot, not the way
  to the ball. Share of live play, novice v Club / Pro / Legend 55 / 59 / 59 -> 40 / 45 / 46 %; able first-timer
  59 / 60 / 59 -> 49 / 51 / 51 %. Blinks a ball within 0.02 of before.
- **Two-handed on Automatic** (`twoHand.js` autoHold): being near the handle is not enough (125 false engagements in 66
  scripted matches) nor is time alone (one-handed passes last up to 0.46 s); still on it for 0.4 s is (longest false one
  0.25 s in 27 h). Scripted off hands only: nobody has tried it with real controllers. Settings version 9 moves a
  stored One-handed to it, unless you were offered Two-handed and stayed.
- **Own contact** (`audio.js` OWN_VOICE): starts 6.1 ms after the hit (12.2), same loudness within 1.0 dB on 7 kinds of hit.
  The 6 ms left is in every sound; probably the limiter's look-ahead (not traced).
- **Crowd**: "ooh" +4.7 dB, groan +4.5 dB (VOCAL_GAIN), no sample clipped with a big applause and a serve on top.
- **Umpire's words: tried, not shipped.** Ten words from the shouts' formant synthesiser, heard by an offline recogniser
  (pocketsphinx): 45 / 50 from a list of those ten and 23 / 50 from a list of 63 on unseen pitches; espeak-ng 39 / 40
  and 28 / 40. "All", "match", "set" and "thirty" were taken for other words. The chimes stay.
- **Simulation's serve help** was already offered after three double faults; it waits for a quiet moment between points
  (1.6-33 s in four sessions), which is easily missed.

## Clothes, people and light pass (fourth audit)

- **Hems** (`src/character/hemBones.js`): six helper bones after the sleeves' work themselves out from the pelvis and the
  thighs in their own `updateMatrix` (full swing without twist for the front, less for the back, the other leg's
  side held up when one crosses). The skirt's front follows its thigh fully by mid-skirt; under it the thigh wears fitted shorts
  of the skirt's cloth down to 7 cm above the hem, so no skin can show there. `Builder.vertex` throws on a fifth bone.
- `test/kitFit.test.js` measures cloth against limb over 110 match poses and 110 extreme ones: 0 points of thigh over
  2 mm out of a skirt in match play (before: every pose, up to 116 mm); shirt hems within 5 mm for the whole cast.
- **Form**: muscles, folds, armpits, collarbones and the shade under a hem are vertex colours and a small warp
  of the lathe; no texture, body with racket <= 15,965 triangles.
- **People in the stands and officials**: shoulders 2-3 cm wider with a corner, necks a third shorter, heads 6-10 %
  larger (`crowd.js` HEAD_DROP, HEAD_SIZE; `figures.js` NECK_DROP, HEAD_SCALE); no triangles added. A collar's ring must
  stay outside the torso's top rings: they moved together.
- **Court**: the sky's occlusion at the walls' feet reaches 1.8 m (`CONTACT`), the sun's sheen grows at a low view on the
  hard court (`LOW_SHEEN`, no new fetch), unused paint is a little deeper. Cells of the shade grid that fetch the map:
  874 (858) of 3,486.
- **End screen**: five stats (`FINAL_KEEP`'s first five a match has; the rest on Details), 16-26 px between its groups, the
  facts (or a tournament's next match) at the foot; 1085 px at its longest.
- **Net**: the doubled cords' band has a 1.5 px edge and fades out as a cord goes under a pixel (`tennis-net-v4`).
- **Bare arms** start 10 cm down: a sleeve comes up to 3.7 cm down a raised arm with the shoulder blade, and the arm's hidden
  end stood out of the shoulder. `kitFit.test.js` checks the sleeves of every shape over raised-arm poses.
- **Night**: stands' spill and fill about halved (20-27 % darker on the screen), the court's pool 1.42 at the middle, the ball's
  own light 0.64. **Side and near walls** (`WALL_RISE`): a rise from foot to top and the court's colour at the foot, both in
  the vertex colours `setLight` writes; seven broad folds in the fabric's texture.

## Last audit's faults: slice, session words, comfort

- **A hard slice stays a slice** (`assist.js` HARD_SLICE, paceForSpin; `test/auditFixes.test.js`): past the knee's pace its
  backspin may ease to -600 rpm over 3 m/s of swing, never above; what will not clear the net gives up pace, found by
  halving. Easy went 73 km/h at -1200 rpm (8 m/s) to 96 at +222 (9 m/s); now 79 / -1200, 84 / -1000, 88 / -800. Largest
  step 6 km/h a m/s on Easy (was 22), 4.6 on Assisted from 7 m/s (was 20). Topspin, flat, Light: identical.
- Win rates, old and new code on the same 60 seeds (3,000 points a cell): within 2 points everywhere (club player v Club
  67.9 to 66.0, novice v Beginner 77.0 to 75.5, the rest within 1). One 120-point match swings by +-4: `coach.test.js`'s
  late player is judged over three seeds.
- Light's hard slices still step (up to ~17 km/h at 17-20 m/s, always backspin): its wild-swipe blend, not touched.
- **A lob off a slice still leaves with topspin** (`shotMaker.js`): backspin there broke five seeded AI tests (approach,
  drop shots on clay, rally length, two motion guarantees), so it was taken out again.
- **Your session**: "Balls returned" (contacts; one met while carried counted twice before) and "Clean hits" (`hit.clean`).
- **Auto-move "On (blink only)"** (`humanShell.js` blinkOnly): never a glide, no move when too late to blink; about 2.5
  times the blinks of the default against Club, same results. Glides over 1.5 m/s have a light vignette (GLIDE_VIGNETTE).
- **Your serve's ball** is drawn at most 12 cm on at the hit frame (FEEL.jumpServe, was 27), the flash on it, the bed's
  glow on the strings. Murmur in a rally +4 dB (HUSH.level 0.4), still 16-20 dB under a hit.

## 9 of 10: fast swings, gliding, the Beginner's step

- **Fast swings** (`racketRig.js` `contactVelocity`): the racket's velocity is taken at the contact's own moment (the screw
  motion, with the turn of the frame before), not the frame's mean. 25 / 35 m/s at 72 Hz, 1 mm / 0.2 deg of noise: 2.9 / 3.7 deg off
  to 0.5 / 0.5 (median), speed within 0.3 %. **Not on Simulation**: test/assist.test.js pins it bit for bit
  (`game.js` `_humanContact`: one condition, then a new pin).
- **Gliding** (`humanShell.js` `back`, `stretch`): no glide back after your shot unless you were 4 m out; shorter carries. On the
  first card A / X chooses "no gliding" (blink only).
- **The Beginner steps up** (`coach.js` `step`, `profiles.js` `STEP_UP`, `aiPlayer.js` `setStep`): quarter steps toward Club while
  you win 7 or 8 of the last 8, back as you lose; only for a player whose own strings meet the ball (median pull <= 0.3 m), so
  never for the novice. From half way Auto-move's reach is Club's (`game.playLevel`): with the Beginner's unlimited reach it
  changed nothing. The next-opponent offer counts a stepped-up Beginner as 7 of 8 (`_dominant`), else it came a game late.
- **Wild swings** (`assist.js` `WILD_SWING`): from Club up, over 16 m/s of head at the contact, some of your own way stays in and
  it can go out by up to OWN_SHOT.miss.
- **Pace** (`ASSIST.easy.aim`): 63 km/h from a push, 69 at 6 m/s, 92 at 10 (was 65-71, 81, 101); the hard end as it was. The
  slower ball cost the novice about 4 points in 100, given back by the opponents' errors (`EASY_LADDER`, `FEEDING.ease.easy`).
- **Against a person only** (`setVsPerson`): lobs off a slice leave with backspin (`SLICE_LOB`), Pro and Legend serve
  first serves at ~2,050-2,100 rpm (`PERSON_SERVE`), same pace and percentage. CPU against CPU is as before (aiPro is pinned).
- **Light** (`COACH.aim`): the aim help comes sooner for a player whose hits miss.
- **Known**: about 1 bounce in 4,000 is drawn 0.3-0.7 m off when a swing turns or stops in the last ~65 ms before it
  (`contactFeel.js`; as often or more before).

Points won in 100, before -> after, 1,200 points a cell (24 seeds not used for tuning), standard error 0.3-1.5:

| Style, player | Beginner | Club | Pro | Legend |
|---|---|---|---|---|
| Easy, novice | 76.5 -> 75.9 | 51.6 -> 53.5 | 43.0 -> 45.0 | 30.8 -> 33.0 |
| Easy, able first-timer | 98.3 -> 84.4 | 66.2 -> 64.8 | 48.5 -> 47.1 | 34.5 -> 35.4 |
| Easy, club player (sloppy) | 99.7 -> 85.6 | 66.7 -> 66.9 | 52.6 -> 53.7 | 36.8 -> 36.9 |
| Easy, skilled | 100 -> 88.3 | 76.2 -> 74.1 | | |
| Easy, wild 20 m/s | 77.0 -> 77.4 | 55.1 -> 54.6 | | |
| Assisted, novice | 55.8 -> 56.2 | 47.0 -> 45.4 | | |
| Assisted, club player | 80.3 -> 81.1 | 56.4 -> 54.7 | | |
| Light, club player | 48.8 -> 62.2 | | | |
| Light, able first-timer / novice | 34.2 -> 43.6 / 20.7 -> 23.3 | | | |

Share of live play spent gliding on Easy: able 35 / 48 / 51 / 51 % -> 21 / 29 / 31 / 30 % (Beginner to Legend), novice
31 / 41 / 45 / 46 -> 13 / 25 / 28 / 28. The wish was 25: the rest is the carry to the ball itself. Contact is the same.
## Three grounds, a cast of people, a venue that moves (sixth audit)

- **Each surface its own ground** (`src/world/crowns.js`): everything over the stands and beyond them is the surface's own.
  Hard: the arena's roof, truss and banner, a skyline of about 70 towers in three depths, paler with distance (four window
  fronts in the atlas, `REGION.city`). Clay: an open terrace with a balustrade, parasols and plane trees on the left and
  far sides, striped awnings on the two sides that shade the court, a hillside town. Grass: a low slate roof over ivy and
  white windows, gables, a clock turret, trees and woods. One at a time: `MeshBuilder.build(..., room)` leaves spare
  vertices at the end of the venue's buffers and `setTail` writes the new top there when `world.setSurface` runs (behind
  the fade): no draw, program or texture more. **The roof edge on the right and near sides must stay at `ROOF.inner` /
  `roofY`**: it is the edge of the baked shade on the court (`sunlight.js`); the lamps hang there too (`floodlights()`).
  What a lob is seen against at the far end (the clay's balustrade) stays dark: a cream one cost a third of the ball's contrast.
- **The cast** (`headMesh.js` FACE_TYPES, MOODS, BEARDS; `cast.js` FACES, BODIES): seven face shapes, seven expressions,
  ages, three new hair styles, seven builds; thicker, shorter necks into a trapezius; folds and hems in the vertex
  colours. No joint or bone moved. `kitFit.test.js` holds the triangles and the cloth's clearance.
- **Light**: `charShade.js` BOUNCE_UP (the court's colour up the legs, one varying), SHADE_TINT (cooler light in the shade, warmer
  in the sun), a stronger rim (RIM 0.5, night 1.45). Same program and key. The far wall has the court's colour in its lowest
  0.4 m (`WALL_RISE.far`), its hue only, no lighter: a ball at the far end is seen against it. Tight patches under shoes, seats and tripods (`stadium.js` `planted`: casters 2 cm high).
- **Officials** (`officials.js` STANCE): slow weight shifts for all, the judges lean in before the serve with their eyes on
  their line (`uRigT.z`, `headHold`), the photographers let the camera down between points (they and the steward are rigs 17-20 now:
  five arrays of 21 vectors). During the toss all of it is held: the rule that nobody moves then is tested on the uniforms.
- **Crowd**: a winner brings up a few standers (`WINNER_LEVEL`, `uStandShare`), a big point one in ten, the last one a third; claps part
  5-32 cm; the nearest rows have 11 x 10 faces and round thighs (588 triangles, 70 people within 8.2 m), paid for by the
  aisle walkers, the far net kids and hidden faces of the seats.
- **Ninth audit** (`test/ninthAuditLook.test.js`). *Golden hour on hard*: `court.js` GOLDEN_GRADE lights the blue paint (sun x3.4 in
  red, a duller sky in the shade), per vertex; the walls' navy likewise (`WALL_LIGHT.golden.navy`). *Beyond the stands*: clumped
  crowns with ragged tufts, four façades, two haze depths, billowy clouds; everything a lob is seen against is kept under the
  ball's lightness. *Fabric*: weave, ties and grommets, folds, dirt in the one 512 px panel. *Roof shade* on the back four rows of
  the left and far stands (`sunlight.js` standSun: the stands only, never the court). *Players*: colour edges are coincident
  rings (`bodyMesh.js` EDGE: a hair-thin strip shades from outside itself under MSAA, a dotted seam), creases are a texture of
  slopes (`shirtCreases.js`, one fetch). *Crowd*: the first six rows behind you are round figures (`BEHIND_ROWS`, drawn only when
  you turn), knees below the seat back in front, painted lapels, claps each at their own pace; one in ten stands on a big point.
  The aisle walkers are standing stewards.
- **Lobs and the last hour of sun** (follow-up). A high ball was as light as a cloud (L* 70 on 85): the sky deepens sooner over the
  horizon, clouds are thin 12-55 degrees up over either baseline and stay full at the sides (`timeOfDay.js` sky.lob, `sky.js` uLob,
  vertex shader only), and a ball over 2.6-4.6 m gets more of its own light (ball.loft, `ballView.js` LOFT_AT). Balls at 5, 8 and
  12 m, both ends, every surface, day and golden hour: at least 24.7 L* lighter than what is behind them 15-50 degrees up. Keep hills,
  towers and glass there under about L* 65. *Clay*: hills low and hazy blue, crowns lit on the sun's side. *Golden hour*: the far and
  left walls (`WALL_LIGHT.golden.gild`) and the upper rows (`crowd.js` GILD) take the low sun.
- **Night in the stands** (follow-up, `timeOfDay.js` NIGHT_STANDS, `todAmb`, a vec3 now): a cool fill and a warm pool on the upper
  rows, the terrace and the leaves under each lamp; lit windows (hard, grass), festoons and lit arches (clay, `crowns.js`
  `festoon`). The windows turn warm only at night (`stadium.js` `todGain`: by day they looked brown). The far end's seats get 4 % of the
  pool: 6 % and an earlier start on the balustrade cost the ball up to 1.8 dL. The ball's own light at night is 0.8 (0.64).
- **Near crowd up close** (follow-up, `crowd.js`, `people.js` `hairSkin` fall ring): long hair hugs the nape and falls on the
  shoulders, short hair closes onto the neck, caps are domes, shoulders slope, thighs reach the cushion. `cInfo.y` in (-0.5, -0.05) marks
  the fall ring: only that ring may move to the neck, or a capped head grows a spike. Paid for by face triangles under the hair.

## 9 of 10, second round: a louder mix, a spoken umpire, a contest on Assisted

Tests: `test/ninePassFeel.test.js`. Nothing here has been heard or played by a person: levels are measured, the voice was
judged by a speech recogniser, win rates come from scripted players.

- **Loudness** (`audio.js` LEVEL, `synth.js` DENSE): K-weighted, gated, default volume, before -> after: a scripted rally
  -35.2 -> -24.5 LUFS, play with its applause -26.7 -> -22.5, applause -24.8 -> -21.4, the crowd's bed -42.0 -> -28.8, hushed
  -50.2 -> -37.0. No sample clipped, true peak <= -1.2 dBTP. It comes from a denser hit and bounce (a soft saturation
  in the synthesis), not from the limiter. Own hits rise 9 dB from 10 to 30 m/s and are level from there: more `sfx` only flattens them.
- **The umpire speaks** (`umpireClips.js`, `umpire.ogg`, `tools/umpire-voice.py`): 122 calls of flite's `awb` voice as a stadium
  loudspeaker, one Opus file of 348 KB fetched 1.5 s after the start and decoded at 16 kHz (12 MB). Alone in the arena's reverberation
  with the murmur 9-15 dB under it, 95 % of single calls were recognised from a list of the game's calls; in the finished
  mix, 15 of 15 whole calls. **The room share must stay low** (LEVEL.umpireSend 0.14: at 0.35 it was 9 of 15), and the PA bed is not
  played under it. Under an applause it is not clear (2 of 15 then): the calls wait for the crowd as before. A name not recorded is
  "opponent"; a tiebreak past 12, an overturned call and the like stay the browser's voice or a chime. The game has no "quiet please".
- **Assisted is a contest** (`profiles.js` ASSISTED_LADDER, `coach.js` relief): the skilled player won everything because Auto-move
  blinked him to every ball (4 times a point), not through the aim help: with your own errors at full strength he still won all,
  as he lands every ball. One blink a point did it; the opponents on Assisted are softer for the weaker players, and Club digs in
  (relief below 0) against someone who wins over 74 % (Easy: 68 %).
- **One blink a point** (`humanShell.js` AUTO_MOVE_HYBRID): at most 3.6 m; past `letGo` more the ball is the opponent's winner.
  Glides against Club and up at 2.5 m/s (3).
- **Serve help** on by default (settings version 10; whoever plays Simulation already keeps his choice); with it the Beginner
  serves softly on Simulation. `COACH.relief.light` and the zone grow faster on Light.
- **Hit grade 'near'** (`hitGrade.js`): brought 0.42-0.62 m, the clean sound without its crack. The novice on Easy: clean 48 %, near 28 %, fetched
  24 % (was 52 % fetched).
- **Two-handed, automatic**: 0.2 s of rest once it has engaged in the session, on the backhand side; else 0.4 s.
- **Serves on Easy, Assisted, Light**: the spin follows the brush's angle continuously; a faster swing is never slower by more than
  1.1 km/h (was 37). **Hard slice**: -1050 rpm at least. **CPU slices** never leave with topspin (0 of 244, was 19 of 243).
- **Contact velocity**: at 35 m/s on a known arc, within 1 deg of the tangent at 72 and 90 Hz; the frame's average is over 3 deg off.

Points won in 100, before -> after, 800 points a cell (seeds 3001-3016, not used for tuning), standard error 0.4-2.3:

| Style, player | Beginner | Club | Pro | Legend |
|---|---|---|---|---|
| Easy, novice | 76.6 -> 75.4 | 53.9 -> 52.0 | 42.6 -> 43.5 | 32.8 -> 31.0 |
| Easy, able first-timer | 83.6 -> 80.9 | 60.6 -> 57.1 | 45.8 -> 43.6 | 37.3 -> 36.5 |
| Easy, club player | 85.1 -> 88.6 | 66.6 -> 66.4 | 51.2 -> 50.6 | 38.4 -> 36.5 |
| Easy, skilled | 88.1 -> 94.0 | 72.6 -> 76.9 | 54.1 -> 57.0 | 46.5 -> 55.4 |
| Assisted, novice | 60.4 -> 56.9 | 47.0 -> 44.1 | 34.6 -> 43.6 | 25.8 -> 35.1 |
| Assisted, able first-timer | 65.8 -> 66.4 | 53.0 -> 49.1 | 42.0 -> 47.5 | 33.6 -> 40.0 |
| Assisted, club player | 80.4 -> 79.6 | 55.5 -> 56.3 | 35.5 -> 45.6 | 29.4 -> 37.4 |
| Assisted, skilled | 100 -> 100 | 99.7 -> 81.9 | 91.9 -> 61.0 | 84.4 -> 57.9 |
| Light, novice / able | 23.9 -> 35.1 / 41.5 -> 43.8 | | | |
| Light, club player / skilled | 60.6 -> 59.3 / 98.6 -> 97.0 | | | |
| Simulation, novice / club player | 0.6 -> 4.3 / 1.9 -> 6.5 | | | |

Blinks a point, novice on Easy v Club / Pro / Legend 0.71 / 0.78 / 0.97 -> 0.52 / 0.52 / 0.52 (never over 1, was up to 5), mean jump
3.4-4.3 -> 2.7-2.8 m, glide speed p90 3.0 -> 2.5-2.8 m/s. **Not moved**: the share of live play spent gliding (25 / 28 / 28 -> 25 / 27 / 27 %).

**Still open**: on Assisted a novice finds Pro no harder than Club (both 44 %); on Simulation the Beginner still aces the novice on 43 %
(47): he loses there because his strokes miss, which serve help cannot mend.

## Blind audit 11: the look (venue and characters)

- **Spectators** (`crowd.js`): near figure 536 triangles, everyone else 100 (sides, behind), 32 (far end): shoulders, upper arms and
  forearms posed by one IK in the shader (`NEAR_RIG`); hands meet before the chest; leans and weight shifts at each person's own times.
  Rigged: three side rows (`NEAR_DIST`), four rows behind you (`BEHIND_ROWS`, 6 before). The 32-triangle figure from 16.5 m (`END_DIST`).
  Faces fade to two soft dots, then to nothing (`FACE_GLSL`, shared with the officials; called once a pixel). Sunglasses about 1 in 20.
- **What the view leaves out**: `crowd.zones` gives a box per stand and half (`boxOf`); `zones.js` draws only the people in view.
  `test/drawBudget.test.js` holds the triangles: run it after adding any to a figure or the venue (about 1,000 to spare).
- **Light level 1**: the near rows beside you as the ordinary figure, everyone behind you as one 60-triangle mesh.
- **Performance tier**: `crowd-front` (`FRONT`: six rows, 14 m) draws the full figure, +20k triangles, +1 draw, no program (its own `uLite`).
- **Walls**: a second fold frequency and slack in the curtains, court bounce at their foot; stone courses on clay's wall
  (`REGION.stone`); roof underside in shaded cells; a photographers' hatch and a service door in the right wall (`addWallOpenings`).
  No lamp line and dim rooms behind the baselines: a ball 8 m up is seen against them.
- **Trees**: bunches of leaves round every outline, and trees turned so that this outline faces where you play (`toYou`); darker undersides;
  the nearest towers' windows darker. Crown limit 11,500 triangles (`test/polishVenue.test.js`).
- **Light**: `DAY_SHADE` (court.js) moves a share of the sun's flat light to the sky by day: shade lighter and cooler, sunlit court unchanged;
  `SPARKLE` in the court's gloss lobe; gloss on the net tape; `RIM.gain` 0.8.
- **Faces** (`headMesh.js`): mouth painted to its corners, harder nose shade, a catchlight quad in each eye, no peak shade on dark skin,
  long hair ending in locks. Officials: a glint, ringed iris, jaws no longer lit from the court alone (`figures.js`).
- **Ground close up**: the mowing stripes fade over 12 cm and wander (`MOWN`); the dust on the lines is smooth, the grain only thins it.

## 9 of 10, third round: kicks, slices, a ladder on Light, gentler carrying, a new umpire

- **Second serves** (`profiles.js` PRO_KICK): Pro 134 km/h, 4,050 rpm (145, 3,300), Legend 140, 4,260 (159, 3,500), axis tilted (7.5 degrees of
  side kick, 4 before), 0.45 m over the net (0.32), 1.38 m high at the baseline. In play as often (94 / 96 %). More is not to be had: from
  2.75 m a serve that lands in clears the net by 0.45-0.6 m at most at this pace; 0.6-1 m needs 107 km/h or less.
- **Slices**: 14-17 % of Pro's and Legend's backhands against a person (2-5 %; `sliceWish`).
- **String bed**: restitution falls with impact speed above 20 m/s (`racketSpec.js`), in the contact and in the aim solvers alike.
- **Openings** (`profiles.js` OPENING, `AIPlayer.setOpening`): against a person on Easy, Assisted, Light, Club and up play their first 3-4 balls
  nearer to you and softer; their serve is slower. Easy v Club / Pro / Legend: 2.6-3.1 / 3.3-5.1 / 3.4-5.0 opponent shots a point (1.8-2.6).
- **Light** has its own ladder (LIGHT_LADDER), coach relief from Club up, and Assisted is offered after a heavy loss (`coach.js` afterLoss).
- **Assisted**: relief goes further while under half the points are won (`relief.deep`), the zone up to 5 x from Club up (`fullUp`).
- **Auto-move**: at most ~2 m/s (2.2; Beginner 3.0), 8 m/s2 (Beginner 12), from the opponent's swing on. Median glide 1.9 -> 1.1-1.4 m/s, over 1.5 m/s
  for 7-10 % of live time (16-21). Not much moved: the share of live time gliding at all, 25-31 -> 23-28 %.
- **`ui/motionAsk.js`**: "Easily motion-sick?" asked on its own, once, after the first point that carried you or a second of smooth
  turning; A / X: Auto-move blinks only and Turn Snap 45. A smooth turn during a glide keeps the turn's shading (`comfort.js` vignetteCap `turn`: the
  glide's ceiling of 0.2 held it down) and moves you no way off the glide (test/ninePassSystems.test.js).
- **Umpire**: Kokoro-82M (Apache-2.0) from npm, `tools/umpire-voice.py`; a folder of recordings replaces it (README, "Your own umpire").
  The recogniser that checks it knows only the game's calls, so it passed "Mawty" for Moretti: names are now checked against near misses too.
- **Mix**: rally -24.5 -> -19.9 LUFS, match -22.5 -> -20.5, true peak -1.1 dBTP; the gasp 8 dB up.

Points won in 100, before -> after, 800 points a cell (seeds 4001-4016, not used for tuning; Assisted's "before" is the table above, seeds
3001-3016), standard error 0.4-2.1:

| Style, player | Beginner | Club | Pro | Legend |
|---|---|---|---|---|
| Easy, novice | 76.3 -> 75.1 | 54.6 -> 52.3 | 41.0 -> 41.6 | 35.4 -> 35.1 |
| Easy, able first-timer | 81.3 -> 79.4 | 58.8 -> 60.0 | 45.6 -> 42.5 | 33.6 -> 37.5 |
| Easy, club player | 90.4 -> 84.3 | 69.0 -> 64.0 | 51.5 -> 53.0 | 36.3 -> 42.6 |
| Easy, skilled | 91.9 -> 88.5 | 76.0 -> 71.0 | 57.8 -> 61.8 | 54.8 -> 52.8 |
| Assisted, novice | 56.9 -> 59.6 | 44.1 -> 42.6 | 43.6 -> 40.9 | 35.1 -> 36.1 |
| Assisted, able first-timer | 66.4 -> 68.8 | 49.1 -> 47.4 | 47.5 -> 45.5 | 40.0 -> 39.4 |
| Assisted, club player | 79.6 -> 81.0 | 56.3 -> 51.6 | 45.6 -> 47.0 | 37.4 -> 44.4 |
| Assisted, skilled | 100 -> 99.7 | 81.9 -> 79.8 | 61.0 -> 67.3 | 57.9 -> 56.0 |
| Light, club player | 59.3 -> 61.5 | 20.3 -> 40.8 | 9.8 -> 33.9 | 5.0 -> 29.5 |
| Light, skilled | 97.0 -> 96.3 | 79.0 -> 90.4 | 31.6 -> 63.0 | 16.4 -> 53.5 |
| Simulation, skilled | 95.4 -> 95.3 | 68.3 -> 68.6 | 21.0 -> 22.1 | 14.6 -> 13.9 |

**Still open**: a novice on Assisted takes 3 matches of 10 from Club (0) and none from Pro; first-timers on Light v Club and up 14-20 %; Legend is
clearly over Pro between two CPUs (65.6 %) but hardly for a person on Simulation; Legend's faster strokes hurry another legend into cut-short swings whose
trunk steps over 2 m/s in a frame about 10 times in 570 strokes (2-5 before; `test/polish2Characters.test.js`).

## Graphics round after the blind visual audit (8.0): heads, crowd, forearm, judges, court close up

- **Players**: faces built from planes (jaw, cheek, brow, neck muscles, ears); hair, beard and brows have a per-pixel torn edge from one vertex attribute
  (`aHair`, `charShade.js` HAIR): no draw, no texture. Shirt creases: armhole seam, collarbones, a back of its own (`shirtCreases.js`). Bodies stay
  under 16k triangles with the racket.
- **Crowd**: bare neck, four hair outlines, muted shirts darker in the shade, the same triangle counts; key `tennis-crowd-v15`.
- **Your forearm**: a straight cut to the eye, fading over 0.18 m (`hands.js` FOREARM).
- **Officials**: line judges sit upright, head level, and lean in for a ball near their line; the hatch is dark with two lenses, no cards.
- **Court** (`court.js`): within about 4.3 m more grain and paint edges worn in by up to 11 mm (they take away line coverage, not colour: a
  recoloured edge left a pale outline). Ball marks are painted into the colour map: nothing per pixel.
- **Beyond**: round festoon bulbs (4 a span instead of 7: paid in triangles), towers with a sunlit and a darker face, thin veil round the clouds.
  The towers' sunlit side may not go over x 0.65: at 0.84 a lob 23 m off at 15 degrees fell to 21 L* (floor 23.3).

## 9 of 10, fourth round: aim that counts on Easy, shorter Assisted rallies, being moved less

- **Aim on Easy** (`assist.js` EASY_SPREAD, spreadX; OWN_SHOT): your swing's direction sets where the ball lands (about 2 / 3 / 3.7 m to the side for
  12 / 20 / 40 degrees; it was 3.7 m for all three until the coach had seen steady contact). Clean, quick hits keep 0-45 % of the real
  shot (10-25). From Club up a clean hit aimed more than 40 degrees off goes over the sideline. Before, a swing that clean could miss without being aimed far.
- **Assisted, long rallies** (`profiles.js` LONG_RALLY): against Club, from its 6th ball of a point on, the opponent goes for more and misses more. Good player:
  14.1 -> 7.0 of its shots, 41 -> 20 s a point. Begun at its 3rd or 4th ball it also gave weaker players 3-6 points in 100. Pro and Legend: not needed (5-6 shots).
- **Being moved less** (`humanShell.js` AUTO_MOVE_HYBRID): a ball within 0.7 m moves you nowhere, a carry stops 0.35 m short, no lean before the
  contact. Gliding against Club and up 24-30 -> 5-18 % of live time. *On (moves you less)*: 1.4 m and 0.85 m, about half the metres; it costs a beginner about
  15 points in 100.
- **Moved less, a first-timer without the coach fell from 45 to 38 points in 100 against Club** (`test/easyPlay.test.js` caught it: the start before the opponent's
  contact had won him balls once the point's one blink was spent). Paid back by the opponent, not by gliding: OPENING.easy, more error in its first
  four balls, its serve 1-2 % slower. 44.2 now, 44.6 before.
- **Slow swings** (`racketRig.js` SLOW_FIT): under 8 m/s (faded out by 11) the contact's velocity is fitted over 5 frames in the racket's frame: direction error p95 6.7 -> 3.3 degrees
  at 72 Hz, 8.2 -> 3.8 at 90 (7.5 m/s, 3 mm and 0.5 degrees of jitter). Fast swings as before.
- **Sound** (`audio.js` OWN_LEVEL, FAR_SERVE): your hits -27 dB at 10 m/s to -15 at 40 (they were within 7 dB); the opponent's serve 3 dB down.
- **Smaller**: Simulation says what it is on its menu row and offers Light after four missed balls and under 25 % won; a trigger skips the wait after a point.

Points won in 100, before -> after, 800 points a cell (seeds not used for tuning. Easy, Club and up: both on 7001-7016;
the rest: before the table above, seeds 4001-4016, after 6001-6016), standard error 0.1-1.7:

| Style, player | Beginner | Club | Pro | Legend |
|---|---|---|---|---|
| Easy, novice | 75.1 -> 73.9 | 53.8 -> 52.8 | 42.0 -> 43.3 | 34.6 -> 33.0 |
| Easy, able first-timer | 79.4 -> 78.5 | 58.6 -> 58.3 | 44.3 -> 45.1 | 39.0 -> 37.8 |
| Easy, club player | 84.3 -> 84.9 | 66.8 -> 67.9 | 53.8 -> 59.3 | 40.6 -> 43.8 |
| Easy, skilled | 88.5 -> 94.1 | 73.1 -> 75.8 | 60.9 -> 65.3 | 54.3 -> 57.3 |
| Assisted, novice | 59.6 -> 59.0 | 42.6 -> 44.9 | 40.9 -> 41.3 | 36.1 -> 36.4 |
| Assisted, able first-timer | 68.8 -> 65.3 | 47.4 -> 49.9 | 45.5 -> 43.8 | 39.4 -> 42.3 |
| Assisted, club player | 81.0 -> 82.3 | 51.6 -> 52.8 | 47.0 -> 45.0 | 44.4 -> 42.3 |
| Assisted, skilled | 99.7 -> 99.9 | 79.8 -> 75.5 | 67.3 -> 66.0 | 56.0 -> 57.5 |

Light and Simulation moved by at most 3.1 (standard errors up to 2).

**Tried and taken out**: a ball drag that rises with spin (C_D = 0.51 + 0.25 S / (2S + 1)). It is worth 1-2 km/h, moves every CPU match, and with it seeded tests of
the opponents and of their strokes failed (aiBehaviour, aiMatch, assistPlay, characterMotion, serveArms, polish2Characters); its sources were not checked either.
**Not done**: the drawn ball still jumps up to 0.27 m (p90) on a ball fetched by a swing that starts under 0.1 s before the contact: nothing forecasts it.

## Work stopped here at the owner's request (2026-12-25)

The last blind audits (on a363ce6, before this round) are in `reports/audit-visual-8.md` and
`reports/audit-systems-6.md`: physics 8.8, performance 8.4, game feel 8.3, animation 8.2, VR controls 8.2,
graphics 8.0. This round answers most of both lists; it has not been audited itself. Still open:

- Animation: short walks with running arms, too much knee flex at forehand contact (63 degrees, 30-45 wanted),
  the swing speed on soft shots, a livelier bounce in the ready position.
- Physics: drag that rises with spin (tried and taken out: it moves every CPU match; needs sources and a re-pin).
- Feel: the drawn ball's jump on fetched hits (p90 0.27 m).
- Graphics: trees faceted close up, the hedge's pattern, the forearm's fade seen in stereo.
- Performance: multiview, state changes and sorting in render(). Nothing has been measured on a headset.
