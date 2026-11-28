import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { collideNet, cordAxisHeight, NET_TUNING } from '../src/physics/net.js';
import { BallSim } from '../src/physics/ballSim.js';
import { spinVector } from '../src/physics/flight.js';
import { BALL, BALL_INERTIA, NET, SURFACES, netHeightAt, radPerSec } from '../src/core/constants.js';

const R = BALL.radius;
const D = R + NET_TUNING.cordRadius;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Fly a ball until it settles; returns events and where it ended up.
function run(position, velocity, spin = V(0, 0, 0), dt = 1 / 72, maxTime = 12) {
  const sim = new BallSim({ surface: SURFACES.hard });
  sim.launch(position, velocity, spin);
  const events = [];
  for (let t = 0; t < maxTime && sim.active; t += dt) sim.step(dt, events);
  const firstBounce = events.find((e) => e.type === 'bounce') ?? null;
  const net = events.filter((e) => e.type === 'net');
  return { sim, events, firstBounce, net, end: sim.state.position.clone() };
}
// Did a ball that came from the near side (z > 0) get over the net?
const wentOver = (r) => {
  const firstGround = r.events.find((e) => e.type === 'bounce' || e.type === 'wall' || e.type === 'rest');
  return firstGround ? firstGround.position.z < 0 : r.end.z < 0;
};

test('ball into the mesh is killed and drops on the hitter\'s side within ~1 m', () => {
  for (const [p, v] of [
    [V(0.5, 1.0, 6), V(0, 0, -25)], // rally drive into the net
    [V(1, 2.75, 11.9), V(-0.05, -6.8, -45)], // serve into the net
    [V(-3, 0.6, 5), V(0.5, 1.5, -15)], // slow, rising slightly
  ]) {
    const r = run(p, v);
    assert.equal(r.net[0]?.kind, 'mesh');
    assert.ok(r.firstBounce, 'it lands');
    assert.ok(r.firstBounce.position.z > 0 && r.firstBounce.position.z < 1.0, `lands at z = ${r.firstBounce.position.z}`);
    assert.ok(r.sim.resting && r.end.z > 0, 'rests on the hitter\'s side');
    // spin killed, pace gone
    assert.ok(r.net[0].velocity.length() < 0.25 * r.net[0].velocityIn.length());
  }
});

test('a ball 1 mm above the cord is untouched (centre, sloped part, flat part)', () => {
  for (const x of [0, -1.7, 2.5, 5.5, -6.2]) {
    const y = netHeightAt(x) + R + 0.001;
    const prev = V(x, y, 0.07);
    const s = { position: V(x, y, -0.07), velocity: V(0, 0, -30), spin: V(-300, 0, 0) };
    assert.equal(collideNet(prev, s), null, `x = ${x}`);
    assert.deepEqual(s.velocity.toArray(), [0, 0, -30]);
    // and 1 mm lower it does touch
    const s2 = { position: V(x, y - 0.002, -0.07), velocity: V(0, 0, -30), spin: V(-300, 0, 0) };
    assert.equal(collideNet(V(x, y - 0.002, 0.07), s2)?.kind, 'tape', `touch at x = ${x}`);
  }
  // a descending ball passing 1 mm from the cord surface (closest approach
  // beyond the net plane) is untouched too
  const dir = V(0, -Math.sin(0.3), -Math.cos(0.3));
  const n = V(0, Math.cos(0.3), -Math.sin(0.3)); // perpendicular to the path, upward
  const axis = V(0, cordAxisHeight(0), 0);
  const closest = axis.clone().addScaledVector(n, D + 0.001);
  const s = { position: closest.clone().addScaledVector(dir, 0.07), velocity: dir.clone().multiplyScalar(25), spin: V(0, 0, 0) };
  assert.equal(collideNet(closest.clone().addScaledVector(dir, -0.07), s), null);
});

test('a ball flying just over the net in the simulator is not affected', () => {
  // horizontal pass whose bottom clears the tape by ~1 mm at the net plane
  const speed = 30;
  const z0 = 0.6;
  const t = z0 / speed;
  const vel = V(0, 0, -speed);
  const y = netHeightAt(0) + R + 0.0015 + 0.5 * 9.81 * t * t; // gravity drop over 0.6 m
  const r = run(V(0, y, z0), vel, V(0, 0, 0), 1 / 90, 2);
  assert.equal(r.net.length, 0);
  assert.ok(r.firstBounce.position.z < -5);
});

test('net cord: topspin climbs over more often than backspin across contact heights', () => {
  let over = { top: 0, back: 0 };
  let touched = 0;
  for (const speed of [15, 25, 35]) {
    for (let off = -0.045; off <= 0.045; off += 0.001) {
      for (const [k, top] of [['top', 3000], ['back', -3000]]) {
        const t = 0.3 / speed;
        const vel = V(0, 0, -speed);
        const r = run(V(0.3, cordAxisHeight(0.3) + off + 0.5 * 9.81 * t * t, 0.3), vel, spinVector(vel, radPerSec(top), 0, V()), 1 / 72, 6);
        if (r.net.length === 0) continue;
        if (k === 'top') touched++;
        if (wentOver(r)) over[k]++;
      }
    }
  }
  assert.ok(touched > 200, `touched ${touched}`);
  assert.ok(over.top > over.back, JSON.stringify(over));
  assert.ok(over.back > 0, 'backspin still gets over on a thin clip');
});

