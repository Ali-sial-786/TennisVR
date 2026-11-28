// The net: band/cord along the top, mesh below it, and the two posts.
//
// Geometry (world frame, net in the plane z = 0, physics reference section 6):
//   cord  the white band folded over the steel cable is a horizontal cylinder
//         of radius NET_TUNING.cordRadius (1 cm) whose TOP is at netHeightAt(x),
//         so its axis runs 1 cm lower. It follows the net's sag: 0.914 m at
//         the centre strap, rising straight to 1.07 m at the singles sticks,
//         flat out to the posts at |x| = NET.postX.
//   mesh  the vertical sheet z = 0 below the cord axis, |x| <= NET.postX.
//   posts vertical cylinders of radius NET.postRadius at x = +-NET.postX with
//         rounded tops at NET.postHeight (capsules).
//
// Responses:
//   cord  sphere-cylinder contact with a low normal COR (the band and cable
//         are compliant: 0.25 for a hit on top, falling to the mesh's 0.1 for
//         a square hit on the side of the band, where the whole net gives;
//         rebound speed capped) and grip-slip friction at the contact point,
//         so spin matters the way it does on a real net cord: topspin rolls the ball
//         up and over, backspin bites and drags it back. The band also wraps
//         around a square hit and soaks up tangential speed (reference: 30-60%
//         extra loss), scaled by how square the hit is. The geometry decides
//         between "kisses the tape and carries on", "pops up and dribbles over"
//         and "falls back".
//   mesh  nearly dead: the net bellies out and drops the ball on the hitter's
//         side. Small normal COR (capped so a 60 m/s serve doesn't fly back
//         2 m), 80% of the in-plane speed gone, spin killed.
//   posts rigid-ish cylinders, COR 0.5 with some friction.
//
// Detection is continuous along the segment the ball centre moved in the
// sub-step (a 70 m/s ball travels 14 cm in 2 ms, the cord is 2 cm thick), so
// nothing tunnels. A ball that passes even 1 mm clear of the cord is not
// touched.
import * as THREE from 'three';
import { BALL, NET, netHeightAt } from '../core/constants.js';
import { contactImpulseBuffered, CI } from './bounce.js';

export const NET_TUNING = {
  cordRadius: 0.01, // rounded top of band + cable (NET.cordRadius is the bare cable)
  cordCor: 0.25, // normal COR for a hit on top of the cord (normal straight up)
  cordMaxRebound: 2, // m/s, cap on the normal rebound speed off the band
  cordMu: 0.5,
  cordEx: 0, // tangential COR on the cord (ball leaves rolling on it)
  cordWrap: 0.9, // extra tangential loss = cordWrap * (|v_n| / |v|)
  meshCor: 0.1,
  meshMaxRebound: 1.2, // m/s, cap on the rebound speed off the mesh
  meshKeep: 0.2, // fraction of in-plane velocity kept (80% damped)
  postCor: 0.5,
  postMu: 0.3,
};

const SLOPE = (NET.postHeight - NET.centreHeight) / NET.singlesStickX;
const SEP = 1e-6; // separation left after resolving a contact

// Height of the cord axis at x.
export function cordAxisHeight(x) {
  return netHeightAt(x) - NET_TUNING.cordRadius;
}
// Slope dy/dx of the cord axis at x.
function cordSlope(x) {
  const ax = Math.abs(x);
  if (ax >= NET.singlesStickX) return 0;
  return x >= 0 ? SLOPE : -SLOPE;
}

// The cord polyline (the same profile as netHeightAt) as 4 straight pieces:
// [xMin, xMax, axis intercept at x = 0, slope]
function pieces() {
  const cr = NET_TUNING.cordRadius;
  const px = NET.postX;
  const sx = NET.singlesStickX;
  return [
    [-px, -sx, NET.postHeight - cr, 0],
    [-sx, 0, NET.centreHeight - cr, -SLOPE],
    [0, sx, NET.centreHeight - cr, SLOPE],
    [sx, px, NET.postHeight - cr, 0],
  ];
}
let PIECES = pieces();
let piecesCordR = NET_TUNING.cordRadius;

// Smallest tau in [ta, tb] where a convex quadratic distance function
//   f(tau) = (u0 + tau du)^2 + (w0 + tau dw)^2 + (q0 + tau dq)^2 - r^2
// becomes <= 0 while decreasing. Returns -1 if none.
function firstTouch(u0, du, w0, dw, q0, dq, r, ta, tb) {
  const ua = u0 + ta * du;
  const wa = w0 + ta * dw;
  const qa = q0 + ta * dq;
  const fa = ua * ua + wa * wa + qa * qa - r * r;
  if (fa <= 0) {
    // already overlapping at the start of the range: a contact only if approaching
    return ua * du + wa * dw + qa * dq < 0 ? ta : -1;
  }
  const A = du * du + dw * dw + dq * dq;
  if (A < 1e-18) return -1;
  const B = 2 * (u0 * du + w0 * dw + q0 * dq);
  const C = u0 * u0 + w0 * w0 + q0 * q0 - r * r;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return -1;
  const t = (-B - Math.sqrt(disc)) / (2 * A);
  return t >= ta && t <= tb ? t : -1;
}

