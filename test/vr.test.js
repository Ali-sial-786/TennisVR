// The headset-only parts: the gloves and where they sit, "Align to my hand",
// the spawn facing rule, the pause menu's pages and steppers, and the
// presenter's VR touches (ball legibility, haptic cues, serve hints, match
// summary, contact-safe scoreboard repaints). Canvases are stubbed
// (helpers/fakeDom.js): the painting isn't checked here, the logic is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { createHandMesh, setHandPose, gripHandMount, BALL_OFFSET, GRIP_HANDLE_RADIUS, HAND_POSES } from '../src/player/hands.js';
import { SpeedBoard, speedBoardSafe, serveReadout, shotReadout, boardName, BLANK_READOUT, SPEED_HIT_GUARD, SPEED_HOLD, SPEED_BOARD_PX } from '../src/ui/speedBoard.js';
import { BALL } from '../src/core/constants.js';
import { alignTrims, ALIGN_LIMITS } from '../src/player/racketSetup.js';
import { mountMatrix, RacketRig } from '../src/racket/racketRig.js';
import { HumanShell, SPAWN_YAW_TOLERANCE } from '../src/game/humanShell.js';
import { FadeScreen } from '../src/player/comfort.js';
import { VRMenu, MENU_PX, MENU_SIZE } from '../src/ui/vrMenu.js';
import { PauseMenu, ALIGN_TEXT } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';
import { TennisGame, GAME } from '../src/game/game.js';
import { Presenter, vrBallScale, SERVE_HINT, SERVE_HINT_UNTIL, serveHint, moreStatsRows } from '../src/game/presenter.js';
import { NEAR, FAR, radPerSec } from '../src/core/constants.js';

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

test('hands: within budget, one mesh, a closed wrist end, the ball held without going into it', () => {
  for (const hand of ['left', 'right']) {
    for (const pose of HAND_POSES) {
      const g = createHandMesh(hand, { pose });
      assert.equal(g.children.length, 1, `${hand} ${pose}: one mesh = one draw call`);
      const geo = g.children[0].geometry;
      const tris = geo.index.count / 3;
      assert.ok(tris < 4500, `${hand} ${pose}: ${tris} triangles`); // (3.5k before round 8's finer fingers and forearm)
      for (const a of ['position', 'normal', 'color', 'uv', 'handSkin']) assert.ok(geo.attributes[a], `${hand} ${pose}: ${a}`);
      // the forearm end is no open tube to look into (round 8: the band's
      // dish became a forearm cone, faded out to nothing by its elbow end)
      const pos = geo.attributes.position;
      const col = geo.attributes.color;
      let maxY = -Infinity;
      for (let i = 0; i < pos.count; i++) maxY = Math.max(maxY, pos.getY(i));
      const end = [];
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) > maxY - 0.006) end.push(i);
      assert.ok(end.length > 0 && end.every((i) => col.getW(i) === 0), `${hand} ${pose}: the forearm's end faded out`);
      assert.ok(maxY > 0.2, `${hand} ${pose}: a forearm beyond the band (${maxY.toFixed(3)} m)`);
      // the ball held in the cupped hand (the hand as shown, skinned)
      if (pose === 'hold') {
        const b = BALL_OFFSET[hand];
        const rig = g.userData.rig;
        const p = new THREE.Vector3();
        let inside = 0;
        for (let i = 0; i < pos.count; i++) if (rig.skinned(i, p).distanceTo(b) < BALL.radius - 0.001) inside++;
        assert.equal(inside, 0, `${hand}: nothing inside the held ball`);
      }
    }
  }
  // left = right mirrored in grip x
  const r = createHandMesh('right', { pose: 'open' }).children[0].geometry.boundingBox;
  const l = createHandMesh('left', { pose: 'open' }).children[0].geometry.boundingBox;
  close(l.min.x, -r.max.x, 1e-6, 'mirror');
  close(l.max.y, r.max.y, 1e-6, 'mirror');
});

