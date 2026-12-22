// How it feels in the hands: the contact-time window on the Play style's
// sweep, the haptic patterns and their scheduling, the impact flash, the
// recovery drift / move direction / seated stance, the toss guard against a
// hold from before the ball arrived, and the controller watch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { sweepBallAssisted, impactHaptics } from '../src/racket/racketPhysics.js';
import { HEAD_CENTER_Y } from '../src/racket/racketSpec.js';
import { sweepOptions, ASSIST, ASSISTED_SWEEP } from '../src/game/assist.js';
import { XRInput } from '../src/player/xrInput.js';
import { HitFlash, flashKind, HIT_FLASH } from '../src/racket/hitFlash.js';
import { Locomotion } from '../src/player/locomotion.js';
import { HumanShell, RECOVER, SEATED_EYE } from '../src/game/humanShell.js';
import { ServeToss } from '../src/player/serveToss.js';
import { ControllerWatch, MISSING_SEC } from '../src/player/controllerWatch.js';
import { NEAR, FAR, COURT } from '../src/core/constants.js';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ZERO = V(0, 0, 0);
const DT = 1 / 72;

// ------------------------------------------------------ contact-time window

// A racket held upright (handle down), strings facing +-z, head centre at
// (x, 1.0, 12), sliding sideways along -x by 2 dx in a frame.
const rpose = (x) => ({ position: V(x, 1.0 - HEAD_CENTER_Y, 12), quaternion: new THREE.Quaternion() });

test('contact-time window: a late swing still meets the ball (Assisted), the ball is put on the strings', () => {
  const A = sweepOptions({ contact: ASSISTED_SWEEP }, {}) /* (closing pass: Assisted's sweep until then) */;
  const A0 = { ...A, lookBack: 0, lookAhead: 0 };
  // the ball has already gone 25 cm through where the strings pass this frame
  const ball = { position: V(0, 1.0, 12.25), velocity: V(0, 0, 10) };
  assert.equal(sweepBallAssisted(ball, rpose(0.2), rpose(-0.2), DT, ZERO, A0), null, 'missed without the window');
  const c = sweepBallAssisted(ball, rpose(0.2), rpose(-0.2), DT, ZERO, A);
  assert.ok(c, 'met with the window');
  assert.ok(c.assist.shift < 0 && c.assist.shift >= -A.lookBack, `late: shift ${c.assist.shift}`);
  const jump = Math.abs(c.ballCenter.z - ball.position.z);
  assert.ok(jump <= A.maxJump + 1e-9, `the ball moves at most ${A.maxJump} m (${jump.toFixed(3)})`);
  assert.ok(Math.abs(c.ballCenter.z - 12) < 0.11, 'onto the strings');
  // a racket held still (no swing) gets no window
  assert.equal(sweepBallAssisted(ball, rpose(0.002), rpose(-0.002), DT, ZERO, A), null);
  // Simulation has none: sweepOptions of Light keeps a shorter one, 'off' never calls this
  const L = sweepOptions(ASSIST.light, {});
  assert.ok(L.lookBack < A.lookBack && L.maxJump < A.maxJump);
});

test('contact-time window: an early swing counts only when the next frame would miss', () => {
  const A = sweepOptions({ contact: ASSISTED_SWEEP }, {}) /* (closing pass: Assisted's sweep until then) */;
  const A0 = { ...A, lookBack: 0, lookAhead: 0 };
  // fast sideways swing: next frame the head is past the ball's line
  const ball = { position: V(0, 1.0, 11.72), velocity: V(0, 0, 10) };
  assert.equal(sweepBallAssisted(ball, rpose(0.4), rpose(-0.4), DT, ZERO, A0), null);
  const c = sweepBallAssisted(ball, rpose(0.4), rpose(-0.4), DT, ZERO, A);
  assert.ok(c && c.assist.shift > 0, 'early: met with the look ahead');
  // slower swing: the ordinary contact comes next frame, so the window must
  // not take it a frame early (that jumped the ball to the strings on 60 %
  // of all contacts before this guard)
  for (const z0 of [-0.28, -0.26, -0.24]) {
    const b = { position: V(0, 1.0, 12 + z0), velocity: V(0, 0, 10) };
    assert.equal(sweepBallAssisted(b, rpose(0.1), rpose(-0.1), DT, ZERO, A0), null);
    const next = { position: b.position.clone().addScaledVector(b.velocity, DT), velocity: b.velocity };
    assert.ok(sweepBallAssisted(next, rpose(-0.1), rpose(-0.3), DT, ZERO, A0), 'the next frame meets it');
    assert.equal(sweepBallAssisted(b, rpose(0.1), rpose(-0.1), DT, ZERO, A), null, `z0 ${z0}: no early contact`);
  }
  // never across a bounce: a ball about to land is not looked ahead
  const low = { position: V(0, 0.05, 11.72), velocity: V(0, -6, 10) };
  const lowPose = (x) => ({ position: V(x, 0.05 - HEAD_CENTER_Y, 12), quaternion: new THREE.Quaternion() });
  const d = sweepBallAssisted(low, lowPose(0.4), lowPose(-0.4), DT, V(0, -9.81, 0), A);
  assert.ok(!d || d.assist.shift <= 0, 'no look ahead through the court');
});

