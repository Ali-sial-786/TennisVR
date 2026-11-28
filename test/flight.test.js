import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { aero, acceleration, stepFlight, spinVector, spinComponents, liftCoefficient, LIFT_KNEE, VACUUM } from '../src/physics/flight.js';
import { predict, firstBounce, netCrossing } from '../src/physics/ballSim.js';
import { AIR, BALL, GRAVITY, SURFACES, radPerSec, rpm } from '../src/core/constants.js';

const R = BALL.radius;
const DEG = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const state = (p, v, w = V(0, 0, 0)) => ({ position: p.clone(), velocity: v.clone(), spin: w.clone() });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} got ${a}, want ${b} +- ${tol}`);
const rel = (a, b, frac, msg) => near(a, b, Math.abs(b) * frac, msg);

test('spin convention: topspin axis, Magnus dips topspin, +sidespin curves left', () => {
  // a ball travelling toward the far court (-z): topspin axis is up x d = -x
  const d = V(0, 0, -1);
  const w = spinVector(d, 100, 0, V());
  assert.deepEqual(w.toArray(), [-100, 0, -0]);
  // the top of the ball moves forward
  const topVel = new THREE.Vector3().crossVectors(w, V(0, R, 0));
  assert.ok(topVel.z < 0);
  const a0 = acceleration(V(0, 0, -30), V(0, 0, 0), V());
  const aTop = acceleration(V(0, 0, -30), w, V());
  const aBack = acceleration(V(0, 0, -30), spinVector(d, -100, 0, V()), V());
  assert.ok(aTop.y < a0.y - 1, 'topspin dips');
  assert.ok(aBack.y > a0.y + 1, 'backspin floats');
  // +sidespin: to the left of travel. Travelling -z, the near player's left is -x
  const aSide = acceleration(V(0, 0, -30), spinVector(d, 0, 100, V()), V());
  assert.ok(aSide.x < -1, 'positive sidespin curves left');
  // pure gyro spin (axis along the velocity) makes no lift
  const aGyro = acceleration(V(0, 0, -30), spinVector(d, 0, 0, V(), 300), V());
  near(aGyro.distanceTo(a0), 0, 1e-12);
});

test('spinComponents inverts spinVector for any direction', () => {
  for (const ang of [0, 0.7, 2, -2.5, Math.PI]) {
    const vel = V(Math.sin(ang) * 20, 3, Math.cos(ang) * 20);
    const w = spinVector(vel, 210, -95, V(), 40);
    const c = spinComponents(vel, w);
    near(c.topspin, 210, 1e-9);
    near(c.sidespin, -95, 1e-9);
    near(c.gyro, 40, 1e-9);
  }
});

test('lift coefficient: Cross-Lindsey form and cap', () => {
  const checks = [[0.1, 0.083], [0.2, 0.143], [0.3, 0.188], [0.5, 0.25], [1.0, 0.333]];
  for (const [S, cl] of checks) near(liftCoefficient(S, 1), cl, 0.0006, `S=${S}`);
  // smooth cap: within half the knee width of the hard cap, monotone
  near(liftCoefficient(3, AIR.clMax), AIR.clMax, LIFT_KNEE / 2);
  near(liftCoefficient(1.167, AIR.clMax), AIR.clMax, LIFT_KNEE / 2 + 1e-9);
  for (let S = 0; S < 5; S += 0.01) assert.ok(liftCoefficient(S + 0.01) > liftCoefficient(S));
  assert.equal(liftCoefficient(0), 0);
  const a = aero(30, radPerSec(1200));
  near(a.S, (R * radPerSec(1200)) / 30, 1e-12);
  assert.equal(a.cd, AIR.cd);
});

test('only the spin component perpendicular to the velocity makes lift', () => {
  const v = V(0, 0, -25);
  const perp = V(-200, 0, 0);
  const tilted = V(-200, 0, -300); // same perpendicular part, plus gyro
  const g = V(0, -GRAVITY, 0);
  const a1 = acceleration(v, perp, V()).sub(g);
  const a2 = acceleration(v, tilted, V()).sub(g);
  near(a1.distanceTo(a2), 0, 1e-9);
});

test('vacuum: exact parabola, energy conserved to 0.1% (in fact to rounding)', () => {
  const s = state(V(0, 1, 0), V(3, 12, -20), V(50, 20, 10));
  const e0 = 0.5 * s.velocity.lengthSq() + GRAVITY * s.position.y;
  const dt = 0.002;
  for (let i = 0; i < 1000; i++) stepFlight(s, dt, VACUUM);
  const t = 2;
  near(s.position.x, 3 * t, 1e-9);
  near(s.position.y, 1 + 12 * t - 0.5 * GRAVITY * t * t, 1e-9);
  near(s.velocity.z, -20, 1e-12);
  const e1 = 0.5 * s.velocity.lengthSq() + GRAVITY * s.position.y;
  assert.ok(Math.abs(e1 - e0) / e0 < 1e-9, `energy drift ${(e1 - e0) / e0}`);
});

test('RK4 accuracy: 2 ms is micrometre-exact, 1/240 s still sub-millimetre', () => {
  const run = (dt, T = 1.2) => {
    const s = state(V(0, 1, 11.9), V(0.5, 6, -32), spinVector(V(0, 0, -1), radPerSec(3000), radPerSec(500), V()));
    const n = Math.round(T / dt);
    for (let i = 0; i < n; i++) stepFlight(s, T / n);
    return s;
  };
  const ref = run(0.0001);
  const fine = run(0.002);
  const coarse = run(1 / 240);
  const crude = run(1 / 60);
  assert.ok(fine.position.distanceTo(ref.position) < 1e-6, `2ms err ${fine.position.distanceTo(ref.position)}`);
  assert.ok(coarse.position.distanceTo(ref.position) < 1e-4, `1/240 err ${coarse.position.distanceTo(ref.position)}`);
  assert.ok(crude.position.distanceTo(ref.position) < 2e-3, `1/60 err ${crude.position.distanceTo(ref.position)}`);
  assert.ok(fine.spin.distanceTo(ref.spin) < 1e-6);
});

test('spin decays as dw/dt = -k v w', () => {
  const w0 = spinVector(V(0, 0, -1), radPerSec(3000), 0, V());
  const s = state(V(0, 5, 0), V(0, 0, -30), w0);
  let path = 0;
  for (let i = 0; i < 500; i++) {
    const sp = s.velocity.length();
    stepFlight(s, 0.002);
    path += 0.5 * (sp + s.velocity.length()) * 0.002;
  }
  const expected = w0.length() * Math.exp(-AIR.spinDecay * path);
  rel(s.spin.length(), expected, 1e-4);
  // a 1 s rally flight loses roughly 15% of its spin
  const lost = 1 - s.spin.length() / w0.length();
  assert.ok(lost > 0.1 && lost < 0.2, `lost ${lost}`);
  // the axis stays put
  near(s.spin.clone().normalize().distanceTo(w0.clone().normalize()), 0, 1e-12);
});

test('acceleration() is consistent with stepFlight', () => {
  const s = state(V(0, 1, 0), V(2, 5, -28), spinVector(V(0, 0, -1), radPerSec(2500), radPerSec(-700), V()));
  const a = acceleration(s.velocity, s.spin, V());
  const v0 = s.velocity.clone();
  const dt = 1e-5;
  stepFlight(s, dt);
  const fd = s.velocity.clone().sub(v0).divideScalar(dt);
  near(fd.distanceTo(a), 0, 1e-3);
});

// ---------------------------------------------------------------------------
// Rod Cross's published trajectory tables (physics reference section 7, CR-T):
// launch at the baseline, 1.0 m high, 30 m/s, down the court; net 0.914 m high
// 11.885 m away. The tables treat the ball as a point, so we launch the centre
// at 1.0 + R and read heights as (centre - R): the same flight. No spin decay.

const NO_DECAY = { spinDecay: 0 };
function cross(angleDeg, rpmTop, env = NO_DECAY) {
  const vel = V(0, 30 * Math.sin(angleDeg * DEG), -30 * Math.cos(angleDeg * DEG));
  const s = state(V(0, 1 + R, 11.885), vel, spinVector(vel, radPerSec(rpmTop), 0, V()));
  const pred = predict(s, SURFACES.hard, { env, net: false, walls: false, maxBounces: 1 });
  const b = firstBounce(pred);
  const nc = netCrossing(pred);
  return { t: b.t, x: 11.885 - b.position.z, netH: nc ? nc.y - R : NaN };
}

test('T1 vacuum: bounce t = 0.452 s, x = 13.56 m (0.5%)', () => {
  const r = cross(0, 0, VACUUM);
  rel(r.t, 0.452, 0.005, 't');
  rel(r.x, 13.56, 0.005, 'x');
});

test('T2 drag, no spin: t = 0.470 s, x = 12.46 m (1%)', () => {
  const r = cross(0, 0);
  rel(r.t, 0.47, 0.01, 't');
  rel(r.x, 12.46, 0.01, 'x');
});

test('T3 1200 rpm topspin: t = 0.410 s, x = 10.85 m (1.5%)', () => {
  const r = cross(0, 1200);
  rel(r.t, 0.41, 0.015, 't');
  rel(r.x, 10.85, 0.015, 'x');
});

test('T4 +4.0 deg, no spin, just clears the net (0.914 +- 0.03 m)', () => {
  near(cross(4.0, 0).netH, 0.914, 0.03);
});

test('T5 +8.1 deg, no spin, lands on the far baseline (23.77 +- 0.4 m)', () => {
  near(cross(8.1, 0).x, 23.77, 0.4);
});

test('T6 +5.5 deg, 1200 rpm topspin, just clears the net (+- 0.03 m)', () => {
  near(cross(5.5, 1200).netH, 0.914, 0.03);
});

test('T7 +11.9 deg, 1200 rpm topspin, lands on the baseline (+- 0.5 m)', () => {
  near(cross(11.9, 1200).x, 23.77, 0.5);
});

test('T8 usable launch window: 4.1 deg flat, 6.4 deg with topspin', () => {
  const solve = (fn, lo, hi) => {
    for (let i = 0; i < 40; i++) {
      const m = 0.5 * (lo + hi);
      if (fn(m) < 0) lo = m;
      else hi = m;
    }
    return 0.5 * (lo + hi);
  };
  for (const [rp, want] of [[0, 4.1], [1200, 6.4]]) {
    const clear = solve((a) => cross(a, rp).netH - 0.914, 0, 15);
    const deep = solve((a) => cross(a, rp).x - 23.77, clear, 25);
    near(deep - clear, want, 0.45, `window ${rp} rpm`);
  }
});

// --- allocation-free helpers (perf worker) -----------------------------------------

test('hypot2 / hypot3 are bit-identical to Math.hypot (random magnitudes, zeros, infinities, NaN)', async () => {
  const { hypot2, hypot3 } = await import('../src/physics/hypot.js');
  const { mulberry32 } = await import('../src/ai/random.js');
  const rng = mulberry32(7);
  const special = [0, -0, Infinity, -Infinity, NaN, 5e-324, -5e-324, 1.7976931348623157e308, -1.7976931348623157e308, 1, -1, 1e-300, 1e300];
  const pick = () => {
    const k = rng();
    if (k < 0.1) return special[Math.floor(rng() * special.length)];
    const e = k < 0.3 ? (rng() - 0.5) * 600 : (rng() - 0.5) * 8;
    return (rng() - 0.5) * 10 ** e;
  };
  let bad = 0;
  for (let i = 0; i < 300000; i++) {
    const a = pick(), b = pick(), c = pick();
    if (!Object.is(hypot2(a, b), Math.hypot(a, b))) bad++;
    if (!Object.is(hypot3(a, b, c), Math.hypot(a, b, c))) bad++;
  }
  assert.equal(bad, 0, 'mismatches against Math.hypot');
});

test('stepFlight and stepFlightBuffered agree bit for bit; dt can come from FLIGHT_DT', async () => {
  const { stepFlightBuffered, FLIGHT_DT } = await import('../src/physics/flight.js');
  const a = state(V(0.3, 1.1, -11.5), V(-1.2, 4.5, 31), V(240, -15, 30));
  const b = state(V(0.3, 1.1, -11.5), V(-1.2, 4.5, 31), V(240, -15, 30));
  for (let i = 0; i < 400; i++) {
    const dt = 0.0005 + (i % 7) * 0.0007;
    stepFlight(a, dt);
    FLIGHT_DT[0] = dt;
    stepFlightBuffered(b);
  }
  for (const k of ['position', 'velocity', 'spin']) assert.deepEqual(a[k].toArray(), b[k].toArray(), k);
});
