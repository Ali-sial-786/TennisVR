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
// Round 5b (docs/dev/reports/easy-mode.md):
//   - every racket speed here is RELATIVE TO YOUR BODY (RacketRig
//     bodyPointVelocity: the world velocity minus the rig's own motion: the
//     stick, Auto-move's carry, a smooth turn; your real steps stay in it).
//     In the world, being carried at 2 m/s with a still hand was a swing (a
//     ball hit with no swing, its direction from the carry) and a real swing
//     while carried backward could cancel out;
//   - a swing is C.minSwing (1 m/s): a gentle push counts;
//   - a block: no swing, but the racket held out (its head above your hip, or
//     in front of you) and the ball passing through the hand / racket part of
//     the zone, or the ball within C.blockStrings of the head centre however
//     the racket hangs: hit back as the bunt (deep, safe). A racket hanging
//     at your side while you stand still blocks nothing further away;
//   - a ball going out (outBound: its predicted bounce over C.outMargin out)
//     is only played by a deliberate swing (C.deliberate m/s, mostly toward
//     the net), never blocked;
//   - MissTracker: for each opponent ball, enough of what your racket did to
//     say why a ball you did not return got past (the session report).
//
// Round 7 (docs/dev/reports/easy-mode.md "Round 7: contact feel"):
//   - C.closest: a ball in the zone is taken where the strings (the head
//     centre) come nearest it, not at the capsule's own minimum: while they
//     are still closing at a frame's end it waits (pending), at most C.wait
//     s (C.tossWait for your toss), the ball staying takeable; the game's
//     touch sweep stays off meanwhile (the zone owns the ball);
//   - your own toss (blockOk false) is only served by a head not moving away
//     from it (C.tossClosing: the take-back's first twitch, a metre under
//     the float, served it), a push toward it from C.tossMinSwing m/s;
//   - the drawn ball's convergence onto the strings is the presenter's
//     (contactFeel.js), which mirrors this test on the racket carried on.
//
// The ball's past comes from a ring buffer the game fills after each step
// (record), its future from game.ballFutureBuffered (the landing prediction,
// the hanging toss, else its present acceleration; the time in FUTURE_T[0]).
// Nothing here allocates except the contact object on the frame of a hit:
// the doubles that cross calls go through Float64Arrays (V8 boxes a double
// argument or return value of a call it does not inline: 16 B each, and
// the window samples a few hundred points a frame).
import * as THREE from 'three';
import { BALL } from '../core/constants.js';
import { makeScrew, computeScrew, screwPoseAt } from '../racket/racketPhysics.js';
import { RACKET, HEAD_CENTER_Y, SWEET_SPOT_Y } from '../racket/racketSpec.js';


const KMAX = 24; // sub-steps of a frame at most
const HN = 48; // ball history entries (0.2 s at 240 Hz)
const BED_H = RACKET.stringBed.halfThickness;
const ONE = new THREE.Vector3(1, 1, 1);

// the time (game s) game.ballFutureBuffered(out) is asked for
export const FUTURE_T = new Float64Array(1);

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _y = new THREE.Vector3();
const _hc = new THREE.Vector3();
const _hv = new THREE.Vector3();
const _bp = new THREE.Vector3();
const _r = new THREE.Vector3();

// _f slots (doubles that cross calls)
const F_T0 = 0; // the frame's start (game time)
const F_DT = 1; // this step
const F_SX = 2; // 2..4 the racket shoulder
const F_HX = 5; // 5..7 the head
const F_AWAY = 8; // +1: away from the net is +z
const F_K = 10; // sub-steps this frame
const F_OK = 13; // _ballAt found the ball (1) or not (0)
const F_TOP = 14; // the zone's top (head + overHead)
const F_TR = 15; // _ballAt's time after the frame's start
const F_GAP = 16; // _gap's result
const F_VB = 17; // the ball's speed
const F_G1 = 18; // _gap's hand / racket part alone (the block)
const F_LATE = 19; // C.late, and for a coach's late centre more (test)
const F_SNAP = 20; // C.snap, and for a coach's centre more (test)
const F_KC = 21; // round 7: _closestIn's sub-step ...
const F_END = 22; // ... and whether the strings are still closing at the frame's end
// m: the most a coach's moved window adds to C.late (how far past your body a
// late swing may take the ball) and to C.snap (how far the drawn ball may ease
// onto the strings). The snap is kept short (round 6 review): a ball eased
// from more than ~C.snap + 0.4 m away reads as pulled back, not hit; the late
// player's main help is the earlier cue and the slower feed.
export const COACH_REACH = Object.freeze({ late: 1.0, snap: 0.4 });

