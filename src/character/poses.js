// Grips and the base (non-stroke) poses of the player: relaxed idle, the
// athletic ready position with both hands on the racket, the run/shuffle arm
// action, walking between points, the pre-serve stance with ball and racket
// together, the fist pump and the dejected slump. Each writes a full
// PoseParams in body space (see skeleton.js) and is blended by the base layer.
import * as THREE from 'three';
import { DIM, chestFrame, shoulderOf } from './skeleton.js';
import { quatFromYZ, DEG, N, qAxisAngle, qSlerp, vLerp } from './ik.js';

const Y = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _cp = new THREE.Vector3();
const _cq = new THREE.Quaternion();
const _sh = new THREE.Vector3();

// --- grips -----------------------------------------------------------------
// Hand frame: origin at the wrist, +Y toward the fingers, +Z out of the palm.
// The hitting hand's thumb is on its -X side, the off hand's on +X (the two
// hands are mirror images in body space). The handle crosses the palm
// diagonally, so the racket leaves the fist between the thumb and the fingers.
// A grip is the racket's orientation in the hand frame; its +Z is the face
// that meets the ball. `roll` turns the racket about its own axis
// (continental vs eastern vs semi-western), `angle` is shaft vs fingers.
function grip(thumbSign, angleDeg, rollDeg) {
  const a = angleDeg * DEG;
  const shaft = new THREE.Vector3(thumbSign * Math.sin(a), Math.cos(a), 0);
  const q = quatFromYZ(shaft, new THREE.Vector3(0, 0, 1), new THREE.Quaternion());
  return q.multiply(new THREE.Quaternion().setFromAxisAngle(Y, rollDeg * DEG));
}

export const GRIP = Object.freeze({
  // hitting hand
  semiWestern: grip(-1, 52, -28),
  eastern: grip(-1, 52, 0),
  continental: grip(-1, 52, 38),
  backhand: grip(-1, 52, 38 + 180), // continental, other face toward the ball
  twoHandBottom: grip(-1, 58, 30 + 180),
  // off hand on the racket
  twoHandTop: grip(1, 62, 10), // like a left-handed forehand grip
  // (polish pass 2 review: 78, 70 turned the palm so that the wrist's range
  // swung the off elbow across the chest: the upper arm went through it)
  throat: grip(1, 88, 0),
});

export const OFF_GRIP_Y = Object.freeze({ throat: 0.3, twoHand: 0.195 });

// --- helpers -----------------------------------------------------------------
// Racket orientation from a shaft (butt -> tip) and a face normal hint.
export function racketQuat(shaft, face, out) {
  return quatFromYZ(shaft, face, out);
}

// Writes the hitting-hand racket target from chest-space numbers.
export function racketInChest(p, hx, hy, hz, ax, ay, az, fx, fy, fz) {
  setArgs9(hx, hy, hz, ax, ay, az, fx, fy, fz);
  racketInChestA(p);
}
// (per-frame callers write the numbers into ARGS and call the ...A forms:
// doubles passed as arguments to a call V8 does not inline are boxed)
export const ARGS = new Float64Array(9);
function setArgs9(a, b, c, d, e, f, g, h, i) {
  ARGS[0] = a;
  ARGS[1] = b;
  ARGS[2] = c;
  ARGS[3] = d;
  ARGS[4] = e;
  ARGS[5] = f;
  ARGS[6] = g;
  ARGS[7] = h;
  ARGS[8] = i;
}
function racketInChestA(p) {
  chestFrame(p, _cp, _cq);
  fromArgs(p.racketPos, 0).applyQuaternion(_cq).add(_cp);
  fromArgs(_a, 3).applyQuaternion(_cq);
  fromArgs(_b, 6).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.racketQuat);
}
// v = (ARGS[k], ARGS[k + 1], ARGS[k + 2]) (not v.set(...): see N in ik.js)
function fromArgs(v, k) {
  v.x = ARGS[k];
  v.y = ARGS[k + 1];
  v.z = ARGS[k + 2];
  return v;
}

// Off hand (ball point) from chest-space numbers; orientation from the hand's
// finger direction and palm normal (chest space).
export function offHandInChest(p, hx, hy, hz, ax, ay, az, fx, fy, fz) {
  setArgs9(hx, hy, hz, ax, ay, az, fx, fy, fz);
  offHandInChestA(p);
}
function offHandInChestA(p) {
  chestFrame(p, _cp, _cq);
  fromArgs(p.offHandPos, 0).applyQuaternion(_cq).add(_cp);
  fromArgs(_a, 3).applyQuaternion(_cq);
  fromArgs(_b, 6).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
}
// poleInChest with x, y, z in ARGS[0..2]
function poleInChestA(p, out) {
  chestFrame(p, _cp, _cq);
  return fromArgs(out, 0).applyQuaternion(_cq);
}

export function poleInChest(p, out, x, y, z) {
  chestFrame(p, _cp, _cq);
  return out.set(x, y, z).applyQuaternion(_cq);
}

// A racket spun in a loose grip: turned about its own shaft by ctx.twirl + ctx.roll
// (rad), the grip turned with it, so the hand does not move (hand = racket *
// grip^-1).
const _tw = new THREE.Quaternion();
// Applied to
// the blended base pose (BaseLayer), not per mode pose: a pose twirled half
// a turn blended with one that is not (the pre-serve stance fading in) took
// the short way round and flipped the racket ~100 deg in a frame.
export function twirl(p, ctx) {
  N[0] = ctx.twirl + ctx.roll;
  qAxisAngle(_tw, Y);
  p.racketQuat.multiply(_tw);
  p.gripQuat.multiply(_tw);
}

// Hands that are never quite still (WAGGLE): the racket's head goes round in
// small circles over the hands, the racket rolls a little in the grip, the
// shoulders ride along and the hands give under the bounces on the toes.
// On the blended base pose; life: the BaseLayer's (its [3], [4]: the two
// phases, [5] how much, [6] how much of it the free hand takes along).
export const WAGGLE = Object.freeze({ rate: 1.0, hand: 0.011, tilt: 0.075, roll: 0.2, yaw: 0.03, give: 0.018 });
export function waggle(p, life, ctx) {
  const w = life[5];
  if (w < 0.01) return;
  const own = ctx.style;
  // (bigger and smaller, never a metronome)
  const a = w * (0.78 + 0.22 * Math.sin(life[4] * 0.41)) * (0.8 + 0.4 * own[0]);
  const s = Math.sin(life[3]);
  const c = Math.cos(life[3]);
  const h = WAGGLE.hand * a;
  const x = h * s;
  const y = 0.7 * h * Math.sin(life[4] + 0.8) - WAGGLE.give * ctx.bounce * ctx.idle * w;
  const z = h * c;
  const r = p.racketPos;
  r.x += x;
  r.y += y;
  r.z += z;
  const o = p.offHandPos;
  const k = life[6];
  o.x += x * k;
  o.y += y * k;
  o.z += z * k;
  // the head's circle: tilted about x and z, a quarter turn apart
  const t = 0.5 * WAGGLE.tilt * a;
  _tw._x = t * c;
  _tw._y = 0;
  _tw._z = t * s;
  _tw._w = Math.sqrt(1 - t * t);
  p.racketQuat.premultiply(_tw);
  p.chestYaw += WAGGLE.yaw * a * s;
  p.spineBend += 0.5 * WAGGLE.yaw * a * c;
}

// Trunk pose from height, pitch, yaw, chestYaw in ARGS[0..3]
function trunkA(p) {
  const height = ARGS[0];
  const pitch = ARGS[1];
  const yaw = ARGS[2];
  const chestYaw = ARGS[3];
  p.pelvis.x = 0;
  p.pelvis.y = height;
  p.pelvis.z = 0;
  p.pelvisYaw = yaw;
  p.pelvisPitch = pitch * 0.45;
  p.pelvisBend = 0;
  p.spineYaw = chestYaw * 0.4;
  p.spinePitch = pitch * 0.3;
  p.spineBend = 0;
  p.chestYaw = chestYaw * 0.6;
  p.chestPitch = pitch * 0.25;
  p.chestBend = 0;
  p.headPitch = 0;
  p.lookWeight = 1;
  p.girdleHit.set(0, 0, 0);
  p.girdleOff.set(0, 0, 0);
}

// --- poses -----------------------------------------------------------------
// ctx: { time, armSwing (-1..1, + = hit arm forward), runBlend (0..1),
//        shuffleBlend, speed, hipYaw, bob, leanPitch, leanBend, crouch }
// (Per frame, no double crosses a call here: numbers go to the helpers
// through ARGS, vectors are written component by component, and lerp /
// smooth01 are written out - V8 boxes a double passed to or returned from a
// call it does not inline, see N in ik.js.)

