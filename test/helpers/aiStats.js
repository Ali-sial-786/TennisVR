// Tennis-norm statistics of the computer player, per level: what a coach or a
// stats sheet would count (tools/ai-stats.mjs prints them, test/aiRealism.test.js
// holds them in bands; docs/dev/reports/physics-realism.md compares them with
// published match data).
//
// StatsMatch is a HeadlessMatch that also records every shot: who hit it,
// stroke and kind, where from (contact point), the pressure the player was
// under (the AI's own measure: stretch, running, late, awkward height,
// incoming pace), where it landed (first bounce), and where the opponent stood
// when it was struck. From those:
//   - point endings: winners (incl. aces), unforced errors (an error on a
//     ball the hitter was not under pressure on: pressure < UNFORCED_P, never
//     a first-serve return), forced errors, double faults
//   - rally length (shots in, ace = 1, as the ATP / IBM 0-4 / 5-8 / 9+ bands)
//   - serve: 1st in, aces, DFs, points won behind the 1st / 2nd serve,
//     placement T / body / wide
//   - shot mix of rally groundstrokes from a corner: cross-court / down the
//     line / middle; depth; slice, lob, drop shot, approach, volley shares;
//     what a player stretched wide plays
//   - court position: how far behind the baseline the player stands when the
//     opponent strikes (the recovery), and where it makes contact
//   - short balls: of incoming rally balls bouncing short, how many are
//     attacked or approached
//   - every bounce's incidence and rebound angle and speed (LANE16, CR19)
import { HeadlessMatch } from './headlessMatch.js';
import { COURT, other } from '../../src/core/constants.js';

export const UNFORCED_P = 0.6;
const DEG = 180 / Math.PI;

export class StatsMatch extends HeadlessMatch {
  constructor(opts) {
    super(opts);
    const x = (this.x = {
      shots: [], // every shot (serve included)
      points: [], // {server, winner, reason, serveNumber, shotsIn, ender: shot index or -1, net: {near,far}}
      bounces: [], // {inDeg, outDeg, speedIn, speedOut, slid}
      receiverDepth: [], // m behind own baseline when the opponent strikes a rally ball (both behind the baseline)
    });
    this._cur = null;
    void x;
  }

  _playAttempt(server, serveSide, serveNumber) {
    this._cur = { server, serveNumber, shots: [], first: this.x.shots.length };
    return super._playAttempt(server, serveSide, serveNumber);
  }

  _frame(rec) {
    super._frame(rec);
    for (const e of this.events) {
      if (e.type !== 'bounce') continue;
      this.x.bounces.push({ inDeg: e.angleIn * DEG, outDeg: e.angleOut * DEG, speedIn: e.speedIn, speedOut: e.speedOut, slid: e.slid, y: e.position.y });
      const last = this._cur && this._cur.shots[this._cur.shots.length - 1];
      if (last && !last.land) last.land = { x: e.position.x, z: e.position.z, inDeg: e.angleIn * DEG };
    }
  }

  _recordHit(rec, side, ai, act) {
    super._recordHit(rec, side, ai, act);
    const opp = this.players[other(side)].pose.position;
    const zs = Math.sign(act.position.z) || 1;
    const shot = {
      side,
      serve: act.serve,
      serveNumber: rec.serveNumber,
      stroke: act.stroke,
      kind: ai.lastHit.kind,
      pressure: ai.lastHit.pressure,
      forcing: ai.lastHit.forcing,
      mishit: ai.lastHit.mishit,
      from: { x: act.position.x, y: act.position.y, z: act.position.z },
      behind: zs * act.position.z - COURT.halfLength, // m behind own baseline at contact (< 0 inside)
      oppBehind: -zs * opp.z - COURT.halfLength,
      oppX: opp.x,
      speed: act.speed * 3.6,
      land: null,
      serveDir: act.serve ? ai._intent.serveDir : -1,
      approach: ai.lastHit.kind === 'approach',
      incomingDepth: ai._sit ? ai._sit.incomingDepth : 0,
    };
    this._cur.shots.push(shot);
    this.x.shots.push(shot);
    // the receiver's position as this rally ball is struck
    if (!act.serve && shot.behind > -1 && shot.oppBehind > -3) this.x.receiverDepth.push(shot.oppBehind);
  }

