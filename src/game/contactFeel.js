// The contact's feel on Easy (round 7, docs/dev/reports/easy-mode.md "Round
// 7: contact feel"): the DRAWN ball comes onto your strings, so a hit looks
// like one. Nothing here touches the simulation: the game, its rules and
// every seeded run are as before; only where the presenter draws the ball
// changes.
//
// Easy takes the ball from where it is when your swing reaches it (easyHit.js:
// up to C.snap = 1.2 m from the strings, more with the coach). Before round 7
// the drawn ball jumped onto the strings at the hit frame (median 0.48 m, p90
// 0.92 m for the scripted novice): in a headset, with the ball a metre or two
// from your face, a teleport. Now:
//
//   forecast  every frame while a ball you can hit is coming (an opponent's
//             ball, a feed, your floating toss), the racket's motion is
//             carried on (its screw motion: the present angular velocity,
//             speeding up or slowing at its present rate, as a swing's arc
//             does) against the ball's own future (the game's landing
//             prediction, bounces included), and Easy's zone test is run on
//             it: when the swing will take the ball, and how far the strings
//             will then be from it (the miss vector m). A competent swing's m
//             is a few cm; a clumsy one's up to C.snap. Measured on the
//             scripted novice: the miss is known to 0.07 m (median) 0.18 s
//             ahead. The zone test mirrors easyHit.js: the strings' closest
//             approach (C.closest), the timing window (a late swing taken
//             where the ball is, an early one waiting for its closest
//             approach), the follow-through, a block, your toss's rules.
//   converge  the drawn ball is the true ball plus an offset o (nothing else
//             moves). From FEEL.engage s before the forecast contact, o is
//             steered to reach m half a frame after it (about when the frame
//             that shows the hit is drawn) by the minimum-effort intercept (a
//             = 3 ZEM / tau^2, ZEM the miss if o coasted on), within the bounds
//             below: by the hit frame the drawn ball is on the drawn strings.
//             With no contact ahead (no swing, the swing stopped, the ball out
//             of reach) o eases back to 0, within the same bounds: the ball
//             never curves without a cause.
//   bounds    across the ball's motion FEEL.lateral = 26 m/s^2 (~2.7 g): a real
//             ball's strongest visible curve (heavy topspin's dip plus
//             gravity) is ~15-20 m/s^2; this is about 1.5 times that, for at most
//             ~0.4 s; it bends a 12 m/s ball at most ~0.7 m over 0.23 s, read
//             as the ball "coming onto the racket", never a swerve far out. In
//             the last FEEL.endT s (0.2 -> 0.08) it rises to FEEL.lateralEnd =
//             70 m/s^2 (audit pass: earlier and lower; it was 30, then 90 from
//             0.12 -> 0.05 s): the ball is then within ~2 m, crossing the view at
//             200-700 deg/s, far beyond what the eye can follow (players lose
//             it 0.1-0.2 s before contact: Bahill & LaRitz 1984): a bend there
//             is not seen as a curve, a jump is. Along the ball's way FEEL.along
//             = 60 m/s^2, a speed change in depth (much harder to see than a
//             sideways bend). Before the ball's bounce the offset has no
//             vertical part (the drawn ball bounces on the court, never in it)
//             and at most FEEL.bounceY horizontally (on its mark).
//
// The hit frame itself (presenter, hitPoints): the ball is drawn ON the drawn
// strings (the racket's pose at that frame, the face that met it), at the
// point of the bed (within FEEL.bed of its centre) nearest where its drawn
// approach was taking it, but never more than FEEL.jump from there: a miss
// the forecast never saw (a swing that starts ~0.1 s before it takes the
// ball) turns short of the strings rather than teleporting. Then it eases
// onto its true outgoing path as before (presenter SNAP).
//
// Numbers only per frame: the forecast and the offset live in Float64Arrays;
// nothing allocates, no double crosses a call (V8 boxes one it does not
// inline: 16 B).
import * as THREE from 'three';
import { BALL, NEAR, GRAVITY } from '../core/constants.js';
import { RACKET, HEAD_CENTER_Y, SWEET_SPOT_Y } from '../racket/racketSpec.js';
import { FUTURE_T, COACH_REACH } from './easyHit.js';

export const FEEL = Object.freeze({
  horizon: 0.5, // s: the forecast looks this far ahead ...
  step: 1 / 120, // ... in steps of this
  engage: 0.45, // s: (audit pass: was 0.34) the drawn ball starts onto the strings at most this long before the forecast contact
  lateral: 26, // m/s^2: (audit pass: was 30) the most the drawn ball's path bends across its motion (see the header) ...
  along: 60, // m/s^2: ... and speeds up or slows along it
  release: 14, // 1/s: no contact ahead: the offset eases back out (critically damped)
  maxOmega: 45, // rad/s: the forecast's racket never turns faster than this ...
  alpha: [-150, 400], // ... nor speeds up or slows faster than this (rad/s^2)
  bounceY: 0.06, // m: before the bounce the offset's horizontal part stays within this
  mid: true, // the target: the strings half a frame after the forecast contact (else at the first frame end after it)
  lateralEnd: 70, // m/s^2: (audit pass: was 90) the lateral bound in the last endT[1] s (from FEEL.lateral at endT[0]: see the header)
  endT: [0.2, 0.08], // s: (audit pass: was 0.12 .. 0.05: the bend is spread over the last fifth of a second, not kinked into the last tenth)
  bed: [0.12, 0.09], // m: the hit frame draws the ball on the string bed within this of its centre (along the racket, across) ...
  jump: 0.27, // m: (audit pass: was 0.3) ... but never further than this from where its approach was taking it (no teleport: a wild miss turns short of the strings)
  jumpServe: 0.12, // m: ... and your serve's ball, which you were staring at, no further than this (it is struck short of the strings, the flash on it)
  // round 7 fixes (docs/dev/reports/easy-mode.md "Round 7: contact feel", the review):
  // your own floating toss (and any ball moving slower than floatSpeed) is the ball you stare at while it hangs
  // still: its drawn offset is at most floatMax, only in the last floatT s, and it only grows (no out-back-out);
  // a contact that vanishes holds it floatHold s, then it eases back
  floatSpeed: 0.5, // m/s
  floatMax: 0.09, // m
  floatT: 0.08, // s
  floatHold: 0.06, // s
  maxDt: 1 / 30, // s: the presenter's frame step is clamped like the game's (game.js GAME.maxDt: the ball moved no further) ...
  subStep: 1 / 72, // s: ... and integrated in steps of at most this (a 30 fps frame: 3)
  bounceStep: 0.02, // m: the most the offset is moved in the sub-step before a bounce (_bounce)
  bounceAim: 0.5, // steering, the plan ends at the bounce this share of bounceY off (its way on to the miss after it: within bounceY at the frame after)
});

