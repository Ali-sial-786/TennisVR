// Headless tennis: two AIPlayers, the real ball simulator, the referee and
// the score, stepped at a fixed 1/120 s exactly the way the game wires them.
// It is the test bed for the AI's statistics AND the reference wiring for the
// integrator - read `_frame` for the per-frame order:
//
//   1. step the ball by dt; feed its events to the referee (bounce, net,
//      wall, rest) and bounces to both players (onBounce)
//   2. each player: update(dt, ctx) with ctx = {time, ball (the live state or
//      null), ballLive, opponentPosition, phase, canServe}
//   3. apply the returned Action: 'toss' -> ball.launch(position, velocity,
//      no spin); 'hit' -> ball.launch(position, velocity, spin), referee.onHit,
//      then onBallHit({by, state, serve, time}) to BOTH players
//   4. a referee Decision ends the attempt: 'fault' -> second serve,
//      'let' -> replay, 'point' -> MatchScore.pointWonBy + onPointOver.
//
// A new Referee is made for every serve attempt and both players get
// beginPoint({serving, serveSide, serveNumber}) before it. canServe for the
// server = the receiver reports readyToReceive (or a short timeout, as the
// game would do with its own between-point delay).
//
// Collects: rally lengths, shot speeds/spins per stroke, net clearances,
// bounce depths, time between contacts, errors by kind and type
// (net/long/wide), winners, aces, double faults, first-serve %, distance run,
// max speed, reach of every hit, limit violations, NaNs, hung points.
import * as THREE from 'three';
import { BallSim } from '../../src/physics/ballSim.js';
import { spinComponents } from '../../src/physics/flight.js';
import { Referee } from '../../src/game/referee.js';
import { MatchScore } from '../../src/game/score.js';
import { AIPlayer, AI_TUNING } from '../../src/ai/aiPlayer.js';
import { mulberry32 } from '../../src/ai/random.js';
import { NEAR, FAR, BALL, COURT, SURFACES, netHeightAt, other, kmh, rpm } from '../../src/core/constants.js';
import { contactPointFor } from '../../src/character/strokeSpec.js';

const SIDES = [NEAR, FAR];
const ZERO = new THREE.Vector3();
const _cp = new THREE.Vector3();
const _sc = {};

function emptyStats() {
  return {
    points: 0,
    pointsWon: { near: 0, far: 0 },
    serverWon: 0,
    rally: [], // hits in the deciding attempt, serve included (double fault = 0)
    shotsIn: [], // shots that landed in (ace = 1, missed return = 1, double fault = 0)
    shots: {}, // stroke -> {n, speed (km/h sum), spin (rpm sum), speeds: []}
    kinds: {}, // shot kind -> {n, errors, winners}
    netClear: [], // m, rally shots that crossed the net
    depth: [], // m inside the baseline, first bounce of rally shots that landed in
    between: [], // s between consecutive contacts, both players behind the baseline
    errors: { net: 0, long: 0, wide: 0 },
    reasons: {},
    reasonsBy: { near: {}, far: {} }, // point endings by the point's winner
    winners: 0,
    aces: 0,
    doubleFaults: 0,
    serves: { first: 0, firstIn: 0, second: 0, secondIn: 0, faultNet: 0, faultLong: 0, faultWide: 0, lets: 0 },
    servicePoints: 0,
    serveSpeed: { first: [], second: [] },
    distance: [], // m per player per point
    maxSpeed: { near: 0, far: 0 },
    maxAccel: { near: 0, far: 0 },
    maxYawRate: { near: 0, far: 0 },
    maxReach: 0, // worst racket-to-ball distance at a hit (m)
    maxHitOffset: 0, // action.position vs the real ball (m)
    violations: 0, // speed / acceleration / yaw-rate limit breaches
    nan: 0,
    timeouts: 0,
    badTosses: 0,
    contactSpeed: { near: [], far: [] }, // m/s, the hitter's feet at groundstroke contact
    splitSpeed: { near: [], far: [] }, // m/s, the feet as each split-step hop starts
    // groundstrokes by footwork at contact: errors of shots hit on the run vs set
    runShots: { set: { n: 0, errors: 0, speed: 0 }, run: { n: 0, errors: 0, speed: 0 } },
    // points in which a player came to the net (an approach, serve and volley,
    // a volley / overhead or any contact inside the service line + 0.5 m)
    netPoints: { near: { n: 0, won: 0 }, far: { n: 0, won: 0 } },
    matches: { near: 0, far: 0 }, // completed matches (sets with setsToWin 1) won
    planMs: [], // ms spent in update() on frames with planning
    frameMs: 0,
    frames: 0,
  };
}