// ----------------------------------------------------------------- haptics

const res = (region, normalSpeed, sting) => ({ separating: false, normalSpeed, sting, quality: { region } });

test('haptics: a crisp tap for a clean hit, a ringing buzz off-centre, a double jolt on the frame, a dull thud for a rescue', () => {
  const soft = impactHaptics(res('sweet', 8, 0.05));
  const hard = impactHaptics(res('sweet', 30, 0.05));
  const off = impactHaptics(res('strings', 30, 0.8));
  const frame = impactHaptics(res('frame', 30, 1));
  const rescue = impactHaptics(res('sweet', 30, 0.05), { kind: 'rescue' });
  assert.ok(hard.intensity > soft.intensity, 'stronger with speed');
  // (round 8) a clean hit: a firm 35-50 ms tap at 0.5-1.0, then a 25 ms tail at ~0.15 (the string bed)
  assert.equal(hard.pulses.length, 6, 'clean: the tap and its tail');
  assert.ok(hard.pulses[2] >= 35 && hard.pulses[2] <= 50 && soft.pulses[2] >= 35 && soft.pulses[2] < hard.pulses[2], `a firm tap (${soft.pulses[2]}-${hard.pulses[2]} ms)`);
  assert.ok(soft.pulses[1] >= 0.5 && hard.pulses[1] <= 1 && hard.pulses[1] > soft.pulses[1]);
  assert.ok(hard.pulses[3] === hard.pulses[2] && hard.pulses[4] < 0.2 && hard.pulses[5] === 25, 'the tail straight after it');
  assert.equal(off.pulses.length, 6, 'off-centre: the tap and a buzz after it');
  assert.ok(off.duration > hard.duration + 30 && off.pulses[4] >= 0.35);
  assert.equal(frame.pulses.length, 9, 'frame: three pulses (rough)');
  const gap = frame.pulses[3] - (frame.pulses[0] + frame.pulses[2]);
  assert.ok(gap >= 15, `a gap you can feel (${gap} ms)`);
  assert.ok(frame.intensity > 0.8 && frame.duration > 150);
  // (round 8) the floor: every pulse but the clean hit's tail at least 30 ms and 0.35
  for (const h of [soft, hard, off, frame, rescue]) {
    for (let i = 0; i < h.pulses.length; i += 3) {
      const tail = h === soft || h === hard ? i === 3 : false;
      if (!tail) assert.ok(h.pulses[i + 1] >= 0.35 && h.pulses[i + 2] >= 30, `pulse ${i / 3}: ${h.pulses[i + 1].toFixed(2)} for ${h.pulses[i + 2]} ms`);
    }
  }
  assert.equal(rescue.pulses.length, 3);
  assert.ok(rescue.intensity < hard.intensity * 0.75 && rescue.pulses[2] > hard.pulses[2], 'dull: softer and longer than the clean tap');
  assert.deepEqual(impactHaptics(res('frame', 30, 1), { kind: 'frame', converted: true }).pulses.length, 3, 'a converted frame touch is a rescue');
  for (const h of [soft, hard, off, frame, rescue]) for (let i = 0; i < h.pulses.length; i += 3) assert.ok(h.pulses[i + 1] > 0 && h.pulses[i + 1] <= 1);
});

