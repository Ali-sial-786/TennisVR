// Tennis ball flight through still air: gravity, aerodynamic drag, Magnus lift
// from spin, and the slow decay of spin from skin friction on the felt.
//
// Why these models (see the physics reference, section 2):
//   drag    F_D = -1/2 rho A C_D |v| v, with a constant C_D = 0.55. Flight
//           measurements on new balls show C_D flat across rally speeds and
//           spins; 0.55 reproduces Cross's published trajectory tables.
//   lift    F_L = 1/2 rho A C_L |v|^2 along (w x v)/|w x v|, the Magnus
//           direction (topspin dips, backspin floats, sidespin curves). Only
//           the spin component perpendicular to the velocity makes lift, so
//           the spin parameter is S = R |w x v^| / |v| and
//           C_L = min(clMax, S / (2S + 1)) (Cross & Lindsey). The min is a
//           smooth one (width LIFT_KNEE): measured lift saturates smoothly,
//           and a kink would drop RK4 to 2nd order whenever a ball's spin
//           parameter crosses the cap (it does, right after most bounces).
//           It differs from the hard min by <= LIFT_KNEE/2 at the knee and
//           by < 0.1% at rally spin rates.
//   decay   dw/dt = -k |v| w (James & Haake found the spin-down rate scales
//           with w * v), k = AIR.spinDecay.
//
// The integrator is classic 4th-order Runge-Kutta over (position, velocity,
// spin). At the 2 ms sub-step the ball simulator uses it is accurate to well
// under a micrometre per second of flight; at 1/240 s it is still far inside
// any measurable error. Gravity-only motion is integrated exactly, so vacuum
// tests conserve energy to rounding.
//
// Every hot function works on plain numbers and module-level scratch: no
// allocations per call. (Doubles kept in module-level `let`s or passed to a
// call V8 does not inline are boxed - 16 B each - so the per-step constants
// and the derivative's inputs live in Float64Arrays, and stepFlightBuffered
// takes its dt from FLIGHT_DT for callers that must not box it.)
import { AIR, BALL, BALL_AREA, GRAVITY } from '../core/constants.js';
import { hypot2 } from './hypot.js';

const R = BALL.radius;
const M = BALL.mass;

// Optional air model override (tests switch the air off). Any missing field
// falls back to AIR, so {density: 0} is a vacuum and {spinDecay: 0} matches
// Cross's tables, which ignore spin decay.
//   env = { density, cd, clMax, spinDecay, gravity }
export const VACUUM = Object.freeze({ density: 0, spinDecay: 0 });

// Scratch: the derivative's input (vx, vy, vz, wx, wy, wz) and output
// (ax, ay, az, dwx, dwy, dwz)
const Y = new Float64Array(6);
const D = new Float64Array(6);
// Per-call constants resolved from env:
//   K[0] kDrag = 1/2 rho A C_D / m (1/m), K[1] kLift = 1/2 rho A / m (1/m),
//   K[2] clMax, K[3] spin decay, K[4] gravity, K[5] the smooth cap's constant part
const K = new Float64Array(6);
let airSet = false; // K holds AIR's (the game's only air: frozen)
// dt for stepFlightBuffered
export const FLIGHT_DT = new Float64Array(1);

function useEnv(env) {
  airSet = env === AIR;
  const rho = env.density ?? AIR.density;
  const k = (0.5 * rho * BALL_AREA) / M;
  K[0] = k * (env.cd ?? AIR.cd);
  K[1] = k;
  K[2] = env.clMax ?? AIR.clMax;
  K[3] = env.spinDecay ?? AIR.spinDecay;
  K[4] = env.gravity ?? GRAVITY;
  K[5] = 0.5 * (Math.sqrt(K[2] * K[2] + KNEE2) - K[2]);
}

// Width of the smooth cap on C_L (see the header).
export const LIFT_KNEE = 0.01;
const KNEE2 = LIFT_KNEE * LIFT_KNEE;
function smoothCap(cl, cap) {
  const d = cl - cap;
  return 0.5 * (cl + cap - Math.sqrt(d * d + KNEE2)) + 0.5 * (Math.sqrt(cap * cap + KNEE2) - cap);
}

// Lift coefficient for spin parameter S = R w_perp / v (Cross & Lindsey),
// smoothly capped at `cap`.
export function liftCoefficient(S, cap = AIR.clMax) {
  if (!(S > 0)) return 0;
  return smoothCap(S / (2 * S + 1), cap);
}