export class HeadlessMatch {
  // near / far: {skill, handed, cooperative}; surface id; seed for both rngs.
  constructor({ near = { skill: 'club' }, far = { skill: 'club' }, surface = 'hard', seed = 1, dt = 1 / 120, setsToWin = 1, firstServer = NEAR, instant = true, maxPointTime = 150 } = {}) {
    this.surface = SURFACES[surface] || SURFACES.hard;
    this.dt = dt;
    this.instant = instant;
    this.maxPointTime = maxPointTime;
    this.ball = new BallSim({ surface: this.surface });
    this.score = new MatchScore({ setsToWin, firstServer });
    this.players = {
      near: new AIPlayer({ side: NEAR, surface: this.surface, rng: mulberry32(seed * 7919 + 1), ...near }),
      far: new AIPlayer({ side: FAR, surface: this.surface, rng: mulberry32(seed * 7919 + 2), ...far }),
    };
    this.skills = { near: this.players.near.skill, far: this.players.far.skill };
    this.time = 0;
    this.stats = emptyStats();
    this.events = [];
    this._ctx = { near: this._makeCtx(), far: this._makeCtx() };
    this._prevVel = { near: new THREE.Vector3(), far: new THREE.Vector3() };
    this._prevYaw = { near: 0, far: 0 };
    this._hop = { near: false, far: false };
    this._prevPos = { near: new THREE.Vector3(), far: new THREE.Vector3() };
    this.timing = false; // measure update() cost
    this.onFrame = null; // optional per-frame hook (match, frameInfo)
  }

  _makeCtx() {
    return { time: 0, ball: null, ballLive: false, opponentPosition: null, phase: 'serve', canServe: false };
  }

  // Play n points (a new match starts when one finishes). Returns stats.
  play(n) {
    for (let i = 0; i < n; i++) {
      if (this.score.isOver) this.score.reset();
      this.playPoint();
    }
    return this.stats;
  }

  playPoint() {
    const server = this.score.server;
    const serveSide = this.score.serveSide;
    let serveNumber = 1;
    let decision = null;
    let attempt = null;
    for (let guard = 0; guard < 8; guard++) {
      attempt = this._playAttempt(server, serveSide, serveNumber);
      decision = attempt.decision;
      if (decision.type === 'fault') {
        serveNumber = 2;
        continue;
      }
      if (decision.type === 'let') {
        this.stats.serves.lets++;
        continue;
      }
      break;
    }
    const st = this.stats;
    const winner = decision.winner;
    st.points++;
    st.servicePoints++;
    st.pointsWon[winner]++;
    if (winner === server) st.serverWon++;
    st.reasons[decision.reason] = (st.reasons[decision.reason] || 0) + 1;
    st.reasonsBy[winner][decision.reason] = (st.reasonsBy[winner][decision.reason] || 0) + 1;
    const hits = decision.reason === 'double-fault' ? 0 : attempt.hits.length;
    const errorEnd = decision.reason === 'out' || decision.reason === 'net' || decision.reason === 'service-winner';
    st.rally.push(hits);
    st.shotsIn.push(decision.reason === 'double-fault' ? 0 : errorEnd ? hits - 1 : hits);
    if (decision.reason === 'winner') st.winners++;
    if (decision.reason === 'ace') st.aces++;
    if (decision.reason === 'double-fault') st.doubleFaults++;
    // outcome of the last rally shot by kind
    const last = attempt.hits[attempt.hits.length - 1];
    if (last && !last.serve && decision.reason !== 'double-fault') {
      const k = (st.kinds[last.kind] ||= { n: 0, errors: 0, winners: 0 });
      if (errorEnd) {
        k.errors++;
        const b = attempt.lastBounce;
        if (decision.reason === 'net' || decision.call === 'NET' || !b || Math.sign(b.z) === Math.sign(last.from.z)) st.errors.net++;
        else if (Math.abs(b.z) > COURT.halfLength) st.errors.long++;
        else st.errors.wide++;
      } else if (decision.reason === 'winner') k.winners++;
    }
    for (const h of attempt.hits) {
      if (h.serve) continue;
      const k = (st.kinds[h.kind] ||= { n: 0, errors: 0, winners: 0 });
      k.n++;
      if (h.ground) {
        const r = h.runSpeed > 2 ? st.runShots.run : st.runShots.set;
        r.n++;
        r.speed += kmh(h.speedMps);
        if (h === last && errorEnd) r.errors++;
      }
    }
    for (const side of SIDES) {
      if (this.players[side].netRushing) attempt.net[side] = true; // (coming in when the point ended)
      if (!attempt.net[side]) continue;
      st.netPoints[side].n++;
      if (winner === side) st.netPoints[side].won++;
    }
    for (const side of SIDES) {
      st.distance.push(attempt.dist[side]);
      this.players[side].onPointOver({ winner, reason: decision.reason });
    }
    // let the players react for a moment (exercises the 'over' state)
    for (let i = 0; i < 30; i++) this._think('over', null, null);
    this.score.pointWonBy(winner);
    if (this.score.isOver) st.matches[this.score.winner]++;
    return { decision, hits: attempt.hits.length, server };
  }

