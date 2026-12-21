// The human side of the shell: turns one frame of tracked input (head and
// controllers in the XR reference space, i.e. rig-local) into the WORLD poses
// TennisGame wants, and moves the player around the court.
//
//   - off-hand thumbstick moves (relative to where the head looks), racket-
//     hand thumbstick snap- or smooth-turns, both through Locomotion, inside
//     game.playerBounds (behind the baseline while serving)
//   - a snap turn or teleport resets the racket and toss velocity history
//   - game.spawnRequest is carried out behind a fade (fade out -> teleport ->
//     game.spawnDone() -> fade in), or at once when no fade is given (tests)
//
// Facing after a spawn: "forward" in your room should point at the net after
// every spawn, so a spawn turns the rig to face you at the net, but only when
// you are more than SPAWN_YAW_TOLERANCE off. A smaller error is left alone:
// re-aligning to wherever the head happens to look at that instant would
// just add a needless rotation and drift your room's forward. An explicit
// re-centre (A / X, game.spawnRequest.recentre) always faces the net.
//
// The same class runs in the headset (fed by XRInput), in the fake-XR debug
// mode and under RobotHuman in Node, so all three exercise the same path.
// update() allocates nothing.
//
// A long frame (a hitch) is clamped to the game's own step (GAME.maxDt):
// TennisGame.step slows the ball and the AI down rather than jump, so the
// rig must too. Moving the rig by the whole frame while the game advanced
// only 1/30 s would let you outrun the slowed ball, and RacketRig, which
// divides the racket's world motion by the game's dt, would read the extra
// rig jump as racket speed (+13 m/s on a 100 ms hitch at a sprint). Found
// running in an emulated WebXR session, where frames are that long.
//
// Comfort and control options (settings):
//   moveDir 'head' | 'hand': the off-hand stick moves you relative to where
//     your head looks (default) or where the off-hand controller points, so
//     you can watch the ball over your shoulder and still run straight;
//   recover (default off; only on the Assisted Play style; always on with
//     Auto-move, below): after your shot,
//     while it travels to the opponent and your stick is idle, you glide
//     gently (<= RECOVER.speed, RECOVER.accel) back toward the ready position
//     a beginner forgets to return to, and the glide ends the moment you
//     touch the stick or the opponent hits. The vignette covers it like any
//     stick motion;
//   stance 'standing' | 'seated': seated lifts the world's floor so your eyes
//     sit at a standing player's height (SEATED_EYE, or your own measured
//     standing eye height, eyeHeight) at every spawn, so a seated player
//     reaches the same balls (and the controllers ride up with the head: the
//     offset is the rig's, not a per-pose fudge);
//   sidestep (default off; only on the Assisted Play style): while the
//     opponent's ball comes toward you and your stick is idle, small
//     automatic steps sideways (<= SIDESTEP.speed, lateral only, easing to a
//     stop) put the ball's line at your forehand (or your backhand, if that
//     is nearer) contact point; any stick input ends it at once, and it stops
//     when the ball gets close. The vignette covers it like any stick motion;
//   backhand 'one' | 'two': Two-handed lets the off hand join the racket hand
//     on the handle (src/player/twoHand.js): the racket pose handed to the
//     game is then the two hands' fused pose, and input.twoHand (0..1) tells
//     the presenter to draw the off hand on the handle;
//   autoMove 'auto' | 'on' | 'off' (round 5, the Easy play style): Auto-move.
//     'auto' (the default) is on with Easy only, 'on' on Easy and Assisted.
//     It extends the side-step: when the opponent's ball comes, the game
//     works out where your head should be for it to pass ~0.55 m to your
//     racket side between knee and chest height (game.comfort) and you are
//     carried there, in x and z, with an eased start and stop, at most
//     AUTO_MOVE.speed; after your shot the recovery glide takes you back to
//     the ready position. It moves you by a planned displacement, not to a
//     spot, so a step you take in your room adds on top instead of being
//     undone. The stick takes over at once (and the carry is dropped for that
//     ball), and nothing moves you while your racket is mid-swing (its head
//     faster than AUTO_MOVE.holdSwing): the glide stops hard. The vignette
//     covers it like any stick motion.
//
// The floor (round 5): a standing player whose eyes come out lower than
// FLOOR_CHECK.min or higher than FLOOR_CHECK.max above the 'local-floor'
// floor (a mis-set guardian floor, or sitting down without choosing Seated)
// is lifted (or lowered) to a standard eye height at each spawn, as Seated
// does; `floorAdjusted` says so (main.js tells the player once).
import * as THREE from 'three';
import { Locomotion, wrapAngle, yawFromQuaternion } from '../player/locomotion.js';
import { GAME } from './game.js';
import { NEAR, FAR, COURT } from '../core/constants.js';
import { TwoHandGrip } from '../player/twoHand.js';

