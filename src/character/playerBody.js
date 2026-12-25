// The animated tennis player (AI opponent, and the near-side AI in the
// desktop exhibition). Consumes the AI brain's PlayerPose every frame and
// drives a procedural skinned body:
//
//   base layer  : ready / shuffle / crossover-run / backpedal / walk / idle /
//                 celebrate / dejected / pre-serve, plus the split-step hop
//   stroke layer: keyed trunk + arms with an analytic forward swing that puts
//                 the string-bed centre on pose.stroke.contactPoint at t = 0
//   feet        : world-planted stepping (no skating) + two-bone leg IK
//   head        : tracks pose.lookAt within neck limits, still on the contact
//   hands       : grip / open / cup shapes blended per hand from what the body
//                 is doing (racket hold, ball in hand, toss, balance arm, fist)
//   wrist       : the solver swivels the elbow (and re-aims a free off hand)
//                 so the hand stays inside a real wrist's range
//
// Layers are cross-faded through a snapshot of the last output, so changes of
// action never pop. All animation is computed in body space (x toward the
// hitting arm), and a right-hander is the mirror image of the authored
// left-hand frame (the rig is scaled by -1 in x). update() allocates nothing.
import * as THREE from 'three';
import { still } from '../app/stillObjects.js';
import { STROKES } from './strokeSpec.js';
import { PoseParams, SkeletonSolver, BONE_COUNT, BONE, DIM, PELVIS_VMAX, SW_STAY, PELVIS_ACC, PELVIS_W, JUMP_HEEL, RACKET_HEAD_Y, RACKET_GRIP_Y, chestFrame, shoulderOf } from './skeleton.js';
import { Stepper, BaseLayer, FootRequest, slideRequest, PUSH } from './locomotion.js';
import { SPRINT, StrokeLayer, STROKE_DEFS } from './strokes.js';
import { buildBody, buildOf, buildRacket, buildShadow } from './bodyMesh.js';
import { sunLine } from './sunLine.js';
import { SLEEVE_BONE, REST_DIR, GIRDLE, shoulderIn } from './sleeveMesh.js';
import { quatPelvis, DEG, N, qAxisAngle, qSlerp, qFromUnitVectors, vNormalize, vLerp, vDistance, hypot2N } from './ik.js';

// Body space <-> world for a player at `pos` facing `yaw`, mirrored for a
// right-hander so body +x is always the hitting side.
class BodyFrame {
  constructor(mirror, scale = 1) {
    this.pos = new THREE.Vector3();
    this.scale = scale; // the player's height over the rig's 1.85 m (cast.js): body space is the rig's own metres
    this.yaw = 0;
    this.mirror = mirror;
    this.velocity = new THREE.Vector3();
    this.c = 1;
    this.s = 0;
  }
  setYaw(y) {
    N[0] = y;
    this.setYawN();
  }
  // setYaw with the yaw in N[0] (see N in ik.js)
  setYawN() {
    const y = N[0];
    this.yaw = y;
    this.c = Math.cos(y);
    this.s = Math.sin(y);
  }
  // (the four below write the components rather than out.set(x, y, z): no
  // double crosses a call, see N in ik.js)
  bodyToWorld(b, out) {
    const x = this.mirror * b.x * this.scale;
    const z = b.z * this.scale;
    const ox = x * this.c + z * this.s + this.pos.x;
    const oy = b.y * this.scale + this.pos.y;
    const oz = -x * this.s + z * this.c + this.pos.z;
    out.x = ox;
    out.y = oy;
    out.z = oz;
    return out;
  }
  worldToBody(w, out) {
    const dx = (w.x - this.pos.x) / this.scale;
    const dz = (w.z - this.pos.z) / this.scale;
    const ox = this.mirror * (dx * this.c - dz * this.s);
    const oy = (w.y - this.pos.y) / this.scale;
    const oz = dx * this.s + dz * this.c;
    out.x = ox;
    out.y = oy;
    out.z = oz;
    return out;
  }
  dirBodyToWorld(b, out) {
    const x = this.mirror * b.x;
    const z = b.z;
    const ox = x * this.c + z * this.s;
    const oy = b.y;
    const oz = -x * this.s + z * this.c;
    out.x = ox;
    out.y = oy;
    out.z = oz;
    return out;
  }
  dirWorldToBody(w, out) {
    const ox = this.mirror * (w.x * this.c - w.z * this.s);
    const oy = w.y;
    const oz = w.x * this.s + w.z * this.c;
    out.x = ox;
    out.y = oy;
    out.z = oz;
    return out;
  }
  // rotate a world direction by a yaw expressed in body space
  rotateWorldDirAboutUp(dir, bodyAngle) {
    N[0] = bodyAngle;
    return this.rotateWorldDirAboutUpN(dir);
  }
  // ... with the angle in N[0] (see N in ik.js)
  rotateWorldDirAboutUpN(dir) {
    const a = this.mirror * N[0];
    const c = Math.cos(a);
    const s = Math.sin(a);
    const x = dir.x;
    const z = dir.z;
    dir.x = x * c + z * s;
    dir.z = -x * s + z * c;
    return dir;
  }
}

