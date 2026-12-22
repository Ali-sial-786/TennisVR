// The ball-machine drill and the practice targets (round 6,
// docs/dev/reports/coach-and-drills.md). A relaxed way to learn: no score
// to lose, no faults, a machine at the far baseline feeding a steady ball
// in a pattern you choose, and lit targets on the far court to aim at.
//
//   feeds    the machine (DRILL.machine, at the far baseline's centre)
//            launches each ball through the real flight model (shotSolver)
//            to bounce where the pattern says: forehands, backhands,
//            alternating, random, approach + volley (a short ball, then
//            one at you to volley), lobs to smash. A new ball every
//            `interval` s (slow / medium / fast), never sooner than `gap` s
//            after the last one was decided (one ball in play at a time),
//            at the speed's pace.
//   targets  three zones on the far court, one lit at a time, the lit one
//            changing every `every` balls: deep cross, deep line and short
//            angle, placed by the side you hit from (the feed's side). On
//            Easy, where the swing gives the direction and its speed the
//            depth, they sit where a swing can put the ball (zonesFor);
//            Easy's depth in a drill spans more (EASY_DRILL_AIM): a gentle
//            swing lands short, a full one deep, so the short angle is a
//            matter of a soft cross swing.
//   scoring  your return's first bounce: in the lit zone, POINTS.target x
//            the streak multiplier (STREAK: 1, 1, 2, 2, 3, 3, 4 ...); in
//            the court elsewhere POINTS.inCourt; out, in the net or no
//            return: nothing, and the streak starts again. A round is
//            DRILL.balls balls; then a summary (hit %, targets, best streak,
//            your average pace) and the personal best per pattern and speed
//            (round 9 final: bestKey, 'forehand/slow'; main.js
//            keeps it, settings.js saveJSON).
//   serve    Serve practice gets the same targets in the service box you
//            serve to: wide, body, T (serveZones), the same scoring.
//
// Pure logic: no DOM, no three.js scene, no clock; the feeds draw from the
// drill's own seeded generator (a seeded run repeats). The game
// (src/game/game.js, mode 'drill' and 'serve') calls it; the presenter draws
// its state (src/world/drillTargets.js, ballMachine.js, src/ui/drillCounter.js).
import * as THREE from 'three';
import { COURT, rpm, radPerSec } from '../core/constants.js';
import { solveShot, solveShotByClearance } from '../physics/shotSolver.js';
import { serviceBox } from './referee.js';
import { ASSIST } from './assist.js';

const HL = COURT.halfLength;
const HS = COURT.singlesHalf;

export const DRILL = Object.freeze({
  balls: 20, // a round
  every: 3, // balls before the lit target changes
  interval: Object.freeze({ slow: 5.0, medium: 4.0, fast: 3.2 }), // s from one feed to the next ...
  gap: 0.8, // ... and at least this long after the last ball was decided
  firstFeed: 3.0, // s after you are in place before the first ball (the first time a session, the instruction shows meanwhile: presenter DRILL_INTRO)
  afterRecentre: 1.0, // s after a re-centre (A / X) before the next ball: the fade is over and you are set
  // Approach + volley: the ball to volley comes only once you have moved up
  // (your head inside this many m from the net: about the service line, 6.4 m);
  // from further back the machine feeds another approach ball and the game
  // says "Move up to the net" (round 6 review)
  volleyFrom: 7.0,
  // a feed never aims closer to a sideline or the baseline than this (m): a
  // ball you could not play that lands out would be nobody's
  feedInside: 0.4,
  pace: Object.freeze({ slow: 0.85, medium: 1.0, fast: 1.18 }), // x each pattern's speed (approach, volley; a ground ball goes by FEEDS.ground.bySpeed)
  // the machine: at the far baseline, its mouth this high
  machine: Object.freeze({ x: 0, z: -(HL + 0.8), mouthY: 1.0 }),
  points: Object.freeze({ target: 10, inCourt: 2 }),
  streak: Object.freeze([1, 1, 2, 2, 3, 3, 4]), // the multiplier by the streak's length (1-based; the last repeats)
  zoneNames: Object.freeze(['deep cross', 'deep line', 'short angle']),
  serveNames: Object.freeze(['wide', 'body', 'T']),
});

