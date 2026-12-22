// Round 8 integration: what the four round 8 passes (the first ten minutes,
// the menus, the art, real-device hardening) decide together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';

installFakeDom();
const { Warmup, WARMUP, READY_STEP, readyText } = await import('../src/ui/tutorial.js');
const { NEAR } = await import('../src/core/constants.js');

const V = (x, y, z) => new THREE.Vector3(x, y, z);

test('the ready step: after 20 s without a trigger it says either hand is fine and pulses its key line, and still waits for a trigger', () => {
  const hands = [];
  const w = new Warmup({ canvas: fakeCanvas(), actions: { setMode() {}, feedSide() {}, cheer() {}, setHand: (h) => hands.push(h), setStance() {}, finish() {} } });
  const game = { state: 'ready', server: NEAR, paused: true, ballHeld: NEAR, ballInPlay: false, ball: { state: { velocity: V(0, 0, 0) } } };
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 12);
  camera.updateMatrixWorld();
  const f = { game, head: { position: V(0, 1.7, 12), quaternion: new THREE.Quaternion() }, rigYaw: 0, spawning: false, trigger: false, triggerHand: null, aPressed: false, eye: 1.65, camera };
  const step = (s, extra = {}) => {
    Object.assign(f, { trigger: false, triggerHand: null }, extra);
    if (extra.triggerHand) f.trigger = true;
    w.update(s, f);
  };
  w.start({ hand: 'right', assist: 'easy', ready: true });
  assert.equal(WARMUP.readyNudgeS, 20);
  assert.doesNotMatch(readyText('hand').body, /Either hand/);
  assert.match(readyText('hand', { nudge: true }).body, /^Either hand is fine — pull its trigger/);
  for (let t = 0; t < WARMUP.readyNudgeS - 0.5; t += 0.25) step(0.25);
  assert.equal(w.readyNudge, false);
  assert.equal(w.nudgeBar.visible, false);
  const paints = w.paints;
  for (let t = 0; t < 1; t += 0.25) step(0.25);
  assert.ok(w.readyNudge, 'nudged at 20 s');
  assert.equal(w.paints, paints + 1, 'one repaint with the new line');
  assert.ok(w.nudgeBar.visible, 'the bar under the key line');
  const ops = new Set();
  for (let t = 0; t < 1; t += 1 / 72) {
    step(1 / 72);
    ops.add(Math.round(w.nudgeMaterial.opacity * 10));
  }
  assert.ok(ops.size >= 4, `it pulses (${[...ops]})`);
  assert.equal(w.paints, paints + 1, 'the pulse uploads nothing');
  for (let t = 0; t < 300; t += 0.5) step(0.5);
  assert.equal(w.step, READY_STEP, 'no auto-advance: only a trigger can say which hand');
  step(1 / 72, { triggerHand: 'left' });
  assert.deepEqual(hands, ['left']);
  step(1 / 72);
  assert.equal(w.nudgeBar.visible, false, 'gone with the answer');
});

// ------------------------------------------------- the pre-match card's hold --
const { Tournament } = await import('../src/game/tournament.js');
const { TennisGame } = await import('../src/game/game.js');
const { FAR } = await import('../src/core/constants.js');
const { TourFlow } = await import('../src/app/tourFlow.js');
const { markFormatSeen, OK_KEY } = await import('../src/ui/tournamentCards.js');

function stubAI(o) {
  return { side: o.side, handed: o.handed, pose: { position: { x: 0, y: 0, z: -12, clone() { return { ...this }; } }, ballInHand: false, yaw: 0 }, beginPoint() {}, onPointOver() {}, update() { return null; }, setSkill() {}, setSurface() {}, setCooperative() {}, setFeeding() {} };
}
const newGame = (extra = {}) => new TennisGame({ seed: 1, nearPlayer: 'human', difficulty: 'rookie', format: 'tiebreak', firstServer: FAR, makeAI: stubAI, ...extra });
function flowHarness(seen = '') {
  const h = { game: newGame(), seen, cards: [], cardUp: false, menuOpen: false };
  const d = {
    game: () => h.game, xr: () => true,
    startGame: (extra) => (h.game = newGame(extra || {})),
    setVenue() {}, showCard: (c) => { h.cards.push(c); h.cardUp = true; }, clearCards: () => (h.cardUp = false), dismissCard: () => (h.cardUp = false), cardUp: () => h.cardUp,
    showIntro: (g) => { const c = h.flow.introCard(g, 'Pemberton serves first'); if (c) d.showCard(c); },
    closeMenu: () => (h.menuOpen = false), menuOpen: () => h.menuOpen, pauseGo() {}, pauseRefresh() {}, warmupActive: () => false, stopWarmup() {}, store() {}, seed: () => 7,
    savedTime: () => 'day', savedSurface: () => 'hard', worldTime: () => 'day', minutes: () => 1,
    formatsSeen: () => h.seen, markFormat: (f) => (h.seen = markFormatSeen(h.seen, f)),
    ordinaryIntro: () => ({ title: 'Match · Beginner', opponent: 'Beginner', surface: 'Hard', style: 'Easy' }),
  };
  h.flow = new TourFlow(new Tournament(null), d);
  return h;
}

