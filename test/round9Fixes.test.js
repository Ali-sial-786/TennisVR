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
const V = (x, y, z) => new THREE.Vector3(x, y, z);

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
    seed: 2, // (third round: was 1, whose match no longer reaches the edge's share won; seeds 2-8 all do, as 1-8 did)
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

// ------------------------------------------------------------------- E --

// a measuring context as wide as a bold system font (test/venueUi.test.js), logging each line drawn and its squeeze
async function squeezeLog() {
  const { fakeContext2D } = await import('./helpers/fakeDom.js');
  const log = [];
  let k = 1;
  let ty = 0;
  const g = fakeContext2D();
  const p = new Proxy(g, {
    get(t, key) {
      if (key === 'measureText') {
        return (text) => {
          const m = /(\d+(?:\.\d+)?)px/.exec(t.font);
          const size = m ? Number(m[1]) : 10;
          let w = 0;
          for (const ch of String(text)) w += /[A-Z0-9]/.test(ch) ? 0.74 : /[a-z]/.test(ch) ? 0.6 : 0.32;
          return { width: w * size };
        };
      }
      if (key === 'scale') return (x) => (k = x);
      if (key === 'translate') return (x, y) => (ty = y);
      if (key === 'restore') return () => (ty = 0);
      if (key === 'fillText') return (text, x, y) => (log.push([String(text), k, (y || 0) + ty]), (k = 1));
      return Reflect.get(t, key);
    },
    set(t, key, v) {
      t[key] = v;
      return true;
    },
  });
  return { g: p, log };
}
const DEG = Math.PI / 180;

