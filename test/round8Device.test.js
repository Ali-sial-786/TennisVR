// Round 8: real-device hardening (docs/dev/reports/vr.md, "Round 8: real-device
// hardening"; the owner's checks: docs/dev/DEVICE-TEST.md). One test (or a
// few) per item of the device audit:
//   1. the glide: 3 m/s at most, to speed in ~0.2 s; the vignette closes in
//      on being carried and on acceleration, with a world-fixed grid
//   2. your own steps shorten the carry (a scripted stepper), never reverse it
//   3. the stick: 4 m/s with ~0.1 s ramps, the 'court' direction, the migration
//   4. the room: the marker at a spawn, the wait, never mid-rally
//   5. the MSAA path three takes, and the plan for it
//   6. a first launch at Balanced
//   7. a step's refresh rate between points
//   8. haptics: the floors
//   9. a slow frame: the racket's velocity over the real frame time
//  10. a tracking switch kept mid-swing: the contact velocity is the swing's
//  11. B / Y mid-rally: held, not right after your hit
//  12. non-finite poses: untracked, a fresh filter, a let instead of a hang
//  13. the floor against your measured eye height
//  14. the racket mount's default, the Align range
//  15. the audio stops when the session is hidden
//  16. contact speeds per Play style, the runtime's pose velocities
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { HumanShell, AUTO_MOVE, ROOM, FLOOR_CHECK, cruiseFor } from '../src/game/humanShell.js';
import { TennisGame, COMFORT } from '../src/game/game.js';
import { RacketRig, gripPoseForRacket, ContactSpeedLog, finitePose } from '../src/racket/racketRig.js';
import { impactHaptics, HAPTIC_IMPACT } from '../src/racket/racketPhysics.js';
import { XRInput, HAPTIC, HAPTIC_FLOOR } from '../src/player/xrInput.js';
import { Vignette, RoomMarker, VIGNETTE } from '../src/player/comfort.js';
import { PauseHold, PAUSE_HOLD } from '../src/player/controllerWatch.js';
import { DEFAULT_LOCOMOTION, SPRINT_LOCOMOTION, courtYaw, sCurve, sAt } from '../src/player/locomotion.js';
import { ALIGN_LIMITS } from '../src/player/racketSetup.js';
import { chooseStartTier, loadPerfState, msaaPlan, XR_TIERS, FIRST_LAUNCH_TIER } from '../src/app/perfGovernor.js';
import { DEFAULT_SETTINGS, SETTING_OPTIONS, loadSettings, MOVE_NOTICE } from '../src/ui/settings.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { FAR, NEAR } from '../src/core/constants.js';
import { diag } from '../src/game/diag.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ONE = V(1, 1, 1);
const DT = 1 / 72;
const MAIN = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

