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
// Headset tuning: ?fbscale=1.2 (framebuffer scale, 0.5-1.5), ?hz=90 (target
// refresh rate if the headset offers it: 72 / 80 / 90 / 120), ?foveation=1,
// ?quality=low|high (venue detail). Each one pins that value over the
// graphics tier.
//
// Graphics (settings.graphics, tiers in src/app/perfGovernor.js): 'auto'
// starts each session at the tier stored for this device ('tennisvr.perf')
// and the frame-rate governor steps it down when frames come late. A step
// lowers the refresh rate (updateTargetFrameRate) and raises the fixed
// foveation at once; the framebuffer scale (three reads it only in
// setSession) and the venue detail (rebuilding the world costs a few hundred
// ms on desktop, far more on a Quest) change for the next session: the venue
// is rebuilt at session end, back on the 2D page. setSession is wrapped so the
// tier, including the first launch's hint from supportedFrameRates, is chosen
// before three creates the XR layer. On the desktop the same governor lowers
// the canvas pixel ratio (2 -> 1.5 -> 1) between points when frames average
// over 33 ms.
//
// The XR camera: the camera is a child of the locomotion rig. three r187's
// WebXRManager composes each eye as rig.matrixWorld x view.transform at
// render time (after the frame logic moved the rig, so the eyes, the racket
// and the hands all use the same rig pose), then writes the user camera
// back as rig^-1 x (left eye). During the frame logic, camera.matrixWorld
// would therefore be last frame's left eye: xrFrame() sets the camera to this
// frame's centre-eye pose before the presenter runs, so callouts, the audio
// listener and the menu all use the real head pose.
//
// The animation loop never throws (src/app/frameGuard.js): the frame's logic
// and its render each run in their own try, so a logic error that repeats
// every frame still leaves the world drawn (it froze or went black in the
// headset when one try held both). An error is logged once in full, shown
// on #status and in window.__tvr.lastError, and, for the headset, on the
// pause menu's first page and in the Session report (Help & report).
//
// Session report (src/ui/sessionReport.js, src/game/diag.js): main.js feeds
// the frame, body, controller, racket, error and score numbers through
// SessionStats (plain fields per frame, into the diagnostics only when the
// report is built) and, when the session ends, puts a copy of the report on
// the landing page (#session-report) and in localStorage
// ('tennisvr.lastReport').
//
// System overlays (src/app/visibility.js): 'visible-blurred' or 'hidden'
// pauses the game without opening the menu; when the session is visible
// again "Ready…" shows for READY_S before the ball moves.
//
// Start-up (round 6, docs/dev/reports/performance.md): the heavy steps
// (the venue, the players and rackets, the menus) run one per task, with
// the page painted in between and their progress in the Enter VR slot
// (#vr-slot's data-loading), instead of one long task; each step is a
// performance mark ('tvr:…'). The startup warm-up compiles the shader
// programs without blocking (compileAsync, KHR_parallel_shader_compile where
// the browser has it): the page keeps answering, the textures go up while
// the programs compile, and the first frame is drawn once they are linked
// (a session that starts first waits for them in 'sessionstart', as before).
import * as THREE from 'three';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import { NEAR, FAR } from './core/constants.js';
import { createWorld } from './world/world.js';
import { applyGrade } from './world/grade.js';
import { XRInput } from './player/xrInput.js';
import { ControllerWatch } from './player/controllerWatch.js';
import { Vignette, FadeScreen } from './player/comfort.js';
import { alignTrims, measurePlayer } from './player/racketSetup.js';
import { DEFAULT_SETTINGS, SETTING_OPTIONS, loadSettings, saveSettings, bindSettingsPanel, formatSetting, loadJSON, saveJSON, cycleSetting } from './ui/settings.js';
import { VRMenu } from './ui/vrMenu.js';
import { PauseMenu, COACH_RESET_NOTE } from './ui/pauseMenu.js';
import { SessionMode, keepsBests } from './app/sessionChoices.js';
import { Warmup, WARMUP_STORAGE, lessonFor, lessonSeen, markLessonSeen } from './ui/tutorial.js';
import { buildReport } from './ui/sessionReport.js';
import { diag } from './game/diag.js';
import { SessionStats } from './app/sessionStats.js';
import { ErrorLog, runFrame } from './app/frameGuard.js';
import { VisibilityPause, READY_S } from './app/visibility.js';
import { frameStart, frameEnd, viewerPoseStats } from './app/viewerPoseShare.js';
import { GameAudio } from './audio/audio.js';
import { TennisGame } from './game/game.js';
import { COACH } from './game/coach.js';
import { Tournament, TOURNAMENT_KEY, EVENTS, eventById, trophyLine, continueLine } from './game/tournament.js';
import { bracketCard, championCard, preMatchCard, endCardFields } from './ui/tournamentCards.js';
import { tournamentMenu } from './ui/tournamentMenu.js';
const DRILL_BEST_KEY = 'tennisvr.drillBest'; // the drill's personal bests (main.js keeps them; presenter.onDrillBest)
import { HumanShell } from './game/humanShell.js';
import { RobotHuman } from './game/robotHuman.js';
import { Presenter } from './game/presenter.js';
import { BroadcastCamera, HeadCamera } from './game/broadcastCamera.js';
import { FakeXR } from './app/fakeXR.js';
import { ScoreBug } from './app/scoreBug.js';
import { disposeObject3D } from './app/dispose.js';
import {
  PerfGovernor,
  XR_TIERS,
  XR_GOVERNOR,
  DESKTOP_GOVERNOR,
  desktopTiers,
  desktopTierFor,
  effectiveTier,
  tierIndex,
  chooseStartTier,
  recordSession,
  loadPerfState,
  savePerfState,
} from './app/perfGovernor.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const ROBOT = params.get('robot') === '1' || params.has('fakexr');
const FIRST_PERSON = params.get('fp') === '1';
const FAKE_XR = params.has('fakexr');
const SEED = params.has('seed') ? Number(params.get('seed')) || 1 : (Math.random() * 2 ** 31) | 0;
const SPEED = Math.max(1, Math.min(16, Number(params.get('speed')) || 1));
const numParam = (k, lo, hi) => {
  const v = Number(params.get(k));
  return params.has(k) && params.get(k) !== '' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null;
};
// URL switches that pin one value of the graphics tier (null: the tier decides)
const PERF_OVERRIDES = Object.freeze({
  hz: numParam('hz', 60, 120),
  fbScale: numParam('fbscale', 0.5, 1.5),
  foveation: numParam('foveation', 0, 1),
  venue: params.has('quality') ? (params.get('quality') === 'low' ? 'low' : 'high') : null,
});
// a hand-tuned run says nothing about what the device holds: don't store it
const PERF_PINNED = Object.values(PERF_OVERRIDES).some((v) => v !== null);
const DESKTOP_NEAR = 0.05;
const XR_NEAR = 0.03; // a racket or ball brought up to the face must not clip (the headset shell keeps a controller > 3 cm from the eyes); 24-bit depth still resolves ~2 mm at 30 m
const statusEl = document.getElementById('status');

// One start-up step done: its mark, the progress line in the Enter VR slot,
// and the browser gets to paint and handle input before the next one (a
// frame, or 50 ms when no frame comes: a hidden tab).
const bootSlot = document.getElementById('vr-slot');
function bootStep(label, pct) {
  try {
    performance.mark(`tvr:${label}`);
  } catch {
    /* no user timing */
  }
  if (bootSlot) bootSlot.dataset.loading = `Getting the court ready… ${pct} %`;
  return new Promise((resolve) => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      setTimeout(resolve, 0);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go);
    setTimeout(go, 50);
  });
}

const settings = loadSettings();
const sessionMode = new SessionMode(settings); // the warm-up's ball machine: this session's mode, not the saved one

// ------------------------------------------------------------- graphics --
const perfStorage = (() => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
})();
let perfState = loadPerfState(perfStorage);
// The XR tier for the current setting: 'auto' asks the stored state (and the
// session's frame rates, once there is a session); a fixed tier is itself.
function pickXrTier(rates) {
  if (settings.graphics !== 'auto') return { index: tierIndex(settings.graphics), start: null };
  const start = chooseStartTier(perfState, rates);
  return { index: start.index, start };
}
const firstPick = pickXrTier(null);
const xrGov = new PerfGovernor({ tiers: XR_TIERS, tier: firstPick.index, auto: settings.graphics === 'auto', ...XR_GOVERNOR });
const currentXrTier = () => effectiveTier(xrGov.tier, PERF_OVERRIDES);
const DESK_TIERS = desktopTiers(typeof window !== 'undefined' ? window.devicePixelRatio : 1);
const deskGov = new PerfGovernor({ tiers: DESK_TIERS, tier: desktopTierFor(settings.graphics, DESK_TIERS), auto: settings.graphics === 'auto', ...DESKTOP_GOVERNOR });
let pixelRatio = deskGov.tier.pixelRatio;

// ------------------------------------------------------------- renderer --
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('capture') });
renderer.setPixelRatio(pixelRatio); // the device's ratio capped at 2 (or lower, see the desktop governor)
renderer.setSize(window.innerWidth, window.innerHeight);
applyGrade(renderer); // sRGB output + the venue's highlight roll-off, in-shader (also in XR); UI materials opt out
renderer.shadowMap.enabled = false;
renderer.xr.enabled = true;
// all three are read by WebXRManager.setSession, so they must be set before
// a session starts (setFramebufferScaleFactor is ignored while presenting)
renderer.xr.setReferenceSpaceType('local-floor'); // real standing height, floor at y = 0
renderer.xr.setFoveation(currentXrTier().foveation);
renderer.xr.setFramebufferScaleFactor(currentXrTier().fbScale);
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, DESKTOP_NEAR, 250);
const rig = new THREE.Group(); // the player's XR rig: locomotion moves it, the camera rides in it
rig.name = 'xr-rig';
rig.add(camera);
scene.add(rig);

await bootStep('renderer', 5);
let venueQuality = currentXrTier().venue;
let world = createWorld(scene, { surface: settings.surface, quality: venueQuality, time: settings.time });
await bootStep('world', 55);
const audio = new GameAudio({ volume: settings.volume, voice: settings.voice, sfxVolume: settings.sfxVolume, crowdVolume: settings.crowdVolume, voiceVolume: settings.voiceVolume, effort: settings.effort });
// the sound banks still being synthesised (idle slices from the page's load): never in a headset
// rally, short slices between points (src/audio/audio.js idleBudget)
audio.idleBudget = () => (!renderer.xr.isPresenting ? 6 : game && (game.state === 'live' || game.state === 'toss') ? 0 : 2);
const input = new XRInput();
const padWatch = new ControllerWatch(); // a controller gone mid-session: pause and say so
const vignette = new Vignette(camera);
vignette.setEnabled(settings.vignette);
const fade = new FadeScreen(camera);

const menu = new VRMenu({ items: [] });
menu.renderer = renderer; // a hover change uploads only the rows whose look changed
scene.add(menu.object3D);