const BED = RACKET.stringBed.halfThickness + BALL.radius; // the ball's centre off the strings' plane
// F slots
const F_WPREV = 0; // last frame's angular speed (rad/s) ...
const F_TPREV = 1; // ... at this game time
const F_DT = 2; // this frame's step (written by the caller)
const F_FOUND = 3; // the forecast found a contact (1) or not (0)
const F_SC = 4; // s from now to the contact
const F_TD = 5; // s from now to the frame that will show it
const F_OX = 6; // 6..8 the offset o (m)
const F_VX = 9; // 9..11 its velocity (m/s)
const F_MX = 12; // 12..14 the target miss vector m
const F_ON = 15; // the offset is in use (1)
const F_LAST = 16; // the last forecast contact's game time (-1: none)
const F_ALAT = 17; // the lateral bound this step (m/s^2)
const F_EL = 18; // the sub-step's end, s after now (update: <= 0)
const F_FLOAT = 19; // 1: the ball is your floating toss (or hardly moving: FEEL.floatSpeed)
const F_V0 = 20; // 20..22 the offset's velocity before the sub-step (_bounce: what is left of the bound)
const N_F = 24;
// the racket's screw motion (from the present pose and twist), per call
const S_AX = 0; // 0..2 the axis (unit)
const S_W = 3; // angular speed now
const S_AL = 4; // its rate (rad/s^2)
const S_CX = 5; // 5..7 a point on the axis
const S_VA = 8; // speed along the axis
const S_PHI = 9; // the angle turned by s (written by _phi)
const S_WS = 10; // the angular speed at s
const N_S = 12;
// G slots: the forecast's scratch (doubles never cross a call)
const G_T = 0; // the racket's time (s from now) for _carry
const G_B = 1; // the ball's time for _ballAt
const G_BX = 2; // 2..4 the ball then
const G_GAP = 5; // _zoneGap's result ...
const G_G1 = 6; // ... its hand / racket part
const G_SH = 7; // 7..9 the racket shoulder
const G_BV = 10; // 10..12 the head's body velocity now
const G_VX = 13; // 13..15 the racket's linear velocity now
const G_PURE = 16; // 1: the racket does not turn (a pure translation)
const G_OWN = 17; // 1: the ball's future from its own flight (no landing prediction)
const G_ACC = 18; // 1: with its acceleration (0: the floating toss)
const G_HD = 19; // _headDist's result
const N_G = 22;

const _p = new THREE.Vector3();
const _b = new THREE.Vector3();
const _a = new THREE.Vector3();
const _inv = new THREE.Matrix4();

export class ContactFeel {
  constructor() {
    this.f = new Float64Array(N_F);
    this.s = new Float64Array(N_S);
    // the racket now: hand, zone end, head centre, sweet spot; its Y and Z axes (world)
    this._r = new Float64Array(18);
    // at the forecast's time s
    this._q = new Float64Array(24);
    this.g = new Float64Array(N_G);
    this._y = new Float64Array([0, 0, HEAD_CENTER_Y, SWEET_SPOT_Y]); // the hand, the zone's end, the head centre, the sweet spot (racket y)
    this.p = new Float64Array(6); // _apply's step (no double crosses a call)
    this.d = new Float64Array(8); // the drawn ball: 0..2 last frame, 3..5 its velocity, 6: 0 none, 1 position, 2 with velocity
    this.f[F_LAST] = -1;
    this.counts = { forecasts: 0, engaged: 0, released: 0, bounceCuts: 0 }; // (tests, stats)
  }

  // the offset in use now (tests, the presenter's contact frame)
  get active() {
    return this.f[F_ON] > 0;
  }

  // The ball as this frame drew it (null: not drawn); the frame's step in f[F_DT].
  noteDrawn(pos) {
    const d = this.d;
    const dt = this.f[F_DT];
    if (!(dt > 0)) return; // (paused: nothing moved, the history stays)
    if (!pos) {
      d[6] = 0;
      return;
    }
    if (d[6] > 0) {
      d[3] = (pos.x - d[0]) / dt;
      d[4] = (pos.y - d[1]) / dt;
      d[5] = (pos.z - d[2]) / dt;
      d[6] = 2;
    } else d[6] = 1;
    d[0] = pos.x;
    d[1] = pos.y;
    d[2] = pos.z;
  }

  // The hit frame (presenter): where the drawn ball goes ON the drawn string
  // bed: the point of the bed (within FEEL.bed of its centre, on `face`'s
  // side) nearest where the ball's drawn approach was taking it this frame
  // (the strings' sweet spot when it was not drawn). Into out.
  bedPoint(matrix, face, out) {
    const d = this.d;
    const dt = this.f[F_DT];
    if (d[6] < 2 || !(dt > 0)) return stringsPoint(matrix, face, out);
    out.x = d[0] + d[3] * dt;
    out.y = d[1] + d[4] * dt;
    out.z = d[2] + d[5] * dt;
    out.applyMatrix4(_inv.copy(matrix).invert());
    // onto the bed: across (x) and along (y) within the ellipse round the head centre
    const ea = FEEL.bed[0];
    const eb = FEEL.bed[1];
    let ux = out.x / eb;
    let uy = (out.y - HEAD_CENTER_Y) / ea;
    const r = Math.sqrt(ux * ux + uy * uy);
    if (r > 1) {
      ux /= r;
      uy /= r;
    }
    out.x = ux * eb;
    out.y = HEAD_CENTER_Y + uy * ea;
    out.z = face < 0 ? -BED : BED;
    return out.applyMatrix4(matrix);
  }

  // The hit frame: the strings' point (bedPoint, into strings: the flash and
  // the sound) and where the ball is drawn (into drawn): there, or at most
  // FEEL.jump (your serve: FEEL.jumpServe) from where its approach was taking it.
  hitPoints(matrix, face, strings, drawn, serve = false) {
    this.bedPoint(matrix, face, strings);
    drawn.copy(strings);
    if (drawn.y < BALL.radius) drawn.y = BALL.radius; // (never under the court: strings down at the court)
    const d = this.d;
    const dt = this.f[F_DT];
    if (d[6] < 2 || !(dt > 0)) return;
    const ex = d[0] + d[3] * dt;
    const ey = d[1] + d[4] * dt;
    const ez = d[2] + d[5] * dt;
    const jx = strings.x - ex;
    const jy = strings.y - ey;
    const jz = strings.z - ez;
    const j = Math.sqrt(jx * jx + jy * jy + jz * jz);
    const most = serve ? FEEL.jumpServe : FEEL.jump;
    if (j <= most) return;
    const k = most / j;
    drawn.x = ex + jx * k;
    drawn.y = ey + jy * k;
    drawn.z = ez + jz * k;
    if (drawn.y < BALL.radius) drawn.y = BALL.radius;
    this.counts.short = (this.counts.short || 0) + 1;
  }

