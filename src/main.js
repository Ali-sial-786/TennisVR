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
// ?quality=low|high (venue detail), ?viewscale=0.8 (the drawn share of the
// eye buffer, 0.5-1), ?light=0|1|2|3|4 (the light path, src/app/lightPath.js).
// Each one pins that value over the graphics tier.
//
// Graphics (settings.graphics, tiers in src/app/perfGovernor.js): 'auto'
// starts each session at the tier stored for this device ('tennisvr.perf')
// and the frame-rate governor answers late frames: first with a smaller
// viewport in the same eye buffer (1 -> 0.9 -> 0.8, src/app/viewScale.js:
// the pixels at once, no new layer; back up slowly, between points), then
// with a step down. A step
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
// headset when one try held both). An error is logged once in full (the
// console, window.__tvr.lastError and the report's Details); the player sees
// plain words only (round 8): a caption "Something went wrong" with the way
// out (B / Y › Match › Restart match) at the first one, the same on the pause
// menu's first page, and after ERROR_RESTART.frames failed logic frames in a
// row the game is started again behind a fade (the session goes on) and the
// caption says so. A start-up that throws (index.html) or an Enter VR the
// browser refuses (vrFailed) says what to do on the landing page.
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
import { venueLinked } from './world/stadium.js';
import { applyGrade } from './world/grade.js';
import { XRInput, HAPTIC } from './player/xrInput.js';
import { ControllerWatch, PauseHold } from './player/controllerWatch.js';
import { ContactSpeedLog } from './racket/racketRig.js';
import { Vignette, FadeScreen, RoomMarker, vignetteCap } from './player/comfort.js';
import { RollCheck, alignTrims, measurePlayer } from './player/racketSetup.js';
import { DEFAULT_SETTINGS, SETTING_OPTIONS, loadSettings, saveSettings, bindSettingsPanel, formatSetting, loadJSON, saveJSON, cycleSetting, BLINK_NOTICE, MOVE_NOTICE, ASSIST_NOTICE, TWO_HAND_NOTICE } from './ui/settings.js';
import { VRMenu } from './ui/vrMenu.js';
import { PauseMenu, COACH_RESET_NOTE, NEW_PLAYER_NOTE, AIM_REDUCED } from './ui/pauseMenu.js';
import { scoreStatus } from './ui/scoreCall.js';
import { SessionMode, keepsBests } from './app/sessionChoices.js';
import { MotionAsk } from './ui/motionAsk.js';
import { OkButton, swallowMenuPress } from './app/okButton.js';
import { Warmup, WARMUP_STORAGE, lessonFor, lessonSeen, lessonDue, markLessonSeen } from './ui/tutorial.js';
import { buildReport, graphicsText } from './ui/sessionReport.js';
import { diag } from './game/diag.js';
import { SessionStats } from './app/sessionStats.js';
import { ErrorLog, runFrame, ERROR_RESTART, ERROR_CAPTION } from './app/frameGuard.js';
import { VisibilityPause, READY_S } from './app/visibility.js';
import { frameStart, frameEnd, viewerPoseStats, setPoseHook } from './app/viewerPoseShare.js';
import { settleShapes } from './core/shape.js';
import { ViewScale } from './app/viewScale.js';
import { JitWarm, JIT_WARM, drawnParts } from './app/jitWarm.js';
import { GameAudio } from './audio/audio.js';
import { TennisGame } from './game/game.js';
import { COACH, FIRST_MATCH, firstMatchComfortable } from './game/coach.js';
import { DRILL_BEST_KEY, loadBests } from './game/drill.js';
import { Tournament, TOURNAMENT_KEY, eventById, trophyLine, continueLine } from './game/tournament.js';
import { FORMATS_SEEN_KEY, markFormatSeen, formatSeen } from './ui/tournamentCards.js';
import { tournamentMenu } from './ui/tournamentMenu.js';
import { TourFlow, storeTournament } from './app/tourFlow.js';
import { venueSetter } from './app/venue.js';
import { castKit } from './character/cast.js';
// the drill's personal bests (main.js keeps them; presenter.onDrillBest): round 9 final, per pattern and
// speed under a new key (src/game/drill.js DRILL_BEST_KEY); the old per-pattern 'tennisvr.drillBest' is dropped silently
const OLD_DRILL_BEST_KEY = 'tennisvr.drillBest';
import { HumanShell, ROOM } from './game/humanShell.js';
import { RobotHuman } from './game/robotHuman.js';
import { Presenter, moreStatsRows } from './game/presenter.js';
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
  msaaPlan,
  MSAA_MODES,
  earnedTier,
  recordQuality,
  VIEW_SCALE, LIGHT } from './app/perfGovernor.js';
import { LightPath } from './app/lightPath.js';
import { still, restHidden } from './app/stillObjects.js';
import { pickDetail } from './app/farDetail.js';
import { AI_TUNING } from './ai/aiPlayer.js';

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
  viewScale: numParam('viewscale', 0.5, 1),
  light: numParam('light', 0, 4),
});
// a hand-tuned run says nothing about what the device holds: don't store it
const PERF_PINNED = Object.values(PERF_OVERRIDES).some((v) => v !== null);
// (round 8) the eye buffer's MSAA: ?msaa=auto (default) | tile | blit | off (perfGovernor.js msaaPlan)
const MSAA_MODE = MSAA_MODES.includes(params.get('msaa')) ? params.get('msaa') : 'auto';
const DESKTOP_NEAR = 0.05;
const XR_NEAR = 0.03; // a racket or ball brought up to the face must not clip (the headset shell keeps a controller > 3 cm from the eyes); 24-bit depth still resolves ~2 mm at 30 m
const statusEl = document.getElementById('status');
// Phones (round 8): on a narrow touch screen the landing panel covers the
// view (86 % opaque, blurred), so the stadium's exhibition and the sound
// synthesis wait for "Watch the exhibition" (or the panel hidden): the court
// is drawn once behind the panel, nothing plays, nothing is synthesised.
// Never with ?nopanel (the tools) or ?fakexr. window.tennisWake() starts it.
const DORMANT_MEDIA = '(pointer: coarse) and (max-width: 600px)';
let dormant = !FAKE_XR && !params.has('nopanel') && typeof matchMedia === 'function' && matchMedia(DORMANT_MEDIA).matches;
let dormantDraws = 0; // frames drawn while dormant (one still of the court)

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
const xrGov = new PerfGovernor({ tiers: XR_TIERS, tier: firstPick.index, auto: settings.graphics === 'auto', scales: VIEW_SCALE, ...XR_GOVERNOR });
let qualityLevel = perfState.quality; // what Quality draws on this headset (QUALITY_LEVELS; read at a session's start)
const currentXrTier = () => effectiveTier(earnedTier(xrGov.tier, qualityLevel), PERF_OVERRIDES);
// the drawn share of the eye buffer (WebXR dynamic viewport scaling): asked for as three gets each frame's pose
const viewScale = new ViewScale();
setPoseHook((pose) => viewScale.request(pose));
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
// (perf pass 6) what this view does not need: the stands out of view (world/zones.js), the far player's finest triangles
scene.onBeforeRender = (r, s, cam) => {
  world.cull(cam);
  if (presenter) pickDetail(presenter.farBody.mesh, cam);
};
await bootStep('world', 55);
const audio = new GameAudio({ volume: settings.volume, voice: settings.voice, sfxVolume: settings.sfxVolume, crowdVolume: settings.crowdVolume, voiceVolume: settings.voiceVolume, effort: settings.effort });
// the sound banks still being synthesised (idle slices from the page's load): never in a headset
// rally, short slices between points (src/audio/audio.js idleBudget)
audio.idleBudget = () => (!renderer.xr.isPresenting ? (dormant ? 0 : 6) : game && (game.state === 'live' || game.state === 'toss') ? 0 : 2);
const input = new XRInput();
const padWatch = new ControllerWatch(); // a controller gone mid-session: pause and say so
const vignette = new Vignette(camera);
const _vigHead = new THREE.Vector3(); // (closing pass: the vignette's hold, vignetteCap)
vignette.setEnabled(settings.vignette);
const fade = new FadeScreen(camera);
fade.joinVignette(vignette);
// (round 8) the middle of your play space, between points (HumanShell ROOM); B / Y held mid-rally; your contact speeds
const roomMarker = new RoomMarker(rig);
const pauseHold = new PauseHold();
const contactSpeeds = new ContactSpeedLog();
let lastOwnHitMs = -1e9; // performance.now() of your last hit (B / Y is ignored just after it)
let boundedSpace = null; // the session's 'bounded-floor' space, when the runtime grants it (the room's middle)
let roomReadAt = 0; // performance.now() the room's middle was last read
let roomNoted = 0; // the room check whose caption was shown (xrShell.room.shown)
let floorOffNoted = false; // "Floor looks off" (a measured eye height) was offered this session
const ALIGN_OFFER_KEY = 'tennisvr.alignOffered'; // the Align step was offered once (round 8)

const menu = new VRMenu({ items: [] });
menu.renderer = renderer; // a hover change uploads only the rows whose look changed
scene.add(menu.object3D);

const presenter = new Presenter({ scene, world, audio, pulse: (hand, i, ms, pulses) => input.pulse(hand, i, ms, pulses), settings });
// (perf pass 7) one draw for every shadow on the court, one for every short light effect
presenter.ballView.joinShadows(presenter.shadows);
presenter.ballView.joinFx(presenter.impactFx);
presenter.hitFlash.joinFx(presenter.impactFx);
const lightPath = new LightPath({ presenter: () => presenter, world: () => world, tuning: AI_TUNING }); // (perf pass 3)
// a new personal best at a round's end (src/game/drill.js): kept only from a real headset session (not the robot, not ?fakexr)
presenter.onDrillBest = (best) => {
  if (keepsBests(mode, renderer.xr.isPresenting)) saveJSON(DRILL_BEST_KEY, best);
};
still(scene, presenter.scoreboard.mesh, presenter.speedBoard.mesh); // (perf pass 7)
restHidden(presenter.nearBody.group);
restHidden(menu.object3D);
presenter.renderer = renderer; // the line-call replay renders its view into its own small target
presenter.speedBoard.renderer = renderer; // (in bands too: src/ui/speedBoard.js)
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
settleShapes(presenter); // (every field in its final form before anything is compiled for it: core/shape.js)
settleShapes(xrShell);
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
    // (plain words for the player; the error itself is in the console and the report's Details)
    if (statusEl) statusEl.textContent = 'Something went wrong. If the game stops, reload the page.';
    errorCaptionDue = true; // (the headset's caption: shown by noteErrors, outside the frame that threw)
  },
});
let errorCaptionDue = false;
let errorRestarts = 0; // the game started again after errors this session (ERROR_RESTART.max at most)
let lastErrorCount = 0; // errors already noted (noteErrors)
let lastVrError = ''; // the last Enter VR the browser refused (vrFailed): for the report's Details
const sessionStats = new SessionStats(diag);
const REPORT_STORAGE = 'tennisvr.lastReport';
// The Session report now (the pause menu's page, the landing page's copy).
function sessionReport() {
  sessionStats.flush(errors, xrShell.floorAdjusted);
  const r = buildReport(diag.snapshot());
  r.gfx = graphicsLine(); // (the Details' last lines, as on the landing page)
  r.rows.push(layerLine());
  // (round 9 final) the match stats the end screen leaves out (at most 8 rows there): on the Details
  if (presenter && presenter.match && game && game.mode === 'match' && presenter.match.near.points + presenter.match.far.points > 0) r.rows.push(...moreStatsRows(presenter.match.rows()));
  return r;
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
    serveHelp: settings.serveHelp,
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
    // (round 8) you serve the first point of a match in a format you have not played yet (once: TennisGame serveFirstNext)
    firstServerOnce: kind === 'xr' && !extra && !formatSeen(formatsSeen(), settings.matchLength) ? NEAR : undefined,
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
  if (coach) game.useCoach(coach); // (its edge back to 0: a new match, maybe a tournament's; game.js)
  else if (kind === 'xr') game.coach.restore(loadJSON(COACH.storageKey));
  // the drill's personal bests (per pattern and speed; src/game/drill.js loadBests), kept across sessions
  Object.assign(game.drill.best, loadBests(loadJSON(DRILL_BEST_KEY)));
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
  return game;
}

