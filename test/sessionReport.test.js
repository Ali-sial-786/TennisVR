// The Session report (src/ui/sessionReport.js) and its pause-menu page:
// rows from the diag counters, the "What to try" line, the 8-character code
// (it round-trips through the decoder), and the page itself: rows that pass
// the menu's row-size / legibility rules, the code in the title block, a
// rebuild at most twice a second while open and only when a number changed,
// nothing at all while the menu is closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import { Diagnostics } from '../src/game/diag.js';
import { buildReport, reportNumbers, whatToTry, encodeReport, formatCode, decodeReportCode, TRY, ROW_CHARS, CODE_FIELDS } from '../src/ui/sessionReport.js';
import { VRMenu, MENU_PX, MENU_SIZE } from '../src/ui/vrMenu.js';
import { PauseMenu, REPORT_EVERY } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';

installFakeDom();
const DEG = Math.PI / 180;

// A session like the brief's example.
function exampleDiag() {
  const d = new Diagnostics();
  const n = (k, x) => d.count(k, x);
  n('toss.trigger', 9);
  n('toss.grip', 3);
  n('toss.blocked', 4);
  n('toss.unhit', 2);
  n('serve.hit', 10);
  n('contact.zone', 26);
  n('contact.early', 3);
  n('contact.late', 2);
  n('miss.noSwing', 1);
  n('miss.slow', 1);
  n('miss.early', 2);
  n('miss.late', 5);
  n('automove.carries', 38);
  n('automove.arrived', 36);
  n('automove.brakes', 2);
  n('track.regains', 3);
  for (const ms of [60, 90, 120, 95, 85]) d.sample('miss.lateMs', ms);
  for (const m of [1.2, 1.4, 1.6]) d.sample('automove.metres', m);
  d.sample('racket.angle', 24);
  d.sample('racket.rayDeg', 38);
  d.set('toss.blockedWhy', 'grip held');
  d.set('pad.left.profile', 'meta-quest-touch-plus');
  d.set('pad.right.profile', 'meta-quest-touch-plus');
  d.set('pad.left.rest', 0.02);
  d.set('pad.right.rest', 0);
  d.set('frame.hz', 71.9);
  d.set('frame.late', 1.2);
  d.set('body.eye', 1.62);
  d.set('err.count', 0);
  d.set('session.minutes', 12.3);
  d.set('points.won', 14);
  d.set('points.lost', 9);
  return d;
}

test('the rows: short, the numbers a person can read out, and a plain "What to try"', () => {
  const r = buildReport(exampleDiag().snapshot());
  assert.equal(r.rows.length, 8);
  assert.equal(r.rows[0], 'SERVE  12 tosses (trigger 9, grip 3) · hit 10 · unhit 2 · blocked 4 (grip held)');
  assert.equal(r.rows[1], 'RETURNS  hit 31 of 40 · missed: no swing 1, slow 1, early 2, late 5 (90 ms), far 0');
  assert.equal(r.rows[2], 'AUTO-MOVE  38 carries · arrived 95 % · 1.4 m · brakes 2 · stick 0');
  assert.equal(r.rows[3], 'PADS  L touch-plus · R touch-plus · rest .02/.00 · lost 3');
  assert.equal(r.rows[4], 'FRAMES  72 Hz · late 1 % · EYES 1.62 m');
  assert.equal(r.rows[5], 'RACKET  24° up when ready · grip/ray 38°');
  assert.equal(r.rows[6], 'ERRORS  none');
  assert.equal(r.rows[7], 'COACH  off, or not needed yet', 'round 6: the coach, when it never worked');
  assert.equal(r.tryLine, `Try: ${TRY.late}`, 'mostly late: swing earlier');
  assert.match(r.status, /^Code [0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2} · 12 min · points 14–9$/);
  for (const row of r.rows) assert.ok(row.length <= ROW_CHARS, row);
  // nothing yet: every row still reads, the advice says to play first
  const empty = buildReport(new Diagnostics().snapshot());
  assert.equal(empty.rows.length, 8);
  assert.equal(empty.tryLine, `Try: ${TRY.noData}`);
  // huge numbers and a long error stay inside their rows
  const d = exampleDiag();
  for (const k of ['toss.trigger', 'toss.grip', 'toss.racketHand', 'miss.late', 'miss.noSwing', 'miss.backward', 'contact.zone', 'automove.carries', 'track.regains']) d.count(k, 12345);
  d.set('err.count', 31);
  d.set('err.last', 'TypeError: Cannot read properties of undefined (reading x) at foo');
  d.set('pad.hands', 2);
  const big = buildReport(d.snapshot());
  for (const row of big.rows) assert.ok(row.length <= ROW_CHARS, `${row.length}: ${row}`);
  assert.match(big.rows[6], /^ERRORS {2}31 · TypeError/);
  // the coach's row (round 6): what it moved, in one line
  const c = exampleDiag();
  c.set('coach.shiftMs', 60);
  c.set('coach.zone', 1.2);
  c.set('coach.pace', 0.9);
  assert.equal(buildReport(c.snapshot()).rows[7], 'COACH  60 ms late · zone 1.2× · pace 0.9×');
  c.set('coach.shiftMs', -125);
  c.set('coach.zone', 1.35);
  c.set('coach.pace', 0.8);
  assert.equal(buildReport(c.snapshot()).rows[7], 'COACH  125 ms early · zone 1.35× · pace 0.8×');
  assert.equal(big.tryLine, `Try: ${TRY.errors}`);
});

