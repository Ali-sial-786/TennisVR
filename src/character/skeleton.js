// The player's skeleton: proportions for a 1.85 m athlete, the blendable pose
// every animation layer writes (PoseParams), and the solver that turns a pose
// into bone transforms (forward kinematics for the trunk, analytic two-bone IK
// for both arms and both legs, racket attached to the hitting hand).
//
// "Body space" is the frame all animation is authored in: origin on the ground
// between the feet (PlayerPose.position), +y up, +z where the body faces
// (PlayerPose.yaw) and +x toward the HITTING-arm side. A right-hander is the
// mirror image of a left-hander in this frame, so every clip is authored once.
// Pure maths, no DOM.
import * as THREE from 'three';
import { BODY } from './strokeSpec.js';
import { RACKET } from '../racket/racketSpec.js';
import { solveTwoBone, quatFromYZ, quatYPR, clamp } from './ik.js';

const H = BODY.height / 1.85; // everything below is for 1.85 m, scaled to BODY.height

export const DIM = Object.freeze({
  ankleHeight: 0.085 * H,
  shin: 0.445 * H,
  thigh: 0.445 * H,
  hipOffset: Object.freeze([0.095 * H, -0.02 * H, 0.012 * H]), // hip joint from the pelvis origin
  pelvisHeight: 0.995 * H, // pelvis origin when standing straight
  pelvisToSpine: 0.12 * H,
  spineToChest: 0.2 * H,
  chestToNeck: Object.freeze([0, 0.232 * H, -0.03 * H]),
  neckToHead: Object.freeze([0, 0.1 * H, 0.025 * H]),
  shoulder: Object.freeze([0.184 * H, 0.208 * H, -0.02 * H]), // shoulder joint from the chest origin
  upperArm: 0.305 * H,
  forearm: 0.27 * H,
  // point on the racket axis inside the closed fist, in the hand frame
  palm: Object.freeze([0, 0.082 * H, 0.024 * H]),
  // centre of a ball cupped in the open off hand, in the hand frame
  ballInHand: Object.freeze([0, 0.075 * H, 0.05 * H]),
  footBall: 0.145 * H, // ankle to the ball of the foot, along the foot
  heel: 0.065 * H,
});

export const RACKET_GRIP_Y = RACKET?.gripOriginY ?? 0.1;
export const RACKET_HEAD_Y = RACKET?.head?.centerY ?? 0.5105;

export const BONE = Object.freeze({
  pelvis: 0,
  spine: 1,
  chest: 2,
  neck: 3,
  head: 4,
  upperArmHit: 5,
  forearmHit: 6,
  handHit: 7,
  upperArmOff: 8,
  forearmOff: 9,
  handOff: 10,
  thighHit: 11,
  shinHit: 12,
  footHit: 13,
  thighOff: 14,
  shinOff: 15,
  footOff: 16,
});
export const BONE_COUNT = 17;

// Everything one animation layer decides. Layers are blended field by field.
export class PoseParams {
  constructor() {
    this.pelvis = new THREE.Vector3(0, DIM.pelvisHeight - 0.05, 0);
    this.pelvisYaw = 0;
    this.pelvisPitch = 0;
    this.pelvisBend = 0;
    this.spineYaw = 0;
    this.spinePitch = 0;
    this.spineBend = 0;
    this.chestYaw = 0;
    this.chestPitch = 0;
    this.chestBend = 0;
    this.headPitch = 0; // added to the look-at (dejected head drop, serve look-up)
    this.lookWeight = 1;
    this.girdleHit = new THREE.Vector3(); // shoulder joint offsets, chest space
    this.girdleOff = new THREE.Vector3();
    // hitting hand: racket grip point and racket orientation, body space
    this.racketPos = new THREE.Vector3(0.15, 1.0, 0.35);
    this.racketQuat = new THREE.Quaternion();
    this.gripQuat = new THREE.Quaternion(); // racket orientation in the hit-hand frame
    this.hitPole = new THREE.Vector3(0.3, -1, -0.4); // elbow direction hint, body space
    // off hand: free target (ball point + orientation) or on the racket
    this.offOnRacket = 1;
    this.offGripY = 0.32;
    this.offGripQuat = new THREE.Quaternion(); // racket orientation in the off-hand frame
    this.offHandPos = new THREE.Vector3(-0.2, 1.0, 0.3);
    this.offHandQuat = new THREE.Quaternion();
    this.offPole = new THREE.Vector3(-0.3, -1, -0.4);
  }

