// Temporary opponent brain with the AIPlayer interface (see the build
// contract), used until src/ai/aiPlayer.js lands. It predicts the incoming
// ball with the real simulator, runs to a forehand or backhand contact point
// after the bounce, and plays every shot through solveShotByClearance, so the
// flight is physically real. Deliberately plain: no tactics, no errors model
// beyond some scatter.
import * as THREE from 'three';
import { NEAR, FAR, zSign, COURT, SURFACES, radPerSec } from '../core/constants.js';
import { predict, sampleAt } from '../physics/ballSim.js';
import { solveShotByClearance, solveShot, solveToss } from '../physics/shotSolver.js';
import { STROKES, BODY, contactPointFor, serveReleasePoint, forwardOf, hittingSideOf } from '../character/strokeSpec.js';

const SKILL = {
  rookie: { speed: 4.2, scatter: 1.1, clearance: 1.1, pace: 0.75 },
  club: { speed: 5.0, scatter: 0.8, clearance: 0.85, pace: 0.9 },
  pro: { speed: 5.8, scatter: 0.55, clearance: 0.7, pace: 1.05 },
  legend: { speed: 6.3, scatter: 0.4, clearance: 0.6, pace: 1.15 },
};

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _c = new THREE.Vector3();

export class StandInAI {
  constructor({ side = FAR, skill = 'club', surface = SURFACES.hard, handed = 'right', rng = Math.random, cooperative = false } = {}) {
    this.side = side;
    this.handed = handed;
    this.rng = rng;
    this.cooperative = cooperative;
    this.setSkill(skill);
    this.setSurface(surface);
    const s = zSign(side);
    this.pose = {
      side,
      handed,
      position: new THREE.Vector3(0, 0, s * (COURT.halfLength + 0.8)),
      velocity: new THREE.Vector3(),
      yaw: side === FAR ? 0 : Math.PI,
      lookAt: new THREE.Vector3(0, 1, 0),
      action: 'ready',
      stroke: null,
      splitStep: null,
      ballInHand: false,
    };
    this.home = this.pose.position.clone();
    this.plan = null; // {tc, contact, feet, type}
    this.serve = null; // {start, released, contact, number}
    this.feed = null;
    this.time = 0;
    this._stroke = { type: 'forehand', contactPoint: new THREE.Vector3(), t: 0, swingDir: new THREE.Vector3(0, 0, -s), topspin: 0.5, power: 0.7 };
  }

  setSkill(skill) {
    this.skillName = SKILL[skill] ? skill : 'club';
    this.skill = SKILL[this.skillName];
  }
  setSurface(surface) {
    this.surface = typeof surface === 'string' ? SURFACES[surface] || SURFACES.hard : surface || SURFACES.hard;
  }
  setCooperative(on) {
    this.cooperative = !!on;
  }
  placeAt(position, yaw) {
    this.pose.position.copy(position).setY(0);
    this.home.copy(this.pose.position);
    if (Number.isFinite(yaw)) this.pose.yaw = yaw;
    this.pose.velocity.set(0, 0, 0);
  }

  beginPoint({ serving, serveSide, serveNumber = 1 }) {
    const s = zSign(this.side);
    // deuce = the server's right: x < 0 for FAR (facing +z), x > 0 for NEAR
    const right = this.side === FAR ? -1 : 1;
    const sideSign = serveSide === 'ad' ? -right : right;
    this.plan = null;
    this.feed = null;
    this.pose.stroke = null;
    if (serving) {
      this.home.set(sideSign * 0.7, 0, s * (COURT.halfLength + 0.25));
      this.serve = { start: -1, released: false, hitDone: false, number: serveNumber, contact: new THREE.Vector3() };
      this.pose.ballInHand = true;
      this.pose.action = 'serve';
    } else {
      // receive on the side the serve comes to (diagonally opposite the server)
      this.home.set(-sideSign * 3.0, 0, s * (COURT.halfLength + 0.6));
      this.serve = null;
      this.pose.ballInHand = false;
      this.pose.action = 'ready';
    }
    this.placeAt(this.home, this.side === FAR ? 0 : Math.PI);
  }

