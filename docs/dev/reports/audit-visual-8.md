# Independent visual audit: ANIMATION and GRAPHICS

Paths below use two roots:
- `V` = (audit folder)/p14/visual (images)
- `C` = (audit folder)/p14/viscopy/src (audited code)

Tenths are my estimates. No fix was tried. Where I say "cause not traced", the file and line show where to start, not a proven cause.

| Area | Score | Justification |
|---|---|---|
| **ANIMATION** | **8.2** | Strokes, contact and planted feet are clearly professional. An upright, wide "horse stance" between shots, a sitting run into some wide balls and uneven clay slides keep it below the best. |
| **GRAPHICS** | **8.0** | Broadcast-like venues, strong light and readability, and consistent UI. The crowd is a visible step below the players, and the players look like mannequins up close. |

## What is genuinely good

**Animation (AI vs AI, body sampled at 90 Hz)**
- **Feet:** planted-foot drift is 0 at the 50th, 90th and 99th percentiles. No sole goes more than 2 cm into the ground. There are no pelvis pops over 133 strokes.
- **Contact:** racket-to-ball distance is 0 at contact on full strokes. Median racket head speed at contact is 39.5 m/s on serve, 26.8 forehand, 25.8 backhand and 17.3 slice, peaking at contact.
- **Strokes:**
  - The serve has a trophy position, leg drive, racket drop, full stretch and a landing on the front leg.
  - The forehand has a unit turn, lag and varied finishes.
  - The backhand is truly two-handed, and the slice has a counter-arm.
  - Left-handers mirror correctly.
  - See `V/strips/*.png`, `V/dense/volley.jpg`, `V/fin/smash.jpg`.
- **Eyes:** gaze error is 3 degrees median between strokes, and the head stays at contact after the hit.
- **Surroundings:** a ball kid fetches net balls, officials and crowd heads follow play, and reactions vary.
- **Best clay slide:** `V/out/clayslide5.jpg` is a long, low, dusty lunge at top level.

**Graphics**
- **Venues:** three distinct places, each with day, golden and night grades. The roof shadow crosses the court. See `V/views/*.png`, `V/shoot/cue-clay-golden-on.png`.
- **Readability:** the opponent reads at 24 m against a dark wall, and the ball is clear on every surface (`V/ball/*.jpg`).
- **Own racket and hand:** strings, grip wrap, wristband and racket shadow are strong (`V/hands/swing.png`, `V/shoot/fp-hard-hit.png`).
- **UI:** menus, match cards, lessons, scoreboards and the challenge replay share one style. Most are legible (`V/out/tour.jpg`, `V/out/hawk.jpg`); the exceptions are under Graphics 9.

## ANIMATION defects, ranked

**1. Ready, receive and recovery: vertical trunk over a very wide squat. 2 tenths, effort S to M.**
- **Seen:** `V/mine/receive.jpg`, `V/dense/split.jpg`, `V/mine/recover.jpg`. This is the pose seen most in a rally.
- **Measured:** trunk lean 12 degrees median, knee flex 62 degrees, feet 0.70 m apart (0.94 m at the 90th percentile). My reference for a real ready lean is about 25 to 35 degrees.
- **Where:** trunk pitch `C/character/poses.js:219` (20 degrees, minus 13 when "easy"); stance width `C/character/locomotion.js:2386` (0.66 m plus splitWiden); extra crouch `C/character/locomotion.js:1969`.
- **Fix:**
  - Raise the ready pitch to 28 to 30 degrees, with a rounder upper back and the head held level.
  - Remove most of the "easy" reduction once the opponent starts a stroke.
  - Narrow the base stance to about 0.55 m, keeping the wide feet for the split landing only.
  - Move the hands about 8 cm further forward (`poses.js:248`).

**2. "Sitting" run into some wide balls. 1 to 2 tenths, effort M.**
- **Seen:** `V/dense/brake2.jpg`, 88.36 to 88.58 s. At 5.4 m/s the hips are low and behind, the torso vertical and the steps tiny, like running in a chair. Some other runs look normal, and median lean along travel above 3.5 m/s is 10 to 14 degrees.
- **Where:** cause not traced. It starts as the slice stroke layer takes over, 0.63 s before contact. Check stroke crouch against the run blend in `C/character/playerBody.js`, and the take-off steps `AIM` at `C/character/locomotion.js:1604`.
- **Fix:** while speed is above about 3.5 m/s and contact is more than 0.35 s away, hold run hip height, 10 to 15 degrees of lean and full stride. Blend the hip drop in only over the last two steps.

