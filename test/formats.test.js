// Match length formats (round 7, src/game/score.js FORMATS): every format's
// game / set / match completion, serving order, ends, tiebreak pattern,
// deciding points, texts and calls, and the game's use of them (the board,
// the pressure calls, challenges per set, break points for the opponent's
// reactions, the match card's score).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MatchScore, FORMATS, FORMAT_IDS, FORMAT_LABEL, formatId } from '../src/game/score.js';
import { TennisGame } from '../src/game/game.js';
import { REVIEW } from '../src/game/review.js';
import { MatchStats } from '../src/ui/matchStats.js';
import { NEAR, FAR } from '../src/core/constants.js';

const D = '–';
const types = (ev) => ev.map((e) => e.type);
const run = (s, side, n) => {
  const all = [];
  for (let i = 0; i < n; i++) all.push(...s.pointWonBy(side));
  return all;
};
const game = (s, side) => run(s, side, 4);
// a deterministic pseudo-random point sequence
function* points(seed, n) {
  let a = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    yield a / 4294967296 < 0.52 ? NEAR : FAR;
  }
}

test('formats: ids, labels, and the older values', () => {
  assert.deepEqual(FORMAT_IDS, ['tiebreak', 'quick', 'one', 'three']);
  for (const f of FORMAT_IDS) assert.ok(FORMATS[f] && FORMAT_LABEL[f]);
  assert.equal(formatId(3), 'three');
  assert.equal(formatId(1), 'one');
  assert.equal(formatId(undefined), 'one');
  assert.equal(formatId('quick'), 'quick');
  assert.equal(formatId('bogus'), 'one');
});

test("'one' is the default exactly, 'three' is setsToWin 2 exactly (every point, every snapshot)", () => {
  for (const seed of [1, 2, 3]) {
    const a = new MatchScore();
    const b = new MatchScore({ format: 'one' });
    const c = new MatchScore({ setsToWin: 2 });
    const d = new MatchScore({ format: 'three' });
    assert.equal(a.format, 'one');
    assert.equal(c.format, 'three');
    for (const side of points(seed, 400)) {
      const ea = a.pointWonBy(side);
      const eb = b.pointWonBy(side);
      assert.deepEqual(eb, ea);
      assert.deepEqual(b.snapshot(), a.snapshot());
      assert.equal(b.callText(), a.callText());
      assert.deepEqual(d.pointWonBy(side), c.pointWonBy(side));
      assert.deepEqual(d.snapshot(), c.snapshot());
    }
  }
});

