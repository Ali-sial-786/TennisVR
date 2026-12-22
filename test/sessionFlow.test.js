// The headset session's plumbing in main.js, through the modules it uses:
// the frame guard (a frame handler that throws every frame still leaves the
// world drawn, and the error reaches the headset), the overlay pause
// (visible-blurred pauses without the menu, "Ready…" for a second after),
// the Session report's own numbers (SessionStats), and instructions held to
// the legibility standard (the key line >= 1.6 deg).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { ErrorLog, runFrame, ERROR_TEXT } from '../src/app/frameGuard.js';
import { VisibilityPause, READY_S } from '../src/app/visibility.js';
import { SessionStats } from '../src/app/sessionStats.js';
import { Diagnostics } from '../src/game/diag.js';
import { TennisGame } from '../src/game/game.js';
import { NEAR, FAR } from '../src/core/constants.js';

installFakeDom();
const { Presenter, SERVE_HINTS, EASY_TOSS_HINT, EASY_TOSS_SUB } = await import('../src/game/presenter.js');
const { CALLOUT, instructionParts, paintInstruction, CAP_RATIO } = await import('../src/ui/callout.js');
const { WARMUP } = await import('../src/ui/tutorial.js');
const DEG = Math.PI / 180;

test('a frame handler that throws every frame: the world is still drawn every frame, the error is kept for the headset', () => {
  const firsts = [];
  const log = new ErrorLog({ onFirst: (err, text) => firsts.push(text) });
  const game = new TennisGame({ seed: 3, nearPlayer: 'ai', difficulty: 'pro' });
  let renders = 0;
  let steps = 0;
  // the logic steps the game, then hits a bug (every frame)
  const logic = (dt) => {
    game.step(dt, null);
    steps++;
    const broken = null;
    return broken.position.x;
  };
  const render = () => renders++;
  for (let i = 0; i < 200; i++) runFrame(logic, render, log, 1 / 72);
  assert.equal(renders, 200, 'drawn every frame (it froze when one try held both)');
  assert.equal(steps, 200);
  assert.equal(log.count, 200);
  assert.equal(firsts.length, 1, 'logged once');
  assert.match(log.last, /^TypeError: Cannot read properties of null/);
  assert.ok(log.last.length <= ERROR_TEXT);
  assert.match(log.first, /TypeError/);
  // round 8: the player reads words and the way out, never the error (it is in the report's Details)
  assert.equal(log.line(), 'Something went wrong · Match › Restart match');
  assert.doesNotMatch(log.line(), /TypeError/);
  assert.equal(log.logicStreak, 200, 'the failed logic frames in a row (main.js restarts the game at ERROR_RESTART.frames)');
  // a render that throws never stops the next frame's logic
  const log2 = new ErrorLog();
  let logic2 = 0;
  for (let i = 0; i < 10; i++)
    runFrame(
      () => logic2++,
      () => {
        throw new Error('context lost');
      },
      log2,
    );
  assert.equal(logic2, 10);
  assert.equal(log2.last, 'Error: context lost');
  // a long message is cut for the panel
  const log3 = new ErrorLog();
  log3.report(new RangeError('x'.repeat(200)));
  assert.equal(log3.last.length, ERROR_TEXT);
  assert.ok(log3.last.endsWith('…'));
  log3.report('a string');
  assert.equal(log3.last, 'a string');
  log3.reset();
  assert.equal(log3.line(), '');
});

test('a system overlay pauses the game without opening the menu; play waits READY_S after it goes', () => {
  const v = new VisibilityPause();
  assert.equal(v.paused, false);
  assert.equal(v.set('visible-blurred'), null);
  assert.ok(v.paused && v.hidden);
  for (let i = 0; i < 300; i++) v.update(1 / 72);
  assert.ok(v.paused, 'paused for as long as the overlay is up');
  assert.equal(v.set('visible'), 'ready', '"Ready…"');
  assert.ok(v.paused && !v.hidden);
  for (let t = 0; t < READY_S - 0.1; t += 1 / 72) v.update(1 / 72);
  assert.ok(v.paused, 'still getting ready');
  for (let i = 0; i < 10; i++) v.update(1 / 72);
  assert.equal(v.paused, false, 'the ball moves again after a second');
  assert.equal(v.set('visible'), null, 'no ready without an overlay');
  v.set('hidden');
  v.set('visible-blurred');
  assert.equal(v.overlays, 2);
  assert.equal(v.set('visible'), 'ready');
  v.reset();
  assert.equal(v.paused, false);
  assert.equal(READY_S, 1);
});