// The run's arms (round 8): how much further they swing, and the run blend
// over which the off hand lets go of the throat. turn: how far the shoulders
// go round with the arms, against the hips, which go hips with the leg (rad;
// the seventh audit: "stiff above the waist, the racket carried like a tray").
export const RUN_ARMS = Object.freeze({ swing: 2.2, turn: 0.27, hips: 0.09, release: Object.freeze([0.15, 0.5]) });

// The ready position (eighth audit: "stands like a goalkeeper", the trunk
// upright over a wide squat). pitch: deg from hips to chest, shared out along a
// rounded back (hips to neck ~27 deg; round: the share of it that the upper
// back takes over from the hips); easy: how much of it goes while there is
// nothing to watch yet; back: m the hips sit behind the feet's middle, so that
// the weight is over the balls of the feet; drop: m the knees give; width: m
// between the feet. h, a, f: the racket's grip, shaft and face in the chest's
// frame, both hands well in front of the belly.
export const READY = Object.freeze({
  pitch: 41,
  round: 0.08,
  easy: 19,
  back: 0.07,
  drop: 0.115,
  width: 0.54,
  h: Object.freeze([0.08, -0.03, 0.39]),
  a: Object.freeze([-0.85, 0.8, 0.02]),
  f: Object.freeze([0.95, 0.15, 0.25]),
  pole: Object.freeze([0.9, -1, -0.25]), // (the elbow)
});

// Athletic: ready position, shuffle and run all in one, driven by the gait.
export function athleticPose(p, ctx) {
  const run = ctx.runBlend;
  const idle = (ctx.idle || 0) * (1 - run);
  // (ready: knees well bent, weight forward over the balls of the feet)
  // (waiting with nothing to watch yet: nearly upright, ctx.easy)
  const easy = ctx.easy * (1 - run);
  const height = DIM.pelvisHeight - (READY.drop + (0.065 - READY.drop) * run) + 0.083 * easy - ctx.crouch + ctx.bob;
  // waiting: the weight goes from leg to leg (the hip drops on the free
  // side, the trunk stays upright) and every few seconds a few small
  // bounces on the toes
  const sway = ctx.sway * idle;
  const bounce = 0.004 * Math.sin(ctx.time * 7.5) * (1 - run) * (1 - ctx.shuffleBlend) * (1 - idle) + 0.016 * ctx.bounce * idle;
  ARGS[0] = height + bounce - 0.006 * Math.abs(sway);
  ARGS[1] = (READY.pitch + (11 - READY.pitch) * run - READY.easy * easy) * DEG + ctx.leanPitch;
  ARGS[2] = ctx.hipYaw + 0.05 * sway;
  // (the shoulders stay half square to the net; at a run they go with the
  // hips more, or the arms of a player running sideways pumped across his way)
  ARGS[3] = (-0.65 + 0.25 * run) * ctx.hipYaw - 0.03 * sway;
  trunkA(p);
  const round = ctx.armSwing * run;
  // (hips turned far out leave the shoulders less room to go round)
  let room = (1.2 - 0.65 * Math.abs(ctx.hipYaw)) / (RUN_ARMS.turn + RUN_ARMS.hips);
  room = 0.5 * round * ctx.shoulders * (room < 0 ? 0 : room > 1 ? 1 : room);
  p.pelvisYaw += 2 * RUN_ARMS.hips * room;
  p.spineYaw -= (RUN_ARMS.turn + RUN_ARMS.hips) * room;
  p.chestYaw -= (RUN_ARMS.turn + RUN_ARMS.hips) * room;
  p.pelvis.x = (0.045 + 0.025 * ctx.style[0]) * sway;
  p.pelvis.z = -READY.back * (1 - run) * (1 - 0.5 * easy);
  p.pelvisPitch -= READY.round * READY.pitch * DEG * (1 - run) * (1 - easy);
  p.chestPitch += READY.round * READY.pitch * DEG * (1 - run) * (1 - easy);
  p.pelvisBend = ctx.leanBend * 0.5 - 0.05 * sway;
  p.spineBend = ctx.leanBend * 0.5 + 0.065 * sway;
  // racket: in front with both hands, blending into a carried racket when running
  // (round 8: the arms swing RUN_ARMS.swing x as far as they did: from 24 m
  // the run read as "carrying a tray")
  const sw = round * RUN_ARMS.swing;
  // (polish pass 2: the grip in front of the belly, elbows bent and the
  // racket head up, the off hand at the throat - it hung at full stretch
  // in front of the hips, the arms straight)
  // (the side shuffle: the shoulders and the racket ride each step, over to
  // the side it goes and back; they slid along like a tray, second audit)
  const sh = ctx.shuffleSway;
  p.pelvisBend += 0.035 * sh;
  p.spineBend += 0.035 * sh;
  p.chestBend += 0.02 * sh;
  p.chestYaw += 0.03 * sh;
  // (waiting easy, the hands come down in front of the belly)
  const h = READY.h;
  const hx = h[0] + (0.27 - h[0]) * run + 0.01 * sh;
  // (final round: elbows bent at a run, the free arm pumping further than the
  // one that carries the racket; that one hung almost straight)
  const hy = h[1] + (-0.31 - h[1]) * run - 0.13 * easy + 0.1 * Math.max(0, sw) + 0.02 * Math.abs(sh);
  const hz = h[2] + (0.14 - h[2]) * run - 0.06 * easy + 0.235 * sw;
  ARGS[0] = hx;
  ARGS[1] = hy + 0.02 * idle * Math.sin(ctx.time * 2.1);
  ARGS[2] = hz;
  ARGS[3] = READY.a[0] + (0.15 - READY.a[0]) * run;
  ARGS[4] = READY.a[1] + (0.5 - READY.a[1]) * run + 0.2 * sw;
  ARGS[5] = READY.a[2] + (0.8 - READY.a[2]) * run;
  ARGS[6] = READY.f[0] + (0.9 - READY.f[0]) * run;
  ARGS[7] = READY.f[1] + (0.1 - READY.f[1]) * run;
  ARGS[8] = READY.f[2] + (-0.2 - READY.f[2]) * run;
  racketInChestA(p);
  p.gripQuat.copy(GRIP.eastern);
  ARGS[0] = READY.pole[0] + (0.35 - READY.pole[0]) * run;
  ARGS[1] = -1;
  ARGS[2] = -0.25 + (-0.6 - -0.25) * run;
  poleInChestA(p, p.hitPole);
  // off hand: on the throat, letting go to pump when running (and to let
  // the racket spin in a twirl); round 8: it lets go from RUN_ARMS.release[0]
  // of the run blend, free by [1] (it used to hold on to 0.75)
  // (ctx.offFree: that at a hand's pace)
  const u = ctx.offFree; // smooth01
  p.offOnRacket = (1 - u * u * (3 - 2 * u)) * (1 - 0.85 * ctx.twirlLoose);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
  const os = -ctx.armSwing * (1 + (RUN_ARMS.swing - 1) * run);
  const fwd = 0.5 * (os + Math.sqrt(os * os + 0.04)) - 0.1; // (max(0, os) without its corner)
  ARGS[0] = -0.25 + 0.07 * fwd * run;
  ARGS[1] = -0.3 + 0.06 * Math.abs(os) + 0.09 * fwd * run;
  ARGS[2] = 0.12 + (0.22 + 0.07 * run) * os;
  ARGS[3] = 0.15;
  ARGS[4] = 0.5 + 0.3 * os;
  ARGS[5] = 0.8;
  ARGS[6] = 0.9;
  ARGS[7] = 0;
  ARGS[8] = -0.3;
  offHandInChestA(p);
  ARGS[0] = -0.4;
  ARGS[1] = -1;
  ARGS[2] = -0.6;
  poleInChestA(p, p.offPole);
}

