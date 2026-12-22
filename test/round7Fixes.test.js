// Round 7 review fixes (tournament and match flow): a test per finding.
// The flow that was inline in main.js is src/app/tourFlow.js now, driven
// here through fake side effects, real Tournament and TennisGame objects,
// and (for the match-point hook and the cards) the real Presenter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { installFakeDom, fakeContext2D } from './helpers/fakeDom.js';
import { Tournament, TOURNAMENT_KEY, matchKeyOf, roundLight } from '../src/game/tournament.js';
import { TennisGame } from '../src/game/game.js';
import { NEAR, FAR } from '../src/core/constants.js';
import { TourFlow, storeTournament } from '../src/app/tourFlow.js';
import { venueSetter } from '../src/app/venue.js';

installFakeDom();
const { PANEL, capDeg, paintIntro, paintBracket, preMatchCard, markFormatSeen, formatSeen, FORMAT_EXPLAIN, endCardFields } = await import('../src/ui/tournamentCards.js');
const { tournamentMenu, RESTARTS_MATCH, LEAVES_MATCH } = await import('../src/ui/tournamentMenu.js');
const { PauseMenu } = await import('../src/ui/pauseMenu.js');
const { VRMenu } = await import('../src/ui/vrMenu.js');
const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
const { Presenter } = await import('../src/game/presenter.js');
const { FINAL, TOUR_FINAL, Callout } = await import('../src/ui/callout.js');

// ------------------------------------------------------------- harness --

// A far player that only records what it is told (no AI: fast, deterministic).
function stubAI(o) {
  return {
    side: o.side,
    handed: o.handed,
    pose: { position: { x: 0, y: 0, z: -12, clone() { return { ...this }; } }, ballInHand: false, yaw: 0 },
    beginPoint() {},
    onPointOver() {},
    update() { return null; },
    setSkill() {},
    setSurface() {},
    setCooperative() {},
    setFeeding() {},
  };
}
const newGame = (extra = {}) => new TennisGame({ seed: 1, nearPlayer: 'human', difficulty: 'rookie', format: 'tiebreak', firstServer: NEAR, makeAI: stubAI, ...extra });

// The flow over fake side effects: what main.js gives it, recorded.
function harness({ record = null, saved = 'day', seen = '' } = {}) {
  const tour = new Tournament(record);
  const log = { cards: [], venue: [], stored: 0, intros: 0, far: [], started: 0 };
  const h = { tour, log, game: newGame(), menuOpen: false, cardUp: false, seen, warm: false };
  const d = {
    game: () => h.game,
    xr: () => true,
    startGame: (extra) => {
      log.started++;
      h.game = newGame(extra || {});
      return h.game;
    },
    setVenue: (s, t, far) => {
      log.venue.push([s, t]);
      if (far) log.far.push(far);
    },
    showCard: (c) => {
      log.cards.push(c);
      h.cardUp = true;
    },
    clearCards: () => (h.cardUp = false),
    dismissCard: () => (h.cardUp = false),
    cardUp: () => h.cardUp,
    showIntro: (g) => {
      log.intros++;
      const c = h.flow.introCard(g, 'You serve first');
      if (c) d.showCard(c);
    },
    closeMenu: () => (h.menuOpen = false),
    menuOpen: () => h.menuOpen,
    pauseGo() {},
    pauseRefresh() {},
    warmupActive: () => h.warm,
    stopWarmup: () => (h.warm = false),
    store: () => log.stored++,
    seed: () => 4242,
    savedTime: () => saved,
    savedSurface: () => 'hard',
    worldTime: () => 'day',
    minutes: () => 5,
    formatsSeen: () => h.seen,
    markFormat: (f) => (h.seen = markFormatSeen(h.seen, f)),
    ordinaryIntro: () => ({ title: 'YOU vs PEMBERTON', opponent: 'Beginner', surface: 'Hard', style: 'Easy' }),
  };
  h.flow = new TourFlow(tour, d);
  h.d = d;
  return h;
}

const STATS = { near: { points: 7, aces: 1, winners: 3 }, far: { points: 3 } };
// Play game g out with `side` winning every point; the 'score' events go to the
// flow as the presenter hands them over (onMatchDecided), then the end screen.
function playOut(h, g, side = NEAR, { endScreen = true } = {}) {
  for (let i = 0; i < 400 && !g.score.isOver; i++) {
    g.events.length = 0;
    g._scorePoint({ type: 'point', winner: side, reason: 'winner' }, 3, '');
    for (const e of g.events) if (e.type === 'score') h.flow.onMatchDecided(g, e, STATS);
  }
  if (!endScreen) return null;
  g.events.length = 0;
  g._afterPoint();
  const over = g.events.find((e) => e.type === 'matchOver');
  return h.flow.matchCard(g, over, STATS);
}

