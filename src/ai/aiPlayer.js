// The computer tennis player's brain: where it runs, when it split-steps,
// which stroke it plays, where and how hard it hits, how it serves and when
// it misses. Pure logic (no rendering, no DOM): it reads the ball and the
// opponent, moves a point-mass body under the profile's speed and
// acceleration limits, and writes a PlayerPose that the animated body
// (src/character/playerBody.js) plays. Its only effect on the game is the
// Action returned by update(): a serve/feed toss or a racket hit, which the
// game applies with BallSim.launch.
//
// One shot, start to finish:
//   opponent hits -> onBallHit: the ball simulator predicts the flight; the
//   player judges in/out (with its own judgement error) and a reaction timer
//   starts (shorter after a well-timed split step) -> planIntercept picks the
//   contact time, stroke and foot position -> the stroke timeline starts at
//   strokeStart(type) (or as soon as the player can commit) while the legs
//   run there -> 0.26 s before contact the contact point is frozen (snapped
//   to the frame grid) and the shot is chosen and solved -> on the contact
//   frame, if the real ball is within 15 cm of the planned point and within
//   reach of the racket, a 'hit' is returned with execution error applied ->
//   follow-through, recovery toward the bisector, split step timed to the
//   opponent's contact.
//
// Between points (round 6) the pose also carries what the body plays: the
// serve routine's bounce count (ROUTINE), the point's reaction from the
// situation and the player's personality (REACT, onPointOver), the
// breathing load (EXERTION); a waiting receiver shifts its feet (ADJUST).
//
// Steady-state update() does not allocate: scratch vectors are module level,
// the pose, the stroke and the two Action objects are reused (the game must
// use or copy an Action before the next update). Planning and solving run
// only on events.
//
// Planning is spread over frames so no single call is expensive (a dropped
// frame at the moment of contact is the worst possible time):
//   - the prediction of a new ball runs on this player's own Predictor:
//     onBallHit flies it far enough for what must be decided at once (to the
//     first bounce for an incoming ball: the in/out judgement), then every
//     update() flies AI_TUNING.predictSlice more 1/60 s intervals of it;
//   - the shot solve chosen at the freeze (and the serve / feed solve) is a
//     SolveJob that flies AI_TUNING.solveSlice RK4 steps per update();
//   - whatever needs a result before it is ready finishes it on the spot.
// Only deterministic work is deferred: every random draw still happens at
// the same moment and in the same order as when all of it ran at once (the
// game shares one rng between players), and the deferred results are
// bit-identical however the work is sliced. So a seeded match plays exactly
// as before at any frame rate; only the pose shows the chosen shot's swing
// a frame or two after the freeze.
//
// (perf pass 5) Against a person (spread, set by the game) even the first
// look at a new ball waits: the frame of the contact already solves your
// shot, sounds it and shows it, so there this player only starts its clock
// (reaction, first step) and the flight to the first bounce, the in/out
// judgement and the read come with the next updates (_pendIn, _readIncoming),
// 2-3 frames on, long before the reaction ends. The random draws keep their
// order (nobody else draws while a ball is in the air to this player) and
// what the read needs of the moment of the hit is kept, so the match is the
// same bit for bit (test/perfPass5.test.js).
import * as THREE from 'three';
import { NEAR, FAR, BALL, COURT, GRAVITY, SURFACES, other, zSign, kmh, rpm } from '../core/constants.js';
import { STROKES, BODY, strokeStart, strokeEnd, contactPointFor, serveReleasePoint, hittingSideOf, forwardOf } from '../character/strokeSpec.js';
import { Predictor, makePrediction, sampleAt, sampleAtBuffered, SAMPLE_T } from '../physics/ballSim.js';
import { solveToss, SolveJob, flyFirstBounce } from '../physics/shotSolver.js';
import { spinComponents } from '../physics/flight.js';
import { LINE_TOLERANCE, serviceBox } from '../game/referee.js';
import { resolveProfile, surfaceId, COOPERATIVE, FEEDING, RELIEF, STEP_UP, stepUpEdit, personServe } from './profiles.js';
import { steer, makeSteer, clampTarget, timeToReachInto, BRAKE_USE } from './movement.js';
import { planIntercept, makePlan, judgeLanding, heightNorm, stretchLimit, slideShare, OVERHEAD_REACH } from './intercept.js';
import { makeIntent, makeSituation, chooseIntent, solveIntent, solveIntentSteps, executeShot, mishit, tilt, pressureOf, ambitionOf, aimOf, qualityOf, chooseServe, solveServe, solveServeSteps, isForehandSide } from './shotMaker.js';
import { servePosition, returnPosition, recoveryPosition, estimateOpponentContact, netYaw, wrapAngle, yawToward } from './tactics.js';
import { gauss, drawPair, uniformPair } from './random.js';
import { hypot2 } from '../physics/hypot.js';
import { seedDoubles } from '../core/shape.js';

export const AI_TUNING = {
  yawRate: 8, // rad/s: body turn limit
  freezeLead: 0.26, // s before contact: contact point and shot are fixed
  hitTolerance: 0.15, // m: the real ball must be this close to the planned contact
  splitLead: 0.19, // s: the hop starts this long before the opponent's contact (lands at it)
  splitShow: 0.5, // s the split step stays reported in the pose
  splitSettle: 0, // s: slowed down this long before the hop starts ...
  splitSpeed: 1.0, // m/s: ... to at most this speed (a check step, not a run)
  splitSpeedNet: 2.2, // m/s: closing in on the net: a check step, still moving in (closing fixes: was 1.6)
  netReaction: 0.75, // reaction x this at the net (volleys are reflexes)
  returnReaction: 0.7, // reaction x this on a return of serve (timed off the toss)
  approachGo: 0.05, // s after an approach shot before the run to the net (closing fixes: was 0.12; in to a volley position)
  resyncTolerance: 0.05, // m: re-predict when the ball strays this far from the prediction
  predictTime: 4.5, // s of flight predicted
  feedToss: 0.55, // s from the feed toss to contact
  overTime: [1.4, 2.4], // s of reaction after a point
  // planning work per call (deterministic budgets, not wall-clock time),
  // for a 1/72 s frame; a shorter frame gets its share, at least 0.9 (90 Hz:
  // 36 and 1350, 0.35 ms instead of 0.45 here, and a solve still done by the
  // contact as often as at 72 Hz), a longer one no more (round 6,
  // docs/dev/reports/performance.md; at 72 Hz and below every slice, and so
  // every seeded result, is as before):
  predictSlice: 40, // 1/60 s intervals of ball prediction (~1.7 us each here)
  spreadLead: 0.05, // s: with `spread`, a reaction that could end sooner than this after the hit is read at once
  solveSlice: 1500, // RK4 steps of shot solving (~0.17-0.3 us each here)
};

// Anticipation (profile `anticipation` 0..1 scales these): s sooner on a
// read reply, s later on a wrong-footing one; replies bouncing more than
// maxDepth m inside the baseline are not read; a striker beyond `corner` m
// from the centre line is in a corner.
export const ANTICIPATION = { read: 0.1, wrong: 0.05, maxDepth: 6.5, corner: 1.2, wide: 1.4 };

// Clay slides (profile slide; see profiles.js): braking from faster than
// `from` m/s at more than `brake` m/s^2 is a slide; it lasts until the feet
// are down to `stop` m/s, the player speeds up again (`release` m/s^2 along
// the way it was going) or `maxT` s. The pose reports it (pose.slide: s into
// the slide, -1 none) for the body, which slides its front foot and drags
// the back one; one that lasted `minPush` s ends in an explosive push-off
// (slide.push s of burst).
//
// Round 6: only the brake of a real sprint to a ball - running to one this
// player is going for (not a recovery, not the hop of a split step), at more
// than `from` m/s, for a ball that took it at least `dist` m from where it
// set off (a wide or a short ball). Every hard stop used to be a slide:
// about 10 a point on clay, where players mostly stop in small steps.
export const SLIDE = { from: 2.5, brake: 2.5, dist: 1.9, stop: 0.45, release: 1.0, maxT: 1.6, minPush: 0.15 };

// Between points (round 6, the body plays it: src/character):
//   ROUTINE: the serve routine's timing - the ball bounced `bounces` times
//     (prof.routine.bounces + a per-point variation of -1..+1, clamped 2..5;
//     a second serve 1-2) at `cycle` s a bounce after `lead` s (the body
//     settling into the stance), then the drawn pause x `settle` with the
//     ball and racket together and the eyes on the receiver;
//   EXERTION: breathing load (pose.exertion 0..1): grows with running
//     ((v / maxSpeed)^2 x run per s) and with each own stroke (hit), decays
//     with a `tau` s time constant;
//   ADJUST: a receiver waiting for the serve shifts its feet now and then:
//     `amp` m to the side and back every `period` s (a fixed sequence);
//   REACT: how often a personality reacts to an ordinary point won / lost
//     (prof.personality: calm, fiery, showman) and what counts as a long
//     rally (shots in).
export const ROUTINE = { lead: 1.35, cycle: 0.92, settle: 0.5, second: [1, 2] };
// (closing pass) against a person (game.js beginPoint `brisk`): one bounce, a
// short lead and no settling pause, except at a big moment (the game passes
// brisk false there): the player was waiting ~7.6 s from 'ready' to the serve;
// A / X (hurryServe) cuts what is left to `hurry` s.
// (closing pass) an approach is kept on a ball met moving at most vArr m/s and stretched at most `stretch` m
// (closing fixes) ... and followed in only behind an approach shot that makes the reply hard (the
// closing pass's net player won about half its net points, the tour's 60-65 %): its predicted bounce
// within `deep` m of the baseline, or within `wide` m of the sideline and `away` m from where the
// opponent stands; else it stays back. At the net it stands `line` m toward the side the opponent
// strikes from (the line covered first: the pass down the line is the short, fast one).
export const APPROACH_OK = Object.freeze({
  vArr: 3.5,
  stretch: 0.35,
  club: Object.freeze({ deep: 2.2, wide: 1.3, away: 2.0, line: 0.15 }),
  pro: Object.freeze({ deep: 2.0, wide: 1.2, away: 2.5, line: 0.3 }),
  legend: Object.freeze({ deep: 2.0, wide: 1.2, away: 2.5, line: 0.3 }),
});
export const BRISK = { lead: 0.2, bounces: 1, settle: 0, hurry: 0.45 };
export const EXERTION = { run: 0.07, hit: 0.035, tau: 11 };
export const ADJUST = { amp: 0.11, period: 2.3, after: 0.8, speed: 0.28 };
export const REACT = {
  // (polish pass 2 review: 0.25/0.2, 0.55/0.5, 0.6/0.35 - most points ended with the player just
  // turning away)
  calm: { won: 0.5, lost: 0.45 },
  fiery: { won: 0.75, lost: 0.7 },
  showman: { won: 0.8, lost: 0.6 },
  long: 9,
};

// Ambition at contact (shotMaker AMBITION): a ball sent down the line from
// more than `wide` m out, more than `from` deg off the line it came on,
// changes direction (1 at from + span deg); a
// ball still rising faster than RISE_VY[0] m/s at contact is taken on the
// rise (fully at RISE_VY[1]: just off the bounce); an attack met
// below LOW_ATTACK.y m (fully at y - span) is an attack off a low ball.
export const DIR_CHANGE = { from: 8, span: 15, wide: 0.8 };
const RISE_VY = [1.8, 4.5];
export const LOW_ATTACK = { y: 0.75, span: 0.35 };

const DEG = Math.PI / 180;
const _p = new THREE.Vector3();
const _r = new THREE.Vector3();
const _hs = new THREE.Vector3();
const _zero = new THREE.Vector3();
const _sc = {};
const _land = {};
const _ttr = new Float64Array(1);
const _prevFeet = new THREE.Vector3();

