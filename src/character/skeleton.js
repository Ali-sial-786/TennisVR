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
import { seedDoubles } from '../core/shape.js';
import { quatFromYZ, quatYPR, quatYPRBuffered, YPR, quatPelvis, quatSpine, quatChest, N, qAxisAngle, qSlerp, qFromUnitVectors, vNormalize, vLerp, vDistance } from './ik.js';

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
const _num = new Float64Array(3);
function wristExcessInto(forearmDir, qHand) {
  vNormalize(_wv.copy(forearmDir)).applyQuaternion(_wq.copy(qHand).invert());
  const a = Math.acos(_wv.y < -1 ? -1 : _wv.y > 1 ? 1 : _wv.y);
  const rr = Math.sqrt(_wv.x * _wv.x + _wv.z * _wv.z);
  if (rr < 1e-9) {
    _num[0] = a > 1 ? 9 : -1;
    return;
  }
  const cb = _wv.x / rr / WRIST_LIMIT.dev;
  const sb = _wv.z / rr / WRIST_LIMIT.flex;
  _num[0] = a * Math.sqrt(cb * cb + sb * sb) - 1;
}

// Two-bone IK like ik.solveTwoBone (same result, the vector maths written
// out), writing the reach ratio to _num[1] instead of returning it. limb: 0
// an arm (upper arm, forearm), 1 a leg (thigh, shin).
const ARM_MIN_R = Math.sqrt(DIM.upperArm ** 2 + DIM.forearm ** 2 - 2 * DIM.upperArm * DIM.forearm * Math.cos(32 * (Math.PI / 180)));
function twoBone(root, target, limb, pole, outMid, outEnd) {
  const l1 = limb === 0 ? DIM.upperArm : DIM.thigh;
  const l2 = limb === 0 ? DIM.forearm : DIM.shin;
  const rx = root.x;
  const ry = root.y;
  const rz = root.z;
  let tx = target.x - rx;
  let ty = target.y - ry;
  let tz = target.z - rz;
  let dist = Math.sqrt(tx * tx + ty * ty + tz * tz);
  if (!(dist > 1e-6)) {
    tx = 0;
    ty = -1;
    tz = 0;
    dist = 1e-6;
  } else {
    const k = 1 / dist;
    tx *= k;
    ty *= k;
    tz *= k;
  }
  const maxR = (l1 + l2) * 0.9995;
  // (an elbow flexes to ~148 deg at most: the wrist stays ARM_MIN_R from the
  // shoulder; the racket rides in the hand, so a too-close target just
  // leaves it a little further out)
  const minR = limb === 0 ? ARM_MIN_R : Math.abs(l1 - l2) + 0.02;
  const d = Math.min(maxR, Math.max(minR, dist));
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  let bx = pole.x - rx;
  let by = pole.y - ry;
  let bz = pole.z - rz;
  let s = -(bx * tx + by * ty + bz * tz);
  bx += tx * s;
  by += ty * s;
  bz += tz * s;
  if (bx * bx + by * by + bz * bz < 1e-10) {
    s = -tz;
    bx = 0 + tx * s;
    by = 0 + ty * s;
    bz = 1 + tz * s;
    if (bx * bx + by * by + bz * bz < 1e-6) {
      s = -tx;
      bx = 1 + tx * s;
      by = 0 + ty * s;
      bz = 0 + tz * s;
    }
  }
  const kb = 1 / (Math.sqrt(bx * bx + by * by + bz * bz) || 1);
  bx *= kb;
  by *= kb;
  bz *= kb;
  outMid.x = rx + tx * x + bx * h;
  outMid.y = ry + ty * x + by * h;
  outMid.z = rz + tz * x + bz * h;
  outEnd.x = rx + tx * d;
  outEnd.y = ry + ty * d;
  outEnd.z = rz + tz * d;
  _num[1] = dist / (l1 + l2);
}