function fakeSource(handedness, log, { haptics = 'actuators' } = {}) {
  const gamepad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, touched: false, value: 0 })) };
  if (haptics === 'actuators') gamepad.hapticActuators = [{ pulse: (i, ms) => (log.push({ hand: handedness, i, ms }), Promise.resolve(true)) }];
  else if (haptics === 'vibration') gamepad.vibrationActuator = { playEffect: (type, o) => (log.push({ hand: handedness, i: o.strongMagnitude, ms: o.duration, type }), Promise.resolve('complete')) };
  return { handedness, gamepad, gripSpace: {}, targetRaySpace: {} };
}
function fakeFrame(sources) {
  const pose = { transform: { position: { x: 0, y: 1, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, emulatedPosition: false };
  return { session: { inputSources: sources }, getPose: () => pose, getViewerPose: () => pose };
}

test('XRInput plays a haptic pattern frame-locked on the right controller, with the vibrationActuator fallback', () => {
  const realNow = performance.now;
  let t = 1000;
  performance.now = () => t;
  try {
    const log = [];
    const input = new XRInput();
    const frame = fakeFrame([fakeSource('left', log), fakeSource('right', log, { haptics: 'vibration' })]);
    input.update(frame, {});
    const frameHit = impactHaptics(res('frame', 30, 1));
    assert.equal(input.pulse('right', frameHit.intensity, frameHit.duration, frameHit.pulses), true);
    assert.equal(log.length, 1, 'the first pulse at once (same frame as the contact)');
    assert.equal(log[0].type, 'dual-rumble');
    for (let k = 0; k < 12; k++) {
      t += 1000 / 72;
      input.update(frame, {});
    }
    assert.equal(log.length, frameHit.pulses.length / 3, 'the later pulses from later frames (round 8: the frame rattles three times)');
    assert.ok(log.every((e) => e.hand === 'right'));
    const n = log.length;
    // a plain pulse on the other hand's hapticActuators
    input.pulse('left', 0.3, 20);
    assert.deepEqual(log[n], { hand: 'left', i: 0.3, ms: 20 });
    // (round 8) hapticScale scales every pulse, 0 silences them
    input.hapticScale = 0;
    assert.equal(input.pulse('left', 0.5, 30), false);
    assert.equal(log.length, n + 1);
    input.hapticScale = 1;
    // a controller that goes away drops its queue
    input.pulse('right', 1, 40, [0, 1, 40, 60, 0.5, 40]);
    input.update(fakeFrame([fakeSource('left', log)]), {});
    t += 200;
    input.update(fakeFrame([fakeSource('left', log)]), {});
    assert.equal(log.filter((e) => e.hand === 'right').length, frameHit.pulses.length / 3 + 1);
  } finally {
    performance.now = realNow;
  }
});

// ------------------------------------------------------------- the flash

test('impact flash: one hidden mesh, fired on the contact, gone after its life, no allocation per frame', async () => {
  const f = new HitFlash();
  assert.equal(f.mesh.visible, false);
  f.fire(V(0.4, 1.0, 11.5), 30, 'clean');
  assert.equal(f.mesh.visible, true);
  assert.ok(f.material.uniforms.uCenter.value.equals(V(0.4, 1.0, 11.5)));
  const bright = f.material.uniforms.uGain.value;
  f.update(HIT_FLASH.life * 0.5);
  assert.ok(f.mesh.visible && f.material.uniforms.uAge.value > 0.4);
  f.update(HIT_FLASH.life);
  assert.equal(f.mesh.visible, false);
  f.fire(V(0, 1, 11), 30, 'rescue');
  assert.ok(f.material.uniforms.uGain.value < bright, 'a rescued hit is fainter');
  assert.equal(flashKind({ quality: 'frame' }), 'frame');
  assert.equal(flashKind({ quality: 'sweet', assist: { kind: 'rescue' } }), 'rescue');
  assert.equal(flashKind({ quality: 'strings', offCentre: 0.09 }), 'off');
  assert.equal(flashKind({ quality: 'sweet', offCentre: 0.01 }), 'clean');
  // allocation: idle frames are free (update returns at once); a live
  // flash writes its float uniforms in place (FloatUniform); firing it (once
  // a contact) costs a few heap numbers
  const { spawnSync } = await import('node:child_process');
  const script = `
    import * as THREE from 'three';
    import { HitFlash } from './src/racket/hitFlash.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const f = new HitFlash();
    const p = new THREE.Vector3(0, 1, 11);
    const idle = () => { for (let i = 0; i < 100000; i++) f.update(1 / 72); };
    const live = () => { for (let i = 0; i < 100000; i++) { if (i % 16 === 0) f.fire(p, 30, 'clean'); f.update(1 / 720); } };
    // the least of three windows after a warm-up: a one-off (a deopt and
    // re-optimisation allocates code and feedback) can't fail it
    const per = (fn) => { for (let k = 0; k < 3; k++) fn(); let best = Infinity; for (let k = 0; k < 3; k++) { gc(); upd(); M[0] = buf[I]; fn(); upd(); M[1] = buf[I]; best = Math.min(best, (M[1] - M[0]) / 100000); } return best; };
    f.reset();
    const a = per(idle);
    const l = per(live);
    console.log(JSON.stringify({ idle: a, live: l }));`;
  // ALLOC_FLAGS: no background compiler or GC threads, so the reading does
  // not depend on how busy the machine is (test/helpers/allocFlags.js)
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.idle < 1, `idle: ${r.idle} B a frame`);
  console.log(`flash alloc: idle ${r.idle.toFixed(1)} B, live ${r.live.toFixed(1)} B a frame`);
  assert.ok(r.live < 32, `live (a fire every 16 frames): ${r.live} B a frame`);
});

// ------------------------------------------------------------- locomotion

test('locomotion: the stick can move you where the off hand points, and a drift only runs with the stick idle', () => {
  const rig = new THREE.Group();
  const loco = new Locomotion(rig);
  const head = V(0, 1.7, 0);
  // looking straight ahead (yaw 0), the hand pointing right (yaw -90 deg)
  for (let i = 0; i < 72; i++) loco.update(DT, { move: { x: 0, y: -1 }, headYaw: 0, headLocal: head, moveYaw: -Math.PI / 2 }, { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } });
  assert.ok(rig.position.x > 3 && Math.abs(rig.position.z) < 1e-6, `moved along the hand (${rig.position.x.toFixed(2)}, ${rig.position.z.toFixed(2)})`);
  // drift: idle stick glides at the drift velocity with its gentle start
  const r2 = new THREE.Group();
  const l2 = new Locomotion(r2);
  const drift = { x: -2, z: 0 };
  l2.update(DT, { move: { x: 0, y: 0 }, headYaw: 0, headLocal: head, drift }, { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } });
  assert.ok(Math.abs(l2.velocity.x + l2.settings.driftAccel * DT) < 1e-9, 'driftAccel');
  for (let i = 0; i < 72; i++) l2.update(DT, { move: { x: 0, y: 0 }, headYaw: 0, headLocal: head, drift }, { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } });
  assert.ok(Math.abs(l2.velocity.x + 2) < 1e-9);
  // any stick input wins at once
  l2.update(DT, { move: { x: 0.9, y: 0 }, headYaw: 0, headLocal: head, drift }, { bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } });
  assert.ok(l2.velocity.x > -2 + 0.3, 'the stick overrides the drift');
});

