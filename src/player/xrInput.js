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
//     (capped at REST.max) to 1 (RestLearner).
//   - Nothing here or downstream needs `touched` (some runtimes omit it): it
//     only lays the hand's thumb down (hands.js).
//
// Round 5b (docs/dev/reports/easy-mode.md, findings 7-8):
//   - The rest learned for a trigger or grip only creeps back UP (a trigger
//     that settles at a higher rest after a sticky moment) by time, not by
//     frame, and only while the raw value is low (<= REST.max) and steady
//     (within REST.band for REST.steady s). It crept up every frame before,
//     whatever the value, so a grip half-held at 0.45-0.6 for ~12 s read as
//     let go (a toss or a drop nobody asked for).
//   - The thumbstick's dead zone is learned the same way (StickConditioner):
//     a worn stick that rests at 0.16-0.2 (over the 0.15 dead zone) read as a
//     constant small push: it crept you along and cancelled Auto-move for
//     every ball. While the stick is low and steady (and not touched, where
//     the runtime reports touch) its rest is learned and the dead zone grows
//     to clear it (STICK).
//   - diag ('pad.left.rest', 'pad.right.rest'): "trigger/grip/stick" rests,
//     written when one moves by a hundredth (a string then, never per frame).
//
// update() allocates nothing itself (indexed loops; the XRPose objects the
// browser returns from getPose are its own).
//
// Round 6 (docs/dev/reports/performance.md, "Round 6"): every getPose /
// getViewerPose call makes the runtime build new pose objects (XRPose,
// XRRigidTransform, DOMPoints, matrices): garbage every frame. So
//   - a hand's `aim` (the target-ray pose: the menu's laser, the 'hand'
//     movement direction, the session report's once-a-second sample) is read
//     from the frame only when something reads `aim` in that frame (a getter;
//     the same values as an eager read, as long as it is read inside the XR
//     frame callback, which every reader does); with the menu closed that is
//     2 of the 4 getPose calls a frame gone;
//   - the head pose comes from frame.getViewerPose, which main.js shares with
//     three's own call of it in the same frame (src/app/viewerPoseShare.js),
//     so it costs no second viewer pose.
//
// Round 8 (docs/dev/reports/vr.md, "Round 8: real-device hardening"):
//   - a pose with a NaN or an infinity in it, or a quaternion of no length,
//     is no pose this frame (the hand untracked, the head untracked), and
//     every quaternion read is normalised: one bad grip pose used to poison
//     the racket's filter for good;
//   - `frameDt`: the real time between this frame and the last, from the
//     frames' predictedDisplayTime when the runtime gives it (else the time
//     main.js passes, else performance.now()), for the racket's velocity
//     (HumanShell inp.frameDt, RacketRig);
//   - whether the runtime gives XRPose.linearVelocity / angularVelocity
//     (diag 'xr.poseVelocity': 'grip linear+angular', 'none', ...): only
//     recorded, not used;
//   - HAPTIC: every pulse the game plays, in one table, none under 30 ms or
//     0.35 (Touch Plus barely shows a pulse shorter or weaker) but the menu
//     hover (20 ms at 0.3) and the strings' tail after a clean hit;
//     `hapticScale` (0 silences them, main.js) scales every pulse.
import * as THREE from 'three';
import { diag } from '../game/diag.js';