  // Forget the offset (a hit, a new ball, nothing in play) and the drawn ball's history.
  reset() {
    this._clearOffset();
    this.d[6] = 0;
  }

  _clearOffset() {
    const f = this.f;
    for (let i = 0; i < 6; i++) f[F_OX + i] = 0;
    f[F_ON] = 0;
    f[F_FOUND] = 0;
    f[F_LAST] = -1;
  }

  // The offset into out (a Vector3: field writes).
  offset(out) {
    const f = this.f;
    out.x = f[F_OX];
    out.y = f[F_OX + 1];
    out.z = f[F_OX + 2];
    return out;
  }

  // One frame (presenter): `coming` the ball is one you could hit; game,
  // the racket (RacketRig), C Easy's contact table (with the coach's),
  // head (world), look (horizontal, unit), side (+1 right-handed); the
  // frame's step in this.f[2] (no double crosses the call). Returns true
  // while the drawn ball is offset (then offset(out) gives it).
  update(coming, game, racket, C, head, look, side) {
    const f = this.f;
    const dt = f[F_DT];
    f[F_FOUND] = 0;
    if (!(dt > 0)) return f[F_ON] > 0; // (paused: a no-op)
    if (coming && racket && racket.valid && C) this._forecast(game, racket, C, head, look, side);
    else f[F_WPREV] = -1;
    const st = game.ball.state;
    const v = st.velocity;
    // your own floating toss (or a ball hardly moving): the ball you stare at (FEEL.float*)
    f[F_FLOAT] = game.state === 'toss' || v.x * v.x + v.y * v.y + v.z * v.z < FEEL.floatSpeed * FEEL.floatSpeed ? 1 : 0;
    const float = f[F_FLOAT] > 0;
    // the frame in sub-steps of at most FEEL.subStep (the presenter clamps the frame to FEEL.maxDt, as the game does)
    const n = dt > FEEL.subStep ? Math.ceil(dt / FEEL.subStep - 1e-9) : 1;
    const h = dt / n;
    f[F_DT] = h;
    if (f[F_FOUND] > 0 && f[F_SC] <= (float ? FEEL.floatT : FEEL.engage)) {
      if (f[F_ON] < 1) this.counts.engaged++;
      f[F_ON] = 1;
      f[F_LAST] = game.time + f[F_SC];
      for (let i = 0; i < n; i++) {
        f[F_EL] = (i + 1) * h - dt; // (the sub-step's end, s after now: <= 0)
        f[F_V0] = f[F_VX];
        f[F_V0 + 1] = f[F_VX + 1];
        f[F_V0 + 2] = f[F_VX + 2];
        if (float) this._floatStep();
        else {
          // the lateral bound: FEEL.lateral, up to FEEL.lateralEnd in the last moments (the eye no longer follows the ball)
          const t = f[F_SC] - f[F_EL];
          const t0 = FEEL.endT[0];
          const t1 = FEEL.endT[1];
          f[F_ALAT] = t >= t0 ? FEEL.lateral : t <= t1 ? FEEL.lateralEnd : FEEL.lateralEnd + ((FEEL.lateral - FEEL.lateralEnd) * (t - t1)) / (t0 - t1);
          this._steer(st, game);
        }
        this._floor(st);
      }
    } else if (f[F_ON] > 0) {
      f[F_ALAT] = FEEL.lateral;
      for (let i = 0; i < n; i++) {
        f[F_EL] = (i + 1) * h - dt; // (the sub-step's end, s after now: <= 0)
        f[F_V0] = f[F_VX];
        f[F_V0 + 1] = f[F_VX + 1];
        f[F_V0 + 2] = f[F_VX + 2];
        if (float && game.time + f[F_EL] < f[F_LAST] + FEEL.floatHold) {
          // the float's contact vanished a moment: it holds (no out-back-out)
          f[F_VX] = 0;
          f[F_VX + 1] = 0;
          f[F_VX + 2] = 0;
        } else this._release(st);
        this._bounce(game, st);
        this._floor(st);
      }
      const o2 = f[F_OX] * f[F_OX] + f[F_OX + 1] * f[F_OX + 1] + f[F_OX + 2] * f[F_OX + 2];
      const v2 = f[F_VX] * f[F_VX] + f[F_VX + 1] * f[F_VX + 1] + f[F_VX + 2] * f[F_VX + 2];
      if (o2 < 1e-6 && v2 < 1e-4) {
        this._clearOffset(); // (not reset(): the drawn ball's history stays, the hit frame bounds its step by it)
        this.counts.released++;
      }
    }
    f[F_DT] = dt;
    f[F_EL] = 0;
    return f[F_ON] > 0;
  }

  // The racket carried on (its screw motion) to G[G_T] s from now: the angle
  // turned (S_PHI) and the angular speed then (S_WS).
  _phi() {
    const S = this.s;
    const sec = this.g[G_T];
    const w = S[S_W];
    const al = S[S_AL];
    const W = FEEL.maxOmega;
    let phi;
    let ws;
    if (al > 0 && w < W) {
      const t1 = (W - w) / al;
      if (sec <= t1) {
        phi = w * sec + 0.5 * al * sec * sec;
        ws = w + al * sec;
      } else {
        phi = w * t1 + 0.5 * al * t1 * t1 + W * (sec - t1);
        ws = W;
      }
    } else if (al < 0) {
      const t0 = w / -al;
      const u = sec < t0 ? sec : t0;
      phi = w * u + 0.5 * al * u * u;
      ws = w + al * u;
    } else {
      phi = w * sec;
      ws = w;
    }
    S[S_PHI] = phi;
    S[S_WS] = ws;
  }

  // The ball G[G_B] s from now (the past: back along its present flight)
  // into G[G_BX..]; false when it is not known (under the court).
  _ballAt(game, st) {
    const G = this.g;
    const sec = G[G_B];
    if (G[G_OWN] > 0 || sec <= 0) {
      const a = G[G_ACC] > 0;
      const hh = a ? 0.5 * sec * sec : 0;
      G[G_BX] = st.position.x + st.velocity.x * sec + (a ? _p.x * hh : 0);
      G[G_BX + 1] = st.position.y + st.velocity.y * sec + (a ? _p.y * hh : 0);
      G[G_BX + 2] = st.position.z + st.velocity.z * sec + (a ? _p.z * hh : 0);
      return G[G_BX + 1] > 0.03;
    }
    FUTURE_T[0] = game.time + sec;
    if (!game.ballFutureBuffered(_b)) return false;
    G[G_BX] = _b.x;
    G[G_BX + 1] = _b.y;
    G[G_BX + 2] = _b.z;
    return true;
  }

