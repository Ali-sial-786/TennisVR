// Round 8 integration: the fixes for the two round 8 reviews (the headset
// experience, A; the logic, B). Each test names its item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';

installFakeDom();
const { HumanShell } = await import('../src/game/humanShell.js');
const { FadeScreen, RoomMarker, BLINK_MAX_DARK, ROOM_MARKER } = await import('../src/player/comfort.js');
const { RacketRig, gripPoseForRacket, LONG_FRAME } = await import('../src/racket/racketRig.js');
const { NEAR, FAR } = await import('../src/core/constants.js');
const { OkButton, OK, swallowMenuPress } = await import('../src/app/okButton.js');
const { Callout, CAPTION_CLASS, NOTICE, MIN_HOLD } = await import('../src/ui/callout.js');
const { ControllerWatch, PauseHold, PAUSE_HOLD } = await import('../src/player/controllerWatch.js');
const { TennisGame } = await import('../src/game/game.js');
const { SessionMode } = await import('../src/app/sessionChoices.js');
const { SessionStats } = await import('../src/app/sessionStats.js');
const { Diagnostics } = await import('../src/game/diag.js');
const { Presenter, PRACTISE_FOOTER, DRILL_CARD_FOOTER } = await import('../src/game/presenter.js');

const MAIN = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DT = 1 / 72;
const camera = () => {
  const c = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  c.position.set(0, 1.7, 12.3);
  c.updateMatrixWorld();
  return c;
};

// ------------------------------------------------------------ A1 blink --

