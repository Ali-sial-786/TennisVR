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
  // (round 9: the Vector3 / Quaternion calls that take a number written out,
  // in the same order of operations: a call V8 does not inline boxes its
  // number arguments, ~90 B a frame here)
  if (_dq.w < 0) {
    _dq._x = -_dq._x;
    _dq._y = -_dq._y;
    _dq._z = -_dq._z;
    _dq._w = -_dq._w;
  }
  const sinHalf = Math.sqrt(_dq.x * _dq.x + _dq.y * _dq.y + _dq.z * _dq.z);
  S.angle = 2 * Math.atan2(sinHalf, _dq.w);
  const ax = S.axis;
  if (sinHalf > 1e-12) {
    ax.x = _dq.x / sinHalf;
    ax.y = _dq.y / sinHalf;
    ax.z = _dq.z / sinHalf;
  } else {
    ax.x = 1;
    ax.y = 0;
    ax.z = 0;
  }
  const dp = S.dp;
  dp.subVectors(cur.position, prev.position);
  const along = dp.x * ax.x + dp.y * ax.y + dp.z * ax.z;
  S.along = along;
  const pp = S.perp;
  pp.x = dp.x + ax.x * -along;
  pp.y = dp.y + ax.y * -along;
  pp.z = dp.z + ax.z * -along;
  S.linear = S.angle < 1e-7;
  const X = S.x;
  if (!S.linear) {
    // Solve (R - I) x = perp in the plane normal to the axis
    const c = Math.cos(S.angle);
    const s = Math.sin(S.angle);
    _t1.crossVectors(ax, pp);
    const cm = c - 1;
    const inv = 1 / (2 - 2 * c);
    X.x = (pp.x * cm + _t1.x * -s) * inv;
    X.y = (pp.y * cm + _t1.y * -s) * inv;
    X.z = (pp.z * cm + _t1.z * -s) * inv;
  } else {
    X.x = 0;
    X.y = 0;
    X.z = 0;
  }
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

// ------------------------------------------------- assisted swept contact
//
// The Play style's contact assist (src/game/assist.js), for the human's racket
// only. The racket is the same; what counts as touching it is more generous:
//   (a) the head (string bed and hoop) is tested against a larger ball,
//       A.radius instead of 33 mm; the throat and handle keep the real ball;
//   (b) a near miss: while the head moves faster than A.minSpeed, a ball
//       centre that comes within A.plane of the string plane inside the hoop
//       outline grown by A.grow along the racket and A.growAcross across it
//       counts too (either face).
// Both are swept exactly like sweepBall (the same screw motion, the same
// sub-steps scaled to the relative motion, the string-plane crossing
// backstop), so a fast racket can't tunnel past the bigger zone either, and a
// ball already inside the zone at the start of the frame only counts if it is
// still closing on the face. Classification (contact.assist.kind) is by
// where the ball centre is when it first touches: 'strings' (over the string
// bed), 'frame' (over the frame band), 'rescue' (beyond the frame: a near
// miss), 'throat' or 'handle' (the real ball on the rest of the racket). A
// head contact is reported on the face the ball is on: pointLocal is the ball
// centre projected onto the strings (clamped inside the bed), normalLocal is
// (0, 0, side). The ball itself is never moved: the game launches it from
// where it really is. src/game/assist.js decides what each kind becomes.
// sweepBall above is untouched: the 'off' Play style stays bit-identical.
//
// TIME_WINDOW: the contact-time window (A.lookBack, A.lookAhead, seconds).
// When the frame's sweep finds nothing and the head is swinging, the same
// racket motion is swept again against the ball as it was lookBack earlier
// (the swing came late) and then as it will be lookAhead later (early). A
// person sees the ball and the racket through tracking, prediction and the
// compositor, and judges a ball's depth worst of all in a headset; a swing
// that looks on time to them can be a frame or two off. The shifted ball is
// ballistic (this frame's acceleration) and must stay in the air: no window
// across a bounce. A window contact carries assist.shift (s) and its
// ballCenter is the shifted ball, so the game launches the ball from the
// strings where the player saw them meet it (a jump of at most a frame or
// two of the ball's flight).

// the call in progress: ball radius on the head, rescue plane, grown hoop
// semi-axes (a Float64Array: no boxed module-level doubles)
const _AS = new Float64Array(4);
const TIME_TRIES = new Float64Array(2);
let _asRescue = false;
let _asKind = 0; // 0 head (enlarged ball), 1 rest (real ball), 2 rescue

