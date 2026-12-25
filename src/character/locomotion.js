// Footwork and the base animation layer.
//
// Feet are planted in WORLD space and only move when they step, so they never
// skate. A foot steps when the body has carried its rest position far enough
// away (half a stance length behind it while moving, a few cm when settling),
// alternating with the other foot; stride length and cadence come from the
// speed, so the stride phase is driven by the distance travelled. The landing
// spot is predicted from the current velocity, so mid-stance falls under the
// hip. Strokes and the split step add scripted steps and hops on top.
//
// The base layer turns the PlayerPose (velocity relative to yaw, action) into
// the gait (ready bounce, side shuffle, crossover/run with the hips turned
// toward the travel while the chest stays on the ball, backpedal / drop step,
// relaxed walk) and blends the base upper-body poses from poses.js.
import * as THREE from 'three';
import { PoseParams, FootState, DIM } from './skeleton.js';
import { READY, RUN_ARMS, athleticPose, relaxedPose, serveReadyPose, celebratePose, dejectedPose, twirl, waggle, WAGGLE, habits, SERVE_STANCE, CELEBRATE_VAR, DEJECTED_VAR, CELEBRATE_FIST } from './poses.js';
import { DEG, N, vNormalize, vLerp, vLerpVectors, hypot2N } from './ik.js';
import { seedDoubles, seedArray } from '../core/shape.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const _toPrev = new THREE.Vector3();
const _dTo = new THREE.Vector3();
const _curPrev = new THREE.Vector3();
const _latW = new THREE.Vector3();
// Scalars for the per-frame helpers below (a double passed to or returned
// from a call V8 does not inline is boxed: see N in ik.js)
export const STEP_ARGS = new Float64Array(6); // Stepper.stepToBuf: dur, height, toePoint, lead; airToBuf: join, back (and the scalar of other Stepper helpers)
const HOP_ARGS = new Float64Array(4); // Stepper.hopBuf: dur, height, widen, stagger

// Extra forward trunk pitch at a full run (rad, ~8 deg at 4.5 m/s, in
// proportion below; round 8).
export const RUN_LEAN = 8 * DEG;

// Stride length per cycle (two steps), duty factor and phase durations.
export function gaitTiming(speed, shuffle, walk, out) {
  GAIT_ARGS[0] = speed;
  GAIT_ARGS[1] = shuffle;
  GAIT_ARGS[2] = walk;
  return gaitTimingBuf(out);
}
// gaitTiming with speed, shuffle, walk in GAIT_ARGS[0..2] (per frame: no
// double crosses a call, see N in ik.js; lerp / ramp / clamp written out)
const GAIT_ARGS = new Float64Array(3);
function gaitTimingBuf(out) {
  const speed = GAIT_ARGS[0];
  const shuffle = GAIT_ARGS[1];
  const walk = GAIT_ARGS[2];
  let a = 0.55 + 0.42 * speed;
  let L = a + (0.36 + 0.24 * speed - a) * shuffle;
  let u = (speed - 1.5) / (4.2 - 1.5); // ramp(speed, 1.5, 4.2)
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  a = 0.6 + (0.36 - 0.6) * (u * u * (3 - 2 * u));
  let duty = a + (0.5 - a) * shuffle;
  if (walk > 0) {
    // a walk up to ~1.8 m/s, then a jog (shorter ground contact, a flight phase)
    u = (speed - 1.7) / (2.3 - 1.7);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const jog = u * u * (3 - 2 * u);
    a = 0.56 + 0.5 * speed; // (fourth audit's list: 10 % shorter than it was)
    const Lw = a + (0.55 + 0.42 * speed - a) * jog;
    L = L + (Lw - L) * walk;
    const dw = 0.62 + (0.46 - 0.62) * jog;
    duty = duty + (dw - duty) * walk;
  }
  let cycle = L / Math.max(speed, 0.25);
  cycle = cycle < 0.3 ? 0.3 : cycle > 1.3 ? 1.3 : cycle;
  out.stride = L;
  out.duty = duty;
  out.stance = duty * cycle;
  const sw = (1 - duty) * cycle;
  out.swing = sw < 0.15 ? 0.15 : sw > 0.4 ? 0.4 : sw;
  // a running foot lands a little ahead of the hip and leaves well behind it
  u = (speed - 2) / (4.5 - 2);
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  const lead = 0.5 + (0.4 - 0.5) * (u * u * (3 - 2 * u) * (1 - walk));
  const len = duty * L; // ground covered while the foot is planted
  // (a walk's stride centred on the middle of the foot, not on its ball: the
  // heel strikes ahead of the hips)
  const mid = speed < 0.5 ? 0 : 0.08 * walk * (speed < 1 ? (speed - 0.5) * 2 : 1);
  out.lead = len * lead + mid; // landing spot ahead of the rest position
  out.behind = len * (1 - lead) - mid; // how far behind its rest a planted foot gets before it lifts
  return out;
}

class StepFoot {
  constructor(side) {
    this.side = side;
    this.plant = new THREE.Vector3(); // world, ball of the foot
    this.dir = new THREE.Vector3(0, 0, 1); // world, horizontal
    this.pitch = 0;
    this.swinging = false;
    this.forced = false;
    this.t = 0;
    this.dur = 0.25;
    this.height = 0.08;
    this.from = new THREE.Vector3();
    this.fromDir = new THREE.Vector3();
    this.turn = 0; // how far the swinging foot is to turn (rad), the way it set off
    this.fromPitch = 0;
    this.to = new THREE.Vector3();
    this.toDir = new THREE.Vector3();
    this.cur = new THREE.Vector3();
    this.curDir = new THREE.Vector3(0, 0, 1);
    this.ground = 1;
    this.lift = 0; // extra height while a hop carries the planted foot
    this.toePoint = 0; // toes pointed down in the air (jumps)
    this.pivotAcc = 0; // stroke pivot already applied to this plant
    this.kick = 0; // 0 walk/shuffle step .. 1 running heel kick
    this.s0 = 0; // gait phase (0..1 of the swing) at which a phase-driven step lifted
    this.own = false; // phase-driven step running on its own clock (lifted late)
    this.sliding = false; // planted, and sliding on the clay with the body (Stepper.slideOn)
    this.slideHold = false; // the back foot of a slide, still standing: dragged once the body has passed it
    this.slideStep = false; // a step that lands sliding (its spot moves with the body)
    this.slideK = 0; // how fully a sliding foot goes with the body (eases in and out)
    this.slideV = 0; // the body's speed as a slide step lifted (its speed cap keeps it)
    this.air = false; // in a jump: it lands where the body will be (Stepper.airToBuf)
    this.caught = false; // it came down from one
    this.join = AIR_JOIN; // ... s from its push to that spot, trailing
    this.back = 0; // this far (m) behind on the way
    this.toB = new THREE.Vector3(); // ... this spot, body space
    this.toV = new THREE.Vector3(); // ... coming to rest from the body's velocity then
    this.pass = 0; // m it is bent aside now, round the other foot (passAroundBuf)
    this.vel = new THREE.Vector3(); // world, as it moves through a step
    this.v0 = new THREE.Vector3(); // ... as this one began (a step taken over in the air carries on)
    this.heel = 0; // rad the toes are up as this step lands on its heel (HEEL)
  }
}

// Heel strike, roll, toe-off (polish pass 2 review: every step landed flat
// or toes first, and a walk read as sliding along). A step going the way the
// foot points lands on its heel, the toes up `walk` rad at a walk and
// `brake` rad for the long step that checks a run (the body slowing at
// `decel` m/s^2 or more), and rolls flat about the heel at `roll` 1/s; the
// heel peels up behind as before. Not a shuffle, a backpedal, a hop or a run
// at speed (those land on the forefoot).
export const HEEL = Object.freeze({ walk: 0.34, brake: 0.26, decel: 5, roll: 17 });
const SOLE = DIM.footBall + DIM.heel; // heel to the ball of the foot

// Support weight of a foot for the pelvis height: 1 planted, fading out
// through the first 30% of a step and back in through its second half
// (from 0.5: the hips are on their way down as the foot lands).
// (written into out[i]: see N in ik.js)
function supportInto(f, out, i) {
  if (!f.swinging) {
    out[i] = 1;
    return;
  }
  let u = f.t / (f.air ? 0.1 : 0.3);
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  let v = f.air ? (f.t - 0.88) / 0.12 : (f.t - 0.5) / 0.45;
  v = v < 0 ? 0 : v > 1 ? 1 : v;
  out[i] = 1 - u * u * (3 - 2 * u) + v * v * (3 - 2 * v);
}
// Widest the feet may be planted apart (m) by default, and how close a swing
// foot may pass the other foot before its path bends round it.
const MAX_STANCE = 1.0;
const PASS_GAP = 0.2;
const PASS_RATE = 1.6;
const CROSS = Object.freeze([2.5, 3.5]); // m/s sideways across the hips: steps stay on their side, cross over
// Furthest a foot lands (ball of the foot, horizontally) from where the hip
// will be: a leg reaches that far without the hips dropping much.
const MAX_REACH = 0.66;
// A planted foot this far (horizontally) from the hip, and getting further,
// steps now, lock or no lock: a leg reaches only so far.
const REACH_STEP = 0.56;
const HIP_TURN = 260; // rad/s^2: how quickly the hips' turn into a run (9 rad/s at most) speeds up and slows down
// Clay slides (Stepper.slideOn, driven by PlayerBody from the brain's
// pose.slide). The front foot - the one on the side the body is travelling
// to - reaches out in a quick low step (at least `step` s, `height` m) to `lead` m
// ahead of the hips along the travel and lands sliding; the back foot drags
// `trail` m behind, up on its toes (`trailHeel` rad of heel lift); both are
// `side` m off the travel line toward their own side when the travel is
// not sideways. (Eighth audit: narrow, gliding slides, both feet dragged along
// under the hips.) A front foot planted `start` m ahead (and what it slips) slides from there; the
// back one stands until the body is past it by its `trail`; one up to `slack` m
// wider than its spot is left there. A sliding foot goes with the body and eases toward its spot
// at most `drift` m/s relative to it; a foot that was planted is dragged into
// the slide over `dragIn` s, and when the slide ends the feet come to rest
// over `settle` s (a stepping foot lands moving with the body). The front foot is turned `leadOut` of
// the way from forward to the travel, the back one `trailTurn`. The hips
// drop `drop` m (PlayerBody, BaseLayer, StrokeLayer), the stance may be
// `maxStance` m wide. A front foot that lands sliding faster than `puffV`
// m/s kicks up a puff of clay (PlayerBody.onSlide).
export const SLIDE_FOOT = Object.freeze({ lead: 0.42, trail: 0.36, side: 0.1, step: 0.16, height: 0.045, drift: 0.9, start: 0.25, slack: 0.15, dragIn: 0.08, settle: 0.12, leadOut: 0.9, trailTurn: 0.2, trailHeel: 0.55, drop: 0.14, maxStance: 1.05, puffV: 1.2 });

// Checking a run on a hard court or grass (blind audit, round 4: both feet
// trailed half a metre behind a body that was stopping). The game's stop is
// seen from its braking (`dec` m/s^2: none, full) and before a hit on the run
// from the clock: the brain always brakes after one, so the steps from `ahead`
// s before it are already checking steps. A fast body (`from` m/s: none, full)
// then takes short, quick, low steps: the foot on the side it is going to
// lands `lead` m ahead of the hips along the way, the other `under` them (going
// forward both ahead), `side` m off the line; planted over `window` m of travel,
// `swing` s in the air, a step at least every `cycle` s. With `last` m to go
// they leave the gait's beat (`quick` s each) until a foot is planted ahead of
// the hips by the rest of the stop and `spare` m more: the last, wide stance,
// the other foot `trail` m behind. The steps of the last `sync` s before a hit
// are up to `beat` longer or shorter, to have the outside foot down `early` s
// before it. `height`: of a step, m. Hips: `square` of their turn into the run
// goes (they sink: PlayerBody BRAKE_DIP); trunk back `back` rad.
// A split step on the way lands `split` m further ahead. The braking foot
// comes down `within` m inside a leg's reach.
export const CHECK = Object.freeze({ dec: [2, 5], from: [1.8, 3], ahead: 0.24, lead: 0.44, under: 0.2, side: 0.17, window: 0.4, swing: 0.16, cycle: 0.23, spare: 0.1, lunge: 0.62, last: 0.62, quick: 0.13, sync: 0.8, early: 0.03, beat: 0.22, trail: 0.24, height: 0.07, square: 0.7, back: 0.16, split: 0.12, within: 0.12 });

// The slide stance (body space) for a body travelling along the body-space
// unit direction (dx, dz), the front foot `lead` (0 the hitting side's), in
// FootRequest r. (Called on the slide's frames only.)
export function slideRequest(r, dx, dz, lead) {
  const S = SLIDE_FOOT;
  const ls = lead === 0 ? 1 : -1;
  // off the travel line toward each foot's own side when not sideways
  const off = S.side * (1 - Math.min(1, Math.abs(dx)));
  const fl = r.rest[lead];
  fl.x = dx * S.lead + ls * off;
  fl.y = 0;
  fl.z = dz * S.lead;
  const ft = r.rest[1 - lead];
  ft.x = -dx * S.trail - ls * off;
  ft.y = 0;
  ft.z = -dz * S.trail;
  // toes: the front foot turned out toward the travel, the back one a little
  let ax = dx * S.leadOut;
  let az = 1 + (dz - 1) * S.leadOut;
  let l = Math.sqrt(ax * ax + az * az);
  if (l < 1e-6) {
    ax = 0;
    az = 1;
    l = 1;
  }
  const dl = r.restDir[lead];
  dl.x = ax / l;
  dl.y = 0;
  dl.z = az / l;
  ax = dx * S.trailTurn;
  az = 1 + (dz - 1) * S.trailTurn;
  l = Math.sqrt(ax * ax + az * az) || 1;
  const dt = r.restDir[1 - lead];
  dt.x = ax / l;
  dt.y = 0;
  dt.z = az / l;
  r.restPitch[lead] = 0;
  r.restPitch[1 - lead] = S.trailHeel;
  r.lat.set(1, 0, 0);
  r.speed = 0;
  r.shuffle = 0;
  r.walk = 0;
  r.auto = 0;
  r.stepHeight = S.height;
  r.tol = 0.12;
  r.yawTol = 60 * DEG;
  r.maxStance = S.maxStance;
  return r;
}

// Requests from the layers, body space.
export class FootRequest {
  constructor() {
    this.rest = [new THREE.Vector3(0.3, 0, 0), new THREE.Vector3(-0.3, 0, 0)];
    this.restDir = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)];
    this.restPitch = seedArray([0, 0]); // heel lift while planted
    this.lat = new THREE.Vector3(1, 0, 0); // hip-frame lateral axis (anti-crossing)
    this.speed = 0;
    this.shuffle = 0;
    this.walk = 0;
    this.auto = 1; // 0 = feet stay planted unless a scripted step moves them
    this.stepHeight = 0.08;
    this.gait = { stride: 1, duty: 0.6, stance: 0.4, swing: 0.25, behind: 0.2, lead: 0.2 };
    this.yawTol = 32 * DEG;
    this.tol = 0.09;
    this.maxStance = MAX_STANCE;
    this.hip = new THREE.Vector3(); // body-space pelvis (x, z) the layers put the body at
    this.follow = 0; // 0..1 running: the feet land where the hips go, lunge and all, not the root
  }
  copyFrom(r) {
    for (let i = 0; i < 2; i++) {
      this.rest[i].copy(r.rest[i]);
      this.restDir[i].copy(r.restDir[i]);
      this.restPitch[i] = r.restPitch[i];
    }
    this.lat.copy(r.lat);
    this.speed = r.speed;
    this.shuffle = r.shuffle;
    this.walk = r.walk;
    this.auto = r.auto;
    this.stepHeight = r.stepHeight;
    const g = this.gait;
    const o = r.gait;
    g.stride = o.stride;
    g.duty = o.duty;
    g.stance = o.stance;
    g.swing = o.swing;
    g.behind = o.behind;
    g.lead = o.lead;
    this.yawTol = r.yawTol;
    this.tol = r.tol;
    this.maxStance = r.maxStance;
    this.hip.copy(r.hip);
    return this;
  }
  blend(r, t) {
    N[2] = t;
    return this.blendN(r);
  }
  // blend with t in N[2] (see N in ik.js)
  blendN(r) {
    const t = N[2];
    if (t <= 0) return this;
    for (let i = 0; i < 2; i++) {
      N[0] = t;
      vLerp(this.rest[i], r.rest[i]);
      vNormalize(vLerp(this.restDir[i], r.restDir[i]));
      this.restPitch[i] = this.restPitch[i] + (r.restPitch[i] - this.restPitch[i]) * t;
    }
    N[0] = t;
    vNormalize(vLerp(this.lat, r.lat));
    this.shuffle = this.shuffle + (r.shuffle - this.shuffle) * t;
    this.walk = this.walk + (r.walk - this.walk) * t;
    this.auto = this.auto + (r.auto - this.auto) * t;
    this.stepHeight = this.stepHeight + (r.stepHeight - this.stepHeight) * t;
    this.tol = this.tol + (r.tol - this.tol) * t;
    this.maxStance = this.maxStance + (r.maxStance - this.maxStance) * t;
    return this;
  }
}

