// The tracked controller IS the racket handle: this turns the WebXR grip
// pose of the racket hand into the racket pose, every frame.
//
// WebXR grip space: origin at the centroid of the curled fingers (the palm
// centre), -Z along a rod held in the fist toward the thumb, +X out of the
// back of the RIGHT hand (for the left hand +X comes out of the palm).
// Nominal mount:
//   racket +Y (handle -> tip) = grip -Z
//   racket +Z (string normal) = grip +X: the strings lie in the plane of the
//     palm, like an eastern forehand grip: push the palm forward and the
//     strings go forward
//   the palm sits RACKET.gripOriginY (10 cm) up the handle from the butt.
// The forehand face is the palm side: racket -Z for the right hand, +Z for
// the left (forehandSign). Everything else is symmetric, so a left-hander
// gets the mirror of the right-hander's racket.
//
// Trims (player settings), all about the palm centre:
//   rollDeg   turns the racket about its handle; + closes the forehand face
//             (continental -> eastern -> semi-western -> western), mirrored
//             for the left hand so + means the same thing for everyone
//   pitchDeg  tilts the head within the string plane, toward the wrist (+)
//             or the knuckles (-): the angle a racket handle makes across the
//             palm differs from a Quest controller's handle
//   offsetMm  slides the racket through the hand; + = longer (hand nearer
//             the butt), - = choke up
//
// Filtering: a One Euro filter on the string-bed centre and the orientation:
// steady when still, essentially no lag at swing speed. Velocities come from
// consecutive filtered poses as a screw motion (same as the sweep in
// racketPhysics.js), so the racket speed at a contact point is the exact
// derivative of the motion the collision tested. Poses are world space, so
// locomotion is included.
import * as THREE from 'three';
import { RACKET, HEAD_CENTER_Y } from './racketSpec.js';
import { makeScrew, computeScrew, screwTwist } from './racketPhysics.js';
import { diag } from '../game/diag.js';