**3. Clay slides range from excellent to narrow gliding. 1 tenth, effort M.**
- **Seen:** `V/out/clayslide9.jpg` (feet nearly together, seated, still doing 4 m/s at contact) and `V/out/clayslide23.jpg` (feet meet at -0.41 s). Compare the good `V/out/clayslide5.jpg`.
- **Measured:** 129 slides over 20 cm in 419 strokes. Feet are 0.46 m apart on median, and 21 slides are under 0.35 m. The code's own targets are 0.42 ahead plus 0.36 behind, so 0.78 m.
- **Where:** `SLIDE_FOOT` at `C/character/locomotion.js:183`. The 0.7 m/s `drift` cap, applied at line 1073, probably stops the feet reaching the target in a short slide.
- **Fix:**
  - Start the slide only on a front foot already at least 0.35 m ahead of the hips; otherwise take one more running step.
  - Raise drift to about 1.6 m/s for the first 0.15 s.
  - Lean the trunk back against the travel early in the slide.

**4. Fist celebration is a repeated squat-pump. 1 tenth, effort S.**
- **Seen:** `V/dense/reaction.jpg`: about four identical dips in 1.4 s with feet planted wide and the racket across the chest. The racket-up celebration also freezes for about 1 s (`V/between/32-opp.jpg`, frames 2 to 4).
- **Where:** `C/character/poses.js:1072` (three pumps, pelvis drop 0.1 m, line 1095) and `:534`.
- **Fix:**
  - Use one strong pump plus one small one, with a pelvis drop of at most 0.04 m.
  - Step the feet in to 0.35 m first, then walk off while the fist is still closed.
  - Add slow torso and head drift to the racket-up hold.

**5. Short walks look like slowed running. 0.5 tenth, effort S.**
- **Seen:** `V/mine/walk.jpg`, 331.42 to 331.69 s: at 1.3 m/s both elbows are bent about 90 degrees and one pumps behind the back.
- **Where:** cause not traced. `relaxedPose` at `C/character/poses.js:293` asks for nearly straight arms, so check the swing amplitude carried in from the run (`armSwing`, `C/character/locomotion.js:1983-1988`).
- **Fix:** scale amplitude with current speed and let the elbows straighten within 0.25 s.

**6. Small items. 0.5 tenth together.**
- Knee flex at forehand contact is 63 degrees, against a usual 30 to 45. Raise the hips a little into contact (S).
- There are small kinks in the takeback path (`V/strips/fh_side.png`) (S).
- On about 11 of 340 groundstrokes, a racket moving over 70 km/h sends the ball off below 60 km/h. Scale the swing to the outgoing speed (M).
- Crowd clapping arms are simple (M).

## GRAPHICS defects, ranked

**1. Crowd is a style step below the players. 2 tenths, effort L (M for the first part).**
- **Seen:** `V/views/hard-day-left.png`, `V/film/crowd0.jpg`, `V/dense/walkers.jpg`, and most menu views. Heads are egg or box shaped with bowl hair, arms are thin sticks, and big flat orange or white figures sit in the front right stand (`V/shoot/easy-1-serve-tips-xr.png`).
- **Where:** `C/world/crowd.js`. Near figure at line 163; mid figure at 380 to 450; near distance at 1465 (8.2 m).
- **Fix:**
  - Give the mid figure a rounder head with a neck and shaded hair edge, plus shoulder slope and sleeve ends.
  - Add 2 or 3 hair silhouettes and more variation in seated poses.
  - Darken and desaturate shirts in shade.
  - Avoid single-colour blocks, and mute the orange and white.
  - Extend `NEAR_DIST` to about 11 m only if the frame budget allows.

**2. Players look like mannequins inside about 6 m. 1.5 tenths, effort M to L.**
- **Seen:** `V/out/castA.jpg`, `V/out/castB.jpg`, `V/last/Adeyemi.jpg`. The shoulder yoke is smooth and plastic, and hair sits like a helmet.
- Moretti's beard is a painted gradient. Okafor's jaw and neck are as wide as his skull. Headband and sleeve hems have jagged edges.
- **Where:** `C/character/headMesh.js:83` (the "broad" type, lower widths 1.24 and 1.3); hairline at `C/character/headMesh.js:304-321`; shirt folds at `C/character/bodyMesh.js:88-131`.
- **Fix, in order:**
  - Bring the "broad" jaw widths down to about 1.12 and 1.15 and thin the neck about 10 percent (S).
  - Give hair and beard a broken edge and a small raised lip (M).
  - Add collarbone, deltoid and armpit creases to the shirt normals (M).
  - Align hem colour edges to vertex rings (S).

