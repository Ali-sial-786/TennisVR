// The feel and controls pass (docs/dev/STATUS.md "Feel and controls pass"), a test a rule:
//   1. relief: an opponent eases off for a player who is losing, hardly for one who returns the ball, never in a tournament or with the coach off
//   2. Light: the coach helps there too, and lets go for a player who lands it; Simulation never
//   3. Auto-move travels less against Club and up: short ways back, no small moves
//   4. the two-handed grip engages by itself once the off hand rests on the handle, never in one-handed play
//   5. your own contact is not delayed by the HRTF panner; the stands' "ooh" and groan
//   6. Simulation's serve help really comes up in your view after three double faults
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { Coach, COACH } from '../src/game/coach.js';
import { ASSIST } from '../src/game/assist.js';
import { HumanShell, AUTO_MOVE_HYBRID } from '../src/game/humanShell.js';
import { TennisGame, SERVE_OFFER } from '../src/game/game.js';
import { Presenter } from '../src/game/presenter.js';
import { Warmup } from '../src/ui/tutorial.js';
import { TwoHandGrip, TWO_HAND } from '../src/player/twoHand.js';
import { VOCAL_GAIN } from '../src/audio/crowdDirector.js';
import { loadSettings, STORAGE_KEY, DEFAULT_SETTINGS } from '../src/ui/settings.js';

installFakeDom();
const { playSession, POPULATION } = await import('./helpers/population.js');
const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const spec = (n) => POPULATION.find((p) => p.name === n);
const base = { lesson: false, presenter: false, drillBalls: 0, format: 'three' };

test('1. relief: a losing novice gets it from Club, a skilled player who returns the ball hardly any, a tournament and the coach off none', () => {
  const run = (name, opts = {}, prepare = () => {}) => {
    let top = 0;
    let sum = 0;
    let n = 0;
    for (const seed of [71, 72, 73, 74]) {
      playSession(spec(name), RT, { ...base, seed, assist: 'easy', difficulty: 'club', points: 50, ...opts, prepare, onFrame: (g) => {
        if (g.state !== 'live') return;
        top = Math.max(top, g._relief || 0);
        sum += g._relief || 0;
        n++;
      } });
    }
    return { top, mean: sum / n };
  };
  // (measured over six seeds: 0.41 and 0.01)
  const novice = run('novice').mean;
  const skilled = run('skilled (person)').mean;
  assert.ok(novice >= 0.25, `the novice ${novice.toFixed(2)}`);
  assert.ok(skilled <= 0.08, `the skilled player ${skilled.toFixed(2)}`);
  assert.equal(run('novice', {}, (g) => { g.opts.tournament = true; }).top, 0, 'a tournament');
  assert.equal(run('novice', {}, (g) => g.configure({ coach: 'off' })).top, 0, 'the coach off');
  // it moves a step at a time and goes with a new opponent
  const c = new Coach();
  for (let i = 0; i < 14; i++) {
    c.noteBall(i % 2 === 0);
    c.notePoint(false);
    const was = c.relief;
    c.reliefStep(COACH.relief.easy.club, true);
    assert.ok(c.relief - was <= COACH.relief.rate + 1e-9 && c.relief <= 1);
  }
  assert.ok(c.relief > 0.9);
  c.reliefReset();
  assert.equal(c.relief, 0);
});

test('2. Light: the coach grows its aim help for a player who misses, its own again for one who lands it; none on Simulation', () => {
  const after = (ok) => {
    const c = new Coach();
    c.setStyle('light');
    for (let i = 0; i < COACH.aim.n; i++) c.noteIn(ok);
    return JSON.stringify(c.aimLight(ASSIST.light));
  };
  assert.notEqual(after(false), JSON.stringify(ASSIST.light), 'a struggler');
  assert.equal(after(true), JSON.stringify(ASSIST.light), 'a player who lands it: Light as it is');
  const g = new TennisGame({ seed: 1, nearPlayer: 'human', assist: 'off' });
  assert.equal(g.coachActive, false);
  // (points won against the Beginner: 5 % and 8 % before; 9 of 10 pass: the novice was meant to win more, 23 -> 34-39 %)
  const won = (name) => {
    let w = 0;
    let n = 0;
    for (const seed of [71, 72, 73, 74]) {
      const r = playSession(spec(name), RT, { ...base, seed, assist: 'light', difficulty: 'rookie', points: 50 });
      w += r.match.won;
      n += r.match.points;
    }
    return w / n;
  };
  const novice = won('novice');
  const able = won('able first-timer');
  assert.ok(novice >= 0.28 && novice <= 0.45, `novice ${novice.toFixed(2)}`);
  assert.ok(able >= 0.3 && able <= 0.5, `able first-timer ${able.toFixed(2)}`);
  // (the return's bigger zone must let go of a good player: it once cost this one 30 points in 100)
  const skilled = won('skilled (person)');
  assert.ok(skilled >= 0.92, `skilled ${skilled.toFixed(2)}`);
});

