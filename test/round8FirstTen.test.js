// Round 8, "the first ten minutes" (docs/dev/reports/easy-mode.md): a
// first-timer who has never held a VR racket, from Enter VR to the first
// match. One test (or a few) per finding:
//   1. the "swing now" cue is light, a ring, a tick in the hand and a click,
//      not a hue shift alone; once a ball, never early (the game's own
//      forecast), never through an Auto-move blink;
//   2. the ready step: the racket hand by its trigger, "Playing seated?";
//   3. the lesson never passes someone who is trying; tips one at a time;
//      the end card leads to practice when a step was not really done;
//   4. the coach's "more": the next opponent, Assisted only after Pro;
//   5. you serve first in a format new to you and after the lesson;
//   6. one OK: the trigger on every waiting card, Easy's challenge held;
//   7. Auto-move's blink by default (migrated once, with a notice), over
//      0.25 s before the ball at the latest;
//   8. storage that throws still gets the lesson once a page load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell, AUTO_MOVE } from '../src/game/humanShell.js';
import { NEAR, FAR } from '../src/core/constants.js';
import { Coach, COACH, ASSISTED_SUGGESTION } from '../src/game/coach.js';
import { OkButton, OK } from '../src/app/okButton.js';
import { loadSettings, saveSettings, STORAGE_KEY, SETTINGS_VERSION, DEFAULT_SETTINGS, BLINK_NOTICE } from '../src/ui/settings.js';
import { Warmup, WARMUP, EASY_STEPS, READY_STEP, easyStepText, stepText, readyText, doneChoices, successText, lessonDue, markLessonSeen, LESSONS } from '../src/ui/tutorial.js';
import { CUE_RING, CUE_LIGHT } from '../src/world/ballView.js';
import { FadeScreen } from '../src/player/comfort.js';

installFakeDom();
const { Presenter, CUE, CUE_TICK, CARD_FOOTERS, FINAL_ACTIONS, DRILL_CARD_FOOTER, SERVE_HINTS } = await import('../src/game/presenter.js');
const { OK_KEY, actionSlot, actionsBlockH } = await import('../src/ui/callout.js');
const { TourFlow } = await import('../src/app/tourFlow.js');
const { Tournament } = await import('../src/game/tournament.js');
const { markFormatSeen } = await import('../src/ui/tournamentCards.js');
const { NoviceHuman } = await import('./helpers/sloppyHuman.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z);
function fakeWorld() {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: 4, height: 2 };
  return { scoreboard, update() {}, addBounceMark() {}, cheer() {}, lookAt() {}, showLandingRing() {}, hideLandingRing() {} };
}
const memoryStorage = (init = {}) => {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)), removeItem: (k) => delete data[k] };
};

// ------------------------------------------------------------------- 1 --

test('1. the cue is light and a ring too: the ball brightens (uniforms only), the ring closes in over CUE_RING.inS s, then holds; off, the ball is as it was', () => {
  const presenter = new Presenter({ scene: new THREE.Scene(), world: fakeWorld(), audio: null, settings: { assist: 'easy' } });
  const bv = presenter.ballView;
  const prog = bv.material.program;
  // the shader's lines are there (onBeforeCompile on the ball's own material: no new mesh, no new material)
  const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n#include <opaque_fragment>' };
  bv.material.onBeforeCompile(sh);
  assert.ok(sh.uniforms.uRingR === bv.cueUniforms.uRingR && /discard/.test(sh.fragmentShader) && /transformed \*= uRingR/.test(sh.vertexShader));
  assert.equal(prog, bv.material.program);
  assert.equal(bv.cueUniforms.uRingR.value, 1, 'no ring: the sphere is not inflated, nothing is discarded');
  bv.setGlow(0, 1);
  assert.equal(bv.cueUniforms.uCueGlow.value, 1, 'the light the felt cannot give');
  bv.setRing(true, 1 / 72);
  assert.ok(Math.abs(bv.cueUniforms.uRingR.value - CUE_RING.from) < 1e-9);
  for (let t = 0; t < CUE_RING.inS / 2; t += 1 / 72) bv.setRing(true, 1 / 72);
  const mid = bv.cueUniforms.uRingR.value;
  assert.ok(mid < CUE_RING.from && mid > CUE_RING.to, `closing in: ${mid.toFixed(2)}`);
  for (let t = 0; t < 1; t += 1 / 72) bv.setRing(true, 1 / 72);
  assert.equal(bv.cueUniforms.uRingR.value, CUE_RING.to, 'then holds');
  bv.setRing(false);
  bv.setGlow(0, 0);
  assert.deepEqual([bv.cueUniforms.uRingR.value, bv.cueUniforms.uCueGlow.value], [1, 0]);
  assert.ok(CUE_LIGHT.add[1] > 0.5 && CUE_LIGHT.add[2] > 0.3, 'green and blue the yellow felt cannot reflect');
});