  // Easy's zone gap for the ball in G[G_BX..] and the racket in this._q
  // (easyHit.js _gap: hand -> zone end, shoulder -> hand; heights count
  // C.vertical) into G[G_GAP], its hand / racket part into G[G_G1].
  _zoneGap(C) {
    const G = this.g;
    const Q = this._q;
    const ky = C.vertical;
    const ax0 = Q[0];
    const ay0 = Q[1] * ky;
    const az0 = Q[2];
    const px = G[G_BX];
    const py = G[G_BX + 1] * ky;
    const pz = G[G_BX + 2];
    let ex = Q[3] - ax0;
    let ey = Q[4] * ky - ay0;
    let ez = Q[5] - az0;
    let l2 = ex * ex + ey * ey + ez * ez;
    let u = l2 > 1e-12 ? ((px - ax0) * ex + (py - ay0) * ey + (pz - az0) * ez) / l2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    let gx = px - (ax0 + u * ex);
    let gy = py - (ay0 + u * ey);
    let gz = pz - (az0 + u * ez);
    const g1 = Math.sqrt(gx * gx + gy * gy + gz * gz) - (C.handR + (C.headR - C.handR) * u);
    const shx = G[G_SH];
    const shy = G[G_SH + 1] * ky;
    const shz = G[G_SH + 2];
    ex = ax0 - shx;
    ey = ay0 - shy;
    ez = az0 - shz;
    l2 = ex * ex + ey * ey + ez * ez;
    u = l2 > 1e-12 ? ((px - shx) * ex + (py - shy) * ey + (pz - shz) * ez) / l2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    gx = px - (shx + u * ex);
    gy = py - (shy + u * ey);
    gz = pz - (shz + u * ez);
    const g2 = Math.sqrt(gx * gx + gy * gy + gz * gz) - C.armR;
    G[G_GAP] = g1 < g2 ? g1 : g2;
    G[G_G1] = g1;
  }

