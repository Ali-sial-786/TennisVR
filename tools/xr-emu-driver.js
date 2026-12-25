// Dev-only driver for tools/xr-emu.mjs: plays the emulated Quest 3 of the
// Immersive Web Emulation Runtime (iwer, a devDependency) with the game's
// own scripted player. Nothing in index.html or src/ imports this file; the
// tool loads it into the page from the Vite dev server after iwer has been
// installed as navigator.xr.
//
// Every frame, BEFORE iwer starts its XR frame (the tool's init script calls
// window.__xremuPreFrame first in each animation-frame batch), it:
//   1. runs RobotHuman (src/game/robotHuman.js) for the coming game step, the
//      same way src/app/fakeXR.js does. The robot writes what a headset
//      reports: the head and both controllers' GRIP poses in the reference
//      space (= the locomotion rig's local space; iwer's 'local-floor' is
//      its global space), the off-hand stick and trigger;
//   2. hands those to the emulated device as a real runtime would supply
//      them: the head as the viewer pose (standing 0.43 m off the reference
//      space's origin, as in a real room); each controller as its TARGET-RAY
//      pose = grip x gripOffset^-1 (iwer derives the grip space from the ray
//      with the Touch Plus profile's grip offset, as Quest does), the stick
//      through the inverse of XRInput's dead zone, the trigger and the B / Y,
//      A / X buttons as gamepad values;
//   3. plays FAKE_SCRIPT's prologue on top (walk, snap turns, Y opens the
//      menu, the laser aims at items and the trigger clicks them), aiming
//      with whichever hand main.js points with on that page.
// So main.js's real XR frame handler reads all of it back through
// XRSession.inputSources / XRFrame.getPose / getViewerPose / Gamepad.
//
// The game step's dt is predicted from the last XR frame time (the frame
// rate governor's last timestamp) and clamped like main.js / HumanShell
// clamp it, so the robot's poses are for the same instant the game steps to.
// While __tvr.pausedOn is set (the tool freezing a moment) the device is held
// still, except for the look-around overrides (headPitch, headYaw).
import * as THREE from 'three';
import { RobotHuman } from '../src/game/robotHuman.js';
import { FAKE_SCRIPT } from '../src/app/fakeXR.js';
import { MENU_PX as PX, MENU_SIZE as SIZE } from '../src/ui/vrMenu.js';

const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const DEAD_ZONE = 0.15; // XRInput's default
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _w = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
const _aimHead = new THREE.Vector3();
const _aimFwd = new THREE.Vector3();
const _pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };

const BUTTON = { trigger: 'trigger', squeeze: 'squeeze', stick: 'thumbstick' };
const faceButton = (side, which) => (which === 'upper' ? (side === 'left' ? 'y-button' : 'b-button') : side === 'left' ? 'x-button' : 'a-button');
const clamp1 = (v) => Math.max(-1, Math.min(1, v));

// stick value as XRInput reports it (dead-zoned, rescaled) -> raw axes
function rawStick(x, y, out) {
  const m = Math.sqrt(x * x + y * y);
  if (m < 1e-6) {
    out.x = out.y = 0;
    return out;
  }
  const k = (DEAD_ZONE + Math.min(1, m) * (1 - DEAD_ZONE)) / m;
  out.x = clamp1(x * k);
  out.y = clamp1(y * k);
  return out;
}