// A minimal game for HumanShell: the fields it reads.
function mockGame({ assist = 'full', lastHitBy = NEAR, vz = -15 } = {}) {
  return {
    assist,
    nearIsHuman: true,
    state: 'live',
    lastHitBy,
    spawnRequest: null,
    playerBounds: { minX: -8.7, maxX: 8.7, minZ: 0.35, maxZ: 17.8 },
    ball: { active: true, state: { velocity: V(0, 2, vz) } },
    rigJumped() {},
    spawnDone() {},
  };
}
function xrStill(stickX = 0) {
  const hand = (side) => ({ handedness: side, tracked: true, grip: { position: V(0, 1, -0.3), quaternion: new THREE.Quaternion(), valid: true }, aim: { position: V(0, 1, -0.3), quaternion: new THREE.Quaternion(), valid: true }, stick: { x: side === 'left' ? stickX : 0, y: 0 }, trigger: 0, squeeze: 0, thumb: false });
  return { head: { position: V(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { left: hand('left'), right: hand('right') } };
}

test('recovery (Assisted): after your shot you glide back toward the middle, never on Simulation, never against the stick', () => {
  const run = (game, settings = {}, stickX = 0) => {
    const rig = new THREE.Group();
    rig.position.set(3.5, 0, COURT.halfLength + 0.8);
    // (closing pass: Auto-move works on Assisted at your setting; this is the Recover setting without it)
    const shell = new HumanShell(rig, { settings: { hand: 'right', autoMove: 'off', ...settings } });
    const xr = xrStill(stickX);
    let frames = 0;
    for (let i = 0; i < 72; i++) {
      shell.update(DT, xr, game);
      if (shell.recovering) frames++;
    }
    return { x: shell.headWorld(V(0, 0, 0)).x, frames, speed: shell.loco.speed };
  };
  assert.equal(run(mockGame()).frames, 0, 'off by default');
  const on = run(mockGame(), { recover: true });
  assert.ok(on.frames > 30 && on.x < 2.0, `glided toward the middle: x ${on.x.toFixed(2)}`);
  assert.ok(on.x > 0, 'not past it');
  const R = { recover: true };
  assert.equal(run(mockGame({ assist: 'off' }), R).x, 3.5, 'Simulation: nothing');
  assert.equal(run(mockGame({ assist: 'light' }), R).x, 3.5, 'Light: nothing');
  assert.equal(run(mockGame(), { recover: false }).x, 3.5, 'the setting off');
  assert.equal(run(mockGame({ lastHitBy: FAR }), R).x, 3.5, 'not once the opponent has hit');
  assert.equal(run(mockGame({ vz: 12 }), R).frames, 0, 'not with the ball coming at you');
  const stick = run(mockGame(), R, 0.8);
  assert.ok(stick.frames === 0 && stick.x > 3.5, 'the stick wins');
  assert.ok(RECOVER.speed <= 2.5, 'a walk, not a sprint');
});

test('seated: the floor is lifted at the spawn so your eyes are at a standing height; standing leaves it', () => {
  for (const stance of ['seated', 'standing']) {
    const rig = new THREE.Group();
    const shell = new HumanShell(rig, { settings: { hand: 'right', stance } });
    const game = mockGame();
    game.state = 'ready';
    game.spawnRequest = { position: V(1, 0, 12.3), yaw: 0 };
    game.spawnDone = () => (game.spawnRequest = null);
    const xr = xrStill();
    xr.head.position.set(0, 1.15, 0); // sitting
    shell.update(DT, xr, game);
    const eye = shell.headWorld(V(0, 0, 0)).y;
    if (stance === 'seated') assert.ok(Math.abs(eye - SEATED_EYE) < 1e-9, `eye ${eye}`);
    else assert.ok(Math.abs(eye - 1.15) < 1e-9);
  }
});

// ------------------------------------------------------------------ toss

test('toss guard: a hold from before the ball arrived never tosses; a new squeeze and let-go does', () => {
  const pose = { position: V(-0.25, 1.1, 11.6), quaternion: new THREE.Quaternion() };
  const opts = { ideal: true, racketSide: 1, headWorld: V(0, 1.7, 12), forwardDir: V(0, 0, -1) };
  const t = new ServeToss({ hand: 'left' });
  t.arm();
  // squeezing the grip as the ball arrives (a habit: holding the controller by its grip)
  for (let i = 0; i < 30; i++) assert.equal(t.update(DT, pose, { trigger: 0, squeeze: 0.9 }, opts), null);
  // letting go of that hold is not a toss
  for (let i = 0; i < 30; i++) assert.equal(t.update(DT, pose, { trigger: 0, squeeze: 0 }, opts), null, 'no toss on the old hold');
  assert.ok(t.holding);
  // a deliberate trigger click now tosses
  let ev = null;
  for (let i = 0; i < 30 && !ev; i++) ev = t.update(DT, pose, { trigger: i < 8 ? 1 : 0, squeeze: 0 }, opts);
  assert.ok(ev && ev.ideal, 'tossed');
});

// ----------------------------------------------------- controller watch

test('controller watch: a missing controller, no controllers, bare hands; back again', () => {
  const w = new ControllerWatch();
  const input = { hands: { left: {}, right: {} }, handSources: 0 };
  const step = (n = 1) => {
    let changed = false;
    for (let i = 0; i < n; i++) changed = w.update(DT, input, 'right').changed || changed;
    return changed;
  };
  step(10);
  assert.equal(w.problem, '');
  input.hands.right = null; // the racket's battery
  step(Math.floor((MISSING_SEC * 0.5) / DT));
  assert.equal(w.problem, '', 'a short dropout is not a problem');
  assert.ok(step(Math.ceil(MISSING_SEC / DT)));
  assert.equal(w.problem, 'racket');
  assert.match(w.message, /right controller \(the racket\)/);
  input.hands.left = null;
  input.handSources = 2; // put down: the headset tracks the hands
  step(Math.ceil(MISSING_SEC / DT) + 1);
  assert.equal(w.problem, 'hands');
  assert.match(w.message, /Touch controllers, not bare hands/);
  input.hands.left = {};
  input.hands.right = {};
  assert.ok(step());
  assert.equal(w.problem, '');
  assert.equal(w.message, '');
  // left-handed: the left controller is the racket
  const l = new ControllerWatch();
  for (let i = 0; i < Math.ceil(MISSING_SEC / DT) + 2; i++) l.update(DT, { hands: { left: null, right: {} }, handSources: 0 }, 'left');
  assert.equal(l.problem, 'racket');
  assert.match(l.message, /left controller/);
});

test('XRInput: bare-hand sources (no gamepad) are counted, never used as a controller', () => {
  const input = new XRInput();
  const log = [];
  const hand = { handedness: 'right', gamepad: null, gripSpace: {}, targetRaySpace: {}, profiles: ['generic-hand'] };
  input.update(fakeFrame([fakeSource('left', log), hand]), {});
  assert.equal(input.handSources, 1);
  assert.equal(input.hands.right, null);
  assert.ok(input.hands.left);
});

// ------------------------------------------------------ the default grip

// Meta's own emulator (iwer 2.9.0, configs/controller/meta.js) places the
// Touch Plus grip space relative to the target ray with these matrices
// (column-major): grip -Z is the handle, 45 deg above the pointing ray.
const IWER_GRIP = {
  right: [0.9925461411476135, -2.6238110351073374e-8, 0.12186934053897858, 0, -0.0861746147274971, 0.7071067690849304, 0.7018360495567322, 0, -0.08617465943098068, -0.7071067094802856, 0.701836109161377, 0, 0, 0, 0, 1],
  left: [0.9925461411476135, 1.0736208366779465e-8, -0.12186933308839798, 0, 0.08617459982633591, 0.70710688829422, 0.7018360495567322, 0, 0.08617466688156128, -0.7071067094802856, 0.7018362283706665, 0, 0, 0, 0, 1],
};

test('default grip on a Touch Plus pointing ahead: the racket leans 20 deg up from the ray, face square, mirrored for the left hand', async () => {
  const { mountPose } = await import('../src/racket/racketRig.js');
  const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
  const trims = { rollDeg: DEFAULT_SETTINGS.gripRollDeg, pitchDeg: DEFAULT_SETTINGS.gripPitchDeg, offsetMm: DEFAULT_SETTINGS.gripOffsetMm };
  const out = {};
  for (const hand of ['right', 'left']) {
    const qGrip = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(IWER_GRIP[hand]));
    const q = qGrip.multiply(mountPose(hand, trims).quaternion); // the ray points along -z, up +y
    const shaft = V(0, 1, 0).applyQuaternion(q);
    const face = V(0, 0, hand === 'left' ? 1 : -1).applyQuaternion(q); // the forehand (palm) face
    out[hand] = { elev: Math.asin(shaft.y) * (180 / Math.PI), yaw: Math.atan2(shaft.x, -shaft.z) * (180 / Math.PI), face };
    assert.ok(shaft.z < -0.9, `${hand}: the racket points ahead with the hand`);
    assert.ok(out[hand].elev > 10 && out[hand].elev < 35, `${hand}: ${out[hand].elev.toFixed(1)} deg above the ray (a handshake grip, not a hammer's 45)`);
    assert.ok(Math.abs(face.y) < 0.02, `${hand}: the face is square (vertical), ${face.y.toFixed(3)}`);
    assert.ok(Math.abs(face.x) > 0.95, `${hand}: the forehand face is the palm side`);
  }
  assert.ok(Math.abs(out.right.elev - out.left.elev) < 1e-3 && Math.abs(out.right.yaw + out.left.yaw) < 1e-3, 'left-handed parity');
  assert.ok(Math.sign(out.right.face.x) === -Math.sign(out.left.face.x));
});
