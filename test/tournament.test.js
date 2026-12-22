// "TennisVR Open" (round 7): the draw, the simulated results, the state
// machine, the stored record, the menu rows, the panels' type sizes, the
// presenter's end screen and trophy moment, and the styles' strength.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeContext2D } from './helpers/fakeDom.js';
import {
  Tournament,
  EVENTS,
  NAMES,
  STYLES,
  STYLE_IDS,
  ROUNDS,
  makeDraw,
  bracket,
  opponentFor,
  simulateScore,
  scoreLine,
  validateRecord,
  freshRecord,
  trophyLine,
  continueLine,
  matchLine,
  styleFn,
  STORE_VERSION,
  YOUR_MATCH,
} from '../src/game/tournament.js';
import { OPPONENTS, TennisGame } from '../src/game/game.js';
import { resolveProfile } from '../src/ai/profiles.js';
import { keepsBests } from '../src/app/sessionChoices.js';
import { FORMAT_IDS } from '../src/game/score.js';
import { NEAR, FAR } from '../src/core/constants.js';

installFakeDom();
const { PANEL, capDeg, paintBracket, paintChampion, bracketCard, championCard, preMatchCard, endCardFields } = await import('../src/ui/tournamentCards.js');
const { tournamentMenu } = await import('../src/ui/tournamentMenu.js');
const { PauseMenu } = await import('../src/ui/pauseMenu.js');
const { VRMenu } = await import('../src/ui/vrMenu.js');
const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
const { Presenter, CEREMONY } = await import('../src/game/presenter.js');

// Some of the best-known tour surnames: none may appear in the draw.
const FAMOUS = ['Federer', 'Nadal', 'Djokovic', 'Murray', 'Williams', 'Sampras', 'Agassi', 'Becker', 'Edberg', 'Borg', 'Lendl', 'Connors', 'McEnroe', 'Evert', 'Navratilova', 'Graf', 'Seles', 'Hingis', 'Sharapova', 'Halep', 'Osaka', 'Barty', 'Swiatek', 'Sabalenka', 'Gauff', 'Alcaraz', 'Sinner', 'Medvedev', 'Zverev', 'Tsitsipas', 'Rublev', 'Ruud', 'Fritz', 'Thiem', 'Wawrinka', 'Kyrgios', 'Monfils', 'Roddick', 'Hewitt', 'Safin', 'Nakashima', 'Shelton', 'Draper', 'Norrie', 'Rybakina', 'Jabeur', 'Pegula', 'Keys'];

test('the draw: eight entrants from the seed, the level star in the other half, no real names', () => {
  for (const ev of EVENTS) {
    for (let seed = 1; seed <= 60; seed++) {
      const d = makeDraw(ev.id, seed);
      assert.equal(d.length, 8);
      assert.ok(d[0].you);
      assert.equal(d[7].surname, OPPONENTS[ev.level], 'the level\'s named opponent is the top seed');
      assert.equal(d[7].style, 'allround');
      const names = d.slice(1).map((x) => x.surname);
      assert.equal(new Set(names).size, 7, 'no one twice');
      for (const x of d.slice(1, 7)) {
        assert.ok(NAMES.includes(x.surname));
        assert.ok(/^[A-Z]\. [A-Z][a-z]+$/.test(x.name), x.name);
        assert.ok(x.handed === 'left' || x.handed === 'right');
        assert.ok(STYLES[x.style] && STYLE_IDS.includes(x.style));
        assert.ok(x.kit && Number.isFinite(x.kit.shirt));
        assert.ok(x.rating >= -0.8 && x.rating <= 0.8);
      }
      assert.deepEqual(makeDraw(ev.id, seed), d, 'deterministic');
    }
  }
  for (const n of [...NAMES, ...Object.values(OPPONENTS)]) assert.ok(!FAMOUS.includes(n), n);
  assert.notDeepEqual(makeDraw('club', 1).map((x) => x.name), makeDraw('club', 2).map((x) => x.name));
  // left-handers and every style turn up
  let lefts = 0;
  const styles = new Set();
  for (let seed = 1; seed <= 100; seed++) for (const x of makeDraw('city', seed).slice(1, 7)) {
    if (x.handed === 'left') lefts++;
    styles.add(x.style);
  }
  assert.ok(lefts > 60 && lefts < 220, `${lefts} left-handers in 600`);
  assert.deepEqual([...styles].sort(), [...STYLE_IDS].sort());
});

