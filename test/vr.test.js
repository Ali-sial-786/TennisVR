// The headset-only parts: the gloves and where they sit, "Align to my hand",
// the spawn facing rule, the pause menu's pages and steppers, and the
// presenter's VR touches (ball legibility, haptic cues, serve hints, match
// summary, contact-safe scoreboard repaints). Canvases are stubbed
// (helpers/fakeDom.js): the painting isn't checked here, the logic is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { createHandMesh, gripHandMount, BALL_OFFSET, GRIP_HANDLE_RADIUS } from '../src/player/hands.js';
import { alignTrims, ALIGN_LIMITS } from '../src/player/racketSetup.js';
import { mountMatrix, RacketRig } from '../src/racket/racketRig.js';
import { HumanShell, SPAWN_YAW_TOLERANCE } from '../src/game/humanShell.js';
import { FadeScreen } from '../src/player/comfort.js';
import { VRMenu, MENU_PX, MENU_SIZE } from '../src/ui/vrMenu.js';
import { PauseMenu, ALIGN_TEXT } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';
import { TennisGame, GAME } from '../src/game/game.js';
import { Presenter, vrBallScale, SERVE_HINT, SERVE_HINTS_PER_SESSION } from '../src/game/presenter.js';
import { NEAR, FAR } from '../src/core/constants.js';

installFakeDom();

const DEG = Math.PI / 180;
const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} expected ${b}, got ${a}`);
const rng = (() => {
  let a = 12345;
  return () => ((a = (a * 1103515245 + 12345) >>> 0) / 2 ** 32);
})();
const randomQuat = () => new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * 3, (rng() - 0.5) * 6, (rng() - 0.5) * 3));

// ------------------------------------------------------------------ hands --

test('the off-hand glove holds the ball in front of its palm, in true grip space', () => {
  for (const hand of ['left', 'right']) {
    const g = createHandMesh(hand, { pose: 'hold' });
    assert.equal(g.children.length, 1, 'one mesh = one draw call');
    const box = new THREE.Box3().setFromBufferAttribute(g.children[0].geometry.attributes.position);
    const b = BALL_OFFSET[hand];
    assert.ok(box.containsPoint(b), `${hand}: the ball centre is inside the glove's bounds`);
    // palm side (-X right, +X left), forward of the grip origin (-Y: away from the wrist)
    assert.ok(hand === 'right' ? b.x < -0.03 : b.x > 0.03, `${hand}: palm side`);
    assert.ok(b.y < -0.03, `${hand}: toward the fingers, away from the wrist`);
    // the cuff (wrist) is back along the forearm (+Y), the fingers forward (-Y)
    assert.ok(box.max.y > 0.1 && box.min.y < -0.08, `${hand}: wrist +Y, fingers -Y (${box.min.y}, ${box.max.y})`);
  }
});

test('the racket-hand glove wraps the handle without going into it', () => {
  const R = GRIP_HANDLE_RADIUS;
  for (const hand of ['left', 'right']) {
    const g = createHandMesh(hand, { pose: 'grip' });
    assert.equal(g.children.length, 1, 'one mesh = one draw call');
    const pos = g.children[0].geometry.attributes.position;
    let deep = 0;
    const sides = { px: 0, nx: 0, py: 0, ny: 0 };
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (z < -0.045 || z > 0.06) continue;
      const r = Math.hypot(x, y);
      if (r < R - 0.007) deep++;
      if (r < R + 0.03) {
        if (x > R * 0.7) sides.px++;
        if (x < -R * 0.7) sides.nx++;
        if (y > R * 0.7) sides.py++;
        if (y < -R * 0.7) sides.ny++;
      }
    }
    assert.equal(deep, 0, `${hand}: nothing deep inside the handle`);
    for (const [k, n] of Object.entries(sides)) assert.ok(n > 20, `${hand}: glove on the ${k} side of the handle (${n})`);
  }
});

