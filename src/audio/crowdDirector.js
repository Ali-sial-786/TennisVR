// The crowd as a director would mix it (polish pass 2). Pure logic: it reads
// how a point went and what the moment is, and says which of the crowd's
// banks play, how loud, from which stand and when; GameAudio plays the plan
// (crowdPlan) as buffer sources into the existing stand buses (nothing is
// built per reaction; delays are start times, never timers).
//
//   point(ctx)   the reaction to a point that is over, graded by the point:
//                - an ordinary point: polite applause (a little more for a
//                  game);
//                - a winner or an ace: good applause; off a long rally (>=
//                  CROWD.longRally shots) a loud cheer with whoops;
//                - a long rally lost to an error: a groan, then applause for
//                  the rally;
//                - a double fault, or a ball that clipped the tape and fell
//                  back: a groan and a ripple of applause;
//                - a let-cord winner (clipped the tape and dribbled over): a
//                  gasp, then applause;
//                - a ball out by a few centimetres: a quiet "ooh" first;
//                - the end of a set or the match: the big applause with
//                  whoops, a second wave from the other stand (a sustained
//                  ovation) and rhythmic clapping that falls into step.
//                Never the same pattern twice in a row: GameAudio's bank
//                picks never repeat a variant, and a plan whose stands and
//                banks match the last one's is played from the other stands.
//   shot(n)      the rally's tension (0..1): the hushed murmur rises after
//                CROWD.tensionFrom shots (GameAudio.tension).
//   stretch()    a lunging get (the CPU at full stretch, deep in a rally):
//                a collective intake (the gasp, quiet), once a point.
//   idle(dt, between)  between points, the living murmur: now and then one
//                person in one stand (a few claps, a cough, a distant
//                shout), CROWD.idle s apart, never the same kind and stand
//                twice in a row; nothing while a ball is in play.
// Everything ducks under the umpire (GameAudio: the crowd bus's duck), and
// the hush before a set or match point serve is deeper (hushDeep).
// Allocation-free after construction (one plan object, reused).
import { makeRng } from './synth.js';

// (feel pass) The stands' voices, linear (audio.js crowd() uses them too): "ooh" was 11 dB and the groan 9 dB under
// the normal applause (1 s RMS), hardly heard; both about 4.5 dB up. A gasp is a breath, not a vowel: it was at -23 dBFS, hardly there; 8 dB up.
export const VOCAL_GAIN = Object.freeze({ groan: 0.57, ooh: 0.62, gasp: 0.78 });
export const CROWD = Object.freeze({
  longRally: 9, // shots: a long rally
  tensionFrom: 5, // shots after which the murmur rises (the 6th on)
  tensionSpan: 8, // ... to its top this many shots later
  nearMissM: 0.12, // m out: "ooh"
  idle: Object.freeze([2.5, 5.5]), // s between two isolated sounds in the stands
  idleKinds: Object.freeze(['stand.clap', 'stand.clap', 'stand.cough', 'stand.shout']),
  stretchFrom: 3, // shots: a lunging get this deep in a rally draws the intake
});

const MAX_LAYERS = 6;

export class CrowdDirector {
  constructor(seed = 7) {
    this.rng = makeRng(seed >>> 0 || 7);
    this.plan = { n: 0, layers: [], pattern: '' };
    for (let i = 0; i < MAX_LAYERS; i++) this.plan.layers.push({ name: '', gain: 0, delay: 0, side: 0, rate: 1 });
    this._idleT = 3;
    this._lastIdle = '';
    this._lastSide = 0;
    this._intake = false; // the intake was drawn this point
    this.counts = { points: 0, idle: 0, intakes: 0 };
  }

  _layer(name, gain, delay = 0, side = -1) {
    const p = this.plan;
    if (p.n >= MAX_LAYERS) return;
    const L = p.layers[p.n++];
    L.name = name;
    L.gain = gain;
    L.delay = delay;
    L.side = side < 0 ? (this.rng() < 0.5 ? 0 : 1) : side;
    L.rate = 1 + 0.03 * this.rng.sym();
  }

