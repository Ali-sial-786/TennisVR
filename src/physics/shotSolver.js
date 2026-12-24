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
// How: the flight is the same RK4 stepper as the game (flight.js). The search
// runs it at a coarse 25 ms step with Hermite interpolation for the landing
// and net crossing; over the whole range of tennis shots that agrees with
// the game's 2 ms step to a few micrometres. Roots are found with safeguarded
// secant / Illinois steps, started from the vacuum parabola, with the
// azimuth corrected alongside (lateral miss / distance). The answer is then
// flown once more at the game's 2 ms step (and polished if it ever needed
// it), so what the caller gets is what BallSim will do. Net contact is not
// simulated here: netClearance is for the ideal flight, negative when the
// ball would hit the net. A flight budget caps the work for impossible
// requests, which return null.
//
// Resumable solves: every search is written as a generator over a solve
// context (makeSolveContext: its own flight scratch and a work meter in RK4
// steps). A flight pauses (yields) whenever the meter reaches the context's
// limit, so a SolveJob can spread one solve over several frames with a fixed
// work budget per frame; the synchronous solveShot / solveShotByClearance run
// the very same generators with no limit, so both give bit-identical answers
// however the work is sliced.
import * as THREE from 'three';
import { AIR, BALL, GRAVITY, netHeightAt } from '../core/constants.js';
import { stepFlightBuffered, FLIGHT_DT, spinVector } from './flight.js';
import { herm, hermRoot } from './ballSim.js';
import { hypot2 } from './hypot.js';

const R = BALL.radius;
const DEG = Math.PI / 180;

export const SOLVER_TUNING = {
  coarseDt: 0.025, // s, search step
  fineDt: 0.002, // s, verification step (BallSim's sub-step)
  maxSpeed: 75, // m/s, fastest launch solveShotByClearance will consider
  minSpeed: 1,
  maxFlight: 8, // s
  landTol: 0.001, // m, internal landing tolerance
  clearTol: 0.002, // m, internal clearance tolerance
  acceptLand: 0.03, // m, final acceptance (else null)
  acceptClear: 0.02, // m
  budget: 250, // flights per solve before giving up (null): bounds the worst case
};

// Work counters (flights flown, RK4 steps taken), for profiling.
export const SOLVER_STATS = { flights: 0, steps: 0 };

// ---------------------------------------------------------------------------
// Solve context and jobs.

// Scratch for one solve in progress: the flight state and record, the
// launch of the next flight (L: px, py, pz, vx, vy, vz, wx, wy, wz, dt), and
// the work meter (RK4 steps flown; a flight pauses once work >= limit).
// target / point / predictor / pred / tmp: scratch for callers that compose
// solves or predict inside one (shotMaker: safe shot, cooperative ball).
export function makeSolveContext() {
  return {
    st: { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() },
    F: { landed: false, t: 0, x: 0, z: 0, vx: 0, vy: 0, vz: 0, apex: 0, netCrossed: false, netX: 0, netY: 0, netT: 0 },
    h: new THREE.Vector3(),
    w: new THREE.Vector3(),
    L: new Float64Array(10),
    FS: new Float64Array(7), // flight loop state across a pause: x, y, z, vx, vy, vz, t
    work: 0,
    limit: Infinity,
    target: new THREE.Vector3(), // spare vectors for callers composing solves
    point: new THREE.Vector3(),
    predictor: null,
    pred: null,
    tmp: null,
  };
}

// Context of the synchronous entry points (never paused: limit stays Infinity).
const SYNC = makeSolveContext();

