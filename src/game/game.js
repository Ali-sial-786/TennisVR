// TennisGame: the whole game as plain logic. No DOM, no rendering: it runs
// the same in the headset, in the desktop exhibition and in Node tests.
//
// It owns the ball simulator, a referee per serve attempt, the match score,
// the far-side AI (plus a near-side AI in the exhibition), and the human's
// racket rig and serve toss. Each frame the shell passes the human's WORLD
// poses (head, racket-hand grip, off-hand grip) and the game:
//   1. moves the racket rig (filtered pose, velocities incl. locomotion),
//   2. sweeps the racket against the ball over the frame (ball state at the
//      start of the frame), steps the ball to the contact, resolves the
//      impact and flies the rest of the frame,
//   3. hands the ball's bounces / net / wall / rest events to the referee,
//   4. updates the AI(s) and applies their toss / hit actions,
//   5. runs the point state machine:
//        setup -> ready -> (toss <-> ready) -> live -> pointOver -> ... -> matchOver
// Everything the presenter or a test needs to know arrives as plain event
// objects in `game.events` (the consumer clears it) plus a few read-only
// fields (ball, poses, board). Locomotion stays in the shell, because it moves
// the XR rig; the game only publishes `playerBounds` (where the head may be)
// and `spawnRequest` (where the shell should put the head between points).
//
// The steady state allocates nothing: events are created only when something
// happens (a hit, a bounce, a call), never per frame.
//
// Play style (opts.assist: 'easy' | 'full' | 'light' | 'off',
// src/game/assist.js): with help on, the human's racket is swept with the
// contact assist, every human contact gets the aim / serve assist, the toss
// follows the level, the Beginner feeds a human (AIPlayer.setFeeding) and
// `landing` predicts where the opponent's ball will bounce, a little each
// frame, for the court ring.
// 'off' (the default here; the settings default is 'easy') touches none of
// it: what is guaranteed is that seeded 'off' runs (and AI vs AI) hash the
// same across Play-style code changes, to the values pinned in
// test/assist.test.js (re-pinned only when the game itself is meant to
// change, e.g. round 4's contact-time fix; the history is in that test).
//
// Easy ('easy', docs/dev/reports/easy-mode.md): the human's contact is the
// swing-to-hit zone (src/game/easyHit.js: a ball within reach of a swinging
// racket arm is hit at the closest approach, taken from where it is; a touch
// without a swing is bunted back), every shot is the assisted launch, the
// serve toss hangs (_advanceBall: up to the ideal spot, then it floats down
// slowly; not hit, it goes back to the hand), and the landing prediction
// runs on to the second bounce to give `comfort`: where your head should be
// for the ball to pass ~0.55 m to your racket side between knee and chest
// height (HumanShell's Auto-move takes you there; wantComfort).
import * as THREE from 'three';
import { NEAR, FAR, other, zSign, COURT, SURFACES, kmh, rpm } from '../core/constants.js';
import { BallSim } from '../physics/ballSim.js';
import { spinComponents } from '../physics/flight.js';
import { Referee, isIn, serviceBox, LINE_TOLERANCE } from './referee.js';
import { MatchScore, formatId } from './score.js';
import { RacketRig } from '../racket/racketRig.js';
import { sweepBall, sweepBallAssisted, resolveImpact, impactHaptics } from '../racket/racketPhysics.js';
import { assistLevel, assistConfig, sweepOptions, adjustContact, assistShot, makeAssistOut, serveKind, contactAboveEyes, easyVs, ownShare, SERVE_HELP } from './assist.js';
import { Predictor, makePrediction, sampleAt, sampleAtBuffered, SAMPLE_T } from '../physics/ballSim.js';
import { faceRoll } from '../player/racketSetup.js';
import { EasyHit, FUTURE_T, MissTracker, TimingProbe, TossReach } from './easyHit.js';
import { SWEET_SPOT_Y } from '../racket/racketSpec.js';
import { ServeToss } from '../player/serveToss.js';
import { defaultBounds, sReach } from '../player/locomotion.js';
import { createOpponent } from './opponent.js';
import { LineReview } from './review.js';
import { diag } from './diag.js';
import { hitGrade } from './hitGrade.js';
import { Coach, COACH } from './coach.js';
import { Drill, DRILL, drillAssistCfg } from './drill.js';
import { EASY_OPPONENT, ASSISTED_OPPONENT, LIGHT_OPPONENT, OPENING, LONG_RALLY, FEEDING } from '../ai/profiles.js';

// (closing pass) the CPU's early start to its serve (_earlyServe): s before the pause after a point ends,
// and the latest it waits for its own reaction to finish
export const EARLY_SERVE = Object.freeze({ from: 2.2, cut: 1.8 });

// (closing fixes) The serve gate: with a person in a match, the CPU starts its
// serve motion only once that person can see it coming. The game is headless,
// so the front end says what holds it, each frame (holdServe): the HumanShell
// (the spawn's fade clear less than fadeClear s; an Auto-move carry, blink or
// drift still going) and the Presenter (a card the player reads: the match,
// intro, set-break and tournament cards, the lesson panel; not a notice; the menu, a pause or
// a held panel gone less than menuClear s; the score's caption up less than
// caption s, or, when no caption is shown for this serve, serveReady less than
// noCaption s ago). Its walk to the stance and its routine run on meanwhile
// (_earlyServe): only the motion waits. Never longer than `cap` s of holding
// a serve (then it serves). Off unless a front end turns it on (serveGate.on:
// main.js in a headset, test/helpers/population.js): headless runs, the
// pinned fingerprints and AI vs AI are untouched.
export const SERVE_GATE = Object.freeze({ cap: 6, fadeClear: 1.0, menuClear: 1.0, caption: 1.6, noCaption: 2.0 });
export const SERVE_HOLD = Object.freeze({ fade: 1, move: 2, card: 4, menu: 8, caption: 16 });

export const GAME = Object.freeze({
  maxDt: 1 / 30, // a longer frame is clamped (slow motion beats tunnelling)
  hitCooldown: 0.1, // s between two racket contacts
  pointOver: 2.6, // s from the decision to the next point
  gameOver: 4.0, // ... after a game
  setBreak: 8.0, // ... after a set that is not the last, with a person playing (the set-break card; A / X skips it)
  faultPause: 1.5, // s before the second serve
  letPause: 1.5,
  exhibitionRestart: 10, // s after match point before the exhibition starts again
  aiServeDelay: 1.2, // s after the human is in place before the AI may serve (AI vs AI: aiServeDelayVsHuman with a person)
  aiServeDelayVsHuman: 0.5, // (closing pass) ... with a person receiving: the serve routine ran in the pause before (_earlyServe)
  tossTimeout: 4, // s: a toss nobody hit goes back to the hand
  tossBounceHold: 0.45, // s the dropped toss is left bouncing before it returns
  feedDelay: 1.5, // s after a dead ball before the practice partner feeds again
  callDelay: 1.0, // s after the point before the umpire calls the score
  serveHeadX: 1.0,
  serveHeadZ: COURT.halfLength + 0.45,
  receiveHeadX: 3.0,
  receiveHeadZ: COURT.halfLength + 1.0,
  rallyHeadZ: COURT.halfLength + 1.0,
  serveMinZ: COURT.halfLength + 0.15, // the foot-fault rule made physical
  serveMinX: 0.1,
  serveMaxX: 4.6,
  closeCall: 0.12, // m: a bounce this close to a line is a close call
});

const SKILL_LABEL = { rookie: 'Beginner', club: 'Club', pro: 'Pro', legend: 'Legend' }; // 'rookie' is shown as Beginner
const EXHIBITION_NAMES = Object.freeze({ near: 'HALVORSEN', far: 'OKAFOR' });

// Who you play. The CPU opponent is a fictional player per level, named
// like the exhibition's players (one surname, no real player's), shown with
// the level where there is room: boards 'MORETTI' with a small 'PRO' tag,
// menus 'Pro · Moretti'. You are 'YOU' on the boards, and the umpire
// addresses you as a chair umpire would a player with no name: "Game to
// you", "Your advantage" (score.callText). docs/dev/reports/audio.md has the
// whole scheme.
export const OPPONENTS = Object.freeze({ rookie: 'Pemberton', club: 'Adeyemi', pro: 'Moretti', legend: 'Sandoval' });

export function opponentName(level) {
  return OPPONENTS[level] || OPPONENTS.club;
}

export function levelLabel(level) {
  return SKILL_LABEL[level] || SKILL_LABEL.club;
}

// Board names ({near, far, levels: {near, far}}: capitals, level tags) and
// umpire names ({near, far, you}: 'you' names the human's side) for a game.
export function playerNames({ nearIsHuman = true, difficulty = 'club', names = null } = {}) {
  if (names) {
    const cap = (x) => String(x || '').charAt(0).toUpperCase() + String(x || '').slice(1).toLowerCase();
    return { board: names, voice: { near: cap(names.near), far: cap(names.far), you: nearIsHuman ? NEAR : null } };
  }
  if (!nearIsHuman) return { board: { ...EXHIBITION_NAMES }, voice: { near: 'Halvorsen', far: 'Okafor', you: null } };
  const far = opponentName(difficulty);
  return {
    board: { near: 'YOU', far: far.toUpperCase(), levels: { near: '', far: levelLabel(difficulty).toUpperCase() } },
    voice: { near: 'You', far, you: NEAR },
  };
}

