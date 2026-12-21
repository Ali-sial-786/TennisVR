// Match statistics (src/ui/matchStats.js), counted from game events: serve
// points, break points, net points, forced and unforced errors, tiebreaks,
// the rows the end screen shows, and a real match played by two AIs adding
// up. Pure logic: no canvas, no three.js scene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MatchStats, NET_ZONE, FORCED_KMH } from '../src/ui/matchStats.js';
import { TennisGame } from '../src/game/game.js';
import { NEAR, FAR } from '../src/core/constants.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const matchGame = (bp = false) => ({ mode: 'match', score: { isBreakPoint: bp } });

// one point: serveReady (with the break-point flag), the serve speed, the
// hits ([by, z, km/h]), the decision
function point(st, { server = NEAR, serveNumber = 1, bp = false, hits = [], winner, reason, rally = hits.length + 1 }) {
  const g = matchGame(bp);
  st.onEvent({ type: 'serveReady', server, serveNumber }, g);
  st.onEvent({ type: 'serveSpeed', by: server, kmh: 150, serveNumber }, g);
  st.onEvent({ type: 'hit', by: server, serve: true, position: V(0, 2.6, server === NEAR ? 12 : -12), speed: 150 / 3.6 }, g);
  for (const [by, z, kmh] of hits) st.onEvent({ type: 'hit', by, serve: false, position: V(0, 1, z), speed: kmh / 3.6 }, g);
  st.onEvent({ type: 'decision', decision: { type: 'point', winner, reason }, server, serveNumber, rallyLength: rally }, g);
}

test('match stats: serve points, break points, net points, forced and unforced errors', () => {
  const st = new MatchStats();
  // 1. your ace on the first serve
  point(st, { winner: NEAR, reason: 'ace' });
  // 2. a fault, then you lose the second-serve point on your own slow error
  st.onEvent({ type: 'serveReady', server: NEAR, serveNumber: 1 }, matchGame());
  st.onEvent({ type: 'serveSpeed', by: NEAR, kmh: 160, serveNumber: 1 }, matchGame());
  st.onEvent({ type: 'decision', decision: { type: 'fault', reason: 'out' }, server: NEAR, serveNumber: 1, rallyLength: 1 }, matchGame());
  point(st, { serveNumber: 2, hits: [[FAR, -11, 60]], winner: FAR, reason: 'out' });
  // 3. a break point for the far player; you miss a 120 km/h ball: forced
  point(st, { bp: true, hits: [[FAR, -11, 120]], winner: FAR, reason: 'net' });
  // 4. another break point; you come in and volley a winner from 2 m
  point(st, { bp: true, hits: [[FAR, -11, 70], [NEAR, 2.0, 90]], winner: NEAR, reason: 'winner' });
  // 5. the far player serves: a double fault
  st.onEvent({ type: 'serveReady', server: FAR, serveNumber: 1 }, matchGame());
  st.onEvent({ type: 'decision', decision: { type: 'fault', reason: 'net' }, server: FAR, serveNumber: 1, rallyLength: 1 }, matchGame());
  st.onEvent({ type: 'serveReady', server: FAR, serveNumber: 2 }, matchGame());
  st.onEvent({ type: 'decision', decision: { type: 'point', winner: NEAR, reason: 'double-fault' }, server: FAR, serveNumber: 2, rallyLength: 1 }, matchGame());
  // 6. a failed return is a service winner, nobody's error
  point(st, { server: FAR, hits: [[NEAR, 11, 50]], winner: FAR, reason: 'service-winner', rally: 2 });

  const n = st.near;
  const f = st.far;
  assert.equal(n.points, 3);
  assert.equal(f.points, 3);
  assert.equal(n.aces, 1);
  assert.equal(n.winners, 1);
  assert.equal(f.doubleFaults, 1);
  // your errors: the slow one unforced, the 120 km/h one forced
  assert.equal(n.errors, 2);
  assert.equal(n.unforced, 1);
  assert.ok(120 >= FORCED_KMH && 60 < FORCED_KMH);
  // serve: 4 first serves (one a fault), points 3 on the 1st (2 won), 1 on the 2nd (lost)
  assert.equal(n.firstServes, 4);
  assert.equal(n.firstFaults, 1);
  assert.equal(st.firstInText(NEAR), '75%');
  assert.deepEqual([n.firstPts, n.firstWon, n.secondPts, n.secondWon], [3, 2, 1, 0]);
  assert.deepEqual([f.secondPts, f.secondWon], [1, 0], 'a double fault is a second-serve point lost');
  // break points: the far player had two and took one
  assert.deepEqual([f.bpChances, f.bpWon], [2, 1]);
  assert.deepEqual([n.bpChances, n.bpWon], [0, 0]);
  // net: one approach (the volley from 2 m < NET_ZONE), won
  assert.ok(2.0 < NET_ZONE);
  assert.deepEqual([n.netPts, n.netWon], [1, 1]);
  assert.equal(f.netPts, 0);
  // the rows: labels, display values and the 'low is better' rules
  const rows = st.rows();
  const row = (l) => rows.find((r) => r[0] === l);
  assert.deepEqual(row('Break points won').slice(1, 3), ['–', '1/2']);
  assert.deepEqual(row('Net points won').slice(1, 3), ['1/1', '–']);
  assert.deepEqual(row('Won on 1st serve').slice(1, 3), ['67%', '100%'], 'the far player won its one first-serve point (a failed return)');
  assert.equal(row('Unforced errors')[3], 'low');
  assert.equal(row('Double faults')[3], 'low');
  assert.ok(rows.every((r) => r.length === 6 && Number.isFinite(r[4]) && Number.isFinite(r[5])), 'every row has two bar numbers');
  // the set-break card's short version
  assert.deepEqual(
    st.rows({ full: false }).map((r) => r[0]),
    ['Aces', '1st serve in', 'Winners', 'Unforced errors', 'Break points won'],
  );
  // rally practice decisions count toward the longest rally only
  st.onEvent({ type: 'decision', decision: { type: 'point', winner: NEAR, reason: 'out' }, server: FAR, rallyLength: 22 }, { mode: 'rally' });
  assert.equal(st.longestRally, 22);
  assert.equal(st.near.points, 3);
  st.reset();
  assert.equal(st.near.points + st.far.points + st.longestRally, 0);
});

