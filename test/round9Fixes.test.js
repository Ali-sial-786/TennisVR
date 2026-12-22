// Round 9, the final fix pass (two reviews of round 9). One test (or a few)
// per item:
//   A. the coach's edge: never in a first match, only for a player who beat
//      this opponent, was told "You're ready for more" and stayed; down at
//      once when not earned; reset at every match start / opponent / style /
//      mode; never a serve, a drill, a tournament; capped; visible; reported;
//   B. the suggestions' paths name the button (B / Y), a tournament never
//      uses one up;
//   C. the ball kid's pick-up never hides the next ball, its return eases;
//   D. the ball machine's feeds: taken at 0.9-1.15 m with time to see them,
//      the approach ball playable, the lob's Speed, bests per pattern and speed;
//   E. the panels: the end screen within +15 .. -25 deg, cards under the far
//      server, the lesson panel clear of the note, the menu over confetti,
//      the trophy table's side;
//   F. audio: contacts and bounces always get an HRTF voice, the cue tick and
//      the chime never take one, the stands ahead / behind;
//   G. the venue's vertex shader within the headset's uniform budget, and a
//      fallback when it fails;
//   H. tools/dist-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { TennisGame, EDGE_NOTICE } from '../src/game/game.js';
import { Coach, COACH } from '../src/game/coach.js';
import { ASSIST } from '../src/game/assist.js';
import { HumanShell } from '../src/game/humanShell.js';
import { Warmup } from '../src/ui/tutorial.js';
import { diag } from '../src/game/diag.js';
import { buildReport } from '../src/ui/sessionReport.js';
import { NEAR, FAR } from '../src/core/constants.js';

installFakeDom();
const { Presenter } = await import('../src/game/presenter.js');
const { playSession, POPULATION } = await import('./helpers/population.js');
const RT = { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas };
const spec = (name) => POPULATION.find((p) => p.name === name);
// an able first-timer: a good eye, fast swings (13-18 m/s), no wild swipes
const ABLE = Object.freeze({ name: 'able first-timer (13-18 m/s)', axis: 'skilled', traits: { swing: [13, 18], contactSd: 0.15, timingSd: 0.08, wild: 0 } });
const E = COACH.edge;

// n points into a coach, every ball returned; won(i) says which
function play(c, n, won, ok = true, hit = true) {
  for (let i = 0; i < n; i++) {
    c.noteBall(hit);
    c.notePoint(won(i), ok);
  }
}
// a coach that beat the Beginner on Easy, was told "You're ready for more" and started another match against it
function earned(difficulty = 'rookie') {
  const c = new Coach();
  c.matchStart();
  play(c, 7, () => true, false);
  c.noteMatch(true, difficulty, 'easy');
  const s = c.afterGame({ style: 'easy', difficulty, matchOver: true });
  assert.equal(s && s.dir, 'up');
  assert.ok(!c.edgeEarned(difficulty), 'not in the match the suggestion was made in');
  c.matchStart(); // Play again: the same opponent
  return c;
}

// ------------------------------------------------------------------- A --

test('A. the edge never rises in a first match, however well you play: not before beating this opponent, being told "ready for more" and choosing to play it again', () => {
  // a first match: 30 points won, every ball returned: nothing
  const c = new Coach();
  c.matchStart();
  play(c, 30, () => true, c.edgeEarned('rookie'));
  assert.equal(c.edge, 0);
  // beaten, but never told: nothing
  const b = new Coach();
  b.noteMatch(true, 'rookie', 'easy');
  b.matchStart();
  assert.equal(b.edgeEarned('rookie'), false);
  // told and stayed, but against another opponent now: nothing
  const o = earned('rookie');
  assert.equal(o.edgeEarned('club'), false, 'Club is a new opponent');
  // told, and Play again: it may rise, only from the 10th point of this match
  const e = earned('rookie');
  assert.equal(e.edgeEarned('rookie'), true);
  play(e, E.points - 1, () => true);
  assert.equal(e.edge, 0, `not before ${E.points} points of this match`);
  play(e, 1, () => true);
  assert.equal(e.edge, E.step);
  play(e, 5, () => true);
  assert.equal(e.edge, E.max, `capped at ${E.max} (half of round 9's 1)`);
  assert.ok(E.max <= 0.5);
});

