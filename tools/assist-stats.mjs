// The Play style's numbers: a SloppyHuman or the far weaker NoviceHuman
// (test/helpers/sloppyHuman.js) through the real human pipeline against the
// CPU, per assist level, and what the CPU sends you. The tables in
// docs/dev/reports/assist.md and easy-mode.md come from this.
//
//   node tools/assist-stats.mjs                 # off / light / full vs Beginner, full vs Club, 300 points each
//   node tools/assist-stats.mjs --points 120    # quicker
//   node tools/assist-stats.mjs --cells full:rookie,off:rookie --seed 3
//   node tools/assist-stats.mjs --robot         # the competent RobotHuman on full (heading error, pace)
//   node tools/assist-stats.mjs --shell recover=true    # HumanShell settings (recover, moveDir, stance)
//   node tools/assist-stats.mjs --stays         # the sloppy player stays where it hit (no walk back to the middle)
//   node tools/assist-stats.mjs --stick-shy --shell sidestep=true   # a player who never moves the stick, with the Assisted side-step
//   node tools/assist-stats.mjs --novice        # round 5: the far weaker NoviceHuman (30 cm, 150 ms, 35 deg, 2-12 m/s,
//                                               # one swing in ten 300 ms off, no stick) on easy / full / light vs Beginner
//                                               # and easy vs Club (docs/dev/reports/easy-mode.md)
//   node tools/assist-stats.mjs --novice --fps 36   # the same at a low frame rate (45, 36)
//   node tools/assist-stats.mjs --robot --assist easy   # the competent RobotHuman's direction and pace on Easy
//   node tools/assist-stats.mjs --variants      # round 5b: every NoviceHuman variant (earlyPrep, gripHolder, wrongHand,
//                                               # pusher, driftStick, oneController, consistentlyEarly / Late, seated,
//                                               # short, leftHanded) on Easy vs Beginner and vs Club: the headline numbers,
//                                               # the carry (metres a ball, peak speed / acceleration / jerk, brakes,
//                                               # arrived before the ball) and why balls were missed (src/game/diag.js)
//   node tools/assist-stats.mjs --variants earlyPrep,pusher --cells easy:rookie --points 150
//   node tools/assist-stats.mjs --early-prep    # (one variant, the novice's other flags as before: --grip-holder,
//                                               # --wrong-hand, --pusher, --drift-stick, --one-controller,
//                                               # --consistently-early, --consistently-late, --seated, --short, --left-handed)
//   --max-minutes 30                            # stop a cell after this much game time (a serve that never comes)
import { playCell, summarizeCell, incomingSummary, carrySummary, pearson, stats } from '../test/helpers/assistStats.js';
import { NOVICE_VARIANTS, COACH_VARIANTS } from '../test/helpers/sloppyHuman.js';

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const POINTS = Number(arg('points', 300));
const SEED = Number(arg('seed', 7));
// --shell recover=true,moveDir=hand: HumanShell settings for the player
const SHELL = Object.fromEntries((arg('shell', '') || '').split(',').filter(Boolean).map((kv) => {
  const [k, v] = kv.split('=');
  return [k, v === 'false' ? false : v === 'true' ? true : v];
}));
const NOVICE = args.includes('--novice');
const FPS = Number(arg('fps', 72));
const MAX_MIN = Number(arg('max-minutes', 400));
// --variants [a,b]: the variant table; --early-prep etc.: one variant in the usual output
const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const ONE = Object.keys(NOVICE_VARIANTS).find((k) => k !== 'base' && args.includes(`--${kebab(k)}`)) || null;
const VI = args.indexOf('--variants');
const VARIANTS = VI < 0 ? null : (args[VI + 1] && !args[VI + 1].startsWith('--') ? args[VI + 1].split(',') : Object.keys(NOVICE_VARIANTS));
const cells = (arg('cells', NOVICE ? 'easy:rookie,full:rookie,light:rookie,easy:club' : 'off:rookie,light:rookie,full:rookie,full:club') || '').split(',').map((c) => {
  const [assist, difficulty] = c.split(':');
  return { assist, difficulty };
});
const pct = (x) => `${(100 * x).toFixed(0)}%`.padStart(5);
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '–');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '–');