test('the racket-hand glove stays on the handle and on the controller whatever the trims', () => {
  const ONE = new THREE.Vector3(1, 1, 1);
  for (const hand of ['left', 'right']) {
    for (let k = 0; k < 20; k++) {
      const trims = { rollDeg: Math.round((rng() - 0.5) * 90), pitchDeg: Math.round((rng() - 0.5) * 60), offsetMm: Math.round((rng() - 0.5) * 120) };
      const grip = new THREE.Matrix4().compose(new THREE.Vector3(rng(), 1 + rng(), 10 + rng()), randomQuat(), ONE);
      const racket = grip.clone().multiply(mountMatrix(hand, trims));
      const handM = racket.clone().multiply(gripHandMount(hand, trims));
      const hp = new THREE.Vector3().setFromMatrixPosition(handM);
      assert.ok(hp.distanceTo(new THREE.Vector3().setFromMatrixPosition(grip)) < 1e-9, 'glove origin = controller grip origin');
      // the handle runs straight through the fist: glove -Z along the racket +Y
      const shaft = new THREE.Vector3().setFromMatrixColumn(racket, 1);
      const handZ = new THREE.Vector3().setFromMatrixColumn(handM, 2);
      close(handZ.dot(shaft), -1, 1e-9, 'glove -Z = shaft');
      // with no pitch the glove IS the controller grip, whatever the roll
      const flat = grip.clone().multiply(mountMatrix(hand, { ...trims, pitchDeg: 0 })).multiply(gripHandMount(hand, { ...trims, pitchDeg: 0 }));
      const qa = new THREE.Quaternion().setFromRotationMatrix(flat);
      const qg = new THREE.Quaternion().setFromRotationMatrix(grip);
      close(Math.abs(qa.dot(qg)), 1, 1e-9, 'pitch 0: glove orientation = grip orientation');
    }
  }
});

// ------------------------------------------------------------- alignment --

// The grip orientation that holds the racket upright, strings facing the
// far wall (face sign s), with these trims.
function gripFor(hand, rollDeg, pitchDeg, s = 1, yawJitter = 0) {
  // racket axes: Y = up, Z = s * (0,0,1) (string normal along z), X = Y x Z
  const Y = new THREE.Vector3(0, 1, 0);
  const Z = new THREE.Vector3(0, 0, s);
  const X = new THREE.Vector3().crossVectors(Y, Z);
  const racketQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
  if (yawJitter) racketQ.premultiply(new THREE.Quaternion().setFromAxisAngle(Y, yawJitter));
  const mountQ = new THREE.Quaternion().setFromRotationMatrix(mountMatrix(hand, { rollDeg, pitchDeg }));
  return racketQ.multiply(mountQ.invert());
}

test('"Align to my hand" recovers the trims from how the controller is held', () => {
  for (const hand of ['left', 'right']) {
    for (const [roll, pitch] of [[0, 0], [15, -20], [-30, 10], [40, -25], [-5, 28]]) {
      for (const s of [1, -1]) {
        const r = alignTrims(gripFor(hand, roll, pitch, s), hand);
        assert.ok(r.ok, `${hand} ${roll}/${pitch}`);
        close(r.rollDeg, roll, 1, `${hand} roll`);
        close(r.pitchDeg, pitch, 1, `${hand} pitch`);
        assert.equal(r.clamped, false);
        assert.ok(r.shaftErrorDeg < 1 && r.faceErrorDeg < 1.5, `${hand}: errors ${r.shaftErrorDeg} ${r.faceErrorDeg}`);
      }
    }
  }
});

test('"Align to my hand" makes the real RacketRig point up with the strings to the far wall', () => {
  for (const hand of ['left', 'right']) {
    const q = gripFor(hand, 22, -17, 1, 0.08); // a slightly crooked hold
    const r = alignTrims(q, hand);
    const rig = new RacketRig({ hand, trims: { rollDeg: r.rollDeg, pitchDeg: r.pitchDeg }, filter: false });
    rig.update({ position: new THREE.Vector3(0, 1.4, 11), quaternion: q }, 1 / 72);
    const shaft = new THREE.Vector3(0, 1, 0).applyQuaternion(rig.pose.quaternion);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(rig.pose.quaternion);
    assert.ok(shaft.y > Math.cos(2 * DEG), `${hand}: shaft vertical (${shaft.toArray()})`);
    assert.ok(Math.abs(normal.z) > Math.cos(6 * DEG), `${hand}: strings face the far wall (${normal.toArray()})`);
  }
});

