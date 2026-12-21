# CHARACTER worker report (src/character/*) — final. 22 tests pass. Read src/character/playerBody.js header for detail.

API
- new PlayerBody({handed='right', colors:{shirt, shorts, skin, hair, shoes, racket, …}, racketMesh?})
- group, update(dt, pose), racketHead(out), tossHand(out), dispose()
- extras: racketFace(out) (world normal of the string face meeting the ball), racketMatrix(out), triangles.
- Imports in Node (no DOM). update() allocation-free, ~0.05 ms per body.
- Budget: 4 draw calls / 7.3k tris with the built-in racket; 7 draw calls / 11.9k tris with createRacketMesh().
- BODY.racketReach was corrected to 0.41 by the orchestrator (palm to string centre) after this report.

What the brain/integrator must respect
- Stroke timing: start pose.stroke at strokeStart(type) or earlier and advance t by dt. contactPoint is re-solved every frame (small corrections fine).
- Lead time for a full-looking stroke: forehand/backhand 0.77 s, slice 0.76 s, volleys 0.34 s, overhead 0.9 s, serve 2.0 s. Later starts still hit exactly
  (down to ~0.08 s before contact; the windup is compressed).
- New stroke = stroke goes null→set, type changes, or t jumps backwards. After t passes `follow` the body fades back to locomotion by itself.
- Yaw: stance facing (toward net/target); the body does the unit turn itself. Keep yaw steady from t = −0.25 to +0.05. Body rate-limits yaw.
- Position: players should stop about 0.3–0.45 s before contact.
- Serve: action 'serve' with ballInHand beforehand; start the stroke at t = −2.0. Read tossHand() on the frame t reaches −1.0 and launch the ball
  from there (equals serveReleasePoint, hand rising). Keep pose.position at the serve spot. The body jumps and lands ~0.5 m inside the court around
  t = +0.2..+0.45, then steps back unless you move position forward → start recovery from the landing spot after about +0.3.
- Split step: splitStep = seconds since the hop began; take-off 0.05 s, wide landing ~0.2 s.
- Head tracks lookAt; locks on the contact point −0.14..+0.16; follows the toss during the serve.
- A jump of > 1.5 m in position (between points) resets the feet.
- While pose.ballInHand, the game must draw the ball at body.tossHand() (the body does not draw a ball).

Known weaknesses: mitten hands (off hand always a fist), wrist has no joint limit, slight waist volume loss at full twist, no arm/body collision,
overheads/serves at the minimum heights hit with a slightly bent arm, very late arrivals give a wide lunging stance.
Preview: tools/character-preview.html?clip=…&t=…&strip=…&y=…&cam=…&hand=…&racket=real (default clip=rally loops a scripted rally).

## Polish pass (later)
- Hands are now real hands (palm, thumb, four fingers) with grip / open / cup poses chosen automatically; tossHand() is the centre of a ball
  resting in the cupped palm. Wrist joint limits with regrip + elbow swivel; new head, kit details, waist twist bones.
- Still 4 draw calls; 9.0k triangles with the built-in racket. update() ≈ 0.033 ms per body.
- New optional colours: colors.trim, colors.cap, colors.capBrim. Preview: &kit=white|red, &close=hit|off|hands|head|…
- body.handWeights / body.handShown expose the off-hand pose blend.

## Motion pass (audit findings 1 and 5)
Measured against the audit's own metrics (seed 7 / 3 / 11, 15 simulated minutes per level, the far body as presenter.js drives it, the
game frozen at 0876d82 so the moments are the same): strokes with a pelvis pop > 5 cm 0 (was 22-126 per level), max pelvis step per
frame 1.1-1.5 cm at 90 and 72 Hz (was 26-32 cm), lowest pelvis in play 0.52-0.61 m (was 0.19-0.33), knees never below 0.20 m (were
below the court), planted stance <= 1.13 m (was up to 1.94; at contact with both feet down p90 0.71-0.76 m), planted-foot slide frames
-95 %, legs through each other -80 %, racket-to-ball error at contact still 0.000 m. strokeSpec.js is unchanged.

Pelvis height (skeleton.js)
- legDrop is continuous: each foot counts with its support weight (Stepper.support: 1 planted, fading out/in over the first/last 30 % of
  a step), a foot beyond horizontal reach asks for the pelvis at its own height instead of being ignored, and a foot trailing behind
  the hip may roll up onto its toes (toe-off, up to 0.85 rad) instead of pulling the hips down. No more 0.26 m cut-off or cap.