test("'tiebreak': one tiebreak to 7 from 0-0, win by 2, serving 1 then 2 each, ends every 6 points", () => {
  const s = new MatchScore({ format: 'tiebreak', firstServer: FAR });
  assert.equal(s.isTiebreak, true);
  assert.deepEqual(s.sets, [[0, 0]]);
  // the serving pattern: A, B B, A A, B B, ...
  const servers = [];
  const sides = [];
  const c = s.clone();
  for (let i = 0; i < 12; i++) {
    servers.push(c.server);
    sides.push(c.serveSide);
    const ev = c.pointWonBy(i % 2 ? NEAR : FAR);
    if (i === 5 || i === 11) assert.ok(types(ev).includes('change-ends'), `ends after point ${i + 1}`);
    else assert.ok(!types(ev).includes('change-ends'));
  }
  assert.deepEqual(servers, [FAR, NEAR, NEAR, FAR, FAR, NEAR, NEAR, FAR, FAR, NEAR, NEAR, FAR]);
  assert.deepEqual(sides, ['deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad', 'deuce', 'ad']);
  // 7-5
  run(s, NEAR, 5);
  run(s, FAR, 5);
  assert.equal(s.pointsText(), `5${D}5`);
  assert.equal(s.callText(), 'Five all');
  assert.equal(s.isBreakPoint, false);
  assert.equal(s.pointWonBy(NEAR).length, 0);
  assert.equal(s.matchPointFor, NEAR, '6-5: match point');
  assert.equal(s.callText({ near: 'You', far: 'Okafor', you: NEAR }), `Six${D}five to you`);
  const ev = s.pointWonBy(NEAR);
  assert.deepEqual(types(ev), ['game', 'set', 'match']);
  assert.deepEqual(ev[1].tiebreak, [7, 5]);
  assert.equal(s.isOver, true);
  assert.deepEqual(s.completedSets, [[1, 0]]);
  assert.deepEqual(s.tiebreaks, [[7, 5]]);
  assert.equal(s.scoreText(NEAR), `7${D}5`);
  assert.equal(s.scoreText(FAR), `5${D}7`);
  assert.equal(s.callText({ near: 'You', far: 'Okafor', you: NEAR }), 'Game, set and match to you');
  const snap = s.snapshot();
  assert.equal(snap.format, 'tiebreak');
  assert.deepEqual(snap.tiebreaks, [[7, 5]]);
  // win by two: 6-6, 7-6 is not the end
  const t = new MatchScore({ format: 'tiebreak' });
  run(t, NEAR, 6);
  run(t, FAR, 6);
  assert.equal(t.decidingPoint, false);
  assert.equal(t.matchPointFor, null);
  t.pointWonBy(FAR);
  assert.equal(t.isOver, false);
  assert.equal(t.matchPointFor, FAR);
  t.pointWonBy(NEAR);
  t.pointWonBy(NEAR);
  assert.equal(t.isOver, false);
  t.pointWonBy(NEAR);
  assert.equal(t.isOver, true);
  assert.deepEqual(t.tiebreaks, [[9, 7]]);
});

test("'quick' (Fast4): no-ad games with a deciding point, first to 4 games, ends after odd games", () => {
  const s = new MatchScore({ format: 'quick' });
  assert.equal(s.isTiebreak, false);
  // 40-40: the deciding point
  run(s, NEAR, 3);
  const ev = run(s, FAR, 3);
  assert.deepEqual(types(ev), ['deciding-point']);
  assert.equal(s.pointsText(), 'Deciding point');
  assert.equal(s.callText(), 'Deuce, deciding point');
  assert.deepEqual(s.snapshot().points, { near: '40', far: '40' });
  assert.equal(s.decidingPoint, true);
  assert.equal(s.snapshot().deciding, true);
  assert.equal(s.serveSide, 'deuce', 'served to the deuce court');
  assert.equal(s.server, NEAR);
  assert.equal(s.isBreakPoint, true, 'a deciding point on serve is a break point');
  assert.equal(s.gamePointFor, NEAR);
  const g = s.pointWonBy(FAR);
  assert.deepEqual(types(g), ['game', 'change-ends']);
  assert.equal(g[0].broken, true);
  assert.deepEqual(s.sets, [[0, 1]]);
  // first to 4: 4-1 ends it
  game(s, NEAR);
  game(s, NEAR);
  game(s, NEAR);
  assert.equal(s.setPointFor, null);
  run(s, NEAR, 3);
  assert.equal(s.matchPointFor, NEAR);
  const end = s.pointWonBy(NEAR);
  assert.deepEqual(types(end), ['game', 'set', 'match']);
  assert.deepEqual(s.completedSets, [[4, 1]]);
  assert.equal(s.scoreText(NEAR), `4${D}1`);
});

