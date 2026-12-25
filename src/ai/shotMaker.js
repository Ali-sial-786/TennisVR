// Shot selection and execution for the computer player.
//
//  1. chooseIntent: what a player of this level would try from here - kind of
//     shot (neutral rally ball, attack, defend, pass, lob, drop shot, volley,
//     overhead, return of serve, practice feed), target (direction + depth +
//     margin from the lines), pace and spin drawn from the profile.
//  2. solveIntent: the launch that does it, from the real flight model
//     (shotSolver), checked against the profile's ranges, with fallbacks to
//     safer shots so there is always a physically real answer.
//  3. executeShot: execution error added to direction, elevation, speed and
//     spin before the ball is launched, with standard deviations that grow
//     with pressure (pace of the incoming ball, lunging, hitting on the run,
//     late preparation, awkward height, going for too much). Misses are
//     therefore real balls that fly long, wide or into the net.
// Serves (chooseServe / solveServe) and the cooperative practice ball
// (coopIntent) live here too. Everything runs on events (a few solver calls),
// never per frame. The solves also exist as resumable generators
// (solveIntentSteps, solveServeSteps on a shotSolver solve context) so the
// player can spread one over several frames with a SolveJob; the plain
// functions run the same generators to the end, with identical results.
import * as THREE from 'three';
import { COURT, NEAR, FAR, other, zSign, mps, radPerSec } from '../core/constants.js';
import { hittingSideOf } from '../character/strokeSpec.js';
import { solveShotSteps, solveShotByClearanceSteps, makeSolveContext, runSolve } from '../physics/shotSolver.js';
import { Predictor, makePrediction, crossTime, sampleAt, firstBounce } from '../physics/ballSim.js';
import { spinVector, spinComponents } from '../physics/flight.js';
import { serviceBox } from '../game/referee.js';
import { gauss, drawPair, uniformPair, pickIndex } from './random.js';
import { COOPERATIVE, FEEDING, RELIEF } from './profiles.js';
import { netYaw } from './tactics.js';
import { hypot2, hypot3 } from '../physics/hypot.js';

const DEG = Math.PI / 180;
const HALF = COURT.singlesHalf;

export function makeIntent() {
  return {
    kind: 'neutral',
    stroke: 'forehand',
    target: new THREE.Vector3(),
    speed: 30, // m/s
    topspin: 0, // rad/s (negative = backspin)
    sidespin: 0,
    gyro: 0,
    minClear: 0.3,
    maxClear: 2.5,
    clearance: null, // when set: solve by clearance instead of speed
    margin: 1.5, // m from the nearest line of the target
    meanSpeed: 30, // the profile's mean for this stroke (m/s)
    serve: false,
    netRush: false,
    press: 0, // extra execution pressure of this kind of shot (a pass threads a narrow gap)
    build: '', // constructing the point (prof.construct): 'angle', 'open' or ''
    boost: 1, // pace this shot chose above the player's normal ball (attack, approach, risk: x), for AMBITION
    zone: new THREE.Vector3(), // cooperative: where the partner should meet the ball
    serveType: 'flat',
    serveDir: 0,
    err: null, // serve: execution error table
  };
}

// Situation of a shot, filled in by the player before chooseIntent (one per
// player, reused).
export function makeSituation() {
  return {
    side: 'far', handed: 'right', prof: null, rng: null, stroke: 'forehand', contact: null,
    incomingKmh: 0, incomingDepth: 0, stretchFrac: 0, runFrac: 0, lateFrac: 0, heightN: 0,
    opp: null, oppHanded: 'right', serveReturn: false, serveNumber: 1, cooperative: false, bhX: 1, oppX: 0,
    oppIn: 0, // m/s the opponent is moving toward the net
    approach: false, // the player decided to come in behind this ball
    rushing: false, // the player is on its way to the net
    feeding: false, // the Beginner feeding a human who plays with help (profiles.js FEEDING)
  };
}

// A lob off a slice is underspun: this x the topspin lob's spin.
const SLICE_LOB = -0.35;

// Which profile shot table a stroke uses.
export function shotKey(stroke, kind) {
  if (kind === 'lob') return 'lob';
  if (kind === 'drop') return 'drop';
  if (stroke === 'forehandVolley' || stroke === 'backhandVolley') return 'volley';
  return stroke;
}

export const isForehandSide = (stroke) => stroke === 'forehand' || stroke === 'forehandVolley' || stroke === 'overhead' || stroke === 'serve';

// Sign of x of the opponent's backhand side (they face the net).
function backhandX(oppSide, oppHanded) {
  const fh = hittingSideOf(netYaw(oppSide), oppHanded, _hs).x;
  return fh > 0 ? -1 : 1;
}
const _hs = new THREE.Vector3();

// x of a target in direction `dir` (0 cross, 1 down the line, 2 middle,
// 3 away from the opponent) from contact x, `margin` inside the sideline.
function targetX(dir, cx, margin, s) {
  // from the middle of the court the angles are smaller: aim less wide
  const wide = (HALF - margin) * (Math.abs(cx) < 1.2 ? 0.75 + 0.2 * (Math.abs(cx) / 1.2) : 1);
  if (dir === 0) {
    const sg = Math.abs(cx) > 0.6 ? -Math.sign(cx) : s.bhX;
    return sg * wide;
  }
  if (dir === 1) {
    const sg = Math.abs(cx) > 0.6 ? Math.sign(cx) : -s.bhX;
    return sg * wide;
  }
  if (dir === 3) {
    const sg = Math.abs(s.oppX) > 0.3 ? -Math.sign(s.oppX) : s.bhX;
    return sg * wide;
  }
  return Math.max(-1.6, Math.min(1.6, 0.8 * gauss(s.rng)));
}