const DEG = Math.PI / 180;
// Tracking loss (round 5, a real headset's failure modes; docs/dev/reports/easy-mode.md):
// a controller that reports no pose for a moment (behind your back in the
// serve's trophy position, a fast swing out of the cameras' view) keeps its
// racket: for EXTRAPOLATE s a swing carries on as it was going, fading out
// (so a swing that loses tracking at the ball still meets it), then the
// racket holds still where it was; it is only hidden after HOLD_TIME. When
// tracking returns, or the runtime switches between tracked and
// dead-reckoned (emulatedPosition) poses, the next pose starts a fresh
// motion: no sweep across the gap, and no swing speed from the jump.
// Round 5b (docs/dev/reports/easy-mode.md, finding 10): Quest often switches
// between tracked and dead-reckoned poses in the middle of a fast swing, and
// every switch dropped that frame's contact on Assisted, Light and
// Simulation. Now a switch (or a regain after a dropout of at most
// EXTRAPOLATE) keeps the sweep when the new pose is where the motion was
// going: the racket was swinging (EXTRAP_MIN m/s or more) and the new pose
// is within SWITCH.tol + SWITCH.rel x (the head's travel in a frame) of the
// prediction, never more than SWITCH.max off it. A jump of a slow or still
// racket (dead reckoning that drifted) still starts afresh.
//
// Body-relative velocity (round 5b, finding 3): every velocity here is in the
// WORLD (it is what collides on Assisted, Light and Simulation), so it
// includes the rig's own motion: the stick, Auto-move's carry, a smooth turn.
// update()'s `rig` ({vx, vz, w, ox, oz}: the rig's translation velocity and
// yaw rate about the vertical through (ox, oz), over this frame, from
// HumanShell) lets bodyPointVelocity() take it out: the racket's motion
// relative to your body (your real steps in the room stay in it). Easy's
// swing test and its direction, and Auto-move's hold for a swing, use that.
//
// Round 8 (docs/dev/reports/vr.md, "Round 8: real-device hardening"):
//   - a slow frame: the game steps at most GAME.maxDt (1/30 s) while the hand
//     moved for the whole frame (40-50 ms on a hitch): the racket's velocity
//     divided that by the clamped step and read 20-50 % fast. update()'s
//     frameDt (the real time between the frames, XRInput) takes the hand's own
//     part of the motion (the screw minus the rig's) over the real interval;
//     the rig's part stays over the step (HumanShell moved it by the step).
//     The swept geometry is unchanged. diag 'racket.slowFrames';
//   - a tracking switch the sweep keeps (above): the jump is kept as GEOMETRY
//     only; the velocity of that frame (what a contact in it would hit with)
//     is the last tracked frame's, carried to the new pose, not the jump's
//     (at 72 Hz a 0.23 m jump read as up to 17 m/s);
//   - a pose with a NaN or infinity in it is no pose (null), and a filter
//     whose state stops being finite starts again (one NaN grip pose kept the
//     racket hidden for good, and a hit then put NaN into the ball).
//
// The velocity at the contact (contactVelocity): one frame's screw is the swing's average over that frame, a fast
// one turns up to 30 degrees in it, and shoulder, forearm and wrist do not turn as one screw: at a contact near the
// frame's end the direction was 6 to 8 degrees off at 25 to 35 m/s. The screws of this frame and the one before (each
// the motion at its frame's middle) give the change over a frame: the velocity at the contact's own moment.
//
// A slow swing (fourth round): a controller's few mm and tenths of a degree of jitter are a small part of a fast
// swing's travel in a frame, but at 5-8 m/s they turned the contact's direction by 7-8 degrees (p95). Under
// SLOW_FIT.full m/s the contact's velocity is a straight line fitted over the last SLOW_FIT.n frames (at most `span` s), back to the frame's
// own above SLOW_FIT.none. It is fitted in the racket's own frame, where a swing along an arc is a constant, so the
// longer window does not lag behind the turn; the change over the window (a swing still gaining speed) counts by
// how far it stands out of the jitter (`trend` m/s).
const HOLD_TIME = 2.0; // s: the racket is kept (drawn, held still) this long without a pose
const EXTRAPOLATE = 0.06; // s: a swing carries on this long into a dropout
const EXTRAP_MIN = 3; // m/s of head speed: below it a dropout just holds
const MAX_JUMP = 1.5; // m of head travel in one frame: a teleport, not a swing
const MAX_HEAD_SPEED = 60; // m/s: faster than any swing: a tracking jump
export const SWITCH = Object.freeze({ tol: 0.06, rel: 0.5, max: 0.3 }); // m, x travel, m (see above)

// contactVelocity: from this head speed (m/s) on, fully from the second (tremor is not a swing's change); the change it
// adds is at most `max` x the velocity
export const CONTACT_V = Object.freeze({ from: 5, full: 12, max: 0.35 });

export const SLOW_FIT = Object.freeze({ n: 5, least: 3, span: 0.075, full: 8, none: 11, trend: 0.25 });
const FIT_ROW = 7; // the ring's row: the hand's own spin and velocity (of the racket's origin) in the racket's frame, and the frame's length (s)

const handSign = (hand) => (hand === 'left' ? 1 : -1);

// Racket orientation and origin in grip space for a hand and trims.
export function mountPose(hand = 'right', trims = {}, outPos = new THREE.Vector3(), outQuat = new THREE.Quaternion()) {
  const { rollDeg = 0, pitchDeg = 0, offsetMm = 0 } = trims || {};
  // Nominal basis: racket X = -grip Y, Y = -grip Z, Z = +grip X
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(1, 0, 0),
  );
  const qBasis = new THREE.Quaternion().setFromRotationMatrix(basis);
  // Trims in the racket frame: roll about the handle (Y), then pitch in the
  // string plane (about Z). Positive roll for the right hand turns the face
  // so the palm-side (-Z) face points more toward the ground on a forehand.
  const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), handSign(hand) * rollDeg * DEG);
  const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pitchDeg * DEG);
  outQuat.copy(qBasis).multiply(qPitch).multiply(qRoll);
  const gripY = THREE.MathUtils.clamp(RACKET.gripOriginY - offsetMm / 1000, 0.02, 0.19);
  // The palm (grip origin) is the racket point (0, gripY, 0)
  outPos.set(0, -gripY, 0).applyQuaternion(outQuat);
  return { position: outPos, quaternion: outQuat };
}

