// "Align to my hand": one pose of the controller sets the racket's roll and
// pitch trims.
//
// The player holds the controller the way they would hold a racket upright
// in front of them, strings facing the far wall and the frame's edge up, and
// pulls the trigger. With the trims of racketRig.mountPose
//   racketWorld = grip x Basis x Pitch(about the palm normal) x Roll(about the handle)
// the shaft direction depends on the pitch only (it always lies in the
// palm's plane, grip Y-Z), so:
//   1. pitch = the angle in the palm plane that brings the shaft closest to
//      vertical: shaft_grip(p) = sin p * Y - cos p * Z, so with u = world up
//      in grip coordinates, p = atan2(u.y, -u.z);
//   2. roll = the turn about that shaft that brings the string normal closest
//      to the far wall's normal (either face: the strings are the same on
//      both sides, so whichever needs the smaller turn).
// Both are clamped to the setting ranges. If the palm is nearly horizontal
// the shaft can't be made vertical by a pitch trim, and the helper refuses
// rather than guess.
//
// Pure maths (three.js Vector3/Quaternion only): runs in Node.
import * as THREE from 'three';
import { mountPose } from '../racket/racketRig.js';

// (round 8) the tilt reaches -50 (head forward): an eastern grip on a Touch
// Plus wants -30 to -45 (docs/dev/reports/vr.md "Round 8", item 14); pitchDeg
// is the + side's limit, pitchMin the - side's (settings.js gripPitchDeg)
export const ALIGN_LIMITS = Object.freeze({ rollDeg: 45, pitchDeg: 30, pitchMin: -50 });

const DEG = 180 / Math.PI;
const _qi = new THREE.Quaternion();
const _u = new THREE.Vector3();
const _t = new THREE.Vector3();
const _m = new THREE.Quaternion();
const _mp = new THREE.Vector3();
const _mq = new THREE.Quaternion();
const _n = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const FAR_WALL = new THREE.Vector3(0, 0, -1); // the human faces -z, toward the net

// gripQuaternion: the racket-hand grip orientation in the WORLD.
// Returns {ok, rollDeg, pitchDeg, rawRollDeg, rawPitchDeg, clamped,
//   shaftErrorDeg, faceErrorDeg (after clamping), reason}.
export function alignTrims(gripQuaternion, hand = 'right', { up = UP, facing = FAR_WALL } = {}) {
  _qi.copy(gripQuaternion).invert();
  _u.copy(up).applyQuaternion(_qi); // world up in grip coordinates
  const inPlane = Math.sqrt(_u.y * _u.y + _u.z * _u.z);
  if (inPlane < 0.34) {
    // the palm plane is within ~20 degrees of horizontal
    return { ok: false, reason: 'Hold the racket upright, strings facing the far wall', rollDeg: 0, pitchDeg: 0, rawRollDeg: 0, rawPitchDeg: 0, clamped: false, shaftErrorDeg: 90, faceErrorDeg: 90 };
  }
  const rawPitch = Math.atan2(_u.y, -_u.z) * DEG;
  const pitchDeg = clampRound(rawPitch, ALIGN_LIMITS.pitchDeg, ALIGN_LIMITS.pitchMin);

  // with that pitch and no roll: where does the target normal sit?
  mountPose(hand, { rollDeg: 0, pitchDeg, offsetMm: 0 }, _mp, _mq);
  _m.copy(gripQuaternion).multiply(_mq).invert();
  _t.set(facing.x, 0, facing.z).normalize().applyQuaternion(_m); // target normal in the pitched racket frame
  // Roll(phi) about racket Y takes the normal (0,0,1) to (sin phi, 0, cos phi)
  const phiA = Math.atan2(_t.x, _t.z);
  const phiB = Math.atan2(-_t.x, -_t.z);
  const phi = Math.abs(phiA) <= Math.abs(phiB) ? phiA : phiB;
  const handSign = hand === 'left' ? 1 : -1; // racketRig's roll sign
  const rawRoll = phi * handSign * DEG;
  const rollDeg = clampRound(rawRoll, ALIGN_LIMITS.rollDeg);

  // how close the clamped result gets
  mountPose(hand, { rollDeg, pitchDeg, offsetMm: 0 }, _mp, _mq);
  _m.copy(gripQuaternion).multiply(_mq);
  _s.set(0, 1, 0).applyQuaternion(_m);
  _n.set(0, 0, 1).applyQuaternion(_m);
  _t.set(facing.x, 0, facing.z).normalize();
  const shaftErrorDeg = Math.acos(Math.min(1, Math.max(-1, _s.dot(up)))) * DEG;
  const faceErrorDeg = Math.acos(Math.min(1, Math.abs(_n.dot(_t)))) * DEG;
  return {
    ok: true,
    rollDeg,
    pitchDeg,
    rawRollDeg: rawRoll,
    rawPitchDeg: rawPitch,
    clamped: Math.abs(rawRoll) > ALIGN_LIMITS.rollDeg + 0.5 || rawPitch > ALIGN_LIMITS.pitchDeg + 0.5 || rawPitch < ALIGN_LIMITS.pitchMin - 0.5,
    shaftErrorDeg,
    faceErrorDeg,
    reason: '',
  };
}

function clampRound(v, lim, min = -lim) {
  const r = Math.round(Math.min(lim, Math.max(min, v)));
  return r === 0 ? 0 : r; // no -0
}

// "Measure me" (Settings › Controls › Movement & comfort): standing tall with the
// racket arm straight up, one pull of the racket-hand trigger measures your
// standing eye height (the headset above the floor) and your overhead reach
// (the racket hand's grip above your eyes). headY, gripY: heights above the
// floor (XR local-floor space, m). The eye height lifts a seated player to
// their own standing height; the reach sets the Assisted toss's contact
// height (assist.contactAboveEyes). Refuses what can't be a person standing
// with an arm up rather than store nonsense.
export const MEASURE_LIMITS = Object.freeze({ eye: [1.2, 2.05], reach: [0.3, 0.95] });
export function measurePlayer(headY, gripY) {
  const L = MEASURE_LIMITS;
  if (!Number.isFinite(headY) || !Number.isFinite(gripY)) return { ok: false, reason: 'Couldn’t see the headset or your racket hand. Try again.' };
  const reach = gripY - headY;
  if (headY < L.eye[0]) return { ok: false, reason: 'Stand up straight to measure (or your floor height is off: recentre in the Quest menu).' };
  if (headY > L.eye[1]) return { ok: false, reason: 'That headset height looks wrong. Check your floor level in the Quest menu.' };
  if (reach < L.reach[0]) return { ok: false, reason: 'Raise your racket arm straight up above your head, then pull the trigger.' };
  if (reach > L.reach[1]) return { ok: false, reason: 'That reach looks wrong. Hold the controller normally, arm straight up.' };
  return { ok: true, eyeHeight: Math.round(headY * 100) / 100, reach: Math.round(reach * 100) / 100 };
}