export const SPAWN_YAW_TOLERANCE = THREE.MathUtils.degToRad(25);

// The recovery drift (Assisted): where to, how fast.
export const RECOVER = Object.freeze({
  speed: 2.2, // m/s at most (a brisk walk)
  accel: 5, // m/s^2
  depth: 0.8, // m behind the baseline
  minDist: 0.5, // m: closer than this to the ready spot is ready
  netZ: 9, // a player inside this (at the net) only recovers sideways
});
export const SEATED_EYE = 1.62; // m: the eye height a seated player is lifted to (unless measured)

// The automatic side-step (Assisted, opt-in): how fast, and where to.
export const SIDESTEP = Object.freeze({
  speed: 1.6, // m/s at most, sideways only (a shuffle, slower than the recovery glide)
  accel: 4, // m/s^2
  contactAhead: 0.45, // the ball's line is read this far in front of your head ...
  side: 0.8, // ... and put this far to your side (where a forehand / backhand meets it)
  minErr: 0.15, // closer than this: in place
  stopAhead: 1.2, // m: the ball this close in front of you (or past you): no more steps
  prep: 0.3, // m: the racket hand this far to one side of your head picks that side ...
  forehandBias: 0.8, // ... else the forehand, unless the backhand is this much nearer
});

// Auto-move (Easy; setting autoMove): how fast and how gently. The speed is
// the knee of what covering the Club's balls needs (the novice vs Club,
// 4 seeds: reached 75 % of its balls at 3.0 m/s, 78 % at 3.5, 79 % at 4.2,
// won 36 / 42 / 43 %: docs/dev/reports/easy-mode.md); the Beginner's need
// less (peaks of ~3.5 m/s, most moves under 2 m).
export const AUTO_MOVE = Object.freeze({
  speed: 3.5, // m/s at most
  accel: 6, // m/s^2: the eased start and stop
  brake: 14, // m/s^2: the stop for a swing (half of this x 2: Locomotion eases a drift out at 2 x driftAccel)
  holdSwing: 3.5, // m/s of racket head speed: mid-swing, nothing moves you
  arrive: 0.05, // m: there
});

// A standing player's eye height that cannot be right (see the header).
export const FLOOR_CHECK = Object.freeze({ min: 1.15, max: 2.25 });

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _h = new THREE.Vector3();

const makePose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() });

