// The coach (round 6, src/game/coach.js; docs/dev/reports/coach-and-drills.md):
// its rules and bounds as pure logic, its persistence, the timing probe
// (easyHit.js TimingProbe) against the scripted timing of the novice, the
// game's wiring (off by default and then the game exactly as before; never
// on Light, Simulation or AI vs AI), what it does for a consistently late
// player and that it leaves a competent one alone, and its cost per frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { Coach, COACH } from '../src/game/coach.js';
import { ASSIST } from '../src/game/assist.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { NoviceHuman, NOVICE_VARIANTS } from './helpers/sloppyHuman.js';
import { playCell, summarizeCell } from './helpers/assistStats.js';
import { fingerprint } from './helpers/fingerprint.js';
import { feedIntent } from '../src/ai/shotMaker.js';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';

const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

test('timing: the window moves toward a consistent bias, by at most 40 ms a swing, never past 150 ms; an unbiased player stays put', () => {
  const c = new Coach();
  let prev = 0;
  for (let i = 0; i < 20; i++) {
    c.noteSwing(0.25 + 0.03 * Math.sin(i * 1.7));
    assert.ok(c.shift - prev <= COACH.shiftRate + 1e-12, 'rate limited');
    prev = c.shift;
    if (i < COACH.minSwings - 1) assert.equal(c.shift, 0, 'nothing before minSwings');
  }
  assert.ok(near(c.shift, COACH.maxShift), `late: +${c.shift}`);
  assert.ok(near(c.cueShift, c.shift), 'the cue moves by the same amount');
  for (let i = 0; i < 40; i++) c.noteSwing(-0.4);
  assert.ok(near(c.shift, -COACH.maxShift), 'and back the other way, bounded');
  // a median: wild swings do not move it; inside the dead band nothing moves
  const u = new Coach();
  const errs = [0.03, -0.04, 0.02, 0.6, -0.01, 0.04, -0.03, -0.6, 0.01, 0.0, 0.02, -0.02];
  for (let k = 0; k < 5; k++) for (const e of errs) u.noteSwing(e);
  assert.equal(u.shift, 0, 'an unbiased player (and two wild swings) keeps the Play style window');
  // NaN (no swing at that ball) is ignored
  u.noteSwing(NaN);
  assert.equal(u.swings, 60);
});

test('zone: widens a step every 2 balls under 75 %, up to 1.35x; eases back a step per 20 balls over 92 %; never below the base', () => {
  const c = new Coach();
  for (let i = 0; i < 5; i++) c.noteBall(false);
  assert.equal(c.widen, 1, 'not before minBalls');
  let last = 1;
  let steps = 0;
  for (let i = 0; i < 40; i++) {
    c.noteBall(i % 3 === 0);
    if (c.widen !== last) {
      assert.ok(near(c.widen - last, COACH.widenStep), 'one step at a time');
      steps++;
      last = c.widen;
    }
  }
  assert.ok(near(c.widen, COACH.maxWiden), `at most ${COACH.maxWiden}: ${c.widen}`);
  assert.equal(steps, 7);
  // contact back to 100 %: 20 good balls in a row (over 92 %) per step back
  let n = 0;
  while (c.contactRate <= COACH.easeAbove) {
    c.noteBall(true);
    n++;
  }
  const w0 = c.widen;
  let k = 0;
  while (c.widen === w0 && k < 100) {
    c.noteBall(true);
    k++;
  }
  assert.ok(k >= COACH.easeBalls - 1 && k <= COACH.easeBalls, `a step back after ${k} good balls`);
  assert.ok(near(c.widen, w0 - COACH.widenStep));
  for (let i = 0; i < 400; i++) c.noteBall(true);
  assert.equal(c.widen, 1, 'never below the Play style');
  // the derived table: the base untouched, the radii and the window scaled, one object
  const base = ASSIST.easy.contact;
  c.widen = 1.2;
  c.version++;
  const t = c.contactCfg(base);
  assert.ok(near(t.headR, base.headR * 1.2) && near(t.armR, base.armR * 1.2) && near(t.window, base.window * 1.2));
  assert.equal(c.contactCfg(base), t, 'the same object each time (no allocation)');
  assert.equal(base.headR, 0.6, 'ASSIST stays frozen');
  c.shift = 0.1;
  c.version++;
  assert.ok(near(c.contactCfg(base).centre, -0.1), "a late swing meets the ball's past");
});