// The assisted sweep's distance functions pass their doubles through _E
// (never as arguments or return values: V8 boxes a double that crosses a
// call it does not inline, 16 B each, and a module-level `let` double on
// every store; that is what makes the plain sweep allocate ~1-3 KB on a
// frame it samples). Same arithmetic as sdEllipse / sdTube / sdf.
//   _E[0..3] ellipse in (px, py, a, b), _E[4] its distance out
//   _E[8..10] point (x, y, z), _E[11] head distance out, _E[12] rest
//   distance out
const _E = new Float64Array(16);

function sdEllipseE() {
  const E = _E;
  const px = E[0];
  const py = E[1];
  const a = E[2];
  const b = E[3];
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
  const dx = ax - a * tx;
  const dy = ay - b * ty;
  const d = Math.sqrt(dx * dx + dy * dy);
  E[4] = (px * px) / (a * a) + (py * py) / (b * b) < 1 ? -d : d;
}

// Tube around (x0, y0)-(x1, y1) of half sizes hw, hd at the point _E[8..10]
// (x mirrored when `mirror`): the distance in _E[4].
function sdTubeE(mirror, x0, y0, x1, y1, hw, hd) {
  const E = _E;
  const x = mirror ? Math.abs(E[8]) : E[8];
  const y = E[9];
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t = ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ox = x - (x0 + t * dx);
  const oy = y - (y0 + t * dy);
  E[0] = Math.sqrt(ox * ox + oy * oy);
  E[1] = E[10];
  E[2] = hw;
  E[3] = hd;
  sdEllipseE();
}

// String bed and hoop at _E[8..10]: _E[11]. (Same as sdf()'s first part.)
function sdfHeadE() {
  const E = _E;
  const z = E[10];
  E[0] = E[8];
  E[1] = E[9] - YC;
  E[2] = HOOP_B;
  E[3] = HOOP_A;
  sdEllipseE();
  const dc = E[4];
  const wy = Math.abs(z) - BED_H;
  const mx = dc > 0 ? dc : 0;
  const my = wy > 0 ? wy : 0;
  const bed = Math.min(Math.max(dc, wy), 0) + Math.sqrt(mx * mx + my * my);
  E[0] = dc;
  E[1] = z;
  E[2] = TUBE_W;
  E[3] = TUBE_D;
  sdEllipseE();
  E[11] = bed < E[4] ? bed : E[4];
}

// Throat, shaft and handle at _E[8..10]: _E[12] (Infinity away from
// them); _part (a small integer) says which.
function sdfRestE() {
  const E = _E;
  const x = E[8];
  const y = E[9];
  const z = E[10];
  if (y >= TH.y1 + 0.02) {
    E[12] = Infinity;
    return;
  }
  sdTubeE(true, TH.x0, TH.y0, TH.x1, TH.y1, TH.halfWidth, TH.halfDepth);
  const arm = E[4];
  sdTubeE(false, 0, SH.y0, 0, SH.y1, SH.halfWidth, SH.halfDepth);
  let d = Math.min(arm, E[4]);
  _part = P_THROAT;
  if (y < HD.length + 0.05) {
    const hx = Math.sqrt(x * x + z * z) - HD.radius;
    const hy = Math.abs(y - HD.length / 2) - HD.length / 2;
    const mx = hx > 0 ? hx : 0;
    const my = hy > 0 ? hy : 0;
    const h = Math.min(Math.max(hx, hy), 0) + Math.sqrt(mx * mx + my * my);
    if (h < d) {
      d = h;
      _part = P_HANDLE;
    }
  }
  E[12] = d;
}

// The frame's motion as plain numbers for the assisted sweep's samples
// (scalar maths in one place: passing doubles to three.js methods per sample
// boxes them, ~20 B a sample): screw p0, q0, axis, x, axis x x, along, angle;
// ball p0, v0, a; dt. Filled by sweepBallAssisted.
const _M = new Float64Array(34);
const M_P0 = 0, M_Q0 = 3, M_AX = 7, M_X = 10, M_AXX = 13, M_ALONG = 16, M_ANG = 17, M_LIN = 18, M_DP = 19, M_BP = 22, M_BV = 25, M_BA = 28, M_DT = 31, M_TOFF = 32, M_ROFF = 33;

