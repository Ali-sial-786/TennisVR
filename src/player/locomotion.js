// Thumbstick locomotion for a tennis player: run to the ball, turn, stay on
// your side of the net.
//
// The XR camera is a child of `rig`. Locomotion moves and yaws the rig; the
// player's real head motion inside the rig is given each frame as
// `headLocal` (head position in rig space) and `headYaw` (head yaw in rig
// space), both straight from the XR viewer pose.
//
// Yaw convention (same as three.js rotation.y): a rotation about +y, and an
// object with yaw 0 faces -z (the human faces the net at yaw 0).
//   forward(yaw) = (-sin yaw, 0, -cos yaw)    right(yaw) = (cos yaw, 0, -sin yaw)
// Positive yaw turns LEFT (counter-clockwise seen from above).
// NOTE: src/character/strokeSpec.js uses a different body convention
// (yaw 0 faces +z); convert with bodyYaw = headYaw + PI.
//
// Movement model: the stick sets a target velocity (analog: a gentle tilt is a
// walk, full tilt a run of 4 m/s at Move speed 100 %); the actual velocity
// chases it at 40 m/s^2 either way (round 8: ~0.1 s to full speed or to a
// stop). Seen from the inner ear a stick move is a short acceleration, then
// none: a long ramp is a long stretch of visual acceleration the body does
// not feel, the main trigger of vection sickness, so the ramps are as short as
// they can be without a visible jolt, and the top speed is about what most VR
// users tolerate (it was 6.5 m/s with 0.3 s ramps: the Move speed setting
// still reaches that at its top). SPRINT_LOCOMOTION is the old profile:
// RobotHuman plans its runs with it. No vertical motion, roll or pitch ever:
// the rig only translates in x/z and yaws.
//
// Which way is "forward" (input.moveYaw, from HumanShell's moveDir): the head's
// look (the default before round 8), the off-hand controller's point, or the
// court (round 8's default, courtYaw below): the court axis nearest the
// rig's own yaw, so after a spawn stick-forward runs at the net and stick-x
// along the baseline whatever you look at, and after snap turns it follows
// the room's forward in 90 degree steps.
//
// `accel` (m/s^2): how hard the rig's velocity changed this frame (the
// comfort vignette closes in on it; 0 across a jump).
// Turning rotates about the HEAD, so the world swings around you instead of
// moving you sideways.
//
// Bounds: the stick can't carry the head past the walls, the net or the serve
// line, but the rig NEVER pushes back against your own body. If you lean or
// step over a bound physically (a server stepping into the court, a lunge at
// the net), the world stays put and only further stick motion that way is
// blocked; pulling the stick back inward still works. Pushing the rig against
// a physical step would slide the whole world with your head (the classic
// cause of VR sickness) and would also drag the racket mid-swing.
//
// update() allocates nothing (no Math.hypot: V8 boxes its arguments).
import * as THREE from 'three';
import { BOUNDS } from '../core/constants.js';

export const WALL_MARGIN = 0.4;
export const NET_MARGIN = 0.35;

export const DEFAULT_LOCOMOTION = Object.freeze({
  moveSpeed: 1, // multiplier (UI setting 0.6-1.6: 2.4-6.4 m/s)
  maxSpeed: 4.0, // m/s at full tilt and moveSpeed 1 (round 8; was 6.5)
  accel: 40, // m/s^2 toward a faster target velocity (round 8: ~0.1 s to full speed; was 22)
  brake: 40, // m/s^2 when slowing down / stopping (was 30)
  stickCurve: 1.4, // speed = maxSpeed * tilt^curve (1 = linear)
  turnMode: 'smooth', // 'snap' | 'smooth' (the owner's playtest: smooth is the default; it was 'snap')
  snapDeg: 45,
  snapThreshold: 0.6, // stick |x| to fire a snap
  snapRearm: 0.3, // stick |x| must fall below this before the next snap
  smoothTurnDegPerSec: 120, // at full tilt
  smoothTurnCurve: 1.5, // rate = full rate * tilt^curve: a small tilt turns you slowly
  smoothTurnIn: 0.18, // s from standing to the full rate, and ...
  smoothTurnOut: 0.12, // ... back to none: a turn starts and stops as a body does, not at once
  driftAccel: 5, // m/s^2: the recovery drift's gentle start (see update: input.drift)
});

