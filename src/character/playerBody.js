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
import { STROKES } from './strokeSpec.js';
import { PoseParams, SkeletonSolver, BONE_COUNT, BONE, DIM, PELVIS_VMAX, JUMP_HEEL, chestFrame, shoulderOf } from './skeleton.js';
import { Stepper, BaseLayer, FootRequest } from './locomotion.js';
import { StrokeLayer, STROKE_DEFS } from './strokes.js';
import { buildBody, buildRacket, buildShadow } from './bodyMesh.js';
import { approach, clamp, lerp, smooth01, ramp, window4, quatPelvis, DEG } from './ik.js';
import { hypot2 } from '../physics/hypot.js';

// Body space <-> world for a player at `pos` facing `yaw`, mirrored for a
// right-hander so body +x is always the hitting side.
class BodyFrame {
  constructor(mirror) {
    this.pos = new THREE.Vector3();
    this.yaw = 0;
    this.mirror = mirror;
    this.velocity = new THREE.Vector3();
    this.c = 1;
    this.s = 0;
  }
  setYaw(y) {
    this.yaw = y;
    this.c = Math.cos(y);
    this.s = Math.sin(y);
  }
  bodyToWorld(b, out) {
    const x = this.mirror * b.x;
    const z = b.z;
    return out.set(x * this.c + z * this.s + this.pos.x, b.y + this.pos.y, -x * this.s + z * this.c + this.pos.z);
  }
  worldToBody(w, out) {
    const dx = w.x - this.pos.x;
    const dz = w.z - this.pos.z;
    return out.set(this.mirror * (dx * this.c - dz * this.s), w.y - this.pos.y, dx * this.s + dz * this.c);
  }
  dirBodyToWorld(b, out) {
    const x = this.mirror * b.x;
    const z = b.z;
    return out.set(x * this.c + z * this.s, b.y, -x * this.s + z * this.c);
  }
  dirWorldToBody(w, out) {
    return out.set(this.mirror * (w.x * this.c - w.z * this.s), w.y, w.x * this.s + w.z * this.c);
  }
  // rotate a world direction by a yaw expressed in body space
  rotateWorldDirAboutUp(dir, bodyAngle) {
    const a = this.mirror * bodyAngle;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const x = dir.x;
    const z = dir.z;
    dir.x = x * c + z * s;
    dir.z = -x * s + z * c;
    return dir;
  }
}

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

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const JUMP_STEP = 0.0148; // m: most the pelvis rises or falls in one frame in a jump
const LEAP_VMAX = 2.4; // m/s: pelvis rate limit for the highest leaps (contact at the top of the range)

export class PlayerBody {
  constructor({ handed = 'right', colors = {}, racketMesh = null } = {}) {
    this.handed = handed === 'left' ? 'left' : 'right';
    this.frame = new BodyFrame(this.handed === 'left' ? 1 : -1);
    this.group = new THREE.Group();
    this.group.name = 'playerBody';
    this.rig = new THREE.Group();
    this.rig.scale.x = this.frame.mirror;
    this.group.add(this.rig);

    const body = buildBody(colors);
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
    this.ownRacket = !racketMesh;
    this.racketMesh = racketMesh || buildRacket(colors);
    this.racket = new THREE.Group();
    this.racket.name = 'racketMount';
    this.racket.add(this.racketMesh);
    this.rig.add(this.racket);
    this.shadow = buildShadow();
    this.group.add(this.shadow);

    this.solver = new SkeletonSolver();
    this.stepper = new Stepper();
    this.base = new BaseLayer();
    this.stroke = new StrokeLayer();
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
    this.headPitch = 0;
    this.lookTarget = new THREE.Vector3();
  }

