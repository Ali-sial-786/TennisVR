// Where and when to meet an incoming ball.
//
// The incoming flight is a Prediction from the real ball simulator (the very
// code that moves the game ball), so the plan is exact unless something
// changes the flight (net cord, a human's racket). The planner walks the
// predicted path - before the first bounce (volleys, overheads) and between
// the first and second bounce (groundstrokes) - and, for every sample and
// every stroke that can play the ball at that height, works out where the
// feet must be for the stroke's contact point (strokeSpec.contactPointFor) to
// coincide with the ball, and whether the player can get there in time given
// reaction, top speed and acceleration. Each feasible option gets a cost in
// "seconds of discomfort": contact height away from the stroke's ideal,
// taking it on the rise (hard unless aggressive), having to hit on the run or
// lunge, drifting too far behind the baseline, stroke preferences. The
// cheapest option wins; if none is reachable the least-bad one is kept so the
// player still chases (and only hits if the ball ends up within reach).
//
// Also here: judging whether the ball is landing in (with the player's
// judgement error applied by the caller).
import * as THREE from 'three';
import { BOUNDS, COURT, zSign } from '../core/constants.js';
import { STROKES, BODY, forwardOf, hittingSideOf } from '../character/strokeSpec.js';
import { sampleAtBuffered, SAMPLE_T } from '../physics/ballSim.js';
import { isIn, serviceBox } from '../game/referee.js';
import { timeToReachInto, arrivalSpeed, BRAKE_USE } from './movement.js';
import { netYaw, wrapAngle, yawToward } from './tactics.js';
import { hypot2 } from '../physics/hypot.js';

export const PLAN_STEP = 1 / 60; // s between candidate contact times
// share of BODY.maxStretch a planned lunge may use (the rest is margin for
// the legs' own small errors)
const LUNGE = 0.67;
// s-equivalent discomfort of hitting with the feet still moving at v m/s
const runCost = (v, w) => w * (0.35 * v + 0.3 * v * v);
// On clay (profile slide): how much of a slide a ball met with the feet
// still moving at v m/s is - 1 up to slide.hitV (a balanced slide into the
// ball, played from a low, wide base), fading out over the next SLIDE_FADE
// m/s (a run that only ends in a slide) - and so the share of the run cost
// and of the run's pressure that is left.
export const SLIDE_FADE = 1.0;
export function slideShare(slide, v) {
  if (!slide || !(v > 0)) return 0;
  if (v <= slide.hitV) return 1;
  const u = (v - slide.hitV) / SLIDE_FADE;
  return u >= 1 ? 0 : 1 - u;
}
const MIN_WINDUP = 0.12; // s of preparation the shortest stroke still needs
// m: the most a smash reaches beyond its contact point: a lunge
// (BODY.maxStretch), never a full stretch - it is jumped for, and a
// full-stretch overhead put the ball 0.49 m out, beyond what the body's arm
// could reach (round 6, characterMotion.test.js)
export const OVERHEAD_REACH = 0.45;
// s-equivalent extra discomfort of a ball met at the full stretch (profile
// reach) on top of a full lunge's: a get, chosen only when nothing else is
const STRETCH_FULL = 2.6;
// ... and it takes time: the long last step needs the player already moving
// (none of it with less than FULL_T0 s to move, all of it from FULL_T1 s)
export const FULL_T0 = 0.4;
export const FULL_T1 = 0.8;
// (closing pass) the volley's preference (s) on the way in behind an approach (it was -0.45, as at the net:
// an approacher let most balls bounce at its feet and played them as half-volley groundstrokes)
// (closing fixes: -1.3, was -0.8: the first volley from the service line, not a half-volley at the feet)
export const NET_VOLLEY_RUSH = -1.3;
// (closing pass) a stretched ball: plant short and reach (planIntercept), not run through it
export const BRAKED_STRETCH = true;
// ... at most this much more pressure (shotMaker.pressureOf) than the run through it would have put on the shot
export const PLANT_SLACK = 1.0;
// ... and planted at most this x BODY.maxStretch from the ball
export const PLANT_REACH = 1.0;
// the pressure of a stretch at sf x BODY.maxStretch (shotMaker.pressureOf: 1.6 sf, then STRETCH_PRESSURE 1.1 beyond)
const stretchPressure = (sf) => (sf > 1 ? 1.6 + 1.1 * (sf - 1) : 1.6 * sf);
// the discomfort of a stretch (as the candidate's cost below counts it)
const stretchCost = (st, ms, fullW) => (2.4 * Math.min(st, ms)) / ms + (st > ms ? fullW * (st - ms) : 0);