test('E1. the end screen at its longest (every stat, a two-line advice, the actions) sits within +15 .. -25 deg: five rows, the actions under the score, the advice wrapped, never squeezed, the facts at its foot; the rest on Your session › Details', async () => {
  const { FINAL, finalHeight } = await import('../src/ui/callout.js');
  const { FINAL_ROWS, moreStatsRows } = await import('../src/game/presenter.js');
  const presenter = new Presenter({ scene: new THREE.Scene(), world: { scoreboard: Object.assign(new THREE.Object3D(), { userData: { size: { width: 4, height: 2 } } }), update() {}, addBounceMark() {}, cheer() {} }, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'legend', firstServer: NEAR });
  presenter.setGame(game);
  presenter.vr = true;
  const m = presenter.match;
  for (const s of [m.near, m.far]) Object.assign(s, { points: 128, aces: 14, doubleFaults: 11, firstServes: 96, firstFaults: 31, firstPts: 65, firstWon: 44, secondPts: 31, secondWon: 15, winners: 38, unforced: 29, bpChances: 12, bpWon: 5, netPts: 22, netWon: 14, fastest: 201 });
  m.challenges.near.made = 3;
  m.challenges.near.won = 1;
  m.longestRally = 38;
  m.tiebreaks.push([7, 5], [5, 7], [8, 10]);
  // the coach's lines at match point, every one (the longest decides): through the presenter's own path
  const lines = [];
  const sugs = [];
  for (const difficulty of ['rookie', 'club', 'pro']) {
    const c = new Coach();
    play(c, 12, () => true);
    sugs.push(c.afterGame({ style: 'easy', difficulty, matchOver: true }));
  }
  const pro = new Coach();
  pro.noteMatch(true, 'pro', 'easy');
  play(pro, 12, () => true);
  sugs.push(pro.afterGame({ style: 'easy', difficulty: 'legend', matchOver: true }));
  const down = new Coach();
  play(down, 12, () => false, true, false);
  sugs.push(down.afterGame({ style: 'easy', difficulty: 'legend', matchOver: true }));
  const downF = new Coach();
  play(downF, 12, () => false, true, false);
  sugs.push(downF.afterGame({ style: 'full', difficulty: 'legend', matchOver: true }));
  sugs.push({ dir: 'up', difficulty: 'club', key: 'After this one, the Grass Court Championships', sub: "You're ready for more", event: 'x' });
  for (const sug of sugs) {
    assert.ok(sug, 'a suggestion');
    game.events.length = 0;
    game.events.push({ type: 'call', text: `${sug.sub}: ${sug.key}`, sub: sug.sub, tone: 'info', seconds: 6, prompt: true, coach: { ...sug, matchOver: true } });
    presenter._events(game);
    lines.push(presenter._coachEndLine);
  }
  assert.ok(lines.some((l) => /Try Assisted: B \/ Y › Play style › Assisted/.test(l)), lines.join(' | '));
  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a));
  presenter._coachEndLine = longest;
  const { g, log } = await squeezeLog();
  presenter.callout.finalCtx = g;
  presenter._matchCard(game, { winner: FAR, sets: [[7, 6], [6, 7], [6, 7]] });
  const card = presenter.lastCard;
  // (last pass, deliberate: eight rows were crammed)
  assert.equal(FINAL_ROWS, 5);
  assert.deepEqual(card.rows.map((r) => r[0]), ['Total points won', 'Aces', '1st serve in', 'Winners', 'Unforced errors']);
  const h = finalHeight(card);
  const hm = (h * FINAL.width) / FINAL.w;
  const half = Math.atan(hm / 2 / FINAL.dist) / DEG;
  const top = -FINAL.dropDeg + half;
  const bottom = -FINAL.dropDeg - half;
  assert.ok(top <= 15.2 && bottom >= -25.2, `${h} px: ${top.toFixed(1)} .. ${bottom.toFixed(1)} deg (was +18.5 .. -30.5)`);
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  presenter.callout.update(1 / 60, camera, false);
  const yOf = (t) => (log.find((x) => x[0] === t) || [])[2];
  // the actions straight under the score, the advice under them in two lines, then the stats
  assert.ok(yOf('Play again') < yOf('MATCH STATS') && yOf('Play again') < yOf('Total points won'), 'the actions above the stats');
  const advice = log.filter((x) => x[2] > yOf("Menu") + 20 && x[2] < yOf("MATCH STATS") - 60);
  assert.equal(advice.length, 2, `the advice in two lines: ${JSON.stringify(advice)}`);
  // the facts at the foot, away from the stats' own header
  assert.ok(yOf(card.facts) > yOf('Unforced errors') + 40, `the facts line at ${yOf(card.facts)}, the last row at ${yOf('Unforced errors')}`);
  for (const [text, k] of log) assert.ok(k >= 0.8, `"${text}" squeezed to ${(k * 100).toFixed(0)} %`);
  for (const [text, k] of advice) assert.equal(k, 1, `the advice line "${text}" is never condensed`);
  // the rest: on Your session › Details
  const more = moreStatsRows(m.rows());
  for (const k of ['Break points won', 'Double faults', 'Fastest serve (km/h)', 'Won on 1st serve', 'Won on 2nd serve', 'Net points won', 'Challenges won']) assert.ok(more.some((x) => x.startsWith(`MATCH  ${k}`)), k);
  assert.ok(more.every((x) => x.length <= 45), more.join(' | '));
  const fs = await import('node:fs');
  assert.match(fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /r\.rows\.push\(\.\.\.moreStatsRows\(presenter\.match\.rows\(\)\)\)/);
});

test('E2. the set-break card stays under the far server and the toss (its top <= -6 deg, four rows at most) and goes at once when the far player tosses', async () => {
  const { CALLOUT } = await import('../src/ui/callout.js');
  const presenter = new Presenter({ scene: new THREE.Scene(), world: { scoreboard: Object.assign(new THREE.Object3D(), { userData: { size: { width: 4, height: 2 } } }), update() {}, addBounceMark() {}, cheer() {} }, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'club', firstServer: NEAR, format: 'three' });
  presenter.setGame(game);
  presenter.vr = true;
  const m = presenter.match;
  for (const s of [m.near, m.far]) Object.assign(s, { points: 40, aces: 3, doubleFaults: 2, firstServes: 30, firstFaults: 9, winners: 10, unforced: 9, bpChances: 4, bpWon: 2 });
  presenter._setBreak(game, { events: [{ type: 'set', setIndex: 0, games: [6, 4], winner: NEAR }] });
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  const c = presenter.callout;
  const card = presenter.lastCard;
  assert.ok(card && card.transient);
  c.clear();
  game.events.length = 0;
  c.show(card.title, { card, seconds: card.seconds, color: card.color });
  for (let i = 0; i < 30; i++) c.update(1 / 60, camera, false);
  assert.ok(c.current && c.current.card && c.current.card.transient, `the set break shows (${game.state})`);
  assert.ok(c.current.card.rows.length <= 4, `${c.current.card.rows.length} rows`);
  // its top edge: the centre's elevation plus half its height
  const o = c.object3D;
  const centreEl = Math.atan2(o.position.y - 1.7, Math.hypot(o.position.x, o.position.z - 12.3)) / DEG;
  const half = Math.atan(c.mesh.scale.y / 2 / CALLOUT.cardDist) / DEG;
  assert.ok(centreEl + half <= -6 + 0.05, `top edge ${(centreEl + half).toFixed(1)} deg`);
  assert.ok(centreEl - half >= -28, `bottom ${(centreEl - half).toFixed(1)} deg`);
  // the far player starts a toss: gone at once
  game.state = 'toss';
  game.server = FAR;
  presenter.update(1 / 60, camera, null, camera, 1 / 60);
  assert.ok(!c.current || !c.current.card, 'dropped');
  assert.equal(c.object3D.visible, false);
});