// A fake game for HumanShell (as test/easy5b.test.js carryWorld): the
// opponent's ball due at `at`, its comfortable spot `spot`; headAt(t) moves
// your head in your room (a scripted stepper).
function carryWorld({ spot = V(2.5, 0, 12.3), at = 2.6, difficulty = 'rookie', settings = {}, headAt = null } = {}) {
  const racket = new RacketRig({ filter: false });
  const game = {
    time: 0,
    spawnRequest: null,
    playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 },
    rigJumped() {
      racket.reset();
    },
    spawnDone() {},
    wantComfort() {},
    assist: 'easy',
    difficulty,
    nearIsHuman: true,
    state: 'live',
    lastHitBy: FAR,
    ballHeld: null,
    toss: { holding: false },
    comfort: { ready: true, x: spot.x, z: spot.z, version: 1, at },
    ball: { active: true, state: { position: V(0, 1, -8), velocity: V(0, 0, 9) } },
    racket,
    stats: { humanHits: 0 },
  };
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: 'auto', ...settings } });
  shell.rig.position.set(0, 0, 12.3);
  const local = { pos: V(0.35, 1.0, -0.35), q: new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -0.6) };
  const mk = () => ({ tracked: true, grip: { position: V(), quaternion: new THREE.Quaternion(), emulated: false }, aim: { valid: false }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, thumb: false });
  const xr = { head: { position: V(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { right: mk(), left: mk() } };
  const log = { t: [], v: [], rigV: [], maxV: 0 };
  const frame = () => {
    if (headAt) {
      const h = headAt(game.time);
      xr.head.position.set(h.x, 1.7, h.z);
    }
    const p = local.pos.clone().add(V(xr.head.position.x, 0, xr.head.position.z));
    const g = gripPoseForRacket(new THREE.Matrix4().compose(p, local.q, ONE), 'right');
    xr.hands.right.grip.position.copy(g.position);
    xr.hands.right.grip.quaternion.copy(g.quaternion);
    const inp = shell.update(DT, xr, game);
    racket.update(inp.racketGrip, DT, false, inp.rigMotion || null);
    game.time += DT;
    const sp = shell.loco.velocity.length();
    log.t.push(game.time);
    log.v.push(sp);
    log.rigV.push(shell.loco.velocity.clone());
    log.maxV = Math.max(log.maxV, sp);
    return inp;
  };
  return { game, shell, xr, frame, log, head: () => shell.headWorld(V()) };
}

// ------------------------------------------------------------ 1. the glide --

test('1. the glide: never over 3 m/s, to its speed in ~0.2 s (it was 0.75-1 s), the comfortable spot the same limits', () => {
  assert.ok(AUTO_MOVE.speed <= 3 && AUTO_MOVE.speedMax <= 3, 'peak 3 m/s');
  // to speed: 2 jerk ramps + the constant-acceleration part
  const P = new Float64Array(16);
  sCurve(P, 3, AUTO_MOVE.speed, AUTO_MOVE.accel, AUTO_MOVE.jerk, 1);
  const toSpeed = P[0] + P[1] + P[2];
  assert.ok(toSpeed >= 0.15 && toSpeed <= 0.21, `to 3 m/s in ${toSpeed.toFixed(3)} s`);
  assert.deepEqual([COMFORT.speed, COMFORT.accel, COMFORT.jerk], [AUTO_MOVE.speedMax, AUTO_MOVE.accelMax, AUTO_MOVE.jerkMax], 'game.comfort plans with the same limits');
  // with time to spare: a slower cruise, the same short ramps (not a stretched, longer ramp)
  const t = cruiseFor(P, 2, 1.6, AUTO_MOVE.speed, AUTO_MOVE.accel, AUTO_MOVE.jerk);
  assert.ok(Math.abs(t - 1.6) < 0.01, `planned to the time (${t.toFixed(3)} s)`);
  assert.ok(P[0] <= 0.051 && P[1] <= 0.11, 'the ramps stay short');
  const peak = sAt(P, t / 2)[1];
  assert.ok(peak < 1.6 && peak > 1.2, `cruising slower (${peak.toFixed(2)} m/s)`);
  // a real carry
  const W = carryWorld({ spot: V(2.8, 0, 12.3), at: 2.6 });
  for (let i = 0; i < Math.round(2.5 / DT); i++) W.frame();
  assert.ok(W.head().distanceTo(V(2.8, W.head().y, 12.3)) < AUTO_MOVE.slack + 0.1, 'arrived');
  assert.ok(W.log.maxV <= 3.001, `peak ${W.log.maxV.toFixed(2)} m/s`);
  const start = W.log.v.findIndex((v) => v > 0.01);
  const up = W.log.v.findIndex((v, i) => i > start && v >= 0.95 * W.log.maxV);
  assert.ok((up - start) * DT <= 0.25, `to speed in ${((up - start) * DT).toFixed(2)} s`);
});

// (closing pass: it eases in now, over ~0.25 s instead of 0.1, and a start's acceleration is capped at
// VIGNETTE.accelStrength: test/closingPass.test.js has the rest: no closing in on a stop, held low near the shot)
test('1. the vignette: >= 0.5 within 0.25 s of being carried (eased, no jump), gone within 0.4 s of the end; a start closes it in; a world-fixed grid, no extra draw', () => {
  const vg = new Vignette(null);
  assert.equal(vg.target(2, false, false, 0) < 0.2, true, 'a slow glide alone hardly shows (speed only)');
  assert.ok(vg.target(2, false, true, 0) >= 0.5, 'carried: at least CARRY strength, whatever the speed');
  assert.ok(vg.target(0.5, false, false, 30) >= VIGNETTE.accelStrength - 1e-9 && VIGNETTE.accelStrength <= 0.5, 'a hard start shows (capped)');
  // the ramps: in <= 0.25 s, out <= 0.4 s
  let t = 0;
  while (vg.strength < 0.5 && t < 1) {
    vg.update(DT, 1, false, true, 0);
    t += DT;
  }
  assert.ok(t <= 0.25 + 1e-9 && t >= 0.12, `in within ${t.toFixed(3)} s (eased)`);
  for (let i = 0; i < 40; i++) vg.update(DT, 3, false, true, 0);
  assert.ok(vg.material.uniforms.uGrid.value > 0.95, 'the grid shows while carried');
  t = 0;
  while (vg.strength > 0.03 && t < 1) {
    vg.update(DT, 0, false, false, 0);
    t += DT;
  }
  assert.ok(t <= 0.4, `out within ${t.toFixed(3)} s`);
  // the grid is in the vignette's own shader: the world's directions, from the view matrix
  assert.match(vg.material.fragmentShader, /viewMatrix/);
  assert.match(vg.material.fragmentShader, /uGrid/);
  assert.equal(vg.mesh.children.length, 0, 'one mesh, no new draw');
  // disabled: nothing at all
  vg.setEnabled(false);
  assert.equal(vg.target(5, true, true, 40), 0);
  // in the game: a carry's frames drive it (main.js passes drifting / autoMoving and the acceleration)
  assert.match(MAIN, /vignette\.update\(dt, xrShell\.loco\.speed, turnShare\(xrShell\.loco\), xrShell\.loco\.drifting \|\| xrShell\.autoMoving, xrShell\.loco\.jumped \? 0 : xrShell\.loco\.accel, vignetteCap\(game, xrShell\.loco\.headWorld\(_vigHead\), xrShell\.autoVignette \|\| xrShell\.autoLight, turnShare\(xrShell\.loco\)\)\)/);
  const W = carryWorld({ spot: V(2.8, 0, 12.3), at: 2.6 });
  const v2 = new Vignette(null);
  let firstCarried = -1;
  let strongAt = -1;
  for (let i = 0; i < Math.round(2 / DT); i++) {
    W.frame();
    const carried = W.shell.loco.drifting || W.shell.autoMoving;
    v2.update(DT, W.shell.loco.speed, false, carried, W.shell.loco.accel);
    if (carried && firstCarried < 0) firstCarried = i;
    if (firstCarried >= 0 && strongAt < 0 && v2.strength >= VIGNETTE.carry - 0.1) strongAt = i;
  }
  assert.ok(firstCarried >= 0 && (strongAt - firstCarried) * DT <= 0.25, `carried at frame ${firstCarried}, strong at ${strongAt}`);
});

// --------------------------------------------------------- 2. own steps --

test('2. your own steps toward the ball shorten the carry (a scripted stepper), and the rig never pushes back', () => {
  const spot = V(2.0, 0, 12.3);
  // still: the rig carries the whole way
  const still = carryWorld({ spot, at: 2.4 });
  for (let i = 0; i < Math.round(2.3 / DT); i++) still.frame();
  // a stepper: 0.5 m toward the ball over 0.5 s, from 0.2 s into the carry
  diag.reset();
  const step = carryWorld({ spot, at: 2.4, headAt: (t) => V(Math.min(0.5, Math.max(0, (t - 0.2) / 0.5) * 0.5), 0, 0) });
  for (let i = 0; i < Math.round(2.3 / DT); i++) step.frame();
  const endStill = still.head().x;
  const endStep = step.head().x;
  assert.ok(Math.abs(endStep - endStill) < 0.12, `the stepper ends where the still player does (${endStep.toFixed(2)} vs ${endStill.toFixed(2)} m; it would be ${(endStill + 0.5).toFixed(2)} before round 8)`);
  assert.ok(step.shell.rig.position.x < still.shell.rig.position.x - 0.35, 'the rig carried it less');
  const u = V(1, 0, 0);
  assert.ok(step.log.rigV.every((v) => v.dot(u) >= -1e-9), 'never back against you');
  assert.ok(diag.stat('automove.ownStep') && diag.stat('automove.ownStep').max > 0.4, 'the report has it');
  // a step away from the ball does not make the carry longer
  const away = carryWorld({ spot, at: 2.4, headAt: (t) => V(-Math.min(0.3, Math.max(0, (t - 0.2) / 0.4) * 0.3), 0, 0) });
  for (let i = 0; i < Math.round(2.3 / DT); i++) away.frame();
  assert.ok(away.shell.rig.position.x <= still.shell.rig.position.x + 1e-6, 'never longer than planned');
});

// ------------------------------------------------------------ 3. the stick --

function stickShell(settings = {}, { rigYaw = 0, headYaw = 0 } = {}) {
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: 'off', ...settings } });
  shell.rig.position.set(0, 0, 14);
  shell.rig.rotation.y = rigYaw;
  const q = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), headYaw);
  const left = { tracked: false, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, aim: { valid: false } };
  const xr = { head: { position: V(0, 1.7, 0), quaternion: q, yaw: headYaw, tracked: true }, hands: { left, right: null } };
  const game = { time: 0, spawnRequest: null, playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 }, rigJumped() {}, spawnDone() {}, wantComfort() {}, assist: 'off', nearIsHuman: true, state: 'ready', lastHitBy: null, ball: { active: false }, racket: null, stats: { humanHits: 0 }, comfort: { ready: false } };
  return { shell, xr, left, game, run: (s) => { for (let i = 0; i < Math.round(s / DT); i++) shell.update(DT, xr, game); } };
}