  // The ball (G[G_BX..]) to the carried head centre (m), into G[G_HD].
  _headDist() {
    const G = this.g;
    const Q = this._q;
    const dx = G[G_BX] - Q[6];
    const dy = G[G_BX + 1] - Q[7];
    const dz = G[G_BX + 2] - Q[8];
    G[G_HD] = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  // Easy's zone test (easyHit.js test: the zone, its window, an early
  // swing's wait, the follow-through, a block) run on the racket carried on
  // and the ball's future: F_FOUND, F_SC (the contact), F_TD (the frame
  // that shows it), F_M (the miss vector then: the strings as that frame
  // draws them, less the ball on its way in).
  _forecast(game, racket, C, head, look, side) {
    const f = this.f;
    const S = this.s;
    const R = this._r;
    const Q = this._q;
    const G = this.g;
    const dt = f[F_DT];
    const now = game.time;
    const pose = racket.pose;
    const O = pose.position;
    const w = racket.angularVelocity;
    const v = racket.linearVelocity;
    // the screw motion
    const wl = Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z);
    const al0 = f[F_WPREV] >= 0 && now > f[F_TPREV] ? (wl - f[F_WPREV]) / (now - f[F_TPREV]) : 0;
    f[F_WPREV] = wl;
    f[F_TPREV] = now;
    S[S_W] = wl;
    S[S_AL] = al0 < FEEL.alpha[0] ? FEEL.alpha[0] : al0 > FEEL.alpha[1] ? FEEL.alpha[1] : al0;
    G[G_PURE] = wl < 1e-3 ? 1 : 0;
    G[G_VX] = v.x;
    G[G_VX + 1] = v.y;
    G[G_VX + 2] = v.z;
    if (wl >= 1e-3) {
      const ax = w.x / wl;
      const ay = w.y / wl;
      const az = w.z / wl;
      S[S_AX] = ax;
      S[S_AX + 1] = ay;
      S[S_AX + 2] = az;
      // a point on the axis: O + (w x v) / |w|^2; the speed along it
      S[S_CX] = O.x + (w.y * v.z - w.z * v.y) / (wl * wl);
      S[S_CX + 1] = O.y + (w.z * v.x - w.x * v.z) / (wl * wl);
      S[S_CX + 2] = O.z + (w.x * v.y - w.y * v.x) / (wl * wl);
      S[S_VA] = ax * v.x + ay * v.y + az * v.z;
    }
    // the racket now: its axes and points (world)
    _a.set(0, 1, 0).applyQuaternion(pose.quaternion);
    R[12] = _a.x;
    R[13] = _a.y;
    R[14] = _a.z;
    _a.set(0, 0, 1).applyQuaternion(pose.quaternion);
    R[15] = _a.x;
    R[16] = _a.y;
    R[17] = _a.z;
    // 0..2 hand, 3..5 zone end, 6..8 head centre, 9..11 sweet spot (their heights on the racket through
    // a typed array: a double picked among several in a loop was boxed, 32 B a frame)
    const Y = this._y;
    const off = racket.trims && racket.trims.offsetMm ? racket.trims.offsetMm : 0;
    const hy = RACKET.gripOriginY - off * 0.001;
    Y[0] = hy < 0.02 ? 0.02 : hy > 0.19 ? 0.19 : hy;
    Y[1] = HEAD_CENTER_Y + C.tipOut;
    for (let i = 0; i < 4; i++) {
      R[i * 3] = O.x + R[12] * Y[i];
      R[i * 3 + 1] = O.y + R[13] * Y[i];
      R[i * 3 + 2] = O.z + R[14] * Y[i];
    }
    // the racket shoulder, as easyHit.js
    G[G_SH] = head.x - look.z * side * 0.18 - look.x * 0.05;
    G[G_SH + 1] = head.y - 0.25;
    G[G_SH + 2] = head.z + look.x * side * 0.18 - look.z * 0.05;
    const top = head.y + C.overHead;
    // the swing: the head's velocity relative to your body now (being carried is not a swing)
    racket.bodyHeadVelocity(_b);
    G[G_BV] = _b.x;
    G[G_BV + 1] = _b.y;
    G[G_BV + 2] = _b.z;
    const out = !!game._outBound;
    const toss = game.state === 'toss';
    // (a swing's follow-through still takes the ball: easyHit's `follow`)
    let hotEnd = game.easy && game.easy.swinging ? game.easy._hotUntil - now : -1; // (the field: a getter returning a double boxes it)
    const speed0 = Math.sqrt(_b.x * _b.x + _b.y * _b.y + _b.z * _b.z);
    const blockable = !toss && !out && !!C.block;
    // a ball nowhere near
    const st = game.ball.state;
    const vb = Math.sqrt(st.velocity.x * st.velocity.x + st.velocity.y * st.velocity.y + st.velocity.z * st.velocity.z);
    // (a coach's moved window: the strings up to COACH_REACH.snap further, a late swing's ball up to COACH_REACH.late: easyHit.js)
    const c0 = C.centre || 0;
    const snapLim = C.snap + (c0 !== 0 ? Math.min(Math.abs(c0) * vb, COACH_REACH.snap) : 0);
    const lateLim = C.late + (c0 < 0 ? Math.min(Math.abs(c0) * vb, COACH_REACH.late) : 0);
    const reach = 1.6 + snapLim + vb * (FEEL.horizon + C.window + Math.abs(c0));
    const dx0 = st.position.x - R[6];
    const dy0 = st.position.y - R[7];
    const dz0 = st.position.z - R[8];
    if (dx0 * dx0 + dy0 * dy0 + dz0 * dz0 > reach * reach) return;
    this.counts.forecasts++;
    const float = !!(game._hang && game._hang.phase === 'float');
    G[G_OWN] = !game._futureOk || (game._hang && game._hang.phase !== 'off') ? 1 : 0;
    G[G_ACC] = float ? 0 : 1;
    game.ball.acceleration(_p);
    const h = FEEL.step;
    const n = Math.ceil(FEEL.horizon / h);
    const nw = Math.round(C.window / C.windowStep);
    let prev = Infinity; // the zone's gap at the last step
    let prevB = Infinity; // the block's
    let early = -1; // an early swing waits for the ball's closest approach until this (s from now)
    let dPrev = Infinity;
    let zs = -1; // (C.closest) the ball came into the zone at this step's time ...
    let dz = Infinity; // ... and the strings' distance at the last step
    let found = -1;
    for (let k = 1; k <= n && found < 0; k++) {
      const sec = k * h;
      G[G_T] = sec;
      G[G_B] = sec;
      if (!this._ballAt(game, st)) {
        if (prev <= 0 || prevB <= 0 || (early >= 0 && dPrev <= snapLim)) found = k - 1;
        break;
      }
      this._carry();
      const by = G[G_BX + 1];
      const takeable = by >= C.minY && by <= top && G[G_BX + 2] - head.z <= C.behind;
      // an early swing's wait (easyHit: after the zone and its window): the ball's closest approach to the head
      let ew = false;
      if (early >= 0) {
        this._headDist();
        const d = G[G_HD];
        if (!takeable || sec > early) early = -1; // (not takeable, or the wait is over: easyHit lets it go)
        else if (d > dPrev && dPrev <= snapLim) ew = true;
        dPrev = d;
      }
      if (!takeable) {
        if (prev <= 0 || prevB <= 0) found = k - 1; // about to leave the zone's reach: easyHit takes it now
        prev = prevB = Infinity;
        continue;
      }
      // a swing then (the head's body velocity carried on), or its follow-through
      this._turn();
      const sp = Math.sqrt(Q[18] * Q[18] + Q[19] * Q[19] + Q[20] * Q[20]);
      let swingNow = sp >= (toss && C.tossMinSwing !== undefined ? C.tossMinSwing : C.minSwing) && Q[20] <= C.backward * sp && (!out || (sp >= C.deliberate && -Q[20] >= 0.5 * sp));
      if (swingNow && toss && C.tossClosing !== undefined) {
        // (your own toss: a head not moving away from it: easyHit.js C.tossClosing)
        const tx = G[G_BX] - Q[6];
        const ty = G[G_BX + 1] - Q[7];
        const tz = G[G_BX + 2] - Q[8];
        swingNow = tx * Q[18] + ty * Q[19] + tz * Q[20] >= C.tossClosing * sp * Math.sqrt(tx * tx + ty * ty + tz * tz);
      }
      if (swingNow) hotEnd = sec + C.follow;
      const swinging = swingNow || (sec <= hotEnd && !out);
      if (swinging) {
        prevB = Infinity;
        this._zoneGap(C);
        let g = G[G_GAP];
        this._headDist();
        const ddd = G[G_HD];
        if (ddd > snapLim) g = Infinity;
        if (C.closest) {
          // (round 7: the ball in the zone is taken where the strings come nearest it, waiting at most C.wait)
          if (g <= 0) {
            if (zs < 0) {
              zs = sec;
              dz = Infinity;
            }
            if (ddd > dz || sec - zs >= (toss ? C.tossWait : C.wait) + dt) {
              found = ddd > dz ? k - 1 : k;
              break;
            }
            dz = ddd;
            prev = g;
            continue;
          }
          if (prev <= 0) {
            found = k - 1; // it left the zone: taken at its last moment in it
            break;
          }
          zs = -1;
          prev = g;
        } else {
          if (prev <= 0 && g >= prev) {
            found = k - 1;
            break;
          }
          prev = g;
          if (g <= 0) continue;
        }
        if (early < 0) {
          // the window: the ball a little earlier (a late swing) or later (an early one), nearest first
          const bx = G[G_BX];
          const bz = G[G_BX + 2];
          for (let j = c0 !== 0 ? 0 : 1; j <= nw && found < 0 && early < 0; j++) {
            for (let sg = -1; sg <= 1; sg += 2) {
              if (j === 0 && sg > 0) continue;
              const s = c0 + sg * j * C.windowStep;
              if (s > -1e-9 && s < 1e-9) continue;
              G[G_B] = sec + s;
              if (!this._ballAt(game, st)) continue;
              const wy = G[G_BX + 1];
              if (wy < C.minY || wy > top) continue;
              this._zoneGap(C);
              if (G[G_GAP] > 0) continue;
              // the ball where it really is then: takeable (a late one up to lateLim past you), the strings near enough
              if (bz - head.z > (s < 0 ? lateLim : C.behind) || ddd > snapLim) continue;
              // early and still closing (the ball's way toward the head): it waits for the closest approach
              const closing = (bx - Q[6]) * st.velocity.x + (by - Q[7]) * st.velocity.y + (bz - Q[8]) * st.velocity.z < 0;
              if (s < 0 || !closing) found = k; // late, or early and moving apart: taken now
              else {
                early = sec + s + dt;
                dPrev = ddd;
              }
              break;
            }
          }
          G[G_B] = sec;
          this._ballAt(game, st); // (the ball now again)
          if (found >= 0) break;
        }
      } else if (blockable && speed0 < C.minSwing && sp < C.minSwing) {
        // a block: the racket held out (its head above your hip or in front of you), the ball through
        // the grown hand / racket part of the zone, or near the head centre however it hangs
        prev = Infinity;
        const held = Q[7] >= head.y - C.hipBelowEyes || head.z - Q[8] >= C.inFront;
        this._headDist();
        let gb = G[G_HD] - C.blockStrings;
        if (held) {
          this._zoneGap(C);
          const g1 = G[G_G1] - C.blockGrow;
          if (g1 < gb) gb = g1;
        }
        if (prevB <= 0 && gb >= prevB) {
          found = k - 1;
          break;
        }
        prevB = gb;
      } else prev = prevB = Infinity;
      if (ew) found = k - 1;
    }
    if (found < 1) return;
    // the contact at found * h; the frame that shows it (the first frame end at or after it)
    const sc = found * h;
    let fr = Math.ceil(sc / dt - 1e-6);
    if (fr < 1) fr = 1;
    const td = FEEL.mid ? sc + 0.5 * dt : fr * dt;
    // the strings as that frame draws them: the sweet spot on the face leading the swing
    G[G_T] = td;
    G[G_B] = td;
    this._carry();
    this._turn();
    const lead = Q[18] * Q[15] + Q[19] * Q[16] + Q[20] * Q[17];
    // the ball then (on its way in: as if it had not been hit)
    if (!this._ballAt(game, st)) return;
    const bx = G[G_BX];
    const by = G[G_BX + 1];
    const bz = G[G_BX + 2];
    const face = lead > 0 ? 1 : lead < 0 ? -1 : (bx - Q[9]) * Q[15] + (by - Q[10]) * Q[16] + (bz - Q[11]) * Q[17] >= 0 ? 1 : -1;
    f[F_MX] = Q[9] + Q[15] * face * BED - bx;
    const sy = Q[10] + Q[16] * face * BED; // (the drawn ball never under the court: the strings low at the court, a mis-set floor)
    f[F_MX + 1] = (sy > BALL.radius ? sy : BALL.radius) - by;
    f[F_MX + 2] = Q[11] + Q[17] * face * BED - bz;
    f[F_SC] = sc;
    f[F_TD] = td;
    f[F_FOUND] = 1;
  }