// The racket's pose in grip space: racketWorld = gripWorld * mountMatrix.
export function mountMatrix(hand = 'right', trims = {}) {
  const { position, quaternion } = mountPose(hand, trims);
  return new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1));
}

// Inverse mapping: the grip pose (world) that holds the racket at
// racketMatrix. For tests, scripted swings and demo players.
export function gripPoseForRacket(racketMatrix, hand = 'right', trims = {}) {
  const m = racketMatrix.clone().multiply(mountMatrix(hand, trims).invert());
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  m.decompose(position, quaternion, new THREE.Vector3());
  return { position, quaternion };
}

// Which racket face is the forehand (palm) face: -1 -> -Z, +1 -> +Z.
export const forehandSign = (hand) => handSign(hand);

// One Euro filter (Casiez et al. 2012) for a point + rotation.
class PoseFilter {
  constructor({ minCutoff = 2, beta = 60, betaRot = 14, dCutoff = 8 } = {}) {
    Object.assign(this, { minCutoff, beta, betaRot, dCutoff });
    this.p = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.reset();
  }
  reset() {
    this.has = false;
    this.speed = 0;
    this.angSpeed = 0;
  }
  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  // Filters p, q in place.
  apply(p, q, dt) {
    if (this.has && !finitePose(this.p, this.q)) this.reset(); // (round 8: never stuck on a NaN)
    if (!this.has) {
      this.p.copy(p);
      this.q.copy(q);
      this.has = true;
      return;
    }
    const aD = PoseFilter.alpha(this.dCutoff, dt);
    this.speed += aD * (p.distanceTo(this.p) / dt - this.speed);
    const dot = Math.min(1, Math.abs(this.q.dot(q)));
    this.angSpeed += aD * ((2 * Math.acos(dot)) / dt - this.angSpeed);
    // Drive the cutoff by the larger of the smoothed and the raw speed, so the
    // filter opens on the first frame of a swing instead of a few frames in.
    const sp = Math.max(this.speed, p.distanceTo(this.p) / dt);
    const sa = Math.max(this.angSpeed, (2 * Math.acos(dot)) / dt);
    this.p.lerp(p, PoseFilter.alpha(this.minCutoff + this.beta * sp, dt));
    this.q.slerp(q, PoseFilter.alpha(this.minCutoff + this.betaRot * sa, dt));
    if (!finitePose(this.p, this.q) || !Number.isFinite(this.speed + this.angSpeed)) {
      // (round 8) a state that is not a number any more: start again from this pose
      this.reset();
      this.p.copy(p);
      this.q.copy(q);
      this.has = true;
      return;
    }
    p.copy(this.p);
    q.copy(this.q);
  }
}

// (round 8) Every component a number?
export const finitePose = (p, q) => Number.isFinite(p.x + p.y + p.z + q.x + q.y + q.z + q.w);

const HEAD_LOCAL = new THREE.Vector3(0, HEAD_CENTER_Y, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _h = new THREE.Vector3();
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _t = new THREE.Vector3();
const _iq = new THREE.Quaternion();

const makePose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), matrix: new THREE.Matrix4() });
const copyPose = (dst, src) => {
  dst.position.copy(src.position);
  dst.quaternion.copy(src.quaternion);
  dst.matrix.copy(src.matrix);
};

// (round 8 integration) a frame this long (s, real time) is a jump for the racket's velocity
export const LONG_FRAME = 0.25;

export class RacketRig {
  constructor({ hand = 'right', trims = {}, filter = true } = {}) {
    this.useFilter = filter;
    this.filter = new PoseFilter();
    this.pose = makePose();
    this.prevPose = makePose();
    this.linearVelocity = new THREE.Vector3(); // of the racket origin (butt) at the current pose
    this.angularVelocity = new THREE.Vector3();
    this.mountPosition = new THREE.Vector3();
    this.mountQuaternion = new THREE.Quaternion();
    this._screw = makeScrew();
    // the rig's motion this frame (see the header): velocity, yaw rate, its axis
    this._rvx = 0;
    this._rvz = 0;
    this._rw = 0;
    this._rox = 0;
    this._roz = 0;
    this._pred = new THREE.Vector3();
    // (round 8) the last tracked frame's velocity (a kept tracking switch's contact velocity) and its origin
    this._keptV = new THREE.Vector3();
    this._keptW = new THREE.Vector3();
    this._keptO = new THREE.Vector3();
    this._hasKept = false;
    this.switchFrame = false; // this frame's velocity is the carried one (a kept switch)
    // the frame before's velocity, for contactVelocity (_hasTwo: this frame and it are one tracked motion)
    this._befV = new THREE.Vector3();
    this._befW = new THREE.Vector3();
    this._befO = new THREE.Vector3();
    this._hasTwo = false;
    this._frame = 1 / 72; // s: this frame ...
    this._frameWas = 1 / 72; // ... and the one before
    this._ring = new Float64Array(SLOW_FIT.n * FIT_ROW); // (the slow swing's fit: the last frames, newest at _ringAt)
    this._ringN = 0;
    this._ringAt = 0;
    this.hand = hand;
    this.trims = { rollDeg: 0, pitchDeg: 0, offsetMm: 0, ...trims };
    this._remount();
    this.reset();
  }

