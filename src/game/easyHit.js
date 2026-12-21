// Easy's swing-to-hit contact (the Play style 'easy', ASSIST.easy.contact in
// src/game/assist.js; the design and the numbers in
// docs/dev/reports/easy-mode.md).
//
// A first-timer in a headset cannot tell where a weightless controller's
// racket head is, judges the ball's depth badly and swings 100-200 ms early
// or late. So on Easy the question is not "did the strings meet the ball" but
// "did you swing at it":
//
//   the zone   a capsule round the racket from the hand to just beyond the
//              head centre (radius handR at the hand, headR at the head),
//              plus one round the arm from the racket shoulder to the hand
//              (armR): a ball inside it is within reach of the racket arm,
//              on either side, from the shin (minY) to above the head
//              (overHead);
//   a swing    the racket head moving at minSwing m/s or more and not
//              mostly away from the net (a backswing is not a swing);
//   the hit    happens at the moment of closest approach: the zone is swept
//              over the frame in sub-steps (the racket's screw motion, the
//              ball's own flight), so nothing tunnels at 36 fps either; when
//              the minimum falls at the end of the frame the hit waits one
//              frame (it is still closing);
//   window     a swing that misses in its own frame is tested against where
//              the ball was (up to `window` s ago: a late swing, the ball may
//              have passed your body by up to `late` m) and where it will be
//              (an early swing; it then waits for the ball's closest approach
//              to the racket, so the ball is never taken further from the
//              strings than it has to be);
//   the ball   is always taken from where it really is at that instant (the
//              game launches it from there); `snap` (m) is the furthest the
//              strings may be from it, and the presenter eases the drawn ball
//              from the strings onto its true path, so a hit reads as a hit.
//
// The contact is always a sweet-spot strings hit on the face leading the
// swing (the palm side for a forehand, the back for a backhand): no frame, no
// shank. Without a swing nothing happens here; the game's ordinary sweep
// (with a bigger ball) then bunts back a ball that meets the racket.
//
// The ball's past comes from a ring buffer the game fills after each step
// (record), its future from game.ballFutureAt (the landing prediction, the
// hanging toss, else its present acceleration). Nothing here allocates
// except the contact object on the frame of a hit.
import * as THREE from 'three';
import { BALL } from '../core/constants.js';
import { makeScrew, computeScrew, screwPoseAt } from '../racket/racketPhysics.js';
import { RACKET, HEAD_CENTER_Y, SWEET_SPOT_Y } from '../racket/racketSpec.js';

const KMAX = 24; // sub-steps of a frame at most
const HN = 48; // ball history entries (0.2 s at 240 Hz)
const BED_H = RACKET.stringBed.halfThickness;
const ONE = new THREE.Vector3(1, 1, 1);

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _y = new THREE.Vector3();
const _hc = new THREE.Vector3();
const _hv = new THREE.Vector3();
const _bp = new THREE.Vector3();
const _r = new THREE.Vector3();

export class EasyHit {
  constructor() {
    this._S = makeScrew();
    this._A = new Float64Array((KMAX + 1) * 3); // the hand at each sub-step
    this._B = new Float64Array((KMAX + 1) * 3); // the zone's head end
    this._H = new Float64Array((KMAX + 1) * 3); // the head centre
    this._g = new Float64Array(KMAX + 1); // the zone gap at each sub-step (s = 0)
    this._hist = new Float64Array(HN * 4); // t, x, y, z
    this._hn = 0;
    this._hi = 0;
    // doubles that cross calls go through here (no boxing): 0 frame start
    // (game time), 1 dt, 2..4 shoulder, 5..7 head, 8 away sign, 9 handY,
    // 10 K, 11 hit gap, 12 hit tau, 13 ball point valid, 14 overhead limit
    this._f = new Float64Array(16);
    this.pending = false; // the last frame ended inside the zone, still closing
    this._pendV = new THREE.Vector3(); // ... with this head velocity
    this.earlyUntil = -1; // an early swing waits for the ball's closest approach until this game time
    this._earlyV = new THREE.Vector3();
    this._earlyShift = 0;
    this._lastD = Infinity; // the ball's distance from the head at the end of the last frame (the early wait)
    this.headSpeed = 0; // this frame's head speed (m/s)
    this.swinging = false;
    this._zoneEnd = HEAD_CENTER_Y + 0.12; // the zone's head end on the racket (setZone)
    this._hotUntil = -1; // the last swing still counts until this game time (its follow-through)
    this._hotV = new THREE.Vector3(); // ... with its fastest head velocity
    this.counts = { zone: 0, late: 0, early: 0, pending: 0 }; // contacts by how they were made (tests, stats)
    this.lastGap = Infinity; // the zone's smallest gap this frame with the ball as it is (tests, tuning)
  }