  // The racket's points and axes carried on G[G_T] s (into this._q: 0..2
  // hand, 3..5 zone end, 6..8 head centre, 9..11 sweet spot, 12..14 Y,
  // 15..17 Z).
  _carry() {
    const R = this._r;
    const Q = this._q;
    const G = this.g;
    if (G[G_PURE] > 0) {
      const sec = G[G_T];
      for (let i = 0; i < 12; i += 3) {
        Q[i] = R[i] + G[G_VX] * sec;
        Q[i + 1] = R[i + 1] + G[G_VX + 1] * sec;
        Q[i + 2] = R[i + 2] + G[G_VX + 2] * sec;
      }
      for (let i = 12; i < 18; i++) Q[i] = R[i];
      return;
    }
    const S = this.s;
    this._phi();
    const phi = S[S_PHI];
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    const ax = S[S_AX];
    const ay = S[S_AX + 1];
    const az = S[S_AX + 2];
    const tr = (S[S_VA] * phi) / S[S_W];
    for (let i = 0; i < 18; i += 3) {
      const point = i < 12;
      const px = R[i] - (point ? S[S_CX] : 0);
      const py = R[i + 1] - (point ? S[S_CX + 1] : 0);
      const pz = R[i + 2] - (point ? S[S_CX + 2] : 0);
      // Rodrigues: p cos + (a x p) sin + a (a . p)(1 - cos)
      const d = (ax * px + ay * py + az * pz) * (1 - c);
      const rx = px * c + (ay * pz - az * py) * sn + ax * d;
      const ry = py * c + (az * px - ax * pz) * sn + ay * d;
      const rz = pz * c + (ax * py - ay * px) * sn + az * d;
      Q[i] = rx + (point ? S[S_CX] + ax * tr : 0);
      Q[i + 1] = ry + (point ? S[S_CX + 1] + ay * tr : 0);
      Q[i + 2] = rz + (point ? S[S_CX + 2] + az * tr : 0);
    }
  }

  // The head's body velocity of now (G[G_BV..]) turned by the racket's turn
  // so far (S_PHI, after _carry) and scaled by its spin then (into this._q 18..20).
  _turn() {
    const Q = this._q;
    const G = this.g;
    const vx = G[G_BV];
    const vy = G[G_BV + 1];
    const vz = G[G_BV + 2];
    if (G[G_PURE] > 0) {
      Q[18] = vx;
      Q[19] = vy;
      Q[20] = vz;
      return;
    }
    const S = this.s;
    const phi = S[S_PHI];
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    const ax = S[S_AX];
    const ay = S[S_AX + 1];
    const az = S[S_AX + 2];
    const k = S[S_W] > 1e-3 ? S[S_WS] / S[S_W] : 1;
    const d = (ax * vx + ay * vy + az * vz) * (1 - c);
    Q[18] = (vx * c + (ay * vz - az * vy) * sn + ax * d) * k;
    Q[19] = (vy * c + (az * vx - ax * vz) * sn + ay * d) * k;
    Q[20] = (vz * c + (ax * vy - ay * vx) * sn + az * d) * k;
  }

  // Steer the offset toward the miss vector at the frame that shows the hit
  // (the minimum-effort intercept, its free end speed: a(t) = 3 ZEM (tau -
  // t) / tau^3 over the step, exact when the step reaches the end), within
  // FEEL.lateral across the ball's motion and FEEL.along along it.
  _steer(st, game) {
    const f = this.f;
    const dt = f[F_DT];
    const td = f[F_TD] - f[F_EL];
    let tau = td > dt ? td : dt;
    let mx = f[F_MX];
    let my = f[F_MX + 1];
    let mz = f[F_MX + 2];
    // Before the bounce (still to come before the contact) the plan's end is
    // the bounce: there the offset has no vertical part and its horizontal
    // part is within FEEL.bounceY (toward the miss), whatever offset and
    // velocity it carries now (round 7 review: a limit on the target alone let
    // them carry the drawn bounce 0.2-0.3 m off the true one); after it, the
    // plan goes on to the miss.
    const L = game.landing;
    const now = game.time + f[F_EL];
    const pre = L && L.ready && now < L.bounceAt && L.bounceAt < game.time + f[F_SC];
    if (pre) {
      my = 0;
      const until = L.bounceAt - now; // s to the bounce
      tau = until > dt ? until : dt;
      const hz = Math.sqrt(mx * mx + mz * mz);
      const B = FEEL.bounceY * FEEL.bounceAim;
      if (hz > B) {
        const k = B / hz;
        mx *= k;
        mz *= k;
      }
    }
    const zx = mx - f[F_OX] - f[F_VX] * tau;
    const zy = my - f[F_OX + 1] - f[F_VX + 1] * tau;
    const zz = mz - f[F_OX + 2] - f[F_VX + 2] * tau;
    const lam = 3 / (tau * tau * tau);
    const kp = lam * (0.5 * tau * dt * dt - (dt * dt * dt) / 6); // the plan's displacement over the step, per unit ZEM
    const kv = lam * (tau * dt - 0.5 * dt * dt); // ... and its velocity change
    const P = this.p;
    P[0] = zx * kp;
    P[1] = zy * kp;
    P[2] = zz * kp;
    P[3] = zx * kv;
    P[4] = zy * kv;
    P[5] = zz * kv;
    this._apply(st);
  }

