# RACKET worker report (src/racket/*) — read the source headers for full detail

racketSpec.js: RACKET (frozen), HEAD_CENTER_Y (0.5105), CM_Y, TIP_Y, COP_Y, NODE_Y, SWEET_SPOT_Y (0.526), INERTIA, RACKET_INERTIA_Z.
racketRig.js:
 class RacketRig({hand='right', trims={}, filter=true}): setHand(hand), setTrims({rollDeg, pitchDeg, offsetMm}), update(gripPoseWorld|null, dt), reset().
  state: pose, prevPose ({position, quaternion, matrix}), valid, linearVelocity (of the butt), angularVelocity, forehandSign.
  pointVelocity(pointWorld, out?, originOverride?), headCenter(out?), getter headSpeed.
 mountMatrix(hand, trims) (racketWorld = grip × mount), gripPoseForRacket(racketMatrix, hand, trims) -> {position, quaternion}, mountPose, forehandSign(hand).
racketPhysics.js:
 racketSdf(p), racketPart(p), racketNormal(p, out)
 sweepBall(ball {position, velocity}, prevPose, curPose, dt, accel, radius=BALL.radius) -> null | {tau, time, pointWorld, normalWorld, pointLocal, normalLocal,
   ballCenter, ballCenterLocal, racketMatrix, racketQuaternion, part, onBed}
 resolveImpact({ballVelocity, ballSpin, racketPointVelocity, contact, swingScale=1}) -> {velocity, spin, cor, corString, normalSpeed, exitSpeed,
   quality:{region:'sweet'|'strings'|'frame'|'throat'|'handle', offCentre, along, across}, sting, slid, separating}
 impactHaptics(result) -> {intensity, duration (ms)}
racketModel.js: createRacketMesh({colors}) -> THREE.Group (5 draw calls, 5.6k tris, MeshStandard), DEFAULT_COLORS.

Per frame:
1. grip pose → world (locomotion rig transform), rig.update(gripWorld | null, dt).
2. if rig.valid: sweepBall(ballStateAtFrameStart, rig.prevPose, rig.pose, dt, ball.acceleration()). Ball state must be from the START of the frame.
3. On contact: vNow = v + accel × contact.time; resolveImpact({ballVelocity: vNow, ballSpin, racketPointVelocity: rig.pointVelocity(contact.pointWorld), contact, swingScale}).
4. If !separating: relaunch the ball at contact.ballCenter with the new velocity/spin, advance it by dt − contact.time.
5. impactHaptics(result) → input.pulse on the racket hand; quality.region → audio.hit.
Cooldown ≈ 0.1 s after a hit. rig.reset() after teleports/snap turns. Tracking loss: holds 0.25 s then valid=false.
Trims: rollDeg about the handle axis; pitchDeg about the string normal (tips the head toward the wrist, in the palm plane); offsetMm along the handle.