function blinkWorld() {
  const racket = new RacketRig({ filter: false });
  const game = { time: 0, paused: false, spawnRequest: null, playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 }, rigJumped() { racket.reset(); }, spawnDone() {}, wantComfort() {}, assist: 'easy', difficulty: 'rookie', nearIsHuman: true, state: 'live', lastHitBy: FAR, ballHeld: null, toss: { holding: false }, comfort: { ready: true, x: 2.5, z: 12.3, version: 1, at: 2.6 }, ball: { active: true, state: { position: V(0, 1, -8), velocity: V(0, 0, 9) } }, racket, stats: { humanHits: 0 } };
  const fade = new FadeScreen(null);
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: 'autoBlink' }, fade });
  shell.rig.position.set(0, 0, 12.3);
  const mk = () => ({ tracked: false, grip: null, aim: { valid: false }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0 });
  const xr = { head: { position: V(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { right: mk(), left: mk() } };
  return { game, fade, shell, xr };
}

test('A1: an Auto-move blink stopped before its move (the stick, the menu) never leaves the screen dark; a dark blink clears by itself after 0.3 s', () => {
  for (const how of ['stick', 'menu']) {
    const W = blinkWorld();
    let darkAt = -1;
    for (let i = 0; i < Math.round(2 / DT); i++) {
      if (i === 2 && how === 'stick') W.xr.hands.left.stick.x = 0.6;
      if (i === 2 && how === 'menu') W.shell.menuOpen = true;
      if (i === 30) {
        W.xr.hands.left.stick.x = 0;
        W.shell.menuOpen = false;
      }
      W.shell.update(DT, W.xr, W.game);
      W.fade.update(DT);
      if (W.fade.opacity >= 0.99 && darkAt < 0) darkAt = i;
      W.game.time += DT;
    }
    assert.equal(W.fade.opacity, 0, `${how}: clear again`);
    assert.equal(W.fade.blinking, false, how);
  }
  // the backstop: a blink nobody brings back clears after BLINK_MAX_DARK s of real time
  const f = new FadeScreen(null);
  f.blink(0.07);
  let t = 0;
  while (t < 2 && !(f.blinkDark && f.opacity >= 1)) {
    f.update(DT);
    t += DT;
  }
  assert.ok(f.blinkDark, 'dark');
  let dark = 0;
  while (f.opacity >= 1 && dark < 2) {
    f.update(DT);
    dark += DT;
  }
  assert.ok(dark <= BLINK_MAX_DARK + 2 * DT, `dark for ${dark.toFixed(2)} s`);
  for (let i = 0; i < 30; i++) f.update(DT);
  assert.equal(f.opacity, 0);
  // and the menu clears a blink as it opens (the fade's overlay is drawn over the menu)
  assert.match(MAIN, /function openMenu\(\) \{[\s\S]{0,300}if \(fade\.blinking\) fade\.set\(0\)/);
});

// ------------------------------------------------------- A2 menu press --

test('A2 / B1: the press that closed the menu is swallowed until let go (the ready step, the cards, the toss never take it)', () => {
  const hand = (trigger, a = false) => ({ trigger: trigger ? 1 : 0, buttons: { trigger, a }, pressed: { trigger, a } });
  const L = hand(false);
  const R = hand(true); // the laser's Resume click
  assert.equal(swallowMenuPress([L, R]), true, 'still down: swallowed');
  assert.deepEqual([R.pressed.trigger, R.buttons.trigger, R.trigger], [false, false, 0]);
  const R2 = hand(false);
  assert.equal(swallowMenuPress([L, R2, null]), false, 'let go: the latch ends');
  // main.js: set on the frame the menu closed, before the lesson, the OK and the shell read the input
  const i0 = MAIN.indexOf('if (menuAtStart && !menu.isOpen) menuSwallow = true;');
  assert.ok(i0 > 0 && i0 < MAIN.indexOf('const inp = xrShell.update(dt, input, game);') && i0 < MAIN.indexOf('warmup.update(menu.isOpen || vis.paused ? 0 : dt, w);'));
  assert.match(MAIN, /const menuAtStart = menu\.isOpen;/);
});

// ------------------------------------------------------- A3 / B2 court --

test('A3 / B2: stick forward runs toward the net whatever way you stand in your room (physical yaw 0…315°), and a snap turn moves the axis', () => {
  for (let deg = 0; deg < 360; deg += 45) {
    const p = (deg * Math.PI) / 180;
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: 'off' } });
    shell.rig.position.set(0, 0, 14);
    const q = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), p);
    const left = { tracked: false, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, aim: { valid: false } };
    const xr = { head: { position: V(0, 1.7, 0), quaternion: q, yaw: p, tracked: true }, hands: { left, right: null } };
    const game = { time: 0, spawnRequest: { position: V(0, 1.7, 12), yaw: 0, recentre: false }, playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 }, rigJumped() {}, spawnDone() { game.spawnRequest = null; }, wantComfort() {}, assist: 'off', nearIsHuman: true, state: 'ready', lastHitBy: null, ball: { active: false }, racket: null, stats: { humanHits: 0 }, comfort: { ready: false } };
    for (let i = 0; i < 72; i++) shell.update(DT, xr, game);
    assert.ok(Math.abs(shell.loco.headYawWorld()) < 1e-6, `${deg}: the spawn faces the net`);
    left.stick.y = -1;
    for (let i = 0; i < 20; i++) shell.update(DT, xr, game);
    const v = shell.loco.velocity;
    assert.ok(v.z < -3.5 && Math.abs(v.x) < 0.2, `physical yaw ${deg}°: stick forward (${v.x.toFixed(2)}, ${v.z.toFixed(2)}), the net is -z`);
    if (deg === 0) {
      // two snap turns right (90°): forward is now along the baseline, as you face
      left.stick.y = 0;
      for (let i = 0; i < 40; i++) shell.update(DT, xr, game);
      shell.rig.rotation.y -= Math.PI / 2; // (the snaps' sum)
      left.stick.y = -1;
      for (let i = 0; i < 20; i++) shell.update(DT, xr, game);
      assert.ok(shell.loco.velocity.x > 3.5, `after a 90° turn right: (${shell.loco.velocity.x.toFixed(2)}, ${shell.loco.velocity.z.toFixed(2)})`);
    }
  }
});

// -------------------------------------------------- A4 / A5 the caption slot --