// Relaxed standing / walking: racket hanging from the hand at the side.
export function relaxedPose(p, ctx, walking) {
  const sway = Math.sin(ctx.time * 0.9);
  ARGS[0] = DIM.pelvisHeight - 0.025 + ctx.bob * (walking ? 1 : 0);
  ARGS[1] = (walking ? 5 : 3) * DEG + ctx.leanPitch * 0.5;
  ARGS[2] = ctx.hipYaw;
  ARGS[3] = -0.5 * ctx.hipYaw;
  trunkA(p);
  p.pelvis.x = walking ? 0 : 0.025 * sway;
  p.pelvisBend = walking ? 0 : -0.02 * sway;
  // (arms that swing from the shoulder, the elbow giving as the hand comes
  // forward, the shoulders against the hips: they hung, round 4's audit)
  const sw = walking ? ctx.armSwing : 0;
  p.chestYaw -= 0.1 * sw;
  const swF = sw > 0 ? sw : 0;
  const osF = sw < 0 ? -sw : 0;
  // hand beside the thigh, racket pointing forward and down
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  const rp = p.racketPos;
  rp.x = 0.07;
  rp.y = -0.58 + 0.1 * swF;
  rp.z = 0.05 + 0.25 * sw;
  rp.applyQuaternion(_cq).add(_sh);
  _a.x = 0.05;
  _a.y = -0.55 + 0.35 * sw;
  _a.z = 0.83;
  _a.applyQuaternion(_cq);
  _b.set(1, 0, 0).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.eastern);
  p.hitPole.set(0.2, -0.3, -1);
  p.offOnRacket = 0;
  shoulderOf(p, -1, _sh);
  const os = -sw;
  const oh = p.offHandPos;
  oh.x = -0.06;
  oh.y = -0.6 + 0.13 * osF;
  oh.z = 0.05 + 0.27 * os;
  oh.applyQuaternion(_cq).add(_sh);
  _a.x = 0;
  _a.y = -1;
  _a.z = 0.15 * os + 0.5 * osF;
  _b.set(1, 0, 0.1);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-0.2, -0.3, -1);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
  if (!walking) {
    // standing still between points (final round: it was still an "attention"
    // pose): all the weight on one leg, the hip over it pushed out and the
    // free side's dropped, that knee bent (locomotion puts its foot forward
    // and up on the toes), the shoulders tilted the other way and turned off
    // the net; it changes over every ~8 s (ctx.leg, +: on the hitting side's leg)
    const leg = ctx.leg;
    const way = ctx.style[2] - 0.5; // (which way this player likes to stand)
    p.pelvis.x = 0.085 * leg;
    p.pelvis.y -= 0.012;
    p.pelvisBend = -0.1 * leg;
    p.spineBend = 0.125 * leg;
    p.chestBend = 0.035 * leg;
    p.pelvisYaw += 0.15 * leg + 0.3 * way;
    p.chestYaw += 0.02 * sway - 0.1 * leg + 0.24 * way;
    p.lookWeight = 0.72;
    p.pelvis.y += 0.014 * ctx.bounce * (ctx.idle || 0);
    // (polish pass 2) ... and once settled (the idle life's weight, ~1 s
    // standing still) the racket comes up in front of the hips, its head
    // toward the off side, the off hand cradling the throat: the way
    // players stand between points (both arms hung straight before)
    // ... or it hangs, the free hand on the hip: each player to and fro
    // between the two, one longer in the one, one in the other
    const hold = ctx.idle || 0;
    if (hold > 0) {
      let cr = 0.5 + 1.6 * (Math.sin(ctx.time * 0.27 + 9 * ctx.style[1]) + 1.1 * ctx.style[1] - 0.35);
      cr = cr < 0 ? 0 : cr > 1 ? 1 : cr;
      const carry = hold * cr * cr * (3 - 2 * cr);
      chestFrame(p, _cp, _cq);
      _c.set(0.07, -0.3, 0.24).applyQuaternion(_cq).add(_cp);
      N[0] = carry;
      vLerp(rp, _c);
      _a.set(-0.62, 0.42 + 0.03 * sway, 0.68).applyQuaternion(_cq);
      _b.set(0.25, 0.85, -0.2).applyQuaternion(_cq);
      quatFromYZ(_a, _b, _q);
      N[0] = carry;
      qSlerp(p.racketQuat, _q);
      p.hitPole.x += (0.6 - p.hitPole.x) * carry;
      p.hitPole.y += (-1 - p.hitPole.y) * carry;
      p.hitPole.z += (-0.4 - p.hitPole.z) * carry;
      p.offOnRacket = carry;
      p.offPole.x += (-0.5 - p.offPole.x) * carry;
      p.offPole.y += (-1 - p.offPole.y) * carry;
      p.offPole.z += (-0.3 - p.offPole.z) * carry;
      const hip = hold - carry;
      if (hip > 0) {
        _c.x = p.pelvis.x - 0.215;
        _c.y = p.pelvis.y + 0.055 + 0.17 * p.pelvisBend;
        _c.z = 0.04;
        _a.x = 0.35;
        _a.y = -0.9;
        _a.z = 0.1;
        _b.x = 1;
        _b.y = 0;
        _b.z = 0.2;
        quatFromYZ(_a, _b, _q);
        N[0] = hip;
        vLerp(oh, _c);
        N[0] = hip;
        qSlerp(p.offHandQuat, _q);
        p.offPole.x += (-1 - p.offPole.x) * hip;
        p.offPole.y += (0 - p.offPole.y) * hip;
        p.offPole.z += (-0.55 - p.offPole.z) * hip;
      }
    }
  }
}

// Pre-serve: side-on stance, ball and racket together in front (toward the
// target) at waist height; relaxed knees.
export const SERVE_STANCE = Object.freeze({
  pelvisYaw: 62 * DEG,
  chestYaw: 22 * DEG,
  front: Object.freeze({ x: -0.12, z: 0.1, yawDeg: 48 }), // off-side foot
  back: Object.freeze({ x: 0.2, z: -0.3, yawDeg: 92 }), // hitting-side foot
});

export function serveReadyPose(p, ctx) {
  // dm: the routine before it - racket at the right hip, the ball bounced
  // in front of the front foot with the off hand, knees soft
  const dm = ctx.dribMix || 0;
  // (each player's own: how far they bend over the ball and into the knees,
  // where they hold it; between bounces and toss the weight rocks slowly from
  // foot to foot - second audit, one routine for everybody and frozen 1 s in 5)
  const own = ctx.style;
  const rock = Math.sin(ctx.time * (1.5 + 0.5 * own[1])) * (1 - dm);
  ARGS[0] = DIM.pelvisHeight - 0.04 - (0.005 + 0.045 * own[0]) * dm + 0.12 * Math.min(0, ctx.dribHand || 0) * dm;
  ARGS[1] = (4 + 4 * own[2] + (4 + 13 * own[0]) * dm + 1.2 * rock) * DEG;
  ARGS[2] = SERVE_STANCE.pelvisYaw - 14 * DEG * dm;
  ARGS[3] = SERVE_STANCE.chestYaw - 8 * DEG * dm;
  trunkA(p);
  p.pelvis.x = -0.02;
  p.pelvis.z = -0.06 + 0.03 * rock;
  // racket pointing at the target, ball held against the strings below the head
  // (lerp(a, b, dm) = a + (b - a) * dm, written out) (the arms a little
  // bent: held out straight it was ~5 % beyond the arm's reach)
  const rp = p.racketPos;
  const ready = 1.12 + 0.09 * own[2] + 0.012 * rock;
  rp.x = 0.11 + (0.22 - 0.11) * dm;
  rp.y = ready - 0.12 + (0.9 - ready + 0.12) * dm;
  rp.z = 0.17 + (0.1 - 0.17) * dm;
  _a.x = -0.05 + (0.12 - -0.05) * dm;
  _a.y = 0.42 + (-0.35 - 0.42) * dm;
  _a.z = 0.9 + (0.93 - 0.9) * dm;
  _b.x = -1 + (0.3 - -1) * dm;
  _b.y = 0.1;
  _b.z = 0 + (0.9 - 0) * dm;
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.continental);
  const hp = p.hitPole;
  hp.x = 0.6;
  hp.y = -1;
  hp.z = -0.2 + (-0.6 - -0.2) * dm;
  p.offOnRacket = 0;
  const oh = p.offHandPos;
  oh.x = -0.06 + (-0.1 - -0.06) * dm;
  oh.y = ready + (1.0 - ready) * dm + (ctx.dribHand || 0) * dm;
  oh.z = 0.53 + (0.46 - 0.53) * dm;
  _a.set(0.2, 0.3, 0.9);
  _b.set(0.1, 1, -0.3);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-0.6, -1, -0.3);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}