test('hands: the off hand opens, closes and cups on the same mesh and material', () => {
  const g = createHandMesh('left', { pose: 'open' });
  const mesh = g.children[0];
  const geo = mesh.geometry;
  const mat = mesh.material;
  const rig = g.userData.rig;
  const before = rig.bones.slice();
  assert.equal(setHandPose(g, 'hold'), true);
  assert.equal(rig.cup, 1);
  assert.notDeepEqual(rig.bones, before, 'the bones moved');
  assert.equal(setHandPose(g, 'open', { trigger: 1, squeeze: 1 }), true);
  assert.equal(mesh.geometry, geo, 'same geometry: nothing re-uploaded');
  assert.equal(mesh.material, mat, 'same material: no new program, no new draw call');
  assert.equal(g.children.length, 1);
  assert.equal(setHandPose(g, 'grip'), false, 'the off hand has no racket grip');
  assert.equal(setHandPose(createHandMesh('right', { pose: 'grip' }), 'hold'), false, 'nor the racket hand a cup');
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
  const r = alignTrims(gripFor('right', 60, -65), 'right');
  assert.ok(r.ok && r.clamped);
  assert.equal(r.rollDeg, ALIGN_LIMITS.rollDeg);
  assert.equal(r.pitchDeg, ALIGN_LIMITS.pitchMin, '(round 8: the tilt reaches -50)');
  const up = alignTrims(gripFor('right', 0, 40), 'right');
  assert.equal(up.pitchDeg, ALIGN_LIMITS.pitchDeg);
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
  assert.ok(v > 3.9, `at a sprint (${v}; round 8: 4 m/s at full tilt)`);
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
  // round 8: at most 7 rows a page (labels >= 42 px: 1.2 deg), what a beginner needs two pulls away
  const { menu, pause, settings } = menuSetup();
  assert.deepEqual(ids(menu), ['resume', 'page:style', 'autoMove', 'page:game', 'page:settings', 'page:help', 'exit']);
  assert.equal(menu.items[1].value, 'Easy', 'the Play style row shows the style you are on, Easy by default');
  assert.equal(menu.status, 'Session best rally 7 · 3 rallies', 'the session so far is in the title block');
  assert.ok(menu.statusLines.length >= 1 && menu.statusLines.length <= 2);
  for (const page of ['style', 'game', 'settings', 'comfort', 'body', 'av', 'mix', 'racket', 'help']) {
    pause.go(page);
    assert.ok(menu.items.length <= 7, `${page}: ${menu.items.length} rows`);
    assert.equal(menu.items[menu.items.length - 1].id, 'back');
    // every button row is tall enough for its >= 42 px label
    for (let i = 0; i < menu.items.length; i++) if (menu.items[i].kind !== 'text') assert.ok(menu.rects[i].h >= 92, `${page} row ${menu.items[i].id}: ${menu.rects[i].h} px`);
  }
  pause.go('game');
  assert.deepEqual(ids(menu), ['mode', 'difficulty', 'surface', 'matchLength', 'restart', 'back']); // (no tour provider here: test/tournament.test.js has the Tournament row)
  assert.equal(menu.items.find((it) => it.id === 'surface').label, 'Court');
  assert.equal(menu.title, 'Match');
  // Settings: the three settings pages, the graphics and the line-call challenges (with the close-call replays)
  pause.go('settings');
  assert.deepEqual(ids(menu), ['page:comfort', 'page:av', 'page:racket', 'graphics', 'challenges', 'back']);
  assert.equal(menu.items.find((it) => it.id === 'challenges').value, 'On', 'line-call challenges are on by default');
  pause.go('comfort');
  assert.equal(menu.title, 'Controls');
  assert.deepEqual(ids(menu), ['hand', 'backhand', 'stance', 'turn', 'turnStick', 'page:body', 'back']);
  assert.deepEqual([menu.items[2].label, menu.items[2].value], ['Seated mode', 'Off']);
  // Movement & comfort: Measure me and the movement helpers (the Assisted ones only on Assisted); Back returns to Controls
  pause.go('body');
  assert.deepEqual(ids(menu), ['measure', 'moveDir', 'moveSpeed', 'vignette', 'back']);
  settings.assist = 'full';
  pause.refresh();
  // (closing fixes) under Auto-move (the default) Recover and Side-step do nothing: shown only with it off
  assert.deepEqual(ids(menu), ['measure', 'moveDir', 'moveSpeed', 'vignette', 'back']);
  settings.autoMove = 'off';
  pause.refresh();
  assert.deepEqual(ids(menu), ['measure', 'moveDir', 'moveSpeed', 'vignette', 'recover', 'sidestep', 'back']);
  assert.equal(menu.items.find((it) => it.id === 'recover').label, 'Recover to centre', 'shown only where it works: no "(Assisted)"');
  settings.assist = 'easy';
  settings.autoMove = DEFAULT_SETTINGS.autoMove;
  pause.refresh();
  assert.equal(menu.items[0].value, 'Not measured');
  pause.setNote('Measured: eyes 168 cm, reach 52 cm above them');
  assert.ok(menu.items.length <= 7 && ids(menu).includes('note'));
  pause.back();
  assert.equal(pause.page, 'comfort');
  pause.go('body');
  assert.deepEqual(pause.handle('measure'), { type: 'measure' });
  assert.equal(pause.page, 'measure');
  pause.back();
  assert.equal(pause.page, 'body');
  pause.go('av');
  assert.deepEqual(ids(menu), ['volume', 'page:mix', 'voice', 'splitCue', 'handTone', 'time', 'back']);
  // the Sound mix: one level per bus and the opponent's breathing; Back returns to Sound & display
  assert.deepEqual(pause.handle('page:mix'), { type: 'page' });
  assert.equal(menu.title, 'Sound mix');
  assert.deepEqual(ids(menu), ['sfxVolume', 'crowdVolume', 'voiceVolume', 'effort', 'back']);
  assert.deepEqual(pause.handle('crowdVolume', -1), { type: 'setting', key: 'crowdVolume', value: 0.9 });
  assert.equal(pause.back(), false);
  assert.equal(pause.page, 'av');
  assert.equal(pause.back(), false);
  assert.equal(pause.page, 'settings');
  pause.go('racket');
  assert.deepEqual(ids(menu), ['align', 'gripRollDeg', 'gripPitchDeg', 'gripOffsetMm', 'swingScale', 'resetRacket', 'back']);
  assert.equal(menu.items.find((it) => it.id === 'difficulty'), undefined);
  pause.go('align');
  assert.equal(menu.items[0].label, ALIGN_TEXT);
  assert.equal(pause.back(), false);
  assert.equal(pause.page, 'racket');
  assert.equal(pause.back(), false);
  assert.equal(pause.page, 'settings');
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
  assert.equal(pause.handle(id, -1).value, DEFAULT_SETTINGS.gripPitchDeg - 5);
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
  assert.equal(settings.turnMode, 'smooth');
  assert.deepEqual(pause.handle('turn', 1), { type: 'turn', turnMode: 'snap', snapDeg: 45 });
  settings.turnMode = 'snap';
  assert.deepEqual(pause.handle('turn', 1), { type: 'turn', turnMode: 'snap', snapDeg: 30 });
  settings.snapDeg = 30;
  assert.deepEqual(pause.handle('turn', 1), { type: 'turn', turnMode: 'smooth', snapDeg: null });
  // text rows are never picked
  pause.go('align');
  const i = menu.items.findIndex((it) => it.kind === 'text');
  const rr = menu.rects[i];
  assert.equal(menu.update(aimAt(menu, { x: rr.x + rr.w / 2, y: rr.y + rr.h / 2 }), true), null);
});