// Going for more off a comfortable neutral ball (profile risk 0..1, scaled
// down to nothing as the pressure reaches RISK_CALM): pace x (1 + speed r)
// and the target `depth` m deeper (no nearer the baseline than minDepth).
// (Nearer the sidelines too was tried: far more winners than errors.)
const RISK_CALM = 0.8;
const RISK = { speed: 0.08, depth: 0.7, minDepth: 1.0 };

const DIRS_ATTACK = [0.42, 0.45, 0.13];
const ATTACK_LAND = [0.7, 2.4]; // m inside the baseline (prof.attackLand)
// a passing shot against a net player: a dipping ball through a narrow gap
// with someone crowding it - harder to execute than a rally ball
const PASS_PRESSURE = 0.9;
const DIRS_DEFEND = [0.55, 0.05, 0.4];
const DIRS_RETURN1 = [0.42, 0.08, 0.5];

// Constructing the point (prof.construct; null for the Beginner). Off a
// comfortable neutral ball (pressure < `press`): now and then (`angle`) a
// sharper, shorter cross-court ball - `angleIn` m nearer the sideline,
// `angleShort` m shorter - that pulls the opponent off the court; and with
// the opponent pulled wide (|x| >= `openX` as the shot is chosen, no deeper
// than `openBehind` m behind this player's own baseline) the ball goes to the
// open court as an attack (`open`). A weak reply - slower than `weakKmh` x
// the profile's paceComfort at contact, `weakDepth` m short of a short ball -
// is attacked like a short one. (The intention only: the execution error
// still scatters where the ball lands.)
const ANGLE_MARGIN_MIN = 0.8;

