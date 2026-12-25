// Round 8 integration: every menu path the player reads ("B / Y › Settings
// › Racket setup › Align to my hand", "Help › Your session › Details") is
// walked through the real pause menu (src/ui/pauseMenu.js on a VRMenu), in
// every Play style and in play, at match point, on the ball machine and in
// the lesson: a path must lead somewhere in at least one of them. The paths
// are taken from the string literals of the player-facing source (src/, the
// comments stripped) and the landing page's text; the coach's suggestions,
// built from templates, are driven through the Coach itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';

installFakeDom();
const { VRMenu } = await import('../src/ui/vrMenu.js');
const { PauseMenu } = await import('../src/ui/pauseMenu.js');
const { DEFAULT_SETTINGS, SETTING_OPTIONS } = await import('../src/ui/settings.js');
const { Tournament } = await import('../src/game/tournament.js');
const { tournamentMenu } = await import('../src/ui/tournamentMenu.js');
const { Coach, COACH } = await import('../src/game/coach.js');

const HEAD = { position: new THREE.Vector3(0, 1.7, 12), quaternion: new THREE.Quaternion() };
// (round 9 final) the root a player-facing path names is the button: "B / Y" (or "Menu (B / Y)");
// a bare "Menu" / "Pause" / "Paused" is not a root any more (the player has no button of that name;
// the menu's own title, "Paused", is not a path)
const ROOT = /^(?:B \/ Y|(?:Menu|Pause) \(B \/ Y\))$/i;
const norm = (s) => String(s).replace(/[*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

// A pause menu in one state: {assist, state: 'play' | 'over' | 'drill' | 'lesson'}
function menuIn(assist, state) {
  const menu = new VRMenu({ canvas: fakeCanvas(1024, 1024) });
  const settings = { ...DEFAULT_SETTINGS, assist, mode: state === 'drill' ? 'drill' : 'match' };
  const tour = new Tournament(null);
  const tm = tournamentMenu(tour, { inMatch: () => false, live: () => false, fallback: () => ({ matchLength: 'one', surface: 'hard', time: 'day' }) });
  const pause = new PauseMenu(menu, {
    settings,
    warmupActive: () => state === 'lesson',
    matchOver: () => state === 'over',
    nextOpponent: () => ({ value: 'club', label: 'Club · Adeyemi' }),
    report: () => ({ rows: ['SERVE  1'], tryLine: 'Try: x', status: '', summary: [['Points won', '1–0']], headline: '', code: 'AAAA-AAAA' }),
    tour: { row: () => tm.row(), inMatch: () => tm.inMatch(), value: (k) => tm.value(k), page: (n) => tm.page(n), overItems: () => tm.overItems(), overMatch: () => false, confirm: (id) => tm.confirm(id) },
  });
  pause.open(HEAD);
  return { menu, pause };
}
const STATES = [];
for (const assist of ['easy', 'full', 'light', 'off']) for (const state of ['play', 'over', 'drill', 'lesson']) STATES.push([assist, state]);

// The words of a row's possible values (a choice's labels, "Club" of "Club · Adeyemi").
function valuesOf(item) {
  const out = [];
  if (item.value) out.push(item.value, String(item.value).split(' · ')[0]);
  const spec = SETTING_OPTIONS[item.id === 'nextOpponent' ? 'difficulty' : item.id]; // (Next opponent: one level up, whichever)
  if (spec && spec.choices) for (const c of spec.choices) out.push(c.label, c.label.split(' · ')[0]);
  return out.map(norm);
}
// Does `seg` name row `it` ("Graphics", "Graphics: Performance", "Easy" for "Easy · start here")?
function names(it, seg) {
  const label = norm(it.label);
  const s = norm(seg);
  if (s === label || s === label.split(' · ')[0]) return true;
  const c = s.indexOf(':');
  if (c > 0 && norm(s.slice(0, c)) === label) return valuesOf(it).includes(norm(s.slice(c + 1)));
  return false;
}
const rows = (menu) => menu.items.filter((it) => it.kind !== 'text' && it.kind !== 'stat');

// Walk segments (the first page's row first) in one menu state. Returns '' or why not.
function walk(segs, assist, state) {
  const { menu, pause } = menuIn(assist, state);
  for (let i = 0; i < segs.length; i++) {
    const last = i === segs.length - 1;
    // the last segment may run on into the sentence ("Details has it."): its longest leading words that name a row
    const words = segs[i].replace(/[.;,]+$/, '').split(/\s+/);
    let it = null;
    for (let n = words.length; n > 0 && !it; n--) {
      if (!last && n < words.length) break;
      const seg = words.slice(0, n).join(' ');
      it = rows(menu).find((r) => names(r, seg)) || null;
    }
    if (!it) {
      // a value of the row before ("Opponent › Club", "Next opponent › Club")
      const prev = segs[i - 1] !== undefined ? walk.prev : null;
      if (last && prev && valuesOf(prev).some((v) => norm(segs[i]).startsWith(v) && v)) return '';
      return `"${segs[i]}" is not on ${menu.title || pause.page} (${rows(menu).map((r) => r.label).join(' · ')})`;
    }
    walk.prev = it;
    if (last) return '';
    if (String(it.id).startsWith('page:') || it.id === 'align' || it.id === 'measure') pause.handle(it.id);
    else if (i < segs.length - 2) return `"${it.label}" is not a page (then ${segs.slice(i + 1).join(' › ')})`;
  }
  return '';
}

// A path ("B / Y › Settings › Racket setup") taken from a sentence: the
// first segment's tail is a root ("B / Y", "Menu") or a first-page row.
function resolve(text) {
  const segs = text.split('›').map((s) => s.trim());
  const head = segs[0].split(/\s+/);
  const why = [];
  for (const [assist, state] of STATES) {
    for (let n = Math.min(head.length, 4); n > 0; n--) {
      const tail = head.slice(-n).join(' ').replace(/^[(:]+/, '');
      const rest = ROOT.test(tail) ? segs.slice(1) : [tail, ...segs.slice(1)];
      if (!rest.length) continue;
      const r = walk(rest, assist, state);
      if (!r) return '';
      if (n === 1) why.push(`${assist}/${state}: ${r}`);
    }
  }
  return why[0] || 'no root';
}

// String literals of a source file, comments stripped; a template's ${…} as \u0000.
function literals(src) {
  src = src.replace(/^\s*\/\/.*$/gm, '').replace(/(^|[^:'"`\\])\/\/ .*$/gm, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) out.push((m[1] ?? m[2] ?? m[3].replace(/\$\{[^}]*\}/g, '\u0000')).replace(/\\'/g, "'"));
  return out;
}
// The "… › …" paths in a text ("A / X: another round · Menu › Match › Pattern": the part with ›).
function pathsIn(text) {
  const out = [];
  for (const part of String(text).split(/\s+·\s+|\n|;\s+/)) if (part.includes('›')) out.push(part.trim());
  return out;
}
function srcFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...srcFiles(p));
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

test('every menu path in what the player reads leads somewhere in the real menu', () => {
  const SRC = new URL('../src/', import.meta.url).pathname;
  const found = [];
  for (const f of srcFiles(SRC)) {
    for (const lit of literals(fs.readFileSync(f, 'utf8'))) {
      for (let p of pathsIn(lit)) {
        // a template's value before the path is sentence ("Your eyes are ${cm} cm … To measure again: B / Y › …"); in it, dynamic
        const k = p.indexOf('›');
        if (p.lastIndexOf('\u0000', k) >= 0) p = p.slice(p.lastIndexOf('\u0000', k) + 1);
        if (!p.includes('\u0000')) found.push([path.relative(SRC, f), p]);
      }
    }
  }
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
  for (const line of html.split('\n')) for (const p of pathsIn(line)) found.push(['index.html', p]);
  assert.ok(found.length >= 15, `${found.length} paths found`);
  const bad = [];
  for (const [where, p] of found) {
    const r = resolve(p);
    if (r) bad.push(`${where}: "${p}": ${r}`);
  }
  assert.deepEqual(bad, []);
  // (the ones that sent players to retired pages before round 8 integration)
  const all = found.map((x) => x[1]).join('\n');
  assert.match(all, /B \/ Y › Settings › Racket setup › Align to my hand/);
  assert.match(all, /B \/ Y › Settings › Controls › Movement & comfort › Measure me/);
  assert.match(all, /B \/ Y › Settings › Controls › Movement & comfort › Move toward/); // (round 9: paths name the button)
});

test('the coach\'s suggestions name real rows (B / Y › Match › Opponent › Club, B / Y › Play style › Easy)', async () => {
  const keys = [];
  for (const difficulty of ['rookie', 'club', 'pro']) {
    for (const matchOver of [false, true]) {
      const c = new Coach();
      c._nPt = COACH.points;
      c._pw.fill(1);
      c._pb.fill(1);
      c._ph.fill(1);
      const s = c.afterGame({ style: 'easy', difficulty, matchOver });
      assert.ok(s && s.key.includes('›'), JSON.stringify(s));
      keys.push(s.key);
    }
  }
  const c = new Coach();
  c._nPt = COACH.points;
  c._pb.fill(1); // (every point lost, no ball returned)
  const down = c.afterGame({ style: 'full', difficulty: 'rookie', matchOver: false });
  assert.ok(down && down.key.includes('›'), JSON.stringify(down));
  keys.push(down.key);
  for (const k of keys) {
    assert.equal(resolve(k), '', k);
    assert.match(k, /^B \/ Y › /, `${k}: the root is the button (round 9 final)`);
  }
  // (round 9 final) the edge's notice names a real path (game.js EDGE_NOTICE)
  const { EDGE_NOTICE } = await import('../src/game/game.js');
  for (const p of pathsIn(EDGE_NOTICE.text)) assert.equal(resolve(p), '', p);
  assert.equal(resolve(EDGE_NOTICE.key.replace(/^.*?: /, '')), '');
});

test('(round 9 final) the owner\'s device checklist\'s menu paths lead somewhere in the real menu', () => {
  const md = fs.readFileSync(new URL('../docs/dev/DEVICE-TEST.md', import.meta.url), 'utf8').replace(/\s*\n\s*/g, ' ');
  const found = [...md.matchAll(/\*(B \/ Y ›[^*]+)\*/g)].map((m) => m[1].trim()).filter((p) => !p.includes('…'));
  assert.ok(found.length >= 3, found.join(' | '));
  assert.ok(found.some((p) => /Match › Mode: Ball machine/.test(p)), 'the ball machine check\'s real path');
  const bad = found.filter((p) => resolve(p)).map((p) => `${p}: ${resolve(p)}`);
  assert.deepEqual(bad, []);
});

test('the resolver itself: a retired page or a row on the wrong page does not resolve', () => {
  assert.notEqual(resolve('B / Y › Racket setup › Align to my hand'), '');
  assert.notEqual(resolve('B / Y › Controls & comfort › Body & movement › Measure me'), '');
  assert.notEqual(resolve('B / Y › Help & report › Your session'), '');
  assert.equal(resolve('Help › Your session › Details has it.'), '');
  assert.equal(resolve('Settings › Graphics: Performance.'), '');
  assert.equal(resolve('B / Y › Next opponent › Club'), '');
  assert.equal(resolve('B / Y › Auto-move'), '');
  // (round 9 final) "Menu" is not a button: a path rooted at it no longer resolves
  assert.notEqual(resolve('Menu › Match › Opponent › Club'), '');
  assert.notEqual(resolve('Paused › Match › Opponent'), '');
});
