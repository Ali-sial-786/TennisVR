# XR-EMU report: the game in a genuine, emulated WebXR session

**Status: done.** No physical headset was available. The game has now run in a genuine WebXR session: Meta's Immersive Web Emulation Runtime (`iwer` 2.9.0, a dev-only dependency) emulating a **Meta Quest 3 with Touch Plus controllers** as `navigator.xr`, in headless Chromium with software GL. The session was entered through the real **Enter VR** button, and RobotHuman played it through real `XRInputSource` / `Gamepad` objects. I found and fixed six defects:
- four in the game: a long frame moved you further than the game stepped; the racket's grip texture uploaded in the middle of a rally; the scoreboard re-uploaded in the middle of most rallies; the headset's recenter was ignored;
- one exposed by emulator behaviour and fixed anyway: Exit VR ended the session inside the XR frame;
- one in the debug tooling: freezes did nothing in XR.

The vr.md review holds up wherever an emulator can test it. The game has still **not been run on a physical headset**, and this run cannot stand in for one (see the last section).

| Check | Result |
|---|---|
| `npm test` | 262 pass: the 261 from before, one new regression test in `test/vr.test.js`, and the scoreboard test made stricter. |
| `NO_SSL=1 npx vite build` | Passes: 991 kB JS, 293 kB gzip; was 975 kB before the `?debug` profiler. A grep of `dist/` for `iwer`, `Immersive Web Emulation`, `WebXRLayersPolyfill` and `xremu` finds nothing, so no emulator, polyfill or driver code is shipped. |
| `node tools/shoot.mjs` (all scenarios) | OK, every scenario: landing, exhibition ×3, robot, first-person ×3, fakexr, summary, session, graphics, soak ×2. No console or page errors. With the freeze fix, the fake-XR far-ball check now samples exactly at the far player's hit (ball scale 1.66 at z −12.7). |
| `npm run xr-emu` (new) | **OK on the final code.** prologue 6.3 min, serve 0.9, lefty 0.3, play 22.9: 30.4 min in all. 0 failures, 14 screenshots. The console showed only the emulator's own logs: layers polyfill injected, frame-rate changes. The two earlier full runs on intermediate code also passed. |
| Commits | None made by me. During my run a "Work in progress: emulated WebXR session verification" commit (aca522e) appeared that contains my `iwer` devDependency (package.json, package-lock.json), followed by CI workflow commits. I did not make them. |

**Files.** New: `tools/xr-emu.mjs` (the Playwright tool), `tools/xr-emu-driver.js` (the dev-only driver; only the tool loads it into the page). Edited: `src/main.js`, `src/game/humanShell.js`, `src/game/presenter.js`, `test/vr.test.js`, `package.json` (the `iwer` devDependency and the `xr-emu` script only), `README.md` (a new "Emulated headset run" section; the "not run on a physical headset" statements stay), `docs/dev/STATUS.md`.

---

## 1. What ran in the emulated session

**The runtime.** `iwer` is a JS implementation of the WebXR Device API. Its UMD bundle (`node_modules/iwer/build/iwer.js`) is injected with `page.addInitScript` before any page script runs. The bundle is not imported by index.html or src/, and it is not in `dist/`. The device setup is `new XRDevice(metaQuest3, { stereoEnabled: true, fovy: 96°, ipd: 0.063 })` with `installRuntime({ polyfillLayers: true })`. That profile reports Quest 3 frame rates (72/80/90/120), the Touch Plus controller profile and gamepad layout, and Touch Plus grip offsets measured from real devices. The page then reports navigator.xr as iwer's `XRSystem` and the Quest Browser user agent.

**The rendering path.** On Quest Browser, three.js r187 takes the **WebXR Layers** path whenever `XRWebGLBinding.prototype.createProjectionLayer` exists. iwer installs Meta's layers polyfill and then overwrites `XRWebGLBinding` with its own depth-only binding, so three would fall back to an `XRWebGLLayer`. The tool restores the polyfill's binding (an iwer quirk). Every session then ran on the Quest path:
- an `XRProjectionLayer`;
- a render target at the tier's framebuffer scale (1.2 × the canvas: 1536 × 840 for a 1280 × 700 canvas), 4× MSAA, with a depth texture;
- two views, each eye drawn by three's ArrayCamera.

I also ran the `XRWebGLLayer` path once, to check that one too; both work.

**The player.** `tools/xr-emu-driver.js` runs before every emulated frame (the init script calls it first in each animation-frame batch, before iwer starts its XR frame). It runs **RobotHuman**, the scripted player the Node tests use, for the coming game step, exactly as `src/app/fakeXR.js` does, and hands the result to the emulated device the way a runtime reports it:
- the head as the viewer pose, standing 0.43 m off the reference-space origin as in a real room;
- each controller as its **target-ray** pose = grip × gripOffset⁻¹. iwer then derives the grip space from the Touch Plus profile's offset, as Quest does, so the aim and grip spaces differ as on a real controller;
- the off-hand stick through the inverse of XRInput's dead zone;
- the trigger, B/Y, A/X and the stick click as gamepad values.

On top of that it plays fakeXR.js's own scripted prologue (FAKE_SCRIPT). It points the laser with whichever hand main.js uses on that page, and records the haptic pulses that reach iwer's actuators. The game step's dt is predicted from the last XR frame time and clamped as the game clamps it, so the robot's poses are for the instant the game steps to. Everything from `XRInput.update(frame, refSpace)` on is the shipped code, reading real `XRFrame.getPose` / `getViewerPose`, `XRInputSource.gripSpace` / `targetRaySpace`, `Gamepad.buttons` / `axes` and `hapticActuators`.

