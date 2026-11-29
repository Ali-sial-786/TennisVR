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
import { solveTwoBone, quatFromYZ, quatYPR, quatYPRBuffered, YPR, quatPelvis, quatSpine, quatChest, clamp, smooth01 } from './ik.js';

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
  // centre of a ball (r 0.0335) resting in the cupped off hand, hand frame:
  // on the palm (front surface z = 0.008), fingers curled round its far side
  ballInHand: Object.freeze([0, 0.064 * H, 0.038 * H]),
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
  // twist helpers: at the spine / chest joints with half of that joint's
  // rotation, so the skinned waist keeps its volume at full hip-shoulder twist
  waist: 17,
  belly: 18,
});
export const BONE_COUNT = 19;

// Wrist range (rad): swing of the hand relative to the forearm axis is kept
// inside an ellipse of flexion/extension (about the hand's X) and radial/ulnar
// deviation (about the palm normal). Twist (pronation/supination) is taken by
// the forearm, whose roll follows the hand.
export const WRIST_LIMIT = Object.freeze({ flex: 70 * (Math.PI / 180), dev: 35 * (Math.PI / 180) });

// How far a forearm direction (elbow -> wrist, body space) is outside the
// wrist range of a hand with orientation qHand: <= 0 inside, 0.1 = 10% beyond.
const _wv = new THREE.Vector3();
const _wq = new THREE.Quaternion();
export function wristExcess(forearmDir, qHand) {
  wristExcessInto(forearmDir, qHand);
  return _num[0];
}
// Hot-path variants write their number into _num instead of returning it
// (a returned double is boxed: the search runs these hundreds of times a
// frame and must not allocate).
const _num = new Float64Array(2);
function wristExcessInto(forearmDir, qHand) {
  _wv.copy(forearmDir).normalize().applyQuaternion(_wq.copy(qHand).invert());
  const a = Math.acos(clamp(_wv.y, -1, 1));
  const rr = Math.sqrt(_wv.x * _wv.x + _wv.z * _wv.z);
  if (rr < 1e-9) {
    _num[0] = a > 1 ? 9 : -1;
    return;
  }
  const cb = _wv.x / rr / WRIST_LIMIT.dev;
  const sb = _wv.z / rr / WRIST_LIMIT.flex;
  _num[0] = a * Math.sqrt(cb * cb + sb * sb) - 1;
}

// Two-bone IK like ik.solveTwoBone (same result), writing the reach ratio to
// _num[1] instead of returning it.
const _tb = new THREE.Vector3();
const _tbb = new THREE.Vector3();
function twoBone(root, target, l1, l2, pole, outMid, outEnd) {
  _tb.subVectors(target, root);
  let dist = _tb.length();
  if (!(dist > 1e-6)) {
    _tb.set(0, -1, 0);
    dist = 1e-6;
  } else _tb.divideScalar(dist);
  const maxR = (l1 + l2) * 0.9995;
  const minR = Math.abs(l1 - l2) + 0.02;
  const d = Math.min(maxR, Math.max(minR, dist));
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _tbb.subVectors(pole, root);
  _tbb.addScaledVector(_tb, -_tbb.dot(_tb));
  if (_tbb.lengthSq() < 1e-10) {
    _tbb.set(0, 0, 1).addScaledVector(_tb, -_tb.z);
    if (_tbb.lengthSq() < 1e-6) _tbb.set(1, 0, 0).addScaledVector(_tb, -_tb.x);
  }
  _tbb.normalize();
  outMid.copy(root).addScaledVector(_tb, x).addScaledVector(_tbb, h);
  outEnd.copy(root).addScaledVector(_tb, d);
  _num[1] = dist / (l1 + l2);
}