// Derivative of (velocity, spin) = Y, written to D. (smoothCap is written
// out: a call that is not inlined would box its arguments.)
function deriv() {
  const vx = Y[0], vy = Y[1], vz = Y[2], wx = Y[3], wy = Y[4], wz = Y[5];
  const kLift = K[1];
  const s2 = vx * vx + vy * vy + vz * vz;
  const s = Math.sqrt(s2);
  const kd = K[0] * s;
  let ax = -kd * vx;
  let ay = -K[4] - kd * vy;
  let az = -kd * vz;
  if (kLift > 0 && s > 1e-9) {
    // w x v; its length is |w_perp| * s
    const cx = wy * vz - wz * vy;
    const cy = wz * vx - wx * vz;
    const cz = wx * vy - wy * vx;
    const c = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (c > 1e-12) {
      const S = (R * c) / s2;
      const cl0 = S / (2 * S + 1);
      const cap = K[2];
      const d = cl0 - cap;
      const cl = 0.5 * (cl0 + cap - Math.sqrt(d * d + KNEE2)) + 0.5 * (Math.sqrt(cap * cap + KNEE2) - cap);
      const f = (kLift * cl * s2) / c; // |a_L| / |w x v|
      ax += f * cx;
      ay += f * cy;
      az += f * cz;
    }
  }
  const dw = -K[3] * s;
  D[0] = ax;
  D[1] = ay;
  D[2] = az;
  D[3] = dw * wx;
  D[4] = dw * wy;
  D[5] = dw * wz;
}

// Aerodynamic coefficients at a given speed and perpendicular spin rate (rad/s).
const _aero = { cd: AIR.cd, cl: 0, S: 0 };
export function aero(speed, spinRate, out = _aero, env = AIR) {
  const S = speed > 1e-9 ? (R * Math.abs(spinRate)) / speed : 0;
  out.cd = env.cd ?? AIR.cd;
  out.cl = liftCoefficient(S, env.clMax ?? AIR.clMax);
  out.S = S;
  return out;
}

// Total acceleration (gravity + drag + Magnus) of a ball in flight.
export function acceleration(velocity, spin, out, env = AIR) {
  useEnv(env);
  Y[0] = velocity.x;
  Y[1] = velocity.y;
  Y[2] = velocity.z;
  Y[3] = spin.x;
  Y[4] = spin.y;
  Y[5] = spin.z;
  deriv();
  return out.set(D[0], D[1], D[2]);
}

// Advances state = {position, velocity, spin} (THREE.Vector3s) by dt in place.
export function stepFlight(state, dt, env = AIR) {
  FLIGHT_DT[0] = dt;
  return stepFlightBuffered(state, env);
}