  // Your floating toss (FEEL.float*): the offset goes to the miss vector,
  // at most FEEL.floatMax of it, along a smoothstep over the last FEEL.floatT
  // s that reaches it at the frame showing the hit; it only grows (a forecast
  // that turns does not swing it out, back and out again).
  _floatStep() {
    const f = this.f;
    const h = f[F_DT];
    let mx = f[F_MX];
    let my = f[F_MX + 1];
    let mz = f[F_MX + 2];
    const ml = Math.sqrt(mx * mx + my * my + mz * mz);
    if (ml > FEEL.floatMax) {
      const k = FEEL.floatMax / ml;
      mx *= k;
      my *= k;
      mz *= k;
    }
    // the progress at the sub-step's end: 0 FEEL.floatT before the frame showing the hit, 1 there
    const w = FEEL.floatT + 0.5 * h;
    let u = 1 - (f[F_TD] - f[F_EL]) / w;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const p = u * u * (3 - 2 * u);
    let nx = mx * p;
    let ny = my * p;
    let nz = mz * p;
    const ox = f[F_OX];
    const oy = f[F_OX + 1];
    const oz = f[F_OX + 2];
    const o2 = ox * ox + oy * oy + oz * oz;
    const n2 = nx * nx + ny * ny + nz * nz;
    if (n2 < o2) {
      // never back toward the true ball while it comes onto the strings
      if (n2 > 1e-12) {
        const k = Math.sqrt(o2 / n2);
        nx *= k;
        ny *= k;
        nz *= k;
      } else {
        nx = ox;
        ny = oy;
        nz = oz;
      }
    }
    // there within FEEL.lateralEnd m/s^2 (a forecast that turns, the face that leads flipping: no kink)
    let dx = (nx - ox) / h - f[F_VX];
    let dy = (ny - oy) / h - f[F_VX + 1];
    let dz = (nz - oz) / h - f[F_VX + 2];
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const dm = FEEL.lateralEnd * h;
    if (dl > dm) {
      dx *= dm / dl;
      dy *= dm / dl;
      dz *= dm / dl;
    }
    f[F_VX] += dx;
    f[F_VX + 1] += dy;
    f[F_VX + 2] += dz;
    nx = ox + f[F_VX] * h;
    ny = oy + f[F_VX + 1] * h;
    nz = oz + f[F_VX + 2] * h;
    // (and never more than FEEL.floatMax off, never back toward the true ball)
    const q2 = nx * nx + ny * ny + nz * nz;
    const q = q2 < o2 ? Math.sqrt(o2) : q2 > FEEL.floatMax * FEEL.floatMax ? FEEL.floatMax : -1;
    if (q >= 0 && q2 > 1e-12) {
      const k = q / Math.sqrt(q2);
      nx *= k;
      ny *= k;
      nz *= k;
      f[F_VX] = (nx - ox) / h;
      f[F_VX + 1] = (ny - oy) / h;
      f[F_VX + 2] = (nz - oz) / h;
    }
    f[F_OX] = nx;
    f[F_OX + 1] = ny;
    f[F_OX + 2] = nz;
  }