// Point won / lost: a few different reactions (ctx.celebrate / ctx.dejected
// pick one per point, see BaseLayer), so the same point does not always end
// the same way.
// Round 6: the brain picks the reaction from the point and the player's
// personality (src/ai/aiPlayer.js REACT, pose.reaction); the index of each
// is CELEBRATE_VAR / DEJECTED_VAR. Only the first three won reactions close
// the off hand into a fist (CELEBRATE_FIST).
export const CELEBRATE_VAR = Object.freeze({ fist: 0, racketUp: 1, quiet: 2, apology: 3, crowd: 4, tap: 5 });
export const DEJECTED_VAR = Object.freeze({ slump: 0, lookUp: 1, strings: 2, knees: 3, armsOut: 4, swipe: 5, hips: 6 });
export const CELEBRATE_FIST = 3; // variants below this one clench the off hand
export function celebratePose(p, ctx) {
  const v = ctx.celebrateVar | 0;
  if (ctx.big > 0) return roarPose(p, ctx);
  if (v === 1) return racketUpPose(p, ctx);
  if (v === 2) return quietFistPose(p, ctx);
  if (v === 3) return apologyPose(p, ctx);
  if (v === 4) return crowdPose(p, ctx);
  if (v === 5) return tapPose(p, ctx);
  return fistPumpPose(p, ctx);
}
export function dejectedPose(p, ctx) {
  const v = ctx.dejectedVar | 0;
  if (v === 1) return lookUpPose(p, ctx);
  if (v === 2) return stringsPose(p, ctx);
  if (v === 3) return kneesPose(p, ctx);
  if (v === 4) return armsOutPose(p, ctx);
  if (v === 5) return swipePose(p, ctx);
  if (v === 6) return hipsPose(p, ctx);
  return slumpPose(p, ctx);
}

// Racket hanging from the hitting hand beside the thigh (chest frame in
// _cq, the hitting shoulder in _sh).
function racketHanging(p) {
  const rp = p.racketPos;
  rp.x = 0.08;
  rp.y = -0.56;
  rp.z = 0.06;
  rp.applyQuaternion(_cq).add(_sh);
  _a.x = 0.15;
  _a.y = -0.6;
  _a.z = 0.8;
  _a.applyQuaternion(_cq);
  _b.x = 1;
  _b.y = 0;
  _b.z = 0;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.eastern);
  p.hitPole.x = 0.3;
  p.hitPole.y = -0.3;
  p.hitPole.z = -1;
}
function offHandDefaults(p) {
  p.offOnRacket = 0;
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}
// smooth01((t - a) / (b - a)) written out
function sm(t, a, b) {
  let u = (t - a) / (b - a);
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  return u * u * (3 - 2 * u);
}

// "Come on!": the racket thrust up high in the hitting hand and held, the
// other fist clenched low, chin up.
function racketUpPose(p, ctx) {
  const t = ctx.celebrateTime;
  const up = sm(t, 0.1, 0.42) * (1 - sm(t, 1.7, 2.3));
  const shake = 0.025 * Math.sin(t * 17) * sm(t, 0.45, 0.6) * (1 - sm(t, 1.1, 1.4));
  ARGS[0] = DIM.pelvisHeight - 0.04 - 0.03 * up;
  ARGS[1] = (4 - 6 * up) * DEG;
  ARGS[2] = 0.18 * up;
  ARGS[3] = -10 * DEG * up;
  trunkA(p);
  p.chestPitch -= 5 * DEG * up;
  p.headPitch = -16 * DEG * up;
  p.lookWeight = 0.2;
  // (held, it lives: a big breath, the weight over to the other leg, the head
  // round to the stand; it froze for a second)
  const drift = up * sm(t, 0.35, 1.5);
  p.pelvis.x = 0.05 * drift;
  p.pelvisYaw += 0.1 * drift;
  p.chestPitch -= 4 * DEG * up * Math.sin((t - 0.4) * 3.6);
  p.headPitch += 7 * DEG * drift;
  p.chestYaw += 0.14 * drift;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  if (up > 0) {
    // the fist above the shoulder, the racket pointing at the sky
    const rp = _c;
    rp.x = 0.12;
    rp.y = 0.36 + shake;
    rp.z = 0.16;
    rp.applyQuaternion(_cq).add(_sh);
    N[0] = up;
    vLerp(p.racketPos, rp);
    _a.x = 0.12;
    _a.y = 0.97;
    _a.z = 0.2;
    _a.applyQuaternion(_cq);
    _b.x = 0;
    _b.y = -0.2;
    _b.z = 1;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _q);
    N[0] = up;
    qSlerp(p.racketQuat, _q);
    p.hitPole.x = 1;
    p.hitPole.y = -0.6 * up - 0.3 * (1 - up);
    p.hitPole.z = -0.2 - 0.8 * (1 - up);
  }
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = -0.02;
  oh.y = -0.42 + 0.06 * up;
  oh.z = 0.16;
  oh.applyQuaternion(_cq).add(_sh);
  _a.x = 0.2;
  _a.y = -0.5;
  _a.z = 0.6;
  _a.applyQuaternion(_cq);
  _b.x = 0.9;
  _b.y = 0;
  _b.z = -0.3;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -0.6;
  p.offPole.y = -1;
  p.offPole.z = -0.3;
}

// Quiet: one short, low clench of the off fist by the hip, a nod, eyes down
// (already thinking about the next point).
function quietFistPose(p, ctx) {
  const t = ctx.celebrateTime;
  // (polish pass 2 review: two clenches, bigger: from 24 m it was not seen)
  const k = Math.max(Math.exp(-(((t - 0.45) / 0.15) ** 2)), 0.7 * Math.exp(-(((t - 0.95) / 0.13) ** 2)));
  const nod = sm(t, 0.2, 0.6) * (1 - sm(t, 1.4, 2.2));
  ARGS[0] = DIM.pelvisHeight - 0.03 - 0.05 * k;
  ARGS[1] = (5 + 13 * k) * DEG;
  ARGS[2] = 0.05 * Math.sin(ctx.time * 0.8);
  ARGS[3] = -6 * DEG * k;
  trunkA(p);
  p.headPitch = (8 + 14 * nod + 6 * k) * DEG;
  p.lookWeight = 0.15;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = 0.02;
  oh.y = -0.1 - 0.3 * k - 0.3 * sm(t, 1.5, 2.2);
  oh.z = 0.24 - 0.06 * k;
  oh.applyQuaternion(_cq).add(_sh);
  _a.x = 0.2;
  _a.y = 0.2 - 0.6 * k;
  _a.z = 0.8;
  _a.applyQuaternion(_cq);
  _b.x = 0.9;
  _b.y = 0;
  _b.z = -0.3;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -0.4;
  p.offPole.y = -1;
  p.offPole.z = -0.4;
}