// s (situation) = {side, handed, prof, rng, stroke, contact (Vector3),
//   incomingKmh, incomingDepth (m inside this player's baseline where the
//   ball bounced; 0 for volleys), stretchFrac, runFrac, lateFrac, heightN,
//   opp (Vector3), oppHanded, serveReturn, serveNumber, cooperative}
// Fills `intent`.
export function chooseIntent(s, intent) {
  const { prof, rng, contact: C, stroke, side } = s;
  const zs = zSign(side);
  const zo = -zs; // opponent's half
  const oppSide = other(side);
  s.bhX = backhandX(oppSide, s.oppHanded || 'right');
  s.oppX = s.opp.x;
  intent.stroke = stroke;
  intent.serve = false;
  intent.clearance = null;
  intent.gyro = 0;
  intent.netRush = false;
  intent.press = 0;
  intent.build = '';
  intent.boost = 1;
  if (s.cooperative) return coopIntent(s, intent);
  if (s.feeding) return feedIntent(s, intent);

  const myDepth = zs * C.z; // distance from the net
  const oppDepth = zo * s.opp.z;
  // where the opponent will be when this ball reaches them: one who is
  // running in is treated as a net player
  const oppAtNet = oppDepth - 0.6 * Math.max(0, s.oppIn || 0) < COURT.serviceLine + 1.0;
  const pressure = 1.5 * s.stretchFrac + s.runFrac + s.lateFrac + 0.6 * s.heightN * s.heightN + Math.max(0, (s.incomingKmh - prof.paceComfort) / 35);

  // (feel pass) easing off for a player who is losing (profiles.js RELIEF): less placed away from them, slower
  const near = s.relief > 0 ? Math.max(0, 1 - RELIEF.aim * s.relief) : 1;
  const lk = s.longK > 0 ? s.longK : 0; // (a long rally against a person: profiles.js LONG_RALLY)
  const build = lk > 0 ? 1 + s.long.build * lk : 1;
  let kind = 'neutral';
  let open = false; // to the open court (prof.construct)
  let angled = false; // a sharper cross-court angle (prof.construct)
  const volley = stroke === 'forehandVolley' || stroke === 'backhandVolley';
  if (stroke === 'overhead') kind = 'overhead';
  else if (volley) kind = 'volley';
  else if (s.serveReturn) kind = 'return';
  else if (oppAtNet) kind = rng() < prof.lobRate + (pressure > 1 ? 0.25 : 0) - (myDepth < COURT.serviceLine + 1 ? 0.2 : 0) ? 'lob' : 'pass';
  else if (s.approach && pressure < 0.8 && myDepth < COURT.halfLength - 0.2 && C.y > 0.45) kind = 'approach';
  else if (pressure > 1.05 || myDepth > COURT.halfLength + 3.4) {
    kind = 'defend';
    // pushed wide and deep: now and then a high defensive lob, to buy the
    // time to get back into the court
    if (prof.defLob > 0 && pressure > 1.3 && myDepth > COURT.halfLength + 1.0 && rng() < prof.defLob) kind = 'lob';
  }
  else {
    // a short ball (bounced well inside this player's baseline) that sits up
    // is attacked; a comfortable ball sometimes too, by aggressive players;
    // against an opponent pinned well back, now and then a drop shot from
    // inside the court
    const short = s.incomingDepth >= prof.attackDepth && myDepth < COURT.halfLength + 0.4;
    const sitter = pressure < 0.3 && myDepth < COURT.halfLength + 1.2 && rng() < (prof.sitterRate ?? 0.35) * prof.aggression + (lk > 0 ? s.long.attack * lk : 0);
    const dropOk = oppDepth > COURT.halfLength + prof.dropBehind && myDepth < COURT.halfLength - 0.6 && pressure < 0.45 && C.y > 0.5;
    const cs = prof.construct || null;
    const weak = cs !== null && s.incomingDepth >= prof.attackDepth - cs.weakDepth && s.incomingKmh < cs.weakKmh * prof.paceComfort && myDepth < COURT.halfLength + 0.4;
    if (dropOk && rng() < prof.dropRate) kind = 'drop';
    else if (C.y > 0.6 && pressure < 0.65 && (short || sitter || weak)) kind = 'attack';
    // the point built: the opponent pulled wide, the open court
    if (cs !== null && pressure < cs.press && C.y > 0.5 && myDepth < COURT.halfLength + cs.openBehind && Math.abs(s.opp.x) >= cs.openX && (kind === 'neutral' || kind === 'attack') && rng() < cs.open * near * build) {
      kind = 'attack';
      open = true;
    } else if (cs !== null && kind === 'neutral' && pressure < cs.press && rng() < cs.angle * near * build) angled = true;
  }
  intent.kind = kind;
  // close to the net after this shot (an approach, a volley, a ball that drew
  // this player in): stay there, there is no time to get back
  // (one already on the way in keeps coming unless this ball pushed it back)
  const stay = volley || kind === 'overhead' ? 2.2 : s.rushing ? 2.6 : 0.6;
  intent.netRush = kind === 'approach' || (kind !== 'lob' && myDepth < COURT.serviceLine + stay);

  const key = shotKey(stroke, kind);
  const tab = prof.shots[key];
  let speedK = drawPair(rng, tab.speed);
  let spinR = drawPair(rng, tab.spin);
  if (kind === 'lob' && stroke === 'slice') spinR *= SLICE_LOB;
  intent.meanSpeed = mps(tab.speed[0]);
  let dirs = prof.dirs;
  let depth = uniformPair(rng, prof.depth);
  let margin = uniformPair(rng, prof.sideMargin);
  let minClear = stroke === 'slice' ? 0.12 : 0.42;
  let maxClear = stroke === 'slice' ? 1.1 : 2.3;

  switch (kind) {
    case 'approach':
      // deep and controlled, mostly down the line, then in
      // (closing fixes: 1.2-2.6 m inside the baseline and 0.25 m more margin, was 0.8-2.4: a third of
      // the approach shots missed; the CPU follows in only a good one, aiPlayer.js APPROACH_OK)
      dirs = [0.3, 0.6, 0.1];
      depth = uniformPair(rng, [1.2, 2.6]);
      margin = uniformPair(rng, prof.sideMargin) + 0.25;
      speedK *= prof.approachSpeed;
      intent.boost *= prof.approachSpeed;
      minClear = stroke === 'slice' ? 0.2 : 0.3;
      maxClear = 1.6;
      break;
    case 'attack':
      dirs = prof.attackDirs || DIRS_ATTACK;
      depth = uniformPair(rng, prof.attackLand || ATTACK_LAND);
      margin = uniformPair(rng, prof.attackMargin);
      speedK *= prof.attackSpeed;
      intent.boost *= prof.attackSpeed;
      spinR *= stroke === 'slice' ? 1 : 0.85;
      minClear = 0.2;
      maxClear = 1.4;
      break;
    case 'defend':
      dirs = prof.defendDirs || DIRS_DEFEND;
      depth = uniformPair(rng, [Math.max(1.6, prof.depth[0]), prof.depth[1] + 0.8]);
      // (a ball reached at a stretch lands shorter: prof.defendShort m at a full lunge)
      depth += (prof.defendShort || 0) * Math.min(1, s.stretchFrac);
      margin += 0.5;
      speedK *= (prof.defendSpeed ?? 0.8) - 0.1 * Math.min(1, s.stretchFrac);
      spinR *= stroke === 'slice' ? 1.1 : 1.1;
      minClear = stroke === 'slice' ? 0.35 : 0.9;
      maxClear = 3.5;
      break;
    case 'return':
      if (s.serveNumber >= 2) {
        speedK *= 1.0;
      } else {
        dirs = prof.returnDirs || DIRS_RETURN1;
        depth += 0.6;
        margin += 0.15;
        speedK *= 0.9;
        minClear = stroke === 'slice' ? 0.25 : 0.5;
      }
      break;
    case 'pass':
      dirs = [0, 0, 0, 1];
      depth = uniformPair(rng, [2.5, 5.5]);
      margin = uniformPair(rng, [0.6, 1.3]);
      intent.press = PASS_PRESSURE;
      minClear = 0.12;
      maxClear = 0.95;
      break;
    case 'lob':
      if (oppAtNet) {
        // over the net player
        dirs = [0.3, 0.2, 0.2, 0.3];
        depth = uniformPair(rng, [1.0, 3.0]);
        margin = uniformPair(rng, [1.0, 1.8]);
        intent.clearance = uniformPair(rng, [2.6, 4.2]);
      } else {
        // defensive: very high, deep and central (the moonball that resets a rally)
        dirs = prof.defendDirs || DIRS_DEFEND;
        depth = uniformPair(rng, [1.2, 3.5]);
        margin = uniformPair(rng, [1.4, 2.2]);
        intent.clearance = uniformPair(rng, [4.0, 6.0]);
      }
      break;
    case 'drop':
      dirs = [0.3, 0.3, 0.1, 0.3];
      depth = COURT.halfLength - uniformPair(rng, [1.3, 2.6]);
      margin = uniformPair(rng, [1.0, 2.0]);
      intent.clearance = uniformPair(rng, [0.25, 0.5]);
      break;
    case 'volley':
      dirs = [0.35, 0.25, 0.05, 0.35];
      depth = uniformPair(rng, [1.2, 4.5]);
      margin = uniformPair(rng, [0.7, 1.4]);
      minClear = 0.05;
      maxClear = 1.3;
      break;
    case 'overhead':
      dirs = [0.3, 0.2, 0.1, 0.4];
      depth = uniformPair(rng, [1.2, 3.5]);
      margin = uniformPair(rng, [0.7, 1.3]);
      minClear = 0.1;
      maxClear = 1.8;
      break;
    default:
      break;
  }
  // a comfortable neutral ball: go for more (a heavier, deeper ball nearer
  // the lines - the pressure a tour rally is played under, and where its
  // unforced errors come from); prof.risk, 0 = never
  if (kind === 'neutral' && prof.risk > 0 && pressure < RISK_CALM) {
    const r = prof.risk * (1 - pressure / RISK_CALM);
    speedK *= 1 + RISK.speed * r;
    intent.boost *= 1 + RISK.speed * r;
    depth = Math.max(RISK.minDepth, depth - RISK.depth * r);
  }
  if (lk > 0 && (kind === 'neutral' || kind === 'attack')) {
    speedK *= 1 + s.long.speed * lk;
    intent.boost *= 1 + s.long.speed * lk;
    margin = Math.max(0.7, margin - s.long.margin * lk);
  }
  // stretched / on the run / late: less pace, more margin, safer direction
  const hurt = Math.min(1, 0.8 * s.stretchFrac + 0.6 * s.runFrac + 0.5 * s.lateFrac);
  if (hurt > 0 && kind !== 'lob' && kind !== 'drop') {
    speedK *= 1 - 0.2 * hurt;
    minClear += 0.4 * hurt;
    maxClear += 0.6 * hurt;
    margin += 0.4 * hurt;
  }
  // (a defensive ball meant cross-court still goes cross-court: the long
  // diagonal, not the middle - prof.construct.defendMargin caps its margin)
  if (kind === 'defend' && prof.construct) margin = Math.min(margin, prof.construct.defendMargin);
  // direction: profile weights, then "away from the opponent" if they are off-centre
  let dir = pickIndex(rng, dirs);
  if (kind !== 'defend' && Math.abs(s.opp.x) > 1.0 && rng() < prof.awayRate * near && (kind !== 'neutral' || pressure < prof.awayPressure)) dir = 3;
  if (dirs.length === 4 && dir === 3 && Math.abs(s.opp.x) <= 0.3) dir = 0;
  intent.build = open ? 'open' : angled ? 'angle' : '';
  if (open) dir = 3;
  else if (angled) {
    dir = 0;
    margin = Math.max(ANGLE_MARGIN_MIN, margin - prof.construct.angleIn);
    depth += prof.construct.angleShort;
  }
  let tx = targetX(dir, C.x, margin, s);
  const tz = zo * (COURT.halfLength - depth);
  // (the first shots of a rally against a person who plays with help, profiles.js OPENING: its line passes you at
  // most `room` m to a side, wherever you stand now)
  if (s.room > 0 && kind !== 'pass' && kind !== 'lob' && kind !== 'drop') {
    const f = Math.max(0.6, Math.min(1, (tz - C.z) / (s.opp.z - C.z)));
    const xo = C.x + (s.opp.x - C.x) * f;
    tx = Math.max(xo - s.room * f, Math.min(xo + s.room * f, tx));
    const lim = HALF - Math.min(margin, 1);
    tx = Math.max(-lim, Math.min(lim, tx));
  }
  intent.target.set(tx, 0, tz);
  intent.margin = Math.min(HALF - Math.abs(tx), depth);
  if (s.relief > 0) speedK *= 1 - RELIEF.speed * s.relief;
  else if (s.relief < 0) speedK *= 1 - RELIEF.digSpeed * s.relief;
  intent.speed = mps(Math.max(25, speedK));
  // topspin positive, slice / volley / drop backspin from the table sign
  intent.topspin = radPerSec(spinR);
  intent.sidespin = radPerSec(gauss(rng) * 120);
  intent.minClear = minClear;
  intent.maxClear = maxClear;
  return intent;
}