// Most a player with profile reach `reach` can stretch (m beyond the
// comfortable contact point) with `move` s to get there.
export function stretchLimit(reach, move) {
  const ms = BODY.maxStretch;
  const r = Math.max(ms, Math.min(BODY.maxReach, reach || 0));
  if (r <= ms) return ms;
  const u = (move - FULL_T0) / (FULL_T1 - FULL_T0);
  return ms + (r - ms) * (u < 0 ? 0 : u > 1 ? 1 : u);
}

const GROUND = ['forehand', 'backhand', 'slice'];
const VOLLEYS = ['forehandVolley', 'backhandVolley'];

export function makePlan() {
  return {
    valid: false,
    feasible: false,
    type: 'forehand',
    tRel: 0, // contact time, s after the prediction's start
    ball: new THREE.Vector3(), // ball centre at contact (= racket contact point)
    ballVel: new THREE.Vector3(),
    feet: new THREE.Vector3(), // where the feet must be at contact
    yaw: 0, // body facing at contact
    heightN: 0, // contact height off ideal, normalised (0 ideal, 1 at the stroke's limit)
    stretch: 0, // m of lunge needed (0..BODY.maxStretch)
    runFrac: 0, // 0 balanced .. 1 fully on the run
    vArr: 0, // m/s the feet will still be moving at contact (0 = set)
    lunge: 0, // m the feet stop short of the ideal spot (a planned lunge)
    gated: false, // a chase only because this player won't hit at that speed
    volley: false,
    rising: false,
    cost: 0,
    deficit: 0, // s short of reaching (chase plans)
  };
}

export function copyPlan(dst, src) {
  dst.valid = src.valid;
  dst.feasible = src.feasible;
  dst.type = src.type;
  dst.tRel = src.tRel;
  dst.ball.copy(src.ball);
  dst.ballVel.copy(src.ballVel);
  dst.feet.copy(src.feet);
  dst.yaw = src.yaw;
  dst.heightN = src.heightN;
  dst.stretch = src.stretch;
  dst.runFrac = src.runFrac;
  dst.vArr = src.vArr;
  dst.lunge = src.lunge;
  dst.gated = src.gated;
  dst.volley = src.volley;
  dst.rising = src.rising;
  dst.cost = src.cost;
  dst.deficit = src.deficit;
  return dst;
}

// Contact height away from a stroke's ideal: 0 at idealY, 1 at minY / maxY.
export function heightNorm(type, y) {
  const c = BODY.contact[type];
  return y >= c.idealY ? (y - c.idealY) / (c.maxY - c.idealY) : (c.idealY - y) / (c.idealY - c.minY);
}

// Body facing for a stroke hit from (x, z) on `side`: square to the net,
// turned about half way toward the middle of the opponent's court.
export function strokeYaw(side, x, z) {
  const n = netYaw(side);
  const a = yawToward(x, z, 0, -zSign(side) * 7);
  const d = Math.max(-0.5, Math.min(0.5, 0.55 * wrapAngle(a - n)));
  return n + d;
}

// Distance coverable in time T from speed v0 (toward the target) without
// stopping.
function coverable(v0, T, V, a) {
  if (T <= 0) return 0;
  v0 = Math.max(0, Math.min(V, v0));
  const tA = (V - v0) / a;
  if (T <= tA) return v0 * T + 0.5 * a * T * T;
  return (V * V - v0 * v0) / (2 * a) + V * (T - tA);
}

const _B = new THREE.Vector3();
const _T = new THREE.Vector3();
const _lim = { maxSpeed: 1, accel: 1, decel: 1 };
const _V = new THREE.Vector3();
const _f = new THREE.Vector3();
const _s = new THREE.Vector3();
const _ttr = new Float64Array(1); // timeToReachInto out (no boxed returns in the loop)
const _best = makePlan();
const _chase = makePlan();
const _cand = makePlan();

