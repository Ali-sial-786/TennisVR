// Round 9: playability (docs/dev/reports/playability.md). A population of
// imperfect scripted players through a brand-new player's first session
// (test/helpers/population.js, tools/style-stats.mjs --playability); one
// test (or a few) per cause found:
//   1. the ball machine's feeds: no ground, approach or volley feed solved at
//      its speed; every one fell back to a fixed 1 m (0.6 m) clearance, so
//      "slow" forehands came at ~93 km/h, 0.31 s from the bounce to you, and
//      Fast was the slowest: now solved by clearance per speed (drill.js FEEDS);
//   2. the coach's timing probe interpolated the ball's crossing over the
//      LAST frame's step (a hitch put it ~15 ms off): easyHit.js TimingProbe;
//   3. the coach's edge: a player Easy no longer challenges (a club player
//      won 100 % against every opponent, in 2-minute matches) keeps some of
//      their own shot; never a struggler (coach.js edge, aimCfg); the final
//      pass: never in a first match, only after beating the opponent, being
//      told "ready for more" and staying (test/round9Fixes.test.js A);
//   4. the suggestions at the first match's end (10 points, not 30), "more"
//      at 65 %, "help" under 30 %, on Easy the opponent before;
//   5. the first session of a few players of the population, and the same
//      player at 72 / 90 / 120 Hz and through hitches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { Drill, FEEDS, DRILL } from '../src/game/drill.js';
import { SURFACES } from '../src/core/constants.js';
import { predict } from '../src/physics/ballSim.js';
import { TimingProbe } from '../src/game/easyHit.js';
import { Coach, COACH } from '../src/game/coach.js';
import { ASSIST } from '../src/game/assist.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { Warmup } from '../src/ui/tutorial.js';

installFakeDom();
const { Presenter } = await import('../src/game/presenter.js');
const { playSession, POPULATION } = await import('./helpers/population.js');
const RT = { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas };
const spec = (name) => POPULATION.find((p) => p.name === name);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ------------------------------------------------------------------- 1 --

// The feed's flight: launch speed (km/h), the bounce, and the time from the bounce to your hitting plane (z 11.55)
function flight(f) {
  const pr = predict({ position: f.position.clone(), velocity: f.velocity.clone(), spin: f.spin.clone() }, SURFACES.hard, { maxTime: 4, maxBounces: 2, sample: 1 / 240 });
  const b = pr.events.find((e) => e.type === 'bounce');
  const S = pr.samples;
  let t = NaN;
  for (let i = 0; i < pr.count; i++) {
    if (S[i * 7] > b.t && S[i * 7 + 3] >= 11.55) {
      t = S[i * 7] - b.t;
      break;
    }
  }
  return { kmh: f.velocity.length() * 3.6, bounce: b.position, afterBounce: t };
}

test('1. the ball machine: each speed solves its own ball (slow slower than medium, medium than fast); slow forehands come at ~73 km/h with ~0.5 s from the bounce to you (were ~93 km/h and 0.31 s at every speed)', () => {
  const ground = {};
  const volley = {};
  const approach = {};
  for (const speed of ['slow', 'medium', 'fast']) {
    const d = new Drill({ seed: 3, pattern: 'forehand', speed });
    ground[speed] = flight(d.nextFeed(V(0, 1.7, 12.3), SURFACES.hard));
    const v = new Drill({ seed: 3, pattern: 'volley', speed });
    approach[speed] = v.nextFeed(V(0, 1.7, 12.3), SURFACES.hard).velocity.length() * 3.6;
    v.decided(true);
    volley[speed] = v.nextFeed(V(0.3, 1.7, 5.5), SURFACES.hard).velocity.length() * 3.6;
  }
  const r = (o) => Object.entries(o).map(([k, x]) => `${k} ${Math.round(x.kmh || x)}`).join(', ');
  assert.ok(ground.slow.kmh < ground.medium.kmh - 5 && ground.medium.kmh < ground.fast.kmh - 5, `ground: ${r(ground)} km/h`);
  assert.ok(ground.slow.kmh <= 78, `slow forehands: ${ground.slow.kmh.toFixed(0)} km/h (was 93)`);
  assert.ok(ground.slow.afterBounce >= 0.45 && ground.slow.afterBounce > ground.fast.afterBounce + 0.1, `from the bounce to you: slow ${ground.slow.afterBounce.toFixed(2)} s, fast ${ground.fast.afterBounce.toFixed(2)} s (was 0.31 s at every speed)`);
  assert.ok(Math.abs(ground.slow.bounce.z - FEEDS.ground.bySpeed.slow.z) < 0.25, `slow bounces where it says (${ground.slow.bounce.z.toFixed(2)} m)`);
  assert.ok(approach.slow < approach.medium && approach.medium < approach.fast, `approach: ${r(approach)} km/h`);
  assert.ok(volley.slow < volley.medium && volley.medium < volley.fast && volley.slow <= 85, `volley: ${r(volley)} km/h (slow was 100)`);
  assert.equal(DRILL.balls, 20);
});

