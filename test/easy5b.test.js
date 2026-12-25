// Round 5b: the independent review of Easy (docs/dev/reports/easy-mode.md,
// "Round 5b"). One scenario per finding, each the way the reviewer described
// it happening on a real Quest with a real first-timer; every one of them
// failed on the code before the fixes (run against a copy of that tree).
//   1  the trigger tosses while the ball hand holds its grip
//   2  either hand's trigger tosses (Easy, Assisted), no ball hand, the prompt
//   3  racket speed relative to your body: a carried still hand is no swing,
//      a swing while carried backward is one; Auto-move's stop is for a real
//      forward swing near the ball, smooth, never for a take-back
//   4  a turn mid-carry leaves you where you were going
//   5  a gentle push and a held-out racket play the ball; a hanging one does not
//   6  the carry: an S-curve, no carry within reach, a short slow recovery, blink
//   7  a half-held grip stays held; a sticky trigger is still let go
//   8  a drifting stick: learned away, never cancels the carry; a real tilt does
//   9  the floating toss stays in view
//   10 a tracked <-> dead-reckoned switch mid-swing keeps the sweep
//   11 no snap turn mid-swing or with the ball about to arrive
//   12 a ball going out is only played by a deliberate swing
//   and the session report's counts (src/game/diag.js), and 0 B a frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { spawnSync } from 'node:child_process';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';
import { ASSIST, assistConfig, assistShot } from '../src/game/assist.js';
import { EasyHit, FUTURE_T } from '../src/game/easyHit.js';
import { TennisGame, GAME } from '../src/game/game.js';
import { HumanShell, AUTO_MOVE } from '../src/game/humanShell.js';
import { RacketRig, gripPoseForRacket } from '../src/racket/racketRig.js';
import { sweepBall } from '../src/racket/racketPhysics.js';
import { HEAD_CENTER_Y } from '../src/racket/racketSpec.js';
import { XRInput } from '../src/player/xrInput.js';
import { ServeToss } from '../src/player/serveToss.js';
import { FadeScreen } from '../src/player/comfort.js';
import * as LOCO from '../src/player/locomotion.js';
import { flyFirstBounce } from '../src/physics/shotSolver.js';
import { isIn } from '../src/game/referee.js';
import { Referee } from '../src/game/referee.js';
import { NEAR, FAR, COURT } from '../src/core/constants.js';
import { diag } from '../src/game/diag.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ONE = V(1, 1, 1);
const C = ASSIST.easy.contact;
const DT = 1 / 72;

// ------------------------------------------------------------------ 1

test('finding 1: on Easy the trigger tosses while the ball hand holds its grip (each button its own guard)', () => {
  const pose = { position: V(-0.3, 1.1, 12), quaternion: new THREE.Quaternion() };
  const easy = { hang: ASSIST.easy.hang, press: true, headWorld: V(0, 1.7, 12.3), forwardDir: V(0, 0, -1), racketSide: 1 };
  const ideal = { ideal: true, headWorld: V(0, 1.7, 12.3), forwardDir: V(0, 0, -1), racketSide: 1 };
  // seq: [trigger, grip] each frame, the first frame with the ball already in the hand
  const run = (seq, opts = easy) => {
    const t = new ServeToss({ hand: 'left' });
    t.arm();
    for (let i = 0; i < seq.length; i++) {
      const ev = t.update(DT, pose, { trigger: seq[i][0], squeeze: seq[i][1] }, opts);
      if (ev) return { i, by: t.lastButton };
    }
    return null;
  };
  // the grip held from before the ball arrived (how most Quest games hold a ball), then the trigger
  const a = run([[0, 1], [0, 1], [0, 1], [1, 1], [1, 1]]);
  assert.ok(a && a.i === 3, `the trigger press tossed while the grip was held (${JSON.stringify(a)})`);
  // the grip squeezed after the ball arrived, held, then the trigger
  const b = run([[0, 0], [0, 1], [0, 1], [1, 1]]);
  assert.ok(b && b.i === 3, `grip then trigger: ${JSON.stringify(b)}`);
  // a trigger already held when the ball arrived: nothing until it is let go, then its press
  const c = run([[1, 0], [1, 0], [1, 1], [0, 1], [1, 1]]);
  assert.ok(c && c.i === 4, `a trigger held from before tosses only on a new press (${JSON.stringify(c)})`);
  // the grip alone still tosses as it is let go
  const d = run([[0, 0], [0, 1], [0, 1], [0, 0]]);
  assert.ok(d && d.i === 3 && d.by === 'grip', `the grip's release (${JSON.stringify(d)})`);
  // Assisted (release to toss): a grip held throughout and a trigger click
  const e = run([[0, 1], [1, 1], [1, 1], [0, 1], [0, 1]], ideal);
  assert.ok(e && e.i === 3, `Assisted: the click tossed with the grip held (${JSON.stringify(e)})`);
});

// ------------------------------------------------------------------ 2

function serveGame(assist, opts = {}) {
  const game = new TennisGame({ seed: 3, nearPlayer: 'human', assist, difficulty: 'rookie', firstServer: NEAR, mode: 'match', ...opts });
  game.spawnDone();
  game.headWorld.set(1.0, 1.7, GAME.serveHeadZ);
  return game;
}
function serveInput(game, { off = true, offTrigger = 0, racketTrigger = 0 } = {}) {
  const h = game.headWorld.clone();
  return {
    head: { position: h, quaternion: new THREE.Quaternion() },
    racketGrip: gripPoseForRacket(new THREE.Matrix4().compose(V(h.x + 0.35, 0.6, h.z), new THREE.Quaternion(), ONE), 'right'),
    offGrip: off ? { position: V(h.x - 0.24, h.y - 0.62, h.z - 0.32), quaternion: new THREE.Quaternion() } : null,
    off: { trigger: offTrigger, squeeze: 0 },
    racketButtons: { trigger: racketTrigger, squeeze: 0 },
    canAct: true,
  };
}
const tossOf = (game) => game.events.find((e) => e.type === 'toss' && e.by === NEAR);