test('1. the cue buzzes the racket hand (0.35, 15-25 ms) and clicks from the ball as it comes on, once a ball; the ring with it; the floating toss too', () => {
  const pulses = [];
  const clicks = [];
  const audio = { cueTick: (p) => clicks.push(p.clone()), hit() {}, bounce() {}, crowd() {}, say() {}, setListener() {} };
  const presenter = new Presenter({ scene: new THREE.Scene(), world: fakeWorld(), audio, pulse: (h, i, ms) => pulses.push([h, i, ms]), settings: { assist: 'easy', hand: 'left' } });
  const game = new TennisGame({ seed: 2, nearPlayer: 'human', assist: 'easy', mode: 'rally', hand: 'left' });
  presenter.setGame(game);
  presenter.vr = true;
  // (round 8 integration: 30 ms, the device pass's floor for a pulse you feel, at 0.35)
  assert.ok(CUE_TICK.haptic >= 0.35 && CUE_TICK.haptic <= 0.4 && CUE_TICK.ms >= 30 && CUE_TICK.ms <= 35);
  game.state = 'live';
  game.lastHitBy = FAR;
  game.ballHeld = null;
  game.ballInPlay = true;
  game.headWorld.set(0, 1.6, 12.3);
  const spot = V(-CUE.side, 1.0, 12.3 - CUE.ahead); // (a left-hander's racket side)
  const run = (tc0, s) => {
    for (let t = 0; t < s; t += 1 / 72) {
      game.ball.launch(spot.clone().add(V(0, 0, -10 * (tc0 - t))), V(0, 0, 10), V());
      presenter._swingCue(1 / 72, game, game.ball.state.position);
    }
  };
  run(1.0, 0.5);
  assert.equal(pulses.length, 0, 'nothing before the cue');
  assert.ok(presenter.ballView.ringT < 0);
  run(0.5, 0.3);
  assert.deepEqual(pulses, [['left', CUE_TICK.haptic, CUE_TICK.ms]], 'one tick, in the racket hand');
  assert.equal(clicks.length, 1, 'one click');
  assert.ok(clicks[0].distanceTo(game.ball.state.position) < 3.5, 'from the ball');
  assert.ok(presenter.ballView.ringT >= 0 && presenter.ballView.cueUniforms.uRingR.value > 1, 'the ring is on');
  // a one-frame flicker (an Auto-move blink waiting): no second tick
  presenter._swingCue(1 / 72, game, game.ball.state.position, true);
  run(0.2, 0.1);
  assert.equal(pulses.length, 1, 'once a ball');
  // the next ball, after the cue has been off a while
  game.ballInPlay = false;
  for (let t = 0; t < 0.5; t += 1 / 72) presenter._swingCue(1 / 72, game, null);
  assert.ok(presenter.ballView.ringT < 0, 'the ring goes with it');
  game.ballInPlay = true;
  run(0.5, 0.3);
  assert.equal(pulses.length, 2);
  // the floating toss, once it is in reach
  game.state = 'toss';
  game.server = NEAR;
  game._hang.phase = 'rise';
  for (let t = 0; t < 0.5; t += 1 / 72) presenter._swingCue(1 / 72, game, game.ball.state.position);
  assert.equal(pulses.length, 2);
  game._hang.phase = 'float';
  presenter._swingCue(1 / 72, game, game.ball.state.position);
  assert.equal(pulses.length, 3, 'the float in reach');
  // not in a headset (the desktop robot's view): the light only
  presenter.vr = false;
  game._hang.phase = 'off';
  for (let t = 0; t < 0.5; t += 1 / 72) presenter._swingCue(1 / 72, game, null);
  game._hang.phase = 'float';
  presenter._swingCue(1 / 72, game, game.ball.state.position);
  assert.equal(pulses.length, 3);
});

