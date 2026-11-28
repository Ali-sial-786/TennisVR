# PLAYER / XR INPUT worker report (src/player/*) — read the source headers for full detail. Untested on a real headset.

## Yaw convention (locomotion.js)
Yaw = three's rotation.y about +y. Yaw 0 faces −z (human facing the net). forward(yaw) = (−sin yaw, 0, −cos yaw).
strokeSpec.forwardOf uses the opposite body convention (yaw 0 faces +z): bodyYaw = headYaw + Math.PI.

## xrInput.js
BUTTON; applyDeadZone(x, y, dz, out).
class XRInput({deadZone = 0.15}): update(frame, refSpace).
 hands.left / hands.right: null while not connected, else reused object {handedness, tracked, grip:{position, quaternion, valid, emulated},
 aim:{…}, stick:{x, y} (y < 0 = pushed forward), trigger, squeeze, buttons:{trigger, squeeze, a, b, stick}, pressed:{…}, released:{…}, source, gamepad}.
 head = {position, quaternion, yaw, tracked}. pulse(hand, intensity 0..1, ms) -> bool.
All poses are in the reference space = rig-local.

## locomotion.js
forwardOfYaw(yaw, out), rightOfYaw, wrapAngle, yawFromQuaternion(q), defaultBounds() -> {minX:-8.745,maxX:8.745,minZ:0.35,maxZ:17.885} (head), DEFAULT_LOCOMOTION.
class Locomotion(rig, opts): settings {moveSpeed:1, maxSpeed:6.5, accel:22, brake:30, stickCurve:1.4, turnMode:'snap'|'smooth', snapDeg:45, snapThreshold:0.6, snapRearm:0.3, smoothTurnDegPerSec:120}
 update(dt, {move:{x,y}, turn:{x}, headYaw, headLocal}, {locked, bounds})
 fields: velocity (world), speed, isTurning, snapped, jumped (true the frame after a snap turn/teleport → reset the racket rig + toss.resetTracking()).
 teleport(headTarget, yaw), headWorld(out), headYawWorld(), headForward(out), poseToWorld(localPose, out), rotateAboutHead(delta), clampHead(bounds).

## comfort.js
class Vignette(camera, opts): update(dt, speed, turning), setEnabled(bool), strength, mesh, dispose().
class FadeScreen(camera, {color}): fadeOut(s) -> Promise, fadeIn(s) -> Promise, update(dt) (every frame), set(opacity), opacity, isBlack, isClear, busy, dispose().

## serveToss.js
TOSS (tunables), assistToss(...).
class ServeToss({hand:'left', ...overrides}): arm(), disarm(), setHand(h), resetTracking(), armed, holding, velocity,
 ballPosition(out) -> out | null (not holding / no pose yet),
 update(dt, offHandGripWorld | null, {trigger, squeeze}, {assist, headWorld, forwardDir, contactOffset?}) -> null | {type:'toss', position, velocity, drop, assisted, raw}
Release: grab-release (held > 0.5 then both < 0.3) or hands-free (upward speed > 1.2 m/s then < 60 % of peak). drop:true when < 0.5 m/s upward.

## hands.js
createHandMesh(hand, {color, cuffColor}) -> Group (1 draw call, grip space). BALL_OFFSET {left,right}, ballOffset(hand, out), palmSign(hand).

## Per-frame order
```js
const input = new XRInput();
const loco = new Locomotion(rig, { moveSpeed: s.moveSpeed, turnMode: s.turnMode, snapDeg: s.snapDeg });
const vignette = new Vignette(camera); vignette.setEnabled(s.vignette);
const fade = new FadeScreen(camera);
const toss = new ServeToss({ hand: s.hand === 'left' ? 'right' : 'left' });
const offHand = createHandMesh(toss.hand); scene.add(offHand);
// each XR frame (before renderer.render):
input.update(frame, renderer.xr.getReferenceSpace());
const off = input.hands[toss.hand], racketHand = input.hands[s.hand];
loco.update(dt, { move: off?.stick, turn: racketHand?.stick, headYaw: input.head.yaw, headLocal: input.head.position }, { locked });
if (loco.jumped) { racketRig.reset(); toss.resetTracking(); }
const racketPose = racketHand?.tracked ? loco.poseToWorld(racketHand.grip, gripW) : null;
racketRig.update(racketPose, dt);
const offPose = off?.tracked ? loco.poseToWorld(off.grip, offGripW) : null;
const ev = toss.update(dt, offPose, off ?? { trigger: 0, squeeze: 0 }, { assist: s.tossAssist, headWorld: loco.headWorld(tmpV), forwardDir: tmpF.set(0, 0, -1) });
if (ev) ball.launch(ev.position, ev.velocity, zeroSpin);
if (offPose) { offHand.position.copy(offPose.position); offHand.quaternion.copy(offPose.quaternion); }
toss.ballPosition(tmpB); // null when not holding
vignette.update(dt, loco.speed, loco.isTurning); fade.update(dt);
// between points: await fade.fadeOut(0.25); loco.teleport(spot, 0); await fade.fadeIn(0.25);
```
Haptics: input.pulse(hand, intensity, ms) fed from racket impactHaptics.