test('1. the ball machine is the strugglers\' fallback: a slow reader (reads the ball 0.25 s after its bounce) makes >= 75 % contact on slow forehands (was 50-61 %)', () => {
  let swings = 0;
  let contacts = 0;
  for (const seed of [1, 2]) {
    const r = playSession(spec('slow reader (+0.25 s)'), RT, { seed, lesson: false, presenter: false, format: 'tiebreak', drillBalls: 20, maxMinutes: 25 });
    swings += r.drill.swings;
    contacts += r.drill.contacts;
  }
  assert.ok(swings >= 25 && contacts / swings >= 0.75, `${contacts} / ${swings}`);
});

// ------------------------------------------------------------------- 2 --

// One synthetic swing read by the probe: the ball crosses your hitting plane
// at t = 1.0 s (10 m/s), the racket head's forward speed peaks at 1.05 s.
function probeRead(frames) {
  const P = new TimingProbe();
  const head = V(0, 1.6, 12.3);
  const pz = head.z - 0.32;
  const ball = V(0.5, 1.0, 0);
  const v = V();
  P.begin();
  for (const t of frames) {
    ball.z = pz + 10 * (t - 1.0);
    v.set(0, 0, -(1 + 9 * Math.exp(-(((t - 1.05) / 0.06) ** 2))));
    P.now[0] = t;
    P.frame(v, ball, head, 1);
  }
  return P.finish(1);
}
const steady = (a, b, h) => {
  const out = [];
  for (let t = a; t <= b + 1e-9; t += h) out.push(t);
  return out;
};

test('2. the coach\'s timing probe reads the same swing the same at 72, 90 and 120 Hz and through a hitch at the ball\'s crossing (it read a 33 ms frame with the last frame\'s step: ~15 ms off)', () => {
  const e72 = probeRead(steady(0.5, 1.6, 1 / 72));
  const e90 = probeRead(steady(0.5, 1.6, 1 / 90));
  const e120 = probeRead(steady(0.5, 1.6, 1 / 120));
  // 90 Hz, but one 33 ms frame across the crossing (0.99 -> 1.0233)
  const hitch = [...steady(0.5, 0.99, 1 / 90), ...steady(0.99 + 1 / 30, 1.6, 1 / 90)];
  const eh = probeRead(hitch);
  for (const [k, e] of Object.entries({ e72, e90, e120, eh })) assert.ok(Math.abs(e - 0.05) < 0.012, `${k}: ${(e * 1000).toFixed(1)} ms (the swing is 50 ms late)`);
  assert.ok(Math.abs(eh - e90) < 0.006, `the hitch: ${(eh * 1000).toFixed(1)} ms vs ${(e90 * 1000).toFixed(1)} ms at a steady 90 Hz`);
  assert.ok(Math.abs(e72 - e120) < 0.006, `72 vs 120 Hz: ${(e72 * 1000).toFixed(1)} vs ${(e120 * 1000).toFixed(1)} ms`);
});