test('1, 7. a novice on Easy with the blink default and a real fade: every blink is over >= 0.25 s before the contact, the cue comes on once a ball, never in the dark, ~CUE.lead s before the contact', () => {
  for (const difficulty of ['rookie', 'club']) {
    const dt = 1 / 72;
    const game = new TennisGame({ seed: 7, sets: 3, difficulty, assist: 'easy', hand: 'right', mode: 'match' });
    const fade = new FadeScreen(null);
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: DEFAULT_SETTINGS.autoMove }, fade });
    assert.equal(shell.autoMoveStyle, 'blink');
    shell.blinkGlide = 0; // (audit pass: the default hardly blinks at the Beginner any more; every move a blink here, the rule's worst case)
    const human = new NoviceHuman({ seed: 1007, hand: 'right' });
    const presenter = new Presenter({ scene: new THREE.Scene(), world: fakeWorld(), audio: null, pulse() {}, settings: { assist: 'easy' } });
    presenter.setGame(game);
    presenter.vr = true;
    const cam = new THREE.PerspectiveCamera(90, 1, 0.03, 250);
    let points = 0;
    let blinkStart = -1;
    let ticks = presenter.cueTicks;
    const blinks = []; // [start, clear]
    const contacts = [];
    const cues = []; // [time, dark]
    for (let i = 0; i < 72 * 60 * 8 && points < 14; i++) {
      const xr = human.update(dt, game, shell);
      const inp = shell.update(dt, xr, game);
      const from = game.events.length;
      game.step(dt, inp);
      human.observe(game.events, from);
      for (let k = from; k < game.events.length; k++) {
        const e = game.events[k];
        if (e.type === 'hit' && e.by === NEAR && !e.serve) contacts.push(game.time);
        if (e.type === 'decision') points++;
      }
      const was = fade.blinking;
      fade.update(dt);
      if (!was && fade.blinking) blinkStart = game.time;
      if (was && !fade.blinking && blinkStart >= 0) {
        blinks.push([blinkStart, game.time]);
        blinkStart = -1;
      }
      if (fade.blinking && blinkStart < 0) blinkStart = game.time;
      cam.position.copy(inp.head.position);
      cam.updateMatrixWorld();
      presenter.update(dt, cam, inp, cam, dt);
      if (presenter.cueTicks !== ticks) {
        ticks = presenter.cueTicks;
        cues.push([game.time, fade.opacity > 0.05]);
      }
      game.events.length = 0;
      if (game.state === 'matchOver') game.restart();
    }
    assert.ok(blinks.length > 10 && contacts.length > 10, `${difficulty}: ${blinks.length} blinks, ${contacts.length} contacts`);
    for (const [s, clear] of blinks) {
      const c = contacts.find((t) => t > s && t < s + 2.5);
      if (c !== undefined) assert.ok(c - clear >= AUTO_MOVE.blinkClear, `${difficulty}: a blink cleared ${(c - clear).toFixed(2)} s before the contact`);
    }
    assert.equal(cues.filter((c) => c[1]).length, 0, `${difficulty}: no cue came on in a blink's dark`);
    for (let k = 1; k < cues.length; k++) assert.ok(cues[k][0] - cues[k - 1][0] > 0.8, `${difficulty}: two cues ${(cues[k][0] - cues[k - 1][0]).toFixed(2)} s apart`);
    const leads = contacts.map((c) => {
      const k = cues.filter((x) => x[0] <= c).pop();
      return k ? c - k[0] : NaN;
    }).filter((x) => x < 1.5).sort((a, b) => a - b);
    const med = leads[leads.length >> 1];
    assert.ok(leads.length >= contacts.length - 1 && Math.abs(med - CUE.lead) < 0.12, `${difficulty}: cue -> contact median ${med.toFixed(2)} s (${leads.length} of ${contacts.length})`);
  }
});

test('7. a blink still dark too close to the ball moves nothing (the fade back, no jump)', () => {
  const game = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', mode: 'rally' });
  // a fade that never gets dark in time (a very slow frame)
  const fade = { blinking: false, blinkDark: false, blink() { this.blinking = true; return true; }, blinkIn() { this.blinkDark = false; this.back = true; } };
  const shell = new HumanShell(new THREE.Group(), { settings: { autoMove: 'autoBlink' }, fade });
  const A = shell._auto;
  game.time = 10;
  A.at = 10.6;
  A.started = true;
  A.kind = 'carry';
  shell._startBlink(1.2, 0, 'carry');
  assert.equal(A.mode, 'blink');
  // dark only at 10.5: 0.1 s before the ball (+ the fade back 0.12 s: over after it)
  game.time = 10.5;
  fade.blinkDark = true;
  const x0 = shell.rig.position.x;
  shell._blinkStep(game);
  assert.equal(shell.rig.position.x, x0, 'not moved');
  assert.ok(fade.back, 'faded back');
  assert.equal(A.mode, 'none');
  // in time: it moves
  game.time = 20;
  A.at = 21.2;
  A.kind = 'carry';
  shell._startBlink(1.2, 0, 'carry');
  fade.blinkDark = true;
  game.time = 20.1;
  shell._blinkStep(game);
  assert.ok(Math.abs(shell.rig.position.x - x0 - 1.2) < 1e-9, 'moved');
  assert.ok(AUTO_MOVE.blinkLead >= AUTO_MOVE.blinkOut + AUTO_MOVE.blinkIn + AUTO_MOVE.blinkClear, 'a blink is only started with the time to clear');
});

// ------------------------------------------------------------------- 2 --

function lesson(opts = {}) {
  const log = { hands: [], stances: [], finish: [], modes: [] };
  const w = new Warmup({
    canvas: fakeCanvas(),
    actions: {
      setMode: (m) => log.modes.push(m),
      feedSide() {},
      cheer() {},
      setHand: (h) => log.hands.push(h),
      setStance: (s) => log.stances.push(s),
      finish: (r) => log.finish.push(r),
    },
  });
  const game = { state: 'ready', server: NEAR, paused: false, ballHeld: NEAR, ballInPlay: false, ball: { state: { velocity: new THREE.Vector3() } } };
  const f = { game, head: { position: V(0, 1.7, 12), quaternion: new THREE.Quaternion() }, rigYaw: 0, spawning: false, trigger: false, triggerHand: null, aPressed: false, eye: opts.eye ?? 1.65, camera: null };
  const step = (s = 1 / 72, extra = {}) => {
    Object.assign(f, { trigger: false, triggerHand: null, aPressed: false }, extra);
    if (extra.triggerHand) f.trigger = true;
    w.update(s, f);
  };
  return { w, log, f, step, game };
}