// a score text for `format`, winner first, is a possible final score
function validScore(text, format) {
  const parts = text.split(' ');
  const sets = parts.map((p) => /^(\d+)–(\d+)(?:\((\d+)\))?$/.exec(p));
  assert.ok(sets.every(Boolean), `${text} (${format})`);
  const num = sets.map((m) => [Number(m[1]), Number(m[2]), m[3] === undefined ? null : Number(m[3])]);
  if (format === 'tiebreak') {
    assert.equal(num.length, 1);
    const [a, b] = num[0];
    assert.ok(a >= 7 && a - b >= 2 && (a === 7 || a - b === 2), text);
    return;
  }
  if (format === 'quick') {
    const [a, b, t] = num[0];
    assert.equal(a, 4);
    assert.ok(b <= 3);
    if (b === 3) assert.ok(t !== null && t <= 4, text);
    else assert.equal(t, null);
    return;
  }
  let won = 0;
  let lost = 0;
  for (const [a, b, t] of num) {
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    assert.ok((hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6)), text);
    if (lo === 6) assert.ok(t !== null, text);
    else assert.equal(t, null, text);
    if (a > b) won++;
    else lost++;
  }
  if (format === 'one') assert.deepEqual([won, lost], [1, 0]);
  else assert.ok(won === 2 && lost <= 1, text);
}

test('simulated scores are well formed for every format', () => {
  let s = 7;
  const rng = () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 4294967296;
  };
  for (const f of FORMAT_IDS) for (let i = 0; i < 500; i++) validScore(scoreLine(simulateScore(rng, f), f), f);
});

test('the bracket: deterministic, round by round, your path and the other side well formed', () => {
  for (const ev of EVENTS) {
    for (let seed = 1; seed <= 40; seed++) {
      const b0 = bracket(ev.id, seed, []);
      assert.deepEqual(bracket(ev.id, seed, []), b0);
      assert.equal(b0.matches.length, 7);
      assert.ok(b0.matches.every((m) => !m.decided), 'nothing played yet');
      assert.deepEqual(b0.matches.slice(0, 4).map((m) => [m.a, m.b]), [[0, 1], [2, 3], [4, 5], [6, 7]]);
      assert.equal(opponentFor(ev.id, seed, 0).slot, 1);
      // after your quarter-final: the other quarter-finals and your semi-final opponent
      const w1 = [{ won: true, text: '7–3' }];
      const b1 = bracket(ev.id, seed, w1);
      for (const m of b1.matches.slice(0, 4)) {
        assert.ok(m.decided);
        assert.ok(m.winner === m.a || m.winner === m.b);
        if (!m.mine) validScore(m.text, ev.formats.qf);
      }
      const sf = b1.matches[YOUR_MATCH[1]];
      assert.equal(sf.a, 0);
      assert.equal(sf.b, opponentFor(ev.id, seed, 1).slot, 'the menu\'s opponent is the draw\'s');
      assert.ok(!sf.decided && !b1.matches[5].decided, 'the semi-finals are still to come');
      // champion: everything decided, you won it
      const all = [...w1, { won: true, text: '4–2' }, { won: true, text: '6–4' }];
      const bc = bracket(ev.id, seed, all, 'champion');
      assert.ok(bc.matches.every((m) => m.decided));
      assert.equal(bc.champion, 0);
      assert.equal(bc.matches[6].b, opponentFor(ev.id, seed, 2).slot);
      validScore(bc.matches[5].text, ev.formats.sf);
      // out in the semi-final: the rest of the draw is played out without you
      const out = bracket(ev.id, seed, [...w1, { won: false, text: '4–1' }]);
      assert.ok(out.matches.every((m) => m.decided));
      assert.notEqual(out.champion, 0);
      assert.ok(out.champion === out.matches[6].a || out.champion === out.matches[6].b);
    }
  }
});

