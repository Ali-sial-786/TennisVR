// Unit tests for the computer player's brain (src/ai): intercept planning,
// movement limits, reach, in/out judgement, stroke choice and timeline,
// serve toss and serve percentages, rally error calibration, cooperative
// practice partner, volleys/overheads, determinism and cost.
import { test } from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AIPlayer, AI_TUNING } from '../src/ai/aiPlayer.js';
import { PROFILES, SKILLS, resolveProfile } from '../src/ai/profiles.js';
import { mulberry32 } from '../src/ai/random.js';
import { timeToReach } from '../src/ai/movement.js';
import { BallSim, predict, firstBounce, sampleAt } from '../src/physics/ballSim.js';
import { solveShot, solveShotByClearance } from '../src/physics/shotSolver.js';
import { isIn } from '../src/game/referee.js';
import { NEAR, FAR, COURT, SURFACES, kmh, mps, radPerSec, zSign } from '../src/core/constants.js';
import { STROKES, BODY, strokeStart, strokeEnd, contactPointFor } from '../src/character/strokeSpec.js';

const DT = 1 / 120;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// --- a tiny scripted world: one AI (FAR unless told), a feeder on the other
// side who launches balls, the real ball simulator, the real referee rules.
class Scene {
  constructor({ skill = 'pro', side = FAR, seed = 1, cooperative = false, handed = 'right', surface = 'hard' } = {}) {
    this.ai = new AIPlayer({ side, skill, rng: mulberry32(seed), cooperative, handed, surface });
    this.ball = new BallSim({ surface: SURFACES[surface] });
    this.time = 0;
    this.opp = V(0, 0, -zSign(side) * (COURT.halfLength + 1));
    this.frames = [];
    this.actions = [];
    this.violations = [];
    this.prevV = new THREE.Vector3();
    this.prevYaw = this.ai.pose.yaw;
  }
  // stand the AI at a rally position, ready
  ready(x = 0, behind = null) {
    const ai = this.ai;
    ai.beginPoint({ serving: false, serveSide: 'deuce', serveNumber: 2, instant: true });
    const d = behind ?? ai.prof.baseDepth;
    ai.placeAt(V(x, 0, zSign(ai.side) * (COURT.halfLength + d)));
    this.prevV.set(0, 0, 0);
    this.prevYaw = ai.pose.yaw;
    for (let i = 0; i < 30; i++) this.frame(null);
    return this;
  }
  // feeder hits from `from` to land at `target`
  // split = true: the AI saw the feeder's swing and split-stepped in time
  feed({ from = V(0, 1.0, 12.4), target, speedKmh = 110, rpm = 2200, clearance = null, side = 0, split = true }) {
    const s = clearance !== null
      ? solveShotByClearance({ from, target, clearance, topspin: radPerSec(rpm), sidespin: radPerSec(side) })
      : solveShot({ from, target, speed: mps(speedKmh), topspin: radPerSec(rpm), sidespin: radPerSec(side) });
    assert.ok(s, 'feed solvable');
    this.opp.set(from.x, 0, from.z + Math.sign(from.z) * 0.4);
    this.ball.launch(from, s.velocity, s.spin);
    if (split) this.ai._splitStart = this.time - AI_TUNING.splitLead;
    this.ai.onBallHit({ by: this.ai.side === FAR ? NEAR : FAR, state: this.ball.state, serve: false, time: this.time });
    return s;
  }
  frame(events = []) {
    this.time += DT;
    const ball = this.ball;
    if (events) events.length = 0;
    if (ball.active) ball.step(DT, events);
    const ai = this.ai;
    const act = ai.update(DT, { time: this.time, ball: ball.active ? ball.state : null, ballLive: true, opponentPosition: this.opp, phase: 'rally', canServe: false });
    this.check();
    const rec = { time: this.time, t: ai.pose.stroke ? ai.pose.stroke.t : null, type: ai.pose.stroke ? ai.pose.stroke.type : null, act: null, ball: ball.active ? ball.state.position.clone() : null, cp: ai.pose.stroke ? ai.pose.stroke.contactPoint.clone() : null };
    if (act) {
      rec.act = { ...act, position: act.position.clone(), velocity: act.velocity.clone(), spin: act.spin ? act.spin.clone() : null };
      this.actions.push(rec.act);
      if (act.type === 'toss') ball.launch(act.position, act.velocity, V(0, 0, 0));
      else {
        rec.reach = this.reach(act);
        ball.launch(act.position, act.velocity, act.spin);
        ai.onBallHit({ by: ai.side, state: ball.state, serve: act.serve, time: this.time });
      }
    }
    this.frames.push(rec);
    return rec;
  }
  reach(act) {
    const ai = this.ai;
    const c = contactPointFor(act.stroke, ai.pose.position, ai.pose.yaw, ai.handed, act.position.y, V());
    return Math.hypot(c.x - act.position.x, c.z - act.position.z);
  }
  check() {
    const pose = this.ai.pose;
    const p = this.ai.prof;
    const v = pose.velocity;
    const sp = Math.hypot(v.x, v.z);
    const acc = Math.hypot(v.x - this.prevV.x, v.z - this.prevV.z) / DT;
    const yr = Math.abs(Math.atan2(Math.sin(pose.yaw - this.prevYaw), Math.cos(pose.yaw - this.prevYaw))) / DT;
    this.topSpeed = Math.max(this.topSpeed || 0, sp);
    if (sp > p.maxSpeed + 1e-9) this.violations.push(`speed ${sp}`);
    if (acc > Math.max(p.accel, p.decel, p.burst) + 1e-6) this.violations.push(`accel ${acc}`);
    if (yr > AI_TUNING.yawRate + 1e-6) this.violations.push(`yaw rate ${yr}`);
    const nums = [pose.position.x, pose.position.z, pose.yaw, v.x, v.z, pose.lookAt.x, pose.lookAt.y, pose.lookAt.z];
    if (pose.stroke) nums.push(pose.stroke.t, pose.stroke.contactPoint.x, pose.stroke.contactPoint.y, pose.stroke.swingDir.x, pose.stroke.topspin, pose.stroke.power);
    if (typeof pose.splitStep === 'number') nums.push(pose.splitStep);
    if (!nums.every(Number.isFinite)) this.violations.push('NaN in pose');
    if (pose.position.y !== 0) this.violations.push('feet off the ground');
    this.prevV.copy(v);
    this.prevYaw = pose.yaw;
  }
  // run until the AI hits (or the ball dies); returns the hit frame or null
  untilHit(maxFrames = 600) {
    const ev = [];
    for (let i = 0; i < maxFrames; i++) {
      const r = this.frame(ev);
      if (r.act && r.act.type === 'hit') return r;
      if (!this.ball.active) return null;
    }
    return null;
  }
  // after a hit: fly the AI's shot to its first bounce
  landing() {
    const ev = [];
    for (let i = 0; i < 600; i++) {
      this.frame(ev);
      for (const e of ev) if (e.type === 'bounce') return e.position;
      if (!this.ball.active) return null;
    }
    return null;
  }
}

