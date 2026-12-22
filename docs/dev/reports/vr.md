# TennisVR: VR experience report (headset correctness review, VR controls and presence)

**Status: done.** No headset was available to me either. The review below is based on reading three r187's own XR code (WebXRManager.js, WebGLRenderer.render, ArrayCamera, VRButton.js) and the WebXR/OpenXR grip-space definitions. I also used the real `meta-quest-touch-plus` input-profile model (from the npm package `@webxr-input-profiles/assets`, downloaded to the scratchpad only) to see what Quest Browser reports as the grip pose. Everything was then exercised through tests, the fake-XR scripted run and screenshots.

| Check | Result |
|---|---|
| `npm test` | 242 tests: 241 pass. The 1 failure is the perf worker's new `test/ballSim.test.js` "BallSim.step and predict allocate (next to) nothing". It imports only `src/physics` and fails about 2 runs in 3 even when run alone. It is not related to my files. |
| My new / extended tests | 24 new tests, all pass: `test/vr.test.js` (16), `settings.test.js` (+3), `locomotion.test.js` (+2), `game.test.js` (+3). No existing test was weakened. The defaults-contract test now expects the new defaults (Beginner, tilt −25°, slide +30 mm), as the brief asked. |
| Browser smoke `tools/shoot.mjs` (all scenarios, including the new `summary`) | **OK**: no console errors, no page errors, points keep coming |
| `NO_SSL=1 npx vite build` | passes (975 kB JS, 288 kB gzip) |
| Commits | None made by me. A "Work in progress: performance and VR experience passes" commit (8194535) appeared during my run. I did not make it. It contains most of this work. My last edits are still uncommitted: hint dismissal on toss, `Callout.dismiss`, XR near 0.03, and the thumbstick-click restriction. |

Smoke-run note: another worker was editing `src/world/*` at the same time. Vite's dev server full-reloaded the page in the middle of a scenario and lost `window.__tvr`. I ran Vite with a no-HMR, no-watch config instead: `NO_SSL=1 npx vite --port 5221 --config /tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/vite.nowatch.config.mjs`. Use that while files are changing under you.

---

## (A) Real-headset correctness review

### A1. Camera rig: ✓ works; one stale-pose problem fixed
- **A camera parented to the rig works in r187.** `WebXRManager.updateCamera` builds each eye as `parent.matrixWorld × view.transform`. `WebGLRenderer.render` runs `scene.updateMatrixWorld()` before `xr.updateCamera(camera)`. So the rig position that locomotion set during the frame is the one both eyes are rendered with. The racket and the gloves are converted with the same rig values, so they agree with the eyes in the same frame.
- **Children of the camera are drawn in both eyes.** `updateUserCamera` writes the user camera back as `parent⁻¹ × cameraXR` and calls `updateMatrixWorld(true)`. The ArrayCamera path then calls `renderScene()` once per eye, with that eye's viewport and projection, so the vignette and the fade are drawn in each eye.
- **Frustum culling is fine.** It uses `FrustumArray`, the union of the two eyes.
- **Found: the camera pose was stale during the frame logic.** r187 no longer computes a centre camera: `cameraXR` *is* the left eye (`views[0]`). The user camera is also only written at render time. So while the frame logic ran, `camera.matrixWorld` held **last frame's left eye**. The callouts and the audio listener read it.
  - **Fix:** `xrFrame()` now copies this frame's centre viewer pose onto the camera before the presenter runs. Callouts, the listener and the ball-size distance now use the real head pose. The menu already used HumanShell's world head pose.

### A2. Comfort overlays (`comfort.js`): ✓ correct as written; no rewrite needed
- **The vignette is centred on each eye's optical axis.** The vertex shader maps the view-space direction (t, −1) to `ndc = (t.x·P00 − P20, t.y·P11 − P21)`. I checked this numerically against `Matrix4.makePerspective` with a Quest-like asymmetric eye (52°/40°/46°/50°): the error is exactly 0. The clear window is centred on the optical axis at `(−P20, −P21)`, not on the viewport centre, so the two rings fuse at infinity.
- **Draw state is right.** Both overlays have `frustumCulled = false`, depth test and depth write off, and are transparent with renderOrder 9990 (vignette) and 9999 (fade). They draw last in each eye, after the menu (990) and callouts (999).
- **Fixed: a vignette could stay on the monitor view.** If a session ended while the vignette was easing, it stayed visible, because desktop frames don't call `vignette.update`. Added `Vignette.reset()`, called at session start and end.

