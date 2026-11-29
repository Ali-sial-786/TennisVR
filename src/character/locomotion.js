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
import { PoseParams, FootState } from './skeleton.js';
import { athleticPose, relaxedPose, serveReadyPose, celebratePose, dejectedPose, SERVE_STANCE } from './poses.js';
import { approach, clamp, lerp, ramp, smooth01, DEG } from './ik.js';
import { hypot2 } from '../physics/hypot.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const _toPrev = new THREE.Vector3();
const _dTo = new THREE.Vector3();
const _curPrev = new THREE.Vector3();
const _latW = new THREE.Vector3();

// Stride length per cycle (two steps), duty factor and phase durations.
export function gaitTiming(speed, shuffle, walk, out) {
  let L = lerp(0.55 + 0.42 * speed, 0.36 + 0.24 * speed, shuffle);
  let duty = lerp(lerp(0.6, 0.36, ramp(speed, 1.5, 4.2)), 0.5, shuffle);
  if (walk > 0) {
    // a walk up to ~1.8 m/s, then a jog (shorter ground contact, a flight phase)
    const jog = ramp(speed, 1.7, 2.3);
    L = lerp(L, lerp(0.62 + 0.56 * speed, 0.55 + 0.42 * speed, jog), walk);
    duty = lerp(duty, lerp(0.62, 0.46, jog), walk);
  }
  const cycle = clamp(L / Math.max(speed, 0.25), 0.3, 1.3);
  out.stride = L;
  out.duty = duty;
  out.stance = duty * cycle;
  out.swing = clamp((1 - duty) * cycle, 0.15, 0.4);
  // a running foot lands a little ahead of the hip and leaves well behind it
  const lead = lerp(0.5, 0.4, ramp(speed, 2, 4.5) * (1 - walk));
  const len = duty * L; // ground covered while the foot is planted
  out.lead = len * lead; // landing spot ahead of the rest position
  out.behind = len * (1 - lead); // how far behind its rest a planted foot gets before it lifts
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
  }
}

// Support weight of a foot for the pelvis height: 1 planted, fading out
// through the first 30% of a step and back in through the last 30%.
const supportOf = (f) => (f.swinging ? 1 - smooth01(f.t / 0.3) + smooth01((f.t - 0.7) / 0.3) : 1);
// Widest the feet may be planted apart (m) by default, and how close a swing
// foot may pass the other foot before its path bends round it.
const MAX_STANCE = 1.0;
const PASS_GAP = 0.2;
// Furthest a foot lands (ball of the foot, horizontally) from where the hip
// will be: a leg reaches that far without the hips dropping much.
const MAX_REACH = 0.66;
// A planted foot this far (horizontally) from the hip, and getting further,
// steps now, lock or no lock: a leg reaches only so far.
const REACH_STEP = 0.56;

// Requests from the layers, body space.
export class FootRequest {
  constructor() {
    this.rest = [new THREE.Vector3(0.3, 0, 0), new THREE.Vector3(-0.3, 0, 0)];
    this.restDir = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)];
    this.restPitch = [0, 0]; // heel lift while planted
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
    if (t <= 0) return this;
    for (let i = 0; i < 2; i++) {
      this.rest[i].lerp(r.rest[i], t);
      this.restDir[i].lerp(r.restDir[i], t).normalize();
      this.restPitch[i] = lerp(this.restPitch[i], r.restPitch[i], t);
    }
    this.lat.lerp(r.lat, t).normalize();
    this.shuffle = lerp(this.shuffle, r.shuffle, t);
    this.walk = lerp(this.walk, r.walk, t);
    this.auto = lerp(this.auto, r.auto, t);
    this.stepHeight = lerp(this.stepHeight, r.stepHeight, t);
    this.tol = lerp(this.tol, r.tol, t);
    this.maxStance = lerp(this.maxStance, r.maxStance, t);
    return this;
  }
}

export class Stepper {
  constructor() {
    this.feet = [new StepFoot(1), new StepFoot(-1)];
    this.out = [new FootState(1), new FootState(-1)];
    this.support = [1, 1]; // per foot, for the pelvis height (see supportOf)
    this.ready = false;
    this.bobPhase = 0; // swing progress of the stepping foot (for the pelvis bob)
    this.stepping = false;
    this.phase = 0;
    this.phaseOn = false;
    this.leadFoot = 0;
    this.maxStance = MAX_STANCE;
    this.req = null; // the last request (stepTo uses its hip)
    this.reachErr = [0, 0]; // per foot: how far the drawn ankle missed its target last frame (solver)
    this.hipW = new THREE.Vector3(); // world position of the hip (req.hip) this frame
  }