const baselineZ = (side) => zSign(side) * COURT.halfLength;

// ---------------------------------------------------------------------------------

test('profiles: every level resolves on every surface with sane, ordered numbers', () => {
  for (const s of ['hard', 'clay', 'grass']) {
    let prev = null;
    for (const k of SKILLS) {
      const p = resolveProfile(k, s);
      // (on clay the braking is a slide: sliding friction, below the grip
      // a push-off gets, so a burst may out-accelerate it there)
      assert.ok(p.decel >= p.accel && (p.slide ? p.decel >= 0.7 * p.burst : p.decel >= p.burst), `${k} braking is the hardest acceleration`);
      if (prev) {
        assert.ok(p.maxSpeed > prev.maxSpeed && p.reaction[0] < prev.reaction[0], `${k} faster than the level below`);
        assert.ok(p.shots.forehand.speed[0] > prev.shots.forehand.speed[0], `${k} hits harder`);
        assert.ok(p.err.dir < prev.err.dir, `${k} more accurate`);
      }
      prev = p;
    }
  }
  assert.ok(resolveProfile('pro', 'clay').baseDepth > resolveProfile('pro', 'hard').baseDepth, 'deeper on clay');
  assert.ok(PROFILES.legend.serve.first.speed.flat[0] >= 175 && PROFILES.rookie.serve.first.speed.flat[0] <= 125);
});

test('timeToReach: matches a straight-line kinematic run', () => {
  // from rest, 3 m, a = 6, v = 6: 1 s of acceleration covers exactly 3 m
  const lim = { maxSpeed: 6, accel: 6, decel: 8 };
  const t = timeToReach(V(0, 0, 0), V(0, 0, 0), V(3, 0, 0), lim, false);
  assert.ok(Math.abs(t - 1) < 1e-9, `${t}`);
  const tStop = timeToReach(V(0, 0, 0), V(0, 0, 0), V(3, 0, 0), lim, true);
  assert.ok(tStop > t, 'stopping takes longer');
  assert.ok(timeToReach(V(0, 0, 0), V(-3, 0, 0), V(2, 0, 0), lim, false) > timeToReach(V(0, 0, 0), V(0, 0, 0), V(2, 0, 0), lim, false), 'moving away costs time');
});

// a neutral rally ball for each level: [km/h, rpm, m inside the baseline]
const FEED = { rookie: [70, 1100, 5.0], club: [90, 1600, 3.8], pro: [110, 2300, 2.9], legend: [120, 2700, 2.4] };

