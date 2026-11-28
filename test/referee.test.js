import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Referee, isIn, serviceBox, LINE_TOLERANCE } from '../src/game/referee.js';
import { NEAR, FAR, COURT } from '../src/core/constants.js';

const p = (x, z) => ({ x, y: 0, z });

// A referee with the serve already struck.
function served(server = NEAR, serveSide = 'deuce', serveNumber = 1) {
  const r = new Referee({ server, serveSide, serveNumber });
  assert.equal(r.onHit(server), null);
  return r;
}
// Middle of the correct service box for a serve.
function boxCentre(server, serveSide) {
  const b = serviceBox(server, serveSide);
  return p((b.xMin + b.xMax) / 2, (b.zMin + b.zMax) / 2);
}

test('service box geometry: deuce court is the server\'s right, target diagonal', () => {
  const half = COURT.lineWidth / 2;
  assert.deepEqual(serviceBox(NEAR, 'deuce'), { xMin: -COURT.singlesHalf, xMax: half, zMin: -6.4, zMax: 0 });
  assert.deepEqual(serviceBox(NEAR, 'ad'), { xMin: -half, xMax: COURT.singlesHalf, zMin: -6.4, zMax: 0 });
  assert.deepEqual(serviceBox(FAR, 'deuce'), { xMin: -half, xMax: COURT.singlesHalf, zMin: 0, zMax: 6.4 });
  assert.deepEqual(serviceBox(FAR, 'ad'), { xMin: -COURT.singlesHalf, xMax: half, zMin: 0, zMax: 6.4 });

  const svc = (server, serveSide) => ({ service: { server, serveSide } });
  assert.equal(isIn(p(-2, -3), svc(NEAR, 'deuce')), true);
  assert.equal(isIn(p(2, -3), svc(NEAR, 'deuce')), false, 'wrong box');
  assert.equal(isIn(p(-2, 3), svc(NEAR, 'deuce')), false, 'own side');
  assert.equal(isIn(p(2, -3), svc(NEAR, 'ad')), true);
  assert.equal(isIn(p(2, 3), svc(FAR, 'deuce')), true);
  assert.equal(isIn(p(-2, 3), svc(FAR, 'deuce')), false);
  assert.equal(isIn(p(-2, 3), svc(FAR, 'ad')), true);
  assert.equal(isIn(p(-2, -3), svc(FAR, 'ad')), false);
});

test('line balls: in by the tolerance, just out beyond it', () => {
  const svc = { service: { server: NEAR, serveSide: 'deuce' } };
  const t = LINE_TOLERANCE;
  assert.equal(t, 0.03);
  // service line (outer edge at 6.40)
  assert.equal(isIn(p(-2, -6.4), svc), true);
  assert.equal(isIn(p(-2, -(6.4 + t - 0.001)), svc), true, 'footprint clips the line');
  assert.equal(isIn(p(-2, -(6.4 + t + 0.002)), svc), false, 'just long');
  // singles sideline
  assert.equal(isIn(p(-(COURT.singlesHalf + t - 0.001), -3), svc), true);
  assert.equal(isIn(p(-(COURT.singlesHalf + t + 0.002), -3), svc), false, 'just wide');
  // centre service line: half its width + tolerance belongs to each box
  assert.equal(isIn(p(0.05, -3), svc), true);
  assert.equal(isIn(p(0.025 + t + 0.002, -3), svc), false);
  // the net edge has no tolerance
  assert.equal(isIn(p(-2, 0), svc), false, 'under the net is not over');
  // whole-court checks
  assert.equal(isIn(p(0, -(COURT.halfLength + t - 0.001)), { side: FAR }), true, 'baseline');
  assert.equal(isIn(p(0, -(COURT.halfLength + t + 0.002)), { side: FAR }), false, 'long');
  assert.equal(isIn(p(5, -8), { side: FAR }), false, 'doubles alley is out');
  assert.equal(isIn(p(1, 8), { side: FAR }), false, 'wrong half');
  assert.equal(isIn(p(1, 8)), true, 'any half when no side is given');
});

test('ace: serve lands in and bounces again untouched', () => {
  const r = served(NEAR, 'deuce');
  assert.equal(r.phase, 'serveFlight');
  assert.equal(r.rallyLength, 1);
  assert.equal(r.onBounce(boxCentre(NEAR, 'deuce')), null);
  assert.equal(r.phase, 'rally');
  assert.equal(r.isServeInPlay, true);
  assert.equal(r.bounces, 1);
  assert.equal(r.lastHitter, NEAR);
  const d = r.onBounce(p(-3, -10));
  assert.deepEqual(d, { type: 'point', winner: NEAR, reason: 'ace', call: '', detail: 'double-bounce' });
  assert.equal(r.phase, 'over');
  assert.equal(r.onBounce(p(0, -12)), null, 'ignored after the decision');
  assert.equal(r.onHit(FAR), null);
});

