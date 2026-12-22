// TennisGame end to end, headless: complete AI-vs-AI matches with every
// event checked against an independent MatchScore, scripted serves for
// faults / double faults / lets, the practice modes, pause, and settings
// changed in the middle of a match. Seeded: every run is the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { MatchScore } from '../src/game/score.js';
import { serviceBox } from '../src/game/referee.js';
import { NEAR, FAR, zSign, other, SURFACES } from '../src/core/constants.js';
import { predict } from '../src/physics/ballSim.js';
import { solveShotByClearance, solveToss } from '../src/physics/shotSolver.js';

const DT = 1 / 72;
const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} expected ${b}, got ${a}`);

// A valid finished set score [a, b] (best of 1).
function validSet([a, b]) {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6));
}

// Run a game until matchOver (or a step limit), checking every event.
function playAndCheck(game, { maxSteps = 72 * 60 * 60, onStep = null, human = null } = {}) {
  const shadow = new MatchScore({ setsToWin: game.score.setsToWin, firstServer: game.score.firstServer });
  const log = { decisions: [], serves: [], faults: 0, doubleFaults: 0, lets: 0, points: 0, rallies: [], tossRetries: 0 };
  let servedThisAttempt = false;
  let expectSecond = false;
  let serveNumber = 1;
  let steps = 0;
  while (game.state !== 'matchOver' && steps < maxSteps) {
    const inp = human ? human(game) : null;
    game.step(DT, inp);
    if (onStep) onStep(game, steps);
    for (const e of game.events) {
      if (e.type === 'serveReady') {
        serveNumber = e.serveNumber;
        if (expectSecond) assert.equal(e.serveNumber, 2, 'a fault is followed by a second serve');
        expectSecond = false;
        assert.equal(e.server, shadow.server, 'server follows the score');
        assert.equal(e.serveSide, shadow.serveSide, 'serve side follows the score');
        servedThisAttempt = false;
      } else if (e.type === 'hit' && e.serve) {
        servedThisAttempt = true;
        assert.equal(e.by, shadow.server, 'the right player serves');
        // the server stands on the correct side of the centre mark
        const x = e.by === NEAR ? (game.nearIsHuman ? game.headWorld.x : game.nearAI.pose.position.x) : game.far.pose.position.x;
        const right = e.by === NEAR ? 1 : -1; // deuce court = the server's right
        const want = shadow.serveSide === 'deuce' ? right : -right;
        assert.ok(Math.sign(x) === want, `server at x=${x.toFixed(2)} on the ${shadow.serveSide} side`);
        log.serves.push({ by: e.by, speed: e.speed, serveNumber });
      } else if (e.type === 'decision') {
        assert.ok(servedThisAttempt, 'every decision follows a serve');
        const d = e.decision;
        log.decisions.push(d);
        if (d.type === 'fault') {
          log.faults++;
          assert.equal(e.serveNumber, 1, 'a fault only on the first serve');
          expectSecond = true;
        } else if (d.type === 'let') log.lets++;
        else {
          log.points++;
          if (d.reason === 'double-fault') {
            log.doubleFaults++;
            assert.equal(e.serveNumber, 2, 'double fault on the second serve');
          }
          log.rallies.push(e.rallyLength);
          shadow.pointWonBy(d.winner);
        }
      } else if (e.type === 'score') {
        const s = shadow.snapshot();
        assert.deepEqual(e.snapshot.sets, s.sets, 'score event matches an independent MatchScore');
        assert.deepEqual(e.snapshot.points, s.points);
      } else if (e.type === 'tossRetry') log.tossRetries++;
    }
    game.events.length = 0;
    steps++;
  }
  return { log, steps, shadow };
}

for (const seed of [1, 2, 3]) {
  test(`AI vs AI best of 1 completes with a valid score (seed ${seed})`, () => {
    const game = new TennisGame({ nearPlayer: 'ai', seed, sets: 1, difficulty: 'pro', nearSkill: 'pro' });
    const { log, steps, shadow } = playAndCheck(game);
    assert.equal(game.state, 'matchOver', `match finished within the step limit (${steps} steps)`);
    assert.ok(game.score.isOver && shadow.isOver);
    assert.equal(game.score.winner, shadow.winner);
    const [set] = game.score.completedSets;
    assert.ok(validSet(set), `valid set score ${set}`);
    assert.ok(log.points >= 24, `at least 24 points (${log.points})`);
    assert.equal(game.stats.aiJumps, 0, 'AI hits start where the ball really is');
    assert.ok(log.serves.every((s) => s.speed > 15 && s.speed < 75), 'serve speeds are physical');
  });
}

// --- scripted server: serves exactly what the test asks for -------------
// script items: 'in' | 'out' | 'net' | 'let' ; then it never hits again.
class ScriptedServer {
  constructor({ side, script = [] }) {
    this.side = side;
    this.script = script.slice();
    this.pose = { side, handed: 'right', position: new THREE.Vector3(0, 0, zSign(side) * 12.3), velocity: new THREE.Vector3(), yaw: side === FAR ? 0 : Math.PI, lookAt: new THREE.Vector3(), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
    this.serving = false;
    this.served = [];
  }
  setSkill() {}
  setSurface() {}
  setCooperative() {}
  beginPoint({ serving, serveSide }) {
    this.serving = serving;
    this.serveSide = serveSide;
    this.phase = 'wait';
    const right = this.side === FAR ? -1 : 1;
    this.pose.position.set((serveSide === 'ad' ? -right : right) * 0.8, 0, zSign(this.side) * 12.2);
    this.pose.ballInHand = serving;
  }
  onBallHit() {}
  onBounce() {}
  onPointOver() {}
  update(dt, ctx) {
    if (!this.serving || ctx.phase !== 'serve') return null;
    if (this.phase === 'wait' && ctx.canServe) {
      this.phase = 'tossed';
      this.from = new THREE.Vector3(this.pose.position.x, 1.9, this.pose.position.z + zSign(other(this.side)) * 0.3);
      this.contact = this.from.clone().setY(2.75);
      this.tHit = ctx.time + 0.8;
      this.pose.ballInHand = false;
      return { type: 'toss', position: this.from.clone(), velocity: solveToss({ from: this.from, to: this.contact, time: 0.8 }) };
    }
    if (this.phase === 'tossed' && ctx.time >= this.tHit && ctx.ball) {
      this.phase = 'done';
      const kind = this.script.shift() || 'in';
      this.served.push(kind);
      const v = serveVelocity(ctx.ball.position, this.side, this.serveSide, kind);
      return { type: 'hit', position: ctx.ball.position.clone(), velocity: v, spin: new THREE.Vector3(), stroke: 'serve', serve: true };
    }
    return null;
  }
}

function serveVelocity(from, side, serveSide, kind) {
  const b = serviceBox(side, serveSide);
  const cx = (b.xMin + b.xMax) / 2;
  const cz = (b.zMin + b.zMax) / 2;
  if (kind === 'in') return solveShotByClearance({ from, target: new THREE.Vector3(cx, 0, cz), clearance: 0.4 }).velocity;
  if (kind === 'out') return solveShotByClearance({ from, target: new THREE.Vector3(cx, 0, zSign(other(side)) * 9.0), clearance: 0.6 }).velocity;
  if (kind === 'net') {
    // a flat 40 m/s ball aimed half a metre up the net: it hits the mesh
    const aim = new THREE.Vector3(cx * 0.3, 0.95, 0);
    return aim.sub(from).normalize().multiplyScalar(40);
  }
  // let: graze the tape and still land in the box
  for (let c = -0.005; c > -0.04; c -= 0.0025) {
    for (const tz of [0.35, 0.5, 0.65, 0.8]) {
      const target = new THREE.Vector3(cx, 0, b.zMin + (b.zMax - b.zMin) * tz);
      const sol = solveShotByClearance({ from, target, clearance: c });
      if (!sol) continue;
      const pred = predict({ position: from, velocity: sol.velocity, spin: sol.spin }, SURFACES.hard, { maxTime: 3, maxBounces: 1 });
      const tape = pred.events.some((e) => e.type === 'net' && e.kind === 'tape');
      const bounce = pred.events.find((e) => e.type === 'bounce');
      const p = bounce && bounce.position;
      if (tape && p && p.x >= b.xMin && p.x <= b.xMax && p.z >= b.zMin && p.z <= b.zMax) return sol.velocity;
    }
  }
  throw new Error('no let serve found');
}

test('faults, second serves, double faults and lets follow the rules', () => {
  let server = null;
  const game = new TennisGame({
    nearPlayer: 'ai',
    seed: 4,
    firstServer: FAR,
    makeAI: (o) => (o.side === FAR ? (server = new ScriptedServer({ side: FAR, script: ['out', 'out', 'net', 'in', 'let', 'let', 'in'] })) : new ScriptedServer({ side: NEAR })),
  });
  const decisions = [];
  const readies = [];
  for (let i = 0; i < 72 * 60 && decisions.filter((d) => d.type === 'point').length < 3; i++) {
    game.step(DT, null);
    for (const e of game.events) {
      if (e.type === 'decision') decisions.push({ ...e.decision, serveNumber: e.serveNumber });
      if (e.type === 'serveReady') readies.push(e.serveNumber);
    }
    game.events.length = 0;
  }
  const seq = decisions.map((d) => `${d.type}:${d.reason}:${d.serveNumber}`);
  // out, out -> double fault ; net -> fault, in -> point (nobody returns) ; let, let, in -> point
  assert.equal(seq[0], 'fault:out:1');
  assert.equal(seq[1], 'point:double-fault:2');
  assert.equal(decisions[1].winner, NEAR, 'a double fault goes to the receiver');
  assert.equal(seq[2], 'fault:net:1');
  assert.equal(decisions[3].type, 'point');
  assert.equal(decisions[3].serveNumber, 2, 'second serve after the net fault');
  assert.equal(seq[4], 'let:net-cord:1');
  assert.equal(seq[5], 'let:net-cord:1', 'a let replays the same serve number');
  assert.equal(decisions[6].type, 'point');
  assert.equal(decisions[6].serveNumber, 1);
  assert.deepEqual(readies.slice(0, 7), [1, 2, 1, 2, 1, 1, 1]);
  assert.equal(game.stats.doubleFaults, 1);
  assert.equal(game.stats.lets, 2);
  assert.deepEqual(server.served, ['out', 'out', 'net', 'in', 'let', 'let', 'in']);
  // the score after: receiver won the double fault and two aces went to the server
  assert.deepEqual(game.score.points, { near: 1, far: 2 });
});

// --- the human side through the robot, used by the mode tests -----------
function humanRunner(game, robotOpts = {}) {
  const shell = new HumanShell(new THREE.Group(), {});
  const robot = new RobotHuman({ seed: 77, ...robotOpts });
  return {
    shell,
    robot,
    step() {
      const xr = robot.update(DT, game, shell);
      const inp = shell.update(DT, xr, game);
      const from = game.events.length;
      game.step(DT, inp);
      robot.observe(game.events, from);
    },
  };
}

test('rally practice: the partner feeds, the counter counts, a new feed follows a dead ball', () => {
  const game = new TennisGame({ mode: 'rally', seed: 6 });
  const h = humanRunner(game);
  const planReturn = h.robot._planReturn.bind(h.robot);
  let feeds = 0;
  let maxCount = 0;
  let deadAt = -1;
  let refedAfter = -1;
  let phase = 'rally'; // rally -> stop returning -> dead -> fed again
  for (let i = 0; i < 72 * 120 && refedAfter < 0; i++) {
    h.step();
    for (const e of game.events) {
      assert.notEqual(e.type, 'score', 'no score in practice');
      if (e.type === 'feed') {
        feeds++;
        if (phase === 'dead') refedAfter = game.time - deadAt;
      }
      if (e.type === 'decision' && phase === 'stop') {
        phase = 'dead';
        deadAt = game.time;
        h.robot._planReturn = planReturn; // play again
      }
    }
    game.events.length = 0;
    maxCount = Math.max(maxCount, game.rally.count);
    if (phase === 'rally' && game.rally.count >= 6) {
      phase = 'stop';
      h.robot._planReturn = () => {}; // let the next ball go by
    }
  }
  assert.ok(maxCount >= 6, `rally counter reached ${maxCount}`);
  assert.equal(phase, 'dead', 'the ball died once the robot stopped returning');
  assert.ok(refedAfter > 0 && refedAfter < 5, `fed again ${refedAfter.toFixed(2)} s after the dead ball`);
  assert.ok(feeds >= 2);
  assert.ok(game.rally.best >= 6);
  assert.equal(game.board.mode, 'rally');
});

test('serve practice: the human always serves, sides alternate, no score is kept', () => {
  const game = new TennisGame({ mode: 'serve', seed: 8 });
  const h = humanRunner(game);
  h.robot._planReturn = () => {}; // serve, then let the point finish quickly
  const sides = [];
  for (let i = 0; i < 72 * 75; i++) {
    h.step();
    for (const e of game.events) {
      if (e.type === 'serveReady') {
        assert.equal(e.server, NEAR);
        if (e.serveNumber === 1) sides.push(e.serveSide);
      }
      assert.notEqual(e.type, 'score');
    }
    game.events.length = 0;
  }
  assert.ok(game.stats.serves >= 6, `served ${game.stats.serves} times`);
  assert.ok(sides.length >= 5);
  for (let i = 1; i < sides.length; i++) assert.notEqual(sides[i], sides[i - 1], 'deuce and ad alternate');
  assert.match(game.board.info, /In \d+\/\d+/);
  assert.equal(game.board.snapshot, null);
  assert.ok(game.stats.servesIn >= 3, `${game.stats.servesIn} serves in`);
});

test('pause freezes time and the ball', () => {
  const game = new TennisGame({ nearPlayer: 'ai', seed: 2 });
  // (12 s: the server's routine - walk, 2-5 bounces, settle - comes first)
  for (let i = 0; i < 72 * 12; i++) {
    game.step(DT, null);
    game.events.length = 0;
    if (game.state === 'live') break;
  }
  assert.equal(game.state, 'live');
  const t = game.time;
  const p = game.ball.state.position.clone();
  const st = game.state;
  game.paused = true;
  for (let i = 0; i < 200; i++) game.step(DT, null);
  assert.equal(game.time, t);
  assert.ok(game.ball.state.position.equals(p));
  assert.equal(game.state, st);
  game.paused = false;
  game.step(DT, null);
  assert.ok(game.time > t);
});

test('settings changed mid-match (surface, difficulty, hand, trims) keep the match running', () => {
  const game = new TennisGame({ seed: 12, sets: 1 });
  const h = humanRunner(game);
  const changes = [
    [72 * 20, { surface: 'clay' }],
    [72 * 40, { difficulty: 'rookie' }],
    [72 * 60, { hand: 'left' }],
    [72 * 80, { gripRollDeg: 10, swingScale: 0.9 }],
    [72 * 100, { surface: 'grass', hand: 'right' }],
    [72 * 120, { difficulty: 'legend', tossAssist: false }],
    [72 * 140, { tossAssist: true, gripRollDeg: 0, swingScale: 1 }],
  ];
  let points = 0;
  let hits = 0;
  for (let i = 0; i < 72 * 200; i++) {
    for (const [at, s] of changes) if (i === at) assert.equal(game.configure(s), false, 'live settings do not restart');
    h.step();
    for (const e of game.events) {
      if (e.type === 'decision' && e.decision.type === 'point') points++;
      if (e.type === 'hit') hits++;
    }
    game.events.length = 0;
  }
  assert.equal(game.surfaceId, 'grass');
  assert.equal(game.ball.surface.id, 'grass');
  assert.equal(game.hand, 'right');
  assert.equal(game.racket.hand, 'right');
  assert.equal(game.toss.hand, 'left');
  // (points come until the hand switch at 60 s: the robot stays right-handed
  // and does not serve with the left-hand toss after it; its rallies against
  // the AI are long, so this is 3 points across the surface and level changes)
  // (closing pass: the Club AI now meets a wide ball planted instead of sprinting through it, and
  // this seed's first rally against the robot - an oracle - runs 60 s: the play going on is the test)
  assert.ok(points >= 1 && hits >= 30, `play kept coming (${points} points, ${hits} hits)`);
  assert.ok(['ready', 'toss', 'live', 'pointOver', 'setup', 'matchOver'].includes(game.state));
  // mode / match length restart cleanly
  assert.equal(game.configure({ mode: 'rally' }), true);
  assert.equal(game.state, 'ready');
  assert.equal(game.configure({ mode: 'match', sets: 3 }), true);
  assert.equal(game.score.setsToWin, 2);
  assert.ok(game.score.pointsPlayed === 0);
});

test('game.step stays well under a millisecond', () => {
  const game = new TennisGame({ nearPlayer: 'ai', seed: 3 });
  const times = [];
  for (let i = 0; i < 72 * 120; i++) {
    const t0 = process.hrtime.bigint();
    game.step(DT, null);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    game.events.length = 0;
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p99 = times[Math.floor(times.length * 0.99)];
  assert.ok(median < 0.25, `median step ${median.toFixed(3)} ms`);
  assert.ok(p99 < 3, `p99 step ${p99.toFixed(3)} ms`);
});

// A still human: head at `head`, both hands held in front, nothing pressed.
function stillHuman(head, offPos = null) {
  const q = new THREE.Quaternion();
  return {
    head: { position: head.clone(), quaternion: q.clone() },
    racketGrip: { position: head.clone().add(new THREE.Vector3(0.3, -0.6, -0.3)), quaternion: q.clone() },
    offGrip: { position: offPos ? offPos.clone() : head.clone().add(new THREE.Vector3(-0.25, -0.6, -0.3)), quaternion: q.clone() },
    off: { trigger: 0, squeeze: 0 },
    canAct: true,
  };
}

test('paused (the VR menu): the racket keeps following the hand, nothing else moves', () => {
  const game = new TennisGame({ seed: 5, firstServer: NEAR });
  const inp = stillHuman(new THREE.Vector3(1, 1.7, 12.3));
  game.step(DT, inp);
  game.spawnDone();
  game.step(DT, inp);
  const t = game.time;
  const state = game.state;
  game.paused = true;
  const p0 = game.racket.pose.position.clone();
  for (let i = 0; i < 30; i++) {
    inp.racketGrip.position.x += 0.01;
    game.step(DT, inp);
  }
  assert.ok(game.racket.valid, 'racket shown');
  close(game.racket.pose.position.x - p0.x, 0.3, 0.02, 'the racket followed the hand');
  assert.equal(game.time, t);
  assert.equal(game.state, state);
  assert.equal(game.ballHeld, NEAR, 'the ball stays in your hand');
});

test('a toss nobody hits is back in your hand within a second of landing, no fault', () => {
  const game = new TennisGame({ seed: 6, firstServer: NEAR, tossAssist: false });
  const head = new THREE.Vector3(1, 1.7, 12.335);
  const inp = stillHuman(head);
  game.step(DT, inp);
  game.spawnDone();
  assert.ok(game.toss.armed);
  // hold the trigger, then let go without lifting: a drop
  let tossAt = -1;
  let bounceAt = -1;
  let backAt = -1;
  for (let i = 0; i < 72 * 6 && backAt < 0; i++) {
    inp.off.trigger = i > 0 && i < 20 ? 1 : 0; // the ball arrives in an open hand, then a hold and a let-go
    game.step(DT, inp);
    for (const e of game.events) {
      if (e.type === 'toss' && e.by === NEAR) tossAt = game.time;
      if (e.type === 'bounce' && tossAt >= 0 && bounceAt < 0) bounceAt = game.time;
      if (e.type === 'tossRetry') backAt = game.time;
      assert.notEqual(e.type, 'decision', 'no fault for a dropped toss');
    }
    game.events.length = 0;
  }
  assert.ok(tossAt >= 0 && bounceAt > tossAt && backAt > bounceAt, `toss ${tossAt} bounce ${bounceAt} back ${backAt}`);
  assert.ok(backAt - bounceAt <= 1.0, `back ${(backAt - bounceAt).toFixed(2)} s after it landed`);
  assert.equal(game.serveNumber, 1);
  assert.ok(game.toss.armed && game.ballHeld === NEAR, 'in your hand again');
});

test('a server standing inside the court is moved back behind the fade, never pushed', () => {
  // 0.44 m in front of the serve spot: close enough to skip a spawn before,
  // but inside the baseline (Locomotion no longer pushes the head back)
  const inside = new TennisGame({ seed: 7, firstServer: NEAR });
  inside.step(DT, stillHuman(new THREE.Vector3(1, 1.7, 11.9)));
  inside.spawnDone();
  inside.restart();
  assert.ok(inside.spawnRequest, 'a spawn is requested');
  const behind = new TennisGame({ seed: 7, firstServer: NEAR });
  behind.step(DT, stillHuman(new THREE.Vector3(1.2, 1.7, 12.6)));
  behind.spawnDone();
  behind.restart();
  assert.equal(behind.spawnRequest, null, 'close and legal: stay put');
  assert.ok(behind.spawned);
  // A / X re-centre asks the shell to face the net
  behind.skip();
  assert.ok(behind.spawnRequest && behind.spawnRequest.recentre);
});
