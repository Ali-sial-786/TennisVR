// The warm-up lesson (src/ui/tutorial.js): its steps tick off from what the
// game really reports, played by RobotHuman through the real human pipeline
// on the real practice modes; skipping, the end, the panel's legibility and
// its no-upload-in-a-rally rule. Canvases are stubbed (helpers/fakeDom.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { Warmup, WARMUP, WARMUP_STEPS, stepText, successText } from '../src/ui/tutorial.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { NEAR } from '../src/core/constants.js';

installFakeDom();

const DEG = Math.PI / 180;

// The lesson on a real game, with main.js's actions.
function setup({ hand = 'right', assist = 'full', seed = 11 } = {}) {
  const game = new TennisGame({ seed, mode: 'match', difficulty: 'rookie', assist, hand, firstServer: NEAR });
  const rig = new THREE.Group();
  const shell = new HumanShell(rig, { settings: { hand } });
  const robot = new RobotHuman({ seed: seed + 100, hand });
  const log = { modes: [], sides: [], cheers: [], finish: [] };
  const w = new Warmup({
    canvas: fakeCanvas(),
    actions: {
      setMode(m) {
        log.modes.push(m);
        if (game.mode !== m) game.configure({ mode: m });
      },
      feedSide(s) {
        log.sides.push(s);
        game.far.opponentHanded = s < 0 ? (hand === 'left' ? 'right' : 'left') : hand;
      },
      cheer: (id) => log.cheers.push(id),
      finish: (r) => log.finish.push(r),
    },
  });
  const camera = new THREE.PerspectiveCamera(90, 1, 0.03, 250);
  const f = { game, head: null, rigYaw: 0, spawning: false, trigger: false, camera };
  const dt = 1 / 72;
  // one headset frame, the order main.js uses
  const frame = (trigger = false) => {
    const xr = robot.update(dt, game, shell);
    const inp = shell.update(dt, xr, game);
    game.paused = w.holding;
    const from = game.events.length;
    game.step(dt, inp);
    robot.observe(game.events, from);
    w.observe(game.events, inp.head);
    camera.position.copy(inp.head.position);
    camera.quaternion.copy(inp.head.quaternion);
    camera.updateMatrixWorld();
    f.head = inp.head;
    f.rigYaw = rig.rotation.y;
    f.trigger = trigger;
    w.update(dt, f);
    game.events.length = 0;
    return inp;
  };
  return { game, rig, shell, robot, w, log, frame, f, camera };
}

test('warm-up: welcome, move, turn, serve, forehand, backhand, done, ticked off by real play', () => {
  const s = setup();
  const { w, log, frame, rig, game } = s;
  w.start({ hand: 'right', assist: 'full', turnMode: 'snap', next: 'your match against Beginner · Pemberton' });
  assert.equal(w.active, true);
  assert.equal(w.step, 'welcome');
  assert.equal(game.mode, 'rally', 'the lesson stands on the practice court');
  for (let i = 0; i < 72; i++) frame();
  assert.ok(w.holding, 'nothing is fed while you read');
  assert.equal(w.step, 'welcome', 'it waits for a trigger');
  frame(true);
  assert.equal(w.step, 'move');
  // walk: move the rig 1 m sideways (Locomotion's job; the lesson only measures)
  for (let i = 0; i < 10; i++) frame();
  rig.position.x += 1.0;
  frame();
  assert.equal(w.phase, 'success', 'a metre is enough');
  assert.deepEqual(log.cheers, ['move']);
  for (let i = 0; i < 72 * 2.5 && w.step === 'move'; i++) frame();
  assert.equal(w.step, 'turn');
  for (let i = 0; i < 10; i++) frame();
  rig.rotation.y += 45 * DEG;
  frame();
  assert.equal(w.phase, 'success');
  for (let i = 0; i < 72 * 2.5 && w.step === 'turn'; i++) frame();
  assert.equal(w.step, 'serve');
  assert.equal(game.mode, 'serve');
  assert.equal(w.holding, false, 'the serve is yours to start');
  // the robot serves; the step ticks off on the serve's speed
  let t = 0;
  while (w.step === 'serve' && t < 60) {
    frame();
    t += 1 / 72;
  }
  assert.equal(w.step, 'forehand', `the serve step ended (after ${t.toFixed(1)} s, ${w.fails} fails)`);
  assert.ok(log.cheers.includes('serve'));
  assert.equal(game.mode, 'rally');
  assert.equal(game.far.opponentHanded, 'right', 'fed to the forehand');
  t = 0;
  while (w.step === 'forehand' && t < 90) {
    frame();
    t += 1 / 72;
  }
  assert.equal(w.step, 'backhand', `the forehand step ended (after ${t.toFixed(1)} s)`);
  assert.equal(game.far.opponentHanded, 'left', 'the partner now feeds your backhand');
  s.robot.opts.backhands = true; // a person told to hit a backhand would
  t = 0;
  while (w.step === 'backhand' && t < 120) {
    frame();
    t += 1 / 72;
  }
  assert.ok(log.cheers.includes('backhand'), `the backhand step ended by a backhand (after ${t.toFixed(1)} s, ${w.fails} forehands or misses)`);
  assert.ok(!w.passedSteps.includes('backhand'), `a real backhand ticked it off (${w.forehands} forehands)`);
  assert.equal(w.step, 'done');
  for (let i = 0; i < 72; i++) frame();
  frame(true);
  assert.equal(w.active, false);
  assert.deepEqual(log.finish, ['done']);
  assert.equal(game.far.opponentHanded, 'right', 'the partner is put back');
  assert.ok(log.cheers.includes('forehand'));
});