test('pace: 0.8-1.0 from the contact rate (and Auto-move only while contact suffers), at most 0.02 a ball', () => {
  const c = new Coach();
  let prev = 1;
  for (let i = 0; i < 80; i++) {
    c.noteBall(i % 2 === 0);
    assert.ok(Math.abs(c.pace - prev) <= COACH.pace.rate + 1e-12);
    assert.ok(c.pace >= COACH.pace.min - 1e-12 && c.pace <= 1);
    prev = c.pace;
  }
  assert.ok(near(c.pace, COACH.pace.min), `a struggling player: ${c.pace}`);
  for (let i = 0; i < 80; i++) c.noteBall(true);
  assert.ok(near(c.pace, 1), 'back to the Beginner as it is');
  // Auto-move late every time, but every ball hit: no change (a player who walks itself)
  const w = new Coach();
  w.noteAuto(0, 0);
  for (let i = 0; i < 40; i++) {
    w.noteAuto(0, i + 1);
    w.noteBall(true);
  }
  assert.equal(w.pace, 1);
});

test('serve: two floats left unhit in a row slow the next one, four slower still; a hit resets it', () => {
  const c = new Coach();
  const H = ASSIST.easy.hang;
  assert.equal(c.hangCfg(H), H);
  c.noteToss(false);
  assert.equal(c.serveLevel, 0);
  c.noteToss(false);
  assert.equal(c.serveLevel, 1);
  const h1 = c.hangCfg(H);
  assert.ok(h1.speed < H.speed && h1.fast < H.fast && h1.floor < H.floor, 'slower, and held lower before it drops');
  c.noteToss(false);
  c.noteToss(false);
  assert.equal(c.serveLevel, 2);
  c.noteToss(false);
  c.noteToss(false);
  assert.equal(c.serveLevel, COACH.serve.maxLevel, 'bounded');
  c.noteToss(true);
  assert.equal(c.serveLevel, 0);
  assert.equal(c.hangCfg(H), H);
});

test('suggestions: ready for more / want more help after a game, from the last 30 points, once a session each', () => {
  const up = new Coach();
  for (let i = 0; i < 30; i++) {
    up.noteBall(true);
    up.notePoint(i % 4 !== 0); // 75 % won, every ball returned
  }
  const s = up.afterGame({ style: 'easy', difficulty: 'rookie' });
  assert.equal(s.dir, 'up');
  // round 8: on Easy "more" is the next opponent (Assisted only once Pro is beaten: test/round8FirstTen.test.js)
  assert.equal(s.key, 'B / Y › Match › Opponent › Club');
  assert.equal(up.afterGame({ style: 'easy', difficulty: 'rookie' }), null, 'once a session');
  const a = new Coach();
  for (let i = 0; i < 30; i++) {
    a.noteBall(true);
    a.notePoint(true);
  }
  // already on Assisted: the next opponent, where the menu has it (mid-match the Match page's
  // Opponent row; once the match is over the first page's Next opponent)
  assert.equal(a.afterGame({ style: 'full', difficulty: 'rookie' }).key, 'B / Y › Match › Opponent › Club', 'mid-match');
  a.suggested.up = false;
  assert.equal(a.afterGame({ style: 'full', difficulty: 'rookie', matchOver: true }).key, 'B / Y › Next opponent › Club', 'the match over');
  const few = new Coach();
  for (let i = 0; i < 29; i++) few.notePoint(true);
  assert.equal(few.afterGame({ style: 'easy', difficulty: 'rookie' }), null, 'not before 30 points');
  const down = new Coach();
  for (let i = 0; i < 30; i++) {
    down.noteBall(i % 2 === 0);
    down.noteBall(false);
    down.notePoint(i % 10 === 0);
  }
  assert.equal(down.afterGame({ style: 'full', difficulty: 'rookie' }).key, 'B / Y › Play style › Easy');
  const easy = new Coach();
  for (let i = 0; i < 30; i++) {
    easy.noteBall(false);
    easy.notePoint(false);
  }
  assert.equal(easy.afterGame({ style: 'easy', difficulty: 'rookie' }), null, 'nothing easier than Easy');
});