// Practice partner: put the ball through the human's strike zone, in front
// of them and to their forehand, at a friendly pace.
export function coopIntent(s, intent) {
  const { rng, side } = s;
  intent.kind = 'coop';
  intent.speed = mps(drawPair(rng, COOPERATIVE.speed));
  intent.meanSpeed = intent.speed;
  intent.topspin = radPerSec(drawPair(rng, COOPERATIVE.spin));
  intent.sidespin = 0;
  intent.minClear = 0.5;
  intent.maxClear = 2.6;
  intent.margin = COOPERATIVE.margin;
  const zo = -zSign(side);
  const fh = hittingSideOf(netYaw(other(side)), s.oppHanded || 'right', _hs);
  // the zone: in front of the partner (toward the net) and to their forehand
  const hx = s.opp.x + fh.x * COOPERATIVE.toForehand;
  const hz = s.opp.z - zo * COOPERATIVE.inFront;
  intent.zone.set(hx, COOPERATIVE.height, hz);
  // first guess for the bounce: ~3.5 m before the zone
  intent.target.set(hx, 0, hz - zo * 3.5);
  clampIn(intent.target, other(side), COOPERATIVE.margin);
  return intent;
}

// The Beginner feeding a human who plays with help: the cooperative zone
// solve with FEEDING's pace and zone (a ball to your forehand you can reach
// standing still); the execution error stays the Beginner's.
export function feedIntent(s, intent) {
  const { rng, side } = s;
  const F = FEEDING;
  intent.kind = 'feeding';
  intent.speed = mps(drawPair(rng, F.speed)) * (s.feedPace || 1); // (x the coach's pace, src/game/coach.js; 1 without it)
  intent.meanSpeed = intent.speed;
  intent.topspin = radPerSec(drawPair(rng, F.spin));
  intent.sidespin = 0;
  intent.minClear = F.minClear;
  intent.maxClear = 2.6;
  intent.margin = F.margin;
  const zo = -zSign(side);
  const fh = hittingSideOf(netYaw(other(side)), s.oppHanded || 'right', _hs);
  const hx = s.opp.x + fh.x * F.toForehand;
  const hz = s.opp.z - zo * F.inFront;
  intent.zone.set(hx, F.height, hz);
  intent.target.set(hx, 0, hz - zo * 3.5);
  clampIn(intent.target, other(side), F.margin);
  return intent;
}