const presenter = new Presenter({ scene, world, audio, pulse: (hand, i, ms, pulses) => input.pulse(hand, i, ms, pulses), settings });
// a new personal best at a round's end (src/game/drill.js): kept only from a real headset session (not the robot, not ?fakexr)
presenter.onDrillBest = (best) => {
  if (keepsBests(mode, renderer.xr.isPresenting)) saveJSON(DRILL_BEST_KEY, best);
};
presenter.renderer = renderer; // the line-call replay renders its view into its own small target
presenter.scoreboard.renderer = renderer; // a repaint goes up in bands, between points (src/ui/scoreboard.js)
applyTimeExtras(); // the time of day's ball, shadows and boards (the world has its light already)
await bootStep('presenter', 80);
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
const vis = new VisibilityPause(); // a system overlay over the session (see the header)
let recenterPending = false; // the headset was recentred: re-centre at the next chance (onReferenceReset)
let floorNoted = false; // the "height set for you" note was shown this session
const errors = new ErrorLog({
  onFirst(err) {
    console.error('[TennisVR] frame error (logged once):', err);
    if (statusEl) statusEl.textContent = `Something went wrong: ${(err && err.message) || err}`;
  },
});
let lastErrorCount = 0; // errors already noted (noteErrors)
const sessionStats = new SessionStats(diag);
const REPORT_STORAGE = 'tennisvr.lastReport';
// The Session report now (the pause menu's page, the landing page's copy).
function sessionReport() {
  sessionStats.flush(errors, xrShell.floorAdjusted);
  return buildReport(diag.snapshot());
}

// extra: a tournament match's settings over the saved ones (difficulty,
// surface, format, names, the far player's hand and style, the round; see
// Tournament.matchOptions), or null
function makeGame(kind, extra = null) {
  const human = kind !== 'exhibition';
  const g = new TennisGame({
    nearPlayer: human ? 'human' : 'ai',
    mode: human ? settings.mode : 'match',
    difficulty: human ? settings.difficulty : 'pro',
    nearSkill: 'pro',
    surface: settings.surface,
    format: human ? settings.matchLength : 'one', // (the exhibition keeps its one set)
    hand: settings.hand,
    tossAssist: settings.tossAssist,
    assist: human ? settings.assist : 'off', // the Play style (src/game/assist.js)
    coach: human ? settings.coach : 'off', // the coach (src/game/coach.js, round 6): Easy and Assisted, a person playing
    drillPattern: settings.drillPattern, // the ball machine (mode 'drill', src/game/drill.js)
    drillSpeed: settings.drillSpeed,
    swingScale: settings.swingScale,
    gripRollDeg: settings.gripRollDeg,
    gripPitchDeg: settings.gripPitchDeg,
    gripOffsetMm: settings.gripOffsetMm,
    challenges: settings.challenges, // line-call challenges and their replay (src/game/review.js); the exhibition's players challenge too
    autoReplay: settings.autoReplay,
    reach: settings.reach, // your measured overhead reach: the toss's contact height
    seed: SEED,
    firstServer: FAKE_XR || params.get('server') === 'near' ? NEAR : params.get('server') === 'far' ? FAR : undefined,
    ...(extra || {}),
  });
  return g;
}