test('the state machine: start, through, out, replay, leave, champion; the best round kept', () => {
  const t = new Tournament(null);
  assert.equal(t.current, null);
  assert.equal(t.recommended.id, 'club');
  assert.ok(t.start('city', 99));
  assert.equal(t.match().roundId, 'qf');
  assert.equal(t.match().format, 'quick');
  assert.equal(t.match().surface, 'clay');
  assert.ok(/^Quarter-final · vs [A-Z]\. \w+ · (left|right)-handed · .+ · Quick: first to 4 · Clay$/.test(matchLine(t.match())), matchLine(t.match()));
  // your choice for this match only
  assert.ok(t.setFormat('tiebreak'));
  assert.ok(t.setSurface('grass'));
  assert.equal(t.match().format, 'tiebreak');
  assert.equal(t.match().surface, 'grass');
  const o = t.matchOptions();
  assert.equal(o.difficulty, 'club');
  assert.equal(o.format, 'tiebreak');
  assert.equal(o.round, 'Quarter-final');
  assert.equal(o.names.far, t.match().opponent.board);
  assert.equal(o.nextEvent, 'National Masters');
  assert.equal(o.gracious, false);
  // an abandoned match changes nothing (it starts again from 0-0)
  const before = JSON.stringify(t.toJSON());
  assert.equal(JSON.stringify(new Tournament(t.toJSON()).toJSON()), before, 'resume: the same state');
  let r = t.finish({ won: true, text: '7–4', points: [7, 11], aces: 1, winners: 3, minutes: 6 });
  assert.equal(r.kind, 'through');
  assert.equal(r.next.roundId, 'sf');
  assert.equal(t.match().format, 'quick', 'the next round has its own format');
  assert.equal(t.match().surface, 'grass', 'your court stays yours');
  assert.equal(t.record.trophies.city.best, 1);
  r = t.finish({ won: false, text: '4–2', points: [10, 26] });
  assert.equal(r.kind, 'out');
  assert.equal(t.current.status, 'lost');
  assert.equal(t.active, false);
  assert.equal(t.finish({ won: true }), null, 'no result while out');
  assert.ok(/^Replay: semi-final vs /.test(continueLine(t)));
  assert.ok(t.replay());
  assert.equal(t.current.status, 'playing');
  assert.equal(t.match().roundId, 'sf');
  assert.equal(t.current.results.length, 1);
  t.finish({ won: true, text: '4–3(5)' });
  assert.equal(t.match().final, true);
  assert.equal(t.matchOptions().gracious, true);
  r = t.finish({ won: true, text: '6–3', points: [30, 52], aces: 2, winners: 9, minutes: 22 });
  assert.equal(r.kind, 'champion');
  assert.equal(t.current, null);
  assert.deepEqual(t.record.trophies.city, { count: 1, best: 3 });
  assert.equal(t.lastChampion.results.length, 3);
  assert.equal(t.bracket().champion, 0);
  assert.equal(trophyLine(t), '1 trophy · City Championship ★');
  assert.equal(t.recommended.id, 'club', 'the first event without a trophy');
  t.start('club', 5);
  for (let i = 0; i < 3; i++) t.finish({ won: true, text: '1–0' });
  assert.equal(trophyLine(t), '2 trophies · Club Open ★ · City Championship ★');
  assert.equal(t.recommended.id, 'national');
  // leave
  t.start('grand', 1);
  assert.ok(t.leave());
  assert.equal(t.current, null);
  assert.equal(t.record.trophies.grand.best, 0, 'entered: quarter-final reached');
});