test('persistence: per Play style, versioned, clamped, 30 % back to neutral each session; Reset forgets', () => {
  const c = new Coach();
  for (let i = 0; i < 30; i++) c.noteSwing(0.3);
  for (let i = 0; i < 30; i++) c.noteBall(i % 3 === 0);
  const saved = JSON.parse(JSON.stringify(c.save()));
  assert.equal(saved.v, COACH.version);
  // what is stored is the estimate itself (the median of the last swings: every one 0.3 s late), unclamped
  assert.equal(saved.styles.easy.bias, 0.3);
  const n = new Coach();
  n.restore(saved);
  // restored: clamped to the shift's bound, then 30 % of the way back to neutral
  assert.ok(near(n.memory.easy.bias, COACH.maxShift * 0.7, 1e-9), `decayed: ${n.memory.easy.bias}`);
  assert.ok(near(n.widen, 1 + (saved.styles.easy.widen - 1) * 0.7, 2e-3));
  // the next session starts where a session with that bias would be: less the dead band
  assert.ok(near(n.shift, COACH.maxShift * 0.7 - COACH.dead, 1e-9), `the next session starts from it: ${n.shift}`);
  // the other style is its own
  n.setStyle('full');
  assert.equal(n.shift, 0);
  // junk and other versions: neutral
  for (const junk of [null, 'x', { v: 99, styles: { easy: { bias: 0.1 } } }, { v: 1, styles: { easy: { bias: 'a', widen: 9 } } }, { v: 1, styles: { easy: { bias: 5, widen: -3 } } }]) {
    const j = new Coach();
    j.restore(junk);
    assert.ok(Math.abs(j.shift) <= COACH.maxShift && j.widen >= 1 && j.widen <= COACH.maxWiden, JSON.stringify(junk));
  }
  c.resetAll();
  assert.deepEqual(c.save().styles, { easy: { bias: 0, widen: 1, toss: { side: 0, up: 0, fore: 0 } }, full: { bias: 0, widen: 1 } }); // (round 7 review: Easy's float spot, coach.js toss)
});

test('deterministic: the same events give the same coach (no clock, no randomness)', () => {
  const run = () => {
    const c = new Coach();
    for (let i = 0; i < 200; i++) {
      c.noteSwing(0.18 + 0.1 * Math.sin(i));
      c.noteBall(Math.sin(i * 3.1) > -0.4);
      c.noteAuto(i, i >> 2);
      if (i % 7 === 0) c.noteToss(i % 14 === 0);
      c.notePoint(i % 3 !== 0);
    }
    return JSON.stringify([c.shift, c.widen, c.pace, c.serveLevel, c.bias, c.save()]);
  };
  assert.equal(run(), run());
});