  reset() {
    this.valid = false;
    this.hasPose = false;
    this.hasPrev = false;
    this.lost = 0; // seconds without tracking
    this.tracking = false; // a pose came this frame (else held / carried on)
    this.emulated = false; // the last pose was dead-reckoned (XRPose.emulatedPosition)
    this.jumps = 0; // discontinuities seen (regains, tracked <-> emulated switches, jumps)
    this._carry = 0; // head speed the dropout carries on with
    this._hasKept = false;
    this._hasTwo = false;
    this._ringN = 0;
    this.switchFrame = false;
    this.linearVelocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.filter.reset();
  }

  setHand(hand) {
    if (hand === this.hand) return;
    this.hand = hand;
    this._remount();
    this.reset();
  }

  setTrims(trims = {}) {
    this.trims = { ...this.trims, ...trims };
    this._remount();
  }

  _remount() {
    mountPose(this.hand, this.trims, this.mountPosition, this.mountQuaternion);
    this.forehandSign = forehandSign(this.hand);
  }

  get mount() {
    return new THREE.Matrix4().compose(this.mountPosition, this.mountQuaternion, ONE);
  }

  // gripPoseWorld: { position, quaternion } of the WebXR grip space in WORLD
  // coordinates, or null when the controller isn't tracked this frame.
  // emulated: the pose is the runtime's dead reckoning (emulatedPosition).
  // rig: the rig's motion this frame ({vx, vz, w, ox, oz}, see the header), or null.
  // frameDt (round 8): the real time since the last frame (s; default dt),
  // when the game's step was clamped shorter (see the header).
  update(gripPoseWorld, dt, emulated = false, rig = null, frameDt = dt) {
    dt = Math.min(1 / 20, Math.max(1 / 240, dt || 1 / 72));
    this._frameWas = this._frame;
    this._frame = frameDt > dt * 1.1 && frameDt < LONG_FRAME ? frameDt : dt;
    this.switchFrame = false;
    this._hasTwo = false;
    // (round 8) a pose that is not a number is no pose
    if (gripPoseWorld && !finitePose(gripPoseWorld.position, gripPoseWorld.quaternion)) {
      diag.count('track.nonFinite');
      gripPoseWorld = null;
    }
    if (rig) {
      this._rvx = rig.vx;
      this._rvz = rig.vz;
      this._rw = rig.w;
      this._rox = rig.ox;
      this._roz = rig.oz;
    } else this._rvx = this._rvz = this._rw = 0;
    if (emulated && gripPoseWorld) diag.count('track.emulatedFrames');
    if (!gripPoseWorld) {
      this.tracking = false;
      if (!this.hasPose) {
        this.linearVelocity.set(0, 0, 0);
        this.angularVelocity.set(0, 0, 0);
        return this.pose;
      }
      if (this.lost === 0) this._carry = this.hasPrev ? this.headSpeed : 0;
      this.lost += dt;
      if (this._carry >= EXTRAP_MIN && this.lost <= EXTRAPOLATE) {
        // a swing carries on as it was going, fading out (see the header)
        const k = 1 - this.lost / EXTRAPOLATE;
        copyPose(this.prevPose, this.pose);
        this.linearVelocity.multiplyScalar(k);
        this.angularVelocity.multiplyScalar(k);
        const w = this.angularVelocity.length();
        if (w > 1e-9) _q.setFromAxisAngle(_t.copy(this.angularVelocity).divideScalar(w), w * dt).multiply(this.pose.quaternion);
        else _q.copy(this.pose.quaternion);
        this.pose.position.addScaledVector(this.linearVelocity, dt);
        this.pose.quaternion.copy(_q);
        this.pose.matrix.compose(this.pose.position, this.pose.quaternion, ONE);
        return this.pose;
      }
      // then it holds still where it was: the sweep sees a motionless racket
      this.linearVelocity.set(0, 0, 0);
      this.angularVelocity.set(0, 0, 0);
      copyPose(this.prevPose, this.pose);
      if (this.lost > HOLD_TIME) this.valid = false;
      return this.pose;
    }
    this.tracking = true;

    // Raw racket pose: grip * mount
    _q.multiplyQuaternions(gripPoseWorld.quaternion, this.mountQuaternion);
    _p.copy(this.mountPosition).applyQuaternion(gripPoseWorld.quaternion).add(gripPoseWorld.position);
    _h.copy(HEAD_LOCAL).applyQuaternion(_q).add(_p);
    if (this.lost > 0 || (this.hasPose && !!emulated !== this.emulated)) {
      // Back from a dropout, or the runtime switched between tracked and
      // dead-reckoned poses (its estimate jumps): keep the sweep when the
      // new pose is where the swing was going (see the header), else start
      // fresh rather than sweep across the gap or read the jump as a swing
      const keep = this.hasPrev && this.lost <= EXTRAPOLATE + 1e-9 && this._plausible(_h, dt);
      if (keep && this._hasKept) {
        diag.count('track.switchKept');
        this.switchFrame = true; // (round 8) this frame's velocity: the last tracked one, carried (below)
      } else if (keep) {
        // (round 8 integration) kept, but the frame before was itself a regain: no velocity to carry;
        // this frame adds none (the jump is not a swing), the geometry goes on from here
        diag.count('track.switchKept');
        this.hasPrev = false;
      } else {
        this.hasPrev = false;
        this.filter.reset();
        this.jumps++;
        diag.count('track.regains');
      }
      this.lost = 0;
    }
    this.emulated = !!emulated;

    // Filter the string-bed centre (where the ball is hit) and the rotation
    if (this.useFilter) this.filter.apply(_h, _q, dt);
    _p.copy(HEAD_LOCAL).applyQuaternion(_q).negate().add(_h);

    if (this.hasPrev && frameDt >= LONG_FRAME) {
      // (round 8 integration) a long frame (a hitch, the system's own pause): a jump, not a swing
      this.hasPrev = false;
      this.jumps++;
      diag.count('racket.longFrames');
    }
    if (this.hasPrev) {
      const jump = _t.copy(HEAD_LOCAL).applyQuaternion(this.pose.quaternion).add(this.pose.position).distanceTo(_h);
      if (jump > MAX_JUMP || jump > MAX_HEAD_SPEED * dt) {
        this.hasPrev = false; // teleported, or the tracking jumped: not a swing
        this.jumps++;
      }
    }

    const hadPrev = this.hasPrev;
    if (!hadPrev) this.switchFrame = false;
    if (this.hasPrev) copyPose(this.prevPose, this.pose);
    this.pose.position.copy(_p);
    this.pose.quaternion.copy(_q);
    this.pose.matrix.compose(_p, _q, ONE);
    if (!this.hasPrev) {
      copyPose(this.prevPose, this.pose);
      this.linearVelocity.set(0, 0, 0);
      this.angularVelocity.set(0, 0, 0);
    } else if (this.switchFrame) {
      // (round 8) a kept tracking switch: the geometry jumped, the swing did not; the last
      // tracked frame's velocity field, carried to the new origin (v(p) = w x (p - o) + v_o)
      _t.subVectors(this.pose.position, this._keptO);
      this.linearVelocity.crossVectors(this._keptW, _t).add(this._keptV);
      this.angularVelocity.copy(this._keptW);
    } else {
      const S = computeScrew(this.prevPose, this.pose, this._screw);
      screwTwist(S, dt, _w, _v);
      // (round 8) a clamped step: the hand's own motion over the real frame time (see the header)
      if (frameDt > dt * 1.1 && frameDt < LONG_FRAME) this._unclamp(dt, frameDt); // (a clamped step, not the frames' jitter)
      // Light smoothing only when slow (hand tremor); none during a swing.
      // The previous twist is carried to the new origin before blending.
      _t.copy(HEAD_LOCAL).applyQuaternion(_q);
      const headSpeed = _h.crossVectors(_w, _t).add(_v).length();
      const k = Math.min(1, 0.45 + headSpeed / 2.5);
      if (k < 1) {
        _t.subVectors(this.pose.position, this.prevPose.position);
        const vPrevHere = _h.crossVectors(this.angularVelocity, _t).add(this.linearVelocity);
        this.linearVelocity.lerpVectors(vPrevHere, _v, k);
        this.angularVelocity.lerp(_w, k);
      } else {
        this.linearVelocity.copy(_v);
        this.angularVelocity.copy(_w);
      }
    }
    this.hasPose = true;
    this.hasPrev = true;
    this.valid = true;
    if (!this.switchFrame) {
      // (_kept*: still the frame before's here)
      this._befV.copy(this._keptV);
      this._befW.copy(this._keptW);
      this._befO.copy(this._keptO);
      this._hasTwo = hadPrev && this._hasKept;
      // (round 8) this tracked frame's velocity, for a switch that comes next
      this._keptV.copy(this.linearVelocity);
      this._keptW.copy(this.angularVelocity);
      this._keptO.copy(this.pose.position);
      this._hasKept = hadPrev;
    }
    if (!hadPrev) this._ringN = 0;
    else if (!this.switchFrame) this._remember();
    return this.pose;
  }