  _playAttempt(server, serveSide, serveNumber) {
    const ball = this.ball;
    const ref = new Referee({ server, serveSide, serveNumber });
    for (const side of SIDES) this.players[side].beginPoint({ serving: side === server, serveSide, serveNumber, instant: this.instant });
    ball.stop();
    ball.active = false;
    const rec = {
      decision: null,
      hits: [],
      dist: { near: 0, far: 0 },
      net: { near: false, far: false },
      lastBounce: null,
      ref,
      serveNumber,
      start: this.time,
      lastHitTime: -1,
      lastHitter: null,
      prevBallZ: 0,
      awaitingBounce: false,
      crossed: false,
    };
    for (const side of SIDES) {
      this._prevPos[side].copy(this.players[side].pose.position);
      this._prevVel[side].copy(this.players[side].pose.velocity);
      this._prevYaw[side] = this.players[side].pose.yaw;
    }
    while (!rec.decision) {
      this._frame(rec);
      if (this.time - rec.start > this.maxPointTime) {
        this.stats.timeouts++;
        rec.decision = { type: 'point', winner: other(server), reason: 'timeout', call: '' };
      }
    }
    return rec;
  }

  // One frame of the game loop.
  _frame(rec) {
    const ball = this.ball;
    const ref = rec.ref;
    const dt = this.dt;
    this.time += dt;
    const st = this.stats;

    // 1. the ball
    const events = this.events;
    events.length = 0;
    const zBefore = ball.state.position.z;
    const yBefore = ball.state.position.y;
    const xBefore = ball.state.position.x;
    if (ball.active) ball.step(dt, events);
    if (ball.active && rec.lastHitter && !rec.crossed && zBefore * ball.state.position.z < 0) {
      // net clearance of the shot, from the real flight (linear within the frame)
      const z1 = ball.state.position.z;
      const u = zBefore / (zBefore - z1);
      const x = xBefore + u * (ball.state.position.x - xBefore);
      const y = yBefore + u * (ball.state.position.y - yBefore);
      rec.crossed = true;
      if (!rec.hits[rec.hits.length - 1].serve) st.netClear.push(y - BALL.radius - netHeightAt(x));
    }
    for (const e of events) {
      let d = null;
      if (e.type === 'bounce') {
        if (ref.phase === 'serve') {
          // a dropped toss: the server catches it and goes again
          st.badTosses++;
          ball.stop();
          ball.active = false;
          continue;
        }
        if (rec.awaitingBounce) {
          rec.awaitingBounce = false;
          rec.lastBounce = e.position;
          const h = rec.hits[rec.hits.length - 1];
          const inside = COURT.halfLength - Math.abs(e.position.z);
          if (h && !h.serve && Math.sign(e.position.z) !== Math.sign(h.from.z) && inside >= -0.03 && Math.abs(e.position.x) <= COURT.singlesHalf + 0.03) st.depth.push(inside);
          if (h && h.serve) this._serveBounce(rec, e.position);
        }
        d = ref.onBounce(e.position);
        for (const side of SIDES) this.players[side].onBounce({ position: e.position });
      } else if (e.type === 'net') d = ref.onNet(e.kind);
      else if (e.type === 'wall') d = ref.onWall();
      else if (e.type === 'rest') d = ref.onRest();
      if (d) {
        rec.decision = d;
        if (d.type === 'fault' && rec.hits.length === 1 && !rec.serveCounted) this._serveFault(rec, d);
        return;
      }
    }
    // 2 + 3. the players
    const phase = ref.phase === 'serve' ? 'serve' : 'rally';
    this._think(phase, rec, ref);
  }