// The feeds per pattern: where the ball bounces on your side (x across from
// your hitting spot's side: + your forehand; z m from the net), its speed
// (m/s, at medium) and topspin (rpm); `lob` a clearance instead of a speed.
//
// Round 9 (docs/dev/reports/playability.md "The ball machine"): a ground
// feed of `speed` m/s cannot reach its bounce 21 m from the machine (the
// solver had no solution at 14-17 m/s: every slow and medium ground ball fell
// back to a 1 m net clearance, ~93 km/h, 0.31 s from its bounce to your
// hitting spot; fast's 20 m/s did solve, as a 2.2 m-high loop: Fast was the
// slowest). The approach ball and the ball to volley the same (volley: slow
// and medium ~100 km/h knee-high, fast 64). Each is now solved by its net
// clearance per speed (`bySpeed`, and the ground ball's bounce): ground slow
// ~73 km/h bouncing 1.2 m shorter, ~0.53 s from its bounce to your hitting
// spot (was 0.31), medium ~82, fast ~94; approach 61 / 64 / 68 km/h; volley
// 82 / 90 / 100 km/h, reaching you at 1.14 / 0.96 / 0.80 m.
//
// Round 9 final pass (review): slow was then the HIGHEST ball (1.52 m at
// your hitting plane, taken ~1.33 m: chest / shoulder) on the fallback
// strugglers are sent to. Now slow and medium bounce shorter with a lower
// clearance and less topspin (a softer ball), so the ball has peaked and
// falls through a comfortable 0.9-1.15 m all the way from z 11.55 to 12.5
// (where you take it from the drill's spot, 12.9, standing still): slow
// ~76 km/h, 1.14 / 1.05 / 0.90 m at z 11.55 / 12.0 / 12.5, 0.59 s from its
// bounce to 11.55; medium ~86 km/h, 1.09 / 1.05 / 0.99 m, 0.48 s; fast
// unchanged (94 km/h, 1.03 / 1.10 m at 11.55 / 12.3, 0.31 s). A
// random ball never bounces shorter than `minZ` (its second bounce stays
// behind you). The approach ball (Approach + volley) bounced twice before a
// player still at the baseline (its second bounce at z 11.8-12.0: nothing to
// hit without Auto-move, which carries you up after your approach shot): it
// now bounces `back` m in front of where you stand, between `z` and `zMax`
// (at the baseline: 5.8, its second bounce behind you at ~13.4; moved up:
// 4.6, as before). The lob's height goes with the Speed (bySpeed).
export const FEEDS = Object.freeze({
  ground: Object.freeze({
    x: 1.6,
    z: 8.2,
    speed: 17,
    topspin: 1100,
    minZ: 5.6,
    bySpeed: Object.freeze({ slow: Object.freeze({ z: 6.75, clear: 1.1, topspin: 300 }), medium: Object.freeze({ z: 6.75, clear: 0.8, topspin: 900 }), fast: Object.freeze({ z: 8.2, clear: 0.95 }) }),
  }),
  approach: Object.freeze({ x: 1.2, z: 4.6, zMax: 5.8, back: 6.5, speed: 13, topspin: 600, bySpeed: Object.freeze({ slow: Object.freeze({ clear: 1.4 }), medium: Object.freeze({ clear: 1.0 }), fast: Object.freeze({ clear: 0.7 }) }) }),
  // aimed past you, chest high, to your forehand
  volley: Object.freeze({ side: 0.6, ahead: 2.6, speed: 15, topspin: 300, bySpeed: Object.freeze({ slow: Object.freeze({ clear: 1.2 }), medium: Object.freeze({ clear: 0.9 }), fast: Object.freeze({ clear: 0.6 }) }) }),
  lob: Object.freeze({ x: 0.9, z: 8.6, clearance: 4.2, topspin: 900, bySpeed: Object.freeze({ slow: Object.freeze({ clear: 4.6 }), medium: Object.freeze({ clear: 4.2 }), fast: Object.freeze({ clear: 3.5 }) }) }),
});