test('intercept: reaches a comfortable rally ball and hits it within the contact tolerance', () => {
  for (const skill of SKILLS) {
    const [k, r, depth] = FEED[skill];
    for (const tx of [-1.8, -0.6, 0.8, 1.9]) {
      const sc = new Scene({ skill, seed: 7 }).ready(0);
      sc.feed({ target: V(tx, 0, -(COURT.halfLength - depth)), speedKmh: k, rpm: r });
      const hit = sc.untilHit();
      assert.ok(hit, `${skill} reaches a ball landing at x=${tx}`);
      assert.ok(Math.abs(hit.t) <= DT + 1e-9, `t at contact ${hit.t}`);
      assert.ok(hit.cp.distanceTo(hit.act.position) < 0.05, `contact point ${hit.cp.distanceTo(hit.act.position)} m from the ball`);
      assert.ok(hit.reach <= BODY.maxStretch + 1e-9, `racket within reach (${hit.reach})`);
      assert.ok(hit.act.position.distanceTo(hit.ball) < 1e-9, 'hit position is the real ball position');
      assert.ok(Number.isFinite(hit.act.quality) && hit.act.quality >= 0 && hit.act.quality <= 1);
      assert.deepEqual(sc.violations, []);
    }
  }
});

test('movement: never exceeds the speed, acceleration and turn limits, even when sprinting', () => {
  for (const skill of SKILLS) {
    const sc = new Scene({ skill, seed: 3 }).ready(0);
    // a sequence of wide balls, alternating corners
    for (let k = 0; k < 6; k++) {
      sc.feed({ from: V(k % 2 ? 3 : -3, 1.0, 12.2), target: V(k % 2 ? -3.4 : 3.4, 0, -(COURT.halfLength - 2.5)), speedKmh: 95 + 5 * k, rpm: 1800 });
      sc.untilHit(400);
      for (let i = 0; i < 90; i++) sc.frame([]);
    }
    assert.deepEqual(sc.violations, [], `${skill}: ${sc.violations.slice(0, 3)}`);
    assert.ok(sc.topSpeed > 0.75 * sc.ai.prof.maxSpeed, `${skill} really sprints for wide balls (${sc.topSpeed.toFixed(2)} m/s)`);
  }
});

test('reach: no hit when the ball is out of reach - the ball goes past', () => {
  // a rookie on the backhand corner, a 150 km/h ball to the far forehand corner
  const sc = new Scene({ skill: 'rookie', seed: 2 }).ready(3);
  sc.feed({ from: V(-3, 1.0, 11.8), target: V(-3.9, 0, -(COURT.halfLength - 1.2)), speedKmh: 150, rpm: 1200 });
  const hit = sc.untilHit();
  assert.equal(hit, null, 'cannot get there');
  assert.ok(sc.ai.counters.misses + sc.ai.counters.leaves >= 1);
  assert.ok(sc.ai._planState === 'missed' || sc.ai._planState === 'leave');
  assert.deepEqual(sc.violations, []);
});

test('judgement: leaves balls that are clearly out, plays balls that are in, never chases a netted ball', () => {
  for (const skill of SKILLS) {
    const long = new Scene({ skill, seed: 5 }).ready(0);
    long.feed({ target: V(0.5, 0, -(COURT.halfLength + 1.2)), speedKmh: 90, rpm: 1500 });
    assert.equal(long.untilHit(), null, `${skill} leaves a ball 1.2 m long`);
    const wide = new Scene({ skill, seed: 5 }).ready(0);
    wide.feed({ target: V(COURT.singlesHalf + 0.9, 0, -(COURT.halfLength - 3)), speedKmh: 90, rpm: 1500 });
    assert.equal(wide.untilHit(), null, `${skill} leaves a ball 0.9 m wide`);
    const net = new Scene({ skill, seed: 5 }).ready(0);
    net.feed({ from: V(0, 0.6, 9), target: V(0, 0, -6), clearance: -0.25, rpm: 500 });
    const p0 = net.ai.pose.position.clone();
    assert.equal(net.untilHit(), null, `${skill} does not play a netted ball`);
    assert.ok(net.ai.pose.position.distanceTo(p0) < 0.5, 'and does not run for it');
  }
  // close calls: legends leave a ball 10 cm long, rookies play balls that are slightly out
  const count = (skill, outBy) => {
    let played = 0;
    for (let i = 0; i < 24; i++) {
      const sc = new Scene({ skill, seed: 100 + i }).ready(0);
      sc.feed({ target: V(0.4, 0, -(COURT.halfLength + outBy)), speedKmh: 85, rpm: 1500 });
      if (sc.untilHit()) played++;
    }
    return played / 24;
  };
  assert.ok(count('legend', 0.1) <= 0.2, 'legend leaves 10 cm long balls');
  assert.ok(count('rookie', 0.12) >= 0.5, 'rookie plays balls 12 cm out');
  assert.ok(count('legend', -0.3) >= 0.95, 'legend plays a ball 30 cm inside');
});