  copy(p) {
    this.pelvis.copy(p.pelvis);
    this.pelvisYaw = p.pelvisYaw;
    this.pelvisPitch = p.pelvisPitch;
    this.pelvisBend = p.pelvisBend;
    this.spineYaw = p.spineYaw;
    this.spinePitch = p.spinePitch;
    this.spineBend = p.spineBend;
    this.chestYaw = p.chestYaw;
    this.chestPitch = p.chestPitch;
    this.chestBend = p.chestBend;
    this.headPitch = p.headPitch;
    this.lookWeight = p.lookWeight;
    this.girdleHit.copy(p.girdleHit);
    this.girdleOff.copy(p.girdleOff);
    this.racketPos.copy(p.racketPos);
    this.racketQuat.copy(p.racketQuat);
    this.gripQuat.copy(p.gripQuat);
    this.hitPole.copy(p.hitPole);
    this.offOnRacket = p.offOnRacket;
    this.offGripY = p.offGripY;
    this.offGripQuat.copy(p.offGripQuat);
    this.offHandPos.copy(p.offHandPos);
    this.offHandQuat.copy(p.offHandQuat);
    this.offPole.copy(p.offPole);
    return this;
  }

  // this = lerp(this, p, t)
  blend(p, t) {
    if (t <= 0) return this;
    if (t >= 1) return this.copy(p);
    const L = (a, b) => a + (b - a) * t;
    this.pelvis.lerp(p.pelvis, t);
    this.pelvisYaw = L(this.pelvisYaw, p.pelvisYaw);
    this.pelvisPitch = L(this.pelvisPitch, p.pelvisPitch);
    this.pelvisBend = L(this.pelvisBend, p.pelvisBend);
    this.spineYaw = L(this.spineYaw, p.spineYaw);
    this.spinePitch = L(this.spinePitch, p.spinePitch);
    this.spineBend = L(this.spineBend, p.spineBend);
    this.chestYaw = L(this.chestYaw, p.chestYaw);
    this.chestPitch = L(this.chestPitch, p.chestPitch);
    this.chestBend = L(this.chestBend, p.chestBend);
    this.headPitch = L(this.headPitch, p.headPitch);
    this.lookWeight = L(this.lookWeight, p.lookWeight);
    this.girdleHit.lerp(p.girdleHit, t);
    this.girdleOff.lerp(p.girdleOff, t);
    this.racketPos.lerp(p.racketPos, t);
    this.racketQuat.slerp(p.racketQuat, t);
    this.gripQuat.slerp(p.gripQuat, t);
    this.hitPole.lerp(p.hitPole, t);
    this.offOnRacket = L(this.offOnRacket, p.offOnRacket);
    this.offGripY = L(this.offGripY, p.offGripY);
    this.offGripQuat.slerp(p.offGripQuat, t);
    this.offHandPos.lerp(p.offHandPos, t);
    this.offHandQuat.slerp(p.offHandQuat, t);
    this.offPole.lerp(p.offPole, t);
    return this;
  }
}

// Feet as the stepping system hands them to the solver (body space).
export class FootState {
  constructor(side) {
    this.side = side; // +1 hitting side, -1 off side
    this.ball = new THREE.Vector3(side * 0.16, 0, 0.1); // ball of the foot (ground contact)
    this.dir = new THREE.Vector3(0, 0, 1); // horizontal toe direction
    this.pitch = 0; // + lifts the heel (toes down relative to the ankle)
  }
}

const _hip = new THREE.Vector3();
const _ank = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _pole = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _end = new THREE.Vector3();
const _zh = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);

// Chest frame (origin + orientation, body space) for a pose, without the leg
// clamp. Layers use it to place chest-relative keys (racket held in front...).
const _tq = new THREE.Quaternion();
const _tq2 = new THREE.Quaternion();
const _tv = new THREE.Vector3();
export function chestFrame(p, outPos, outQuat) {
  quatYPR(p.pelvisYaw, p.pelvisPitch, p.pelvisBend, _tq);
  _tv.set(0, DIM.pelvisToSpine, 0).applyQuaternion(_tq);
  outPos.copy(p.pelvis).add(_tv);
  quatYPR(p.spineYaw, p.spinePitch, p.spineBend, _tq2);
  _tq.multiply(_tq2);
  _tv.set(0, DIM.spineToChest, 0).applyQuaternion(_tq);
  outPos.add(_tv);
  quatYPR(p.chestYaw, p.chestPitch, p.chestBend, _tq2);
  return outQuat.copy(_tq).multiply(_tq2);
}

// Shoulder joint (body space) for a pose; side +1 hitting, -1 off.
const _tq3 = new THREE.Quaternion();
export function shoulderOf(p, side, out) {
  const g = side > 0 ? p.girdleHit : p.girdleOff;
  chestFrame(p, out, _tq3);
  _tv.set(side * DIM.shoulder[0] + g.x, DIM.shoulder[1] + g.y, DIM.shoulder[2] + g.z).applyQuaternion(_tq3);
  return out.add(_tv);
}