export class Stepper {
  constructor() {
    this.feet = [new StepFoot(1), new StepFoot(-1)];
    this.out = [new FootState(1), new FootState(-1)];
    this.support = seedArray([1, 1]); // per foot, for the pelvis height (see supportOf)
    this.ready = false;
    this.bobPhase = 0; // swing progress of the stepping foot (for the pelvis bob)
    this.stepping = false;
    this.phase = 0;
    this.phaseOn = false;
    this.leadFoot = 0;
    this.maxStance = MAX_STANCE;
    this.req = null; // the last request (stepTo uses its hip)
    this.reachErr = seedArray([0, 0]); // per foot: how far the drawn ankle missed its target last frame (solver)
    this.hipW = new THREE.Vector3(); // world position of the hip (req.hip) this frame
    this.dt = 0; // frame time, set by the owner before update()
    this.speed = 0; // body speed this frame (horizontal, m/s)
    // clay slide: on (set by the owner each frame), which foot leads (set at
    // its start), the root last frame (the sliding feet go where it went)
    this.slideOn = false;
    this.slideLead = 0;
    this.wasSliding = false;
    this.prevRoot = new THREE.Vector3();
    // a puff of clay to show (the owner clears it): where
    this.puff = false;
    this.puffAt = new THREE.Vector3();
    this.slideFrames = 0; // frames with a foot sliding (tests)
    // this frame's footfalls, for the footstep sounds (round 8: the owner
    // reads them after update; nothing here moves because of them): which
    // feet landed (bit i: foot i, planted at feet[i].plant), whether both
    // feet came down from a hop (the split step), whether a clay slide
    // started and the body's speed then
    this.landed = 0;
    this.hopping = false;
    this.landedHop = false;
    this.slideStarted = false;
    this.slideEntry = 0;
    this.brake = 0; // m/s^2: the body's braking, smoothed (HEEL)
    this.prevSpeed = 0;
    this.lead = -1; // the foot that leads out of a push-off to the side (set by the owner each frame)
    this.speedUp = 0; // m/s^2: ... and its picking up speed
    this.push = false; // the legs are throwing the body up: a foot left behind does not hold it down (the owner, every frame)
    this.quick = 1; // ... its steps are this much lower
    // checking a run (CHECK; BaseLayer sets these every frame)
    this.check = 0; // 0..1
    this.checkStep = 0; // 0..1 ... with the short quick steps of it (none before the hit: a full stride onto the outside foot)
    this.checkOut = 0; // the outside foot
    this.checkLat = 0; // 0..1 how much sideways the body goes
    this.plantIn = -1; // s until the outside foot is to be down (a hit on the run; < 0: none)
    this.holding = false; // the last stance of a stop: the feet stay
    this.stopping = false; // the last steps to it
    this.left = 9; // m the hips still go then
    this.dec = 0; // m/s^2: the braking, hardly smoothed
    this.hipP = new THREE.Vector3(); // req.hip last frame, and its speed (body space)
    this.hipV = new THREE.Vector3();
    this.hipTo = [new THREE.Vector3(), new THREE.Vector3()]; // how much further out the hips are as each foot lands (body space)
    this.over = 0; // 0..1: a step may cross over in front of the other foot (CROSS)
    this.hipKnown = false; // ... the owner knows (a stroke: StrokeLayer.hipsAhead), this frame
    this.late = -1; // the running foot the beat waits for (lateFoot)
    this.aim = -1; // s to a take-off a running foot is to be under the hips for (the owner; < 0: none)
  }