  _think(phase, rec, ref) {
    const ball = this.ball;
    const dt = this.dt;
    const st = this.stats;
    if (!rec) this.time += dt;
    for (const side of SIDES) {
      const ai = this.players[side];
      const opp = this.players[other(side)];
      const ctx = this._ctx[side];
      ctx.time = this.time;
      ctx.ball = ball.active ? ball.state : null;
      ctx.ballLive = !!rec;
      ctx.opponentPosition = opp.pose.position;
      ctx.phase = phase;
      // the receiver must be set (or the game's patience runs out)
      ctx.canServe = opp.readyToReceive || (rec ? this.time - rec.start > 8 : false);
      let t0 = 0;
      if (this.timing) t0 = performance.now();
      const act = ai.update(dt, ctx);
      if (this.timing) {
        const ms = performance.now() - t0;
        st.frameMs += ms;
        st.frames++;
        if (ms > 0.05) st.planMs.push(ms);
      }
      this._checkPose(side, ai);
      if (!act || !rec) continue;
      if (act.type === 'toss') {
        ball.launch(act.position, act.velocity, ZERO);
        continue;
      }
      // a hit: the racket must really be at the ball
      const off = ball.active ? act.position.distanceTo(ball.state.position) : Infinity;
      st.maxHitOffset = Math.max(st.maxHitOffset, off);
      contactPointFor(act.stroke, ai.pose.position, ai.pose.yaw, ai.handed, act.position.y, _cp);
      const reach = Math.hypot(_cp.x - act.position.x, _cp.z - act.position.z);
      st.maxReach = Math.max(st.maxReach, reach);
      ball.launch(act.position, act.velocity, act.spin);
      const d = ref.onHit(side);
      this._recordHit(rec, side, ai, act);
      for (const s of SIDES) this.players[s].onBallHit({ by: side, state: ball.state, serve: act.serve, time: this.time });
      if (d && !rec.decision) rec.decision = d;
    }
    if (rec) {
      for (const side of SIDES) rec.dist[side] += this.players[side].pose.position.distanceTo(this._prevPos[side]);
      for (const side of SIDES) this._prevPos[side].copy(this.players[side].pose.position);
    }
  }

  _recordHit(rec, side, ai, act) {
    const st = this.stats;
    const h = {
      side,
      time: this.time,
      stroke: act.stroke,
      serve: act.serve,
      kind: ai.lastHit.kind,
      speed: kmh(act.speed),
      from: act.position.clone(),
      behind: Math.abs(act.position.z) > COURT.halfLength - 1,
      ground: act.stroke === 'forehand' || act.stroke === 'backhand' || act.stroke === 'slice',
      runSpeed: Math.hypot(ai.pose.velocity.x, ai.pose.velocity.z),
      speedMps: act.speed,
    };
    // a net point: this shot taken at the net (or a volley), or a player at or on the way to the net as
    // the other one plays (closing fixes: an approach is followed in only behind a good approach shot,
    // aiPlayer.js APPROACH_OK, so the approach shot alone, at its contact, no longer counts: was
    // `ai.netRushing || h.kind === 'approach'` here)
    if (!act.serve && (Math.abs(act.position.z) < COURT.serviceLine + 0.5 || act.stroke === 'forehandVolley' || act.stroke === 'backhandVolley')) rec.net[side] = true;
    for (const s of SIDES) if (s !== side && this.players[s].netRushing) rec.net[s] = true;
    if (h.ground && !act.serve) st.contactSpeed[side].push(h.runSpeed);
    spinComponents(act.velocity, act.spin, _sc);
    h.spin = rpm(_sc.topspin);
    const prev = rec.hits[rec.hits.length - 1];
    if (prev && !prev.serve && !h.serve && prev.behind && h.behind) st.between.push(h.time - prev.time);
    rec.hits.push(h);
    rec.lastHitter = side;
    rec.crossed = false;
    rec.awaitingBounce = true;
    if (act.serve) {
      if (rec.serveNumber === 1) st.serves.first++;
      else st.serves.second++;
      (rec.serveNumber === 1 ? st.serveSpeed.first : st.serveSpeed.second).push(h.speed);
      rec.serveCounted = false;
      return;
    }
    const s = (st.shots[act.stroke] ||= { n: 0, speed: 0, spin: 0, speeds: [], spins: [] });
    s.n++;
    s.speed += h.speed;
    s.spin += h.spin;
    s.speeds.push(h.speed);
    s.spins.push(h.spin);
  }