test('the game: off by default and then exactly as before; on Easy, Assisted and (feel pass) Light, never Simulation; a person playing', () => {
  const g = new TennisGame({ seed: 3, assist: 'easy' });
  assert.equal(g.coachOn, false, 'TennisGame without settings: no coach');
  assert.equal(g.coachActive, false);
  assert.equal(g.cueShift, 0);
  const on = new TennisGame({ seed: 3, assist: 'easy', coach: 'on' });
  assert.equal(on.coachActive, true);
  on.coach.shift = 0.12;
  assert.equal(on.cueShift, 0.12, 'the swing-now cue moves with the window');
  on.configure({ assist: 'light' });
  assert.equal(on.coachActive, true, 'Light (feel pass)');
  on.configure({ assist: 'off' });
  assert.equal(on.coachActive, false, 'Simulation stays honest');
  assert.equal(on.cueShift, 0);
  on.configure({ assist: 'full' });
  assert.equal(on.coachActive, true, 'Assisted');
  on.configure({ coach: 'off' });
  assert.equal(on.coachActive, false);
  assert.equal(new TennisGame({ seed: 3, nearPlayer: 'ai', coach: 'on', assist: 'easy' }).coachActive, false, 'AI vs AI: never');
  // a seeded Easy run with the coach off hashes as one without the setting
  const a = fingerprint({ frames: 72 * 40, gameOpts: { assist: 'easy' } });
  const b = fingerprint({ frames: 72 * 40, gameOpts: { assist: 'easy', coach: 'off' } });
  assert.equal(a.hash, b.hash);
});

test("the timing probe reads the novice's scripted timing (within ~40 ms on average)", () => {
  // (9 of 10 pass: the shift is where the coach stands at the end of three matches, on average: one's is 0.06 to 0.15 s by the seed)
  const shifts = { late250: [], early200: [] };
  for (const v of ['late250', 'early200']) for (const seed of [7, 8, 9]) {
    const game = new TennisGame({ seed, sets: 3, difficulty: 'rookie', assist: 'easy', coach: 'on' });
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
    const human = new NoviceHuman({ seed: 1000 + seed, hand: 'right', sloppy: NOVICE_VARIANTS[v].sloppy });
    const pairs = [];
    const note = game.coach.noteSwing.bind(game.coach);
    game.coach.noteSwing = (err) => {
      const sh = human.shots.filter((s) => s.kind === 'ground' && !s.hold).at(-1);
      if (sh && Number.isFinite(sh.timingErr)) pairs.push([err, sh.timingErr]);
      note(err);
    };
    const dt = 1 / 72;
    for (let i = 0; i < 72 * 400; i++) {
      const xr = human.update(dt, game, shell);
      const inp = shell.update(dt, xr, game);
      const from = game.events.length;
      game.step(dt, inp);
      human.observe(game.events, from);
      game.events.length = 0;
    }
    assert.ok(pairs.length >= 25, `${v}: ${pairs.length} swings`);
    const d = pairs.map(([a, b]) => a - b);
    const mean = d.reduce((x, y) => x + y, 0) / d.length;
    const med = [...d].sort((x, y) => x - y)[d.length >> 1];
    assert.ok(Math.abs(mean) < 0.06 && Math.abs(med) < 0.05, `${v}: measured - scripted mean ${mean.toFixed(3)} median ${med.toFixed(3)}`);
    shifts[v].push(game.coach.shift);
    const want = NOVICE_VARIANTS[v].sloppy.timingBias;
    assert.equal(Math.sign(game.coach.shift), Math.sign(want), `${v}: shift ${game.coach.shift}`);
  }
  for (const [v, s] of Object.entries(shifts)) assert.ok(Math.abs(s.reduce((x, y) => x + y, 0) / s.length) >= 0.1, `${v}: shifts ${s.map((x) => x.toFixed(3)).join(', ')}`);
});