test('warm-up: a backhand is told from a forehand by the side of the body', () => {
  const s = setup();
  const head = { position: new THREE.Vector3(0, 1.7, 12.9), quaternion: new THREE.Quaternion() }; // facing the net (-z)
  for (const [hand, x, want] of [
    ['right', 0.6, 1],
    ['right', -0.5, -1],
    ['left', -0.6, 1],
    ['left', 0.5, -1],
  ]) {
    s.w.ctxText.hand = hand;
    assert.equal(s.w._side(new THREE.Vector3(x, 1, 12), head), want, `${hand} ${x}`);
  }
  // turned round to face the side wall: still relative to the head
  const turned = { position: head.position, quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 90 * DEG) }; // facing -x
  s.w.ctxText.hand = 'right';
  assert.equal(s.w._side(new THREE.Vector3(-1, 1, 12.9 - 0.6), turned), 1, 'right of a player facing -x is -z');
});

test('warm-up: the backhand is told by the racket face; forehands on that step get a tip, then let you go on', () => {
  const s = setup();
  const { w, log, frame } = s;
  w.start({ hand: 'right' });
  for (let i = 0; i < 5; i++) w.skipStep(); // to the backhand step
  assert.equal(w.step, 'backhand');
  const head = { position: new THREE.Vector3(0, 1.7, 12.9), quaternion: new THREE.Quaternion() };
  const hit = (x, face) => ({ type: 'hit', human: true, serve: false, dead: false, speed: 15, position: new THREE.Vector3(x, 1, 12.3), face });
  // the right hand's palm (forehand) face is racket -Z: a backhand meets the ball on +Z,
  // whichever side of the body it was on (a beginner's backhand is often in front)
  assert.equal(w.stroke(hit(0.3, 1), head), -1, 'back of the racket, on the racket side: a backhand');
  assert.equal(w.stroke(hit(-0.5, -1), head), 1, 'palm face, across the body: a forehand');
  assert.equal(w.stroke(hit(-0.5, 0), head), -1, 'a frame-edge hit goes by the side of the body');
  w.ctxText.hand = 'left';
  assert.equal(w.stroke(hit(-0.3, -1), head), -1, 'left hand: the palm face is +Z');
  w.ctxText.hand = 'right';
  // running round it: a forehand shows the "that was a forehand" tip at once
  w.observe([hit(0.6, -1)], head);
  assert.equal(w.phase, 'try');
  assert.equal(w.forehands, 1);
  assert.ok(w._tipTime > 0, 'the tip shows after one forehand');
  frame();
  assert.ok(w._shown.tip);
  w.observe([{ type: 'feed' }, hit(0.6, -1)], head);
  assert.equal(w.phase, 'try');
  // the third forehand lets you go on, marked as passed (not as a backhand)
  w.observe([{ type: 'feed' }, hit(0.6, -1)], head);
  assert.equal(w.phase, 'success');
  assert.deepEqual(w.passedSteps, ['backhand']);
  assert.ok(log.cheers.includes('backhand'));
  // a real backhand on a fresh step is a plain success
  w.start({ hand: 'right' });
  for (let i = 0; i < 5; i++) w.skipStep();
  w.observe([hit(0.2, 1)], head);
  assert.equal(w.phase, 'success');
  assert.deepEqual(w.passedSteps, []);
});