// Every haptic pulse outside the racket's impacts (racketPhysics.js
// impactHaptics): [intensity 0..1, duration ms]. See the header.
export const HAPTIC = Object.freeze({
  menuHover: Object.freeze([0.3, 20]), // the laser moves onto a menu button
  menuPress: Object.freeze([0.4, 30]), // a menu button pressed
  menuArmed: Object.freeze([0.4, 30]), // a press that must be repeated to confirm
  done: Object.freeze([0.6, 40]), // a measurement / alignment taken
  toss: Object.freeze([0.35, 30]), // the ball leaves your hand (the off hand)
  point: Object.freeze([0.5, 30]), // a point won: twice, 0.12 s apart
  challenge: Object.freeze([0.4, 30]), // a challenge on offer (both hands)
  splitCue: Object.freeze([0.35, 30]), // the opponent hits (the split-step tick, off by default)
  cheer: Object.freeze([0.5, 30]), // the lesson's "well done": twice
  pauseHold: Object.freeze([0.35, 30]), // B / Y held long enough mid-rally: the menu opens
  holdTick: Object.freeze([0.3, 20]), // a button hold has begun (A / X held for a challenge): as light as the hover
});
export const HAPTIC_FLOOR = Object.freeze({ ms: 30, intensity: 0.35, hoverMs: 20, hoverIntensity: 0.3 });

export const BUTTON = Object.freeze({ trigger: 0, squeeze: 1, stick: 3, a: 4, b: 5 });
const KEYS = ['trigger', 'squeeze', 'a', 'b', 'stick'];
const SIDES = ['left', 'right'];

// Analog trigger/squeeze count as "down" above 0.55 and "up" below 0.35, so a
// half-held trigger doesn't chatter.
const ANALOG_DOWN = 0.55;
const ANALOG_UP = 0.35;
// Where an analog trigger / grip rests (see the header): the lowest value
// seen, at most `max`; it creeps up toward the present value at `rate` per
// second only while that value is at most `max` and has stayed within `band`
// for `steady` s.
export const REST = Object.freeze({ max: 0.4, rate: 0.05, steady: 1.0, band: 0.03 });
export const REST_MAX = REST.max;
// The thumbstick (StickConditioner): the dead zone is at least `deadZone`,
// and clears a learned rest by `margin` (x `gain`), up to `maxDeadZone`; the
// rest is learned while the stick's tilt is at most `learnMax`, steady
// within `band` for `steady` s, at `rate` per second (down at once).
export const STICK = Object.freeze({ deadZone: 0.15, learnMax: 0.25, band: 0.03, steady: 1.0, rate: 0.2, gain: 1.15, margin: 0.06, maxDeadZone: 0.35 });
const HAND_PROFILE = /(^|-)hand(-|$)/; // 'generic-hand', 'generic-hand-select-grasp', ...

// The doubles that cross the learners' calls (V8 boxes a double argument or
// return value of a call it does not inline: 16 B each, every frame): IO[0]
// the raw value (the stick: x), IO[1] its y, IO[2] dt, IO[3] the result.
const IO = new Float64Array(4);

// One analog control's rest (see REST): update(raw, dt) returns the value
// rescaled from the rest to 1 (step(): the same through IO, no boxing).
export class RestLearner {
  constructor() {
    this._s = new Float64Array(3); // rest (-1: not seen yet), anchor (the steadiness's reference), still (s within REST.band)
    this.reset();
  }

  reset() {
    this._s[0] = -1;
    this._s[1] = 0;
    this._s[2] = 0;
  }

  get rest() {
    return this._s[0];
  }

  update(raw, dt) {
    IO[0] = raw;
    IO[2] = dt;
    this.step();
    return IO[3];
  }

  step() {
    const S = this._s;
    const raw = IO[0];
    const dt = IO[2] > 0 ? IO[2] : 0;
    if (S[0] < 0) {
      S[0] = raw < REST.max ? raw : REST.max;
      S[1] = raw;
      S[2] = 0;
    } else {
      if (raw < S[0]) S[0] = raw; // lower: that is where it rests
      const d = raw - S[1];
      if (d > REST.band || d < -REST.band) {
        S[1] = raw;
        S[2] = 0;
      } else S[2] += dt;
      // low and steady for a while: a trigger that now rests higher (never a held one: it is above `max` or not steady)
      if (raw > S[0] && raw <= REST.max && S[2] >= REST.steady) {
        const r = S[0] + REST.rate * dt;
        S[0] = r < raw ? r : raw;
      }
    }
    const rest = S[0];
    IO[3] = raw <= rest ? 0 : (raw - rest) / (1 - rest);
  }
}

