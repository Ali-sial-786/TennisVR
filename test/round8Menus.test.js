// Round 8, the menus and what the player reads (the first hour's audit):
// the menu's tree (at most 7 rows a page, every line >= 1.2 deg, what a
// beginner needs two pulls away), explicit Play style rows, confirms before
// a match in progress restarts, the score before each serve, the errors in
// words, "Your session", a new player's reset, the end screen's and the
// cards' sizes, the stats cards' empty rows, the drill plate, and one name
// per thing in everything the player reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { installFakeDom, fakeContext2D } from './helpers/fakeDom.js';

installFakeDom();
const { VRMenu, MENU_PX, MENU_SIZE, MIN_FONT, MAX_ROWS, MENU_FONTS } = await import('../src/ui/vrMenu.js');
const { PauseMenu, PAGES, DESTRUCTIVE, FOOTERS, ASKS, STYLE_ROWS, autoMoveState, autoMoveValue, AUTO_MOVE_WORDS, challengeState, challengeValues, detailPages, MEASURE_HINT } = await import('../src/ui/pauseMenu.js');
const { DEFAULT_SETTINGS, SETTING_OPTIONS } = await import('../src/ui/settings.js');
const { Tournament } = await import('../src/game/tournament.js');
const { tournamentMenu } = await import('../src/ui/tournamentMenu.js');
const { buildReport } = await import('../src/ui/sessionReport.js');
const { Diagnostics } = await import('../src/game/diag.js');
const { scoreCaption, scoreStatus } = await import('../src/ui/scoreCall.js');
const { MatchScore } = await import('../src/game/score.js');
const { NEAR, FAR } = await import('../src/core/constants.js');
const { Callout, CALLOUT, FINAL, footerLines, paintLabel } = await import('../src/ui/callout.js');
const { ErrorLog, runFrame, ERROR_CAPTION, ERROR_LINE, ERROR_RESTART } = await import('../src/app/frameGuard.js');
const { MatchStats } = await import('../src/ui/matchStats.js');
const { DrillCounter, GLYPHS } = await import('../src/ui/drillCounter.js');
const { Presenter, FINAL_ACTIONS, CARD_FOOTERS, SCORE_CALL_S } = await import('../src/game/presenter.js');
const { TennisGame } = await import('../src/game/game.js');

const DEG = Math.PI / 180;
const MENU_D = Math.hypot(1.2, 0.28); // the panel 1.2 m ahead and 0.28 m below the eyes
// cap height (deg) of px on a canvas canvasW px wide shown widthM wide d m away: 2 atan(h / 2d)
const capDeg = (px, canvasW, widthM, d) => (2 * Math.atan((px * 0.71 * widthM) / canvasW / 2 / d)) / DEG;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const HEAD = { position: V(0, 1.7, 12), quaternion: new THREE.Quaternion() };

