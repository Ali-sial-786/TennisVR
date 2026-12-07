// SloppyHuman: a person who has never held a racket in VR, for tests and
// tuning of the Play style (src/game/assist.js).
//
// RobotHuman solves the exact racket pose for every shot, which is why no
// test ever showed the owner's first report ("unplayable, even on easy it's
// hard to hit a serve or return"). This one plays through the very same
// pipeline (XR-shaped input -> HumanShell -> Locomotion, RacketRig, the
// sweep and the impact, ServeToss) but swings like a beginner holding a
// weightless controller:
//   - reaction: it starts to read the ball 250 ms after the opponent's hit;
//   - footwork: it walks (1.4 m/s at most) roughly toward where it can hit
//     the ball, nothing more; a ball it can't reach that way it lets go
//     (counted as unreachable);
//   - the swing: a rigid arc about a pivot ~1 m from the contact (like
//     RobotHuman) at a head speed anywhere from a push (3 m/s) to a wild
//     swipe (20 m/s), aimed at a loose target in the far court, mostly low
//     to high, sometimes flat or a chop; the string point passes the planned
//     contact with a Gaussian error of 10 cm in each axis, 50 ms early or
//     late (sd), and the face is off by 15 deg (sd) in pitch and in yaw;
//   - the serve: the toss is either just a trigger click with the hand still
//     or a clumsy lift (2.5-5 m/s, tilted, let go a little early or late),
//     then an overhead, sidearm or underarm swing with the same errors.
// It keeps a log of every incoming ball, swing and serve for the stats
// (test/helpers/assistStats.js). Deterministic for a seed.
import * as THREE from 'three';
import { NEAR, BALL, SURFACES } from '../../src/core/constants.js';
import { predict, sampleAt } from '../../src/physics/ballSim.js';
import { RobotHuman, ROBOT, ARM, racketFrame, syntheticContact, stateAfter } from '../../src/game/robotHuman.js';
import { isIn, serviceBox } from '../../src/game/referee.js';
import { gauss } from '../../src/ai/random.js';
import { forwardOfYaw, rightOfYaw } from '../../src/player/locomotion.js';

const R = BALL.radius;
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

export const SLOPPY = Object.freeze({
  reaction: 0.25, // s after the opponent's hit before it reads the ball
  walk: 1.4, // m/s: walking pace, no running
  stretch: 0.45, // m it can lean / reach beyond where its feet get
  contactSd: 0.1, // m, the string point's miss of the planned contact, each axis
  timingSd: 0.05, // s, early / late
  faceSd: 15, // deg, face pitch and yaw
  swing: [3, 20], // m/s head speed: a push .. a wild swipe
  serveSwing: [4, 20],
  styles: [0.7, 0.2, 0.1], // low-to-high, flat, high-to-low
  minY: 0.3, // contact heights it will swing at
  maxY: 1.75,
  minLead: 0.62, // s from reading the ball to contact it needs for a swing
  pressToss: 0.5, // share of tosses that are just a trigger click
  serveKinds: [0.6, 0.25, 0.15], // overhead, sidearm, underarm
  recovers: true, // walks back to the middle after its shot (a real beginner often doesn't)
  stickShy: false, // never touches the move stick: it plans its swings as if it would walk, but only reaches
  // (a ball that is not within `stretch` + 0.15 m of where it needs to stand, 0.2 s before the contact,
  // is not swung at: a miss). For the Assisted side-step (HumanShell SIDESTEP).
});

const pick = (rng, w) => {
  let r = rng() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0) return i;
  return w.length - 1;
};
const uni = (rng, [a, b]) => a + (b - a) * rng();

const _n = new THREE.Vector3();
const _X = new THREE.Vector3();
const _Y = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _u = new THREE.Vector3();
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _a1 = new THREE.Vector3();
const _a2 = new THREE.Vector3();
const _a3 = new THREE.Vector3();

export class SloppyHuman extends RobotHuman {
  // opts: RobotHuman's, plus sloppy: overrides of SLOPPY
  constructor(opts = {}) {
    super(opts);
    this.sl = { ...SLOPPY, ...(opts.sloppy || {}) };
    this._planAt = -1;
    this._lastDrop = false;
    this.log = { incoming: [], tosses: [] };
  }