test('finding 2: on Easy and Assisted either hand\'s trigger tosses, with no ball hand from beside your head; a serve still waiting says what to press', () => {
  diag.reset();
  for (const assist of ['easy', 'full']) {
    // the racket hand's trigger (a right-hander pressing the "wrong" one)
    const g = serveGame(assist);
    let t = null;
    for (let i = 0; i < 8 && !t; i++) {
      g.step(DT, serveInput(g, { racketTrigger: i < 2 ? 0 : 1 }));
      t = tossOf(g);
    }
    assert.ok(t, `${assist}: the racket hand's trigger tossed`);
    // no ball-hand controller at all (asleep, flat): the toss starts beside and in front of your head
    const g2 = serveGame(assist);
    let t2 = null;
    for (let i = 0; i < 8 && !t2; i++) {
      g2.step(DT, serveInput(g2, { off: false, racketTrigger: i < 2 ? 0 : 1 }));
      t2 = tossOf(g2);
    }
    assert.ok(t2, `${assist}: tossed with no ball hand`);
    const h = g2.headWorld;
    assert.ok(t2.position.y < h.y - 0.2 && t2.position.z < h.z && Math.abs(t2.position.x - h.x) < 0.5, `${assist}: from beside your head (${t2.position.toArray().map((x) => x.toFixed(2))})`);
  }
  assert.ok(diag.get('toss.racketHand') >= 4, 'counted as racket-hand tosses');
  // Simulation: the ball hand tosses (a press of the racket hand's trigger does nothing, and is counted)
  const s = serveGame('off');
  for (let i = 0; i < 8; i++) s.step(DT, serveInput(s, { racketTrigger: i < 2 ? 0 : 1 }));
  assert.ok(!tossOf(s), 'Simulation: the racket trigger does not toss');
  assert.ok(diag.get('toss.blocked') >= 1 && diag.value('toss.blockedWhy') === 'racketHand', 'a blocked press, and why');
  // nothing pressed: after ~8 s one line in view says what to press, and again
  const w = serveGame('easy');
  const prompts = [];
  for (let i = 0; i < Math.round(17.5 / DT); i++) {
    w.events.length = 0;
    w.step(DT, serveInput(w));
    for (const e of w.events) if (e.type === 'call' && e.prompt) prompts.push({ t: w.time, text: e.text });
  }
  assert.equal(prompts.length, 2, `two prompts in 17.5 s (${JSON.stringify(prompts)})`);
  assert.ok(prompts[0].t > 7.5 && prompts[0].t < 8.5 && /trigger/i.test(prompts[0].text) && !prompts[0].text.includes('\n'), `one line, at ~8 s: "${prompts[0].text}"`);
});

// ------------------------------------------------------------------ 3

// A racket rig stand-in for EasyHit: a fixed orientation (handle -> tip
// along `dir`), its grip origin moving at `world` m/s in the world, its head
// at `body` m/s relative to you (what bodyPointVelocity reports).
function slideRacket({ origin, dir = V(0, -1, 0), world = V(), body = V() }) {
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
  const pose = () => ({ position: new THREE.Vector3(), quaternion: q.clone(), matrix: new THREE.Matrix4() });
  const r = {
    valid: true,
    trims: { offsetMm: 0 },
    prevPose: pose(),
    pose: pose(),
    at(t) {
      this.prevPose.position.copy(origin).addScaledVector(world, t - DT);
      this.pose.position.copy(origin).addScaledVector(world, t);
      this.prevPose.matrix.compose(this.prevPose.position, q, ONE);
      this.pose.matrix.compose(this.pose.position, q, ONE);
    },
    head(t) {
      return V(0, HEAD_CENTER_Y, 0).applyQuaternion(q).add(origin).addScaledVector(world, t);
    },
    pointVelocity: (p, out = new THREE.Vector3()) => out.copy(world),
    bodyPointVelocity: (p, out = new THREE.Vector3()) => out.copy(body),
  };
  return r;
}
// Run EasyHit over the frames; the ball on a line. Returns the contact or null.
function runEasy(racket, ball, { head = V(0.3, 1.6, 12.3), outBound = false, t0 = -0.5, t1 = 0.5 } = {}) {
  const easy = new EasyHit();
  easy.setZone(C);
  const game = { time: 0, ballFutureBuffered: (out) => out.copy(ball.at(FUTURE_T[0])).y > 0.03 };
  for (let t = t0; t < t1; t += DT) {
    racket.at(t);
    game.time = t;
    const st = { position: ball.at(t - DT), velocity: ball.v.clone() };
    const c = easy.test(game, DT, st, V(), racket, head, V(0, 0, -1), 1, 1, C, outBound);
    if (c) return c;
    easy.record(t, ball.at(t));
  }
  return null;
}
const line = (p0, v) => ({ at: (t) => p0.clone().addScaledVector(v, t), v });

test('finding 3: racket speed is relative to your body: a still hand carried at 3 m/s is no swing, a swing while carried backward is one', () => {
  // the racket hanging at your side (head below the hip, beside you); a ball passing 0.45 m from its head
  const hang = { origin: V(0.65, 1.05, 12.3) };
  const pass = (r) => line(r.head(0).add(V(0.45, 0.05, 0)), V(0, 0, 12));
  const carried = slideRacket({ ...hang, world: V(3, 0, 0), body: V() });
  assert.equal(runEasy(carried, pass(carried)), null, 'carried at 3 m/s with a still hand: no hit');
  // a real forward swing (3 m/s toward the net, relative to you) while Auto-move carries you backward at 3 m/s
  const swing = slideRacket({ ...hang, world: V(0, 0, 0), body: V(0, 0, -3) });
  const c = runEasy(swing, pass(swing));
  assert.ok(c && c.assist.kind === 'swing' && c.headVelocity.z < -2, 'the swing counts, and its direction is the swing\'s');
  // RacketRig: the rig's motion comes out of the body velocity, the world one keeps it (it is what collides)
  const rig = new RacketRig({ filter: false });
  const m = new THREE.Matrix4().compose(V(0.3, 1, 12), new THREE.Quaternion(), ONE);
  for (let i = 0; i < 4; i++) {
    m.setPosition(0.3 + 3 * i * DT, 1, 12);
    rig.update(gripPoseForRacket(m, 'right'), DT, false, { vx: 3, vz: 0, w: 0, ox: 3 * i * DT, oz: 12 });
  }
  const bv = rig.bodyHeadVelocity(V());
  assert.ok(Math.abs(rig.headSpeed - 3) < 1e-6 && bv.length() < 1e-6, `world ${rig.headSpeed.toFixed(2)} m/s, relative to you ${bv.length().toFixed(3)} m/s`);
});

