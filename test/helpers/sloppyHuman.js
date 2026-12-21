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
    const shot = { kind: 'ground', comfortable: true, reachable: true, forehand: best.fh, contactY: best.y, hit: false, result: null, style, rec, ret: !!rec.serve };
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
    // (the novice: one swing in ten wildly off, sl.wildT early or late)
    const tc = o.tc + (sl.wild > 0 && rng() < sl.wild ? (rng() < 0.5 ? -1 : 1) * sl.wildT : sl.timingSd * gauss(rng));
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

// ---------------------------------------------------------------- novice --
//
// NoviceHuman: a far weaker player than SloppyHuman, for the Easy play
// style (round 5, docs/dev/reports/easy-mode.md). The owner said again
// "make the game playable": a real first-timer in a headset is much worse
// than the sloppy model (10 cm, 50 ms, walks perfectly with the stick).
//   - never touches the move stick (stick-shy): where it stands is where the
//     game puts it (Auto-move) or where it already was;
//   - it reads the ball after `reaction`, then waits to settle (while it is
//     being carried, up to `minLead` s before the ball arrives) and only then
//     picks its contact: the point of the ball's path after the bounce
//     nearest its forehand or backhand hitting spot; a point further than
//     `reach` m from its racket shoulder it cannot get the racket to (a ball
//     out of reach: no swing);
//   - the swing: the string point misses the contact by `contactSd` (30 cm)
//     in each axis, `timingSd` (150 ms) early / late, one swing in ten
//     `wildT` (300 ms) off, the face `faceSd` (35 deg) off, 2-12 m/s, any
//     style; its takeback is squeezed into the time it has (no jump);
//   - the serve: a trigger press or a clumsy lift, then a swing of a random
//     shape (overhead, sidearm, underarm or a push) at a random height, with
//     the same errors; on Easy it times it on the hanging toss
//     (game.tossTimeTo), else on the toss's flight.
export const NOVICE = Object.freeze({
  ...SLOPPY,
  reaction: 0.3,
  contactSd: 0.3,
  timingSd: 0.15,
  faceSd: 35,
  swing: [2, 12],
  serveSwing: [2, 12],
  wild: 0.1,
  wildT: 0.3,
  styles: [0.5, 0.3, 0.2],
  serveShapes: [0.35, 0.25, 0.25, 0.15], // overhead, sidearm, underarm, push
  stickShy: true,
  recovers: false,
  maxLead: 1.0, // s before the ball arrives: the earliest it commits to a swing ...
  minLead: 0.62, // ... and the latest, even if it is still being carried
  reach: 1.25, // m from the racket shoulder to the contact it can get the racket to
  minY: 0.25,
  maxY: 1.95,
});