function loadMotion(ball) {
  const m = _M;
  m[M_P0] = _S.p0.x;
  m[M_P0 + 1] = _S.p0.y;
  m[M_P0 + 2] = _S.p0.z;
  m[M_Q0] = _S.q0.x;
  m[M_Q0 + 1] = _S.q0.y;
  m[M_Q0 + 2] = _S.q0.z;
  m[M_Q0 + 3] = _S.q0.w;
  m[M_AX] = _S.axis.x;
  m[M_AX + 1] = _S.axis.y;
  m[M_AX + 2] = _S.axis.z;
  m[M_X] = _S.x.x;
  m[M_X + 1] = _S.x.y;
  m[M_X + 2] = _S.x.z;
  m[M_AXX] = _S.axis.y * _S.x.z - _S.axis.z * _S.x.y;
  m[M_AXX + 1] = _S.axis.z * _S.x.x - _S.axis.x * _S.x.z;
  m[M_AXX + 2] = _S.axis.x * _S.x.y - _S.axis.y * _S.x.x;
  m[M_ALONG] = _S.along;
  m[M_ANG] = _S.angle;
  m[M_LIN] = _S.linear ? 1 : 0;
  m[M_DP] = _S.dp.x;
  m[M_DP + 1] = _S.dp.y;
  m[M_DP + 2] = _S.dp.z;
  m[M_BP] = ball.position.x;
  m[M_BP + 1] = ball.position.y;
  m[M_BP + 2] = ball.position.z;
  m[M_BV] = ball.velocity.x;
  m[M_BV + 1] = ball.velocity.y;
  m[M_BV + 2] = ball.velocity.z;
  m[M_BA] = _sweepA.x;
  m[M_BA + 1] = _sweepA.y;
  m[M_BA + 2] = _sweepA.z;
  m[M_DT] = _sweepDt;
}

// The assisted gap at fraction tau = _E[13] (<= 0: touching), into _E[14]
// (see _E). Leaves the ball centre in racket coordinates in _E[8..10] (and
// in _loc when `pose`), which test decided it in _asKind, and with `pose`
// the racket pose (_rp, _rq) and the world ball centre (_bc): the contact.
function gapAssistE(pose) {
  const m = _M;
  const E = _E;
  const tau = E[13];
  // racket pose at tau (+ M_ROFF: the same motion carried on, for the
  // window's look at the next frame): q = (axis, tau angle) * q0; p as screwPoseAt
  const tr = tau + m[M_ROFF];
  const phi = tr * m[M_ANG];
  const h = 0.5 * phi;
  const sh = Math.sin(h);
  const ax = m[M_AX] * sh;
  const ay = m[M_AX + 1] * sh;
  const az = m[M_AX + 2] * sh;
  const aw = Math.cos(h);
  const bx = m[M_Q0];
  const by = m[M_Q0 + 1];
  const bz = m[M_Q0 + 2];
  const bw = m[M_Q0 + 3];
  const qx = ax * bw + aw * bx + ay * bz - az * by;
  const qy = ay * bw + aw * by + az * bx - ax * bz;
  const qz = az * bw + aw * bz + ax * by - ay * bx;
  const qw = aw * bw - ax * bx - ay * by - az * bz;
  let px;
  let py;
  let pz;
  if (m[M_LIN] > 0.5) {
    px = m[M_P0] + m[M_DP] * tr;
    py = m[M_P0 + 1] + m[M_DP + 1] * tr;
    pz = m[M_P0 + 2] + m[M_DP + 2] * tr;
  } else {
    const c1 = Math.cos(phi) - 1;
    const s1 = Math.sin(phi);
    const al = tr * m[M_ALONG];
    px = m[M_P0] + m[M_X] * c1 + m[M_AXX] * s1 + m[M_AX] * al;
    py = m[M_P0 + 1] + m[M_X + 1] * c1 + m[M_AXX + 1] * s1 + m[M_AX + 1] * al;
    pz = m[M_P0 + 2] + m[M_X + 2] * c1 + m[M_AXX + 2] * s1 + m[M_AX + 2] * al;
  }
  // ball at t = tau dt (+ the contact-time window's shift, see sweepBallAssisted)
  const t = tau * m[M_DT] + m[M_TOFF];
  const t2 = 0.5 * t * t;
  const wx = m[M_BP] + m[M_BV] * t + m[M_BA] * t2;
  const wy = m[M_BP + 1] + m[M_BV + 1] * t + m[M_BA + 1] * t2;
  const wz = m[M_BP + 2] + m[M_BV + 2] * t + m[M_BA + 2] * t2;
  // into the racket frame: conj(q) * (w - p)
  const dx = wx - px;
  const dy = wy - py;
  const dz = wz - pz;
  // v' = v + 2 r x (r x v + w v) with r = -q.xyz (the conjugate)
  const rx = -qx;
  const ry = -qy;
  const rz = -qz;
  const cx = ry * dz - rz * dy + qw * dx;
  const cy = rz * dx - rx * dz + qw * dy;
  const cz = rx * dy - ry * dx + qw * dz;
  const x = dx + 2 * (ry * cz - rz * cy);
  const y = dy + 2 * (rz * cx - rx * cz);
  const z = dz + 2 * (rx * cy - ry * cx);
  E[8] = x;
  E[9] = y;
  E[10] = z;
  if (pose) {
    _loc.set(x, y, z);
    _rp.set(px, py, pz);
    _rq.set(qx, qy, qz, qw);
    _bc.set(wx, wy, wz);
  }
  sdfHeadE();
  let g = E[11] - _AS[0];
  _asKind = 0;
  if (y < TH.y1 + 0.02) {
    sdfRestE();
    const r = E[12] - BALL.radius;
    if (r < g) {
      g = r;
      _asKind = 1;
    }
  }
  if (_asRescue) {
    E[0] = x;
    E[1] = y - YC;
    E[2] = _AS[3];
    E[3] = _AS[2];
    sdEllipseE();
    const gr = Math.max(Math.abs(z) - _AS[1], E[4]);
    if (gr < g) {
      g = gr;
      _asKind = 2;
    }
  }
  E[14] = g;
}

