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

const DEG = Math.PI / 180;
const HOLD_TIME = 0.25; // keep the last pose this long when tracking drops
const MAX_JUMP = 1.5; // m of head travel in one frame: a teleport, not a swing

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
  update(gripPoseWorld, dt) {
    dt = Math.min(1 / 20, Math.max(1 / 240, dt || 1 / 72));
    if (!gripPoseWorld) {
      this.linearVelocity.set(0, 0, 0);
      this.angularVelocity.set(0, 0, 0);
      if (!this.hasPose) return this.pose;
      this.lost += dt;
      // Hold still: the sweep sees a motionless racket, then nothing
      copyPose(this.prevPose, this.pose);
      if (this.lost > HOLD_TIME) this.valid = false;
      return this.pose;
    }
    if (this.lost > 0) {
      // Back from a dropout: start fresh rather than sweep across the gap
      this.lost = 0;
      this.hasPrev = false;
      this.filter.reset();
    }

    // Raw racket pose: grip * mount
    _q.multiplyQuaternions(gripPoseWorld.quaternion, this.mountQuaternion);
    _p.copy(this.mountPosition).applyQuaternion(gripPoseWorld.quaternion).add(gripPoseWorld.position);
    // Filter the string-bed centre (where the ball is hit) and the rotation
    _h.copy(HEAD_LOCAL).applyQuaternion(_q).add(_p);
    if (this.useFilter) this.filter.apply(_h, _q, dt);
    _p.copy(HEAD_LOCAL).applyQuaternion(_q).negate().add(_h);

    if (this.hasPrev && _t.copy(HEAD_LOCAL).applyQuaternion(this.pose.quaternion).add(this.pose.position).distanceTo(_h) > MAX_JUMP) {
      this.hasPrev = false; // teleported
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