- preparePelvis(): the final pelvis height = layers' height - legDrop, >= PELVIS_FLOOR (0.48 m), rate-limited to pelvisVMax
  (PELVIS_VMAX 1.0 m/s = 1.1 cm a frame at 90 Hz). A rate limiter, not a filter: no lag while the target moves slower than that, so
  authored knee bends are followed exactly. PlayerBody calls it after the feet and before reachFixup (which now uses it); solve()
  calls it itself when used standalone.
- solve(): a leg that cannot reach lifts its heel about the ball of the foot (feet bearing weight only, rate-limited, never maxing out
  for a foot in front of the hip), knees are kept above KNEE_FLOOR (0.20 m: turned outward about the hip-ankle axis) and at least
  0.16 m apart (separateKnees). New fields: pelvisY, pelvisTarget, footPitch, ankleErr, knees.
- Jumping strokes (serve, overhead): the limit is JUMP_STEP / dt (1.48 cm a frame at any frame rate) and both feet rise onto the toes
  through the leg drive (JUMP_HEEL); only a leap for a ball at the top of the reach (the limit could not reach the contact height in
  the time left) may go faster, up to LEAP_VMAX 2.4 m/s - seen only on some overheads (19-27 frames per 15 min at Pro/Legend, max
  1.9-2.0 cm a frame).

Footwork (locomotion.js Stepper)
- A planted foot never slides: the old drag (a foot > 0.62 m behind was pulled along) is gone. A foot steps now when it is far from
  its rest spot, out of the leg's reach of the hip (> 0.56 m and getting further, or the solver could not reach it last frame), or
  crossed onto the other foot's side after a fast body turn - lock or no lock, with a short flight if the other foot is mid-step.
- Every landing spot is capped: <= maxStance from the other foot (1.0 m standing, 0.92 m + 0.08 in a stroke, 1.6 m at a run, which has
  no double support) and <= 0.66 m from where the hip will be. Anti-crossing applies to every gait (hip frame), and a swing foot's path
  bends round the other foot. Phase-driven steps never jump: progress at most 2x its pace, a late lift runs on its own clock, the
  landing spot moves at a bounded speed, and the drawn foot moves at most 2x the body speed + 2.5 m/s.
- Walk: up to ~1.8 m/s a walk, then a jog (shorter ground contact); walking bobs up over the planted leg. Split step: a 3.5 cm hop
  (what its 0.15 s of flight allows), was 6.5 cm.

Strokes (strokes.js)
- Running strokes: StrokeLayer.run (0..1 from the smoothed body speed, 1.3-2.8 m/s). Still running into the ball, the gait keeps
  stepping through the stroke (no locked stance, no scripted set steps), the knee bend is lighter, the trunk leans into the run and the
  hips open toward the travel while the shoulders stay where the stroke has them. Jumping strokes hand over to the gait after landing.
- The stroke stance follows the contact offset at most 0.45 m (x) / 0.4 m (z) and stays within STANCE_MAX 0.92 m; the lunge shifts the
  pelvis at most 0.32 m sideways (over the front foot) with an extra drop of 0.15 m; the knee drop is soft-limited to a full lunge
  (pelvis ~0.52 m). Low forehands/backhands drop the racket head well below the hand (droop up to 42 / 38 deg) instead of crouching.
- The contact prediction uses the solver's own leg model (toe-off, floor) and none while running (the feet will have stepped again);
  the contact shaft angle stays coherent through the forward swing (it used to jump ~30 deg to the other side of a reach limit).
- Serve: a continuous racket path through the trophy (slowest 0.1 s ~1.2 m/s, was 0.08), the arm rises later (trophy ~-0.5, tip
  vertical -0.36, drop from -0.25); a ~65 deg knee bend into one even leg drive (~1 m/s), take-off 60 ms earlier, softer landing.
- Slice: long through the ball, then out toward the target and up on the right side, face open, off arm back (no topspin wrap).
- Volleys: racket head above the wrist (level only on very low balls), low volleys taken with the knees (lowDrop 0.7, lowPitch 8).
- Overhead: scissor-kick take-off 80 ms earlier, same landing.

Between points (locomotion.js BaseLayer, poses.js)
- Ready / receiving: a ~0.6 Hz weight shift (hip drops on the free side, trunk upright), bursts of three small bounces on the toes
  every ~3.4 s, the racket twirled in a loose grip every ~4-7 s (off hand lets go and re-grips; also while walking back). Idle motion
  range 5-7 cm per 1.5 s (was 1.2 cm, a pure bob).
- Pre-serve: three ball bounces after settling (Dribble: real ball physics from wherever the hand lets go, caught at waist height,
  eyes on the ball, racket at the right hip), then ball and racket together. tossHand() returns the ball while it is out of the hand,
  so the game draws it bouncing with no change outside src/character (presenter already draws the held ball at tossHand()). A serve
  that starts mid-bounce lets the ball finish its flight into the hand. (No bounce sound: that would need the presenter/audio.)

