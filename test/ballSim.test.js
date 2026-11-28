import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BallSim, predict, sampleAt, firstBounce, bounceEvents, crossTime, heightCrossings, netCrossing, ROLLING_DECEL } from '../src/physics/ballSim.js';
import { acceleration as flightAcceleration, spinVector, spinComponents, dragConstant } from '../src/physics/flight.js';
import { BOUNCE_TUNING } from '../src/physics/bounce.js';
import { cordAxisHeight } from '../src/physics/net.js';
import { BALL, BOUNDS, SURFACES, netHeightAt, radPerSec, rpm } from '../src/core/constants.js';

const R = BALL.radius;
const DEG = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} got ${a}, want ${b} +- ${tol}`);

// A rally drive from the near baseline: topspin, a little sidespin
function drive(speed = 30, elevDeg = 8, topRpm = 2500, sideRpm = 300, x = 1) {
  const velocity = V(-0.08 * speed, speed * Math.sin(elevDeg * DEG), -speed * Math.cos(elevDeg * DEG));
  return { position: V(x, 1.0, 11.6), velocity, spin: spinVector(velocity, radPerSec(topRpm), radPerSec(sideRpm), V()) };
}
// A drive that clips the net cord (centre passes ~2.5 cm above the cord axis)
function cordClipper() {
  const speed = 22;
  const t = 0.4 / speed;
  const velocity = V(0, 0, -speed);
  return { position: V(0.2, cordAxisHeight(0.2) + 0.025 + 0.5 * 9.81 * t * t, 0.4), velocity, spin: spinVector(velocity, radPerSec(2000), 0, V()) };
}

test('step(dt) advances exactly dt; two half steps equal one full step', () => {
  for (const s0 of [drive(), drive(45, -6, 1200, 0), cordClipper()]) {
    const a = new BallSim();
    const b = new BallSim();
    a.launch(s0.position, s0.velocity, s0.spin);
    b.launch(s0.position, s0.velocity, s0.spin);
    const evA = [];
    const evB = [];
    const dt = 1 / 72;
    for (let i = 0; i < 72 * 4 && a.active; i++) {
      a.step(dt, evA);
      b.step(dt / 2, evB);
      b.step(dt / 2, evB);
      if (a.active) near(a.time, (i + 1) * dt, 1e-12, 'time');
      assert.ok(a.state.position.distanceTo(b.state.position) < 1e-9, `frame ${i}: ${a.state.position.distanceTo(b.state.position)}`);
      assert.ok(a.state.velocity.distanceTo(b.state.velocity) < 1e-8);
    }
    assert.deepEqual(evA.map((e) => e.type), evB.map((e) => e.type));
    for (let i = 0; i < evA.length; i++) near(evA[i].time, evB[i].time, 1e-9, `${evA[i].type} time`);
  }
});

test('partial steps: step(c) + step(dt - c) == step(dt), across a bounce', () => {
  const s0 = drive();
  const ref = new BallSim();
  ref.launch(s0.position, s0.velocity, s0.spin);
  ref.step(0.8); // just before the bounce
  const sA = ref.copyState({ position: V(), velocity: V(), spin: V() });
  for (const c of [0.0001, 0.003, 0.0071, 0.012]) {
    const a = new BallSim();
    const b = new BallSim();
    a.launch(sA.position, sA.velocity, sA.spin);
    b.launch(sA.position, sA.velocity, sA.spin);
    const dt = 1 / 30;
    a.step(dt);
    b.step(c);
    b.step(dt - c);
    assert.ok(a.state.position.distanceTo(b.state.position) < 1e-9, `c=${c}`);
    near(a.time, b.time, 1e-15);
    assert.equal(a.bounces, b.bounces);
  }
});

test('events: bounces counted in order, rolls, then exactly one rest', () => {
  const s0 = drive(26, 10, 1500, 0);
  const sim = new BallSim({ surface: SURFACES.hard });
  sim.launch(s0.position, s0.velocity, s0.spin);
  // keep it off the far wall: a slow, short ball
  sim.launch(V(0, 1, 5), V(0.2, 2, -9), V(-150, 0, 0));
  const events = [];
  for (let i = 0; i < 72 * 30 && sim.active; i++) sim.step(1 / 72, events);
  const bounces = events.filter((e) => e.type === 'bounce');
  assert.ok(bounces.length >= 5, `bounces ${bounces.length}`);
  bounces.forEach((e, i) => assert.equal(e.count, i + 1));
  for (let i = 1; i < events.length; i++) assert.ok(events[i].time >= events[i - 1].time);
  assert.equal(events.filter((e) => e.type === 'rest').length, 1);
  assert.equal(events.at(-1).type, 'rest');
  assert.equal(sim.active, false);
  assert.equal(sim.resting, true);
  assert.ok(bounces.at(-1).rolling, 'last contact turns into a roll');
  for (const e of bounces) {
    assert.ok(e.position instanceof THREE.Vector3 && e.position.y === R);
    assert.ok(e.speedOut < e.speedIn);
  }
  // stepping a resting ball is a no-op
  const p = sim.state.position.clone();
  sim.step(0.5, events);
  assert.deepEqual(sim.state.position.toArray(), p.toArray());
  assert.equal(events.filter((e) => e.type === 'rest').length, 1);
});

test('wall: soft rebound off the windscreen; over the fence the ball leaves', () => {
  // hard, low ball that reaches the back wall after one bounce
  let sim = new BallSim();
  sim.launch(V(0, 1, -2), V(0, 2, 38), V(radPerSec(2000), 0, 0));
  let events = [];
  for (let i = 0; i < 72 * 10 && sim.active; i++) sim.step(1 / 72, events);
  const wall = events.find((e) => e.type === 'wall');
  assert.ok(wall, 'hit the wall');
  assert.equal(wall.over, false);
  near(wall.position.z, BOUNDS.z - R, 1e-9);
  assert.ok(wall.velocity.z < 0 && -wall.velocity.z < 0.4 * wall.velocityIn.z, 'soft rebound');
  assert.equal(events.at(-1).type, 'rest');
  assert.ok(sim.state.position.z < BOUNDS.z);
  // side wall
  sim = new BallSim();
  sim.launch(V(4, 1, 0.5), V(25, 3, 2), V(0, 0, 0));
  events = [];
  for (let i = 0; i < 72 * 10 && sim.active; i++) sim.step(1 / 72, events);
  near(events.find((e) => e.type === 'wall').position.x, BOUNDS.x - R, 1e-9);
  // a skyed ball over the back fence
  sim = new BallSim();
  sim.launch(V(0, 1, -6), V(0, 14, 30), V(0, 0, 0));
  events = [];
  for (let i = 0; i < 72 * 10 && sim.active; i++) sim.step(1 / 72, events);
  const over = events.find((e) => e.type === 'wall');
  assert.equal(over.over, true);
  assert.equal(sim.active, false);
  assert.equal(sim.out, true);
  assert.equal(events.filter((e) => e.type === 'rest').length, 0);
  assert.ok(over.position.y > 3.2);
});

test('rolling: resistance by surface plus drag, closed form', () => {
  const stop = (id) => {
    const sim = new BallSim({ surface: SURFACES[id], net: false });
    sim.launch(V(0, R, 5), V(3, -0.01, 0), V(0, 0, 0));
    const ev = [];
    let t = 0;
    for (let i = 0; i < 2000 && sim.active; i++) {
      sim.step(1 / 100, ev);
      t = sim.time;
    }
    return { t, x: sim.state.position.x, rest: ev.find((e) => e.type === 'rest') };
  };
  const hard = stop('hard');
  const grass = stop('grass');
  const clay = stop('clay');
  assert.ok(grass.x < clay.x && clay.x < hard.x, 'grass stops first');
  // analytic stop time from 3 m/s on hard: atan(v sqrt(b/a)) / sqrt(ab)
  const a = ROLLING_DECEL.hard;
  const b = dragConstant();
  near(hard.rest.time, Math.atan(3 * Math.sqrt(b / a)) / Math.sqrt(a * b), 0.02);
  near(hard.x, Math.log(1 / Math.cos(Math.atan(3 * Math.sqrt(b / a)))) / b, 0.05);
});

test('acceleration(out) and copyState', () => {
  const s0 = drive();
  const sim = new BallSim();
  sim.launch(s0.position, s0.velocity, s0.spin);
  sim.step(0.1);
  const a = sim.acceleration(V());
  const ref = flightAcceleration(sim.state.velocity, sim.state.spin, V());
  near(a.distanceTo(ref), 0, 1e-12);
  const copy = sim.copyState({ position: V(), velocity: V(), spin: V() });
  assert.deepEqual(copy.position.toArray(), sim.state.position.toArray());
  // rolling: deceleration opposite to motion, no vertical part
  sim.launch(V(0, R, 5), V(2, 0, 0), V(0, 0, 0));
  sim.step(0.05);
  const ar = sim.acceleration(V());
  assert.ok(sim.rolling);
  assert.ok(ar.x < -ROLLING_DECEL.hard && ar.y === 0);
  sim.stop();
  assert.deepEqual(sim.acceleration(V()).toArray(), [0, 0, 0]);
});

test('predict() matches a real BallSim run (1 mm at sample times, same events)', () => {
  for (const s0 of [drive(), drive(52, -5, 1200, 400), cordClipper(), drive(18, 30, 3000, -500)]) {
    const pred = predict(s0, SURFACES.hard, { maxTime: 4, maxBounces: 3 });
    const sim = new BallSim({ surface: SURFACES.hard });
    sim.launch(s0.position, s0.velocity, s0.spin);
    const events = [];
    const p = V();
    const v = V();
    const dt = 1 / 72;
    while (sim.active && sim.time + dt <= pred.duration) {
      sim.step(dt, events);
      sampleAt(pred, sim.time, p, v);
      assert.ok(p.distanceTo(sim.state.position) < 1e-3, `t=${sim.time}: ${p.distanceTo(sim.state.position)}`);
      assert.ok(v.distanceTo(sim.state.velocity) < 0.02, `v at t=${sim.time}`);
    }
    const simB = events.filter((e) => e.type !== 'rest');
    const predB = pred.events.filter((e) => e.t <= sim.time);
    assert.deepEqual(simB.map((e) => e.type + (e.kind ?? '')), predB.map((e) => e.type + (e.kind ?? '')));
    for (let i = 0; i < simB.length; i++) {
      near(simB[i].time, predB[i].t, 1e-6, 'event time');
      assert.ok(simB[i].position.distanceTo(predB[i].position) < 1e-6);
    }
  }
});

test('prediction helpers: firstBounce, crossTime, heightCrossings, netCrossing', () => {
  const s0 = drive(28, 9, 2500, 0, 0);
  const pred = predict(s0, SURFACES.hard, { maxBounces: 2 });
  const b1 = firstBounce(pred);
  assert.equal(b1.count, 1);
  assert.equal(bounceEvents(pred).length, 2);
  // crossTime at the net agrees with sampleAt
  const tn = crossTime(pred, 0);
  const p = V();
  sampleAt(pred, tn, p);
  near(p.z, 0, 1e-6);
  const nc = netCrossing(pred);
  near(nc.t, tn, 1e-12);
  near(nc.clearance, nc.y - R - netHeightAt(nc.x), 1e-12);
  assert.ok(nc.clearance > 0.3);
  // after the first bounce the ball rises through 0.9 m and comes back down
  const hc = heightCrossings(pred, 0.9, { afterBounce: 1 });
  assert.equal(hc.length, 2);
  for (const t of hc) {
    sampleAt(pred, t, p);
    near(p.y, 0.9, 1e-6);
    assert.ok(t > b1.t);
  }
  // before the first bounce it passes 0.9 m once (on the way down)
  assert.equal(heightCrossings(pred, 0.9, { afterBounce: 0 }).length, 1);
  assert.deepEqual(heightCrossings(pred, 0.9, { afterBounce: 5 }), []);
  // the bounce is a sample row: interpolation never smears it
  sampleAt(pred, b1.t, p);
  near(p.y, R, 1e-9);
  assert.equal(crossTime(pred, 50), null);
});

test('predict performance: 3 s of flight in well under 1 ms', () => {
  const s0 = drive();
  for (let i = 0; i < 200; i++) predict(s0, SURFACES.hard, { maxTime: 3, maxBounces: 99 });
  const N = 500;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) predict(s0, SURFACES.hard, { maxTime: 3, maxBounces: 99 });
  const ms = (performance.now() - t0) / N;
  assert.ok(ms < 1, `${ms.toFixed(3)} ms`);
});

// ---------------------------------------------------------------------------
// Model regression vectors M1-M10 from the physics reference (section 7):
// launch down the court from x0 (reference frame: +x toward the far
// baseline, so world z = 11.885 - x), find the elevation that lands on the
// table's x, then compare flight, bounce and the ball at the far baseline.
// The reference generated them with a constant e_y = 0.80; the shipped model
// uses the reference's speed-dependent e_y_eff, so we check both: the exact
// reference model to 3%, and the shipped one to 3% except the rebound angle
// and the baseline height (5% or 4 cm), which move with e_y_eff: slow, flat landings
// (M4 slice, M9 drop shot) get e_y = 0.83 instead of 0.80.

//  name  x0  h0   v0  ang   rpm   landX  t     apex  netH  vIn   aIn   vOut  aOut  rpmOut mode    baseH baseT baseV  surface
const MVEC = [
  ['M1', 0, 1.0, 33, 9.0, 2500, 21.0, 0.80, 1.73, 1.63, 21.9, 16.7, 16.6, 17.8, 4880, 'grip', 0.71, 0.18, 15.2, 'hard'],
  ['M2', 0, 1.0, 35, 5.6, 800, 21.0, 0.75, 1.41, 1.31, 23.2, 13.1, 17.5, 13.9, 3630, 'slide', 0.54, 0.17, 16.2, 'hard'],
  ['M3', 0, 0.9, 24, 14.7, 1500, 20.0, 1.06, 2.17, 2.06, 16.6, 23.4, 12.3, 25.4, 3460, 'grip', 1.13, 0.35, 10.4, 'hard'],
  ['M4', 0, 1.0, 26, 5.5, -1500, 20.5, 0.98, 1.43, 1.32, 17.7, 14.0, 13.0, 15.3, 1090, 'slide', 0.54, 0.27, 11.7, 'hard'],
  ['M5', 0, 2.85, 55, -5.4, 1500, 17.5, 0.39, null, 1.22, 38.9, 13.5, 28.9, 14.5, 6400, 'slide', 1.15, 0.24, 25.0, 'hard'],
  ['M6', 0, 2.75, 40, -1.3, 4000, 17.0, 0.51, null, 1.40, 28.9, 17.8, 22.8, 18.1, 6600, 'grip', 1.41, 0.33, 19.2, 'hard'],
  ['M7', 0, 1.0, 20, 29.7, 3000, 22.0, 1.59, 4.27, 4.25, 14.0, 40.8, 12.3, 36.2, 2880, 'grip', 1.14, 0.18, 10.9, 'hard'],
  ['M8', 0, 0.8, 22, 18.9, 500, 22.0, 1.34, 2.79, 2.77, 14.9, 28.4, 10.3, 33.4, 2770, 'grip', 0.96, 0.21, 8.9, 'hard'],
  ['M9', 8, 0.9, 12, 4.2, -2500, 14.5, 0.58, 0.95, 0.72, 11.2, 19.7, 7.2, 25.1, -270, 'slide', null, null, null, 'hard'],
  // surface variants quoted under the table
  ['M1 clay', 0, 1.0, 33, 9.0, 2500, 21.0, 0.80, 1.73, 1.63, 21.9, 16.7, 16.6, 18.4, null, null, 0.74, null, null, 'clay'],
  ['M1 grass', 0, 1.0, 33, 9.0, 2500, 21.0, 0.80, 1.73, 1.63, 21.9, 16.7, null, null, null, null, 0.68, null, null, 'grass'],
  ['M6 clay', 0, 2.75, 40, -1.3, 4000, 17.0, 0.51, null, 1.40, 28.9, 17.8, null, null, null, null, 1.49, null, null, 'clay'],
];

function launchM(x0, h0, v0, angDeg, rpmTop) {
  const velocity = V(0, v0 * Math.sin(angDeg * DEG), -v0 * Math.cos(angDeg * DEG));
  return { position: V(0, h0, 11.885 - x0), velocity, spin: spinVector(velocity, radPerSec(rpmTop), 0, V()) };
}
function measureM(row) {
  const [, x0, h0, v0, , rp, landX, , , , , , , , , , , , , sid] = row;
  const surface = SURFACES[sid];
  const opts = { net: false, walls: false, maxBounces: 1 };
  const land = (a) => 11.885 - firstBounce(predict(launchM(x0, h0, v0, a, rp), surface, opts)).position.z;
  let lo = -15;
  let hi = 35;
  for (let i = 0; i < 46; i++) {
    const m = 0.5 * (lo + hi);
    if (land(m) < landX) lo = m;
    else hi = m;
  }
  const ang = 0.5 * (lo + hi);
  const pred = predict(launchM(x0, h0, v0, ang, rp), surface, { net: false, walls: false, maxBounces: 2, sample: 1 / 480 });
  const b = firstBounce(pred);
  let apex = 0;
  for (let i = 0; i < pred.count && pred.samples[i * 7] <= b.t; i++) apex = Math.max(apex, pred.samples[i * 7 + 2]);
  const vi = b.velocityIn;
  const vo = b.velocity;
  const out = {
    ang, t: b.t, apex, netH: netCrossing(pred).y,
    vIn: vi.length(), aIn: Math.atan2(-vi.y, Math.hypot(vi.x, vi.z)) / DEG,
    vOut: vo.length(), aOut: Math.atan2(vo.y, Math.hypot(vo.x, vo.z)) / DEG,
    rpmOut: rpm(spinComponents(vo, b.spin).topspin), mode: b.slid ? 'slide' : 'grip',
  };
  const tb = crossTime(pred, -11.885, b.t);
  if (tb !== null) {
    const p = V();
    const v = V();
    sampleAt(pred, tb, p, v);
    out.baseH = p.y;
    out.baseT = tb - b.t;
    out.baseV = v.length();
  }
  return out;
}
function checkM(row, loose) {
  const [name, , , , ang, , , t, apex, netH, vIn, aIn, vOut, aOut, rpmOut, mode, baseH, baseT, baseV] = row;
  const m = measureM(row);
  const pct = (got, want, abs, key, frac = 0.03) => {
    if (want === null) return;
    near(got, want, Math.max(Math.abs(want) * frac, abs), `${name} ${key}`);
  };
  near(m.ang, ang, 0.1, `${name} launch angle`);
  pct(m.t, t, 0.01, 't');
  pct(m.apex, apex, 0.02, 'apex');
  pct(m.netH, netH, 0.02, 'net height');
  pct(m.vIn, vIn, 0.1, 'v in');
  pct(m.aIn, aIn, 0.2, 'angle in');
  pct(m.vOut, vOut, 0.1, 'v out');
  pct(m.aOut, aOut, 0.2, 'angle out', loose ? 0.05 : 0.03);
  pct(m.rpmOut, rpmOut, 150, 'rpm out');
  if (mode) assert.equal(m.mode, mode, `${name} mode`);
  if (baseH !== null) pct(m.baseH, baseH, loose ? 0.04 : 0.02, 'base h', loose ? 0.05 : 0.03);
  if (baseT !== null) pct(m.baseT, baseT, 0.01, 'base t');
  if (baseV !== null) pct(m.baseV, baseV, 0.1, 'base v');
}

test('M1-M9 regression vectors, reference model (constant e_y), within 3%', () => {
  const keep = { ...BOUNCE_TUNING };
  try {
    BOUNCE_TUNING.speedSlope = 0;
    BOUNCE_TUNING.normalLoss = 0;
    for (const row of MVEC) checkM(row, false);
  } finally {
    Object.assign(BOUNCE_TUNING, keep);
  }
});

test('M1-M9 regression vectors, shipped model (speed-dependent e_y_eff)', () => {
  for (const row of MVEC) checkM(row, true);
});

test('M10 ITF drop: impact ~7 m/s, rebound inside 1.35-1.47 m and within 3% of 1.42 m', () => {
  const sim = new BallSim();
  sim.launch(V(2, 2.54 + R, 6), V(0, 0, 0), V(0, 0, 0));
  const ev = [];
  let top = 0;
  let impact = null;
  for (let i = 0; i < 2000 && sim.active; i++) {
    ev.length = 0;
    sim.step(1 / 1000, ev);
    const b = ev.find((e) => e.type === 'bounce');
    if (b) {
      if (impact) break;
      impact = b;
    }
    if (impact) top = Math.max(top, sim.state.position.y - R);
  }
  near(impact.speedIn, 7.06, 0.25, 'impact speed (drag takes ~0.2 m/s)');
  near(top, 1.42, 1.42 * 0.03, 'rebound');
});

// --- incremental prediction and allocation (perf worker) ---------------------------

test('Predictor: any slicing of the work gives exactly predict()', async () => {
  const { Predictor, makePrediction } = await import('../src/physics/ballSim.js');
  const shots = [drive(), drive(22, 14, 3000, -500, -2), cordClipper(), drive(40, 3, 1200, 0, 3), { position: V(0, 2.8, 11.9), velocity: V(-3, -2, -48), spin: V(80, 120, 40) }];
  for (const s of shots) {
    for (const opts of [{ maxTime: 4.5, maxBounces: 2 }, { maxTime: 3, maxBounces: 1, sample: 1 / 240 }]) {
      const ref = predict(s, SURFACES.clay, opts);
      const refRows = Array.from(ref.samples.subarray(0, ref.count * 7));
      for (const slice of [1, 3, 17, Infinity]) {
        const P = new Predictor();
        const pred = P.begin(s, SURFACES.clay, { ...opts, into: makePrediction() });
        let calls = 0;
        while (!P.advance(slice)) {
          calls++;
          assert.ok(pred.count > 0 && pred.duration <= ref.duration, 'partial prediction is a prefix');
        }
        assert.ok(slice !== 1 || calls > 10, 'really sliced');
        assert.equal(pred.count, ref.count, `rows (slice ${slice})`);
        assert.deepEqual(Array.from(pred.samples.subarray(0, pred.count * 7)), refRows, `rows (slice ${slice})`);
        assert.equal(pred.duration, ref.duration);
        assert.deepEqual(pred.final, ref.final);
        assert.deepEqual(pred.events.map((e) => [e.type, e.t, e.position.toArray()]), ref.events.map((e) => [e.type, e.t, e.position.toArray()]));
      }
    }
  }
});

test('sampleAtBuffered (time in SAMPLE_T) equals sampleAt', async () => {
  const { sampleAtBuffered, SAMPLE_T } = await import('../src/physics/ballSim.js');
  const pred = predict(drive(), SURFACES.hard, { maxTime: 3 });
  const a = V(), b = V(), va = V(), vb = V();
  for (let t = -0.1; t < pred.duration + 0.2; t += 0.0071) {
    sampleAt(pred, t, a, va);
    SAMPLE_T[0] = t;
    sampleAtBuffered(pred, b, vb);
    assert.deepEqual(a.toArray().concat(va.toArray()), b.toArray().concat(vb.toArray()));
  }
});

test('BallSim.step and predict allocate (next to) nothing: no boxed doubles per sub-step', async () => {
  // A coarse regression guard (precise numbers: tools/bench.mjs). Measured in
  // a child process with a fixed young generation (no scavenge in a window),
  // over whole batches of steps (no per-call reading, whose own cost depends
  // on the JIT), the minimum of several repetitions. Before the fix a step
  // cost ~860 B and a predict ~470 KB; the thresholds are far above today's
  // ~0-20 B and ~5 KB so a busy machine cannot trip them.
  const { spawnSync } = await import('node:child_process');
  const script = `
    import * as THREE from 'three';
    import { BallSim, predict } from './src/physics/ballSim.js';
    import { spinVector } from './src/physics/flight.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const shots = [];
    for (let i = 0; i < 60; i++) { const v = V(-1 + (i % 5) * 0.5, 2 + (i % 7), -(18 + (i % 11) * 2)); shots.push({ p: V((i % 9) - 4, 1, 12), v, w: spinVector(v, 100 + 40 * (i % 9), (i % 3) * 20, V()) }); }
    const sim = new BallSim();
    // whole shots (bounces, net, rolling) and pure flight (relaunched before the bounce)
    const all = () => { let n = 0; upd(); M[0] = buf[I]; for (const s of shots) { sim.launch(s.p, s.v, s.w); for (let f = 0; f < 300 && sim.active; f++) { sim.step(1 / 72, null); n++; } } upd(); M[1] = buf[I]; return (M[1] - M[0]) / n; };
    const flight = () => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) { if (i % 40 === 0) sim.launch(V(0, 1, 12), V(0, 6, -16), V(-150, 0, 0)); sim.step(1 / 72, null); } upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    const st = { position: V(0, 1, 12), velocity: V(-1, 4, -28), spin: V(-250, 0, 0) };
    const pr = () => { upd(); M[0] = buf[I]; for (let k = 0; k < 100; k++) predict(st, undefined, { maxTime: 4.5 }); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 100; };
    const best = (fn) => { for (let k = 0; k < 4; k++) fn(); let m = Infinity; for (let k = 0; k < 5; k++) { gc(); const x = fn(); if (x >= 0 && x < m) m = x; } return m; };
    console.log(JSON.stringify({ flight: best(flight), all: best(all), perPredict: best(pr) }));`;
  const out = spawnSync(process.execPath, ['--expose-gc', '--no-deprecation', '--single-threaded-gc', '--min-semi-space-size=64', '--max-semi-space-size=64', '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  console.log(`alloc: BallSim.step(1/72) ${r.flight.toFixed(2)} B in flight, ${r.all.toFixed(2)} B over whole shots (bounces, net, rolling); predict ${(r.perPredict / 1024).toFixed(1)} KB (event objects)`);
  assert.ok(r.flight < 32, `flight step allocates ${r.flight} B`);
  assert.ok(r.all < 128, `step allocates ${r.all} B on average`);
  assert.ok(r.perPredict < 64 * 1024, `predict allocates ${r.perPredict} B`);
});