test('2. the ready step: no racket until a trigger chooses its hand ("Left hand — got it"), and only then do the lesson clocks start', () => {
  const { w, log, step } = lesson();
  w.start({ hand: 'right', assist: 'easy', ready: true });
  assert.deepEqual([...w.steps], [READY_STEP, ...EASY_STEPS]);
  assert.equal(w.step, READY_STEP);
  assert.ok(w.holding, 'the game stands still');
  assert.ok(w.handsHidden, 'no racket, no hands');
  assert.equal(log.modes.length, 0, 'the ready step changes no mode');
  assert.equal(readyText('hand').key, 'Pull the trigger on your racket hand'); // (round 9: shorter, two lines at most on the bigger panel)
  for (let t = 0; t < 120; t += 0.5) step(0.5); // (it waits as long as it takes)
  assert.equal(w.step, READY_STEP);
  step(1 / 72, { triggerHand: 'left' });
  assert.deepEqual(log.hands, ['left']);
  assert.equal(w.readyPhase, 'confirm');
  assert.equal(w.handsHidden, false, 'the racket comes with the choice');
  assert.equal(readyText('confirm', { hand: 'left' }).key, 'Left hand — got it');
  assert.equal(w.ctxText.hand, 'left', 'the lesson words follow the new hand');
  for (let t = 0; t < WARMUP.confirmS - 0.1; t += 1 / 72) step();
  assert.equal(w.step, READY_STEP, `the line shows ${WARMUP.confirmS} s`);
  for (let t = 0; t < 0.2; t += 1 / 72) step();
  assert.equal(w.step, 'serve');
  assert.ok(w.stepTime < 0.2, 'the serve step clock starts now');
  assert.deepEqual(log.stances, [], 'eyes at 1.65 m: not asked');
});

test('2. eyes under 1.35 m: "Playing seated?" — the trigger says yes, A / X no; A / X there is an answer, not a skip', () => {
  for (const [answer, want] of [[{ triggerHand: 'right' }, 'seated'], [{ aPressed: true }, 'standing']]) {
    const { w, log, step } = lesson({ eye: 1.25 });
    w.start({ hand: 'right', assist: 'easy', ready: true });
    step(0.4);
    step(1 / 72, { triggerHand: 'right' });
    for (let t = 0; t < WARMUP.confirmS + 0.1; t += 1 / 72) step();
    assert.equal(w.readyPhase, 'seated');
    assert.equal(readyText('seated').key, 'Playing seated?');
    assert.deepEqual(readyText('seated').choices, ['Trigger: yes, seated', 'A / X: no, standing']);
    for (let t = 0; t < 2; t += 1 / 72) w.holdSkip(1 / 72, true);
    assert.equal(w.readyPhase, 'seated', 'held A / X does not skip the question');
    w.holdSkip(1 / 72, false);
    for (let t = 0; t < 0.5; t += 1 / 72) step();
    step(1 / 72, answer);
    assert.deepEqual(log.stances, [want]);
    for (let t = 0; t < WARMUP.confirmS + 0.1; t += 1 / 72) step();
    assert.equal(w.step, 'serve');
  }
  // alone (a returning player who never chose a hand): only the ready step, then the session goes on
  const { w, log, step } = lesson();
  w.start({ hand: 'right', assist: 'easy', lesson: 'none' });
  assert.deepEqual([...w.steps], [READY_STEP]);
  assert.ok(w.readyOnly);
  step(0.5);
  step(1 / 72, { triggerHand: 'right' });
  for (let t = 0; t < WARMUP.confirmS + 0.1; t += 1 / 72) step();
  assert.equal(w.active, false);
  assert.deepEqual(log.finish, ['done']);
  assert.deepEqual(log.hands, ['right'], 'the default hand, chosen now');
  // hold A / X while it asks for the hand: nothing (round 8 integration, review: it skipped the question
  // silently and left the hand unchosen; only a trigger can say which hand holds the racket)
  const s2 = lesson();
  s2.w.start({ hand: 'right', assist: 'easy', ready: true });
  s2.w.holdSkip(1 / 72, false);
  for (let t = 0; t < 1; t += 1 / 72) s2.w.holdSkip(1 / 72, true);
  assert.equal(s2.w.step, READY_STEP);
  assert.deepEqual(s2.log.hands, []);
  assert.deepEqual(s2.w.skipped, [], 'the ready step is not a lesson step');
});

test('2. every ready card fits the panel', () => {
  const { w } = lesson();
  w.start({ hand: 'right', assist: 'easy', ready: true });
  for (const p of ['hand', 'confirm', 'seated', 'seatedConfirm']) {
    w.readyPhase = p;
    w._paint();
    assert.ok(w.lastBottom <= WARMUP.canvas.h - 62 - 8, `${p}: text to ${w.lastBottom} px`);
  }
});

// ------------------------------------------------------------------- 3 --

