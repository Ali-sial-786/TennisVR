import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { RacketRig, mountMatrix, gripPoseForRacket, forehandSign } from '../src/racket/racketRig.js';
import { RACKET, HEAD_CENTER_Y } from '../src/racket/racketSpec.js';

const ONE = new THREE.Vector3(1, 1, 1);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const HEAD = V(0, HEAD_CENTER_Y, 0);
const axisOf = (m, i) => new THREE.Vector3().setFromMatrixColumn(m, i);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (tol ${tol})`);

// Racket at forehand contact for a right-hander facing -z: handle pointing
// to the right (+x), forehand (palm, -Z) face toward the net (-z).
function forehandBasis(hand = 'right') {
  const s = hand === 'left' ? -1 : 1;
  const x = V(0, -1, 0);
  const y = V(s, 0, 0);
  const z = new THREE.Vector3().crossVectors(x, y);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

// A forehand arc: rigid rotation about a tilted axis through the shoulder,
// angular speed omega(t) = w (1 - (t/T)^2), peak at contact (t = 0).
function makeSwing({ w = 28, T = 0.15, hand = 'right', constant = false } = {}) {
  const s = hand === 'left' ? -1 : 1;
  const shoulder = V(0.2 * s, 1.35, 11);
  const axis = V(0, s, 0.45 * s).normalize(); // low-to-high, forward (-z)
  const q0 = forehandBasis(hand);
  const butt0 = shoulder.clone().add(V(0.45 * s, -0.25, -0.15));
  const theta = (t) => (constant ? w * t : w * (t - (t * t * t) / (3 * T * T)));
  const omegaAt = (t) => (constant ? w : w * (1 - (t / T) ** 2));
  const racketAt = (t) => {
    const qr = new THREE.Quaternion().setFromAxisAngle(axis, theta(t));
    const q = qr.clone().multiply(q0);
    const p = butt0.clone().sub(shoulder).applyQuaternion(qr).add(shoulder);
    return new THREE.Matrix4().compose(p, q, ONE);
  };
  const headAt = (t) => HEAD.clone().applyMatrix4(racketAt(t));
  const headVelocity = (t) => {
    const w3 = axis.clone().multiplyScalar(omegaAt(t));
    return new THREE.Vector3().crossVectors(w3, headAt(t).sub(shoulder));
  };
  return { racketAt, headAt, headVelocity, omegaAt, axis, shoulder };
}

test('nominal mount: handle along grip -Z, palm 10 cm up the handle, strings in the palm plane', () => {
  for (const hand of ['right', 'left']) {
    const m = mountMatrix(hand);
    near(m.determinant(), 1, 1e-9, 'proper rotation');
    assert.ok(axisOf(m, 1).distanceTo(V(0, 0, -1)) < 1e-9, 'racket +Y = grip -Z');
    assert.ok(axisOf(m, 2).distanceTo(V(1, 0, 0)) < 1e-9, 'racket +Z (string normal) = grip +X');
    assert.ok(axisOf(m, 0).distanceTo(V(0, -1, 0)) < 1e-9, 'racket +X = -grip Y');
    // the racket point 0.10 m up the handle sits at the grip origin (palm)
    assert.ok(V(0, RACKET.gripOriginY, 0).applyMatrix4(m).length() < 1e-9);
    // the butt is toward the pinky (+Z grip), the head toward the thumb (-Z)
    assert.ok(V(0, 0, 0).applyMatrix4(m).z > 0.099);
    assert.ok(HEAD.clone().applyMatrix4(m).z < -0.4);
  }
  assert.equal(forehandSign('right'), -1, 'right forehand face = palm side = racket -Z');
  assert.equal(forehandSign('left'), 1);
});

test('trims: offset slides the racket, pitch tilts the head in the string plane, roll turns the face', () => {
  const off = mountMatrix('right', { offsetMm: 20 });
  assert.ok(V(0, RACKET.gripOriginY - 0.02, 0).applyMatrix4(off).length() < 1e-9, '+20 mm: hand 2 cm nearer the butt');

  const p = mountMatrix('right', { pitchDeg: 10 });
  const y = axisOf(p, 1);
  near(y.y, Math.sin((10 * Math.PI) / 180), 1e-9, 'head tilts toward the wrist (+grip Y)');
  assert.ok(axisOf(p, 2).distanceTo(V(1, 0, 0)) < 1e-9, 'pitch keeps the strings in the palm plane');
  assert.ok(V(0, RACKET.gripOriginY, 0).applyMatrix4(p).length() < 1e-9, 'pitch pivots at the palm');

  // Roll: + closes the forehand face, for both hands. Put the nominal racket
  // in a forehand pose, keep that grip pose, then add roll.
  for (const hand of ['right', 'left']) {
    const racket = new THREE.Matrix4().compose(V(0.6, 1, 10.5), forehandBasis(hand), ONE);
    const grip = gripPoseForRacket(racket, hand);
    const rig = new RacketRig({ hand, filter: false, trims: { rollDeg: 12 } });
    rig.update(grip, 1 / 72);
    const face = axisOf(rig.pose.matrix, 2).multiplyScalar(forehandSign(hand));
    assert.ok(face.z < -0.9, `${hand}: forehand face still toward the net`);
    near(face.y, -Math.sin((12 * Math.PI) / 180), 1e-6, `${hand}: face closed (tilted down)`);
    assert.ok(rig.pose.position.distanceTo(new THREE.Vector3().setFromMatrixPosition(racket)) < 1e-6, 'roll turns about the handle axis');
  }
});

test('gripPoseForRacket round-trips through the rig, both hands, with trims', () => {
  const trims = { rollDeg: -8, pitchDeg: 14, offsetMm: -15 };
  for (const hand of ['right', 'left']) {
    for (let i = 0; i < 6; i++) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(i * 0.7, i * 1.3 - 2, i * 0.4, 'YXZ'));
      const racket = new THREE.Matrix4().compose(V(i * 0.3 - 1, 1 + i * 0.1, 9 - i), q, ONE);
      const rig = new RacketRig({ hand, trims, filter: false });
      rig.update(gripPoseForRacket(racket, hand, trims), 1 / 90);
      assert.ok(rig.valid);
      const p = new THREE.Vector3().setFromMatrixPosition(racket);
      assert.ok(rig.pose.position.distanceTo(p) < 1e-9);
      assert.ok(rig.pose.quaternion.angleTo(q) < 1e-6);
    }
  }
});

test('left hand: a mirrored grip pose gives the mirrored racket', () => {
  // Right hand holding a racket in front, and its mirror image across x = 0
  const racketR = new THREE.Matrix4().compose(V(0.3, 1.1, 10), forehandBasis('right'), ONE);
  const gripR = gripPoseForRacket(racketR, 'right');
  const mirror = new THREE.Matrix4().makeScale(-1, 1, 1);
  // Mirror the physical hand: position x -> -x; grip axes: X (palm normal)
  // keeps its physical meaning flipped, so the left grip frame is
  // diag(-1,1,1) R diag(-1,1,1) with X negated -> mirrored Y and Z, same X sense.
  const R = new THREE.Matrix4().makeRotationFromQuaternion(gripR.quaternion);
  const Rm = mirror.clone().multiply(R).multiply(mirror);
  const gripL = { position: gripR.position.clone().setX(-gripR.position.x), quaternion: new THREE.Quaternion().setFromRotationMatrix(Rm) };
  const rig = new RacketRig({ hand: 'left', filter: false });
  rig.update(gripL, 1 / 72);
  const head = rig.headCenter();
  const headR = HEAD.clone().applyMatrix4(racketR);
  assert.ok(head.distanceTo(headR.setX(-headR.x)) < 1e-9, 'head mirrored');
  const face = axisOf(rig.pose.matrix, 2).multiplyScalar(forehandSign('left'));
  assert.ok(face.z < -0.999, 'left forehand face toward the net');
});

test('point velocity at the head for a pure rotation is exact', () => {
  const rig = new RacketRig({ filter: false });
  const swing = makeSwing({ w: 30, constant: true });
  const dt = 1 / 72;
  for (let k = -5; k <= 0; k++) rig.update(gripPoseForRacket(swing.racketAt(k * dt), 'right'), dt);
  const head = rig.headCenter();
  const v = rig.pointVelocity(head, new THREE.Vector3());
  assert.ok(v.distanceTo(swing.headVelocity(0)) < 1e-6, `${v.toArray()} vs ${swing.headVelocity(0).toArray()}`);
  assert.ok(rig.angularVelocity.distanceTo(swing.axis.clone().multiplyScalar(30)) < 1e-6);
  near(rig.headSpeed, swing.headVelocity(0).length(), 1e-6);
  // ... at any point, and at a mid-frame pose too (origin doesn't matter)
  const mid = HEAD.clone().applyMatrix4(swing.racketAt(-dt / 2));
  assert.ok(rig.pointVelocity(mid, new THREE.Vector3(), V(5, 5, 5)).distanceTo(swing.headVelocity(-dt / 2)) < 1e-6);
});

test('head speed at contact is within 5% of the truth for a forehand at 72, 90 and 120 Hz', () => {
  for (const hz of [72, 90, 120]) {
    const dt = 1 / hz;
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      const swing = makeSwing({ w: 28, T: 0.15 });
      const rig = new RacketRig(); // filtered, as in the game
      const t0 = -0.4 - phase * dt;
      let reported = null;
      for (let t = t0; t < 0.1; t += dt) {
        rig.update(gripPoseForRacket(swing.racketAt(t), 'right'), dt);
        if (reported === null && t >= 0) {
          // frame containing contact: velocity of the racket point at the head at t = 0
          reported = rig.pointVelocity(swing.headAt(0), new THREE.Vector3());
        }
      }
      const truth = swing.headVelocity(0);
      const err = reported.clone().sub(truth).length() / truth.length();
      assert.ok(truth.length() > 25, 'a real forehand head speed');
      assert.ok(err < 0.05, `${hz} Hz phase ${phase}: ${reported.length().toFixed(2)} vs ${truth.length().toFixed(2)} m/s (${(err * 100).toFixed(1)}%)`);
    }
  }
});

test('the filter does not lag a 30 rad/s swing (< 1.5 cm at the head) and is steady when still', () => {
  for (const hz of [72, 90]) {
    const dt = 1 / hz;
    const swing = makeSwing({ w: 30, constant: true });
    const rig = new RacketRig();
    let worst = 0;
    for (let k = -30; k <= 0; k++) {
      const t = k * dt;
      rig.update(gripPoseForRacket(swing.racketAt(t), 'right'), dt);
      if (k > -24) worst = Math.max(worst, rig.headCenter().distanceTo(swing.headAt(t)));
      if (k > -24) worst = Math.max(worst, rig.pose.position.distanceTo(new THREE.Vector3().setFromMatrixPosition(swing.racketAt(t))));
    }
    assert.ok(worst < 0.015, `${hz} Hz lag ${(worst * 1000).toFixed(1)} mm`);
  }
  // Still hand with tracking noise (0.3 mm, 0.05 deg): the head barely moves
  const rig = new RacketRig();
  const racket = new THREE.Matrix4().compose(V(0.3, 1, 10), forehandBasis('right'), ONE);
  const grip = gripPoseForRacket(racket, 'right');
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const heads = [];
  for (let k = 0; k < 200; k++) {
    const noisy = {
      position: grip.position.clone().add(V(rnd(), rnd(), rnd()).multiplyScalar(0.0003)),
      quaternion: grip.quaternion.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 8.7e-4, rnd() * 8.7e-4, rnd() * 8.7e-4))),
    };
    rig.update(noisy, 1 / 72);
    if (k > 50) heads.push(rig.headCenter());
  }
  const mean = heads.reduce((a, h) => a.add(h), V(0, 0, 0)).divideScalar(heads.length);
  const rms = Math.sqrt(heads.reduce((a, h) => a + h.distanceToSquared(mean), 0) / heads.length);
  // raw head noise is ~0.3 mm + 0.42 m x 0.05 deg ~ 0.5 mm
  assert.ok(rms < 0.00025, `head jitter ${(rms * 1000).toFixed(3)} mm rms`);
  assert.ok(rig.headSpeed < 0.1, `still-hand head speed ${rig.headSpeed.toFixed(3)} m/s`);
});

test('tracking loss: a swing carries on a moment, then the racket holds still (drawn, never gone in a serve); resume without a sweep jump', () => {
  // round 5 (a real headset): a controller behind your back in the trophy
  // position or out of view in a fast swing reports no pose for a moment
  const rig = new RacketRig({ filter: false });
  const swing = makeSwing({ w: 10, constant: true });
  const dt = 1 / 72;
  for (let k = 0; k < 5; k++) rig.update(gripPoseForRacket(swing.racketAt(k * dt), 'right'), dt);
  const sp0 = rig.headSpeed;
  const last = rig.pose.position.clone();
  rig.update(null, dt); // the first frame without a pose: the swing goes on, slower
  assert.ok(!rig.pose.position.equals(last), 'it carries on (extrapolated)');
  assert.ok(rig.headSpeed < sp0 && rig.headSpeed > 0.3 * sp0, `fading: ${rig.headSpeed.toFixed(1)} of ${sp0.toFixed(1)} m/s`);
  assert.equal(rig.tracking, false);
  for (let k = 0; k < 9; k++) rig.update(null, dt); // 0.14 s
  const held = rig.pose.position.clone();
  rig.update(null, dt);
  assert.equal(rig.valid, true, 'still valid: held');
  assert.ok(rig.pose.position.equals(held) && rig.prevPose.position.equals(held), 'then held, no motion');
  assert.equal(rig.linearVelocity.length() + rig.angularVelocity.length(), 0);
  for (let k = 0; k < 20; k++) rig.update(null, dt); // 0.43 s total: a serve's trophy position
  assert.equal(rig.valid, true, 'still there after 0.4 s (it used to vanish after 0.25 s)');
  for (let k = 0; k < 130; k++) rig.update(null, dt); // > 2 s: the controller is really gone
  assert.equal(rig.valid, false, 'hidden after HOLD_TIME');
  rig.update(gripPoseForRacket(swing.racketAt(1), 'right'), dt);
  assert.equal(rig.valid, true);
  assert.ok(rig.prevPose.position.equals(rig.pose.position), 'no sweep across the dropout');
  assert.equal(rig.linearVelocity.length(), 0);
  // A never-tracked rig stays invalid
  const fresh = new RacketRig();
  fresh.update(null, dt);
  assert.equal(fresh.valid, false);
  // reset() forgets everything
  rig.reset();
  assert.equal(rig.valid, false);
});

test('a teleport (locomotion jump) does not sweep the racket across the court', () => {
  const rig = new RacketRig({ filter: false });
  const racket = new THREE.Matrix4().compose(V(0, 1, 10), forehandBasis('right'), ONE);
  rig.update(gripPoseForRacket(racket, 'right'), 1 / 72);
  racket.setPosition(4, 1, 6);
  rig.update(gripPoseForRacket(racket, 'right'), 1 / 72);
  assert.ok(rig.prevPose.position.equals(rig.pose.position));
  assert.equal(rig.linearVelocity.length(), 0);
});

test('velocities include locomotion (they come from world poses)', () => {
  const rig = new RacketRig({ filter: false });
  const racket = new THREE.Matrix4().compose(V(0, 1, 10), forehandBasis('right'), ONE);
  const dt = 1 / 90;
  for (let k = 0; k < 4; k++) {
    racket.setPosition(3 * k * dt, 1, 10); // player running at 3 m/s along +x
    rig.update(gripPoseForRacket(racket, 'right'), dt);
  }
  assert.ok(rig.pointVelocity(rig.headCenter()).distanceTo(V(3, 0, 0)) < 1e-6);
});