test("'quick': a tiebreak to 5 at 3-3 with a deciding point at 4-4; its serving and ends", () => {
  const s = new MatchScore({ format: 'quick', firstServer: NEAR });
  const evs = [];
  for (let i = 0; i < 6; i++) evs.push(...game(s, s.server)); // holds: 3-3
  assert.deepEqual(s.sets, [[3, 3]]);
  assert.equal(evs.filter((e) => e.type === 'change-ends').length, 3, 'ends after games 1, 3 and 5');
  assert.ok(types(evs).includes('tiebreak-start'));
  assert.equal(s.isTiebreak, true);
  assert.equal(s.server, NEAR, 'the player due to serve opens the tiebreak');
  const order = [];
  const c = s.clone();
  for (let i = 0; i < 8; i++) {
    order.push(c.server);
    c.pointWonBy(i % 2 ? NEAR : FAR);
  }
  assert.deepEqual(order, [NEAR, FAR, FAR, NEAR, NEAR, FAR, FAR, NEAR]);
  assert.equal(c.decidingPoint, true, '4-4');
  assert.equal(c.callText(), 'Four all, deciding point, match point both ways', 'the spoken call says it (round 7 review)');
  assert.equal(c.matchPointFor, NEAR, '(either player: NEAR is reported first)');
  assert.equal(c.matchPointBoth, true);
  assert.equal(c.setPointBoth, true);
  const last = c.pointWonBy(FAR);
  assert.deepEqual(types(last), ['game', 'set', 'match']);
  assert.deepEqual(c.completedSets, [[3, 4]]);
  assert.deepEqual(c.tiebreaks, [[4, 5]]);
  assert.equal(c.scoreText(FAR), `4${D}3(4)`);
  // a deciding-point event at 4-4, change of ends at 6 points only
  const d = s.clone();
  run(d, NEAR, 4);
  const dv = run(d, FAR, 4);
  assert.ok(types(dv).includes('deciding-point'));
  // 5-0 is over at once (no two-point margin to get to 5)
  const e = s.clone();
  run(e, FAR, 5);
  assert.equal(e.isOver, true);
  assert.deepEqual(e.tiebreaks, [[0, 5]]);
});

test("'three': a deciding full set; the next set's server follows a tiebreak's first receiver", () => {
  const s = new MatchScore({ format: 'three' });
  for (let i = 0; i < 12; i++) game(s, s.server); // 6-6
  assert.equal(s.isTiebreak, true);
  const tbServer = s.server;
  run(s, NEAR, 7);
  assert.deepEqual(s.completedSets, [[7, 6]]);
  assert.equal(s.server, tbServer === NEAR ? FAR : NEAR);
  assert.equal(s.isOver, false);
  assert.equal(s.scoreText(NEAR), `7${D}6(0)`);
});

test('the game plays the format: options, configure, the board and the match card', () => {
  const g = new TennisGame({ seed: 3, format: 'tiebreak', difficulty: 'rookie' });
  assert.equal(g.format, 'tiebreak');
  assert.equal(g.score.format, 'tiebreak');
  assert.equal(g.score.isTiebreak, true);
  assert.equal(g.sets, 1);
  assert.equal(new TennisGame({ seed: 3, sets: 3 }).format, 'three', 'the older opts.sets');
  assert.equal(new TennisGame({ seed: 3 }).format, 'one', 'the default');
  assert.equal(g.configure({ matchLength: 'quick' }), true, 'a new length restarts the match');
  assert.equal(g.score.format, 'quick');
  assert.equal(g.configure({ sets: 3 }), true);
  assert.equal(g.score.setsToWin, 2);
  // a tournament round on the side board's tag, between points
  const t = new TennisGame({ seed: 3, format: 'three', round: 'Semi-final' });
  t._refreshBoard();
  assert.equal(t._roundBoardTag(), 'SEMI-FINAL · SET 1');
  t.state = 'ready';
  t.serveNumber = 1;
  t._refreshBoard();
  assert.equal(t.board.sub, 'SEMI-FINAL · SET 1');
  const q = new TennisGame({ seed: 3, format: 'tiebreak', round: 'Final' });
  assert.equal(q._roundBoardTag(), 'FINAL');
  assert.equal(new TennisGame({ seed: 3 })._roundBoardTag(), '', 'outside a tournament the board says SET n itself');
});

