// Closing pass: the ladder, the Assisted step and the CPU (docs/dev/reports/
// playability.md "Closing pass: the ladder"; docs/dev/STATUS.md "Closing
// pass"). Fixed seeds, wide tolerances, each test well under 30 s:
//   1. Club and up against a person on Easy play better (profiles.js
//      EASY_OPPONENT): set only for a human on Easy in a match against Club
//      and up, never the Beginner, another Play style or AI vs AI;
//   2. the ladder on Easy is monotonic for the novice: Beginner > Club > Pro
//      > Legend, the Legend no longer as easy as the Beginner;
//   3. Auto-move's blink against Club and up reaches as far as a quick run
//      (humanShell.js BLINK_REACH); against the Beginner anywhere;
//   4. Assisted is a middle step: a novice who has learned Easy meets the
//      ball, serves in and wins some points; the coach grows Assisted's zone
//      for a struggler only, and offers "back to Easy" early;
//   5. Easy passes or lobs an opponent at the net (assist.js NET_PLAY);
//   6. the CPU serves sooner against a person (game.js _earlyServe, BRISK),
//      once you can see it coming (game.js SERVE_GATE, closing fixes);
//   7. the CPU comes to the net, and no longer sprints through its forehands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { Warmup } from '../src/ui/tutorial.js';
import { Coach, COACH } from '../src/game/coach.js';
import { ASSIST, NET_PLAY, assistShot, makeAssistOut } from '../src/game/assist.js';
import { EASY_OPPONENT, ASSISTED_OPPONENT, LIGHT_OPPONENT } from '../src/ai/profiles.js';
import { AIPlayer } from '../src/ai/aiPlayer.js';
import { HeadlessMatch } from './helpers/headlessMatch.js';
import { STYLE_ROWS, autoMoveState } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';
import { COURT, FAR } from '../src/core/constants.js';
import { Presenter } from '../src/game/presenter.js';
import { FadeScreen } from '../src/player/comfort.js';
import { CAPTION_CLASS } from '../src/ui/callout.js';

installFakeDom();
const { playSession, POPULATION } = await import('./helpers/population.js');
const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const spec = (name) => POPULATION.find((p) => p.name === name);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// points won, contact, serves in over a few seeded sessions (no lesson, no presenter)
function cell(name, assist, difficulty, seeds, points = 40) {
  let won = 0;
  let pts = 0;
  let sw = 0;
  let ct = 0;
  let ssw = 0;
  let legal = 0;
  for (const seed of seeds) {
    const r = playSession(spec(name), RT, { seed, lesson: false, drillBalls: 0, format: 'three', points, presenter: false, difficulty, assist });
    won += r.match.won;
    pts += r.match.points;
    sw += r.match.swings;
    ct += r.match.contacts;
    ssw += r.match.serveSwings;
    legal += r.match.legal;
  }
  return { won: won / pts, contact: ct / Math.max(1, sw), serveIn: legal / Math.max(1, ssw), pts };
}

// ------------------------------------------------------------------- 1 --

test('1. the better Easy opponent is set only for a person on Easy in a match against Club and up (9 of 10 pass: and on Assisted and Light one of its own)', () => {
  const vs = (o) => new TennisGame({ seed: 1, nearPlayer: 'human', mode: 'match', ...o }).far._vsEasy;
  assert.equal(vs({ assist: 'easy', difficulty: 'club' }), EASY_OPPONENT.club);
  assert.equal(vs({ assist: 'easy', difficulty: 'legend' }), EASY_OPPONENT.legend);
  assert.equal(vs({ assist: 'easy', difficulty: 'rookie' }), null, 'never the Beginner');
  for (const k of ['club', 'pro', 'legend']) assert.equal(vs({ assist: 'full', difficulty: k }), ASSISTED_OPPONENT[k]);
  assert.equal(vs({ assist: 'full', difficulty: 'rookie' }), null);
  for (const k of ['club', 'pro', 'legend']) assert.equal(vs({ assist: 'light', difficulty: k }), LIGHT_OPPONENT[k]);
  assert.equal(vs({ assist: 'light', difficulty: 'rookie' }), null);
  assert.equal(vs({ assist: 'off', difficulty: 'pro' }), null, 'never off');
  assert.equal(new TennisGame({ seed: 1, nearPlayer: 'ai', difficulty: 'pro', assist: 'easy' }).far._vsEasy, null, 'never AI vs AI');
  // a Play style change turns it off; the profile is the level's again
  const g = new TennisGame({ seed: 1, nearPlayer: 'human', mode: 'match', assist: 'easy', difficulty: 'pro' });
  assert.equal(g.far._vsEasy, EASY_OPPONENT.pro);
  g.configure({ assist: 'off' });
  assert.equal(g.far._vsEasy, null);
  // (9 of 10 pass: compared with the level's own: Easy's Pro is not the surer one any more)
  assert.equal(g.far.prof.err.dir, new TennisGame({ seed: 1, nearPlayer: 'human', mode: 'match', assist: 'off', difficulty: 'pro' }).far.prof.err.dir, 'its own execution error again');
});

