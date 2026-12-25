// Round 5, the Easy play style (src/game/assist.js ASSIST.easy,
// src/game/easyHit.js, docs/dev/reports/easy-mode.md), piece by piece:
//   - swing-to-hit: a ball in the zone round a swinging racket arm is hit at
//     the closest approach and taken from where it is, on the face leading
//     the swing; a swing ~150 ms early or late still connects (and an early
//     one in its follow-through); never without a swing, never a backswing;
//     nothing tunnels at 36 or 45 fps or through a clamped hitch (the plain
//     and assisted sweeps checked the same way)
//   - the aim: your swing's direction (where you look breaks a tie), inside
//     the lines, over the net, past the service line, pace from the swing;
//     a competent swing keeps its direction
//   - the serve: a trigger press, a ball that floats through a long window,
//     any swing into the right box, an unhit toss back to the hand, no fault
//   - Auto-move: carried to the comfortable spot, eased and capped; the stick
//     overrides; never mid-swing; your own steps add on top; back after your
//     shot; Assisted only when asked
//   - the "swing now" cue: early enough to swing on, no draw call, no garbage
//   - and the real-headset robustness fixes (controllers, tracking loss,
//     analog triggers, the warm-up, the floor, a recenter)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { spawnSync } from 'node:child_process';
import { installFakeDom } from './helpers/fakeDom.js';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';
import { ASSIST, ASSISTED_SWEEP, assistConfig, assistShot, idealContact } from '../src/game/assist.js';
import { EasyHit, FUTURE_T } from '../src/game/easyHit.js';
import { TennisGame, GAME, COMFORT } from '../src/game/game.js';
import { HumanShell, AUTO_MOVE, FLOOR_CHECK, SEATED_EYE } from '../src/game/humanShell.js';
import { RacketRig, gripPoseForRacket } from '../src/racket/racketRig.js';
import { sweepBall, sweepBallAssisted } from '../src/racket/racketPhysics.js';
import { sweepOptions } from '../src/game/assist.js';
import { HEAD_CENTER_Y, SWEET_SPOT_Y } from '../src/racket/racketSpec.js';
import { BallSim } from '../src/physics/ballSim.js';
import { flyFirstBounce } from '../src/physics/shotSolver.js';
import { serviceBox, isIn } from '../src/game/referee.js';
import { XRInput, REST_MAX, isController } from '../src/player/xrInput.js';
import { ControllerWatch, MISSING_SEC } from '../src/player/controllerWatch.js';
import { ServeToss } from '../src/player/serveToss.js';
import { Warmup, WARMUP, stepText } from '../src/ui/tutorial.js';
import { Presenter, CUE, EASY_TOSS_HINT, SNAP_S } from '../src/game/presenter.js';
import { NEAR, FAR, COURT, SURFACES, BALL, GRAVITY, kmh } from '../src/core/constants.js';
import { RobotHuman } from '../src/game/robotHuman.js';

installFakeDom();

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const C = ASSIST.easy.contact;
const ONE = V(1, 1, 1);
const UPV = V(0, 1, 0);

// ------------------------------------------------------------ a scripted swing
//
// A racket on a level arc about a pivot (the body), like a forehand: its head
// centre r m from the pivot, moving toward the net at `speed` m/s when it
// passes its contact point at time `at`. Exact twist (pointVelocity).
function arcRacket({ pivot = V(0.3, 1.0, 12.0), r = 1.0, speed = 8, at = 0, dir = 1 } = {}) {
  const w = (speed / r) * dir;
  const pose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), matrix: new THREE.Matrix4() });
  const rig = {
    valid: true,
    trims: { offsetMm: 0 },
    prevPose: pose(),
    pose: pose(),
    w,
    pivot,
    // head(phi) = pivot + r (cos phi, 0, -sin phi): at phi = 0 to the +x side, moving toward -z
    at(t, out) {
      const phi = w * (t - at);
      const Y = V(Math.cos(phi), 0, -Math.sin(phi)); // handle -> tip: radial
      const Z = V(-Math.sin(phi), 0, -Math.cos(phi)).multiplyScalar(dir); // the face: along the swing
      const X = new THREE.Vector3().crossVectors(Y, Z);
      out.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
      out.position.copy(pivot).addScaledVector(Y, r - HEAD_CENTER_Y);
      out.matrix.compose(out.position, out.quaternion, ONE);
      return out;
    },
    head(t) {
      const phi = w * (t - at);
      return pivot.clone().add(V(Math.cos(phi), 0, -Math.sin(phi)).multiplyScalar(r));
    },
    pointVelocity(p, out = new THREE.Vector3()) {
      return out.crossVectors(V(0, w, 0), new THREE.Vector3().subVectors(p, pivot));
    },
    get headSpeed() {
      return Math.abs(w) * r;
    },
  };
  return rig;
}

// A ball flying at constant velocity (no gravity: the geometry is the test).
function line(p0, v) {
  return { at: (t) => p0.clone().addScaledVector(v, t), v };
}

// Run EasyHit over frames of dt from t0 to t1 with the racket and ball;
// the racket only "swings" inside [swingFrom, swingTo] (outside it is held
// still). Returns the contact (with .t, the game time of the frame) or null.
function runSwing({ racket, ball, dt = 1 / 72, t0 = -0.6, t1 = 0.6, swingFrom = -0.4, swingTo = 0.4, head = V(0.3, 1.6, 12.3), look = V(0, 0, -1), C: CC = C, clamp = null }) {
  const easy = new EasyHit();
  easy.setZone(CC);
  const game = {
    time: 0,
    ballFutureBuffered(out) {
      out.copy(ball.at(FUTURE_T[0]));
      return out.y > 0.03;
    },
  };
  const tr = (t) => Math.min(swingTo, Math.max(swingFrom, t)); // the racket's own clock
  const acc = V(0, 0, 0);
  for (let t = t0; t < t1; t += dt) {
    const step = clamp ? Math.min(dt, clamp) : dt; // the game's step (GAME.maxDt): the ball moves this much
    racket.at(tr(t - dt), racket.prevPose);
    racket.at(tr(t), racket.pose);
    const moving = t - dt >= swingFrom && t <= swingTo;
    const rk = moving ? racket : { ...racket, pointVelocity: (p, out = new THREE.Vector3()) => out.set(0, 0, 0) };
    game.time = t;
    const st = { position: ball.at(t - step), velocity: ball.v.clone() };
    const c = easy.test(game, step, st, acc, rk, head, look, 1, 1, CC);
    if (c) return { ...c, t, easy };
    easy.record(t, ball.at(t));
  }
  return null;
}

// ------------------------------------------------------------ swing-to-hit

