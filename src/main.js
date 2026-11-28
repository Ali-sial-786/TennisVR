// TennisVR browser entry: renderer, WebXR session, settings panel, and the
// frame loop that feeds input -> game -> presenter -> render.
//
// Three ways to run the same TennisGame:
//   headset   (Enter VR)  XRInput -> HumanShell (locomotion, spawns) -> game
//   desktop   (default)   AI vs AI exhibition behind the landing panel, with
//                         a broadcast camera; ?robot=1 puts RobotHuman on the
//                         near side through the real human pipeline (?fp=1
//                         watches from its eyes)
//   fake XR   (?fakexr=1) a scripted XRFrame through the real XR handler
// Debug: ?debug (window.__tvr), ?capture (preserveDrawingBuffer), ?seed=N,
// ?speed=K (K sim steps per frame), ?server=near|far (first server),
// ?nopanel (handled by index.html).
//
// The animation loop never throws: a frame that fails is logged once,
// shown on #status and in window.__tvr.lastError, and the loop carries on
// (an exception inside the XR frame would freeze the headset's view).
import * as THREE from 'three';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import { NEAR, FAR } from './core/constants.js';
import { createWorld } from './world/world.js';
import { XRInput } from './player/xrInput.js';
import { Vignette, FadeScreen } from './player/comfort.js';
import { loadSettings, saveSettings, bindSettingsPanel, cycleSetting, formatSetting } from './ui/settings.js';
import { VRMenu } from './ui/vrMenu.js';
import { GameAudio } from './audio/audio.js';
import { TennisGame } from './game/game.js';
import { HumanShell } from './game/humanShell.js';
import { RobotHuman } from './game/robotHuman.js';
import { Presenter } from './game/presenter.js';
import { BroadcastCamera, HeadCamera } from './game/broadcastCamera.js';
import { FakeXR } from './app/fakeXR.js';
import { ScoreBug } from './app/scoreBug.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const ROBOT = params.get('robot') === '1' || params.has('fakexr');
const FIRST_PERSON = params.get('fp') === '1';
const FAKE_XR = params.has('fakexr');
const SEED = params.has('seed') ? Number(params.get('seed')) || 1 : (Math.random() * 2 ** 31) | 0;
const SPEED = Math.max(1, Math.min(16, Number(params.get('speed')) || 1));
const QUALITY = params.get('quality') === 'low' ? 'low' : 'high';
const statusEl = document.getElementById('status');

const settings = loadSettings();

// ------------------------------------------------------------- renderer --
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('capture') });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = false;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(1);
renderer.xr.setFramebufferScaleFactor(1.2);
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.05, 250);
const rig = new THREE.Group(); // the player's XR rig: locomotion moves it, the camera rides in it
rig.name = 'xr-rig';
rig.add(camera);
scene.add(rig);

const world = createWorld(scene, { surface: settings.surface, quality: QUALITY });
const audio = new GameAudio({ volume: settings.volume, voice: settings.voice });
const input = new XRInput();
const vignette = new Vignette(camera);
vignette.setEnabled(settings.vignette);
const fade = new FadeScreen(camera);

const menu = new VRMenu({ items: [] });
scene.add(menu.object3D);

const presenter = new Presenter({ scene, world, audio, pulse: (hand, i, ms) => input.pulse(hand, i, ms), settings });
const broadcast = new BroadcastCamera(camera, { rng: mulberry(SEED + 7) });
const headCam = new HeadCamera(camera);
// On a monitor the callout toast is placed as if the head were 4 m in front
// of the lens and 0.75 m lower: a broadcast lower-third instead of a wall
// of text (in the headset it floats 2.2 m in front of your eyes).
const calloutEye = new THREE.Object3D();
const _ceOff = new THREE.Vector3();
function placeCalloutEye(cam, ahead, down) {
  cam.updateMatrixWorld();
  calloutEye.matrixWorld.copy(cam.matrixWorld);
  const e = cam.matrixWorld.elements;
  _ceOff.set(-e[8] * ahead - e[4] * down, -e[9] * ahead - e[5] * down, -e[10] * ahead - e[6] * down);
  calloutEye.matrixWorld.elements[12] += _ceOff.x;
  calloutEye.matrixWorld.elements[13] += _ceOff.y;
  calloutEye.matrixWorld.elements[14] += _ceOff.z;
  return calloutEye;
}

