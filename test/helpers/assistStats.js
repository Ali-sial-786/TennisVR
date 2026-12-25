// Play-style statistics: a SloppyHuman (or RobotHuman) through the real human
// pipeline against the CPU for a number of points, and what happened.
// Used by test/assistPlay.test.js (smaller samples, wide bands) and
// tools/assist-stats.mjs (the full table in docs/dev/reports/assist.md).
//
// Per cell:
//   contact      share of swings at reachable rally balls that touched the ball
//   landedIn     share of those contacts that went over and landed in
//   serve        per service point of yours: first serve in, in after a
//                fault, double fault; toss retries per service point
//   rally        mean shots that landed in per point (ace 1, double fault 0,
//                an error does not count), as test/aiMatch.test.js
//   won          share of the points the human won
//   incoming     what the CPU sent you: launch and bounce speed, height and
//                sideways miss of your forehand contact point where the ball
//                passes 0.45 m in front of where you stood when it was hit,
//                time from its hit to that plane and to your real contact
//   serveIn      the CPU's serves: speed, bounce distance from the box centre
//                and from the nearest line
import * as THREE from 'three';
import { TennisGame } from '../../src/game/game.js';
import { HumanShell } from '../../src/game/humanShell.js';
import { RobotHuman } from '../../src/game/robotHuman.js';
import { SloppyHuman, NoviceHuman, NOVICE_VARIANTS } from './sloppyHuman.js';
import { diag } from '../../src/game/diag.js';
import { NEAR, FAR, SURFACES, kmh } from '../../src/core/constants.js';
import { predict, crossTime, sampleAt } from '../../src/physics/ballSim.js';
import { serviceBox } from '../../src/game/referee.js';

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const pctl = (a, q) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
};
export const stats = { mean, pctl };

