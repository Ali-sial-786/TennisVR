// The tournament's playing styles stay inside their level (round 7,
// docs/dev/reports/tournament.md "Styles"): each style plays the level's own
// profile, AI vs AI headless (test/helpers/headlessMatch.js, the reference
// wiring), and its share of the points must stay within 50 ± 5 %.
//
//   node tools/style-stats.mjs [--points 150] [--seeds 6] [--levels rookie,club,pro,legend]
//                              [--styles bigServer,counter,netRusher,pusher] [--surface hard]
//
// Each seed plays one block of points with the style on the far side and the
// level's profile on the near side, the next seed the other way round (the
// sides' small asymmetries cancel). Prints a table and the JSON.
import { HeadlessMatch } from '../test/helpers/headlessMatch.js';
import { NEAR, FAR } from '../src/core/constants.js';
import { styleFn } from '../src/game/tournament.js';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const POINTS = Number(arg('points', 150));
const SEEDS = Number(arg('seeds', 6));
const LEVELS = arg('levels', 'rookie,club,pro,legend').split(',');
const STYLES = arg('styles', 'bigServer,counter,netRusher,pusher').split(',');
const SURFACE = arg('surface', 'hard');

export function styleShare(level, style, { points = POINTS, seeds = SEEDS, surface = SURFACE, seed0 = 1 } = {}) {
  let won = 0;
  let played = 0;
  for (let s = 0; s < seeds; s++) {
    const seed = seed0 + s;
    const styledFar = s % 2 === 0;
    const m = new HeadlessMatch({ near: { skill: level }, far: { skill: level }, surface, seed, firstServer: s % 4 < 2 ? NEAR : FAR });
    (styledFar ? m.players.far : m.players.near).setStyle(styleFn(style));
    const st = m.play(points);
    won += styledFar ? st.pointsWon.far : st.pointsWon.near;
    played += st.points;
  }
  return { level, style, won, played, pct: (100 * won) / Math.max(1, played) };
}

