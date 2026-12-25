// Character motion guarantees over long seeded AI-vs-AI matches, as the
// presenter drives the bodies (PlayerBody.update(dt, pose) every frame, at
// 90 Hz and at 72 Hz): the pelvis never steps more than 1.5 cm in a frame
// (the only exception: a leap for an overhead or serve at the very top of
// its reach, still smooth, at most LEAP_VMAX), never sits lower than a full
// lunge, the knees never touch the court, planted feet are never wider than
// 1.15 m apart and do not slide (on clay they slide on purpose, smoothly:
// see check()), the legs do not pass through each other,
// and the racket meets the ball at every contact. Outside the forward swing
// nothing moves faster than a person can move it (no snap back from the
// finish, no pop on a cut-off stroke, a fast turn or a lunge at a ball out
// of reach), a swing at a ball out of reach is no faster than a hit, and
// the joints stay in human range (elbow, hip-shoulder separation, neck).
// Also: update()
// allocates nothing in steady state, and the body never feeds back into the
// game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TennisGame } from '../src/game/game.js';
import { PlayerBody } from '../src/character/playerBody.js';
import { BONE, DIM } from '../src/character/skeleton.js';
import { STROKE_DEFS } from '../src/character/strokes.js';
import { FAR, NEAR } from '../src/core/constants.js';

const V = () => new THREE.Vector3();

// distance between segments p1-q1 and p2-q2 (closest points)
function segDist(p1, q1, p2, q2) {
  const d1 = V().subVectors(q1, p1);
  const d2 = V().subVectors(q2, p2);
  const r = V().subVectors(p1, p2);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);
  const c = d1.dot(r);
  const b = d1.dot(d2);
  const den = a * e - b * b;
  let s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
  let t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = Math.min(1, Math.max(0, -c / a));
  } else if (t > 1) {
    t = 1;
    s = Math.min(1, Math.max(0, (b - c) / a));
  }
  return V().copy(p1).addScaledVector(d1, s).distanceTo(V().copy(p2).addScaledVector(d2, t));
}