test('"What to try" follows the dominant failure', () => {
  const base = reportNumbers(exampleDiag().snapshot());
  const w = (over) => whatToTry({ ...base, ...over, misses: { ...base.misses, ...(over.misses || {}) } });
  assert.equal(w({}), TRY.late);
  assert.equal(w({ mainMiss: 'early' }), TRY.early);
  assert.equal(w({ mainMiss: 'noSwing' }), TRY.noSwing);
  assert.equal(w({ blocked: 12, serveHit: 2 }), TRY.blocked);
  assert.equal(w({ unhit: 9, serveHit: 2, blocked: 0 }), TRY.unhit);
  assert.equal(w({ late: 25 }), TRY.frames);
  assert.equal(w({ late: 3 }), TRY.frames, 'a steady stutter is the frame rate\'s, not "looking good"');
  assert.equal(w({ late: 2.9, missed: 1 }), TRY.good);
  assert.equal(w({ missed: 1 }), TRY.good, 'hardly any misses: all good');
  assert.equal(w({ missed: 1, stickCancel: 20 }), TRY.stick);
  assert.equal(w({ missed: 1, regains: 40 }), TRY.tracking);
  assert.equal(w({ errors: 1 }), TRY.errors);
  for (const t of Object.values(TRY)) assert.ok(`Try: ${t}`.length <= 45, `one menu line: ${t}`);
});

test('the report code: 10 characters, 50 bits, round-trips through the decoder', () => {
  assert.equal(CODE_FIELDS.reduce((a, f) => a + f[1], 0), 50);
  const dg = exampleDiag();
  dg.set('gfx.tier', 'B>P');
  dg.set('gfx.limit', 'draws');
  dg.set('gfx.light', 4);
  dg.set('gfx.scale', 0.8);
  const n = reportNumbers(dg.snapshot());
  const code = formatCode(encodeReport(n));
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{2}$/);
  const d = decodeReportCode(code);
  assert.deepEqual(
    { ...d.fields },
    { version: 2, serveHit: 13, tosses: 4, returnHit: 12, returns: 6, mainMiss: 5, timing: 1, arrived: 7, carries: 2, hz: 1, late: 2, errors: 0, lost: 2, won: 9, tier: 3, limit: 5, light: 4, view: 2 },
  );
  assert.equal(d.text['main miss'], 'late');
  assert.equal(d.text['frame rate'], '60-76 Hz');
  assert.deepEqual([d.text['tier at the end'], d.text['what limited it'], d.text['smallest view']], ['Performance', 'draw-limited', '80 %']);
  // (perf pass 8) a code of before: eight characters, version 1
  const old = decodeReportCode('ESKA-Z519');
  assert.ok(old.fields.version === 1 && old.fields.serveHit === 13 && old.fields.won === 9 && !('tier' in old.fields) && !('tier at the end' in old.text));
  // typed by a person: lower case, no dash, O for 0, I or L for 1
  assert.deepEqual(decodeReportCode(code.toLowerCase().replaceAll('-', '')).fields, d.fields);
  assert.equal(decodeReportCode('report?'), null);
  assert.equal(decodeReportCode('ABC'), null);
  assert.equal(decodeReportCode('U000-0000'), null, 'U is not in the alphabet');
  // every field at its maximum survives
  const max = formatCode(2 ** 50 - 1);
  assert.equal(max, 'ZZZZ-ZZZZ-ZZ');
  assert.equal(decodeReportCode(max).fields.won, 15);
});