// The human shells: one on the camera rig (headset / fake XR), one on a
// detached rig for the desktop robot.
const xrShell = new HumanShell(rig, { settings, fade });
const scoreBug = new ScoreBug();
const robotRig = new THREE.Group();
const robotShell = new HumanShell(robotRig, { settings });
let robot = null;
let fake = null;

let game = null;
let mode = 'exhibition'; // 'exhibition' | 'robot' | 'xr'
let xrHidden = false;
let lastError = '';
let errorCount = 0;

function makeGame(kind) {
  const human = kind !== 'exhibition';
  const g = new TennisGame({
    nearPlayer: human ? 'human' : 'ai',
    mode: human ? settings.mode : 'match',
    difficulty: human ? settings.difficulty : 'pro',
    nearSkill: 'pro',
    surface: settings.surface,
    sets: human ? settings.sets : 1,
    hand: settings.hand,
    tossAssist: settings.tossAssist,
    swingScale: settings.swingScale,
    gripRollDeg: settings.gripRollDeg,
    gripPitchDeg: settings.gripPitchDeg,
    gripOffsetMm: settings.gripOffsetMm,
    seed: SEED,
    firstServer: FAKE_XR || params.get('server') === 'near' ? NEAR : params.get('server') === 'far' ? FAR : undefined,
  });
  return g;
}

function startGame(kind) {
  mode = kind;
  game = makeGame(kind);
  presenter.setGame(game);
  // a monitor view keeps the ball visible from far away; the headset never scales it
  presenter.minBallPixels = kind === 'xr' ? 0 : FIRST_PERSON ? 1.6 : 2.6;
  scoreBug.show(kind !== 'xr');
  if (kind === 'robot') {
    robot = new RobotHuman({ seed: SEED + 100, hand: settings.hand });
    robotRig.position.set(0, 0, 0);
    robotRig.rotation.set(0, 0, 0);
  }
  if (DEBUG) {
    window.__tvr.game = game;
    window.__tvr.robot = robot;
  }
}

// ---------------------------------------------------------------- menu --
const MENU_KEYS = ['mode', 'difficulty', 'surface', 'hand'];
const MENU_LABELS = { mode: 'Mode', difficulty: 'Opponent', surface: 'Surface', hand: 'Racket hand' };
function menuItems() {
  const items = [{ id: 'resume', label: 'Resume', tone: 'primary' }, { id: 'restart', label: game && game.mode === 'match' ? 'Restart match' : 'Restart' }];
  for (const k of MENU_KEYS) items.push({ id: k, label: MENU_LABELS[k], value: formatSetting(k, settings[k]) });
  items.push({ id: 'exit', label: FAKE_XR ? 'Exit (fake)' : 'Exit VR', tone: 'danger' });
  return items;
}

function openMenu() {
  if (menu.isOpen) return;
  presenter.callout.clear(); // the toast would draw over the panel
  menu.setItems(menuItems());
  menu.open(xrShell.input.head);
}
function closeMenu() {
  menu.close();
}

function onMenuAction(id) {
  if (id === 'resume') closeMenu();
  else if (id === 'restart') {
    game.restart();
    closeMenu();
  } else if (id === 'exit') {
    closeMenu();
    const s = renderer.xr.getSession();
    if (s) s.end().catch(() => {});
  } else if (MENU_KEYS.includes(id)) {
    applySetting(id, cycleSetting(id, settings[id]));
    saveSettings(settings);
    panel?.refresh();
    menu.setItems(menuItems());
  }
}