test('3. Auto-move against Club moves a novice for at most 46 % of live play (55 % before), and contact stays >= 92 %', () => {
  assert.ok(AUTO_MOVE_HYBRID.back.max <= 1.2 && AUTO_MOVE_HYBRID.back.minDist >= 1.5);
  let live = 0;
  let moving = 0;
  let sw = 0;
  let ct = 0;
  for (const seed of [71, 72, 73, 74]) {
    let sh = null;
    const r = playSession(spec('novice'), RT, { ...base, seed, assist: 'easy', difficulty: 'club', points: 50, onShell: (s) => { sh = s; }, onFrame: (g) => {
      if (g.state !== 'live') return;
      live++;
      const A = sh._auto;
      if (A.mode !== 'none' && A.mode !== 'blink' && Math.hypot(sh._drift.x, sh._drift.z) > 0.05) moving++;
    } });
    sw += r.match.swings;
    ct += r.match.contacts;
  }
  assert.ok(moving / live <= 0.46, `moving ${(100 * moving / live).toFixed(0)} %`);
  assert.ok(ct / sw >= 0.92, `contact ${(100 * ct / sw).toFixed(0)} %`);
});

test('4. the two-handed grip on Automatic: engages once the off hand rests on the handle, not as the racket passes it', () => {
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const Q = () => new THREE.Quaternion();
  const mount = Q();
  const racket = { position: V(0.2, 1, 0), quaternion: Q() };
  const run = (g, s, at) => {
    for (let i = 0; i < Math.round(s * 72); i++) g.update(1 / 72, racket, at(i / 72), mount, true);
  };
  const rest = () => ({ position: V(0.2, 1 + TWO_HAND.above, 0), quaternion: Q() });
  const g = new TwoHandGrip();
  g.auto = true;
  run(g, TWO_HAND.autoHold - 0.05, rest);
  assert.equal(g.engaged, false, 'not yet');
  run(g, 0.1, rest);
  assert.equal(g.engaged, true, 'rested there');
  run(g, 0.05, () => ({ position: V(0.5, 1, 0), quaternion: Q() }));
  assert.equal(g.engaged, false, 'let go');
  // near the handle for 0.6 s but sliding along it, and a hand that holds the throat (0.3 m up): neither
  const s = new TwoHandGrip();
  s.auto = true;
  run(s, 0.6, (t) => ({ position: V(0.2 + 0.09 * Math.sin(t * 12), 1.1, 0), quaternion: Q() }));
  run(s, 1, () => ({ position: V(0.2, 1.3, 0), quaternion: Q() }));
  run(s, 1, () => null);
  assert.equal(s.engagements, 0);
  // the default, and a player who had the old one; one who was offered it and stayed One-handed keeps that
  assert.equal(DEFAULT_SETTINGS.backhand, 'auto');
  const load = (o) => loadSettings({ storage: { getItem: (k) => (k === STORAGE_KEY ? JSON.stringify(o) : null) }, search: '' }).backhand;
  assert.equal(load({ v: 8, backhand: 'one' }), 'auto');
  assert.equal(load({ v: 8, backhand: 'one', twoHandTold: true }), 'one');
  assert.equal(load({ v: 8, backhand: 'two' }), 'two');
  assert.equal(load({ v: 9, backhand: 'one' }), 'one');
});

test('4b. no false engagement in scripted one-handed play: the whole population, left-handed, seated and tracking losses included', () => {
  let n = 0;
  let near = 0;
  for (const P of POPULATION) {
    let sh = null;
    let was = false;
    playSession(P, RT, { ...base, seed: 71, assist: 'easy', difficulty: 'rookie', points: 8, onShell: (s) => { sh = s; }, onFrame: () => {
      const x = sh.twoHand.distance < TWO_HAND.on;
      if (x && !was) near++;
      was = x;
    } });
    assert.equal(sh.backhand, 'auto');
    n += sh.twoHand.engagements;
  }
  assert.ok(near >= 20, `the off hand did pass the handle (${near} times)`);
  assert.equal(n, 0);
});

test('5. the stands\' "ooh" and groan are up 4-5 dB, the gasp 7-9 dB (it was a breath at -23 dBFS peak)', () => {
  const db = (a, b) => 20 * Math.log10(a / b);
  for (const [k, was] of [['ooh', 0.36], ['groan', 0.34]]) assert.ok(db(VOCAL_GAIN[k], was) >= 4 && db(VOCAL_GAIN[k], was) <= 5, k);
  assert.ok(db(VOCAL_GAIN.gasp, 0.3) >= 7 && db(VOCAL_GAIN.gasp, 0.3) <= 9, 'gasp');
});

test('6. Simulation\'s serve help is shown in your view after the third double fault, not before', () => {
  let P = null;
  let doubles = 0;
  let shownAt = -1;
  playSession(spec('club player (sloppy)'), { ...RT, Presenter }, { ...base, presenter: true, seed: 1, assist: 'off', difficulty: 'rookie', points: 24, maxMinutes: 20, onPresenter: (p) => { P = p; }, prepare: (g) => {
    const e = g._emit.bind(g);
    g._emit = (x) => {
      if (x.type === 'say' && x.text === 'Double fault') doubles++;
      return e(x);
    };
  }, onFrame: () => {
    const c = P && P.callout.current;
    if (shownAt < 0 && c && JSON.stringify([c.text, c.sub, c.key]).includes('Serve help')) shownAt = doubles;
  } });
  assert.ok(shownAt >= SERVE_OFFER.faults, `shown after ${shownAt} double faults`);
});