// gapAssistE at tau (the rare calls: bisection, the contact).
function gapAssistAt(tau, pose = false) {
  _E[13] = tau;
  gapAssistE(pose);
  return _E[14];
}

function bisectAssist(lo, hi) {
  for (let it = 0; it < 16; it++) {
    const m = 0.5 * (lo + hi);
    if (gapAssistAt(m) > 0) lo = m;
    else hi = m;
  }
  return hi;
}

const _hc = new THREE.Vector3();

// sweepBall with the Play style's contact assist (see above).
//   A: {radius (m, the ball's radius against the head), grow, growAcross
//       (m, rescue hoop growth along / across the racket; growAcross
//       defaults to grow), plane (m, rescue distance from the string plane),
//       minSpeed (m/s of head speed for a rescue; Infinity: no rescue),
//       lookBack, lookAhead (s, the contact-time window; 0 / absent: none),
//       maxJump (m, the most the window may move the ball: a faster ball
//       gets a shorter window)}
// Returns null or sweepBall's contact plus `assist: {kind, side, headSpeed,
// shift}` (shift: the window's time shift of the ball, s; 0 for a contact
// in the frame itself).
export function sweepBallAssisted(ball, prevPose, curPose, dt, accel, A) {
  computeScrew(prevPose, curPose, _S);
  _sweepP0 = ball.position;
  _sweepV0 = ball.velocity;
  _sweepA = accel || _zeroAccel;
  _sweepDt = dt;
  _AS[0] = A.radius;
  _AS[1] = A.plane;
  _AS[2] = HOOP_A + A.grow;
  _AS[3] = HOOP_B + (A.growAcross ?? A.grow);
  const W = _W;
  // the bounding-sphere reach (see scanAssist), the head speed (computed once
  // a pass gets past that test), the near-miss threshold
  const racketReach = _S.dp.length() + 2 * Math.sin(Math.min(Math.PI, _S.angle) / 2) * (RACKET.length + 0.01);
  const ballTravel = ball.velocity.length() * dt + 0.5 * _sweepA.length() * dt * dt;
  const growMax = Math.max(A.grow, A.growAcross ?? A.grow);
  W[W_TRAVEL] = racketReach + ballTravel;
  W[W_BOUND] = RACKET_BOUND + Math.max(A.radius, growMax + A.plane) + 0.5 * (racketReach + ballTravel) + 0.01;
  W[W_HEAD] = -1;
  W[W_MIN] = A.minSpeed;
  W[W_DT] = dt;
  loadMotion(ball);
  _M[M_TOFF] = 0;
  _M[M_ROFF] = 0;
  const c = scanAssist(ball, curPose);
  if (c || !(A.lookBack > 0 || A.lookAhead > 0)) return c;
  // The contact-time window (see TIME_WINDOW above): the racket of this
  // frame against the ball a moment earlier (a late swing) or later (an
  // early one). Only for a swing (no window for a racket held still in the
  // ball's path), and never across a bounce (the shifted ball must be in
  // the air on the same side of the ground).
  const R = BALL.radius;
  const tries = TIME_TRIES;
  // a fast ball gets a shorter window: the jump to the strings stays <= maxJump
  const vb = ball.velocity.length();
  const lim = A.maxJump > 0 && vb > 0 ? A.maxJump / vb : Infinity;
  tries[0] = -Math.min(A.lookBack || 0, lim);
  tries[1] = Math.min(A.lookAhead || 0, lim);
  for (let i = 0; i < 2; i++) {
    const off = tries[i];
    if (off === 0) continue;
    const y0 = ball.position.y + ball.velocity.y * off + 0.5 * _sweepA.y * off * off;
    const y1 = y0 + (ball.velocity.y + _sweepA.y * off) * dt + 0.5 * _sweepA.y * dt * dt;
    if (y0 < R || y1 < R) continue;
    _M[M_TOFF] = off;
    let w = scanAssist(ball, curPose);
    if (w && off > 0) {
      // Early? Only if the swing, carried on as it goes, would not meet the
      // ball in the next frame anyway (else the window would just take the
      // ordinary contact a frame early and jump the ball to the strings).
      _M[M_TOFF] = dt;
      _M[M_ROFF] = 1;
      if (scanAssist(ball, curPose)) w = null;
      _M[M_ROFF] = 0;
      if (w) {
        // the contact itself again (the look at the next frame overwrote the scratch)
        _M[M_TOFF] = off;
        w = scanAssist(ball, curPose);
      }
    }
    if (w) {
      w.assist.shift = off;
      _M[M_TOFF] = 0;
      return w;
    }
  }
  _M[M_TOFF] = 0;
  _M[M_ROFF] = 0;
  return null;
}