export class HumanShell {
  // rig: the THREE.Group that parents the camera. opts: {settings, fade}
  constructor(rig, { settings = {}, fade = null } = {}) {
    this.rig = rig;
    this.loco = new Locomotion(rig, {
      moveSpeed: settings.moveSpeed ?? 1,
      turnMode: settings.turnMode ?? 'snap',
      snapDeg: settings.snapDeg ?? 45,
    });
    this.fade = fade;
    this.hand = settings.hand === 'left' ? 'left' : 'right';
    this.moveDir = settings.moveDir === 'hand' ? 'hand' : 'head';
    this.recover = settings.recover === true;
    this.seated = settings.stance === 'seated';
    this.eyeHeight = settings.eyeHeight > 0 ? settings.eyeHeight : 0; // measured standing eye height (0: SEATED_EYE)
    this.sidestep = settings.sidestep === true;
    this.autoMove = settings.autoMove === 'on' || settings.autoMove === 'off' ? settings.autoMove : 'auto';
    this.autoSide = 1; // Auto-move puts the ball to your forehand (+1) or backhand (-1: the warm-up's backhand step)
    this.backhand = settings.backhand === 'two' ? 'two' : 'one';
    this.twoHand = new TwoHandGrip();
    this._fusedW = makePose();
    this.recovering = false; // the recovery drift is on this frame
    this.sidestepping = false; // the side-step drift is on this frame
    this.autoMoving = false; // Auto-move carried you this frame
    this.floorAdjusted = 0; // m the last spawn lifted a standing player whose floor looked wrong (0: none)
    this._drift = { x: 0, z: 0 };
    // Auto-move's plan for the ball in play: the displacement still to go
    this._auto = { version: -1, x: 0, z: 0, cancelled: -1, on: false };
    this.menuOpen = false;
    this.spawnPhase = 'idle'; // 'idle' | 'out' | 'in'
    this.spawns = 0;
    this.lastSpawnTurn = 0; // radians the last spawn turned the rig (0 = kept your facing)
    this.input = {
      head: makePose(),
      racketGrip: null,
      offGrip: null,
      off: { trigger: 0, squeeze: 0, thumb: false },
      racketButtons: { trigger: 0, squeeze: 0 }, // for the hands only (the racket never needs a button)
      canAct: true,
      twoHand: 0, // 0..1: the off hand is on the handle (Two-handed backhand)
    };
    this._racketW = makePose();
    this._offW = makePose();
    // Locomotion's per-frame arguments, reused (an object literal per frame
    // is garbage the Quest's GC has to collect mid-rally)
    this._locoIn = { move: null, turn: null, headYaw: 0, headLocal: null, moveYaw: NaN, drift: null };
    this._locoOpts = { locked: false, bounds: null };
  }

  get offHand() {
    return this.hand === 'right' ? 'left' : 'right';
  }

  applySettings(s) {
    if (s.hand !== undefined) this.hand = s.hand === 'left' ? 'left' : 'right';
    const L = this.loco.settings;
    if (s.moveSpeed !== undefined) L.moveSpeed = s.moveSpeed;
    if (s.turnMode !== undefined) L.turnMode = s.turnMode;
    if (s.snapDeg !== undefined) L.snapDeg = s.snapDeg;
    if (s.moveDir !== undefined) this.moveDir = s.moveDir === 'hand' ? 'hand' : 'head';
    if (s.recover !== undefined) this.recover = s.recover === true;
    if (s.stance !== undefined) {
      this.seated = s.stance === 'seated';
      if (!this.seated) this.rig.position.y = 0;
    }
    if (s.eyeHeight !== undefined) this.eyeHeight = s.eyeHeight > 0 ? s.eyeHeight : 0;
    if (s.sidestep !== undefined) this.sidestep = s.sidestep === true;
    if (s.autoMove !== undefined) this.autoMove = s.autoMove === 'on' || s.autoMove === 'off' ? s.autoMove : 'auto';
    if (s.backhand !== undefined) {
      this.backhand = s.backhand === 'two' ? 'two' : 'one';
      if (this.backhand === 'one') this.twoHand.reset();
    }
  }

  // The eye height a seated player is lifted to.
  get seatedEye() {
    return this.eyeHeight > 0 ? this.eyeHeight : SEATED_EYE;
  }

  // Forget any spawn in progress and stop moving (XR session start / end: a
  // session that ended half-way through a fade must not leave the next one
  // waiting for a fade that will never come).
  reset() {
    this.spawnPhase = 'idle';
    this.menuOpen = false;
    this.loco.velocity.set(0, 0, 0);
    this.loco.speed = 0;
    this.twoHand.reset();
  }

