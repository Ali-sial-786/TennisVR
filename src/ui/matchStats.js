// Match statistics, counted from the game's events (pure logic: no three.js,
// no DOM). The presenter feeds it every event as it consumes them; the end
// screen, the set-break card, the pause menu's session line and the side
// scoreboard's summary strip read it.
//
// Per player:
//   points, aces, doubleFaults, winners (not counting aces), errors (every
//   point lost on your own shot: out, net, double hit, a volleyed serve),
//   unforced (the errors made on a ball that came at less than FORCED_KMH,
//   outside a return of serve: a slow ball you had time for), fastest serve,
//   first serves (in = attempts - faults; a let is replayed and not counted),
//   points played and won on the first and the second serve (a double fault
//   is a second-serve point lost), break points (the chances you had as the
//   receiver, and how many you took), net points (points in which you hit a
//   shot from within NET_ZONE m of the net, and how many of those you won).
// For the match: the longest rally, the tiebreak scores by set.
// Challenges (src/game/review.js): made and won per player; a call the review
// overturns takes back what its decision counted (a snapshot is kept at each
// decision, allocation-free) and the corrected decision, if any, is counted
// instead; a replayed point's first serve is not counted twice.
//
// Round 8: a first serve is counted from its speed event ('serveSpeed'); one
// whose speed event never came (an ace or a fault decided first) is counted
// at its decision, so an ace is always a first serve in. rows() leaves out a
// row with nothing on either side ("–" and "–").
//
// Break points are known before the point: on 'serveReady' the caller passes
// the game (whose score still stands before the point); a decision then
// counts the chance. Nothing here allocates per frame: events are counted as
// they come, and the rows for a card are built once, when it is shown.
import { NEAR, FAR, kmh } from '../core/constants.js';

export const NET_ZONE = 4.6; // m from the net (the service line is 6.4 m): a shot from in here is a net approach
export const FORCED_KMH = 85; // an error on a ball that arrived faster than this was forced
const NOT_ERRORS = new Set(['ace', 'winner', 'service-winner', 'double-fault']);
const ERRORS_THAT_CAN_BE_FORCED = new Set(['out', 'net']);

export const freshSide = () => ({
  points: 0,
  aces: 0,
  doubleFaults: 0,
  winners: 0,
  errors: 0,
  unforced: 0,
  fastest: 0,
  firstServes: 0,
  firstFaults: 0,
  firstPts: 0,
  firstWon: 0,
  secondPts: 0,
  secondWon: 0,
  bpChances: 0,
  bpWon: 0,
  netPts: 0,
  netWon: 0,
});

const pct = (won, of) => (of > 0 ? Math.round((100 * won) / of) : null);
const pctText = (won, of) => (of > 0 ? `${pct(won, of)}%` : '–');
const ratioText = (won, of) => (of > 0 ? `${won}/${of}` : '–');

export class MatchStats {
  constructor() {
    this.near = freshSide();
    this.far = freshSide();
    this.longestRally = 0;
    this.tiebreaks = []; // by set index: [near, far] tiebreak points, or undefined
    this.mode = 'match';
    this._bp = false; // the coming point is a break point
    this._netNear = false; // this point: a shot from the net zone
    this._netFar = false;
    this._paceNear = 0; // m/s of each player's last shot this point
    this._paceFar = 0;
    this._firstSeen = false; // this point's first serve came with its speed event
    this.challenges = { near: { made: 0, won: 0 }, far: { made: 0, won: 0 } };
    // the counts as they were before the last decision (an overturned call goes back to them)
    this._prev = { near: freshSide(), far: freshSide(), longestRally: 0, bp: false, netNear: false, netFar: false, paceNear: 0, paceFar: 0, firstSeen: false };
  }

  _save() {
    const p = this._prev;
    Object.assign(p.near, this.near);
    Object.assign(p.far, this.far);
    p.longestRally = this.longestRally;
    p.bp = this._bp;
    p.netNear = this._netNear;
    p.netFar = this._netFar;
    p.paceNear = this._paceNear;
    p.paceFar = this._paceFar;
    p.firstSeen = this._firstSeen;
  }