// softHips: m/s^2, and the rates at which the rest is made up (rad/s: usual, just before a hit)
const HIPS_ACC = 90;
const HIPS_SOFT = [12, 24];

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _look = new THREE.Vector3();
const _cp = new THREE.Vector3();
const _cq = new THREE.Quaternion();
const _cqi = new THREE.Quaternion();
const _z = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _ank = [new THREE.Vector3(), new THREE.Vector3()];
const _qh = new THREE.Quaternion();
const _qg = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
const _qinv = new THREE.Quaternion();
const _wr = new THREE.Vector3();
const _sh = new THREE.Vector3();
const _piv = new THREE.Vector3();
const _r = new THREE.Vector3();
const _dd = new THREE.Vector3();
const _ax = new THREE.Vector3();
const _Y = new THREE.Vector3(0, 1, 0);
const _tb = new THREE.Vector3();
const _qo = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
const V_PALM = new THREE.Vector3(DIM.palm[0], DIM.palm[1], DIM.palm[2]);
const V_SPINE = new THREE.Vector3(0, DIM.pelvisToSpine, 0);
const SERVE_GRIP = Object.freeze([-0.4, 3.5]); // from this clip time a serving hand turns to the grip its contact is planned with (SkeletonSolver.psiPull)
// window4(L.tau, L.tA + w[0], L.tA + w[1], w[2], w[3]) -> N[3], for the stroke
// layer L (written out: see N in ik.js)
const W_HEEL = new Float64Array([-0.4, -0.2, 0.05, 0.2]); // jump: up on the toes
function strokeWindow(L, w) {
  const t = L.tau;
  let u;
  if (t < L.tA + w[1]) {
    const a = L.tA + w[0];
    u = (t - a) / (L.tA + w[1] - a);
  } else u = (t - w[2]) / (w[3] - w[2]);
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  const sm = u * u * (3 - 2 * u);
  N[3] = t < L.tA + w[1] ? sm : 1 - sm;
}
// out = slerp(a, b, W1[0]) the short way round, unless that lands far from
// `ref` (last frame) and the long way does not (written out, no
// allocation; see N in ik.js)
const W1 = new Float64Array(1);
// the ponytail's lag (writeTail)
export const TAIL = Object.freeze({ follow: 9, share: 0.85, max: 0.5 });
const _tl = new THREE.Quaternion();
const _tq = new THREE.Quaternion();
const _sr = new THREE.Vector3(); // writeSleeves
const _sd = new THREE.Vector3();
const _sj = new THREE.Vector3();
function slerpNear(out, a, b, ref) {
  const t = W1[0];
  const d = a._x * b._x + a._y * b._y + a._z * b._z + a._w * b._w;
  let bestX = 0;
  let bestY = 0;
  let bestZ = 0;
  let bestW = 1;
  let best = -1;
  for (let k = 0; k < 2; k++) {
    const sg = k === 0 ? (d < 0 ? -1 : 1) : d < 0 ? 1 : -1;
    const c = d * sg;
    let s0 = 1 - t;
    let s1 = t;
    if (c < 0.9995) {
      if (c < -0.9995) continue; // a full turn apart: no unique path that way
      const th = Math.acos(c);
      const si = Math.sin(th);
      s0 = Math.sin((1 - t) * th) / si;
      s1 = Math.sin(t * th) / si;
    }
    let x = a._x * s0 + b._x * sg * s1;
    let y = a._y * s0 + b._y * sg * s1;
    let z = a._z * s0 + b._z * sg * s1;
    let w = a._w * s0 + b._w * sg * s1;
    const l = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
    x /= l;
    y /= l;
    z /= l;
    w /= l;
    const near = Math.abs(x * ref._x + y * ref._y + z * ref._z + w * ref._w);
    if (near > best) {
      best = near;
      bestX = x;
      bestY = y;
      bestZ = z;
      bestW = w;
    }
    // the short way unless it jumps (> ~11 deg from last frame: the flip)
    if (k === 0 && near > 0.995) break;
  }
  out._x = bestX;
  out._y = bestY;
  out._z = bestZ;
  out._w = bestW;
  out._onChangeCallback();
}
// The racket's orientation between the running base pose (a) and the clip
// playing out (b): the shaft first, then the roll about
// it (slerpNear). The two can hold the racket rolled half a turn apart: a
// slerp of the whole orientation then swung the head through the torso
// (~10 cm deep on most forehands hit on the move). Weight W1[0].
const _ra = new THREE.Quaternion();
const _rb = new THREE.Quaternion();
const _rq = new THREE.Quaternion();
const _ya = new THREE.Vector3();
const _yb = new THREE.Vector3();
const _ym = new THREE.Vector3();
const OVER_TOP = 0.8;
function slerpRacket(out, a, b, ref) {
  _ya.set(0, 1, 0).applyQuaternion(a);
  _yb.set(0, 1, 0).applyQuaternion(b);
  // (over the top where the shafts point apart: opposite ones have no
  // shorter arc)
  const t = W1[0];
  const up = OVER_TOP * 4 * t * (1 - t) * 0.5 * (1 - _ya.dot(_yb));
  _ym.set(_ya.x + (_yb.x - _ya.x) * t, _ya.y + (_yb.y - _ya.y) * t + up, _ya.z + (_yb.z - _ya.z) * t);
  vNormalize(_ym);
  _ra.copy(a).premultiply(qFromUnitVectors(_rq, _ya, _ym));
  _rb.copy(b).premultiply(qFromUnitVectors(_rq, _yb, _ym));
  slerpNear(out, _ra, _rb, ref);
}
// The grip between the running base pose (a) and the clip playing out (b),
// weight W1[0], round the front of the trunk axis `c`: on a straight line from
// the off side to a hand pumping behind the hitting hip the racket went
// through the body (~10 cm deep on most forehands hit on the move).
// (last: that angle last frame; a hand that swings across the back meanwhile
// carries on instead of coming round the front in a frame)
function gripRound(out, a, b, c, last) {
  const t = W1[0];
  const ax = a.x - c.x;
  const az = a.z - c.z;
  const bx = b.x - c.x;
  const bz = b.z - c.z;
  const ra = Math.sqrt(ax * ax + az * az);
  const r = ra + (Math.sqrt(bx * bx + bz * bz) - ra) * t;
  let ha = Math.atan2(ax, az); // 0 in front, +-pi behind: never crossed
  if (last[0] < 9) {
    if (ha - last[0] > Math.PI) ha -= 2 * Math.PI;
    else if (last[0] - ha > Math.PI) ha += 2 * Math.PI;
  }
  last[0] = ha;
  const h = ha + (Math.atan2(bx, bz) - ha) * t;
  out.x = c.x + r * Math.sin(h);
  out.z = c.z + r * Math.cos(h);
}
// Head on the chest: at most NECK_YAW; out of a stroke a look further round
// than TORSO_FROM turns the trunk too, at most TORSO_MAX. A glance back
// while walking lasts GLANCE_LEN.
const NECK_YAW = 74 * DEG;
const NECK_SOFT = 62 * DEG; // the last of it comes softly, or the head would stop dead on a turning trunk
const TORSO_FROM = 45 * DEG;
const TORSO_MAX = 30 * DEG;
const HEAD_LEVEL = Object.freeze([0.7, 0.35, 0.95, 0.5]); // how level the head stays: always, up to a serve's hit, after it, in the other strokes
const HEAD_RATE = 9; // rad/s: the quickest the head turns on the neck
const GLANCE_LEN = 0.9;
const TORSO_SEP = 50 * DEG;
const HIPS_BACK = 0.9; // m/s: the hips' way back after a stroke (easeHips)
const STROKE_RELEASE = 0.4; // s: from a finished stroke back to the base layer
const RELEASE_TURN = 24; // rad/s: most the racket turns on the way
// A clay slide (the brain's pose.slide >= 0) fades the slide stance and the
// low hips in over SLIDE_IN s and out over SLIDE_OUT s; the body is sliding
// only while it moves faster than SLIDE_MIN m/s (and never in a jump: a
// serve or a smash keeps its own footwork).
const SLIDE_IN = 0.12;
const SLIDE_OUT = 0.25;
const SLIDE_MIN = 0.3;
const SET_OFF = 0.065; // m lower as he gets going
const BRAKE_DIP = 0.09; // m the hips sink as a run is checked
const FIX_FROM = 0.32; // s before the hit the lean out to it starts (reachFixup)
const FIX_ACC = 110; // rad/s^2: most each of the spine's two joints picks up speed for it
const FIX_BACK = 14; // 1/s: it goes again after the hit
const _lean = new Float64Array(2);
const FIX_LEAN = 0.68; // rad: most the trunk leans out for a ball beyond the arm (reachFixup)
const LEAP_VMAX = 2.48; // m/s: pelvis rate limit for the highest leaps (contact at the top of the range)
const BROKEN_OFF = Object.freeze([0.06, 0.2]); // m: a stroke given up, how far out and down the hand goes on its way back
const ACROSS_CLEAR = 0.1; // m: how far round the body a take-back to the off side carries the hand (from a run, the racket at the hip)
// The take-back (polish pass 2). Before PURSUE.window s from contact the
// racket follows the stroke's take-back no faster than PURSUE.vmax m/s at
// its head (body space): a stroke started late, its windup squeezed into
// the time left and faded in from the ready pose, whipped the head round at
// 12-15 m/s there (35 at a block). Whatever the racket is behind then, it
// makes up on a smooth curve inside the swing window, all of it by the
// forward swing's start (the stroke layer's tA): contact is untouched.
// Ground strokes and volleys; the serve and the overhead keep their own.
export const PURSUE = Object.freeze({ vmax: 8.5, window: -0.35 });
const HEAD_G = RACKET_HEAD_Y - RACKET_GRIP_Y;

export class PlayerBody {
  constructor({ handed = 'right', colors = {}, racketMesh = null, sun = sunLine(), made = null } = {}) {
    this.sun = sun; // where the stand's shade crosses them (sunLine.js; the presenter places it)
    this.handed = handed === 'left' ? 'left' : 'right';
    // (venue pass 5) their build (cast.js): the whole rig to their height, the shoulders drawn in or out
    const build = buildOf(colors);
    this.frame = new BodyFrame(this.handed === 'left' ? 1 : -1, build.height);
    this.shoulderIn = shoulderIn(build);
    this.group = new THREE.Group();
    this.group.name = 'playerBody';
    this.rig = new THREE.Group();
    this.rig.scale.set(this.frame.mirror * build.height, build.height, build.height);
    this.group.add(this.rig);

    const body = made || buildBody(colors, sun); // (made: a body's parts already built, src/app/jitWarm.js)
    this.mesh = body.mesh;
    this.bones = body.bones;
    this.triangles = body.triangles;
    // hand shapes: [grip, open, cup] weights per hand, hitting hand first
    this.hands = body.hands;
    this.handWeights = [new Float32Array([1, 0, 0]), new Float32Array([1, 0, 0])];
    this.handShown = [new Float32Array([1, 0, 0]), new Float32Array([1, 0, 0])];
    this.offFree = { cup: 0, fist: 0 }; // smoothed free-hand intent
    this._handRange = { start: 0, count: 0 };
    for (const b of this.bones) this.rig.add(b);
    this.rig.add(this.mesh);
    still(this.mesh);
    this.ownRacket = !racketMesh;
    this.racketMesh = racketMesh || buildRacket(colors, sun);
    // the ponytail (polish pass 2): its bone follows the head with a lag
    // (TAIL: a smoothed copy of the head's orientation, part of the
    // difference applied), pivoting at the band; no tail, it rides the head
    this.tailPivot = body.tailPivot;
    this.tailBone = this.bones[BONE_COUNT];
    this.tailQ = new THREE.Quaternion();
    this.racket = new THREE.Group();
    this.racket.name = 'racketMount';
    this.racket.add(this.racketMesh);
    still(this.racketMesh, ...this.racketMesh.children);
    this.rig.add(this.racket);
    this.shadow = buildShadow();
    this.group.add(this.shadow);

    this.solver = new SkeletonSolver();
    this.stepper = new Stepper();
    this.base = new BaseLayer();
    this.stroke = new StrokeLayer();
    // their own ways (second audit: every opponent moved the same): finishes,
    // off arm, serve routine; from their looks, so the same each time you meet
    {
      let h = 2166136261;
      for (const k of ['skin', 'hair', 'shirt', 'shorts', 'shoes']) h = Math.imul(h ^ (colors[k] ?? 0), 16777619) >>> 0;
      h = (h ^ (h >>> 15)) >>> 0;
      const y = this.stroke.style;
      y[0] = (h & 1023) / 1023;
      y[1] = ((h >>> 10) & 1023) / 1023;
      y[2] = ((h >>> 20) & 1023) / 1023;
      this.base.ctx.style.set(y);
    }
    this.stroke.release.divideScalar(build.height); // (the toss leaves the hand where the game says)
    this.out = new PoseParams();
    this.from = new PoseParams();
    this.req = new FootRequest();
    this.fade = 1;
    this.fadeDur = 0.2;
    this.strokeW = 0; // weight of the stroke footwork
    this.strokeOn = false;
    this.time = 0;
    this.started = false;
    this.headYaw = 0;
    this.trunkYaw = 0; // the chest's heading last frame (updateLook)
    this.headPitch = 0;
    this.torsoYaw = 0; // trunk turned toward a look target far to the side (rad)
    this.lookAway = 0; // 0..1 walking, eyes ahead instead of over the shoulder
    this.glanceT = 2.5; // s to the next glance back while walking (< 0: glancing)
    this.glanceN = 0;
    this.lookTarget = new THREE.Vector3();
    this.dt = 0; // this frame's (clamped) time step
    // stroke release (see update): s into it, -1 none; the last stroke's
    // inputs, played on by the body alone
    this.relT = -1;
    this.brokenOff = false; // a stroke given up before the hit is fading out
    this.hipLag = new Float64Array(5); // easeHips
    this.hipSoft = new Float64Array(10); // softHips
    this.setOff = 0; // 0..1 setting off (SET_OFF)
    this.setDip = 0; // m the hips are down for it
    this.hipFrames = 0;
    this.kneeUp = new Float64Array(1); // m the hips are held up by a knee near the court
    this.fixP = 0; // the reach fix-up's lean now (reachFixup)
    this.fixB = 0;
    this.relAng = new Float64Array(1); // gripRound's angle last frame (9: none)
    this.lookAdd = new Float64Array(3); // what the look added to the trunk's pose (updateLook)
    this.fixVP = 0; // ... and its last step
    this.fixVB = 0;
    this.relStroke = { type: 'forehand', contactPoint: new THREE.Vector3(), t: 0, swingDir: new THREE.Vector3(0, 0, 1), topspin: 0, power: 0 };
    this.relParams = new PoseParams();
    // clay slide: on, weight of its stance (0..1), travel direction (body
    // space, unit), the stance request; onSlide(position) is called when the
    // front foot lands sliding fast (a puff of clay; set by the presenter)
    this.slideOn = false;
    this.slideW = 0;
    this.slideDir = new THREE.Vector3(1, 0, 0);
    this.slideReq = new FootRequest();
    this.onSlide = null;
    // footfalls (round 8): onStep(e) for each foot that lands, a split step's
    // landing and a clay slide's start (the presenter plays them, see
    // src/audio/footsteps.js); e is reused: { kind 'step' | 'split' | 'slide',
    // position (world, the foot), speed (m/s), decel (m/s^2: the body's
    // horizontal braking, smoothed over ~0.1 s), foot (0 | 1) }
    this.onStep = null;
    this.stepEvent = { kind: 'step', position: new THREE.Vector3(), speed: 0, decel: 0, foot: 0 };
    this._pvx = 0;
    this._pvz = 0;
    this.decel = 0;
    // update() leaves the group's world matrices up to date (tests and tools
    // read the bones right after it). The presenter turns this off: three's
    // render updates the scene's matrices anyway, once a frame.
    this.updateWorld = true;
    // the take-back's pursuit (pursueRacket): last frame's racket (body
    // space), the lag behind the stroke's racket as the swing window opens
    // (position, orientation as a rotation on the left), and its state
    this.purPos = new THREE.Vector3();
    this.purQ = new THREE.Quaternion();
    this.purLagPos = new THREE.Vector3();
    this.purLagQ = new THREE.Quaternion();
    this.purState = 0; // 0 off, 1 pursuing, 2 making up the lag
    this.purT0 = 0; // stroke time the make-up began
    this.brakeW = 0; // 0..1 how hard a run is being checked
  }