  // xr: {head:{position, quaternion, yaw, tracked}, hands:{left, right}} in
  // rig space (XRInput's shape). Returns the game's humanInput (reused).
  update(dt, xr, game) {
    if (dt > GAME.maxDt) dt = GAME.maxDt; // the game's own step on a long frame (see the header)
    const racket = xr.hands[this.hand];
    const off = xr.hands[this.offHand];
    // keep Locomotion's head current before a spawn uses it
    this.loco.headLocal.copy(xr.head.position);
    if (Number.isFinite(xr.head.yaw)) this.loco.headYaw = xr.head.yaw;
    this._spawn(game);

    const moving = this.spawnPhase === 'idle';
    const locked = this.menuOpen || !moving;
    const li = this._locoIn;
    li.move = locked || !off ? null : off.stick;
    li.turn = this.menuOpen || !moving || !racket ? null : racket.stick;
    li.headYaw = xr.head.yaw;
    li.headLocal = xr.head.position;
    // the stick's forward: the head's look, or the off-hand controller's point
    li.moveYaw = this.moveDir === 'hand' && off && off.aim && off.aim.valid ? wrapAngle(this.rig.rotation.y + yawFromQuaternion(off.aim.quaternion)) : NaN;
    // a glide while the stick is idle: the recovery after your shot, or the
    // side-step / Auto-move toward the opponent's ball (never both: one is
    // your ball, the other theirs)
    const auto = this._autoMoveOn(game);
    if (game.wantComfort) game.wantComfort(auto, this.autoSide);
    let drift = false;
    let side = false;
    if (!locked) {
      const stick = li.move && (li.move.x !== 0 || li.move.y !== 0);
      if (stick && this._auto.on) this._auto.cancelled = this._auto.version; // the stick took over: this ball is yours
      drift = this._recoverDrift(game, auto);
      if (!drift) drift = side = auto ? this._autoMoveDrift(game) : this._sidestepDrift(game);
      if (drift && auto && this._midSwing(game)) {
        // never while the racket is mid-swing: a hard stop
        this._drift.x = this._drift.z = 0;
        side = true;
      }
    }
    li.drift = drift ? this._drift : null;
    this.loco.settings.driftAccel = side ? (auto ? (this._drift.x === 0 && this._drift.z === 0 ? AUTO_MOVE.brake : AUTO_MOVE.accel) : SIDESTEP.accel) : RECOVER.accel;
    const lo = this._locoOpts;
    lo.locked = locked;
    lo.bounds = game.playerBounds;
    const rx = this.rig.position.x;
    const rz = this.rig.position.z;
    this.loco.update(dt, li, lo);
    this.recovering = this.loco.drifting && !side;
    this.sidestepping = this.loco.drifting && side && !auto;
    this.autoMoving = this.loco.drifting && side && auto;
    if (this.autoMoving && this._auto.on) {
      // the planned displacement still to go (your own steps are not part of it)
      this._auto.x -= this.rig.position.x - rx;
      this._auto.z -= this.rig.position.z - rz;
    }
    if (this.loco.jumped) game.rigJumped();

    const inp = this.input;
    this.loco.headWorld(inp.head.position);
    _q.setFromAxisAngle(UP, this.rig.rotation.y);
    inp.head.quaternion.multiplyQuaternions(_q, xr.head.quaternion);
    inp.racketGrip = racket && racket.tracked ? this.loco.poseToWorld(racket.grip, this._racketW) : null;
    inp.racketEmulated = !!(racket && racket.tracked && racket.grip && racket.grip.emulated); // dead-reckoned (RacketRig)
    inp.offGrip = off && off.tracked ? this.loco.poseToWorld(off.grip, this._offW) : null;
    // Two-handed backhand: the off hand on the handle guides the racket too
    const th = this.twoHand;
    const rk = game.racket;
    const allowed = this.backhand === 'two' && !this.menuOpen && this.spawnPhase === 'idle' && !!rk && !(game.ballHeld === NEAR && game.toss && game.toss.holding);
    th.update(dt, inp.racketGrip, inp.offGrip, rk ? rk.mountQuaternion : null, allowed);
    if (th.w > 0 && inp.racketGrip) inp.racketGrip = th.fuse(inp.racketGrip, inp.offGrip, this._fusedW);
    inp.twoHand = inp.racketGrip ? th.w : 0;
    inp.off.trigger = off ? off.trigger : 0;
    inp.off.squeeze = off ? off.squeeze : 0;
    inp.off.thumb = !!(off && off.thumb);
    inp.racketButtons.trigger = racket ? racket.trigger || 0 : 0;
    inp.racketButtons.squeeze = racket ? racket.squeeze || 0 : 0;
    inp.canAct = !this.menuOpen && this.spawnPhase === 'idle';
    return inp;
  }

