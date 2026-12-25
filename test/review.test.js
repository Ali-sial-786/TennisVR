// Electronic line review (src/game/review.js), its replay (src/world/hawkEye.js)
// and the presenter's wiring: the footprint rule (touching the line is in),
// the challenge counts (3 incorrect per set, +1 in a tiebreak), the outcomes
// of an overturned call (replay / award / corrected), the CPU's challenges
// (their own generator), the ball trail (no allocation), and the replay's
// lifecycle (hidden and render-free unless a review is on).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';
import { REVIEW, callRegion, regionDistance, judgedMargin, footprint, footprintGap, judgedLine, clearWinner, reviewBounce, BallTrail, makeClip, syntheticClip } from '../src/game/review.js';
import { isIn, LINE_TOLERANCE } from '../src/game/referee.js';
import { TennisGame } from '../src/game/game.js';
import { MatchStats } from '../src/ui/matchStats.js';
import { NEAR, FAR, COURT, BALL } from '../src/core/constants.js';

installFakeDom();
const { HawkEye, HAWK } = await import('../src/world/hawkEye.js');
const { Presenter } = await import('../src/game/presenter.js');
const { MIN_HOLD } = await import('../src/ui/callout.js');

const HL = COURT.halfLength;
const SH = COURT.singlesHalf;
// a rally ball heading for the far baseline, and a serve
const V_IN = { x: 0, y: -7, z: -20 };
const V_OUT = { x: 0, y: 5, z: -14 };
const FAR_HALF = callRegion({ side: FAR });
const NEAR_HALF = callRegion({ side: NEAR });

// ------------------------------------------------------------ geometry --

test('the call region: to the outer edges of the lines, the net side open', () => {
  assert.deepEqual({ ...FAR_HALF }, { xMin: -SH, xMax: SH, zMin: -HL, zMax: Infinity, service: false });
  assert.deepEqual({ ...NEAR_HALF }, { xMin: -SH, xMax: SH, zMin: -Infinity, zMax: HL, service: false });
  // the NEAR server's deuce serve lands in the far box on x < 0
  const box = callRegion({ service: { server: NEAR, serveSide: 'deuce' } });
  assert.equal(box.xMin, -SH);
  assert.equal(box.zMin, -COURT.serviceLine);
  assert.equal(box.zMax, Infinity);
  assert.equal(box.service, true);
  assert.equal(judgedLine(-1, -COURT.serviceLine - 0.02, box).name, 'service line');
  assert.equal(judgedLine(0.01, -3, box).name, 'centre line');
  assert.equal(judgedLine(-SH - 0.01, -3, box).name, 'sideline');
  assert.equal(judgedLine(1, -HL - 0.02, FAR_HALF).name, 'baseline');
  // signed distance: + inside, - outside, Euclidean round a corner
  assert.ok(Math.abs(regionDistance(0, -HL + 0.5, FAR_HALF) - 0.5) < 1e-12);
  assert.ok(Math.abs(regionDistance(SH + 0.03, -HL - 0.04, FAR_HALF) + 0.05) < 1e-12);
});

test("judgedMargin is the line judge's call: the same in / out as referee.isIn", () => {
  let n = 0;
  for (let i = 0; i < 4000; i++) {
    const x = (Math.sin(i * 12.9898) * 0.5 + 0.5) * 2 * (SH + 0.2) - (SH + 0.2);
    const z = -((Math.sin(i * 78.233) * 0.5 + 0.5) * (HL + 0.2) + 0.01);
    const judged = judgedMargin(x, z, FAR_HALF) >= 0;
    assert.equal(judged, isIn({ x, z }, { side: FAR }), `(${x}, ${z})`);
    for (const serveSide of ['deuce', 'ad']) {
      const zs = -(((Math.cos(i * 3.1) * 0.5 + 0.5) * (COURT.serviceLine + 0.2)) + 0.01);
      const box = callRegion({ service: { server: NEAR, serveSide } });
      assert.equal(judgedMargin(x, zs, box) >= 0, isIn({ x, z: zs }, { service: { server: NEAR, serveSide } }));
    }
    n++;
  }
  assert.equal(n, 4000);
  assert.equal(LINE_TOLERANCE, 0.03);
});

test('the footprint: a compressed contact patch dragged along the travel', () => {
  // half-width from the vertical impact speed
  const w = (vy) => footprint(0, 0, { x: 0, y: -vy, z: -10 }, null).b;
  assert.ok(Math.abs(w(4) - 0.019) < 0.0015, `4 m/s: ${w(4)}`);
  assert.ok(Math.abs(w(6.7) - 0.023) < 0.0015, `6.7 m/s: ${w(6.7)}`);
  assert.ok(w(12) > w(6.7) && w(12) < BALL.radius);
  // along the travel: a 20 m/s rally ball leaves a ~9 cm mark, a serve longer
  const rally = footprint(0, 0, V_IN, V_OUT);
  assert.ok(rally.a > 0.035 && rally.a < 0.055, `rally half-length ${rally.a}`);
  assert.ok(Math.abs(rally.ux) < 1e-9 && Math.abs(rally.uz + 1) < 1e-9, 'pointing the way it travels');
  const serve = footprint(0, 0, { x: 0, y: -9, z: -32 }, { x: 0, y: 6, z: -22 });
  assert.ok(serve.a > rally.a);
  // a ball dropped straight down: round
  const drop = footprint(0, 0, { x: 0, y: -5, z: 0 }, { x: 0, y: 4, z: 0 });
  assert.ok(Math.abs(drop.a - drop.b) < 1e-9);
});

