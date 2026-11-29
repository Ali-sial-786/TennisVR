import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchScore } from '../src/game/score.js';
import { NEAR, FAR } from '../src/core/constants.js';

const D = '–';
const types = (events) => events.map((e) => e.type);

// Win `n` points in a row for `side`, returning all events.
function run(score, side, n) {
  const all = [];
  for (let i = 0; i < n; i++) all.push(...score.pointWonBy(side));
  return all;
}
const holdGame = (s) => run(s, s.server, 4);
// Play one game won by `side` 4-0.
const gameTo = (s, side) => run(s, side, 4);

test('a love game: points text, calls and events', () => {
  const s = new MatchScore();
  assert.equal(s.server, NEAR);
  assert.equal(s.serveSide, 'deuce');
  assert.equal(s.pointsText(), `0${D}0`);
  assert.deepEqual(s.pointWonBy(NEAR), []);
  assert.equal(s.pointsText(), `15${D}0`);
  assert.equal(s.callText(), `Fifteen${D}love`);
  assert.equal(s.serveSide, 'ad');
  s.pointWonBy(FAR);
  assert.equal(s.pointsText(), `15${D}15`);
  assert.equal(s.callText(), 'Fifteen all');
  assert.equal(s.serveSide, 'deuce');
  s.pointWonBy(FAR);
  assert.equal(s.pointsText(), `15${D}30`, 'server first');
  assert.equal(s.callText(), `Fifteen${D}thirty`);
  assert.deepEqual(s.snapshot().points, { near: '15', far: '30' });
  s.pointWonBy(NEAR);
  s.pointWonBy(NEAR);
  assert.equal(s.pointsText(), `40${D}30`);
  assert.equal(s.callText(), `Forty${D}thirty`);
  const ev = s.pointWonBy(NEAR);
  assert.deepEqual(types(ev), ['game', 'change-ends'], 'change ends after game 1');
  assert.equal(ev[0].winner, NEAR);
  assert.deepEqual(ev[0].games, [1, 0]);
  assert.equal(ev[0].broken, false);
  assert.equal(s.callText(), 'Game to you');
  assert.equal(s.callText({ near: 'Ana', far: 'Bea' }), 'Game, Ana');
  assert.equal(s.callText({ near: 'You', far: 'Moretti', you: NEAR }), 'Game to you');
  assert.equal(s.server, FAR, 'server alternates');
  assert.equal(s.serveSide, 'deuce');
  assert.equal(s.pointsText(), `0${D}0`);
});

test('deuce and advantage sequence', () => {
  const s = new MatchScore();
  run(s, NEAR, 3);
  assert.deepEqual(run(s, FAR, 2), []);
  const ev = s.pointWonBy(FAR);
  assert.deepEqual(types(ev), ['deuce']);
  assert.equal(s.pointsText(), 'Deuce');
  assert.equal(s.callText(), 'Deuce');
  assert.deepEqual(s.snapshot().points, { near: '40', far: '40' });
  assert.equal(s.serveSide, 'deuce', '6 points played');

  const adv = s.pointWonBy(FAR);
  assert.deepEqual(adv, [{ type: 'advantage', side: FAR }]);
  assert.equal(s.pointsText(), 'Ad Out', 'receiver ahead');
  assert.equal(s.callText(), 'Advantage, Opponent');
  assert.equal(s.callText(FAR), 'Your advantage', 'perspective side');
  assert.equal(s.callText({ near: 'You', far: 'Moretti', you: NEAR }), 'Advantage, Moretti');
  assert.deepEqual(s.snapshot().points, { near: '40', far: 'AD' });
  assert.equal(s.isBreakPoint, true);
  assert.equal(s.serveSide, 'ad');

  assert.deepEqual(types(s.pointWonBy(NEAR)), ['deuce']);
  s.pointWonBy(NEAR);
  assert.equal(s.pointsText(), 'Ad In');
  assert.equal(s.callText({ near: 'Ana' }), 'Advantage, Ana');
  assert.equal(s.gamePointFor, NEAR);
  assert.equal(s.isBreakPoint, false);
  const ev2 = s.pointWonBy(NEAR);
  assert.equal(ev2[0].type, 'game');
  assert.equal(ev2[0].winner, NEAR);
  assert.deepEqual(s.games, { near: 1, far: 0 });
});