// ------------------------------------------------------------------- 3 --

const points = (c, n, wonEvery, hitShare = 1) => {
  for (let i = 0; i < n; i++) {
    c.noteBall(i % 100 < hitShare * 100);
    c.notePoint(i % wonEvery !== 0);
  }
};

test('3. the edge (final pass: test/round9Fixes.test.js A): a player who beat this opponent on Easy, was told "ready for more" and stayed, wins >= 70 % and returns everything gets it a step a point, to at most 0.5; losing takes it back; a struggler never gets it; never stored', () => {
  const E = COACH.edge;
  const c = new Coach();
  assert.equal(c.aimCfg(ASSIST.easy), ASSIST.easy, 'none at first: the Play style itself');
  // earned: beaten, told, Play again
  points(c, 7, 100, 1);
  c.noteMatch(true, 'rookie', 'easy');
  assert.equal(c.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }).dir, 'up');
  c.matchStart();
  const pts = (n, wonEvery, ok = true) => {
    for (let i = 0; i < n; i++) {
      c.noteBall(true);
      c.notePoint(i % wonEvery !== 0, ok);
    }
  };
  pts(E.points - 1, 1e9);
  assert.equal(c.edge, 0, `not before ${E.points} points of this match`);
  pts(12, 1e9);
  assert.equal(c.edge, E.max);
  const a = c.aimCfg(ASSIST.easy);
  assert.notEqual(a, ASSIST.easy);
  assert.equal(a.aim.strength, 1 - E.strength * E.max);
  assert.equal(a.aim.margin, E.margin[0] + (E.margin[1] - E.margin[0]) * E.max);
  assert.equal(a.contact, ASSIST.easy.contact, 'the contact is Easy\'s');
  assert.equal(c.aimCfg(ASSIST.easy), a, 'the same object while nothing changes (nothing per hit)');
  assert.equal(ASSIST.easy.aim.strength, 1, 'the Play style\'s table untouched');
  // losing: down a step a point once under 70 %, to 0 under 55 %
  for (let i = 0; i < 6; i++) {
    c.noteBall(true);
    c.notePoint(false, true);
  }
  assert.equal(c.edge, 0, `losing points: ${c.edge}`);
  // a player who returns everything but wins half, in a first match: none
  const half = new Coach();
  points(half, 30, 2);
  assert.equal(half.edge, 0);
  // a struggler: contact 60 %, the zone widened: never, even while winning
  const s = new Coach();
  for (let i = 0; i < 40; i++) {
    s.noteBall(i % 5 < 3);
    s.notePoint(i % 4 !== 0, true);
  }
  assert.ok(s.widen > 1 && s.edge === 0, `widen ${s.widen}, edge ${s.edge}`);
  // not stored: a new session starts at 0
  const saved = JSON.parse(JSON.stringify(c.save()));
  assert.ok(!JSON.stringify(saved).includes('edge'));
  const n = new Coach();
  n.restore(saved);
  assert.equal(n.edge, 0);
});

test('3. the club player (10 cm, 50 ms, the stick) on Easy against the Beginner: a first match is all theirs (Easy is for learning: the answer is the suggestion to move up, not a hidden handicap); once they beat it, were told and stayed, the edge takes some points (<= 95 %); the novice\'s first match is unchanged (wins >= 35 %)', () => {
  const run = (name, prepare) => {
    let won = 0;
    let pts = 0;
    let sug = 0;
    for (const seed of [1, 2]) {
      const r = playSession(spec(name), RT, { seed, lesson: false, presenter: false, drillBalls: 0, format: prepare ? 'three' : 'tiebreak', points: 50, maxMinutes: 40, prepare });
      won += r.match.won;
      pts += r.match.points;
      if (r.match.suggest && r.match.suggest.dir === 'up') sug++;
    }
    return { won: won / pts, sug };
  };
  const first = run('club player (sloppy)');
  assert.ok(first.won >= 0.95, `the club player's first match: ${(100 * first.won).toFixed(0)} % (no edge)`);
  assert.equal(first.sug, 2, 'and "You\'re ready for more" at its end, both seeds');
  const stayed = run('club player (sloppy)', (g) => {
    g.coach.noteMatch(true, 'rookie', 'easy');
    g.coach._upFor = 'rookie';
    g.coach._upAt = g.coach._matches - 1;
  });
  assert.ok(stayed.won <= 0.95 && stayed.won >= 0.6, `stayed, with the edge: ${(100 * stayed.won).toFixed(0)} % (comfortable, not absurd)`);
  const nov = run('novice');
  assert.ok(nov.won >= 0.35, `the novice: ${(100 * nov.won).toFixed(0)} %`);
});