export class AIPlayer {
  constructor({ side = FAR, skill = 'club', surface = 'hard', handed = 'right', rng = Math.random, cooperative = false, opponentHanded = 'right' } = {}) {
    this._predictor = null; // (setSkill below settles pending planning: none yet)
    this.side = side === NEAR ? NEAR : FAR;
    this.handed = handed === 'left' ? 'left' : 'right';
    this.rng = typeof rng === 'function' ? rng : Math.random;
    this.cooperative = !!cooperative;
    this._feedEase = 0; // (FEEDING.ease)
    this._relief = 0; // (setRelief)
    this._opening = null; // (setOpening)
    this._long = null; // (setLong)
    this.vsPerson = false; // (setVsPerson)
    this._step = 0; // (setStep) quarters, 0 .. 1
    this._stepEdit = null;
    this._stepAcc = 0;
    this._ownBall = false; // this rally ball is its own shot, not the feed (setStep)
    this._steady = 1; // (FEEDING.steady)
    this.feeding = false; // the Beginner feeding a human who plays with help (setFeeding)
    this._vsEasy = null; // (closing pass) Club and up against a person on Easy (setVsEasy)
    this._brisk = false; // (closing pass) the short serve routine (beginPoint brisk)
    this._hurry = false; // (closing pass) A / X: the routine cut short (hurryServe)
    this._feedOpp = { oppHanded: 'right', easy: false, own: false, light: false };
    this._softServe = false; // (setSoftServe)
    this._softOpp = { oppHanded: 'right', easy: false, own: true, light: true };
    this.opponentHanded = opponentHanded === 'left' ? 'left' : 'right';
    this.skill = 'club';
    this.surface = SURFACES.hard;
    this.prof = null;
    this.setSurface(surface);
    this.setSkill(skill);
    const zs = zSign(this.side);

    // --- the pose the body plays (mutated in place, never reallocated)
    this._stroke = {
      type: 'forehand',
      contactPoint: new THREE.Vector3(),
      t: 0,
      swingDir: new THREE.Vector3(0, 0, -zs),
      topspin: 0.5,
      power: 0.6,
    };
    this.pose = {
      side: this.side,
      handed: this.handed,
      position: new THREE.Vector3(0, 0, zs * (COURT.halfLength + 1)),
      velocity: new THREE.Vector3(),
      yaw: netYaw(this.side),
      lookAt: new THREE.Vector3(0, 1.2, 0),
      action: 'idle',
      stroke: null,
      splitStep: null,
      ballInHand: false,
      slide: -1, // clay: s into a slide (-1: not sliding), see SLIDE
      // between points (round 6; the body plays them)
      personality: 'calm', // prof.personality: calm | fiery | showman
      reaction: '', // the point's reaction while action is celebrate / dejected (REACT; '' any)
      big: 0, // 1: the point decided was a break or a set point
      bounces: 3, // the serve routine's ball bounces this serve (ROUTINE)
      exertion: 0, // 0..1 breathing load (EXERTION)
    };

    this.pose.personality = this.prof.personality || 'calm';

    // --- reusable Actions (the game must use or copy them before the next update)
    this._hitAction = { type: 'hit', position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3(), stroke: 'forehand', serve: false, speed: 0, quality: 1, region: 'sweet' };
    this._tossAction = { type: 'toss', position: new THREE.Vector3(), velocity: new THREE.Vector3() };

    this.time = 0;
    this.dt = 1 / 72;
    this.mode = 'idle'; // idle | serve | rally | feed | over
    this._target = this.pose.position.clone();
    this._targetT = Infinity;
    this._vCap = 0;
    this._eager = 0.5;
    this._brake = true;
    this._steer = makeSteer();
    this._yawGoal = this.pose.yaw;
    this._netYaw = netYaw(this.side);
    this._frame = 0;
    this._oppPos = new THREE.Vector3(0, 0, -zs * (COURT.halfLength + 1));

    // trajectory of the ball in play (filled over a few frames, see the header)
    this._pred = makePrediction();
    this._predictor = new Predictor();
    this._predOpts = { maxTime: AI_TUNING.predictTime, maxBounces: 2, into: this._pred };
    this._predT0 = 0;
    this._predBy = null;
    this._predServe = false;
    this._hasPred = false;
    this._lastResync = -Infinity;
    // own shot: what still waits for the rest of the prediction
    this._pendOwn = false;
    this._pendOpp = new THREE.Vector3(); // opponent position at the hit
    this._pendT0 = 0;
    this._pendGauss = 0; // the recovery base's random offset, drawn at the hit

    // an incoming ball not looked at yet (spread, see the header)
    this.spread = false; // (the game: true against a person)
    this._pendIn = false;
    this._pendFresh = false; // hit in this very frame
    this._pendX = 0; // where this player stood at the hit
    this._pendBurst = 0;

    // incoming ball
    this._incoming = false;
    this._reactAt = 0;
    this._planState = 'none'; // none | react | go | chase | leave | missed
    this._plan = makePlan();
    this._judge = { lands: false, outBy: Infinity, position: null, inByRules: false };
    this._leave = false;
    this._sliceBias = 0;
    this._fhBias = 0;
    // approach: decided when a short ball is read (the roll is drawn with the
    // other per-ball draws so the rng order never depends on the situation)
    this._approachRoll = 1;
    this._approach = false;
    this._approachDecided = false;
    this._oppVx = 0; // the opponent's smoothed velocity (m/s), from their positions
    this._oppVz = 0;
    this._me = { side: this.side, handed: this.handed, position: this.pose.position, velocity: this.pose.velocity, prof: this.prof, opts: { allowVolley: true, serveReturn: false, sliceBias: 0, forehandBias: 0, onlyType: null, prepStart: 0, approach: false, rushing: false, prevFeet: null, stepIn: 0 }, burstLeft: 0 };
    this._feedHit = false;

    // stroke in progress
    this._strokeOn = false;
    this._contactT = 0;
    this._frozen = false;
    this._hitDone = false;
    this._strokeLate = 0;
    this._strokeYaw = 0;
    this._intent = makeIntent();
    this._nominal = null;
    this._job = new SolveJob(); // the nominal shot, solved over a few frames
    this._jobPending = false;
    this._solveFrom = new THREE.Vector3();
    this._sit = makeSituation();
    this._sit.opp = this._oppPos;
    this._pr = { stretchFrac: 0, runFrac: 0, lateFrac: 0, heightN: 0, incomingKmh: 0, speed: 0, meanSpeed: 1, margin: 2, volley: false, ret: false, dirChange: 0, rise: 0, lowAttack: 0 };
    this._sd = { dir: 0, elev: 0, speed: 0, spin: 0 };

    // recovery
    this._recoverAt = 0;
    this._base = this.pose.position.clone();
    this._oppContact = new THREE.Vector3();
    this._oppContactT = Infinity;
    this._netRush = false;
    this._tLag = 0; // (closing fixes) s left of a re-plan's jump in the stroke's drawn clock (_strokeClock)
    this._approachShot = false; // (closing fixes) the last shot was an approach (judged on its landing: _finishOwnShot)
    this._landing = new THREE.Vector3();
    this._landingUntil = -Infinity;
    this._burstUntil = -Infinity;
    // clay slide (SLIDE): s into it (-1 none), and the velocity before this frame's step
    this._slideT = -1;
    this._runFrom = new THREE.Vector3(); // where the run to the incoming ball set off
    this._pvx = 0;
    this._pvz = 0;
    this.slides = 0; // slides started (tests, tools)

    // split step
    this._splitStart = null;
    this._splitArmed = false;
    this._splitJitter = 0;
    this._tossWatched = false;

    // serve / receive / feed / point over
    this._serving = false;
    this._receiving = false;
    this._serveSide = 'deuce';
    this._serveNumber = 1;
    this._serveStage = 'none'; // walk | pre | motion | retry
    this._preUntil = 0;
    this._tossed = false;
    this._spot = this.pose.position.clone();
    this._serveYaw = this.pose.yaw;
    this._feedStage = 'none';
    this._feedUntil = 0;
    this._feedTarget = null;
    this._overUntil = 0;
    this._overAction = 'walk';
    this._pointN = 0; // points begun (the routine's variation; no rng)
    this._exert = 0;
    this._settledAt = -1; // receiver: when it came to rest at the return position

    // read-outs for tests, HUD and the integrator
    // (forcing: the pressure the opponent's ball put on this shot - the
    // stretch, the run, the pace - without what the player chose to go for)
    this.lastHit = { time: 0, stroke: '', kind: '', human: 0, humanKind: 0, pressure: 0, forcing: 0, quality: 1, reachError: 0, contactError: 0, stretch: 0, speedKmh: 0, spinRpm: 0, fallback: 0, mishit: false, intendedTarget: new THREE.Vector3() };
    this.lastMiss = null;
    this._hitX = NaN; // where the opponent last made contact, how hard it was struck (km/h): every field from the start (src/core/shape.js)
    this._launchKmh = NaN;
    this._sit.feedPace = 1;
    this._sit.relief = 0;
    this._sit.room = 0;
    this._sit.long = null;
    this._sit.longK = 0;
    this._rallyHits = 0; // own rally hits this point (prof.human's impatience; the body's breathing)
    // planWork counts the calls that did planning work (prediction, solving,
    // re-planning): for profiling (tools/bench.mjs)
    this.counters = { hits: 0, misses: 0, leaves: 0, resyncs: 0, plans: 0, badTosses: 0, planWork: 0 };
    // (round 9) times, yaws and biases that start at an integer and get their first fraction
    // mid-session (the first slice, the first serve routine): doubles from the start, so the
    // AI's optimised code is not thrown away then (src/core/shape.js)
    seedDoubles(this, ['_sliceBias', '_preUntil', '_serveYaw', '_yawGoal', '_exert', '_feedUntil', '_overUntil']);
    seedDoubles(this._me.opts, ['sliceBias', 'forehandBias', 'prepStart', 'stepIn']);
    seedDoubles(this._intent);
    seedDoubles(this._pr);
  }

  // --- configuration ---------------------------------------------------------------
  setSkill(skill) {
    if (this._predictor) this._settle();
    this.skill = ['rookie', 'club', 'pro', 'legend'].includes(skill) ? skill : 'club';
    // (closing pass: against a person on Easy, the level's EASY_OPPONENT edit after the style's)
    const ve = this._stepEdit || this._vsEasy;
    const st = this.style;
    this.prof = resolveProfile(this.skill, surfaceId(this.surface), ve || this.vsPerson ? (p) => (this.vsPerson && personServe(p, this.skill), st && st(p), ve && ve(p)) : st);
    if (this._me) this._me.prof = this.prof;
    if (this.pose) this.pose.personality = this.prof.personality || 'calm';
    // the legs' limits as the steering brakes (for "can it still stop there?")
    this._limBrake = { maxSpeed: this.prof.maxSpeed, accel: this.prof.accel, decel: BRAKE_USE * this.prof.decel };
    // the furthest beyond the comfortable contact point this player meets a
    // ball (a full stretch; a beginner only lunges)
    this._reachMax = Math.max(BODY.maxStretch, Math.min(BODY.maxReach, this.prof.reach || 0));
    // (a surface without slides ends one)
    this._slideT = -1;
    if (this.pose) this.pose.slide = -1;
  }

  // A playing style within the level (round 7 hook: resolveProfile's style; null: the level's own).
  setStyle(style) {
    this.style = typeof style === 'function' ? style : null;
    this.setSkill(this.skill);
  }

  // The game's ceremonies (round 7 hook): this point's reaction for `seconds` (a final's gracious loser).
  setReaction(action, variant, seconds = 3) {
    this._overAction = action;
    this.pose.reaction = variant;
    this._overUntil = this.time + seconds;
  }

  setSurface(surface) {
    if (this._predictor) this._settle();
    this.surface = SURFACES[surfaceId(surface)];
    if (this.prof) this.setSkill(this.skill);
  }

  setCooperative(on) {
    this.cooperative = !!on;
  }

  // Feed a human who plays with help (profiles.js FEEDING): rally balls to
  // their forehand at a friendly pace, slow serves into the middle of the box.
  // The game turns it on for the Beginner only; AI-vs-AI never.
  // easy: the Easy play style's slower serve into your comfortable zone (FEEDING.easyServe).
  // ease: the least chance of its own error on a rally ball (FEEDING.ease: Assisted, Light).
  // steady: x its sideways error (FEEDING.steady: Light, where nothing carries you to the ball).
  setFeeding(on, easy = false, ease = 0, assisted = false, steady = 1) {
    this.feeding = !!on;
    this._feedEase = on ? ease || 0 : 0;
    this._steady = on ? steady : 1;
    this._feedOpp.easy = !!on && !!easy;
    this._feedOpp.light = steady < 1;
    this._feedOpp.own = !!on && !!assisted; // (Assisted: FEEDING.assistedServe)
  }

  // (9 of 10 pass) The Beginner's serve alone as on Light (FEEDING.lightServe), its rally its own: Simulation with
  // Serve help on.
  setSoftServe(on) {
    this._softServe = !!on;
  }

  // (feel pass) How far it eases off for a player who is losing, 0 .. 1 (the coach's relief; profiles.js RELIEF).
  setRelief(k) {
    this._relief = k;
  }

  // Against a person who plays with help, Club and up: the first shots of a rally kinder than the rest
  // (profiles.js OPENING; the game sets it, null otherwise), so a point has a rally in it.
  setOpening(O) {
    this._opening = O || null;
  }

  // A long rally against a person (profiles.js LONG_RALLY; the game sets it, null otherwise).
  setLong(L) {
    this._long = L || null;
  }

