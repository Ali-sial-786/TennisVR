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
import { hypot2 } from '../physics/hypot.js';

// Minimum time to travel from `pos` with velocity `vel` (Vector3s, y
// ignored) to `target`, under lim = {maxSpeed, accel, decel}. stop = true:
// arrive at rest (balanced); false: arrive at any speed (on the run).
// One-dimensional along the line, plus the time to kill the sideways
// velocity and any velocity pointing away. Everything is read from objects so
// a per-frame call never boxes numeric arguments; timeToReachInto writes the
// result to out[0] so the return value is not boxed either.
export function timeToReachInto(pos, vel, target, lim, stop, out) {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const vx = vel.x;
  const vz = vel.z;
  const V = lim.maxSpeed;
  const a = lim.accel;
  const b = lim.decel;
  let d = hypot2(dx, dz);
  const sp = hypot2(vx, vz);
  if (d < 1e-4) {
    out[0] = stop ? sp / b : 0;
    return;
  }
  const ux = dx / d;
  const uz = dz / d;
  let v0 = vx * ux + vz * uz;
  const vPerp = Math.abs(vx * uz - vz * ux);
  let t = (0.5 * vPerp) / b;
  if (v0 < 0) {
    t += -v0 / b;
    d += (v0 * v0) / (2 * b);
    v0 = 0;
  }
  if (v0 > V) v0 = V;
  if (stop) {
    const dStop = (v0 * v0) / (2 * b);
    if (dStop >= d) {
      // already braking
      out[0] = t + (2 * d) / Math.max(v0, 1e-6);
      return;
    }
    const vpk = Math.sqrt((d + (v0 * v0) / (2 * a)) / (1 / (2 * a) + 1 / (2 * b)));
    if (vpk <= V) {
      out[0] = t + (vpk - v0) / a + vpk / b;
      return;
    }
    const da = (V * V - v0 * v0) / (2 * a);
    const db = (V * V) / (2 * b);
    out[0] = t + (V - v0) / a + V / b + (d - da - db) / V;
    return;
  }
  const da = (V * V - v0 * v0) / (2 * a);
  if (da >= d) {
    out[0] = t + (Math.sqrt(v0 * v0 + 2 * a * d) - v0) / a;
    return;
  }
  out[0] = t + (V - v0) / a + (d - da) / V;
}

const _t = new Float64Array(1);
export function timeToReach(pos, vel, target, lim, stop) {
  timeToReachInto(pos, vel, target, lim, stop, _t);
  return _t[0];
}

// Steering request for one frame (reused object, see steer).
export function makeSteer() {
  return { tx: 0, tz: 0, tLeft: Infinity, vCap: 0, accel: 1, decel: 1, dt: 0, eager: 0.5, brake: true };
}

// One steering step. state = {position, velocity} (Vector3, y ignored);
// s = {tx, tz, tLeft (s to get there, Infinity = no hurry), vCap (<= the
// player's top speed), accel, decel, dt, eager 0..1 (how much of vCap to use
// even with plenty of time: players move purposefully, then wait), brake
// (false runs through the spot, timed to pass it exactly at the deadline - a
// ball that can only be reached on the run)}.
export function steer(state, s) {
  const p = state.position;
  const v = state.velocity;
  const dt = s.dt;
  const vCap = s.vCap;
  const dx = s.tx - p.x;
  const dz = s.tz - p.z;
  const d = hypot2(dx, dz);
  let wx = 0;
  let wz = 0;
  if (d > 0.004) {
    const vNeed = d / Math.max(dt, s.tLeft);
    let vDes;
    if (s.brake) {
      const vStop = Math.sqrt(2 * s.decel * 0.8 * Math.max(0, d - 0.002));
      vDes = Math.max(1.35 * vNeed, s.eager * vCap, Math.min(vCap, 0.8 + 2 * d) * 0.5);
      vDes = Math.min(vDes, vCap, vStop);
    } else {
      // on the run: pass the spot exactly at the deadline, no earlier
      vDes = Math.min(vCap, vNeed);
    }
    wx = (dx / d) * vDes;
    wz = (dz / d) * vDes;
  }
  let ex = wx - v.x;
  let ez = wz - v.z;
  const e = hypot2(ex, ez);
  if (e > 1e-9) {
    // speeding up (wanted speed higher and roughly the same way) uses accel;
    // braking and turning use the larger decel
    const s0 = hypot2(v.x, v.z);
    const sw = hypot2(wx, wz);
    const aLim = sw > s0 && wx * v.x + wz * v.z >= 0 ? s.accel : s.decel;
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
}

// Keep a movement target on the player's own half, inside the walls.
export function clampTarget(target, side) {
  const zs = zSign(side);
  const mx = BOUNDS.x - 0.5;
  if (target.x > mx) target.x = mx;
  else if (target.x < -mx) target.x = -mx;
  const z = zs * target.z;
  const zc = Math.min(BOUNDS.z - 0.5, Math.max(0.45, z));
  target.z = zs * zc;
  target.y = 0;
  return target;
}