test('net cord outcomes follow the geometry: thin clip carries on, square hit dies', () => {
  const speed = 25;
  const t = 0.3 / speed;
  const shoot = (off) => run(V(0, cordAxisHeight(0) + off + 0.5 * 9.81 * t * t, 0.3), V(0, 0, -speed), V(0, 0, 0), 1 / 72, 6);
  // thin clip (centre 4.2 cm above the axis): over, keeps most of its pace
  const thin = shoot(0.042);
  assert.equal(thin.net[0].kind, 'tape');
  assert.ok(wentOver(thin));
  assert.ok(thin.net[0].velocity.length() > 0.6 * speed, `kept ${thin.net[0].velocity.length()}`);
  // square hit on the band (centre at the axis height): dead, drops close
  const square = shoot(0);
  assert.equal(square.net[0].kind, 'tape');
  assert.ok(!wentOver(square));
  assert.ok(square.firstBounce.position.z < 1.2, `dropped at ${square.firstBounce.position.z}`);
});

test('no tunnelling at 70 m/s through the mesh or the cord', () => {
  // mesh, game-loop stepping
  let r = run(V(0, 0.6, 3), V(0, 0, -70), V(0, 0, 0), 1 / 72, 5);
  assert.equal(r.net[0]?.kind, 'mesh');
  assert.ok(r.end.z > 0);
  // cord, straight at the axis
  r = run(V(-2, cordAxisHeight(-2) + 0.005, 2), V(0, 0.0, -70), V(0, 0, 0), 1 / 72, 5);
  assert.equal(r.net[0]?.kind, 'tape');
  assert.ok(r.end.z > 0);
  // a single 14 cm sub-step segment that jumps the whole net thickness
  const y = cordAxisHeight(0.5);
  const s = { position: V(0.5, y, -0.07), velocity: V(0, 0, -70), spin: V(0, 0, 0) };
  const hit = collideNet(V(0.5, y, 0.07), s);
  assert.equal(hit?.kind, 'tape');
  assert.ok(s.position.z > 0 && s.velocity.z > 0, 'pushed back to the near side, moving back');
});

test('posts: a ball into the post rebounds; one just outside passes', () => {
  const px = NET.postX;
  let r = run(V(px, 0.6, 3), V(0, 0, -20), V(0, 0, 0), 1 / 72, 4);
  assert.equal(r.net[0]?.kind, 'post');
  const after = r.net[0].velocity;
  assert.ok(after.z > 5 && after.z < 12, `rebound ${after.z}`);
  // the top of the post is round
  const tt = 0.3 / 10;
  r = run(V(px, NET.postHeight + 0.025 + 0.5 * 9.81 * tt * tt, 0.3), V(0, 0, -10), V(0, 0, 0), 1 / 72, 4);
  assert.equal(r.net[0]?.kind, 'post');
  assert.ok(r.net[0].velocity.y > 0, 'bounces up off the post top');
  // just outside the post
  const x = px + NET.postRadius + R + 0.002;
  r = run(V(x, 0.6, 3), V(0, 0, -20), V(0, 0, 0), 1 / 72, 4);
  assert.equal(r.net.length, 0);
  assert.ok(r.firstBounce.position.z < 0, 'passed');
  // beyond the post there is no net or cord at all
  r = run(V(px + 0.5, 0.5, 3), V(0, 0, -20), V(0, 0, 0), 1 / 72, 4);
  assert.equal(r.net.length, 0);
});

test('net contacts never add energy (randomised)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const energy = (s) => 0.5 * BALL.mass * s.velocity.lengthSq() + 0.5 * BALL_INERTIA * s.spin.lengthSq();
  let hits = 0;
  for (let i = 0; i < 3000; i++) {
    const x = (rnd() * 2 - 1) * (NET.postX + 0.05);
    const yTop = netHeightAt(x);
    const y = yTop - 0.3 + rnd() * 0.4;
    const speed = 3 + rnd() * 60;
    const dir = V(rnd() - 0.5, (rnd() - 0.5) * 0.6, -1).normalize();
    const prev = V(x, y, 0.06);
    const step = speed * 0.002;
    const s = { position: prev.clone().addScaledVector(dir, step), velocity: dir.clone().multiplyScalar(speed), spin: V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1200) };
    const e0 = energy(s);
    if (collideNet(prev, s)) {
      hits++;
      assert.ok(energy(s) <= e0 * (1 + 1e-12), `energy up at x=${x} y=${y}`);
    }
  }
  assert.ok(hits > 500, `hits ${hits}`);
});