  reset(root, req) {
    this.hopping = false;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      root.bodyToWorld(req.rest[i], f.plant).y = 0;
      root.dirBodyToWorld(req.restDir[i], f.dir).y = 0;
      vNormalize(f.dir);
      f.swinging = false;
      f.forced = false;
      f.air = false;
      f.own = false;
      f.pitch = req.restPitch[i];
      f.cur.copy(f.plant);
      f.curDir.copy(f.dir);
      f.ground = 1;
      f.lift = 0;
      f.sliding = false;
      f.slideStep = false;
      f.slideHold = false;
      f.slideK = 0;
      this.support[i] = 1;
    }
    this.prevRoot.copy(root.pos);
    this.wasSliding = false;
    this.ready = true;
  }

  // Scripted step to a body-space target (fixed in the world once issued).
  stepTo(i, root, targetBody, dirBody, dur, height, toePoint = 0, lead = 0) {
    STEP_ARGS[0] = dur;
    STEP_ARGS[1] = height;
    STEP_ARGS[2] = toePoint;
    STEP_ARGS[3] = lead;
    this.stepToBuf(i, root, targetBody, dirBody);
  }
  // stepTo with dur, height, toePoint, lead in STEP_ARGS[0..3]
  stepToBuf(i, root, targetBody, dirBody) {
    const dur = STEP_ARGS[0];
    const height = STEP_ARGS[1];
    const toePoint = STEP_ARGS[2];
    const lead = STEP_ARGS[3];
    const f = this.feet[i];
    f.from.copy(f.cur);
    f.fromDir.copy(f.curDir);
    f.turn = 0;
    f.fromPitch = f.pitch;
    if (f.swinging) f.v0.copy(f.vel);
    else f.v0.set(0, 0, 0);
    f.pass = 0;
    root.bodyToWorld(targetBody, f.to);
    // land where the body will be (it may still be moving into the ball)
    if (lead > 0) {
      // _v.copy(velocity).multiplyScalar(lead * dur).setY(0).clampLength(0, 0.35), written out
      const vel = root.velocity;
      const vs = lead * dur;
      _v.x = vel.x * vs;
      _v.y = 0;
      _v.z = vel.z * vs;
      const len = Math.sqrt(_v.x * _v.x + _v.y * _v.y + _v.z * _v.z);
      const k = 1 / (len || 1);
      _v.x *= k;
      _v.y *= k;
      _v.z *= k;
      const c = Math.max(0, Math.min(0.35, len));
      _v.x *= c;
      _v.y *= c;
      _v.z *= c;
      f.to.add(_v); // the body is usually braking by then
    }
    f.to.y = targetBody.y;
    root.dirBodyToWorld(dirBody, f.toDir).y = 0;
    vNormalize(f.toDir);
    f.swinging = true;
    f.forced = true;
    f.air = false;
    f.own = false;
    f.t = 0;
    f.dur = Math.max(0.05, dur);
    f.height = height;
    f.toePoint = toePoint;
    if (targetBody.y <= 0.001) this.capStance(i);
    STEP_ARGS[0] = f.dur;
    this.capReachBuf(i, root, this.req);
  }

  // A foot of a jump (arguments as stepToBuf): it travels with the body and
  // lands at the body-space spot of the moment it comes down.
  // (join, back in STEP_ARGS[4..5]: s to get under there, m it trails behind on the way)
  airToBuf(i, root, targetBody, dirBody) {
    this.stepToBuf(i, root, targetBody, dirBody);
    const f = this.feet[i];
    f.air = true;
    f.join = STEP_ARGS[4];
    f.back = STEP_ARGS[5];
    f.toB.copy(targetBody);
  }
  // ... which is to be STEP_ARGS[0] seconds from now
  airFor(i) {
    const f = this.feet[i];
    const s = STEP_ARGS[0];
    const d = s / Math.max(0.02, 1 - f.t);
    if (s > 0.02) f.dur = d < 0.15 ? 0.15 : d > 1.2 ? 1.2 : d;
  }

  // Both feet leave the ground together and land on their rest spots,
  // `widen` metres further apart along the lateral axis (split step).
  hop(root, req, dur, height, widen, stagger = 0.02) {
    HOP_ARGS[0] = dur;
    HOP_ARGS[1] = height;
    HOP_ARGS[2] = widen;
    HOP_ARGS[3] = stagger;
    this.hopBuf(root, req);
  }
  // hop with dur, height, widen, stagger in HOP_ARGS[0..3]
  hopBuf(root, req) {
    this.hopping = true;
    const dur = HOP_ARGS[0];
    const height = HOP_ARGS[1];
    const widen = HOP_ARGS[2];
    const stagger = HOP_ARGS[3];
    for (let i = 0; i < 2; i++) {
      const s = (i === 0 ? 1 : -1) * widen * 0.5;
      const r = req.rest[i];
      _v.x = r.x + req.lat.x * s;
      _v.y = r.y + req.lat.y * s;
      _v.z = r.z + req.lat.z * s;
      STEP_ARGS[0] = dur + (i === 1 ? stagger : 0);
      STEP_ARGS[1] = height;
      STEP_ARGS[2] = 0.25;
      STEP_ARGS[3] = 0;
      this.stepToBuf(i, root, _v, req.restDir[i]);
      if (this.checkStep > 0.2 && this.speed > 0.8) {
        // split while still braking: both come down where the hips will be by
        // then, and a little ahead of them (they landed where the hop began,
        // half a metre behind a body that ran on)
        const f = this.feet[i];
        const v = this.speed;
        const m = v * f.dur - 0.5 * this.dec * f.dur * f.dur;
        const k = (((m < 0.5 * v * f.dur ? 0.5 * v * f.dur : m) + CHECK.split) * Math.min(1, this.checkStep * 1.6)) / v;
        f.to.x += root.velocity.x * k;
        f.to.z += root.velocity.z * k;
        this.capStance(i);
        STEP_ARGS[0] = f.dur;
        this.capReachBuf(i, root, req);
      }
    }
  }

  // A landing spot never further than maxStance from where the other foot
  // is (or will be, if it is stepping too): the feet step instead of doing
  // the splits.
  capStance(i) {
    const f = this.feet[i];
    const o = this.feet[1 - i];
    const ref = o.swinging ? o.to : o.plant;
    const dx = f.to.x - ref.x;
    const dz = f.to.z - ref.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const m = this.maxStance;
    if (d > m) {
      f.to.x = ref.x + (dx * m) / d;
      f.to.z = ref.z + (dz * m) / d;
    }
  }

  // ... and within a leg's reach of where the hip will be when it lands.
  capReach(i, root, req, remain) {
    STEP_ARGS[0] = remain;
    this.capReachBuf(i, root, req);
  }
  // capReach with remain in STEP_ARGS[0]
  capReachBuf(i, root, req) {
    if (!req) return;
    const f = this.feet[i];
    // (hipTo: 0 for a scripted step)
    const h = this.hipTo[i];
    const on = f.forced ? 0 : req.follow;
    _w.x = req.hip.x + on * h.x;
    _w.y = 0;
    _w.z = req.hip.z + on * h.z;
    root.bodyToWorld(_w, _w);
    const vel = root.velocity;
    let k = Math.min(STEP_ARGS[0], 0.35);
    // (a body that brakes does not get that far: the foot came down out of the
    // leg's reach, ahead, and was picked up again at once)
    if (this.checkStep > 0.2 && this.speed > 0.1) {
      const q = 1 - (0.5 * this.dec * k) / this.speed;
      k *= q < 0.5 ? 0.5 : q;
    }
    const most = MAX_REACH - CHECK.within * this.checkStep;
    _w.x += vel.x * k;
    _w.y += vel.y * k;
    _w.z += vel.z * k;
    const dx = f.to.x - _w.x;
    const dz = f.to.z - _w.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > most) {
      f.to.x = _w.x + (dx * most) / d;
      f.to.z = _w.z + (dz * most) / d;
    }
  }

  // One frame (the owner sets this.dt first). (Per frame no double crosses
  // a call here: helpers read this.speed / this.dt and STEP_ARGS, and
  // clamp / lerp / ramp / smooth01 are written out, see N in ik.js.)
  update(root, req) {
    const dt = this.dt;
    if (!this.ready) this.reset(root, req);
    this.req = req;
    const vel = root.velocity;
    N[0] = vel.x;
    N[1] = vel.z;
    hypot2N();
    const speed = N[3];
    this.speed = speed;
    if (dt > 0) {
      const dec = (this.prevSpeed - speed) / dt;
      const up = dec < 0 ? (dec < -15 ? 15 : -dec) : 0;
      this.speedUp += (up - this.speedUp) * (1 - Math.exp(-20 * dt));
      this.dec += ((dec > 0 ? (dec > 20 ? 20 : dec) : 0) - this.dec) * (1 - Math.exp(-40 * dt));
      // (a jump of the hips - a stroke begins - is no speed)
      let hx = (req.hip.x - this.hipP.x) / dt;
      let hz = (req.hip.z - this.hipP.z) / dt;
      hx = hx < -1.5 ? -1.5 : hx > 1.5 ? 1.5 : hx;
      hz = hz < -1.5 ? -1.5 : hz > 1.5 ? 1.5 : hz;
      this.hipV.x += (hx - this.hipV.x) * (1 - Math.exp(-20 * dt));
      this.hipV.z += (hz - this.hipV.z) * (1 - Math.exp(-20 * dt));
      this.brake += ((dec > 0 ? (dec > 20 ? 20 : dec) : 0) - this.brake) * (1 - Math.exp(-14 * dt));
    }
    this.prevSpeed = speed;
    this.hipP.copy(req.hip);
    const g = req.gait;
    this.maxStance = req.maxStance;
    const ck = this.check;
    this.holding = false;
    this.stopping = false;
    if (ck > 0.01) this.checkGait(root, req);
    let bob = 0;
    let stepping = false;
    // --- clay slide: where the body went this frame (the sliding feet go
    // with it); at the start the front foot reaches out to land sliding and
    // the back one is dragged from where it is (or lands, then drags); at
    // the end the feet come to rest where they are
    const rdx = root.pos.x - this.prevRoot.x;
    const rdz = root.pos.z - this.prevRoot.z;
    this.prevRoot.copy(root.pos);
    const sliding = this.slideOn;
    this.landed = 0;
    this.landedHop = false;
    this.slideStarted = false;
    if (sliding && !this.wasSliding) {
      this.slideStarted = true;
      this.slideEntry = speed;
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        f.slideHold = false;
        // how far ahead of the body along the slide it is
        const px = f.cur.x - root.pos.x;
        const pz = f.cur.z - root.pos.z;
        const at = speed > 0.05 ? (px * vel.x + pz * vel.z) / speed : 0;
        // (the front foot early in a step: it goes on as the step into the slide)
        const early = f.swinging && i === this.slideLead && f.t < 0.5 && !f.air && !f.forced;
        if (f.swinging && !early) {
          // (a step under way lands where it was going, on its own clock,
          // and is dragged into the slide from there)
          f.forced = false;
          f.own = true;
        } else if (f.sliding && !early) {
          // still coming to rest from the last slide: slides on
        } else if (i === this.slideLead && (at > SLIDE_FOOT.start + 0.5 * SLIDE_FOOT.dragIn * speed || (f.ground < 0.08 && at > 0.1 && this.feet[1 - i].swinging))) {
          // already well ahead (or just down, the only one): slides from where it is
          f.sliding = true;
          f.slideK = 0;
        } else if (i === this.slideLead) {
          // a quick low step (no heel kick), given long enough that the foot
          // need not outrun a swinging foot's speed cap to reach its spot
          // (the body takes ~1.3x its speed of the cap, the stance widening
          // about as much again: it lands moving with the body)
          const d0 = Math.sqrt(Math.max(0, px * px + pz * pz - at * at)) + Math.max(0, SLIDE_FOOT.lead - at);
          const dur = (2.4 * d0) / Math.max(1, 2.5 + 0.7 * speed);
          STEP_ARGS[0] = dur < SLIDE_FOOT.step ? SLIDE_FOOT.step : dur > 0.34 ? 0.34 : dur;
          this.liftBuf(f, req);
          if (early) {
            f.fromDir.copy(f.curDir);
            f.v0.copy(f.vel);
          }
          f.height = SLIDE_FOOT.height;
          f.kick = 0;
          f.own = true;
          f.slideStep = true;
          f.slideV = speed;
        } else f.slideHold = true; // (the push into the slide: it stands until the body is past it)
      }
    } else if (!sliding && this.wasSliding) {
      for (let i = 0; i < 2; i++) this.feet[i].slideStep = this.feet[i].slideHold = false;
    }
    this.wasSliding = sliding;
    // --- walking / running: a distance-driven gait phase keeps the two feet
    // exactly half a cycle apart; slow adjustments use the step triggers.
    const forced = this.feet[0].forced || this.feet[1].forced;
    const usePhase = !sliding && !this.stopping && !this.feet[0].sliding && !this.feet[1].sliding && speed > (this.lead >= 0 ? PUSH.phase : this.phaseOn ? 0.55 : 0.75) && req.auto >= 0.5 && !forced;
    if (usePhase && !this.phaseOn) this.syncPhase(root, req);
    this.phaseOn = usePhase;
    const aiming = this.aim >= 0;
    this.quick = aiming ? AIM.lift : 1;
    if (usePhase) {
      let cycle = g.stride / speed;
      const least = 0.3 + (CHECK.cycle - 0.3) * this.checkStep;
      cycle = cycle < least ? least : cycle > 1.3 ? 1.3 : cycle;
      if (aiming) {
        // quick steps close to the court, timed to have a foot under the
        // hips `aim` seconds from now (a take-off)
        const n = this.aim / (cycle < AIM.cycle ? cycle : AIM.cycle);
        const tu = AIM.ahead / speed - AIM.push; // s on the court by then
        let a = (tu < 0.01 ? 0.01 : tu > 0.09 ? 0.09 : tu) / AIM.cycle - this.phase;
        a += 0.5 * Math.round((n - a) * 2);
        if (a < 0.02) a += a < -0.1 ? 0.5 : 0;
        cycle = a > 0.01 ? this.aim / a : 0.5;
        cycle = cycle < 0.22 ? 0.22 : cycle > 0.5 ? 0.5 : cycle;
      }
      else if (this.plantIn > 0.01) {
        // the outside foot comes down with the hit: longer or shorter steps
        // until then
        let sh = req.shuffle * 1.4;
        sh = sh < 0 ? 0 : sh > 1 ? 1 : sh;
        let a = 2 - this.phase - (this.checkOut === this.leadFoot ? 0 : 0.5 - 0.2 * sh);
        a -= Math.floor(a);
        const n = this.plantIn / cycle;
        a += n - a > 0.5 ? Math.round(n - a) : 0;
        const c = a > 0.02 ? this.plantIn / a : cycle;
        const m = CHECK.beat;
        cycle = c < cycle * (1 - m) ? cycle * (1 - m) : c > cycle * (1 + m) ? cycle * (1 + m) : c;
      }
      let pace = dt / cycle;
      if (aiming || this.checkStep > 0.3 || speed < LATE.speed) this.late = -1;
      else if (this.lateFoot(root, req)) pace *= LATE.pace;
      this.phase = (this.phase + pace) % 1;
      this.updateLead(root, req);
      const duty = aiming ? Math.min(AIM.duty, AIM.stance / (speed * cycle)) : g.duty;
      const swingDur = (1 - duty) * cycle;
      // offsetOf(i, req), written out
      let sh = req.shuffle * 1.4;
      sh = sh < 0 ? 0 : sh > 1 ? 1 : sh;
      const delta = 0.5 + (0.3 - 0.5) * sh;
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        if (f.own) continue;
        const ph = (this.phase + (i === this.leadFoot ? 0 : delta)) % 1;
        if (ph >= duty) {
          const s = (ph - duty) / (1 - duty);
          if (!f.swinging) {
            if (i === this.late) continue;
            if (f.ground < (f.caught ? CATCH : CONTACT) && (f.caught || this.reachErr[i] < 0.02)) continue;
            STEP_ARGS[0] = swingDur;
            this.liftBuf(f, req);
            // lifted late in its window: finish the step on its own clock
            // rather than starting it part-way through (a pop)
            f.s0 = s;
            if (s > 0.2) {
              f.own = true;
              f.dur = Math.max(0.18, (1 - s) * swingDur);
              continue;
            }
          }
          // follow the beat, but never faster than twice the step's own pace
          // (a change of cycle or of the shuffle offset would make it jump)
          const want = f.s0 < 0.999 ? (s - f.s0) / (1 - f.s0) : 1;
          f.dur = swingDur < f.dur * 0.94 ? f.dur * 0.94 : swingDur; // (hurried, not thrown)
          // (nor does it hang in the air while the beat waits)
          const lo = f.t + ((aiming ? 1 : STEP_MIN) * dt) / Math.max(0.05, f.dur);
          const hi = f.t + (2 * dt) / Math.max(0.05, f.dur);
          f.t = want < lo ? lo : want > hi ? hi : want;
        } else if (f.swinging && !f.own) f.own = true; // the beat came early: land on its own clock
      }
    }
    // (running sideways into a hit the hips are square to the net: there the
    // back foot goes over in front of the other, or it stays behind the body)
    {
      root.dirWorldToBody(vel, _v2);
      const side = _v2.x * req.lat.x + _v2.z * req.lat.z;
      let q = ((side < 0 ? -side : side) - CROSS[0]) / (CROSS[1] - CROSS[0]);
      q = q < 0 ? 0 : q > 1 ? 1 : q;
      this.over += (q * q * (3 - 2 * q) * req.follow - this.over) * (1 - Math.exp(-25 * dt));
      if (this.slideOn) this.over = 0; // (a slide keeps its stance)
    }
    // --- swinging feet
    let slideLanded = 0;
    if (!this.hipKnown) {
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        const m = Math.max(0, 1 - f.t) * f.dur;
        this.hipTo[i].copy(this.hipV).multiplyScalar(m);
      }
    }
    const known = this.hipKnown;
    this.hipKnown = false;
    // (hips on their way out to a ball are faster than the body is)
    const hs = this.slideOn ? 0 : req.follow * Math.sqrt(this.hipV.x * this.hipV.x + this.hipV.z * this.hipV.z);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (!f.swinging) continue;
      stepping = true;
      if (known && f.forced && !f.air && req.follow > 0.1 && speed > 1) {
        // a body already on its way (out of the split step, the stroke's own
        // step in): the foot comes down where it goes, not where it stood
        f.forced = false;
        f.own = true;
      }
      if (this.checkStep > 0.3 && !f.forced && !f.slideStep && f.t < 0.9) {
        // checking a run: the foot is given the time to get there (hurried,
        // it came down behind the hips)
        const dx = f.to.x - f.cur.x;
        const dz = f.to.z - f.cur.z;
        const need = Math.sqrt(dx * dx + dz * dz) / (2 + 1.7 * speed) / (1 - f.t);
        if (f.dur < need) {
          f.own = true;
          f.dur = need > 0.36 ? 0.36 : need;
        }
      }
      if (!usePhase || f.forced || f.own) {
        // a step on its own clock that the gait wants down soon lands briskly
        let k = f.own && usePhase ? Math.max(1, 0.08 / Math.max(0.02, (1 - f.t) * f.dur)) : 1;
        if (aiming && f.own) k = Math.max(k, ((1 - f.t) * f.dur) / AIM.land);
        // (stopped with both feet in the air: the first comes down now)
        const q = this.feet[1 - i];
        if (speed < 0.8 && q.swinging && !f.air && !q.air && !f.forced && f.t > q.t) k = Math.max(k, ((1 - f.t) * f.dur) / 0.06);
        // (a stride's last step is no longer in a hurry: stopped, it was still
        // a stride long in the air, the feet together all the while)
        else if (speed < 0.4 && !this.slideOn && !f.forced && f.dur > 0.22 && !f.air) k = Math.max(k, f.dur / 0.22);
        f.t += (dt / f.dur) * Math.min(k, 1.5);
      }
      const o = this.feet[1 - i];
      if (!f.forced) {
        // where the foot should land now; the landing spot follows it at a
        // bounded speed (so the drawn foot never jumps when it changes)
        const remain = Math.max(0, 1 - f.t) * f.dur;
        _toPrev.copy(f.to);
        const follow = f.slideStep ? 0 : req.follow;
        _w.x = req.rest[i].x + follow * (req.hip.x + this.hipTo[i].x);
        _w.y = 0;
        _w.z = req.rest[i].z + follow * (req.hip.z + this.hipTo[i].z);
        root.bodyToWorld(_w, f.to);
        // f.to.addScaledVector(vel, remain + lead / speed).setY(0)
        // (a slide step lands on its spot moving with the body: no lead)
        // (hardly moving, no lead: swaying at 0.1 m/s while waiting a foot went
        // out 30 cm past its spot and came back)
        let gl = (speed - 0.12) / 0.4;
        gl = gl < 0 ? 0 : gl > 1 ? 1 : gl;
        const ls = f.slideStep ? 0 : remain + (gl > 0 ? (g.lead * gl) / speed : 0);
        // (a body picking up speed is further on by then)
        const la = f.slideStep || this.speedUp <= 0 ? 0 : (0.5 * remain * (remain + 2 * (ls - remain)) * this.speedUp) / Math.max(0.5, speed);
        f.to.x += vel.x * (ls + la);
        f.to.z += vel.z * (ls + la);
        if (f.slideStep && speed > 0.05) {
          // (already further out than its spot, it comes down there: brought
          // back to it, it met the clay standing while the body went on)
          let o = ((f.cur.x + vel.x * dt - f.to.x) * vel.x + (f.cur.z + vel.z * dt - f.to.z) * vel.z) / speed;
          o = o < 0 ? 0 : o > 0.25 ? 0.25 : o;
          f.to.x += (vel.x * o) / speed;
          f.to.z += (vel.z * o) / speed;
        }
        if (ck > 0.01 && !f.slideStep && speed > 0.05) {
          // checking the run: ahead of the hips, the braking counted in
          const w = req.hip;
          const out = i === this.checkOut;
          const lat = this.checkLat;
          let al = this.holding || (this.stopping && this.left < CHECK.lead && lat > 0.5) ? -CHECK.trail : CHECK.lead + (CHECK.under - CHECK.lead) * lat;
          al = out ? CHECK.lead : g.lead + (al - g.lead) * this.checkStep;
          // (the last step into a hit on the run is the longest; the brain
          // may be picking up speed until then)
          const hit = this.plantIn;
          if (out && hit >= 0 && remain - hit < 0.08) al += (CHECK.lunge - al) * lat;
          else if (!out && hit >= 0 && remain - hit < 0.1 && remain - hit > -0.1) al += (0 - al) * lat; // (under the hips, the outside one goes on ahead)
          let r = remain - (0.5 * this.dec * remain * remain) / speed;
          r = r < 0 ? 0 : r;
          if (hit > 0 && !this.slideOn) {
            const q = remain < hit ? remain : hit;
            r += (this.speedUp * q * (remain - 0.5 * q)) / speed;
          }
          _w.x = w.x + (i === 0 ? 1 : -1) * CHECK.side * (1 - lat) + this.hipTo[i].x;
          _w.y = 0;
          _w.z = w.z + this.hipTo[i].z;
          root.bodyToWorld(_w, _d);
          const k = r + al / speed;
          f.to.x += (_d.x + vel.x * k - f.to.x) * ck;
          f.to.z += (_d.z + vel.z * k - f.to.z) * ck;
        }
        f.to.y = 0;
        root.dirBodyToWorld(req.restDir[i], f.toDir).y = 0;
        vNormalize(f.toDir);
        this.antiCross(i, root, req);
        this.capStance(i);
        STEP_ARGS[0] = remain;
        this.capReachBuf(i, root, req);
        if (f.t > 0) {
          // (and holds still as the foot comes down on it: chased to the last
          // frame, the foot met the court at 10 m/s)
          const hold = aiming ? AIM.hold : TO_HOLD;
          // (early in the step the drawn foot has hardly set out for it: free
          // to go where the stride wants it, or a runner's every step landed
          // short, at the hips or behind them)
          const near = f.t < 0.5 ? f.t * f.t * 4 : 1;
          const lim = ((2.5 + (aiming ? 3 : 1.5) * (speed + hs)) * dt * (f.slideStep || remain > hold ? 1 : remain / hold)) / (near < 0.02 ? 0.02 : near);
          _dTo.subVectors(f.to, _toPrev);
          const m = Math.sqrt(_dTo.x * _dTo.x + _dTo.y * _dTo.y + _dTo.z * _dTo.z);
          if (m > lim) {
            const k = lim / m;
            f.to.x = _toPrev.x + _dTo.x * k;
            f.to.y = _toPrev.y + _dTo.y * k;
            f.to.z = _toPrev.z + _dTo.z * k;
          }
        }
      }
      const s = f.t < 0 ? 0 : f.t > 1 ? 1 : f.t;
      // (over its spot a moment before it is down: it skimmed the court for the
      // last 10-20 cm)
      const sx = f.air || f.slideStep || s >= OVER ? (s >= OVER && !f.air && !f.slideStep ? 1 : s) : s / OVER;
      let e = 0.5 - 0.5 * Math.cos(Math.PI * sx);
      if (f.kick > 0) {
        // a running step: an even speed between its ends (the cosine's middle
        // outran the safety limit below, and the foot landed at full speed)
        const A = STEP_RAMP;
        const q = sx < A ? (sx * sx) / (2 * A * (1 - A)) : sx > 1 - A ? 1 - ((1 - sx) * (1 - sx)) / (2 * A * (1 - A)) : (sx - A / 2) / (1 - A);
        e += (q - e) * f.kick;
      }
      _curPrev.copy(f.cur);
      if (f.air) {
        // from where it pushed off to under the body and along with it, a
        // little ahead; over the last AIR_STOP of the jump it comes to rest
        // over the court
        let q = (s * f.dur) / f.join;
        q = q > 1 ? 1 : q;
        e = q * q * (3 - 2 * q);
        const q2 = (s - 1 + AIR_STOP) / AIR_STOP;
        if (q2 <= 0) {
          root.bodyToWorld(f.toB, f.to);
          f.to.x += vel.x * AIR_LEAD * e;
          f.to.z += vel.z * AIR_LEAD * e;
          f.toV.copy(vel);
        }
        const k = q2 > 0 ? f.dur * AIR_STOP * (q2 - 0.5 * q2 * q2) : 0;
        f.cur.x = f.from.x + (f.to.x + f.toV.x * k - f.from.x) * e;
        f.cur.z = f.from.z + (f.to.z + f.toV.z * k - f.from.z) * e;
        f.cur.y = 0;
        if (f.back > 0) {
          const b = Math.sin(Math.PI * s);
          _v.x = 0;
          _v.y = 0;
          _v.z = -f.back * b * b;
          root.dirBodyToWorld(_v, _v);
          f.cur.x += _v.x;
          f.cur.z += _v.z;
        }
      } else {
        N[0] = e;
        vLerpVectors(f.cur, f.from, f.to);
      }
      // (s (1 - s)^2: the speed it had, gone by the end)
      let cv = f.dur * s * (1 - s) * (1 - s);
      if (f.air) {
        const q = 1 - (s * f.dur) / f.join;
        cv = q > 0 ? s * f.dur * q * q : 0;
      }
      f.cur.x += f.v0.x * cv;
      f.cur.z += f.v0.z * cv;
      STEP_ARGS[0] = e;
      this.passAroundBuf(f, o);
      // safety: a swinging foot moves at most ~2x the body speed + 2.5 m/s
      // (a slide step: the speed it lifted at, the body braking under it)
      {
        const lim = (2.5 + 2 * (f.slideStep && f.slideV > speed ? f.slideV : speed + hs)) * dt;
        const dx = f.cur.x - _curPrev.x;
        const dz = f.cur.z - _curPrev.z;
        const m = Math.sqrt(dx * dx + dz * dz);
        if (m > lim) {
          f.cur.x = _curPrev.x + (dx * lim) / m;
          f.cur.z = _curPrev.z + (dz * lim) / m;
          // (a slide step held back takes longer: it still lands moving with the body)
          if (f.slideStep && f.dur < 0.4) f.dur += dt * 0.5;
        }
      }
      // running: the heel kicks up early in the swing, then the knee drives through
      const sk = f.forced ? s : Math.pow(s, 1 + (KICK_EARLY - 1) * f.kick);
      f.cur.y = f.from.y + (f.to.y - f.from.y) * e + f.height * Math.pow(Math.sin(Math.PI * sk), sk < 0.5 ? STEP_SOFT + (KICK_SOFT - STEP_SOFT) * f.kick : LAND_SOFT + LAND_RUN * f.kick) + f.v0.y * cv;
      if (f.cur.y < 0) f.cur.y = 0;
      if (s > 0.5 && !f.slideStep && (!f.air || s > 1 - AIR_STOP)) {
        // (and not down before it is nearly there: a running foot chases its
        // spot to the end)
        const k = f.air ? 0.5 * f.dur * AIR_STOP : 0;
        const dx = f.to.x + f.toV.x * k - f.cur.x;
        const dz = f.to.z + f.toV.z * k - f.cur.z;
        let m = 0.35 * (Math.sqrt(dx * dx + dz * dz) - 0.02);
        m = (m > 0.05 ? 0.05 : m) * (s > 0.9 ? (1 - s) * 10 : s < 0.6 ? (s - 0.5) * 10 : 1) + f.to.y;
        if (f.cur.y < m) f.cur.y = m;
      }
      if (dt > 0) {
        const id = 1 / dt;
        f.vel.x = (f.cur.x - _curPrev.x) * id;
        f.vel.y = (f.cur.y - _curPrev.y) * id;
        f.vel.z = (f.cur.z - _curPrev.z) * id;
      }
      // the foot turns by the angle (between opposite directions, mixing the
      // vectors turned it round within a frame), the way it set off
      {
        const A = f.fromDir;
        const T = f.toDir;
        let a = Math.atan2(A.z * T.x - A.x * T.z, A.x * T.x + A.z * T.z);
        // (the body may turn on during the step: never from one way round to
        // the other, that turned the foot 70 deg in a frame)
        if (a - f.turn > Math.PI) a -= 2 * Math.PI;
        else if (f.turn - a > Math.PI) a += 2 * Math.PI;
        f.turn = a;
        a *= e;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        f.curDir.x = A.x * c + A.z * sn;
        f.curDir.y = 0;
        f.curDir.z = A.z * c - A.x * sn;
        if (f.curDir.x * f.curDir.x + f.curDir.z * f.curDir.z < 1e-6) f.curDir.copy(T);
        vNormalize(f.curDir);
      }
      // lerp(fromPitch, 0, smooth01(s * 1.6))
      let u = s * 1.6;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      f.pitch = f.fromPitch + (0 - f.fromPitch) * (u * u * (3 - 2 * u)) + (0.18 + f.toePoint) * Math.sin(Math.PI * s);
      if (f.air) f.pitch += AIR_LAND * u * u * (3 - 2 * u) * s;
      if (!f.forced && !f.slideStep) {
        // how much of a heel landing this step gets, now
        let fw = speed > 0.05 ? (f.toDir.x * vel.x + f.toDir.z * vel.z) / speed : 0;
        fw = (fw - 0.6) / 0.3;
        fw = fw < 0 ? 0 : fw > 1 ? 1 : fw;
        u = (speed - 0.35) / 0.7;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        let jog = (speed - 1.9) / 0.8;
        jog = jog < 0 ? 0 : jog > 1 ? 1 : jog;
        let br = this.brake / HEEL.decel;
        br = br < 0 ? 0 : br > 1 ? 1 : br;
        const h = (HEEL.walk * req.walk * (1 - 0.7 * jog) + HEEL.brake * br * (1 - req.walk)) * fw * u * (1 - req.shuffle);
        f.heel += (h - f.heel) * (1 - Math.exp(-20 * dt));
        // the toes come up through the second half of the swing
        u = (s - 0.4) / 0.5;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        u = u * u * (3 - 2 * u);
        f.pitch = f.pitch * (1 - u * (f.heel > 0.1 ? 1 : f.heel * 10)) - f.heel * u;
      }
      bob = Math.max(bob, Math.sin(Math.PI * s));
      if (f.t >= 1) {
        f.caught = f.air;
        f.swinging = false;
        f.forced = false;
        f.air = false;
        f.own = false;
        // (planted where it is drawn: the speed cap may have held it short)
        f.to.x = f.cur.x;
        f.to.z = f.cur.z;
        f.plant.copy(f.to);
        f.plant.y = Math.max(0, f.to.y);
        f.dir.copy(f.toDir);
        f.cur.copy(f.plant);
        f.curDir.copy(f.dir);
        f.ground = 0;
        this.landed |= 1 << i;
        if (sliding) {
          // lands sliding (the front foot into the clay: a puff); a slide
          // step lands already going with the body (and does not move again
          // this frame), a step that was under way is dragged in from rest
          f.slideHold = i !== this.slideLead;
          f.sliding = !f.slideHold;
          f.slideK = f.slideStep ? 1 : 0;
          if (f.slideStep) slideLanded |= 1 << i;
          if (i === this.slideLead && speed > SLIDE_FOOT.puffV) {
            this.puff = true;
            this.puffAt.copy(f.plant);
          }
        }
        f.slideStep = false;
      }
    }
    if (this.hopping && this.landed && !this.feet[0].swinging && !this.feet[1].swinging) {
      this.hopping = false;
      this.landedHop = true;
    }
    // --- planted feet: heel lift and step triggers (a planted foot never
    // slides: one left too far behind steps, whatever else is going on)
    let want = -1;
    let wantScore = 0;
    let urgent = false;
    let quick = false;
    root.bodyToWorld(req.hip, this.hipW);
    root.dirBodyToWorld(req.lat, _latW);
    // push-off amounts for this speed (ramp(speed, 1.5, 5), ramp(speed, 0.4, 1.5))
    let u = (speed - 1.5) / (5 - 1.5);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const pushAmp = 0.4 + (0.9 - 0.4) * (u * u * (3 - 2 * u));
    u = (speed - 0.4) / (1.5 - 0.4);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const pushRamp = u * u * (3 - 2 * u);
    const kp = 1 - Math.exp(-14 * dt);
    let slid = false;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (f.swinging) continue;
      f.ground += dt;
      if (f.slideHold) {
        // the back foot of a slide: once the body is about a stance past it
        // (it slips as it is dragged off) it goes along
        const x = f.plant.x - root.pos.x;
        const z = f.plant.z - root.pos.z;
        const past = speed > 0.05 ? -(x * vel.x + z * vel.z) / speed : 0;
        if (past > SLIDE_FOOT.trail - 0.5 * SLIDE_FOOT.dragIn * speed || (past > -0.1 && (x * x + z * z > 0.3 || this.reachErr[i] > 0.01))) {
          f.slideHold = false;
          f.sliding = true;
          f.slideK = 0;
        }
      }
      if (f.sliding) {
        // sliding with the body, easing toward its spot in the slide stance
        // (at most SLIDE_FOOT.drift m/s relative to the body), the toes
        // turning toward the stance's and the heel to its lift; dragged in
        // from rest, and brought to rest once the slide is over (a foot that
        // landed this frame already moved with the body)
        slid = true;
        if (sliding) f.slideK = Math.min(1, f.slideK + dt / SLIDE_FOOT.dragIn);
        else f.slideK = Math.max(0, f.slideK - dt / SLIDE_FOOT.settle);
        const sk = (slideLanded >> i) & 1 ? 0 : f.slideK * f.slideK * (3 - 2 * f.slideK);
        f.plant.x += rdx * sk;
        f.plant.z += rdz * sk;
        root.bodyToWorld(req.rest[i], _w);
        let ex = _w.x - f.plant.x;
        let ez = _w.z - f.plant.z;
        // (one further out than its spot stays there: the wider the better, as
        // long as the leg reaches)
        if (speed > 0.05 && this.reachErr[i] < 0.005) {
          const o = ((i === this.slideLead ? -1 : 1) * (ex * vel.x + ez * vel.z)) / speed;
          if (o > 0) {
            const q = ((i === this.slideLead ? 1 : -1) * (o < SLIDE_FOOT.slack ? o : SLIDE_FOOT.slack)) / speed;
            ex += vel.x * q;
            ez += vel.z * q;
          }
        }
        const e = Math.sqrt(ex * ex + ez * ez);
        // (faster while the leg cannot reach it: the drawn foot stays down)
        const re = this.reachErr[i] / 0.02;
        const lim = SLIDE_FOOT.drift * dt * sk * (1 + (re > 2 ? 2 : re));
        // (closing in exponentially: no jolt as it arrives)
        const step = e * (1 - Math.exp(-6 * dt));
        const k = e > 1e-9 ? (step < lim ? step : lim) / e : 0;
        ex *= k;
        ez *= k;
        f.plant.x += ex;
        f.plant.z += ez;
        if (!sliding && f.slideK <= 0) f.sliding = false;
        root.dirBodyToWorld(req.restDir[i], _v2);
        N[0] = 1 - Math.exp(-6 * dt);
        vNormalize(vLerp(f.dir, _v2));
        f.dir.y = 0;
        f.pitch = f.pitch + (req.restPitch[i] - f.pitch) * kp;
        f.cur.copy(f.plant);
        f.cur.y += f.lift;
        f.curDir.copy(f.dir);
        continue;
      }
      // crossed: on the other foot's side of the hips (the body turned on
      // planted feet) - step it back to its own side
      const o = this.feet[1 - i];
      const oref = o.swinging ? o.to : o.plant;
      const crossed = this.over < 0.3 && (i === 0 ? 1 : -1) * ((f.plant.x - oref.x) * _latW.x + (f.plant.z - oref.z) * _latW.z) < 0.02;
      // out of reach (or about to be): the hip is moving away from the foot
      const hx = f.plant.x - this.hipW.x;
      const hz = f.plant.z - this.hipW.z;
      const hd = Math.sqrt(hx * hx + hz * hz);
      const away = hd > 1e-6 ? -(hx * vel.x + hz * vel.z) / hd : 0;
      // (a foot down ahead of a running body: the hips are coming; lifted again
      // it was put down as far ahead again, a hop and another on one leg)
      const coming = speed > 2.5 && away < -0.7 * speed && this.reachErr[i] < 0.12 && hd < 0.8;
      const outOfReach = !coming && ((hd > REACH_STEP && away > 0.1) || hd > MAX_REACH || (this.reachErr[i] > 0.02 && !(this.checkStep > 0.3 && this.reachErr[i] < 0.05 && hx * vel.x + hz * vel.z > 0))); // (a braking foot, ahead: the hips are coming)
      root.bodyToWorld(req.rest[i], _w);
      _d.subVectors(f.plant, _w).y = 0;
      let along = 0;
      if (speed > 0.05) along = (_d.x * vel.x + _d.z * vel.z) / speed;
      // push-off: heel peels up as the foot falls behind a moving body
      let push = 0;
      if (speed > 0.4) {
        let v = (-along - 0.05) / Math.max(0.15, g.behind);
        v = v < 0 ? 0 : v > 1 ? 1 : v;
        push = v * v * (3 - 2 * v) * pushAmp * pushRamp * (aiming ? AIM.toe : 1);
      }
      const pt = Math.max(req.restPitch[i], push);
      // (down off the heel first: rolling onto the sole)
      if (f.pitch < 0) f.pitch *= Math.exp(-HEEL.roll * dt);
      if (f.pitch > -0.02) f.pitch = f.pitch + (pt - f.pitch) * kp;
      f.cur.copy(f.plant);
      f.cur.y += f.lift;
      f.curDir.copy(f.dir);
      const dl = Math.sqrt(_d.x * _d.x + _d.y * _d.y + _d.z * _d.z);
      if (f.slideHold) continue;
      if (f.caught && f.ground < CATCH) continue; // (taking the weight of a landing)
      // (a foot well ahead of a running body is coming under it: not astray)
      const ahead = speed > 1 && hx * vel.x + hz * vel.z > 0;
      // (nor may the body run on past its braking leg: a quick step out again)
      const past = this.checkStep > 0.3 && speed > 2.8 && !ahead && (i === this.checkOut || this.checkLat < 0.5);
      const emergency = (dl > 0.5 && !ahead) || outOfReach || past || (crossed && f.ground > 0.08);
      if (usePhase && !emergency) continue;
      if (this.stopping && !outOfReach) {
        // (all but stopped with the feet together: one goes out)
        const gap = (f.plant.x - oref.x) * _latW.x + (f.plant.z - oref.z) * _latW.z;
        if (!(speed < 0.8 && f.ground > (i !== this.checkOut || this.checkLat < 0.5 ? 0.08 : 0.15) && gap < 0.3 && gap > -0.3)) continue;
      }
      if (this.lead >= 0 && i !== this.lead && !emergency && !this.feet[this.lead].swinging) continue; // (the outside leg pushes)
      if (req.auto < 0.5 && !emergency) {
        // locked: only a step when the body has left the foot well behind
        if (dl < 0.3) continue;
      }
      const behind = speed > 0.25 && along < -(g.behind + 0.02);
      const perpX = _d.x - (speed > 0.05 ? (along * vel.x) / speed : 0);
      const perpZ = _d.z - (speed > 0.05 ? (along * vel.z) / speed : 0);
      N[0] = perpX;
      N[1] = perpZ;
      hypot2N();
      const lateral = N[3];
      const far = speed > 0.25 ? lateral > req.tol + 0.05 || -along > g.behind + 0.25 || along > g.behind + 0.25 : dl > req.tol;
      root.dirBodyToWorld(req.restDir[i], _v2);
      const cy = _v2.x * f.dir.x + _v2.z * f.dir.z;
      const yawErr = Math.acos(cy < -1 ? -1 : cy > 1 ? 1 : cy);
      const turn = yawErr > req.yawTol;
      // (come to a stand with the feet together: one goes out at once)
      let tight = false;
      if (speed < 0.8 && req.auto > 0.5 && !this.slideOn) {
        const gap = (i === 0 ? 1 : -1) * ((f.plant.x - oref.x) * _latW.x + (f.plant.z - oref.z) * _latW.z);
        const rest = Math.abs((req.rest[0].x - req.rest[1].x) * req.lat.x + (req.rest[0].z - req.rest[1].z) * req.lat.z);
        tight = gap < 0.22 && rest > 0.45;
      }
      if (!(behind || far || turn || emergency || tight || (req.auto < 0.5 && dl >= 0.3))) continue;
      const score = (behind ? 1 : 0) + (emergency ? 2 : 0) + dl + yawErr * 0.3;
      if (score > wantScore) {
        wantScore = score;
        want = i;
        urgent = emergency || (req.auto < 0.5 && dl >= 0.3);
        quick = tight;
      }
    }
    if (want >= 0) {
      const f = this.feet[want];
      const o = this.feet[1 - want];
      // walking needs a moment of double support; running has a flight phase
      u = (speed - 1.6) / (3.2 - 1.6); // ramp(speed, 1.6, 3.2)
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const runK = u * u * (3 - 2 * u);
      // (a foot out of reach goes as soon as the other is well on its way:
      // a short flight, and the other foot is hurried down; one the leg
      // already cannot reach goes now: both feet off the court for a moment
      // rather than one dragged)
      const fly = o.swinging && (urgent ? o.t > (aiming ? 0.75 : this.hipW.y < 0.68 ? 0.1 : 0.3) || this.reachErr[want] > 0.04 : speed > 2 && o.t > 0.8 + (0.5 - 0.8) * runK);
      if (urgent && o.swinging && !fly) o.dur = Math.max(0.16, o.dur * 0.92);
      if ((!o.swinging && o.ground > 0.05 + (0 - 0.05) * runK) || fly) {
        const sw = g.swing;
        STEP_ARGS[0] = aiming || quick ? 0.17 : speed > 0.25 ? (sw < 0.16 ? 0.16 : sw > 0.3 ? 0.3 : sw) : 0.22;
        this.liftBuf(f, req);
        f.own = usePhase; // outside the gait's beat: its own clock
      }
    }
    this.aim = -1; // (set again every frame it holds)
    if (slid) this.slideFrames++;
    this.bobPhase = bob;
    this.stepping = stepping;
    // --- body-space output for the solver
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const o = this.out[i];
      root.worldToBody(f.cur, o.ball);
      root.dirWorldToBody(f.curDir, o.dir);
      o.dir.y = 0;
      vNormalize(o.dir);
      if (f.pitch < 0) {
        // on the heel: the ball of the foot up, over where it comes down (so
        // the heel gives a centimetre as it rolls, and the planted spot holds)
        o.ball.y -= SOLE * Math.sin(f.pitch);
      }
      o.pitch = f.pitch;
      supportInto(f, this.support, i);
      if (this.push && !f.swinging) this.support[i] = 0;
    }
    this.push = false;
  }

  // Checking a run (CHECK): the gait's numbers, and whether the last stance
  // is there.
  checkGait(root, req) {
    const k = this.checkStep;
    const speed = this.speed;
    const g = req.gait;
    const v = speed < 1.2 ? 1.2 : speed;
    const ts = CHECK.window / v;
    let cyc = ts + CHECK.swing;
    cyc = cyc < CHECK.cycle ? CHECK.cycle : cyc;
    g.stride += (cyc * v - g.stride) * k;
    g.duty += (ts / cyc - g.duty) * k;
    g.swing += (CHECK.swing - g.swing) * k;
    g.behind += (0.1 - g.behind) * k;
    g.lead += (CHECK.lead - g.lead) * k;
    req.stepHeight += (CHECK.height - req.stepHeight) * k;
    this.stopping = false;
    if (k < 0.28 || this.dec < 1.5 || speed < 0.05 || req.auto < 0.5 || this.slideOn || this.aim >= 0) return;
    // the last steps, off the gait's beat: what is left of the stop
    // (the hips', on their way back over the feet from a lunge)
    const dec = this.dec < 4 ? 4 : this.dec;
    root.dirBodyToWorld(this.hipV, _d);
    const hv = (_d.x * root.velocity.x + _d.z * root.velocity.z) / speed;
    let left = (speed * (0.5 * speed + hv)) / dec;
    left = left < 0 ? 0 : left;
    this.left = left;
    if (left > CHECK.last) return;
    if (this.feet[0].forced || this.feet[1].forced || this.feet[0].sliding || this.feet[1].sliding) return;
    this.stopping = true;
    root.bodyToWorld(req.hip, _w);
    const vel = root.velocity;
    // (sideways the outside foot brakes; going forward either does)
    const any = this.checkLat < 0.5;
    let rear = any ? 0 : this.checkOut;
    let far = 9;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (f.swinging) continue;
      const al = ((f.plant.x - _w.x) * vel.x + (f.plant.z - _w.z) * vel.z) / speed;
      if ((any || i === this.checkOut) && al > left + CHECK.spare) this.holding = true;
      if (any && al < far) {
        far = al;
        rear = i;
      }
    }
    if (this.holding) return;
    // (the braking foot already on its way: down with it)
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (f.swinging && !f.forced && (any || i === this.checkOut) && f.dur > CHECK.quick) {
        f.own = true;
        f.dur -= (f.dur - CHECK.quick) * (1 - Math.exp(-20 * this.dt));
      }
    }
    const f = this.feet[rear];
    const o = this.feet[1 - rear];
    if (!f.swinging && f.ground > 0.03 && (!o.swinging || o.t > (speed > 1.3 ? 0.4 : 0.8))) { // (a hop out, still at some speed)
      STEP_ARGS[0] = CHECK.quick;
      this.liftBuf(f, req);
      f.own = true;
    } else if (o.swinging && !f.swinging && o.dur > CHECK.quick) {
      // the other one down first, briskly
      o.dur -= (o.dur - CHECK.quick) * (1 - Math.exp(-20 * this.dt));
    }
  }

  // A running foot that came down late for the beat (out of a side step, on its
  // own clock) still carries him over it before it leaves: the beat waits. It
  // was lifted again at once, a hop on the spot, the next one short as well
  // (eighth audit: tiny steps at 5.4 m/s). True while one does (this.late).
  lateFoot(root, req) {
    const was = this.late;
    this.late = -1;
    const g = req.gait;
    const v = this.speed;
    const vel = root.velocity;
    let sh = req.shuffle * 1.4;
    sh = sh < 0 ? 0 : sh > 1 ? 1 : sh;
    root.bodyToWorld(req.hip, _w);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (f.swinging || f.caught || this.reachErr[i] > 0.01) continue;
      const ph = (this.phase + (i === this.leadFoot ? 0 : 0.5 - 0.2 * sh)) % 1;
      if (ph < g.duty - 0.04) continue;
      const past = ((_w.x - f.plant.x) * vel.x + (_w.z - f.plant.z) * vel.z) / v;
      if (past < LATE.behind * g.behind) {
        this.late = i;
        return true;
      }
      // (and goes on from there: this foot leaves now)
      if (was === i) this.phase = (this.phase + 1 + g.duty - ph) % 1;
    }
    return false;
  }

  // A step starts (duration in STEP_ARGS[0], this.speed the body speed)
  liftBuf(f, req) {
    const speed = this.speed;
    f.swinging = true;
    f.forced = false;
    f.air = false;
    f.own = false;
    f.s0 = 0;
    f.t = 0;
    f.dur = STEP_ARGS[0];
    f.height = (speed > 0.25 ? req.stepHeight : 0.045) * this.quick;
    let u = (speed - 2) / (4 - 2); // ramp(speed, 2, 4)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    f.kick = u * u * (3 - 2 * u) * (1 - req.shuffle) * (1 - this.check);
    f.toePoint = 0;
    f.heel = 0;
    f.from.copy(f.cur);
    f.fromDir.copy(f.dir);
    f.turn = 0;
    f.fromPitch = f.pitch;
    f.v0.set(0, 0, 0);
    f.pass = 0;
    f.to.copy(f.plant);
    f.toDir.copy(f.dir);
  }

  // A swing foot whose straight path would brush the other foot bends round
  // it (the legs never pass through each other). (Swing progress e in
  // STEP_ARGS[0].)
  // (The bend comes and goes at PASS_RATE m/s: the path turning with the body
  // put the foot on the other's other side from one frame to the next.)
  passAroundBuf(f, o) {
    const e = STEP_ARGS[0];
    const ax = f.from.x;
    const az = f.from.z;
    const bx = f.to.x - ax;
    const bz = f.to.z - az;
    const L2 = bx * bx + bz * bz;
    if (L2 < 1e-4) return;
    const L = Math.sqrt(L2);
    const ox = o.cur.x - ax;
    const oz = o.cur.z - az;
    const u = (ox * bx + oz * bz) / L2;
    let k = 0;
    if (u > 0.02 && u < 0.98) {
      // signed distance of the other foot from the path (left of travel +)
      const side = (bx * oz - bz * ox) / L;
      const gap = PASS_GAP - Math.abs(side);
      if (gap > 0) {
        // most where the foot passes it, nothing at lift-off and landing
        const bump = e < u ? Math.sin((0.5 * Math.PI * e) / u) : Math.sin((0.5 * Math.PI * (1 - e)) / (1 - u));
        k = (side >= 0 ? -1 : 1) * gap * bump;
      }
    }
    const m = PASS_RATE * this.dt;
    const d = k - f.pass;
    k = f.pass + (d > m ? m : d < -m ? -m : d);
    // (straight again by the time it lands)
    const end = 4 * PASS_GAP * (1 - e);
    k = k > end ? end : k < -end ? -end : k;
    f.pass = k;
    // perpendicular to the path, away from the other foot
    f.cur.x += (-bz / L) * k;
    f.cur.z += (bx / L) * k;
  }

  // Entering the phase-driven gait: continue from whatever the feet are doing.
  syncPhase(root, req) {
    const speed = this.speed;
    const g = req.gait;
    let k = -1;
    for (let i = 0; i < 2; i++) if (this.feet[i].swinging && !this.feet[i].forced) k = i;
    this.updateLead(root, req);
    if (k >= 0) {
      const t = this.feet[k].t;
      const ph = g.duty + (t < 0 ? 0 : t > 1 ? 1 : t) * (1 - g.duty);
      this.offsetInto(k, req);
      this.phase = (ph - STEP_ARGS[0] + 2) % 1;
      return;
    }
    // a push-off to the side: the foot on that side leads
    if (this.lead >= 0) {
      this.offsetInto(this.lead, req);
      this.phase = (g.duty - STEP_ARGS[0] + 2) % 1;
      return;
    }
    // the foot furthest behind the motion lifts first
    let worst = Infinity;
    k = 0;
    const vel = root.velocity;
    for (let i = 0; i < 2; i++) {
      root.bodyToWorld(req.rest[i], _w);
      const along = ((this.feet[i].plant.x - _w.x) * vel.x + (this.feet[i].plant.z - _w.z) * vel.z) / Math.max(speed, 1e-6);
      if (along < worst) {
        worst = along;
        k = i;
      }
    }
    this.offsetInto(k, req);
    this.phase = (g.duty - STEP_ARGS[0] + 2) % 1;
  }

  // Side shuffle is a gallop: the foot on the side of travel leads and the
  // other closes ~0.3 cycle later; walking and running alternate at 0.5.
  // (The offset of foot i into STEP_ARGS[0].)
  offsetInto(i, req) {
    let sh = req.shuffle * 1.4;
    sh = sh < 0 ? 0 : sh > 1 ? 1 : sh;
    const delta = 0.5 + (0.3 - 0.5) * sh;
    STEP_ARGS[0] = i === this.leadFoot ? 0 : delta;
  }

  updateLead(root, req) {
    const speed = this.speed;
    root.dirWorldToBody(root.velocity, _v2);
    const side = _v2.x * req.lat.x + _v2.z * req.lat.z;
    const lead = side >= 0 ? 0 : 1;
    if (lead !== this.leadFoot && Math.abs(side) > 0.3 * speed) {
      // keep the feet where they are in their cycles when the lead changes
      this.offsetInto(0, req);
      let a = STEP_ARGS[0];
      this.offsetInto(1, req);
      const old = a - STEP_ARGS[0];
      this.leadFoot = lead;
      this.offsetInto(0, req);
      a = STEP_ARGS[0];
      this.offsetInto(1, req);
      const now = a - STEP_ARGS[0];
      if (Math.abs(old - now) > 1e-6) {
        this.offsetInto(0, req);
        this.phase = (this.phase + (this.leadFoot === 0 ? 0 : -STEP_ARGS[0]) + 2) % 1;
      }
    }
  }

  // Steps must not cross: keep the hitting-side foot on its side of the hip
  // frame's lateral axis (the hips turn toward the run, so running and
  // crossover steps still land one in front of the other).
  antiCross(i, root, req) {
    const f = this.feet[i];
    const o = this.feet[1 - i];
    root.worldToBody(f.to, _v);
    root.worldToBody(o.swinging ? o.to : o.plant, _v2);
    const side = i === 0 ? 1 : -1;
    const gap = (_v.x - _v2.x) * req.lat.x + (_v.z - _v2.z) * req.lat.z;
    let sh = req.shuffle * 1.5;
    sh = sh < 0 ? 0 : sh > 1 ? 1 : sh;
    const minGap = 0.13 + (0.22 - 0.13) * sh;
    if (side * gap < minGap) {
      const k = (side * minGap - gap) * (1 - this.over);
      _v.x += req.lat.x * k;
      _v.y += req.lat.y * k;
      _v.z += req.lat.z * k;
      root.bodyToWorld(_v, f.to);
      f.to.y = 0;
    }
  }

  // How far each foot is from its rest spot (body space metres)
  restError(root, req, i) {
    root.bodyToWorld(req.rest[i], _w);
    N[0] = this.feet[i].plant.x - _w.x;
    N[1] = this.feet[i].plant.z - _w.z;
    hypot2N();
    return N[3];
  }
}

