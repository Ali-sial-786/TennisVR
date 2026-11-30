import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ServeToss, assistToss, TOSS } from '../src/player/serveToss.js';
import { BALL_OFFSET } from '../src/player/hands.js';
import { GRAVITY } from '../src/core/constants.js';

const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} expected ${b}, got ${a}`);
const RATES = [72, 90, 120];
const palmUpLeft = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2); // left palm (+X) -> up
const START = new THREE.Vector3(-0.25, 1.1, 11.6);

// Drive `toss` with a hand path p(t) for `seconds`; buttons(t) gives trigger/squeeze.
function drive(toss, rate, seconds, path, buttons = () => ({ trigger: 0, squeeze: 0 }), opts = {}) {
  const dt = 1 / rate;
  const pose = { position: new THREE.Vector3(), quaternion: palmUpLeft.clone() };
  const n = Math.round(seconds * rate);
  // the ball arrives in an open hand (a hold from before the ball arrived
  // does not toss: see the guard test below)
  path(0, pose.position);
  toss.update(dt, pose, { trigger: 0, squeeze: 0 }, opts);
  for (let i = 1; i <= n; i++) {
    const t = i * dt;
    path(t, pose.position);
    const ev = toss.update(dt, pose, buttons(t), opts);
    if (ev) return { ev, t };
  }
  return null;
}

test('ball sits on the off hand while armed', () => {
  const toss = new ServeToss({ hand: 'left' });
  assert.equal(toss.ballPosition(), null);
  toss.arm();
  assert.ok(toss.armed && toss.holding);
  const pose = { position: START.clone(), quaternion: palmUpLeft.clone() };
  toss.update(1 / 72, pose, { trigger: 0, squeeze: 0 });
  const b = toss.ballPosition(new THREE.Vector3());
  const want = BALL_OFFSET.left.clone().applyQuaternion(palmUpLeft).add(START);
  assert.ok(b.distanceTo(want) < 1e-12);
  assert.ok(b.y > START.y + 0.03, 'palm up: ball above the grip');
  toss.update(1 / 72, null, null); // tracking lost: ball stays
  assert.ok(toss.ballPosition(new THREE.Vector3()).distanceTo(want) < 1e-12);
});

test('grab-release: velocity is the hand velocity at 72/90/120 Hz', () => {
  const v = new THREE.Vector3(0.15, 3.2, -0.25);
  for (const rate of RATES) {
    const toss = new ServeToss({ hand: 'left' });
    toss.arm();
    const res = drive(toss, rate, 1, (t, out) => out.copy(START).addScaledVector(v, Math.max(0, t - 0.1)),
      (t) => ({ trigger: t < 0.4 ? 1 : 0, squeeze: 0 }));
    assert.ok(res, `released at ${rate} Hz`);
    close(res.t, Math.ceil(0.4 * rate) / rate, 1e-9, 'on the trigger release frame');
    assert.ok(res.ev.velocity.distanceTo(v) < 1e-6, `${rate} Hz: ${res.ev.velocity.toArray()}`);
    assert.equal(res.ev.drop, false);
    assert.equal(res.ev.type, 'toss');
    assert.equal(toss.holding, false);
    assert.equal(toss.update(1 / rate, { position: START, quaternion: palmUpLeft }, { trigger: 0 }), null, 'no second release');
  }
});

test('grab-release while accelerating: smoothed estimate lags only slightly', () => {
  for (const rate of RATES) {
    const toss = new ServeToss();
    toss.arm();
    const a = 14; // m/s^2 upward from t = 0
    const tr = 0.3;
    const res = drive(toss, rate, 1, (t, out) => out.copy(START).setY(START.y + 0.5 * a * t * t), (t) => ({ trigger: 0, squeeze: t < tr ? 0.9 : 0.1 }));
    const tRel = res.t;
    // LS over the trailing ~75 ms estimates the velocity at the window centre
    assert.ok(res.ev.velocity.y < a * tRel && res.ev.velocity.y > a * (tRel - 0.06), `${rate} Hz: ${res.ev.velocity.y}`);
  }
});

test('hands-free lift: released near the peak hand speed, ball above the hand', () => {
  const T = 0.36;
  const vPeak = 3.6;
  // smooth lift: v(t) = vPeak sin(pi t / T) for 0 <= t <= T, then still
  const y = (t) => {
    const tt = Math.min(Math.max(t, 0), T);
    return (vPeak * T / Math.PI) * (1 - Math.cos((Math.PI * tt) / T));
  };
  for (const rate of RATES) {
    const toss = new ServeToss();
    toss.arm();
    const res = drive(toss, rate, 1.5, (t, out) => out.set(START.x, START.y + y(t - 0.2), START.z - 0.05 * y(t - 0.2)));
    assert.ok(res, `released at ${rate} Hz`);
    const ev = res.ev;
    assert.ok(res.t > 0.2 + T / 2 && res.t < 0.2 + T, `release during the deceleration (${res.t})`);
    // Physics: an open palm lets go when the hand brakes harder than g,
    // i.e. a(t) = vPeak w cos(w t) = -g. The apex follows from that state.
    const w = Math.PI / T;
    const tSep = Math.acos(-GRAVITY / (vPeak * w)) / w;
    const vSep = vPeak * Math.sin(w * tSep);
    const trueApex = START.y + BALL_OFFSET.left.clone().applyQuaternion(palmUpLeft).y + y(tSep) + (vSep * vSep) / (2 * GRAVITY);
    const apex = ev.position.y + (ev.velocity.y * ev.velocity.y) / (2 * GRAVITY);
    assert.ok(Math.abs(apex - trueApex) < 0.05, `${rate} Hz apex ${apex.toFixed(3)} vs ${trueApex.toFixed(3)}`);
    assert.ok(ev.velocity.y > 0.4 * vPeak && ev.velocity.y < vPeak, `${rate} Hz vy ${ev.velocity.y}`);
    assert.ok(ev.velocity.z < 0, 'keeps the forward lean of the hand');
    const hand = new THREE.Vector3(START.x, START.y + y(res.t - 0.2), START.z).add(BALL_OFFSET.left.clone().applyQuaternion(palmUpLeft));
    assert.ok(Math.abs(ev.position.y - hand.y) < 0.06, `ball close to the hand at release (${ev.position.y - hand.y})`);
    assert.equal(ev.drop, false);
    assert.equal(ev.assisted, false);
  }
});

test('hands-free ignores slow hand movement and anything while a button is held', () => {
  const slow = new ServeToss();
  slow.arm();
  const lift = (t, out) => out.copy(START).setY(START.y + 0.4 * Math.sin(Math.min(t, 1) * Math.PI / 2));
  assert.equal(drive(slow, 90, 2, lift), null, '0.6 m/s lift is not a toss');
  const held = new ServeToss();
  held.arm();
  const fast = (t, out) => out.copy(START).setY(START.y + (3 * 0.3 / Math.PI) * (1 - Math.cos(Math.PI * Math.min(t, 0.3) / 0.3)));
  assert.equal(drive(held, 90, 1, fast, () => ({ trigger: 1, squeeze: 0 })), null, 'held trigger: waits for release');
  assert.ok(held.holding);
});

test('assist: crooked, weak and huge tosses become playable', () => {
  const head = new THREE.Vector3(0, 1.7, 11.5);
  const forward = new THREE.Vector3(0, 0, -1);
  const pos = new THREE.Vector3(-0.2, 1.5, 11.5);
  const vyMin = Math.sqrt(2 * GRAVITY * TOSS.minRise);
  const vyMax = Math.sqrt(2 * GRAVITY * TOSS.maxRise);
  const tilt = (v) => THREE.MathUtils.radToDeg(Math.atan2(Math.hypot(v.x, v.z), v.y));
  for (const raw of [new THREE.Vector3(1.4, 3.2, 1.1), new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(-0.3, 9.5, -2), new THREE.Vector3(0, 5, 0.6)]) {
    const v = assistToss(pos, raw, { headWorld: head, forwardDir: forward });
    assert.ok(tilt(v) <= TOSS.maxTiltDeg + 1e-9, `tilt ${tilt(v)}`);
    assert.ok(v.y >= vyMin - 1e-9 && v.y <= vyMax + 1e-9, `vy ${v.y}`);
    const rise = (v.y * v.y) / (2 * GRAVITY);
    assert.ok(rise >= 0.9 - 1e-9 && rise <= 1.8 + 1e-9);
    assert.ok(v.z < 0, 'leans into the court');
  }
  // a good toss barely changes
  const good = assistToss(pos, new THREE.Vector3(0.05, 5.4, -0.35), { headWorld: head, forwardDir: forward });
  assert.ok(good.distanceTo(new THREE.Vector3(0.05, 5.4, -0.35)) < 0.4, `good toss ${good.toArray()}`);

  // through ServeToss: assist on vs off
  const run = (assist) => {
    const toss = new ServeToss();
    toss.arm();
    const v = new THREE.Vector3(1.2, 2.0, 0.9);
    return drive(toss, 90, 1, (t, out) => out.copy(START).addScaledVector(v, t), (t) => ({ trigger: t < 0.2 ? 1 : 0 }),
      { assist, headWorld: head, forwardDir: forward }).ev;
  };
  const off = run(false);
  assert.ok(off.velocity.distanceTo(new THREE.Vector3(1.2, 2.0, 0.9)) < 1e-6, 'assist off: raw');
  const on = run(true);
  assert.ok(on.assisted && tilt(on.velocity) <= 8 + 1e-9 && on.velocity.y >= vyMin - 1e-9);
  assert.ok(on.raw.distanceTo(off.velocity) < 1e-9, 'raw velocity reported');
});

test('drop: releasing a still hand lets go of the ball unassisted', () => {
  const toss = new ServeToss();
  toss.arm();
  const res = drive(toss, 72, 1, (t, out) => out.copy(START), (t) => ({ trigger: 0, squeeze: t < 0.3 ? 1 : 0 }), { assist: true });
  assert.ok(res);
  assert.equal(res.ev.drop, true);
  assert.equal(res.ev.assisted, false);
  assert.ok(res.ev.velocity.length() < 1e-9);
  assert.equal(toss.holding, false);
  assert.equal(toss.ballPosition(), null);
  toss.arm();
  assert.ok(toss.holding, 're-armed for a retry');
});

test('a tracking jump does not become a rocket toss', () => {
  const toss = new ServeToss();
  toss.arm();
  const res = drive(toss, 90, 1, (t, out) => out.copy(START).setY(START.y + (t > 0.3 ? 0.8 : 0)), (t) => ({ trigger: t < 0.32 ? 1 : 0 }));
  assert.ok(res.ev.velocity.length() < 1e-6, `${res.ev.velocity.toArray()}`);
});
