// Whole-match statistics of AI vs AI on the headless runner: do the numbers
// look like tennis? Each pairing plays a fixed number of seeded points with
// the real ball simulator, referee and scoring (test/helpers/headlessMatch.js).
//
// Target bands and where they come from (research/animation.md section 6-7,
// research/physics.md section 5; club/rookie figures are coaching values):
//   - time between contacts in baseline rallies: AO 2017 1.2 s, slams
//     1.22-1.35 s, range 1.06-1.5 s -> 1.1-1.6 s at pro/legend level; club
//     players play slower (1.2-1.8 s), rookies slower still.
//   - rally length (shots that landed in; ace = 1, missed return = 1, double
//     fault = 0): "0-4 shot rallies ~70% of points", ATP mean ~4 -> mean 3-7
//     with >= 55% of points <= 4 shots at pro level; slightly looser at legend,
//     shorter (more errors) at club/rookie level.
//   - forehand pace/spin: tour 117-121 km/h at ~2700 rpm (top players 125-130,
//     3000 rpm), club 80-100 km/h at 1200-1800 rpm; "pro" here is strong
//     college/Challenger, a notch below tour averages.
//   - first serves 50-70% in (ATP ~60-65%), double faults < 12% of service
//     points at club level and < 6% at pro level, aces rare at rookie level,
//     5-15% of serves at legend level, server wins 55-75% of points at pro
//     level (ATP ~62-65%), the stronger player wins >= 75% of points in a
//     legend-vs-club mismatch.
//   - topspin rally net clearance 0.6-1.5 m (pro), 0.5-2 m (club); rally depth
//     2-4 m inside the baseline (pro), 5-8 m (club).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeadlessMatch, summarize, statsRow, STATS_HEADER, fraction } from './helpers/headlessMatch.js';
import { BODY } from '../src/character/strokeSpec.js';

// Seeds are fixed for reproducibility. A 220-point sample has a binomial
// spread of about +-3.3% on percentages like first serves in; across seeds
// 1-8 and 21 the legend pairing serves 62-69% (seed 14 is a 3-sigma tail at
// 76%), so a seed only matters for the borderline bands.
const PAIRINGS = [
  { key: 'rookie', near: 'rookie', far: 'rookie', surface: 'hard', points: 150, seed: 11 },
  { key: 'club', near: 'club', far: 'club', surface: 'hard', points: 200, seed: 12 },
  { key: 'pro', near: 'pro', far: 'pro', surface: 'hard', points: 220, seed: 13 },
  { key: 'legend', near: 'legend', far: 'legend', surface: 'hard', points: 220, seed: 4 },
  { key: 'mismatch', near: 'legend', far: 'club', surface: 'hard', points: 150, seed: 15 },
  { key: 'proClay', near: 'pro', far: 'pro', surface: 'clay', points: 110, seed: 16 },
  { key: 'proGrass', near: 'pro', far: 'pro', surface: 'grass', points: 110, seed: 17 },
];

const results = {};
const t0 = performance.now();
for (const p of PAIRINGS) {
  const m = new HeadlessMatch({ near: { skill: p.near }, far: { skill: p.far }, surface: p.surface, seed: p.seed });
  m.timing = true;
  const s0 = performance.now();
  m.play(p.points);
  results[p.key] = { stats: m.stats, sum: summarize(m.stats), ms: performance.now() - s0, label: `${p.near}-${p.far} ${p.surface}` };
}
const totalMs = performance.now() - t0;