// A fake game for HumanShell with a real RacketRig fed from the rig-space
// racket pose (as game.step does), the opponent's ball due at `at`.
// headLocal: where you stand in your room (the rig turns about your head).
// SLACK: a carry stops this short of the spot (AUTO_MOVE.slack, written out:
// the same tests run against the code before round 5b, which had none).
const SLACK = 0.2;
function carryWorld({ spot = V(2.5, 0, 12.3), at = 2.6, difficulty = 'rookie', settings = {}, fade = null, headLocal = V(0, 1.7, 0) } = {}) {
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
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', ...settings }, fade });
  shell.rig.position.set(0, 0, 12.3);
  // the racket in rig space: held in front at the forehand side (local)
  const local = { pos: V(0.35, 1.0, -0.35), q: new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -0.6) };
  const mk = () => ({ tracked: true, grip: { position: V(), quaternion: new THREE.Quaternion(), emulated: false }, aim: { valid: false }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, thumb: false });
  const xr = { head: { position: headLocal.clone(), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { right: mk(), left: mk() } };
  local.pos.x += headLocal.x;
  local.pos.z += headLocal.z;
  shell.rig.position.x -= headLocal.x;
  shell.rig.position.z -= headLocal.z;
  const log = { v: [], a: [], maxBrake: 0, maxA: 0, maxV: 0, maxJerk: 0 };
  const pv = V();
  const pa = V();
  let first = true;
  const frame = (hand = local) => {
    const g = gripPoseForRacket(new THREE.Matrix4().compose(hand.pos, hand.q, ONE), 'right');
    xr.hands.right.grip.position.copy(g.position);
    xr.hands.right.grip.quaternion.copy(g.quaternion);
    const inp = shell.update(DT, xr, game);
    racket.update(inp.racketGrip, DT, false, inp.rigMotion || null);
    game.time += DT;
    const v = shell.loco.velocity;
    const a = V().subVectors(v, pv).divideScalar(DT);
    if (!first && !shell.loco.jumped) {
      const sp = v.length();
      if (sp < pv.length() - 1e-9) log.maxBrake = Math.max(log.maxBrake, a.length());
      log.maxA = Math.max(log.maxA, a.length());
      log.maxV = Math.max(log.maxV, sp);
      log.maxJerk = Math.max(log.maxJerk, V().subVectors(a, pa).length() / DT);
    }
    first = false;
    pv.copy(v);
    pa.copy(a);
    return inp;
  };
  return { game, shell, racket, xr, local, frame, log, head: () => shell.headWorld(V()) };
}

test('finding 3: Auto-move carries a still hand and an early take-back all the way, gently; a real forward swing near the ball stops it smoothly', () => {
  // a still hand: no hard stops, all the way (it was 28 m/s^2 jolts and a stall)
  const W = carryWorld({ spot: V(2.8, 0, 12.3), at: 2.6 });
  for (let i = 0; i < Math.round(2.5 / DT); i++) W.frame();
  const left = W.head().distanceTo(V(2.8, W.head().y, 12.3));
  assert.ok(left < SLACK + 0.1, `arrived (${left.toFixed(2)} m from the spot)`);
  // (round 8: the glide's limits are short ramps now, 3 m/s at 20 m/s^2, 400 m/s^3: test/round8Device.test.js; it was 3-3.5, 4-5.5, 16-60)
  assert.ok(W.log.maxBrake <= AUTO_MOVE.accel + 0.5 && W.log.maxA <= AUTO_MOVE.accel + 0.5 && W.log.maxV <= 3.05 && W.log.maxJerk < 1.25 * AUTO_MOVE.jerk, `within its limits: accel ${W.log.maxA.toFixed(2)}, brake ${W.log.maxBrake.toFixed(2)} m/s^2, ${W.log.maxV.toFixed(2)} m/s, jerk ${W.log.maxJerk.toFixed(0)} m/s^3`);
  // an early take-back (the racket back at 3 m/s as soon as the ball is seen, relative to you), held back
  const P = carryWorld({ spot: V(2.8, 0, 12.3), at: 2.6 });
  const back = { pos: P.local.pos.clone(), q: P.local.q.clone() };
  for (let i = 0; i < Math.round(2.5 / DT); i++) {
    const t = i * DT;
    if (t > 0.2 && t < 0.5) back.pos.z += 3 * DT; // backward, away from the net
    P.frame(back);
  }
  const leftP = P.head().distanceTo(V(2.8, P.head().y, 12.3));
  assert.ok(leftP < SLACK + 0.1 && P.log.maxBrake <= AUTO_MOVE.accel + 0.5, `the take-back does not stop the carry (${leftP.toFixed(2)} m short, brake ${P.log.maxBrake.toFixed(2)})`);
  // a real forward swing (5 m/s toward the net) with the ball nearly there, the carry still going: a smooth stop
  diag.reset();
  // (round 8: the quicker glide is over sooner, so the carry is longer here: still going when the swing comes)
  const S = carryWorld({ spot: V(5.2, 0, 12.3), at: 2.0, difficulty: 'club' });
  const sw = { pos: S.local.pos.clone(), q: S.local.q.clone() };
  let stopped = -1;
  for (let i = 0; i < Math.round(1.9 / DT); i++) {
    const t = i * DT;
    if (t > 1.5) sw.pos.z -= 5 * DT;
    S.frame(sw);
    if (t > 1.5 && stopped < 0 && S.shell._auto.mode === 'brake') stopped = t;
  }
  assert.ok(stopped > 0 && diag.get('automove.brakes') === 1, 'the swing stopped the carry');
  assert.ok(S.log.maxBrake <= AUTO_MOVE.accel + 0.5 && S.log.maxJerk < 1.25 * AUTO_MOVE.jerk, `smoothly: ${S.log.maxBrake.toFixed(2)} m/s^2 at most, jerk ${S.log.maxJerk.toFixed(0)} m/s^3 (no step in acceleration)`);
});