test('A4 / A5: the caption slot by class: urgent > card > call > notice; nothing lower cuts higher; notices wait for a quiet gap, get their reading time, are never lost and call onDone once', () => {
  const c = new Callout({ hintText: 'To serve: press the trigger' });
  const cam = camera();
  const run = (s, hold = false) => {
    const seen = [];
    for (let t = 0; t < s; t += DT) {
      c.update(DT, cam, hold);
      const cur = c.current ? c.current.text : null;
      if (cur !== seen.at(-1)) seen.push(cur);
    }
    return seen.filter(Boolean);
  };
  c.gap = 0;
  const done = [];
  // every producer at once, as in a busy moment: a pre-match card, a point call, the score caption (dropped:
  // something is up), the coach's suggestion and two one-time notices, then the room note and the Hawk-Eye prompt
  c.show('MATCH', { card: { title: 'MATCH', rows: [], footer: 'Trigger or A / X  Play' }, seconds: 600 });
  c.show('OUT', { seconds: 1.6 });
  assert.equal(c.show('15–30', { now: true }), false, 'the score caption only into an empty slot');
  c.show("You're ready for more", { big: true, sub: 'Menu › Match › Opponent › Club', priority: 'notice', onDone: () => done.push('coach') });
  c.show('Auto-move now jumps you to the ball with a quick blink', { big: true, sub: 'Easier on the stomach. Prefer gliding? Menu › Auto-move', onDone: () => done.push('blink') });
  c.show('Graphics adjusted', { big: true, sub: 'Lowered a step', seconds: 1, onDone: () => done.push('graphics') });
  c.show('Step back to the middle of your space', { big: true, sub: 'The ring on the floor is the middle.', seconds: 3, priority: 'urgent' });
  assert.deepEqual(c.queue.map((q) => q.cls), [CAPTION_CLASS.urgent, CAPTION_CLASS.call, CAPTION_CLASS.notice, CAPTION_CLASS.notice, CAPTION_CLASS.notice], 'queued by class');
  let seen = run(MIN_HOLD + 0.1);
  assert.deepEqual(seen, ['MATCH', 'Step back to the middle of your space'], 'the room note takes the slot from the card after MIN_HOLD');
  seen = run(3.2);
  assert.equal(c.current && c.current.text, 'MATCH', 'the card comes back after it (the call behind it went stale)');
  c.dismiss(); // (you are ready: the card goes)
  seen = run(0.5);
  // notices: one in this gap, its full reading time
  const words = "You're ready for more Menu › Match › Opponent › Club".split(/\s+/).length;
  const want = Math.max(NOTICE.minS, NOTICE.perWord * words, 4);
  seen = run(want + 0.6);
  assert.deepEqual(seen, ["You're ready for more"], 'one notice, all its time');
  assert.deepEqual(done, ['coach']);
  seen = run(5);
  assert.deepEqual(seen, [], 'no second notice in the same gap');
  c.gap = 1; // (the next point is over)
  // a call during a notice: the notice comes back after it, from the start, in a later gap
  seen = run(0.3);
  assert.equal(c.current && c.current.text, 'Auto-move now jumps you to the ball with a quick blink');
  c.show('FAULT', { seconds: 1.6 });
  seen = run(MIN_HOLD + 0.1);
  assert.equal(c.current && c.current.text, 'FAULT', 'a call cuts a notice');
  run(2);
  assert.equal(done.length, 1, 'the cut notice did not count as read');
  c.gap = 2;
  run(9);
  assert.deepEqual(done, ['coach', 'blink']);
  // not between points, not in the lesson
  c.gap = 3;
  c.quiet = false;
  run(2);
  assert.equal(c.current, null, 'no notice while a point is on');
  c.quiet = true;
  c.lessonActive = true;
  run(2);
  assert.equal(c.current, null, 'no notice in the lesson');
  c.lessonActive = false;
  run(NOTICE.minS + 0.5);
  assert.deepEqual(done, ['coach', 'blink', 'graphics'], 'a 1 s note is up for NOTICE.minS: nothing lost');
  // clear() (the menu opening, a card shown) keeps the notices
  c.gap = 4;
  c.show('Floor looks off', { big: true, sub: 'Measure again', onDone: () => done.push('floor') });
  run(0.5);
  c.clear();
  assert.ok(c.pending('Floor looks off'), 'kept through clear()');
  c.gap = 5;
  run(NOTICE.minS + 1);
  assert.equal(done.at(-1), 'floor');
});

