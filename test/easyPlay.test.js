// Round 5: Easy, measured with a far weaker player than the sloppy human.
// The owner played Assisted on a real Quest and still said "make the game
// playable". NoviceHuman (test/helpers/sloppyHuman.js NOVICE) is a
// first-timer: 30 cm contact error in each axis, 150 ms timing error, the
// face 35 deg off, 2-12 m/s swings, one swing in ten 300 ms off, and it never
// touches the move stick. Targets on Easy (docs/dev/reports/easy-mode.md):
//   vs Beginner: contact >= 90 %, contacts in >= 95 %, its service points
//   start with a serve in >= 98 % (no fault), a mean rally >= 5, it wins >=
//   60 % of the points; vs Club it wins >= 30 %; the same at 36 fps.
// The same player on Assisted and Light, for scale: they are not enough.
// Fixed seeds; the bands sit a little inside the measured values (printed).
// The full tables: node tools/assist-stats.mjs --novice [--fps 36]
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playCell, summarizeCell } from './helpers/assistStats.js';

const pct = (x) => `${(100 * x).toFixed(0)}%`;
const row = (k, m) => `${k.padEnd(22)} contact ${pct(m.contact).padStart(4)}  in ${pct(m.landedIn).padStart(4)}  serve in ${pct(m.serveIn).padStart(4)} (1st ${pct(m.firstIn)}, DF ${pct(m.df)}, re-tosses/pt ${m.retriesPerServe.toFixed(2)})  rally ${m.rally.toFixed(2)}  won ${pct(m.won)}  (${m.points} points, ${m.swings} swings, ${m.outOfReach} out of reach)`;

const CELLS = {
  'easy vs Beginner': summarizeCell(playCell({ assist: 'easy', difficulty: 'rookie', points: 200, seed: 7, player: 'novice' })),
  'easy vs Club': summarizeCell(playCell({ assist: 'easy', difficulty: 'club', points: 150, seed: 7, player: 'novice' })),
  'easy vs Beginner 36 fps': summarizeCell(playCell({ assist: 'easy', difficulty: 'rookie', points: 150, seed: 11, player: 'novice', fps: 36 })),
  'Assisted vs Beginner': summarizeCell(playCell({ assist: 'full', difficulty: 'rookie', points: 80, seed: 7, player: 'novice' })),
};
console.log('\nEasy, the novice:\n  ' + Object.entries(CELLS).map(([k, m]) => row(k, m)).join('\n  ') + '\n');

test('Easy: a first-timer makes contact, lands it, serves in, rallies and wins most points against the Beginner', () => {
  const m = CELLS['easy vs Beginner'];
  assert.ok(m.contact >= 0.9, `contact on ${pct(m.contact)} of its swings`);
  assert.ok(m.landedIn >= 0.95, `${pct(m.landedIn)} of contacts in`);
  assert.ok(m.firstIn >= 0.98, `${pct(m.firstIn)} of its service points start without a fault`);
  assert.ok(m.df === 0, 'no double fault');
  assert.ok(m.retriesPerServe <= 0.2, `${m.retriesPerServe.toFixed(2)} re-tosses a service point`);
  assert.ok(m.rally >= 5, `mean rally ${m.rally.toFixed(2)}`);
  assert.ok(m.won >= 0.6, `won ${pct(m.won)}`);
  assert.ok(m.reach >= 0.95, `Auto-move got it to ${pct(m.reach)} of the balls`);
});

test('Easy: against Club the first-timer still wins a fair share (Auto-move against a real opponent)', () => {
  const m = CELLS['easy vs Club'];
  assert.ok(m.contact >= 0.88, `contact ${pct(m.contact)}`);
  assert.ok(m.landedIn >= 0.95 && m.firstIn >= 0.98);
  assert.ok(m.won >= 0.3, `won ${pct(m.won)}`);
});

test('Easy at 36 fps: no worse', () => {
  const m = CELLS['easy vs Beginner 36 fps'];
  assert.ok(m.contact >= 0.88, `contact ${pct(m.contact)}`);
  assert.ok(m.landedIn >= 0.95 && m.firstIn >= 0.98 && m.won >= 0.55, row('36 fps', m));
});

test('the same first-timer on Assisted: why Easy exists', () => {
  const m = CELLS['Assisted vs Beginner'];
  const e = CELLS['easy vs Beginner'];
  assert.ok(m.won < 0.2 && e.won > m.won + 0.4, `Assisted ${pct(m.won)} vs Easy ${pct(e.won)}`);
});