// The stick before round 8 (6.5 m/s, 0.3 s ramps): RobotHuman's legs (its
// runs are planned at 5.2 m/s, and the pinned fingerprints of its play in
// test/assist.test.js were measured with them).
export const SPRINT_LOCOMOTION = Object.freeze({ maxSpeed: 6.5, accel: 22, brake: 30 });

// The court's forward for the stick (moveDir 'court', see the header): the
// multiple of 90 degrees nearest the rig's yaw, kept until the rig is more
// than `hyst` past the half-way (so a 45 degree snap does not flip it back
// and forth). prev: the last result (NaN: none). ref (round 8 integration):
// the rig's yaw less the court yaw the last spawn faced you to (HumanShell),
// taken off first (an argument, not a subtraction by the caller: nothing boxed a frame).
export const COURT_YAW_HYST = (10 * Math.PI) / 180;
export function courtYaw(rigYaw, prev = NaN, ref = 0) {
  rigYaw -= ref;
  const q = Math.PI / 2;
  if (Number.isFinite(prev)) {
    let d = rigYaw - prev;
    d = d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
    if (Math.abs(d) <= q / 2 + COURT_YAW_HYST) return prev;
  }
  return wrapAngle(q * Math.round(rigYaw / q)) + 0; // (+ 0: never -0)
}
// The same on a Float64Array [rigYaw, prev (in: the last result, out: the
// new one), ref] (round 8 integration: a call per frame with doubles boxed
// them, 16-38 B a frame whenever the rig's yaw was not 0, i.e. always in a headset).
export function courtYawInto(st) {
  const q = Math.PI / 2;
  const y = st[0] - st[2];
  const prev = st[1];
  if (prev === prev) {
    let d = y - prev;
    d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
    if (Math.abs(d) <= q / 2 + COURT_YAW_HYST) return;
  }
  let r = q * Math.round(y / q);
  r -= 2 * Math.PI * Math.round(r / (2 * Math.PI));
  st[1] = r;
}

// Auto-move's speed profile (src/game/humanShell.js, round 5b): a rest-to-rest S-curve (jerk-limited: the
// acceleration ramps, holds, ramps down; a cruise when there is room; the
// mirror to a stop), the time-optimal one for its limits, stretched by k >= 1
// (speed / k, acceleration / k^2, jerk / k^3: gentler) when the ball leaves
// the time. sCurve() fills P (a Float64Array(16): 7 segment durations, 7
// jerks, the total time, the distance) and returns its time; sAt() its
// distance, speed and acceleration at t into OUT. No allocation.
const S_OUT = new Float64Array(3);
export function sCurve(P, d, V, A, J, k = 1) {
  for (let i = 0; i < 16; i++) P[i] = 0;
  if (!(d > 1e-6)) return 0;
  let v = V;
  let tj = v * J >= A * A ? A / J : Math.sqrt(v / J);
  let ta = v * J >= A * A ? v / A - A / J : 0;
  let tv = 0;
  const da = (v * (2 * tj + ta)) / 2;
  if (2 * da <= d) tv = (d - 2 * da) / v;
  else {
    // no cruise: the top speed that covers d
    v = (A / 2) * (-A / J + Math.sqrt((A / J) * (A / J) + (4 * d) / A));
    if (v * J < A * A) v = Math.pow((d * Math.sqrt(J)) / 2, 2 / 3);
    tj = v * J >= A * A ? A / J : Math.sqrt(v / J);
    ta = v * J >= A * A ? v / A - A / J : 0;
  }
  const j = J / (k * k * k);
  P[0] = P[2] = P[4] = P[6] = tj * k;
  P[1] = P[5] = ta * k;
  P[3] = tv * k;
  P[7] = j;
  P[9] = -j;
  P[11] = -j;
  P[13] = j;
  P[14] = (4 * tj + 2 * ta + tv) * k;
  P[15] = d;
  return P[14];
}
export function sAt(P, t) {
  let p = 0;
  let v = 0;
  let a = 0;
  for (let i = 0; i < 7; i++) {
    const T = P[i];
    const j = P[7 + i];
    const u = t < T ? (t > 0 ? t : 0) : T;
    p += v * u + (a * u * u) / 2 + (j * u * u * u) / 6;
    v += a * u + (j * u * u) / 2;
    a += j * u;
    t -= T;
    if (t <= 0) break;
  }
  S_OUT[0] = t > 0 ? P[15] : p;
  S_OUT[1] = t > 0 ? 0 : v;
  S_OUT[2] = t > 0 ? 0 : a;
  return S_OUT;
}