test('A5(d): the slot ages on real time while the game is held by a room check or a card, not while the pause menu is open', () => {
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR });
  p.setGame(game);
  p.vr = true;
  const cam = camera();
  p.update(DT, cam, null);
  p.callout.clear(true);
  game.paused = true; // (a room check)
  p.callout.show('Step back to the middle of your space', { big: true, seconds: 1, priority: 'urgent' });
  for (let i = 0; i < 72 * 1.5; i++) p.update(0, cam, null, cam, DT);
  assert.equal(p.callout.current, null, 'gone after its time with the game held');
  p.menuOpen = true;
  p.callout.show('OUT', { seconds: 1 });
  for (let i = 0; i < 72 * 1.5; i++) p.update(0, cam, null, cam, DT);
  assert.equal(p.callout.current && p.callout.current.text, 'OUT', 'frozen under the menu');
  // main.js: the producers of (e) wait for the lesson to end, the room check for the hand and the stance
  assert.match(MAIN, /perfNotice && !menu\.isOpen && !warmup\.active/);
  assert.match(MAIN, /xrShell\.floorAdjusted && !floorNoted && game\.state === 'ready' && !menu\.isOpen && !warmup\.active/);
  assert.match(MAIN, /R\.active && R\.shown !== roomNoted && !warmup\.active/);
  assert.match(MAIN, /presenter\.callout\.lessonActive = warmup\.active;/);
  assert.match(MAIN, /xrShell\.setupKnown = !\(warmup\.active && warmup\.step === 'ready'\)/);
  // (f) the OK acts on a card that is drawn
  assert.match(MAIN, /waitKey: flow\.await \? \(cardDrawn\(flow\.panel\)/);
  // one-time flags go only once read
  assert.match(MAIN, /onDone: \(\) => \{\s*blinkNoticeDue = false;/);
});

test('A5(g): the coach\'s suggestion at match point is a line on the end screen, not a caption the calls cut', () => {
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR });
  p.setGame(game);
  p.vr = true;
  const cam = camera();
  p.update(DT, cam, null);
  game.events.length = 0;
  game.events.push({ type: 'call', text: "You're ready for more: Menu › Next opponent › Club", sub: "You're ready for more", tone: 'info', seconds: 6, prompt: true, coach: { dir: 'up', key: 'Menu › Next opponent › Club', sub: "You're ready for more", matchOver: true } });
  p.update(DT, cam, null);
  assert.ok(!p.callout.pending('Menu › Next opponent › Club'), 'no caption');
  assert.equal(p._coachEndLine, "You're ready for more: Menu › Next opponent › Club");
  // mid-match: a notice
  game.events.length = 0;
  game.events.push({ type: 'call', text: "You're ready for more: Menu › Match › Opponent › Club", sub: "You're ready for more", tone: 'info', seconds: 6, prompt: true, coach: { dir: 'up', key: 'Menu › Match › Opponent › Club', sub: "You're ready for more" } });
  p.update(DT, cam, null);
  const q = [p.callout.current, ...p.callout.queue].find((x) => x && x.text === 'Menu › Match › Opponent › Club');
  assert.ok(q && q.cls === CAPTION_CLASS.notice, 'a notice');
});

// ------------------------------------------------------- A6 practise first --

test('A6: after "Let\'s practise a few more first" the ball machine\'s card offers the match (trigger) and another round (A / X); the Match page shows the pattern in use', () => {
  const settings = { mode: 'match', drillPattern: 'lob', drillSpeed: 'fast' };
  const m = new SessionMode(settings);
  assert.equal(m.useForSession('drill', { drillPattern: 'forehand', drillSpeed: 'slow' }), true);
  assert.deepEqual([settings.mode, settings.drillPattern, settings.drillSpeed], ['drill', 'forehand', 'slow'], 'the menu reads what is in use');
  assert.deepEqual(m.toStore(), { mode: 'match', drillPattern: 'lob', drillSpeed: 'fast' }, 'yours are stored');
  m.chosen('drillSpeed');
  assert.equal(m.toStore().drillSpeed, 'slow', 'a speed you choose is yours');
  m.end();
  assert.deepEqual([settings.mode, settings.drillPattern], ['match', 'lob']);
  assert.match(PRACTISE_FOOTER, /^Trigger {2}play your match {3}· {3}A \/ X {2}another round$/);
  assert.notEqual(PRACTISE_FOOTER, DRILL_CARD_FOOTER);
  assert.match(MAIN, /if \(practiseFirst && game\.state === 'drillOver'\) playMatchNow\(\);/);
  assert.match(MAIN, /else if \(flow\.pending && !practise\)/, 'a landing-page pick waits for the match');
});

