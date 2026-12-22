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