test('the pre-match card holds only a tournament match or a format it explains, always with its primary chip, and never outlives its match', () => {
  // an ordinary match in a format you know, the opponent serving: the card, no hold (it goes with the toss)
  let h = flowHarness('tiebreak');
  let c = h.flow.introCard(h.game, 'Pemberton serves first');
  assert.equal(c.kind, 'intro');
  assert.equal(h.flow.hold, false, 'a known format: not held');
  assert.equal(h.flow.await, 'intro');
  // a format new to you with the opponent serving (?server=far): held, with the chip that answers it
  h = flowHarness('');
  c = h.flow.introCard(h.game, 'Pemberton serves first');
  assert.ok(c.explain, 'explained');
  assert.equal(h.flow.hold, true);
  assert.deepEqual(c.actions[0], [OK_KEY, 'Play']);
  assert.match(c.footer, /^Trigger or A \/ X {2}Play/);
  // a menu open and close: the card comes back while it holds (never a hold with nothing up)
  h.menuOpen = true;
  h.cardUp = false;
  assert.equal(h.flow.tick(), false, 'not over the menu');
  h.menuOpen = false;
  assert.equal(h.flow.tick(), true, 'shown again once the menu is closed');
  assert.equal(h.cards.at(-1), c);
  // a restart (a new score: Restart match, a new Match length) lets the hold go with its match
  h.game.restart();
  h.flow.tick();
  assert.equal(h.flow.hold, false, 'a restart lets it go');
  assert.equal(h.flow.await, null);
  // a new mode (rally practice) lets it go
  h = flowHarness('');
  h.flow.introCard(h.game, 'Pemberton serves first');
  assert.equal(h.flow.hold, true);
  h.game.configure({ mode: 'rally' });
  h.flow.tick();
  assert.equal(h.flow.hold, false, 'a new mode lets it go');
  // another game (Exit VR and in again: a new session's game) lets it go, and so does a session's end
  h = flowHarness('');
  h.flow.introCard(h.game, 'Pemberton serves first');
  h.game = newGame();
  h.flow.tick();
  assert.equal(h.flow.hold, false, 'another game lets it go');
  h = flowHarness('');
  h.flow.introCard(h.game, 'Pemberton serves first');
  h.flow.endSession();
  assert.equal(h.flow.hold, false, 'Exit VR');
  // a tournament match whose coin toss gives the opponent the serve: held (round 7), with its chip
  h = flowHarness('tiebreak,quick,one,three');
  h.flow.tour.start('city', 4);
  h.flow.startMatch({ draw: false });
  h.game.server = FAR;
  c = h.flow.introCard(h.game, 'Okafor serves first');
  assert.equal(h.flow.hold, true);
  assert.equal(c.actions[0][0], OK_KEY);
  assert.equal(h.flow.trigger(), true, 'the trigger answers it');
  assert.equal(h.flow.hold, false);
  // a tournament match in a format new to you: you serve first (round 8), so nothing holds
  h = flowHarness('');
  h.flow.tour.start('city', 4);
  h.flow.startMatch({ draw: false });
  assert.equal(h.game.server, NEAR);
  h.flow.introCard(h.game, 'You serve first');
  assert.equal(h.flow.hold, false);
});

// ------------------------------------------------- Your session: top-aligned --
const { VRMenu } = await import('../src/ui/vrMenu.js');
const { PauseMenu } = await import('../src/ui/pauseMenu.js');
const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');

test('"Your session" and its Details start at the top of the panel (a page of reading), a page of buttons stays centred', () => {
  const menu = new VRMenu({ canvas: fakeCanvas(1024, 1024) });
  const pause = new PauseMenu(menu, {
    settings: { ...DEFAULT_SETTINGS },
    report: () => ({ rows: ['SERVE  4 tosses', 'ERRORS  none'], tryLine: 'Try: Looking good! Try the next opponent up.', status: '', summary: [['Points won', '3–1'], ['Frame rate', 'Smooth', 'good']], headline: '2 min this session', code: 'AAAA-AAAA' }),
  });
  pause.open({ position: V(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  pause.go('help');
  menu._layout();
  const helpTop = menu.rects[0].y;
  const helpBottom = menu.rects.at(-1).y + menu.rects.at(-1).h;
  pause.go('report');
  menu._layout();
  const top = menu.rects[0].y;
  assert.ok(top <= helpTop, `the report starts at ${top} px (a button page at ${helpTop})`);
  // the short page leaves its space at the bottom, not above
  const bottom = menu.rects.at(-1).y + menu.rects.at(-1).h;
  assert.ok(bottom < helpBottom, `${bottom} < ${helpBottom}`);
  pause.go('help');
  pause.go('details');
  menu._layout();
  assert.equal(menu.rects[0].y, top, 'Details the same');
});