// pred: Prediction of the incoming ball. nowRel: current time relative to
// the prediction start. reactLeft: s until the player may start moving.
// me = {side, handed, position, velocity, prof, opts}
//   opts: {allowVolley, serveReturn, sliceBias (s), forehandBias (s),
//          onlyType, prepStart (rel time the player committed; a re-plan
//          keeps the preparation time already spent), approach (about to
//          come in: prefers a contact well inside the baseline), rushing
//          (on the way to the net), prevFeet (a re-plan: the feet target the
//          legs are already heading for, or null), stepIn (s per m: a short
//          ball to attack - dislike of letting it come back behind the
//          baseline; 0 = no preference)}
// Writes the chosen plan into `out` and returns it (out.valid false if the
// ball never becomes playable on this side).
export function planIntercept(pred, nowRel, reactLeft, me, out) {
  const { side, handed, position: P, velocity: Vp, prof, opts } = me;
  const zs = zSign(side);
  const V = prof.maxSpeed;
  // with a loaded first step (good split) the run starts harder, for the
  // burst time that is left (me.burstLeft s from the start of the move)
  const burstLeft = me.burstLeft || 0;
  let A = prof.accel;
  _lim.maxSpeed = V;
  _lim.accel = A;
  // the legs brake at BRAKE_USE of decel (movement.steer): plan with that
  const D = prof.decel;
  _lim.decel = BRAKE_USE * D;
  const setTime = prof.setTime;
  const aggr = prof.aggression;
  const runLimit = prof.runHit ?? Infinity; // m/s: fastest it will hit on the run
  const runW = prof.runCost ?? 1;
  // clay: a slide into the ball (null elsewhere, see slideShare)
  const slide = prof.slide || null;
  const slideRun = slide ? slide.run : 1;
  const prev = opts.prevFeet || null;
  const maxStretch = BODY.maxStretch;
  // the furthest this player stretches for a ball (a long last step or a
  // slide, the arm long): beyond maxStretch only as a defensive get
  const reachMax = Math.max(maxStretch, Math.min(BODY.maxReach, prof.reach || 0));
  const fullW = reachMax > maxStretch + 1e-6 ? STRETCH_FULL / (reachMax - maxStretch) : 0;

  // first and second bounce
  let tb1 = Infinity;
  let tb2 = pred.duration;
  let bounceSide = 0;
  let n = 0;
  for (const e of pred.events) {
    if (e.type !== 'bounce') continue;
    n++;
    if (n === 1) {
      tb1 = e.t;
      bounceSide = Math.sign(e.position.z);
    } else if (n === 2) {
      tb2 = e.t;
      break;
    }
  }
  if (n === 1) tb2 = pred.duration;
  const groundOk = n >= 1 && bounceSide === zs;

  _best.valid = false;
  _best.cost = Infinity;
  _chase.valid = false;
  _chase.deficit = Infinity;
  const tMoveStart = nowRel + reactLeft;
  const prepFrom = Math.min(tMoveStart, Number.isFinite(opts.prepStart) ? opts.prepStart : Infinity);
  // at the net, or on the way in behind an approach: volley it if possible
  const atNet = zs * P.z < COURT.serviceLine + (opts.rushing ? 4.5 : 2);
  const allowVolley = opts.allowVolley && !opts.serveReturn;

  const phases = 2;
  for (let ph = 0; ph < phases; ph++) {
    const volley = ph === 0;
    if (volley && !allowVolley) continue;
    if (!volley && !groundOk) continue;
    let t0 = volley ? tMoveStart + 0.1 : Math.max(tb1 + 0.02, tMoveStart + 0.1);
    const t1 = volley ? Math.min(tb1, pred.duration) - 0.01 : tb2 - 0.01;
    // align to the grid so re-plans pick the same samples
    t0 = Math.ceil(t0 / PLAN_STEP) * PLAN_STEP;
    for (let t = t0; t <= t1; t += PLAN_STEP) {
      SAMPLE_T[0] = t;
      sampleAtBuffered(pred, _B, _V);
      const bz = zs * _B.z;
      if (bz < 0.8) continue; // not over to this side yet (or right at the net)
      if (bz > BOUNDS.z - 0.3 || Math.abs(_B.x) > BOUNDS.x - 0.3) break; // into the fence
      const yaw = strokeYaw(side, _B.x, _B.z);
      forwardOf(yaw, _f);
      hittingSideOf(yaw, handed, _s);
      const prep = t - prepFrom; // time to prepare the swing
      const avail = Math.max(0, t - tMoveStart); // time to move
      A = prof.accel + (prof.burst - prof.accel) * Math.min(1, burstLeft / Math.max(0.05, avail));
      _lim.accel = A;
      // how far it can stretch with this much time to move
      let rNow = maxStretch;
      if (fullW > 0) {
        const u = (avail - FULL_T0) / (FULL_T1 - FULL_T0);
        rNow += (reachMax - maxStretch) * (u < 0 ? 0 : u > 1 ? 1 : u);
      }
      const list = volley ? VOLLEYS : GROUND;
      const nTypes = list.length + 1; // + overhead
      for (let k = 0; k < nTypes; k++) {
        const type = k < list.length ? list[k] : 'overhead';
        if (opts.onlyType && type !== opts.onlyType) continue;
        const c = BODY.contact[type];
        if (_B.y < c.minY || _B.y > c.maxY) continue;
        if (type === 'overhead' && _B.y < 2.15) continue;
        if (prep < STROKES[type].swing + MIN_WINDUP) continue;
        // feet for this stroke's contact point to meet the ball
        const fx = _B.x - _f.x * c.forward - _s.x * c.side;
        const fz = _B.z - _f.z * c.forward - _s.z * c.side;
        if (zs * fz < 0.45 || zs * fz > BOUNDS.z - 0.5 || Math.abs(fx) > BOUNDS.x - 0.5) continue;
        const dx = fx - P.x;
        const dz = fz - P.z;
        const dist = hypot2(dx, dz);
        timeToReachInto(P, Vp, _T.set(fx, 0, fz), _lim, true, _ttr);
        const tBal = _ttr[0];
        // run without stopping, to within a full stretch of the spot (a
        // smash is jumped for: no stretch beyond OVERHEAD_REACH)
        const rT = type === 'overhead' && rNow > OVERHEAD_REACH ? OVERHEAD_REACH : rNow;
        let tReach = 0;
        if (dist > rT) {
          const r = (dist - rT) / dist;
          timeToReachInto(P, Vp, _T.set(P.x + dx * r, 0, P.z + dz * r), _lim, false, _ttr);
          tReach = _ttr[0];
        }
        const feasible = tReach <= avail;
        _cand.type = type;
        _cand.tRel = t;
        _cand.ball.copy(_B);
        _cand.ballVel.copy(_V);
        _cand.feet.set(fx, 0, fz);
        _cand.yaw = yaw;
        _cand.volley = volley;
        _cand.rising = !volley && _V.y > 0;
        _cand.heightN = heightNorm(type, _B.y);
        _cand.lunge = 0;
        if (!feasible) {
          const deficit = tReach - avail;
          if (deficit < _chase.deficit) {
            copyPlan(_chase, _cand);
            _chase.valid = true;
            _chase.feasible = false;
            _chase.deficit = deficit;
            _chase.stretch = rT;
            _chase.runFrac = 1;
            _chase.vArr = V;
            _chase.gated = false;
            _chase.cost = Infinity;
          }
          continue;
        }
        // how much of a lunge / run it will be
        let stretch = 0;
        const vToward = dist > 1e-6 ? (Vp.x * dx + Vp.z * dz) / dist : 0;
        if (dist > 0) {
          const cov = coverable(vToward, avail, V, A);
          stretch = Math.min(rT, Math.max(0, dist - cov));
        }
        // feet speed at contact (0 when it can stop there in time): the legs
        // brake as late as they can (movement.steer), so this is the least
        // the player can be moving when it hits
        let vArr = tBal <= avail ? 0 : stretch > 0 ? V : Math.min(V, arrivalSpeed(dist, avail, Math.max(0, vToward), A, D, V));
        // ... or plant short of the spot and reach for the ball (a lunge:
        // stretched, but the feet stop): whichever costs less
        let lunge = 0;
        if (vArr > 0 && stretch === 0) {
          let best = runCost(vArr, runW) * (1 - (1 - slideRun) * slideShare(slide, vArr));
          for (let j = 1; j <= 2; j++) {
            const L = Math.min(dist, 0.5 * j * LUNGE * maxStretch);
            const vL = Math.min(V, arrivalSpeed(dist - L, avail, Math.max(0, vToward), A, D, V));
            const cL = runCost(vL, runW) * (1 - (1 - slideRun) * slideShare(slide, vL)) + (2.4 * L) / maxStretch;
            if (cL < best) {
              best = cL;
              lunge = L;
              vArr = vL;
            }
          }
          if (lunge > 0) {
            stretch = lunge;
            _cand.feet.set(fx - (dx / dist) * lunge, 0, fz - (dz / dist) * lunge);
          }
        }
        // (closing pass) a ball it meets only stretched, at a sprint: rather than
        // run through it with the feet at top speed (every such forehand read as
        // a lunge on the run: the Legend's speed at contact p90 4.9 m/s), plant
        // further short and reach further, up to the stretch it has time for
        // (rT): the legs brake over the last steps (movement.steer arrives at
        // the planted spot at the deadline as slowly as it can). Only what is
        // left beyond the full stretch stays a get on the run.
        // (the Beginner never hits at a sprint anyway, runHit: as it was)
        // (planted, at most PLANT_REACH x a lunge (BODY.maxStretch) - a full stretch is only ever run into,
        // the body's stance stays within its limits, test/characterMotion.test.js - and never on clay,
        // where the slide is the planted get)
        const rP = Math.min(rT, PLANT_REACH * maxStretch);
        if (BRAKED_STRETCH && !slide && runLimit >= V && vArr >= V && stretch > 0 && lunge === 0 && dist > 1e-6 && rP > stretch + 0.02) {
          let best = runCost(vArr, runW) * (1 - (1 - slideRun) * slideShare(slide, vArr)) + stretchCost(stretch, maxStretch, fullW);
          // (never a planted stretch that puts more pressure on the shot than the run would: the
          // error rates by level stay as calibrated; shotMaker.pressureOf's stretch and run terms)
          const prRun = stretchPressure(stretch / maxStretch) + 0.9 + PLANT_SLACK;
          for (let j = 1; j <= 3; j++) {
            const L = stretch + ((rP - stretch) * j) / 3;
            const vL = Math.min(V, arrivalSpeed(dist - L, avail, Math.max(0, vToward), A, D, V));
            const rf = (vL - 1.2) / (0.7 * V - 1.2);
            if (stretchPressure(L / maxStretch) + 0.9 * (rf < 0 ? 0 : rf > 1 ? 1 : rf) > prRun) continue;
            const cL = runCost(vL, runW) * (1 - (1 - slideRun) * slideShare(slide, vL)) + stretchCost(L, maxStretch, fullW);
            if (cL < best) {
              best = cL;
              lunge = L;
              vArr = vL;
            }
          }
          if (lunge > 0) {
            stretch = lunge;
            _cand.feet.set(fx - (dx / dist) * lunge, 0, fz - (dz / dist) * lunge);
          }
        }
        _cand.lunge = lunge;
        if (vArr > runLimit) {
          // this player does not hit balls at a sprint: it would not get there
          // in any shape to play it (chases it, usually too late)
          const deficit = tBal - avail;
          if (deficit < _chase.deficit) {
            copyPlan(_chase, _cand);
            _chase.valid = true;
            _chase.feasible = false;
            _chase.deficit = deficit;
            _chase.stretch = stretch;
            _chase.runFrac = 1;
            _chase.vArr = vArr;
            _chase.gated = true;
            _chase.cost = Infinity;
          }
          continue;
        }
        const late = tBal + setTime - avail; // > 0: not balanced (set) in time
        // (clay: a ball met sliding is played from a balanced base)
        const sk = slideShare(slide, vArr);
        let runFrac = vArr > 0 ? Math.min(1, 0.4 + vArr / (0.7 * V)) : late > 0 ? Math.min(0.4, late / setTime * 0.4) : 0;
        if (sk > 0) runFrac *= 1 - (1 - slide.press) * sk;
        // --- cost (seconds of discomfort)
        let cost = 1.1 * _cand.heightN * _cand.heightN;
        if (_cand.rising) cost += prof.riseCost * (1 - aggr) + (_B.y < 0.55 ? 0.35 : 0);
        const behind = zs * fz - COURT.halfLength;
        if (behind > prof.maxBehind) cost += 0.9 * (behind - prof.maxBehind);
        if (behind > 0) cost += prof.holdBase * aggr * behind; // aggressive players hold the baseline
        // a short ball to attack: move in and take it around the baseline
        // or inside, not from where the rally was played
        if (opts.stepIn > 0) cost += opts.stepIn * Math.max(0, behind + 0.3);
        // coming in behind this ball: take it early, inside the court
        if (opts.approach) cost += 1.2 * Math.max(0, behind + 0.8) - 0.25 * Math.min(2.5, Math.max(0, -behind - 0.8)) - (_cand.rising ? 0.2 : 0);
        // hitting on the run is a last resort; arriving without time to set
        // the feet costs a little; waiting for a later, deeper ball is better
        cost += runCost(vArr, runW) * (1 - (1 - slideRun) * sk) + (late > 0 && vArr === 0 ? (0.6 * late) / setTime : 0);
        cost += (2.4 * Math.min(stretch, maxStretch)) / maxStretch + 0.1 * dist;
        // beyond a lunge: a full stretch, the last resort
        if (stretch > maxStretch) cost += fullW * (stretch - maxStretch);
        // a re-plan once committed: keep to the spot the legs are already
        // heading for unless another one is clearly better
        if (prev) cost += 1.2 * hypot2(_cand.feet.x - prev.x, _cand.feet.z - prev.z);
        if (volley) cost += atNet ? (opts.rushing ? NET_VOLLEY_RUSH : -0.45) : 0.6; // (closing pass: on the way in behind an approach, volley it: NET_VOLLEY_RUSH)
        if (type === 'overhead') cost += _B.y > 2.35 ? -0.25 : 0.15;
        if (type === 'backhand' || type === 'backhandVolley') cost += prof.bhPenalty;
        if (type === 'forehand') cost -= opts.forehandBias || 0;
        if (type === 'slice') {
          let sb = prof.sliceCost - (opts.sliceBias || 0);
          if (_B.y < 0.6) sb -= 0.15;
          if (stretch > 0.15 || runFrac > 0.5) sb -= 0.18;
          // a low ball on the run: slice it (a topspin swing at a ball
          // below the knee needs set feet)
          if (runFrac > 0.2 && _B.y < 0.5) sb -= prof.lowRunSlice || 0;
          cost += sb;
        }
        if (cost < _best.cost) {
          copyPlan(_best, _cand);
          _best.valid = true;
          _best.feasible = true;
          _best.stretch = stretch;
          _best.runFrac = runFrac;
          _best.vArr = vArr;
          _best.gated = false;
          _best.cost = cost;
          _best.deficit = 0;
        }
      }
    }
  }
  if (_best.valid) return copyPlan(out, _best);
  if (_chase.valid) return copyPlan(out, _chase);
  out.valid = false;
  out.feasible = false;
  return out;
}