// The distance a time-optimal S-curve with these limits covers in t s (the
// comfortable spot's reach, game.js). No allocation.
const _sReach = new Float64Array(16);
export function sReach(t, V, A, J) {
  if (!(t > 0)) return 0;
  let lo = 0;
  let hi = V * t;
  for (let i = 0; i < 14; i++) {
    const m = 0.5 * (lo + hi);
    if (sCurve(_sReach, m, V, A, J, 1) <= t) lo = m;
    else hi = m;
  }
  return lo;
}

export const forwardOfYaw = (yaw, out = new THREE.Vector3()) => out.set(-Math.sin(yaw), 0, -Math.cos(yaw));
export const rightOfYaw = (yaw, out = new THREE.Vector3()) => out.set(Math.cos(yaw), 0, -Math.sin(yaw));
export const wrapAngle = (a) => {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
};

const _euler = new THREE.Euler();
// Yaw (this file's convention) of a head/controller orientation; robust when
// looking up or down.
export function yawFromQuaternion(q) {
  _euler.setFromQuaternion(q, 'YXZ');
  return _euler.y;
}

// Default limits for the human's head on the near half.
export function defaultBounds() {
  return { minX: -(BOUNDS.x - WALL_MARGIN), maxX: BOUNDS.x - WALL_MARGIN, minZ: NET_MARGIN, maxZ: BOUNDS.z - WALL_MARGIN };
}

// One axis of Locomotion._blockStick: the head was at `from` before the stick
// moved it to `to`. Returns where it may be.
function limitAxis(from, to, min, max) {
  if (to > max) return Math.max(max, Math.min(from, to));
  if (to < min) return Math.min(min, Math.max(from, to));
  return to;
}

const _h = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

export class Locomotion {
  constructor(rig, opts = {}) {
    this.rig = rig;
    this.settings = { ...DEFAULT_LOCOMOTION, ...opts };
    this.bounds = opts.bounds ? { ...opts.bounds } : defaultBounds();
    this.velocity = new THREE.Vector3(); // world, m/s (y always 0)
    this.speed = 0;
    this.isTurning = false; // smooth turn in progress this frame
    this.turnRate = 0; // rad/s now (smooth turn: it eases toward the stick's)
    this.snapped = 0; // signed radians of a snap turn made this frame (0 if none)
    this.drifting = false; // input.drift moved you this frame (the stick was idle)
    this.jumped = false; // rig moved discontinuously (snap or teleport) since the last update
    this.accel = 0; // m/s^2: the velocity's change this frame (see the header)
    this.headLocal = new THREE.Vector3(0, 1.6, 0);
    this.headYaw = 0;
    this._snapArmed = true;
    this._jumpPending = false;
    this._coast = false; // still carrying a drift's speed with the stick idle: ease out of it
  }

  get rigYaw() {
    return this.rig.rotation.y;
  }