  // A new ball (any launch): forget its past and any swing waiting for it.
  resetBall() {
    this._hotUntil = -1;
    this._hn = 0;
    this._hi = 0;
    this.pending = false;
    this.earlyUntil = -1;
    this._lastD = Infinity;
  }

  // The ball's position at the end of a game step (game time t).
  record(t, p) {
    const h = this._hist;
    const i = this._hi * 4;
    h[i] = t;
    h[i + 1] = p.x;
    h[i + 2] = p.y;
    h[i + 3] = p.z;
    this._hi = (this._hi + 1) % HN;
    if (this._hn < HN) this._hn++;
  }

  // The ball at time tr after the frame's start into _bp; _f[13] = 1 if known.
  _ballAt(game, ball, acc, tr) {
    const f = this._f;
    f[13] = 0;
    const dt = f[1];
    if (tr >= 0 && tr <= dt + 1e-9) {
      const p = ball.position;
      const v = ball.velocity;
      const h = 0.5 * tr * tr;
      _bp.set(p.x + v.x * tr + acc.x * h, p.y + v.y * tr + acc.y * h, p.z + v.z * tr + acc.z * h);
      f[13] = 1;
      return;
    }
    const T = f[0] + tr;
    if (tr > dt) {
      if (game.ballFutureAt(T, _bp)) f[13] = 1;
      return;
    }
    // the past: between two recorded positions
    const h = this._hist;
    const n = this._hn;
    for (let k = 0; k < n - 1; k++) {
      const i1 = ((this._hi - 1 - k + HN) % HN) * 4;
      const i0 = ((this._hi - 2 - k + HN) % HN) * 4;
      const t1 = h[i1];
      const t0 = h[i0];
      if (T <= t1 && T >= t0) {
        const u = t1 > t0 ? (T - t0) / (t1 - t0) : 1;
        _bp.set(h[i0 + 1] + (h[i1 + 1] - h[i0 + 1]) * u, h[i0 + 2] + (h[i1 + 2] - h[i0 + 2]) * u, h[i0 + 3] + (h[i1 + 3] - h[i0 + 3]) * u);
        f[13] = 1;
        return;
      }
      if (T > t1) return; // (not recorded: between the last record and the frame start)
    }
  }

  // The zone's gap at sub-step k for the ball point _bp (<= 0: inside).
  _gap(k, C) {
    const A = this._A;
    const B = this._B;
    const f = this._f;
    const i = k * 3;
    // heights count for less (C.vertical): a swing at the right place but
    // the wrong height still meets the ball (from the shin to above the head)
    const ky = C.vertical;
    const ax = A[i];
    const ay = A[i + 1] * ky;
    const az = A[i + 2];
    const px = _bp.x;
    const py = _bp.y * ky;
    const pz = _bp.z;
    // hand -> head end, the radius growing from handR to headR
    let dx = B[i] - ax;
    let dy = B[i + 1] * ky - ay;
    let dz = B[i + 2] - az;
    let l2 = dx * dx + dy * dy + dz * dz;
    let u = l2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / l2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    let ex = px - (ax + u * dx);
    let ey = py - (ay + u * dy);
    let ez = pz - (az + u * dz);
    const g1 = Math.sqrt(ex * ex + ey * ey + ez * ez) - (C.handR + (C.headR - C.handR) * u);
    // shoulder -> hand
    const sx = f[2];
    const sy = f[3] * ky;
    const sz = f[4];
    dx = ax - sx;
    dy = ay - sy;
    dz = az - sz;
    l2 = dx * dx + dy * dy + dz * dz;
    u = l2 > 1e-12 ? ((px - sx) * dx + (py - sy) * dy + (pz - sz) * dz) / l2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    ex = px - (sx + u * dx);
    ey = py - (sy + u * dy);
    ez = pz - (sz + u * dz);
    const g2 = Math.sqrt(ex * ex + ey * ey + ez * ez) - C.armR;
    return g1 < g2 ? g1 : g2;
  }

