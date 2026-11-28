// Footwork physics for the computer player: how long it takes to get
// somewhere, and a per-frame steering step that never exceeds the player's
// top speed or acceleration.
//
// The body is a point on the court with a velocity. Speeding up is limited by
// `accel`, braking (and changing direction) by `decel` (players brake harder
// than they accelerate). The steering is an "arrive" controller: it moves
// purposefully toward the target, fast enough to make the deadline, and
// brakes so it reaches the spot nearly stopped (balanced). Everything is
// plain numbers: no allocation.
import { BOUNDS, zSign } from '../core/constants.js';

// Minimum time to travel from (px, pz) with velocity (vx, vz) to (tx, tz).
// stop = true: arrive at rest (balanced); false: arrive at any speed (on the
// run). One-dimensional along the line, plus the time to kill the sideways
// velocity and any velocity pointing away.
export function timeToReach(px, pz, vx, vz, tx, tz, maxSpeed, accel, decel, stop) {
  const dx = tx - px;
  const dz = tz - pz;
  let d = Math.hypot(dx, dz);
  const sp = Math.hypot(vx, vz);
  if (d < 1e-4) return stop ? sp / decel : 0;
  const ux = dx / d;
  const uz = dz / d;
  let v0 = vx * ux + vz * uz;
  const vPerp = Math.abs(vx * uz - vz * ux);
  let t = (0.5 * vPerp) / decel;
  if (v0 < 0) {
    t += -v0 / decel;
    d += (v0 * v0) / (2 * decel);
    v0 = 0;
  }
  if (v0 > maxSpeed) v0 = maxSpeed;
  const V = maxSpeed;
  const a = accel;
  const b = decel;
  if (stop) {
    const dStop = (v0 * v0) / (2 * b);
    if (dStop >= d) return t + (2 * d) / Math.max(v0, 1e-6); // already braking
    const vpk2 = (d + (v0 * v0) / (2 * a)) / (1 / (2 * a) + 1 / (2 * b));
    const vpk = Math.sqrt(vpk2);
    if (vpk <= V) return t + (vpk - v0) / a + vpk / b;
    const da = (V * V - v0 * v0) / (2 * a);
    const db = (V * V) / (2 * b);
    return t + (V - v0) / a + V / b + (d - da - db) / V;
  }
  const da = (V * V - v0 * v0) / (2 * a);
  if (da >= d) return t + (Math.sqrt(v0 * v0 + 2 * a * d) - v0) / a;
  return t + (V - v0) / a + (d - da) / V;
}

// One steering step. state = {position, velocity} (Vector3, y ignored),
// toward (tx, tz) with `tLeft` seconds to get there (Infinity = no hurry).
// vCap <= maxSpeed. `eager` 0..1: how much of vCap to use even when there is
// plenty of time (players move purposefully, then wait). Returns the speed.
export function steer(state, tx, tz, tLeft, vCap, accel, decel, dt, eager = 0.5) {
  const p = state.position;
  const v = state.velocity;
  const dx = tx - p.x;
  const dz = tz - p.z;
  const d = Math.hypot(dx, dz);
  let wx = 0;
  let wz = 0;
  if (d > 0.004) {
    const vStop = Math.sqrt(2 * decel * 0.8 * Math.max(0, d - 0.002));
    const vNeed = d / Math.max(0.05, tLeft);
    let vDes = Math.max(1.35 * vNeed, eager * vCap, Math.min(vCap, 0.8 + 2 * d) * 0.5);
    vDes = Math.min(vDes, vCap, vStop);
    wx = (dx / d) * vDes;
    wz = (dz / d) * vDes;
  }
  let ex = wx - v.x;
  let ez = wz - v.z;
  const e = Math.hypot(ex, ez);
  if (e > 1e-9) {
    // speeding up (wanted speed higher and roughly the same way) uses accel;
    // braking and turning use the larger decel
    const s0 = Math.hypot(v.x, v.z);
    const sw = Math.hypot(wx, wz);
    const aLim = sw > s0 && wx * v.x + wz * v.z >= 0 ? accel : decel;
    const lim = aLim * dt;
    if (e > lim) {
      ex *= lim / e;
      ez *= lim / e;
    }
    v.x += ex;
    v.z += ez;
  }
  v.y = 0;
  p.x += v.x * dt;
  p.z += v.z * dt;
  p.y = 0;
  return Math.hypot(v.x, v.z);
}

// Keep a movement target on the player's own half, inside the walls.
export function clampTarget(target, side) {
  const zs = zSign(side);
  const mx = BOUNDS.x - 0.6;
  if (target.x > mx) target.x = mx;
  else if (target.x < -mx) target.x = -mx;
  const z = zs * target.z;
  const zc = Math.min(BOUNDS.z - 0.6, Math.max(0.45, z));
  target.z = zs * zc;
  target.y = 0;
  return target;
}
