// Shot solver: the launch velocity that puts a ball with a given spin on a
// target, so every shot the AI (or a serve machine) plays is a real physical
// flight, not a scripted curve.
//
//   solveShot             fixed launch speed: find the elevation (low drive
//                         or high lob) and a small azimuth correction that
//                         cancels sidespin curve, so the FIRST BOUNCE lands on
//                         target.
//   solveShotByClearance  speed AND elevation: land on target and pass the
//                         net with the ball's bottom `clearance` above the net
//                         top. This is how players think ("a metre over the
//                         net, deep to the backhand").
//   solveToss             velocity for a ball released at `from` to pass
//                         through `to` after `time` (serve tosses, feeds).
//
// How: the flight is the same RK4 stepper as the game (flight.js), run at a
// coarse 10 ms step for the search (RK4 at 10 ms lands within ~1e-6 m of the
// 2 ms result), with Hermite interpolation for the exact landing and net
// crossing. Roots are bracketed and found with Illinois regula falsi; the
// azimuth is corrected alongside (lateral miss / distance). The answer is
// then re-flown at the game's 2 ms step and polished if needed, so what the
// caller gets is what BallSim will do (net contact aside: clearance is
// reported for the ideal flight, negative when it would hit the net).
// Typical cost 0.1-0.6 ms per solve in Node.
import * as THREE from 'three';
import { AIR, BALL, GRAVITY, netHeightAt } from '../core/constants.js';
import { stepFlight, spinVector } from './flight.js';
import { herm, hermRoot } from './ballSim.js';

const R = BALL.radius;
const DEG = Math.PI / 180;

export const SOLVER_TUNING = {
  coarseDt: 0.01, // s, search step
  fineDt: 0.002, // s, verification step (BallSim's sub-step)
  maxSpeed: 75, // m/s, fastest launch solveShotByClearance will consider
  minSpeed: 1,
  maxFlight: 8, // s
  landTol: 0.001, // m, internal landing tolerance
  clearTol: 0.002, // m, internal clearance tolerance
  acceptLand: 0.03, // m, final acceptance (else null)
  acceptClear: 0.02, // m
};

// ---------------------------------------------------------------------------
// One flight to the first bounce (ground contact of the ball centre at y = R).

const _st = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() };
const F = { landed: false, t: 0, x: 0, z: 0, vx: 0, vy: 0, vz: 0, apex: 0, netCrossed: false, netX: 0, netY: 0, netT: 0 };

function fly(px, py, pz, vx, vy, vz, wx, wy, wz, dt, env) {
  const p = _st.position.set(px, py, pz);
  const v = _st.velocity.set(vx, vy, vz);
  _st.spin.set(wx, wy, wz);
  F.landed = false;
  F.netCrossed = false;
  F.apex = py;
  let t = 0;
  let x0 = px, y0 = py, z0 = pz, u0 = vx, w0 = vy, s0 = vz;
  const maxT = SOLVER_TUNING.maxFlight;
  while (t < maxT) {
    stepFlight(_st, dt, env);
    const x1 = p.x, y1 = p.y, z1 = p.z, u1 = v.x, w1 = v.y, s1 = v.z;
    if (w0 > 0 && w1 <= 0) {
      const tau = w0 / (w0 - w1);
      const ya = herm(y0, w0 * dt, y1, w1 * dt, tau);
      if (ya > F.apex) F.apex = ya;
    } else if (y1 > F.apex) F.apex = y1;
    if (!F.netCrossed && ((z0 > 0 && z1 <= 0) || (z0 < 0 && z1 >= 0))) {
      const tau = hermRoot(z0, s0 * dt, z1, s1 * dt, 0, 1);
      F.netCrossed = true;
      F.netX = herm(x0, u0 * dt, x1, u1 * dt, tau);
      F.netY = herm(y0, w0 * dt, y1, w1 * dt, tau);
      F.netT = t + tau * dt;
    }
    if (y1 <= R && w1 < 0) {
      const tau = y0 > R ? hermRoot(y0 - R, w0 * dt, y1 - R, w1 * dt, 0, 1) : 0;
      F.landed = true;
      F.t = t + tau * dt;
      F.x = herm(x0, u0 * dt, x1, u1 * dt, tau);
      F.z = herm(z0, s0 * dt, z1, s1 * dt, tau);
      F.vx = u0 + (u1 - u0) * tau;
      F.vy = w0 + (w1 - w0) * tau;
      F.vz = s0 + (s1 - s0) * tau;
      return F;
    }
    t += dt;
    x0 = x1; y0 = y1; z0 = z1; u0 = u1; w0 = w1; s0 = s1;
  }
  return F;
}

