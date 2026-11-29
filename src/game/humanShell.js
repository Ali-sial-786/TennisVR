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
import * as THREE from 'three';
import { Locomotion, wrapAngle } from '../player/locomotion.js';
import { GAME } from './game.js';

export const SPAWN_YAW_TOLERANCE = THREE.MathUtils.degToRad(25);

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
    };
    this._racketW = makePose();
    this._offW = makePose();
    // Locomotion's per-frame arguments, reused (an object literal per frame
    // is garbage the Quest's GC has to collect mid-rally)
    this._locoIn = { move: null, turn: null, headYaw: 0, headLocal: null };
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
  }

  // Forget any spawn in progress and stop moving (XR session start / end: a
  // session that ended half-way through a fade must not leave the next one
  // waiting for a fade that will never come).
  reset() {
    this.spawnPhase = 'idle';
    this.menuOpen = false;
    this.loco.velocity.set(0, 0, 0);
    this.loco.speed = 0;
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
    const lo = this._locoOpts;
    lo.locked = locked;
    lo.bounds = game.playerBounds;
    this.loco.update(dt, li, lo);
    if (this.loco.jumped) game.rigJumped();

    const inp = this.input;
    this.loco.headWorld(inp.head.position);
    _q.setFromAxisAngle(UP, this.rig.rotation.y);
    inp.head.quaternion.multiplyQuaternions(_q, xr.head.quaternion);
    inp.racketGrip = racket && racket.tracked ? this.loco.poseToWorld(racket.grip, this._racketW) : null;
    inp.offGrip = off && off.tracked ? this.loco.poseToWorld(off.grip, this._offW) : null;
    inp.off.trigger = off ? off.trigger : 0;
    inp.off.squeeze = off ? off.squeeze : 0;
    inp.off.thumb = !!(off && off.thumb);
    inp.racketButtons.trigger = racket ? racket.trigger || 0 : 0;
    inp.racketButtons.squeeze = racket ? racket.squeeze || 0 : 0;
    inp.canAct = !this.menuOpen && this.spawnPhase === 'idle';
    return inp;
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