// Scalar swivel search (hundreds of evaluations a frame: plain numbers in a
// typed array, no vector objects). prepareSwivel stores, for one shoulder /
// wrist target / hand orientation: the axis k, the elbow's distance along it
// (x) and from it (h), the reached wrist distance (dc), the pole offset and
// the inverse hand rotation. evalSwivel() writes the wrist excess for an
// elbow swivelled by _P[13] to _num[0] (same geometry as twoBone + wristExcess).
const _P = new Float64Array(16);
function prepareSwivel(shoulder, target, q, pole) {
  let kx = target.x - shoulder.x;
  let ky = target.y - shoulder.y;
  let kz = target.z - shoulder.z;
  let dist = Math.sqrt(kx * kx + ky * ky + kz * kz);
  if (!(dist > 1e-6)) {
    kx = 0;
    ky = -1;
    kz = 0;
    dist = 1e-6;
  } else {
    kx /= dist;
    ky /= dist;
    kz /= dist;
  }
  const l1 = DIM.upperArm;
  const l2 = DIM.forearm;
  const d = Math.min((l1 + l2) * 0.9995, Math.max(Math.abs(l1 - l2) + 0.02, dist));
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  _P[0] = kx;
  _P[1] = ky;
  _P[2] = kz;
  _P[3] = x;
  _P[4] = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _P[5] = d;
  _P[6] = pole.x;
  _P[7] = pole.y;
  _P[8] = pole.z;
  _P[9] = -q.x; // inverse of a unit quaternion
  _P[10] = -q.y;
  _P[11] = -q.z;
  _P[12] = q.w;
}
function evalSwivel() {
  const a = _P[13];
  const kx = _P[0];
  const ky = _P[1];
  const kz = _P[2];
  const px = _P[6];
  const py = _P[7];
  const pz = _P[8];
  // pole offset rotated about k (Rodrigues), then made perpendicular to k
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const kp = kx * px + ky * py + kz * pz;
  let bx = px * c + (ky * pz - kz * py) * sn + kx * kp * (1 - c);
  let by = py * c + (kz * px - kx * pz) * sn + ky * kp * (1 - c);
  let bz = pz * c + (kx * py - ky * px) * sn + kz * kp * (1 - c);
  const kb = kx * bx + ky * by + kz * bz;
  bx -= kx * kb;
  by -= ky * kb;
  bz -= kz * kb;
  let bl = bx * bx + by * by + bz * bz;
  if (bl < 1e-10) {
    bx = -kx * kz;
    by = -ky * kz;
    bz = 1 - kz * kz;
    bl = bx * bx + by * by + bz * bz;
    if (bl < 1e-6) {
      bx = 1 - kx * kx;
      by = -ky * kx;
      bz = -kz * kx;
      bl = bx * bx + by * by + bz * bz;
    }
  }
  bl = Math.sqrt(bl);
  // forearm (elbow -> wrist) = k (dc - x) - b h
  const u = _P[5] - _P[3];
  const h = _P[4] / bl;
  let fx = kx * u - bx * h;
  let fy = ky * u - by * h;
  let fz = kz * u - bz * h;
  const fl = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // into the hand frame: v = qinv * f
  const qx = _P[9];
  const qy = _P[10];
  const qz = _P[11];
  const qw = _P[12];
  const tx = 2 * (qy * fz - qz * fy);
  const ty = 2 * (qz * fx - qx * fz);
  const tz = 2 * (qx * fy - qy * fx);
  const vx = fx + qw * tx + qy * tz - qz * ty;
  const vy = fy + qw * ty + qz * tx - qx * tz;
  const vz = fz + qw * tz + qx * ty - qy * tx;
  const ang = Math.acos(vy < -1 ? -1 : vy > 1 ? 1 : vy);
  const rr = Math.sqrt(vx * vx + vz * vz);
  if (rr < 1e-9) {
    _num[0] = ang > 1 ? 9 : -1;
    return;
  }
  const cb = vx / rr / WRIST_LIMIT.dev;
  const sb = vz / rr / WRIST_LIMIT.flex;
  _num[0] = ang * Math.sqrt(cb * cb + sb * sb) - 1;
}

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
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _pole = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _end = new THREE.Vector3();
const _zh = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
const _UP = _Y;
const _ax = new THREE.Vector3();
const _wv2 = new THREE.Vector3();
const _wq2 = new THREE.Quaternion();
const _pb = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _el = new THREE.Vector3();
const _wr = new THREE.Vector3();
const _fd = new THREE.Vector3();
const _hz = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _qa = new THREE.Quaternion();
const _qs = new THREE.Quaternion();
const _hq = new THREE.Quaternion();
const _hq2 = new THREE.Quaternion();
const _hv = new THREE.Vector3();
const _qc = new THREE.Quaternion();
const _tc = new THREE.Vector3();
const _swOut = [0, 0];
const SWIVEL_STEP = 12 * (Math.PI / 180);
const SWIVEL_STEPS = 11; // search +-132 deg of elbow swivel
const PSI_RATE = 9; // rad/s: regrip rate while searching nearby
const PSI_FAST = 20; // rad/s: regrip rate toward a distant working grip
const PSI_N = 3; // regrip candidates per side per frame
const PSI_MOVE = 2; // cost per rad of regrip this frame
const PSI_HOME = 0.08; // cost per rad away from the authored grip
const SW_COST = 0.5; // cost per rad of elbow swivel
const SW_RATE = 90; // 1/s elbow swivel smoothing
const ELBOW_MAX_SPEED = 24; // rad/s fastest turn of the elbow about the shoulder-wrist axis
const FOLD_REACH = 0.5; // wrist closer to the shoulder than this (x arm length) costs
const CUP_TWIST = 100 * (Math.PI / 180); // most the forearm turns to cup a ball
const CUP_TILT_OK = 25 * (Math.PI / 180); // palm this close to facing up is enough
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Legs and pelvis height.
export const LEG_REACH = (DIM.thigh + DIM.shin) * 0.985; // hip to ankle with a soft knee
const LEG_FULL = (DIM.thigh + DIM.shin) * 0.995; // hip to ankle, straight leg
// Lowest the pelvis origin (about hip-joint height) ever goes: a full lunge
// with the front thigh about horizontal puts it near 0.5 m.
export const PELVIS_FLOOR = 0.48;
// Knee joint centre never closer to the court than this (the kneecap stays
// ~15 cm clear: a deep lunge, never a kneel).
export const KNEE_FLOOR = 0.2;
const HEEL_MAX = 1.15; // rad: most a planted foot rolls up onto its toes
const HEEL_REACH = 0.85; // rad: toe-off a trailing foot may use instead of the hips dropping
const HEEL_RATE = 9; // rad/s: fastest the drawn heel lift changes
// heel lift every supporting foot may use (the owner sets JUMP_HEEL[0]
// through a jump's leg drive: up onto the toes before take-off)
export const JUMP_HEEL = new Float64Array(1);
const _feet = [null, null];
export const PELVIS_VMAX = 1.0; // m/s: default pelvis rate limit (1.1 cm a frame at 90 Hz)
const _qPel = new THREE.Quaternion();
const _kc = new THREE.Vector3();
const _ku = new THREE.Vector3();
const _kw = new THREE.Vector3();
const _ka = new THREE.Vector3();
const _fp = new FootState(1);
const _kt = new THREE.Vector3();
const KNEE_GAP = 0.16; // m between the knee joints (the knees are ~0.12 m thick)