test('A. the edge steps down whenever it is not earned: a step a point under 70 %, straight to 0 under 55 % won or 90 % contact, or with help in use', () => {
  const e = earned();
  play(e, 12, () => true);
  assert.equal(e.edge, E.max);
  // 3 points lost: the window 7 of 10 (the rise still holds)
  play(e, 3, () => false);
  assert.equal(e.edge, E.max, '7 of 10');
  play(e, 1, () => false);
  assert.equal(e.edge, E.max - E.step, '6 of 10: one step down');
  play(e, 1, () => false);
  assert.equal(e.edge, 0, '5 of 10 (< 55 %): straight to 0');
  // contact under 90 %
  const f = earned();
  play(f, 12, () => true);
  for (let i = 0; i < 3; i++) {
    f.noteBall(false);
    f.noteBall(true);
    f.notePoint(true, true);
  }
  assert.equal(f.edge, 0, 'contact 15 / 18 in the window: 0');
  // no dead band: won 65 % holds it no longer (a long run at 60 % kept round 9's edge at 1)
  const g = earned();
  play(g, 12, () => true);
  play(g, 30, (i) => i % 5 < 3);
  assert.equal(g.edge, 0, '60 % for 30 points: 0');
  // not allowed any more (the caller's ok): 0 at once
  const h = earned();
  play(h, 12, () => true);
  play(h, 1, () => true, false);
  assert.equal(h.edge, 0);
});

test('A. the edge is 0 and its window restarts at every match start, opponent, Play style or mode change, "New player" and a carried coach (tournament); old points never count', () => {
  const g = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', difficulty: 'rookie', coach: 'on', mode: 'match', format: 'one' });
  const c = g.coach;
  c.noteMatch(true, 'rookie', 'easy');
  c._upFor = 'rookie';
  c._upAt = c._matches - 1;
  assert.equal(g._edgeOk, true);
  const charge = () => {
    c.edge = E.max;
    c._edgeN = 20;
  };
  const cases = [
    ['restart', () => g.restart()],
    ['opponent', () => g.configure({ difficulty: 'club' })],
    ['play style', () => g.configure({ assist: 'full' })],
    ['back to Easy', () => g.configure({ assist: 'easy' })],
    ['mode (drill)', () => g.configure({ mode: 'drill' })],
    ['mode (match)', () => g.configure({ mode: 'match' })],
    ['New player', () => g.resetCoach()],
  ];
  for (const [what, act] of cases) {
    charge();
    act();
    assert.equal(c.edge, 0, what);
    assert.equal(c._edgeN, 0, `${what}: the window restarted`);
  }
  // a coach carried into another game (main.js startGame: a tournament match starting or ending)
  const t = new TennisGame({ seed: 4, nearPlayer: 'human', assist: 'easy', difficulty: 'rookie', coach: 'on', mode: 'match', tournament: true });
  charge();
  t.useCoach(c);
  assert.equal(t.coach, c);
  assert.equal(c.edge, 0);
  assert.equal(t._edgeOk, false, 'never in a tournament');
  c.edge = E.max;
  assert.equal(t.coachEdgeOn, false, 'a tournament match never applies it');
  // old points: a match won 10-0 then a restart: the new match needs its own 10 points
  const e = earned();
  play(e, 10, () => true);
  e.matchStart();
  play(e, E.points - 1, () => true);
  assert.equal(e.edge, 0, 'the last match\'s points do not count');
  // never stored
  assert.ok(!JSON.stringify(e.save()).includes('edge'));
});

test('A. capped and never looser on a wild swipe: strength >= 0.875, the wild blend at least the normal one', () => {
  const c = new Coach();
  for (const e of [0.25, 0.5, 1]) {
    c.edge = e;
    const a = c.aimCfg(ASSIST.easy).aim;
    assert.ok(a.strength >= 1 - E.strength * E.max - 1e-9, `edge ${e}: strength ${a.strength}`);
    assert.ok(a.wild >= a.strength, `edge ${e}: wild ${a.wild} vs strength ${a.strength}`);
  }
  c.edge = 0;
  assert.equal(c.aimCfg(ASSIST.easy), ASSIST.easy);
});

test('A. a first match never raises it for real players: the club player, an able first-timer (13-18 m/s) and the novice, in their first match and in their first match against a new opponent', () => {
  let points = 0;
  const watch = (g) => {
    const step = g.coach._edgeStep.bind(g.coach);
    g.coach._edgeStep = (ok) => {
      step(ok);
      points++;
      assert.equal(g.coach.edge, 0, `${g.difficulty}: the edge rose`);
    };
  };
  for (const sp of [spec('club player (sloppy)'), ABLE, spec('novice')]) {
    for (const seed of [1, 2]) {
      // the very first match (a one-set match: plenty of points)
      const r = playSession(sp, RT, { seed, lesson: false, presenter: false, drillBalls: 0, format: 'one', points: 24, maxMinutes: 20, prepare: watch });
      assert.ok(r.match.points >= 12, `${sp.name}: ${r.match.points} points`);
      // the first match against Club, having beaten the Beginner and been told "ready for more"
      const r2 = playSession(sp, RT, {
        seed,
        lesson: false,
        presenter: false,
        drillBalls: 0,
        format: 'one',
        points: 16,
        maxMinutes: 20,
        difficulty: 'club',
        prepare: (g) => {
          g.coach.noteMatch(true, 'rookie', 'easy');
          g.coach._upFor = 'rookie';
          g.coach._upAt = g.coach._matches - 1;
          watch(g);
        },
      });
      assert.ok(r2.match.points >= 8);
    }
  }
  assert.ok(points > 100, `${points} points watched`);
});