  // This frame's row of the slow swing's fit: the frame's own motion (_w, _v: unsmoothed) less the rig's.
  _remember() {
    const at = (this._ringAt + 1) % SLOW_FIT.n;
    this._ringAt = at;
    if (this._ringN < SLOW_FIT.n) this._ringN++;
    const o = this.pose.position;
    const G = this._ring;
    const i = at * FIT_ROW;
    _iq.copy(this.pose.quaternion).conjugate();
    _t.set(_w.x, _w.y - this._rw, _w.z).applyQuaternion(_iq);
    G[i] = _t.x;
    G[i + 1] = _t.y;
    G[i + 2] = _t.z;
    _t.set(_v.x - (this._rvx + this._rw * (o.z - this._roz)), _v.y, _v.z - (this._rvz - this._rw * (o.x - this._rox))).applyQuaternion(_iq);
    G[i + 3] = _t.x;
    G[i + 4] = _t.y;
    G[i + 5] = _t.z;
    G[i + 6] = this._frame;
  }

  // The slow swing's velocity at a contact (see the header): out holds the frame's own and is moved toward the
  // fit's by its speed v.
  _slowFit(pointWorld, tau, v, out) {
    let n = this._ringN;
    const G = this._ring;
    for (let k = 0, s = 0; k < n; k++) if ((s += G[((this._ringAt - k + SLOW_FIT.n) % SLOW_FIT.n) * FIT_ROW + 6]) > SLOW_FIT.span) n = k; // (slow frames: fewer of them)
    if (n < SLOW_FIT.least || !(v < SLOW_FIT.none)) return out;
    const left = (1 - tau) * this._frame; // s from the contact to the frame's end
    // the racket's own point that met the ball, in its frame
    _h.copy(out).multiplyScalar(left).add(pointWorld).sub(this.pose.position).applyQuaternion(_iq.copy(this.pose.quaternion).conjugate());
    let mt = 0, mx = 0, my = 0, mz = 0;
    let t = left; // (time before the contact is negative: from the newest frame's middle back)
    for (let k = 0; k < n; k++) {
      const i = ((this._ringAt - k + SLOW_FIT.n) % SLOW_FIT.n) * FIT_ROW;
      t -= G[i + 6] * 0.5;
      mt += t;
      mx += G[i + 1] * _h.z - G[i + 2] * _h.y + G[i + 3];
      my += G[i + 2] * _h.x - G[i] * _h.z + G[i + 4];
      mz += G[i] * _h.y - G[i + 1] * _h.x + G[i + 5];
      t -= G[i + 6] * 0.5;
    }
    mt /= n;
    mx /= n;
    my /= n;
    mz /= n;
    let tt = 0, bx = 0, by = 0, bz = 0;
    t = left;
    for (let k = 0; k < n; k++) {
      const i = ((this._ringAt - k + SLOW_FIT.n) % SLOW_FIT.n) * FIT_ROW;
      t -= G[i + 6] * 0.5;
      const d = t - mt;
      tt += d * d;
      bx += d * (G[i + 1] * _h.z - G[i + 2] * _h.y + G[i + 3]);
      by += d * (G[i + 2] * _h.x - G[i] * _h.z + G[i + 4]);
      bz += d * (G[i] * _h.y - G[i + 1] * _h.x + G[i + 5]);
      t -= G[i + 6] * 0.5;
    }
    // the change from the window's middle to the contact, as far as it is more than jitter
    const e = -mt / tt;
    bx *= e;
    by *= e;
    bz *= e;
    const b2 = bx * bx + by * by + bz * bz;
    const f = b2 / (b2 + SLOW_FIT.trend * SLOW_FIT.trend);
    _h.set(mx + bx * f, my + by * f, mz + bz * f).applyQuaternion(this.pose.quaternion);
    // the racket turned on from the contact to the frame's end: back by that
    const wx = this.angularVelocity.x * left;
    const wy = (this.angularVelocity.y - this._rw) * left;
    const wz = this.angularVelocity.z * left;
    const s0 = Math.sqrt(_h.x * _h.x + _h.y * _h.y + _h.z * _h.z);
    const x = _h.x - (wy * _h.z - wz * _h.y);
    const y = _h.y - (wz * _h.x - wx * _h.z);
    const z = _h.z - (wx * _h.y - wy * _h.x);
    const q = s0 > 0 ? s0 / Math.sqrt(x * x + y * y + z * z) : 0;
    const g = Math.min(1, (SLOW_FIT.none - v) / (SLOW_FIT.none - SLOW_FIT.full));
    // (and the rig's own motion back in)
    out.x += (x * q + this._rvx + this._rw * (pointWorld.z - this._roz) - out.x) * g;
    out.y += (y * q - out.y) * g;
    out.z += (z * q + this._rvz - this._rw * (pointWorld.x - this._rox) - out.z) * g;
    return out;
  }

