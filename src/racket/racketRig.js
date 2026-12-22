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
const HOLD_TIME = 2.0; // s: the racket is kept (drawn, held still) this long without a pose
const EXTRAPOLATE = 0.06; // s: a swing carries on this long into a dropout
const EXTRAP_MIN = 3; // m/s of head speed: below it a dropout just holds
const MAX_JUMP = 1.5; // m of head travel in one frame: a teleport, not a swing
const MAX_HEAD_SPEED = 60; // m/s: faster than any swing: a tracking jump
export const SWITCH = Object.freeze({ tol: 0.06, rel: 0.5, max: 0.3 }); // m, x travel, m (see above)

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
    p.copy(this.p);
    q.copy(this.q);
  }
}

const HEAD_LOCAL = new THREE.Vector3(0, HEAD_CENTER_Y, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _h = new THREE.Vector3();
const _w = new THREE.Vector3();
const _v = new THREE.Vector3();
const _t = new THREE.Vector3();

const makePose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), matrix: new THREE.Matrix4() });
const copyPose = (dst, src) => {
  dst.position.copy(src.position);
  dst.quaternion.copy(src.quaternion);
  dst.matrix.copy(src.matrix);
};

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
  update(gripPoseWorld, dt, emulated = false, rig = null) {
    dt = Math.min(1 / 20, Math.max(1 / 240, dt || 1 / 72));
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
      if (keep) diag.count('track.switchKept');
      else {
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

    if (this.hasPrev) {
      const jump = _t.copy(HEAD_LOCAL).applyQuaternion(this.pose.quaternion).add(this.pose.position).distanceTo(_h);
      if (jump > MAX_JUMP || jump > MAX_HEAD_SPEED * dt) {
        this.hasPrev = false; // teleported, or the tracking jumped: not a swing
        this.jumps++;
      }
    }

    if (this.hasPrev) copyPose(this.prevPose, this.pose);
    this.pose.position.copy(_p);
    this.pose.quaternion.copy(_q);
    this.pose.matrix.compose(_p, _q, ONE);
    if (!this.hasPrev) {
      copyPose(this.prevPose, this.pose);
      this.linearVelocity.set(0, 0, 0);
      this.angularVelocity.set(0, 0, 0);
    } else {
      const S = computeScrew(this.prevPose, this.pose, this._screw);
      screwTwist(S, dt, _w, _v);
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
    return this.pose;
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

  // Velocity of a racket point (world) relative to your body: the world
  // velocity minus the rig's own motion this frame (see the header).
  bodyPointVelocity(pointWorld, out = new THREE.Vector3()) {
    this.pointVelocity(pointWorld, out);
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