// Solves bone transforms (body space) from a pose and the feet.
export class SkeletonSolver {
  constructor() {
    this.pos = Array.from({ length: BONE_COUNT }, () => new THREE.Vector3());
    this.quat = Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion());
    this.shoulderHit = new THREE.Vector3();
    this.shoulderOff = new THREE.Vector3();
    this.elbowHit = new THREE.Vector3();
    this.elbowOff = new THREE.Vector3();
    this.racketOrigin = new THREE.Vector3(); // butt cap, body space
    this.racketQuat = new THREE.Quaternion();
    this.racketHead = new THREE.Vector3(); // string-bed centre, body space
    this.ballPoint = new THREE.Vector3(); // centre of a ball held in the off hand
    this.hitReach = 0; // |shoulder - wrist target| / arm length
    this.offReach = 0;
    this.ankles = [new THREE.Vector3(), new THREE.Vector3()];
  }

  // Ankle position for a foot (body space)
  static ankleOf(foot, out) {
    const c = Math.cos(foot.pitch);
    const s = Math.sin(foot.pitch);
    // (0, ankleHeight, -footBall) in the foot frame, pitched about the ball
    const y = DIM.ankleHeight * c + DIM.footBall * s;
    const z = DIM.ankleHeight * s - DIM.footBall * c;
    return out.copy(foot.ball).addScaledVector(foot.dir, z).setY(foot.ball.y + y);
  }

  // How far the pelvis must come down so both legs reach their ankles.
  static legDrop(p, ankles, pelvisQuat) {
    const legMax = (DIM.thigh + DIM.shin) * 0.985;
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      _hip.set(side * DIM.hipOffset[0], DIM.hipOffset[1], DIM.hipOffset[2]).applyQuaternion(pelvisQuat).add(p.pelvis);
      const a = ankles[i];
      if (a.y > 0.26) continue; // a foot in the air does not hold the body down
      const dx = _hip.x - a.x;
      const dz = _hip.z - a.z;
      const horiz2 = dx * dx + dz * dz;
      if (horiz2 < legMax * legMax) {
        const maxY = a.y + Math.sqrt(legMax * legMax - horiz2);
        if (_hip.y > maxY) drop = Math.max(drop, _hip.y - maxY);
      }
    }
    return drop;
  }

  static footQuat(foot, out) {
    _v.set(foot.dir.x, 0, foot.dir.z);
    if (_v.lengthSq() < 1e-8) _v.set(0, 0, 1);
    _v.normalize();
    _qYaw.setFromAxisAngle(_Y, Math.atan2(_v.x, _v.z));
    _qPitch.setFromAxisAngle(_X, foot.pitch);
    return out.copy(_qYaw).multiply(_qPitch);
  }

  // headYaw/headPitch: look direction relative to the chest (already limited)
  solve(p, footHit, footOff, headYaw, headPitch) {
    const pos = this.pos;
    const quat = this.quat;

    // --- feet first: the pelvis may not sit higher than the legs can reach
    SkeletonSolver.ankleOf(footHit, this.ankles[0]);
    SkeletonSolver.ankleOf(footOff, this.ankles[1]);
    quatYPR(p.pelvisYaw, p.pelvisPitch, p.pelvisBend, quat[BONE.pelvis]);
    pos[BONE.pelvis].copy(p.pelvis);
    // (capped: a foot that is simply too far gets dragged by the stepper)
    pos[BONE.pelvis].y -= Math.min(0.26, SkeletonSolver.legDrop(p, this.ankles, quat[BONE.pelvis]));

    // --- trunk FK
    const P = pos[BONE.pelvis];
    const QP = quat[BONE.pelvis];
    quatYPR(p.spineYaw, p.spinePitch, p.spineBend, _q);
    quat[BONE.spine].copy(QP).multiply(_q);
    pos[BONE.spine].set(0, DIM.pelvisToSpine, 0).applyQuaternion(QP).add(P);
    quatYPR(p.chestYaw, p.chestPitch, p.chestBend, _q);
    quat[BONE.chest].copy(quat[BONE.spine]).multiply(_q);
    pos[BONE.chest].set(0, DIM.spineToChest, 0).applyQuaternion(quat[BONE.spine]).add(pos[BONE.spine]);
    const C = pos[BONE.chest];
    const QC = quat[BONE.chest];
    // neck takes 40% of the look, head the rest
    quatYPR(headYaw * 0.4, headPitch * 0.4, 0, _q);
    quat[BONE.neck].copy(QC).multiply(_q);
    pos[BONE.neck].set(DIM.chestToNeck[0], DIM.chestToNeck[1], DIM.chestToNeck[2]).applyQuaternion(QC).add(C);
    quatYPR(headYaw * 0.6, headPitch * 0.6, 0, _q);
    quat[BONE.head].copy(quat[BONE.neck]).multiply(_q);
    pos[BONE.head].set(DIM.neckToHead[0], DIM.neckToHead[1], DIM.neckToHead[2]).applyQuaternion(quat[BONE.neck]).add(pos[BONE.neck]);

    // --- shoulders
    this.shoulderHit.set(DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]).add(p.girdleHit).applyQuaternion(QC).add(C);
    this.shoulderOff.set(-DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]).add(p.girdleOff).applyQuaternion(QC).add(C);

    // --- hitting arm: hand follows the racket
    const qHand = quat[BONE.handHit];
    qHand.copy(p.racketQuat).multiply(_q2.copy(p.gripQuat).invert());
    _v.set(DIM.palm[0], DIM.palm[1], DIM.palm[2]).applyQuaternion(qHand);
    _end.copy(p.racketPos).sub(_v); // wrist target
    _pole.copy(p.hitPole).normalize().multiplyScalar(0.5).add(this.shoulderHit);
    this.hitReach = solveTwoBone(this.shoulderHit, _end, DIM.upperArm, DIM.forearm, _pole, this.elbowHit, _v2);
    pos[BONE.handHit].copy(_v2);
    this.setLimb(BONE.upperArmHit, this.shoulderHit, this.elbowHit, _pole, -1);
    this.setLimb(BONE.forearmHit, this.elbowHit, _v2, _pole, -1);
    // racket rides in the actual hand (identical to the target when reachable)
    this.racketQuat.copy(qHand).multiply(p.gripQuat);
    _v.set(DIM.palm[0], DIM.palm[1], DIM.palm[2]).applyQuaternion(qHand).add(_v2); // grip point
    this.racketOrigin.copy(_v).addScaledVector(_v3.set(0, RACKET_GRIP_Y, 0).applyQuaternion(this.racketQuat), -1);
    this.racketHead.set(0, RACKET_HEAD_Y, 0).applyQuaternion(this.racketQuat).add(this.racketOrigin);

    // --- off arm: free target or a hold on the racket
    const w = clamp(p.offOnRacket, 0, 1);
    const qOff = quat[BONE.handOff];
    // free: wrist from the ball point
    qOff.copy(p.offHandQuat);
    _v.set(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]).applyQuaternion(qOff);
    _ank.copy(p.offHandPos).sub(_v); // (reuse) free wrist target
    if (w > 0) {
      _q.copy(this.racketQuat).multiply(_q2.copy(p.offGripQuat).invert()); // hand on racket
      _v.set(0, p.offGripY, 0).applyQuaternion(this.racketQuat).add(this.racketOrigin); // grip point
      _v3.set(DIM.palm[0], DIM.palm[1], DIM.palm[2]).applyQuaternion(_q);
      _v.sub(_v3); // on-racket wrist target
      _ank.lerp(_v, w);
      qOff.slerp(_q, w);
    }
    _pole.copy(p.offPole).normalize().multiplyScalar(0.5).add(this.shoulderOff);
    this.offReach = solveTwoBone(this.shoulderOff, _ank, DIM.upperArm, DIM.forearm, _pole, this.elbowOff, _v2);
    pos[BONE.handOff].copy(_v2);
    this.setLimb(BONE.upperArmOff, this.shoulderOff, this.elbowOff, _pole, -1);
    this.setLimb(BONE.forearmOff, this.elbowOff, _v2, _pole, -1);
    this.ballPoint.set(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]).applyQuaternion(qOff).add(_v2);

    // --- legs
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const foot = i === 0 ? footHit : footOff;
      const bT = i === 0 ? BONE.thighHit : BONE.thighOff;
      _hip.set(side * DIM.hipOffset[0], DIM.hipOffset[1], DIM.hipOffset[2]).applyQuaternion(QP).add(P);
      const a = this.ankles[i];
      // knee points along the foot, a little outward
      _pole.addVectors(_hip, a).multiplyScalar(0.5).addScaledVector(foot.dir, 0.6);
      _pole.x += side * 0.08;
      solveTwoBone(_hip, a, DIM.thigh, DIM.shin, _pole, _mid, _end);
      this.setLimb(bT, _hip, _mid, _pole, 1);
      this.setLimb(bT + 1, _mid, _end, _pole, 1);
      // foot at the reached ankle
      pos[bT + 2].copy(_end);
      SkeletonSolver.footQuat(foot, quat[bT + 2]);
    }
  }

  // Limb bone from joint a to joint b: +Y along the limb, +Z toward
  // (zSign = +1) or away from (-1) the pole point.
  setLimb(bone, a, b, pole, zSign) {
    this.pos[bone].copy(a);
    _v.subVectors(b, a);
    _zh.subVectors(pole, a).multiplyScalar(zSign);
    quatFromYZ(_v, _zh, this.quat[bone]);
  }
}