  // How long this rally is by that table: 0 .. 1.
  get _longK() {
    const L = this._long;
    return L === null || this._rallyHits < L.from ? 0 : Math.min(1, (this._rallyHits - L.from + 1) / (L.full - L.from + 1));
  }

  // Is this rally ball one of those? (not while it digs in for a player who wins nearly every point)
  get _opens() {
    return this._opening !== null && this._relief >= 0 && this._rallyHits < this._opening.hits;
  }

  // (9 of 10 pass) Against a person (the game, once): Pro's and Legend's first serves have a tour serve's spin
  // (profiles.js PERSON_SERVE). Not between two CPUs:
  // their matches are pinned bit for bit (test/assist.test.js).
  setVsPerson(on) {
    if (this.vsPerson === !!on) return;
    this.vsPerson = !!on;
    this.setSkill(this.skill);
  }

  // (9 of 10 pass) The Beginner steps up for a player who wins nearly every point: k 0 .. 1 (profiles.js
  // STEP_UP; the game, between points). Allocates when the quarter changes.
  setStep(k) {
    const q = Math.round(k * STEP_UP.levels) / STEP_UP.levels;
    if (q === this._step) return;
    this._step = q;
    this._stepEdit = q > 0 ? stepUpEdit(q) : null;
    this._stepAcc = 0;
    this._ownBall = false;
    this.setFeedPace(this._feedPace || 1);
    this.setSkill(this.skill);
  }

  // The coach's pace for those rally feeds (src/game/coach.js, round 6): x k, 0.8..1 (1: as FEEDING).
  setFeedPace(k) {
    this._feedPace = k;
    this._feedOpp.pace = k * (1 + STEP_UP.serve * this._step); // (its Easy serve too: feedServe)
  }

  // (closing pass) Club and up against a person on Easy (profiles.js
  // EASY_OPPONENT: a function that edits the level's profile, after a
  // tournament style's; game.js sets it, null otherwise and in AI-vs-AI
  // play, which then plays the profile exactly as before).
  setVsEasy(edit) {
    const e = typeof edit === 'function' ? edit : null;
    if (e === this._vsEasy) return;
    this._vsEasy = e;
    this.setSkill(this.skill);
  }

  // Instant reposition (start of match, teleports between points).
  placeAt(position, yaw) {
    const pose = this.pose;
    pose.position.set(position.x, 0, position.z);
    pose.velocity.set(0, 0, 0);
    pose.yaw = Number.isFinite(yaw) ? yaw : netYaw(this.side);
    this._yawGoal = pose.yaw;
    this._target.copy(pose.position);
    this._targetT = Infinity;
    // standing here is the plan until something else comes up
    if (this.mode !== 'serve') {
      this._base.copy(pose.position);
      this._spot.copy(pose.position);
    }
  }

  // Receiver in place and settled: what the game should require (with its
  // own between-point delay) before letting the other player serve.
  get readyToReceive() {
    if (this._serving || this.mode !== 'rally' || !this._receiving || this._incoming) return false;
    const p = this.pose.position;
    return hypot2(p.x - this._base.x, p.z - this._base.z) < 0.3 && this.pose.velocity.length() < 0.3;
  }

  // Coming to the net after its last shot (approach, serve and volley).
  get netRushing() {
    return this._netRush;
  }

  // Server standing at the line with the ball, waiting for ctx.canServe.
  get readyToServe() {
    return this.mode === 'serve' && this._serveStage === 'pre';
  }

  // (closing fixes) ... and through its routine: it would start its serve motion now (game.js SERVE_GATE's cap counts from here)
  get serveDue() {
    return this.mode === 'serve' && this._serveStage === 'pre' && this.time >= this._preUntil;
  }

  // --- point flow ------------------------------------------------------------------
  // serving: walk to the serve stance; else to the return position.
  // instant: true teleports there (tests, or behind a fade).
  // brisk (closing pass): the short serve routine (BRISK; a person is waiting).
  beginPoint({ serving = false, serveSide = 'deuce', serveNumber = 1, instant = false, brisk = false } = {}) {
    this._brisk = !!brisk;
    this._hurry = false;
    this._settle();
    this._resetRally();
    this._serving = !!serving;
    this._receiving = !serving;
    this._serveSide = serveSide === 'ad' ? 'ad' : 'deuce';
    this._serveNumber = serveNumber >= 2 ? 2 : 1;
    this._tossWatched = false;
    this._pointN++;
    this._settledAt = -1;
    const pose = this.pose;
    pose.reaction = '';
    pose.personality = this.prof.personality || 'calm';
    if (this._serving) {
      this.mode = 'serve';
      this._serveStage = 'walk';
      servePosition(this.side, this._serveSide, this.prof, this._spot);
      const box = serviceBox(this.side, this._serveSide);
      const n = netYaw(this.side);
      const a = yawToward(this._spot.x, this._spot.z, 0.5 * (box.xMin + box.xMax), 0.5 * (box.zMin + box.zMax));
      this._serveYaw = n + Math.max(-0.3, Math.min(0.3, wrapAngle(a - n)));
      pose.ballInHand = true;
      if (instant) this.placeAt(this._spot, this._serveYaw);
    } else {
      this.mode = 'rally';
      this._serveStage = 'none';
      returnPosition(this.side, this._serveSide, this._serveNumber, this.prof, this._spot);
      clampTarget(this._spot, this.side);
      this._base.copy(this._spot);
      pose.ballInHand = false;
      if (instant) this.placeAt(this._spot, netYaw(this.side));
    }
  }

  // (closing pass) A / X while this player gets ready to serve: what is left
  // of the routine is cut to BRISK.hurry s (still walking: on arrival).
  hurryServe() {
    if (this.mode !== 'serve') return;
    this._hurry = true;
    if (this._serveStage === 'pre') this._preUntil = Math.min(this._preUntil, this.time + BRISK.hurry);
  }

  // Is this player walking to / getting ready at the serve stance for a point begun with `serveSide`?
  servingFrom(serveSide) {
    return this.mode === 'serve' && (this._serveStage === 'walk' || this._serveStage === 'pre') && this._serveSide === serveSide;
  }

  // Rally practice: start a rally with a friendly drop-feed to the other
  // player. target (optional) = where the feed should bounce.
  beginFeed({ target = null } = {}) {
    this._settle();
    this._resetRally();
    this.mode = 'feed';
    const zs = zSign(this.side);
    const p = this.pose.position;
    this._spot.set(Math.max(-1.5, Math.min(1.5, p.x)), 0, zs * (COURT.halfLength + 0.4));
    const far = hypot2(this._spot.x - p.x, this._spot.z - p.z) > 0.3;
    this._feedStage = far ? 'walk' : 'pre';
    this._feedUntil = this.time + 0.6;
    this._feedTarget = target ? new THREE.Vector3(target.x, 0, target.z) : null;
    this._serving = false;
    this._receiving = false;
    this.pose.ballInHand = true;
  }

  // A racket (either player's) just hit the ball. time = game time at which
  // `state` is valid (defaults to the last update's ctx.time).
  onBallHit({ by, state, serve = false, time } = {}) {
    if (!state || !state.position) return;
    this._settle(); // the previous ball's pending work
    const t0 = Number.isFinite(time) ? time : this.time;
    this._predictFrom(state, t0);
    this._hitX = state.position.x; // where the striker made contact (for the read)
    this._launchKmh = kmh(state.velocity.length()); // how hard it was struck (prof.human: a soft ball)
    this._predBy = by;
    this._predServe = !!serve;
    if (by === this.side) this._onOwnShot(t0);
    else this._onIncoming(t0, !!serve);
    // a first slice now (an incoming ball has already been flown to its
    // first bounce); update() flies the remainder
    this._pendFresh = this.spread;
    if (this.spread) return; // (... or all of it)
    const P = this._predictor;
    if (P.steps < AI_TUNING.predictSlice) P.advance(AI_TUNING.predictSlice - P.steps);
    if (P.done) this._settle();
    this.counters.planWork++;
  }

  // Optional: the ball bounced. A bounce on this side refines the plan.
  onBounce({ position } = {}) {
    if (!position || !this._incoming || this._frozen) return;
    if (zSign(this.side) * position.z <= 0) return;
    if (this._planState === 'go' || this._planState === 'chase') this._replan(this.time, this._strokeOn);
  }

  // The point is decided: react, stop chasing.
  // Situation (all optional): rally = shots in the point, breakPoint = it
  // was one, netCord = the deciding ball clipped the tape (and won its
  // hitter the point), overturned = a challenge overturned the call that
  // decided it, humanError = a person playing with help (Easy, Assisted) lost
  // it by their own error (the game says; never in AI vs AI).
  onPointOver({ winner, reason, rally = 0, breakPoint = false, setPoint = false, netCord = false, overturned = false, humanError = false } = {}) {
    this._settle();
    this._cancelSolve();
    this.mode = 'over';
    this._overUntil = this.time + uniformPair(this.rng, AI_TUNING.overTime);
    const won = winner === this.side;
    this.pose.big = breakPoint || setPoint ? 1 : 0; // (locomotion.js: the bigger celebration)
    const r = this.rng();
    this._react(won, reason, rally, breakPoint, netCord, overturned, r, humanError);
    this._incoming = false;
    this._planState = 'none';
    if (this._strokeOn && !this._hitDone) this._endStroke();
    this.pose.ballInHand = false;
    const zs = zSign(this.side);
    this._base.set(this.pose.position.x * 0.5, 0, zs * (COURT.halfLength + 2.2));
    clampTarget(this._base, this.side);
  }

  // The point's reaction (pose.action celebrate / dejected / walk and
  // pose.reaction, the body's variant), from the situation and this
  // player's personality (REACT); r: the point's one random draw.
  // humanError: a struggling player's own error won it this point: no show
  // (a winner of its own or a long rally still gets its reaction).
  _react(won, reason, rally, breakPoint, netCord, overturned, r, humanError = false) {
    const per = this.prof.personality || 'calm';
    const R = REACT[per] || REACT.calm;
    const fiery = per === 'fiery';
    const show = per === 'showman';
    const big = breakPoint || rally >= REACT.long;
    const mine = reason === 'ace' ? won : reason === 'double-fault' ? !won : false;
    let act = 'walk';
    let v = '';
    if (won && humanError && rally < REACT.long) {
      // (nothing: it turns and walks back)
    } else if (won) {
      if (netCord) {
        act = 'celebrate';
        v = 'apology'; // a hand up: sorry about that one
      } else if (overturned) {
        act = 'celebrate';
        v = fiery ? 'fist' : show ? 'crowd' : 'quiet';
      } else if (big) {
        act = 'celebrate';
        v = fiery ? (r < 0.6 ? 'fist' : 'racketUp') : show ? (r < 0.5 ? 'crowd' : 'racketUp') : r < 0.7 ? 'quiet' : 'fist';
      } else if (reason === 'ace' && mine) {
        if (r < (fiery ? 0.5 : show ? 0.55 : 0.3)) {
          act = 'celebrate';
          v = fiery ? 'fist' : show ? 'racketUp' : 'quiet';
        }
      } else if (r < R.won) {
        act = 'celebrate';
        v = fiery ? (r < 0.4 ? 'fist' : r < 0.55 ? 'racketUp' : 'tap') : show ? (r < 0.3 ? 'racketUp' : r < 0.55 ? 'crowd' : 'tap') : r < 0.25 ? 'quiet' : 'tap';
      }
    } else if (netCord) {
      act = 'dejected';
      v = 'armsOut'; // what can you do
    } else if (overturned) {
      act = 'dejected';
      v = fiery ? 'armsOut' : show ? 'lookUp' : 'strings';
    } else if (reason === 'double-fault' && mine) {
      act = 'dejected';
      v = fiery ? 'swipe' : show ? 'lookUp' : 'strings';
    } else if (rally >= REACT.long) {
      act = 'dejected';
      v = r < 0.6 ? 'knees' : 'hips'; // hands on the knees or the hips, getting the breath back
    } else if (breakPoint) {
      act = 'dejected';
      v = fiery ? 'swipe' : show ? 'lookUp' : 'slump';
    } else if (reason === 'ace') {
      // aced: a calm player just turns away; the others shake it off
      if (!(per === 'calm') && r < 0.4) {
        act = 'dejected';
        v = fiery ? 'strings' : 'lookUp';
      }
    } else if (r < R.lost) {
      act = 'dejected';
      v = fiery ? (r < 0.25 ? 'swipe' : r < 0.5 ? 'slump' : 'strings') : show ? (r < 0.35 ? 'lookUp' : 'slump') : r < 0.2 ? 'slump' : 'strings';
    }
    this._overAction = act;
    this.pose.reaction = v;
  }

