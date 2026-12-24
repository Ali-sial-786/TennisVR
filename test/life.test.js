// Round 6: the opponent between points - the serve routine, the receiver,
// the reactions by situation and personality, breathing - in the brain
// (src/ai/aiPlayer.js ROUTINE / REACT / EXERTION / ADJUST) and on the body
// (src/character: the new reaction poses, the bounce count, breathing), with
// the motion guarantees of characterMotion.test.js applied to every new
// routine at 72 and 90 Hz, both hands: continuity of the hands and the
// racket, joint ranges, planted feet that do not slide, the pelvis rate, the
// arms reaching their targets, and the racket kept clear of the body.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TennisGame } from '../src/game/game.js';
import { AIPlayer, ROUTINE, REACT } from '../src/ai/aiPlayer.js';
import { PlayerBody } from '../src/character/playerBody.js';
import { CELEBRATE_VAR, DEJECTED_VAR } from '../src/character/poses.js';
import { BONE, DIM } from '../src/character/skeleton.js';
import { FAR, NEAR } from '../src/core/constants.js';

const V = () => new THREE.Vector3();
const DEG = 180 / Math.PI;

// distance from point p to segment a-b
function pointSeg(p, a, b) {
  const ab = V().subVectors(b, a);
  const t = Math.max(0, Math.min(1, V().subVectors(p, a).dot(ab) / Math.max(1e-9, ab.lengthSq())));
  return V().copy(a).addScaledVector(ab, t).distanceTo(p);
}

// --- the brain ------------------------------------------------------------------

function reactOf(skill, info, r = 0.5) {
  const ai = new AIPlayer({ side: FAR, skill, rng: () => r });
  ai.beginPoint({ serving: false, instant: true });
  ai.onPointOver(info);
  ai.update(1 / 72, { time: 0.01, ball: null, ballLive: false, phase: 'over', opponentPosition: V().set(0, 0, -12) });
  return { action: ai.pose.action, reaction: ai.pose.reaction, personality: ai.pose.personality };
}

test('reactions follow the situation and the personality', () => {
  const per = { rookie: 'showman', club: 'calm', pro: 'fiery', legend: 'calm' };
  for (const [skill, p] of Object.entries(per)) assert.equal(reactOf(skill, { winner: NEAR, reason: 'winner' }).personality, p);
  for (const skill of Object.keys(per)) {
    // a net cord: a hand up when it won the point, arms out when it lost it
    assert.deepEqual(reactOf(skill, { winner: FAR, reason: 'winner', netCord: true }), { action: 'celebrate', reaction: 'apology', personality: per[skill] });
    assert.equal(reactOf(skill, { winner: NEAR, reason: 'winner', netCord: true }).reaction, 'armsOut');
    // a long rally lost: hands on the knees
    assert.equal(reactOf(skill, { winner: NEAR, reason: 'out', rally: 14 }).reaction, 'knees');
    // a break point won: always a reaction
    assert.equal(reactOf(skill, { winner: FAR, reason: 'winner', breakPoint: true }).action, 'celebrate');
  }
  // its own double fault: the calm player looks at the strings, the fiery
  // one swipes at the air, the showman looks at the sky
  assert.equal(reactOf('club', { winner: NEAR, reason: 'double-fault' }).reaction, 'strings');
  assert.equal(reactOf('pro', { winner: NEAR, reason: 'double-fault' }).reaction, 'swipe');
  assert.equal(reactOf('rookie', { winner: NEAR, reason: 'double-fault' }).reaction, 'lookUp');
  // an overturned call that went its way
  assert.equal(reactOf('pro', { winner: FAR, reason: 'winner', overturned: true }).reaction, 'fist');
  assert.equal(reactOf('rookie', { winner: FAR, reason: 'winner', overturned: true }).reaction, 'crowd');
  // ordinary points: how often each personality reacts (REACT)
  const share = (skill, won) => {
    let n = 0;
    for (let i = 0; i < 100; i++) if (reactOf(skill, { winner: won ? FAR : NEAR, reason: 'out' }, (i + 0.5) / 100).action !== 'walk') n++;
    return n / 100;
  };
  assert.ok(Math.abs(share('pro', true) - REACT.fiery.won) < 0.02 && Math.abs(share('club', true) - REACT.calm.won) < 0.02);
  assert.ok(share('pro', false) > share('club', false), 'a fiery player reacts to a lost point more often than a calm one');
  // every reaction the body has is used by some situation
  const seen = new Set();
  for (const skill of Object.keys(per)) {
    for (const won of [true, false]) {
      for (const info of [{}, { netCord: true }, { breakPoint: true }, { rally: 12 }, { overturned: true }, { reason: 'double-fault' }]) {
        for (const r of [0.05, 0.2, 0.45, 0.65, 0.9]) {
          const x = reactOf(skill, { winner: won ? FAR : NEAR, reason: 'out', ...info, ...(info.reason === 'double-fault' ? { winner: won ? NEAR : NEAR } : {}) }, r);
          if (x.reaction) seen.add(x.reaction);
        }
      }
    }
  }
  for (const k of [...Object.keys(CELEBRATE_VAR), ...Object.keys(DEJECTED_VAR)]) assert.ok(seen.has(k), `reaction ${k} never chosen`);
});