// Scalar swivel search (hundreds of evaluations a frame: plain numbers in a
// typed array, no vector objects). prepareSwivel stores, for one shoulder /
// wrist target / hand orientation: the axis k, the elbow's distance along it
// (x) and from it (h), the reached wrist distance (dc), the pole offset and
// the inverse hand rotation. evalSwivel() writes the wrist excess for an
// elbow swivelled by _P[13] to _num[0] (same geometry as twoBone + wristExcess).
const _P = new Float64Array(18); // ([16], [17]: cos and sin of _P[13], swivelTrig)
// The torso the arms must stay out of (polish pass 2 review: the upper arm or
// the forearm went up to 12 cm through the chest in every stroke; the racket
// pose does not depend on the elbow, so the swivel is free to avoid it). In
// the chest's frame: half width, half depth, centre z every TORSO_DY m from
// TORSO_Y0 up (bodyMesh.js torso's profile), swollen by TORSO_PAD (part of
// the arm's own thickness).
const TORSO_Y0 = -0.3;
const TORSO_DY = 0.05;
const TORSO_PAD = 0.018;
const TORSO = new Float64Array([
  0.184, 0.128, -0.007, 0.177, 0.123, -0.002, 0.172, 0.119, 0.002, 0.17, 0.117, 0.007, 0.172, 0.117, 0.01, 0.176, 0.119, 0.013, 0.182, 0.122, 0.0145, 0.187, 0.124, 0.013, 0.19, 0.122, 0.008, 0.188, 0.117, -0.001, 0.177,
  0.105, -0.011, 0.127, 0.076, -0.023, 0.07, 0.06, -0.026,
  0.062, 0.064, -0.012, 0.066, 0.075, 0.004, // the neck, up to the chin
]);
const TORSO_TOP = TORSO_Y0 + TORSO_DY * 13.999;
const PEN_SCALE = 1 / 0.02; // excess per m inside: a wrist a little past its range shows less than an arm in the chest
// the swivel's circle in the chest's frame: [0..2] its centre (shoulder + k x),
// [3..5] / [6..8] the elbow's offset at 0 / 90 deg, [9..11] the wrist
const _PT = new Float64Array(12);
const _PTS = new Float64Array(3); // the shoulder, chest frame
// how far (m) the point _TP[0..2] (chest frame) is inside the torso, 0
// outside: raises _num[2] to it (numbers through typed arrays, not arguments:
// see N in ik.js)
const _TP = new Float64Array(3);
function torsoDepth() {
  const y = _TP[1];
  if (y <= TORSO_Y0 || y >= TORSO_TOP) return;
  const f = (y - TORSO_Y0) / TORSO_DY;
  const i = Math.floor(f);
  const t = f - i;
  const j = i * 3;
  const a = TORSO[j] + (TORSO[j + 3] - TORSO[j]) * t + TORSO_PAD;
  const b = TORSO[j + 1] + (TORSO[j + 4] - TORSO[j + 1]) * t + TORSO_PAD;
  const u = _TP[0] / a;
  const w = (_TP[2] - TORSO[j + 2] - (TORSO[j + 5] - TORSO[j + 2]) * t) / b;
  const r2 = u * u + w * w;
  if (r2 >= 1) return;
  const d = (1 - Math.sqrt(r2)) * b;
  if (d > _num[2]) _num[2] = d;
}
function prepareTorso(shoulder, qc, c) {
  // pole offset perpendicular to the axis: u0, and v0 = k x u0
  const kx = _P[0];
  const ky = _P[1];
  const kz = _P[2];
  const kp = kx * _P[6] + ky * _P[7] + kz * _P[8];
  let ux = _P[6] - kx * kp;
  let uy = _P[7] - ky * kp;
  let uz = _P[8] - kz * kp;
  let l = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (l < 1e-5 || _P[4] < 0.04) {
    _PT[0] = 9; // (no pole to turn, or an arm all but straight: no check)
    _PT[9] = 9;
    for (let i = 3; i < 9; i++) _PT[i] = 0;
    return;
  }
  l = _P[4] / l;
  ux *= l;
  uy *= l;
  uz *= l;
  _TP[0] = shoulder.x - c.x;
  _TP[1] = shoulder.y - c.y;
  _TP[2] = shoulder.z - c.z;
  toChest(_PTS, 0, qc);
  _TP[0] = ux;
  _TP[1] = uy;
  _TP[2] = uz;
  toChest(_PT, 3, qc);
  _TP[0] = ky * uz - kz * uy;
  _TP[1] = kz * ux - kx * uz;
  _TP[2] = kx * uy - ky * ux;
  toChest(_PT, 6, qc);
  _TP[0] = kx;
  _TP[1] = ky;
  _TP[2] = kz;
  toChest(_PT, 0, qc); // the axis; then the circle's centre and the wrist along it
  for (let i = 0; i < 3; i++) {
    _PT[9 + i] = _PTS[i] + _PT[i] * _P[5];
    _PT[i] = _PTS[i] + _PT[i] * _P[3];
  }
}
// out[o..] = the vector in _TP turned by the inverse of qc
function toChest(out, o, qc) {
  const x = _TP[0];
  const y = _TP[1];
  const z = _TP[2];
  const qx = -qc._x;
  const qy = -qc._y;
  const qz = -qc._z;
  const qw = qc._w;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out[o] = x + qw * tx + qy * tz - qz * ty;
  out[o + 1] = y + qw * ty + qz * tx - qx * tz;
  out[o + 2] = z + qw * tz + qx * ty - qy * tx;
}
function swivelTrig() {
  _P[16] = Math.cos(_P[13]);
  _P[17] = Math.sin(_P[13]);
}
// The deepest of a few points of the arm at swivel _P[13] (rad; swivelTrig
// first) -> _num[2].
function evalTorso() {
  const c = _P[16];
  const s = _P[17];
  const ex = _PT[0] + _PT[3] * c + _PT[6] * s;
  const ey = _PT[1] + _PT[4] * c + _PT[7] * s;
  const ez = _PT[2] + _PT[5] * c + _PT[8] * s;
  _num[2] = 0;
  _TP[0] = ex;
  _TP[1] = ey;
  _TP[2] = ez;
  torsoDepth();
  // the forearm at 30 and 65 %, the upper arm at 70 % (from the shoulder)
  for (let n = 0; n < 2; n++) {
    const f = n === 0 ? 0.3 : 0.65;
    _TP[0] = ex + (_PT[9] - ex) * f;
    _TP[1] = ey + (_PT[10] - ey) * f;
    _TP[2] = ez + (_PT[11] - ez) * f;
    torsoDepth();
  }
  _TP[0] = _PTS[0] + (ex - _PTS[0]) * 0.7;
  _TP[1] = _PTS[1] + (ey - _PTS[1]) * 0.7;
  _TP[2] = _PTS[2] + (ez - _PTS[2]) * 0.7;
  torsoDepth();
}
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
  const kx = _P[0];
  const ky = _P[1];
  const kz = _P[2];
  const px = _P[6];
  const py = _P[7];
  const pz = _P[8];
  // pole offset rotated about k (Rodrigues), then made perpendicular to k
  const c = _P[16];
  const sn = _P[17];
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
    N[2] = t;
    return this.blendN(p);
  }

  // blend with t in N[2] (per-frame callers: see N in ik.js); the lerps and
  // slerps written out / through the N helpers
  blendN(p) {
    const t = N[2];
    if (t <= 0) return this;
    if (t >= 1) return this.copy(p);
    N[0] = t;
    vLerp(this.pelvis, p.pelvis);
    this.pelvisYaw = this.pelvisYaw + (p.pelvisYaw - this.pelvisYaw) * t;
    this.pelvisPitch = this.pelvisPitch + (p.pelvisPitch - this.pelvisPitch) * t;
    this.pelvisBend = this.pelvisBend + (p.pelvisBend - this.pelvisBend) * t;
    this.spineYaw = this.spineYaw + (p.spineYaw - this.spineYaw) * t;
    this.spinePitch = this.spinePitch + (p.spinePitch - this.spinePitch) * t;
    this.spineBend = this.spineBend + (p.spineBend - this.spineBend) * t;
    this.chestYaw = this.chestYaw + (p.chestYaw - this.chestYaw) * t;
    this.chestPitch = this.chestPitch + (p.chestPitch - this.chestPitch) * t;
    this.chestBend = this.chestBend + (p.chestBend - this.chestBend) * t;
    this.headPitch = this.headPitch + (p.headPitch - this.headPitch) * t;
    this.lookWeight = this.lookWeight + (p.lookWeight - this.lookWeight) * t;
    vLerp(this.girdleHit, p.girdleHit);
    vLerp(this.girdleOff, p.girdleOff);
    vLerp(this.racketPos, p.racketPos);
    qSlerp(this.racketQuat, p.racketQuat);
    qSlerp(this.gripQuat, p.gripQuat);
    vLerp(this.hitPole, p.hitPole);
    this.offOnRacket = this.offOnRacket + (p.offOnRacket - this.offOnRacket) * t;
    this.offGripY = this.offGripY + (p.offGripY - this.offGripY) * t;
    qSlerp(this.offGripQuat, p.offGripQuat);
    vLerp(this.offHandPos, p.offHandPos);
    qSlerp(this.offHandQuat, p.offHandQuat);
    vLerp(this.offPole, p.offPole);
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
const _at = new THREE.Vector3();
const _swOut = [0, 0];
const SWIVEL_STEP = 12 * (Math.PI / 180);
const SWIVEL_STEPS = 11; // search +-132 deg of elbow swivel
// the search's angles in its order (0, +1, -1, +2 ... steps, + the current side)
const SWIVEL_COS = new Float64Array(2 * SWIVEL_STEPS + 1);
const SWIVEL_SIN = new Float64Array(2 * SWIVEL_STEPS + 1);
for (let k = 0; k <= 2 * SWIVEL_STEPS; k++) {
  const a = (k & 1 ? 1 : -1) * Math.ceil(k / 2) * SWIVEL_STEP;
  SWIVEL_COS[k] = Math.cos(a);
  SWIVEL_SIN[k] = Math.sin(a);
}
// cost per rad the elbow is taken from where last frame had it (two swivels
// about as good took turns from frame to frame); in a serve, where the
// racket drop had it set off one way round and come back; from this clip time
export const SW_STAY = Object.freeze([0.3, 1.2, -0.35]);
const PSI_RATE = 9; // rad/s: regrip rate while searching nearby
const PSI_FAST = 20; // rad/s: regrip rate toward a distant working grip
const PSI_N = 3; // regrip candidates per side per frame
const PSI_MOVE = 2; // cost per rad of regrip this frame
const PSI_HOME = 0.08; // cost per rad away from the authored grip
const SW_COST = 0.5; // cost per rad of elbow swivel
// bestSwivel's weights, in rad of elbow turn: a wrist at twice its range,
// more past WRIST_SOFT with wristHard on, an arm PEN_SCALE (2 cm) inside the chest.
const WRIST_COST = 1.6;
const WRIST_SOFT = 0.2;
const WRIST_HARD = 10;
const PEN_COST = 1.4;
const SW_TURN = 0.6; // rad: a longer turn of the elbow is checked against the chest
const SW_RATE = 90; // 1/s elbow swivel smoothing
const ELBOW_MAX_SPEED = 24; // rad/s fastest turn of the elbow about the shoulder-wrist axis: the hitting arm in a swing ...
const ELBOW_CALM = 10; // ... and otherwise (polish pass 3: free elbows and knees changed sides within a frame)
const HAND_TURN = 9; // rad/s: fastest a free hand's cup and wrist re-aim change
const FOLD_REACH = 0.5; // wrist closer to the shoulder than this (x arm length) costs
const CUP_TWIST = 100 * (Math.PI / 180); // most the forearm turns to cup a ball
const CUP_TILT_OK = 25 * (Math.PI / 180); // palm this close to facing up is enough
// (wrapAngle(a) = Math.atan2(Math.sin(a), Math.cos(a)) is written out where it
// is used: see N in ik.js)
// body-space offsets as vectors (copied, not .set() from numbers: see N in ik.js)
const V_SPINE = new THREE.Vector3(0, DIM.pelvisToSpine, 0);
const V_CHEST = new THREE.Vector3(0, DIM.spineToChest, 0);
const V_NECK = new THREE.Vector3(DIM.chestToNeck[0], DIM.chestToNeck[1], DIM.chestToNeck[2]);
const HEAD_ROLL = 0.6; // rad
const V_HEAD = new THREE.Vector3(DIM.neckToHead[0], DIM.neckToHead[1], DIM.neckToHead[2]);
const V_SHOULDER_HIT = new THREE.Vector3(DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]);
const V_SHOULDER_OFF = new THREE.Vector3(-DIM.shoulder[0], DIM.shoulder[1], DIM.shoulder[2]);
const V_PALM = new THREE.Vector3(DIM.palm[0], DIM.palm[1], DIM.palm[2]);
const V_BALL_IN_HAND = new THREE.Vector3(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]);
const V_GRIP = new THREE.Vector3(0, RACKET_GRIP_Y, 0);
const V_HEAD_C = new THREE.Vector3(0, RACKET_HEAD_Y, 0);
const V_HIP = [new THREE.Vector3(DIM.hipOffset[0], DIM.hipOffset[1], DIM.hipOffset[2]), new THREE.Vector3(-1 * DIM.hipOffset[0], DIM.hipOffset[1], DIM.hipOffset[2])];