  beginFeed() {
    const s = zSign(this.side);
    this.home.set(0, 0, s * (COURT.halfLength + 0.4));
    this.feed = { at: this.time + 0.6 };
    this.plan = null;
    this.serve = null;
  }

  onBallHit({ by, state, serve }) {
    void serve;
    if (by === this.side) {
      this.plan = null;
      this.home.set(0, 0, zSign(this.side) * (COURT.halfLength + 0.6));
      return;
    }
    this.plan = this._planReturn(state);
  }

  onBounce() {}

  onPointOver({ winner }) {
    this.plan = null;
    this.serve = null;
    this.pose.stroke = null;
    this.pose.action = winner === this.side ? 'celebrate' : 'dejected';
  }

  _planReturn(state) {
    const pred = predict(state, this.surface, { maxTime: 4, maxBounces: 2, sample: 1 / 120 });
    const b = pred.events.find((e) => e.type === 'bounce');
    if (!b || Math.sign(b.position.z) !== zSign(this.side)) return null;
    const t1 = b.t;
    const b2 = pred.events.filter((e) => e.type === 'bounce')[1];
    const t2 = b2 ? b2.t : pred.duration;
    const yaw = this.side === FAR ? 0 : Math.PI;
    let best = null;
    for (let t = t1 + 0.05; t < t2 - 0.02; t += 1 / 60) {
      sampleAt(pred, t, _p, _v);
      if (_p.y < 0.55 || _p.y > 1.5) continue;
      if (Math.abs(_p.z) < 2) continue;
      for (const type of ['forehand', 'backhand']) {
        const c = BODY.contact[type];
        const f = forwardOf(yaw, _d);
        const sd = hittingSideOf(yaw, this.handed, _c);
        const feet = _p.clone().addScaledVector(f, -c.forward).addScaledVector(sd, -c.side).setY(0);
        const dist = feet.distanceTo(this.pose.position);
        const slack = (t - 0.25) * this.skill.speed - dist;
        if (slack < 0) continue;
        const score = slack * 0.3 - Math.abs(_p.y - c.idealY) * 2 + (_v.y < 0 ? 0.3 : 0);
        if (!best || score > best.score) best = { score, tc: this.time + t, contact: _p.clone(), feet, type };
      }
    }
    return best;
  }

  _target(serve) {
    const s = -zSign(this.side); // opponent's half
    const sc = this.skill.scatter * (this.cooperative ? 0.5 : 1);
    if (serve) {
      return null;
    }
    const x = (this.cooperative ? 0 : (this.rng() - 0.5) * 4.4) + (this.rng() - 0.5) * sc;
    const z = s * (this.cooperative ? 8.5 : 7.5 + this.rng() * 2.2) + (this.rng() - 0.5) * sc;
    return new THREE.Vector3(THREE.MathUtils.clamp(x, -3.4, 3.4), 0, z);
  }

  _shot(from, target, clearance, topspinRpm) {
    const sol =
      solveShotByClearance({ from, target, clearance, topspin: radPerSec(topspinRpm), surface: this.surface }) ||
      solveShotByClearance({ from, target, clearance: clearance + 0.6, topspin: radPerSec(topspinRpm * 0.5), surface: this.surface }) ||
      solveShot({ from, target, speed: 18, topspin: 0, loft: 'any', surface: this.surface });
    return sol;
  }