test('the record: versioned, validated and clamped on load; corrupt data is a fresh record', () => {
  assert.deepEqual(validateRecord(null), freshRecord());
  assert.deepEqual(validateRecord('x'), freshRecord());
  assert.deepEqual(validateRecord([1, 2]), freshRecord());
  assert.deepEqual(validateRecord({ v: 99, current: null, trophies: { club: { count: 3 } } }), freshRecord(), 'a newer version');
  const r = validateRecord({
    v: STORE_VERSION,
    trophies: { club: { count: 1e9, best: 7 }, city: { count: -3, best: 1.4 }, bogus: { count: 2 }, grand: 'x' },
    current: { id: 'national', seed: 12.7, results: [{ won: true, text: 'x'.repeat(200), points: [5, 'a'], aces: -2 }], formats: { qf: 'quick', sf: 'five', f: 'one' }, surface: 'ice', extra: 1 },
  });
  assert.deepEqual(r.trophies, { club: { count: 999, best: 3 }, city: { count: 0, best: 1 } });
  assert.equal(r.current.id, 'national');
  assert.equal(r.current.seed, 12);
  assert.equal(r.current.round, 1);
  assert.equal(r.current.status, 'playing');
  assert.equal(r.current.results[0].text.length, 32);
  assert.deepEqual(r.current.results[0].points, [5, 0]);
  assert.equal(r.current.results[0].aces, 0);
  assert.deepEqual(r.current.formats, { qf: 'quick', f: 'one' });
  assert.equal(r.current.surface, null);
  assert.ok(!('extra' in r.current));
  // a loss then more results is not a tournament: dropped; an unknown event too
  assert.equal(validateRecord({ v: 1, current: { id: 'club', seed: 1, results: [{ won: false }, { won: true }] } }).current, null);
  assert.equal(validateRecord({ v: 1, current: { id: 'nope', seed: 1 } }).current, null);
  assert.equal(validateRecord({ v: 1, current: { id: 'club', seed: 1, results: [{ won: true }, { won: true }, { won: true }] } }).current, null, 'a champion is no current tournament');
  const lost = validateRecord({ v: 1, current: { id: 'club', seed: 1, results: [{ won: true }, { won: false }] } });
  assert.equal(lost.current.status, 'lost');
  assert.equal(lost.current.round, 1);
  // a resumed tournament: the same match, the same opponent
  const t = new Tournament(null);
  t.start('club', 31);
  t.finish({ won: true, text: '7–5' });
  const back = new Tournament(JSON.parse(JSON.stringify(t.toJSON())));
  assert.deepEqual(back.match().opponent, t.match().opponent);
  assert.equal(continueLine(back), `Continue: semi-final vs ${t.match().opponent.name}`);
});

test('only a real headset session writes the record (the drill bests\' guard)', () => {
  assert.equal(keepsBests('xr', true), true);
  assert.equal(keepsBests('xr', false), false, '?fakexr');
  assert.equal(keepsBests('robot', true), false);
  assert.equal(keepsBests('exhibition', false), false);
});