  _restore() {
    const p = this._prev;
    Object.assign(this.near, p.near);
    Object.assign(this.far, p.far);
    this.longestRally = p.longestRally;
    this._bp = p.bp;
    this._netNear = p.netNear;
    this._netFar = p.netFar;
    this._paceNear = p.paceNear;
    this._paceFar = p.paceFar;
    this._firstSeen = p.firstSeen;
  }

  reset(mode = this.mode) {
    Object.assign(this.near, freshSide());
    Object.assign(this.far, freshSide());
    this.longestRally = 0;
    this.tiebreaks.length = 0;
    this.challenges.near.made = this.challenges.near.won = this.challenges.far.made = this.challenges.far.won = 0;
    this.mode = mode;
    this._bp = false;
    this._newPoint();
  }

  _newPoint() {
    this._netNear = this._netFar = false;
    this._paceNear = this._paceFar = 0;
    this._firstSeen = false;
  }

  // e: a game event. game: the TennisGame (or {mode, score: {isBreakPoint}}).
  onEvent(e, game) {
    switch (e.type) {
      case 'serveReady':
        this._bp = !!(game && game.mode === 'match' && game.score && game.score.isBreakPoint);
        this._newPoint();
        break;
      case 'serveSpeed':
        if (e.by === NEAR || e.by === FAR) {
          const s = this[e.by];
          s.fastest = Math.max(s.fastest, e.kmh);
          if (e.serveNumber === 1) {
            s.firstServes++;
            this._firstSeen = true;
          }
        }
        break;
      case 'hit':
        if (e.dead || (e.by !== NEAR && e.by !== FAR)) break;
        if (e.by === NEAR) this._paceNear = e.speed || 0;
        else this._paceFar = e.speed || 0;
        if (!e.serve && e.position && Math.abs(e.position.z) < NET_ZONE) {
          if (e.by === NEAR) this._netNear = true;
          else this._netFar = true;
        }
        break;
      case 'decision':
        if (!e.corrected) this._save();
        this._decision(e, game);
        break;
      case 'challenge':
        if (!e.auto && (e.by === NEAR || e.by === FAR)) this.challenges[e.by].made++;
        break;
      case 'review':
        if (e.auto || !e.overturned) break;
        if (e.by === NEAR || e.by === FAR) this.challenges[e.by].won++;
        this._restore(); // the call's decision is taken back; a corrected one follows as its own event
        // a replayed point (or a let on a first serve) starts with a first serve again: that first serve is not counted twice
        if ((e.outcome === 'replay' || e.outcome === 'let') && e.serveNumber === 1 && (e.server === NEAR || e.server === FAR) && this[e.server].firstServes > 0) this[e.server].firstServes--;
        // a double fault replayed as a whole point: its first serve (a fault, counted at its own decision) goes too
        if (e.outcome === 'replay' && e.serveNumber === 2 && (e.server === NEAR || e.server === FAR)) {
          const S = this[e.server];
          if (S.firstServes > 0) S.firstServes--;
          if (S.firstFaults > 0) S.firstFaults--;
        }
        break;
      case 'score': {
        const evs = e.events || [];
        for (let i = 0; i < evs.length; i++) if (evs[i].type === 'set' && evs[i].tiebreak) this.tiebreaks[evs[i].setIndex] = evs[i].tiebreak.slice();
        break;
      }
      default:
        break;
    }
  }