  update(dt, ctx) {
    this.time = ctx.time;
    const pose = this.pose;
    pose.splitStep = null;
    if (ctx.ball) pose.lookAt.copy(ctx.ball.position);
    else pose.lookAt.set(0, 1, 0);
    let action = null;

    // --- serving
    const sv = this.serve;
    if (sv && ctx.phase === 'serve' && !sv.hitDone) {
      const S = STROKES.serve;
      if (sv.start < 0 && ctx.canServe) sv.start = this.time + 0.4;
      if (sv.start > 0) {
        const t = this.time - (sv.start + S.windup + S.swing); // relative to contact
        if (t >= -(S.windup + S.swing)) {
          if (!pose.stroke) {
            contactPointFor('serve', pose.position, pose.yaw, this.handed, BODY.contact.serve.idealY, sv.contact);
            this._stroke.type = 'serve';
            this._stroke.contactPoint.copy(sv.contact);
            this._stroke.swingDir.set(0, -0.1, -zSign(this.side)).normalize();
            pose.stroke = this._stroke;
          }
          pose.stroke.t = t;
          if (!sv.released && t >= -S.release) {
            sv.released = true;
            pose.ballInHand = false;
            const from = serveReleasePoint(pose.position, pose.yaw, this.handed, new THREE.Vector3());
            const vel = solveToss({ from, to: sv.contact, time: -t });
            action = { type: 'toss', position: from, velocity: vel };
          } else if (sv.released && t >= 0 && ctx.ball) {
            sv.hitDone = true;
            const sideX = Math.sign(-pose.position.x) || 1; // diagonal box
            const target = new THREE.Vector3(sideX * (0.8 + this.rng() * 2.6), 0, -zSign(this.side) * (4.4 + this.rng() * 1.6));
            const first = sv.number === 1;
            const sol = this._shot(ctx.ball.position, target, first ? 0.3 + this.rng() * 0.25 : 0.7, first ? 600 : 2400);
            if (sol) action = { type: 'hit', position: ctx.ball.position.clone(), velocity: sol.velocity, spin: sol.spin, stroke: 'serve', serve: true, speed: sol.speed, quality: 'sweet' };
          }
        }
      }
    } else if (this.feed && ctx.phase !== 'rally' && this.time >= this.feed.at) {
      // rally practice feed: a comfortable ball to the middle
      const from = new THREE.Vector3(pose.position.x + 0.5, 1.0, pose.position.z - zSign(this.side) * 0.4);
      const target = new THREE.Vector3((this.rng() - 0.5) * 2, 0, -zSign(this.side) * 8.0);
      const sol = this._shot(from, target, 1.0, 1200);
      this.feed = null;
      if (sol) action = { type: 'hit', position: from, velocity: sol.velocity, spin: sol.spin, stroke: 'forehand', serve: false, speed: sol.speed, quality: 'sweet' };
    }

    // --- rally shot
    const pl = this.plan;
    if (pl && ctx.ball && ctx.ballLive) {
      const t = this.time - pl.tc;
      if (!pose.stroke || pose.stroke.type === 'serve') {
        this._stroke.type = pl.type;
        this._stroke.contactPoint.copy(pl.contact);
        this._stroke.swingDir.set(0, 0.1, -zSign(this.side)).normalize();
        pose.stroke = this._stroke;
      }
      pose.stroke.t = t;
      if (t >= 0) {
        const target = this._target(false);
        const sol = this._shot(ctx.ball.position, target, this.skill.clearance * (0.8 + 0.4 * this.rng()), 1500 * this.skill.pace);
        this.plan = null;
        if (sol) action = { type: 'hit', position: ctx.ball.position.clone(), velocity: sol.velocity, spin: sol.spin, stroke: pl.type, serve: false, speed: sol.speed, quality: 'sweet' };
      }
    } else if (pose.stroke && pose.stroke.type !== 'serve') {
      pose.stroke.t += dt;
      if (pose.stroke.t > STROKES[pose.stroke.type].follow) pose.stroke = null;
    } else if (pose.stroke && sv && sv.hitDone) {
      pose.stroke.t += dt;
      if (pose.stroke.t > STROKES.serve.follow) pose.stroke = null;
    }

    // --- movement
    const goal = pl ? pl.feet : this.home;
    _d.subVectors(goal, pose.position).setY(0);
    const dist = _d.length();
    const vmax = Math.min(this.skill.speed, dist * 4);
    if (dist > 1e-3) _d.multiplyScalar(vmax / dist);
    else _d.set(0, 0, 0);
    const k = Math.min(1, dt * 8);
    pose.velocity.lerp(_d, k);
    pose.position.addScaledVector(pose.velocity, dt);
    pose.position.y = 0;
    const speed = pose.velocity.length();
    if (!pose.stroke) pose.action = speed > 0.4 ? 'move' : ctx.phase === 'over' ? pose.action : 'ready';
    else pose.action = pose.stroke.type === 'serve' ? 'serve' : 'stroke';
    pose.yaw = this.side === FAR ? 0 : Math.PI;
    return action;
  }
}

export { NEAR };
