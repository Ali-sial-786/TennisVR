// RobotHuman: a scripted stand-in for the person in the headset, so the whole
// human pipeline can be exercised without one (Node tests, ?robot=1).
//
// Each frame it writes what XRInput would read from a headset - head pose and
// both controllers in the rig's space, thumbsticks, trigger - and the
// HumanShell turns that into world poses exactly as it does in VR. So the
// robot moves with the thumbstick through Locomotion (speed and acceleration
// limits, court bounds, the serve restriction), its racket goes through the
// RacketRig filter and the swept collision and impact physics, and its serve
// toss goes through ServeToss. Nothing is shortcut: if a shot lands in, the
// real code path put it there.
//
// How it plays a groundstroke:
//   1. When the opponent hits, predict the ball with the game's own simulator
//      and pick a contact after the bounce at a comfortable height that it
//      can run to in time (forehand or backhand).
//   2. Pick a target deep in the far court and ask solveShotByClearance for
//      the outgoing velocity that lands there (net clearance 0.5-1.0 m).
//   3. Solve numerically for the racket face normal and racket speed that
//      produce exactly that outgoing velocity through resolveImpact (the same
//      impact model the game runs), feeding the spin the impact really makes
//      back into the shot solver until the two agree.
//   4. Turn that into a swing: the racket rotates about a pivot ~1 m from the
//      contact (the body + arm), its angular speed ramps up, holds steady
//      through contact (so the rig's frame-to-frame velocity is exact) and
//      ramps down in the follow-through. Racket poses become grip poses with
//      the inverse of the rig's mount.
// The serve: hold the trigger with the ball in the off hand, lift, release
// (ServeToss decides the toss), predict the real toss, then the same solve
// for a swing that meets the ball on its way down and lands in the box.
//
// It doesn't have to look pretty; it has to be deterministic (seeded) and
// land a healthy fraction of its shots.
import * as THREE from 'three';
import { NEAR, FAR, COURT, BALL, SURFACES, radPerSec, kmh } from '../core/constants.js';
import { BallSim, predict, sampleAt } from '../physics/ballSim.js';
import { spinComponents } from '../physics/flight.js';
import { solveShotByClearance } from '../physics/shotSolver.js';
import { resolveImpact } from '../racket/racketPhysics.js';
import { mountMatrix } from '../racket/racketRig.js';
import { RACKET } from '../racket/racketSpec.js';
import { isIn } from './referee.js';
import { forwardOfYaw, rightOfYaw } from '../player/locomotion.js';
import { makeRng } from './game.js';

const R = BALL.radius;
const BED = RACKET.stringBed.halfThickness;
export const HIT_Y = 0.52; // where on the strings the robot aims (between head centre and sweet spot)
export const ARM = 1.0; // pivot to contact (m)
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

export const ROBOT = Object.freeze({
  reaction: 0.12, // s before it starts to move after the opponent's hit
  runSpeed: 5.2, // m/s it plans with (the stick allows 6.5)
  personSpeed: 3.6, // ... with a person's stick (opts.personLegs: 4 m/s)
  takeback: 0.42, // s from the ready pose to the top of the backswing
  plateau: 0.025, // s of constant racket speed either side of contact
  follow: 0.16, // s of follow-through deceleration
  returnTime: 0.5, // s back to the ready pose
  backswingAngle: 1.9, // rad of arc before contact
  minY: 0.55,
  maxY: 1.45,
  idealY: 1.0,
  serveContactY: 2.62,
});

const makeFlags = () => ({ trigger: false, squeeze: false, a: false, b: false, stick: false });
function makeHand(handedness) {
  return {
    handedness,
    tracked: true,
    grip: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), valid: true, emulated: false },
    aim: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), valid: true, emulated: false },
    stick: { x: 0, y: 0 },
    trigger: 0,
    squeeze: 0,
    buttons: makeFlags(),
    pressed: makeFlags(),
    released: makeFlags(),
    source: null,
    gamepad: null,
  };
}

// Scratch
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _v = new THREE.Vector3();
const CARRY_LEAD = 0.3; // s (personLegs)
const _look = new THREE.Vector3();
const _h = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _s = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _sim = new BallSim();

const smooth = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));

// Racket frame for face normal n (world, from strings toward the ball), face
// sign sigma (which face meets the ball) and a radial preference: the handle
// points along `radial` made perpendicular to n. Writes X, Y, Z (world axes of
// the racket) and u (in the face plane, perpendicular to the handle, signed
// toward uRef): the direction of the "brush" that makes spin.
export function racketFrame(n, sigma, radial, uRef, X, Y, Z, u) {
  Y.copy(radial).addScaledVector(n, -radial.dot(n));
  if (Y.lengthSq() < 1e-8) Y.set(1, 0, 0).addScaledVector(n, -n.x);
  Y.normalize();
  Z.copy(n).multiplyScalar(sigma);
  X.crossVectors(Y, Z);
  u.crossVectors(n, Y).normalize();
  if (u.dot(uRef) < 0) u.negate();
}

