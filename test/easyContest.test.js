// The contest on Easy (docs/dev/STATUS.md "The contest on Easy"): once a
// player steps up from the Beginner, a match on Easy is one. Seeded; the
// bands here are wider than the measured ones (200 points a cell has a
// standard error of ~4 points).
//   1. the reach of Auto-move in a rally against Club and up is a person's
//      run from where you really are (humanShell.js EASY_REACH), less what
//      your own legs do; a serve, Assisted, practice, the Beginner: as before;
//   2. a gentle swing lands shorter against Club and Pro only (assist.js easyVs);
//   3. the opponent's legs are its level's own (profiles.js EASY_LADDER);
//   4. the share of points by player and level, rally length, contact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell, EASY_REACH, EASY_LOST, BLINK_REACH, OWN_LEGS, AUTO_MOVE, AUTO_MOVE_HYBRID, RECOVER } from '../src/game/humanShell.js';
import { Warmup } from '../src/ui/tutorial.js';
import { ASSIST, easyVs, assistShot, makeAssistOut } from '../src/game/assist.js';
import { EASY_OPPONENT, resolveProfile } from '../src/ai/profiles.js';
import { COURT, FAR, NEAR } from '../src/core/constants.js';

installFakeDom();
const { playSession, POPULATION } = await import('./helpers/population.js');
const { FadeScreen } = await import('../src/player/comfort.js');
const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const Z = COURT.halfLength + RECOVER.depth;

// how far over your reach a ball 4 m to the side of the middle is, at.. s from now, you at x = hx
function over({ assist = 'easy', difficulty = 'club', mode = 'match', serve = false, hx = 0, since = 1.3, own = 0, at = 1.2 } = {}) {
  const shell = new HumanShell(new THREE.Group(), { settings: { autoMove: 'autoBlink' } });
  const g = new TennisGame({ seed: 3, nearPlayer: 'human', assist, mode, difficulty });
  g.state = 'live';
  g.lastHitBy = FAR;
  g.time = 10;
  g.referee = { phase: serve ? 'serveFlight' : 'rally' };
  shell._legsOwn.hitAt = 10 - since;
  shell._legsOwn.v = own;
  Object.assign(shell._auto, { at: 10 + at, sx: 4, sz: Z });
  return shell._overReach(g, new THREE.Vector3(hx, 1.7, Z));
}

test('1. Auto-move against Club and up on Easy: a rally ball is reached as a person runs, from where you are; a serve, Assisted, practice as before', () => {
  const R = EASY_REACH.club;
  const can = R.extra + R.speed * (1.2 - R.lead);
  assert.ok(Math.abs(over() - (4 - AUTO_MOVE.slack - can)) < 1e-9, 'from the ready position');
  assert.ok(over() <= 0.6 && over({ at: 1.6 }) < 0, 'a ball 4 m away with time is yours');
  assert.ok(over({ hx: -3.5, since: 0.8 }) > over() + 1, 'pulled wide the other way, not back yet: further to go');
  assert.ok(Math.abs(over({ hx: -3.5, since: 3 }) - over()) < 1e-9, 'time to get back: none the worse for standing there');
  assert.ok(over({ own: 1.4 }) > over() + 0.5, 'a player who runs himself is carried less');
  assert.ok(over({ own: 9 }) <= over() + R.own * (1.2 - R.lead) + 1e-9, '... at most `own` m/s less');
  // the old reach: a serve, Assisted, practice
  const old = 4 - AUTO_MOVE.slack - (BLINK_REACH.extra + BLINK_REACH.speed * (1.2 - BLINK_REACH.lead));
  for (const o of [{ serve: true }, { assist: 'full' }, { mode: 'rally' }]) assert.ok(Math.abs(over({ ...o, hx: -3.5, since: 0.1, own: 3 }) - old) < 1e-9, JSON.stringify(o));
  for (const d of ['club', 'pro', 'legend']) assert.ok(EASY_REACH[d].speed < BLINK_REACH.speed, d);
  assert.equal(EASY_REACH.rookie, undefined, 'never the Beginner');
});

