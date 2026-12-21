// The serve toss: the ball sits in your off hand and leaves it the way a real
// toss does.
//
// While armed the ball is held in the off hand (grip pose + BALL_OFFSET from
// hands.js, so it sits on the visible fingers). It is released when either
//   (a) grab-release: trigger or squeeze was held (> 0.5) and both drop
//       below 0.3, or
//   (b) hands-free: no button held, the hand's upward speed went above
//       ~1.2 m/s and then fell below 60 % of its peak. That is the natural
//       release of a lifted open hand. Physically the ball left the palm a
//       little earlier, at the moment the hand began braking harder than
//       gravity (just past the speed peak); we record the hand state at that
//       moment (falling back to the peak) and fly the ball ballistically from
//       there to "now", so the toss height matches the real motion.
// The release velocity is the least-squares slope of the ball-point
// positions over the last ~75 ms (a small ring buffer of timestamped
// samples) - the standard way to estimate a throw from tracked controllers;
// it is exact for steady motion at any frame rate.
//
// With `assist`, the velocity is blended toward an ideal toss: nearly
// vertical (<= 8 degrees), leaning into the court so the ball comes down
// slightly in front of the head, and with a vertical speed that puts the
// apex 0.9-1.8 m above the release point (ideally ~1.6 m above the head:
// contact ~1.0 m above the head, apex ~0.6 m above contact). A release with
// almost no upward speed (< 0.5 m/s) is a drop: it is released unassisted and
// flagged so the game can let the player catch it or re-toss.
//
// With `ideal` (the Assisted play style, src/game/assist.js idealToss) any
// release, a drop included (a trigger click with the arm still), sends the
// ball to the ideal apex above and in front of the racket shoulder
// (racketSide: +1 when the racket hand is to the right of forwardDir), about
// a second before it falls through the contact height.
//
// With `hang` (the Easy play style) the toss goes straight up over that
// ideal contact point instead, a little above it ({apexAboveContact}), and
// the game lets it float down there (game.js); with `press` a trigger press
// tosses at once (the grip still tosses as it is let go).
//
// No accidental toss from a ball put into a hand that is already squeezing:
// a button (trigger, grip, the racket hand's trigger) held when the ball
// arrives (arm()) does not count until that button is let go. Each button
// has its own guard (round 5b, docs/dev/reports/easy-mode.md finding 1): a
// grip held all the time, which is how most Quest games hold a ball, no
// longer blocks the trigger (before, one guard covered both buttons, and on
// Easy a trigger press only counted on a frame when neither was held, so a
// player holding the grip could never toss). A guarded button is simply not
// there: the other button, and a lift, work as usual.
//
// opts.racketTrigger (Easy and Assisted; round 5b finding 2): the racket
// hand's trigger tosses too, on its press (nothing else uses it in play), so
// a right-hander who presses the "wrong" trigger serves, and so does a
// player whose ball-hand controller is gone: with no pose of the ball hand
// the toss starts from opts.fallback (a point beside and in front of the
// head). `lastButton` says what tossed: 'trigger' | 'grip' | 'racket' | 'lift'.
//
// Pure maths (three.js Vector3/Quaternion only): runs in Node.
import * as THREE from 'three';
import { GRAVITY } from '../core/constants.js';
import { BALL_OFFSET } from './hands.js';
import { idealToss, hangToss, IDEAL_TOSS } from '../game/assist.js';

export const TOSS = Object.freeze({
  windowSec: 0.075, // velocity estimation window
  holdOn: 0.5, // trigger/squeeze above this = holding
  holdOff: 0.3, // both below this after holding = release
  liftSpeed: 1.2, // hands-free: upward speed that starts a toss
  releaseFraction: 0.6, // hands-free: release when speed < this x peak
  dropSpeed: 0.5, // upward speed below this = a drop
  minRise: 0.9, // assisted apex above release (m)
  maxRise: 1.8,
  contactAboveHead: 1.0, // comfortable contact point above the head (m)
  apexAboveContact: 0.6,
  inFront: 0.35, // contact point this far in front of the head (m)
  maxTiltDeg: 8, // assisted toss max angle from vertical
  blendVertical: 0.6, // assist strength for the vertical speed
  blendHorizontal: 0.8, // assist strength for the horizontal velocity
  maxSampleSpeed: 15, // a jump faster than this between samples = discontinuity
});

