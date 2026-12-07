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
// Play style (opts.assist: 'full' | 'light' | 'off', src/game/assist.js):
// with help on, the human's racket is swept with the contact assist, every
// human contact gets the aim / serve assist, the toss follows the level, the
// Beginner feeds a human (AIPlayer.setFeeding) and `landing` predicts where
// the opponent's ball will bounce, a little each frame, for the court ring.
// 'off' (the default here; the settings default is 'full') touches none of
// it: seeded runs are bit-identical to the game before the Play style.
import * as THREE from 'three';
import { NEAR, FAR, other, zSign, COURT, SURFACES, kmh, rpm } from '../core/constants.js';
import { BallSim } from '../physics/ballSim.js';
import { spinComponents } from '../physics/flight.js';
import { Referee, isIn, serviceBox, LINE_TOLERANCE } from './referee.js';
import { MatchScore } from './score.js';
import { RacketRig } from '../racket/racketRig.js';
import { sweepBall, sweepBallAssisted, resolveImpact, impactHaptics } from '../racket/racketPhysics.js';
import { assistLevel, assistConfig, sweepOptions, adjustContact, assistShot, makeAssistOut, serveKind, contactAboveEyes } from './assist.js';
import { Predictor, makePrediction } from '../physics/ballSim.js';
import { ServeToss } from '../player/serveToss.js';
import { defaultBounds } from '../player/locomotion.js';
import { createOpponent } from './opponent.js';
import { LineReview } from './review.js';