test('stroke choice: forehand on the hitting side, backhand on the other, for both hands', () => {
  for (const handed of ['right', 'left']) {
    for (const [dx, want] of [[1.3, 'fh'], [-1.3, 'bh']]) {
      const sc = new Scene({ skill: 'club', seed: 11, handed }).ready(0);
      // FAR faces +z: a right-hander's forehand side is -x
      const fhSign = handed === 'right' ? -1 : 1;
      const x = fhSign * dx;
      sc.feed({ from: V(x, 1.0, 12.2), target: V(x, 0, -(COURT.halfLength - 3)), speedKmh: 85, rpm: 1500 });
      const hit = sc.untilHit();
      assert.ok(hit, 'reached');
      const fh = hit.act.stroke === 'forehand';
      assert.equal(fh, want === 'fh', `${handed}-hander, ball ${want} side: played ${hit.act.stroke}`);
    }
  }
});

test('stroke timeline: starts early, runs continuously in real time, t = 0 on the contact frame', () => {
  const sc = new Scene({ skill: 'pro', seed: 21 }).ready(0);
  sc.feed({ target: V(1.5, 0, -(COURT.halfLength - 2.5)), speedKmh: 105, rpm: 2200 });
  const hit = sc.untilHit();
  assert.ok(hit);
  // follow the stroke on to its end
  for (let i = 0; i < 80; i++) sc.frame([]);
  const iHit = sc.frames.indexOf(hit);
  let i0 = iHit;
  while (i0 > 0 && sc.frames[i0 - 1].type === hit.act.stroke) i0--;
  const first = sc.frames[i0];
  assert.ok(first.t <= strokeStart(hit.act.stroke) + DT + 1e-9, `stroke began at t=${first.t} (full ${strokeStart(hit.act.stroke)})`);
  for (let i = i0 + 1; sc.frames[i] && sc.frames[i].t !== null; i++) {
    assert.ok(Math.abs(sc.frames[i].t - sc.frames[i - 1].t - DT) < 1e-6, `continuous at frame ${i}: ${sc.frames[i - 1].t} -> ${sc.frames[i].t}`);
  }
  // contact point frozen at least ~0.15 s before contact
  const freezeFrame = sc.frames[iHit - Math.round(0.15 / DT)];
  assert.ok(freezeFrame.cp.distanceTo(hit.cp) < 1e-9, 'contact point frozen 0.15 s before contact');
  // the stroke is released after its follow-through
  const end = sc.frames.find((f, i) => i > iHit && f.t === null);
  assert.ok(end, 'stroke ends');
  const last = sc.frames[sc.frames.indexOf(end) - 1];
  assert.ok(last.t >= strokeEnd(hit.act.stroke) - DT - 1e-9);
  // the body's contact geometry matches at t = 0
  assert.ok(hit.reach < 0.1, `feet in place for the stroke's contact point (${hit.reach.toFixed(3)} m)`);
});

test('split step: hops as the opponent strikes and lands around their contact', () => {
  const sc = new Scene({ skill: 'pro', seed: 4 }).ready(0);
  sc.feed({ target: V(0.5, 0, -(COURT.halfLength - 3)), speedKmh: 100, rpm: 2000 });
  sc.untilHit();
  // the AI's own ball flies to the feeder; watch for the hop, then feed back when the ball arrives
  let hopAt = null;
  let feedAt = null;
  for (let i = 0; i < 400; i++) {
    const r = sc.frame([]);
    if (hopAt === null && typeof sc.ai.pose.splitStep === 'number') hopAt = r.time;
    const b = sc.ball.state;
    if (feedAt === null && sc.ball.active && b.position.z > 11.9 - 0.4 && b.velocity.z > 0) {
      feedAt = r.time;
      sc.feed({ from: b.position.clone(), target: V(-1, 0, -(COURT.halfLength - 3)), speedKmh: 100, rpm: 2000 });
      break;
    }
  }
  assert.ok(feedAt !== null && hopAt !== null, 'hopped');
  const lead = feedAt - hopAt; // the body lands ~0.2 s after the hop starts
  assert.ok(lead > 0.05 && lead < 0.35, `hop began ${lead.toFixed(3)} s before the opponent's contact`);
});

// serves ---------------------------------------------------------------------------------

function serveOnce(ai, ball, serveSide, serveNumber, timeRef, opp) {
  ai.beginPoint({ serving: true, serveSide, serveNumber, instant: true });
  ball.stop();
  ball.active = false;
  const ev = [];
  let toss = null;
  let hit = null;
  let contactAtToss = null;
  // (round 6: the serve routine - up to 5 bounces, a settle - takes up to
  // ~7.5 s before the motion)
  for (let f = 0; f < 120 * 12; f++) {
    timeRef.t += DT;
    ev.length = 0;
    if (ball.active) ball.step(DT, ev);
    if (hit) for (const e of ev) if (e.type === 'bounce') return { toss, hit, contactAtToss, bounce: e.position.clone() };
    const act = ai.update(DT, { time: timeRef.t, ball: ball.active ? ball.state : null, ballLive: true, opponentPosition: opp, phase: hit ? 'rally' : 'serve', canServe: true });
    if (!act) continue;
    if (act.type === 'toss') {
      toss = { time: timeRef.t, t: ai.pose.stroke.t, position: act.position.clone() };
      contactAtToss = ai.pose.stroke.contactPoint.clone();
      ball.launch(act.position, act.velocity, V(0, 0, 0));
    } else {
      hit = { time: timeRef.t, t: ai.pose.stroke.t, position: act.position.clone(), speed: act.speed, cp: ai.pose.stroke.contactPoint.clone(), stroke: act.stroke, serve: act.serve };
      ball.launch(act.position, act.velocity, act.spin);
      ai.onBallHit({ by: ai.side, state: ball.state, serve: true, time: timeRef.t });
    }
  }
  return { toss, hit, contactAtToss, bounce: null };
}