// ----------------------------------------------------------- the page --

function reportMenu(diag, { over = false } = {}) {
  let t = 100;
  let calls = 0;
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const pause = new PauseMenu(menu, {
    settings: { ...DEFAULT_SETTINGS },
    matchOver: () => over,
    nextOpponent: () => ({ value: 'club', label: 'Club · Adeyemi' }),
    report: () => {
      calls++;
      return buildReport(diag.snapshot());
    },
    now: () => t,
  });
  return { menu, pause, calls: () => calls, advance: (s) => (t += s) };
}
const ids = (menu) => menu.items.map((it) => it.id);

test('Your session (round 8): Help › Your session reads as a summary, its Details hold the diagnostic rows and the code, every line legible', () => {
  for (const heavy of [false, true]) {
    const diag = exampleDiag();
    if (heavy) {
      for (const k of ['toss.trigger', 'toss.grip', 'toss.racketHand', 'miss.late', 'miss.backward', 'contact.zone', 'automove.carries', 'track.regains']) diag.count(k, 12345);
      diag.set('coach.shiftMs', -150);
      diag.set('coach.zone', 1.35);
      diag.set('coach.pace', 0.8);
      diag.set('err.count', 7);
      diag.set('err.last', 'RangeError: Maximum call stack size exceeded in somethingLong');
      diag.set('pad.hands', 2);
      diag.set('body.floorFix', 0.45);
    }
    const { menu, pause } = reportMenu(diag);
    pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
    assert.equal(pause.handle('page:help').type, 'page');
    assert.deepEqual(ids(menu), ['warmup', 'coach', 'resetCoach', 'page:report', 'newPlayer', 'back']); // (Toss assist: only on Simulation)
    pause.handle('page:report');
    assert.equal(menu.title, 'Your session');
    // the player's page: words and numbers, no diagnostics, no code
    const stats = menu.items.filter((it) => it.kind === 'stat');
    assert.ok(stats.length >= 3, `${stats.length} numbers`);
    assert.ok(stats.some((it) => it.label === 'Points won'));
    assert.ok(stats.some((it) => it.label === 'Frame rate' && /^(Smooth|Some stutter|Stutters a lot)$/.test(it.value)));
    for (const it of menu.items) assert.doesNotMatch(String(it.label), /PADS|FRAMES|RACKET|touch-v|MSAA|grip\/ray/, it.label);
    assert.doesNotMatch(menu.status, /Code/);
    assert.deepEqual(ids(menu).slice(-2), ['page:details', 'back']);
    let last = menu.rects[menu.rects.length - 1];
    assert.ok(last.y + last.h <= MENU_PX - 92, 'nothing under the footer');
    // Details: every diagnostic row, over as many pages as they need, the code in the title block
    pause.handle('page:details');
    assert.match(menu.status, /^Code [0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2}$/);
    const seen = [];
    for (let page = 0; page < 6; page++) {
      for (let i = 0; i < menu.items.length; i++) {
        const it = menu.items[i];
        if (it.kind === 'text') seen.push(it.label);
        else assert.ok(menu.rects[i].h >= 92, `${it.id}: ${menu.rects[i].h} px`);
      }
      last = menu.rects[menu.rects.length - 1];
      assert.ok(last.y + last.h <= MENU_PX - 92, `nothing under the footer (${heavy ? 'heavy' : 'example'}, page ${page + 1})`);
      if (!menu.items.some((it) => it.id === 'details:more')) break;
      pause.handle('details:more');
    }
    const r = buildReport(diag.snapshot());
    for (const row of r.rows) assert.ok(seen.includes(row), `in the Details: ${row}`);
    // legibility: the text rows' caps at the menu's distance (42 px on 1024 px over 0.9 m, 1.23 m away)
    const capDeg = (2 * Math.atan((42 * 0.71 * MENU_SIZE) / MENU_PX / 2 / Math.hypot(1.2, 0.28))) / DEG;
    assert.ok(capDeg >= 1.2, `${capDeg.toFixed(2)} deg`);
    // back to where it came from: the Details' pages, then the summary, then Help
    while (pause.page === 'details') pause.back();
    assert.equal(pause.page, 'report');
    pause.back();
    assert.equal(pause.page, 'help');
  }
  // at match point the first page keeps the Match page and Help (where Your session is)
  const { menu, pause } = reportMenu(exampleDiag(), { over: true });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  assert.deepEqual(ids(menu), ['playAgain', 'nextOpponent', 'page:style', 'page:game', 'page:settings', 'page:help', 'exit']);
});