  // --- per frame ---------------------------------------------------------------------
  update(dt, ctx) {
    if (!(dt > 0) || !ctx) return null;
    const pose = this.pose;
    this.dt = dt;
    const now = ctx.time;
    this.time = now;
    this._frame++;
    if (ctx.opponentPosition) {
      // the opponent's velocity, smoothed (teleports between points clipped)
      const o = ctx.opponentPosition;
      const k = Math.min(1, dt / 0.12);
      const vx = Math.max(-8, Math.min(8, (o.x - this._oppPos.x) / dt));
      const vz = Math.max(-8, Math.min(8, (o.z - this._oppPos.z) / dt));
      this._oppVx += k * (vx - this._oppVx);
      this._oppVz += k * (vz - this._oppVz);
      this._oppPos.copy(o);
    }
    const live = ctx.ballLive !== false && ctx.phase !== 'over';

    // planning spread over frames: the prediction's next slice (this frame's share, see AI_TUNING)
    const share = dt * 72 < 0.9 ? 0.9 : dt * 72 < 1 ? dt * 72 : 1;
    if (this._pendFresh) this._pendFresh = false; // (your contact's own frame: from the next one on)
    else if (!this._predictor.done) {
      this._predictor.advance(Math.max(1, Math.round(AI_TUNING.predictSlice * share)));
      if (this._pendIn && (this._predictor.done || this._predictor.sim.bounces > 0)) this._readIncoming();
      if (this._predictor.done) this._settle();
      this.counters.planWork++;
    }

    // keep the prediction honest (net cord, a racket we were not told about)
    if (this._hasPred && ctx.ball && live && this.mode === 'rally') this._sync(ctx);

    let act = null;
    switch (this.mode) {
      case 'serve':
        act = this._updateServe(ctx);
        break;
      case 'feed':
        act = this._updateFeed(ctx);
        break;
      case 'rally':
        act = this._updateRally(ctx, live);
        break;
      case 'over':
        this._updateOver();
        break;
      default:
        this._hold();
        break;
    }

    // legs
    const p = this.prof;
    const st = this._steer;
    st.tx = this._target.x;
    st.tz = this._target.z;
    st.tLeft = this._targetT - now;
    st.vCap = Math.min(p.maxSpeed, this._vCap);
    st.accel = now < this._burstUntil ? Math.max(p.accel, p.burst) : p.accel;
    st.decel = p.decel;
    st.dt = dt;
    st.eager = this._eager;
    st.brake = this._brake;
    this._pvx = pose.velocity.x;
    this._pvz = pose.velocity.z;
    steer(pose, st);
    if (p.slide) this._updateSlide();
    // breathing load (EXERTION; the body breathes harder)
    {
      const vx = pose.velocity.x;
      const vz = pose.velocity.z;
      const q = (vx * vx + vz * vz) / (p.maxSpeed * p.maxSpeed);
      const e = this._exert * Math.exp(-dt / EXERTION.tau) + EXERTION.run * q * dt;
      this._exert = e > 1 ? 1 : e;
      pose.exertion = this._exert;
    }

    this._turn(ctx);
    // rally strokes: freeze / contact, with the body where it is at `now`
    if (this.mode === 'rally' && this._strokeOn) {
      if (this._hitDone) this._advanceStroke();
      else act = this._updateStroke(ctx);
    }
    // planning spread over frames: the shot solve's next slice (this frame's share)
    if (this._jobPending) {
      if (this._job.run(Math.max(1, Math.round(AI_TUNING.solveSlice * share)))) this._takeSolve();
      this.counters.planWork++;
    }
    this._finishPose(ctx);
    return act;
  }

  // --- modes -----------------------------------------------------------------------------
  _hold() {
    const now = this.time;
    this._target.copy(this.pose.position);
    this._targetT = now;
    this._vCap = this.prof.maxSpeed;
    this._eager = 0;
    this._brake = true;
  }

  // Movement goal for this frame: feet to `v` by game time this._targetT at
  // up to this._vCap with eagerness this._eager - the caller sets those three
  // first (doubles passed to a call V8 does not inline are boxed, and this
  // runs every frame).
  _goTo(v, brake) {
    this._target.copy(v);
    clampTarget(this._target, this.side);
    this._brake = brake;
  }

  // (per-frame helpers take game time and dt from this.time / this.dt, not as
  // arguments: see _goTo)
  _updateServe(ctx) {
    const now = this.time;
    const dt = this.dt;
    const pose = this.pose;
    const p = this.prof;
    const stage = this._serveStage;
    if (stage === 'walk') {
      const d = hypot2(this._spot.x - pose.position.x, this._spot.z - pose.position.z);
      this._targetT = Infinity;
      this._vCap = d > 1.5 ? p.walkSpeed * 1.6 : p.walkSpeed;
      this._eager = 1;
      this._goTo(this._spot, true);
      this._yawGoal = d > 1.2 ? this._headingYaw() : this._serveYaw;
      if (d < 0.05 && pose.velocity.length() < 0.15) {
        this._serveStage = 'pre';
        const pause = uniformPair(this.rng, p.serve.pause) * (this._serveNumber >= 2 ? 0.6 : 1);
        // the routine: bounce the ball, settle, look up at the receiver
        // (ROUTINE; the drawn pause as before, the bounces on top of it)
        const R = ROUTINE;
        const base = (p.routine && p.routine.bounces) || 3;
        const k = this._pointN % 3; // -1, 0, +1 in turn
        const n = this._serveNumber >= 2 ? R.second[(this._pointN + base) % 2] : Math.max(2, Math.min(5, base + k - 1));
        if (this._brisk || this._hurry) {
          // (closing pass) a person is waiting: one bounce and go (BRISK); A / X: at once
          pose.bounces = BRISK.bounces;
          this._preUntil = now + (this._hurry ? BRISK.hurry : BRISK.lead + BRISK.bounces * R.cycle + BRISK.settle * pause);
        } else {
          pose.bounces = n;
          this._preUntil = now + R.lead + n * R.cycle + R.settle * pause;
        }
      }
      return null;
    }
    if (stage === 'pre' || stage === 'retry') {
      this._targetT = Infinity;
      this._vCap = p.walkSpeed;
      this._eager = 0.3;
      this._goTo(this._spot, true);
      this._yawGoal = this._serveYaw;
      if (stage === 'retry') {
        if (this._strokeOn) this._advanceStroke();
        if (!this._strokeOn) {
          this._serveStage = 'pre';
          pose.bounces = 1;
          this._preUntil = now + ROUTINE.lead + ROUTINE.cycle + 0.3;
          pose.ballInHand = true;
        }
        return null;
      }
      const phaseOk = ctx.phase === undefined || ctx.phase === 'serve';
      const aligned = Math.abs(wrapAngle(pose.yaw - this._serveYaw)) < 0.01;
      if (now >= this._preUntil && ctx.canServe !== false && phaseOk && aligned) this._startServeMotion(now);
      return null;
    }
    // motion: toss, then hit
    this._targetT = now;
    this._vCap = p.walkSpeed;
    this._eager = 0;
    this._goTo(pose.position, true);
    this._yawGoal = this._serveYaw;
    const s = this._stroke;
    s.t = now - this._contactT;
    if (!this._tossed) {
      if (now >= this._contactT - STROKES.serve.release - 0.5 * dt) {
        this._tossed = true;
        pose.ballInHand = false;
        serveReleasePoint(pose.position, pose.yaw, this.handed, this._tossAction.position);
        const v = solveToss({ from: this._tossAction.position, to: s.contactPoint, time: Math.max(0.2, this._contactT - now) });
        this._tossAction.velocity.copy(v);
        this.counters.planWork++;
        return this._tossAction;
      }
      return null;
    }
    if (now >= this._contactT - 0.5 * dt) {
      const act = this._serveHit(now, ctx);
      if (!act) {
        // bad toss (or no ball): let it drop, go again
        this.counters.badTosses++;
        this._hitDone = true;
        this._serveStage = 'retry';
      }
      return act;
    }
    return null;
  }

  _startServeMotion(now) {
    const pose = this.pose;
    const p = this.prof;
    this._contactT = now - strokeStart('serve');
    this._tossed = false;
    const c = BODY.contact.serve;
    const y = Math.max(c.minY, Math.min(c.maxY, p.serve.contactY));
    const s = this._stroke;
    s.type = 'serve';
    contactPointFor('serve', pose.position, this._serveYaw, this.handed, y, s.contactPoint);
    s.t = now - this._contactT;
    this._feedOpp.oppHanded = this._softOpp.oppHanded = this.opponentHanded;
    chooseServe(p, this.side, this._serveSide, this._serveNumber, this.handed, this._oppPos, this.rng, this._intent, this.feeding ? this._feedOpp : this._softServe ? this._softOpp : null);
    if (this._opening !== null && this._relief >= 0) this._intent.speed *= this._opening.serve; // (its pace only: the solve places it)
    this._startSolve(solveServeSteps(this._intent, this._solveFrom.copy(s.contactPoint), this.surface, this._job.ctx));
    this._strokeYaw = this._serveYaw;
    this._strokeOn = true;
    this._frozen = true;
    this._hitDone = false;
    this._strokeLate = 0;
    this._serveStage = 'motion';
  }

  _serveHit(now, ctx) {
    const s = this._stroke;
    if (!ctx.ball) return null;
    const B = ctx.ball.position;
    if (B.distanceTo(s.contactPoint) > AI_TUNING.hitTolerance) return null;
    this._takeSolve();
    let nom = this._nominal;
    if (B.distanceTo(nom.position) > 0.03) {
      nom = solveServe(this._intent, B, this.surface);
      this.counters.planWork++;
    }
    const err = this._intent.err;
    const sd = this._sd;
    sd.dir = this.feeding ? err.dir * this._steady : err.dir;
    sd.elev = err.elev;
    sd.speed = err.speed;
    sd.spin = err.spin;
    hittingSideOf(this.pose.yaw, this.handed, _hs);
    const a = this._hitAction;
    executeShot(nom, sd, 0, _hs, this.rng, a.velocity, a.spin);
    this._fillHit(a, B, 'serve', true, 0, nom);
    this._hitDone = true;
    this.mode = 'rally';
    this._serveStage = 'none';
    this._serving = false;
    this._netRush = this._serveNumber === 1 && this.rng() < this.prof.serveVolley;
    // the body jumps into the court and lands ~0.5 m inside it: the feet follow
    // (within the speed limits) during the follow-through, recovery after +0.3
    this._recoverAt = now + 0.3;
    this._landing.copy(this.pose.position).addScaledVector(forwardOf(this.pose.yaw, _r), 0.55);
    this._landingUntil = now + 0.3;
    this._incoming = false;
    this._planState = 'none';
    return a;
  }

  _updateFeed(ctx) {
    const now = this.time;
    const dt = this.dt;
    const pose = this.pose;
    const p = this.prof;
    const s = this._stroke;
    if (this._feedStage === 'walk') {
      // to the feeding spot first: just behind the baseline, near the middle
      const d = hypot2(this._spot.x - pose.position.x, this._spot.z - pose.position.z);
      this._targetT = Infinity;
      this._vCap = d > 1.5 ? p.walkSpeed * 1.6 : p.walkSpeed;
      this._eager = 1;
      this._goTo(this._spot, true);
      this._yawGoal = d > 1.2 ? this._headingYaw() : netYaw(this.side);
      if (d < 0.08 && pose.velocity.length() < 0.15) {
        this._feedStage = 'pre';
        this._feedUntil = now + 0.6;
      }
      return null;
    }
    if (this._feedStage === 'pre') {
      this._hold();
      const opp = this._oppPos;
      const n = netYaw(this.side);
      this._yawGoal = n + Math.max(-0.4, Math.min(0.4, wrapAngle(yawToward(pose.position.x, pose.position.z, opp.x, opp.z) - n)));
      const aligned = Math.abs(wrapAngle(pose.yaw - this._yawGoal)) < 0.02 && pose.velocity.length() < 0.1;
      if (now >= this._feedUntil && aligned) {
        const pl = this._plan;
        pl.type = 'forehand';
        pl.yaw = pose.yaw;
        pl.volley = false;
        pl.stretch = 0;
        pl.runFrac = 0;
        contactPointFor('forehand', pose.position, pose.yaw, this.handed, BODY.contact.forehand.idealY + 0.05, pl.ball);
        pl.feet.copy(pose.position);
        pl.ballVel.set(0, 0, 0);
        pl.heightN = heightNorm('forehand', pl.ball.y);
        this._contactT = now - strokeStart('forehand');
        this._strokeYaw = pose.yaw;
        s.type = 'forehand';
        s.contactPoint.copy(pl.ball);
        s.t = now - this._contactT;
        this._strokeOn = true;
        this._hitDone = false;
        this._frozen = true;
        this._strokeLate = 0;
        this._tossed = false;
        this._prepareFeedShot();
        this._feedStage = 'motion';
      }
      return null;
    }
    // motion
    this._hold();
    this._yawGoal = this._strokeYaw;
    s.t = now - this._contactT;
    if (!this._tossed) {
      if (now >= this._contactT - AI_TUNING.feedToss - 0.5 * dt) {
        this._tossed = true;
        pose.ballInHand = false;
        // released a little above and inside the contact point: a small lift
        const a = this._tossAction;
        hittingSideOf(pose.yaw, this.handed, _hs);
        a.position.copy(s.contactPoint).addScaledVector(_hs, -0.2);
        a.position.y = s.contactPoint.y + 0.25;
        a.velocity.copy(solveToss({ from: a.position, to: s.contactPoint, time: Math.max(0.2, this._contactT - now) }));
        this.counters.planWork++;
        return a;
      }
      return null;
    }
    if (now >= this._contactT - 0.5 * dt) {
      this._feedHit = true;
      const act = this._rallyHit(now, ctx);
      this.mode = 'rally';
      this._feedStage = 'none';
      if (!act) {
        this._hitDone = true;
        this.counters.badTosses++;
      }
      return act;
    }
    void p;
    return null;
  }