test('A. the rise path in a real match: the club player who beat the Beginner, was told and stayed gets it from the 10th point, with one caption and "Aim help: reduced"; the report shows it', () => {
  diag.reset();
  let calls = 0;
  let game = null;
  const captions = [];
  const r = playSession(spec('club player (sloppy)'), RT, {
    seed: 1,
    lesson: false,
    presenter: false,
    drillBalls: 0,
    format: 'one',
    points: 30,
    maxMinutes: 25,
    prepare: (g) => {
      game = g;
      g.coach.noteMatch(true, 'rookie', 'easy');
      g.coach._upFor = 'rookie';
      g.coach._upAt = g.coach._matches - 1;
      const aim = g.coach.aimCfg.bind(g.coach);
      g.coach.aimCfg = (b) => (calls++, aim(b));
      const emit = g._emit.bind(g);
      g._emit = (e) => {
        if (e.type === 'call' && e.coach && e.coach.dir === 'edge') captions.push(e);
        return emit(e);
      };
    },
  });
  assert.ok(r.match.points >= 20);
  assert.ok(calls > 0, 'its groundstrokes used the edge');
  assert.equal(captions.length, 1, 'one caption a match');
  assert.equal(captions[0].text, EDGE_NOTICE.text);
  assert.match(EDGE_NOTICE.text, /B \/ Y › Match › Opponent/);
  const snap = diag.snapshot();
  const rep = buildReport(snap);
  assert.ok(rep.numbers.coachEdge > 0, 'coach.edge in the report');
  assert.ok(rep.rows.some((x) => /^COACH EDGE {2}0\.\d+ · aim help less · out\/net \d+$/.test(x)), rep.rows.join(' | '));
  assert.ok(rep.rows.filter((x) => x.startsWith('COACH')).every((x) => x.length <= 45));
  // the Paused page's status says so while it is on
  game.coach.edge = E.max;
  assert.equal(game.coachEdgeOn, true);
});

test('A. "Aim help: reduced" on the Paused page while the edge is on (beside the score), nothing when off', async () => {
  const { VRMenu } = await import('../src/ui/vrMenu.js');
  const { PauseMenu, AIM_REDUCED } = await import('../src/ui/pauseMenu.js');
  const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
  let on = true;
  const menu = new VRMenu({ canvas: fakeCanvas(1024, 1024) });
  const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS }, scoreLine: () => 'You 3–1 Beginner\nTiebreak · You serve', aimLine: () => (on ? AIM_REDUCED : '') });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  assert.equal(menu.status, 'You 3–1 Beginner · Aim help: reduced\nTiebreak · You serve');
  on = false;
  pause.close?.();
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  assert.equal(menu.status, 'You 3–1 Beginner\nTiebreak · You serve');
});

test('A. the edge never touches a serve, the ball machine, a tournament or the lesson (the game\'s own paths, the edge forced to 0.5 every frame): assistShot gets the plain table', () => {
  const run = (opts, tournament) => {
    const seen = { live: 0, other: [] };
    const r = playSession(spec('club player (sloppy)'), RT, {
      seed: 2,
      presenter: false,
      format: 'one',
      maxMinutes: 25,
      ...opts,
      prepare: (g) => {
        g.coach.noteMatch(true, 'rookie', 'easy');
        g.coach._upFor = 'rookie';
        g.coach._upAt = -1;
        if (tournament) g.opts.tournament = true;
        const aim = g.coach.aimCfg.bind(g.coach);
        g.coach.aimCfg = (b) => {
          if (g.state === 'live' && g.mode === 'match' && !tournament) seen.live++;
          else seen.other.push(`${g.mode}/${g.state}`);
          return aim(b);
        };
      },
      onFrame: (g) => {
        g.coach.edge = E.max;
      },
    });
    return { r, seen };
  };
  // a match and then the ball machine: the edge on every groundstroke in the match, never a serve, never a drill ball
  const a = run({ lesson: false, drillBalls: 8, format: 'tiebreak' }, false);
  assert.ok(a.seen.live > 0, 'the match\'s groundstrokes');
  assert.deepEqual(a.seen.other, [], 'never a serve (state toss) or the ball machine');
  assert.ok(a.r.match.serveHits > 0, `serves were hit (${a.r.match.serveHits})`);
  assert.ok(a.r.drill.drillHits > 0, `drill balls were hit (${a.r.drill.drillHits})`);
  // the lesson (serve and rally steps), then a tournament match: never
  const b = run({ lesson: true, drillBalls: 0, points: 10 }, true);
  assert.equal(b.seen.live, 0);
  assert.deepEqual(b.seen.other, []);
  assert.ok(b.r.lesson.row.contacts > 0 && b.r.match.contacts > 0);
});