  // Auto-move applies (see the header): 'auto' on Easy, 'on' on Easy and Assisted.
  _autoMoveOn(game) {
    if (!game.nearIsHuman || this.autoMove === 'off') return false;
    return game.assist === 'easy' || (this.autoMove === 'on' && game.assist === 'full');
  }

  // Is the racket mid-swing (Auto-move holds still)?
  _midSwing(game) {
    const rk = game.racket;
    return !!rk && rk.valid && rk.headSpeed > AUTO_MOVE.holdSwing;
  }

  // Auto-move toward the opponent's ball (see the header): sets this._drift
  // and returns true while it applies.
  _autoMoveDrift(game) {
    const A = this._auto;
    const c = game.comfort;
    if (game.state !== 'live' || game.lastHitBy !== FAR || !c || !c.ready) {
      A.on = false;
      return false;
    }
    if (A.version !== c.version) {
      // a new ball: the displacement from where you are now
      const h = this.loco.headWorld(_h);
      A.version = c.version;
      A.x = c.x - h.x;
      A.z = c.z - h.z;
      A.on = true;
    }
    if (A.cancelled === A.version) {
      A.on = false;
      return false;
    }
    const d = Math.sqrt(A.x * A.x + A.z * A.z);
    if (d < AUTO_MOVE.arrive) return false;
    // easing to a stop on the spot: v = sqrt(2 a d), at most speed
    const v = Math.min(AUTO_MOVE.speed, Math.sqrt(2 * AUTO_MOVE.accel * Math.max(0, d - 0.5 * AUTO_MOVE.arrive)));
    this._drift.x = (A.x / d) * v;
    this._drift.z = (A.z / d) * v;
    return true;
  }