test('3. the stick: 4 m/s at full tilt in ~0.1 s; forward runs at the net and right along the baseline whatever you look at', () => {
  assert.deepEqual([DEFAULT_LOCOMOTION.maxSpeed, DEFAULT_LOCOMOTION.accel, DEFAULT_LOCOMOTION.brake], [4, 40, 40]);
  assert.equal(DEFAULT_SETTINGS.moveDir, 'court');
  assert.deepEqual(SETTING_OPTIONS.moveDir.choices.map((c) => [c.value, c.label]), [['court', 'Court'], ['head', 'Head'], ['hand', 'Hand']]);
  assert.ok(Math.abs(SETTING_OPTIONS.moveSpeed.max * DEFAULT_LOCOMOTION.maxSpeed - 6.5) < 0.15, 'the top of Move speed is about the old 6.5 m/s');
  // watching a cross-court ball (head 60 degrees left): stick right is still along the baseline
  const S = stickShell({}, { headYaw: Math.PI / 3 });
  S.left.stick.x = 1;
  S.run(0.11);
  const v = S.shell.loco.velocity;
  assert.ok(Math.abs(v.z) < 1e-9 && v.x > 3.9, `along the baseline (${v.x.toFixed(2)}, ${v.z.toFixed(2)})`);
  S.left.stick.x = 0;
  S.left.stick.y = -1;
  S.run(0.2);
  assert.ok(Math.abs(S.shell.loco.velocity.x) < 1e-9 && S.shell.loco.velocity.z < -3.9, 'forward: at the net');
  // 'head': where you look (the old way: diagonal)
  const H = stickShell({ moveDir: 'head' }, { headYaw: Math.PI / 3 });
  H.left.stick.x = 1;
  H.run(0.2);
  assert.ok(Math.abs(H.shell.loco.velocity.z) > 1, 'head-relative: diagonal');
  // after one 45 degree snap the court axes stay (hysteresis); after two (90) they follow the room
  assert.equal(courtYaw(-Math.PI / 4, 0), 0);
  assert.equal(courtYaw(Math.PI / 4 + 0.01, 0), 0);
  assert.ok(Math.abs(courtYaw(Math.PI / 2, 0) - Math.PI / 2) < 1e-12);
  assert.ok(Math.abs(courtYaw(Math.PI / 4 + 0.3, 0) - Math.PI / 2) < 1e-12, 'past the hysteresis: the next axis');
  // RobotHuman keeps its legs (6.5 m/s, 0.3 s ramps, head-relative): its pinned play is unchanged
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 3, nearPlayer: 'human' });
  new RobotHuman({ seed: 4 }).update(DT, game, shell);
  assert.equal(shell.moveDir, 'head');
  for (const k of Object.keys(SPRINT_LOCOMOTION)) assert.equal(shell.loco.settings[k], SPRINT_LOCOMOTION[k]);
});