// ------------------------------------------------------------------ 4

test('finding 4: a snap or smooth turn mid-carry leaves you where you were going (it was 0.5 m off)', () => {
  for (const turnMode of ['snap', 'smooth']) {
    const W = carryWorld({ spot: V(2.6, 0, 12.3), at: 2.6, settings: { turnMode }, headLocal: V(0.6, 1.7, -0.4) }); // (standing off the centre of your room)
    for (let i = 0; i < Math.round(2.5 / DT); i++) {
      const t = i * DT;
      W.xr.hands.right.stick.x = t > 0.6 && t < (turnMode === 'snap' ? 0.65 : 0.95) ? 1 : 0;
      W.frame();
    }
    assert.ok(Math.abs(W.shell.rig.rotation.y) > 0.3, `${turnMode}: it turned`);
    const left = W.head().distanceTo(V(2.6, W.head().y, 12.3));
    assert.ok(left < SLACK + 0.1, `${turnMode}: ${left.toFixed(2)} m from the spot after the turn`);
  }
});

// ------------------------------------------------------------------ 5

test('finding 5: a gentle push and a held-out racket play the ball (back deep, over the net); a racket hanging at your side never does', () => {
  // a push: 1.2 m/s toward the net, relative to you
  const front = { origin: V(0.55, 1.15, 11.9), dir: V(0.6, 0.4, -0.7) };
  const push = slideRacket({ ...front, body: V(0, 0, -1.2), world: V(0, 0, -1.2) });
  const cp = runEasy(push, line(push.head(0).add(V(0.25, 0, 0)), V(0, 0, 12)));
  assert.ok(cp && !cp.assist.block, 'a 1.2 m/s push meets the ball');
  // held out, still: a block, for a ball through the racket's part of the zone (0.55 m off its head)
  const held = slideRacket(front);
  const cb = runEasy(held, line(held.head(0).add(V(0.55, 0.05, 0)), V(0, 0, 12)));
  assert.ok(cb && cb.assist.block, 'the held-out racket blocks it');
  // ... back over the net, deep, away from the opponent
  const cfg = assistConfig('easy');
  for (const ox of [-2, 0, 2]) {
    const out = assistShot(cfg, { from: V(0.9, 1.0, 11.6), velocity: V(0, 2, -8), spin: V(), head: V(), clean: false, serve: null, look: V(0, 0, -1), bunt: true, opponentX: ox });
    const fl = flyFirstBounce(V(0.9, 1.0, 11.6), out.velocity, out.spin, {});
    assert.ok(fl.landed && fl.netClearance > 0.5 && isIn(V(fl.x, 0, fl.z), { side: FAR }) && -fl.z > COURT.serviceLine + 1.5, `a block with the opponent at x ${ox}: lands ${fl.x.toFixed(1)}, ${fl.z.toFixed(1)}, ${fl.netClearance.toFixed(2)} over the net`);
    if (ox !== 0) assert.ok(fl.x * ox < 0, 'away from the opponent');
  }
  // false hits: the racket hanging at your side while you stand still, balls passing 0.4-1.2 m from its strings
  const hang = slideRacket({ origin: V(0.62, 1.0, 12.3), dir: V(0.15, -1, 0.05) });
  let tries = 0;
  let hits = 0;
  for (const d of [0.4, 0.5, 0.65, 0.8, 1.0, 1.2]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const off = V(Math.cos(a), Math.sin(a) * 0.6, 0).normalize().multiplyScalar(d);
      const b = line(hang.head(0).add(off), V(0.3, 0, 12));
      if (b.at(0).y < 0.2) continue;
      tries++;
      if (runEasy(hang, b)) hits++;
    }
  }
  assert.ok(tries >= 30 && hits === 0, `a hanging racket hit ${hits} of ${tries} balls passing 0.4-1.2 m from it`);
  // (a ball right at its strings, 0.25 m off, is played: it would have met the racket)
  assert.ok(runEasy(hang, line(hang.head(0).add(V(0.25, 0, 0)), V(0, 0, 12))), 'a ball at the strings of a hanging racket is blocked');
});

// ------------------------------------------------------------------ 6