// --- pre-serve ball bounce -------------------------------------------------------
// The off hand pushes the ball down in front of the front foot, it bounces
// and comes back up into the hand: real ball physics from wherever the hand
// lets go (pushed down at DRIB_V0, coefficient of restitution DRIB_COR,
// caught on the way up at about waist height). While the ball is out of the
// hand, PlayerBody.tossHand() returns where it is, so the game draws it
// bouncing; over the last 0.1 s of its flight it settles into the hand as
// the hand really is. Three bounces after settling, then ball and racket
// together; a serve that starts mid-bounce lets the ball finish its flight.
const DRIB_HOLD = 1.0; // ball held at the hip (m)
const DRIB_PUSH = 0.08; // the hand pushes down this far before letting go
const DRIB_V0 = -3.5;
const DRIB_COR = 0.78;
const DRIB_R = 0.0335;
const DRIB_CATCH = 0.86;
const DRIB_RELEASE = 0.15; // s into the cycle the ball leaves the hand
const DRIB_FLIGHT0 = 0.5; // s, nominal (the hand's timing)
const DRIB_CYCLE = 0.92;
const DRIB_START = 0.45; // s settled before the first bounce
const DRIB_COUNT = 3; // bounces when the brain does not say (pose.bounces: 1-5, round 6)