// An AI-vs-AI match with a body on the far player: the serve routine and the
// receiver, as the presenter draws them.
function playWithBody({ seed = 3, skill = 'legend', hz = 72, seconds = 240, handed = 'right' } = {}) {
  const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface: 'hard', sets: 1, seed });
  const body = new PlayerBody({ handed });
  const dt = 1 / hz;
  const ai = game.far;
  const serves = []; // {number, bounces, made, preT, ballJump}
  let cur = null;
  let wasFree = false;
  const ball = V();
  const prevBall = V();
  let hadBall = false;
  const recv = { waits: 0, maxOff: 0, readyAtToss: 0, tosses: 0, splitErr: [] };
  let waitBase = null;
  let lastToss = -1;
  while (game.time < seconds && game.state !== 'matchOver') {
    game.step(dt, null);
    const pose = ai.pose;
    body.update(dt, pose);
    // --- server: the routine
    if (ai.mode === 'serve' && ai._serveStage === 'pre' && !cur) cur = { number: ai._serveNumber, bounces: pose.bounces, made: 0, preT: game.time, wait: 0, ballJump: 0 };
    if (cur) {
      const free = body.base.drib.free;
      if (free && !wasFree) cur.made++;
      wasFree = free;
      if (pose.ballInHand) {
        body.tossHand(ball);
        if (hadBall) cur.ballJump = Math.max(cur.ballJump, ball.distanceTo(prevBall) / dt);
        prevBall.copy(ball);
        hadBall = true;
      } else hadBall = false;
      if (ai._serveStage === 'motion') {
        cur.wait = game.time - cur.preT;
        serves.push(cur);
        cur = null;
        hadBall = false;
      }
    }
    // --- receiver (the far player receiving): adjust steps, ready at the toss
    if (ai.mode === 'rally' && ai._receiving && !ai._incoming && ai._settledAt >= 0) {
      if (!waitBase) {
        waitBase = ai._base.clone();
        recv.waits++;
      }
      recv.maxOff = Math.max(recv.maxOff, Math.hypot(pose.position.x - waitBase.x, pose.position.z - waitBase.z));
    } else waitBase = null;
    for (const e of game.events) {
      if (e.type === 'toss' && e.by === NEAR && ai._receiving) {
        recv.tosses++;
        if (ai.readyToReceive) recv.readyAtToss++;
        lastToss = game.time;
      }
      if (e.type === 'hit' && e.by === NEAR && e.serve && ai._splitStart !== null && lastToss >= 0) recv.splitErr.push(game.time - ai._splitStart);
    }
    game.events.length = 0;
  }
  body.dispose();
  return { serves, recv };
}

test('the serve routine: 2-5 bounces varying per player and serve, a shorter second serve, the ball never pops', () => {
  const runs = [playWithBody({ skill: 'legend', seed: 3, seconds: 720 }), playWithBody({ skill: 'rookie', seed: 4, hz: 90, handed: 'left', seconds: 720 })];
  for (const [i, { serves }] of runs.entries()) {
    const first = serves.filter((s) => s.number === 1);
    const second = serves.filter((s) => s.number === 2);
    assert.ok(first.length >= 6, `run ${i}: only ${first.length} first serves`);
    for (const s of first) {
      assert.ok(s.bounces >= 2 && s.bounces <= 5, `first serve with ${s.bounces} bounces`);
      // the body bounced the ball as often as the brain planned (a late
      // arrival may cut the last one), then settled before the motion
      assert.ok(s.made >= s.bounces - 1 && s.made <= s.bounces, `planned ${s.bounces} bounces, made ${s.made}`);
      assert.ok(s.wait >= ROUTINE.lead + s.bounces * ROUTINE.cycle, `the motion started ${s.wait.toFixed(2)} s into a ${s.bounces}-bounce routine`);
      assert.ok(s.ballJump < 9, `the held ball moved at ${s.ballJump.toFixed(1)} m/s`);
    }
    for (const s of second) assert.ok(s.bounces >= 1 && s.bounces <= 2, `second serve with ${s.bounces} bounces`);
    assert.ok(new Set(first.map((s) => s.bounces)).size >= 2, 'the bounce count varies');
    const mean = (a) => a.reduce((x, s) => x + s.wait, 0) / Math.max(1, a.length);
    if (second.length) assert.ok(mean(second) < mean(first), 'the second-serve routine is shorter');
  }
  // per player: the legend bounces more than the beginner
  const avg = (r) => { const f = r.serves.filter((s) => s.number === 1); return f.reduce((x, s) => x + s.bounces, 0) / f.length; };
  assert.ok(avg(runs[0]) > avg(runs[1]) + 0.5, `legend ${avg(runs[0])} vs beginner ${avg(runs[1])} bounces`);
});