// coach: the coach of the game this one replaces mid-session (a tournament
// match starting or ending): it carries on with what it learned
function startGame(kind, extra = null, coach = null) {
  mode = kind;
  game = makeGame(kind, extra);
  // the coach starts each headset session from what it learned before, 30 % of the way back to neutral (coach.js restore)
  if (coach) {
    game.coach = coach;
    coach.setStyle(game.assist);
    game.configure({}); // (the feed's pace from the coach it now has)
  } else if (kind === 'xr') game.coach.restore(loadJSON(COACH.storageKey));
  // the drill's personal bests (per pattern; src/game/drill.js), kept across sessions
  const bests = loadJSON(DRILL_BEST_KEY);
  if (bests && typeof bests === 'object') for (const k of Object.keys(bests)) if (Number.isFinite(bests[k]) && bests[k] > 0) game.drill.best[k] = Math.min(1e6, Math.round(bests[k]));
  presenter.setGame(game);
  uploadHint();
  presenter.vr = kind === 'xr';
  // a monitor view keeps the ball visible from far away; the headset uses its own distance law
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
const pause = new PauseMenu(menu, {
  settings,
  exitLabel: FAKE_XR ? 'Exit (fake)' : 'Exit VR',
  restartLabel: () => (game && game.mode !== 'match' ? 'Restart practice' : 'Restart match'),
  sessionLine: () => presenter.sessionLine(),
  challengeLine: () => {
    const n = game ? game.challengesLeft(NEAR) : null;
    const far = String((game && game.names && game.names.far) || 'Opponent');
    return n === null ? '' : `Challenges left: you ${n} · ${far.charAt(0) + far.slice(1).toLowerCase()} ${game.challengesLeft(FAR)}`;
  },
  autoTier: () => xrGov.tier.label,
  warmupActive: () => warmup.active,
  report: sessionReport,
  errorLine: () => errors.line(),
  matchOver: () => !!game && game.mode === 'match' && game.state === 'matchOver',
  nextOpponent: () => {
    const levels = SETTING_OPTIONS.difficulty.choices;
    const i = levels.findIndex((c) => c.value === settings.difficulty);
    return i >= 0 && i < levels.length - 1 ? { value: levels[i + 1].value, label: levels[i + 1].label } : null;
  },
  // the tournament's rows (src/ui/tournamentMenu.js; declared below, read only when the menu builds)
  tour: {
    row: () => tourMenu.row(),
    inMatch: () => tourGame(),
    value: (k) => tourMenu.value(k),
    page: (n) => tourMenu.page(n),
    overItems: () => tourMenu.overItems(),
  },
});

// ------------------------------------------------------------- warm-up --
// The guided first session (src/ui/tutorial.js): it switches the game
// between its practice modes, aims the partner's feed, and hands the game
// back when it ends.
const warmup = new Warmup({
  actions: {
    setMode(m) {
      if (!game || game.mode === m) return;
      presenter.forgetPractice(); // no practice card when the lesson moves on
      game.configure({ mode: m });
    },
    feedSide(side) {
      if (game && game.far && 'opponentHanded' in game.far) game.far.opponentHanded = side < 0 ? (settings.hand === 'left' ? 'right' : 'left') : settings.hand;
      xrShell.autoSide = side < 0 ? -1 : 1; // Auto-move takes you to a backhand on the backhand step
    },
    cheer() {
      input.pulse(settings.hand, 0.5, 22);
      setTimeout(() => input.pulse(settings.hand, 0.5, 22), 120);
      audio.crowd('applause', 0.35);
    },
    finish: (reason) => onWarmupEnd(reason),
  },
});
scene.add(warmup.object3D);
const _wf = { game: null, head: null, rigYaw: 0, spawning: false, trigger: false, camera };

// Start the lesson (the first session, or the menu's Warm-up lesson).
function startWarmup() {
  closeMenu();
  // (a tournament's draw waiting for A / X: the lesson takes over, the match starts again after it)
  if (tourHold) {
    tourHold = false;
    tourAwait = null;
    presenter.callout.clear();
  }
  game?.setPracticeTargets(false); // (the serve step's Serve practice: no targets, no counter: one thing at a time)
  presenter.introEnabled = false;
  presenter.callout.clear();
  presenter.hintsEnabled = false; // the lesson teaches the serve
  const next = settings.mode === 'match' ? `your match against ${formatSetting('difficulty', settings.difficulty)}` : formatSetting('mode', settings.mode);
  warmup.start({ hand: settings.hand, assist: settings.assist, turnMode: settings.turnMode, next });
}

// The lesson ended: 'done' (all the way), 'skipped' (End warm-up) or
// 'exit' (the session ended). The game goes back to your mode.
function onWarmupEnd(reason) {
  presenter.introEnabled = true;
  presenter.hintsEnabled = true;
  game?.setPracticeTargets(true);
  if (reason === 'done' || reason === 'skipped') {
    try {
      localStorage.setItem(WARMUP_STORAGE, markLessonSeen(localStorage.getItem(WARMUP_STORAGE), warmup.lesson)); // seen: this lesson, this version
    } catch {
      /* storage blocked: it will offer itself again */
    }
  }
  if (reason === 'exit' || !game) return;
  presenter.forgetPractice();
  presenter.callout.clear();
  // the end card's other way on (round 6): hold A / X there for the ball
  // machine, for this session (the saved mode stays yours: sessionMode)
  if (reason === 'done' && warmup.choice === 'drill' && sessionMode.useForSession('drill')) panel?.refresh();
  if (game.mode !== settings.mode) game.configure({ mode: settings.mode });
  else game.restart();
  if (tourPending) queueMicrotask(startPendingTour); // (an event picked on the landing page: after the lesson)
}

// The lesson starts by itself the first time each lesson version is new to
// this device: the Easy lesson for Easy, the classic one otherwise; a player
// who saw the classic one before Easy existed still gets Easy's once
// (?warmup=1 forces it, ?warmup=0 never; the fake-XR mode only with ?warmup=1).
function shouldWarmup() {
  const p = params.get('warmup');
  if (p === '0') return false;
  if (p === '1') return true;
  if (FAKE_XR) return false;
  try {
    return !lessonSeen(localStorage.getItem(WARMUP_STORAGE), lessonFor(settings.assist));
  } catch {
    return false;
  }
}

function openMenu() {
  if (menu.isOpen) return;
  presenter.keepCardForLater(); // the match summary comes back when the menu closes
  presenter.callout.clear(); // the toast would draw over the panel
  pause.open(xrShell.input.head);
}
function closeMenu() {
  pause.close();
}

// ---------------------------------------------------------- tournament --
// "TennisVR Open" (round 7, src/game/tournament.js, docs/dev/reports/
// tournament.md). A tournament match is its own TennisGame (the event's
// level, the entrant's name, hand, style and kit, the round's format and
// court, the round on the board; the coach carries over), started from the
// menu's Tournament page, the A / X of a card, or the landing page's pick.
// Its draw shows first, with the game held until A / X; the end screen
// carries the round's outcome (through / out / champion) and A / X goes on.
// The record is written only from a real headset session (keepsBests: never
// the desktop robot, ?fakexr or a test). Practice mid-tournament is a normal
// game: the tournament waits at the same match (which starts again at 0-0).
const tour = new Tournament(loadJSON(TOURNAMENT_KEY));
const tourMenu = tournamentMenu(tour, {
  inMatch: () => tourGame(),
  fallback: () => ({ matchLength: game ? game.format : settings.matchLength, surface: game ? game.surfaceId : settings.surface }),
});
let tourHold = false; // a draw or champion panel is up: the game waits for A / X
let tourAwait = null; // what A / X does then: 'play' (start the match) | 'resume' (back to it) | 'champion' (the next event)
let tourAfter = null; // the tournament match just over: 'through' | 'out' | 'champion'
let tourPending = null; // an event picked on the landing page: it starts with the next headset session
const tourGame = () => !!(game && game.opts && game.opts.tournament && mode === 'xr');
const tourSeed = () => (FAKE_XR || params.has('seed') ? SEED : (Math.random() * 2 ** 31) | 0) >>> 0;

function storeTour() {
  if (keepsBests(mode, renderer.xr.isPresenting)) saveJSON(TOURNAMENT_KEY, tour.toJSON());
  updateTourLanding();
}

// The venue for a match: its court and light, without touching your saved
// ones (a tournament's semi-final at golden hour, its final at night).
function setVenue(surface, time) {
  const change = () => {
    if (world.surface !== surface) world.setSurface(surface);
    if (time && world.setTime && world.time !== time) {
      world.setTime(time);
      applyTimeExtras();
    }
  };
  if (world.surface === surface && (!time || world.time === time)) return;
  if (renderer.xr.isPresenting || FAKE_XR) fade.fadeOut(0.15).then(() => {
    change();
    fade.fadeIn(0.25);
  });
  else change();
}
// the light for a round: semi-finals at golden hour, the final at night; else yours
const tourTime = (m) => (!('time' in settings) ? null : m && m.final ? 'night' : m && m.round === 1 ? 'golden' : settings.time);

// Start the tournament's current match (a new game). draw: show the draw
// first and hold the game until A / X (else straight to the pre-match card).
function startTourMatch({ draw = true } = {}) {
  if (!tour.active || mode !== 'xr') return false;
  if (warmup.active) warmup.stop('skipped');
  closeMenu();
  const o = tour.matchOptions();
  const m = tour.match();
  tourAfter = null;
  tourHold = draw;
  tourAwait = draw ? 'play' : null;
  startGame('xr', { mode: 'match', difficulty: o.difficulty, surface: o.surface, format: o.format, names: o.names, farHanded: o.farHanded, farStyle: o.farStyle, round: o.round, tournament: o.tournament, nextEvent: o.nextEvent, gracious: o.gracious }, game ? game.coach : null);
  setVenue(o.surface, tourTime(m));
  if (presenter.setFarPlayer({ handed: o.farHanded, kit: o.kit })) warmGPU(); // (a new body: built and uploaded here, between matches)
  presenter.callout.clear();
  if (draw) showDraw([['A / X', 'Play the match'], ['B / Y', 'Menu']]);
  return true;
}

// Back to a normal game (left the tournament, or practice mid-way): your
// settings, your court and light, the usual opponent's body.
function leaveTourGame() {
  tourHold = false;
  tourAwait = null;
  tourAfter = null;
  startGame('xr', null, game ? game.coach : null);
  setVenue(settings.surface, 'time' in settings ? settings.time : null);
  if (presenter.setFarPlayer({ handed: 'right', kit: null })) warmGPU();
}

function showDraw(actions) {
  const c = tour.current;
  const m = tour.match();
  const view = tour.bracket();
  if (!view) return;
  presenter.callout.clear();
  presenter._showCard(bracketCard(view, { actions, formats: c ? { ...view.event.formats, ...c.formats } : null, surface: m ? m.surface : null }));
}

function showChampion() {
  const L = tour.lastChampion;
  if (!L) return;
  const next = EVENTS[EVENTS.indexOf(L.event) + 1];
  tourHold = true;
  tourAwait = 'champion';
  presenter.callout.clear();
  presenter._showCard(championCard(L, { actions: [['A / X', next ? `Next: ${next.name}` : 'Play a match'], ['B / Y', 'Menu']] }));
}

// A / X outside the menu: the tournament's turn first. Returns true if it acted.
function tourPress() {
  if (tourAwait) {
    const a = tourAwait;
    tourAwait = null;
    tourHold = false;
    presenter.callout.clear();
    if (a === 'play') presenter.showIntro(game); // (the match is set up: its card, then play)
    else if (a === 'champion') {
      const L = tour.lastChampion;
      const next = L ? EVENTS[EVENTS.indexOf(L.event) + 1] : null;
      if (next) {
        tour.start(next.id, tourSeed());
        storeTour();
        startTourMatch({ draw: true });
      } else leaveTourGame();
    }
    return true;
  }
  if (tourGame() && game.state === 'matchOver' && tourAfter) {
    if (tourAfter === 'through') startTourMatch({ draw: true });
    else if (tourAfter === 'out') {
      tour.replay();
      storeTour();
      startTourMatch({ draw: false });
    } else if (tourAfter === 'champion') showChampion();
    return true;
  }
  return false;
}

// The pause menu's tournament rows (src/ui/tournamentMenu.js ids).
function onTourAction(id, dir = 1) {
  if (id.startsWith('tour:start:')) {
    if (!tour.start(id.slice(11), tourSeed())) return;
    storeTour();
    startTourMatch({ draw: true });
  } else if (id === 'tour:play') startTourMatch({ draw: false });
  else if (id === 'tour:replay') {
    tour.replay();
    storeTour();
    startTourMatch({ draw: false });
  } else if (id === 'tour:draw') {
    closeMenu();
    // mid-match: a look, then back to it; between matches: the draw, then the match
    if (tourGame() && game.state !== 'matchOver' && tour.active) {
      tourHold = true;
      tourAwait = 'resume';
      showDraw([['A / X', 'Back to the match'], ['B / Y', 'Menu']]);
    } else if (tour.active) startTourMatch({ draw: true });
    else showDraw([]);
  } else if (id === 'tour:matchLength' || id === 'tour:surface') {
    const m = tour.match();
    if (!m) return;
    const key = id.slice(5);
    onTourSetting(key, cycleSetting(key, key === 'surface' ? m.surface : m.format, dir));
  } else if (id === 'tour:leave') {
    tour.leave();
    storeTour();
    if (tourGame()) leaveTourGame();
    pause.go('game');
  } else if (id === 'tour:trophy') {
    closeMenu();
    showChampion();
  }
}

// This tournament match's length or court (yours stay as saved).
function onTourSetting(key, value) {
  if (key === 'matchLength') tour.setFormat(value);
  else tour.setSurface(value);
  storeTour();
  const m = tour.match();
  if (tourGame() && m && game.state !== 'matchOver') {
    if (key === 'surface') {
      setVenue(m.surface, tourTime(m));
      game.configure({ surface: m.surface });
    } else game.configure({ format: m.format }); // (a new length starts the match again)
  }
  pause.refresh();
}

// The landing page's tournament line and picks (index.html #tournament).
function updateTourLanding() {
  const box = typeof document !== 'undefined' ? document.getElementById('tournament') : null;
  if (!box) return;
  const line = box.querySelector('[data-tour=line]');
  const cont = box.querySelector('[data-tour=continue]');
  if (line) line.textContent = trophyLine(tour) || 'No trophies yet: four events, three matches each.';
  if (cont) {
    const c = continueLine(tour);
    cont.textContent = c ? `${tour.event.name} · ${c} (Menu › Match › Tournament)` : '';
    cont.hidden = !c;
  }
  for (const b of box.querySelectorAll('[data-event]')) {
    const id = b.dataset.event;
    const t = tour.record.trophies[id];
    const star = b.querySelector('[data-stars]');
    if (star) star.textContent = t && t.count > 0 ? '★'.repeat(Math.min(5, t.count)) : '';
    b.setAttribute('aria-pressed', String(tourPending === id));
  }
  const pick = box.querySelector('[data-tour=pick]');
  if (pick) pick.textContent = tourPending ? `${eventById(tourPending).name} starts when you press Enter VR.` : 'Pick one to start it when you enter VR, or choose it in the headset: Menu › Match › Tournament.';
}
try {
  for (const b of document.querySelectorAll('#tournament [data-event]')) {
    b.addEventListener('click', () => {
      tourPending = tourPending === b.dataset.event ? null : b.dataset.event;
      updateTourLanding();
    });
  }
  updateTourLanding();
} catch {
  /* no landing page (tests) */
}
// the landing page's pick, once the session (and its lesson) is ready
function startPendingTour() {
  if (!tourPending || mode !== 'xr' || warmup.active) return;
  const id = tourPending;
  tourPending = null;
  if (!(tour.current && tour.current.id === id)) tour.start(id, tourSeed());
  if (tour.current && tour.current.status === 'lost') tour.replay();
  storeTour();
  startTourMatch({ draw: true });
}

presenter.onMatchCard = (g, e, stats) => {
  if (!(g.opts && g.opts.tournament) || g !== game || !tour.active) return null;
  const won = e.winner === NEAR;
  const res = tour.finish({ won, text: g.score.scoreText(e.winner), points: [stats.near.points, stats.near.points + stats.far.points], aces: stats.near.aces, winners: stats.near.winners, minutes: Math.max(1, Math.round((presenter.time - presenter._matchStartedAt) / 60)) });
  if (!res) return null;
  tourAfter = res.kind;
  storeTour();
  return endCardFields(res);
};
presenter.introCard = (g, first) => {
  if (!(g.opts && g.opts.tournament)) return null;
  if (tourHold) return false; // (the draw is up: the card comes with A / X)
  const m = tour.match();
  return m ? preMatchCard(m, first) : null;
};

// A click on a menu item (dir: -1 / +1 for choices and steppers).
function onMenuAction(id, dir = 1) {
  const r = pause.handle(id, dir);
  if (r.type === 'setting') {
    changeSetting(r.key, r.value);
    pause.refresh();
  } else if (r.type === 'turn') {
    changeSetting('turnMode', r.turnMode);
    if (r.snapDeg) changeSetting('snapDeg', r.snapDeg);
    pause.refresh();
  } else if (r.type === 'confirm') {
    input.pulse(settings.hand, 0.3, 18); // armed: press again to confirm
  } else if (r.type === 'tour') {
    onTourAction(r.id, r.dir);
  } else if (r.type === 'tourSetting') {
    onTourSetting(r.key, r.value);
  } else if (r.type === 'action') {
    if (r.id === 'resume') closeMenu();
    else if (r.id === 'restart') {
      game.restart();
      closeMenu();
    } else if (r.id === 'exit') {
      closeMenu();
      // End after this XR frame, not inside it: a runtime that fires 'end'
      // synchronously (the emulator does) would otherwise tear the session
      // down in the middle of xrFrame (the rest of the frame then ran headset
      // logic on the new desktop game), and the frame's own layer
      // composition, which runs after this callback, then left the GL
      // viewport on one eye behind three's back: the desktop drew into half
      // the canvas. Browsers fire 'end' later anyway, so this costs nothing.
      const s = renderer.xr.getSession();
      if (s) setTimeout(() => s.end().catch(() => {}), 0);
    } else if (r.id === 'warmup') {
      startWarmup();
    } else if (r.id === 'endWarmup') {
      closeMenu();
      warmup.stop('skipped');
    } else if (r.id === 'playAgain') {
      closeMenu();
      game.restart();
    } else if (r.id === 'nextOpponent') {
      changeSetting('difficulty', r.value);
      closeMenu();
      game.restart();
    } else if (r.id === 'resetCoach') {
      // the coach forgets what it learned, for every Play style (Help & report › Reset coach); the feed's pace now too
      game.resetCoach();
      storeCoach();
      pause.setNote(COACH_RESET_NOTE, 'info');
    } else if (r.id === 'resetRacket') {
      for (const k of ['gripRollDeg', 'gripPitchDeg', 'gripOffsetMm', 'swingScale']) changeSetting(k, DEFAULT_SETTINGS[k]);
      pause.setNote('Racket alignment back to the defaults', 'info');
    }
  }
}

// From the menu: apply, save, re-sync the landing-page panel.
function changeSetting(key, value) {
  if (value === undefined || value === settings[key]) return;
  if (key === 'mode') sessionMode.chosen(); // (your own choice: the one to keep)
  applySetting(key, value);
  saveSettings(sessionMode.toStore());
  panel?.refresh();
  if (key === 'hand' && typeof window.tennisRoles === 'function') window.tennisRoles();
}

// "Measure me": the racket-hand trigger on the measure page, standing tall
// with the racket arm straight up (src/player/racketSetup.js measurePlayer).
// Heights are the XR space's own (local-floor: above your real floor),
// whatever the seated lift does to the rig.
function captureMeasure(racketHand) {
  pause.go('body');
  const r = racketHand && racketHand.tracked && input.head.tracked ? measurePlayer(input.head.position.y, racketHand.grip.position.y) : measurePlayer(NaN, NaN);
  if (!r.ok) {
    pause.setNote(r.reason, 'danger');
    return;
  }
  changeSetting('eyeHeight', r.eyeHeight);
  changeSetting('reach', r.reach);
  pause.refresh();
  pause.setNote(`Measured: eyes ${Math.round(r.eyeHeight * 100)} cm, reach ${Math.round(r.reach * 100)} cm above them`, 'good');
  input.pulse(settings.hand, 0.6, 40);
}

// "Align to my hand": the racket-hand trigger on the align page.
function captureAlignment(racketHand) {
  if (!racketHand || !racketHand.tracked) {
    pause.go('racket');
    pause.setNote('Couldn’t see your racket hand. Try again.', 'danger');
    return;
  }
  const g = xrShell.loco.poseToWorld(racketHand.grip, _alignPose);
  const r = alignTrims(g.quaternion, settings.hand);
  if (DEBUG) window.__tvr.lastAlign = r;
  pause.go('racket');
  if (!r.ok) {
    pause.setNote(r.reason, 'danger');
    return;
  }
  changeSetting('gripRollDeg', r.rollDeg);
  changeSetting('gripPitchDeg', r.pitchDeg);
  pause.refresh();
  pause.setNote(`Aligned: roll ${formatSetting('gripRollDeg', r.rollDeg)}, tilt ${formatSetting('gripPitchDeg', r.pitchDeg)}${r.clamped ? ' (at the limit of the range)' : ''}`, 'good');
  input.pulse(settings.hand, 0.6, 40);
}
const _alignPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };

// The serve hint's canvas after a Play style change (or a new game) is
// uploaded at once, from the menu or the 2D page, never when it first shows
// (you hold the ball then).
function uploadHint() {
  const t = presenter.callout.hintTexture;
  if (t) renderer.initTexture(t); // a no-op when it is already up to date
}

// The time of day's values outside the world (src/world/timeOfDay.js): the
// ball's shadow and emissive floor, the emissive boards' level (the players'
// shadows follow world.session in the presenter).
function applyTimeExtras() {
  const s = world.session;
  if (!s || !presenter) return;
  if (presenter.ballView.setSession) presenter.ballView.setSession(s);
  for (const b of [presenter.scoreboard, presenter.speedBoard]) if (b && b.material) b.material.color.setScalar(s.boards);
}

// ------------------------------------------------------------ settings --
function applySetting(key, value) {
  settings[key] = value;
  if (key === 'mode' && warmup.active) {
    warmup.stop('skipped'); // a new mode ends the lesson, which hands the game over in that mode
    return;
  }
  // practice mid-tournament: a normal game in that mode; the tournament waits at the same match
  if (key === 'mode' && tourGame()) {
    leaveTourGame();
    return;
  }
  if (key === 'assist') {
    // the Play style: live, mid-point included (the next contact uses it)
    if (mode !== 'exhibition') {
      game.configure({ assist: value });
      if (presenter.setAssist(value)) uploadHint();
    }
  } else if (key === 'time') {
    // the time of day (src/world/timeOfDay.js): uniform writes, nothing built or uploaded; in the
    // headset behind the same short fade as a surface change (a day-to-night jump in brightness is
    // easier on the eyes through a fade); never mid-rally (the menu holds the game)
    const go = () => {
      world.setTime(value);
      applyTimeExtras();
    };
    if (renderer.xr.isPresenting || FAKE_XR) fade.fadeOut(0.15).then(() => {
      go();
      fade.fadeIn(0.25);
    });
    else go();
  } else if (key === 'surface') {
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
    warmGPU(); // the new hands (in the menu or on the 2D page, never mid-rally)
  } else if (key === 'handTone') presenter.setHandTone(value); // colour uniforms: nothing to build or upload
  else if (key === 'graphics') applyGraphics();
  else if (key === 'vignette') vignette.setEnabled(value);
  else if (key === 'volume') audio.setVolume(value);
  else if (key === 'voice') audio.setVoiceEnabled(value);
  else if (key === 'sfxVolume' || key === 'crowdVolume' || key === 'voiceVolume') audio.setBusVolume(key, value);
  else if (key === 'effort') audio.setEffort(value);
  else if (key === 'splitCue') presenter.splitCue = !!value;
  else if (key === 'challenges' || key === 'autoReplay') game.configure({ [key]: value }); // the exhibition's too
  else if (key === 'turnMode' || key === 'snapDeg' || key === 'moveSpeed' || key === 'moveDir' || key === 'recover' || key === 'stance' || key === 'sidestep' || key === 'autoMove' || key === 'backhand' || key === 'eyeHeight') {
    xrShell.applySettings({ [key]: value });
    robotShell.applySettings({ [key]: value });
  } else if (mode !== 'exhibition') {
    // mode, sets, difficulty, tossAssist, swingScale and the grip trims
    game.configure({ [key]: value });
  }
}

let panel = null;
try {
  panel = bindSettingsPanel(document.getElementById('panel'), settings, (key, value) => {
    if (key === 'mode') sessionMode.chosen();
    applySetting(key, value);
  });
  if (typeof window.tennisRoles === 'function') window.tennisRoles(); // the controls card follows the saved racket hand
} catch (err) {
  reportError(err);
}

// --------------------------------------------------- graphics at runtime --
let xrSession = null;
let xrRates = null; // the session's supportedFrameRates, as an array (null: not reported)
let xrPrepared = null; // the session prepareSession() last ran for
let xrBase = perfState; // the stored state as it was when this session started
let xrStart = null; // chooseStartTier's verdict for this session ('auto' only)
let requestedHz = 0;
let appliedFoveation = currentXrTier().foveation;
let pendingFoveation = null; // a step's foveation, applied between points (xrPerfFrame)
let xrLayer = null; // what three built for this session (readXrLayer), read at its first frame
let perfFrames = 0;
let perfNotice = false; // a step happened: tell the player once, between points

function readRates(session) {
  try {
    return session && session.supportedFrameRates && session.supportedFrameRates.length ? Array.from(session.supportedFrameRates) : null;
  } catch {
    return null;
  }
}

