// Ball vs racket: swept contact detection and the impact itself.
//
// Detection is continuous. Between two frames the racket moves along a screw
// (constant angular and linear velocity: the exact motion for a swing that
// turns about a fixed axis, and much closer to a real arc than lerp + slerp,
// which cuts the chord and loses ~1.5 cm mid-frame at 30 rad/s). The ball
// follows p0 + v t + a t^2 / 2. Sub-steps are scaled to the relative motion
// so the 4 mm string bed can't be skipped, and a sign change of the ball's
// height above the string plane inside the hoop is caught as a backstop:
// a 55 m/s ball meeting a 35 m/s racket head at 72 Hz closes 1.25 m a frame.
//
// The impact is the standard free-racket model (Brody; Cross): the hand
// can't add mass in a 4-5 ms dwell, so the racket acts at the contact point
// like an effective mass M_e from its mass and moments of inertia,
//   1/M_e = 1/M + b^2/I_cm + x^2/I_twist          (face-on; general form below)
// and the ball and strings bounce as two bodies with the ball-string COR e_bs.
// That is the apparent-COR formula e_A = (e_bs - m/M_e)/(1 + m/M_e).
// Tangentially the ball grips or slides on the strings (Cross's grip-slip
// model, as for the court bounce) including its incoming spin; the strings
// snap back with e_T. The racket's in-plane effective mass is included
// too: it is just as free in the plane as across it, and leaving it out
// would let the strings take tangential momentum from nowhere (it costs
// 6-10% of the spin compared with an immovable string bed).
// Nothing here is random: identical swings give identical shots. Frame hits
// are erratic because the rounded beam's normal changes fast across 12 mm.
import * as THREE from 'three';
import { BALL } from '../core/constants.js';
import { RACKET, HEAD_CENTER_Y, CM_Y, INERTIA, SWEET_SPOT_Y, NODE_Y } from './racketSpec.js';

const HEAD = RACKET.head;
const FR = RACKET.frame;
const YC = HEAD_CENTER_Y;
const HOOP_A = FR.hoopA;
const HOOP_B = FR.hoopB;
const TUBE_W = FR.width / 2;
const TUBE_D = FR.depth / 2;
const BED_H = RACKET.stringBed.halfThickness;
const TH = RACKET.throat;
const SH = RACKET.shaft;
const HD = RACKET.handle;

export const PARTS = Object.freeze(['strings', 'frame', 'throat', 'handle']);
const P_STRINGS = 0;
const P_FRAME = 1;
const P_THROAT = 2;
const P_HANDLE = 3;

// ---------------------------------------------------------------- 2D helpers

let _ecx = 0;
let _ecy = 0;
// Signed distance from (px, py) to the ellipse x^2/a^2 + y^2/b^2 = 1
// (negative inside). Closest point by the trig-free iteration of
// Chou / "0xfaded" (3 iterations: well under 0.1 mm here). Leaves the
// closest point in _ecx, _ecy.
function sdEllipse(px, py, a, b) {
  const ax = Math.abs(px);
  const ay = Math.abs(py);
  let tx = 0.70710678;
  let ty = 0.70710678;
  const k = a * a - b * b;
  for (let i = 0; i < 3; i++) {
    const x = a * tx;
    const y = b * ty;
    const ex = (k * tx * tx * tx) / a;
    const ey = (-k * ty * ty * ty) / b;
    const rx = x - ex;
    const ry = y - ey;
    const qx = ax - ex;
    const qy = ay - ey;
    const r = Math.sqrt(rx * rx + ry * ry);
    const q = Math.sqrt(qx * qx + qy * qy) || 1e-12;
    tx = Math.min(1, Math.max(0, ((qx * r) / q + ex) / a));
    ty = Math.min(1, Math.max(0, ((qy * r) / q + ey) / b));
    const t = Math.sqrt(tx * tx + ty * ty);
    tx /= t;
    ty /= t;
  }
  _ecx = a * tx * (px < 0 ? -1 : 1);
  _ecy = b * ty * (py < 0 ? -1 : 1);
  const dx = px - _ecx;
  const dy = py - _ecy;
  const d = Math.sqrt(dx * dx + dy * dy);
  return (px * px) / (a * a) + (py * py) / (b * b) < 1 ? -d : d;
}