  // The body's braking (smoothed) and this frame's footfalls to onStep.
  _footfalls(dt) {
    const v = this.frame.velocity;
    if (dt > 0) {
      const ps = Math.sqrt(this._pvx * this._pvx + this._pvz * this._pvz);
      // speed lost along the way it was going, per second
      const along = ps > 1e-6 ? (v.x * this._pvx + v.z * this._pvz) / ps : 0;
      const d = (ps - along) / dt;
      this.decel += ((d > 0 ? d : 0) - this.decel) * (1 - Math.exp(-dt / 0.1));
    }
    this._pvx = v.x;
    this._pvz = v.z;
    const st = this.stepper;
    if (!this.onStep || !(st.landed || st.slideStarted)) return;
    const e = this.stepEvent;
    e.speed = Math.sqrt(v.x * v.x + v.z * v.z);
    e.decel = this.decel;
    if (st.slideStarted) {
      const ft = st.feet[st.slideLead];
      e.kind = 'slide';
      e.foot = st.slideLead;
      e.speed = st.slideEntry;
      e.position.copy(ft.swinging ? ft.to : ft.plant);
      this.onStep(e);
      e.speed = Math.sqrt(v.x * v.x + v.z * v.z);
    }
    if (st.landedHop) {
      e.kind = 'split';
      e.foot = 0;
      e.position.copy(st.feet[0].plant).add(st.feet[1].plant).multiplyScalar(0.5);
      this.onStep(e);
      return;
    }
    for (let i = 0; i < 2; i++) {
      if (!((st.landed >> i) & 1)) continue;
      e.kind = 'step';
      e.foot = i;
      e.position.copy(st.feet[i].plant);
      this.onStep(e);
    }
  }

  // The racket head's speed cap before the swing window, and the make-up
  // after it (PURSUE). On this.out, after the layers and the fade.
  pursueRacket(s) {
    const o = this.out;
    const L = this.stroke;
    const P = this.purPos;
    const Q = this.purQ;
    const on = this.strokeOn && this.started && L.def && !L.def.isJump && L.type !== 'serve' && this.dt > 0;
    if (on && s.t < PURSUE.window) {
      // the head now (last frame's racket) and where the stroke wants it
      const q = o.racketQuat;
      const tx = o.racketPos.x + HEAD_G * 2 * (q._x * q._y - q._w * q._z);
      const ty = o.racketPos.y + HEAD_G * (1 - 2 * (q._x * q._x + q._z * q._z));
      const tz = o.racketPos.z + HEAD_G * 2 * (q._y * q._z + q._w * q._x);
      const px = P.x + HEAD_G * 2 * (Q._x * Q._y - Q._w * Q._z);
      const py = P.y + HEAD_G * (1 - 2 * (Q._x * Q._x + Q._z * Q._z));
      const pz = P.z + HEAD_G * 2 * (Q._y * Q._z + Q._w * Q._x);
      const dx = tx - px;
      const dy = ty - py;
      const dz = tz - pz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const step = PURSUE.vmax * this.dt;
      if (d > step) {
        // part of the way (position and orientation alike; the head's path
        // is near enough straight over a frame)
        const f = step / d;
        N[0] = f;
        vLerp(P, o.racketPos);
        W1[0] = f;
        slerpNear(_qo[0], Q, q, Q);
        Q.copy(_qo[0]);
        o.racketPos.copy(P);
        o.racketQuat.copy(Q);
      }
      this.purState = 1;
    } else if (on && this.purState === 1) {
      // the window opens: the lag the racket has (zero if none)
      this.purLagPos.subVectors(P, o.racketPos);
      this.purLagQ.copy(Q).multiply(_qinv.copy(o.racketQuat).invert());
      this.purState = 2;
      this.purT0 = s.t - this.dt;
      this.applyLag(s.t, L.tA);
    } else if (on && this.purState === 2) {
      if (s.t >= L.tA) this.purState = 0;
      else this.applyLag(s.t, L.tA);
    } else this.purState = 0;
    P.copy(o.racketPos);
    Q.copy(o.racketQuat);
  }

  // The lag, fading out between purT0 and tA (smoothstep).
  applyLag(t, tA) {
    const o = this.out;
    let u = (t - this.purT0) / Math.max(0.02, tA - this.purT0);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const k = 1 - u * u * (3 - 2 * u);
    if (k <= 0) return;
    o.racketPos.x += this.purLagPos.x * k;
    o.racketPos.y += this.purLagPos.y * k;
    o.racketPos.z += this.purLagPos.z * k;
    _qh.set(0, 0, 0, 1);
    N[0] = k;
    qSlerp(_qh, this.purLagQ);
    o.racketQuat.premultiply(_qh);
  }

  // Remembers the stroke's inputs (for the release after it).
  keepStroke(s) {
    const r = this.relStroke;
    r.type = s.type;
    r.contactPoint.copy(s.contactPoint);
    r.t = s.t;
    if (s.swingDir) r.swingDir.copy(s.swingDir);
    r.topspin = s.topspin ?? 0.5;
    r.power = s.power ?? 0.7;
  }