test('3. a step never times out while you are trying (a toss or a swing in the last 8 s); after 4 misses a tip, a new one at each miss, then the skip offer', () => {
  const { w, step, game } = lesson();
  w.start({ hand: 'right', assist: 'easy' });
  assert.equal(w.step, 'serve');
  // a toss every 6 s for two minutes, never a serve: still on the serve step
  for (let t = 0, n = 0; t < 120; t += 1 / 72) {
    if (t >= n * 6) {
      w.observe([{ type: 'toss', by: NEAR }]);
      n++;
    }
    step();
  }
  assert.equal(w.step, 'serve', 'trying: no time-out');
  // nothing more: it moves on WARMUP.activeS after the last try
  w.observe([{ type: 'toss', by: NEAR }]);
  for (let t = 0; t < WARMUP.activeS - 0.5; t += 1 / 72) step();
  assert.equal(w.phase, 'try', 'not yet');
  for (let t = 0; t < 1; t += 1 / 72) step();
  assert.deepEqual([w.phase, w.passReason], ['success', 'time'], 'then it moves on');
  // misses: the tips, one at a time
  const s = lesson();
  s.w.start({ hand: 'right', assist: 'easy' });
  const tips = easyStepText('serve').tips;
  assert.equal(tips[0], 'Swing up at the ball while it floats — it waits for you.');
  for (let k = 1; k < WARMUP.easyTipAfter; k++) s.w.observe([{ type: 'tossRetry', by: NEAR }]);
  assert.equal(s.w.offerSkip, false);
  assert.ok(!s.w._tipTime, 'no tip before the fourth miss');
  const shown = [];
  for (let k = WARMUP.easyTipAfter; k < WARMUP.easyTipAfter + tips.length; k++) {
    s.w.observe([{ type: 'tossRetry', by: NEAR }]);
    assert.ok(s.w.offerSkip && s.w._tipTime > 0);
    s.w._paint();
    shown.push(s.w.tipIndex);
  }
  assert.deepEqual(shown, [0, 1, 2, 3], 'a different tip at each miss');
  assert.equal(easyStepText('rally').tips[0], 'Swing through when it lights up — any swing counts.');
  for (let k = WARMUP.easyTipAfter + tips.length; k <= WARMUP.easyPassAfter; k++) s.w.observe([{ type: 'tossRetry', by: NEAR }]);
  assert.equal(s.w.passReason, 'tries', `lets you go after ${WARMUP.easyPassAfter} misses`);
  void game;
});

test('3. a step ended without a real success: the end card leads to slow forehands on the ball machine (trigger, or by itself); A / X held plays the match', () => {
  for (const how of ['trigger', 'time', 'hold']) {
    const { w, log, step } = lesson();
    w.start({ hand: 'right', assist: 'easy', next: 'your match against Beginner · Pemberton' });
    w.skipStep(); // serve skipped
    w._success('80 km/h'); // rally for real
    for (let t = 0; t < 3 && w.step !== 'done'; t += 1 / 72) step();
    assert.equal(w.step, 'done');
    assert.equal(w.practise, true);
    assert.equal(w.choice, 'drill');
    const t = easyStepText('done', { ...w.ctxText });
    assert.equal(t.key, 'Let’s practise a few more first');
    assert.deepEqual(t.choices, ['Trigger: ball machine, slow forehands', 'Hold A / X: play a match']);
    w._paint();
    assert.ok(w.lastBottom <= WARMUP.canvas.h - 62 - 8);
    if (how === 'trigger') {
      step(1);
      step(1 / 72, { triggerHand: 'right' });
    } else if (how === 'time') for (let k = 0; k < (WARMUP.easyIdle.done + 1) * 10; k++) step(0.1);
    else {
      step(1.2);
      w.holdSkip(1 / 72, false);
      for (let k = 0; k < 72; k++) w.holdSkip(1 / 72, true);
    }
    assert.deepEqual(log.finish, ['done']);
    assert.equal(w.choice, how === 'hold' ? 'match' : 'drill', how);
  }
  // all done for real: the match, as before
  const { w } = lesson();
  w.start({ hand: 'right', assist: 'easy', next: 'your match against Beginner · Pemberton' });
  w._success('80 km/h');
  w._next();
  w._success('60 km/h');
  w._next();
  assert.equal(w.step, 'done');
  assert.equal(w.practise, false);
  assert.equal(w.choice, 'match');
  assert.deepEqual(doneChoices('your match against x'), ['Trigger: play a match', 'Hold A / X: ball machine practice']);
  // the classic lesson: a walk or a turn let through by time, or a backhand step of forehands (real hits), is not "not done"
  const c = lesson();
  c.w.start({ hand: 'right', assist: 'full', lesson: 'classic' });
  for (const id of ['move', 'turn']) {
    c.w._go(c.w.steps.indexOf(id));
    c.w._pass('time');
  }
  c.w._go(c.w.steps.indexOf('backhand'));
  c.w._pass('forehands');
  c.w._go(c.w.steps.indexOf('done'));
  assert.deepEqual([c.w.practise, c.w.choice], [false, 'match']);
  c.w._go(c.w.steps.indexOf('forehand'));
  c.w._pass('tries');
  c.w._go(c.w.steps.indexOf('done'));
  assert.deepEqual([c.w.practise, c.w.choice], [true, 'drill'], 'a forehand step let through: practise first');
  assert.match(successText('passed').body, /practise/);
});