// The thumbstick: a radial dead zone that clears where a worn stick rests
// (see STICK and the header). update(x, y, dt, out, touched) writes the
// dead-zoned, rescaled stick into out (step(out, touched): x, y, dt through
// IO). touched: the runtime says the thumb is on the stick (null: it does
// not say).
export class StickConditioner {
  constructor(deadZone = STICK.deadZone) {
    this._s = new Float64Array(6); // base dead zone, rest, anchor x, anchor y, still, dead zone
    this._s[0] = deadZone;
    this.reset();
  }

  reset() {
    const S = this._s;
    S[1] = S[2] = S[3] = S[4] = 0;
    S[5] = S[0];
  }

  get rest() {
    return this._s[1];
  }

  get deadZone() {
    return this._s[5];
  }

  get base() {
    return this._s[0];
  }

  set base(v) {
    this._s[0] = v;
  }

  update(x, y, dt, out, touched = null) {
    IO[0] = x;
    IO[1] = y;
    IO[2] = dt;
    return this.step(out, touched);
  }

  step(out, touched = null) {
    const S = this._s;
    const x = IO[0];
    const y = IO[1];
    const dt = IO[2] > 0 ? IO[2] : 0;
    const m = Math.sqrt(x * x + y * y);
    const dx = x - S[2];
    const dy = y - S[3];
    if (dx * dx + dy * dy > STICK.band * STICK.band) {
      S[2] = x;
      S[3] = y;
      S[4] = 0;
    } else S[4] += dt;
    if (touched !== true && m <= STICK.learnMax && S[4] >= STICK.steady) {
      // resting (low, steady, the thumb off it): learn where
      if (m < S[1]) S[1] = m;
      else {
        const r = S[1] + STICK.rate * dt;
        S[1] = r < m ? r : m;
      }
    }
    const dz0 = S[1] * STICK.gain + STICK.margin;
    const dz = dz0 < S[0] ? S[0] : dz0 > STICK.maxDeadZone ? STICK.maxDeadZone : dz0;
    S[5] = dz;
    // (applyDeadZone, inline)
    if (m <= dz || m === 0) {
      out.x = 0;
      out.y = 0;
    } else {
      const k = Math.min(1, (m - dz) / (1 - dz)) / m;
      out.x = x * k;
      out.y = y * k;
    }
    return out;
  }
}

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

function makeHand(handedness, input) {
  const h = {
    handedness,
    tracked: false, // grip pose present this frame
    grip: pose(), // WebXR grip space (where the hand holds the controller)
    // aim: the WebXR target-ray space (pointer): a getter, read from the frame
    // on first use in it (see the header and XRInput._readAim)
    _aim: pose(),
    _aimAt: -1, // the update (XRInput._stamp) the aim was read in
    stick: { x: 0, y: 0 }, // dead-zoned, rescaled; y < 0 = pushed forward
    trigger: 0, // 0..1 above where it rests (see the header)
    squeeze: 0,
    rawTrigger: 0, // as the gamepad reports them
    rawSqueeze: 0,
    rest: { trigger: -1, squeeze: -1, stick: 0 }, // where they rest (-1: not seen yet)
    _rt: new RestLearner(), // (the learners behind `rest`)
    _rs: new RestLearner(),
    _st: new StickConditioner(),
    _diagRest: [-1, -1, -1], // the rests last written to diag
    _touchSeen: false, // the runtime has reported the thumbstick touched (so its touch can be trusted)
    thumb: false, // the thumb rests on the stick, a face button or the thumbrest
    buttons: flags(), // held now (trigger/squeeze use hysteresis)
    pressed: flags(), // went down this frame
    released: flags(), // went up this frame
    source: null, // XRInputSource
    gamepad: null,
  };
  Object.defineProperty(h, 'aim', {
    enumerable: true,
    get() {
      if (h._aimAt !== input._stamp) input._readAim(h);
      return h._aim;
    },
  });
  return h;
}

