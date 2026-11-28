// The desktop exhibition's TV director: a high camera behind the near
// baseline that follows the play with a slow, critically damped drift (no
// jitter), and between points an occasional cut to another angle: low beside
// the net, the umpire's chair, a close-up of the server. A close line call
// cuts to a top-down replay view of the mark. Cuts are instant, as on TV;
// everything inside a shot is eased. Also does the first-person view for the
// robot (?fp=1): the camera at its head, turning smoothly toward the ball.
import * as THREE from 'three';
import { NEAR, FAR, COURT } from '../core/constants.js';

const _p = new THREE.Vector3();
const _t = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _g = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// critically damped spring step for a vector toward a goal
function spring(pos, vel, goal, omega, dt) {
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  _p.subVectors(pos, goal);
  _t.copy(vel).addScaledVector(_p, omega).multiplyScalar(dt);
  vel.addScaledVector(_t, -omega).multiplyScalar(exp);
  pos.copy(goal).add(_p.add(_t).multiplyScalar(exp));
}

export class BroadcastCamera {
  constructor(camera, { rng = Math.random } = {}) {
    this.camera = camera;
    this.rng = rng;
    this.shot = 'main';
    this.shotTime = 0;
    this.pos = new THREE.Vector3(0, 8.7, 23.3);
    this.vel = new THREE.Vector3();
    this.look = new THREE.Vector3(0, 0.6, -2);
    this.lookVel = new THREE.Vector3();
    this.fov = 34;
    this._goalPos = new THREE.Vector3();
    this._goalLook = new THREE.Vector3();
    this._lastState = '';
    this._closeSeen = null;
    this._snap = true;
    this.enabled = true;
  }

  cut(shot) {
    if (shot === this.shot) return;
    this.shot = shot;
    this.shotTime = 0;
    this._snap = true;
  }