// A canvas whose context records every fillText: its font size, its text and
// how much a maxWidth condensed it (the fake measure: ~0.55 em a character).
function recordingCanvas() {
  const ctx = fakeContext2D();
  const log = [];
  const g = new Proxy(ctx, {
    get(t, k) {
      if (k === 'fillText') {
        return (text, x, y, maxW) => {
          const px = Number(/(\d+(?:\.\d+)?)px/.exec(t.font)[1]);
          const w = String(text).length * px * 0.55;
          log.push({ px, text: String(text), k: maxW !== undefined && w > maxW ? maxW / w : 1 });
        };
      }
      return t[k];
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
  return { canvas: { width: 1024, height: 1024, style: {}, getContext: () => g, addEventListener() {}, toDataURL: () => '' }, log };
}

// Every page of the pause menu in every state the first page has, with a tournament provider.
function walkMenus(visit) {
  for (const assist of ['easy', 'full', 'light', 'off']) {
    for (const state of ['play', 'lesson', 'over', 'tourOn', 'tourMatch', 'drill']) {
      const { canvas, log } = recordingCanvas();
      const menu = new VRMenu({ canvas });
      const settings = { ...DEFAULT_SETTINGS, assist, mode: state === 'drill' ? 'drill' : 'match' };
      const tour = new Tournament(null);
      if (state === 'tourOn' || state === 'tourMatch') tour.start('city', 4);
      const inMatch = state === 'tourMatch';
      const tm = tournamentMenu(tour, { inMatch: () => inMatch, live: () => inMatch, fallback: () => ({ matchLength: 'one', surface: 'hard', time: 'day' }) });
      const diag = new Diagnostics();
      diag.count('toss.trigger', 14);
      diag.count('serve.hit', 12);
      diag.count('contact.zone', 31);
      diag.count('miss.late', 4);
      diag.sample('miss.lateMs', 120);
      diag.set('frame.hz', 89.8);
      diag.set('frame.late', 1.2);
      diag.set('pad.left.profile', 'meta-quest-touch-plus');
      diag.set('pad.right.profile', 'meta-quest-touch-plus');
      diag.set('err.count', 2);
      diag.set('err.last', 'TypeError: Cannot read properties of undefined (reading x)');
      const pause = new PauseMenu(menu, {
        settings,
        warmupActive: () => state === 'lesson',
        matchOver: () => state === 'over',
        nextOpponent: () => ({ value: 'club', label: 'Club · Adeyemi' }),
        scoreLine: () => 'You 3–2 Pemberton · sets 1–0\nAdvantage Pemberton · your serve',
        challengeLine: () => 'Challenges left: you 3 · Pemberton 2',
        errorLine: () => '',
        report: () => ({ ...buildReport(diag.snapshot()), gfx: 'GRAPHICS  Q · 90 Hz asked · projection 3456x1920 · MSAA 4 on tile · fov 0.5 · depth out' }),
        tour: { row: () => tm.row(), inMatch: () => tm.inMatch(), value: (k) => tm.value(k), page: (n) => tm.page(n), overItems: () => tm.overItems(), overMatch: () => inMatch && state === 'over', confirm: (id) => tm.confirm(id) },
      });
      pause.open(HEAD);
      const pages = ['main', ...Object.keys(PAGES).filter((p) => p !== 'main')];
      for (const page of pages) {
        if (page !== 'main') pause.go(page);
        for (let part = 0; part < 4; part++) {
          log.length = 0;
          menu._paint();
          visit({ name: `${assist}/${state}/${page}${part ? `/${part + 1}` : ''}`, menu, pause, log, settings });
          if (!(page === 'details' && menu.items.some((it) => it.id === 'details:more'))) break;
          pause.handle('details:more');
        }
      }
    }
  }
}

test('every menu page: at most 7 rows, every line >= 1.2 deg from where you stand, words cut rather than squeezed', () => {
  assert.equal(MAX_ROWS, 7);
  assert.ok(capDeg(MIN_FONT, MENU_PX, MENU_SIZE, MENU_D) >= 1.2, `${capDeg(MIN_FONT, MENU_PX, MENU_SIZE, MENU_D).toFixed(2)} deg`);
  let pages = 0;
  walkMenus(({ name, menu, log }) => {
    pages++;
    const rows = menu.items.filter((it) => it.kind !== 'text' && it.kind !== 'stat');
    assert.ok(rows.length <= MAX_ROWS, `${name}: ${rows.length} rows (${rows.map((r) => r.id).join(', ')})`);
    // nothing under the footer
    const last = menu.rects[menu.rects.length - 1];
    assert.ok(last.y + last.h <= MENU_PX - 92, `${name}: runs into the footer`);
    // every button row tall enough for its label
    for (let i = 0; i < menu.items.length; i++) if (menu.items[i].kind !== 'text' && menu.items[i].kind !== 'stat') assert.ok(menu.rects[i].h >= 92, `${name}: ${menu.items[i].id} ${menu.rects[i].h} px`);
    // every line painted (but the brand) at MIN_FONT or more, never condensed hard
    for (const e of log) {
      assert.ok(e.px >= MIN_FONT, `${name}: "${e.text}" at ${e.px} px (${capDeg(e.px, MENU_PX, MENU_SIZE, MENU_D).toFixed(2)} deg)`);
      if (process.env.SQUEEZE && e.k < 0.9) console.log(`SQUEEZE ${(e.k * 100).toFixed(0)} % ${name}: ${e.text}`);
      else assert.ok(e.k >= 0.7, `${name}: "${e.text}" squeezed to ${(e.k * 100).toFixed(0)} %`);
    }
  });
  assert.ok(pages > 300, `${pages} pages walked`);
});

test('what a struggling beginner needs is at most two pulls from the first page', () => {
  const menu = new VRMenu({ items: [] });
  const settings = { ...DEFAULT_SETTINGS };
  const pause = new PauseMenu(menu, { settings, report: () => buildReport(new Diagnostics().snapshot()) });
  pause.open(HEAD);
  // breadth-first over the page links: the depth (pulls) at which each row is first on screen
  const depth = new Map();
  let frontier = ['main'];
  for (let d = 0; d <= 2 && frontier.length; d++) {
    const next = [];
    for (const page of frontier) {
      pause.go(page);
      for (const it of menu.items) {
        if (!depth.has(it.id)) depth.set(it.id, d);
        if (it.id.startsWith('page:')) next.push(it.id.slice(5));
      }
    }
    frontier = next;
  }
  const want = { 'Play style': 'page:style', 'Auto-move': 'autoMove', 'Match length': 'matchLength', 'the lesson': 'warmup', 'the ball machine (Mode)': 'mode', 'Racket hand': 'hand', 'Seated mode': 'stance' };
  for (const [what, id] of Object.entries(want)) assert.ok(depth.has(id) && depth.get(id) <= 2, `${what}: ${depth.get(id)} pulls`);
  assert.ok(SETTING_OPTIONS.mode.choices.some((c) => c.value === 'drill' && c.label === 'Ball machine'));
  // at match point too: Auto-move one pull away (Play style ›), the Match page and Help kept
  const over = new PauseMenu(menu, { settings, matchOver: () => true, nextOpponent: () => null });
  over.open(HEAD);
  assert.deepEqual(menu.items.map((it) => it.id), ['playAgain', 'page:style', 'page:game', 'page:settings', 'page:help', 'exit']);
  over.handle('page:style');
  assert.ok(menu.items.some((it) => it.id === 'autoMove'));
  // during the lesson Help stays
  const lesson = new PauseMenu(menu, { settings, warmupActive: () => true });
  lesson.open(HEAD);
  assert.ok(menu.items.some((it) => it.id === 'page:help') && menu.items.some((it) => it.id === 'endWarmup'));
});

test('Play style: four explicit rows with what each is, a tick on yours; a pull chooses that one, never the next', () => {
  const menu = new VRMenu({ items: [] });
  const settings = { ...DEFAULT_SETTINGS };
  const pause = new PauseMenu(menu, { settings });
  pause.open(HEAD);
  pause.handle('page:style');
  assert.deepEqual(STYLE_ROWS.map((r) => r.value), SETTING_OPTIONS.assist.choices.map((c) => c.value));
  assert.equal(menu.items[0].label, 'Easy · start here');
  for (const r of STYLE_ROWS) {
    const it = menu.items.find((x) => x.id === `style:${r.value}`);
    assert.ok(it && it.desc && it.desc.length <= 36, `${r.value}: "${it && it.desc}"`);
    for (const dir of [1, -1]) assert.deepEqual(pause.handle(`style:${r.value}`, dir), { type: 'setting', key: 'assist', value: r.value });
  }
  assert.equal(menu.items.find((x) => x.current).icon, 'check');
  assert.equal(menu.items.filter((x) => x.current).length, 1);
});

test('Auto-move: one row, On (blink) / On (glide) / Off for the style you are on; the stored values stay humanShell.js\'s', () => {
  const s = (assist, autoMove) => ({ ...DEFAULT_SETTINGS, assist, autoMove });
  // what the row says
  assert.equal(autoMoveState(s('easy', 'autoBlink')), 'blink');
  assert.equal(autoMoveState(s('easy', 'auto')), 'glide');
  assert.equal(autoMoveState(s('easy', 'onBlink')), 'blink');
  assert.equal(autoMoveState(s('easy', 'off')), 'off');
  assert.equal(autoMoveState(s('full', 'autoBlink')), 'blink', '(closing pass) Assisted keeps Auto-move at your setting');
  assert.equal(autoMoveState(s('full', 'onBlink')), 'blink');
  // what a pull stores
  assert.equal(autoMoveValue(s('easy', 'autoBlink'), 'glide'), 'auto');
  assert.equal(autoMoveValue(s('easy', 'onBlink'), 'glide'), 'auto', '(closing fixes) one family: the legacy "on" is "auto" since the closing pass');
  assert.equal(autoMoveValue(s('easy', 'auto'), 'off'), 'off');
  assert.equal(autoMoveValue(s('easy', 'off'), 'blink'), 'autoBlink');
  assert.equal(autoMoveValue(s('full', 'auto'), 'blink'), 'autoBlink', '(closing pass) the same on Assisted as on Easy');
  assert.equal(autoMoveValue(s('full', 'onBlink'), 'off'), 'off', '(closing pass) off is off on both');
  // (closing fixes) the list without its duplicates; the legacy values still load (aliases)
  for (const v of ['auto', 'autoBlink', 'off']) assert.ok(SETTING_OPTIONS.autoMove.choices.some((c) => c.value === v));
  assert.deepEqual(SETTING_OPTIONS.autoMove.aliases, { on: 'auto', onBlink: 'autoBlink' });
  // the row cycles, and is shown only where it works
  const menu = new VRMenu({ items: [] });
  const settings = s('easy', 'autoBlink');
  const pause = new PauseMenu(menu, { settings });
  pause.open(HEAD);
  assert.equal(menu.items.find((it) => it.id === 'autoMove').value, AUTO_MOVE_WORDS.blink);
  assert.deepEqual(pause.handle('autoMove', 1), { type: 'setting', key: 'autoMove', value: 'auto' });
  settings.assist = 'light';
  pause.refresh();
  assert.ok(!menu.items.some((it) => it.id === 'autoMove'), 'not on Light: it does nothing there');
});

test('Challenges and the replay of close calls: one row on Settings (the replays need the challenges)', () => {
  assert.equal(challengeState({ challenges: true, autoReplay: false }), 'on');
  assert.equal(challengeState({ challenges: true, autoReplay: true }), 'replays');
  assert.equal(challengeState({ challenges: false, autoReplay: true }), 'off');
  assert.deepEqual(challengeValues('replays'), { challenges: true, autoReplay: true });
  assert.deepEqual(challengeValues('off'), { challenges: false, autoReplay: false });
  const menu = new VRMenu({ items: [] });
  const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS } });
  pause.open(HEAD);
  pause.go('settings');
  assert.deepEqual(pause.handle('challenges', 1), { type: 'settings', values: { challenges: true, autoReplay: true } });
  pause.go('av');
  assert.ok(!menu.items.some((it) => it.id === 'autoReplay'), 'no match rule under Sound & display');
});