test('1c. no blink for a ball you are beaten by: past EASY_LOST you are not moved; within it you are; on Assisted (9 of 10 pass) no further than blinkMax, past letGo more not at all', () => {
  const go = (sx, assist = 'easy') => {
    const shell = new HumanShell(new THREE.Group(), { settings: { autoMove: 'autoBlink' }, fade: new FadeScreen(null) });
    const g = new TennisGame({ seed: 3, nearPlayer: 'human', assist, mode: 'match', difficulty: 'club' });
    g.state = 'live';
    g.lastHitBy = FAR;
    g.time = 10;
    g.ball.active = false;
    g.landing.hitAt = 9.8; // (audit pass: a blink waits AUTO_MOVE_HYBRID.after s after the opponent's contact)
    shell._legsOwn.hitAt = 5;
    shell.rig.position.set(0, 0, Z);
    Object.assign(shell._auto, { version: 1, at: 11.2, sx, sz: Z });
    shell._startCarry(g);
    return { mode: shell._auto.mode, d: shell._auto.d };
  };
  const R = EASY_REACH.club;
  const can = AUTO_MOVE.slack + R.extra + R.speed * (1.2 - R.lead);
  const near = go(can + EASY_LOST - 0.1);
  assert.equal(near.mode, 'blink');
  assert.ok(Math.abs(near.d - (can - AUTO_MOVE.slack)) < 0.01, `as far as you run: ${near.d.toFixed(2)} m`);
  assert.deepEqual(go(can + EASY_LOST + 0.1), { mode: 'none', d: 0 });
  const H = AUTO_MOVE_HYBRID;
  // (fourth round: a move stops H.step short, a step of yours, not AUTO_MOVE.slack)
  const full = go(H.step + H.blinkMax + H.letGo - 0.1, 'full');
  assert.equal(full.mode, 'blink');
  assert.ok(Math.abs(full.d - H.blinkMax) < 1e-9);
  assert.equal(go(H.step + H.blinkMax + H.letGo + 0.1, 'full').mode, 'none');
});

test('1b. your own legs are learned a ball at a time, and forgotten', () => {
  const shell = new HumanShell(new THREE.Group(), {});
  const g = { state: 'live', lastHitBy: FAR, time: 0, stats: { humanHits: 0 } };
  const ball = (speed) => {
    g.lastHitBy = FAR;
    shell.loco.velocity.set(speed, 0, 0);
    for (let i = 0; i < 72; i++) shell._noteLegs(g, true, speed > 0, 1 / 72);
    g.stats.humanHits++;
    g.lastHitBy = NEAR;
    g.time += 1;
    shell._noteLegs(g, true, false, 1 / 72);
  };
  ball(0);
  for (let i = 0; i < 12; i++) ball(1.4);
  assert.ok(Math.abs(shell._legsOwn.v - 1.4) < 0.05, `a walker: ${shell._legsOwn.v.toFixed(2)} m/s`);
  assert.equal(shell._legsOwn.hitAt, g.time);
  for (let i = 0; i < 12; i++) ball(0);
  assert.ok(shell._legsOwn.v < 0.05 && OWN_LEGS.minMove > 0, 'stands again: carried in full again');
});

test('2. against Club and Pro a gentle swing lands shorter (well over the net, within 1 m of the service line), a full one is the same shot; the Beginner, the Legend and Assisted untouched', () => {
  assert.equal(easyVs(ASSIST.easy, 'rookie'), ASSIST.easy);
  assert.equal(easyVs(ASSIST.easy, 'legend'), ASSIST.easy, 'a novice keeps his depth against the Legend');
  for (const a of ['full', 'light']) assert.equal(easyVs(ASSIST[a], 'club'), ASSIST[a]);
  assert.equal(easyVs(null, 'club'), null);
  const cfg = easyVs(ASSIST.easy, 'club');
  assert.equal(easyVs(ASSIST.easy, 'pro'), cfg, 'one object: nothing allocated at a hit');
  const hit = (c, v) => {
    const o = assistShot(c, { from: new THREE.Vector3(0.5, 0.9, 12), velocity: new THREE.Vector3(0, 3, -8), spin: new THREE.Vector3(), clean: true, serve: null, volley: false, inSpeed: 15, look: null, bunt: false, opponentX: 1, opponentZ: -13, head: new THREE.Vector3(0, 0.3 * v, -0.95 * v) }, makeAssistOut());
    return { in: COURT.halfLength + o.target.z, v: o.speed };
  };
  const soft = hit(cfg, 3);
  assert.ok(soft.in > hit(ASSIST.easy, 3).in + 1.5, `shorter: ${soft.in.toFixed(2)} m inside the baseline`);
  assert.ok(Math.abs(COURT.halfLength - soft.in - COURT.serviceLine) < 1, `by the service line: ${(COURT.halfLength - soft.in).toFixed(2)} m past the net`);
  const full = hit(cfg, 13);
  assert.ok(Math.abs(full.in - hit(ASSIST.easy, 13).in) < 1e-9 && Math.abs(full.v - hit(ASSIST.easy, 13).v) < 1e-9, 'a full swing: the same shot');
});