  // input: { move:{x,y} (xr-standard, y<0 forward), turn:{x}, headYaw, headLocal,
  //          moveYaw (optional world yaw the stick's "forward" points along;
  //          default: where the head looks),
  //          drift (optional {x, z}: a world velocity to glide at while the
  //          stick is idle, e.g. the recovery to the ready position; reached
  //          with driftAccel, and any stick input overrides it at once),
  //          driftWorld (optional: the drift is planned in the world, so a
  //          turn does not turn the velocity it carries: Auto-move) }
  // opts:  { locked (serve motion: no stick movement, turning allowed), bounds,
  //          noTurn (round 5b: the turn stick is ignored this frame; a stick
  //          held through it must come back to the centre before it snaps) }
  update(dt, input = {}, opts = {}) {
    const s = this.settings;
    this.jumped = this._jumpPending;
    this._jumpPending = false;
    this.snapped = 0;
    this.isTurning = false;
    this.drifting = false;
    this.accel = 0;
    if (input.headLocal) this.headLocal.copy(input.headLocal);
    if (Number.isFinite(input.headYaw)) this.headYaw = input.headYaw;
    if (!(dt > 0)) return;
    const bounds = opts.bounds || this.bounds;

    // ---- turning (about the head)
    const tx = input.turn ? input.turn.x || 0 : 0;
    const keepV = !!input.driftWorld && !!input.drift; // (a world-planned glide is not turned with you)
    if (opts.noTurn) {
      // ignored (mid-swing, the ball close): never re-armed while held, so no snap the moment it ends
      if (Math.abs(tx) > s.snapRearm) this._snapArmed = false;
    } else if (s.turnMode === 'smooth') {
      this._snapArmed = true;
    } else {
      if (this._snapArmed && Math.abs(tx) > s.snapThreshold) {
        const d = -Math.sign(tx) * THREE.MathUtils.degToRad(s.snapDeg);
        this.rotateAboutHead(d, keepV);
        this.snapped = d;
        this.jumped = true;
        this._snapArmed = false;
      } else if (!this._snapArmed && Math.abs(tx) < s.snapRearm) this._snapArmed = true;
    }

    // the smooth turn: its rate runs after the stick's, so it comes in and dies away (ignored: it dies away too)
    if (s.turnMode === 'smooth' || this.turnRate !== 0) {
      const full = THREE.MathUtils.degToRad(s.smoothTurnDegPerSec);
      const a = Math.min(1, Math.abs(tx));
      const want = opts.noTurn || s.turnMode !== 'smooth' || a <= 0.05 ? 0 : -Math.sign(tx) * full * Math.pow(a, s.smoothTurnCurve);
      const r = this.turnRate;
      const dr = want - r;
      const step = (full * dt) / (want * r >= 0 && Math.abs(want) > Math.abs(r) ? s.smoothTurnIn : s.smoothTurnOut);
      const next = Math.abs(dr) <= step ? want : r + Math.sign(dr) * step;
      this.turnRate = next;
      if (r !== 0 || next !== 0) {
        this.rotateAboutHead(0.5 * (r + next) * dt, keepV);
        this.isTurning = true;
      }
    }

    // ---- target velocity from the stick, relative to where the head looks
    let tvx = 0;
    let tvz = 0;
    let drifting = false;
    const mv = input.move;
    if (!opts.locked && mv) {
      let mx = mv.x || 0;
      let my = -(mv.y || 0); // forward positive
      const m = Math.sqrt(mx * mx + my * my);
      if (m > 1e-4) {
        this._coast = false;
        const mag = Math.min(1, m);
        const sp = s.maxSpeed * s.moveSpeed * Math.pow(mag, s.stickCurve);
        mx /= m;
        my /= m;
        const yaw = Number.isFinite(input.moveYaw) ? input.moveYaw : this.headYawWorld();
        forwardOfYaw(yaw, _f);
        rightOfYaw(yaw, _r);
        tvx = (_r.x * mx + _f.x * my) * sp;
        tvz = (_r.z * mx + _f.z * my) * sp;
      } else if (input.drift) {
        tvx = input.drift.x;
        tvz = input.drift.z;
        drifting = true;
        this.drifting = true;
        this._coast = true;
      }
    } else this._coast = false;

    // ---- chase the target velocity with finite acceleration
    const v = this.velocity;
    const dvx = tvx - v.x;
    const dvz = tvz - v.z;
    const dv = Math.sqrt(dvx * dvx + dvz * dvz);
    if (dv > 0) {
      const slowing = tvx * tvx + tvz * tvz < v.x * v.x + v.z * v.z;
      // a drift that ends (the opponent hit, you are there) eases out at
      // 2 x driftAccel instead of the stick's hard brake
      const step = (slowing ? (this._coast ? 2 * s.driftAccel : s.brake) : drifting ? s.driftAccel : s.accel) * dt;
      const k = dv <= step ? 1 : step / dv;
      v.x += dvx * k;
      v.z += dvz * k;
      this.accel = (dv * k) / dt;
    }
    v.y = 0;
    // ---- move, but the stick can't carry the head out of bounds (see header)
    const h0 = this.headWorld(_h);
    const x0 = h0.x;
    const z0 = h0.z;
    this.rig.position.x += v.x * dt;
    this.rig.position.z += v.z * dt;
    this._blockStick(bounds, x0, z0);
    this.speed = Math.sqrt(v.x * v.x + v.z * v.z);
    if (this.speed === 0) this._coast = false;
  }