  // The recovery drift (see the header): sets this._drift and returns true
  // while it applies. With Auto-move it is always on.
  _recoverDrift(game, auto = false) {
    if (!(auto || (this.recover && game.assist === 'full')) || !game.nearIsHuman || game.state !== 'live' || game.lastHitBy !== NEAR) return false;
    const b = game.ball;
    if (!b || !b.active || !(b.state.velocity.z < 0)) return false; // your shot, on its way to the opponent
    const h = this.loco.headWorld(_h);
    const tz = h.z < RECOVER.netZ ? h.z : COURT.halfLength + RECOVER.depth;
    const dx = -h.x;
    const dz = tz - h.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < RECOVER.minDist + 0.02) return false;
    // easing to a stop at minDist from the spot: v = sqrt(2 a (d - minDist)), at most speed
    const v = Math.min(RECOVER.speed, Math.sqrt(2 * RECOVER.accel * (d - RECOVER.minDist)));
    this._drift.x = (dx / d) * v;
    this._drift.z = (dz / d) * v;
    return true;
  }

  // The automatic side-step (see the header): sets this._drift (sideways
  // only) and returns true while it applies.
  _sidestepDrift(game) {
    if (!this.sidestep || game.assist !== 'full' || !game.nearIsHuman || game.state !== 'live' || game.lastHitBy !== FAR) return false;
    const b = game.ball;
    if (!b || !b.active) return false;
    const v = b.state.velocity;
    const p = b.state.position;
    if (!(v.z > 1)) return false; // not coming toward you
    const h = this.loco.headWorld(_h);
    const zc = h.z - SIDESTEP.contactAhead;
    if (zc - p.z < SIDESTEP.stopAhead) return false; // close: your own feet now
    // where its line crosses your contact plane (straight on in x / z: drag
    // slows both components alike; the curve and the bounce move it a little)
    const xc = p.x + (v.x * (zc - p.z)) / v.z;
    const hs = this.hand === 'left' ? -1 : 1;
    const fx = xc - SIDESTEP.side * hs; // the head for a forehand ...
    const bx = xc + SIDESTEP.side * hs; // ... and for a backhand
    // which: the side your racket hand is getting ready on (a unit turn takes
    // it across), else the forehand unless the backhand is clearly nearer
    const rk = game.racket;
    const prep = rk && rk.valid ? (rk.pose.position.x - h.x) * hs : 0;
    const dF = fx > h.x ? fx - h.x : h.x - fx;
    const dB = bx > h.x ? bx - h.x : h.x - bx;
    const tx = prep > SIDESTEP.prep ? fx : prep < -SIDESTEP.prep ? bx : dB < dF - SIDESTEP.forehandBias ? bx : fx;
    const b0 = game.playerBounds;
    const goal = b0 ? Math.min(b0.maxX, Math.max(b0.minX, tx)) : tx;
    const e = goal - h.x;
    const ae = e < 0 ? -e : e;
    if (ae < SIDESTEP.minErr) return false;
    const sp = Math.min(SIDESTEP.speed, Math.sqrt(2 * SIDESTEP.accel * (ae - SIDESTEP.minErr * 0.5)));
    this._drift.x = e > 0 ? sp : -sp;
    this._drift.z = 0;
    return true;
  }

  // Move the head to the game's spawn spot (behind a fade when there is one).
  _spawn(game) {
    const req = game.spawnRequest;
    if (this.spawnPhase === 'idle') {
      if (!req) return;
      if (!this.fade) {
        this._teleport(game, req);
        return;
      }
      this.spawnPhase = 'out';
      this.fade.fadeOut(0.18);
    } else if (this.spawnPhase === 'out') {
      if (!this.fade.isBlack) {
        // the fade was cut short (fade.set() elsewhere): start it again
        if (!this.fade.busy) this.fade.fadeOut(0.18);
        return;
      }
      if (req) this._teleport(game, req);
      this.spawnPhase = 'in';
      this.fade.fadeIn(0.22);
    } else if (this.spawnPhase === 'in') {
      if (this.fade.isClear || !this.fade.busy) this.spawnPhase = 'idle';
    }
  }

  _teleport(game, req) {
    const yaw = this.spawnYaw(req.yaw, !!req.recentre);
    this.lastSpawnTurn = wrapAngle(yaw - this.loco.headYawWorld());
    this.loco.teleport(req.position, yaw);
    // seated: lift the floor so the eyes are at a standing player's height
    // (re-measured at every spawn, so sitting up or slouching is followed);
    // standing with eyes at a height that can't be right (a wrong floor, or
    // sitting without choosing Seated): the same, either way (FLOOR_CHECK)
    const eye = this.loco.headLocal.y;
    let lift = 0;
    if (this.seated) lift = Math.max(0, this.seatedEye - eye);
    else if (eye < FLOOR_CHECK.min || eye > FLOOR_CHECK.max) lift = this.seatedEye - eye;
    this.floorAdjusted = this.seated ? 0 : lift;
    this.rig.position.y = lift;
    this.spawns++;
    game.spawnDone();
  }

  // The world yaw to face after a spawn toward `target` (see the header).
  spawnYaw(target, recentre = false) {
    const now = this.loco.headYawWorld();
    if (!recentre && Math.abs(wrapAngle(target - now)) < SPAWN_YAW_TOLERANCE) return now;
    return target;
  }

  // Head position in the world right now.
  headWorld(out = _h) {
    return this.loco.headWorld(out);
  }
}