test('touching the line is in: a centre beyond the line whose mark still touches it', () => {
  // the baseline: centre 3.5 cm beyond the outer edge (the line judge: out),
  // the skid mark reaches back over the line (the review: in)
  const r = reviewBounce({ x: 1, z: -HL - 0.035, vin: V_IN, vout: V_OUT }, FAR_HALF);
  assert.equal(r.called, 'OUT');
  assert.equal(r.in, true);
  assert.equal(r.overturned, true);
  assert.equal(r.line.name, 'baseline');
  // the sideline, the ball travelling along it: only the half-width counts
  const fp = footprint(0, 0, V_IN, V_OUT);
  const at = (dx) => footprintGap(footprint(SH + dx, -9, V_IN, V_OUT), FAR_HALF);
  assert.ok(Math.abs(at(fp.b)) < 2e-4, `edge exactly on the line: gap ${at(fp.b)}`);
  assert.ok(at(fp.b - 0.001) > 0, '1 mm overlap: in');
  assert.ok(at(fp.b + 0.001) < 0, '1 mm short of the line: out');
  assert.ok(Math.abs(at(fp.b + 0.007) + 0.007) < 3e-4, 'the gap is the distance to the line');
  // just wide of a sideline: called in (inside the 3 cm allowance), shown out
  const wide = reviewBounce({ x: SH + 0.027, z: -9, vin: V_IN, vout: V_OUT }, FAR_HALF);
  assert.equal(wide.called, 'IN');
  assert.equal(wide.in, false);
  assert.equal(wide.overturned, true);
  // a centre inside the court is always in, with the mark over the line
  assert.ok(footprintGap(footprint(SH - 0.001, -9, V_IN, V_OUT), FAR_HALF) > fp.b);
});

test('a clear winner: the receiver could not have reached the ball', () => {
  const vout = { x: 0, y: 5, z: -14 };
  assert.equal(clearWinner(SH - 0.2, -HL, vout, SH - 0.5, -HL - 1), false, 'right there');
  assert.equal(clearWinner(SH - 0.2, -HL + 2, vout, -SH, -HL - 1), true, 'the far corner');
  // a serve down the T with the receiver out wide
  assert.equal(clearWinner(-0.1, -6.4, { x: 0, y: 6, z: -22 }, -4.6, -12), true);
  assert.equal(clearWinner(-0.1, -6.4, { x: 0, y: 6, z: -22 }, -0.4, -12), false);
});

// ----------------------------------------------------------- the trail --

test('ball trail: a ring in one Float32Array, time order kept, windows copied out', () => {
  const tr = new BallTrail(8);
  const data = tr.data;
  assert.ok(Number.isNaN(tr.oldest));
  for (let i = 0; i < 12; i++) tr.push(i * 0.1, i, i * 2, -i);
  assert.equal(tr.data, data, 'never reallocated');
  assert.equal(tr.count, 8);
  assert.ok(Math.abs(tr.oldest - 0.4) < 1e-6 && Math.abs(tr.newest - 1.1) < 1e-6);
  const clip = makeClip(16);
  assert.equal(tr.copyWindow(0.55, 0.95, clip), 4);
  assert.deepEqual(Array.from(clip.data.slice(0, 8)).map((v) => Math.round(v * 10) / 10), [0.6, 6, 12, -6, 0.7, 7, 14, -7]);
  // a sample at or before the newest replaces it (a bounce inserted in the frame)
  tr.push(1.05, 99, 0.0335, -50);
  assert.ok(Math.abs(tr.newest - 1.05) < 1e-6);
  assert.equal(tr.copyWindow(1.0, 2.0, clip), 2);
  assert.equal(clip.data[5], 99);
  // time went back a long way (a new match): start over
  tr.push(0.1, 0, 1, 0);
  assert.equal(tr.count, 1);
  // a synthetic clip: the bounce is a sample, at the ball's radius
  const s = syntheticClip(makeClip(64), { x: 1, z: -11, vin: V_IN, vout: V_OUT }, 1, 0.3, 48);
  assert.equal(s.n, 48);
  assert.ok(s.valid && s.by === BALL.radius);
  assert.ok(s.data[4 * 47] > 0.29 && s.data[0] === -1);
});

test('ball trail: push and copyWindow allocate nothing', () => {
  const script = `
    import { BallTrail, makeClip } from './src/game/review.js';
    const tr = new BallTrail(256);
    const clip = makeClip(256);
    // whole numbers (a tick count for the clock): a fractional double passed
    // to a call is boxed by the caller (16 B), which is the harness, not push()
    const loop = (n, t) => { for (let i = 0; i < n; i++) { t++; tr.push(t, i & 7, i & 15, -(i & 31)); if ((i & 255) === 0) tr.copyWindow(t - 192, t, clip); } return t; };
    let t = loop(200000, 0);
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      gc();
      const a = process.memoryUsage().heapUsed;
      t = loop(300000, t);
      const b = process.memoryUsage().heapUsed;
      best = Math.min(best, (b - a) / 300000);
    }
    console.log(JSON.stringify({ perPush: best }));
  `;
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.perPush < 2, `push allocates ${r.perPush.toFixed(2)} B per sample`);
});

// ------------------------------------------------------ the challenges --

// A match against the CPU with challenges on; the CPU never challenges
// unless a test says so.
function matchGame(opts = {}) {
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR, challenges: true, ...opts });
  game.review.rng = () => 0.999;
  return game;
}