test('pause menu: the warm-up row, the warm-up and match-over versions of the first page', () => {
  let warm = false;
  let over = false;
  const settings = { ...DEFAULT_SETTINGS };
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const pause = new PauseMenu(menu, {
    settings,
    sessionLine: () => (over ? 'YOU WIN 6–4' : ''),
    warmupActive: () => warm,
    matchOver: () => over,
    nextOpponent: () => (settings.difficulty === 'legend' ? null : { value: 'club', label: 'Club · Adeyemi' }),
  });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  pause.handle('page:help');
  assert.deepEqual(ids(menu), ['warmup', 'coach', 'resetCoach', 'newPlayer', 'back'], 'Help: the lesson, the coach (round 6), the report when there is one, a new player\'s reset (round 8)');
  assert.equal(menu.items[0].label, 'Lesson');
  assert.deepEqual(pause.handle('warmup'), { type: 'action', id: 'warmup' });
  pause.go('main');
  assert.equal(menu.status, '', 'no status before a point is played');
  warm = true;
  pause.refresh();
  // the lesson: End lesson in the Match page's place, Help still there
  assert.deepEqual(ids(menu), ['resume', 'page:style', 'autoMove', 'endWarmup', 'page:settings', 'page:help', 'exit']);
  assert.equal(menu.items[3].label, 'End lesson');
  pause.go('game');
  assert.ok(!ids(menu).includes('restart'), 'no restart in the middle of the lesson');
  pause.go('main');
  assert.equal(menu.title, 'Lesson');
  assert.deepEqual(pause.handle('endWarmup'), { type: 'action', id: 'endWarmup' });
  warm = false;
  over = true;
  pause.refresh();
  // match point: the next match's choices first, the Match page and Help kept (round 8)
  assert.deepEqual(ids(menu), ['playAgain', 'nextOpponent', 'page:style', 'page:game', 'page:settings', 'page:help', 'exit']);
  assert.equal(menu.title, 'Match over');
  assert.equal(menu.status, 'YOU WIN 6–4');
  assert.equal(menu.items[1].value, 'Club · Adeyemi');
  assert.deepEqual(pause.handle('playAgain'), { type: 'action', id: 'playAgain' }, 'nothing to confirm: the match is over');
  assert.deepEqual(pause.handle('nextOpponent'), { type: 'action', id: 'nextOpponent', value: 'club' });
  for (let i = 0; i < menu.items.length; i++) assert.ok(menu.rects[i].h >= 84, `${menu.items[i].id}: ${menu.rects[i].h} px`);
  settings.difficulty = 'legend';
  pause.refresh();
  assert.ok(!ids(menu).includes('nextOpponent'), 'no level above Legend');
});