// Ask for a refresh rate only if the session offers it.
function requestRate(hz) {
  const s = xrSession;
  if (!s || typeof s.updateTargetFrameRate !== 'function' || !xrRates || !xrRates.includes(hz)) return false;
  try {
    requestedHz = hz;
    s.updateTargetFrameRate(hz).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

function setFoveation(v) {
  appliedFoveation = v;
  renderer.xr.setFoveation(v);
}

// Before three builds the XR layer (it reads the framebuffer scale there):
// choose this session's tier, with the session's frame rates as the hint.
function prepareSession(session) {
  if (session && xrPrepared === session) return;
  xrPrepared = session;
  xrRates = readRates(session);
  const pick = pickXrTier(xrRates);
  xrBase = { ...perfState };
  xrStart = pick.start;
  xrGov.auto = settings.graphics === 'auto';
  xrGov.setTier(pick.index);
  xrGov.startSession();
  perfFrames = 0;
  pendingFoveation = null;
  xrLayer = null;
  const t = currentXrTier();
  if (!renderer.xr.isPresenting) renderer.xr.setFramebufferScaleFactor(t.fbScale);
  setFoveation(t.foveation);
  if (t.venue !== venueQuality && !renderer.xr.isPresenting) rebuildWorld(t.venue);
  if (xrStart && xrStart.reason !== 'stored') console.info(`perf: starting at ${t.id} (${xrStart.reason === 'step-up' ? 'the last session held a lower tier with room to spare' : xrStart.reason === 'no-90hz' ? 'this headset offers no 90 Hz' : 'first launch'})`);
}
{
  const xrSetSession = renderer.xr.setSession;
  renderer.xr.setSession = function (session) {
    if (session) {
      try {
        prepareSession(session);
      } catch (err) {
        reportError(err);
      }
    }
    return xrSetSession.call(this, session);
  };
}

// The stored tier after (part of) this session: idempotent from the session
// start, so a session the browser kills without 'sessionend' still counts.
function storePerf() {
  if (!xrStart || PERF_PINNED || !xrGov.auto) return;
  const notified = perfState.notified;
  perfState = recordSession(xrBase, xrStart, xrGov.report());
  perfState.notified = perfState.notified || notified;
  savePerfState(perfStorage, perfState);
}

// One XR frame for the governor: time is the XRFrame callback's timestamp.
function xrPerfFrame(time) {
  if (!fade.isClear) xrGov.hold(1); // spawns, teleports and surface changes happen behind the fade
  const fr = xrSession ? xrSession.frameRate : 0;
  if (xrGov.feed(time, fr > 0 ? fr : 0, menu.isOpen || vis.hidden)) onXrStep();
  // a step's stronger foveation (the edges of the view get coarser: visible) waits for the point's end
  if (pendingFoveation !== null && (menu.isOpen || !game || (game.state !== 'live' && game.state !== 'toss'))) {
    setFoveation(pendingFoveation);
    pendingFoveation = null;
  }
  if (!xrLayer && renderer.xr.isPresenting) xrLayer = readXrLayer();
  if (++perfFrames % 2700 === 0) storePerf(); // about every 30 s
  if (perfNotice && !menu.isOpen && game && game.state !== 'live' && game.state !== 'toss' && !presenter.callout.active) {
    perfNotice = false;
    presenter.callout.show('Graphics adjusted', { big: true, sub: 'Lowered a step for a smooth frame rate: B / Y › Sound & display › Graphics.', color: '#dfe7f0', seconds: 4 });
    perfState.notified = true; // once per device
    xrBase.notified = true;
    savePerfState(perfStorage, perfState);
  }
}

// A step (round 6): the refresh rate at once (the remedy: 72 Hz gives each
// frame 13.9 ms instead of 11.1; the compositor switches it), the foveation
// between points (xrPerfFrame); the framebuffer scale and the venue at the
// next session.
function onXrStep() {
  const t = currentXrTier();
  if (PERF_OVERRIDES.hz === null && t.hz < (requestedHz || 1000)) requestRate(t.hz);
  if (PERF_OVERRIDES.foveation === null && t.foveation > appliedFoveation) pendingFoveation = t.foveation;
  sessionStats.tier += `>${t.label.charAt(0)}`;
  console.info(`perf: ${t.id} (late frames ${Math.round(xrGov.lastStep.value * 100)} %)`);
  if (!perfState.notified && !PERF_PINNED) perfNotice = true; // shown between points, the first time only
  storePerf();
}

// One desktop frame for the governor: the pixel ratio changes between
// points only, so a rally never flickers.
function desktopPerfFrame(time) {
  if (deskGov.feed(time, 0, document.hidden)) console.info(`perf: desktop pixel ratio ${deskGov.tier.pixelRatio} (frames averaged ${Math.round(deskGov.lastStep.value)} ms)`);
  if (deskGov.tier.pixelRatio !== pixelRatio && (!game || (game.state !== 'live' && game.state !== 'toss'))) setPixelRatio(deskGov.tier.pixelRatio);
}

// The graphics setting changed (panel or VR menu).
function applyGraphics() {
  const auto = settings.graphics === 'auto';
  if (renderer.xr.isPresenting && xrSession) {
    // this session: rate and foveation now (up or down: the player chose),
    // framebuffer and venue at the next session
    const pick = pickXrTier(xrRates);
    xrBase = { ...perfState };
    xrStart = pick.start;
    xrGov.auto = auto;
    xrGov.setTier(pick.index);
    const t = currentXrTier();
    if (PERF_OVERRIDES.hz === null && t.hz !== requestedHz) requestRate(t.hz);
    pendingFoveation = null;
    if (PERF_OVERRIDES.foveation === null) setFoveation(t.foveation);
    if (!sessionStats.tier.endsWith(t.label.charAt(0))) sessionStats.tier += `>${t.label.charAt(0)}`;
  } else {
    xrGov.auto = auto;
    xrGov.setTier(pickXrTier(null).index);
    renderer.xr.setFramebufferScaleFactor(currentXrTier().fbScale);
    setFoveation(currentXrTier().foveation);
    const v = currentXrTier().venue;
    if (v !== venueQuality) rebuildWorld(v);
  }
  deskGov.auto = auto;
  deskGov.setTier(desktopTierFor(settings.graphics, DESK_TIERS));
  deskGov.startSession();
  if (!renderer.xr.isPresenting) setPixelRatio(deskGov.tier.pixelRatio);
  updateGraphicsNote();
}

function setPixelRatio(r) {
  if (r === pixelRatio) return;
  pixelRatio = r;
  renderer.setPixelRatio(r);
}

// The venue at another detail level: the old one is freed first (its
// textures are ~20 MB), the presenter's scoreboard moves to the new anchor.
function rebuildWorld(quality) {
  if (quality === venueQuality) return;
  const surface = world.surface;
  const board = presenter ? presenter.scoreboard.mesh : null;
  const speed = presenter ? presenter.speedBoard.mesh : null;
  if (board) world.scoreboard.remove(board);
  if (speed) speed.removeFromParent();
  scene.remove(world.group);
  disposeObject3D(world.group);
  world = createWorld(scene, { surface, quality, time: world.time });
  if (board) world.scoreboard.add(board);
  if (speed) world.speedBoard.add(speed);
  if (presenter) presenter.world = world;
  applyTimeExtras();
  venueQuality = quality;
  if (window.__tvr) window.__tvr.world = world;
  warmGPU();
  console.info(`perf: venue detail ${quality}`);
}

// Upload every texture and compile every material now, behind the landing
// page (or the menu), not the first frame each one is drawn: three uploads a
// texture and links a shader program lazily, and in the headset "first drawn"
// meant the middle of a rally (the racket's grip wrap, 1 MB with mipmaps, went
// up the first time the handle swung into view; found in the emulated
// session's upload log). Programs compiled on the 2D page are reused in the
// session: the XR render target keeps the canvas's colour space and tone
// mapping, so their cache keys match.
// spread (at startup): the programs now, the textures and the buffers over
// the next 2D frames (pumpWarm; a session that starts first finishes them).
function warmGPU(spread = false) {
  // the line-call replay's render target and program (nothing compiles or uploads when a review starts)
  if (presenter) presenter.hawkEye.warm(renderer);
  // the hands are hidden on the 2D page and three only compiles (and
  // uploads the buffers of) what it draws: show them for the compile so a
  // session's first frame links nothing
  // (and the drill's machine, targets and counter: round 6, shown only in a drill or Serve practice)
  const hidden = presenter ? [presenter.offHand, presenter.gripHand, presenter.offGripHand, ...(presenter.drillObjects || []), ...(world.warmObjects || [])].filter((h) => h && !h.visible) : [];
  for (const h of hidden) h.visible = true;
  const seen = new Set();
  const list = [];
  const add = (t) => {
    if (!t || !t.isTexture || seen.has(t)) return;
    seen.add(t);
    list.push(t);
  };
  scene.traverse((o) => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : null;
    if (!mats) return;
    for (const m of mats) {
      for (const k in m) add(m[k]);
      if (m.uniforms) for (const k in m.uniforms) add(m.uniforms[k] && m.uniforms[k].value);
      const extra = m.userData && m.userData.textures; // uniforms injected in onBeforeCompile (court, venue, windscreens)
      if (extra) for (let i = 0; i < extra.length; i++) add(extra[i]);
    }
  });
  if (spread && !renderer.xr.isPresenting && renderer.extensions.has('KHR_parallel_shader_compile')) {
    // the programs compile in the background and the first draw waits for
    // them (shadersPending: compileAsync says when they are linked), the
    // textures go up meanwhile (pumpWarm). Without the extension three
    // would warn and nothing can ask without blocking: the first frame's
    // draw waits for the links as before (delaying it behind the uploads
    // instead was measured: no earlier first frame, docs/dev/reports/performance.md)
    shadersPending = true;
    const ready = () => {
      if (!shadersPending) return;
      shadersPending = false;
      try {
        performance.mark('tvr:shaders');
      } catch {
        /* no user timing */
      }
    };
    renderer.compileAsync(scene, camera).catch(() => {}).then(ready);
    setTimeout(ready, 4000); // at the latest: draw (and wait for the links) as before
    for (const h of hidden) h.visible = false;
    warmQueue = { list, i: 0 };
    return;
  }
  renderer.compile(scene, camera);
  if (spread && !renderer.xr.isPresenting) {
    for (const h of hidden) h.visible = false;
    warmQueue = { list, i: 0 };
    return;
  }
  for (let i = 0; i < list.length; i++) renderer.initTexture(list[i]);
  warmQueue = null; // (a spread warm-up still going: this did all of it)
  // and draw everything once, so every vertex buffer is on the GPU too
  // (three uploads a geometry the first time it is drawn; compile does
  // not): the hands, and whatever is hidden or out of view until play
  // shows it (the comfort vignette, the close-call ring, the caption, the
  // racket's butt cap and grip below the view). Every pose, the ball cup
  // and every skin tone after that is a uniform update: nothing uploads
  // when they first appear mid-rally. On the 2D page only (in a session
  // the menu's hand change shows the hands at once, in the menu).
  if (!renderer.xr.isPresenting) primeBuffers();
  for (const h of hidden) h.visible = false;
}

// The startup warm-up's textures (warmGPU(true)), a few ms of uploads per 2D
// frame (at least one texture: the court's 2048 x 1024 is one upload), then
// the draw of everything (primeBuffers): the first frame comes sooner, and
// the page is not frozen meanwhile. Nothing of it may reach a session's
// play: a session that starts before it is done (Enter VR, or the browser's
// own prompt: VRButton also offers the session) finishes it at once, in
// 'sessionstart', before the session's first frame (finishWarm).
let warmQueue = null; // { list, i } textures still to upload, or null
let shadersPending = false; // the startup warm-up's programs are still compiling (nothing is drawn yet)
const WARM_MS = 6; // upload budget per 2D frame
function pumpWarm() {
  const q = warmQueue;
  if (!q) return;
  deskGov.hold(1); // these frames are not the page's frame rate
  const t0 = performance.now();
  while (q.i < q.list.length) {
    renderer.initTexture(q.list[q.i++]);
    if (performance.now() - t0 > WARM_MS) return;
  }
  if (!shadersPending) finishWarm(); // (its draw of everything needs the programs)
}
function finishWarm() {
  const q = warmQueue;
  if (!q) return;
  warmQueue = null;
  while (q.i < q.list.length) renderer.initTexture(q.list[q.i++]);
  // the buffers: in a session too, drawn to the hidden 2D canvas (the same
  // programs, see warmGPU)
  const xrOn = renderer.xr.enabled;
  renderer.xr.enabled = false;
  try {
    primeBuffers();
  } finally {
    renderer.xr.enabled = xrOn;
  }
}
function primeBuffers() {
  const saved = [];
  scene.traverse((o) => {
    saved.push(o, o.visible, o.frustumCulled);
    o.visible = true;
    o.frustumCulled = false;
  });
  const hands = [presenter.offHand, presenter.gripHand].filter(Boolean).map((h) => {
    const m = h.userData.mesh;
    const st = { m, s: m.scale.x };
    m.scale.setScalar(1e-6);
    return st;
  });
  renderer.render(scene, camera); // one extra frame on the 2D page (it is drawn over at once)
  for (const st of hands) st.m.scale.setScalar(st.s);
  for (let i = 0; i < saved.length; i += 3) {
    saved[i].visible = saved[i + 1];
    saved[i].frustumCulled = saved[i + 2];
  }
}

// The landing panel's line under the Graphics choice.
function updateGraphicsNote() {
  const el = document.getElementById('graphics-note');
  if (!el) return;
  const t = currentXrTier();
  const what = `${t.label}: ${t.hz} Hz, sharpness ×${t.fbScale}, ${t.venue === 'low' ? 'lighter' : 'full'} venue`;
  el.textContent =
    settings.graphics === 'auto'
      ? `Now ${what}. Auto steps down by itself if the headset can’t hold its frame rate, and remembers it.`
      : `${what}.`;
}

// ----------------------------------------------------------- XR frame --
const _aim = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
let stepMs = 0;

const STICK_CLICK_CENTRED = 0.35; // a thumbstick click only counts with the stick near centre
const stickClick = (h) => !!h && h.pressed.stick && h.stick.x * h.stick.x + h.stick.y * h.stick.y < STICK_CLICK_CENTRED * STICK_CLICK_CENTRED;

// One headset frame. frame / refSpace are a real XRFrame and reference
// space, or the fake ones from ?fakexr=1.
function xrFrame(dt, frame, refSpace) {
  const p0 = PROF ? performance.now() : 0;
  input.update(frame, refSpace);
  const L = input.hands.left;
  const R = input.hands.right;
  const racketHand = settings.hand === 'left' ? L : R;
  const offHand = settings.hand === 'left' ? R : L;

  // A controller gone (battery, asleep, put down for bare hands): pause on
  // the menu with what to do; the note says when they are back.
  padWatch.update(dt, input, settings.hand, vis.hidden); // (time with the system menu up does not count)
  vis.update(dt);
  const xrRate = xrSession && xrSession.frameRate > 0 ? xrSession.frameRate : 72;
  sessionStats.frame(dt, vis.hidden, 1 / xrRate);
  sessionStats.sample(dt, input, racketHand, game);
  if (padWatch.changed) {
    if (padWatch.problem) {
      openMenu();
      pause.setNote(padWatch.message, 'danger');
    } else if (menu.isOpen) pause.setNote('Controllers connected. Resume when you are ready.', 'good');
  }

  // Pause menu: B / Y (xr-standard buttons[5]) on either controller; a
  // thumbstick click with the stick centred works too, but not while a ball
  // is in play (a hard squeeze mid-swing can click the stick). Quest keeps
  // the left menu button and the right Meta button for the system. In the
  // menu, B / Y goes back a page, and closes it from the first page. During
  // the warm-up a stick click does nothing until its last card (which tells
  // you about it): players told to use a stick press it down.
  const clickOk = (menu.isOpen || !(game.state === 'live' || game.state === 'toss')) && !(warmup.active && warmup.step !== 'done');
  const bPressed = (L && L.pressed.b) || (R && R.pressed.b);
  if (bPressed || (clickOk && (stickClick(L) || stickClick(R)))) {
    if (menu.isOpen) {
      if (bPressed) pause.back();
      else closeMenu();
    } else openMenu();
  }
  if (menu.isOpen) {
    // The laser is on the racket hand; on the racket pages it moves to the
    // off hand so the racket stays free to look at (the other hand stands in
    // if one is missing).
    const racketPage = pause.page === 'racket' || pause.page === 'align' || pause.page === 'measure';
    const first = racketPage ? offHand : racketHand;
    const second = racketPage ? racketHand : offHand;
    const pointer = first && first.tracked && first.aim.valid ? first : second && second.tracked && second.aim.valid ? second : null;
    const aim = pointer ? xrShell.loco.poseToWorld(pointer.aim, _aim) : null;
    pause.tick();
    const id = menu.update(aim, !!(pointer && pointer.pressed.trigger), dt);
    if (menu.hoverChanged && menu.hoveredId && pointer) input.pulse(pointer.handedness, 0.12, 10);
    if (id) {
      // a press: a click and a firmer tick (the button depresses on the panel)
      audio.click(true);
      if (pointer) input.pulse(pointer.handedness, 0.24, 14);
      onMenuAction(id, menu.clickDir);
    }
    else if (pause.page === 'align' && racketHand && racketHand.pressed.trigger && (pointer !== racketHand || !menu.hoveredId)) captureAlignment(racketHand);
    else if (pause.page === 'measure' && racketHand && racketHand.pressed.trigger && (pointer !== racketHand || !menu.hoveredId)) captureMeasure(racketHand);
  } else if (warmup.active) {
    // the lesson: A / X held for WARMUP.skipHoldS skips its step (a bar fills)
    warmup.holdSkip(dt, !!((L && L.buttons.a) || (R && R.buttons.a)));
  } else {
    // A / X: re-centre to the current spot, skip the wait after a point
    const aPressed = (L && L.pressed.a) || (R && R.pressed.a);
    if (aPressed && !tourPress()) game.skip(); // (a tournament's draw or result card first)
  }
  if (menu.isOpen && warmup.active) warmup.holdSkip(dt, false);
  // the headset was recentred (see onReferenceReset): re-centre like A / X,
  // between points only (a spawn never happens with a ball in play)
  if (recenterPending && !menu.isOpen && game.state === 'ready' && xrShell.spawnPhase === 'idle') {
    recenterPending = false;
    game.skip();
  }
  xrShell.menuOpen = menu.isOpen;
  presenter.menuOpen = menu.isOpen;
  const inp = xrShell.update(dt, input, game);
  // a standing player whose floor looked wrong was set to a standard height at the spawn (HumanShell FLOOR_CHECK): say so once
  if (xrShell.floorAdjusted && !floorNoted && game.state === 'ready' && !menu.isOpen && !presenter.callout.active) {
    floorNoted = true;
    presenter.callout.show('Height set for you', { big: true, sub: 'Your floor looked off. To change it: B / Y › Controls & comfort › Body & movement.', color: '#dfe7f0', seconds: 5 });
  }
  game.paused = menu.isOpen || vis.paused || warmup.holding || tourHold; // (tourHold: the tournament's draw waits for A / X)
  const t0 = performance.now();
  game.step(Math.min(dt, 1 / 30), inp);
  stepMs = performance.now() - t0;
  sessionStats.events(game.events, game.nearIsHuman);
  if (fake && robot) robot.observe(game.events);
  if (warmup.active) warmup.observe(game.events, inp.head);

  // this frame's head pose on the camera (see the header)
  if (input.head.tracked) {
    camera.position.copy(input.head.position);
    camera.quaternion.copy(input.head.quaternion);
    rig.updateMatrixWorld(true);
  }
  vignette.update(dt, xrShell.loco.speed, xrShell.loco.isTurning);
  fade.update(dt);
  if (warmup.active) {
    const w = _wf;
    w.game = game;
    w.head = inp.head;
    w.rigYaw = rig.rotation.y;
    w.spawning = xrShell.spawnPhase !== 'idle';
    w.trigger = !menu.isOpen && !!((L && L.pressed.trigger) || (R && R.pressed.trigger));
    warmup.update(menu.isOpen || vis.paused ? 0 : dt, w);
  }
  presenter.update(game.paused ? 0 : dt, camera, inp, camera, dt); // the fingers follow the buttons in the menu too
  if (PROF) {
    const i = PROF.n % PROF.size;
    PROF.input[i] = t0 - p0;
    PROF.step[i] = stepMs;
    PROF.present[i] = performance.now() - t0 - stepMs;
  }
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
  if (mode === 'robot' && (game.state === 'matchOver' || game.state === 'drillOver') && game.stateTime > 10) game.restart();
  fade.update(dt);
  const fp = mode === 'robot' && FIRST_PERSON;
  if (fp) headCam.update(dt * SPEED, robotShell.input.head.position, game);
  else broadcast.update(dt * SPEED, game, presenter, camera.aspect);
  presenter.update(dt * SPEED, camera, mode === 'robot' ? robotShell.input : null, fp ? camera : placeCalloutEye(camera, 4.2, 0.75));
  scoreBug.update(game);
}

// ------------------------------------------------- ?debug frame profile --
// Per frame, in ring buffers (no allocation): the headset logic split into
// input (XRInput, menu, HumanShell), game.step and presentation (vignette,
// fade, presenter), renderer.render, the whole frame, draw calls and
// triangles (both eyes in a session), and every texture upload
// (texImage* / texSubImage* / compressedTex*, wrapped on the renderer's GL
// context): counted per frame and listed with the game state, because an
// upload in the middle of a rally is a hitch on a headset; vertex / index
// buffer uploads (bufferData / bufferSubData) likewise, in bufferUploads /
// bufferEvents. __tvr.prof.
const PROF_SIZE = 8192;
const PROF = DEBUG
  ? {
      size: PROF_SIZE,
      n: 0, // frames recorded (index n % size)
      input: new Float32Array(PROF_SIZE),
      step: new Float32Array(PROF_SIZE),
      present: new Float32Array(PROF_SIZE),
      render: new Float32Array(PROF_SIZE),
      frame: new Float32Array(PROF_SIZE),
      calls: new Uint16Array(PROF_SIZE),
      tris: new Uint32Array(PROF_SIZE),
      uploads: new Uint16Array(PROF_SIZE),
      uploadBytes: new Float32Array(PROF_SIZE),
      bufferUploads: new Uint16Array(PROF_SIZE), // bufferData / bufferSubData calls with data
      bufferBytes: new Float32Array(PROF_SIZE),
      xr: new Uint8Array(PROF_SIZE), // 1: a headset frame
      state: new Uint8Array(PROF_SIZE), // PROF_STATES index of game.state
      events: [], // [{frame, fn, w, h, bytes, state, gameTime, ballZ, ballVz, xr}] (capped)
      maxEvents: 4000,
      bufferEvents: [], // [{frame, fn, bytes, state, gameTime}] (capped; vertex / index buffer uploads)
      buffers: 0, // buffer uploads in all
      links: 0, // shader programs linked
      _up: 0,
      _upBytes: 0,
      _buf: 0,
      _bufBytes: 0,
      _small: 0,
      reset() {
        this.n = 0;
        this.events.length = 0;
        this.bufferEvents.length = 0;
        this._small = 0;
      },
    }
  : null;
const PROF_STATES = ['other', 'live', 'toss', 'ready', 'pointOver', 'gameOver', 'matchOver'];

function profFrame(frame, f0, r0) {
  const P = PROF;
  const i = P.n % P.size;
  const now = performance.now();
  P.render[i] = now - r0;
  P.frame[i] = now - f0;
  P.calls[i] = Math.min(65535, renderer.info.render.calls);
  P.tris[i] = renderer.info.render.triangles;
  P.uploads[i] = Math.min(65535, P._up);
  P.uploadBytes[i] = P._upBytes;
  P.bufferUploads[i] = Math.min(65535, P._buf);
  P.bufferBytes[i] = P._bufBytes;
  P._buf = 0;
  P._bufBytes = 0;
  P.xr[i] = frame ? 1 : 0;
  const s = game ? PROF_STATES.indexOf(game.state) : 0;
  P.state[i] = s < 0 ? 0 : s;
  P._up = 0;
  P._upBytes = 0;
  P.n++;
}

if (PROF) {
  const gl = renderer.getContext();
  const dims = (fn, a) => {
    // (target, level, x|internalformat, ...): the width/height arguments, or the source element's
    if (fn === 'texImage2D' || fn === 'texSubImage2D') {
      if (a.length >= 8 && typeof a[fn === 'texImage2D' ? 3 : 4] === 'number') return fn === 'texImage2D' ? [a[3], a[4]] : [a[4], a[5]];
      const src = a[a.length - 1];
      return src ? [src.width || src.videoWidth || 0, src.height || src.videoHeight || 0] : [0, 0];
    }
    if (fn === 'texImage3D') return [a[3], a[4] * a[5]];
    if (fn === 'texSubImage3D') return [a[5], a[6] * a[7]];
    if (fn === 'compressedTexImage2D') return [a[3], a[4]];
    if (fn === 'compressedTexSubImage2D') return [a[4], a[5]];
    return [0, 0];
  };
  // shader programs linked (a compile + link is a hitch of tens of ms on a headset)
  const link = gl.linkProgram;
  gl.linkProgram = function (program) {
    if (PROF.events.length < PROF.maxEvents) PROF.events.push({ frame: PROF.n, fn: 'linkProgram', w: 0, h: 0, bytes: 0, state: game ? game.state : '', gameTime: game ? game.time : 0, ballZ: 0, ballVz: 0, xr: renderer.xr.isPresenting });
    PROF.links++;
    return link.call(this, program);
  };
  // vertex / index buffer uploads (a new geometry, or attributes changed);
  // listed apart from the texture uploads in `events`
  for (const fn of ['bufferData', 'bufferSubData']) {
    const orig = gl[fn];
    gl[fn] = function (target, data, ...rest) {
      // bufferData(target, data, usage) / bufferSubData(target, offset, data, ...)
      const src = fn === 'bufferSubData' ? rest[0] : data;
      // a partial update (srcOffset, length in elements) sends only that range
      const part = fn === 'bufferSubData' && rest.length >= 3 && rest[2] > 0 && src && src.BYTES_PER_ELEMENT;
      const bytes = part ? rest[2] * src.BYTES_PER_ELEMENT : src && typeof src === 'object' ? src.byteLength || 0 : 0;
      if (bytes > 0) {
        PROF._buf++;
        PROF._bufBytes += bytes;
        PROF.buffers++;
        if (PROF.bufferEvents.length < 2000) PROF.bufferEvents.push({ frame: PROF.n, fn, bytes, state: game ? game.state : '', gameTime: game ? game.time : 0 });
      }
      return orig.call(this, target, data, ...rest);
    };
  }
  for (const fn of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'compressedTexImage2D', 'compressedTexSubImage2D']) {
    const orig = gl[fn];
    if (typeof orig !== 'function') continue;
    gl[fn] = function (...a) {
      const [w, h] = dims(fn, a);
      const bytes = w * h * 4;
      // a null data pointer only allocates storage (render targets): not an upload
      const alloc = (fn === 'texImage2D' || fn === 'texImage3D') && a.length >= 9 && (a[a.length - 1] === null || a[a.length - 1] === undefined);
      if (!alloc) {
        PROF._up++;
        PROF._upBytes += bytes;
        // small uploads (three's 12 x 12 bone texture for a skinned body goes up every frame) are counted, but listed only the first few times
        if (PROF.events.length < PROF.maxEvents && (bytes >= 16384 || PROF._small++ < 20)) {
          const st = game ? game.ball.state : null;
          PROF.events.push({ frame: PROF.n, fn, w, h, bytes, state: game ? game.state : '', gameTime: game ? game.time : 0, ballZ: st ? st.position.z : 0, ballVz: st ? st.velocity.z : 0, xr: renderer.xr.isPresenting });
        }
      }
      return orig.apply(this, a);
    };
  }
}