  // (round 8) The screw's twist (_w, _v: the world motion over the game's
  // step dt) with the hand's own part rescaled to the real frame time: the
  // rig's part (its velocity and yaw rate, about its axis) moved over dt, the
  // rest over frameDt. In place on _w, _v.
  _unclamp(dt, frameDt) {
    const k = dt / frameDt;
    diag.count('racket.slowFrames');
    // the rig's own velocity field at the racket origin: (vx, 0, vz) + (0, w, 0) x (o - axis)
    const o = this.pose.position;
    const rvx = this._rvx + this._rw * (o.z - this._roz);
    const rvz = this._rvz - this._rw * (o.x - this._rox);
    _v.x = rvx + (_v.x - rvx) * k;
    _v.y *= k;
    _v.z = rvz + (_v.z - rvz) * k;
    _w.x *= k;
    _w.y = this._rw + (_w.y - this._rw) * k;
    _w.z *= k;
  }

  // Is the raw head centre `h` where the racket's last motion was taking it
  // (a tracking switch mid-swing, see the header)?
  _plausible(h, dt) {
    const c = this.headCenter(this._pred);
    const v = this.pointVelocity(c, _v);
    const speed = v.length();
    if (speed < EXTRAP_MIN) return false; // a racket that was not swinging starts afresh (a jump is not a swing)
    const travel = speed * dt;
    c.addScaledVector(v, dt);
    const err = c.distanceTo(h);
    return err < SWITCH.max && err < SWITCH.tol + SWITCH.rel * travel;
  }