// sweepBallAssisted's scratch: W_TRAVEL racket reach + ball travel (m),
// W_BOUND the bounding-sphere test, W_HEAD head speed (-1: not yet),
// W_MIN the rescue's head speed, W_DT the frame.
const _W = new Float64Array(5);
const W_TRAVEL = 0, W_BOUND = 1, W_HEAD = 2, W_MIN = 3, W_DT = 4;

// One pass of the assisted sweep over the frame, the ball's time shifted by
// _M[M_TOFF] and the racket's by _M[M_ROFF] frames (both 0: the frame as it
// is). No double crosses a call here (see _E): it reads _W, _M, _S.
function scanAssist(ball, curPose) {
  const W = _W;
  const m = _M;
  const off = m[M_TOFF];
  const dt = W[W_DT];
  // quick reject against a bounding sphere at mid-frame (the largest zone):
  // the ball's distance from the racket's middle, in the racket's frame
  const E = _E;
  _asRescue = false;
  E[13] = 0.5;
  gapAssistE(false);
  const bx = E[8];
  const by = E[9] - RACKET_MID.y;
  const bz = E[10];
  if (bx * bx + by * by + bz * bz > W[W_BOUND] * W[W_BOUND]) return null;

  if (W[W_HEAD] < 0) {
    // head speed this frame (string-bed centre): the near miss needs a swing
    screwTwist(_S, dt, _vb, _vEnd);
    _t2.set(0, YC, 0).applyQuaternion(curPose.quaternion).add(curPose.position);
    _t1.subVectors(_t2, _S.p1);
    _hc.crossVectors(_vb, _t1).add(_vEnd);
    W[W_HEAD] = _hc.length();
  }
  _asRescue = W[W_HEAD] >= W[W_MIN];
  if (off !== 0 && !_asRescue) return null; // the time window is for a swing only

  const stepLen = 0.6 * (BALL.radius + BED_H);
  const steps = Math.min(400, Math.max(4, Math.ceil(W[W_TRAVEL] / stepLen)));

  E[13] = 0;
  gapAssistE(true);
  if (E[14] <= 0) {
    // already in the zone: a contact only if the ball is still closing on
    // the face it is on (or on the surface it touches)
    const side = _loc.z >= 0 ? 1 : -1;
    if (_asKind === 1) {
      racketNormal(_loc, _n);
      _w.copy(_n).applyQuaternion(_rq);
    } else _w.set(0, 0, side).applyQuaternion(_rq);
    _t1.subVectors(_bc, _S.p1);
    const vr = _t2.crossVectors(_vb, _t1).add(_vEnd);
    const closing = (off === 0 ? _t1.subVectors(ball.velocity, vr) : _t1.copy(ball.velocity).addScaledVector(_sweepA, off).sub(vr)).dot(_w);
    return closing < 0 ? makeAssistContact(0, side, W[W_HEAD]) : null;
  }
  // the samples: doubles through _E only (see there)
  let zPrev = E[10];
  let lo = 0;
  for (let k = 1; k <= steps; k++) {
    const tau = k / steps;
    E[13] = tau;
    gapAssistE(false);
    if (E[14] <= 0) {
      const side = zPrev >= 0 ? 1 : -1;
      return makeAssistContact(bisectAssist(lo, tau), side, W[W_HEAD]);
    }
    const z = E[10];
    if (zPrev * z < 0) {
      const sub = 32;
      for (let j = 1; j <= sub; j++) {
        E[13] = lo + ((tau - lo) * j) / sub;
        gapAssistE(false);
        if (E[14] <= 0) return makeAssistContact(bisectAssist(lo + ((tau - lo) * (j - 1)) / sub, lo + ((tau - lo) * j) / sub), zPrev >= 0 ? 1 : -1, W[W_HEAD]);
      }
      E[13] = tau;
      gapAssistE(false);
    }
    zPrev = E[10];
    lo = tau;
  }
  return null;
}