// --- the table (read by the humans) ----------------------------------------------------
{
  const lines = [STATS_HEADER];
  for (const p of PAIRINGS) lines.push(statsRow(results[p.key].label, results[p.key].stats));
  lines.push('columns: rally = mean shots in (ace 1, double fault 0); <=4 = share of points with <= 4 shots; gap = s between');
  lines.push('  contacts in baseline rallies; FH/BH = mean km/h / topspin rpm; clr = net clearance m; depth = m inside the baseline;');
  lines.push('  1st/2nd = serves in; srv kmh = mean 1st/2nd serve speed; ace = % of serves; DF = % of service points; srvW = server');
  lines.push('  won; nErr / rErr = per-shot error rate of neutral / all rally shots; net/lng/wd = errors; win = winners; dist = m run');
  lines.push('  per player per point; vmax = top speed near/far; nearW = points won by the near player.');
  const per = PAIRINGS.map((p) => `${p.key} ${(results[p.key].ms / p.points).toFixed(1)} ms/pt`).join(', ');
  const all = Object.values(results);
  const frames = all.reduce((s, r) => s + r.stats.frames, 0);
  const frameMs = all.reduce((s, r) => s + r.stats.frameMs, 0);
  const plans = all.flatMap((r) => r.stats.planMs).sort((a, b) => a - b);
  lines.push(`timing: ${(totalMs / 1000).toFixed(1)} s total (${per}); update() mean ${((1000 * frameMs) / frames).toFixed(2)} us over ${frames} calls; planning frames p50 ${plans[plans.length >> 1].toFixed(2)} ms, p99 ${plans[Math.floor(plans.length * 0.99)].toFixed(2)} ms, max ${plans[plans.length - 1].toFixed(2)} ms`);
  const reasons = PAIRINGS.map((p) => `${p.key}: ${Object.entries(results[p.key].stats.reasons).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  lines.push('point endings: ' + reasons.join(' | '));
  console.log('\n' + lines.join('\n') + '\n');
}

const S = (k) => results[k].sum;
const ST = (k) => results[k].stats;
const inBand = (x, lo, hi, msg) => assert.ok(x >= lo && x <= hi, `${msg}: ${typeof x === 'number' ? x.toFixed(3) : x} not in [${lo}, ${hi}]`);

test('integrity: no hung points, no NaN, limits respected, every hit within reach of the hitter', () => {
  for (const p of PAIRINGS) {
    const st = ST(p.key);
    assert.equal(st.timeouts, 0, `${p.key} hung points`);
    assert.equal(st.nan, 0, `${p.key} NaN in a pose`);
    assert.equal(st.violations, 0, `${p.key} speed/acceleration/turn limit violations`);
    assert.equal(st.badTosses, 0, `${p.key} dropped tosses`);
    assert.ok(st.maxReach <= BODY.maxStretch + 1e-9, `${p.key} a hit ${st.maxReach} m from the racket`);
    assert.ok(st.maxHitOffset < 1e-9, `${p.key} a hit away from the real ball`);
  }
});

test('rhythm: time between contacts in baseline rallies', () => {
  inBand(S('pro').between, 1.1, 1.6, 'pro');
  inBand(S('legend').between, 1.1, 1.6, 'legend');
  inBand(S('club').between, 1.2, 1.9, 'club');
  inBand(S('rookie').between, 1.4, 2.3, 'rookie');
  assert.ok(S('proClay').between > S('proGrass').between, 'clay plays slower than grass');
});

test('rally length: mostly short points, as in real tennis', () => {
  inBand(S('pro').meanShotsIn, 3, 7, 'pro mean rally');
  assert.ok(S('pro').shortPoints >= 0.55, `pro points <= 4 shots ${S('pro').shortPoints}`);
  inBand(S('legend').meanShotsIn, 3, 7, 'legend mean rally');
  assert.ok(S('legend').shortPoints >= 0.5, `legend points <= 4 shots ${S('legend').shortPoints}`);
  inBand(S('club').meanShotsIn, 2.3, 6, 'club mean rally');
  inBand(S('rookie').meanShotsIn, 1.6, 5, 'rookie mean rally');
  // a long tail exists (rallies of 9+ shots happen)
  assert.ok(fraction(ST('pro').shotsIn, (x) => x >= 9) > 0.02, 'pro has some long rallies');
});

test('groundstrokes: pace and spin inside the real ranges for each level', () => {
  inBand(S('rookie').fhSpeed, 60, 85, 'rookie FH km/h');
  inBand(S('club').fhSpeed, 80, 100, 'club FH km/h');
  inBand(S('pro').fhSpeed, 100, 120, 'pro FH km/h');
  inBand(S('legend').fhSpeed, 110, 128, 'legend FH km/h');
  inBand(S('rookie').fhSpin, 700, 1400, 'rookie FH rpm');
  inBand(S('club').fhSpin, 1200, 1800, 'club FH rpm');
  inBand(S('pro').fhSpin, 1900, 2800, 'pro FH rpm');
  inBand(S('legend').fhSpin, 2400, 3300, 'legend FH rpm');
  for (const k of ['club', 'pro', 'legend']) {
    assert.ok(S(k).bhSpeed < S(k).fhSpeed, `${k} backhand slower than forehand`);
    inBand(S(k).netClear, 0.6, 1.8, `${k} net clearance`);
  }
  inBand(S('pro').depth, 2, 4.5, 'pro depth');
  inBand(S('legend').depth, 1.5, 4, 'legend depth');
  inBand(S('club').depth, 3, 6.5, 'club depth');
});

test('serving: first-serve %, double faults, aces, hold rate', () => {
  for (const k of ['rookie', 'club', 'pro', 'legend']) {
    inBand(S(k).firstPct, 0.5, 0.7, `${k} first serves in`);
    inBand(S(k).secondPct, 0.78, 0.98, `${k} second serves in`);
  }
  assert.ok(S('club').dfPct < 0.12, `club double faults ${S('club').dfPct}`);
  assert.ok(S('pro').dfPct < 0.06, `pro double faults ${S('pro').dfPct}`);
  assert.ok(S('rookie').acePct < 0.04, `rookie aces ${S('rookie').acePct}`);
  inBand(S('legend').acePct, 0.05, 0.15, 'legend aces per serve');
  inBand(S('pro').serverWon, 0.55, 0.75, 'pro server wins');
  inBand(S('legend').firstSpeed, 185, 215, 'legend first-serve km/h');
  inBand(S('club').firstSpeed, 128, 160, 'club first-serve km/h');
});

test('levels: the stronger player dominates a mismatch; errors fall with level', () => {
  assert.ok(S('mismatch').nearWon >= 0.75, `legend vs club: legend won ${S('mismatch').nearWon}`);
  assert.ok(S('rookie').rallyErr > S('club').rallyErr && S('club').rallyErr > S('legend').rallyErr, 'rally error rate falls with level');
  for (const k of ['pro', 'legend']) inBand(S(k).nearWon, 0.38, 0.62, `${k} even pairing is even`);
});

test('movement: players run realistic distances and never exceed their top speed', () => {
  inBand(S('pro').distance, 5, 25, 'pro m run per point');
  assert.ok(S('legend').maxSpeed.near > 4.5, 'legends really sprint sometimes');
});