  // game: TennisGame; presenter: for the last close call; aspect: viewport w/h
  update(dt, game, presenter, aspect = 16 / 9) {
    this.shotTime += dt;
    const st = game.state;
    const ball = game.ball.state.position;
    const ballOn = game.ballVisible;

    // director: decide the shot
    const close = presenter?.lastClose;
    if (close && close !== this._closeSeen) {
      this._closeSeen = close;
      this._closeAt = close.position;
      this.cut('hawk');
    } else if (this.shot === 'hawk' && this.shotTime > 2.6) this.cut('main');
    if (st !== this._lastState) {
      if (st === 'pointOver' && this.shot === 'main' && game.mode === 'match' && game._next === 'point' && this.rng() < 0.55) {
        this._pending = ['side', 'chair', 'server'][Math.floor(this.rng() * 3)];
        this._pendingAt = 1.1;
      }
      if (st === 'live' || st === 'toss') this._pending = null;
      this._lastState = st;
    }
    if (this._pending && st === 'pointOver' && game.stateTime >= this._pendingAt && this.shot === 'main') {
      this.cut(this._pending);
      this._pending = null;
    }
    if ((this.shot === 'side' || this.shot === 'chair') && (st === 'ready' || st === 'toss' || st === 'live') && this.shotTime > 1.5) this.cut('main');
    if (this.shot === 'server' && (st === 'live' || (st === 'ready' && game.stateTime > 2.2 && this.shotTime > 2.5))) this.cut('main');

    // framing for the shot
    const gp = this._goalPos;
    const gl = this._goalLook;
    let omega = 2.2;
    let fov = 34;
    const bx = ballOn ? THREE.MathUtils.clamp(ball.x, -6, 6) : 0;
    const bz = ballOn ? THREE.MathUtils.clamp(ball.z, -14, 14) : 0;
    switch (this.shot) {
      case 'side': {
        // low beside the net post opposite the chair, looking along the court
        gp.set(10.6, 1.7, 3.2 + 0.3 * Math.sin(this.shotTime * 0.3));
        gl.set(0, 1.0, game.lastHitBy === FAR ? -9 : 9);
        fov = 40;
        omega = 1.2;
        break;
      }
      case 'chair': {
        gp.set(-7.1, 3.6, 0.4);
        gl.set(2, 0.8, 7 * Math.sin(this.shotTime * 0.12));
        fov = 52;
        omega = 1.0;
        break;
      }
      case 'server': {
        const p = (game.server === NEAR && game.nearAI ? game.nearAI.pose : game.far.pose).position;
        const s = Math.sign(p.z) || 1;
        gp.set(p.x * 0.6 + 2.6 * Math.sign(p.x || 1), 1.75, p.z - s * 5.5);
        gl.set(p.x, 1.25, p.z);
        fov = 30;
        omega = 1.5;
        break;
      }
      case 'hawk': {
        const c = this._closeAt;
        gp.set(c.x + 0.9 * Math.sign(c.x || 1), 2.4 - 0.25 * Math.min(1, this.shotTime), c.z + 1.6 * Math.sign(c.z || 1));
        gl.set(c.x, 0, c.z);
        fov = 32;
        omega = 2.5;
        break;
      }
      default: {
        // high behind the near baseline, drifting a little with the play and
        // easing back when the near player is pushed deep
        const nearZ = game.nearIsHuman ? game.headWorld.z : game.nearAI.pose.position.z;
        const deep = THREE.MathUtils.clamp(nearZ - 12.9, 0, 4);
        // (in front of the near stand's canopy, which starts at z = 23.9)
        gp.set(bx * 0.16, 8.7, 23.3);
        gl.set(bx * 0.4, 0, 2.2 + deep * 0.45 + THREE.MathUtils.clamp(bz, -12, 12) * 0.04);
        fov = aspect < 1.2 ? 58 : 43;
        omega = 1.6;
      }
    }
    if (this._snap) {
      this.pos.copy(gp);
      this.look.copy(gl);
      this.vel.set(0, 0, 0);
      this.lookVel.set(0, 0, 0);
      this.fov = fov;
      this._snap = false;
    } else {
      spring(this.pos, this.vel, gp, omega, dt);
      spring(this.look, this.lookVel, gl, omega * 1.3, dt);
      this.fov += (fov - this.fov) * Math.min(1, dt * 2);
    }
    this.apply();
  }

  apply() {
    const cam = this.camera;
    cam.position.copy(this.pos);
    _m.lookAt(this.pos, this.look, UP);
    cam.quaternion.setFromRotationMatrix(_m);
    if (Math.abs(cam.fov - this.fov) > 1e-3) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}

// First-person view of the robot: the camera at its head, turning toward the
// ball with a human-ish lag (and back to the net when there's nothing to watch).
export class HeadCamera {
  constructor(camera) {
    this.camera = camera;
    this.look = new THREE.Vector3(0, 1, -10);
    this.lookVel = new THREE.Vector3();
    this.fov = 80;
  }

  update(dt, head, game) {
    const ball = game.ball.state.position;
    if (game.ballVisible && ball.z < head.z + 1) _g.copy(ball);
    else _g.set(head.x * 0.5, 1.1, -6);
    // keep the view within a comfortable pitch, like a player tracking the ball
    // (a serve toss is watched from about 50 degrees up, not straight up)
    let dx = _g.x - head.x;
    let dz = _g.z - head.z;
    let hd = Math.hypot(dx, dz);
    if (hd < 1e-3) (dx = 0), (dz = -1), (hd = 1);
    if (hd < 1.2) {
      _g.x = head.x + (dx / hd) * 1.2;
      _g.z = head.z + (dz / hd) * 1.2;
      hd = 1.2;
    }
    _g.y = THREE.MathUtils.clamp(_g.y, 0.2, head.y + hd * 1.2);
    spring(this.look, this.lookVel, _g, 5, dt);
    const cam = this.camera;
    cam.position.copy(head);
    _m.lookAt(head, this.look, UP);
    _q.setFromRotationMatrix(_m);
    cam.quaternion.copy(_q);
    if (cam.fov !== this.fov) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}

export { COURT };