// ------------------------------------------------------------------- 2 --

test('2. the ladder on Easy (the novice, 3 seeds x 40 points): Beginner > Club > Pro > Legend, the Legend well under the Beginner', () => {
  const seeds = [11, 12, 13];
  const w = {};
  for (const d of ['rookie', 'club', 'pro', 'legend']) w[d] = cell('novice', 'easy', d, seeds).won;
  const tag = Object.entries(w).map(([k, v]) => `${k} ${(100 * v).toFixed(0)} %`).join(', ');
  assert.ok(w.rookie > w.club && w.club > w.pro - 0.03 && w.pro > w.legend - 0.03, `monotonic (3 points of noise): ${tag}`);
  assert.ok(w.rookie >= 0.62, `a first match against the Beginner stays easy: ${tag}`);
  assert.ok(w.rookie - w.legend >= 0.18, `the Legend is a real step up (was 80 vs 67 %): ${tag}`);
  assert.ok(w.legend >= 0.25 && w.legend <= 0.6, `the Legend still loses points to a novice: ${tag}`);
});

// ------------------------------------------------------------------- 3 --

test('3. Auto-move against Club and up: a blink reaches a quick run, not the whole court; against the Beginner anywhere', () => {
  // a ball nobody reaches in time from the middle: the comfort spot 5.5 m from the ready position, 0.55 s off
  const run = (difficulty) => {
    const g = new TennisGame({ seed: 1, nearPlayer: 'human', mode: 'match', assist: 'easy', difficulty });
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: 'autoBlink' } });
    shell.blinkGlide = 0; // (every move a blink: the reach rule itself)
    g.state = 'live';
    g.lastHitBy = 'far';
    const A = shell._auto;
    A.sx = -5.5;
    A.sz = COURT.halfLength + 0.8;
    A.at = g.time + 0.55;
    shell.loco.rig.position.set(3, 0, COURT.halfLength + 0.8);
    shell._startCarry(g);
    return A.mode === 'blink' ? Math.hypot(A.blinkX, A.blinkZ) : 0;
  };
  const rookie = run('rookie');
  const legend = run('legend');
  assert.ok(rookie > 6, `the Beginner: carried all the way (${rookie.toFixed(2)} m)`);
  assert.ok(legend < rookie - 2, `the Legend: a quick run's worth only (${legend.toFixed(2)} m)`);
});

// ------------------------------------------------------------------- 4 --

test('4. Assisted is a middle step: a novice meets >= 60 % of the balls, serves >= 60 % in and wins some points; a club player as before', () => {
  const n = cell('novice', 'full', 'rookie', [21, 22, 23]);
  const tag = `novice: won ${(100 * n.won).toFixed(0)} %, contact ${(100 * n.contact).toFixed(0)} %, serves in ${(100 * n.serveIn).toFixed(0)} %`;
  assert.ok(n.contact >= 0.6, tag);
  assert.ok(n.serveIn >= 0.6, tag);
  assert.ok(n.won >= 0.18 && n.won <= 0.6, `${tag} (was 0 %)`);
  const c = cell('club player (sloppy)', 'full', 'rookie', [21, 22]);
  assert.ok(c.won >= 0.55 && c.won <= 0.85, `club player: won ${(100 * c.won).toFixed(0)} % (was 67 %)`);
  // what carries over from Easy, explicitly
  assert.equal(ASSIST.full.cue, true, 'the swing-now cue');
  assert.equal(ASSIST.full.toss, 'hang', 'a floating toss ...');
  assert.ok(ASSIST.full.hang.speed > ASSIST.easy.hang.speed, '... that falls faster than Easy\'s');
  assert.ok(ASSIST.full.contact.zone && ASSIST.full.contact.headR < ASSIST.easy.contact.headR / 2, 'a swing-to-hit zone, smaller');
  assert.equal(ASSIST.full.ownAim, true, 'your own aim');
  assert.equal(autoMoveState({ ...DEFAULT_SETTINGS, assist: 'full' }), 'blink', 'Auto-move at your setting');
  for (const r of STYLE_ROWS) assert.ok(r.desc.length <= 36, r.desc);
});

