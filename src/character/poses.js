// Grips and the base (non-stroke) poses of the player: relaxed idle, the
// athletic ready position with both hands on the racket, the run/shuffle arm
// action, walking between points, the pre-serve stance with ball and racket
// together, the fist pump and the dejected slump. Each writes a full
// PoseParams in body space (see skeleton.js) and is blended by the base layer.
import * as THREE from 'three';
import { DIM, chestFrame, shoulderOf } from './skeleton.js';
import { quatFromYZ, DEG, clamp, lerp, smooth01 } from './ik.js';

const Y = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _cp = new THREE.Vector3();
const _cq = new THREE.Quaternion();
const _sh = new THREE.Vector3();

// --- grips -----------------------------------------------------------------
// Hand frame: origin at the wrist, +Y toward the fingers, +Z out of the palm.
// The hitting hand's thumb is on its -X side, the off hand's on +X (the two
// hands are mirror images in body space). The handle crosses the palm
// diagonally, so the racket leaves the fist between the thumb and the fingers.
// A grip is the racket's orientation in the hand frame; its +Z is the face
// that meets the ball. `roll` turns the racket about its own axis
// (continental vs eastern vs semi-western), `angle` is shaft vs fingers.
function grip(thumbSign, angleDeg, rollDeg) {
  const a = angleDeg * DEG;
  const shaft = new THREE.Vector3(thumbSign * Math.sin(a), Math.cos(a), 0);
  const q = quatFromYZ(shaft, new THREE.Vector3(0, 0, 1), new THREE.Quaternion());
  return q.multiply(new THREE.Quaternion().setFromAxisAngle(Y, rollDeg * DEG));
}

export const GRIP = Object.freeze({
  // hitting hand
  semiWestern: grip(-1, 52, -28),
  eastern: grip(-1, 52, 0),
  continental: grip(-1, 52, 38),
  backhand: grip(-1, 52, 38 + 180), // continental, other face toward the ball
  twoHandBottom: grip(-1, 58, 30 + 180),
  // off hand on the racket
  twoHandTop: grip(1, 62, 10), // like a left-handed forehand grip
  throat: grip(1, 78, 70),
});

export const OFF_GRIP_Y = Object.freeze({ throat: 0.3, twoHand: 0.195 });

// --- helpers -----------------------------------------------------------------
// Racket orientation from a shaft (butt -> tip) and a face normal hint.
export function racketQuat(shaft, face, out) {
  return quatFromYZ(shaft, face, out);
}

// Writes the hitting-hand racket target from chest-space numbers.
export function racketInChest(p, hand, shaft, face) {
  chestFrame(p, _cp, _cq);
  p.racketPos.set(hand[0], hand[1], hand[2]).applyQuaternion(_cq).add(_cp);
  _a.set(shaft[0], shaft[1], shaft[2]).applyQuaternion(_cq);
  _b.set(face[0], face[1], face[2]).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.racketQuat);
}

// Off hand (ball point) from chest-space numbers; orientation from the hand's
// finger direction and palm normal (chest space).
export function offHandInChest(p, pos, fingers, palm) {
  chestFrame(p, _cp, _cq);
  p.offHandPos.set(pos[0], pos[1], pos[2]).applyQuaternion(_cq).add(_cp);
  _a.set(fingers[0], fingers[1], fingers[2]).applyQuaternion(_cq);
  _b.set(palm[0], palm[1], palm[2]).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
}

export function poleInChest(p, out, d) {
  chestFrame(p, _cp, _cq);
  return out.set(d[0], d[1], d[2]).applyQuaternion(_cq);
}

function trunk(p, height, pitch, yaw = 0, chestYaw = 0) {
  p.pelvis.set(0, height, 0);
  p.pelvisYaw = yaw;
  p.pelvisPitch = pitch * 0.45;
  p.pelvisBend = 0;
  p.spineYaw = chestYaw * 0.4;
  p.spinePitch = pitch * 0.3;
  p.spineBend = 0;
  p.chestYaw = chestYaw * 0.6;
  p.chestPitch = pitch * 0.25;
  p.chestBend = 0;
  p.headPitch = 0;
  p.lookWeight = 1;
  p.girdleHit.set(0, 0, 0);
  p.girdleOff.set(0, 0, 0);
}