// ---------------------------------------------------------------- menu --
const pause = new PauseMenu(menu, {
  settings,
  exitLabel: FAKE_XR ? 'Exit (fake)' : 'Exit VR',
  restartLabel: () => (game && game.mode !== 'match' ? 'Restart practice' : 'Restart match'),
  sessionLine: () => presenter.sessionLine(),
  // the score on the first page's status (round 8: the boards are too small to read from the baseline)
  scoreLine: () => (game && game.mode === 'match' && game.nearIsHuman && game.score && !game.score.isOver ? scoreStatus(game.score, game.voiceNames || game.names) : ''),
  // (round 9 final) the coach's edge on: said on the Paused page's status (coach.js, game.js coachEdgeOn)
  aimLine: () => (game && game.coachEdgeOn ? AIM_REDUCED : ''),
  // a point of an ordinary match played: its Mode, Match length and Opponent ask first
  matchInProgress: () => !!(game && game.mode === 'match' && game.score && !game.score.isOver && game.score.pointsPlayed > 0),
  challengeLine: () => {
    const n = game ? game.challengesLeft(NEAR) : null;
    const far = String((game && game.names && game.names.far) || 'Opponent');
    return n === null ? '' : `Challenges left\nYou ${n} · ${far.charAt(0) + far.slice(1).toLowerCase()} ${game.challengesLeft(FAR)}`;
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
    overMatch: () => tourMenu.overMatch(),
    confirm: (id) => tourMenu.confirm(id),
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
      input.pulse(settings.hand, HAPTIC.cheer[0], HAPTIC.cheer[1]);
      setTimeout(() => input.pulse(settings.hand, HAPTIC.cheer[0], HAPTIC.cheer[1]), 120);
      audio.crowd('applause', 0.35);
    },
    // the ready step (round 8): the hand its trigger chose (chosen now, whatever it was), and seated or not
    setHand(h) {
      settings.handChosen = true;
      if (h !== settings.hand) changeSetting('hand', h);
      else saveSettings(sessionMode.toStore());
    },
    setStance(st) {
      changeSetting('stance', st);
    },
    finish: (reason) => onWarmupEnd(reason),
    // (polish pass 2) the lesson's end card: a first session's player who looks comfortable may start
    // against the Club opponent instead (this session only: sessionMode); never in a tournament or off Easy
    firstMatchOffer(rec) {
      if (settings.mode !== 'match' || settings.difficulty !== 'rookie' || settings.assist !== 'easy' || flow.pending || flow.ownsGame()) return null;
      const ok = firstMatchComfortable(rec);
      diag.set('lesson.offer', ok ? 'club' : 'none');
      return ok ? { level: FIRST_MATCH.level, label: FIRST_MATCH.label } : null;
    },
  },
});
scene.add(warmup.object3D);
restHidden(warmup.object3D);
const _wf = { game: null, head: null, rigYaw: 0, spawning: false, trigger: false, triggerHand: null, aPressed: false, eye: 0, camera };
// "Easily motion-sick?", once ever, after the first point Auto-move carried you in or your first smooth turns (src/ui/motionAsk.js)
const motionAsk = new MotionAsk({
  callout: presenter.callout,
  answer: (blinks, snaps) => {
    if (blinks) changeSetting('autoMove', 'blinkOnly');
    if (!snaps) return;
    changeSetting('snapDeg', 45);
    changeSetting('turnMode', 'snap');
  },
  asked: () => {
    settings.motionAsked = true;
    saveSettings(sessionMode.toStore());
  },
});
const okButton = new OkButton(); // (round 8) the trigger as the OK of every waiting card; Easy's challenge held

// The ready step (round 8, src/ui/tutorial.js): asked at the start of a
// session while the racket hand was never chosen (settings.handChosen; the
// fake headset only with ?ready=1, never with ?ready=0).
function needsReady() {
  const p = params.get('ready');
  if (p === '0') return false;
  if (p === '1') return true;
  return !settings.handChosen && !FAKE_XR;
}
// Auto-move blinks rather than glides (the lesson's words)
const blinkStyle = () => settings.autoMove === 'autoBlink' || settings.autoMove === 'less' || settings.autoMove === 'blinkOnly' || settings.autoMove === 'onBlink';

// Start the lesson (the first session, or the menu's Warm-up lesson).
// opts: {ready (default: needsReady()), lesson: 'none' for the ready step alone}
function startWarmup(opts = {}) {
  closeMenu();
  // mid-tournament: the lesson is played on a normal game (your opponent, court and light), never
  // on the tournament's; the tournament waits at the same match (round 7 review)
  if (flow.ownsGame()) flow.leaveGame();
  else if (flow.hold || flow.await) {
    flow.endSession();
    presenter.callout.clear();
  }
  game?.setPracticeTargets(false); // (the serve step's Serve practice: no targets, no counter: one thing at a time)
  presenter.introEnabled = false;
  presenter.callout.clear();
  presenter.hintsEnabled = false; // the lesson teaches the serve
  const next = settings.mode === 'match' ? `your match against ${formatSetting('difficulty', settings.difficulty)}` : formatSetting('mode', settings.mode);
  const ready = opts.ready === undefined ? needsReady() : !!opts.ready;
  warmup.start({ hand: settings.hand, assist: settings.assist, turnMode: settings.turnMode, turnStick: settings.turnStick, next, ready, blink: blinkStyle(), autoMove: settings.autoMove !== 'off', firstSession: !!opts.first, ...(opts.lesson ? { lesson: opts.lesson } : {}) });
}

// (round 8 integration) "Let's practise a few more first": the ball machine's
// slow forehands for this session, then the round's card offers your match
// (the trigger) or another round (A / X); playMatchNow() goes to the match
// (and to a tournament picked on the landing page).
const PRACTISE_FIRST = Object.freeze({ drillPattern: 'forehand', drillSpeed: 'slow' });
let practiseFirst = false;
function playMatchNow() {
  practiseFirst = false;
  presenter.practiseFirst = false;
  presenter.callout.clear();
  if (sessionMode.end()) panel?.refresh();
  game.configure({ drillPattern: settings.drillPattern, drillSpeed: settings.drillSpeed });
  if (flow.pending) {
    flow.serveFirst = true;
    flow.startPending();
    return;
  }
  // (you serve first: onWarmupEnd's serveFirstNext waits for the first match)
  if (settings.mode === 'drill') sessionMode.useForSession('match'); // (your mode was the ball machine: a match this once)
  game.configure({ mode: settings.mode });
}

// Lessons finished or skipped this page load (round 8): storage that throws
// (a private window) still gets the first session's lesson, once.
const lessonsThisLoad = new Set();