// Contact detection on the segment p0 -> p1 (ball centre). Fills and returns
// `hit` = {kind: 'tape'|'mesh'|'post', tau, side, post, cap} or null.
// kind 'tape' is the cord/band; side = which side of the net the ball came
// from (+1 near / -1 far); post = +1 / -1 for the post at x = +-postX.
export function netContact(p0, p1, radius, hit) {
  if (piecesCordR !== NET_TUNING.cordRadius) {
    PIECES = pieces();
    piecesCordR = NET_TUNING.cordRadius;
  }
  const cr = NET_TUNING.cordRadius;
  const rp = NET.postRadius;
  const reach = radius + Math.max(cr, rp) + 1e-4;
  const x0 = p0.x, y0 = p0.y, z0 = p0.z;
  const dx = p1.x - x0, dy = p1.y - y0, dz = p1.z - z0;
  // quick rejects: far from the plane, above everything, beyond the posts
  if ((z0 > reach && z0 + dz > reach) || (z0 < -reach && z0 + dz < -reach)) return null;
  if (y0 > NET.postHeight + reach && y0 + dy > NET.postHeight + reach) return null;
  const xLim = NET.postX + reach;
  if ((x0 > xLim && x0 + dx > xLim) || (x0 < -xLim && x0 + dx < -xLim)) return null;

  let best = 2;
  let kind = null;
  let post = 0;
  let cap = false;

  // 1) cord: a piecewise-straight cylinder
  const D = radius + cr;
  for (let i = 0; i < 4; i++) {
    const pc = PIECES[i];
    let ta = 0;
    let tb = 1;
    if (Math.abs(dx) < 1e-12) {
      if (x0 < pc[0] || x0 > pc[1]) continue;
    } else {
      let t1 = (pc[0] - x0) / dx;
      let t2 = (pc[1] - x0) / dx;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      ta = t1 > 0 ? t1 : 0;
      tb = t2 < 1 ? t2 : 1;
      if (ta > tb) continue;
    }
    const s = pc[3];
    const q = Math.sqrt(1 + s * s);
    // perpendicular distance to a sloped horizontal line: u = (y - a - s x)/sqrt(1+s^2)
    const u0 = (y0 - pc[2] - s * x0) / q;
    const du = (dy - s * dx) / q;
    const t = firstTouch(u0, du, z0, dz, 0, 0, D, ta, tb);
    if (t >= 0 && t < best) {
      best = t;
      kind = 'tape';
    }
  }

  // 2) mesh: the plane z = 0 below the cord axis
  const side = z0 > 0 ? 1 : z0 < 0 ? -1 : dz > 0 ? -1 : 1;
  {
    const g0 = side * z0 - radius;
    const g1 = side * (z0 + dz) - radius;
    let t = -1;
    if (g0 > 0 && g1 <= 0) t = g0 / (g0 - g1);
    else if (g0 <= 0 && side * dz < 0) t = 0;
    if (t >= 0 && t < best) {
      const xc = x0 + t * dx;
      const yc = y0 + t * dy;
      if (Math.abs(xc) <= NET.postX && yc < cordAxisHeight(xc)) {
        best = t;
        kind = 'mesh';
      }
    }
  }

  // 3) posts: capsules from the ground to NET.postHeight
  const hc = NET.postHeight - rp;
  for (let P = -1; P <= 1; P += 2) {
    const cx = P * NET.postX;
    const u0 = x0 - cx;
    if ((u0 > reach && u0 + dx > reach) || (u0 < -reach && u0 + dx < -reach)) continue;
    let t = firstTouch(u0, dx, z0, dz, 0, 0, radius + rp, 0, 1);
    if (t >= 0 && y0 + t * dy <= hc) {
      if (t < best) {
        best = t;
        kind = 'post';
        post = P;
        cap = false;
      }
    }
    t = firstTouch(u0, dx, z0, dz, y0 - hc, dy, radius + rp, 0, 1);
    if (t >= 0 && y0 + t * dy > hc && t < best) {
      best = t;
      kind = 'post';
      post = P;
      cap = true;
    }
  }

  if (kind === null) return null;
  hit.kind = kind;
  hit.tau = best;
  hit.side = side;
  hit.post = post;
  hit.cap = cap;
  return hit;
}