  _serveBounce(rec, p) {
    const st = this.stats;
    const ref = rec.ref;
    // the referee decides right after this; count with the same rule
    const box = this._box(ref);
    const ok = p.x >= box.xMin - 0.03 && p.x <= box.xMax + 0.03 && (box.zMax === 0 ? p.z < 0 && p.z >= box.zMin - 0.03 : p.z > 0 && p.z <= box.zMax + 0.03);
    if (ok && !ref.letPending) {
      if (rec.serveNumber === 1) st.serves.firstIn++;
      else st.serves.secondIn++;
    } else if (!ok) {
      if (Math.sign(p.z) !== Math.sign(rec.hits[0].from.z) && Math.abs(p.z) > COURT.serviceLine + 0.03) st.serves.faultLong++;
      else if (Math.sign(p.z) !== Math.sign(rec.hits[0].from.z)) st.serves.faultWide++;
      else st.serves.faultNet++;
    }
    rec.serveCounted = true;
  }

  _serveFault(rec, d) {
    // a serve fault decided without a bounce on the far side (net, wall)
    if (d.reason === 'net') this.stats.serves.faultNet++;
    else this.stats.serves.faultLong++;
    rec.serveCounted = true;
  }

  _box(ref) {
    const xs = (ref.server === NEAR ? -1 : 1) * (ref.serveSide === 'ad' ? -1 : 1);
    const zs = ref.server === NEAR ? -1 : 1;
    const half = COURT.lineWidth / 2;
    return {
      xMin: xs < 0 ? -COURT.singlesHalf : -half,
      xMax: xs < 0 ? half : COURT.singlesHalf,
      zMin: zs < 0 ? -COURT.serviceLine : 0,
      zMax: zs < 0 ? 0 : COURT.serviceLine,
    };
  }

  // Per-frame physical sanity of a player's pose.
  _checkPose(side, ai) {
    const st = this.stats;
    const pose = ai.pose;
    const p = ai.prof;
    const dt = this.dt;
    const v = pose.velocity;
    const sp = Math.hypot(v.x, v.z);
    const acc = Math.hypot(v.x - this._prevVel[side].x, v.z - this._prevVel[side].z) / dt;
    const yawRate = Math.abs(Math.atan2(Math.sin(pose.yaw - this._prevYaw[side]), Math.cos(pose.yaw - this._prevYaw[side]))) / dt;
    st.maxSpeed[side] = Math.max(st.maxSpeed[side], sp);
    st.maxAccel[side] = Math.max(st.maxAccel[side], acc);
    st.maxYawRate[side] = Math.max(st.maxYawRate[side], yawRate);
    if (sp > p.maxSpeed + 1e-6 || acc > Math.max(p.accel, p.decel, p.burst) + 1e-6 || yawRate > AI_TUNING.yawRate + 1e-6) st.violations++;
    if (!Number.isFinite(pose.position.x + pose.position.z + pose.yaw + v.x + v.z + pose.lookAt.x + pose.lookAt.y + pose.lookAt.z) || pose.position.y !== 0) st.nan++;
    if (pose.stroke && !Number.isFinite(pose.stroke.t + pose.stroke.contactPoint.x + pose.stroke.swingDir.x + pose.stroke.topspin + pose.stroke.power)) st.nan++;
    // speed as the split-step hop starts (rally and return splits)
    const hop = typeof pose.splitStep === 'number';
    if (hop && !this._hop[side]) st.splitSpeed[side].push(sp);
    this._hop[side] = hop;
    this._prevVel[side].copy(v);
    this._prevYaw[side] = pose.yaw;
  }
}