// Chest frame (origin + orientation, body space) for a pose, without the leg
// clamp. Layers use it to place chest-relative keys (racket held in front...).
const _tq = new THREE.Quaternion();
const _tq2 = new THREE.Quaternion();
const _tv = new THREE.Vector3();
export function chestFrame(p, outPos, outQuat) {
  quatPelvis(p, _tq);
  _tv.set(0, DIM.pelvisToSpine, 0).applyQuaternion(_tq);
  outPos.copy(p.pelvis).add(_tv);
  quatSpine(p, _tq2);
  _tq.multiply(_tq2);
  _tv.set(0, DIM.spineToChest, 0).applyQuaternion(_tq);
  outPos.add(_tv);
  quatChest(p, _tq2);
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
    // pelvis height state (see preparePelvis)
    this.pelvisY = DIM.pelvisHeight;
    this.pelvisTarget = DIM.pelvisHeight;
    this.pelvisInit = false;
    this.pelvisVMax = PELVIS_VMAX;
    this.prepared = false; // preparePelvis ran for this solve
    this.footPitch = [0, 0]; // foot pitch as drawn (heel lifted to reach)
    this.heelExtra = [0, 0]; // the heel lift added to the stepper's pitch
    this.support = null; // the feet's support weights (preparePelvis)
    this.knees = [new THREE.Vector3(), new THREE.Vector3()];
    this.hips = [new THREE.Vector3(), new THREE.Vector3()];
    this.ends = [new THREE.Vector3(), new THREE.Vector3()];
    this.poles = [new THREE.Vector3(), new THREE.Vector3()];
    this.ankleErr = [0, 0]; // how far each drawn ankle is from its target (leg too short)
    // wrist limit state: smoothed elbow swivel (rad) per arm, and the excess
    // left after swivel (and, for a free off hand, re-aiming the hand)
    this.swivel = [0, 0];
    this.wristExcess = [0, 0];
    this.dt = 1 / 60; // set by the owner before solve(): swivel smoothing
    this.offCup = 0; // 0..1 the off hand cups a ball: palm turned up about the ball
    this.psi = [0, 0]; // regrip angle per hand (hand turned about the racket axis)
    this.prevElbow = [new THREE.Vector3(), new THREE.Vector3()]; // last elbow - shoulder
    this.hasPrev = [false, false];
    // per-arm inputs for armIK: racket orientation, grip, grip point, weight
    // on the racket, free-hand orientation / wrist target / ball point
    this.arm = [0, 1].map(() => ({
      R: new THREE.Quaternion(),
      G: new THREE.Quaternion(),
      grip: new THREE.Vector3(),
      w: 0,
      qFree: new THREE.Quaternion(),
      free: new THREE.Vector3(),
      ball: new THREE.Vector3(),
    }));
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
  // Continuous in everything: each leg counts with its support weight (1 on
  // the ground, fading to 0 through a step's lift-off and back at landing,
  // see Stepper.support), and a foot beyond horizontal reach asks for the
  // pelvis at its own height instead of being ignored. (The caller limits
  // the result: PELVIS_FLOOR, and the heel lift in solve() for the rest.)
  // feet (optional): with the FootStates, a foot trailing behind the hip may
  // roll up onto its toes (toe-off) rather than pull the hips down; solve()
  // then lifts that heel just enough.
  static legDrop(p, ankles, pelvisQuat, support = null, feet = null) {
    const legMax = LEG_REACH;
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const w = support ? support[i] : 1;
      if (!(w > 0)) continue;
      const side = i === 0 ? 1 : -1;
      _hip.set(side * DIM.hipOffset[0], DIM.hipOffset[1], DIM.hipOffset[2]).applyQuaternion(pelvisQuat).add(p.pelvis);
      const a = ankles[i];
      let dx = _hip.x - a.x;
      let dz = _hip.z - a.z;
      let maxY = a.y + Math.sqrt(Math.max(0, legMax * legMax - dx * dx - dz * dz));
      if (feet) {
        const f = feet[i];
        // how far the ankle trails the hip along the foot
        const behind = dx * f.dir.x + dz * f.dir.z;
        const allow = Math.max(HEEL_REACH * smooth01((behind - 0.1) / 0.3), JUMP_HEEL[0]);
        if (allow > f.pitch + 0.02) {
          _fp.ball.copy(f.ball);
          _fp.dir.copy(f.dir);
          for (let k = 1; k <= 2; k++) {
            _fp.pitch = f.pitch + ((allow - f.pitch) * k) / 2;
            SkeletonSolver.ankleOf(_fp, _ka);
            dx = _hip.x - _ka.x;
            dz = _hip.z - _ka.z;
            const y = _ka.y + Math.sqrt(Math.max(0, legMax * legMax - dx * dx - dz * dz));
            if (y > maxY) maxY = y;
          }
        }
      }
      const d = (_hip.y - maxY) * w;
      if (d > drop) drop = d;
    }
    return drop;
  }

  // Final pelvis height for this frame (sets this.pelvisY): the layers'
  // height, lowered so the supporting legs reach their feet, never below
  // PELVIS_FLOOR, and rate-limited to this.pelvisVMax (m/s). The limiter has
  // no lag while the target moves slower than that, so authored motion
  // (knee bends, the serve's leg drive) is followed exactly; what it removes
  // is any step a layer change or a foot landing would put into one frame.
  // snap: take the target as is (first frame, teleport).
  preparePelvis(p, footHit, footOff, support, dt, snap) {
    SkeletonSolver.ankleOf(footHit, this.ankles[0]);
    SkeletonSolver.ankleOf(footOff, this.ankles[1]);
    quatPelvis(p, _qPel);
    this.support = support;
    _feet[0] = footHit;
    _feet[1] = footOff;
    let target = p.pelvis.y - SkeletonSolver.legDrop(p, this.ankles, _qPel, support, _feet);
    if (target < PELVIS_FLOOR) target = PELVIS_FLOOR;
    this.pelvisTarget = target;
    if (snap || !this.pelvisInit || !(dt > 0)) {
      if (snap || !this.pelvisInit) this.pelvisY = target;
      this.pelvisInit = true;
      return this.pelvisY;
    }
    const lim = this.pelvisVMax * dt;
    const d = target - this.pelvisY;
    this.pelvisY += d > lim ? lim : d < -lim ? -lim : d;
    return this.pelvisY;
  }

  static footQuat(foot, out, pitch = foot.pitch) {
    _v.set(foot.dir.x, 0, foot.dir.z);
    if (_v.lengthSq() < 1e-8) _v.set(0, 0, 1);
    _v.normalize();
    _qYaw.setFromAxisAngle(_Y, Math.atan2(_v.x, _v.z));
    _qPitch.setFromAxisAngle(_X, pitch);
    return out.copy(_qYaw).multiply(_qPitch);
  }

  // headYaw/headPitch: look direction relative to the chest (already limited)
  solve(p, footHit, footOff, headYaw, headPitch) {
    const pos = this.pos;
    const quat = this.quat;

    // --- feet first: the pelvis may not sit higher than the legs can reach
    // (the owner normally ran preparePelvis with the feet's support weights
    // and its frame time; standalone use: both feet support, no limiter)
    if (!this.prepared) this.preparePelvis(p, footHit, footOff, null, 0, true);
    this.prepared = false;
    quatPelvis(p, quat[BONE.pelvis]);
    pos[BONE.pelvis].copy(p.pelvis);
    pos[BONE.pelvis].y = this.pelvisY;

    // --- trunk FK
    const P = pos[BONE.pelvis];
    const QP = quat[BONE.pelvis];
    quatSpine(p, _q);
    quat[BONE.spine].copy(QP).multiply(_q);
    pos[BONE.spine].set(0, DIM.pelvisToSpine, 0).applyQuaternion(QP).add(P);
    quatChest(p, _q);
    quat[BONE.chest].copy(quat[BONE.spine]).multiply(_q);
    pos[BONE.chest].set(0, DIM.spineToChest, 0).applyQuaternion(quat[BONE.spine]).add(pos[BONE.spine]);
    const C = pos[BONE.chest];
    const QC = quat[BONE.chest];
    // twist helpers (see BONE.waist / BONE.belly)
    pos[BONE.waist].copy(pos[BONE.spine]);
    quat[BONE.waist].copy(QP).slerp(quat[BONE.spine], 0.5);
    pos[BONE.belly].copy(C);
    quat[BONE.belly].copy(quat[BONE.spine]).slerp(QC, 0.5);
    // neck takes 40% of the look, head the rest
    YPR[0] = headYaw * 0.4;
    YPR[1] = headPitch * 0.4;
    YPR[2] = 0;
    quatYPRBuffered(_q);
    quat[BONE.neck].copy(QC).multiply(_q);
    pos[BONE.neck].set(DIM.chestToNeck[0], DIM.chestToNeck[1], DIM.chestToNeck[2]).applyQuaternion(QC).add(C);
    YPR[0] = headYaw * 0.6;
    YPR[1] = headPitch * 0.6;
    YPR[2] = 0;
    quatYPRBuffered(_q);
    quat[BONE.head].copy(quat[BONE.neck]).multiply(_q);
    pos[BONE.head].set(DIM.neckToHead[0], DIM.neckToHead[1], DIM.neckToHead[2]).applyQuaternion(quat[BONE.neck]).add(pos[BONE.neck]);

    // --- shoulders
    this.shoulderHit.set(DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]).add(p.girdleHit).applyQuaternion(QC).add(C);
    this.shoulderOff.set(-DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]).add(p.girdleOff).applyQuaternion(QC).add(C);

    // --- hitting arm: hand follows the racket. To keep the wrist inside its
    // range the hand may turn about the handle (psi, a regrip) and the elbow
    // swivel; the racket pose itself is untouched.
    const A0 = this.arm[0];
    A0.R.copy(p.racketQuat);
    A0.G.copy(p.gripQuat);
    A0.grip.copy(p.racketPos);
    A0.w = 1;
    this.hitReach = this.armIK(0, this.shoulderHit, p.hitPole, this.elbowHit, _v2);
    const qHand = quat[BONE.handHit];
    pos[BONE.handHit].copy(_v2);
    // racket rides in the actual hand (identical to the target when reachable;
    // the palm point lies on the racket axis whatever psi is)
    this.racketQuat.copy(p.racketQuat);
    _v.set(DIM.palm[0], DIM.palm[1], DIM.palm[2]).applyQuaternion(qHand).add(_v2); // grip point
    this.racketOrigin.copy(_v).addScaledVector(_v3.set(0, RACKET_GRIP_Y, 0).applyQuaternion(this.racketQuat), -1);
    this.racketHead.set(0, RACKET_HEAD_Y, 0).applyQuaternion(this.racketQuat).add(this.racketOrigin);

    // --- off arm: free target (ball point) or a hold on the racket
    const w = clamp(p.offOnRacket, 0, 1);
    const A1 = this.arm[1];
    A1.w = w;
    A1.qFree.copy(p.offHandQuat);
    A1.ball.copy(p.offHandPos);
    A1.free.copy(p.offHandPos).sub(_v.set(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]).applyQuaternion(A1.qFree));
    if (w > 0) {
      A1.R.copy(this.racketQuat);
      A1.G.copy(p.offGripQuat);
      A1.grip.set(0, p.offGripY, 0).applyQuaternion(this.racketQuat).add(this.racketOrigin);
    }
    this.offReach = this.armIK(1, this.shoulderOff, p.offPole, this.elbowOff, _v2);
    pos[BONE.handOff].copy(_v2);
    this.ballPoint.set(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]).applyQuaternion(quat[BONE.handOff]).add(_v2);

    // --- legs
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const foot = i === 0 ? footHit : footOff;
      const bT = i === 0 ? BONE.thighHit : BONE.thighOff;
      _hip.set(side * DIM.hipOffset[0], DIM.hipOffset[1], DIM.hipOffset[2]).applyQuaternion(QP).add(P);
      const a = this.ankles[i];
      // a leg that cannot reach its foot (the pelvis is held up by the floor
      // or the rate limit) rolls the foot up onto its toes about the ball of
      // the foot, which stays where it is planted
      // (feet that bear weight only; the extra lift is rate-limited so the
      // drawn ankle never jumps)
      let need = foot.pitch;
      const sup = this.support ? this.support[i] : 1;
      if (sup > 0.5 && _hip.distanceTo(a) > LEG_FULL && need < HEEL_MAX) {
        _fp.ball.copy(foot.ball);
        _fp.dir.copy(foot.dir);
        _fp.pitch = HEEL_MAX;
        SkeletonSolver.ankleOf(_fp, _ka);
        if (_hip.distanceTo(_ka) <= LEG_FULL) {
          let lo = need;
          let hi = HEEL_MAX;
          for (let it = 0; it < 7; it++) {
            _fp.pitch = (lo + hi) * 0.5;
            SkeletonSolver.ankleOf(_fp, _ka);
            if (_hip.distanceTo(_ka) > LEG_FULL) lo = _fp.pitch;
            else hi = _fp.pitch;
          }
          need = hi;
        } else {
          // cannot reach at all: the lift that brings the ankle closest
          let bestD = _hip.distanceTo(a);
          const p0 = need;
          for (let k = 1; k <= 4; k++) {
            _fp.pitch = p0 + ((HEEL_MAX - p0) * k) / 4;
            SkeletonSolver.ankleOf(_fp, _ka);
            const d = _hip.distanceTo(_ka);
            if (d < bestD) {
              bestD = d;
              need = _fp.pitch;
            }
          }
        }
      }
      let extra = need - foot.pitch;
      if (this.dt < 0.5) extra = clamp(extra, this.heelExtra[i] - HEEL_RATE * this.dt, this.heelExtra[i] + 2.2 * HEEL_RATE * this.dt);
      if (extra < 0) extra = 0;
      this.heelExtra[i] = extra;
      const pitch = foot.pitch + extra;
      if (extra > 0) {
        _fp.ball.copy(foot.ball);
        _fp.dir.copy(foot.dir);
        _fp.pitch = pitch;
        SkeletonSolver.ankleOf(_fp, a);
      }
      this.footPitch[i] = pitch;
      // knee points along the foot, a little outward
      _pole.addVectors(_hip, a).multiplyScalar(0.5).addScaledVector(foot.dir, 0.6);
      _pole.x += side * 0.08;
      solveTwoBone(_hip, a, DIM.thigh, DIM.shin, _pole, _mid, _end);
      this.ankleErr[i] = _end.distanceTo(a);
      if (_mid.y < KNEE_FLOOR) this.liftKnee(side, _hip, _end, _mid, _pole);
      this.knees[i].copy(_mid);
      this.hips[i].copy(_hip);
      this.ends[i].copy(_end);
      this.poles[i].copy(_pole);
    }
    // the knees never meet: closer than KNEE_GAP, each turns about its own
    // hip-ankle axis away from the other (the feet stay where they are)
    this.separateKnees();
    for (let i = 0; i < 2; i++) {
      const foot = i === 0 ? footHit : footOff;
      const bT = i === 0 ? BONE.thighHit : BONE.thighOff;
      this.setLimb(bT, this.hips[i], this.knees[i], this.poles[i], 1);
      this.setLimb(bT + 1, this.knees[i], this.ends[i], this.poles[i], 1);
      // foot at the reached ankle
      pos[bT + 2].copy(this.ends[i]);
      SkeletonSolver.footQuat(foot, quat[bT + 2], this.footPitch[i]);
    }
  }

  separateKnees() {
    const K = this.knees;
    const d0 = K[0].distanceTo(K[1]);
    if (d0 >= KNEE_GAP) return;
    // away from the other knee; (nearly) coincident: along the pelvis's
    // lateral axis
    _ku.subVectors(K[0], K[1]);
    if (d0 < 1e-4) _ku.set(1, 0, 0).applyQuaternion(this.quat[BONE.pelvis]);
    _ku.y = 0;
    if (_ku.lengthSq() < 1e-8) return;
    _ku.normalize();
    const push = (KNEE_GAP - d0) * 0.5;
    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? 1 : -1;
      const knee = K[i];
      _ka.subVectors(this.ends[i], this.hips[i]);
      const L = _ka.length();
      if (L < 1e-6) continue;
      _ka.divideScalar(L);
      _kc.copy(this.hips[i]).addScaledVector(_ka, _kw.subVectors(knee, this.hips[i]).dot(_ka));
      _kw.subVectors(knee, _kc);
      const h = _kw.length();
      if (h < 0.02) continue;
      // the knee's tangent on its circle about the axis, and the turn that
      // moves it `push` along the away direction
      _kt.crossVectors(_ka, _kw).divideScalar(h);
      const along = _kt.dot(_ku) * sgn;
      if (Math.abs(along) < 0.15) continue;
      const th = clamp((push / along) / h, -0.6, 0.6);
      const c = Math.cos(th);
      const sn = Math.sin(th);
      _kw.divideScalar(h);
      knee.copy(_kc).addScaledVector(_kw, h * c).addScaledVector(_kt, h * sn);
      if (knee.y < KNEE_FLOOR) knee.y = Math.max(knee.y, KNEE_FLOOR - 0.02);
      this.poles[i].copy(knee).sub(_kc).add(knee);
    }
  }

  // Knee about to touch the court (a deep lunge): turn it about the
  // hip-ankle axis, outward, until it clears KNEE_FLOOR (or as high as it
  // goes). Rewrites knee and pole (a point on the side the knee bends to).
  liftKnee(side, hip, ankle, knee, pole) {
    _ka.subVectors(ankle, hip);
    const L = _ka.length();
    if (L < 1e-6) return;
    _ka.divideScalar(L);
    _kc.copy(hip).addScaledVector(_ka, _ku.subVectors(knee, hip).dot(_ka)); // circle centre
    _ku.subVectors(knee, _kc);
    const h = _ku.length();
    if (h < 1e-6) return;
    _ku.divideScalar(h);
    _kw.crossVectors(_ka, _ku); // knee(th) = c + h (cos th u + sin th w)
    const A = _ku.y;
    const B = _kw.y;
    const Rr = Math.sqrt(A * A + B * B);
    if (Rr < 1e-6) return;
    const k = (KNEE_FLOOR - _kc.y) / h;
    const base = Math.atan2(B, A); // the highest knee
    let th;
    if (k >= Rr) th = base;
    else {
      const off = Math.acos(clamp(k / Rr, -1, 1));
      const t1 = wrapAngle(base - off);
      const t2 = wrapAngle(base + off);
      // prefer the solution that turns the knee outward (body +x side * side)
      const x1 = side * (Math.cos(t1) * _ku.x + Math.sin(t1) * _kw.x);
      const x2 = side * (Math.cos(t2) * _ku.x + Math.sin(t2) * _kw.x);
      th = x1 >= x2 ? t1 : t2;
    }
    const c = Math.cos(th);
    const s = Math.sin(th);
    knee.copy(_kc).addScaledVector(_ku, h * c).addScaledVector(_kw, h * s);
    pole.copy(knee).sub(_kc).add(knee);
  }

  // Hand orientation and wrist target of arm i for a regrip angle (the
  // hand turned about the racket axis; ignored for a free hand).
  // (psi is read from _P[14]: doubles passed as arguments get boxed)
  handFor(i, outQ, outT) {
    const A = this.arm[i];
    if (A.w > 0) {
      _hq.setFromAxisAngle(_Y, _P[14]);
      outQ.copy(A.R).multiply(_hq).multiply(_hq2.copy(A.G).invert());
      outT.copy(A.grip).sub(_hv.set(DIM.palm[0], DIM.palm[1], DIM.palm[2]).applyQuaternion(outQ));
      if (A.w < 1) {
        outT.sub(A.free).multiplyScalar(A.w).add(A.free);
        _hq.copy(outQ);
        outQ.copy(A.qFree).slerp(_hq, A.w);
      }
    } else {
      outQ.copy(A.qFree);
      outT.copy(A.free);
    }
    return outQ;
  }

  // Elbow swivel (rad, about the shoulder-wrist axis) for a hand pose: the
  // smallest one that puts the forearm inside the wrist range (trying the
  // current side first), else the least bad. Writes _swOut = [angle, excess].
  // Also leaves the swivel axis in _ax.
  bestSwivel(i, shoulder, target, q) {
    _ax.subVectors(target, shoulder);
    const axLen = _ax.length();
    if (axLen > 1e-6) _ax.divideScalar(axLen);
    else _ax.set(0, -1, 0);
    prepareSwivel(shoulder, target, q, _pb);
    let best = 0;
    let bestE = Infinity;
    const s0 = this.swivel[i] >= 0 ? 1 : -1;
    for (let k = 0; k <= 2 * SWIVEL_STEPS; k++) {
      const a = k === 0 ? 0 : (k & 1 ? s0 : -s0) * Math.ceil(k / 2) * SWIVEL_STEP;
      _P[13] = a; // (doubles passed as arguments get boxed)
      evalSwivel();
      const e = _num[0];
      if (e <= 0) {
        best = a;
        bestE = e;
        break;
      }
      if (e < bestE - 0.02) {
        best = a;
        bestE = e;
      }
    }
    if (best !== 0 && bestE <= 0) {
      // refine toward the authored elbow
      let lo = best - Math.sign(best) * SWIVEL_STEP;
      let hi = best;
      for (let it = 0; it < 3; it++) {
        const mid = (lo + hi) / 2;
        _P[13] = mid;
        evalSwivel();
        if (_num[0] <= 0) hi = mid;
        else lo = mid;
      }
      best = hi;
    }
    _swOut[0] = best;
    _swOut[1] = bestE;
    return _swOut;
  }

  // Arm IK with a wrist joint limit. Picks the regrip angle (hand on the
  // racket; rate-limited, preferring the authored grip) and elbow swivel that
  // keep the forearm inside the wrist range, smooths the swivel, then solves.
  // A free off hand cups a ball palm-up (turning about the forearm, keeping
  // the ball point) and, if still beyond the range, is re-aimed about its
  // ball point. The forearm rolls with the hand (pronation / supination).
  // Writes both arm bones and the hand bone's orientation.
  armIK(i, shoulder, poleDir, outElbow, outWrist) {
    const A = this.arm[i];
    const bU = i === 0 ? BONE.upperArmHit : BONE.upperArmOff;
    const bF = bU + 1;
    const qH = this.quat[bU + 2];
    _pb.copy(poleDir).normalize().multiplyScalar(0.5); // pole offset from the shoulder
    const lmax = (DIM.upperArm + DIM.forearm) * 0.9995;
    const dt = Math.max(0, this.dt);
    // 1. regrip angle and swivel
    const psi0 = this.psi[i];
    const step = A.w > 0 ? Math.min(Math.PI, PSI_RATE * dt) / PSI_N : 0;
    const home = wrapAngle(psi0) > 0 ? -1 : 1; // try toward the authored grip first
    let bestCost = Infinity;
    let bestPsi = psi0;
    let bestSw = this.swivel[i];
    for (let k = 0; k <= (step > 0 ? 2 * PSI_N : 0); k++) {
      const d = k === 0 ? 0 : (k & 1 ? home : -home) * Math.ceil(k / 2) * step;
      const cand = psi0 + d;
      const base = PSI_MOVE * Math.abs(d) + PSI_HOME * Math.abs(wrapAngle(cand));
      if (base >= bestCost) continue;
      _P[14] = cand;
      this.handFor(i, _qc, _tc);
      const dS = _tc.distanceTo(shoulder);
      const far = dS - lmax;
      const r = this.bestSwivel(i, shoulder, _tc, _qc);
      let cost = base + SW_COST * Math.abs(r[0]);
      if (r[1] > 0) cost += 10 + 10 * r[1];
      if (far > 0 && A.w > 0) cost += 100 + 1000 * far; // never lose the racket
      // a tightly folded arm makes the elbow swing wildly: keep some reach
      const fold = FOLD_REACH - dS / (DIM.upperArm + DIM.forearm);
      if (fold > 0) cost += 40 * fold;
      if (cost < bestCost) {
        bestCost = cost;
        bestPsi = cand;
        bestSw = r[0];
      }
    }
    if (bestCost >= 10 && A.w > 0 && dt > 0) {
      // stuck outside the range: head for the nearest regrip that works
      let bestD = Infinity;
      for (let k = 1; k < 12; k++) {
        const d = wrapAngle((k * Math.PI) / 6);
        if (Math.abs(d) >= bestD) continue;
        _P[14] = psi0 + d;
        this.handFor(i, _qc, _tc);
        if (_tc.distanceTo(shoulder) > lmax) continue;
        if (this.bestSwivel(i, shoulder, _tc, _qc)[1] <= 0) bestD = Math.abs(d) * Math.sign(d);
      }
      if (bestD < Infinity) {
        const mv = Math.sign(bestD) * Math.min(Math.abs(bestD), PSI_FAST * dt);
        bestPsi = psi0 + mv;
        _P[14] = bestPsi;
        this.handFor(i, _qc, _tc);
        bestSw = this.bestSwivel(i, shoulder, _tc, _qc)[0];
      }
    }
    this.psi[i] = wrapAngle(bestPsi);
    // smooth the swivel (elbowPole also limits how fast the elbow turns)
    this.swivel[i] += (bestSw - this.swivel[i]) * (1 - Math.exp(-SW_RATE * dt));
    // 2. solve; a free hand gets the cup turn and re-aim passes
    const free = 1 - A.w;
    let reach = 0;
    for (let pass = 0; pass < 3; pass++) {
      _P[14] = this.psi[i];
      this.handFor(i, qH, _tc);
      _ax.subVectors(_tc, shoulder);
      const axLen = _ax.length();
      if (axLen > 1e-6) _ax.divideScalar(axLen);
      else _ax.set(0, -1, 0);
      this.elbowPole(i, shoulder, dt);
      twoBone(shoulder, _tc, DIM.upperArm, DIM.forearm, _pt, outElbow, outWrist);
      reach = _num[1];
      _fd.subVectors(outWrist, outElbow);
      wristExcessInto(_fd, qH);
      const ex = _num[0];
      this.wristExcess[i] = ex;
      if (!(free > 0) || pass === 2) break;
      _fd.normalize();
      if (pass === 0 && this.offCup > 0) {
        // palm up under the ball: turn the free hand about the forearm
        _hz.set(0, 0, 1).applyQuaternion(A.qFree);
        _hz.addScaledVector(_fd, -_hz.dot(_fd));
        _e1.copy(_UP).addScaledVector(_fd, -_fd.y);
        if (_hz.lengthSq() > 1e-8 && _e1.lengthSq() > 1e-8) {
          _hz.normalize();
          _e1.normalize();
          let a = Math.atan2(_e2.crossVectors(_hz, _e1).dot(_fd), _hz.dot(_e1));
          a = clamp(a, -CUP_TWIST, CUP_TWIST) * this.offCup;
          _qa.setFromAxisAngle(_fd, a);
          A.qFree.premultiply(_qa);
          // then extend the wrist toward palm-up (the re-aim below keeps it
          // inside the range)
          _hz.set(0, 0, 1).applyQuaternion(A.qFree);
          const tilt = Math.acos(clamp(_hz.y, -1, 1)) - CUP_TILT_OK;
          _e1.crossVectors(_hz, _UP);
          if (tilt > 0 && _e1.lengthSq() > 1e-8) {
            _qa.setFromAxisAngle(_e1.normalize(), tilt * this.offCup);
            A.qFree.premultiply(_qa);
          }
          A.free.copy(A.ball).sub(_hv.set(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]).applyQuaternion(A.qFree));
          continue;
        }
      }
      if (ex <= 0) break;
      // re-aim the free hand back toward the range about its ball point
      _wv2.copy(_fd).applyQuaternion(_wq2.copy(A.qFree).invert()); // forearm dir, free-hand frame
      wristExcessInto(_fd, A.qFree);
      const exF = _num[0];
      if (exF <= 0) break;
      const a0 = Math.acos(clamp(_wv2.y, -1, 1));
      const aT = a0 / (1 + exF);
      _e1.copy(_wv2);
      _e2.set(_wv2.x, 0, _wv2.z);
      if (_e2.lengthSq() < 1e-10) break;
      _e2.normalize().multiplyScalar(Math.sin(aT));
      _e2.y = Math.cos(aT);
      _qa.setFromUnitVectors(_e2, _e1); // carries the limited direction onto the actual one
      A.qFree.multiply(_qa);
      A.free.copy(A.ball).sub(_hv.set(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]).applyQuaternion(A.qFree));
    }
    this.prevElbow[i].copy(outElbow).sub(shoulder);
    this.hasPrev[i] = true;
    this.setLimb(bU, shoulder, outElbow, _pt, -1);
    // forearm: along the bone, rolled with the hand (its +Z toward the palm)
    _hz.set(0, 0, 1).applyQuaternion(qH);
    _el.subVectors(outWrist, outElbow);
    _wr.subVectors(outElbow, _pt); // fallback: away from the pole
    this.pos[bF].copy(outElbow);
    quatFromYZ(_el, _hz, this.quat[bF], _wr);
    return reach;
  }

  // Pole point (_pt) for the current swivel about the shoulder-wrist axis
  // (_ax), limited so the elbow's direction around that axis turns at most
  // ELBOW_MAX_SPEED from last frame's: a folded arm whose axis swings fast
  // would otherwise flip the elbow. Keeps this.swivel consistent.
  elbowPole(i, shoulder, dt) {
    const k = _ax;
    // b0: authored pole direction, perpendicular to the axis
    _e1.copy(_pb).addScaledVector(k, -_pb.dot(k));
    if (_e1.lengthSq() < 1e-10) _e1.set(1, 0, 0).addScaledVector(k, -k.x);
    _e1.normalize();
    _qs.setFromAxisAngle(k, this.swivel[i]);
    _e2.copy(_e1).applyQuaternion(_qs); // wanted direction
    if (this.hasPrev[i] && dt < 0.5) {
      _hv.copy(this.prevElbow[i]).addScaledVector(k, -this.prevElbow[i].dot(k));
      if (_hv.lengthSq() > 1e-8) {
        _hv.normalize();
        const ang = Math.atan2(_wv2.crossVectors(_hv, _e2).dot(k), _hv.dot(_e2));
        const maxA = ELBOW_MAX_SPEED * dt;
        if (Math.abs(ang) > maxA) {
          _qs.setFromAxisAngle(k, Math.sign(ang) * maxA);
          _e2.copy(_hv).applyQuaternion(_qs);
          this.swivel[i] = Math.atan2(_wv2.crossVectors(_e1, _e2).dot(k), _e1.dot(_e2));
        }
      }
    }
    _pt.copy(shoulder).addScaledVector(_e2, 0.5);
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