export function pearson(xs, ys) {
  const n = xs.length;
  if (n < 3) return NaN;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

const _p = new THREE.Vector3();

// What a CPU ball does on its way to you (from its launch state).
function incoming(state, surface, head, side, serve) {
  const pred = predict(state, surface, { maxTime: 4, maxBounces: 2, sample: 1 / 120 });
  const b = pred.events.find((e) => e.type === 'bounce');
  if (!b || b.position.z <= 0) return null;
  const zc = head.z - 0.45;
  const t = crossTime(pred, zc, b.t);
  const r = { launchKmh: kmh(state.velocity.length()), bounceKmh: kmh(b.velocityIn ? b.velocityIn.length() : b.velocity.length()), bounce: b.position.clone(), serve };
  if (t !== null) {
    sampleAt(pred, t, _p, null);
    r.height = _p.y;
    r.tPlane = t;
    r.lateral = (_p.x - (head.x + side * 0.65)) * side; // + toward the forehand side of the forehand point
    r.fromBody = Math.abs(_p.x - head.x);
  }
  return r;
}

// opts: {assist, difficulty, points, seed, hand, surface, dt (or fps), player: 'sloppy' | 'novice' | 'robot', sloppy, mode,
//        shell: HumanShell settings (moveDir, recover, stance, autoMove, autoMoveStyle),
//        variant: a NOVICE_VARIANTS name (the novice's sloppy overrides, standHeight, hand)}
//
// Carry statistics (round 5b, S.carry): every frame the rig moves without
// the player's stick (Auto-move's carry, the recovery glide, and the frame
// they stop): peak speed, acceleration and jerk (finite differences of the
// rig's velocity), brake frames (slowing faster than BRAKE m/s^2); and per
// opponent ball the player went for: the metres carried and whether the
// carry was over before the ball reached the comfortable spot.
let S_coachTrace = [];
export const CARRY_BRAKE = 6; // m/s^2: a brake harder than this is a hard brake
export function playCell(opts = {}) {
  const V = opts.variant ? NOVICE_VARIANTS[opts.variant] : null;
  if (opts.variant && !V) throw new Error(`unknown variant ${opts.variant}`);
  const { assist = 'off', difficulty = 'rookie', points = 100, seed = 1, surface = 'hard', player = 'sloppy', mode = 'match', maxMinutes = 400 } = opts;
  const hand = (V && V.hand) || opts.hand || 'right';
  const sloppyOpts = V && V.sloppy ? { ...V.sloppy, ...(opts.sloppy || {}) } : opts.sloppy;
  const standHeight = (V && V.standHeight) || opts.standHeight || undefined;
  const dt = opts.fps ? 1 / opts.fps : opts.dt || 1 / 72;
  const game = new TennisGame({ seed, sets: 3, difficulty, assist, hand, surface, mode, coach: opts.coach || 'off' });
  if (opts.tweak) opts.tweak(game); // tuning experiments (tools/assist-stats.mjs never passes one)
  const shell = new HumanShell(new THREE.Group(), { settings: { hand, ...(opts.shell || {}) } });
  const hopts = { seed: seed + 1000, hand, sloppy: sloppyOpts };
  if (standHeight) hopts.standHeight = standHeight;
  const human = player === 'robot' ? new RobotHuman({ seed: seed + 1000, hand }) : player === 'novice' || V ? new NoviceHuman(hopts) : new SloppyHuman(hopts);
  S_coachTrace = [];
  diag.reset();
  const side = hand === 'left' ? -1 : 1;
  const surf = SURFACES[surface];
  const S = {
    assist, difficulty, player,
    points: 0, won: 0, shotsIn: [], rallyHits: [],
    service: { points: 0, in1: 0, in2: 0, df: 0, faults: 0 },
    tossRetries: 0, tosses: 0, idealTosses: 0, drops: 0,
    incoming: [], cpuServes: [], contactDelay: [],
    hitSpeeds: [], swingSpeeds: [], headingErr: [], humanHitKmh: [], serveKmh: [],
    reasons: {},
    stepMs: { hit: [], other: [] },
    windowHits: 0, // contacts made through the contact-time window (racketPhysics TIME_WINDOW)
    shotKinds: {}, // the Play style's shot kinds (assist.assistShot: ground / volley / smash / serve) and serve kinds
    windowJumps: [], // how far the ball was moved to the strings for them (m)
    snaps: [], // Easy: how far the strings were from the ball at its contacts (m: the drawn ball's ease)
    contactKinds: {}, // Easy: zone / late / early / bunt / block
    autoMoveM: 0, // m Auto-move carried the player
    autoMoveMax: 0, // m/s its fastest
    frames: 0,
    variant: opts.variant || 'base',
    // the rig's motion the player did not make with the stick (see the header)
    carry: { peakV: 0, carryPeakV: 0, peakA: 0, peakJ: 0, hardBrakes: 0, brakeMax: 0, recoverM: 0, blinks: 0, perBall: [], arrived: 0, balls: 0 },
  };
  const CS = S.carry;
  let vpx = 0;
  let vpz = 0;
  let apx = 0;
  let apz = 0;
  let wasMoving = false;
  let ball = null; // the opponent's ball the carry is for: {carried, comfortAt, lastMove, version}
  const endBall = () => {
    if (ball && ball.comfortAt >= 0) {
      CS.perBall.push(ball.carried);
      CS.balls++;
      if (ball.lastMove < 0 || ball.lastMove <= ball.comfortAt - 0.05) CS.arrived++;
    }
    ball = null;
  };
  let lastFar = null; // the CPU's last rally hit: {time}
  let coachBalls = 0;
  let svPoint = null;
  let readyAt = -1; // your serve: the ball in your hand since (game time; the toss ends the wait)
  S.tossWait = []; // s from the ball in your hand to the toss
  S.tossStalls = 0;
  const maxFrames = Math.round((maxMinutes * 60) / dt);
  while (S.points < points && S.frames < maxFrames) {
    const xr = human.update(dt, game, shell);
    const hx0 = shell.rig.position.x;
    const hz0 = shell.rig.position.z;
    const inp = shell.update(dt, xr, game);
    if (shell.autoMoving) {
      S.autoMoveM += shell.loco.speed * dt;
      if (shell.loco.speed > S.autoMoveMax) S.autoMoveMax = shell.loco.speed;
    }
    // ---- the carry's feel (the rig's velocity; a blink is an instant move, counted apart)
    {
      const lv = shell.loco.velocity;
      const sp = Math.hypot(lv.x, lv.z);
      const stick = xr.hands[shell.moveHand] && xr.hands[shell.moveHand].stick;
      const own = !!stick && (stick.x !== 0 || stick.y !== 0) && !(opts.variant === 'driftStick');
      const moving = !own && (shell.autoMoving || shell.recovering || sp > 1e-3);
      const ax = (lv.x - vpx) / dt;
      const az = (lv.z - vpz) / dt;
      if ((moving || wasMoving) && !shell.loco.jumped) {
        const a = Math.hypot(ax, az);
        const j = Math.hypot(ax - apx, az - apz) / dt;
        if (sp > CS.peakV) CS.peakV = sp;
        if (shell.autoMoving && sp > CS.carryPeakV) CS.carryPeakV = sp;
        if (j > CS.peakJ) CS.peakJ = j;
        // speeding up (or turning) vs slowing down: the acceleration you feel, and the brakes
        const slowing = sp < Math.hypot(vpx, vpz) - 1e-9;
        if (!slowing && a > CS.peakA) CS.peakA = a;
        if (slowing && a > CS.brakeMax) CS.brakeMax = a;
        if (slowing && a > CARRY_BRAKE) CS.hardBrakes++;
        if (shell.recovering) CS.recoverM += sp * dt;
      }
      if (shell.blinked) CS.blinks++;
      vpx = lv.x;
      vpz = lv.z;
      apx = moving ? ax : 0;
      apz = moving ? az : 0;
      wasMoving = moving;
      if (ball) {
        if (shell.autoMoving || shell.blinked) {
          ball.carried += shell.blinked ? Math.hypot(shell.rig.position.x - hx0, shell.rig.position.z - hz0) : sp * dt;
          ball.lastMove = game.time;
        }
        const c = game.comfort;
        if (c && c.ready && c.version !== ball.version) {
          ball.version = c.version;
          ball.comfortAt = c.at;
        }
      }
    }
    const from = game.events.length;
    const vIn = game.ball.state.velocity.length();
    const t0 = performance.now();
    game.step(dt, inp);
    const ms = performance.now() - t0;
    human.observe(game.events, from);
    S.frames++;
    let humanHit = false;
    for (const e of game.events) {
      if (e.type === 'hit' && !e.dead) {
        if (e.by === FAR) {
          const st = game.ball.state;
          const inc = incoming({ position: st.position, velocity: st.velocity, spin: st.spin }, surf, shell.headWorld(new THREE.Vector3()), side, e.serve);
          if (inc) (e.serve ? S.cpuServes : S.incoming).push(inc);
          if (inc && e.serve) {
            const box = serviceBox(FAR, game.serveSide);
            const cx = (box.xMin + box.xMax) / 2;
            const cz = (box.zMin + box.zMax) / 2;
            inc.fromCentre = Math.hypot(inc.bounce.x - cx, inc.bounce.z - cz);
            inc.toLine = Math.min(inc.bounce.x - box.xMin, box.xMax - inc.bounce.x, inc.bounce.z - box.zMin, box.zMax - inc.bounce.z);
          }
          lastFar = { time: game.time };
          endBall();
          ball = { carried: 0, comfortAt: -1, lastMove: -1, version: -1 };
        } else if (e.human) {
          humanHit = true;
          endBall();
          const la = e.assist;
          if (la) {
            const k = la.serveKind ? `serve:${la.serveKind}` : la.shot;
            S.shotKinds[k] = (S.shotKinds[k] || 0) + 1;
          }
          if (la && la.shift) {
            S.windowHits++;
            S.windowJumps.push(Math.abs(la.shift) * vIn);
          }
          if (la && la.snap !== undefined && game.assist === 'easy') S.snaps.push(la.snap);
          if (la && game.assist === 'easy') {
            const k = la.kind === 'bunt' || la.kind === 'block' ? la.kind : la.shift < 0 ? 'late' : la.shift > 0 ? 'early' : 'zone';
            S.contactKinds[k] = (S.contactKinds[k] || 0) + 1;
          }
          if (lastFar) S.contactDelay.push(game.time - lastFar.time);
          lastFar = null;
          S.humanHitKmh.push(kmh(e.speed));
          if (e.serve) S.serveKmh.push(kmh(e.speed));
          S.hitSpeeds.push(e.speed);
          S.swingSpeeds.push(e.racketSpeed);
          // the competent player's heading: intended (its target) vs actual
          const shot = human.shots[human.shots.length - 1];
          if (shot && shot.target && e.velocity && !e.serve) {
            const want = Math.atan2(shot.target.x - e.position.x, -(shot.target.z - e.position.z));
            const got = Math.atan2(e.velocity.x, -e.velocity.z);
            S.headingErr.push(Math.abs(((got - want + Math.PI) % (2 * Math.PI)) - Math.PI) * (180 / Math.PI));
          }
        }
      } else if (e.type === 'toss' && e.by === NEAR) {
        S.tosses++;
        if (e.ideal) S.idealTosses++;
        if (e.drop) S.drops++;
        if (readyAt >= 0) S.tossWait.push(game.time - readyAt);
        readyAt = -1;
      } else if (e.type === 'tossRetry' && e.by === NEAR) S.tossRetries++;
      else if (e.type === 'serveReady' && e.server === NEAR) {
        if (e.serveNumber === 1 && !svPoint) svPoint = { faults: 0 };
        if (readyAt >= 0) S.tossStalls++;
        readyAt = game.time;
      }
      else if (e.type === 'decision') {
        const d = e.decision;
        if (e.server === NEAR && svPoint) {
          if (d.type === 'fault') svPoint.faults++;
          else if (d.type === 'point') {
            S.service.points++;
            if (d.reason === 'double-fault') S.service.df++;
            else if (e.serveNumber === 1) S.service.in1++;
            else S.service.in2++;
            S.service.faults += svPoint.faults;
            svPoint = null;
          }
        }
        endBall();
        if (d.type === 'point') {
          S.points++;
          if (d.winner === NEAR) S.won++;
          S.reasons[d.reason] = (S.reasons[d.reason] || 0) + 1;
          const errorEnd = d.reason === 'out' || d.reason === 'net' || d.reason === 'service-winner';
          S.shotsIn.push(d.reason === 'double-fault' ? 0 : errorEnd ? e.rallyLength - 1 : e.rallyLength);
          S.rallyHits.push(e.rallyLength);
          lastFar = null;
        }
      }
    }
    (humanHit ? S.stepMs.hit : S.stepMs.other).push(ms);
    // the coach's state every 10 opponent balls (round 6: it must settle, never oscillate)
    if (game.coach.balls !== coachBalls) {
      coachBalls = game.coach.balls;
      if (coachBalls % 10 === 0) S_coachTrace.push({ balls: coachBalls, shiftMs: Math.round(game.coach.shift * 1000), widen: game.coach.widen, pace: game.coach.pace, bias: Math.round(game.coach.bias * 1000) });
    }
    game.events.length = 0;
    if (game.state === 'matchOver') game.restart();
  }
  // the human's swings
  const ground = human.shots.filter((s) => s.kind === 'ground' && s.reachable && (s.hit || s.missed));
  const contacts = ground.filter((s) => s.hit);
  const known = contacts.filter((s) => s.result);
  S.swings = ground.length;
  // returns of serve (the novice tags them): swung at, touched, could not reach
  const rets = human.shots.filter((s) => s.kind === 'ground' && s.ret);
  S.returns = { n: rets.length, swung: rets.filter((s) => s.reachable && (s.hit || s.missed)).length, hit: rets.filter((s) => s.hit).length, outOfReach: rets.filter((s) => s.outOfReach).length };
  S.serveRetosses = S.tossRetries;
  S.outOfReach = human.shots.filter((s) => s.kind === 'ground' && s.outOfReach).length; // stick-shy: planned, but not within reach at the contact
  S.contacts = contacts.length;
  S.contactsIn = known.filter((s) => s.result === 'in').length;
  S.contactsKnown = known.length;
  const serves = human.shots.filter((s) => s.kind === 'serve' && (s.hit || s.missed));
  S.serveSwings = serves.length;
  S.serveContacts = serves.filter((s) => s.hit).length;
  if (human.log) {
    const inc = human.log.incoming.filter((r) => !r.notMine && !r.out);
    S.reachable = inc.filter((r) => r.reachable).length;
    S.unreachable = inc.length - S.reachable;
  }
  S.assistedHits = game.stats.assistedHits;
  S.rescuedHits = game.stats.rescuedHits;
  S.human = human;
  S.diag = diag.snapshot();
  S.coachTrace = S_coachTrace;
  S.coach = game.coach;
  // the contact rate by the order of the balls it swung at (round 6: balls 1-10, 11-20, 21-40, ...)
  S.groundOrder = ground.map((x) => (x.hit ? 1 : 0));
  S.gameMinutes = (S.frames * dt) / 60;
  S.stalled = readyAt >= 0 && game.time - readyAt > 20 ? game.time - readyAt : 0; // still holding the ball to serve, for this long
  return S;
}

// The carry's numbers of a cell (see playCell).
export function carrySummary(S) {
  const C = S.carry;
  return {
    meanM: mean(C.perBall),
    p90M: pctl(C.perBall, 0.9),
    peakV: C.peakV,
    carryPeakV: C.carryPeakV,
    peakA: C.peakA,
    peakJ: C.peakJ,
    brakeMax: C.brakeMax,
    hardBrakes: C.hardBrakes,
    arrived: C.arrived / Math.max(1, C.balls),
    balls: C.balls,
    blinks: C.blinks,
    recoverM: C.recoverM / Math.max(1, S.points),
  };
}

// The headline numbers of a cell.
export function summarizeCell(S) {
  const sv = S.service;
  return {
    contact: S.contacts / Math.max(1, S.swings),
    landedIn: S.contactsIn / Math.max(1, S.contactsKnown),
    serveIn: (sv.in1 + sv.in2) / Math.max(1, sv.points),
    firstIn: sv.in1 / Math.max(1, sv.points),
    df: sv.df / Math.max(1, sv.points),
    retriesPerServe: S.tossRetries / Math.max(1, sv.points),
    rally: mean(S.shotsIn),
    won: S.won / Math.max(1, S.points),
    points: S.points,
    servicePoints: sv.points,
    swings: S.swings,
    reachable: S.reachable,
    unreachable: S.unreachable,
    serveContact: S.serveContacts / Math.max(1, S.serveSwings),
    outOfReach: S.outOfReach,
    reach: S.swings / Math.max(1, S.swings + S.outOfReach), // of the balls it went for, the share it could swing at
    // your service points that started with a serve in (no fault), a serve never tossed counting as a failure
    serveOk: sv.in1 / Math.max(1, sv.points + (S.stalled ? 1 : 0)),
    tossWait: S.tossWait ? [mean(S.tossWait), pctl(S.tossWait, 0.9), pctl(S.tossWait, 1)] : [NaN, NaN, NaN],
    stalled: S.stalled || 0,
  };
}

export function incomingSummary(S) {
  const r = S.incoming;
  const ok = r.filter((x) => x.tPlane !== undefined);
  const sv = S.cpuServes;
  return {
    n: r.length,
    launchKmh: mean(r.map((x) => x.launchKmh)),
    bounceKmh: [pctl(r.map((x) => x.bounceKmh), 0.1), mean(r.map((x) => x.bounceKmh)), pctl(r.map((x) => x.bounceKmh), 0.9)],
    height: [pctl(ok.map((x) => x.height), 0.1), mean(ok.map((x) => x.height)), pctl(ok.map((x) => x.height), 0.9)],
    kneeToChest: ok.filter((x) => x.height >= 0.45 && x.height <= 1.4).length / Math.max(1, ok.length), // 0.45-1.40 m where it reaches you
    lateralAbs: [mean(ok.map((x) => Math.abs(x.lateral))), pctl(ok.map((x) => Math.abs(x.lateral)), 0.9)],
    within1m: ok.filter((x) => Math.abs(x.lateral) <= 1).length / Math.max(1, ok.length),
    tPlane: [pctl(ok.map((x) => x.tPlane), 0.1), mean(ok.map((x) => x.tPlane))],
    contactDelay: [pctl(S.contactDelay, 0.1), mean(S.contactDelay)],
    serveKmh: [pctl(sv.map((x) => x.launchKmh), 0.1), mean(sv.map((x) => x.launchKmh)), pctl(sv.map((x) => x.launchKmh), 0.9)],
    serveFromCentre: mean(sv.filter((x) => x.fromCentre !== undefined).map((x) => x.fromCentre)),
    serveToLine: [pctl(sv.filter((x) => x.toLine !== undefined).map((x) => x.toLine), 0.1), mean(sv.filter((x) => x.toLine !== undefined).map((x) => x.toLine))],
    serveLateral: mean(sv.filter((x) => x.lateral !== undefined).map((x) => Math.abs(x.lateral))),
  };
}