// Distance from (x, y, z) to a tube of elliptical section (in-plane half
// width hw, half depth hd) around the segment (x0, y0, 0) - (x1, y1, 0).
function sdTube(x, y, z, x0, y0, x1, y1, hw, hd) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t = ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ox = x - (x0 + t * dx);
  const oy = y - (y0 + t * dy);
  return sdEllipse(Math.sqrt(ox * ox + oy * oy), z, hw, hd);
}

// ------------------------------------------------------------ racket surface

let _part = P_STRINGS;
let _bed2d = 0; // signed distance of the last point's projection to the hoop centre line

// Signed distance to the racket surface, racket frame. Also records which
// part is closest (_part) and where the point projects relative to the hoop.
function sdf(x, y, z) {
  const az = Math.abs(z);
  // Hoop centre line, in plane; the string bed fills it out to the tube centre
  const dc = sdEllipse(x, y - YC, HOOP_B, HOOP_A);
  _bed2d = dc;
  // String bed: thin elliptical slab
  const wx = dc;
  const wy = az - BED_H;
  const bed = Math.min(Math.max(wx, wy), 0) + Math.sqrt(Math.max(wx, 0) ** 2 + Math.max(wy, 0) ** 2);
  // Frame: elliptical torus with an elliptical beam section
  const frame = sdEllipse(dc, z, TUBE_W, TUBE_D);
  let d = bed;
  _part = P_STRINGS;
  if (frame < d) {
    d = frame;
    _part = P_FRAME;
  }
  if (y < TH.y1 + 0.02) {
    // Throat arms and shaft
    const ax = Math.abs(x);
    const arm = sdTube(ax, y, z, TH.x0, TH.y0, TH.x1, TH.y1, TH.halfWidth, TH.halfDepth);
    const sh = sdTube(x, y, z, 0, SH.y0, 0, SH.y1, SH.halfWidth, SH.halfDepth);
    const t = Math.min(arm, sh);
    if (t < d) {
      d = t;
      _part = P_THROAT;
    }
    // Handle: octagonal pallet as a cylinder with flat ends
    if (y < HD.length + 0.05) {
      const hx = Math.sqrt(x * x + z * z) - HD.radius;
      const hy = Math.abs(y - HD.length / 2) - HD.length / 2;
      const h = Math.min(Math.max(hx, hy), 0) + Math.sqrt(Math.max(hx, 0) ** 2 + Math.max(hy, 0) ** 2);
      if (h < d) {
        d = h;
        _part = P_HANDLE;
      }
    }
  }
  return d;
}

// Signed distance from a point in the racket frame to the racket surface.
export function racketSdf(p) {
  return sdf(p.x, p.y, p.z);
}

// Which part of the racket is closest to a racket-frame point.
export function racketPart(p) {
  sdf(p.x, p.y, p.z);
  return PARTS[_part];
}

// Outward surface normal (numerical gradient of the SDF).
export function racketNormal(p, out = new THREE.Vector3()) {
  const e = 1e-4;
  const x = p.x;
  const y = p.y;
  const z = p.z;
  out.set(sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e));
  const l = out.length();
  if (l < 1e-12) return out.set(0, 0, z >= 0 ? 1 : -1);
  return out.divideScalar(l);
}

// Normalised elliptical radius on the string bed: 0 at the centre, 1 at the
// inner edge of the frame.
export function bedRadius(pLocal) {
  const u = pLocal.x / HEAD.innerB;
  const v = (pLocal.y - YC) / HEAD.innerA;
  return Math.sqrt(u * u + v * v);
}

// ------------------------------------------------------------ screw motion

// Constant-twist motion between two poses. `S` is a reusable scratch object
// from makeScrew(); returns it. Poses are { position, quaternion } (world).
export function makeScrew() {
  return {
    p0: new THREE.Vector3(),
    q0: new THREE.Quaternion(),
    p1: new THREE.Vector3(),
    axis: new THREE.Vector3(1, 0, 0),
    angle: 0,
    dp: new THREE.Vector3(),
    perp: new THREE.Vector3(), // dp without its component along the axis
    along: 0, // dp along the axis
    x: new THREE.Vector3(), // p0 minus the closest point on the screw axis
    linear: true,
  };
}

const _dq = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();