test('the summary in words: points, serves in, the longest rally, the fastest serve, balls returned, clean hits, the frame rate', () => {
  const diag = exampleDiag();
  diag.count('hit.clean', 24);
  diag.set('serve.count', 14);
  diag.set('serve.in', 12);
  diag.set('serve.fastest', 96.4);
  diag.set('rally.longest', 6);
  diag.set('frame.late', 0.5);
  const r = buildReport(diag.snapshot());
  const get = (k) => (r.summary.find((x) => x[0] === k) || [])[1];
  assert.equal(get('Serves in'), '12 of 14');
  assert.equal(get('Fastest serve'), '96 km/h');
  assert.equal(get('Longest rally'), '6 shots');
  assert.equal(get('Balls returned'), '31 of 40');
  assert.equal(get('Clean hits'), '24 of 31');
  assert.equal(get('Frame rate'), 'Smooth');
  diag.set('frame.late', 5);
  assert.deepEqual(buildReport(diag.snapshot()).summary.find((x) => x[0] === 'Frame rate'), ['Frame rate', 'Some stutter', 'warn']);
  diag.set('frame.late', 25);
  const bad = buildReport(diag.snapshot());
  assert.equal(bad.summary.find((x) => x[0] === 'Frame rate')[1], 'Stutters a lot');
  assert.equal(bad.tryLine, `Try: ${TRY.frames}`);
  assert.match(TRY.frames, /Settings › Graphics/, 'the Graphics row is on the Settings page');
  // the diagnostics and the code are unchanged (docs/dev/reports/session-report.md, tools/decode-report.mjs)
  assert.ok(decodeReportCode(r.code));
  assert.equal(r.rows.length, 8);
});

test('the report page costs nothing while closed and repaints at most twice a second while open, only when it changed', () => {
  const diag = exampleDiag();
  const { menu, pause, calls, advance } = reportMenu(diag);
  // closed: ticks never build it
  for (let i = 0; i < 100; i++) {
    advance(0.1);
    pause.tick();
  }
  assert.equal(calls(), 0);
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  pause.go('report');
  assert.equal(calls(), 1, 'built on open');
  const uploads = menu.fullUploads;
  // a second of frames (72 ticks): at most two looks at the numbers, no repaint while nothing changed
  for (let i = 0; i < 72; i++) {
    advance(1 / 72);
    pause.tick();
  }
  assert.ok(calls() - 1 <= Math.ceil(1 / REPORT_EVERY), `${calls() - 1} rebuild checks in a second`);
  assert.equal(menu.fullUploads, uploads, 'unchanged: nothing painted');
  const builds = pause.reportBuilds;
  // a number changes: repainted at the next half second, once
  diag.count('serve.hit');
  for (let i = 0; i < 72; i++) {
    advance(1 / 72);
    pause.tick();
  }
  assert.equal(pause.reportBuilds, builds + 1, 'one rebuild');
  assert.ok(menu.fullUploads > uploads);
  pause.go('details'); // (the rows are the Details now: the same refresh rule)
  assert.ok(menu.items.some((it) => /hit 11/.test(it.label)));
  // closed again: nothing
  pause.close();
  const c = calls();
  for (let i = 0; i < 100; i++) {
    advance(0.1);
    pause.tick();
  }
  assert.equal(calls(), c);
});

test('the first page shows a note (a controller gone) or the last error in its status, else the session', () => {
  let err = '';
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const pause = new PauseMenu(menu, { settings: { ...DEFAULT_SETTINGS }, sessionLine: () => 'Best rally 7', errorLine: () => err });
  pause.open({ position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  assert.equal(menu.status, 'Best rally 7');
  err = 'Something went wrong · Match › Restart match'; // (round 8: frameGuard.js ERROR_LINE, words only)
  pause.refresh();
  assert.equal(menu.status, err);
  pause.setNote('Your right controller is missing', 'danger');
  assert.equal(menu.status, 'Your right controller is missing', 'a note for you comes first');
});