// ------------------------------------------------------------------- B --

test('B. a tournament never uses up the session\'s suggestions: the struggling player\'s "want more help" still comes in the next ordinary match', () => {
  const g = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', difficulty: 'club', coach: 'on', mode: 'match', format: 'tiebreak', tournament: true });
  const cards = () => g.events.filter((e) => e.type === 'call' && e.coach);
  for (let i = 0; i < 12 && !g.score.isOver; i++) {
    g.state = 'live';
    g.coach.noteBall(i % 2 === 0);
    g._scorePoint({ type: 'point', winner: FAR, reason: 'winner', call: null }, 1);
  }
  assert.ok(g.score.isOver);
  assert.equal(cards().length, 0, 'no card in the tournament');
  assert.equal(g.coach.suggested.down, false, 'not used up');
  g.opts.tournament = false;
  g.events.length = 0;
  g.restart();
  for (let i = 0; i < 12 && !g.score.isOver; i++) {
    g.state = 'live';
    g.coach.noteBall(i % 2 === 0);
    g._scorePoint({ type: 'point', winner: FAR, reason: 'winner', call: null }, 1);
  }
  const c = cards();
  assert.equal(c.length, 1);
  assert.equal(c[0].coach.dir, 'down');
  assert.equal(c[0].coach.key, 'B / Y › Match › Opponent › Beginner');
  // a level up in a tournament with no next event: not shown, not used up
  const t = new Coach();
  play(t, 10, () => true);
  assert.equal(t.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true, tournament: true, nextEvent: '' }), null);
  assert.equal(t.suggested.up, false);
  assert.equal(t.afterGame({ style: 'easy', difficulty: 'rookie', matchOver: true, tournament: true, nextEvent: 'Clay Masters' }).dir, 'up');
  assert.equal(t._upFor, '', 'a tournament\'s "ready for more" earns no edge');
});

test('B. every suggestion names the button: B / Y › …', () => {
  for (const difficulty of ['rookie', 'club', 'pro']) {
    for (const matchOver of [false, true]) {
      const c = new Coach();
      play(c, 30, () => true);
      const s = c.afterGame({ style: 'easy', difficulty, matchOver });
      assert.match(s.key, /^(B \/ Y › |Try Assisted)/, s.key);
    }
  }
  const d = new Coach();
  play(d, 30, () => false, true, false);
  assert.equal(d.afterGame({ style: 'full', difficulty: 'rookie' }).key, 'B / Y › Play style › Easy');
});

// ------------------------------------------------------------------- C --

test('C. a ball kid\'s pick-up never hides the next ball: Rally practice and the ball machine (no restart / serveReady between balls) and every new decision clear it', async () => {
  const { OfficialsLife } = await import('../src/world/officials.js');
  const { GAME } = await import('../src/game/game.js');
  // Rally practice's sequence (reviewer b, kid.mjs): a rally into the net, the kid takes it in the pause
  const life = new OfficialsLife();
  const g = { state: 'pointOver', stateTime: 0, _overTime: GAME.feedDelay, ballInPlay: false, ball: { state: { position: new THREE.Vector3(5.2, 0.05, 0.3) } }, events: [{ type: 'decision', decision: { type: 'point', reason: 'net' } }] };
  life.update(1 / 72, g);
  g.events = [];
  let taken = false;
  while (g.stateTime < GAME.feedDelay) {
    g.stateTime += 1 / 72;
    life.update(1 / 72, g);
    taken = taken || life.ballTaken;
  }
  assert.ok(life.runs === 1 && taken, 'the kid picked it up');
  // the next feed: ready, live: the ball is drawn again
  for (const st of ['ready', 'live']) {
    g.state = st;
    g.stateTime = 0;
    life.update(1 / 72, g);
    assert.equal(life.ballTaken, false, st);
  }
  // the next rally ends OUT (no run): its ball stays drawn in the pause
  g.state = 'pointOver';
  g.stateTime = 0;
  g.events = [{ type: 'decision', decision: { type: 'point', reason: 'out' } }];
  life.update(1 / 72, g);
  assert.equal(life.ballTaken, false);
  // a decision clears it even inside the same pause (the drill's next ball decided at once)
  life.ballTaken = true;
  g.events = [{ type: 'decision', decision: { type: 'point', reason: 'out' } }];
  life.update(1 / 72, g);
  assert.equal(life.ballTaken, false);
  // no Math.hypot left in the per-frame code (it boxes its arguments)
  const fs = await import('node:fs');
  assert.ok(!/Math\.hypot\(/.test(fs.readFileSync(new URL('../src/world/officials.js', import.meta.url), 'utf8')));
});