export function computeScrew(prev, cur, S) {
  S.p0.copy(prev.position);
  S.q0.copy(prev.quaternion);
  S.p1.copy(cur.position);
  _dq.copy(cur.quaternion).multiply(_qi.copy(prev.quaternion).invert());
  if (_dq.w < 0) _dq.set(-_dq.x, -_dq.y, -_dq.z, -_dq.w);
  const sinHalf = Math.sqrt(_dq.x * _dq.x + _dq.y * _dq.y + _dq.z * _dq.z);
  S.angle = 2 * Math.atan2(sinHalf, _dq.w);
  if (sinHalf > 1e-12) S.axis.set(_dq.x / sinHalf, _dq.y / sinHalf, _dq.z / sinHalf);
  else S.axis.set(1, 0, 0);
  S.dp.subVectors(cur.position, prev.position);
  S.along = S.dp.dot(S.axis);
  S.perp.copy(S.dp).addScaledVector(S.axis, -S.along);
  S.linear = S.angle < 1e-7;
  if (!S.linear) {
    // Solve (R - I) x = perp in the plane normal to the axis
    const c = Math.cos(S.angle);
    const s = Math.sin(S.angle);
    _t1.crossVectors(S.axis, S.perp);
    S.x.copy(S.perp).multiplyScalar(c - 1).addScaledVector(_t1, -s).divideScalar(2 - 2 * c);
  } else S.x.set(0, 0, 0);
  return S;
}

const _qa = new THREE.Quaternion();
// Pose at fraction tau of the frame.
export function screwPoseAt(S, tau, outP, outQ) {
  const phi = tau * S.angle;
  _qa.setFromAxisAngle(S.axis, phi);
  outQ.multiplyQuaternions(_qa, S.q0);
  if (S.linear) return outP.copy(S.p0).addScaledVector(S.dp, tau);
  _t2.crossVectors(S.axis, S.x);
  return outP
    .copy(S.p0)
    .addScaledVector(S.x, Math.cos(phi) - 1)
    .addScaledVector(_t2, Math.sin(phi))
    .addScaledVector(S.axis, tau * S.along);
}

// Twist of the screw: angular velocity and the velocity of the END pose's
// origin. Any racket point P then moves at vEnd + omega x (P - p1), for any
// tau in the frame.
export function screwTwist(S, dt, outOmega, outVEnd) {
  const th = S.angle;
  outOmega.copy(S.axis).multiplyScalar(th / dt);
  const h = th / 2;
  const f = h < 1e-4 ? 1 - (h * h) / 3 : h / Math.tan(h); // (th/2) cot(th/2)
  _t1.crossVectors(S.axis, S.perp);
  return outVEnd
    .copy(_t1)
    .multiplyScalar(h)
    .addScaledVector(S.perp, f)
    .addScaledVector(S.axis, S.along)
    .divideScalar(dt);
}

// ------------------------------------------------------------- swept contact

const _S = makeScrew();
const _rp = new THREE.Vector3();
const _rq = new THREE.Quaternion();
const _rqi = new THREE.Quaternion();
const _bc = new THREE.Vector3();
const _loc = new THREE.Vector3();
const _w = new THREE.Vector3();
const _vEnd = new THREE.Vector3();
const _n = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _mid = new THREE.Vector3();
const RACKET_MID = new THREE.Vector3(0, RACKET.length / 2, 0);
const RACKET_BOUND = RACKET.length / 2 + 0.02;

let _sweepP0 = null;
let _sweepV0 = null;
let _sweepA = null;
let _sweepDt = 0;

function ballAt(t, out) {
  return out
    .copy(_sweepP0)
    .addScaledVector(_sweepV0, t)
    .addScaledVector(_sweepA, 0.5 * t * t);
}

// Distance (minus radius) at fraction tau; leaves the ball centre in racket
// coordinates in _loc and world in _bc, the racket pose in _rp/_rq.
function gapAt(tau, radius) {
  screwPoseAt(_S, tau, _rp, _rq);
  ballAt(tau * _sweepDt, _bc);
  _rqi.copy(_rq).invert();
  _loc.subVectors(_bc, _rp).applyQuaternion(_rqi);
  return sdf(_loc.x, _loc.y, _loc.z) - radius;
}

function bisect(lo, hi, radius) {
  for (let it = 0; it < 16; it++) {
    const m = 0.5 * (lo + hi);
    if (gapAt(m, radius) > 0) lo = m;
    else hi = m;
  }
  return hi;
}

const _zeroAccel = new THREE.Vector3();