test('"Ready…" shows at once over a paused rally, on real time, and nothing else is painted for it in play', () => {
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR });
  p.setGame(game);
  p.vr = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  p.update(1 / 72, camera, null);
  p.callout.show('OUT'); // a call already up
  game.state = 'live';
  game.ballHeld = null;
  game.ballInPlay = true;
  game.paused = true; // the overlay's pause
  p.callout.show('Ready…', { big: true, force: true, seconds: READY_S + 0.25 });
  for (let i = 0; i < 20; i++) p.update(0, camera, null, camera, 1 / 72); // main.js: dt 0 while paused, the real frame time for the hands
  assert.equal(p.callout.current.text, 'Ready…');
  assert.ok(p.callout.material.opacity > 0.9, `shown (${p.callout.material.opacity.toFixed(2)})`);
  for (let i = 0; i < 72 * 1.5; i++) p.update(0, camera, null, camera, 1 / 72);
  // (round 8 integration: the match card "Ready…" cut is a card, so it comes back after it; the call it cut is stale)
  assert.notEqual(p.callout.current && p.callout.current.text, 'Ready…', 'gone after its second');
  assert.ok(!p.callout.current || p.callout.current.card, 'only the card it cut comes back');
});

test('SessionStats: the frame rate, late frames, points, eyes, racket angle; into the diagnostics only on flush; nothing per frame', () => {
  const d = new Diagnostics();
  const s = new SessionStats(d);
  // 10 s at 72 Hz, one frame in 20 late (40 ms), 2 s under an overlay (not counted)
  for (let i = 0; i < 720; i++) s.frame(i % 20 === 0 ? 0.04 : 1 / 72, false, 1 / 72);
  for (let i = 0; i < 144; i++) s.frame(1 / 72, true, 1 / 72);
  assert.equal(d.value('frame.hz'), undefined, 'nothing written yet');
  s.events([{ type: 'decision', decision: { type: 'point', winner: NEAR } }, { type: 'decision', decision: { type: 'fault' } }, { type: 'decision', decision: { type: 'point', winner: FAR } }, { type: 'decision', decision: { type: 'point', winner: NEAR } }], true);
  const q = new THREE.Quaternion();
  const input = {
    head: { tracked: true, position: new THREE.Vector3(0, 1.64, 0) },
    handSources: 1,
    hands: {
      left: { source: { profiles: ['meta-quest-touch-plus', 'generic-trigger'] } },
      right: { source: { profiles: ['meta-quest-touch-plus'] }, grip: { valid: true, quaternion: q.clone() }, aim: { valid: true, quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -40 * DEG) } },
    },
  };
  // the racket's shaft (+Y) tilted 30 deg above level, pointing ahead
  const m = new THREE.Matrix4().makeRotationX(-60 * DEG);
  const game = { state: 'ready', racket: { valid: true, pose: { matrix: m } } };
  for (let i = 0; i < 72 * 3; i++) s.sample(1 / 72, input, input.hands.right, game);
  s.flush({ count: 2, last: 'TypeError: x' }, 0.3);
  assert.ok(Math.abs(d.value('frame.hz') - 720 / (684 / 72 + 36 * 0.04)) < 0.01, `${d.value('frame.hz')}`);
  assert.ok(Math.abs(d.value('frame.late') - 5) < 1e-9, '5 % late');
  assert.deepEqual([d.value('points.won'), d.value('points.lost')], [2, 1]);
  assert.ok(Math.abs(d.value('body.eye') - 1.64) < 1e-6);
  assert.equal(d.value('body.floorFix'), 0.3);
  assert.equal(d.value('pad.left.profile'), 'meta-quest-touch-plus');
  assert.equal(d.value('pad.hands'), 1);
  assert.deepEqual([d.value('err.count'), d.value('err.last')], [2, 'TypeError: x']);
  assert.ok(Math.abs(d.stat('racket.angle').median - 30) < 0.01, `${d.stat('racket.angle').median}`);
  assert.ok(Math.abs(d.stat('racket.rayDeg').median - 40) < 0.01, `${d.stat('racket.rayDeg').median}`);
  assert.equal(d.stat('racket.angle').n, 3, 'once a second');
  assert.ok(d.value('session.minutes') > 0.19 && d.value('session.minutes') < 0.25);
  s.reset();
  assert.equal(d.get('frame.hz'), 0);
  assert.equal(d.value('frame.hz'), undefined, 'a new session starts empty');
});