class Dribble {
  constructor() {
    this.clock = 0;
    this.mix = 0; // dribble stance weight
    this.hand = 0; // off hand height offset
    this.free = false; // ball out of the hand
    this.flight = 0; // s since release
    this.y0 = DRIB_HOLD - DRIB_PUSH; // release height
    this.tb = 0.2; // release -> bounce (s)
    this.v1 = 4; // speed up after the bounce
    this.tf = DRIB_FLIGHT0; // release -> catch (s)
    this.y = DRIB_HOLD; // ball height while free
    this.x = 0; // body-space x, z of the ball (taken at release)
    this.z = 0;
    this.lookW = 0; // head follows the ball
    this.toHand = 0; // 0..1 the free ball blending into the hand
    this.dt = 0; // frame time, set by the owner before update()
    this.count = DRIB_COUNT; // bounces this serve (set by the owner)
    seedDoubles(this); // (round 9: the first serve's bounce widened them, src/core/shape.js)
  }

  // handBall: where the hand holds the ball now (body space)
  release(handBall) {
    this.free = true;
    this.flight = 0;
    this.x = handBall.x;
    this.z = handBall.z;
    const y0 = Math.max(0.3, handBall.y);
    this.y0 = y0;
    const vi = Math.sqrt(DRIB_V0 * DRIB_V0 + 2 * 9.81 * (y0 - DRIB_R));
    this.tb = (vi + DRIB_V0) / 9.81;
    this.v1 = DRIB_COR * vi;
    const disc = this.v1 * this.v1 - 2 * 9.81 * (DRIB_CATCH - DRIB_R);
    this.tf = this.tb + (disc > 0 ? (this.v1 - Math.sqrt(disc)) / 9.81 : this.v1 / 9.81);
  }

  // (the owner sets this.dt first; ramp / smooth01 / lerp / clamp / approach
  // written out: no double crosses a call, see N in ik.js)
  update(on, handBall) {
    const dt = this.dt;
    if (on) this.clock += dt;
    else if (!this.free) this.clock = 0;
    const c = this.clock;
    const done = DRIB_START + this.count * DRIB_CYCLE;
    let target = 0;
    if (on) {
      // c < done ? ramp(c, 0, 0.3) : 1 - ramp(c, done, done + 0.45)
      let r = c < done ? (c - 0) / (0.3 - 0) : (c - done) / (done + 0.45 - done);
      r = r < 0 ? 0 : r > 1 ? 1 : r;
      r = r * r * (3 - 2 * r);
      target = c < done ? r : 1 - r;
    }
    this.mix += (target - this.mix) * (1 - Math.exp(-(on ? 12 : 6) * dt));
    // which cycle, and how far into it
    let u = -1;
    if (on && c >= DRIB_START && c < done) u = (c - DRIB_START) % DRIB_CYCLE;
    if (u >= DRIB_RELEASE && u < DRIB_RELEASE + DRIB_FLIGHT0 && !this.free && u - DRIB_RELEASE < dt * 1.5 && this.mix > 0.8) this.release(handBall);
    else if (this.free) this.flight += dt;
    this.toHand = 0;
    if (this.free) {
      const f = this.flight;
      // ramp(f, tf - 0.1, tf)
      const a = this.tf - 0.1;
      let r = (f - a) / (this.tf - a);
      r = r < 0 ? 0 : r > 1 ? 1 : r;
      this.toHand = r * r * (3 - 2 * r);
      if (f >= this.tf) this.free = false;
      else if (f < this.tb) this.y = this.y0 + DRIB_V0 * f - 4.905 * f * f;
      else {
        const s = f - this.tb;
        this.y = DRIB_R + this.v1 * s - 4.905 * s * s;
      }
    }
    // the hand: push down, go to meet the ball, cushion it, back up
    let h = 0;
    if (u >= 0) {
      if (u < DRIB_RELEASE) {
        let r = u / DRIB_RELEASE;
        r = r < 0 ? 0 : r > 1 ? 1 : r;
        h = -DRIB_PUSH * (r * r * (3 - 2 * r));
      } else if (u < DRIB_RELEASE + DRIB_FLIGHT0) {
        let r = (u - DRIB_RELEASE) / DRIB_FLIGHT0;
        r = r < 0 ? 0 : r > 1 ? 1 : r;
        const a = -DRIB_PUSH;
        const b = DRIB_CATCH - DRIB_HOLD;
        h = a + (b - a) * (r * r * (3 - 2 * r));
      } else {
        let v = (u - DRIB_RELEASE - DRIB_FLIGHT0) / 0.24;
        v = v < 0 ? 0 : v > 1 ? 1 : v;
        h = (DRIB_CATCH - DRIB_HOLD) * (1 - v * v * (3 - 2 * v)) - 0.03 * Math.sin(Math.PI * v);
      }
    }
    this.hand += (h - this.hand) * (u >= 0 ? 1 : 1 - Math.exp(-10 * dt));
    const lw = on && c > DRIB_START - 0.25 && c < done + 0.1 ? 1 : 0;
    this.lookW += (lw - this.lookW) * (1 - Math.exp(-5 * dt));
  }
}