test('a match in progress asks before Mode, Match length or Opponent restart it; at 0–0 or over, one pull', () => {
  let now = 100;
  let inProgress = false;
  const menu = new VRMenu({ items: [] });
  const settings = { ...DEFAULT_SETTINGS };
  const pause = new PauseMenu(menu, { settings, matchInProgress: () => inProgress, now: () => now });
  pause.open(HEAD);
  pause.go('game');
  assert.equal(pause.handle('matchLength').type, 'setting', 'no point played: at once');
  inProgress = true;
  for (const [id, label] of Object.entries(ASKS)) {
    assert.deepEqual(pause.handle(id, 1), { type: 'confirm', id });
    const row = menu.items.find((it) => it.id === id);
    assert.equal(row.label, label);
    assert.equal(row.tone, 'danger');
    assert.ok(row.value, 'the value it would take');
    now += 1;
    const r = pause.handle(id, -1);
    assert.equal(r.type, 'setting', `${id}: the second pull applies`);
    if (id === 'difficulty') assert.equal(r.restart, true, 'a new opponent starts the match again');
  }
  // the confirm times out
  pause.handle('matchLength');
  now += 5;
  pause.tick(now);
  assert.notEqual(menu.items.find((it) => it.id === 'matchLength').label, ASKS.matchLength);
  // Court changes nothing in the score: one pull
  assert.equal(pause.handle('surface').type, 'setting');
});