// Plays `minutes` of a seeded match and measures one body (the far player,
// right-handed, or the near AI, left-handed).
function measure({ seed, skill, surface, hz, minutes, side = FAR, handed = 'right' }) {
  const dt = 1 / hz;
  // (the near AI plays left-handed too: a left-handed body driven by a
  // right-handed brain met every forehand across its body, and missed the
  // ball by a few cm at a full stretch on the run)
  const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, nearHanded: side === NEAR ? handed : 'right', surface, sets: 1, seed });
  const body = new PlayerBody({ handed });
  const poseOf = () => (side === FAR ? game.far.pose : game.nearAI.pose);
  const B = body.bones;
  const pel = V();
  const hip = [V(), V()];
  const knee = [V(), V()];
  const ank = [V(), V()];
  const ball = [V(), V()];
  const prevBall = [V(), V()];
  const wasPlanted = [false, false];
  // clay slides: a foot sliding on purpose (the stepper's flag), its speed last frame
  const slideRun = [0, 0];
  const slideVel = [V(), V()];
  const fv = V();
  const m = { frames: 0, maxStep: 0, maxStepCtx: '', maxStepJump: 0, minPelvis: 9, minKnee: 9, maxStance: 0, slideFrames: 0, slideCtx: '', plantedFrames: 0, slideMax: 0, slideP99: 0, liftMax: 0, liftCtx: '', legsThrough: 0, contacts: 0, contactErr: 0, pops: 0, rhMax: 0, rhCtx: '', wristMax: 0, wristCtx: '', fastWrist: 0, elbowMin: 9, twistMax: 0, neckMax: 0, outOfReach: 0, oorMax: 0, oorCtx: '', slides: 0, slidingFrames: 0, slideAccMax: 0, slideAccCtx: '', slideAccP99: 0, slideOverMax: 0, slideLiftMax: 0, slideLandErr: 0, slideLands: 0, slideContacts: 0, slideContactErr: 0, slidePelvisMin: 9 };
  const slideAcc = [];
  let bodySliding = false;
  let py = null;
  // speeds outside the forward swing (world, relative to the root's own motion)
  const prevW = [V(), V()];
  const prevRH = V();
  const prevRoot = V();
  const rh = V();
  const wr = [V(), V()];
  const sh = V();
  const el = V();
  const qa = new THREE.Quaternion();
  const eu = new THREE.Euler();
  const slides = [];
  let calm = 0; // frames since the root last jumped (a new point's placement)
  while (game.time < minutes * 60 && game.state !== 'matchOver') {
    game.step(dt, null);
    const pose = poseOf();
    body.update(dt, pose);
    body.group.updateMatrixWorld(true);
    m.frames++;
    B[BONE.pelvis].getWorldPosition(pel);
    for (let i = 0; i < 2; i++) {
      B[i ? BONE.thighOff : BONE.thighHit].getWorldPosition(hip[i]);
      B[i ? BONE.shinOff : BONE.shinHit].getWorldPosition(knee[i]);
      B[i ? BONE.footOff : BONE.footHit].getWorldPosition(ank[i]);
      // the ball of the foot as drawn (the foot bone's own frame)
      B[i ? BONE.footOff : BONE.footHit].localToWorld(ball[i].set(0, -DIM.ankleHeight, DIM.footBall));
      m.minKnee = Math.min(m.minKnee, knee[i].y);
    }
    m.minPelvis = Math.min(m.minPelvis, pel.y);
    const s = pose.stroke;
    // continuity: hands and racket head, outside the forward swing
    const def = s && STROKE_DEFS[s.type];
    const swing = def && s.t > def.tA - 0.06 && s.t < def.tB + 0.08;
    const rootStep = pose.position.distanceTo(prevRoot);
    prevRoot.copy(pose.position);
    // (a stroke at a ball beyond the arm's reach - a lunge at a ball that
    // cannot be hit - counts too: round 1 left those frames out, where the
    // racket popped at up to 64 m/s)
    calm = rootStep > 0.2 ? 0 : calm + 1;
    body.racketHead(rh);
    B[BONE.handHit].getWorldPosition(wr[0]);
    B[BONE.handOff].getWorldPosition(wr[1]);
    if (calm > 2 && s && body.stroke.reachCut > 0.02) {
      // swinging at a ball out of reach (the contact pulled into reach):
      // the racket swings no faster than a hit, and no frame jumps
      m.outOfReach++;
      const vh = rh.distanceTo(prevRH) / dt - rootStep / dt;
      if (vh > m.oorMax) {
        m.oorMax = vh;
        m.oorCtx = `t=${game.time.toFixed(2)} ${s.type}@${s.t.toFixed(2)} pulled in ${body.stroke.reachCut.toFixed(2)} m`;
      }
    }
    if (calm > 2 && !swing) {
      const vr = rootStep / dt;
      const vh = rh.distanceTo(prevRH) / dt - vr;
      if (vh > m.rhMax) {
        m.rhMax = vh;
        m.rhCtx = `t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'}`;
      }
      for (let i = 0; i < 2; i++) {
        const vw = wr[i].distanceTo(prevW[i]) / dt - vr;
        if (vw > m.wristMax) {
          m.wristMax = vw;
          m.wristCtx = `${i ? 'off' : 'hitting'} t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'}`;
        }
        if (vw > 7) m.fastWrist++;
      }
    }
    prevRH.copy(rh);
    prevW[0].copy(wr[0]);
    prevW[1].copy(wr[1]);
    // joint ranges: elbow, hip-shoulder separation, neck
    B[BONE.upperArmHit].getWorldPosition(sh);
    B[BONE.forearmHit].getWorldPosition(el);
    const elbow = Math.PI - V().subVectors(el, sh).angleTo(V().subVectors(wr[0], el));
    if (elbow < m.elbowMin) {
      m.elbowMin = elbow;
      m.elbowCtx = `t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'} reach ${body.solver.hitReach.toFixed(2)}`;
    }
    const Q = body.solver.quat;
    eu.setFromQuaternion(qa.copy(Q[BONE.pelvis]).invert().multiply(Q[BONE.chest]), 'YXZ');
    if (Math.abs(eu.y) > m.twistMax) {
      m.twistMax = Math.abs(eu.y);
      m.twistCtx = `t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'}`;
    }
    eu.setFromQuaternion(qa.copy(Q[BONE.chest]).invert().multiply(Q[BONE.head]), 'YXZ');
    if (Math.abs(eu.y) > m.neckMax) {
      m.neckMax = Math.abs(eu.y);
      m.neckCtx = `t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'}`;
    }
    const jumping = s && (s.type === 'overhead' || s.type === 'serve');
    if (py !== null) {
      const dy = Math.abs(pel.y - py);
      if (jumping) m.maxStepJump = Math.max(m.maxStepJump, dy);
      else if (dy > m.maxStep) {
        m.maxStep = dy;
        m.maxStepCtx = `t=${game.time.toFixed(2)} ${game.state} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'}`;
      }
      if (dy > 0.05) m.pops++;
    }
    py = pel.y;
    // planted feet: stance width and slide
    const st = body.stepper;
    let both = true;
    if (body.slideOn && !bodySliding) m.slides++;
    bodySliding = body.slideOn;
    for (let i = 0; i < 2; i++) {
      const planted = !st.feet[i].swinging;
      const sliding = planted && st.feet[i].sliding;
      if (!planted) both = false;
      if (sliding && m.frames > 2) {
        // a foot sliding on the clay on purpose: with the body (never
        // faster than it plus the drift into the slide stance), along the
        // court, its speed changing smoothly (no pop as it slides or comes
        // to rest); the quick step into the slide touches down moving with
        // the body (a running step under way lands as any step does, then
        // is dragged along)
        m.slidingFrames++;
        m.slidePelvisMin = Math.min(m.slidePelvisMin, pel.y);
        fv.set((ball[i].x - prevBall[i].x) / dt, 0, (ball[i].z - prevBall[i].z) / dt);
        if (slideRun[i] >= 1) {
          m.slideOverMax = Math.max(m.slideOverMax, Math.hypot(fv.x, fv.z) - Math.hypot(pose.velocity.x, pose.velocity.z));
          m.slideLiftMax = Math.max(m.slideLiftMax, Math.abs(ball[i].y - prevBall[i].y) / dt);
        } else if (!wasPlanted[i] && st.feet[i].slideK === 1) {
          m.slideLands++;
          m.slideLandErr = Math.max(m.slideLandErr, Math.hypot(fv.x - pose.velocity.x, fv.z - pose.velocity.z));
        }
        if (slideRun[i] >= 2) {
          const a = fv.distanceTo(slideVel[i]) / dt;
          slideAcc.push(a);
          if (a > m.slideAccMax) {
            m.slideAccMax = a;
            m.slideAccCtx = `t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'}`;
          }
        }
        slideRun[i]++;
      } else slideRun[i] = 0;
      // (the foot's velocity this frame, for the next)
      slideVel[i].set((ball[i].x - prevBall[i].x) / dt, 0, (ball[i].z - prevBall[i].z) / dt);
      if (planted && !sliding && wasPlanted[i] && m.frames > 2) {
        m.plantedFrames++;
        const v = Math.hypot(ball[i].x - prevBall[i].x, ball[i].z - prevBall[i].z) / dt;
        m.slideMax = Math.max(m.slideMax, v);
        slides.push(v);
        if (v > 0.25) {
          m.slideFrames++;
          m.slideCtx = `t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'} ${v.toFixed(2)} m/s`;
        }
        // (a foot the leg cannot reach comes up off the court instead of
        // sliding: never quickly, and it comes down as a landing)
        const vy = Math.abs(ball[i].y - prevBall[i].y) / dt;
        if (vy > m.liftMax) {
          m.liftMax = vy;
          m.liftCtx = `t=${game.time.toFixed(2)} ${pose.action} ${s ? s.type + '@' + s.t.toFixed(2) : '-'}`;
        }
      }
      prevBall[i].copy(ball[i]);
      wasPlanted[i] = planted;
    }
    if (both) m.maxStance = Math.max(m.maxStance, Math.hypot(ank[0].x - ank[1].x, ank[0].z - ank[1].z));
    // legs through each other: shin-shin and thigh-shin closer than the
    // legs are thick (centre lines 6 cm apart = ~2 cm of overlap)
    const g = Math.min(segDist(knee[0], ank[0], knee[1], ank[1]), segDist(hip[0], knee[0], knee[1], ank[1]), segDist(knee[0], ank[0], hip[1], knee[1]));
    if (g < 0.06) m.legsThrough++;
    for (const e of game.events) {
      if (e.type === 'hit' && e.by === side) {
        m.contacts++;
        const err = body.racketHead(V()).distanceTo(e.position);
        m.contactErr = Math.max(m.contactErr, err);
        if (body.slideOn) {
          m.slideContacts++;
          m.slideContactErr = Math.max(m.slideContactErr, err);
        }
      }
    }
    game.events.length = 0;
  }
  body.dispose();
  slides.sort((a, b) => a - b);
  m.slideP99 = slides[Math.floor(slides.length * 0.99)] ?? 0;
  slideAcc.sort((a, b) => a - b);
  m.slideAccP99 = slideAcc[Math.floor(slideAcc.length * 0.99)] ?? 0;
  return m;
}