// The big one (third audit: a break or a set point ended like any other; the
// body picks it, see BaseLayer): a sharp drop into the knees with both fists
// pulled down, a hard pump and a small one, then up on a wide stance with the
// arms low and open, the chest out and the chin up. (ctx.style: how fast,
// how deep, which way it turns; eighth audit: up to four of them read as squats.)
function roarPose(p, ctx) {
  const t = ctx.celebrateTime;
  const own = ctx.style;
  const T = 0.4 + 0.1 * own[1]; // s a pump
  const end = 0.22 + 2 * T;
  // each pump: down fast, up slower
  let k = 0;
  if (t > 0.22 && t < end) {
    const x = ((t - 0.22) % T) / T;
    k = (x < 0.3 ? sm(x, 0, 0.3) : 1 - sm(x, 0.42, 1)) * (t > 0.22 + T ? 0.5 : 1);
  }
  const wind = sm(t, 0, 0.2) * (1 - sm(t, 0.24, 0.34));
  const low = sm(t, 0.05, 0.3) * (1 - sm(t, end - 0.1, end + 0.3)); // in the knees throughout
  // (a calm player's: two pumps, the arms hardly open)
  const open = (ctx.big < 0.8 ? 0.35 : 1) * sm(t, end - 0.05, end + 0.35) * (1 - sm(t, end + 1.0, end + 1.7));
  const shake = 0.012 * open * Math.sin(t * 19);
  const turn = own[2] < 0.5 ? -1 : 1;
  ARGS[0] = DIM.pelvisHeight - 0.03 - (0.05 + 0.03 * own[1]) * low - 0.035 * k - 0.03 * open;
  ARGS[1] = (4 + 9 * low + 15 * k - 6 * wind - 9 * open) * DEG;
  ARGS[2] = 7 * DEG * turn * (low - 0.5 * open);
  ARGS[3] = 9 * DEG * turn * k;
  trunkA(p);
  p.chestPitch -= 7 * DEG * open;
  p.headPitch = (-6 * low + 10 * k - 17 * open) * DEG;
  p.lookWeight = 0.15;
  const br = 0.012 * open;
  p.girdleHit.y += br;
  p.girdleOff.y += br;
  const on = sm(t, 0, 0.2) * (1 - sm(t, end + 1.0, end + 1.7));
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  // the hitting fist round the handle, the racket up and across in front
  const rp = _c;
  rp.x = 0.1 + 0.18 * open;
  rp.y = -0.12 - 0.22 * k - 0.22 * open + 0.08 * wind + shake;
  rp.z = 0.3 - 0.06 * k - 0.1 * open;
  rp.applyQuaternion(_cq).add(_sh);
  N[0] = on;
  vLerp(p.racketPos, rp);
  _a.x = -0.35 + 0.75 * open;
  _a.y = 0.85 - 0.35 * k - 0.45 * open;
  _a.z = 0.4 + 0.3 * k + 0.35 * open;
  _a.applyQuaternion(_cq);
  _b.x = 0.9;
  _b.y = 0.2;
  _b.z = 0.1;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, _q);
  N[0] = on;
  qSlerp(p.racketQuat, _q);
  p.hitPole.x = 0.3 + 0.5 * on;
  p.hitPole.y = -0.3 - 0.7 * on;
  p.hitPole.z = -1 + 0.7 * on;
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = -0.05 * (1 - on) + on * (0.02 - 0.22 * open);
  oh.y = -0.55 * (1 - on) + on * (0.02 - 0.32 * k - 0.36 * open + 0.1 * wind - shake);
  oh.z = 0.08 * (1 - on) + on * (0.3 - 0.1 * k - 0.1 * open);
  oh.applyQuaternion(_cq).add(_sh);
  _a.x = 0.1 - 0.4 * open * on;
  _a.y = -1 + on * (1.8 - 0.9 * k - 1.0 * open);
  _a.z = 0.15 + 0.35 * on;
  _a.applyQuaternion(_cq);
  _b.x = 0.9;
  _b.y = 0;
  _b.z = -0.3;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -0.6;
  p.offPole.y = -1;
  p.offPole.z = -0.3;
}

// What a player does with the time between points, on top of the blended base
// pose (BaseLayer.updateIdle picks when and which; third audit: everybody
// stood there swaying). ctx.strings: the racket up in front, the off hand's
// fingers straighten the strings, the eyes on them. ctx.tug: the off hand
// lets go and plucks the shirt off the skin (style[1]: at the hitting
// shoulder, or low at the front). Both 0..1 with their own clock ctx.habitT.
const _hq = new THREE.Quaternion();
// The off hand from where the pose has it (on the throat, beside the thigh or
// on its way) to _c, orientation _hq, by ARGS[0].
function offHandTo(p) {
  const g = ARGS[0];
  const on = p.offOnRacket * (1 - g);
  const k = on < 0.999 ? g / (1 - on) : 0;
  N[0] = k;
  vLerp(p.offHandPos, _c);
  N[0] = k;
  qSlerp(p.offHandQuat, _hq);
  p.offOnRacket = on;
}
export function habits(p, ctx) {
  const st = ctx.strings;
  const tug = ctx.tug;
  const brow = ctx.brow;
  if (st <= 0 && tug <= 0 && brow <= 0) return;
  const t = ctx.habitT;
  chestFrame(p, _cp, _cq);
  if (st > 0) {
    const roll = 0.25 * Math.sin(t * 2.1) * st;
    _c.x = 0.07;
    _c.y = -0.17;
    _c.z = 0.23;
    _c.applyQuaternion(_cq).add(_cp);
    N[0] = st;
    vLerp(p.racketPos, _c);
    _a.x = -0.35;
    _a.y = 0.5;
    _a.z = 0.79;
    _a.applyQuaternion(_cq);
    _b.x = 0.35 + roll;
    _b.y = 0.8;
    _b.z = -0.45 + 0.3 * roll;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _hq);
    // (at the throat until the racket is there)
    let g = (st - 0.2) / 0.75;
    g = g < 0 ? 0 : g > 1 ? 1 : g;
    g = g * g * (3 - 2 * g);
    N[0] = st;
    qSlerp(p.racketQuat, _hq);
    const strum = 0.018 * Math.sin(t * 8) + 0.02 * Math.sin(t * 2.3);
    _c.x = -0.09 + strum;
    _c.y = 0.1 + 0.5 * strum;
    _c.z = 0.47;
    _c.applyQuaternion(_cq).add(_cp);
    _a.x = -0.35;
    _a.y = 0.45;
    _a.z = 0.82;
    _a.applyQuaternion(_cq);
    _b.x = -0.1;
    _b.y = -0.85;
    _b.z = 0.5;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _hq);
    ARGS[0] = g;
    offHandTo(p);
    p.headPitch += (24 + 3 * Math.sin(t * 1.7)) * DEG * st;
    p.lookWeight *= 1 - 0.9 * st;
    p.spinePitch += 3 * DEG * st;
  } else if (brow > 0) {
    // the wristband across the brow, the head coming down to meet it
    const across = sm(t, 0.5, 1.05);
    _c.x = -0.12 + 0.13 * across;
    _c.y = 0.365 + 0.015 * Math.sin(Math.PI * across);
    _c.z = 0.2;
    _c.applyQuaternion(_cq).add(_cp);
    _a.x = 0.9;
    _a.y = 0.38;
    _a.z = 0.1;
    _a.applyQuaternion(_cq);
    _b.x = -0.1;
    _b.y = 0;
    _b.z = -1;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _hq);
    ARGS[0] = brow;
    offHandTo(p);
    p.offPole.x += (-0.9 - p.offPole.x) * brow;
    p.offPole.y += (-0.6 - p.offPole.y) * brow;
    p.offPole.z += (0.35 - p.offPole.z) * brow;
    p.headPitch += 13 * DEG * brow;
    p.lookWeight *= 1 - 0.7 * brow;
    p.spinePitch += 2 * DEG * brow;
  } else {
    // out to the shirt, two plucks, back to the throat
    const pull = tug * Math.max(Math.exp(-(((t - 0.52) / 0.09) ** 2)), 0.8 * Math.exp(-(((t - 0.86) / 0.09) ** 2)));
    const seam = ctx.style[1] > 0.5 ? 1 : 0;
    _c.x = seam ? 0.15 : -0.05;
    _c.y = (seam ? 0.19 : -0.2) + 0.02 * pull;
    _c.z = (seam ? 0.14 : 0.17) + (seam ? 0.05 : 0.09) * pull;
    _c.applyQuaternion(_cq).add(_cp);
    _a.x = seam ? 0.85 : 0.75;
    _a.y = seam ? 0.45 : 0.1;
    _a.z = -0.05;
    _a.applyQuaternion(_cq);
    _b.x = 0.05;
    _b.y = 0;
    _b.z = -1;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _hq);
    ARGS[0] = tug;
    offHandTo(p);
    p.offPole.x += (-0.7 - p.offPole.x) * tug;
    p.offPole.y += (-0.8 - p.offPole.y) * tug;
    p.offPole.z += (0.1 - p.offPole.z) * tug;
    p.headPitch += 5 * DEG * tug;
    p.chestYaw += (seam ? -4 : 2) * DEG * tug;
    p.chestBend += 2.5 * DEG * pull;
  }
}

// Lost: head tipped back at the sky, the off hand on the back of the cap,
// then the chin comes down.
function lookUpPose(p, ctx) {
  const t = ctx.dejectedTime;
  const up = sm(t, 0.15, 0.7) * (1 - 0.6 * sm(t, 1.8, 2.6));
  const hand = sm(t, 0.05, 0.5) * (1 - sm(t, 2.2, 2.8));
  ARGS[0] = DIM.pelvisHeight - 0.02;
  ARGS[1] = (3 - 4 * up) * DEG;
  ARGS[2] = 0.03 * Math.sin(ctx.time * 0.7);
  ARGS[3] = 6 * DEG * hand;
  trunkA(p);
  p.chestPitch -= 6 * DEG * up;
  p.headPitch = -30 * DEG * up + 10 * DEG * (1 - up);
  p.lookWeight = 0.1;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  offHandDefaults(p);
  // the hand from beside the thigh up onto the back of the head
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = -0.04 + (0.19 - -0.04) * hand;
  oh.y = -0.56 + (0.27 - -0.56) * hand;
  oh.z = 0.06 + (-0.05 - 0.06) * hand;
  oh.applyQuaternion(_cq).add(_sh);
  _a.x = 0.6 * hand;
  _a.y = -1 + (0.25 - -1) * hand;
  _a.z = 0.1 + (0.65 - 0.1) * hand;
  _a.applyQuaternion(_cq);
  _b.x = 1 - 0.9 * hand;
  _b.y = -0.75 * hand;
  _b.z = 0.1 + 0.4 * hand;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -1;
  p.offPole.y = -0.3 + 0.8 * hand;
  p.offPole.z = -0.5 + 0.6 * hand;
}