**3. Own forearm fades out as a hollow, notched tube. 1 tenth, effort S.**
- **Seen:** `V/hands/swing.png` (rows 1 and 3) and `V/fp/hard-racket.png`. The sides last longer than the middle, giving a V-shaped cut. It is close to the eye on every swing.
- **Where:** `C/player/hands.js:535-600` (fade by ring) and the alpha in `ARM_GLSL`, about line 1700.
- **Fix:** the fade follows rings round the arm, which appear as curved arcs when viewed along it. Offset alpha by how far each vertex faces the eye, so the cut looks straight. Lengthen `fade` from 0.11 to about 0.18 m.

**4. Photographers are crude and near you. 0.5 tenth, effort S.**
- **Seen:** `V/views/hard-day-front.png` and `V/shoot/fp-serve-toss.png` (hatch in the right wall); `V/dense/brake2.jpg` (corner group).
- **Where:** the hatch people are flat cards at `C/world/stadium.js:1155-1180`, which will probably look flat in stereo. The corner group is at `:1379`.
- **Fix:** put two real seated figures in the hatch in deep shade, or fill it with darkness and leave only the lenses.

**5. Court surface is soft close up. 0.5 tenth, effort M.**
- **Seen:** `V/views/*-feet.png`. The surface is washed while the lines are razor clean.
- **Where:** `C/world/court.js:970` (wear map) and the line shader.
- **Fix:** add a fine detail normal or grain that fades out by 4 m, wear on the line edges, and ball marks.

**6. Clay venue background. 0.5 tenth, effort M.**
- **Seen:** `V/views/clay-golden-left.png`. Trees are faceted with cut-out edges. Festoon bulbs are square pixels.
- **Where:** `C/world/crowns.js:439-452` (each bulb is one flat quad).
- **Fix:** use a round alpha glow for bulbs and softer leaf-card silhouettes with two tones.

**7. City skyline and sky. 0.5 tenth, effort S to M.**
- **Seen:** `V/views/hard-day-up.png` and `V/shoot/menus-main-xr.png`. Towers are flat boxes, with one or two smudged clouds in a flat gradient.
- **Where:** `C/world/crowns.js:161`.
- **Fix:** give towers a sunlit and a shaded face plus haze by distance, and paint a richer cloud layer.

**8. Seated line judges look asleep. 0.3 tenth, effort S.**
- **Seen:** `V/views/hard-day-left.png` and `V/shoot/easy-1-serve-tips-xr.png`: head down, back rounded, a few metres from you.
- **Where:** `C/world/stadium.js:1338` (seated lean 0.28 plus up to 0.12) and the watching lean in `C/world/officials.js:62`.
- **Fix:** lean 0.12 with head level at rest; lean in only when a ball nears their line.

**9. Small items. 0.3 tenth together, all effort S.**
- The hedge reads as camouflage.
- "TENNISVR OPEN" on the far wall is almost invisible. The dark wall helps the ball, so lift it only slightly.
- The support page's body text is dense (`V/shoot/session-details-1-xr.png`).
- The match-stats rows on the win card are small (`V/out/tour.jpg`, top right).

## To reach the next half point in each area, fix exactly these

- **Animation, 8.2 to about 8.7:** items 1 (ready posture), 2 (sitting run), 3 (clay slide width) and 4 (celebration). Item 1 is the cheapest and most visible.
- **Graphics, 8.0 to about 8.5:** items 1 (crowd mid figure and colour), 2 (player jaw, neck, hair edge, shirt creases), 3 (forearm fade) and 4 (photographers). Items 3 and 4 are quick.

## What I could not check

- Everything was rendered with software GL in a desktop browser. Stereo depth, frame rate and aliasing in motion were not judged. With 1.5 mm of head sway, the net mesh and thin edges changed most between frames (`V/out/shim_net.png`), as expected, but I cannot say whether it visibly shimmers.
- The exhibition scenario was not run. I stopped the report scenario before it finished, though its session report pages were captured.
- Scoreboard close-ups were not captured. The slice rows in `V/play/23-clay-golden-5-slice.png` and the block shot have black frames caused by my camera.
- Animation numbers come from AI vs AI play, not from a human opponent's shots.

I edited nothing in the audited copy or the main repository. My server and scripts are stopped.