function clampIn(t, side, margin) {
  const zs = zSign(side);
  t.x = Math.max(-HALF + margin, Math.min(HALF - margin, t.x));
  const d = Math.max(COURT.serviceLine * 0.5, Math.min(COURT.halfLength - margin, zs * t.z));
  t.z = zs * d;
  return t;
}

// --- solving ------------------------------------------------------------------

// Context of the synchronous entry points (they run to the end: no pausing).
const SYNC = makeSolveContext();

// Launch for an intent from `from` (the contact point). Returns a solver
// result {velocity, spin, speed, netClearance, landing, ...} plus
// `fallback` (0 = as intended, 1 = adjusted, 2 = safe shot, 3 = emergency).
export function solveIntent(intent, from, surface) {
  return runSolve(solveIntentSteps(intent, from, surface, SYNC));
}

// solveIntent as a resumable generator on solve context c. It reads `from`
// and `intent` as it goes: keep them unchanged until it finishes.
export function* solveIntentSteps(intent, from, surface, c) {
  if (intent.kind === 'coop' || intent.kind === 'feeding') return yield* solveCoopSteps(intent, from, surface, c);
  if (intent.clearance !== null) {
    const r = yield* solveShotByClearanceSteps({ from, target: intent.target, clearance: intent.clearance, topspin: intent.topspin, sidespin: intent.sidespin, surface }, c);
    if (r) {
      r.fallback = 0;
      return r;
    }
  } else {
    let speed = intent.speed;
    let last = null;
    for (let k = 0; k < 6; k++) {
      const r = yield* solveShotSteps({ from, target: intent.target, speed, topspin: intent.topspin, sidespin: intent.sidespin, gyro: intent.gyro, surface, loft: 'low' }, c);
      if (!r) {
        speed *= 1.09; // can't carry that far (or only through the net) at this pace
        continue;
      }
      if (r.netClearance < intent.minClear) {
        last = r;
        speed *= 0.93; // too flat for the margin wanted
        continue;
      }
      if (r.netClearance > intent.maxClear && r.speed < intent.meanSpeed * 1.35) {
        last = r;
        speed *= 1.07; // a moonball: hit it a bit harder
        continue;
      }
      r.fallback = k === 0 ? 0 : 1;
      return r;
    }
    if (last && last.netClearance > 0.1) {
      last.fallback = 1;
      return last;
    }
  }
  return yield* safeShotSteps(intent, from, surface, c);
}

// A deep, high, central ball that any player can make.
export function safeShot(intent, from, surface) {
  return runSolve(safeShotSteps(intent, from, surface, SYNC));
}

function* safeShotSteps(intent, from, surface, c) {
  const zo = from.z > 0 ? -1 : 1;
  const tgt = c.target.set(0, 0, zo * (COURT.halfLength - 4));
  const under = intent.stroke === 'slice' && intent.topspin < 0; // (a slice stays one: it went back with 400 rpm of topspin)
  const top = intent.topspin > 0 || under ? intent.topspin * 0.7 : radPerSec(400);
  let r = yield* solveShotByClearanceSteps({ from, target: tgt, clearance: 1.2, topspin: top, surface }, c);
  if (!r) r = yield* solveShotSteps({ from, target: tgt, speed: 16, topspin: top, surface, loft: 'any' }, c);
  if (!r) r = yield* solveShotSteps({ from, target: tgt, speed: 22, topspin: 0, surface, loft: 'high' }, c);
  if (r) {
    r.fallback = 2;
    return r;
  }
  // emergency: a plain lob toward the other half (still a real ball)
  const v = new THREE.Vector3(-from.x * 0.15, 9, zo * 11);
  return {
    position: from.clone(),
    velocity: v,
    spin: new THREE.Vector3(),
    speed: v.length(),
    netClearance: 1,
    landing: tgt.clone(),
    fallback: 3,
  };
}

// Cooperative ball: find the bounce point that brings the ball through the
// partner's strike zone at the zone height (two secant steps on the bounce
// distance in front of the zone).
const PREDICT_CHUNK = 4; // sample intervals per work check
const PREDICT_WORK = 12; // work units (~RK4 steps) per 1/60 s interval of prediction