// A line call as the referee would make it: the noted first bounce, then
// the game's own _decide. Returns the events it emitted.
function call(game, { hitter = NEAR, serve = false, serveNumber = 1, server = game.server, serveSide = game.serveSide, x, z, vin = V_IN, vout = V_OUT, d, rally = 3, receiver = null }) {
  const n = game.review.noted;
  Object.assign(n, { valid: true, x, y: BALL.radius, z, hitter, serve, serveNumber, server, serveSide, rally, time: game.time });
  Object.assign(n.vin, vin);
  Object.assign(n.vout, vout);
  Object.assign(n.near, { x: 0, z: HL });
  Object.assign(n.far, { x: 0, z: -HL });
  if (receiver) Object.assign(hitter === NEAR ? n.far : n.near, receiver);
  game.state = 'live';
  game.serveNumber = serveNumber;
  game.referee = { rallyLength: rally };
  game.events.length = 0;
  const region = serve ? callRegion({ service: { server, serveSide } }) : callRegion({ side: hitter === NEAR ? FAR : NEAR });
  game._decide(d, null, judgedMargin(x, z, region));
  return game.events.slice();
}

// Run the review's clock (the game's 'pointOver' frames) for `s` seconds.
function wait(game, s, dt = 1 / 72) {
  const evs = [];
  for (let t = 0; t < s; t += dt) {
    game.events.length = 0;
    game.stateTime += dt;
    game.review.update(dt);
    evs.push(...game.events);
  }
  return evs;
}
const OUT_POINT = { type: 'point', winner: FAR, reason: 'out', call: 'OUT' };
const of = (evs, type) => evs.filter((e) => e.type === type);
const pts = (game) => [game.score.points.near, game.score.points.far];

test('challenges are offered only for close calls against you, while you have some', () => {
  const game = matchGame();
  // your baseline ball, centre 3.5 cm beyond: called out, offered
  let evs = call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  const offer = of(evs, 'challengeOffer')[0];
  assert.ok(offer, 'offered');
  assert.deepEqual([offer.by, offer.human, offer.seconds, offer.left, offer.call, offer.line], [NEAR, true, REVIEW.offer, 3, 'OUT', 'baseline']);
  assert.equal(of(evs, 'call')[0].text, 'OUT', 'the call is made at once');
  assert.deepEqual(pts(game), [0, 0], 'the score waits for the challenge');
  assert.equal(game.review.busy, true);
  assert.equal(game.challenge(FAR), false, 'not their call to challenge');
  // nobody challenges: the call stands, the point is scored when the offer runs out
  evs = wait(game, REVIEW.offer + 0.05);
  assert.equal(game.review.busy, false);
  assert.deepEqual(pts(game), [0, 1]);
  assert.equal(of(evs, 'challenge').length, 0);
  assert.equal(game.challengesLeft(NEAR), 3);
  // 15 cm out: no offer, scored at once
  evs = call(game, { x: 1, z: -HL - 0.18, d: OUT_POINT });
  assert.equal(of(evs, 'challengeOffer').length, 0);
  assert.deepEqual(pts(game), [0, 2]);
  // challenges off: the same call is scored at once
  game.configure({ challenges: false });
  evs = call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  assert.equal(of(evs, 'challengeOffer').length, 0);
  assert.deepEqual(pts(game), [0, 3]);
  assert.equal(game.challengesLeft(NEAR), null);
});

test('overturned OUT call: the point is replayed from a first serve, unless it was a clear winner', () => {
  const game = matchGame();
  call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT, receiver: { x: 0.8, z: -HL - 1 } });
  assert.equal(game.challenge(NEAR), true);
  assert.equal(game.challenge(NEAR), true, 'a second press skips the replay to the verdict');
  const evs = wait(game, 0.1);
  const rv = of(evs, 'review')[0];
  assert.ok(rv, 'the verdict');
  assert.deepEqual([rv.in, rv.overturned, rv.outcome, rv.left, rv.called, rv.line], [true, true, 'replay', 3, 'OUT', 'baseline']);
  assert.equal(of(evs, 'call')[0].text, 'IN');
  assert.match(of(evs, 'call')[0].sub, /CLIPS THE LINE · OVERTURNED/);
  assert.deepEqual(pts(game), [0, 0], 'nobody scores');
  assert.equal(game._next, 'point');
  assert.equal(game.serveNumber, 1);
  assert.deepEqual([game.review.made.near, game.review.won.near, game.challengesLeft(NEAR)], [1, 1, 3], 'a correct challenge is free');
  // the receiver stood at the far corner: a clear winner, awarded
  call(game, { x: 3.6, z: -HL - 0.035, d: OUT_POINT, receiver: { x: -SH, z: -HL - 1 } });
  game.challenge(NEAR);
  const award = of(wait(game, REVIEW.reveal + 0.1), 'review')[0];
  assert.equal(award.outcome, 'award');
  assert.deepEqual(pts(game), [1, 0], 'the hitter wins it');
});

