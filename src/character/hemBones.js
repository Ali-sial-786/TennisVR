// The hems' helper bones: what a skirt, and the hem of a shirt, follow of the
// thighs. Bound to the thighs themselves, a skirt was either left behind (the
// thighs came through its front in every ready position: the fourth blind
// audit) or wrung, as the thigh bones also carry the legs' twist, up to 50
// deg. At each hip joint, all in the pelvis's frame:
//   full  the thigh's swing without its twist, let down a little onto the
//         thigh as it comes up; a leg across the other one takes the other
//         side's cloth up too
//   half  half of that swing: the crease between the hips and the thigh
//         keeps its volume
//   back  the thigh's swing without most of its lift: the back of a skirt
//         goes back and out with a leg, and hangs when the leg comes up
// They set themselves from the pelvis's and the thigh's bones when the
// scene's matrices are updated. Nothing is allocated in a frame.
import * as THREE from 'three';
import { BONE, BONE_COUNT, DIM } from './skeleton.js';
import { qFromUnitVectors } from './ik.js';

const FIRST = BONE_COUNT + 5; // (after the ponytail's and the sleeves')
export const HEM_BONE = Object.freeze({ hitFull: FIRST, hitHalf: FIRST + 1, hitBack: FIRST + 2, offFull: FIRST + 3, offHalf: FIRST + 4, offBack: FIRST + 5 });
const DROP = 0.012; // m the cloth comes down onto a raised thigh
const LIFT = 0.05; // of the thigh's lift, the back's
const TIE = 1.25; // of the other thigh's lift, this side's when that leg comes across
const FLAT = -0.2; // a thigh is never taken for flatter than this (its down part)

const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _i = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const DOWN = new THREE.Vector3(0, -1, 0);
const FULL = 0;
const HALF = 1;
const BACK = 2;

// v = (0, 1, 0) turned by q, then by r
function turnedUp(v, q, r) {
  const x = 2 * (q._x * q._y - q._w * q._z);
  const y = 1 - 2 * (q._x * q._x + q._z * q._z);
  const z = 2 * (q._y * q._z + q._w * q._x);
  const tx = 2 * (r._y * z - r._z * y);
  const ty = 2 * (r._z * x - r._x * z);
  const tz = 2 * (r._x * y - r._y * x);
  v.x = x + r._w * tx + r._y * tz - r._z * ty;
  v.y = y + r._w * ty + r._z * tx - r._x * tz;
  v.z = z + r._w * tz + r._x * ty - r._y * tx;
  return v;
}