// --------------------------------------------- A8, A9, A11, A13, A14, B10 --

test('A8: before a hand is chosen the controller note does not call one of them "the racket"', () => {
  const w = new ControllerWatch();
  const input = { hands: { left: {}, right: null }, handSources: 0 };
  w.update(2, input, 'right', false, false);
  assert.equal(w.problem, 'racket');
  assert.doesNotMatch(w.message, /the racket/);
  const w2 = new ControllerWatch();
  w2.update(2, input, 'right', false, true);
  assert.match(w2.message, /\(the racket\)/);
});

test('A9: a B / Y hold begun in a point opens the menu when the point ends; a short press is reported once; Easy\'s float is not "in play"', () => {
  const h = new PauseHold();
  h.update(DT, true, true, true);
  for (let i = 0; i < 5; i++) assert.equal(h.update(DT, true, false, true), false);
  assert.equal(h.update(DT, true, false, false), true, 'the point ended under the hold: open now');
  const s = new PauseHold();
  s.update(DT, true, true, true);
  s.update(DT, false, false, true);
  assert.equal(s.shortNow, true);
  assert.equal(s.shorts, 1);
  s.update(DT, false, false, true);
  assert.equal(s.shortNow, false);
  assert.ok(PAUSE_HOLD.hold > 0);
  const g = new TennisGame({ seed: 2, nearPlayer: 'human', assist: 'easy', firstServer: NEAR });
  g._setState('toss');
  g._hang.phase = 'float';
  assert.equal(g.floatingToss, true);
  g._hang.phase = 'off';
  assert.equal(g.floatingToss, false);
  assert.match(MAIN, /game\.state === 'toss' && !game\.floatingToss/);
  assert.match(MAIN, /pauseHold\.shortNow && !holdNoticeShown/);
});

test('A11: the room marker lies on the court floor even when the floor check lifted the rig', () => {
  const rig = new THREE.Group();
  rig.position.y = 0.3;
  const m = new RoomMarker(rig);
  m.show(true, 0.2, -0.1, 1, 1);
  rig.updateMatrixWorld(true);
  const w = new THREE.Vector3().setFromMatrixPosition(m.mesh.matrixWorld);
  assert.ok(Math.abs(w.y - ROOM_MARKER.height) < 1e-9, `world y ${w.y}`);
  m.dispose();
});

test('A13: Auto-move does not glide on while the game is held', () => {
  const W = blinkWorld();
  W.shell.applySettings({ autoMove: 'auto' });
  W.game.comfort.x = 3.5;
  for (let i = 0; i < Math.round(0.6 / DT); i++) {
    W.shell.update(DT, W.xr, W.game);
    W.game.time += DT;
  }
  const x0 = W.shell.rig.position.x;
  W.game.paused = true;
  for (let i = 0; i < Math.round(2 / DT); i++) W.shell.update(DT, W.xr, W.game);
  assert.ok(W.shell.rig.position.x - x0 < 0.4, `moved ${(W.shell.rig.position.x - x0).toFixed(2)} m while held`);
  assert.equal(W.shell.loco.velocity.length(), 0);
});