test('"Align to my hand" clamps to the ranges and refuses a flat palm', () => {
  const r = alignTrims(gripFor('right', 60, -45), 'right');
  assert.ok(r.ok && r.clamped);
  assert.equal(r.rollDeg, ALIGN_LIMITS.rollDeg);
  assert.equal(r.pitchDeg, -ALIGN_LIMITS.pitchDeg);
  // palm facing the floor: the palm plane is horizontal, no pitch makes the shaft vertical
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2); // grip +X (palm normal) -> up
  const bad = alignTrims(flat, 'right');
  assert.equal(bad.ok, false);
  assert.ok(bad.reason.length > 0);
});

// ----------------------------------------------------------- spawn facing --

function spawnSetup(headYaw, recentre = false) {
  const rig = new THREE.Group();
  const shell = new HumanShell(rig, { settings: { hand: 'right' } });
  const game = {
    spawnRequest: { position: new THREE.Vector3(1, 1.7, 12.3), yaw: 0, recentre },
    playerBounds: { minX: -9, maxX: 9, minZ: 0.35, maxZ: 18 },
    done: 0,
    spawnDone() {
      this.spawnRequest = null;
      this.done++;
    },
    rigJumped() {},
  };
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), headYaw);
  const xr = { head: { position: new THREE.Vector3(0.2, 1.62, -0.1), quaternion: q, yaw: headYaw, tracked: true }, hands: { left: null, right: null } };
  return { rig, shell, game, xr };
}

test('a spawn faces you at the net only when you are more than 25° off', () => {
  // small error: no needless rotation, but you are on the spot
  const a = spawnSetup(10 * DEG);
  a.shell.update(1 / 72, a.xr, a.game);
  assert.equal(a.game.done, 1);
  close(a.rig.rotation.y, 0, 1e-12, 'rig not turned');
  const h = a.shell.headWorld(new THREE.Vector3());
  close(h.x, 1, 1e-9);
  close(h.z, 12.3, 1e-9);
  close(a.shell.lastSpawnTurn, 0, 1e-12);
  // big error (you turned round chasing a ball): face the net
  const b = spawnSetup(70 * DEG);
  b.shell.update(1 / 72, b.xr, b.game);
  close(b.shell.loco.headYawWorld(), 0, 1e-9, 'facing the net');
  close(b.shell.lastSpawnTurn, -70 * DEG, 1e-9);
  // just past the tolerance either way
  const c = spawnSetup(-(SPAWN_YAW_TOLERANCE + 0.01));
  c.shell.update(1 / 72, c.xr, c.game);
  close(c.shell.loco.headYawWorld(), 0, 1e-9);
  // an explicit re-centre always faces the net
  const d = spawnSetup(10 * DEG, true);
  d.shell.update(1 / 72, d.xr, d.game);
  close(d.shell.loco.headYawWorld(), 0, 1e-9, 're-centre aligns');
  // spawns never pitch, roll or lift the rig
  for (const s of [a, b, c, d]) {
    assert.equal(s.rig.rotation.x, 0);
    assert.equal(s.rig.rotation.z, 0);
    assert.equal(s.rig.position.y, 0);
  }
});

test('a spawn interrupted by a cut fade restarts it, and reset() clears it', () => {
  const s = spawnSetup(0);
  const fade = new FadeScreen(null);
  const shell = new HumanShell(s.rig, { settings: {}, fade });
  shell.update(1 / 72, s.xr, s.game);
  assert.equal(shell.spawnPhase, 'out');
  fade.set(0); // e.g. the session ended / something else cut the fade
  shell.update(1 / 72, s.xr, s.game);
  assert.ok(fade.busy, 'fade out started again');
  for (let i = 0; i < 40 && s.game.done === 0; i++) {
    fade.update(1 / 72);
    shell.update(1 / 72, s.xr, s.game);
  }
  assert.equal(s.game.done, 1, 'the spawn completed');
  shell.spawnPhase = 'out';
  shell.reset();
  assert.equal(shell.spawnPhase, 'idle');
});