test('4b. the coach on Assisted: the zone grows for a struggler (up to 4x), never for a player who returns the ball; "back to Easy" after any game from 12 points', () => {
  const grow = (rate, beginner = true) => {
    const c = new Coach();
    c.setStyle('full');
    c.setBeginner(beginner);
    for (let i = 0; i < 80; i++) c.noteBall((i * rate) % 1 < rate - 1e-9);
    return c.widen;
  };
  assert.ok(grow(0.5) > 3.5 && grow(0.5) <= COACH.full.maxWiden + 1e-9, `a struggler: x ${grow(0.5).toFixed(2)}`);
  assert.equal(grow(1), 1, 'a player who returns everything: as it is');
  // (third round) against Club and up a little further (it was the same: a novice met 7 balls in 10 there)
  assert.ok(grow(0.5, false) > 4 && grow(0.5, false) <= COACH.fullUp.maxWiden + 1e-9 && COACH.fullUp.maxWiden <= 5, `v Club: x ${grow(0.5, false).toFixed(2)}`);
  assert.equal(grow(1, false), 1);
  const easyCoach = new Coach();
  for (let i = 0; i < 80; i++) easyCoach.noteBall(i % 2 === 0);
  assert.ok(easyCoach.widen <= COACH.maxWiden + 1e-9, 'Easy keeps its own limit');
  const c = new Coach();
  c.setStyle('full');
  for (let i = 0; i < 12; i++) {
    c.noteBall(i % 3 === 0);
    c.notePoint(i % 6 === 0);
  }
  const s = c.afterGame({ style: 'full', difficulty: 'rookie', matchOver: false });
  assert.ok(s && s.dir === 'down' && /Easy/.test(s.key), `back to Easy mid-match: ${s && s.key}`);
  const e = new Coach();
  for (let i = 0; i < 12; i++) e.notePoint(false);
  assert.equal(e.afterGame({ style: 'easy', difficulty: 'club', matchOver: false }), null, 'Easy: still 30 points mid-match');
});

// ------------------------------------------------------------------- 5 --

test('5. Easy against an opponent at the net: a swing passes it down the open side, a gentle one lobs it', () => {
  const cfg = ASSIST.easy;
  const base = { from: V(0.5, 0.9, 12), velocity: V(0, 3, -8), spin: V(0, 0, 0), clean: true, serve: null, volley: false, inSpeed: 15, look: null, bunt: false, opponentX: 1.0, opponentZ: -3 };
  const pass = assistShot(cfg, { ...base, head: V(-0.5, 1, -9) }, makeAssistOut());
  assert.equal(pass.passing, 1);
  assert.ok(pass.target.x < -2.5, `down the side away from it (x ${pass.target.x.toFixed(2)})`);
  const lob = assistShot(cfg, { ...base, head: V(0, 2, -2.5) }, makeAssistOut());
  assert.equal(lob.passing, 2);
  assert.ok(lob.velocity.y > 7, `up and over it (vy ${lob.velocity.y.toFixed(1)} m/s)`);
  // at the baseline: the ordinary safe deep ball
  const deep = assistShot(cfg, { ...base, opponentZ: -12.5, head: V(-0.5, 1, -9) }, makeAssistOut());
  assert.equal(deep.passing, 0);
  assert.ok(NET_PLAY.z < COURT.serviceLine + 0.1);
});

// ------------------------------------------------------------------- 6 --