export function installDriver({ seed = 104, script = true } = {}) {
  const IWER = window.IWER;
  const device = window.__xrDevice;
  if (!IWER || !device) throw new Error('xr-emu driver: iwer is not installed');
  // (round 8) the robot's hands move by the game's clamped step a frame, not in real time: the racket's
  // velocity must not be rescaled to the (long, software-GL) real frame interval (src/player/xrInput.js frameDtCap)
  if (window.__tvr && window.__tvr.input) window.__tvr.input.frameDtCap = 1 / 30;
  const layout = IWER.metaQuestTouchPlus.layout;
  const gripOffsetInv = {
    left: new THREE.Matrix4().fromArray(layout.left.gripOffsetMatrix).invert(),
    right: new THREE.Matrix4().fromArray(layout.right.gripOffsetMatrix).invert(),
  };

  const drv = {
    seed,
    script, // play FAKE_SCRIPT's prologue at the start of the first session
    sessions: 0,
    inSession: false,
    robot: null,
    time: 0, // game-step seconds driven in this session
    frames: 0,
    log: [], // prologue steps as they ran: {what, t}
    snaps: [], // state just before and after each prologue step
    haptics: [], // pulses that reached the emulated actuators: {hand, intensity, ms, t}
    // overrides
    headOffset: { x: 0.35, z: -0.25 }, // where the head stands in the reference space (m)
    headPitch: 0, // radians, negative looks down
    headYaw: 0,
    stick: null, // {x, y} forces the off-hand stick (as XRInput reports it)
    turnStick: null, // {x} forces the racket-hand stick
    aim: null, // {id, part}: point the laser at a menu item
    pulls: 0, // frames left to hold the pointing hand's trigger
    presses: [], // [{side, button, frames}]
    racketTrigger: 0, // frames left to hold the racket-hand trigger
    readyPresses: 0, // (round 8) the ready step's trigger pulls so far
    _readyAt: -1,
    // (round 8 integration) a card that holds the game waiting for you (src/app/tourFlow.js flow.hold: the
    // pre-match card when the opponent serves first, the tournament's draw and champion panels) is answered
    // with the racket-hand trigger as a player would (src/app/okButton.js: the trigger is the OK once the
    // card has been up OK.guard s), in every scenario; a scenario that wants to look at one first sets it false
    answerCards: true,
    cardsAnswered: 0,
    _lastDown: {}, // the buttons down on the last frame ('left:upper': true)
    _cardSince: -1,
    _cardAt: -1,
    offOnHandle: false, // the off-hand controller on the racket handle above the racket hand (two-handed backhand)
    armUp: false, // the racket arm straight up above the head, controller pointing up (Measure me)
    freezeWhen: null, // (tvr, drv) => bool: checked before each frame; freezes the game on true
    frozeOn: null,
    dtLog: { predicted: 0 }, // the last game step the driver predicted
    _offset: 0.3, // ms from this hook to iwer's frame time (learnt)
    _hookAt: 0,
    _prevStep: null,
    _prevNow: 0,
    // the driver's own cost (RobotHuman runs here, outside the game's frame) and the frame intervals it saw
    stats: { frames: 0, intervalSum: 0, intervalMax: 0, robotSum: 0, robotMax: 0 },
    _done: new Set(),
    _stick: { x: 0, y: 0 },
    _held: false,
  };

  const ctl = (side) => device.controllers[side];

  // haptic pulses: iwer's actuator hook (they are recorded, not felt)
  for (const side of ['left', 'right']) {
    const act = ctl(side).inputSource.gamepad.hapticActuators[0];
    if (act) act[IWER.P_GAMEPAD].onPulse = (intensity, ms) => drv.haptics.push({ hand: side, intensity, ms, t: Math.round(drv.time * 1000) / 1000 });
  }

  function note(what) {
    if (drv._done.has(what)) return;
    drv._done.add(what);
    drv.log.push({ what, t: Math.round(drv.time * 100) / 100 });
  }

  function snapshot(tag) {
    const t = window.__tvr;
    const h = t.xrShell.headWorld(new THREE.Vector3());
    drv.snaps.push({
      tag,
      t: Math.round(drv.time * 1000) / 1000,
      head: [h.x, h.y, h.z],
      rigYaw: t.xrShell.rig.rotation.y,
      rig: [t.xrShell.rig.position.x, t.xrShell.rig.position.z],
      headYawWorld: t.xrShell.loco.headYawWorld(),
      menuOpen: t.menu.isOpen,
      page: t.pause.page,
      surface: t.settings.surface,
      roll: t.settings.gripRollDeg,
    });
  }

  const activeStep = (what) => FAKE_SCRIPT.some(([a, b, w]) => w === what && drv.time >= a && drv.time < b);
  const aimStep = () => FAKE_SCRIPT.find((st) => st[2] === 'aim' && drv.time >= st[0] && drv.time < st[1]) || null;
  const stepKey = () =>
    FAKE_SCRIPT.filter(([a, b]) => drv.time >= a && drv.time < b)
      .map((s) => s[2] + (s[3] ? ':' + s[3] : ''))
      .join('|');

  function startSession() {
    drv.sessions++;
    // (drv.makePlayer: another scripted player, e.g. the clumsy NoviceHuman of the 'easy' scenario)
    drv.robot = drv.makePlayer ? drv.makePlayer({ seed: drv.seed + drv.sessions, hand: window.__tvr.settings.hand }) : new RobotHuman({ seed: drv.seed + drv.sessions, hand: window.__tvr.settings.hand });
    drv.time = 0;
    drv.frames = 0;
    drv.readyPresses = 0;
    drv._readyAt = -1;
    drv._cardSince = -1;
    drv._cardAt = -1;
    drv._prevStep = '';
    drv.frozeOn = null;
    const tvr = window.__tvr;
    // the robot learns what happened from the game's events (presenter hook)
    if (!drv._hooked) {
      drv._hooked = true;
      const prev = tvr.presenter.onEvent;
      tvr.presenter.onEvent = (e) => {
        if (prev) prev(e);
        if (drv.robot && drv.inSession && tvr.renderer.xr.isPresenting) drv.robot.observe([e]);
      };
    }
  }

  // world target of a menu item -> the pointing hand's target ray, rig-local
  function aimRay(hand, it, sideName) {
    const t = window.__tvr;
    const menu = t.menu;
    const pt = menu.itemPoint(it.id, it.part || 0);
    if (!pt) return false;
    _w.copy(menu.panel.position)
      .addScaledVector(menu.right, (pt.x / PX - 0.5) * SIZE)
      .addScaledVector(menu.up, (0.5 - pt.y / PX) * SIZE);
    const shell = t.xrShell;
    shell.loco.poseToWorld(hand.grip, _pose);
    // (closing pass, verification) a person pointing at the menu brings the hand back in front of the body;
    // the scripted player's hand stays where its swing was when the menu paused the rally, and from a
    // follow-through beyond or beside the panel (1.2 m ahead of the head) the ray could not reach the
    // bottom row (Exit VR): seen once the CPU served sooner and the menu opened mid-rally more often. So
    // the pointing hand goes to a rest position: 0.3 m ahead of the head toward the panel, 0.45 m lower,
    // 0.2 m to its own side.
    t.xrShell.headWorld(_aimHead);
    _aimFwd.copy(menu.panel.position).sub(_aimHead);
    _aimFwd.y = 0;
    if (_aimFwd.lengthSq() > 1e-6) {
      _aimFwd.normalize();
      const sgn = sideName === 'left' ? -1 : 1;
      _pose.position.set(_aimHead.x + _aimFwd.x * 0.3 - _aimFwd.z * 0.2 * sgn, _aimHead.y - 0.45, _aimHead.z + _aimFwd.z * 0.3 + _aimFwd.x * 0.2 * sgn);
    }
    _m.lookAt(_pose.position, _w, UP); // -Z toward the item
    _q.setFromRotationMatrix(_m);
    _qy.setFromAxisAngle(UP, -shell.rig.rotation.y);
    _p.copy(_pose.position).sub(shell.rig.position).applyQuaternion(_qy);
    _q2.copy(_qy).multiply(_q);
    return true;
  }

  function setController(side, position, quaternion) {
    const c = ctl(side);
    c.position.set(position.x, position.y, position.z);
    c.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
  }

  function applyHead(xr) {
    const hp = xr.head.position;
    // the player stands off the reference-space origin, as in a real room
    // (RobotHuman keeps its head at the origin: a turn about the head and a
    // turn about the rig would then look the same)
    const ox = drv.headOffset.x;
    const oz = drv.headOffset.z;
    _q.copy(xr.head.quaternion);
    if (drv.headYaw) _q.multiply(_q2.setFromAxisAngle(UP, drv.headYaw));
    if (drv.headPitch) _q.multiply(_q2.setFromAxisAngle(X_AXIS, drv.headPitch));
    device.position.set(hp.x + ox, hp.y, hp.z + oz);
    device.quaternion.set(_q.x, _q.y, _q.z, _q.w);
  }

  function preFrame() {
    const tvr = window.__tvr;
    const session = device.activeSession;
    if (!session || !tvr) {
      drv.inSession = false;
      return;
    }
    if (!tvr.renderer.xr.isPresenting || !tvr.game || !tvr.game.nearIsHuman) return; // three is still setting the session up
    if (!drv.inSession) {
      drv.inSession = true;
      startSession();
    }
    const robot = drv.robot;
    const game = tvr.game;
    const shell = tvr.xrShell;
    const gov = tvr.perfGov.xr;

    // learn the gap between this hook and iwer's frame time (planning frames excluded)
    if (drv._hookAt > 0 && gov._last > 0) {
      const gap = gov._last - drv._hookAt;
      if (gap >= 0 && gap < 8) drv._offset += (gap - drv._offset) * 0.1;
    }
    const now = performance.now();
    drv._hookAt = now;
    if (drv._prevNow > 0) {
      const iv = now - drv._prevNow;
      const S = drv.stats;
      S.frames++;
      S.intervalSum += iv;
      if (iv > S.intervalMax) S.intervalMax = iv;
    }
    drv._prevNow = now;

    if (!drv.frozeOn && drv.freezeWhen && drv.freezeWhen(tvr, drv)) {
      drv.frozeOn = 'freezeWhen';
      drv.freezeWhen = null;
      tvr.freeze('xr-emu');
    }
    if (tvr.pausedOn) {
      // hold the device where it is; only the look-around overrides apply
      drv._held = true;
      applyHead(robot.xr);
      return;
    }
    drv._held = false;

    // the step main.js is about to take: (frame time - last frame time), clamped
    const first = !(gov._last > 0) || drv.frames === 0;
    const dt = first ? 1 / 72 : Math.min(0.1, Math.max(0, (now + drv._offset - gov._last) / 1000));
    const h = Math.min(dt, 1 / 30);
    drv.dtLog.predicted = h;
    drv.frames++;
    drv.time += h;

    const r0 = performance.now();
    const xr = robot.update(h, game, shell);
    const rc = performance.now() - r0;
    drv.stats.robotSum += rc;
    if (rc > drv.stats.robotMax) drv.stats.robotMax = rc;
    const hand = game.hand;
    const off = hand === 'left' ? 'right' : 'left';
    const rh = xr.hands[hand];
    const oh = xr.hands[off];

    applyHead(xr);
    if (drv.armUp) {
      // stand tall, racket arm straight up: the grip 0.55 m above the eyes, a little to the racket side
      rh.grip.position.copy(xr.head.position).add(_p.set(hand === 'left' ? -0.18 : 0.18, 0.55, 0));
      rh.grip.quaternion.setFromAxisAngle(X_AXIS, Math.PI / 2); // the controller's handle (-Z) pointing up
    }
    if (drv.offOnHandle) {
      // the off controller TWO_HAND.above up the racket's handle from the racket hand, as a two-hander holds it
      _w.set(0, 1, 0).applyQuaternion(game.racket.mountQuaternion).applyQuaternion(rh.grip.quaternion);
      oh.grip.position.copy(rh.grip.position).addScaledVector(_w, 0.1);
      oh.grip.quaternion.copy(rh.grip.quaternion);
    }
    // grips -> target rays (iwer: grip = ray x gripOffset)
    for (const side of ['left', 'right']) {
      const g = xr.hands[side].grip;
      _m.compose(g.position, g.quaternion, ONE).multiply(gripOffsetInv[side]);
      _m.decompose(_p, _q, _s);
      setController(side, _p, _q);
    }

    // sticks and buttons, as the robot wants them
    let sx = xr.hands[tvr.xrShell.moveHand].stick.x;
    let sy = xr.hands[tvr.xrShell.moveHand].stick.y;
    let tx = 0;
    let offTrigger = oh.trigger;
    // (round 8) the ready step (src/ui/tutorial.js), at a session start while the racket hand was never chosen:
    // the player answers with the racket hand's trigger, the off hand's stays still (its toss trigger would
    // choose that hand); "Playing seated?" never comes for the emulator's standing height
    const W = tvr.warmup;
    if (W && W.active && W.step === 'ready') {
      offTrigger = 0;
      if (W.readyPhase === 'hand' && W.stepTime > 0.5 && drv.readyPresses < 3 && drv.racketTrigger === 0 && W.stepTime - drv._readyAt > 0.5) {
        drv.racketTrigger = 3;
        drv.readyPresses++;
        drv._readyAt = W.stepTime;
        note('ready');
      }
    }
    // (round 8 integration) a held card: the racket trigger after a second up (more than OK.guard), again every 1.5 s while it holds
    const F = tvr.flow;
    if (drv.answerCards && F && F.hold && !(W && W.active) && !tvr.menu.isOpen) {
      if (drv._cardSince < 0) drv._cardSince = drv.time;
      else if (drv.racketTrigger === 0 && drv.time - drv._cardSince > 1 && drv.time - drv._cardAt > 1.5) {
        drv.racketTrigger = 3;
        drv._cardAt = drv.time;
        drv.cardsAnswered++;
        note(`card ${F.await || ''}`);
      }
    } else drv._cardSince = -1;
    let pointTrigger = false;
    const pressed = {};

    // ---- the scripted prologue on top (first session only)
    if (drv.script && drv.sessions === 1) {
      const key = stepKey();
      if (key !== drv._prevStep) {
        snapshot(`${drv._prevStep || 'start'} -> ${key || 'none'}`);
        drv._prevStep = key;
      }
      if (activeStep('walk')) {
        sx = 0;
        sy = -1;
        note('walk');
      }
      if (activeStep('snapRight')) (tx = 1), note('snapRight');
      if (activeStep('snapLeft')) (tx = -1), note('snapLeft');
      if (activeStep('menuOpen') || activeStep('menuClose')) {
        pressed[`${off}:upper`] = true; // Y on the left controller (B on the right)
        note(activeStep('menuOpen') ? 'menuOpen' : 'menuClose');
      }
      const st = aimStep();
      if (st && tvr.menu.isOpen) {
        drv._scriptAim = { id: st[3], part: st[4] || 0 };
        note(`aim:${st[3]}${st[4] ? (st[4] > 0 ? '+' : '-') : ''}`);
        if (activeStep('click')) {
          pointTrigger = true;
          note(`click:${st[3]}`);
        }
      } else drv._scriptAim = null;
    }

    // ---- the tool's overrides
    if (drv.stick) (sx = drv.stick.x), (sy = drv.stick.y);
    if (drv.turnStick) tx = drv.turnStick.x;
    if (drv.pulls > 0) {
      drv.pulls--;
      pointTrigger = true;
    }
    const busy = {};
    for (let i = 0; i < drv.presses.length; i++) {
      const p = drv.presses[i];
      const k = `${p.side}:${p.button}`;
      if (p.wait) {
        // (a later press of a button still held: one frame with it let go first, then its own time)
        if (busy[k]) continue;
        p.wait = false;
        p.gap = true;
        busy[k] = true;
        continue;
      }
      busy[k] = true;
    }
    for (let i = drv.presses.length - 1; i >= 0; i--) {
      const p = drv.presses[i];
      if (p.wait) continue;
      if (p.gap) {
        p.gap = false;
        if (p.ms > 0) p.until = performance.now() + p.ms;
        continue; // (this frame: let go)
      }
      pressed[`${p.side}:${p.button}`] = true;
      if (--p.frames <= 0 && !(p.until > performance.now())) drv.presses.splice(i, 1);
    }

    // the laser: aim the hand main.js points with on this page
    const aimIt = drv.aim || drv._scriptAim;
    let pointer = null;
    if (aimIt && tvr.menu.isOpen) {
      const racketPage = tvr.pause.page === 'racket' || tvr.pause.page === 'align' || tvr.pause.page === 'measure';
      pointer = racketPage ? off : hand;
      if (aimRay(xr.hands[pointer], aimIt, pointer)) setController(pointer, _p, _q2);
      else pointer = null;
    }

    const L = ctl(off);
    const R = ctl(hand);
    rawStick(sx, sy, drv._stick);
    // (settings turnStick: which stick moves you and which one turns you)
    ctl(tvr.xrShell.moveHand).updateAxes('thumbstick', drv._stick.x, drv._stick.y);
    ctl(tvr.xrShell.turnHand).updateAxes('thumbstick', clamp1(tx), 0);
    const racketTrig = drv.racketTrigger > 0 ? (drv.racketTrigger--, 1) : 0;
    L.updateButtonValue(BUTTON.trigger, pointer === off && pointTrigger ? 1 : Math.max(0, Math.min(1, offTrigger)));
    R.updateButtonValue(BUTTON.trigger, (pointer === hand && pointTrigger) || racketTrig ? 1 : Math.max(0, Math.min(1, rh.trigger || 0)));
    // the grips as the scripted player holds them (round 5b: a player who holds the ball hand's grip all the time)
    L.updateButtonValue(BUTTON.squeeze, Math.max(0, Math.min(1, oh.squeeze || 0)));
    R.updateButtonValue(BUTTON.squeeze, Math.max(0, Math.min(1, rh.squeeze || 0)));
    for (const side of ['left', 'right']) {
      const c = ctl(side);
      c.updateButtonValue(faceButton(side, 'upper'), pressed[`${side}:upper`] ? 1 : 0);
      c.updateButtonValue(faceButton(side, 'lower'), pressed[`${side}:lower`] ? 1 : 0);
      c.updateButtonValue(BUTTON.stick, pressed[`${side}:stick`] ? 1 : 0);
      for (const b of ['upper', 'lower', 'stick']) drv._lastDown[`${side}:${b}`] = !!pressed[`${side}:${b}`];
    }
  }

  // tool helpers
  // (ms: held at least this long too, wall clock)
  // (round 8 integration) a press of a button still held from the last press starts after that one is let
  // go, with one frame let go between: two quick B / Y presses (each held 0.5 s, frames ~0.36 s apart on this
  // machine) used to merge into one hold, so the second never closed the menu (lefty)
  drv.press = (side, button, frames = 3, ms = 0) => {
    // (also when the button was down on the last frame: its press just ended, or a scripted step held it)
    const wait = drv.presses.some((q) => q.side === side && q.button === button) || !!drv._lastDown[`${side}:${button}`];
    drv.presses.push({ side, button, frames, ms, wait, gap: false, until: ms > 0 ? performance.now() + ms : 0 });
  };
  // B / Y (round 8: mid-rally the menu needs it held 0.3 s, so it is always held 0.5 s; in the menu only the press counts)
  drv.pressMenu = () => drv.press(window.__tvr.settings.hand === 'left' ? 'right' : 'left', 'upper', 3, 500);
  drv.click = (frames = 3) => {
    drv.pulls = frames;
  };
  drv.prologueDone = () => drv.time > FAKE_SCRIPT[FAKE_SCRIPT.length - 1][1] + 0.2;

  window.__xremuPreFrame = preFrame;
  window.__xremu = drv;
  return drv;
}