test('overturned IN call: the right call is applied (out, fault + second serve, double fault)', () => {
  const game = matchGame();
  // their winner just wide of your sideline: called in, shown out
  const vin = { x: 0, y: -7, z: 20 };
  const vout = { x: 0, y: 5, z: 14 };
  let evs = call(game, { hitter: FAR, x: -SH - 0.027, z: 9, vin, vout, d: { type: 'point', winner: FAR, reason: 'winner', call: '' } });
  assert.equal(of(evs, 'challengeOffer')[0].call, 'IN');
  game.challenge(NEAR);
  evs = wait(game, REVIEW.reveal + 0.1);
  assert.equal(of(evs, 'review')[0].outcome, 'corrected');
  const fixed = of(evs, 'decision')[0];
  assert.equal(fixed.corrected, true);
  assert.deepEqual([fixed.decision.winner, fixed.decision.reason], [NEAR, 'out']);
  assert.deepEqual(pts(game), [1, 0]);
  // their first serve, an "ace" just wide: a fault, and the second serve follows
  const svin = { x: 0, y: -9, z: 30 };
  const svout = { x: 0, y: 6, z: 21 };
  const ace = { type: 'point', winner: FAR, reason: 'ace', call: '' };
  call(game, { hitter: FAR, serve: true, serveNumber: 1, server: FAR, serveSide: 'deuce', x: SH + 0.028, z: 5, vin: svin, vout: svout, d: ace, rally: 1 });
  game.challenge(NEAR);
  evs = wait(game, REVIEW.reveal + 0.1);
  assert.equal(of(evs, 'decision')[0].decision.type, 'fault');
  assert.deepEqual([game._next, game.serveNumber], ['second', 2]);
  assert.deepEqual(pts(game), [1, 0]);
  // ... and on a second serve: a double fault
  call(game, { hitter: FAR, serve: true, serveNumber: 2, server: FAR, serveSide: 'deuce', x: SH + 0.028, z: 5, vin: svin, vout: svout, d: ace, rally: 1 });
  game.challenge(NEAR);
  evs = wait(game, REVIEW.reveal + 0.1);
  assert.equal(of(evs, 'decision')[0].decision.reason, 'double-fault');
  assert.deepEqual(pts(game), [2, 0]);
});

test('your serve called a fault but shown in: replayed with a first serve, the fault taken back', () => {
  const game = matchGame();
  const serve = { hitter: NEAR, serve: true, serveNumber: 1, server: NEAR, serveSide: 'deuce', x: -2, z: -COURT.serviceLine - 0.035, vin: { x: 0.5, y: -9, z: -30 }, vout: { x: 0.5, y: 6, z: -21 }, d: { type: 'fault', reason: 'out', call: 'FAULT' }, rally: 1 };
  const evs = call(game, { ...serve, receiver: { x: -2, z: -12 } });
  assert.equal(of(evs, 'challengeOffer')[0].line, 'service line');
  assert.equal(game.stats.faults, 1);
  assert.equal(game.serveNumber, 2, 'the fault stands until the review');
  game.challenge(NEAR);
  const rv = of(wait(game, REVIEW.reveal + 0.1), 'review')[0];
  assert.equal(rv.outcome, 'replay');
  assert.deepEqual([game.stats.faults, game.serveNumber, game._next], [0, 1, 'point']);
  // the receiver far out wide: an ace
  call(game, { ...serve, receiver: { x: 4, z: -12 } });
  game.challenge(NEAR);
  assert.equal(of(wait(game, REVIEW.reveal + 0.1), 'review')[0].outcome, 'award');
  assert.deepEqual(pts(game), [1, 0]);
});

test('three incorrect challenges per set, one more in a tiebreak; a new set starts afresh', () => {
  const game = matchGame();
  // really out: centre 3.5 cm wide of a sideline, the ball travelling along it
  const wrong = () => {
    call(game, { x: SH + 0.035, z: -9, d: OUT_POINT });
    if (!game.challenge(NEAR)) return null;
    return of(wait(game, REVIEW.reveal + 0.1), 'review')[0];
  };
  for (let k = 2; k >= 0; k--) {
    const rv = wrong();
    assert.deepEqual([rv.outcome, rv.overturned, rv.in, rv.left], ['stands', false, false, k]);
    assert.ok(rv.mm >= 1);
  }
  assert.equal(game.challengesLeft(NEAR), 0);
  const evs = call(game, { x: SH + 0.035, z: -9, d: OUT_POINT });
  assert.equal(of(evs, 'challengeOffer').length, 0, 'none left: no offer, the point is scored');
  assert.equal(game.review.busy, false);
  game.score.isTiebreak = true;
  assert.equal(game.challengesLeft(NEAR), 1, 'a tiebreak adds one');
  game.score.isTiebreak = false;
  game.score.completedSets.push([6, 4]);
  assert.equal(game.challengesLeft(NEAR), 3, 'unused or not, they reset each set');
  assert.equal(game.challengesLeft(FAR), 3);
  game.restart();
  assert.deepEqual([game.review.made.near, game.challengesLeft(NEAR)], [0, 3]);
});

test("the CPU challenges very close calls on its own generator; you can't take its offer", () => {
  const game = matchGame();
  let calls = 0;
  const rng = game.rng;
  game.rng = (...a) => {
    calls++;
    return rng(...a);
  };
  game.review.rng = () => 0; // always
  const theirs = { hitter: FAR, x: 1, z: HL + 0.035, vin: { x: 0, y: -7, z: 20 }, vout: { x: 0, y: 5, z: 14 }, d: { type: 'point', winner: NEAR, reason: 'out', call: 'OUT' } };
  let evs = call(game, theirs);
  const offer = of(evs, 'challengeOffer')[0];
  assert.deepEqual([offer.by, offer.human], [FAR, false]);
  assert.ok(offer.seconds >= REVIEW.aiThink[0] && offer.seconds <= REVIEW.aiThink[1]);
  assert.equal(game.challenge(NEAR), false);
  evs = wait(game, REVIEW.aiThink[1] + 0.05);
  assert.equal(of(evs, 'challenge')[0].by, FAR);
  assert.match(of(evs, 'say')[0].text, /challenging\. The ball was called out on the baseline\./);
  evs = wait(game, REVIEW.reveal);
  assert.equal(of(evs, 'review')[0].outcome, 'replay');
  // 9.5 cm out (6.5 cm past the line judge's allowance): beyond its window, it never challenges
  evs = call(game, { ...theirs, z: HL + 0.095 });
  assert.equal(of(evs, 'challengeOffer').length, 1);
  evs = wait(game, REVIEW.offer + 0.1);
  assert.equal(of(evs, 'challenge').length, 0);
  assert.deepEqual(pts(game), [1, 0]);
  assert.equal(calls, 0, "the game's own generator was never touched");
});

