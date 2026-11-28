// Small kinematics toolkit for the procedural player: analytic two-bone IK,
// building bone orientations from a direction plus a twist hint, and a few
// rotation helpers. Everything works on caller-owned objects so the per-frame
// animation never allocates. No DOM: imports cleanly in Node for the tests.
import * as THREE from 'three';

const _d = new THREE.Vector3();
const _b = new THREE.Vector3();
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
// (The vector maths is written out - the very operations three.js's Vector3
// methods do, in the same order - so no double crosses a call V8 may not
// inline: this runs dozens of times per frame per body.)
export function quatFromYZ(yDir, zHint, out, zFallback) {
  let yx = yDir.x, yy = yDir.y, yz = yDir.z;
  const ly = Math.sqrt(yx * yx + yy * yy + yz * yz);
  if (!(ly > 1e-9)) {
    yx = 0;
    yy = 1;
    yz = 0;
  } else {
    const k = 1 / ly;
    yx *= k;
    yy *= k;
    yz *= k;
  }
  let s = -(zHint.x * yx + zHint.y * yy + zHint.z * yz);
  let zx = zHint.x + yx * s, zy = zHint.y + yy * s, zz = zHint.z + yz * s;
  if (zx * zx + zy * zy + zz * zz < 1e-8) {
    if (zFallback) {
      s = -(zFallback.x * yx + zFallback.y * yy + zFallback.z * yz);
      zx = zFallback.x + yx * s;
      zy = zFallback.y + yy * s;
      zz = zFallback.z + yz * s;
    }
    if (zx * zx + zy * zy + zz * zz < 1e-8) {
      s = -yz;
      zx = 0 + yx * s;
      zy = 0 + yy * s;
      zz = 1 + yz * s;
      if (zx * zx + zy * zy + zz * zz < 1e-8) {
        s = -yx;
        zx = 1 + yx * s;
        zy = 0 + yy * s;
        zz = 0 + yz * s;
      }
    }
  }
  const kz = 1 / (Math.sqrt(zx * zx + zy * zy + zz * zz) || 1);
  zx *= kz;
  zy *= kz;
  zz *= kz;
  basisOf(_m, yy * zz - yz * zy, yz * zx - yx * zz, yx * zy - yy * zx, yx, yy, yz, zx, zy, zz);
  return out.setFromRotationMatrix(_m);
}

// Same idea with +Z exact and +Y as close as possible to `yHint`.
export function quatFromZY(zDir, yHint, out) {
  let zx = zDir.x, zy = zDir.y, zz = zDir.z;
  const kz = 1 / (Math.sqrt(zx * zx + zy * zy + zz * zz) || 1);
  zx *= kz;
  zy *= kz;
  zz *= kz;
  let s = -(yHint.x * zx + yHint.y * zy + yHint.z * zz);
  let yx = yHint.x + zx * s, yy = yHint.y + zy * s, yz = yHint.z + zz * s;
  if (yx * yx + yy * yy + yz * yz < 1e-8) {
    s = -zy;
    yx = 0 + zx * s;
    yy = 1 + zy * s;
    yz = 0 + zz * s;
    if (yx * yx + yy * yy + yz * yz < 1e-8) {
      s = -zx;
      yx = 1 + zx * s;
      yy = 0 + zy * s;
      yz = 0 + zz * s;
    }
  }
  const ky = 1 / (Math.sqrt(yx * yx + yy * yy + yz * yz) || 1);
  yx *= ky;
  yy *= ky;
  yz *= ky;
  basisOf(_m, yy * zz - yz * zy, yz * zx - yx * zz, yx * zy - yy * zx, yx, yy, yz, zx, zy, zz);
  return out.setFromRotationMatrix(_m);
}

// m.makeBasis(x, y, z) for axis components (inlined into the two above).
function basisOf(m, xx, xy, xz, yx, yy, yz, zx, zy, zz) {
  const te = m.elements;
  te[0] = xx; te[4] = yx; te[8] = zx; te[12] = 0;
  te[1] = xy; te[5] = yy; te[9] = zy; te[13] = 0;
  te[2] = xz; te[6] = yz; te[10] = zz; te[14] = 0;
  te[3] = 0; te[7] = 0; te[11] = 0; te[15] = 1;
}

// Rotation of yaw (about +y), then pitch (about +x, positive tips +y toward +z,
// i.e. leans forward), then side bend (positive tips +y toward +x).
export function quatYPR(yaw, pitch, bend, out) {
  YPR[0] = yaw;
  YPR[1] = pitch;
  YPR[2] = bend;
  return quatYPRBuffered(out);
}

// quatYPR with the angles in YPR[0..2] (yaw, pitch, bend): per-frame callers
// write them there, so no double crosses a call V8 may not inline.
export const YPR = new Float64Array(3);
export function quatYPRBuffered(out) {
  // = out.setFromEuler(_e.set(pitch, yaw, -bend, 'YXZ')), written out (same
  // arithmetic as three.js)
  const x = YPR[1];
  const y = YPR[0];
  const z = -YPR[2];
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  out._x = s1 * c2 * c3 + c1 * s2 * s3;
  out._y = c1 * s2 * c3 - s1 * c2 * s3;
  out._z = c1 * c2 * s3 - s1 * s2 * c3;
  out._w = c1 * c2 * c3 + s1 * s2 * s3;
  out._onChangeCallback();
  return out;
}

// quatYPR of a pose's pelvis / spine / chest angles (objects in, nothing boxed)
export function quatPelvis(p, out) {
  YPR[0] = p.pelvisYaw;
  YPR[1] = p.pelvisPitch;
  YPR[2] = p.pelvisBend;
  return quatYPRBuffered(out);
}
export function quatSpine(p, out) {
  YPR[0] = p.spineYaw;
  YPR[1] = p.spinePitch;
  YPR[2] = p.spineBend;
  return quatYPRBuffered(out);
}
export function quatChest(p, out) {
  YPR[0] = p.chestYaw;
  YPR[1] = p.chestPitch;
  YPR[2] = p.chestBend;
  return quatYPRBuffered(out);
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
