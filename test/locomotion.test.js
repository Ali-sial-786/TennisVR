import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Locomotion, forwardOfYaw, yawFromQuaternion, defaultBounds, DEFAULT_LOCOMOTION as LD } from '../src/player/locomotion.js';
import { BOUNDS } from '../src/core/constants.js';

const DT = 1 / 72;
const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} expected ${b}, got ${a}`);

function setup({ rigYaw = 0, headYaw = 0, headLocal = new THREE.Vector3(0, 1.6, 0), at = new THREE.Vector3(0, 0, 8), ...opts } = {}) {
  const rig = new THREE.Group();
  rig.position.copy(at);
  rig.rotation.y = rigYaw;
  const loco = new Locomotion(rig, opts);
  const input = { move: { x: 0, y: 0 }, turn: { x: 0 }, headYaw, headLocal: headLocal.clone() };
  loco.update(0, input);
  return { rig, loco, input };
}

function run(loco, input, seconds, opts = {}) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) loco.update(DT, input, opts);
}

test('yaw convention: yaw 0 faces -z, positive yaw turns left', () => {
  const f = forwardOfYaw(0);
  close(f.z, -1, 1e-12);
  const l = forwardOfYaw(Math.PI / 2);
  close(l.x, -1, 1e-12);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.6, 0.7, 0, 'YXZ'));
  close(yawFromQuaternion(q), 0.7, 1e-9, 'yaw survives head pitch');
});

test('forward stick moves toward where the head looks (rotated rig and head)', () => {
  for (const [rigYaw, headYaw] of [[0, 0], [0.8, 0], [0, -0.5], [2.4, 1.1], [-1.7, 0.3]]) {
    const { loco, input } = setup({ rigYaw, headYaw, headLocal: new THREE.Vector3(0.2, 1.6, -0.1) });
    const h0 = loco.headWorld();
    input.move.y = -1; // xr-standard: pushing forward is negative
    run(loco, input, 0.4);
    const d = loco.headWorld().sub(h0).setY(0).normalize();
    const want = forwardOfYaw(rigYaw + headYaw);
    close(d.dot(want), 1, 1e-9, `direction rig ${rigYaw} head ${headYaw}`);
    // and right stick goes to the head's right
    input.move.y = 0;
    input.move.x = 1;
    loco.velocity.set(0, 0, 0);
    const h1 = loco.headWorld();
    run(loco, input, 0.2);
    const r = loco.headWorld().sub(h1).setY(0).normalize();
    close(r.dot(new THREE.Vector3().crossVectors(want, new THREE.Vector3(0, 1, 0))), 1, 1e-9, 'right');
    assert.equal(loco.rig.position.y, 0, 'no vertical motion');
  }
});

test('speed ramps with finite acceleration and caps at maxSpeed x moveSpeed', () => {
  const { loco, input } = setup({ at: new THREE.Vector3(0, 0, 17) });
  input.move.y = -1;
  loco.update(DT, input);
  // (round 8: 4 m/s at 40 m/s^2: ~0.1 s to full speed)
  assert.deepEqual([LD.maxSpeed, LD.accel, LD.brake], [4, 40, 40]);
  close(loco.speed, LD.accel * DT, 1e-9, 'first frame: accel x dt');
  close(loco.accel, LD.accel, 1e-9, 'the acceleration it had (the vignette reads it)');
  run(loco, input, 0.05);
  assert.ok(loco.speed > 1.5 && loco.speed < LD.maxSpeed, `ramping (${loco.speed})`);
  run(loco, input, 0.1);
  close(loco.speed, LD.maxSpeed, 1e-9, 'capped, within ~0.1 s');
  loco.update(DT, input);
  assert.equal(loco.accel, 0, 'no acceleration at a steady speed');
  // analog: a gentle tilt is a walk
  const w = setup({ at: new THREE.Vector3(0, 0, 17) });
  w.input.move.y = -0.3;
  run(w.loco, w.input, 0.5);
  assert.ok(w.loco.speed > 0.6 && w.loco.speed < 1.8, `gentle tilt walks (${w.loco.speed})`);
  // moveSpeed setting scales top speed
  const s = setup({ at: new THREE.Vector3(0, 0, 17), moveSpeed: 0.8 });
  s.input.move.y = -1;
  run(s.loco, s.input, 1);
  close(s.loco.speed, 0.8 * LD.maxSpeed, 1e-9);
});

test('braking is quicker than accelerating and stops crisply', () => {
  const { loco, input } = setup({ at: new THREE.Vector3(0, 0, 17) });
  input.move.y = -1;
  run(loco, input, 1);
  input.move.y = 0;
  loco.update(DT, input);
  close(loco.speed, LD.maxSpeed - LD.brake * DT, 1e-9);
  run(loco, input, LD.maxSpeed / LD.brake);
  assert.equal(loco.speed, 0);
  const p = loco.rig.position.clone();
  run(loco, input, 0.5);
  assert.ok(loco.rig.position.distanceTo(p) === 0, 'stays put');
});

test('snap turn rotates about the head and re-arms', () => {
  const headLocal = new THREE.Vector3(0.35, 1.62, -0.25);
  const { loco, input, rig } = setup({ rigYaw: 0.4, headYaw: 0.2, headLocal, turnMode: 'snap' });
  const h0 = loco.headWorld();
  const y0 = loco.headYawWorld();
  input.turn.x = 0.8; // flick right
  loco.update(DT, input);
  assert.ok(loco.headWorld().distanceTo(h0) < 1e-6, 'head fixed');
  close(loco.headYawWorld(), y0 - Math.PI / 4, 1e-9, 'turned right by 45');
  assert.ok(loco.jumped && loco.snapped < 0);
  // held: no repeat
  run(loco, input, 0.5);
  close(rig.rotation.y, 0.4 - Math.PI / 4, 1e-9);
  // half-way back is not enough to re-arm
  input.turn.x = 0.45;
  loco.update(DT, input);
  input.turn.x = 0.9;
  loco.update(DT, input);
  close(rig.rotation.y, 0.4 - Math.PI / 4, 1e-9, 'not re-armed');
  input.turn.x = 0.1;
  loco.update(DT, input);
  assert.equal(loco.jumped, false);
  input.turn.x = -0.9; // left
  loco.update(DT, input);
  close(rig.rotation.y, 0.4, 1e-9, 'back');
  assert.ok(loco.headWorld().distanceTo(h0) < 1e-6, 'head still fixed');
  // 30 degree option
  loco.settings.snapDeg = 30;
  input.turn.x = 0;
  loco.update(DT, input);
  input.turn.x = 1;
  loco.update(DT, input);
  close(rig.rotation.y, 0.4 - Math.PI / 6, 1e-9);
});

test('smooth turn ~120 deg/s about the head', () => {
  const { loco, input } = setup({ turnMode: 'smooth', headLocal: new THREE.Vector3(-0.2, 1.7, 0.3) });
  const h0 = loco.headWorld();
  input.turn.x = -1;
  run(loco, input, 0.5);
  const s = loco.settings;
  const full = THREE.MathUtils.degToRad(s.smoothTurnDegPerSec);
  close(loco.headYawWorld(), full * (0.5 - s.smoothTurnIn / 2), 1e-3); // (it comes in over smoothTurnIn)
  assert.ok(loco.isTurning);
  assert.ok(loco.headWorld().distanceTo(h0) < 1e-6);
  input.turn.x = 0;
  loco.update(DT, input);
  assert.ok(loco.isTurning && Math.abs(loco.turnRate) < full, 'it dies away');
  run(loco, input, s.smoothTurnOut + DT);
  assert.equal(loco.isTurning, false);
  assert.equal(loco.turnRate, 0);
  // a small tilt turns slowly
  input.turn.x = 0.3;
  run(loco, input, 0.5);
  close(loco.turnRate, -full * 0.3 ** s.smoothTurnCurve, 1e-9);
});

test('walls and net clamp the head, not the rig origin, and kill velocity into them', () => {
  const b = defaultBounds();
  // run toward the net with the head 0.3 m ahead of the rig origin
  const { loco, input } = setup({ at: new THREE.Vector3(1, 0, 3), headLocal: new THREE.Vector3(0, 1.6, -0.3) });
  input.move.y = -1;
  run(loco, input, 2);
  close(loco.headWorld().z, 0.35, 1e-9, 'head stops at the net margin');
  close(loco.rig.position.z, 0.65, 1e-9, 'rig origin is behind the head');
  close(loco.velocity.z, 0, 1e-12);
  // diagonal into the net: sliding along it is still allowed
  input.move.x = 1;
  loco.update(DT, input);
  assert.ok(loco.velocity.x > 0 && loco.velocity.z === 0);

  // side wall and back wall
  const s = setup({ at: new THREE.Vector3(8, 0, 17), rigYaw: -Math.PI / 2 }); // facing +x
  s.input.move.y = -1;
  run(s.loco, s.input, 2);
  close(s.loco.headWorld().x, BOUNDS.x - 0.4, 1e-9);
  close(s.loco.velocity.x, 0, 1e-12);
  const back = setup({ at: new THREE.Vector3(-8.5, 0, 17), rigYaw: Math.PI }); // facing +z
  back.input.move.y = -1;
  back.input.move.x = 1; // forward-right = +z, -x
  run(back.loco, back.input, 2);
  const h = back.loco.headWorld();
  close(h.z, b.maxZ, 1e-9);
  close(h.x, b.minX, 1e-9);
});

test('teleport puts the head exactly at the target facing yaw', () => {
  const headLocal = new THREE.Vector3(0.4, 1.55, -0.6);
  const { loco, input, rig } = setup({ rigYaw: 1.3, headYaw: -0.7, headLocal });
  input.move.y = -1;
  run(loco, input, 0.3);
  const target = new THREE.Vector3(1.5, 0, 12.2);
  loco.teleport(target, 0);
  const h = loco.headWorld();
  close(h.x, 1.5, 1e-12);
  close(h.z, 12.2, 1e-12);
  close(h.y, 1.55, 1e-12, 'real height kept');
  close(loco.headYawWorld(), 0, 1e-12);
  close(rig.rotation.y, 0.7, 1e-12);
  assert.equal(loco.speed, 0);
  assert.equal(loco.velocity.length(), 0);
  loco.update(DT, { ...input, move: { x: 0, y: 0 } });
  assert.ok(loco.jumped, 'jump reported on the next update');
  loco.teleport(new THREE.Vector3(-2, 0, 11), 0.25);
  close(loco.headYawWorld(), 0.25, 1e-12);
  close(loco.headForward().dot(forwardOfYaw(0.25)), 1, 1e-12);
});

test('locked: decelerates to a stop, ignores the move stick, still turns', () => {
  const { loco, input } = setup({ at: new THREE.Vector3(0, 0, 15), turnMode: 'snap' });
  input.move.y = -1;
  run(loco, input, 1);
  loco.update(DT, input, { locked: true });
  close(loco.speed, LD.maxSpeed - LD.brake * DT, 1e-9, 'brakes, not instant');
  run(loco, input, 0.5, { locked: true });
  assert.equal(loco.speed, 0);
  const p = loco.rig.position.clone();
  run(loco, input, 0.5, { locked: true });
  assert.equal(loco.rig.position.distanceTo(p), 0);
  input.turn.x = 1;
  loco.update(DT, input, { locked: true });
  assert.ok(loco.snapped !== 0, 'turning allowed');
});

test('poseToWorld applies the rig transform', () => {
  const { loco, rig } = setup({ rigYaw: Math.PI / 2, at: new THREE.Vector3(2, 0, 5) });
  rig.updateMatrixWorld(true);
  const local = { position: new THREE.Vector3(0.1, 1.2, -0.4), quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0.2, 0.1)) };
  const out = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  loco.poseToWorld(local, out);
  const ref = local.position.clone().applyMatrix4(rig.matrixWorld);
  assert.ok(out.position.distanceTo(ref) < 1e-12);
  const qRef = rig.quaternion.clone().multiply(local.quaternion);
  assert.ok(Math.abs(Math.abs(out.quaternion.dot(qRef)) - 1) < 1e-12);
});

test('a physical step past a bound is never pushed back; the stick just cannot go further', () => {
  // serving: head bound z >= 12.035; you lean / step 0.4 m into the court
  const bounds = { ...defaultBounds(), minZ: 12.035 };
  const { loco, input, rig } = setup({ at: new THREE.Vector3(1, 0, 12.4), headLocal: new THREE.Vector3(0, 1.7, 0) });
  input.headLocal.set(0, 1.7, -0.6); // the head is now at z = 11.8, inside the court
  loco.update(DT, input, { bounds });
  const p0 = rig.position.clone();
  close(loco.headWorld().z, 11.8, 1e-9, 'the world did not move with you');
  run(loco, input, 0.5, { bounds });
  assert.equal(rig.position.distanceTo(p0), 0, 'still nothing pushes you');
  // the stick can't carry you further in...
  input.move.y = -1;
  run(loco, input, 0.5, { bounds });
  close(loco.headWorld().z, 11.8, 1e-9, 'blocked');
  assert.equal(loco.velocity.z, 0);
  // ...but can bring you back out
  input.move.y = 1;
  run(loco, input, 0.4, { bounds });
  assert.ok(loco.headWorld().z > 11.9, `moving back works (${loco.headWorld().z})`);
  // a physical lean sideways over the side wall is left alone too
  const s = setup({ at: new THREE.Vector3(8.2, 0, 15), headLocal: new THREE.Vector3(0.4, 1.7, 0) });
  s.loco.update(DT, s.input);
  close(s.loco.headWorld().x, 8.6, 1e-9);
});

test('locomotion never rolls, pitches or lifts the rig', () => {
  const { loco, input, rig } = setup({ at: new THREE.Vector3(0, 0, 14), turnMode: 'smooth' });
  const y0 = rig.position.y;
  for (let i = 0; i < 400; i++) {
    input.move.x = Math.sin(i * 0.05);
    input.move.y = -Math.cos(i * 0.03);
    input.turn.x = Math.sin(i * 0.02);
    input.headYaw = Math.sin(i * 0.1);
    loco.update(DT, input);
    if (i % 97 === 0) loco.teleport(new THREE.Vector3(1, 1.7, 12), 0.3);
    if (i % 53 === 0) loco.rotateAboutHead(0.7);
    assert.equal(rig.rotation.x, 0);
    assert.equal(rig.rotation.z, 0);
    assert.equal(rig.position.y, y0);
    assert.equal(loco.velocity.y, 0);
  }
});