// -------------------------------------------------------------- presenter --

function presenterSetup(gameOpts = {}, { intro = false } = {}) {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: 4, height: 2 };
  const world = { scoreboard, update() {}, addBounceMark() {}, cheer() {} };
  const scene = new THREE.Scene();
  const pulses = [];
  const presenter = new Presenter({ scene, world, pulse: (hand, intensity, ms) => pulses.push({ hand, intensity, ms }), settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR, ...gameOpts });
  presenter.setGame(game);
  presenter.vr = true;
  presenter.introEnabled = intro; // the match card at the start (its own test below)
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
  // (round 8) light, but one Touch Plus shows: at least 0.35 for 30 ms (it was 0.16 for 14 ms)
  assert.ok(pulses[1].intensity >= 0.35 && pulses[1].ms >= 30 && pulses[1].intensity < 0.7, 'the toss tick: lighter than a hit, but felt');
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

test('serve hints: shown while you hold the ball until the toss, every serve until you have served SERVE_HINT_UNTIL times', () => {
  const { presenter, game, camera } = presenterSetup();
  game.spawnDone(); // in place: the ball is in your hand
  assert.ok(game.toss.armed && game.state === 'ready' && game.server === NEAR);
  // the hint follows the Play style: Simulation (TennisGame's default) lifts and lets go
  assert.equal(presenter.callout.hintText, serveHint('off'));
  assert.notEqual(serveHint('off'), SERVE_HINT);
  assert.match(SERVE_HINT, /[Cc]lick a trigger \(either hand\)/, 'Assisted: a trigger click tosses');
  for (const lvl of ['full', 'light', 'off']) assert.match(serveHint(lvl), /Racket setup › Align to my hand/, `${lvl}: the hint says where the racket alignment is`);
  const shown = () => presenter.callout.current && presenter.callout.current.text === presenter.callout.hintText;
  presenter.update(1 / 72, camera, null);
  assert.ok(shown(), 'first hint');
  // it stays while you hold the ball (not a fixed few seconds)
  for (let i = 0; i < 72 * 20; i++) presenter.update(1 / 72, camera, null);
  assert.ok(shown(), 'still there 20 s later: you have not tossed');
  // a call cuts it short; it comes back while you still hold the ball
  presenter.callout.show('LET');
  for (let i = 0; i < 72 * 3; i++) presenter.update(1 / 72, camera, null);
  assert.ok(shown(), 'back after the call');
  // tosses that are never hit (dropped, missed) keep it coming; hit serves end it
  for (let k = 0; k < 4; k++) {
    presenter.callout.clear();
    game.events.push({ type: 'toss', by: NEAR }, { type: 'serveReady', server: NEAR, serveSide: 'deuce', serveNumber: 1 });
    presenter.update(1 / 72, camera, null);
    assert.ok(shown(), `unhit toss ${k}: shown again`);
  }
  for (let k = 1; k <= SERVE_HINT_UNTIL + 1; k++) {
    presenter.callout.clear();
    game.events.push({ type: 'toss', by: NEAR }, { type: 'serveSpeed', by: NEAR, kmh: 90, serveNumber: 1 }, { type: 'serveReady', server: NEAR, serveSide: 'deuce', serveNumber: 1 });
    presenter.update(1 / 72, camera, null);
    assert.equal(!!shown(), k < SERVE_HINT_UNTIL, `after ${k} serves hit`);
  }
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
  game.events.push({ type: 'serveSpeed', by: NEAR, kmh: 151.2, serveNumber: 1 }, { type: 'serveSpeed', by: FAR, kmh: 120, serveNumber: 1 });
  // three more first serves of yours: one a fault, one a let (replayed)
  game.events.push({ type: 'serveSpeed', by: NEAR, kmh: 140, serveNumber: 1 }, { type: 'decision', decision: { type: 'fault', reason: 'long' }, server: NEAR, serveNumber: 1 });
  game.events.push({ type: 'serveSpeed', by: NEAR, kmh: 140, serveNumber: 1 }, { type: 'decision', decision: { type: 'let', reason: 'net-cord' }, server: NEAR, serveNumber: 1 });
  point(NEAR, 'ace', NEAR);
  point(NEAR, 'winner', NEAR, 7);
  point(FAR, 'double-fault', NEAR);
  point(FAR, 'winner', FAR, 12);
  point(NEAR, 'out', FAR, 4);
  game.events.push({ type: 'matchOver', winner: NEAR, sets: [[6, 3]] });
  presenter.update(1 / 72, camera, null);
  const card = presenter.lastCard;
  assert.ok(card && card.title === 'YOU WIN 6–3', card && card.title);
  assert.equal(card.kind, 'final', 'the end screen');
  assert.equal(card.banner, 'YOU WIN');
  assert.deepEqual(card.sets, [[6, 3]]);
  const row = (label) => card.rows.find((r) => r[0] === label);
  assert.deepEqual(row('Total points won').slice(1, 3), [3, 2]);
  assert.deepEqual(row('Aces').slice(1, 3), [1, 0]);
  assert.deepEqual(row('Winners').slice(1, 3), [1, 1]);
  // (last pass, deliberate: five rows on the end screen, these two on Your session › Details)
  const more = moreStatsRows(presenter.match.rows());
  assert.ok(!row('Double faults') && more.includes('MATCH  Double faults 1–0'), more.join(' | '));
  assert.ok(!row('Fastest serve (km/h)') && more.includes('MATCH  Fastest serve (km/h) 151–120'), more.join(' | '));
  assert.equal(card.longestRally, 12);
  assert.match(card.facts, /Longest rally 12/);
  // errors: the 'out' point was your opponent's (no pace recorded: unforced); 1st serves: 1 of 2 in (the let replayed)
  assert.deepEqual(row('Unforced errors').slice(1, 3), [0, 1]);
  assert.deepEqual(row('1st serve in').slice(1, 3), ['50%', '100%']);
  // (these decisions carry no serve number: they count as first-serve points; round 9 final, deliberate:
  // not on the end screen any more, which keeps five rows, but on Your session › Details: moreStatsRows)
  assert.equal(row('Won on 1st serve'), undefined);
  assert.ok(moreStatsRows(presenter.match.rows()).includes('MATCH  Won on 1st serve 67%–50%'), moreStatsRows(presenter.match.rows()).join(' | '));
  assert.equal(row('Net points won'), undefined, 'no net points: no row');
  assert.equal(row('Break points won'), undefined, 'no break points: no row');
  assert.equal(presenter.callout.current.card, card, 'shown as a card');
  assert.ok(presenter.callout.current.seconds >= 60, 'in the headset it waits for you');
  assert.match(card.footer, /A \/ X\s+Play again/);
  assert.deepEqual(card.actions.map((x) => x[1]), ['Play again', 'Menu'], 'B / Y: the menu, whose first rows are Play again and Next opponent');
  // the menu opening over it keeps it for later
  presenter.keepCardForLater();
  presenter.callout.clear();
  presenter.menuOpen = true;
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.callout.current, null);
  presenter.menuOpen = false;
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.callout.current && presenter.callout.current.card, card, 'back when the menu closes');
  assert.ok(/Aces 1–0/.test(presenter.summaryLine));
  // on the scoreboard while the match is over
  game.state = 'matchOver';
  game.board.version++;
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.scoreboard.extras.info, presenter.summaryLine);
  // a restart clears it, and the waiting card goes
  game.restart();
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.summaryLine, '');
  for (let i = 0; i < 40; i++) presenter.update(1 / 72, camera, null);
  assert.ok(!presenter.callout.current || presenter.callout.current.card !== card, 'the summary card left with its match');
});