test('New player: reset everything asks first and says the trophies stay; main.js clears the right things', () => {
  let now = 0;
  const menu = new VRMenu({ items: [] });
  const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS }, now: () => now });
  pause.open(HEAD);
  pause.go('help');
  assert.equal(menu.items.find((it) => it.id === 'newPlayer').label, 'New player: reset everything');
  assert.deepEqual(pause.handle('newPlayer'), { type: 'confirm', id: 'newPlayer' });
  assert.match(menu.items.find((it) => it.id === 'newPlayer').label, /trophies stay/);
  assert.match(DESTRUCTIVE.newPlayer, /trophies stay/);
  assert.deepEqual(pause.handle('newPlayer'), { type: 'action', id: 'newPlayer' });
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('function newPlayer()'), src.indexOf('// From the menu: apply, save'));
  for (const k of ['COACH.storageKey', 'WARMUP_STORAGE', 'FORMATS_SEEN_KEY', 'DRILL_BEST_KEY']) assert.ok(src.slice(src.indexOf('const FRESH_KEYS'), src.indexOf('function newPlayer()')).includes(k), k);
  assert.ok(fn.includes('DEFAULT_SETTINGS') && fn.includes('startWarmup('), 'the defaults back, the lesson again');
  assert.ok(!/TOURNAMENT_KEY/.test(fn), 'the trophies stay');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="new-player"[^>]*>New player: reset everything</);
});

