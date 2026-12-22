// The computer player against real tennis norms, per level (AI vs AI of the
// same level, seeded, on the headless runner; test/helpers/aiStats.js counts
// what a stats sheet would). Measured and discussed in
// docs/dev/reports/physics-realism.md; the bands below hold the round-3
// and round-4 numbers with room for the sample (250 points per level).
//
// Reference figures (tour men unless said; sources in the report):
//   - how points end: Match Charting Project ~33% winners (aces included),
//     ~46% unforced and ~22% forced errors (Roland Garros / US Open 2015:
//     34 / 33 / 33); club players lose most points by errors
//   - rally length: Australian Open 2015 men 70% of points 0-4 shots, 20%
//     5-8, 10% 9+ (a 2024 Grand Slam study: 59% within four shots)
//   - serve: ~60-65% first serves in, ~51% of second-serve points won;
//     placement T ~45% / body ~15-20% / wide ~35-40%; aces ~8-10% of points
//   - shot mix: from a corner ~60-70% cross-court, ~15-20% down the line;
//     slices a minority of groundstrokes; lobs and drop shots 1-3%
//   - position: elite players rally from behind the baseline (on clay ~90%
//     of backhands from behind it, 43% from more than 2 m) and attack short
//     balls; a stretched player defends (slice, high ball, lob)
//   - in-play bounces: incidence 18.9 +- 8.5 deg, rebound ~4 deg steeper
//     (Lane et al. 2016), incident speed ~21.6 m/s (Cross 2019)
//
// Known gaps (documented in the report; round 4, eight-seed means): 9+
// shot rallies are ~13-14% of pro / legend points against ~10% (round 3:
// 18-19%); from a corner ~60-62% of groundstrokes go cross-court and ~18%
// land in the middle against 69 / 12 (round 3: 54-55 / 25-26); errors are
// more often forced than on the tour (pro unforced 26%, forced 35% of
// points).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatsMatch, realism } from './helpers/aiStats.js';

const inBand = (x, lo, hi, msg) => assert.ok(x >= lo && x <= hi, `${msg}: ${typeof x === 'number' ? x.toFixed(3) : x} not in [${lo}, ${hi}]`);

const RUNS = [
  { key: 'rookie', skill: 'rookie', surface: 'hard', points: 250 },
  { key: 'club', skill: 'club', surface: 'hard', points: 250 },
  { key: 'pro', skill: 'pro', surface: 'hard', points: 250 },
  { key: 'legend', skill: 'legend', surface: 'hard', points: 250 },
  { key: 'proClay', skill: 'pro', surface: 'clay', points: 160 },
];
const R = {};
// (closing fixes) seeds 2 and 3 for pro and legend: the net bands on a 3-seed mean
const R3 = { pro: [], legend: [] };
for (const k of ['pro', 'legend']) {
  for (const seed of [2, 3]) {
    const m = new StatsMatch({ near: { skill: k }, far: { skill: k }, surface: 'hard', seed });
    m.play(250);
    R3[k].push(realism(m));
  }
}
for (const r of RUNS) {
  const m = new StatsMatch({ near: { skill: r.skill }, far: { skill: r.skill }, surface: r.surface, seed: 1 });
  m.play(r.points);
  R[r.key] = realism(m);
}
{
  const p = (x) => `${(100 * x).toFixed(0)}%`;
  const rows = RUNS.map(({ key }) => {
    const r = R[key];
    return `${key.padEnd(8)} winners ${p(r.winners)} unforced ${p(r.unforced)} forced ${p(r.forced)} aces ${p(r.aces)} | rally 0-4 ${p(r.r04)} 9+ ${p(r.r9)} | cross ${p(r.cross)} line ${p(r.line)} slice ${p(r.slice)} | short attacked ${p(r.shortAttack)} | recovery ${r.recoverBehind.toFixed(2)} m behind`;
  });
  console.log('\nAI realism (same-level AI vs AI):\n  ' + rows.join('\n  ') + '\n');
}