test('styles: a few numbers within the level, the level\'s identity kept', () => {
  for (const level of ['rookie', 'club', 'pro', 'legend']) {
    const base = resolveProfile(level, 'hard');
    for (const id of STYLE_IDS) {
      const p = resolveProfile(level, 'hard', styleFn(id));
      assert.equal(p.skill, level);
      assert.equal(p.maxSpeed, base.maxSpeed, 'legs untouched');
      assert.equal(p.reaction[0], base.reaction[0]);
      assert.ok(Object.isFrozen(p));
    }
    assert.deepEqual(resolveProfile(level, 'clay', null), resolveProfile(level, 'clay'));
    const big = resolveProfile(level, 'hard', styleFn('bigServer'));
    assert.ok(big.serve.first.speed.flat[0] > base.serve.first.speed.flat[0]);
    const rush = resolveProfile(level, 'hard', styleFn('netRusher'));
    assert.ok(rush.netRush > base.netRush);
    const push = resolveProfile(level, 'hard', styleFn('pusher'));
    assert.ok(push.shots.forehand.speed[0] < base.shots.forehand.speed[0]);
  }
  // the game hands the style and the hand to its far player
  const g = new TennisGame({ seed: 4, difficulty: 'pro', farHanded: 'left', farStyle: styleFn('netRusher') });
  assert.equal(g.far.handed, 'left');
  assert.ok(g.far.prof.netRush > resolveProfile('pro', 'hard').netRush);
});

test('styles stay in the level\'s band (a quick sample; the evidence is tools/style-stats.mjs)', async () => {
  const { styleShare } = await import('../tools/style-stats.mjs');
  for (const style of ['bigServer', 'counter', 'netRusher', 'pusher']) {
    const r = styleShare('club', style, { points: 90, seeds: 2, seed0: 11 });
    // 180 points: a standard error of 3.7 points; the full run (6 x 150 per level and style) holds 50 +- 5
    assert.ok(Math.abs(r.pct - 50) < 13, `${style}: ${r.pct.toFixed(1)} %`);
  }
});

// ------------------------------------------------------------- panels --

// a context that records every font it is given
function fontLog() {
  const ctx = fakeContext2D();
  const sizes = [];
  return {
    sizes,
    g: new Proxy(ctx, {
      set(t, k, v) {
        if (k === 'font') sizes.push(Number(/(\d+(?:\.\d+)?)px/.exec(v)[1]));
        t[k] = v;
        return true;
      },
    }),
  };
}

test('the draw and champion panels: every line >= 1.2 deg at their distance', () => {
  assert.ok(capDeg(PANEL.minFont) >= 1.2, `${capDeg(PANEL.minFont).toFixed(2)} deg`);
  const t = new Tournament(null);
  t.start('grand', 8);
  t.finish({ won: true, text: '4–1' });
  const card = bracketCard(t.bracket(), { actions: [['A / X', 'Play the semi-final'], ['B / Y', 'Menu']] });
  const a = fontLog();
  const h = paintBracket(a.g, card);
  assert.ok(h > 600 && h <= 1152, `${h} px`);
  assert.ok(a.sizes.length > 10);
  for (const px of a.sizes) assert.ok(px >= PANEL.minFont, `a ${px} px font on the draw`);
  t.finish({ won: true, text: '4–3(2)' });
  t.finish({ won: true, text: '6–4' });
  const c = championCard(t.lastChampion, { actions: [['A / X', 'Play a match'], ['B / Y', 'Menu']] });
  const b = fontLog();
  const hc = paintChampion(b.g, c);
  assert.ok(hc <= 1152);
  for (const px of b.sizes) assert.ok(px >= PANEL.minFont, `a ${px} px font on the champion panel`);
  // the panel is 1.3 m at 1.9 m, like the end screen
  assert.equal(PANEL.width, 1.3);
  assert.equal(PANEL.dist, 1.9);
});

test('the cards before and after: pre-match facts, through / out / champion fields', () => {
  const t = new Tournament(null);
  t.start('club', 3);
  const pre = preMatchCard(t.match(), 'You serve first', { light: 'day' });
  assert.equal(pre.title, 'Quarter-final · day session');
  assert.ok(pre.rows.find((r) => r[0] === 'Opponent')[1].startsWith(t.match().opponent.name));
  assert.equal(pre.rows.find((r) => r[0] === 'Format')[1], 'Tiebreak to 7');
  assert.ok(pre.rows.length <= 8);
  const through = endCardFields(t.finish({ won: true, text: '7–2' }));
  assert.ok(/^Through to the semi-final$/i.test(through.banner));
  assert.ok(through.facts.includes(t.match().opponent.name));
  assert.deepEqual(through.actions[0], ['Trigger or A / X', 'Next match']);
  const out = endCardFields(t.finish({ won: false, text: '4–1' }));
  assert.equal(out.lost, true);
  assert.equal(out.banner, 'Well played');
  assert.deepEqual(out.actions[0], ['Trigger or A / X', 'Play it again']);
  t.replay();
  t.finish({ won: true });
  const champ = endCardFields(t.finish({ won: true }));
  assert.equal(champ.champion, true);
});