test('1, 3. the words: "lights up (green)" wherever the player reads the cue; the rally step says how Auto-move moves you', () => {
  assert.match(easyStepText('rally').key, /lights up/);
  assert.match(easyStepText('rally').body, /lights up \(green\)/);
  assert.match(easyStepText('serve').body, /lights up \(green\)/);
  assert.match(easyStepText('rally', { blink: true }).body, /quick blink/);
  assert.match(easyStepText('rally', { blink: false }).body, /glides you/);
  for (const id of ['forehand', 'backhand', 'serve']) {
    const t = stepText(id, { assist: 'easy', hand: 'right' });
    assert.ok(!/green/.test(t.body + t.tip) || /lights? up \(green\)/.test(t.body + t.tip), `${id}: ${t.body} ${t.tip}`);
    assert.ok(!/turns green|is green|it’s green/.test(t.key + t.body + t.tip), id);
  }
  for (const k of Object.keys(SERVE_HINTS)) assert.ok(!/green/.test(SERVE_HINTS[k]) || /lights up/.test(SERVE_HINTS[k]));
});

// ------------------------------------------------------------------- 4 --

test('4. the coach on Easy: "more" is the next opponent (Beginner -> Club -> Pro -> Legend); Assisted only once Pro is beaten on Easy, in its own words', () => {
  const good = () => {
    const c = new Coach();
    for (let i = 0; i < COACH.points; i++) {
      c.noteBall(true);
      c.notePoint(i % 5 !== 0);
    }
    return c;
  };
  const LEVELS = ['rookie', 'club', 'pro'];
  const NEXT = { rookie: 'Club', club: 'Pro', pro: 'Legend' };
  for (const d of LEVELS) {
    const s = good().afterGame({ style: 'easy', difficulty: d, matchOver: true });
    assert.equal(s.dir, 'up');
    assert.equal(s.key, `B / Y › Next opponent › ${NEXT[d]}`, d);
    assert.ok(!s.style, 'not a Play style');
  }
  assert.equal(good().afterGame({ style: 'easy', difficulty: 'legend' }), null, 'Legend not beaten Pro: nothing yet');
  // Pro beaten on Easy: Assisted, playing Pro or Legend
  const c = good();
  c.noteMatch(false, 'pro', 'easy');
  assert.equal(c.afterGame({ style: 'easy', difficulty: 'pro' }).key, 'B / Y › Match › Opponent › Legend', 'a lost match is not beaten');
  const c2 = good();
  c2.noteMatch(true, 'pro', 'easy');
  const s = c2.afterGame({ style: 'easy', difficulty: 'pro' });
  assert.equal(s.style, 'full');
  assert.equal(`${s.sub} ${s.key}`, 'Want more control? Try Assisted: you aim, a smaller swing zone still helps you hit'); // (closing pass wording)
  assert.deepEqual([s.sub, s.key], [ASSISTED_SUGGESTION.sub, ASSISTED_SUGGESTION.key]);
  // ... and still the next opponent below Pro
  const c3 = good();
  c3.noteMatch(true, 'pro', 'easy');
  assert.equal(c3.afterGame({ style: 'easy', difficulty: 'club' }).difficulty, 'pro');
  // beating Pro on Assisted does not count for Easy
  const c4 = good();
  c4.noteMatch(true, 'pro', 'full');
  assert.equal(c4.afterGame({ style: 'easy', difficulty: 'pro' }).difficulty, 'legend');
  // remembered across sessions (no decay); Reset coach forgets it
  const saved = JSON.parse(JSON.stringify(c2.save()));
  assert.deepEqual(saved.beaten, { easy: 'pro' });
  const n = new Coach();
  n.restore(saved);
  assert.equal(n.beaten.easy, 2);
  n.resetAll();
  assert.equal(n.beaten.easy, -1);
  // the game notes a won match for the coach, and the line it shows reads as one sentence
  const g = new TennisGame({ seed: 1, nearPlayer: 'human', assist: 'easy', difficulty: 'pro', format: 'tiebreak', coach: 'on', firstServer: NEAR });
  for (let i = 0; i < 40 && !g.score.isOver; i++) g._scorePoint({ type: 'point', winner: NEAR, reason: 'winner' }, 3, '');
  assert.equal(g.coach.beaten.easy, 2);
});

// ------------------------------------------------------------------- 5 --

test('5. you serve first in a format new to you and in the match after the lesson (once); the default game is unchanged', () => {
  const first = (g) => g.score.server;
  // once: the first match, then the coin flip again
  const g = new TennisGame({ seed: 5, nearPlayer: 'human', assist: 'easy', format: 'tiebreak', firstServerOnce: NEAR });
  assert.equal(first(g), NEAR);
  const servers = new Set();
  for (let i = 0; i < 12; i++) {
    g.restart();
    servers.add(first(g));
  }
  assert.equal(servers.size, 2, 'later matches: either');
  // practice first (the lesson), then the match: still yours
  const p = new TennisGame({ seed: 5, nearPlayer: 'human', assist: 'easy', mode: 'serve' });
  p.configure({ mode: 'rally' });
  p.serveFirstNext(NEAR);
  p.configure({ mode: 'match' });
  assert.equal(first(p), NEAR);
  // the default game: the same coin as before (no option given, the same random draws)
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const a = new TennisGame({ seed, nearPlayer: 'human' });
    const b = new TennisGame({ seed, nearPlayer: 'human', firstServerOnce: undefined });
    assert.equal(first(a), first(b));
    assert.equal(a.rng(), b.rng(), 'the same draws used');
  }
});

