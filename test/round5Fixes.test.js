// Round 5 review fixes outside the line review (test/review.test.js has
// those): the Hawk-Eye panel and Restart (B3), the off hand on the grip after
// leaving VR (B5), restart() clearing Easy's per-ball state (B9), and the
// settings migration's string version and upper-case Play style (B10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { TennisGame } from '../src/game/game.js';
import { loadSettings, STORAGE_KEY, DEFAULT_SETTINGS } from '../src/ui/settings.js';
import { NEAR } from '../src/core/constants.js';

installFakeDom();
const { Presenter } = await import('../src/game/presenter.js');

function presenterFor(game) {
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  p.setGame(game);
  p.vr = true;
  return p;
}
const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
camera.position.set(0, 1.7, 12.3);
camera.updateMatrixWorld();

test('Restart during a replay takes the Hawk-Eye panel down (B3)', () => {
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR, challenges: true });
  const p = presenterFor(game);
  // a replay on screen
  p.hawkEye.active = true;
  p.hawkEye.object3D.visible = true;
  p.hawkEye.panelUniforms.uOpacity.value = 1;
  game.paused = true; // the menu is open (Restart is a menu row)
  game.restart();
  p.update(0, camera, null);
  assert.equal(p.hawkEye.active, false);
  assert.equal(p.hawkEye.object3D.visible, false);
  assert.equal(p.hawkEye.panelUniforms.uOpacity.value, 0);
});

test('leaving VR mid two-handed grip: the off hand on the handle is not left in the exhibition (B5)', () => {
  const human = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR });
  const p = presenterFor(human);
  p.offGripHand.visible = true; // as a frame of a two-handed backhand left it
  p.setGame(new TennisGame({ seed: 5, nearPlayer: 'ai', difficulty: 'pro' }));
  assert.equal(p.offGripHand.visible, false, 'setGame hides it');
  p.offGripHand.visible = true;
  p.update(1 / 60, camera, null);
  assert.equal(p.offGripHand.visible, false, 'and nobody holds a racket in the exhibition');
});

test("restart() clears Easy's floating toss, the comfort point and the swing-to-hit ball state (B9)", () => {
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR, assist: 'easy' });
  game._hang.phase = 'float';
  game._hang.t = 0.7;
  game.comfort.ready = true;
  game.easy.pending = true;
  game.easy.earlyUntil = 99;
  game.restart();
  assert.equal(game._hang.phase, 'off');
  assert.equal(game._hang.t, 0);
  assert.equal(game.comfort.ready, false);
  assert.equal(game.easy.pending, false);
  assert.equal(game.easy.earlyUntil, -1);
});

function memoryStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('settings migration: a string version is a number, an upper-case Play style is the same choice (B10)', () => {
  const load = (obj) => loadSettings({ storage: memoryStorage({ [STORAGE_KEY]: JSON.stringify(obj) }), search: '' });
  // "v":"4" is version 4: the choices are kept (it ran as v1 and wiped them)
  const v4 = load({ v: '4', difficulty: 'club', gripPitchDeg: 0, surface: 'clay', assist: 'light' });
  assert.deepEqual([v4.difficulty, v4.gripPitchDeg, v4.surface, v4.assist], ['club', 0, 'clay', 'light']);
  // "v":"5" is current: nothing migrates, Assisted sticks
  assert.equal(load({ v: '5', assist: 'full' }).assist, 'full');
  // a v4 "FULL" takes the full -> easy step like 'full' does
  assert.equal(load({ v: 4, assist: 'FULL' }).assist, 'easy');
  assert.equal(load({ v: 4, assist: ' Full ' }).assist, 'easy');
  assert.equal(load({ v: 4, assist: 'OFF' }).assist, 'off');
  // nonsense versions are version 1
  assert.equal(load({ v: 'x', difficulty: 'club' }).difficulty, DEFAULT_SETTINGS.difficulty, 'v1: the old default gives way');
});