  playPoint() {
    const r = super.playPoint();
    const st = this.stats;
    const cur = this._cur;
    const reason = r.decision.reason;
    const shotsIn = st.shotsIn[st.shotsIn.length - 1];
    const shots = cur.shots;
    const last = shots[shots.length - 1] || null;
    const errorEnd = reason === 'out' || reason === 'net' || reason === 'service-winner';
    let ender = null;
    if (reason === 'winner' || reason === 'ace') ender = { type: 'winner', shot: reason === 'ace' ? shots[0] : last, by: r.decision.winner };
    else if (reason === 'double-fault') ender = { type: 'df', by: other(r.decision.winner) };
    else if (errorEnd && last) {
      const returnOfFirst = shots.length === 2 && shots[0].serve && cur.serveNumber === 1;
      // (forced by the opponent's ball: not by what the hitter went for)
      const forced = reason === 'service-winner' || returnOfFirst || last.forcing >= UNFORCED_P;
      ender = { type: forced ? 'forced' : 'unforced', shot: last, by: last.side };
    } else ender = { type: reason, by: r.decision.winner };
    this.x.points.push({ server: r.server, winner: r.decision.winner, reason, serveNumber: cur.serveNumber, shotsIn, ender, nShots: shots.length });
    return r;
  }
}

const share = (a, f) => (a.length ? a.filter(f).length / a.length : NaN);
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
const sd = (a) => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((v) => (v - m) * (v - m))));
};

// Direction class of a rally groundstroke from its contact x to its landing x
// (a right-hander's view does not matter: geometry only). From the middle of
// the court (|x| < 1.3 m) there is no cross / line: counted as 'centre'.
export function directionOf(fromX, landX) {
  if (Math.abs(fromX) < 1.3) return 'centre';
  if (Math.abs(landX) < 1.2) return 'middle';
  return Math.sign(landX) !== Math.sign(fromX) ? 'cross' : 'line';
}