test('match intro: a card with the opponent, surface, format and Play style before the first point, headset only', () => {
  const { presenter, game, camera } = presenterSetup({ surface: 'clay', sets: 3, assist: 'full' }, { intro: true });
  presenter.update(1 / 72, camera, null);
  const card = presenter.lastCard;
  assert.ok(card && /YOU\s+vs\s+PEMBERTON/.test(card.title), card && card.title);
  assert.equal(card.sub, 'MATCH · Beginner', 'round 8: "Match" and the level, never "exhibition"');
  const row = (label) => card.rows.find((r) => r[0] === label);
  assert.equal(row('Opponent')[1], 'Beginner · Pemberton');
  assert.equal(row('Court')[1], 'Clay');
  assert.match(row('Format')[1], /Best of 3/);
  assert.equal(row('Play style')[1], 'Assisted');
  assert.equal(row('Serve')[1], 'You serve first');
  assert.equal(presenter.callout.current.card, card);
  // again at "play again"; not in practice, not with intro off (the warm-up), not on the desktop
  presenter.callout.clear();
  presenter.lastCard = null;
  game.restart();
  presenter.update(1 / 72, camera, null);
  assert.ok(presenter.lastCard && presenter.lastCard.rows.length === 5);
  presenter.lastCard = null;
  presenter.introEnabled = false;
  game.restart();
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.lastCard, null);
  const d = presenterSetup({}, { intro: true });
  d.presenter.vr = false;
  d.presenter.update(1 / 72, d.camera, null);
  assert.equal(d.presenter.lastCard, null);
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

// ---------------------------------------------------------- speed display --

test('speed display: readouts for serves and your shots', () => {
  assert.deepEqual(
    { ...serveReadout(184.4, 1, 'OKAFOR'), key: undefined },
    { kind: 'serve', digits: '184', unit: 'KM/H', mid: '1ST SERVE', low: 'OKAFOR', key: undefined },
  );
  const s2 = serveReadout(97.6, 2, 'YOU');
  assert.equal(s2.digits, '98');
  assert.equal(s2.mid, '2ND SERVE');
  const top = shotReadout(104.2, radPerSec(1847));
  assert.equal(top.digits, '104');
  assert.equal(top.mid, 'TOPSPIN');
  assert.equal(top.low, '1850 RPM', 'rounded to 10 rpm like the scoreboard');
  const sl = shotReadout(71.5, -radPerSec(912));
  assert.equal(sl.mid, 'SLICE');
  assert.equal(sl.low, '910 RPM', 'slice shows the magnitude');
  const flat = shotReadout(130, radPerSec(120));
  assert.equal(flat.mid, 'FLAT');
  assert.equal(flat.low, '');
  assert.equal(shotReadout(1234, 0).digits, '999', 'three digits at most');
  assert.equal(shotReadout(-3, 0).digits, '0');
  assert.notEqual(shotReadout(100, radPerSec(1500)).key, serveReadout(100, 1, 'YOU').key);
  assert.equal(boardName('YOU', true), 'YOU');
  assert.equal(boardName('BEGINNER CPU'), 'CPU');
  assert.equal(boardName('HALVORSEN'), 'HALVORSEN');
  assert.equal(boardName('Ana de la Fuentemayor'), 'FUENTEMAY', 'surname, 9 letters at most');
  assert.equal(SPEED_BOARD_PX.w <= 256 && SPEED_BOARD_PX.h <= 128, true, 'a small texture');
});

test('speed display: may repaint only clear of your own contact', () => {
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR });
  const st = game.ball.state;
  const live = (z, vz) => {
    game.state = 'live';
    game.ballHeld = null;
    game.ballInPlay = true;
    st.position.set(0.3, 1.2, z);
    st.velocity.set(0, 0, vz);
  };
  live(-4, -25); // your shot on the far half, going away
  assert.equal(speedBoardSafe(game, 1), true);
  assert.equal(speedBoardSafe(game, SPEED_HIT_GUARD), false, 'not within the hit guard');
  live(-0.5, -25);
  assert.equal(speedBoardSafe(game, 1), false, 'not until it is well past the net');
  live(-6, 25);
  assert.equal(speedBoardSafe(game, 1), false, 'the CPU\'s shot coming at you');
  live(6, 25);
  assert.equal(speedBoardSafe(game, 1), false, 'coming at you on your half');
  live(6, -25);
  assert.equal(speedBoardSafe(game, 1), false, 'your shot still on your half');
  game.state = 'toss';
  game.server = NEAR;
  game.ballHeld = NEAR;
  assert.equal(speedBoardSafe(game, 5), false, 'never during your toss');
  game.server = FAR;
  game.ballHeld = null;
  game.ballInPlay = false;
  assert.equal(speedBoardSafe(game, 5), true, 'the CPU tossing: no ball near you');
  game.state = 'pointOver';
  game.ballInPlay = true;
  st.velocity.set(0, -2, 8);
  assert.equal(speedBoardSafe(game, 5), false, 'a dead ball still flying at you');
  st.velocity.set(0, 0, -3);
  assert.equal(speedBoardSafe(game, 5), true, 'between points');
  // the exhibition (no person): anything but the hit guard
  const ex = new TennisGame({ seed: 4, nearPlayer: 'ai' });
  ex.state = 'live';
  ex.ballHeld = null;
  ex.ballInPlay = true;
  ex.ball.state.velocity.set(0, 0, 30);
  assert.equal(speedBoardSafe(ex, 1), true);
  assert.equal(speedBoardSafe(ex, 0.1), false);
});

