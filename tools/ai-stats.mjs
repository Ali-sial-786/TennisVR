// The computer player against real tennis norms, per level: how points end,
// rally length bands, serve, shot mix, net play, short balls, court position,
// and the bounces its shots make (test/helpers/aiStats.js). AI vs AI of the
// same level on the headless runner, seeded.
//
//   node tools/ai-stats.mjs                      # all four levels, hard, 300 points each
//   node tools/ai-stats.mjs --points 600 --surface clay --levels pro,legend --seed 3
import { StatsMatch, realism } from '../test/helpers/aiStats.js';

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const POINTS = Number(arg('points', 300));
const SEED = Number(arg('seed', 1));
const surface = arg('surface', 'hard');
const levels = arg('levels', 'rookie,club,pro,legend').split(',');
const json = args.includes('--json');

const pct = (x) => (Number.isFinite(x) ? `${(100 * x).toFixed(0)}%` : '–');
const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const rows = [];
for (const lv of levels) {
  const t0 = performance.now();
  const m = new StatsMatch({ near: { skill: lv }, far: { skill: lv }, surface, seed: SEED });
  m.play(POINTS);
  const r = realism(m);
  r.level = lv;
  r.sec = (performance.now() - t0) / 1000;
  rows.push(r);
}
if (json) {
  console.log(JSON.stringify(rows, null, 1));
  process.exit(0);
}
const line = (label, fn) => console.log(`| ${label} | ${rows.map(fn).join(' | ')} |`);
console.log(`\nAI vs AI, same level, ${surface}, ${POINTS} points, seed ${SEED}`);
console.log(`| | ${rows.map((r) => r.level).join(' | ')} |`);
console.log(`| --- | ${rows.map(() => '---').join(' | ')} |`);
line('points ending in a winner (incl. aces)', (r) => pct(r.winners));
line('... an unforced error', (r) => pct(r.unforced));
line('... a forced error', (r) => pct(r.forced));
line('... a double fault', (r) => pct(r.doubleFaults));
line('aces (of points)', (r) => pct(r.aces));
line('unforced errors per rally shot', (r) => pct(r.ufePerShot));
line('rally (shots in) mean', (r) => f(r.rallyMean));
line('rally 0-4 / 5-8 / 9+', (r) => `${pct(r.r04)} / ${pct(r.r58)} / ${pct(r.r9)}`);
line('1st serves in', (r) => pct(r.firstIn));
line('points won behind 1st / 2nd serve', (r) => `${pct(r.firstWon)} / ${pct(r.secondWon)}`);
line('serve placement T / body / wide', (r) => `${pct(r.serveT)} / ${pct(r.serveBody)} / ${pct(r.serveWide)}`);
line('1st serve km/h', (r) => f(r.serve1Kmh, 0));
line('FH / BH km/h', (r) => `${f(r.fhKmh, 0)} / ${f(r.bhKmh, 0)}`);
line('groundstrokes from a corner: cross / line / middle', (r) => `${pct(r.cross)} / ${pct(r.line)} / ${pct(r.middle)}`);
line('depth m inside baseline (share within 3 m)', (r) => `${f(r.depthMean)} (${pct(r.deep3)})`);
line('slices (of groundstrokes)', (r) => pct(r.slice));
line('lobs / drop shots / approaches / volleys+smashes (of rally shots)', (r) => `${pct(r.lob)} / ${pct(r.drop)} / ${pct(r.approach)} / ${pct(r.volley)}`);
line('points with a net approach (won)', (r) => `${pct(r.netPoints)} (${pct(r.netWon)})`);
line('short balls (>= 5 m inside) attacked / approached', (r) => `${pct(r.shortAttack)} / ${pct(r.shortApproach)} (n ${r.shortN})`);
line('stretched balls played defensively (lob, slice, defend)', (r) => `${pct(r.stretchedDefend)} (n ${r.stretchedN})`);
line('recovery: m behind baseline as the opponent strikes', (r) => f(r.recoverBehind, 2));
line('... on or inside the baseline', (r) => pct(r.recoverOnOrInside));
line('groundstroke contact: m behind baseline / height m', (r) => `${f(r.contactBehind, 2)} / ${f(r.contactHeight, 2)}`);
line('bounce incidence / rebound deg (sd)', (r) => `${f(r.bounceIn)} (${f(r.bounceInSd)}) / ${f(r.bounceOut)} (${f(r.bounceOutSd)})`);
line('bounce incident speed m/s', (r) => f(r.bounceSpeedIn));
line('shot kinds', (r) => Object.entries(r.kinds).map(([k, v]) => `${k} ${v}`).join(', '));
line('seconds', (r) => f(r.sec, 0));