test('serve: stance on the correct side, toss at -release, ball arrives at the planned contact point', () => {
  for (const side of [FAR, NEAR]) {
    for (const serveSide of ['deuce', 'ad']) {
      const ai = new AIPlayer({ side, skill: 'pro', rng: mulberry32(9) });
      const ball = new BallSim({ surface: SURFACES.hard });
      const r = serveOnce(ai, ball, serveSide, 1, { t: 0 }, V(0, 0, -zSign(side) * 13));
      // deuce = the server's right as they face the net
      const right = side === NEAR ? 1 : -1;
      const wantSign = serveSide === 'deuce' ? right : -right;
      assert.ok(Math.sign(r.hit.position.x - 0) === wantSign || Math.abs(r.hit.position.x) < 0.3, 'serving from the right half');
      assert.ok(zSign(side) * ai.pose.position.z > COURT.halfLength - 0.8, 'behind the baseline');
      assert.ok(Math.abs(r.toss.t + STROKES.serve.release) <= DT + 1e-9, `toss at t=${r.toss.t}`);
      assert.ok(Math.abs(r.hit.t) <= DT + 1e-9, `serve contact at t=${r.hit.t}`);
      assert.ok(r.hit.position.distanceTo(r.contactAtToss) < 0.01, `toss arrives at the contact point (${r.hit.position.distanceTo(r.contactAtToss)})`);
      assert.ok(r.hit.cp.y >= BODY.contact.serve.minY && r.hit.cp.y <= BODY.contact.serve.maxY);
      assert.equal(r.hit.stroke, 'serve');
      assert.equal(r.hit.serve, true);
    }
  }
});

test('serve: Monte-Carlo first/second serve percentages and speeds per level (400 serves each)', () => {
  const N = 400;
  const SPEED = { rookie: [100, 125], club: [128, 155], pro: [155, 185], legend: [165, 200] };
  const rows = [];
  for (const skill of SKILLS) {
    const res = {};
    for (const num of [1, 2]) {
      const ai = new AIPlayer({ side: FAR, skill, rng: mulberry32(1000 + num) });
      const ball = new BallSim({ surface: SURFACES.hard });
      const tRef = { t: 0 };
      let inn = 0;
      let speed = 0;
      for (let k = 0; k < N; k++) {
        const serveSide = k % 2 ? 'ad' : 'deuce';
        const opp = V(serveSide === 'deuce' ? 3 : -3, 0, 13.3);
        const r = serveOnce(ai, ball, serveSide, num, tRef, opp);
        assert.ok(r.hit && r.bounce, 'served and landed');
        if (isIn(r.bounce, { service: { server: FAR, serveSide } })) inn++;
        speed += kmh(r.hit.speed);
      }
      res[num] = { pct: inn / N, speed: speed / N };
    }
    const p = PROFILES[skill].serve;
    rows.push(`${skill.padEnd(7)} 1st ${(100 * res[1].pct).toFixed(1)}% (target ${(100 * p.first.inPct).toFixed(1)}) ${res[1].speed.toFixed(0)} km/h | 2nd ${(100 * res[2].pct).toFixed(1)}% (target ${(100 * p.second.inPct).toFixed(1)}) ${res[2].speed.toFixed(0)} km/h`);
    assert.ok(Math.abs(res[1].pct - p.first.inPct) < 0.07, `${skill} first serves ${res[1].pct}`);
    assert.ok(Math.abs(res[2].pct - p.second.inPct) < 0.06, `${skill} second serves ${res[2].pct}`);
    assert.ok(res[1].pct >= 0.48 && res[1].pct <= 0.7 && res[2].pct >= 0.78 && res[2].pct <= 0.97);
    assert.ok(res[1].speed >= SPEED[skill][0] && res[1].speed <= SPEED[skill][1], `${skill} first-serve speed ${res[1].speed}`);
    assert.ok(res[2].speed < res[1].speed - 15, 'second serves are slower');
  }
  console.log('serve Monte-Carlo:\n  ' + rows.join('\n  '));
});

// rally error calibration -------------------------------------------------------------------

// balls that make each level run and stretch (lateral target, speed factor):
// at the edge of what each level reaches (a few cm wider and the faster balls
// are out of reach altogether)
const WIDE = { rookie: [3.1, 1.2], club: [3.0, 1.1], pro: [2.9, 1.0], legend: [2.9, 1.0] };