  // --- public API --------------------------------------------------------------
  update(dt, pose) {
    // (Per frame nothing here passes a double to a call or returns one - V8
    // boxes them when it does not inline the call: the layers read this
    // frame's dt from their own field, scalars go through N, and clamp /
    // lerp / smooth01 / window4 are written out. See N in ik.js.)
    const dt0 = Number.isFinite(dt) ? dt : 0;
    dt = dt0 < 0 ? 0 : dt0 > 0.1 ? 0.1 : dt0;
    this.dt = dt;
    this.time += dt;
    const f = this.frame;
    // root: follow the brain, smooth the yaw a little (no pops on a snap)
    const pp = pose.position;
    const jx = f.pos.x - pp.x;
    const jy = f.pos.y - pp.y;
    const jz = f.pos.z - pp.z;
    const jumped = !this.started || jx * jx + jy * jy + jz * jz > 1.5 * 1.5;
    f.pos.copy(pp);
    f.pos.y = Number.isFinite(pp.y) ? pp.y : 0;
    if (jumped) N[0] = pose.yaw || 0;
    else {
      const ya = (pose.yaw || 0) - f.yaw;
      const dy = Math.atan2(Math.sin(ya), Math.cos(ya)); // wrapAngle
      // between points (walking, standing, reactions, the pre-serve routine)
      // the body turns like a person does, easing into a ~4.5 rad/s turn
      // rather than snapping round at the brain's 8 rad/s; in play it keeps
      // up with the brain
      const act = pose.action;
      // (nor out of a stroke's finish: a server lands half a metre in front of
      // the feet's place, and the turn at 14 rad/s threw the chest sideways)
      const relaxed = !(this.strokeOn && pose.stroke) && (this.strokeOn || this.relT >= 0 || act === 'walk' || act === 'idle' || act === 'celebrate' || act === 'dejected' || act === 'serve');
      const rate = this.strokeOn ? 10 : relaxed ? 4.5 : 14;
      const lim = rate * dt;
      const step = relaxed ? dy * (1 - Math.exp(-9 * dt)) : dy;
      N[0] = f.yaw + (step < -lim ? -lim : step > lim ? lim : step);
    }
    f.setYawN();
    if (pose.velocity) f.velocity.copy(pose.velocity);
    else f.velocity.set(0, 0, 0);
    f.velocity.y = 0;

    // --- stroke lifecycle
    const s = pose.stroke;
    const valid = s && STROKE_DEFS[s.type] && Number.isFinite(s.t) && s.contactPoint;
    const L = this.stroke;
    if (valid && s.t < STROKES[s.type].follow) {
      const fresh = !L.active || s.type !== L.type || s.t < L.lastT - 0.06;
      if (fresh) {
        // fade in from the current pose; always complete well before contact
        // (a rushed start fades over most of the time it has: a short fade
        // to a target that is itself moving fast whips the racket round)
        const fd = 0.85 * (-0.04 - s.t);
        N[0] = fd < 0.05 ? 0.05 : fd > 0.22 ? 0.22 : fd;
        this.startFadeN();
        L.now = this.time;
        L.begin(s);
        this.strokeOn = true;
      }
      if (fresh || this.relT >= 0) this.relT = -1;
      this.keepStroke(s);
    } else if (this.strokeOn) {
      this.strokeOn = false;
      if (L.lastT >= 0 && !jumped) {
        // Release: past contact the clip plays on by itself (its keys after
        // the follow-through bring the racket back round to the ready
        // position) while the base layer takes over over STROKE_RELEASE.
        // A snapshot fade instead would slerp the racket straight from the
        // held finish to the ready pose, nearly half a turn apart: the
        // short way round flips as the base pose moves.
        this.relT = 0;
        this.relAng[0] = 9;
      } else {
        L.active = false;
        this.startFade(STROKE_RELEASE);
        this.brokenOff = true;
      }
    }
    if (jumped) {
      this.hipLag.fill(0);
      this.hipSoft.fill(0);
      this.hipFrames = 0;
    }
    if (jumped && this.relT >= 0) {
      this.relT = -1;
      L.active = false;
    }

    // --- clay slide (the brain says when; the body decides which foot)
    this.updateSlide(pose, jumped);

    // --- layers
    const B = this.base;
    B.strokeOn = this.strokeOn;
    B.closing = (this.strokeOn ? L.tau > 0 : this.relT >= 0) && L.def !== null && !L.def.isJump;
    B.strokeT = this.strokeOn && L.def !== null ? (L.def.isJump && s.t < 0.42 ? -9 : s.t) : 9;
    B.slideW = this.slideW;
    B.slideOn = this.slideOn;
    B.ballInHand = !!pose.ballInHand;
    const nb = pose.bounces;
    B.bounces = typeof nb === 'number' && nb >= 1 ? (nb > 6 ? 6 : nb | 0) : 3;
    B.time = this.time;
    if (jumped) {
      B.dt = 0;
      B.update(pose, f, this.stepper);
      this.stepper.reset(f, B.req);
    }
    B.dt = dt;
    B.update(pose, f, this.stepper);
    this.req.copyFrom(B.req);
    this.req.follow = B.run > B.check ? B.run : B.check;
    let target = B.params;
    L.slide = this.slideW;
    L.acc.copy(B.acc);
    L.check = B.check;
    {
      let u = (B.speed - SPRINT.speed[0]) / (SPRINT.speed[1] - SPRINT.speed[0]);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      L.sprint = u * u * (3 - 2 * u);
    }
    if (this.strokeOn) {
      L.dt = dt;
      L.handTurn = this.solver.psi[0];
      L.dropNow = this.out.pelvis.y - this.solver.pelvisY; // (last frame's)
      L.update(s, f, this.stepper);
      target = L.params;
      this.strokeW = Math.min(1, this.strokeW + dt / 0.15);
    } else {
      this.strokeW = Math.max(0, this.strokeW - dt / 0.3);
      if (this.relT >= 0) {
        this.relT += dt;
        const u = this.relT / STROKE_RELEASE;
        if (u >= 1) {
          this.relT = -1;
          L.active = false;
        } else {
          const rs = this.relStroke;
          rs.t += dt;
          L.dt = dt;
          L.update(rs, f, this.stepper);
          // base -> the playing-out clip, weight 1 - smooth01(u)
          const R = this.relParams;
          R.copy(B.params);
          const w = 1 - u * u * (3 - 2 * u);
          N[2] = w;
          R.blendN(L.params);
          // the orientations: whichever way round stays continuous with
          // last frame (base and clip can be ~half a turn apart while the
          // base pose moves: the short way round would flip)
          W1[0] = w;
          gripRound(R.racketPos, B.params.racketPos, L.params.racketPos, R.pelvis, this.relAng);
          slerpRacket(R.racketQuat, B.params.racketQuat, L.params.racketQuat, this.out.racketQuat);
          {
            // (where the two rolls come round to each other the long way ends
            // with a third of a turn to go: the hand changed sides of the
            // handle, 11 cm in a frame)
            const o = this.out.racketQuat;
            const q = R.racketQuat;
            let c = o._x * q._x + o._y * q._y + o._z * q._z + o._w * q._w;
            c = c < 0 ? -c : c;
            const turn = c < 1 ? 2 * Math.acos(c) : 0;
            const most = RELEASE_TURN * dt;
            if (turn > most && dt > 0) {
              _ra.copy(o);
              N[0] = most / turn;
              qSlerp(_ra, q);
              q.copy(_ra);
            }
          }
          slerpNear(R.gripQuat, B.params.gripQuat, L.params.gripQuat, this.out.gripQuat);
          slerpNear(R.offHandQuat, B.params.offHandQuat, L.params.offHandQuat, this.out.offHandQuat);
          target = R;
        }
      }
    }
    if (this.strokeW > 0 && L.def) {
      // The stroke's stance and locked feet only while the body has (nearly)
      // stopped. Still running into the ball (the brain may arrive at 5 m/s),
      // the gait keeps stepping through the stroke: a running forehand /
      // backhand, see StrokeLayer.run. The jumping strokes keep their own
      // footwork (scripted take-off and landing).
      let own = 1 - L.footRun;
      this.req.follow *= 1 - this.strokeW * own;
      if (B.pushT >= 0 && !L.def.isJump && (L.tau > 0.12 || !this.strokeOn)) own *= 1 - B.pushK;
      N[2] = this.strokeW * own;
      this.req.blendN(L.req);
      if (this.strokeW > 0.5) {
        const ra = this.req.auto;
        this.req.auto = ra + (Math.min(ra, L.req.auto) - ra) * own; // lerp
      }
    }
    if (this.slideW > 0) {
      // the slide stance on top of everything (the feet slide in it)
      const d = this.slideDir;
      slideRequest(this.slideReq, d.x, d.z, this.stepper.slideLead);
      N[2] = this.slideW;
      this.req.blendN(this.slideReq);
      if (this.slideW > 0.5) this.req.auto = 0;
    }

    this.fade = Math.min(1, this.fade + dt / this.fadeDur);
    if (this.fade < 1) {
      const u = this.fade; // smooth01(fade)
      const x = u < 0 ? 0 : u > 1 ? 1 : u;
      const w = x * x * (3 - 2 * x);
      // (last frame's orientations, for the slerps below)
      const O = this.out;
      _qo[0].copy(O.racketQuat);
      _qo[1].copy(O.gripQuat);
      _qo[2].copy(O.offHandQuat);
      N[2] = w;
      O.copy(this.from).blendN(target);
      // the snapshot and a stroke's take-back can be ~half a turn apart
      // while the target still moves: the short way round flips there (the
      // racket head jumped ~0.7 m in a frame on a late-started forehand).
      // Whichever way stays continuous with last frame instead.
      if (this.started) {
        W1[0] = w;
        slerpNear(O.racketQuat, this.from.racketQuat, target.racketQuat, _qo[0]);
        slerpNear(O.gripQuat, this.from.gripQuat, target.gripQuat, _qo[1]);
        slerpNear(O.offHandQuat, this.from.offHandQuat, target.offHandQuat, _qo[2]);
      }
      if (this.strokeOn && L.def.clear !== null && L.tau < -0.25) {
        // (the hand goes across to the other side in front of the body, not
        // through it)
        chestFrame(O, _v, _qh);
        const m = 4 * w * (1 - w) * ACROSS_CLEAR;
        _v.x = 0;
        _v.y = 0;
        _v.z = m;
        _v.applyQuaternion(_qh);
        O.racketPos.x += _v.x;
        O.racketPos.y += _v.y;
        O.racketPos.z += _v.z;
      } else if (this.brokenOff && !this.strokeOn) {
        // (the point is over in the middle of a take-back: the hand comes down
        // past the hip, not straight through the shoulder)
        O.racketPos.x += 4 * w * (1 - w) * BROKEN_OFF[0];
        O.racketPos.y -= 4 * w * (1 - w) * BROKEN_OFF[1];
      }
    } else {
      this.out.copy(target);
      this.brokenOff = false;
    }
    this.easeHips();
    // --- checking a run: the hips sink over the braking leg (BRAKE_DIP), not
    // round a hit nor in a jumping stroke
    {
      let u = (this.stepper.brake - 3) / 6;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      let q = 1;
      if (this.strokeOn && L.def) {
        q = L.def.isJump ? 0 : L.tau < 0 ? (-L.tau - 0.08) / 0.15 : (L.tau - 0.05) / 0.12;
        q = q < 0 ? 0 : q > 1 ? 1 : q;
      }
      this.brakeW += (u * u * (3 - 2 * u) * q * (1 - this.slideW) - this.brakeW) * (1 - Math.exp(-12 * dt));
      this.out.pelvis.y -= BRAKE_DIP * this.brakeW;
      // ... and setting off they stay down until the player is well on his way
      // (straight out of a stroke he came up first and ran off tall)
      let d = (this.stepper.speedUp - 3) / 4;
      d = d < 0 ? 0 : d > 1 ? 1 : d;
      let e = (3.4 - B.speed) / 1.2;
      e = e < 0 ? 0 : e > 1 ? 1 : e;
      this.setOff += (d * e * q * (1 - this.slideW) - this.setOff) * (1 - Math.exp(-18 * dt));
      // ... and pushing off from standing they load the outside leg
      // (a swing already on its way comes first)
      if (this.strokeOn && L.def && L.tau < 0) {
        q = (-L.tau - 0.5) / 0.2;
        q = q < 0 ? 0 : q > 1 ? 1 : q;
      }
      // (nor deeper out of a low ball's knee bend: a knee came to the court)
      let low = (this.out.pelvis.y - 0.68) / 0.12;
      low = low < 0 ? 0 : low > 1 ? 1 : low;
      const w = B.pushW * q * (1 - this.brakeW) * low;
      this.setDip = PUSH.dip * w;
      const so = SET_OFF * this.setOff * low;
      if (so > this.setDip) this.setDip = so;
      this.out.pelvis.y -= this.setDip;
      this.out.pelvis.x -= PUSH.shift * w * B.pushX * (B.pushT >= 0 && B.pushT < PUSH.hold ? 1 - B.pushT / PUSH.hold : 0);
    }
    {
      // (a knee about to touch the court: the hips stay up a little)
      const K = this.solver.knees;
      let u = 0.31 - (K[0].y < K[1].y ? K[0].y : K[1].y);
      u = u < 0 || !this.strokeOn ? 0 : u > 0.08 ? 0.08 : u;
      // (not round the hit: the reach is worked out with the hips where they are)
      let q = L.def ? (L.tau < 0 ? (-L.tau - 0.05) / 0.09 : (L.tau - 0.06) / 0.1) : 0;
      q = q < 0 || !L.def || L.def.isJump ? 0 : q > 1 ? 1 : q;
      const B2 = this.kneeUp;
      B2[0] += (0.9 * u * (1 - this.slideW) - B2[0]) * (1 - Math.exp(-14 * dt));
      this.out.pelvis.y += B2[0] * q;
    }
    this.softHips();
    // --- the take-back at a human pace (polish pass 2: see PURSUE)
    this.pursueRacket(s);

    // --- feet (landing spots stay within reach of where the pelvis is)
    const hip = this.req.hip;
    hip.x = this.out.pelvis.x;
    hip.y = 0;
    hip.z = this.out.pelvis.z;
    this.stepper.dt = dt;
    this.stepper.slideOn = this.slideOn;
    if (this.strokeOn && L.def && !L.def.isJump && L.run > 0.05) L.hipsAhead(this.stepper);
    this.stepper.update(f, this.req);
    if (this.stepper.puff) {
      this.stepper.puff = false;
      if (this.onSlide) this.onSlide(this.stepper.puffAt);
    }
    this._footfalls(dt);
    // --- pelvis height: legs reach the supporting feet, floor, rate limit
    const S = this.solver;
    const jumpStroke = this.strokeOn && L.def && L.def.isJump;
    S.pelvisVMax = PELVIS_VMAX;
    // (a jump is thrown and caught: the hips follow it closely)
    let leap = jumpStroke ? 1 : 0;
    if (leap > 0) {
      let u = ((L.tau < 0 ? -L.tau : L.tau) - L.leapUp - 0.2) / 0.1;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      leap *= 1 - u;
    }
    S.pelvisAcc = PELVIS_ACC + 92 * leap;
    S.pelvisW = PELVIS_W * (1 + 5 * leap);
    if (leap > 0) S.pelvisVMax += (LEAP_VMAX - S.pelvisVMax) * leap;
    // through a jump's leg drive both feet rise onto their toes
    if (jumpStroke) {
      strokeWindow(L, W_HEEL);
      JUMP_HEEL[0] = 0.95 * N[3];
    } else JUMP_HEEL[0] = 0;
    // (preparePelvis reads the frame time from S.dt: swivel smoothing too)
    S.dt = jumped ? 1 : dt;
    S.preparePelvis(this.out, this.stepper.out[0], this.stepper.out[1], this.stepper.support, jumped);
    S.prepared = true;
    L.legShort = this.out.pelvis.y - S.pelvisTarget;
    // (off the court the feet hang from the hips on legs as long as the stroke has them)
    for (let i = 0; i < 2; i++) {
      const f = this.stepper.feet[i];
      let u = (f.t - 0.8) / 0.2;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      S.hang[i] = f.swinging && f.air && L.def ? L.legLen[i] : 0;
      S.hangW[i] = 1 - u * u * (3 - 2 * u);
    }
    if (this.strokeOn) this.reachFixup();
    else this.fixP = this.fixB = this.fixVP = this.fixVB = 0;

    // --- head look-at (body space, relative to the chest)
    this.updateLook(pose);

    // --- hand shapes (the cup also turns the palm up in the solver)
    this.updateHands(pose, s);

    // --- solve and write the rig
    S.wristHard = this.strokeOn && L.type === 'backhand' && L.tau < 0.15;
    S.headYaw = this.headYaw;
    S.headPitch = this.headPitch;
    {
      // (into a serve or a smash the head leans out of the arm's way; after the
      // hit it comes up again at once)
      const L = this.stroke;
      let lv = HEAD_LEVEL[this.strokeOn ? 3 : 0];
      if (this.strokeOn && (L.type === 'serve' || L.type === 'overhead')) {
        const u = L.tau / 0.1;
        lv = u < 0 ? HEAD_LEVEL[1] : u > 1 ? HEAD_LEVEL[2] : HEAD_LEVEL[1] + (HEAD_LEVEL[2] - HEAD_LEVEL[1]) * u;
      }
      S.headLevel += (lv - S.headLevel) * (1 - Math.exp(-25 * dt));
    }
    S.solve(this.out, this.stepper.out[0], this.stepper.out[1]);
    this.stepper.reachErr[0] = S.ankleErr[0];
    this.stepper.reachErr[1] = S.ankleErr[1];
    // the bounced ball leaves from where the hand actually is
    B.handBall.copy(S.ballPoint);
    this.writeRig();
    this.writeHands();
    this.started = true;
  }