test('menu rows: Tournament on the Match page, its own page, a tournament match\'s rows', () => {
  const settings = { ...DEFAULT_SETTINGS };
  const t = new Tournament(null);
  let inMatch = false;
  const tm = tournamentMenu(t, { inMatch: () => inMatch, fallback: () => ({ matchLength: 'one', surface: 'hard' }) });
  const menu = new VRMenu({ items: [] });
  const pause = new PauseMenu(menu, { settings, tour: { row: () => tm.row(), inMatch: () => tm.inMatch(), value: (k) => tm.value(k), page: (n) => tm.page(n), overItems: () => tm.overItems() }, report: () => ({ rows: [], tryLine: '', status: '' }) });
  const ids = () => menu.items.map((i) => i.id);
  pause.open({ position: new THREE.Vector3(0, 1.6, 0), quaternion: new THREE.Quaternion() });
  pause.go('game');
  // (round 8: Challenges is on the Settings page: seven rows at most)
  assert.deepEqual(ids(), ['page:tour', 'mode', 'difficulty', 'surface', 'matchLength', 'restart', 'back']);
  assert.equal(menu.items[0].value, 'Club Open · win a trophy');
  assert.deepEqual(pause.handle('page:tour'), { type: 'page' });
  assert.equal(pause.page, 'tour');
  assert.deepEqual(ids(), ['tour:start:club', 'tour:start:city', 'tour:start:national', 'tour:start:grand', 'page:trophies', 'back']);
  assert.ok(menu.items[0].value.endsWith('start here'));
  assert.equal(menu.items[2].value, 'after City');
  assert.deepEqual(pause.handle('tour:start:city'), { type: 'tour', id: 'tour:start:city', dir: 1 });
  pause.go('trophies');
  assert.equal(menu.items.length, 5);
  assert.equal(pause.back(), false);
  assert.equal(pause.page, 'tour');
  // one on
  t.start('city', 4);
  pause.refresh();
  assert.deepEqual(ids(), ['tour:play', 'tour:draw', 'tour:matchLength', 'tour:surface', 'tour:leave', 'back']);
  assert.ok(menu.items.length <= 7);
  assert.deepEqual(pause.handle('tour:leave'), { type: 'confirm', id: 'tour:leave' }, 'leaving asks to confirm');
  assert.deepEqual(pause.handle('tour:leave'), { type: 'action', id: 'tour:leave' });
  // a tournament match: its own length and court
  inMatch = true;
  pause.go('game');
  assert.deepEqual(ids(), ['page:tour', 'mode', 'matchLength', 'surface', 'restart', 'back']);
  assert.equal(menu.items.find((i) => i.id === 'matchLength').label, 'Match length');
  assert.equal(menu.status, 'Match length and court: this match only', 'the status says they are this match\'s');
  assert.equal(menu.items.find((i) => i.id === 'matchLength').value, 'Quick: first to 4');
  assert.deepEqual(pause.handle('matchLength'), { type: 'tourSetting', key: 'matchLength', value: 'one' });
  assert.deepEqual(pause.handle('surface', -1), { type: 'tourSetting', key: 'surface', value: 'hard' });
  // at a tournament match point: the tournament's choices on the first page
  t.finish({ won: true, text: '4–0' });
  const over = new PauseMenu(menu, { settings, matchOver: () => true, tour: { row: () => tm.row(), inMatch: () => true, value: (k) => tm.value(k), page: (n) => tm.page(n), overItems: () => tm.overItems() }, report: () => ({ rows: [], tryLine: '', status: '' }) });
  over.open({ position: new THREE.Vector3(0, 1.6, 0), quaternion: new THREE.Quaternion() });
  assert.deepEqual(ids().slice(0, 2), ['tour:play', 'tour:draw']);
  assert.ok(menu.items.length <= 7);
  t.finish({ won: false, text: '4–1' });
  over.refresh();
  assert.deepEqual(ids().slice(0, 2), ['tour:replay', 'tour:leave']);
});