// Copy an XRPose into out; false (out untouched) when it is not a usable
// pose (round 8: a NaN, an infinity, a quaternion of no length).
function copyPose(xrPose, out) {
  const t = xrPose.transform;
  const p = t.position;
  const o = t.orientation;
  const px = p.x;
  const py = p.y;
  const pz = p.z;
  const qx = o.x;
  const qy = o.y;
  const qz = o.z;
  const qw = o.w;
  const n2 = qx * qx + qy * qy + qz * qz + qw * qw;
  if (!Number.isFinite(px + py + pz + n2) || !(n2 > 1e-8)) {
    diag.count('track.badPose');
    return false;
  }
  const k = Math.abs(n2 - 1) > 1e-6 ? 1 / Math.sqrt(n2) : 1;
  out.position.set(px, py, pz);
  out.quaternion.set(qx * k, qy * k, qz * k, qw * k);
  out.emulated = !!xrPose.emulatedPosition;
  out.valid = true;
  return true;
}
// (round 8) Does the runtime give pose velocities? (recorded once a session, diag 'xr.poseVelocity')
function poseVelocityKind(xrPose) {
  const l = xrPose.linearVelocity;
  const a = xrPose.angularVelocity;
  const has = (v) => !!v && Number.isFinite(v.x);
  return has(l) && has(a) ? 'linear+angular' : has(l) ? 'linear' : has(a) ? 'angular' : 'none';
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
  constructor({ deadZone = STICK.deadZone } = {}) {
    this.deadZone = deadZone;
    this._t = -1; // performance.now() of the last update (its dt, when none is given)
    this._dt = 0;
    this._stamp = 0; // updates so far (a hand's aim is read once per update, on demand)
    this._frame = null; // this update's XRFrame and reference space (the aim's lazy read)
    this._ref = null;
    this._all = { left: makeHand('left', this), right: makeHand('right', this) };
    this.hands = { left: null, right: null };
    this.head = { position: new THREE.Vector3(0, 1.6, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: false };
    this._seen = { left: false, right: false };
    this._next = flags();
    this._hq = { left: hapticQueue(), right: hapticQueue() }; // pulse patterns in progress
    this.hapticScale = 1; // (round 8) every pulse's intensity x this (0: none)
    this.frameDt = 0; // (round 8) s between this frame and the last, as the runtime timed them (see the header)
    // (round 8) a scripted device whose hands move in the game's time, not in real time (the emulator's
    // driver, tools/xr-emu-driver.js, steps its robot by the clamped game step) caps frameDt at that step
    this.frameDtCap = Infinity;
    this._pdt = NaN; // the last frame's predictedDisplayTime (ms)
    this._velSeen = false; // the pose velocities' kind is recorded (once a session: resetSession)
    this.handSources = 0; // bare-hand input sources this frame (ignored, but worth telling the player)
  }

  // Call once per XR frame (inside setAnimationLoop when `frame` is set).
  // refSpace: renderer.xr.getReferenceSpace(). dt (s, optional): the frame's
  // time, for the rests' learning; else measured here.
  update(frame, refSpace, dt = -1) {
    if (dt < 0) {
      const t = now();
      dt = this._t >= 0 ? Math.min(0.1, Math.max(0, (t - this._t) / 1000)) : 0;
      this._t = t;
    }
    this._dt = dt;
    // (round 8) the real frame interval: the runtime's predicted display times when it has them
    const pdt = frame && Number.isFinite(frame.predictedDisplayTime) ? frame.predictedDisplayTime : NaN;
    const fd = (pdt - this._pdt) / 1000;
    // (round 8 integration) a long frame stays long (RacketRig reads >= LONG_FRAME s as a jump, no velocity);
    // before, it fell back to the capped dt and the racket's speed read 3-5x too fast
    this.frameDt = Math.min(this.frameDtCap, fd > 0 && fd < 5 ? fd : dt);
    this._pdt = pdt;
    this._stamp++;
    this._frame = frame && refSpace ? frame : null;
    this._ref = frame && refSpace ? refSpace : null;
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
      if (vp && copyPose(vp, this.head)) {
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
    const ok = !!g && copyPose(g, h.grip);
    if (!ok) h.grip.valid = false;
    else if (!this._velSeen) {
      this._velSeen = true;
      diag.set('xr.poseVelocity', `grip ${poseVelocityKind(g)}`);
    }
    h._aimAt = -1; // the aim: read when first wanted this frame (the getter)
    h.tracked = ok;

    let sx = 0;
    let sy = 0;
    let trig = 0;
    let sq = 0;
    let bA = false;
    let bB = false;
    let bS = false;
    let thumb = false;
    let stickTouch = null; // the runtime's thumbstick touch (null: not reported)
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
      const bs = b[BUTTON.stick];
      if (bs && bs.touched !== undefined && h._touchSeen) stickTouch = !!bs.touched;
      if (bs && bs.touched) h._touchSeen = true; // (a runtime that never reports touch is not trusted to)
    }
    // relative to where they rest (see the header; the doubles cross through IO)
    IO[2] = this._dt;
    h._st._s[0] = this.deadZone;
    IO[0] = sx;
    IO[1] = sy;
    h._st.step(h.stick, stickTouch);
    const r = h.rest;
    h.rawTrigger = trig;
    h.rawSqueeze = sq;
    IO[0] = trig;
    h._rt.step();
    trig = IO[3];
    IO[0] = sq;
    h._rs.step();
    sq = IO[3];
    r.trigger = h._rt._s[0];
    r.squeeze = h._rs._s[0];
    r.stick = h._st._s[1];
    const dr = h._diagRest;
    if (Math.abs(dr[0] - r.trigger) >= 0.01 || Math.abs(dr[1] - r.squeeze) >= 0.01 || Math.abs(dr[2] - r.stick) >= 0.01) {
      // (a string: only when a rest moves by a hundredth)
      dr[0] = r.trigger;
      dr[1] = r.squeeze;
      dr[2] = r.stick;
      diag.set(h.handedness === 'left' ? 'pad.left.rest' : 'pad.right.rest', `${r.trigger.toFixed(2)}/${r.squeeze.toFixed(2)}/${r.stick.toFixed(2)}`);
    }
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

  // The target-ray pose of hand h, this update (the `aim` getter's first use
  // in it). Outside the XR frame callback a real frame refuses getPose: the
  // last values are kept then.
  _readAim(h) {
    h._aimAt = this._stamp;
    const src = h.source;
    const frame = this._frame;
    if (!frame || !src) return;
    try {
      const a = src.targetRaySpace ? frame.getPose(src.targetRaySpace, this._ref) : null;
      if (!a || !copyPose(a, h._aim)) h._aim.valid = false;
    } catch {
      /* the frame is over: keep the last pose */
    }
  }

  _clear(h) {
    h.tracked = false;
    h.grip.valid = h._aim.valid = false;
    h._aimAt = this._stamp;
    h.stick.x = h.stick.y = 0;
    h.trigger = h.squeeze = 0;
    h.rawTrigger = h.rawSqueeze = 0;
    h.rest.trigger = h.rest.squeeze = -1;
    h.rest.stick = 0;
    h._rt.reset();
    h._rs.reset();
    h._st.reset();
    h._touchSeen = false;
    h._diagRest[0] = h._diagRest[1] = h._diagRest[2] = -1;
    h.thumb = false;
    for (const k of KEYS) h.buttons[k] = h.pressed[k] = h.released[k] = false;
    h.source = null;
    h.gamepad = null;
  }

  // A new session: the pose velocities are looked at again, the frame clock starts again.
  resetSession() {
    this._velSeen = false;
    this._pdt = NaN;
    this.frameDt = 0;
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
    const i = Math.min(1, Math.max(0, (intensity || 0) * this.hapticScale));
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