test("3. the migration: a stored 'head' (every save wrote the old default) becomes 'court' once, with a note; 'hand' and a stored tilt stay", () => {
  const store = (o) => ({ getItem: () => JSON.stringify(o), setItem() {} });
  const a = loadSettings({ storage: store({ v: 6, moveDir: 'head', gripPitchDeg: -25, moveSpeed: 1.2 }), search: '' });
  assert.deepEqual([a.moveDir, a.moveNotice, a.gripPitchDeg, a.moveSpeed], ['court', true, -25, 1.2]);
  const b = loadSettings({ storage: store({ v: 6, moveDir: 'hand' }), search: '' });
  assert.deepEqual([b.moveDir, b.moveNotice], ['hand', false]);
  const c = loadSettings({ storage: store({ v: 7, moveDir: 'head' }), search: '' });
  assert.equal(c.moveDir, 'head', 'chosen after the change: kept');
  assert.ok(MOVE_NOTICE.key.length > 0 && MOVE_NOTICE.sub.includes('Move toward'));
});

// ------------------------------------------------------------- 4. the room --

function spawnShell(settings = {}, head = V(0, 1.7, 0)) {
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', ...settings } });
  const xr = { head: { position: head.clone(), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { left: null, right: null } };
  const game = { time: 0, spawnRequest: { position: V(1, 1.7, 12), yaw: 0, recentre: true }, playerBounds: null, rigJumped() {}, spawnDone() { this.spawnRequest = null; }, wantComfort() {}, assist: 'off', nearIsHuman: true, state: 'ready', lastHitBy: null, ball: { active: false }, racket: null, stats: { humanHits: 0 }, comfort: { ready: false } };
  return { shell, xr, game };
}

test('4. the room: a spawn with your head 0.5 m+ from the middle of your space shows the marker and waits (<= 3 s, or until you are back); never mid-rally', () => {
  diag.reset();
  const near = spawnShell({}, V(0.3, 1.7, 0.2));
  near.shell.update(DT, near.xr, near.game);
  assert.equal(near.shell.roomHolding, false, '0.36 m off: nothing');
  const off = spawnShell({}, V(0.7, 1.7, 0.4));
  off.shell.update(DT, off.xr, off.game);
  assert.equal(off.shell.roomHolding, true, '0.8 m off: the marker');
  assert.equal(diag.get('room.marker'), 1);
  // stepping back to within ROOM.near ends it at once
  off.xr.head.position.set(0.2, 1.7, 0.1);
  off.shell.update(DT, off.xr, off.game);
  assert.equal(off.shell.roomHolding, false, 'back: the point starts');
  // standing still: at most ROOM.hold s
  const wait = spawnShell({}, V(0.9, 1.7, 0));
  let t = 0;
  wait.shell.update(DT, wait.xr, wait.game);
  while (wait.shell.roomHolding && t < 10) {
    wait.shell.update(DT, wait.xr, wait.game);
    t += DT;
  }
  assert.ok(t <= ROOM.hold + 0.05, `it waited ${t.toFixed(2)} s`);
  // a ball in play ends it (never mid-rally)
  const live = spawnShell({}, V(0.9, 1.7, 0));
  live.shell.update(DT, live.xr, live.game);
  live.game.state = 'live';
  live.shell.update(DT, live.xr, live.game);
  assert.equal(live.shell.roomHolding, false);
  // the guardian's middle, when the runtime gives it
  const b = spawnShell({}, V(0.9, 1.7, 0));
  b.shell.roomCentre.x = 0.8;
  b.shell.update(DT, b.xr, b.game);
  assert.equal(b.shell.roomHolding, false, 'at the middle of the bounds');
  // seated players do not walk about: no marker
  const s = spawnShell({ stance: 'seated' }, V(0.9, 1.2, 0));
  s.shell.update(DT, s.xr, s.game);
  assert.equal(s.shell.roomHolding, false);
  // the marker: one quad on the floor in the room's coordinates, the arrow toward you
  const rig = new THREE.Group();
  const m = new RoomMarker(rig);
  assert.equal(rig.children.length, 1);
  assert.equal(m.visible, false);
  m.show(true, 0, 0, 1, 0);
  assert.ok(m.visible && Math.abs(m.mesh.position.y) < 0.02 && Math.abs(m.mesh.rotation.y - Math.PI / 2) < 1e-9);
  // main.js: the point waits for it (outside the lesson) and the caption says what to do
  assert.match(MAIN, /xrShell\.roomHolding && !warmup\.active/);
  assert.match(MAIN, /Step back to the middle of your space/);
});

// ------------------------------------------------------------- 5. MSAA --

test('5. MSAA: which path three r187 takes, and the plan for the costly one', () => {
  const p = (info, mode) => msaaPlan(info, mode);
  // an XRWebGLLayer: the browser's own MSAA
  assert.equal(p({ projection: false, samples: 4 }).path, 'browser');
  // a projection layer, depth ignored, the extension: on the tile
  let r = p({ projection: true, samples: 4, ignoreDepthValues: true, rtt: true });
  assert.deepEqual([r.path, r.plan, r.label, r.stripDepth], ['tile', 'tile', 'MSAA 4 on tile', false]);
  // the layer wants depth: three blits (colour and depth) every frame; auto forces the tile
  r = p({ projection: true, samples: 4, ignoreDepthValues: false, rtt: true });
  assert.deepEqual([r.path, r.plan, r.label, r.stripDepth, r.noDepthResolve, r.samples], ['blit-depth', 'tile-forced', 'MSAA 4 on tile (forced)', true, true, 4]);
  // no extension (a desktop-class browser: PC VR, the emulator): three's blit with its MSAA, untouched
  // (round 8 integration: it was 'off-forced', an aliased image; Quest has the extension and keeps the tile)
  r = p({ projection: true, samples: 4, ignoreDepthValues: false, rtt: false });
  assert.deepEqual([r.path, r.plan, r.label, r.samples, r.stripDepth, r.noDepthResolve], ['blit-depth', 'blit-depth', 'MSAA 4 blit (no extension)', 4, false, false]);
  r = p({ projection: true, samples: 4, ignoreDepthValues: true, rtt: false });
  assert.deepEqual([r.path, r.plan, r.samples], ['blit', 'blit', 4]);
  // ?msaa=off still drops it there
  r = p({ projection: true, samples: 4, ignoreDepthValues: false, rtt: false }, 'off');
  assert.deepEqual([r.plan, r.samples, r.label], ['off-forced', 0, 'MSAA off (?msaa=off)']);
  // ?msaa=blit leaves three alone (the A / B), ?msaa=off drops it, ?msaa=tile forces it
  r = p({ projection: true, samples: 4, ignoreDepthValues: false, rtt: true }, 'blit');
  assert.deepEqual([r.plan, r.stripDepth, r.noDepthResolve, r.samples], ['blit-depth', false, false, 4]);
  r = p({ projection: true, samples: 4, ignoreDepthValues: true, rtt: true }, 'off');
  assert.equal(r.samples, 0);
  r = p({ projection: true, samples: 4, ignoreDepthValues: false, rtt: true }, 'tile');
  assert.equal(r.plan, 'tile-forced');
  // what three's source says, read back (the conditions msaaPlan models)
  const tex = fs.readFileSync(new URL('../node_modules/three/src/renderers/webgl/WebGLTextures.js', import.meta.url), 'utf8');
  const ren = fs.readFileSync(new URL('../node_modules/three/src/renderers/WebGLRenderer.js', import.meta.url), 'utf8');
  const xrm = fs.readFileSync(new URL('../node_modules/three/src/renderers/webxr/WebXRManager.js', import.meta.url), 'utf8');
  assert.match(tex, /return renderTarget\.samples > 0 && extensions\.has\( 'WEBGL_multisampled_render_to_texture' \) === true && renderTargetProperties\.__useRenderToTexture !== false;/);
  assert.match(ren, /__autoAllocateDepthBuffer = renderTarget\.resolveDepthBuffer === false;[\s\S]{0,400}__useRenderToTexture = false;/);
  assert.match(xrm, /samples: attributes\.antialias \? 4 : 0,\s*resolveDepthBuffer: \( glProjLayer\.ignoreDepthValues === false \)/);
  assert.match(xrm, /glBinding = this\.getBinding\(\);/, 'three asks the instance for the binding (main.js wraps it)');
  // main.js: the URL switch, and the GRAPHICS line says what was done
  assert.match(MAIN, /params\.get\('msaa'\)/);
  assert.match(MAIN, /msaa\.label/);
});

// ------------------------------------------------- 6-7. the graphics start --

test('6-7. a first launch starts at Balanced; a step asks for its lower refresh rate between points', () => {
  assert.equal(FIRST_LAUNCH_TIER, 'balanced');
  const first = chooseStartTier(loadPerfState(null), [72, 80, 90, 120]);
  assert.deepEqual([XR_TIERS[first.index].id, XR_TIERS[first.index].hz, first.probe], ['balanced', 72, false]);
  assert.ok(XR_TIERS[first.index].fbScale <= 1.1);
  // the existing step-up raises it after a clean 3-minute session
  const up = chooseStartTier({ tier: 'balanced', last: { tier: 'balanced', seconds: 200, lateFraction: 0.002 }, backoff: 0 }, [72, 90]);
  assert.deepEqual([XR_TIERS[up.index].id, up.reason], ['quality', 'step-up']);
  // main.js: the step's rate is queued, then asked between points (and the governor ignores the frames meanwhile)
  const step = MAIN.slice(MAIN.indexOf('function onXrStep'), MAIN.indexOf('function desktopPerfFrame'));
  assert.ok(!/requestRate\(/.test(step) && /pendingRate = t\.hz/.test(step));
  assert.match(MAIN, /if \(pendingRate !== null && between\) \{\s*requestRate\(pendingRate\);/);
  assert.match(MAIN, /menu\.isOpen \|\| vis\.hidden \|\| pendingRate !== null/);
});

// ------------------------------------------------------------ 8. haptics --

test('8. haptics: every pulse at least 30 ms and 0.35 (the menu hover 20 ms at 0.3; a clean hit\'s tail is the one soft part)', () => {
  for (const [k, [i, ms]] of Object.entries(HAPTIC)) {
    const hover = k === 'menuHover' || k === 'holdTick';
    assert.ok(i >= (hover ? HAPTIC_FLOOR.hoverIntensity : HAPTIC_FLOOR.intensity) && ms >= (hover ? HAPTIC_FLOOR.hoverMs : HAPTIC_FLOOR.ms), `${k}: ${i} for ${ms} ms`);
  }
  const res = (region, normalSpeed, sting) => ({ separating: false, normalSpeed, sting, quality: { region } });
  for (const sp of [4, 12, 25, 40]) {
    const h = impactHaptics(res('sweet', sp, 0.05));
    assert.ok(h.pulses[1] >= 0.5 && h.pulses[1] <= 1 && h.pulses[2] >= 35 && h.pulses[2] <= 50, `clean at ${sp} m/s: ${h.pulses[1].toFixed(2)} for ${h.pulses[2]} ms`);
    assert.deepEqual([h.pulses[3], h.pulses[4], h.pulses[5]], [h.pulses[2], HAPTIC_IMPACT.tail, HAPTIC_IMPACT.tailMs], 'the string bed');
  }
  // main.js and the presenter use the table: no pulse literal left under the floor
  for (const m of MAIN.matchAll(/input\.pulse\([^,]+,\s*([0-9.]+),\s*([0-9]+)/g)) assert.ok(Number(m[1]) >= 0.35 && Number(m[2]) >= 30, m[0]); // (the table's names, or literals over the floor)
});

// ------------------------------------------------- 9-10. racket velocity --

// A racket swinging about a pivot at w rad/s, its grip pose at time t.
function swingGrip(t, w = 25 / 0.9, jump = 0) {
  const pivot = V(0, 1, 12);
  const a = w * t;
  const m = new THREE.Matrix4().makeRotationY(-a).setPosition(V(Math.sin(a) * 0.9 + jump, 0, -Math.cos(a) * 0.9 + (0)).add(pivot));
  // the racket points out along the radius (its handle at the pivot side)
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeRotationY(-a)).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.PI / 2));
  return gripPoseForRacket(new THREE.Matrix4().compose(V().setFromMatrixPosition(m), q, ONE), 'right');
}

test('9. a slow frame: the racket velocity is the hand over the real frame time, not over the clamped game step', () => {
  diag.reset();
  const w = 20;
  const ref = new RacketRig({ filter: false });
  const slow = new RacketRig({ filter: false });
  let t = 0;
  // steady swinging at 72 Hz, then one 45 ms frame the game steps as 1/30 s
  for (let i = 0; i < 6; i++) {
    t += DT;
    ref.update(swingGrip(t, w), DT);
    slow.update(swingGrip(t, w), DT);
  }
  t += 0.045;
  ref.update(swingGrip(t, w), 0.045);
  slow.update(swingGrip(t, w), 1 / 30, false, null, 0.045);
  const sRef = ref.headSpeed;
  const sSlow = slow.headSpeed;
  assert.ok(Math.abs(sSlow - sRef) / sRef < 0.02, `${sSlow.toFixed(2)} m/s, the real ${sRef.toFixed(2)} m/s (over the clamped step it reads ${(sRef * 0.045 * 30).toFixed(2)})`);
  assert.equal(diag.get('racket.slowFrames'), 1);
  // the rig's own motion stays over the step (HumanShell moved it by the step)
  const rigR = new RacketRig({ filter: false });
  const g0 = swingGrip(0, 0);
  rigR.update(g0, DT, false, { vx: 3, vz: 0, w: 0, ox: 0, oz: 12 });
  const g1 = { position: g0.position.clone().add(V(3 / 30, 0, 0)), quaternion: g0.quaternion.clone() };
  rigR.update(g1, 1 / 30, false, { vx: 3, vz: 0, w: 0, ox: 3 / 30, oz: 12 }, 0.045);
  assert.ok(Math.abs(rigR.linearVelocity.x - 3) < 1e-6, `carried at 3 m/s, the hand still: ${rigR.linearVelocity.x.toFixed(3)}`);
  // HumanShell hands the real interval on (XRInput's, else the frame's own dt)
  const S = stickShell();
  const inp = S.shell.update(0.045, S.xr, S.game);
  assert.equal(inp.frameDt, 0.045);
  // XRInput: the runtime's predicted display times; a scripted device in game time caps it (the emulator's driver)
  const input = new XRInput();
  const fr = (pdt) => ({ predictedDisplayTime: pdt, session: { inputSources: [] }, getViewerPose: () => null });
  input.update(fr(1000), {}, 1 / 72);
  input.update(fr(1045), {}, 1 / 72);
  assert.ok(Math.abs(input.frameDt - 0.045) < 1e-9, `from the display times (${input.frameDt})`);
  input.frameDtCap = 1 / 30;
  input.update(fr(1090), {}, 1 / 72);
  assert.equal(input.frameDt, 1 / 30);
});

test('10. a tracking switch kept mid-swing: the contact velocity is the swing\'s, not the jump\'s', () => {
  diag.reset();
  const w = 25 / 0.9; // 25 m/s at the head centre's radius (about)
  const rig = new RacketRig({ filter: false });
  let t = 0;
  for (let i = 0; i < 8; i++) {
    t += DT;
    rig.update(swingGrip(t, w), DT, false);
  }
  const before = rig.headSpeed;
  // the runtime switches to dead reckoning and its estimate is 0.2 m ahead along the swing
  t += DT;
  const g = swingGrip(t, w);
  const dir = V(Math.cos(w * t), 0, Math.sin(w * t)); // the tangent
  g.position.addScaledVector(dir, 0.2);
  rig.update(g, DT, true);
  assert.equal(diag.get('track.switchKept'), 1, 'the sweep is kept');
  assert.ok(rig.switchFrame);
  const after = rig.headSpeed;
  assert.ok(Math.abs(after - before) / before < 0.05, `${after.toFixed(1)} m/s at the switch, ${before.toFixed(1)} before (the jump would read ${(before + 0.2 * 72).toFixed(0)})`);
  // the next frame is an ordinary one again
  t += DT;
  const g2 = swingGrip(t, w);
  g2.position.addScaledVector(dir, 0.2);
  rig.update(g2, DT, true);
  assert.equal(rig.switchFrame, false);
});

// ---------------------------------------------------------- 11. B / Y --

test('11. B / Y mid-rally: held 0.3 s to open the menu, ignored right after your hit; instant between points', () => {
  diag.reset();
  const h = new PauseHold();
  // between points: the press
  assert.equal(h.update(DT, true, true, false), true);
  h.update(DT, false, false, false);
  // mid-rally: a tap does nothing
  let opened = false;
  for (let i = 0; i < 10; i++) opened = h.update(DT, true, i === 0, true) || opened;
  h.update(DT, false, false, true);
  assert.equal(opened, false);
  assert.equal(diag.get('pause.short'), 1);
  // held: opens after PAUSE_HOLD.hold s, once
  let at = -1;
  for (let i = 0; i < 60; i++) if (h.update(DT, true, i === 0, true) && at < 0) at = i;
  assert.ok(at > 0 && Math.abs((at + 1) * DT - PAUSE_HOLD.hold) < DT + 1e-9, `opened at ${((at + 1) * DT).toFixed(2)} s`);
  h.update(DT, false, false, true);
  // a press within 0.5 s of your hit is ignored until let go, however long it is held
  opened = false;
  for (let i = 0; i < 60; i++) opened = h.update(DT, true, i === 0, true, 0.2) || opened;
  assert.equal(opened, false);
  assert.equal(diag.get('pause.afterHit'), 1);
  assert.match(MAIN, /pauseHold\.update\(dt, bHeld, bPressed, inPlay/);
});

// ------------------------------------------------- 12. non-finite poses --

test('12. a NaN pose is no pose; the filter starts again; a NaN ball is a let, not a hang', () => {
  // XRInput: a NaN grip is untracked, a quaternion of length 2 is normalised
  const input = new XRInput();
  const gp = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, touched: false, value: 0 })) };
  const pose = (p, q) => ({ transform: { position: p, orientation: q }, emulatedPosition: false });
  let gripPose = pose({ x: NaN, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
  const head = pose({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: 0, w: 2 });
  const frame = { session: { inputSources: [{ handedness: 'right', gamepad: gp, gripSpace: {}, targetRaySpace: {} }] }, getPose: () => gripPose, getViewerPose: () => head };
  input.update(frame, {});
  assert.equal(input.hands.right.tracked, false);
  assert.ok(input.head.tracked && Math.abs(input.head.quaternion.length() - 1) < 1e-12, 'normalised');
  gripPose = pose({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 0 });
  input.update(frame, {});
  assert.equal(input.hands.right.tracked, false, 'a quaternion of no length');
  gripPose = pose({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
  input.update(frame, {});
  assert.equal(input.hands.right.tracked, true);
  // RacketRig: a NaN grip is no pose (held, not poisoned); a filter fed garbage starts again
  const rig = new RacketRig();
  rig.update({ position: V(0, 1, 12), quaternion: new THREE.Quaternion() }, DT);
  rig.update({ position: V(NaN, 1, 12), quaternion: new THREE.Quaternion() }, DT);
  assert.ok(rig.valid && finitePose(rig.pose.position, rig.pose.quaternion));
  rig.filter.p.set(NaN, 0, 0);
  rig.update({ position: V(0.01, 1, 12), quaternion: new THREE.Quaternion() }, DT);
  assert.ok(finitePose(rig.pose.position, rig.pose.quaternion), 'the filter started again');
  // the game: a NaN in the ball ends the point as a let
  diag.reset();
  const game = new TennisGame({ seed: 5, nearPlayer: 'ai', farPlayer: 'ai' });
  let live = 0;
  while (game.state !== 'live' && live++ < 72 * 30) game.step(DT);
  assert.equal(game.state, 'live');
  game.ball.state.velocity.set(NaN, 0, 0);
  game.events.length = 0;
  game.step(DT);
  assert.ok(game.events.some((e) => e.type === 'decision' && e.decision.type === 'let'), 'a let');
  assert.equal(game.state, 'pointOver');
  assert.equal(diag.get('ball.nonFinite'), 1);
  for (let i = 0; i < 72 * 30 && game.state !== 'live' && game.state !== 'toss'; i++) game.step(DT);
  assert.ok(game.state === 'live' || game.state === 'toss', `and the point is played again (${game.state})`);
});

// ---------------------------------------------- 13. the measured floor --

test('13. the floor against your measured eye height: 8 cm off on two spawns running is flagged, never moved', () => {
  const run = (eye, settings = { eyeHeight: 1.7 }) => {
    const S = spawnShell(settings, V(0, eye, 0));
    for (let k = 0; k < 2; k++) {
      S.game.spawnRequest = { position: V(1, 1.7, 12), yaw: 0, recentre: true };
      S.shell.update(DT, S.xr, S.game);
    }
    return S.shell;
  };
  const low = run(1.58);
  assert.ok(Math.abs(low.floorOff + 0.12) < 1e-9, `flagged ${low.floorOff}`);
  assert.equal(low.rig.position.y, 0, 'nothing moved');
  assert.equal(run(1.66).floorOff, 0, '4 cm: fine');
  assert.equal(run(1.58, {}).floorOff, 0, 'not measured: no check');
  assert.equal(run(1.58, { eyeHeight: 1.7, stance: 'seated' }).floorOff, 0, 'seated: no check');
  assert.equal(FLOOR_CHECK.measured, 0.08);
  assert.match(MAIN, /Floor looks off/);
});

// --------------------------------------------------- 14. the racket mount --

test('14. the racket mount: tilt -30 by default (within 10 degrees of -25), the range and Align reach -50, the Align hint once', () => {
  assert.equal(DEFAULT_SETTINGS.gripPitchDeg, -30);
  assert.equal(SETTING_OPTIONS.gripPitchDeg.min, -50);
  assert.equal(ALIGN_LIMITS.pitchMin, -50);
  assert.match(MAIN, /Racket looks tilted\?/);
  // (round 8 integration: "B / Y › …" like the lesson's tips; test/round8Paths.test.js walks every such path through the real menu)
  assert.match(MAIN, /B \/ Y › Settings › Racket setup › Align to my hand/);
});

// ------------------------------------------------------------ 15. audio --

test('15. the audio is suspended when the session is hidden (headset off)', () => {
  const vis = MAIN.slice(MAIN.indexOf('function onVisibility'), MAIN.indexOf('function onVisibility') + 900);
  assert.match(vis, /state === 'hidden' && audio\.ctx && audio\.ctx\.state === 'running' && audio\.ctx\.suspend\) audio\.ctx\.suspend\(\)/);
  assert.match(vis, /if \(!vis\.hidden\) audio\.resume\(\)/);
});

// ------------------------------------------------ 16. contact speeds --

test('16. contact speeds per Play style (median, p90) and the runtime\'s pose velocities, in the report', () => {
  const log = new ContactSpeedLog();
  for (let i = 1; i <= 10; i++) log.add('easy', i);
  const s = log.summary('easy');
  assert.deepEqual([s.n, s.median, s.p90], [10, 6, 9]);
  assert.equal(log.text('easy'), '6.0 / 9.0 m/s (10)');
  assert.equal(log.text('off'), '');
  // the runtime's pose velocities: recorded once a session
  diag.reset();
  const input = new XRInput();
  const gp = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, value: 0 })) };
  const p = { transform: { position: { x: 0, y: 1, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, linearVelocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } };
  input.update({ session: { inputSources: [{ handedness: 'left', gamepad: gp, gripSpace: {} }] }, getPose: () => p, getViewerPose: () => p }, {});
  assert.equal(diag.value('xr.poseVelocity'), 'grip linear+angular');
  // main.js logs them by style
  assert.match(MAIN, /swing\.contactSpeed\.\$\{key\}/);
  void NEAR;
});