test('Easy play style: a simple prompt inside the usual pause; no CPU challenges, no automatic replays', () => {
  // the pause a point has with challenges off
  const plain = matchGame({ challenges: false });
  call(plain, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  const usual = plain._overTime;
  const game = matchGame({ autoReplay: true });
  game.assist = 'easy'; // the Easy play style (game.assist), whatever else it changes
  game.review.rng = () => 0; // the CPU would always challenge
  let evs = call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  const offer = of(evs, 'challengeOffer')[0];
  assert.deepEqual([offer.human, offer.simple, offer.seconds], [true, true, REVIEW.easyOffer]);
  assert.ok(REVIEW.easyOffer < usual, 'the offer runs inside the usual pause');
  evs = wait(game, REVIEW.easyOffer + 0.05);
  assert.equal(game.review.busy, false);
  assert.deepEqual(pts(game), [0, 1]);
  assert.equal(game._overTime, usual, 'not one moment longer than without challenges');
  assert.equal(of(evs, 'challenge').length, 0, 'no automatic replay');
  // the CPU's close call: no offer, scored at once
  evs = call(game, { hitter: FAR, x: 1, z: HL + 0.035, vin: { x: 0, y: -7, z: 20 }, vout: { x: 0, y: 5, z: 14 }, d: { type: 'point', winner: NEAR, reason: 'out', call: 'OUT' } });
  assert.equal(of(evs, 'challengeOffer').length, 0);
  assert.equal(game.review.busy, false);
  assert.deepEqual(pts(game), [1, 1]);
  // a fault on your serve: the second serve comes when it would have
  const serve = { hitter: NEAR, serve: true, serveNumber: 1, server: NEAR, serveSide: 'deuce', x: -2, z: -COURT.serviceLine - 0.035, vin: { x: 0.5, y: -9, z: -30 }, vout: { x: 0.5, y: 6, z: -21 }, d: { type: 'fault', reason: 'out', call: 'FAULT' }, rally: 1 };
  call(game, serve);
  const faultPause = game._overTime;
  wait(game, REVIEW.easyOffer + 0.05);
  assert.ok(game._overTime <= Math.max(faultPause, game.stateTime) + 1e-9);
  // pressing A / X in time still challenges (and then the replay plays), but
  // not a press at once: that was meant for something else (B8)
  call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  assert.equal(game.challenge(NEAR), false, 'a press before the prompt could be read is not a challenge');
  wait(game, REVIEW.easyMinPress + 0.02);
  assert.equal(game.challenge(NEAR), true);
  assert.equal(of(wait(game, REVIEW.reveal + 0.1), 'review').length, 1);
  assert.ok(REVIEW.easyMinPress >= MIN_HOLD + 0.25 - 1e-9 && REVIEW.easyMinPress < REVIEW.easyOffer - 0.5, 'at least 0.25 s after the prompt shows, with time left to press');
});

test('"Replay close calls": an unchallenged very close call is shown, and stands', () => {
  const game = matchGame({ autoReplay: true });
  call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  let evs = wait(game, REVIEW.offer + 0.05);
  const ch = of(evs, 'challenge')[0];
  assert.deepEqual([ch.auto, ch.in], [true, true]);
  evs = wait(game, REVIEW.reveal + 0.05);
  const rv = of(evs, 'review')[0];
  assert.deepEqual([rv.outcome, rv.overturned], ['shown', false]);
  assert.match(of(evs, 'call')[0].sub, /NOT CHALLENGED/);
  assert.deepEqual(pts(game), [0, 1], 'the call stands whatever it shows');
  assert.equal(game.review.made.near, 0);
});

test('with challenges on and nobody challenging, the same shots and the same score', () => {
  // two CPU players: the CPU's challenge choices are the only difference.
  // An offer holds the point (the umpire waits for a challenge), so the
  // players stand a little longer before the next serve; up to then play is
  // bit-identical and the held point is scored as it was called.
  const run = (challenges, seed) => {
    const game = new TennisGame({ seed, sets: 1, nearPlayer: 'ai', difficulty: 'pro', challenges });
    game.review.rng = () => 0.999;
    const shots = [];
    const scores = [];
    let firstOffer = -1;
    for (let i = 0; i < 72 * 400 && (firstOffer < 0 || scores.length <= firstOffer); i++) {
      game.step(1 / 72);
      for (const e of game.events) {
        if (e.type === 'decision') shots.push(`${e.decision.type}|${e.decision.reason}|${e.decision.winner}|${e.rallyLength}`);
        else if (e.type === 'hit') shots.push(`H${e.by}|${e.position.x}|${e.position.z}|${e.speed}`);
        else if (e.type === 'score') scores.push(JSON.stringify(e.snapshot));
        else if (e.type === 'challengeOffer' && firstOffer < 0) firstOffer = scores.length;
      }
      game.events.length = 0;
    }
    return { shots, scores, firstOffer };
  };
  // the first of a few seeds with a call close enough to challenge (the
  // opponents' play changes as they are tuned; any such run shows it)
  let on = null;
  let seed = 0;
  for (seed of [3, 1, 6, 8, 2, 5]) {
    on = run(true, seed);
    if (on.firstOffer >= 0 && on.shots.length > 20) break; // (and late enough to show something)
  }
  assert.ok(on.firstOffer >= 0, 'a call close enough to challenge');
  const off = run(false, seed);
  assert.deepEqual(on.shots, off.shots.slice(0, on.shots.length), 'every shot and decision up to the held point');
  assert.ok(on.shots.length > 20);
  assert.deepEqual(on.scores, off.scores.slice(0, on.scores.length), 'the held point scored as called');
  assert.equal(on.scores.length, on.firstOffer + 1);
});

// ---------------------------------------------------------- match stats --

test('match stats: an overturned call takes its decision back', () => {
  const ms = new MatchStats();
  const game = { mode: 'match', score: { isBreakPoint: false } };
  ms.onEvent({ type: 'serveReady' }, game);
  ms.onEvent({ type: 'decision', decision: { type: 'point', winner: FAR, reason: 'out', call: 'OUT' }, server: NEAR, serveNumber: 1, rallyLength: 5 }, game);
  const after = ms.near.points + ms.far.points;
  assert.equal(after, 1);
  ms.onEvent({ type: 'challenge', by: NEAR, auto: false }, game);
  ms.onEvent({ type: 'review', by: NEAR, auto: false, overturned: true, outcome: 'replay', serveNumber: 1, server: NEAR }, game);
  assert.equal(ms.near.points + ms.far.points, 0, 'replayed: nobody won it');
  assert.deepEqual(ms.challenges.near, { made: 1, won: 1 });
  const row = ms.rows().find((r) => r[0] === 'Challenges won');
  assert.ok(row, 'a row once anyone challenged');
  assert.equal(row[1], '1/1');
  // a corrected decision counts as its own
  ms.onEvent({ type: 'decision', decision: { type: 'point', winner: NEAR, reason: 'out', call: 'OUT' }, server: NEAR, serveNumber: 1, rallyLength: 5, corrected: true }, game);
  assert.equal(ms.near.points, 1);
  ms.reset();
  assert.deepEqual(ms.challenges.near, { made: 0, won: 0 });
  assert.equal(ms.rows().find((r) => r[0] === 'Challenges won'), undefined);
});

// ---------------------------------------------------------- the replay --

function fakeRenderer() {
  const r = {
    xr: { enabled: true },
    target: null,
    draws: 0,
    inits: 0,
    xrDuringDraw: [],
    getRenderTarget: () => r.target,
    setRenderTarget: (t) => {
      r.target = t;
    },
    initRenderTarget: () => {
      r.inits++;
    },
    render: (scene, camera) => {
      r.draws++;
      r.xrDuringDraw.push(r.xr.enabled);
      r.lastScene = scene;
      r.lastCamera = camera;
    },
  };
  return r;
}

function challengeEvent(over = {}) {
  const region = callRegion({ side: FAR });
  const b = { x: 1, y: BALL.radius, z: -HL - 0.035, vin: { ...V_IN }, vout: { ...V_OUT }, time: 10 };
  const r = reviewBounce(b, region);
  return { type: 'challenge', by: NEAR, auto: false, human: true, called: 'OUT', serve: false, line: r.line.name, bounce: b, footprint: { ...r.fp }, region, lineEdge: { ...r.line }, in: r.in, gap: r.gap, reveal: REVIEW.reveal, surface: 'clay', left: 3, ...over };
}

test('the replay: one mesh in its own scene, one panel; hidden and render-free between reviews', () => {
  const hawk = new HawkEye();
  const meshes = (o) => {
    let n = 0;
    o.traverse((c) => {
      if (c.isMesh) n++;
    });
    return n;
  };
  assert.equal(meshes(hawk.scene), 1, 'court, trajectory tube and ball: one draw');
  assert.equal(meshes(hawk.object3D), 1, 'the panel: one draw');
  assert.equal(hawk.object3D.visible, false);
  assert.equal(hawk.rt.width, HAWK.rt.w);
  const r = fakeRenderer();
  hawk.warm(r);
  assert.deepEqual([r.inits, r.draws, hawk.renders, hawk.warmed], [1, 1, 0, true], 'warmGPU: target made, program linked');
  hawk.warm(r);
  assert.equal(r.draws, 1, 'once');
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  // hidden: nothing renders
  for (let i = 0; i < 10; i++) hawk.update(1 / 72, camera, true, r);
  assert.equal(r.draws, 1);
  // a review
  const clip = syntheticClip(makeClip(256), challengeEvent().bounce, HAWK.before, HAWK.after);
  hawk.start(challengeEvent(), clip);
  assert.equal(hawk.object3D.visible, true);
  assert.equal(hawk.info.revealed, false);
  for (let t = 0; t < 1; t += 1 / 72) hawk.update(1 / 72, camera, true, r);
  assert.ok(hawk.renders >= 71 && hawk.renders <= 73, `one render-target pass per frame: ${hawk.renders}`);
  assert.ok(r.xrDuringDraw.every((x) => x === false), 'the replay camera, not the headset');
  assert.equal(r.xr.enabled, true, 'XR restored');
  assert.equal(r.target, null, 'the previous target restored');
  assert.ok(hawk.panelUniforms.uOpacity.value > 0.99);
  // the panel faces you, in front, below the eyes
  const p = hawk.panel.getWorldPosition(new THREE.Vector3());
  assert.ok(p.distanceTo(camera.position) > 1.5 && p.distanceTo(camera.position) < 3, `${p.toArray()}`);
  // the verdict
  hawk.reveal({ in: true, mm: 5, overturned: true });
  assert.equal(hawk.info.revealed, true);
  assert.ok(hawk.t >= REVIEW.reveal, 'an early verdict jumps to the close-up');
  // it holds, fades and goes
  for (let t = 0; t < HAWK.hold + HAWK.fadeOut + 0.1; t += 1 / 72) hawk.update(1 / 72, camera, true, r);
  assert.equal(hawk.active, false);
  assert.equal(hawk.object3D.visible, false);
  const draws = r.draws;
  for (let i = 0; i < 20; i++) hawk.update(1 / 72, camera, true, r);
  assert.equal(r.draws, draws, 'no renders once it is gone');
});

test('the presenter: the replay starts on a challenge, stops for play, and never draws outside one', () => {
  const scoreboard = new THREE.Object3D();
  const world = { scoreboard, update() {}, addBounceMark() {}, cheer() {} };
  const presenter = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const game = matchGame();
  presenter.setGame(game);
  presenter.vr = true;
  const r = fakeRenderer();
  presenter.renderer = r;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  const frame = () => presenter.update(1 / 72, camera, null);
  // a close call, challenged
  call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT, receiver: { x: 0.8, z: -HL - 1 } });
  frame();
  const shown = [presenter.callout.current, ...presenter.callout.queue].filter(Boolean);
  const prompt = shown.find((c) => c.text === 'CHALLENGE?');
  assert.ok(prompt, `the prompt: ${shown.map((c) => c.text)}`);
  assert.match(prompt.sub, /PRESS A \/ X .* 3 LEFT/);
  game.challenge(NEAR);
  frame();
  assert.equal(presenter.hawkEye.active, true);
  assert.equal(presenter.hawkEye.object3D.visible, true);
  const before = r.draws;
  for (let i = 0; i < 36; i++) frame();
  assert.ok(r.draws - before >= 35, 'renders while it shows');
  // play starts again: off at once, no more passes
  game.state = 'toss';
  frame();
  assert.equal(presenter.hawkEye.active, false);
  assert.equal(presenter.hawkEye.object3D.visible, false);
  const after = r.draws;
  for (let i = 0; i < 36; i++) frame();
  assert.equal(r.draws, after);
});