test('5. the tournament: its first match in a format new to you starts on your serve; a seen format, the coin; after the lesson, yours', () => {
  const started = [];
  const mk = (seen) => {
    const tour = new Tournament(null);
    const h = { seen, game: null };
    const d = {
      game: () => h.game,
      xr: () => true,
      startGame: (extra) => {
        started.push(extra);
        h.game = new TennisGame({ seed: 1, nearPlayer: 'human', ...(extra || {}) });
        return h.game;
      },
      setVenue() {},
      showCard() {},
      clearCards() {},
      dismissCard() {},
      cardUp: () => false,
      showIntro() {},
      closeMenu() {},
      menuOpen: () => false,
      pauseGo() {},
      pauseRefresh() {},
      warmupActive: () => false,
      stopWarmup() {},
      store() {},
      seed: () => 7,
      savedTime: () => 'day',
      savedSurface: () => 'hard',
      worldTime: () => 'day',
      minutes: () => 1,
      formatsSeen: () => h.seen,
      markFormat: (f) => (h.seen = markFormatSeen(h.seen, f)),
      ordinaryIntro: () => ({ title: 'x' }),
    };
    const flow = new TourFlow(tour, d);
    tour.start(tour.record ? 'club' : 'club', 7);
    return { flow, tour, h };
  };
  const a = mk('');
  a.tour.start(a.tour.event ? a.tour.event.id : 'local', 7);
  a.flow.startMatch({ draw: false });
  const fmt = started.at(-1).format;
  assert.equal(started.at(-1).firstServer, NEAR, `a new format (${fmt}): your serve`);
  const b = mk(markFormatSeen('', fmt));
  b.flow.startMatch({ draw: false });
  assert.equal(started.at(-1).firstServer, undefined, 'a format you know: the coin');
  b.flow.serveFirst = true;
  b.flow.startMatch({ draw: false });
  assert.equal(started.at(-1).firstServer, NEAR, 'the first match after the lesson');
  b.flow.startMatch({ draw: false });
  assert.equal(started.at(-1).firstServer, undefined, 'once');
});

// ------------------------------------------------------------------- 6 --

test('6. one OK: the trigger takes a waiting card after 0.6 s, never with a ball in play; A / X as before; Easy\'s challenge only when held 0.5 s', () => {
  const ok = new OkButton();
  const f = (o = {}) => ({ aPressed: false, aDown: false, trigger: false, waitKey: '', ballInPlay: false, challenge: false, ...o });
  assert.equal(ok.update(1 / 72, f({ trigger: true })), '', 'nothing waits: the trigger is yours (a toss, a swing)');
  assert.equal(ok.update(1 / 72, f({ waitKey: 'matchOver', trigger: true })), '', 'the card just appeared');
  // (round 8 integration, review: the end screen's guard is OK.endGuard, 1.5 s: a reflex trigger to serve; 0.6 s elsewhere)
  for (let t = 0; t < OK.endGuard - 0.05; t += 1 / 72) ok.update(1 / 72, f({ waitKey: 'matchOver' }));
  assert.equal(ok.update(1 / 72, f({ waitKey: 'matchOver', trigger: true })), '');
  for (let t = 0; t < 0.1; t += 1 / 72) ok.update(1 / 72, f({ waitKey: 'matchOver' }));
  assert.equal(ok.update(1 / 72, f({ waitKey: 'matchOver', trigger: true })), 'ok');
  assert.equal(ok.update(1 / 72, f({ waitKey: 'matchOver', trigger: true, ballInPlay: true })), '', 'never with a ball in play');
  assert.equal(ok.update(1 / 72, f({ waitKey: 'flow:play', trigger: true })), '', 'a new card: the guard again');
  assert.equal(ok.update(1 / 72, f({ aPressed: true })), 'skip', 'A / X: as before');
  // Easy's challenge offer: a tap skips the wait as A / X always did (round 8 integration, review B10: it
  // did nothing), a hold of 0.5 s challenges
  assert.equal(ok.update(1 / 72, f({ challenge: true, aPressed: true, aDown: true })), 'hold');
  for (let t = 0; t < 0.2; t += 1 / 72) assert.equal(ok.update(1 / 72, f({ challenge: true, aDown: true })), '');
  assert.equal(ok.update(1 / 72, f({ challenge: true })), 'skip', 'let go early: the tap skips, never challenges');
  for (let t = 0; t < 1; t += 1 / 72) assert.equal(ok.update(1 / 72, f({ challenge: true })), '');
  // a press held over from before the offer never counts
  const o2 = new OkButton();
  o2.update(1 / 72, f({ aPressed: true, aDown: true }));
  for (let t = 0; t < 1; t += 1 / 72) assert.equal(o2.update(1 / 72, f({ challenge: true, aDown: true })), '');
  // a real hold
  let r = o2.update(1 / 72, f({ challenge: true, aPressed: true, aDown: true }));
  let held = 0;
  while (r !== 'challenge' && held < 2) {
    r = o2.update(1 / 72, f({ challenge: true, aDown: true }));
    held += 1 / 72;
  }
  assert.equal(r, 'challenge');
  assert.ok(Math.abs(held - OK.challengeHold) < 0.03, `${held.toFixed(2)} s`);
  // the cards say so on their primary chip; the OK on its own row
  assert.equal(OK_KEY, 'Trigger or A / X');
  assert.equal(FINAL_ACTIONS[0][0], OK_KEY);
  assert.ok(CARD_FOOTERS.matchOver.startsWith(OK_KEY) && DRILL_CARD_FOOTER.startsWith(OK_KEY));
  assert.deepEqual(actionSlot(0, 2, 40, 944, 76), [40, 0, 944]);
  assert.deepEqual(actionSlot(1, 2, 40, 944, 76), [40, 76 + 14, 944]);
  assert.equal(actionsBlockH([[OK_KEY, 'Play'], ['B / Y', 'Menu']], 76), 2 * 76 + 14);
  assert.equal(OK.challengeHold, 0.5);
  assert.equal(DEFAULT_SETTINGS.challenges, true, 'challenges stay on by default');
});