test('a long frame moves the rig no further than the game step it is clamped to', () => {
  // The game clamps a hitch to GAME.maxDt (slow motion); the stick locomotion
  // must use the same step, or the rig outruns the slowed ball and RacketRig
  // (world motion / game dt) reads the extra rig jump as racket speed.
  const s = spawnSetup(0);
  s.game.spawnRequest = null;
  s.xr.head.position.set(0, 1.62, 0);
  s.rig.position.set(0, 0, 14); // behind the baseline, room to run at the net
  s.xr.hands.left = { tracked: false, stick: { x: 0, y: -1 }, trigger: 0, squeeze: 0 }; // full sprint ahead
  for (let i = 0; i < 60; i++) s.shell.update(1 / 72, s.xr, s.game);
  const v = s.shell.loco.speed;
  assert.ok(v > 6, `at a sprint (${v})`);
  const z0 = s.rig.position.z;
  s.shell.update(0.1, s.xr, s.game); // a 100 ms hitch
  const moved = z0 - s.rig.position.z;
  assert.ok(moved > 0 && moved <= v * GAME.maxDt + 1e-9, `a 100 ms frame moved the rig ${moved.toFixed(3)} m (game step allows ${(v * GAME.maxDt).toFixed(3)})`);
});

// ------------------------------------------------------------- the menu --

function menuSetup(settings = { ...DEFAULT_SETTINGS }) {
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const pause = new PauseMenu(menu, { settings, sessionLine: () => 'Session best rally 7 · 3 rallies' });
  const head = { position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() };
  pause.open(head);
  return { menu, pause, settings };
}

// An aim pose (world) from 0.6 m in front of the panel at canvas point pt.
function aimAt(menu, pt) {
  const lx = (pt.x / MENU_PX - 0.5) * MENU_SIZE;
  const ly = (0.5 - pt.y / MENU_PX) * MENU_SIZE;
  const target = menu.panel.position.clone().addScaledVector(menu.right, lx).addScaledVector(menu.up, ly);
  const origin = menu.panel.position.clone().addScaledVector(menu.normal, 0.6).add(new THREE.Vector3(0.1, -0.2, 0));
  const m = new THREE.Matrix4().lookAt(origin, target, new THREE.Vector3(0, 1, 0));
  return { position: origin, quaternion: new THREE.Quaternion().setFromRotationMatrix(m) };
}

const ids = (menu) => menu.items.map((it) => it.id);

test('pause menu: pages, legible row counts, back navigation', () => {
  const { menu, pause } = menuSetup();
  assert.deepEqual(ids(menu), ['resume', 'restart', 'page:game', 'page:comfort', 'page:racket', 'session', 'exit']);
  for (const page of ['game', 'comfort', 'racket']) {
    pause.go(page);
    assert.ok(menu.items.length <= 8, `${page}: ${menu.items.length} rows`);
    assert.equal(menu.items[menu.items.length - 1].id, 'back');
    // every button row is tall enough for ~40 px labels
    for (let i = 0; i < menu.items.length; i++) if (menu.items[i].kind !== 'text') assert.ok(menu.rects[i].h >= 84, `${page} row ${menu.items[i].id}: ${menu.rects[i].h} px`);
  }
  pause.go('game');
  assert.deepEqual(ids(menu), ['mode', 'difficulty', 'surface', 'sets', 'hand', 'graphics', 'back']);
  pause.go('comfort');
  assert.deepEqual(ids(menu), ['turn', 'vignette', 'moveSpeed', 'tossAssist', 'volume', 'voice', 'back']);
  pause.go('racket');
  assert.deepEqual(ids(menu), ['align', 'gripRollDeg', 'gripPitchDeg', 'gripOffsetMm', 'swingScale', 'resetRacket', 'back']);
  assert.equal(menu.items.find((it) => it.id === 'difficulty'), undefined);
  pause.go('align');
  assert.equal(menu.items[0].label, ALIGN_TEXT);
  assert.equal(pause.back(), false);
  assert.equal(pause.page, 'racket');
  assert.equal(pause.back(), false);
  assert.equal(pause.page, 'main');
  assert.equal(pause.back(), true, 'B on the first page closes');
  assert.equal(menu.isOpen, false);
});