// ---------------------------------------------------------------------------
// Aim geometry: unit u toward the target, w = u rotated +90 deg about y.
// A launch direction is u rotated by `psi` about +y; positive psi moves the
// landing by about +d*psi along w.

function makeAim(from, target, topspin, sidespin, gyro, env) {
  const dx = target.x - from.x;
  const dz = target.z - from.z;
  const d = Math.hypot(dx, dz);
  return {
    from, target, d, ux: dx / d, uz: dz / d, wx: dz / d, wz: -dx / d,
    topspin, sidespin, gyro, env,
    fwd: 0, lat: 0, // last errors (m)
    hx: 0, hz: 0, // last launch direction
  };
}

const _h = new THREE.Vector3();
const _w = new THREE.Vector3();

// Fly the shot (speed, elevation theta, azimuth offset psi); sets aim.fwd and
// aim.lat (landing error along u and w). Returns F.
function shoot(aim, speed, theta, psi, dt) {
  const c = Math.cos(psi);
  const s = Math.sin(psi);
  const hx = aim.ux * c + aim.uz * s;
  const hz = -aim.ux * s + aim.uz * c;
  aim.hx = hx;
  aim.hz = hz;
  _h.set(hx, 0, hz);
  spinVector(_h, aim.topspin, aim.sidespin, _w, aim.gyro);
  const ch = Math.cos(theta) * speed;
  const f = aim.from;
  fly(f.x, f.y, f.z, ch * hx, Math.sin(theta) * speed, ch * hz, _w.x, _w.y, _w.z, dt, aim.env);
  if (!F.landed) {
    aim.fwd = 1e3;
    aim.lat = 0;
    return F;
  }
  const ex = F.x - aim.target.x;
  const ez = F.z - aim.target.z;
  aim.fwd = ex * aim.ux + ez * aim.uz;
  aim.lat = ex * aim.wx + ez * aim.wz;
  return F;
}

// Illinois regula falsi on [a, b] with fa, fb of opposite sign.
function illinois(fn, a, fa, b, fb, tol, maxIter = 40) {
  let side = 0;
  for (let i = 0; i < maxIter; i++) {
    let c = (a * fb - b * fa) / (fb - fa);
    if (!(c > Math.min(a, b) && c < Math.max(a, b))) c = 0.5 * (a + b);
    const fc = fn(c);
    if (Math.abs(fc) < tol) return c;
    if (fc * fb > 0) {
      b = c;
      fb = fc;
      if (side === -1) fa *= 0.5;
      side = -1;
    } else {
      a = c;
      fa = fc;
      if (side === 1) fb *= 0.5;
      side = 1;
    }
    if (Math.abs(b - a) < 1e-10) return c;
  }
  return NaN;
}

function result(aim, speed, theta, psi, extra) {
  const ch = Math.cos(theta) * speed;
  const velocity = new THREE.Vector3(ch * aim.hx, Math.sin(theta) * speed, ch * aim.hz);
  const spin = spinVector(velocity, aim.topspin, aim.sidespin, new THREE.Vector3(), aim.gyro);
  const netClearance = F.netCrossed ? F.netY - R - netHeightAt(F.netX) : Infinity;
  return {
    position: new THREE.Vector3(aim.from.x, aim.from.y, aim.from.z),
    velocity,
    spin,
    speed,
    elevation: theta,
    azimuth: Math.atan2(aim.hx, aim.hz), // direction of travel: (sin az, 0, cos az)
    flightTime: F.t,
    apex: F.apex,
    netClearance,
    netCrossing: F.netCrossed ? new THREE.Vector3(F.netX, F.netY, 0) : null,
    landing: new THREE.Vector3(F.x, R, F.z),
    landingVelocity: new THREE.Vector3(F.vx, F.vy, F.vz),
    ...extra,
  };
}