if (VARIANTS) {
  const vcells = (arg('cells', 'easy:rookie,easy:club') || '').split(',').map((c) => {
    const [assist, difficulty] = c.split(':');
    return { assist, difficulty };
  });
  const out = [];
  console.log(`variant            cell          contact   in   serve ok (wait mean/max s)  rally  won | carry m/ball mean p90 | peak v  a     jerk   | brake max (>6) | arrived | misses`);
  for (const v of VARIANTS) {
    for (const c of vcells) {
      const t0 = performance.now();
      const S = playCell({ ...c, points: POINTS, seed: SEED, shell: SHELL, player: 'novice', variant: v, fps: FPS, maxMinutes: MAX_MIN });
      const m = summarizeCell(S);
      const k = carrySummary(S);
      const miss = Object.entries(S.diag.counts).filter(([key, n]) => key.startsWith('miss.') && n > 0).map(([key, n]) => `${key.slice(5)} ${n}`).join(', ');
      out.push({ variant: v, cell: c, m, k, diag: S.diag });
      console.log(
        `${v.padEnd(18)} ${(c.assist + ' vs ' + c.difficulty).padEnd(13)} ${pct(m.contact)} ${pct(m.landedIn)}  ${pct(m.serveOk)} (${f1(m.tossWait[0])}/${f1(m.tossWait[2])})${m.stalled ? ` STALLED ${m.stalled.toFixed(0)} s` : ''}  ${f2(m.rally).padStart(5)} ${pct(m.won)} | ${f2(k.meanM)} ${f2(k.p90M)} | ${f2(k.carryPeakV)} ${f1(k.peakA).padStart(5)} ${f1(k.peakJ).padStart(6)} | ${f1(k.brakeMax).padStart(5)} (${k.hardBrakes}) | ${pct(k.arrived)} | ${miss}  [${m.points} pts, ${((performance.now() - t0) / 1000).toFixed(0)} s${k.blinks ? `, ${k.blinks} blinks` : ''}]`,
      );
    }
  }
  if (arg('json', '')) (await import('node:fs')).writeFileSync(arg('json', ''), JSON.stringify(out, null, 1));
  process.exit(0);
}