// --------------------------------------------------------------- loop --
let lastMs = null;
let fpsAvg = 72;
let frameMsAvg = 0;
const stats = { calls: 0, triangles: 0, fps: 0, frameMs: 0, stepMs: 0, geometries: 0, textures: 0, programs: 0 };

let frameDt = 0;
let frameR0 = 0;
// The frame's logic (runFrame: its own try, apart from the render).
function frameLogic(timeMs, frame) {
  const dt = frameDt;
  // ?debug: __tvr.pausedOn (set by __tvr.pauseWhen / __tvr.freeze) holds a
  // headset frame's logic so the view stays on that exact moment (xrFrame
  // re-derives game.paused every frame, so pausing the game alone is undone
  // on the next frame); the eyes still follow the head and keep rendering.
  const held = DEBUG && !!window.__tvr.pausedOn;
  if (frame) {
    if (!held) xrFrame(dt, frame, renderer.xr.getReferenceSpace());
    xrPerfFrame(timeMs);
  } else if (shadersPending) {
    pumpWarm(); // the startup's programs still compiling: textures only, nothing drawn or played yet
    deskGov.hold(1);
    return;
  } else {
    pumpWarm();
    desktopPerfFrame(timeMs);
    if (FAKE_XR) {
      if (!held) {
        const fx = fake.next(Math.min(dt, 1 / 30), { game, shell: xrShell, menu, pause });
        xrFrame(Math.min(dt, 1 / 30), fx, fake.refSpace);
      }
    } else desktopFrame(dt);
  }
  if (!frame && previewDue > 0 && --previewDue === 0) snapVrPreview();
}
// The frame's render: whatever the logic did, the world is drawn.
function frameRender() {
  frameR0 = performance.now();
  if (shadersPending && !renderer.xr.isPresenting) return; // (see frameLogic: the first draw waits for the programs)
  renderer.render(scene, camera);
}