test('pause menu: steppers click only on − / +, step 5°, stop at the ends; choices go both ways', () => {
  const { menu, pause, settings } = menuSetup({ ...DEFAULT_SETTINGS, gripRollDeg: 40 });
  pause.go('racket');
  // the value between the buttons does nothing
  assert.equal(menu.update(aimAt(menu, menu.itemPoint('gripRollDeg', 0)), true), null);
  // +: from 40 to 45, then it stays at 45
  let id = menu.update(aimAt(menu, menu.itemPoint('gripRollDeg', 1)), true);
  assert.equal(id, 'gripRollDeg');
  assert.equal(menu.clickDir, 1);
  let r = pause.handle(id, menu.clickDir);
  assert.deepEqual(r, { type: 'setting', key: 'gripRollDeg', value: 45 });
  settings.gripRollDeg = 45;
  assert.equal(pause.handle('gripRollDeg', 1).value, 45, 'no wrap at the end');
  // −
  id = menu.update(aimAt(menu, menu.itemPoint('gripPitchDeg', -1)), true);
  assert.equal(id, 'gripPitchDeg');
  assert.equal(menu.clickDir, -1);
  assert.equal(pause.handle(id, -1).value, -30);
  assert.equal(pause.handle('gripOffsetMm', 1).value, 40, 'slide steps 10 mm');
  assert.equal(pause.handle('swingScale', -1).value, 0.95);
  // a hover that moves between − and + is a new hover (haptic tick)
  menu.update(aimAt(menu, menu.itemPoint('gripRollDeg', -1)), false);
  menu.update(aimAt(menu, menu.itemPoint('gripRollDeg', 1)), false);
  assert.ok(menu.hoverChanged && menu.hoverPart === 1);
  // choices: a click on the row steps forward, on the left chevron back
  pause.go('game');
  id = menu.update(aimAt(menu, menu.itemPoint('surface', 0)), true);
  assert.equal(pause.handle(id, menu.clickDir).value, 'clay');
  id = menu.update(aimAt(menu, menu.itemPoint('surface', -1)), true);
  assert.equal(menu.clickDir, -1);
  assert.equal(pause.handle(id, menu.clickDir).value, 'grass');
  // Turn combines the turn mode and the snap angle
  assert.deepEqual(pause.handle('turn', 1), { type: 'turn', turnMode: 'snap', snapDeg: 30 });
  settings.snapDeg = 30;
  assert.deepEqual(pause.handle('turn', 1), { type: 'turn', turnMode: 'smooth', snapDeg: null });
  // text rows are never picked
  pause.go('main');
  const i = menu.items.findIndex((it) => it.id === 'session');
  const rr = menu.rects[i];
  assert.equal(menu.update(aimAt(menu, { x: rr.x + rr.w / 2, y: rr.y + rr.h / 2 }), true), null);
});

// -------------------------------------------------------------- presenter --

function presenterSetup(gameOpts = {}) {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: 4, height: 2 };
  const world = { scoreboard, update() {}, addBounceMark() {}, cheer() {} };
  const scene = new THREE.Scene();
  const pulses = [];
  const presenter = new Presenter({ scene, world, pulse: (hand, intensity, ms) => pulses.push({ hand, intensity, ms }), settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR, ...gameOpts });
  presenter.setGame(game);
  presenter.vr = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  return { presenter, game, camera, pulses };
}

test('VR ball: life-size within 6 m and in a hand, larger far away, eased up, never popping', () => {
  assert.equal(vrBallScale(0.5), 1);
  assert.equal(vrBallScale(6), 1);
  close(vrBallScale(16), 1.45, 1e-12);
  assert.equal(vrBallScale(40), 1.75);
  const { presenter, game, camera } = presenterSetup();
  game.spawnDone();
  presenter.update(1 / 72, camera, null);
  game.ballHeld = null;
  game.ballInPlay = true;
  const st = game.ball.state;
  // a ball appearing 24 m away grows smoothly from life-size
  st.position.set(0, 1.5, -11.7);
  let prev = presenter.ballScale;
  for (let i = 0; i < 90; i++) {
    presenter.update(1 / 72, camera, null);
    const s = presenter.ballView.mesh.scale.x;
    assert.ok(s - prev < 0.06, `no pop (${prev} -> ${s})`);
    prev = s;
  }
  close(prev, 1.75, 0.01, 'settles at the far-distance size');
  // it comes toward you: shrinks with the distance at once, life-size inside 6 m
  for (const z of [-5, 0, 4, 7, 9, 12]) {
    st.position.set(0, 1.2, z);
    presenter.update(1 / 72, camera, null);
    const d = st.position.distanceTo(camera.position);
    close(presenter.ballView.mesh.scale.x, vrBallScale(d), 1e-12, `at ${d.toFixed(1)} m`);
  }
  assert.equal(presenter.ballView.mesh.scale.x, 1);
  // a ball in the far player's hand is never enlarged
  st.position.set(0, 1.5, -11.7);
  game.ballHeld = FAR;
  game.far.pose.ballInHand = true;
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.ballView.mesh.scale.x, 1);
  // the desktop law is untouched when vr is off
  presenter.vr = false;
  presenter.minBallPixels = 0;
  game.ballHeld = null;
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.ballView.mesh.scale.x, 1);
});