// side: the face the ball came at (+1: +Z, -1: -Z), from before the touch.
function makeAssistContact(tau, sideIn, headSpeed) {
  gapAssistAt(tau, true);
  const ballCenterLocal = _loc.clone();
  const racketMatrix = new THREE.Matrix4().compose(_rp, _rq, new THREE.Vector3(1, 1, 1));
  const ballCenter = _bc.clone();
  let kind;
  let pointLocal;
  let normalLocal;
  let part;
  if (_asKind === 1) {
    // the real ball on the throat or the handle: the physical contact
    _E[8] = _loc.x;
    _E[9] = _loc.y;
    _E[10] = _loc.z;
    sdfRestE();
    const d = _E[12];
    part = PARTS[_part];
    kind = part === 'handle' ? 'handle' : 'throat';
    normalLocal = racketNormal(ballCenterLocal, new THREE.Vector3());
    pointLocal = ballCenterLocal.clone().addScaledVector(normalLocal, -d);
  } else {
    // the head: on the face the ball is on, at its centre's foot on the strings
    const side = Math.abs(_loc.z) > 1e-4 ? (_loc.z > 0 ? 1 : -1) : sideIn;
    const r = bedRadius(_loc);
    _E[0] = _loc.x;
    _E[1] = _loc.y - YC;
    _E[2] = HOOP_B;
    _E[3] = HOOP_A;
    sdEllipseE();
    const over = _E[4]; // to the hoop centre line
    kind = r <= 1 ? 'strings' : over <= TUBE_W + BALL.radius ? 'frame' : 'rescue';
    part = kind === 'strings' ? 'strings' : 'frame';
    const k = r > 0.98 ? 0.98 / r : 1;
    pointLocal = new THREE.Vector3(_loc.x * k, YC + (_loc.y - YC) * k, side * BED_H);
    normalLocal = new THREE.Vector3(0, 0, side);
  }
  const normalWorld = normalLocal.clone().applyQuaternion(_rq);
  const pointWorld = pointLocal.clone().applyMatrix4(racketMatrix);
  return {
    tau,
    time: tau * _sweepDt,
    pointWorld,
    normalWorld,
    pointLocal,
    normalLocal,
    ballCenter,
    ballCenterLocal,
    racketMatrix,
    racketQuaternion: _rq.clone(),
    part,
    onBed: kind !== 'throat' && kind !== 'handle',
    assist: { kind, side: normalLocal.z >= 0 ? 1 : -1, headSpeed, shift: 0 },
  };
}