  // World position of the string-bed centre.
  racketHead(out = new THREE.Vector3()) {
    return this.frame.bodyToWorld(this.solver.racketHead, out);
  }

  // World position of the ball when held in the tossing hand. (Before a
  // serve the body bounces the ball: while it is out of the hand this is
  // where it is, so drawing the ball here shows the bounce.)
  tossHand(out = new THREE.Vector3()) {
    const d = this.base.drib;
    if (!d.free) return this.frame.bodyToWorld(this.solver.ballPoint, out);
    _tb.set(d.x, d.y, d.z);
    // a serve started mid-bounce: the ball ends its flight in the hand
    const k = d.toHand;
    if (k > 0) {
      N[0] = k;
      vLerp(_tb, this.solver.ballPoint);
    }
    return this.frame.bodyToWorld(_tb, out);
  }

  // World normal of the string bed on the side that meets the ball (extra).
  racketFace(out = new THREE.Vector3()) {
    _z.set(0, 0, 1).applyQuaternion(this.solver.racketQuat);
    return this.frame.dirBodyToWorld(_z, out).normalize();
  }

  // World racket frame (butt cap origin, racket axes, right-handed) (extra).
  racketMatrix(out = new THREE.Matrix4()) {
    const q = this.solver.racketQuat;
    this.frame.dirBodyToWorld(_y.set(0, 1, 0).applyQuaternion(q), _y);
    this.frame.dirBodyToWorld(_z.set(0, 0, 1).applyQuaternion(q), _z);
    _x.crossVectors(_y, _z);
    this.frame.bodyToWorld(this.solver.racketOrigin, _v);
    return out.makeBasis(_x, _y, _z).setPosition(_v);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.skeleton.dispose();
    if (this.ownRacket) {
      this.racketMesh.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    }
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
    this.group.removeFromParent();
  }

  // --- internals ----------------------------------------------------------------
  // Hand pose targets. Hitting hand: always round the handle. Off hand: on
  // the racket (throat / two-handed grip) -> grip; holding the ball before the
  // toss leaves it -> cup; celebrating -> fist (the grip shape); otherwise
  // open (running, balance arm, after the toss).
  updateHands(pose, s) {
    const dt = this.dt;
    const L = this.stroke;
    let cup = 0;
    let fist = 0;
    if (this.strokeOn && L.def) {
      if (L.type === 'serve') cup = s.t < -STROKES.serve.release ? 1 : 0;
    } else {
      cup = pose.ballInHand ? (this.base.drib.free ? 0.35 : 1) : 0;
      fist = this.base.life[0];
    }
    const F = this.offFree;
    const k = this.started ? 1 - Math.exp(-28 * dt) : 1;
    F.cup += (cup - F.cup) * k;
    F.fist += (fist - F.fist) * k;
    const oo = this.out.offOnRacket;
    const on = oo < 0 ? 0 : oo > 1 ? 1 : oo; // clamp
    const w = this.handWeights[1];
    w[0] = on + (1 - on) * F.fist;
    w[2] = (1 - on) * F.cup * (1 - F.fist);
    w[1] = Math.max(0, 1 - w[0] - w[2]);
    this.solver.offCup = F.cup * (1 - F.fist);
    const planned = this.strokeOn && this.stroke.def.regrip !== null && this.stroke.tau > SERVE_GRIP[0] && this.stroke.tau <= 0;
    this.solver.swStay[0] = this.strokeOn && this.stroke.type === 'serve' && this.stroke.tau > SW_STAY[2] ? SW_STAY[1] : SW_STAY[0];
    this.solver.psiPlan = this.stroke.regrip;
    this.solver.psiPull = planned ? SERVE_GRIP[1] : 0;
    this.solver.gripHeld = this.strokeOn && this.stroke.type === 'serve' && this.stroke.tau > -0.045 && this.stroke.tau < 0.03;
    this.solver.swinging = this.strokeOn && this.stroke.tau > -0.6 && this.stroke.tau < 0.45;
  }

