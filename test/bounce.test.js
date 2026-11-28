import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { bounce, effectiveCor, contactImpulse } from '../src/physics/bounce.js';
import { spinVector, spinComponents } from '../src/physics/flight.js';
import { BallSim, predict, bounceEvents } from '../src/physics/ballSim.js';
import { solveShot } from '../src/physics/shotSolver.js';
import { BALL, BALL_INERTIA, SURFACES, radPerSec, rpm } from '../src/core/constants.js';

const R = BALL.radius;
const M = BALL.mass;
const ALPHA = BALL.inertiaFactor;
const DEG = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} got ${a}, want ${b} +- ${tol}`);

// A ball arriving at `speed` and `angleDeg` above the court, travelling -z,
// with topspin (rpm, negative = backspin).
function arriving(speed, angleDeg, topRpm = 0, sideRpm = 0) {
  const velocity = V(0, -speed * Math.sin(angleDeg * DEG), -speed * Math.cos(angleDeg * DEG));
  const spin = spinVector(velocity, radPerSec(topRpm), radPerSec(sideRpm), V());
  return { position: V(0, R, -8), velocity, spin };
}
const energy = (s) => 0.5 * M * s.velocity.lengthSq() + 0.5 * BALL_INERTIA * s.spin.lengthSq();

test('ITF drop test: 2.54 m onto hard rebounds 1.35-1.47 m (with air drag)', () => {
  const sim = new BallSim({ surface: SURFACES.hard });
  sim.launch(V(0, 2.54 + R, 6), V(0, 0, 0), V(0, 0, 0));
  const ev = [];
  let top = 0;
  let bounced = false;
  for (let i = 0; i < 1000 && sim.active; i++) {
    ev.length = 0;
    sim.step(1 / 500, ev);
    if (ev.some((e) => e.type === 'bounce')) {
      if (bounced) break;
      bounced = true;
    }
    if (bounced) top = Math.max(top, sim.state.position.y - R);
  }
  assert.ok(top >= 1.35 && top <= 1.47, `rebound ${top}`);
});

test('ITF court pace rating from the 30 m/s, 16 deg no-spin test shot', () => {
  const cpr = {};
  for (const id of ['hard', 'clay', 'grass']) {
    const s = arriving(30, 16);
    const vx1 = -s.velocity.z;
    const vy1 = -s.velocity.y;
    bounce(s, SURFACES[id]);
    const vx2 = -s.velocity.z;
    const vy2 = s.velocity.y;
    const mu = (vx1 - vx2) / (vy1 + vy2);
    const e = vy2 / vy1;
    cpr[id] = 100 * (1 - mu) + 150 * (0.81 - e);
  }
  near(cpr.hard, 41.5, 3, 'hard (medium-fast)');
  assert.ok(cpr.clay <= 29, `clay slow: ${cpr.clay}`);
  assert.ok(cpr.grass >= 45, `grass fast: ${cpr.grass}`);
});

test('effective vertical COR falls with impact speed, steep impacts a little lower', () => {
  const hard = SURFACES.hard;
  const slowDrop = effectiveCor(hard, 5, 1);
  const kick = effectiveCor(hard, 10, Math.sin(18 * DEG));
  const smash = effectiveCor(hard, 18, Math.sin(30 * DEG));
  assert.ok(slowDrop > 0.75 && slowDrop < 0.8, `slow drop ${slowDrop}`);
  assert.ok(kick > 0.77 && kick < 0.8, `kick ${kick}`);
  assert.ok(smash < 0.73, `smash ${smash}`);
  assert.ok(effectiveCor(hard, 60, 1) >= hard.cor - 0.12 - 0.06);
});

test('no spin on hard: slides below ~20 deg, grips above', () => {
  let threshold = NaN;
  for (let a = 5; a <= 45; a += 0.25) {
    const s = arriving(20, a);
    if (!bounce(s, SURFACES.hard).slid) {
      threshold = a;
      break;
    }
  }
  assert.ok(threshold > 18 && threshold < 22, `threshold ${threshold}`);
  // and the reference's other critical angles: clay ~16, grass ~20
  const thr = (surface) => {
    for (let a = 5; a <= 45; a += 0.25) if (!bounce(arriving(20, a), surface).slid) return a;
    return NaN;
  };
  near(thr(SURFACES.clay), 16, 2, 'clay');
  near(thr(SURFACES.grass), 20, 2, 'grass');
});

test('same incoming velocity: topspin keeps the most pace, slice the least', () => {
  const keep = {};
  const spinOut = {};
  for (const top of [3000, 0, -1500]) {
    const s = arriving(20, 22, top);
    const vx1 = -s.velocity.z;
    const info = bounce(s, SURFACES.hard);
    keep[top] = -s.velocity.z / vx1;
    spinOut[top] = rpm(spinComponents(s.velocity, s.spin).topspin);
    assert.equal(info.slid, top < 0, `mode for ${top} rpm`);
  }
  assert.ok(keep[3000] > keep[0] && keep[0] > keep[-1500], JSON.stringify(keep));
  // backspin comes off the court reduced or reversed (here reversed)
  assert.ok(spinOut[-1500] > -1500 * 0.5, `slice spin out ${spinOut[-1500]}`);
  // every ball leaves with topspin, near rolling
  for (const k of [3000, 0, -1500]) assert.ok(spinOut[k] > 0);
});

test('realistic shots to the same spot: topspin kicks up, slice skids low', () => {
  const from = V(0, 1, 11.885);
  const target = V(0, 0, -9);
  const run = (top) => {
    const r = solveShot({ from, target, speed: 28, topspin: radPerSec(top) });
    assert.ok(r, `solve ${top}`);
    const pred = predict({ position: r.position, velocity: r.velocity, spin: r.spin }, SURFACES.hard, { net: false, maxBounces: 2, sample: 1 / 240 });
    const [b1, b2] = bounceEvents(pred);
    let apex = 0;
    for (let i = 0; i < pred.count; i++) {
      const t = pred.samples[i * 7];
      if (t > b1.t && t < b2.t) apex = Math.max(apex, pred.samples[i * 7 + 2]);
    }
    const hIn = Math.hypot(b1.velocityIn.x, b1.velocityIn.z);
    const hOut = Math.hypot(b1.velocity.x, b1.velocity.z);
    return { b1, apex, keep: hOut / hIn, vyOut: b1.velocity.y, spinIn: rpm(spinComponents(b1.velocityIn, b1.spin).topspin), spinOut: rpm(spinComponents(b1.velocity, b1.spin).topspin) };
  };
  const top = run(3000);
  const flat = run(0);
  const slice = run(-1500);
  // topspin: arrives steeper, leaves steeper and faster upward, bounces higher, keeps its pace
  assert.ok(top.b1.angleIn > flat.b1.angleIn);
  assert.ok(top.b1.angleOut > flat.b1.angleOut, `${top.b1.angleOut / DEG} vs ${flat.b1.angleOut / DEG}`);
  assert.ok(top.vyOut > flat.vyOut);
  assert.ok(top.apex > flat.apex + 0.2, `apex ${top.apex} vs ${flat.apex}`);
  assert.ok(top.keep > flat.keep);
  // slice: lands flatter, comes up slower and stays lower, spin reversed
  assert.ok(slice.b1.angleOut < flat.b1.angleOut);
  assert.ok(slice.vyOut < flat.vyOut);
  assert.ok(slice.apex < flat.apex - 0.1, `apex ${slice.apex} vs ${flat.apex}`);
  assert.ok(slice.b1.slid);
  assert.ok(slice.spinOut > 0, `slice spin out ${slice.spinOut}`);
});

test('kick serve bounces higher on clay than on hard, higher on hard than grass', () => {
  // reference M6: 40 m/s from 2.75 m, 4000 rpm topspin, landing 17 m out
  const vel = V(0, 40 * Math.sin(-1.33 * DEG), -40 * Math.cos(-1.33 * DEG));
  const apex = {};
  for (const id of ['clay', 'hard', 'grass']) {
    const s = { position: V(0, 2.75, 11.885), velocity: vel, spin: spinVector(vel, radPerSec(4000), 0, V()) };
    const pred = predict(s, SURFACES[id], { net: false, maxBounces: 2, sample: 1 / 240 });
    const [b1, b2] = bounceEvents(pred);
    let top = 0;
    for (let i = 0; i < pred.count; i++) {
      const t = pred.samples[i * 7];
      if (t > b1.t && t < b2.t) top = Math.max(top, pred.samples[i * 7 + 2]);
    }
    apex[id] = top;
  }
  assert.ok(apex.clay > apex.hard && apex.hard > apex.grass, JSON.stringify(apex));
});

test('sidespin about the vertical survives the bounce: a slice serve keeps curving', () => {
  const s = arriving(35, 14, 800, 2200);
  const wy = s.spin.y;
  bounce(s, SURFACES.hard);
  near(s.spin.y, wy * 0.9, 1e-9, 'small twist loss only');
  // the bounce itself does not deflect it sideways (spin about the normal
  // doesn't move the contact point)...
  near(s.velocity.x, 0, 1e-9);
  // ...but it keeps curving left in the air afterwards
  const sim = new BallSim({ surface: SURFACES.hard, net: false });
  sim.launch(s.position, s.velocity, s.spin);
  sim.step(0.15);
  assert.ok(sim.state.velocity.x < -0.3, `lateral ${sim.state.velocity.x}`);
});

test('gyro (rifle) spin makes a kick serve jump sideways off the court', () => {
  const s = arriving(30, 18, 2500, 0);
  s.spin.add(spinVector(s.velocity, 0, 0, V(), radPerSec(1500)));
  bounce(s, SURFACES.hard);
  assert.ok(Math.abs(s.velocity.x) > 0.5, `kick sideways ${s.velocity.x}`);
});

// Deterministic PRNG for the property tests
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('energy never increases in a bounce (randomised: 2-60 m/s, 5-90 deg, +-6000 rpm, all courts)', () => {
  const rnd = mulberry32(12345);
  const ids = ['hard', 'clay', 'grass'];
  for (let i = 0; i < 6000; i++) {
    const speed = 2 + 58 * rnd();
    const ang = (5 + 85 * rnd()) * DEG;
    const az = 2 * Math.PI * rnd();
    const h = speed * Math.cos(ang);
    const velocity = V(h * Math.sin(az), -speed * Math.sin(ang), h * Math.cos(az));
    const axis = V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
    const spin = axis.multiplyScalar(radPerSec(6000 * rnd()));
    const s = { position: V(0, R, 0), velocity, spin };
    const e0 = energy(s);
    bounce(s, SURFACES[ids[i % 3]]);
    const e1 = energy(s);
    assert.ok(e1 <= e0 * (1 + 1e-12), `energy up: ${e0} -> ${e1}`);
    assert.ok(s.velocity.y > 0);
  }
});

test('angular momentum about the contact point is conserved (grip and slide)', () => {
  const L = (s) => {
    // L = m (R n x v) + I w ; n = +y. Horizontal components are conserved.
    const rxv = V(0, R, 0).cross(s.velocity).multiplyScalar(M);
    return rxv.add(s.spin.clone().multiplyScalar(BALL_INERTIA));
  };
  for (const [a, top, side] of [[35, 1000, 300], [12, -2000, 0], [25, 4000, -1500], [60, 0, 0]]) {
    const s = arriving(22, a, top, side);
    s.velocity.x = 3; // and some sideways motion
    const L0 = L(s);
    const info = bounce(s, SURFACES.clay);
    const L1 = L(s);
    near(L1.x, L0.x, 1e-12, `Lx (${info.slid ? 'slide' : 'grip'})`);
    near(L1.z, L0.z, 1e-12, `Lz (${info.slid ? 'slide' : 'grip'})`);
  }
});

test('grip case matches the 2D closed form, contact point leaves at -e_x v_c', () => {
  const s = arriving(15, 40, 500);
  const vx1 = -s.velocity.z;
  const w1 = spinComponents(s.velocity, s.spin).topspin;
  const vc1 = vx1 - R * w1;
  const info = bounce(s, SURFACES.hard);
  assert.equal(info.slid, false);
  const ex = SURFACES.hard.corX;
  const vx2 = ((vx1 + ALPHA * R * w1) - ALPHA * ex * vc1) / (1 + ALPHA);
  const rw2 = ((vx1 + ALPHA * R * w1) + ex * vc1) / (1 + ALPHA);
  near(-s.velocity.z, vx2, 1e-9);
  near(R * spinComponents(s.velocity, s.spin).topspin, rw2, 1e-9);
  // the ball leaves slightly over-spinning (bite): R w2 > v_x2
  assert.ok(rw2 > vx2);
});

test('contactImpulse ignores a separating ball', () => {
  const v = V(1, 2, 3);
  const w = V(10, 0, 0);
  assert.equal(contactImpulse(v, w, 0, 1, 0, 0.8, 0.6, 0.1), 0);
  assert.deepEqual(v.toArray(), [1, 2, 3]);
});

test('bounce info fields', () => {
  const s = arriving(30, 16);
  const info = bounce(s, SURFACES.hard, {});
  near(info.speedIn, 30, 1e-9);
  near(info.angleIn, 16 * DEG, 1e-9);
  assert.ok(info.speedOut < info.speedIn && info.speedOut > 18);
  assert.ok(info.angleOut > 15 * DEG && info.angleOut < 22 * DEG);
  assert.equal(info.slid, true);
  assert.ok(info.cor > 0.78 && info.cor < 0.81);
});