// ------------------------------------------------------------------ 1 --

test('1: a won match played again never counts as the next round; a restart plays the match the tournament is at', () => {
  const h = harness();
  h.tour.start('club', 1234);
  h.flow.startMatch({ draw: false });
  const qf = h.game;
  assert.equal(qf.opts.tourKey, 'club:1234:0');
  const qfFar = qf.names.far;
  const end = playOut(h, qf, NEAR);
  assert.ok(end && /semi-final/i.test(end.banner));
  assert.equal(h.tour.current.round, 1);
  // "Restart match" on the won quarter-final's end screen: the semi-final, not the quarter-final again
  assert.equal(h.flow.restartMatch(), true);
  assert.notEqual(h.game, qf);
  assert.equal(h.game.opts.tourKey, 'club:1234:1');
  assert.equal(h.game.roundTag, 'SEMI-FINAL');
  assert.notEqual(h.game.names.far, qfFar);
  // the old quarter-final game played out again (what main.js did before: game.restart()): it counts for nothing
  qf.restart();
  playOut(h, qf, NEAR);
  assert.equal(h.tour.current.round, 1, 'the replayed quarter-final was not recorded as the semi-final');
  assert.equal(h.tour.current.results.length, 1);
  // the tournament's own guard: a result for another match than the current one is refused
  assert.equal(h.tour.finish({ won: true, text: '7–0' }, 'club:1234:0'), null);
  assert.equal(h.tour.current.round, 1);
  // a lost semi-final restarted: a replay of it, whose result counts
  playOut(h, h.game, FAR);
  assert.equal(h.tour.current.status, 'lost');
  assert.equal(h.flow.restartMatch(), true);
  assert.equal(h.tour.current.status, 'playing');
  assert.equal(h.game.opts.tourKey, 'club:1234:1');
  playOut(h, h.game, NEAR);
  assert.equal(h.tour.current.round, 2, 'the replayed semi-final counted');
  // the final won: a restart is a normal match (no tournament on)
  h.flow.startMatch({ draw: false });
  playOut(h, h.game, NEAR);
  assert.equal(h.tour.current, null);
  assert.equal(h.flow.restartMatch(), true);
  assert.equal(h.game.opts.tourKey, undefined);
  assert.equal(h.flow.ownsGame(), false);
  // not a tournament game: main.js restarts it itself
  assert.equal(h.flow.restartMatch(), false);
});

// ------------------------------------------------------------------ 2 --

function menuFor(h, settings = { ...DEFAULT_SETTINGS }) {
  const tm = tournamentMenu(h.tour, { inMatch: () => h.flow.inMatch(), live: () => h.flow.live(), light: () => h.flow.light(), overMatch: () => h.flow.overMatch(), fallback: () => ({ matchLength: settings.matchLength, surface: settings.surface, time: settings.time }) });
  const menu = new VRMenu({ items: [] });
  let now = 0;
  const pause = new PauseMenu(menu, {
    settings,
    now: () => now,
    matchOver: () => h.game.state === 'matchOver',
    tour: { row: () => tm.row(), inMatch: () => tm.inMatch(), value: (k) => tm.value(k), page: (n) => tm.page(n), overItems: () => tm.overItems(), overMatch: () => tm.overMatch(), confirm: (id) => tm.confirm(id) },
    report: () => ({ rows: [], tryLine: '', status: '' }),
  });
  pause.open({ position: new THREE.Vector3(0, 1.6, 0), quaternion: new THREE.Quaternion() });
  return { tm, menu, pause, ids: () => menu.items.map((i) => i.id), item: (id) => menu.items.find((i) => i.id === id), tick: (s) => (now += s) };
}

