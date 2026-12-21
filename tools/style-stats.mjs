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

if (import.meta.url === `file://${process.argv[1]}`) {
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