// ---------------------------------------------------------- presenter --

function presenterSetup(gameOpts) {
  const scoreboard = new THREE.Object3D();
  scoreboard.userData.size = { width: 4, height: 2 };
  const cheers = [];
  const world = { scoreboard, update() {}, addBounceMark() {}, cheer: (l) => cheers.push(l) };
  const scene = new THREE.Scene();
  const crowd = [];
  const audio = new Proxy({}, { get: (t, k) => (k === 'crowd' ? (kind, l) => crowd.push(kind) : () => {}) });
  const presenter = new Presenter({ scene, world, audio, settings: { hand: 'right' } });
  const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', firstServer: NEAR, ...gameOpts });
  presenter.setGame(game);
  presenter.vr = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  return { presenter, game, camera, crowd, cheers, scene };
}

test('the end screen of a tournament match, the trophy moment (+2 draws while it lasts), the far player\'s kit', () => {
  const t = new Tournament(null);
  t.start('club', 2);
  t.finish({ won: true, text: '7–1' });
  t.finish({ won: true, text: '4–0' });
  const { presenter, game, camera, crowd, cheers, scene } = presenterSetup({ format: 'tiebreak', tournament: 'club', gracious: true });
  presenter.onMatchCard = (g, e, stats) => endCardFields(t.finish({ won: e.winner === NEAR, text: g.score.scoreText(e.winner), points: [stats.near.points, stats.near.points + stats.far.points] }));
  presenter.update(1 / 72, camera, null);
  assert.equal(presenter.ceremony.visible, false, 'no ceremony mesh drawn in play'); // (round 8: the cup and the confetti)
  assert.equal(presenter.ceremony.confetti.visible, false);
  game.events.push({ type: 'matchOver', winner: NEAR, sets: [[1, 0]], tiebreaks: [[7, 4]], format: 'tiebreak' });
  presenter.update(1 / 72, camera, null);
  const card = presenter.lastCard;
  assert.equal(card.kind, 'final');
  assert.equal(card.banner, 'Champion!');
  assert.deepEqual(card.sets, [[7, 4]], 'a tiebreak-only match shows its points');
  assert.ok(card.kicker.includes('Club Open'));
  assert.equal(presenter.ceremonyActive, true);
  assert.equal(presenter.ceremony.trophy.visible, true);
  assert.equal(presenter.ceremony.confetti.visible, true);
  assert.ok(crowd.includes('bigApplause') && cheers.includes(1));
  let visibleDraws = 0;
  scene.traverseVisible((o) => {
    if (o.isMesh && o.name.startsWith('ceremony-')) visibleDraws++;
  });
  assert.equal(visibleDraws, 2);
  for (let i = 0; i < 72 * (CEREMONY.seconds + 0.5); i++) presenter.update(1 / 72, camera, null);
  assert.equal(presenter.ceremonyActive, false);
  assert.equal(presenter.ceremony.visible, false, 'gone when it is over');
  assert.equal(presenter.ceremony.confetti.visible, false);
  assert.ok(crowd.filter((k) => k === 'bigApplause').length >= 2, 'a second roar');
  // the far player's hand and kit: rebuilt only on a change
  assert.equal(presenter.setFarPlayer({ handed: 'right', kit: null }), false);
  const old = presenter.farBody;
  assert.equal(presenter.setFarPlayer({ handed: 'left', kit: { shirt: 0x2f9e6e, shorts: 0xf2f2ee } }), true);
  assert.notEqual(presenter.farBody, old);
  assert.equal(presenter.farBody.handed, 'left');
  assert.equal(old.group.parent, null, 'the old body left the scene');
  assert.equal(presenter.setFarPlayer({ handed: 'left', kit: { shirt: 0x2f9e6e, shorts: 0xf2f2ee } }), false);
});