// A deep breath in the chest and the shoulders (w: how much, 0..1): what is
// left of the rally in a reaction that is held.
function heave(p, time, w) {
  const b = w * Math.sin(time * 3.4);
  p.chestPitch -= 0.032 * b;
  p.girdleHit.y += 0.007 * b;
  p.girdleOff.y += 0.007 * b;
}

// Lost: eyes down on the strings, straightening them with the off hand
// (the classic reset between points).
function stringsPose(p, ctx) {
  const t = ctx.dejectedTime;
  const r = sm(t, 0.1, 0.6);
  ARGS[0] = DIM.pelvisHeight - 0.025;
  ARGS[1] = (4 + 4 * r) * DEG;
  ARGS[2] = 0.03 * Math.sin(ctx.time * 0.6);
  ARGS[3] = 4 * DEG * r;
  trunkA(p);
  heave(p, ctx.time, r);
  // (second review: it goes on: the eyes run over the strings, the racket is
  // rolled in the fingers to look at the other half of the bed)
  const live = sm(t, 0.7, 1.1);
  const roll = live * (0.3 * Math.sin((t - 0.7) * 2.3) + 0.08 * Math.sin((t - 0.7) * 5.1));
  p.headPitch = (14 + 20 * r - 5 * live * Math.sin((t - 0.7) * 1.7)) * DEG;
  p.lookWeight = 0.1;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  if (r > 0) {
    // racket up in front, face toward the eyes (chest space)
    const rp = _c;
    rp.x = 0.08;
    rp.y = -0.18;
    rp.z = 0.22;
    rp.applyQuaternion(_cq).add(_cp);
    N[0] = r;
    vLerp(p.racketPos, rp);
    _a.x = -0.35;
    _a.y = 0.45;
    _a.z = 0.82;
    _a.applyQuaternion(_cq);
    _b.x = 0.1 + roll;
    _b.y = 0.85;
    _b.z = -0.5 + 0.3 * roll;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _q);
    N[0] = r;
    qSlerp(p.racketQuat, _q);
    p.hitPole.x = 0.6;
    p.hitPole.y = -1;
    p.hitPole.z = -0.3 - 0.7 * (1 - r);
  }
  offHandDefaults(p);
  // the fingers on the strings, straightening them (a small to and fro)
  const strum = (0.02 * Math.sin(t * 6.5) + 0.022 * Math.sin(t * 1.9)) * sm(t, 0.7, 0.9);
  const oh = p.offHandPos;
  shoulderOf(p, -1, _sh);
  oh.x = -0.02;
  oh.y = -0.55;
  oh.z = 0.08;
  oh.applyQuaternion(_cq).add(_sh);
  _c.x = -0.08 + strum;
  _c.y = 0.07 + 0.5 * strum;
  _c.z = 0.5;
  _c.applyQuaternion(_cq).add(_cp);
  N[0] = r;
  vLerp(oh, _c);
  _a.x = -0.35 * r;
  _a.y = -1 + 1.45 * r;
  _a.z = 0.1 + 0.72 * r;
  _a.applyQuaternion(_cq);
  _b.x = 1 - 1.1 * r;
  _b.y = -0.85 * r;
  _b.z = 0.5 * r;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -1;
  p.offPole.y = -0.6;
  p.offPole.z = -0.2;
}

// Won: the off palm taps the strings two or three times, the racket held up
// in front (the player's own applause), then the racket comes down.
// (polish pass 2 review)
function tapPose(p, ctx) {
  const t = ctx.celebrateTime;
  const r = sm(t, 0.1, 0.45) * (1 - sm(t, 1.9, 2.5));
  // the taps: 0 the palm on the strings .. 1 drawn back
  const w = (t - 0.5) * 3.4;
  const on = sm(t, 0.42, 0.55) * (1 - sm(t, 1.55, 1.7));
  const back = 0.5 - 0.5 * Math.cos(2 * Math.PI * w);
  const off = on * Math.sqrt(back) + (1 - on);
  ARGS[0] = DIM.pelvisHeight - 0.03 - 0.012 * on * (1 - back);
  ARGS[1] = (4 + 2 * r) * DEG;
  ARGS[2] = 0.05 * Math.sin(ctx.time * 0.9);
  ARGS[3] = 5 * DEG * r;
  trunkA(p);
  p.headPitch = (2 + 5 * on * (1 - back)) * DEG;
  p.lookWeight = 0.45;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  if (r > 0) {
    // racket upright in front, its face toward the off hand
    const rp = _c;
    rp.x = 0.14;
    rp.y = -0.14;
    rp.z = 0.3;
    rp.applyQuaternion(_cq).add(_cp);
    N[0] = r;
    vLerp(p.racketPos, rp);
    _a.x = -0.12;
    _a.y = 0.9;
    _a.z = 0.42;
    _a.applyQuaternion(_cq);
    _b.x = 0.82;
    _b.y = 0.05;
    _b.z = 0.57;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _q);
    N[0] = r;
    qSlerp(p.racketQuat, _q);
    p.hitPole.x = 0.6;
    p.hitPole.y = -1;
    p.hitPole.z = -0.3 - 0.7 * (1 - r);
  }
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = -0.04;
  oh.y = -0.55;
  oh.z = 0.08;
  oh.applyQuaternion(_cq).add(_sh);
  _c.x = 0.08 - 0.2 * off;
  _c.y = 0.24 - 0.03 * off;
  _c.z = 0.5;
  _c.applyQuaternion(_cq).add(_cp);
  N[0] = r;
  vLerp(oh, _c);
  // fingers up and forward, the palm across toward the strings
  _a.x = 0.1 * r;
  _a.y = -1 + 1.7 * r;
  _a.z = 0.15 + 0.6 * r;
  _a.applyQuaternion(_cq);
  _b.set(1, 0, 0.1).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -1;
  p.offPole.y = -0.9;
  p.offPole.z = -0.1;
}

// Lost after a long rally: upright, both hands on the hips, the racket
// trailing from the hitting hand, chin up for air (the breathing is
// BaseLayer.breathe's). (polish pass 2 review)
function hipsPose(p, ctx) {
  const t = ctx.dejectedTime;
  const r = sm(t, 0.05, 0.5);
  const sway = Math.sin(ctx.time * 0.8);
  ARGS[0] = DIM.pelvisHeight - 0.02;
  ARGS[1] = (4 - 5 * r) * DEG;
  ARGS[2] = 0.06 * sway;
  ARGS[3] = 0;
  trunkA(p);
  p.pelvis.x = 0.03 * sway;
  p.headPitch = (18 - 30 * sm(t, 0.9, 1.4) + 24 * sm(t, 2.0, 2.6)) * DEG;
  p.lookWeight = 0.15;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  const rp = _c;
  rp.x = 0.29;
  rp.y = p.pelvis.y + 0.04;
  rp.z = 0.02;
  N[0] = r;
  vLerp(p.racketPos, rp);
  _a.x = 0.55;
  _a.y = -0.5;
  _a.z = -0.65;
  _b.x = 0.4;
  _b.y = 0.85;
  _b.z = -0.3;
  quatFromYZ(_a, _b, _q);
  N[0] = r;
  qSlerp(p.racketQuat, _q);
  p.hitPole.x = 0.3 + 0.8 * r;
  p.hitPole.y = -0.3 + 0.3 * r;
  p.hitPole.z = -1 + 0.4 * r;
  offHandDefaults(p);
  p.offHandPos.x = -0.22;
  p.offHandPos.y = p.pelvis.y + 0.04;
  p.offHandPos.z = 0.03;
  _a.set(0.35, -0.9, 0.1);
  _b.set(1, 0, 0.2);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-1, 0, -0.55);
}