  _prepareFeedShot() {
    const it = this._intent;
    const from = this._plan.ball;
    this._fillSituation();
    this._sit.cooperative = true;
    chooseIntent(this._sit, it);
    if (this._feedTarget) {
      it.kind = 'feed';
      it.target.copy(this._feedTarget);
      it.clearance = null;
    }
    this._startSolve(solveIntentSteps(it, this._solveFrom.copy(from), this.surface, this._job.ctx));
  }

  _updateRally(ctx, live) {
    const now = this.time;
    const pose = this.pose;
    const p = this.prof;
    let act = null;

    if (this._receiving && !this._incoming) this._watchToss(ctx);
    else if (!this._incoming && this._splitArmed && live) this._watchReply(ctx);

    const st = this._planState;
    if (this._incoming && live && this._planState === 'react' && now >= this._reactAt) this._replan(now, false);
    const going = this._incoming && live && (this._planState === 'go' || this._planState === 'chase');
    if (going) {
      const pl = this._plan;
      // start (or restart) the stroke when its timeline begins
      if ((!this._strokeOn || this._hitDone) && now >= this._contactT + strokeStart(pl.type) - 1e-9) this._beginStroke(now);
      const following = this._strokeOn && this._hitDone;
      const cap = following ? p.maxSpeed * p.followSpeed : p.maxSpeed;
      // brake into the spot only if the player can still stop there before
      // contact; otherwise run through it and hit on the run
      timeToReachInto(pose.position, pose.velocity, pl.feet, this._limBrake, true, _ttr);
      const tBal = _ttr[0];
      const tLeft = this._contactT - now;
      if (tBal <= tLeft || pl.gated) {
        // arrive set: stopped, setTime early when there is slack (a gated
        // chase - a ball this player won't sprint through - also brakes in,
        // and only plays it if it ends up within reach)
        this._targetT = this._contactT - Math.min(p.setTime, Math.max(0, tLeft - tBal));
        this._vCap = cap;
        this._eager = 0.6;
        this._goTo(pl.feet, true);
      } else {
        this._targetT = this._contactT;
        this._vCap = cap;
        this._eager = 1;
        this._goTo(pl.feet, false);
      }
    } else if (this._incoming && live && (st === 'leave' || st === 'missed')) {
      this._hold();
    } else if (this._receiving && !this._incoming) {
      // walk / shuffle into the return position and wait
      const d = hypot2(this._base.x - pose.position.x, this._base.z - pose.position.z);
      this._targetT = Infinity;
      this._vCap = d > 1.5 ? p.walkSpeed * 1.6 : p.maxSpeed * 0.5;
      this._eager = d > 1.5 ? 1 : 0.4;
      // settled there: now and then a small adjusting step to the side and
      // back (ADJUST; still within readyToReceive's 0.3 m and 0.3 m/s),
      // until the server's toss goes up
      if (this._settledAt < 0 && d < 0.05 && pose.velocity.length() < 0.1) this._settledAt = now;
      const b = ctx.ball;
      // (a person's toss: still as soon as it is in the air, Easy's slow float too: ctx.humanToss)
      const tossed = (b && b.velocity.y > 1.0 && b.position.y > 1.3) || !!ctx.humanToss;
      const A = ADJUST;
      const ph = this._settledAt >= 0 && !tossed && !this._tossWatched ? (now - this._settledAt - A.after) / A.period : -1;
      if (ph > 0) {
        // one step out and back per period, alternating sides
        const k = Math.floor(ph);
        _p.copy(this._base);
        _p.x += ((k & 1) === 0 ? 1 : -1) * A.amp * Math.sin(Math.PI * (ph - k));
        this._vCap = A.speed;
        this._eager = 0.3;
        this._goTo(_p, true);
      } else this._goTo(this._base, true);
    } else if (live && !this._receiving) {
      // recovering (also while reacting to the opponent's shot: the legs
      // carry on with what they were doing until the brain has read the ball)
      if (this._pendOwn && now >= this._landingUntil && now >= this._recoverAt) this._settle(); // the base is needed now
      if (now < this._landingUntil) {
        this._targetT = this._landingUntil;
        this._vCap = p.maxSpeed;
        this._eager = 1;
        this._goTo(this._landing, true);
      } else if (now < this._recoverAt) {
        this._targetT = now;
        this._vCap = p.maxSpeed * p.followSpeed;
        this._eager = 0;
        this._goTo(pose.position, true);
      } else {
        const urgent = this._netRush || this._oppContactT - now < 0.6;
        let cap = p.maxSpeed * (this._netRush ? 1 : urgent ? Math.min(1, p.recoverSpeed + 0.2) : p.recoverSpeed);
        // slow down for the split step as the opponent strikes, wherever the
        // recovery has got to by then: the hop is a check step at walking
        // pace at most (closing in on the net a little faster, still moving in)
        const tSplit = this._oppContactT - AI_TUNING.splitLead - (this._netRush ? 0 : AI_TUNING.splitSettle);
        const vSplit = BRAKE_USE * p.decel * Math.max(0, tSplit - now) + (this._netRush ? AI_TUNING.splitSpeedNet : AI_TUNING.splitSpeed);
        if (vSplit < cap) cap = vSplit;
        this._targetT = Math.max(now + 0.2, tSplit);
        this._vCap = cap;
        this._eager = 0.6;
        this._goTo(this._base, true);
      }
    } else {
      this._hold();
    }

    return act;
  }

  _updateOver() {
    const now = this.time;
    if (this._strokeOn) this._advanceStroke();
    if (now < this._overUntil) {
      this._targetT = now;
      this._vCap = this.prof.walkSpeed;
      this._eager = 0;
      this._goTo(this.pose.position, true);
    } else {
      this._targetT = Infinity;
      this._vCap = this.prof.walkSpeed;
      this._eager = 1;
      this._goTo(this._base, true);
    }
  }

  // --- incoming ball pipeline -------------------------------------------------------------
  // Start predicting the ball from `state` (valid at game time t0). The
  // prediction is flown in slices: see the header.
  _predictFrom(state, t0) {
    this._predOpts.maxTime = AI_TUNING.predictTime;
    this._predictor.begin(state, this.surface, this._predOpts);
    this._predT0 = t0;
    this._hasPred = true;
  }

  // Fly the prediction until it covers relative time t (or ends).
  _ensurePredTo(t) {
    const P = this._predictor;
    while (!P.done && !(this._pred.duration > t)) P.advance(1);
  }

  // Finish the prediction and the work that waits for it.
  _settle() {
    if (this._pendIn) this._readIncoming();
    if (!this._predictor.done) {
      this._predictor.advance(Infinity);
      this.counters.planWork++;
    }
    if (this._pendOwn) {
      this._pendOwn = false;
      this._finishOwnShot();
    }
  }

  _onOwnShot(t0) {
    this._incoming = false;
    this._planState = 'none';
    this._receiving = false;
    // the split step is triggered from the live ball as it reaches the
    // opponent (_watchReply); the timing error is this player's own
    const sp = this.prof.split;
    this._splitArmed = this.rng() < sp.prob;
    this._splitJitter = sp.bias + sp.sd * gauss(this.rng);
    // where and when the opponent will strike it (and so the recovery base)
    // needs the whole prediction: _finishOwnShot, once it is flown. The
    // base's random offset is drawn now, in its place in the rng stream.
    this._pendOpp.copy(this._oppPos);
    this._pendT0 = t0;
    this._pendGauss = this._netRush ? 0 : gauss(this.rng);
    this._pendOwn = true;
  }

  _finishOwnShot() {
    const opp = other(this.side);
    // (closing fixes) an approach shot that lands neither deep nor wide enough: stay back (APPROACH_OK)
    if (this._netRush && this._approachShot) {
      this._approachShot = false;
      if (!this._approachGood()) {
        this._netRush = false;
        this.counters.approachStays = (this.counters.approachStays || 0) + 1;
      }
    }
    const tOpp = estimateOpponentContact(this._pred, this._pendOpp, opp, this._oppContact);
    if (tOpp > 0) {
      this._oppContactT = this._pendT0 + tOpp;
    } else {
      this._oppContact.set(this._pendOpp.x, 0, this._pendOpp.z);
      this._oppContactT = this._pendT0 + 1.2;
    }
    this._computeBase(this._pendGauss);
  }