// --- base layer ---------------------------------------------------------------
const MODES = ['idle', 'athletic', 'walk', 'serveReady', 'celebrate', 'dejected'];
const ACTION_MODE = {
  idle: 'idle',
  ready: 'athletic',
  move: 'athletic',
  stroke: 'athletic',
  serve: 'serveReady',
  walk: 'walk',
  celebrate: 'celebrate',
  dejected: 'dejected',
};

const _vb = new THREE.Vector3();
const _tmpReq = new FootRequest();
const TURN_EASE = 0.35; // s
// Standing easy (blind audit, round 4: they waited for every serve in a deep
// crouch, up to 10 s): the look still (below pace, m/s) for `after` s, then
// up over `over` s; back down at wake 1/s, most of it before the ball is hit
// (the toss rises for 0.9 s). width: m between the feet.
const EASY = Object.freeze({ pace: 0.8, after: 0.5, over: 0.8, wake: 6, width: 0.4 });
const ARM_TURN = 300; // 1/s2: how sharply the arms' swing turns round
const OFF_FREE_RATE = 4; // 1/s: the free hand off the throat, or back on it, on the move
const HABIT = Object.freeze([0, 0, 1.9, 1.15, 1.35]); // s: none, a spin (its own clock), strings, shirt, brow
const REACT_SEQ = [0, 1, 2, 0, 2, 1, 1, 0, 2];
// Breathing (round 6), on top of every base pose: the chest lifts and the
// shoulders rise with each breath; rate (Hz) and depth grow with the
// brain's pose.exertion (0..1, a long rally, a lot of running). At rest
// ~14 breaths a minute, barely visible; spent ~40, the trunk heaving
// (more so bent over, hands on the knees).
const HEAD_SHAKE = 17 * DEG;
// (polish pass 3: the foot rose 15 cm in the first frame of a running step)
const KICK_EARLY = 0.78; // a running step is highest at sk = 0.5, s = 0.5^(1 / this)
// (second audit: at 0.85 every step, and the split step's hop above all, left
// the ground and met it at full speed: the knee jerked at both ends)
const STEP_SOFT = 1.35; // the height over a step is a half sine to this power ...
const KICK_SOFT = 1.3; // ... a running one
const LAND_SOFT = 1.6; // ... and both coming down
const LAND_RUN = 1.4; // (a runner's foot, off the heel kick, comes down early: held up, the knee came to the belly)
const OVER = 0.94; // share of a step at which the foot is over its landing spot
const STEP_MIN = 0.45; // a foot in the air goes on at no less than this share of its step's pace
const TO_HOLD = 0.15; // s before it lands a foot's landing spot is settled
export const AIR_JOIN = 0.2; // s after its push a jump's foot is back under the body
const AIR_STOP = 0.2;
const AIR_LAND = 0.35; // rad: ... and it lands on the toes
const AIR_LEAD = 0.03; // s of the body's travel a jump's foot lands ahead
const CONTACT = 0.045; // s: a foot that lands stays down this long (unless the leg cannot reach it)
const CATCH = 0.1; // ... one that caught a jump, this long
const AIM = Object.freeze({ duty: 0.55, stance: 0.6, cycle: 0.32, ahead: 0.4, push: 0.05, land: 0.1, lift: 0.35, toe: 0.3, hold: 0.06 }); // the steps into a take-off
const LATE = Object.freeze({ speed: 2.6, behind: 0.6, pace: 0.6 }); // Stepper.lateFoot: above m/s; until the foot is this share of its way behind the hips; the beat's pace meanwhile
const STEP_RAMP = 0.24; // share of a running step that speeds up, and slows down
export const SPLIT = Object.freeze({ takeoff: 0.035, flight: 0.165, lift: 0.045, feet: 0.125 });
export const BREATH = { rate: [0.24, 0.68], chest: [0.6 * DEG, 3.2 * DEG], lift: [0.003, 0.014], spine: 2.2 * DEG, follow: 1.5, knees: 0.75 }; // (knees: at least this out of breath with the hands on the knees)
const SHUFFLE_SWAY = Object.freeze({ width: 0.42, range: 0.16, rate: 14 }); // m between the feet at mid-step, m either way for the full sway, 1/s

// The push-off from standing (third audit: the first step of a recovery was a
// tilt over two straight legs): the hips sink over the outside leg, which
// drives them away, and the foot on the side it is off to leads.
export const PUSH = Object.freeze({ from: 0.45, acc: [3, 7], load: 0.09, hold: 0.18, end: 0.42, dip: 0.085, shift: 0.05, phase: 0.3 }); // below m/s, picking up speed at m/s^2 (none, full); s; m; m/s the steps begin at

export class BaseLayer {
  constructor() {
    this.pushT = -1; // s since a push-off began, -1 none
    this.pushK = 0; // 0..1 how hard
    this.pushX = 0; // -1..1 to the side (body space)
    this.pushW = 0; // 0..1 the hips' sink for it
    this.weights = { idle: 1.5, athletic: 0.5, walk: 0.5, serveReady: 0.5, celebrate: 0.5, dejected: 0.5 }; // (double fields)
    this.modeW = new Float64Array([1, 0, 0, 0, 0, 0]); // per MODES entry
    for (let i = 0; i < 6; i++) this.weights[MODES[i]] = this.modeW[i];
    this.turns = new Float64Array(6 * 9); // per mode: the two racket carries last blended, and when (turnRacket)
    this.turnN = 1;
    this.turn = new Float64Array(9); // turnEase
    this.turn[8] = 9;
    this.modeA = new Float64Array(this.modeW); // on its way (update: two easings in a row)
    this.params = new PoseParams();
    this.modeParams = new PoseParams();
    this.req = new FootRequest();
    this.hipYaw = 0;
    this.hipYawV = 0; // rad/s
    this.leanPitch = 0;
    this.leanBend = 0;
    this.check = 0; // 0..1 checking a run (CHECK)
    this.checkStep = 0; // 0..1 ... already braking
    this.checkV = 0; // the speed it is checked from
    this.strokeT = 9; // s from a stroke's hit, its footwork the gait's (set by the owner; 9: none, -9: a jump, no check)
    this.travel = new THREE.Vector3(0, 0, 1); // body space: the way it last went
    this.prevVel = new THREE.Vector3();
    this.acc = new THREE.Vector3();
    this.run = 0;
    this.shuffle = 0;
    this.walkGait = 0;
    this.crouch = 0;
    this.lastSplit = null;
    this.pendingHop = false;
    this.hopRequested = 0;
    this.splitWiden = 0;
    this.wideDip = 0; // m the hips are down for it
    this.splitLift = 0;
    this.actionTime = 0;
    this.action = 'idle';
    // idle life between points (see updateIdle)
    this.strokeOn = false; // set by the owner each frame
    this.closing = false; // (likewise: a ball just hit, no jump)
    this.ballInHand = false;
    this.bounces = 3; // the serve routine's bounces (set by the owner from pose.bounces)
    this.slideW = 0; // clay slide: weight of its low, braced posture (set by the owner each frame) ...
    this.slideOn = false; // ... and whether the feet are sliding now
    this.still = 0; // s standing still (no split step, no stroke)
    this.idleW = 0;
    this.twirlT = -1; // racket twirl in progress (s), -1 none
    this.headShake = 0; // rad the head is turned by a rueful shake
    this.nextHabit = 0.9; // s of settled standing before the next habit
    this.habit = 0; // HABIT in progress (0 none)
    this.habitW = 0; // its weight, eased
    this.habitV = 0;
    this.habitN = 0; // how many so far
    this.drib = new Dribble();
    this.handBall = new THREE.Vector3(0, DRIB_HOLD, 0.4); // the off hand's ball point last frame (set by the owner)
    this.ctx = {
      idle: 0, // 0..1 how much of the idle life plays
      sway: 0, // -1..1 weight shift (+ onto the hitting-side leg)
      bounce: 0, // 0..1 bounce on the toes
      twirl: 0, // rad racket turned about its shaft in a loose grip
      roll: 0, // rad ... rolled to and fro in the fingers (wag)
      twirlLoose: 0, // 0..1 off hand off the throat for the twirl
      offFree: 0, // 0..1 off hand off the throat to pump on the run
      leg: 1, // -1..1 the leg stood on between points (+ the hitting side's)
      brow: 0, // 0..1 wiping the brow
      strings: 0, // 0..1 looking over the strings (poses.habits)
      tug: 0, // 0..1 plucking at the shirt
      habitT: 0, // s into either
      big: 0, // a point won that mattered (poses.roarPose)
      dribMix: 0, // 0..1 pre-serve: racket at the hip, ball bounced in front
      dribHand: 0, // m off hand height offset (the bounce)
      time: 0,
      armSwing: 0,
      shoulders: 1, // 0..1 the shoulders go round with the arms (not out of a stroke's finish)
      runBlend: 0,
      shuffleBlend: 0,
      shuffleSway: 0, // -1..1 the shoulders' and racket's ride over the side steps
      easy: 0, // 0..1 waiting for the point, nothing to watch yet (EASY)
      style: new Float64Array([0.5, 0.5, 0.5]), // 0..1 this player's own ways (PlayerBody)
      breath: 0, // -1..1 through each breath (BaseLayer.breathe)
      speed: 0,
      hipYaw: 0,
      bob: 0,
      leanPitch: 0,
      leanBend: 0,
      crouch: 0,
      actionTime: 0,
      celebrateVar: 0, // which point-won reaction (poses.celebratePose)
      dejectedVar: 0, // which point-lost reaction (poses.dejectedPose)
      celebrateTime: 0, // s since it started
      dejectedTime: 0,
    };
    this.reactN = 0;
    // (doubles stored every frame live in a typed array: a field that holds
    // both 0 and fractions is stored boxed, see N in ik.js)
    this.life = new Float64Array(9); // [0] off hand clenched 0..1 (a won reaction that clenches it), [1] breathing phase (rad), [2] its smoothed load, [3..7] the waggle (poses.waggle), [8] pace of the arms' swing (1/s)
    this.idleClock = 0;
    this.swayP = 0; // the weight shift's phase
    this.lookP = new Float64Array(3); // where the player looked, the frame before
    this.watch = 0; // s since anything there moved (EASY)
    this.dt = 0; // frame time and clock, set by the owner before update()
    this.time = 0;
    this.speed = 0; // body speed this frame
    // (round 9) every number field a double from the start: the first racket
    // twirl (twirlT, ctx.twirl) widened them mid-session and threw away the
    // body's optimised code (src/core/shape.js)
    seedDoubles(this);
    seedDoubles(this.ctx);
  }