test('warm-up panel: beside you on the off-hand side, on the racket side for the backhand step', () => {
  const s = setup();
  const { w, f } = s;
  w.start({ hand: 'right' });
  f.head = { position: new THREE.Vector3(0, 1.7, 12.9), quaternion: new THREE.Quaternion() };
  s.camera.position.copy(f.head.position);
  s.camera.quaternion.identity();
  s.camera.updateMatrixWorld();
  const side = () => Math.sign(w.object3D.position.x - f.head.position.x); // facing -z: +x is your right
  w.update(1 / 72, f);
  assert.equal(side(), -1, 'a right-hander reads it on the left');
  for (let i = 0; i < 5; i++) w.skipStep();
  assert.equal(w.step, 'backhand');
  for (let i = 0; i < 72 * 2; i++) w.update(1 / 72, f);
  assert.equal(side(), 1, 'the backhand step: on the right, away from the ball');
});

test('warm-up: A / X skips a step, End warm-up stops it, a failing step shows its tip', () => {
  const s = setup({ assist: 'off' });
  const { w, log, frame } = s;
  w.start({ hand: 'right', assist: 'off' });
  frame(true);
  assert.equal(w.step, 'welcome', 'a trigger already down when it starts does not skip the welcome');
  for (let i = 0; i < 50; i++) frame();
  frame(true);
  assert.equal(w.step, 'move');
  w.skipStep();
  assert.equal(w.step, 'turn');
  assert.deepEqual(w.skipped, ['move']);
  w.skipStep();
  assert.equal(w.step, 'serve');
  // two dropped tosses: the tip
  w.observe([{ type: 'tossRetry', by: NEAR }]);
  assert.equal(w._tipTime, 0);
  w.observe([{ type: 'tossRetry', by: NEAR }]);
  assert.ok(w._tipTime > 0, 'the tip shows after two misses');
  frame();
  assert.ok(w._shown.tip, 'painted');
  w.stop('skipped');
  assert.equal(w.active, false);
  assert.deepEqual(log.finish, ['skipped']);
  assert.equal(w.holding, false);
});

test('warm-up: the words follow the hand, the Play style and the turn mode', () => {
  assert.match(stepText('move', { hand: 'right' }).body, /left thumbstick/);
  assert.match(stepText('move', { hand: 'left' }).body, /right thumbstick/);
  assert.match(stepText('turn', { hand: 'right', turnMode: 'smooth' }).body, /Push the right/);
  assert.match(stepText('serve', { hand: 'right', assist: 'full' }).body, /Click its trigger/);
  assert.match(stepText('serve', { hand: 'right', assist: 'off' }).body, /Lift it and let go/);
  assert.match(stepText('backhand', { hand: 'left' }).body, /right side/);
  assert.match(stepText('done', { next: 'Rally practice' }).body, /Next: Rally practice/);
  assert.match(successText('serve', '112 km/h').body, /112 km\/h/);
  for (const id of WARMUP_STEPS) assert.ok(stepText(id, {}).title, id);
});