test('ace into the back wall, for the far server on the ad side', () => {
  const r = served(FAR, 'ad');
  assert.equal(r.onBounce(p(-2, 5)), null);
  const d = r.onWall();
  assert.equal(d.type, 'point');
  assert.equal(d.winner, FAR);
  assert.equal(d.reason, 'ace');
});

test('first-serve faults: long, wide, wrong box, net', () => {
  let d = served().onBounce(p(-2, -7));
  assert.deepEqual(d, { type: 'fault', reason: 'out', call: 'FAULT' }, 'long');
  d = served().onBounce(p(-4.3, -3));
  assert.equal(d.reason, 'out', 'wide');
  d = served(NEAR, 'deuce').onBounce(p(2, -3));
  assert.equal(d.reason, 'out', 'wrong box');
  // into the net mesh, drops on the server's own side
  const r = served();
  assert.equal(r.onNet('mesh'), null);
  d = r.onBounce(p(-1, 0.3));
  assert.deepEqual(d, { type: 'fault', reason: 'net', call: 'FAULT' });
  // short serve that never reaches the net
  d = served(FAR, 'deuce').onBounce(p(1, -2));
  assert.equal(d.reason, 'net');
  // no bounce at all: straight into the wall
  d = served().onWall();
  assert.equal(d.type, 'fault');
  assert.equal(d.reason, 'out');
});

test('second-serve fault is a double fault for the receiver', () => {
  const d = served(NEAR, 'ad', 2).onBounce(p(2, -7));
  assert.equal(d.type, 'point');
  assert.equal(d.winner, FAR);
  assert.equal(d.reason, 'double-fault');
  assert.equal(d.call, 'DOUBLE FAULT');
  const r = served(FAR, 'deuce', 2);
  r.onNet('mesh');
  const d2 = r.onRest();
  assert.equal(d2.winner, NEAR);
  assert.equal(d2.reason, 'double-fault');
  assert.equal(d2.detail, 'net');
});

test('let: net-cord serve that lands in; net-cord fault is still a fault', () => {
  let r = served(NEAR, 'deuce', 2);
  assert.equal(r.onNet('tape'), null);
  assert.deepEqual(r.onBounce(boxCentre(NEAR, 'deuce')), { type: 'let', reason: 'net-cord', call: 'LET' });
  assert.equal(r.phase, 'over');
  r = served();
  r.onNet('tape');
  assert.equal(r.onBounce(p(-2, -8)).type, 'fault');
  assert.equal(r.decision.reason, 'out');
});

test('before the serve is struck the referee ignores the ball', () => {
  const r = new Referee({ server: NEAR, serveSide: 'deuce' });
  assert.equal(r.phase, 'serve');
  assert.equal(r.onBounce(p(1, 11)), null, 'dropped toss');
  assert.equal(r.onRest(), null);
  assert.equal(r.onWall(), null);
  assert.equal(r.onHit(FAR), null, 'receiver can\'t start the point');
  assert.equal(r.phase, 'serve');
  assert.equal(r.onHit(NEAR), null);
  assert.equal(r.phase, 'serveFlight');
});

test('volleying the serve loses; server hitting twice is a fault', () => {
  let r = served(NEAR);
  assert.deepEqual(r.onHit(FAR), { type: 'point', winner: NEAR, reason: 'volleyed-serve', call: '' });
  r = served(NEAR);
  assert.equal(r.onHit(NEAR).type, 'fault');
});