test('a tournament final won: the opponent\'s gracious raised hand; the coach points to the next event', () => {
  const g = new TennisGame({ seed: 4, format: 'tiebreak', difficulty: 'rookie', gracious: true, tournament: 'club', nextEvent: 'City Championship', firstServer: NEAR });
  for (let i = 0; i < 7; i++) g._scorePoint({ type: 'point', winner: NEAR, reason: 'winner' }, 2, '');
  assert.equal(g.score.isOver, true);
  assert.equal(g.far.pose.reaction, 'apology', 'a hand up to the winner');
  assert.equal(g.far._overAction, 'celebrate');
  // the coach's "ready for more" in a tournament: the next event, not a menu path out of it
  const h = new TennisGame({ seed: 4, difficulty: 'rookie', assist: 'easy', coach: 'on', tournament: 'club', nextEvent: 'City Championship' });
  h.coach.afterGame = () => ({ dir: 'up', difficulty: 'club', key: 'Menu › Match › Opponent › Club', sub: "You're ready for more" });
  h.events.length = 0;
  h._scorePoint({ type: 'point', winner: NEAR, reason: 'winner' }, 2, '');
  for (let i = 0; i < 3; i++) h._scorePoint({ type: 'point', winner: NEAR, reason: 'winner' }, 2, '');
  const call = h.events.find((e) => e.type === 'call' && e.coach);
  assert.ok(call, 'the suggestion was made');
  assert.ok(call.text.includes('City Championship') && !call.text.includes('Opponent'), call.text);
  // the last event has nothing after it: no suggestion that leaves it
  const k = new TennisGame({ seed: 4, difficulty: 'legend', assist: 'easy', coach: 'on', tournament: 'grand', nextEvent: '' });
  k.coach.afterGame = () => ({ dir: 'up', difficulty: 'legend', key: 'x', sub: 'y' });
  for (let i = 0; i < 4; i++) k._scorePoint({ type: 'point', winner: NEAR, reason: 'winner' }, 2, '');
  assert.ok(!k.events.some((e) => e.type === 'call' && e.coach));
});

test('every round of every event: the right format by default, an opponent of the event\'s level', () => {
  for (const ev of EVENTS) {
    const t = new Tournament(null);
    t.start(ev.id, 77);
    for (let r = 0; r < 3; r++) {
      const m = t.match();
      assert.equal(m.roundId, ROUNDS[r]);
      assert.equal(m.format, ev.formats[ROUNDS[r]]);
      assert.equal(t.matchOptions().difficulty, ev.level);
      t.finish({ won: true, text: '1–0' });
    }
  }
  assert.equal(EVENTS[0].formats.qf, 'tiebreak');
  assert.deepEqual(EVENTS.slice(1).map((e) => e.formats.qf), ['quick', 'quick', 'quick']);
  // the Club Open is a first-timer's event: two tiebreaks and a Quick final, about 25 minutes to a first trophy
  assert.deepEqual(EVENTS[0].formats, { qf: 'tiebreak', sf: 'tiebreak', f: 'quick' });
  assert.ok(EVENTS.slice(1).every((e) => e.formats.sf === 'quick' && e.formats.f === 'one'));
  assert.deepEqual(EVENTS.map((e) => e.surface), ['hard', 'clay', 'grass', 'hard']);
});
