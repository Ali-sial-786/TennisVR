// Fake WebXR for the ?fakexr=1 debug mode: builds an XRFrame-shaped object
// (session.inputSources with grip/aim spaces and xr-standard gamepads,
// getPose, getViewerPose) every frame, so main.js's real XR frame handler,
// XRInput, HumanShell and the menu run in an ordinary browser tab.
//
// The poses come from RobotHuman (which plays the points), with a short
// scripted prologue on top that a person would do with the sticks and
// buttons: walk forward, snap turn right and back, open the pause menu with
// Y, point the laser at a menu item and pull the trigger, close the menu.
// Haptic pulses are recorded instead of felt.
import * as THREE from 'three';

const PX = 1024; // VRMenu canvas size and panel size (see src/ui/vrMenu.js)
const SIZE = 0.9;
const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();

const button = () => ({ value: 0, pressed: false, touched: false });
const xrPose = () => ({ transform: { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, emulatedPosition: false });

function makeSource(handedness, log) {
  const grip = { pose: xrPose() };
  const aim = { pose: xrPose() };
  return {
    handedness,
    targetRayMode: 'tracked-pointer',
    gripSpace: grip,
    targetRaySpace: aim,
    hand: null,
    profiles: ['oculus-touch-v3'],
    gamepad: {
      mapping: 'xr-standard',
      axes: [0, 0, 0, 0],
      buttons: [button(), button(), button(), button(), button(), button()],
      hapticActuators: [
        {
          pulse(intensity, ms) {
            log.push({ hand: handedness, intensity, ms });
            return Promise.resolve(true);
          },
        },
      ],
    },
  };
}

function setPose(dst, position, quaternion) {
  const t = dst.transform;
  t.position.x = position.x;
  t.position.y = position.y;
  t.position.z = position.z;
  t.orientation.x = quaternion.x;
  t.orientation.y = quaternion.y;
  t.orientation.z = quaternion.z;
  t.orientation.w = quaternion.w;
}

// The prologue: [start, end, what]. Times in seconds of fake-XR time.
export const FAKE_SCRIPT = Object.freeze([
  [1.2, 2.4, 'walk'],
  [2.8, 3.0, 'snapRight'],
  [3.5, 3.7, 'snapLeft'],
  [4.2, 4.3, 'menuOpen'],
  [4.5, 5.6, 'aim'],
  [5.2, 5.3, 'click'],
  [6.0, 6.1, 'menuClose'],
]);

export class FakeXR {
  // robot: RobotHuman; hand: racket hand; menuTarget: id of the item to click
  constructor({ robot, hand = 'right', menuTarget = 'surface' }) {
    this.robot = robot;
    this.hand = hand;
    this.menuTarget = menuTarget;
    this.time = 0;
    this.haptics = [];
    this.log = []; // what the prologue did, for the page test
    this.refSpace = { fake: true };
    this.left = makeSource('left', this.haptics);
    this.right = makeSource('right', this.haptics);
    this.viewer = xrPose();
    this.session = { inputSources: [this.left, this.right] };
    this.untrackedRacket = false; // set true to test tracking loss
    const self = this;
    this.frame = {
      session: this.session,
      getPose(space) {
        if (space === self._racketSource().gripSpace && self.untrackedRacket) return null;
        return space && space.pose ? space.pose : null;
      },
      getViewerPose() {
        return self.viewer;
      },
    };
    this._done = new Set();
  }

  _racketSource() {
    return this.hand === 'left' ? this.left : this.right;
  }
  _offSource() {
    return this.hand === 'left' ? this.right : this.left;
  }

  _active(what) {
    for (const [a, b, w] of FAKE_SCRIPT) if (w === what && this.time >= a && this.time < b) return true;
    return false;
  }

  // Advance and return the frame for this tick. ctx: {game, shell, menu}
  next(dt, { game, shell, menu }) {
    this.time += dt;
    this.hand = game.hand;
    const robot = this.robot;
    const xr = robot.update(dt, game, shell);
    const rh = xr.hands[this.hand];
    const oh = xr.hands[this.hand === 'left' ? 'right' : 'left'];
    const rs = this._racketSource();
    const os = this._offSource();

    setPose(this.viewer, xr.head.position, xr.head.quaternion);
    setPose(rs.gripSpace.pose, rh.grip.position, rh.grip.quaternion);
    setPose(rs.targetRaySpace.pose, rh.aim.position, rh.aim.quaternion);
    setPose(os.gripSpace.pose, oh.grip.position, oh.grip.quaternion);
    setPose(os.targetRaySpace.pose, oh.aim.position, oh.aim.quaternion);

    const ra = rs.gamepad.axes;
    const oa = os.gamepad.axes;
    oa[2] = oh.stick.x;
    oa[3] = oh.stick.y;
    ra[2] = 0;
    ra[3] = 0;
    const rb = rs.gamepad.buttons;
    const ob = os.gamepad.buttons;
    for (const b of rb) (b.value = 0), (b.pressed = false);
    for (const b of ob) (b.value = 0), (b.pressed = false);
    ob[0].value = oh.trigger;
    ob[0].pressed = oh.trigger > 0.5;

    // --- the scripted prologue on top
    if (this._active('walk')) {
      oa[2] = 0;
      oa[3] = -1; // full forward
      this._note('walk');
    }
    if (this._active('snapRight')) (ra[2] = 1), this._note('snapRight');
    if (this._active('snapLeft')) (ra[2] = -1), this._note('snapLeft');
    if (this._active('menuOpen') || this._active('menuClose')) {
      ob[5].pressed = true; // Y on the left controller (B on the right)
      ob[5].value = 1;
      this._note(this._active('menuOpen') ? 'menuOpen' : 'menuClose');
    }
    if (menu && menu.isOpen && this._active('aim')) {
      // point the racket hand's aim ray at the target item
      const i = menu.items.findIndex((it) => it.id === this.menuTarget);
      const r = menu.rects[i];
      if (r) {
        const lx = ((r.x + r.w / 2) / PX - 0.5) * SIZE;
        const ly = (0.5 - (r.y + r.h / 2) / PX) * SIZE;
        _w.copy(menu.panel.position).addScaledVector(menu.right, lx).addScaledVector(menu.up, ly); // world target
        // aim origin: the racket grip in the world
        shell.loco.poseToWorld(rh.grip, this._tmpPose || (this._tmpPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }));
        const o = this._tmpPose.position;
        _m.lookAt(o, _w, UP);
        _q.setFromRotationMatrix(_m);
        // back to rig space
        const yaw = shell.rig.rotation.y;
        const qy = new THREE.Quaternion().setFromAxisAngle(UP, -yaw);
        _v.copy(o).sub(shell.rig.position).applyQuaternion(qy);
        setPose(rs.targetRaySpace.pose, _v, qy.multiply(_q));
        this._note('aim');
      }
      if (this._active('click')) {
        rb[0].value = 1;
        rb[0].pressed = true;
        this._note('click');
      }
    }
    return this.frame;
  }

  _note(what) {
    if (this._done.has(what)) return;
    this._done.add(what);
    this.log.push({ what, t: Math.round(this.time * 100) / 100 });
  }

  get prologueDone() {
    return this.time > FAKE_SCRIPT[FAKE_SCRIPT.length - 1][1] + 0.2;
  }
}