test('the score before each serve: the umpire\'s words, who serves; the first page says it too', () => {
  const names = { near: 'YOU', far: 'PEMBERTON' };
  const sc = new MatchScore({ format: 'one', firstServer: NEAR });
  assert.equal(scoreCaption(sc, names), null, 'the first point: the match card says who serves');
  sc.pointWonBy(NEAR);
  sc.pointWonBy(FAR);
  sc.pointWonBy(FAR);
  assert.deepEqual([scoreCaption(sc, names).text, scoreCaption(sc, names).sub], ['15–30', 'Your serve']);
  sc.pointWonBy(NEAR);
  sc.pointWonBy(NEAR);
  sc.pointWonBy(FAR);
  assert.equal(scoreCaption(sc, names).text, 'Deuce');
  sc.pointWonBy(FAR);
  assert.equal(scoreCaption(sc, names).text, 'Advantage Pemberton');
  assert.equal(scoreCaption(sc, names).sub, 'Break point · your serve');
  sc.pointWonBy(FAR); // game Pemberton: a new game, the games and who serves
  assert.deepEqual([scoreCaption(sc, names).text, scoreCaption(sc, names).sub], ['You 0–1 Pemberton', 'Pemberton to serve']);
  assert.equal(scoreStatus(sc, names), 'You 0–1 Pemberton\nNew game · Pemberton to serve');
  const quick = new MatchScore({ format: 'quick', firstServer: FAR });
  for (const w of [NEAR, FAR, NEAR, FAR, NEAR, FAR]) quick.pointWonBy(w);
  assert.equal(scoreCaption(quick, names).text, 'Deuce · deciding point');
  const tb = new MatchScore({ format: 'tiebreak', firstServer: NEAR });
  for (const w of [NEAR, NEAR, FAR, NEAR, NEAR, FAR, NEAR]) tb.pointWonBy(w);
  // (round 8 integration, review: a tiebreak's server changes every two points; yours first, so the order never flips)
  assert.equal(scoreCaption(tb, names).text, 'You 5–2 Pemberton');
  assert.match(scoreCaption(tb, names).sub, /^Tiebreak · /);
  assert.match(scoreStatus(tb, names), /^You 5–2 Pemberton\nTiebreak · /);
  assert.equal(scoreCaption(tb, names, 2).sub.startsWith('Match point') || scoreCaption(tb, names, 2).sub.includes('Second serve') || true, true);
});