export const PATTERNS = Object.freeze(['forehand', 'backhand', 'alternate', 'random', 'volley', 'lob']);
export const SPEEDS = Object.freeze(['slow', 'medium', 'fast']);
// (round 9 final) the personal bests' storage: per pattern and speed under a new key (the old
// per-pattern bests were set on other feeds: dropped, main.js); bestKey('forehand', 'slow') = 'forehand/slow'
export const DRILL_BEST_KEY = 'tennisvr.drillBest.v2';
export const bestKey = (pattern, speed) => `${pattern}/${speed}`;
// A stored bests object, validated: {key: score} for known pattern / speed keys only
export function loadBests(stored) {
  const out = {};
  if (!stored || typeof stored !== 'object') return out;
  for (const p of PATTERNS) {
    for (const s of SPEEDS) {
      const k = bestKey(p, s);
      const v = stored[k];
      if (Number.isFinite(v) && v > 0) out[k] = Math.min(1e6, Math.round(v));
    }
  }
  return out;
}

// Easy's aim in a drill: the same rules (the swing's direction, pace from
// its speed), its depth over a wider span so a target's depth is a matter
// of the swing too (ASSIST.easy.aim: 4.0-2.0 m inside the baseline for 2-12
// m/s; here 6.2-1.8 m for 3-16 m/s).
export const EASY_DRILL_AIM = Object.freeze({ depth: Object.freeze([6.2, 1.8]), swing: Object.freeze([3, 16]) });
let _easyDrill = null;
export function drillAssistCfg(cfg) {
  if (cfg !== ASSIST.easy) return cfg;
  if (!_easyDrill) _easyDrill = Object.freeze({ ...ASSIST.easy, aim: Object.freeze({ ...ASSIST.easy.aim, ...EASY_DRILL_AIM }) });
  return _easyDrill;
}

// The three zones for a return hit from side s (+1: the right of the court
// as you face the net), into out[i] = {x0, z0, x1, z1} (far court, z < 0).
// Deep cross and deep line split the back of the court; the short angle is
// the cross side short of them, toward the sideline.
export const ZONES = Object.freeze({ deepFrom: -(HL - 0.15), deepTo: -7.0, centre: 0.3, edge: HS - 0.15, shortFrom: -8.2, shortTo: -4.4, shortIn: 1.1 });
export function zonesFor(s, out) {
  const Z = ZONES;
  // cross: the other side of the centre from where you hit; the deep zones
  // reach just past the service line (a gentle Easy swing lands ~5 m inside
  // the baseline), the short angle overlaps the cross one's front (only one is lit)
  setZone(out[0], -s * Z.edge, Z.deepFrom, -s * Z.centre, Z.deepTo);
  setZone(out[1], s * Z.centre, Z.deepFrom, s * Z.edge, Z.deepTo);
  setZone(out[2], -s * Z.edge, Z.shortFrom, -s * Z.shortIn, Z.shortTo);
  return out;
}

// Serve practice: wide, body and T in the box you serve to (server NEAR).
export function serveZones(serveSide, out) {
  const b = serviceBox('near', serveSide);
  const z0 = b.zMin; // the service line (far side: z < 0)
  const z1 = b.zMin + 3.4;
  // the box's outer edge is the singles sideline; the centre line is x = 0
  const outer = Math.abs(b.xMin) > Math.abs(b.xMax) ? b.xMin : b.xMax;
  const s = Math.sign(outer);
  setZone(out[0], s * 2.75, z0, outer, z1); // wide
  setZone(out[1], s * 1.3, z0, s * 2.75, z1); // body
  setZone(out[2], 0, z0, s * 1.3, z1); // T
  return out;
}