const N = 32; // ring buffer capacity (0.25 s at 120 Hz)

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const ZERO = Object.freeze(new THREE.Vector3());
const _c = new THREE.Vector3();
const _off = new THREE.Vector3();
const _fwd = new THREE.Vector3();

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export class ServeToss {
  constructor({ hand = 'left', ...opts } = {}) {
    this.cfg = { ...TOSS, ...opts };
    this.hand = hand;
    this.armed = false;
    this.holding = false;
    this.time = 0;
    this._buf = new Float64Array(N * 4); // t, x, y, z
    this._head = 0; // next write index
    this._count = 0;
    this._held = false; // trigger/squeeze holding state
    this._heldBy = 'trigger'; // ... which one started the hold
    this._tg = false; // a hold from before the ball arrived is still on: trigger, grip, racket trigger (see the header)
    this._sg = false;
    this._rg = false;
    this._th = false; // the trigger is down (press-to-toss: its rising edge tosses)
    this._rh = false; // the racket hand's trigger is down
    this.lastButton = ''; // what made the last toss
    this._hasPose = false;
    this._pos = new THREE.Vector3(); // ball position while held
    this.velocity = new THREE.Vector3(); // current smoothed ball-point velocity
    this._centre = new THREE.Vector3(); // smoothed position at the window's mean time
    this._centreT = -1;
    this._peak = 0;
    this._peakVel = new THREE.Vector3();
    this._peakPos = new THREE.Vector3();
    this._peakT = 0;
    this._sep = false;
    this._accelY = 0; // vertical hand acceleration from successive estimates
  }

  setHand(hand) {
    this.hand = hand;
    this.resetTracking();
  }

  // Put a ball in the off hand.
  arm() {
    this.armed = true;
    this.holding = true;
    this._hasPose = false;
    this._held = false;
    // each button guarded until it is seen let go (see the header)
    this._tg = this._sg = this._rg = true;
    this._th = this._rh = false;
    this.resetTracking();
  }

  disarm() {
    this.armed = false;
    this.holding = false;
  }

  // Forget the motion history (call after a snap turn / teleport moved the hand).
  resetTracking() {
    this._count = 0;
    this._head = 0;
    this._peak = 0;
    this._sep = false;
    this._accelY = 0;
    this._centreT = -1;
    this.velocity.set(0, 0, 0);
  }

  // Ball position while held (world). Returns out, or null when not holding
  // or before the first tracked pose.
  ballPosition(out = new THREE.Vector3()) {
    if (!this.holding || !this._hasPose) return null;
    return out.copy(this._pos);
  }

  // dt: seconds. pose: off-hand grip pose in WORLD {position, quaternion} or
  // null when untracked (the ball stays where it was). buttons: {trigger,
  // squeeze} 0..1 of the off-hand controller. opts: {assist, ideal,
  // racketSide, headWorld (Vector3, optional), forwardDir (horizontal unit
  // toward the opponent), contactAboveHead (optional: your measured contact
  // height above the eyes; 0 / absent: the default), press (Easy: a trigger
  // press tosses), racketTrigger (Easy / Assisted: the racket hand's trigger,
  // 0..1; absent: it does nothing), fallback (Vector3: where the ball is when
  // the ball hand has never had a pose)}.
  // Returns null or {type:'toss', position, velocity, drop, assisted, raw}.
  update(dt, pose, buttons, opts = {}) {
    this.time += dt > 0 ? dt : 0;
    if (!this.armed || !this.holding) return null;
    const cfg = this.cfg;

    if (pose) {
      _off.copy(this.hand === 'left' ? BALL_OFFSET.left : BALL_OFFSET.right).applyQuaternion(pose.quaternion);
      this._pos.copy(pose.position).add(_off);
      this._hasPose = true;
      this._push(this.time, this._pos);
      this._estimate();
    } else {
      // tracking lost: freeze; restart the motion history when it comes back
      this.resetTracking();
    }

    const trigRaw = buttons ? buttons.trigger || 0 : 0;
    const sqRaw = buttons ? buttons.squeeze || 0 : 0;
    const rkRaw = opts.racketTrigger || 0;
    // a button held when the ball arrived is not there until it is let go (one guard each)
    if (this._tg && trigRaw <= cfg.holdOff) this._tg = false;
    if (this._sg && sqRaw <= cfg.holdOff) this._sg = false;
    if (this._rg && rkRaw <= cfg.holdOff) this._rg = false;
    const trig = this._tg ? 0 : trigRaw;
    const sq = this._sg ? 0 : sqRaw;
    const rk = this._rg ? 0 : rkRaw;
    // where the ball is: in the ball hand, or (no pose of it ever) beside the head
    const from = this._hasPose ? this._pos : opts.fallback || null;

    // the racket hand's trigger (Easy / Assisted): its press tosses
    if (opts.racketTrigger !== undefined) {
      const down = this._rh ? rk > cfg.holdOff : rk > cfg.holdOn;
      if (down && !this._rh && from) {
        this._rh = true;
        this.lastButton = 'racket';
        return this._release(from, this._hasPose ? this.velocity : ZERO, opts);
      }
      this._rh = down;
    }
    if (!from) return null;
    const vel = this._hasPose ? this.velocity : ZERO;

    // Easy: the trigger's press itself tosses, whatever the grip is doing
    if (opts.press) {
      const down = this._th ? trig > cfg.holdOff : trig > cfg.holdOn;
      if (down && !this._th) {
        this._th = true;
        this._held = false;
        this.lastButton = 'trigger';
        return this._release(from, vel, opts);
      }
      this._th = down;
    }
    const wasHeld = this._held;
    if (!wasHeld && (trig > cfg.holdOn || sq > cfg.holdOn)) {
      this._held = true;
      this._heldBy = trig > cfg.holdOn ? 'trigger' : 'grip';
      this._peak = 0;
    }

    // (a) grab-release (the grip on Easy)
    if (wasHeld && trig < cfg.holdOff && sq < cfg.holdOff) {
      this._held = false;
      this.lastButton = this._heldBy;
      return this._release(from, vel, opts);
    }
    if (!this._hasPose) return null;
    if (this._held || this._count < 3) return null;

    // (b) hands-free lift
    const vy = this.velocity.y;
    const ay = this._accelY;
    if (vy > cfg.liftSpeed && vy > this._peak) {
      this._peak = vy;
      this._peakVel.copy(this.velocity);
      this._peakPos.copy(this._centre);
      this._peakT = this._centreT;
      this._sep = false;
    } else if (this._peak > 0 && !this._sep && ay < -GRAVITY) {
      // the hand now brakes harder than gravity: this is where an open palm
      // and the ball part company. Launch from here instead of the peak.
      this._sep = true;
      this._peakVel.copy(this.velocity);
      this._peakPos.copy(this._centre);
      this._peakT = this._centreT;
    }
    if (this._peak > 0 && vy < cfg.releaseFraction * this._peak) {
      // launched at separation (or the peak); fly it ballistically to now
      const t = Math.max(0, this.time - this._peakT);
      _p.copy(this._peakPos).addScaledVector(this._peakVel, t);
      _p.y -= 0.5 * GRAVITY * t * t;
      _v.copy(this._peakVel);
      _v.y -= GRAVITY * t;
      this.lastButton = 'lift';
      return this._release(_p, _v, opts);
    }
    return null;
  }

  _release(position, velocity, opts) {
    const raw = velocity.clone();
    const out = raw.clone();
    if (opts.hang) {
      // Easy: straight up over the ideal contact point, where the game lets it hang
      const apex = new THREE.Vector3();
      hangToss(position, opts.headWorld || null, opts.forwardDir || null, opts.racketSide ?? (this.hand === 'left' ? 1 : -1), opts.hang.apexAboveContact, out, apex, opts.contactAboveHead || 0, opts.hang);
      this.holding = false;
      this.armed = false;
      this._held = false;
      this._peak = 0;
      return { type: 'toss', position: position.clone(), velocity: out, drop: false, assisted: true, ideal: true, hang: true, apex, raw };
    }
    if (opts.ideal) {
      idealToss(position, opts.headWorld || null, opts.forwardDir || null, opts.racketSide ?? (this.hand === 'left' ? 1 : -1), out, opts.contactAboveHead || 0);
      this.holding = false;
      this.armed = false;
      this._held = false;
      this._peak = 0;
      return { type: 'toss', position: position.clone(), velocity: out, drop: false, assisted: true, ideal: true, raw };
    }
    const drop = raw.y < this.cfg.dropSpeed;
    const assisted = !!opts.assist && !drop;
    if (assisted) assistToss(position, raw, opts, this.cfg, out);
    this.holding = false;
    this.armed = false;
    this._held = false;
    this._peak = 0;
    return { type: 'toss', position: position.clone(), velocity: out, drop, assisted, raw };
  }

  _push(t, p) {
    const b = this._buf;
    if (this._count > 0) {
      const last = ((this._head - 1 + N) % N) * 4;
      const dtS = t - b[last];
      if (dtS <= 0) {
        // same timestamp: replace the last sample
        b[last + 1] = p.x;
        b[last + 2] = p.y;
        b[last + 3] = p.z;
        return;
      }
      const jump = Math.hypot(p.x - b[last + 1], p.y - b[last + 2], p.z - b[last + 3]);
      if (jump / dtS > this.cfg.maxSampleSpeed) this.resetTracking();
    }
    const i = this._head * 4;
    b[i] = t;
    b[i + 1] = p.x;
    b[i + 2] = p.y;
    b[i + 3] = p.z;
    this._head = (this._head + 1) % N;
    this._count = Math.min(N, this._count + 1);
  }

  // Least-squares line through the samples of the last windowSec (at least
  // 3 if available): slope = velocity, value at the mean time = smoothed
  // position.
  _estimate() {
    const b = this._buf;
    const tNow = this.time;
    let n = 0;
    let st = 0;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let k = 0; k < this._count; k++) {
      const i = ((this._head - 1 - k + N) % N) * 4;
      if (k >= 3 && tNow - b[i] > this.cfg.windowSec + 1e-9) break;
      n++;
      st += b[i];
      sx += b[i + 1];
      sy += b[i + 2];
      sz += b[i + 3];
    }
    if (n === 0) return;
    const tm = st / n;
    _c.set(sx / n, sy / n, sz / n);
    let stt = 0;
    let svx = 0;
    let svy = 0;
    let svz = 0;
    for (let k = 0; k < n; k++) {
      const i = ((this._head - 1 - k + N) % N) * 4;
      const dtk = b[i] - tm;
      stt += dtk * dtk;
      svx += dtk * (b[i + 1] - _c.x);
      svy += dtk * (b[i + 2] - _c.y);
      svz += dtk * (b[i + 3] - _c.z);
    }
    const vyPrev = this.velocity.y;
    const tPrev = this._centreT;
    if (stt > 1e-12) this.velocity.set(svx / stt, svy / stt, svz / stt);
    else this.velocity.set(0, 0, 0);
    this._accelY = n >= 3 && tPrev >= 0 && tm > tPrev ? (this.velocity.y - vyPrev) / (tm - tPrev) : 0;
    this._centre.copy(_c);
    this._centreT = tm;
  }
}