// Everything resolveImpact needs for a centred strings hit with the racket
// at the given frame, the ball centre at Pc.
export function syntheticContact(Pc, n, sigma, X, Y, Z) {
  const pointWorld = Pc.clone().addScaledVector(n, -R);
  const origin = pointWorld.clone().addScaledVector(Y, -HIT_Y).addScaledVector(n, -BED);
  const q = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(X, Y, Z));
  return {
    tau: 0,
    time: 0,
    pointWorld,
    normalWorld: n.clone(),
    pointLocal: new THREE.Vector3(0, HIT_Y, sigma * BED),
    normalLocal: new THREE.Vector3(0, 0, sigma),
    ballCenter: Pc.clone(),
    racketMatrix: new THREE.Matrix4().compose(origin, q, ONE),
    racketQuaternion: q,
    origin,
    part: 'strings',
    onBed: true,
  };
}

// Face normal + racket speed so that resolveImpact sends the ball off with
// velocity Vdes. Unknowns: the normal's azimuth/elevation and the speed s
// along it; the racket also brushes along u at kt * s (spin). Newton with a
// finite-difference Jacobian. Returns the best found.
export function solveRacketForShot({ Pc, Vin, Win, Vdes, sigma, kt, radial, uRef, swingScale = 1 }) {
  const n = new THREE.Vector3();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  const u = new THREE.Vector3();
  const Vr = new THREE.Vector3();
  const evalAt = (phi, th, s) => {
    n.set(Math.cos(th) * Math.sin(phi), Math.sin(th), Math.cos(th) * Math.cos(phi));
    racketFrame(n, sigma, radial, uRef, X, Y, Z, u);
    Vr.copy(n).addScaledVector(u, kt).multiplyScalar(s);
    const contact = syntheticContact(Pc, n, sigma, X, Y, Z);
    const res = resolveImpact({ ballVelocity: Vin, ballSpin: Win, racketPointVelocity: Vr, contact, swingScale });
    const r = res.velocity.clone().sub(Vdes);
    if (res.separating) r.addScalar(50);
    return { r, res, contact, n: n.clone(), X: X.clone(), Y: Y.clone(), Z: Z.clone(), u: u.clone(), Vr: Vr.clone(), phi, th, s };
  };
  const d0 = Vdes.clone().sub(Vin).normalize();
  let phi = Math.atan2(d0.x, d0.z);
  let th = Math.asin(THREE.MathUtils.clamp(d0.y, -1, 1));
  let s = Math.max(2, 0.5 * Vdes.length() + 0.25 * Math.max(0, -Vin.dot(d0)) * 0);
  let cur = evalAt(phi, th, s);
  let best = cur;
  const J = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let it = 0; it < 16; it++) {
    const err = cur.r.length();
    if (err < best.r.length()) best = cur;
    if (err < 0.004) break;
    const h = [1e-4, 1e-4, 1e-3];
    const base = [phi, th, s];
    for (let k = 0; k < 3; k++) {
      const p = base.slice();
      p[k] += h[k];
      J[k].copy(evalAt(p[0], p[1], p[2]).r).sub(cur.r).divideScalar(h[k]);
    }
    // solve J d = -r (columns J[k]) by Cramer's rule
    const det = J[0].dot(_x.crossVectors(J[1], J[2]));
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) break;
    const b = _y.copy(cur.r).negate();
    let dphi = b.dot(_z.crossVectors(J[1], J[2])) / det;
    let dth = J[0].dot(_z.crossVectors(b, J[2])) / det;
    let ds = J[0].dot(_z.crossVectors(J[1], b)) / det;
    const lim = 0.25;
    const big = Math.max(Math.abs(dphi) / lim, Math.abs(dth) / lim, Math.abs(ds) / 6, 1);
    dphi /= big;
    dth /= big;
    ds /= big;
    phi += dphi;
    th += dth;
    s = Math.max(0.5, s + ds);
    cur = evalAt(phi, th, s);
  }
  if (cur.r.length() < best.r.length()) best = cur;
  return best;
}

// Ball state (position, velocity, spin) a time t after `state`, through the
// same simulator the game uses.
export function stateAfter(state, surface, t, out) {
  _sim.setSurface(surface);
  _sim.launch(state.position, state.velocity, state.spin);
  _sim.step(t);
  out.position.copy(_sim.state.position);
  out.velocity.copy(_sim.state.velocity);
  out.spin.copy(_sim.state.spin);
  return out;
}