// --coach [a,b]: round 6, the coach (src/game/coach.js) off vs on for the COACH_VARIANTS
// (or the named ones) on Easy vs Beginner: contact over the balls it swung at
// 1-10, 11-20, 21-40 and overall, points won; --trace prints the coach's
// shift / zone / pace every 10 balls. --robot-check: RobotHuman and the
// sloppy human with the coach off and on (a competent player must not get worse).
const CI = args.indexOf('--coach');
if (CI >= 0 || args.includes('--robot-check')) {
  const list = CI >= 0 && args[CI + 1] && !args[CI + 1].startsWith('--') ? args[CI + 1].split(',') : COACH_VARIANTS;
  const cell = (arg('cells', 'easy:rookie') || '').split(',')[0].split(':');
  const range = (a, i, j) => {
    const x = a.slice(i, j);
    return x.length ? x.reduce((p, q) => p + q, 0) / x.length : NaN;
  };
  const players = args.includes('--robot-check') ? ['robot', 'sloppy'] : list;
  console.log(`player             coach  contact 1-10  11-20  21-40  41+   all   | won  rally | at the end, each seed: shift ms / zone / pace [pts]`);
  const out = [];
  for (const v of players) {
    for (const coach of ['off', 'on']) {
      const t0 = performance.now();
      const isVar = v !== 'robot' && v !== 'sloppy';
      // --seeds 7,11,3,5: each bucket and the totals over all of them (a 10-ball bucket of one seed is noisy)
      const seeds = (arg('seeds', String(SEED)) || String(SEED)).split(',').map(Number);
      const acc = { b: [[0, 0], [0, 0], [0, 0], [0, 0]], won: 0, pts: 0, contacts: 0, swings: 0, rally: 0, ends: [] };
      let S = null;
      let m = null;
      for (const seed of seeds) {
        S = playCell({ assist: cell[0], difficulty: cell[1], points: POINTS, seed, player: isVar ? 'novice' : v, variant: isVar ? v : undefined, fps: FPS, coach });
        m = summarizeCell(S);
        const g = S.groundOrder;
        [[0, 10], [10, 20], [20, 40], [40, g.length]].forEach(([i, j], k) => {
          const x = g.slice(i, j);
          acc.b[k][0] += x.reduce((p, q) => p + q, 0);
          acc.b[k][1] += x.length;
        });
        acc.won += S.won;
        acc.pts += S.points;
        acc.contacts += S.contacts;
        acc.swings += S.swings;
        acc.rally += m.rally * S.points;
        acc.ends.push(`${Math.round(S.coach.shift * 1000)}/${S.coach.widen.toFixed(2)}/${S.coach.pace.toFixed(2)}`);
        out.push({ player: v, coach, seed, m, order: g, trace: S.coachTrace });
      }
      const B = acc.b.map(([h, n]) => (n ? h / n : NaN));
      console.log(`${v.padEnd(18)} ${coach.padEnd(5)}  ${pct(B[0])}  ${pct(B[1])}  ${pct(B[2])}  ${pct(B[3])}  ${pct(acc.contacts / Math.max(1, acc.swings))} | ${pct(acc.won / Math.max(1, acc.pts))} ${f2(acc.rally / Math.max(1, acc.pts)).padStart(5)} | ${acc.ends.join(' ')} [${acc.pts} pts, ${((performance.now() - t0) / 1000).toFixed(0)} s]`);
      if (args.includes('--misses')) console.log('    ' + Object.entries(S.diag.counts).filter(([k, x]) => (k.startsWith('miss.') || k.startsWith('contact.')) && x > 0).map(([k, x]) => `${k} ${x}`).join(', ') + ` | landed in ${pct(m.landedIn)}, out of reach ${m.outOfReach}, reasons ${JSON.stringify(S.reasons)}`);
      if (args.includes('--trace') && coach === 'on') console.log('    ' + S.coachTrace.slice(0, 12).map((x) => `${x.balls}:${x.shiftMs >= 0 ? '+' : ''}${x.shiftMs}/${x.widen.toFixed(2)}/${x.pace.toFixed(2)}`).join('  '));
    }
  }
  if (arg('json', '')) (await import('node:fs')).writeFileSync(arg('json', ''), JSON.stringify(out, null, 1));
  process.exit(0);
}

if (args.includes('--robot')) {
  const S = playCell({ assist: arg('assist', 'full'), difficulty: arg('difficulty', 'club'), points: Math.min(POINTS, 120), seed: SEED, player: 'robot', fps: FPS });
  const he = S.headingErr;
  console.log(`RobotHuman on ${S.assist} vs ${S.difficulty}: ${S.points} points, heading error mean ${f1(stats.mean(he))} deg, p90 ${f1(stats.pctl(he, 0.9))} deg, max ${f1(stats.pctl(he, 1))} deg (n=${he.length})`);
  // pace vs swing: all of it, and below the level's pace cap (where the cap does not flatten it)
  const pairs = S.swingSpeeds.map((x, i) => [x, S.hitSpeeds[i]]);
  const below = pairs.filter((p) => p[1] < 29);
  console.log(`  pace vs swing speed: r = ${f2(pearson(S.swingSpeeds, S.hitSpeeds))} (below 104 km/h: r = ${f2(pearson(below.map((p) => p[0]), below.map((p) => p[1])))}, n ${below.length}), ball ${f1(stats.mean(S.humanHitKmh))} km/h`);
  process.exit(0);
}

