// Controller and head state for one XR frame, read straight from WebXR.
//
// Everything here is in the XR *reference space*, which is also the local
// space of the locomotion rig (the camera's parent): three.js poses the XR
// camera inside its parent using the same reference space. To get world
// coordinates apply the rig transform (Locomotion.poseToWorld).
//
// WebXR "xr-standard" gamepad layout for Touch / Touch Plus:
//   buttons[0] trigger   buttons[1] squeeze (grip)   buttons[3] thumbstick press
//   buttons[4] A / X     buttons[5] B / Y            axes[2], axes[3] thumbstick
//   buttons[6] thumbrest (touch only, where the runtime reports it)
// `thumb` is true while the thumb touches the stick, A / X, B / Y or the
// thumbrest (the hands lay the thumb down on the controller then).
// Thumbstick y is NEGATIVE when pushed forward (we keep the raw sign; the
// locomotion maths handles it).
//
// The objects in `hands` are allocated once and reused every frame.
// `hands.left` / `hands.right` are null while that controller isn't connected;
// a connected controller whose pose is missing this frame has tracked=false
// and keeps its last known pose. Hand-tracking sources (src.hand, or any
// source without a gamepad: bare hands) are ignored but counted
// (handSources), and so are sources without a 'left'/'right' handedness. The input source
// list is re-read every frame, so controllers that connect, disconnect or
// swap mid-session are picked up on the next frame.
//
// Poses with `emulatedPosition` (the headset cameras lost the controller and
// the runtime is dead-reckoning it, e.g. the racket behind your back in the
// serve's trophy position) are used as they are, with `emulated` set: they
// are the runtime's best estimate, and dropping them would make the racket
// vanish in the middle of every serve.
//
// Real-headset robustness (round 5, docs/dev/reports/easy-mode.md):
//   - A source counts as a controller only when it has an xr-standard-like
//     gamepad, no `hand`, a 'tracked-pointer' target ray and no hand profile
//     ('generic-hand*', '*-hand'); when a runtime lists a controller and a
//     hand for the same side (Quest's multimodal input), the controller wins,
//     whatever the order of the list.
//   - Analog triggers and grips are read relative to where they rest: a worn
//     or sticky trigger that rests at 0.3-0.4 would otherwise never count as
//     let go (the serve toss and the menu would wait for a release that never
//     comes). `trigger` / `squeeze` are rescaled from the lowest value seen
//     (capped at REST_MAX, creeping back up slowly) to 1.
//   - Nothing here or downstream needs `touched` (some runtimes omit it): it
//     only lays the hand's thumb down (hands.js).
//
// update() allocates nothing itself (indexed loops; the XRPose objects the
// browser returns from getPose are its own).
import * as THREE from 'three';

export const BUTTON = Object.freeze({ trigger: 0, squeeze: 1, stick: 3, a: 4, b: 5 });
const KEYS = ['trigger', 'squeeze', 'a', 'b', 'stick'];
const SIDES = ['left', 'right'];

// Analog trigger/squeeze count as "down" above 0.55 and "up" below 0.35, so a
// half-held trigger doesn't chatter.
const ANALOG_DOWN = 0.55;
const ANALOG_UP = 0.35;
// Where an analog trigger / grip rests (see the header): the lowest value
// seen, at most REST_MAX, creeping up by REST_CREEP per frame toward the
// present value (a trigger that settles back after a sticky moment).
export const REST_MAX = 0.45;
const REST_CREEP = 0.0005;
const HAND_PROFILE = /(^|-)hand(-|$)/; // 'generic-hand', 'generic-hand-select-grasp', ...

// Is an input source a Touch-style controller (see the header)?
export function isController(src) {
  if (!src || src.hand || !src.gamepad) return false;
  if (src.targetRayMode && src.targetRayMode !== 'tracked-pointer') return false;
  const pr = src.profiles;
  if (pr) for (let i = 0; i < pr.length; i++) if (HAND_PROFILE.test(pr[i])) return false;
  return true;
}

// raw analog value -> 0..1 above its rest
const fromRest = (raw, rest) => (raw <= rest ? 0 : (raw - rest) / (1 - rest));

const _euler = new THREE.Euler();

const flags = () => ({ trigger: false, squeeze: false, a: false, b: false, stick: false });
const pose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), valid: false, emulated: false });

function makeHand(handedness) {
  return {
    handedness,
    tracked: false, // grip pose present this frame
    grip: pose(), // WebXR grip space (where the hand holds the controller)
    aim: pose(), // WebXR target-ray space (pointer)
    stick: { x: 0, y: 0 }, // dead-zoned, rescaled; y < 0 = pushed forward
    trigger: 0, // 0..1 above where it rests (see the header)
    squeeze: 0,
    rawTrigger: 0, // as the gamepad reports them
    rawSqueeze: 0,
    rest: { trigger: -1, squeeze: -1 }, // where they rest (-1: not seen yet)
    thumb: false, // the thumb rests on the stick, a face button or the thumbrest
    buttons: flags(), // held now (trigger/squeeze use hysteresis)
    pressed: flags(), // went down this frame
    released: flags(), // went up this frame
    source: null, // XRInputSource
    gamepad: null,
  };
}