function finite(...xs) {
  for (const x of xs) if (!Number.isFinite(x)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Fixed speed.

const LOW_SCAN = [-60, -40, -25, -15, -9, -5, -2, 1, 4, 7, 10, 14, 18, 23, 28, 34, 40, 47, 55].map((d) => d * DEG);
const HIGH_SCAN = [86, 80, 74, 68, 62, 56, 50, 45, 40, 35, 30, 25, 20, 15].map((d) => d * DEG);

// Solve elevation (and azimuth) for one branch at fixed speed.
function solveBranch(aim, speed, branch) {
  const T = SOLVER_TUNING;
  const dt = T.coarseDt;
  const scan = branch === 'low' ? LOW_SCAN : HIGH_SCAN;
  let psi = 0;
  const fwdAt = (th) => {
    shoot(aim, speed, th, psi, dt);
    return aim.fwd;
  };
  // bracket the root of fwd(theta) along the scan
  let a = NaN, fa = 0, b = NaN, fb = 0;
  let prevT = NaN, prevF = 0;
  let bestT = NaN, bestF = -Infinity;
  for (let i = 0; i < scan.length; i++) {
    const th = scan[i];
    const f = fwdAt(th);
    if (f > bestF) {
      bestF = f;
      bestT = th;
    }
    if (f >= 0) {
      if (i === 0) {
        // even the extreme launch overshoots: steeper still?
        const th2 = branch === 'low' ? -85 * DEG : 89 * DEG;
        const f2 = fwdAt(th2);
        if (f2 >= 0) return null;
        a = th2; fa = f2; b = th; fb = f;
      } else {
        a = prevT; fa = prevF; b = th; fb = f;
      }
      break;
    }
    prevT = th;
    prevF = f;
  }
  if (Number.isNaN(a)) {
    // never reached the target on the scan: check the true maximum range
    const lo = Math.max(bestT - 7 * DEG, -60 * DEG);
    const hi = Math.min(bestT + 7 * DEG, 86 * DEG);
    let x1 = lo + 0.382 * (hi - lo), x2 = lo + 0.618 * (hi - lo);
    let f1 = fwdAt(x1), f2 = fwdAt(x2);
    let l = lo, h = hi;
    for (let i = 0; i < 18 && Math.max(f1, f2) < 0; i++) {
      if (f1 > f2) { h = x2; x2 = x1; f2 = f1; x1 = l + 0.382 * (h - l); f1 = fwdAt(x1); }
      else { l = x1; x1 = x2; f1 = f2; x2 = l + 0.618 * (h - l); f2 = fwdAt(x2); }
    }
    if (Math.max(f1, f2) < 0) return null; // out of range at this speed
    const tm = f1 > f2 ? x1 : x2;
    const fm = Math.max(f1, f2);
    if (branch === 'low') { a = l; fa = fwdAt(l); b = tm; fb = fm; }
    else { a = h; fa = fwdAt(h); b = tm; fb = fm; }
    if (fa >= 0) return null;
  }
  let theta = illinois(fwdAt, a, fa, b, fb, T.landTol);
  if (Number.isNaN(theta)) return null;
  // joint polish of elevation and azimuth; slope from the bracket
  let slope = (fb - fa) / (b - a);
  const polish = (stepDt, iters) => {
    for (let i = 0; i < iters; i++) {
      shoot(aim, speed, theta, psi, stepDt);
      if (Math.abs(aim.fwd) < T.landTol && Math.abs(aim.lat) < T.landTol) return true;
      const f0 = aim.fwd;
      const dLand = Math.max(1, aim.d + aim.fwd);
      psi -= aim.lat / dLand;
      const dth = -f0 / slope;
      theta += Math.max(-5 * DEG, Math.min(5 * DEG, dth));
    }
    shoot(aim, speed, theta, psi, stepDt);
    return Math.abs(aim.fwd) < T.landTol * 3 && Math.abs(aim.lat) < T.landTol * 3;
  };
  polish(dt, 8);
  // refresh the slope locally (cheap, improves the fine polish)
  shoot(aim, speed, theta + 1e-3, psi, dt);
  const fp = aim.fwd;
  shoot(aim, speed, theta, psi, dt);
  if (Math.abs(fp - aim.fwd) > 1e-9) slope = (fp - aim.fwd) / 1e-3;
  // verify (and if needed polish) with the game's step
  if (!polish(T.fineDt, 4)) return null;
  if (Math.hypot(aim.fwd, aim.lat) > T.acceptLand) return null;
  return { theta, psi };
}

// Launch velocity for a shot at fixed `speed` whose first bounce lands on
// `target` (y ignored). topspin / sidespin / gyro in rad/s (see spinVector).
// loft: 'low' (drive), 'high' (lob) or 'any' (low if it clears the net,
// else high). Returns null if unreachable, or if the chosen solution hits
// the net and allowNet is false.
export function solveShot({ from, target, speed, topspin = 0, sidespin = 0, gyro = 0, surface = null, loft = 'low', allowNet = false, env = AIR }) {
  void surface; // first-bounce landing does not depend on the court
  if (!from || !target || !finite(from.x, from.y, from.z, target.x, target.z, speed, topspin, sidespin, gyro)) return null;
  if (!(speed > 0) || from.y < R * 0.5) return null;
  if (Math.hypot(target.x - from.x, target.z - from.z) < 0.2) return null;
  const aim = makeAim(from, target, topspin, sidespin, gyro, env);
  const branches = loft === 'any' ? ['low', 'high'] : [loft === 'high' ? 'high' : 'low'];
  let fallback = null;
  for (const br of branches) {
    const sol = solveBranch(aim, speed, br);
    if (!sol) continue;
    shoot(aim, speed, sol.theta, sol.psi, SOLVER_TUNING.fineDt);
    const res = result(aim, speed, sol.theta, sol.psi, { loft: br });
    if (res.netClearance >= 0) return res;
    if (allowNet && !fallback) fallback = res;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Speed + elevation from a net clearance.

// For a fixed elevation: find speed (and azimuth) that lands on target.
// Returns the speed, or -1 if the speed needed is above maxSpeed / the aim is
// at or below the straight line to the target.
function speedFor(aim, theta, state, dt, maxSpeed) {
  const T = SOLVER_TUNING;
  const h = aim.from.y - R;
  const c = Math.cos(theta);
  const denom = 2 * c * c * (h + aim.d * Math.tan(theta));
  if (!(denom > 0)) return -1;
  const vVac = aim.d * Math.sqrt(GRAVITY / denom);
  const fwdAt = (v) => {
    shoot(aim, v, theta, state.psi, dt);
    const dLand = Math.max(1, aim.d + aim.fwd);
    state.psi -= aim.lat / dLand;
    return aim.fwd;
  };
  let v1 = Math.min(maxSpeed, Math.max(T.minSpeed, vVac * state.ratio));
  let f1 = fwdAt(v1);
  if (Math.abs(f1) < T.landTol && Math.abs(aim.lat) < T.landTol) return v1;
  // expand to a bracket
  let lo = NaN, flo = 0, hi = NaN, fhi = 0;
  if (f1 < 0) { lo = v1; flo = f1; } else { hi = v1; fhi = f1; }
  let v = v1;
  for (let i = 0; i < 30 && (Number.isNaN(lo) || Number.isNaN(hi)); i++) {
    if (Number.isNaN(hi)) {
      if (v >= maxSpeed) return -1;
      v = Math.min(maxSpeed, v * 1.12);
      const f = fwdAt(v);
      if (f >= 0) { hi = v; fhi = f; } else { lo = v; flo = f; }
    } else {
      if (v <= T.minSpeed) return -1;
      v = Math.max(T.minSpeed, v / 1.12);
      const f = fwdAt(v);
      if (f < 0) { lo = v; flo = f; } else { hi = v; fhi = f; }
    }
  }
  if (Number.isNaN(lo) || Number.isNaN(hi)) return -1;
  let vs = illinois(fwdAt, lo, flo, hi, fhi, T.landTol);
  if (Number.isNaN(vs)) return -1;
  // the azimuth kept moving during the search: settle it
  for (let i = 0; i < 4 && Math.abs(aim.lat) >= T.landTol; i++) {
    const f = fwdAt(vs);
    const dfdv = (fhi - flo) / (hi - lo);
    if (dfdv > 0) vs -= f / dfdv;
  }
  shoot(aim, vs, theta, state.psi, dt);
  state.ratio = vs / vVac;
  return vs;
}

// Launch velocity that passes the net with the ball's bottom `clearance`
// above the net top and lands (first bounce) on `target`. `from` and
// `target` must be on opposite sides of the net. Returns null if no launch up
// to SOLVER_TUNING.maxSpeed (or opts.maxSpeed) does it.
export function solveShotByClearance({ from, target, clearance, topspin = 0, sidespin = 0, gyro = 0, surface = null, env = AIR, maxSpeed = SOLVER_TUNING.maxSpeed }) {
  void surface;
  const T = SOLVER_TUNING;
  if (!from || !target || !finite(from.x, from.y, from.z, target.x, target.z, clearance, topspin, sidespin, gyro)) return null;
  if (!(from.z * target.z < 0) || from.y < R * 0.5 || clearance < -0.5) return null;
  const aim = makeAim(from, target, topspin, sidespin, gyro, env);
  const state = { psi: 0, ratio: 1.12 };

  // vacuum parabola through the requested net point and the target: first guess
  const frac = from.z / (from.z - target.z);
  const sn = frac * aim.d;
  const xn = from.x + frac * (target.x - from.x);
  const y0 = from.y;
  const yn = netHeightAt(xn) + R + clearance;
  const chord = Math.atan2(R - y0, aim.d);
  const B = (aim.d * (yn - y0) / sn - (R - y0)) / (aim.d * (aim.d - sn));
  let theta0 = B > 0 ? Math.atan((yn - y0) / sn + sn * B) : chord + 2 * DEG;
  const thMin = chord + 0.2 * DEG;
  const thMax = 85 * DEG;
  theta0 = Math.min(thMax - DEG, Math.max(thMin + DEG, theta0 + (topspin > 0 ? 1.5 : 0.5) * DEG));

  // G(theta) = clearance(theta) - wanted; +-Infinity when the speed is out of range
  let lastSpeed = 0;
  const G = (theta, dt) => {
    const v = speedFor(aim, theta, state, dt, maxSpeed);
    if (v < 0) return theta < 40 * DEG ? -Infinity : Infinity;
    lastSpeed = v;
    if (!F.netCrossed) return Infinity;
    return F.netY - R - netHeightAt(F.netX) - clearance;
  };

  const solveOuter = (dt, th0, step) => {
    let a = th0;
    let fa = G(a, dt);
    if (Math.abs(fa) < T.clearTol) return a;
    let dir = fa < 0 ? 1 : -1;
    let b = a;
    let fb = fa;
    let s = step;
    for (let i = 0; i < 24; i++) {
      b = Math.min(thMax, Math.max(thMin, a + dir * s));
      fb = G(b, dt);
      if (Math.abs(fb) < T.clearTol) return b;
      if (Math.sign(fb) !== Math.sign(fa)) break;
      if (b === thMax || b === thMin) return NaN;
      a = b;
      fa = fb;
      s *= 1.7;
    }
    if (Math.sign(fb) === Math.sign(fa)) return NaN;
    // bisection while an end is infinite, then Illinois
    for (let i = 0; i < 60 && (!Number.isFinite(fa) || !Number.isFinite(fb)); i++) {
      const m = 0.5 * (a + b);
      const fm = G(m, dt);
      if (Math.abs(fm) < T.clearTol) return m;
      if (Math.sign(fm) === Math.sign(fa)) { a = m; fa = fm; } else { b = m; fb = fm; }
      if (Math.abs(b - a) < 1e-9) return NaN;
    }
    return illinois((th) => G(th, dt), a, fa, b, fb, T.clearTol);
  };

  let theta = solveOuter(T.coarseDt, theta0, 2 * DEG);
  if (Number.isNaN(theta)) return null;
  // verify / polish with the game's step
  let g = G(theta, T.fineDt);
  if (Math.abs(g) >= T.clearTol) {
    theta = solveOuter(T.fineDt, theta, 0.05 * DEG);
    if (Number.isNaN(theta)) return null;
    g = G(theta, T.fineDt);
  }
  const speed = lastSpeed;
  shoot(aim, speed, theta, state.psi, T.fineDt);
  if (!F.landed || Math.hypot(aim.fwd, aim.lat) > T.acceptLand) return null;
  const res = result(aim, speed, theta, state.psi, {});
  if (!(Math.abs(res.netClearance - clearance) <= T.acceptClear)) return null;
  return res;
}

// ---------------------------------------------------------------------------
// Toss.

const _ts = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() };

// Velocity for a ball released at `from` to be at `to` after `time` seconds,
// including drag (fixed-point corrections on the vacuum answer).
export function solveToss({ from, to, time, spin = null, env = AIR }) {
  const out = new THREE.Vector3();
  if (!(time > 0)) return out.set(0, 0, 0);
  out.subVectors(to, from).divideScalar(time);
  out.y += 0.5 * GRAVITY * time;
  const n = Math.max(1, Math.ceil(time / SOLVER_TUNING.fineDt));
  const dt = time / n;
  for (let it = 0; it < 4; it++) {
    _ts.position.copy(from);
    _ts.velocity.copy(out);
    if (spin) _ts.spin.copy(spin);
    else _ts.spin.set(0, 0, 0);
    for (let i = 0; i < n; i++) stepFlight(_ts, dt, env);
    const ex = to.x - _ts.position.x;
    const ey = to.y - _ts.position.y;
    const ez = to.z - _ts.position.z;
    if (Math.abs(ex) + Math.abs(ey) + Math.abs(ez) < 1e-6) break;
    out.x += ex / time;
    out.y += ey / time;
    out.z += ez / time;
  }
  return out;
}