  // Writes this.params (pose) and this.req (feet) for the frame. The owner
  // sets this.dt and this.time first. (Per frame no double crosses a call:
  // the helpers read this.dt / this.speed, the blends take their weight in
  // N, and ramp / smooth01 / lerp / clamp / approach are written out, see N
  // in ik.js. sm(u) below is u clamped to [0, 1], then u * u * (3 - 2 * u).)
  update(pose, root, stepper) {
    const dt = this.dt;
    const time = this.time;
    const action = ACTION_MODE[pose.action] ? pose.action : 'idle';
    if (action !== this.action) {
      this.action = action;
      this.actionTime = 0;
      // a different reaction each point won / lost (a fixed, uneven
      // sequence: the body stays deterministic)
      // (the brain's pick when it made one: pose.reaction, src/ai REACT)
      const rv = pose.reaction;
      if (action === 'celebrate') {
        const v = rv ? CELEBRATE_VAR[rv] : undefined;
        this.ctx.celebrateVar = v !== undefined ? v : REACT_SEQ[this.reactN % REACT_SEQ.length];
        this.reactN++;
        this.ctx.celebrateTime = 0;
        // the big one: a break or set point (pose.big, 0..1), or out of a
        // long, hard rally; a calm player's fist is only ever for those
        const big = typeof pose.big === 'number' && pose.big > 0.5;
        const calm = pose.personality === 'calm';
        const vv = this.ctx.celebrateVar | 0;
        this.ctx.big = (big && (vv < CELEBRATE_FIST || vv === CELEBRATE_VAR.crowd)) || (vv < 2 && (pose.exertion > 0.19 || calm)) ? (calm ? 0.55 : 1) : 0;
      } else if (action === 'dejected') {
        const v = rv ? DEJECTED_VAR[rv] : undefined;
        this.ctx.dejectedVar = v !== undefined ? v : REACT_SEQ[(this.reactN + 2) % REACT_SEQ.length];
        this.reactN++;
        this.ctx.dejectedTime = 0;
      }
    } else this.actionTime += dt;
    // (each reaction keeps its own clock while it fades out: on actionTime,
    // which restarts with the next action, it jumped back to its start)
    this.ctx.celebrateTime += dt;
    this.ctx.dejectedTime += dt;
    const mode = ACTION_MODE[action];
    // (two easings one after the other: as long as one at 5 /s, but it starts
    // softly - a hand held high left a celebration at 8 m/s at once)
    const kw = 1 - Math.exp(-8.5 * dt);
    // (a typed array: keyed stores of doubles into an object box them)
    const MW = this.modeW;
    const MA = this.modeA;
    for (let mi = 0; mi < MODES.length; mi++) {
      MA[mi] += ((MODES[mi] === mode ? 1 : 0) - MA[mi]) * kw;
      MW[mi] += (MA[mi] - MW[mi]) * kw;
    }
    const W = this.weights;
    W.idle = MW[0];
    W.athletic = MW[1];
    W.walk = MW[2];
    W.serveReady = MW[3];
    W.celebrate = MW[4];
    W.dejected = MW[5];
    {
      // (he walks off with the fist still closed: it opens over a second)
      const fist = this.ctx.celebrateVar < CELEBRATE_FIST || this.ctx.big > 0 ? MW[4] : 0;
      const still = action === 'walk' ? this.life[0] - 1.1 * dt : 0;
      this.life[0] = still > fist ? still : fist;
    }

    // --- velocity in body space
    root.dirWorldToBody(root.velocity, _vb);
    _vb.y = 0;
    const speed = Math.sqrt(_vb.x * _vb.x + _vb.y * _vb.y + _vb.z * _vb.z);
    this.speed = speed;
    if (dt > 0) {
      _v.subVectors(_vb, this.prevVel);
      const k = 1 / dt;
      _v.x *= k;
      _v.y *= k;
      _v.z *= k;
      N[0] = (1 - Math.exp(-8 * dt));
      vLerp(this.acc, _v);
    }
    {
      // a push-off begins
      const was = Math.sqrt(this.prevVel.x * this.prevVel.x + this.prevVel.z * this.prevVel.z);
      let a = dt > 0 ? ((speed - was) / dt - PUSH.acc[0]) / (PUSH.acc[1] - PUSH.acc[0]) : 0;
      a = a < 0 ? 0 : a > 1 ? 1 : a;
      if ((this.pushT < 0 || (this.pushT > 0.25 && was < 0.2)) && a > 0 && was < PUSH.from && speed > 0.05) {
        this.pushT = 0;
        this.pushK = 0;
        this.pushX = _vb.x / speed;
      }
      if (this.pushT >= 0) {
        const t = this.pushT + dt;
        this.pushT = t > PUSH.end + 0.1 ? -1 : t;
        if (t < 0.12 && a > this.pushK) this.pushK = a;
        // (no push for a shuffle of the feet that stops at once)
        let x = t < PUSH.hold ? t / PUSH.load : (PUSH.end - t) / (PUSH.end - PUSH.hold);
        x = x < 0 ? 0 : x > 1 ? 1 : x;
        let q = 1 - this.weights.walk - 0.6 * this.weights.idle;
        q = q < 0 ? 0 : q;
        x = x * x * (3 - 2 * x) * this.pushK * q * (1 - this.slideW);
        if (t > PUSH.load && speed < 0.4) x = 0;
        this.pushW += (x - this.pushW) * (1 - Math.exp(-25 * dt));
      } else this.pushW *= Math.exp(-15 * dt);
      const side = this.pushX > 0.45 ? 0 : this.pushX < -0.45 ? 1 : -1;
      stepper.lead = this.pushT >= 0 && this.pushT < PUSH.hold && this.pushK > 0.2 && this.modeW[1] > 0.7 ? side : -1;
    }
    {
      // checking a run?
      const was = Math.sqrt(this.prevVel.x * this.prevVel.x + this.prevVel.z * this.prevVel.z);
      const dec = dt > 0 ? (was - speed) / dt : 0;
      const V = this.checkV - 4 * dt;
      this.checkV = speed > V ? speed : V;
      let k = (dec - CHECK.dec[0]) / (CHECK.dec[1] - CHECK.dec[0]);
      if (this.strokeT > -0.01 && this.strokeT < 0.1) k = 1;
      const kb = k < 0 || this.strokeT < -8 ? 0 : k > 1 ? 1 : k;
      if (this.strokeT > -CHECK.ahead && this.strokeT < 0.02) k = 1;
      k = k < 0 || this.strokeT < -8 ? 0 : k > 1 ? 1 : k;
      let v = (this.checkV - CHECK.from[0]) / (CHECK.from[1] - CHECK.from[0]);
      v = v < 0 ? 0 : v > 1 ? 1 : v;
      v = v * v * (3 - 2 * v) * (1 - this.slideW);
      k *= v;
      // (stopped: the stance is let go of slowly; off again: at once)
      const r = k > this.check ? 22 : dec < -2 ? 20 : 6;
      this.check += (k - this.check) * (1 - Math.exp(-r * dt));
      this.checkStep += (kb * v - this.checkStep) * (1 - Math.exp(-r * dt));
      stepper.checkStep = this.checkStep;
      if (speed > 0.4) {
        this.travel.x = _vb.x / speed;
        this.travel.z = _vb.z / speed;
      }
      const ax = this.travel.x < 0 ? -this.travel.x : this.travel.x;
      let l = (ax - 0.35) / 0.4;
      l = l < 0 ? 0 : l > 1 ? 1 : l;
      stepper.check = this.check;
      stepper.checkOut = this.travel.x >= 0 ? 0 : 1;
      stepper.checkLat = l;
      stepper.plantIn = this.strokeT > -CHECK.sync && this.strokeT < -CHECK.early ? -CHECK.early - this.strokeT : -1;
    }
    this.prevVel.copy(_vb);
    const heading = Math.atan2(_vb.x, _vb.z); // 0 forward, +PI/2 toward the hitting side
    const ah = Math.abs(heading);
    let u = (ah - 40 * DEG) / (65 * DEG - 40 * DEG); // 1 - ramp(ah, 40 deg, 65 deg)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const wF = 1 - u * u * (3 - 2 * u);
    u = (ah - 115 * DEG) / (140 * DEG - 115 * DEG); // ramp(ah, 115 deg, 140 deg)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const wB = u * u * (3 - 2 * u);
    const wL = Math.max(0, 1 - wF - wB);
    const walkW = this.weights.walk + this.weights.idle * 0.5 + this.weights.dejected;
    u = (speed - 0.5) / (1.6 - 0.5); // ramp(speed, 0.5, 1.6)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const runF = u * u * (3 - 2 * u);
    u = (speed - 2.1) / (3.0 - 2.1); // ramp(speed, 2.1, 3.0) * (1 - walkW) + ramp(speed, 0.6, 1.2) * walkW
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    let v = (speed - 0.6) / (1.2 - 0.6);
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    const runL = u * u * (3 - 2 * u) * (1 - walkW) + v * v * (3 - 2 * v) * walkW;
    u = (speed - 2.3) / (3.2 - 2.3); // ramp(speed, 2.3, 3.2)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const runB = u * u * (3 - 2 * u);
    const sideSign = Math.abs(_vb.x) > 0.05 ? Math.sign(_vb.x) : 1;
    const lateralHeading = heading < -100 * DEG ? -100 * DEG : heading > 100 * DEG ? 100 * DEG : heading;
    let yawT = wF * heading * runF + wL * lateralHeading * runL + wB * sideSign * 80 * DEG * runB;
    if (speed < 0.35) yawT *= speed / 0.35;
    // a slide is no run: the hips stay square, the stance braced
    const slideW = this.slideW;
    yawT *= (1 - slideW) * (1 - CHECK.square * this.check);
    if (this.weights.serveReady > 0.5) yawT *= 1 - this.weights.serveReady;
    // turn the hips quickly but not instantly
    let dy = yawT - this.hipYaw;
    if (dt > 0) {
      // (nor turning back from one frame to the next: the shoulders swung
      // round against the run at 2 m/s in a frame)
      let v = Math.sqrt(2 * HIP_TURN * (dy < 0 ? -dy : dy));
      v = v > 9 ? 9 : v;
      v = dy < 0 ? -v : v;
      if ((v < 0 ? -v : v) * dt > (dy < 0 ? -dy : dy)) v = dy / dt;
      dy = v - this.hipYawV;
      const m = HIP_TURN * dt;
      this.hipYawV += dy < -m ? -m : dy > m ? m : dy;
      this.hipYaw += this.hipYawV * dt;
    }
    const run = (wF * runF + wL * runL + wB * runB) * (1 - slideW);
    u = (speed - 0.15) / (0.5 - 0.15); // ramp(speed, 0.15, 0.5)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const shuffle = (wL * (1 - runL) + wB * (1 - runB) * 0.6) * (u * u * (3 - 2 * u)) * (1 - walkW) * (1 - slideW);
    this.run += (run - this.run) * (1 - Math.exp(-10 * dt));
    this.shuffle += (shuffle - this.shuffle) * (1 - Math.exp(-10 * dt));
    this.walkGait += (walkW - this.walkGait) * (1 - Math.exp(-6 * dt));

    // lean into acceleration (body space: +z forward, +x hitting side)
    // (round 8: RUN_LEAN more trunk pitch at a full run: from 24 m the run read upright)
    let lp = this.acc.z * 0.035;
    const ck = this.check;
    lp = (lp < -0.18 ? -0.18 : lp > 0.22 ? 0.22 : lp) + (0.025 * speed * this.run + RUN_LEAN * (speed < 4.5 ? speed / 4.5 : 1) * this.run) * (1 - ck);
    lp += (-CHECK.back * this.travel.z - lp) * ck * 0.8;
    let lb = this.acc.x * 0.03;
    lb = lb < -0.2 ? -0.2 : lb > 0.2 ? 0.2 : lb;
    lb += (-CHECK.back * this.travel.x - lb) * ck * 0.8;
    this.leanPitch += (lp - this.leanPitch) * (1 - Math.exp(-6 * dt));
    this.leanBend += (lb - this.leanBend) * (1 - Math.exp(-6 * dt));

    // --- split step: small hop, land wide and loaded
    let splitLift = 0;
    let splitDip = 0;
    const sp = typeof pose.splitStep === 'number' ? pose.splitStep : null;
    if (sp !== null && sp >= 0 && sp < 0.9) {
      const prev = this.lastSplit;
      if ((prev === null || prev > sp) && sp < 0.2) {
        // hop begins: take off after a short dip, feet land wide at ~0.2 s
        this.pendingHop = true;
      }
      // (polish pass 2: a clear hop - SPLIT: off the court SPLIT.flight s,
      // the hips up SPLIT.lift, the feet tucked up under them, landing as
      // the opponent strikes; it barely left the court before)
      if (this.pendingHop && sp >= SPLIT.takeoff) {
        this.pendingHop = false;
        this.splitWiden = 0.18;
        this.hopRequested = Math.max(0.08, SPLIT.takeoff + SPLIT.flight - sp);
      }
      const flight = (sp - SPLIT.takeoff) / SPLIT.flight;
      if (flight > 0 && flight < 1) splitLift = SPLIT.lift * Math.sin(Math.PI * flight);
      splitDip = 0.012 * Math.exp(-(((sp - 0.028) / 0.014) ** 2)) + 0.06 * Math.exp(-(((sp - 0.27) / 0.08) ** 2));
    }
    this.lastSplit = sp;
    this.updateEasy(pose);
    this.updateIdle(sp === null, root);
    this.splitWiden *= Math.exp(-(sp !== null && sp < 0.4 ? 0.5 : 5) * dt); // (wide for the landing only)
    this.splitLift = splitLift;

    // --- foot requests per mode
    this.blendRequests(root, stepper);
    // (sliding into the split step: the slide is the check step, no hop)
    if (this.hopRequested && this.slideOn) this.hopRequested = 0;
    if (this.hopRequested) {
      HOP_ARGS[0] = this.hopRequested;
      HOP_ARGS[1] = SPLIT.feet;
      HOP_ARGS[2] = 0.18;
      HOP_ARGS[3] = 0.02;
      stepper.hopBuf(root, this.req);
      this.hopRequested = 0;
    }

    // --- upper body: blend the mode poses
    const c = this.ctx;
    c.time = time;
    c.actionTime = this.actionTime;
    c.speed = speed;
    c.runBlend = this.run;
    // (the run comes on in a tenth of a second: the hand lets go, and comes
    // back, at its own pace. It went from the throat at 11 m/s)
    u = (this.run - RUN_ARMS.release[0]) / (RUN_ARMS.release[1] - RUN_ARMS.release[0]);
    u = (u < 0 ? 0 : u > 1 ? 1 : u) - c.offFree;
    {
      const most = (action === 'move' ? 2 : 1) * OFF_FREE_RATE * dt;
      // (and it eases in there: it stopped dead behind the body, a snap)
      const ease = u * (1 - Math.exp(-18 * dt));
      c.offFree += ease < -most ? -most : ease > most ? most : ease;
    }
    c.shuffleBlend = this.shuffle;
    c.hipYaw = this.hipYaw;
    c.leanPitch = this.leanPitch;
    c.leanBend = this.leanBend;
    // (no step in it: the hands follow it at once, the hips do not)
    this.wideDip += (this.splitWiden * 0.15 - this.wideDip) * (1 - Math.exp(-14 * dt));
    c.crouch = splitDip + this.wideDip + SLIDE_FOOT.drop * slideW;
    // arm swing from where the feet are: the off foot forward = hitting arm forward
    const f0 = stepper.out[0].ball;
    const f1 = stepper.out[1].ball;
    const fx = Math.sin(this.hipYaw);
    const fz = Math.cos(this.hipYaw);
    const stride = Math.max(0.3, this.req.gait.stride * 0.5);
    let as = ((f1.x - f0.x) * fx + (f1.z - f0.z) * fz) / stride;
    as = as < -1 ? -1 : as > 1 ? 1 : as;
    u = (speed - 0.2) / (1.0 - 0.2); // ramp(speed, 0.2, 1.0)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    // (an arm has a pendulum's pace: when a sharp turn puts the other foot in
    // front the swing did not come round, it jumped; and it swings round at
    // either end, it does not bounce back)
    as = 45 * (as * (u * u * (3 - 2 * u)) - c.armSwing);
    u = 2.5 + 3.5 * speed;
    as = (as < -u ? -u : as > u ? u : as) - this.life[8];
    u = ARM_TURN * dt;
    this.life[8] += as < -u ? -u : as > u ? u : as;
    c.armSwing += this.life[8] * dt;
    c.shoulders = this.life[7] * this.life[7] * this.life[7];
    // the side shuffle: which way the hips are over the feet, pushed off and
    // gathered in with every step, toward where it goes
    {
      let s = (Math.abs(f0.x - f1.x) - SHUFFLE_SWAY.width) / SHUFFLE_SWAY.range;
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      s *= this.shuffle * (_vb.x < 0 ? -1 : 1);
      c.shuffleSway += (s - c.shuffleSway) * (1 - Math.exp(-SHUFFLE_SWAY.rate * dt));
    }
    // walking rides up over the planted leg; running dips through each stance
    // (lerp(0.012, -0.03, run * (1 - walkGait)) * ramp(speed, 0.3, 1.2))
    u = (speed - 0.3) / (1.2 - 0.3);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const bobAmp = (0.012 + (-0.03 - 0.012) * (this.run * (1 - this.walkGait))) * (u * u * (3 - 2 * u));
    c.bob = bobAmp * stepper.bobPhase + splitLift;
    this.turnN++;
    let total = 0;
    for (let mi = 0; mi < MODES.length; mi++) {
      const m = MODES[mi];
      const w = this.modeW[mi];
      if (w < 0.002) continue;
      const target = total === 0 ? this.params : this.modeParams;
      this.poseFor(m, target, c);
      if (total > 0) {
        N[2] = w / (total + w);
        this.turnRacket(mi);
        this.params.blendN(this.modeParams);
      }
      total += w;
    }
    // a reaction held is still alive (polish pass 2 review): the weight goes
    // from leg to leg, and a lost point's head is shaken (HEAD_SHAKE; read by
    // the owner's look)
    {
      const we = this.modeW[4] + this.modeW[5];
      this.headShake = 0;
      if (we > 0.05) {
        const q = this.params;
        const s1 = Math.sin(time * 1.9);
        q.pelvis.x += 0.022 * s1 * we;
        q.pelvisBend -= 0.025 * s1 * we;
        q.spineBend += 0.035 * s1 * we;
        q.chestYaw += 0.03 * Math.sin(time * 1.3 + 1) * we;
        const dv = c.dejectedVar | 0;
        if (this.modeW[5] > 0.05 && dv !== 3 && dv !== 2) {
          const t = c.dejectedTime - 0.65;
          if (t > 0 && t < 1.5) this.headShake = HEAD_SHAKE * Math.sin(t * 9.4) * Math.sin((Math.PI * t) / 1.5) * this.modeW[5];
        }
      }
    }
    this.turnEase();
    if (c.strings > 0 || c.tug > 0 || c.brow > 0) habits(this.params, c);
    this.wag();
    if (c.twirl + c.roll !== 0) twirl(this.params, c);
    this.breathe(pose);
  }

  // Two carries half a turn apart (the serve's fading into the ready
  // position's): as they move, the shorter way between them changes sides and
  // threw both hands 10 cm in a frame. Here: did it, for mode mi's racket
  // (modeParams) and the blend so far (params)? turnEase spreads what it does.
  turnRacket(mi) {
    const M = this.turns;
    const a = this.params.racketQuat;
    const b = this.modeParams.racketQuat;
    const o = mi * 9;
    // both kept on their own side of the double cover
    const sa = a.x * M[o] + a.y * M[o + 1] + a.z * M[o + 2] + a.w * M[o + 3] < 0 ? -1 : 1;
    let sb = b.x * M[o + 4] + b.y * M[o + 5] + b.z * M[o + 6] + b.w * M[o + 7] < 0 ? -1 : 1;
    if ((a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w) * sa * sb < 0) {
      sb = -sb;
      if (M[o + 8] === this.turnN - 1) this.turn[8] = 0;
    }
    M[o] = a.x * sa;
    M[o + 1] = a.y * sa;
    M[o + 2] = a.z * sa;
    M[o + 3] = a.w * sa;
    M[o + 4] = b.x * sb;
    M[o + 5] = b.y * sb;
    M[o + 6] = b.z * sb;
    M[o + 7] = b.w * sb;
    M[o + 8] = this.turnN;
  }

  // the racket's turn after a change of sides, eased out over TURN_EASE (turn:
  // 0-3 the racket last frame, 4-7 the turn to ease out,
  // 8 s since)
  turnEase() {
    const T = this.turn;
    const q = this.params.racketQuat;
    let w = 0;
    if (T[8] < TURN_EASE) {
      if (T[8] === 0) {
        // last frame's times this one's inverse
        T[4] = -T[3] * q.x + T[0] * q.w - T[1] * q.z + T[2] * q.y;
        T[5] = -T[3] * q.y + T[1] * q.w - T[2] * q.x + T[0] * q.z;
        T[6] = -T[3] * q.z + T[2] * q.w - T[0] * q.y + T[1] * q.x;
        T[7] = T[3] * q.w + T[0] * q.x + T[1] * q.y + T[2] * q.z;
        if (T[7] < 0) for (let i = 4; i < 8; i++) T[i] = -T[i];
      }
      T[8] += this.dt; // (not an argument: a double across a call is boxed)
      const u = T[8] < TURN_EASE ? T[8] / TURN_EASE : 1;
      w = 1 - u * u * (3 - 2 * u);
      const s = Math.sqrt(T[4] * T[4] + T[5] * T[5] + T[6] * T[6]);
      if (s > 1e-4) {
        const h = Math.atan2(s, T[7]) * w;
        const k = Math.sin(h) / s;
        const x = T[4] * k;
        const y = T[5] * k;
        const z = T[6] * k;
        const c = Math.cos(h);
        const bx = q.x;
        const by = q.y;
        const bz = q.z;
        const bw = q.w;
        q.x = c * bx + x * bw + y * bz - z * by;
        q.y = c * by + y * bw + z * bx - x * bz;
        q.z = c * bz + z * bw + x * by - y * bx;
        q.w = c * bw - x * bx - y * by - z * bz;
      }
    }
    T[0] = q.x;
    T[1] = q.y;
    T[2] = q.z;
    T[3] = q.w;
  }