const rows = [];
for (const c of cells) {
  const t0 = performance.now();
  const sloppy = args.includes('--stays') ? { recovers: false } : args.includes('--stick-shy') ? { stickShy: true } : undefined;
  const S = playCell({ ...c, points: POINTS, seed: SEED, shell: SHELL, sloppy, player: NOVICE || ONE ? 'novice' : 'sloppy', variant: ONE || undefined, fps: FPS, maxMinutes: MAX_MIN });
  const m = summarizeCell(S);
  const inc = incomingSummary(S);
  const sec = (performance.now() - t0) / 1000;
  rows.push({ c, S, m, inc, sec });
  console.log(
    `${(c.assist + ' vs ' + c.difficulty).padEnd(16)} pts ${m.points} | contact ${pct(m.contact)} (${S.contacts}/${S.swings}, unreachable ${m.unreachable}) | landed in ${pct(m.landedIn)} | serve in ${pct(m.serveIn)} (1st ${pct(m.firstIn)}, DF ${pct(m.df)}, retries/pt ${f2(m.retriesPerServe)}, serve contact ${pct(m.serveContact)}) | rally ${f2(m.rally)} | won ${pct(m.won)} | ${sec.toFixed(0)} s`,
  );
  console.log(
    `    CPU sends: ${inc.n} balls, launch ${f1(inc.launchKmh)} km/h, bounce ${inc.bounceKmh.map(f1).join('/')} km/h (p10/mean/p90), height ${inc.height.map(f2).join('/')} m (${pct(inc.kneeToChest)} knee to chest), off your forehand ${f2(inc.lateralAbs[0])} m (p90 ${f2(inc.lateralAbs[1])}, ${pct(inc.within1m)} within 1 m), to your plane ${inc.tPlane.map(f2).join('/')} s, to your contact ${inc.contactDelay.map(f2).join('/')} s (p10/mean)`,
  );
  console.log(`    CPU serves: ${inc.serveKmh.map(f1).join('/')} km/h, bounce ${f2(inc.serveFromCentre)} m from the box centre, ${inc.serveToLine.map(f2).join('/')} m inside the nearest line (p10/mean); your ball ${f1(stats.mean(S.humanHitKmh))} km/h, serves ${f1(stats.mean(S.serveKmh))} km/h; pace~swing r ${f2(pearson(S.swingSpeeds, S.hitSpeeds))}; reasons ${JSON.stringify(S.reasons)}`);
  console.log(`    your shots: ${JSON.stringify(S.shotKinds)}${S.outOfReach ? `; out of reach at the contact (stick-shy): ${S.outOfReach}` : ''}`);
  if (S.returns) console.log(`    your returns of serve: swung at ${S.returns.swung} of ${S.returns.n} (${S.returns.outOfReach} out of reach), touched ${S.returns.hit} (${pct(S.returns.hit / Math.max(1, S.returns.swung))})`);
  if (S.snaps.length) console.log(`    Easy contacts: ${JSON.stringify(S.contactKinds)}; the drawn ball eased onto the strings ${f2(stats.pctl(S.snaps, 0.5))} / ${f2(stats.pctl(S.snaps, 0.9))} / ${f2(stats.pctl(S.snaps, 1))} m (median / p90 / max); Auto-move carried you ${f1(S.autoMoveM / Math.max(1, S.points))} m a point, at most ${f1(S.autoMoveMax)} m/s`);
  if (S.windowHits && c.assist !== 'easy') console.log(`    contact-time window: ${S.windowHits} of ${S.humanHitKmh.length} contacts (${pct(S.windowHits / S.humanHitKmh.length)}), ball moved to the strings ${f2(stats.pctl(S.windowJumps, 0.5))} / ${f2(stats.pctl(S.windowJumps, 0.9))} / ${f2(stats.pctl(S.windowJumps, 1))} m (median / p90 / max)`);
  const hit = S.stepMs.hit;
  console.log(`    step ms on your contact frames: median ${f2(stats.pctl(hit, 0.5))}, p90 ${f2(stats.pctl(hit, 0.9))}, max ${f2(stats.pctl(hit, 1))}; other frames median ${(1000 * stats.pctl(S.stepMs.other, 0.5)).toFixed(1)} us, p99.9 ${f2(stats.pctl(S.stepMs.other, 0.999))} ms`);
}