test('A14 / B10: the end screen takes the trigger after 1.5 s (0.6 s elsewhere); on Easy a tap of A / X in the challenge offer skips, a hold challenges', () => {
  const ok = new OkButton();
  const f = (o) => ({ aPressed: false, aDown: false, trigger: false, waitKey: 'matchOver', ballInPlay: false, challenge: false, ...o });
  ok.update(0, f({}));
  ok.update(0.7, f({}));
  assert.equal(ok.update(DT, f({ trigger: true })), '', '0.7 s: not yet on the end screen');
  ok.update(0.9, f({}));
  assert.equal(ok.update(DT, f({ trigger: true })), 'ok');
  assert.equal(OK.endGuard, 1.5);
  // (fourth round) the trigger skips the wait after a point, not at once, nor with a card up or a challenge offered
  const g = new OkButton();
  g.update(0.5, f({ waitKey: '', gap: true }));
  assert.equal(g.update(DT, f({ waitKey: '', gap: true, trigger: true })), '', 'a trigger squeezed in the last swing');
  g.update(0.6, f({ waitKey: '', gap: true }));
  assert.equal(g.update(DT, f({ waitKey: '', gap: true, trigger: true, challenge: true })), '', 'a challenge on offer');
  assert.equal(g.update(DT, f({ waitKey: '', gap: true, trigger: true })), 'skip');
  assert.equal(g.update(DT, f({ waitKey: '', trigger: true })), '', 'the next point: none');
  const d = new OkButton();
  d.update(0, f({ waitKey: 'drillOver' }));
  d.update(0.7, f({ waitKey: 'drillOver' }));
  assert.equal(d.update(DT, f({ waitKey: 'drillOver', trigger: true })), 'ok');
  const c = new OkButton();
  const ch = (o) => f({ waitKey: '', challenge: true, ...o });
  assert.equal(c.update(DT, ch({ aPressed: true, aDown: true })), 'hold');
  c.update(0.1, ch({ aDown: true }));
  assert.equal(c.update(DT, ch({})), 'skip', 'a tap skips the wait');
  c.update(DT, ch({ aPressed: true, aDown: true }));
  let r = '';
  for (let t = 0; t < 0.6 && r !== 'challenge'; t += DT) r = c.update(DT, ch({ aDown: true }));
  assert.equal(r, 'challenge');
});

// ------------------------------------------------------------- B3 - B9 --

test('B3: "New player" clears what it says in memory too: this page load\'s lesson, the notices, the hand (the ready step asks again), the tournament in progress', () => {
  const body = MAIN.slice(MAIN.indexOf('function newPlayer() {'), MAIN.indexOf('// From the menu: apply, save'));
  assert.match(body, /lessonsThisLoad\.clear\(\);/);
  assert.match(body, /blinkNoticeDue = false;/);
  assert.match(body, /settings\.handChosen = false;/);
  assert.match(body, /tour\.leave\(\)/);
  assert.ok(body.indexOf('lessonsThisLoad.clear()') > body.indexOf('startWarmup('), 'after anything that could mark the lesson seen');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /Your trophies and this device's graphics level stay\./);
});

test('B4: a non-finite ball after the point is decided is parked, and the decided point stays decided', () => {
  const game = new TennisGame({ seed: 5, nearPlayer: 'ai', farPlayer: 'ai' });
  let n = 0;
  while (n++ < 72 * 600) {
    game.events.length = 0;
    game.step(DT);
    if (game.state === 'pointOver' && game.ball.active && game.stateTime > 0.05 && game._next === 'point') break;
  }
  assert.equal(game.state, 'pointOver');
  const s = game.score;
  const pts = [s.points.near, s.points.far, s.games.near, s.games.far];
  const side = game.serveSide;
  game.ball.state.velocity.set(NaN, 0, 0);
  game.events.length = 0;
  game.step(DT);
  assert.deepEqual(game.events.filter((e) => e.type === 'decision'), [], 'nothing decided again');
  assert.equal(game.state, 'pointOver');
  for (let i = 0; i < 72 * 10 && game.state !== 'live' && game.state !== 'toss'; i++) {
    game.events.length = 0;
    game.step(DT);
  }
  assert.deepEqual([s.points.near, s.points.far, s.games.near, s.games.far], pts);
  assert.notEqual(game.serveSide, side, 'the next point from the other side, as after any point');
});

function swingGrip(t, w = 25 / 0.9) {
  const pivot = V(0, 1, 12);
  const a = w * t;
  const m = new THREE.Matrix4().makeRotationY(-a).setPosition(V(Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9).add(pivot));
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeRotationY(-a)).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.PI / 2));
  return gripPoseForRacket(new THREE.Matrix4().compose(V().setFromMatrixPosition(m), q, new THREE.Vector3(1, 1, 1)), 'right');
}