test('swing-to-hit: a swing passing 0.4 m from the ball hits it at the closest approach, from where it is, on the leading face', () => {
  // the ball comes at 12 m/s along z, 0.4 m beside where the head passes at t = 0
  for (const miss of [V(0, 0, 0), V(0.4, 0, 0), V(-0.4, 0, 0), V(0, 0.45, 0), V(0, -0.5, 0)]) {
    const racket = arcRacket({ speed: 8 });
    const contactAt = racket.head(0).add(miss);
    const ball = line(contactAt, V(0, 0, 12)); // there at t = 0, as the head passes
    const c = runSwing({ racket, ball });
    assert.ok(c, `a hit with the ball ${miss.toArray().join(', ')} off the head's path`);
    assert.ok(Math.abs(c.t) < 0.06, `at the closest approach (${c.t.toFixed(3)} s)`);
    // the ball is where it really was at that instant (nothing moved it)
    const real = ball.at(c.t - (1 / 72) + c.time);
    assert.ok(c.ballCenter.distanceTo(real) < 1e-6, 'taken from where it is');
    assert.equal(c.part, 'strings');
    assert.ok(Math.abs(c.pointLocal.y - SWEET_SPOT_Y) < 1e-9, 'a sweet-spot hit, never the frame');
    // the face leading the swing (the swing moves toward -z here)
    assert.ok(c.normalWorld.z < -0.5, 'the leading face');
    assert.ok(c.assist.snap <= C.snap + 1e-9, `the drawn ball eases ${c.assist.snap.toFixed(2)} m onto the strings`);
  }
});

test('swing-to-hit: never without a swing, never on the backswing, never out of reach', () => {
  const racket = arcRacket({ speed: 8 });
  const contactAt = racket.head(0);
  const ball = line(contactAt, V(0, 0, 12));
  // held still: not a swing (round 5b: a racket held out in the ball's path blocks it, easy5b.test.js;
  // the same racket hanging at your side, the ball passing 0.5 m from its strings, does nothing)
  const held = runSwing({ racket: arcRacket({ speed: 0.5 }), ball });
  assert.ok(held && held.assist.block, 'a racket held out where the ball comes: a block, not a swing');
  const hang = arcRacket({ speed: 0.5, pivot: V(0.3, 0.55, 12.6) }); // its head below your hip, level with you
  const past = line(hang.head(0).add(V(0.5, 0.1, 0)), V(0, 0, 12));
  assert.equal(runSwing({ racket: hang, ball: past }), null, 'a racket hanging at your side is not a swing (nor a block)');
  // the backswing: the same arc run backward (away from the net)
  const bs = runSwing({ racket: arcRacket({ speed: 8, dir: -1 }), ball, swingFrom: -0.12, swingTo: 0.12 });
  assert.ok(!bs || bs.assist.block, 'a backswing is not a swing (round 5b: the racket held still before it may block)');
  // a ball passing 1.6 m from the racket's path
  const far = line(contactAt.clone().add(V(1.6, 0.0, 0)), V(0, 0, 12));
  assert.equal(runSwing({ racket, ball: far }), null);
  // below the shin
  const low = line(contactAt.clone().setY(0.1), V(0, 0, 12));
  assert.equal(runSwing({ racket: arcRacket({ speed: 8, pivot: V(0.3, 0.3, 12.3) }), ball: low }), null);
});

test('swing-to-hit: 120 ms early or late still connects, an early swing in its follow-through; 450 ms early does not', () => {
  for (const [shift, should] of [
    [-0.12, true], // the swing came early: the ball arrives at the contact point 120 ms after the racket
    [0.12, true], // late
    [-0.2, true], // early, met in the follow-through (C.follow)
    [-0.45, false],
  ]) {
    const racket = arcRacket({ speed: 8, at: 0 });
    const contactAt = racket.head(0);
    // the ball reaches the swing's contact point at time -shift... it arrives `shift` after the racket
    const tb = -shift;
    const ball = line(contactAt.clone().addScaledVector(V(0, 0, 12), -tb), V(0, 0, 12)); // at the contact point at t = tb
    // the racket swings from -0.25 s to +0.25 s round its contact, then holds (its follow-through)
    const c = runSwing({ racket, ball, swingFrom: -0.25, swingTo: 0.25, t0: -0.9, t1: 0.9 });
    assert.equal(!!c, should, `swing ${shift > 0 ? 'late' : 'early'} by ${Math.abs(shift) * 1000} ms`);
    if (c && shift > 0) assert.ok(c.ballCenter.z - 12.3 <= C.late + 0.05, 'never further past your body than `late`');
  }
});

test('low frame rates: no tunnelling at 45 and 36 fps or through a clamped hitch, on every Play style', () => {
  // a 20 m/s swing through a 25 m/s ball (45 m/s closing: 1.25 m per frame at 36 fps)
  for (const fps of [72, 45, 36, 20]) {
    const dt = 1 / fps;
    const clamp = dt > GAME.maxDt ? GAME.maxDt : null; // the game steps a long frame as GAME.maxDt
    const racket = arcRacket({ speed: 20 });
    const ball = line(racket.head(0), V(0, 0, 25));
    const c = runSwing({ racket, ball, dt, clamp, t0: -0.6 + 0.37 * dt, t1: 0.5 });
    assert.ok(c, `Easy at ${fps} fps${clamp ? ' (clamped)' : ''}`);
    // the physical sweeps on the same motion (the strings centred on the ball's path)
    const r2 = arcRacket({ speed: 20 });
    let plain = null;
    let assisted = null;
    for (let t = -0.4 + 0.37 * dt; t < 0.4 && !(plain && assisted); t += dt) {
      const step = clamp || dt;
      r2.at(t - dt, r2.prevPose);
      r2.at(t, r2.pose);
      const st = { position: ball.at(t - step), velocity: ball.v.clone() };
      plain = plain || sweepBall(st, r2.prevPose, r2.pose, step, V(0, 0, 0));
      assisted = assisted || sweepBallAssisted(st, r2.prevPose, r2.pose, step, V(0, 0, 0), sweepOptions({ contact: ASSISTED_SWEEP }, {}) /* (closing pass: Assisted's sweep until then) */);
    }
    assert.ok(plain, `the plain sweep at ${fps} fps`);
    assert.ok(assisted, `the assisted sweep at ${fps} fps`);
  }
});

// ------------------------------------------------------------------- the aim