// Small, fast, seedable PRNG (mulberry32) so tests and ?seed= runs repeat.
export function makeRng(seed = 1) {
  let a = seed >>> 0 || 1;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Signed distance (m) of a bounce inside the relevant lines: > 0 in, < 0 out.
// Mirrors referee.isIn (lines are in, plus LINE_TOLERANCE).
export function lineMargin(position, opts = {}) {
  const t = LINE_TOLERANCE;
  const x = position.x;
  const z = position.z;
  if (opts.service) {
    const b = serviceBox(opts.service.server, opts.service.serveSide);
    const zIn = b.zMax === 0 ? Math.min(-z, z - (b.zMin - t)) : Math.min(z, b.zMax + t - z);
    return Math.min(x - (b.xMin - t), b.xMax + t - x, zIn);
  }
  const mx = COURT.singlesHalf + t - Math.abs(x);
  const mz = COURT.halfLength + t - Math.abs(z);
  let m = Math.min(mx, mz);
  if (opts.side) m = Math.min(m, zSign(opts.side) * z);
  return m;
}

const ZERO = new THREE.Vector3();
const NO_BUTTONS = Object.freeze({ trigger: 0, squeeze: 0 });
const FORWARD = new THREE.Vector3(0, 0, -1);
const _acc = new THREE.Vector3();
const _rv = new THREE.Vector3();
const _spinOut = { topspin: 0, sidespin: 0, gyro: 0 };
const _sweepOpts = {};
const _aimIn = { from: null, velocity: null, spin: null, head: new THREE.Vector3(), clean: false, serve: null, volley: false, inSpeed: 0, look: null, spread: 0, bunt: false, own: 0, ownErrs: false, opponentX: NaN, opponentZ: NaN };
const _serveInfo = { server: NEAR, serveSide: 'deuce', second: false };
const VOLLEY_Z = COURT.serviceLine + 1.5; // a contact before the bounce this close to the net is a volley (the Play style's volley)
const _assistOut = makeAssistOut();

// The ball machine's round is over: what the board says until you choose (A / X, or the menu).
export const DRILL_AGAIN = 'A / X: another round · B / Y › Match › Pattern'; // (round 8 integration: the menu path as the menu has it)

// Approach + volley with you still back (drill.js volleyFrom): an instruction, then another approach ball.
export const MOVE_UP = Object.freeze({ text: 'Move up to the net', sub: 'Then volley the next ball before it bounces' });

// Your serve, still waiting (round 5b; _humanToss): after `after` s with the
// ball in your hand and nothing tossed, one line says what to press, again
// every `every` s; and with no ball hand the toss starts `fromSide` m to
// your off side of the eyes, `fromBelow` m below them, `fromFront` m in front.
export const TOSS_PROMPT = Object.freeze({
  after: 8,
  every: 8,
  seconds: 4,
  easy: 'To serve: pull either trigger (your index finger)',
  sim: 'To serve: hold the ball-hand trigger, lift, let go',
  fromSide: 0.22,
  fromBelow: 0.45,
  fromFront: 0.3,
});
const _tossProbe = new THREE.Vector3();
const _mv = new THREE.Vector3();
const _mr = new THREE.Vector3();
const _ob = new THREE.Vector3();
// the miss tracker off Easy: a "swing" (m/s) and the head's reach (m)
const MISS_SWING = 1.0;
const MISS_HEAD_R = 0.15;
// your contact, by kind (the session report): Easy's zone / early / late /
// block / touch (the bunt); off Easy every contact is a touch
function countContact(a, easy, carried) {
  if (carried) diag.count('contact.carried');
  if (!easy || !a || a.bunt) diag.count('contact.touch');
  else if (a.block) diag.count('contact.block');
  else if (a.shift < 0) diag.count('contact.late');
  else if (a.shift > 0) diag.count('contact.early');
  else diag.count('contact.zone');
}
// a press that tossed nothing (the session report)
function tossBlocked(why) {
  diag.count('toss.blocked');
  diag.set('toss.blockedWhy', why);
}

// The landing prediction for the court ring: sample intervals flown per frame
// (1/60 s of flight each, ~8 ball sub-steps): a 1.5 s flight is ready in about
// 5 frames, never one big prediction on the opponent's hit frame.
export const LANDING_BUDGET = 20;

// Where a ball is comfortable to hit (Easy's Auto-move, game.comfort): after
// the bounce, between knee and chest height (ideally idealY), passing `side`
// m to your racket-hand side and `ahead` m in front of your head; of those
// points, the one you need carrying the least to, in time (Auto-move's
// S-curve carry after `react` s: at most `speed` m/s, `accel` m/s^2, `jerk` m/s^3,
// stopping `slack` m short; round 5b).
// (round 8) Is a ball state finite (position, velocity, spin)?
const finiteBall = (st) => Number.isFinite(st.position.x + st.position.y + st.position.z + st.velocity.x + st.velocity.y + st.velocity.z + st.spin.x + st.spin.y + st.spin.z);
// (round 9 final) the coach's edge coming on (coach.js): said once a match, between points
export const EDGE_NOTICE = Object.freeze({
  text: "You're playing well — Easy is helping your aim a little less. For a real test: B / Y › Match › Opponent.",
  sub: "You're playing well — Easy is helping your aim a little less",
  key: 'For a real test: B / Y › Match › Opponent',
});
// (audit pass) On Simulation, after `faults` double faults in a match: the serve help offered, once a session.
export const SERVE_OFFER = Object.freeze({ faults: 3, text: 'Serves hard to land? B / Y › Play style › Serve help', sub: 'Serves hard to land?', key: 'B / Y › Play style › Serve help' });
// (fourth round) On Simulation, after `misses` points lost on a ball you did not hit, having won fewer than `won` of the match's
// points: Light offered, once a session (a first-timer wins 4-10 % of the points there, even against the Beginner).
export const SIM_OFFER = Object.freeze({ misses: 4, won: 0.25, text: 'Simulation is hard: Light helps a little. B / Y › Play style › Light', sub: 'Simulation is hard: Light helps a little', key: 'B / Y › Play style › Light' });
export const COMFORT = Object.freeze({ side: 0.55, ahead: 0.32, minY: 0.45, maxY: 1.35, idealY: 0.95, minZ: 1.2, speed: 3.0, accel: 20, jerk: 400, slack: 0.2 /* = humanShell AUTO_MOVE speedMax, accelMax, jerkMax, slack (no import: a cycle; round 8: 3 m/s, short ramps) */, react: 0.15 });
const _cp = new THREE.Vector3();
const _cv = new THREE.Vector3();
const _look = new THREE.Vector3(0, 0, -1);
const _qh = new THREE.Vector3();

const SURFACE_OF = (id) => SURFACES[id] || SURFACES.hard;

export class TennisGame {
  // opts: {mode: 'match'|'rally'|'serve', nearPlayer: 'human'|'ai', difficulty,
  //   nearSkill, surface, sets (1|3), hand, tossAssist, swingScale,
  //   gripRollDeg, gripPitchDeg, gripOffsetMm, assist ('full' | 'light' |
  //   'off', default 'off'), seed | rng, firstServer, names,
  //   makeAI (factory for the AI players, default: the AI brain)}
  constructor(opts = {}) {
    this.opts = { ...opts };
    this.rng = opts.rng || makeRng(opts.seed ?? ((Math.random() * 2 ** 31) | 0));
    this.nearIsHuman = (opts.nearPlayer ?? 'human') !== 'ai';
    this.mode = opts.mode || 'match';
    // the match's length (score.js FORMATS): opts.format, else the older opts.sets (1 | 3)
    this.format = formatId(opts.format ?? opts.sets);
    // a tournament match (src/game/tournament.js matchOptions): its round on the board ('SEMI-FINAL')
    this.roundTag = opts.round ? String(opts.round).toUpperCase() : '';
    this.difficulty = opts.difficulty || 'club';
    this.hand = opts.hand === 'left' ? 'left' : 'right';
    this.tossAssist = opts.tossAssist !== false;
    this.serveHelp = opts.serveHelp === true; // (audit pass) Simulation: help with your serve (assist.js SERVE_HELP)
    this._simTold = false; // (offered once a session: SIM_OFFER)
    this._serveTold = false; // (offered once a session: SERVE_OFFER)
    this.swingScale = opts.swingScale ?? 1;
    this.reach = opts.reach > 0 ? opts.reach : 0; // your measured overhead reach (m above the eyes; 0: not measured): the toss's contact height
    this.surfaceId = SURFACES[opts.surface] ? opts.surface : 'hard';
    this.assist = assistLevel(opts.assist);
    this.assistCfg = assistConfig(this.assist);

    this.ball = new BallSim({ surface: SURFACE_OF(this.surfaceId) });
    this.racket = new RacketRig({ hand: this.hand, trims: this._trims(opts) });
    this.toss = new ServeToss({ hand: this.hand === 'right' ? 'left' : 'right' });
    const makeAI = opts.makeAI || createOpponent; // tests can inject a scripted opponent
    this.far = makeAI({
      side: FAR,
      skill: this.difficulty,
      surface: SURFACE_OF(this.surfaceId),
      handed: opts.farHanded === 'left' ? 'left' : 'right', // (a tournament's left-handers)
      rng: this.rng,
      cooperative: this.mode === 'rally',
      opponentHanded: this.nearIsHuman ? this.hand : opts.nearHanded || 'right', // cooperative aim, backhand targeting
    });
    // a tournament entrant's playing style (src/game/tournament.js STYLES): profile overrides within its level
    if (opts.farStyle) this.far.setStyle?.(opts.farStyle);
    this.far.setVsPerson?.(this.nearIsHuman); // (9 of 10 pass: tour spin on the first serve, slice lobs underspun)
    this.far.spread = this.nearIsHuman; // (perf pass 5) nothing it can do later is done in the frame of your contact (aiPlayer.js)
    this.nearAI = this.nearIsHuman ? null : makeAI({ side: NEAR, skill: opts.nearSkill || 'pro', surface: SURFACE_OF(this.surfaceId), handed: opts.nearHanded || 'right', rng: this.rng });
    // where the opponent's ball will bounce (the court ring): {active, ready,
    // x, z, bounceAt (game time), hitAt, version}; filled over a few frames
    this.landing = { active: false, ready: false, x: 0, z: 0, bounceAt: 0, hitAt: 0, version: 0 };
    this._landingPred = new Predictor();
    this._landingInto = makePrediction();
    this._landingOpts = { maxTime: 4, maxBounces: 1, into: this._landingInto };
    this.lastAssist = null; // the last assisted human shot (tests, debug)
    // Easy (see the header): the swing-to-hit contact, the hanging toss, and
    // where the opponent's ball is comfortable to hit (Auto-move)
    this.easy = new EasyHit();
    this._miss = new MissTracker(); // why an opponent's ball got past you (diag 'miss.*', every Play style)
    this._tossReach = new TossReach(); // Easy with the coach: where your serve swing met the float (coach.js noteServeSwing)
    this._carried = false; // Auto-move is carrying you this frame (diag 'contact.carried')
    this._outBound = false; // Easy: the opponent's ball is going out by more than C.outMargin (its predicted bounce)
    this._hang = { phase: 'off', apex: new THREE.Vector3(), contactY: 0, t: 0 }; // 'off' | 'rise' | 'float'
    this.comfort = { ready: false, x: 0, z: 0, ballX: 0, ballY: 0, ballZ: 0, at: 0, version: 0 };
    this._comfortAsk = false; // the shell wants it (Auto-move on)
    this._comfortSide = 1; // +1: the forehand, -1: the backhand (the warm-up's backhand step)
    this._futureOk = false; // the landing prediction covers the ball in play (ballFutureAt)
    this._frameStart = 0;
    const who = playerNames({ nearIsHuman: this.nearIsHuman, difficulty: this.difficulty, names: opts.names });
    this.names = who.board;
    this.voiceNames = who.voice;

    this.events = [];
    this.paused = false;
    this.time = 0;
    this.headWorld = new THREE.Vector3(0, 1.7, GAME.rallyHeadZ); // human head (world)
    this.headTracked = false;
    this.spawnRequest = null;
    // (closing fixes) the serve gate (SERVE_GATE): on, the holds the shell and the presenter set
    // this frame (SERVE_HOLD bits), the s this serve has been held (its cap), last step's mask
    this.serveGate = { on: false, shell: 0, presenter: 0, held: 0, mask: 0 };
    this._spawnReq = { position: new THREE.Vector3(), yaw: 0, recentre: false }; // recentre: an explicit A/X re-centre
    this._boundsNormal = defaultBounds();
    this._boundsServe = { ...this._boundsNormal };
    this._ballEvents = [];
    this._hitState = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() };
    this._ctxBall = { position: this.ball.state.position, velocity: this.ball.state.velocity, spin: this.ball.state.spin };
    this._ctx = { time: 0, ball: null, ballLive: false, opponentPosition: new THREE.Vector3(), phase: 'idle', canServe: false, humanToss: false };
    this._tossOpts = { assist: true, ideal: false, hang: null, press: false, racketSide: 1, headWorld: this.headWorld, forwardDir: FORWARD, contactAboveHead: 0, racketTrigger: undefined, fallback: null };
    this._tossPress = { off: 0, rk: 0 }; // last frame's toss triggers (their presses)
    this._tossWait = 0; // s your serve has waited for a toss (TOSS_PROMPT)
    this._tossPromptAt = TOSS_PROMPT.after;
    this._tossFrom = new THREE.Vector3(); // the toss's start with no ball hand
    this.board = { version: 0, snapshot: null, names: this.names, info: '', sub: '', mode: this.mode };
    this.stats = this._freshStats();
    // line-call challenges and their review (src/game/review.js): off unless
    // asked for; the CPU's choices use their own generator, never this.rng
    this.review = new LineReview(this, { enabled: !!opts.challenges, autoReplay: !!opts.autoReplay, rng: makeRng(((opts.seed ?? 7) ^ 0x5bd1e995) >>> 0) });
    // the coach (src/game/coach.js, round 6): help that adapts to you, on
    // Easy and Assisted, a human only; off unless asked for (opts.coach 'on'),
    // so a seeded run without it is the game as before
    this.coach = new Coach();
    this.coach.setStyle(this.assist);
    this.coachOn = opts.coach === 'on' || opts.coach === true;
    this._coachSweep = { contact: null }; // (Assisted's sweep options with the coach's contact table)
    this._timing = new TimingProbe(); // your swing's timing at each opponent ball (the coach's)
    this._ownRally = false; // your last hit was a match's rally ball (coach.js noteIn)
    this._relief = 0; // the relief the opponent was last given (coach)
    this._stepUp = 0; // ... and the Beginner's step up
    this._feedPace = 1; // the pace the Beginner's feed was last given (coach)
    this._overTime = 0; // s the point's end lasts, and what comes after it (every field from the start: src/core/shape.js)
    this._next = '';
    this._wasBreakPoint = false;
    this._wasSetPoint = false;
    this._tossSim = null; // (_tossFly's, made at the first toss)
    // the ball-machine drill and the practice targets (src/game/drill.js, round 6): mode 'drill', and Serve practice's targets
    this.drill = new Drill({ seed: opts.seed ?? 7, pattern: opts.drillPattern, speed: opts.drillSpeed, hand: this.hand });
    this._drillScored = false; // the ball in play has been scored (its landing)
    this._drillKmh = 0; // your last return's speed (km/h)
    this._serveN = 0; // serve practice: serves set up (the lit box's turn)
    this._aside = new THREE.Vector3(-9.5, 0, -14); // the CPU player during a drill: off the court, out of sight (the machine feeds)
    this.practiceTargets = true; // Serve practice shows its targets (main.js: not while the warm-up teaches the serve)
    this._firstOnce = opts.firstServerOnce === NEAR || opts.firstServerOnce === FAR ? opts.firstServerOnce : null; // (serveFirstNext)
    this.restart();
  }

  // The next match's first point is served by `side` (round 8: you serve
  // first in a format new to you and in the match after the lesson,
  // main.js; opts.firstServerOnce from the start), once: the match after
  // that is a coin flip again. opts.firstServer, if given, wins.
  serveFirstNext(side) {
    this._firstOnce = side === NEAR || side === FAR ? side : null;
  }

  _trims(s) {
    return { rollDeg: s.gripRollDeg ?? 0, pitchDeg: s.gripPitchDeg ?? 0, offsetMm: s.gripOffsetMm ?? 0 };
  }

  _freshStats() {
    return {
      points: 0,
      serves: 0, // serve attempts hit
      servesIn: 0,
      faults: 0,
      doubleFaults: 0,
      lets: 0,
      aces: 0,
      bestServeKmh: 0,
      lastServeKmh: 0,
      longestRally: 0,
      tossRetries: 0,
      humanHits: 0,
      assistedHits: 0, // human contacts the Play style shaped
      rescuedHits: 0, // ... of them near misses or frame / throat touches made into strings hits
      hits: { near: 0, far: 0 },
      aiJumps: 0, // AI hit positions far from the real ball (should stay 0)
      practiceServes: 0,
      practiceServesIn: 0,
    };
  }

  // ------------------------------------------------------------ settings --

  // Apply changed settings. Things that can change mid-point do so at once;
  // mode / match length restart the match. Returns true if it restarted.
  configure(s = {}) {
    let restart = false;
    if (s.swingScale !== undefined) this.swingScale = s.swingScale;
    if (s.reach !== undefined) this.reach = s.reach > 0 ? s.reach : 0;
    if (s.tossAssist !== undefined) this.tossAssist = !!s.tossAssist;
    if (s.serveHelp !== undefined) this.serveHelp = !!s.serveHelp;
    if (s.challenges !== undefined && !!s.challenges !== this.review.enabled) {
      this.review.enabled = !!s.challenges;
      this._refreshBoard(); // the score bug's pips go (or come) now
    }
    if (s.autoReplay !== undefined) this.review.autoReplay = !!s.autoReplay;
    if (s.coach !== undefined) this.coachOn = s.coach === 'on' || s.coach === true;
    if (s.assist !== undefined && assistLevel(s.assist) !== this.assist) {
      this.assist = assistLevel(s.assist);
      this.assistCfg = assistConfig(this.assist);
      this.coach.setStyle(this.assist);
      this._edgeReset(); // (round 9 final: a Play style change, the coach's edge back to 0)
      if (!this.assistCfg) this._landingOff();
      this.easy.resetBall();
      if (this._hang.phase !== 'off') this._hangEnd(); // a hanging toss falls as a normal ball
    }
    if (s.gripRollDeg !== undefined || s.gripPitchDeg !== undefined || s.gripOffsetMm !== undefined) {
      const t = this.racket.trims;
      this.racket.setTrims({ rollDeg: s.gripRollDeg ?? t.rollDeg, pitchDeg: s.gripPitchDeg ?? t.pitchDeg, offsetMm: s.gripOffsetMm ?? t.offsetMm });
    }
    if (s.hand !== undefined && (s.hand === 'left' ? 'left' : 'right') !== this.hand) {
      this.hand = s.hand === 'left' ? 'left' : 'right';
      this.racket.setHand(this.hand);
      if ('opponentHanded' in this.far) this.far.opponentHanded = this.hand;
      const holding = this.toss.armed;
      this.toss.setHand(this.hand === 'right' ? 'left' : 'right');
      if (holding) this.toss.arm();
    }
    if (s.surface !== undefined && SURFACES[s.surface] && s.surface !== this.surfaceId) {
      this.surfaceId = s.surface;
      const surf = SURFACE_OF(s.surface);
      this.ball.setSurface(surf);
      this.far.setSurface?.(surf);
      this.nearAI?.setSurface?.(surf);
    }
    if (s.difficulty !== undefined && s.difficulty !== this.difficulty) {
      this.difficulty = s.difficulty;
      this.far.setSkill?.(s.difficulty);
      this._edgeReset(); // (round 9 final: another opponent, the coach's edge back to 0)
      this.coach.reliefReset();
      if (this.nearIsHuman && !this.opts.names) {
        const who = playerNames({ nearIsHuman: true, difficulty: s.difficulty });
        this.names = who.board;
        this.voiceNames = who.voice;
        this._board({ names: this.names });
      }
    }
    if (s.mode !== undefined && s.mode !== this.mode) {
      this.mode = s.mode;
      restart = true;
    }
    // the drill's pattern and speed: a new round with them
    if (s.hand !== undefined) this.drill.configure({ hand: this.hand });
    if ((s.drillPattern !== undefined || s.drillSpeed !== undefined) && this.drill.configure({ pattern: s.drillPattern, speed: s.drillSpeed }) && this.mode === 'drill') restart = true;
    const fmt = s.format ?? s.matchLength ?? s.sets;
    if (fmt !== undefined && formatId(fmt) !== this.format) {
      this.format = formatId(fmt);
      if (this.mode === 'match') restart = true;
    }
    if (restart) this.restart();
    else this._applyFeeding();
    return restart;
  }

  // The Beginner feeds a human who plays with help (src/ai/profiles.js FEEDING).
  _applyFeeding() {
    const on = this.nearIsHuman && this.difficulty === 'rookie' && this.mode !== 'rally' && this.mode !== 'drill' && !!(this.assistCfg && this.assistCfg.feed);
    this.far.setFeeding?.(on, on && this.assist === 'easy', FEEDING.ease[this.assist], this.assist !== 'easy', this.assist === 'light' ? FEEDING.steady : 1); // Easy: its serve slower, into your comfortable zone
    // (closing pass) Club and up against a person on Easy: a better player's execution (profiles.js EASY_OPPONENT)
    const ladder = this.assist === 'easy' ? EASY_OPPONENT : this.assist === 'full' ? ASSISTED_OPPONENT : this.assist === 'light' ? LIGHT_OPPONENT : null; // (9 of 10 pass: Assisted has its own; and Light)
    const opening = this.nearIsHuman && this.mode === 'match' ? OPENING[this.assist] : null;
    this.far.setOpening?.((opening && opening[this.difficulty]) || null); // (a rally's first shots: profiles.js OPENING)
    const long = this.nearIsHuman && this.mode === 'match' ? LONG_RALLY[this.assist] : null;
    this.far.setLong?.((long && long[this.difficulty]) || null); // (a long rally is played out: profiles.js LONG_RALLY)
    this.far.setVsEasy?.(this.nearIsHuman && ladder && this.mode === 'match' ? ladder[this.difficulty] || null : null);
    // (9 of 10 pass) Simulation with Serve help: the Beginner's serve is Light's too
    this.far.setSoftServe?.(this.nearIsHuman && this.difficulty === 'rookie' && this.mode === 'match' && this.assist === 'off' && this.serveHelp);
    this.coach.setBeginner(this.difficulty === 'rookie');
    this._coachPace();
  }

  // ---------------------------------------------------------------- coach --

  // Is the coach working now? (on, any Play style with help (feel pass: Light too), a human playing)
  get coachActive() {
    return this.coachOn && this.nearIsHuman && (this.assist === 'easy' || this.assist === 'full' || this.assist === 'light');
  }

  // (feel pass) The coach's relief for a losing player: which points count (coach.js relief), in an ordinary match only.
  _reliefStep() {
    const T = this.mode === 'match' && !this.opts.tournament ? COACH.relief[this.assist] : null;
    this.coach.reliefStep((T && T[this.difficulty]) || null, this.difficulty !== 'rookie' && this.assist === 'easy', this.difficulty !== 'rookie' && this.assist !== 'easy');
    this.coach.stepStep(!!T && this.assist === 'easy' && this.difficulty === 'rookie');
    this._applyRelief();
  }

  // The opponent as Auto-move and your aim take it: a Beginner half way up to Club (coach.js `step`) is Club.
  get playLevel() {
    return this._stepUp >= 0.5 ? 'club' : this.difficulty;
  }

  _applyRelief() {
    const on = this.coachActive && this.mode === 'match' && !this.opts.tournament;
    const up = on && this.assist === 'easy' && this.difficulty === 'rookie' ? this.coach.step : 0; // (9 of 10 pass: the Beginner steps up, coach.js `step`)
    if (up !== this._stepUp) {
      this._stepUp = up;
      this.far.setStep?.(up);
      diag.set('coach.step', Math.max(up, Number(diag.value('coach.step')) || 0));
    }
    const k = on ? this.coach.relief : 0;
    if (k === this._relief) return;
    this._relief = k;
    this.far.setRelief?.(k);
    diag.set('coach.relief', Math.max(Math.round(k * 100) / 100, Number(diag.value('coach.relief')) || 0));
  }

  // The swing-now cue's shift (s earlier; the presenter): the coach's, else 0.
  get cueShift() {
    return this.coachActive ? this.coach.cueShift : 0;
  }

  // The menu's Reset coach: it forgets what it learned for every Play style,
  // and its help (the window, the zone, the feed's pace) is the Play style's from now.
  resetCoach() {
    this.coach.resetAll();
    this._edgeReset();
    this._coachPace();
    if (this.coachActive) this._coachDiag();
  }

  // (main.js) The coach of the game this one replaces mid-session (a
  // tournament match starting or ending): it carries on with what it
  // learned, its edge back to 0 (a new match, maybe a tournament's).
  useCoach(coach) {
    this.coach = coach;
    coach.setStyle(this.assist);
    coach.matchStart();
    this._edgeTold = false;
    this.configure({}); // (the feed's pace from the coach it now has)
    if (this.coachActive) this._coachDiag();
  }

  // (round 9 final) May the coach's edge rise in this match? Easy, an
  // ordinary match (never a tournament: its opponents are a real test), the
  // coach on, and an opponent you have beaten, were told "You're ready for
  // more" about and chose to play again (coach.js edgeEarned).
  get _edgeOk() {
    return this.coachActive && this.assist === 'easy' && this.mode === 'match' && !this.opts.tournament && this.coach.edgeEarned(this.difficulty);
  }

  // Is the edge on now (it shapes a groundstroke you hit in this match)? (the Paused page's status, main.js)
  get coachEdgeOn() {
    return this.coach.edge > 0 && this.coachActive && this.assist === 'easy' && this.mode === 'match' && !this.opts.tournament;
  }

  _edgeReset() {
    this.coach.edgeReset();
    this._edgeTold = false;
  }

  // Serve practice's targets on or off (the warm-up's serve step: off; the
  // presenter hides them and the counter, the board drops their words).
  setPracticeTargets(on) {
    if (this.practiceTargets === !!on) return;
    this.practiceTargets = !!on;
    this._refreshBoard();
  }

  // The coach's pace for the Beginner's feed: Easy against the Beginner only.
  _coachPace() {
    // (closing pass: and on Assisted, the middle step: a struggler gets the same slower feed there)
    const k = this.coachActive && this.difficulty === 'rookie' ? this.coach.pace : 1;
    this._applyRelief();
    if (k === this._feedPace) return;
    this._feedPace = k;
    this.far.setFeedPace?.(k);
  }

  // An opponent's ball you could play is over (hit: you returned it): the
  // coach hears the contact (the swing's timing comes from _coachTiming).
  _coachBall(hit) {
    if (!this.coachActive) return;
    const c = this.coach;
    const v = c.version;
    c.noteBall(hit, this.mode === 'match'); // (only a match's balls count toward its points: the suggestions)
    this._coachPace();
    if (c.version !== v) this._coachDiag();
    diag.set('coach.pace', Math.round(this._feedPace * 100) / 100); // (the pace the feed really has: 1 off Easy vs the Beginner)
  }

  _coachDiag() {
    const c = this.coach;
    diag.set('coach.shiftMs', Math.round(c.shift * 1000));
    diag.set('coach.zone', Math.round(c.widen * 100) / 100);
    diag.set('coach.pace', Math.round(this._feedPace * 100) / 100);
    diag.set('coach.serve', c.serveLevel);
    diag.set('coach.tossCm', Math.round(Math.hypot(c.toss[0], c.toss[1], c.toss[2]) * 100)); // the float moved this far toward your swing
    // (round 9 final) the edge (0 .. COACH.edge.max): the session's highest (it is 0 again at every match start)
    if (c.edge > 0 || diag.value('coach.edge') === undefined) diag.set('coach.edge', Math.max(Math.round(c.edge * 100) / 100, Number(diag.value('coach.edge')) || 0));
  }

  // Easy's floating toss table (the coach may slow it after unhit tosses).
  _hangCfg() {
    const h = this.assistCfg && this.assistCfg.hang;
    if (!h) return null;
    return this.coachActive ? this.coach.hangCfg(h) : h;
  }

  // A fresh match (or practice session) in the current mode.
  restart() {
    const first = this.opts.firstServer || this._firstOnce || (this.rng() < 0.5 ? NEAR : FAR);
    if (this.mode === 'match') this._firstOnce = null; // (once: a match has started with it)
    this.score = new MatchScore({ format: this.format, firstServer: this.mode === 'serve' ? NEAR : first });
    this.far.setCooperative?.(this.mode === 'rally');
    this._applyFeeding();
    this._landingOff();
    this.ball.stop();
    this.ballHeld = null;
    this.ballInPlay = false;
    this.referee = null;
    this.rally = { count: 0, best: this.rally?.best ?? 0 };
    this.practice = { serveSide: 'deuce', last: 0, best: 0, total: 0, inCount: 0 };
    this.stats = this._freshStats();
    this.review.reset();
    this.matchNumber = (this.matchNumber || 0) + 1;
    this._lastServeKmh = 0;
    this._pendingSay = null;
    this._pendingSayAt = 0;
    this._farEarly = ''; // (closing pass) the far server began its serve in the pause (_earlyServe): its serve side
    this._hurryFar = false; // (closing pass) A / X in the pause: the CPU's routine cut short
    this._cooldown = 0;
    this._windDown = -1; // (windDown)
    this._tossDeadAt = -1;
    this._started = false;
    this.toss.disarm();
    this.lastHitBy = null;
    // Easy's per-ball state: nothing of the old match's last ball carries over
    this._hang.phase = 'off';
    this._hang.t = 0;
    this.comfort.ready = false;
    this.easy.resetBall();
    this.board.mode = this.mode;
    this.drill.reset(this.mode === 'serve');
    this._serveN = 0;
    // the coach's per-ball state: the timing probe follows no ball, and the
    // point in progress (its balls) is no point (round 6 review)
    this._timing.reset();
    this.coach.clearPoint();
    // (round 9 final) every match start, restart, mode change: the coach's edge back to 0, its window restarted
    this.coach.matchStart();
    this._edgeTold = false;
    this._ownMisses = 0; // (points lost on a ball you did not hit this match: SIM_OFFER)
    this._ownDoubles = 0; // (your double faults this match: SERVE_OFFER)
    this._wonPts = this._allPts = 0; // (your points and all of them this match: coach.js afterLoss)
    this._edgeHit = false;
    this._missKind = '';
    this._emit({ type: 'restart', mode: this.mode });
    if (this.mode === 'rally') this._enterRallyReady(true);
    else if (this.mode === 'drill') this._enterDrillReady(true);
    else this._enterSetup();
    this._refreshBoard();
  }

  // ------------------------------------------------------------- queries --

  // The older match length (1 | 3 sets) for callers that still read it.
  get sets() {
    return this.format === 'three' ? 3 : 1;
  }

  // Where the human's head may be right now (Locomotion bounds, world).
  get playerBounds() {
    if (this.nearIsHuman && this.spawned && this.server === NEAR && (this.state === 'ready' || this.state === 'toss') && this.mode !== 'rally') {
      return this._boundsServe;
    }
    return this._boundsNormal;
  }

  // 'serve' | 'rally' | 'over' | 'idle' for the AI context and the HUD.
  get phase() {
    switch (this.state) {
      case 'setup':
      case 'ready':
      case 'toss':
        return this.mode === 'rally' || this.mode === 'drill' ? 'idle' : 'serve';
      case 'live':
        return 'rally';
      case 'pointOver':
        return 'over';
      default:
        return 'idle';
    }
  }

  // Is the ball drawn by the simulator (not in a hand, launched this point)?
  get ballVisible() {
    return this.ballHeld === null && this.ballInPlay;
  }

  get isServing() {
    return this.server === NEAR && this.mode !== 'rally';
  }

  // ------------------------------------------------------- shell signals --

  // The shell has put the human's head at spawnRequest.
  spawnDone() {
    if (!this.spawnRequest) return;
    this.spawnRequest = null;
    if (!this.spawned) {
      this.spawned = true;
      this.stateTime = 0;
      if (this.state === 'ready' && this.server === NEAR && this.ballHeld === NEAR && this.nearIsHuman) this.toss.arm();
    } else if (this.mode === 'drill' && this.state === 'ready') {
      // a re-centre (A / X) between balls: the machine waits for the fade-in and a moment more
      this._feedAt = Math.max(this._feedAt, this.time + DRILL.afterRecentre);
    }
  }

  // Challenge the line call on offer (A / X for you; the CPU challenges by
  // itself). During a replay, skips to the verdict. True if it did something.
  challenge(side = NEAR) {
    return this.state === 'pointOver' && this.review.challenge(side);
  }

  // Challenges `side` has left in this set (null when challenges are off).
  challengesLeft(side) {
    return this.review.enabled && this.mode === 'match' ? this.review.left(side) : null;
  }

  // Auto-move (HumanShell) wants game.comfort for the opponent's balls
  // (side: +1 to your forehand, -1 to your backhand).
  wantComfort(on, side = 1) {
    this._comfortAsk = !!on;
    this._comfortSide = side < 0 ? -1 : 1;
  }

  get _comfortWanted() {
    return this._comfortAsk && !!this.assistCfg && this.nearIsHuman;
  }

  // Where the ball in play will be at game time FUTURE_T[0] (> now; a
  // typed array, no boxed argument per call), into out: Easy's contact
  // window, inside this frame's step (the ball's state is the frame's
  // start). The hanging toss floats on; an opponent's ball follows the
  // landing prediction (exact, bounce included); anything else its present
  // acceleration (false once that would be under the court).
  ballFutureBuffered(out) {
    const T = FUTURE_T[0];
    const st = this.ball.state;
    const tr = T - this._frameStart;
    const L = this.landing;
    const P = this._landingInto;
    if (this._hang.phase !== 'float' && this._futureOk && T - L.hitAt <= P.duration) {
      SAMPLE_T[0] = T - L.hitAt;
      sampleAtBuffered(P, out, null);
      return true;
    }
    // (field writes: no double crosses a call)
    const float = this._hang.phase === 'float';
    if (!float) this.ball.acceleration(_cv);
    const h = float ? 0 : 0.5 * tr * tr;
    const p = st.position;
    const v = st.velocity;
    out.x = p.x + v.x * tr + (float ? 0 : _cv.x * h);
    out.y = p.y + v.y * tr + (float ? 0 : _cv.y * h);
    out.z = p.z + v.z * tr + (float ? 0 : _cv.z * h);
    return float || out.y >= 0.033;
  }

  // (the same with T as an argument: tests, tools)
  ballFutureAt(T, out) {
    FUTURE_T[0] = T;
    return this.ballFutureBuffered(out);
  }

  // (round 8 integration) Easy's serve float is up and not yet hit: B / Y
  // opens the menu at once then (main.js), as between points (it can float many seconds).
  get floatingToss() {
    return this.state === 'toss' && this._hang.phase !== 'off' && !!(this.assistCfg && this.assistCfg.hang);
  }

  // Easy's hanging toss, t s from now (the scripted players, tests): writes
  // out {position, velocity, spin}; false when no toss is hanging. Flown the
  // way _advanceBall flies it (the rise on a scratch simulator).
  tossAfter(t, out) {
    if (this._hang.phase === 'off' || !(this.assistCfg && this.assistCfg.hang)) return false;
    this._tossFly(t, NaN, out);
    return true;
  }

  // Easy's hanging toss: seconds from now until it comes down through
  // height y (-1: it doesn't, or no toss is hanging).
  tossTimeTo(y) {
    if (this._hang.phase === 'off' || !(this.assistCfg && this.assistCfg.hang)) return -1;
    return this._tossFly(8, y, null);
  }

  // Fly the hanging toss up to tMax s, or until it falls through height y
  // (NaN: never): returns that time (or -1), the state into out.
  _tossFly(tMax, y, out) {
    const H = this._hang;
    const C = this._hangCfg();
    const s = this.ball.state;
    const sim = (this._tossSim ||= new BallSim({ surface: this.ball.surface }));
    sim.launch(s.position, s.velocity, ZERO);
    let phase = H.phase;
    const p = sim.state.position;
    const v = sim.state.velocity;
    const h = 1 / 240;
    let hit = -1;
    for (let tt = 0; tt < tMax - 1e-9; tt += h) {
      const d = Math.min(h, tMax - tt);
      const y0 = p.y;
      if (phase === 'rise') {
        sim.step(d);
        if (v.y <= 0) {
          v.set(0, Math.min(0, v.y), 0);
          phase = 'float';
        }
      } else if (phase === 'float') {
        const target = p.y > H.contactY - C.slowBand ? C.speed : C.fast;
        const a = C.speed / C.ease;
        const vy = -v.y;
        const nv = vy < target ? Math.min(target, vy + a * d) : Math.max(target, vy - a * d);
        p.y -= 0.5 * (vy + nv) * d;
        v.y = -nv;
        if (p.y <= C.floor) {
          sim.launch(p, v, ZERO);
          phase = 'drop';
        }
      } else sim.step(d);
      if (y === y && v.y < 0 && y0 >= y && p.y < y) {
        hit = tt + d * ((y0 - y) / Math.max(1e-9, y0 - p.y));
        break;
      }
      if (p.y < 0.1) break;
    }
    if (out) {
      out.position.copy(p);
      out.velocity.copy(v);
      out.spin.set(0, 0, 0);
    }
    return hit;
  }

  // (round 8) The ball's state is not a number (a pose with a NaN in it once
  // reached a contact): the ball stops and the point is replayed as a let,
  // whatever the state, instead of a ball that never lands and a point that
  // never ends. diag 'ball.nonFinite'.
  _nonFiniteBall() {
    diag.count('ball.nonFinite');
    this.ball.stop();
    this.ball.state.position.set(0, -1, 0);
    this.ball.state.velocity.set(0, 0, 0);
    this.ball.state.spin.set(0, 0, 0);
    this.racket.reset();
    // (round 8 integration) only a point in play (live, or a toss) is replayed as a let; outside one (the
    // point already decided, between points) the ball is parked and nothing is decided again
    if (this.state !== 'live' && this.state !== 'toss') {
      this.ballInPlay = false;
      return;
    }
    if (this.state !== 'live') this._setState('live'); // (a toss: _decide handles a ball in play)
    this._decide({ type: 'let', reason: 'invalid' }, null);
  }

  // The rig jumped (snap turn / teleport): racket and toss velocities restart.
  rigJumped() {
    this.racket.reset();
    this.toss.resetTracking();
  }

  // A/X: re-centre to the current spot and/or skip the wait after a point.
  // decline (round 8 integration): an open challenge offer is declined, not
  // taken (Easy's tap of A / X: the challenge is a hold, src/app/okButton.js)
  skip(decline = false) {
    if (decline && this.state === 'pointOver' && this.review.decline()) {
      this.stateTime = Math.max(this.stateTime, this._overTime);
      return;
    }
    if (this.state === 'pointOver' && this.review.busy) {
      this.review.challenge(NEAR); // a challenge on offer, or skip the replay to the verdict
      return;
    }
    // (closing pass) and the CPU's serve routine: cut short (aiPlayer.js hurryServe)
    if (this.state === 'pointOver') {
      this.stateTime = Math.max(this.stateTime, this._overTime);
      this._hurryFar = true;
    } else if (this.state === 'matchOver' || this.state === 'drillOver') this.restart(); // (a drill: another round)
    else if (this.state === 'ready' && this.nearIsHuman) {
      // (closing fixes) a re-centre between points (A / X, the headset's recentre): no hurry for the
      // CPU's serve (it served 0.01-0.04 s after the fade cleared); the gate's fade clock starts again
      // (the shell's), and its cap leaves that clock its full second
      this._requestSpawn(this._spotFor(), true);
      const G = this.serveGate;
      if (G.held > SERVE_GATE.cap - SERVE_GATE.fadeClear) G.held = SERVE_GATE.cap - SERVE_GATE.fadeClear;
    }
  }

  // (closing fixes) The serve gate (SERVE_GATE): who holds the CPU's serve
  // this frame. source: 'shell' | 'presenter'; mask: SERVE_HOLD bits (0: ready).
  // Set every frame by its owner; read by the next step.
  holdServe(source, mask) {
    if (source === 'shell') this.serveGate.shell = mask | 0;
    else if (source === 'presenter') this.serveGate.presenter = mask | 0;
  }

  // (closing fixes) Advance the landing prediction (where the opponent's
  // ball bounces, and with Auto-move `comfort`) by one more of its frame
  // budgets now: HumanShell's hybrid blink asks for it in the first frames
  // after the opponent's contact, so the spot is known in 1-2 frames. It
  // only computes sooner what the next frames would have: no game state, no
  // random number and no allocation (the predictor's buffers are its own).
  advanceLanding() {
    if (this.landing.active) this._landingStep();
  }

  // ---------------------------------------------------------------- step --

  // humanInput (WORLD space): {head:{position, quaternion}, racketGrip|null,
  //   offGrip|null, off:{trigger, squeeze}, canAct}. Ignored in the exhibition.
  step(dt, humanInput = null) {
    if (this.paused || !(dt > 0)) {
      // Paused (the VR menu): the clock and the ball stand still, but the
      // racket keeps following the hand so the racket setup page shows each
      // change live, and so play resumes from where the hand really is (no
      // sweep runs while paused, so nothing can be hit).
      if (this.paused && dt > 0 && this.nearIsHuman && humanInput) this.racket.update(humanInput.racketGrip || null, Math.min(dt, GAME.maxDt));
      return;
    }
    if (dt > GAME.maxDt) dt = GAME.maxDt;
    this.time += dt;
    this.stateTime += dt;
    this._cooldown -= dt;
    const human = this.nearIsHuman ? humanInput : null;

    if (human) {
      if (human.head && human.head.position) {
        this.headWorld.copy(human.head.position);
        this.headTracked = true;
      }
      // (the rig's motion this frame: Easy's swing test and Auto-move read the racket relative to your body)
      this.racket.update(human.racketGrip || null, dt, !!human.racketEmulated, human.rigMotion || null, human.frameDt || dt); // (round 8: the hand's real frame time)
      this._carried = !!human.carried;
      if (human.autoArrived !== undefined && this.coachActive) this.coach.noteAuto(human.autoArrived, human.autoLate || 0);
      this._humanToss(dt, human);
      if (this._miss.active && this.racket.valid) this._missFrame();
    }

    this._stepBall(dt, human);
    if (this.ball.active && !finiteBall(this.ball.state)) this._nonFiniteBall(); // (round 8: a last line, never a hang)
    if (human && this._timing.active && this.racket.valid) this._timingFrame(); // (the ball where it is at the frame's end)
    if (human && this._tossReach.active) this._tossReachFrame();
    if (this.landing.active) this._landingStep();
    if (this.mode !== 'drill') this._updateAI(this.far, dt, human); // (a drill: the machine feeds, the CPU player stands aside)
    if (this.nearAI) this._updateAI(this.nearAI, dt, null);
    this._tick(dt);
  }

  // Your serve's toss (ServeToss). Round 5b (docs/dev/reports/easy-mode.md,
  // findings 1-2): on Easy and Assisted either hand's trigger tosses (the
  // racket hand's has no other job in play: the menu and the warm-up use it
  // only while the game is paused), and with no pose of the ball hand ever
  // (its controller asleep or flat) the toss starts beside and in front of
  // your head; a serve still waiting TOSS_PROMPT.after s later says what to
  // press, in one line, and again every TOSS_PROMPT.every s. Presses that
  // toss nothing are counted for the session report (diag 'toss.blocked',
  // 'toss.blockedWhy').
  _humanToss(dt, human) {
    // presses (rising edges) of the toss buttons, whatever the state
    const offT = human.off ? human.off.trigger || 0 : 0;
    const rkT = human.racketButtons ? human.racketButtons.trigger || 0 : 0;
    const P = this._tossPress;
    const pressOff = offT > 0.5 && P.off <= 0.5;
    const pressRk = rkT > 0.5 && P.rk <= 0.5;
    P.off = offT;
    P.rk = rkT;
    const serving = this.state === 'ready' && this.server === NEAR && this.mode !== 'rally';
    if (!(serving && this.spawned && this.toss.armed)) {
      if (serving && (pressOff || pressRk)) tossBlocked('spawning');
      this._tossWait = 0;
      this._tossPromptAt = TOSS_PROMPT.after;
      return;
    }
    if (human.canAct === false) {
      this.toss.resetTracking();
      if (pressOff || pressRk) tossBlocked('wait');
      return;
    }
    // Play style: Easy = a trigger press, the ball hangs; Assisted = the ideal
    // toss, Light = the toss assist, off = the setting
    const hang = this.assistCfg && this.assistCfg.toss === 'hang' ? this._hangCfg() : null;
    const ideal = !!(this.assistCfg && this.assistCfg.toss === 'ideal');
    const anyHand = !!hang || ideal; // Easy and Assisted: either hand's trigger
    const side = this.hand === 'right' ? 1 : -1;
    const O = this._tossOpts;
    O.assist = this.assist === 'light' || (this.serveHelp && this.assist === 'off') ? true : this.tossAssist;
    O.ideal = ideal;
    O.hang = hang;
    O.press = !!hang;
    O.racketSide = side;
    O.contactAboveHead = this.reach > 0 && !hang ? contactAboveEyes(this.reach) : 0; // (Easy's float has its own height: in view)
    O.racketTrigger = anyHand ? rkT : undefined;
    // no ball hand: the ball starts at the off side of your chest, a little in front (forward is -z)
    O.fallback = anyHand ? this._tossFrom.set(this.headWorld.x - side * TOSS_PROMPT.fromSide, this.headWorld.y - TOSS_PROMPT.fromBelow, this.headWorld.z - TOSS_PROMPT.fromFront) : null;
    const ev = this.toss.update(dt, human.offGrip || null, human.off || NO_BUTTONS, O);
    if (!ev) {
      if (pressRk && !anyHand) tossBlocked('racketHand'); // Light / Simulation: the ball hand tosses
      else if (pressOff && !human.offGrip && !this.toss.ballPosition(_tossProbe)) tossBlocked('noPose');
      // still waiting: say what to press
      this._tossWait += dt;
      if (this._tossWait >= this._tossPromptAt) {
        this._tossPromptAt += TOSS_PROMPT.every;
        diag.count('toss.prompt');
        this._emit({ type: 'call', text: anyHand ? TOSS_PROMPT.easy : TOSS_PROMPT.sim, sub: '', tone: 'info', seconds: TOSS_PROMPT.seconds, prompt: true });
      }
      return;
    }
    this._tossWait = 0;
    this._tossPromptAt = TOSS_PROMPT.after;
    const b = this.toss.lastButton;
    diag.count(b === 'racket' ? 'toss.racketHand' : b === 'grip' ? 'toss.grip' : b === 'lift' ? 'toss.lift' : 'toss.trigger');
    this.ball.launch(ev.position, ev.velocity, ZERO);
    this._launched();
    if (ev.hang) {
      const H = this._hang;
      H.phase = 'rise';
      H.apex.copy(ev.apex);
      H.contactY = ev.apex.y - hang.apexAboveContact;
      H.t = 0;
      if (this.coachActive) this._tossReach.begin();
    }
    this.ballHeld = null;
    this.ballInPlay = true;
    this._tossDeadAt = -1;
    this._setState('toss');
    this._emit({ type: 'toss', by: NEAR, drop: !!ev.drop, assisted: !!ev.assisted, ideal: !!ev.ideal, hang: !!ev.hang, position: ev.position.clone(), velocity: ev.velocity.clone() });
  }

  // Easy: is the opponent's ball (its predicted first bounce) going out by
  // more than C.outMargin? Then only a deliberate swing plays it (easyHit.js).
  _outBoundCheck() {
    const C = this.assistCfg && this.assistCfg.contact.zone ? this.assistCfg.contact : null;
    const r = this.referee;
    if (!C || !r || this.state !== 'live') {
      this._outBound = false;
      return;
    }
    _ob.set(this.landing.x, 0, this.landing.z);
    const m = r.phase === 'serveFlight' ? lineMargin(_ob, { service: { server: r.server, serveSide: r.serveSide } }) : lineMargin(_ob, { side: NEAR });
    this._outBound = m < -C.outMargin;
  }

  // One frame of the coach's timing probe (easyHit.js TimingProbe); a swing
  // followed far enough past your contact gives its timing to the coach.
  _timingFrame() {
    this.racket.bodyHeadVelocity(_mv);
    this._timing.now[0] = this.time;
    if (this._timing.frame(_mv, this.ball.state.position, this.headWorld, 1)) this._coachTiming();
  }

  _coachTiming() {
    if (!this._timing.active) return;
    const C = this.assistCfg && this.assistCfg.contact.zone ? this.assistCfg.contact : null;
    const err = this._timing.finish(C ? C.minSwing : MISS_SWING);
    if (!this.coachActive || !(err === err)) return;
    const v = this.coach.version;
    this.coach.noteSwing(err, this._timing.peak); // (polish pass 2: and its peak head speed: the lesson's end, the first match's suggestion)
    if (this.coach.version !== v) this._coachDiag();
  }

  // One frame of your swing at Easy's floating toss (easyHit.js TossReach).
  _tossReachFrame() {
    if (this.state !== 'toss' || this._hang.phase === 'off' || !this.racket.valid) return;
    this.racket.bodyHeadVelocity(_mv);
    _mr.set(0, SWEET_SPOT_Y, 0).applyMatrix4(this.racket.pose.matrix);
    this._tossReach.frame(_mr, this.ball.state.position, _mv.length());
  }

  // Your serve swing is over: where the strings came nearest the float moves the next one (coach.js
  // noteServeSwing; in the float's frame: to your racket side, up, forward).
  _tossReachDone() {
    if (!this._tossReach.finish(_mr) || !this.coachActive) return;
    const base = this.assistCfg && this.assistCfg.hang;
    if (!base) return;
    const side = this.hand === 'left' ? -1 : 1;
    const fx = FORWARD.x;
    const fz = FORWARD.z;
    this.coach.noteServeSwing((-fz * _mr.x + fx * _mr.z) * side, _mr.y, fx * _mr.x + fz * _mr.z, base);
    this._coachDiag();
  }

  // One frame of the miss tracker (see easyHit.js MissTracker).
  _missFrame() {
    this.racket.bodyHeadVelocity(_mv);
    this.racket.headCenter(_mr);
    this._miss.frame(this.time, _mv, _mr, this.ball.state.position, this.headWorld, this.hand === 'left' ? -1 : 1, 1);
  }

  // Any new trajectory (a hit, a toss): Easy forgets the old ball.
  _launched() {
    this.easy.resetBall();
    this._outBound = false;
    this._futureOk = false;
    this.comfort.ready = false;
    if (this._hang.phase !== 'off') this._hang.phase = 'off';
  }

  // Easy's hanging toss: the ball reached its apex over the contact point;
  // from here it floats down (_advanceBall).
  _hangFloat() {
    const s = this.ball.state;
    s.velocity.set(0, Math.min(0, s.velocity.y), 0);
    s.spin.set(0, 0, 0);
    this._hang.phase = 'float';
    this._hang.t = 0;
  }

  // The float is over (nobody hit it, or the Play style changed): a normal
  // ball again, falling from where it is; a toss nobody hit goes back to the hand.
  _hangEnd() {
    const s = this.ball.state;
    this._hang.phase = 'off';
    if (this.ball.active) this.ball.launch(s.position, s.velocity, ZERO);
    if (this.state === 'toss') this._tossDead();
  }

  // Step the ball by dt (into events ev): the simulator, or Easy's floating toss.
  _advanceBall(dt, ev) {
    const H = this._hang;
    if (H.phase !== 'float') {
      this.ball.step(dt, ev);
      if (H.phase === 'rise' && this.ball.active && this.ball.state.velocity.y <= 0) this._hangFloat();
      return;
    }
    const C = this._hangCfg();
    if (!C || !this.ball.active) {
      this._hangEnd();
      return;
    }
    const s = this.ball.state;
    H.t += dt;
    // ease to a slow fall; faster once it is well below your contact point
    const target = s.position.y > H.contactY - C.slowBand ? C.speed : C.fast;
    const a = C.speed / C.ease;
    const vy = -s.velocity.y;
    const nv = vy < target ? Math.min(target, vy + a * dt) : Math.max(target, vy - a * dt);
    s.position.y -= 0.5 * (vy + nv) * dt;
    s.velocity.y = -nv;
    if (s.position.y <= C.floor) this._hangEnd();
  }

  _racketCanHit() {
    if (this.state === 'live') return true;
    if (this.state === 'toss') return this.server === NEAR && this._tossDeadAt < 0 && this.mode !== 'rally';
    return this.state === 'pointOver'; // knock a dead ball about: physics only
  }

  _stepBall(dt, human) {
    const ball = this.ball;
    if (!ball.active) return;
    const ev = this._ballEvents;
    ev.length = 0;
    let contact = null;
    const easy = !!(this.assistCfg && this.assistCfg.contact.zone);
    if (easy) this._frameStart = this.time - dt;
    if (human && this.racket.valid && this._cooldown <= 0 && this._racketCanHit()) {
      ball.acceleration(_acc);
      if (easy) {
        if (this._hang.phase === 'float') _acc.set(0, 0, 0); // the floating toss
        contact = this._easyContact(dt, human);
      } else if (this._assistSweep()) contact = sweepBallAssisted(ball.state, this.racket.prevPose, this.racket.pose, dt, _acc, sweepOptions(this._sweepCfg(), _sweepOpts));
      else contact = sweepBall(ball.state, this.racket.prevPose, this.racket.pose, dt, _acc);
    }
    if (!contact) {
      this._advanceBall(dt, ev);
      this._ballEventsToGame(ev);
      if (easy && ball.active) this.easy.record(this.time, ball.state.position);
      return;
    }
    if (contact.time > 0) this._advanceBall(contact.time, ev);
    let bounced = false;
    for (let i = 0; i < ev.length; i++) if (ev[i].type !== 'net') bounced = true;
    this._ballEventsToGame(ev);
    ev.length = 0;
    // the contact happened rest s before the end of this frame (this.time):
    // the AIs must fly their prediction from there
    const rest = dt - contact.time;
    if (ball.active && this._racketCanHit()) this._humanContact(contact, bounced, this.time - rest);
    if (rest > 0 && ball.active) {
      this._advanceBall(rest, ev);
      this._ballEventsToGame(ev);
    }
    if (easy && ball.active) this.easy.record(this.time, ball.state.position);
  }

  // Assisted's sweep table: the coach's when it is working (a bigger ball, a stretched window).
  _sweepCfg() {
    if (!this.coachActive || this.state !== 'live') return this._helpCfg();
    this._coachSweep.contact = this.coach.contactCfg(this.assistCfg.contact);
    return this._coachSweep;
  }

  // Easy: the swing-to-hit zone for a ball coming to you (an opponent's
  // ball, a feed, your own serve toss once it has gone up), else a touch of
  // the racket with a bigger ball (the bunt); a dead ball is plain physics.
  // Never your own ball going away (no double hit off the follow-through).
  _easyContact(dt, human) {
    const ball = this.ball;
    if (!this._assistBall()) return sweepBall(ball.state, this.racket.prevPose, this.racket.pose, dt, _acc);
    const toss = this.state === 'toss';
    if (!toss && this.lastHitBy === NEAR) return null;
    if (toss && !(this._hang.phase === 'float' || (this.stateTime > 0.25 && ball.state.velocity.y < 1))) return null; // not on its way up out of your hand
    // (the coach's table for an opponent's ball: its centre and widening; your own toss keeps the Play style's)
    const C = !toss && this.coachActive ? this.coach.contactCfg(this.assistCfg.contact) : toss && this.assistCfg.tossContact ? this.assistCfg.tossContact : this.assistCfg.contact;
    this.easy.setZone(C);
    // where you look (horizontal), for the zone's shoulder
    _look.set(0, 0, -1);
    if (human.head && human.head.quaternion) {
      _qh.set(0, 0, -1).applyQuaternion(human.head.quaternion);
      if (_qh.x * _qh.x + _qh.z * _qh.z > 1e-4) _look.set(_qh.x, 0, _qh.z).normalize();
    }
    const side = this.hand === 'left' ? -1 : 1;
    // a ball going out (not yet bounced): only a deliberate swing plays it, and a touch only with the real ball
    const out = !toss && this._outBound && !!this.referee && this.referee.bounces === 0;
    let c = this.easy.test(this, dt, ball.state, _acc, this.racket, this.headWorld, _look, side, 1, C, out, !toss);
    if (!c && out) return sweepBall(ball.state, this.racket.prevPose, this.racket.pose, dt, _acc);
    // (round 7: while the zone waits for the strings' closest approach it owns the ball: easyHit.js C.closest)
    if (!c && (!toss || this._hang.phase === 'float') && !this.easy.pending) {
      c = sweepBallAssisted(ball.state, this.racket.prevPose, this.racket.pose, dt, _acc, sweepOptions(this.assistCfg, _sweepOpts));
      if (c) c.assist.bunt = !this.easy.swinging; // a touch: bunted back unless you were swinging
    }
    return c;
  }

  // The Play style's table; on Simulation none, or for your serve its optional help.
  _helpCfg() {
    return this.assistCfg || (this.serveHelp && this.nearIsHuman && this.state === 'toss' ? SERVE_HELP : null);
  }

  // Is the ball a rally or serve ball the Play style helps with? (A dead
  // ball after the decision is plain physics.)
  _assistBall() {
    if (!this._helpCfg()) return false;
    if (this.state === 'live') return !!this.assistCfg;
    return this.state === 'toss' && this.server === NEAR && this.mode !== 'rally' && this._tossDeadAt < 0;
  }

  // The contact assist's sweep this frame? During your toss only once the
  // ball has been up a moment or the racket really swings (the bigger zone
  // must not catch the ball as it leaves your hand next to the racket).
  _assistSweep() {
    if (!this._assistBall()) return false;
    if (this.state !== 'toss') return true;
    return this.stateTime > 0.25 || this.racket.headSpeed > 3;
  }

  // at = the game time of the contact (inside this frame's step)
  _humanContact(contact, bounced, at) {
    const st = this.ball.state;
    const cfg = this._assistBall() ? this._helpCfg() : null;
    const easy = !!(cfg && cfg.contact.zone);
    if (cfg && contact.assist && !contact.assist.zone) adjustContact(contact, cfg);
    // (Easy's zone contact carries the swing's own head velocity; Simulation keeps the frame's average: test/assist.test.js pins it)
    const racketV = contact.headVelocity ? _rv.copy(contact.headVelocity) : cfg && this.racket.contactVelocity ? this.racket.contactVelocity(contact.pointWorld, contact.tau, _rv) : this.racket.pointVelocity(contact.pointWorld, _rv);
    let res = resolveImpact({ ballVelocity: st.velocity, ballSpin: st.spin, racketPointVelocity: racketV, contact, swingScale: this.swingScale });
    if (res.separating) {
      if (!easy) return;
      res = easyImpact(st, racketV, this.swingScale); // Easy never lets a swing at the ball come to nothing
    }
    // Easy takes the ball from where it is (easyHit.js); the others from the contact
    const from = easy || bounced ? st.position.clone() : contact.ballCenter;
    let vel = res.velocity;
    let spin = res.spin;
    let assisted = null;
    if (cfg) {
      // the aim / serve assist on top of the real impact (src/game/assist.js)
      const a = contact.assist;
      const ai = _aimIn;
      ai.from = from;
      ai.velocity = res.velocity;
      ai.spin = res.spin;
      ai.head.copy(racketV).multiplyScalar(this.swingScale);
      ai.clean = !a || (a.kind === 'strings' && !a.converted);
      if (this.state === 'toss') {
        _serveInfo.server = NEAR;
        _serveInfo.serveSide = this.serveSide;
        _serveInfo.second = this.serveNumber === 2;
        ai.serve = _serveInfo;
      } else ai.serve = null;
      // a volley: your contact before the ball bounced on your side, near the net
      const r = this.referee;
      ai.volley = !ai.serve && !bounced && !!r && r.lastHitter === FAR && r.bounces === 0 && Math.abs(from.z) < VOLLEY_Z;
      ai.inSpeed = st.velocity.length();
      ai.look = easy ? _look : null;
      ai.opponentX = this.far && this.far.pose && this.mode !== 'drill' ? this.far.pose.position.x : NaN; // (Easy's bunt goes away from it; a drill has nobody there)
      ai.opponentZ = this.far && this.far.pose && this.mode !== 'drill' ? this.far.pose.position.z : NaN; // (closing pass: at the net, Easy passes or lobs it)
      ai.bunt = easy && !!(a && (a.bunt || a.block)); // a touch or a block: the soft deep ball
      // (a drill on Easy: the same aim, its depth over a wider span: drill.js EASY_DRILL_AIM)
      // (round 9: in a match, the coach's edge for a player Easy no longer challenges, coach.js aimCfg; else cfg itself)
      // (final pass: never a serve, a drill, a tournament: coachEdgeOn)
      const edge = easy && !ai.serve && this.mode === 'match' && this.coachEdgeOn;
      this._edgeHit = edge;
      // (audit pass) a good contact on Easy keeps some of your own direction and spin (assist.js OWN_SHOT); a drill is all aim
      ai.own = easy && a && a.zone && !ai.bunt && this.mode !== 'drill' ? ownShare(a.snap, ai.head.length()) : 0;
      ai.spread = easy && this.mode === 'match' ? 1 : 0; // (your aim spreads over ~25 degrees of heading: assist.js EASY_SPREAD; it waited for the coach to see steady contact, which a novice never showed)
      ai.ownErrs = edge || (this.difficulty !== 'rookie' && this.mode !== 'drill'); // (the Beginner's matches: none, but with the coach's edge)
      assisted = assistShot(this.mode === 'drill' ? drillAssistCfg(cfg) : edge ? this.coach.aimCfg(easyVs(cfg, this.playLevel)) : this.mode === 'match' ? (this.assist === 'light' && this.coachActive ? this.coach.aimLight(cfg) : easyVs(cfg, this.playLevel)) : cfg, ai, _assistOut);
      vel = assisted.velocity;
      spin = assisted.spin;
      this.stats.assistedHits++;
      if (easy && a && a.zone) {
        diag.sample('swing.speed', a.headSpeed);
        diag.sample('snap.cm', a.snap * 100);
        if (this.coachActive && !ai.serve) this.coach.notePull(a.snap);
      }
      if (a && (a.kind === 'rescue' || a.converted || (a.zone && a.snap > 0.08))) this.stats.rescuedHits++;
      this.lastAssist = { own: assisted.own, kind: a ? (a.bunt ? 'bunt' : a.kind) : 'strings', converted: !!(a && a.converted), shift: a ? a.shift || 0 : 0, snap: a && a.zone ? a.snap : 0, physicalSpeed: assisted.physicalSpeed, speed: assisted.speed, headSpeed: assisted.headSpeed, heading: assisted.heading, checked: assisted.checked, solved: assisted.solved, target: assisted.target.clone(), serve: !!ai.serve, shot: assisted.shot, serveKind: assisted.serveKind };
    }
    if (this.state === 'live') {
      countContact(contact.assist, easy, this._carried);
      // (the session report's clean hits: what sounds, feels and looks like one)
      if (hitGrade({ human: true, assist: assisted ? this.lastAssist : null, quality: res.quality.region, offCentre: res.quality.offCentre }) === 'clean') diag.count('hit.clean');
    }
    if (this.state === 'live' && this.lastHitBy === FAR) {
      this._coachBall(true);
      if (this._timing.active) this._timing.contact(this.time, st.position, st.velocity, this.headWorld, 1); // (the swing is followed on: TimingProbe)
    }
    this.ball.launch(from, vel, spin);
    this._cooldown = GAME.hitCooldown;
    const h = impactHaptics(res, cfg ? contact.assist : null);
    this._emit({ type: 'haptic', hand: 'racket', intensity: h.intensity, duration: h.duration, pulses: h.pulses });
    this.stats.humanHits++;
    this._onHit(NEAR, from, this.ball.state.velocity, this.ball.state.spin, {
      quality: res.quality.region,
      sting: res.sting,
      offCentre: res.quality.offCentre,
      racketSpeed: racketV.length() * this.swingScale,
      stroke: null,
      human: true,
      face: Math.abs(contact.normalLocal.z) > 0.3 ? Math.sign(contact.normalLocal.z) : 0, // the racket face the ball met (+1: +Z, -1: -Z, 0: the frame's edge); forehandSign() says which is the palm side
      assist: assisted ? this.lastAssist : null,
      faceRoll: this.state === 'toss' || !contact.racketMatrix ? NaN : faceRoll(contact.racketMatrix), // (polish pass 2: deg about the handle to stand the strings upright, racketSetup.js RollCheck)
      snap: easy && contact.assist && contact.assist.snapVector ? contact.assist.snapVector : null, // Easy: ball -> strings, for the drawn ball's ease (presenter)
      at,
    });
  }

  // A hit by either player (ball already launched with the new velocity).
  _onHit(by, position, velocity, spin, info) {
    this._launched();
    const speed = velocity.length();
    spinComponents(velocity, spin, _spinOut);
    let serve = false;
    let decision = null;
    if ((this.mode === 'rally' || this.mode === 'drill') && (this.state === 'ready' || this.state === 'toss') && by === FAR) {
      // practice feed (the partner's, or the ball machine's): a rally ball that must land in the near court
      this.referee = new Referee({ server: FAR, serveSide: 'deuce', serveNumber: 1 });
      this.referee.onHit(FAR);
      this.referee.phase = 'rally';
      this.rally.count = 0;
      this.ballHeld = null;
      this.ballInPlay = true;
      this._setState('live');
      this._emit({ type: 'feed', by });
    } else if (this.state === 'toss' && by === this.server) {
      serve = true;
      this.referee = new Referee({ server: this.server, serveSide: this.serveSide, serveNumber: this.serveNumber });
      this.referee.onHit(by);
      this._setState('live');
      this.stats.serves++;
      if (by === NEAR && this.nearIsHuman) {
        diag.count('serve.hit');
        if (this.coachActive && this.coach.serveLevel > 0) {
          this.coach.noteToss(true);
          this._coachDiag();
        } else if (this.coachActive) this.coach.noteToss(true);
        if (this._tossReach.active) {
          this._tossReach.contact(info.snap);
          this._tossReachDone();
        }
      }
      const k = kmh(speed);
      this._lastServeKmh = k;
      this.stats.lastServeKmh = k;
      if (k > this.stats.bestServeKmh) this.stats.bestServeKmh = k;
      this._emit({ type: 'serveSpeed', by, kmh: k, serveNumber: this.serveNumber });
    } else if (this.state === 'live' && this.referee) {
      decision = this.referee.onHit(by);
    } else if (this.state !== 'live') {
      // dead ball (after the decision): just physics and sound
      this._emit({ type: 'hit', by, position: position.clone(), speed, spin: spin.clone(), topspin: _spinOut.topspin, sidespin: _spinOut.sidespin, quality: info.quality, sting: info.sting ?? 0, racketSpeed: info.racketSpeed ?? 0, serve: false, stroke: info.stroke, dead: true, human: !!info.human });
      return;
    }
    // (feel pass) your rally ball came back: it was in (coach.js noteIn); one that ends the point: _decide
    if (this._ownRally && by === FAR && this.coachActive) this.coach.noteIn(true);
    if (this.nearIsHuman) this.coach.setReturning(by === FAR && !!serve);
    this._ownRally = by === NEAR && !serve && this.nearIsHuman && this.state === 'live' && this.mode === 'match';
    this.lastHitBy = by;
    // the miss tracker follows each opponent ball to you; your return ends it
    if (this.nearIsHuman) {
      if (by === FAR) this._miss.begin();
      else this._miss.end();
      // the coach's timing: a new opponent ball ends the last one's (its swing has had its chance)
      if (by === FAR && this.coachActive) {
        this._coachTiming();
        this._timing.begin();
      }
    }
    this.stats.hits[by]++;
    this._emit({
      type: 'hit',
      by,
      position: position.clone(),
      velocity: velocity.clone(),
      speed,
      spin: spin.clone(),
      topspin: _spinOut.topspin,
      sidespin: _spinOut.sidespin,
      quality: info.quality,
      sting: info.sting ?? 0,
      offCentre: info.offCentre ?? 0,
      face: info.face ?? 0,
      racketSpeed: info.racketSpeed ?? 0,
      serve,
      stroke: info.stroke,
      human: !!info.human,
      rally: this.referee ? this.referee.rallyLength : 0,
      assist: info.assist || null,
      snap: info.snap || null,
      faceRoll: info.faceRoll ?? NaN,
    });
    if (serve && this.mode === 'serve') this._refreshBoard(); // practice: the stats line, with this serve's speed
    else if (serve) {
      const mine = by === NEAR && this.nearIsHuman;
      const who = mine ? 'Your serve' : `${capitalise(this.names[by])} serve`;
      // yours says which serve your swing made (flat / kick / slice: assist.serveKind, from the spin)
      const kind = mine ? serveKind(rpm(_spinOut.topspin), rpm(_spinOut.sidespin)) : '';
      this._board({ info: `${who} ${Math.round(kmh(speed))} km/h${kind ? ` · ${kind}` : ''}`, sub: this.serveNumber === 2 ? '2ND SERVE' : '' });
    } else if (this.mode === 'drill') {
      if (info.human) {
        this._drillKmh = kmh(speed);
        this.drill.touched();
      }
    } else if (this.mode !== 'serve' && this.referee) {
      const rally = this.mode === 'rally' ? `RALLY ${this.rally.count + 1}` : `RALLY ${this.referee.rallyLength}`;
      if (info.human) this._board({ info: `${Math.round(kmh(speed))} km/h · ${spinText(_spinOut.topspin)}`, sub: rally });
      else this._board({ sub: rally });
    }
    // the AIs see every new trajectory
    const hs = this._hitState;
    hs.position.copy(this.ball.state.position);
    hs.velocity.copy(this.ball.state.velocity);
    hs.spin.copy(this.ball.state.spin);
    // hs is the ball at the contact: a racket sweep meets it inside the frame
    // (info.at), an AI's launch is at the end of the frame
    const at = Number.isFinite(info.at) ? info.at : this.time;
    this.far.onBallHit({ by, state: hs, serve, time: at });
    if (this.nearAI) this.nearAI.onBallHit({ by, state: hs, serve, time: at });
    if (by === FAR && this.nearIsHuman && this.assistCfg && this.assistCfg.ring) this._landingBegin(hs);
    else this._landingOff();
    if (decision) this._decide(decision, null);
  }

  // ------------------------------------------------------- landing ring --

  _landingBegin(state) {
    const L = this.landing;
    // Auto-move needs the flight on to the second bounce (comfort); the ring alone the first
    this._landingOpts.maxBounces = this._comfortWanted ? 2 : 1;
    this._landingPred.begin(state, this.ball.surface, this._landingOpts);
    L.active = true;
    L.ready = false;
    L.hitAt = this.time;
    L.version++;
  }

  _landingOff() {
    const L = this.landing;
    if (!L || (!L.active && !L.ready)) return;
    this._landingPred.cancel();
    L.active = false;
    L.ready = false;
    L.version++;
  }

  // A few sample intervals of the prediction per frame (LANDING_BUDGET). The
  // ring is ready at the first bounce; with Auto-move it flies on to the
  // second, then gives `comfort`.
  _landingStep() {
    const L = this.landing;
    if (!L.active) return;
    const P = this._landingPred;
    if (L.ready && P.done) return;
    const done = P.advance(LANDING_BUDGET);
    if (!L.ready) {
      const ev = this._landingInto.events;
      let b = null;
      for (let i = 0; i < ev.length; i++) if (ev[i].type === 'bounce') b = b || ev[i];
      if (b ? b.position.z <= 0 : done) {
        L.active = false; // into the net, or it never reaches your side
        L.version++;
        return;
      }
      if (!b) return;
      L.x = b.position.x;
      L.z = b.position.z;
      L.bounceAt = L.hitAt + b.t;
      L.ready = true;
      L.version++;
      this._outBoundCheck();
    }
    if (!done) return;
    this._futureOk = true;
    if (this._landingOpts.maxBounces > 1) this._comfortPoint();
  }

  // Where your head should be for the opponent's ball (COMFORT): the point
  // of its flight after the bounce that is nearest the ideal height and that
  // you can be carried to in time, the ball passing to your racket side.
  _comfortPoint() {
    const P = this._landingInto;
    const ev = P.events;
    const L = this.landing;
    const C = COMFORT;
    let b1 = null;
    let tEnd = P.duration;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type === 'bounce') {
        if (!b1) b1 = e;
        else {
          tEnd = Math.min(tEnd, e.t - 0.02);
          break;
        }
      } else if (e.type === 'wall') tEnd = Math.min(tEnd, e.t - 0.05);
    }
    if (!b1 || b1.position.z <= 0) return;
    const side = this._comfortSide * (this.hand === 'left' ? -1 : 1);
    const B = this._boundsNormal;
    const h = this.headWorld;
    let best = -Infinity;
    let bt = -1;
    let bx = 0;
    let bz = 0;
    for (let t = b1.t + 0.04; t <= tEnd; t += 1 / 60) {
      sampleAt(P, t, _cp, _cv);
      if (_cp.z < C.minZ || _cp.y < C.minY || _cp.y > C.maxY) continue;
      const hx = _cp.x - side * C.side;
      const hz = _cp.z + C.ahead;
      const cx = Math.min(B.maxX, Math.max(B.minX, hx));
      const cz = Math.min(B.maxZ, Math.max(B.minZ, hz));
      if (Math.abs(cx - hx) + Math.abs(cz - hz) > 0.3) continue; // nowhere to stand for it
      const dx = cx - h.x;
      const dz = cz - h.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const avail = L.hitAt + t - this.time - C.react;
      // what Auto-move's S-curve covers in that time, at its urgent limits
      const can = avail > 0 ? sReach(avail, C.speed, C.accel, C.jerk) + C.slack : 0;
      // the least carrying that gets you there in time; knee to chest is all
      // fine, nearer the ideal height and falling a little better
      let score = -dist - 0.8 * Math.abs(_cp.y - C.idealY) - (_cv.y > 0.3 ? 0.15 : 0);
      if (dist > can) score -= 5 + 2 * (dist - can);
      if (score > best) {
        best = score;
        bt = t;
        bx = cx;
        bz = cz;
      }
    }
    if (bt < 0) return;
    sampleAt(P, bt, _cp, null);
    const c = this.comfort;
    c.ready = true;
    c.x = bx;
    c.z = bz;
    c.ballX = _cp.x;
    c.ballY = _cp.y;
    c.ballZ = _cp.z;
    c.at = L.hitAt + bt;
    c.version++;
  }

  // Ball events from the simulator -> referee, AIs, presenter.
  _ballEventsToGame(ev) {
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type === 'bounce') this._onBounce(e);
      else if (e.type === 'net') {
        this._emit({ type: 'net', kind: e.kind, position: e.position, speed: e.speed ?? e.velocityIn?.length() ?? 0 });
        if (this.state === 'live' && this.referee) {
          const d = this.referee.onNet(e.kind);
          if (d) this._decide(d, e);
          else if (e.kind === 'tape' && this.referee.phase === 'rally') this._emit({ type: 'crowd', kind: 'gasp', level: 0.4 });
        }
      } else if (e.type === 'wall') {
        this._emit({ type: 'wall', position: e.position, speed: e.speed, over: !!e.over });
        if (this.state === 'live' && this.referee) {
          const d = this.referee.onWall();
          if (d) this._decide(d, e);
        } else if (this.state === 'toss') this._tossDead();
      } else if (e.type === 'rest') {
        if (this.state === 'live' && this.referee) {
          const d = this.referee.onRest();
          if (d) this._decide(d, e);
        } else if (this.state === 'toss') this._tossDead();
      }
    }
  }

  _onBounce(e) {
    const p = e.position;
    let margin = lineMargin(p);
    let inCourt = margin >= 0;
    const live = this.state === 'live' && this.referee;
    if (live) {
      const r = this.referee;
      if (r.phase === 'serveFlight') margin = lineMargin(p, { service: { server: r.server, serveSide: r.serveSide } });
      else if (r.bounces === 0 && r.lastHitter) margin = lineMargin(p, { side: other(r.lastHitter) });
      inCourt = margin >= 0;
    }
    const close = live && this.referee.bounces === 0 && Math.abs(margin) < GAME.closeCall;
    this._emit({ type: 'bounce', position: p, speedIn: e.speedIn, velocity: e.velocity, inCourt, margin, close, count: e.count, surface: this.surfaceId, live: !!live, at: this.time - Math.max(0, this.ball.time - e.time) });
    if (this.landing.active && p.z > 0) this._landingOff(); // the ring fades as the ball lands
    this.far.onBounce?.({ position: p });
    this.nearAI?.onBounce?.({ position: p });
    if (this.state === 'toss') {
      this._tossDead();
      return;
    }
    if (!live) return;
    const r = this.referee;
    this.review.noteBounce(e, r); // the line judge's bounce, kept for a challenge
    // a drill: your return's first bounce beyond the net decides the ball (the lit target, in or out)
    if (this.mode === 'drill' && r.lastHitter === NEAR && r.bounces === 0 && p.z < 0) {
      this._drillLanded(p, inCourt);
      return;
    }
    const wasServe = r.phase === 'serveFlight';
    const serveTarget = wasServe && this.mode === 'serve' && r.server === NEAR && p.z < 0 && !this._drillScored;
    const d = r.onBounce(p);
    // serve practice: the box's lit target (a let is played again: nothing)
    if (serveTarget && !(d && d.type === 'let')) this._drillServeLanded(p, !d);
    if (d) {
      this._decide(d, e, margin);
      return;
    }
    if (wasServe && r.phase === 'rally') {
      this.stats.servesIn++;
      if (this.mode === 'serve') this.practice.inCount++;
    }
    if (this.mode === 'rally' && r.bounces === 1 && r.rallyLength >= 2) {
      this.rally.count++;
      if (this.rally.count > this.rally.best) this.rally.best = this.rally.count;
      this._refreshBoard();
    }
  }

  // A toss nobody hit: let it bounce a moment, then back to the hand.
  _tossDead() {
    if (this._tossDeadAt < 0) this._tossDeadAt = this.stateTime;
  }

  // ---------------------------------------------------------------- AI --

  _updateAI(ai, dt, human) {
    const ctx = this._ctx;
    ctx.time = this.time;
    const showBall = this.ballHeld === null && this.ballInPlay;
    ctx.ball = showBall ? this._ctxBall : null;
    ctx.ballLive = this.state === 'live' || (this.state === 'toss' && this.server === ai.side);
    ctx.phase = this.phase;
    // your toss is in the air on Easy or Assisted (a trigger press: Easy's slow float, Assisted's
    // ideal toss): the receiver goes still and watches it at once (its own test wants a ball
    // rising fast, which Easy's float never is). Light and Simulation keep that test: their
    // tosses rise fast anyway, and play there stays exactly as it was.
    ctx.humanToss = this.nearIsHuman && this.state === 'toss' && this.server === NEAR && showBall && !!(this.assistCfg && (this.assistCfg.toss === 'hang' || this.assistCfg.toss === 'ideal'));
    if (ai.side === FAR) {
      if (this.nearIsHuman) ctx.opponentPosition.set(this.headWorld.x, 0, this.headWorld.z);
      else ctx.opponentPosition.copy(this.nearAI.pose.position).setY(0);
    } else ctx.opponentPosition.copy(this.far.pose.position).setY(0);
    ctx.canServe =
      this.state === 'ready' &&
      this.server === ai.side &&
      this.spawned &&
      this.stateTime >= (this.nearIsHuman && this.mode === 'match' ? GAME.aiServeDelayVsHuman : GAME.aiServeDelay) &&
      (!human || human.canAct !== false) &&
      this._receiverReady(ai.side);
    // (closing fixes) the serve gate (SERVE_GATE): the person can see it coming, or it has held cap s
    const G = this.serveGate;
    G.mask = G.on && ai.side === FAR && this.nearIsHuman && this.mode === 'match' ? G.shell | G.presenter : 0;
    if (ctx.canServe && G.mask !== 0 && G.held < SERVE_GATE.cap) {
      if (ai.serveDue !== false) G.held += dt; // (the cap counts from the moment it would have served)
      ctx.canServe = false;
    }
    const a = ai.update(dt, ctx);
    if (a) this._aiAction(ai, a);
  }

  // An AI receiver says when it has settled in its return position (the real
  // brain's readyToReceive); never wait more than a few seconds for it.
  _receiverReady(server) {
    const r = server === FAR ? this.nearAI : this.far;
    if (!r) return true; // the human receiver: the delay and canAct are enough
    const ready = r.readyToReceive;
    return ready === undefined || ready || this.stateTime > GAME.aiServeDelay + 5;
  }

  _aiAction(ai, a) {
    const side = ai.side;
    if (a.type === 'toss') {
      if (!(this.state === 'ready' && this.server === side)) return;
      this.ball.launch(a.position, a.velocity, a.spin || ZERO);
      this._launched();
      this.ballHeld = null;
      this.ballInPlay = true;
      this._tossDeadAt = -1;
      this._setState('toss');
      this._emit({ type: 'toss', by: side, drop: false, position: a.position.clone ? a.position.clone() : a.position });
      return;
    }
    if (a.type !== 'hit') return;
    if (this._windDown >= 0 && this.state === 'live' && side === FAR && this.lastHitBy === NEAR) {
      // the warm-up lesson winds the rally down (windDown): the partner plays that many more, then lets your ball go
      if (this._windDown === 0) return;
      this._windDown--;
    }
    const servingNow = (this.state === 'toss' || this.state === 'ready') && this.server === side && this.mode !== 'rally';
    const feeding = this.mode === 'rally' && (this.state === 'ready' || this.state === 'toss') && side === FAR;
    if (!(this.state === 'live' || servingNow || feeding)) return;
    if (this.state === 'ready' && servingNow) this._setState('toss'); // served without a toss action
    if (this.ball.active && this.ballHeld === null && this.ball.state.position.distanceTo(a.position) > 0.6) this.stats.aiJumps++;
    this.ball.launch(a.position, a.velocity, a.spin || ZERO);
    this.ballHeld = null;
    this.ballInPlay = true;
    this._onHit(side, this.ball.state.position, this.ball.state.velocity, this.ball.state.spin, {
      // the brain reports quality 0..1 plus the matching racket region for the sound
      quality: typeof a.region === 'string' ? a.region : typeof a.quality === 'string' ? a.quality : 'sweet',
      stroke: a.stroke || null,
      human: false,
    });
  }

  // ------------------------------------------------------- state machine --

  _setState(s) {
    const prev = this.state;
    this.state = s;
    this.stateTime = 0;
    this._emit({ type: 'state', state: s, prev });
  }

  _spotFor() {
    const out = this._spawnReq.position;
    if (this.mode === 'rally' || this.mode === 'drill') return out.set(0, 1.7, GAME.rallyHeadZ);
    const sideSign = this.serveSide === 'ad' ? -1 : 1; // deuce court = x > 0 on the near half
    if (this.server === NEAR) return out.set(sideSign * GAME.serveHeadX, 1.7, GAME.serveHeadZ);
    return out.set(sideSign * GAME.receiveHeadX, 1.7, GAME.receiveHeadZ);
  }

  _requestSpawn(pos, force = false) {
    if (!this.nearIsHuman) return;
    const dx = this.headWorld.x - pos.x;
    const dz = this.headWorld.z - pos.z;
    // close enough to stay put, unless that would leave the server inside the
    // court (Locomotion no longer pushes a physical step back: see there)
    const b = this.server === NEAR && this.mode !== 'rally' && this.state !== 'live' ? this._boundsServe : this._boundsNormal;
    const h = this.headWorld;
    const inBounds = h.x >= b.minX && h.x <= b.maxX && h.z >= b.minZ && h.z <= b.maxZ;
    if (!force && this.headTracked && inBounds && dx * dx + dz * dz < 0.75 * 0.75) {
      this.spawnRequest = null;
      this.spawned = true;
      return;
    }
    this._spawnReq.position.copy(pos);
    this._spawnReq.yaw = 0;
    this._spawnReq.recentre = !!force;
    this.spawnRequest = this._spawnReq;
    if (!force) this.spawned = false;
  }

  _updateServeBounds() {
    const b = this._boundsServe;
    Object.assign(b, this._boundsNormal);
    b.minZ = GAME.serveMinZ;
    if (this.serveSide === 'ad') {
      b.minX = -GAME.serveMaxX;
      b.maxX = -GAME.serveMinX;
    } else {
      b.minX = GAME.serveMinX;
      b.maxX = GAME.serveMaxX;
    }
  }

  // New point: server and side from the score, players to their spots.
  _enterSetup() {
    this._setState('setup');
    if (this.mode === 'serve') {
      this.server = NEAR;
      this.serveSide = this.practice.serveSide;
    } else {
      this.server = this.score.server;
      this.serveSide = this.score.serveSide;
    }
    this.serveNumber = 1;
    this.referee = null;
    this.ballInPlay = false;
    this.ball.stop();
    if (this.mode === 'serve') this.drill.serveReady(this.serveSide, this._serveN++); // the box's targets: wide / body / T
    this._drillScored = false;
    this._updateServeBounds();
    this.spawned = !this.nearIsHuman;
    this._requestSpawn(this._spotFor());
    if (!this.nearIsHuman) this.spawned = true;
    this._beginPointAIs();
    this._enterReady();
  }

  _beginPointAIs() {
    // the first point of a match starts with everyone in place (instant)
    const instant = !this._started;
    this._started = true;
    const brisk = this._briskServe();
    const info = (side) => ({ serving: this.server === side, receiving: this.server !== side, serveSide: this.serveSide, serveNumber: this.serveNumber, instant, brisk });
    // (closing pass) the far server already began walking to its stance in the pause after the point (_earlyServe)
    const early = this._farEarly;
    this._farEarly = '';
    if (!(early && !instant && this.server === FAR && this.serveNumber === 1 && early === this.serveSide && this.far.servingFrom?.(this.serveSide))) this.far.beginPoint(info(FAR));
    if (this.nearAI) this.nearAI.beginPoint(info(NEAR));
    if (this._hurryFar && this.server === FAR) this.far.hurryServe?.();
    this._hurryFar = false;
  }

  // (closing pass) The CPU's short serve routine (aiPlayer.js BRISK): a person
  // is playing, and it is no big moment (a set or match point keeps the full
  // routine). AI-vs-AI play keeps its routine exactly.
  _briskServe() {
    if (!this.nearIsHuman || this.mode !== 'match') return false;
    const s = this.score;
    return !(s && (s.setPointFor !== null || s.matchPointFor !== null));
  }

  // (closing pass) In the pause after a point, when the CPU serves the next
  // one: it starts walking to its stance and through its routine EARLY_SERVE
  // s before the pause ends (its reaction over, or cut that short), so the
  // serve comes ~2 s after you are in place instead of ~7.6 s. A person
  // playing only; the score's caption is up from callDelay, well before.
  _earlyServe() {
    if (this._farEarly || !this.nearIsHuman || this.mode !== 'match' || this._next !== 'point' || this.review.busy) return;
    const s = this.score;
    if (!s || s.isOver || s.server !== FAR) return;
    const left = this._overTime - this.stateTime;
    const reacting = this.far.mode === 'over' && this.far.time < this.far._overUntil;
    if (left > EARLY_SERVE.from || (reacting && left > EARLY_SERVE.cut)) return;
    this._farEarly = s.serveSide;
    this.far.beginPoint({ serving: true, receiving: false, serveSide: s.serveSide, serveNumber: 1, instant: false, brisk: this._briskServe() });
  }

  _enterReady() {
    this._windDown = -1;
    this.serveGate.held = 0; // (closing fixes) a new serve: its own cap
    this._setState('ready');
    this.ball.stop();
    this.ballHeld = this.server;
    this._tossDeadAt = -1;
    this.toss.disarm();
    if (this.server === NEAR && this.nearIsHuman && this.spawned) this.toss.arm();
    this._refreshBoard();
    this._emit({ type: 'serveReady', server: this.server, serveSide: this.serveSide, serveNumber: this.serveNumber });
    this._emit({ type: 'crowd', kind: 'hush', level: 0 });
    if (this.mode === 'match' && this.serveNumber === 1) this._pressureCall();
  }

  _pressureCall() {
    const s = this.score;
    if (s.isOver) return;
    const mp = s.matchPointFor;
    const sp = s.setPointFor;
    const pts = s.points;
    let text = '';
    // a deciding point (no-ad's 40-40, the Quick tiebreak's 4-4): the game for
    // either player; a set / match point for both of them has no name under it
    // (score.js tests both sides: the far player's match point on a deciding point is called too)
    const both = s.decidingPoint;
    const shared = both && (mp ? s.matchPointBoth : sp ? s.setPointBoth : false);
    if (mp) text = 'MATCH POINT';
    else if (sp) text = 'SET POINT';
    else if (both) text = 'DECIDING POINT';
    else if (s.isBreakPoint) text = 'BREAK POINT';
    else if (!s.isTiebreak && pts.near >= 3 && pts.far >= 3) text = pts.near === pts.far ? 'DEUCE' : 'ADVANTAGE';
    if (!text) return;
    const who = shared || text === 'DECIDING POINT' ? null : mp || sp || (text === 'BREAK POINT' ? s.receiver : null) || (text === 'ADVANTAGE' ? (pts.near > pts.far ? NEAR : FAR) : null);
    const sub = who ? `${this.names[who]}${both ? ' · DECIDING POINT' : ''}` : shared ? 'BOTH WAYS · DECIDING POINT' : '';
    this._emit({ type: 'call', text, sub, tone: 'info', seconds: 1.8 });
  }

  // Rally practice: the partner feeds a new ball after a short pause.
  // The warm-up lesson (src/ui/tutorial.js): a step is done, so the
  // practice partner (rally practice; serve practice's receiver) ends the
  // rally kindly: it plays `shots` more of your balls, then lets the next one
  // go (it is yours: the point ends as any other, the next feed or serve
  // comes). Only in practice, only while a rally is on.
  windDown(shots = 0) {
    if ((this.mode !== 'rally' && this.mode !== 'serve') || this.state !== 'live') return false;
    this._windDown = Math.max(0, shots | 0);
    return true;
  }

  _enterRallyReady(first = false) {
    this._windDown = -1;
    this._setState('ready');
    this.server = FAR;
    this.serveSide = 'deuce';
    this.serveNumber = 1;
    this.referee = null;
    this.ball.stop();
    this.ballInPlay = false;
    this.ballHeld = FAR;
    if (first) {
      this.spawned = !this.nearIsHuman;
      this._requestSpawn(this._spotFor());
      this.far.beginPoint({ serving: false, receiving: true, serveSide: 'deuce', serveNumber: 1 });
    }
    this._feedAt = first ? 1.2 : 0.2;
    this._feedAsked = false;
    this.rally.count = 0;
    this._refreshBoard();
  }

  // ---------------------------------------------------------------- drill --

  // The ball machine's next ball: you in place at the rally spot, the CPU player aside.
  _enterDrillReady(first = false) {
    this._setState('ready');
    this.server = FAR;
    this.serveSide = 'deuce';
    this.serveNumber = 1;
    this.referee = null;
    this.ball.stop();
    this.ballInPlay = false;
    this.ballHeld = null;
    this._drillScored = false;
    if (first) {
      this.spawned = !this.nearIsHuman;
      this._requestSpawn(this._spotFor());
      this.far.placeAt?.(this._aside, 0);
      this._feedAt = this.time + DRILL.firstFeed;
      this._lastFeed = -Infinity;
    } else {
      this._feedAt = Math.max(this._lastFeed + this.drill.interval, this.time);
      // Approach + volley: the ball to volley is next but you are still back: say so (the machine feeds another approach ball until you move up)
      if (this.nearIsHuman && this.drill.volleyNext && this.headWorld.z > DRILL.volleyFrom) this._emit({ type: 'call', text: MOVE_UP.text, sub: MOVE_UP.sub, tone: 'info', seconds: 2.5, prompt: true, drill: true });
    }
  }

  // Feed: the machine launches the pattern's next ball (drill.js nextFeed).
  _drillFeed() {
    if (this.drill.fed >= DRILL.balls) return;
    const f = this.drill.nextFeed(this.headWorld, this.ball.surface);
    this._lastFeed = this.time;
    this.ball.launch(f.position, f.velocity, f.spin);
    this.ballHeld = null;
    this.ballInPlay = true;
    this._drillScored = false;
    this._onHit(FAR, this.ball.state.position, this.ball.state.velocity, this.ball.state.spin, { quality: 'sweet', stroke: null, human: false, machine: true });
    this._emit({ type: 'drillFeed', kind: f.kind, zone: this.drill.active, zoneName: this.drill.zoneName });
  }

  // Your return's first bounce beyond the net: score it, decide the ball.
  _drillLanded(p, inCourt) {
    const res = this.drill.land(p.x, p.z, inCourt, this._drillKmh);
    this._drillScored = true;
    this._emit({ type: 'drillScore', result: res, score: this.drill.score, streak: this.drill.streak, position: p.clone ? p.clone() : p });
    this._decide({ type: 'point', winner: inCourt ? NEAR : FAR, reason: inCourt ? 'in' : 'out', call: inCourt ? null : 'OUT' }, null);
  }

  // Serve practice: your serve's first bounce (null: into the net), in the box or not.
  _drillServeLanded(p, inBox) {
    this._drillScored = true;
    const res = this.drill.land(p ? p.x : 0, p ? p.z : 0, inBox, this._lastServeKmh);
    this._emit({ type: 'drillScore', result: res, score: this.drill.score, streak: this.drill.streak, position: p && p.clone ? p.clone() : null, serve: true });
    this._refreshBoard();
  }

  _decide(d, ev, margin = null) {
    if (this.state !== 'live') return;
    // an opponent's ball you did not return: why (the session report)
    this._missKind = '';
    if (this.nearIsHuman && d.type === 'point' && d.winner === FAR && this.lastHitBy === FAR) {
      const C = this.assistCfg && this.assistCfg.contact.zone ? this.assistCfg.contact : null;
      this._missKind = this._miss.classify(diag, C ? C.minSwing : MISS_SWING, C ? C.headR : MISS_HEAD_R); // (the opponent's reaction reads it: _lostOnOwnError)
      this._coachBall(false);
    } else this._miss.end();
    this._coachTiming(); // (a missed ball's swing is over; a returned one's was followed on)
    this._landingOff();
    const r = this.referee;
    const rallyLength = r ? r.rallyLength : 0;
    this._emit({ type: 'decision', decision: d, server: this.server, serveSide: this.serveSide, serveNumber: this.serveNumber, rallyLength, margin });
    if (this.mode === 'match' && d.type === 'point') this._board({ sub: rallyLength >= 3 ? `RALLY ${rallyLength}` : '' });
    this._setState('pointOver');
    this._overTime = GAME.pointOver;
    this._next = 'point';
    const closeSub = margin !== null && Math.abs(margin) < GAME.closeCall ? `${Math.max(1, Math.round(Math.abs(margin) * 100))} cm ${margin < 0 ? 'out' : 'in'}` : '';

    if (this.mode === 'drill') {
      // no score to lose, no faults: the next ball comes at the machine's interval
      this._overTime = DRILL.gap;
      this._next = 'drill';
      // a fed ball that went out or into the net without you touching it is nobody's: no score,
      // the streak stands, and the machine feeds another in its place
      if (!this._drillScored && r && r.lastHitter === FAR && (d.reason === 'out' || d.reason === 'net')) {
        this.drill.voidBall();
        this._refreshBoard();
        return;
      }
      // (every scored ball says how it went: the presenter's callout, from drillScore)
      const kind = d.reason === 'net' ? 'net' : d.reason === 'out' ? 'out' : 'miss';
      const over = this.drill.decided(this._drillScored, kind);
      if (!this._drillScored) this._emit({ type: 'drillScore', result: this.drill.lastResult, score: this.drill.score, streak: this.drill.streak, position: null });
      if (over) this._next = 'drillOver';
      this._refreshBoard();
      return;
    }

    if ((d.type === 'fault' || d.reason === 'double-fault') && this.mode === 'serve' && this.server === NEAR && !this._drillScored) this._drillServeLanded(null, false); // (into the net: no bounce)

    if (this.mode === 'rally') {
      this._overTime = GAME.feedDelay;
      this._next = 'feed';
      if (this.rally.count > this.stats.longestRally) this.stats.longestRally = this.rally.count;
      if (d.call) this._emit({ type: 'call', text: d.call, sub: closeSub, tone: 'out', seconds: 1.2 });
      this._emit({ type: 'call', text: `RALLY ${this.rally.count}`, sub: `Best ${this.rally.best}`, tone: this.rally.count >= this.rally.best && this.rally.count > 2 ? 'good' : 'info', seconds: 1.4 });
      this._emit({ type: 'crowd', kind: this.rally.count >= 8 ? 'applause' : 'none', level: Math.min(1, this.rally.count / 15) });
      this._refreshBoard();
      return;
    }

    if (d.type === 'fault') {
      this.stats.faults++;
      this.serveNumber = 2;
      this._overTime = GAME.faultPause;
      this._next = 'second';
      this._emit({ type: 'call', text: 'FAULT', sub: closeSub || (d.reason === 'net' ? 'Net' : ''), tone: 'fault', seconds: 1.3 });
      this._emit({ type: 'say', text: 'Fault' });
      if (this.mode === 'match') this.review.onDecision(d, rallyLength, closeSub); // a challenge may hold the second serve
      return;
    }
    if (d.type === 'let') {
      this.stats.lets++;
      this._overTime = GAME.letPause;
      this._next = 'let';
      this._emit({ type: 'call', text: 'LET', sub: this.serveNumber === 1 ? 'First serve' : 'Second serve', tone: 'let', seconds: 1.3 });
      this._emit({ type: 'say', text: 'Let' });
      return;
    }

    // a point: scored now, or once a challenge has had its chance (review.js)
    const at = this.events.length;
    if (this.mode === 'match' && this.review.onDecision(d, rallyLength, closeSub)) {
      // the line call first, then the offer ("OUT", then "CHALLENGE?" over it until the offer ends)
      const offer = this.events.length > at ? this.events.splice(at) : null;
      const c = this._pointCall(d);
      if (d.call === 'OUT' || d.reason === 'double-fault') this._emit({ type: 'say', text: d.reason === 'double-fault' ? 'Double fault' : 'Out' });
      if (c.text) this._emit({ type: 'call', text: c.text, sub: closeSub, tone: c.tone, seconds: 1.6 });
      if (offer) for (let i = 0; i < offer.length; i++) this._emit(offer[i]);
      return;
    }
    this._scorePoint(d, rallyLength, closeSub);
  }

  // The caption for a point's ending ({text, tone}).
  _pointCall(d) {
    let text = '';
    let tone = d.winner === NEAR || !this.nearIsHuman ? 'good' : 'bad';
    if (d.reason === 'ace') text = `ACE · ${Math.round(this._lastServeKmh)} km/h`;
    else if (d.reason === 'double-fault') {
      text = 'DOUBLE FAULT';
      tone = 'fault';
    } else if (d.call === 'OUT') {
      text = 'OUT';
      tone = 'fault';
    } else if (d.call === 'NET') {
      text = 'NET';
      tone = 'fault';
    } else if (d.reason === 'service-winner') text = 'SERVICE WINNER';
    else if (d.reason === 'winner') text = 'WINNER';
    else if (d.reason === 'double-hit') text = 'DOUBLE HIT';
    else if (d.reason === 'volleyed-serve') text = 'POINT';
    return { text, tone };
  }

  // Score a point (called: its line call and caption were already made,
  // while a challenge had its chance).
  // said: its "Out" / "Double fault" was already spoken (an overturned call's verdict)
  _scorePoint(d, rallyLength, closeSub, called = false, said = called) {
    this.stats.points++;
    if (rallyLength > this.stats.longestRally) this.stats.longestRally = rallyLength;
    if (d.reason === 'ace') this.stats.aces++;
    if (d.reason === 'double-fault') {
      this.stats.doubleFaults++;
      this.stats.faults++;
    }
    const winner = d.winner;
    const humanWon = this.nearIsHuman && winner === NEAR;
    if (d.reason === 'double-fault' && this.nearIsHuman && winner === FAR && this.assist === 'off' && !this.serveHelp && !this._serveTold && this.mode === 'match' && !this.opts.tournament && ++this._ownDoubles >= SERVE_OFFER.faults) {
      this._serveTold = true;
      diag.count('serve.helpOffer');
      this._emit({ type: 'call', text: SERVE_OFFER.text, sub: SERVE_OFFER.sub, key: SERVE_OFFER.key, tone: 'info', seconds: 7, prompt: true, coach: { dir: 'serve' } });
    }
    else if (this.assist === 'off' && !this._simTold && this.nearIsHuman && winner === FAR && this.mode === 'match' && !this.opts.tournament && (d.reason === 'winner' || d.reason === 'ace') && ++this._ownMisses >= SIM_OFFER.misses && this._wonPts < SIM_OFFER.won * (this._allPts + 1)) {
      this._simTold = true;
      diag.count('sim.lightOffer');
      this._emit({ type: 'call', text: SIM_OFFER.text, sub: SIM_OFFER.sub, key: SIM_OFFER.key, tone: 'info', seconds: 7, prompt: true, coach: { dir: 'sim' } });
    }
    const { text, tone } = this._pointCall(d);
    const sub = closeSub;
    if (!said && (d.call === 'OUT' || d.reason === 'double-fault')) this._emit({ type: 'say', text: d.reason === 'double-fault' ? 'Double fault' : 'Out' });

    let scoreEvents = [];
    let excitement = 0.25 + Math.min(0.45, rallyLength * 0.045);
    if (d.reason === 'ace' || d.reason === 'winner') excitement += 0.2;
    if (humanWon) excitement += 0.12;
    if (this.mode === 'match') {
      const breakPoint = this.score.isBreakPoint;
      this._wasBreakPoint = breakPoint;
      const setPoint = this.score.setPointFor;
      this._wasSetPoint = setPoint !== null;
      scoreEvents = this.score.pointWonBy(winner);
      // (round 8) a match you won, against whom and on which Play style: the coach's ladder (coach.js noteMatch)
      const decided = scoreEvents.find((x) => x.type === 'match');
      if (decided && this.nearIsHuman) this.coach.noteMatch(decided.winner === NEAR, this.difficulty, this.assist);
      // (round 9 final) your shot the edge shaped ended the point out or in the net: the report counts it
      if (this._edgeHit && winner === FAR && (d.call === 'OUT' || d.call === 'NET') && this.referee && this.referee.lastHitter === NEAR) diag.count('coach.edgeOut');
      this._edgeHit = false;
      if (this._ownRally && this.coachActive) this.coach.noteIn(winner === NEAR);
      this._ownRally = false;
      this._allPts++;
      if (humanWon) this._wonPts++;
      let offered = false;
      if (this.coachActive) {
        const e0 = this.coach.edge;
        this.coach.notePoint(humanWon, this._edgeOk);
        this._reliefStep();
        if (this.coach.edge !== e0) this._coachDiag();
        // (round 9 final) the first time in a match the edge comes on: one caption between points (presenter: a notice)
        if (this.coach.edge > 0 && !this._edgeTold && this.coachEdgeOn) {
          this._edgeTold = true;
          diag.count('coach.edgeOn');
          this._emit({ type: 'call', text: EDGE_NOTICE.text, sub: EDGE_NOTICE.sub, key: EDGE_NOTICE.key, tone: 'info', seconds: 7, prompt: true, coach: { dir: 'edge' } });
        }
        // after a game: ready for more, or want more help? (coach.js; once a session each, an instruction card)
        // (audit pass: and at a change of ends, a tiebreak's too: a player who takes nearly every point is offered the next opponent there)
        const ends = scoreEvents.some((x) => x.type === 'change-ends');
        const gameEnd = scoreEvents.some((x) => x.type === 'game');
        if (gameEnd || ends) {
          // (where the next opponent is in the menu: the first page once the match is over, else Match › Opponent)
          const over = scoreEvents.some((x) => x.type === 'match');
          let sug = this.coach.afterGame({ style: this.assist, difficulty: this.difficulty, matchOver: over, changeEnds: ends, midGame: !gameEnd, tournament: !!this.opts.tournament, nextEvent: this.opts.nextEvent || '' });
          // in a tournament a level up is the next tournament, not a menu path that leaves this one (opts.nextEvent: its name, or none)
          // (round 9: an easier opponent, coach.js, is no suggestion in a tournament)
          if (sug && sug.difficulty && this.opts.tournament) sug = sug.dir === 'up' && this.opts.nextEvent ? { ...sug, key: `After this one, the ${this.opts.nextEvent}`, event: this.opts.nextEvent } : null;
          if (sug) {
            diag.count('coach.suggest');
            offered = over;
            this._coachSuggest = sug;
            this._emit({ type: 'call', text: `${sug.sub}: ${sug.key}`, sub: sug.sub, tone: 'info', seconds: 6, prompt: true, coach: over ? { ...sug, matchOver: true } : sug }); // (match point: a line on the end screen, presenter.js)
          }
        }
      }
      // a match lost heavily: a line on its end card (coach.js afterLoss: a level down, or more help)
      if (decided && !offered && this.nearIsHuman && decided.winner === FAR && !this.opts.tournament && this.coachOn) {
        const sug = this.coach.afterLoss(this._wonPts, this._allPts, this.difficulty, this.assist);
        if (sug) {
          diag.count('coach.lossOffer');
          this._emit({ type: 'call', text: `${sug.sub}: ${sug.key}`, sub: sug.sub, tone: 'info', seconds: 6, prompt: true, coach: { ...sug, matchOver: true } });
        }
      }
      if (breakPoint) excitement += 0.12;
      const game = scoreEvents.find((x) => x.type === 'game');
      const set = scoreEvents.find((x) => x.type === 'set');
      const match = scoreEvents.find((x) => x.type === 'match');
      this._emit({ type: 'score', snapshot: this.score.snapshot(), events: scoreEvents, winner });
      if (text && !called) this._emit({ type: 'call', text, sub, tone, seconds: 1.6 });
      if (match) {
        const w = match.winner;
        const sets = this.score.scoreText(w); // ('6–4', '7–6(5)', a tiebreak-only match's '7–5')
        this._emit({ type: 'call', text: 'GAME, SET & MATCH', sub: `${this.names[w]} ${this.nearIsHuman ? (w === NEAR ? 'win' : 'wins') : 'wins'} ${sets}`, tone: this.nearIsHuman && w !== NEAR ? 'bad' : 'good', seconds: 4 });
        excitement = 1;
        this._overTime = GAME.gameOver;
        this._next = 'match';
      } else if (set) {
        this._emit({ type: 'call', text: 'SET', sub: `${this.names[set.winner]} ${set.games[set.winner === NEAR ? 0 : 1]}–${set.games[set.winner === NEAR ? 1 : 0]}`, tone: 'good', seconds: 2.4 });
        excitement = Math.max(excitement, 0.9);
        this._overTime = this.nearIsHuman ? GAME.setBreak : GAME.gameOver;
      } else if (game) {
        const g = game.games;
        this._emit({ type: 'call', text: game.broken ? 'BREAK' : 'GAME', sub: `${this.names[game.winner]} · ${g[0]}–${g[1]}`, tone: 'good', seconds: 2.0 });
        excitement += 0.15;
        this._overTime = GAME.gameOver;
      }
      if (setPoint && set) excitement = Math.max(excitement, 0.9);
      this._pendingSay = this.score.callText(this.voiceNames);
      this._pendingSayAt = GAME.callDelay;
    } else {
      // serve practice: no score, the stats are the scoreboard
      this.practice.serveSide = this.practice.serveSide === 'deuce' ? 'ad' : 'deuce';
      if (text) this._emit({ type: 'call', text, sub, tone, seconds: 1.5 });
    }
    excitement = Math.min(1, excitement);
    const crowd = d.reason === 'double-fault' ? 'groan' : excitement > 0.8 ? 'bigApplause' : 'applause';
    this._emit({ type: 'crowd', kind: crowd, level: excitement });
    // the situation the players react to (src/ai/aiPlayer.js _react): the
    // rally, a break point, a net cord on the deciding ball, a call
    // overturned (review.js scores those with said && !called)
    const ref = this.referee;
    // a net cord: the deciding ball clipped the tape, went over and won its
    // hitter the point (one that dropped back, or a second serve that clipped
    // and landed out, is the hitter's error: its own reaction)
    const netCord = !!(ref && ref.netTouched && ref.netKind === 'tape' && winner === ref.lastHitter);
    const how = { winner, reason: d.reason, rally: rallyLength, breakPoint: this.mode === 'match' && this._wasBreakPoint, setPoint: this.mode === 'match' && this._wasSetPoint, netCord, overturned: said && !called, humanError: this._lostOnOwnError(d) };
    this.far.onPointOver?.(how);
    this.nearAI?.onPointOver?.(how);
    // a tournament final you won (opts.gracious): the opponent raises a hand to you, a gracious loser
    if (this.opts.gracious && this.nearIsHuman && this.mode === 'match' && this.score.isOver && this.score.winner === NEAR) this.far.setReaction?.('celebrate', 'apology', 5);
    this._refreshBoard();
  }

  // Did a person playing with help (Easy, Assisted) lose the point by their
  // own error: a ball of theirs out or in the net, a double fault, a failed
  // return, or a ball they swung at and missed? The opponent then reacts
  // quietly (aiPlayer._react): against a struggling first-timer most points
  // it wins are such. Never with no person playing (AI vs AI is untouched).
  _lostOnOwnError(d) {
    if (!this.nearIsHuman || (this.assist !== 'easy' && this.assist !== 'full') || d.winner !== FAR) return false;
    const r = d.reason;
    if (r === 'out' || r === 'net' || r === 'double-fault' || r === 'service-winner' || r === 'double-hit') return true;
    // the opponent's ball beat you: a miss if you swung at it (MissTracker: not 'noSwing')
    return (r === 'winner' || r === 'ace') && !!this._missKind && this._missKind !== 'miss.noSwing';
  }

  _tick(dt) {
    if (this._pendingSay && this.state === 'pointOver' && this.stateTime >= this._pendingSayAt) {
      this._emit({ type: 'say', text: this._pendingSay });
      this._pendingSay = null;
    }
    switch (this.state) {
      case 'toss':
        // (Easy's hanging toss has no timeout: it floats down, then drops: _hangEnd)
        if (this._tossDeadAt >= 0 ? this.stateTime - this._tossDeadAt >= GAME.tossBounceHold : this.stateTime >= GAME.tossTimeout && this._hang.phase === 'off') {
          if (this.mode === 'rally') {
            this._enterRallyReady(false);
            break;
          }
          // nobody hit the toss: the ball returns to the server's hand, no penalty
          this.stats.tossRetries++;
          if (this.server === NEAR && this.nearIsHuman) {
            diag.count('toss.unhit');
            if (this.coachActive && this._hangCfg()) {
              this.coach.noteToss(false); // two in a row: the next one floats slower (coach.js)
              this._coachDiag();
            }
            if (this._tossReach.active) this._tossReachDone();
          }
          this._emit({ type: 'tossRetry', by: this.server });
          if (this.server !== NEAR || !this.nearIsHuman) {
            this._beginPointAIs();
          }
          this._enterReady();
        }
        break;
      case 'ready':
        if (this.mode === 'rally' && this.spawned && !this._feedAsked && this.stateTime >= this._feedAt) {
          this._feedAsked = true;
          this.far.beginFeed?.({});
        }
        // (never while you are being moved: a re-centre's fade; spawnDone then holds it a moment more)
        if (this.mode === 'drill' && this.spawned && !this.spawnRequest && this.time >= this._feedAt) this._drillFeed();
        break;
      case 'pointOver':
        if (this.review.busy && this.review.update(dt)) break; // a challenge's offer or its review holds the point
        this._earlyServe();
        if (this.stateTime >= this._overTime) this._afterPoint();
        break;
      case 'matchOver':
        if (!this.nearIsHuman && this.stateTime >= GAME.exhibitionRestart) this.restart();
        break;
      default:
        break;
    }
  }

  _afterPoint() {
    if (this._pendingSay) {
      this._emit({ type: 'say', text: this._pendingSay });
      this._pendingSay = null;
    }
    if (this._next === 'feed') return this._enterRallyReady(false);
    if (this._next === 'drill') return this._enterDrillReady(false);
    if (this._next === 'drillOver') {
      // the round is over: its summary (the presenter's card); A / X another round, the menu another pattern
      this._enterDrillReady(false);
      this._setState('drillOver');
      this._refreshBoard();
      this._emit({ type: 'drillOver', summary: this.drill.summary(), pattern: this.drill.pattern, speed: this.drill.speed });
      return;
    }
    if (this._next === 'second' || this._next === 'let') {
      // same server, same side; nobody respawns unless the human is out of position
      this.referee = null;
      this._drillScored = false;
      this.ballInPlay = false;
      if (this.nearIsHuman && this.server === NEAR) {
        const b = this._boundsServe;
        const h = this.headWorld;
        if (h.x < b.minX || h.x > b.maxX || h.z < b.minZ) {
          const p = this._spawnReq.position.set(THREE.MathUtils.clamp(h.x, b.minX + 0.2, b.maxX - 0.2), 1.7, Math.max(h.z, GAME.serveHeadZ));
          this._requestSpawn(p, false);
        }
      }
      this._beginPointAIs();
      this._enterReady();
      return;
    }
    if (this.mode === 'match' && this.score.isOver) {
      this._setState('matchOver');
      this.toss.disarm();
      this.ballHeld = null;
      this._refreshBoard();
      this._emit({ type: 'matchOver', winner: this.score.winner, sets: this.score.completedSets.map((s) => s.slice()), tiebreaks: this.score.tiebreaks.map((t) => (t ? t.slice() : null)), format: this.format, text: this.score.scoreText(NEAR) });
      return;
    }
    this._enterSetup();
  }

  // ------------------------------------------------------------- board --

  _board(fields) {
    const b = this.board;
    let changed = false;
    for (const k in fields) {
      if (b[k] !== fields[k]) {
        b[k] = fields[k];
        changed = true;
      }
    }
    if (changed) b.version++;
  }

  // Score / practice numbers onto the board. The info strip (last serve or
  // shot speed) and the accent tag (rally length, 2ND SERVE, FINAL) are set
  // where those things happen.
  _refreshBoard() {
    if (this.mode === 'match') {
      const s = this.score;
      // challenges left (the score bug's pips); null with challenges off, so none stay behind
      const ch = this.review.enabled;
      const fields = { snapshot: s.snapshot(), names: this.names, mode: 'match', chNear: ch ? this.review.left(NEAR) : null, chFar: ch ? this.review.left(FAR) : null };
      if (this.state === 'matchOver') fields.sub = 'FINAL';
      else if (this.state === 'ready') fields.sub = this.serveNumber === 2 ? '2ND SERVE' : this._roundBoardTag();
      this._board(fields);
    } else if (this.mode === 'rally') {
      this._board({ snapshot: null, names: this.names, mode: 'rally', info: `Rally ${this.rally.count}`, sub: `BEST ${this.rally.best}`, chNear: null, chFar: null });
    } else if (this.mode === 'drill') {
      // the ball machine: the big board's two rows carry the score and the bests (drill.js)
      const D = this.drill;
      const best = D.bestNow;
      const rows = this._drillRows || (this._drillRows = { near: '', far: '' });
      const near = `SCORE ${D.score}${D.multiplier > 1 ? `  ×${D.multiplier}` : ''}`; // (a streak of 2 is still ×1: no "×1")
      const far = `STREAK ${D.bestStreak} · BEST ${Math.max(best, D.score)}`;
      if (rows.near !== near || rows.far !== far) this._drillRows = { near, far }; // (a new object only when the text changes: the board compares it)
      // (the round over: the prompt for another stays here and on the counter once the card has gone)
      this._board({ snapshot: null, names: this._drillRows, mode: 'drill', info: this.state === 'drillOver' ? DRILL_AGAIN : `Target: ${D.zoneName}`, sub: `BALL ${Math.min(DRILL.balls, D.fed)}/${DRILL.balls}`, chNear: null, chFar: null });
    } else {
      const st = this.stats;
      const pct = st.serves ? Math.round((100 * st.servesIn) / st.serves) : 0;
      this._board({
        snapshot: null,
        names: this.names,
        mode: 'serve',
        chNear: null,
        chFar: null,
        info: this.practiceTargets ? `In ${st.servesIn}/${st.serves} (${pct} %) · Target ${this.drill.zoneName} · ${this.drill.score} pts` : `In ${st.servesIn}/${st.serves} (${pct} %)`,
        sub: st.lastServeKmh ? `${Math.round(st.lastServeKmh)} KM/H` : '',
      });
    }
    this.board.version++;
  }

  // A tournament match's tag on the side board between points: the round,
  // with the set or the tiebreak when the format has more than one ('' outside a tournament:
  // the board shows SET n / TIEBREAK itself).
  _roundBoardTag() {
    const r = this.roundTag;
    if (!r) return '';
    const s = this.score;
    if (this.format === 'three') return `${r} · ${s.isTiebreak ? 'TIEBREAK' : `SET ${s.setNumber}`}`;
    if (this.format !== 'tiebreak' && s.isTiebreak) return `${r} · TIEBREAK`;
    return r;
  }

  _emit(e) {
    this.events.push(e);
  }
}

const capitalise = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase();

function spinText(topspin) {
  const r = Math.round(Math.abs(rpm(topspin)) / 10) * 10;
  if (r < 150) return 'flat';
  return `${r} rpm ${topspin > 0 ? 'topspin' : 'slice'}`;
}

// Easy: a swing at the ball whose real impact would have separated (a late
// swing at a ball already going away, a racket moving with the ball) still
// sends it back: an impact result with a clean, centred hit (the launch
// itself is the assisted one; this only feeds the sound, the haptics and the
// spin sense).
function easyImpact(st, racketV, swingScale) {
  const n = racketV.length() * swingScale;
  return {
    velocity: st.velocity.clone().negate(),
    spin: new THREE.Vector3(),
    separating: false,
    quality: { region: 'sweet', offCentre: 0 },
    sting: 0,
    normalSpeed: Math.max(4, n + st.velocity.length() * 0.5),
  };
}