// Where an incoming ball first lands relative to the court it must land in.
// Returns {lands: boolean (first bounce on this side), outBy: m (> 0 out,
// < 0 inside the nearest line), position (the bounce, shared)} in `out`.
export function judgeLanding(pred, side, service, out) {
  out.lands = false;
  out.outBy = Infinity;
  let b = null;
  for (const e of pred.events) {
    if (e.type === 'bounce') {
      b = e;
      break;
    }
  }
  if (!b) return out;
  out.position = b.position;
  const zs = zSign(side);
  if (zs * b.position.z <= 0) return out; // never got over the net
  out.lands = true;
  const x = b.position.x;
  const z = b.position.z;
  let xMin, xMax, zMin, zMax;
  if (service) {
    const box = serviceBox(service.server, service.serveSide);
    xMin = box.xMin;
    xMax = box.xMax;
    zMin = box.zMin;
    zMax = box.zMax;
  } else {
    xMin = -COURT.singlesHalf;
    xMax = COURT.singlesHalf;
    zMin = zs > 0 ? 0 : -COURT.halfLength;
    zMax = zs > 0 ? COURT.halfLength : 0;
  }
  // signed distance outside the rectangle (negative inside); the net edge
  // does not count (the ball is over), only the lines
  const ox = Math.max(xMin - x, x - xMax);
  const oz = zs > 0 ? z - zMax : zMin - z;
  out.outBy = Math.max(ox, oz);
  out.inByRules = isIn(b.position, service ? { service } : { side });
  return out;
}