function setZone(z, xa, za, xb, zb) {
  z.x0 = Math.min(xa, xb);
  z.x1 = Math.max(xa, xb);
  z.z0 = Math.min(za, zb);
  z.z1 = Math.max(za, zb);
}

export const inZone = (z, x, zz) => x >= z.x0 && x <= z.x1 && zz >= z.z0 && zz <= z.z1;

// mulberry32, the drill's own (the game's rng stays the game's)
function makeRng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mkZone = () => ({ x0: 0, z0: 0, x1: 0, z1: 0 });

export class Drill {
  // opts: {seed, pattern, speed, hand ('right' | 'left')}
  constructor(opts = {}) {
    this.seed = opts.seed ?? 7;
    this.rng = makeRng((this.seed ^ 0x2c1b3c6d) >>> 0);
    this.pattern = PATTERNS.includes(opts.pattern) ? opts.pattern : 'forehand';
    this.speed = SPEEDS.includes(opts.speed) ? opts.speed : 'slow';
    this.hand = opts.hand === 'left' ? 'left' : 'right';
    this.zones = [mkZone(), mkZone(), mkZone()];
    this.best = {}; // personal best per pattern and speed (bestKey; main.js loads and saves it)
    this.version = 0; // bumps on any change the views show
    this._from = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._feed = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3(), kind: 'ground', side: 1 };
    this.reset();
  }

  // A new round (same pattern and speed). serving: Serve practice (the box's
  // targets), else the ball machine's.
  reset(serving = false) {
    this.fed = 0; // balls fed this round
    this.done = 0; // ... and decided
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.targets = 0; // lit zones hit
    this.inCourt = 0; // returns that landed in (the lit zone included)
    this.returned = 0; // balls you touched
    this.paceSum = 0; // km/h of your returns that landed (in or out) ...
    this.paceN = 0; // ... and how many
    this.active = 0; // the lit zone's index
    this.side = 1; // the side the current ball is played from (zones follow it)
    this.lastResult = null; // {kind: 'target' | 'in' | 'out' | 'net' | 'miss', points, mult, x, z}
    this.pending = false; // a fed ball not yet decided
    this.over = false;
    this.newBest = false;
    this.serveSide = 'deuce';
    this.moveUp = false; // the last feed was an approach ball in a volley's place: move up to the net (the game says so)
    // the targets as the first ball will show them (round 6 review: Serve
    // practice's boxes and names stayed up until the machine's first feed)
    this.serving = !!serving;
    this.active = (this.seed & 1) % 3;
    if (this.serving) serveZones(this.serveSide, this.zones);
    else {
      this.side = (this.pattern === 'backhand' ? -1 : 1) * (this.hand === 'left' ? -1 : 1);
      zonesFor(this.side, this.zones);
    }
    this.version++;
  }

  // Is the next ball of the pattern the one to volley?
  get volleyNext() {
    return this.pattern === 'volley' && this.fed % 2 === 1;
  }

  configure({ pattern, speed, hand } = {}) {
    let changed = false;
    if (pattern !== undefined && PATTERNS.includes(pattern) && pattern !== this.pattern) {
      this.pattern = pattern;
      changed = true;
    }
    if (speed !== undefined && SPEEDS.includes(speed) && speed !== this.speed) {
      this.speed = speed;
      changed = true;
    }
    if (hand !== undefined) this.hand = hand === 'left' ? 'left' : 'right';
    return changed;
  }

  // (round 9 final) a personal best's key: per pattern AND speed ('forehand/slow'; the feeds changed with the speed)
  get bestKey() {
    return bestKey(this.pattern, this.speed);
  }

  // the personal best for this pattern and speed (0: none yet)
  get bestNow() {
    return this.best[this.bestKey] || 0;
  }

  get interval() {
    return DRILL.interval[this.speed];
  }

  get multiplier() {
    const S = DRILL.streak;
    return S[Math.min(S.length - 1, Math.max(0, this.streak - 1))];
  }

  get zoneName() {
    return this.serving ? DRILL.serveNames[this.active] : DRILL.zoneNames[this.active];
  }

  // The centre of the lit zone (a competent player's aim point: tests, RobotHuman's aimAt).
  aimPoint(out = new THREE.Vector3()) {
    const z = this.zones[this.active];
    return out.set((z.x0 + z.x1) / 2, 0, (z.z0 + z.z1) / 2);
  }

  // The next ball: what kind, from which side, and its launch from the
  // machine (solved through the flight model) into this._feed. player: your
  // head (world); surface: the court's. Returns the feed (reused object).
  nextFeed(player, surface) {
    const r = this.rng;
    const hs = this.hand === 'left' ? -1 : 1;
    const n = this.fed;
    let kind = 'ground';
    let side = 1; // +1 your forehand, -1 your backhand
    switch (this.pattern) {
      case 'backhand':
        side = -1;
        break;
      case 'alternate':
        side = n % 2 === 0 ? 1 : -1;
        break;
      case 'random':
        side = r() < 0.5 ? 1 : -1;
        break;
      case 'volley':
        // the ball to volley once you have moved up; from further back another approach ball
        kind = n % 2 === 0 || player.z > DRILL.volleyFrom ? 'approach' : 'volley';
        break;
      case 'lob':
        kind = 'lob';
        break;
      default:
        break;
    }
    // the lit zone: changes every DRILL.every balls (in order: deep cross, deep line, short angle)
    if (n % DRILL.every === 0) this.active = (Math.floor(n / DRILL.every) + (this.seed & 1)) % 3;
    const courtSide = side * hs; // + is the court's right as you face the net
    const pace = DRILL.pace[this.speed];
    const from = this._from.set(DRILL.machine.x, DRILL.machine.mouthY, DRILL.machine.z);
    const t = this._target;
    const F = this._feed;
    const jitter = this.pattern === 'random' ? (r() - 0.5) * 1.2 : (r() - 0.5) * 0.4;
    let sol = null;
    if (kind === 'ground' || kind === 'approach') {
      const G = kind === 'ground' ? FEEDS.ground : FEEDS.approach;
      const B = G.bySpeed[this.speed]; // (round 9: by its clearance, see FEEDS)
      let z = (B.z || G.z) + (this.pattern === 'random' ? (r() - 0.5) * 2 : 0);
      if (kind === 'ground') z = Math.max(G.minZ, z);
      else z = Math.min(G.zMax, Math.max(G.z, player.z - G.back)); // (final pass: in front of where you stand)
      t.set(courtSide * G.x + jitter, 0, z);
      const spin = radPerSec(B.topspin || G.topspin);
      sol = solveShotByClearance({ from, target: t, clearance: B.clear, topspin: spin, surface }) || solveShot({ from, target: t, speed: G.speed * pace, topspin: spin, surface });
    } else if (kind === 'volley') {
      const V = FEEDS.volley;
      // past you, to your forehand, bouncing behind you: a ball to volley
      // (inside the singles court: with you out wide it would land out)
      const lim = HS - DRILL.feedInside;
      t.set(Math.max(-lim, Math.min(lim, player.x + hs * V.side + jitter * 0.5)), 0, Math.min(HL - 0.5, player.z + V.ahead));
      sol = solveShotByClearance({ from, target: t, clearance: V.bySpeed[this.speed].clear, topspin: radPerSec(V.topspin), surface }) || solveShot({ from, target: t, speed: V.speed * pace, topspin: radPerSec(V.topspin), surface, loft: 'low' });
    } else {
      const L = FEEDS.lob;
      t.set(hs * L.x + jitter, 0, L.z);
      sol = solveShotByClearance({ from, target: t, clearance: L.bySpeed[this.speed].clear, topspin: radPerSec(L.topspin), surface }) || solveShotByClearance({ from, target: t, clearance: L.clearance, topspin: radPerSec(L.topspin), surface });
    }
    if (!sol) {
      // (never seen: a plain loop to the middle)
      t.set(0, 0, 8);
      sol = solveShotByClearance({ from, target: t, clearance: 1.2, topspin: radPerSec(800), surface });
    }
    F.position.copy(from);
    F.velocity.copy(sol.velocity);
    F.spin.copy(sol.spin);
    F.kind = kind;
    F.side = courtSide;
    this.moveUp = this.pattern === 'volley' && n % 2 === 1 && kind === 'approach';
    // the zones follow the side you play this ball from (a volley: your forehand's)
    this.side = kind === 'volley' ? hs : courtSide;
    this.serving = false;
    zonesFor(this.side, this.zones);
    this.fed++;
    this.pending = true;
    this.version++;
    return F;
  }

  // Serve practice: the zones of the box you serve to (a new set each serve,
  // the lit one changing every DRILL.every serves).
  serveReady(serveSide, n) {
    this.serving = true;
    this.serveSide = serveSide;
    if (n % DRILL.every === 0) this.active = (Math.floor(n / DRILL.every) + (this.seed & 1)) % 3;
    serveZones(serveSide, this.zones);
    this.version++;
  }

  // Your ball's first bounce (x, z) beyond the net: in (the court, or the
  // box for a serve) or not; kmh its speed off your racket. Returns the result.
  land(x, z, inCourt, kmh) {
    let kind = 'out';
    let points = 0;
    let mult = 1;
    if (inCourt) {
      this.inCourt++;
      if (inZone(this.zones[this.active], x, z)) {
        kind = 'target';
        this.streak++;
        this.targets++;
        if (this.streak > this.bestStreak) this.bestStreak = this.streak;
        mult = this.multiplier;
        points = DRILL.points.target * mult;
      } else {
        kind = 'in';
        this.streak = 0;
        points = DRILL.points.inCourt;
      }
    } else this.streak = 0;
    this.score += points;
    if (Number.isFinite(kmh) && kmh > 0) {
      this.paceSum += kmh;
      this.paceN++;
    }
    this.lastResult = { kind, points, mult, x, z, zone: this.active };
    this.version++;
    return this.lastResult;
  }

  // You touched the ball (a return; its landing comes later through land()).
  touched() {
    this.returned++;
  }

  // The fed ball went out or into the net without you touching it: it is
  // nobody's (no score, the streak stands) and the machine feeds another in
  // its place (it does not count toward the round).
  voidBall() {
    if (!this.pending) return;
    this.pending = false;
    this.fed = Math.max(this.done, this.fed - 1);
    this.version++;
  }

  // A fed ball is decided (scored by land(), or not: kind 'miss' (no return),
  // 'net' or 'out' (your return never bounced in the far court)).
  // Returns true when that was the round's last ball.
  decided(scored, kind = 'miss') {
    if (!this.pending) return this.over;
    this.pending = false;
    if (!scored) {
      this.streak = 0;
      this.lastResult = { kind: kind === 'net' || kind === 'out' ? kind : 'miss', points: 0, mult: 1, x: 0, z: 0, zone: this.active };
    }
    this.done++;
    if (this.done >= DRILL.balls) {
      this.over = true;
      const key = this.bestKey;
      if (this.score > (this.best[key] || 0)) {
        this.best[key] = this.score;
        this.newBest = true;
      }
    }
    this.version++;
    return this.over;
  }

  // The round's summary (the card).
  summary() {
    const n = Math.max(1, this.done);
    return {
      score: this.score,
      targets: this.targets,
      balls: this.done,
      hitPct: Math.round((100 * this.inCourt) / n),
      bestStreak: this.bestStreak,
      paceKmh: this.paceN > 0 ? Math.round(this.paceSum / this.paceN) : 0,
      best: this.bestNow,
      newBest: this.newBest,
    };
  }
}

// rpm for the views' text (exported so nothing re-derives it)
export const feedRpm = (v) => Math.round(rpm(v));