test('2: mid-match the Tournament page goes back to the match; a restart, a new length or mode asks first', () => {
  const h = harness();
  h.tour.start('city', 4);
  h.flow.startMatch({ draw: false });
  const g = h.game;
  assert.equal(h.flow.live(), true);
  const M = menuFor(h);
  M.pause.go('tour');
  assert.deepEqual(M.ids(), ['tour:back', 'tour:draw', 'tour:matchLength', 'tour:surface', 'tour:restart', 'tour:leave', 'back']);
  assert.equal(M.menu.items[0].label, 'Back to the match');
  assert.equal(M.menu.items[0].tone, 'primary');
  // the first row only closes the menu: the match goes on
  h.menuOpen = true;
  assert.deepEqual(M.pause.handle('tour:back'), { type: 'tour', id: 'tour:back', dir: 1 });
  h.flow.onAction('tour:back');
  assert.equal(h.menuOpen, false);
  assert.equal(h.game, g, 'the same match');
  // Restart this match: the destructive confirm
  assert.deepEqual(M.pause.handle('tour:restart'), { type: 'confirm', id: 'tour:restart' });
  assert.equal(M.item('tour:restart').label, 'Restart? Press again to confirm');
  assert.deepEqual(M.pause.handle('tour:restart'), { type: 'action', id: 'tour:restart' });
  // Length on the Tournament page: asks, shows the value it would take, then applies it (same step)
  const r1 = M.pause.handle('tour:matchLength', -1);
  assert.deepEqual(r1, { type: 'confirm', id: 'tour:matchLength' });
  assert.equal(M.item('tour:matchLength').label, RESTARTS_MATCH);
  assert.equal(M.item('tour:matchLength').tone, 'danger');
  assert.deepEqual(M.pause.handle('tour:matchLength', 1), { type: 'tour', id: 'tour:matchLength', dir: -1 }, 'the second pull applies the first one\'s step');
  // the timeout cancels it
  M.pause.handle('tour:matchLength');
  M.tick(5);
  M.pause.tick();
  assert.notEqual(M.item('tour:matchLength').label, RESTARTS_MATCH);
  // Match page: Length (this match) and Mode ask first
  M.pause.go('game');
  assert.deepEqual(M.pause.handle('matchLength'), { type: 'confirm', id: 'matchLength' });
  assert.equal(M.item('matchLength').label, RESTARTS_MATCH);
  assert.equal(M.pause.handle('matchLength').type, 'tourSetting');
  assert.deepEqual(M.pause.handle('mode'), { type: 'confirm', id: 'mode' });
  assert.equal(M.item('mode').label, LEAVES_MATCH);
  assert.equal(M.pause.handle('mode').type, 'setting');
  // Court changes nothing but the court: no confirm
  assert.equal(M.pause.handle('surface').type, 'tourSetting');
  // between matches nothing asks (nothing is in play)
  playOut(h, g, NEAR);
  M.pause.go('tour');
  assert.equal(M.ids()[0], 'tour:play');
  assert.equal(M.pause.handle('tour:matchLength').type, 'tour');
});

// ------------------------------------------------------------------ 4 --

function presenterWith(h, game) {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: 4, height: 2 };
  const world = { scoreboard, update() {}, addBounceMark() {}, cheer() {} };
  const audio = new Proxy({}, { get: () => () => {} });
  const presenter = new Presenter({ scene: new THREE.Scene(), world, audio, settings: { hand: 'right' } });
  presenter.setGame(game);
  presenter.vr = true;
  presenter.onMatchDecided = (g, e, s) => h.flow.onMatchDecided(g, e, s);
  presenter.onMatchCard = (g, e, s) => h.flow.matchCard(g, e, s);
  presenter.introCard = (g, f) => h.flow.introCard(g, f);
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  return { presenter, camera };
}

test('4: the result is kept at match point (the score event), once; an Exit VR before the end screen keeps it', () => {
  const h = harness({ seen: 'tiebreak,quick,one,three' });
  h.tour.start('club', 9);
  h.flow.startMatch({ draw: false });
  const g = h.game;
  const { presenter, camera } = presenterWith(h, g);
  presenter.update(1 / 72, camera, null);
  for (let i = 0; i < 7; i++) {
    g.events.push({ type: 'decision', decision: { type: 'point', winner: NEAR, reason: 'winner' }, server: g.score.server, serveSide: 'deuce', serveNumber: 1, rallyLength: 3, margin: null });
    g._scorePoint({ type: 'point', winner: NEAR, reason: 'winner' }, 3, '');
    presenter.update(1 / 72, camera, null);
  }
  assert.equal(g.score.isOver, true);
  assert.notEqual(g.state, 'matchOver', 'the end screen is still 4 s away');
  assert.equal(h.tour.current.round, 1, 'kept at the point that ended it');
  assert.equal(h.tour.current.results[0].points[0], 7, 'with its stats');
  const stored = h.log.stored;
  // Exit VR now (the session ends): nothing is lost
  h.flow.endSession();
  assert.equal(h.tour.current.round, 1);
  assert.equal(h.tour.current.results.length, 1);
  // and the end screen later (same session) records nothing twice
  const h2 = harness({ seen: 'tiebreak' });
  h2.tour.start('club', 9);
  h2.flow.startMatch({ draw: false });
  playOut(h2, h2.game, NEAR, { endScreen: false });
  assert.equal(h2.tour.current.round, 1);
  h2.game.events.length = 0;
  h2.game._afterPoint();
  const card = h2.flow.matchCard(h2.game, h2.game.events.find((e) => e.type === 'matchOver'), STATS);
  assert.ok(/semi-final/i.test(card.banner));
  assert.equal(h2.tour.current.round, 1, 'idempotent');
  assert.equal(h2.tour.current.results.length, 1);
  assert.ok(stored >= 1);
});