test('finding 6: the carry is a jerk-limited S-curve; nothing when the ball comes within reach; a short slow recovery; blink', () => {
  // the ball comes within reach: no carry at all
  const N = carryWorld({ spot: V(0.3, 0, 12.25), at: 2.0 });
  for (let i = 0; i < 100; i++) N.frame();
  assert.ok(N.head().distanceTo(V(0, N.head().y, 12.3)) < 1e-6, 'not moved');
  // after your shot: part of the way back, slowly; the stick ends it at once
  const R = carryWorld();
  R.shell.rig.position.set(3, 0, 12.3);
  Object.assign(R.game, { lastHitBy: NEAR, comfort: { ready: false, version: 1 } });
  R.game.ball.state.velocity.set(0, 0, -15);
  const x0 = R.head().x;
  for (let i = 0; i < Math.round(3 / DT); i++) R.frame();
  const back = x0 - R.head().x;
  assert.ok(back > 0.5 && back <= Math.min(AUTO_MOVE.recover.max, AUTO_MOVE.recover.share * Math.hypot(x0, R.head().z - (COURT.halfLength + 0.8))) + 0.05, `recovered ${back.toFixed(2)} m of ${x0.toFixed(2)}`);
  assert.ok(R.log.maxV <= AUTO_MOVE.recover.speed + 0.01, `at most ${R.log.maxV.toFixed(2)} m/s`);
  // blink: dark, one instant move, back; the fade that already exists (no new object), <= 2 a ball
  const cam = new THREE.Object3D();
  const fade = new FadeScreen(cam);
  const n0 = cam.children.length;
  // (audit pass: 2.6 m glides now, AUTO_MOVE_HYBRID.long; blinkGlide 0: every move the blink itself)
  const B = carryWorld({ spot: V(2.6, 0, 12.3), at: 2.6, settings: { autoMove: 'autoBlink' }, fade });
  B.shell.blinkGlide = 0;
  let moves = 0;
  let movedDark = 0;
  let prev = B.head().x;
  for (let i = 0; i < Math.round(2.5 / DT); i++) {
    B.frame();
    const x = B.head().x;
    if (Math.abs(x - prev) > 1e-6) {
      moves++;
      if (fade.opacity >= 0.99) movedDark++; // (the frame drawn before the move was fully dark)
    }
    prev = x;
    fade.update(DT);
  }
  assert.ok(moves === 1 && movedDark === 1, `one move, in the dark (${moves} moves)`);
  assert.ok(B.head().distanceTo(V(2.6, B.head().y, 12.3)) < SLACK + 0.05 && fade.opacity === 0 && !fade.blinking, 'there, and the screen clear again');
  assert.equal(cam.children.length, n0, 'no new object: the fade screen that spawns use');
  // the recovery: no blink in the blink style (round 8 integration, review: a second dark moment while your
  // ball is in flight; the carry blink for the opponent's ball places you): one a ball
  Object.assign(B.game, { lastHitBy: NEAR, comfort: { ready: false, version: 1 } });
  B.game.ball.state.velocity.set(0, 0, -15);
  B.game.stats.humanHits = 1;
  for (let i = 0; i < Math.round(2 / DT); i++) {
    B.frame();
    fade.update(DT);
    if (Math.abs(B.head().x - prev) > 1e-6) moves++;
    prev = B.head().x;
  }
  assert.equal(moves, 1, 'no recovery blink');
  // off: nothing moves you
  const O = carryWorld({ settings: { autoMove: 'off' } });
  for (let i = 0; i < 100; i++) O.frame();
  assert.ok(O.head().distanceTo(V(0, O.head().y, 12.3)) < 1e-9);
  // the profile on its own: rest to rest, within its limits, no step in acceleration
  const P = new Float64Array(16);
  const T = LOCO.sCurve(P, 2, 3, 4, 16, 1);
  let pa = 0;
  let maxV = 0;
  let maxA = 0;
  let maxJ = 0;
  for (let t = 0; t <= T + 1e-9; t += 1 / 500) {
    const o = LOCO.sAt(P, t);
    maxV = Math.max(maxV, o[1]);
    maxA = Math.max(maxA, Math.abs(o[2]));
    if (t > 0) maxJ = Math.max(maxJ, Math.abs(o[2] - pa) * 500);
    pa = o[2];
  }
  const end = LOCO.sAt(P, T + 0.1);
  assert.ok(Math.abs(end[0] - 2) < 1e-6 && end[1] === 0 && maxV <= 3 + 1e-6 && maxA <= 4 + 1e-6 && maxJ <= 16 + 1e-3, `2 m in ${T.toFixed(2)} s: ${maxV.toFixed(2)} m/s, ${maxA.toFixed(2)} m/s^2, ${maxJ.toFixed(1)} m/s^3`);
});

// ------------------------------------------------------------------ 7, 8