// ------------------------------------------------- round 5 review fixes --

test('a net-cord serve called out but shown in is a let at the same serve number, not an ace (B1)', () => {
  const game = matchGame();
  const serve = { hitter: NEAR, serve: true, server: NEAR, serveSide: 'deuce', x: -2, z: -COURT.serviceLine - 0.035, vin: { x: 0.5, y: -9, z: -30 }, vout: { x: 0.5, y: 6, z: -21 }, rally: 1, receiver: { x: 4, z: -12 } };
  for (const serveNumber of [1, 2]) {
    const d = serveNumber === 1 ? { type: 'fault', reason: 'out', call: 'FAULT' } : { type: 'point', winner: FAR, reason: 'double-fault', call: 'DOUBLE FAULT', detail: 'out' };
    const faults = game.stats.faults;
    const lets = game.stats.lets;
    // the referee saw the tape on the way (letPending), then the bounce: noted as the review would
    game.review.noted.letPending = false;
    const ref = { bounces: 0, lastHitter: NEAR, phase: 'serveFlight', serveNumber, server: NEAR, serveSide: 'deuce', rallyLength: 1, letPending: true };
    game.review.noteBounce({ position: { x: -2, y: BALL.radius, z: -COURT.serviceLine - 0.035 }, velocity: { x: 0.5, y: 6, z: -21 }, velocityIn: { x: 0.5, y: -9, z: -30 } }, ref);
    assert.equal(game.review.noted.letPending, true);
    // the line call (call() keeps the noted letPending)
    const evs = call(game, { ...serve, serveNumber, d });
    assert.ok(of(evs, 'challengeOffer')[0], `serve ${serveNumber}: offered`);
    game.challenge(NEAR);
    const out = wait(game, REVIEW.reveal + 0.1);
    const rv = of(out, 'review')[0];
    assert.equal(rv.outcome, 'let', `serve ${serveNumber}: ${rv.outcome}`);
    assert.deepEqual(pts(game), [0, 0], 'nobody scores');
    assert.deepEqual([game._next, game.serveNumber], ['let', serveNumber], 'the same serve again');
    assert.equal(game.stats.faults, faults, 'the fault taken back (a double fault was never scored)');
    assert.equal(game.stats.lets, lets + 1);
    assert.equal(of(out, 'say')[0].text, 'Call overturned. Let.');
    assert.equal(of(out, 'call').find((c) => c.text === 'LET').sub, serveNumber === 1 ? 'FIRST SERVE' : 'SECOND SERVE');
  }
  // without the tape it is still an ace (the receiver out wide)
  game.review.noted.letPending = false;
  call(game, { ...serve, serveNumber: 1, d: { type: 'fault', reason: 'out', call: 'FAULT' } });
  const servesIn = game.stats.servesIn;
  game.challenge(NEAR);
  assert.equal(of(wait(game, REVIEW.reveal + 0.1), 'review')[0].outcome, 'award');
  assert.equal(game.stats.servesIn, servesIn + 1, 'the ace was a serve in (B6)');
});

