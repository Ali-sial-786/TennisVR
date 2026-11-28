import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { solveShot, solveShotByClearance, solveToss, SOLVER_TUNING } from '../src/physics/shotSolver.js';
import { predict, firstBounce, netCrossing, BallSim } from '../src/physics/ballSim.js';
import { stepFlight, VACUUM, spinComponents } from '../src/physics/flight.js';
import { BALL, SURFACES, radPerSec, rpm } from '../src/core/constants.js';

const R = BALL.radius;
const DEG = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} got ${a}, want ${b} +- ${tol}`);

// Fly a solution with the game's simulator (no net, so the ideal flight) and
// return where it first bounces and how it crosses the net.
function fly(from, res) {
  const pred = predict({ position: from, velocity: res.velocity, spin: res.spin }, SURFACES.hard, { net: false, walls: false, maxBounces: 1, maxTime: 9 });
  return { bounce: firstBounce(pred), net: netCrossing(pred) };
}
function assertLands(from, target, res, tol = 0.03, msg = '') {
  assert.ok(res, `no solution ${msg}`);
  const { bounce, net } = fly(from, res);
  const miss = Math.hypot(bounce.position.x - target.x, bounce.position.z - target.z);
  assert.ok(miss <= tol, `${msg} misses by ${miss}`);
  near(res.flightTime, bounce.t, 0.002, `${msg} flight time`);
  if (net) near(res.netClearance, net.clearance, 0.005, `${msg} clearance report`);
  return { bounce, net };
}

test('reproduces the reference M1 launch: 33 m/s, 2500 rpm lands 21 m out at +9.0 deg', () => {
  const from = V(0, 1, 11.885);
  const target = V(0, 0, 11.885 - 21);
  const r = solveShot({ from, target, speed: 33, topspin: radPerSec(2500) });
  near(r.elevation / DEG, 9.0, 0.1);
  near(r.flightTime, 0.8, 0.02);
  near(r.apex, 1.73, 0.03);
  near(r.velocity.length(), 33, 1e-9);
  assertLands(from, target, r, 0.01);
});

test('rally grid: every drive lands within 3 cm (and reports the net honestly)', () => {
  let solved = 0;
  let cleared = 0;
  for (const fx of [-3, 0, 3]) for (const fz of [11, 12.5]) for (const fy of [0.6, 1.0, 1.5]) {
    for (const tx of [-3, 0, 3]) for (const tz of [-5, -8, -10.5]) for (const speed of [25, 32]) {
      const from = V(fx, fy, fz);
      const target = V(tx, 0, tz);
      const opts = { from, target, speed, topspin: radPerSec(2500), sidespin: radPerSec(400), surface: SURFACES.hard };
      const r = solveShot({ ...opts, allowNet: true });
      assertLands(from, target, r, 0.03, `${[fx, fy, fz, tx, tz, speed]}`);
      solved++;
      const strict = solveShot(opts);
      if (r.netClearance >= 0) {
        cleared++;
        assert.ok(strict && Math.abs(strict.elevation - r.elevation) < 1e-9);
      } else assert.equal(strict, null, 'a net-bound low drive is refused unless allowNet');
    }
  }
  assert.equal(solved, 324);
  assert.ok(cleared > 250, `cleared ${cleared}`);
});

test('serves into both service boxes from both ends, 40-58 m/s, flat / slice / kick', () => {
  const kinds = { flat: [1200, 300, 0], slice: [800, 2000, 0], kick: [2800, -900, 1200] };
  for (const end of [1, -1]) for (const sx of [1, -1]) {
    const from = V(sx * end, 2.75, end * 11.9);
    const tx = -Math.sign(from.x); // diagonally opposite box
    for (const [where, x, z] of [['T', 0.2, 6.1], ['body', 2.0, 5.6], ['wide', 3.8, 5.3]]) {
      const target = V(tx * x, 0, -end * z);
      for (const [kind, [top, side, gyro]] of Object.entries(kinds)) for (const speed of [40, 46, 52, 58]) {
        const msg = `${kind} ${speed} ${where} from ${from.toArray()}`;
        const r = solveShot({ from, target, speed, topspin: radPerSec(top), sidespin: radPerSec(side * end), gyro: radPerSec(gyro) });
        assertLands(from, target, r, 0.03, msg);
        assert.ok(r.netClearance > 0, `${msg}: clears`);
        assert.ok(r.elevation < 0, `${msg}: hit downward`);
        // a serve arrives with ~70% of its launch speed (Hawk-Eye: 0.69)
        const keep = r.landingVelocity.length() / speed;
        assert.ok(keep > 0.65 && keep < 0.76, `${msg}: speed kept ${keep}`);
      }
    }
  }
  // the big flat T serve has a small but positive margin over the tape
  const t58 = solveShot({ from: V(1, 2.75, 11.9), target: V(-0.2, 0, -6.1), speed: 58, topspin: radPerSec(1200), sidespin: radPerSec(300) });
  assert.ok(t58.netClearance > 0.1 && t58.netClearance < 0.35, `T serve margin ${t58.netClearance}`);
  near(t58.elevation / DEG, -5.3, 0.4);
  const w58 = solveShot({ from: V(1, 2.75, 11.9), target: V(-3.8, 0, -5.3), speed: 58, topspin: radPerSec(800), sidespin: radPerSec(2000) });
  assert.ok(w58.netClearance > 0 && w58.netClearance < 0.12, `wide slice margin ${w58.netClearance}`);
});

test('lobs: loft high gives the lob solution, low the drive, any falls back to the lob', () => {
  const from = V(1, 0.8, 11.5);
  const target = V(-2, 0, -10);
  const high = solveShot({ from, target, speed: 20, topspin: radPerSec(2500), loft: 'high' });
  const low = solveShot({ from, target, speed: 20, topspin: radPerSec(2500), loft: 'low' });
  assertLands(from, target, high, 0.03, 'high');
  assertLands(from, target, low, 0.03, 'low');
  assert.equal(high.loft, 'high');
  assert.ok(high.elevation > 45 * DEG && high.apex > 6, `lob ${high.elevation / DEG} deg, apex ${high.apex}`);
  assert.ok(low.elevation < high.elevation - 15 * DEG);
  assert.ok(high.flightTime > low.flightTime + 0.8);
  // a hard flat ball from the baseline to the service line goes into the net
  const f2 = V(0, 1, 11.9);
  const t2 = V(0, 0, -3);
  assert.equal(solveShot({ from: f2, target: t2, speed: 40, loft: 'low' }), null);
  const intoNet = solveShot({ from: f2, target: t2, speed: 40, loft: 'low', allowNet: true });
  assert.ok(intoNet && intoNet.netClearance < 0);
  // and the real simulator agrees: the ball hits the net
  const sim = new BallSim();
  sim.launch(f2, intoNet.velocity, intoNet.spin);
  const ev = [];
  for (let i = 0; i < 100 && sim.active; i++) sim.step(1 / 72, ev);
  assert.ok(ev.some((e) => e.type === 'net'));
  const any = solveShot({ from: f2, target: t2, speed: 40, loft: 'any' });
  assert.equal(any.loft, 'high');
  assert.ok(any.netClearance > 0);
  assertLands(f2, t2, any, 0.03, 'any');
});

test('drop shots and touch volleys by clearance', () => {
  const cases = [
    { from: V(0, 0.9, 5), target: V(1, 0, -2), clearance: 0.3, topspin: radPerSec(-2500) },
    { from: V(-2, 0.7, 9), target: V(-3, 0, -2.5), clearance: 0.4, topspin: radPerSec(-2000), sidespin: radPerSec(600) },
    { from: V(1, 1.2, 2), target: V(3, 0, -1.5), clearance: 0.15, topspin: radPerSec(-1000) }, // drop volley
  ];
  for (const c of cases) {
    const r = solveShotByClearance(c);
    const { net } = assertLands(c.from, c.target, r, 0.03, 'drop');
    near(net.clearance, c.clearance, 0.02, 'clearance');
    assert.ok(r.speed > 4 && r.speed < 20, `speed ${r.speed}`);
    assert.ok(r.apex < 2.6);
  }
});

test('cross-court angles with sidespin: the azimuth cancels the curve', () => {
  for (const [from, target, side] of [
    [V(3.5, 1, 11), V(-4, 0, -5), 1500],
    [V(-3, 0.9, 12), V(4, 0, -8), -2000],
    [V(4, 1.1, 8), V(-4, 0, -3.5), 2500], // short angle
  ]) {
    const r = solveShot({ from, target, speed: 26, topspin: radPerSec(2800), sidespin: radPerSec(side), allowNet: true });
    assertLands(from, target, r, 0.03, 'angle');
    // the launch direction is turned against the curve: +sidespin curves
    // left, so the ball is aimed right of the target, which is a smaller
    // azimuth (direction = (sin az, 0, cos az)) whichever way it travels
    const direct = Math.atan2(target.x - from.x, target.z - from.z);
    let turn = r.azimuth - direct;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    assert.ok(Math.abs(turn) > 0.005 && Math.sign(turn) === -Math.sign(side), `turn ${turn} for side ${side}`);
  }
});

test('by clearance: the requested clearance within 2 cm across rally geometry, spins and heights', () => {
  let solved = 0;
  let total = 0;
  for (const fy of [0.2, 0.8, 1.5, 3]) for (const [fx, fz] of [[0, 11.9], [-3.5, 12.5], [2, 6], [1, 2]])
    for (const [tx, tz] of [[0, -9], [-3.5, -10.5], [3.5, -4]]) for (const c of [0.05, 0.3, 1, 2, 4, 6])
      for (const top of [-4000, 0, 2500, 5000]) for (const side of [-3000, 0, 3000]) {
        total++;
        if ((total % 3) !== 0) continue; // a third of the grid keeps the test quick
        const from = V(fx, fy, fz);
        const target = V(tx, 0, tz);
        const r = solveShotByClearance({ from, target, clearance: c, topspin: radPerSec(top), sidespin: radPerSec(side) });
        if (!r) continue; // allowed: e.g. a smash with a tiny clearance can't land deep
        solved++;
        const { net } = assertLands(from, target, r, 0.03, `clr ${c} from ${from.toArray()}`);
        near(net.clearance, c, 0.02, `clearance from ${from.toArray()} to ${target.toArray()}`);
        assert.ok(r.speed <= SOLVER_TUNING.maxSpeed);
      }
  assert.ok(solved > 0.75 * (total / 3), `solved ${solved} of ${total / 3}`);
});

test('by clearance: sensible rally requests always solve', () => {
  // spin with the clearances players actually use with it (a 4000 rpm ball
  // 0.2 m over the tape would need 83 m/s to reach the baseline)
  const kinds = [[-1500, 0, [0.2, 0.6, 1.5]], [0, 0, [0.2, 0.6, 1.5, 3]], [2500, 400, [0.4, 1, 2, 3]], [4000, -800, [0.8, 1.5, 3]]];
  for (const fy of [0.5, 1, 1.5]) for (const [fx, fz] of [[0, 11.9], [-3.5, 12.8], [3, 10]])
    for (const [tx, tz] of [[0, -9], [-3.5, -10.5], [3.5, -6], [-2, -3]]) for (const [top, side, clears] of kinds)
      for (const c of clears) {
        const from = V(fx, fy, fz);
        const target = V(tx, 0, tz);
        const r = solveShotByClearance({ from, target, clearance: c, topspin: radPerSec(top), sidespin: radPerSec(side) });
        assert.ok(r, `unsolved: from ${from.toArray()} to ${target.toArray()} clr ${c} spin ${top}/${side}`);
      }
});

test('unreachable or invalid requests return null', () => {
  // too slow to reach the far baseline
  assert.equal(solveShot({ from: V(0, 1, 11.5), target: V(0, 0, -11), speed: 12 }), null);
  // no lob at that speed reaches either
  assert.equal(solveShot({ from: V(0, 1, 11.5), target: V(0, 0, -11), speed: 12, loft: 'high' }), null);
  // (a 60 m/s 'lob' to just over the net does exist: 85 deg, apex 53 m)
  assert.ok(solveShot({ from: V(0, 1, 11.5), target: V(0, 0, -0.5), speed: 60, loft: 'high' }).apex > 40);
  // by clearance needs the net between from and target
  assert.equal(solveShotByClearance({ from: V(0, 1, 11), target: V(0, 0, 5), clearance: 0.5 }), null);
  // a smash from 3 m, 0.05 m over the tape, landing on the baseline: the path would have to curve up
  assert.equal(solveShotByClearance({ from: V(0, 3, 6), target: V(0, 0, -11.5), clearance: 0.05 }), null);
  // garbage in
  assert.equal(solveShot({ from: V(0, 1, 11), target: V(NaN, 0, -9), speed: 30 }), null);
  assert.equal(solveShot({ from: V(0, 1, 11), target: V(0, 0, 11), speed: 30 }), null);
  assert.equal(solveShotByClearance({ from: V(0, 1, 11), target: V(0, 0, -9), clearance: Infinity }), null);
});

test('solver timing: well under 2 ms per solve (Node, warmed up)', () => {
  const shots = [];
  for (let i = 0; i < 60; i++) {
    const fx = -3 + (i % 7);
    const tx = -3.5 + ((i * 3) % 8);
    shots.push({ from: V(fx, 0.8 + (i % 4) * 0.25, 11 + (i % 3)), target: V(tx, 0, -5 - (i % 6)), speed: 22 + (i % 5) * 4, clearance: 0.3 + (i % 5) * 0.5, topspin: radPerSec(-1500 + (i % 6) * 1000), sidespin: radPerSec(-600 + (i % 4) * 400) });
  }
  for (const s of shots) {
    solveShot({ ...s, allowNet: true });
    solveShotByClearance(s);
  }
  let t0 = performance.now();
  for (let k = 0; k < 3; k++) for (const s of shots) solveShot({ ...s, allowNet: true });
  const fixed = (performance.now() - t0) / (3 * shots.length);
  t0 = performance.now();
  for (let k = 0; k < 3; k++) for (const s of shots) solveShotByClearance(s);
  const byClr = (performance.now() - t0) / (3 * shots.length);
  assert.ok(fixed < 2, `solveShot ${fixed.toFixed(3)} ms`);
  assert.ok(byClr < 2, `solveShotByClearance ${byClr.toFixed(3)} ms`);
});

test('solveToss: through the target point at the given time, drag included', () => {
  const from = V(0.1, 1.4, 11.9);
  const to = V(0.25, 3.2, 11.5);
  for (const time of [0.35, 0.6, 0.9]) {
    const v = solveToss({ from, to, time });
    const s = { position: from.clone(), velocity: v.clone(), spin: V(0, 0, 0) };
    const n = Math.ceil(time / 0.002);
    for (let i = 0; i < n; i++) stepFlight(s, time / n);
    assert.ok(s.position.distanceTo(to) < 1e-3, `miss ${s.position.distanceTo(to)}`);
  }
  // in vacuum it is the textbook answer
  const vv = solveToss({ from, to, time: 0.6, env: VACUUM });
  near(vv.y, (to.y - from.y) / 0.6 + 0.5 * 9.81 * 0.6, 1e-9);
});

test('solution spin follows the convention for the launch direction', () => {
  const from = V(0, 1, 11.5);
  const r = solveShot({ from, target: V(2, 0, -9), speed: 30, topspin: radPerSec(2500), sidespin: radPerSec(-700) });
  const c = spinComponents(r.velocity, r.spin);
  near(rpm(c.topspin), 2500, 1e-6);
  near(rpm(c.sidespin), -700, 1e-6);
  assert.ok(r.position.equals(from) && r.position !== from);
});

// --- resumable solves (perf worker) -------------------------------------------------

test('SolveJob: a solve sliced into small work budgets (interleaved with other solves) gives the identical answer', async () => {
  const { SolveJob, solveShotSteps, solveShotByClearanceSteps, SOLVER_STATS } = await import('../src/physics/shotSolver.js');
  const problems = [
    { from: V(1, 0.9, 12), target: V(-2.5, 0, -9), speed: 32, topspin: radPerSec(2500), sidespin: radPerSec(200) },
    { from: V(-3, 1.4, -11.8), target: V(3.2, 0, 8.5), speed: 24, topspin: radPerSec(-800), loft: 'any' },
    { from: V(0.5, 2.8, 11.9), target: V(-2.2, 0, -5.4), speed: 52, topspin: radPerSec(1200), sidespin: radPerSec(1800), gyro: radPerSec(300) },
    { from: V(2, 1, 10), target: V(0, 0, -3), clearance: 0.3, topspin: radPerSec(-1500) },
    { from: V(-1, 0.6, -12.5), target: V(1, 0, 10), clearance: 3.5, topspin: radPerSec(2800) },
    { from: V(0, 1, 12), target: V(0, 0, -30), speed: 15 }, // out of range: null
  ];
  const make = (p, c) => (p.clearance !== undefined ? solveShotByClearanceSteps(p, c) : solveShotSteps(p, c));
  const sync = (p) => (p.clearance !== undefined ? solveShotByClearance(p) : solveShot(p));
  const refs = problems.map(sync);
  for (const budget of [7, 120, 1000]) {
    const jobs = problems.map((p) => new SolveJob());
    problems.forEach((p, i) => jobs[i].start(make(p, jobs[i].ctx)));
    let rounds = 0;
    while (jobs.some((j) => !j.done)) {
      for (const j of jobs) {
        const s0 = SOLVER_STATS.steps;
        j.run(budget);
        assert.ok(SOLVER_STATS.steps - s0 <= budget, 'a slice never flies more than its budget');
      }
      solveShot(problems[0]); // a synchronous solve between slices must not disturb them
      rounds++;
    }
    assert.ok(budget > 10 || rounds > 50, 'really sliced');
    jobs.forEach((j, i) => assert.deepEqual(j.result, refs[i], `problem ${i}, budget ${budget}`));
  }
  assert.equal(refs[5], null);
});