  // Easing back (no contact ahead) while the ball's bounce is still ahead:
  // the drawn ball lands within FEEL.bounceY of the true one (the bounce
  // mark, Hawk-Eye, the line call agree with what you watched). Where the
  // critically damped ease will have it at the bounce is kept within that by
  // a change of its velocity, within what the sub-step left of
  // FEEL.lateralEnd (begun as soon as it would land further, the correction
  // is small); with the bounce before the next sub-step, by moving it at most
  // FEEL.bounceStep. (Steering, the plan itself ends at the bounce: _steer.)
  _bounce(game, st) {
    const f = this.f;
    const h = f[F_DT];
    const L = game.landing;
    const t0 = game.time + f[F_EL]; // (the sub-step's end)
    let until = L && L.ready ? L.bounceAt - t0 : -1;
    if (!(until >= 0) && f[F_FLOAT] < 1) {
      // (no prediction of it: a later bounce, a ball the landing prediction has not reached) its flight, in a vacuum
      const vy = st.velocity.y;
      const y = st.position.y - BALL.radius;
      if (y >= 0) until = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * y)) / GRAVITY - f[F_EL];
    }
    if (!(until >= 0) || (f[F_FOUND] > 0 && until >= f[F_SC] - f[F_EL])) return;
    const B = FEEL.bounceY;
    // where the ease will have it then: (o + (v + k o) t) e^-kt (g: its sensitivity to a change of velocity)
    const g = until * Math.exp(-FEEL.release * until);
    const c0 = until > 1e-9 ? g / until + FEEL.release * g : 1;
    const px = f[F_OX] * c0 + f[F_VX] * g;
    const py = f[F_OX + 1] * c0 + f[F_VX + 1] * g;
    const pz = f[F_OX + 2] * c0 + f[F_VX + 2] * g;
    const pl = Math.sqrt(px * px + py * py + pz * pz);
    if (pl <= B) return;
    const k = 1 - B / pl;
    this.counts.bounceCuts++;
    if (until <= h || g < 1e-4) {
      // the bounce before the next sub-step: the offset itself, a little (never a jump: a big offset
      // easing back that the correction could not bring in lands further, on its way back)
      const c = pl * k > FEEL.bounceStep ? FEEL.bounceStep / pl : k;
      f[F_OX] -= px * c;
      f[F_OX + 1] -= py * c;
      f[F_OX + 2] -= pz * c;
      return;
    }
    let dx = (-px * k) / g;
    let dy = (-py * k) / g;
    let dz = (-pz * k) / g;
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // (what the sub-step's own change of velocity left of FEEL.lateralEnd)
    const ux = f[F_VX] - f[F_V0];
    const uy = f[F_VX + 1] - f[F_V0 + 1];
    const uz = f[F_VX + 2] - f[F_V0 + 2];
    const used = Math.sqrt(ux * ux + uy * uy + uz * uz);
    const dm = FEEL.lateralEnd * h - used;
    if (!(dm > 0)) return;
    if (dl > dm) {
      dx *= dm / dl;
      dy *= dm / dl;
      dz *= dm / dl;
    }
    f[F_VX] += dx;
    f[F_VX + 1] += dy;
    f[F_VX + 2] += dz;
  }

  // The drawn ball never under the court: its centre at least a ball's radius up.
  _floor(st) {
    const f = this.f;
    const y = st.position.y + f[F_OX + 1];
    if (y < BALL.radius) {
      f[F_OX + 1] = BALL.radius - st.position.y;
      if (f[F_VX + 1] < 0) f[F_VX + 1] = 0;
    }
  }

  // No contact ahead: ease the offset back to nothing (critically damped), within the same bounds.
  _release(st) {
    const f = this.f;
    const dt = f[F_DT];
    const k = FEEL.release;
    const ax = -k * k * f[F_OX] - 2 * k * f[F_VX];
    const ay = -k * k * f[F_OX + 1] - 2 * k * f[F_VX + 1];
    const az = -k * k * f[F_OX + 2] - 2 * k * f[F_VX + 2];
    const h = 0.5 * dt * dt;
    const P = this.p;
    P[0] = ax * h;
    P[1] = ay * h;
    P[2] = az * h;
    P[3] = ax * dt;
    P[4] = ay * dt;
    P[5] = az * dt;
    this._apply(st);
  }

  // Move the offset by the plan's step (this.p: 0..2 its displacement beyond
  // o's own coasting, 3..5 its velocity change), the acceleration it means
  // kept within the bounds across and along the ball's motion.
  _apply(st) {
    const P = this.p;
    const dpx = P[0];
    const dpy = P[1];
    const dpz = P[2];
    const dvx = P[3];
    const dvy = P[4];
    const dvz = P[5];
    const f = this.f;
    const dt = f[F_DT];
    const v = st.velocity;
    const vl = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    // the acceleration over the step (2 dp / dt^2), along and across the ball's way
    const s = 2 / (dt * dt);
    let ax = dpx * s;
    let ay = dpy * s;
    let az = dpz * s;
    let k = 1;
    if (vl > 0.5) {
      const ux = v.x / vl;
      const uy = v.y / vl;
      const uz = v.z / vl;
      const along = ax * ux + ay * uy + az * uz;
      const lx = ax - along * ux;
      const ly = ay - along * uy;
      const lz = az - along * uz;
      const lat = Math.sqrt(lx * lx + ly * ly + lz * lz);
      const al = along < 0 ? -along : along;
      const L = f[F_ALAT];
      if (lat > L) k = L / lat;
      if (al * k > FEEL.along) k = FEEL.along / al;
    } else {
      // a ball hardly moving (the floating toss): every way is across
      const a = Math.sqrt(ax * ax + ay * ay + az * az);
      if (a > f[F_ALAT]) k = f[F_ALAT] / a;
    }
    ax = dvx * k;
    ay = dvy * k;
    az = dvz * k;
    f[F_OX] += f[F_VX] * dt + dpx * k;
    f[F_OX + 1] += f[F_VX + 1] * dt + dpy * k;
    f[F_OX + 2] += f[F_VX + 2] * dt + dpz * k;
    f[F_VX] += ax;
    f[F_VX + 1] += ay;
    f[F_VX + 2] += az;
  }
}

export const FEEL_SLOTS = Object.freeze({ dt: F_DT, found: F_FOUND, sc: F_SC, td: F_TD, mx: F_MX, on: F_ON, ox: F_OX, vx: F_VX, alat: F_ALAT, float: F_FLOAT, last: F_LAST });

// The strings' contact point as the racket at `matrix` draws it: the sweet
// spot on `face`'s side (+1: +Z), the ball's centre off the strings; into out.
// (The presenter's hit frame: the ball is drawn there.)
export function stringsPoint(matrix, face, out) {
  out.x = 0;
  out.y = SWEET_SPOT_Y;
  out.z = face < 0 ? -BED : BED;
  return out.applyMatrix4(matrix);
}

const _look = new THREE.Vector3();
const _lq = new THREE.Vector3();

// Is the offset for this game at all? Easy, a person playing (Assisted's
// contact is a real sweep: the ball is at the strings already, see the report).
export const feelApplies = (game) => !!(game && game.nearIsHuman && game.assistCfg && game.assistCfg.contact && game.assistCfg.contact.zone);

// The presenter's frame (its step already in feel.f[FEEL_SLOTS.dt]): a ball
// you could hit coming on Easy (an opponent's ball or a feed, your floating
// toss), the forecast and the offset. Returns true while the drawn ball is
// offset (feel.offset(out)).
export function feelStep(feel, game, humanInput) {
  const coming =
    feelApplies(game) &&
    game.ballInPlay &&
    game.ballHeld === null &&
    !!game.ball.active &&
    ((game.state === 'live' && game.lastHitBy !== NEAR) ||
      // your own toss once Easy may take it (game.js _easyContact: floating, or near the top of its rise)
      (game.state === 'toss' && game.server === NEAR && !!game._hang && (game._hang.phase === 'float' || (game._hang.phase === 'rise' && game.stateTime > 0.25 && game.ball.state.velocity.y < 1))));
  let C = null;
  if (coming) {
    const base = game.assistCfg.contact;
    C = game.state === 'live' && game.coachActive ? game.coach.contactCfg(base) : base; // (your own toss: the Play style's, as the game)
  }
  // where you look (horizontal), for the racket shoulder
  _look.x = 0;
  _look.y = 0;
  _look.z = -1;
  const hq = humanInput && humanInput.head ? humanInput.head.quaternion : null;
  if (hq) {
    _lq.x = 0;
    _lq.y = 0;
    _lq.z = -1;
    _lq.applyQuaternion(hq);
    const l2 = _lq.x * _lq.x + _lq.z * _lq.z;
    if (l2 > 1e-4) {
      const l = Math.sqrt(l2);
      _look.x = _lq.x / l;
      _look.z = _lq.z / l;
    }
  }
  if (!coming && feel.f[F_ON] < 1) {
    feel.f[F_WPREV] = -1;
    return false;
  }
  return feel.update(coming, game, game.racket, C, game.headWorld, _look, game.hand === 'left' ? -1 : 1);
}