test('rally: return, winner, out, net, volley', () => {
  const r = served(NEAR, 'ad');
  r.onBounce(boxCentre(NEAR, 'ad'));
  assert.equal(r.onHit(FAR), null, 'return');
  assert.equal(r.lastHitter, FAR);
  assert.equal(r.bounces, 0);
  assert.equal(r.rallyLength, 2);
  assert.equal(r.onBounce(p(1, 9)), null, 'return lands in');
  assert.equal(r.onHit(NEAR), null);
  assert.equal(r.onNet('tape'), null, 'net cord in a rally plays on');
  assert.equal(r.onBounce(p(-3, -11.9)), null, 'clips the baseline');
  assert.equal(r.onHit(FAR), null);
  assert.equal(r.onHit(NEAR), null, 'volley');
  assert.equal(r.rallyLength, 5);
  const d = r.onBounce(p(4.1, -5));
  assert.equal(d, null, 'volley lands on the sideline');
  const w = r.onBounce(p(5, -9));
  assert.deepEqual(w, { type: 'point', winner: NEAR, reason: 'winner', call: '', detail: 'double-bounce' });

  // rally ball long
  const r2 = served(FAR, 'deuce');
  r2.onBounce(boxCentre(FAR, 'deuce'));
  r2.onHit(NEAR);
  r2.onBounce(p(0, -10));
  r2.onHit(FAR);
  assert.deepEqual(r2.onBounce(p(0, 12.5)), { type: 'point', winner: NEAR, reason: 'out', call: 'OUT' });

  // rally ball into the net, drops on the hitter's side
  const r3 = served(FAR, 'deuce');
  r3.onBounce(boxCentre(FAR, 'deuce'));
  r3.onHit(NEAR);
  r3.onBounce(p(0, -10));
  r3.onHit(FAR);
  r3.onNet('mesh');
  assert.deepEqual(r3.onBounce(p(0, -0.4)), { type: 'point', winner: NEAR, reason: 'net', call: 'NET' });

  // rally ball straight into the wall
  const r4 = served(NEAR);
  r4.onBounce(boxCentre(NEAR, 'deuce'));
  r4.onHit(FAR);
  r4.onBounce(p(0, 8));
  r4.onHit(NEAR);
  assert.deepEqual(r4.onWall(), { type: 'point', winner: FAR, reason: 'out', call: 'OUT' });
});

test('return errors are service winners', () => {
  const r = served(NEAR);
  r.onBounce(boxCentre(NEAR, 'deuce'));
  r.onHit(FAR);
  const d = r.onBounce(p(0, 13));
  assert.deepEqual(d, { type: 'point', winner: NEAR, reason: 'service-winner', call: 'OUT', detail: 'out' });
});

test('double hit and touching your own ball again', () => {
  // receiver hits twice
  const r = served(NEAR);
  r.onBounce(boxCentre(NEAR, 'deuce'));
  r.onHit(FAR);
  assert.deepEqual(r.onHit(FAR), { type: 'point', winner: NEAR, reason: 'double-hit', call: '' });
  // server's good serve bounced, then the server touches it
  const r2 = served(FAR, 'ad');
  r2.onBounce(boxCentre(FAR, 'ad'));
  assert.equal(r2.onHit(FAR).winner, NEAR);
  assert.equal(r2.decision.reason, 'double-hit');
  // a shot that has bounced in the opponent's court touched again by its hitter
  const r3 = served(NEAR);
  r3.onBounce(boxCentre(NEAR, 'deuce'));
  r3.onHit(FAR);
  r3.onBounce(p(0, 8));
  assert.equal(r3.onHit(FAR).reason, 'double-hit');
});

test('wall and rest after a good bounce go to the hitter', () => {
  const r = served(NEAR);
  r.onBounce(boxCentre(NEAR, 'deuce'));
  r.onHit(FAR);
  r.onBounce(p(2, 10));
  assert.deepEqual(r.onWall(), { type: 'point', winner: FAR, reason: 'winner', call: '', detail: 'wall' });
  const r2 = served(NEAR);
  r2.onBounce(boxCentre(NEAR, 'deuce'));
  r2.onHit(FAR);
  r2.onBounce(p(2, 3));
  assert.equal(r2.onRest().winner, FAR);
  // ball caught in the net in a rally
  const r3 = served(NEAR);
  r3.onBounce(boxCentre(NEAR, 'deuce'));
  r3.onHit(FAR);
  r3.onBounce(p(0, 8));
  r3.onHit(NEAR);
  r3.onNet('mesh');
  assert.deepEqual(r3.onRest(), { type: 'point', winner: FAR, reason: 'net', call: 'NET' });
});

test('state exposed to the game and AI', () => {
  const r = new Referee({ server: FAR, serveSide: 'ad', serveNumber: 2 });
  assert.equal(r.server, FAR);
  assert.equal(r.receiver, NEAR);
  assert.equal(r.serveSide, 'ad');
  assert.equal(r.serveNumber, 2);
  assert.equal(r.lastHitter, null);
  assert.equal(r.bounces, 0);
  assert.equal(r.rallyLength, 0);
  assert.equal(r.isServeInPlay, false);
  assert.equal(r.decision, null);
});