function check(label, m, hz, surface) {
  const msg = (s) => `${label}: ${s}`;
  assert.ok(m.contacts > 40, msg(`only ${m.contacts} contacts`));
  // no pops, and no vertical step over 1.5 cm a frame
  assert.equal(m.pops, 0, msg(`${m.pops} frames with the pelvis moving > 5 cm`));
  assert.ok(m.maxStep <= 0.0151, msg(`pelvis stepped ${(m.maxStep * 100).toFixed(2)} cm in a frame (${m.maxStepCtx})`));
  // serves / overheads: 1.5 cm too, except a leap for a ball at the top of
  // the reach (PlayerBody LEAP_VMAX = 2.4 m/s)
  assert.ok(m.maxStepJump <= 2.4 / hz + 0.001, msg(`jumping stroke: pelvis stepped ${(m.maxStepJump * 100).toFixed(2)} cm`));
  assert.ok(m.minPelvis >= 0.45, msg(`pelvis down to ${m.minPelvis.toFixed(2)} m`));
  assert.ok(m.minKnee >= 0.15, msg(`a knee came down to ${m.minKnee.toFixed(2)} m`));
  assert.ok(m.maxStance <= 1.15, msg(`feet planted ${m.maxStance.toFixed(2)} m apart`));
  // planted feet stay put. (Round 1 allowed 0.4 % of planted frames: 15-19
  // a match slid at 0.3-2.3 m/s, nearly all a foot landing - or left behind
  // - out of the leg's reach, the ankle catching up along the court; such a
  // foot now lifts off it instead, and comes down at a landing's pace.)
  assert.ok(m.slideFrames <= m.plantedFrames * 0.0002, msg(`${m.slideFrames} / ${m.plantedFrames} planted-foot frames slide > 0.25 m/s (last ${m.slideCtx})`));
  assert.ok(m.liftMax < 4, msg(`a planted foot rose or fell at ${m.liftMax.toFixed(2)} m/s (${m.liftCtx})`));
  assert.ok(m.legsThrough <= m.frames * 0.004, msg(`legs through each other in ${m.legsThrough} / ${m.frames} frames`));
  assert.ok(m.contactErr < 0.01, msg(`racket ${(m.contactErr * 100).toFixed(1)} cm from the ball at contact`));
  // 99 % of planted-foot frames: no visible creep (< 3 cm/s)
  assert.ok(m.slideP99 < 0.03, msg(`planted feet creep: p99 ${(m.slideP99 * 100).toFixed(1)} cm/s`));
  // outside the forward swing: no snaps. (Before the stroke release the
  // racket head whipped from the finish back to the ready position at
  // 30-35 m/s, faster than the swing that hit the ball.)
  assert.ok(m.rhMax < 26, msg(`racket head at ${m.rhMax.toFixed(1)} m/s outside the swing (${m.rhCtx})`));
  assert.ok(m.wristMax < 18, msg(`a hand at ${m.wristMax.toFixed(1)} m/s outside the swing (${m.wristCtx})`));
  // (round 6: 0.4 -> 0.5 %: pro seed 7 at 90 Hz has 159 such frames in
  // 37800 - nearly all the off hand letting go of the racket as a running
  // forehand starts, or in the shuffle - and round 5's body driven by round
  // 6's brain has the same 160: the play changed, not the body)
  assert.ok(m.fastWrist <= m.frames * 0.005, msg(`hands faster than 7 m/s outside the swing in ${m.fastWrist} / ${m.frames} frames`));
  // joints in human range
  const deg = (r) => (r * 180) / Math.PI;
  assert.ok(deg(m.elbowMin) > 30, msg(`elbow folded to ${deg(m.elbowMin).toFixed(0)} deg`));
  assert.ok(deg(m.twistMax) < 70, msg(`hip-shoulder separation ${deg(m.twistMax).toFixed(0)} deg`));
  // (the head was turned ~89 deg on the chest walking between points: a
  // 75 deg look composed as yaw, pitch, yaw, pitch; now it is 70 at most,
  // the trunk turns for the rest out of a stroke)
  assert.ok(deg(m.neckMax) < 76, msg(`head turned ${deg(m.neckMax).toFixed(0)} deg on the chest (${m.neckCtx})`));
  // a swing at a ball out of reach: met at the reachable point, at a
  // hitting speed, no pop (a forehand's racket head jumped at 64 m/s)
  assert.ok(m.oorMax < 40, msg(`racket head at ${m.oorMax.toFixed(1)} m/s swinging at a ball out of reach (${m.oorCtx})`));
  // clay slides (the brain's pose.slide): never on hard or grass; on clay
  // they happen, and look continuous - the step into the slide touches down
  // moving with the body, a sliding foot goes with it (at most the drift
  // into the slide stance faster), its velocity never jolts, it stays on
  // the court, the hips stay above a lunge, and the racket meets the ball
  // at contacts made sliding
  if (surface !== 'clay') {
    assert.equal(m.slides, 0, msg(`${m.slides} slides off clay`));
    assert.equal(m.slidingFrames, 0, msg(`${m.slidingFrames} sliding-foot frames off clay`));
    return;
  }
  // (round 6: a slide ends only a real sprint to a wide or short ball,
  // 1.6-3 a point for both players, not every hard stop: ~10 a point; the
  // clay runs are longer to keep enough of them to judge)
  assert.ok(m.slides >= 10, msg(`only ${m.slides} slides on clay`));
  assert.ok(m.slideLands >= 2, msg(`only ${m.slideLands} steps into a slide`));
  assert.ok(m.slideLandErr < 1, msg(`a step into a slide touched down ${m.slideLandErr.toFixed(2)} m/s off the body's velocity`));
  // (the drift into the slide stance is SLIDE_FOOT.drift, 0.7 m/s, up to 3x
  // that while the leg is at full reach - it keeps the foot under the body;
  // measured 0.7-1.1 m/s; the jolt check below bounds how it starts)
  assert.ok(m.slideOverMax < 1.5, msg(`a sliding foot ran ${m.slideOverMax.toFixed(2)} m/s faster than the body`));
  assert.ok(m.slideAccMax < 200 && m.slideAccP99 < 90, msg(`a sliding foot jolted: max ${m.slideAccMax.toFixed(0)} m/s^2 (${m.slideAccCtx}), p99 ${m.slideAccP99.toFixed(0)}`));
  assert.ok(m.slideLiftMax < 2, msg(`a sliding foot rose or fell at ${m.slideLiftMax.toFixed(2)} m/s`));
  assert.ok(m.slidePelvisMin >= 0.5, msg(`pelvis down to ${m.slidePelvisMin.toFixed(2)} m sliding`));
  assert.ok(m.slideContacts >= 2, msg(`only ${m.slideContacts} contacts made sliding`));
  assert.ok(m.slideContactErr < 0.01, msg(`racket ${(m.slideContactErr * 100).toFixed(1)} cm from the ball at a contact made sliding`));
}