test('a consistently late player (250 ms) connects with the coach; a competent player is left alone', () => {
  // (three matches, not one: with 120 points the gain alone swings between +4 and +19 points from seed to seed, mean +11)
  const late = (coach) => {
    const m = { contact: 0, won: 0 };
    for (const seed of [7, 8, 9]) {
      const r = summarizeCell(playCell({ assist: 'easy', difficulty: 'rookie', points: 120, seed, player: 'novice', variant: 'late250', coach }));
      m.contact += r.contact / 3;
      m.won += r.won / 3;
    }
    return m;
  };
  const off = late('off');
  const on = late('on');
  assert.ok(on.contact >= off.contact + 0.05, `contact ${(100 * off.contact).toFixed(0)} % -> ${(100 * on.contact).toFixed(0)} %`);
  assert.ok(on.won > off.won, `won ${(100 * off.won).toFixed(0)} % -> ${(100 * on.won).toFixed(0)} %`);
  const robot = playCell({ assist: 'easy', difficulty: 'rookie', points: 40, seed: 7, player: 'robot', coach: 'on' });
  const r = summarizeCell(robot);
  assert.ok(r.contact >= 0.99, `RobotHuman contact ${r.contact}`);
  assert.ok(Math.abs(robot.coach.shift) <= 0.02 && robot.coach.widen === 1, `RobotHuman: shift ${robot.coach.shift}, zone ${robot.coach.widen}`);
});

test('the Beginner feeds slower at the coach\'s pace (Easy against the Beginner only)', () => {
  const calls = [];
  const g = new TennisGame({ seed: 3, assist: 'easy', difficulty: 'rookie', coach: 'on' });
  g.far.setFeedPace = (k) => calls.push(k);
  g.coach.pace = 0.85;
  g._coachPace();
  assert.deepEqual(calls, [0.85]);
  g.configure({ difficulty: 'club' });
  assert.deepEqual(calls, [0.85, 1], 'Club: as it is');
  // the hook in the feeding code: the launch speed scales, nothing else
  const mk = (feedPace) => {
    let i = 0;
    const rng = () => [0.3, 0.6, 0.2, 0.8, 0.5][i++ % 5];
    const s = { rng, side: 'far', opp: new THREE.Vector3(0.5, 0, 12), oppHanded: 'right', feedPace };
    const intent = { target: new THREE.Vector3(), zone: new THREE.Vector3() };
    return feedIntent(s, intent).speed;
  };
  assert.ok(near(mk(0.8), mk(undefined) * 0.8, 1e-12));
  assert.equal(mk(1), mk(undefined), 'x 1 is exactly the old ball');
});

test('the coach allocates nothing per frame: the timing probe and its notes', () => {
  const script = `
    import * as THREE from 'three';
    import { TimingProbe } from './src/game/easyHit.js';
    import { Coach } from './src/game/coach.js';
    import { ASSIST } from './src/game/assist.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const per = (f) => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) f(); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    const best = (f) => { for (let k = 0; k < 3; k++) per(f); let m = Infinity; for (let k = 0; k < 4; k++) { gc(); const x = per(f); if (x >= 0 && x < m) m = x; } return m; };
    const p = new TimingProbe();
    const v = new THREE.Vector3(0.5, 0.2, -6), ball = new THREE.Vector3(0, 1, 2), head = new THREE.Vector3(0, 1.6, 12.4);
    let q = 0;
    p.begin();
    const f1 = () => { q++; ball.z = 2 + (q % 200) * 0.06; if (q % 200 === 0) { p.contact(q / 72, ball, v, head, 1); } p.now[0] = q / 72; if (p.frame(v, ball, head, 1)) { p.finish(1); p.begin(); } };
    const probe = best(f1);
    const c = new Coach();
    let k = 0;
    const f2 = () => { k++; c.noteSwing(0.2 + 0.01 * (k % 7)); c.noteBall(k % 5 !== 0); c.noteAuto(k, k >> 3); c.contactCfg(ASSIST.easy.contact); c.hangCfg(ASSIST.easy.hang); };
    const notes = best(f2);
    console.log(JSON.stringify({ probe, notes }));`;
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.probe < 1, `TimingProbe: ${r.probe} B a frame`);
  // (once an opponent ball, never a frame: the timing error crosses noteSwing as a double, 16 B)
  assert.ok(r.notes <= 16, `the coach's notes and tables: ${r.notes} B a ball`);
});