Cost and allocation
- update() ~30-35 us per body in Node (was ~29-31); tools/bench.mjs and the new test measure ~2.2-2.3 KB of boxed doubles per call -
  it was ~2.4 KB at 0876d82 (not zero, as the earlier reports said; nothing measured the body). Keyed double stores (mode weights) and
  doubles passed to the pose helpers were fixed; the rest is spread through armIK / searchShaft / three.js maths helpers.

Tests: test/characterMotion.test.js - four long seeded AI-vs-AI runs (90 and 72 Hz, far right-handed and near left-handed bodies):
pelvis step per frame, pops, min pelvis and knee height, planted stance, planted-foot slide, legs through each other, racket-to-ball
error at contact; determinism and no feedback into the game; an allocation regression guard.

Known weaknesses after the pass: some overhead leaps still step 1.9-2.0 cm a frame; legs still touch in ~0.15 % of frames (mostly both
feet in the air at once in fast direction changes); hips turned 180 deg on planted feet still look stiff for a step; the body speed
(AI arriving at 5 m/s) still decides most of the look of a running shot; update() still allocates ~2.3 KB per call (fixed in the
allocation pass below).

## Allocation pass (PlayerBody.update garbage)
Poses unchanged bit for bit: every bone's world matrix, the racket mount, shadow, racketHead / tossHand / racketFace, head angles and
hand weights compared every frame against the code before the pass, both bodies, over two full seeded matches (seed 7 pro-legend hard
90 Hz, seed 11 club-pro grass 72 Hz) and 15 min of seed 2 legend-legend grass (all seven strokes): 292 M values, 0 differ.
- Garbage was ~130 boxed doubles (16 B each) per call: doubles crossing calls V8 does not inline (the per-frame functions are far over
  its inlining budget; even tiny helpers are skipped on cold branches), as arguments or return values - clamp / lerp / smooth01 / ramp /
  window4 / wrapAngle / hypot2, Vector3 length / dot / distanceTo / set / lerp / addScaledVector / multiplyScalar, setFromAxisAngle /
  slerp, Track.eval(time), solve(headYaw, headPitch), the layers' update(dt, ...), armIK's return - plus a few phis that went tagged
  (a polymorphic `def.jump` load, bare constants as clamp bounds, searchShaft's loop result). By function (sampling heap profile,
  per call): armIK / elbowPole / handFor and the three.js calls in them ~770 B, BaseLayer.update + blendRequests + the poses ~345 B
  (poses ~130), solve's legs (distanceTo, solveTwoBone) ~265 B, the stroke layer (searchShaft, solveContact, trunkAt) ~250 B,
  Stepper.update ~190 B, PlayerBody.update ~85 B, writeHands ~75 B (re-pushing its update range).
- Fix, same arithmetic in the same order: scalars go through Float64Array scratch (ik.js `N`, `_P`, `_ph`, `_T`, STEP_ARGS...), the
  helpers that take them call nothing but Math builtins (ik.js qAxisAngle / qSlerp / qFromUnitVectors / vNormalize / vLerp /
  vLerpVectors / vDistance / hypot2N, Track.evalBuf), the layers read dt from a field the owner sets (like SkeletonSolver.dt), the
  small maths is written out, and def.rise / face / droop (per-stroke closures) are evaluated only when their input changes.
- Now ~8-11 B per call (the guard replays seed 5 plus 150 s of seed 2: < 48 B), from ~2.0-2.3 KB; what is left is rare code still
  running unoptimised (a knee lift in a deep lunge, scripted steps, a stroke's curves when the contact moves). 23.7 us per update vs
  25.0 before (same replay, medians of 4 alternating runs).

## Round 8 (art pass: shade, rim, serve, run, hands)

Presentation only: the pinned fingerprints (test/assist.test.js) and the
motion guarantees (characterMotion, life: racket at the ball 0.0 mm at every
contact, planted feet, joint limits, hand and racket speeds) pass unchanged.
Renders in the session scratchpad `shots/r8-art/` (`before*` = tree c70cf0e).

- **The session's shade on the players (item 3)**: `charShade.js`
  `addCharShade`, in the onBeforeCompile of the body (bodyMesh.js), the far
  racket, your hands (src/player/hands.js) and your racket
  (src/racket/racketModel.js): golden hour's half-space (timeOfDay.js
  TOD_GLSL, the same uniform objects world.setTime writes:
  src/world/todUniforms.js) multiplies the DIRECT light per fragment from its
  world position, so a player walking into the stands' shade goes in legs
  first. Behind `todOn()`: at Day the shaders compute what they did (the
  shade term is not run). `cmp-near.png` (the near player at golden hour now
  in the shade the court is in), `cmp-fp-golden.png` (your hand). Programs:
  the same count, new keys (`tvr-body-shade-1`, `far-racket-v3`,
  `tvr-hand-skin-2`, `tennis-racket-v2`).
