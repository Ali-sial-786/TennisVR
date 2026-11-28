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