  // Blends the hand vertices (only when a weight changed).
  writeHands() {
    const g = this.mesh.geometry;
    const P = g.attributes.position;
    const Nm = g.attributes.normal;
    let changed = false;
    for (let h = 0; h < this.hands.length; h++) {
      const w = this.handWeights[h];
      const shown = this.handShown[h];
      if (Math.abs(w[0] - shown[0]) + Math.abs(w[1] - shown[1]) + Math.abs(w[2] - shown[2]) < 0.004) continue;
      shown.set(w);
      const H = this.hands[h];
      const a = H.shapes.grip;
      const b = H.shapes.open;
      const c = H.shapes.cup;
      const pa = P.array;
      const na = Nm.array;
      const o = H.from * 3;
      const n = (H.to - H.from) * 3;
      for (let i = 0; i < n; i++) {
        pa[o + i] = a.pos[i] * w[0] + b.pos[i] * w[1] + c.pos[i] * w[2];
        na[o + i] = a.nrm[i] * w[0] + b.nrm[i] * w[1] + c.nrm[i] * w[2];
      }
      changed = true;
    }
    if (changed) {
      // one range over both hands (contiguous), reused: no allocation
      const r = this._handRange;
      r.start = this.hands[0].from * 3;
      r.count = (this.hands[this.hands.length - 1].to - this.hands[0].from) * 3;
      // (left alone when it already is [r]: emptying an array drops its
      // backing store, and the push would allocate a new one)
      if (P.updateRanges.length !== 1 || P.updateRanges[0] !== r) {
        P.updateRanges.length = 0;
        P.updateRanges.push(r);
      }
      P.needsUpdate = true;
      if (Nm.updateRanges.length !== 1 || Nm.updateRanges[0] !== r) {
        Nm.updateRanges.length = 0;
        Nm.updateRanges.push(r);
      }
      Nm.needsUpdate = true;
    }
  }

  startFade(dur) {
    N[0] = dur;
    this.startFadeN();
  }
  // startFade with the duration in N[0]
  startFadeN() {
    this.hipLag.fill(0); // (in the snapshot)
    this.from.copy(this.out);
    // (without what is added to every frame's pose after the blend: it was
    // counted twice, and the shoulders jumped 20 deg as each serve began)
    this.from.pelvisYaw -= this.lookAdd[0];
    this.from.spineYaw -= this.lookAdd[1];
    this.from.chestYaw -= this.lookAdd[2];
    this.from.pelvis.y += BRAKE_DIP * this.brakeW + this.setDip;
    this.from.pelvis.x -= this.hipSoft[8];
    this.from.pelvis.z -= this.hipSoft[9];
    this.fade = 0;
    this.fadeDur = Math.max(0.03, N[0]);
  }

  // Safety net around contact: if the legs held the pelvis lower than the
  // stroke planned (or the ball is just out of reach), lean the spine toward
  // the racket target until the arm reaches it.
  // The clay slide this frame: on while the brain reports one (pose.slide
  // >= 0) and the body still moves; at its start the front foot is the one
  // on the side of the travel (sideways), else for a stroke the stroke's
  // front foot (a forehand's off foot, a backhand's hitting-side foot) and
  // otherwise the foot further along the travel. Its weight fades in and
  // out; the travel direction (body space) follows the body's.
  updateSlide(pose, jumped) {
    const f = this.frame;
    const dt = this.dt;
    const L = this.stroke;
    const sl = pose.slide;
    f.dirWorldToBody(f.velocity, _v);
    _v.y = 0;
    const sp = Math.sqrt(_v.x * _v.x + _v.z * _v.z);
    const jump = this.strokeOn && L.def && (L.def.isJump || L.type === 'serve');
    const on = !jumped && typeof sl === 'number' && sl >= 0 && sp > SLIDE_MIN && !jump;
    if (on) {
      _v.x /= sp;
      _v.z /= sp;
      if (!this.slideOn) {
        const st = this.stepper;
        let lead;
        if (Math.abs(_v.x) >= 0.35) lead = _v.x > 0 ? 0 : 1;
        else if (this.strokeOn && L.type) lead = L.type === 'forehand' || L.type === 'forehandVolley' ? 1 : 0;
        else {
          // the foot further along the travel (body space)
          const a0 = st.out[0].ball.x * _v.x + st.out[0].ball.z * _v.z;
          const a1 = st.out[1].ball.x * _v.x + st.out[1].ball.z * _v.z;
          lead = a0 >= a1 ? 0 : 1;
        }
        st.slideLead = lead;
        this.slideDir.copy(_v);
      } else {
        // (turning with the body's travel, smoothly)
        N[0] = 1 - Math.exp(-8 * dt);
        vNormalize(vLerp(this.slideDir, _v));
      }
    }
    this.slideOn = on;
    const w = this.slideW + (on ? dt / SLIDE_IN : -dt / SLIDE_OUT);
    this.slideW = jumped ? 0 : w < 0 ? 0 : w > 1 ? 1 : w;
  }

  //
  // (Third audit: it came in over the last frames, all of whatever the swing
  // was short of then: the head dropped 15 cm at a stretch and jumped at a
  // twentieth of the forehands.) What counts is the hit itself: from FIX_FROM
  // s before it the lean its pose will need is worked out every frame
  // (StrokeLayer.atHit) and eased into, to be there with the ball; at most
  // FIX_ACC, so a ball far out of reach is missed by the racket, not chased
  // by the trunk. Elsewhere on the swing the arm is just straight.
  reachFixup() {
    const L = this.stroke;
    const dt = this.dt;
    const left = -L.tau;
    const p = this.out;
    let tp = 0;
    let tb = 0;
    if (left >= -1e-6 && left < FIX_FROM && dt > 0) {
      // (the last frame: the pose as it is)
      const last = left < 0.5 * dt;
      const q = last ? p : L.atHit;
      N[0] = this.solver.psi[0];
      _qh.copy(last ? p.racketQuat : L.Qc).multiply(qAxisAngle(_qy, _Y)).multiply(_qg.copy(last ? p.gripQuat : L.def.gripQ).invert());
      _wr.copy(V_PALM).applyQuaternion(_qh);
      _wr.subVectors(last ? p.racketPos : L.Hc, _wr); // wrist target
      // how far the legs will hold the pelvis down
      let k = 1 - left / 0.12;
      k = k < 0 ? 0 : k;
      const drop = L.hitDrop + (p.pelvis.y - this.solver.pelvisY - L.hitDrop) * k;
      this.leanFor(q, drop);
      tp = _lean[0];
      tb = _lean[1];
      if (tp * tp + tb * tb < this.fixP * this.fixP + this.fixB * this.fixB) {
        // (less than there is already does no harm: the arm bends)
        tp = this.fixP;
        tb = this.fixB;
      }
    } else if (this.fixP === 0 && this.fixB === 0) return;
    if (!(dt > 0)) return;
    // to it in the time left, arriving at rest; after the hit away again
    const ep = tp - this.fixP;
    const eb = tb - this.fixB;
    let ap;
    let ab;
    if (left > 0.5 * dt && left < FIX_FROM) {
      const T = left;
      ap = (6 * ep) / (T * T) - (4 * this.fixVP) / T;
      ab = (6 * eb) / (T * T) - (4 * this.fixVB) / T;
    } else if (left >= -1e-6 && left < FIX_FROM) {
      ap = (ep / dt - this.fixVP) / dt;
      ab = (eb / dt - this.fixVB) / dt;
    } else {
      ap = FIX_BACK * FIX_BACK * ep - 2 * FIX_BACK * this.fixVP;
      ab = FIX_BACK * FIX_BACK * eb - 2 * FIX_BACK * this.fixVB;
    }
    const a = Math.sqrt(ap * ap + ab * ab);
    if (a > FIX_ACC) {
      ap *= FIX_ACC / a;
      ab *= FIX_ACC / a;
    }
    this.fixVP += ap * dt;
    this.fixVB += ab * dt;
    this.fixP += this.fixVP * dt;
    this.fixB += this.fixVB * dt;
    if (left < 0 && Math.abs(this.fixP) + Math.abs(this.fixB) + 0.05 * (Math.abs(this.fixVP) + Math.abs(this.fixVB)) < 1e-4) this.fixP = this.fixB = this.fixVP = this.fixVB = 0;
    // (a trunk that folds turns less far against the hips)
    const tw = p.spineYaw + p.chestYaw;
    const over = (tw < 0 ? -tw : tw) - 0.6;
    if (over > 0 && this.fixP > 0 && left > 0) {
      let k = (left < 0.08 ? 25 * left : 2) * this.fixP;
      k = 1 - (k > 0.6 ? 0.6 : k) * (over / (over + 0.6));
      p.spineYaw *= k;
      p.chestYaw *= k;
    }
    // (the free hand goes with the chest: left where it was, the trunk came
    // down over it)
    chestFrame(p, _wr, _qp);
    p.spinePitch += this.fixP;
    p.chestPitch += this.fixP;
    p.spineBend += this.fixB;
    p.chestBend += this.fixB;
    _r.subVectors(p.offHandPos, _wr);
    _qinv.copy(_qp).invert();
    chestFrame(p, _wr, _qp);
    _qp.multiply(_qinv);
    p.offHandPos.copy(_r).applyQuaternion(_qp).add(_wr);
    p.offHandQuat.premultiply(_qp);
  }