test('how points end: errors decide most points; winners grow with level', () => {
  const rk = R.rookie;
  assert.ok(rk.winners <= 0.25 && rk.unforced + rk.forced >= 0.7, `rookie: winners ${rk.winners}, errors ${rk.unforced + rk.forced}`);
  inBand(R.club.winners, 0.12, 0.4, 'club winners');
  assert.ok(R.club.unforced + R.club.forced >= 0.55, 'club: errors end most points');
  // (round 2: pro / legend 50 / 56 % winners, 25 / 17 % unforced errors;
  // round 3, six-seed means: 32 / 31 % and 35 / 35 %; round 4, eight
  // seeds: 37 / 37 % and 26 / 27 %, forced 35 / 34 %)
  for (const k of ['pro', 'legend', 'proClay']) {
    const r = R[k];
    inBand(r.winners, 0.2, 0.45, `${k} winners (tour ~0.33)`);
    inBand(r.unforced, 0.22, 0.5, `${k} unforced errors (tour ~0.33-0.46)`);
    inBand(r.forced, 0.18, 0.38, `${k} forced errors (tour ~0.22-0.33)`);
    assert.ok(r.unforced + r.forced >= 0.45, `${k}: errors ${r.unforced + r.forced}`);
    inBand(r.ufePerShot, 0.04, 0.12, `${k} unforced errors per rally shot (tour ~0.08)`);
    inBand(r.doubleFaults, 0, 0.06, `${k} double faults`);
  }
  inBand(R.pro.aces, 0.05, 0.16, 'pro aces per point');
  // (seeds 1-4: 17 / 7 / 10 / 10%; a 250-point sample spreads about +-3%)
  inBand(R.legend.aces, 0.05, 0.19, 'legend aces per point');
  assert.ok(R.proClay.aces < R.pro.aces, 'fewer aces on clay');
  assert.ok(R.rookie.ufePerShot > R.club.ufePerShot && R.club.ufePerShot > R.legend.ufePerShot, 'unforced errors per shot fall with level');
  // (six-seed means 16 / 27 / 31-33 / 31-35 %; one 250-point seed spreads ~3 %.
  // Round 6, eight seeds: 17 / 18 / 37 / 35 % - the Club's better defence
  // makes club-vs-club points end in errors, as club tennis does)
  assert.ok(R.rookie.winners < R.club.winners + 0.04 && R.club.winners < R.pro.winners && R.club.winners < R.legend.winners, 'winners grow with level');
});

test('rally length: mostly short points with a tail, longer on clay', () => {
  for (const k of ['rookie', 'club', 'pro', 'legend']) inBand(R[k].r04, 0.45, 0.78, `${k} share of 0-4 shot points`);
  for (const k of ['pro', 'legend']) inBand(R[k].r9, 0.04, 0.25, `${k} share of 9+ shot points`);
  assert.ok(R.proClay.rallyMean > R.pro.rallyMean, 'clay rallies are longer');
});

test('serve: first serves in, second-serve points, placement variety', () => {
  for (const k of ['club', 'pro', 'legend']) {
    const r = R[k];
    inBand(r.firstIn, 0.5, 0.7, `${k} first serves in`);
    // (tour ~51 %; one 250-point match holds ~90 second-serve points, a
    // share good to about +-5 %: round 6's club, seed 1, 38 %; 50 % over
    // eight seeds)
    inBand(r.secondWon, 0.35, 0.62, `${k} points won behind the second serve`);
    // (closing fixes: round 9's assertion again; the closing pass had loosened it by 0.03)
    assert.ok(r.firstWon > r.secondWon, `${k}: the first serve is worth more (${r.firstWon.toFixed(3)} vs ${r.secondWon.toFixed(3)})`);
  }
  for (const k of ['pro', 'legend']) {
    const r = R[k];
    assert.ok(r.serveT >= 0.3 && r.serveWide >= 0.25 && r.serveBody <= 0.3, `${k} T ${r.serveT} body ${r.serveBody} wide ${r.serveWide}`);
  }
  // a beginner mostly serves at the middle of the box
  assert.ok(R.rookie.serveBody > R.rookie.serveT && R.rookie.serveBody > R.rookie.serveWide, 'rookie serves at the body');
});