// Summary of a StatsMatch (both sides pooled: same-level pairings).
export function realism(m) {
  const X = m.x;
  const P = X.points;
  const n = P.length;
  const rally = X.shots.filter((s) => !s.serve);
  const ground = rally.filter((s) => s.stroke === 'forehand' || s.stroke === 'backhand' || s.stroke === 'slice');
  const enders = P.map((p) => p.ender.type);
  const servedFirst = P.filter((p) => p.serveNumber === 1);
  const servedSecond = P.filter((p) => p.serveNumber >= 2 && p.reason !== 'double-fault');
  const serves = X.shots.filter((s) => s.serve);
  const firsts = serves.filter((s) => s.serveNumber === 1);
  const st = m.stats;
  // groundstrokes from a corner that landed
  const dirShots = ground.filter((s) => s.land && Math.sign(s.land.z) !== Math.sign(s.from.z) && Math.abs(s.land.x) <= COURT.singlesHalf + 0.03 && Math.abs(s.land.z) <= COURT.halfLength + 0.03);
  const dirs = dirShots.map((s) => directionOf(s.from.x, s.land.x)).filter((d) => d !== 'centre');
  const depthIn = dirShots.map((s) => COURT.halfLength - Math.abs(s.land.z));
  // short balls: an incoming rally ball that bounced >= 5 m inside the hitter's baseline
  const short = ground.filter((s) => s.incomingDepth >= 5.0 && s.kind !== 'return');
  const stretched = ground.filter((s) => s.pressure >= 1.0 && s.kind !== 'return');
  const kinds = {};
  for (const s of rally) kinds[s.kind] = (kinds[s.kind] || 0) + 1;
  const strokes = {};
  for (const s of rally) strokes[s.stroke] = (strokes[s.stroke] || 0) + 1;
  const sIn = st.shotsIn;
  const bIn = X.bounces.filter((b) => b.speedIn > 5 && b.inDeg > 2 && b.inDeg < 80);
  const netPts = st.netPoints.near.n + st.netPoints.far.n;
  const netWon = st.netPoints.near.won + st.netPoints.far.won;
  return {
    points: n,
    // how points end (share of points)
    winners: share(enders, (e) => e === 'winner'),
    unforced: share(enders, (e) => e === 'unforced'),
    forced: share(enders, (e) => e === 'forced'),
    doubleFaults: share(enders, (e) => e === 'df'),
    aces: share(P, (p) => p.reason === 'ace'),
    // per rally shot (excluding serves): unforced errors / winners per shot
    ufePerShot: P.filter((p) => p.ender.type === 'unforced').length / Math.max(1, rally.length),
    // rally length bands (shots in)
    rallyMean: mean(sIn),
    r04: share(sIn, (v) => v <= 4),
    r58: share(sIn, (v) => v >= 5 && v <= 8),
    r9: share(sIn, (v) => v >= 9),
    // serve
    firstIn: st.serves.first ? st.serves.firstIn / st.serves.first : NaN,
    firstWon: share(servedFirst, (p) => p.winner === p.server),
    secondWon: share(servedSecond, (p) => p.winner === p.server),
    serveT: share(serves, (s) => s.serveDir === 0),
    serveBody: share(serves, (s) => s.serveDir === 1),
    serveWide: share(serves, (s) => s.serveDir === 2),
    // shot mix
    cross: share(dirs, (d) => d === 'cross'),
    line: share(dirs, (d) => d === 'line'),
    middle: share(dirs, (d) => d === 'middle'),
    depthMean: mean(depthIn),
    deep3: share(depthIn, (d) => d <= 3),
    slice: share(ground, (s) => s.stroke === 'slice'),
    lob: (kinds.lob || 0) / Math.max(1, rally.length),
    drop: (kinds.drop || 0) / Math.max(1, rally.length),
    volley: ((strokes.forehandVolley || 0) + (strokes.backhandVolley || 0) + (strokes.overhead || 0)) / Math.max(1, rally.length),
    approach: (kinds.approach || 0) / Math.max(1, rally.length),
    netPoints: netPts / Math.max(1, n),
    netWon: netWon / Math.max(1, netPts),
    // short balls attacked / approached
    shortN: short.length,
    shortAttack: share(short, (s) => s.kind === 'attack' || s.kind === 'approach' || s.kind === 'drop'),
    shortApproach: share(short, (s) => s.kind === 'approach'),
    // stretched: defensive choice
    stretchedN: stretched.length,
    stretchedDefend: share(stretched, (s) => s.kind === 'defend' || s.kind === 'lob' || s.stroke === 'slice'),
    // positions
    recoverBehind: mean(X.receiverDepth),
    recoverOnOrInside: share(X.receiverDepth, (d) => d < 0.3),
    contactBehind: mean(ground.filter((s) => s.kind !== 'return').map((s) => s.behind)),
    contactHeight: mean(ground.map((s) => s.from.y)),
    // ball speeds
    fhKmh: mean(rally.filter((s) => s.stroke === 'forehand').map((s) => s.speed)),
    bhKmh: mean(rally.filter((s) => s.stroke === 'backhand').map((s) => s.speed)),
    serve1Kmh: mean(firsts.map((s) => s.speed)),
    // bounces (all, in play): incidence / rebound (LANE16 18.9 +- 8.5 / 23.1 +- 9.2), speed in (CR19 21.6 m/s)
    bounceIn: mean(bIn.map((b) => b.inDeg)),
    bounceInSd: sd(bIn.map((b) => b.inDeg)),
    bounceOut: mean(bIn.map((b) => b.outDeg)),
    bounceOutSd: sd(bIn.map((b) => b.outDeg)),
    bounceSpeedIn: mean(bIn.map((b) => b.speedIn)),
    kinds,
  };
}