export class RobotHuman {
  // opts: {seed | rng, hand ('right'), standHeight, aimScatter (m),
  //        dropFirstToss (bool), cheatServe (bool: tries to walk in while serving),
  //        aimAt (game => {x, z} | null: where to aim its groundstrokes, e.g. a drill's lit target),
  //        shapeSwing (plan, from, target, game: reshape an aimed swing's racket velocity),
  //        personLegs (bool: the stick a person has, 4 m/s, not the old 6.5 m/s sprint; and a ball it
  //        cannot run to at once is looked at again for 0.8 s, while Auto-move is carrying it: it reckons with
  //        the glide it feels, as NoviceHuman does, and has already reacted)}
  constructor(opts = {}) {
    this.rng = opts.rng || makeRng(opts.seed ?? 11);
    this.opts = { standHeight: 1.72, aimScatter: 0, dropFirstToss: false, cheatServe: false, ...opts };
    this.xr = {
      head: { position: new THREE.Vector3(0, this.opts.standHeight, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true },
      hands: { left: makeHand('left'), right: makeHand('right') },
    };
    this.hand = opts.hand === 'left' ? 'left' : 'right';
    this._mountKey = '';
    this._mountInv = new THREE.Matrix4();
    this.goal = null; // head target (world xz)
    this._goal = new THREE.Vector3();
    this.headY = this.opts.standHeight;
    this.swing = null;
    this.serve = null; // serve routine state
    this.drops = 0;
    this.shots = []; // bookkeeping for tests: one entry per planned swing
    this.letGo = 0;
    this._pending = null; // shot whose result we are waiting for
    this._wantPlan = false;
    this._wantServePlan = false;
    this._readyO = new THREE.Vector3();
    this._readyQ = new THREE.Quaternion();
    this._racketO = new THREE.Vector3();
    this._racketQ = new THREE.Quaternion();
    this._st = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() };
  }

  get offHand() {
    return this.hand === 'right' ? 'left' : 'right';
  }
  get side() {
    return this.hand === 'right' ? 1 : -1; // racket-hand side (+x for a right-hander facing -z)
  }