test('Easy aim: the swing decides the direction, where you look breaks a tie, always inside the lines and past the service line', () => {
  const cfg = assistConfig('easy');
  const from = V(0.5, 0.9, 12.2);
  const shot = (head, look = null, bunt = false) => assistShot(cfg, { from, velocity: V(0, 3, -10), spin: V(), head, clean: false, serve: null, look, bunt });
  // swinging toward the left side of the court lands left; to the right, right
  const left = shot(V(-3, 1, -8));
  const right = shot(V(3, 1, -8));
  assert.ok(left.target.x < -1 && right.target.x > 1, `left ${left.target.x.toFixed(1)}, right ${right.target.x.toFixed(1)}`);
  assert.equal(left.heading, 'racket');
  // an underarm lift (no horizontal direction): where you look decides
  const lookL = shot(V(0, 6, -0.3), V(-0.5, 0, -1).normalize());
  const lookR = shot(V(0, 6, -0.3), V(0.5, 0, -1).normalize());
  assert.ok(lookL.target.x < lookR.target.x - 1, `look left ${lookL.target.x.toFixed(1)} vs right ${lookR.target.x.toFixed(1)}`);
  // a touch without a swing: a soft ball to the middle
  const b = shot(V(0, 0, 0), null, true);
  assert.equal(b.shot, 'bunt');
  assert.ok(Math.abs(b.target.x) < 2.5);
  // >= 97 % in over random swings of any kind (pushes, swipes, chops, sideways, backward), from anywhere you can stand
  let n = 0;
  let inn = 0;
  let past = 0;
  let s = 7;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) + 0.5) / 4294967296;
  for (let i = 0; i < 600; i++) {
    const p = V((rnd() - 0.5) * 9, 0.3 + rnd() * 1.6, 2 + rnd() * 13);
    const hs = 0.5 + rnd() * 13;
    const head = V(rnd() - 0.5, rnd() - 0.4, rnd() - 0.7).normalize().multiplyScalar(hs);
    const out = assistShot(cfg, { from: p, velocity: V(0, 2, -8), spin: V(), head, clean: false, serve: null, look: V(rnd() - 0.5, 0, -1).normalize(), bunt: hs < 1 });
    const fl = flyFirstBounce(p, out.velocity, out.spin, {});
    n++;
    if (fl.landed && fl.netClearance > 0 && isIn(V(fl.x, 0, fl.z), { side: FAR })) {
      inn++;
      if (-fl.z >= COURT.serviceLine) past++;
    }
  }
  assert.ok(inn / n >= 0.97, `${((100 * inn) / n).toFixed(1)} % in`);
  assert.ok(past / n >= 0.95, `${((100 * past) / n).toFixed(1)} % past the service line`);
  // pace follows the swing, a push still lands deep
  const push = shot(V(0, 0.5, -2.2));
  const swipe = shot(V(0, 3, -12));
  assert.ok(swipe.speed > push.speed + 6, `push ${kmh(push.speed).toFixed(0)} km/h, swipe ${kmh(swipe.speed).toFixed(0)} km/h`);
  const fp = flyFirstBounce(from, push.velocity, push.spin, {});
  assert.ok(fp.landed && fp.netClearance > 0.5 && -fp.z > COURT.serviceLine, `a push lands at z ${fp.z.toFixed(1)} over the net by ${fp.netClearance.toFixed(2)} m`);
});

// ----------------------------------------------------------------- the serve

function easyGame(opts = {}) {
  return new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', difficulty: 'rookie', firstServer: NEAR, mode: 'match', ...opts });
}

// A standing person: head, a racket held at the side, the off hand in front.
function standingInput(game, { trigger = 0, racketAt = null } = {}) {
  const h = game.headWorld.clone();
  const racket = racketAt || new THREE.Matrix4().compose(V(h.x + 0.35, 0.6, h.z), new THREE.Quaternion(), ONE);
  return {
    head: { position: h, quaternion: new THREE.Quaternion() },
    racketGrip: gripPoseForRacket(racket, 'right'),
    offGrip: { position: V(h.x - 0.24, h.y - 0.62, h.z - 0.32), quaternion: new THREE.Quaternion() },
    off: { trigger, squeeze: 0 },
    canAct: true,
  };
}

test('Easy serve: a trigger press tosses, the ball floats down through a long window, unhit it comes back with no fault', () => {
  const game = easyGame();
  game.spawnRequest && game.spawnDone();
  game.headWorld.set(1.0, 1.7, GAME.serveHeadZ);
  let tossed = null;
  // a press (no release needed)
  for (let i = 0; i < 10 && !tossed; i++) {
    game.step(1 / 72, standingInput(game, { trigger: i < 2 ? 0 : 1 }));
    tossed = game.events.find((e) => e.type === 'toss' && e.by === NEAR);
  }
  assert.ok(tossed && tossed.hang, 'the press tossed (the hanging toss)');
  const contactY = game._hang.contactY;
  // it rises, then floats: time within +-0.35 m of the contact height
  let inBand = 0;
  let retry = null;
  for (let i = 0; i < 72 * 9 && !retry; i++) {
    game.events.length = 0;
    game.step(1 / 72, standingInput(game));
    const y = game.ball.state.position.y;
    if (game.state === 'toss' && Math.abs(y - contactY) <= 0.35) inBand += 1 / 72;
    retry = game.events.find((e) => e.type === 'tossRetry');
  }
  assert.ok(inBand >= 1.2, `${inBand.toFixed(2)} s within 35 cm of the contact height (>= 1.2 s)`);
  assert.ok(retry, 'nobody hit it: back to the hand');
  assert.equal(game.state, 'ready');
  assert.equal(game.serveNumber, 1, 'no fault');
  assert.equal(game.stats.faults, 0);
});

test('Easy serve: any swing that meets the floating ball serves into the right box (overhead, sidearm, underarm, a push), both sides', () => {
  let served = 0;
  let inBox = 0;
  for (const side of ['deuce', 'ad']) {
    for (const [shape, height, speed] of [
      ['overhead', 2.05, 9], // (round 5b: the float stays in view, 0.2-0.45 m above the eyes)
      ['sidearm', 1.45, 6],
      ['underarm', 1.0, 4],
      ['push', 1.25, 2.4],
    ]) {
      const game = easyGame({ seed: side === 'deuce' ? 3 : 4 });
      game.serveSide = side;
      game._updateServeBounds();
      game.spawnDone();
      const sx = side === 'ad' ? -1 : 1;
      game.headWorld.set(sx * 1.0, 1.7, GAME.serveHeadZ);
      // toss
      for (let i = 0; i < 6; i++) game.step(1 / 72, standingInput(game, { trigger: i < 2 ? 0 : 1 }));
      assert.equal(game.state, 'toss', `${shape}: tossed`);
      // when the ball comes down through that height, swing an arc through it
      const tHit = game.tossTimeTo(height);
      assert.ok(tHit > 0, `${shape}: it comes down through ${height} m`);
      const st = { position: V(), velocity: V(), spin: V() };
      game.tossAfter(tHit, st);
      const t0 = game.time;
      // the swing: an arc about a pivot beside the ball, the head toward the net at `speed`
      const pivot = st.position.clone().add(V(-1.0, 0, 0.15));
      const racket = arcRacket({ pivot, r: 1.0, speed, at: t0 + tHit });
      let hit = null;
      for (let i = 0; i < 72 * 4 && !hit; i++) {
        game.events.length = 0;
        const m = racket.at(Math.min(t0 + tHit + 0.3, Math.max(t0 + tHit - 0.3, game.time + 1 / 72)), { position: V(), quaternion: new THREE.Quaternion(), matrix: new THREE.Matrix4() }).matrix;
        game.step(1 / 72, standingInput(game, { racketAt: m }));
        hit = game.events.find((e) => e.type === 'hit' && e.human && e.serve);
      }
      assert.ok(hit, `${side} ${shape}: the swing met it`);
      served++;
      // where does it land?
      const sim = new BallSim({ surface: SURFACES.hard });
      sim.launch(game.ball.state.position, game.ball.state.velocity, game.ball.state.spin);
      const ev = [];
      let b = null;
      for (let i = 0; i < 2000 && sim.active && !b; i++) {
        ev.length = 0;
        sim.step(1 / 240, ev);
        b = ev.find((e) => e.type === 'bounce');
      }
      if (b && isIn(b.position, { service: { server: NEAR, serveSide: side } })) inBox++;
    }
  }
  assert.equal(inBox, served, `${inBox} of ${served} serves in the right box`);
});