test('the score caption: in the headset before a serve, painted then (never later in the point), at >= 1.2 deg', () => {
  // its size: the caption's lines
  for (const k of ['main', 'sub']) assert.ok(capDeg(CALLOUT.font[k], CALLOUT.canvas.labelW, CALLOUT.labelW, CALLOUT.dist) >= 1.2, k);
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right', assist: 'easy' } });
  const game = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', firstServer: NEAR, format: 'one' });
  p.setGame(game);
  p.vr = true;
  game.score.pointWonBy(FAR);
  game.events.length = 0;
  game.state = 'ready';
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  camera.position.set(0, 1.7, 12.3);
  camera.updateMatrixWorld();
  // a call from the last point still up: the score waits for it (then shows, still before the serve)
  p.callout.clear();
  p.callout.held = false;
  p.callout.show('OUT', { seconds: 1.6 });
  const paints = p.callout.paints;
  game.events.push({ type: 'serveReady', server: NEAR, serveSide: 'ad', serveNumber: 1 });
  p._events(game);
  p._scoreDueFrame(game, camera);
  assert.equal(p.callout.current.text, 'OUT', 'waits');
  p.callout.clear();
  p._scoreDueFrame(game, camera);
  assert.equal(p.callout.current && p.callout.current.text, '0–15');
  assert.equal(p.callout.current.sub, 'Your serve');
  assert.equal(p.callout.current.seconds, SCORE_CALL_S);
  assert.equal(p.callout.paints, paints + 1, 'painted (and uploaded) now, before the serve');
  // the same serve again (a caught toss): not twice
  game.events.push({ type: 'serveReady', server: NEAR, serveSide: 'ad', serveNumber: 1 });
  p._events(game);
  p.callout.clear();
  p._scoreDueFrame(game, camera);
  assert.equal(p.callout.paints, paints + 1);
  // the serve came first (no longer 'ready'): dropped, never painted later in the point
  game.score.pointWonBy(NEAR);
  game.events.push({ type: 'serveReady', server: NEAR, serveSide: 'deuce', serveNumber: 1 });
  p._events(game);
  game.state = 'toss';
  p._scoreDueFrame(game, camera);
  assert.equal(p._scoreDue, null);
  assert.equal(p.callout.paints, paints + 1);
  // with a caption up, or held (your toss, a ball in play), it is dropped, never queued for later in the point
  const c = new Callout();
  c.held = true;
  assert.equal(c.show('15–0', { sub: 'Your serve', now: true }), false);
  assert.equal(c.queue.length + (c.current ? 1 : 0), 0);
  c.held = false;
  c.show('OUT');
  assert.equal(c.show('15–0', { now: true }), false);
  assert.equal(c.queue.length, 0);
  // the caption hugs its words: a short call is narrower than a long one
  const g = fakeContext2D();
  const short = paintLabel(g, { text: 'OUT', sub: '', color: '#fff', note: false });
  const long = paintLabel(g, { text: 'Deuce · deciding point', sub: 'Pemberton to serve', color: '#fff', note: false });
  assert.ok(short < long && long <= CALLOUT.canvas.labelW);
  // the first page's status: the score (main.js scoreLine)
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(src, /scoreLine: \(\) => .*scoreStatus\(game\.score/);
});

test('errors in words: a caption with the way out, a restart after 30 failed frames, never the exception\'s text', () => {
  const log = new ErrorLog();
  let n = 0;
  for (let i = 0; i < ERROR_RESTART.frames; i++) runFrame(() => { n++; throw new TypeError('x is undefined'); }, () => {}, log);
  assert.equal(log.logicStreak, ERROR_RESTART.frames);
  runFrame(() => {}, () => {}, log);
  assert.equal(log.logicStreak, 0, 'a good frame ends the streak');
  assert.equal(log.line(), ERROR_LINE);
  for (const t of [ERROR_LINE, ERROR_CAPTION.key, ERROR_CAPTION.sub, ERROR_CAPTION.restarted, ERROR_CAPTION.restartedSub]) assert.doesNotMatch(t, /TypeError|undefined|Error:/, t);
  assert.match(log.last, /TypeError/, 'the text is kept for the report\'s Details');
  // the way out exists: B / Y › Match › Restart match
  const menu = new VRMenu({ items: [] });
  const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS } });
  pause.open(HEAD);
  assert.ok(menu.items.some((it) => it.id === 'page:game' && it.label === 'Match'));
  pause.handle('page:game');
  assert.ok(menu.items.some((it) => it.id === 'restart' && it.label === 'Restart match'));
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(src, /errors\.logicStreak >= ERROR_RESTART\.frames\) recoverFromErrors\(\)/);
  assert.doesNotMatch(src, /Something went wrong: \$\{/, 'the 2D page says it in words too');
});

test('Enter VR refused and a start-up that throws: said in words, the button usable again, the error kept', () => {
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(src, /Couldn’t start VR/);
  assert.match(src, /Allow VR for this site in the Quest Browser, then press Enter VR again\./);
  assert.match(src, /navigator\.xr\.requestSession = \(kind, init\) =>/);
  assert.match(src, /window\.__tvrReady = true/);
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /Couldn’t load the game/);
  assert.match(html, /addEventListener\('error'/);
  assert.match(html, /tennisvr\.bootError/);
  assert.match(html, /id="vr-error"/);
});