test('shot mix: cross-court rallies, few slices, some lobs and drop shots at the top', () => {
  for (const k of ['club', 'pro', 'legend']) {
    const r = R[k];
    assert.ok(r.cross >= 0.4 && r.cross > 1.8 * r.line, `${k}: cross ${r.cross} vs line ${r.line}`);
    inBand(r.slice, 0.05, 0.2, `${k} slices of groundstrokes`);
  }
  for (const k of ['pro', 'legend']) {
    const r = R[k];
    inBand(r.drop, 0.002, 0.03, `${k} drop shots`);
    inBand(r.lob, 0.003, 0.045, `${k} lobs`);
    // from a corner: tour 69 / 19 / 12 (round 2: ~50 / 21 / 29)
    assert.ok(r.cross >= 0.48 && r.cross > 2 * r.line, `${k}: cross ${r.cross} vs line ${r.line}`);
    assert.ok(r.middle <= 0.3, `${k}: middle ${r.middle}`);
  }
  // groundstroke pace (all rally forehands / backhands, defence and returns
  // included): TDI tour averages 117-122 / 106-109 km/h (round 2: pro
  // 103 / 94, legend 109 / 99)
  assert.ok(R.pro.fhKmh >= 104 && R.pro.bhKmh >= 96, `pro FH ${R.pro.fhKmh} BH ${R.pro.bhKmh}`);
  assert.ok(R.legend.fhKmh >= 110 && R.legend.bhKmh >= 102, `legend FH ${R.legend.fhKmh} BH ${R.legend.bhKmh}`);
  assert.ok(R.legend.fhKmh > R.pro.fhKmh && R.pro.fhKmh > R.club.fhKmh, 'pace grows with level');
  assert.ok(R.proClay.drop > R.pro.drop, 'more drop shots on clay');
  assert.equal(R.rookie.drop, 0, 'a beginner never drop-shots');
  assert.equal(R.rookie.approach, 0, 'a beginner never approaches on purpose');
});

test('position and choices: rally from behind the baseline, attack short balls, defend when stretched', () => {
  for (const k of ['pro', 'legend']) {
    const r = R[k];
    assert.ok(r.recoverBehind >= 0.65, `${k} recovers ${r.recoverBehind} m behind the baseline`);
    assert.ok(r.recoverOnOrInside <= 0.42, `${k} on or inside the baseline ${r.recoverOnOrInside}`);
    assert.ok(r.shortAttack >= 0.5, `${k} attacks ${r.shortAttack} of the short balls`);
    assert.ok(r.stretchedDefend >= 0.75, `${k} defends ${r.stretchedDefend} of the stretched balls`);
  }
  for (const k of ['pro', 'legend']) {
    // (round 2 met the ball 0.16 / 0.01 m behind the baseline on hard)
    assert.ok(R[k].contactBehind >= 0.15, `${k} contact ${R[k].contactBehind} m behind the baseline`);
  }
  assert.ok(R.club.recoverBehind > R.rookie.recoverBehind, 'a club player stands further back than a beginner');
  assert.ok(R.proClay.recoverBehind > R.pro.recoverBehind + 0.4, 'deeper on clay');
  assert.ok(R.proClay.contactBehind > R.pro.contactBehind + 0.3, 'hits from further back on clay');
});

test('net play: some approaches, and the net player wins most of them', () => {
  // tour ~10-15 % of points with a net approach, 65-70 % of them won
  // (round 2: pro 14 % / 57 %, legend 22 % / 62 %)
  // (closing fixes) the share of points with a net player on a 3-seed mean (seeds 1-3, 250 points;
  // a single seed spread 0.28-0.35 for the legend): the CPU comes in more since the closing pass (pro
  // ~18 %, legend ~27 %; serve-and-volley and all-court players on the tour approach in 20-30 % of
  // points), and only behind a good approach (aiPlayer.js APPROACH_OK); bands with the mean in the middle
  const mean3 = (k, f) => (f(R[k]) + f(R3[k][0]) + f(R3[k][1])) / 3;
  const BAND = { pro: [0.1, 0.25], legend: [0.18, 0.36] };
  for (const k of ['pro', 'legend']) {
    inBand(mean3(k, (r) => r.netPoints), BAND[k][0], BAND[k][1], `${k} points with a net approach (3 seeds)`);
    // (closing fixes) the net player wins ~60-70 % (the tour's 60-65 %; the closing pass's ~50 %)
    inBand(mean3(k, (r) => r.netWon), 0.57, 0.75, `${k} net points won (3 seeds)`);
    inBand(R[k].netWon, 0.5, 0.85, `${k} net points won`);
  }
});

test('in-play bounces: incidence, rebound and speed as measured on the tour', () => {
  for (const k of ['pro', 'legend']) {
    const r = R[k];
    inBand(r.bounceIn, 16, 24, `${k} incidence deg (LANE16 18.9)`);
    inBand(r.bounceOut - r.bounceIn, 0.5, 6, `${k} rebound steeper by deg (LANE16 ~4)`);
    // (closing fixes: round 9's band again; the closing pass had widened it to 25)
    inBand(r.bounceSpeedIn, 19, 24.5, `${k} incident speed m/s (CR19 21.6)`);
  }
  // slower, loopier balls land steeper at the lower levels
  assert.ok(R.rookie.bounceIn > R.club.bounceIn && R.club.bounceIn > R.legend.bounceIn, 'flatter, faster balls higher up');
});