// SkeletonSolver.footQuat with the pitch in N[1]
function footQuatN(foot, out) {
  let vx = foot.dir.x;
  let vy = 0;
  let vz = foot.dir.z;
  if (vx * vx + vy * vy + vz * vz < 1e-8) {
    vx = 0;
    vy = 0;
    vz = 1;
  }
  const k = 1 / (Math.sqrt(vx * vx + vy * vy + vz * vz) || 1);
  vx *= k;
  vy *= k;
  vz *= k;
  N[0] = Math.atan2(vx, vz);
  qAxisAngle(_qYaw, _Y);
  N[0] = N[1];
  qAxisAngle(_qPitch, _X);
  return out.copy(_qYaw).multiply(_qPitch);
}

// _ax = unit direction shoulder -> target (or straight down)
function setAxis(shoulder, target) {
  _ax.subVectors(target, shoulder);
  const axLen = Math.sqrt(_ax.x * _ax.x + _ax.y * _ax.y + _ax.z * _ax.z);
  if (axLen > 1e-6) {
    const k = 1 / axLen;
    _ax.x *= k;
    _ax.y *= k;
    _ax.z *= k;
  } else _ax.set(0, -1, 0);
}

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
const FOOT_DROP = 1.2; // m/s: fastest a foot held up out of reach comes back down
// A leg nears its full stretch softly (second audit: the knee is a sine of
// how much is left, and the last centimetres of a trailing leg took it 7-12
// cm in a frame): from LEG_SOFT m short of LEG_FULL the heel comes up, and
// then the foot, so that hip and ankle only ever close in on it.
const LEG_SOFT = 0.022;
const HANG_RATE = 30; // 1/s: a leg in the air takes its length
const FOOT_RISE = 1.9; // m/s: ... and goes up (the stepper picks it up by then; with the heel rolling up on top, under 4 m/s; a sliding foot under 2)
// heel lift every supporting foot may use (the owner sets JUMP_HEEL[0]
// through a jump's leg drive: up onto the toes before take-off)
export const JUMP_HEEL = new Float64Array(1);
// SkeletonSolver.legDropInto() writes its result here
export const LEG_DROP = new Float64Array(1);
const _feet = [null, null];
export const PELVIS_VMAX = 1.07; // m/s: default pelvis rate limit (1.2 cm a frame at 90 Hz)
// The pelvis follows its height like a weight on legs (second audit: with a
// speed limit alone it went 0, -1, +1 m/s from one frame to the next, 4-6
// hitches a second): a damped spring on the target and the target's own
// speed (smoothed over PELVIS_LEAD s), at most PELVIS_ACC m/s^2.
export const PELVIS_ACC = 28;
export const PELVIS_W = 22; // rad/s
const PELVIS_LEAD = 0.035; // s
const _qPel = new THREE.Quaternion();
const _kc = new THREE.Vector3();
const _ku = new THREE.Vector3();
const _kw = new THREE.Vector3();
const _ka = new THREE.Vector3();
const _fp = new FootState(1);
const _kt = new THREE.Vector3();
const KNEE_TURN = 10; // rad/s: fastest a knee swings round its leg's axis (steadyKnees)
const KNEE_GAP = 0.16; // m between the knee joints (the knees are ~0.12 m thick)

// Chest frame (origin + orientation, body space) for a pose, without the leg
// clamp. Layers use it to place chest-relative keys (racket held in front...).
const _tq = new THREE.Quaternion();
const _tq2 = new THREE.Quaternion();
const _tv = new THREE.Vector3();
export function chestFrame(p, outPos, outQuat) {
  quatPelvis(p, _tq);
  _tv.copy(V_SPINE).applyQuaternion(_tq);
  outPos.copy(p.pelvis).add(_tv);
  quatSpine(p, _tq2);
  _tq.multiply(_tq2);
  _tv.copy(V_CHEST).applyQuaternion(_tq);
  outPos.add(_tv);
  quatChest(p, _tq2);
  return outQuat.copy(_tq).multiply(_tq2);
}