const src = (handedness) => ({ handedness, targetRayMode: 'tracked-pointer', profiles: ['meta-quest-touch-plus'], gamepad: { axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, value: 0, touched: false })) }, gripSpace: {}, targetRaySpace: {} });
const frame = (sources) => {
  const pose = { transform: { position: { x: 0, y: 1, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, emulatedPosition: false };
  return { session: { inputSources: sources }, getPose: () => pose, getViewerPose: () => pose };
};

test('finding 7: a grip half-held at 0.5 for 15 s stays held; a trigger stuck at 0.38 after a press is still let go', () => {
  const input = new XRInput();
  const L = src('left');
  const R = src('right');
  const f = frame([L, R]);
  L.gamepad.buttons[1].value = 0; // the grip at rest when the session starts
  input.update(f, {}, DT);
  L.gamepad.buttons[1].value = 0.9;
  input.update(f, {}, DT);
  const h = input.hands.left;
  assert.ok(h.buttons.squeeze);
  for (const v of [0.6, 0.5, 0.45]) {
    L.gamepad.buttons[1].value = v;
    for (let i = 0; i < 15 / DT / 3; i++) input.update(f, {}, DT);
  }
  assert.ok(h.squeeze > 0.4 && h.buttons.squeeze, `after 15 s at 0.45-0.6 it still reads ${h.squeeze.toFixed(2)} (held)`);
  // the trigger: a press, then it sticks at 0.38 (worn): let go within a few seconds
  R.gamepad.buttons[0].value = 0;
  input.update(f, {}, DT);
  R.gamepad.buttons[0].value = 1;
  input.update(f, {}, DT);
  R.gamepad.buttons[0].value = 0.38;
  let t = 0;
  const r = input.hands.right;
  while (r.buttons.trigger && t < 10) {
    input.update(f, {}, DT);
    t += DT;
  }
  assert.ok(!r.buttons.trigger && t < 5, `released after ${t.toFixed(1)} s`);
});

test('finding 8: a stick drifting at 0.18 is learned away and never cancels Auto-move; a real tilt does', () => {
  const input = new XRInput();
  const L = src('left');
  const f = frame([L, src('right')]);
  L.gamepad.axes[2] = 0.108;
  L.gamepad.axes[3] = 0.144; // 0.18 at rest, over the 0.15 dead zone
  let t = 0;
  while ((input.hands.left ? input.hands.left.stick.x !== 0 || input.hands.left.stick.y !== 0 : true) && t < 10) {
    input.update(f, {}, DT);
    t += DT;
  }
  assert.ok(t < 3, `learned in ${t.toFixed(1)} s`);
  L.gamepad.axes[2] = 0.6;
  L.gamepad.axes[3] = 0;
  input.update(f, {}, DT);
  assert.ok(input.hands.left.stick.x > 0.3, 'a real push still moves you');
  // during a carry: what is left of a small drift (a tiny tilt every frame) does not cancel it
  diag.reset();
  const W = carryWorld({ spot: V(2.6, 0, 12.3), at: 2.6 });
  for (let i = 0; i < Math.round(2.5 / DT); i++) {
    W.xr.hands.left.stick.x = 0.03;
    W.xr.hands.left.stick.y = 0.02;
    W.frame();
  }
  assert.ok(W.head().distanceTo(V(2.6, W.head().y, 12.3)) < SLACK + 0.15 && diag.get('automove.stickCancel') === 0, 'carried all the way');
  // a deliberate tilt takes over (and is counted)
  const D = carryWorld({ spot: V(2.6, 0, 12.3), at: 2.6 });
  for (let i = 0; i < 60; i++) {
    D.xr.hands.left.stick.x = i > 20 && i < 26 ? 0.7 : 0;
    D.frame();
  }
  assert.ok(D.shell._auto.cancelled === D.shell._auto.version && diag.get('automove.stickCancel') === 1, 'the stick took over');
});

// ------------------------------------------------------------------ 9

test('finding 9: the floating toss stays in view (within 35 deg above the horizon for a player looking ahead)', () => {
  for (const hand of ['right', 'left']) {
    for (const eye of [1.15, 1.62, 1.85]) {
      const g = serveGame('easy', { hand });
      g.headWorld.set(hand === 'left' ? -1 : 1, eye, GAME.serveHeadZ);
      const inp = (tr) => {
        const h = g.headWorld.clone();
        const s = hand === 'left' ? 1 : -1;
        return { head: { position: h, quaternion: new THREE.Quaternion() }, racketGrip: null, offGrip: { position: V(h.x + 0.24 * s, h.y - 0.62, h.z - 0.32), quaternion: new THREE.Quaternion() }, off: { trigger: tr, squeeze: 0 }, racketButtons: { trigger: 0, squeeze: 0 }, canAct: true };
      };
      for (let i = 0; i < 4; i++) g.step(DT, inp(i < 2 ? 0 : 1));
      assert.equal(g.state, 'toss');
      let maxEl = -90;
      let inBand = 0;
      for (let i = 0; i < Math.round(3 / DT) && g.state === 'toss'; i++) {
        g.step(DT, inp(0));
        const b = g.ball.state.position;
        const h = g.headWorld;
        const el = (Math.atan2(b.y - h.y, Math.hypot(b.x - h.x, b.z - h.z)) * 180) / Math.PI;
        maxEl = Math.max(maxEl, el);
        if (g._hang.phase === 'float' && Math.abs(b.y - g._hang.contactY) < 0.35) inBand += DT;
      }
      assert.ok(maxEl <= 35, `${hand}, eyes at ${eye} m: the toss peaks ${maxEl.toFixed(0)} deg above the horizon`);
      assert.ok(inBand >= 1.2, `still a long float near the contact height (${inBand.toFixed(2)} s)`);
    }
  }
});

// ------------------------------------------------------------------ 10

test('finding 10: a switch between tracked and dead-reckoned poses mid-swing keeps the sweep (that frame\'s contact)', () => {
  // a 15 m/s level swing about a pivot; on frame 10 the runtime switches to dead reckoning, its pose 4 cm off
  const pivot = V(0, 1.0, 12.2);
  const w = 15;
  const at = (k, off = 0) => {
    const phi = w * k * DT - 1.2;
    const Y = V(Math.cos(phi), 0, -Math.sin(phi));
    const Z = V(-Math.sin(phi), 0, -Math.cos(phi));
    const X = new THREE.Vector3().crossVectors(Y, Z);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
    const p = pivot.clone().addScaledVector(Y, 1 - HEAD_CENTER_Y).add(V(0, off, 0));
    return gripPoseForRacket(new THREE.Matrix4().compose(p, q, ONE), 'right');
  };
  const rig = new RacketRig({ filter: false });
  for (let k = 0; k < 10; k++) rig.update(at(k), DT);
  const before = rig.pose.position.clone();
  rig.update(at(10, 0.04), DT, true); // the switch
  assert.ok(rig.prevPose.position.distanceTo(before) < 1e-9 && rig.headSpeed > 10, `the sweep spans the switch (${rig.headSpeed.toFixed(1)} m/s)`);
  // a ball sitting on that frame's path is met (Simulation's sweep: the world motion, as before)
  const mid = V(0, HEAD_CENTER_Y, 0).applyMatrix4(rig.prevPose.matrix).lerp(V(0, HEAD_CENTER_Y, 0).applyMatrix4(rig.pose.matrix), 0.5);
  const c = sweepBall({ position: mid, velocity: V(0, 0, 0.01) }, rig.prevPose, rig.pose, DT, V());
  assert.ok(c, 'that frame\'s contact is kept');
  // a still racket whose dead reckoning drifted 25 cm still starts afresh (no swing from the jump)
  const still = new RacketRig({ filter: false });
  const m = new THREE.Matrix4().compose(V(0.3, 1, 12), new THREE.Quaternion(), ONE);
  for (let i = 0; i < 5; i++) still.update(gripPoseForRacket(m, 'right'), DT);
  still.update(gripPoseForRacket(m.clone().setPosition(0.55, 1, 12), 'right'), DT, true);
  assert.ok(still.headSpeed < 1e-9);
});

// ------------------------------------------------------------------ 11

test('finding 11: no snap turn while the racket swings or the ball is about to arrive', () => {
  const S = carryWorld({ spot: V(0, 0, 12.3), at: 9, settings: { turnMode: 'snap' } }); // (no carry: the spot is where you are)
  const turnAfter = (setup) => {
    const W = carryWorld({ spot: V(0, 0, 12.3), at: 9, settings: { turnMode: 'snap' } });
    setup(W);
    const y0 = W.shell.rig.rotation.y;
    for (let i = 0; i < 6; i++) {
      W.xr.hands.right.stick.x = 1;
      W.frame(W.hand || W.local);
    }
    return Math.abs(W.shell.rig.rotation.y - y0);
  };
  void S;
  assert.ok(turnAfter(() => {}) > 0.7, 'nothing happening: it snaps');
  // the racket swinging (6 m/s relative to you)
  assert.ok(
    turnAfter((W) => {
      const p = W.local.pos.clone();
      W.hand = { pos: p, q: W.local.q };
      const f = W.frame;
      W.frame = (h) => {
        p.z -= 6 * DT;
        return f(h);
      };
      W.frame(W.hand); // (the swing is under way when the stick is knocked)
      W.frame(W.hand);
    }) < 1e-9,
    'mid-swing: no turn',
  );
  // the hold coming and going frame by frame through one held deflection (the ball's time to you
  // crossing 0.4 s): one snap at most (a first version re-armed the snap on every held frame: 90 deg and more)
  {
    const W = carryWorld({ spot: V(0, 0, 12.3), at: 9, settings: { turnMode: 'snap' } });
    let turned = 0; // (summed per frame: the rig's yaw wraps at 360 deg)
    for (let i = 0; i < 16; i++) {
      W.xr.hands.right.stick.x = 1;
      W.game.ball.state.position.set(0.5, 1, 12.3 - (i % 2 === 0 ? 0.3 : 0.6) * 15);
      W.game.ball.state.velocity.set(0, 0, 15);
      W.frame();
      turned += Math.abs(W.shell.loco.snapped);
    }
    assert.ok(turned <= Math.PI / 4 + 1e-9, `one deflection, ${((turned * 180) / Math.PI).toFixed(0)} deg (at most 45)`);
  }
  // the ball 0.3 s from you
  assert.ok(
    turnAfter((W) => {
      W.game.ball.state.position.set(0.5, 1, 12.3 - 0.3 * 15);
      W.game.ball.state.velocity.set(0, 0, 15);
    }) < 1e-9,
    'the ball about to arrive: no turn',
  );
});

// ------------------------------------------------------------------ 12

test('finding 12: a ball going out is not taken by a casual swing (only a deliberate one); the game knows it is going out', () => {
  const r = { origin: V(0.5, 1.2, 12.0), dir: V(0.8, 0.2, -0.5) };
  const ball = (rk) => line(rk.head(0).add(V(0.3, 0.05, 0)), V(0, 0, 14));
  const casual = slideRacket({ ...r, body: V(2.5, 0, 0), world: V(2.5, 0, 0) }); // a 2.5 m/s sideways wave
  assert.ok(runEasy(casual, ball(casual)), 'a ball going in: the casual swing plays it');
  assert.equal(runEasy(casual, ball(casual), { outBound: true }), null, 'going out: it does not');
  const real = slideRacket({ ...r, body: V(1, 0, -7), world: V(1, 0, -7) });
  assert.ok(runEasy(real, ball(real), { outBound: true }), 'a deliberate swing at it still plays it');
  // the game: the opponent's ball predicted to bounce well past your baseline
  const g = new TennisGame({ seed: 4, nearPlayer: 'human', assist: 'easy', difficulty: 'rookie', mode: 'match' });
  g.spawnDone();
  g.state = 'live';
  for (const [vz, vy, out] of [[27, 5, true], [15, 4, false]]) {
    g.referee = new Referee({ server: FAR, serveSide: 'deuce', serveNumber: 1 });
    g.referee.phase = 'rally';
    g.ball.launch(V(0, 1, -10), V(0, vy, vz), V());
    g._onHit(FAR, g.ball.state.position, g.ball.state.velocity, g.ball.state.spin, { quality: 'sweet', human: false });
    for (let i = 0; i < 20 && !g.landing.ready; i++) g._landingStep();
    const L = g.landing;
    assert.equal(g._outBound, out, `bounce at z ${L.z.toFixed(1)}: going out ${out}`);
  }
});

// ------------------------------------------------------------------ the session report

test('the session report: Easy feeds the counts the pause menu reads, and every ball you did not return has exactly one reason', async () => {
  const { NoviceHuman } = await import('./helpers/sloppyHuman.js');
  diag.reset();
  const game = new TennisGame({ seed: 9, sets: 3, difficulty: 'club', assist: 'easy', hand: 'right' });
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  const human = new NoviceHuman({ seed: 99, hand: 'right' });
  let lastBy = null;
  let notReturned = 0;
  let points = 0;
  for (let i = 0; i < 72 * 60 * 12 && points < 30; i++) {
    const xr = human.update(DT, game, shell);
    const inp = shell.update(DT, xr, game);
    const from = game.events.length;
    game.step(DT, inp);
    human.observe(game.events, from);
    for (const e of game.events) {
      if (e.type === 'hit' && !e.dead) lastBy = e.by;
      if (e.type === 'decision' && e.decision.type === 'point') {
        points++;
        if (e.decision.winner === FAR && lastBy === FAR) notReturned++;
      }
    }
    game.events.length = 0;
  }
  const S = diag.snapshot();
  const misses = Object.entries(S.counts).filter(([k]) => k.startsWith('miss.')).reduce((s, [, n]) => s + n, 0);
  assert.ok(notReturned > 3 && misses === notReturned, `${notReturned} balls not returned, ${misses} reasons (${JSON.stringify(Object.fromEntries(Object.entries(S.counts).filter(([k]) => k.startsWith('miss.'))))})`);
  for (const k of ['toss.trigger', 'serve.hit', 'contact.zone', 'automove.carries', 'automove.arrived']) assert.ok(S.counts[k] > 0, `${k}: ${S.counts[k]}`);
  for (const k of ['automove.metres', 'swing.speed', 'snap.cm']) assert.ok(S.samples[k] && S.samples[k].n > 0, `${k} sampled`);
  // the controllers' rests, the tracking
  const input = new XRInput();
  input.update(frame([src('left'), src('right')]), {}, DT);
  assert.ok(/^\d\.\d\d\/\d\.\d\d\/\d\.\d\d$/.test(diag.value('pad.left.rest')), `pad.left.rest "${diag.value('pad.left.rest')}"`);
  const rig = new RacketRig({ filter: false });
  const m = new THREE.Matrix4().compose(V(0.3, 1, 12), new THREE.Quaternion(), ONE);
  rig.update(gripPoseForRacket(m, 'right'), DT);
  rig.update(gripPoseForRacket(m, 'right'), DT, true);
  rig.update(null, DT);
  rig.update(gripPoseForRacket(m, 'right'), DT);
  assert.ok(diag.get('track.emulatedFrames') >= 1 && diag.get('track.regains') >= 2);
});

// ------------------------------------------------------------------ garbage

test('round 5b allocates nothing per frame: the glide (planned), the miss tracker, the body velocity, XRInput learning its rests', () => {
  const script = `
    import * as THREE from 'three';
    import { HumanShell } from './src/game/humanShell.js';
    import { RacketRig, gripPoseForRacket } from './src/racket/racketRig.js';
    import { MissTracker } from './src/game/easyHit.js';
    import { XRInput } from './src/player/xrInput.js';
    import { FAR } from './src/core/constants.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const per = (f) => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) f(); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    const best = (f) => { for (let k = 0; k < 3; k++) per(f); let m = Infinity; for (let k = 0; k < 4; k++) { gc(); const x = per(f); if (x >= 0 && x < m) m = x; } return m; };
    const racket = new RacketRig({ filter: true });
    const still = { valid: true, headSpeed: 0, bodyHeadVelocity: (out) => out.set(0, 0, 0) }; // (RacketRig.update itself: unchanged by round 5b)
    const game = { time: 0, spawnRequest: null, playerBounds: { minX: -60, maxX: 60, minZ: -60, maxZ: 60 }, rigJumped() {}, spawnDone() {}, wantComfort() {}, assist: 'easy', difficulty: 'club', nearIsHuman: true, state: 'live', lastHitBy: FAR, ballHeld: null, toss: { holding: false }, comfort: { ready: true, x: 0, z: 0, version: 0, at: 0 }, ball: { active: true, state: { position: new THREE.Vector3(0, 1, -30), velocity: new THREE.Vector3(0, 0, 9) } }, racket: still, stats: { humanHits: 0 } };
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
    const mk = () => ({ tracked: true, grip: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), emulated: false }, aim: { valid: false }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, thumb: false });
    const xr = { head: { position: new THREE.Vector3(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { right: mk(), left: mk() } };
    const g0 = gripPoseForRacket(new THREE.Matrix4().makeTranslation(0.35, 1.0, -0.35), 'right');
    xr.hands.right.grip.position.copy(g0.position); xr.hands.right.grip.quaternion.copy(g0.quaternion);
    let n = 0, moving = 0;
    // a new 4 m carry every 4 s (planned once a ball: that frame allocates, ~2 KB; the frames in between are the measure)
    const f1 = () => {
      game.time += 1 / 72;
      if (n++ % 288 === 0) { const h = shell.headWorld(); game.comfort.x = h.x + 4; game.comfort.z = h.z; game.comfort.at = game.time + 3; game.comfort.version++; }
      shell.update(1 / 72, xr, game);
      if (shell.autoMoving) moving++;
    };
    const glide = best(f1);
    const miss = new MissTracker(); miss.begin();
    const v = new THREE.Vector3(1, 0, -3), r = new THREE.Vector3(0.4, 1, 12), ball = new THREE.Vector3(0, 1, 5), head = new THREE.Vector3(0, 1.6, 12.3);
    let q = 0;
    const f2 = () => { q++; ball.z = 5 + (q % 300) * 0.03; miss.frame(q / 72, v, r, ball, head, 1, 1); racket.bodyHeadVelocity(v); v.set(1, 0, -3); };
    const tracker = best(f2);
    const input = new XRInput();
    const btn = () => ({ pressed: false, value: 0, touched: false });
    const L = { handedness: 'left', targetRayMode: 'tracked-pointer', profiles: [], gamepad: { axes: [0, 0, 0.1, 0.14], buttons: [btn(), btn(), btn(), btn(), btn(), btn(), btn()] }, gripSpace: {}, targetRaySpace: {} };
    const pose = { transform: { position: { x: 0, y: 1, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, emulatedPosition: false };
    const fr = { session: { inputSources: [L] }, getPose: () => pose, getViewerPose: () => pose };
    let k = 0;
    const f3 = () => { k++; L.gamepad.buttons[0].value = 0.3 + 0.005 * Math.sin(k * 0.1); input.update(fr, {}, 1 / 72); };
    const pad = best(f3);
    console.log(JSON.stringify({ glide, tracker, pad, moving }));`;
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.moving > 1000, 'the glide ran');
  assert.ok(r.glide < 16, `Auto-move's glide: ${r.glide} B a frame (a plan every 4 s included)`);
  assert.ok(r.tracker < 1, `the miss tracker and the body velocity: ${r.tracker} B a frame`);
  // (XRInput.update was 56 B a frame in this harness before round 5b too, measured on that tree: the
  // pose copies' set() calls; the rests and the stick's dead zone add nothing: their doubles go through a typed array)
  assert.ok(r.pad < 57, `XRInput with its rests and the stick's dead zone: ${r.pad} B a frame (56 before)`);
});