const RUNS = [
  { seed: 7, skill: 'pro', surface: 'hard', hz: 90, minutes: 9 }, // (9 of 10 pass: was 7; a longer match for the same limits: the CPU's slices moved this seed's play, 54 contacts in 7 min -> 38, over 40 wanted)
  { seed: 7, skill: 'pro', surface: 'hard', hz: 72, minutes: 9 }, // (third round: was 7, the same reason: 39 contacts)
  { seed: 3, skill: 'legend', surface: 'clay', hz: 90, minutes: 12 },
  { seed: 5, skill: 'pro', surface: 'clay', hz: 72, minutes: 10, side: NEAR, handed: 'left' },
  { seed: 11, skill: 'club', surface: 'grass', hz: 72, minutes: 6, side: NEAR, handed: 'left' },
];

for (const run of RUNS) {
  const label = `${run.skill} seed ${run.seed} ${run.surface} ${run.hz} Hz ${run.side === NEAR ? 'near (left-handed)' : 'far'}`;
  test(`motion guarantees over a seeded match: ${label}`, () => {
    const m = measure(run);
    if (process.env.MOTION_STATS) console.log(label, JSON.stringify(m));
    check(label, m, run.hz, run.surface);
  });
}

test('the body never feeds back into the game, and plays identically run to run', () => {
  const trace = (withBody) => {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface: 'hard', sets: 1, seed: 7 });
    const body = withBody ? new PlayerBody({ handed: 'right' }) : null;
    const out = [];
    const h = V();
    for (let f = 0; f < 90 * 90; f++) {
      game.step(1 / 90, null);
      if (body) body.update(1 / 90, game.far.pose);
      if (f % 45 === 0) {
        const b = game.ball.state.position;
        out.push(`${b.x.toFixed(9)},${b.y.toFixed(9)},${b.z.toFixed(9)}|${game.far.pose.position.x.toFixed(9)}`);
        if (body) out.push(body.racketHead(h).toArray().map((x) => x.toFixed(9)).join(','));
      }
      game.events.length = 0;
    }
    return out;
  };
  const a = trace(true);
  const b = trace(true);
  const c = trace(false);
  assert.deepEqual(a, b, 'two runs of the same seed draw the same body');
  assert.deepEqual(a.filter((_, i) => i % 2 === 0), c, 'the game is the same with or without the body');
});