test('3. the edge never touches a serve or the ball machine, nor a coach that is off: a real match\'s serves and a real drill\'s hits with the edge forced to 0.5 every frame (the game\'s paths: assistShot gets the plain table)', () => {
  const g = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', coach: 'off', mode: 'match' });
  g.coach.edge = 0.5;
  assert.equal(g.coachActive, false);
  assert.equal(g.coachEdgeOn, false, 'a coach that is off: no edge');
  const seen = { live: 0, other: [] };
  const r = playSession(spec('club player (sloppy)'), RT, {
    seed: 1,
    lesson: false,
    presenter: false,
    drillBalls: 6,
    maxMinutes: 20,
    prepare: (game) => {
      const aim = game.coach.aimCfg.bind(game.coach);
      game.coach.aimCfg = (b) => {
        if (game.state === 'live' && game.mode === 'match') seen.live++;
        else seen.other.push(`${game.mode}/${game.state}`);
        return aim(b);
      };
    },
    onFrame: (game) => {
      game.coach.edge = 0.5;
    },
  });
  assert.ok(r.match.serveHits > 0 && r.drill.drillHits > 0, `serves ${r.match.serveHits}, drill hits ${r.drill.drillHits}`);
  assert.ok(seen.live > 0, 'the match\'s groundstrokes did use it');
  assert.deepEqual(seen.other, [], 'never a serve (toss) nor a drill ball');
});

// ------------------------------------------------------------------- 4 --

test('4. the suggestions at the first match\'s end (a tiebreak: 7+ points): ready for more from 65 %, want more help under 30 % (on Easy: the opponent before); mid-match still 30 points', () => {
  const up = new Coach();
  points(up, 11, 3); // 7 of 11 won (64 %): no
  assert.equal(up.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }), null);
  const up2 = new Coach();
  points(up2, 10, 3); // 6 of 10 ... the last 10 points: i % 3 !== 0 -> 6 won
  up2.noteBall(true);
  up2.notePoint(true);
  up2.noteBall(true);
  up2.notePoint(true); // 8 of 12: 67 %
  const s = up2.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true });
  assert.equal(s && s.dir, 'up');
  assert.equal(s.key, 'B / Y › Next opponent › Club');
  const few = new Coach();
  points(few, COACH.matchPoints - 1, 10);
  assert.equal(few.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }), null, `not before ${COACH.matchPoints} points`);
  const seven = new Coach();
  points(seven, 7, 100); // a 7-0 tiebreak
  assert.equal(seven.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }).dir, 'up', 'a 7-0 first match: ready for more');
  const mid = new Coach();
  points(mid, 12, 10);
  assert.equal(mid.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: false }), null, 'mid-match: 30 points');
  // want more help: 3 of 12 won (25 %), on Easy against Club: the Beginner
  const down = new Coach();
  for (let i = 0; i < 12; i++) {
    down.noteBall(i % 2 === 0);
    down.notePoint(i % 4 === 0);
  }
  const d = down.afterGame({ style: 'easy', difficulty: 'club', matchOver: true });
  assert.equal(d && d.dir, 'down');
  assert.equal(d.difficulty, 'rookie');
  assert.equal(d.key, 'B / Y › Match › Opponent › Beginner');
  assert.match(d.sub, /Want more help/);
  // against the Beginner on Easy there is nothing easier (the coach widens instead)
  const low = new Coach();
  for (let i = 0; i < 12; i++) {
    low.noteBall(false);
    low.notePoint(false);
  }
  assert.equal(low.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true }), null);
  // in a tournament an easier opponent is no suggestion (game.js)
  const g = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', difficulty: 'club', coach: 'on', mode: 'match', format: 'tiebreak', tournament: true });
  let asked = 0;
  g.coach.afterGame = () => (asked++, { dir: 'down', difficulty: 'rookie', key: 'Menu › Match › Opponent › Beginner', sub: 'Want more help? Try' });
  g.state = 'live';
  for (let i = 0; i < 12 && g.state !== 'matchOver'; i++) {
    g.state = 'live';
    g._scorePoint({ type: 'point', winner: 'far', reason: 'winner', call: null }, 1);
  }
  assert.ok(asked > 0, 'the coach was asked');
  assert.equal(g._coachSuggest || null, null);
});