  // The lean (each of the spine's two joints: pitch, bend -> _lean) that brings
  // the shoulder of pose p within reach of the wrist target _wr, the pelvis
  // `drop` lower than p has it. (p is left as it was.)
  leanFor(p, drop) {
    const p0 = p.spinePitch;
    const p1 = p.chestPitch;
    const b0 = p.spineBend;
    const b1 = p.chestBend;
    const reach = (DIM.upperArm + DIM.forearm) * 0.994;
    let total = 0;
    for (let it = 0; it < 5 && total < FIX_LEAN; it++) {
      quatPelvis(p, _qp);
      p.pelvis.y -= drop;
      shoulderOf(p, 1, _sh);
      _piv.copy(V_SPINE).applyQuaternion(_qp).add(p.pelvis);
      p.pelvis.y += drop;
      vDistance(_wr, _sh);
      const e = N[3] - reach;
      if (e <= 0.0005) break;
      _r.subVectors(_sh, _piv);
      vNormalize(_dd.subVectors(_wr, _sh));
      _ax.crossVectors(_r, _dd);
      const lever = Math.sqrt(_ax.x * _ax.x + _ax.y * _ax.y + _ax.z * _ax.z);
      if (lever < 0.05) break;
      const angle = Math.min(0.3, FIX_LEAN - total, (e * 1.05) / lever);
      total += angle;
      const il = 1 / lever;
      _ax.x *= il;
      _ax.y *= il;
      _ax.z *= il;
      N[0] = p.spineYaw;
      qAxisAngle(_qy, _Y);
      _ax.applyQuaternion(_qinv.copy(_qp).multiply(_qy).invert());
      const dp = angle * _ax.x;
      const db = -angle * _ax.z;
      p.spinePitch += dp * 0.5;
      p.chestPitch += dp * 0.5;
      p.spineBend += db * 0.5;
      p.chestBend += db * 0.5;
    }
    _lean[0] = p.spinePitch - p0;
    _lean[1] = p.spineBend - b0;
    p.spinePitch = p0;
    p.chestPitch = p1;
    p.spineBend = b0;
    p.chestBend = b1;
  }

  // The hips' way back under the player after a stroke that took them out (a
  // server lands half a metre into the court): at a walker's pace, HIPS_BACK
  // m/s, the hands and the racket with them, rather than within the release
  // (2 m/s, and then a dead stop over feet that knew nothing of it). (A
  // fade from the pose as it is starts from the hips where they are.)
  easeHips() {
    const H = this.hipLag; // x, z (m, in the world: the body turns under them), pace (m/s), the hips' place last frame x, z (body space)
    const o = this.out;
    const x = o.pelvis.x;
    const z = o.pelvis.z;
    const dt = this.dt;
    _v.x = _v.y = _v.z = 0;
    if (this.relT >= 0 && dt > 0) {
      _v.x = H[3] - x;
      _v.z = H[4] - z;
      this.frame.dirBodyToWorld(_v, _v);
      H[0] += _v.x;
      H[1] += _v.z;
    }
    H[3] = x;
    H[4] = z;
    const d = Math.sqrt(H[0] * H[0] + H[1] * H[1]);
    if (d < 1e-4) {
      H[0] = H[1] = H[2] = 0;
      return;
    }
    let w = 5 * d;
    w = w > HIPS_BACK ? HIPS_BACK : w;
    H[2] += (w - H[2]) * (1 - Math.exp(-10 * dt));
    let k = 1 - (H[2] * dt) / d;
    k = k < 0 ? 0 : k;
    H[0] *= k;
    H[1] *= k;
    _v.x = H[0];
    _v.y = 0;
    _v.z = H[1];
    this.frame.dirWorldToBody(_v, _v);
    o.pelvis.add(_v);
    o.racketPos.add(_v);
    o.offHandPos.add(_v);
  }

  // The hips' speed along the court never steps (eighth audit: over 2 m/s in a
  // frame when a hurried stroke is cut short or begins in mid-stride, and the
  // whole trunk with them): what is more than HIPS_ACC is taken up over the
  // next tenth of a second, sooner with a hit coming (HIPS_SOFT, rad/s).
  softHips() {
    // off by x, z (m, in the world), its pace, the hips' place and speed last
    // frame, frames seen; off by x, z in body space
    const H = this.hipSoft;
    const f = this.frame;
    const o = this.out.pelvis;
    const L = this.stroke;
    const dt = this.dt;
    if (!(dt > 0)) return;
    f.bodyToWorld(o, _v);
    const vx = (_v.x - H[4]) / dt;
    const vz = (_v.z - H[5]) / dt;
    H[4] = _v.x;
    H[5] = _v.z;
    const hit = this.strokeOn && L.def && L.tau > -0.25 && L.tau < 0.02;
    const w = hit ? HIPS_SOFT[1] : HIPS_SOFT[0];
    const q = 1 / (1 + 2 * w * dt + w * w * dt * dt);
    H[2] = (H[2] - w * w * dt * H[0]) * q;
    H[3] = (H[3] - w * w * dt * H[1]) * q;
    if (this.hipFrames > 1) {
      const ax = vx - H[6];
      const az = vz - H[7];
      const a = Math.sqrt(ax * ax + az * az);
      const most = HIPS_ACC * dt;
      if (a > most) {
        const k = 1 - most / a;
        H[2] -= ax * k;
        H[3] -= az * k;
      }
    }
    H[6] = vx;
    H[7] = vz;
    this.hipFrames++;
    H[0] += H[2] * dt;
    H[1] += H[3] * dt;
    if (H[0] * H[0] + H[1] * H[1] < 1e-10) {
      H[0] = H[1] = H[8] = H[9] = 0;
      return;
    }
    _v.x = H[0] / f.scale;
    _v.y = 0;
    _v.z = H[1] / f.scale;
    f.dirWorldToBody(_v, _v);
    H[8] = _v.x;
    H[9] = _v.z;
    o.x += _v.x;
    o.z += _v.z;
  }

  updateLook(pose) {
    const dt = this.dt;
    const L = this.stroke;
    if (pose.lookAt) _look.copy(pose.lookAt);
    else this.frame.bodyToWorld(_v.set(0, 1.5, 6), _look);
    let lock = 0;
    if (this.strokeOn && L.def) {
      lock = L.lookWeightContact;
      if (lock > 0) {
        N[0] = lock;
        vLerp(_look, L.look);
      }
      if (L.type === 'serve' && L.tau > -STROKES.serve.release - 0.1 && L.tau < 0.1) {
        // follow the toss up and down
        _look.copy(L.look);
        lock = 1;
      }
    }
    const d = this.base.drib;
    if (d.lookW > 0.01 && !this.strokeOn) {
      // bouncing the ball before a serve: eyes on the ball
      this.tossHand(_v2);
      N[0] = d.lookW * 0.85;
      vLerp(_look, _v2);
    }
    this.lookTarget.copy(_look);
    // direction from the eyes in chest space
    chestFrame(this.out, _cp, _cq);
    this.frame.worldToBody(_look, _v);
    _v2.set(0, 0.4, 0.06).applyQuaternion(_cq).add(_cp); // between the eyes
    _v.sub(_v2).applyQuaternion(_cqi.copy(_cq).invert());
    let yaw = Math.atan2(_v.x, _v.z);
    N[0] = _v.x;
    N[1] = _v.z;
    hypot2N();
    let pitch = Math.atan2(-_v.y, N[3]);
    const ay = yaw < 0 ? -yaw : yaw;
    // Out of a stroke, a target far round to the side turns the trunk too
    // (up to TORSO_MAX, eased), so the neck is not wrung to its stop; in a
    // stroke the trunk is the stroke's, and the assist hands back quickly.
    // Walking between points with the target behind (the ball or the
    // opponent over the shoulder), the eyes go ahead and down, with a glance
    // back every few seconds, instead of a head held at its limit.
    const act = pose.action;
    const free = !this.strokeOn && this.relT < 0;
    let tw = 0;
    if (free && ay > TORSO_FROM) {
      const ex = ay - TORSO_FROM;
      tw = (ex > TORSO_MAX ? TORSO_MAX : ex) * (yaw < 0 ? -1 : 1);
    }
    this.torsoYaw += (tw - this.torsoYaw) * (1 - Math.exp(-(free ? 5 : 16) * dt));
    const walking = free && act === 'walk';
    this.glanceT -= dt;
    if (this.glanceT < -GLANCE_LEN) {
      // next glance in 2.2-4.2 s (a fixed sequence: the body stays deterministic)
      this.glanceN = (this.glanceN + 1) % 7;
      this.glanceT = 2.2 + 0.33 * ((this.glanceN * 3) % 7);
    }
    const glancing = this.glanceT < 0;
    const away = walking && ay > 70 * DEG && !glancing ? 1 : 0;
    this.lookAway += (away - this.lookAway) * (1 - Math.exp(-4 * dt));
    yaw -= this.torsoYaw;
    const far = (yaw < 0 ? -yaw : yaw) - NECK_SOFT;
    if (far > 0) {
      const give = NECK_YAW - NECK_SOFT;
      const lim = NECK_SOFT + give * Math.tanh(far / give);
      // (a ball gone past behind them is watched over the shoulder it passed)
      const over = ay > 115 * DEG ? this.headYaw : yaw;
      yaw = over < 0 ? -lim : lim;
    }
    pitch = pitch < -45 * DEG ? -45 * DEG : pitch > 55 * DEG ? 55 * DEG : pitch;
    const w = this.out.lookWeight * (1 - 0.85 * this.lookAway);
    yaw = yaw * w + (this.strokeOn ? 0 : this.base.headShake);
    pitch = pitch * w + this.out.headPitch + 12 * DEG * this.lookAway;
    const k = 1 - Math.exp(-(lock > 0.5 ? 22 : 10) * dt); // approach
    const trunk = this.frame.mirror * this.frame.yaw + this.out.pelvisYaw + this.out.spineYaw + this.out.chestYaw + this.torsoYaw;
    if (this.strokeOn) {
      // eyes on the ball while the trunk turns under the head: what the trunk
      // turned this frame the neck takes back, rather than trail behind it
      let turned = trunk - this.trunkYaw;
      if (turned > Math.PI) turned -= 2 * Math.PI;
      else if (turned < -Math.PI) turned += 2 * Math.PI;
      if (turned < 0.35 && turned > -0.35) this.headYaw -= turned * w;
      this.headYaw = this.headYaw < -NECK_YAW ? -NECK_YAW : this.headYaw > NECK_YAW ? NECK_YAW : this.headYaw;
    }
    this.trunkYaw = trunk;
    let step = (yaw - this.headYaw) * k;
    const most = HEAD_RATE * dt;
    step = step < -most ? -most : step > most ? most : step;
    this.headYaw += step;
    this.headPitch += (pitch - this.headPitch) * k;
    // the trunk's share of the look: the hips take 40 %, the waist the rest
    // within its range (hip-shoulder separation at most TORSO_SEP)
    const ty = this.torsoYaw;
    const la = this.lookAdd;
    la[0] = la[1] = la[2] = 0;
    if (ty > 1e-4 || ty < -1e-4) {
      const o = this.out;
      const sep = o.spineYaw + o.chestYaw;
      let add = 0.6 * ty;
      const hi = TORSO_SEP - sep;
      const lo = -TORSO_SEP - sep;
      add = add > hi ? (hi > 0 ? hi : 0) : add < lo ? (lo < 0 ? lo : 0) : add;
      la[0] = ty - add;
      la[1] = 0.45 * add;
      la[2] = 0.55 * add;
      o.pelvisYaw += la[0];
      o.spineYaw += la[1];
      o.chestYaw += la[2];
    }
  }