  // The stick moved the head from (x0, z0) to where it is now. Any part of
  // that motion that goes further out of bounds is undone (and the velocity
  // into the bound killed); a head that is already out because the player
  // stepped there physically is left exactly where it is.
  _blockStick(bounds, x0, z0) {
    const h = this.headWorld(_h);
    const v = this.velocity;
    const x = limitAxis(x0, h.x, bounds.minX, bounds.maxX);
    const z = limitAxis(z0, h.z, bounds.minZ, bounds.maxZ);
    if (x !== h.x) {
      this.rig.position.x += x - h.x;
      if (v.x * (h.x - x) > 0) v.x = 0;
    }
    if (z !== h.z) {
      this.rig.position.z += z - h.z;
      if (v.z * (h.z - z) > 0) v.z = 0;
    }
  }

  // Hard clamp: shift the rig so the head is inside `bounds` (kills velocity
  // into a wall). Not used per frame (see the header): for explicit
  // repositioning only.
  clampHead(bounds = this.bounds) {
    const h = this.headWorld(_h);
    const v = this.velocity;
    let dx = 0;
    let dz = 0;
    if (h.x > bounds.maxX) dx = bounds.maxX - h.x;
    else if (h.x < bounds.minX) dx = bounds.minX - h.x;
    if (h.z > bounds.maxZ) dz = bounds.maxZ - h.z;
    else if (h.z < bounds.minZ) dz = bounds.minZ - h.z;
    if (dx !== 0) {
      this.rig.position.x += dx;
      if (v.x * dx < 0) v.x = 0;
    }
    if (dz !== 0) {
      this.rig.position.z += dz;
      if (v.z * dz < 0) v.z = 0;
    }
    return dx !== 0 || dz !== 0;
  }

  // Rotate the rig by `delta` radians about the vertical line through the
  // head. The head's world position does not change; velocity turns with you
  // (unless keepVelocity: a world-planned glide).
  rotateAboutHead(delta, keepVelocity = false) {
    const h = this.headWorld(_h);
    const yaw = wrapAngle(this.rig.rotation.y + delta);
    this.rig.rotation.set(0, yaw, 0);
    this._placeHead(h.x, h.z, yaw);
    if (keepVelocity) return;
    const c = Math.cos(delta);
    const sn = Math.sin(delta);
    const v = this.velocity;
    const vx = v.x * c + v.z * sn;
    v.z = -v.x * sn + v.z * c;
    v.x = vx;
  }

  // Move the rig (and you) by (dx, dz) at once: Auto-move's blink. Like a
  // teleport it is a jump (the racket's and the toss's motion restart);
  // velocity is kept as it is (none: a blink happens standing still).
  shift(dx, dz) {
    this.rig.position.x += dx;
    this.rig.position.z += dz;
    this._jumpPending = true;
  }

  // Put the rig so the HEAD is at headTarget (x, z; y untouched — your real
  // height stays yours) facing `yaw` (this file's convention). Zeroes velocity.
  teleport(headTarget, yaw = this.headYawWorld()) {
    const rigYaw = wrapAngle(yaw - this.headYaw);
    this.rig.rotation.set(0, rigYaw, 0);
    this._placeHead(headTarget.x, headTarget.z, rigYaw);
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.turnRate = 0;
    this.jumped = true;
    this._jumpPending = true;
  }

  _placeHead(hx, hz, rigYaw) {
    const c = Math.cos(rigYaw);
    const sn = Math.sin(rigYaw);
    const lx = this.headLocal.x;
    const lz = this.headLocal.z;
    this.rig.position.x = hx - (lx * c + lz * sn);
    this.rig.position.z = hz - (-lx * sn + lz * c);
  }

  // Head position in the world (rig assumed yaw-only).
  headWorld(out = new THREE.Vector3()) {
    const yaw = this.rig.rotation.y;
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const l = this.headLocal;
    const p = this.rig.position;
    return out.set(p.x + l.x * c + l.z * sn, p.y + l.y, p.z - l.x * sn + l.z * c);
  }

  headYawWorld() {
    return wrapAngle(this.rig.rotation.y + this.headYaw);
  }

  // Horizontal unit vector the head looks along, in the world.
  headForward(out = new THREE.Vector3()) {
    return forwardOfYaw(this.headYawWorld(), out);
  }

  // Rig-space pose {position, quaternion} (e.g. XRInput grip) -> world pose.
  // Uses the rig's current transform (call after update()).
  poseToWorld(local, out) {
    const yaw = this.rig.rotation.y;
    _q.setFromAxisAngle(_up, yaw);
    out.position.copy(local.position).applyQuaternion(_q).add(this.rig.position);
    out.quaternion.copy(_q).multiply(local.quaternion);
    return out;
  }
}