  // Is _bp a ball the zone may take (height)?
  _height(C) {
    return _bp.y >= C.minY && _bp.y <= this._f[14];
  }

  // Has the point _bp passed your body by more than `late` (away from the net)?
  _passed(C) {
    const f = this._f;
    return (_bp.z - f[7]) * f[8] > C.late;
  }

  // The swing test for one frame. game: TennisGame (ballFutureAt, time);
  // dt: this step; ball: the ball's state at the frame's start; acc: its
  // acceleration; racket: RacketRig (prevPose -> pose this frame); head:
  // head world position; look: horizontal forward (unit); side: +1 with the
  // racket in the right hand; away: +1 when moving away from the net is +z
  // (the near player); C: ASSIST.easy.contact.
  // Returns null or a contact (see makeContact).
  test(game, dt, ball, acc, racket, head, look, side, away, C) {
    const f = this._f;
    f[0] = game.time - dt;
    f[1] = dt;
    f[5] = head.x;
    f[6] = head.y;
    f[7] = head.z;
    f[8] = away;
    f[14] = head.y + C.overHead;
    // the racket shoulder: a little to the racket side of the head and below it
    f[2] = head.x - look.z * side * 0.18 - look.x * 0.05;
    f[3] = head.y - 0.25;
    f[4] = head.z + look.x * side * 0.18 - look.z * 0.05;
    // this frame's head speed and the swing test
    _hc.set(0, HEAD_CENTER_Y, 0).applyMatrix4(racket.pose.matrix);
    racket.pointVelocity(_hc, _hv);
    const speed = _hv.length();
    this.headSpeed = speed;
    // a swing, or the follow-through of one (C.follow s after it slowed: an
    // early swing still meets a ball that comes to the racket just after)
    const now = speed >= C.minSwing && _hv.z * away <= C.backward * speed;
    if (now) {
      if (game.time > this._hotUntil + dt) this._hotV.copy(_hv); // a new swing
      else if (_hv.lengthSq() > this._hotV.lengthSq()) this._hotV.copy(_hv);
      this._hotUntil = game.time + C.follow;
    }
    const follow = !now && game.time <= this._hotUntil;
    this.swinging = now || follow;
    if (follow) _hv.copy(this._hotV); // its pace and direction: the swing's
    this.lastGap = Infinity;
    if (!this.swinging && !this.pending && this.earlyUntil < 0) return null;
    // a ball nowhere near (the window included)
    const bv = ball.velocity;
    const vb = bv.length();
    const reach = 1.6 + vb * (C.window + dt);
    if (_hc.distanceToSquared(ball.position) > reach * reach) {
      this.pending = false;
      this.earlyUntil = -1;
      return null;
    }
    this._poses(racket, dt, vb);
    const K = this._f[10];

    // ---- s = 0: the gap over this frame
    const g = this._g;
    let gmin = Infinity;
    let kmin = -1;
    for (let k = 0; k <= K; k++) {
      this._ballAt(game, ball, acc, (k / K) * dt);
      g[k] = this._height(C) ? this._gap(k, C) : Infinity;
      if (g[k] < gmin) {
        gmin = g[k];
        kmin = k;
      }
    }

    this.lastGap = gmin; // (tests, tuning)
    // a contact deferred from the last frame (it ended inside the zone, closing)
    if (this.pending) {
      this.pending = false;
      if (g[0] <= 0 && (!this.swinging || g[1] >= g[0])) {
        this.counts.pending++;
        return this._make(game, ball, acc, racket, 0, 0, this.swinging ? null : this._pendV, side, speed);
      }
    }

    if (this.swinging) {
      if (gmin <= 0) {
        if (kmin < K) {
          // the closest approach is inside this frame: refine it between the neighbours
          let tau = kmin / K;
          if (kmin > 0) {
            const a = g[kmin - 1];
            const b = g[kmin];
            const c = g[kmin + 1];
            const den = a - 2 * b + c;
            if (den > 1e-12 && den < Infinity) tau += (0.5 * (a - c)) / den / K; // (a neighbour out of the zone's height: Infinity)
          }
          tau = tau >= 0 ? (tau > 1 ? 1 : tau) : 0;
          this.counts.zone++;
          return this._make(game, ball, acc, racket, tau, 0, null, side, speed);
        }
        // still closing at the frame's end: wait one frame (unless the ball is passing your body now)
        this._ballAt(game, ball, acc, dt);
        if (this._passed(C)) {
          this.counts.zone++;
          return this._make(game, ball, acc, racket, 1, 0, null, side, speed);
        }
        this.pending = true;
        this._pendV.copy(_hv);
        return null;
      }
      // ---- the window: a swing a little late (the ball's past) or early (its future)
      const step = C.windowStep;
      const n = Math.round(C.window / step);
      for (let j = 1; j <= n; j++) {
        for (let sg = -1; sg <= 1; sg += 2) {
          const s = sg * j * step;
          let best = Infinity;
          let kb = -1;
          for (let k = 0; k <= K; k++) {
            this._ballAt(game, ball, acc, (k / K) * dt + s);
            if (f[13] < 1 || !this._height(C)) continue;
            const gk = this._gap(k, C);
            if (gk < best) {
              best = gk;
              kb = k;
            }
          }
          if (best > 0) continue;
          const tau = kb / K;
          // the ball where it really is now, and the strings then
          this._ballAt(game, ball, acc, tau * dt);
          const H = this._H;
          const dxs = _bp.x - H[kb * 3];
          const dys = _bp.y - H[kb * 3 + 1];
          const dzs = _bp.z - H[kb * 3 + 2];
          const d = Math.sqrt(dxs * dxs + dys * dys + dzs * dzs);
          if (d > C.snap) continue;
          if (s < 0) {
            if (this._passed(C)) continue; // too late: it has gone past you
            this.counts.late++;
            return this._make(game, ball, acc, racket, tau, s, null, side, speed);
          }
          // early: the racket was where the ball is going. Wait for the ball's
          // closest approach to the racket (the shortest snap), unless they
          // are already moving apart
          const closing = dxs * (bv.x - _hv.x) + dys * (bv.y - _hv.y) + dzs * (bv.z - _hv.z) < 0;
          if (!closing) {
            this.counts.early++;
            return this._make(game, ball, acc, racket, tau, s, null, side, speed);
          }
          this.earlyUntil = game.time + s + dt;
          this._earlyShift = s;
          this._earlyV.copy(_hv);
          this._lastD = d;
          return null;
        }
      }
    }

    // ---- an early swing waiting for the ball's closest approach to the racket
    if (this.earlyUntil >= 0) {
      if (game.time > this.earlyUntil) {
        this.earlyUntil = -1;
        return null;
      }
      const H = this._H;
      let dmin = Infinity;
      let km = 0;
      for (let k = 0; k <= K; k++) {
        this._ballAt(game, ball, acc, (k / K) * dt);
        const dx = _bp.x - H[k * 3];
        const dy = _bp.y - H[k * 3 + 1];
        const dz = _bp.z - H[k * 3 + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < dmin) {
          dmin = d;
          km = k;
        }
      }
      this._ballAt(game, ball, acc, (km / K) * dt);
      const passing = this._passed(C);
      if ((km < K || passing || dmin > this._lastD) && dmin <= C.snap) {
        this.earlyUntil = -1;
        this.counts.early++;
        // the swing's own speed (it may be in its follow-through now)
        const v = this._earlyV.lengthSq() > _hv.lengthSq() ? this._earlyV : null;
        return this._make(game, ball, acc, racket, km / K, this._earlyShift, v, side, speed);
      }
      this._lastD = dmin;
    }
    return null;
  }

