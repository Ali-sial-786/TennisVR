// The real human pipeline, end to end, with RobotHuman holding the
// controllers: thumbstick -> Locomotion (bounds, serve restriction), grip
// poses -> RacketRig (filter, velocities) -> sweepBall -> resolveImpact, and
// the off hand + trigger -> ServeToss. A full match against the AI, plus the
// toss retry, the foot-fault bounds, tracking loss and a left-hander.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TennisGame, GAME } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman, solveRacketForShot } from '../src/game/robotHuman.js';
import { NEAR, FAR, rpm, kmh } from '../src/core/constants.js';

const DT = 1 / 90;

function setup(gameOpts = {}, robotOpts = {}) {
  const game = new TennisGame({ seed: 21, sets: 1, difficulty: 'club', ...gameOpts });
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: gameOpts.hand || 'right' } });
  const robot = new RobotHuman({ seed: 31, hand: gameOpts.hand || 'right', ...robotOpts });
  const events = [];
  const run = (frames, { keep = false, onFrame = null, until = null } = {}) => {
    for (let i = 0; i < frames; i++) {
      const xr = robot.update(DT, game, shell);
      if (onFrame) onFrame(xr, i);
      const inp = shell.update(DT, xr, game);
      game.step(DT, inp);
      robot.observe(game.events);
      if (keep) for (const e of game.events) events.push(e);
      game.events.length = 0;
      if (until && until()) return i;
    }
    return frames;
  };
  return { game, shell, robot, events, run };
}

test('the impact solver finds the racket that sends the ball where the shot solver wants', () => {
  const Pc = new THREE.Vector3(0.6, 1.0, 12.4);
  const Vin = new THREE.Vector3(-1, -3, 18);
  const Vdes = new THREE.Vector3(1.5, 5, -26);
  const sol = solveRacketForShot({ Pc, Vin, Win: new THREE.Vector3(-150, 0, 0), Vdes, sigma: -1, kt: 0.6, radial: new THREE.Vector3(1, 0, 0), uRef: new THREE.Vector3(0, 1, 0) });
  assert.ok(sol.r.length() < 0.02, `residual ${sol.r.length()} m/s`);
  assert.ok(!sol.res.separating);
  const racketKmh = kmh(sol.Vr.length());
  assert.ok(racketKmh > 40 && racketKmh < 130, `racket speed ${racketKmh.toFixed(0)} km/h`);
});

test('RobotHuman plays a full match against the AI through the real human pipeline', () => {
  const { game, robot, events, run } = setup();
  const frames = run(90 * 60 * 40, { keep: true, until: () => game.state === 'matchOver' });
  assert.equal(game.state, 'matchOver', `match finished (${(frames / 90 / 60).toFixed(1)} min of play)`);
  const s = robot.summary();

  // the robot wins points of its own
  const won = events.filter((e) => e.type === 'decision' && e.decision.type === 'point' && e.decision.winner === NEAR).length;
  assert.ok(won >= 8, `robot won ${won} points`);

  // serves: at least half in, through ServeToss + the racket
  assert.ok(s.serves >= 8, `served ${s.serves}`);
  assert.ok(s.serveInRate >= 0.5, `serves in ${(100 * s.serveInRate).toFixed(0)} %`);

  // comfortable groundstrokes: at least 60 % in
  assert.ok(s.comfortable >= 15, `${s.comfortable} comfortable groundstrokes`);
  assert.ok(s.groundInRate >= 0.6, `comfortable groundstrokes in ${(100 * s.groundInRate).toFixed(0)} %`);

  // rallies of four shots or more happen
  const rallies = events.filter((e) => e.type === 'decision' && e.decision.type === 'point').map((e) => e.rallyLength);
  assert.ok(rallies.some((r) => r >= 4), `longest rally ${Math.max(...rallies)}`);

  // human-hit balls are humanly plausible
  const hits = events.filter((e) => e.type === 'hit' && e.human && !e.dead);
  assert.ok(hits.length >= 30);
  for (const h of hits) {
    const k = kmh(h.speed);
    const r = rpm(h.topspin);
    if (h.serve) assert.ok(k > 80 && k < 230, `serve ${k.toFixed(0)} km/h`);
    else assert.ok(k > 30 && k < 190, `groundstroke ${k.toFixed(0)} km/h`);
    assert.ok(r > -3500 && r < 4500, `topspin ${r.toFixed(0)} rpm`);
    assert.ok(h.racketSpeed >= 0 && h.racketSpeed < 50, `racket ${h.racketSpeed.toFixed(1)} m/s`);
  }
  // nearly all are real swings (a ball can also strike the waiting racket: a block)
  const swung = hits.filter((h) => h.racketSpeed > 3).length;
  assert.ok(swung / hits.length > 0.9, `${swung}/${hits.length} hits were swings`);
  const ground = hits.filter((h) => !h.serve);
  const medTop = ground.map((h) => rpm(h.topspin)).sort((a, b) => a - b)[Math.floor(ground.length / 2)];
  assert.ok(medTop > 600 && medTop < 3000, `median groundstroke topspin ${medTop.toFixed(0)} rpm`);
  // every hit came with a haptic pulse
  assert.equal(events.filter((e) => e.type === 'haptic').length, hits.length + events.filter((e) => e.type === 'hit' && e.human && e.dead).length);
});