// --- poses -----------------------------------------------------------------
// ctx: { time, armSwing (-1..1, + = hit arm forward), runBlend (0..1),
//        shuffleBlend, speed, hipYaw, bob, leanPitch, leanBend, crouch }

// Athletic: ready position, shuffle and run all in one, driven by the gait.
export function athleticPose(p, ctx) {
  const run = ctx.runBlend;
  const height = DIM.pelvisHeight - lerp(0.105, 0.065, run) - ctx.crouch + ctx.bob;
  const bounce = 0.006 * Math.sin(ctx.time * 7.5) * (1 - run) * (1 - ctx.shuffleBlend);
  trunk(p, height + bounce, lerp(17, 11, run) * DEG + ctx.leanPitch, ctx.hipYaw, -0.65 * ctx.hipYaw);
  p.pelvisBend = ctx.leanBend * 0.5;
  p.spineBend = ctx.leanBend * 0.5;
  // racket: in front with both hands, blending into a carried racket when running
  const sw = ctx.armSwing * run;
  const hx = lerp(0.1, 0.24, run);
  const hy = lerp(-0.25, -0.36, run) + 0.05 * Math.abs(sw);
  const hz = lerp(0.36, 0.14, run) + 0.22 * sw;
  racketInChest(
    p,
    [hx, hy, hz],
    [lerp(-0.32, 0.12, run), lerp(0.62, 0.55, run) + 0.25 * sw, lerp(0.72, 0.75, run)],
    [lerp(0.95, 0.9, run), 0.1, lerp(0.3, -0.2, run)],
  );
  p.gripQuat.copy(GRIP.eastern);
  poleInChest(p, p.hitPole, [lerp(0.5, 0.35, run), -1, lerp(-0.25, -0.6, run)]);
  // off hand: on the throat, letting go to pump when running
  p.offOnRacket = 1 - smooth01((run - 0.25) / 0.5);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
  const os = -ctx.armSwing;
  offHandInChest(p, [-0.24, -0.3 + 0.06 * Math.abs(os), 0.12 + 0.22 * os], [0.15, 0.5 + 0.3 * os, 0.8], [0.9, 0, -0.3]);
  poleInChest(p, p.offPole, [-0.4, -1, -0.6]);
}

// Relaxed standing / walking: racket hanging from the hand at the side.
export function relaxedPose(p, ctx, walking) {
  const sway = Math.sin(ctx.time * 0.9);
  const height = DIM.pelvisHeight - 0.025 + ctx.bob * (walking ? 1 : 0);
  trunk(p, height, (walking ? 5 : 3) * DEG + ctx.leanPitch * 0.5, ctx.hipYaw, -0.5 * ctx.hipYaw);
  p.pelvis.x = walking ? 0 : 0.025 * sway;
  p.pelvisBend = walking ? 0 : -0.02 * sway;
  const sw = walking ? ctx.armSwing : 0;
  // hand beside the thigh, racket pointing forward and down
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  p.racketPos.set(0.07, -0.58, 0.04 + 0.16 * sw).applyQuaternion(_cq).add(_sh);
  _a.set(0.05, -0.55 + 0.25 * sw, 0.83).applyQuaternion(_cq);
  _b.set(1, 0, 0).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.eastern);
  p.hitPole.set(0.2, -0.3, -1);
  p.offOnRacket = 0;
  shoulderOf(p, -1, _sh);
  const os = -sw;
  p.offHandPos.set(-0.06, -0.6, 0.06 + 0.15 * os).applyQuaternion(_cq).add(_sh);
  _a.set(0, -1, 0.15 * os);
  _b.set(1, 0, 0.1);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-0.2, -0.3, -1);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}