test('B5 / (b): a long frame is a jump (no velocity), never the hand over the clamped step; a kept switch with no velocity to carry adds none', async () => {
  const { XRInput } = await import('../src/player/xrInput.js');
  const input = new XRInput();
  const fr = (pdt) => ({ predictedDisplayTime: pdt, session: { inputSources: [] }, getViewerPose: () => null });
  input.update(fr(1000), {}, 1 / 72);
  input.update(fr(1400), {}, 0.1);
  assert.ok(Math.abs(input.frameDt - 0.4) < 1e-9, `a 0.4 s frame stays 0.4 s (${input.frameDt})`);
  const rig = new RacketRig({ filter: false });
  let t = 0;
  for (let i = 0; i < 6; i++) {
    t += DT;
    rig.update(swingGrip(t), DT);
  }
  t += 0.4;
  rig.update(swingGrip(t), 1 / 30, false, null, 0.4);
  assert.ok(LONG_FRAME <= 0.4);
  assert.equal(rig.headSpeed, 0, 'a jump: no swing');
  t += DT;
  rig.update(swingGrip(t), DT);
  assert.ok(rig.headSpeed > 10, 'the next frame swings again');
  // (b) a dropout regained, then at once a switch to dead reckoning: no velocity was kept: none added
  const r2 = new RacketRig({ filter: false });
  t = 0;
  for (let i = 0; i < 6; i++) {
    t += DT;
    r2.update(swingGrip(t), DT);
  }
  t += DT;
  r2.update(null, DT); // lost a frame
  t += DT;
  r2.update(swingGrip(t), DT); // regained (kept or not)
  t += DT;
  const g = swingGrip(t);
  g.position.x += 0.2;
  r2.update(g, DT, true); // a switch at once
  assert.ok(!(r2.headSpeed > 40), `the jump is not read as a swing (${r2.headSpeed.toFixed(1)} m/s)`);
});

test('B8: the trophy ceremony goes with its match (a restart, the next game, a new session)', () => {
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR });
  p.setGame(game);
  p.startCeremony();
  assert.ok(p.ceremonyActive);
  p.setGame(new TennisGame({ seed: 5, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR }));
  assert.equal(p.ceremonyActive, false, 'the next game');
  assert.ok(p.ceremony.objects.every((o) => !o.visible), 'hidden');
  p.startCeremony();
  p.resetSession();
  assert.equal(p.ceremonyActive, false, 'a new session');
  p.startCeremony();
  p._onRestart({ mode: 'match' }, p.game);
  assert.equal(p.ceremonyActive, false, 'a restart');
});

test('B9: a let is not a missed serve; the longest rally is a match\'s', () => {
  const s = new SessionStats(new Diagnostics());
  const dec = (d, extra = {}) => ({ type: 'decision', decision: d, server: NEAR, rallyLength: 1, ...extra });
  s.events([dec({ type: 'let', reason: 'net-cord' }), dec({ type: 'let', reason: 'invalid' }), dec({ type: 'fault' }), dec({ type: 'point', winner: FAR, reason: 'double-fault' })], true);
  assert.equal(s.serveMisses, 2);
  s.events([dec({ type: 'point', winner: NEAR }, { rallyLength: 30 })], true, 'drill');
  assert.equal(s.longest, 1, 'the ball machine\'s feeds are not a rally');
  s.events([dec({ type: 'point', winner: NEAR }, { rallyLength: 9 })], true, 'match');
  assert.equal(s.longest, 9);
});

test('(a) / (c): a session that never started keeps no report; the robot\'s legs ignore the stick settings', () => {
  assert.match(MAIN, /const started = sessionStarted;\s*sessionStarted = false;\s*if \(started\) \{\s*keepReport\(\);\s*storeCoach\(\);\s*storePerf\(\);/);
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  shell.useSprintLegs();
  shell.applySettings({ moveDir: 'court', moveSpeed: 0.5 });
  assert.equal(shell.moveDir, 'head');
  assert.notEqual(shell.loco.settings.moveSpeed, 0.5);
});