// ------------------------------------------------------------ settings --
function applySetting(key, value) {
  settings[key] = value;
  if (key === 'surface') {
    if (renderer.xr.isPresenting || FAKE_XR) {
      fade.fadeOut(0.15).then(() => {
        world.setSurface(value);
        game.configure({ surface: value });
        fade.fadeIn(0.25);
      });
    } else {
      world.setSurface(value);
      game.configure({ surface: value });
    }
  } else if (key === 'hand') {
    if (mode !== 'exhibition') game.configure({ hand: value });
    xrShell.applySettings({ hand: value });
    robotShell.applySettings({ hand: value });
    presenter.setHand(value);
  } else if (key === 'vignette') vignette.setEnabled(value);
  else if (key === 'volume') audio.setVolume(value);
  else if (key === 'voice') audio.setVoiceEnabled(value);
  else if (key === 'turnMode' || key === 'snapDeg' || key === 'moveSpeed') {
    xrShell.applySettings({ [key]: value });
    robotShell.applySettings({ [key]: value });
  } else if (mode !== 'exhibition') {
    // mode, sets, difficulty, tossAssist, swingScale and the grip trims
    game.configure({ [key]: value });
  }
}

let panel = null;
try {
  panel = bindSettingsPanel(document.getElementById('panel'), settings, (key, value) => applySetting(key, value));
} catch (err) {
  reportError(err);
}

// ----------------------------------------------------------- XR frame --
const _aim = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
let stepMs = 0;

// One headset frame. frame / refSpace are a real XRFrame and reference
// space, or the fake ones from ?fakexr=1.
function xrFrame(dt, frame, refSpace) {
  input.update(frame, refSpace);
  const racketHand = input.hands[settings.hand === 'left' ? 'left' : 'right'];
  const offHand = input.hands[settings.hand === 'left' ? 'right' : 'left'];

  // pause menu: B / Y on either controller toggles it
  const bPressed = (input.hands.left && input.hands.left.pressed.b) || (input.hands.right && input.hands.right.pressed.b);
  if (bPressed) {
    if (menu.isOpen) closeMenu();
    else openMenu();
  }
  if (menu.isOpen) {
    // the laser is on the racket hand; the other hand stands in if it's missing
    const pointer = racketHand && racketHand.tracked && racketHand.aim.valid ? racketHand : offHand && offHand.tracked && offHand.aim.valid ? offHand : null;
    const aim = pointer ? xrShell.loco.poseToWorld(pointer.aim, _aim) : null;
    const id = menu.update(aim, !!(pointer && pointer.pressed.trigger));
    if (menu.hoverChanged && menu.hoveredId && pointer) input.pulse(pointer.handedness, 0.12, 10);
    if (id) onMenuAction(id);
  } else {
    // A / X: re-centre to the current spot, skip the wait after a point
    const aPressed = (input.hands.left && input.hands.left.pressed.a) || (input.hands.right && input.hands.right.pressed.a);
    if (aPressed) game.skip();
  }
  xrShell.menuOpen = menu.isOpen;
  const inp = xrShell.update(dt, input, game);
  game.paused = menu.isOpen || xrHidden;
  const t0 = performance.now();
  game.step(Math.min(dt, 1 / 30), inp);
  stepMs = performance.now() - t0;
  if (fake && robot) robot.observe(game.events);

  vignette.update(dt, xrShell.loco.speed, xrShell.loco.isTurning);
  fade.update(dt);
  presenter.update(game.paused ? 0 : dt, camera, inp);
}

// ------------------------------------------------------- desktop frame --
const SUB = 1 / 90;
function desktopFrame(dt) {
  const n = Math.min(4, Math.max(1, Math.ceil(dt / SUB - 1e-6)));
  const h = dt / n;
  const t0 = performance.now();
  for (let k = 0; k < SPEED; k++) {
    for (let i = 0; i < n; i++) {
      if (mode === 'robot') {
        const xr = robot.update(h, game, robotShell);
        const inp = robotShell.update(h, xr, game);
        const from = game.events.length;
        game.step(h, inp);
        robot.observe(game.events, from);
      } else game.step(h, null);
    }
  }
  stepMs = (performance.now() - t0) / (n * SPEED);
  // nobody presses A/X for the robot: start a new match after match point
  if (mode === 'robot' && game.state === 'matchOver' && game.stateTime > 10) game.restart();
  fade.update(dt);
  const fp = mode === 'robot' && FIRST_PERSON;
  if (fp) headCam.update(dt * SPEED, robotShell.input.head.position, game);
  else broadcast.update(dt * SPEED, game, presenter, camera.aspect);
  presenter.update(dt * SPEED, camera, mode === 'robot' ? robotShell.input : null, fp ? camera : placeCalloutEye(camera, 4.2, 0.75));
  scoreBug.update(game);
}