test('haptics: every contact on the racket hand, a tick as the toss leaves, a double tick for a point won', () => {
  const { presenter, game, camera, pulses } = presenterSetup();
  presenter.update(1 / 72, camera, null);
  pulses.length = 0;
  game.events.push({ type: 'haptic', hand: 'racket', intensity: 0.7, duration: 30 });
  game.events.push({ type: 'toss', by: NEAR, drop: false });
  presenter.update(1 / 72, camera, null);
  assert.deepEqual(pulses.map((p) => p.hand), ['right', 'left']);
  assert.ok(pulses[1].intensity < 0.3, 'the toss tick is faint');
  pulses.length = 0;
  game.events.push({ type: 'decision', decision: { type: 'point', winner: FAR, reason: 'winner' }, server: NEAR, rallyLength: 3 });
  for (let i = 0; i < 30; i++) presenter.update(1 / 72, camera, null);
  assert.equal(pulses.length, 0, 'nothing when you lose the point');
  game.events.push({ type: 'decision', decision: { type: 'point', winner: NEAR, reason: 'winner' }, server: NEAR, rallyLength: 5 });
  presenter.update(1 / 72, camera, null);
  assert.equal(pulses.length, 1);
  for (let i = 0; i < 30; i++) presenter.update(1 / 72, camera, null);
  assert.equal(pulses.length, 2, 'double tick');
  assert.ok(pulses.every((p) => p.hand === 'right'));
  // a left-hander's racket hand is the left
  presenter.setHand('left');
  pulses.length = 0;
  game.events.push({ type: 'haptic', hand: 'racket', intensity: 0.5, duration: 20 });
  presenter.update(1 / 72, camera, null);
  assert.equal(pulses[0].hand, 'left');
});

test('serve hints: shown while you hold the ball, the first three serves of a session only', () => {
  const { presenter, game, camera } = presenterSetup();
  game.spawnDone(); // in place: the ball is in your hand
  assert.ok(game.toss.armed && game.state === 'ready' && game.server === NEAR);
  const shown = () => presenter.callout.current && presenter.callout.current.text === SERVE_HINT;
  presenter.update(1 / 72, camera, null);
  assert.ok(shown(), 'first hint');
  for (let k = 2; k <= SERVE_HINTS_PER_SESSION + 2; k++) {
    presenter.callout.clear();
    game.events.push({ type: 'toss', by: NEAR }, { type: 'serveReady', server: NEAR, serveSide: 'deuce', serveNumber: 1 });
    presenter.update(1 / 72, camera, null);
    assert.equal(!!shown(), k <= SERVE_HINTS_PER_SESSION, `serve ${k}`);
  }
  assert.equal(presenter.counters.hints, SERVE_HINTS_PER_SESSION);
  // the hint fades as soon as the ball leaves your hand
  presenter.callout.clear();
  presenter.resetSession();
  game.events.push({ type: 'serveReady', server: NEAR, serveSide: 'deuce', serveNumber: 1 });
  presenter.update(1 / 72, camera, null);
  assert.ok(shown());
  game.events.push({ type: 'toss', by: NEAR });
  for (let i = 0; i < 40; i++) presenter.update(1 / 72, camera, null);
  assert.ok(!shown(), 'gone within ~0.5 s of the toss');
  presenter.resetSession();
  presenter.callout.clear();
  game.events.push({ type: 'serveReady', server: NEAR, serveSide: 'deuce', serveNumber: 1 });
  presenter.update(1 / 72, camera, null);
  assert.ok(shown(), 'a new session hints again');
  // never on the desktop views
  const d = presenterSetup();
  d.presenter.vr = false;
  d.game.spawnDone();
  d.presenter.update(1 / 72, d.camera, null);
  assert.equal(d.presenter.counters.hints, 0);
});