// ---------------------------------------------------------------- Auto-move

function xrFrameFor(game, stick = { x: 0, y: 0 }, hand = 'right') {
  const mk = (p) => ({ tracked: true, grip: { position: p, quaternion: new THREE.Quaternion(), emulated: false }, aim: { valid: false }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, thumb: false });
  const xr = { head: { position: V(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { right: mk(V(0.3, 1.0, -0.2)), left: mk(V(-0.3, 1.0, -0.3)) } };
  xr.hands.left.stick = stick; // the left stick moves you, whichever hand holds the racket (settings turnStick)
  return xr;
}

test('Auto-move: after the opponent hits you are carried (eased, capped) to where its ball passes ~0.55 m to your racket side; the stick overrides; your steps add on', () => {
  for (const hand of ['right', 'left']) {
    const run = ({ assist = 'easy', autoMove = 'auto', stickAt = -1, stepAt = -1, away = 1.4 } = {}) => {
      const game = new TennisGame({ seed: 5, nearPlayer: 'human', assist, difficulty: 'rookie', mode: 'rally', hand });
      const shell = new HumanShell(new THREE.Group(), { settings: { hand, autoMove } });
      let maxV = 0;
      let moved = 0;
      let carried = 0;
      let fed = false;
      let comfort = null;
      let swungAt = -1;
      let fedAt = -1;
      let startX = NaN;
      let rigX0 = NaN;
      for (let i = 0; i < 72 * 12; i++) {
        const k = fedAt >= 0 ? i - fedAt : -1; // frames since the feed
        if (k === 1) {
          shell.rig.position.x -= away * (hand === 'left' ? -1 : 1); // (off to one side of where the feed went: a carry is needed)
          startX = shell.headWorld(V()).x;
          rigX0 = shell.rig.position.x;
        }
        const stick = stickAt >= 0 && k >= stickAt && k < stickAt + 5 ? { x: 0.6, y: 0 } : { x: 0, y: 0 };
        const xr = xrFrameFor(game, stick, hand);
        if (stepAt >= 0 && k >= stepAt) xr.head.position.x = 0.4; // a physical step in your room
        const before = shell.headWorld(V()).clone();
        const inp = shell.update(1 / 72, xr, game);
        game.step(1 / 72, inp);
        const after = shell.headWorld(V());
        if (!fed && game.events.some((e) => e.type === 'hit' && e.by === FAR && !e.dead)) {
          fed = true;
          fedAt = i;
        }
        game.events.length = 0;
        if (shell.autoMoving) {
          carried += before.distanceTo(after);
          maxV = Math.max(maxV, shell.loco.speed);
        }
        if (game.comfort.ready) comfort = { ...game.comfort };
        moved = after.clone();
        if (fed && game.comfort.ready && game.time >= game.comfort.at - 0.05) {
          swungAt = i;
          break;
        }
      }
      return { game, shell, maxV, carried, comfort, head: moved, swungAt, startX, rigDX: shell.rig.position.x - rigX0 };
    };
    const r = run();
    assert.ok(r.comfort, `${hand}: a comfortable spot for the feed`);
    const side = hand === 'left' ? -1 : 1;
    // at the moment the ball gets there: it passes ~0.55 m to your racket side, in front, knee to chest
    // (round 5b: the carry stops AUTO_MOVE.slack short of the spot; the zone forgives that)
    const left = Math.hypot(r.head.x - r.comfort.x, r.head.z - r.comfort.z);
    assert.ok(left < AUTO_MOVE.slack + 0.1, `${hand}: there (${r.head.x.toFixed(2)}, ${r.head.z.toFixed(2)} vs ${r.comfort.x.toFixed(2)}, ${r.comfort.z.toFixed(2)}: ${left.toFixed(2)} m)`);
    assert.ok(Math.abs((r.comfort.ballX - r.comfort.x) * side - COMFORT.side) < 1e-9 && r.comfort.ballZ < r.comfort.z, 'the ball to your racket side, in front');
    assert.ok(r.comfort.ballY >= COMFORT.minY && r.comfort.ballY <= COMFORT.maxY, `knee to chest: ${r.comfort.ballY.toFixed(2)} m`);
    assert.ok(r.maxV <= AUTO_MOVE.speed + 1e-6, `at most ${AUTO_MOVE.speed} m/s against the Beginner (${r.maxV.toFixed(2)})`);
    // the stick takes over at once, and the carry is dropped for that ball
    const s = run({ stickAt: 6 });
    assert.ok(!s.shell._auto.on && s.shell._auto.cancelled === s.shell._auto.version, 'the stick took over: this ball is yours');
    assert.ok(s.carried < r.carried || r.carried < 0.02, `carried ${s.carried.toFixed(2)} m (without the stick ${r.carried.toFixed(2)} m)`);
    // a step in your room adds on top (the carry is a displacement, not a spot)
    const st = run({ stepAt: 25 }); // (after the carry was planned: a step before it is part of where you are)
    // (and already near the spot: no carry at all, the ball comes within reach)
    assert.equal(run({ away: 0 }).carried, 0, 'within reach: not carried');
    // (where you ended = where you were + what the rig carried you + your own step: it is not undone)
    const own = st.head.x - st.startX - st.rigDX;
    assert.ok(Math.abs(own - 0.4) < 0.02 && st.rigDX * (hand === 'left' ? -1 : 1) > 0.5, `${hand}: your step stays yours (${own.toFixed(2)} m of your own on top of ${st.rigDX.toFixed(2)} carried)`);
    // Assisted: (closing pass) at your setting, as Easy; Simulation never
    assert.ok(run({ assist: 'full' }).carried > 0.5 * r.carried, 'Assisted keeps Auto-move at your setting');
    const full = run({ assist: 'full', autoMove: 'on' });
    assert.ok(r.carried > 0.02 && full.carried > 0.5 * r.carried, `Assisted with Auto-move asked for (${full.carried.toFixed(2)} vs ${r.carried.toFixed(2)} m)`);
    assert.equal(run({ autoMove: 'off' }).carried, 0);
    assert.equal(run({ assist: 'off', autoMove: 'on' }).carried, 0);
  }
});

// (round 5b: 'Auto-move: never moves you while your racket is mid-swing' became the
// body-relative, forward-only, smooth stop: test/easy5b.test.js, finding 3)

// ------------------------------------------------------------- the cue

function fakeWorld() {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: 4, height: 2 };
  return { scoreboard, update() {}, addBounceMark() {}, cheer() {}, lookAt() {}, showLandingRing() {}, hideLandingRing() {} };
}

test('the "swing now" cue: green CUE.lead s before the ball reaches your hitting spot (a swing started then meets it); warm before; the floating toss green; no draw call', () => {
  const scene = new THREE.Scene();
  const presenter = new Presenter({ scene, world: fakeWorld(), audio: null, settings: { assist: 'easy' } });
  const game = new TennisGame({ seed: 2, nearPlayer: 'human', assist: 'easy', mode: 'rally' });
  presenter.setGame(game);
  game.state = 'live';
  game.lastHitBy = FAR;
  game.ballHeld = null;
  game.ballInPlay = true;
  game.headWorld.set(0, 1.6, 12.3);
  const spot = V(0.55, 1.0, 12.3 - CUE.ahead);
  const cam = new THREE.PerspectiveCamera();
  const at = (tc) => {
    game.ball.launch(spot.clone().add(V(0, 0, -10 * tc)), V(0, 0, 10), V());
    presenter._swingCue(1 / 72, game, game.ball.state.position);
    for (let i = 0; i < 6; i++) presenter._swingCue(1 / 72, game, game.ball.state.position);
    return { now: presenter.cueNow, warm: presenter.zoneGlow };
  };
  assert.equal(at(1.2).now, 0, 'nothing far out');
  assert.ok(at(CUE.lead + 0.15).warm > 0.2 && at(CUE.lead + 0.15).now === 0, 'warming');
  assert.equal(at(CUE.lead - 0.05).now, 1, 'green inside the lead');
  // a swing started on the green (a reaction of ~0.2 s, a forward swing of 0.15-0.4 s) meets the ball inside Easy's window
  for (const swingTime of [0.15, 0.25, 0.4]) {
    const off = CUE.lead - 0.2 - swingTime; // > 0: early
    assert.ok(off <= C.window + C.follow + 1e-9 && off >= -C.window - 1e-9, `a ${swingTime} s swing started on the cue is ${(off * 1000).toFixed(0)} ms off`);
  }
  // the floating toss
  game.state = 'toss';
  game.server = NEAR;
  game._hang.phase = 'float';
  presenter._swingCue(1 / 72, game, game.ball.state.position);
  assert.equal(presenter.cueNow, 1);
  // material uniforms only: the ball keeps its one draw (no new object in the scene)
  const objects = [];
  scene.traverse((o) => objects.push(o));
  const n = objects.length;
  presenter._swingCue(1 / 72, game, game.ball.state.position);
  let m = 0;
  scene.traverse(() => m++);
  assert.equal(m, n);
  void cam;
});

test('the hit eases the drawn ball from your strings onto its path; two unhit floating tosses show one line on what to do', () => {
  const scene = new THREE.Scene();
  const presenter = new Presenter({ scene, world: fakeWorld(), audio: null, settings: { assist: 'easy' } });
  const game = new TennisGame({ seed: 2, nearPlayer: 'human', assist: 'easy', mode: 'match', firstServer: NEAR });
  presenter.setGame(game);
  presenter.vr = true;
  presenter._events(game); // (the new game's own events)
  const shown = [];
  presenter.callout.show = (text) => shown.push(text);
  game.events.push({ type: 'tossRetry', by: NEAR });
  presenter._events(game);
  assert.equal(shown.length, 0);
  game.events.push({ type: 'tossRetry', by: NEAR });
  presenter._events(game);
  assert.deepEqual(shown, [EASY_TOSS_HINT]);
  assert.ok(!EASY_TOSS_HINT.includes('\n') && EASY_TOSS_HINT.length < 80, 'one line');
  game.events.push({ type: 'tossRetry', by: NEAR });
  presenter._events(game);
  assert.equal(shown.length, 1, 'once');
  // the snap (the game's ball where the hit left it: since the round 7 review the hit frame draws it
  // at the strings, e.position + e.snap, and eases from there to the ball's own place)
  game.ball.state.position.set(0, 1, 11);
  game.events.push({ type: 'hit', by: NEAR, human: true, serve: false, dead: false, position: V(0, 1, 11), speed: 20, topspin: 0, snap: V(0.3, 0, -0.2) });
  presenter._events(game);
  assert.equal(presenter._snapT, 0, 'from the contact on');
  assert.equal(presenter._snapDur, SNAP_S, 'a short snap: the base ease');
});

// ---------------------------------------------------- real-headset robustness

const src = (handedness, extra = {}) => ({ handedness, targetRayMode: 'tracked-pointer', profiles: ['meta-quest-touch-plus', 'oculus-touch-v3', 'generic-trigger-squeeze-thumbstick'], gamepad: { axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, value: 0 })) }, gripSpace: {}, targetRaySpace: {}, ...extra });
const frame = (sources, emulated = false) => {
  const pose = { transform: { position: { x: 0, y: 1, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, emulatedPosition: emulated };
  return { session: { inputSources: sources }, getPose: (space) => (space && space.lost ? null : pose), getViewerPose: () => pose };
};

test('robustness: a controller whose pose is lost (or dead-reckoned) never pauses; only a source gone for MISSING_SEC; hidden time does not count; hands next to controllers do not win', () => {
  const input = new XRInput();
  const watch = new ControllerWatch();
  const L = src('left');
  const R = src('right', { gripSpace: { lost: true }, targetRaySpace: { lost: true } }); // behind your back in the trophy position
  for (let i = 0; i < 72 * 5; i++) {
    input.update(frame([L, R], true), {});
    watch.update(1 / 72, input, 'right');
  }
  assert.equal(input.hands.right.tracked, false);
  assert.equal(watch.problem, '', 'tracking loss is not a missing controller');
  // the source gone for less than MISSING_SEC: nothing
  for (let i = 0; i < Math.floor((MISSING_SEC * 72) / 2); i++) {
    input.update(frame([L]), {});
    watch.update(1 / 72, input, 'right');
  }
  assert.equal(watch.problem, '');
  // the system menu up (hidden): that time does not count
  for (let i = 0; i < 72 * 4; i++) {
    input.update(frame([]), {});
    watch.update(1 / 72, input, 'right', true);
  }
  assert.equal(watch.problem, '');
  // really gone
  for (let i = 0; i < Math.ceil(MISSING_SEC * 72) + 2; i++) {
    input.update(frame([L]), {});
    watch.update(1 / 72, input, 'right');
  }
  assert.equal(watch.problem, 'racket');
  // Quest multimodal: a hand listed first, with a gamepad and the same handedness: the controller wins
  const hand = src('right', { hand: {}, profiles: ['generic-hand-select'] });
  const handNoFeature = src('right', { profiles: ['generic-hand'] }); // a hand pointer with a gamepad but no `hand`
  assert.equal(isController(hand), false);
  assert.equal(isController(handNoFeature), false);
  assert.equal(isController(src('right')), true);
  const input2 = new XRInput();
  const ctl = src('right');
  ctl.gamepad.buttons[0].value = 0.9;
  input2.update(frame([handNoFeature, L, ctl]), {});
  assert.equal(input2.hands.right.source, ctl, 'the controller, not the hand');
  assert.equal(input2.handSources, 1);
});

test('robustness: an analog trigger that rests at 0.4 still counts as let go (the serve toss, the menu)', () => {
  const input = new XRInput();
  const L = src('left');
  const R = src('right');
  const set = (v) => (L.gamepad.buttons[0].value = v);
  set(0.4); // a worn trigger resting at 0.4
  for (let i = 0; i < 10; i++) input.update(frame([L, R]), {});
  const h = input.hands.left;
  assert.ok(h.rest.trigger <= REST_MAX && h.trigger === 0, `rest ${h.rest.trigger}, reads ${h.trigger}`);
  assert.equal(h.buttons.trigger, false);
  set(1);
  input.update(frame([L, R]), {});
  assert.ok(h.pressed.trigger && h.trigger === 1);
  set(0.42);
  input.update(frame([L, R]), {});
  assert.ok(h.released.trigger, 'let go at its resting value');
  // the toss: the ball arrives while it rests at 0.4: a press then tosses (Easy) / a release tosses (Assisted)
  for (const easy of [true, false]) {
    const toss = new ServeToss({ hand: 'left' });
    toss.arm();
    const pose = { position: V(-0.3, 1.1, 12), quaternion: new THREE.Quaternion() };
    const opts = easy ? { hang: ASSIST.easy.hang, press: true, headWorld: V(0, 1.7, 12.3), forwardDir: V(0, 0, -1), racketSide: 1 } : { ideal: true, headWorld: V(0, 1.7, 12.3), forwardDir: V(0, 0, -1), racketSide: 1 };
    let ev = null;
    const seq = [0.4, 0.4, 0.4, 1, 1, 0.41, 0.41];
    for (const raw of seq) {
      set(raw);
      input.update(frame([L, R]), {});
      ev = ev || toss.update(1 / 72, pose, { trigger: h.trigger, squeeze: h.squeeze }, opts);
    }
    assert.ok(ev, `${easy ? 'Easy' : 'Assisted'}: tossed`);
  }
  // either button on the ball hand tosses (the grip on its release)
  const t2 = new ServeToss({ hand: 'left' });
  t2.arm();
  let ev2 = null;
  for (const g of [0, 0, 1, 1, 0]) ev2 = ev2 || t2.update(1 / 72, { position: V(-0.3, 1.1, 12), quaternion: new THREE.Quaternion() }, { trigger: 0, squeeze: g }, { hang: ASSIST.easy.hang, press: true, headWorld: V(0, 1.7, 12.3), forwardDir: V(0, 0, -1), racketSide: 1 });
  assert.ok(ev2 && ev2.hang, 'the grip tosses too');
});

test('robustness: tracking returning (or switching to dead reckoning) never reads as a swing; a recenter restarts the racket', () => {
  const rig = new RacketRig({ filter: false });
  const m = new THREE.Matrix4().compose(V(0.3, 1, 12), new THREE.Quaternion(), ONE);
  for (let i = 0; i < 5; i++) rig.update(gripPoseForRacket(m, 'right'), 1 / 72);
  // dead reckoning drifted 25 cm; the cameras find it again: the pose jumps back
  rig.update(gripPoseForRacket(m.clone().setPosition(0.55, 1, 12), 'right'), 1 / 72, true);
  assert.ok(rig.headSpeed < 1e-9, `the switch to dead reckoning is not a swing (${rig.headSpeed.toFixed(2)} m/s)`);
  rig.update(gripPoseForRacket(m, 'right'), 1 / 72, false);
  assert.ok(rig.headSpeed < 1e-9, `nor the switch back (${rig.headSpeed.toFixed(2)} m/s)`);
  assert.ok(rig.jumps >= 2);
  // a jump faster than any swing (60 m/s) inside one tracked frame: not a swing either
  rig.update(gripPoseForRacket(m.clone().setPosition(1.5, 1, 12), 'right'), 1 / 72);
  assert.ok(rig.headSpeed < 1e-9);
  // the headset's recenter (main.js onReferenceReset -> game.rigJumped)
  const game = easyGame();
  game.racket.update(gripPoseForRacket(m, 'right'), 1 / 72);
  game.racket.update(gripPoseForRacket(m.clone().setPosition(0.4, 1, 12), 'right'), 1 / 72);
  assert.ok(game.racket.headSpeed > 1);
  game.rigJumped();
  game.racket.update(gripPoseForRacket(m.clone().setPosition(3, 1, 9), 'right'), 1 / 72);
  assert.ok(game.racket.headSpeed < 1e-9, 'no swing across the recenter');
});

test('robustness: the warm-up can never trap you (every step passes or moves on), and Easy says what to do', () => {
  const calls = [];
  const w = new Warmup({ actions: { setMode: (m) => calls.push(m), feedSide() {}, cheer() {}, finish: (r) => calls.push(`finish:${r}`) } });
  w.start({ hand: 'right', assist: 'easy', lesson: 'classic' }); // (the classic lesson's Easy words; the Easy lesson: test/warmup.test.js)
  const game = { state: 'ready', server: NEAR, paused: false, ballHeld: NEAR, ballInPlay: false, ball: { state: { velocity: V() } } };
  const f = { game, head: { position: V(0, 1.7, 12), quaternion: new THREE.Quaternion() }, rigYaw: 0, spawning: false, trigger: false, camera: null };
  let held = 0;
  let maxHeld = 0;
  let was = '';
  const step = (sec, events = []) => {
    for (let t = 0; t < sec; t += 1 / 10) {
      w.observe(events);
      events = [];
      w.update(1 / 10, f);
      if (w.step !== was) (was = w.step), (held = 0); // per step
      held = w.holding ? held + 0.1 : 0;
      maxHeld = Math.max(maxHeld, held);
      if (!w.active) return;
    }
  };
  // nobody presses anything: welcome, move and turn move on by themselves
  step(WARMUP.idle.welcome + 1);
  assert.equal(w.step, 'move');
  step(WARMUP.idle.move + 3);
  assert.equal(w.step, 'turn');
  step(WARMUP.idle.turn + 3);
  assert.equal(w.step, 'serve');
  // a serve that never comes off: after passAfter tries it lets you go on
  for (let i = 0; i < WARMUP.passAfter; i++) step(0.2, [{ type: 'tossRetry', by: NEAR }]);
  assert.equal(w.phase, 'success');
  assert.equal(w.passReason, 'tries');
  step(WARMUP.successS + 1);
  assert.equal(w.step, 'forehand');
  for (let i = 0; i < WARMUP.passAfter; i++) step(0.2, [{ type: 'feed' }, { type: 'decision' }]);
  step(WARMUP.successS + 1);
  assert.equal(w.step, 'backhand');
  for (let i = 0; i < WARMUP.passAfter; i++) step(0.2, [{ type: 'feed' }, { type: 'decision' }]);
  step(WARMUP.successS + 1);
  assert.equal(w.step, 'done');
  step(WARMUP.idle.done + 1);
  assert.equal(w.active, false);
  assert.ok(calls.includes('finish:done'));
  assert.ok(maxHeld <= Math.max(WARMUP.idle.welcome, WARMUP.idle.done, WARMUP.idle.move, WARMUP.idle.turn) + WARMUP.successS + 1, `a step held the game at most ${maxHeld.toFixed(1)} s`);
  // Easy's words
  assert.match(stepText('serve', { hand: 'right', assist: 'easy' }).body, /Pull its trigger.*floats down/); // (round 9: 'pull', the trigger's verb everywhere)
  assert.match(stepText('forehand', { hand: 'right', assist: 'easy' }).body, /moves you to it.*lights up \(green\)/); // (round 8: the cue's words)
});

test('robustness: a standing player whose floor looks wrong is set to a standard eye height at the spawn', () => {
  for (const [eye, lifted] of [
    [0.7, true], // the floor far too high (or sitting on the floor)
    [1.05, true], // sitting on a chair without choosing Seated
    [1.7, false],
    [2.5, true], // the floor far too low
  ]) {
    const game = { spawnRequest: { position: V(1, 1.7, 12.5), yaw: 0 }, playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 }, rigJumped() {}, spawnDone() { this.spawnRequest = null; }, assist: 'easy', nearIsHuman: true, state: 'ready', ballHeld: null, toss: { holding: false } };
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
    const xr = xrFrameFor(game);
    xr.head.position.y = eye;
    shell.update(1 / 72, xr, game);
    const y = shell.headWorld(V()).y;
    if (lifted) assert.ok(Math.abs(y - SEATED_EYE) < 1e-9 && shell.floorAdjusted !== 0, `eyes at ${eye}: set to ${y.toFixed(2)}`);
    else assert.ok(Math.abs(y - eye) < 1e-9 && shell.floorAdjusted === 0, `eyes at ${eye}: left alone`);
  }
  assert.ok(FLOOR_CHECK.min < 1.2 && FLOOR_CHECK.max > 2.1);
});

// ------------------------------------------------------- a competent player

test('Easy keeps a competent swing its own: the robot plays a match with its direction and its pace', () => {
  const game = new TennisGame({ seed: 21, nearPlayer: 'human', assist: 'easy', difficulty: 'club', sets: 3 });
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
  const robot = new RobotHuman({ seed: 9 });
  const errs = [];
  const pace = [];
  for (let i = 0; i < 72 * 240; i++) {
    const xr = robot.update(1 / 72, game, shell);
    const inp = shell.update(1 / 72, xr, game);
    const from = game.events.length;
    game.step(1 / 72, inp);
    robot.observe(game.events, from);
    for (let k = from; k < game.events.length; k++) {
      const e = game.events[k];
      if (e.type === 'hit' && e.human && !e.serve && !e.dead) {
        const shot = robot.shots[robot.shots.length - 1];
        if (shot && shot.target) {
          const want = Math.atan2(shot.target.x - e.position.x, -(shot.target.z - e.position.z));
          const got = Math.atan2(e.velocity.x, -e.velocity.z);
          errs.push((Math.abs(((got - want + Math.PI) % (2 * Math.PI)) - Math.PI) * 180) / Math.PI);
          pace.push([e.racketSpeed, e.speed]);
        }
      }
    }
    game.events.length = 0;
    if (game.state === 'matchOver') game.restart();
  }
  errs.sort((a, b) => a - b);
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  assert.ok(errs.length > 40, `${errs.length} groundstrokes`);
  assert.ok(mean <= 10 && errs[Math.floor(0.9 * errs.length)] <= 10, `heading error mean ${mean.toFixed(1)} deg, p90 ${errs[Math.floor(0.9 * errs.length)].toFixed(1)} deg`);
  // pace follows the swing (the slower half of its swings make the slower balls)
  pace.sort((a, b) => a[0] - b[0]);
  const half = Math.floor(pace.length / 2);
  const slow = pace.slice(0, half).reduce((a, p) => a + p[1], 0) / half;
  const fast = pace.slice(half).reduce((a, p) => a + p[1], 0) / (pace.length - half);
  assert.ok(fast >= slow, `slower swings ${kmh(slow).toFixed(0)} km/h, faster ${kmh(fast).toFixed(0)} km/h`);
});

// ---------------------------------------------------------------- garbage

test('Easy allocates nothing per frame: the zone test with the ball near and swinging (no contact), Auto-move, the swing-now cue', () => {
  const script = `
    import * as THREE from 'three';
    import { EasyHit } from './src/game/easyHit.js';
    import { ASSIST } from './src/game/assist.js';
    import { HumanShell } from './src/game/humanShell.js';
    import { FAR } from './src/core/constants.js';
    import { HEAD_CENTER_Y } from './src/racket/racketSpec.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const C = ASSIST.easy.contact;
    const easy = new EasyHit(); easy.setZone(C);
    const pose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), matrix: new THREE.Matrix4() });
    const rk = { valid: true, trims: { offsetMm: 0 }, prevPose: pose(), pose: pose(), w: new THREE.Vector3(0, 8, 0), c: new THREE.Vector3(0.3, 1, 12.3), _t: new THREE.Vector3(),
      pointVelocity(p, out) { return out.crossVectors(this.w, this._t.subVectors(p, this.c)); } };
    rk.prevPose.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.1); rk.prevPose.position.set(0.8, 1, 12.3); rk.prevPose.matrix.compose(rk.prevPose.position, rk.prevPose.quaternion, new THREE.Vector3(1, 1, 1));
    rk.pose.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.2); rk.pose.position.set(0.8, 1, 12.2); rk.pose.matrix.compose(rk.pose.position, rk.pose.quaternion, new THREE.Vector3(1, 1, 1));
    const fut = new THREE.Vector3();
    const game = { time: 0, ballFutureBuffered(out) { out.set(3, 1, 10); return true; } };
    const ball = { position: new THREE.Vector3(1.75, 1.3, 12.0), velocity: new THREE.Vector3(0, 0, 10) }; // ~1 m off the head: sampled, but out of the zone
    const acc = new THREE.Vector3();
    const head = new THREE.Vector3(0.3, 1.6, 12.3); const look = new THREE.Vector3(0, 0, -1);
    let n = 0;
    const f1 = () => { game.time += 1 / 72; easy.record(game.time, ball.position); return easy.test(game, 1 / 72, ball, acc, rk, head, look, 1, 1, C); };
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
    const g2 = { time: 0, spawnRequest: null, playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 }, rigJumped() {}, spawnDone() {}, wantComfort() {}, assist: 'easy', nearIsHuman: true, state: 'live', lastHitBy: FAR, ballHeld: null, toss: { holding: false }, comfort: { ready: true, x: 3, z: 12, version: 1, at: 2 }, ball: { active: true, state: { position: new THREE.Vector3(), velocity: new THREE.Vector3(0, 0, 10) } }, racket: { valid: true, headSpeed: 0, pose: { position: new THREE.Vector3() } } };
    const mk = (p) => ({ tracked: true, grip: { position: p, quaternion: new THREE.Quaternion(), emulated: false }, aim: { valid: false }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, thumb: false });
    const xr = { head: { position: new THREE.Vector3(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true }, hands: { right: mk(new THREE.Vector3(0.3, 1, -0.2)), left: mk(new THREE.Vector3(-0.3, 1, -0.3)) } };
    const f2 = () => { g2.time += 1 / 72; if ((++n & 255) === 0) { shell.rig.position.set(0, 0, 12); g2.comfort.version++; g2.comfort.at = g2.time + 2; } return shell.update(1 / 72, xr, g2); };
    const per = (f) => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) f(); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    const best = (f) => { for (let k = 0; k < 3; k++) per(f); let m = Infinity; for (let k = 0; k < 4; k++) { gc(); const x = per(f); if (x >= 0 && x < m) m = x; } return m; };
    const zone = best(f1); const swinging = easy.swinging; const gap = easy.lastGap;
    const auto = best(f2);
    shell.rig.position.set(0, 0, 12); g2.comfort.version++; g2.comfort.at = g2.time + 2; f2(); f2();
    // the "swing now" cue, the ball running through warm and green
    const { installFakeDom } = await import('./test/helpers/fakeDom.js');
    installFakeDom();
    const { Presenter } = await import('./src/game/presenter.js');
    const { TennisGame } = await import('./src/game/game.js');
    const sb = new THREE.Object3D(); sb.userData.size = { width: 4, height: 2 };
    const presenter = new Presenter({ scene: new THREE.Scene(), world: { scoreboard: sb, update() {}, addBounceMark() {}, cheer() {}, lookAt() {}, showLandingRing() {}, hideLandingRing() {} }, audio: null, settings: { assist: 'easy' } });
    const g3 = new TennisGame({ seed: 2, nearPlayer: 'human', assist: 'easy', mode: 'rally' });
    presenter.setGame(g3);
    g3.state = 'live'; g3.lastHitBy = FAR; g3.ballHeld = null; g3.ballInPlay = true; g3.headWorld.set(0, 1.6, 12.3);
    g3.ball.launch(new THREE.Vector3(0.55, 1, 6), new THREE.Vector3(0, 0, 10), new THREE.Vector3());
    let q = 0; let greens = 0;
    const f3 = () => { q++; g3.ball.state.position.z = 6 + (q % 120) * 0.05; presenter._swingCue(1 / 72, g3, g3.ball.state.position); if (presenter.cueNow === 1) greens++; };
    const cue = best(f3);
    console.log(JSON.stringify({ zone, auto, cue, greens, swinging, gap, moving: shell.autoMoving }));`;
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.swinging && Number.isFinite(r.gap) && r.gap > 0, `the scenario swings at a ball in reach of the test (gap ${r.gap})`);
  assert.ok(r.moving, 'Auto-move ran');
  assert.ok(r.zone < 32, `zone test: ${r.zone} B a frame`);
  assert.ok(r.auto < 32, `Auto-move: ${r.auto} B a frame`);
  assert.ok(r.greens > 0, 'the cue went green');
  assert.ok(r.cue < 32, `the "swing now" cue: ${r.cue} B a frame`);
});