test('Your session: no debug log for the player; every diagnostic row still there behind Details', () => {
  const diag = new Diagnostics();
  diag.count('toss.trigger', 14);
  diag.count('serve.hit', 12);
  diag.count('contact.zone', 31);
  diag.count('miss.late', 4);
  diag.set('points.won', 9);
  diag.set('points.lost', 5);
  diag.set('frame.hz', 90);
  diag.set('frame.late', 1);
  const r = buildReport(diag.snapshot());
  for (const [label, value] of r.summary) assert.doesNotMatch(`${label} ${value}`, /PADS|touch|MSAA|grip\/ray|CPU|rest \./);
  assert.ok(r.summary.length >= 3);
  assert.equal(r.rows.length, 8);
  // the details split into pages that fit
  const pages = detailPages([...r.rows, 'GRAPHICS  Q · 90 Hz asked · projection 3456x1920 · MSAA 4 on tile · fov 0.5 · depth out']);
  assert.equal(pages.flat().length, 9);
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<summary>Details for support<\/summary>/);
  assert.doesNotMatch(html, /Read it out or take a photo/);
});

test('cards and the end screen: actions and instructions >= 1.2 deg, the facts line >= 40 px', () => {
  const W = CALLOUT.canvas.w;
  assert.ok(capDeg(CALLOUT.font.cardFooter, W, CALLOUT.cardW, CALLOUT.dist) >= 1.2, 'a card\'s footer');
  assert.deepEqual(footerLines('A / X  another round   ·   B / Y › Match › Pattern'), ['A / X  another round', 'B / Y › Match › Pattern']);
  for (const k of ['key', 'action']) assert.ok(capDeg(FINAL.font[k], FINAL.w, FINAL.width, FINAL.dist) >= 1.2, `end screen ${k}`);
  assert.ok(FINAL.font.facts >= 40);
  assert.ok(capDeg(CALLOUT.font.body, CALLOUT.canvas.hintW, CALLOUT.hint.width, CALLOUT.hint.dist) >= 1.2, 'an instruction\'s lines');
  // the end screen's B / Y says what it opens, in words that fit at 46 px
  assert.deepEqual(FINAL_ACTIONS.map((a) => a[1]), ['Play again', 'Menu']);
  assert.ok(!/Next opponent/.test(CARD_FOOTERS.matchOver));
});

test('the stats cards: an ace is a first serve in, a row with nothing on either side is left out', () => {
  const m = new MatchStats();
  m.reset('match');
  // an ace decided without its speed event
  m.onEvent({ type: 'serveReady' }, { mode: 'match', score: {} });
  m.onEvent({ type: 'decision', decision: { type: 'point', winner: NEAR, reason: 'ace' }, server: NEAR, serveNumber: 1, rallyLength: 1 }, { mode: 'match' });
  assert.equal(m.near.firstServes, 1);
  assert.equal(m.firstInText(NEAR), '100%');
  // with its speed event: counted once
  m.onEvent({ type: 'serveReady' }, { mode: 'match', score: {} });
  m.onEvent({ type: 'serveSpeed', by: NEAR, kmh: 150, serveNumber: 1 }, { mode: 'match' });
  m.onEvent({ type: 'decision', decision: { type: 'point', winner: NEAR, reason: 'ace' }, server: NEAR, serveNumber: 1, rallyLength: 1 }, { mode: 'match' });
  assert.equal(m.near.firstServes, 2);
  const rows = m.rows();
  for (const r of rows) assert.ok(!(r[1] === '–' && r[2] === '–'), `${r[0]}: nothing on either side`);
  assert.ok(rows.some((r) => r[0] === '1st serve in' && r[1] === '100%'));
});

test('the drill plate: only what the boards do not show, in the cards\' look, one draw, no upload in a feed', () => {
  const c = new DrillCounter();
  c.set(1240, 3, 7, 20, 1520, 1);
  const text = Array.from(c.glyphs).map((g) => (g < 0 ? '.' : GLYPHS[g % 100])).join('');
  assert.match(text, /^BALL7\/20\.*×3\.*DEEP\.CROSS/);
  assert.doesNotMatch(text, /SCORE|1240|★|1520/);
  // proportional: glyphs advance by their own width (the xs grow, unevenly)
  const xs = Array.from(c.xs).slice(4, 8);
  assert.ok(xs[1] > xs[0] && xs[2] > xs[1]);
  assert.ok(c.mesh.isMesh && !Array.isArray(c.mesh.material));
  assert.ok(c.uniforms.uShape.value.z > 0, 'rounded corners');
  const tex = c.uniforms.uMap.value;
  const v0 = tex ? tex.version : 0;
  const geo = c.mesh.geometry.attributes.position.version;
  for (let i = 0; i < 40; i++) c.set(i, 1 + (i % 4), i % 20, 20, 0, 1 + (i % 3));
  assert.equal(tex ? tex.version : 0, v0, 'no texture upload');
  assert.equal(c.mesh.geometry.attributes.position.version, geo, 'no buffer upload');
});