// ------------------------------------------------------------------ 5 --

test('5: the warm-up lesson mid-tournament leaves the tournament game; the tournament waits at the same match', () => {
  const h = harness();
  h.tour.start('national', 3);
  h.flow.startMatch({ draw: true });
  assert.equal(h.flow.hold, true);
  // main.js startWarmup: flow.ownsGame() -> flow.leaveGame()
  assert.equal(h.flow.ownsGame(), true);
  h.flow.leaveGame();
  assert.equal(h.flow.ownsGame(), false);
  assert.equal(h.flow.inMatch(), false);
  assert.equal(h.flow.hold, false, 'nothing held');
  assert.equal(h.game.opts.tourKey, undefined, 'a normal game');
  assert.equal(h.game.opts.tournament, undefined);
  assert.deepEqual(h.log.venue.at(-1), ['hard', 'day'], 'your court and light');
  assert.deepEqual(h.log.far.at(-1), { handed: 'right', kit: null });
  assert.equal(h.tour.current.round, 0, 'progress kept');
  assert.equal(h.tour.active, true);
  // main.js's own guard: startWarmup leaves the tournament game first
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const sw = src.slice(src.indexOf('function startWarmup('), src.indexOf('function onWarmupEnd(')); // (round 8: startWarmup(opts))
  assert.ok(/flow\.ownsGame\(\)\)\s*flow\.leaveGame\(\)/.test(sw), 'startWarmup leaves the tournament game');
});

// ------------------------------------------------------------------ 6 --

test('6: a landing-page pick never replaces an unfinished tournament without its confirm', () => {
  const h = harness();
  h.tour.start('city', 77);
  h.tour.finish({ won: true, text: '4–1' });
  const r = h.flow.pick('club');
  assert.equal(r.confirm, 'You are in the semi-final of the City Championship. Start the Club Open instead?');
  assert.equal(h.flow.pending, null, 'nothing picked yet');
  // no confirm: the session continues the current one
  h.flow.pending = 'club'; // (even if a pick slipped through)
  h.flow.startPending();
  assert.equal(h.tour.current.id, 'city');
  assert.equal(h.tour.current.round, 1);
  // confirmed: replaced
  h.flow.confirmPick('club');
  h.flow.startPending();
  assert.equal(h.tour.current.id, 'club');
  assert.equal(h.tour.current.round, 0);
  // the same event, or none on: picked at once
  const k = harness();
  assert.deepEqual(k.flow.pick('grand'), { pending: 'grand' });
  assert.deepEqual(k.flow.pick('grand'), { pending: null }, 'a second click unpicks it');
  // the landing page shows the question (index.html)
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('data-tour="confirm"') && html.includes('data-tour="yes"') && html.includes('data-tour="no"'));
});

// ------------------------------------------------------------------ 7 --