function rallyErrors(skill, N, seed, { wide = false, risk = true } = {}) {
  const rng = mulberry32(seed);
  let errors = 0;
  let neutralN = 0;
  let neutralE = 0;
  let hits = 0;
  const sc = new Scene({ skill, seed: seed + 1 });
  if (!risk) {
    // the execution error alone: never going for more off a comfortable ball,
    // and (round 6) every level aiming the same distance inside the
    // sidelines - a pro's own side margins (1.1-1.9 m) are a line it goes
    // for, which carries its own ambition error (shotMaker AMBITION.line)
    sc.ai.prof = Object.freeze({ ...sc.ai.prof, risk: 0, sideMargin: [1.6, 2.2] });
    sc.ai._me.prof = sc.ai.prof;
  }
  const [k, r, depth] = FEED[skill];
  for (let n = 0; n < N; n++) {
    sc.ready(0);
    const fx = (rng() - 0.5) * 2;
    const [wx, wk] = WIDE[skill];
    const tx = wide ? (rng() < 0.5 ? -1 : 1) * wx : (rng() - 0.5) * 3;
    const target = V(tx, 0, -(COURT.halfLength - depth - (rng() - 0.5) * (wide ? 0.6 : 1.5)));
    sc.feed({ from: V(fx, 1.0, 12.4), target, speedKmh: wide ? k * wk : k, rpm: r });
    const hit = sc.untilHit();
    if (!hit) continue;
    hits++;
    const kind = sc.ai.lastHit.kind;
    const land = sc.landing();
    const bad = !land || !isIn(land, { side: NEAR });
    if (bad) errors++;
    if (kind === 'neutral') {
      neutralN++;
      if (bad) neutralE++;
    }
  }
  return { all: errors / Math.max(1, hits), neutral: neutralE / Math.max(1, neutralN), hits };
}

test('rally errors: neutral per-shot error rates per level, rising sharply under pressure', () => {
  // execution alone (no going for more): a beginner lands ~9 of 10
  // comfortable balls; then a steep drop with level
  const BAND = { rookie: [0.05, 0.13], club: [0.035, 0.085], pro: [0.025, 0.07], legend: [0.015, 0.06] };
  // as played: club and up go for more off a comfortable neutral ball
  // (prof.risk), which is where most tour unforced errors come from - about
  // 8-10 % of rally shots (ATP cross-court forehands ~10 %, Djokovic 7 %)
  // (round 6: a pro / legend also goes for lines and changes direction off
  // a comfortable ball - shotMaker AMBITION - and pays for it: ~10 %)
  const PLAYED = { club: [0.035, 0.095], pro: [0.04, 0.115], legend: [0.04, 0.115] };
  const rows = [];
  const res = {};
  for (const skill of SKILLS) {
    const calm = rallyErrors(skill, 500, 31, { risk: false });
    const played = PROFILES[skill].risk > 0 ? rallyErrors(skill, 500, 31) : calm;
    const hard = rallyErrors(skill, 200, 57, { wide: true });
    res[skill] = { calm, played, hard };
    rows.push(`${skill.padEnd(7)} neutral ${(100 * calm.neutral).toFixed(1)}% (target ${(100 * PROFILES[skill].neutralErr).toFixed(0)}%), as played ${(100 * played.neutral).toFixed(1)}%, all ${(100 * played.all).toFixed(1)}%, running wide balls ${(100 * hard.all).toFixed(1)}% (${hard.hits}/200 reached)`);
  }
  console.log('rally error calibration:\n  ' + rows.join('\n  '));
  let prev = 1;
  for (const skill of SKILLS) {
    const { calm, played, hard } = res[skill];
    assert.ok(hard.hits > 60, `${skill} reaches most wide balls`);
    assert.ok(calm.neutral >= BAND[skill][0] && calm.neutral <= BAND[skill][1], `${skill} neutral error ${calm.neutral}`);
    if (PLAYED[skill]) {
      assert.ok(played.neutral >= PLAYED[skill][0] && played.neutral <= PLAYED[skill][1], `${skill} neutral error as played ${played.neutral}`);
      assert.ok(played.neutral >= calm.neutral, `${skill}: going for more costs errors`);
    }
    // (played safe, the better player always misses less; going for more,
    // a top player misses about as often as one level down)
    assert.ok(calm.neutral < prev, `${skill}: fewer neutral errors than the level below`);
    prev = calm.neutral;
    if (skill === 'legend') assert.ok(played.neutral <= res.pro.played.neutral + 0.01, 'legend no more errors than pro as played');
    assert.ok(hard.all > 1.5 * calm.neutral, `${skill}: pressure raises errors (${hard.all} vs ${calm.neutral})`);
  }
});

// net play, cooperative partner, determinism, cost ---------------------------------------------