test('the pressure calls: a deciding point, a shared match point', () => {
  const g = new TennisGame({ seed: 5, format: 'quick', firstServer: NEAR });
  const s = g.score;
  run(s, NEAR, 3);
  run(s, FAR, 3);
  g.events.length = 0;
  g._pressureCall();
  const c = g.events.find((e) => e.type === 'call');
  assert.equal(c.text, 'DECIDING POINT');
  // Quick at 3-2 in games, 40-40: a match point for the server only
  const h = new TennisGame({ seed: 5, format: 'quick', firstServer: NEAR });
  for (let i = 0; i < 5; i++) game(h.score, i % 2 === 0 ? NEAR : FAR); // 3-2, NEAR serves game 6? (servers alternate)
  const hs = h.score;
  run(hs, NEAR, 3);
  run(hs, FAR, 3);
  h.events.length = 0;
  h._pressureCall();
  const hc = h.events.find((e) => e.type === 'call');
  assert.equal(hc.text, 'MATCH POINT');
  assert.ok(/DECIDING POINT/.test(hc.sub) && /YOU|PEMBERTON|ADEYEMI/.test(hc.sub), hc.sub);
  // the Quick tiebreak at 4-4: a match point for both
  const k = new TennisGame({ seed: 5, format: 'quick', firstServer: NEAR });
  for (let i = 0; i < 6; i++) game(k.score, k.score.server);
  run(k.score, NEAR, 4);
  run(k.score, FAR, 4);
  k.events.length = 0;
  k._pressureCall();
  const kc = k.events.find((e) => e.type === 'call');
  assert.equal(kc.text, 'MATCH POINT');
  assert.equal(kc.sub, 'BOTH WAYS · DECIDING POINT');
});

// (round 7 review) the far player's set / match point on a deciding point:
// score.js tested NEAR only (gamePointFor names NEAR first at 40-40 no-ad)
test("'quick': the far player's match point on a deciding point is called (board, voice, crowd agree)", () => {
  for (const [near, far, mpFor] of [
    [3, 2, NEAR],
    [2, 3, FAR],
    [1, 3, FAR],
    [3, 1, NEAR],
    [2, 2, null],
  ]) {
    const h = new TennisGame({ seed: 5, format: 'quick', firstServer: NEAR, makeAI: (o) => stubAI(o, []) });
    const s = h.score;
    // games alternately so the set is not over: n games each side
    const order = [];
    for (let i = 0; i < Math.max(near, far); i++) {
      if (i < near) order.push(NEAR);
      if (i < far) order.push(FAR);
    }
    for (const side of order) game(s, side);
    assert.deepEqual([s.games.near, s.games.far], [near, far]);
    run(s, NEAR, 3);
    run(s, FAR, 3);
    assert.equal(s.decidingPoint, true);
    assert.equal(s.matchPointFor, mpFor, `${near}-${far}`);
    assert.equal(s.setPointFor, mpFor, `${near}-${far}`);
    assert.equal(s.matchPointBoth, false, 'only one side can win the set at 40-40 here');
    h.events.length = 0;
    h._pressureCall();
    const c = h.events.find((e) => e.type === 'call');
    if (mpFor === null) assert.equal(c.text, 'DECIDING POINT');
    else {
      assert.equal(c.text, 'MATCH POINT', `${near}-${far}`);
      assert.ok(c.sub.startsWith(`${h.names[mpFor]} · DECIDING POINT`), c.sub);
    }
    // the crowd: the set (and match) point won is the big moment, whoever held it
    if (mpFor) {
      h.events.length = 0;
      h._scorePoint({ type: 'point', winner: mpFor, reason: 'winner' }, 3, '');
      assert.equal(s.isOver, true);
      const crowd = h.events.find((e) => e.type === 'crowd');
      assert.ok(crowd.level >= 0.9, `${near}-${far}: ${crowd.level}`);
    }
  }
  // formats with advantage: one side only, the older answers exactly (NEAR's and FAR's set point)
  const o = new MatchScore({ format: 'one' });
  for (let i = 0; i < 5; i++) game(o, FAR);
  run(o, FAR, 3);
  assert.equal(o.setPointFor, FAR);
  assert.equal(o.matchPointFor, FAR);
  assert.equal(o.matchPointBoth, false);
});