// Pre-serve: side-on stance, ball and racket together in front (toward the
// target) at waist height; relaxed knees.
export const SERVE_STANCE = Object.freeze({
  pelvisYaw: 62 * DEG,
  chestYaw: 22 * DEG,
  front: Object.freeze({ x: -0.12, z: 0.1, yawDeg: 48 }), // off-side foot
  back: Object.freeze({ x: 0.2, z: -0.3, yawDeg: 92 }), // hitting-side foot
});

export function serveReadyPose(p, ctx) {
  trunk(p, DIM.pelvisHeight - 0.04, 6 * DEG, SERVE_STANCE.pelvisYaw, SERVE_STANCE.chestYaw);
  p.pelvis.set(-0.02, DIM.pelvisHeight - 0.04, -0.06);
  // racket pointing at the target, ball held against the strings below the head
  p.racketPos.set(0.02, 1.02, 0.32);
  _a.set(-0.05, 0.42, 0.9);
  _b.set(-1, 0.1, 0);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.continental);
  p.hitPole.set(0.6, -1, -0.2);
  p.offOnRacket = 0;
  p.offHandPos.set(-0.06, 1.13, 0.6);
  _a.set(0.2, 0.3, 0.9);
  _b.set(0.1, 1, -0.3);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-0.6, -1, -0.3);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}

// Fist pump with the off hand: two pumps then a clenched hold, repeating.
export function celebratePose(p, ctx) {
  const t = ctx.actionTime % 2.4;
  const pump = (x) => Math.exp(-(((t - x) / 0.09) ** 2));
  const k = Math.max(pump(0.35), pump(0.8)); // 1 = fist pulled down
  const crouch = 0.05 + 0.05 * k;
  trunk(p, DIM.pelvisHeight - crouch, (8 + 14 * k) * DEG, 0, -10 * DEG);
  p.headPitch = -12 * DEG * (1 - k) + 8 * DEG * k;
  p.lookWeight = 0.2;
  // racket arm relaxed, a little out to the side
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  p.racketPos.set(0.12, -0.52, 0.12).applyQuaternion(_cq).add(_sh);
  _a.set(0.25, -0.2, 0.95).applyQuaternion(_cq);
  _b.set(1, 0, 0).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.eastern);
  p.hitPole.set(0.4, -0.3, -1);
  // off arm: fist up at shoulder height, pulled down to the hip on each pump
  p.offOnRacket = 0;
  shoulderOf(p, -1, _sh);
  const up = 1 - k;
  p.offHandPos.set(-0.12, lerp(-0.32, 0.12, up), lerp(0.2, 0.32, up)).applyQuaternion(_cq).add(_sh);
  _a.set(0.1, lerp(-0.3, 0.9, up), 0.4).applyQuaternion(_cq);
  _b.set(0.9, 0, -0.3).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-0.5, -1, lerp(0.1, -0.4, up));
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}

// Dejected: head down, shoulders rounded, racket hanging, off hand on the hip.
export function dejectedPose(p, ctx) {
  const sway = Math.sin(ctx.time * 0.7);
  trunk(p, DIM.pelvisHeight - 0.02, 4 * DEG, 0.04 * sway, 0);
  p.spinePitch = 6 * DEG;
  p.chestPitch = 12 * DEG;
  p.headPitch = 38 * DEG;
  p.lookWeight = 0.15;
  p.girdleHit.set(0, -0.025, 0.02);
  p.girdleOff.set(0, -0.025, 0.02);
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  p.racketPos.set(0.06, -0.6, 0.02).applyQuaternion(_cq).add(_sh);
  _a.set(0.08, -0.97, 0.22);
  _b.set(1, 0, 0);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.eastern);
  p.hitPole.set(0.3, -0.2, -1);
  // hand on the hip
  p.offOnRacket = 0;
  p.offHandPos.set(-0.2, 1.0, 0.03).applyQuaternion(_q.identity()).add(_c.set(0, 0, 0));
  p.offHandPos.y = p.pelvis.y + 0.03;
  _a.set(0.35, -0.9, 0.1);
  _b.set(1, 0, 0.2);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-1, 0, -0.5);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}

export { clamp };