// Blend a raw toss velocity toward the ideal toss (see header). Writes and
// returns `out` (may alias `raw`). opts: {headWorld?, forwardDir?,
// contactOffset?, contactAboveHead? (your measured contact height above the
// eyes, assist.contactAboveEyes: this toss's contact height moves with it)}.
export function assistToss(position, raw, opts = {}, cfg = TOSS, out = new THREE.Vector3()) {
  const g = GRAVITY;
  const head = opts.headWorld || null;
  const cah = opts.contactAboveHead > 0 ? cfg.contactAboveHead + (opts.contactAboveHead - IDEAL_TOSS.contactAboveHead) : cfg.contactAboveHead;
  const vyMin = Math.sqrt(2 * g * cfg.minRise);
  const vyMax = Math.sqrt(2 * g * cfg.maxRise);
  const idealRise = head
    ? clamp(head.y + cah + cfg.apexAboveContact - position.y, cfg.minRise, cfg.maxRise)
    : 0.5 * (cfg.minRise + cfg.maxRise);
  const vyIdeal = Math.sqrt(2 * g * idealRise);
  const vy = clamp(raw.y + (vyIdeal - raw.y) * cfg.blendVertical, vyMin, vyMax);

  // Ideal horizontal: be over the contact point (in front of the head) when
  // the ball has fallen apexAboveContact below its apex.
  if (opts.forwardDir) _fwd.set(opts.forwardDir.x, 0, opts.forwardDir.z);
  else _fwd.set(0, 0, -1);
  if (_fwd.lengthSq() < 1e-9) _fwd.set(0, 0, -1);
  _fwd.normalize();
  const tContact = vy / g + Math.sqrt((2 * cfg.apexAboveContact) / g);
  const base = head || position;
  let tx = base.x + _fwd.x * cfg.inFront - position.x;
  let tz = base.z + _fwd.z * cfg.inFront - position.z;
  if (opts.contactOffset) (tx += opts.contactOffset.x), (tz += opts.contactOffset.z);
  const maxH = vy * Math.tan(THREE.MathUtils.degToRad(cfg.maxTiltDeg));
  let hx = tx / tContact;
  let hz = tz / tContact;
  // the ideal itself must lean forward, never back toward the player
  const along = hx * _fwd.x + hz * _fwd.z;
  if (along < 0) (hx -= along * _fwd.x), (hz -= along * _fwd.z);
  let m = Math.hypot(hx, hz);
  if (m > maxH) (hx *= maxH / m), (hz *= maxH / m);
  hx = raw.x + (hx - raw.x) * cfg.blendHorizontal;
  hz = raw.z + (hz - raw.z) * cfg.blendHorizontal;
  m = Math.hypot(hx, hz);
  if (m > maxH) (hx *= maxH / m), (hz *= maxH / m);
  return out.set(hx, vy, hz);
}