// racketPhysics.screwPoseAt at tau = k / K into _p, _q, without a double
// crossing a call (k, K are small integers).
function screwAt(S, k, K) {
  const tau = k / K;
  const phi = tau * S.angle;
  const h = 0.5 * phi;
  const sh = Math.sin(h);
  const ax = S.axis.x * sh;
  const ay = S.axis.y * sh;
  const az = S.axis.z * sh;
  const aw = Math.cos(h);
  const q0 = S.q0;
  // (field writes: no double crosses a call; _q is only read back through its accessors)
  _q._x = ax * q0.w + aw * q0.x + ay * q0.z - az * q0.y;
  _q._y = ay * q0.w + aw * q0.y + az * q0.x - ax * q0.z;
  _q._z = az * q0.w + aw * q0.z + ax * q0.y - ay * q0.x;
  _q._w = aw * q0.w - ax * q0.x - ay * q0.y - az * q0.z;
  if (S.linear) {
    _p.x = S.p0.x + S.dp.x * tau;
    _p.y = S.p0.y + S.dp.y * tau;
    _p.z = S.p0.z + S.dp.z * tau;
    return;
  }
  const c1 = Math.cos(phi) - 1;
  const s1 = Math.sin(phi);
  const al = tau * S.along;
  const A = S.axis;
  const X = S.x;
  // (axis x x), as screwPoseAt's _t2
  const cx = A.y * X.z - A.z * X.y;
  const cy = A.z * X.x - A.x * X.z;
  const cz = A.x * X.y - A.y * X.x;
  _p.x = S.p0.x + X.x * c1 + cx * s1 + A.x * al;
  _p.y = S.p0.y + X.y * c1 + cy * s1 + A.y * al;
  _p.z = S.p0.z + X.z * c1 + cz * s1 + A.z * al;
}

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
    this._f = new Float64Array(24);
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
    this.counts = { zone: 0, late: 0, early: 0, pending: 0, block: 0 }; // contacts by how they were made (tests, stats)
    this.lastGap = Infinity; // the zone's smallest gap this frame with the ball as it is (tests, tuning)
    this._gb = new Float64Array(KMAX + 1); // the block's gap at each sub-step
    this._dh = new Float64Array(KMAX + 1); // round 7: the ball to the head centre at each sub-step it is in the zone (else Infinity)
    this._zoneAt = -1; // round 7: the game time the strings' wait began (C.closest; -1: not waiting)
  }

  // the last swing still counts (its follow-through) until this game time (-1: none; contactFeel.js)
  get hotUntil() {
    return this._hotUntil;
  }

  // the zone's head end in racket coordinates, from the table
  setZone(C) {
    this._zoneEnd = HEAD_CENTER_Y + C.tipOut;
  }

  // A new ball (any launch): forget its past and any swing waiting for it.
  resetBall() {
    this._hotUntil = -1;
    this._zoneAt = -1;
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

  // The ball _f[F_TR] s after the frame's start into _bp; _f[F_OK] = 1 if known.
  _ballAt(game, ball, acc) {
    const f = this._f;
    const tr = f[F_TR];
    f[F_OK] = 0;
    const dt = f[F_DT];
    if (tr >= 0 && tr <= dt + 1e-9) {
      const p = ball.position;
      const v = ball.velocity;
      const h = 0.5 * tr * tr;
      // (field writes, not .set(x, y, z): no double crosses a call)
      _bp.x = p.x + v.x * tr + acc.x * h;
      _bp.y = p.y + v.y * tr + acc.y * h;
      _bp.z = p.z + v.z * tr + acc.z * h;
      f[F_OK] = 1;
      return;
    }
    const T = f[F_T0] + tr;
    if (tr > dt) {
      FUTURE_T[0] = T;
      if (game.ballFutureBuffered(_bp)) f[F_OK] = 1;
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
        _bp.x = h[i0 + 1] + (h[i1 + 1] - h[i0 + 1]) * u;
        _bp.y = h[i0 + 2] + (h[i1 + 2] - h[i0 + 2]) * u;
        _bp.z = h[i0 + 3] + (h[i1 + 3] - h[i0 + 3]) * u;
        f[F_OK] = 1;
        return;
      }
      if (T > t1) return; // (not recorded: between the last record and the frame start)
    }
  }

  // The zone's gap at sub-step k for the ball point _bp (<= 0: inside), into _f[F_GAP].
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
    const sx = f[F_SX];
    const sy = f[F_SX + 1] * ky;
    const sz = f[F_SX + 2];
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
    f[F_GAP] = g1 < g2 ? g1 : g2;
    f[F_G1] = g1;
  }

  // Is _bp a ball the zone may take: from the shin to above the head, and
  // not further past your body (away from the net) than C.behind (the
  // racket really there) or, for a late swing's window, C.late?
  _takeable(C, late = false) {
    const f = this._f;
    return _bp.y >= C.minY && _bp.y <= f[F_TOP] && (_bp.z - f[F_HX + 2]) * f[F_AWAY] <= (late ? f[F_LATE] : C.behind);
  }

  // Will the ball still be takeable a little after this frame (dt + 0.03 s)?
  _stillTakeable(game, ball, acc, C) {
    const f = this._f;
    f[F_TR] = f[F_DT] + 0.03;
    this._ballAt(game, ball, acc);
    return f[F_OK] > 0 && this._takeable(C);
  }

  // Is _bp within C.snap of the head centre at sub-step k (the drawn ball
  // never eases further than that onto the strings)?
  _near(k, C) {
    const H = this._H;
    const f = this._f;
    const i = k * 3;
    const dx = _bp.x - H[i];
    const dy = _bp.y - H[i + 1];
    const dz = _bp.z - H[i + 2];
    return dx * dx + dy * dy + dz * dz <= f[F_SNAP] * f[F_SNAP];
  }

  // The gap at sub-step k with the ball at time f[F_TR] (Infinity: no ball there to take).
  _gapAt(game, ball, acc, k, C) {
    this._ballAt(game, ball, acc);
    if (this._f[F_OK] < 1 || !this._takeable(C) || !this._near(k, C)) {
      this._f[F_GAP] = Infinity;
      this._dh[k] = Infinity;
      return;
    }
    this._gap(k, C);
    const H = this._H;
    const i = k * 3;
    const dx = _bp.x - H[i];
    const dy = _bp.y - H[i + 1];
    const dz = _bp.z - H[i + 2];
    this._dh[k] = this._f[F_GAP] <= 0 ? Math.sqrt(dx * dx + dy * dy + dz * dz) : Infinity;
  }

  // Round 7 (C.closest): of the sub-steps this frame with the ball in the
  // zone (from `from` on), the one where the strings are nearest it (the
  // head centre's distance, _dh) into f[F_KC]; f[F_END] = 1 when that is the
  // frame's end with the strings still closing (wait on, if it may).
  _closestIn(K, from) {
    const f = this._f;
    const d = this._dh;
    let best = Infinity;
    let kb = -1;
    for (let k = from; k <= K; k++) {
      if (d[k] < best) {
        best = d[k];
        kb = k;
      }
    }
    f[F_KC] = kb;
    f[F_END] = kb === K && K > 0 && d[K - 1] > d[K] ? 1 : 0;
  }

  // ... its moment (0..1 of the frame), refined between the neighbours.
  _closestTau(K) {
    const d = this._dh;
    const kb = this._f[F_KC];
    let tau = kb / K;
    if (kb > 0 && kb < K) {
      const a = d[kb - 1];
      const b = d[kb];
      const c = d[kb + 1];
      const den = a - 2 * b + c;
      if (den > 1e-12 && den < Infinity) tau += (0.5 * (a - c)) / den / K;
    }
    return tau >= 0 ? (tau > 1 ? 1 : tau) : 0;
  }

  // The swing test for one frame. game: TennisGame (ballFutureBuffered,
  // time); dt: this step; ball: the ball's state at the frame's start; acc:
  // its acceleration; racket: RacketRig (prevPose -> pose this frame); head:
  // head world position; look: horizontal forward (unit); side: +1 with the
  // racket in the right hand; away: +1 when moving away from the net is +z
  // (the near player); C: ASSIST.easy.contact; outBound: the ball is going
  // out by more than C.outMargin (see the header); blockOk: a held racket may
  // block (not your own toss: a racket held up in front of you while you
  // toss is not a serve; the floating ball that meets it is the game's touch).
  // Returns null or a contact (see _make).
  test(game, dt, ball, acc, racket, head, look, side, away, C, outBound = false, blockOk = true) {
    const f = this._f;
    f[F_T0] = game.time - dt;
    f[F_DT] = dt;
    f[F_HX] = head.x;
    f[F_HX + 1] = head.y;
    f[F_HX + 2] = head.z;
    f[F_AWAY] = away;
    f[F_TOP] = head.y + C.overHead;
    // the racket shoulder: a little to the racket side of the head and below it
    f[F_SX] = head.x - look.z * side * 0.18 - look.x * 0.05;
    f[F_SX + 1] = head.y - 0.25;
    f[F_SX + 2] = head.z + look.x * side * 0.18 - look.z * 0.05;
    // this frame's head speed (relative to your body) and the swing test
    _hc.set(0, HEAD_CENTER_Y, 0).applyMatrix4(racket.pose.matrix);
    if (racket.bodyPointVelocity) racket.bodyPointVelocity(_hc, _hv);
    else racket.pointVelocity(_hc, _hv);
    const speed = _hv.length();
    this.headSpeed = speed;
    // a swing, or the follow-through of one (C.follow s after it slowed: an
    // early swing still meets a ball that comes to the racket just after);
    // a ball going out: only a deliberate one
    const deliberate = speed >= C.deliberate && -_hv.z * away >= 0.5 * speed;
    // (round 7, C.tossClosing: your own toss (blockOk false) is only served by a racket head not
    // moving away from it: the take-back's first twitch, a metre under the float, served it)
    const p0 = ball.position;
    const closing = blockOk || C.tossClosing === undefined || (p0.x - _hc.x) * _hv.x + (p0.y - _hc.y) * _hv.y + (p0.z - _hc.z) * _hv.z >= C.tossClosing * speed * Math.sqrt((p0.x - _hc.x) * (p0.x - _hc.x) + (p0.y - _hc.y) * (p0.y - _hc.y) + (p0.z - _hc.z) * (p0.z - _hc.z));
    const now = speed >= (blockOk || C.tossMinSwing === undefined ? C.minSwing : C.tossMinSwing) && _hv.z * away <= C.backward * speed && (!outBound || deliberate) && closing;
    if (now) {
      if (game.time > this._hotUntil + dt) this._hotV.copy(_hv); // a new swing
      else if (_hv.lengthSq() > this._hotV.lengthSq()) this._hotV.copy(_hv);
      this._hotUntil = game.time + C.follow;
    }
    const hv = this._hotV;
    const hs = hv.length();
    const follow = !now && game.time <= this._hotUntil && (!outBound || (hs >= C.deliberate && -hv.z * away >= 0.5 * hs));
    this.swinging = now || follow;
    if (follow) _hv.copy(this._hotV); // its pace and direction: the swing's
    this.lastGap = Infinity;
    const blockable = blockOk && !this.swinging && speed < C.minSwing && !outBound && !!C.block; // (held: a take-back is not a block)
    if (!this.swinging && !this.pending && this.earlyUntil < 0 && !blockable) return null;
    // a ball nowhere near (the window included)
    const bv = ball.velocity;
    const vb = bv.length();
    // (round 6: the coach may move the window's centre, C.centre s of the
    // ball's time, and then a late swing may take a ball that much further
    // past you and an early or late one snap that much further; 0 without it)
    const c0 = C.centre || 0;
    f[F_LATE] = C.late;
    f[F_SNAP] = C.snap;
    if (c0 !== 0) {
      // ... but never more than COACH_REACH further: a ball brought back
      // from well behind you stops reading as a hit
      const extra = Math.abs(c0) * vb;
      f[F_LATE] = C.late + (c0 < 0 ? Math.min(extra, COACH_REACH.late) : 0);
      f[F_SNAP] = C.snap + Math.min(extra, COACH_REACH.snap);
    }
    const reach = 1.6 + vb * (C.window + Math.abs(c0) + dt);
    if (_hc.distanceToSquared(ball.position) > reach * reach) {
      this.pending = false;
      this.earlyUntil = -1;
      return null;
    }
    f[F_VB] = vb;
    this._poses(racket);
    const K = f[F_K];

    // ---- s = 0: the gap over this frame
    const g = this._g;
    let gmin = Infinity;
    let kmin = -1;
    for (let k = 0; k <= K; k++) {
      f[F_TR] = (k / K) * dt;
      this._gapAt(game, ball, acc, k, C);
      g[k] = f[F_GAP];
      if (g[k] < gmin) {
        gmin = g[k];
        kmin = k;
      }
    }
    this.lastGap = gmin; // (tests, tuning)

    // a contact deferred from the last frame (it ended inside the zone, closing)
    if (this.pending) {
      this.pending = false;
      if (C.closest) {
        // round 7: the strings were still closing on the ball: take it at their closest approach
        // in this frame, or wait on while they close (at most C.wait after the wait began)
        if (g[0] <= 0) {
          this._closestIn(K, 0);
          if (f[F_KC] >= 0) {
            if (f[F_END] > 0 && game.time - this._zoneAt < (blockOk ? C.wait : C.tossWait) && this._stillTakeable(game, ball, acc, C)) {
              this.pending = true;
              return null;
            }
            this._zoneAt = -1;
            this.counts.pending++;
            return this._make(ball, acc, racket, this._closestTau(K), 0, this.swinging ? (follow ? _hv : null) : this._pendV, speed);
          }
        }
        this._zoneAt = -1;
      } else if (g[0] <= 0 && (!this.swinging || g[1] >= g[0])) {
        this.counts.pending++;
        return this._make(ball, acc, racket, 0, 0, this.swinging ? null : this._pendV, speed);
      }
    }

    if (this.swinging) {
      if (gmin <= 0 && C.closest) {
        // round 7: the ball in the zone is taken where the strings come nearest it (still
        // closing at the frame's end: wait a frame, at most C.wait, the ball staying takeable)
        this._closestIn(K, 0);
        if (f[F_END] > 0 && this._stillTakeable(game, ball, acc, C)) {
          if (this._zoneAt < 0) this._zoneAt = game.time;
          if (game.time - this._zoneAt < (blockOk ? C.wait : C.tossWait)) {
            this.pending = true;
            this._pendV.copy(_hv);
            return null;
          }
        }
        this._zoneAt = -1;
        this.counts.zone++;
        return this._make(ball, acc, racket, this._closestTau(K), 0, follow ? _hv : null, speed);
      }
      if (gmin <= 0) {
        if (kmin < K) {
          // the closest approach is inside this frame: refine it between the neighbours
          let tau = kmin / K;
          if (kmin > 0) {
            const a = g[kmin - 1];
            const b = g[kmin];
            const c = g[kmin + 1];
            const den = a - 2 * b + c;
            if (den > 1e-12 && den < Infinity) tau += (0.5 * (a - c)) / den / K; // (a neighbour it may not take: Infinity)
          }
          tau = tau >= 0 ? (tau > 1 ? 1 : tau) : 0;
          this.counts.zone++;
          return this._make(ball, acc, racket, tau, 0, follow ? _hv : null, speed);
        }
        // still closing at the frame's end: wait one frame (unless the ball is about to pass the furthest it may)
        f[F_TR] = dt + 0.03;
        this._ballAt(game, ball, acc);
        if (f[F_OK] < 1 || !this._takeable(C)) {
          this.counts.zone++;
          return this._make(ball, acc, racket, 1, 0, follow ? _hv : null, speed);
        }
        this.pending = true;
        this._pendV.copy(_hv);
        return null;
      }
      // ---- the window: a swing a little late (the ball's past) or early (its future)
      const step = C.windowStep;
      const n = Math.round(C.window / step);
      const H = this._H;
      for (let j = c0 !== 0 ? 0 : 1; j <= n; j++) {
        for (let sg = -1; sg <= 1; sg += 2) {
          if (j === 0 && sg > 0) continue;
          const s = c0 + sg * j * step;
          if (s > -1e-9 && s < 1e-9) continue; // (the frame itself: above)
          let best = Infinity;
          let kb = -1;
          for (let k = 0; k <= K; k++) {
            f[F_TR] = (k / K) * dt + s;
            this._ballAt(game, ball, acc);
            if (f[F_OK] < 1 || _bp.y < C.minY || _bp.y > f[F_TOP]) continue;
            this._gap(k, C);
            if (f[F_GAP] < best) {
              best = f[F_GAP];
              kb = k;
            }
          }
          if (best > 0) continue;
          // the ball where it really is now (a late swing: it may have gone past you by `late` at most), and the strings then
          f[F_TR] = (kb / K) * dt;
          this._ballAt(game, ball, acc);
          if (!this._takeable(C, s < 0)) continue;
          const dxs = _bp.x - H[kb * 3];
          const dys = _bp.y - H[kb * 3 + 1];
          const dzs = _bp.z - H[kb * 3 + 2];
          const d = Math.sqrt(dxs * dxs + dys * dys + dzs * dzs);
          if (d > f[F_SNAP]) continue;
          const tau = kb / K;
          if (s < 0) {
            this.counts.late++;
            return this._make(ball, acc, racket, tau, s, follow ? _hv : null, speed);
          }
          // early: the racket was where the ball is going. Wait for the ball's
          // closest approach to the racket (the shortest snap), unless they
          // are already moving apart
          const closing = dxs * (bv.x - _hv.x) + dys * (bv.y - _hv.y) + dzs * (bv.z - _hv.z) < 0;
          if (!closing) {
            this.counts.early++;
            return this._make(ball, acc, racket, tau, s, follow ? _hv : null, speed);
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
        f[F_TR] = (k / K) * dt;
        this._ballAt(game, ball, acc);
        const dx = _bp.x - H[k * 3];
        const dy = _bp.y - H[k * 3 + 1];
        const dz = _bp.z - H[k * 3 + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < dmin) {
          dmin = d;
          km = k;
        }
      }
      f[F_TR] = (km / K) * dt;
      this._ballAt(game, ball, acc);
      if (!this._takeable(C)) {
        this.earlyUntil = -1;
        return null;
      }
      if ((km < K || dmin > this._lastD) && dmin <= f[F_SNAP]) {
        this.earlyUntil = -1;
        this.counts.early++;
        // the swing's own speed (it may be in its follow-through now)
        return this._make(ball, acc, racket, km / K, this._earlyShift, this._earlyV.lengthSq() > _hv.lengthSq() ? this._earlyV : null, speed);
      }
      this._lastD = dmin;
    }
    if (blockable && !this.pending && this.earlyUntil < 0) return this._block(game, ball, acc, racket, head, away, C, speed);
    return null;
  }

  // The block (see the header): no swing, the racket held out and the ball
  // through its part of the zone, or the ball at the strings. Taken at the
  // closest approach inside this frame (still closing at its end: next frame).
  _block(game, ball, acc, racket, head, away, C, speed) {
    const f = this._f;
    const K = f[F_K];
    const H = this._H;
    const dt = f[F_DT];
    const held = H[K * 3 + 1] >= head.y - C.hipBelowEyes || (head.z - H[K * 3 + 2]) * away >= C.inFront;
    const gb = this._gb;
    let best = Infinity;
    let kb = -1;
    const r2 = C.blockStrings;
    for (let k = 0; k <= K; k++) {
      f[F_TR] = (k / K) * dt;
      this._ballAt(game, ball, acc);
      if (f[F_OK] < 1 || !this._takeable(C)) {
        gb[k] = Infinity;
        continue;
      }
      const dx = _bp.x - H[k * 3];
      const dy = _bp.y - H[k * 3 + 1];
      const dz = _bp.z - H[k * 3 + 2];
      let g = Math.sqrt(dx * dx + dy * dy + dz * dz) - r2;
      if (held) {
        this._gap(k, C);
        const g1 = f[F_G1] - C.blockGrow;
        if (g1 < g) g = g1;
      }
      gb[k] = g;
      if (g < best) {
        best = g;
        kb = k;
      }
    }
    if (best > 0 || kb === K) return null; // not in reach, or still closing
    let tau = kb / K;
    if (kb > 0) {
      const a = gb[kb - 1];
      const b = gb[kb];
      const c = gb[kb + 1];
      const den = a - 2 * b + c;
      if (den > 1e-12 && den < Infinity) tau += (0.5 * (a - c)) / den / K;
    }
    tau = tau >= 0 ? (tau > 1 ? 1 : tau) : 0;
    this.counts.block++;
    const c = this._make(ball, acc, racket, tau, 0, null, speed);
    c.assist.block = true;
    c.assist.kind = 'block';
    return c;
  }

  // The racket's hand, zone end and head centre at K + 1 sub-steps of the
  // frame (the screw motion the sweep uses).
  _poses(racket) {
    const S = this._S;
    const f = this._f;
    computeScrew(racket.prevPose, racket.pose, S);
    const A = this._A;
    const B = this._B;
    const H = this._H;
    const off = racket.trims ? racket.trims.offsetMm || 0 : 0;
    const handY = Math.min(0.19, Math.max(0.02, RACKET.gripOriginY - off / 1000));
    const zEnd = this._zoneEnd;
    // sub-steps: the relative motion of head and ball under ~8 cm per step
    screwAt(S, 0, 1);
    _r.set(0, HEAD_CENTER_Y, 0).applyQuaternion(_q).add(_p);
    const hx = _r.x;
    const hy = _r.y;
    const hz = _r.z;
    screwAt(S, 1, 1);
    _r.set(0, HEAD_CENTER_Y, 0).applyQuaternion(_q).add(_p);
    const ex = _r.x - hx;
    const ey = _r.y - hy;
    const ez = _r.z - hz;
    const travel = Math.sqrt(ex * ex + ey * ey + ez * ez) + f[F_VB] * f[F_DT];
    let K = Math.ceil(travel / 0.08);
    K = K < 4 ? 4 : K > KMAX ? KMAX : K;
    f[F_K] = K;
    for (let k = 0; k <= K; k++) {
      screwAt(S, k, K);
      _y.set(0, 1, 0).applyQuaternion(_q);
      const i = k * 3;
      A[i] = _p.x + _y.x * handY;
      A[i + 1] = _p.y + _y.y * handY;
      A[i + 2] = _p.z + _y.z * handY;
      H[i] = _p.x + _y.x * HEAD_CENTER_Y;
      H[i + 1] = _p.y + _y.y * HEAD_CENTER_Y;
      H[i + 2] = _p.z + _y.z * HEAD_CENTER_Y;
      B[i] = _p.x + _y.x * zEnd;
      B[i + 1] = _p.y + _y.y * zEnd;
      B[i + 2] = _p.z + _y.z * zEnd;
    }
  }

  // The contact at sub-step fraction tau: a sweet-spot strings hit on the
  // face leading the swing; ballCenter is where the ball really is then.
  // headV: the head velocity to use (null: the racket's own at that point and moment, racketRig.js contactVelocity).
  _make(ball, acc, racket, tau, shift, headV, speed) {
    const dt = this._f[F_DT];
    screwPoseAt(this._S, tau, _p, _q);
    const racketQuaternion = _q.clone();
    const racketMatrix = new THREE.Matrix4().compose(_p, _q, ONE);
    _hc.set(0, HEAD_CENTER_Y, 0).applyMatrix4(racketMatrix);
    const vel = headV ? headV.clone() : racket.bodyContactVelocity ? racket.bodyContactVelocity(_hc, tau, new THREE.Vector3()) : racket.bodyPointVelocity ? racket.bodyPointVelocity(_hc, new THREE.Vector3()) : racket.pointVelocity(_hc, new THREE.Vector3());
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
}

// ------------------------------------------------------------ miss tracker
//
// Why a ball you did not return got past you (round 5b, the session report:
// diag 'miss.*'). From the opponent's hit until your return or the point's
// end, each frame (frame(): numbers only, into typed arrays) keeps your
// racket head's speed relative to your body, whether it moved toward the net
// or away (a take-back), and how far the ball was from it, in a ring of the
// last MISS.ring frames; and when the ball was nearest your hitting spot
// (0.55 m to your racket side, 0.32 m in front, chest height). A ball you
// failed to return is then exactly one of (looking at MISS.before s before
// that moment to MISS.after s after it):
//   noSwing   the racket hardly moved (under MISS.still m/s)
//   slow      it moved, never as fast as a swing (C.minSwing)
//   backward  as fast as a swing, but only away from the net
//   early     the swing's fastest moment more than MISS.window s before the ball got there (miss.earlyMs)
//   late      ... after it (miss.lateMs)
//   far       in time, or the racket held out still (under C.minSwing within
//             MISS.held s of the ball, and nothing faster than MISS.swing
//             before), but the ball never came into the zone (miss.gapCm:
//             how far outside the head's radius it stayed)
export const MISS = Object.freeze({ still: 0.5, window: 0.15, before: 0.7, after: 0.3, held: 0.12, swing: 3, ring: 160, spotSide: 0.55, spotAhead: 0.32, spotBelow: 0.6 });

const M_ON = 0;
const M_DBALL = 1;
const M_TBALL = 2;
const M_N = 3; // samples in the ring
const M_I = 4; // next write

export class MissTracker {
  constructor() {
    this._m = new Float64Array(5);
    this._r = new Float64Array(MISS.ring * 4); // t, speed, +1 forward / -1 backward, ball <-> racket head (m)
    this.last = ''; // the last classification (tests)
  }

  // a new opponent ball
  begin() {
    const m = this._m;
    m[M_ON] = 1;
    m[M_DBALL] = Infinity;
    m[M_TBALL] = -1;
    m[M_N] = 0;
    m[M_I] = 0;
  }

  end() {
    this._m[M_ON] = 0;
  }

  get active() {
    return this._m[M_ON] > 0;
  }

  // One frame: t game time; v the racket head's velocity relative to your
  // body; r its position; ball, head (world); side +1 right-handed; away +1
  // for the near player.
  frame(t, v, r, ball, head, side, away) {
    const m = this._m;
    if (m[M_ON] < 1) return;
    const sp = v.length();
    const i = m[M_I] * 4;
    const R = this._r;
    R[i] = t;
    R[i + 1] = sp;
    R[i + 2] = v.z * away > 0.6 * sp ? -1 : 1;
    const bx = ball.x - r.x;
    const by = ball.y - r.y;
    const bz = ball.z - r.z;
    R[i + 3] = Math.sqrt(bx * bx + by * by + bz * bz);
    m[M_I] = (m[M_I] + 1) % MISS.ring;
    if (m[M_N] < MISS.ring) m[M_N]++;
    // the ball on your side: nearest your hitting spot when?
    if (ball.z * away > 0) {
      const dx = ball.x - (head.x + side * MISS.spotSide);
      const dy = ball.y - (head.y - MISS.spotBelow);
      const dz = ball.z - (head.z - away * MISS.spotAhead);
      const d = dx * dx + dy * dy + dz * dz;
      if (d < m[M_DBALL]) {
        m[M_DBALL] = d;
        m[M_TBALL] = t;
      }
    }
  }

  // The ball got past you: count its one reason (and its sample) into diag.
  // minSwing (m/s); zoneR: the zone's radius at the head (m).
  classify(diag, minSwing, zoneR) {
    const m = this._m;
    if (m[M_ON] < 1) return '';
    m[M_ON] = 0;
    const R = this._r;
    const n = m[M_N];
    const tb = m[M_TBALL];
    let any = 0;
    let fwd = 0;
    let tf = -1;
    let back = 0;
    let gap = Infinity;
    let atBall = 0; // the speed round the ball's moment (a racket held out still there)
    for (let k = 0; k < n; k++) {
      const i = ((m[M_I] - 1 - k + MISS.ring) % MISS.ring) * 4;
      const t = R[i];
      if (tb >= 0 && (t < tb - MISS.before || t > tb + MISS.after)) continue;
      const sp = R[i + 1];
      if (sp > any) any = sp;
      if (R[i + 2] < 0) {
        if (sp > back) back = sp;
      } else if (sp > fwd) {
        fwd = sp;
        tf = t;
      }
      if (R[i + 3] < gap) gap = R[i + 3];
      if (tb >= 0 && t >= tb - MISS.held && t <= tb + MISS.held && sp > atBall) atBall = sp;
    }
    let k;
    if (any < MISS.still) k = 'miss.noSwing';
    else if (fwd < minSwing) k = back >= minSwing ? 'miss.backward' : 'miss.slow';
    else if (tb >= 0 && atBall < minSwing && fwd < MISS.swing) k = 'miss.far'; // held out, still: the ball passed out of its reach
    else {
      const off = tb >= 0 ? tf - tb : 0;
      if (off < -MISS.window) {
        k = 'miss.early';
        diag.sample('miss.earlyMs', -off * 1000);
      } else if (off > MISS.window) {
        k = 'miss.late';
        diag.sample('miss.lateMs', off * 1000);
      } else k = 'miss.far';
    }
    if (k === 'miss.far' || k === 'miss.noSwing' || k === 'miss.slow') if (gap < Infinity) diag.sample('miss.gapCm', Math.max(0, gap - zoneR) * 100);
    diag.count(k);
    this.last = k;
    return k;
  }
}

// ------------------------------------------------------------ timing probe
//
// The coach's timing (round 6, src/game/coach.js): for each opponent ball,
// how early or late your swing was. Its moment is when the ball crosses
// your hitting plane (TIMING.ahead m in front of your head; if you meet it
// before that, when it would have, from its speed at the contact); your
// swing's is the middle of its fastest part (the frames within
// TIMING.peakShare of its peak head speed relative to your body, in
// TIMING.before s before the ball's moment to TIMING.after after it). The
// swing is followed past the contact (TIMING.follow s): a late swing that the
// zone still caught has its fastest part after the contact. The error is
// swing - ball (+: late). Not the closest pass of the racket head by the
// ball's path: a head running toward the net along the path meets it at some
// time offset wherever it is, so that measure says nothing about timing.
//
// Round 7 (docs/dev/reports/easy-mode.md): which motion is the swing. Round 6
// counted the head's speed TOWARD THE NET, and only while that was over 30 %
// of it: right for a drive, but a sideways chop (across the body, 15-35 deg
// forward) dropped in and out of it and read ~100 ms early (a 200 ms-late
// chopper got 19 ms of shift, a late driver 127), and an upward swing
// counted only its small forward part. The speed in any direction picks up
// the take-back instead (a hurried beginner's is as fast as the swing, often
// sideways or up: the standard novice then read 80 ms early, sd 140 ms), and
// the full speed of a drive is noisier than its forward part (sd 42 vs 18
// ms). So each frame keeps both: the round-6 forward speed, and the full
// speed whenever at least TIMING.minFwd of it is toward the net (a push, a
// chop across, an upward swing all move somewhat forward through the ball; a
// take-back moves back or out). The swing is a DRIVE when, at the full
// speed's peak, at least TIMING.drive of it is toward the net: then the
// round-6 measure, unchanged; else the full speed's fastest part.
// Measured (measured - scripted, median / sd): the standard novice and the
// late drivers as round 6 (-25 / 28, -25 / 34 ms), the chopper -40 / 101
// (round 6: -109 / 175), a 200 ms-late chopper -44 / 36 (its window moves).
// Numbers only (typed arrays): nothing allocates.
export const TIMING = Object.freeze({ ahead: 0.32, before: 0.5, after: 0.45, follow: 0.35, peakShare: 0.85, ring: 200, minFwd: 0.2, drive: 0.6 });

const T_ON = 0;
const T_TB = 1; // the ball's moment (game time; -1: not yet)
const T_END = 2; // follow the swing until this game time (after a contact; -1: no contact)
const T_N = 3;
const T_I = 4;
const T_BZ = 5; // the ball's last z (the plane crossing)
const T_PZ = 6; // ... and the plane's
const T_LT = 7; // the last frame's time (the crossing's interpolation)
const T_DT = 8; // ... and its step

export class TimingProbe {
  constructor() {
    this._m = new Float64Array(9);
    this._r = new Float64Array(TIMING.ring * 3); // t, the forward speed (round 6), the full speed when it counts (see the header)
    this.now = new Float64Array(1); // the frame's game time, written before frame() (no double crosses the call)
    this.err = NaN; // the last result (s, + late; NaN: no swing at that ball)
    this.peak = 0; // ... its peak head speed (m/s)
  }

  get active() {
    return this._m[T_ON] > 0;
  }

  // Nothing followed (a restart, a new mode): the last ball is forgotten.
  reset() {
    this._m[T_ON] = 0;
    this._m[T_TB] = -1;
    this._m[T_END] = -1;
    this.err = NaN;
    this.peak = 0;
  }

  // A new opponent ball.
  begin() {
    const m = this._m;
    m[T_ON] = 1;
    m[T_TB] = -1;
    m[T_END] = -1;
    m[T_N] = 0;
    m[T_I] = 0;
    m[T_BZ] = NaN;
  }

  // One frame at game time this.now[0]: v the head's velocity relative to
  // your body; ball (position) and head (world); away +1 for the near
  // player. Returns true when the swing has been followed far enough past a
  // contact (then call finish()).
  frame(v, ball, head, away) {
    const m = this._m;
    const t = this.now[0];
    if (m[T_ON] < 1) return false;
    const sp = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    const i = m[T_I] * 3;
    const R = this._r;
    // (round 9, frame-rate independence: the ball's crossing below is interpolated over THIS frame's
    // step; it took the last frame's, so a hitch (a 33 ms frame after 14 ms ones) put the crossing up to
    // ~20 ms off. At a steady frame rate the two are the same.)
    m[T_DT] = m[T_LT] > 0 && t > m[T_LT] ? t - m[T_LT] : 0;
    R[i] = t;
    const fwd = -v.z * away;
    R[i + 1] = fwd > 0.3 * sp ? fwd : 0; // the head's speed toward the net (a take-back, the return to ready or a sideways wave are not the swing)
    R[i + 2] = fwd >= TIMING.minFwd * sp ? sp : 0; // (round 7: see the header)
    m[T_I] = (m[T_I] + 1) % TIMING.ring;
    if (m[T_N] < TIMING.ring) m[T_N]++;
    if (m[T_END] < 0 && m[T_TB] < 0) {
      // the ball crossing your hitting plane (it comes toward +z * away)
      const pz = head.z - away * TIMING.ahead;
      const bz = ball.z;
      const z0 = m[T_BZ];
      if (z0 === z0 && (z0 - m[T_PZ]) * away < 0 && (bz - pz) * away >= 0) {
        const u = (pz - z0) / (bz - z0 || 1e-9);
        m[T_TB] = t - (1 - (u < 0 ? 0 : u > 1 ? 1 : u)) * m[T_DT];
      }
      m[T_BZ] = bz;
      m[T_PZ] = pz;
    }
    m[T_LT] = t;
    return m[T_END] >= 0 && t >= m[T_END];
  }

  // Your contact at game time t, the ball at p moving at bv: its moment is
  // now if it has crossed, else when it would have; follow the swing on.
  contact(t, p, bv, head, away) {
    const m = this._m;
    if (m[T_ON] < 1) return;
    if (m[T_TB] < 0) {
      const pz = head.z - away * TIMING.ahead;
      const vz = bv.z * away;
      const dz = (pz - p.z) * away;
      m[T_TB] = t + (vz > 0.5 && dz > 0 ? Math.min(0.6, dz / vz) : 0);
    }
    m[T_END] = t + TIMING.follow;
  }

  // The ball is over (followed past a contact, the point decided, or the
  // next ball): the swing's timing error into this.err (NaN: none).
  finish(minSwing) {
    const m = this._m;
    this.err = NaN;
    this.peak = 0;
    if (m[T_ON] < 1) return NaN;
    m[T_ON] = 0;
    const tb = m[T_TB];
    if (tb < 0) return NaN;
    const R = this._r;
    const n = m[T_N];
    // a drive (round 7, see the header)? the forward share at the full speed's peak
    let full = 0;
    let fwdAt = 0;
    for (let k = 0; k < n; k++) {
      const i = ((m[T_I] - 1 - k + TIMING.ring) % TIMING.ring) * 3;
      const t = R[i];
      if (t < tb - TIMING.before || t > tb + TIMING.after) continue;
      if (R[i + 2] > full) {
        full = R[i + 2];
        fwdAt = R[i + 1];
      }
    }
    const c = fwdAt >= TIMING.drive * full ? 1 : 2; // the column: the forward speed (a drive), else the full speed
    let peak = 0;
    for (let k = 0; k < n; k++) {
      const i = ((m[T_I] - 1 - k + TIMING.ring) % TIMING.ring) * 3;
      const t = R[i];
      if (t < tb - TIMING.before || t > tb + TIMING.after) continue;
      if (R[i + c] > peak) peak = R[i + c];
    }
    if (peak < minSwing) return NaN;
    let sw = 0;
    let st = 0;
    for (let k = 0; k < n; k++) {
      const i = ((m[T_I] - 1 - k + TIMING.ring) % TIMING.ring) * 3;
      const t = R[i];
      if (t < tb - TIMING.before || t > tb + TIMING.after || R[i + c] < TIMING.peakShare * peak) continue;
      sw += 1;
      st += t;
    }
    this.peak = peak;
    this.err = st / sw - tb;
    return this.err;
  }
}

// ------------------------------------------------------------ toss reach

// Your serve swing at Easy's floating toss (round 7 review, the coach's float
// placement: coach.js noteServeSwing): where the strings' path came nearest
// the ball. Every frame of the toss while the racket head moves (relative to
// your body) at minSpeed or more, the closest approach of the sweet spot to
// the ball over the frame (their relative motion taken as straight); a hit
// gives the contact's own (the strings at the ball: Easy takes it where they
// come nearest). finish(out): the offset strings - ball (m, world) into out,
// false when nothing came within TOSS_REACH.maxDist (no swing at it).
export const TOSS_REACH = Object.freeze({ minSpeed: 0.5, maxDist: 1.2 });
const R_ON = 0;
const R_BEST = 1; // the nearest so far (squared)
const R_OX = 2; // 2..4 the offset then
const R_PREV = 5; // a previous frame (1)
const R_RX = 6; // 6..8 ball - strings at the previous frame
export class TossReach {
  constructor() {
    this._t = new Float64Array(10);
  }

  get active() {
    return this._t[R_ON] > 0;
  }

  begin() {
    const t = this._t;
    t[R_ON] = 1;
    t[R_BEST] = Infinity;
    t[R_PREV] = 0;
  }

  end() {
    this._t[R_ON] = 0;
  }

  // One frame: s the sweet spot, ball the ball (world), speed the head's speed relative to your body.
  frame(s, ball, speed) {
    const t = this._t;
    if (t[R_ON] < 1) return;
    const rx = ball.x - s.x;
    const ry = ball.y - s.y;
    const rz = ball.z - s.z;
    if (t[R_PREV] > 0 && speed >= TOSS_REACH.minSpeed) {
      // the closest approach over the frame
      const dx = rx - t[R_RX];
      const dy = ry - t[R_RX + 1];
      const dz = rz - t[R_RX + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      let u = d2 > 1e-12 ? -(t[R_RX] * dx + t[R_RX + 1] * dy + t[R_RX + 2] * dz) / d2 : 1;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const cx = t[R_RX] + dx * u;
      const cy = t[R_RX + 1] + dy * u;
      const cz = t[R_RX + 2] + dz * u;
      const c2 = cx * cx + cy * cy + cz * cz;
      if (c2 < t[R_BEST]) {
        t[R_BEST] = c2;
        t[R_OX] = -cx;
        t[R_OX + 1] = -cy;
        t[R_OX + 2] = -cz;
      }
    }
    t[R_RX] = rx;
    t[R_RX + 1] = ry;
    t[R_RX + 2] = rz;
    t[R_PREV] = 1;
  }

  // The toss was hit: snap the contact's ball -> strings (null: a touch, the strings at the ball).
  contact(snap) {
    const t = this._t;
    if (t[R_ON] < 1) return;
    t[R_BEST] = 0;
    t[R_OX] = snap ? snap.x : 0;
    t[R_OX + 1] = snap ? snap.y : 0;
    t[R_OX + 2] = snap ? snap.z : 0;
  }

  // The serve is over: the offset into out (Vector3); false: no swing came near it. Ends the tracking.
  finish(out) {
    const t = this._t;
    const on = t[R_ON] > 0;
    t[R_ON] = 0;
    if (!on || !(t[R_BEST] <= TOSS_REACH.maxDist * TOSS_REACH.maxDist)) return false;
    out.set(t[R_OX], t[R_OX + 1], t[R_OX + 2]);
    return true;
  }
}