test('the receiver: small adjusting steps while it waits, ready at the toss, the split step on the server’s contact', () => {
  const { recv } = playWithBody({ skill: 'pro', seed: 6, seconds: 300 });
  assert.ok(recv.waits >= 5 && recv.tosses >= 5, `waits ${recv.waits}, tosses ${recv.tosses}`);
  assert.ok(recv.maxOff > 0.05 && recv.maxOff < 0.3, `adjusting steps ${recv.maxOff.toFixed(2)} m`);
  assert.ok(recv.readyAtToss / recv.tosses > 0.9, `ready at ${recv.readyAtToss} of ${recv.tosses} tosses`);
  // the hop starts before the server's contact and lands about on it
  const late = recv.splitErr.filter((e) => e < 0 || e > 0.45).length;
  assert.ok(recv.splitErr.length >= 5 && late <= recv.splitErr.length * 0.2, `split steps ${recv.splitErr.map((e) => e.toFixed(2)).join(' ')}`);
});

// --- the body ----------------------------------------------------------------------

function pose0() {
  return { side: 'far', handed: 'right', position: V(), velocity: V(), yaw: 0, lookAt: V().set(0, 1.2, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false, slide: -1, reaction: '', exertion: 0, bounces: 3, personality: 'calm' };
}

// Plays ready -> the reaction -> a walk away -> ready on one body and
// measures what characterMotion.test.js measures, plus the racket's
// clearance from the legs and the trunk and the arms' reach.
function playReaction({ action, reaction, hz, handed, exertion = 0.6, big = 0, personality = 'fiery' }) {
  const body = new PlayerBody({ handed });
  const pose = pose0();
  pose.handed = handed;
  pose.personality = personality;
  const dt = 1 / hz;
  const B = body.bones;
  const m = { rh: 0, wrist: 0, rhAll: 0, wristAll: 0, fast: 0, elbowMin: 9, neck: 0, twist: 0, step: 0, footSlide: 0, legGap: 9, trunkGap: 9, shaftGap: 9, reach: 0, frames: 0 };
  const rh = V();
  const prh = V();
  const wr = [V(), V()];
  const pw = [V(), V()];
  const foot = [V(), V()];
  const pfoot = [V(), V()];
  const was = [false, false];
  const hip = [V(), V()];
  const knee = [V(), V()];
  const ank = [V(), V()];
  const pel = V();
  const chest = V();
  const sh = V();
  const el = V();
  const qa = new THREE.Quaternion();
  const eu = new THREE.Euler();
  const butt = V();
  const rim = V();
  const ax = V();
  const ay = V();
  const mat = new THREE.Matrix4();
  let py = null;
  const T = 6.4;
  for (let f = 0; f * dt < T; f++) {
    const t = f * dt;
    pose.exertion = exertion;
    if (t < 1) pose.action = 'ready';
    else if (t < 4.2) {
      pose.action = action;
      pose.reaction = reaction;
      pose.big = big;
    } else if (t < 5.4) {
      pose.action = 'walk';
      pose.velocity.set(0, 0, -1.2);
      pose.position.addScaledVector(pose.velocity, dt);
    } else {
      pose.action = 'ready';
      pose.velocity.set(0, 0, 0);
    }
    body.update(dt, pose);
    m.frames++;
    body.racketHead(rh);
    B[BONE.handHit].getWorldPosition(wr[0]);
    B[BONE.handOff].getWorldPosition(wr[1]);
    const vr = t >= 4.2 && t < 5.4 ? 1.2 : 0;
    if (f > 2) {
      // the whole run (characterMotion.test.js's limits), and the reaction
      // itself (stricter)
      const rv = rh.distanceTo(prh) / dt - vr;
      m.rhAll = Math.max(m.rhAll, rv);
      if (t >= 1 && t < 4.2) m.rh = Math.max(m.rh, rv);
      for (let i = 0; i < 2; i++) {
        const v = wr[i].distanceTo(pw[i]) / dt - vr;
        m.wristAll = Math.max(m.wristAll, v);
        if (t >= 1 && t < 4.2) m.wrist = Math.max(m.wrist, v);
        if (v > 7) m.fast++;
      }
    }
    prh.copy(rh);
    pw[0].copy(wr[0]);
    pw[1].copy(wr[1]);
    B[BONE.pelvis].getWorldPosition(pel);
    if (py !== null) m.step = Math.max(m.step, Math.abs(pel.y - py));
    py = pel.y;
    B[BONE.upperArmHit].getWorldPosition(sh);
    B[BONE.forearmHit].getWorldPosition(el);
    m.elbowMin = Math.min(m.elbowMin, Math.PI - V().subVectors(el, sh).angleTo(V().subVectors(wr[0], el)));
    const Q = body.solver.quat;
    eu.setFromQuaternion(qa.copy(Q[BONE.pelvis]).invert().multiply(Q[BONE.chest]), 'YXZ');
    m.twist = Math.max(m.twist, Math.abs(eu.y));
    eu.setFromQuaternion(qa.copy(Q[BONE.chest]).invert().multiply(Q[BONE.head]), 'YXZ');
    m.neck = Math.max(m.neck, Math.abs(eu.y));
    // planted feet stay put
    const st = body.stepper;
    for (let i = 0; i < 2; i++) {
      B[i ? BONE.footOff : BONE.footHit].localToWorld(foot[i].set(0, -DIM.ankleHeight, DIM.footBall));
      const planted = !st.feet[i].swinging;
      if (planted && was[i] && f > 2) m.footSlide = Math.max(m.footSlide, Math.hypot(foot[i].x - pfoot[i].x, foot[i].z - pfoot[i].z) / dt);
      was[i] = planted;
      pfoot[i].copy(foot[i]);
      B[i ? BONE.thighOff : BONE.thighHit].getWorldPosition(hip[i]);
      B[i ? BONE.shinOff : BONE.shinHit].getWorldPosition(knee[i]);
      B[i ? BONE.footOff : BONE.footHit].getWorldPosition(ank[i]);
    }
    // the racket clear of the legs and the trunk: points round the rim of
    // the head (0.125 x 0.16 m) and along the shaft, against the limbs'
    // centre lines (a thigh is ~0.07 m thick from its line, a shin ~0.05,
    // the trunk ~0.12)
    // (during the reaction: the walk and the ready stance before and after
    // are the old poses, measured in characterMotion.test.js)
    if (t < 1 || t >= 4.2) continue;
    body.racketMatrix(mat);
    butt.setFromMatrixPosition(mat);
    ax.setFromMatrixColumn(mat, 0);
    ay.setFromMatrixColumn(mat, 1);
    B[BONE.chest].getWorldPosition(chest);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      rim.copy(rh).addScaledVector(ax, 0.125 * Math.cos(a)).addScaledVector(ay, 0.16 * Math.sin(a));
      for (let i = 0; i < 2; i++) m.legGap = Math.min(m.legGap, pointSeg(rim, hip[i], knee[i]) - 0.07, pointSeg(rim, knee[i], ank[i]) - 0.05);
      m.trunkGap = Math.min(m.trunkGap, pointSeg(rim, pel, chest) - 0.12);
    }
    for (let k = 1; k <= 3; k++) {
      rim.lerpVectors(butt, rh, k * 0.22);
      for (let i = 0; i < 2; i++) m.shaftGap = Math.min(m.shaftGap, pointSeg(rim, hip[i], knee[i]) - 0.07, pointSeg(rim, knee[i], ank[i]) - 0.05);
    }
    if (t > 1.6 && t < 3.6) m.reach = Math.max(m.reach, body.solver.hitReach, body.solver.offReach);
  }
  body.dispose();
  return m;
}