// ---------------------------------------------- the warm-up, for real

test('the warm-up on Easy: a first-timer (the novice, no stick) passes the serve, forehand and backhand steps by really doing them', async () => {
  const { NoviceHuman } = await import('./helpers/sloppyHuman.js');
  const { fakeCanvas } = await import('./helpers/fakeDom.js');
  for (const hand of ['right', 'left']) {
    const game = new TennisGame({ seed: 13, mode: 'match', difficulty: 'rookie', assist: 'easy', hand, firstServer: NEAR });
    const rig = new THREE.Group();
    const shell = new HumanShell(rig, { settings: { hand } });
    const human = new NoviceHuman({ seed: 77, hand });
    const w = new Warmup({
      canvas: fakeCanvas(),
      actions: {
        setMode: (m) => game.mode !== m && game.configure({ mode: m }),
        feedSide(s) {
          game.far.opponentHanded = s < 0 ? (hand === 'left' ? 'right' : 'left') : hand;
          shell.autoSide = s < 0 ? -1 : 1; // main.js: Auto-move takes you to a backhand on the backhand step
        },
        cheer() {},
        finish() {},
      },
    });
    const camera = new THREE.PerspectiveCamera(90, 1, 0.03, 250);
    const f = { game, head: null, rigYaw: 0, spawning: false, trigger: false, camera };
    const frame = (trigger = false) => {
      const xr = human.update(1 / 72, game, shell);
      const inp = shell.update(1 / 72, xr, game);
      game.paused = w.holding;
      const from = game.events.length;
      game.step(1 / 72, inp);
      human.observe(game.events, from);
      w.observe(game.events, inp.head);
      camera.position.copy(inp.head.position);
      camera.updateMatrixWorld();
      f.head = inp.head;
      f.rigYaw = rig.rotation.y;
      f.trigger = trigger;
      w.update(1 / 72, f);
      game.events.length = 0;
    };
    w.start({ hand, assist: 'easy', lesson: 'classic' }); // (the Easy lesson: test/warmup.test.js)
    for (let i = 0; i < 60; i++) frame();
    frame(true); // welcome: a trigger
    for (let i = 0; i < 5; i++) frame();
    w.skipStep(); // move and turn are the stick's: skipped here (the novice never touches it)
    w.skipStep();
    assert.equal(w.step, 'serve');
    for (const id of ['serve', 'forehand', 'backhand']) {
      let t = 0;
      // (the classic lesson moves on once the rally a passing hit started is over; since the round 7
      // review the partner lets your next ball go once the step is done (game.windDown): no step
      // waits for a long rally (round 7's contact rallied this seed's left-hander 31 shots, ~120 s;
      // now every step here is over in 5-12 s))
      while (w.step === id && t < 90) {
        frame();
        t += 1 / 72;
      }
      assert.notEqual(w.step, id, `${hand}: the ${id} step ended (${t.toFixed(0)} s)`);
      assert.ok(w.completed.includes(id), `${hand}: ${id} ticked off`);
      assert.ok(!w.passedSteps.includes(id), `${hand}: a real ${id}, not "let's move on" (${w.passReason})`);
    }
  }
});