// --- summaries ------------------------------------------------------------------------

export const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
export const fraction = (a, pred) => (a.length ? a.filter(pred).length / a.length : NaN);

export function summarize(stats) {
  const s = stats;
  const fh = s.shots.forehand || { n: 0, speed: 0, spin: 0 };
  const bh = s.shots.backhand || { n: 0, speed: 0, spin: 0 };
  const neutral = s.kinds.neutral || { n: 0, errors: 0 };
  let rallyShots = 0;
  let rallyErrors = 0;
  for (const k of Object.values(s.kinds)) {
    rallyShots += k.n;
    rallyErrors += k.errors;
  }
  const firstPct = s.serves.first ? s.serves.firstIn / s.serves.first : NaN;
  const secondPct = s.serves.second ? s.serves.secondIn / s.serves.second : NaN;
  const totalServes = s.serves.first + s.serves.second;
  return {
    points: s.points,
    meanRally: mean(s.rally),
    meanShotsIn: mean(s.shotsIn),
    shortPoints: fraction(s.shotsIn, (x) => x <= 4),
    between: mean(s.between),
    fhSpeed: fh.n ? fh.speed / fh.n : NaN,
    fhSpin: fh.n ? fh.spin / fh.n : NaN,
    bhSpeed: bh.n ? bh.speed / bh.n : NaN,
    bhSpin: bh.n ? bh.spin / bh.n : NaN,
    netClear: mean(s.netClear),
    depth: mean(s.depth),
    firstPct,
    secondPct,
    firstSpeed: mean(s.serveSpeed.first),
    secondSpeed: mean(s.serveSpeed.second),
    acePct: totalServes ? s.aces / totalServes : NaN,
    dfPct: s.servicePoints ? s.doubleFaults / s.servicePoints : NaN,
    serverWon: s.points ? s.serverWon / s.points : NaN,
    neutralErr: neutral.n ? neutral.errors / neutral.n : NaN,
    rallyErr: rallyShots ? rallyErrors / rallyShots : NaN,
    winners: s.winners,
    errors: s.errors,
    distance: mean(s.distance),
    maxSpeed: s.maxSpeed,
    nearWon: s.points ? s.pointsWon.near / s.points : NaN,
  };
}

const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '  - ');
const pct = (x) => (Number.isFinite(x) ? (100 * x).toFixed(0) + '%' : ' - ');

export function statsRow(label, stats) {
  const m = summarize(stats);
  return [
    label.padEnd(18),
    String(m.points).padStart(4),
    f(m.meanShotsIn).padStart(5),
    pct(m.shortPoints).padStart(5),
    f(m.between, 2).padStart(5),
    `${f(m.fhSpeed, 0)}/${f(m.fhSpin, 0)}`.padStart(9),
    `${f(m.bhSpeed, 0)}/${f(m.bhSpin, 0)}`.padStart(9),
    f(m.netClear, 2).padStart(5),
    f(m.depth, 1).padStart(5),
    `${pct(m.firstPct)}/${pct(m.secondPct)}`.padStart(8),
    `${f(m.firstSpeed, 0)}/${f(m.secondSpeed, 0)}`.padStart(8),
    pct(m.acePct).padStart(4),
    pct(m.dfPct).padStart(4),
    pct(m.serverWon).padStart(5),
    pct(m.neutralErr).padStart(5),
    pct(m.rallyErr).padStart(5),
    `${m.errors.net}/${m.errors.long}/${m.errors.wide}`.padStart(10),
    String(m.winners).padStart(4),
    f(m.distance, 1).padStart(5),
    `${f(m.maxSpeed.near, 1)}/${f(m.maxSpeed.far, 1)}`.padStart(8),
    pct(m.nearWon).padStart(5),
  ].join(' ');
}

export const STATS_HEADER = [
  'pairing'.padEnd(18),
  ' pts',
  'rally',
  '  <=4',
  ' gap',
  '  FH km/h',
  '  BH km/h',
  ' clr',
  'depth',
  ' 1st/2nd',
  ' srv kmh',
  'ace',
  '  DF',
  ' srvW',
  ' nErr',
  ' rErr',
  'net/lng/wd',
  ' win',
  ' dist',
  '  vmax',
  ' nearW',
].join(' ');