// (closing fixes) measured on screen, as the headset shows it: the real
// Presenter (its score caption, its cards), the shell's fade, the serve gate
// (game.js SERVE_GATE); the voice's 'say' event is not what you read.
test('6. the CPU serves sooner against a person, once you can see it coming: the point to its serve <= 7.5 s at the median; every CPU toss >= 1.6 s after the score caption came up, none with a card up, its motion >= 1.0 s after the fade cleared (a re-centre included)', () => {
  const RT6 = { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas };
  const run = (mode) => {
    const rows = [];
    for (const seed of [1, 2, 3]) {
      const fade = new FadeScreen(null);
      let P = null;
      let shell = null;
      let cur = null;
      let key = '';
      let lastPhase = 'idle';
      let pressed = -1;
      playSession(spec('novice'), RT6, {
        seed,
        lesson: false,
        drillBalls: 0,
        fade,
        onShell: (s) => (shell = s),
        onPresenter: (p) => (P = p),
        prepare: (g) => {
          const emit = g._emit.bind(g);
          g._emit = (e) => {
            if (e.type === 'decision' && e.decision.type === 'point') cur = { dec: g.time, cap: NaN, clear: NaN, motion: NaN, toss: NaN, card: '' };
            if (cur && e.type === 'toss' && e.by === FAR && !(cur.toss >= 0)) {
              cur.toss = g.time;
              const c = P.callout.current;
              cur.card = c && c.cls >= CAPTION_CLASS.card ? c.text : '';
            }
            if (cur && e.type === 'hit' && e.by === FAR && e.serve) {
              if (cur.toss >= 0) rows.push({ ...cur, contact: g.time });
              cur = null;
            }
            if (cur && e.type === 'state' && e.state === 'live' && g.server !== FAR) cur = null;
            return emit(e);
          };
        },
        onFrame: (g) => {
          fade.update(1 / 72);
          if (!cur || !P) return;
          if (P._scoreCallKey !== key) {
            key = P._scoreCallKey;
            cur.cap = g.time; // the score's caption came up (presenter.js _scoreDueFrame)
          }
          if (lastPhase !== 'idle' && shell.spawnPhase === 'idle') cur.clear = g.time;
          lastPhase = shell.spawnPhase;
          if (g.far._serveStage === 'motion' && g.server === FAR && !(cur.motion >= 0)) cur.motion = g.time;
          if (mode === 'skip' && g.state === 'pointOver' && g.stateTime > 0.3 && pressed !== cur.dec) {
            pressed = cur.dec;
            g.skip(true);
          }
          if (mode === 'recentre' && g.state === 'ready' && g.server === FAR && g.stateTime > 0.25 && shell.spawnPhase === 'idle' && pressed !== cur.dec && !(cur.motion >= 0)) {
            pressed = cur.dec;
            g.skip(); // A / X between points, or the headset's recentre (main.js)
          }
        },
      });
    }
    return rows;
  };
  const med = (x) => [...x].sort((p, q) => p - q)[Math.floor((x.length - 1) / 2)];
  for (const mode of ['plain', 'skip', 'recentre']) {
    const rows = run(mode);
    const dec = rows.map((r) => r.contact - r.dec);
    assert.ok(rows.length >= 8, `${mode}: ${rows.length} CPU serves`);
    if (mode !== 'recentre') assert.ok(med(dec) <= 7.5, `${mode}: the point to the CPU's serve ${med(dec).toFixed(2)} s at the median (round 9: 12.4 s)`);
    for (const r of rows) {
      assert.ok(r.toss - r.cap >= 1.6, `${mode}: the score caption up ${(r.toss - r.cap).toFixed(2)} s before the CPU's toss`);
      assert.equal(r.card, '', `${mode}: a card up at the CPU's toss`);
      if (r.clear >= 0) assert.ok(r.motion - r.clear >= 1.0 - 1e-6, `${mode}: its serve motion ${(r.motion - r.clear).toFixed(2)} s after the fade cleared`);
    }
    if (mode === 'recentre') assert.ok(rows.filter((r) => r.clear > r.dec).length >= 8, 'the re-centres were made (and faded)');
  }
});

// ------------------------------------------------------------------- 7 --

test('7. the CPU comes to the net and meets a wide ball planted: Legend v Legend volleys + overheads up (>= 2.2 % of shots), the net player wins 45-75 % of net points, forehand feet speed p90 <= 3.2 m/s (was 4.85)', () => {
  const rec = [];
  const orig = AIPlayer.prototype._rallyHit;
  AIPlayer.prototype._rallyHit = function (now, ctx) {
    const v = this.pose.velocity.length();
    const type = this._stroke.type;
    const a = orig.call(this, now, ctx);
    if (a) rec.push({ type, v });
    return a;
  };
  let net = 0;
  let netWon = 0;
  let won = 0;
  let pts = 0;
  try {
    for (const seed of [1, 2, 3]) {
      const st = new HeadlessMatch({ near: { skill: 'legend' }, far: { skill: 'legend' }, seed }).play(120);
      for (const k of ['near', 'far']) {
        net += st.netPoints[k].n;
        netWon += st.netPoints[k].won;
      }
      won += st.pointsWon.near;
      pts += st.points;
    }
  } finally {
    AIPlayer.prototype._rallyHit = orig;
  }
  const vol = rec.filter((r) => /Volley|overhead/.test(r.type)).length / rec.length;
  const fh = rec.filter((r) => r.type === 'forehand').map((r) => r.v).sort((a, b) => a - b);
  const p90 = fh[Math.floor(0.9 * (fh.length - 1))];
  assert.ok(vol >= 0.022, `volleys + overheads ${(100 * vol).toFixed(1)} % (was ~1.9 % over 4 x 150 points; 2.9 % now)`);
  assert.ok(net >= 20 && netWon / net >= 0.45 && netWon / net <= 0.75, `net points ${net}, won by the net player ${((100 * netWon) / net).toFixed(0)} %`);
  assert.ok(p90 <= 3.2, `forehand feet speed at contact p90 ${p90.toFixed(2)} m/s (was 4.85; 2.8 over 4 x 150 points)`);
  assert.ok(Math.abs(won / pts - 0.5) < 0.12, `even: ${((100 * won) / pts).toFixed(0)} %`);
});