test('match stats: tiebreak points by set, from the score event', () => {
  const st = new MatchStats();
  st.onEvent({ type: 'score', events: [{ type: 'game' }, { type: 'set', winner: NEAR, games: [7, 6], setIndex: 0, tiebreak: [7, 5] }] }, matchGame());
  assert.deepEqual(st.tiebreaks[0], [7, 5]);
  assert.equal(st.tiebreaks[1], undefined);
});

test('match stats: a whole AI match adds up', () => {
  const game = new TennisGame({ seed: 7, nearPlayer: 'ai', difficulty: 'pro', firstServer: NEAR });
  const st = new MatchStats();
  let decisions = 0;
  // (60 game minutes: round 6's serve routine - 2-5 bounces before each AI
  // serve - made the match longer than the 40 it had)
  for (let i = 0; i < 72 * 60 * 60 && game.state !== 'matchOver'; i++) {
    game.step(1 / 72);
    for (const e of game.events) {
      st.onEvent(e, game);
      if (e.type === 'decision' && e.decision.type === 'point') decisions++;
    }
    game.events.length = 0;
  }
  assert.equal(game.state, 'matchOver');
  const n = st.near;
  const f = st.far;
  assert.equal(n.points + f.points, decisions);
  // every point is a first- or second-serve point of its server
  assert.equal(n.firstPts + n.secondPts + f.firstPts + f.secondPts, decisions);
  assert.ok(n.firstWon <= n.firstPts && f.secondWon <= f.secondPts);
  // unforced errors are some of the errors
  assert.ok(n.unforced <= n.errors && f.unforced <= f.errors);
  // break points converted = games broken
  const sets = game.score.completedSets;
  assert.ok(sets.length >= 1);
  assert.ok(n.bpWon <= n.bpChances && f.bpWon <= f.bpChances);
  assert.ok(n.bpChances + f.bpChances > 0, 'a 6-x set at Pro level has break points');
  assert.ok(st.longestRally >= 3);
});

test('match stats: counting a rally makes no garbage', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = `
    import * as THREE from 'three';
    const { MatchStats } = await import('./src/ui/matchStats.js');
    const st = new MatchStats();
    const g = { mode: 'match', score: { isBreakPoint: false } };
    const hit = { type: 'hit', by: 'near', serve: false, position: new THREE.Vector3(0, 1, 3), speed: 30.5 };
    const hit2 = { type: 'hit', by: 'far', serve: false, position: new THREE.Vector3(0, 1, -9), speed: 27.25 };
    const ready = { type: 'serveReady', server: 'near', serveNumber: 1 };
    const ev = (i) => (i % 50 === 0 ? ready : i % 2 ? hit : hit2);
    for (let i = 0; i < 20000; i++) st.onEvent(ev(i), g);
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    let best = Infinity;
    for (let k = 0; k < 5; k++) {
      upd(); const h0 = buf[I];
      for (let i = 0; i < 100000; i++) st.onEvent(ev(i), g);
      upd(); const h1 = buf[I];
      if (h1 >= h0) best = Math.min(best, (h1 - h0) / 100000);
    }
    console.log(JSON.stringify({ perCall: best }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '--max-semi-space-size=64', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { perCall } = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(perCall < 1, `${perCall.toFixed(2)} B per event`);
  void FAR;
});