// Move an assisted head contact to another point of the string bed (racket
// frame x, y), keeping its face: the world point follows.
export function moveContactOnBed(contact, x, y) {
  const side = contact.normalLocal.z >= 0 ? 1 : -1;
  contact.pointLocal.set(x, y, side * BED_H);
  contact.normalLocal.set(0, 0, side);
  _qR.setFromRotationMatrix(contact.racketMatrix);
  contact.normalWorld.copy(contact.normalLocal).applyQuaternion(_qR);
  contact.pointWorld.copy(contact.pointLocal).applyMatrix4(contact.racketMatrix);
  contact.part = 'strings';
  contact.onBed = true;
  return contact;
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
// falling to 0.80 toward the frame where the strings are short and stiff, and
// a little with the closing speed along the normal (m/s: RACKET.corStringFade).
export function stringCor(pointLocal, closing = 0) {
  const F = RACKET.corStringFade;
  const fade = closing > F.from ? Math.min(F.max, F.slope * (closing - F.from)) : 0;
  return RACKET.corString - (RACKET.corString - RACKET.corStringRim) * smooth(0.45, 0.8, bedRadius(pointLocal)) - fade;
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
    e = stringCor(contact.pointLocal, -unEff);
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

// Controller feel of an impact, as a short pattern of pulses (what a
// GamepadHapticActuator can play: one intensity for a duration at a time).
// Round 8: Touch Plus barely shows a pulse under ~20 ms or ~0.3, and these
// were 12-22 ms from 0.22: every pulse here is now at least 30 ms and 0.35,
// but the clean hit's tail (HAPTIC_IMPACT).
//   - strings: a firm tap (35-50 ms at 0.5-1.0, both growing with the impact
//     speed) and a 25 ms tail at ~0.15 straight after it: the string bed
//     letting the ball go; away from the vibration node (sting) a buzz
//     (>= 0.35, 30-80 ms, the more the further off) replaces the tail, so an
//     off-centre hit rings on in the hand;
//   - frame: a hard jolt and two rattling buzzes with gaps you can feel
//     (longer and rougher than any strings hit);
//   - throat / handle: a long dead knock and a short buzz;
//   - assist (sweepBallAssisted's contact.assist): a near miss or a frame /
//     throat touch the Play style turned into a strings hit is a soft, dull
//     thud (one long, flat pulse): still a hit, but nothing like the tap of
//     a clean one, so the hand learns which swings were really on the strings.
// Returns {intensity (the peak), duration (ms to the end of the last
// pulse), pulses: [delay ms, intensity 0..1, duration ms, ...]} (the first
// pulse has delay 0). intensity / duration alone are the old single pulse.
export const HAPTIC_IMPACT = Object.freeze({ tapMs: [35, 50], tap: [0.5, 1.0], tailMs: 25, tail: 0.15, floor: 0.35, floorMs: 30 });
export function impactHaptics(result, assist = null) {
  if (!result || result.separating) return { intensity: 0, duration: 0, pulses: [] };
  const p = Math.min(1, Math.max(0.1, result.normalSpeed / 40));
  const s = result.sting;
  const region = result.quality.region;
  const H = HAPTIC_IMPACT;
  // p 0.1..1 -> 0..1
  const q = (p - 0.1) / 0.9;
  let pulses;
  if (assist && (assist.kind === 'rescue' || assist.converted)) {
    pulses = [0, 0.35 + 0.25 * q, 60];
  } else if (region === 'frame') {
    const a = Math.round(45 + 15 * q);
    pulses = [0, Math.min(1, 0.8 + 0.2 * q), a, a + 15, 0.6 + 0.25 * q, 40, a + 70, 0.45 + 0.2 * q, Math.round(45 + 30 * q)];
  } else if (region === 'throat' || region === 'handle') {
    pulses = [0, Math.min(1, 0.6 + 0.3 * q), 70, 90, 0.4 + 0.15 * q, 45];
  } else {
    const tap = Math.round(H.tapMs[0] + (H.tapMs[1] - H.tapMs[0]) * q);
    pulses = [0, Math.min(1, H.tap[0] + (H.tap[1] - H.tap[0]) * q + 0.1 * s * q), tap];
    if (s > 0.3) pulses.push(tap, Math.max(H.floor, (0.25 + 0.35 * s) * (0.5 + 0.5 * p)), Math.max(H.floorMs, Math.round(20 + 60 * s)));
    else pulses.push(tap, H.tail, H.tailMs);
  }
  let peak = 0;
  let end = 0;
  for (let i = 0; i < pulses.length; i += 3) {
    pulses[i + 1] = Math.min(1, pulses[i + 1]);
    peak = Math.max(peak, pulses[i + 1]);
    end = Math.max(end, pulses[i] + pulses[i + 2]);
  }
  return { intensity: peak, duration: end, pulses };
}