  // The racket's hand, zone end and head centre at K + 1 sub-steps of the
  // frame (the screw motion the sweep uses).
  _poses(racket, dt, vb) {
    const S = this._S;
    computeScrew(racket.prevPose, racket.pose, S);
    const A = this._A;
    const B = this._B;
    const H = this._H;
    const off = racket.trims ? racket.trims.offsetMm || 0 : 0;
    const handY = Math.min(0.19, Math.max(0.02, RACKET.gripOriginY - off / 1000));
    const C = this._zoneEnd;
    // sub-steps: the relative motion of head and ball under ~8 cm per step
    screwPoseAt(S, 0, _p, _q);
    _r.set(0, HEAD_CENTER_Y, 0).applyQuaternion(_q).add(_p);
    const hx = _r.x;
    const hy = _r.y;
    const hz = _r.z;
    screwPoseAt(S, 1, _p, _q);
    _r.set(0, HEAD_CENTER_Y, 0).applyQuaternion(_q).add(_p);
    const travel = Math.sqrt((_r.x - hx) ** 2 + (_r.y - hy) ** 2 + (_r.z - hz) ** 2) + vb * dt;
    let K = Math.ceil(travel / 0.08);
    K = K < 4 ? 4 : K > KMAX ? KMAX : K;
    this._f[10] = K;
    for (let k = 0; k <= K; k++) {
      screwPoseAt(S, k / K, _p, _q);
      _y.set(0, 1, 0).applyQuaternion(_q);
      const i = k * 3;
      A[i] = _p.x + _y.x * handY;
      A[i + 1] = _p.y + _y.y * handY;
      A[i + 2] = _p.z + _y.z * handY;
      H[i] = _p.x + _y.x * HEAD_CENTER_Y;
      H[i + 1] = _p.y + _y.y * HEAD_CENTER_Y;
      H[i + 2] = _p.z + _y.z * HEAD_CENTER_Y;
      B[i] = _p.x + _y.x * C;
      B[i + 1] = _p.y + _y.y * C;
      B[i + 2] = _p.z + _y.z * C;
    }
  }