  // (closing fixes) Does this player's approach shot (the own shot's prediction, flown) land deep or
  // wide enough to force a stretched or defensive reply (APPROACH_OK for its level)?
  _approachGood() {
    const A = APPROACH_OK[this.skill];
    if (!A) return true;
    const ev = this._pred.events;
    const zo = -zSign(this.side);
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type !== 'bounce') continue;
      const b = e.position;
      if (zo * b.z <= 0 || zo * b.z > COURT.halfLength || Math.abs(b.x) > COURT.singlesHalf) return false; // (into the net, or out: the point is over)
      if (COURT.halfLength - zo * b.z <= A.deep) return true;
      return COURT.singlesHalf - Math.abs(b.x) <= A.wide && Math.abs(b.x - this._pendOpp.x) >= A.away;
    }
    return false;
  }

  // Recovery base from the opponent's contact; g = the standard normal draw
  // for the random offset (drawn by the caller unless net rushing).
  _computeBase(g) {
    const o = this._oppContact;
    const p = this.prof;
    if (this._netRush) {
      recoveryPosition(this.side, o.x, o.z, -(COURT.halfLength - p.netDepth), 1, this._base);
      // (closing fixes) the line first: a little toward the side the opponent strikes from
      const A = APPROACH_OK[this.skill];
      if (A && Math.abs(o.x) > 0.5) this._base.x += Math.sign(o.x) * A.line;
    } else {
      recoveryPosition(this.side, o.x, o.z, p.baseDepth, p.positioning, this._base, p.angle || 0);
      this._base.x += 0.15 * (1 - p.positioning) * g;
    }
    clampTarget(this._base, this.side);
  }

  _onIncoming(t0, serve) {
    const p = this.prof;
    let extra = 0;
    const ss = this._splitStart;
    if (ss !== null && t0 - ss <= 0.45 && t0 - ss >= -0.05) {
      // hopped: the closer the landing to the opponent's contact, the quicker the first step
      const err = t0 - ss - AI_TUNING.splitLead;
      extra = Math.min(0.1, Math.max(0, Math.abs(err) - 0.06) * 0.6);
    } else if (this._splitArmed) {
      // was about to hop: the opponent struck a little earlier than expected
      extra = 0.5 * p.noSplitPenalty;
      this._splitStart = t0;
    } else {
      this._splitStart = t0; // no split step: hop as the ball comes, react late
      extra = p.noSplitPenalty;
    }
    this._splitArmed = false;
    this._receiving = false;
    // returns and volleys at the net are reflexes off a split step: quicker
    const atNet = zSign(this.side) * this.pose.position.z < COURT.serviceLine + 1.5;
    const rx = Math.max(0.1, drawPair(this.rng, p.reaction)) * (serve ? AI_TUNING.returnReaction : atNet ? AI_TUNING.netReaction : 1);
    this._reactAt = t0 + rx + extra;
    // a well-timed split step loads the legs: explosive first step
    this._burstUntil = extra < 0.03 ? this._reactAt + p.burstTime : -Infinity;
    this._incoming = true;
    this._planState = 'react';
    this._frozen = false;
    if (this._strokeOn && !this._hitDone) this._endStroke();
    this._cancelSolve();
    this._pendX = this.pose.position.x;
    this._pendBurst = this._burstUntil;
    this._pendIn = true;
    // the rest can wait a few frames, unless the read could start it off before then
    const read = serve ? 0 : ANTICIPATION.read * p.anticipation;
    if (this.spread && this._reactAt - read > t0 + AI_TUNING.spreadLead && this._burstKnown(serve)) return;
    this._readIncoming();
  }

  // A beginner's slowness to a short or a wide ball (H.slow) holds back a burst its legs would be in from
  // this frame on: a coarse flight says which it is (true: known; false: a ball near the net, look now).
  _burstKnown(serve) {
    const H = this.prof.human;
    if (!H || serve || this.cooperative || !(this._burstUntil > -Infinity)) return true;
    const st = this._predictor.sim.state; // (not flown yet: the ball at the hit)
    const F = flyFirstBounce(st.position, st.velocity, st.spin, _land);
    const z = zSign(this.side) * F.z;
    if (!F.landed || !(F.netClearance > 0.05) || !(z > 0)) return false;
    if (COURT.halfLength - z >= H.slow.depth || Math.abs(F.x - this._pendX) >= H.slow.wide) this._burstUntil = -Infinity;
    return true;
  }

  // The rest of _onIncoming: in or out, what it can read of it, this ball's draws.
  _readIncoming() {
    this._pendIn = false;
    const p = this.prof;
    const serve = this._predServe;
    const burst = this._burstUntil; // (a slide that ended since the hit has set its own)
    this._burstUntil = this._pendBurst;
    // the in/out judgement needs the first bounce: fly that far now
    const P = this._predictor;
    while (!P.done && P.sim.bounces === 0) P.advance(1);
    this._judgeIncoming(serve);
    if (p.anticipation > 0 && !serve) this._read();
    // a beginner is slow to a short or a wide ball (prof.human.slow): it
    // waits to see it, then goes
    const H = p.human;
    const jp = this._judge.position;
    if (H && !serve && !this.cooperative && this._judge.lands && jp) {
      const short = COURT.halfLength - zSign(this.side) * jp.z >= H.slow.depth;
      const wide = Math.abs(jp.x - this._pendX) >= H.slow.wide;
      if (short || wide) {
        this._reactAt += H.slow.delay;
        this._burstUntil = -Infinity;
      }
    }
    this._sliceBias = this.rng() < p.sliceRate ? p.sliceWish || 0.45 : 0;
    this._fhBias = this.rng() < p.runAround ? 0.3 : 0;
    this._approachRoll = this.rng();
    this._approach = false;
    this._approachDecided = false;
    if (burst !== this._pendBurst) this._burstUntil = Math.max(this._burstUntil, burst);
  }

  // Anticipation: a good player reads the reply from the striker's body,
  // racket and court position before the ball itself says where it goes
  // (experts start moving ~0.1 s earlier than novices; Williams et al.). The
  // read is the percentage reply: the open court when this player has been
  // pulled out wide, else cross-court from a corner and back through the
  // middle from the middle. A ball that goes there is picked up
  // ANTICIPATION.read x anticipation s sooner; one that goes the other way
  // (down the line from a corner) wrong-foots the player who leaned on the
  // read. A short ball (a drop shot, a mishit) is not read early. Pure
  // geometry of the real ball, no random draw: the rng stream is unchanged.
  _read() {
    const j = this._judge;
    if (!j.lands || !j.position || this._leave) return;
    const p = this.prof;
    const zs = zSign(this.side);
    if (COURT.halfLength - zs * j.position.z > ANTICIPATION.maxDepth) return;
    const hx = this._hitX;
    const lx = j.position.x;
    const mx = this._pendX;
    let k = 0;
    if (Math.abs(mx) > ANTICIPATION.wide) {
      // pulled out wide: the open court is where it will go
      if (Math.sign(lx) !== Math.sign(mx) || Math.abs(lx) < 1.0) k = -ANTICIPATION.read;
    } else if (Math.abs(hx) > ANTICIPATION.corner) {
      if (Math.sign(lx) !== Math.sign(hx) && Math.abs(lx) > 0.6) k = -ANTICIPATION.read;
      else if (Math.abs(lx) > 1.2) k = ANTICIPATION.wrong;
    } else if (Math.abs(lx) < 1.5) k = -ANTICIPATION.read;
    if (k === 0) return;
    const dt = k * p.anticipation;
    this._reactAt = Math.max(this.time, this._reactAt + dt);
    if (this._burstUntil > -Infinity) this._burstUntil += dt;
  }

  // Come in behind this ball? A short rally ball (judged to bounce at least
  // approachDepth inside the baseline) against an opponent who is back, and
  // the profile's netRush roll. The plan then prefers taking it early, inside
  // the court; the shot itself is chosen at the freeze (chooseIntent).
  _approachTest() {
    const p = this.prof;
    const j = this._judge;
    if (this._predServe || this.cooperative || this._leave || !j.lands || !j.position) return false;
    const zs = zSign(this.side);
    const depthIn = COURT.halfLength - zs * j.position.z;
    const oppDepth = -zs * this._oppPos.z;
    const myDepth = zs * this.pose.position.z;
    return depthIn >= p.approachDepth && oppDepth > COURT.serviceLine + 2 && myDepth > COURT.serviceLine + 1.5;
  }

  // A short rally ball (judged to bounce at least attackDepth inside the
  // baseline): one to step in to and attack (chooseIntent's 'short').
  _shortBall() {
    const j = this._judge;
    if (this.prof.stepIn <= 0 || this._predServe || this.cooperative || this.feeding || !j.lands || !j.position) return false;
    const depth = COURT.halfLength - zSign(this.side) * j.position.z;
    if (depth >= this.prof.attackDepth) return true;
    // a weak ball (prof.construct: slow, a little short of a short one) is
    // stepped in to as well (chooseIntent attacks it); ~15 % of its speed
    // off the bounce is gone by the contact
    const cs = this.prof.construct;
    if (!cs || depth < this.prof.attackDepth - cs.weakDepth) return false;
    const ev = this._pred.events;
    for (let i = 0; i < ev.length; i++) {
      if (ev[i].type !== 'bounce') continue;
      return 0.85 * kmh(ev[i].speedOut) < cs.weakKmh * this.prof.paceComfort;
    }
    return false;
  }

  _decideApproach() {
    this._approachDecided = true;
    this._approach = this._approachRoll < this.prof.netRush && this._approachTest();
  }

  _judgeIncoming(serve) {
    const p = this.prof;
    const service = serve ? { server: other(this.side), serveSide: this._serveSide } : null;
    judgeLanding(this._pred, this.side, service, this._judge);
    if (!this._judge.lands) this._leave = true;
    else {
      const perceived = this._judge.outBy - LINE_TOLERANCE + p.judgeSd * gauss(this.rng);
      // a practice partner keeps the rally going on balls that are just out
      this._leave = perceived > (this.cooperative ? Math.max(p.leaveMargin, COOPERATIVE.playOut) : p.leaveMargin);
    }
  }

  _replan(now, keepType) {
    this._settle(); // the whole prediction
    this.counters.planWork++;
    if (this._leave) {
      if (this._planState !== 'leave') this.counters.leaves++;
      this._planState = 'leave';
      return;
    }
    const me = this._me;
    me.opts.allowVolley = !this._predServe;
    me.opts.serveReturn = this._predServe;
    me.opts.sliceBias = this._sliceBias;
    me.opts.forehandBias = this._fhBias;
    if (!this._approachDecided) this._decideApproach();
    me.opts.approach = this._approach;
    me.opts.stepIn = this._shortBall() ? this.prof.stepIn : 0;
    me.burstLeft = Math.max(0, this._burstUntil - Math.max(now, this._reactAt));
    me.opts.rushing = this._netRush;
    me.opts.prepStart = this._reactAt - this._predT0;
    const oldType = this._plan.type;
    const lock = keepType && this._strokeOn && !this._hitDone;
    me.opts.onlyType = lock ? oldType : null;
    me.opts.prevFeet = lock && this._plan.valid ? _prevFeet.copy(this._plan.feet) : null;
    let pl = planIntercept(this._pred, now - this._predT0, Math.max(0, this._reactAt - now), me, this._plan);
    if (lock && !pl.valid) {
      me.opts.onlyType = null;
      me.opts.prevFeet = null;
      pl = planIntercept(this._pred, now - this._predT0, Math.max(0, this._reactAt - now), me, this._plan);
    }
    this.counters.plans++;
    if (!pl.valid) {
      this._planState = 'leave';
      return;
    }
    // an approach needs a ball taken inside the baseline, in balance
    // (closing pass: was vArr > 2.5, stretch > 0.2: nearly every approach was called off, and the CPU almost never came in)
    if (this._approach && (COURT.halfLength - zSign(this.side) * pl.feet.z < 0.3 || pl.vArr > APPROACH_OK.vArr || pl.stretch > APPROACH_OK.stretch || pl.volley)) this._approach = false;
    // (where the run to this ball set off: a slide ends only a long one)
    if (this._planState === 'react') this._runFrom.copy(this.pose.position);
    this._planState = pl.feasible ? 'go' : 'chase';
    const oldC = this._contactT;
    this._contactT = this._predT0 + pl.tRel;
    if (this._strokeOn && !this._hitDone) {
      if (pl.type !== oldType) this._beginStroke(now); // a different stroke: start it afresh
      else {
        this._stroke.contactPoint.copy(pl.ball);
        this._strokeYaw = pl.yaw;
        // (closing fixes) the same stroke with a new contact time: its drawn clock goes on without a jump
        // and catches up by the freeze (_strokeClock; a 60 ms jump snapped the off hand at 27 m/s)
        if (!this._frozen && Number.isFinite(oldC)) this._tLag += this._contactT - oldC;
      }
    }
  }

  // (closing fixes) The stroke's drawn time (pose.stroke.t): the true one (now - contact) plus what is
  // left of a re-plan's jump (_tLag), which shrinks linearly to 0 by the freeze (AI_TUNING.freezeLead
  // before the contact); the play itself (the freeze, the contact) runs on the true time. No allocation.
  _strokeClock(tTrue, dt) {
    const lag = this._tLag;
    if (lag === 0) return tTrue;
    const left = -AI_TUNING.freezeLead - tTrue;
    this._tLag = left > dt ? lag * (1 - dt / left) : 0;
    if (Math.abs(this._tLag) < 1e-6) this._tLag = 0;
    return tTrue + this._tLag;
  }

  _beginStroke(now) {
    const pl = this._plan;
    const s = this._stroke;
    this._cancelSolve();
    s.type = pl.type;
    s.contactPoint.copy(pl.ball);
    s.t = now - this._contactT;
    this._tLag = 0; // (closing fixes: a new stroke starts on its true clock)
    const full = -strokeStart(pl.type);
    this._strokeLate = Math.max(0, Math.min(1, (full - (this._contactT - now)) / STROKES[pl.type].windup));
    this._strokeYaw = pl.yaw;
    this._strokeOn = true;
    this._frozen = false;
    this._hitDone = false;
    // provisional look of the shot until it is chosen at the freeze
    s.swingDir.set(-pl.ball.x * 0.1, 0.12, -zSign(this.side)).normalize();
    s.topspin = pl.type === 'slice' ? -0.5 : 0.5;
    s.power = 0.6;
  }

  _endStroke() {
    this._cancelSolve();
    this._strokeOn = false;
    this._hitDone = false;
    this._frozen = false;
    this.pose.stroke = null;
  }

  _advanceStroke() {
    const now = this.time;
    const s = this._stroke;
    s.t = now - this._contactT;
    if (s.t >= strokeEnd(s.type)) this._endStroke();
  }

  // Stroke before contact: freeze, then hit on the contact frame.
  _updateStroke(ctx) {
    const now = this.time;
    const dt = this.dt;
    const s = this._stroke;
    const tTrue = now - this._contactT;
    s.t = this._strokeClock(tTrue, dt);
    if (!this._frozen && tTrue >= -AI_TUNING.freezeLead - 1e-9) {
      this._freeze(now, dt);
      this._tLag = 0;
      s.t = now - this._contactT;
    }
    if (now >= this._contactT - 0.5 * dt) {
      if (this._planState !== 'go' && this._planState !== 'chase') {
        this._hitDone = true;
        return null;
      }
      return this._rallyHit(now, ctx);
    }
    return null;
  }

  _freeze(now, dt) {
    const pl = this._plan;
    const k = Math.max(1, Math.round((this._contactT - now) / dt));
    this._contactT = now + k * dt;
    pl.tRel = this._contactT - this._predT0;
    sampleAt(this._pred, pl.tRel, pl.ball, pl.ballVel);
    contactPointFor(pl.type, _zero, pl.yaw, this.handed, 0, _r);
    pl.feet.set(pl.ball.x - _r.x, 0, pl.ball.z - _r.z);
    if (pl.lunge > 0) {
      // a planned lunge: the feet stop that far short of the spot
      const p = this.pose.position;
      const dx = pl.feet.x - p.x;
      const dz = pl.feet.z - p.z;
      const d = hypot2(dx, dz);
      const k = d > pl.lunge ? pl.lunge / d : 0;
      pl.feet.x -= dx * k;
      pl.feet.z -= dz * k;
    }
    pl.heightN = heightNorm(pl.type, pl.ball.y);
    this._stroke.contactPoint.copy(pl.ball);
    // (setStep: every so many-th ball is its own, evenly spread: no draw)
    this._ownBall = this.feeding && this._step > 0 && (this._stepAcc += this._step) >= 1;
    if (this._ownBall) this._stepAcc -= 1;
    this._fillSituation();
    chooseIntent(this._sit, this._intent);
    // solved over the next frames (update), finished at contact if need be
    this._startSolve(solveIntentSteps(this._intent, this._solveFrom.copy(pl.ball), this.surface, this._job.ctx));
    this._frozen = true;
  }

  // The nominal shot: a solve generator spread over frames (from =
  // this._solveFrom). Until it is ready the stroke shows the intent.
  _startSolve(gen) {
    this._job.start(gen);
    this._jobPending = true;
    this.counters.planWork++;
    this._presentIntent();
  }

  // Provisional look of the chosen shot while it is being solved: the swing
  // toward the intended target at the vacuum launch angle, the intended spin
  // and pace. The solved shot (_presentShot) replaces it a few frames later.
  _presentIntent() {
    const s = this._stroke;
    const it = this._intent;
    const f = this._solveFrom;
    const dx = it.target.x - f.x;
    const dz = it.target.z - f.z;
    const d = hypot2(dx, dz);
    if (d < 1e-6) return;
    const v = it.speed;
    const h = BALL.radius - f.y;
    const disc = v * v * v * v - GRAVITY * (GRAVITY * d * d + 2 * h * v * v);
    const el = disc >= 0 ? Math.atan((v * v - Math.sqrt(disc)) / (GRAVITY * d)) : 0.25;
    const ch = Math.cos(el);
    s.swingDir.set((dx / d) * ch, Math.sin(el), (dz / d) * ch);
    s.topspin = Math.max(-1, Math.min(1, rpm(it.topspin) / 3000));
    s.power = Math.max(0, Math.min(1, v / (Math.max(10, it.meanSpeed) * 1.3)));
  }

  _cancelSolve() {
    if (!this._jobPending) return;
    this._job.cancel();
    this._jobPending = false;
  }

  // The solve's answer is needed (or ready): finish it, show it on the stroke.
  _takeSolve() {
    if (!this._jobPending) return;
    this._job.finish();
    this._nominal = this._job.result;
    this._jobPending = false;
    this._presentShot();
  }

  _fillSituation() {
    const pl = this._plan;
    const s = this._sit;
    s.side = this.side;
    s.handed = this.handed;
    s.prof = this.prof;
    s.rng = this.rng;
    s.stroke = pl.type;
    s.contact = pl.ball;
    s.incomingKmh = kmh(pl.ballVel.length());
    const jb = this._judge.position;
    s.incomingDepth = !pl.volley && this._judge.lands && jb ? COURT.halfLength - Math.abs(jb.z) : 0;
    s.stretchFrac = pl.stretch / BODY.maxStretch;
    s.runFrac = pl.runFrac;
    s.lateFrac = this._strokeLate;
    s.heightN = pl.heightN;
    s.opp = this._oppPos;
    // the opponent's speed toward the net (> 0: coming in)
    s.oppIn = zSign(this.side) * this._oppVz;
    s.approach = this._approach;
    s.rushing = this._netRush;
    s.oppHanded = this.opponentHanded;
    s.serveReturn = this._predServe;
    s.serveNumber = this._serveNumber;
    s.cooperative = this.cooperative;
    s.feeding = this.feeding && !this._ownBall && !this.cooperative;
    s.feedPace = this._feedPace || 1; // (the coach's, setFeedPace)
    const opens = this._opens;
    s.relief = opens ? Math.max(this._relief, this._opening.ease) : this._relief;
    s.room = opens ? this._opening.room : 0;
    s.long = this._long;
    s.longK = this._longK;
  }

  // Show the chosen shot on the stroke (swing direction, spin, power).
  _presentShot() {
    const s = this._stroke;
    const n = this._nominal;
    s.swingDir.copy(n.velocity).normalize();
    spinComponents(n.velocity, n.spin, _sc);
    s.topspin = Math.max(-1, Math.min(1, rpm(_sc.topspin) / 3000));
    s.power = Math.max(0, Math.min(1, n.speed / (Math.max(10, this._intent.meanSpeed) * 1.3)));
  }

  // The contact frame of a rally stroke.
  _rallyHit(now, ctx) {
    const s = this._stroke;
    const pose = this.pose;
    const p = this.prof;
    this._hitDone = true;
    if (!ctx.ball || ctx.ballLive === false) return this._miss('no-ball');
    const B = ctx.ball.position;
    const off = B.distanceTo(s.contactPoint);
    if (off > AI_TUNING.hitTolerance) return this._miss('off-plan');
    contactPointFor(s.type, pose.position, pose.yaw, this.handed, B.y, _r);
    const reach = hypot2(_r.x - B.x, _r.z - B.z);
    // (a full stretch needs time to move: intercept.stretchLimit)
    let rMax = this._reachMax > BODY.maxStretch ? stretchLimit(this.prof.reach, this._contactT - this._reactAt) : BODY.maxStretch;
    if (s.type === 'overhead' && rMax > OVERHEAD_REACH) rMax = OVERHEAD_REACH;
    if (reach > rMax) return this._miss('out-of-reach');
    const c = BODY.contact[s.type];
    if (B.y < c.minY - 0.1 || B.y > c.maxY + 0.15) return this._miss('height');

    const it = this._intent;
    this._takeSolve();
    let nom = this._nominal;
    if (B.distanceTo(nom.position) > 0.03) {
      nom = solveIntent(it, B, this.surface);
      this.counters.planWork++;
    }
    const pr = this._pr;
    // (beyond 1: a full stretch, see pressureOf)
    pr.stretchFrac = reach / BODY.maxStretch;
    // moving at contact: adjustment steps are free, real running costs
    const vNow = pose.velocity.length();
    pr.runFrac = Math.max(0, Math.min(1, (vNow - 1.2) / (0.7 * p.maxSpeed - 1.2)));
    // (clay: braking into the ball - in a slide or, since round 6 made the
    // slide only the end of a long sprint, in small steps on the loose
    // surface - is played from a balanced, low base, as the planner counts
    // it: intercept slideShare)
    if (p.slide) pr.runFrac *= 1 - (1 - p.slide.press) * slideShare(p.slide, vNow);
    pr.lateFrac = this._strokeLate;
    pr.heightN = heightNorm(s.type, B.y);
    pr.incomingKmh = kmh(ctx.ball.velocity.length());
    pr.volley = s.type === 'forehandVolley' || s.type === 'backhandVolley';
    pr.ret = this._predServe;
    // (a practice or feeding ball goes for nothing: none of the ambition)
    const coop = this.cooperative || this._feedHit;
    const feeds = this.feeding && !this._ownBall;
    const plays = !coop && !feeds;
    // (a lob or a drop shot is a touch shot: its pace is whatever carries it
    // there, not ambition; a volley or a smash is aimed at the open court,
    // not a line - their pressure is their own)
    const touch = it.kind === 'lob' || it.kind === 'drop';
    pr.meanSpeed = Math.max(10, it.meanSpeed);
    pr.speed = touch || !plays ? 0 : pr.meanSpeed * it.boost;
    pr.margin = pr.volley || s.type === 'overhead' || !plays ? 9 : it.margin;
    // what the shot goes for beyond the pace and the line (shotMaker
    // AMBITION; round 6): the change of direction - the angle between the
    // ball sent back the way it came and this one -, a ball taken on the
    // rise, an attack off a low ball
    const vi = ctx.ball.velocity;
    const vo = nom.velocity;
    const dot = -(vi.x * vo.x + vi.z * vo.z);
    const crs = -(vi.x * vo.z - vi.z * vo.x);
    const turn = Math.abs(Math.atan2(crs, dot)) / DEG;
    // (only a ball sent down the line - toward the hitter's own side of the
    // court from out wide - counts: back across the court, the long
    // diagonal over the low middle of the net, is the safe reply)
    const dl = Math.abs(B.x) > DIR_CHANGE.wide && vo.x * B.x > 0;
    pr.dirChange = !plays || !dl || pr.volley || s.type === 'overhead' ? 0 : Math.max(0, Math.min(1.5, (turn - DIR_CHANGE.from) / DIR_CHANGE.span));
    pr.rise = !plays || pr.volley || s.type === 'overhead' || vi.y <= RISE_VY[0] ? 0 : Math.min(1, (vi.y - RISE_VY[0]) / (RISE_VY[1] - RISE_VY[0]));
    const atk = it.kind === 'attack' || it.kind === 'approach' || it.kind === 'pass';
    pr.lowAttack = atk && B.y < LOW_ATTACK.y ? Math.min(1, (LOW_ATTACK.y - B.y) / LOW_ATTACK.span) : 0;
    const pressure = pressureOf(p, pr) + it.press;
    this._feedHit = false;
    const gain = coop ? COOPERATIVE.pressureGain : p.pressureGain;
    const mult = (1 + gain * pressure) * (coop ? COOPERATIVE.errScale : feeds ? FEEDING.errScale : 1);
    const sd = this._sd;
    // (club and up, playing to win: pressure spreads the length of the ball
    // more than its line - prof.errSplit)
    const es = coop || feeds ? null : p.errSplit;
    sd.dir = p.err.dir * (es ? 1 + gain * (es.dir * pressure + (es.aim || 0) * aimOf(pr)) : mult);
    sd.elev = p.err.elev * (es ? 1 + gain * es.elev * pressure : mult);
    sd.speed = p.err.speed * (es ? 1 + gain * es.speed * pressure : mult);
    sd.spin = p.err.spin * mult;
    if (feeds) {
      // (feel pass: FEEDING.steady; 1 but on Light)
      sd.dir *= this._steady;
      sd.elev *= this._steady;
      sd.speed *= this._steady;
    } else if ((this._relief !== 0 || this._opens) && !coop) {
      // (feel pass) easing off for a player who is losing: it misses more (profiles.js RELIEF.err)
      const k = (1 + (this._relief > 0 ? RELIEF.err : RELIEF.digErr) * this._relief) * (this._opens ? this._opening.err : 1);
      sd.dir *= k;
      sd.elev *= k;
      sd.speed *= k;
    }
    if (this._long !== null && !coop && !feeds) {
      const k = 1 + this._long.err * this._longK;
      sd.dir *= k;
      sd.elev *= k;
      sd.speed *= k;
    }
    // a late swing pushes the forehand toward the hitting side, the backhand away
    const bias = (this._strokeLate * (pr.ret ? 3.5 : 7) + pr.runFrac * 2) * DEG * (isForehandSide(s.type) ? 1 : -1) * (coop ? 0.2 : 1);
    hittingSideOf(pose.yaw, this.handed, _hs);
    const a = this._hitAction;
    executeShot(nom, sd, bias, _hs, this.rng, a.velocity, a.spin);
    // the Beginner's own errors (prof.human): the balls that undo beginners
    this._rallyHits++;
    // (feeding a person who plays with help: its first two rally balls - the
    // rally's shots 2-5 - are the cooperative feed, reliable: fewer frame hits
    // (FEEDING.calm; the draws stay in their place in the stream)
    const calm = feeds && this._rallyHits <= FEEDING.calm.hits;
    const hum = p.human && !coop && !this._predServe ? this._humanError(B, pr.incomingKmh, a, calm) : 0;
    // now and then the ball comes off the frame - more often under pressure
    const pMis = coop ? 0 : p.mishit * (1 + 1.5 * pressure) * (calm ? FEEDING.calm.mishit : 1) * (this.feeding ? this._steady : 1);
    const mis = this.rng() < pMis || hum === 2;
    if (mis) mishit(a.velocity, a.spin, this.rng);
    this._fillHit(a, B, s.type, false, pressure + (mis ? 1.5 : 0) + (hum === 1 ? 0.6 : 0), nom);
    this.lastHit.mishit = mis;
    this.lastHit.human = hum;
    this.lastHit.forcing = pressure - ambitionOf(pr);
    this.lastHit.reachError = reach;
    this.lastHit.contactError = off;
    this._incoming = false;
    this._planState = 'none';
    this._netRush = it.netRush;
    this._approachShot = it.kind === 'approach'; // (closing fixes: judged on its landing, _finishOwnShot)
    // an approach shot is hit moving forward: only the follow-through's
    // first moment before running in (by then the own shot's prediction,
    // which the net position needs, is normally flown: see the header)
    this._recoverAt = now + (this._netRush ? AI_TUNING.approachGo : p.recoverDelay);
    return a;
  }

  // A beginner's error on exactly the balls that undo beginners (prof.human;
  // one draw per hit, in its place in the rng stream): a short, low ball
  // netted; a slow, high floater sailed long; a sitter - slow, at a
  // comfortable height, in the court - overhit long or mis-hit off the
  // frame. Adjusts the launch in `a`. Returns 0 none, 1 netted / long,
  // 2 a frame mis-hit (the caller applies it).
  _humanError(B, kmhIn, a, calm = false) {
    const H = this.prof.human;
    const depth = this._sit.incomingDepth;
    let pE = 0;
    let kind = 0; // 1 net, 2 long, 3 sitter
    let ease = false; // (FEEDING.ease)
    if (depth >= H.short.depth && B.y < H.short.y) {
      pE = H.short.p;
      kind = 1;
    } else if (this._launchKmh < H.soft && kmhIn < H.floater.kmh && B.y > H.floater.y) {
      pE = H.floater.p;
      kind = 2;
    } else if (this._launchKmh < H.soft && kmhIn < H.sitter.kmh && depth >= H.sitter.depth && B.y > H.sitter.y[0] && B.y < H.sitter.y[1]) {
      pE = H.sitter.p;
      kind = 3;
    }
    // (and more of them the longer the rally: impatience against a player
    // who sends everything back)
    const n = this._rallyHits - H.impatience.from;
    if (n > 0) pE *= 1 + H.impatience.per * n;
    if (calm) pE *= FEEDING.calm.human;
    const own = Math.max(this._feedEase, this._relief * RELIEF.miss) * (calm ? FEEDING.calmEase : 1);
    if (own > pE) {
      pE = own;
      kind = B.y < 0.9 ? 1 : 2;
      ease = true;
    }
    const u = this.rng();
    this.lastHit.humanKind = 0;
    if (u >= pE) return 0;
    this.lastHit.humanKind = kind;
    // (a sitter: half overhit long, half off the frame)
    if (kind === 3 && u < 0.5 * pE) return 2;
    if (ease) {
      const m = kind === 1 ? FEEDING.easeMiss.net : FEEDING.easeMiss.long;
      tilt(a.velocity, m[0], m[1]);
      return 1;
    }
    tilt(a.velocity, kind === 1 ? -H.short.elev : H.floater.elev, kind === 1 ? H.short.speed : H.floater.speed);
    return 1;
  }

  _fillHit(a, B, stroke, serve, pressure, nom) {
    a.position.copy(B);
    a.stroke = stroke;
    a.serve = serve;
    a.speed = a.velocity.length();
    a.quality = qualityOf(pressure);
    a.region = a.quality > 0.66 ? 'sweet' : a.quality > 0.3 ? 'strings' : 'frame';
    const h = this.lastHit;
    h.time = this.time;
    h.stroke = stroke;
    h.kind = this._intent.kind;
    h.pressure = pressure;
    h.forcing = pressure;
    h.quality = a.quality;
    h.speedKmh = kmh(a.speed);
    spinComponents(a.velocity, a.spin, _sc);
    h.spinRpm = rpm(_sc.topspin);
    h.fallback = nom.fallback || 0;
    h.intendedTarget.copy(this._intent.target);
    h.stretch = this._plan.stretch;
    h.reachError = 0;
    h.contactError = 0;
    this.counters.hits++;
    this._exert = Math.min(1, this._exert + EXERTION.hit);
  }

  _miss(reason) {
    this.lastMiss = reason;
    this.counters.misses++;
    this._planState = 'missed';
    return null;
  }

  // The prediction must match the real ball; if not (net cord, an unreported
  // racket touch), predict again from the live ball and re-plan.
  _sync(ctx) {
    const now = this.time;
    // every other frame is plenty (a net cord is caught within ~25 ms)
    if ((this._frame & 1) === 1) return;
    const tRel = now - this._predT0;
    if (tRel < 0) return;
    this._ensurePredTo(tRel); // (the prediction may still be in flight)
    if (tRel > this._pred.duration) return;
    SAMPLE_T[0] = tRel;
    sampleAtBuffered(this._pred, _p, null);
    if (_p.distanceTo(ctx.ball.position) <= AI_TUNING.resyncTolerance) return;
    if (now - this._lastResync < 0.1) return; // a ball the game holds still / teleports: don't re-predict every frame
    this._lastResync = now;
    this.counters.resyncs++;
    this.counters.planWork++;
    this._settle(); // the old prediction's pending work first
    this._predictFrom(ctx.ball, now);
    this._settle(); // rare (net cord): the new one is needed whole, now
    if (this._incoming) {
      this._judgeIncoming(this._predServe);
      const soon = this._strokeOn && !this._hitDone && this._contactT - now < 0.12;
      if (!soon && (this._planState === 'go' || this._planState === 'chase' || this._planState === 'leave')) {
        this._frozen = false;
        this._cancelSolve();
        this._replan(now, false);
      }
    } else if (this._predBy === this.side) {
      const t = estimateOpponentContact(this._pred, this._oppPos, other(this.side), this._oppContact);
      if (t > 0) this._oppContactT = now + t;
      this._computeBase(this._netRush ? 0 : gauss(this.rng));
    }
  }

  // After this player's shot: hop when the ball is about to reach the
  // opponent's contact zone (about 0.4 m in front of them), so the landing
  // coincides with their contact - a human may step in, volley or wait.
  _watchReply(ctx) {
    const now = this.time;
    const b = ctx.ball;
    if (!b) return;
    const zo = -zSign(this.side);
    const vz = b.velocity.z * zo;
    if (vz <= 0.5) return; // not travelling toward the opponent
    const zc = zo * this._oppPos.z - 0.4; // their contact plane, distance from the net
    const tz = (zc - zo * b.position.z) / vz;
    if (tz <= AI_TUNING.splitLead + this._splitJitter) {
      this._splitStart = now;
      this._splitArmed = false;
    }
  }

  // Receiver: time the split step off the server's toss.
  _watchToss(ctx) {
    const now = this.time;
    if (this._tossWatched || !ctx.ball || ctx.phase !== 'serve') return;
    const b = ctx.ball;
    const opp = this._oppPos;
    if (b.position.y < 1.8 || b.velocity.y >= 0) return;
    if (hypot2(b.position.x - opp.x, b.position.z - opp.z) > 2.5) return;
    const h = b.position.y - 2.7;
    const vy = b.velocity.y;
    const tFall = h <= 0 ? 0 : (vy + Math.sqrt(vy * vy + 2 * GRAVITY * h)) / GRAVITY;
    const sp = this.prof.split;
    if (tFall <= AI_TUNING.splitLead - sp.bias) {
      this._tossWatched = true;
      if (this.rng() < sp.prob) this._splitStart = now;
    }
  }

  _resetRally() {
    this._cancelSolve();
    this._rallyHits = 0;
    this._incoming = false;
    this._planState = 'none';
    this._leave = false;
    if (this._strokeOn) this._endStroke();
    this.pose.stroke = null;
    this._splitStart = null;
    this._splitArmed = false;
    this._netRush = false;
    this._approach = false;
    this._hasPred = false;
    this._feedStage = 'none';
    this._serveStage = 'none';
    this._tossed = false;
    this._oppContactT = Infinity;
    this._landingUntil = -Infinity;
    this._slideT = -1;
    this.pose.slide = -1;
  }

  // Clay: is the player sliding? (SLIDE; after steer(), with the velocity
  // before it in _pvx / _pvz). Only in a rally: a slide is the brake of a
  // run to the ball or of a recovery.
  _updateSlide() {
    const pose = this.pose;
    const v = pose.velocity;
    const dt = this.dt;
    const vx0 = this._pvx;
    const vz0 = this._pvz;
    const s0 = Math.sqrt(vx0 * vx0 + vz0 * vz0);
    // acceleration along the way it was going (< 0: braking)
    const aPar = s0 > 1e-3 ? ((v.x - vx0) * vx0 + (v.z - vz0) * vz0) / (s0 * dt) : 0;
    if (this._slideT < 0) {
      const run = this._incoming && (this._planState === 'go' || this._planState === 'chase');
      const p = pose.position;
      const far = run && (p.x - this._runFrom.x) * (p.x - this._runFrom.x) + (p.z - this._runFrom.z) * (p.z - this._runFrom.z) >= SLIDE.dist * SLIDE.dist;
      if (this.mode === 'rally' && far && s0 > SLIDE.from && aPar < -SLIDE.brake) {
        this._slideT = 0;
        this.slides++;
      }
    } else {
      this._slideT += dt;
      const sp = Math.sqrt(v.x * v.x + v.z * v.z);
      if (sp < SLIDE.stop || aPar > SLIDE.release || this.mode !== 'rally' || this._slideT > SLIDE.maxT) {
        // out of the slide: the loaded leg pushes off
        if (this._slideT >= SLIDE.minPush && this.mode === 'rally') this._burstUntil = Math.max(this._burstUntil, this.time + this.prof.slide.push);
        this._slideT = -1;
      }
    }
    pose.slide = this._slideT;
  }

  // --- facing and pose --------------------------------------------------------------------
  _headingYaw() {
    const v = this.pose.velocity;
    return hypot2(v.x, v.z) > 0.3 ? Math.atan2(v.x, v.z) : this.pose.yaw;
  }

  _turn(ctx) {
    const dt = this.dt;
    // (angle maths inline: helpers returning numbers box them when V8 does
    // not inline the call, and this runs every frame)
    const pose = this.pose;
    const v = pose.velocity;
    const speed = Math.sqrt(v.x * v.x + v.z * v.z);
    let goal;
    const planned = this._incoming && (this._planState === 'go' || this._planState === 'chase');
    if (this._strokeOn && !(this._hitDone && planned)) goal = this._strokeYaw;
    else if (planned) goal = this._plan.yaw;
    else if (this.mode === 'serve' || this.mode === 'feed') goal = this._yawGoal;
    else if (this.mode === 'over' && speed > 0.6) goal = Math.atan2(v.x, v.z);
    else {
      const n = this._netYaw;
      const p = pose.position;
      const look = ctx.ball ? ctx.ball.position : this._oppPos;
      const a = Math.atan2(look.x - p.x, look.z - p.z) - n;
      let d = Math.atan2(Math.sin(a), Math.cos(a));
      // a ball behind the player (just passed): keep facing the net
      if (d > 2 || d < -2) d = 0;
      goal = n + Math.max(-0.7, Math.min(0.7, 0.7 * d));
      if (this._receiving && !this._incoming && speed > 0.8 && this.mode === 'rally') {
        const dx = this._base.x - p.x;
        const dz = this._base.z - p.z;
        if (dx * dx + dz * dz > 2.25) goal = Math.atan2(v.x, v.z);
      }
    }
    const lim = AI_TUNING.yawRate * dt;
    const e = goal - pose.yaw;
    const d = Math.max(-lim, Math.min(lim, Math.atan2(Math.sin(e), Math.cos(e))));
    const y = pose.yaw + d;
    pose.yaw = Math.atan2(Math.sin(y), Math.cos(y));
  }

  _finishPose(ctx) {
    const now = this.time;
    const pose = this.pose;
    const ss = this._splitStart;
    pose.splitStep = ss !== null && now - ss >= 0 && now - ss <= AI_TUNING.splitShow ? now - ss : null;
    if (ctx.ball && !pose.ballInHand) pose.lookAt.copy(ctx.ball.position);
    else pose.lookAt.set(this._oppPos.x, 1.4, this._oppPos.z);
    pose.stroke = this._strokeOn ? this._stroke : null;
    const speed = hypot2(pose.velocity.x, pose.velocity.z);
    let action;
    if (this.mode === 'over') action = now < this._overUntil ? this._overAction : speed > 0.3 ? 'walk' : 'idle';
    else if (this.mode === 'serve') action = this._serveStage === 'walk' && speed > 0.3 ? 'walk' : 'serve';
    else if (this._strokeOn) action = this._stroke.type === 'serve' ? 'serve' : 'stroke';
    else if (this.mode === 'feed') action = this._feedStage === 'walk' && speed > 0.3 ? 'walk' : 'ready';
    else if (this.mode === 'idle') action = speed > 0.3 ? 'walk' : 'idle';
    else if (this._receiving && !this._incoming && speed > 0.5 && speed <= this.prof.walkSpeed * 1.7) action = 'walk';
    else action = speed > 0.35 ? 'move' : 'ready';
    pose.action = action;
  }
}