// ------------------------------------------------------------------- 5 --

test('5. a brand-new player\'s first session (the lesson, the first tiebreak, the ball machine): the novice, a cue follower, a 150 ms-late player and a seated left-hander meet the round-9 targets', () => {
  for (const name of ['novice', 'cue follower (0.45 s)', 'timing +150ms sd40', 'left, seated']) {
    const r = playSession(spec(name), RT, { seed: 2 });
    const m = r.match;
    const L = r.lesson.row;
    const serve = (m.legal + L.legal) / Math.max(1, m.serveSwings + L.serveSwings);
    const contact = (m.contacts + L.contacts) / Math.max(1, m.swings + L.swings);
    assert.ok(r.lesson.steps.length === 2, `${name}: both lesson steps (${JSON.stringify(r.lesson.steps)})`);
    assert.ok(serve >= 0.85, `${name}: serves ${m.legal + L.legal} / ${m.serveSwings + L.serveSwings}`);
    assert.ok(contact >= 0.8, `${name}: contact ${(100 * contact).toFixed(0)} %`);
    assert.ok(m.result !== '-' && m.minutes <= 8, `${name}: the first match ${m.result}, ${m.minutes.toFixed(1)} min`);
    assert.ok(r.drill.contacts / r.drill.swings >= 0.75, `${name}: ball machine ${r.drill.contacts} / ${r.drill.swings}`);
  }
});

test('5. the same player at 72, 90 and 120 Hz and with 30-50 ms hitches: contact and points within noise, the cue\'s lead the same', () => {
  const rows = [];
  for (const [fps, hitch] of [[72, 0], [90, 0], [120, 0], [72, 0.03]]) {
    let sw = 0;
    let ct = 0;
    let won = 0;
    let pts = 0;
    const leads = [];
    for (const seed of [1, 2]) {
      const r = playSession(spec('novice'), RT, { seed, lesson: false, drillBalls: 0, format: 'three', points: 40, maxMinutes: 40, fps, hitch, measure: true });
      sw += r.match.swings;
      ct += r.match.contacts;
      won += r.match.won;
      pts += r.match.points;
      leads.push(...r.measure.leads);
    }
    leads.sort((a, b) => a - b);
    rows.push({ fps, hitch, contact: ct / sw, won: won / pts, lead: leads[leads.length >> 1] });
  }
  const txt = rows.map((r) => `${r.fps}${r.hitch ? '+hitches' : ''}: contact ${(100 * r.contact).toFixed(0)} %, won ${(100 * r.won).toFixed(0)} %, cue lead ${r.lead.toFixed(2)} s`).join('; ');
  const c = rows.map((r) => r.contact);
  const l = rows.map((r) => r.lead);
  assert.ok(Math.max(...c) - Math.min(...c) <= 0.05, `contact: ${txt}`);
  assert.ok(Math.min(...rows.map((r) => r.won)) >= 0.5, `won: ${txt}`);
  assert.ok(Math.max(...l) - Math.min(...l) <= 0.04, `cue lead: ${txt}`);
});