function* zoneHeightSteps(r, from, zone, surface, c) {
  if (!c.predictor) {
    c.predictor = new Predictor();
    c.pred = makePrediction();
    c.tmp = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() };
  }
  const st = c.tmp;
  st.position.copy(from);
  st.velocity.copy(r.velocity);
  st.spin.copy(r.spin);
  const P = c.predictor;
  const pred = P.begin(st, surface, { maxTime: 3.5, maxBounces: 2, into: c.pred });
  // Only the first crossing of the zone plane after the first bounce is
  // wanted: stop once a row past the bounce is beyond the plane. The rows are
  // a prefix of the full prediction and that crossing lies inside them, so
  // crossTime / sampleAt below give exactly what the full one would.
  const S = pred.samples;
  let side0 = 0; // which side of the plane the bounce is on
  for (;;) {
    const done = P.advance(PREDICT_CHUNK);
    c.work += PREDICT_CHUNK * PREDICT_WORK;
    if (done) break;
    if (side0 === 0 && pred.events.length) {
      const b0 = firstBounce(pred);
      if (b0) side0 = b0.position.z > zone.z ? 1 : -1;
    }
    if (side0 !== 0) {
      const zl = S[(pred.count - 1) * 7 + 3];
      if ((zl > zone.z ? 1 : -1) !== side0) {
        P.cancel();
        break;
      }
    }
    if (c.work >= c.limit) yield;
  }
  const b = firstBounce(pred);
  if (!b) return null;
  const t = crossTime(pred, zone.z, b.t);
  if (t === null) return null;
  sampleAt(pred, t, c.point, null);
  return c.point.y;
}

function* solveCoopSteps(intent, from, surface, c) {
  const zone = intent.zone;
  const zo = zone.z > 0 ? 1 : -1;
  // bounce L metres before the zone on the line from the hitter through it,
  // so the ball keeps its line through the zone after the bounce
  const dx = zone.x - from.x;
  const dz = zone.z - from.z;
  const D = hypot2(dx, dz);
  const feeding = intent.kind === 'feeding';
  const solve = function* (L) {
    intent.target.set(zone.x - (dx / D) * L, 0, zone.z - (dz / D) * L);
    clampIn(intent.target, zo > 0 ? NEAR : FAR, intent.margin);
    if (feeding) return yield* solveFeedSteps(intent, from, surface, c);
    let r = yield* solveShotSteps({ from, target: intent.target, speed: intent.speed, topspin: intent.topspin, surface, loft: 'low' }, c);
    if (!r || r.netClearance < intent.minClear) r = yield* solveShotByClearanceSteps({ from, target: intent.target, clearance: 0.9, topspin: intent.topspin, surface }, c);
    return r;
  };
  let best = null;
  let bestErr = Infinity;
  let La = 3.5;
  let ra = yield* solve(La);
  if (!ra) return yield* safeShotSteps(intent, from, surface, c);
  let ha = yield* zoneHeightSteps(ra, from, zone, surface, c);
  if (ha === null) {
    ra.fallback = 1;
    return ra;
  }
  best = ra;
  bestErr = Math.abs(ha - zone.y);
  // a later bounce (smaller L) meets the zone lower, on the rise: secant on L
  let Lb = La + (ha > zone.y ? 0.8 : -0.8);
  for (let it = 0; it < 3 && bestErr > 0.03; it++) {
    const rb = yield* solve(Lb);
    const hb = rb ? yield* zoneHeightSteps(rb, from, zone, surface, c) : null;
    if (!rb || hb === null) break;
    const e = Math.abs(hb - zone.y);
    if (e < bestErr) {
      best = rb;
      bestErr = e;
    }
    if (Math.abs(hb - ha) < 1e-3) break;
    const Lc = Math.max(1.5, Math.min(7, Lb + ((zone.y - hb) * (Lb - La)) / (hb - ha)));
    La = Lb;
    ha = hb;
    Lb = Lc;
  }
  best.fallback = bestErr < 0.15 ? 0 : 1;
  return best;
}

// A feed keeps its friendly pace: the speed gives way a little (slower for a
// ball too flat to clear the net safely, faster for one that can't carry)
// rather than a by-clearance solve that may come out at any pace.
function* solveFeedSteps(intent, from, surface, c) {
  let speed = intent.speed;
  let last = null;
  for (let k = 0; k < 5; k++) {
    const r = yield* solveShotSteps({ from, target: intent.target, speed, topspin: intent.topspin, surface, loft: 'low' }, c);
    if (!r) {
      speed *= 1.08;
      continue;
    }
    if (r.netClearance < intent.minClear) {
      last = r;
      speed *= 0.93;
      continue;
    }
    return r;
  }
  if (last && last.netClearance > 0.3) return last;
  return yield* solveShotByClearanceSteps({ from, target: intent.target, clearance: 1.0, topspin: intent.topspin, surface, maxSpeed: intent.speed * 1.2 }, c);
}

// --- execution ------------------------------------------------------------------

// Pressure on a shot from the situation at contact. Each term is ~0..1.
export function pressureOf(prof, p) {
  // a lunge (stretchFrac up to 1), then a full stretch beyond it
  const sf = p.stretchFrac;
  const stretch = sf > 1 ? 1.6 + STRETCH_PRESSURE * (sf - 1) : 1.6 * sf;
  const run = 0.9 * p.runFrac;
  // (a return is a compact swing by design: being short of the full
  // take-back costs it less)
  const late = (p.ret ? RETURN_LATE : 1) * p.lateFrac;
  const height = 0.8 * p.heightN * p.heightN;
  // (a volley blocks the pace back: half the pressure of a drive; a return
  // of serve is a shortened swing that uses the server's pace: RETURN_PACE)
  const pace = Math.max(0, (p.incomingKmh - prof.paceComfort) / 35) * (p.volley ? 0.5 : p.ret ? RETURN_PACE : 1);
  return stretch + run + late + height + pace + ambitionOf(p);
}