test('challenges per set by format; a deciding point is a break point for the opponent\'s reaction', () => {
  const one = new TennisGame({ seed: 2, challenges: true, format: 'one' });
  assert.equal(one.review.left(NEAR), REVIEW.perSet);
  const tb = new TennisGame({ seed: 2, challenges: true, format: 'tiebreak' });
  assert.equal(tb.review.left(NEAR), 2, 'a tiebreak-only match: two in all');
  const q = new TennisGame({ seed: 2, challenges: true, format: 'quick', firstServer: NEAR });
  assert.equal(q.review.left(FAR), 2);
  for (let i = 0; i < 6; i++) game(q.score, q.score.server);
  assert.equal(q.review.left(FAR), 3, '+1 in the Quick tiebreak');
  // the opponent hears a break point (onPointOver) on a no-ad deciding point it receives
  const seen = [];
  const g = new TennisGame({ seed: 2, format: 'quick', firstServer: NEAR, makeAI: (o) => stubAI(o, seen) });
  run(g.score, NEAR, 3);
  run(g.score, FAR, 3);
  g._scorePoint({ type: 'point', winner: FAR, reason: 'winner' }, 4, '');
  assert.equal(seen.at(-1).breakPoint, true);
  assert.deepEqual(g.score.sets, [[0, 1]]);
});

test('match stats keep a tiebreak-only match\'s points; the match-over event carries the score text', () => {
  const g = new TennisGame({ seed: 2, format: 'tiebreak', firstServer: NEAR, makeAI: (o) => stubAI(o, []) });
  const m = new MatchStats();
  m.reset('match');
  for (let i = 0; i < 9; i++) {
    g._scorePoint({ type: 'point', winner: i < 2 ? FAR : NEAR, reason: 'winner' }, 3, '');
    for (const e of g.events) m.onEvent(e, g);
    g.events.length = 0;
  }
  assert.equal(g.score.isOver, true);
  assert.deepEqual(m.tiebreaks[0], [7, 2]);
  g._afterPoint();
  const over = g.events.find((e) => e.type === 'matchOver');
  assert.equal(over.format, 'tiebreak');
  assert.equal(over.text, `7${D}2`);
  assert.deepEqual(over.tiebreaks, [[7, 2]]);
});

// a far player that only records what it is told
function stubAI(o, seen) {
  return {
    side: o.side,
    handed: o.handed,
    pose: { position: { x: 0, y: 0, z: -12, clone() { return { ...this }; } }, ballInHand: false, yaw: 0 },
    beginPoint() {},
    onPointOver(how) {
      seen.push(how);
    },
    update() {
      return null;
    },
    setSkill() {},
    setSurface() {},
    setCooperative() {},
    setFeeding() {},
  };
}

test('the scoreboard: the short formats\' tags; a tiebreak-only match has no set column until its points end it', async () => {
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom();
  const { Scoreboard } = await import('../src/ui/scoreboard.js');
  const sb = new Scoreboard();
  const tag = (snap) => {
    sb.set(snap, { names: { near: 'YOU', far: 'OKAFOR' }, info: '', sub: '', mode: 'match' });
    sb.draw();
    return sb.lastStrip.right;
  };
  const t = new MatchScore({ format: 'tiebreak' });
  assert.equal(tag(t.snapshot()), 'TIEBREAK TO 7');
  const q = new MatchScore({ format: 'quick' });
  assert.equal(tag(q.snapshot()), 'FIRST TO 4');
  for (let i = 0; i < 6; i++) game(q, q.server);
  assert.equal(tag(q.snapshot()), 'TIEBREAK TO 5');
  assert.equal(tag(new MatchScore().snapshot()), 'SET 1');
  // the name has the room of every set column while a tiebreak-only match is played
  run(t, NEAR, 3);
  sb.set(t.snapshot(), { names: { near: 'YOU', far: 'OKAFOR' } });
  sb.draw();
  const live = sb.lastStrip.names.map((n) => n.condense);
  assert.deepEqual(live, [1, 1]);
  run(t, NEAR, 4);
  assert.equal(t.isOver, true);
  assert.equal(tag(t.snapshot()), 'FINAL');
});