  // Velocity (world) of a racket point (world) at fraction tau of this frame, a contact's (see the header). out may
  // not be pointWorld.
  contactVelocity(pointWorld, tau, out = new THREE.Vector3()) {
    this.pointVelocity(pointWorld, out);
    if (!this._hasTwo || !(tau >= 0 && tau <= 1)) return out;
    const v = Math.sqrt(out.x * out.x + out.y * out.y + out.z * out.z);
    if (v <= CONTACT_V.from) return this._slowFit(pointWorld, tau, v, out);
    // the frame before's velocity field there
    _t.subVectors(pointWorld, this._befO);
    _h.crossVectors(this._befW, _t).add(this._befV);
    const x = out.x - _h.x;
    const y = out.y - _h.y;
    const z = out.z - _h.z;
    // (the change is over half of each of the two frames)
    let k = (((tau - 0.5) * 2 * this._frame) / (this._frame + this._frameWas)) * Math.min(1, (v - CONTACT_V.from) / (CONTACT_V.full - CONTACT_V.from));
    const add = Math.abs(k) * Math.sqrt(x * x + y * y + z * z);
    if (add > CONTACT_V.max * v) k *= (CONTACT_V.max * v) / add;
    out.x += x * k;
    out.y += y * k;
    out.z += z * k;
    return this._slowFit(pointWorld, tau, v, out);
  }

