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

// ------------------------------------------- the racket's roll, measured --
// (polish pass 2) A roll trim that does not match your grip turns the strings
// about the handle by the same angle in every stroke, forehand and backhand:
// open or closed at each contact. faceRoll(m) is that angle for one contact
// (m: the racket's world matrix there, strings' normal local Z): the turn
// about the handle (deg, a rotation about racket Y, the smaller way) that
// would stand the strings upright. NaN with the handle near vertical (an
// overhead: turning it then does not open or close the face). A tilt (pitch)
// error cannot be told from a hit: it only droops the head, and the player,
// who sees the racket, lifts it.
const ROLL_MAX_SHAFT = 0.7; // sin of the handle's elevation
export function faceRoll(m) {
  const e = m.elements;
  if (!(Math.abs(e[5]) < ROLL_MAX_SHAFT)) return NaN;
  let phi = Math.atan2(-e[9], e[1]);
  if (phi > Math.PI / 2) phi -= Math.PI;
  else if (phi < -Math.PI / 2) phi += Math.PI;
  return phi * DEG;
}

// Is the racket's roll consistently off? The last `n` groundstroke contacts:
// from `min` of them, a median of `off` deg or more with a spread (the median
// distance from it) of at most `spread`, `share` of them to the same side,
// within the first `until` contacts (looked at for ever, chance finds a run). A
// beginner's face is all over the place (spread 20-40 deg, population of
// test/helpers/population.js): that is the swing, not the mount, and says
// nothing. `ok`: enough steady contacts near upright, no need to ask.
// Measured on 390 scripted first matches (65 players, 6 seeds; tuned on the
// first three): asked with a right mount in 2 of the tuning 195 and 8 of the
// unseen 195 (all 8 on one seed). With 20 deg of error
// added, on the unseen seeds: 6 of 6 of the robot's, 4 of 6 of the club
// player's, none of the novice's or the able first-timer's (their scripted
// face scatters too much to tell): it misses rather than guesses.
export const ROLL_CHECK = Object.freeze({ n: 10, min: 6, off: 12, spread: 8, share: 0.9, fine: 8, until: 60 });
export class RollCheck {
  constructor() {
    this._v = new Float64Array(ROLL_CHECK.n);
    this._s = new Float64Array(ROLL_CHECK.n);
    this.reset();
  }

  reset() {
    this.count = 0;
    this.settled = false; // steady and upright once: the mount is right, whatever a later run looks like
    this.median = NaN;
    this.spread = NaN;
  }

  // One contact's faceRoll (deg). Returns the verdict: '' (not known), 'off' or 'ok'.
  add(deg) {
    if (!Number.isFinite(deg) || this.count >= ROLL_CHECK.until) return this.verdict;
    this._v[this.count++ % ROLL_CHECK.n] = deg;
    const k = Math.min(this.count, ROLL_CHECK.n);
    this.median = this._median(k, 0, false);
    this.spread = this._median(k, this.median, true);
    if (this.verdict === 'ok') this.settled = true;
    return this.verdict;
  }

  get verdict() {
    const R = ROLL_CHECK;
    const k = Math.min(this.count, R.n);
    if (this.settled) return 'ok';
    if (k < R.min || !(this.spread <= R.spread)) return '';
    if (Math.abs(this.median) < R.fine) return k >= R.n ? 'ok' : '';
    if (Math.abs(this.median) < R.off) return '';
    let same = 0;
    for (let i = 0; i < k; i++) if (this._v[i] * this.median > 0) same++;
    return same >= R.share * k ? 'off' : '';
  }

  // the median of the k values less c (abs: of their sizes); an insertion sort, nothing allocated
  _median(k, c, abs) {
    const s = this._s;
    for (let i = 0; i < k; i++) {
      const x = abs ? Math.abs(this._v[i] - c) : this._v[i] - c;
      let j = i - 1;
      while (j >= 0 && s[j] > x) {
        s[j + 1] = s[j];
        j--;
      }
      s[j + 1] = x;
    }
    return k % 2 ? s[(k - 1) / 2] : 0.5 * (s[k / 2 - 1] + s[k / 2]);
  }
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