  _decision(e, game) {
    const d = e.decision;
    if (e.rallyLength > this.longestRally) this.longestRally = e.rallyLength;
    if (game && game.mode === 'rally') return;
    const srv = e.server === FAR ? FAR : NEAR;
    const S = this[srv];
    // a first serve decided without its speed event (an ace, a fault): it was served all the same
    if (e.serveNumber === 1 && !this._firstSeen && (d.type === 'fault' || d.reason === 'ace')) {
      S.firstServes++;
      this._firstSeen = true;
    }
    if (e.serveNumber === 1 && d.type === 'fault') S.firstFaults++;
    if (e.serveNumber === 1 && d.type === 'let' && S.firstServes > 0) S.firstServes--; // replayed
    if (d.type !== 'point') return;
    const w = d.winner === FAR ? FAR : NEAR;
    const l = w === NEAR ? FAR : NEAR;
    const W = this[w];
    const L = this[l];
    W.points++;
    if (d.reason === 'ace') W.aces++;
    else if (d.reason === 'winner') W.winners++;
    else if (d.reason === 'double-fault') S.doubleFaults++;
    if (!NOT_ERRORS.has(d.reason)) {
      L.errors++;
      // the ball the loser missed was the winner's last shot
      const incoming = kmh(w === NEAR ? this._paceNear : this._paceFar);
      if (!(ERRORS_THAT_CAN_BE_FORCED.has(d.reason) && incoming >= FORCED_KMH)) L.unforced++;
    }
    // on serve
    if (e.serveNumber === 2) {
      S.secondPts++;
      if (w === srv) S.secondWon++;
    } else {
      S.firstPts++;
      if (w === srv) S.firstWon++;
    }
    // a break point: the receiver's chance
    if (this._bp) {
      const R = srv === NEAR ? this.far : this.near;
      R.bpChances++;
      if (w !== srv) R.bpWon++;
    }
    this._bp = false;
    // at the net
    if (this._netNear) {
      this.near.netPts++;
      if (w === NEAR) this.near.netWon++;
    }
    if (this._netFar) {
      this.far.netPts++;
      if (w === FAR) this.far.netWon++;
    }
    this._newPoint();
  }

  // First serves in, as a percentage string ('–' before any).
  firstInText(side) {
    const s = this[side];
    return pctText(Math.max(0, s.firstServes - s.firstFaults), s.firstServes);
  }

  // The end screen's comparison rows: [label, near, far, better, nearBar,
  // farBar] where near / far are what is shown, better 'high' | 'low' |
  // 'none' (which one is highlighted) and the bars are numbers on one scale
  // (a percentage, or a count). Rows nobody has a number for (no net
  // points, no break points) are left out.
  rows({ full = true } = {}) {
    const n = this.near;
    const f = this.far;
    const firstIn = (s) => Math.max(0, s.firstServes - s.firstFaults);
    const out = [];
    const count = (label, key, better = 'high') => out.push([label, n[key], f[key], better, n[key], f[key]]);
    const ratio = (label, won, of, asPct) => {
      if (!(n[of] > 0 || f[of] > 0)) return;
      const t = asPct ? pctText : ratioText;
      out.push([label, t(n[won], n[of]), t(f[won], f[of]), 'high', pct(n[won], n[of]) ?? 0, pct(f[won], f[of]) ?? 0]);
    };
    if (full) count('Total points won', 'points');
    count('Aces', 'aces');
    if (full) count('Double faults', 'doubleFaults', 'low');
    out.push(['1st serve in', this.firstInText(NEAR), this.firstInText(FAR), 'high', pct(firstIn(n), n.firstServes) ?? 0, pct(firstIn(f), f.firstServes) ?? 0]);
    if (full) {
      ratio('Won on 1st serve', 'firstWon', 'firstPts', true);
      ratio('Won on 2nd serve', 'secondWon', 'secondPts', true);
    }
    count('Winners', 'winners');
    count('Unforced errors', 'unforced', 'low');
    ratio('Break points won', 'bpWon', 'bpChances', false);
    if (full) {
      ratio('Net points won', 'netWon', 'netPts', false);
      const c = this.challenges;
      if (c.near.made + c.far.made > 0) out.push(['Challenges won', ratioText(c.near.won, c.near.made), ratioText(c.far.won, c.far.made), 'high', pct(c.near.won, c.near.made) ?? 0, pct(c.far.won, c.far.made) ?? 0]);
      const k = (v) => (v > 0 ? Math.round(v) : '–');
      out.push(['Fastest serve (km/h)', k(n.fastest), k(f.fastest), 'high', n.fastest, f.fastest]);
    }
    // nothing on either side: no row
    return out.filter((r) => !(r[1] === '–' && r[2] === '–'));
  }
}