test('E3. an instruction-size note never starts over the lesson (its panel overlaps the note\'s corner); an urgent one does', async () => {
  const { Callout } = await import('../src/ui/callout.js');
  const c = new Callout({ canvas: fakeCanvas() });
  c.quiet = true;
  c.lessonActive = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  c.show('Swing at the floating ball', { big: true, sub: 'x', priority: 'call' });
  c.update(1 / 60, camera, false);
  assert.ok(!c.current, 'a big call waits (and goes stale) over the lesson');
  assert.equal(c.show('Now', { big: true, now: true }), false);
  c.show('Step back to the middle of your space', { big: true, sub: 'The ring', priority: 'urgent', seconds: 2 });
  c.update(1 / 60, camera, false);
  assert.equal(c.current && c.current.text, 'Step back to the middle of your space');
  c.clear();
  c.show('OUT', { seconds: 1 });
  c.update(1 / 60, camera, false);
  assert.equal(c.current && c.current.text, 'OUT', 'a small call still shows');
});

test('E4. the menu, its laser and cursor draw over everything but the fade (confetti near you cannot cover them)', async () => {
  const { VRMenu } = await import('../src/ui/vrMenu.js');
  const { OVERLAY_ORDER } = await import('../src/player/comfort.js');
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const mats = [menu.panel.material, menu.laser.material, menu.cursor.material, menu.cursor.children[0].material];
  for (const m of mats) {
    assert.equal(m.depthTest, false);
    assert.equal(m.depthWrite, false);
    assert.equal(m.transparent, true);
  }
  for (const o of [menu.panel, menu.laser, menu.cursor]) assert.ok(o.renderOrder > OVERLAY_ORDER.vignette && o.renderOrder < OVERLAY_ORDER.fade);
});

test('E5. the trophy table goes to the off-hand side of the hand you have now (a hand change after the presenter was built)', () => {
  const presenter = new Presenter({ scene: new THREE.Scene(), world: { scoreboard: Object.assign(new THREE.Object3D(), { userData: { size: { width: 4, height: 2 } } }), update() {}, addBounceMark() {}, cheer() {} }, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'club', firstServer: NEAR });
  presenter.setGame(game);
  presenter.vr = true;
  const seen = [];
  presenter.ceremony.show = (head, fx, fz, light, hand) => seen.push(hand);
  presenter.setHand('left');
  presenter.startCeremony();
  assert.equal(seen[0], 'left');
});

// ------------------------------------------------------------------- F --

