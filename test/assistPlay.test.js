// The Play style, measured: a SloppyHuman (test/helpers/sloppyHuman.js: a
// person who has never held a racket in VR, contact error 10 cm, timing
// 50 ms, face 15 deg, swings from a 3 m/s push to a 20 m/s swipe, a toss
// that is a trigger click or a clumsy lift, walking pace, 250 ms reaction)
// plays the Beginner through the real human pipeline on each level.
// The owner's first report was "unplayable, even on easy it's hard to hit a
// serve or return": Simulation (the game as it was) reproduces that, and
// Assisted has to fix it. Targets (docs/dev/reports/assist.md):
//   Assisted vs Beginner: contact on >= 85 % of reachable balls, >= 75 % of
//   contacts in, >= 85 % of your service points start with a serve in, a mean
//   rally of >= 4 shots, and you win a clear majority of the points; Light in
//   between; and what the Beginner sends you: 35-55 km/h at the bounce,
//   within ~1 m of your forehand, knee to chest high, >= ~1.6 s from its hit
//   to your contact, serves at 70-95 km/h into the middle of the box.
// Fixed seeds: every number is reproducible; the bands are wider than the
// measured values (printed) so that tuning does not break them unless it
// changes the behaviour. The full 300-point table: node tools/assist-stats.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playCell, summarizeCell, incomingSummary } from './helpers/assistStats.js';

const CELLS = {
  off: playCell({ assist: 'off', difficulty: 'rookie', points: 150, seed: 7 }),
  light: playCell({ assist: 'light', difficulty: 'rookie', points: 200, seed: 7 }),
  full: playCell({ assist: 'full', difficulty: 'rookie', points: 220, seed: 7 }),
};
const M = Object.fromEntries(Object.entries(CELLS).map(([k, S]) => [k, summarizeCell(S)]));
const pct = (x) => `${(100 * x).toFixed(0)}%`;
{
  const rows = Object.entries(M).map(([k, m]) => `${k.padEnd(6)} contact ${pct(m.contact).padStart(4)}  in ${pct(m.landedIn).padStart(4)}  serve in ${pct(m.serveIn).padStart(4)} (DF ${pct(m.df)})  rally ${m.rally.toFixed(2)}  won ${pct(m.won)}  (${m.points} points, ${m.swings} swings)`);
  const f = incomingSummary(CELLS.full);
  rows.push(`Beginner feeds (Assisted): bounce ${f.bounceKmh.map((x) => x.toFixed(0)).join('/')} km/h, height ${f.height.map((x) => x.toFixed(2)).join('/')} m, ${pct(f.within1m)} within 1 m of your forehand, to your contact p10 ${f.contactDelay[0].toFixed(2)} s, serves ${f.serveKmh.map((x) => x.toFixed(0)).join('/')} km/h ${f.serveToLine[0].toFixed(2)} m inside the lines (p10)`);
  console.log('\nPlay style, sloppy human vs Beginner:\n  ' + rows.join('\n  ') + '\n');
}

test('Simulation is the game the owner found unplayable: a beginner lands almost nothing and double-faults', () => {
  const m = M.off;
  assert.ok(m.landedIn <= 0.25, `contacts in ${pct(m.landedIn)}`);
  assert.ok(m.serveIn <= 0.25, `serve in ${pct(m.serveIn)}`);
  assert.ok(m.won <= 0.1, `won ${pct(m.won)}`);
});

test('Assisted: a beginner makes contact, lands it, serves in, rallies and wins most points against the Beginner', () => {
  const m = M.full;
  assert.ok(m.contact >= 0.85, `contact on ${pct(m.contact)} of reachable balls`);
  assert.ok(m.landedIn >= 0.8, `${pct(m.landedIn)} of contacts in`);
  assert.ok(m.serveIn >= 0.9, `${pct(m.serveIn)} of service points start with a serve in`);
  assert.ok(m.df <= 0.05, `double faults ${pct(m.df)}`);
  assert.ok(m.rally >= 4, `mean rally ${m.rally.toFixed(2)} shots`);
  assert.ok(m.won >= 0.55, `won ${pct(m.won)} of the points`);
  assert.ok(m.retriesPerServe <= 0.6, `${m.retriesPerServe.toFixed(2)} re-tosses per service point (serving is no gate)`);
  // some of it is the help: contacts the sweep rescued or straightened
  assert.ok(CELLS.full.rescuedHits > 0.1 * CELLS.full.contacts);
});

test('Light sits between Simulation and Assisted on every count', () => {
  for (const k of ['contact', 'landedIn', 'serveIn', 'rally', 'won']) {
    assert.ok(M.light[k] >= M.off[k] - 0.02 && M.light[k] <= M.full[k] + 0.02, `${k}: off ${M.off[k].toFixed(2)} <= light ${M.light[k].toFixed(2)} <= full ${M.full[k].toFixed(2)}`);
  }
  assert.ok(M.light.landedIn > M.off.landedIn + 0.25 && M.light.landedIn < M.full.landedIn - 0.2, 'clearly between on landing it in');
  assert.ok(M.light.serveIn > M.off.serveIn + 0.4);
});

test('what the Beginner sends a person who plays with help: slow, to the forehand, knee to chest high, time to get there', () => {
  const f = incomingSummary(CELLS.full);
  assert.ok(f.n >= 300, `${f.n} balls`);
  assert.ok(f.bounceKmh[1] >= 40 && f.bounceKmh[1] <= 55 && f.bounceKmh[0] >= 35 && f.bounceKmh[2] <= 58, `bounce ${f.bounceKmh.map((x) => x.toFixed(0)).join('/')} km/h`);
  assert.ok(f.within1m >= 0.7, `${pct(f.within1m)} within 1 m of your forehand contact point`);
  assert.ok(f.lateralAbs[0] <= 0.85, `${f.lateralAbs[0].toFixed(2)} m off it on average`);
  assert.ok(f.height[1] >= 0.75 && f.height[1] <= 1.2, `mean height ${f.height[1].toFixed(2)} m where it reaches you`);
  assert.ok(f.tPlane[0] >= 1.6, `p10 ${f.tPlane[0].toFixed(2)} s from its hit to your contact plane`);
  assert.ok(f.contactDelay[0] >= 1.5, `p10 ${f.contactDelay[0].toFixed(2)} s from its hit to your contact`);
  // (9 of 10 pass: the serves of three matches: one match's slowest tenth is ~20 serves, 64.9 to 66.1 km/h by the seed)
  const sv = [f, ...[8, 9].map((seed) => incomingSummary(playCell({ assist: 'full', difficulty: 'rookie', points: 220, seed })))].map((g) => g.serveKmh);
  assert.ok(sv.reduce((s, k) => s + k[0], 0) / sv.length >= 65 && Math.max(...sv.map((k) => k[2])) <= 95, `serves ${f.serveKmh.map((x) => x.toFixed(0)).join('/')} km/h`);
  assert.ok(f.serveToLine[0] >= 0.4, `serves land ${f.serveToLine[0].toFixed(2)} m inside the nearest line (p10)`);
  assert.ok(f.serveFromCentre <= 1.8, `${f.serveFromCentre.toFixed(2)} m from the box centre`);
  // Light gets the same partner
  assert.ok(incomingSummary(CELLS.light).within1m >= 0.7);
});