  observe(events, from = 0) {
    for (let i = from; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'toss' && e.by === NEAR) this.log.tosses.push({ drop: !!e.drop, ideal: !!e.ideal });
      if (e.type === 'toss' && e.by === NEAR) this._lastDrop = !!e.drop;
    }
    super.observe(events, from);
  }

  update(dt, game, shell) {
    // the reaction: read the ball a moment after the opponent's hit
    if (this._wantPlan) {
      this._wantPlan = false;
      this._planAt = game.time + this.sl.reaction;
    }
    if (this._planAt >= 0 && game.time >= this._planAt) {
      this._planAt = -1;
      if (game.state === 'live') this._wantPlan = true;
    }
    if (game.state !== 'live' && game.state !== 'toss') this._planAt = -1;
    // stick-shy: a ball it can't reach from where it stands (or was carried to) is let go
    const sw = this.swing;
    if (this.sl.stickShy && sw && !sw.hit && !sw.serve && this.goal && sw.tc - game.time < 0.2) {
      const h = shell.headWorld(_p);
      if (Math.hypot(this.goal.x - h.x, this.goal.z - h.z) > this.sl.stretch + 0.15) {
        sw.shot.outOfReach = true;
        this.swing = null;
      }
    }
    // after its shot RobotHuman walks back to the middle; `recovers: false` stays put
    this._noRecover = !this.sl.recovers && game.state === 'live' && game.lastHitBy === NEAR && (!this.swing || this.swing.hit);
    return super.update(dt, game, shell);
  }

  // The thumbstick toward the goal at walking pace only.
  _drive(dt, shell, goal, head) {
    const stick = this.xr.hands[this.offHand].stick;
    stick.x = stick.y = 0;
    if (!goal || this._noRecover || this.sl.stickShy) return;
    const dx = goal.x - head.x;
    const dz = goal.z - head.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;
    const L = shell.loco.settings;
    const vmax = L.maxSpeed * L.moveSpeed;
    const speed = Math.min(this.sl.walk, Math.sqrt(2 * L.brake * 0.8 * dist), dist * 6);
    const m = Math.min(1, Math.pow(speed / vmax, 1 / L.stickCurve));
    const yaw = shell.loco.headYawWorld();
    forwardOfYaw(yaw, _f);
    rightOfYaw(yaw, _r);
    const ux = dx / dist;
    const uz = dz / dist;
    stick.x = (ux * _r.x + uz * _r.z) * m;
    stick.y = -(ux * _f.x + uz * _f.z) * m;
  }

  // A groundstroke: where it can get to at walking pace, then a sloppy swing.
  _planReturn(game, head) {
    const sl = this.sl;
    const rng = this.rng;
    const st = game.ball.state;
    const surface = SURFACES[game.surfaceId];
    const pred = predict(st, surface, { maxTime: 4, maxBounces: 2, sample: 1 / 240 });
    const bounces = pred.events.filter((e) => e.type === 'bounce');
    const b1 = bounces[0];
    const rec = { time: game.time, reachable: false, out: false };
    this.log.incoming.push(rec);
    if (!b1 || b1.position.z <= 0) {
      rec.notMine = true;
      return;
    }
    const ref = game.referee;
    const serveBall = ref && ref.phase === 'serveFlight';
    const good = serveBall ? isIn(b1.position, { service: { server: ref.server, serveSide: ref.serveSide } }) : isIn(b1.position, { side: NEAR });
    if (!good) {
      rec.out = true;
      this.letGo++;
      return;
    }
    const wall = pred.events.find((e) => e.type === 'wall');
    let tEnd = bounces[1] ? bounces[1].t - 0.02 : pred.duration;
    if (wall) tEnd = Math.min(tEnd, wall.t - 0.05);
    const bounds = game._boundsNormal;
    let best = null;
    for (let t = b1.t + 0.03; t < tEnd; t += 1 / 90) {
      if (t < sl.minLead) continue;
      sampleAt(pred, t, _p, _v);
      if (_p.y < sl.minY || _p.y > sl.maxY || _p.z < 1.5) continue;
      for (const fh of [true, false]) {
        const s = fh ? this.side : -this.side;
        const hx = THREE.MathUtils.clamp(_p.x - s * ARM, bounds.minX, bounds.maxX);
        const hz = THREE.MathUtils.clamp(_p.z + 0.2, bounds.minZ, bounds.maxZ);
        if (sl.stickShy && Math.abs(hz - head.z) > sl.stretch) continue; // it lets the ball come to it
        const dist = Math.hypot(hx - head.x, hz - head.z);
        const can = sl.walk * Math.max(0, t - 0.15) + sl.stretch;
        if (dist > can) continue;
        const score = -Math.abs(_p.y - 0.95) * 2 - dist * 0.4 + (fh ? 0.5 : 0) + (_v.y < 0 ? 0.2 : 0);
        if (!best || score > best.score) best = { score, t, fh, y: _p.y };
      }
    }
    if (!best) return;
    rec.reachable = true;
    const contact = stateAfter(st, surface, best.t, this._st);
    const s = best.fh ? this.side : -this.side;
    // the intent: a loose target in the far court, a swing style and speed
    const target = new THREE.Vector3((rng() - 0.5) * 6, 0, -(7 + rng() * 3));
    const style = pick(rng, sl.styles);
    const rise = style === 0 ? uni(rng, [10, 35]) : style === 1 ? uni(rng, [-5, 8]) : uni(rng, [-30, -12]);
    const faceEl = style === 0 ? 3 : style === 1 ? 5 : 14;
    const shot = { kind: 'ground', comfortable: true, reachable: true, forehand: best.fh, contactY: best.y, hit: false, result: null, style, rec };
    this._sloppySwing(game, contact.position, target, {
      rise,
      faceEl,
      speed: uni(rng, sl.swing),
      sigma: best.fh ? -this.side : this.side,
      radial: new THREE.Vector3(s, 0, 0),
      uRef: UP,
      tc: game.time + best.t,
      serve: false,
      shot,
    });
    rec.shot = shot;
  }

  // A serve swing at the toss: overhead, sidearm or underarm.
  _planServe(game, head) {
    const sl = this.sl;
    const rng = this.rng;
    const st = game.ball.state;
    const surface = SURFACES[game.surfaceId];
    const pred = predict(st, surface, { maxTime: 3, maxBounces: 1, sample: 1 / 240 });
    const kind = pick(rng, sl.serveKinds);
    const want = kind === 0 ? head.y + 0.75 + 0.12 * gauss(rng) : kind === 1 ? 1.45 + 0.1 * gauss(rng) : 0.95 + 0.1 * gauss(rng);
    const S = pred.samples;
    let tHit = -1;
    let apexY = -1;
    let apexT = 0;
    for (let i = 0; i < pred.count; i++) if (S[i * 7 + 2] > apexY) (apexY = S[i * 7 + 2]), (apexT = S[i * 7]);
    for (let i = 1; i < pred.count; i++) {
      const y0 = S[(i - 1) * 7 + 2];
      const y1 = S[i * 7 + 2];
      if (S[i * 7 + 5] < 0 && y0 >= want && y1 < want) {
        tHit = S[(i - 1) * 7] + ((y0 - want) / (y0 - y1)) * (S[i * 7] - S[(i - 1) * 7]);
        break;
      }
    }
    if (tHit < 0 && apexY > 0.6) tHit = apexT + 0.08; // a low toss: hit it just after the top
    const shot = { kind: 'serve', serveKind: kind, first: game.serveNumber === 1, comfortable: true, reachable: tHit >= 0.4, hit: false, result: null };
    this.shots.push(shot);
    if (tHit < 0.4) {
      shot.noSwing = true;
      return;
    }
    const contact = stateAfter(st, surface, tHit, this._st);
    const box = serviceBox(NEAR, game.serveSide);
    const target = new THREE.Vector3((box.xMin + box.xMax) / 2 + (rng() - 0.5) * 2, 0, (box.zMin + box.zMax) / 2);
    const rise = kind === 0 ? -8 : kind === 1 ? 3 : 25;
    const faceEl = kind === 0 ? -4 : kind === 1 ? 4 : 22;
    const radial = kind === 0 ? UP.clone() : kind === 1 ? new THREE.Vector3(this.side, 0, 0) : new THREE.Vector3(0, -1, 0);
    this._sloppySwing(game, contact.position, target, {
      rise,
      faceEl,
      speed: uni(rng, sl.serveSwing),
      sigma: -this.side,
      radial,
      uRef: new THREE.Vector3(this.side, 0, 0),
      tc: game.time + tHit,
      serve: true,
      shot,
    });
  }

  // The arc: the string point passes Pc + error at tc + error, moving at
  // `speed` toward the target, `rise` deg up; the face points at the target
  // `faceEl` deg up, off by the face error. Sets this.swing.
  _sloppySwing(game, Pc, target, o) {
    const sl = this.sl;
    const rng = this.rng;
    const dx = target.x - Pc.x;
    const dz = target.z - Pc.z;
    const dl = Math.hypot(dx, dz);
    const hx = dx / dl;
    const hz = dz / dl;
    const rise = o.rise * DEG;
    const Vr = new THREE.Vector3(hx * Math.cos(rise), Math.sin(rise), hz * Math.cos(rise)).multiplyScalar(o.speed);
    // the face: toward the target, faceEl up, then the errors
    const yawE = sl.faceSd * DEG * gauss(rng);
    const pitchE = sl.faceSd * DEG * gauss(rng);
    const az = Math.atan2(hx, hz) + yawE;
    const el = o.faceEl * DEG + pitchE;
    _n.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    racketFrame(_n, o.sigma, o.radial, o.uRef, _X, _Y, _Z, _u);
    const err = new THREE.Vector3(gauss(rng), gauss(rng), gauss(rng)).multiplyScalar(sl.contactSd);
    const Pk = Pc.clone().addScaledVector(_n, -R).add(err); // where the string point will pass
    const c = syntheticContact(Pk.clone().addScaledVector(_n, R), _n, o.sigma, _X, _Y, _Z);
    // pivot ~1 m from the strings, perpendicular to the swing
    const Vh = Vr.clone().normalize();
    const r = _Y.clone().addScaledVector(Vh, -_Y.dot(Vh));
    if (r.lengthSq() < 1e-6) r.copy(UP).addScaledVector(Vh, -UP.dot(Vh));
    r.normalize();
    const C = Pk.clone().addScaledVector(r, -ARM);
    const axis = new THREE.Vector3().crossVectors(r, Vh).normalize();
    const w = o.speed / ARM;
    const Tp = ROBOT.plateau;
    const back = o.serve ? 2.4 : ROBOT.backswingAngle;
    const Tr = THREE.MathUtils.clamp(2 * (back / Math.max(w, 1) - Tp), 0.06, 0.4);
    const Tf = ROBOT.follow;
    const tc = o.tc + sl.timingSd * gauss(rng);
    o.shot.swingSpeed = o.speed;
    o.shot.faceErr = [yawE / DEG, pitchE / DEG];
    o.shot.contactErr = err.length();
    o.shot.timingErr = tc - o.tc;
    o.shot.target = target.clone();
    o.shot.plannedT = o.tc;
    if (!o.serve) this.shots.push(o.shot);
    this.swing = {
      tc,
      serve: o.serve,
      shot: o.shot,
      Pc: Pc.clone(),
      C,
      axis,
      w,
      Tp,
      Tr,
      Tf,
      Oc: c.origin.clone(),
      qc: c.racketQuaternion.clone(),
      thetaBack: -w * (Tp + 0.5 * Tr),
      thetaEnd: w * (Tp + 0.5 * Tf),
      hit: false,
    };
    if (!o.serve) this.goal = this._goal.set(C.x, 0, C.z + 0.15);
  }

  // The toss: a trigger click with the hand still, or a clumsy lift.
  _offHandPose(t1, head) {
    if (!this._offO) {
      this._offO = new THREE.Vector3();
      this._offQ = new THREE.Quaternion();
    }
    const o = -this.side;
    if (this.offHand === 'left') _m4.makeBasis(_a1.set(0, 1, 0), _a2.set(-1, 0, 0), _a3.set(0, 0, 1));
    else _m4.makeBasis(_a1.set(0, -1, 0), _a2.set(1, 0, 0), _a3.set(0, 0, 1));
    this._offQ.setFromRotationMatrix(_m4);
    const rest = _p.set(head.x + 0.24 * o, head.y - 0.62, head.z - 0.32);
    const oh = this.xr.hands[this.offHand];
    const sv = this.serve;
    oh.trigger = 0;
    if (!sv) {
      this._offO.copy(rest);
      return;
    }
    if (sv.style === undefined) {
      const rng = this.rng;
      // after a click that only dropped the ball, it tries a lift
      sv.style = !this._lastDrop && rng() < this.sl.pressToss ? 'press' : 'lift';
      sv.vRel = 2.5 + 2.5 * rng();
      sv.tiltX = 12 * DEG * gauss(rng);
      sv.tiltZ = 12 * DEG * gauss(rng);
      sv.letGo = 0.05 * gauss(rng);
    }
    const tau = t1 - sv.start;
    if (tau < 0) {
      this._offO.copy(rest);
      oh.trigger = tau > -0.4 ? 1 : 0;
      return;
    }
    if (sv.style === 'press') {
      this._offO.copy(rest); // let go with the hand still
      return;
    }
    const vRel = sv.vRel;
    const Ta = 0.12;
    const Tc = 0.09;
    const Tb = 0.12;
    const dir = _v.set(Math.sin(sv.tiltX) + 0.04 * this.side, 1, Math.sin(sv.tiltZ) - 0.1).normalize();
    let d;
    if (tau < Ta) d = (0.5 * vRel * tau * tau) / Ta;
    else if (tau < Ta + Tc) d = 0.5 * vRel * Ta + vRel * (tau - Ta);
    else if (tau < Ta + Tc + Tb) {
      const u = tau - Ta - Tc;
      d = 0.5 * vRel * Ta + vRel * Tc + vRel * u - (0.5 * vRel * u * u) / Tb;
    } else {
      const dTop = 0.5 * vRel * Ta + vRel * Tc + 0.5 * vRel * Tb;
      const k = Math.min(1, Math.max(0, (tau - Ta - Tc - Tb - 0.3) / 0.5));
      d = dTop * (1 - k * k * (3 - 2 * k));
    }
    this._offO.copy(rest).addScaledVector(dir, d);
    oh.trigger = tau < Ta + Tc + sv.letGo ? 1 : 0;
  }
}