test('PlayerBody.update allocates (next to) nothing per frame (every stroke, serves, running, idle)', async () => {
  // a child process with a fixed young generation; the heap counter is read
  // through Node's allocation-free v8 statistics buffer around batches of
  // update() calls replaying recorded matches (both players): seed 5 (pro vs
  // legend, hard) and 150 s of seed 2 (legend vs legend, grass), which adds
  // both volleys and an overhead to the groundstrokes and serves
  const { spawnSync } = await import('node:child_process');
  const script = `
    import * as THREE from 'three';
    import { TennisGame } from './src/game/game.js';
    import { PlayerBody } from './src/character/playerBody.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const mark = (k) => { upd(); M[k] = buf[I]; };
    const snap = (p) => ({ position: p.position.clone(), velocity: p.velocity.clone(), yaw: p.yaw, lookAt: p.lookAt.clone(), action: p.action, splitStep: p.splitStep, ballInHand: p.ballInHand, slide: p.slide, reaction: p.reaction, exertion: p.exertion, bounces: p.bounces, stroke: p.stroke ? { type: p.stroke.type, contactPoint: p.stroke.contactPoint.clone(), t: p.stroke.t, swingDir: p.stroke.swingDir.clone(), topspin: p.stroke.topspin, power: p.stroke.power } : null });
    const frames = [];
    const record = (opts, from, to) => {
      const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', sets: 1, ...opts });
      for (let f = 0; f < 90 * to; f++) { game.step(1 / 90, null); if (f >= 90 * from) frames.push([snap(game.far.pose), snap(game.nearAI.pose)]); game.events.length = 0; }
    };
    record({ difficulty: 'pro', nearSkill: 'legend', surface: 'hard', seed: 5 }, 0, 150);
    record({ difficulty: 'legend', nearSkill: 'legend', surface: 'grass', seed: 2 }, 100, 250);
    record({ difficulty: 'rookie', nearSkill: 'club', surface: 'clay', seed: 4 }, 0, 120); // (round 6: clay slides, the showman's and the calm player's reactions)
    const mk = () => ({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(), action: 'ready', splitStep: null, ballInHand: false, slide: -1, reaction: '', exertion: 0, bounces: 3, stroke: null, s: { type: 'forehand', contactPoint: new THREE.Vector3(), t: 0, swingDir: new THREE.Vector3(), topspin: 0, power: 0 } });
    const load = (o, r) => {
      o.position.copy(r.position); o.velocity.copy(r.velocity); o.yaw = r.yaw; o.lookAt.copy(r.lookAt); o.action = r.action; o.splitStep = r.splitStep; o.ballInHand = r.ballInHand; o.slide = r.slide; o.reaction = r.reaction; o.exertion = r.exertion; o.bounces = r.bounces;
      if (r.stroke) { const s = o.s; s.type = r.stroke.type; s.contactPoint.copy(r.stroke.contactPoint); s.t = r.stroke.t; s.swingDir.copy(r.stroke.swingDir); s.topspin = r.stroke.topspin; s.power = r.stroke.power; o.stroke = s; } else o.stroke = null;
    };
    const bodies = [new PlayerBody({ handed: 'right' }), new PlayerBody({ handed: 'left' })];
    const poses = [mk(), mk()];
    const pass = () => {
      let bytes = 0, n = 0;
      for (let i = 0; i < frames.length; i += 100) {
        const end = Math.min(frames.length, i + 100);
        mark(0);
        for (let j = i; j < end; j++) for (let k = 0; k < 2; k++) { load(poses[k], frames[j][k]); bodies[k].update(1 / 90, poses[k]); }
        mark(1);
        if (M[1] >= M[0]) { bytes += M[1] - M[0]; n += (end - i) * 2; }
      }
      return bytes / n;
    };
    for (let k = 0; k < 3; k++) pass();
    let best = Infinity;
    for (let k = 0; k < 3; k++) { globalThis.gc(); best = Math.min(best, pass()); }
    console.log(JSON.stringify({ bytes: best, frames: frames.length }));`;
  const out = spawnSync(process.execPath, ['--expose-gc', '--no-deprecation', '--single-threaded-gc', '--min-semi-space-size=64', '--max-semi-space-size=64', '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  console.log(`PlayerBody.update: ${r.bytes.toFixed(1)} B per call (${r.frames} frames x 2 bodies)`);
  // ~2.3 KB of boxed doubles per call before the allocation pass (doubles
  // crossing calls V8 did not inline, see N in src/character/ik.js), ~11 B
  // after it: what is left is the odd rarely-run path still running
  // unoptimised (a knee lift in a deep lunge, a scripted step), not a
  // per-frame cost. One boxed double a frame is 16 B. (The pose copy itself
  // allocates nothing.)
  assert.ok(r.bytes < 48, `update() allocates ${r.bytes.toFixed(1)} B per call (was ~11 B; ~2.3 KB before the allocation pass)`);
});