function onFrame(timeMs, frame) {
  if (frame) frameStart(frame); // one viewer pose a frame for three and XRInput (src/app/viewerPoseShare.js)
  const raw = lastMs === null ? 1 / 72 : (timeMs - lastMs) / 1000;
  lastMs = timeMs;
  const dt = Math.min(0.1, Math.max(0, raw));
  const f0 = performance.now();
  frameR0 = f0;
  frameDt = dt;
  if (PROF) {
    const i = PROF.n % PROF.size;
    PROF.input[i] = PROF.step[i] = PROF.present[i] = -1; // -1: no headset logic ran this frame
  }
  runFrame(frameLogic, frameRender, errors, timeMs, frame);
  if (frame) {
    frameEnd();
    if (!vis.hidden) sessionStats.cpu(performance.now() - f0); // the frame's own CPU time (the report's frame.p95)
  }
  if (errors.count !== lastErrorCount) noteErrors();
  const r0 = frameR0;
  if (PROF) profFrame(frame, f0, r0);
  const info = renderer.info;
  stats.calls = shadersPending && !frame ? 0 : info.render.calls; // (nothing drawn yet: the last render() was a warm-up's)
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

// An error outside the frame loop (setup, session start / end).
function reportError(err) {
  errors.report(err);
  noteErrors();
}
// After an error: the debug handle, and the pause menu's first page if it is open.
function noteErrors() {
  lastErrorCount = errors.count;
  if (typeof window === 'undefined') return;
  if (window.__tvr) {
    window.__tvr.lastError = errors.first;
    window.__tvr.errorCount = errors.count;
    window.__tvr.errorLast = errors.last;
  }
  if (menu.isOpen && pause.page === 'main') pause.refresh();
}

// ------------------------------------------------------------ sessions --
// Shared by session start and end: nothing from the previous mode leaks in.
function resetXRState() {
  padWatch.reset();
  closeMenu();
  vis.reset();
  recenterPending = false;
  floorNoted = false;
  lastMs = null; // the XR frame clock and the window's are not the same timeline
  fade.set(0);
  vignette.reset();
  xrShell.reset();
  camera.position.set(0, 0, 0);
  camera.quaternion.identity();
  rig.position.set(0, 0, 0);
  rig.rotation.set(0, 0, 0);
}

// The system recenter (hold the Meta button on Quest) moves the reference
// space's origin to where you stand and look and fires 'reset' on it: from
// then on the world would sit offset and turned under you until the next
// spawn happened to move you. Treat it as A / X: re-centre to your spot,
// facing the net, behind the fade, at once between points or when the next
// point is set up. (Found running in an emulated session, whose device
// offers recenter(); nothing listened for 'reset'.)
function onReferenceReset() {
  recenterPending = true;
  xrGov.hold(1); // the jump is not a slow frame
  // every pose jumps with the space: the racket and the toss must not read it as a swing or a throw
  if (game) game.rigJumped();
}

// Audio needs a user gesture: the Enter VR click normally gives it, but a
// session started from the browser's own prompt (navigator.xr.offerSession)
// may not, so the first trigger / grip press in VR resumes it too.
const resumeAudioOnInput = () => {
  if (audio.resume() === 'running') audio.crowd('ambient');
};

function onVisibility(state) {
  const r = vis.set(state);
  xrGov.hold(1); // the first frames back are not the game's
  if (!vis.hidden) audio.resume();
  if (r === 'ready' && !menu.isOpen) presenter.callout.show('Ready…', { big: true, force: true, sub: 'Play goes on in a moment.', color: '#d9f23e', seconds: READY_S + 0.25 });
  if (game) game.rigJumped(); // the poses after the system menu start a fresh motion
}

// What three built for the session (round 6, docs/dev/reports/performance.md):
// the layer (an XRProjectionLayer on Quest Browser, else an XRWebGLLayer),
// its eye buffer (both eyes side by side), the MSAA samples and whether they
// resolve on the tile (WEBGL_multisampled_render_to_texture; three falls back
// to a multisampled renderbuffer and a blit when the layer wants its depth),
// whether the compositor takes the depth, and the foveation the layer reports.
function readXrLayer() {
  try {
    const L = renderer.xr.getBaseLayer ? renderer.xr.getBaseLayer() : null;
    if (!L) return null;
    const rt = renderer.getRenderTarget();
    const proj = typeof L.textureWidth === 'number';
    const msrtt = renderer.extensions.has('WEBGL_multisampled_render_to_texture');
    const props = rt ? renderer.properties.get(rt) : null;
    return {
      kind: proj ? 'projection' : 'webgl',
      width: proj ? L.textureWidth : L.framebufferWidth,
      height: proj ? L.textureHeight : L.framebufferHeight,
      samples: rt ? rt.samples : 0,
      tileMsaa: !!(rt && rt.samples > 0 && msrtt && !(props && props.__useRenderToTexture === false)),
      depthToCompositor: L.ignoreDepthValues === false,
      foveation: typeof L.fixedFoveation === 'number' ? L.fixedFoveation : null,
    };
  } catch {
    return null;
  }
}
// One line for the landing page's copy of the report: the tiers, the rate and
// what three built (what only a real headset can say).
function graphicsLine() {
  const L = xrLayer;
  const hz = requestedHz ? `${requestedHz} Hz asked` : 'rate not set';
  const layer = L ? `${L.kind} ${L.width}x${L.height} · MSAA ${L.samples}${L.samples ? (L.tileMsaa ? ' on tile' : ' blit') : ''} · fov ${L.foveation !== null ? L.foveation : appliedFoveation}${L.depthToCompositor ? ' · depth out' : ''}` : 'no layer read';
  return `GRAPHICS  ${sessionStats.tier || '–'} · ${hz} · ${layer}`;
}

// The session's end: the Session report on the landing page and in storage
// (to read on the 2D page, or a phone / PC that opens the same page).
function keepReport() {
  let r;
  try {
    r = sessionReport();
  } catch (err) {
    reportError(err);
    return;
  }
  if (!r || !(r.numbers.tosses + r.numbers.contacts + r.numbers.missed + r.numbers.minutes > 0)) return;
  const text = { code: r.code, status: r.status, rows: r.rows, tryLine: r.tryLine, gfx: graphicsLine(), at: new Date().toISOString() };
  try {
    localStorage.setItem(REPORT_STORAGE, JSON.stringify(text));
  } catch {
    /* storage blocked: the page still shows it */
  }
  showLandingReport(text);
}
function showLandingReport(r) {
  const box = document.getElementById('session-report');
  if (!box || !r || !Array.isArray(r.rows)) return;
  const code = box.querySelector('[data-report=code]');
  const rows = box.querySelector('[data-report=rows]');
  const tip = box.querySelector('[data-report=try]');
  if (code) code.textContent = r.code || '';
  if (rows) rows.textContent = r.rows.join('\n') + (typeof r.gfx === 'string' && r.gfx ? `\n${r.gfx}` : '');
  if (tip) tip.textContent = r.tryLine || '';
  box.hidden = false;
}
try {
  const kept = localStorage.getItem(REPORT_STORAGE);
  if (kept) showLandingReport(JSON.parse(kept));
} catch {
  /* nothing kept, or storage blocked */
}

function onSessionStart() {
  const session = renderer.xr.getSession();
  audio.prepareEssentials(); // (a session the browser offered before the page was done: the rally's sounds first, now)
  resetXRState();
  sessionStats.reset(); // this session's report starts empty
  camera.near = XR_NEAR;
  camera.updateProjectionMatrix();
  audio.resume();
  audio.crowd('ambient');
  // the tier was normally chosen in setSession, before the layer existed
  if (!session || xrPrepared !== session) prepareSession(session);
  xrSession = session || null;
  requestedHz = 0;
  perfNotice = false;
  const tier = currentXrTier();
  sessionStats.tier = tier.label.charAt(0); // the report's tier path ('Q', 'Q>B', ...)
  requestRate(tier.hz); // guarded: only a rate the session offers
  if (session) {
    // a system overlay (a notification, the Meta menu) over the session:
    // the game pauses by itself (no menu: only a deliberate press opens it),
    // and when it goes, "Ready…" for a second before the ball moves
    session.addEventListener('visibilitychange', () => onVisibility(session.visibilityState));
    session.addEventListener('selectstart', resumeAudioOnInput);
    session.addEventListener('squeezestart', resumeAudioOnInput);
    const ref = renderer.xr.getReferenceSpace();
    if (ref && typeof ref.addEventListener === 'function') ref.addEventListener('reset', onReferenceReset);
  }
  presenter.resetSession();
  presenter.introEnabled = true;
  startGame('xr');
  if (shouldWarmup()) startWarmup();
  else startPendingTour(); // (an event picked on the landing page)
}

// What the coach learned this session, for the next one (per Play style; src/game/coach.js save).
function storeCoach() {
  if (game && mode === 'xr') saveJSON(COACH.storageKey, game.coach.save());
}

function onSessionEnd() {
  warmup.stop('exit');
  // a tournament match ends with the session (the record is already kept: it starts again at 0-0 next time)
  if (tourGame()) {
    tourHold = false;
    tourAwait = null;
    tourAfter = null;
    setVenue(settings.surface, 'time' in settings ? settings.time : null);
    presenter.setFarPlayer({ handed: 'right', kit: null });
  }
  if (sessionMode.end()) panel?.refresh(); // (the warm-up's ball machine was this session's: your mode again)
  keepReport();
  storeCoach();
  storePerf();
  xrSession = null;
  xrPrepared = null;
  perfNotice = false;
  resetXRState();
  // what a step left for the next session: the venue now (back on the 2D
  // page, where the rebuild's pause doesn't matter), the framebuffer scale
  // in prepareSession
  const tier = currentXrTier();
  if (tier.venue !== venueQuality) rebuildWorld(tier.venue);
  deskGov.startSession();
  updateGraphicsNote();
  camera.near = DESKTOP_NEAR;
  camera.fov = 34;
  layoutView();
  startGame(ROBOT ? 'robot' : 'exhibition');
}


renderer.xr.addEventListener('sessionstart', () => {
  try {
    finishWarm(); // the startup warm-up's rest, if any: before the first XR frame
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
    },
    // hold right now (in a headset session the frame logic stops, the view keeps rendering)
    freeze(reason = 'freeze') {
      game.paused = true;
      window.__tvr.pausedOn = reason;
    },
    prof: PROF,
    game: null, world, settings, stats, presenter, audio, renderer, scene, camera, headCam, broadcast, input, menu, pause, xrShell, robotShell, robot: null, fake: null, lastError: '', errorCount: 0, errorLast: '', lastAlign: null, xrFrame, applySetting, onMenuAction, captureAlignment, warmup, startWarmup,
    // the tournament (round 7): its state and the flow's steps (tools/shoot.mjs 'tournament')
    tour, tourFlow: { startTourMatch, onTourAction, tourPress, showDraw, showChampion, leaveTourGame, state: () => ({ hold: tourHold, await: tourAwait, after: tourAfter, inMatch: tourGame() }) },
    // the Session report (and what feeds it), the overlay pause, a throwing frame for tests (?debug only)
    diag, sessionStats, sessionReport, keepReport, onVisibility, vis, errors, openMenu, closeMenu,
    // the frame-rate governors (perf is a fresh snapshot on each read)
    perfGov: { xr: xrGov, desktop: deskGov },
    xrPerfFrame,
    rebuildWorld,
    viewerPoseStats,
  };
  Object.defineProperty(window.__tvr, 'perf', {
    enumerable: true,
    get: () => ({
      graphics: settings.graphics,
      tier: currentXrTier(),
      xr: xrGov.snapshot(),
      desktop: { ...deskGov.snapshot(), pixelRatio },
      venue: venueQuality,
      foveation: appliedFoveation,
      requestedHz,
      frameRate: xrSession ? xrSession.frameRate : null,
      supportedFrameRates: xrRates,
      // the eye buffer three renders into this session (both eyes side by side), e.g. to read on a headset
      eyeBuffer: (() => {
        const rt = renderer.xr.isPresenting ? renderer.getRenderTarget() : null;
        return rt ? { width: rt.width, height: rt.height, samples: rt.samples } : null;
      })(),
      layer: xrLayer,
      pendingFoveation,
      start: xrStart,
      stored: { ...perfState },
      pinned: PERF_PINNED,
      overrides: PERF_OVERRIDES,
    }),
  });
}
updateGraphicsNote();

if (FAKE_XR) {
  mode = 'xr';
  game = makeGame('xr');
  presenter.setGame(game);
  uploadHint();
  presenter.vr = true;
  robot = new RobotHuman({ seed: SEED + 100, hand: settings.hand });
  fake = new FakeXR({ robot, hand: settings.hand });
  scoreBug.show(false);
  camera.fov = 90;
  camera.near = XR_NEAR;
  camera.updateProjectionMatrix();
  if (DEBUG) {
    window.__tvr.game = game;
    window.__tvr.robot = robot;
    window.__tvr.fake = fake;
  }
  if (shouldWarmup()) startWarmup();
} else startGame(ROBOT ? 'robot' : 'exhibition');

// Enter VR button (three's VRButton, restyled by index.html). VRButton asks
// for 'local-floor', 'bounded-floor' and 'layers' as optional features
// itself; three then requests the 'local-floor' space, which Quest Browser
// always grants for immersive-vr. No hand tracking is requested: hands are
// ignored by XRInput anyway.
// The sounds a rally needs (src/audio/audio.js ESSENTIAL: racket, bounces,
// net, the umpire's cues, the drill's chimes) are made before the Enter VR
// button exists, in slices with the page painted between (round 6 review: in
// a session synthesis gets nothing in a rally and 2 ms between points, so a
// quick Enter VR could start the first rally with banks still missing:
// silence). ~0.3 s on a desktop; the crowd and the rest follow in idle time.
for (let i = 0; !audio.essentialsReady && i < 400; i++) {
  audio.prepareEssentials(24);
  await bootStep('sounds', 90);
}
const slot = document.getElementById('vr-slot');
let vrButton = null;
if (slot) {
  delete slot.dataset.loading;
  const button = VRButton.createButton(renderer);
  vrButton = button;
  slot.appendChild(button);
  // the click is a user gesture: start the audio while we have it
  button.addEventListener('click', () => audio.resume(), { capture: true });
}
// The landing page's state (index.html shows the Enter VR button, or the
// "Play it on your Quest" card instead): body[data-xr] = 'checking' | 'ok' |
// 'unsupported' (WebXR, no headset) | 'none' (no WebXR) | 'insecure' (WebXR
// needs HTTPS).
function setXrState(state, why = '') {
  document.body.dataset.xr = state;
  const w = document.getElementById('notice-why');
  if (w && why) w.textContent = why;
}
if (!('xr' in navigator)) {
  if (window.isSecureContext === false) setXrState('insecure', 'WebXR needs a secure (https) page: open the https address, or the published game, on your headset.');
  else setXrState('none', 'This browser has no WebXR, so a CPU match plays behind this panel instead.');
} else if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr
    .isSessionSupported('immersive-vr')
    .then((ok) => {
      if (ok) return setXrState('ok');
      if (vrButton && vrButton.tagName === 'BUTTON') vrButton.disabled = true;
      setXrState('unsupported', 'No VR headset is connected to this browser, so a CPU match plays behind this panel instead.');
    })
    .catch(() => setXrState('unsupported'));
}