- **Rim and occlusion (item 4)**: in the body's onBeforeCompile a sky rim,
  pow(1 − N·V, 3) x 0.35 x the hemisphere's sky colour (three's own
  `hemisphereLights[0].skyColor`: no uniform), 0.55x from below, x 0.5 at
  night (a floodlit backlight); additive light, so the dark shorts and hair
  get it too: at 24 m the far player's shorts and arms now have a light edge
  against the navy windscreen (`cmp-far24-zoom.png`, `cmp-far24.png`). None on
  your hands or rackets. Baked occlusion: `limbOcclusion` darkens the inner
  faces of the upper arms and thighs to x0.8 at the joint, fading out down
  the limb (in the vertex colours: no attribute, no shader).
- **Far strings (item 9)**: the built-in racket's string bed lost its
  alphaTest (it read as a solid white disc or sparkled at 24 m): the grid's
  cut through a 4 x 4 screen dither, blending to a 40 % fill when the bed is
  under 10-22 px across (`FAR_STRINGS`, from the uv's screen footprint)
  (`cmp-strings2.png`). A dither, not alpha-to-coverage: the headset's MSAA
  is off on some paths (perfGovernor), where coverage is all or nothing.
- **Serve trophy (item 7)**: strokes.js serve keys -0.7 … -0.17: the hand
  stays at head height from the trophy into the drop (it used to go straight
  up beside the toss arm, then drop behind the back and come up again: an
  up-down-up). Measured (r8c/serveprobe.mjs, right-hander): at t = −0.5 the
  upper arm is 103° from the trunk (was 134°), the elbow 0.10 m above the
  shoulder (was 0.23), elbow flexion 96° (was 85°, the arm pointing up); the
  knees were already ~65° at the trophy with the hips forward, and the jump
  (leg drive, heels off) unchanged. Contact unchanged (the swing's keys from
  −0.12 on are the same; the racket at the ball 0.0 mm). Sheets:
  `before-prev/serve-*.png` vs `s8/serve-side.png`, `s8/serve-front.png` and
  `s8/serve-recv.png` (the receiver's eye 24 m away at Quest 3 pixels:
  `tools/character-preview.html?cam=recv`, new).
- **Run (item 8)**: poses.js `RUN_ARMS`: the off hand lets go of the throat
  from run blend 0.22 to 0.62 (was 0.25-0.75: it rarely let go at the AI's
  speeds; 0.3-0.5 as asked made it snap at ~25 m/s when the blend hovered
  round 0.4, over the motion test's 18 m/s), the arms swing x1.6;
  locomotion.js `RUN_LEAN`: +8° trunk pitch at 4.5 m/s, in proportion below.
  Forehand and backhand: ~5 cm more knee drop round the contact (≈17° more
  knee flexion) (`s8/run-side.png`, `s8/run-recv.png`, `s8/fh-recv.png`).
- **Footfall events (item 2)**: `Stepper` flags this frame's landings
  (`landed`, `landedHop` for a split step, `slideStarted` / `slideEntry`);
  `PlayerBody.onStep(e)` reports them with the body's smoothed braking
  (`decel`, m/s², τ 0.1 s); nothing moves because of them. The sounds:
  audio.md "Round 8".
- **Your hands (item 5)**: hands.js: the band's dish (the "white pipe with a
  skin dish inside") is replaced by a 13.5 cm forearm cone (16 around, ~160
  triangles, on the wrist bone), widening toward the elbow and fading out in
  its vertex alpha (colour is RGBA now) through the same 4 x 4 dither; finger
  columns 10 → 14, palm 18 → 24: 3,774 triangles per hand (was 2,932; the
  budget test is now < 4.5k); FrontSide (the grey faces when the camera
  clipped into the hand were the dish). `cmp-hands-close.png`,
  `cmp-hands-play.png`.
- Tests: `test/round8Art.test.js` (trophy angles at −0.5 / −0.42, the run's
  free off hand, the shade gating and the shared uniforms, the occlusion
  factor, the far strings, the forearm), character.test.js's trophy test
  (unchanged, passes), hands.test.js / vr.test.js budgets updated.
- Weakest still: the serve's drop and swing are still one analytic path
  (no visible pronation); the run's stride stays short at 24 m; officials
  are static apart from their heads.