// --------------------------------------------------------------- loop --
let lastMs = null;
let fpsAvg = 72;
let frameMsAvg = 0;
const stats = { calls: 0, triangles: 0, fps: 0, frameMs: 0, stepMs: 0, geometries: 0, textures: 0, programs: 0 };

function onFrame(timeMs, frame) {
  const raw = lastMs === null ? 1 / 72 : (timeMs - lastMs) / 1000;
  lastMs = timeMs;
  const dt = Math.min(0.1, Math.max(0, raw));
  const f0 = performance.now();
  try {
    if (frame) xrFrame(dt, frame, renderer.xr.getReferenceSpace());
    else if (FAKE_XR) {
      const fx = fake.next(Math.min(dt, 1 / 30), { game, shell: xrShell, menu });
      xrFrame(Math.min(dt, 1 / 30), fx, fake.refSpace);
      // not presenting: pose the camera inside the rig as three's XR camera would
      camera.position.copy(input.head.position);
      camera.quaternion.copy(input.head.quaternion);
    } else desktopFrame(dt);
    renderer.render(scene, camera);
  } catch (err) {
    reportError(err);
  }
  const info = renderer.info;
  stats.calls = info.render.calls;
  stats.triangles = info.render.triangles;
  stats.geometries = info.memory.geometries;
  stats.textures = info.memory.textures;
  stats.programs = info.programs ? info.programs.length : 0;
  if (raw > 0) fpsAvg += (1 / raw - fpsAvg) * 0.05;
  frameMsAvg += (performance.now() - f0 - frameMsAvg) * 0.05;
  stats.fps = fpsAvg;
  stats.frameMs = frameMsAvg;
  stats.stepMs = stepMs;
}

function reportError(err) {
  errorCount++;
  const msg = String((err && (err.stack || err.message)) || err);
  if (!lastError) {
    lastError = msg;
    console.error('[TennisVR] frame error (logged once):', err);
    if (statusEl) statusEl.textContent = `Something went wrong: ${(err && err.message) || err}`;
  }
  if (window.__tvr) {
    window.__tvr.lastError = lastError;
    window.__tvr.errorCount = errorCount;
  }
}

// ------------------------------------------------------------ sessions --
function onSessionStart() {
  const session = renderer.xr.getSession();
  audio.resume();
  audio.crowd('ambient');
  try {
    if (session && session.supportedFrameRates && Array.from(session.supportedFrameRates).includes(90) && session.updateTargetFrameRate) {
      session.updateTargetFrameRate(90).catch(() => {});
    }
  } catch {
    /* not supported */
  }
  xrHidden = false;
  if (session) {
    session.addEventListener('visibilitychange', () => {
      xrHidden = session.visibilityState !== 'visible';
      if (xrHidden) openMenu();
    });
  }
  camera.position.set(0, 0, 0);
  camera.quaternion.identity();
  rig.position.set(0, 0, 0);
  rig.rotation.set(0, 0, 0);
  xrShell.loco.velocity.set(0, 0, 0);
  closeMenu();
  startGame('xr');
  showHowTo();
}

function onSessionEnd() {
  closeMenu();
  xrHidden = false;
  fade.set(0);
  camera.fov = 34;
  layoutView();
  rig.position.set(0, 0, 0);
  rig.rotation.set(0, 0, 0);
  startGame(ROBOT ? 'robot' : 'exhibition');
}

