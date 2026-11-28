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
import { timeToReachInto } from './movement.js';
import { netYaw, wrapAngle, yawToward } from './tactics.js';
import { hypot2 } from '../physics/hypot.js';

export const PLAN_STEP = 1 / 60; // s between candidate contact times
const MIN_WINDUP = 0.12; // s of preparation the shortest stroke still needs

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
//          keeps the preparation time already spent)}
// Writes the chosen plan into `out` and returns it (out.valid false if the
// ball never becomes playable on this side).
export function planIntercept(pred, nowRel, reactLeft, me, out) {
  const { side, handed, position: P, velocity: Vp, prof, opts } = me;
  const zs = zSign(side);
  const V = prof.maxSpeed;
  // with a loaded first step (good split) the run starts harder
  const A = me.burst ? 0.5 * (prof.accel + prof.burst) : prof.accel;
  _lim.maxSpeed = V;
  _lim.accel = A;
  const D = prof.decel;
  _lim.decel = D;
  const setTime = prof.setTime;
  const aggr = prof.aggression;
  const maxStretch = BODY.maxStretch;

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
  const atNet = zs * P.z < COURT.serviceLine + 2;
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
        // run without stopping, to within a full lunge of the spot
        let tReach = 0;
        if (dist > maxStretch) {
          const r = (dist - maxStretch) / dist;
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
        if (!feasible) {
          const deficit = tReach - avail;
          if (deficit < _chase.deficit) {
            copyPlan(_chase, _cand);
            _chase.valid = true;
            _chase.feasible = false;
            _chase.deficit = deficit;
            _chase.stretch = maxStretch;
            _chase.runFrac = 1;
            _chase.cost = Infinity;
          }
          continue;
        }
        // how much of a lunge / run it will be
        let stretch = 0;
        if (dist > 0) {
          const vToward = dist > 1e-6 ? (Vp.x * dx + Vp.z * dz) / dist : 0;
          const cov = coverable(vToward, avail, V, A);
          stretch = Math.min(maxStretch, Math.max(0, dist - cov));
        }
        const late = tBal + setTime - avail;
        const runFrac = late > 0 ? Math.min(1, late / 0.45) : 0;
        // --- cost (seconds of discomfort)
        let cost = 1.1 * _cand.heightN * _cand.heightN;
        if (_cand.rising) cost += 0.3 * (1 - aggr) + (_B.y < 0.55 ? 0.35 : 0);
        const behind = zs * fz - COURT.halfLength;
        if (behind > prof.maxBehind) cost += 0.9 * (behind - prof.maxBehind);
        if (behind > 0) cost += 0.12 * aggr * behind; // aggressive players hold the baseline
        cost += 1.3 * runFrac + (2.4 * stretch) / maxStretch + 0.04 * dist;
        if (volley) cost += atNet ? -0.45 : 0.6;
        if (type === 'overhead') cost += _B.y > 2.35 ? -0.25 : 0.15;
        if (type === 'backhand' || type === 'backhandVolley') cost += prof.bhPenalty;
        if (type === 'forehand') cost -= opts.forehandBias || 0;
        if (type === 'slice') {
          let sb = 0.45 - (opts.sliceBias || 0);
          if (_B.y < 0.6) sb -= 0.15;
          if (stretch > 0.15 || runFrac > 0.5) sb -= 0.18;
          cost += sb;
        }
        if (cost < _best.cost) {
          copyPlan(_best, _cand);
          _best.valid = true;
          _best.feasible = true;
          _best.stretch = stretch;
          _best.runFrac = runFrac;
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