  // Read the game's events (call after every game.step, before they are
  // cleared; `from` skips events already seen this frame).
  observe(events, from = 0) {
    for (let i = from; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'hit') {
        if (e.by === FAR && !e.dead) {
          this._wantPlan = true;
          if (this.opts.personLegs) {
            this._seenAt = this._now;
            this._lookUntil = this._now + 0.8;
          }
        }
        if (e.by === NEAR && e.human && !e.dead) {
          const shot = this.swing && !this.swing.hit ? this.swing.shot : null;
          if (this.swing) this.swing.hit = true;
          if (this.serve) this.serve.done = true;
          if (shot) {
            shot.hit = true;
            shot.speed = e.speed;
            shot.topspin = e.topspin;
            shot.quality = e.quality;
            shot.serve = e.serve;
            this._pending = shot;
          } else this.shots.push({ kind: e.serve ? 'serve' : 'ground', unplanned: true, hit: true, speed: e.speed, topspin: e.topspin, quality: e.quality, result: null });
        }
      } else if (e.type === 'toss' && e.by === NEAR) {
        this._wantServePlan = !e.drop;
        if (e.drop) this.drops++;
      } else if (e.type === 'net' && this._pending && e.kind === 'mesh') {
        this._pending.net = true;
      } else if (e.type === 'bounce' && this._pending && e.live) {
        const p = this._pending;
        p.result = e.inCourt ? 'in' : p.net ? 'net' : 'out';
        p.landing = e.position.clone();
        p.margin = e.margin;
        this._pending = null;
      } else if (e.type === 'decision' && this._pending && !this._pending.result) {
        // decided before it bounced (e.g. into the net and dead, or the AI volleyed it)
        const d = e.decision;
        this._pending.result = d.reason === 'net' || d.call === 'NET' ? 'net' : d.winner === NEAR ? 'in' : 'out';
        this._pending.decidedEarly = true;
        this._pending = null;
      } else if (e.type === 'state' && e.state === 'pointOver') {
        if (this.swing && !this.swing.hit && this.swing.tc - this._now > 0.25) this.swing = null;
        this.serve = null;
      } else if (e.type === 'serveReady') {
        this.serve = null;
      }
    }
  }

  _syncMount(game) {
    const t = game.racket.trims;
    const key = `${game.hand}|${t.rollDeg}|${t.pitchDeg}|${t.offsetMm}`;
    if (key === this._mountKey) return;
    this._mountKey = key;
    this.hand = game.hand;
    this._mountInv.copy(mountMatrix(this.hand, t)).invert();
  }

  // One frame. Writes this.xr for the pose time game.time + dt.
  update(dt, game, shell) {
    this._now = game.time;
    const t1 = game.time + dt;
    this._syncMount(game);
    // (round 8) its legs: the stick before round 8, toward where its head looks (its runs are planned for them)
    if (this._legs !== shell && shell.useSprintLegs && !this.opts.personLegs) {
      this._legs = shell;
      shell.useSprintLegs();
    }
    const loco = shell.loco;
    const head = loco.headWorld(_h);
    head.y = shell.rig.position.y + this.headY; // its own head height (Locomotion's starts at a default)

    if (this._wantPlan) {
      this._wantPlan = false;
      if (game.state === 'live') {
        // (audit pass) a person being carried knows it: where the glide will have it in CARRY_LEAD s
        _look.copy(head);
        if (this.opts.personLegs && shell.autoMoving) _look.addScaledVector(loco.velocity, CARRY_LEAD);
        this._planReturn(game, _look);
      }
    }
    if (this._wantServePlan && game.state === 'toss' && game.server === NEAR) {
      this._wantServePlan = false;
      this._planServe(game, head);
    }
    if (game.state === 'ready' && game.server === NEAR && game.spawned && game.toss.armed && !this.serve && game.mode !== 'rally') {
      this.serve = { start: t1 + 0.6 + this.rng() * 0.6, released: false, drop: this.opts.dropFirstToss && this.drops === 0 };
    }

    // --- where to stand
    let goal = null;
    if (this.serve && !this.serve.done) {
      // stay on the spot while serving (or, as a test, try to walk in: the bounds must stop it)
      if (this.opts.cheatServe) goal = this._goal.set(head.x - 2, 0, 6.0);
    } else if (this.swing && !this.swing.hit) goal = this.goal;
    else if (game.state === 'live' && game.lastHitBy === NEAR) goal = this._goal.set(0, 0, COURT.halfLength + 1.0);
    this._drive(dt, shell, goal, head);

    // --- head height follows the planned contact
    // (never above its own height: a seated or short player's head stays where it is)
    const wantY = this.swing && !this.swing.serve ? THREE.MathUtils.clamp(this.swing.Pc.y + 0.68, Math.min(1.3, this.opts.standHeight), this.opts.standHeight) : this.opts.standHeight;
    this.headY += (wantY - this.headY) * Math.min(1, dt * 6);
    this.xr.head.position.set(0, this.headY, 0);

    // --- racket and off hand
    this._racketPose(t1, head);
    this._offHandPose(t1, head);

    // --- into the rig's space, as XRInput would report them (the rig is about
    // to move by its current velocity this frame)
    const rig = shell.rig;
    _p2.copy(rig.position).addScaledVector(loco.velocity, dt);
    _qy.setFromAxisAngle(UP, -rig.rotation.y);
    const rh = this.xr.hands[this.hand];
    _m.compose(this._racketO, this._racketQ, ONE).multiply(this._mountInv);
    _m.decompose(_p, _q, _s);
    rh.grip.position.copy(_p).sub(_p2).applyQuaternion(_qy);
    rh.grip.quaternion.copy(_qy).multiply(_q);
    rh.aim.position.copy(rh.grip.position);
    rh.aim.quaternion.copy(rh.grip.quaternion);
    const oh = this.xr.hands[this.offHand];
    oh.grip.position.copy(this._offO).sub(_p2).applyQuaternion(_qy);
    oh.grip.quaternion.copy(_qy).multiply(this._offQ);
    oh.aim.position.copy(oh.grip.position);
    oh.aim.quaternion.copy(oh.grip.quaternion);
    const idle = this.xr.hands[shell && shell.moveHand === 'right' ? 'left' : 'right'].stick; // (_drive has the other one)
    idle.x = idle.y = 0;
    rh.trigger = 0;
    return this.xr;
  }

  // Thumbstick toward the goal, braking in time to stop on it.
  _drive(dt, shell, goal, head) {
    const stick = this.xr.hands[shell.moveHand || 'left'].stick;
    stick.x = stick.y = 0;
    if (!goal) return;
    const dx = goal.x - head.x;
    const dz = goal.z - head.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.03) return;
    const L = shell.loco.settings;
    const vmax = L.maxSpeed * L.moveSpeed;
    const speed = Math.min(vmax * 0.95, Math.sqrt(2 * L.brake * 0.8 * dist), dist * 8);
    const m = Math.min(1, Math.pow(speed / vmax, 1 / L.stickCurve));
    const yaw = shell.loco.headYawWorld();
    forwardOfYaw(yaw, _f);
    rightOfYaw(yaw, _r);
    const ux = dx / dist;
    const uz = dz / dist;
    stick.x = (ux * _r.x + uz * _r.z) * m;
    stick.y = -(ux * _f.x + uz * _f.z) * m;
  }

  // ------------------------------------------------------------ planning --

  _planReturn(game, head) {
    const st = game.ball.state;
    const surface = SURFACES[game.surfaceId];
    const pred = predict(st, surface, { maxTime: 4, maxBounces: 2, sample: 1 / 240 });
    const bounces = pred.events.filter((e) => e.type === 'bounce');
    const b1 = bounces[0];
    if (!b1 || b1.position.z <= 0) return;
    const ref = game.referee;
    const serveBall = ref && ref.phase === 'serveFlight';
    const good = serveBall ? isIn(b1.position, { service: { server: ref.server, serveSide: ref.serveSide } }) : isIn(b1.position, { side: NEAR });
    if (!good) {
      this.letGo++;
      return; // watch it go out
    }
    // before the second bounce, and before the ball reaches a wall (it's dead then)
    const wall = pred.events.find((e) => e.type === 'wall');
    let tEnd = bounces[1] ? bounces[1].t - 0.02 : pred.duration;
    if (wall) tEnd = Math.min(tEnd, wall.t - 0.05);
    const bounds = game._boundsNormal;
    let best = null;
    const react = this.opts.personLegs ? Math.max(0, ROBOT.reaction - (this._now - this._seenAt)) : ROBOT.reaction;
    for (let t = b1.t + 0.03; t < tEnd; t += 1 / 120) {
      sampleAt(pred, t, _p, _v);
      if (_p.y < ROBOT.minY || _p.y > ROBOT.maxY || _p.z < 1.5) continue;
      for (const fh of [true, false]) {
        const s = fh ? this.side : -this.side;
        const hx = _p.x - s * ARM;
        const hz = _p.z + 0.2;
        const cx = THREE.MathUtils.clamp(hx, bounds.minX, bounds.maxX);
        const cz = THREE.MathUtils.clamp(hz, bounds.minZ, bounds.maxZ);
        if (Math.hypot(cx - hx, cz - hz) > 0.2) continue;
        const dist = Math.hypot(hx - head.x, hz - head.z);
        const need = react + dist / (this.opts.personLegs ? ROBOT.personSpeed : ROBOT.runSpeed) + 0.25 + ROBOT.takeback * 0.3;
        const margin = t - need;
        if (margin < 0) continue;
        // it prefers forehands; opts.backhands (the warm-up test) the other side
        const score = -Math.abs(_p.y - ROBOT.idealY) * 2 + Math.min(margin, 0.5) * 2 + (_v.y < 0 ? 0.3 : 0) + (fh === !this.opts.backhands ? 0.4 : 0);
        if (!best || score > best.score) best = { score, t, fh, margin, y: _p.y };
      }
    }
    if (!best) {
      if (this.opts.personLegs && game.time < this._lookUntil) {
        this._wantPlan = true;
        return;
      }
      this.shots.push({ kind: 'ground', comfortable: false, reachable: false, hit: false, result: null });
      return;
    }
    const contact = stateAfter(st, surface, best.t, this._st);
    const tc = game.time + best.t;
    const comfortable = best.margin >= 0.3 && Math.abs(best.y - ROBOT.idealY) <= 0.3;
    const s = best.fh ? this.side : -this.side;
    const target = new THREE.Vector3((this.rng() - 0.5) * 5.0, 0, -(7.4 + this.rng() * 2.0));
    if (this.opts.aimScatter) target.x += (this.rng() - 0.5) * this.opts.aimScatter;
    // opts.aimAt(game): a point to aim at instead (a drill's lit target, round 6; null: its own choice)
    const aim = this.opts.aimAt ? this.opts.aimAt(game) : null;
    if (aim) target.set(aim.x, 0, aim.z);
    const clearance = 0.55 + this.rng() * 0.4;
    const plan = this._solve(game, contact, target, clearance, {
      topspinRpm: 1400,
      sigma: best.fh ? -this.side : this.side,
      kt: 0.6, // low-to-high: the racket path climbs ~30 deg across the face
      radial: new THREE.Vector3(s, 0, 0),
      uRef: UP,
    });
    const shot = { kind: 'ground', comfortable, reachable: true, forehand: best.fh, target, clearance, contactY: best.y, margin: best.margin, hit: false, result: null };
    this.shots.push(shot);
    if (!plan) {
      shot.unsolved = true;
      return;
    }
    shot.plannedSpeed = plan.Vdes.length();
    // opts.shapeSwing(plan, from, target, game): reshape the planned racket velocity (plan.Vr) before the
    // swing is built (a drill on Easy: the swing's path at the target, its speed for the depth; test/helpers/drillAim.js)
    if (aim && this.opts.shapeSwing) this.opts.shapeSwing(plan, contact.position, target, game);
    this.swing = this._makeSwing(plan, tc, false, shot);
    // stand so the pivot is in the body
    this.goal = this._goal.set(this.swing.C.x, 0, this.swing.C.z + 0.15);
  }

  _planServe(game, head) {
    if (game._hang && game._hang.phase !== 'off' && game.tossTimeTo) return this._planHangServe(game);
    const st = game.ball.state;
    const surface = SURFACES[game.surfaceId];
    const pred = predict(st, surface, { maxTime: 2.5, maxBounces: 1, sample: 1 / 240 });
    // first time the toss comes down through the contact height
    let tHit = -1;
    for (let i = 1; i < pred.count; i++) {
      const S = pred.samples;
      const y0 = S[(i - 1) * 7 + 2];
      const y1 = S[i * 7 + 2];
      const vy = S[i * 7 + 5];
      if (vy < 0 && y0 >= ROBOT.serveContactY && y1 < ROBOT.serveContactY) {
        const a = (y0 - ROBOT.serveContactY) / (y0 - y1);
        tHit = S[(i - 1) * 7] + a * (S[i * 7] - S[(i - 1) * 7]);
        break;
      }
    }
    if (tHit < 0) {
      // a low toss: take it 4 cm under the apex
      let apexT = 0;
      let apexY = -1;
      for (let i = 0; i < pred.count; i++) if (pred.samples[i * 7 + 2] > apexY) (apexY = pred.samples[i * 7 + 2]), (apexT = pred.samples[i * 7]);
      tHit = apexT + 0.09;
    }
    if (tHit < ROBOT.takeback * 0.5) return;
    const contact = stateAfter(st, surface, tHit, this._st);
    const first = game.serveNumber === 1;
    const deuce = game.serveSide === 'deuce';
    // diagonally opposite box: x < 0 for a deuce serve from the near half
    const xs = deuce ? -1 : 1;
    const target = new THREE.Vector3(xs * (0.7 + this.rng() * 2.6), 0, -(4.5 + this.rng() * 1.3));
    const clearance = first ? 0.25 + this.rng() * 0.2 : 0.55 + this.rng() * 0.25;
    const plan = this._solve(game, contact, target, clearance, {
      maxSpeed: 60,
      topspinRpm: first ? 300 : 1800,
      sigma: -this.side,
      kt: first ? 0.08 : 0.3,
      radial: UP,
      uRef: new THREE.Vector3(this.side, 0, 0),
    });
    const shot = { kind: 'serve', first, comfortable: true, reachable: true, target, clearance, hit: false, result: null };
    this.shots.push(shot);
    if (!plan) {
      shot.unsolved = true;
      return;
    }
    shot.plannedSpeed = plan.Vdes.length();
    this.swing = this._makeSwing(plan, game.time + tHit, true, shot);
  }

  // Easy's hanging toss (game.js _advanceBall): it floats down slowly, so
  // the robot takes it where it always would, on the game's own flight of it.
  _planHangServe(game) {
    let tHit = game.tossTimeTo(ROBOT.serveContactY);
    if (tHit < 0) tHit = game.tossTimeTo(game._hang.contactY);
    if (tHit < ROBOT.takeback * 0.5) tHit = Math.max(tHit, ROBOT.takeback + 0.2);
    const contact = this._st;
    if (!game.tossAfter(tHit, contact)) return;
    const first = game.serveNumber === 1;
    const xs = game.serveSide === 'deuce' ? -1 : 1;
    const target = new THREE.Vector3(xs * (0.7 + this.rng() * 2.6), 0, -(4.5 + this.rng() * 1.3));
    const plan = this._solve(game, contact, target, first ? 0.3 : 0.6, { maxSpeed: 60, topspinRpm: first ? 300 : 1800, sigma: -this.side, kt: first ? 0.08 : 0.3, radial: UP, uRef: new THREE.Vector3(this.side, 0, 0) });
    const shot = { kind: 'serve', first, comfortable: true, reachable: true, target, hit: false, result: null };
    this.shots.push(shot);
    if (!plan) {
      shot.unsolved = true;
      return;
    }
    shot.plannedSpeed = plan.Vdes.length();
    this.swing = this._makeSwing(plan, game.time + tHit, true, shot);
  }

  // Shot solver <-> impact solver fixed point: the impact decides the spin,
  // the flight with that spin decides the velocity the impact must produce.
  _solve(game, contact, target, clearance, o) {
    const surface = SURFACES[game.surfaceId];
    let top = radPerSec(o.topspinRpm);
    let side = 0;
    let gyro = 0;
    let plan = null;
    const comps = {};
    for (let it = 0; it < 4; it++) {
      // a person loops the ball higher rather than hit a 150 km/h drive from deep
      let sol = null;
      for (const extra of [0, 0.5, 1.0, 1.6]) {
        sol = solveShotByClearance({ from: contact.position, target, clearance: clearance + extra, topspin: top, sidespin: side, gyro, surface });
        if (sol && sol.speed <= (o.maxSpeed ?? 40)) break;
      }
      if (!sol) return plan;
      const imp = solveRacketForShot({
        Pc: contact.position,
        Vin: contact.velocity,
        Win: contact.spin,
        Vdes: sol.velocity,
        sigma: o.sigma,
        kt: o.kt,
        radial: o.radial,
        uRef: o.uRef,
        swingScale: game.swingScale,
      });
      plan = { ...imp, Vdes: sol.velocity, Pc: contact.position.clone(), sol };
      spinComponents(imp.res.velocity, imp.res.spin, comps);
      const dTop = Math.abs(comps.topspin - top) + Math.abs(comps.sidespin - side) + Math.abs(comps.gyro - gyro);
      top = comps.topspin;
      side = comps.sidespin;
      gyro = comps.gyro;
      if (dTop < 3 && imp.r.length() < 0.05) break;
    }
    return plan;
  }

  // The swing: rotation about axis A through pivot C with the contact pose at
  // tc. Angular speed w at contact = |Vr| / ARM.
  _makeSwing(plan, tc, serve, shot) {
    const Vr = plan.Vr;
    const Pk = plan.contact.pointWorld;
    const Y = plan.Y; // handle direction = radial from the pivot
    const C = Pk.clone().addScaledVector(Y, -ARM);
    const w = Vr.length() / ARM;
    const axis = new THREE.Vector3().crossVectors(Y, Vr).normalize();
    const Tp = ROBOT.plateau;
    const back = serve ? 2.4 : ROBOT.backswingAngle;
    const Tr = THREE.MathUtils.clamp(2 * (back / Math.max(w, 1) - Tp), 0.06, 0.4);
    const Tf = ROBOT.follow;
    return {
      tc,
      serve,
      shot,
      Pc: plan.Pc.clone(),
      C,
      axis,
      w,
      Tp,
      Tr,
      Tf,
      Oc: plan.contact.origin.clone(),
      qc: plan.contact.racketQuaternion.clone(),
      thetaBack: -w * (Tp + 0.5 * Tr),
      thetaEnd: w * (Tp + 0.5 * Tf),
      hit: false,
    };
  }

  // Swing angle at tau = t - tc (0 at contact).
  _theta(sw, tau) {
    const { w, Tp, Tr, Tf } = sw;
    if (tau >= -Tp && tau <= Tp) return w * tau;
    if (tau < -Tp) {
      const u = tau + Tp + Tr;
      if (u <= 0) return sw.thetaBack;
      return -w * Tp - w * (0.5 * (Tr - u) + 0.5 * (Tr / Math.PI) * Math.sin((Math.PI * u) / Tr));
    }
    const v = tau - Tp;
    if (v >= Tf) return sw.thetaEnd;
    return w * Tp + w * (0.5 * v + 0.5 * (Tf / Math.PI) * Math.sin((Math.PI * v) / Tf));
  }

  _arcPose(sw, theta, outO, outQ) {
    _qa.setFromAxisAngle(sw.axis, theta);
    outQ.multiplyQuaternions(_qa, sw.qc);
    outO.copy(sw.Oc).sub(sw.C).applyQuaternion(_qa).add(sw.C);
  }

  // Racket waiting in front of the body (world).
  _ready(head) {
    const s = this.side;
    _y.set(-0.25 * s, 0.6, -1).normalize(); // handle -> tip: forward and up, a little across
    _z.set(1, 0, 0).addScaledVector(_y, -_y.x).normalize();
    _x.crossVectors(_y, _z);
    this._readyQ.setFromRotationMatrix(_m2.makeBasis(_x, _y, _z));
    this._readyO.set(head.x + 0.22 * s, head.y - 0.98, head.z - 0.2);
  }

  _racketPose(t1, head) {
    this._ready(head);
    const sw = this.swing;
    const O = this._racketO;
    const Q = this._racketQ;
    if (!sw) {
      O.copy(this._readyO);
      Q.copy(this._readyQ);
      return;
    }
    const tau = t1 - sw.tc;
    const tStart = -sw.Tp - sw.Tr;
    const tEnd = sw.Tp + sw.Tf;
    if (tau < tStart) {
      // take back: blend from ready to the top of the backswing
      const k = smooth(1 - (tStart - tau) / ROBOT.takeback);
      this._arcPose(sw, sw.thetaBack, _p, _q);
      O.copy(this._readyO).lerp(_p, k);
      Q.copy(this._readyQ).slerp(_q, k);
      return;
    }
    if (tau <= tEnd + 0.12) {
      this._arcPose(sw, this._theta(sw, tau), O, Q);
      return;
    }
    const k = smooth((tau - tEnd - 0.12) / ROBOT.returnTime);
    this._arcPose(sw, sw.thetaEnd, _p, _q);
    O.copy(_p).lerp(this._readyO, k);
    Q.copy(_q).slerp(this._readyQ, k);
    if (k >= 1) {
      if (!sw.hit && sw.shot) sw.shot.missed = true;
      this.swing = null;
    }
  }

  // Off hand: holds the ball at chest height, then the toss.
  _offHandPose(t1, head) {
    if (!this._offO) {
      this._offO = new THREE.Vector3();
      this._offQ = new THREE.Quaternion();
    }
    const o = -this.side; // off-hand side
    // palm up, fingers forward
    if (this.offHand === 'left') _m2.makeBasis(_x.set(0, 1, 0), _y.set(-1, 0, 0), _z.set(0, 0, 1));
    else _m2.makeBasis(_x.set(0, -1, 0), _y.set(1, 0, 0), _z.set(0, 0, 1));
    this._offQ.setFromRotationMatrix(_m2);
    const rest = _p.set(head.x + 0.24 * o, head.y - 0.62, head.z - 0.32);
    const oh = this.xr.hands[this.offHand];
    const sv = this.serve;
    oh.trigger = 0;
    if (!sv) {
      this._offO.copy(rest);
      return;
    }
    const tau = t1 - sv.start;
    if (tau < 0) {
      this._offO.copy(rest);
      oh.trigger = tau > -0.4 ? 1 : 0;
      return;
    }
    if (sv.drop) {
      // let go of a ball that isn't moving: a dropped toss
      this._offO.copy(rest);
      oh.trigger = 0;
      return;
    }
    // lift: accelerate 0.12 s, steady 0.09 s, release, brake 0.12 s
    const vRel = 5.0;
    const Ta = 0.12;
    const Tc = 0.09;
    const Tb = 0.12;
    const dir = _v.set(0.04 * this.side, 1, -0.1).normalize();
    let d;
    if (tau < Ta) d = (0.5 * vRel * tau * tau) / Ta;
    else if (tau < Ta + Tc) d = 0.5 * vRel * Ta + vRel * (tau - Ta);
    else if (tau < Ta + Tc + Tb) {
      const u = tau - Ta - Tc;
      d = 0.5 * vRel * Ta + vRel * Tc + vRel * u - (0.5 * vRel * u * u) / Tb;
    } else {
      const dTop = 0.5 * vRel * Ta + vRel * Tc + 0.5 * vRel * Tb;
      const back = smooth((tau - Ta - Tc - Tb - 0.3) / 0.5);
      d = dTop * (1 - back);
    }
    this._offO.copy(rest).addScaledVector(dir, d);
    oh.trigger = tau < Ta + Tc ? 1 : 0;
  }

  // Stats for tests: fraction of comfortable groundstrokes and serves in.
  // A comfortable shot counts once its outcome is known: hit and landed
  // somewhere, or swung at and missed.
  summary() {
    const ground = this.shots.filter((s) => s.kind === 'ground' && s.comfortable && ((s.hit && s.result) || s.missed));
    const groundIn = ground.filter((s) => s.result === 'in').length;
    const serves = this.shots.filter((s) => s.kind === 'serve' && ((s.hit && s.result) || s.missed));
    const servesIn = serves.filter((s) => s.result === 'in').length;
    const hits = this.shots.filter((s) => s.hit);
    return {
      planned: this.shots.length,
      hits: hits.length,
      comfortable: ground.length,
      comfortableIn: groundIn,
      groundInRate: ground.length ? groundIn / ground.length : 0,
      serves: serves.length,
      servesIn,
      serveInRate: serves.length ? servesIn / serves.length : 0,
      missedSwings: this.shots.filter((s) => s.missed).length,
      letGo: this.letGo,
      drops: this.drops,
      speedsKmh: hits.map((s) => kmh(s.speed || 0)),
    };
  }
}