test('break of serve is flagged', () => {
  const s = new MatchScore();
  const ev = gameTo(s, FAR);
  assert.equal(ev[0].broken, true);
  assert.equal(ev[0].server, NEAR);
});

test('set won 6-4 with change of ends after odd games', () => {
  const s = new MatchScore({ setsToWin: 2 });
  let changes = 0;
  // games alternate holds: N F N F ... to 4-4, then near wins two
  for (let i = 0; i < 8; i++) {
    const ev = holdGame(s);
    changes += ev.filter((e) => e.type === 'change-ends').length;
  }
  assert.deepEqual(s.games, { near: 4, far: 4 });
  assert.equal(changes, 4, 'after games 1, 3, 5, 7');
  gameTo(s, NEAR); // near serves game 9
  assert.equal(s.setPointFor, null);
  run(s, NEAR, 3);
  assert.equal(s.setPointFor, NEAR, 'set point on far serve');
  assert.equal(s.matchPointFor, null, 'best of 3: not a match point');
  const ev = s.pointWonBy(NEAR);
  assert.deepEqual(types(ev), ['game', 'set'], '10 games: no change of ends');
  assert.deepEqual(ev[1].games, [6, 4]);
  assert.equal(ev[1].winner, NEAR);
  assert.equal(s.callText(), 'Game and set to you');
  assert.deepEqual(s.setsWon, { near: 1, far: 0 });
  assert.deepEqual(s.sets, [[6, 4], [0, 0]]);
  assert.equal(s.isOver, false);
  assert.equal(s.server, NEAR, 'service order continues across sets');
});

test('set won 7-5 (no tiebreak at 6-5)', () => {
  const s = new MatchScore();
  for (let i = 0; i < 10; i++) holdGame(s); // 5-5
  gameTo(s, NEAR);
  assert.deepEqual(s.games, { near: 6, far: 5 });
  assert.equal(s.isTiebreak, false);
  const ev = gameTo(s, NEAR);
  assert.deepEqual(types(ev), ['game', 'set', 'match']);
  assert.deepEqual(ev[1].games, [7, 5]);
  assert.equal(s.isOver, true);
  assert.equal(s.winner, NEAR);
  assert.equal(s.callText(), 'Game, set and match to you');
  assert.equal(s.callText({ near: 'Halvorsen', far: 'Okafor' }), 'Game, set and match, Halvorsen');
  assert.deepEqual(s.pointWonBy(FAR), [], 'nothing after match over');
});

test('tiebreak at 6-6: start, serve rotation, sides, change of ends, next set server', () => {
  const s = new MatchScore({ setsToWin: 2 });
  for (let i = 0; i < 12; i++) {
    const ev = holdGame(s);
    if (i === 11) {
      assert.deepEqual(types(ev), ['game', 'tiebreak-start'], '12 games: no change of ends');
    }
  }
  assert.equal(s.isTiebreak, true);
  assert.deepEqual(s.games, { near: 6, far: 6 });
  // near served game 1, so near is due to serve the tiebreak
  const servers = [];
  const sides = [];
  for (let i = 0; i < 12; i++) {
    servers.push(s.server);
    sides.push(s.serveSide);
    const ev = s.pointWonBy(i % 2 === 0 ? NEAR : FAR);
    if (i === 5) assert.deepEqual(types(ev), ['change-ends'], 'after 6 tiebreak points');
    else if (i === 11) assert.deepEqual(types(ev), ['change-ends'], 'after 12 points');
    else assert.deepEqual(ev, []);
  }
  assert.deepEqual(servers, [NEAR, FAR, FAR, NEAR, NEAR, FAR, FAR, NEAR, NEAR, FAR, FAR, NEAR]);
  assert.deepEqual(sides, ['deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad']);
  assert.equal(s.pointsText(), `6${D}6`);
  assert.equal(s.callText(), 'Six all');
  assert.deepEqual(s.snapshot().points, { near: '6', far: '6' });
  s.pointWonBy(FAR); // near 6, far 7; point 14 is served by far
  assert.equal(s.server, FAR);
  assert.equal(s.pointsText(), `7${D}6`, 'server first');
  assert.equal(s.callText(), `Seven${D}six, Opponent`);
});