  // The contact at sub-step fraction tau: a sweet-spot strings hit on the
  // face leading the swing; ballCenter is where the ball really is then.
  // headV: the head velocity to use (null: the racket's own at that point).
  _make(game, ball, acc, racket, tau, shift, headV, side, speed) {
    const dt = this._f[1];
    screwPoseAt(this._S, tau, _p, _q);
    const racketQuaternion = _q.clone();
    const racketMatrix = new THREE.Matrix4().compose(_p, _q, ONE);
    _hc.set(0, HEAD_CENTER_Y, 0).applyMatrix4(racketMatrix);
    const vel = headV ? headV.clone() : racket.pointVelocity(_hc, new THREE.Vector3());
    // the ball, where it is at that instant
    const t = tau * dt;
    const p = ball.position;
    const v = ball.velocity;
    const ballCenter = new THREE.Vector3(p.x + v.x * t + 0.5 * acc.x * t * t, p.y + v.y * t + 0.5 * acc.y * t * t, p.z + v.z * t + 0.5 * acc.z * t * t);
    // the face: the one leading the swing (else the one the ball is on)
    _r.set(0, 0, 1).applyQuaternion(_q);
    let lead = vel.dot(_r);
    if (Math.abs(lead) < 0.25 * vel.length()) lead = _bp.subVectors(ballCenter, _hc).dot(_r);
    const face = lead >= 0 ? 1 : -1;
    const normalLocal = new THREE.Vector3(0, 0, face);
    const pointLocal = new THREE.Vector3(0, SWEET_SPOT_Y, face * BED_H);
    const pointWorld = pointLocal.clone().applyMatrix4(racketMatrix);
    const normalWorld = normalLocal.clone().applyQuaternion(_q);
    const ballCenterLocal = ballCenter.clone().applyMatrix4(racketMatrix.clone().invert());
    const snap = pointWorld.clone().addScaledVector(normalWorld, BALL.radius).sub(ballCenter);
    return {
      tau,
      time: t,
      pointWorld,
      normalWorld,
      pointLocal,
      normalLocal,
      ballCenter,
      ballCenterLocal,
      racketMatrix,
      racketQuaternion,
      part: 'strings',
      onBed: true,
      headVelocity: vel, // the swing at the contact (the pace and the direction come from it)
      assist: { kind: 'swing', zone: true, side: face, headSpeed: Math.max(speed, vel.length()), shift, snap: snap.length(), snapVector: snap, converted: false },
    };
  }

  // the zone's head end in racket coordinates (set by the game from the table)
  setZone(C) {
    this._zoneEnd = HEAD_CENTER_Y + C.tipOut;
  }
}