// stepFlight with dt read from FLIGHT_DT[0] (hot callers: no boxed argument).
// (perf pass 5) The derivative is written out four times, in locals: every
// prediction and every solved shot is thousands of these steps, and the calls
// through Y and D took a third of them. The same operations in the same order
// as deriv(), so the same bits (test/perfPass5.test.js).
export function stepFlightBuffered(state, env = AIR) {
  if (!airSet || env !== AIR) useEnv(env);
  const dt = FLIGHT_DT[0];
  const kDrag = K[0], kLift = K[1], cap = K[2], decay = K[3], g = K[4], capK = K[5];
  const lift = kLift > 0;
  const p = state.position;
  const v = state.velocity;
  const w = state.spin;
  const vx = v.x, vy = v.y, vz = v.z;
  const wx = w.x, wy = w.y, wz = w.z;
  const h2 = dt * 0.5;
  let s2, s, kd, dw;

  s2 = vx * vx + vy * vy + vz * vz;
  s = Math.sqrt(s2);
  kd = kDrag * s;
  let a1x = -kd * vx;
  let a1y = -g - kd * vy;
  let a1z = -kd * vz;
  if (lift && s > 1e-9) {
    const cx = wy * vz - wz * vy;
    const cy = wz * vx - wx * vz;
    const cz = wx * vy - wy * vx;
    const c = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (c > 1e-12) {
      const S = (R * c) / s2;
      const cl0 = S / (2 * S + 1);
      const d = cl0 - cap;
      const f = (kLift * (0.5 * (cl0 + cap - Math.sqrt(d * d + KNEE2)) + capK) * s2) / c;
      a1x += f * cx;
      a1y += f * cy;
      a1z += f * cz;
    }
  }
  dw = -decay * s;
  const b1x = dw * wx, b1y = dw * wy, b1z = dw * wz;

  const v2x = vx + h2 * a1x, v2y = vy + h2 * a1y, v2z = vz + h2 * a1z;
  const w2x = wx + h2 * b1x, w2y = wy + h2 * b1y, w2z = wz + h2 * b1z;
  s2 = v2x * v2x + v2y * v2y + v2z * v2z;
  s = Math.sqrt(s2);
  kd = kDrag * s;
  let a2x = -kd * v2x;
  let a2y = -g - kd * v2y;
  let a2z = -kd * v2z;
  if (lift && s > 1e-9) {
    const cx = w2y * v2z - w2z * v2y;
    const cy = w2z * v2x - w2x * v2z;
    const cz = w2x * v2y - w2y * v2x;
    const c = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (c > 1e-12) {
      const S = (R * c) / s2;
      const cl0 = S / (2 * S + 1);
      const d = cl0 - cap;
      const f = (kLift * (0.5 * (cl0 + cap - Math.sqrt(d * d + KNEE2)) + capK) * s2) / c;
      a2x += f * cx;
      a2y += f * cy;
      a2z += f * cz;
    }
  }
  dw = -decay * s;
  const b2x = dw * w2x, b2y = dw * w2y, b2z = dw * w2z;

  const v3x = vx + h2 * a2x, v3y = vy + h2 * a2y, v3z = vz + h2 * a2z;
  const w3x = wx + h2 * b2x, w3y = wy + h2 * b2y, w3z = wz + h2 * b2z;
  s2 = v3x * v3x + v3y * v3y + v3z * v3z;
  s = Math.sqrt(s2);
  kd = kDrag * s;
  let a3x = -kd * v3x;
  let a3y = -g - kd * v3y;
  let a3z = -kd * v3z;
  if (lift && s > 1e-9) {
    const cx = w3y * v3z - w3z * v3y;
    const cy = w3z * v3x - w3x * v3z;
    const cz = w3x * v3y - w3y * v3x;
    const c = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (c > 1e-12) {
      const S = (R * c) / s2;
      const cl0 = S / (2 * S + 1);
      const d = cl0 - cap;
      const f = (kLift * (0.5 * (cl0 + cap - Math.sqrt(d * d + KNEE2)) + capK) * s2) / c;
      a3x += f * cx;
      a3y += f * cy;
      a3z += f * cz;
    }
  }
  dw = -decay * s;
  const b3x = dw * w3x, b3y = dw * w3y, b3z = dw * w3z;

  const v4x = vx + dt * a3x, v4y = vy + dt * a3y, v4z = vz + dt * a3z;
  const w4x = wx + dt * b3x, w4y = wy + dt * b3y, w4z = wz + dt * b3z;
  s2 = v4x * v4x + v4y * v4y + v4z * v4z;
  s = Math.sqrt(s2);
  kd = kDrag * s;
  let a4x = -kd * v4x;
  let a4y = -g - kd * v4y;
  let a4z = -kd * v4z;
  if (lift && s > 1e-9) {
    const cx = w4y * v4z - w4z * v4y;
    const cy = w4z * v4x - w4x * v4z;
    const cz = w4x * v4y - w4y * v4x;
    const c = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (c > 1e-12) {
      const S = (R * c) / s2;
      const cl0 = S / (2 * S + 1);
      const d = cl0 - cap;
      const f = (kLift * (0.5 * (cl0 + cap - Math.sqrt(d * d + KNEE2)) + capK) * s2) / c;
      a4x += f * cx;
      a4y += f * cy;
      a4z += f * cz;
    }
  }
  dw = -decay * s;
  const b4x = dw * w4x, b4y = dw * w4y, b4z = dw * w4z;

  const h6 = dt / 6;
  p.x += h6 * (vx + 2 * v2x + 2 * v3x + v4x);
  p.y += h6 * (vy + 2 * v2y + 2 * v3y + v4y);
  p.z += h6 * (vz + 2 * v2z + 2 * v3z + v4z);
  v.x = vx + h6 * (a1x + 2 * a2x + 2 * a3x + a4x);
  v.y = vy + h6 * (a1y + 2 * a2y + 2 * a3y + a4y);
  v.z = vz + h6 * (a1z + 2 * a2z + 2 * a3z + a4z);
  w.x = wx + h6 * (b1x + 2 * b2x + 2 * b3x + b4x);
  w.y = wy + h6 * (b1y + 2 * b2y + 2 * b3y + b4y);
  w.z = wz + h6 * (b1z + 2 * b2z + 2 * b3z + b4z);
  return state;
}

// Spin vector from the convention in the build contract, for a ball whose
// horizontal direction of travel is `dirHorizontal` (y is ignored):
//   topspin  > 0 : w = topspin * (up x d)      (backspin < 0)
//   sidespin > 0 : w_y > 0, curves the ball to the LEFT of its travel
//   gyro         : spin about d itself (rifle spin; no lift, but it makes a
//                  kick serve jump sideways off the court)
// All in rad/s.
export function spinVector(dirHorizontal, topspin, sidespin = 0, out, gyro = 0) {
  const dx = dirHorizontal.x;
  const dz = dirHorizontal.z;
  const h = hypot2(dx, dz);
  if (h < 1e-12) return out.set(0, sidespin, 0);
  const ux = dx / h;
  const uz = dz / h;
  // up x d = (dz, 0, -dx)
  return out.set(topspin * uz + gyro * ux, sidespin, -topspin * ux + gyro * uz);
}

// Inverse of spinVector for a ball moving with `velocity` (HUD read-outs).
// Returns {topspin, sidespin, gyro} in rad/s. Pass `out` to avoid allocating.
export function spinComponents(velocity, spin, out = {}) {
  const h = hypot2(velocity.x, velocity.z);
  out.sidespin = spin.y;
  if (h < 1e-12) {
    out.topspin = hypot2(spin.x, spin.z);
    out.gyro = 0;
    return out;
  }
  const ux = velocity.x / h;
  const uz = velocity.z / h;
  out.topspin = spin.x * uz - spin.z * ux;
  out.gyro = spin.x * ux + spin.z * uz;
  return out;
}

// Drag-per-metre constant 1/2 rho A C_D / m for an env (used by rolling).
export function dragConstant(env = AIR) {
  return (0.5 * (env.density ?? AIR.density) * BALL_AREA * (env.cd ?? AIR.cd)) / M;
}