test('warm-up panel: text >= 1 deg at its distance, one draw call, no repaint in a rally', () => {
  // legibility: canvas px per degree at the panel's distance
  const deg = (2 * Math.atan(WARMUP.width / 2 / WARMUP.dist)) / DEG;
  const pxPerDeg = WARMUP.canvas.w / deg;
  const capDeg = (px) => (px * 0.71) / pxPerDeg;
  assert.ok(capDeg(WARMUP.font.body) >= 0.95, `body ${capDeg(WARMUP.font.body).toFixed(2)} deg`);
  assert.ok(capDeg(WARMUP.font.title) >= 1.5, `title ${capDeg(WARMUP.font.title).toFixed(2)} deg`);
  assert.ok(capDeg(WARMUP.font.footer) >= 0.75, `footer ${capDeg(WARMUP.font.footer).toFixed(2)} deg`);
  assert.ok(deg < 32, `${deg.toFixed(1)} deg wide`);

  const s = setup();
  const { w, game, frame } = s;
  let meshes = 0;
  w.object3D.traverse((o) => (meshes += o.isMesh ? 1 : 0));
  assert.equal(meshes, 1, 'one draw call');
  assert.equal(w.material.depthTest, true, 'your racket and hands draw in front of it');
  assert.equal(w.texture.generateMipmaps, false);
  w.start({ hand: 'right' });
  for (let i = 0; i < 4; i++) w.skipStep(); // welcome, move, turn, serve
  assert.equal(w.step, 'forehand');
  s.f.head = { position: new THREE.Vector3(0, 1.7, 12.9), quaternion: new THREE.Quaternion() };
  for (let i = 0; i < 72 * 3; i++) w.update(1 / 72, s.f);
  assert.equal(w.holding, false, 'the read time is over');
  const opaque = w.material.opacity;
  // a success during a live ball: no paint until the ball is dead
  const paints = w.paints;
  game.paused = false;
  game.state = 'live';
  w._success('x');
  for (let i = 0; i < 30; i++) w.update(1 / 72, s.f);
  assert.equal(w.paints, paints, 'no upload while the ball is live');
  assert.equal(w.step, 'forehand', 'and no step change');
  assert.ok(w.material.opacity < 0.3 && opaque > 0.9, `a ghost while the ball is live (${w.material.opacity.toFixed(2)})`);
  game.state = 'pointOver';
  game.ballInPlay = false;
  w.update(1 / 72, s.f);
  assert.equal(w.paints, paints + 1, 'painted once it is safe');
  assert.equal(w._shown.phase, 'success');
  for (let i = 0; i < 72 * (WARMUP.successS + 0.2); i++) w.update(1 / 72, s.f);
  assert.equal(w.step, 'backhand', 'the tick shows, then the next step');
});

test('warm-up: update and observe make no garbage beyond a few boxed numbers', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = `
    import * as THREE from 'three';
    import { installFakeDom, fakeCanvas } from './test/helpers/fakeDom.js';
    installFakeDom();
    const { Warmup } = await import('./src/ui/tutorial.js');
    const { TennisGame } = await import('./src/game/game.js');
    const game = new TennisGame({ seed: 3, mode: 'rally' });
    const w = new Warmup({ canvas: fakeCanvas(), actions: {} });
    w.start({ hand: 'right' });
    w.skipStep(); // move
    const cam = new THREE.PerspectiveCamera();
    cam.updateMatrixWorld();
    const head = { position: new THREE.Vector3(0, 1.7, 12.9), quaternion: new THREE.Quaternion() };
    const f = { game, head, rigYaw: 0, spawning: false, trigger: false, camera: cam };
    const ev = [{ type: 'bounce' }];
    w._tipTime = 1; // the tip has shown (a paint allocates; it happens once)
    for (let i = 0; i < 2000; i++) { w.update(1 / 72, f); w.observe(ev, head); }
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    // the lowest of five windows (a collection inside a window reads as less, never more)
    let best = Infinity;
    for (let k = 0; k < 5; k++) {
      upd(); const h0 = buf[I];
      for (let i = 0; i < 20000; i++) { w.update(1 / 72, f); w.observe(ev, head); }
      upd(); const h1 = buf[I];
      if (h1 >= h0) best = Math.min(best, (h1 - h0) / 20000);
    }
    console.log(JSON.stringify({ perCall: best }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '--max-semi-space-size=64', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { perCall } = JSON.parse(r.stdout.trim().split('\n').pop());
  // the panel's pose stores a few doubles a frame, which V8 boxes (16 B
  // each, as everywhere in three); nothing else
  assert.ok(perCall <= 64, `${perCall.toFixed(2)} B per frame`);
});