// Fist pump with the off hand: a hard one and a small one, and the arm comes
// down (fifth audit: it was held up, clenched, for a second; eighth: three of
// them, each with the hips down 10 cm, looked like squats).
function fistPumpPose(p, ctx) {
  const t = ctx.celebrateTime;
  // sharp pumps (fist driven down to the hip)
  // (pump(x) = exp(-((t - x) / 0.11)^2), written out)
  // (second audit: the arm alone did it. Now up out of the knees with the off
  // shoulder forward, then the fist snapped down, the shoulder pulled back
  // with it and the knees giving; slower out of it than in)
  const u0 = (t - 0.4) / (t < 0.4 ? 0.09 : 0.15);
  const u1 = (t - 0.9) / (t < 0.9 ? 0.09 : 0.19);
  const k = Math.max(Math.exp(-u0 * u0), 0.45 * Math.exp(-u1 * u1));
  const w0 = (t - 0.2) / 0.1;
  const w1 = (t - 0.69) / 0.09;
  const wind = (Math.exp(-w0 * w0) + 0.45 * Math.exp(-w1 * w1)) * (1 - k);
  // the arm sinks to the side, the hand still closed, the chin comes down
  const down = sm(t, 1.15, 2.1);
  ARGS[0] = DIM.pelvisHeight - (0.04 - 0.01 * down + 0.036 * k - 0.015 * wind);
  ARGS[1] = (5 + 17 * k - 5 * wind) * DEG;
  ARGS[2] = (-9 * k + 5 * wind) * DEG;
  ARGS[3] = (-8 - 17 * k + 13 * wind) * DEG;
  trunkA(p);
  p.chestBend -= 5 * DEG * k;
  p.headPitch = (-14 * (1 - k) * (1 - down) + 6 * k + 4 * down) * DEG;
  p.lookWeight = 0.15;
  // racket arm relaxed, a little out to the side
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  p.racketPos.set(0.12, -0.52, 0.12).applyQuaternion(_cq).add(_sh);
  _a.set(0.25, -0.2, 0.95).applyQuaternion(_cq);
  _b.set(1, 0, 0).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.eastern);
  p.hitPole.set(0.4, -0.3, -1);
  // off arm: fist up at shoulder height, pulled down to the hip on each pump
  p.offOnRacket = 0;
  shoulderOf(p, -1, _sh);
  const up = 1 - k + 0.15 * wind;
  const oh = p.offHandPos;
  oh.x = -0.1 + (-0.06 - -0.1) * up;
  oh.y = -0.36 + (0.2 - -0.36) * up;
  oh.z = 0.16 + (0.26 - 0.16) * up;
  oh.x += (-0.07 - oh.x) * down;
  oh.y += (-0.56 - oh.y) * down;
  oh.z += (0.1 - oh.z) * down;
  oh.applyQuaternion(_cq).add(_sh);
  _a.x = 0.1;
  _a.y = -0.3 + (0.9 - -0.3) * up;
  _a.y += (-1 - _a.y) * down;
  _a.z = 0.4;
  _a.applyQuaternion(_cq);
  _b.set(0.9, 0, -0.3).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  const op = p.offPole;
  op.x = -0.5;
  op.y = -1;
  op.z = 0.1 + (-0.4 - 0.1) * up;
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}

// Dejected: head down, shoulders rounded, racket hanging, off hand on the hip.
function slumpPose(p, ctx) {
  const sway = Math.sin(ctx.time * 0.7);
  ARGS[0] = DIM.pelvisHeight - 0.02;
  ARGS[1] = 4 * DEG;
  ARGS[2] = 0.04 * sway;
  ARGS[3] = 0;
  trunkA(p);
  p.spinePitch = 6 * DEG;
  p.chestPitch = 12 * DEG;
  // (second review: it goes on: a heavy breath, the head rolled slowly to a
  // side and lifted for a glance, the racket swinging a little from the hand)
  const t = ctx.dejectedTime;
  const live = sm(t, 0.7, 1.2);
  p.headPitch = (38 - 13 * live * sm(Math.sin((t - 0.7) * 1.5), 0.2, 0.9)) * DEG;
  p.chestYaw += 5 * DEG * live * Math.sin((t - 0.7) * 1.1);
  p.lookWeight = 0.15;
  p.girdleHit.set(0, -0.025, 0.02);
  p.girdleOff.set(0, -0.025, 0.02);
  heave(p, ctx.time, 1);
  const swing = 0.16 * live * Math.sin((t - 0.7) * 2.6);
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  // (the racket hangs down and a little forward and out: straight down it
  // lay along the thigh, the frame through the leg - round 6 test)
  p.racketPos.set(0.09, -0.59, 0.05).applyQuaternion(_cq).add(_sh);
  _a.set(0.32, -0.85, 0.42);
  _a.z += swing;
  _b.set(0.9, 0.3, 0);
  quatFromYZ(_a, _b, p.racketQuat);
  p.gripQuat.copy(GRIP.eastern);
  p.hitPole.set(0.3, -0.2, -1);
  // hand on the hip
  p.offOnRacket = 0;
  p.offHandPos.set(-0.2, 1.0, 0.03).applyQuaternion(_q.identity()).add(_c.set(0, 0, 0));
  p.offHandPos.y = p.pelvis.y + 0.03;
  _a.set(0.35, -0.9, 0.1);
  _b.set(1, 0, 0.2);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.set(-1, 0, -0.5);
  p.offGripY = OFF_GRIP_Y.throat;
  p.offGripQuat.copy(GRIP.throat);
}

// --- round 6 reactions (aiPlayer REACT picks them) -----------------------------

// The off hand from hanging at the side (u = 0) to raised with the fingers
// up (u = 1), palm forward: the fingers turn up through the front (a
// straight blend of "down" and "up" would pass through nothing). Chest
// frame in _cq; u and the palm's final x in ARGS[0], ARGS[1] (no double
// crosses a call: see N in ik.js); writes p.offHandQuat.
function offHandRaise(p) {
  const u = ARGS[0];
  const palmX = ARGS[1];
  const th = Math.PI * u;
  _a.x = 0;
  _a.y = -Math.cos(th);
  _a.z = 0.15 + 0.85 * Math.sin(th);
  _a.applyQuaternion(_cq);
  _b.x = 1 + (palmX - 1) * u;
  _b.y = 0.1 * u;
  _b.z = 0.1 + 0.9 * u;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
}
// the off hand hanging beside the thigh (chest frame _cq, off shoulder _sh)
function offHandHanging(p) {
  const oh = p.offHandPos;
  oh.x = -0.06;
  oh.y = -0.58;
  oh.z = 0.06;
  oh.applyQuaternion(_cq).add(_sh);
  _a.set(0, -1, 0.15).applyQuaternion(_cq);
  _b.set(1, 0, 0.1).applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -0.6;
  p.offPole.y = -0.4;
  p.offPole.z = -1;
}

// Won on a net cord: the off hand up, palm to the opponent - sorry about
// that one - and a small nod.
function apologyPose(p, ctx) {
  const t = ctx.celebrateTime;
  const up = sm(t, 0.12, 0.42) * (1 - sm(t, 1.5, 2.0));
  const nod = Math.exp(-(((t - 0.6) / 0.18) ** 2));
  ARGS[0] = DIM.pelvisHeight - 0.03;
  ARGS[1] = 3 * DEG;
  ARGS[2] = 0.03 * Math.sin(ctx.time * 0.7);
  ARGS[3] = -4 * DEG * up;
  trunkA(p);
  p.headPitch = 9 * DEG * nod;
  p.lookWeight = 0.8;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = -0.06 + (-0.1 - -0.06) * up;
  oh.y = -0.58 + (0.1 - -0.58) * up;
  oh.z = 0.06 + (0.26 - 0.06) * up;
  oh.applyQuaternion(_cq).add(_sh);
  ARGS[0] = up;
  ARGS[1] = 0;
  offHandRaise(p);
  p.offPole.x = -1;
  p.offPole.y = -0.6 * up - 0.4 * (1 - up);
  p.offPole.z = -0.3 - 0.7 * (1 - up);
}