test('a dropped toss goes back to the hand without a fault', () => {
  const { game, robot, events, run } = setup({ firstServer: NEAR }, { dropFirstToss: true });
  run(90 * 20, { keep: true, until: () => events.some((e) => e.type === 'hit' && e.serve) });
  const tosses = events.filter((e) => e.type === 'toss' && e.by === NEAR);
  assert.ok(tosses.length >= 2, 'tossed again after the drop');
  assert.equal(tosses[0].drop, true, 'the first toss was a drop');
  assert.equal(game.stats.tossRetries >= 1, true);
  const firstServe = events.findIndex((e) => e.type === 'hit' && e.serve);
  assert.ok(firstServe > 0, 'then served');
  assert.ok(!events.slice(0, firstServe).some((e) => e.type === 'decision'), 'no fault for the dropped toss');
  const retry = events.findIndex((e) => e.type === 'tossRetry');
  const ready = events.findIndex((e, i) => i > retry && e.type === 'serveReady');
  assert.equal(events[ready].serveNumber, 1, 'still the first serve');
  assert.equal(robot.drops, 1);
});

test('while serving the head stays behind the baseline on the correct side', () => {
  const { game, shell, robot, events, run } = setup({ firstServer: NEAR }, { cheatServe: true });
  robot._planReturn = () => {}; // this test is about serving: let the returns go so points end quickly
  let checked = 0;
  run(90 * 150, {
    keep: true,
    onFrame: () => {
      if (game.server === NEAR && game.spawned && (game.state === 'ready' || game.state === 'toss')) {
        const h = shell.headWorld();
        const b = game.playerBounds;
        assert.ok(h.z >= GAME.serveMinZ - 1e-6, `head z ${h.z.toFixed(3)} behind the baseline`);
        assert.ok(h.x >= b.minX - 1e-6 && h.x <= b.maxX + 1e-6, `head x ${h.x.toFixed(3)} on the ${game.serveSide} side`);
        if (game.serveSide === 'deuce') assert.ok(h.x > 0);
        else assert.ok(h.x < 0);
        checked++;
      }
    },
    until: () => events.filter((e) => e.type === 'hit' && e.serve && e.by === NEAR).length >= 3,
  });
  assert.ok(checked > 200, `checked ${checked} frames`);
  assert.ok(events.filter((e) => e.type === 'hit' && e.serve && e.by === NEAR).length >= 3, 'served while pushing against the bounds');
});

test('controller tracking loss hides the racket and never breaks the game', () => {
  const { game, run } = setup();
  run(90 * 10);
  let sawInvalid = false;
  run(90 * 4, {
    onFrame: (xr, i) => {
      xr.hands.right.tracked = i % 180 > 60 ? true : false; // drop out for 0.7 s every 2 s
      xr.hands.left.tracked = i % 240 > 30;
    },
  });
  run(90 * 4, {
    onFrame: (xr) => {
      xr.hands.right.tracked = false;
      xr.hands.left.tracked = false;
    },
  });
  sawInvalid = !game.racket.valid;
  assert.ok(sawInvalid, 'racket invalid while untracked');
  assert.ok(['ready', 'toss', 'live', 'pointOver', 'setup', 'matchOver'].includes(game.state));
});

test('a left-hander plays through the same pipeline', () => {
  const { game, robot, run } = setup({ hand: 'left', firstServer: NEAR });
  // (three minutes: since round 3 the Club opponent retrieves more of the
  // robot's steady balls, ~18 shots a point against ~8)
  run(90 * 60 * 3);
  assert.equal(game.racket.hand, 'left');
  assert.equal(game.toss.hand, 'right');
  const s = robot.summary();
  assert.ok(s.hits >= 6, `left-handed robot hit ${s.hits} balls`);
  assert.ok(game.stats.humanHits >= 6);
  assert.ok(game.stats.points >= 3);
});

test('the far AI is told where the human really stands', () => {
  const { game, shell, run } = setup({ firstServer: FAR });
  let n = 0;
  const orig = game.far.update.bind(game.far);
  game.far.update = (dt, ctx) => {
    const h = shell.headWorld();
    assert.ok(Math.abs(ctx.opponentPosition.x - h.x) < 0.5 && ctx.opponentPosition.y === 0, 'opponentPosition = head projected to the ground');
    n++;
    return orig(dt, ctx);
  };
  run(90 * 8);
  assert.ok(n > 500);
  void FAR;
});