// Shoulder joint (body space) for a pose; side +1 hitting, -1 off.
const _tq3 = new THREE.Quaternion();
export function shoulderOf(p, side, out) {
  const g = side > 0 ? p.girdleHit : p.girdleOff;
  chestFrame(p, out, _tq3);
  _tv.x = side * DIM.shoulder[0] + g.x;
  _tv.y = DIM.shoulder[1] + g.y;
  _tv.z = DIM.shoulder[2] + g.z;
  _tv.applyQuaternion(_tq3);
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
    this.pelvisV = 0; // m/s, now
    this.pelvisTV = 0; // ... the target's, smoothed
    this.pelvisAcc = PELVIS_ACC; // m/s^2 (the owner raises it for a jump)
    this.pelvisW = PELVIS_W; // rad/s
    this.pelvisVMax = PELVIS_VMAX;
    this.prepared = false; // preparePelvis ran for this solve
    this.footPitch = [0, 0]; // foot pitch as drawn (heel lifted to reach)
    this.heelExtra = [0, 0]; // the heel lift added to the stepper's pitch
    this.footLift = [0, 0]; // m a foot is drawn above its target (out of the leg's reach)
    this.support = null; // the feet's support weights (preparePelvis)
    this.knees = [new THREE.Vector3(), new THREE.Vector3()];
    this.hips = [new THREE.Vector3(), new THREE.Vector3()];
    this.ends = [new THREE.Vector3(), new THREE.Vector3()];
    this.kneeDir = [new THREE.Vector3(), new THREE.Vector3()]; // last frame's, from the hip-ankle axis to the knee (steadyKnees)
    this.poles = [new THREE.Vector3(), new THREE.Vector3()];
    this.hang = new Float64Array(2); // m, hip to ankle: the length of a leg in the air (a jump: the feet go with the hips; 0: the foot's own height)
    this.hangW = new Float64Array(2); // 0..1 ... how much of it (gone as the foot comes down)
    this.hangL = new Float64Array(2); // ... eased
    this.ankleErr = [0, 0]; // how far each drawn ankle is from its target (leg too short)
    // wrist limit state: smoothed elbow swivel (rad) per arm, and the excess
    // left after swivel (and, for a free off hand, re-aiming the hand)
    this.swivel = [0, 0];
    // the two-handed backhand (set by the owner): both hands on the handle, the
    // wrists first, whatever the elbows do
    this.wristHard = false;
    this.wristExcess = [0, 0];
    this.dt = 1 / 60; // set by the owner before solve(): swivel smoothing
    this.headYaw = 0; // look direction relative to the chest (see solve)
    this.headLevel = 0.7; // how much of the trunk's lean to a side the neck undoes (up to HEAD_ROLL)
    this.headPitch = 0;
    this.swLast = new Float64Array(2); // rad: the swivel each arm chose last frame
    this.swStay = new Float64Array([SW_STAY[0], 0]); // per arm (the owner raises the hitting one's in a serve; the off arm does without)
    this.psiPlan = 0; // rad: the regrip a serve's contact is planned with ...
    this.psiPull = 0; // ... and the cost per rad the hitting hand is away from it (0: the authored grip is home)
    this.gripHeld = false; // the hitting hand keeps its place on the handle (round a serve's hit: the contact is planned for it)
    this.swinging = false; // a swing is under way (PlayerBody): the hitting elbow may turn fast
    this.offHandQuat0 = new THREE.Quaternion(); // the authored free hand (solve)
    this.lastOff = new THREE.Quaternion(); // the off hand last frame
    this.freeFix = new THREE.Quaternion(); // the free hand's cup and re-aim, last frame's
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
    seedDoubles(this); // (round 9: pelvisVMax widened mid-session, src/core/shape.js)
  }

  // Ankle position for a foot (body space)
  static ankleOf(foot, out) {
    const c = Math.cos(foot.pitch);
    const s = Math.sin(foot.pitch);
    // (0, ankleHeight, -footBall) in the foot frame, pitched about the ball
    const y = DIM.ankleHeight * c + DIM.footBall * s;
    const z = DIM.ankleHeight * s - DIM.footBall * c;
    // out.copy(foot.ball).addScaledVector(foot.dir, z).setY(foot.ball.y + y)
    const b = foot.ball;
    const d = foot.dir;
    const ox = b.x + d.x * z;
    const oz = b.z + d.z * z;
    out.x = ox;
    out.y = b.y + y;
    out.z = oz;
    return out;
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
    SkeletonSolver.legDropInto(p, ankles, pelvisQuat, support, feet);
    return LEG_DROP[0];
  }
  // legDrop with the result in LEG_DROP[0] (per-frame callers: see N in ik.js)
  static legDropInto(p, ankles, pelvisQuat, support, feet) {
    const legMax = LEG_REACH;
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const w = support ? support[i] : 1;
      if (!(w > 0)) continue;
      const side = i === 0 ? 1 : -1;
      _hip.copy(V_HIP[i]).applyQuaternion(pelvisQuat).add(p.pelvis);
      const a = ankles[i];
      let dx = _hip.x - a.x;
      let dz = _hip.z - a.z;
      let maxY = a.y + Math.sqrt(Math.max(0, legMax * legMax - dx * dx - dz * dz));
      if (feet) {
        const f = feet[i];
        // how far the ankle trails the hip along the foot
        const behind = dx * f.dir.x + dz * f.dir.z;
        let u = (behind - 0.1) / 0.3; // smooth01, written out
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const allow = Math.max(HEEL_REACH * (u * u * (3 - 2 * u)), JUMP_HEEL[0]);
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
    LEG_DROP[0] = drop;
  }

  // Final pelvis height for this frame (sets this.pelvisY): the layers'
  // height, lowered so the supporting legs reach their feet, never below
  // PELVIS_FLOOR, and rate-limited to this.pelvisVMax (m/s). The limiter has
  // no lag while the target moves slower than that, so authored motion
  // (knee bends, the serve's leg drive) is followed exactly; what it removes
  // is any step a layer change or a foot landing would put into one frame.
  // snap: take the target as is (first frame, teleport). The frame time is
  // this.dt (set by the owner). (Returns nothing: read this.pelvisY. A
  // double passed to or returned from a call is boxed, see N in ik.js.)
  preparePelvis(p, footHit, footOff, support, snap) {
    const dt = this.dt;
    SkeletonSolver.ankleOf(footHit, this.ankles[0]);
    SkeletonSolver.ankleOf(footOff, this.ankles[1]);
    quatPelvis(p, _qPel);
    this.support = support;
    _feet[0] = footHit;
    _feet[1] = footOff;
    SkeletonSolver.legDropInto(p, this.ankles, _qPel, support, _feet);
    // (max, not `if (t < F) t = F`: a bare constant as a phi input is boxed)
    const target = Math.max(p.pelvis.y - LEG_DROP[0], PELVIS_FLOOR);
    const last = this.pelvisTarget;
    this.pelvisTarget = target;
    if (snap || !this.pelvisInit || !(dt > 0)) {
      if (snap || !this.pelvisInit) {
        this.pelvisY = target;
        this.pelvisV = this.pelvisTV = 0;
      }
      this.pelvisInit = true;
      return;
    }
    const m = this.pelvisVMax;
    let tv = (target - last) / dt;
    tv = tv > m ? m : tv < -m ? -m : tv;
    this.pelvisTV += (tv - this.pelvisTV) * (1 - Math.exp(-dt / PELVIS_LEAD));
    // (the spring's speed for the next step, solved implicitly: steady at
    // any frame rate)
    const v0 = this.pelvisV;
    const w = this.pelvisW;
    let v = (v0 + dt * (w * w * (target - this.pelvisY) + 2 * w * this.pelvisTV)) / (1 + 2 * w * dt + w * w * dt * dt);
    const a = this.pelvisAcc * dt;
    v = v > v0 + a ? v0 + a : v < v0 - a ? v0 - a : v;
    v = v > m ? m : v < -m ? -m : v;
    this.pelvisV = v;
    this.pelvisY += v * dt;
  }

  static footQuat(foot, out, pitch = foot.pitch) {
    N[1] = pitch;
    return footQuatN(foot, out);
  }

  // headYaw/headPitch: look direction relative to the chest (already
  // limited). Per-frame owners leave them out and set this.headYaw /
  // this.headPitch instead (doubles passed as arguments are boxed).
  solve(p, footHit, footOff, headYaw, headPitch) {
    if (headYaw !== undefined) this.headYaw = headYaw;
    if (headPitch !== undefined) this.headPitch = headPitch;
    const pos = this.pos;
    const quat = this.quat;

    // --- feet first: the pelvis may not sit higher than the legs can reach
    // (the owner normally ran preparePelvis with the feet's support weights
    // and its frame time; standalone use: both feet support, no limiter)
    if (!this.prepared) this.preparePelvis(p, footHit, footOff, null, true);
    this.prepared = false;
    quatPelvis(p, quat[BONE.pelvis]);
    pos[BONE.pelvis].copy(p.pelvis);
    pos[BONE.pelvis].y = this.pelvisY;

    // --- trunk FK
    const P = pos[BONE.pelvis];
    const QP = quat[BONE.pelvis];
    quatSpine(p, _q);
    quat[BONE.spine].copy(QP).multiply(_q);
    pos[BONE.spine].copy(V_SPINE).applyQuaternion(QP).add(P);
    quatChest(p, _q);
    quat[BONE.chest].copy(quat[BONE.spine]).multiply(_q);
    pos[BONE.chest].copy(V_CHEST).applyQuaternion(quat[BONE.spine]).add(pos[BONE.spine]);
    const C = pos[BONE.chest];
    const QC = quat[BONE.chest];
    // twist helpers (see BONE.waist / BONE.belly)
    pos[BONE.waist].copy(pos[BONE.spine]);
    quat[BONE.waist].copy(QP).slerp(quat[BONE.spine], 0.5);
    pos[BONE.belly].copy(C);
    quat[BONE.belly].copy(quat[BONE.spine]).slerp(QC, 0.5);
    // neck takes 40% of the look, head the rest; the head ends up turned
    // exactly headYaw, then pitched headPitch on the chest (the neck's
    // pitch is undone before the head's yaw: yaw, pitch, yaw, pitch would
    // add up to more turn than asked - ~89 deg for 75 with the chin down)
    // The eyes stay about level: the neck takes back some of the trunk's lean
    // to a side (the head used to be tipped with it, as on a stick).
    YPR[0] = this.headYaw;
    YPR[1] = this.headPitch;
    YPR[2] = 0;
    quatYPRBuffered(_q);
    _q.premultiply(QC);
    const up = 1 - 2 * (_q._x * _q._x + _q._z * _q._z); // the crown's height, the right ear's
    let roll = Math.atan2(2 * (_q._x * _q._y + _q._z * _q._w), up < 0.3 ? 0.3 : up) * this.headLevel;
    roll = HEAD_ROLL * Math.tanh(roll / HEAD_ROLL);
    YPR[0] = this.headYaw * 0.4;
    YPR[1] = this.headPitch * 0.4;
    YPR[2] = roll * 0.4;
    quatYPRBuffered(_q);
    quat[BONE.neck].copy(QC).multiply(_q);
    pos[BONE.neck].copy(V_NECK).applyQuaternion(QC).add(C);
    YPR[0] = this.headYaw;
    YPR[1] = this.headPitch;
    YPR[2] = roll;
    quatYPRBuffered(_q);
    quat[BONE.head].copy(QC).multiply(_q);
    pos[BONE.head].copy(V_HEAD).applyQuaternion(quat[BONE.neck]).add(pos[BONE.neck]);

    // --- shoulders
    this.shoulderHit.copy(V_SHOULDER_HIT).add(p.girdleHit).applyQuaternion(QC).add(C);
    this.shoulderOff.copy(V_SHOULDER_OFF).add(p.girdleOff).applyQuaternion(QC).add(C);

    // --- hitting arm: hand follows the racket. To keep the wrist inside its
    // range the hand may turn about the handle (psi, a regrip) and the elbow
    // swivel; the racket pose itself is untouched.
    const A0 = this.arm[0];
    A0.R.copy(p.racketQuat);
    A0.G.copy(p.gripQuat);
    A0.grip.copy(p.racketPos);
    A0.w = 1;
    this.armIK(0, this.shoulderHit, p.hitPole, this.elbowHit, _v2); // sets this.hitReach
    const qHand = quat[BONE.handHit];
    pos[BONE.handHit].copy(_v2);
    // racket rides in the actual hand (identical to the target when reachable;
    // the palm point lies on the racket axis whatever psi is)
    this.racketQuat.copy(p.racketQuat);
    _v.copy(V_PALM).applyQuaternion(qHand).add(_v2); // grip point
    this.racketOrigin.copy(_v).addScaledVector(_v3.copy(V_GRIP).applyQuaternion(this.racketQuat), -1);
    this.racketHead.copy(V_HEAD_C).applyQuaternion(this.racketQuat).add(this.racketOrigin);

    // --- off arm: free target (ball point) or a hold on the racket
    const ow = p.offOnRacket;
    const w = ow < 0 ? 0 : ow > 1 ? 1 : ow;
    const A1 = this.arm[1];
    A1.w = w;
    A1.qFree.copy(p.offHandQuat);
    this.offHandQuat0 = p.offHandQuat;
    this.lastOff.copy(quat[BONE.handOff]);
    A1.ball.copy(p.offHandPos);
    A1.free.copy(p.offHandPos).sub(_v.copy(V_BALL_IN_HAND).applyQuaternion(A1.qFree));
    if (w > 0) {
      A1.R.copy(this.racketQuat);
      A1.G.copy(p.offGripQuat);
      A1.grip.x = 0;
      A1.grip.y = p.offGripY;
      A1.grip.z = 0;
      A1.grip.applyQuaternion(this.racketQuat).add(this.racketOrigin);
    }
    this.armIK(1, this.shoulderOff, p.offPole, this.elbowOff, _v2); // sets this.offReach
    pos[BONE.handOff].copy(_v2);
    this.ballPoint.copy(V_BALL_IN_HAND).applyQuaternion(quat[BONE.handOff]).add(_v2);

    // --- legs
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const foot = i === 0 ? footHit : footOff;
      _hip.copy(V_HIP[i]).applyQuaternion(QP).add(P);
      const a = this.ankles[i];
      // a leg that cannot reach its foot (the pelvis is held up by the floor
      // or the rate limit) rolls the foot up onto its toes about the ball of
      // the foot, which stays where it is planted
      // (feet that bear weight only; the extra lift is rate-limited so the
      // drawn ankle never jumps)
      // (distances through vDistance -> N[3]: see N in ik.js)
      let need = foot.pitch;
      const sup = this.support ? this.support[i] : 1;
      vDistance(_hip, a);
      // (how long the leg is to be: its own length closed in on softly)
      let len = N[3];
      const soft = LEG_FULL - LEG_SOFT;
      if (len > soft) len = soft + LEG_SOFT * (1 - Math.exp((soft - len) / LEG_SOFT));
      // (also a foot about to land: its heel comes up before it touches
      // down, so it lands on its toes instead of the ankle catching up -
      // sliding - after it is planted)
      if (sup > 0.05 && N[3] > len + 1e-5 && need < HEEL_MAX) {
        _fp.ball.copy(foot.ball);
        _fp.dir.copy(foot.dir);
        _fp.pitch = HEEL_MAX;
        SkeletonSolver.ankleOf(_fp, _ka);
        vDistance(_hip, _ka);
        if (N[3] <= len) {
          let lo = need;
          let hi = _fp.pitch; // = HEEL_MAX (a bare constant as a phi input is boxed)
          for (let it = 0; it < 9; it++) {
            _fp.pitch = (lo + hi) * 0.5;
            SkeletonSolver.ankleOf(_fp, _ka);
            vDistance(_hip, _ka);
            if (N[3] > len) lo = _fp.pitch;
            else hi = _fp.pitch;
          }
          need = hi;
        } else {
          // cannot reach at all: the lift that brings the ankle closest
          vDistance(_hip, a);
          let bestD = N[3];
          const p0 = need;
          for (let k = 1; k <= 4; k++) {
            _fp.pitch = p0 + ((HEEL_MAX - p0) * k) / 4;
            SkeletonSolver.ankleOf(_fp, _ka);
            vDistance(_hip, _ka);
            const d = N[3];
            if (d < bestD) {
              bestD = d;
              need = _fp.pitch;
            }
          }
        }
      }
      let extra = need - foot.pitch;
      if (sup < 0.6) extra *= sup / 0.6;
      if (this.dt < 0.5) {
        // clamp(extra, lo, hi), written out
        const lo = this.heelExtra[i] - HEEL_RATE * this.dt;
        const hi = this.heelExtra[i] + 1.5 * HEEL_RATE * this.dt;
        extra = extra < lo ? lo : extra > hi ? hi : extra;
      }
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
      // still out of the leg's reach (the hips are carried away faster than
      // the foot can step, or held up while it lands): the foot comes up off
      // the court above where it is planted rather than being dragged along
      // it toward the hip (a slide); the stepper sees the miss (ankleErr,
      // measured to the planted ankle) and steps it
      // (it comes back down at most FOOT_DROP, a landing, and goes up at
      // most FOOT_RISE: not a pop)
      _at.copy(a);
      let lift = 0;
      vDistance(_hip, a);
      if (N[3] > len + 1e-5) {
        const hx = _hip.x - a.x;
        const hz = _hip.z - a.z;
        const h2 = hx * hx + hz * hz;
        const r2 = len * len;
        if (h2 < r2) {
          const y = _hip.y - Math.sqrt(r2 - h2) - a.y;
          if (y > 0) lift = y;
        }
      }
      if (this.dt < 0.5) {
        const down = this.footLift[i] - FOOT_DROP * this.dt;
        if (down > lift) lift = down;
        const up = this.footLift[i] + FOOT_RISE * this.dt;
        if (up < lift) lift = up;
      }
      lift = lift > 0.3 ? 0.3 : lift;
      if (this.hang[i] > 0) lift *= 1 - this.hangW[i];
      this.footLift[i] = lift;
      _at.y += lift;
      if (this.hang[i] > 0) {
        this.hangL[i] += (this.hang[i] - this.hangL[i]) * (1 - Math.exp(-HANG_RATE * this.dt));
        const hx = _hip.x - _at.x;
        const hz = _hip.z - _at.z;
        const h2 = this.hangL[i] * this.hangL[i] - hx * hx - hz * hz;
        const y = _hip.y - Math.sqrt(h2 > 0 ? h2 : 0) - _at.y;
        if (y > 0) _at.y += y * this.hangW[i];
      }
      twoBone(_hip, _at, 1, _pole, _mid, _end);
      vDistance(_end, a);
      this.ankleErr[i] = N[3];
      if (_mid.y < KNEE_FLOOR) this.liftKnee(side, _hip, _end, _mid, _pole);
      this.knees[i].copy(_mid);
      this.hips[i].copy(_hip);
      this.ends[i].copy(_end);
      this.poles[i].copy(_pole);
      if (!(this.hang[i] > 0)) {
        vDistance(_hip, _end);
        this.hangL[i] = N[3];
      }
    }
    // the knees never meet: closer than KNEE_GAP, each turns about its own
    // hip-ankle axis away from the other (the feet stay where they are)
    this.separateKnees();
    this.steadyKnees();
    for (let i = 0; i < 2; i++) {
      const foot = i === 0 ? footHit : footOff;
      const bT = i === 0 ? BONE.thighHit : BONE.thighOff;
      this.setLimb(bT, this.hips[i], this.knees[i], this.poles[i], 1);
      this.setLimb(bT + 1, this.knees[i], this.ends[i], this.poles[i], 1);
      // foot at the reached ankle
      pos[bT + 2].copy(this.ends[i]);
      N[1] = this.footPitch[i];
      footQuatN(foot, quat[bT + 2]);
    }
  }

  // The knees swing round their hip-ankle axes at most KNEE_TURN: whichever
  // rule above moved one to the other side, it gets there like a leg.
  steadyKnees() {
    const lim = KNEE_TURN * this.dt;
    for (let i = 0; i < 2; i++) {
      const hip = this.hips[i];
      const knee = this.knees[i];
      const D = this.kneeDir[i];
      _ka.subVectors(this.ends[i], hip);
      vNormalize(_ka);
      _kw.subVectors(knee, hip);
      const s = _kw.x * _ka.x + _kw.y * _ka.y + _kw.z * _ka.z;
      _kc.x = hip.x + _ka.x * s;
      _kc.y = hip.y + _ka.y * s;
      _kc.z = hip.z + _ka.z * s;
      _kw.subVectors(knee, _kc);
      const h = Math.sqrt(_kw.x * _kw.x + _kw.y * _kw.y + _kw.z * _kw.z);
      if (h < 1e-5) continue;
      let k = 1 / h;
      _kw.x *= k;
      _kw.y *= k;
      _kw.z *= k;
      // last frame's direction, square to today's axis
      const da = D.x * _ka.x + D.y * _ka.y + D.z * _ka.z;
      _ku.x = D.x - _ka.x * da;
      _ku.y = D.y - _ka.y * da;
      _ku.z = D.z - _ka.z * da;
      const l = Math.sqrt(_ku.x * _ku.x + _ku.y * _ku.y + _ku.z * _ku.z);
      if (l > 0.2 && this.dt < 0.5) {
        k = 1 / l;
        _ku.x *= k;
        _ku.y *= k;
        _ku.z *= k;
        _kt.crossVectors(_ka, _ku);
        const th = Math.atan2(_kw.x * _kt.x + _kw.y * _kt.y + _kw.z * _kt.z, _kw.x * _ku.x + _kw.y * _ku.y + _kw.z * _ku.z);
        if (th > lim || th < -lim) {
          const a = th > 0 ? lim : -lim;
          const c = Math.cos(a);
          const sn = Math.sin(a);
          _kw.x = _ku.x * c + _kt.x * sn;
          _kw.y = _ku.y * c + _kt.y * sn;
          _kw.z = _ku.z * c + _kt.z * sn;
          knee.x = _kc.x + _kw.x * h;
          knee.y = _kc.y + _kw.y * h;
          knee.z = _kc.z + _kw.z * h;
          this.poles[i].copy(knee).add(_kw);
        }
      }
      D.x = _kw.x;
      D.y = _kw.y;
      D.z = _kw.z;
    }
  }

  separateKnees() {
    const K = this.knees;
    vDistance(K[0], K[1]);
    const d0 = N[3];
    if (d0 >= KNEE_GAP) return;
    // away from the other knee; (nearly) coincident: along the pelvis's
    // lateral axis
    _ku.subVectors(K[0], K[1]);
    if (d0 < 1e-4) _ku.set(1, 0, 0).applyQuaternion(this.quat[BONE.pelvis]);
    _ku.y = 0;
    if (_ku.x * _ku.x + _ku.y * _ku.y + _ku.z * _ku.z < 1e-8) return;
    vNormalize(_ku);
    const push = (KNEE_GAP - d0) * 0.5;
    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? 1 : -1;
      const knee = K[i];
      const hip = this.hips[i];
      _ka.subVectors(this.ends[i], hip);
      const L = Math.sqrt(_ka.x * _ka.x + _ka.y * _ka.y + _ka.z * _ka.z);
      if (L < 1e-6) continue;
      let k = 1 / L;
      _ka.x *= k;
      _ka.y *= k;
      _ka.z *= k;
      _kw.subVectors(knee, hip);
      const s = _kw.x * _ka.x + _kw.y * _ka.y + _kw.z * _ka.z;
      _kc.x = hip.x + _ka.x * s;
      _kc.y = hip.y + _ka.y * s;
      _kc.z = hip.z + _ka.z * s;
      _kw.subVectors(knee, _kc);
      const h = Math.sqrt(_kw.x * _kw.x + _kw.y * _kw.y + _kw.z * _kw.z);
      if (h < 0.02) continue;
      // the knee's tangent on its circle about the axis, and the turn that
      // moves it `push` along the away direction
      _kt.crossVectors(_ka, _kw);
      k = 1 / h;
      _kt.x *= k;
      _kt.y *= k;
      _kt.z *= k;
      const along = (_kt.x * _ku.x + _kt.y * _ku.y + _kt.z * _ku.z) * sgn;
      if (Math.abs(along) < 0.15) continue;
      let th = (push / along) / h;
      th = th < -0.6 ? -0.6 : th > 0.6 ? 0.6 : th;
      const c = Math.cos(th);
      const sn = Math.sin(th);
      _kw.x *= k;
      _kw.y *= k;
      _kw.z *= k;
      const hc = h * c;
      const hs = h * sn;
      knee.x = _kc.x + _kw.x * hc + _kt.x * hs;
      knee.y = _kc.y + _kw.y * hc + _kt.y * hs;
      knee.z = _kc.z + _kw.z * hc + _kt.z * hs;
      if (knee.y < KNEE_FLOOR) knee.y = Math.max(knee.y, KNEE_FLOOR - 0.02);
      this.poles[i].copy(knee).sub(_kc).add(knee);
    }
  }

  // Knee about to touch the court (a deep lunge): turn it about the
  // hip-ankle axis, outward, until it clears KNEE_FLOOR (or as high as it
  // goes). Rewrites knee and pole (a point on the side the knee bends to).
  liftKnee(side, hip, ankle, knee, pole) {
    _ka.subVectors(ankle, hip);
    const L = Math.sqrt(_ka.x * _ka.x + _ka.y * _ka.y + _ka.z * _ka.z);
    if (L < 1e-6) return;
    let k = 1 / L;
    _ka.x *= k;
    _ka.y *= k;
    _ka.z *= k;
    _ku.subVectors(knee, hip);
    const s = _ku.x * _ka.x + _ku.y * _ka.y + _ku.z * _ka.z;
    _kc.x = hip.x + _ka.x * s; // circle centre
    _kc.y = hip.y + _ka.y * s;
    _kc.z = hip.z + _ka.z * s;
    _ku.subVectors(knee, _kc);
    const h = Math.sqrt(_ku.x * _ku.x + _ku.y * _ku.y + _ku.z * _ku.z);
    if (h < 1e-6) return;
    k = 1 / h;
    _ku.x *= k;
    _ku.y *= k;
    _ku.z *= k;
    _kw.crossVectors(_ka, _ku); // knee(th) = c + h (cos th u + sin th w)
    const A = _ku.y;
    const B = _kw.y;
    const Rr = Math.sqrt(A * A + B * B);
    if (Rr < 1e-6) return;
    const kk = (KNEE_FLOOR - _kc.y) / h;
    const base = Math.atan2(B, A); // the highest knee
    let th;
    if (kk >= Rr) th = base;
    else {
      const r = kk / Rr;
      const off = Math.acos(r < -1 ? -1 : r > 1 ? 1 : r);
      const a1 = base - off;
      const a2 = base + off;
      const t1 = Math.atan2(Math.sin(a1), Math.cos(a1)); // wrapAngle
      const t2 = Math.atan2(Math.sin(a2), Math.cos(a2));
      // the solution nearest to where the knee was (polish pass 3: the side
      // changed from one frame to the next), else the one that turns it
      // outward (body +x side * side)
      const D = this.kneeDir[side > 0 ? 0 : 1];
      const on = D.x * D.x + D.y * D.y + D.z * D.z > 0.5 && this.dt < 0.5;
      const dx = on ? D.x : side;
      const dy = on ? D.y : 0;
      const dz = on ? D.z : 0;
      const c1 = Math.cos(t1);
      const s1 = Math.sin(t1);
      const c2 = Math.cos(t2);
      const s2 = Math.sin(t2);
      const x1 = (c1 * _ku.x + s1 * _kw.x) * dx + (c1 * _ku.y + s1 * _kw.y) * dy + (c1 * _ku.z + s1 * _kw.z) * dz;
      const x2 = (c2 * _ku.x + s2 * _kw.x) * dx + (c2 * _ku.y + s2 * _kw.y) * dy + (c2 * _ku.z + s2 * _kw.z) * dz;
      th = x1 >= x2 ? t1 : t2;
    }
    const hc = h * Math.cos(th);
    const hs = h * Math.sin(th);
    knee.x = _kc.x + _ku.x * hc + _kw.x * hs;
    knee.y = _kc.y + _ku.y * hc + _kw.y * hs;
    knee.z = _kc.z + _ku.z * hc + _kw.z * hs;
    pole.copy(knee).sub(_kc).add(knee);
  }

  // q.slerp(b, N[0]), or the long way round when that lands nearer to the off
  // hand of last frame
  slerpHand(q, b) {
    const w = N[0];
    const L = this.lastOff;
    const x = q._x;
    const y = q._y;
    const z = q._z;
    const v = q._w;
    const d = x * b._x + y * b._y + z * b._z + v * b._w;
    qSlerp(q, b);
    let n = q._x * L._x + q._y * L._y + q._z * L._z + q._w * L._w;
    n = n < 0 ? -n : n;
    if (n > 0.985 || d < -0.999 || d > 0.999) return;
    const th = Math.acos(d < 0 ? d : -d);
    const si = Math.sin(th);
    const s0 = Math.sin((1 - w) * th) / si;
    const s1 = ((d < 0 ? 1 : -1) * Math.sin(w * th)) / si;
    const qx = x * s0 + b._x * s1;
    const qy = y * s0 + b._y * s1;
    const qz = z * s0 + b._z * s1;
    const qw = v * s0 + b._w * s1;
    let m = qx * L._x + qy * L._y + qz * L._z + qw * L._w;
    m = m < 0 ? -m : m;
    if (m <= n) return;
    q._x = qx;
    q._y = qy;
    q._z = qz;
    q._w = qw;
    q._onChangeCallback();
  }

  // Hand orientation and wrist target of arm i for a regrip angle (the
  // hand turned about the racket axis; ignored for a free hand).
  // (psi is read from _P[14]: doubles passed as arguments get boxed)
  handFor(i, outQ, outT) {
    const A = this.arm[i];
    if (A.w > 0) {
      N[0] = _P[14];
      qAxisAngle(_hq, _Y);
      outQ.copy(A.R).multiply(_hq).multiply(_hq2.copy(A.G).invert());
      outT.copy(A.grip).sub(_hv.copy(V_PALM).applyQuaternion(outQ));
      if (A.w < 1) {
        // outT.sub(A.free).multiplyScalar(A.w).add(A.free), outQ = slerp(qFree, outQ, w)
        const w = A.w;
        outT.sub(A.free);
        outT.x *= w;
        outT.y *= w;
        outT.z *= w;
        outT.add(A.free);
        _hq.copy(outQ);
        N[0] = w;
        // (free and on the racket can be half a turn apart: whichever way
        // round is nearer to last frame's hand, or it flips on the way)
        outQ.copy(A.qFree);
        if (i === 1 && this.dt < 0.5) this.slerpHand(outQ, _hq);
        else qSlerp(outQ, _hq);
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
    setAxis(shoulder, target);
    prepareSwivel(shoulder, target, q, _pb);
    prepareTorso(shoulder, this.quat[BONE.chest], this.pos[BONE.chest]);
    let best = 0;
    let bestE = Infinity;
    let bestC = Infinity;
    const hard = this.wristHard;
    const wc = hard ? 4 : WRIST_COST;
    const pc = hard ? 3 : PEN_COST;
    const s0 = this.swivel[i] >= 0 ? 1 : -1;
    for (let k = 0; k <= 2 * SWIVEL_STEPS; k++) {
      const a = k === 0 ? 0 : (k & 1 ? s0 : -s0) * Math.ceil(k / 2) * SWIVEL_STEP;
      // the least of: how far the elbow leaves its authored side, how far the
      // wrist is past its range, how deep the arm is in the chest. (It used
      // to be the first angle inside the range: an elbow thrown up level
      // with the shoulder to spare a wrist a few degrees)
      const away = a < 0 ? -a : a;
      if (away >= bestC) break; // (they only get further)
      const stay = a - this.swLast[i];
      const turn = away + (stay < 0 ? -stay : stay) * this.swStay[i];
      if (turn >= bestC) continue;
      _P[13] = a; // (doubles passed as arguments get boxed)
      _P[16] = SWIVEL_COS[k];
      _P[17] = s0 * SWIVEL_SIN[k];
      evalSwivel();
      const w = _num[0] > 0 ? _num[0] : 0;
      if (turn + w * wc >= bestC) continue; // (the chest can only add to it)
      evalTorso();
      const e = _num[0] <= 0 && _num[2] <= 0 ? _num[0] : w + _num[2] * PEN_SCALE;
      const c = turn + w * wc + (hard && w > WRIST_SOFT ? (w - WRIST_SOFT) * WRIST_HARD : 0) + _num[2] * PEN_SCALE * pc;
      if (c < bestC - 1e-6) {
        best = a;
        bestE = e;
        bestC = c;
      }
    }
    if (best !== 0 && bestE <= 0) {
      // refine toward the authored elbow
      let lo = best - Math.sign(best) * SWIVEL_STEP;
      let hi = best;
      for (let it = 0; it < 3; it++) {
        const mid = (lo + hi) / 2;
        _P[13] = mid;
        swivelTrig();
        evalSwivel();
        evalTorso();
        if (_num[0] <= 0 && _num[2] <= 0) hi = mid;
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
  // Writes both arm bones and the hand bone's orientation, and the reach
  // (|shoulder - wrist target| / arm length) to this.hitReach / offReach.
  // (No double crosses a call here: helpers take scalars through _P / N and
  // hand them back through _num / N, see N in ik.js.)
  armIK(i, shoulder, poleDir, outElbow, outWrist) {
    const A = this.arm[i];
    const bU = i === 0 ? BONE.upperArmHit : BONE.upperArmOff;
    const bF = bU + 1;
    const qH = this.quat[bU + 2];
    vNormalize(_pb.copy(poleDir)).multiplyScalar(0.5); // pole offset from the shoulder
    const lmax = (DIM.upperArm + DIM.forearm) * 0.9995;
    const dt = Math.max(0, this.dt);
    // 1. regrip angle and swivel
    const psi0 = this.psi[i];
    const step = A.w > 0 && !(i === 0 && this.gripHeld) ? Math.min(Math.PI, PSI_RATE * dt) / PSI_N : 0;
    // (try toward the authored grip first, or the one the contact is planned
    // with: a serve's arm works with two, half a turn apart, but only one of
    // them reaches the ball)
    const plan = i === 0 && this.psiPull > 0 ? this.psiPlan : 0;
    const pull = i === 0 && this.psiPull > 0 ? this.psiPull : PSI_HOME;
    const home = Math.atan2(Math.sin(psi0 - plan), Math.cos(psi0 - plan)) > 0 ? -1 : 1;
    let bestCost = Infinity;
    let bestPsi = psi0;
    let bestSw = this.swivel[i];
    for (let k = 0; k <= (step > 0 ? 2 * PSI_N : 0); k++) {
      const d = k === 0 ? 0 : (k & 1 ? home : -home) * Math.ceil(k / 2) * step;
      const cand = psi0 + d;
      const base = PSI_MOVE * Math.abs(d) + pull * Math.abs(Math.atan2(Math.sin(cand - plan), Math.cos(cand - plan)));
      if (base >= bestCost) continue;
      _P[14] = cand;
      this.handFor(i, _qc, _tc);
      vDistance(_tc, shoulder);
      const dS = N[3];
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
    if (bestCost >= 10 && A.w > 0 && dt > 0 && step > 0) {
      // stuck outside the range: head for the nearest regrip that works (the
      // one nearest to the planned grip, on the way into a planned contact)
      const goal = i === 0 && this.psiPull > 0 ? plan - psi0 : 0;
      let bestD = Infinity;
      let bestG = Infinity;
      for (let k = 1; k < 12; k++) {
        const a = (k * Math.PI) / 6;
        const d = Math.atan2(Math.sin(a), Math.cos(a));
        const g = Math.abs(Math.atan2(Math.sin(d - goal), Math.cos(d - goal)));
        if (g >= bestG) continue;
        _P[14] = psi0 + d;
        this.handFor(i, _qc, _tc);
        vDistance(_tc, shoulder);
        if (N[3] > lmax) continue;
        if (this.bestSwivel(i, shoulder, _tc, _qc)[1] <= 0) {
          bestD = d;
          bestG = g;
        }
      }
      if (bestD < Infinity) {
        const mv = Math.sign(bestD) * Math.min(Math.abs(bestD), PSI_FAST * dt);
        bestPsi = psi0 + mv;
        _P[14] = bestPsi;
        this.handFor(i, _qc, _tc);
        bestSw = this.bestSwivel(i, shoulder, _tc, _qc)[0];
      }
    }
    this.psi[i] = Math.atan2(Math.sin(bestPsi), Math.cos(bestPsi));
    this.swLast[i] = bestSw;
    // smooth the swivel (elbowPole also limits how fast the elbow turns)
    // (the short way round, unless it leads through the chest: then the elbow
    // comes over the other way)
    const sw0 = this.swivel[i];
    let dsw = Math.atan2(Math.sin(bestSw - sw0), Math.cos(bestSw - sw0));
    if ((dsw > SW_TURN || dsw < -SW_TURN) && dt < 0.5) {
      _P[14] = this.psi[i];
      this.handFor(i, _qc, _tc);
      prepareSwivel(shoulder, _tc, _qc, _pb);
      prepareTorso(shoulder, this.quat[BONE.chest], this.pos[BONE.chest]);
      const lw = dsw > 0 ? dsw - 2 * Math.PI : dsw + 2 * Math.PI;
      let near = 0;
      let round = 0;
      for (let n = 1; n < 6; n++) {
        _P[13] = sw0 + (dsw * n) / 6;
        swivelTrig();
        evalTorso();
        if (_num[2] > near) near = _num[2];
        _P[13] = sw0 + (lw * n) / 6;
        swivelTrig();
        evalTorso();
        if (_num[2] > round) round = _num[2];
      }
      if (near > 0.015 && round < 0.5 * near) dsw = lw > 2.4 ? 2.4 : lw < -2.4 ? -2.4 : lw;
    }
    const sw1 = sw0 + dsw * (1 - Math.exp(-SW_RATE * dt));
    this.swivel[i] = Math.atan2(Math.sin(sw1), Math.cos(sw1));
    // 2. solve; a free hand gets the cup turn and re-aim passes
    const free = 1 - A.w;
    let reach = 0;
    for (let pass = 0; pass < 3; pass++) {
      _P[14] = this.psi[i];
      this.handFor(i, qH, _tc);
      setAxis(shoulder, _tc);
      this.elbowPole(i, shoulder);
      twoBone(shoulder, _tc, 0, _pt, outElbow, outWrist);
      reach = _num[1];
      _fd.subVectors(outWrist, outElbow);
      wristExcessInto(_fd, qH);
      const ex = _num[0];
      this.wristExcess[i] = ex;
      if (!(free > 0) || pass === 2) break;
      vNormalize(_fd);
      if (pass === 0 && this.offCup > 0) {
        // palm up under the ball: turn the free hand about the forearm
        _hz.set(0, 0, 1).applyQuaternion(A.qFree);
        // _hz.addScaledVector(_fd, -_hz.dot(_fd)); _e1.copy(_UP).addScaledVector(_fd, -_fd.y)
        let s = -(_hz.x * _fd.x + _hz.y * _fd.y + _hz.z * _fd.z);
        _hz.x += _fd.x * s;
        _hz.y += _fd.y * s;
        _hz.z += _fd.z * s;
        s = -_fd.y;
        _e1.x = _UP.x + _fd.x * s;
        _e1.y = _UP.y + _fd.y * s;
        _e1.z = _UP.z + _fd.z * s;
        if (_hz.x * _hz.x + _hz.y * _hz.y + _hz.z * _hz.z > 1e-8 && _e1.x * _e1.x + _e1.y * _e1.y + _e1.z * _e1.z > 1e-8) {
          vNormalize(_hz);
          vNormalize(_e1);
          _e2.crossVectors(_hz, _e1);
          let a = Math.atan2(_e2.x * _fd.x + _e2.y * _fd.y + _e2.z * _fd.z, _hz.x * _e1.x + _hz.y * _e1.y + _hz.z * _e1.z);
          a = Math.min(Math.max(a, -CUP_TWIST), CUP_TWIST) * this.offCup; // clamp
          N[0] = a;
          qAxisAngle(_qa, _fd);
          A.qFree.premultiply(_qa);
          // then extend the wrist toward palm-up (the re-aim below keeps it
          // inside the range)
          _hz.set(0, 0, 1).applyQuaternion(A.qFree);
          const hy = _hz.y;
          const tilt = Math.acos(hy < -1 ? -1 : hy > 1 ? 1 : hy) - CUP_TILT_OK;
          _e1.crossVectors(_hz, _UP);
          if (tilt > 0 && _e1.x * _e1.x + _e1.y * _e1.y + _e1.z * _e1.z > 1e-8) {
            vNormalize(_e1);
            N[0] = tilt * this.offCup;
            qAxisAngle(_qa, _e1);
            A.qFree.premultiply(_qa);
          }
          A.free.copy(A.ball).sub(_hv.copy(V_BALL_IN_HAND).applyQuaternion(A.qFree));
          continue;
        }
      }
      if (ex <= 0) break;
      // re-aim the free hand back toward the range about its ball point
      _wv2.copy(_fd).applyQuaternion(_wq2.copy(A.qFree).invert()); // forearm dir, free-hand frame
      wristExcessInto(_fd, A.qFree);
      const exF = _num[0];
      if (exF <= 0) break;
      const wy = _wv2.y;
      const a0 = Math.acos(wy < -1 ? -1 : wy > 1 ? 1 : wy);
      const aT = a0 / (1 + exF);
      _e1.copy(_wv2);
      _e2.x = _wv2.x;
      _e2.y = 0;
      _e2.z = _wv2.z;
      if (_e2.x * _e2.x + _e2.y * _e2.y + _e2.z * _e2.z < 1e-10) break;
      vNormalize(_e2);
      const sa = Math.sin(aT);
      _e2.x *= sa;
      _e2.y *= sa;
      _e2.z *= sa;
      _e2.y = Math.cos(aT);
      qFromUnitVectors(_qa, _e2, _e1); // carries the limited direction onto the actual one
      A.qFree.multiply(_qa);
      A.free.copy(A.ball).sub(_hv.copy(V_BALL_IN_HAND).applyQuaternion(A.qFree));
    }
    if (i === 1 && free > 0) {
      // (what the passes above added to the authored hand eases: they change
      // sides from one frame to the next)
      _wq2.copy(this.freeFix);
      _qa.copy(this.offHandQuat0).invert().premultiply(A.qFree); // total = fix x authored
      const lim = HAND_TURN * dt;
      if (dt < 0.5) {
        const ang = 2 * Math.acos(Math.min(1, Math.abs(_wq2.x * _qa.x + _wq2.y * _qa.y + _wq2.z * _qa.z + _wq2.w * _qa.w)));
        if (ang > lim) {
          N[0] = lim / ang;
          qSlerp(_wq2, _qa);
          _qa.copy(_wq2);
          A.qFree.copy(_qa).multiply(this.offHandQuat0);
          A.free.copy(A.ball).sub(_hv.copy(V_BALL_IN_HAND).applyQuaternion(A.qFree));
          this.handFor(i, qH, _tc);
          setAxis(shoulder, _tc);
          this.elbowPole(i, shoulder);
          twoBone(shoulder, _tc, 0, _pt, outElbow, outWrist);
          reach = _num[1];
          _fd.subVectors(outWrist, outElbow);
          wristExcessInto(_fd, qH);
          this.wristExcess[i] = _num[0];
        }
      }
      this.freeFix.copy(_qa);
    } else if (i === 1) this.freeFix.identity();
    if (i === 0) this.hitReach = reach;
    else this.offReach = reach;
    this.prevElbow[i].copy(outElbow).sub(shoulder);
    this.hasPrev[i] = true;
    this.setLimb(bU, shoulder, outElbow, _pt, -1);
    // forearm: along the bone, rolled with the hand (its +Z toward the palm)
    _hz.set(0, 0, 1).applyQuaternion(qH);
    _el.subVectors(outWrist, outElbow);
    _wr.subVectors(outElbow, _pt); // fallback: away from the pole
    this.pos[bF].copy(outElbow);
    quatFromYZ(_el, _hz, this.quat[bF], _wr);
  }

  // Pole point (_pt) for the current swivel about the shoulder-wrist axis
  // (_ax), limited so the elbow's direction around that axis turns at most
  // ELBOW_MAX_SPEED from last frame's: a folded arm whose axis swings fast
  // would otherwise flip the elbow. Keeps this.swivel consistent.
  elbowPole(i, shoulder) {
    const dt = Math.max(0, this.dt);
    const k = _ax;
    // b0: authored pole direction, perpendicular to the axis
    // (_e1.copy(_pb).addScaledVector(k, -_pb.dot(k)), written out)
    let s = -(_pb.x * k.x + _pb.y * k.y + _pb.z * k.z);
    _e1.x = _pb.x + k.x * s;
    _e1.y = _pb.y + k.y * s;
    _e1.z = _pb.z + k.z * s;
    if (_e1.x * _e1.x + _e1.y * _e1.y + _e1.z * _e1.z < 1e-10) {
      s = -k.x;
      _e1.x = 1 + k.x * s;
      _e1.y = 0 + k.y * s;
      _e1.z = 0 + k.z * s;
    }
    vNormalize(_e1);
    N[0] = this.swivel[i];
    qAxisAngle(_qs, k);
    _e2.copy(_e1).applyQuaternion(_qs); // wanted direction
    if (this.hasPrev[i] && dt < 0.5) {
      const pe = this.prevElbow[i];
      s = -(pe.x * k.x + pe.y * k.y + pe.z * k.z);
      _hv.x = pe.x + k.x * s;
      _hv.y = pe.y + k.y * s;
      _hv.z = pe.z + k.z * s;
      if (_hv.x * _hv.x + _hv.y * _hv.y + _hv.z * _hv.z > 1e-8) {
        vNormalize(_hv);
        _wv2.crossVectors(_hv, _e2);
        const ang = Math.atan2(_wv2.x * k.x + _wv2.y * k.y + _wv2.z * k.z, _hv.x * _e2.x + _hv.y * _e2.y + _hv.z * _e2.z);
        const maxA = (i === 0 && this.swinging ? ELBOW_MAX_SPEED : ELBOW_CALM) * dt;
        if (Math.abs(ang) > maxA) {
          N[0] = Math.sign(ang) * maxA;
          qAxisAngle(_qs, k);
          _e2.copy(_hv).applyQuaternion(_qs);
          _wv2.crossVectors(_e1, _e2);
          this.swivel[i] = Math.atan2(_wv2.x * k.x + _wv2.y * k.y + _wv2.z * k.z, _e1.x * _e2.x + _e1.y * _e2.y + _e1.z * _e2.z);
        }
      }
    }
    _pt.x = shoulder.x + _e2.x * 0.5;
    _pt.y = shoulder.y + _e2.y * 0.5;
    _pt.z = shoulder.z + _e2.z * 0.5;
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