export const GAME = Object.freeze({
  maxDt: 1 / 30, // a longer frame is clamped (slow motion beats tunnelling)
  hitCooldown: 0.1, // s between two racket contacts
  pointOver: 2.6, // s from the decision to the next point
  gameOver: 4.0, // ... after a game
  setBreak: 8.0, // ... after a set that is not the last, with a person playing (the set-break card; A / X skips it)
  faultPause: 1.5, // s before the second serve
  letPause: 1.5,
  exhibitionRestart: 10, // s after match point before the exhibition starts again
  aiServeDelay: 1.2, // s after the human is in place before the AI may serve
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
const _aimIn = { from: null, velocity: null, spin: null, head: new THREE.Vector3(), clean: false, serve: null, volley: false, inSpeed: 0 };
const _serveInfo = { server: NEAR, serveSide: 'deuce', second: false };
const VOLLEY_Z = COURT.serviceLine + 1.5; // a contact before the bounce this close to the net is a volley (the Play style's volley)
const _assistOut = makeAssistOut();

// The landing prediction for the court ring: sample intervals flown per frame
// (1/60 s of flight each, ~8 ball sub-steps): a 1.5 s flight is ready in about
// 5 frames, never one big prediction on the opponent's hit frame.
export const LANDING_BUDGET = 20;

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
    this.sets = opts.sets === 3 ? 3 : 1;
    this.difficulty = opts.difficulty || 'club';
    this.hand = opts.hand === 'left' ? 'left' : 'right';
    this.tossAssist = opts.tossAssist !== false;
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
      handed: 'right',
      rng: this.rng,
      cooperative: this.mode === 'rally',
      opponentHanded: this.nearIsHuman ? this.hand : opts.nearHanded || 'right', // cooperative aim, backhand targeting
    });
    this.nearAI = this.nearIsHuman ? null : makeAI({ side: NEAR, skill: opts.nearSkill || 'pro', surface: SURFACE_OF(this.surfaceId), handed: opts.nearHanded || 'right', rng: this.rng });
    // where the opponent's ball will bounce (the court ring): {active, ready,
    // x, z, bounceAt (game time), hitAt, version}; filled over a few frames
    this.landing = { active: false, ready: false, x: 0, z: 0, bounceAt: 0, hitAt: 0, version: 0 };
    this._landingPred = new Predictor();
    this._landingInto = makePrediction();
    this._landingOpts = { maxTime: 4, maxBounces: 1, into: this._landingInto };
    this.lastAssist = null; // the last assisted human shot (tests, debug)
    const who = playerNames({ nearIsHuman: this.nearIsHuman, difficulty: this.difficulty, names: opts.names });
    this.names = who.board;
    this.voiceNames = who.voice;

    this.events = [];
    this.paused = false;
    this.time = 0;
    this.headWorld = new THREE.Vector3(0, 1.7, GAME.rallyHeadZ); // human head (world)
    this.headTracked = false;
    this.spawnRequest = null;
    this._spawnReq = { position: new THREE.Vector3(), yaw: 0, recentre: false }; // recentre: an explicit A/X re-centre
    this._boundsNormal = defaultBounds();
    this._boundsServe = { ...this._boundsNormal };
    this._ballEvents = [];
    this._hitState = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), spin: new THREE.Vector3() };
    this._ctxBall = { position: this.ball.state.position, velocity: this.ball.state.velocity, spin: this.ball.state.spin };
    this._ctx = { time: 0, ball: null, ballLive: false, opponentPosition: new THREE.Vector3(), phase: 'idle', canServe: false };
    this._tossOpts = { assist: true, ideal: false, racketSide: 1, headWorld: this.headWorld, forwardDir: FORWARD, contactAboveHead: 0 };
    this.board = { version: 0, snapshot: null, names: this.names, info: '', sub: '', mode: this.mode };
    this.stats = this._freshStats();
    // line-call challenges and their review (src/game/review.js): off unless
    // asked for; the CPU's choices use their own generator, never this.rng
    this.review = new LineReview(this, { enabled: !!opts.challenges, autoReplay: !!opts.autoReplay, rng: makeRng(((opts.seed ?? 7) ^ 0x5bd1e995) >>> 0) });
    this.restart();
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
    if (s.challenges !== undefined) this.review.enabled = !!s.challenges;
    if (s.autoReplay !== undefined) this.review.autoReplay = !!s.autoReplay;
    if (s.assist !== undefined && assistLevel(s.assist) !== this.assist) {
      this.assist = assistLevel(s.assist);
      this.assistCfg = assistConfig(this.assist);
      if (!this.assistCfg) this._landingOff();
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
    if (s.sets !== undefined && (s.sets === 3 ? 3 : 1) !== this.sets) {
      this.sets = s.sets === 3 ? 3 : 1;
      if (this.mode === 'match') restart = true;
    }
    if (restart) this.restart();
    else this._applyFeeding();
    return restart;
  }

  // The Beginner feeds a human who plays with help (src/ai/profiles.js FEEDING).
  _applyFeeding() {
    const on = this.nearIsHuman && this.difficulty === 'rookie' && this.mode !== 'rally' && !!(this.assistCfg && this.assistCfg.feed);
    this.far.setFeeding?.(on);
  }

  // A fresh match (or practice session) in the current mode.
  restart() {
    const first = this.opts.firstServer || (this.rng() < 0.5 ? NEAR : FAR);
    this.score = new MatchScore({ setsToWin: this.sets === 3 ? 2 : 1, firstServer: this.mode === 'serve' ? NEAR : first });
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
    this._cooldown = 0;
    this._tossDeadAt = -1;
    this._started = false;
    this.toss.disarm();
    this.lastHitBy = null;
    this.board.mode = this.mode;
    this._emit({ type: 'restart', mode: this.mode });
    if (this.mode === 'rally') this._enterRallyReady(true);
    else this._enterSetup();
    this._refreshBoard();
  }

  // ------------------------------------------------------------- queries --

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
        return this.mode === 'rally' ? 'idle' : 'serve';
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

  // The rig jumped (snap turn / teleport): racket and toss velocities restart.
  rigJumped() {
    this.racket.reset();
    this.toss.resetTracking();
  }

  // A/X: re-centre to the current spot and/or skip the wait after a point.
  skip() {
    if (this.state === 'pointOver' && this.review.busy) {
      this.review.challenge(NEAR); // a challenge on offer, or skip the replay to the verdict
      return;
    }
    if (this.state === 'pointOver') this.stateTime = Math.max(this.stateTime, this._overTime);
    else if (this.state === 'matchOver') this.restart();
    else if (this.state === 'ready' && this.nearIsHuman) this._requestSpawn(this._spotFor(), true);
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
      this.racket.update(human.racketGrip || null, dt);
      this._humanToss(dt, human);
    }

    this._stepBall(dt, human);
    if (this.landing.active) this._landingStep();
    this._updateAI(this.far, dt, human);
    if (this.nearAI) this._updateAI(this.nearAI, dt, null);
    this._tick(dt);
  }

  _humanToss(dt, human) {
    if (!(this.state === 'ready' && this.server === NEAR && this.spawned && this.toss.armed)) return;
    if (human.canAct === false) {
      this.toss.resetTracking();
      return;
    }
    // Play style: Assisted = the ideal toss, Light = the toss assist, off = the setting
    this._tossOpts.assist = this.assist === 'light' ? true : this.tossAssist;
    this._tossOpts.ideal = !!(this.assistCfg && this.assistCfg.toss === 'ideal');
    this._tossOpts.racketSide = this.hand === 'right' ? 1 : -1;
    this._tossOpts.contactAboveHead = this.reach > 0 ? contactAboveEyes(this.reach) : 0;
    const ev = this.toss.update(dt, human.offGrip || null, human.off || NO_BUTTONS, this._tossOpts);
    if (!ev) return;
    this.ball.launch(ev.position, ev.velocity, ZERO);
    this.ballHeld = null;
    this.ballInPlay = true;
    this._tossDeadAt = -1;
    this._setState('toss');
    this._emit({ type: 'toss', by: NEAR, drop: !!ev.drop, assisted: !!ev.assisted, ideal: !!ev.ideal, position: ev.position.clone(), velocity: ev.velocity.clone() });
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
    if (human && this.racket.valid && this._cooldown <= 0 && this._racketCanHit()) {
      ball.acceleration(_acc);
      if (this._assistSweep()) contact = sweepBallAssisted(ball.state, this.racket.prevPose, this.racket.pose, dt, _acc, sweepOptions(this.assistCfg, _sweepOpts));
      else contact = sweepBall(ball.state, this.racket.prevPose, this.racket.pose, dt, _acc);
    }
    if (!contact) {
      ball.step(dt, ev);
      this._ballEventsToGame(ev);
      return;
    }
    if (contact.time > 0) ball.step(contact.time, ev);
    let bounced = false;
    for (let i = 0; i < ev.length; i++) if (ev[i].type !== 'net') bounced = true;
    this._ballEventsToGame(ev);
    ev.length = 0;
    // the contact happened rest s before the end of this frame (this.time):
    // the AIs must fly their prediction from there
    const rest = dt - contact.time;
    if (ball.active && this._racketCanHit()) this._humanContact(contact, bounced, this.time - rest);
    if (rest > 0 && ball.active) {
      ball.step(rest, ev);
      this._ballEventsToGame(ev);
    }
  }

  // Is the ball a rally or serve ball the Play style helps with? (A dead
  // ball after the decision is plain physics.)
  _assistBall() {
    if (!this.assistCfg) return false;
    if (this.state === 'live') return true;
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
    const cfg = this._assistBall() ? this.assistCfg : null;
    if (cfg && contact.assist) adjustContact(contact, cfg);
    const racketV = this.racket.pointVelocity(contact.pointWorld, _rv);
    const res = resolveImpact({ ballVelocity: st.velocity, ballSpin: st.spin, racketPointVelocity: racketV, contact, swingScale: this.swingScale });
    if (res.separating) return;
    const from = bounced ? st.position.clone() : contact.ballCenter;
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
      assisted = assistShot(cfg, ai, _assistOut);
      vel = assisted.velocity;
      spin = assisted.spin;
      this.stats.assistedHits++;
      if (a && (a.kind === 'rescue' || a.converted)) this.stats.rescuedHits++;
      this.lastAssist = { kind: a ? a.kind : 'strings', converted: !!(a && a.converted), shift: a ? a.shift || 0 : 0, physicalSpeed: assisted.physicalSpeed, speed: assisted.speed, headSpeed: assisted.headSpeed, heading: assisted.heading, checked: assisted.checked, solved: assisted.solved, target: assisted.target.clone(), serve: !!ai.serve, shot: assisted.shot, serveKind: assisted.serveKind };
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
      at,
    });
  }

  // A hit by either player (ball already launched with the new velocity).
  _onHit(by, position, velocity, spin, info) {
    const speed = velocity.length();
    spinComponents(velocity, spin, _spinOut);
    let serve = false;
    let decision = null;
    if (this.mode === 'rally' && (this.state === 'ready' || this.state === 'toss') && by === FAR) {
      // practice feed: a rally ball that must land in the near court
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
    this.lastHitBy = by;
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
    });
    if (serve && this.mode === 'serve') this._refreshBoard(); // practice: the stats line, with this serve's speed
    else if (serve) {
      const mine = by === NEAR && this.nearIsHuman;
      const who = mine ? 'Your serve' : `${capitalise(this.names[by])} serve`;
      // yours says which serve your swing made (flat / kick / slice: assist.serveKind, from the spin)
      const kind = mine ? serveKind(rpm(_spinOut.topspin), rpm(_spinOut.sidespin)) : '';
      this._board({ info: `${who} ${Math.round(kmh(speed))} km/h${kind ? ` · ${kind}` : ''}`, sub: this.serveNumber === 2 ? '2ND SERVE' : '' });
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

  // A few sample intervals of the prediction per frame (LANDING_BUDGET).
  _landingStep() {
    const L = this.landing;
    if (!L.active || L.ready) return;
    const P = this._landingPred;
    if (!P.advance(LANDING_BUDGET)) return;
    const ev = this._landingInto.events;
    let b = null;
    for (let i = 0; i < ev.length; i++) if (ev[i].type === 'bounce') b = b || ev[i];
    if (!b || b.position.z <= 0) {
      L.active = false; // into the net, or it never reaches your side
      L.version++;
      return;
    }
    L.x = b.position.x;
    L.z = b.position.z;
    L.bounceAt = L.hitAt + b.t;
    L.ready = true;
    L.version++;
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
    const wasServe = r.phase === 'serveFlight';
    const d = r.onBounce(p);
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
    if (ai.side === FAR) {
      if (this.nearIsHuman) ctx.opponentPosition.set(this.headWorld.x, 0, this.headWorld.z);
      else ctx.opponentPosition.copy(this.nearAI.pose.position).setY(0);
    } else ctx.opponentPosition.copy(this.far.pose.position).setY(0);
    ctx.canServe =
      this.state === 'ready' &&
      this.server === ai.side &&
      this.spawned &&
      this.stateTime >= GAME.aiServeDelay &&
      (!human || human.canAct !== false) &&
      this._receiverReady(ai.side);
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
      this.ballHeld = null;
      this.ballInPlay = true;
      this._tossDeadAt = -1;
      this._setState('toss');
      this._emit({ type: 'toss', by: side, drop: false, position: a.position.clone ? a.position.clone() : a.position });
      return;
    }
    if (a.type !== 'hit') return;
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
    if (this.mode === 'rally') return out.set(0, 1.7, GAME.rallyHeadZ);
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
    const info = (side) => ({ serving: this.server === side, receiving: this.server !== side, serveSide: this.serveSide, serveNumber: this.serveNumber, instant });
    this.far.beginPoint(info(FAR));
    if (this.nearAI) this.nearAI.beginPoint(info(NEAR));
  }

  _enterReady() {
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
    if (mp) text = 'MATCH POINT';
    else if (sp) text = 'SET POINT';
    else if (s.isBreakPoint) text = 'BREAK POINT';
    else if (!s.isTiebreak && pts.near >= 3 && pts.far >= 3) text = pts.near === pts.far ? 'DEUCE' : 'ADVANTAGE';
    if (!text) return;
    const who = mp || sp || (text === 'BREAK POINT' ? s.receiver : null) || (text === 'ADVANTAGE' ? (pts.near > pts.far ? NEAR : FAR) : null);
    this._emit({ type: 'call', text, sub: who ? this.names[who] : '', tone: 'info', seconds: 1.8 });
  }

  // Rally practice: the partner feeds a new ball after a short pause.
  _enterRallyReady(first = false) {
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

  _decide(d, ev, margin = null) {
    if (this.state !== 'live') return;
    this._landingOff();
    const r = this.referee;
    const rallyLength = r ? r.rallyLength : 0;
    this._emit({ type: 'decision', decision: d, server: this.server, serveSide: this.serveSide, serveNumber: this.serveNumber, rallyLength, margin });
    if (this.mode === 'match' && d.type === 'point') this._board({ sub: rallyLength >= 3 ? `RALLY ${rallyLength}` : '' });
    this._setState('pointOver');
    this._overTime = GAME.pointOver;
    this._next = 'point';
    const closeSub = margin !== null && Math.abs(margin) < GAME.closeCall ? `${Math.max(1, Math.round(Math.abs(margin) * 100))} cm ${margin < 0 ? 'out' : 'in'}` : '';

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
    if (this.mode === 'match' && this.review.onDecision(d, rallyLength, closeSub)) {
      const c = this._pointCall(d);
      if (d.call === 'OUT' || d.reason === 'double-fault') this._emit({ type: 'say', text: d.reason === 'double-fault' ? 'Double fault' : 'Out' });
      if (c.text) this._emit({ type: 'call', text: c.text, sub: closeSub, tone: c.tone, seconds: 1.6 });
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
  _scorePoint(d, rallyLength, closeSub, called = false) {
    this.stats.points++;
    if (rallyLength > this.stats.longestRally) this.stats.longestRally = rallyLength;
    if (d.reason === 'ace') this.stats.aces++;
    if (d.reason === 'double-fault') {
      this.stats.doubleFaults++;
      this.stats.faults++;
    }
    const winner = d.winner;
    const humanWon = this.nearIsHuman && winner === NEAR;
    const { text, tone } = this._pointCall(d);
    const sub = closeSub;
    if (!called && (d.call === 'OUT' || d.reason === 'double-fault')) this._emit({ type: 'say', text: d.reason === 'double-fault' ? 'Double fault' : 'Out' });

    let scoreEvents = [];
    let excitement = 0.25 + Math.min(0.45, rallyLength * 0.045);
    if (d.reason === 'ace' || d.reason === 'winner') excitement += 0.2;
    if (humanWon) excitement += 0.12;
    if (this.mode === 'match') {
      const breakPoint = this.score.isBreakPoint;
      const setPoint = this.score.setPointFor;
      scoreEvents = this.score.pointWonBy(winner);
      if (breakPoint) excitement += 0.12;
      const game = scoreEvents.find((x) => x.type === 'game');
      const set = scoreEvents.find((x) => x.type === 'set');
      const match = scoreEvents.find((x) => x.type === 'match');
      this._emit({ type: 'score', snapshot: this.score.snapshot(), events: scoreEvents, winner });
      if (text && !called) this._emit({ type: 'call', text, sub, tone, seconds: 1.6 });
      if (match) {
        const w = match.winner;
        const sets = this.score.completedSets.map((s) => (w === NEAR ? `${s[0]}–${s[1]}` : `${s[1]}–${s[0]}`)).join('  ');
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
    this.far.onPointOver?.({ winner, reason: d.reason });
    this.nearAI?.onPointOver?.({ winner, reason: d.reason });
    this._refreshBoard();
  }

  _tick(dt) {
    if (this._pendingSay && this.state === 'pointOver' && this.stateTime >= this._pendingSayAt) {
      this._emit({ type: 'say', text: this._pendingSay });
      this._pendingSay = null;
    }
    switch (this.state) {
      case 'toss':
        if (this._tossDeadAt >= 0 ? this.stateTime - this._tossDeadAt >= GAME.tossBounceHold : this.stateTime >= GAME.tossTimeout) {
          if (this.mode === 'rally') {
            this._enterRallyReady(false);
            break;
          }
          // nobody hit the toss: the ball returns to the server's hand, no penalty
          this.stats.tossRetries++;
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
        break;
      case 'pointOver':
        if (this.review.busy && this.review.update(dt)) break; // a challenge's offer or its review holds the point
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
    if (this._next === 'second' || this._next === 'let') {
      // same server, same side; nobody respawns unless the human is out of position
      this.referee = null;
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
      this._emit({ type: 'matchOver', winner: this.score.winner, sets: this.score.completedSets.map((s) => s.slice()) });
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
      const fields = { snapshot: s.snapshot(), names: this.names, mode: 'match' };
      if (this.review.enabled) {
        fields.chNear = this.review.left(NEAR);
        fields.chFar = this.review.left(FAR);
      }
      if (this.state === 'matchOver') fields.sub = 'FINAL';
      else if (this.state === 'ready') fields.sub = this.serveNumber === 2 ? '2ND SERVE' : '';
      this._board(fields);
    } else if (this.mode === 'rally') {
      this._board({ snapshot: null, names: this.names, mode: 'rally', info: `Rally ${this.rally.count}`, sub: `BEST ${this.rally.best}` });
    } else {
      const st = this.stats;
      const pct = st.serves ? Math.round((100 * st.servesIn) / st.serves) : 0;
      this._board({
        snapshot: null,
        names: this.names,
        mode: 'serve',
        info: `In ${st.servesIn}/${st.serves} (${pct} %) · Best ${Math.round(st.bestServeKmh)} km/h`,
        sub: st.lastServeKmh ? `${Math.round(st.lastServeKmh)} KM/H` : '',
      });
    }
    this.board.version++;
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