if (import.meta.url === `file://${process.argv[1]}` && !process.argv.includes('--playability') && !process.argv.includes('--table') && !process.argv.includes('--ladder')) {
  const rows = [];
  const t0 = Date.now();
  for (const level of LEVELS) {
    for (const style of STYLES) {
      const r = styleShare(level, style);
      rows.push(r);
      console.log(`${level.padEnd(7)} ${style.padEnd(10)} ${r.won}/${r.played}  ${r.pct.toFixed(1)} %  ${Math.abs(r.pct - 50) <= 5 ? 'in band' : 'OUT OF BAND'}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    }
  }
  console.log(JSON.stringify(rows));
}

// ---------------------------------------------------------------------------
// Round 9: playability (docs/dev/reports/playability.md). A brand-new
// player's first session on the default settings (Easy, the coach, the
// blink, the lesson, a tiebreak against the Beginner, then the ball
// machine's slow forehands), for every player of the population
// (test/helpers/population.js POPULATION), headless:
//
//   node tools/style-stats.mjs --playability [--seeds 3] [--seed0 1] [--only "novice,cue follower"]
//                              [--shard 0/2] [--out rows.jsonl] [--nopresenter]
//
// One JSON row per player and seed (--out appends them), a line each on
// stdout; tools/playability-table.mjs (below: --table rows.jsonl) folds them
// into the report's table.
export async function playability({ seeds = 3, seed0 = 1, only = '', shard = '0/1', out = '', presenter = true, extra = {} } = {}) {
  const { installFakeDom, fakeCanvas } = await import('../test/helpers/fakeDom.js');
  installFakeDom();
  const { TennisGame } = await import('../src/game/game.js');
  const { HumanShell } = await import('../src/game/humanShell.js');
  const { Warmup } = await import('../src/ui/tutorial.js');
  const { Presenter } = await import('../src/game/presenter.js');
  const { playSession, POPULATION } = await import('../test/helpers/population.js');
  const fs = await import('node:fs');
  const rt = { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas };
  const names = only ? only.split(',').map((s) => s.trim()) : [];
  const [si, sn] = shard.split('/').map(Number);
  const list = POPULATION.filter((p) => !names.length || names.some((n) => p.name.startsWith(n))).filter((_, i) => i % sn === si);
  const rows = [];
  for (const spec of list) {
    for (let s = seed0; s < seed0 + seeds; s++) {
      const r = playSession(spec, rt, { seed: s, presenter, ...extra });
      rows.push(r);
      if (out) fs.appendFileSync(out, JSON.stringify(r) + '\n');
      const m = r.match;
      console.log(`${spec.name.padEnd(32)} seed ${s}  serve ${m.legal}/${m.serveSwings}  contact ${m.contacts}/${m.swings}  won ${m.won}/${m.points} ${m.result} ${m.minutes.toFixed(1)} min  drill ${r.drill ? `${r.drill.contacts}/${r.drill.swings}` : '-'}`);
    }
  }
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--playability')) {
  await playability({ seeds: Number(arg('seeds', 3)), seed0: Number(arg('seed0', 1)), only: arg('only', ''), shard: arg('shard', '0/1'), out: arg('out', ''), presenter: !process.argv.includes('--nopresenter') });
}

// ---------------------------------------------------------------------------
// Closing pass: the ladder (docs/dev/reports/playability.md "Closing pass:
// the ladder"). Points won by a player of the population against each
// opponent on each Play style, no lesson, the coach on, defaults otherwise:
//
//   node tools/style-stats.mjs --ladder [--seeds 3] [--seed0 1] [--points 50]
//        [--only "novice,club player"] [--cells easy:rookie,easy:club,...,full:rookie]
//        [--out rows.jsonl] [--presenter] [--autoMove autoBlink] [--stayed]
//
// One JSON row per player, cell and seed (--out appends them); a summary line
// per player and cell (pooled over the seeds): points won, contact, serves in,
// return contact, how the points ended (ladderSummary).
export const LADDER_CELLS = Object.freeze(['easy:rookie', 'easy:club', 'easy:pro', 'easy:legend', 'full:rookie', 'light:rookie', 'off:rookie']);
// stayed: the player has beaten this opponent on Easy, was told "You're ready
// for more" and plays it again (the coach's edge may rise: coach.js edgeEarned).
export const stayedPrepare = (difficulty) => (g) => {
  const L = ['rookie', 'club', 'pro', 'legend'].indexOf(difficulty);
  g.coach.beaten.easy = Math.max(g.coach.beaten.easy, L);
  g.coach._upFor = difficulty;
  g.coach._upAt = -1;
};
export async function ladder({ seeds = 3, seed0 = 1, points = 50, only = 'novice,club player', cells = LADDER_CELLS.join(','), out = '', presenter = false, autoMove = '', stayed = false, log = true } = {}) {
  const { installFakeDom, fakeCanvas } = await import('../test/helpers/fakeDom.js');
  installFakeDom();
  const { TennisGame } = await import('../src/game/game.js');
  const { HumanShell } = await import('../src/game/humanShell.js');
  const { Warmup } = await import('../src/ui/tutorial.js');
  const { Presenter } = await import('../src/game/presenter.js');
  const { playSession, POPULATION } = await import('../test/helpers/population.js');
  const fs = await import('node:fs');
  const rt = { TennisGame, HumanShell, Warmup, Presenter, fakeCanvas };
  const names = only.split(',').map((s) => s.trim()).filter(Boolean);
  const list = names.map((n) => POPULATION.find((p) => p.name === n) || POPULATION.find((p) => p.name.startsWith(n))).filter(Boolean);
  const rows = [];
  for (const spec of list) {
    for (const cell of cells.split(',')) {
      const [assist, difficulty] = cell.split(':');
      const rs = [];
      for (let s = seed0; s < seed0 + seeds; s++) {
        const r = playSession(spec, rt, { seed: s, lesson: false, drillBalls: 0, format: 'three', points, presenter, difficulty, assist, ...(autoMove ? { autoMove } : {}), ...(stayed ? { prepare: stayedPrepare(difficulty) } : {}) });
        r.cell = stayed ? `${cell} stayed` : cell;
        rs.push(r);
        rows.push(r);
        if (out) fs.appendFileSync(out, JSON.stringify(r) + '\n');
      }
      if (log) console.log(ladderSummary(rs).line);
    }
  }
  return rows;
}

// One player's rows in one cell, pooled: {won, points, pct, contact, serveIn, retContact, ends, line}.
export function ladderSummary(rs) {
  const sum = (f) => rs.reduce((s, r) => s + (f(r) || 0), 0);
  const M = (r) => r.match;
  const won = sum((r) => M(r).won);
  const pts = sum((r) => M(r).points);
  const sw = sum((r) => M(r).swings);
  const ct = sum((r) => M(r).contacts);
  const cin = sum((r) => M(r).contactsIn);
  const ssw = sum((r) => M(r).serveSwings);
  const legal = sum((r) => M(r).legal);
  const rets = sum((r) => M(r).rets);
  const retH = sum((r) => M(r).retHits);
  const oor = sum((r) => M(r).outOfReach);
  const opp = sum((r) => M(r).oppHits);
  const arr = sum((r) => r.auto && r.auto.arrived);
  const late = sum((r) => r.auto && r.auto.late);
  const ends = {};
  for (const r of rs) for (const [k, v] of Object.entries(M(r).ends || {})) ends[k] = (ends[k] || 0) + v;
  const pc = (a, b) => (b ? Math.round((100 * a) / b) : NaN);
  const top = Object.entries(ends).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  const r0 = rs[0];
  const line = `${r0.name.padEnd(26)} ${String(r0.cell).padEnd(13)} won ${pc(won, pts)} % (${won}/${pts})  contact ${pc(ct, sw)} % (${ct}/${sw}) in ${pc(cin, ct)} %  serve ${pc(legal, ssw)} % (${legal}/${ssw})  return ${pc(retH, rets)} % (${retH}/${rets})  out of reach ${oor}  opp shots ${opp}  auto ${arr}/${arr + late}  | ${top}`;
  return { won, points: pts, pct: won / Math.max(1, pts), contact: ct / Math.max(1, sw), landedIn: cin / Math.max(1, ct), serveIn: legal / Math.max(1, ssw), retContact: retH / Math.max(1, rets), ends, line };
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--ladder')) {
  await ladder({ seeds: Number(arg('seeds', 3)), seed0: Number(arg('seed0', 1)), points: Number(arg('points', 50)), only: arg('only', 'novice,club player'), cells: arg('cells', LADDER_CELLS.join(',')), out: arg('out', ''), presenter: process.argv.includes('--presenter'), autoMove: arg('autoMove', ''), stayed: process.argv.includes('--stayed') });
}

// The report's table from playability rows (several seeds a player): the
// first session (lesson + first match) per player, the targets each misses.
//   node tools/style-stats.mjs --table rows.jsonl [rows2.jsonl ...]
export const PLAY_TARGETS = Object.freeze({ serve: 0.85, contact: 0.8, landedIn: 0.65, won: 0.35, floor: 0.5, minutes: [3, 8], skilledLost: 0.15, drill: 0.75 });
export function playabilityTable(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.name)) by.set(r.name, []);
    by.get(r.name).push(r);
  }
  const T = PLAY_TARGETS;
  const pc = (a, b) => (b ? `${Math.round((100 * a) / b)}` : '–');
  const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
  const out = [];
  const cells = [];
  for (const [name, rs] of by) {
    const L = (r) => (r.lesson && r.lesson.row) || {};
    const M = (r) => r.match;
    const both = (f) => sum(rs, (r) => f(L(r))) + sum(rs, (r) => f(M(r)));
    const serveSw = both((x) => x.serveSwings);
    const legal = both((x) => x.legal);
    const sw = both((x) => x.swings);
    const ct = both((x) => x.contacts);
    const cin = both((x) => x.contactsIn);
    const rets = sum(rs, (r) => M(r).rets);
    const retH = sum(rs, (r) => M(r).retHits);
    const retIn = sum(rs, (r) => M(r).retIn);
    const ral = both((x) => x.rally);
    const ralH = both((x) => x.rallyHits);
    const pts = sum(rs, (r) => M(r).points);
    const won = sum(rs, (r) => M(r).won);
    const W = rs.filter((r) => M(r).result === 'W').length;
    const mins = rs.map((r) => M(r).minutes);
    const first = sum(rs, (r) => (r.lesson ? r.lesson.firstTime : 0));
    const practise = rs.filter((r) => r.lesson && r.lesson.practise).length;
    const dS = sum(rs, (r) => r.drill && r.drill.swings);
    const dC = sum(rs, (r) => r.drill && r.drill.contacts);
    const cm = rs.map((r) => r.coach.match || {});
    const avg = (f) => cm.reduce((s, c) => s + (f(c) || 0), 0) / cm.length;
    const coach = [];
    const sh = avg((c) => c.shiftMs);
    if (Math.abs(sh) >= 10) coach.push(`window ${sh > 0 ? '+' : ''}${Math.round(sh)} ms`);
    const wd = avg((c) => c.widen);
    if (wd > 1.005) coach.push(`zone ×${wd.toFixed(2)}`);
    const pa = avg((c) => c.pace);
    if (pa < 0.995) coach.push(`pace ×${pa.toFixed(2)}`);
    const sl = avg((c) => c.serveLevel);
    if (sl > 0.01) coach.push(`float slower (lvl ${sl.toFixed(1)})`);
    const tm = avg((c) => (c.toss ? Math.hypot(...c.toss) : 0));
    if (tm >= 0.05) coach.push(`toss moved ${Math.round(tm * 100)} cm`);
    const axis = rs[0].axis;
    const skilled = axis === 'skilled';
    const miss = [];
    const serveR = legal / Math.max(1, serveSw);
    const contR = ct / Math.max(1, sw);
    const inR = cin / Math.max(1, ct);
    const wonR = won / Math.max(1, pts);
    const minM = mins.reduce((a, b) => a + b, 0) / mins.length;
    if (serveSw && serveR < T.serve) miss.push('serve');
    if (sw && contR < T.contact) miss.push(contR < T.floor ? 'LOCKED OUT' : 'contact');
    if (ct && inR < T.landedIn) miss.push('in');
    if (!skilled && wonR < T.won) miss.push('won');
    if (skilled && 1 - wonR < T.skilledLost) miss.push('absurd');
    if (minM < T.minutes[0] || minM > T.minutes[1]) miss.push('length');
    if (dS && dC / dS < T.drill) miss.push('drill');
    cells.push({ name, axis, serveR, contR, inR, wonR, minM, miss, drill: dS ? dC / dS : NaN, n: rs.length });
    out.push(`| ${name} | ${pc(legal, serveSw)} (${legal}/${serveSw}) | ${pc(retH, rets)} / ${pc(retIn, retH)} | ${pc(ralH, ral)} | ${pc(ct, sw)} / ${pc(cin, ct)} | ${pc(won, pts)} (${won}/${pts}) | ${W}/${rs.length} | ${minM.toFixed(1)} (${Math.min(...mins).toFixed(1)}–${Math.max(...mins).toFixed(1)}) | ${first}/${2 * rs.length}${practise ? ` (practise ${practise})` : ''} | ${pc(dC, dS)} | ${coach.join(', ') || '–'} | ${miss.join(', ') || '✓'} |`);
  }
  const head = '| player | serve legal % (legal/swings) | return contact / in % | rally contact % | all contact / in % | points won % | matches won | minutes (min–max) | lesson steps first time | ball machine contact % | the coach changed | misses |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  return { md: `${head}\n${out.join('\n')}`, cells };
}

if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--table')) {
  const fs = await import('node:fs');
  const files = process.argv.slice(process.argv.indexOf('--table') + 1).filter((x) => !x.startsWith('--'));
  const rows = files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  const { md, cells } = playabilityTable(rows);
  console.log(md);
  const missed = cells.filter((c) => c.miss.length);
  console.log(`\n${cells.length} players, ${rows.length} sessions; ${missed.length} miss a target: ${missed.map((c) => `${c.name} [${c.miss.join(', ')}]`).join('; ')}`);
}