class HemBone extends THREE.Bone {
  constructor(kind, side, pelvis, thigh, other) {
    super();
    this.kind = kind;
    this.side = side; // +1 the hitting side's
    this.pelvis = pelvis;
    this.thigh = thigh;
    this.other = other;
  }
  updateMatrix() {
    // (written out on the vectors' and quaternions' own numbers: a call given a fraction boxes it, 240 bytes a
    // frame. The thighs' directions, (0, 1, 0) turned by their quaternions, in the pelvis's frame)
    const hip = this.pelvis.quaternion;
    _i._x = -hip._x;
    _i._y = -hip._y;
    _i._z = -hip._z;
    _i._w = hip._w;
    const d = turnedUp(_d, this.thigh.quaternion, _i);
    const e = turnedUp(_e, this.other.quaternion, _i);
    // A leg across the other one: the cloth does not go in with it (the two
    // halves folded through each other); the other side's comes up instead.
    if (d.x * this.side < 0) d.x = 0;
    const in1 = e.x * this.side + 0.1;
    const tie = in1 <= 0 ? 0 : in1 < 0.25 ? in1 * 4 * TIE : TIE;
    const ez = (e.z * tie) / (e.y < FLAT ? e.y : FLAT);
    if (this.kind === BACK) {
      const up = d.z > 0 ? d.z : 0;
      d.y = (d.y < -0.25 ? d.y : -0.25) - up;
      if (up > 0) d.z *= LIFT;
      const z = ez * d.y;
      if (z < d.z) d.z = z;
    } else {
      // (the front hangs when its leg goes back)
      if (d.z < 0) d.z = 0;
      const z = ez * (d.y < FLAT ? d.y : FLAT);
      if (z > d.z) d.z = z;
    }
    const n = 1 / Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
    d.x *= n;
    d.y *= n;
    d.z *= n;
    // how far the cloth comes down onto it, along the thigh's own forward
    let drop = this.kind === BACK ? 0 : -DROP * d.z * d.z * (3 - 2 * d.z);
    qFromUnitVectors(_q, DOWN, d);
    if (this.kind === HALF) {
      // (half: normalize(q + identity))
      const w = _q._w + 1;
      const l = 1 / Math.sqrt(_q._x * _q._x + _q._y * _q._y + _q._z * _q._z + w * w);
      _q._x *= l;
      _q._y *= l;
      _q._z *= l;
      _q._w = w * l;
      drop *= 0.5;
    }
    // this.quaternion = hip x q
    const r = this.quaternion;
    r._x = hip._x * _q._w + hip._w * _q._x + hip._y * _q._z - hip._z * _q._y;
    r._y = hip._y * _q._w + hip._w * _q._y + hip._z * _q._x - hip._x * _q._z;
    r._z = hip._z * _q._w + hip._w * _q._z + hip._x * _q._y - hip._y * _q._x;
    r._w = hip._w * _q._w - hip._x * _q._x - hip._y * _q._y - hip._z * _q._z;
    const p = this.position;
    const t = this.thigh.position;
    p.x = t.x + drop * 2 * (r._x * r._z + r._w * r._y);
    p.y = t.y + drop * 2 * (r._y * r._z - r._w * r._x);
    p.z = t.z + drop * (1 - 2 * (r._x * r._x + r._y * r._y));
    super.updateMatrix();
  }
}

// The six of them, pushed on a body's bones and inverse bind matrices.
export function addHemBones(bones, inverses) {
  for (const [side, thigh, at] of [['Hit', BONE.thighHit, 1], ['Off', BONE.thighOff, -1]])
    ['Full', 'Half', 'Back'].forEach((name, kind) => {
      const b = new HemBone(kind, at, bones[BONE.pelvis], bones[thigh], bones[at > 0 ? BONE.thighOff : BONE.thighHit]);
      b.name = `hem${side}${name}`;
      bones.push(b);
      inverses.push(new THREE.Matrix4().makeTranslation(-at * DIM.hipOffset[0], -(DIM.pelvisHeight + DIM.hipOffset[1]), -DIM.hipOffset[2]));
    });
}

// A hem vertex's bones and weights: how far it follows the thighs in front
// (`fore`: 0 the pelvis, 0.5 the crease, 1 all of the swing) and behind (`aft`,
// 0..1); `front` 1 at the front .. 0 at the back; `hit` 1 on the hitting side
// .. 0 on the other. Four bones at most (the pelvis's first): the sides change
// over in the middle, where it is all front or all back.
export function hemWeights(fore, aft, front, hit) {
  const bones = [BONE.pelvis, BONE.pelvis, BONE.pelvis, BONE.pelvis];
  const weights = [0, 0, 0, 0];
  let n = 1;
  const add = (b, w) => {
    if (w < 1e-5) return;
    if (b === BONE.pelvis) return void (weights[0] += w);
    bones[n] = b;
    weights[n++] = w;
  };
  for (const [s, full, half, back] of [[hit, HEM_BONE.hitFull, HEM_BONE.hitHalf, HEM_BONE.hitBack], [1 - hit, HEM_BONE.offFull, HEM_BONE.offHalf, HEM_BONE.offBack]]) {
    add(BONE.pelvis, s * front * Math.max(0, 1 - 2 * fore) + s * (1 - front) * (1 - aft));
    add(half, s * front * (fore < 0.5 ? 2 * fore : 2 - 2 * fore));
    add(full, s * front * Math.max(0, 2 * fore - 1));
    add(back, s * (1 - front) * aft);
  }
  if (weights[0] === 0 && n === 5) {
    // (four without the pelvis)
    bones.shift();
    weights.shift();
  }
  if (bones.length > 4 || weights.length > 4) throw new Error('hem vertex on more than four bones');
  return [bones, weights];
}