// First contact between the ball and the racket moving from prevPose to
// curPose during one frame.
//   ball: { position, velocity } at the start of the frame (world)
//   prevPose, curPose: { position, quaternion } racket poses (world)
//   dt: frame length (s); accel: the ball's acceleration (treated as constant)
// Returns null or { tau, time, pointWorld, normalWorld, pointLocal,
// normalLocal, ballCenter, racketMatrix, part, onBed }. normal* points from the
// racket toward the ball. A ball that already overlaps the racket at tau = 0
// only counts if it is still closing.
export function sweepBall(ball, prevPose, curPose, dt, accel = _zeroAccel, radius = BALL.radius) {
  computeScrew(prevPose, curPose, _S);
  _sweepP0 = ball.position;
  _sweepV0 = ball.velocity;
  _sweepA = accel || _zeroAccel;
  _sweepDt = dt;

  // Largest displacement of any racket point this frame, and the ball's travel
  const racketReach = _S.dp.length() + 2 * Math.sin(Math.min(Math.PI, _S.angle) / 2) * (RACKET.length + 0.01);
  const ballTravel = ball.velocity.length() * dt + 0.5 * _sweepA.length() * dt * dt;

  // Quick reject against a bounding sphere at mid-frame
  screwPoseAt(_S, 0.5, _rp, _rq);
  _mid.copy(RACKET_MID).applyQuaternion(_rq).add(_rp);
  ballAt(0.5 * dt, _bc);
  if (_bc.distanceTo(_mid) > RACKET_BOUND + radius + 0.5 * (racketReach + ballTravel) + 0.01) return null;

  // Steps: relative motion per step well under the bed's contact band (2(R+h))
  const stepLen = 0.6 * (radius + BED_H);
  const steps = Math.min(400, Math.max(4, Math.ceil((racketReach + ballTravel) / stepLen)));

  let g = gapAt(0, radius);
  if (g <= 0) {
    // Already touching: a contact only if the ball is still closing
    racketNormal(_loc, _n);
    _w.copy(_n).applyQuaternion(_rq);
    screwTwist(_S, dt, _vb, _vEnd);
    // racket point velocity at the ball centre's foot point
    _t1.subVectors(_bc, _S.p1);
    const vr = _t2.crossVectors(_vb, _t1).add(_vEnd);
    const closing = _t1.subVectors(ball.velocity, vr).dot(_w);
    return closing < 0 ? makeContact(0, radius) : null;
  }
  let zPrev = _loc.z;
  let lo = 0;
  for (let k = 1; k <= steps; k++) {
    const tau = k / steps;
    g = gapAt(tau, radius);
    if (g <= 0) return makeContact(bisect(lo, tau, radius), radius);
    const z = _loc.z;
    if (zPrev * z < 0) {
      // The centre crossed the string plane between samples without the
      // gap going negative: only possible if the sampling skipped the bed.
      // Re-sample the interval finely.
      const sub = 32;
      for (let j = 1; j <= sub; j++) {
        const t = lo + ((tau - lo) * j) / sub;
        if (gapAt(t, radius) <= 0) return makeContact(bisect(lo + ((tau - lo) * (j - 1)) / sub, t, radius), radius);
      }
      gapAt(tau, radius);
    }
    zPrev = _loc.z;
    lo = tau;
  }
  return null;
}

function makeContact(tau, radius) {
  const s = gapAt(tau, radius) + radius;
  const ballCenterLocal = _loc.clone();
  const part = PARTS[_part];
  const onBed = _bed2d < -TUBE_W; // centre over the strings, inside the frame's inner edge
  const normalLocal = racketNormal(ballCenterLocal, new THREE.Vector3());
  const pointLocal = ballCenterLocal.clone().addScaledVector(normalLocal, -s);
  const racketMatrix = new THREE.Matrix4().compose(_rp, _rq, new THREE.Vector3(1, 1, 1));
  const normalWorld = normalLocal.clone().applyQuaternion(_rq);
  const pointWorld = pointLocal.clone().applyMatrix4(racketMatrix);
  return {
    tau,
    time: tau * _sweepDt,
    pointWorld,
    normalWorld,
    pointLocal,
    normalLocal,
    ballCenter: _bc.clone(),
    ballCenterLocal,
    racketMatrix,
    racketQuaternion: _rq.clone(),
    part,
    onBed,
  };
}

// Velocity of a racket point during the frame prevPose -> curPose, from the
// same screw the sweep uses (handy without a RacketRig, e.g. scripted swings).
export function racketPointVelocity(prevPose, curPose, dt, pointWorld, out = new THREE.Vector3()) {
  const S = computeScrew(prevPose, curPose, makeScrewScratch);
  screwTwist(S, dt, _vb, _vEnd);
  return out.crossVectors(_vb, _t1.subVectors(pointWorld, S.p1)).add(_vEnd);
}
const makeScrewScratch = makeScrew();