const REACTIONS = [...Object.keys(CELEBRATE_VAR).map((r) => ['celebrate', r]), ...Object.keys(DEJECTED_VAR).map((r) => ['dejected', r]), ['celebrate', 'fist', 1], ['celebrate', 'crowd', 1]]; // (last: 1 = a break or set point, pose.big)
for (const hz of [72, 90]) {
  for (const handed of ['right', 'left']) {
    test(`every reaction moves like a person: ${hz} Hz, ${handed}-handed`, () => {
      const rows = [];
      const all = [];
      for (const [action, reaction, big = 0] of REACTIONS) {
        // (a fist or the racket up out of a hard rally is the big one too: those two rested here,
        // and not a calm player, whose fist is only ever for the big points)
        const m = playReaction({ action, reaction, hz, handed, big, exertion: reaction === 'knees' ? 1 : /fist|racketUp/.test(reaction) ? 0.15 : 0.5 });
        all.push([action, big ? `${reaction} (big)` : reaction, m]);
        rows.push(`${hz} ${handed[0]} ${reaction.padEnd(9)} racket ${m.rh.toFixed(1)} (${m.rhAll.toFixed(1)}) hand ${m.wrist.toFixed(1)} (${m.wristAll.toFixed(1)}) m/s, elbow ${(m.elbowMin * DEG).toFixed(0)}, neck ${(m.neck * DEG).toFixed(0)}, twist ${(m.twist * DEG).toFixed(0)} deg, pelvis ${(m.step * 100).toFixed(2)} cm, feet ${m.footSlide.toFixed(3)} m/s, gaps head-leg ${m.legGap.toFixed(2)} shaft-leg ${m.shaftGap.toFixed(2)} head-trunk ${m.trunkGap.toFixed(2)} m, reach ${m.reach.toFixed(3)}`);
      }
      if (process.env.LIFE_STATS) console.log(rows.join('\n'));
      for (const [action, reaction, m] of all) {
        const label = `${action}/${reaction} ${hz} Hz ${handed}`;
        assert.ok(m.rhAll < 26 && m.wristAll < 18, `${label}: racket head at ${m.rhAll.toFixed(1)}, a hand at ${m.wristAll.toFixed(1)} m/s`);
        assert.ok(m.rh < 12 && m.wrist < 9 && m.fast <= m.frames * 0.01, `${label}: in the reaction the racket head at ${m.rh.toFixed(1)}, a hand at ${m.wrist.toFixed(1)} m/s (${m.fast} frames > 7)`);
        assert.ok(m.elbowMin * DEG > 30, `${label}: elbow ${(m.elbowMin * DEG).toFixed(0)} deg`);
        assert.ok(m.neck * DEG < 76 && m.twist * DEG < 70, `${label}: neck ${(m.neck * DEG).toFixed(0)}, twist ${(m.twist * DEG).toFixed(0)} deg`);
        assert.ok(m.step <= 0.0151, `${label}: pelvis stepped ${(m.step * 100).toFixed(2)} cm`);
        assert.ok(m.footSlide < 0.03, `${label}: a planted foot slid at ${m.footSlide.toFixed(3)} m/s`);
        assert.ok(m.legGap > 0 && m.shaftGap > 0 && m.trunkGap > 0, `${label}: racket into the body (clearance: head-leg ${m.legGap.toFixed(3)}, shaft-leg ${m.shaftGap.toFixed(3)}, head-trunk ${m.trunkGap.toFixed(3)} m)`);
        assert.ok(m.reach < 1.005, `${label}: an arm short of its target (reach ${m.reach.toFixed(3)})`);
      }
    });
  }
}