  // The hands' small life (poses.waggle): most in the ready position, less
  // with the ball held to the strings, on a walk and between points, none at
  // a run (the arms swing) or with the hands on the knees.
  wag() {
    const L = this.life;
    const M = this.modeW;
    const c = this.ctx;
    const rate = WAGGLE.rate * (0.85 + 0.3 * c.style[1]) * 2 * Math.PI * this.dt;
    L[3] += rate * (1 + 0.3 * Math.sin(L[4] * 0.7));
    if (L[3] > 2 * Math.PI) L[3] -= 2 * Math.PI;
    L[4] += 0.62 * rate;
    if (L[4] > 2000 * Math.PI) L[4] -= 2000 * Math.PI; // (a whole number of turns of every multiple in use)
    const busy = Math.max(c.strings, c.tug, c.brow);
    // (gone while a stroke is on, back once it is over)
    L[7] += ((this.strokeOn ? 0 : 1) - L[7]) * (1 - Math.exp(-(this.strokeOn ? 14 : 4) * this.dt));
    L[5] = L[7] * (1 - this.run) * (M[1] * (1 - 0.4 * this.shuffle) + 0.7 * M[0] + 0.7 * M[2] + 0.75 * M[3] + 0.4 * M[4] + (c.dejectedVar === 3 ? 0 : 0.4) * M[5]) * (1 - 0.7 * busy);
    // (a hand on the hip stays there, one with the ball to bounce has its own way)
    L[6] = (0.3 + 0.7 * M[3]) * (1 - c.dribMix);
    // the racket rolled to and fro in the fingers, in the ready position
    c.roll = L[7] * WAGGLE.roll * M[1] * (1 - this.run) * Math.sin(L[4] * 0.8);
    waggle(this.params, L, c);
  }

  // Breathing on the blended pose (BREATH). (this.dt: see update)
  breathe(pose) {
    const dt = this.dt;
    const ex = pose.exertion;
    const e = typeof ex === 'number' && ex > 0 ? (ex > 1 ? 1 : ex) : 0;
    // (the load eases: no step in the rate when a new point starts)
    const L = this.life;
    L[2] += (e - L[2]) * (1 - Math.exp(-BREATH.follow * dt));
    const B = BREATH;
    const knees = this.ctx.dejectedVar === 3 ? this.weights.dejected : 0;
    const E = Math.max(L[2], B.knees * knees);
    L[1] += dt * 2 * Math.PI * (B.rate[0] + (B.rate[1] - B.rate[0]) * E);
    if (L[1] > 2 * Math.PI) L[1] -= 2 * Math.PI;
    // (0..1 through each breath)
    const sn = Math.sin(L[1]);
    const inhale = 0.5 + 0.5 * sn;
    const p = this.params;
    const chest = B.chest[0] + (B.chest[1] - B.chest[0]) * E;
    const lift = B.lift[0] + (B.lift[1] - B.lift[0]) * E;
    p.chestPitch -= chest * inhale;
    p.girdleHit.y += lift * inhale;
    p.girdleOff.y += lift * inhale;
    // bent over (the hands on the knees), the whole trunk heaves
    this.ctx.breath = sn;
    if (knees > 0) p.spinePitch += B.spine * E * knees * sn;
  }

  // Between points the body is never a statue: weight shifts from leg to
  // leg (~0.6 Hz), the odd burst of small bounces on the toes, the racket
  // twirled in a loosened grip now and then, and before a serve the ball is
  // bounced 2-3 times in front of the front foot (Dribble).
  // noSplit: no split step this frame. (this.dt, this.speed: see update)
  // Waiting for the serve with nothing moving yet the player stands easy; the
  // toss (whatever the eyes follow) has them down and wide.
  updateEasy(pose) {
    const dt = this.dt;
    const l = pose.lookAt;
    const P = this.lookP;
    let moved = 1;
    if (l) {
      const x = l.x - P[0];
      const y = l.y - P[1];
      const z = l.z - P[2];
      moved = x * x + y * y + z * z;
      P[0] = l.x;
      P[1] = l.y;
      P[2] = l.z;
    }
    const quiet = dt > 0 && moved < EASY.pace * EASY.pace * dt * dt && this.speed < 0.3 && this.action === 'ready' && this.strokeT > 8;
    this.watch = quiet ? this.watch + dt : 0;
    let u = (this.watch - EASY.after) / EASY.over;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const c = this.ctx;
    c.easy += (u * u * (3 - 2 * u) - c.easy) * (1 - Math.exp(-(quiet ? 3 : EASY.wake) * dt));
  }
  updateIdle(noSplit, root) {
    const dt = this.dt;
    const speed = this.speed;
    const c = this.ctx;
    const stillNow = speed < 0.3 && noSplit && !this.strokeOn;
    this.still = stillNow ? this.still + dt : 0;
    let u = (this.still - 0.3) / (1.0 - 0.3); // ramp(still, 0.3, 1.0)
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const want = u * u * (3 - 2 * u);
    this.idleW += (want - this.idleW) * (1 - Math.exp(-(stillNow ? 2.5 : 9) * dt));
    c.idle = this.idleW;
    this.idleClock = (this.idleClock || 0) + dt;
    const k = this.idleClock;
    {
      const s = Math.sin(k * 0.38 + 6 * c.style[0]);
      c.leg = s / Math.sqrt(s * s + 0.09);
    }
    // weight shift: a ~0.6 Hz sway with a slower drift on top
    // (each at their own pace; while the hands are busy it slows to a lean)
    this.swayP += dt * (2.9 + 1.5 * c.style[1]) * (1 - 0.6 * Math.max(c.strings, c.tug, c.brow));
    // (it settles on a leg before it goes over to the other)
    const sw = Math.sin(this.swayP);
    c.sway = sw * (1.5 - 0.5 * sw * sw) * 0.8 + Math.sin(k * 1.27 + 1.3) * 0.25;
    // a burst of three small bounces on the toes every ~3.4 s
    const bp = (k + 0.9) % (3 + 1.4 * c.style[2]);
    c.bounce = bp < 0.9 ? Math.pow(Math.sin((Math.PI * bp) / 0.3), 2) * Math.sin((Math.PI * bp) / 0.9) : 0;
    // something to do with the hands (third audit): the racket spun, the
    // strings looked over, the shirt plucked, in each player's own mix; only
    // from a settled stance, the longer ones early in the wait; a spin is
    // always finished, the others are dropped as soon as the player moves
    const settled = this.idleW > 0.75;
    if (this.habit === 0 && this.twirlT < 0) {
      if (settled || (this.walkGait > 0.8 && speed < 2)) this.nextHabit -= dt;
      if (this.nextHabit <= 0 && this.drib.mix < 0.05) {
        this.habitN++;
        // (an uneven sequence, the same every time for the same player)
        let r = Math.sin(this.habitN * 12.9898 + 78.233 * c.style[0] + 37.7 * c.style[2]) * 43758.5453;
        r -= Math.floor(r);
        const a = 0.3 + 0.35 * c.style[2]; // strings
        const b = a + 0.15 + 0.3 * c.style[1]; // shirt
        const pick = !settled && speed > 0.8 && this.habitN % 2 ? 2 : !settled || this.still > 3.4 || this.modeW[3] > 0.05 || r > b ? 1 : r < a ? 2 : this.habitN % 2 ? 4 : 3;
        if (pick === 1) this.twirlT = 0;
        else {
          this.habit = pick;
          c.habitT = 0;
        }
        // (kept waiting, now and then only: not a tic)
        this.nextHabit = (1.3 + 1.6 * c.style[1] + 0.8 * Math.sin(k * 0.71)) * (this.still > 3.4 ? 2.5 : 1);
      }
    }
    {
      const len = HABIT[this.habit | 0];
      let w = 0;
      if (this.habit > 0) {
        c.habitT += dt;
        // (the strings are looked over on the walk too)
        if ((stillNow || (this.habit === 2 && this.walkGait > 0.8 && speed < 2 && speed > 0.5)) && this.modeW[3] < 0.05 && c.habitT < len) w = 1;
        else if (this.habitW < 0.004) this.habit = 0;
      }
      // (a critically damped approach: unhurried into a walk, quick only for
      // a split step or a stroke)
      const om = w > 0 && this.walkGait > 0.3 ? 5 : w > 0 || stillNow ? 8 : noSplit && !this.strokeOn ? 6 : 12;
      this.habitV += (om * om * (w - this.habitW) - 2 * om * this.habitV) * dt;
      this.habitW += this.habitV * dt;
      if (this.habitW < 0) this.habitW = this.habitV = 0;
      c.strings = this.habit === 2 ? (this.habitW > 1 ? 1 : this.habitW) : 0;
      c.tug = this.habit === 3 ? (this.habitW > 1 ? 1 : this.habitW) : 0;
      c.brow = this.habit === 4 ? (this.habitW > 1 ? 1 : this.habitW) : 0;
    }
    if (this.twirlT >= 0) {
      this.twirlT += dt;
      const t = this.twirlT;
      u = (t - 0.14) / 0.42; // smooth01
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      c.twirl = Math.PI * 2 * (u * u * (3 - 2 * u));
      // (the free hand opens off the throat and comes back at a hand's own
      // pace: let go in 80 ms it left at 7 m/s)
      u = t / 0.22; // ramp(t, 0, 0.22) * (1 - ramp(t, 0.5, 0.76))
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      let v = (t - 0.5) / (0.76 - 0.5);
      v = v < 0 ? 0 : v > 1 ? 1 : v;
      c.twirlLoose = u * u * (3 - 2 * u) * (1 - v * v * (3 - 2 * v));
      if (t >= 0.76) {
        this.twirlT = -1;
        c.twirl = 0;
        c.twirlLoose = 0;
      }
    }
    // pre-serve ball bounce
    const d = this.drib;
    d.dt = dt;
    // (the bounces this serve: the brain's pose.bounces, set on arrival at
    // the line - never changed in the middle of a routine)
    if (!d.free && d.clock === 0) d.count = this.bounces;
    d.update(this.weights.serveReady > 0.9 && speed < 0.05 && this.ballInHand && !this.strokeOn, this.handBall);
    c.dribMix = d.mix;
    c.dribHand = d.hand;
  }

  poseFor(mode, p, c) {
    switch (mode) {
      case 'athletic':
        return athleticPose(p, c);
      case 'idle':
        return relaxedPose(p, c, false);
      case 'walk':
        return relaxedPose(p, c, true);
      case 'serveReady':
        return serveReadyPose(p, c);
      case 'celebrate':
        return celebratePose(p, c);
      case 'dejected':
        return dejectedPose(p, c);
      default:
        return athleticPose(p, c);
    }
  }

  blendRequests(root, stepper) {
    const speed = this.speed;
    const r = this.req;
    let total = 0;
    for (let mi = 0; mi < MODES.length; mi++) {
      const m = MODES[mi];
      const w = this.modeW[mi];
      if (w < 0.002) continue;
      const target = total === 0 ? r : _tmpReq;
      this.requestFor(m, target);
      if (total > 0) {
        N[2] = w / (total + w);
        r.blendN(_tmpReq);
      }
      total += w;
    }
    r.speed = speed;
    r.shuffle = this.shuffle;
    r.walk = this.walkGait;
    GAIT_ARGS[0] = speed;
    GAIT_ARGS[1] = this.shuffle;
    GAIT_ARGS[2] = this.walkGait;
    gaitTimingBuf(r.gait);
    // lerp(lerp(0.07, 0.05, shuffle), 0.26, run * ramp(speed, 2, 4.5)), then
    // lerp(.., 0.06, walkGait); lerp(maxStance, 1.6, ramp(speed, 2.0, 4.0))
    let u = (speed - 2) / (4.5 - 2);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const a = 0.07 + (0.05 - 0.07) * this.shuffle;
    r.stepHeight = a + (0.26 - a) * (this.run * (u * u * (3 - 2 * u)));
    r.stepHeight = r.stepHeight + (0.06 - r.stepHeight) * this.walkGait;
    // running has no double support: the stance cap only binds at a walk
    u = (speed - 2.0) / (4.0 - 2.0);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    r.maxStance = r.maxStance + (1.6 - r.maxStance) * (u * u * (3 - 2 * u));
    // (a sprint's step is longer yet)
    if (speed > 4) r.maxStance += speed > 5 ? 0.5 : 0.5 * (speed - 4);
  }

  requestFor(mode, r) {
    const speed = this.speed;
    const yaw = this.hipYaw;
    let width;
    let toe = 9 * DEG;
    let heel = 0;
    r.auto = 1;
    r.tol = 0.09;
    r.yawTol = 32 * DEG;
    r.maxStance = this.closing ? 0.86 : 1.0; // (after a ball met wide the feet come in)
    if (mode === 'serveReady') {
      const s = SERVE_STANCE;
      const r0 = r.rest[0];
      r0.x = s.back.x;
      r0.y = 0;
      r0.z = s.back.z;
      const r1 = r.rest[1];
      r1.x = s.front.x;
      r1.y = 0;
      r1.z = s.front.z;
      const d0 = r.restDir[0];
      d0.x = Math.sin(s.back.yawDeg * DEG);
      d0.y = 0;
      d0.z = Math.cos(s.back.yawDeg * DEG);
      const d1 = r.restDir[1];
      d1.x = Math.sin(s.front.yawDeg * DEG);
      d1.y = 0;
      d1.z = Math.cos(s.front.yawDeg * DEG);
      r.restPitch[0] = r.restPitch[1] = 0;
      r.lat.set(1, 0, 0);
      r.tol = 0.07;
      r.yawTol = 20 * DEG;
      return;
    }
    if (mode === 'athletic') {
      const a = READY.width + (0.56 - READY.width) * this.shuffle;
      width = a + (0.2 - a) * this.run + (EASY.width - a) * this.ctx.easy * (1 - this.run) + this.splitWiden;
      // (up on the toes through the idle bounces)
      heel = 0.12 + (0 - 0.12) * this.run + 0.3 * this.ctx.bounce * this.idleW;
      toe = (12 + (4 - 12) * this.run) * DEG;
    } else if (mode === 'walk' || mode === 'dejected') {
      let u = (speed - 0.2) / (0.8 - 0.2); // lerp(0.3, 0.2, ramp(speed, 0.2, 0.8))
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      width = 0.3 + (0.2 - 0.3) * (u * u * (3 - 2 * u));
      toe = 7 * DEG;
    } else {
      width = mode === 'celebrate' ? 0.32 + 0.24 * this.ctx.big : 0.32;
    }
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    r.lat.x = c;
    r.lat.y = 0;
    r.lat.z = -s;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      let x = (side * width) / 2;
      let z = mode === 'athletic' ? -0.02 * side : 0;
      let out = toe;
      let up = 0;
      if (mode === 'idle') {
        // the free foot forward and out, turned out, up on its toes (its
        // knee bent); the other under the hip that carries the weight
        const free = 0.5 - 0.5 * side * this.ctx.leg;
        x = side * (0.17 + 0.05 * free);
        z = 0.13 * free - 0.03;
        out = (12 + 16 * free) * DEG;
        up = (0.3 * free + 0.12 * this.ctx.bounce) * this.idleW;
      }
      const rest = r.rest[i];
      rest.x = x * c + z * s;
      rest.y = 0;
      rest.z = -x * s + z * c;
      const fy = yaw + side * out;
      const rd = r.restDir[i];
      rd.x = Math.sin(fy);
      rd.y = 0;
      rd.z = Math.cos(fy);
      // (waiting, the foot without the weight comes up on its toes)
      const off = -side * this.ctx.sway - 0.25;
      r.restPitch[i] = heel + up + (mode === 'athletic' && off > 0 ? 0.32 * off * this.idleW : 0);
    }
  }
}