// --------------------------------------------------------- impact physics

const CM = new THREE.Vector3(0, CM_Y, 0);
const _r = new THREE.Vector3();
const _rxn = new THREE.Vector3();

// Inverse effective mass of the free racket at a racket-frame point for an
// impulse along a racket-frame direction: 1/M + (r x n)^T I^-1 (r x n).
export function inverseEffectiveMass(pointLocal, dirLocal) {
  _r.subVectors(pointLocal, CM);
  _rxn.crossVectors(_r, dirLocal);
  return (
    1 / RACKET.mass +
    (_rxn.x * _rxn.x) / INERTIA.x +
    (_rxn.y * _rxn.y) / INERTIA.y +
    (_rxn.z * _rxn.z) / INERTIA.z
  );
}

// Face-on effective mass at (x across, y along the handle).
export function effectiveMass(x, y) {
  const b = y - CM_Y;
  return 1 / (1 / RACKET.mass + (b * b) / INERTIA.x + (x * x) / INERTIA.y);
}

// Apparent COR (rebound / incoming speed off a free, initially still racket).
export function apparentCor(eBallString, Me, m = BALL.mass) {
  const k = m / Me;
  return (eBallString - k) / (1 + k);
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Ball-string COR at a racket-frame point: 0.85 over the middle of the bed,
// falling to 0.80 toward the frame where the strings are short and stiff.
export function stringCor(pointLocal) {
  return RACKET.corString - (RACKET.corString - RACKET.corStringRim) * smooth(0.45, 0.8, bedRadius(pointLocal));
}

// Where on the racket a contact is, and how it feels.
export function classifyContact(contact) {
  const p = contact.pointLocal;
  const nl = contact.normalLocal;
  let part = contact.part;
  if (!part) part = racketPart(contact.ballCenterLocal || p);
  // A ball whose centre is over the string bed that first touches the top of
  // the frame is a strings hit near the rim (the bed gives ~1 cm under the
  // ball); only a contact on the frame's outer or inner wall is a frame hit.
  const onBed = contact.onBed !== undefined ? contact.onBed : bedRadius(contact.ballCenterLocal || p) < 1;
  let region;
  if (part === 'handle') region = 'handle';
  else if (part === 'throat') region = 'throat';
  else if (part === 'frame' && !(onBed && Math.abs(nl.z) > 0.6)) region = 'frame';
  else {
    const dy = p.y - SWEET_SPOT_Y;
    region = Math.sqrt(p.x * p.x + dy * dy) < RACKET.sweetRadius ? 'sweet' : 'strings';
  }
  const along = p.y - HEAD_CENTER_Y;
  return { region, offCentre: Math.sqrt(p.x * p.x + along * along), along, across: p.x };
}

// 0 = clean (vibration node, on the long axis) .. 1 = jarring
export function stingAt(pointLocal, region) {
  if (region === 'frame') return 1;
  if (region === 'handle') return 0.9;
  if (region === 'throat') return 0.8;
  const a = (pointLocal.y - NODE_Y) / 0.13;
  const c = pointLocal.x / 0.1;
  return Math.min(1, a * a + c * c);
}

const _u = new THREE.Vector3();
const _V = new THREE.Vector3();
const _vt = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _c = new THREE.Vector3();
const _cl = new THREE.Vector3();
const _qR = new THREE.Quaternion(); // racket orientation at contact
const _ms = new THREE.Vector3();
const _mp = new THREE.Vector3();
const _nl = new THREE.Vector3();
const _nw = new THREE.Vector3();

function separatingResult(ballVelocity, spinIn, quality, sting) {
  return {
    velocity: ballVelocity.clone(),
    spin: spinIn.clone(),
    cor: 0,
    corString: 0,
    normalSpeed: 0,
    exitSpeed: ballVelocity.length(),
    quality,
    sting,
    slid: false,
    separating: true,
  };
}

// Resolves an impact.
//   ballVelocity, ballSpin (rad/s, world), racketPointVelocity (world, at
//   contact.pointWorld), contact (from sweepBall), swingScale: multiplies the
//   racket speed (player power calibration).
// Returns { velocity, spin, cor (apparent COR at that point), corString,
// normalSpeed (closing speed along the normal), exitSpeed, quality, sting,
// slid, separating }.
export function resolveImpact({ ballVelocity, ballSpin = null, racketPointVelocity, contact, swingScale = 1 }) {
  const m = BALL.mass;
  const R = BALL.radius;
  const alpha = BALL.inertiaFactor;
  const spinIn = ballSpin || _ms.set(0, 0, 0);
  _V.copy(racketPointVelocity).multiplyScalar(swingScale);
  _u.subVectors(ballVelocity, _V);
  const quality = classifyContact(contact);
  const sting = stingAt(contact.pointLocal, quality.region);
  if (_u.dot(contact.normalWorld) >= 0) return separatingResult(ballVelocity, spinIn, quality, sting);

  const region = quality.region;
  // A near-rim strings hit that first touched the top of the frame: the
  // strings take it, square to the face.
  if (contact.racketMatrix) _qR.setFromRotationMatrix(contact.racketMatrix);
  else if (contact.racketQuaternion) _qR.copy(contact.racketQuaternion);
  else _qR.identity();
  let n = contact.normalWorld;
  let nLocal = contact.normalLocal;
  if ((region === 'sweet' || region === 'strings') && contact.part === 'frame') {
    nLocal = _nl.set(0, 0, Math.sign(contact.normalLocal.z) || 1);
    n = _nw.copy(nLocal).applyQuaternion(_qR);
  }
  _u.subVectors(ballVelocity, _V);
  const unEff = _u.dot(n);
  if (unEff >= 0) return separatingResult(ballVelocity, spinIn, quality, sting);
  let e;
  let mu;
  let eT;
  let spinKeep = 1;
  if (region === 'sweet' || region === 'strings') {
    e = stringCor(contact.pointLocal);
    mu = RACKET.stringFriction;
    eT = RACKET.stringTangentialCor;
  } else {
    e = region === 'frame' ? RACKET.corFrame : region === 'throat' ? RACKET.corThroat : RACKET.corHandle;
    mu = RACKET.frameFriction;
    eT = 0;
    spinKeep = RACKET.frameSpinKeep;
  }

  // Normal: two-body impulse with the racket's effective mass at the point
  const un = unEff;
  const invMe = inverseEffectiveMass(contact.pointLocal, nLocal);
  const jn = ((1 + e) * -un) / (1 + m * invMe); // impulse / ball mass
  const velocity = ballVelocity.clone().addScaledVector(n, jn);
  const spin = spinIn.clone();

  // Tangential: slip of the ball's contact point (at -R n) over the strings
  _vt.copy(_u).addScaledVector(n, -un);
  _vc.crossVectors(spinIn, n).multiplyScalar(-R).add(_vt);
  const slip = _vc.length();
  let slid = false;
  if (slip > 1e-6) {
    _c.copy(_vc).divideScalar(slip);
    // racket in-plane effective mass along the slip direction
    _cl.copy(_c).applyQuaternion(_qR.invert());
    const invMt = inverseEffectiveMass(contact.pointLocal, _cl);
    const jGrip = ((1 + eT) * slip) / (1 + 1 / alpha + m * invMt);
    const jSlide = mu * jn;
    slid = jSlide < jGrip;
    const jt = slid ? jSlide : jGrip;
    velocity.addScaledVector(_c, -jt);
    _mp.crossVectors(n, _c).multiplyScalar(jt / (alpha * R));
    spin.add(_mp);
  }
  if (spinKeep !== 1) spin.multiplyScalar(spinKeep);

  return {
    velocity,
    spin,
    cor: apparentCor(e, 1 / invMe, m),
    corString: e,
    normalSpeed: -un,
    exitSpeed: velocity.length(),
    quality,
    sting,
    slid,
    separating: false,
  };
}

// Controller pulse for an impact: a clean hit is a short crisp tap that gets
// stronger with impact speed; off-centre buzzes longer; the frame jars.
export function impactHaptics(result) {
  if (!result || result.separating) return { intensity: 0, duration: 0 };
  const power = Math.min(1, Math.max(0.1, result.normalSpeed / 40));
  const s = result.sting;
  const region = result.quality.region;
  if (region === 'frame' || region === 'throat' || region === 'handle') {
    return { intensity: Math.min(1, 0.6 + 0.4 * power), duration: Math.round(90 + 70 * power) };
  }
  return {
    intensity: Math.min(1, 0.18 + 0.55 * power + 0.3 * s * power),
    duration: Math.round(14 + 75 * s),
  };
}
