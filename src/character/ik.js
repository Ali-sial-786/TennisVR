// Small kinematics toolkit for the procedural player: analytic two-bone IK,
// building bone orientations from a direction plus a twist hint, and a few
// rotation helpers. Everything works on caller-owned objects so the per-frame
// animation never allocates. No DOM: imports cleanly in Node for the tests.
import * as THREE from 'three';

const _d = new THREE.Vector3();
const _b = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();

// Two-bone IK (hip-knee-ankle, shoulder-elbow-wrist). `pole` is a POINT the
// middle joint bends toward. Writes the middle joint and the reached end
// (the target pulled back onto the reachable shell when out of reach).
// Returns |target - root| / (l1 + l2): > 1 means the limb is fully stretched.
export function solveTwoBone(root, target, l1, l2, pole, outMid, outEnd) {
  _d.subVectors(target, root);
  let dist = _d.length();
  if (!(dist > 1e-6)) {
    _d.set(0, -1, 0);
    dist = 1e-6;
  } else _d.divideScalar(dist);
  const maxR = (l1 + l2) * 0.9995;
  const minR = Math.abs(l1 - l2) + 0.02;
  const d = Math.min(maxR, Math.max(minR, dist));
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _b.subVectors(pole, root);
  _b.addScaledVector(_d, -_b.dot(_d));
  if (_b.lengthSq() < 1e-10) {
    _b.set(0, 0, 1).addScaledVector(_d, -_d.z);
    if (_b.lengthSq() < 1e-6) _b.set(1, 0, 0).addScaledVector(_d, -_d.x);
  }
  _b.normalize();
  outMid.copy(root).addScaledVector(_d, x).addScaledVector(_b, h);
  outEnd.copy(root).addScaledVector(_d, d);
  return dist / (l1 + l2);
}

// Orientation whose local +Y is `yDir` exactly and whose local +Z is as close
// as possible to `zHint`. Falls back to `zFallback` when the hint is parallel.
export function quatFromYZ(yDir, zHint, out, zFallback) {
  _y.copy(yDir);
  const ly = _y.length();
  if (!(ly > 1e-9)) _y.set(0, 1, 0);
  else _y.divideScalar(ly);
  _z.copy(zHint).addScaledVector(_y, -zHint.dot(_y));
  if (_z.lengthSq() < 1e-8) {
    if (zFallback) _z.copy(zFallback).addScaledVector(_y, -zFallback.dot(_y));
    if (_z.lengthSq() < 1e-8) {
      _z.set(0, 0, 1).addScaledVector(_y, -_y.z);
      if (_z.lengthSq() < 1e-8) _z.set(1, 0, 0).addScaledVector(_y, -_y.x);
    }
  }
  _z.normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_m);
}

// Same idea with +Z exact and +Y as close as possible to `yHint`.
export function quatFromZY(zDir, yHint, out) {
  _z.copy(zDir).normalize();
  _y.copy(yHint).addScaledVector(_z, -yHint.dot(_z));
  if (_y.lengthSq() < 1e-8) {
    _y.set(0, 1, 0).addScaledVector(_z, -_z.y);
    if (_y.lengthSq() < 1e-8) _y.set(1, 0, 0).addScaledVector(_z, -_z.x);
  }
  _y.normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_m);
}

// Rotation of yaw (about +y), then pitch (about +x, positive tips +y toward +z,
// i.e. leans forward), then side bend (positive tips +y toward +x).
const _e = new THREE.Euler();
export function quatYPR(yaw, pitch, bend, out) {
  _e.set(pitch, yaw, -bend, 'YXZ');
  return out.setFromEuler(_e);
}

// Angle (radians, in (-PI, PI]) of the twist of q about the unit axis.
export function twistAngle(q, axis) {
  const p = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  let w = q.w;
  let s = p;
  if (w < 0) {
    w = -w;
    s = -s;
  }
  return 2 * Math.atan2(s, w);
}

// out = slerp(identity, q, s) without allocating.
const _qi = new THREE.Quaternion();
export function scaleRotation(q, s, out) {
  _qi.identity();
  return out.copy(_qi).slerp(q, s);
}

// Rotation vector (axis * angle) of q, written into out.
export function quatToRotVec(q, out) {
  let { x, y, z, w } = q;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const s = Math.sqrt(x * x + y * y + z * z);
  if (s < 1e-9) return out.set(2 * x, 2 * y, 2 * z);
  const a = 2 * Math.atan2(s, w);
  return out.set((x / s) * a, (y / s) * a, (z / s) * a);
}

export function quatFromRotVec(v, out) {
  const a = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (a < 1e-9) return out.set(v.x / 2, v.y / 2, v.z / 2, 1).normalize();
  const s = Math.sin(a / 2) / a;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(a / 2));
}

// Frame-rate independent exponential approach: fraction to move this frame.
export const approach = (rate, dt) => 1 - Math.exp(-rate * dt);

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth01 = (t) => {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
};
// 0 before a, 1 after b, smooth in between
export const ramp = (t, a, b) => smooth01((t - a) / (b - a));
// 1 inside [b, c], smooth ramps on [a, b] and [c, d], 0 outside
export const window4 = (t, a, b, c, d) => (t < b ? ramp(t, a, b) : 1 - ramp(t, c, d));
export const DEG = Math.PI / 180;