// The share of pressureOf a player puts on itself by what it went for (an
// error that comes from it is unforced): more pace than its normal ball
// (p.speed / p.meanSpeed: the pace the shot CHOSE above the table - an
// attack, going for more - not the draw's spread round it), a
// line, and (round 6) a change of direction (p.dirChange: 0 = the ball sent
// back the way it came, 1 = ~23 deg off that line, e.g. down the line off a
// cross-court ball), a ball taken on the rise (p.rise 0..1) and an attack
// off a low ball (p.lowAttack 0..1). Missing fields count as 0.
export const AMBITION = { pace: 2.4, line: 0.6, lineFrom: 1.5, dirChange: 0.8, rise: 0.35, lowAttack: 0.5 };
export function ambitionOf(p) {
  const A = AMBITION;
  return A.pace * Math.max(0, p.speed / p.meanSpeed - 1) + aimOf(p) + A.rise * (p.rise || 0) + A.lowAttack * (p.lowAttack || 0);
}
// ... the part of it that is about the line of the ball (a line, a change of
// direction): it spreads the direction error too (prof.errSplit.aim)
export function aimOf(p) {
  const A = AMBITION;
  return A.line * Math.max(0, 1 - p.margin / A.lineFrom) + A.dirChange * (p.dirChange || 0);
}

// share of the pace pressure on a return of serve (round 6: a compact,
// blocked swing; with the full share 31 % of a pro's first serves in came
// back as errors, ~45 % with the aces unreturned, tour ~30-35 %)
const RETURN_PACE = 0.6;
const RETURN_LATE = 0.5;

// pressure per maxStretch of reach beyond a full lunge (a full stretch)
const STRETCH_PRESSURE = 1.1;

export const qualityOf = (pressure) => Math.max(0, Math.min(1, 1 - pressure / 3));

const _h = new THREE.Vector3();
const _sc = {};

// Perturb the nominal launch (velocity, spin) by execution error with the
// given standard deviations (dir/elev in degrees, speed/spin fractions) and an
// azimuth bias (rad, + = toward the hitter's hitting side). Writes outVel,
// outSpin. Draws are clipped at 3 sd.
export function executeShot(nominal, sd, biasToHittingSide, hitSide, rng, outVel, outSpin) {
  const v = nominal.velocity;
  const clip = (x) => Math.max(-3, Math.min(3, x));
  const speed = v.length();
  const hv = hypot2(v.x, v.z);
  let az = Math.atan2(v.x, v.z);
  let el = Math.atan2(v.y, hv);
  // + rotation about y moves the direction toward (up x d); flip to point the
  // bias toward the hitter's hitting side
  const towardSide = hitSide.x * (v.z / hv) - hitSide.z * (v.x / hv) >= 0 ? 1 : -1;
  az += clip(gauss(rng)) * sd.dir * DEG + towardSide * biasToHittingSide;
  el += clip(gauss(rng)) * sd.elev * DEG;
  const s = speed * (1 + clip(gauss(rng)) * sd.speed);
  const ch = Math.cos(el) * s;
  outVel.set(Math.sin(az) * ch, Math.sin(el) * s, Math.cos(az) * ch);
  spinComponents(v, nominal.spin, _sc);
  const k = 1 + clip(gauss(rng)) * sd.spin;
  _h.set(outVel.x, 0, outVel.z);
  spinVector(_h, _sc.topspin * k, _sc.sidespin * k, outSpin, _sc.gyro * k);
  return outVel;
}

// A mishit (frame / late, off-centre contact): the ball comes off slower and
// lower than meant, a little off line, with less spin - the typical way real
// players put the ball into the net or leave it short.
export function mishit(vel, spin, rng) {
  const s = vel.length();
  const hv = hypot2(vel.x, vel.z);
  let az = Math.atan2(vel.x, vel.z) + 4 * DEG * gauss(rng);
  const el = Math.atan2(vel.y, hv) - (2 + 5 * rng()) * DEG;
  const k = 0.5 + 0.3 * rng();
  const ch = Math.cos(el) * s * k;
  vel.set(Math.sin(az) * ch, Math.sin(el) * s * k, Math.cos(az) * ch);
  spin.multiplyScalar(0.5);
  return vel;
}

// Tilt a launch velocity up (+) or down (-) by dElev degrees and scale its
// speed by k (a beginner's netted or sailed ball, aiPlayer._humanError).
export function tilt(vel, dElev, k) {
  const s = vel.length();
  const hv = hypot2(vel.x, vel.z);
  const az = Math.atan2(vel.x, vel.z);
  const el = Math.atan2(vel.y, hv) + dElev * DEG;
  const ch = Math.cos(el) * s * k;
  vel.set(Math.sin(az) * ch, Math.sin(el) * s * k, Math.cos(az) * ch);
  return vel;
}

// --- serve ----------------------------------------------------------------------

const SERVE_SPIN = {
  // share of the total spin as topspin / sidespin / gyro (right-hander;
  // a left-hander mirrors side and gyro). Spin axes are steep on real serves
  // (Sakurai et al. 2013): even "flat" serves carry sidespin.
  flat: [0.55, 0.38, 0],
  slice: [0.32, 0.9, 0],
  kick: [0.86, 0.3, 0.3],
};