const _sh = new THREE.Vector3();
const _hp = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class NoviceHuman extends SloppyHuman {
  constructor(opts = {}) {
    super({ ...opts, sloppy: { ...NOVICE, ...(opts.sloppy || {}) } });
    this._commit = null; // {at (earliest), last (latest), rec}
    this.novice = { commits: 0, outOfReach: 0, notSettled: 0 };
  }

  update(dt, game, shell) {
    // the first read (SloppyHuman: after the reaction) only schedules the commit
    const r = super.update(dt, game, shell);
    const c = this._commit;
    if (c && game.state === 'live' && game.lastHitBy !== NEAR && !this.swing) {
      const settled = shell.loco.speed < 0.35;
      if (game.time >= c.last || (game.time >= c.at && settled)) {
        if (!settled) this.novice.notSettled++;
        this._commit = null;
        // where it will be: still being carried, it reckons with a little more of it (as anyone would)
        const h = shell.headWorld(_hp);
        const lead = Math.max(0, Math.min(0.35, c.last + this.sl.minLead - game.time - 0.3));
        h.addScaledVector(shell.loco.velocity, lead);
        this._commitSwing(game, h, c.rec);
      }
    } else if (c && (game.state !== 'live' || game.lastHitBy === NEAR)) this._commit = null;
    return r;
  }

  // The first read of the opponent's ball: is it mine, is it in, when does it get here?
  _planReturn(game, head) {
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
    rec.serve = !!serveBall;
    const good = serveBall ? isIn(b1.position, { service: { server: ref.server, serveSide: ref.serveSide } }) : isIn(b1.position, { side: NEAR });
    if (!good) {
      rec.out = true;
      this.letGo++;
      return;
    }
    // when it gets to me: after the bounce, about level with where I stand
    let tArr = b1.t + 0.35;
    const S = pred.samples;
    for (let i = 1; i < pred.count; i++) {
      if (S[i * 7] <= b1.t) continue;
      if (S[i * 7 + 3] >= head.z - 0.6) {
        tArr = S[i * 7];
        break;
      }
    }
    this._commit = { at: game.time + tArr - this.sl.maxLead, last: game.time + tArr - this.sl.minLead, rec };
  }

  // Settled (or out of time): pick the contact and swing.
  _commitSwing(game, head, rec) {
    const sl = this.sl;
    const rng = this.rng;
    const st = game.ball.state;
    const surface = SURFACES[game.surfaceId];
    const pred = predict(st, surface, { maxTime: 3, maxBounces: 2, sample: 1 / 240 });
    const bounces = pred.events.filter((e) => e.type === 'bounce');
    // a ball that has not bounced yet bounces first (no volleys); one that has, plays on
    const after = game.referee && game.referee.bounces > 0 ? 0 : bounces[0] ? bounces[0].t + 0.03 : 0;
    const wall = pred.events.find((e) => e.type === 'wall');
    let tEnd = bounces[game.referee && game.referee.bounces > 0 ? 0 : 1] ? bounces[game.referee && game.referee.bounces > 0 ? 0 : 1].t - 0.02 : pred.duration;
    if (wall) tEnd = Math.min(tEnd, wall.t - 0.05);
    const s = this.side;
    this.novice.commits++;
    let best = null;
    for (let t = Math.max(after, 0.3); t < tEnd; t += 1 / 120) {
      sampleAt(pred, t, _p, _v);
      if (_p.y < sl.minY || _p.y > sl.maxY) continue;
      for (const fh of [true, false]) {
        const sx = fh ? s : -s;
        // its natural hitting spot on that side: a forearm and a racket out, a little in front
        const hx = head.x + sx * 0.75;
        const hz = head.z - 0.35;
        const d = Math.hypot(_p.x - hx, _p.z - hz) + 0.3 * Math.abs(_p.y - 0.95) + (fh ? 0 : 0.15);
        if (!best || d < best.d) best = { d, t, fh, y: _p.y };
      }
    }
    if (!best) return;
    sampleAt(pred, best.t, _p, null);
    // within reach of the racket shoulder?
    _sh.set(head.x + s * 0.18, head.y - 0.25, head.z);
    if (_p.distanceTo(_sh) > sl.reach) {
      this.novice.outOfReach++;
      const shot = { kind: 'ground', comfortable: false, reachable: false, outOfReach: true, hit: false, result: null, rec, ret: !!rec.serve };
      this.shots.push(shot);
      return;
    }
    rec.reachable = true;
    const contact = stateAfter(st, surface, best.t, this._st);
    const sx = best.fh ? s : -s;
    const target = new THREE.Vector3((rng() - 0.5) * 6, 0, -(7 + rng() * 3));
    const style = pick(rng, sl.styles);
    const rise = style === 0 ? uni(rng, [10, 35]) : style === 1 ? uni(rng, [-5, 8]) : uni(rng, [-30, -12]);
    const faceEl = style === 0 ? 3 : style === 1 ? 5 : 14;
    const shot = { kind: 'ground', comfortable: true, reachable: true, forehand: best.fh, contactY: best.y, hit: false, result: null, style, rec, ret: !!rec.serve };
    this._sloppySwing(game, contact.position, target, {
      rise,
      faceEl,
      speed: uni(rng, sl.swing),
      sigma: best.fh ? -s : s,
      radial: new THREE.Vector3(sx, 0, 0),
      uRef: UP,
      tc: game.time + best.t,
      serve: false,
      shot,
    });
    this._fitTakeback(game);
    this.goal = null; // it does not walk (and SloppyHuman's stick-shy check is this class's reach check)
    rec.shot = shot;
  }

  // A serve: a swing of a random shape at a random height on its way down.
  _planServe(game, head) {
    const sl = this.sl;
    const rng = this.rng;
    const kind = pick(rng, sl.serveShapes);
    const want = kind === 0 ? head.y + 0.6 + 0.25 * gauss(rng) : kind === 1 ? 1.45 + 0.2 * gauss(rng) : kind === 2 ? 0.95 + 0.15 * gauss(rng) : 1.25 + 0.2 * gauss(rng);
    let tHit = -1;
    const contact = this._st;
    const hang = game._hang && game._hang.phase !== 'off' && game.tossTimeTo;
    if (hang) {
      tHit = game.tossTimeTo(want);
      if (tHit < 0) tHit = game.tossTimeTo(game._hang.contactY);
      if (tHit >= 0) game.tossAfter(tHit, contact);
    } else {
      const st = game.ball.state;
      const surface = SURFACES[game.surfaceId];
      const pred = predict(st, surface, { maxTime: 3, maxBounces: 1, sample: 1 / 240 });
      const S = pred.samples;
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
      if (tHit < 0 && apexY > 0.6) tHit = apexT + 0.08;
      if (tHit >= 0) stateAfter(st, surface, tHit, contact);
    }
    const shot = { kind: 'serve', serveKind: kind, first: game.serveNumber === 1, comfortable: true, reachable: tHit >= 0.3, hit: false, result: null };
    this.shots.push(shot);
    if (tHit < 0.3) {
      shot.noSwing = true;
      return;
    }
    const box = serviceBox(NEAR, game.serveSide);
    const target = new THREE.Vector3((box.xMin + box.xMax) / 2 + (rng() - 0.5) * 2, 0, (box.zMin + box.zMax) / 2);
    const rise = kind === 0 ? -8 : kind === 1 ? 3 : kind === 2 ? 25 : 0;
    const faceEl = kind === 0 ? -4 : kind === 1 ? 4 : kind === 2 ? 22 : 6;
    const radial = kind === 0 ? UP.clone() : kind === 2 ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(this.side, 0, 0);
    this._sloppySwing(game, contact.position, target, {
      rise,
      faceEl,
      speed: kind === 3 ? uni(rng, [2, 4]) : uni(rng, sl.serveSwing),
      sigma: -this.side,
      radial,
      uRef: new THREE.Vector3(this.side, 0, 0),
      tc: game.time + tHit,
      serve: true,
      shot,
    });
    this._fitTakeback(game);
  }

  // Squeeze the takeback into the time left before the swing (a late commit
  // starts it from the ready pose, not half-way: no racket jump).
  _fitTakeback(game) {
    const sw = this.swing;
    if (!sw) return;
    const left = sw.tc - sw.Tp - sw.Tr - game.time - 0.03;
    sw.takeback = Math.max(0.15, Math.min(ROBOT.takeback, left));
  }

  _racketPose(t1, head) {
    const sw = this.swing;
    if (!sw || !sw.takeback || sw.takeback === ROBOT.takeback) return super._racketPose(t1, head);
    // RobotHuman's, with this swing's own takeback time
    this._ready(head);
    const O = this._racketO;
    const Q = this._racketQ;
    const tau = t1 - sw.tc;
    const tStart = -sw.Tp - sw.Tr;
    if (tau < tStart) {
      const k = Math.min(1, Math.max(0, 1 - (tStart - tau) / sw.takeback));
      const ks = k * k * (3 - 2 * k);
      this._arcPose(sw, sw.thetaBack, _p, _q);
      O.copy(this._readyO).lerp(_p, ks);
      Q.copy(this._readyQ).slerp(_q, ks);
      return;
    }
    return super._racketPose(t1, head);
  }
}