  // ctx: {kind: the game's crowd kind ('applause' | 'bigApplause' | 'groan'),
  // level 0..1 (the game's excitement), reason ('ace' | 'winner' | 'out' |
  // 'net' | 'double-fault' | ...), rally (shots), end ('' | 'game' | 'set' |
  // 'match'), netCord (the deciding ball clipped the tape, went over and won
  // its hitter the point), tapeFell (it clipped the tape and fell back: the
  // point's end), margin (m inside the line, - out; null)}.
  // Returns the plan {n, layers: [{name, gain, delay, side, rate}]} (reused).
  point(ctx) {
    const p = this.plan;
    p.n = 0;
    this._intake = false;
    this.counts.points++;
    const lv = Number.isFinite(ctx.level) ? Math.max(0, Math.min(1, ctx.level)) : 0.5;
    const rally = ctx.rally || 0;
    const long = rally >= CROWD.longRally;
    const winner = ctx.reason === 'ace' || ctx.reason === 'winner' || ctx.reason === 'service-winner';
    const m = Number.isFinite(ctx.margin) ? ctx.margin : null;
    const nearMiss = m !== null && m < 0 && -m <= CROWD.nearMissM;
    if (nearMiss) this._layer('vocal.ooh', ooh(0.5 + 0.4 * (1 + m / CROWD.nearMissM)));
    const side = this.rng() < 0.5 ? 0 : 1;
    if (ctx.end === 'match' || ctx.end === 'set') {
      // the ovation: the big applause, whoops over it, a second wave from the other stands, then rhythmic clapping
      this._layer('applause.big', big(1), 0, side);
      this._layer('vocal.whoops', 0.55, 0.35, 1 - side);
      this._layer('applause.big', big(0.7) * 0.8, 2.1, 1 - side);
      this._layer('applause.rhythm', ctx.end === 'match' ? 1 : 0.75, 3.6, side);
    } else if (ctx.reason === 'double-fault' || ctx.tapeFell) {
      this._layer('vocal.groan', groan(0.5));
      this._layer('applause.polite', polite(0.15), 0.8);
    } else if (ctx.netCord) {
      this._layer('vocal.gasp', gasp(0.6));
      this._layer('applause.good', good(0.45), 0.4);
    } else if (winner && long) {
      this._layer('applause.big', big(Math.max(0.8, lv)), 0, side);
      this._layer('vocal.whoops', 0.5, 0.3, 1 - side);
    } else if (long && (ctx.reason === 'out' || ctx.reason === 'net')) {
      this._layer('vocal.groan', groan(Math.min(0.8, 0.4 + 0.03 * rally)));
      this._layer('applause.good', good(lv), 0.5);
    } else if (winner || ctx.kind === 'bigApplause') {
      this._layer(ctx.kind === 'bigApplause' ? 'applause.big' : 'applause.good', ctx.kind === 'bigApplause' ? big(lv) : good(Math.max(0.5, lv)));
    } else if (ctx.kind === 'groan') {
      this._layer('vocal.groan', groan(0.45));
      this._layer('applause.polite', polite(0.15), 0.8);
    } else if (ctx.end === 'game' || lv >= 0.4) this._layer('applause.good', good(lv));
    else this._layer('applause.polite', polite(lv));
    return p;
  }

  // The rally's tension after shot n (0..1).
  shot(n) {
    return Math.max(0, Math.min(1, (n - CROWD.tensionFrom) / CROWD.tensionSpan));
  }

  // A lunging get at shot n of the rally: the intake's level, or 0 (once a point).
  stretch(n) {
    if (this._intake || n < CROWD.stretchFrom) return 0;
    this._intake = true;
    this.counts.intakes++;
    return 0.28;
  }

  // A new point starts (the serve): the intake may come again.
  serve() {
    this._intake = false;
  }

  // dt s of time between points (between: no ball in play). Returns the
  // plan with one layer when one person in the stands makes a sound now,
  // else null.
  idle(dt, between) {
    if (!between) {
      this._idleT = Math.max(this._idleT, 1.5); // (a moment's quiet after a rally before the first one)
      return null;
    }
    this._idleT -= dt;
    if (this._idleT > 0) return null;
    const I = CROWD.idle;
    this._idleT = I[0] + (I[1] - I[0]) * this.rng();
    const K = CROWD.idleKinds;
    let name = K[this.rng.int(K.length)];
    let side = this.rng() < 0.5 ? 0 : 1;
    if (name === this._lastIdle && side === this._lastSide) side = 1 - side; // (never the same kind from the same stand twice running)
    this._lastIdle = name;
    this._lastSide = side;
    const p = this.plan;
    p.n = 0;
    this._layer(name, name === 'stand.shout' ? 0.28 : name === 'stand.cough' ? 0.3 : 0.35, 0, side); // (a few dB over the murmur: from offline renders)
    this.counts.idle++;
    return p;
  }
}

// the crowd's reaction gains by bank, from GameAudio.crowd's (unchanged levels)
const polite = (lv) => 0.8 + 0.5 * lv;
const good = (lv) => 0.75 + 0.4 * lv;
const big = (lv) => 0.85 + 0.15 * lv;
const groan = (lv) => VOCAL_GAIN.groan * (0.55 + 0.6 * lv);
const ooh = (lv) => VOCAL_GAIN.ooh * (0.55 + 0.6 * lv);
const gasp = (lv) => VOCAL_GAIN.gasp * (0.55 + 0.6 * lv);