// Showman, a big point won: both arms up and wide, the racket at the sky,
// chin up, turning to one stand and then the other.
function crowdPose(p, ctx) {
  const t = ctx.celebrateTime;
  const up = sm(t, 0.1, 0.6) * (1 - sm(t, 1.9, 2.6));
  const pump = 0.03 * Math.sin(t * 7) * sm(t, 0.6, 0.75) * (1 - sm(t, 1.4, 1.7));
  ARGS[0] = DIM.pelvisHeight - 0.03;
  ARGS[1] = (3 - 7 * up) * DEG;
  ARGS[2] = 0.22 * Math.sin(t * 1.7) * up;
  ARGS[3] = 0;
  trunkA(p);
  p.headPitch = -16 * DEG * up;
  p.lookWeight = 0.2;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  if (up > 0) {
    const rp = _c;
    rp.x = 0.2;
    rp.y = 0.4 + pump;
    rp.z = 0.08;
    rp.applyQuaternion(_cq).add(_sh);
    N[0] = up;
    vLerp(p.racketPos, rp);
    _a.x = 0.3;
    _a.y = 0.95;
    _a.z = 0.05;
    _a.applyQuaternion(_cq);
    _b.x = 0;
    _b.y = -0.1;
    _b.z = 1;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _q);
    N[0] = up;
    qSlerp(p.racketQuat, _q);
    p.hitPole.x = 1;
    p.hitPole.y = -0.6 * up - 0.3 * (1 - up);
    p.hitPole.z = -0.2 - 0.8 * (1 - up);
  }
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = -0.06 + (-0.22 - -0.06) * up;
  oh.y = -0.58 + (0.4 + pump - -0.58) * up;
  oh.z = 0.06 + (0.08 - 0.06) * up;
  oh.applyQuaternion(_cq).add(_sh);
  ARGS[0] = up;
  ARGS[1] = -0.2;
  offHandRaise(p);
  p.offPole.x = -1;
  p.offPole.y = -0.6 * up - 0.4 * (1 - up);
  p.offPole.z = -0.3 - 0.7 * (1 - up);
}

// Lost a long rally: bent over, hands on the thighs above the knees,
// getting the breath back (the base layer's breathing heaves the trunk),
// then up again. The racket lies forward and out from the hitting hand,
// clear of the legs.
function kneesPose(p, ctx) {
  const t = ctx.dejectedTime;
  const k = sm(t, 0.1, 0.65) * (1 - sm(t, 2.7, 3.4));
  // (second audit: frozen a third of the time. The back heaves with the
  // breath, the knees giving under it, the head drops between the arms and
  // comes up for a look; the breath is BaseLayer.breathe's)
  const b = ctx.breath * k;
  const down = sm(t, 0.7, 1.1) * (1 - sm(t, 1.7, 2.2));
  ARGS[0] = DIM.pelvisHeight - 0.02 - 0.17 * k + 0.012 * b;
  ARGS[1] = (4 + 50 * k - 3.5 * b) * DEG;
  ARGS[2] = 0;
  ARGS[3] = 0;
  trunkA(p);
  p.pelvis.x = 0.02 * k * Math.sin(t * 1.9);
  p.spinePitch += 2 * DEG * b;
  p.headPitch = (-22 + 20 * down - 3 * b) * DEG * k;
  p.girdleHit.set(0, 0.012 * b, 0);
  p.girdleOff.set(0, 0.012 * b, 0);
  p.lookWeight = 0.15;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  if (k > 0) {
    // the hitting hand on the thigh (body space), the racket forward and out
    _c.x = 0.17;
    _c.y = 0.6;
    _c.z = 0.24;
    N[0] = k;
    vLerp(p.racketPos, _c);
    _a.set(0.45, -0.5, 0.74);
    _b.set(0.85, 0.3, -0.2);
    quatFromYZ(_a, _b, _q);
    N[0] = k;
    qSlerp(p.racketQuat, _q);
    p.hitPole.x = 1;
    p.hitPole.y = 0.2 * k - 0.3 * (1 - k);
    p.hitPole.z = -0.3 - 0.7 * (1 - k);
  }
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  offHandHanging(p);
  if (k > 0) {
    // the off hand flat on the other thigh
    _c.x = -0.15;
    _c.y = 0.62;
    _c.z = 0.24;
    N[0] = k;
    vLerp(p.offHandPos, _c);
    _a.set(0.05, -0.55, 1);
    _b.set(0.2, -1, -0.25);
    quatFromYZ(_a, _b, _q);
    N[0] = k;
    qSlerp(p.offHandQuat, _q);
    p.offPole.x = -1;
    p.offPole.y = 0.2 * k - 0.4 * (1 - k);
    p.offPole.z = -0.3 - 0.7 * (1 - k);
  }
}

// Lost on a net cord, or a call overturned: arms out, palms up, a shrug -
// what can you do.
function armsOutPose(p, ctx) {
  const t = ctx.dejectedTime;
  const u = sm(t, 0.1, 0.4) * (1 - sm(t, 1.5, 2.1));
  ARGS[0] = DIM.pelvisHeight - 0.02;
  ARGS[1] = 2 * DEG;
  ARGS[2] = 0;
  ARGS[3] = 0;
  trunkA(p);
  p.girdleHit.y = 0.035 * u;
  p.girdleOff.y = 0.035 * u;
  p.headPitch = -6 * DEG * u;
  p.chestBend = 4 * DEG * u;
  p.lookWeight = 0.6;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  if (u > 0) {
    const rp = _c;
    rp.x = 0.24;
    rp.y = -0.36;
    rp.z = 0.24;
    rp.applyQuaternion(_cq).add(_sh);
    N[0] = u;
    vLerp(p.racketPos, rp);
    _a.x = 0.5;
    _a.y = 0.12;
    _a.z = 0.85;
    _a.applyQuaternion(_cq);
    _b.x = 0;
    _b.y = 1;
    _b.z = 0;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _q);
    N[0] = u;
    qSlerp(p.racketQuat, _q);
    p.hitPole.x = 0.5;
    p.hitPole.y = -1;
    p.hitPole.z = -0.4;
  }
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  const oh = p.offHandPos;
  oh.x = -0.06 + (-0.26 - -0.06) * u;
  oh.y = -0.58 + (-0.34 - -0.58) * u;
  oh.z = 0.06 + (0.24 - 0.06) * u;
  oh.applyQuaternion(_cq).add(_sh);
  _a.x = -0.5 * u;
  _a.y = -1 + 1.05 * u;
  _a.z = 0.15 + 0.7 * u;
  _a.applyQuaternion(_cq);
  _b.x = 1 - u;
  _b.y = u;
  _b.z = 0.1 - 0.1 * u;
  _b.applyQuaternion(_cq);
  quatFromYZ(_a, _b, p.offHandQuat);
  p.offPole.x = -0.6;
  p.offPole.y = -1;
  p.offPole.z = -0.4;
}

// Fiery, after a double fault or a break point lost: one short, angry
// swipe of the racket at the air low beside the body (kept out to the
// hitting side, clear of the legs), a shake of the head, then it hangs.
function swipePose(p, ctx) {
  const t = ctx.dejectedTime;
  const lift = sm(t, 0.08, 0.5) * (1 - sm(t, 0.55, 1.0));
  const down = sm(t, 0.55, 1.0) * (1 - sm(t, 1.35, 1.95));
  const shake = 0.12 * Math.sin(t * 10) * sm(t, 0.6, 0.75) * (1 - sm(t, 1.3, 1.6));
  ARGS[0] = DIM.pelvisHeight - 0.03 - 0.03 * down;
  ARGS[1] = (5 + 8 * down) * DEG;
  ARGS[2] = 0.08 * lift - 0.06 * down;
  ARGS[3] = 0.1 * lift - 0.12 * down + shake;
  trunkA(p);
  p.headPitch = (8 + 16 * down) * DEG;
  p.lookWeight = 0.15;
  shoulderOf(p, 1, _sh);
  chestFrame(p, _cp, _cq);
  racketHanging(p);
  // lifted: the hand at the hip out to the side, the racket up and back;
  // swiped: the hand low and out, the racket down and out
  const w = lift + down;
  if (w > 0) {
    const rp = _c;
    rp.x = 0.2 * lift + 0.26 * down;
    rp.y = -0.32 * lift - 0.5 * down;
    rp.z = 0.12 * lift + 0.14 * down;
    rp.x += 0.08 * (1 - w);
    rp.y += -0.56 * (1 - w);
    rp.z += 0.06 * (1 - w);
    rp.applyQuaternion(_cq).add(_sh);
    N[0] = w > 1 ? 1 : w;
    vLerp(p.racketPos, rp);
    _a.x = 0.3 * lift + 0.55 * down;
    _a.y = 0.55 * lift - 0.75 * down;
    _a.z = -0.2 * lift + 0.35 * down;
    _a.applyQuaternion(_cq);
    // (a face hint across the swipe's plane: never along the shaft)
    _b.x = 0.2;
    _b.y = 0.4;
    _b.z = 1;
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, _q);
    N[0] = w > 1 ? 1 : w;
    qSlerp(p.racketQuat, _q);
  }
  offHandDefaults(p);
  shoulderOf(p, -1, _sh);
  offHandHanging(p);
}