// First time in the headset: how to move, swing and serve.
function showHowTo() {
  let seen = false;
  try {
    seen = localStorage.getItem('tennisvr.howto') === '1';
    localStorage.setItem('tennisvr.howto', '1');
  } catch {
    /* storage blocked: show it every time */
  }
  if (seen && !FAKE_XR) return;
  const off = settings.hand === 'left' ? 'right' : 'left';
  const c = presenter.callout;
  c.show('MOVE', { sub: `${cap(off)} stick runs · ${settings.hand} stick turns`, seconds: 3.4 });
  c.show('SWING', { sub: 'Your controller is the racket', seconds: 3.0 });
  c.show('SERVE', { sub: `Lift the ball in your ${off} hand, let go, hit it`, seconds: 3.6 });
  c.show('PAUSE', { sub: 'B or Y opens the menu · A or X re-centres', seconds: 3.0 });
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

renderer.xr.addEventListener('sessionstart', () => {
  try {
    onSessionStart();
  } catch (err) {
    reportError(err);
  }
});
renderer.xr.addEventListener('sessionend', () => {
  try {
    onSessionEnd();
  } catch (err) {
    reportError(err);
  }
});

// --------------------------------------------------------------- setup --
function mulberry(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

if (DEBUG) {
  // __tvr.pauseWhen = (event, game) => bool freezes the game on that event
  // (screenshots of exact moments); __tvr.resume() carries on.
  presenter.onEvent = (e) => {
    const t = window.__tvr;
    if (t.pauseWhen && t.pauseWhen(e, game)) {
      game.paused = true;
      t.pausedOn = e.type;
      t.pauseWhen = null;
    }
    t.counts[e.type] = (t.counts[e.type] || 0) + 1;
    if (e.type === 'call') t.calls.push(e.text);
  };
  window.__tvr = {
    counts: {},
    calls: [],
    pauseWhen: null,
    pausedOn: null,
    resume() {
      game.paused = false;
      window.__tvr.pausedOn = null;
    }, game: null, world, settings, stats, presenter, renderer, scene, camera, input, menu, xrShell, robotShell, robot: null, fake: null, lastError: '', errorCount: 0, xrFrame, applySetting, onMenuAction };
}

if (FAKE_XR) {
  mode = 'xr';
  game = makeGame('xr');
  presenter.setGame(game);
  robot = new RobotHuman({ seed: SEED + 100, hand: settings.hand });
  fake = new FakeXR({ robot, hand: settings.hand });
  scoreBug.show(false);
  camera.fov = 90;
  camera.updateProjectionMatrix();
  if (DEBUG) {
    window.__tvr.game = game;
    window.__tvr.robot = robot;
    window.__tvr.fake = fake;
  }
  showHowTo();
} else startGame(ROBOT ? 'robot' : 'exhibition');

// Enter VR button (three's VRButton, restyled by index.html)
const slot = document.getElementById('vr-slot');
let vrButton = null;
if (slot) {
  const button = VRButton.createButton(renderer, { optionalFeatures: ['local-floor', 'bounded-floor'] });
  vrButton = button;
  slot.appendChild(button);
  // the click is a user gesture: start the audio while we have it
  button.addEventListener('click', () => audio.resume(), { capture: true });
}
if (!('xr' in navigator) && statusEl) statusEl.textContent = 'WebXR isn’t available in this browser. Watching an exhibition match instead.';
else if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr
    .isSessionSupported('immersive-vr')
    .then((ok) => {
      if (ok) return;
      if (vrButton && vrButton.tagName === 'BUTTON') vrButton.disabled = true; // index.html greys out a disabled button
      if (statusEl && !statusEl.textContent) statusEl.textContent = 'No VR headset found. Watching an exhibition match. Open this page in the Meta Quest Browser to play.';
    })
    .catch(() => {});
}

// desktop sound starts on the first click or key (browsers require a gesture)
const startAudio = () => {
  if (audio.resume() !== 'unavailable') audio.crowd('ambient');
  window.removeEventListener('pointerdown', startAudio);
  window.removeEventListener('keydown', startAudio);
};
window.addEventListener('pointerdown', startAudio);
window.addEventListener('keydown', startAudio);

// Desktop view: with the panel open on a wide screen, shift the picture so
// the court sits in the free area to the right of it.
function layoutView() {
  if (renderer.xr.isPresenting) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  renderer.setSize(w, h);
  presenter.viewportHeight = h;
  const panelOpen = !document.body.classList.contains('panel-hidden') && w >= 900;
  const shift = panelOpen ? Math.min(452, w * 0.4) / 2 : 0;
  if (shift > 0) camera.setViewOffset(w, h, -shift, 0, w, h);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', layoutView);
new MutationObserver(layoutView).observe(document.body, { attributes: true, attributeFilter: ['class'] });
layoutView();

// desktop: pause the exhibition while the tab is hidden
document.addEventListener('visibilitychange', () => {
  if (!renderer.xr.isPresenting && game) game.paused = document.hidden;
  lastMs = null;
});

renderer.setAnimationLoop(onFrame);