// Serve plan: type, target box point, speed and spin. `receiver` = where the
// receiver stands (for body serves). feeding (optional): {oppHanded} for the
// Beginner's friendly serve (profiles.js FEEDING.serve).
export function chooseServe(prof, side, serveSide, serveNumber, handed, receiver, rng, intent, feeding = null) {
  intent.build = '';
  if (feeding) return feedServe(prof, side, serveSide, serveNumber, handed, receiver, rng, intent, feeding);
  const sp = serveNumber >= 2 ? prof.serve.second : prof.serve.first;
  const typeNames = Object.keys(sp.types);
  const type = typeNames[pickIndex(rng, typeNames.map((k) => sp.types[k]))];
  const box = serviceBox(side, serveSide);
  const boxSign = box.xMin < -1 ? -1 : 1;
  const zo = -zSign(side);
  const dm = uniformPair(rng, sp.depth);
  const sm = uniformPair(rng, sp.side);
  const dir = pickIndex(rng, sp.dirs); // 0 T, 1 body, 2 wide
  let x;
  if (dir === 0) x = boxSign * sm * 0.8;
  else if (dir === 2) x = boxSign * (HALF - sm);
  else x = boxSign * Math.max(0.9, Math.min(HALF - 0.9, Math.abs(receiver ? receiver.x : 2.2) * 0.85));
  const z = zo * (COURT.serviceLine - dm);
  intent.kind = 'serve';
  intent.serve = true;
  intent.stroke = 'serve';
  intent.serveType = type;
  intent.serveDir = dir;
  intent.target.set(x, 0, z);
  intent.margin = Math.min(dm, sm);
  intent.speed = mps(drawPair(rng, sp.speed[type]));
  intent.meanSpeed = mps(sp.speed[type][0]);
  const total = radPerSec(sp.spin[type] * (1 + 0.1 * gauss(rng)));
  const sh = (sp.axis && sp.axis[type]) || SERVE_SPIN[type]; // (a level's own kick axis: profiles.js)
  const norm = hypot3(sh[0], sh[1], sh[2]);
  const mirror = handed === 'left' ? -1 : 1;
  intent.topspin = (total * sh[0]) / norm;
  intent.sidespin = (mirror * total * sh[1]) / norm;
  intent.gyro = (mirror * total * sh[2]) / norm;
  intent.minClear = sp.minClear;
  intent.maxClear = 3;
  intent.clearance = null;
  intent.err = sp.err;
  return intent;
}

// The Beginner's friendly serve: slow, topspin, into the middle of the box,
// on the line from the server through your forehand (so it comes to it), the
// bounce well inside the lines. The profile's second-serve error table.
export function feedServe(prof, side, serveSide, serveNumber, handed, receiver, rng, intent, feeding) {
  const F = FEEDING.serve;
  const E = feeding.easy ? FEEDING.easyServe : feeding.own ? (feeding.light ? FEEDING.lightServe : FEEDING.assistedServe) : null; // the Easy play style (and, audit pass, Assisted): slower, to your comfortable zone
  const box = serviceBox(side, serveSide);
  const zo = -zSign(side);
  const z = zo * (COURT.serviceLine - uniformPair(rng, (E && E.depth) || F.depth));
  // the receiver's forehand, 1 m in front of them
  const fh = hittingSideOf(netYaw(other(side)), feeding.oppHanded || 'right', _hs);
  const rx = receiver ? receiver.x + fh.x * (E ? E.toForehand : 0.65) : (box.xMin + box.xMax) / 2;
  const rz = receiver ? receiver.z - zo * (E ? E.inFront : 1.0) : zo * (COURT.halfLength + 1);
  // the server is near its own baseline, about 0.5 m from the centre mark
  const sx = -Math.sign(rx || 1) * 0.5;
  const sz = -zo * COURT.halfLength;
  const k = (z - sz) / (rz - sz);
  let x = sx + (rx - sx) * k;
  x = Math.max(box.xMin + F.margin, Math.min(box.xMax - F.margin, x));
  intent.kind = 'serve';
  intent.serve = true;
  intent.stroke = 'serve';
  intent.serveType = 'kick';
  intent.serveDir = 1;
  intent.target.set(x, 0, z);
  intent.margin = Math.min(COURT.serviceLine - Math.abs(z), x - box.xMin, box.xMax - x);
  const sp = (E || F).speed[serveNumber >= 2 ? 1 : 0];
  intent.speed = mps(drawPair(rng, sp)) * (E && feeding.pace ? feeding.pace : 1); // (Easy: x the coach's pace, src/game/coach.js)
  intent.meanSpeed = mps(sp[0]);
  const total = radPerSec(F.spin * (1 + 0.1 * gauss(rng)));
  const mirror = handed === 'left' ? -1 : 1;
  intent.topspin = total * 0.92;
  intent.sidespin = mirror * total * 0.3;
  intent.gyro = 0;
  intent.minClear = F.minClear;
  intent.maxClear = 3;
  intent.clearance = null;
  intent.err = prof.serve.second.err;
  return intent;
}

export function solveServe(intent, from, surface) {
  return runSolve(solveServeSteps(intent, from, surface, SYNC));
}

// solveServe as a resumable generator on solve context c.
export function* solveServeSteps(intent, from, surface, c) {
  let speed = intent.speed;
  for (let k = 0; k < 7; k++) {
    const r = yield* solveShotSteps({ from, target: intent.target, speed, topspin: intent.topspin, sidespin: intent.sidespin, gyro: intent.gyro, surface, loft: 'low' }, c);
    if (r && r.netClearance >= intent.minClear) {
      r.fallback = k === 0 ? 0 : 1;
      return r;
    }
    speed *= 0.95;
  }
  // can't serve that hard with that margin: a safe spin serve by clearance
  const r = yield* solveShotByClearanceSteps({ from, target: intent.target, clearance: Math.max(0.3, intent.minClear), topspin: intent.topspin, sidespin: intent.sidespin, gyro: intent.gyro, surface }, c);
  if (r) {
    r.fallback = 2;
    return r;
  }
  return yield* safeShotSteps(intent, from, surface, c);
}