  // The sleeves' helper bones (sleeveMesh.js): at each shoulder joint, the
  // chest's orientation turned by half / all of the arm's swing from its rest
  // direction (the shortest turn: the arm's own twist left out, so the cloth
  // does not wring).
  //
  // The shoulder blade moves with the arm (GIRDLE): the joint is drawn
  // further in and forward with the arm across the body, up with it
  // overhead. Only the drawing: the elbow, the hand and the racket stay
  // where the solver put them (the upper arm is drawn from the elbow back
  // toward the moved joint; its spare length is inside the shoulder).
  writeSleeves() {
    const S = this.solver;
    const cq = S.quat[BONE.chest];
    const G = GIRDLE;
    _tl.copy(cq).invert();
    for (let i = 0; i < 2; i++) {
      const up = i === 0 ? BONE.upperArmHit : BONE.upperArmOff;
      const m = i === 0 ? 1 : -1;
      const half = this.bones[SLEEVE_BONE.hitHalf + i * 2];
      const full = this.bones[SLEEVE_BONE.hitFull + i * 2];
      const elbow = S.pos[up + 1];
      const J = S.pos[up];
      // the arm in the chest's frame (outward +x on both sides)
      _sd.copy(elbow).sub(J);
      const len = Math.sqrt(_sd.x * _sd.x + _sd.y * _sd.y + _sd.z * _sd.z) || 1;
      _sd.applyQuaternion(_tl);
      const dx = (_sd.x * m) / len;
      const dy = _sd.y / len;
      const dz = _sd.z / len;
      let u = (0.45 - dx) / 1.0; // across: smooth01
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      let f = dz * 1.5;
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      // (less with the arm folded up tight: the elbow would close further)
      _sr.copy(S.pos[up + 2]).sub(J);
      let g = (Math.sqrt(_sr.x * _sr.x + _sr.y * _sr.y + _sr.z * _sr.z) - 0.19) / 0.13;
      g = g < 0 ? 0 : g > 1 ? 1 : g;
      const cross = u * u * (3 - 2 * u) * f * g;
      u = (dy - 0.05) / 0.8; // overhead
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const over = u * u * (3 - 2 * u) * g;
      u = (-dz - 0.15) / 0.7; // behind
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const back = u * u * (3 - 2 * u);
      _sj.x = -m * (G.in * cross + G.upIn * over + this.shoulderIn);
      _sj.y = G.up * over;
      _sj.z = G.fwd * cross - G.back * back;
      _sj.applyQuaternion(cq).add(J);
      // the arm as drawn: from the elbow back toward the joint
      _sd.copy(elbow).sub(_sj);
      const l2 = 1 / (Math.sqrt(_sd.x * _sd.x + _sd.y * _sd.y + _sd.z * _sd.z) || 1);
      _sd.x *= l2;
      _sd.y *= l2;
      _sd.z *= l2;
      const arm = this.bones[up];
      _sr.x = 0;
      _sr.y = 1;
      _sr.z = 0;
      _sr.applyQuaternion(S.quat[up]);
      qFromUnitVectors(_tq, _sr, _sd);
      arm.quaternion.multiplyQuaternions(_tq, S.quat[up]);
      arm.position.x = elbow.x - _sd.x * len;
      arm.position.y = elbow.y - _sd.y * len;
      arm.position.z = elbow.z - _sd.z * len;
      // the swing from the sleeve's rest, all of it and half
      _sr.copy(REST_DIR);
      if (i === 1) _sr.x = -_sr.x;
      _sd.applyQuaternion(_tl);
      qFromUnitVectors(_tq, _sr, _sd);
      full.quaternion.multiplyQuaternions(cq, _tq);
      // (half: normalize(q + identity))
      _tq._w += 1;
      const l = 1 / (Math.sqrt(_tq._x * _tq._x + _tq._y * _tq._y + _tq._z * _tq._z + _tq._w * _tq._w) || 1);
      _tq._x *= l;
      _tq._y *= l;
      _tq._z *= l;
      _tq._w *= l;
      half.quaternion.multiplyQuaternions(cq, _tq);
      half.position.copy(_sj);
      full.position.copy(_sj);
    }
  }

  // The ponytail's bone: the head's, turned back toward where the head was
  // (TAIL.follow 1/s smoothing, TAIL.share of the difference, at most
  // TAIL.max rad), about the band.
  writeTail() {
    const S = this.solver;
    const tb = this.tailBone;
    const hq = S.quat[BONE.head];
    const hp = S.pos[BONE.head];
    const q = tb.quaternion;
    if (!this.tailPivot) {
      tb.position.copy(hp);
      q._x = hq._x;
      q._y = hq._y;
      q._z = hq._z;
      q._w = hq._w;
      return;
    }
    const T = this.tailQ;
    if (!this.started || this.dt <= 0) T.copy(hq);
    else {
      N[0] = 1 - Math.exp(-TAIL.follow * this.dt);
      qSlerp(T, hq);
    }
    // lag = hq^-1 * T, its share, clamped
    _tl.copy(hq).invert().multiply(T);
    if (_tl._w < 0) {
      _tl._x = -_tl._x;
      _tl._y = -_tl._y;
      _tl._z = -_tl._z;
      _tl._w = -_tl._w;
    }
    const ang = 2 * Math.acos(_tl._w > 1 ? 1 : _tl._w);
    let k = TAIL.share;
    if (ang * k > TAIL.max) k = TAIL.max / ang;
    _tq.set(0, 0, 0, 1);
    N[0] = k;
    qSlerp(_tq, _tl);
    q.copy(hq).multiply(_tq);
    tb.position.copy(this.tailPivot).applyQuaternion(hq).add(hp);
  }

  writeRig() {
    const S = this.solver;
    for (let i = 0; i < BONE_COUNT; i++) {
      const bone = this.bones[i];
      bone.position.copy(S.pos[i]);
      // the quaternion written out: Quaternion.copy() would also re-derive
      // the bone's Euler rotation (a matrix and atan2s per bone; nothing
      // reads a bone's .rotation, its matrix is built from the quaternion)
      const q = bone.quaternion;
      const s = S.quat[i];
      q._x = s._x;
      q._y = s._y;
      q._z = s._z;
      q._w = s._w;
    }
    this.writeTail();
    this.writeSleeves();
    this.racket.position.copy(S.racketOrigin);
    this.racket.quaternion.copy(S.racketQuat);
    const f = this.frame;
    this.rig.position.copy(f.pos);
    // this.rig.rotation.set(0, f.yaw, 0), written out (see N in ik.js)
    const rr = this.rig.rotation;
    rr._x = 0;
    rr._y = f.yaw;
    rr._z = 0;
    rr._onChangeCallback();
    // blob shadow under the body, stretched over the feet, fading in the air
    const a = S.pos[BONE.footHit];
    const b = S.pos[BONE.footOff];
    const p = S.pos[BONE.pelvis];
    _v.x = (a.x + b.x) * 0.25 + p.x * 0.5;
    _v.y = 0;
    _v.z = (a.z + b.z) * 0.25 + p.z * 0.5;
    f.bodyToWorld(_v, this.shadow.position);
    this.shadow.position.y = f.pos.y + 0.004;
    N[0] = a.x - b.x;
    N[1] = a.z - b.z;
    hypot2N();
    const spread = N[3];
    let air = (Math.min(a.y, b.y) - DIM.ankleHeight) / 0.4;
    air = air < 0 ? 0 : air > 1 ? 1 : air;
    const sc = 0.75 + spread * 0.8;
    const ssc = this.shadow.scale;
    ssc.x = sc * (1 - 0.25 * air);
    ssc.y = 1;
    ssc.z = (0.62 + spread * 0.3) * (1 - 0.25 * air);
    _v2.x = a.x - b.x;
    _v2.y = 0;
    _v2.z = a.z - b.z;
    f.dirBodyToWorld(_v2, _v2);
    // this.shadow.rotation.y = ..., written out
    const sr = this.shadow.rotation;
    sr._y = spread > 0.02 ? Math.atan2(-_v2.z, _v2.x) : f.yaw;
    sr._onChangeCallback();
    this.shadow.material.opacity = 0.42 * (1 - 0.5 * air);
    if (this.updateWorld) this.group.updateMatrixWorld(true);
  }
}

export { BodyFrame };