test('breathing follows the exertion: deeper and faster after a long rally', () => {
  const amp = (exertion) => {
    const body = new PlayerBody({ handed: 'right' });
    const pose = pose0();
    pose.exertion = exertion;
    pose.action = 'ready';
    // (the shoulders' rise with each breath, BaseLayer BREATH: the ready
    // pose itself has no girdle offset)
    const ys = [];
    for (let f = 0; f < 90 * 30; f++) {
      body.update(1 / 90, pose);
      if (f > 90 * 5) ys.push(body.base.params.girdleOff.y);
    }
    body.dispose();
    let cross = 0;
    const mid = (Math.max(...ys) + Math.min(...ys)) / 2;
    for (let i = 1; i < ys.length; i++) if (ys[i - 1] < mid && ys[i] >= mid) cross++;
    return { range: Math.max(...ys) - Math.min(...ys), rate: cross / ((ys.length - 1) / 90) };
  };
  const rest = amp(0);
  const spent = amp(1);
  assert.ok(rest.range > 0.002 && rest.rate > 0.15, `resting breath ${rest.range} m at ${rest.rate} Hz`);
  assert.ok(spent.range > 2 * rest.range, `spent ${spent.range.toFixed(4)} vs rest ${rest.range.toFixed(4)} m`);
  assert.ok(spent.rate > 1.8 * rest.rate, `breaths ${spent.rate.toFixed(2)} vs ${rest.rate.toFixed(2)} Hz`);
});