**What was asserted.** The run fails on any console error or warning from the app, any page error, or a non-empty `__tvr.lastError`. None occurred; the only console lines from the emulator were its own `log`s. The assertions, by scenario:

**Every session** (5 entries in all):
- three is presenting with **2 views**;
- the layer is an `XRProjectionLayer`, with a render target at 1.2 × the canvas, 4 samples and a depth texture;
- two `xr-standard` Touch Plus sources, each with a grip space and a haptic actuator;
- visibility `visible`;
- near plane 0.03.

**prologue** (1280 × 700, server = far, FAKE_SCRIPT on top of RobotHuman):
- **Movement moves the rig:** the off-hand stick walked the head 6.95 m toward the net (z 12.88 → 5.94).
- **A snap turn rotates about the head:** snap right turned the rig exactly −45.0° and the head moved 0.0 mm, while the rig origin swung 33 cm round it (the head stands 0.43 m off the reference-space origin). Snap left brought it back to 0.0°.
- **B / Y opens the menu:** Y on the left controller opened the pause menu.
- **The laser click changes a setting:** on the Game page the trigger on *Surface* changed hard → clay, behind the fade.
- **The racket setup stepper changes the roll trim:** *Grip roll +* went 0 → +5°, in the settings, in the racket rig and in localStorage.
- 6 hover ticks reached the actuators.
- **Eyes:** IPD 63.0 mm, level; eye height 1.720 m for an emulated head 1.720 m above the floor (`local-floor`).
- **Rally moments, frozen and photographed:**
  - a groundstroke contact through the real pipeline (86 km/h);
  - the far ball in flight with the VR ball scale ×1.69;
  - an "OUT" callout;
  - the spawn fade at 0.58;
  - the vignette at a 5.1 m/s sprint, opacity 0.95.
- **`visible-blurred` pauses the game and opens the menu.** After `visible` the menu stays open, paused, until Y closes it; play then resumed.
- **Exit VR from the menu returns to the desktop exhibition:** the AI plays again; the canvas is back in `#app`, at the full viewport after the fix; camera near 0.05; no overlay left on. **Entering again works**, and an end from the device side works too.

**serve** (server = near):
- **A serve tossed from the off hand and hit by the racket through the real pipeline.** The robot holds the iwer trigger and lifts its grip pose; ServeToss released the ball at (0.85, 2.11, 11.94) going up at 4.75 m/s, and the off hand got the 0.16 / 14 ms toss tick. The racket, posed from iwer's grip space through RacketRig and swept against the ball, hit it at 2.62 m: a 128 km/h serve that won the point (15–0).

**lefty** (hand = left): the racket in the left hand and the toss from the right, through the same pipeline. The toss tick went to the **right** controller, the serve-contact pulse (0.53) to the **left**, and B on the right controller opened and closed the menu.