// Signed gap between the ball (centre `position`, `radius`) and the primitive
// in `hit`, its rate of change for `velocity`, and the contact normal
// (pointing from the net toward the ball) in hit.nx/ny/nz. Returns the gap.
export function netGap(position, velocity, hit, radius) {
  let nx = 0, ny = 0, nz = 0, g = 0;
  if (hit.kind === 'tape') {
    const x = position.x;
    const s = cordSlope(x);
    const dyA = position.y - cordAxisHeight(x);
    const k = 1 / (1 + s * s);
    const qx = -s * dyA * k;
    const qy = dyA * k;
    const qz = position.z;
    const d = Math.sqrt(qx * qx + qy * qy + qz * qz);
    if (d > 1e-12) {
      nx = qx / d;
      ny = qy / d;
      nz = qz / d;
    } else {
      nz = hit.side;
    }
    g = d - radius - NET_TUNING.cordRadius;
  } else if (hit.kind === 'mesh') {
    nz = hit.side;
    g = hit.side * position.z - radius;
  } else {
    const hc = NET.postHeight - NET.postRadius;
    const qx = position.x - hit.post * NET.postX;
    const qy = position.y > hc ? position.y - hc : 0;
    const qz = position.z;
    const d = Math.sqrt(qx * qx + qy * qy + qz * qz);
    if (d > 1e-12) {
      nx = qx / d;
      ny = qy / d;
      nz = qz / d;
    } else {
      nx = -hit.post;
    }
    g = d - radius - NET.postRadius;
  }
  hit.nx = nx;
  hit.ny = ny;
  hit.nz = nz;
  hit.gap = g;
  hit.rate = velocity.x * nx + velocity.y * ny + velocity.z * nz;
  return g;
}

// Applies the contact response for `hit` to state {position, velocity, spin}
// (the ball must be at the contact). Records the impact speed in hit.speed.
export function resolveNetContact(state, hit, radius) {
  const T = NET_TUNING;
  const p = state.position;
  const v = state.velocity;
  const w = state.spin;
  netGap(p, v, hit, radius);
  const speed = v.length();
  hit.speed = speed;
  if (hit.kind === 'mesh') {
    const s = hit.side;
    const vn = s * v.z;
    if (vn < 0) v.z = s * Math.min(-vn * T.meshCor, T.meshMaxRebound);
    v.x *= T.meshKeep;
    v.y *= T.meshKeep;
    w.set(0, 0, 0);
    p.z = s * (radius + SEP);
    return hit;
  }
  const nx = hit.nx, ny = hit.ny, nz = hit.nz;
  if (hit.kind === 'tape') {
    const vnIn = v.x * nx + v.y * ny + v.z * nz;
    // Over the top the cable holds the ball (cordCor); on the side of the
    // band the whole net gives and it is as dead as the mesh.
    let e = T.meshCor + (T.cordCor - T.meshCor) * (ny > 0 ? ny : 0);
    if (vnIn < 0 && -e * vnIn > T.cordMaxRebound) e = T.cordMaxRebound / -vnIn;
    CI[3] = nx;
    CI[4] = ny;
    CI[5] = nz;
    CI[6] = e;
    CI[7] = T.cordMu;
    CI[8] = T.cordEx;
    CI[9] = 1;
    if (contactImpulseBuffered(v, w) !== 0) {
      // the band wraps around a square hit: extra tangential loss
      const keep = Math.max(0, 1 - (T.cordWrap * -vnIn) / Math.max(speed, 1e-9));
      const vn = v.x * nx + v.y * ny + v.z * nz;
      v.x = vn * nx + (v.x - vn * nx) * keep;
      v.y = vn * ny + (v.y - vn * ny) * keep;
      v.z = vn * nz + (v.z - vn * nz) * keep;
    }
  } else {
    CI[3] = nx;
    CI[4] = ny;
    CI[5] = nz;
    CI[6] = T.postCor;
    CI[7] = T.postMu;
    CI[8] = 0;
    CI[9] = 1;
    contactImpulseBuffered(v, w);
  }
  // push out to touching distance
  if (hit.gap < SEP) {
    const push = SEP - hit.gap;
    p.x += nx * push;
    p.y += ny * push;
    p.z += nz * push;
  }
  return hit;
}

// Contract entry point: call after a flight sub-step with the ball centre's
// previous position. Detects contact on the segment prevPosition -> state.position,
// moves the ball back to the contact point, applies the response and returns
// {kind, position, tau, speed, nx, ny, nz} (shared object, valid until the
// next call) or null. BallSim uses netContact/netGap/resolveNetContact
// directly so it can also re-integrate to the exact contact time.
const _hit = { kind: null, tau: 0, side: 1, post: 0, cap: false, nx: 0, ny: 0, nz: 0, gap: 0, rate: 0, speed: 0, position: new THREE.Vector3() };
export function collideNet(prevPosition, state, radius = BALL.radius) {
  const hit = netContact(prevPosition, state.position, radius, _hit);
  if (!hit) return null;
  state.position.lerpVectors(prevPosition, state.position, hit.tau);
  resolveNetContact(state, hit, radius);
  hit.position.copy(state.position);
  return hit;
}