test('tiebreak text, set 7-6 and the tiebreak receiver serving next', () => {
  const s = new MatchScore({ setsToWin: 2 });
  for (let i = 0; i < 12; i++) holdGame(s);
  run(s, NEAR, 4);
  s.pointWonBy(FAR);
  // 5 points played: server for point 5 is far (points 5,6 -> far)
  assert.equal(s.server, FAR);
  assert.equal(s.pointsText(), `1${D}4`, 'server (far) first');
  assert.equal(s.callText(), `Four${D}one to you`);
  assert.equal(s.setPointFor, null);
  s.pointWonBy(NEAR);
  s.pointWonBy(NEAR); // 6-1
  assert.equal(s.setPointFor, NEAR);
  const ev = s.pointWonBy(NEAR); // 7-1
  assert.deepEqual(types(ev), ['game', 'set', 'change-ends'], '13 games: change ends');
  assert.deepEqual(ev[1].games, [7, 6]);
  assert.deepEqual(ev[1].tiebreak, [7, 1]);
  assert.equal(ev[0].tiebreak, true);
  assert.equal(ev[0].broken, false);
  assert.equal(s.isTiebreak, false);
  assert.equal(s.server, FAR, 'far received first in the tiebreak, so serves the next set');
  assert.deepEqual(s.sets, [[7, 6], [0, 0]]);
});

test('tiebreak needs a 2-point margin', () => {
  const s = new MatchScore();
  for (let i = 0; i < 12; i++) holdGame(s);
  for (let i = 0; i < 6; i++) { s.pointWonBy(NEAR); s.pointWonBy(FAR); }
  s.pointWonBy(NEAR); // 7-6
  assert.equal(s.isTiebreak, true);
  assert.equal(s.matchPointFor, NEAR);
  s.pointWonBy(FAR); // 7-7
  s.pointWonBy(FAR); // 7-8
  s.pointWonBy(FAR); // 7-9
  assert.equal(s.isOver, true);
  assert.equal(s.winner, FAR);
  assert.deepEqual(s.sets, [[6, 7]]);
});

test('best of 3 ends after two sets to one player, and the snapshot shape', () => {
  const s = new MatchScore({ setsToWin: 2, firstServer: FAR });
  assert.equal(s.server, FAR);
  for (let i = 0; i < 6; i++) gameTo(s, NEAR);
  assert.deepEqual(s.setsWon, { near: 1, far: 0 });
  for (let i = 0; i < 6; i++) gameTo(s, FAR);
  assert.deepEqual(s.setsWon, { near: 1, far: 1 });
  for (let i = 0; i < 5; i++) gameTo(s, NEAR);
  run(s, NEAR, 2);
  run(s, FAR, 1);
  const snap = s.snapshot();
  assert.deepEqual(snap.sets, [[6, 0], [0, 6], [5, 0]]);
  assert.deepEqual(snap.points, { near: '30', far: '15' });
  assert.equal(snap.isTiebreak, false);
  assert.equal(snap.isOver, false);
  assert.equal(snap.winner, null);
  assert.deepEqual(snap.setsWon, { near: 1, far: 1 });
  assert.ok(snap.server === NEAR || snap.server === FAR);
  assert.equal(snap.serveSide, 'ad');
  assert.equal(s.matchPointFor, null);
  run(s, NEAR, 1);
  assert.equal(s.matchPointFor, NEAR);
  const ev = s.pointWonBy(NEAR);
  assert.deepEqual(types(ev), ['game', 'set', 'match']);
  assert.equal(ev[2].winner, NEAR);
  assert.deepEqual(ev[2].sets, [[6, 0], [0, 6], [6, 0]]);
  const end = s.snapshot();
  assert.equal(end.isOver, true);
  assert.equal(end.winner, NEAR);
  assert.deepEqual(end.sets, [[6, 0], [0, 6], [6, 0]]);
  assert.deepEqual(end.setsWon, { near: 2, far: 1 });
  assert.equal(JSON.stringify(end), JSON.stringify(JSON.parse(JSON.stringify(end))), 'plain object');
});

test('clone is independent, reset starts over', () => {
  const s = new MatchScore();
  run(s, NEAR, 2);
  const c = s.clone();
  c.pointWonBy(FAR);
  assert.equal(s.pointsText(), `30${D}0`);
  assert.equal(c.pointsText(), `30${D}15`);
  assert.ok(c instanceof MatchScore);
  gameTo(s, FAR);
  s.reset();
  assert.deepEqual(s.sets, [[0, 0]]);
  assert.equal(s.server, NEAR);
  assert.equal(s.pointsText(), `0${D}0`);
  assert.equal(s.callText(), 'Love all');
});
