import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  racketSdf,
  racketPart,
  sweepBall,
  resolveImpact,
  impactHaptics,
  effectiveMass,
  apparentCor,
  inverseEffectiveMass,
  racketPointVelocity,
} from '../src/racket/racketPhysics.js';
import { RACKET, HEAD_CENTER_Y, CM_Y, SWEET_SPOT_Y, COP_Y, INERTIA } from '../src/racket/racketSpec.js';
import { RacketRig, gripPoseForRacket } from '../src/racket/racketRig.js';
import { BALL, BALL_INERTIA, GRAVITY, rpm } from '../src/core/constants.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ONE = V(1, 1, 1);
const YC = HEAD_CENTER_Y;
const FR = RACKET.frame;
const H = RACKET.stringBed.halfThickness;
const R = BALL.radius;
const G = V(0, -GRAVITY, 0);
const ZERO = V(0, 0, 0);
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a.toFixed?.(4) ?? a} vs ${b} (tol ${tol})`);
const pose = (p, q = new THREE.Quaternion()) => ({ position: p.clone(), quaternion: q.clone() });
const topspinOf = (v, w) => {
  // k in w = k (up x d), d = horizontal direction of travel
  const d = V(v.x, 0, v.z).normalize();
  return w.dot(new THREE.Vector3().crossVectors(V(0, 1, 0), d));
};

// A contact on the face at racket-frame (x, y), racket at the world pose q.
function faceContact(x, y, side = 1, q = new THREE.Quaternion(), p = V()) {
  const pointLocal = V(x, y, side * H);
  const normalLocal = V(0, 0, side);
  const racketMatrix = new THREE.Matrix4().compose(p, q, ONE);
  return {
    pointLocal,
    normalLocal,
    normalWorld: normalLocal.clone().applyQuaternion(q),
    pointWorld: pointLocal.clone().applyMatrix4(racketMatrix),
    racketMatrix,
    part: 'strings',
    onBed: true,
  };
}

// ---------------------------------------------------------------- spec + SDF

test('spec: derived inertia, centre of percussion and sweet spot', () => {
  near(RACKET.inertiaCm, 0.0158, 1e-6, 'I_cm = SW - M (b - 0.1)^2');
  near(COP_Y, 0.544, 0.001, 'COP');
  near(INERTIA.z, 0.0158 + 0.00145, 1e-9);
  near(YC + RACKET.head.innerA + FR.width, RACKET.length, 1e-9, 'tip of the frame at the racket length');
  assert.ok(SWEET_SPOT_Y > YC && SWEET_SPOT_Y < RACKET.nodeY);
  near(RACKET.head.area / 0.00064516, 99, 1.5, 'head size (in^2)');
});

test('SDF: strings, frame, throat, handle', () => {
  near(racketSdf(V(0, YC, 0)), -H, 1e-9, 'hoop centre is inside the string bed');
  assert.equal(racketPart(V(0, YC, 0)), 'strings');
  near(racketSdf(V(0.05, YC + 0.08, H)), 0, 1e-9, 'string bed surface');
  near(racketSdf(V(0, YC, 0.02)), 0.02 - H, 1e-9, 'above the bed');
  near(racketSdf(V(0, RACKET.length, 0)), 0, 1e-5, 'tip of the frame');
  assert.equal(racketPart(V(0, RACKET.length + 0.005, 0)), 'frame');
  near(racketSdf(V(FR.hoopB + FR.width / 2, YC, 0)), 0, 1e-5, 'outer wall at 3 o\'clock');
  near(racketSdf(V(FR.hoopB, YC, FR.depth / 2)), 0, 1e-5, 'top of the beam');
  near(racketSdf(V(-FR.hoopB, YC, -FR.depth / 2 - 0.01)), 0.01, 1e-4, 'below the beam');
  near(racketSdf(V(RACKET.handle.radius, 0.1, 0)), 0, 1e-9, 'handle surface');
  assert.equal(racketPart(V(0, 0.1, 0.03)), 'handle');
  const arm = RACKET.throat;
  const mid = V((arm.x0 + arm.x1) / 2, (arm.y0 + arm.y1) / 2, arm.halfDepth);
  near(racketSdf(mid), 0, 1e-4, 'face of a throat arm');
  assert.equal(racketPart(V(0.03, 0.3, 0.02)), 'throat');
  assert.ok(racketSdf(V(0, 0.3, 0)) > 0.02, 'the open throat is open');
});

// ------------------------------------------------------------------- sweep

test('no tunnelling: closing speeds up to 90 m/s at 72 Hz, face-on and 60 deg oblique', () => {
  const dt = 1 / 72;
  let checked = 0;
  for (const closing of [20, 45, 70, 90]) {
    for (const angleDeg of [0, 60]) {
      for (const orient of [0, 1, 2]) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(orient * 0.9 - 0.4, orient * 1.7, orient * 0.5));
        const n = V(0, 0, 1).applyQuaternion(q); // the face the ball arrives at
        const tangent = V(1, 0.5, 0).normalize().applyQuaternion(q);
        const a = (angleDeg * Math.PI) / 180;
        // Racket head moving into the ball at 35% of the closing speed
        const Vr = n.clone().multiplyScalar(0.35 * closing);
        // Ball relative velocity: into the face, 60 deg off the normal
        const urel = n.clone().multiplyScalar(-Math.cos(a)).addScaledVector(tangent, Math.sin(a)).multiplyScalar(closing);
        const vBall = urel.clone().add(Vr);
        for (let phase = 0.05; phase < 1; phase += 0.1) {
          // ball centre reaches the bed surface + R over the head centre at t = phase dt
          const p0 = V(0.4, 1.2, 9);
          const tc = phase * dt;
          const target = V(0.01, YC + 0.02, H + R).applyQuaternion(q).add(p0).addScaledVector(Vr, tc);
          const ball = { position: target.clone().addScaledVector(vBall, -tc), velocity: vBall };
          const prev = pose(p0, q);
          const cur = pose(p0.clone().addScaledVector(Vr, dt), q);
          const c = sweepBall(ball, prev, cur, dt, ZERO);
          assert.ok(c, `missed: ${closing} m/s, ${angleDeg} deg, phase ${phase.toFixed(2)}`);
          assert.equal(c.part, 'strings');
          near(c.time, tc, 2e-5, 'contact time');
          assert.ok(Math.abs(racketSdf(c.pointLocal)) < 5e-4, 'contact point on the surface');
          assert.ok(c.normalWorld.dot(n) > 0.999, 'normal = face normal');
          near(c.ballCenter.distanceTo(c.pointWorld), R, 5e-4, 'ball touches at its surface');
          checked++;
        }
      }
    }
  }
  assert.ok(checked >= 200);
});

test('no tunnelling for a fast rotating swing (35 m/s head) against a 55 m/s ball at 72 Hz', () => {
  const dt = 1 / 72;
  const pivot = V(0.2, 1.3, 11);
  const axis = V(0, 1, 0);
  const w = 35 / (0.45 + YC); // head 35 m/s
  // At contact the racket points +x from the pivot with its face to -z
  const q0 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, -1, 0), V(1, 0, 0), V(0, 0, 1)));
  const at = (t) => {
    const qr = new THREE.Quaternion().setFromAxisAngle(axis, w * t);
    return pose(V(0.45, 0, 0).applyQuaternion(qr).add(pivot), qr.multiply(q0));
  };
  for (let phase = 0.02; phase < 1; phase += 0.07) {
    // frame spans [-phase dt, (1 - phase) dt]; head centre at t = 0 is at pivot + (0.45 + YC, 0, 0)
    const t0 = -phase * dt;
    const hit = V(0.45 + YC, 0, -(R + H)).add(pivot);
    const vBall = V(0, 0, 55);
    const ball = { position: hit.clone().addScaledVector(vBall, t0), velocity: vBall };
    const c = sweepBall(ball, at(t0), at(t0 + dt), dt, ZERO);
    assert.ok(c, `phase ${phase.toFixed(2)}`);
    assert.ok(c.part === 'strings', c.part);
    assert.ok(Math.abs(c.pointLocal.y - YC) < 0.03, `hit near the head centre (${c.pointLocal.y.toFixed(3)})`);
  }
});

test('a ball passing just outside the hoop misses; just inside the frame width it hits the frame', () => {
  const dt = 1 / 72;
  const prev = pose(V(0, 1, 10));
  const cur = pose(V(0, 1, 10).add(V(0, 0, -0.2))); // racket moving -z at 14 m/s
  const outer = FR.hoopB + FR.width / 2;
  const shoot = (x) => sweepBall({ position: V(x, 1 + YC, 9.6), velocity: V(0, 0, 40) }, prev, cur, dt, ZERO);
  assert.equal(shoot(outer + R + 0.003), null, 'clear miss');
  assert.equal(shoot(-(outer + R + 0.003)), null, 'clear miss, other side');
  const c = shoot(outer + R - 0.006);
  assert.ok(c && c.part === 'frame', 'clips the frame');
  const r = resolveImpact({ ballVelocity: V(0, 0, 40), racketPointVelocity: V(0, 0, -14), contact: c });
  assert.equal(r.quality.region, 'frame');
  // ball far from the racket: quick reject
  assert.equal(sweepBall({ position: V(5, 1, 0), velocity: V(0, 0, 10) }, prev, cur, dt, G), null);
});

test('a swing that meets the ball with the edge of the frame reports the frame', () => {
  // Racket swinging in its own plane (edge first, +X) at 20 m/s into a slow ball
  const dt = 1 / 90;
  const prev = pose(V(-0.3, 1, 10));
  const cur = pose(V(-0.3 + 20 * dt, 1, 10));
  const ball = { position: V(-0.3 + FR.hoopB + FR.width / 2 + R + 0.1, 1 + YC + 0.02, 10.003), velocity: V(-3, -1, 0) };
  const c = sweepBall(ball, prev, cur, dt, G);
  assert.ok(c, 'contact');
  assert.equal(c.part, 'frame');
  assert.ok(c.normalLocal.x > 0.9, 'rounded outer wall normal points across the head');
  const v = racketPointVelocity(prev, cur, dt, c.pointWorld);
  near(v.x, 20, 1e-6);
  const r = resolveImpact({ ballVelocity: ball.velocity.clone().addScaledVector(G, c.time), ballSpin: V(0, 0, 0), racketPointVelocity: v, contact: c });
  assert.equal(r.quality.region, 'frame');
  assert.ok(r.sting === 1);
  // Clean string hit with the same closing speed for comparison
  const s = resolveImpact({ ballVelocity: V(0, 0, -3), racketPointVelocity: V(0, 0, 20), contact: faceContact(0, YC, 1) });
  assert.ok(r.exitSpeed < s.exitSpeed && r.cor < 0.3, `frame ${r.exitSpeed.toFixed(1)} (ACOR ${r.cor.toFixed(2)}) vs strings ${s.exitSpeed.toFixed(1)} m/s`);
});

test('a ball already touching but separating is not a new contact', () => {
  const p = pose(V(0, 1, 10));
  const ball = { position: V(0, 1 + YC, 10 + R + H - 0.001), velocity: V(0, 0, 25) };
  assert.equal(sweepBall(ball, p, p, 1 / 72, G), null);
  ball.velocity.set(0, 0, -5);
  const c = sweepBall(ball, p, p, 1 / 72, G);
  assert.ok(c && c.tau === 0, 'still closing: contact at tau = 0');
});

// ----------------------------------------------------------------- impact

test('effective mass and apparent COR reproduce the reference map', () => {
  const eA = (b, x, e) => apparentCor(e, effectiveMass(x, CM_Y + b));
  near(effectiveMass(0, CM_Y + 0.195), 0.181, 0.001, 'M_e at b = 0.195');
  near(eA(0.195, 0, 0.85), 0.4, 0.006, 'string centre');
  near(eA(0.11, 0, 0.85), 0.51, 0.006, 'toward the throat');
  near(eA(0.29, 0, 0.8), 0.21, 0.006, 'near the tip');
  near(eA(0.195, 0.02, 0.85), 0.39, 0.006, '2 cm off axis');
  assert.ok(eA(0.195, 0.06, 0.85) < 0.32, '6 cm off axis ~0.3');
  // General (3D) form agrees with the face-on formula
  near(1 / inverseEffectiveMass(V(0.03, CM_Y + 0.15, 0), V(0, 0, 1)), effectiveMass(0.03, CM_Y + 0.15), 1e-12);
  // Map through resolveImpact: the "power spot" (max ACOR) lies toward the
  // throat at 0.40-0.46 m from the butt; from there it falls to the tip.
  const cor = (y) => resolveImpact({ ballVelocity: V(0, 0, -30), racketPointVelocity: ZERO, contact: faceContact(0, y) }).cor;
  let best = -1;
  let bestY = 0;
  for (let y = YC - 0.14; y < YC + 0.15; y += 0.005) {
    if (cor(y) > best) [best, bestY] = [cor(y), y];
  }
  assert.ok(bestY > 0.4 && bestY < 0.46 && best > 0.47 && best < 0.53, `power spot ${bestY.toFixed(3)} m, ACOR ${best.toFixed(3)}`);
  let last = Infinity;
  for (let y = bestY; y < YC + 0.15; y += 0.01) {
    assert.ok(cor(y) < last, 'falls toward the tip');
    last = cor(y);
  }
  assert.ok(cor(YC + 0.13) < 0.2, 'tip ~0.1-0.2');
});

test('still racket: a 30 m/s ball at the string centre rebounds at about 0.40 x 30', () => {
  const r = resolveImpact({ ballVelocity: V(0, 0, -30), racketPointVelocity: ZERO, contact: faceContact(0, YC) });
  near(r.velocity.z, 0.4 * 30, 0.6, 'rebound');
  near(r.velocity.x + r.velocity.y, 0, 1e-12);
  assert.ok(r.spin.length() < 1e-9, 'no spin from a square hit');
  assert.equal(r.separating, false);
  near(r.normalSpeed, 30, 1e-9);
});

test('serve: still ball, racket 39 m/s along the normal -> about 55 m/s', () => {
  const r = resolveImpact({ ballVelocity: ZERO, racketPointVelocity: V(0, 0, 39), contact: faceContact(0, YC) });
  near(r.exitSpeed, 55, 1.5, 'serve speed');
  assert.ok(r.velocity.z > 0);
});

test('pro forehand: ball 20 m/s in, racket 18 m/s -> about 33 m/s', () => {
  const r = resolveImpact({ ballVelocity: V(0, 0, -20), racketPointVelocity: V(0, 0, 18), contact: faceContact(0, YC) });
  near(r.exitSpeed, 33, 1.5, 'forehand');
});

// The 3D forehand: human on the near side facing -z, ball arriving toward +z.
function forehandImpact({ closeDeg = 4, brush = 9, normal = 18, ballIn = V(0, 0, 20), spinIn = V(), x = 0, y = YC } = {}) {
  // Face normal toward the ball (-z), tilted down by closeDeg (closed face)
  const c = (closeDeg * Math.PI) / 180;
  const n = V(0, -Math.sin(c), -Math.cos(c));
  const up = V(0, Math.cos(c), -Math.sin(c)); // in the face, toward the tip side... "up"
  // Racket frame: Z = -n (forehand face is -Z), Y = across (+x), X = Y x Z
  const Zr = n.clone().negate();
  const Yr = V(1, 0, 0);
  const Xr = new THREE.Vector3().crossVectors(Yr, Zr);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(Xr, Yr, Zr));
  const contact = faceContact(x, y, -1, q, V(-0.5, 1, 11));
  const racketVel = n.clone().multiplyScalar(normal).addScaledVector(up, brush); // into the ball, plus the brush
  return resolveImpact({ ballVelocity: ballIn, ballSpin: spinIn, racketPointVelocity: racketVel, contact });
}

test('topspin forehand: a rising 9-10 m/s brush on a slightly closed face gives ~2000 rpm topspin', () => {
  const r = forehandImpact();
  assert.ok(r.velocity.z < -25, `heads back over the net at ${r.exitSpeed.toFixed(1)} m/s`);
  const k = topspinOf(r.velocity, r.spin);
  const spinRpm = rpm(k);
  assert.ok(spinRpm > 1800 && spinRpm < 2400, `topspin ${spinRpm.toFixed(0)} rpm`);
  assert.ok(Math.abs(r.spin.y) < 1e-9 && Math.abs(r.spin.z) < 1e-9, 'pure topspin axis (along -x)');
  assert.ok(r.spin.x < 0, 'omega || up x d = -x for a ball heading -z');
  assert.equal(r.slid, false, 'the ball grips the strings');
  // more brush -> more spin (about 3000 rpm at 14 m/s)
  const r2 = forehandImpact({ brush: 13 });
  assert.ok(rpm(topspinOf(r2.velocity, r2.spin)) > 2600);
});

test('slice: a falling brush on an open face gives backspin', () => {
  const r = forehandImpact({ closeDeg: -12, brush: -8, normal: 14 });
  const k = rpm(topspinOf(r.velocity, r.spin));
  assert.ok(k < -1000 && k > -2600, `backspin ${k.toFixed(0)} rpm`);
  assert.ok(r.velocity.y > 0 && r.velocity.z < 0, 'floats up and away');
});

test('incoming heavy topspin changes the outgoing spin by a plausible amount', () => {
  const k0 = topspinOf(forehandImpact().velocity, forehandImpact().spin);
  const incoming = 300; // rad/s (2865 rpm) of topspin on a ball travelling +z: omega = +300 x
  const r = forehandImpact({ spinIn: V(incoming, 0, 0) });
  const k1 = topspinOf(r.velocity, r.spin);
  const change = Math.abs(k1 - k0) / incoming;
  // The strings must first reverse the arriving spin: less topspin comes out
  assert.ok(k1 < k0 && k1 > 0, `${rpm(k0).toFixed(0)} -> ${rpm(k1).toFixed(0)} rpm`);
  assert.ok(change > 0.1 && change < 0.35, `change = ${(change * 100).toFixed(0)}% of the incoming spin`);
  // Incoming backspin (a slice) is easier to roll over: more topspin out
  const rb = forehandImpact({ spinIn: V(-incoming, 0, 0) });
  assert.ok(topspinOf(rb.velocity, rb.spin) > k0);
});

test('off-centre hits are slower than centre hits, and the tip is slower still', () => {
  const exit = (x, y) => forehandImpact({ x, y, brush: 0, closeDeg: 0 }).exitSpeed;
  const centre = exit(0, YC);
  const off = exit(0.05, YC);
  const tip = exit(0, YC + 0.12);
  assert.ok(centre > off + 2 && off > tip, `centre ${centre.toFixed(1)}, 5 cm off ${off.toFixed(1)}, tip ${tip.toFixed(1)} m/s`);
  const r = forehandImpact({ x: 0, y: SWEET_SPOT_Y });
  assert.equal(r.quality.region, 'sweet');
  assert.ok(r.sting < 0.1);
  const t = forehandImpact({ x: 0.06, y: YC + 0.1 });
  assert.equal(t.quality.region, 'strings');
  assert.ok(t.sting > 0.4);
});

test('energy: in the racket frame the ball never gains energy (two-body bound)', () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const m = BALL.mass;
  for (let i = 0; i < 400; i++) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3));
    const x = rnd() * 0.1;
    const y = YC + rnd() * 0.12;
    const side = rnd() > 0 ? 1 : -1;
    const contact = faceContact(x, y, side, q);
    const ballVelocity = V(rnd(), rnd(), rnd()).multiplyScalar(40);
    const racketPointVelocity = V(rnd(), rnd(), rnd()).multiplyScalar(35);
    const ballSpin = V(rnd(), rnd(), rnd()).multiplyScalar(400);
    const r = resolveImpact({ ballVelocity, ballSpin, racketPointVelocity, contact });
    if (r.separating) {
      assert.ok(r.velocity.equals(ballVelocity) && r.spin.equals(ballSpin), 'separating: inputs unchanged');
      continue;
    }
    const ke = (v, w) => 0.5 * m * v.clone().sub(racketPointVelocity).lengthSq() + 0.5 * BALL_INERTIA * w.lengthSq();
    assert.ok(ke(r.velocity, r.spin) <= ke(ballVelocity, ballSpin) * (1 + 1e-9), 'no energy from nowhere');
    // normal rebound bounded by the clamped-head COR (it can be negative
    // near the tip: the light end of the racket recoils faster than the ball)
    const n = contact.normalWorld;
    const un0 = ballVelocity.clone().sub(racketPointVelocity).dot(n);
    const un1 = r.velocity.clone().sub(racketPointVelocity).dot(n);
    assert.ok(un1 <= -RACKET.corString * un0 + 1e-9 && un1 > un0);
    // ball speed bounded by a rigid, infinitely heavy, perfectly elastic racket
    assert.ok(r.exitSpeed <= ballVelocity.length() + 2 * racketPointVelocity.length() + R * ballSpin.length() + 1e-9);
  }
});

test('frame hit: slow, nearly spinless, harsh; separating input is returned unchanged; deterministic', () => {
  const pointLocal = V(FR.hoopB + FR.width / 2, YC, 0);
  const normalLocal = V(1, 0, 0);
  const contact = { pointLocal, normalLocal, normalWorld: normalLocal.clone(), pointWorld: pointLocal.clone(), racketMatrix: new THREE.Matrix4(), part: 'frame', onBed: false };
  const args = { ballVelocity: V(-20, 0, 3), ballSpin: V(0, 200, 0), racketPointVelocity: V(15, 3, 0), contact };
  const r = resolveImpact(args);
  assert.equal(r.quality.region, 'frame');
  assert.ok(r.cor < 0.3, `frame apparent COR ${r.cor.toFixed(2)}`);
  assert.ok(r.spin.length() < 0.4 * 200, 'most spin lost');
  const h = impactHaptics(r);
  assert.ok(h.intensity > 0.7 && h.duration > 100);
  // determinism
  assert.deepEqual(resolveImpact(args), r);
  // separating
  const s = resolveImpact({ ...args, ballVelocity: V(30, 0, 0) });
  assert.equal(s.separating, true);
  assert.ok(s.velocity.equals(V(30, 0, 0)) && s.spin.equals(V(0, 200, 0)));
  assert.deepEqual(impactHaptics(s), { intensity: 0, duration: 0, pulses: [] });
});

test('swingScale scales the racket speed', () => {
  // (20 m/s, was 30: exact proportion holds where the string bed's bounce does not depend on the speed, RACKET.corStringFade)
  const a = resolveImpact({ ballVelocity: ZERO, racketPointVelocity: V(0, 0, 20), contact: faceContact(0, YC) });
  const b = resolveImpact({ ballVelocity: ZERO, racketPointVelocity: V(0, 0, 20), contact: faceContact(0, YC), swingScale: 0.8 });
  near(b.exitSpeed / a.exitSpeed, 0.8, 1e-9);
});

test('haptics: sweet spot = short crisp tap that follows speed; off-centre buzzes longer', () => {
  const sweetSoft = impactHaptics(forehandImpact({ y: SWEET_SPOT_Y, normal: 8 }));
  const sweetHard = impactHaptics(forehandImpact({ y: SWEET_SPOT_Y, normal: 25 }));
  const off = impactHaptics(forehandImpact({ x: 0.07, y: YC + 0.09, normal: 25 }));
  assert.ok(sweetHard.intensity > sweetSoft.intensity, 'stronger with speed');
  // (round 8) a firm 35-50 ms tap Touch Plus can show, then the string bed's 25 ms tail at ~0.15
  assert.ok(sweetHard.pulses[2] >= 35 && sweetHard.pulses[2] <= 50 && sweetHard.pulses[5] === 25 && sweetHard.pulses[4] < 0.2, `crisp (${sweetHard.pulses[2]} ms + a ${sweetHard.pulses[5]} ms tail)`);
  assert.ok(off.pulses[5] > sweetHard.pulses[5] + 20 && off.pulses[4] >= 0.35, `off-centre buzz (${off.pulses[5]} ms at ${off.pulses[4].toFixed(2)})`);
});

// -------------------------------------------------------------- end to end

test('end to end: a scripted forehand at 90 Hz hits one clean topspin drive back over the net', () => {
  const hz = 90;
  const dt = 1 / hz;
  // Forehand arc (right-hander facing -z): rigid rotation about a tilted
  // axis through the shoulder, peak 22 rad/s at contact (t = 0).
  const shoulder = V(0.2, 1.35, 11.2);
  const axis = V(0, 1, 0.42).normalize();
  const q0 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, -1, 0), V(1, 0, 0), V(0, 0, 1)));
  const butt0 = shoulder.clone().add(V(0.45, -0.3, 0));
  const w = 22;
  const T = 0.16;
  const theta = (t) => w * (t - (t * t * t) / (3 * T * T));
  const racketAt = (t) => {
    const qr = new THREE.Quaternion().setFromAxisAngle(axis, theta(Math.max(-T, Math.min(T, t))));
    return new THREE.Matrix4().compose(butt0.clone().sub(shoulder).applyQuaternion(qr).add(shoulder), qr.multiply(q0.clone()), ONE);
  };
  const headAt0 = V(0, SWEET_SPOT_Y, -(R + H)).applyMatrix4(racketAt(0));
  // Ball: from the far side, arriving at the sweet spot at t = 0 (gravity only)
  const flight = 0.9;
  const vIn = V(0, 0, 20);
  const vAt0 = vIn.clone().add(V(0, -1.5, 0));
  const start = headAt0.clone().addScaledVector(vAt0, -flight).addScaledVector(G, 0.5 * flight * flight);
  const ball = { position: start, velocity: vAt0.clone().addScaledVector(G, -flight) };
  let spin = V(0, 0, 0);
  const rig = new RacketRig({ hand: 'right' });
  let hits = 0;
  let result = null;
  let cooldown = 0;
  for (let t = -flight; t < 0.3; t += dt) {
    rig.update(gripPoseForRacket(racketAt(t + dt), 'right'), dt); // pose at the END of this frame
    let remaining = dt;
    cooldown -= dt;
    if (cooldown <= 0 && rig.valid) {
      const c = sweepBall(ball, rig.prevPose, rig.pose, dt, G);
      if (c) {
        const vNow = ball.velocity.clone().addScaledVector(G, c.time);
        const r = resolveImpact({ ballVelocity: vNow, ballSpin: spin, racketPointVelocity: rig.pointVelocity(c.pointWorld), contact: c });
        if (!r.separating) {
          hits++;
          result = r;
          ball.position.copy(c.ballCenter);
          ball.velocity.copy(r.velocity);
          spin = r.spin;
          remaining = dt - c.time;
          cooldown = 0.1;
        }
      }
    }
    ball.position.addScaledVector(ball.velocity, remaining).addScaledVector(G, 0.5 * remaining * remaining);
    ball.velocity.addScaledVector(G, remaining);
  }
  assert.equal(hits, 1, 'exactly one hit');
  assert.ok(['sweet', 'strings'].includes(result.quality.region), result.quality.region);
  const v = result.velocity;
  const launchDeg = (Math.atan2(v.y, Math.hypot(v.x, v.z)) * 180) / Math.PI;
  assert.ok(result.exitSpeed > 27 && result.exitSpeed < 40, `exit ${result.exitSpeed.toFixed(1)} m/s`);
  assert.ok(v.z < 0 && Math.abs(v.x) < 0.25 * Math.abs(v.z), 'back toward the far court');
  assert.ok(launchDeg > -3 && launchDeg < 20, `launch ${launchDeg.toFixed(1)} deg`);
  const k = rpm(topspinOf(v, result.spin));
  assert.ok(k > 800 && k < 3500, `topspin ${k.toFixed(0)} rpm`);
  assert.ok(ball.position.z < 11.2 - 3, 'ball on its way');
});
