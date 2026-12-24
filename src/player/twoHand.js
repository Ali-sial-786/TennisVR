// Two-handed backhand: the off hand joins the racket hand on the handle.
//
// With the Backhand setting on Two-handed, putting the off-hand controller
// on the racket handle just above the racket hand (where a two-hander's top
// hand goes) makes the racket a two-handed racket until the off hand leaves
// it again:
//   - the racket is guided by both hands. Each controller gives its own
//     estimate of where the racket-hand grip is (the off hand's through the
//     relative pose of the two hands); the racket follows their average.
//     That relative pose is re-captured continuously with a slow time
//     constant (FOLLOW), a complementary filter: whatever the hands do
//     slowly (re-gripping, a controller sliding in the hand) stays the
//     racket hand's, only the fast part (tracking jitter, a wobbly wrist) is
//     averaged between two independently tracked controllers, so the face is
//     steadier. The swing speed comes from this fused motion (RacketRig
//     differentiates the fused pose), i.e. from both hands;
//   - the off hand is drawn wrapped round the handle above the racket hand
//     (presenter: a hand in the grip pose, see twoHandViewMatrix) instead of
//     at its controller, which cannot physically sit inside the racket hand's
//     controller.
// It lets go (blending back to the racket hand alone in RELEASE seconds)
// when the off hand moves away, loses tracking, or the two hands' relative
// pose changes faster than a grip allows (MAX_TWIST / MAX_SLIP: the hands
// came apart mid-swing), and never engages while the off hand holds the
// serve ball or the menu is open. Backhand on Automatic (the default since the
// feel pass) engages once the off hand has rested there (TWO_HAND.autoHold; sooner on the
// backhand side once it has: autoAgain);
// One-handed never does.
//
// Why not take the racket's direction from the line between the two hands
// (as two-handed VR weapons do): the hands are ~9 cm apart, and a Quest
// controller's ~1.5 mm position noise over 9 cm is ~1-2° of direction noise,
// several times its ~0.3° orientation noise. Averaging the two orientations
// is the steadier choice.
//
// update() and fuse() allocate nothing.
import * as THREE from 'three';

export const TWO_HAND = Object.freeze({
  above: 0.1, // m up the handle (toward the head) from the racket hand's palm to the off hand's
  on: 0.1, // m: the off hand's grip origin this close to that spot engages ...
  off: 0.17, // ... and it lets go beyond this
  engage: 0.08, // s to blend in
  release: 0.12, // s to blend out
  fuse: 0.5, // the off hand's weight in the fused racket pose at full engagement
  follow: 0.3, // s: time constant of the relative pose's re-capture
  maxTwist: 25, // deg the relative pose may turn away from the captured one before it lets go
  maxSlip: 0.08, // m it may slide before it lets go
  // (feel pass) Backhand on Automatic: the off hand must also rest on that spot this long, still against the racket
  // (within these of where it came to rest). A one-handed swing carries the racket past the off hand: 861 passes in
  // 27 h of scripted play, up to 0.46 s near the handle, but never still on it for more than 0.25 s.
  autoHold: 0.4, // s
  // (9 of 10 pass) once it has engaged in this session (a two-hander, then), on the backhand side only: half that
  autoAgain: 0.2, // s
  autoSlip: 0.03, // m
  autoTwist: 15, // deg
});

const DEG = Math.PI / 180;
const UPY = new THREE.Vector3(0, 1, 0);
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _r = new THREE.Vector3();
const _rq = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3(1, 1, 1);

// q toward r by t = _w[0] (in place), normalised linear: within the few
// degrees the two estimates differ (maxTwist at most), indistinguishable from
// a slerp. The weight goes through _w, not an argument: V8 boxes a double
// passed to a call it does not inline.
const _w = new Float64Array(1);
export const NLERP_W = _w; // the weight nlerp() reads (set NLERP_W[0], then call it)
export function nlerp(q, r) {
  const t = _w[0];
  const dot = q.x * r.x + q.y * r.y + q.z * r.z + q.w * r.w;
  const s = dot < 0 ? -1 : 1;
  const x = q.x + (s * r.x - q.x) * t;
  const y = q.y + (s * r.y - q.y) * t;
  const z = q.z + (s * r.z - q.z) * t;
  const w = q.w + (s * r.w - q.w) * t;
  const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  // the fields themselves: four doubles passed to set() are boxed when set()
  // is not inlined (64 B a frame, measured)
  q._x = x * l;
  q._y = y * l;
  q._z = z * l;
  q._w = w * l;
  q._onChangeCallback();
}

export class TwoHandGrip {
  constructor() {
    this.engaged = false; // the off hand is on the handle (the target of the blend)
    this.w = 0; // 0..1 blend of the two-handed racket in effect this frame
    this.engagements = 0;
    this.auto = false; // engage only after the off hand has rested on the handle (TWO_HAND.autoHold)
    this._restT = 0; // s it has
    this.known = false; // it has engaged that way in this session (TWO_HAND.autoAgain)
    this.backSide = false; // the racket hand is across the body, on the backhand side (HumanShell, each frame)
    this.relPos = new THREE.Vector3(); // the off grip in the racket grip's frame
    this.relQuat = new THREE.Quaternion();
    this.distance = Infinity; // off grip origin to the spot on the handle (m), last frame
  }

