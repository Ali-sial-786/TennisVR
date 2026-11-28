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
// Thumbstick y is NEGATIVE when pushed forward (we keep the raw sign; the
// locomotion maths handles it).
//
// The objects in `hands` are allocated once and reused every frame.
// `hands.left` / `hands.right` are null while that controller isn't connected;
// a connected controller whose pose is missing this frame has tracked=false
// and keeps its last known pose. Hand-tracking sources (src.hand) are ignored.
import * as THREE from 'three';

export const BUTTON = Object.freeze({ trigger: 0, squeeze: 1, stick: 3, a: 4, b: 5 });
const KEYS = ['trigger', 'squeeze', 'a', 'b', 'stick'];
const SIDES = ['left', 'right'];

// Analog trigger/squeeze count as "down" above 0.55 and "up" below 0.35, so a
// half-held trigger doesn't chatter.
const ANALOG_DOWN = 0.55;
const ANALOG_UP = 0.35;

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
    trigger: 0,
    squeeze: 0,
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
  const m = Math.hypot(x, y);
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
  }

  // Call once per XR frame (inside setAnimationLoop when `frame` is set).
  // refSpace: renderer.xr.getReferenceSpace().
  update(frame, refSpace) {
    this._seen.left = this._seen.right = false;
    if (frame && refSpace) {
      for (const src of frame.session.inputSources) {
        if (src.hand) continue; // hand tracking: not a controller
        const side = src.handedness;
        if (side !== 'left' && side !== 'right') continue;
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

    for (const side of SIDES) {
      const h = this._all[side];
      if (this._seen[side]) {
        this.hands[side] = h;
      } else {
        if (this.hands[side]) this._clear(h);
        this.hands[side] = null;
      }
    }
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
    }
    applyDeadZone(sx, sy, this.deadZone, h.stick);
    h.trigger = trig;
    h.squeeze = sq;

    const held = h.buttons;
    const next = this._next;
    next.trigger = held.trigger ? trig > ANALOG_UP : trig > ANALOG_DOWN;
    next.squeeze = held.squeeze ? sq > ANALOG_UP : sq > ANALOG_DOWN;
    next.a = bA;
    next.b = bB;
    next.stick = bS;
    for (const k of KEYS) {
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
    for (const k of KEYS) h.buttons[k] = h.pressed[k] = h.released[k] = false;
    h.source = null;
    h.gamepad = null;
  }

  // Haptic pulse on one controller. intensity 0..1, ms milliseconds.
  // Returns true if an actuator accepted it; silently does nothing otherwise.
  pulse(hand, intensity, ms) {
    const gp = this._all[hand]?.gamepad;
    if (!gp) return false;
    const i = Math.min(1, Math.max(0, intensity || 0));
    const d = Math.max(0, ms || 0);
    if (i <= 0 || d <= 0) return false;
    try {
      const act = gp.hapticActuators && gp.hapticActuators[0];
      if (act && typeof act.pulse === 'function') {
        const p = act.pulse(i, d);
        if (p && typeof p.catch === 'function') p.catch(() => {});
        return true;
      }
      const va = gp.vibrationActuator;
      if (va && typeof va.playEffect === 'function') {
        const p = va.playEffect('dual-rumble', { startDelay: 0, duration: d, strongMagnitude: i, weakMagnitude: i });
        if (p && typeof p.catch === 'function') p.catch(() => {});
        return true;
      }
    } catch {
      /* actuator busy or unsupported: ignore */
    }
    return false;
  }
}