function copyPose(xrPose, out) {
  const t = xrPose.transform;
  out.position.set(t.position.x, t.position.y, t.position.z);
  out.quaternion.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w);
  out.emulated = !!xrPose.emulatedPosition;
  out.valid = true;
}

// Radial dead zone with rescaling: output magnitude runs 0..1 over
// [deadZone, 1] of input so small tilts still give fine control.
export function applyDeadZone(x, y, deadZone, out) {
  const m = Math.sqrt(x * x + y * y);
  if (m <= deadZone || m === 0) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const s = Math.min(1, (m - deadZone) / (1 - deadZone)) / m;
  out.x = x * s;
  out.y = y * s;
  return out;
}

export class XRInput {
  constructor({ deadZone = 0.15 } = {}) {
    this.deadZone = deadZone;
    this._all = { left: makeHand('left'), right: makeHand('right') };
    this.hands = { left: null, right: null };
    this.head = { position: new THREE.Vector3(0, 1.6, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: false };
    this._seen = { left: false, right: false };
    this._next = flags();
    this._hq = { left: hapticQueue(), right: hapticQueue() }; // pulse patterns in progress
    this.handSources = 0; // bare-hand input sources this frame (ignored, but worth telling the player)
  }

  // Call once per XR frame (inside setAnimationLoop when `frame` is set).
  // refSpace: renderer.xr.getReferenceSpace().
  update(frame, refSpace) {
    this._seen.left = this._seen.right = false;
    this.handSources = 0;
    if (frame && refSpace) {
      // indexed loop: for..of would allocate an iterator every frame
      const sources = frame.session.inputSources;
      for (let i = 0; i < sources.length; i++) {
        const src = sources[i];
        if (!isController(src)) {
          // hand tracking (with the 'hand-tracking' feature src.hand is set;
          // without it Quest still lists bare hands, as gamepad-less (or
          // 'generic-hand' profile) pointers): not a controller, but counted
          // so ControllerWatch can tell the player to pick the controllers up
          if (src.hand || !src.gamepad || src.targetRayMode === 'tracked-pointer') this.handSources++;
          continue;
        }
        const side = src.handedness;
        if (side !== 'left' && side !== 'right') continue;
        if (this._seen[side]) continue; // (one controller per side: the first listed)
        this._seen[side] = true;
        this._readSource(frame, refSpace, src, this._all[side]);
      }
      const vp = frame.getViewerPose(refSpace);
      if (vp) {
        copyPose(vp, this.head);
        _euler.setFromQuaternion(this.head.quaternion, 'YXZ');
        this.head.yaw = _euler.y;
        this.head.tracked = true;
      } else this.head.tracked = false;
    } else this.head.tracked = false;

    for (let i = 0; i < 2; i++) {
      const side = SIDES[i];
      const h = this._all[side];
      if (this._seen[side]) {
        this.hands[side] = h;
      } else {
        if (this.hands[side]) this._clear(h);
        this.hands[side] = null;
        this._hq[side].n = 0;
      }
    }
    this._tickHaptics();
  }

  _readSource(frame, refSpace, src, h) {
    h.source = src;
    const gp = src.gamepad || null;
    h.gamepad = gp;

    const g = src.gripSpace ? frame.getPose(src.gripSpace, refSpace) : null;
    if (g) copyPose(g, h.grip);
    else h.grip.valid = false;
    const a = src.targetRaySpace ? frame.getPose(src.targetRaySpace, refSpace) : null;
    if (a) copyPose(a, h.aim);
    else h.aim.valid = false;
    h.tracked = !!g;

    let sx = 0;
    let sy = 0;
    let trig = 0;
    let sq = 0;
    let bA = false;
    let bB = false;
    let bS = false;
    let thumb = false;
    if (gp) {
      const ax = gp.axes || [];
      if (ax.length >= 4) (sx = ax[2] || 0), (sy = ax[3] || 0);
      else if (ax.length >= 2) (sx = ax[0] || 0), (sy = ax[1] || 0);
      const b = gp.buttons || [];
      trig = b[BUTTON.trigger] ? b[BUTTON.trigger].value || (b[BUTTON.trigger].pressed ? 1 : 0) : 0;
      sq = b[BUTTON.squeeze] ? b[BUTTON.squeeze].value || (b[BUTTON.squeeze].pressed ? 1 : 0) : 0;
      bS = !!b[BUTTON.stick]?.pressed;
      bA = !!b[BUTTON.a]?.pressed;
      bB = !!b[BUTTON.b]?.pressed;
      for (let i = 3; i <= 6 && i < b.length; i++) if (b[i] && (b[i].touched || b[i].pressed)) thumb = true;
    }
    applyDeadZone(sx, sy, this.deadZone, h.stick);
    // relative to where they rest (see the header)
    const r = h.rest;
    r.trigger = r.trigger < 0 ? Math.min(REST_MAX, trig) : Math.min(trig, REST_MAX, r.trigger + REST_CREEP);
    r.squeeze = r.squeeze < 0 ? Math.min(REST_MAX, sq) : Math.min(sq, REST_MAX, r.squeeze + REST_CREEP);
    h.rawTrigger = trig;
    h.rawSqueeze = sq;
    trig = fromRest(trig, r.trigger);
    sq = fromRest(sq, r.squeeze);
    h.trigger = trig;
    h.squeeze = sq;
    h.thumb = thumb;

    const held = h.buttons;
    const next = this._next;
    next.trigger = held.trigger ? trig > ANALOG_UP : trig > ANALOG_DOWN;
    next.squeeze = held.squeeze ? sq > ANALOG_UP : sq > ANALOG_DOWN;
    next.a = bA;
    next.b = bB;
    next.stick = bS;
    for (let i = 0; i < KEYS.length; i++) {
      const k = KEYS[i];
      h.pressed[k] = next[k] && !held[k];
      h.released[k] = !next[k] && held[k];
      held[k] = next[k];
    }
  }

  _clear(h) {
    h.tracked = false;
    h.grip.valid = h.aim.valid = false;
    h.stick.x = h.stick.y = 0;
    h.trigger = h.squeeze = 0;
    h.rawTrigger = h.rawSqueeze = 0;
    h.rest.trigger = h.rest.squeeze = -1;
    h.thumb = false;
    for (const k of KEYS) h.buttons[k] = h.pressed[k] = h.released[k] = false;
    h.source = null;
    h.gamepad = null;
  }

  // Haptic pulse on one controller. intensity 0..1, ms milliseconds.
  // pulses (optional): a pattern [delay ms, intensity, duration ms, ...]
  // (racketPhysics.impactHaptics); its first pulse plays now when its delay
  // is 0 and the rest from update(), frame-locked (a later pulse replaces
  // whatever that controller still plays, as the actuators do themselves; a
  // new pattern on a hand replaces the old one). Returns true if an actuator
  // accepted the first pulse; silently does nothing otherwise.
  pulse(hand, intensity, ms, pulses = null) {
    if (pulses && pulses.length >= 3) {
      const q = this._hq[hand];
      if (!q) return false;
      const t0 = now();
      const n = Math.min(HQ, Math.floor(pulses.length / 3));
      q.n = 0;
      let first = false;
      for (let k = 0; k < n; k++) {
        const delay = pulses[k * 3];
        if (k === 0 && delay <= 0) {
          first = this._fire(hand, pulses[1], pulses[2]);
          continue;
        }
        q.at[q.n] = t0 + delay;
        q.i[q.n] = pulses[k * 3 + 1];
        q.ms[q.n] = pulses[k * 3 + 2];
        q.n++;
      }
      return first;
    }
    return this._fire(hand, intensity, ms);
  }

  // Play the due pulses of the haptic patterns (called by update()).
  _tickHaptics() {
    let t = -1;
    for (let s = 0; s < 2; s++) {
      const q = this._hq[SIDES[s]];
      if (q.n === 0) continue;
      if (t < 0) t = now();
      let w = 0;
      for (let k = 0; k < q.n; k++) {
        if (q.at[k] <= t + 4) this._fire(SIDES[s], q.i[k], q.ms[k]);
        else {
          q.at[w] = q.at[k];
          q.i[w] = q.i[k];
          q.ms[w] = q.ms[k];
          w++;
        }
      }
      q.n = w;
    }
  }

  // One pulse on one actuator: the WebXR gamepad's hapticActuators[0].pulse
  // (Quest Browser), else the Gamepad's vibrationActuator (pulse() where the
  // browser has it, else a 'dual-rumble' effect).
  _fire(hand, intensity, ms) {
    const gp = this._all[hand]?.gamepad;
    if (!gp) return false;
    const i = Math.min(1, Math.max(0, intensity || 0));
    const d = Math.max(0, ms || 0);
    if (i <= 0 || d <= 0) return false;
    try {
      const act = gp.hapticActuators && gp.hapticActuators[0];
      if (act && typeof act.pulse === 'function') {
        const p = act.pulse(i, d);
        if (p && typeof p.catch === 'function') p.catch(noop);
        return true;
      }
      const va = gp.vibrationActuator;
      if (va && typeof va.pulse === 'function') {
        const p = va.pulse(i, d);
        if (p && typeof p.catch === 'function') p.catch(noop);
        return true;
      }
      if (va && typeof va.playEffect === 'function') {
        const p = va.playEffect('dual-rumble', { startDelay: 0, duration: d, strongMagnitude: i, weakMagnitude: i });
        if (p && typeof p.catch === 'function') p.catch(noop);
        return true;
      }
    } catch {
      /* actuator busy or unsupported: ignore */
    }
    return false;
  }
}

const noop = () => {};
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const HQ = 4; // queued pulses per hand
const hapticQueue = () => ({ n: 0, at: new Float64Array(HQ), i: new Float64Array(HQ), ms: new Float64Array(HQ) });