test('match summary: per-player stats card at match point, kept on the scoreboard until restart', () => {
  const { presenter, game, camera } = presenterSetup();
  presenter.update(1 / 72, camera, null);
  const point = (winner, reason, server, rallyLength = 1) => game.events.push({ type: 'decision', decision: { type: 'point', winner, reason }, server, rallyLength });
  game.events.push({ type: 'serveSpeed', by: NEAR, kmh: 151.2 }, { type: 'serveSpeed', by: FAR, kmh: 120 });
  point(NEAR, 'ace', NEAR);
  point(NEAR, 'winner', NEAR, 7);
  point(FAR, 'double-fault', NEAR);
  point(FAR, 'winner', FAR, 12);
  point(NEAR, 'out', FAR, 4);
  game.events.push({ type: 'matchOver', winner: NEAR, sets: [[6, 3]] });
  presenter.update(1 / 72, camera, null);
  const card = presenter.lastCard;
  assert.ok(card && card.title === 'YOU WIN 6–3', card && card.title);
  const row = (label) => card.rows.find((r) => r[0] === label);
  assert.deepEqual(row('Points won').slice(1, 3), [3, 2]);
  assert.deepEqual(row('Aces').slice(1, 3), [1, 0]);
  assert.deepEqual(row('Winners').slice(1, 3), [1, 1]);
  assert.deepEqual(row('Double faults').slice(1, 3), [1, 0]);
  assert.deepEqual(row('Fastest serve km/h').slice(1, 3), [151, 120]);
  assert.equal(row('Longest rally')[1], 12);
  assert.equal(presenter.callout.current.card, card, 'shown as a card');
  assert.ok(presenter.callout.current.seconds >= 8);
  assert.ok(/Aces 1–0/.test(presenter.summaryLine));
  // on the scoreboard while the match is over
  game.state = 'matchOver';
  game.board.version++;
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.scoreboard.extras.info, presenter.summaryLine);
  // a restart clears it
  game.restart();
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.summaryLine, '');
});

test('practice: session bests on a card when the practice restarts, and on the pause menu', () => {
  const { presenter, game, camera } = presenterSetup({ mode: 'rally' });
  presenter.update(1 / 72, camera, null);
  for (let i = 0; i < 4; i++) {
    game.rally.count = 3 + i;
    game.events.push({ type: 'decision', decision: { type: 'point', winner: FAR, reason: 'out' }, server: FAR, rallyLength: 3 + i });
    presenter.update(1 / 72, camera, null);
  }
  assert.ok(/best rally 6/.test(presenter.sessionLine()), presenter.sessionLine());
  game.restart();
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.lastCard.title, 'RALLY PRACTICE');
  assert.equal(presenter.lastCard.rows[0][1], 6);
});

test('the scoreboard never re-uploads while a ball is in play', () => {
  // a 1024 x 512 canvas upload is a hitch on a headset; the emulated session
  // caught one in most rallies when it was allowed with the ball going away
  const { presenter, game, camera } = presenterSetup();
  presenter.update(1 / 72, camera, null);
  presenter.update(1 / 72, camera, null);
  const n0 = presenter.boardRepaints;
  game.state = 'live';
  game.ballHeld = null;
  game.ballInPlay = true;
  game.ball.state.position.set(0.5, 1.2, 4);
  game.ball.state.velocity.set(0, 0, 25); // toward you
  game.board.version++;
  for (let i = 0; i < 60; i++) presenter.update(1 / 72, camera, null);
  assert.equal(presenter.boardRepaints, n0, 'deferred');
  game.ball.state.position.set(0, 1.5, -4);
  game.ball.state.velocity.set(0, 0, -25); // your shot, going away: still a rally
  for (let i = 0; i < 60; i++) presenter.update(1 / 72, camera, null);
  assert.equal(presenter.boardRepaints, n0, 'not mid-rally either');
  game.state = 'pointOver';
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.boardRepaints, n0 + 1, 'painted as the point ends');
  // and never while you toss to serve
  game.state = 'toss';
  game.server = NEAR;
  game.board.version++;
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.boardRepaints, n0 + 1);
});