test('7: after the trophy the Length and Court rows are yours again; the match-point rows still offer the trophy', () => {
  const h = harness();
  h.tour.start('club', 5);
  for (let r = 0; r < 3; r++) {
    h.flow.startMatch({ draw: false });
    playOut(h, h.game, NEAR);
  }
  assert.equal(h.tour.current, null);
  assert.equal(h.flow.after, 'champion');
  assert.equal(h.flow.ownsGame(), true, 'the final\'s game');
  assert.equal(h.flow.inMatch(), false, 'no tournament on: not a tournament game');
  const settings = { ...DEFAULT_SETTINGS };
  const M = menuFor(h, settings);
  assert.deepEqual(M.ids().slice(0, 2), ['tour:trophy', 'page:tour'], 'the trophy on the first page');
  M.pause.go('game');
  assert.ok(M.ids().includes('difficulty'), 'your own Match page');
  assert.equal(M.pause.handle('matchLength').type, 'setting');
  assert.equal(M.pause.handle('surface').type, 'setting');
  assert.ok(!M.menu.items.some((i) => /this match/.test(i.label)));
  // main.js applySetting: a setting of the final's game takes you to a normal match (flow.leaveGame)
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(/flow\.ownsGame\(\) && \(key === 'mode' \|\| \(!flow\.inMatch\(\)/.test(src));
  // the trophy's A / X: the champion panel, then the next event's draw
  assert.equal(h.flow.press(), true);
  assert.equal(h.flow.await, 'champion');
  assert.equal(h.flow.press(), true);
  assert.equal(h.tour.current.id, 'city');
  assert.equal(h.flow.await, 'play');
});

// ------------------------------------------------------------------ 8 --

test('8: a new headset session with a tournament on offers it on its draw (A / X continue, B / Y menu)', () => {
  const rec = new Tournament(null);
  rec.start('city', 31);
  rec.finish({ won: true, text: '4–2' });
  const h = harness({ record: rec.toJSON() });
  assert.equal(h.flow.sessionStart(), true);
  const card = h.log.cards.at(-1);
  assert.equal(card.kind, 'bracket');
  assert.deepEqual(card.actions, [['Trigger or A / X', 'Continue'], ['B / Y', 'Menu']]);
  assert.equal(card.next, 'Next: semi-final · golden hour', 'the line above the chips says which match');
  assert.equal(h.flow.hold, true);
  assert.equal(h.game.opts.tourKey, matchKeyOf(h.tour.current));
  // A / X: the pre-match card
  h.flow.press();
  assert.equal(h.log.intros, 1);
  assert.equal(h.log.cards.at(-1).kind, 'intro');
  // nothing on: a normal match
  const k = harness();
  assert.equal(k.flow.sessionStart(), false);
  assert.equal(k.log.started, 0);
});

// ------------------------------------------------------------------ 9 --

test('9: the draw after a loss has its actions; a held panel stays up (no silent time-out)', () => {
  const h = harness();
  h.tour.start('club', 11);
  h.flow.startMatch({ draw: false });
  playOut(h, h.game, FAR);
  assert.equal(h.tour.current.status, 'lost');
  h.menuOpen = true;
  h.flow.onAction('tour:draw');
  const card = h.log.cards.at(-1);
  assert.equal(card.kind, 'bracket');
  assert.deepEqual(card.actions, [['Trigger or A / X', 'Play it again'], ['B / Y', 'Menu']]);
  assert.ok(card.footer.includes('Play it again'));
  assert.equal(h.flow.hold, true);
  // the card timed out (600 s) or was cleared: shown again while held, never while the menu is open
  h.cardUp = false;
  h.menuOpen = true;
  assert.equal(h.flow.tick(), false);
  h.menuOpen = false;
  const n = h.log.cards.length;
  assert.equal(h.flow.tick(), true);
  assert.equal(h.log.cards.length, n + 1);
  assert.equal(h.log.cards.at(-1), card);
  assert.equal(h.flow.tick(), false, 'once it is up');
  // A / X: play it again
  h.flow.press();
  assert.equal(h.tour.current.status, 'playing');
  assert.equal(h.game.opts.tourKey, matchKeyOf(h.tour.current));
  // every held panel has a way on and a way out
  const k = harness();
  k.tour.start('club', 12);
  k.flow.startMatch({ draw: true });
  for (const c of k.log.cards) assert.ok(c.actions.length === 2 && c.actions[1][0] === 'B / Y', c.kind);
  // the chips' words fit their room at 46 px (cut words, never condensed much: ~21 px a character)
  const chips = [...k.log.cards, ...h.log.cards].flatMap((c) => c.actions.map((a) => a[1]));
  // after the trophy, the draw is a look with a way out
  for (let r = 0; r < 3; r++) {
    k.flow.startMatch({ draw: false });
    playOut(k, k.game, NEAR);
  }
  k.flow.onAction('tour:draw');
  assert.deepEqual(k.log.cards.at(-1).actions, [['Trigger or A / X', 'Close'], ['B / Y', 'Menu']]);
  k.flow.press();
  assert.equal(k.flow.hold, false);
  k.flow.showChampion();
  for (const c of k.log.cards) chips.push(...c.actions.map((a) => a[1]));
  for (const label of chips) assert.ok(label.length <= 14, `"${label}" is too long for its chip`);
});

// ----------------------------------------------------------------- 10 --

test('10: the round\'s light is named; Time (this match) changes the light in use, not your saved one, and sticks', () => {
  assert.equal(roundLight(0, 'night'), 'night', 'a quarter-final: yours');
  assert.equal(roundLight(1, 'day'), 'golden');
  assert.equal(roundLight(2, 'day'), 'night');
  assert.equal(roundLight(2, 'day', 'day'), 'day', 'chosen: kept');
  const settings = { ...DEFAULT_SETTINGS, time: 'day' };
  const h = harness({ saved: 'day' });
  h.tour.start('city', 21);
  h.tour.finish({ won: true, text: '4–0' });
  h.flow.startMatch({ draw: true });
  assert.deepEqual(h.log.venue.at(-1), ['clay', 'golden']);
  assert.equal(h.log.cards.at(-1).next, 'Next: semi-final · golden hour', 'said on the draw');
  h.flow.press();
  assert.equal(h.log.cards.at(-1).title, 'Semi-final · golden hour', 'and on the pre-match card');
  // the Time of day row in this match: its own
  const M = menuFor(h, settings);
  M.pause.go('av');
  const row = M.item('time');
  assert.equal(row.label, 'Time (this match)');
  assert.equal(row.value, 'Golden hour');
  const r = M.pause.handle('time');
  assert.deepEqual(r, { type: 'tourSetting', key: 'time', value: 'night' });
  h.flow.setting(r.key, r.value);
  assert.deepEqual(h.log.venue.at(-1), ['clay', 'night'], 'now');
  assert.equal(settings.time, 'day', 'your saved light untouched');
  assert.equal(h.tour.current.time, 'night');
  // later rounds and Play it again keep your choice
  playOut(h, h.game, NEAR);
  h.flow.press();
  assert.equal(h.log.cards.at(-1).next, 'Next: final · night session');
  h.flow.setting('time', 'day');
  h.flow.startMatch({ draw: false });
  assert.deepEqual(h.log.venue.at(-1), ['clay', 'day'], 'the final at your light, not night');
  assert.equal(new Tournament(h.tour.toJSON()).current.time, 'day', 'kept in the record');
  // outside a tournament match the row is your saved Time of day
  const k = harness();
  const K = menuFor(k, settings);
  K.pause.go('av');
  assert.equal(K.item('time').label, 'Time of day');
  assert.equal(K.pause.handle('time').type, 'setting');
});

// ----------------------------------------------------------------- 11 --

// a context that records each text drawn with its font size
function textLog() {
  const ctx = fakeContext2D();
  const out = [];
  const sizes = [];
  return {
    out,
    sizes,
    g: new Proxy(ctx, {
      get(t, k) {
        if (k === 'fillText') return (text) => out.push([Number(/(\d+(?:\.\d+)?)px/.exec(t.font)[1]), String(text)]);
        return t[k];
      },
      set(t, k, v) {
        if (k === 'font') sizes.push(Number(/(\d+(?:\.\d+)?)px/.exec(v)[1]));
        t[k] = v;
        return true;
      },
    }),
  };
}

test('11: the pre-match card at the panel\'s sizes, held until you are ready, the format explained the first time', () => {
  const t = new Tournament(null);
  t.start('city', 8);
  const card = preMatchCard(t.match(), 'Okafor serves first', { light: 'day', explain: true });
  assert.equal(card.kind, 'intro');
  assert.equal(card.width, PANEL.width);
  assert.equal(card.dist, PANEL.dist);
  const L = textLog();
  const hgt = paintIntro(L.g, card);
  assert.ok(hgt <= 1152 && hgt > 600, `${hgt}`);
  for (const px of L.sizes) assert.ok(px >= PANEL.minFont, `a ${px} px font on the pre-match card`);
  assert.ok(capDeg(PANEL.minFont) >= 1.2);
  const texts = L.out.map((x) => x[1]);
  for (const line of FORMAT_EXPLAIN.quick) assert.ok(texts.includes(line), line);
  // the two lines of every format fit the panel without condensing much (cut words, not type): <= 32 characters
  for (const f of Object.keys(FORMAT_EXPLAIN)) for (const line of FORMAT_EXPLAIN[f]) assert.ok(line.length <= 33, `${f}: ${line}`);
  // the flow: the first match in a format explains it, once
  const h = harness();
  h.tour.start('club', 2);
  h.flow.startMatch({ draw: false });
  let c = h.flow.introCard(h.game, 'You serve first');
  assert.deepEqual(c.explain, [...FORMAT_EXPLAIN.tiebreak]);
  assert.ok(formatSeen(h.seen, 'tiebreak'));
  assert.equal(h.flow.await, 'intro');
  assert.equal(h.flow.hold, false, 'you serve first: the game waits for your toss anyway');
  // a trigger: ready
  assert.equal(h.flow.trigger(), true);
  assert.equal(h.flow.await, null);
  c = h.flow.introCard(h.game, 'You serve first');
  assert.equal(c.explain, null, 'the second time: no explanation');
  // the opponent serves first: the game is held until A / X or a trigger
  h.game.server = FAR;
  h.flow.introCard(h.game, 'Okafor serves first');
  assert.equal(h.flow.hold, true);
  h.flow.press();
  assert.equal(h.flow.hold, false);
  // a toss (the game leaves 'ready'): the card goes
  h.game.server = NEAR;
  h.flow.introCard(h.game, 'You serve first');
  h.game.state = 'toss';
  h.flow.tick();
  assert.equal(h.flow.await, null);
  // an ordinary match in a format new to you: its explanation too
  const k = harness();
  const oc = k.flow.introCard(k.game, 'You serve first');
  assert.equal(oc.kind, 'intro');
  assert.deepEqual(oc.explain, [...FORMAT_EXPLAIN.tiebreak]);
  // round 8: every ordinary match's card is the panel (>= 1.2 deg), the second time with the rules in a row
  const again = k.flow.introCard(k.game, 'You serve first');
  assert.equal(again.kind, 'intro', 'then the same panel');
  assert.equal(again.explain, null, 'no explanation the second time');
  assert.ok(again.rows.some((r) => r[0] === 'Rules'), 'its rules in a row');
});

test('11: the end screen\'s tournament lines (kicker, next match, actions) at the panel\'s sizes, in full', () => {
  installFakeDom();
  const t = new Tournament(null);
  t.start('national', 4);
  const fields = endCardFields(t.finish({ won: true, text: '4–2' }));
  assert.equal(fields.tourLines, true);
  const callout = new Callout();
  const L = textLog();
  callout.finalCtx = L.g;
  callout.show('x', { card: { kind: 'final', banner: 'YOU WIN', cols: ['YOU', 'X'], sets: [[4, 2]], tiebreaks: [], rows: [['Aces', 1, 0]], facts: 'x', ...fields } });
  const at = (text) => L.out.find((x) => x[1] === text);
  assert.ok(at(fields.kicker.toUpperCase())[0] >= 46, 'kicker');
  assert.ok(at(fields.facts)[0] >= 46, 'next match');
  for (const [key, label] of fields.actions) {
    assert.ok(at(key)[0] >= 46, key);
    assert.ok(at(label)[0] >= 46, label);
  }
  assert.ok(TOUR_FINAL.kicker >= PANEL.minFont && FINAL.width === PANEL.width && FINAL.dist === PANEL.dist);
  // the words fit at that size: no line longer than the panel's room (an estimate: 0.62 em a character)
  assert.ok(fields.kicker.length * 46 * 0.62 <= FINAL.w - 200, fields.kicker);
  assert.ok(fields.facts.length * 46 * 0.6 <= FINAL.w - 120, fields.facts);
});

// ----------------------------------------------------------------- 12 --

test('12: an ordinary match\'s cards say nothing of a tournament final', () => {
  const g = newGame();
  const h = harness();
  const { presenter } = presenterWith(h, g);
  presenter.introCard = null;
  presenter.onMatchCard = null;
  presenter.showIntro(g);
  assert.equal(presenter.lastCard.sub, 'MATCH · Beginner', 'round 8: "Match" and the level (the exhibition is the CPU match behind the landing page)');
  for (let i = 0; i < 7; i++) g._scorePoint({ type: 'point', winner: NEAR, reason: 'winner' }, 3, '');
  presenter._matchCard(g, { winner: NEAR, sets: [[1, 0]], tiebreaks: [[7, 0]], format: 'tiebreak' });
  assert.equal(presenter.lastCard.kicker, 'Match over');
  assert.ok(!/final|open/i.test(presenter.lastCard.kicker));
});

// ----------------------------------------------------------------- 13 --

test('13: only a real headset session writes the record (the store path main.js uses)', () => {
  const t = new Tournament(null);
  t.start('club', 1);
  const store = () => {
    const m = new Map();
    return { m, setItem: (k, v) => m.set(k, v), getItem: (k) => m.get(k) ?? null };
  };
  for (const [mode, presenting, writes] of [
    ['xr', true, true],
    ['xr', false, false], // ?fakexr
    ['robot', true, false],
    ['exhibition', false, false],
  ]) {
    const s = store();
    assert.equal(storeTournament(s, t, mode, presenting), writes, `${mode} ${presenting}`);
    assert.equal(s.m.has(TOURNAMENT_KEY), writes);
    if (writes) assert.deepEqual(JSON.parse(s.m.get(TOURNAMENT_KEY)), t.toJSON());
  }
  assert.equal(storeTournament({ setItem() { throw new Error('blocked'); } }, t, 'xr', true), false, 'storage blocked');
  assert.equal(storeTournament(null, t, 'xr', true), false);
  // main.js stores through it, and only through it
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(src.includes('storeTournament(storage, tour, mode, renderer.xr.isPresenting)'));
  assert.ok(!/saveJSON\(TOURNAMENT_KEY/.test(src));
});

// ----------------------------------------------------------------- 15 --

test('15: a session that ends inside a venue fade leaves your venue on the page (the newest call wins)', async () => {
  const world = { surface: 'hard', time: 'day', setSurface(s) { this.surface = s; }, setTime(t) { this.time = t; } };
  let resolveFade = null;
  const fade = { fadeOut: () => new Promise((r) => (resolveFade = r)), fadeIn() {} };
  let presenting = true;
  const set = venueSetter({ world, fade, presenting: () => presenting });
  assert.equal(set('clay', 'night'), 'fade'); // a tournament final starts (behind the fade)
  // the session ends before the fade is dark: main.js onSessionEnd
  presenting = false;
  set.cancel();
  assert.equal(set('hard', 'day'), 'same');
  resolveFade(); // (resetXRState's fade.set(0) resolves the pending fade)
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([world.surface, world.time], ['hard', 'day'], 'not the final\'s venue');
  // without a newer call the fade's change happens
  presenting = true;
  set('grass', 'golden');
  resolveFade();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([world.surface, world.time], ['grass', 'golden']);
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(src.includes('setVenue.cancel();'));
});

test('14: a new far body is built behind the venue\'s fade (fully dark), then the old one freed; a newer call keeps it', async () => {
  const world = { surface: 'hard', time: 'day', setSurface(s) { this.surface = s; }, setTime(t) { this.time = t; } };
  let resolveFade = null;
  let opacity = 0;
  const fade = {
    fadeOut: () => new Promise((r) => (resolveFade = () => { opacity = 1; r(); })),
    fadeIn: () => (opacity = 0),
  };
  let key = 'right|';
  const built = [];
  const set = venueSetter({ world, fade, presenting: () => true, farChanges: (o) => `${o.handed}|${o.kit ? o.kit.shirt : ''}` !== key, setFar: (o) => { built.push({ o, opacity }); key = `${o.handed}|${o.kit ? o.kit.shirt : ''}`; } });
  // the same court and light: the fade is still taken for the body
  assert.equal(set('hard', 'day', { handed: 'left', kit: { shirt: 1 } }), 'fade');
  assert.equal(built.length, 0, 'nothing built before the screen is dark');
  // a newer call without a body (a court change in the same moment): it takes the body over
  set('clay', 'day');
  resolveFade();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(built.length, 1);
  assert.equal(built[0].opacity, 1, 'built while fully faded');
  assert.equal(world.surface, 'clay');
  assert.equal(set('clay', 'day', { handed: 'left', kit: { shirt: 1 } }), 'same', 'no change: no fade');
  // the presenter frees the old body after the new one is compiled (its program is reused, not linked again)
  const h = harness();
  const { presenter } = presenterWith(h, h.game);
  const old = presenter.farBody;
  assert.equal(presenter.farPlayerChanges({ handed: 'left', kit: null }), true);
  assert.equal(presenter.setFarPlayer({ handed: 'left', kit: null }), true);
  assert.equal(old.group.parent, null, 'out of the scene at once');
  assert.equal(presenter._farOld, old, 'freed later');
  presenter.releaseOldFar();
  assert.equal(presenter._farOld, null);
  assert.equal(presenter.farPlayerChanges({ handed: 'left', kit: null }), false);
});
