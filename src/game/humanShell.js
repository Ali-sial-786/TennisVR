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
// The same class runs in the headset (fed by XRInput), in the fake-XR debug
// mode and under RobotHuman in Node, so all three exercise the same path.
// update() allocates nothing.
import * as THREE from 'three';
import { Locomotion } from '../player/locomotion.js';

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
    this.input = {
      head: makePose(),
      racketGrip: null,
      offGrip: null,
      off: { trigger: 0, squeeze: 0 },
      canAct: true,
    };
    this._racketW = makePose();
    this._offW = makePose();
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

  // xr: {head:{position, quaternion, yaw, tracked}, hands:{left, right}} in
  // rig space (XRInput's shape). Returns the game's humanInput (reused).
  update(dt, xr, game) {
    const racket = xr.hands[this.hand];
    const off = xr.hands[this.offHand];
    this._spawn(game);

    const moving = this.spawnPhase === 'idle';
    const locked = this.menuOpen || !moving;
    this.loco.update(
      dt,
      {
        move: locked || !off ? null : off.stick,
        turn: this.menuOpen || !moving || !racket ? null : racket.stick,
        headYaw: xr.head.yaw,
        headLocal: xr.head.position,
      },
      { locked, bounds: game.playerBounds },
    );
    if (this.loco.jumped) game.rigJumped();

    const inp = this.input;
    this.loco.headWorld(inp.head.position);
    _q.setFromAxisAngle(UP, this.rig.rotation.y);
    inp.head.quaternion.multiplyQuaternions(_q, xr.head.quaternion);
    inp.racketGrip = racket && racket.tracked ? this.loco.poseToWorld(racket.grip, this._racketW) : null;
    inp.offGrip = off && off.tracked ? this.loco.poseToWorld(off.grip, this._offW) : null;
    inp.off.trigger = off ? off.trigger : 0;
    inp.off.squeeze = off ? off.squeeze : 0;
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
      if (!this.fade.isBlack) return;
      if (req) this._teleport(game, req);
      this.spawnPhase = 'in';
      this.fade.fadeIn(0.22);
    } else if (this.spawnPhase === 'in') {
      if (this.fade.isClear || !this.fade.busy) this.spawnPhase = 'idle';
    }
  }

  _teleport(game, req) {
    this.loco.teleport(req.position, req.yaw);
    this.spawns++;
    game.spawnDone();
  }

  // Head position in the world right now.
  headWorld(out = _h) {
    return this.loco.headWorld(out);
  }
}