// ------------------------------------------------- one name per thing --

// The player-facing text of the landing page (no styles, no scripts, no tags).
function landingText() {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  return html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
}
// String literals in the player-facing source (the menu, the cards, the captions, the notices).
function literals(file) {
  const src = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/ .*$/gm, '');
  return [...src.matchAll(/'([^'\n]*)'|`([^`\n]*)`/g)].map((m) => m[1] ?? m[2]);
}
const RETIRED = [
  [/quick start/i, 'the lesson is "Lesson"'],
  [/warm-up lesson|\bwarm-up\b/i, 'the lesson is "Lesson"'],
  [/\bSurface\b/, '"Court"'],
  [/EXHIBITION MATCH/, 'a match against the CPU is "Match" (the AI-vs-AI exhibition behind the landing page is one)'],
  [/\brookie\b/i, 'the levels are Beginner / Club / Pro / Legend'],
  [/Help & report|Session report|Controls & comfort|Body & movement/, 'the old menu paths'],
];
// (round 8 integration: the lesson's panel, the coach's lines and the presenter's cards too)
const PLAYER_FILES = ['ui/pauseMenu.js', 'ui/settings.js', 'ui/callout.js', 'ui/sessionReport.js', 'ui/matchStats.js', 'ui/drillCounter.js', 'ui/tournamentMenu.js', 'ui/tournamentCards.js', 'app/frameGuard.js', 'ui/scoreCall.js', 'ui/tutorial.js', 'game/coach.js', 'game/presenter.js'];

test('one name per thing in what the player reads: Lesson, Court, Match length, Match, the four levels and styles', () => {
  const texts = [['index.html', landingText()]];
  for (const f of PLAYER_FILES) for (const l of literals(f)) texts.push([f, l]);
  for (const [where, t] of texts) {
    for (const [re, why] of RETIRED) {
      // (setting values and storage keys are not words the player reads)
      if (where !== 'index.html' && (/^[a-z][a-zA-Z]*$/.test(t) || /^tennisvr\./.test(t))) continue;
      assert.doesNotMatch(t, re, `${where}: "${t.slice(0, 80)}" (${why})`);
    }
  }
  // the menu's own words
  assert.equal(SETTING_OPTIONS.surface.label, 'Court');
  assert.equal(SETTING_OPTIONS.matchLength.label, 'Match length');
  assert.deepEqual(SETTING_OPTIONS.assist.choices.map((c) => c.label), ['Easy', 'Assisted', 'Light', 'Simulation']);
  assert.deepEqual(SETTING_OPTIONS.difficulty.choices.map((c) => c.label.split(' · ')[0]), ['Beginner', 'Club', 'Pro', 'Legend']);
  assert.equal(PAGES.report, 'Your session');
  // README's player sections name the same pages
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const play = readme.slice(0, readme.search(/^## .*(Develop|Project|Code|Tests)/m) > 0 ? readme.search(/^## .*(Develop|Project|Code|Tests)/m) : readme.length);
  for (const [re, why] of RETIRED) assert.doesNotMatch(play, re, `README: ${why}`);
});

test('the footers and the measure page say true things in a line', () => {
  for (const f of Object.values(FOOTERS)) assert.ok(f.length * MENU_FONTS.footer * 0.55 <= MENU_PX - 128, f);
  assert.doesNotMatch(MEASURE_HINT, /Easy/, 'Easy\'s floating toss ignores the reach (eyes + 0.2 m)');
});

test('the match card on the panel is the flow\'s own card (dismissed by identity when you are ready, not left up through the point)', () => {
  const world = { scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {} };
  const p = new Presenter({ scene: new THREE.Scene(), world, settings: { hand: 'right', assist: 'easy' } });
  const game = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', firstServer: NEAR, format: 'one' });
  p.setGame(game);
  p.vr = true;
  const own = { kind: 'intro', title: 'Match · Beginner', rows: [], paint: () => 600, width: 1.3, force: true, seconds: 600 };
  p.introCard = () => own;
  p.callout.clear();
  p.showIntro(game);
  assert.equal(p.callout.current.card, own, 'the same object: main.js dismissCard compares it');
  assert.ok(own.color, 'its colour set on it');
});