// Runs a solve generator to the end (no pausing) and returns its result.
export function runSolve(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

// A solve spread over frames:
//   job.start(solveIntentSteps(intent, from, surface, job.ctx));
//   each frame: if (job.run(stepsBudget)) use(job.result);
// run() returns true once finished; finish() completes it now.
export class SolveJob {
  constructor() {
    this.ctx = makeSolveContext();
    this.gen = null;
    this.done = true;
    this.result = null;
  }

  start(gen) {
    this.gen = gen;
    this.done = false;
    this.result = null;
    return this;
  }

  // Fly about `steps` more RK4 steps (it pauses at the first step past the
  // budget). Returns true when the solve has finished.
  run(steps) {
    if (this.done) return true;
    const c = this.ctx;
    c.limit = c.work + steps;
    const r = this.gen.next();
    c.limit = Infinity;
    if (r.done) {
      this.done = true;
      this.result = r.value;
      this.gen = null;
    }
    return this.done;
  }

  finish() {
    return this.run(Infinity);
  }

  cancel() {
    this.gen = null;
    this.done = true;
    this.result = null;
  }
}

// ---------------------------------------------------------------------------
// One flight to the first bounce (ground contact of the ball centre at y = R),
// launched from c.L; the record is left in c.F.

function* fly(c, env) {
  SOLVER_STATS.flights++;
  const L = c.L;
  const F = c.F;
  const st = c.st;
  const FS = c.FS;
  st.position.set(L[0], L[1], L[2]);
  st.velocity.set(L[3], L[4], L[5]);
  st.spin.set(L[6], L[7], L[8]);
  F.landed = false;
  F.netCrossed = false;
  F.apex = L[1];
  for (let i = 0; i < 6; i++) FS[i] = L[i];
  FS[6] = 0;
  while (!flySome(c, env)) yield;
  return F;
}

// The flight loop: steps until the ball lands, the flight time runs out
// (true) or the work meter reaches its limit (false; the loop state is kept
// in c.FS so the next call carries on exactly where this one stopped). A
// plain function: V8 optimises this hot loop better outside a generator.
function flySome(c, env) {
  const L = c.L;
  const F = c.F;
  const FS = c.FS;
  const st = c.st;
  const p = st.position;
  const v = st.velocity;
  const dt = L[9];
  let t = FS[6];
  let x0 = FS[0], y0 = FS[1], z0 = FS[2], u0 = FS[3], w0 = FS[4], s0 = FS[5];
  const maxT = SOLVER_TUNING.maxFlight;
  while (t < maxT) {
    if (c.work >= c.limit) {
      FS[0] = x0; FS[1] = y0; FS[2] = z0; FS[3] = u0; FS[4] = w0; FS[5] = s0;
      FS[6] = t;
      return false;
    }
    FLIGHT_DT[0] = dt;
    stepFlightBuffered(st, env);
    c.work++;
    SOLVER_STATS.steps++;
    const x1 = p.x, y1 = p.y, z1 = p.z, u1 = v.x, w1 = v.y, s1 = v.z;
    if (w0 > 0 && w1 <= 0) {
      const ya = herm(y0, w0 * dt, y1, w1 * dt, w0 / (w0 - w1));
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
      return true;
    }
    t += dt;
    x0 = x1; y0 = y1; z0 = z1; u0 = u1; w0 = w1; s0 = s1;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Aim geometry: unit u toward the target, w = u rotated +90 deg about y.
// A launch direction is u rotated by `psi` about +y; a small positive psi
// moves the landing by about +d*psi along w.

function makeAim(from, target, topspin, sidespin, gyro, env) {
  const dx = target.x - from.x;
  const dz = target.z - from.z;
  const d = hypot2(dx, dz);
  return {
    from, target, d, ux: dx / d, uz: dz / d, wx: dz / d, wz: -dx / d,
    chord: Math.atan2(R - from.y, d), // elevation of the straight line to the target
    topspin, sidespin, gyro, env,
    fwd: 0, lat: 0, // landing error along u and w (m), last shot
    hx: 0, hz: 0, // launch direction, last shot
    budget: 0,
  };
}

const OUT_OF_BUDGET = { reason: 'solver budget exhausted' };

// Fly the shot (speed, elevation theta, azimuth offset psi); sets aim.fwd and
// aim.lat. Leaves the flight in c.F.
function* shoot(c, aim, speed, theta, psi, dt) {
  if (--aim.budget < 0) throw OUT_OF_BUDGET;
  const cs = Math.cos(psi);
  const s = Math.sin(psi);
  const hx = aim.ux * cs + aim.uz * s;
  const hz = -aim.ux * s + aim.uz * cs;
  aim.hx = hx;
  aim.hz = hz;
  c.h.set(hx, 0, hz);
  spinVector(c.h, aim.topspin, aim.sidespin, c.w, aim.gyro);
  const ch = Math.cos(theta) * speed;
  const f = aim.from;
  const L = c.L;
  L[0] = f.x;
  L[1] = f.y;
  L[2] = f.z;
  L[3] = ch * hx;
  L[4] = Math.sin(theta) * speed;
  L[5] = ch * hz;
  L[6] = c.w.x;
  L[7] = c.w.y;
  L[8] = c.w.z;
  L[9] = dt;
  const F = yield* fly(c, aim.env);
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

// Illinois regula falsi on [a, b] with fa, fb of opposite sign (finite).
// fn is a generator function (it flies).
function* illinois(fn, a, fa, b, fb, tol, maxIter = 40) {
  let side = 0;
  for (let i = 0; i < maxIter; i++) {
    let c = (a * fb - b * fa) / (fb - fa);
    if (!(c > Math.min(a, b) && c < Math.max(a, b))) c = 0.5 * (a + b);
    const fc = yield* fn(c);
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

// Root of an increasing function fn on [lo, hi] from a first point (x0, f0)
// and a slope estimate. fn may return -Infinity / +Infinity where it is not
// defined below / above the useful range. Secant steps toward the root, kept
// in the right direction and growth-limited until a bracket is found, then
// bisection (while an end is infinite) and Illinois. Returns NaN if no root.
// fn is a generator function (it flies).
function* increasingRoot(fn, x0, f0, slope, lo, hi, tol, minStep, maxStep, edgeTol = 2e-5, firstStep = minStep * 4) {
  let a = x0;
  let fa = f0;
  if (Math.abs(fa) < tol) return a;
  let step = Number.isFinite(fa) && slope > 0 ? -fa / slope : firstStep;
  for (let i = 0; i < 30; i++) {
    const sgn = fa < 0 ? 1 : -1; // increasing: go up if below the root
    let mag = Math.abs(step);
    if (!(mag >= minStep)) mag = minStep;
    if (mag > maxStep) mag = maxStep;
    let b = a + sgn * mag;
    if (b > hi) b = hi;
    if (b < lo) b = lo;
    if (b === a) return NaN; // pinned at the edge on the wrong side
    const fb = yield* fn(b);
    if (Math.abs(fb) < tol) return b;
    if ((fb < 0) !== (fa < 0)) {
      // bracketed
      // While an end is infinite, bisect. If that closes in on the edge of
      // the solvable range (finite on one side, no solution on the other)
      // there is no root: stop at edgeTol rather than grind.
      let p = a, fp = fa, q = b, fq = fb;
      for (let k = 0; k < 60 && (!Number.isFinite(fp) || !Number.isFinite(fq)); k++) {
        const m = 0.5 * (p + q);
        const fm = yield* fn(m);
        if (Math.abs(fm) < tol) return m;
        if ((fm < 0) === (fp < 0)) { p = m; fp = fm; } else { q = m; fq = fm; }
        if (Math.abs(q - p) < edgeTol) return NaN;
      }
      return yield* illinois(fn, p, fp, q, fq, tol);
    }
    // same side: secant estimate for the next step (else grow it)
    if (Number.isFinite(fa) && Number.isFinite(fb) && fb !== fa) {
      const sec = (fb * (b - a)) / (fb - fa);
      step = Math.min(Math.abs(sec), 4 * Math.abs(b - a));
      if (!(step > 0)) step = 2 * Math.abs(b - a);
    } else step = 2 * Math.abs(b - a);
    a = b;
    fa = fb;
  }
  return NaN;
}

function result(c, aim, speed, theta, psi, extra) {
  const F = c.F;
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
    azimuth: Math.atan2(aim.hx, aim.hz), // direction of travel is (sin az, 0, cos az)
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

// Where solveBranch's lean scan starts: just under the vacuum parabola's low root (the air adds a few degrees),
// 0: scan it all.
const SCAN_LEAN_MAX = 18 * DEG;
function scanFrom(aim, speed) {
  const h = aim.from.y - R;
  const v2 = speed * speed;
  const disc = v2 * v2 - GRAVITY * (GRAVITY * aim.d * aim.d - 2 * h * v2);
  if (!(disc > 0)) return 0;
  const th = Math.atan((v2 - Math.sqrt(disc)) / (GRAVITY * aim.d));
  if (!(th < 12 * DEG)) return 0;
  let i = 1;
  while (i < LOW_SCAN.length - 1 && LOW_SCAN[i + 1] <= th + 2 * DEG) i++;
  return i;
}

// Solve elevation (and azimuth) for one branch at fixed speed. On success
// returns {theta, psi} with c.F holding the verified 2 ms flight.
function* solveBranch(c, aim, speed, branch, fine = true) {
  const T = SOLVER_TUNING;
  const dt = T.coarseDt;
  const scan = branch === 'low' ? LOW_SCAN : HIGH_SCAN;
  const F = c.F;
  let psi = 0;
  // the azimuth follows the lateral miss as we go: an uncorrected sidespin
  // curve would understate the reachable range (by ~ d * dpsi^2 / 2)
  // (perf pass 5) The coarse solves (fine: false, a contact's own frame) skip flights whose result is known:
  // the scan's first angles when no spin turns the ball (scanFrom), and the polish's of the root just flown.
  // The same numbers come out, bit for bit (test/perfPass5.test.js); the AI's solves are left as they are.
  const lean = !fine;
  let flownT = NaN;
  let flownPsi = NaN;
  const fwdAt = function* (th) {
    yield* shoot(c, aim, speed, th, psi, dt);
    flownT = th;
    flownPsi = psi;
    const f = aim.fwd;
    if (F.landed && Math.abs(aim.lat) >= T.landTol) psi -= aim.lat / Math.max(1, aim.d + f);
    return f;
  };
  // bracket the root of fwd(theta) along the scan
  let a = NaN, fa = 0, b = NaN, fb = 0;
  let prevT = NaN, prevF = 0;
  let bestT = NaN, bestF = -Infinity;
  if (lean && branch === 'low' && aim.sidespin === 0 && aim.gyro === 0) {
    // the bracket the scan would find: the landing point moves out with the angle up to the longest shot
    let i = scanFrom(aim, speed);
    if (i > 0) {
      let f = yield* fwdAt(scan[i]);
      if (f >= 0) {
        while (i > 1) {
          const g = yield* fwdAt(scan[i - 1]);
          if (g < 0) {
            a = scan[i - 1]; fa = g; b = scan[i]; fb = f;
            break;
          }
          f = g;
          i--;
        }
      } else {
        while (scan[i + 1] <= SCAN_LEAN_MAX) {
          const g = yield* fwdAt(scan[i + 1]);
          if (g >= 0) {
            a = scan[i]; fa = f; b = scan[i + 1]; fb = g;
            break;
          }
          f = g;
          i++;
        }
      }
      if (psi !== 0) a = NaN; // (never seen: something did turn it)
    }
    if (Number.isNaN(a)) psi = 0; // (out of range, or straight down: the whole scan)
  }
  for (let i = 0; i < scan.length && Number.isNaN(a); i++) {
    const th = scan[i];
    const f = yield* fwdAt(th);
    if (f > bestF) {
      bestF = f;
      bestT = th;
    }
    if (f >= 0) {
      if (i === 0) {
        // even the extreme launch overshoots: steeper still?
        const th2 = branch === 'low' ? -85 * DEG : 89 * DEG;
        const f2 = yield* fwdAt(th2);
        if (f2 < 0) {
          a = th2; fa = f2; b = th; fb = f;
          break;
        }
        // can't land that short at this speed
        if (branch === 'low') return null;
        // high: heavy topspin carries a near-vertical lob forward (Magnus
        // points ahead when the ball goes straight up), so the lob root
        // can lie lower: keep scanning for the next short-to-long change
      } else if (prevF < 0) {
        a = prevT; fa = prevF; b = th; fb = f;
        break;
      }
    }
    prevT = th;
    prevF = f;
  }
  if (Number.isNaN(a)) {
    // never reached the target on the scan: check the true maximum range
    let l = Math.max(bestT - 7 * DEG, -60 * DEG);
    let h = Math.min(bestT + 7 * DEG, 86 * DEG);
    let x1 = l + 0.382 * (h - l), x2 = l + 0.618 * (h - l);
    let f1 = yield* fwdAt(x1), f2 = yield* fwdAt(x2);
    for (let i = 0; i < 16 && Math.max(f1, f2) < 0; i++) {
      if (f1 > f2) { h = x2; x2 = x1; f2 = f1; x1 = l + 0.382 * (h - l); f1 = yield* fwdAt(x1); }
      else { l = x1; x1 = x2; f1 = f2; x2 = l + 0.618 * (h - l); f2 = yield* fwdAt(x2); }
    }
    if (Math.max(f1, f2) < 0) return null; // out of range at this speed
    b = f1 > f2 ? x1 : x2;
    fb = Math.max(f1, f2);
    a = branch === 'low' ? l : h;
    fa = yield* fwdAt(a);
    if (fa >= 0) return null;
  }
  let theta = yield* illinois(fwdAt, a, fa, b, fb, T.landTol);
  if (Number.isNaN(theta)) return null;
  let slope = (fb - fa) / (b - a);
  // joint polish of elevation and azimuth (sidespin curve), Newton on the
  // elevation with a secant-updated slope (the bracket's slope can be well
  // off the local one); F ends consistent with (theta, psi)
  const polish = function* (stepDt, iters) {
    let pt = NaN;
    let pf = 0;
    for (let i = 0; i <= iters; i++) {
      if (!(lean && i === 0 && theta === flownT && psi === flownPsi)) yield* shoot(c, aim, speed, theta, psi, stepDt);
      if (Math.abs(aim.fwd) < T.landTol && Math.abs(aim.lat) < T.landTol) return true;
      if (i === iters) break;
      if (!Number.isNaN(pt) && theta !== pt) {
        const sec = (aim.fwd - pf) / (theta - pt);
        if (sec * slope > 0) slope = sec;
      }
      pt = theta;
      pf = aim.fwd;
      psi -= aim.lat / Math.max(1, aim.d + aim.fwd);
      const dth = -aim.fwd / slope;
      theta += Math.max(-5 * DEG, Math.min(5 * DEG, dth));
    }
    return Math.abs(aim.fwd) < 3 * T.landTol && Math.abs(aim.lat) < 3 * T.landTol;
  };
  yield* polish(dt, 8);
  // verify with the game's step (polishes only if it ever disagrees);
  // fine: false (the Play style's contact-frame solves) trusts the coarse
  // flight, which agrees with it to micrometres (see the header)
  if (fine) yield* polish(T.fineDt, 3);
  if (hypot2(aim.fwd, aim.lat) > T.acceptLand) return null;
  return { theta, psi };
}

// Launch velocity for a shot at fixed `speed` whose first bounce lands on
// `target` (y ignored). topspin / sidespin / gyro in rad/s (see spinVector).
// loft: 'low' (drive), 'high' (lob) or 'any' (low if it clears the net,
// else high). Returns null if unreachable, or if the chosen solution hits
// the net and allowNet is false.
export function solveShot(opts) {
  return runSolve(solveShotSteps(opts, SYNC));
}

// solveShot as a resumable generator on solve context c (see SolveJob).
export function* solveShotSteps({ from, target, speed, topspin = 0, sidespin = 0, gyro = 0, surface = null, loft = 'low', allowNet = false, env = AIR, fine = true }, c) {
  void surface; // the first-bounce landing does not depend on the court
  if (!from || !target || !finite(from.x, from.y, from.z, target.x, target.z, speed, topspin, sidespin, gyro)) return null;
  if (!(speed > 0) || from.y < R * 0.5) return null;
  if (hypot2(target.x - from.x, target.z - from.z) < 0.2) return null;
  const aim = makeAim(from, target, topspin, sidespin, gyro, env);
  const branches = loft === 'any' ? ['low', 'high'] : [loft === 'high' ? 'high' : 'low'];
  let fallback = null;
  for (const br of branches) {
    aim.budget = SOLVER_TUNING.budget;
    let sol;
    try {
      sol = yield* solveBranch(c, aim, speed, br, fine);
    } catch (e) {
      if (e !== OUT_OF_BUDGET) throw e;
      sol = null;
    }
    if (!sol) continue;
    const res = result(c, aim, speed, sol.theta, sol.psi, { loft: br });
    if (res.netClearance >= 0) return res;
    if (allowNet && !fallback) fallback = res;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Speed + elevation from a net clearance.

// For a fixed elevation: the speed (and azimuth, in state.psi) that lands on
// target; c.F is left holding that flight. Returns -1 if it needs more than
// maxSpeed or the aim is at or below the straight line to the target.
function* speedFor(c, aim, theta, state, dt, maxSpeed) {
  const T = SOLVER_TUNING;
  // Aimed at or below the target: only backspin lift can bring it there.
  if (theta <= aim.chord && aim.topspin >= 0) return -1;
  const h = aim.from.y - R;
  const tv = Math.max(theta, aim.chord + DEG); // vacuum speed estimate (start value only)
  const cv = Math.cos(tv);
  const denom = 2 * cv * cv * (h + aim.d * Math.tan(tv));
  if (!(denom > 0)) return -1;
  const vVac = aim.d * Math.sqrt(GRAVITY / denom);
  let lastV = NaN;
  let lastPsi = NaN;
  let stale = false;
  // Fly at speed v, then correct the azimuth for the lateral miss. A big
  // correction (heavy sidespin) changes the range too (second order in the
  // angle), so the ball is re-flown with the new aim and older bracket
  // points are marked stale.
  const fwdAt = function* (v) {
    for (let k = 0; ; k++) {
      yield* shoot(c, aim, v, theta, state.psi, dt);
      lastV = v;
      lastPsi = state.psi;
      if (Math.abs(aim.lat) < T.landTol) return aim.fwd;
      state.psi -= aim.lat / Math.max(1, aim.d + aim.fwd);
      // range change from the new aim, about lat^2 / 2d: re-fly only when
      // that matters next to the current miss
      const shift = (aim.lat * aim.lat) / (2 * Math.max(1, aim.d));
      if (shift < Math.max(0.5 * T.landTol, 0.1 * Math.abs(aim.fwd)) || k === 3) return aim.fwd;
      stale = true;
    }
  };
  const done = () => Math.abs(aim.fwd) < T.landTol && Math.abs(aim.lat) < T.landTol;
  let v = Math.min(maxSpeed, Math.max(T.minSpeed, vVac * state.ratio));
  let f = yield* fwdAt(v);
  let lo = NaN, flo = 0, hi = NaN, fhi = 0;
  let pv = NaN, pf = 0;
  for (let i = 0; i < 30; i++) {
    if (done()) break;
    if (stale) {
      lo = hi = pv = NaN;
      stale = false;
    }
    if (f < 0) { lo = v; flo = f; } else { hi = v; fhi = f; }
    let next;
    if (!Number.isNaN(lo) && !Number.isNaN(hi)) {
      next = (lo * fhi - hi * flo) / (fhi - flo); // false position
      const span = hi - lo;
      if (!(next > lo + 0.02 * span && next < hi - 0.02 * span)) next = 0.5 * (lo + hi);
      if (span < 1e-9) next = v; // converged in speed; only the azimuth is moving
    } else {
      // secant slope once there are two points; before that, range ~ v^2.
      // (Steep downward smashes barely respond to speed: the secant sees it.)
      let dfdv = (2 * Math.max(aim.d + f, 0.5)) / v;
      if (!Number.isNaN(pv) && pv !== v) {
        const sec = (f - pf) / (v - pv);
        if (sec > 0) dfdv = sec;
        // short, and more speed carries it less far (heavy backspin on a
        // steep launch lifts it back): no landing on target at this elevation
        else if (f < 0 && v > pv) return -1;
      }
      pv = v;
      pf = f;
      next = v - f / dfdv;
      next = Math.min(v * 1.6, Math.max(v / 1.6, next));
      if (next > maxSpeed) {
        if (v >= maxSpeed) return -1;
        next = maxSpeed;
      }
      if (next < T.minSpeed) {
        if (v <= T.minSpeed) return -1;
        next = T.minSpeed;
      }
    }
    v = next;
    f = yield* fwdAt(v);
  }
  if (!done()) return -1;
  if (lastV !== v || lastPsi !== state.psi) yield* shoot(c, aim, v, theta, state.psi, dt);
  state.ratio = v / vVac;
  return v;
}

// Launch velocity that passes the net with the ball's bottom `clearance`
// above the net top and lands (first bounce) on `target`. `from` and
// `target` must be on opposite sides of the net. Returns null if no launch up
// to maxSpeed does it (e.g. a smash with a tiny clearance landing deep:
// the path would have to curve upward).
export function solveShotByClearance(opts) {
  return runSolve(solveShotByClearanceSteps(opts, SYNC));
}

// solveShotByClearance as a resumable generator on solve context c.
export function* solveShotByClearanceSteps({ from, target, clearance, topspin = 0, sidespin = 0, gyro = 0, surface = null, env = AIR, maxSpeed = SOLVER_TUNING.maxSpeed, fine = true }, c) {
  void surface;
  const T = SOLVER_TUNING;
  if (!from || !target || !finite(from.x, from.y, from.z, target.x, target.z, clearance, topspin, sidespin, gyro)) return null;
  if (!(from.z * target.z < 0) || from.y < R * 0.5 || clearance < -0.5) return null;
  const aim = makeAim(from, target, topspin, sidespin, gyro, env);
  aim.budget = T.budget;
  const state = { psi: 0, ratio: 1.12 };
  const F = c.F;

  // Vacuum parabola through the requested net point and the target: the
  // first guess, and the slope d(clearance)/d(elevation) for Newton steps.
  const frac = from.z / (from.z - target.z);
  const sn = frac * aim.d;
  const xn = from.x + frac * (target.x - from.x);
  const y0 = from.y;
  const yn = netHeightAt(xn) + R + clearance;
  const chord = aim.chord;
  const B = (aim.d * (yn - y0) / sn - (R - y0)) / (aim.d * (aim.d - sn));
  // gravity bends every path below the straight line to the target, unless
  // heavy backspin lifts it (a hard slice can out-lift gravity)
  const thMin = chord + (topspin < 0 ? -8 : 0.2) * DEG;
  const thMax = 85 * DEG;
  let theta0 = B > 0 ? Math.atan((yn - y0) / sn + sn * B) : chord + 2 * DEG;
  theta0 = Math.min(thMax - DEG, Math.max(thMin + 0.5 * DEG, theta0 + (topspin > 0 ? 1.5 : 0.5) * DEG));
  const slopeAt = (th) => (sn * (1 - sn / aim.d)) / (Math.cos(th) * Math.cos(th));

  // G(theta) = clearance(theta) - wanted; -Inf / +Inf where no speed works
  let lastSpeed = 0;
  let lastTheta = NaN;
  let lastDt = 0;
  const G = function* (theta, dt) {
    const v = yield* speedFor(c, aim, theta, state, dt, maxSpeed);
    lastTheta = NaN;
    if (v < 0) return theta < 40 * DEG ? -Infinity : Infinity;
    lastSpeed = v;
    lastTheta = theta;
    lastDt = dt;
    if (!F.netCrossed) return Infinity;
    return F.netY - R - netHeightAt(F.netX) - clearance;
  };
  const Gcoarse = (th) => G(th, T.coarseDt);
  const Gfine = (th) => G(th, T.fineDt);

  try {
    const g0 = yield* G(theta0, T.coarseDt);
    let theta = yield* increasingRoot(Gcoarse, theta0, g0, slopeAt(theta0), thMin, thMax, T.clearTol, 0.02 * DEG, 12 * DEG, 2e-5, DEG);
    if (Number.isNaN(theta)) return null;
    // verify with the game's step; polish only if it disagrees (fine: false
    // keeps the coarse flight, see solveBranch)
    const vDt = fine ? T.fineDt : T.coarseDt;
    let g = yield* G(theta, vDt);
    if (fine && !(Math.abs(g) < T.clearTol)) {
      theta = yield* increasingRoot(Gfine, theta, g, slopeAt(theta), thMin, thMax, T.clearTol, 1e-4 * DEG, 2 * DEG);
      if (Number.isNaN(theta)) return null;
      g = yield* G(theta, T.fineDt);
    }
    if (lastTheta !== theta || lastDt !== vDt) return null;
    if (!F.landed || hypot2(aim.fwd, aim.lat) > T.acceptLand) return null;
    const res = result(c, aim, lastSpeed, theta, state.psi, {});
    if (!(Math.abs(res.netClearance - clearance) <= T.acceptClear)) return null;
    return res;
  } catch (e) {
    if (e === OUT_OF_BUDGET) return null;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// One flight check: where a launch (from, velocity, spin) first lands and how
// it passes the net, at the search's coarse step (agrees with the game's
// 2 ms step to a few micrometres over tennis shots, see the header; net
// contact is not simulated). About 60 RK4 steps: cheap enough for a contact
// frame. Writes out = {landed, x, z, t, netCrossed, netClearance, apex}.
export function flyFirstBounce(from, velocity, spin, out = {}, env = AIR) {
  const c = SYNC;
  const L = c.L;
  L[0] = from.x;
  L[1] = from.y;
  L[2] = from.z;
  L[3] = velocity.x;
  L[4] = velocity.y;
  L[5] = velocity.z;
  L[6] = spin ? spin.x : 0;
  L[7] = spin ? spin.y : 0;
  L[8] = spin ? spin.z : 0;
  L[9] = SOLVER_TUNING.coarseDt;
  const F = runSolve(fly(c, env));
  out.landed = F.landed;
  out.x = F.x;
  out.z = F.z;
  out.t = F.t;
  out.apex = F.apex;
  out.netCrossed = F.netCrossed;
  out.netClearance = F.netCrossed ? F.netY - R - netHeightAt(F.netX) : Infinity;
  return out;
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
  for (let it = 0; it < 5; it++) {
    _ts.position.copy(from);
    _ts.velocity.copy(out);
    if (spin) _ts.spin.copy(spin);
    else _ts.spin.set(0, 0, 0);
    for (let i = 0; i < n; i++) {
      FLIGHT_DT[0] = dt;
      stepFlightBuffered(_ts, env);
    }
    const ex = to.x - _ts.position.x;
    const ey = to.y - _ts.position.y;
    const ez = to.z - _ts.position.z;
    if (Math.abs(ex) + Math.abs(ey) + Math.abs(ez) < 1e-7) break;
    out.x += ex / time;
    out.y += ey / time;
    out.z += ez / time;
  }
  return out;
}