// A minimal AudioContext (test/audio.test.js's): nodes and parameter values, scheduled events kept
class FParam {
  constructor(v = 0) {
    this.value = v;
    this.events = [];
  }
  setValueAtTime(v, t) {
    this.value = v;
    this.events.push({ k: 'set', v, t });
    return this;
  }
  linearRampToValueAtTime(v, t) {
    this.value = v;
    this.events.push({ k: 'ramp', v, t });
    return this;
  }
  exponentialRampToValueAtTime(v) {
    this.value = v;
    return this;
  }
  setTargetAtTime(v, t, tau) {
    this.value = v;
    this.events.push({ k: 'target', v, t, tau });
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}
function fakeAudio() {
  const created = [];
  const node = (type, extra = {}) => {
    const n = { type, outputs: [], connect(o) { this.outputs.push(o); return o; }, disconnect() { this.outputs = []; }, ...extra };
    created.push(n);
    return n;
  };
  const ctx = {
    created,
    sampleRate: 48000,
    currentTime: 2,
    state: 'running',
    startRendering() {},
    listener: Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map((k) => [k, new FParam()])),
    createGain: () => node('gain', { gain: new FParam(1) }),
    createBufferSource: () => node('source', { buffer: null, playbackRate: new FParam(1), loop: false, started: null, stopped: null, start(t) { this.started = t; }, stop(t) { this.stopped = t; } }),
    createBiquadFilter: () => node('filter', { type: 'lowpass', frequency: new FParam(350), Q: new FParam(1), gain: new FParam(0) }),
    createPanner: () => node('panner', { panningModel: 'equalpower', distanceModel: 'inverse', rolloffFactor: 1, positionX: new FParam(), positionY: new FParam(), positionZ: new FParam() }),
    createChannelSplitter: (n) => node('splitter', { channels: n, connect(o) { this.outputs.push(o); return o; } }),
    createChannelMerger: (n) => node('merger', { channels: n }),
    createConvolver: () => node('convolver', { buffer: null, normalize: true }),
    createDelay: (max) => node('delay', { maxDelay: max, delayTime: new FParam(0) }),
    createDynamicsCompressor: () => node('compressor', { threshold: new FParam(-24), knee: new FParam(30), ratio: new FParam(12), attack: new FParam(0.003), release: new FParam(0.25) }),
    createWaveShaper: () => node('shaper', { curve: null, oversample: 'none' }),
    createBuffer(ch, length, sampleRate) {
      const data = Array.from({ length: ch }, () => new Float32Array(length));
      return { numberOfChannels: ch, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (src, c) => data[c].set(src) };
    },
  };
  ctx.destination = node('destination');
  return ctx;
}
async function newAudio() {
  const { GameAudio } = await import('../src/audio/audio.js');
  const { UmpireVoice } = await import('../src/audio/speech.js');
  const a = new GameAudio({ volume: 1, context: fakeAudio(), speech: new UmpireVoice({ synth: null, Utterance: null }) });
  a.resume();
  a.setListener({ x: 0, y: 1.7, z: 11.9 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
  return a;
}

test('F. the cue tick and the drill\'s chime take an equal-power voice, never a ball\'s; a contact or bounce always gets an HRTF voice (the oldest non-contact one taken with a 5 ms ramp), never dropped', async () => {
  const { HRTF_VOICES, STEAL_RAMP } = await import('../src/audio/audio.js');
  const a = await newAudio();
  const c = a.ctx;
  a.cueTick({ x: 0.5, y: 1, z: 11 });
  assert.ok(a._voiceIdx >= HRTF_VOICES && !a.voices[a._voiceIdx].hrtf, 'the tick');
  a.target(2, { x: 1, y: 0, z: -8 });
  assert.ok(a._voiceIdx >= HRTF_VOICES && !a.voices[a._voiceIdx].hrtf, 'the chime');
  // fill the six ball voices: 4 contacts, then 2 net / wall sounds (not contacts)
  for (let i = 0; i < 4; i++) a.hit({ speed: 30, position: { x: i, y: 1, z: -10 } });
  a.net({ kind: 'mesh', speed: 20, position: { x: 0, y: 0.5, z: 0 } });
  c.currentTime += 0.01;
  a.wall({ speed: 10, position: { x: 2, y: 0.5, z: -18 } });
  const netVoice = a.voices.findIndex((v) => v.hrtf && !v.contact && v.at === 2);
  assert.ok(netVoice >= 0);
  // ticks and chimes meanwhile: the ball voices untouched
  const before = a.voices.slice(0, HRTF_VOICES).map((v) => [v.x, v.z, v.busy]);
  for (let i = 0; i < 10; i++) {
    a.cueTick({ x: 0.5, y: 1, z: 11 });
    a.target(1, { x: -1, y: 0, z: -9 });
  }
  assert.deepEqual(a.voices.slice(0, HRTF_VOICES).map((v) => [v.x, v.z, v.busy]), before, 'the tick and the chime never re-aim a ball voice');
  // a bounce now (all six busy): the oldest non-contact voice (the net's), its sounds ramped out and stopped, the bounce after the ramp
  const n0 = c.created.length;
  const netSrcs = a.voices[netVoice].srcs.slice();
  a._lastBounce = -1;
  a.bounce({ speedIn: 6, surface: 'hard', position: { x: 0, y: 0.03, z: 5 } });
  assert.equal(a._voiceIdx, netVoice, 'the net\'s voice, the oldest not playing a contact');
  assert.ok(a.voices[netVoice].hrtf && a.voices[netVoice].contact);
  assert.ok(netSrcs.length > 0 && netSrcs.every((s) => Math.abs(s.stopped - (c.currentTime + STEAL_RAMP)) < 1e-9), 'its sounds stop after the ramp');
  const ev = a.voices[netVoice].amp.gain.events;
  assert.ok(ev.some((e) => e.k === 'ramp' && e.v === 0 && Math.abs(e.t - (c.currentTime + STEAL_RAMP)) < 1e-9), 'a 5 ms ramp');
  const src = c.created.slice(n0).find((n) => n.type === 'source');
  assert.ok(src && src.started >= c.currentTime + STEAL_RAMP, 'the bounce plays, after the ramp');
  assert.equal(a.stats.steals, 1);
  // all six playing contacts: a contact takes the oldest of them (never dropped)
  for (let i = 0; i < 6; i++) a.hit({ speed: 30, position: { x: i, y: 1, z: -10 } });
  const n1 = c.created.length;
  a.hit({ speed: 30, position: { x: 3, y: 1, z: 10 } });
  assert.ok(c.created.slice(n1).some((n) => n.type === 'source'), 'played');
  assert.ok(a._voiceIdx < HRTF_VOICES && a.voices[a._voiceIdx].hrtf);
});

test('F. the stands ahead and behind: a stand behind you is ~3 dB down and dulled to ~2.5 kHz, ahead open (equal-power has no front / back); at most 10 updates a second, nothing created per update', async () => {
  const { STAND_SHADE } = await import('../src/audio/audio.js');
  const a = await newAudio();
  const c = a.ctx;
  const sh = a.standShade;
  assert.equal(sh.length, 4);
  const [W, E, N, Sth] = sh; // left, right, the far end (ahead facing the net), the near end (behind)
  const db = (g) => 20 * Math.log10(g.gain.gain.value);
  // facing the net (set by newAudio)
  assert.ok(Math.abs(db(N)) < 0.05 && N.lp.frequency.value > 15000, `ahead: ${db(N).toFixed(2)} dB, ${N.lp.frequency.value.toFixed(0)} Hz`);
  assert.ok(Math.abs(db(Sth) - STAND_SHADE.behindDb) < 0.05 && Math.abs(Sth.lp.frequency.value - STAND_SHADE.behindHz) < 1, `behind: ${db(Sth).toFixed(2)} dB, ${Sth.lp.frequency.value.toFixed(0)} Hz`);
  assert.ok(Math.abs(db(W) - db(E)) < 0.05 && db(W) < -1 && db(W) > -2, 'the sides half way');
  assert.ok(N.gain.gain.events.every((e) => e.k === 'target'), 'setTargetAtTime only');
  // turn round within the same 0.1 s: no update; after it, the other way round
  const n0 = c.created.length;
  const u0 = a.stats.shadeUpdates;
  a.setListener({ x: 0, y: 1.7, z: 11.9 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 });
  assert.equal(a.stats.shadeUpdates, u0, 'not sooner than 1 / 10 s');
  c.currentTime += 0.11;
  a.setListener({ x: 0, y: 1.7, z: 11.9 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 });
  assert.equal(a.stats.shadeUpdates, u0 + 1);
  assert.ok(Math.abs(db(N) - STAND_SHADE.behindDb) < 0.05 && Math.abs(db(Sth)) < 0.05, 'facing the near stand: the far one is behind now');
  assert.equal(c.created.length, n0, 'nothing created');
});

// ------------------------------------------------------------------- G --

test('G. the venue\'s vertex shader stays within the headset\'s uniform budget (<= 200 vectors of the 256 GL ES 3.0 guarantees) in every variant; the static fallback drops the rig arrays', async () => {
  const { vertexBudget } = await import('./helpers/shaderBudget.js');
  const { RIG } = await import('../src/world/officials.js');
  const { createVenueMaterial, todUniforms } = await import('../src/world/stadium.js');
  const base = { USE_MAP: '', MAP_UV: 'uv', USE_COLOR: '', NUM_DIR_LIGHTS: '1', NUM_HEMI_LIGHTS: '1', NUM_POINT_LIGHTS: '0', NUM_SPOT_LIGHTS: '0', NUM_RECT_AREA_LIGHTS: '0', NUM_DIR_LIGHT_SHADOWS: '0', NUM_SPOT_LIGHT_SHADOWS: '0', NUM_POINT_LIGHT_SHADOWS: '0', NUM_SPOT_LIGHT_COORDS: '0', NUM_SPOT_LIGHT_MAPS: '0', NUM_CLIPPING_PLANES: '0', UNION_CLIPPING_PLANES: '0' };
  const atlas = new THREE.Texture();
  const look = { fast: new THREE.Vector3() };
  const texts = new Set();
  const rows = [];
  // the times of day (their session uniforms) and the tiers (fog on / off, the same material): one vertex shader
  for (const time of ['day', 'golden', 'night']) {
    const tod = todUniforms();
    // (a time of day is uniform values in the same session set, todUniforms.js: no define, no other program)
    for (const fog of [false, true]) {
      const m = createVenueMaterial(atlas, look, tod).material;
      const b = vertexBudget(m, fog ? { ...base, USE_FOG: '' } : base);
      texts.add(b.text);
      rows.push([time, fog, b.total]);
      assert.ok(b.total <= 200, `${time}${fog ? ' + fog' : ''}: ${b.total} vectors`);
      const rig = b.uniforms.filter((u) => /^uRig/.test(u.name));
      assert.equal(rig.reduce((a, u) => a + u.vectors, 0), RIG.count * 5, 'the five rig arrays');
      assert.ok(b.uniforms.some((u) => u.name === 'modelViewMatrix' && u.vectors === 4), 'three\'s built-ins counted');
    }
  }
  assert.ok(texts.size <= 2, 'fog aside, one vertex shader');
  // the fallback: the same shader without the arrays (statues), a program of its own
  const m = createVenueMaterial(atlas, look, todUniforms()).material;
  const key = m.customProgramCacheKey();
  assert.equal(m.userData.setRigStatic(), true);
  assert.notEqual(m.customProgramCacheKey(), key);
  assert.ok(m.version > 0, 'needsUpdate: three builds the new program');
  const s = vertexBudget(m, base);
  assert.ok(!s.uniforms.some((u) => /^uRig/.test(u.name)), 'no rig arrays');
  assert.ok(s.total <= rows[0][2] - RIG.count * 5, `static: ${s.total}`);
  assert.equal(m.userData.setRigStatic(), false, 'once');
});

test('G. a venue program that does not link: the officials go static, the report says so (venueLinked, world.setOfficialsStatic, gl.officialsFallback)', async () => {
  const { venueLinked, createVenueMaterial, todUniforms } = await import('../src/world/stadium.js');
  const m = createVenueMaterial(new THREE.Texture(), { fast: new THREE.Vector3() }, todUniforms()).material;
  const gl = { LINK_STATUS: 0x8b82, linked: true, getProgramParameter(p, k) { return k === this.LINK_STATUS ? this.linked : null; } };
  const props = new Map();
  const renderer = { properties: { get: (x) => (props.has(x) ? props.get(x) : (props.set(x, {}), props.get(x))) }, getContext: () => gl };
  assert.equal(venueLinked(renderer, m), null, 'not compiled yet');
  props.get(m).currentProgram = { program: {}, diagnostics: undefined };
  assert.equal(venueLinked(renderer, m), true);
  gl.linked = false;
  assert.equal(venueLinked(renderer, m), false);
  props.get(m).currentProgram.diagnostics = { runnable: false };
  gl.linked = true;
  assert.equal(venueLinked(renderer, m), false, 'three\'s own diagnostics');
  // main.js: checked once a frame until the program exists, then once; on failure the static program and the report
  const fs = await import('node:fs');
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const fn = main.slice(main.indexOf('function checkVenueShader()'), main.indexOf('function checkVenueShader()') + 900);
  assert.match(fn, /venueLinked\(renderer, world\.venueMaterial\)/);
  assert.match(fn, /world\.setOfficialsStatic\(\)/);
  assert.match(fn, /diag\.set\('gl\.officialsFallback', 1\)/);
  assert.match(main, /if \(!venueChecked && !shadersPending\) checkVenueShader\(\);/);
  // the report
  const { Diagnostics } = await import('../src/game/diag.js');
  const d = new Diagnostics();
  d.set('gl.officialsFallback', 1);
  const r = buildReport(d.snapshot());
  assert.ok(r.rows.some((x) => /^ERRORS {2}none · GL officials static$/.test(x)), r.rows.join(' | '));
});

// ------------------------------------------------------------------- D --

// The feed's flight: speed, its bounces, its height and time after the bounce at the planes z (your hitting planes)
async function feedFlight(f, planes) {
  const { predict } = await import('../src/physics/ballSim.js');
  const { SURFACES } = await import('../src/core/constants.js');
  const pr = predict({ position: f.position.clone(), velocity: f.velocity.clone(), spin: f.spin.clone() }, SURFACES.hard, { maxTime: 5, maxBounces: 2, sample: 1 / 480 });
  const bs = pr.events.filter((e) => e.type === 'bounce');
  const S = pr.samples;
  const at = planes.map((zp) => {
    for (let i = 1; i < pr.count; i++) if (S[(i - 1) * 7 + 3] < zp && S[i * 7 + 3] >= zp) return { y: S[i * 7 + 2], t: S[i * 7] - bs[0].t };
    return null;
  });
  return { kmh: f.velocity.length() * 3.6, b1: bs[0].position.clone(), b2: bs[1] ? bs[1].position.clone() : null, at };
}

test('D. the ball machine\'s slow and medium balls are taken at a comfortable height with time to see them (slow 0.9-1.15 m from z 11.55 to 12.5, >= 0.5 s after the bounce; medium >= 0.4 s); the approach ball is playable from the baseline; the lob follows the Speed', async () => {
  const { Drill } = await import('../src/game/drill.js');
  const { SURFACES } = await import('../src/core/constants.js');
  const at = (pattern, speed, head = V(0, 1.7, 12.3), k = 0) => {
    const d = new Drill({ seed: 5, pattern, speed });
    let f = null;
    for (let i = 0; i <= k; i++) {
      f = d.nextFeed(head, SURFACES.hard);
      d.decided(true);
    }
    return f;
  };
  const planes = [11.55, 12.0, 12.5];
  for (const pattern of ['forehand', 'backhand']) {
    const slow = await feedFlight(at(pattern, 'slow'), planes);
    const med = await feedFlight(at(pattern, 'medium'), planes);
    const fast = await feedFlight(at(pattern, 'fast'), planes);
    const txt = (r) => `${r.kmh.toFixed(0)} km/h, ${r.at.map((a) => `${a.y.toFixed(2)} m t+${a.t.toFixed(2)}`).join(' / ')}`;
    for (const a of slow.at) assert.ok(a.y >= 0.88 && a.y <= 1.16, `${pattern} slow: ${txt(slow)} (was 1.52 m at 11.55)`);
    assert.ok(slow.at[0].t >= 0.5, `${pattern} slow: ${txt(slow)}`);
    for (const a of med.at) assert.ok(a.y >= 0.88 && a.y <= 1.16, `${pattern} medium: ${txt(med)}`);
    assert.ok(med.at[0].t >= 0.4, `${pattern} medium: ${txt(med)}`);
    assert.ok(slow.kmh < med.kmh - 5 && med.kmh < fast.kmh - 5, `${txt(slow)} | ${txt(med)} | ${txt(fast)}`);
  }
  // the approach ball (Approach + volley): from the baseline its second bounce is behind you, the ball at a playable height
  for (const speed of ['slow', 'medium', 'fast']) {
    const r = await feedFlight(at('volley', speed), [11.55, 12.0]);
    assert.ok(r.b2.z > 13, `${speed}: its second bounce at z ${r.b2.z.toFixed(2)} (was 11.8-12.0: in front of a baseline player)`);
    assert.ok(r.at[1].y >= 0.6 && r.at[0].y <= 1.25, `${speed}: ${r.at.map((a) => a.y.toFixed(2)).join(' / ')} m`);
    // moved up (Auto-move after your approach shot): the short ball as before
    const up = await feedFlight(at('volley', speed, V(0.3, 1.7, 5.4), 2), []);
    assert.ok(Math.abs(up.b1.z - 4.6) < 0.3, `moved up: bounces at ${up.b1.z.toFixed(2)}`);
  }
  // the lob: higher and slower on Slow, lower and quicker on Fast
  const lob = {};
  for (const speed of ['slow', 'medium', 'fast']) {
    const f = at('lob', speed);
    const { predict } = await import('../src/physics/ballSim.js');
    const pr = predict({ position: f.position.clone(), velocity: f.velocity.clone(), spin: f.spin.clone() }, SURFACES.hard, { maxTime: 5, maxBounces: 1, sample: 1 / 240 });
    lob[speed] = pr.events.find((e) => e.type === 'bounce').t;
  }
  assert.ok(lob.slow > lob.medium + 0.05 && lob.medium > lob.fast + 0.05, `the lob's flight: ${Object.entries(lob).map(([k, t]) => `${k} ${t.toFixed(2)} s`).join(', ')}`);
});

test('D. the population\'s weakest cells keep >= 85 % contact on slow forehands; the approach ball is hit >= 75 % by the novice carried by Auto-move and by one standing still at the baseline (a step to the forehand side)', () => {
  // slow forehands (the fallback strugglers are sent to): the weakest cells of the round-9 table
  for (const name of ['wild 20 m/s', 'early 200, wild']) {
    let sw = 0;
    let ct = 0;
    for (const seed of [1, 2, 3, 4]) {
      const r = playSession(spec(name), RT, { seed, lesson: false, drillBalls: 20, format: 'tiebreak', maxMinutes: 30, drillSpeed: 'slow' });
      sw += r.drill.swings;
      ct += r.drill.contacts;
    }
    assert.ok(sw >= 60 && ct / sw >= 0.85, `${name}: ${ct} / ${sw}`);
  }
  // Approach + volley: the approach balls (the machine feeds one until you are inside 7 m of the net)
  const approach = (autoMove, standX) => {
    let n = 0;
    let hit = 0;
    for (const seed of [1, 2]) {
      let cur = null;
      playSession(spec('novice'), RT, {
        seed,
        lesson: false,
        drillBalls: 0,
        maxMinutes: 2.2,
        autoMove,
        prepare: (g) => {
          if (standX !== undefined) {
            const sp = g._spotFor.bind(g);
            g._spotFor = () => {
              const o = sp();
              if (g.mode === 'drill') o.x = standX;
              return o;
            };
          }
          g.configure({ mode: 'drill', drillPattern: 'volley', drillSpeed: 'medium' });
          const emit = g._emit.bind(g);
          g._emit = (e) => {
            if (e.type === 'feed') cur = g.drill._feed.kind === 'approach' ? { hit: false } : null;
            if (cur && !cur.hit && e.type === 'hit' && e.by === NEAR && e.human && !e.serve) {
              cur.hit = true;
              hit++;
            }
            if (e.type === 'feed' && cur) n++;
            return emit(e);
          };
        },
      });
    }
    return { n, hit };
  };
  const carried = approach('autoBlink');
  const still = approach('off', 1.1);
  assert.ok(carried.n >= 10 && carried.hit / carried.n >= 0.75, `carried: ${carried.hit} / ${carried.n}`);
  assert.ok(still.n >= 20 && still.hit / still.n >= 0.75, `standing at the baseline: ${still.hit} / ${still.n} (the old ball bounced twice in front of you: 80 % at best, 3-10 % half a step off)`);
});

test('D. personal bests per pattern AND speed under a new key (an old per-pattern best is dropped silently)', async () => {
  const { Drill, DRILL, DRILL_BEST_KEY, loadBests, bestKey } = await import('../src/game/drill.js');
  assert.equal(DRILL_BEST_KEY, 'tennisvr.drillBest.v2');
  assert.deepEqual(loadBests({ forehand: 300, 'forehand/slow': 120, 'lob/fast': 40.4, 'x/slow': 9, 'volley/medium': -1 }), { 'forehand/slow': 120, 'lob/fast': 40 });
  assert.deepEqual(loadBests(null), {});
  const d = new Drill({ seed: 1, pattern: 'forehand', speed: 'fast' });
  d.best['forehand/slow'] = 500;
  assert.equal(d.bestKey, bestKey('forehand', 'fast'));
  assert.equal(d.bestNow, 0, 'a fast round is not compared with a slow one');
  for (let i = 0; i < DRILL.balls; i++) {
    d.nextFeed(V(0, 1.7, 12.3), (await import('../src/core/constants.js')).SURFACES.hard);
    d.land(0, -10, true, 80);
    d.decided(true);
  }
  assert.ok(d.over && d.newBest && d.best['forehand/fast'] === d.score && d.best['forehand/slow'] === 500);
  const fs = await import('node:fs');
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /Object\.assign\(game\.drill\.best, loadBests\(loadJSON\(DRILL_BEST_KEY\)\)\)/);
});