test('3. the better opponent keeps its own legs, reactions and reach', () => {
  for (const d of ['club', 'pro', 'legend']) {
    const a = resolveProfile(d, 'hard');
    const b = resolveProfile(d, 'hard', EASY_OPPONENT[d]);
    for (const k of ['maxSpeed', 'accel', 'decel', 'burst', 'reach', 'reaction', 'recoverSpeed', 'anticipation']) assert.deepEqual(b[k], a[k], `${d} ${k}`);
    assert.ok(b.shots.forehand.speed[0] <= 1.05 * resolveProfile('legend', 'hard').shots.forehand.speed[0], `${d}: a pace people hit`);
    assert.ok(Math.min(...b.sideMargin, ...b.attackMargin) >= 0.8, `${d}: never at the lines themselves`);
  }
});

// ------------------------------------------------------------------- 4 --

function cell(name, difficulty) {
  const out = { won: 0, pts: 0, sw: 0, ct: 0, oppWon: 0, rally: [], top: 0 };
  for (const seed of [31, 32, 33, 34]) {
    const r = playSession(POPULATION.find((p) => p.name === name), RT, {
      seed,
      lesson: false,
      drillBalls: 0,
      format: 'three',
      points: 50,
      presenter: false,
      difficulty,
      prepare(g) {
        const emit = g._emit.bind(g);
        g._emit = (e) => {
          if (e.type === 'decision' && e.decision.type === 'point') out.rally.push(e.rallyLength);
          return emit(e);
        };
      },
      onFrame(g) {
        out.top = Math.max(out.top, g.far.pose.velocity.length());
      },
    });
    out.won += r.match.won;
    out.pts += r.match.points;
    out.sw += r.match.swings;
    out.ct += r.match.contacts;
    for (const [k, n] of Object.entries(r.match.ends)) if (/^L (winner|ace|service-winner)/.test(k)) out.oppWon += n;
  }
  out.rally.sort((a, b) => a - b);
  out.median = out.rally[Math.floor(out.rally.length / 2)];
  out.share = out.won / out.pts;
  out.contact = out.ct / out.sw;
  return out;
}

// [player, level, the band aimed at (docs/dev/STATUS.md), the test's]
const BANDS = [
  ['able first-timer', 'club', [0.58, 0.68], [0.48, 0.78]],
  ['club player (sloppy)', 'club', [0.58, 0.68], [0.48, 0.78]],
  ['skilled (person)', 'club', [0.65, 0.78], [0.55, 0.88]],
  ['novice', 'club', [0.35, 1], [0.35, 0.7]],
  ['able first-timer', 'pro', [0.35, 0.5], [0.25, 0.6]],
  ['skilled (person)', 'pro', [0.5, 0.6], [0.4, 0.7]],
  ['novice', 'legend', [0.27, 0.35], [0.2, 0.45]],
];
for (const [name, level, aim, band] of BANDS) {
  test(`4. ${name} v ${level} on Easy: a contest (aim ${aim.map((x) => Math.round(100 * x)).join('-')} % of the points)`, () => {
    const c = cell(name, level);
    const tag = `${(100 * c.share).toFixed(0)} % of ${c.pts}, contact ${(100 * c.contact).toFixed(0)} %, rally ${c.median}, the opponent's winners and aces ${c.oppWon}`;
    assert.ok(c.share >= band[0] && c.share <= band[1], tag);
    assert.ok(c.contact >= 0.9, tag);
    assert.ok(c.median >= 4 && c.median <= (level === 'club' ? 12 : 22), tag);
    assert.ok(c.oppWon >= 0.12 * c.pts, `it wins points, not only waits: ${tag}`);
    assert.ok(c.top <= resolveProfile(level, 'hard').maxSpeed * 1.02, `its legs: ${c.top.toFixed(2)} m/s`);
  });
}