// The "Play it on your Quest" card's still of the headset's view: once, a
// few seconds in, the scene drawn from a player's eyes at the near baseline
// (the exhibition's near player hidden, your racket in front of you) into a
// corner of the canvas, copied to the card's own 2D canvas, and drawn over
// by the frame's own render straight after. One extra render, once.
let previewDue = FAKE_XR ? 0 : 150; // frames until the still is taken
const _pvM = new THREE.Matrix4();
const _pvQ = new THREE.Quaternion();
const _pvE = new THREE.Euler();
function snapVrPreview() {
  const el = document.getElementById('vr-preview');
  const fig = document.getElementById('vr-preview-fig');
  const xr = document.body.dataset.xr;
  if (!el || !fig || mode !== 'exhibition' || renderer.xr.isPresenting || xr === 'ok' || xr === 'checking') return;
  const cv = renderer.domElement;
  const w = el.width;
  const h = el.height;
  // a narrow (phone) canvas takes the still smaller and scales it up
  const k = Math.min(1, cv.width / w, cv.height / h);
  const rw = Math.floor(w * k);
  const rh = Math.floor(h * k);
  if (rw < 160) return;
  const cam = new THREE.PerspectiveCamera(62, w / h, 0.03, 250);
  cam.position.set(0.3, 1.66, 12.6);
  cam.lookAt(-0.2, 0.95, -2);
  cam.updateMatrixWorld();
  const pr = renderer.getPixelRatio();
  const near = presenter.nearBody.group.visible;
  const racket = presenter.racket;
  const racketShown = racket.visible;
  presenter.nearBody.group.visible = false;
  // the racket in your right hand, low and to the right, head up and forward
  _pvQ.setFromEuler(_pvE.set(-0.55, -0.35, -0.5));
  _pvM.compose(cam.position.clone().add(new THREE.Vector3(0.3, -0.62, -0.42).applyQuaternion(cam.quaternion)), cam.quaternion.clone().multiply(_pvQ), new THREE.Vector3(1, 1, 1));
  const saved = racket.matrix.clone();
  racket.matrix.copy(_pvM);
  racket.matrixWorldNeedsUpdate = true;
  racket.visible = true;
  try {
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, rw / pr, rh / pr);
    renderer.setViewport(0, 0, rw / pr, rh / pr);
    renderer.render(scene, cam);
    const g = el.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cv, 0, cv.height - rh, rw, rh, 0, 0, w, h);
    fig.hidden = false;
  } finally {
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cv.width / pr, cv.height / pr);
    presenter.nearBody.group.visible = near;
    racket.matrix.copy(saved);
    racket.matrixWorldNeedsUpdate = true;
    racket.visible = racketShown;
  }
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

// desktop: pause the exhibition while the tab is hidden (in a headset
// session the XR session's own visibilitychange does this)
document.addEventListener('visibilitychange', () => {
  if (!renderer.xr.isPresenting && game) game.paused = document.hidden;
  lastMs = null;
  deskGov.hold(1);
});

warmGPU(true);
renderer.setAnimationLoop(onFrame);