test('net play: volleys a passing ball at the net, smashes a short lob', () => {
  const sc = new Scene({ skill: 'pro', seed: 8 }).ready(0.3, -(COURT.halfLength - 2.6));
  // a dipping passing shot: chest height or lower at the volleyer
  sc.feed({ from: V(0.5, 0.9, 11.5), target: V(1.2, 0, -7.5), clearance: 0.3, rpm: 1800 });
  const v = sc.untilHit();
  assert.ok(v, 'volleyed');
  assert.ok(v.act.stroke === 'forehandVolley' || v.act.stroke === 'backhandVolley', v.act.stroke);
  const sc2 = new Scene({ skill: 'pro', seed: 8 }).ready(0, -(COURT.halfLength - 3));
  sc2.feed({ from: V(0, 0.8, 11.5), target: V(0.3, 0, -5.0), clearance: 2.4, rpm: 800 });
  const o = sc2.untilHit();
  assert.ok(o, 'reached the lob');
  assert.equal(o.act.stroke, 'overhead');
  assert.ok(o.act.position.y >= BODY.contact.overhead.minY);
  assert.deepEqual(sc.violations.concat(sc2.violations), []);
});

test('cooperative: friendly feed (ball in hand -> toss -> forehand) and steady balls to the partner', () => {
  const sc = new Scene({ skill: 'pro', seed: 12, cooperative: true }).ready(0);
  sc.opp.set(0.5, 0, 12.6);
  sc.ai.beginFeed({});
  assert.equal(sc.ai.pose.ballInHand, true);
  let toss = null;
  let hit = null;
  for (let i = 0; i < 400 && !hit; i++) {
    const r = sc.frame([]);
    if (r.act && r.act.type === 'toss') {
      toss = r;
      assert.equal(sc.ai.pose.ballInHand, false);
    }
    if (r.act && r.act.type === 'hit') hit = r;
  }
  assert.ok(toss && hit, 'tossed and hit');
  assert.equal(hit.act.stroke, 'forehand');
  assert.ok(Math.abs(hit.t) <= DT + 1e-9 && hit.cp.distanceTo(hit.act.position) < 0.02);
  const land = sc.landing();
  assert.ok(land && isIn(land, { side: NEAR }), 'feed lands in');
  // then rally balls: comfortable, toward the partner's forehand, (almost) never missed
  let errors = 0;
  let near = 0;
  const N = 40;
  const rng = mulberry32(5);
  for (let n = 0; n < N; n++) {
    sc.ready(0);
    sc.opp.set((rng() - 0.5) * 3, 0, 12.6 + rng());
    sc.feed({ from: V(sc.opp.x, 1.0, sc.opp.z - 0.4), target: V((rng() - 0.5) * 4, 0, -(COURT.halfLength - 2 - 3 * rng())), speedKmh: 80 + 30 * rng(), rpm: 1800 });
    const h = sc.untilHit();
    if (!h) continue;
    const zone = sc.ai._intent.zone.clone();
    const pred = predict(sc.ball.state, SURFACES.hard, { maxTime: 4 });
    const b = firstBounce(pred);
    if (!b || !isIn(b.position, { side: NEAR })) errors++;
    if (Math.abs(h.act.speed - mps(74)) < mps(15)) near++;
    assert.ok(Math.abs(zone.x - sc.opp.x) < 1.5);
  }
  assert.ok(errors <= 1, `cooperative errors ${errors}/${N}`);
  assert.ok(near >= N * 0.8, 'comfortable pace');
});

test('determinism: the same seed gives the same shots', () => {
  const run = () => {
    const sc = new Scene({ skill: 'club', seed: 77 }).ready(0);
    const out = [];
    for (let k = 0; k < 5; k++) {
      sc.feed({ target: V(-1.5 + k * 0.7, 0, -(COURT.halfLength - 3)), speedKmh: 95, rpm: 1700 });
      const h = sc.untilHit();
      out.push(h ? h.act.velocity.toArray().map((x) => x.toFixed(9)).join(',') : 'miss');
      for (let i = 0; i < 60; i++) sc.frame([]);
    }
    return out;
  };
  assert.deepEqual(run(), run());
});