  // --- public API --------------------------------------------------------------
  update(dt, pose) {
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    this.time += dt;
    const f = this.frame;
    // root: follow the brain, smooth the yaw a little (no pops on a snap)
    const jumped = !this.started || f.pos.distanceToSquared(pose.position) > 1.5 * 1.5;
    f.pos.copy(pose.position);
    f.pos.y = Number.isFinite(pose.position.y) ? pose.position.y : 0;
    if (jumped) f.setYaw(pose.yaw || 0);
    else {
      const dy = wrapAngle((pose.yaw || 0) - f.yaw);
      const rate = this.strokeOn ? 10 : 14;
      f.setYaw(f.yaw + clamp(dy, -rate * dt, rate * dt));
    }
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
        this.startFade(clamp(0.5 * (-0.04 - s.t), 0.05, 0.22));
        L.begin(s);
        this.strokeOn = true;
      }
    } else if (this.strokeOn) {
      this.strokeOn = false;
      L.active = false;
      this.startFade(0.3);
    }

    // --- layers
    this.base.strokeOn = this.strokeOn;
    this.base.ballInHand = !!pose.ballInHand;
    if (jumped) {
      this.base.update(0, pose, f, this.stepper, this.time);
      this.stepper.reset(f, this.base.req);
    }
    this.base.update(dt, pose, f, this.stepper, this.time);
    this.req.copyFrom(this.base.req);
    let target = this.base.params;
    if (this.strokeOn) {
      L.update(dt, s, f, this.stepper);
      target = L.params;
      this.strokeW = Math.min(1, this.strokeW + dt / 0.15);
    } else this.strokeW = Math.max(0, this.strokeW - dt / 0.3);
    if (this.strokeW > 0 && L.def) {
      // The stroke's stance and locked feet only while the body has (nearly)
      // stopped. Still running into the ball (the brain may arrive at 5 m/s),
      // the gait keeps stepping through the stroke: a running forehand /
      // backhand, see StrokeLayer.run. The jumping strokes keep their own
      // footwork (scripted take-off and landing).
      const own = 1 - L.run;
      const wf = this.strokeW * own;
      this.req.blend(L.req, wf);
      if (this.strokeW > 0.5) this.req.auto = lerp(this.req.auto, Math.min(this.req.auto, L.req.auto), own);
    }

    this.fade = Math.min(1, this.fade + dt / this.fadeDur);
    if (this.fade < 1) this.out.copy(this.from).blend(target, smooth01(this.fade));
    else this.out.copy(target);

    // --- feet (landing spots stay within reach of where the pelvis is)
    this.req.hip.set(this.out.pelvis.x, 0, this.out.pelvis.z);
    this.stepper.update(dt, f, this.req);
    // --- pelvis height: legs reach the supporting feet, floor, rate limit
    const S = this.solver;
    let vmax = PELVIS_VMAX;
    if (this.strokeOn && L.def && L.def.jump !== undefined) {
      // the leg drive and landing move faster; still never more than
      // JUMP_STEP in one frame, whatever the frame rate
      // ... except a leap for a ball at the top of the reach, when that
      // limit could not get the pelvis to its contact height in the time
      // left (a 0.3-0.4 m rise after take-off is ~2 m/s: physics, not a pop)
      let jv = dt > 0 ? Math.min(L.def.jumpVMax, JUMP_STEP / dt) : L.def.jumpVMax;
      if (L.tau < 0 && L.tau > L.tA - 0.3) {
        const need = (DIM.pelvisHeight + L.contactRise - S.pelvisY) / Math.max(0.04, -L.tau);
        if (need > jv) jv = Math.min(LEAP_VMAX, need * 1.1);
      }
      vmax = lerp(PELVIS_VMAX, Math.max(PELVIS_VMAX, jv), window4(L.tau, L.tA - 0.45, L.tA - 0.3, 0.3, 0.5));
    }
    S.pelvisVMax = vmax;
    // through a jump's leg drive both feet rise onto their toes
    JUMP_HEEL[0] = this.strokeOn && L.def && L.def.jump !== undefined ? 0.95 * window4(L.tau, L.tA - 0.4, L.tA - 0.2, 0.05, 0.2) : 0;
    S.preparePelvis(this.out, this.stepper.out[0], this.stepper.out[1], this.stepper.support, dt, jumped);
    S.prepared = true;
    if (this.strokeOn) this.reachFixup();

    // --- head look-at (body space, relative to the chest)
    this.updateLook(dt, pose);

    // --- hand shapes (the cup also turns the palm up in the solver)
    this.updateHands(dt, pose, s);

    // --- solve and write the rig
    this.solver.dt = jumped ? 1 : dt;
    this.solver.solve(this.out, this.stepper.out[0], this.stepper.out[1], this.headYaw, this.headPitch);
    this.stepper.reachErr[0] = this.solver.ankleErr[0];
    this.stepper.reachErr[1] = this.solver.ankleErr[1];
    // the bounced ball leaves from where the hand actually is
    this.base.handBall.copy(this.solver.ballPoint);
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
    if (k > 0) _tb.lerp(this.solver.ballPoint, k);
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
  updateHands(dt, pose, s) {
    const L = this.stroke;
    let cup = 0;
    let fist = 0;
    if (this.strokeOn && L.def) {
      if (L.type === 'serve') cup = s.t < -STROKES.serve.release ? 1 : 0;
    } else {
      cup = pose.ballInHand ? (this.base.drib.free ? 0.35 : 1) : 0;
      fist = this.base.weights.celebrate || 0;
    }
    const F = this.offFree;
    const k = this.started ? 1 - Math.exp(-28 * dt) : 1;
    F.cup += (cup - F.cup) * k;
    F.fist += (fist - F.fist) * k;
    const on = clamp(this.out.offOnRacket, 0, 1);
    const w = this.handWeights[1];
    w[0] = on + (1 - on) * F.fist;
    w[2] = (1 - on) * F.cup * (1 - F.fist);
    w[1] = Math.max(0, 1 - w[0] - w[2]);
    this.solver.offCup = F.cup * (1 - F.fist);
  }

  // Blends the hand vertices (only when a weight changed).
  writeHands() {
    const g = this.mesh.geometry;
    const P = g.attributes.position;
    const N = g.attributes.normal;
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
      const na = N.array;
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
      P.updateRanges.length = 0;
      P.updateRanges.push(r);
      P.needsUpdate = true;
      N.updateRanges.length = 0;
      N.updateRanges.push(r);
      N.needsUpdate = true;
    }
  }

  startFade(dur) {
    this.from.copy(this.out);
    this.fade = 0;
    this.fadeDur = Math.max(0.03, dur);
  }

  // Safety net around contact: if the legs held the pelvis lower than the
  // stroke planned (or the ball is just out of reach), lean the spine toward
  // the racket target until the arm reaches it.
  reachFixup() {
    const L = this.stroke;
    const w = window4(L.tau, L.tA - 0.14, L.tA + 0.02, 0.05, 0.2);
    if (w <= 0) return;
    const p = this.out;
    // (the pelvis sits where preparePelvis put it this frame)
    const drop = p.pelvis.y - this.solver.pelvisY;
    // (with the solver's current regrip about the handle)
    _qh.copy(p.racketQuat).multiply(_qy.setFromAxisAngle(_Y, this.solver.psi[0])).multiply(_qg.copy(p.gripQuat).invert());
    _wr.set(DIM.palm[0], DIM.palm[1], DIM.palm[2]).applyQuaternion(_qh);
    _wr.subVectors(p.racketPos, _wr); // wrist target
    const reach = (DIM.upperArm + DIM.forearm) * 0.994;
    let total = 0;
    for (let it = 0; it < 4 && total < 0.55; it++) {
      quatPelvis(p, _qp);
      p.pelvis.y -= drop;
      shoulderOf(p, 1, _sh);
      _piv.set(0, DIM.pelvisToSpine, 0).applyQuaternion(_qp).add(p.pelvis);
      p.pelvis.y += drop;
      const e = _wr.distanceTo(_sh) - reach;
      if (e <= 0.0005) break;
      _r.subVectors(_sh, _piv);
      _dd.subVectors(_wr, _sh).normalize();
      _ax.crossVectors(_r, _dd);
      const lever = _ax.length();
      if (lever < 0.05) break;
      const angle = Math.min(0.3, 0.55 - total, (e * 1.05) / lever) * w;
      total += angle;
      _ax.divideScalar(lever);
      _qy.setFromAxisAngle(_Y, p.spineYaw);
      _ax.applyQuaternion(_qinv.copy(_qp).multiply(_qy).invert());
      const dp = angle * _ax.x;
      const db = -angle * _ax.z;
      p.spinePitch += dp * 0.5;
      p.chestPitch += dp * 0.5;
      p.spineBend += db * 0.5;
      p.chestBend += db * 0.5;
    }
  }

  updateLook(dt, pose) {
    const L = this.stroke;
    if (pose.lookAt) _look.copy(pose.lookAt);
    else this.frame.bodyToWorld(_v.set(0, 1.5, 6), _look);
    let lock = 0;
    if (this.strokeOn && L.def) {
      lock = L.lookWeightContact;
      if (lock > 0) _look.lerp(L.look, lock);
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
      _look.lerp(_v2, d.lookW * 0.85);
    }
    this.lookTarget.copy(_look);
    // direction from the eyes in chest space
    chestFrame(this.out, _cp, _cq);
    this.frame.worldToBody(_look, _v);
    _v2.set(0, 0.4, 0.06).applyQuaternion(_cq).add(_cp); // between the eyes
    _v.sub(_v2).applyQuaternion(_cqi.copy(_cq).invert());
    let yaw = Math.atan2(_v.x, _v.z);
    let pitch = Math.atan2(-_v.y, hypot2(_v.x, _v.z));
    yaw = clamp(yaw, -75 * DEG, 75 * DEG);
    pitch = clamp(pitch, -45 * DEG, 55 * DEG);
    const w = this.out.lookWeight;
    yaw *= w;
    pitch = pitch * w + this.out.headPitch;
    const k = approach(lock > 0.5 ? 22 : 10, dt);
    this.headYaw += (yaw - this.headYaw) * k;
    this.headPitch += (pitch - this.headPitch) * k;
  }

  writeRig() {
    const S = this.solver;
    for (let i = 0; i < BONE_COUNT; i++) {
      this.bones[i].position.copy(S.pos[i]);
      this.bones[i].quaternion.copy(S.quat[i]);
    }
    this.racket.position.copy(S.racketOrigin);
    this.racket.quaternion.copy(S.racketQuat);
    const f = this.frame;
    this.rig.position.copy(f.pos);
    this.rig.rotation.set(0, f.yaw, 0);
    // blob shadow under the body, stretched over the feet, fading in the air
    const a = S.pos[BONE.footHit];
    const b = S.pos[BONE.footOff];
    const p = S.pos[BONE.pelvis];
    _v.set((a.x + b.x) * 0.25 + p.x * 0.5, 0, (a.z + b.z) * 0.25 + p.z * 0.5);
    f.bodyToWorld(_v, this.shadow.position);
    this.shadow.position.y = f.pos.y + 0.004;
    const spread = hypot2(a.x - b.x, a.z - b.z);
    const air = clamp((Math.min(a.y, b.y) - DIM.ankleHeight) / 0.4, 0, 1);
    const sc = 0.75 + spread * 0.8;
    this.shadow.scale.set(sc * (1 - 0.25 * air), 1, (0.62 + spread * 0.3) * (1 - 0.25 * air));
    f.dirBodyToWorld(_v2.set(a.x - b.x, 0, a.z - b.z), _v2);
    this.shadow.rotation.y = spread > 0.02 ? Math.atan2(-_v2.z, _v2.x) : f.yaw;
    this.shadow.material.opacity = 0.42 * (1 - 0.5 * air);
    this.group.updateMatrixWorld(true);
  }
}

export { BodyFrame };