  reset(root, req) {
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      root.bodyToWorld(req.rest[i], f.plant).setY(0);
      root.dirBodyToWorld(req.restDir[i], f.dir).setY(0).normalize();
      f.swinging = false;
      f.forced = false;
      f.own = false;
      f.pitch = req.restPitch[i];
      f.cur.copy(f.plant);
      f.curDir.copy(f.dir);
      f.ground = 1;
      f.lift = 0;
      this.support[i] = 1;
    }
    this.ready = true;
  }

  // Scripted step to a body-space target (fixed in the world once issued).
  stepTo(i, root, targetBody, dirBody, dur, height, toePoint = 0, lead = 0) {
    const f = this.feet[i];
    f.from.copy(f.cur);
    f.fromDir.copy(f.curDir);
    f.fromPitch = f.pitch;
    root.bodyToWorld(targetBody, f.to);
    // land where the body will be (it may still be moving into the ball)
    if (lead > 0) {
      _v.copy(root.velocity).multiplyScalar(lead * dur).setY(0);
      f.to.add(_v.clampLength(0, 0.35)); // the body is usually braking by then
    }
    f.to.y = targetBody.y;
    root.dirBodyToWorld(dirBody, f.toDir).setY(0).normalize();
    f.swinging = true;
    f.forced = true;
    f.own = false;
    f.t = 0;
    f.dur = Math.max(0.05, dur);
    f.height = height;
    f.toePoint = toePoint;
    if (targetBody.y <= 0.001) this.capStance(i);
    this.capReach(i, root, this.req, f.dur);
  }

  // Both feet leave the ground together and land on their rest spots,
  // `widen` metres further apart along the lateral axis (split step).
  hop(root, req, dur, height, widen, stagger = 0.02) {
    for (let i = 0; i < 2; i++) {
      _v.copy(req.rest[i]).addScaledVector(req.lat, (i === 0 ? 1 : -1) * widen * 0.5);
      this.stepTo(i, root, _v, req.restDir[i], dur + (i === 1 ? stagger : 0), height, 0.25);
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
    if (!req) return;
    const f = this.feet[i];
    root.bodyToWorld(req.hip, _w);
    _w.addScaledVector(root.velocity, Math.min(remain, 0.35));
    const dx = f.to.x - _w.x;
    const dz = f.to.z - _w.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > MAX_REACH) {
      f.to.x = _w.x + (dx * MAX_REACH) / d;
      f.to.z = _w.z + (dz * MAX_REACH) / d;
    }
  }

  update(dt, root, req) {
    if (!this.ready) this.reset(root, req);
    this.req = req;
    const vel = root.velocity;
    const speed = hypot2(vel.x, vel.z);
    const g = req.gait;
    this.maxStance = req.maxStance;
    let bob = 0;
    let stepping = false;
    // --- walking / running: a distance-driven gait phase keeps the two feet
    // exactly half a cycle apart; slow adjustments use the step triggers.
    const forced = this.feet[0].forced || this.feet[1].forced;
    const usePhase = speed > (this.phaseOn ? 0.55 : 0.75) && req.auto >= 0.5 && !forced;
    if (usePhase && !this.phaseOn) this.syncPhase(root, req, speed);
    this.phaseOn = usePhase;
    if (usePhase) {
      const cycle = clamp(g.stride / speed, 0.3, 1.3);
      this.phase = (this.phase + dt / cycle) % 1;
      this.updateLead(root, req, speed);
      const swingDur = (1 - g.duty) * cycle;
      for (let i = 0; i < 2; i++) {
        const f = this.feet[i];
        if (f.own) continue;
        const ph = (this.phase + this.offsetOf(i, req)) % 1;
        if (ph >= g.duty) {
          const s = (ph - g.duty) / (1 - g.duty);
          if (!f.swinging) {
            this.lift(f, req, speed, swingDur);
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
          f.dur = swingDur;
          f.t = clamp(want, f.t, f.t + (2 * dt) / Math.max(0.05, f.dur));
        } else if (f.swinging && !f.own) f.own = true; // the beat came early: land on its own clock
      }
    }
    // --- swinging feet
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (!f.swinging) continue;
      stepping = true;
      if (!usePhase || f.forced || f.own) {
        // a step on its own clock that the gait wants down soon lands briskly
        const k = f.own && usePhase ? Math.max(1, 0.08 / Math.max(0.02, (1 - f.t) * f.dur)) : 1;
        f.t += (dt / f.dur) * Math.min(k, 1.5);
      }
      const o = this.feet[1 - i];
      if (!f.forced) {
        // where the foot should land now; the landing spot follows it at a
        // bounded speed (so the drawn foot never jumps when it changes)
        const remain = Math.max(0, 1 - f.t) * f.dur;
        _toPrev.copy(f.to);
        root.bodyToWorld(req.rest[i], f.to);
        f.to.addScaledVector(vel, remain + (speed > 0.05 ? g.lead / speed : 0)).setY(0);
        root.dirBodyToWorld(req.restDir[i], f.toDir).setY(0).normalize();
        this.antiCross(i, root, req);
        this.capStance(i);
        this.capReach(i, root, req, remain);
        if (f.t > 0) {
          const lim = (2.5 + 1.5 * speed) * dt;
          _dTo.subVectors(f.to, _toPrev);
          const m = _dTo.length();
          if (m > lim) f.to.copy(_toPrev).addScaledVector(_dTo, lim / m);
        }
      }
      const s = clamp(f.t, 0, 1);
      const e = 0.5 - 0.5 * Math.cos(Math.PI * s);
      _curPrev.copy(f.cur);
      f.cur.lerpVectors(f.from, f.to, e);
      this.passAround(f, o, e);
      // safety: a swinging foot moves at most ~2x the body speed + 2.5 m/s
      {
        const lim = (2.5 + 2 * speed) * dt;
        const dx = f.cur.x - _curPrev.x;
        const dz = f.cur.z - _curPrev.z;
        const m = Math.sqrt(dx * dx + dz * dz);
        if (m > lim) {
          f.cur.x = _curPrev.x + (dx * lim) / m;
          f.cur.z = _curPrev.z + (dz * lim) / m;
        }
      }
      // running: the heel kicks up early in the swing, then the knee drives through
      const sk = f.forced ? s : Math.pow(s, lerp(1, 0.62, f.kick));
      f.cur.y = lerp(f.from.y, f.to.y, e) + f.height * Math.pow(Math.sin(Math.PI * sk), 0.85);
      f.curDir.lerpVectors(f.fromDir, f.toDir, e);
      if (f.curDir.lengthSq() < 1e-6) f.curDir.copy(f.toDir);
      f.curDir.normalize();
      f.pitch = lerp(f.fromPitch, 0, smooth01(s * 1.6)) + (0.18 + f.toePoint) * Math.sin(Math.PI * s);
      bob = Math.max(bob, Math.sin(Math.PI * s));
      if (f.t >= 1) {
        f.swinging = false;
        f.forced = false;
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
      }
    }
    // --- planted feet: heel lift and step triggers (a planted foot never
    // slides: one left too far behind steps, whatever else is going on)
    let want = -1;
    let wantScore = 0;
    let urgent = false;
    root.bodyToWorld(req.hip, this.hipW);
    root.dirBodyToWorld(req.lat, _latW);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (f.swinging) continue;
      f.ground += dt;
      // crossed: on the other foot's side of the hips (the body turned on
      // planted feet) - step it back to its own side
      const o = this.feet[1 - i];
      const oref = o.swinging ? o.to : o.plant;
      const crossed = (i === 0 ? 1 : -1) * ((f.plant.x - oref.x) * _latW.x + (f.plant.z - oref.z) * _latW.z) < 0.02;
      // out of reach (or about to be): the hip is moving away from the foot
      const hx = f.plant.x - this.hipW.x;
      const hz = f.plant.z - this.hipW.z;
      const hd = Math.sqrt(hx * hx + hz * hz);
      const away = hd > 1e-6 ? -(hx * vel.x + hz * vel.z) / hd : 0;
      const outOfReach = (hd > REACH_STEP && away > 0.1) || hd > MAX_REACH || this.reachErr[i] > 0.02;
      root.bodyToWorld(req.rest[i], _w);
      _d.subVectors(f.plant, _w).setY(0);
      let along = 0;
      if (speed > 0.05) along = (_d.x * vel.x + _d.z * vel.z) / speed;
      // push-off: heel peels up as the foot falls behind a moving body
      const push = speed > 0.4 ? smooth01((-along - 0.05) / Math.max(0.15, g.behind)) * lerp(0.4, 0.9, ramp(speed, 1.5, 5)) * ramp(speed, 0.4, 1.5) : 0;
      f.pitch = lerp(f.pitch, Math.max(req.restPitch[i], push), (1 - Math.exp(-14 * dt)));
      f.cur.copy(f.plant);
      f.cur.y += f.lift;
      f.curDir.copy(f.dir);
      const dl = _d.length();
      const emergency = dl > 0.5 || outOfReach || (crossed && f.ground > 0.08);
      if (usePhase && !emergency) continue;
      if (req.auto < 0.5 && !emergency) {
        // locked: only a step when the body has left the foot well behind
        if (dl < 0.3) continue;
      }
      const behind = speed > 0.25 && along < -(g.behind + 0.02);
      const perpX = _d.x - (speed > 0.05 ? (along * vel.x) / speed : 0);
      const perpZ = _d.z - (speed > 0.05 ? (along * vel.z) / speed : 0);
      const lateral = hypot2(perpX, perpZ);
      const far = speed > 0.25 ? lateral > req.tol + 0.05 || -along > g.behind + 0.25 || along > g.behind + 0.25 : dl > req.tol;
      root.dirBodyToWorld(req.restDir[i], _v2);
      const yawErr = Math.acos(clamp(_v2.x * f.dir.x + _v2.z * f.dir.z, -1, 1));
      const turn = yawErr > req.yawTol;
      if (!(behind || far || turn || emergency || (req.auto < 0.5 && dl >= 0.3))) continue;
      const score = (behind ? 1 : 0) + (emergency ? 2 : 0) + dl + yawErr * 0.3;
      if (score > wantScore) {
        wantScore = score;
        want = i;
        urgent = emergency || (req.auto < 0.5 && dl >= 0.3);
      }
    }
    if (want >= 0) {
      const f = this.feet[want];
      const o = this.feet[1 - want];
      // walking needs a moment of double support; running has a flight phase
      const runK = ramp(speed, 1.6, 3.2);
      // (a foot out of reach goes as soon as the other is well on its way:
      // a short flight, and the other foot is hurried down)
      const fly = o.swinging && (urgent ? o.t > 0.3 : speed > 2 && o.t > lerp(0.8, 0.5, runK));
      if (urgent && o.swinging && !fly) o.dur = Math.max(0.16, o.dur * 0.92);
      if ((!o.swinging && o.ground > lerp(0.05, 0, runK)) || fly) {
        this.lift(f, req, speed, speed > 0.25 ? clamp(g.swing, 0.16, 0.3) : 0.22);
        f.own = usePhase; // outside the gait's beat: its own clock
      }
    }
    this.bobPhase = bob;
    this.stepping = stepping;
    // --- body-space output for the solver
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const o = this.out[i];
      root.worldToBody(f.cur, o.ball);
      root.dirWorldToBody(f.curDir, o.dir);
      o.dir.y = 0;
      o.dir.normalize();
      o.pitch = f.pitch;
      this.support[i] = supportOf(f);
    }
  }

  lift(f, req, speed, dur) {
    f.swinging = true;
    f.forced = false;
    f.own = false;
    f.s0 = 0;
    f.t = 0;
    f.dur = dur;
    f.height = speed > 0.25 ? req.stepHeight : 0.045;
    f.kick = ramp(speed, 2, 4) * (1 - req.shuffle);
    f.toePoint = 0;
    f.from.copy(f.cur);
    f.fromDir.copy(f.dir);
    f.fromPitch = f.pitch;
    f.to.copy(f.plant);
    f.toDir.copy(f.dir);
  }

  // A swing foot whose straight path would brush the other foot bends round
  // it (the legs never pass through each other).
  passAround(f, o, e) {
    const ax = f.from.x;
    const az = f.from.z;
    const bx = f.to.x - ax;
    const bz = f.to.z - az;
    const L2 = bx * bx + bz * bz;
    if (L2 < 1e-4) return;
    const ox = o.cur.x - ax;
    const oz = o.cur.z - az;
    const u = (ox * bx + oz * bz) / L2;
    if (u <= 0.05 || u >= 0.95) return;
    const L = Math.sqrt(L2);
    // signed distance of the other foot from the path (left of travel +)
    const side = (bx * oz - bz * ox) / L;
    const gap = PASS_GAP - Math.abs(side);
    if (gap <= 0) return;
    // most where the foot passes it, nothing at lift-off and landing
    const bump = e < u ? Math.sin((0.5 * Math.PI * e) / u) : Math.sin((0.5 * Math.PI * (1 - e)) / (1 - u));
    const k = (side >= 0 ? -1 : 1) * gap * bump;
    // perpendicular to the path, away from the other foot
    f.cur.x += (-bz / L) * k;
    f.cur.z += (bx / L) * k;
  }

  // Entering the phase-driven gait: continue from whatever the feet are doing.
  syncPhase(root, req, speed) {
    const g = req.gait;
    let k = -1;
    for (let i = 0; i < 2; i++) if (this.feet[i].swinging && !this.feet[i].forced) k = i;
    this.updateLead(root, req, speed);
    if (k >= 0) {
      const ph = g.duty + clamp(this.feet[k].t, 0, 1) * (1 - g.duty);
      this.phase = (ph - this.offsetOf(k, req) + 2) % 1;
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
    this.phase = (g.duty - this.offsetOf(k, req) + 2) % 1;
  }

  // Side shuffle is a gallop: the foot on the side of travel leads and the
  // other closes ~0.3 cycle later; walking and running alternate at 0.5.
  offsetOf(i, req) {
    const delta = lerp(0.5, 0.3, clamp(req.shuffle * 1.4, 0, 1));
    return i === this.leadFoot ? 0 : delta;
  }

  updateLead(root, req, speed) {
    root.dirWorldToBody(root.velocity, _v2);
    const side = _v2.x * req.lat.x + _v2.z * req.lat.z;
    const lead = side >= 0 ? 0 : 1;
    if (lead !== this.leadFoot && Math.abs(side) > 0.3 * speed) {
      // keep the feet where they are in their cycles when the lead changes
      const old = this.offsetOf(0, req) - this.offsetOf(1, req);
      this.leadFoot = lead;
      const now = this.offsetOf(0, req) - this.offsetOf(1, req);
      if (Math.abs(old - now) > 1e-6) this.phase = (this.phase + (this.leadFoot === 0 ? 0 : -this.offsetOf(0, req)) + 2) % 1;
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
    const minGap = lerp(0.13, 0.22, clamp(req.shuffle * 1.5, 0, 1));
    if (side * gap < minGap) {
      _v.addScaledVector(req.lat, side * minGap - gap);
      root.bodyToWorld(_v, f.to);
      f.to.y = 0;
    }
  }

  // How far each foot is from its rest spot (body space metres)
  restError(root, req, i) {
    root.bodyToWorld(req.rest[i], _w);
    return hypot2(this.feet[i].plant.x - _w.x, this.feet[i].plant.z - _w.z);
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
const DRIB_COUNT = 3;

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

  update(dt, on, handBall) {
    if (on) this.clock += dt;
    else if (!this.free) this.clock = 0;
    const c = this.clock;
    const done = DRIB_START + DRIB_COUNT * DRIB_CYCLE;
    const target = on ? (c < done ? ramp(c, 0, 0.3) : 1 - ramp(c, done, done + 0.45)) : 0;
    this.mix += (target - this.mix) * approach(on ? 12 : 6, dt);
    // which cycle, and how far into it
    let u = -1;
    if (on && c >= DRIB_START && c < done) u = (c - DRIB_START) % DRIB_CYCLE;
    if (u >= DRIB_RELEASE && u < DRIB_RELEASE + DRIB_FLIGHT0 && !this.free && u - DRIB_RELEASE < dt * 1.5 && this.mix > 0.8) this.release(handBall);
    else if (this.free) this.flight += dt;
    this.toHand = 0;
    if (this.free) {
      const f = this.flight;
      this.toHand = ramp(f, this.tf - 0.1, this.tf);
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
      if (u < DRIB_RELEASE) h = -DRIB_PUSH * smooth01(u / DRIB_RELEASE);
      else if (u < DRIB_RELEASE + DRIB_FLIGHT0) h = lerp(-DRIB_PUSH, DRIB_CATCH - DRIB_HOLD, smooth01((u - DRIB_RELEASE) / DRIB_FLIGHT0));
      else {
        const v = clamp((u - DRIB_RELEASE - DRIB_FLIGHT0) / 0.24, 0, 1);
        h = (DRIB_CATCH - DRIB_HOLD) * (1 - smooth01(v)) - 0.03 * Math.sin(Math.PI * v);
      }
    }
    this.hand += (h - this.hand) * (u >= 0 ? 1 : approach(10, dt));
    const lw = on && c > DRIB_START - 0.25 && c < done + 0.1 ? 1 : 0;
    this.lookW += (lw - this.lookW) * approach(5, dt);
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

export class BaseLayer {
  constructor() {
    this.weights = { idle: 1.5, athletic: 0.5, walk: 0.5, serveReady: 0.5, celebrate: 0.5, dejected: 0.5 }; // (double fields)
    this.modeW = new Float64Array([1, 0, 0, 0, 0, 0]); // per MODES entry
    for (let i = 0; i < 6; i++) this.weights[MODES[i]] = this.modeW[i];
    this.params = new PoseParams();
    this.modeParams = new PoseParams();
    this.req = new FootRequest();
    this.hipYaw = 0;
    this.leanPitch = 0;
    this.leanBend = 0;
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
    this.splitLift = 0;
    this.actionTime = 0;
    this.action = 'idle';
    // idle life between points (see updateIdle)
    this.strokeOn = false; // set by the owner each frame
    this.ballInHand = false;
    this.still = 0; // s standing still (no split step, no stroke)
    this.idleW = 0;
    this.twirlT = -1; // racket twirl in progress (s), -1 none
    this.nextTwirl = 2.6; // s of stillness before the next twirl
    this.drib = new Dribble();
    this.handBall = new THREE.Vector3(0, DRIB_HOLD, 0.4); // the off hand's ball point last frame (set by the owner)
    this.ctx = {
      idle: 0, // 0..1 how much of the idle life plays
      sway: 0, // -1..1 weight shift (+ onto the hitting-side leg)
      bounce: 0, // 0..1 bounce on the toes
      twirl: 0, // rad racket turned about its shaft in a loose grip
      twirlLoose: 0, // 0..1 off hand off the throat for the twirl
      dribMix: 0, // 0..1 pre-serve: racket at the hip, ball bounced in front
      dribHand: 0, // m off hand height offset (the bounce)
      time: 0,
      armSwing: 0,
      runBlend: 0,
      shuffleBlend: 0,
      speed: 0,
      hipYaw: 0,
      bob: 0,
      leanPitch: 0,
      leanBend: 0,
      crouch: 0,
      actionTime: 0,
    };
  }

  // Writes this.params (pose) and this.req (feet) for the frame.
  update(dt, pose, root, stepper, time) {
    const action = ACTION_MODE[pose.action] ? pose.action : 'idle';
    if (action !== this.action) {
      this.action = action;
      this.actionTime = 0;
    } else this.actionTime += dt;
    const mode = ACTION_MODE[action];
    const kw = (1 - Math.exp(-5 * dt));
    // (a typed array: keyed stores of doubles into an object box them)
    const MW = this.modeW;
    for (let mi = 0; mi < MODES.length; mi++) MW[mi] += ((MODES[mi] === mode ? 1 : 0) - MW[mi]) * kw;
    const W = this.weights;
    W.idle = MW[0];
    W.athletic = MW[1];
    W.walk = MW[2];
    W.serveReady = MW[3];
    W.celebrate = MW[4];
    W.dejected = MW[5];

    // --- velocity in body space
    root.dirWorldToBody(root.velocity, _vb);
    _vb.y = 0;
    const speed = _vb.length();
    if (dt > 0) {
      _v.subVectors(_vb, this.prevVel).divideScalar(dt);
      this.acc.lerp(_v, (1 - Math.exp(-8 * dt)));
    }
    this.prevVel.copy(_vb);
    const heading = Math.atan2(_vb.x, _vb.z); // 0 forward, +PI/2 toward the hitting side
    const ah = Math.abs(heading);
    const wF = 1 - ramp(ah, 40 * DEG, 65 * DEG);
    const wB = ramp(ah, 115 * DEG, 140 * DEG);
    const wL = Math.max(0, 1 - wF - wB);
    const walkW = this.weights.walk + this.weights.idle * 0.5 + this.weights.dejected;
    const runF = ramp(speed, 0.5, 1.6);
    const runL = ramp(speed, 2.1, 3.0) * (1 - walkW) + ramp(speed, 0.6, 1.2) * walkW;
    const runB = ramp(speed, 2.3, 3.2);
    const sideSign = Math.abs(_vb.x) > 0.05 ? Math.sign(_vb.x) : 1;
    const lateralHeading = clamp(heading, -100 * DEG, 100 * DEG);
    let yawT = wF * heading * runF + wL * lateralHeading * runL + wB * sideSign * 80 * DEG * runB;
    if (speed < 0.35) yawT *= speed / 0.35;
    if (this.weights.serveReady > 0.5) yawT *= 1 - this.weights.serveReady;
    // turn the hips quickly but not instantly
    const dy = clamp(yawT - this.hipYaw, -9 * dt, 9 * dt);
    this.hipYaw += dy;
    const run = wF * runF + wL * runL + wB * runB;
    const shuffle = (wL * (1 - runL) + wB * (1 - runB) * 0.6) * ramp(speed, 0.15, 0.5) * (1 - walkW);
    this.run += (run - this.run) * (1 - Math.exp(-10 * dt));
    this.shuffle += (shuffle - this.shuffle) * (1 - Math.exp(-10 * dt));
    this.walkGait += (walkW - this.walkGait) * (1 - Math.exp(-6 * dt));

    // lean into acceleration (body space: +z forward, +x hitting side)
    const lp = clamp(this.acc.z * 0.035, -0.18, 0.22) + 0.025 * speed * this.run;
    const lb = clamp(this.acc.x * 0.03, -0.2, 0.2);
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
      if (this.pendingHop && sp >= 0.05) {
        this.pendingHop = false;
        this.splitWiden = 0.18;
        this.hopRequested = Math.max(0.08, 0.2 - sp);
      }
      const flight = (sp - 0.05) / 0.15;
      // (0.15 s of flight is a ~3 cm hop: g t^2 / 8)
      if (flight > 0 && flight < 1) splitLift = 0.035 * Math.sin(Math.PI * flight);
      splitDip = 0.015 * Math.exp(-(((sp - 0.02) / 0.03) ** 2)) + 0.055 * Math.exp(-(((sp - 0.27) / 0.08) ** 2));
    }
    this.lastSplit = sp;
    this.updateIdle(dt, speed, sp, root);
    this.splitWiden *= 1 - approach(sp !== null ? 0.6 : 1.8, dt);
    this.splitLift = splitLift;

    // --- foot requests per mode
    this.blendRequests(speed, root, stepper);
    if (this.hopRequested) {
      stepper.hop(root, this.req, this.hopRequested, 0.07, 0.18);
      this.hopRequested = 0;
    }

    // --- upper body: blend the mode poses
    const c = this.ctx;
    c.time = time;
    c.actionTime = this.actionTime;
    c.speed = speed;
    c.runBlend = this.run;
    c.shuffleBlend = this.shuffle;
    c.hipYaw = this.hipYaw;
    c.leanPitch = this.leanPitch;
    c.leanBend = this.leanBend;
    c.crouch = splitDip + this.splitWiden * 0.15;
    // arm swing from where the feet are: the off foot forward = hitting arm forward
    const f0 = stepper.out[0].ball;
    const f1 = stepper.out[1].ball;
    const fx = Math.sin(this.hipYaw);
    const fz = Math.cos(this.hipYaw);
    const stride = Math.max(0.3, this.req.gait.stride * 0.5);
    c.armSwing = clamp(((f1.x - f0.x) * fx + (f1.z - f0.z) * fz) / stride, -1, 1) * ramp(speed, 0.2, 1.0);
    // walking rides up over the planted leg; running dips through each stance
    const bobAmp = lerp(0.012, -0.03, this.run * (1 - this.walkGait)) * ramp(speed, 0.3, 1.2);
    c.bob = bobAmp * stepper.bobPhase + splitLift;
    let total = 0;
    for (let mi = 0; mi < MODES.length; mi++) {
      const m = MODES[mi];
      const w = this.modeW[mi];
      if (w < 0.002) continue;
      const target = total === 0 ? this.params : this.modeParams;
      this.poseFor(m, target, c);
      if (total > 0) this.params.blend(this.modeParams, w / (total + w));
      total += w;
    }
  }

  // Between points the body is never a statue: weight shifts from leg to
  // leg (~0.6 Hz), the odd burst of small bounces on the toes, the racket
  // twirled in a loosened grip now and then, and before a serve the ball is
  // bounced 2-3 times in front of the front foot (Dribble).
  updateIdle(dt, speed, sp, root) {
    const c = this.ctx;
    const stillNow = speed < 0.3 && sp === null && !this.strokeOn;
    this.still = stillNow ? this.still + dt : 0;
    const want = ramp(this.still, 0.3, 1.0);
    this.idleW += (want - this.idleW) * approach(stillNow ? 2.5 : 9, dt);
    c.idle = this.idleW;
    const t = c.time + dt; // (c.time is set below; any steady clock will do)
    this.idleClock = (this.idleClock || 0) + dt;
    const k = this.idleClock;
    // weight shift: a ~0.6 Hz sway with a slower drift on top
    c.sway = Math.sin(k * 3.7) * 0.75 + Math.sin(k * 1.27 + 1.3) * 0.25;
    // a burst of three small bounces on the toes every ~3.4 s
    const bp = (k + 0.9) % 3.4;
    c.bounce = bp < 0.9 ? Math.pow(Math.sin((Math.PI * bp) / 0.3), 2) * Math.sin((Math.PI * bp) / 0.9) : 0;
    // racket twirl: only started from a settled stance, always finished
    if (this.twirlT < 0) {
      if (this.idleW > 0.9 || (this.walkGait > 0.8 && speed < 2)) this.nextTwirl -= dt;
      if (this.nextTwirl <= 0 && this.drib.mix < 0.05) {
        this.twirlT = 0;
        this.nextTwirl = 4.2 + 2.4 * (0.5 + 0.5 * Math.sin(k * 0.71));
      }
    }
    if (this.twirlT >= 0) {
      this.twirlT += dt;
      const u = this.twirlT;
      c.twirl = Math.PI * 2 * smooth01((u - 0.08) / 0.42);
      c.twirlLoose = ramp(u, 0, 0.08) * (1 - ramp(u, 0.5, 0.66));
      if (u >= 0.66) {
        this.twirlT = -1;
        c.twirl = 0;
        c.twirlLoose = 0;
      }
    }
    void t;
    // pre-serve ball bounce
    const d = this.drib;
    d.update(dt, this.weights.serveReady > 0.9 && speed < 0.05 && this.ballInHand && !this.strokeOn, this.handBall);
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

  blendRequests(speed, root, stepper) {
    const r = this.req;
    let total = 0;
    for (let mi = 0; mi < MODES.length; mi++) {
      const m = MODES[mi];
      const w = this.modeW[mi];
      if (w < 0.002) continue;
      const target = total === 0 ? r : _tmpReq;
      this.requestFor(m, target, speed);
      if (total > 0) r.blend(_tmpReq, w / (total + w));
      total += w;
    }
    r.speed = speed;
    r.shuffle = this.shuffle;
    r.walk = this.walkGait;
    gaitTiming(speed, this.shuffle, this.walkGait, r.gait);
    r.stepHeight = lerp(lerp(0.07, 0.05, this.shuffle), 0.26, this.run * ramp(speed, 2, 4.5));
    r.stepHeight = lerp(r.stepHeight, 0.06, this.walkGait);
    // running has no double support: the stance cap only binds at a walk
    r.maxStance = lerp(r.maxStance, 1.6, ramp(speed, 2.0, 4.0));
  }

  requestFor(mode, r, speed) {
    const yaw = this.hipYaw;
    let width;
    let toe = 9 * DEG;
    let heel = 0;
    r.auto = 1;
    r.tol = 0.09;
    r.yawTol = 32 * DEG;
    r.maxStance = 1.0;
    if (mode === 'serveReady') {
      const s = SERVE_STANCE;
      r.rest[0].set(s.back.x, 0, s.back.z);
      r.rest[1].set(s.front.x, 0, s.front.z);
      r.restDir[0].set(Math.sin(s.back.yawDeg * DEG), 0, Math.cos(s.back.yawDeg * DEG));
      r.restDir[1].set(Math.sin(s.front.yawDeg * DEG), 0, Math.cos(s.front.yawDeg * DEG));
      r.restPitch[0] = r.restPitch[1] = 0;
      r.lat.set(1, 0, 0);
      r.tol = 0.07;
      r.yawTol = 20 * DEG;
      return;
    }
    if (mode === 'athletic') {
      width = lerp(lerp(0.66, 0.58, this.shuffle), 0.2, this.run) + this.splitWiden;
      // (up on the toes through the idle bounces)
      heel = lerp(0.12, 0, this.run) + 0.3 * this.ctx.bounce * this.idleW;
      toe = lerp(12, 4, this.run) * DEG;
    } else if (mode === 'walk' || mode === 'dejected') {
      width = lerp(0.3, 0.2, ramp(speed, 0.2, 0.8));
      toe = 7 * DEG;
    } else {
      width = 0.32;
    }
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    r.lat.set(c, 0, -s);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const x = (side * width) / 2;
      const z = mode === 'athletic' ? -0.02 * side : 0;
      r.rest[i].set(x * c + z * s, 0, -x * s + z * c);
      const fy = yaw + side * toe;
      r.restDir[i].set(Math.sin(fy), 0, Math.cos(fy));
      r.restPitch[i] = heel;
    }
  }
}