test('speed display: a pending serve keeps its turn, each readout is held, a new game clears it', () => {
  const b = new SpeedBoard();
  assert.equal(b.shown, BLANK_READOUT);
  assert.equal(b.dirty, false);
  const cpu = serveReadout(171, 1, 'CPU');
  const ret = shotReadout(88, radPerSec(1400));
  const next = shotReadout(95, radPerSec(1600));
  b.set(cpu);
  b.set(ret); // you returned it before it could be shown
  assert.deepEqual(b.queue.map((r) => r.kind), ['serve', 'shot']);
  assert.ok(b.ready(0));
  b.draw(10);
  assert.equal(b.shown, cpu, 'the serve first');
  assert.equal(b.ready(10 + SPEED_HOLD.serve - 0.01), false, 'held');
  b.set(next); // your next shot replaces your return
  assert.deepEqual(b.queue, [next]);
  assert.ok(b.ready(10 + SPEED_HOLD.serve));
  b.draw(12);
  assert.equal(b.shown, next);
  assert.equal(b.paints, 2);
  b.set(next);
  assert.equal(b.dirty, false, 'the same readout is not painted twice');
  b.set(BLANK_READOUT);
  assert.ok(b.ready(0), 'a new game clears the board at once');
  b.draw(13);
  assert.equal(b.shown, BLANK_READOUT);
});