// The lesson ended: 'done' (all the way), 'skipped' (End warm-up) or
// 'exit' (the session ended). The game goes back to your mode.
function onWarmupEnd(reason) {
  // (polish pass 2) the Align card: the game goes on where it stood; the trigger opens the menu on the existing Align page
  if (warmup.alignOffer) {
    diag.set('racket.alignOffer', warmup.choice === 'align' ? 'taken' : 'not now');
    if (reason === 'done' && warmup.choice === 'align') {
      openMenu();
      pause.go('align');
    }
    return;
  }
  presenter.introEnabled = true;
  presenter.hintsEnabled = true;
  presenter.handsHidden = false;
  game?.setPracticeTargets(true);
  const readyOnly = warmup.readyOnly;
  if ((reason === 'done' || reason === 'skipped') && !readyOnly) {
    lessonsThisLoad.add(warmup.lesson);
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
  // machine, for this session (the saved mode stays yours: sessionMode).
  // Round 8: a lesson in which a step ended without a real success leads
  // there by itself (the trigger), with slow forehands.
  const drill = reason === 'done' && warmup.choice === 'drill';
  // (polish pass 2) the end card's offer taken: the stronger opponent for this session only (the menu shows it;
  // what is stored stays yours: sessionMode.toStore; choosing an opponent yourself makes it yours)
  if (reason === 'done' && warmup.choice === 'up' && warmup.offer && sessionMode.useForSession(settings.mode, { difficulty: warmup.offer.level })) {
    game.configure({ difficulty: warmup.offer.level });
    syncOpponent();
    diag.set('lesson.offer', 'taken');
    panel?.refresh();
  }
  // (round 8 integration) practise first: slow forehands for this session (the Match page shows them), and the
  // round's card then offers the match (trigger) or another round (A / X); a landing-page pick waits for that
  const practise = drill && warmup.practise;
  if (drill && sessionMode.useForSession('drill', practise ? PRACTISE_FIRST : null)) panel?.refresh();
  if (practise) game.configure({ ...PRACTISE_FIRST });
  practiseFirst = practise;
  presenter.practiseFirst = practise;
  // (round 8) the first match after the lesson, or in a format new to you: you serve first
  if (!readyOnly || (game.mode === 'match' && !formatSeen(formatsSeen(), game.format))) game.serveFirstNext(NEAR);
  if (game.mode !== settings.mode) game.configure({ mode: settings.mode });
  else game.restart();
  if (readyOnly) queueMicrotask(() => flow.sessionStart()); // (the ready step alone: then what a session starts with)
  else if (flow.pending && !practise) {
    flow.serveFirst = true; // (that match is the first after the lesson too)
    queueMicrotask(() => flow.startPending()); // (an event picked on the landing page: after the lesson)
  }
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
  // (round 8: storage that throws still gets the lesson once a page load: lessonsThisLoad)
  return lessonDue(() => localStorage.getItem(WARMUP_STORAGE), lessonFor(settings.assist), lessonsThisLoad);
}

function openMenu() {
  if (menu.isOpen) return;
  if (warmup.active && warmup.alignOffer) warmup.stop('menu'); // not now
  presenter.keepCardForLater(); // the match summary comes back when the menu closes
  presenter.callout.clear(); // the toast would draw over the panel
  if (fade.blinking) fade.set(0); // (round 8 integration) the fade's overlay is drawn over the menu: a blink never darkens it
  vignette.reset(); // (round 9) clear at once: no frame of the comfort ring over the menu (it is drawn under the menu too: comfort.js)
  pause.open(xrShell.input.head);
}
function closeMenu() {
  pause.close();
}

// ---------------------------------------------------------- tournament --
// "TennisVR Open" (round 7, src/game/tournament.js, docs/dev/reports/
// tournament.md). The flow (which game is a tournament match, what A / X
// does on its panels, when a result counts, the menu's rows) is
// src/app/tourFlow.js; main.js gives it its side effects. A tournament match
// is its own TennisGame (the event's level, the entrant's name, hand, style
// and kit, the round's format, court and light, the round on the board; the
// coach carries over), started from the menu's Tournament page, the A / X
// of a card, the landing page's pick, or the draw a new session offers.
// The record is written only from a real headset session (storeTournament:
// never the desktop robot, ?fakexr or a test). Practice or the warm-up
// lesson mid-tournament is a normal game: the tournament waits at the same
// match (which starts again at 0-0).
const tour = new Tournament(loadJSON(TOURNAMENT_KEY));
const tourSeed = () => (FAKE_XR || params.has('seed') ? SEED : (Math.random() * 2 ** 31) | 0) >>> 0;
const savedTime = () => ('time' in settings ? settings.time : null);

function storeTour() {
  let storage = null;
  try {
    storage = typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    /* storage blocked */
  }
  storeTournament(storage, tour, mode, renderer.xr.isPresenting);
  updateTourLanding();
}

// The venue for a match: its court and light, without touching your saved
// ones (src/app/venue.js: the newest call wins, a session's end cancels a
// change still waiting for its fade).
// The far player's new body (a tournament entrant's hand and kit) is built and
// compiled behind the same fade, then the old one is freed (no program relinked).
// (venue pass 5) Who that player is (src/character/cast.js): a tournament
// gives its entrant's, any other game the one its opponent's name has.
const opponentLook = (o) => (o.kit ? o : { ...o, kit: castKit(game && game.voiceNames ? game.voiceNames.far : null) });
// ... and the body for an ordinary game's opponent: behind the fade in a
// session (another level chosen), or at once (a session's or a page's start).
function syncOpponent(atOnce = false) {
  if (flow.ownsGame()) return;
  const o = { handed: 'right', kit: null };
  if (atOnce) setFarNow(o);
  else setVenue(world.surface, world.time, o);
}
const setVenue = venueSetter({
  world: () => world,
  fade,
  presenting: () => renderer.xr.isPresenting || FAKE_XR,
  after: () => applyTimeExtras(),
  farChanges: (o) => presenter.farPlayerChanges(opponentLook(o)),
  setFar: (o) => setFarNow(o),
});
function setFarNow(o) {
  const t0 = performance.now();
  const op = fade.opacity;
  const l0 = PROF ? PROF.links : 0;
  const built = presenter.setFarPlayer(opponentLook(o));
  if (built) warmGPU();
  presenter.releaseOldFar();
  // (?debug: what it cost and whether the screen was dark: tools/shoot.mjs 'tournament')
  if (DEBUG) window.__tvr.farLog.push({ built, ms: Math.round((performance.now() - t0) * 10) / 10, opacity: op, links: PROF ? PROF.links - l0 : 0 });
}

// The formats you have played (the first match in one explains it; tournamentCards.js FORMAT_EXPLAIN)
function formatsSeen() {
  try {
    return localStorage.getItem(FORMATS_SEEN_KEY) || '';
  } catch {
    return 'tiebreak,quick,one,three'; // (storage blocked: never ask again and again)
  }
}

const flow = new TourFlow(tour, {
  game: () => game,
  xr: () => mode === 'xr',
  startGame: (extra, coach) => {
    startGame('xr', extra, coach);
    return game;
  },
  setVenue: (surface, time, far) => setVenue(surface, time, far),
  showCard: (card) => presenter._showCard(card),
  clearCards: () => presenter.callout.clear(),
  dismissCard: (card) => {
    if (presenter._pendingCard === card) presenter._pendingCard = null;
    const cur = presenter.callout.current;
    if (cur && cur.card === card) presenter.callout.dismiss();
    else presenter.callout.queue = presenter.callout.queue.filter((q) => q.card !== card);
  },
  cardUp: () => presenter.callout.active || !!presenter._pendingCard,
  showIntro: (g) => presenter.showIntro(g),
  closeMenu: () => closeMenu(),
  menuOpen: () => menu.isOpen,
  pauseGo: (page) => pause.go(page),
  pauseRefresh: () => pause.refresh(),
  warmupActive: () => warmup.active,
  stopWarmup: (reason) => warmup.stop(reason),
  store: () => storeTour(),
  seed: tourSeed,
  savedTime,
  savedSurface: () => settings.surface,
  worldTime: () => world.time,
  minutes: () => (presenter.time - presenter._matchStartedAt) / 60,
  formatsSeen,
  markFormat: (f) => {
    try {
      localStorage.setItem(FORMATS_SEEN_KEY, markFormatSeen(formatsSeen(), f));
    } catch {
      /* storage blocked */
    }
  },
  ordinaryIntro: (g) => {
    // (round 8: "Match" and the opponent's level, never "exhibition": the exhibition is the CPU's match behind the landing page)
    return { title: `Match · ${formatSetting('difficulty', g.difficulty).split(' · ')[0]}`, opponent: formatSetting('difficulty', g.difficulty), surface: formatSetting('surface', g.surfaceId), style: formatSetting('assist', g.assist) };
  },
});
const tourGame = () => flow.inMatch();
const tourMenu = tournamentMenu(tour, {
  inMatch: () => flow.inMatch(),
  live: () => flow.live(),
  light: () => (world && world.time) || flow.light(), // (the light in use: this match's)
  overMatch: () => flow.overMatch(),
  fallback: () => ({ matchLength: game ? game.format : settings.matchLength, surface: game ? game.surfaceId : settings.surface, time: savedTime() }),
});

// The landing page's tournament line and picks (index.html #tournament).
let tourAsk = null; // the event waiting for its confirm (it would replace the tournament you are in)
function updateTourLanding() {
  const box = typeof document !== 'undefined' ? document.getElementById('tournament') : null;
  if (!box) return;
  const line = box.querySelector('[data-tour=line]');
  const cont = box.querySelector('[data-tour=continue]');
  if (line) line.textContent = trophyLine(tour) || 'No trophies yet: four events, three matches each.';
  if (cont) {
    const c = continueLine(tour);
    cont.textContent = c ? `${tour.event.name} · ${c} (it carries on when you enter VR)` : '';
    cont.hidden = !c;
  }
  for (const b of box.querySelectorAll('[data-event]')) {
    const id = b.dataset.event;
    const t = tour.record.trophies[id];
    const star = b.querySelector('[data-stars]');
    if (star) star.textContent = t && t.count > 0 ? '★'.repeat(Math.min(5, t.count)) : '';
    b.setAttribute('aria-pressed', String(flow.pending === id));
  }
  const ask = box.querySelector('[data-tour=confirm]');
  if (ask) {
    ask.hidden = !tourAsk;
    const q = ask.querySelector('[data-tour=question]');
    if (q && tourAsk) q.textContent = tourAsk.confirm;
    const yes = ask.querySelector('[data-tour=yes]');
    const no = ask.querySelector('[data-tour=no]');
    if (yes && tourAsk) yes.textContent = `Start the ${eventById(tourAsk.id).name}`;
    if (no && tour.current) no.textContent = `Keep the ${tour.event.name}`;
  }
  const pick = box.querySelector('[data-tour=pick]');
  if (pick) pick.textContent = flow.pending ? `${eventById(flow.pending).name} ${flow.replace ? 'starts (instead)' : 'starts'} when you press Enter VR.` : 'Pick one to start it when you enter VR, or in the headset: B / Y › Match › Tournament.';
}
try {
  for (const b of document.querySelectorAll('#tournament [data-event]')) {
    b.addEventListener('click', () => {
      const r = flow.pick(b.dataset.event);
      tourAsk = r.confirm ? r : null; // (an unfinished tournament: never replaced without its confirm)
      updateTourLanding();
    });
  }
  const ask = document.querySelector('#tournament [data-tour=confirm]');
  ask?.querySelector('[data-tour=yes]')?.addEventListener('click', () => {
    if (tourAsk) flow.confirmPick(tourAsk.id);
    tourAsk = null;
    updateTourLanding();
  });
  ask?.querySelector('[data-tour=no]')?.addEventListener('click', () => {
    tourAsk = null;
    updateTourLanding();
  });
  updateTourLanding();
} catch {
  /* no landing page (tests) */
}

presenter.onMatchDecided = (g, e, stats) => flow.onMatchDecided(g, e, stats);
presenter.onMatchCard = (g, e, stats) => flow.matchCard(g, e, stats);
presenter.introCard = (g, first) => flow.introCard(g, first);

// A click on a menu item (dir: -1 / +1 for choices and steppers).
function onMenuAction(id, dir = 1) {
  const r = pause.handle(id, dir);
  if (r.type === 'setting') {
    changeSetting(r.key, r.value);
    // (a confirmed Opponent change mid-match: "Again to restart" said the match starts again)
    if (r.restart && game && game.mode === 'match' && !flow.ownsGame()) game.restart();
    pause.refresh();
  } else if (r.type === 'settings') {
    for (const [k, v] of Object.entries(r.values)) changeSetting(k, v);
    pause.refresh();
  } else if (r.type === 'turn') {
    changeSetting('turnMode', r.turnMode);
    if (r.snapDeg) changeSetting('snapDeg', r.snapDeg);
    pause.refresh();
  } else if (r.type === 'confirm') {
    input.pulse(settings.hand, HAPTIC.menuArmed[0], HAPTIC.menuArmed[1]); // armed: press again to confirm
  } else if (r.type === 'tour') {
    flow.onAction(r.id, r.dir, cycleSetting);
  } else if (r.type === 'tourSetting') {
    flow.setting(r.key, r.value);
  } else if (r.type === 'action') {
    if (r.id === 'resume') closeMenu();
    else if (r.id === 'restart') {
      // (a tournament game: the match the tournament is at, never a won one again: tourFlow.js)
      if (!flow.restartMatch()) game.restart();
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
      if (!flow.restartMatch()) game.restart();
    } else if (r.id === 'nextOpponent') {
      changeSetting('difficulty', r.value);
      closeMenu();
      if (flow.ownsGame()) flow.leaveGame();
      else game.restart();
    } else if (r.id === 'newPlayer') {
      newPlayer();
    } else if (r.id === 'resetCoach') {
      // the coach forgets what it learned, for every Play style (Help › Reset coach); the feed's pace now too
      game.resetCoach();
      storeCoach();
      pause.setNote(COACH_RESET_NOTE, 'info');
    } else if (r.id === 'resetRacket') {
      for (const k of ['gripRollDeg', 'gripPitchDeg', 'gripOffsetMm', 'swingScale']) changeSetting(k, DEFAULT_SETTINGS[k]);
      pause.setNote('Racket alignment back to the defaults', 'info');
    }
  }
}

// "New player: reset everything" (Help in the headset, a button on the
// landing page): every setting back to its default (the racket setup with
// them), the coach's memory, the lesson's and the formats' "seen" markers
// and the ball machine's bests forgotten; the trophies and the tournament
// stay. In the headset the lesson starts again, as on a first session; on
// the landing page it starts at the next Enter VR.
// (round 8 integration) what "New player" resets, in storage and in memory: every setting (the racket
// hand as not chosen, so the ready step asks again), the coach, the lesson (this page load's too), the
// formats seen, the ball machine's bests, the Align offer, the one-time notices, a landing-page pick and the
// tournament in progress. Kept: the trophies, and the graphics level this device holds (the device's, not
// the player's).
const FRESH_KEYS = () => [COACH.storageKey, WARMUP_STORAGE, FORMATS_SEEN_KEY, DRILL_BEST_KEY, OLD_DRILL_BEST_KEY, ALIGN_OFFER_KEY];
function newPlayer() {
  sessionMode.end(); // (a session-only mode or pattern is not "yours" to keep either)
  practiseFirst = false;
  presenter.practiseFirst = false;
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (settings[k] !== DEFAULT_SETTINGS[k]) changeSetting(k, DEFAULT_SETTINGS[k]);
  settings.handChosen = false; // (applying the default hand marks it chosen: not for a new player)
  saveSettings(sessionMode.toStore());
  try {
    for (const k of FRESH_KEYS()) localStorage.removeItem(k);
  } catch {
    /* storage blocked */
  }
  alignOffered = false;
  rollCheck.reset();
  holdNoticeShown = false;
  floorOffNoted = false;
  if (game) {
    game.resetCoach();
    for (const k of Object.keys(game.drill.best)) game.drill.best[k] = 0;
  }
  // the tournament in progress and a landing-page pick (the trophies stay)
  flow.pending = null;
  flow.replace = false;
  if (flow.ownsGame()) flow.leaveGame();
  if (tour.leave()) storeTour();
  panel?.refresh();
  if (typeof window.tennisRoles === 'function') window.tennisRoles();
  if (renderer.xr.isPresenting || FAKE_XR) {
    pause.setNote(NEW_PLAYER_NOTE, 'info');
    startWarmup({ ready: true, first: true }); // (the first session's lesson, from its start: the ready step first)
  }
  // (after anything above that could mark the lesson seen: a mode change stops a lesson running, which re-adds it)
  lessonsThisLoad.clear();
  blinkNoticeDue = false;
}

// From the menu: apply, save, re-sync the landing-page panel.
function changeSetting(key, value) {
  if (value === undefined || value === settings[key]) return;
  if (key === 'mode') sessionMode.chosen(); // (your own choice: the one to keep)
  if (key === 'drillPattern' || key === 'drillSpeed' || key === 'difficulty') sessionMode.chosen(key); // (polish pass 2: the lesson's offered opponent too)
  if (key === 'mode' && practiseFirst) {
    practiseFirst = false;
    presenter.practiseFirst = false;
  }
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
  input.pulse(settings.hand, HAPTIC.done[0], HAPTIC.done[1]);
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
  markAlignOffered(); // (round 8: the player found Align: the hint is never needed)
  rollCheck.reset();
  if (!r.ok) {
    pause.setNote(r.reason, 'danger');
    return;
  }
  changeSetting('gripRollDeg', r.rollDeg);
  changeSetting('gripPitchDeg', r.pitchDeg);
  pause.refresh();
  pause.setNote(`Aligned: roll ${formatSetting('gripRollDeg', r.rollDeg)}, tilt ${formatSetting('gripPitchDeg', r.pitchDeg)}${r.clamped ? ' (at the limit of the range)' : ''}`, 'good');
  input.pulse(settings.hand, HAPTIC.done[0], HAPTIC.done[1]);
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
  // practice mid-tournament: a normal game in that mode; the tournament waits at the same match.
  // After the trophy (no tournament on) the match's settings are yours again: a normal match with them.
  if (flow.ownsGame() && (key === 'mode' || (!flow.inMatch() && (key === 'matchLength' || key === 'difficulty' || key === 'surface')))) {
    flow.leaveGame();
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
    settings.handChosen = true; // (round 8: chosen, here or in the ready step; changeSetting saves it)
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
  else if (key === 'turnMode' || key === 'turnStick' || key === 'snapDeg' || key === 'moveSpeed' || key === 'moveDir' || key === 'recover' || key === 'stance' || key === 'sidestep' || key === 'autoMove' || key === 'backhand' || key === 'eyeHeight') {
    xrShell.applySettings({ [key]: value });
    robotShell.applySettings({ [key]: value });
  } else if (mode !== 'exhibition') {
    // (round 8 integration) a Match length, or a match, in a format new to you: you serve its first
    // point, as after the lesson and in a new tournament format (its card then explains it and never holds)
    if (mode === 'xr' && (key === 'matchLength' || (key === 'mode' && value === 'match')) && !formatSeen(formatsSeen(), settings.matchLength)) game.serveFirstNext(NEAR);
    // mode, sets, difficulty, tossAssist, swingScale and the grip trims
    game.configure({ [key]: value });
    if (key === 'difficulty') syncOpponent();
  }
}

// The landing page's "New player: reset everything" (two clicks: the first arms it)
try {
  const np = document.getElementById('new-player');
  let armedAt = 0;
  np?.addEventListener('click', () => {
    const now = performance.now();
    if (np.dataset.armed === 'true' && now - armedAt < 5000) {
      np.dataset.armed = 'false';
      newPlayer();
      np.textContent = 'Done: the lesson starts when you enter VR';
      return;
    }
    armedAt = now;
    np.dataset.armed = 'true';
    np.textContent = 'Click again to reset (your trophies stay)';
    setTimeout(() => {
      if (np.dataset.armed === 'true' && performance.now() - armedAt >= 4900) {
        np.dataset.armed = 'false';
        np.textContent = 'New player: reset everything';
      }
    }, 5000);
  });
} catch {
  /* no landing page (tests) */
}

let panel = null;
try {
  panel = bindSettingsPanel(document.getElementById('panel'), settings, (key, value) => {
    if (key === 'mode') sessionMode.chosen();
    applySetting(key, value);
    if (key === 'hand') saveSettings(sessionMode.toStore()); // (handChosen with it: the panel saved before)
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
let pendingRate = null; // (round 8) a step's refresh rate, applied between points too (xrPerfFrame)
let msaa = null; // (round 8) this session's MSAA plan (perfGovernor.js msaaPlan; set as three makes the layer)
let xrLayer = null; // what three built for this session (readXrLayer), read at its first frame
let perfFrames = 0;
let viewWaitFrom = -1; // the timestamp a smaller viewport was first wanted in a rally (VIEW_SCALE.maxWait)
let lightWaitFrom = -1; // ... and the light path
let trialVerdict = ''; // (perf pass 7) what the governor said of its trial step, so far
let lastCpuMs = 0; // the last XR frame's own JS time (ms): what made the interval that follows it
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
  qualityLevel = perfState.quality;
  xrGov.setTier(pick.index);
  xrGov.startSession();
  xrGov.setCanScale(PERF_OVERRIDES.viewScale === null); // (until a request turns out to do nothing)
  viewScale.reset();
  if (PERF_OVERRIDES.viewScale !== null) viewScale.set(PERF_OVERRIDES.viewScale);
  viewWaitFrom = -1;
  lightWaitFrom = -1;
  trialVerdict = '';
  xrGov.canLight = PERF_OVERRIDES.light === null;
  lastCpuMs = 0;
  perfFrames = 0;
  pendingFoveation = null;
  pendingRate = null;
  msaa = null;
  xrLayer = null;
  const t = currentXrTier();
  if (!renderer.xr.isPresenting) renderer.xr.setFramebufferScaleFactor(t.fbScale);
  setFoveation(t.foveation);
  lightPath.setTier(t.id); // (round 9: the tier's extras; between points)
  if (t.venue !== venueQuality && !renderer.xr.isPresenting) rebuildWorld(t.venue);
  xrGov.canDrawLess = venueQuality === 'high';
  lightPath.set(PERF_OVERRIDES.light ?? 0);
  if (xrStart && xrStart.reason !== 'stored') console.info(`perf: starting at ${t.id} (${xrStart.reason === 'step-up' ? 'the last session held a lower tier with room to spare' : xrStart.reason === 'no-90hz' ? 'this headset offers no 90 Hz' : 'first launch'})`);
}
// (round 8) The MSAA path (perfGovernor.js msaaPlan, from three r187's
// source): three asks this instance's getBinding() for the binding it makes
// the projection layer with, and calls this renderer's
// setRenderTargetTextures() with the eye buffer every frame. The first lets
// the plan see the layer (and make it again without depth); the second, at
// the target's first frame (before three sets it up), stops it resolving
// depth or takes its samples away.
{
  const xr = renderer.xr;
  const getBinding = xr.getBinding;
  xr.getBinding = function () {
    const b = getBinding.call(this);
    if (b && !b.__tvrMsaa && typeof b.createProjectionLayer === 'function') {
      b.__tvrMsaa = true;
      const create = b.createProjectionLayer;
      b.createProjectionLayer = function (init) {
        let layer = create.call(this, init);
        try {
          const gl = renderer.getContext();
          const attr = gl.getContextAttributes ? gl.getContextAttributes() : null;
          const info = { projection: true, samples: attr && attr.antialias ? currentXrTier().msaa || 4 : 0, ignoreDepthValues: layer.ignoreDepthValues, rtt: renderer.extensions.has('WEBGL_multisampled_render_to_texture') };
          msaa = msaaPlan(info, MSAA_MODE);
          msaa.layerIgnoresDepth = layer.ignoreDepthValues;
          if (msaa.stripDepth && init && init.depthFormat) {
            try {
              if (typeof layer.destroy === 'function') layer.destroy();
            } catch {
              /* the first layer is dropped either way */
            }
            layer = create.call(this, { ...init, depthFormat: 0 });
            msaa.layerIgnoresDepth = layer.ignoreDepthValues;
          }
          diag.set('gfx.msaa', msaa.label);
          diag.set('gfx.msaaPath', `${msaa.path} > ${msaa.plan}${MSAA_MODE !== 'auto' ? ` (?msaa=${MSAA_MODE})` : ''}`);
        } catch (err) {
          reportError(err);
        }
        return layer;
      };
    }
    return b;
  };
  const setTextures = renderer.setRenderTargetTextures;
  renderer.setRenderTargetTextures = function (rt, color, depth) {
    if (msaa && rt && rt.isXRRenderTarget && rt.__tvrMsaa !== msaa) {
      rt.__tvrMsaa = msaa;
      if (msaa.noDepthResolve) {
        rt.resolveDepthBuffer = false;
        rt.resolveStencilBuffer = false;
        rt.storeMultisampledDepthBuffer = false;
        rt.storeMultisampledStencilBuffer = false;
      }
      if (msaa.samples !== rt.samples && !renderer.properties.get(rt).__webglFramebuffer) rt.samples = msaa.samples;
    }
    return setTextures.call(this, rt, color, depth);
  };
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
    const r = xrSetSession.call(this, session);
    // (round 8) a session the renderer could not take (its layer, its reference space): say so
    // on the landing page and end it, so Enter VR works again (three's VRButton has no catch)
    if (session && r && typeof r.catch === 'function') {
      return r.catch((err) => {
        reportError(err);
        vrFailed(err);
        try {
          session.end().catch(() => {});
        } catch {
          /* already over */
        }
      });
    }
    return r;
  };
}

// The stored tier after (part of) this session: idempotent from the session
// start, so a session the browser kills without 'sessionend' still counts.
function storePerf() {
  if (PERF_PINNED) return;
  if (!xrStart || !xrGov.auto) {
    // (Graphics: Quality chosen by hand: it still shows what the headset can draw at Quality)
    if (xrGov.tier.id !== 'quality' || settings.graphics !== 'quality') return;
    perfState = { ...perfState, quality: recordQuality(xrBase.quality | 0, xrGov.report()) };
    savePerfState(perfStorage, perfState);
    return;
  }
  const notified = perfState.notified;
  perfState = recordSession(xrBase, xrStart, { ...xrGov.report(), cpuP95: sessionStats.cpuQuantile(0.95) || 0 });
  perfState.notified = perfState.notified || notified;
  savePerfState(perfStorage, perfState);
}

// (polish pass 2) The drawn share of the eye buffer follows the governor: a step down at the
// point's end, or after VIEW_SCALE.maxWait s of a rally that goes on (softer, no hitch); a step
// up only between points.
function applyViewScale(time, between) {
  const want = PERF_OVERRIDES.viewScale ?? xrGov.scale;
  if (!viewScale.check(renderer.xr.getCamera().cameras)) {
    xrGov.setCanScale(false); // (this browser does not do it: the governor steps tiers instead)
    diag.set('gfx.viewScale', 'not available');
    console.info('perf: no viewport scaling in this browser');
    return;
  }
  if (want === viewScale.target || (viewScale.available === false && PERF_OVERRIDES.viewScale === null)) {
    viewWaitFrom = -1;
    return;
  }
  if (!between) {
    if (want > viewScale.target) return;
    if (viewWaitFrom < 0) viewWaitFrom = time;
    if (time - viewWaitFrom < VIEW_SCALE.maxWait * 1000) return;
  }
  viewWaitFrom = -1;
  viewScale.set(want);
  xrGov.hold(0.5); // (the frames before it takes say nothing about it)
  sessionStats.change(`view ${Math.round(want * 100)} %`);
  console.info(`perf: view ${Math.round(want * 100)} % (late frames ${Math.round(xrGov.lastWindow * 100)} %)`);
}

// (perf pass 3) The light path follows the governor the same way: less between points or after maxWait s
// of a rally, everything back only between points.
function applyLight(time, between) {
  const want = PERF_OVERRIDES.light ?? xrGov.light;
  if (want === lightPath.level) {
    lightWaitFrom = -1;
    return;
  }
  if (!between) {
    if (want < lightPath.level) return;
    if (lightWaitFrom < 0) lightWaitFrom = time;
    if (time - lightWaitFrom < VIEW_SCALE.maxWait * 1000) return;
  }
  lightWaitFrom = -1;
  lightPath.set(want);
  xrGov.hold(0.5);
  sessionStats.change(want ? 'light path' : 'full scene');
  console.info(`perf: light path ${want} (late frames ${Math.round(xrGov.lastWindow * 100)} %)`);
}

// One XR frame for the governor: time is the XRFrame callback's timestamp.
function xrPerfFrame(time) {
  if (!fade.isClear) xrGov.hold(1); // spawns, teleports and surface changes happen behind the fade
  const fr = xrSession ? xrSession.frameRate : 0;
  // (a step's rate still waiting for the point's end: its frames say nothing about the new rate)
  if (xrGov.feed(time, fr > 0 ? fr : 0, menu.isOpen || vis.hidden || pendingRate !== null || viewWaitFrom >= 0 || lightWaitFrom >= 0, lastCpuMs)) onXrStep();
  // a step's stronger foveation (the edges of the view get coarser: visible) and (round 8) its
  // lower refresh rate (the compositor's switch is a visible hitch) wait for the point's end
  const between = menu.isOpen || !game || (game.state !== 'live' && game.state !== 'toss');
  if (pendingFoveation !== null && between) {
    setFoveation(pendingFoveation);
    pendingFoveation = null;
  }
  if (pendingRate !== null && between) {
    requestRate(pendingRate);
    pendingRate = null;
    xrGov.hold(1); // (the new rate settles)
  }
  applyViewScale(time, between);
  applyLight(time, between);
  if (xrGov.notPixels) sessionStats.notPixels = true;
  sessionStats.minScale = xrGov.minScale; // (perf pass 8: the report's code)
  sessionStats.light = xrGov.lightMost;
  sessionStats.fewDraws = xrGov.verdict === 'kept' && xrGov.lightMost === LIGHT.few;
  if (xrGov.verdict !== trialVerdict) {
    trialVerdict = xrGov.verdict; // (perf pass 7)
    if (trialVerdict) console.info(`perf: the trial step was ${trialVerdict === 'kept' ? 'kept' : 'taken back'}`);
    if (trialVerdict === 'kept') {
      noticeStep();
      storePerf();
    }
  }
  if (!xrLayer && renderer.xr.isPresenting) xrLayer = readXrLayer();
  if (++perfFrames % 2700 === 0) storePerf(); // about every 30 s
  // (round 8 integration: a notice, never over the ready step or the lesson; "once per device" is kept once it has been read)
  if (perfNotice && !menu.isOpen && !warmup.active && game && game.state !== 'live' && game.state !== 'toss' && !presenter.callout.active) {
    perfNotice = false;
    presenter.callout.show('Graphics adjusted', {
      big: true,
      sub: 'Lowered a step for a smooth frame rate: B / Y › Settings › Graphics.',
      color: '#dfe7f0',
      seconds: 4,
      onDone: () => {
        perfState.notified = true; // once per device
        xrBase.notified = true;
        savePerfState(perfStorage, perfState);
      },
    });
  }
}

function noticeStep() {
  if (!perfState.notified && !PERF_PINNED) perfNotice = true; // shown between points, the first time only
}

// A step (round 6): the refresh rate at once (the remedy: 72 Hz gives each
// frame 13.9 ms instead of 11.1; the compositor switches it), the foveation
// between points (xrPerfFrame). (perf pass 7) What the tier's venue and eye buffer would save comes at once too, as
// the light path's last level and a viewport scale (applyLight, applyViewScale); its MSAA at the next session.
function onXrStep() {
  const t = currentXrTier();
  if (PERF_OVERRIDES.hz === null && t.hz < (requestedHz || 1000)) {
    pendingRate = t.hz; // (round 8: between points, xrPerfFrame)
    diag.count('perf.rateDeferred');
  }
  if (PERF_OVERRIDES.foveation === null && t.foveation > appliedFoveation) pendingFoveation = t.foveation;
  lightPath.setTier(t.id); // (round 9: the racket's shadow and the confetti; applied between points)
  sessionStats.tier += `>${t.label.charAt(0)}`;
  sessionStats.change(t.label);
  console.info(`perf: ${t.id} (late frames ${Math.round(xrGov.lastStep.value * 100)} %)`);
  // (perf pass 7: a step on trial, or one taken back, says nothing: xrPerfFrame does once it is kept)
  if (!xrGov.onTrial && xrGov.verdict !== 'back') noticeStep();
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
    pendingRate = null;
    if (PERF_OVERRIDES.foveation === null) setFoveation(t.foveation);
    lightPath.setTier(t.id); // (round 9)
    xrGov.setCanScale(PERF_OVERRIDES.viewScale === null && viewScale.available !== false);
    if (!sessionStats.tier.endsWith(t.label.charAt(0))) {
      sessionStats.tier += `>${t.label.charAt(0)}`;
      sessionStats.change(t.label);
    }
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
  // (round 9 final) the officials' fallback carries over to the new venue; else its program is checked again
  if (diag.value('gl.officialsFallback')) world.setOfficialsStatic();
  else venueChecked = false;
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

// (round 9 final) The venue's vertex shader carries the officials' four rig arrays (68 uniform vectors,
// 95 in all: test/round9Fixes.test.js G keeps it <= 200 of the 256 GL ES 3.0 guarantees). Once its
// program exists (after the warm-up's compile), ask once whether it linked; if not, the officials go
// back to statues (a program without the arrays: world.setOfficialsStatic) and the report says so
// (gl.officialsFallback): the venue never vanishes. (?officialsFallback forces it, tools/dist-check.mjs.)
let venueChecked = false;
function checkVenueShader() {
  if (venueChecked || !world || !world.venueMaterial) return;
  let ok = venueLinked(renderer, world.venueMaterial);
  if (ok === null) return; // not compiled yet
  venueChecked = true;
  if (params.has('officialsFallback')) ok = false;
  if (ok) return;
  world.setOfficialsStatic();
  diag.set('gl.officialsFallback', 1);
  console.warn('[TennisVR] the venue shader did not link: the officials stay still (gl.officialsFallback)');
}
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

// (polish pass 2) The JIT warm-up (src/app/jitWarm.js): once the browser says it has a headset
// (setXrState), a scripted rally on throwaway objects runs in slices of JIT_WARM.slice ms after the
// landing page's own frames, so the code of the first serve is compiled before Enter VR. Never in a
// session (sessionstart stops it), never while the page is hidden or still loading. ?nowarm: off.
let jitWarm = null;
let jitWarmDue = !params.has('nowarm') && !FAKE_XR;
function pumpJitWarm() {
  if (!jitWarm) {
    if (!jitWarmDue || document.body.dataset.xr !== 'ok' || warmQueue || shadersPending || !window.__tvrReady) return;
    jitWarmDue = false;
    jitWarm = new JitWarm({ settings, from: presenter.nearBody, draw: drawnParts(presenter) });
    return; // (its first piece of work next frame)
  }
  if (document.hidden) return;
  deskGov.hold(1); // (these frames are not the page's frame rate)
  try {
    if (!jitWarm.run(JIT_WARM.slice)) return;
  } catch (err) {
    console.warn('[TennisVR] the JIT warm-up stopped:', err); // (it only ever saves time)
  }
  stopJitWarm();
}
function stopJitWarm() {
  jitWarmDue = false;
  if (!jitWarm) return;
  jitWarm.stop();
  console.info(`perf: JIT warm-up ${jitWarm.frames} of ${jitWarm.total} frames, ${Math.round(jitWarm.spent)} ms`);
  jitWarm = null;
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
// (round 8 integration) the press that closed the menu ("Resume" with the
// laser, a row that starts a game) belongs to the menu: its trigger and A / X
// are swallowed that frame and until they are let go, for everything else
// that reads them (the ready step and the lesson, the cards' OK, the toss).
// Before this a left-hander's Resume click answered the ready step "right".
let menuSwallow = false; // (src/app/okButton.js swallowMenuPress)
let holdNoticeShown = false; // (round 8 integration) "Hold B / Y for the menu", once a session
const HOLD_NOTICE = Object.freeze({ key: 'Hold B / Y for the menu', sub: 'During a point a short press is ignored, so a swing cannot stop it.' });
// A card is drawn now: the caption slot shows it (src/ui/callout.js), visibly.
function cardDrawn(card) {
  const c = presenter.callout;
  return !!card && !!c.current && c.current.card === card && c.material.opacity > 0.3;
}
function xrFrame(dt, frame, refSpace) {
  const p0 = PROF ? performance.now() : 0;
  input.update(frame, refSpace, dt);
  const L = input.hands.left;
  const R = input.hands.right;
  const menuAtStart = menu.isOpen;
  const racketHand = settings.hand === 'left' ? L : R;
  const offHand = settings.hand === 'left' ? R : L;

  // A controller gone (battery, asleep, put down for bare hands): pause on
  // the menu with what to do; the note says when they are back.
  padWatch.update(dt, input, settings.hand, vis.hidden, !!settings.handChosen); // (time with the system menu up does not count)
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
  // (round 8) with a ball in play B / Y must be held PAUSE_HOLD.hold s, and a
  // press right after your own hit is ignored (controllerWatch.js PauseHold);
  // between points and in the menu a press is instant, as before
  const bPressed = (L && L.pressed.b) || (R && R.pressed.b);
  const bHeld = !!((L && L.buttons.b) || (R && R.buttons.b));
  // (round 8 integration: Easy's serve float before you have hit it is not "in play": it can float for many seconds)
  const inPlay = !menu.isOpen && (game.state === 'live' || (game.state === 'toss' && !game.floatingToss));
  const bOpen = pauseHold.update(dt, bHeld, bPressed, inPlay, (performance.now() - lastOwnHitMs) / 1000);
  // a short press mid-point does nothing: say why, once a session (a notice, in the next gap between points)
  if (pauseHold.shortNow && !holdNoticeShown) {
    holdNoticeShown = true;
    presenter.callout.show(HOLD_NOTICE.key, { big: true, sub: HOLD_NOTICE.sub, color: '#dfe7f0', seconds: 4 });
  }
  if (menu.isOpen ? bPressed : bOpen) {
    if (menu.isOpen) {
      pause.back();
      audio.menuSound('back'); // (polish pass 2: the menu's sounds, one soft family)
    } else {
      if (inPlay) input.pulse(settings.hand, HAPTIC.pauseHold[0], HAPTIC.pauseHold[1]); // (the hold made it)
      openMenu();
    }
  } else if (clickOk && (stickClick(L) || stickClick(R))) {
    if (menu.isOpen) closeMenu();
    else openMenu();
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
    if (menu.hoverChanged && menu.hoveredId && pointer) {
      input.pulse(pointer.handedness, HAPTIC.menuHover[0], HAPTIC.menuHover[1]);
      audio.menuSound('hover'); // (polish pass 2: a soft tick with the haptic one)
    }
    if (id) {
      // a press: a click and a firmer tick (the button depresses on the panel)
      // (polish pass 2: a setting's row toggles, a page or an action selects, back goes back)
      const it = menu.items.find((x) => x.id === id);
      audio.menuSound(it && it.value !== undefined && it.value !== '' ? 'toggle' : /back|resume|close/i.test(id) ? 'back' : 'select');
      if (pointer) input.pulse(pointer.handedness, HAPTIC.menuPress[0], HAPTIC.menuPress[1]);
      onMenuAction(id, menu.clickDir);
    }
    else if (pause.page === 'align' && racketHand && racketHand.pressed.trigger && (pointer !== racketHand || !menu.hoveredId)) captureAlignment(racketHand);
    else if (pause.page === 'measure' && racketHand && racketHand.pressed.trigger && (pointer !== racketHand || !menu.hoveredId)) captureMeasure(racketHand);
  } else if (warmup.active) {
    // the lesson: A / X held for WARMUP.skipHoldS skips its step (a bar fills)
    warmup.holdSkip(dt, !!((L && L.buttons.a) || (R && R.buttons.a)));
  } else {
    // A / X: re-centre to the current spot, skip the wait after a point.
    // (round 8, src/app/okButton.js) The trigger is the OK of every card that
    // waits for you; on Easy a challenge takes A / X held.
    const rv = game.review;
    const aDown = !!((L && L.pressed.a) || (R && R.pressed.a));
    const answered = motionAsk.update(dt, !settings.motionAsked && settings.mode === 'match', (settings.assist === 'easy' || settings.assist === 'full') && (settings.autoMove === 'autoBlink' || settings.autoMove === 'auto' || settings.autoMove === 'on' || settings.autoMove === 'onBlink'), settings.turnMode === 'smooth', xrShell.autoMoving && !xrShell.blinked, xrShell.loco.isTurning, game.state, aDown);
    const k = okButton.update(dt, {
      aPressed: aDown && !answered,
      aDown: !!((L && L.buttons.a) || (R && R.buttons.a)),
      trigger: !!((L && L.pressed.trigger) || (R && R.pressed.trigger)),
      // (round 8 integration) the OK acts only on a card that is drawn now (not one waiting behind a room note)
      waitKey: flow.await ? (cardDrawn(flow.panel) ? `flow:${flow.await}` : '') : game.state === 'matchOver' || game.state === 'drillOver' ? game.state : '',
      ballInPlay: game.state === 'live' || game.state === 'toss',
      gap: game.state === 'pointOver' && !(rv && rv.busy), // (the trigger skips the wait after a point too)
      challenge: game.state === 'pointOver' && !!rv && rv.simple && rv.canChallenge(NEAR) && !!rv.held.canChallenge,
    });
    if (k === 'skip') {
      // (a tournament's draw or result card first; Easy's challenge offer: a tap declines it and skips the wait)
      if (!flow.press()) game.skip(!!(rv && rv.simple));
    } else if (k === 'ok') {
      if (practiseFirst && game.state === 'drillOver') playMatchNow(); // (practise first: the trigger plays your match)
      else if (flow.await === 'intro') flow.trigger(); // (the pre-match card: you are ready)
      else if (!flow.press()) game.skip(); // (the end screen: play again; the ball machine: another round)
    } else if (k === 'hold') input.pulse(settings.hand, HAPTIC.holdTick[0], HAPTIC.holdTick[1]); // (round 8 floors: was 0.12 for 10 ms)
    else if (k === 'challenge' && game.challenge(NEAR)) {
      okButton.cancel();
      input.pulse(settings.hand, HAPTIC.challenge[0], HAPTIC.challenge[1]); // (was 0.4 for 24 ms)
    }
  }
  if (menuAtStart && !menu.isOpen) menuSwallow = true;
  if (menuSwallow && !menu.isOpen) menuSwallow = swallowMenuPress([L, R]);
  flow.tick(); // (a panel that holds the game stays up)
  if (menu.isOpen && warmup.active) warmup.holdSkip(dt, false);
  // the headset was recentred (see onReferenceReset): re-centre like A / X,
  // between points only (a spawn never happens with a ball in play)
  if (recenterPending && !menu.isOpen && game.state === 'ready' && xrShell.spawnPhase === 'idle') {
    recenterPending = false;
    game.skip();
  }
  xrShell.menuOpen = menu.isOpen;
  presenter.menuOpen = menu.isOpen;
  presenter.callout.lessonActive = warmup.active; // (round 8 integration: no notice over the ready step or the lesson)
  xrShell.setupKnown = !(warmup.active && warmup.step === 'ready'); // (the room check waits for the hand and the stance)
  const inp = xrShell.update(dt, input, game);
  roomFrame(frame, refSpace); // (round 8: the marker, the room's middle, and the floor / racket notes between points)
  // a standing player whose floor looked wrong was set to a standard height at the spawn (HumanShell FLOOR_CHECK): say so once
  if (xrShell.floorAdjusted && !floorNoted && game.state === 'ready' && !menu.isOpen && !warmup.active && !presenter.callout.active) {
    floorNoted = true;
    presenter.callout.show('Height set for you', { big: true, sub: 'Your floor looked off. B / Y › Settings › Controls › Movement & comfort.', color: '#dfe7f0', seconds: 5 });
  }
  game.paused = menu.isOpen || vis.paused || warmup.holding || flow.hold || (xrShell.roomHolding && !warmup.active); // (flow.hold: a tournament panel waits for A / X; roomHolding: round 8, at most ROOM.hold s)
  game.serveGate.on = true; // (closing fixes) the CPU serves once you can see it coming (game.js SERVE_GATE)
  const t0 = performance.now();
  game.step(Math.min(dt, 1 / 30), inp);
  stepMs = performance.now() - t0;
  sessionStats.events(game.events, game.nearIsHuman, game.mode);
  noteOwnHits(game);
  if (fake && robot) robot.observe(game.events);
  if (warmup.active) warmup.observe(game.events, inp.head);

  // this frame's head pose on the camera (see the header)
  if (input.head.tracked) {
    camera.position.copy(input.head.position);
    camera.quaternion.copy(input.head.quaternion);
    rig.updateMatrixWorld(true);
  }
  // (round 8) also on being carried (any glide you did not ask for) and on acceleration (comfort.js)
  // (round 9) none while the menu is open; behind a card that waits for you (the lesson's held steps, a
  // waiting card) only your own speed and turning count, so a slow glide back to your spot does not ring it
  const cc = presenter.callout.current;
  const cardUp = (warmup.active && warmup.holding) || (!!cc && !!cc.card && cc.waits && presenter.callout.vis > 0.5);
  if (menu.isOpen) vignette.reset();
  else if (cardUp) vignette.update(dt, xrShell.loco.speed, turnShare(xrShell.loco), false, 0);
  // (closing pass) held at VIGNETTE_HOLD.cap near your shot (the ball within 0.6 s of your reach, a swing) and on Auto-move's short glide
  else vignette.update(dt, xrShell.loco.speed, turnShare(xrShell.loco), xrShell.loco.drifting || xrShell.autoMoving, xrShell.loco.jumped ? 0 : xrShell.loco.accel, vignetteCap(game, xrShell.loco.headWorld(_vigHead), xrShell.autoVignette || xrShell.autoLight, turnShare(xrShell.loco)));
  fade.update(dt);
  if (warmup.active) {
    const w = _wf;
    w.game = game;
    w.head = inp.head;
    w.rigYaw = rig.rotation.y;
    w.spawning = xrShell.spawnPhase !== 'idle';
    w.trigger = !menu.isOpen && !!((L && L.pressed.trigger) || (R && R.pressed.trigger));
    // (round 8) the ready step: which hand pulled its trigger, A / X, and your eyes' height above the floor
    w.triggerHand = menu.isOpen ? null : R && R.pressed.trigger ? 'right' : L && L.pressed.trigger ? 'left' : null;
    w.aPressed = !menu.isOpen && !!((L && L.pressed.a) || (R && R.pressed.a));
    w.eye = input.head.tracked ? input.head.position.y : 0;
    warmup.update(menu.isOpen || vis.paused ? 0 : dt, w);
  }
  presenter.handsHidden = warmup.handsHidden; // (the ready step: no racket before you have chosen its hand)
  blinkNotice();
  twoHandNotice();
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
  game.serveGate.on = false; // (the desktop views: nobody is reading the captions)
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
        if (this.maxDraw) this.maxDraw = { calls: 0, state: '', at: -1, by: {} }; // (closing fixes)
        if (this.maxDrawLive) this.maxDrawLive = { calls: 0, state: '', at: -1, by: {} };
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
  // (closing fixes) the objects drawn in the headset frame with the most draw calls so far, in a rally
  // (live / toss) and in all: __tvr.prof.maxDraw / maxDrawLive (tools/xr-emu.mjs prints them)
  const D = P._draws;
  if (frame && D.n > 0) {
    const live = s === 1 || s === 2;
    if (D.n > P.maxDraw.calls) P.maxDraw = drawList(D, game ? game.state : '');
    if (live && D.n > P.maxDrawLive.calls) P.maxDrawLive = drawList(D, game.state);
  }
  D.n = 0;
  P.n++;
}
// (debug only: a list on a new maximum) what drew: "name (type)" x count, both eyes
function drawList(D, state) {
  const by = {};
  for (let k = 0; k < D.n && k < D.objs.length; k++) {
    const o = D.objs[k];
    const key = `${o.name || (o.parent && o.parent.name ? `${o.parent.name}/` : '') + o.type}${o.isInstancedMesh ? ` x${o.count}` : ''}`;
    by[key] = (by[key] || 0) + 1;
  }
  return { calls: D.n, state, at: PROF.n, by };
}

if (PROF) {
  // (closing fixes) count the draws per object (renderBufferDirect: one call a draw, each eye)
  PROF._draws = { n: 0, objs: new Array(256) };
  PROF.maxDraw = { calls: 0, state: '', at: -1, by: {} };
  PROF.maxDrawLive = { calls: 0, state: '', at: -1, by: {} };
  const rbd = renderer.renderBufferDirect;
  renderer.renderBufferDirect = function (camera, sc, geometry, material, object, group) {
    const D = PROF._draws;
    if (D.n < D.objs.length) D.objs[D.n] = object;
    D.n++;
    return rbd.call(this, camera, sc, geometry, material, object, group);
  };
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
  } else if (dormant) {
    // a phone's landing page (see DORMANT_MEDIA): the players placed once, nothing plays
    pumpWarm();
    deskGov.hold(1);
    if (dormantDraws < 2) desktopFrame(0);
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
  if (dormant && !renderer.xr.isPresenting) {
    if (dormantDraws >= 2) return; // (one still of the court behind the panel)
    dormantDraws++;
  }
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
    const ms = performance.now() - f0;
    // the interval that ended with this frame, and the JS time of the frame before it (the one that made it)
    const hz = xrSession && xrSession.frameRate > 0 ? xrSession.frameRate : currentXrTier().hz;
    sessionStats.interval(raw * 1000, 1000 / hz, lastCpuMs, vis.hidden);
    lastCpuMs = ms;
    if (!vis.hidden) sessionStats.cpu(ms); // the frame's own CPU time (the report's frame.p95)
  }
  else if (!renderer.xr.isPresenting) pumpJitWarm();
  if (errors.count !== lastErrorCount) noteErrors();
  if (errors.logicStreak >= ERROR_RESTART.frames) recoverFromErrors();
  if (!venueChecked && !shadersPending) checkVenueShader();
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
// After an error: the debug handle, the headset's caption at the first one,
// and the pause menu's first page if it is open.
function noteErrors() {
  lastErrorCount = errors.count;
  if (errorCaptionDue && mode === 'xr' && !menu.isOpen) {
    errorCaptionDue = false;
    try {
      presenter.callout.show(ERROR_CAPTION.key, { big: true, force: true, sub: ERROR_CAPTION.sub, color: '#ffd54a', seconds: 6 });
    } catch {
      /* the caption itself is what fails: the menu says it */
    }
  }
  if (typeof window === 'undefined') return;
  if (window.__tvr) {
    window.__tvr.lastError = errors.first;
    window.__tvr.errorCount = errors.count;
    window.__tvr.errorLast = errors.last;
  }
  if (menu.isOpen && pause.page === 'main') pause.refresh();
}

// A logic error in every frame for ERROR_RESTART.frames frames: the game
// starts again (a tournament game: its match, tourFlow.js) behind the fade,
// the session goes on, and the caption says so. At most ERROR_RESTART.max
// times a session; then the menu opens with the way out.
function recoverFromErrors() {
  errors.logicStreak = 0;
  if (errorRestarts >= ERROR_RESTART.max) {
    if (mode === 'xr' && !menu.isOpen) openMenu();
    return;
  }
  errorRestarts++;
  try {
    fade.set(1);
    fade.fadeIn(0.5);
  } catch {
    /* no fade: the restart is still the remedy */
  }
  try {
    if (!(flow.ownsGame() && flow.restartMatch())) game.restart();
  } catch (err) {
    errors.report(err);
    startGame(mode); // (a fresh game of the same kind)
  }
  try {
    presenter.callout.clear();
    presenter.callout.show(ERROR_CAPTION.restarted, { big: true, force: true, sub: ERROR_CAPTION.restartedSub, color: '#ffd54a', seconds: 5 });
  } catch {
    /* (the menu's status says it too) */
  }
}

// ------------------------------------------------------------ sessions --
// Shared by session start and end: nothing from the previous mode leaks in.
function resetXRState() {
  padWatch.reset();
  closeMenu();
  vis.reset();
  recenterPending = false;
  floorNoted = false;
  floorOffNoted = false;
  roomNoted = 0;
  roomShownAt = -1;
  roomMarker.show(false);
  pauseHold.reset();
  holdNoticeShown = false;
  lastOwnHitMs = -1e9;
  errorRestarts = 0;
  errors.logicStreak = 0;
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
  else if (state === 'hidden' && audio.ctx && audio.ctx.state === 'running' && audio.ctx.suspend) audio.ctx.suspend().catch(() => {}); // (round 8: headset off / app hidden: silence)
  if (r === 'ready' && !menu.isOpen) presenter.callout.show('Ready…', { big: true, force: true, sub: 'Play goes on in a moment.', color: '#d9f23e', seconds: READY_S + 0.25 });
  if (game) game.rigJumped(); // the poses after the system menu start a fresh motion
}

// (round 8) Between points: the marker on your floor when your steps have
// taken you away from the middle of your space (HumanShell ROOM: at most
// ROOM.hold s of waiting, never mid-rally), the middle itself from the
// guardian's bounds when the runtime gives them, and the notes that belong
// between points: a floor that looks off against your measured eye height,
// and once ever, after the lesson, where the racket's Align step is.
function roomFrame(frame, refSpace) {
  const between = game.state !== 'live' && game.state !== 'toss';
  const R = xrShell.room;
  // the room's middle: the centre of the bounds polygon, in the floor space (every 2 s, between points)
  if (boundedSpace && between && frame && typeof frame.getPose === 'function' && performance.now() - roomReadAt > 2000) {
    roomReadAt = performance.now();
    try {
      const pts = boundedSpace.boundsGeometry;
      const pose = pts && pts.length >= 3 ? frame.getPose(boundedSpace, refSpace) : null;
      if (pose) {
        let a = 0;
        let cx = 0;
        let cz = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          const q = pts[(i + 1) % pts.length];
          const c = p.x * q.z - q.x * p.z;
          a += c;
          cx += (p.x + q.x) * c;
          cz += (p.z + q.z) * c;
        }
        if (Math.abs(a) > 1e-6) {
          cx /= 3 * a;
          cz /= 3 * a;
          const m = pose.transform.matrix;
          const x = m[0] * cx + m[8] * cz + m[12];
          const z = m[2] * cx + m[10] * cz + m[14];
          if (Number.isFinite(x + z)) {
            xrShell.roomCentre.x = x;
            xrShell.roomCentre.z = z;
            if (!xrShell.roomCentre.bounded) diag.set('room.bounds', `${pts.length} points, middle ${x.toFixed(2)}, ${z.toFixed(2)} m`);
            xrShell.roomCentre.bounded = true;
          }
        }
      }
    } catch {
      /* no bounds this frame */
    }
  }
  // the marker: from the spawn that found you off the middle until you are back or the ball is in play
  const hx = input.head.position.x - xrShell.roomCentre.x;
  const hz = input.head.position.z - xrShell.roomCentre.z;
  const off = Math.sqrt(hx * hx + hz * hz);
  if (R.active && R.shown !== roomNoted && !warmup.active) {
    roomNoted = R.shown;
    roomShownAt = R.shown;
    // (round 8 integration) urgent while its hold lasts: before a pre-match card (which comes back after it), never behind one
    presenter.callout.show('Step back to the middle of your space', { big: true, sub: 'The ring on the floor is the middle.', color: '#d9f23e', seconds: ROOM.hold, priority: 'urgent' });
  }
  const visible = roomShownAt === R.shown && R.shown > 0 && between && !menu.isOpen && (R.active || off > ROOM.near);
  if (visible !== roomMarker.visible || visible) roomMarker.show(visible, xrShell.roomCentre.x, xrShell.roomCentre.z, input.head.position.x, input.head.position.z);
  if (!between) roomShownAt = -1;
  if (!between || menu.isOpen || presenter.callout.active || warmup.active || game.state !== 'ready') return;
  // (closing fixes) Assisted's changes, for a player who had chosen it (settings.js ASSIST_NOTICE, version 8): once, on Assisted, after the blink's note
  if (settings.assistNotice && settings.assist === 'full' && !blinkNoticeDue && !flow.hold && !presenter.callout.pending(ASSIST_NOTICE.key)) {
    presenter.callout.show(ASSIST_NOTICE.key, {
      big: true,
      sub: ASSIST_NOTICE.sub,
      color: '#dfe7f0',
      seconds: 7,
      onDone: () => {
        settings.assistNotice = false;
        saveSettings(sessionMode.toStore());
      },
    });
    return;
  }
  // the stick's new 'court' direction, for a player moved to it (settings.js MOVE_NOTICE): once, after the blink's note
  if (settings.moveNotice && !blinkNoticeDue && !flow.hold && !presenter.callout.pending(MOVE_NOTICE.key)) {
    // (round 8 integration: the flag goes once the notice has been up its whole time)
    presenter.callout.show(MOVE_NOTICE.key, {
      big: true,
      sub: MOVE_NOTICE.sub,
      color: '#dfe7f0',
      seconds: 6,
      onDone: () => {
        settings.moveNotice = false;
        saveSettings(sessionMode.toStore()); // (as the blink's note: this session's mode is not saved)
      },
    });
    return;
  }
  // a floor that looks off against "Measure me" (HumanShell FLOOR_CHECK.measured): once a session
  if (xrShell.floorOff && !floorOffNoted) {
    floorOffNoted = true;
    const cm = Math.round(Math.abs(xrShell.floorOff) * 100);
    presenter.callout.show('Floor looks off', { big: true, sub: `Your eyes are ${cm} cm ${xrShell.floorOff > 0 ? 'higher' : 'lower'} than when you measured. To measure again: B / Y › Settings › Controls › Movement & comfort › Measure me.`, color: '#dfe7f0', seconds: 5 });
    return;
  }
  // (polish pass 2) your contacts say the strings are turned the same way each time (rollCheck, 12 deg or more):
  // the Align step offered once ever, on a card that stands the game still between points; never changed silently
  if (!alignOffered && rollCheck.verdict === 'off' && !flow.hold && mode === 'xr' && (settings.mode === 'match' || settings.mode === 'rally')) {
    diag.count('racket.alignOffered');
    diag.set('racket.roll', `${Math.round(rollCheck.median)} deg over ${rollCheck.count} hits`);
    markAlignOffered();
    warmup.start({ hand: settings.hand, assist: settings.assist, lesson: 'align', ready: false });
    return;
  }
  // the racket's Align step as a note: once ever, after the lesson, if the racket was never aligned and your
  // contacts have not said (polish pass 2: not when they are steady and upright: nothing to fix)
  if (!alignOffered && rollCheck.verdict !== 'ok' && rollCheck.count >= 24 && game.time > 20 && (++alignChecks & 63) === 0 && !presenter.callout.pending('Racket looks tilted?') && lessonSeen(loadJSONText(WARMUP_STORAGE), lessonFor(settings.assist))) {
    diag.count('racket.alignOffered');
    presenter.callout.show('Racket looks tilted?', { big: true, sub: 'B / Y › Settings › Racket setup › Align to my hand', color: '#dfe7f0', seconds: 5, onDone: markAlignOffered });
  }
}
let roomShownAt = -1; // the room check whose marker is up (xrShell.room.shown)
let alignChecks = 0;
const rollCheck = new RollCheck(); // (polish pass 2) your groundstroke contacts' roll, this session (noteOwnHits)
//  // (the lesson's storage is read every 64th frame between points, not every frame)
let alignOffered = (() => {
  try {
    return localStorage.getItem(ALIGN_OFFER_KEY) === '1';
  } catch {
    return false;
  }
})();
function markAlignOffered() {
  alignOffered = true;
  try {
    localStorage.setItem(ALIGN_OFFER_KEY, '1');
  } catch {
    /* storage blocked: once this session */
  }
}
function loadJSONText(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// (round 8) Your hits this frame: B / Y is ignored right after one, and the
// racket's speed at each goes into the session report by Play style (diag
// 'swing.contactSpeed.<style>' and '...<style>.serve': "median / p90 m/s (n)",
// the racket's own speed, before Swing power).
function noteOwnHits(g) {
  const ev = g.events;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.type !== 'hit' || e.by !== NEAR || !e.human || e.dead) continue;
    if (!alignOffered && !e.serve) rollCheck.add(e.faceRoll);
    lastOwnHitMs = performance.now();
    const key = `${g.assist}${e.serve ? '.serve' : ''}`;
    contactSpeeds.add(key, (e.racketSpeed || 0) / (g.swingScale > 0 ? g.swingScale : 1));
    diag.set(`swing.contactSpeed.${key}`, contactSpeeds.text(key));
  }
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
      depthToCompositor: L.ignoreDepthValues === false && !!(rt && rt.resolveDepthBuffer), // (round 8: a layer made without depth has none to give)
      // (round 8) the plan's line (perfGovernor.js msaaPlan), checked against what three really does
      msaa: msaa ? `${msaa.label}${(msaa.plan === 'tile' || msaa.plan === 'tile-forced') && !(rt && rt.samples > 0 && msrtt && !(props && props.__useRenderToTexture === false)) ? ' (not taken)' : ''}` : proj ? null : 'by the browser',
      foveation: typeof L.fixedFoveation === 'number' ? L.fixedFoveation : null,
    };
  } catch {
    return null;
  }
}
// The report's GRAPHICS line (src/ui/sessionReport.js graphicsText): did the
// frames come on time, and what limited them. The first thing to read out.
function graphicsLine() {
  const hz = xrSession && xrSession.frameRate > 0 ? xrSession.frameRate : requestedHz || currentXrTier().hz;
  return graphicsText({ ...sessionStats.frameFacts(), hz, tier: sessionStats.startTier || currentXrTier().label, scale: viewScale.actual, changes: sessionStats.changes });
}
// ... and the LAYER line under it: what three built (what only a real headset can say).
function layerLine() {
  const L = xrLayer;
  if (!L) return 'LAYER  not read';
  // (round 8: the MSAA path as msaaPlan chose it: "MSAA 4 on tile (forced)", "MSAA 4 blit (no extension)", ...)
  const ms = L.msaa ? (L.msaa.startsWith('MSAA') || L.msaa.startsWith('blit') ? L.msaa : `MSAA ${L.msaa}`) : `MSAA ${L.samples}${L.samples ? (L.tileMsaa ? ' on tile' : ' blit') : ''}`;
  return `LAYER  ${L.kind} ${L.width}x${L.height} · ${ms} · fov ${L.foveation !== null ? L.foveation : appliedFoveation}${L.depthToCompositor ? ' · depth out' : ''}${viewScale.available === false ? ' · no view scaling' : ''}`;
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
  const text = { code: r.code, status: r.status, rows: r.rows, tryLine: r.tryLine, gfx: graphicsLine(), summary: r.summary, headline: r.headline, problems: startProblems(), at: new Date().toISOString() };
  try {
    localStorage.removeItem('tennisvr.bootError'); // (kept in this report's Details now)
  } catch {
    /* storage blocked */
  }
  try {
    localStorage.setItem(REPORT_STORAGE, JSON.stringify(text));
  } catch {
    /* storage blocked: the page still shows it */
  }
  showLandingReport(text);
}
// (round 8) The player reads the summary and the advice; the rows, the code
// and the graphics line are "Details for support" (collapsed), with a failed
// start-up or Enter VR (bootError, vrError) under them.
function showLandingReport(r) {
  const box = document.getElementById('session-report');
  if (!box || !r || !Array.isArray(r.rows)) return;
  const code = box.querySelector('[data-report=code]');
  const rows = box.querySelector('[data-report=rows]');
  const tip = box.querySelector('[data-report=try]');
  const sum = box.querySelector('[data-report=summary]');
  const head = box.querySelector('[data-report=headline]');
  if (code) code.textContent = r.code || '';
  const extra = [typeof r.gfx === 'string' && r.gfx ? r.gfx : '', ...(Array.isArray(r.problems) ? r.problems : startProblems())].filter(Boolean);
  if (rows) rows.textContent = r.rows.concat(extra).join('\n');
  if (tip) tip.textContent = r.tryLine || '';
  if (head) head.textContent = typeof r.headline === 'string' ? r.headline : '';
  if (sum) {
    sum.textContent = '';
    for (const row of Array.isArray(r.summary) ? r.summary : []) {
      const dt = document.createElement('dt');
      dt.textContent = String(row[0]);
      const dd = document.createElement('dd');
      dd.textContent = String(row[1]);
      if (row[2]) dd.className = String(row[2]);
      sum.append(dt, dd);
    }
    sum.hidden = !sum.childElementCount;
  }
  box.hidden = false;
}
// A failed start-up (index.html's guard) or Enter VR (vrFailed): lines for the Details
function startProblems() {
  const out = [];
  try {
    const b = JSON.parse(localStorage.getItem('tennisvr.bootError') || 'null');
    if (b && b.text) out.push(`START  ${String(b.text).split('\n')[0].slice(0, 120)} (${String(b.at || '').slice(0, 16)})`);
  } catch {
    /* nothing kept */
  }
  if (lastVrError) out.push(`ENTER VR  ${lastVrError}`);
  return out;
}
try {
  const kept = localStorage.getItem(REPORT_STORAGE);
  if (kept) showLandingReport(JSON.parse(kept));
} catch {
  /* nothing kept, or storage blocked */
}

// (round 8 integration) a session that really started (onSessionStart ran): a session the renderer could
// not take ends without one, and must not keep a 0-second report, store the coach or use up a perf session
let sessionStarted = false;
function onSessionStart() {
  sessionStarted = true;
  stopJitWarm(); // (before the session's counters start: what it counted in diag goes with the reset)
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
  sessionStats.startTier = tier.label;
  sessionStats.tier = tier.label.charAt(0); // the report's tier path ('Q', 'Q>B', ...)
  requestRate(tier.hz); // guarded: only a rate the session offers
  input.resetSession(); // (round 8: the frame clock, the pose-velocity check)
  contactSpeeds.reset();
  if (session) {
    // a system overlay (a notification, the Meta menu) over the session:
    // the game pauses by itself (no menu: only a deliberate press opens it),
    // and when it goes, "Ready…" for a second before the ball moves
    session.addEventListener('visibilitychange', () => onVisibility(session.visibilityState));
    session.addEventListener('selectstart', resumeAudioOnInput);
    session.addEventListener('squeezestart', resumeAudioOnInput);
    const ref = renderer.xr.getReferenceSpace();
    if (ref && typeof ref.addEventListener === 'function') ref.addEventListener('reset', onReferenceReset);
    // (round 8) the guardian's bounds, where the runtime grants 'bounded-floor': the room's middle (roomFrame)
    boundedSpace = null;
    xrShell.roomCentre.x = xrShell.roomCentre.z = 0;
    xrShell.roomCentre.bounded = false;
    diag.set('room.bounds', 'none');
    try {
      const p = session.requestReferenceSpace('bounded-floor');
      if (p && p.then) p.then((sp) => (boundedSpace = sp)).catch(() => {});
    } catch {
      /* not granted */
    }
  }
  presenter.resetSession();
  presenter.introEnabled = true;
  startGame('xr');
  syncOpponent(true);
  // (round 8) the ready step first while the racket hand was never chosen: before the lesson, or alone
  if (shouldWarmup()) startWarmup({ first: true });
  else if (needsReady()) startWarmup({ ready: true, lesson: 'none' });
  else flow.sessionStart(); // (an event picked on the landing page, or the tournament you are in: its draw)
  blinkNoticeDue = !!settings.blinkNotice; // (round 8: once, when nothing else is up)
}

// Round 8: Auto-move's blink became the default; a player whose stored
// 'auto' (the glide) was moved to it is told once, at the next session start
// (settings.js version 7), after the session's first point (behind its call), never in a lesson.
let blinkNoticeDue = false;
function blinkNotice() {
  // (after the first point: the match card at the start clears what came before it; a call up: it queues behind it)
  if (!blinkNoticeDue || warmup.active || menu.isOpen || !game || game.state !== 'pointOver' || presenter.callout.pending(BLINK_NOTICE.key)) return;
  // (round 8 integration) a notice: it waits for a quiet gap and is never cut by a call; the flag goes
  // only once it has been up its whole time (before, a call could cut it after 0.45 s and it was gone)
  presenter.callout.show(BLINK_NOTICE.key, {
    big: true,
    sub: BLINK_NOTICE.sub,
    color: '#dfe7f0',
    seconds: 8,
    onDone: () => {
      blinkNoticeDue = false;
      settings.blinkNotice = false;
      saveSettings(sessionMode.toStore());
    },
  });
}

// (audit pass) The off hand on the racket in two rallies, Backhand on One-handed (HumanShell.twoHandDue): said once, ever.
function twoHandNotice() {
  if (!xrShell.twoHandDue || settings.twoHandTold || blinkNoticeDue || warmup.active || menu.isOpen || !game || game.state !== 'pointOver' || presenter.callout.pending(TWO_HAND_NOTICE.key)) return;
  presenter.callout.show(TWO_HAND_NOTICE.key, {
    big: true,
    sub: TWO_HAND_NOTICE.sub,
    color: '#e8f5a8',
    seconds: 7,
    priority: 'notice',
    onDone: () => {
      settings.twoHandTold = true;
      saveSettings(sessionMode.toStore());
    },
  });
}

// What the coach learned this session, for the next one (per Play style; src/game/coach.js save).
function storeCoach() {
  if (game && mode === 'xr') saveJSON(COACH.storageKey, game.coach.save());
}

function onSessionEnd() {
  warmup.stop('exit');
  presenter.callout.clear(true); // (round 8 integration: a notice still waiting is for the headset: its flag stays due for the next session)
  practiseFirst = false;
  presenter.practiseFirst = false;
  // a tournament match ends with the session (the record is already kept: it starts again at 0-0 next time);
  // a venue change still waiting for its fade is dropped (setVenue: the newest call wins)
  setVenue.cancel();
  if (flow.endSession()) setVenue(settings.surface, savedTime(), { handed: 'right', kit: null }); // (on the 2D page: at once)
  if (sessionMode.end()) panel?.refresh(); // (the warm-up's ball machine was this session's: your mode again)
  const started = sessionStarted;
  sessionStarted = false;
  if (started) {
    keepReport();
    storeCoach();
    storePerf();
  }
  xrSession = null;
  xrPrepared = null;
  perfNotice = false;
  resetXRState();
  // what a step left for the next session: the venue now (back on the 2D
  // page, where the rebuild's pause doesn't matter), the framebuffer scale
  // in prepareSession
  lightPath.set(0);
  qualityLevel = perfState.quality;
  const tier = currentXrTier();
  if (tier.venue !== venueQuality) rebuildWorld(tier.venue);
  deskGov.startSession();
  updateGraphicsNote();
  camera.near = DESKTOP_NEAR;
  camera.fov = 34;
  layoutView();
  startGame(ROBOT ? 'robot' : 'exhibition');
  syncOpponent(true);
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
    game: null, world, settings, stats, presenter, audio, renderer, scene, camera, headCam, broadcast, input, menu, pause, xrShell, robotShell, vignette, robot: null, fake: null, lastError: '', errorCount: 0, errorLast: '', lastAlign: null, xrFrame, applySetting, onMenuAction, captureAlignment, warmup, startWarmup,
    // the tournament (round 7): its state and the flow's steps (tools/shoot.mjs 'tournament')
    tour, flow, setVenue, onSessionStart, onSessionEnd, farLog: [],
    tourFlow: { startTourMatch: (o) => flow.startMatch(o), onTourAction: (id, dir) => flow.onAction(id, dir, cycleSetting), tourPress: () => flow.press(), showDraw: (a, w) => flow.showDraw(a, w), showChampion: () => flow.showChampion(), leaveTourGame: () => flow.leaveGame(), state: () => flow.state() },
    // the Session report (and what feeds it), the overlay pause, a throwing frame for tests (?debug only)
    diag, sessionStats, sessionReport, keepReport, onVisibility, vis, errors, openMenu, closeMenu,
    // the frame-rate governors (perf is a fresh snapshot on each read)
    perfGov: { xr: xrGov, desktop: deskGov },
    xrPerfFrame,
    graphicsLine, // the report's GRAPHICS line; layerLine: the eye buffer and the MSAA path
    layerLine,
    viewScale,
    roomMarker,
    pauseHold,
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
      pendingRate, // (round 8: a step's rate waiting for the point's end)
      msaa, // (round 8: perfGovernor.js msaaPlan for this session)
      msaaMode: MSAA_MODE,
      view: { target: viewScale.target, actual: viewScale.actual, available: viewScale.available },
      light: lightPath.level,
      qualityLevel,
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
  syncOpponent(true);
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
  if (shouldWarmup()) startWarmup({ first: true });
  else if (needsReady()) startWarmup({ ready: true, lesson: 'none' });
  blinkNoticeDue = !!settings.blinkNotice && params.get('notice') === '1'; // (the fake headset: only when asked)
} else {
  startGame(ROBOT ? 'robot' : 'exhibition');
  syncOpponent(true);
}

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
for (let i = 0; !audio.essentialsReady && !dormant && i < 400; i++) {
  audio.prepareEssentials(24);
  await bootStep('sounds', 90);
}
// Enter VR refused (round 8): three's VRButton calls requestSession(...).then()
// with no catch, so a denied permission or a failed session left a dead
// button and no word. The request is wrapped: a refusal shows what to do
// (#vr-error), is kept for the report's Details (lastVrError) and the button
// stays as it was, ready for a second try (VRButton only changes it once a
// session has started).
const VR_FAILED = Object.freeze({ title: 'Couldn’t start VR', text: 'Allow VR for this site in the Quest Browser, then press Enter VR again.' });
function vrFailed(err) {
  lastVrError = `${(err && err.name) || 'Error'}: ${String((err && err.message) || err).slice(0, 100)}`;
  console.warn('[TennisVR] Enter VR failed:', err);
  const box = document.getElementById('vr-error');
  if (!box) return;
  box.textContent = '';
  box.dataset.kind = 'vr';
  const b = document.createElement('b');
  b.textContent = VR_FAILED.title;
  box.append(b, document.createTextNode(VR_FAILED.text));
  box.hidden = false;
}
if (navigator.xr && typeof navigator.xr.requestSession === 'function') {
  const request = navigator.xr.requestSession.bind(navigator.xr);
  try {
    navigator.xr.requestSession = (kind, init) => {
      const box = document.getElementById('vr-error');
      if (box && kind === 'immersive-vr') box.hidden = true;
      return request(kind, init).catch((err) => {
        if (kind !== 'immersive-vr') throw err;
        vrFailed(err);
        return new Promise(() => {}); // (VRButton's then() never runs: the button stays "Enter VR")
      });
    };
  } catch {
    /* a read-only XRSystem: three's behaviour as before */
  }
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
window.__tvrReady = true; // (index.html's start-up guard: the page is up)
{
  const slow = document.getElementById('vr-error');
  if (slow && slow.dataset.kind === 'slow') slow.hidden = true; // ("Still loading…" was shown: it did load)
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
  if (dormant) return; // (a phone's landing page: the sound waits for the exhibition)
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
// the exhibition on a phone starts when the panel goes ("Watch the exhibition", or the toggle)
function wake() {
  if (!dormant) return;
  dormant = false;
  lastMs = null;
  startAudio();
}
window.tennisWake = wake;
new MutationObserver(() => {
  layoutView();
  if (document.body.classList.contains('panel-hidden')) wake();
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });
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

// How much of the full smooth-turn rate you turn at now (the comfort vignette closes in with it).
function turnShare(loco) {
  return Math.abs(loco.turnRate) / ((loco.settings.smoothTurnDegPerSec * Math.PI) / 180);
}