### A3. Controller poses: ✓, with allocation and ordering clean-ups
- **Null poses:** the hand becomes `tracked=false` and keeps its last pose.
- **Hand tracking:** sources with `src.hand` are skipped, and so are sources without a left/right handedness.
- **Changing controllers:** the input-source list is re-read every frame, so connects, disconnects and swaps are picked up on the next frame.
- **Handedness:** taken from the source.
- **`emulatedPosition`:** kept and used. When the cameras lose the controller (the racket behind your back in the serve's trophy position), the runtime's dead-reckoned pose is still the best estimate. Dropping it would make the racket vanish mid-serve. I deliberately did *not* reset the racket rig on emulated-to-tracked transitions. The flag can flicker at the edge of the camera view, and resetting there would disable the hit sweep exactly at a serve contact.
- **Ordering is correct.** The poses are rig-local. HumanShell does: spawn/teleport → `loco.update` (snap or smooth turn, movement) → `poseToWorld` for the head and both grips. The eyes are then composed with the same rig at render.
- **Changes:**
  - indexed loops (no iterator objects) and `Math.sqrt` instead of `Math.hypot` in the dead zone;
  - a teleport now uses this frame's head pose instead of last frame's.

### A4. Racket mount and default trims: decided, and a glove bug found
**What Quest reports (evidence).** In the `meta-quest-touch-plus` profile model (authored in grip space):
- the handle runs along Z, from +0.073 m (bottom) up to the face plate at −0.023 to −0.05 m;
- the trigger is on the −Y side;
- so grip −Z points up the handle, toward the thumb.

The WebXR spec and OpenXR agree: +X comes out of the back of the right hand, and +Y = Z×X points back along the forearm toward the elbow. RacketRig's nominal mount (shaft along grip −Z, string normal along grip X) is therefore the right *kind* of mount: the racket comes out of the top of the fist with the face in the palm plane.

**The angle.** The controller handle (the finger tube, held like a hammer) stands at roughly 65–80° to the forearm. A real racket in a handshake (eastern) grip lies diagonally across the palm and leaves the fist only 30–45° off the forearm line. So a racket straight along the handle points too far up and back.

**New defaults:**

| Trim | Default | Why |
|---|---|---|
| Roll | 0° | Eastern grip: the face stays in the palm plane |
| Tilt (pitch) | **−25°** | The head leans forward, away from the wrist, in the palm plane |
| Slide | **+30 mm** | The butt cap sits at the bottom of the controller handle (+73 mm from the grip origin) instead of 3 cm below it, so you hold the racket at its end like most players |

- The full reasoning is documented in `settings.js`.
- The player's own trims are kept.
- A one-time migration (`SETTINGS_VERSION` 2) replaces only the *old default* values from version-1 storage (club / 0 / 0). Version 1 saved every key, defaults included. Real choices are kept.

**Bug found and fixed (would have shown on first launch).** The off-hand glove in `hands.js` was modelled with −Z as the direction the fist points and the forearm along +Z. That is 90° about X from the real grip space. On a headset the glove would have appeared with its fingers pointing up out of the controller. It is now built in true grip space (fingers −Y, cuff +Y, thumb −Z), and `BALL_OFFSET` was rotated to match, so the ball still sits in the cupped fingers.

### A5. Session lifecycle: ✓, with fixes
- **Session features.**
  - VRButton already asks for `local-floor`, `bounded-floor` and `layers` as optional features; main.js was duplicating them. It now adds none.
  - `local-floor` stays optional. Quest Browser always grants it for immersive-vr.
  - Caveat: in a browser that refused it, three's `setSession` would reject.
- **Framebuffer scale and foveation** are set before any session, as three requires: `setSession` reads them, and `setFramebufferScaleFactor` only warns while presenting. They can now be tuned with `?fbscale=` and `?foveation=`.
- **Frame rate:** `updateTargetFrameRate` is guarded (the function must exist and `supportedFrameRates` must include the rate). Tunable with `?hz=72|80|90|120`.
- **Session end → desktop.** A shared `resetXRState()` runs at start and end: menu closed, fade cleared, vignette reset, rig and camera reset, frame clock reset. The near plane is restored and the exhibition (or the robot) restarts. Session start/end ×2 passes in the smoke test.
- **Fixed: re-entering VR could leave you frozen.** If a session ended during a spawn fade, HumanShell stayed in phase `'out'` waiting for a fade that would never come. On re-entering VR, locomotion and the toss were locked for good. Now `HumanShell.reset()` runs at both session boundaries, and the `'out'` phase restarts a fade that was cut short. Both are tested.
- **System menu over the session:** `visibilitychange` to `visible-blurred` or `hidden` pauses the game and opens the menu. Back to `visible` resumes the audio; the menu stays open, so the player resumes deliberately.
- **Audio:** it resumes in the Enter VR click (capture phase), and again on the first `selectstart`/`squeezestart` in VR. That second path covers sessions started from the browser's own prompt (`offerSession`), which may not give the page a user gesture.
- **SpeechSynthesis:** guarded with `typeof` and `try/catch`, plus a timeout when `onend` never fires. It fails silently if Quest Browser has no voices.
- **`document.hidden`:** handled for desktop only; XR uses the session's own visibility.

### A6. Frame loop: ✓; per-frame allocation in the XR path cut by 93 %
- **dt clamping:** 0.1 s in the loop, 1/30 s for the game step.
- **Allocation.** Same harness before and after: fake XRFrame → `XRInput.update` + `HumanShell.update` (+ Locomotion), measured with a 128 MB fixed young generation:

  | | Before | After |
  |---|---|---|
  | `XRInput.update` + `HumanShell.update` | **479 B/frame** | **33 B/frame** |

  The remaining 33 B is V8 boxing doubles in three.js Vector3 fields, at noise level.
- **Causes removed:**
  - `Math.hypot` (V8 allocates about 48 B per call);
  - two object literals per frame passed to Locomotion;
  - `for..of` iterators;
  - a per-frame cache-key string in the presenter.
- **Presenter + RacketRig:** 80 B/frame with the far player's animation stubbed out.
- **Not mine, flagged:** the far player's `PlayerBody` animation (`src/character`) allocates about **730 B/frame** (locomotion.js:457, skeleton.js solve/armIK, ik.js). That plus physics/AI is the remaining GC pressure.
- **DOM writes while presenting:** none.
- **Canvas uploads:**
  - The scoreboard now re-uploads only when no racket contact can be near:
    - at least 0.2 s after any hit;
    - never while you toss to serve;
    - in a rally, only while the ball is on the far half going away from you (right after your shot crosses the net, at least ~0.6 s before your next contact).
  - Callouts paint only on calls and decisions, and the serve hint while you hold the ball.
  - The menu paints only on a hover change, while the game is paused.

### A7. Buttons: ✓, plus a thumbstick-click fallback
- B/Y = `buttons[5]` opens the menu; on a sub-page it goes back.
- A/X = `buttons[4]` re-centres or skips the wait.
- Thumbsticks are read from `axes[2]`/`axes[3]`.
- **Added a thumbstick-click fallback** on either stick:
  - it only counts with the stick centred;
  - it is ignored while a ball is in play (`live` or `toss`), because a hard squeeze mid-swing can click the stick;
  - in the menu it closes the menu.
- The left menu button and the Meta button are never used. `index.html` no longer claims "Menu button".

### A8. Comfort and safety: ✓; world lurch fixed; spawn facing implemented
- **Snap turns** rotate about the head.
- **No roll, pitch or lift:** new test over 400 frames of mixed moves, turns and teleports.
- **Acceleration:** kept at 22 m/s² up and 30 m/s² braking. A full sprint ramps in 0.3 s and stops in 0.22 s; short enough to read as near-instant.
- **Unchanged and fine:** the fade on teleports; the vignette on by default; standing height comes straight from `local-floor` (no added height; teleports keep your y).
- **Fixed: physical steps moved the world.** Locomotion clamped the *head* every frame. When you physically stepped or leaned past a bound, it shoved the rig back, so the world slid with your head (a classic cause of VR sickness) and the racket was dragged mid-swing. The serve bound sits only 30 cm in front of the serve spot, so almost every natural serve would have lurched the world at contact.
  - Bounds now only stop *stick* motion. A physical step over a line is never pushed back; the stick just can't take you further out, and pulling it back inward still works.
  - The game now respawns, behind the fade, a server standing inside the court at the start of a point. Tested.
- **Spawn facing.**
  - After a spawn, the rig turns so you face the net only if your head is more than 25° off; smaller errors are left alone.
  - An explicit re-centre (A/X) always faces the net (`spawnRequest.recentre`).
  - Tested at 10°, 70°, just past the tolerance, and for a re-centre.

### A9. Text legibility at ~25 px/deg: ✓ (menu split into pages)

| Element | Distance | Size and density | Notes |
|---|---|---|---|
| Menu | 1.2 m | 0.9 m panel spans 41° for 1024 px, about 1 canvas px per display px | Labels at least 42 px (~1.8°). Pages have at most 8 rows; the full 12-item list on one panel would have shrunk to 21 px (0.9°). |
| Callouts | 2.2 m | 37° for 1024 px | Sub line ~2.2°, card rows ~1.4°, hint at most 60 px. Follows head yaw lazily; never head-locked. |
| Main scoreboard | ~32 m | digits ≈ 0.67° (~17 px) | |
| Side scoreboard | ~17 m | digits ≈ 0.9° | The info strip is small (~0.4–0.55°) |

High contrast throughout. Nothing is closer than 1.2 m.

### A10. Other first-launch problems
- **Off-hand glove 90° off:** fixed (see A4).
- **Near plane:** 0.05 m → **0.03 m while presenting**, restored on exit. Depth is safe:
  - court lines are analytic in the shader;
  - bounce marks and the ball shadow use polygon offset;
  - 24-bit depth still resolves about 2 mm at 30 m.
- **Paused racket:** the racket froze while the menu was open, so resuming could sweep a phantom swing from the pre-pause pose. It now keeps following the hand while paused; no sweep runs, so nothing can be hit. This is also what makes the racket-setup page live.
- **Controller models:** none are rendered, so none can show inside the racket.
- **Handedness:** defaults to right; left swaps everything.
- **Missing APIs:** all guarded.
- **Hand-tracking sources:** ignored.

---

## (B) Features as built

1. **Hand on the racket.** `createHandMesh(hand, {pose: 'grip'})` is a fist wrapped round a handle of radius 18 mm. Every finger bone is laid along a tangent to the handle, so nothing goes more than 7 mm inside it (tested), and it is mirrored for left and right.
   - It is posed from the **racket** pose: `racket × gripHandMount(hand, trims)`.
   - It sits at the controller's grip origin whatever the slide, follows the tilt so the handle always runs straight through the fist, and ignores the roll (the handle turns inside a round fist).
   - With tilt 0 it sits exactly on the grip pose (tested).
   - Cost: 1 extra draw call, about 3k triangles.
2. **In-VR racket setup** (pause menu › Racket setup).
   - Steppers with explicit − and + targets: grip roll ±45° in 5° steps, racket tilt ±30° in 5°, slide ±60 mm in 10 mm, swing power 60–120 %. They stop at the ends instead of wrapping.
   - Reset and Back.
   - The racket stays live, and the laser moves to the off hand on these pages so the racket hand is free to look at.
   - Every change is saved with `saveSettings` and refreshes the landing panel (`refresh()`).
   - **Align to my hand** shows "Hold the racket so the strings face the far wall, edge up — then pull the trigger". On the racket-hand trigger it computes:
     - tilt = the angle in the palm plane that brings the shaft closest to vertical;
     - roll = the turn about the shaft that brings the strings closest to facing the far wall (either face);
     - both clamped to the ranges, applied, saved, confirmed with a haptic pulse and a result line.
   - It refuses when the palm is flat. Tested: it recovers known trims for both hands, makes the real RacketRig point up with the strings to the wall, clamps, and refuses a flat palm.
3. **Pause menu content**, split into pages (`src/ui/pauseMenu.js`):

   | Page | Items |
   |---|---|
   | Paused | Resume · Restart match (or Restart practice) · Game › · Comfort & controls › · Racket setup › · a session line · Exit VR |
   | Game | Mode · Opponent · Surface · Match length · Racket hand · Back |
   | Comfort & controls | Turn (Snap 45° / Snap 30° / Smooth) · Comfort vignette · Move speed · Toss assist · Volume · Umpire voice · Back |
   | Racket setup | see B2 |

   Choices step forward on a click and back on the left chevron.
4. **First-time defaults.** The opponent defaults to `'rookie'`, labelled **Beginner** in the panel, the menu and the scoreboard ("BEGINNER CPU"). Club, Pro and Legend are unchanged.
5. **Serve feedback.**
   - For the first 3 serves of a session, while you hold the ball, a quiet world-space hint shows: "Lift and let go — then swing up at the ball".
   - It fades as soon as the ball leaves your hand, and resets each XR session.
   - A dropped toss is back in the hand ≤ 1 s after it lands (0.45 s hold) with no fault (tested).
6. **Haptics:**
   - every racket contact pulses the racket hand (game `haptic` events from `impactHaptics`);
   - a faint tick (0.16) on the off hand when the toss leaves it;
   - a double tick on the racket hand when you win a point.
7. **Fake XR.** The prologue now covers:
   - walk, snap turns, open the menu;
   - Game page: change the surface; Back;
   - Racket setup: press Grip roll "+"; Back;
   - close the menu.
   The laser is aimed with whichever hand main.js points with on that page. Added `fake.headPitch` for screenshots. `shoot.mjs` checks every step:
   - the surface changed;
   - roll went from 0 to +5, reached the racket rig and was saved;
   - the gloves are visible;
   - a far ball is enlarged;
   - haptics fired and the racket hit the ball.
8. **Ball legibility in VR.** While presenting, the ball **mesh** scales with distance from the head: s = clamp(1 + (d − 6)·0.045, 1, 1.75).
   - It is life-size within 6 m and for any ball in a hand.
   - It eases up over 0.25 s and follows a shrinking target at once, so it never pops and is exactly life-size when it reaches you.
   - The shadow is untouched; the streak width follows the ball.
   - It extends the existing desktop minimum-pixel-size code (one function, `_scaleBall`) instead of adding a second mechanism.
   - Measured: scale 1.69 at a far-baseline hit (tested and smoke-checked).
9. **Match summary.**
   - Per-player counts are kept from the events, allocation-free during play: points won, winners, aces, double faults, fastest serve, longest rally.
   - At match point a stats card shows for 8 s, painted on the existing Callout canvas, and the scoreboard's info strip keeps a one-line version until the restart.
   - Practice modes keep session bests instead: rally best and count; serves in, fastest serve and aces. They show as a card when a practice is restarted or left, and as a line on the pause menu.
   - Smoke `summary` scenario: the robot beat Beginner 6–0 with a correct card (24–0 points, 6 winners, fastest 138/121 km/h, longest rally 17) and the board line.

---

## Files changed (all mine)
- **Main loop and game wiring:** `src/main.js`, `src/game/humanShell.js`, `src/game/presenter.js`.
- **`src/game/game.js`, surgical and human-side only:**
  - the racket stays live while paused;
  - spawn when inside the court, plus the `recentre` flag;
  - 'rookie' is labelled Beginner.
- **Player code:**
  - edited: `src/player/xrInput.js`, `locomotion.js`, `comfort.js`, `hands.js`;
  - new: `src/player/racketSetup.js`.
- **UI:**
  - edited: `src/ui/settings.js`, `vrMenu.js`, `callout.js`;
  - new: `src/ui/pauseMenu.js`.
- **Debug and page:** `src/app/fakeXR.js`, `index.html`, `tools/shoot.mjs`.
- **Tests:**
  - new: `test/vr.test.js`, `test/helpers/fakeDom.js` (a canvas stub so the presenter and menu run in Node);
  - extended: `test/settings.test.js`, `test/locomotion.test.js`, `test/game.test.js`.
- **Not touched:** racketRig.js, audio.js, physics, ai, robotHuman.js, README.md (it still says "Rookie"; worth a one-word update).

## Screenshots
All in `/tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/shots/vr/`:
- `fakexr-menu.png`: the Game page, laser hovering Surface, "Beginner".
- `fakexr-racket-setup.png` and `fakexr-racket-setup-changed.png`: the setup page with the "+" hovered; roll 0° → +5°.
- `closeup-grip-side.png`, `closeup-grip-front.png`, `closeup-grip-back.png`: the glove wrapped round the racket handle.
- `closeup-off-hand.png`: the cupped off-hand glove, fingers forward, cuff back.
- `fakexr-hand.png`: looking down at both gloves and the racket.
- `fakexr-hit.png`: first person at a contact, with the vignette.
- `fakexr-far-ball.png`: the enlarged ball at the far player's racket.
- `fakexr-summary-card.png`: the match-summary card in VR.
- `summary-board.png`: the scoreboard after a real 6–0 match.
- Plus the standard exhibition, first-person and landing shots.

The close-ups come from a scratch script, not part of `shoot.mjs`: `/tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/tools/closeup.mjs`.

---

## For the owner: what to check in the first headset session (most important first)

1. **Racket alignment.** This is the biggest unknown. Pause → Racket setup → **Align to my hand**: hold the controller as if waving the racket at your opponent (palm to the net, tip to the sky) and pull the racket-hand trigger. Then fine-tune live:

   | If the racket… | Change |
   |---|---|
   | points too far forward or down | Racket tilt toward 0 / + |
   | stands too upright | Racket tilt toward −30 |
   | face is closed (balls go into the net) | Grip roll − |
   | face is open (balls fly up) | Grip roll + |
   | head feels too far away | Slide − |
   | shots fly long in a small room | Swing power below 100 % |

   If the align result says "at the limit of the range", tell me: the default ranges may need widening.
2. **Gloves.** The off-hand glove should have its fingers pointing forward and its cuff toward your elbow, with the ball in its cupped fingers. The racket glove should wrap the handle. If either looks rotated 90°, my reading of Quest's grip pose is wrong (unlikely; it matches the Touch Plus profile model).
3. **Frame rate.** The defaults are 90 Hz, framebuffer ×1.2, 4× MSAA and maximum fixed foveation.
   - If anything judders, try `?hz=72` first, then `?fbscale=1.0`.
   - Watch the moment the CPU commits to a shot: that is the AI's planning spike.
4. **Serving.** Lean or step into the court as you serve: the world must stay still.
   - Check that the racket doesn't jump when the controller comes back into view after the trophy position (emulated tracking).
   - Toss assist on or off is your choice.
5. **Comfort.**
   - The vignette (on by default) and snap 45° / 30° / smooth are on the Comfort page.
   - A sprint ramps in 0.3 s.
   - After each point you face the net unless you were within 25° already.
6. **Ball size.** The ball grows up to 1.75× at the far baseline.
   - Too cartoonish: lower `BALL_SCALE.max` in `presenter.js`.
   - Still hard to see: raise `perMetre`.
7. **Menu.** B / Y open it and go back; a centred thumbstick click also opens it between points. Check the laser, the − / + steppers and the readability of the text.
8. **Haptics.** Check the contact strength, the toss tick and the double tick for a point won.
9. **Sound.** The crowd should start on the first trigger press if not before. The umpire voice may be silent if Quest Browser has no speech voices; that is harmless.
10. **Far-away flicker.** Look for flicker on far-away stand details at the 0.03 m near plane. The court itself is safe.

Known, not mine: the far player's character animation allocates about 730 B/frame (src/character), on top of the physics and AI allocation.

---

## Round 8: real-device hardening

Nobody on the team has worn a headset with this game. An independent VR
engineer's audit listed what will go wrong or feel wrong on a real Quest 3;
each item below was re-checked in the code, changed, and tested
(`test/round8Device.test.js`, 17 tests, plus the existing suites). The
owner's step-by-step check is `docs/dev/DEVICE-TEST.md`. "Confidence" is the
audit's (and mine) that the problem shows on a real device.

| # | Change (where) | Basis | Confidence | What the owner should look for |
|---|---|---|---|---|
| 1 | **Auto-move glide**: to its speed in ~0.2 s instead of 0.75-1 s, never over 3 m/s (was up to 3.5), a slower cruise with the same short ramps when the ball leaves time; stops at 10-12 m/s² instead of 3-5 (`humanShell.js` AUTO_MOVE, `planMove`/`cruiseFor`; `game.js` COMFORT). The vignette now closes to ≥ 0.6 while you are carried (any glide you did not ask for), and on acceleration (≥ 2 m/s²), in ≤ 0.1 s, out in ≤ 0.3 s; while carried the darkened ring shows a faint grid fixed to the world's directions (horizon + 15° lines) in the vignette's own shader: no draw call, no texture, no new program (`comfort.js`). | Vection research: visual acceleration the inner ear does not feel is the trigger; brief velocity steps are tolerated better than long ramps; a stable rest frame (content at infinity does not stream past under translation) reduces it. | High (glide sickness); the grid's benefit medium | Choose Auto-move "glide" (Menu › Auto-move): a carry should feel like a quick slide, the edges darkening with a faint grid; no swaying ramp. Report any queasiness. |
| 2 | **Your own steps shorten the carry**: the head's physical travel along the carry since it began; its positive part shrinks the rest of the plan to (d − own)/d of itself, never longer, and the rig never moves you backwards (`humanShell.js` A.own). | A step toward a wide ball on a 1.5 m carry ended 0.5 m too close. | High | Step toward a wide ball while being carried: you should end beside it, not on top of it. Report row `automove.ownStep`. |
| 3 | **Stick**: 4 m/s at full tilt (was 6.5), ~0.1 s to speed and to a stop (40 m/s², was 22/30); Move speed 60-160 % (2.4-6.4 m/s: the old speed at the top). New default **Move toward: Court** (stick forward = toward the net, x = along the baseline, from the rig's yaw rounded to the court axes with 10° of hysteresis, so after snap turns it follows the room's forward in 90° steps); Head and Hand remain (`locomotion.js`, `humanShell.js`, `settings.js`). A stored 'head' (the old default every save wrote) becomes 'court' once, with a one-time note between points; 'hand' is kept. RobotHuman keeps the old legs (`SPRINT_LOCOMOTION`, head-relative): its pinned fingerprints are unchanged. | Typical VR comfort ranges (3-4 m/s, short ramps); head-relative motion goes diagonal whenever you watch a cross-court ball. | High | Stick right while watching the ball cross-court: you slide along the baseline. Too slow? Move speed up to 160 %. |
| 4 | **Room position**: at each spawn a standing player whose head is > 0.5 m from the middle of the play space (the reference space's origin, or the centre of the guardian polygon when `bounded-floor` is granted: `main.js` `roomFrame`, read every 2 s between points) gets a ring with an arrow on the real floor there (one quad, a 64×64 alpha texture made in code, the callouts' material kind) and "Step back to the middle of your space". The point waits at most 3 s, or until you are within 0.3 m; never mid-rally; not during the lesson's wait; not seated (`humanShell.js` ROOM, `comfort.js` RoomMarker). | `_teleport` placed only the virtual head; physical drift accumulates over 10-20 points in a 2 × 2 m space. | High | After many points the ring should appear now and then; follow it. Rows `room.marker`, `room.offset`, `room.bounds`. |
| 5 | **MSAA path** (`perfGovernor.js` msaaPlan, `main.js` hooks): see "MSAA" below. | three r187 source. | Low-medium that Quest reports `ignoreDepthValues === false`; severe if so | The GRAPHICS line (landing page after a session) now says the path: "MSAA 4 on tile", "MSAA 4 on tile (forced)", or "MSAA 4 blit (no extension)" (round 8 integration; it was "blit → no MSAA"). `?msaa=blit` is three as it was, for an A/B. |
| 6 | **First launch at Balanced** (72 Hz, ×1.1) instead of Quality (90 Hz, ×1.2); the existing step-up probes Quality after a clean ≥ 3-minute session; an explicit Graphics choice still wins (`perfGovernor.js` FIRST_LAUNCH_TIER). | The framebuffer scale can only drop at the next session: a first session at ×1.2 that cannot hold 90 Hz judges the game. | Medium | First session: smooth. Second session after ≥ 3 clean minutes: Quality (the GRAPHICS line starts "Q"). |
| 7 | **A step's refresh-rate change waits for the point's end**, like its foveation; the governor ignores the frames while it waits (no double step) (`main.js` pendingRate). | The compositor's rate switch mid-rally is a visible hitch. | Medium | No judder mid-rally when Auto steps down; diag `perf.rateDeferred`. |
| 8 | **Haptics floors**: every pulse ≥ 30 ms and ≥ 0.35 (menu hover and a hold tick 20 ms at 0.3); a clean strings hit 35-50 ms at 0.5-1.0 by impact, then a 25 ms tail at 0.15 (the string bed); frame three rattling pulses, throat a long knock (`racketPhysics.js` impactHaptics, `xrInput.js` HAPTIC, `presenter.js`, `main.js`). `XRInput.hapticScale` scales them all (no setting uses it yet). | Touch Plus barely shows pulses under ~20 ms or ~0.3. | Medium-high | Every contact, the toss tick, menu presses should be felt; frame hits feel rougher than strings. |
| 9 | **Slow frames**: the racket's velocity takes the hand's own motion over the real frame interval (XRFrame `predictedDisplayTime`, else the frame timestamps) and the rig's over the clamped game step (`xrInput.js` frameDt, `humanShell.js` inp.frameDt, `racketRig.js` `_unclamp`). | A 45 ms frame divided by a 33 ms step read the swing 20-50 % fast. | High that it happens on hitches; low impact on Easy | Shots after a hitch should not fly long on Light / Simulation. Row `racket.slowFrames`. |
| 10 | **Tracking switch kept mid-swing**: the jump stays in the swept geometry, but that frame's velocity is the last tracked frame's carried to the new pose (`racketRig.js` switchFrame). Counted: `track.switchKept`, `track.regains`, `track.emulatedFrames`. | A 0.23 m switch at 72 Hz read as up to 17 m/s extra. | Medium | Rare overhit balls after fast swings should go away. |
| 11 | **B / Y mid-rally** must be held 0.3 s ('live' or your toss), and a press within 0.5 s of your own hit is ignored until let go; between points it is instant (`controllerWatch.js` PauseHold). A felt tick when the hold opens the menu. No hold ring (the only hold UI, the lesson's skip bar, is the lesson's own mesh). A / X at match end: worker A's card guard. | A squeeze in a hard swing reaches B / Y. | Medium | No accidental pauses; rows `pause.held`, `pause.short`, `pause.afterHit`. |
| 12 | **Non-finite poses**: any NaN / infinity, or a quaternion of no length, is no pose (untracked); quaternions are normalised; RacketRig treats a non-finite grip as untracked and restarts a filter whose state is not finite; a non-finite ball state ends the point as a let (`xrInput.js` copyPose, `racketRig.js`, `game.js` `_nonFiniteBall`). | One NaN grip pose poisoned the filter for good. | Low that it happens; severe if it did | Rows `track.badPose`, `track.nonFinite`, `ball.nonFinite` should stay 0. |
| 13 | **Floor against "Measure me"**: with a measured eye height, a standing eye height > 8 cm off it on two spawns running is flagged once a session: "Floor looks off" with the way to measure again; nothing is moved (`humanShell.js` floorOff). | A 10-25 cm floor error is never corrected by the 1.15-2.25 m check. | Medium | If the note appears, re-measure; row `floor.eyeDiffCm`. |
| 14 | **Racket tilt default −30°** (was −25°); the range and Align reach −50°; players' stored values are kept. "Racket looks tilted? Menu › Settings › Racket setup › Align to my hand" once ever, between points after the lesson, unless Align was used. | Touch Plus handle (grip Z) ~65-80° from the forearm (the A4 derivation: 65-80°; the audit: 70-80°); an eastern grip leaves the fist 30-45° off the forearm: −20 to −50 (A4), −30 to −45 (audit); the overlap is −30 to −45 and −30 is its conservative end, a 5° move. | Low-medium | Use Align once; read the tilt it gives (if it says "at the limit", report it). |
| 15 | **Audio suspended when hidden** (headset off, app hidden); it resumed on visible already (`main.js` onVisibility). | It kept playing. | High | Take the headset off: silence. |
| 16 | **Contact speeds and runtime velocities logged** (no change to swingScale): `swing.contactSpeed.<style>` and `.<style>.serve` ("median / p90 m/s (n)", the racket's own speed before Swing power); `xr.poseVelocity` ("grip linear+angular" / "none") (`racketRig.js` ContactSpeedLog, `xrInput.js`). | Sets swingScale from data; tells whether runtime velocities exist. | – | Read these rows out from the first report. |

### The carry, before → after

| | Before (round 7) | After (round 8) |
|---|---|---|
| Peak speed | 3.0 m/s (Beginner), 3.5 m/s (urgent, vs Club) | 3.0 m/s always |
| Time to speed | 1.0 s gentle (4 m/s², 16 m/s³), 0.73 s urgent (5.5, 60); up to ×2 longer when stretched | 0.2 s (20 m/s², 400 m/s³); a slower cruise when there is time, the ramps stay 0.2 s |
| Stops | 3-5 m/s², ≥ 0.3 s | 10-12 m/s², ≥ 0.15 s |
| Arrived before the ball, NoviceHuman Easy vs Beginner (200 points, `tools/assist-stats.mjs --variants base --cells easy:rookie,easy:club --shell autoMove=auto`) | 94 % | 100 % |
| ... vs Club | 66 % | 78 % |
| Contact / rally / won vs Beginner | 94 % / 8.76 / 72 % | 94 % / 8.52 / 76 % |
| ... vs Club | 95 % / 4.75 / 23 % | 96 % / 7.12 / 32 % |

### MSAA: what three r187 does, and what the game now does

From three r187's source (`WebXRManager.setSession`, `WebGLRenderer.setRenderTargetTextures`, `WebGLTextures.useMultisampledRTT` / `updateMultisampleRenderTarget`):

1. No `XRWebGLBinding.prototype.createProjectionLayer`: an `XRWebGLLayer`; the browser antialiases it; three renders straight into its framebuffer.
2. A projection layer: three's eye-buffer target gets `samples = antialias ? 4 : 0` and `resolveDepthBuffer = (layer.ignoreDepthValues === false)`.
3. Every frame `setRenderTargetTextures` sets `__autoAllocateDepthBuffer = !resolveDepthBuffer`, and when depth is to be resolved sets `__useRenderToTexture = false` (never set back).
4. `useMultisampledRTT = samples > 0 && WEBGL_multisampled_render_to_texture && __useRenderToTexture !== false`. True: MSAA lives and resolves on the tile. False: three renders into a multisampled renderbuffer and `blitFramebuffer`s it (colour, and depth when `resolveDepthBuffer`) into the layer's textures after every frame: on a tiled mobile GPU a full-resolution 4× store, read and resolve every frame.

So the blit happens if the layer reports `ignoreDepthValues === false`, or if the extension is missing. The game now decides at session start (`msaaPlan`, from the layer three just made and the extension):
- `auto` with the extension and a depth-wanting layer: the layer is made again **without depth** (the compositor then has no depth to want) and three's target is told not to resolve depth, so render-to-texture is used: **"MSAA 4 on tile (forced)"**. Cost: the compositor loses depth-aided reprojection, which only matters for frames it has to make up.
- `auto` without the extension: three's default is left alone, the blit with its MSAA: **"MSAA 4 blit (no extension)"**. (Round 8 integration: it dropped MSAA for the session, "blit → no MSAA". A browser without `WEBGL_multisampled_render_to_texture` is desktop-class, PC VR or the emulator, where the blit is affordable and an aliased image is not acceptable; Quest Browser has the extension, and there the forced on-tile path above stays. `?msaa=off` still drops it.)
- `?msaa=tile` forces the first, `?msaa=off` drops MSAA, `?msaa=blit` leaves three alone (the A/B on a headset).

Evidence (emulator, which takes the blit path: Meta's layers polyfill reports `ignoreDepthValues: false` and headless Chromium has no `WEBGL_multisampled_render_to_texture`): see "Round 8: emulator" below. **Unverified without a headset**: what Quest Browser's projection layer reports for `ignoreDepthValues`, whether it accepts `depthFormat: 0` (the spec allows a layer without depth), the GPU cost of either path, and whether losing depth changes Quest's reprojection visibly.

### What only a headset can tell

The comfort of the new glide and stick numbers; whether the grid helps or distracts; whether 0.5 m / 3 s is the right room threshold and whether Quest grants `bounded-floor`; the MSAA path Quest takes; how haptics feel on Touch Plus; whether −30° looks right for most hands; the contact-speed numbers for swingScale.

### Round 8: emulator

`XREMU_WAIT_SCALE=5 node tools/xr-emu.mjs --base http://localhost:5364 --only serve,measure,play` (iwer's Quest 3 with Meta's layers polyfill, headless Chromium with software GL). The emulator takes the blit path for both reasons: the polyfill's projection layer reports `ignoreDepthValues: false`, and there is no `WEBGL_multisampled_render_to_texture`. So `auto` planned "blit → no MSAA" there in this run (round 8 integration: now "MSAA 4 blit (no extension)", three's own blit; on a Quest with the extension it plans "MSAA 4 on tile (forced)").

| Same seed, same moment of play | `?msaa=blit` (three as it was) | `?msaa=auto` (round 8) |
|---|---|---|
| Path / plan | blit-depth / blit-depth ("MSAA 4 blit (depth)") | blit-depth / off-forced ("blit → no MSAA") |
| Eye-buffer target | 4 samples, resolves depth | 0 samples, no depth resolve |
| three's `blitFramebuffer` calls in the session | one per frame (111 in 109 frames; 123 in 121) | none (the single one counted is before the session, on the 2D page) |
| Draw calls per frame (both eyes) | 36-40 | 34-38 (the scene, not the path, varies) |

The two screenshots (scratchpad `r8d/probe-blit/msaa-blit.png`, `r8d/probe-auto/msaa-auto.png`, and the serve scenario's shots) show the same picture: the pre-match card over the court, the net, players and racket in the right depth order, no depth artefacts; the `auto` one is aliased (no MSAA) as planned. The tool now prints the plan, the target's depth resolve, the extension and the blit count per session, and fails if `auto` does not take the planned path.

Tool changes for round 8: B / Y is held 0.5 s by `pressMenu` (mid-rally it needs 0.3 s); the governor check expects a step from whatever tier 'auto' starts at (a first launch is Balanced now); the measure scenario goes through Settings (worker B's menu); the play scenario presses the trigger at a pre-match card that waits (worker A's flow); the driver caps XRInput's frame interval at the game step (its robot's hands move in game time, so the slow-frame correction of item 9 must not rescale them: without the cap the robot's swings read at a third of their speed and the play scenario's rallies ran to 63 shots).

Final run (`--only serve,measure,play`): **OK, all three pass.** serve: the toss tick 0.35 for 30 ms on the ball hand, the serve hit at 93 km/h, the point finished; measure: eyes 1.72 m, reach 0.55 m (through Settings › Controls › Movement & comfort); play: 10 points in 3 simulated minutes (longest rally 9), 36 draw calls (28-42) and 28 programs with "blit → no MSAA", no program linked and no upload other than the speed display in a live rally, the controller disconnect / reconnect and the recenter as before, and the 'auto' governor starting at Balanced (72 Hz) and stepping to Performance with the session at 72 Hz.

### Round 8 integration

MSAA `auto` without the render-to-texture extension now leaves three's blit with its MSAA ("MSAA 4 blit (no extension)"): the emulator's sessions report `{"path":"blit-depth","plan":"blit-depth"}`, three resolving depth as it does, the render target at 4 samples. The tool's check follows (tile when the layer allows, forced tile with the extension, else three's own path). Final integration runs (`XREMU_WAIT_SCALE=5`, three runs): prologue, serve, lefty OK; easy, twohand, measure OK; play OK: 36 draw calls (28-42), 231,384 triangles, 28 programs, 50.5 MB, no program linked in play, live-rally logic p50 0.4 / p99 1.4 ms at 1x.