**play** (640 × 340, the small canvas, a few simulated minutes):
- **Rallies are played and the score advances over a few simulated minutes:** 3.0 simulated minutes (9.8 real minutes, 5,411 emulated frames). Points 0 → 15, the score 3–0 in games (40–0 in the fourth), the longest rally 8 shots, 22 racket hits and 16 serves through XRInput, 59 haptic pulses at the actuators. The robot beats the Beginner CPU easily; as integration.md said, that says nothing about how hard a match feels to a person. Runs are deterministic: two full runs gave identical points, scores and rallies.
- **A1 confirmed numerically:** after each render the user camera sits 31.5 mm to the left of the head (three leaves the left eye on it), so main.js's head-pose copy is needed.
- **Controller dropout:** The right controller was disconnected mid-rally (iwer `connected = false`). The session went to 1 input source, XRInput dropped that hand, the racket and glove disappeared, and play went on. On reconnect there were 2 sources again and the racket was back on the next frame, without an error.
- **Recenter:** the emulated player looks 20° left of the net, inside the 25° spawn tolerance, so ordinary spawns leave it alone. Mid-rally, `device.recenter()` fired `reset` on the reference space. At the next point the game re-centred the player facing the net: the spawn turned −20°, leaving the head at 0.0°.
- **The perf governor receives real XRFrame timestamps:** it was fed 11,879 XR frame times in the play session (recent mean interval 109 ms, the emulator's frame period). With graphics switched to 'auto' in the session, it saw 100 % late frames and stepped Quality → Balanced: it asked the session for 72 Hz through the real `updateTargetFrameRate` (iwer: "Nominal frame rate updated to 72"; `session.frameRate` 72) and raised foveation to 1. Back on the pinned Quality, it asked for 90 Hz again.

---

## 2. Defects found, and their fixes

### In the game and its tooling

1. **A long frame moved the player further than the game had stepped** (`src/game/humanShell.js`).
   - **The problem.** main.js clamps a long frame to 1/30 s for `game.step`, so the ball and the CPU slow down rather than jump. HumanShell, though, passed the whole frame (up to 0.1 s) to Locomotion. During a hitch the stick carried you up to three times as far as the simulated time allowed, so you could outrun a slowed ball.
   - **The consequence.** RacketRig divides the racket's *world* motion by the game's dt, so it read the extra rig jump as racket speed: about +13 m/s on a 100 ms hitch at a sprint, enough to send a ball long if the hitch fell during a swing.
   - **Why only the emulator showed it.** The tests and fake XR never pass a frame longer than 1/30 s. The emulator's 70–300 ms frames made RobotHuman miss its returns until this was fixed.
   - **Fix:** HumanShell clamps its dt to `GAME.maxDt`, the game's own clamp.
   - **Regression test:** `test/vr.test.js`, "a long frame moves the rig no further than the game step it is clamped to". It fails without the fix (the rig moves 0.650 m where 0.217 m is allowed).

2. **Exit VR ended the session inside the XR frame** (`src/main.js`).
   - **The problem.** The pause menu's *Exit VR* called `session.end()` from inside `xrFrame`. iwer fires `end` synchronously, so three's session teardown and main.js's `onSessionEnd` (which starts the desktop exhibition) ran in the middle of the frame. The rest of `xrFrame` then stepped the new desktop game with headset input and copied the XR head pose onto the desktop camera.
   - **The visible result.** The frame's layer composition runs after the app's callback. It left the GL viewport on the right eye without three's state cache knowing, so **every desktop frame afterwards drew the exhibition into the right half of the canvas, squashed**: GL viewport `[320, 0, 320, 340]` on a 640 × 340 canvas, reproduced in isolation. Ending the session from the device side was fine.
   - **On a Quest.** Quest Browser fires `end` later, so it would probably not have shown there; but the code depended on the runtime's timing.
   - **Fix:** `setTimeout(() => s.end())`, so the session ends after the frame. The tool now asserts that the GL viewport covers the whole canvas after Exit VR (`[0, 0, 1280, 700]`), and screenshot `12-desktop-after-exit.png` shows the exhibition back in full.

3. **A texture uploaded, and potentially a shader compiled, in the middle of a rally** (`src/main.js`).
   - **The problem.** three uploads a texture, and compiles and links a shader program, lazily, on the first frame an object using it is drawn. The headset racket's grip wrap (256 × 1024, ≈ 1.4 MB with mips) went up mid-rally: at rest the grip sub-mesh is below the field of view and frustum-culled, so its first draw came when the handle swung into view. The session's upload log caught it in the `live` state. On a Quest, a 1 MB upload with mip generation, or a program link, is a dropped frame or several, at the moment you are hitting the ball.
   - **Fix:** `warmGPU()` uploads every texture in the scene's materials (`renderer.initTexture`) and compiles every material (`renderer.compile`) before the first frame. It runs again after a venue rebuild and after the gloves change hands. Details and the assertion are in section 6.

4. **The scoreboard re-uploaded in the middle of most rallies** (`src/game/presenter.js`).
   - **The problem.** Every hit changes the board (the shot's speed and spin, the rally length). The presenter repainted it once the ball was on the far half going away from you, so a 1024 × 512 canvas upload (2 MB, plus mips) landed in most rallies.
   - **The measured cost.** The session's per-frame profile shows those frames as the worst `render()` frames at every throttle: 8 ms at 1×, 37 ms at 4×, 75 ms at 6×. Software GL inflates this, but the in-page experiment still gives ≈ 3.5–4 ms of main thread at 1× for the upload alone. On a headset that is a dropped frame, mid-rally.
   - **Fix:** with a person playing, the board waits until the point is over. Nobody reads a board 17–32 m away while tracking the ball. The AI-vs-AI exhibition is unchanged.
   - **Test:** `test/vr.test.js`'s scoreboard test is now stricter: no repaint while the ball comes at you *or* goes away, and a repaint as the point ends. It fails on the old presenter.

5. **The headset's recenter was ignored** (`src/main.js`).
   - **The problem.** Holding the Meta button on a Quest recenters `local-floor` on where you stand and look, and fires `reset` on the reference space. Nothing listened, so the world stayed offset and turned under you until a later spawn happened to move you. Spawns only move you if you are more than 0.75 m off your spot, and only turn you if you are more than 25° off the net.
   - **Fix:** a `reset` listener on the session's reference space. It triggers the same re-centre as A / X (your spot, facing the net, behind the fade): at once between points, or when the next point is set up (a spawn never happens with a ball in play).
   - **Checked** with iwer's `recenter()` (section 1). Whether Quest Browser fires `reset` on a recenter is for the headset to confirm; if it does not, nothing changes.

6. **`?debug` freezes did nothing in a headset session** (`src/main.js`, debug tooling only).
   - **The problem.** `__tvr.pauseWhen` paused the game by setting `game.paused`, but `xrFrame` re-derives `game.paused` from the menu every frame. In XR and `?fakexr`, the "frozen" screenshot was therefore taken frames after the event: tools/shoot.mjs's fake-XR "hit" shot was never exactly at the hit.
   - **Fix:** while `__tvr.pausedOn` is set, the headset frame logic is held. The eyes keep rendering from the live head pose, so you can look around a frozen moment. `__tvr.freeze()` is new.

**Added for this work** (`?debug` only, nothing when the switch is off):
- `__tvr.prof`: per-frame input / `game.step` / presenter / `render()` times, draw calls and triangles, and every texture upload together with the game state it happened in. Uploads are caught by wrapping `texImage*` / `texSubImage*` / `compressedTex*` on the renderer's context.
- `__tvr.perf.eyeBuffer`: the eye buffer three renders into, so it can be read on a headset.

### In the emulator (not the game)

| Quirk | Effect here | How the tool deals with it |
|---|---|---|
| Software GL. SwiftShader runs its command queue on one thread (`swsf-queue` at ~100 % of a core, its draw threads idle). | 3–15 frames a second; the frame time is the GPU process, not the page (the page's whole frame is 1.5–2 ms) | The game clamps each frame to 1/30 s and plays in slow motion (0.1–0.5× real time). Screenshots at 768 × 840 per eye, long play at 384 × 408. |
| … so every frame reaches the governor late | 'auto' graphics steps down to Performance within ~10 s of entering VR, which is correct for those frame times | The tier is pinned (`graphics=quality`), except in the governor check |
| iwer installs its own depth-only `XRWebGLBinding` after the layers polyfill | three would take the `XRWebGLLayer` path, not the one Quest Browser takes | The tool restores the polyfill's binding |
| `XRSession.end()` fires `end` synchronously, inside the caller | Exposed defect 2 | — |
| The layers polyfill changes `gl.viewport` after the app's frame callback and does not restore it | Exposed defect 2 | — |
| The XRFrame time is `performance.now()` at the emulator's own rAF, not a predicted display time; no compositor, no reprojection | The governor's input is the browser's frame interval | — |
| Symmetric per-eye projection, fixed 96° vertical FOV, no lens distortion | The vignette's off-axis centring on Quest's asymmetric eyes cannot be seen here | Judged against vr.md A2's numerical check |
| Poses are exact and arrive at the frame start; no `emulatedPosition`; no tracking loss unless asked | No tracking noise, latency or prediction error | Controller disconnect and reconnect is exercised explicitly |
| `enabledFeatures` lacks 'layers' (iwer's Quest 3 profile does not list it) | None: three uses the binding when it exists, as on Quest | — |
| ~7 px per degree in the screenshots (a Quest 3 is ~25) | The far ball is ~2 px. The net shows a beat pattern because its 4.2 cm cells are ~1.3 px at 12 m here (~6 px in a Quest eye buffer). Text legibility cannot be judged. | Crops (`*-zoom.png`) confirm what is drawn |

**RobotHuman quirks (not the game).**
- Its off hand is posed "palm up, rod forward". In true grip space that is a forearm held out to the left, so in the screenshots the off-hand glove points its fingers to the right.
- Its serve and groundstroke grips are solved for the racket face, not the wrist, so at contact the racket glove's cuff points where no real forearm would.
- The gloves follow the emulated grip pose exactly, which is what they should do.

---

## 3. vr.md's findings, tested in a real session

| vr.md | What the emulated session showed |
|---|---|
| A1: the eyes are composed as rig × view at render time; children of the camera are drawn in both eyes; `cameraXR` is the left eye, so the camera is stale during the frame logic unless xrFrame copies the head pose | **Confirmed.** Between two frames the user camera sits 31.5 mm to the left of the head, along the head's right axis: three wrote the left eye back onto it at render time. xrFrame puts this frame's centre head pose on it before the presenter runs. Callouts, the menu and the hint sit at the same world position in both eyes in every screenshot. |
| A2: the overlays are drawn per eye, centred on each eye's axis, last | **Confirmed as far as a symmetric emulator can show.** The fade covers both eyes completely (09). The vignette ring is centred in each eye and round (08), and is drawn over everything. |
| A3: controller poses; the source list is re-read every frame; hand-tracking sources are skipped | **Confirmed.** The right controller was disconnected mid-rally (iwer `connected = false`). The session went to 1 input source, XRInput dropped that hand, the racket and glove disappeared, and play went on. On reconnect there were 2 sources again and the racket was back on the next frame, without an error. Hand-tracking sources were not exercised: iwer only exposes hands when 'hand-tracking' is requested, and the game does not request it. |
| A4: the gloves in true grip space; the racket comes out of the fist | **Confirmed for the emulated poses.** With iwer's Touch Plus grip offset the racket handle runs through the racket glove, the butt cap just below the fist, the head up and forward (02, 03, 10). The off-hand glove cups the ball (02). |
| A5: session lifecycle | **Confirmed**, with defect 2 fixed. `local-floor` is granted (eye height = head height, 1.720 m). The ×1.2 framebuffer is chosen before the layer exists (render target = 1.2 × canvas). `requestRate(90)` is honoured on a session offering 72/80/90/120. The near plane is 0.03 in XR and back to 0.05 after. Exit VR returns to the desktop exhibition and Enter VR works again; ending from the device side works too. `visible-blurred` pauses the game and opens the menu; `visible` keeps the menu open until the player resumes with Y. |
| A6: the frame loop clamps dt | **Refuted in one place:** the locomotion step was not clamped (defect 1). |
| A7: B/Y = buttons[5], A/X = buttons[4], sticks on axes 2/3 | **Confirmed** against iwer's Touch Plus `xr-standard` layout, which comes from real devices. |
| A8: snap turns about the head; no roll, pitch or lift | **Confirmed.** Snap right turned the rig exactly −45.0°. The head, standing 0.43 m off the reference-space origin, moved 0.0 mm while the rig origin swung 33 cm round it. The two eyes stay level (IPD vector horizontal, 63.0 mm). |
| A9: text legibility at ~25 px/° | **Not testable here** (~7 px/°). |
| A10: XR near plane 0.03 | **Confirmed;** nothing near the face was clipped in the close-ups (02, 03, 10). |
| Haptics | **Confirmed** at the actuators: menu hover ticks 0.12 / 10 ms on the pointing hand; the toss tick 0.16 / 14 ms on the off hand; the racket-contact pulse ≈ 0.5 / 16 ms on the racket hand; the point-won double tick 0.50 / 22 ms twice; and for a left-hander the same roles mirrored. |

---

## 4. The stereo screenshots

All are in `/tmp/claude-0/-home-user-TennisVR/61c64a50-0528-5a6c-9fd6-302d15e678d7/scratchpad/shots/xr-emu/`. Each is the canvas as three drew it, left eye | right eye, per eye 640 × 700 shown (768 × 840 rendered) or 320 × 340 for the play run. **I looked at every one.** The disparity checks use the emulator's focal length (315 px per eye at 96° over 700 px) and IPD 63 mm: expected disparity = 0.063 / distance × 315 px.

| Shot | What it shows; per-eye check |
|---|---|
| `01-baseline-before-serve.png` | Behind the deuce baseline before the first serve, head at (1.00, 1.72, 12.33), looking down the court. **Upright and human scale:** the net tape at the centre strap sits 21 px below the horizon in the left eye, exactly where a 0.914 m net 12.33 m away must appear from a 1.72 m eye (3.7°, 20.6 px). The first-serves hint floats 2.2 m ahead in both eyes with 9 px disparity (9.0 expected). Both scoreboards are in view; the side board's names and points are readable even at this resolution. The racket tip enters the bottom edge of both eyes: outside the field of view, not near-plane clipping. Nothing appears in one eye only. |
| `02-ball-in-off-hand.png` | Looking 45° down: the ball cupped in the left glove ~0.64 m away (31 px disparity, 31 expected). The racket is held in the right glove near the butt cap, head up, the handle running through the fist. Near objects shift left in the right eye, as they must; the court lines and the hint barely shift. |
| `03-mid-swing.png` | A groundstroke at contact, wide in the ad court behind the baseline: the ball 10 cm off the strings at 86 km/h, the glove on the handle, the off-hand glove in the foreground. Racket and ball sit in the same relation in both eyes, shifted ~20 px. |
| `04-far-ball.png` (+ `04-far-ball-zoom.png`, a 4× crop of both eyes) | The CPU's shot in flight 21 m away, ball mesh ×1.69. At this emulator's ~7 px/° it is ~2 px; the crop shows it in both eyes at the same spot, above the far player's follow-through. The net band shows a beat pattern here (each cell ~1.3 px); a Quest eye buffer has cells of ~6 px at that distance. |
| `05-pause-menu-laser.png` | The Game page; the laser runs from the right hand (below the view) to *Surface*, which is hovered and highlighted. Panel disparity 20 px at 1.2 m (18 expected). The laser is in both eyes and ends on the same item. In the very first, unpinned run the Graphics row read "Auto · Performance": the governor had stepped down on the emulator's slow frames, as it should. |
| `06-racket-setup.png` | Racket setup: the laser now comes from the off hand (bottom left) onto *Grip roll +*; the racket stays live below; the court is clay after the previous click. |
| `07-callout.png` | "OUT" 2.2 m ahead and 0.3 m below eye level, the same in both eyes, 9 px disparity. |
| `08-vignette-sprint.png` | Sprinting sideways at 5.1 m/s: the vignette at opacity 0.95, a round clear window **centred in each eye** (the emulator's eyes are symmetric, so each optical axis is its viewport centre), with nothing drawn over it. |
| `09-spawn-fade.png` | The fade at opacity 0.58 in the middle of a spawn: uniform over both eyes, edge to edge. |
| `10-serve-contact.png` | Looking up 52° at the serve contact: the ball on the strings 2.62 m up, the glove at the bottom of the handle; ~20 px disparity at ~1 m. |
| `11-visible-blurred.png` | The session `visible-blurred` (the system menu): the game paused, the pause menu open on the Paused page with this match's session line, in both eyes. |
| `12-desktop-after-exit.png` | After Exit VR, with the fix: the exhibition fills the canvas beside the landing panel, the clay court chosen in VR carried over, ENTER VR ready. Before the fix the exhibition drew into the right half only, squashed. |
| `13-match-summary.png` | The match summary card on the small play canvas (320 × 340 per eye), from that session's real stats (3–0 in games after 3 simulated minutes). It sits at the same place in both eyes; readable only as a card at this size. |
| `14-match-summary-card.png` | The same card at 640 × 700 per eye, from the prologue session's real stats (points 1–1, the CPU's ace, its 128 km/h serve, longest rally 3; titled "0–0" because it was shown on demand mid-set: a whole set takes about 25 real minutes here). Legible, in both eyes, 9 px disparity at 2.2 m. |

**The 8 most telling:**
1. `01-baseline-before-serve.png`: scale, eye height, net height and the in-world hint, in stereo.
2. `02-ball-in-off-hand.png`: both gloves, the ball held in grip space, near-field disparity.
3. `10-serve-contact.png`: a serve tossed and hit through the real pipeline, the racket out of the fist.
4. `03-mid-swing.png`: a groundstroke at contact.
5. `05-pause-menu-laser.png`: the menu and laser at the same world spot in both eyes.
6. `06-racket-setup.png`: the off-hand laser, with the racket live.
7. `08-vignette-sprint.png`: the vignette centred in each eye.
8. `09-spawn-fade.png`: the fade over both eyes, edge to edge.

Next in line: `12-desktop-after-exit.png` (defect 2, fixed) and `04-far-ball-zoom.png`.

---

## 5. CPU budget under Quest-class throttling

Chrome's `Emulation.setCPUThrottlingRate` slows the page's main thread 4× and 6×. A Quest 3's cores are roughly 3–5× slower than this desktop's for single-threaded JS, so 4–6× brackets it. All measurements are in the emulated stereo session during live rallies (`game.state === 'live'`), split by `__tvr.prof`:
- **input**: `XRInput.update` + menu + `HumanShell.update`;
- **game.step**;
- **presenter**: camera pose, vignette, fade, `Presenter.update`;
- **logic** = their sum.

RobotHuman, the "player", runs in the driver outside these numbers (mean ≈ 0.1 ms; max 8–20 ms, when it plans a shot).

All times are milliseconds per frame. Chrome coarsens `performance.now()` to 0.1 ms on a page that is not cross-origin isolated, so small values are quantised to 0.1 ms.

| CPU throttle | Live-rally frames | **Logic** p50 / p90 / p99 / max | Input | `game.step` | Presenter | `render()`, main thread only |
|---|---|---|---|---|---|---|
| 1× | 702 | **0.3 / 0.6 / 1.0 / 1.4** | 0.0 / 0.1 / 0.3 / 0.7 | 0.1 / 0.2 / 0.6 / 0.9 | 0.2 / 0.3 / 0.5 / 0.9 | 0.6 / 0.7 / 1.0 / 3.4 |
| 4× | 729 | **1.1 / 2.6 / 5.4 / 7.3** | 0.0 / 0.5 / 0.9 / 4.3 | 0.1 / 0.9 / 3.2 / 5.4 | 0.8 / 1.5 / 2.8 / 4.8 | 2.6 / 4.6 / 6.6 / 9.8 |
| 6× | 703 | **1.6 / 3.1 / 7.5 / 12.3** | 0.1 / 0.8 / 1.4 / 3.8 | 0.1 / 1.4 / 3.8 / 8.1 | 1.2 / 2.3 / 4.3 / 6.1 | 4.2 / 8.0 / 9.7 / 11.4 |

The table is from the final run, on the final code. Before the scoreboard fix (defect 4), the logic columns were the same within noise, but `render()` had a long tail from the mid-rally board uploads: p99 / max of 1.5 / 8.3 ms at 1×, 23.1 / 36.7 ms at 4× and 35.9 / 74.7 ms at 6×. The share of live frames above 2 ms of logic is 0 % at 1×, 15 % at 4× and 32 % at 6×; above 3 ms it is 0 %, 8 % and 11 %.

| Budget | 90 Hz | 72 Hz |
|---|---|---|
| Whole frame | 11.1 ms | 13.9 ms |
| Target for the game's logic | ≈ 2–3 ms | ≈ 2–3 ms |

**Reading it.**
- **1×:** the game's logic is 0.3 ms at the median and 1.0 ms at p99, never above 1.4 ms in a live rally.
- **4×**, about a Quest 3's single-thread speed: the median (1.1 ms) and p90 (2.6 ms) are inside the 2–3 ms target, but p99 is 5.4 ms and the maximum 7.3 ms.
- **6×:** median 1.6 ms, p90 3.1 ms, p99 7.5 ms, max 12.3 ms. Outside rallies the worst frame was 28.5 ms; it is not attributed, and candidates are the match restart the tool triggers with A after match point, or a GC pause.
- **Where the tail is.** The worst logic frames are `game.step` (the CPU's time-sliced shot planning, the ball's RK4 flight, the racket sweep) together with the presenter (the far player's animated body, the callout and ball views). In the worst frames `game.step` takes up to 5.4 ms at 4× and 8.1 ms at 6×; the presenter takes up to 2.8–4.8 ms at 4× and 4.3–6.1 ms at 6×. None of the worst logic frames carried a texture upload. That code lives in src/ai, src/physics and src/character, which the perf worker already time-sliced; the remaining spikes there are planning slices and GC pauses (the input column's rare 3–5 ms maxima are GC). I did not change those modules.
- **Against the frame budget.** At 4×, a median frame's CPU is ≈ 1.1 ms of logic plus ≈ 2.6 ms of `render()`'s main-thread part, about 4 ms. That fits 11.1 ms (90 Hz) with room. The p99 logic (5.4 ms) plus a p99 `render()` (6.6 ms) is ≈ 12 ms: just over 90 Hz, under 72 Hz. At 6× the same sum is ≈ 17 ms. So on a Quest 3, expect occasional single late frames at 90 Hz when the CPU's shot planning lands on a heavy frame, not sustained lateness. The governor calls a window bad only above 10 % late frames, so this alone should not step the tier. The logic meets its ~2–3 ms target at p90 at 4×, not at p99. The remaining tail belongs to the AI / physics / character modules.
- RobotHuman, the scripted "player", runs outside these numbers: mean 0.10 ms, max 19.9 ms a frame in the play scenario (its own shot planning).

**Software GL makes `render()` meaningless for the Quest GPU.** The `render()` column is only the main thread's side of it: three's scene traversal, sorting, uniform uploads and WebGL command encoding. The GPU work itself happens in Chrome's GPU process, here SwiftShader. Its tail here is also inflated by Chrome's command-buffer flow control: when the slow software GPU process falls behind, the page's thread blocks inside WebGL calls. That is an emulator artifact. On a Quest, the main-thread part of `render()` is the other CPU cost to watch: its median of ≈ 0.6 ms at 1× here suggests ≈ 2–4 ms at Quest speed, for the 42 draw calls.

**Avoidable per-frame cost: looked for, and none worth fixing.**
- **Matrix updates over static objects:** 58–59 objects recompose a matrix that never changes, but `scene.updateMatrixWorld` for all 100 objects costs 9–16 µs a frame.
- **Uniform churn:** none. A handful of uniforms change per frame (venue and crowd time, crowd cheer, cloud offset, vignette, fade, ball streak, the close-call ring's opacity), none of which forces a program switch. The only material flagged `needsUpdate` mid-session is the court's, on a surface change behind the fade.
- **Canvas uploads mid-rally:** two were avoidable and are fixed:
  - the scoreboard's repaint in most rallies (defect 4);
  - the racket grip's lazy first upload (defect 3, `warmGPU()`).

  What remains during a rally is the far body's 2.3 KB bone texture.

---

## 6. GL counters and texture uploads in the stereo session

Measured from `renderer.info` and the scene in the play session (Quality tier, full venue). The counts are per frame, **both eyes together**: three draws the scene once per eye with no multiview.

| | Stereo session |
|---|---|
| Draw calls per frame | **≈ 42** (range 28–50 over the play; ≈ 21 per eye typical) |
| Triangles per frame | **≈ 197 k** (range 185 k – 208 k; ≈ 98 k per eye, as the README's fake-XR figure) |
| Textures resident | 22–23 (`renderer.info.memory.textures`) |
| Texture memory counted from the scene's materials | 45.5 MB with mip chains; the largest are the court surface (1024 × 2048), the venue atlas and menu (1024²), and two racket frame wraps (2048 × 512) |
| Eye buffer | 768 × 408 here (1.2 × the 640 × 340 canvas), 4× MSAA, plus a depth texture; on a Quest it is set by the tier (section 7) |
| Shader programs | 19 |
| Geometries | 34 |
| Scene objects | 100, of which 86 recompose their matrix every frame. Over 8 s of play 58–59 of those never moved: the hidden exhibition near-player's 19 bones and 10 other nodes, the racket's child meshes, the closed menu's meshes. `scene.updateMatrixWorld` costs **9–16 µs** per frame on this desktop (≤ 0.1 ms at 6×): not worth changing. |

**Texture uploads during play.** Every `texImage*` / `texSubImage*` was logged with the game state at that moment.

| Upload | When | Verdict |
|---|---|---|
| 12 × 12 (float RGBA, 2.3 KB) every frame | always | three's bone texture for the far player's skinned body. It cannot be avoided with skinning, and at 2.3 KB it is harmless. |
| 1024 × 512 scoreboard (2 MB + mips) | Before: `live`, with the ball just past the net going away (z −1.1 … −1.8, 19–30 m/s), in most rallies; then `pointOver` / `ready` | **A hitch mid-rally:** the worst `render()` frames at every throttle (8 / 37 / 75 ms at 1× / 4× / 6×). Fixed: it now waits for the point to end (defect 4); the final run has none during play. |
| 1024 × 320 callout | `pointOver`, `ready` (calls, the serve hint) | After the point; fine. |
| 1024² menu | while the menu is open (game paused) | Fine. |
| **256 × 1024 racket grip wrap** (1 MB + mips) | **`live`, mid-rally**, the first time the racket's handle swung into the field of view | **A hitch on a headset.** Fixed: `warmGPU()` (below). |

**Fix: everything uploaded and compiled up front** (`src/main.js`, `warmGPU()`). three uploads a texture, and compiles and links a shader program, lazily, on the first frame an object using it is drawn. In the headset "first drawn" can mean mid-swing: the racket's grip sub-mesh sits below the view at rest. On a Quest, a 1 MB upload with mip generation, or a program link, costs a dropped frame or several, at the worst moment. `warmGPU()` calls `renderer.initTexture` on every texture in the scene's materials (including the textures injected through `onBeforeCompile`) and `renderer.compile(scene, camera)`. It runs once behind the landing page, after a venue rebuild (on the 2D page), and after the gloves change hands (in the menu). Programs compiled on the 2D page are reused in the session, because three gives the XR render target the canvas's colour space and tone mapping, so the cache keys match. The tool now logs `linkProgram` too and asserts: in the final run, **no texture upload of 16 KB or more happened while a ball was in play**. The grip wrap is gone, and with defect 4 fixed so is the scoreboard; only the 2.3 KB bone texture remains. **0 shader programs were linked during play**: all 19 link before the first frame. The only large uploads in the play session's log are the 1024 × 512 scoreboard and the 1024 × 320 callout, in `pointOver` and `ready`.

---

## 7. GPU load: a first-principles ESTIMATE (not a measurement)

Software GL says nothing about the Quest GPU, so what follows is arithmetic: the scene's own numbers as measured in the stereo session (draw calls, triangles, shaders), combined with Quest 3 facts. On the device, replace it with `__tvr.perf.eyeBuffer` and the OVR Metrics Tool (GPU utilisation, GPU frame time).

**Assumption.** Quest Browser's recommended eye buffer on a Quest 3 is about **1680 × 1760 per eye** at framebuffer scale 1.0 (the system's default for apps; the panels themselves are 2064 × 2208). three's projection layer multiplies it by the tier's scale.

| Tier | Scale | Per eye | Both eyes | Rate | Pixels / s before foveation | Fixed foveation | Shaded pixels / s (est.) |
|---|---|---|---|---|---|---|---|
| Quality | 1.2 | 2016 × 2112 = 4.26 Mpx | 8.5 Mpx | 90 Hz | 767 M | 0.5 (≈ 10–15 % fewer) | ≈ 660 M |
| Balanced | 1.1 | 1848 × 1936 = 3.58 Mpx | 7.2 Mpx | 72 Hz | 515 M | 1, the maximum (≈ 25–35 % fewer) | ≈ 360 M |
| Performance | 1.0 | 1680 × 1760 = 2.96 Mpx | 5.9 Mpx | 72 Hz | 426 M | 1 | ≈ 300 M |

**Vertex work.** three's WebGLRenderer r187 has no multiview, so it draws the scene once per eye. That is ≈ 42 draw calls and ≈ 197 k triangles per frame in the stereo session, ≈ 18 M triangles a second at 90 Hz. On a tiler (Adreno 740) every triangle is also binned. This is moderate for the XR2 Gen 2, but it is the cost that stereo doubles. Multiview would halve it; three only has multiview in its WebGPU renderer.

**MSAA 4×.** On the projection-layer path three uses `WEBGL_multisampled_render_to_texture` when the browser exposes it (Quest Browser does), so the samples resolve in tile memory. The cost is rasterisation and blending at edges, typically +5–15 %, not memory bandwidth.

**Overdraw by pass,** from the baseline view (01):
- **Opaque** (three sorts it by material):
  - the court ≈ 40–45 % of the view, one layer;
  - stands, walls and crowd ≈ 30 %, with 1.5–2 layers where the crowd stands over seats and railings, the truss and the roof overlap;
  - players, racket, gloves and ball < 5 %;
  - the net band 3–5 %, one extra layer over the court behind it;
  - the sky is drawn last among the opaque objects (`renderOrder` 10) at the far plane, so depth rejects it everywhere except the ≈ 25 % of open sky.
  - In all, ≈ 1.25–1.35 shaded fragments per pixel.
- **Transparent and overlays:**
  - ball shadow and bounce marks: tiny;
  - a callout: ≈ 5 %;
  - the pause menu: ≈ 15–20 %, while the game is paused anyway;
  - the vignette: only while moving, ≈ 60–70 % of each eye at a sprint, one cheap blended layer; hidden, at zero cost, otherwise;
  - the fade: 100 %, only during the 0.4 s spawns.
- **Typical** ≈ 1.3 layers per pixel; **worst while moving** ≈ 2.

**Fragment hot spots** (src/world/court.js, net.js, sky.js, stadium.js):
1. **The court ground**, the largest surface (≈ 40–45 % of every frame on court). Per fragment:
   - Lambert lighting (hemisphere + sun);
   - four texture fetches: the surface map with 8× anisotropic filtering in the 'high' venue, two detail taps, the baked shadow;
   - the analytic court lines: 6 rectangles × 2 box-coverage terms with `dFdx` / `dFdy`, skipped outside the lines' bounding box.

   The anisotropic fetch over the far court, at grazing angles, is the most expensive sampler work in the scene.
2. **Venue and crowd:** Lambert + one atlas fetch + distance haze. Cheap per fragment; the crowd's cost is its vertex animation and its overdraw over the seats.
3. **Sky:** 3 cloud fetches and ~6 `pow` / `exp`. Moderately heavy per fragment, but only on visible sky thanks to the draw order.
4. **Net:** a filtered grid with derivatives, a `pow` for grazing angles, `discard` and alpha-to-coverage. Heavy-ish per fragment, and discard / A2C defeat some early-Z on a tiler, but it is 3–5 % of the view.
5. **Overlays:** trivial shaders. The only full-screen one (the fade) appears only during spawns.

**Estimate.** The shading is cheap Lambert, with no shadow maps, no post-processing and no full-screen passes, so the fragment work per pixel is modest. The cost is mostly the pixel count at ×1.2 with 4× MSAA, the court's anisotropic sampling and the doubled vertex work.
- **Quality** (90 Hz, ×1.2, ≈ 660 M shaded px/s, ≈ 18 M triangles/s) is plausible on a Quest 3 but not certain. It is exactly what the governor exists for.
- **Balanced** (72 Hz, ×1.1, maximum foveation) needs ≈ 45 % less GPU time a second than Quality.
- **Performance** needs ≈ 55 % less, plus a lighter venue: 30 % crowd fill, half-size textures, 4× anisotropy.

**Should the balanced / performance tiers be cheapened further?** Not now. The tiers already step the big levers (pixels × rate, foveation, venue detail), and the remaining candidates cost visible quality for an unmeasured gain:
- anisotropy 8 → 4 in Balanced: the far court would blur;
- fewer crowd instances in Balanced.

I found **no obvious GPU win that is free of a visible cost**. The world worker had already made the cheap ones: the sky drawn last, analytic court lines and net instead of textures, baked lighting instead of shadow maps, the whole venue in 8 draw calls, the vignette ring covering only the periphery and hidden when idle. So I implemented no GPU change. If the device shows GPU-bound frames in Quality, the governor steps down to Balanced by itself.

---

## 8. What only a physical Quest can answer

The emulated session shows that the WebXR plumbing works end to end. These questions it cannot answer:

- **Racket alignment and feel.** Are the default trims (tilt −25°, slide +30 mm) right for a real hand on a real Touch Plus? Does "Align to my hand" land inside its ranges? Do the swing, the One-Euro filter's lag against real tracking noise, the toss timing with a real arm, and the impact feel right? The robot's poses are exact and planned; a person's are neither.
- **Real tracking.** Noise, latency and pose prediction; the dead-reckoned `emulatedPosition` pose behind your back in the trophy position (the racket must not jump when the controller comes back into view); the switch to hand tracking when you put the controllers down.
- **Real frame timing.**
  - GPU: does Quality hold 90 Hz on the Adreno 740? Section 7 estimates it plausible, not certain.
  - CPU: does the main thread hold up at Quest speed? The 4–6× throttle is only a proxy, and V8's GC pauses on the Quest's cores are unmeasured.
  - The compositor: reprojection, and how the governor steps on real late frames.
- **The device's own numbers:**
  - the eye buffer Quest Browser actually allocates (`__tvr.perf.eyeBuffer`);
  - whether `WEBGL_multisampled_render_to_texture` is used for the MSAA resolve;
  - what fixed foveation 0.5 and 1 save;
  - the OVR Metrics Tool's GPU and CPU levels.
- **Optics:**
  - text legibility at ~25 px/° (menu, callouts, both scoreboards);
  - the vignette on Quest's asymmetric eyes;
  - the net at 12 m;
  - far-away flicker with the 3 cm near plane;
  - whether the enlarged far ball reads as a ball.
- **Comfort:** vignette strength, snap versus smooth turning, the 0.3 s sprint ramp, the fades.
- **Haptics, sound and speech** on the device: the strength of the contact pulse, the toss tick and the double tick; WebAudio and the umpire's voice in Quest Browser; the audio resume inside the Enter VR gesture.
- **System behaviour:**
  - the Meta button's real visibility transitions (including `hidden`);
  - whether Quest Browser fires `reset` on a recenter: the game now re-centres you on it, which was tested only with the emulator's `recenter()`;
  - the guardian;
  - entering from the browser's own `offerSession` prompt.