test('SessionStats: frame() and sample() allocate nothing', () => {
  const script = `
    import * as THREE from 'three';
    const { SessionStats } = await import('./src/app/sessionStats.js');
    const { Diagnostics } = await import('./src/game/diag.js');
    const d = new Diagnostics();
    const s = new SessionStats(d);
    const input = { head: { tracked: true, position: new THREE.Vector3(0, 1.6, 0) }, handSources: 0, hands: { left: null, right: null } };
    const game = { state: 'live' };
    const ev = [{ type: 'bounce' }];
    for (let i = 0; i < 20000; i++) { s.frame(1 / 72, false, 1 / 72); s.sample(1 / 72, input, null, game); s.events(ev, true); }
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    let best = Infinity;
    for (let k = 0; k < 5; k++) {
      upd(); const h0 = buf[I];
      for (let i = 0; i < 50000; i++) { s.frame(1 / 72, false, 1 / 72); s.sample(1 / 72, input, null, game); s.events(ev, true); }
      upd(); const h1 = buf[I];
      if (h1 >= h0) best = Math.min(best, (h1 - h0) / 50000);
    }
    console.log(JSON.stringify({ perFrame: best }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '--max-semi-space-size=64', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { perFrame } = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(perFrame < 8, `${perFrame.toFixed(2)} B per frame`);
});

// ------------------------------------------------- instructions: legible --

// cap height (deg) of `px` on a canvas `canvasW` px wide shown `widthM` wide `d` m away
const capDeg = (px, canvasW, widthM, d) => Math.atan((px * CAP_RATIO * widthM) / canvasW / d) / DEG;

test('instructions in the first two minutes: the key line >= 1.6 deg, the rest >= 1 deg, nearer eye level than a call', () => {
  const H = CALLOUT.hint;
  const W = CALLOUT.canvas.hintW; // (round 8: the instructions' own 640 px canvas)
  assert.ok(capDeg(CALLOUT.font.key, W, H.width, H.dist) >= 1.6, `serve hint / note key line ${capDeg(CALLOUT.font.key, W, H.width, H.dist).toFixed(2)} deg`);
  assert.ok(capDeg(CALLOUT.font.body, W, H.width, H.dist) >= 1.0, `under it ${capDeg(CALLOUT.font.body, W, H.width, H.dist).toFixed(2)} deg`);
  // round 8: every line a player reads >= 1.2 deg (2 atan(h / 2d), cap height 0.71 em)
  const cap2 = (px) => (2 * Math.atan((px * CAP_RATIO * H.width) / W / 2 / H.dist)) / DEG;
  assert.ok(cap2(CALLOUT.font.body) >= 1.2, `the lines under the key ${cap2(CALLOUT.font.body).toFixed(2)} deg`);
  assert.ok(H.dropDeg < CALLOUT.dropDeg, 'nearer eye level than the calls');
  assert.ok(H.dropDeg >= 6, 'still below the eyes (the toss and the far court are above)');
  assert.ok((2 * Math.atan(H.width / 2 / H.dist)) / DEG < 30, 'not wider than ~30 deg');
  // the warm-up panel (tutorial.js)
  const wk = capDeg(WARMUP.font.key, WARMUP.canvas.w, WARMUP.width, WARMUP.dist);
  assert.ok(wk >= 1.6, `warm-up key line ${wk.toFixed(2)} deg`);
  assert.ok(capDeg(WARMUP.font.body, WARMUP.canvas.w, WARMUP.width, WARMUP.dist) >= 1.0);
  // the old serve hint was ~0.9 deg, 17 deg down: the new one is twice the size
  assert.ok(capDeg(CALLOUT.font.key, W, H.width, H.dist) > capDeg(CALLOUT.font.note, CALLOUT.canvas.labelW, CALLOUT.labelW, CALLOUT.dist), 'bigger than a caption note');
  // every serve hint and note fits its canvas: the key line in at most two lines, the rest in four
  const g = fakeCanvas().getContext('2d');
  for (const [k, text] of Object.entries(SERVE_HINTS)) {
    const parts = instructionParts(text);
    assert.ok(parts.key && parts.body, `${k}: a key line and the rest`);
    const { keys, rest } = paintInstruction(g, parts, '#fff');
    assert.ok(keys.length <= 2 && rest.length <= (keys.length > 1 ? 3 : 4), `${k}: ${keys.length} + ${rest.length} lines`);
    assert.ok(keys.length === 1, `${k}: the key line on one line ("${parts.key}")`);
  }
  for (const [key, body] of [
    [EASY_TOSS_HINT, EASY_TOSS_SUB],
    ['Height set for you', 'Your floor looked off. Change it in Settings › Controls › Movement & comfort.'],
    ['Graphics adjusted', 'Lowered a step for a smooth frame rate: B / Y › Settings › Graphics.'],
    ['Something went wrong', 'If play stops: B / Y › Match › Restart match'],
    ['Match restarted', 'After an error. Your session goes on; Help › Your session › Details has it.'],
    ['Ready…', 'Play goes on in a moment.'],
    ['CHALLENGE?', 'PRESS A / X  ·  3 LEFT'],
  ]) {
    const { keys, rest } = paintInstruction(g, { key, body }, '#fff');
    assert.ok(keys.length === 1 && rest.length <= 3, `"${key}": ${keys.length} + ${rest.length} lines`);
  }
});

test('the serve hint and the big notes: their own canvases (warmGPU uploads them), placed at the instruction size', () => {
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right', assist: 'easy' } });
  const c = p.callout;
  assert.ok(c.material.userData.textures.includes(c.hintTexture) && c.material.userData.textures.includes(c.noteTexture));
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  c.show(c.hintText, { small: true, seconds: 600 });
  c.update(1 / 72, camera, false);
  assert.equal(c.material.map, c.hintTexture);
  assert.ok(Math.abs(c.mesh.scale.x - CALLOUT.hint.width) < 1e-9);
  const o = c.object3D.position;
  const down = Math.atan2(camera.position.y - o.y, Math.hypot(o.x - camera.position.x, o.z - camera.position.z)) / DEG;
  assert.ok(Math.abs(down - CALLOUT.hint.dropDeg) < 0.5, `${down.toFixed(1)} deg below the eyes`);
  c.clear();
  const paints = c.paints;
  c.show(EASY_TOSS_HINT, { big: true, sub: EASY_TOSS_SUB });
  c.update(1 / 72, camera, false);
  assert.equal(c.material.map, c.noteTexture);
  assert.equal(c.paints, paints + 1, 'a big note paints its canvas when it starts (between serves)');
  // the game's own "still waiting to serve" prompt (a call with prompt: true) is drawn as an instruction too
  c.clear();
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR, assist: 'easy' });
  p.setGame(game);
  p.vr = true;
  p.update(1 / 72, camera, null);
  c.clear();
  for (const text of ['To serve: press either trigger (your index finger)', 'To serve: hold the ball-hand trigger, lift, let go']) {
    game.events.push({ type: 'call', text, sub: '', tone: 'info', seconds: 4, prompt: true });
    p.update(1 / 72, camera, null);
    const cur = c.current;
    assert.ok(cur && cur.big, `${text}: big`);
    assert.match(cur.text, /^(Press|Hold) /);
    assert.equal(cur.sub, 'To serve');
    const { keys } = paintInstruction(fakeCanvas().getContext('2d'), { key: cur.text, body: cur.sub }, '#fff');
    assert.ok(keys.length <= 2, `${cur.text}: ${keys.length} key lines`);
    c.clear();
  }
});