  // ... relative to your body
  bodyContactVelocity(pointWorld, tau, out = new THREE.Vector3()) {
    this.contactVelocity(pointWorld, tau, out);
    return this._offRig(pointWorld, out);
  }

  // Velocity of a racket point (world) relative to your body: the world
  // velocity minus the rig's own motion this frame (see the header).
  bodyPointVelocity(pointWorld, out = new THREE.Vector3()) {
    this.pointVelocity(pointWorld, out);
    return this._offRig(pointWorld, out);
  }

  _offRig(pointWorld, out) {
    out.x -= this._rvx + this._rw * (pointWorld.z - this._roz);
    out.z -= this._rvz - this._rw * (pointWorld.x - this._rox);
    return out;
  }

  // The string-bed centre's velocity relative to your body (into out).
  bodyHeadVelocity(out) {
    this.headCenter(_w);
    return this.bodyPointVelocity(_w, out);
  }

  // Velocity (world) of a racket point (world). Exact for any point of the
  // racket at any instant of the last frame's motion. originOverride is
  // accepted for API compatibility: the rigid-body velocity field doesn't
  // depend on which origin you measure from, so it's not needed.
  pointVelocity(pointWorld, out = new THREE.Vector3(), originOverride = null) {
    void originOverride;
    _t.subVectors(pointWorld, this.pose.position);
    return out.crossVectors(this.angularVelocity, _t).add(this.linearVelocity);
  }

  // World position of the string-bed centre.
  headCenter(out = new THREE.Vector3()) {
    return out.copy(HEAD_LOCAL).applyMatrix4(this.pose.matrix);
  }

  get headSpeed() {
    this.headCenter(_h);
    return this.pointVelocity(_h, _v).length();
  }
}

// Round 8: the racket's speed at your contacts, per Play style (and serves
// apart), for the session report: what the owner's first sessions say about
// swingScale (unchanged here). add() keeps up to `cap` values a key (no
// allocation after a key's first use); text() is "median / p90 m/s (n)".
export class ContactSpeedLog {
  constructor(cap = 400) {
    this.cap = cap;
    this.keys = new Map(); // key -> {v: Float32Array, n}
    this._sorted = new Float32Array(cap);
  }

  reset() {
    for (const k of this.keys.values()) k.n = 0;
  }

  add(key, speed) {
    if (!Number.isFinite(speed) || speed < 0) return;
    let k = this.keys.get(key);
    if (!k) {
      k = { v: new Float32Array(this.cap), n: 0 };
      this.keys.set(key, k);
    }
    k.v[k.n % this.cap] = speed;
    k.n++;
  }

  // {n, median, p90} of a key (sorts a copy: not per frame)
  summary(key) {
    const k = this.keys.get(key);
    const n = k ? Math.min(k.n, this.cap) : 0;
    if (!n) return { n: 0, median: 0, p90: 0 };
    const s = this._sorted.subarray(0, n);
    s.set(k.v.subarray(0, n));
    s.sort();
    const at = (q) => s[Math.min(n - 1, Math.max(0, Math.round(q * (n - 1))))];
    return { n: k.n, median: at(0.5), p90: at(0.9) };
  }

  text(key) {
    const r = this.summary(key);
    return r.n ? `${r.median.toFixed(1)} / ${r.p90.toFixed(1)} m/s (${r.n})` : '';
  }
}