test('the line call comes before the challenge prompt, and the prompt goes with the offer (B2)', () => {
  const game = matchGame();
  game.assist = 'easy';
  const evs = call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  const order = evs.filter((e) => e.type === 'call' || e.type === 'challengeOffer').map((e) => (e.type === 'call' ? e.text : 'offer'));
  assert.deepEqual(order, ['OUT', 'offer'], 'the call, then the offer');
  const closed = of(wait(game, REVIEW.easyOffer + 0.05), 'challengeClosed');
  assert.equal(closed.length, 1, 'the offer ran out: the prompt is told to go');
  // the presenter: "CHALLENGE?" replaces "OUT" and leaves when the offer does, or at a challenge
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {} };
  const presenter = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right' } });
  const g2 = matchGame();
  g2.assist = 'easy';
  presenter.setGame(g2);
  presenter.vr = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  const c = presenter.callout;
  const shown = () => [c.current, ...c.queue].filter(Boolean).map((x) => x.text);
  call(g2, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  presenter.update(1 / 72, camera, null);
  assert.deepEqual(shown(), ['OUT', 'CHALLENGE?']);
  // the game runs the offer; the presenter consumes what it emits
  for (let t = 0; t < 1.0; t += 1 / 72) {
    g2.stateTime += 1 / 72;
    g2.review.update(1 / 72);
    presenter.update(1 / 72, camera, null);
  }
  assert.equal(c.current && c.current.text, 'CHALLENGE?', 'the prompt is up for the rest of the offer');
  for (let t = 0; t < REVIEW.easyOffer - 1.0 + 0.1; t += 1 / 72) {
    g2.stateTime += 1 / 72;
    g2.review.update(1 / 72);
    presenter.update(1 / 72, camera, null);
  }
  for (let t = 0; t < 0.4; t += 1 / 72) presenter.update(1 / 72, camera, null);
  assert.ok(!shown().includes('CHALLENGE?'), `gone with the offer: ${shown()}`);
  // a challenge: the prompt goes at once
  call(g2, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  for (let t = 0; t < 0.8; t += 1 / 72) {
    g2.stateTime += 1 / 72;
    g2.review.update(1 / 72);
    presenter.update(1 / 72, camera, null);
  }
  assert.ok(g2.challenge(NEAR));
  presenter.update(1 / 72, camera, null);
  for (let t = 0; t < 0.4; t += 1 / 72) presenter.update(1 / 72, camera, null);
  assert.ok(!shown().includes('CHALLENGE?'), `gone at the challenge: ${shown()}`);
});

test('an overturned call says it once; the score bug drops its pips when challenges go off (B4, B7)', () => {
  const game = matchGame();
  const vin = { x: 0, y: -7, z: 20 };
  const vout = { x: 0, y: 5, z: 14 };
  call(game, { hitter: FAR, x: -SH - 0.027, z: 9, vin, vout, d: { type: 'point', winner: FAR, reason: 'winner', call: '' } });
  game.challenge(NEAR);
  const says = of(wait(game, REVIEW.reveal + 0.1), 'say').map((e) => e.text);
  assert.equal(says.length, 1, `${says}`);
  assert.match(says[0], /^Call overturned\. Point, /);
  // the pips
  assert.ok(Number.isFinite(game.board.chNear));
  game.configure({ challenges: false });
  assert.equal(game.board.chNear, null);
  assert.equal(game.board.chFar, null);
  game.configure({ challenges: true });
  game.configure({ mode: 'rally' });
  assert.equal(game.board.chNear, null, 'practice has no pips either');
});

test('match stats: a double fault overturned to a replay counts the first serve once (B6)', () => {
  const ms = new MatchStats();
  const game = { mode: 'match', score: { isBreakPoint: false } };
  ms.onEvent({ type: 'serveReady' }, game);
  ms.onEvent({ type: 'serveSpeed', by: NEAR, kmh: 120, serveNumber: 1 }, game);
  ms.onEvent({ type: 'decision', decision: { type: 'fault', reason: 'out' }, server: NEAR, serveNumber: 1, rallyLength: 1 }, game);
  ms.onEvent({ type: 'serveSpeed', by: NEAR, kmh: 100, serveNumber: 2 }, game);
  ms.onEvent({ type: 'decision', decision: { type: 'point', winner: FAR, reason: 'double-fault' }, server: NEAR, serveNumber: 2, rallyLength: 1 }, game);
  ms.onEvent({ type: 'challenge', by: NEAR, auto: false }, game);
  ms.onEvent({ type: 'review', by: NEAR, auto: false, overturned: true, outcome: 'replay', serveNumber: 2, server: NEAR }, game);
  // the replay: a first serve, in
  ms.onEvent({ type: 'serveSpeed', by: NEAR, kmh: 120, serveNumber: 1 }, game);
  assert.deepEqual([ms.near.firstServes, ms.near.firstFaults, ms.near.doubleFaults, ms.far.points], [1, 0, 0, 0]);
  assert.equal(ms.firstInText(NEAR), '100%');
  // an overturned first-serve fault that becomes a let: replayed, counted once
  const m2 = new MatchStats();
  m2.onEvent({ type: 'serveSpeed', by: NEAR, kmh: 120, serveNumber: 1 }, game);
  m2.onEvent({ type: 'decision', decision: { type: 'fault', reason: 'out' }, server: NEAR, serveNumber: 1, rallyLength: 1 }, game);
  m2.onEvent({ type: 'review', by: NEAR, auto: false, overturned: true, outcome: 'let', serveNumber: 1, server: NEAR }, game);
  m2.onEvent({ type: 'serveSpeed', by: NEAR, kmh: 120, serveNumber: 1 }, game);
  assert.deepEqual([m2.near.firstServes, m2.near.firstFaults], [1, 0]);
});

test('round 8 integration (review B10): on Easy a tap of A / X during the offer declines it and skips the wait; it never challenges', () => {
  const game = matchGame();
  game.assist = 'easy';
  call(game, { x: 1, z: -HL - 0.035, d: OUT_POINT });
  assert.equal(game.review.phase, 'offer');
  const left = game.review.left(NEAR);
  wait(game, 0.3);
  game.events.length = 0;
  game.skip(true);
  assert.notEqual(game.review.phase, 'offer', 'declined');
  assert.notEqual(game.review.phase, 'review', 'not a challenge');
  assert.equal(game.review.left(NEAR), left, 'no challenge used');
  assert.equal(of(game.events, 'challengeClosed').length, 1, 'the prompt goes');
  assert.ok(game.stateTime >= game._overTime, 'the wait skipped');
});