  reset() {
    this.engaged = false;
    this.w = 0;
    this._restT = 0;
  }

  // racket, off: world grip poses {position, quaternion} (null: untracked).
  // mountQuat: the racket's orientation in racket-grip space (RacketRig
  // mountQuaternion): the handle runs along its +Y. allowed: the setting is
  // Two-handed and nothing forbids it this frame.
  update(dt, racket, off, mountQuat, allowed) {
    const T = TWO_HAND;
    let want = false;
    if (allowed && racket && off) {
      // the spot on the handle above the racket hand
      _d.copy(UPY).applyQuaternion(mountQuat).applyQuaternion(racket.quaternion);
      _p.copy(racket.position).addScaledVector(_d, T.above);
      const dx = off.position.x - _p.x;
      const dy = off.position.y - _p.y;
      const dz = off.position.z - _p.z;
      this.distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      want = this.engaged ? this.distance < T.off : this.distance < T.on;
      // the relative pose now: off = racket * rel
      _qi.copy(racket.quaternion).invert();
      _r.subVectors(off.position, racket.position).applyQuaternion(_qi);
      _rq.multiplyQuaternions(_qi, off.quaternion);
      if (want && !this.engaged && this.auto) {
        // resting there? (relPos / relQuat hold where it came to rest)
        const rp = this.relPos;
        const rq = this.relQuat;
        const sx = _r.x - rp.x;
        const sy = _r.y - rp.y;
        const sz = _r.z - rp.z;
        const dot = _rq.x * rq.x + _rq.y * rq.y + _rq.z * rq.z + _rq.w * rq.w;
        if (this._restT > 0 && sx * sx + sy * sy + sz * sz <= T.autoSlip * T.autoSlip && 2 * Math.acos(Math.min(1, dot < 0 ? -dot : dot)) <= T.autoTwist * DEG) this._restT += dt;
        else {
          rp.copy(_r);
          rq.copy(_rq);
          this._restT = 1e-6;
        }
        want = this._restT >= (this.known && this.backSide ? T.autoAgain : T.autoHold) - 1e-6;
      } else if (!want) this._restT = 0;
      if (want && !this.engaged) {
        this._restT = 0;
        this.relPos.copy(_r);
        this.relQuat.copy(_rq);
        this.engagements++;
        if (this.auto) this.known = true;
      } else if (want) {
        // the hands came apart faster than any re-grip: let go
        const rp = this.relPos;
        const rq = this.relQuat;
        const dot = _rq.x * rq.x + _rq.y * rq.y + _rq.z * rq.z + _rq.w * rq.w;
        const twist = 2 * Math.acos(Math.min(1, dot < 0 ? -dot : dot));
        const sx = _r.x - rp.x;
        const sy = _r.y - rp.y;
        const sz = _r.z - rp.z;
        if (twist > T.maxTwist * DEG || sx * sx + sy * sy + sz * sz > T.maxSlip * T.maxSlip) want = false;
        else if (dt > 0) {
          // (blended in place: a double passed to lerp / slerp is boxed when V8 does not inline them)
          const k = 1 - Math.exp(-dt / T.follow);
          rp.x += sx * k;
          rp.y += sy * k;
          rp.z += sz * k;
          _w[0] = k;
          nlerp(rq, _rq);
        }
      }
    } else {
      this.distance = Infinity;
      this._restT = 0;
    }
    this.engaged = want;
    if (dt > 0) this.w = want ? Math.min(1, this.w + dt / T.engage) : Math.max(0, this.w - dt / T.release);
    // (nothing returned: a double returned from a call V8 does not inline is boxed; read this.w)
  }

  // The fused racket-hand grip pose (world) into out: the racket hand's own
  // and the one the off hand implies, weighted by fuse x w. Returns out.
  fuse(racket, off, out) {
    const k = TWO_HAND.fuse * this.w;
    if (!(k > 0) || !off) {
      out.position.copy(racket.position);
      out.quaternion.copy(racket.quaternion);
      return out;
    }
    // racket implied by the off hand: off * rel^-1
    _q.copy(this.relQuat).invert();
    _qi.multiplyQuaternions(off.quaternion, _q);
    _p.copy(this.relPos).applyQuaternion(_qi).negate().add(off.position);
    const a = racket.position;
    out.position.x = a.x + (_p.x - a.x) * k;
    out.position.y = a.y + (_p.y - a.y) * k;
    out.position.z = a.z + (_p.z - a.z) * k;
    out.quaternion.copy(racket.quaternion);
    const q = out.quaternion;
    _w[0] = k;
    nlerp(q, _qi);
    return out;
  }
}

// The off hand's view on the handle, in the RACKET frame: a hand in the grip
// pose, palm on the handle TWO_HAND.above up from the racket hand's, as the
// off hand holds a racket with its own palm-side face (the back face for the
// racket hand: a two-hander's top hand). handMount: hands.gripHandMount(off
// hand, {rollDeg: 0, offsetMm}) (its palm at the racket hand's palm height).
// Writes out = translate(0, above, 0) x handMount.
export function twoHandViewMatrix(handMount, out = new THREE.Matrix4()) {
  _m.compose(_p.set(0, TWO_HAND.above, 0), _q.identity(), _s);
  return out.multiplyMatrices(_m, handMount);
}