test('speed display: the presenter shows the serve and your shot mid-rally, at safe moments only', () => {
  const { presenter, game, camera } = presenterSetup();
  presenter.update(1 / 72, camera, null);
  const sb = presenter.speedBoard;
  const n0 = presenter.speedRepaints;
  const st = game.ball.state;
  const step = (n, vz) => {
    for (let i = 0; i < n; i++) {
      st.position.z += vz / 72;
      presenter.update(1 / 72, camera, null);
    }
  };
  const hit = (by, kmh, extra = {}) => ({ type: 'hit', by, speed: kmh / 3.6, topspin: radPerSec(1500), serve: false, human: by === NEAR, position: st.position.clone(), spin: new THREE.Vector3(), ...extra });
  game.state = 'live';
  game.ballHeld = null;
  game.ballInPlay = true;
  // the CPU serves: the readout waits while the ball comes at you
  game.events.push({ type: 'serveSpeed', by: FAR, kmh: 171.4, serveNumber: 1 }, hit(FAR, 171.4, { serve: true }));
  st.position.set(0, 2.5, -11.5);
  st.velocity.set(0, 0, 45);
  step(40, 45);
  assert.equal(presenter.speedRepaints, n0, 'never while the ball comes at you');
  // you return it: the serve appears once your return is past the net
  game.events.push(hit(NEAR, 92));
  st.position.set(0, 1, 11.5);
  st.velocity.set(0, 0, -25);
  step(30, -25); // 0.42 s: z ≈ 1.1, still on your half
  assert.equal(presenter.speedRepaints, n0, 'not while your shot is on your half');
  step(20, -25);
  assert.equal(presenter.speedRepaints, n0 + 1, 'painted as your shot goes away');
  assert.equal(sb.shown.kind, 'serve');
  assert.equal(sb.shown.low, boardName(game.names.far), "the opponent's surname");
  // the CPU's shot comes back; then your next shot shows (the return was replaced)
  st.velocity.set(0, 0, 25);
  step(60, 25);
  game.events.push(hit(NEAR, 104));
  st.position.set(0, 1, 11);
  st.velocity.set(0, 0, -28);
  step(60, -28);
  assert.equal(presenter.speedRepaints, n0 + 2);
  assert.equal(sb.shown.digits, '104');
  assert.equal(sb.shown.mid, 'TOPSPIN');
  // your serve: shown right after it leaves, never during your toss
  game.state = 'toss';
  game.server = NEAR;
  game.ballHeld = NEAR;
  game.events.push({ type: 'serveSpeed', by: NEAR, kmh: 128.6, serveNumber: 2 });
  step(30, 0);
  assert.equal(presenter.speedRepaints, n0 + 2, 'not during your toss');
  game.state = 'live';
  game.ballHeld = null;
  game.events.push(hit(NEAR, 128.6, { serve: true }));
  st.position.set(0.5, 2.6, 11.6);
  st.velocity.set(0, -2, -36);
  step(60, -36);
  assert.equal(presenter.speedRepaints, n0 + 3);
  assert.deepEqual([sb.shown.digits, sb.shown.mid, sb.shown.low], ['129', '2ND SERVE', 'YOU']);
  // dead-ball hits and the CPU's groundstrokes never show
  game.events.push(hit(NEAR, 60, { dead: true }), hit(FAR, 140));
  game.state = 'pointOver';
  st.velocity.set(0, 0, -1);
  step(10, 0);
  assert.equal(presenter.speedRepaints, n0 + 3);
});

test('speed display: the exhibition shows both players\' serves', () => {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: 4, height: 2 };
  const anchor = new THREE.Object3D();
  const world = { scoreboard, speedBoard: anchor, update() {}, addBounceMark() {}, cheer() {} };
  const presenter = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  assert.equal(presenter.speedBoard.mesh.parent, anchor, 'mounted on the venue\'s anchor');
  const game = new TennisGame({ seed: 4, nearPlayer: 'ai' });
  presenter.setGame(game);
  const camera = new THREE.PerspectiveCamera();
  for (const [by, kmh] of [[NEAR, 176.2], [FAR, 163.9]]) {
    game.events.push({ type: 'serveSpeed', by, kmh, serveNumber: 1 });
    for (let i = 0; i < 40; i++) presenter.update(1 / 72, camera, null);
    assert.equal(presenter.speedBoard.shown.digits, String(Math.round(kmh)));
    assert.equal(presenter.speedBoard.shown.low, boardName(game.names[by]));
    for (let i = 0; i < 150; i++) presenter.update(1 / 72, camera, null); // past the hold
  }
});
