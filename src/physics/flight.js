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
//   K[2] clMax, K[3] spin decay, K[4] gravity
const K = new Float64Array(5);
// dt for stepFlightBuffered
export const FLIGHT_DT = new Float64Array(1);

function useEnv(env) {
  const rho = env.density ?? AIR.density;
  const k = (0.5 * rho * BALL_AREA) / M;
  K[0] = k * (env.cd ?? AIR.cd);
  K[1] = k;
  K[2] = env.clMax ?? AIR.clMax;
  K[3] = env.spinDecay ?? AIR.spinDecay;
  K[4] = env.gravity ?? GRAVITY;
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
export function stepFlightBuffered(state, env = AIR) {
  useEnv(env);
  const dt = FLIGHT_DT[0];
  const p = state.position;
  const v = state.velocity;
  const w = state.spin;
  const vx = v.x, vy = v.y, vz = v.z;
  const wx = w.x, wy = w.y, wz = w.z;
  const h2 = dt * 0.5;

  Y[0] = vx; Y[1] = vy; Y[2] = vz; Y[3] = wx; Y[4] = wy; Y[5] = wz;
  deriv();
  const a1x = D[0], a1y = D[1], a1z = D[2], b1x = D[3], b1y = D[4], b1z = D[5];

  const v2x = vx + h2 * a1x, v2y = vy + h2 * a1y, v2z = vz + h2 * a1z;
  Y[0] = v2x; Y[1] = v2y; Y[2] = v2z; Y[3] = wx + h2 * b1x; Y[4] = wy + h2 * b1y; Y[5] = wz + h2 * b1z;
  deriv();
  const a2x = D[0], a2y = D[1], a2z = D[2], b2x = D[3], b2y = D[4], b2z = D[5];

  const v3x = vx + h2 * a2x, v3y = vy + h2 * a2y, v3z = vz + h2 * a2z;
  Y[0] = v3x; Y[1] = v3y; Y[2] = v3z; Y[3] = wx + h2 * b2x; Y[4] = wy + h2 * b2y; Y[5] = wz + h2 * b2z;
  deriv();
  const a3x = D[0], a3y = D[1], a3z = D[2], b3x = D[3], b3y = D[4], b3z = D[5];

  const v4x = vx + dt * a3x, v4y = vy + dt * a3y, v4z = vz + dt * a3z;
  Y[0] = v4x; Y[1] = v4y; Y[2] = v4z; Y[3] = wx + dt * b3x; Y[4] = wy + dt * b3y; Y[5] = wz + dt * b3z;
  deriv();

  const h6 = dt / 6;
  p.x += h6 * (vx + 2 * v2x + 2 * v3x + v4x);
  p.y += h6 * (vy + 2 * v2y + 2 * v3y + v4y);
  p.z += h6 * (vz + 2 * v2z + 2 * v3z + v4z);
  v.x = vx + h6 * (a1x + 2 * a2x + 2 * a3x + D[0]);
  v.y = vy + h6 * (a1y + 2 * a2y + 2 * a3y + D[1]);
  v.z = vz + h6 * (a1z + 2 * a2z + 2 * a3z + D[2]);
  w.x = wx + h6 * (b1x + 2 * b2x + 2 * b3x + D[3]);
  w.y = wy + h6 * (b1y + 2 * b2y + 2 * b3y + D[4]);
  w.z = wz + h6 * (b1z + 2 * b2z + 2 * b3z + D[5]);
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