test('cost: steady-state update is cheap and allocation-free; planning events stay within a few ms', () => {
  const sc = new Scene({ skill: 'legend', seed: 3 }).ready(0);
  const ev = [];
  const events = [];
  let steadyMs = 0;
  let steadyFrames = 0;
  for (let k = 0; k < 60; k++) {
    sc.ready((k % 3) - 1);
    const from = V((k % 3) - 1, 1, 12.4);
    const s = solveShot({ from, target: V((k % 5) - 2, 0, -(COURT.halfLength - 3)), speed: mps(115), topspin: radPerSec(2400) });
    sc.ball.launch(from, s.velocity, s.spin);
    let t1 = performance.now();
    sc.ai.onBallHit({ by: NEAR, state: sc.ball.state, time: sc.time });
    if (k >= 10) events.push(performance.now() - t1);
    let hit = false;
    for (let i = 0; i < 300 && !hit; i++) {
      sc.time += DT;
      sc.ball.step(DT, ev);
      t1 = performance.now();
      const act = sc.ai.update(DT, { time: sc.time, ball: sc.ball.state, ballLive: true, opponentPosition: sc.opp, phase: 'rally', canServe: false });
      const ms = performance.now() - t1;
      if (k >= 10 && ms > 0.05) events.push(ms);
      if (act) {
        hit = true;
        sc.ball.launch(act.position, act.velocity, act.spin);
        sc.ai.onBallHit({ by: FAR, state: sc.ball.state, time: sc.time });
      }
    }
    // the AI flies the rest of its own shot's prediction (and any solve) over
    // the next few update() calls: those frames are planning, not steady state
    for (let i = 0; i < 30 && (!sc.ai._predictor.done || sc.ai._jobPending); i++) {
      sc.time += DT;
      ev.length = 0;
      sc.ball.step(DT, ev);
      t1 = performance.now();
      sc.ai.update(DT, { time: sc.time, ball: sc.ball.state, ballLive: true, opponentPosition: sc.opp, phase: 'rally', canServe: false });
      const ms = performance.now() - t1;
      if (k >= 10 && ms > 0.05) events.push(ms);
    }
    // steady state: own ball in flight to the opponent, recovering, nothing to plan
    const ctx = { time: sc.time, ball: sc.ball.state, ballLive: true, opponentPosition: sc.opp, phase: 'rally', canServe: false };
    const t0 = performance.now();
    for (let i = 0; i < 40; i++) {
      ctx.time += DT;
      sc.time = ctx.time;
      ev.length = 0;
      sc.ball.step(DT, ev);
      sc.ai.update(DT, ctx);
    }
    if (k >= 10) {
      steadyMs += performance.now() - t0;
      steadyFrames += 40;
    }
  }
  events.sort((a, b) => a - b);
  const perFrame = steadyMs / steadyFrames; // includes ball.step (~2 us)
  const p95 = events[Math.floor(events.length * 0.95)];
  const max = events[events.length - 1];

  // allocation: measured in a clean process with a game-like history (a real
  // headless match first), then a warm steady loop with and without the AI;
  // the ball follows the prediction so nothing re-plans, and a full GC runs
  // before each window. (V8 boxes a double or two per call in any loop, so
  // the two loops are compared.)
  const script = `
    import * as THREE from 'three';
    import v8 from 'node:v8'; import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
    import { AIPlayer } from './src/ai/aiPlayer.js';
    import { mulberry32 } from './src/ai/random.js';
    import { predict, sampleAt } from './src/physics/ballSim.js';
    import { SURFACES, FAR } from './src/core/constants.js';
    import { HeadlessMatch } from './test/helpers/headlessMatch.js';
    v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc');
    new HeadlessMatch({ near: { skill: 'pro' }, far: { skill: 'pro' }, seed: 2 }).play(30);
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const ai = new AIPlayer({ side: FAR, skill: 'pro', rng: mulberry32(1) });
    ai.beginPoint({ serving: false, instant: true });
    const st = { position: V(0, 1, -12), velocity: V(0, 12, 9), spin: V(0, 0, 0) };
    ai.onBallHit({ by: FAR, state: st, time: 0 });
    const pred = predict(st, SURFACES.hard, { maxTime: 4 });
    const ball = { position: V(), velocity: V(), spin: V() };
    const ctx = { time: 0.001, ball, ballLive: true, opponentPosition: V(0, 0, 12.9), phase: 'rally', canServe: false };
    const loop = (n, withAI) => { for (let i = 0; i < n; i++) { ctx.time += 1e-6; sampleAt(pred, ctx.time, ball.position, ball.velocity); if (withAI) ai.update(1e-6, ctx); } };
    const bytes = (w) => { loop(40000, w); gc(); const h0 = process.memoryUsage().heapUsed; loop(60000, w); return (process.memoryUsage().heapUsed - h0) / 60000; };
    const reps = []; for (let r = 0; r < 5; r++) reps.push(bytes(true) - bytes(false));
    reps.sort((a, b) => a - b);
    console.log(JSON.stringify({ extra: reps[2], base: bytes(false) }));`;
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const { extra, base } = JSON.parse(out.stdout.trim().split('\n').pop());
  console.log(`cost: steady update+ball step ${(perFrame * 1000).toFixed(2)} us/frame; heap ${extra.toFixed(1)} B/frame for update() (loop baseline ${base.toFixed(1)}); planning events (n=${events.length}): median ${events[events.length >> 1].toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${max.toFixed(2)} ms`);
  assert.ok(perFrame < 0.02, `steady update ${perFrame} ms`);
  // < 48 B: no objects (a THREE.Vector3 alone is ~96 B); at most a couple of
  // 16 B number boxes that V8 makes when it decides not to inline a call
  assert.ok(extra < 48, `update() allocates ${extra} B/frame`);
  assert.ok(p95 < 5, `planning p95 ${p95} ms`);
});
