// Fake WebXR for the ?fakexr=1 debug mode: builds an XRFrame-shaped object
// (session.inputSources with grip/aim spaces and xr-standard gamepads,
// getPose, getViewerPose) every frame, so main.js's real XR frame handler,
// XRInput, HumanShell and the menu run in an ordinary browser tab.
//
// The poses come from RobotHuman (which plays the points), with a short
// scripted prologue on top that a person would do with the sticks and
// buttons: walk forward, snap turn right and back, open the pause menu with
// Y, go to the Match page and change the court, back, go to Settings ›
// Racket setup and press Grip roll's "+", back, back, close the menu. The laser is aimed with
// whichever hand main.js points with on that page (the off hand on the
// racket pages). Haptic pulses are recorded instead of felt.
// `headPitch` (radians, negative = look down) tilts the fake head, for a
// screenshot of the racket in your hand; `headYaw` (radians, + = to the
// left) turns it, for one of what is beside the court.
import * as THREE from 'three';
import { MENU_PX as PX, MENU_SIZE as SIZE } from '../ui/vrMenu.js';
const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const X_AXIS = new THREE.Vector3(1, 0, 0);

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

// The prologue: [start, end, what, target?, part?]. Times in seconds of
// fake-XR time. 'aim' points the laser at a menu item (part -1 / +1: a
// stepper's − / + button); a 'click' inside an aim pulls that hand's trigger.
export const FAKE_SCRIPT = Object.freeze([
  [1.2, 2.4, 'walk'],
  [2.8, 3.0, 'snapRight'],
  [3.5, 3.7, 'snapLeft'],
  [4.2, 4.7, 'menuOpen'], // (round 8 integration: held 0.5 s, as a player must mid-point: controllerWatch.js PAUSE_HOLD)
  [4.5, 5.3, 'aim', 'page:game'],
  [5.0, 5.1, 'click'],
  [5.4, 6.4, 'aim', 'surface'],
  [6.1, 6.2, 'click'],
  [6.5, 7.3, 'aim', 'back'],
  [7.0, 7.1, 'click'],
  // (round 8: Racket setup is on the Settings page)
  [7.4, 8.2, 'aim', 'page:settings'],
  [7.9, 8.0, 'click'],
  [8.3, 9.1, 'aim', 'page:racket'],
  [8.8, 8.9, 'click'],
  [9.2, 10.5, 'aim', 'gripRollDeg', 1],
  [10.1, 10.2, 'click'],
  [10.6, 11.4, 'aim', 'back'],
  [11.1, 11.2, 'click'],
  [11.5, 12.3, 'aim', 'back'],
  [12.0, 12.1, 'click'],
  [12.6, 12.7, 'menuClose'],
]);

const MENU_OPEN = FAKE_SCRIPT.find((st) => st[2] === 'menuOpen');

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
    this._menuTries = 0;
    this.headPitch = 0;
    this.headYaw = 0;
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

  // the 'aim' step running now, or null
  _aimStep() {
    for (const st of FAKE_SCRIPT) if (st[2] === 'aim' && this.time >= st[0] && this.time < st[1]) return st;
    return null;
  }

  // Advance and return the frame for this tick. ctx: {game, shell, menu, pause}
  next(dt, { game, shell, menu, pause = null }) {
    // (round 8 integration) the menu press, as a person makes it: mid-point B / Y must be held
    // (controllerWatch.js PauseHold) and a press right after your own hit waits for its release, so
    // until the menu is open the press is let go and made again (the prologue's clock waits, at most 20 times)
    const t0 = this.time;
    this.time += dt;
    if (menu && !menu.isOpen && t0 < MENU_OPEN[1] && this.time >= MENU_OPEN[1] && this._menuTries < 20) {
      this._menuTries++;
      this.time = MENU_OPEN[0] - 0.05;
    }
    this.hand = game.hand;
    const robot = this.robot;
    const xr = robot.update(dt, game, shell);
    const rh = xr.hands[this.hand];
    const oh = xr.hands[this.hand === 'left' ? 'right' : 'left'];
    const rs = this._racketSource();
    const os = this._offSource();

    if (this.headPitch || this.headYaw) setPose(this.viewer, xr.head.position, _qp.setFromAxisAngle(UP, this.headYaw).multiply(xr.head.quaternion).multiply(_q.setFromAxisAngle(X_AXIS, this.headPitch)));
    else setPose(this.viewer, xr.head.position, xr.head.quaternion);
    setPose(rs.gripSpace.pose, rh.grip.position, rh.grip.quaternion);
    setPose(rs.targetRaySpace.pose, rh.aim.position, rh.aim.quaternion);
    setPose(os.gripSpace.pose, oh.grip.position, oh.grip.quaternion);
    setPose(os.targetRaySpace.pose, oh.aim.position, oh.aim.quaternion);

    const ra = rs.gamepad.axes;
    const oa = os.gamepad.axes;
    const mover = shell.moveHand;
    const ma = mover === this.hand ? ra : oa; // (settings turnStick: the stick that moves you, and the one that turns you)
    const ta = ma === ra ? oa : ra;
    ma[2] = xr.hands[mover].stick.x;
    ma[3] = xr.hands[mover].stick.y;
    ta[2] = 0;
    ta[3] = 0;
    const rb = rs.gamepad.buttons;
    const ob = os.gamepad.buttons;
    for (const b of rb) (b.value = 0), (b.pressed = false);
    for (const b of ob) (b.value = 0), (b.pressed = false);
    ob[0].value = oh.trigger;
    ob[0].pressed = oh.trigger > 0.5;

    // --- the scripted prologue on top
    if (this._active('walk')) {
      ma[2] = 0;
      ma[3] = -1; // full forward
      this._note('walk');
    }
    if (this._active('snapRight')) (ta[2] = 1), this._note('snapRight');
    if (this._active('snapLeft')) (ta[2] = -1), this._note('snapLeft');
    if (this._active('menuOpen') || this._active('menuClose')) {
      ob[5].pressed = true; // Y on the left controller (B on the right)
      ob[5].value = 1;
      this._note(this._active('menuOpen') ? 'menuOpen' : 'menuClose');
    }
    const step = this._aimStep();
    if (menu && menu.isOpen && step) {
      // aim with the hand main.js points with on this page
      const racketPage = pause && (pause.page === 'racket' || pause.page === 'align');
      const hand = racketPage ? oh : rh;
      const src = racketPage ? os : rs;
      const pt = menu.itemPoint(step[3], step[4] || 0);
      if (pt) {
        const lx = (pt.x / PX - 0.5) * SIZE;
        const ly = (0.5 - pt.y / PX) * SIZE;
        _w.copy(menu.panel.position).addScaledVector(menu.right, lx).addScaledVector(menu.up, ly); // world target
        // aim origin: that hand's grip in the world
        shell.loco.poseToWorld(hand.grip, this._tmpPose || (this._tmpPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }));
        const o = this._tmpPose.position;
        _m.lookAt(o, _w, UP);
        _q.setFromRotationMatrix(_m);
        // back to rig space
        const yaw = shell.rig.rotation.y;
        const qy = new THREE.Quaternion().setFromAxisAngle(UP, -yaw);
        _v.copy(o).sub(shell.rig.position).applyQuaternion(qy);
        setPose(src.targetRaySpace.pose, _v, qy.multiply(_q));
        this._note(`aim:${step[3]}${step[4] ? (step[4] > 0 ? '+' : '-') : ''}`);
        if (this._active('click')) {
          const b = src.gamepad.buttons[0];
          b.value = 1;
          b.pressed = true;
          this._note(`click:${step[3]}`);
        }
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