test('6. Easy\'s challenge prompt says HOLD; the offer leaves time to hold', async () => {
  const { REVIEW } = await import('../src/game/review.js');
  assert.ok(REVIEW.easyOffer - REVIEW.easyMinPress >= OK.challengeHold + 0.5, 'a hold started up to 0.5 s after the prompt can still land');
  const shown = [];
  const presenter = new Presenter({ scene: new THREE.Scene(), world: fakeWorld(), audio: null, pulse() {}, settings: { assist: 'easy' } });
  const game = new TennisGame({ seed: 2, nearPlayer: 'human', assist: 'easy' });
  presenter.setGame(game);
  presenter.callout.show = (text, o) => shown.push([text, o.sub]);
  game.events.push({ type: 'challengeOffer', human: true, simple: true, seconds: 2, left: 2 });
  presenter._events(game);
  assert.deepEqual(shown[0], ['CHALLENGE?', 'HOLD A / X']);
});

// ------------------------------------------------------------------- 7 --

test('7. Auto-move: the blink for new players; a stored "auto" (the old default) moves to it once, with the notice; a real choice stays', () => {
  assert.equal(DEFAULT_SETTINGS.autoMove, 'autoBlink');
  assert.equal(SETTINGS_VERSION, 11); // (11: smooth turning; closing fixes: 8, Assisted's notice; feel pass: 9, the Automatic two-handed grip; 9 of 10 pass: 10, Serve help on)
  const fresh = loadSettings({ storage: memoryStorage(), search: '' });
  assert.deepEqual([fresh.autoMove, fresh.blinkNotice, fresh.handChosen], ['autoBlink', false, false]);
  const v6 = (o) => memoryStorage({ [STORAGE_KEY]: JSON.stringify({ v: 6, ...o }) });
  const m = loadSettings({ storage: v6({ autoMove: 'auto', hand: 'right' }), search: '' });
  assert.deepEqual([m.autoMove, m.blinkNotice, m.handChosen], ['autoBlink', true, false]);
  // (closing fixes) the legacy 'on' / 'onBlink' load as their equivalents ('auto' / 'autoBlink': the same since the closing pass)
  for (const [kept, as] of [['on', 'auto'], ['off', 'off'], ['onBlink', 'autoBlink'], ['autoBlink', 'autoBlink']]) {
    const k = loadSettings({ storage: v6({ autoMove: kept }), search: '' });
    assert.deepEqual([k.autoMove, k.blinkNotice], [as, false], kept);
  }
  assert.equal(loadSettings({ storage: v6({ hand: 'left' }), search: '' }).handChosen, true, 'a left-hander chose it');
  // saved as version 7: no second migration (a glide chosen after it stays)
  const st = v6({ autoMove: 'auto' });
  const s1 = loadSettings({ storage: st, search: '' });
  s1.blinkNotice = false;
  s1.autoMove = 'auto';
  saveSettings(s1, { storage: st });
  const s2 = loadSettings({ storage: st, search: '' });
  assert.deepEqual([s2.autoMove, s2.blinkNotice], ['auto', false]);
  assert.match(`${BLINK_NOTICE.key} — ${BLINK_NOTICE.sub}`, /^Auto-move now glides you a short way, or blinks you to a far ball — Easier on the stomach\. Prefer gliding all the way\? B \/ Y › Auto-move$/); // (round 9: paths name the button; closing pass: the hybrid)
  // HumanShell from the settings
  assert.equal(new HumanShell(new THREE.Group(), { settings: fresh }).autoMoveStyle, 'blink');
});

// ------------------------------------------------------------------- 8 --

test('8. storage that throws: the lesson is due once this page load, then not again', () => {
  const thisLoad = new Set();
  const throws = () => {
    throw new Error('SecurityError');
  };
  assert.equal(lessonDue(throws, 'easy', thisLoad), true, 'it used to return false: no lesson ever');
  thisLoad.add('easy'); // (main.js onWarmupEnd)
  assert.equal(lessonDue(throws, 'easy', thisLoad), false);
  assert.equal(lessonDue(() => markLessonSeen('', 'easy'), 'easy', new Set()), false);
  assert.equal(lessonDue(() => null, 'easy', new Set()), true);
  assert.equal(LESSONS.easy, 'easy-1');
});
