// Presenter: turns TennisGame's state and events into what you see, hear
// and feel. It owns the ball view, the player bodies, the racket and the two
// hands (the off hand, whose fingers follow its trigger and grip and which
// cups the ball while you hold it, and the racket hand wrapped round the
// handle, its index on the trigger), the scoreboard, the courtside speed display,
// the callout toast, the close-call marker, and it routes sounds, haptics
// and crowd reactions. It never changes the game.
//
// Per frame (update): consume game.events (hits, bounces, calls, crowd, voice,
// haptics), pose the meshes from the game's read-only state, redraw the
// scoreboard only when the game's board changed and never while a person
// has a ball in play, redraw the small speed display when its readout
// changed at a moment clear of your own contact (speedBoardSafe), move the
// callout with the head, keep the audio listener on the camera.
// Allocation-free in the steady state; events allocate when they happen.
//
// Headset-only touches (vr = true):
//   - ball legibility: a 6.7 cm ball 24 m away is ~0.16° (about 4 px on a
//     Quest 3) where a real eye resolves it easily, so the ball's MESH (not
//     the simulation, not its shadow) grows with distance from the head,
//     s = clamp(1 + (d - 6) x 0.045, 1, 1.75): life-size within 6 m (all you
//     can hit), never for a ball held in a hand; it eases up and follows a
//     shrinking target at once, so it never pops and is exactly life-size by
//     the time it reaches you. (Desktop views use minBallPixels instead.)
//   - haptics: every racket contact (game 'haptic' events, from
//     impactHaptics), a faint tick on the off hand as the toss leaves it, and
//     a double tick on the racket hand when you win a point
//   - serve hints: the first three times you hold the ball to serve in a
//     session, a quiet note on how to toss for your Play style and where the
//     racket alignment is ("Racket feels off? B / Y › Racket setup › Align
//     to my hand"): a racket that points somewhere unexpected is the most
//     likely reason a person misses, and it can only be set in the headset
//
// Play style cues (game.assistCfg, src/game/assist.js; any view with a
// person playing): a soft ring on the court where the opponent's ball will
// bounce (game.landing, predicted a little each frame), shown when it is
// hit and fading at the bounce, drawn as one more instance of the bounce
// marks (no extra draw call, a few uniforms); and on Assisted the ball
// glows warmer as it comes within reach of your racket hand (the ball
// material's emissive uniforms: nothing drawn, nothing uploaded). On Easy
// (round 5) the ball warms as it comes and turns green CUE.lead s before it
// reaches your hitting spot ("swing now", timed so a swing started on it
// meets the ball; your floating toss is green while it is in reach), the
// same uniforms; your contact draws the ball leaving your strings and easing
// onto its true path over SNAP_S (Easy takes it from where it is); and two
// unhit floating tosses in a row show one line on what to do.
//
// Match summary: per-player stats are counted from the events by
// MatchStats (src/ui/matchStats.js: points, aces, double faults, winners,
// unforced errors, first serves in, points won on the first and second
// serve, break points, net points, the fastest serve, the longest rally).
// At match point the end screen shows them (a winner banner, the score by
// set, the two players compared with bars, the actions waiting for you; in
// the headset it stays until you act, the exhibition's goes after 9 s) and
// the scoreboard's info strip keeps a one-line version until the restart.
// At the end of a set that is not the last, a smaller set-break card shows
// the score in sets and five of the numbers (dropped if the next point
// starts before it could be read). Rally / serve practice keep session
// bests instead, shown as a card (one big number and its tiles) when that
// practice is restarted or left, and as a line on the pause menu
// (sessionLine()).
import * as THREE from 'three';
import { NEAR, FAR, BALL, GRAVITY, kmh } from '../core/constants.js';
import { SCOREBOARD, SIDE_BOARD, LINE_CHAIRS, BALL_KIDS } from '../world/layout.js';
import { BallView } from '../world/ballView.js';
import { castPlayerShadow, createRacketShadow, racketShadowPose, racketShadowLight, RACKET_SHADOW, ShadowQuads, KidShadows, DAY_CAST, LIMB } from '../world/playerShadow.js';
import { planeLit } from '../world/timeOfDay.js';
import { buildShadow } from '../character/bodyMesh.js';
import { SESSIONS } from '../world/timeOfDay.js';
import { PlayerBody } from '../character/playerBody.js';
import { castKit } from '../character/cast.js';
import { BONE } from '../character/skeleton.js';
import { NEAR_SUN, placeSunLineAt, shadeDistance } from '../character/sunLine.js';
import { createRacketMesh } from '../racket/racketModel.js';
import { HitFlash, flashKind } from '../racket/hitFlash.js';
import { createHandMesh, setHandTone, disposeHandMesh, gripHandMount, DEFAULT_HAND_TONE } from '../player/hands.js';
import { twoHandViewMatrix, nlerp, NLERP_W } from '../player/twoHand.js';
import { Scoreboard } from '../ui/scoreboard.js';
import { SpeedBoard, speedBoardSafe, serveReadout, shotReadout, boardName, BLANK_READOUT } from '../ui/speedBoard.js';
import { Callout, OK_KEY, CAPTION_CLASS } from '../ui/callout.js';
import { SERVE_GATE, SERVE_HOLD } from './game.js';
import { scoreCaption, umpireCall } from '../ui/scoreCall.js';
import { formatSetting } from '../ui/settings.js';
import { MatchStats } from '../ui/matchStats.js';
import { pointReaction } from '../audio/crowdCues.js';
import { CrowdDirector } from '../audio/crowdDirector.js';
import { callKind } from '../audio/speech.js';
import { ImpactFx, onLine } from '../world/impactFx.js';
import { hitGrade, reachPulses } from './hitGrade.js';
import { footstepState, footstepSound, humanStepSound } from '../audio/footsteps.js';
import { HawkEye, HAWK } from '../world/hawkEye.js';
import { BallTrail, makeClip, syntheticClip } from './review.js';
import { createBallMachine } from '../world/ballMachine.js';
import { DrillTargets } from '../world/drillTargets.js';
import { Ceremony, CEREMONY_LOOK } from '../world/ceremony.js';
import { DrillCounter, LINE_AGAIN } from '../ui/drillCounter.js';
import { DRILL } from './drill.js';
import { FORMAT_RULES } from './score.js';
import { ContactFeel, FEEL, FEEL_SLOTS, feelStep, feelApplies } from './contactFeel.js';
import { FUTURE_T } from './easyHit.js';
import { HAPTIC } from '../player/xrInput.js';
import { seedDoubles } from '../core/shape.js';
import { addFarDetail } from '../app/farDetail.js';

// The trophy moment (startCeremony; round 8, src/world/ceremony.js): the cup
// on a table in front of you and confetti falling round you for `seconds`,
// the crowd's roar at the start and again `roarAt` s in. (Round 7's gold
// sparks are gone: they read as a clump of yellow balls in the sky.)
export const CEREMONY = Object.freeze({ seconds: CEREMONY_LOOK.seconds, roarAt: 2.4 });

export const TONES = Object.freeze({
  good: '#d9f23e',
  bad: '#e8eef6',
  fault: '#ff7a5c',
  out: '#ff7a5c',
  let: '#ffd54a',
  info: '#ffffff',
});

// Kit colours: the far CPU in coral, the exhibition's near player in navy.
// the exhibition's two (cast.js: who every named player is); the far player's changes with the opponent (setFarPlayer)
export const FAR_KIT = castKit('Okafor');
export const NEAR_KIT = castKit('Halvorsen');

// The serve hint, per Play style (the toss differs, see assist.js): its key
// line, a newline, the rest (callout.js paintInstruction: the key line at
// >= 1.6 deg). It shows each time you hold the ball to serve, from the
// moment you can toss until the toss, until you have served SERVE_HINT_UNTIL
// times this session (a serve hit), not a fixed number of showings.
// (Easy: either trigger tosses; ServeToss / the other worker's racket-hand toss.)
const ALIGN_HINT = 'Racket feels off? B / Y › Settings › Racket setup › Align to my hand';
export const SERVE_HINTS = Object.freeze({
  easy: `Pull a trigger\nEither hand. The ball floats down: swing at it, any way you like. ${ALIGN_HINT}`,
  full: `Click to toss\nClick a trigger (either hand), then swing as the ball comes down. ${ALIGN_HINT}`,
  light: `Lift and let go\nLift the ball, let go, then swing up at it as it comes down. ${ALIGN_HINT}`,
  off: `Lift and let go\nLift the ball, let go, then swing up at it as it comes down. ${ALIGN_HINT}`,
});
export const serveHint = (level) => SERVE_HINTS[level] || SERVE_HINTS.off;
export const SERVE_HINT = SERVE_HINTS.full;
export const SERVE_HINT_UNTIL = 2; // serves you have hit this session before the hint stops showing

// "In reach" glow on Assisted: full while the ball is within ZONE.reach (m)
// of the racket hand, warming up over the last ZONE.lead s before it gets
// there (by its closing speed: a cue you can still time a swing to), easing
// over ZONE.ease s.
export const ZONE = Object.freeze({ reach: 0.85, lead: [0.12, 0.45], ease: 0.04 });

// Easy's "swing now" cue (ASSIST.easy.cue): the ball turns green `lead` s
// before it reaches your hitting spot (its closest approach to a point
// `side` m to your racket side and `ahead` m in front of your head, by its
// own horizontal speed), long enough before that a swing started when you
// see it meets the ball inside Easy's timing window; it warms up over `warm`
// s before that, and stays green till it has gone past (`after` s). Your
// hanging toss is green while it is in reach. Material uniforms only (no
// draw call, no upload, nothing compiled).
export const CUE = Object.freeze({ lead: 0.45, warm: 0.35, after: 0.15, side: 0.55, ahead: 0.32, miss: 1.6, refine: 0.6, scanN: 96, scanDt: 1 / 60 });
// Round 8: the cue is not a hue shift alone (the red/green confusion axis,
// lost out of the corner of your eye). When it comes on the ball also
// brightens and a thin ring closes in round it (ballView.js CUE_RING /
// CUE_LIGHT), the racket hand gets a short tick (`ms` at `haptic`) and a soft
// click sounds from the ball (audio.js cueTick: the menu's click buffer,
// nothing synthesised); the floating toss the same once it is in reach. Once
// a ball: the cue must have been off `rearm` s before it buzzes again (a
// blink that moves you can flicker it for a frame).
// (round 8 integration: 30 ms, the floor the device pass found perceptible: xrInput.js HAPTIC_FLOOR)
export const CUE_TICK = Object.freeze({ haptic: 0.35, ms: 30, rearm: 0.3 });
// (polish pass 2) your hit's drawn ball: flattened by `squash` x its strength for the first `flat` s
// (a frame at 72-90 Hz), then stretched by up to `stretch` along its way out, back to round by `seconds`
// (2-3 frames; never time dilation: the game's clock is untouched)
export const SQUASH = Object.freeze({ squash: 0.22, stretch: 0.3, flat: 0.012, seconds: 0.04 });
const SAY_NOW = Object.freeze({ now: true });
const SAY_WAIT = 6; // s a score call waits for its caption at most
const _judge = { x: 0, y: 0, z: 0 };
const _sqA = new THREE.Matrix4();
const _sqRS = new THREE.Matrix4();
const _cueP = new THREE.Vector3();

// Easy's contact takes the ball from where it is; the drawn ball starts on
// your strings and eases onto its true path (presenter: an offset that
// decays as (1 - t / T)^2, nothing else moves): it leaves the strings a
// little slower than the ball and speeds up onto its path, joining it
// without a kink. Round 6 review: T was 0.12 s whatever the snap, so a long
// (late) snap drew the ball flying back behind you first. Now T is
// SNAP.base s for a snap up to SNAP.short m and SNAP.perM s more per m
// beyond, and at least SNAP.lead x the snap along the ball's way out / its
// speed: it then leaves the strings at >= 30 % of the ball's speed, never
// backward; at most SNAP.max s (the ball is on its true path within ~4 m of
// your racket, long before the net). Past that bound it is held at the
// strings rather than drawn behind them.
export const SNAP = Object.freeze({ base: 0.12, short: 0.4, perM: 0.15, lead: 2 / 0.7, max: 0.4 });
export const SNAP_S = SNAP.base;
// The ease's length (s) for a snap of `len` m, `along` m of it along the
// ball's way out, the ball leaving at `speed` m/s.
export function snapEaseTime(len, along = 0, speed = 0) {
  const byLen = SNAP.base + SNAP.perM * Math.max(0, len - SNAP.short);
  const byWay = along > 0 && speed > 0 ? (SNAP.lead * along) / speed : 0;
  return Math.min(SNAP.max, Math.max(SNAP.base, byLen, byWay));
}
// A ball hit down into the court bounces while the ease still carries it
// (round 7 review): the ease is shortened (no more than needed) so at the
// bounce it carries the drawn ball at most FEEL.bounceY off the true one (the
// bounce mark, Hawk-Eye). T: the ease's length, len: the snap (m), st: the
// ball leaving (its flight in a vacuum).
export function snapBeforeBounce(T, len, st) {
  const vy = st.velocity.y;
  const y = st.position.y - BALL.radius;
  if (!(y >= 0) || !(len > FEEL.bounceY)) return T;
  const tb = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * y)) / GRAVITY;
  if (!(tb < T) || len * snapWeight(tb, T) <= FEEL.bounceY) return T;
  return tb / (1 - Math.sqrt(FEEL.bounceY / len));
}
// The offset's weight t s after the contact (1 then, 0 from T on).
export function snapWeight(t, T) {
  if (!(t < T)) return 0;
  const u = 1 - (t > 0 ? t / T : 0);
  return u * u;
}

// The ball machine (round 6 review): what every ball you were fed came to,
// as a short caption where a match's line call is (never bigger: the same
// caption), and the one-line instruction before the first ball of a session's
// first drill; the round's card and the prompt that stays once it has gone.
export const DRILL_CALLS = Object.freeze({
  in: (r) => `IN +${r.points}`,
  out: () => 'OUT',
  net: () => 'NET',
  miss: () => 'MISS',
  target: (r) => `+${r.points}`,
});
export const DRILL_INTRO = Object.freeze({ key: 'Hit into the lit zone', sub: 'B / Y for the menu' });
export const DRILL_CARD_FOOTER = 'Trigger or A / X  another round   ·   B / Y › Match › Pattern';
// once the round's card has gone (it waits 60 s): a quiet instruction that stays until you choose
// (the counter says A/X: AGAIN, the side board's strip A / X: ANOTHER ROUND: no room there for the menu's path)
export const DRILL_AGAIN_NOTE = Object.freeze({ key: 'Trigger or A / X: another round', sub: 'Pattern or speed: B / Y › Match' });
// (round 8 integration) after the lesson's "Let's practise a few more first" (presenter.practiseFirst, main.js):
// the trigger plays your match, A / X another round
export const PRACTISE_FOOTER = 'Trigger  play your match   ·   A / X  another round';
export const PRACTISE_AGAIN_NOTE = Object.freeze({ key: 'Trigger: play your match', sub: 'A / X: another round' });

// The challenge prompt's caption (dismissed when the offer ends or is taken).
export const CHALLENGE_PROMPT = 'CHALLENGE?';
// s the score shows before a serve (_scoreCall), and how long it may wait for the last point's call to go
export const SCORE_CALL_S = 1.6;
export const SCORE_CALL_WAIT = 2.5;

// Two serves of yours in a row that floated down unhit (Easy): what to do,
// as an instruction (its key line, then EASY_TOSS_SUB).
export const EASY_TOSS_HINT = 'Swing as it floats';
export const EASY_TOSS_SUB = 'Any swing near the ball serves: overhead, sideways or underarm.';

// VR ball legibility (see the header)
export const BALL_SCALE = Object.freeze({ near: 6, perMetre: 0.045, max: 1.75, easeUp: 0.25 });
export function vrBallScale(distance) {
  return Math.min(BALL_SCALE.max, Math.max(1, 1 + (distance - BALL_SCALE.near) * BALL_SCALE.perMetre));
}

const ZERO = new THREE.Vector3();
const _cerHead = new THREE.Vector3();
const _cerLight = { sky: new THREE.Color(), ground: new THREE.Color(), sun: new THREE.Color(), sunDir: null };
const _bp = new THREE.Vector3();
const _lp = new THREE.Vector3();
const _lf = new THREE.Vector3();
const _lu = new THREE.Vector3();
const _hand = new THREE.Vector3();
const HAND_LOCAL = new THREE.Vector3(0, 0.1, 0); // the grip on the racket (RACKET.gripOriginY)

// Your own blob in first person (round 8): a standing body's (playerBody.js:
// feet ~0.3 m apart), its centre `back` m behind your eyes (toward your baseline)
export const HUMAN_BLOB = Object.freeze({ across: 0.95, along: 0.7, back: 0.06, opacity: 0.42 });

// What a card waiting for you says you can do (the headset's buttons): the
// menu that B / Y opens at match point has Play again and Next opponent on top.
const ARM_QUADS = 5; // a player's two arms (four limbs) and racket, in the shadows' mesh
const _armA = new THREE.Vector3();
const _armB = new THREE.Vector3();
const _armM = new THREE.Matrix4();
// the far player's body: its hand and who it is (setFarPlayer rebuilds it when this changes)
const farKey = (handed, kit) => `${handed === 'left' ? 'left' : 'right'}|${JSON.stringify(kit || FAR_KIT)}`;
// (round 8: B / Y opens the menu, whose first rows are Play again and Next opponent: "Menu" says it at the actions' size)
// (round 8: the trigger is the OK on every waiting card too, main.js; OK_KEY says so on its chip)
export const CARD_FOOTERS = Object.freeze({ matchOver: `${OK_KEY}  Play again   ·   B / Y  Menu` });
export const FINAL_ACTIONS = Object.freeze([
  [OK_KEY, 'Play again'],
  ['B / Y', 'Menu'],
]);

// the two-handed off hand's view (scratch, and its trims: the racket hand's
// slide, no roll: the roll trim is the racket hand's grip, not the top hand's)
const _hm = new THREE.Matrix4();
const _hp = new THREE.Vector3();
const _hq = new THREE.Quaternion();
const _hs = new THREE.Vector3();
const _ot = { rollDeg: 0, offsetMm: 0 };
// the split-step tick: fainter and shorter than the toss tick (0.16, 14 ms), nothing like a hit
export const SPLIT_CUE = Object.freeze({ intensity: HAPTIC.splitCue[0], ms: HAPTIC.splitCue[1] }); // (round 8: was 0.1 for 10 ms, below what Touch Plus shows)
const _offTrims = (t) => {
  _ot.offsetMm = t.offsetMm || 0;
  return _ot;
};

// The side scoreboard as part of the big board's mesh (one draw for both):
// its plane, placed by `side` (a world-space placement), in the big board's
// frame. The big board is drawn first in the draw, as before (farthest
// first). Both boards are static, and main.js's rebuildWorld moves the big
// board to an anchor at the same place.
function bakeSideBoard(board, side) {
  board.updateWorldMatrix(true, false);
  const m = new THREE.Matrix4().copy(board.matrixWorld).invert().multiply(side.matrix);
  const a = board.geometry;
  const b = side.geometry.clone().applyMatrix4(m);
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const A = a.getAttribute(k);
    const B = b.getAttribute(k);
    const arr = new Float32Array(A.array.length + B.array.length);
    arr.set(A.array);
    arr.set(B.array, A.array.length);
    g.setAttribute(k, new THREE.BufferAttribute(arr, A.itemSize));
  }
  const n = a.getAttribute('position').count;
  const ia = a.index.array;
  const ib = b.index.array;
  const idx = new Uint16Array(ia.length + ib.length);
  idx.set(ia);
  for (let i = 0; i < ib.length; i++) idx[ia.length + i] = ib[i] + n;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  a.dispose();
  b.dispose();
  board.geometry = g;
}

// The live part of _swingCue: the ball at `pos` against your hitting spot. Writes [now, warm] into _cueOut
// and returns it. (perf pass 3: by itself, so the JIT warm-up can run it, src/app/jitWarm.js)
const _cueOut = new Float64Array(2);
export function cueTiming(game, pos) {
  let now = 0;
  let warm = 0;
  const h = game.headWorld;
  const side = game.hand === 'left' ? -1 : 1;
  const v = game.ball.state.velocity;
  const rx = h.x + side * CUE.side - pos.x;
  const rz = h.z - CUE.ahead - pos.z;
  const v2 = v.x * v.x + v.z * v.z;
  if (v2 > 1) {
    let tc = (rx * v.x + rz * v.z) / v2; // s to its closest approach to your hitting spot
    const mx = rx - v.x * tc;
    const mz = rz - v.z * tc;
    let m2 = mx * mx + mz * mz;
    // (the coach moves the cue with its window: a late player sees it game.cueShift s earlier; src/game/coach.js)
    const lead = CUE.lead + (game.cueShift || 0);
    // (round 8) near the cue, the game's own forecast of the flight, bounce included: read from the
    // ball's present speed, a ball that slows at its bounce lit up early, went dark, then lit again
    if (tc > 0.05 && tc <= lead + CUE.warm + CUE.refine && game.ballFutureBuffered) {
      const sx = h.x + side * CUE.side;
      const sz = h.z - CUE.ahead;
      let bd = Infinity;
      let bt = tc;
      let passed = false;
      for (let k = 0; k <= CUE.scanN; k++) {
        FUTURE_T[0] = game.time + k * CUE.scanDt;
        if (!game.ballFutureBuffered(_cueP)) break;
        if (k === CUE.scanN) passed = true; // (still coming at the end of the scan: not yet)
        const dx = _cueP.x - sx;
        const dz = _cueP.z - sz;
        const d = dx * dx + dz * dz;
        if (d < bd) {
          bd = d;
          bt = k * CUE.scanDt;
        } else if (d > bd + 0.25) {
          passed = true; // (past its nearest)
          break;
        }
      }
      // (a forecast that saw the ball go past its nearest, or still coming at the scan's end: its time;
      // one that ended first (the predicted flight is over, or there is none): no sooner than its nearest)
      if (passed) {
        tc = bt;
        m2 = bd;
      } else if (bd < Infinity && bt > tc) tc = bt;
    }
    if (m2 <= CUE.miss * CUE.miss && tc > -CUE.after) {
      if (tc <= lead) now = 1;
      else if (tc <= lead + CUE.warm) warm = 1 - (tc - lead) / CUE.warm;
    }
  }
  _cueOut[0] = now;
  _cueOut[1] = warm;
  return _cueOut;
}

export class Presenter {
  // opts: {scene, world, audio, pulse(hand, intensity, ms), settings, quality}
  constructor({ scene, world, audio = null, pulse = null, settings = {} }) {
    this.scene = scene;
    this.world = world;
    this.audio = audio;
    this.pulse = pulse;
    this.settings = settings;
    this.time = 0;
    this.game = null;
    this.vr = false; // headset view: ball legibility, serve hints (main.js sets it)

    this.ballView = new BallView(scene);
    this.ballScale = 1;

    // the human's racket: a child of the scene posed from RacketRig's matrix
    this.racket = createRacketMesh();
    this.racket.name = 'human-racket';
    this.racket.matrixAutoUpdate = false;
    this.racket.visible = false;
    scene.add(this.racket);
    // the impact puff on your strings (src/racket/hitFlash.js): hidden, in
    // the scene from the start so warmGPU() prepares it
    this.hitFlash = new HitFlash();
    // (polish pass 2) the impact effects (src/world/impactFx.js): one instanced draw while one is alive,
    // compiled by warmGPU with the drillObjects; the crowd's director (src/audio/crowdDirector.js)
    this.impactFx = new ImpactFx();
    scene.add(this.impactFx.mesh);
    this.crowd = new CrowdDirector(20262);
    this._pointCtx = { kind: '', level: 0, reason: '', rally: 0, end: '', netCord: false, tapeFell: false, margin: null };
    this._sayDue = null; // (polish pass 2) the umpire's score call, waiting to start with its caption
    this._sayDueAt = 0;
    this._lastBounceP = new THREE.Vector3(0, 0, 1e9);
    this._lastBounceAt = -1e9;
    this._squashT = -1; // (polish pass 2) s since your hit squashed the drawn ball (-1: none)
    this._squashK = 0;
    this._squashDir = new THREE.Vector3();
    this._hangPhase = ''; // (polish pass 2) your floating toss's phase last frame: its rising tone starts with 'rise'
    scene.add(this.hitFlash.mesh);
    // your own shadows in first person (round 8, src/world/playerShadow.js): a
    // blob under your head and the racket's shadow (2 draws while you play,
    // the bodies' shadow program; warmGPU compiles them: drillObjects)
    this.humanShadow = buildShadow();
    this.humanShadow.name = 'human-shadow';
    this.humanShadow.visible = false;
    this._humanBody = { shadow: this.humanShadow, sun: NEAR_SUN }; // (_sunShadow's argument)
    this.racketShadow = createRacketShadow();
    // (round 9) the two above are only placed here; they are drawn, with the far player's
    // blob, as three quads of one mesh: one draw a frame for all three (playerShadow.js ShadowQuads)
    this.shadows = new ShadowQuads(this.humanShadow.material.map, 3 + BALL_KIDS.length + ARM_QUADS * 2);
    this.farRacketShadow = createRacketShadow(); // (venue pass 5: their rackets' and arms' shadows, in the same draw)
    this.nearRacketShadow = createRacketShadow();
    this.kidShadows = new KidShadows(buildShadow(), 3); // (the ball kids' run with them, in the same draw)
    scene.add(this.shadows.mesh);
    this._handName = null;
    this.offHand = null;
    this.gripHand = null;
    this._mountKey = '';
    this._mountRoll = NaN;
    this._mountOffset = NaN;
    this._gripMount = new THREE.Matrix4();
    this._offGripMount = new THREE.Matrix4(); // the off hand on the handle (Two-handed backhand, src/player/twoHand.js)
    this.offGripHand = null;
    this.splitCue = !!settings.splitCue; // a faint tick in the off hand at the opponent's contact
    this.handTone = settings.handTone || DEFAULT_HAND_TONE;
    this.setHand(settings.hand || 'right');

    this.farBody = new PlayerBody({ handed: 'right', colors: FAR_KIT });
    this.farBody.group.name = 'far-player';
    addFarDetail(this.farBody.mesh); // (perf pass 6: fewer triangles from the other end, main.js picks)
    scene.add(this.farBody.group);
    this.nearBody = new PlayerBody({ handed: 'right', colors: NEAR_KIT, racketMesh: createRacketMesh(), sun: NEAR_SUN });
    shadeDistance(); // (the stand's shade on the players: its table, made here and not in play)
    this.nearBody.group.name = 'near-player';
    this.nearBody.group.visible = false;
    scene.add(this.nearBody.group);
    // the bodies' world matrices are left to the render's scene update (no
    // second pass over the bones in PlayerBody.update)
    this.farBody.updateWorld = false;
    this.nearBody.updateWorld = false;
    // clay: a front foot sliding into the court kicks up a puff of it
    this.farBody.onSlide = this.nearBody.onSlide = (p) => this.world.addDust?.(p);
    // footsteps (round 8, src/audio/footsteps.js): the bodies' footfalls, and
    // yours from the rig's moves (_humanSteps)
    this._steps = { far: footstepState(), near: footstepState(), you: footstepState() };
    this._stepOut = { kind: 'step', surface: 'hard', gain: 0, position: null };
    this._stepAt = new THREE.Vector3();
    this._headPrev = new THREE.Vector3(NaN, 0, 0);
    this.farBody.onStep = (e) => this._footstep(this._steps.far, e);
    this.nearBody.onStep = (e) => this._footstep(this._steps.near, e);
    // the ball-machine drill and the practice targets (round 6, src/game/drill.js): the machine
    // (1 draw), the targets with their burst (1) and the counter (1), shown only in a drill (the
    // CPU player hidden: -4) or Serve practice (targets and counter); warmGPU compiles them (drillObjects)
    this.machine = createBallMachine();
    scene.add(this.machine);
    this.targets = new DrillTargets();
    scene.add(this.targets.mesh);
    this.counter = new DrillCounter();
    scene.add(this.counter.mesh);
    // the tournament's trophy moment (round 8, src/world/ceremony.js): the cup
    // and the confetti, shown while the ceremony lasts (+2 draw calls then,
    // none in a rally; one program); warmGPU compiles them with the others
    this.ceremony = new Ceremony();
    for (const o of this.ceremony.objects) scene.add(o);
    this._ceremony = { t: -1, roared: false };
    this._camera = null; // this frame's camera (where the ceremony sets the cup)
    this.onMatchCard = null; // main.js (a tournament match): (game, e, stats) => end-screen fields to merge, or null
    this.introCard = null; // main.js (a tournament match): (game) => the pre-match card, or null
    this.onMatchDecided = null; // main.js: (game, scoreEvent, stats) at the point that ends a match (its result is kept then)
    this._scoreDue = null; // the score caption waiting for its moment before the serve (_scoreDueFrame)
    this._scoreDueAt = 0;
    this._scoreCallKey = '';
    // (closing fixes) the serve gate (game.js SERVE_GATE): this serve's serveReady, its caption shown
    // (-1: not yet), the last frame the menu was open or the game held
    this._gateReadyAt = -1e9;
    this._gateCapAt = -1;
    this._gateBlockedAt = -1e9;
    this._canAct = true;
    this.drillObjects = [this.machine, this.targets.mesh, this.counter.mesh, ...this.ceremony.objects, this.shadows.mesh, this.impactFx.mesh];
    // (round 9) the graphics tier's extras (perfGovernor.js TIER_FX), changed between points (setTierFx)
    this.tierFx = { racketShadow: true, confetti: 1, impactFx: 1 };
    this.halfRate = false; // the light path's half rate (update)
    this._halfOdd = false;
    this._farDt = 0; // s of the far body's and the officials' frames not drawn yet
    this._offDt = 0;
    this._fxPending = null;
    this.drillRounds = 0;
    this.practiseFirst = false; // (round 8 integration, main.js) the ball machine after the lesson: its card offers the match
    this.drillIntroShown = false; // the ball machine's instruction, once a headset session (resetSession)
    this._drillIntroDue = false;
    this._drillAgainShown = false; // the round-over prompt is up (_drillAgain)

    // the big board at the far end shows the score rows of the canvas; the
    // side board (the same texture, no more painting) shows rows and info
    // strip, 16 m from where you play (layout.js). Both are one mesh and one
    // draw: the side board's plane is baked into the big board's geometry
    // (bakeSideBoard); this.sideBoard only holds its placement.
    const size = world.scoreboard.userData?.size;
    this.scoreboard = new Scoreboard({ width: size ? size.width : SCOREBOARD.width });
    world.scoreboard.add(this.scoreboard.mesh);
    this.sideBoard = new THREE.Mesh(this.scoreboard.sideGeometry, this.scoreboard.material);
    this.sideBoard.name = 'scoreboard-side';
    this.sideBoard.position.set(SIDE_BOARD.x, SIDE_BOARD.y, SIDE_BOARD.z);
    this.sideBoard.lookAt(...SIDE_BOARD.look);
    this.sideBoard.position.addScaledVector(this.sideBoard.getWorldDirection(_lf), 0.004); // proud of its housing
    this.sideBoard.scale.setScalar(SIDE_BOARD.width);
    this.sideBoard.updateMatrix();
    this.sideBoard.matrixAutoUpdate = false;
    bakeSideBoard(this.scoreboard.mesh, this.sideBoard);
    this._boardVersion = -1;
    this._lastHitAt = -10;
    this._lastServeKmh = 0; // the serve that started the point (the crowd's "ooh" at a huge ace)
    this.boardRepaints = 0;

    // the courtside speed display (its own small texture: it may update
    // mid-rally, see speedBoardSafe); its housing is part of the venue
    this.speedBoard = new SpeedBoard();
    if (world.speedBoard) world.speedBoard.add(this.speedBoard.mesh);
    else scene.add(this.speedBoard.mesh);
    this.speedRepaints = 0;

    this.assistLevel = settings.assist || 'easy';
    this.callout = new Callout({ hintText: serveHint(this.assistLevel) });
    this.zoneGlow = 0; // 0..1, the Assisted "in reach" cue
    this.cueNow = 0; // 0..1, Easy's "swing now" (green)
    this._cueOff = 1e9; // s the cue has been off (CUE_TICK.rearm)
    this.cueTicks = 0; // the cue's buzz-and-click, this game (tests)
    this._snap = new THREE.Vector3(); // Easy: the drawn ball's offset onto the strings, easing out
    this._snapT = -1; // s since the contact (-1: no ease)
    this._snapDur = SNAP.base; // ... the ease's length (snapEaseTime)
    this._snapAt = new THREE.Vector3(); // the strings at the contact (where the flash and the sound are)
    this._snapDir = new THREE.Vector3(); // the ball's way out (unit; zero: unknown)
    this._snapFrom = new THREE.Vector3(); // where the hit frame drew the ball (round 7: on the strings, or short of them: contactFeel.js FEEL.jump)
    this._snapAlong = 0; // how far along it the drawn ball was last frame (m past the strings)
    this.feel = new ContactFeel(); // Easy (round 7): the drawn ball comes onto your strings before the hit (contactFeel.js)
    this._feelOff = new THREE.Vector3();
    this._missedTosses = 0; // your serves in a row that floated down unhit (Easy's hint)
    this._ringVersion = -1;
    this.callout.object3D.name = 'callout';
    scene.add(this.callout.object3D);
    this.calloutsEnabled = true;
    this.menuOpen = false; // set by main.js: callouts wait (a card is kept for later)
    this.handsHidden = false; // set by main.js: the lesson's ready step (round 8) draws no racket and no hands
    this._pendingCard = null;

    // close-call marker: a ring round the mark for a moment ((perf pass 7) placed here, drawn with impactFx: closeRing)
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.15, 0.175, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe04a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
    );
    ring.name = 'close-call';
    ring.renderOrder = 5;
    ring.visible = false;
    this.ring = ring;
    this._ringT = 0;
    seedDoubles(this, ['_ringT']); // (round 9: a double field from the start, src/core/shape.js)

    this.lastClose = null; // {position, margin, time}: the broadcast camera reads it

    // Line-call challenges: the replay (src/world/hawkEye.js: a panel and its
    // own little render target, drawn only while a review shows) and the
    // ball's last seconds it plays from (a ring buffer filled each frame, a
    // clip cut from it round every close bounce: no allocation).
    this.trail = new BallTrail(256);
    this.clip = makeClip(256);
    this._clipDue = -1; // game time at which the clip round the last close bounce is cut
    seedDoubles(this, ['_clipDue']); // (round 9, src/core/shape.js)
    this._clipAt = seedDoubles({ t: 0, x: 0, y: 0, z: 0 }); // (round 9: doubles from the start, src/core/shape.js)
    this.hawkEye = new HawkEye();
    scene.add(this.hawkEye.object3D);
    this.renderer = null; // main.js: the replay renders its view with it (none in Node tests)
    // Desktop views only: keep the ball at least this many pixels in radius
    // (a 67 mm ball is under a pixel from a TV camera 40 m away). The headset
    // uses the distance law above instead.
    this.minBallPixels = 0;
    this.viewportHeight = 720;
    this._listenerAt = new THREE.Vector3(1e9, 0, 0);
    this._listenerFwd = new THREE.Vector3();
    this.counters = { hits: 0, bounces: 0, calls: 0, says: 0, haptics: 0, marks: 0, hints: 0, ticks: 0 };
    this.onEvent = null; // optional hook (debug / robot observer)

    this._tickAt = -1; // second half of the point-won double tick
    this.servesHit = 0; // your serves hit this session (the serve hint stops at SERVE_HINT_UNTIL)
    this.hintsEnabled = true; // main.js: off while the warm-up teaches the serve
    this._hintArmed = false;
    // stats
    this.match = new MatchStats();
    this._matchStartedAt = 0;
    this._coachEndLine = ''; // the coach's suggestion at match point
    this.summaryLine = ''; // the scoreboard's info strip after match point
    this.lastCard = null; // the last summary card shown (for tests / debug)
    this.introEnabled = true; // a match card at the start of each headset match (main.js turns it off during the warm-up)
    this.session = { rallies: 0, bestRally: 0, serves: 0, servesIn: 0, bestServeKmh: 0, aces: 0 };
    this._prac = { mode: '', rallies: 0, bestRally: 0, totalRally: 0, serves: 0, servesIn: 0, bestKmh: 0, aces: 0 };
  }

  setGame(game) {
    if (game !== this.game) this.stopCeremony(); // (round 8 integration: never on the next game's court)
    if (game !== this.game) this.world.officials?.reset(); // (round 9: the officials at rest for a new game)
    this.game = game;
    if (game.nearIsHuman && game.assist) this.setAssist(game.assist);
    this._ringVersion = -1;
    this.world.hideLandingRing?.();
    this.zoneGlow = 0;
    this.cueNow = 0;
    this._cueOff = 1e9;
    this.ballView.setRing?.(false);
    this._snapT = -1;
    this.feel.reset();
    this._missedTosses = 0;
    this.ballView.setGlow?.(0);
    this.nearBody.group.visible = !game.nearIsHuman;
    this.racket.visible = false;
    this.hitFlash.reset();
    if (this.offHand) this.offHand.visible = false;
    if (this.gripHand) this.gripHand.visible = false;
    if (this.offGripHand) this.offGripHand.visible = false; // (left VR mid two-handed grip: not in the exhibition)
    this._boardVersion = -1;
    if (!this.scoreboard.fullUploads && game.board && game.board.snapshot) {
      // (second audit) the first game: the score on the boards from the first picture. Painted before the
      // texture's first upload; it came some 16 frames later in bands, on a slow computer seconds of blank panels
      const b = game.board;
      this.scoreboard.set(b.snapshot, { names: b.names, info: b.info, sub: b.sub, mode: b.mode });
      this.scoreboard.draw();
    }
    this.speedBoard.set(BLANK_READOUT);
    this.summaryLine = '';
    this.callout.clear();
    this._pendingCard = null;
    // a new game object (session start / end): what came before isn't "left"
    const p = this._prac;
    p.mode = '';
    p.rallies = p.bestRally = p.totalRally = p.serves = p.servesIn = p.bestKmh = p.aces = 0;
    this.match.reset(game.mode);
    this._matchStartedAt = this.time;
    this.hawkEye.stop();
    this.trail.clear();
    this.clip.valid = false;
    this._clipDue = -1;
  }

  // The Play style changed (or a new game): the serve hint follows it.
  // Returns true if the hint texture was repainted (main.js uploads it).
  setAssist(level) {
    this.assistLevel = level || 'easy';
    return this.callout.setHint(serveHint(this.assistLevel));
  }

  // A new headset session: the serve hints and the practice bests start over.
  resetSession() {
    this.stopCeremony();
    this.servesHit = 0;
    this._hintArmed = false;
    this.drillIntroShown = false;
    const s = this.session;
    s.rallies = s.bestRally = s.serves = s.servesIn = s.bestServeKmh = s.aces = 0;
  }

  // Racket hand changed: the hands swap.
  setHand(hand) {
    const racketHand = hand === 'left' ? 'left' : 'right';
    if (racketHand === this._handName) return;
    const off = racketHand === 'left' ? 'right' : 'left';
    for (const g of [this.offHand, this.gripHand, this.offGripHand]) {
      if (!g) continue;
      g.removeFromParent();
      disposeHandMesh(g);
    }
    this._handName = racketHand;
    // the off hand: its fingers follow its trigger and grip; it cups the
    // ball while you hold it (one skinned mesh: a pose is a uniform update)
    this.offHand = createHandMesh(off, { pose: 'open', tone: this.handTone });
    this.offHand.name = 'off-hand';
    this.offHand.visible = false;
    this.scene.add(this.offHand);
    // the racket hand, wrapped round the handle, posed from the racket
    this.gripHand = createHandMesh(racketHand, { pose: 'grip', tone: this.handTone });
    this.gripHand.name = 'racket-hand';
    this.gripHand.matrixAutoUpdate = false;
    this.gripHand.visible = false;
    this.scene.add(this.gripHand);
    // the off hand wrapped round the handle above the racket hand, shown
    // instead of the off hand while you hold a two-handed backhand
    this.offGripHand = createHandMesh(off, { pose: 'grip', tone: this.handTone });
    this.offGripHand.name = 'off-hand-on-grip';
    this.offGripHand.matrixAutoUpdate = false;
    this.offGripHand.visible = false;
    this.scene.add(this.offGripHand);
    this._mountKey = '';
  }

  // The "Hands" setting: both hands' skin tone (colour uniforms only).
  setHandTone(tone) {
    this.handTone = tone || DEFAULT_HAND_TONE;
    setHandTone(this.offHand, this.handTone);
    setHandTone(this.gripHand, this.handTone);
    setHandTone(this.offGripHand, this.handTone);
  }

  // A tournament entrant's racket hand and kit (round 7, src/game/tournament.js):
  // the far body is rebuilt only when they change (between matches: main.js
  // warms the GPU after). Returns true if it was rebuilt.
  setFarPlayer({ handed = 'right', kit = null } = {}) {
    if (!this.farPlayerChanges({ handed, kit })) return false;
    const h = handed === 'left' ? 'left' : 'right';
    this._farKey = farKey(handed, kit);
    this.releaseOldFar();
    const old = this.farBody;
    const body = new PlayerBody({ handed: h, colors: kit ? { ...FAR_KIT, ...kit } : FAR_KIT });
    body.group.name = 'far-player';
    addFarDetail(body.mesh);
    body.updateWorld = false;
    body.onSlide = old.onSlide;
    body.onStep = old.onStep;
    body.group.visible = old.group.visible;
    this.scene.add(body.group);
    // (the old body leaves the scene now, its materials are freed after the
    // new one is compiled: releaseOldFar. Freed first, their shader program
    // went with them and the new body linked it again: round 7 review)
    old.group.removeFromParent();
    this._farOld = old;
    this.farBody = body;
    this.farRebuilds = (this.farRebuilds || 0) + 1;
    return true;
  }

  // Would setFarPlayer build a new body?
  farPlayerChanges({ handed = 'right', kit = null } = {}) {
    return farKey(handed, kit) !== (this._farKey || farKey('right', null));
  }

  // The replaced far body's GPU resources (main.js: after warmGPU compiled the new one).
  releaseOldFar() {
    if (!this._farOld) return;
    this._farOld.dispose();
    this._farOld = null;
  }

  // dt: frame time (s, 0 while paused). camera: the viewing camera (XR camera
  // in a session). humanInput: the frame's world poses (or null).
  // calloutEye: where the callout toast takes the head to be (default: camera).
  // handDt: the fingers' frame time (default dt; main.js passes the real
  // frame time so the hands keep following the buttons in the pause menu).
  update(dt, camera, humanInput = null, calloutEye = camera, handDt = dt) {
    const game = this.game;
    if (!game) return;
    this.time += dt;
    this._camera = camera;
    this.feel.f[FEEL_SLOTS.dt] = dt < FEEL.maxDt ? dt : FEEL.maxDt; // (Easy's contact feel: this frame's step, clamped as the game's: the hit frame, the drawn ball)
    this.hitFlash.update(dt);
    this.impactFx.update(dt);
    const eventful = game.events.length > 0; // (_events empties the list)
    const calloutPaints = this.callout.paints;
    // (perf pass 3) the light path (src/app/lightPath.js): the far player's body and the officials every other
    // frame, with the time of both; every frame while that body plays a stroke or holds the ball
    this._halfOdd = !this._halfOdd;
    this._offDt += dt;
    if (!this.halfRate || this._halfOdd || game.events.length > 0) {
      this.world.officials?.update(this._offDt, game); // (round 9: reads this frame's events, so before _events)
      this._offDt = 0;
    }
    this._events(game);
    this._practiceSnapshot(game);
    this._haptics();
    this._hints(game);
    this._drillIntro(game);
    this._drillAgain(game);
    if (!this.menuOpen && this._pendingCard && !this.callout.active) {
      const c = this._pendingCard;
      this._pendingCard = null;
      this.callout.show(c.title, { card: c, seconds: c.seconds || 8, color: c.color || TONES.good, force: !!c.force }); // (force: a card shown while the game is held, on real time)
    }

    this._drillView(game);
    this._ceremonyFrame(dt);
    // bodies first: the held ball sits in their hands
    if (this.farBody.group.visible) {
      const fp = game.far.pose;
      this._farDt += dt;
      if (!this.halfRate || !this._halfOdd || fp.stroke || fp.ballInHand) {
        this.farBody.update(this._farDt, fp);
        this._sunShadow(this.farBody);
        this._farDt = 0;
      }
    }
    if (!game.nearIsHuman) {
      this.nearBody.update(dt, game.nearAI.pose);
      this._sunShadow(this.nearBody);
    }

    // human racket and hands
    if (game.nearIsHuman) {
      const rr = game.racket;
      this.racket.visible = rr.valid;
      this.gripHand.visible = rr.valid;
      if (rr.valid) {
        this.racket.matrix.copy(rr.pose.matrix);
        this.racket.matrixWorldNeedsUpdate = true;
        this.impactFx.followRacket(this.racket.matrix); // (polish pass 2: the string bed's glow rides with the racket)
        this._poseGripHand(rr);
        const rig = this.gripHand.userData.rig;
        rig.readInput(humanInput && humanInput.racketButtons);
        rig.update(handDt);
      }
      const og = humanInput && humanInput.offGrip;
      // Two-handed backhand: the off hand slides onto the handle, then is
      // drawn wrapped round it (humanInput.twoHand: 0..1)
      const tw = rr.valid && humanInput ? humanInput.twoHand || 0 : 0;
      const onGrip = tw >= 0.5;
      this.offGripHand.visible = onGrip;
      if (onGrip) {
        this.offGripHand.matrix.multiplyMatrices(rr.pose.matrix, this._offGripMount);
        this.offGripHand.matrixWorldNeedsUpdate = true;
        const rig = this.offGripHand.userData.rig;
        rig.readInput(humanInput.off);
        rig.update(handDt);
      }
      this.offHand.visible = !!og && !onGrip;
      if (og && !onGrip) {
        this.offHand.position.copy(og.position);
        this.offHand.quaternion.copy(og.quaternion);
        if (tw > 0) {
          // (blended in place, the weight through NLERP_W: no boxed doubles per frame)
          _hm.multiplyMatrices(rr.pose.matrix, this._offGripMount).decompose(_hp, _hq, _hs);
          const k = 2 * tw;
          const op = this.offHand.position;
          op.x += (_hp.x - op.x) * k;
          op.y += (_hp.y - op.y) * k;
          op.z += (_hp.z - op.z) * k;
          NLERP_W[0] = k;
          nlerp(this.offHand.quaternion, _hq);
        }
        // the fingers follow the buttons; cupped while the ball is drawn in
        // it (ServeToss holds it), blending in and out
        const rig = this.offHand.userData.rig;
        rig.readInput(humanInput.off);
        rig.setHolding(game.ballHeld === NEAR && game.toss.holding);
        rig.update(handDt);
      }
      this._humanShadows(game, rr);
      this._humanSteps(dt, game, rr, humanInput);
    } else {
      this.racket.visible = false;
      this.offHand.visible = false;
      this.gripHand.visible = false;
      this.offGripHand.visible = false;
      this.humanShadow.visible = false;
      this.racketShadow.visible = false;
    }
    // (round 8) the ready step asks which hand holds the racket: no racket, no hands until it is chosen
    if (this.handsHidden) this.racket.visible = this.gripHand.visible = this.offHand.visible = this.offGripHand.visible = this.racketShadow.visible = false;
    if (this._fxPending) this._applyTierFx();
    this._drawShadows();

    // the ball: in a hand, in flight, or not in play
    let pos = null;
    let spin = ZERO;
    if (game.ballHeld === null) {
      if (game.ballInPlay) {
        pos = game.ball.state.position;
        spin = game.ball.state.spin;
      }
    } else if (game.ballHeld === NEAR) {
      if (game.nearIsHuman) pos = game.toss.ballPosition(_bp);
      else if (game.nearAI.pose.ballInHand) pos = this.nearBody.tossHand(_bp);
    } else if (game.ballHeld === FAR && game.far.pose.ballInHand) pos = this.farBody.tossHand(_bp);
    // Easy (round 7): before your contact the drawn ball comes onto your strings (contactFeel.js)
    if (this._snapT < 0 && (this.feel.active || (pos && feelApplies(game)))) {
      if (feelStep(this.feel, game, humanInput) && pos && game.ballHeld === null) pos = _bp.copy(pos).add(this.feel.offset(this._feelOff));
    }
    // Easy: just after your contact the drawn ball eases from your strings onto its path (SNAP)
    if (this._snapT >= 0 && pos && game.ballHeld === null) {
      const w = snapWeight(this._snapT, this._snapDur);
      if (w > 0) {
        pos = _bp.copy(pos).addScaledVector(this._snap, w);
        // never behind the strings along its way out, never back toward you
        // (a ball too slow for the longest ease waits at its last place instead)
        const D = this._snapDir;
        const along = (pos.x - this._snapFrom.x) * D.x + (pos.y - this._snapFrom.y) * D.y + (pos.z - this._snapFrom.z) * D.z;
        const min = this._snapT > 0 ? Math.max(0, this._snapAlong) : 0;
        if (along < min) pos.addScaledVector(D, min - along);
        this._snapAlong = along < min ? min : along;
        this._snapT += dt;
      } else this._snapT = -1;
    }
    // (the drawn ball never under the court, whatever moved it)
    if (pos && game.ballHeld === null && pos.y < BALL.radius) pos = _bp.set(pos.x, BALL.radius, pos.z);
    this.feel.noteDrawn(game.ballHeld === null ? pos : null);
    if (pos && game.state === 'pointOver' && this.world.officials?.ballTaken) pos = null; // (round 9: a ball kid picked it up)
    this.ballView.update(pos, spin, dt, !!pos);
    this._record(game);
    this._scaleBall(dt, camera, pos, game.ballHeld !== null);
    this._squash(dt, pos);
    this._zoneCue(dt, game, pos, !!(humanInput && humanInput.blinking));
    this._ring(game);
    this._look(game, pos, camera);

    // scoreboard: repaint when the board changed, but never while you have a
    // ball in play (a 1024 x 512 upload is a visible hitch on Quest)
    // (perf pass 3) one of these a frame: a caption's paint (above), a board's paint, one band's upload. They
    // used to fall together on the frame the point ended, with its events, sounds and score (docs/dev/
    // reports/perf.md "The point's end"); a frame that has events or a new caption does none of them
    let spare = !eventful && this.callout.paints === calloutPaints;
    if (spare && game.board.version !== this._boardVersion && this._boardSafe(game)) {
      const b = game.board;
      this._boardVersion = b.version;
      const info = game.state === 'matchOver' && this.summaryLine ? this.summaryLine : b.info;
      this.scoreboard.set(b.snapshot, { names: b.names, info, sub: b.sub, mode: b.mode });
      this.boardRepaints++;
    }
    // (its rows, their bands, then its strip: what is painted is rasterised at the first band's copy)
    if (spare && this.scoreboard.dirty && this.scoreboard.painted && this._boardSafe(game)) spare = !this.scoreboard.draw(true);
    // its upload: in bands, one a frame, between points only (src/ui/scoreboard.js)
    if (spare && this.scoreboard.pending && this._boardSafe(game)) {
      this.scoreboard.flush(1);
      spare = false;
    }
    // the speed display: small enough to update mid-rally, never near your contact
    if (spare && this.speedBoard.pending) this.speedBoard.flush(); // (a 12 KB band a frame)
    else if (spare && this.speedBoard.ready(this.time) && speedBoardSafe(game, this.time - this._lastHitAt)) {
      this.speedBoard.draw(this.time);
      this.speedRepaints++;
    }

    this._updateRing(dt);
    this._canAct = !(humanInput && humanInput.canAct === false); // (a spawn's fade: the score's caption waits for it)
    if (this._scoreDue) this._scoreDueFrame(game, calloutEye);
    // (round 8 integration) the slot ages on real time whenever the pause menu is not open (a room check
    // or a card holding the game included); a notice starts only between points
    // (round 9 final) the far player's toss: a transient card (the set break) goes at once (it would cover them)
    if (game.state === 'toss' && game.server === FAR) this.callout.dropTransient();
    const hold = this._calloutHold(game, calloutEye);
    this.callout.quiet = !hold && game.state !== 'live' && game.state !== 'toss';
    this.callout.update(this.menuOpen ? 0 : handDt, calloutEye, hold);
    this._serveGate(game);
    this._replay(dt, game, camera);
    this.world.update(dt, this.time);
    this._listener(camera);
    this._crowdFrame(dt, game);
  }

  // The landing ring follows game.landing (a version counter: no work
  // between changes).
  _ring(game) {
    const L = game.landing;
    if (!L || L.version === this._ringVersion) return;
    this._ringVersion = L.version;
    if (L.ready && this.world.showLandingRing) this.world.showLandingRing(L.x, L.z, L.bounceAt - game.time);
    else if (!L.active && this.world.hideLandingRing) this.world.hideLandingRing();
  }

  // Assisted: the ball glows as it comes within reach of the racket hand
  // (a ball coming to you, or your own toss falling), then cools as it leaves.
  _zoneCue(dt, game, pos, blinking = false) {
    let target = 0;
    const cfg = game.assistCfg;
    if (cfg && cfg.cue && game.nearIsHuman) {
      this._swingCue(dt, game, pos, blinking);
      return;
    }
    if (this.ballView.ringT >= 0) this.ballView.setRing(false); // (the style changed under a ring)
    if (cfg && cfg.zone && pos && game.nearIsHuman && game.ballHeld === null && game.racket.valid) {
      const coming = (game.state === 'live' && game.lastHitBy !== NEAR) || (game.state === 'toss' && game.server === NEAR);
      if (coming) {
        _hand.copy(HAND_LOCAL).applyMatrix4(game.racket.pose.matrix);
        const v = game.ball.state.velocity;
        const dx = pos.x - _hand.x;
        const dy = pos.y - _hand.y;
        const dz = pos.z - _hand.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d <= ZONE.reach) target = 1;
        else {
          const closing = -(dx * v.x + dy * v.y + dz * v.z) / d; // m/s toward the hand
          if (closing > 0.5) {
            const u = Math.min(1, Math.max(0, ((d - ZONE.reach) / closing - ZONE.lead[0]) / (ZONE.lead[1] - ZONE.lead[0])));
            target = 1 - u * u * (3 - 2 * u);
          }
        }
      }
    }
    const k = dt > 0 ? 1 - Math.exp(-dt / ZONE.ease) : target > this.zoneGlow ? 0 : 1;
    const g = this.zoneGlow + (target - this.zoneGlow) * k;
    if (Math.abs(g - this.zoneGlow) > 1e-4 || (target === 0 && this.zoneGlow !== 0 && g < 1e-3)) {
      this.zoneGlow = g < 1e-3 ? 0 : g;
      this.ballView.setGlow(this.zoneGlow);
    }
  }

  // Easy's "swing now" cue (CUE): warm as the ball comes, green from `lead`
  // s before it reaches your hitting spot until it has gone past; your
  // hanging toss green while it floats in reach.
  // blinking: an Auto-move blink is on its way (round 8): the cue waits for
  // it (where you are now is not where you will swing from; a cue read from
  // here lit up and buzzed early, then again after the blink).
  _swingCue(dt, game, pos, blinking = false) {
    if (game.state !== 'toss' || game.server !== NEAR) this._hangPhase = '';
    let warm = 0;
    let now = 0;
    if (pos && game.ballHeld === null && !blinking) {
      if (game.state === 'toss' && game.server === NEAR) {
        const H = game._hang;
        if (H && H.phase === 'float') now = 1;
        else if (H && H.phase === 'rise') warm = 1;
        // (polish pass 2) the float's soft rising tone from the toss; the "now" tick (below) cuts it on the frame it lights up
        const ph = H ? H.phase : '';
        if (ph === 'rise' && this._hangPhase !== 'rise' && this.vr && this.audio && this.audio.floatRise) this.audio.floatRise();
        this._hangPhase = ph;
      } else if (game.state === 'live' && game.lastHitBy !== NEAR) {
        cueTiming(game, pos);
        now = _cueOut[0];
        warm = _cueOut[1];
      }
    }
    // the green comes on at once (it is the timing cue), the warm-up eases
    const k = dt > 0 ? 1 - Math.exp(-dt / ZONE.ease) : 1;
    const g = this.zoneGlow + (warm - this.zoneGlow) * k;
    const c = now > this.cueNow ? now : this.cueNow + (now - this.cueNow) * k;
    if (Math.abs(g - this.zoneGlow) > 1e-4 || Math.abs(c - this.cueNow) > 1e-4 || (g < 1e-3 && this.zoneGlow !== 0) || (c < 1e-3 && this.cueNow !== 0)) {
      this.zoneGlow = g < 1e-3 ? 0 : g;
      this.cueNow = c < 1e-3 ? 0 : c;
      this.ballView.setGlow(this.zoneGlow, this.cueNow);
    }
    // (round 8) the ring while it is on; the tick in the racket hand and the click from the ball as it comes on
    this.ballView.setRing(this.cueNow >= 0.5, dt); // (a one-frame flicker does not restart it)
    if (now === 1) {
      if (this._cueOff >= CUE_TICK.rearm && this.vr) {
        this.cueTicks++;
        if (this.audio && this.audio.floatNow) this.audio.floatNow(); // (polish pass 2: sound, haptic and light on the same frame)
        this._pulse(this._handName, CUE_TICK.haptic, CUE_TICK.ms);
        if (this.audio && this.audio.cueTick) this.audio.cueTick(pos);
      }
      this._cueOff = 0;
    } else this._cueOff += dt;
  }

  // The racket hand on the handle: racket pose x the trims' grip mount.
  _poseGripHand(rr) {
    const t = rr.trims;
    if (this._mountRoll !== t.rollDeg || this._mountOffset !== t.offsetMm || this._mountKey !== this._handName) {
      this._mountRoll = t.rollDeg;
      this._mountOffset = t.offsetMm;
      this._mountKey = this._handName;
      gripHandMount(this._handName, t, this._gripMount);
      gripHandMount(this._handName === 'left' ? 'right' : 'left', _offTrims(t), this._offGripMount);
      twoHandViewMatrix(this._offGripMount, this._offGripMount);
    }
    this.gripHand.matrix.multiplyMatrices(rr.pose.matrix, this._gripMount);
    this.gripHand.matrixWorldNeedsUpdate = true;
  }

  // The drill's visuals follow the game (uniform writes and visibility only).
  _drillView(game) {
    const drill = game.mode === 'drill' && game.nearIsHuman;
    // (Serve practice's targets: not while the warm-up teaches the serve, game.practiceTargets)
    const targets = drill || (game.mode === 'serve' && game.nearIsHuman && game.practiceTargets !== false);
    if (this.machine.visible !== drill) this.machine.visible = drill;
    if (this.targets.mesh.visible !== targets) this.targets.mesh.visible = targets;
    if (this.counter.mesh.visible !== targets) this.counter.mesh.visible = targets;
    if (this.farBody.group.visible === drill) this.farBody.group.visible = !drill; // the machine feeds: the CPU player is not there
    if (!targets) return;
    const D = game.drill;
    this.targets.now[0] = this.time;
    this.targets.sync(D);
    // (the round over: the prompt for another stays on the board; Serve practice: no ball-machine best)
    const line = drill ? (game.state === 'drillOver' ? LINE_AGAIN : 1 + D.active) : 4 + D.active;
    this.counter.set(D.score, D.streak > 1 ? D.multiplier : 1, drill ? Math.min(DRILL.balls, D.fed) : D.inCourt, drill ? DRILL.balls : Math.max(D.inCourt, game.stats.serves), drill ? D.bestNow : 0, line, !drill);
  }

  // Your own shadows (round 8, see the constructor): the blob under your head
  // (a standing body's, cast like the other players' by _sunShadow) and the
  // racket's, projected along the session's light (playerShadow.js).
  _humanShadows(game, rr) {
    const sh = this.humanShadow;
    const h = game.headWorld;
    sh.visible = true;
    sh.position.set(h.x, 0.004, h.z + HUMAN_BLOB.back);
    sh.rotation.set(0, 0, 0);
    sh.scale.set(HUMAN_BLOB.across, 1, HUMAN_BLOB.along);
    sh.material.opacity = HUMAN_BLOB.opacity;
    this._sunShadow(this._humanBody);
    const rs = this.racketShadow;
    const session = this.world.session || SESSIONS.day;
    const cast = session.shadow;
    let k = 0;
    if (rr.valid && this.tierFx.racketShadow) {
      k = racketShadowPose(rs.matrix, this.racket.matrix, racketShadowLight(session), 0, cast.cross ? RACKET_SHADOW.nightGrow : 1);
      if (k > 0 && cast.plane[2] > 0) k *= planeLit(rs.matrix.elements[12], 0, rs.matrix.elements[14], cast.plane, 0.6); // (no sun shadow in the stands' shade)
      k *= cast.opacity * (cast.cross ? RACKET_SHADOW.night : 1);
    }
    rs.visible = k > 0.01;
    if (rs.visible) {
      rs.material.opacity = RACKET_SHADOW.opacity * k;
      rs.matrixWorldNeedsUpdate = true;
    }
  }

  // (round 9) The far player's blob, yours and your racket's shadow into the
  // one shadow mesh (ShadowQuads: one draw); the far body's own blob mesh is
  // not drawn.
  _drawShadows() {
    const Q = this.shadows;
    const fb = this.farBody;
    const fs = fb.shadow;
    fs.visible = false;
    if (fb.group.visible) fs.updateWorldMatrix(true, false);
    Q.setFromBlob(0, fs, fb.group.visible);
    const hs = this.humanShadow;
    if (hs.visible) hs.updateMatrixWorld();
    // (the desktop exhibition's near player takes your places)
    const nb = this.nearBody;
    const ns = nb.shadow;
    ns.visible = false;
    if (nb.group.visible) ns.updateWorldMatrix(true, false);
    if (nb.group.visible) Q.setFromBlob(1, ns, true);
    else Q.setFromBlob(1, hs, hs.visible);
    const sc = this.world.session ? this.world.session.shadow : null;
    const cast = sc && sc !== SESSIONS.day.shadow ? sc : DAY_CAST;
    const on = this.tierFx.racketShadow && !cast.cross;
    const first = 3 + BALL_KIDS.length;
    this._armShadows(first, fb, this.farRacketShadow, on && fb.group.visible, cast);
    Q.setFromRacket(first + 4, this.farRacketShadow);
    this._armShadows(first + ARM_QUADS, nb, this.nearRacketShadow, on && nb.group.visible, cast);
    if (nb.group.visible) Q.setFromRacket(2, this.nearRacketShadow);
    else {
      Q.setFromRacket(2, this.racketShadow);
      if (on && hs.visible && this.racket.visible) {
        // your arm, from the shoulder of the drawn shadow to the racket hand
        const g = Q.seg;
        const e = this.racket.matrix.elements;
        const len = (hs.scale.z - hs.scale.x) * 0.5; // (the feet: half the cast back from the quad's middle)
        const fx = hs.position.x - cast.dir[0] * len;
        const fz = hs.position.z - cast.dir[1] * len;
        g[3] = e[12] + e[4] * 0.06;
        g[4] = e[13] + e[5] * 0.06;
        g[5] = e[14] + e[6] * 0.06;
        // (whichever shoulder is on the hand's side of the shadow)
        const side = (g[3] - fx) * cast.dir[1] - (g[5] - fz) * cast.dir[0] >= 0 ? LIMB.shoulderX : -LIMB.shoulderX;
        g[0] = fx + cast.dir[1] * side;
        g[1] = LIMB.shoulderY;
        g[2] = fz - cast.dir[0] * side;
        // (it starts a little down the sleeve: over the trunk's own shadow it would show twice as dark)
        for (let i = 0; i < 3; i++) g[i] += (g[i + 3] - g[i]) * 0.16;
        Q.setLimb(first + ARM_QUADS, hs, cast);
        // and the handle, from the hand to where the racket's own shadow begins (its throat)
        for (let i = 0; i < 3; i++) {
          g[i] = e[12 + i] + e[4 + i] * 0.04;
          g[i + 3] = e[12 + i] + e[4 + i] * 0.3;
        }
        Q.setLimb(first + ARM_QUADS + 1, hs, cast, 0.8, 0.5);
      }
    }
    if (this.world.officials) this.kidShadows.update(Q, this.world.officials, cast);
    Q.commit();
  }

  // A player's arms and racket on the court (four limbs from quad `first`, the racket's into `rs`).
  _armShadows(first, body, rs, on, cast) {
    const Q = this.shadows;
    rs.visible = false;
    if (!on) {
      for (let i = 0; i < 4; i++) Q.hide(first + i);
      return;
    }
    const g = Q.seg;
    const P = body.solver.pos;
    const f = body.frame;
    const e = body.racketMatrix(_armM).elements;
    for (let i = 0; i < 4; i++) {
      const b = (i < 2 ? BONE.upperArmHit : BONE.upperArmOff) + (i & 1);
      f.bodyToWorld(P[b], _armA);
      f.bodyToWorld(P[b + 1], _armB);
      g[0] = _armA.x;
      g[1] = _armA.y;
      g[2] = _armA.z;
      g[3] = _armB.x;
      g[4] = _armB.y;
      g[5] = _armB.z;
      if (i === 1) {
        // (the racket hand and the handle to where the racket's own begins)
        g[3] = e[12] + e[4] * 0.17;
        g[4] = e[13] + e[5] * 0.17;
        g[5] = e[14] + e[6] * 0.17;
      }
      Q.setLimb(first + i, body.shadow, cast);
    }
    const lit = (body.shadow.scale.z - body.shadow.scale.x) / (1.6 * cast.perM);
    if (!(lit > 0.05)) return;
    const k = racketShadowPose(rs.matrix, _armM, racketShadowLight(this.world.session || SESSIONS.day), 0, 1) * cast.opacity * (lit < 1 ? lit : 1);
    rs.visible = k > 0.01;
    rs.material.opacity = RACKET_SHADOW.opacity * k;
  }

  // A body's footfall: its sound, if any (footsteps.js), from the foot.
  _footstep(st, e) {
    if (!this.audio) return;
    const s = footstepSound(st, e, this.world.surface, this.time, this._stepOut);
    if (!s) return;
    s.position = e.position;
    this.audio.step(s);
  }

  // Your own steps: a soft one as a stick or Auto-move glide starts or stops,
  // and as a blink (or a spawn) sets you down; never while you swing.
  _humanSteps(dt, game, rr, humanInput) {
    if (!this.audio || !(dt > 0)) return;
    const h = game.headWorld;
    const p = this._headPrev;
    const jx = h.x - p.x;
    const jz = h.z - p.z;
    const landed = jx * jx + jz * jz > 0.35 * 0.35; // (NaN the first frame: false)
    p.copy(h);
    const rm = humanInput && humanInput.rigMotion;
    const speed = rm ? Math.sqrt(rm.vx * rm.vx + rm.vz * rm.vz) : 0;
    const swinging = this.time - this._lastHitAt < 0.4 || (rr.valid && rr.linearVelocity && rr.linearVelocity.lengthSq() > 2.5 * 2.5);
    const s = humanStepSound(this._steps.you, speed, landed, swinging, this.world.surface, this.time, this._stepOut);
    if (!s) return;
    s.position = this._stepAt.set(h.x, 0.02, h.z);
    this.audio.step(s);
  }

  // A body's blob shadow, cast along the session's light (playerShadow.js castPlayerShadow).
  _sunShadow(body) {
    const sh = body.shadow;
    if (!sh) return;
    // the time of day (src/world/timeOfDay.js): golden hour's long shadow, night's four crossing ones
    const cast = this.world.session ? this.world.session.shadow : null;
    const day = !cast || cast === SESSIONS.day.shadow;
    // and the stand's shade on the body itself (sunLine.js), from where it stands
    placeSunLineAt(body.sun.value, sh.position, day ? DAY_CAST : cast);
    if (!day) return castPlayerShadow(sh, cast);
    // Day: the same, along Day's sun, and only a soft blob in the stand's shade (DAY_CAST).
    // the body sets 0.42 (fading in the air); spread over a longer shape it
    // needs more to read as a sun shadow, still lighter than the baked ones
    castPlayerShadow(sh, DAY_CAST);
  }

  // Where the crowd and the officials look: the ball, else whoever serves.
  _look(game, pos, camera) {
    const w = this.world;
    if (!w.lookAt) return;
    if (pos) {
      w.lookAt(pos.x, pos.y, pos.z);
      return;
    }
    if (game.server === FAR || !game.nearIsHuman) {
      const p = (game.server === FAR ? this.farBody : this.nearBody).rig.position;
      w.lookAt(p.x, 1.4, p.z);
      return;
    }
    const e = camera.matrixWorld.elements;
    w.lookAt(e[12], 1.4, e[14]);
  }

  // Ball mesh scale: the VR distance law, or the desktop minimum pixel size.
  _scaleBall(dt, camera, pos, held) {
    let target = 1;
    if (pos && (this.vr ? !held : this.minBallPixels > 0)) {
      const e = camera.matrixWorld.elements;
      const dx = pos.x - e[12];
      const dy = pos.y - e[13];
      const dz = pos.z - e[14];
      const d = Math.max(0.1, Math.sqrt(dx * dx + dy * dy + dz * dz));
      if (this.vr) target = vrBallScale(d);
      else {
        const px = ((BALL.radius / d) * (this.viewportHeight / 2)) / Math.tan(((camera.fov || 50) * Math.PI) / 360);
        const k = this.minBallPixels / px;
        target = k > 1 ? Math.min(3.5, k) : 1;
      }
    }
    let s = target;
    if (this.vr && pos && target > this.ballScale) {
      // grow smoothly; shrinking follows the (continuous) target at once, so
      // the ball is exactly life-size by the time it is within reach
      const k = dt > 0 ? 1 - Math.exp(-dt / BALL_SCALE.easeUp) : 0;
      s = this.ballScale + (target - this.ballScale) * k;
    }
    if (!pos) s = 1;
    this.ballScale = s;
    this.ballView.mesh.scale.setScalar(s);
    this.ballView.streakUniforms.uRadius.value = BALL.radius * s;
  }

  // Must the caption wait (fade out, start nothing, paint nothing)? With a
  // person playing: during your toss, during play, and while a dead ball is
  // still flying at you; a caption never covers a ball you might track, and
  // its canvas is never uploaded right before your contact.
  _calloutHold(game, camera) {
    if (!game.nearIsHuman || !this.vr) return false; // the monitor views place the caption apart from any player
    if (game.paused) return false; // nothing is in play while the game is paused
    if (game.state === 'toss' && game.server === NEAR) return true;
    if (game.state === 'live') return true;
    if (game.ballHeld === null && game.ballInPlay) {
      const st = game.ball.state;
      if (st.velocity.z > 0.3 && st.position.z < camera.matrixWorld.elements[14] - 0.3) return true;
    }
    return false;
  }

  // May the scoreboard texture be re-uploaded this frame?
  // With a person playing: never while a ball is in play, nor while you toss
  // to serve. Every hit changes the board (the shot's speed, the rally
  // length), and repainting it once the ball was on its way to the other end
  // still put a 1024 x 512 canvas upload in the middle of most rallies: 4 ms
  // of main thread on a desktop and 17-37 ms under 4x CPU throttling in the
  // emulated WebXR session (docs/dev/reports/xr-emu.md), a dropped frame or
  // more on a headset. Nobody reads a board 17-32 m away while tracking the
  // ball, so the strip now updates as the point ends.
  _boardSafe(game) {
    if (this.time - this._lastHitAt <= 0.2) return false;
    if (!game.nearIsHuman) return true;
    if (game.state === 'toss' && game.server === NEAR) return false; // you're about to serve
    return game.state !== 'live';
  }

  _events(game) {
    const ev = game.events;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (this.onEvent) this.onEvent(e);
      if (e.type !== 'restart') this.match.onEvent(e, game);
      switch (e.type) {
        case 'hit':
          this.counters.hits++;
          this._lastHitAt = this.time;
          // your groundstrokes and volleys on the speed display (serves come
          // from 'serveSpeed', for either player)
          if (e.human && !e.serve && !e.dead && game.nearIsHuman) this.speedBoard.set(shotReadout(kmh(e.speed), e.topspin));
          // where the racket met it: the strings (Easy takes the ball from where it
          // was, up to a metre and more away: the flash and the "pock" come from the racket)
          this._snapAt.copy(e.position);
          if (e.snap) this._snapAt.add(e.snap);
          // Easy (round 7): the hit frame draws the ball ON the strings as this frame
          // draws them (the racket's pose now, the face that met it), whatever brought it there
          const onStrings = !!(e.human && !e.dead && game.nearIsHuman && feelApplies(game) && game.racket.valid && (e.snap || this.feel.active));
          if (onStrings) {
            const rq = game.racket.pose;
            const face = e.face || (_lu.subVectors(e.position, rq.position).dot(_lf.set(0, 0, 1).applyQuaternion(rq.quaternion)) < 0 ? -1 : 1);
            this.feel.hitPoints(rq.matrix, face, this._snapAt, this._snapFrom, !!e.serve); // (where its drawn approach was taking it, on the bed)
          } else this._snapFrom.copy(this._snapAt);
          // (Easy's real touches with nothing to bring onto the strings, and Assisted's sweep: the hit frame
          // holds the ball where it met the racket, then it eases onto its way out)
          const held = !onStrings && !e.snap && !!(e.human && !e.dead && !e.serve && game.nearIsHuman && (feelApplies(game) || game.assist === 'full'));
          if (e.human && game.nearIsHuman && (e.snap || onStrings || held)) {
            // Easy: draw the ball leaving your strings (SNAP)
            // (the hit frame draws the ball at _snapFrom, the flash there too: on the ball you see)
            if (this._snapFrom.y < BALL.radius) this._snapFrom.y = BALL.radius;
            this._snap.subVectors(this._snapFrom, game.ball.state.position);
            const v = e.velocity;
            const sp = v ? v.length() : 0;
            if (sp > 1e-6) this._snapDir.copy(v).multiplyScalar(1 / sp);
            else this._snapDir.set(0, 0, 0);
            this._snapDur = snapEaseTime(this._snap.length(), this._snap.dot(this._snapDir), sp);
            this._snapDur = snapBeforeBounce(this._snapDur, this._snap.length(), game.ball.state);
            this._snapT = 0;
          } else if (e.human && game.nearIsHuman && feelApplies(game)) this._snapFrom.copy(game.ball.state.position); // (Easy, nothing eased: the ball as drawn)
          this.feel.reset(); // (a new ball)
          if (e.human && game.nearIsHuman) {
            this.hitFlash.fire(this._snapFrom, e.speed, flashKind(e)); // (on the drawn ball at the hit frame)
            this._contactFx(game, e); // (polish pass 2: the string bed, the felt, the drawn ball's squash)
          }
          // the split-step cue (setting splitCue): a faint tick in your off hand as the opponent hits
          else if (this.splitCue && e.by === FAR && !e.dead && game.nearIsHuman) this._pulse(this._handName === 'left' ? 'right' : 'left', SPLIT_CUE.intensity, SPLIT_CUE.ms);
          this.audio?.hit(e, e.snap ? this._snapAt : null);
          this._rallyCrowd(game, e); // (polish pass 2: the murmur's tension, a lunging get's intake)
          break;
        case 'haptic':
          this.counters.haptics++;
          // (polish pass 2) a ball Easy fetched: a soft thud, not the clean hit's crisp tap (its 'hit' follows in this frame)
          if (this._fetchedNext(ev, i)) this._pulse(this._handName, e.intensity * 0.5, 85, reachPulses(e.intensity));
          else this._pulse(this._handName, e.intensity, e.duration, e.pulses || null);
          break;
        case 'toss':
          // the ball leaves your off hand: a faint tick in it
          if (e.by === NEAR && game.nearIsHuman) {
            this._pulse(this._handName === 'left' ? 'right' : 'left', HAPTIC.toss[0], HAPTIC.toss[1]); // (round 8: was 0.16 for 14 ms)
            this.callout.dismiss(this.callout.hintText); // the hint leaves with the ball
          }
          this._hintArmed = false;
          break;
        case 'serveReady':
          if (e.server === NEAR && game.nearIsHuman && game.mode !== 'rally') this._hintArmed = true;
          this._scoreCall(game, e);
          break;
        case 'tossRetry':
          // Easy: two of your serves in a row floated down unhit: say what to do, once, in one line
          if (e.by === NEAR && game.nearIsHuman && game.assistCfg && game.assistCfg.toss === 'hang' && ++this._missedTosses === 2 && this.vr) {
            this.counters.hints++;
            this.callout.show(EASY_TOSS_HINT, { big: true, sub: EASY_TOSS_SUB, color: '#e8f5a8', seconds: 5, priority: 'call' }); // (this moment's instruction)
          }
          break;
        case 'serveSpeed':
          if (e.by === NEAR) {
            this._missedTosses = 0;
            if (game.nearIsHuman) this.servesHit++; // the hint has done its job after SERVE_HINT_UNTIL of these
          }
          this._lastServeKmh = e.kmh || 0;
          if (e.by === NEAR || e.by === FAR) {
            const you = e.by === NEAR && game.nearIsHuman;
            this.speedBoard.set(serveReadout(e.kmh, e.serveNumber, boardName(game.names && game.names[e.by], you)));
          }
          break;
        case 'decision': {
          this.callout.gap = (this.callout.gap || 0) + 1; // (round 8 integration: a new gap between points: one notice in it)
          this._onDecision(game, e);
          // a near miss, a huge ace, a long rally lost to an error: the
          // crowd's "ooh" / "aww" ahead of the game's applause
          // (polish pass 2) a point's reaction is the crowd director's (the game's 'crowd' event, below): here
          // only a fault's near-miss "ooh"
          this._notePoint(game, e);
          const cue = this.audio && e.decision && e.decision.type === 'fault' && pointReaction(e, this._lastServeKmh);
          if (cue) this.audio.crowd(cue.kind, cue.level);
          break;
        }
        case 'challengeOffer':
          // yours: a clear prompt (and a nudge in both hands); the CPU's: nothing until it decides
          if (e.human && game.nearIsHuman) {
            this.callout.show(CHALLENGE_PROMPT, { big: true, sub: e.simple ? 'HOLD A / X' : `PRESS A / X  ·  ${e.left} LEFT`, color: TONES.let, seconds: e.seconds + 1, priority: 'urgent' }); // (it goes with the offer: challengeClosed)
            this._pulse(this._handName, HAPTIC.challenge[0], HAPTIC.challenge[1]);
            // Easy: one gentle nudge in the racket hand (a tick in the ball hand reads as the toss)
            if (!e.simple) this._pulse(this._handName === 'left' ? 'right' : 'left', HAPTIC.challenge[0], HAPTIC.challenge[1]);
          }
          break;
        case 'challengeClosed':
          this.callout.dismiss(CHALLENGE_PROMPT); // the offer ran out: the prompt goes with it
          break;
        case 'challenge':
          this.callout.dismiss(CHALLENGE_PROMPT);
          this._startReplay(game, e);
          break;
        case 'review':
          this._onReview(game, e);
          break;
        case 'matchOver':
          this._matchCard(game, e);
          break;
        case 'score':
          // the match is decided: the moment its result counts (main.js, a
          // tournament match: recorded now, not when the end screen comes 4 s later)
          if (this.onMatchDecided && e.events && e.events.some((x) => x.type === 'match')) this.onMatchDecided(game, e, this.match);
          this._setBreak(game, e);
          this._scoreSting(game, e); // (polish pass 2: the point's sting, the end of a game, set or match)
          break;
        case 'restart':
          this._onRestart(e, game);
          break;
        case 'drillScore':
          // a lit target hit: the zone flashes, sparks fly from the bounce, a chime for the streak
          if (e.result && e.result.kind === 'target' && e.position) {
            this.targets.hit(e.position.x, e.position.y, e.position.z, this.time, e.result.zone);
            this.audio?.target(e.result.mult);
          }
          if (!e.serve && e.result && game.nearIsHuman) this._drillCall(e.result);
          break;
        case 'drillOver':
          this._drillCard(game, e);
          break;
        case 'bounce':
          this.counters.bounces++;
          this.counters.marks++;
          this.world.addBounceMark(e.position, e.speedIn, e.velocity);
          // (polish pass 2) the bounce's transient (src/world/impactFx.js): a chalk puff off a line the ball is in on
          this.impactFx.bounce(e.position, e.surface, e.velocity, e.speedIn, onLine(e.position.x, e.position.z) && (!e.live || e.inCourt));
          if (e.live) {
            this._lastBounceP.copy(e.position);
            this._lastBounceAt = this.time;
          }
          this.audio?.bounce(e);
          if (e.close) this._closeCall(e);
          if (e.close && e.live) this._markBounce(e);
          break;
        case 'net':
          this.audio?.net({ kind: e.kind, speed: e.speed, position: e.position });
          this.impactFx.net(e.position, e.kind, e.speed); // (polish pass 2: the ripple, the tape's tick)
          break;
        case 'wall':
          this.audio?.wall(e);
          break;
        case 'call':
          this.counters.calls++;
          if (!this.calloutsEnabled || this.menuOpen) break;
          if (e.prompt) {
            // an instruction from the game ("To serve: press either trigger …"): drawn as one, its key line big
            const i = e.text.indexOf(': ');
            const key = e.key || (i > 0 ? e.text.charAt(i + 2).toUpperCase() + e.text.slice(i + 3) : e.text); // (e.key: its key line given, the coach's edge notice)
            // (round 8 integration) the coach's suggestion is advice (a notice: the next quiet gap, its full time,
            // after the point's calls; at match point it is a line on the end screen instead); the toss prompt is this moment's
            if (e.coach && e.coach.matchOver) {
              // (round 9 final: its end-screen words if it has them; "?" or "." ends the sub without a colon)
              const sub = e.sub ? (/[?.!]$/.test(e.sub) ? `${e.sub} ` : `${e.sub}: `) : '';
              this._coachEndLine = `${sub}${e.coach.end || key}`;
              break;
            }
            this.callout.show(key, { big: true, sub: e.sub || (i > 0 ? e.text.slice(0, i) : ''), color: '#e8f5a8', seconds: e.seconds || 4, priority: e.coach ? 'notice' : 'call' });
          } else this.callout.show(e.text, { sub: e.sub || '', color: TONES[e.tone] || '#ffffff', seconds: e.seconds || 1.6 });
          break;
        case 'say':
          this.counters.says++;
          this._umpire(game, e.text); // (polish pass 2: the line judges shout, the umpire's score call starts with its caption)
          break;
        case 'crowd':
          if (e.kind === 'hush') {
            // (polish pass 2) the serve: a call still waiting is spoken now; a set or match point's hush is deeper
            this._flushSay();
            const sc = game.score;
            const big = game.mode === 'match' && !!sc && !!(sc.matchPointFor || sc.setPointFor);
            this.audio?.hush(14, big);
            this.crowd.serve();
            this.world.cheer(0); // (the applause settles)
          } else if (e.kind !== 'none') {
            this._crowdReact(game, e);
            if (e.kind !== 'groan' && e.kind !== 'gasp') this.world.cheer(e.level ?? 0.5); // (nobody claps a double fault)
          }
          break;
        default:
          break;
      }
    }
    ev.length = 0;
  }

  // The score before a serve (round 8, src/ui/scoreCall.js): the umpire's
  // call as a caption for SCORE_CALL_S ("15–30", "Your serve"), in a match
  // you play in the headset. The voice may be off or have no speech voice
  // on the Quest Browser, and the boards are under 1 deg from the baseline.
  // It starts now or never (callout.show's `now`): painted and uploaded in
  // the pause before the serve, never later in the point; the low caption's
  // place (17 deg under your eyes), and it fades out at the toss like every
  // caption (_calloutHold).
  _scoreCall(game, e) {
    // (closing fixes) the serve gate's clocks for this serve (_serveGate)
    this._gateReadyAt = this.time;
    this._gateCapAt = -1;
    if (game.mode !== 'match' || !game.nearIsHuman || !this.vr || !this.calloutsEnabled || !game.score) return;
    const c = scoreCaption(game.score, game.voiceNames || game.names, e.serveNumber);
    if (!c || c.key === this._scoreCallKey) {
      this._flushSay(); // (polish pass 2: no caption for this serve: the call now)
      return; // (a toss caught and served again: once)
    }
    this._scoreDue = c;
    this._scoreDueAt = this.time;
  }

  // ... shown once nothing else is up, still before the serve (a call from
  // the last point may still be fading), within SCORE_CALL_WAIT s, else dropped.
  // (closing fixes) Never behind the spawn's fade (it waits for the view to
  // come back), and before the CPU's serve it is not dropped for waiting:
  // the serve gate holds the serve for it (its cap bounds the wait).
  _scoreDueFrame(game, camera) {
    const c = this._scoreDue;
    if (!c) return;
    const gated = !!(game.serveGate && game.serveGate.on) && game.server === FAR;
    if (game.state !== 'ready' || (this.time - this._scoreDueAt > SCORE_CALL_WAIT && !gated) || !this.calloutsEnabled) {
      this._scoreDue = null;
      this._flushSay(); // (polish pass 2: no caption after all: the call now)
      return;
    }
    if (this.menuOpen || !this._canAct || this.callout.current || this.callout.queue.length || this._calloutHold(game, camera)) return;
    if (this.callout.show(c.text, { sub: c.sub, color: '#ffffff', seconds: SCORE_CALL_S, now: true })) {
      this._scoreDue = null;
      this._scoreCallKey = c.key;
      this._flushSay(); // (polish pass 2: the umpire's call starts with its caption)
      this._gateCapAt = this.time;
      this.counters.calls++;
    }
  }

  // (closing fixes) The serve gate (game.js SERVE_GATE), for the CPU's serve
  // to you in a match in the headset: what you are still reading or waiting
  // for (SERVE_HOLD bits, game.holdServe). A card you read (the match,
  // intro, set-break and tournament cards, an urgent caption such as
  // "Ready…", the lesson's panel; a notice does not hold it); the menu, a
  // pause, a held panel or such a card gone less than menuClear s ago; the
  // score's caption not yet shown or up less than `caption` s (no caption
  // for this serve, or one waiting behind a notice: serveReady less than
  // noCaption s ago). Plain fields, no allocation.
  _serveGate(game) {
    const G = game.serveGate;
    if (!G || !game.holdServe) return;
    const co = this.callout;
    let card = co.lessonActive || !!this._pendingCard || (!!co.current && co.current.cls >= CAPTION_CLASS.card);
    for (let i = 0; !card && i < co.queue.length; i++) if (co.queue[i].cls >= CAPTION_CLASS.card) card = true;
    // (a card gone counts as the menu closing: menuClear s to look up from it)
    if (this.menuOpen || game.paused || card) this._gateBlockedAt = this.time;
    let m = 0;
    if (G.on && this.vr && game.nearIsHuman && game.mode === 'match' && game.server === FAR && game.state === 'ready') {
      if (this.menuOpen || this.time - this._gateBlockedAt < SERVE_GATE.menuClear) m |= SERVE_HOLD.menu;
      if (card) m |= SERVE_HOLD.card;
      if (this._scoreDue) {
        // (a notice up keeps the caption waiting, and a notice does not hold the serve: then it is
        // a serve with no caption, noCaption s from serveReady)
        const notice = !!co.current && co.current.cls === CAPTION_CLASS.notice;
        if (!notice || this.time - this._gateReadyAt < SERVE_GATE.noCaption) m |= SERVE_HOLD.caption;
      } else if (this._gateCapAt >= 0) {
        if (this.time - this._gateCapAt < SERVE_GATE.caption) m |= SERVE_HOLD.caption;
      } else if (this.time - this._gateReadyAt < SERVE_GATE.noCaption) m |= SERVE_HOLD.caption;
    }
    game.holdServe('presenter', m);
  }

  // ---------------------------------------------- polish pass 2: feel --

  // The umpire and the line judges. text: the game's 'say' ("Out", "Fault",
  // "Double fault", "Let", a score call). Out and Fault are shouted by the
  // line judge nearest the ball's bounce (audio.lineCall: a short synthesised
  // shout from that chair; the net judge's, from the umpire's chair, for a
  // serve into the net); a let is the umpire's "Let. First service."; a
  // score call is phrased as on tour (scoreCall.js umpireCall: "Game,
  // Pemberton. Pemberton leads two games to one, first set.") and, where the
  // score's caption is coming before the next serve, starts with it
  // (_flushSay from _scoreDueFrame; at the latest the serve's hush).
  _umpire(game, text) {
    if (!this.audio) return;
    const kind = callKind(text);
    if (kind === 'line') {
      if (/^let\b/i.test(text)) {
        this.audio.say(`Let. ${game.serveNumber === 2 ? 'Second' : 'First'} service.`);
        return;
      }
      const word = /fault/i.test(text) ? 'fault' : 'out';
      const recent = this.time - this._lastBounceAt < 2.5;
      this.audio.lineCall(word, recent ? this._judgeAt(this._lastBounceP) : null);
      return;
    }
    const words = umpireCall(game.score, game.voiceNames || game.names, text);
    const caption = (kind === 'score' || kind === 'game') && this.vr && this.calloutsEnabled && game.mode === 'match' && game.nearIsHuman && game.score && !game.score.isOver;
    if (caption) {
      this._sayDue = words;
      this._sayDueAt = this.time;
    } else {
      this._sayDue = null;
      this.audio.say(words);
    }
  }

  _flushSay() {
    if (!this._sayDue) return;
    const t = this._sayDue;
    this._sayDue = null;
    this.audio?.say(t, SAY_NOW);
  }

  // The line judge's chair nearest a bounce at p (world): {x, y, z} (reused).
  _judgeAt(p) {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < LINE_CHAIRS.length; i++) {
      const c = LINE_CHAIRS[i];
      const d = (c.x - p.x) * (c.x - p.x) + (c.z - p.z) * (c.z - p.z);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    _judge.x = LINE_CHAIRS[best].x;
    _judge.y = 1.25;
    _judge.z = LINE_CHAIRS[best].z;
    return _judge;
  }

  // A point is decided ('decision'): what the crowd will react to (the game's
  // 'crowd' event follows in the same frame: _crowdReact).
  _notePoint(game, e) {
    const d = e.decision;
    const c = this._pointCtx;
    c.reason = d ? d.reason || '' : '';
    c.rally = e.rallyLength || 0;
    c.margin = Number.isFinite(e.margin) ? e.margin : null;
    c.end = '';
    const ref = game.referee;
    const tape = !!(ref && ref.netTouched && ref.netKind === 'tape');
    c.netCord = !!(d && d.type === 'point' && tape && d.winner === ref.lastHitter && d.reason !== 'net');
    c.tapeFell = !!(d && d.type === 'point' && tape && d.reason === 'net');
  }

  // The game's crowd event for a point: the director's plan (crowdDirector.js).
  _crowdReact(game, e) {
    if (!this.audio) return;
    if (game.mode !== 'match' && game.mode !== 'serve') {
      this.audio.crowd(e.kind, e.level); // (practice: as before)
      return;
    }
    const c = this._pointCtx;
    c.kind = e.kind;
    c.level = e.level ?? 0.5;
    if (this.audio.crowdPlan) this.audio.crowdPlan(this.crowd.point(c));
    else this.audio.crowd(e.kind, e.level);
    c.end = '';
  }

  // The match's score changed (a point in a match): the sting (UI bus), for a
  // person playing in a match; the end of a game, set or match its own.
  _scoreSting(game, e) {
    const ev = e.events || [];
    let end = '';
    let endWinner = null;
    for (let i = 0; i < ev.length; i++) {
      const t = ev[i].type;
      if (t === 'match' || (t === 'set' && end !== 'match') || (t === 'game' && !end)) {
        end = t;
        endWinner = ev[i].winner;
      }
    }
    this._pointCtx.end = end;
    if (!this.audio || !this.audio.sting || !game.nearIsHuman) return;
    const won = (end ? endWinner : e.winner) === NEAR;
    this.audio.sting(won ? end || 'won' : 'lost');
  }

  // Each hit: the hushed murmur rises with a long rally; a CPU's lunging get draws a collective intake.
  _rallyCrowd(game, e) {
    if (!this.audio || !this.audio.tension || e.dead || game.mode !== 'match') return;
    const n = e.rally || 0;
    this.audio.tension(this.crowd.shot(n));
    if (e.by === FAR && game.far && game.far.lastHit && game.far.lastHit.stretch >= 0.3) {
      const lv = this.crowd.stretch(n);
      if (lv > 0) this.audio.crowd('gasp', lv);
    }
  }

  // Each frame: the living murmur between points (one person in one stand
  // now and then), the crowd easing down while the menu is open, a waiting
  // score call that has waited too long.
  _crowdFrame(dt, game) {
    if (!this.audio) return;
    if (this.audio.menuAmbience) this.audio.menuAmbience(this.menuOpen);
    if (this._sayDue && this.time - this._sayDueAt > SAY_WAIT) this._flushSay();
    if (!this.audio.crowdPlan) return;
    const between = game.mode === 'match' && !this.menuOpen && game.state !== 'live' && game.state !== 'toss'; // (the end screen too: the stands stay alive behind it)
    const plan = this.crowd.idle(dt, between);
    if (plan) this.audio.crowdPlan(plan);
  }

  // Is the hit this 'haptic' event (ev[i]) belongs to one Easy fetched (hitGrade.js 'reach')?
  _fetchedNext(ev, i) {
    for (let k = i + 1; k < ev.length; k++) {
      const h = ev[k];
      if (h.type === 'hit') return !!h.human && !h.dead && hitGrade(h) === 'reach';
    }
    return false;
  }

  // Your contact (polish pass 2): the string bed's glow and a heavy hit's felt
  // (impactFx), and the drawn ball squashes against the strings for a frame
  // and stretches along its way out for two more (_squash), by its speed and
  // how clean it was; a mishit's ball barely changes.
  _contactFx(game, e) {
    const kind = flashKind(e);
    // (Easy's serve drawn short of the strings, FEEL.jumpServe: the flash is on the ball, the bed lights where the strings are, never beside them)
    if (game.racket && game.racket.valid) this.impactFx.contact(this.racket.matrix, e.serve && e.snap ? this._snapAt : this._snapFrom, e.speed, kind, e.face || 1);
    const v = e.velocity;
    const sp = v ? v.length() : 0;
    if (sp < 1) return;
    this._squashDir.copy(v).multiplyScalar(1 / sp);
    this._squashK = Math.min(1, sp / 40) * (kind === 'clean' ? 1 : kind === 'off' ? 0.5 : 0.2);
    this._squashT = 0;
  }

  // The drawn ball's squash and stretch (SQUASH): its matrix composed here
  // for those frames only (the ball's own pose, then a scale along its way
  // out), the simulation and the shadow untouched.
  _squash(dt, pos) {
    const m = this.ballView.mesh;
    if (this._squashT < 0) return;
    const t = this._squashT;
    this._squashT += dt;
    if (!pos || t > SQUASH.seconds || this._squashK <= 0) {
      this._squashT = -1;
      m.matrixAutoUpdate = true;
      return;
    }
    // the first SQUASH.flat s flattened against the strings, then stretched along the way out, easing back
    const k = this._squashK;
    const a = t < SQUASH.flat ? 1 - SQUASH.squash * k : 1 + SQUASH.stretch * k * (1 - (t - SQUASH.flat) / (SQUASH.seconds - SQUASH.flat));
    const c = 1 / Math.sqrt(a); // (volume kept: wider as it flattens, thinner as it stretches)
    const d = this._squashDir;
    m.updateMatrix();
    // M = T · (c I + (a - c) d dᵀ) · R S
    const A = _sqA.set(c + (a - c) * d.x * d.x, (a - c) * d.x * d.y, (a - c) * d.x * d.z, 0, (a - c) * d.y * d.x, c + (a - c) * d.y * d.y, (a - c) * d.y * d.z, 0, (a - c) * d.z * d.x, (a - c) * d.z * d.y, c + (a - c) * d.z * d.z, 0, 0, 0, 0, 1);
    _sqRS.copy(m.matrix).setPosition(0, 0, 0);
    m.matrix.multiplyMatrices(A, _sqRS).setPosition(m.position);
    m.matrixAutoUpdate = false;
    m.matrixWorldNeedsUpdate = true;
  }

  _pulse(hand, intensity, ms, pulses = null) {
    if (!this.pulse) return;
    this.counters.ticks++;
    this.pulse(hand, intensity, ms, pulses);
  }

  _haptics() {
    if (this._tickAt >= 0 && this.time >= this._tickAt) {
      this._tickAt = -1;
      this._pulse(this._handName, HAPTIC.point[0], HAPTIC.point[1]);
    }
  }

  // The serve hint: while you hold the ball to serve, until you toss (the
  // toss dismisses it); again after a call cut it short; every serve until
  // you have hit SERVE_HINT_UNTIL serves this session.
  _hints(game) {
    if (!this._hintArmed || !this.vr || !this.hintsEnabled || this.servesHit >= SERVE_HINT_UNTIL || this.menuOpen) return;
    if (!(game.state === 'ready' && game.server === NEAR && game.toss.armed && game.toss.holding)) return;
    if (this.callout.active) return; // wait for the umpire's call to clear
    this.counters.hints++;
    this.callout.show(this.callout.hintText, { small: true, color: '#e8f5a8', seconds: 600 });
  }

  // (the match stats count the decision themselves, in _events)
  _onDecision(game, e) {
    const d = e.decision;
    if (game.mode === 'rally') {
      this._prac.rallies++;
      this._prac.totalRally += game.rally ? game.rally.count : 0;
      return;
    }
    if (d.type !== 'point') return;
    const w = d.winner === FAR ? FAR : NEAR;
    if (w === NEAR && game.nearIsHuman) {
      // you won the point: a double tick in the racket hand
      this._pulse(this._handName, HAPTIC.point[0], HAPTIC.point[1]);
      this._tickAt = this.time + 0.12;
    }
  }

  // Numbers from the practice in progress, read every frame (no allocation)
  // so a restart (which clears the game's stats first) still has them.
  _practiceSnapshot(game) {
    const p = this._prac;
    if (p.mode !== game.mode) {
      p.mode = game.mode;
      p.rallies = p.bestRally = p.totalRally = p.serves = p.servesIn = p.bestKmh = p.aces = 0;
    }
    if (game.mode === 'rally') p.bestRally = Math.max(p.bestRally, game.rally.count, game.stats.longestRally);
    else if (game.mode === 'serve') {
      p.serves = game.stats.serves;
      p.servesIn = game.stats.servesIn;
      p.bestKmh = game.stats.bestServeKmh;
      p.aces = game.stats.aces;
    }
    const s = this.session;
    if (game.mode === 'rally') s.bestRally = Math.max(s.bestRally, p.bestRally);
    if (game.mode === 'serve') s.bestServeKmh = Math.max(s.bestServeKmh, p.bestKmh);
  }

  // What the ball you were fed came to (DRILL_CALLS), as a caption; a soft
  // sound for one you hit out (the target's chime is the hit's own).
  _drillCall(r) {
    const f = DRILL_CALLS[r.kind];
    if (!f) return;
    if (r.kind === 'out') this.audio?.drillOut?.();
    if (!this.calloutsEnabled || this.menuOpen) return;
    this.counters.calls++;
    const tone = r.kind === 'target' ? TONES.good : r.kind === 'in' ? TONES.info : r.kind === 'out' ? TONES.out : TONES.bad;
    const sub = r.kind === 'target' ? (r.mult > 1 ? `TARGET  ×${r.mult}` : 'TARGET') : '';
    this.callout.show(f(r), { sub, color: tone, seconds: 1.1 });
  }

  _onRestart(e, game = this.game) {
    this.stopCeremony();
    const p = this._prac;
    const s = this.session;
    // a replay still on screen goes with the old match (Restart during a review)
    this.hawkEye.stop();
    this.clip.valid = false;
    this._clipDue = -1;
    // a summary card still waiting for "play again" goes with the old match
    // (not a tournament's draw for the match that is starting: card.force, main.js)
    if (this.callout.current && this.callout.current.card && this.callout.current.card.footer && !this.callout.current.card.force) this.callout.dismiss();
    if (!(this._pendingCard && this._pendingCard.force)) this._pendingCard = null; // and one waiting for its moment (the summary behind the menu, a set break)
    // fold the practice that just ended into the session, and show its card
    // (the first row is the card's big number, the others its tiles)
    if (p.mode === 'rally' && p.rallies > 0) {
      s.rallies += p.rallies;
      this._showCard({
        title: 'RALLY PRACTICE',
        sub: 'Your session',
        hero: true,
        rows: [
          ['Best rally', p.bestRally],
          ['Rallies played', p.rallies],
          ['Average rally', (p.totalRally / p.rallies).toFixed(1)],
          ['Session best', s.bestRally],
        ],
      });
    } else if (p.mode === 'serve' && p.serves > 0) {
      s.serves += p.serves;
      s.servesIn += p.servesIn;
      s.aces += p.aces;
      this._showCard({
        title: 'SERVE PRACTICE',
        sub: 'Your session',
        hero: true,
        rows: [
          ['Serves in', `${Math.round((100 * p.servesIn) / p.serves)}%`],
          ['Landed', `${p.servesIn} of ${p.serves}`],
          ['Fastest', `${Math.round(p.bestKmh)} km/h`],
          ['Aces', p.aces],
        ],
      });
    }
    p.mode = e.mode;
    p.rallies = p.bestRally = p.totalRally = p.serves = p.servesIn = p.bestKmh = p.aces = 0;
    this.match.reset(e.mode);
    this._scoreCallKey = ''; // (a new match: its score from the start)
    this._coachEndLine = '';
    this._scoreDue = null;
    this._matchStartedAt = this.time;
    this.summaryLine = '';
    if (e.mode === 'match' && game && game.nearIsHuman && this.vr && this.introEnabled) this.showIntro(game);
    // the ball machine, the first time a session: what to do, before its first ball (_drillIntro)
    this._drillIntroDue = e.mode === 'drill' && !this.drillIntroShown;
    this.callout.dismiss(DRILL_AGAIN_NOTE.key);
    this.callout.dismiss(PRACTISE_AGAIN_NOTE.key);
    this._drillAgainShown = false;
  }

  // The round over and its card gone: the prompt for another round stays (DRILL_AGAIN_NOTE).
  _drillAgain(game) {
    if (game.state !== 'drillOver' || game.mode !== 'drill' || !game.nearIsHuman || !this.vr) return;
    if (this._drillAgainShown || this.menuOpen || this._pendingCard || this.callout.active || !this.calloutsEnabled) return;
    this._drillAgainShown = true;
    this.counters.hints++;
    const N = this.practiseFirst ? PRACTISE_AGAIN_NOTE : DRILL_AGAIN_NOTE;
    this.callout.show(N.key, { big: true, sub: N.sub, color: '#e8f5a8', seconds: 600, priority: 'card' });
  }

  // The ball machine's one-line instruction, once a headset session: as the
  // first round waits for its first ball (DRILL.firstFeed), once the menu has closed.
  _drillIntro(game) {
    if (!this._drillIntroDue || this.menuOpen) return;
    if (game.mode !== 'drill' || !game.nearIsHuman) {
      this._drillIntroDue = false;
      return;
    }
    if (!this.vr || !this.calloutsEnabled || game.state !== 'ready' || game.paused || !game.spawned || game.spawnRequest) return; // (not behind a spawn's fade)
    this._drillIntroDue = false;
    this.drillIntroShown = true;
    this.counters.hints++;
    this.callout.show(DRILL_INTRO.key, { big: true, sub: DRILL_INTRO.sub, color: '#e8f5a8', seconds: 6, priority: 'call' });
  }

  // The drill's round is over: its summary, waiting for A / X (another round) or B / Y (the menu: another pattern).
  _drillCard(game, e) {
    const S = e.summary;
    this.drillRounds++;
    if (S.newBest && this.onDrillBest) this.onDrillBest({ ...game.drill.best });
    this._showCard({
      title: 'BALL MACHINE',
      sub: `${formatSetting('drillPattern', e.pattern)} · ${formatSetting('drillSpeed', e.speed)}${S.newBest ? ' · NEW BEST' : ''}`,
      hero: true,
      rows: [
        ['Score', S.score],
        ['Targets', `${S.targets} of ${S.balls}`],
        ['In court', `${S.hitPct}%`],
        ['Best streak', S.bestStreak],
        ['Pace', S.paceKmh > 0 ? `${S.paceKmh} km/h` : '–'],
        ['Personal best', S.best],
      ],
      footer: this.vr ? (this.practiseFirst ? PRACTISE_FOOTER : DRILL_CARD_FOOTER) : 'Again in a moment',
      seconds: this.vr ? 60 : 6,
      color: TONES.good,
    });
  }

  // The menu is opening over a card that waits for you (the match summary):
  // keep it for when the menu closes.
  keepCardForLater() {
    const cur = this.callout.current;
    if (cur && cur.card && cur.card.footer) this._pendingCard = cur.card;
    // (round 7) the ball machine's first-ball instruction, up or waiting: shown again once the menu closes (_drillIntro)
    if ((cur && cur.text === DRILL_INTRO.key) || this.callout.queue.some((q) => q.text === DRILL_INTRO.key)) this._drillIntroDue = true;
  }

  // A practice that is being left without its card (the warm-up switching
  // modes): forget its numbers so the restart shows nothing.
  forgetPractice() {
    const p = this._prac;
    p.rallies = p.bestRally = p.totalRally = p.serves = p.servesIn = p.bestKmh = p.aces = 0;
  }

  // The match card before the first point: who, where, what format.
  showIntro(game) {
    const names = game.names || { near: 'YOU', far: 'CPU' };
    const first = game.server === NEAR ? 'You serve first' : `${capitalise(names.far)} serves first`;
    // a tournament match: its own card (src/ui/tournamentCards.js preMatchCard)
    const own = this.introCard ? this.introCard(game, first) : null;
    if (own === false) return; // (main.js shows it later)
    // (the card itself, not a copy: the flow dismisses it by identity when you are ready, src/app/tourFlow.js)
    if (own) {
      if (!own.color) own.color = TONES.info;
      return this._showCard(own);
    }
    this._showCard({
      title: `${names.near}  vs  ${names.far}`,
      sub: `MATCH · ${formatSetting('difficulty', game.difficulty).split(' · ')[0]}`, // (a tournament match has its own card: main.js introCard)
      rows: [
        ['Opponent', formatSetting('difficulty', game.difficulty)],
        ['Court', formatSetting('surface', game.surfaceId)],
        ['Format', FORMAT_RULES[game.format] || FORMAT_RULES.one],
        ['Play style', formatSetting('assist', game.assist)],
        ['Serve', first],
      ],
      seconds: 5.5,
      color: TONES.info,
    });
  }

  // The end screen (Callout's 'final' card), from this match's stats.
  _matchCard(game, e) {
    const m = this.match;
    const n = m.near;
    const f = m.far;
    const names = game.names || { near: 'NEAR', far: 'FAR' };
    const w = e.winner === FAR ? FAR : NEAR;
    // (a tiebreak-only match is its points, 7–5, not a set won 1–0)
    const tbOnly = e.format === 'tiebreak' && e.tiebreaks && e.tiebreaks[0];
    const setsShown = tbOnly ? [e.tiebreaks[0].slice()] : (e.sets || []).map((s) => s.slice());
    const sets = setsShown.map((s) => (w === NEAR ? `${s[0]}–${s[1]}` : `${s[1]}–${s[0]}`)).join('  ');
    const human = game.nearIsHuman;
    const banner = human ? (w === NEAR ? 'YOU WIN' : `${names.far} WINS`) : `${names[w]} WINS`;
    // a tournament match: its banner, the next match and its own actions (main.js onMatchCard)
    const tour = this.onMatchCard ? this.onMatchCard(game, e, m) : null;
    const kmh = (v) => (v > 0 ? Math.round(v) : '–');
    // (round 8: one line, the level, not the name, which is on the score's rows; round 9: at 45 px,
    // 1.22 deg, without the minutes, so it is never squeezed)
    const facts = [`Longest rally ${m.longestRally}`, `${formatSetting('surface', game.surfaceId)} court`, human ? formatSetting('difficulty', game.difficulty).split(' · ')[0] : ''].filter(Boolean).join(' · ');
    // in the headset the screen waits for you (A / X plays again); the
    // exhibition's goes after 9 s
    const waits = human && this.vr;
    this._showCard({
      kind: 'final',
      title: `${banner} ${sets}`,
      banner,
      kicker: 'Match over', // (a tournament match's own: its round and event, main.js onMatchCard)
      winner: w,
      lost: human && w !== NEAR,
      cols: [String(names.near), String(names.far)],
      sets: setsShown,
      tiebreaks: tbOnly ? [] : m.tiebreaks.slice(),
      facts,
      advice: this._coachEndLine || '', // (round 8 integration: the coach's suggestion at match point)
      longestRally: m.longestRally,
      rows: finalRows(m.rows()),
      seconds: waits ? 600 : 9,
      color: TONES.good,
      footer: waits ? CARD_FOOTERS.matchOver : '',
      actions: waits ? FINAL_ACTIONS : [],
      ...(tour || {}),
      ...(tour && !waits ? { footer: '', actions: [] } : {}),
    });
    if (tour && tour.champion) this.startCeremony(tour.eventName || ''); // (closing pass: the event's name on the cup's plate)
    // the side board's strip keeps it (it shows the first parts that fit)
    this.summaryLine = `Aces ${n.aces}–${f.aces} · Winners ${n.winners}–${f.winners} · Fastest ${kmh(Math.max(n.fastest, f.fastest))} km/h · Rally ${m.longestRally}`;
  }

  // The end of a set that is not the last: the score in sets and five
  // numbers, between the points (a transient card: it is dropped if the
  // next point starts before it could be read).
  _setBreak(game, e) {
    if (game.mode !== 'match' || !game.nearIsHuman || !this.vr) return;
    const evs = e.events || [];
    const set = evs.find((x) => x.type === 'set');
    if (!set || evs.some((x) => x.type === 'match')) return;
    const names = game.names || { near: 'YOU', far: 'CPU' };
    const g = set.games;
    const won = set.winner === NEAR ? `${g[0]}–${g[1]}` : `${g[1]}–${g[0]}`;
    const who = set.winner === NEAR ? 'YOU TAKE' : `${names.far} TAKES`;
    const sw = game.score ? game.score.setsWon : { near: 0, far: 0 };
    const m = this.match;
    // after the point's calls ("WINNER", "SET"): it waits for the caption to clear
    const card = {
      title: `${who} SET ${set.setIndex + 1}  ${won}`,
      sub: `End of set ${set.setIndex + 1}  ·  Sets ${sw.near}–${sw.far}`,
      cols: [String(names.near), String(names.far)],
      rows: setBreakRows(m.rows({ full: false })),
      seconds: 7,
      transient: true,
      color: set.winner === NEAR ? TONES.good : TONES.info,
    };
    this._showCard(card, true);
  }

  // The trophy moment (a tournament won): the crowd's roar (its existing
  // cues), the stands' cheer, the cup on its table out of your reach and
  // the confetti round you for CEREMONY.seconds (+2 draw calls while it lasts).
  startCeremony(title = '') {
    const c = this._ceremony;
    c.t = 0;
    c.roared = false;
    const head = this.game && this.game.headWorld;
    _cerHead.set(head ? head.x : 0, 1.7, head ? head.z : 12.3);
    // your forward on the court: where the camera looks, else toward the net
    let fx = 0;
    let fz = -1;
    const cam = this._camera;
    if (cam && cam.matrixWorld) {
      const e = cam.matrixWorld.elements;
      const l = Math.hypot(e[8], e[10]);
      if (l > 0.2) {
        fx = -e[8] / l;
        fz = -e[10] / l;
      }
    }
    this.ceremony.show(_cerHead, fx, fz, this._ceremonyLight(), this._handName || (this.settings && this.settings.hand), title); // (round 9: out of reach, to your off-hand side; final pass: the hand setHand last had, not the settings the presenter was built with)
    this.audio?.crowd('bigApplause', 1);
    this.world.cheer?.(1);
    this.ceremonies = (this.ceremonies || 0) + 1;
  }

  // The session's hemisphere and sun for the cup's gold (null: the defaults).
  _ceremonyLight() {
    const L = this.world.lights;
    const s = this.world.session;
    if (!L || !s) return null;
    const o = _cerLight;
    o.sky.copy(L.hemi.color).multiplyScalar(L.hemi.intensity);
    o.ground.copy(L.hemi.groundColor).multiplyScalar(L.hemi.intensity);
    o.sun.copy(L.sun.color).multiplyScalar(L.sun.intensity / Math.PI);
    o.sunDir = s.light.sunDir;
    return o;
  }

  get ceremonyActive() {
    return this._ceremony.t >= 0;
  }

  // (round 8 integration) the ceremony goes with its match: a restart, another game ("Next event", a
  // session's end and the desktop exhibition after it), a new session
  // (round 9) The graphics tier's extras (perfGovernor.js TIER_FX: {racketShadow, confetti}).
  // A change waits for a gap between points (a shadow does not vanish mid-swing).
  setTierFx(fx) {
    if (!fx || (fx.racketShadow === this.tierFx.racketShadow && fx.confetti === this.tierFx.confetti && (fx.impactFx ?? 1) === this.tierFx.impactFx && !this._fxPending)) return;
    this._fxPending = fx;
    this._applyTierFx();
  }

  _applyTierFx() {
    const fx = this._fxPending;
    const g = this.game;
    if (!fx || (g && (g.state === 'live' || g.state === 'toss'))) return;
    this._fxPending = null;
    this.tierFx = { racketShadow: !!fx.racketShadow, confetti: Math.max(0, Math.min(1, fx.confetti)), impactFx: Math.max(0, Math.min(1, fx.impactFx ?? 1)) };
    this.impactFx.setLevel(this.tierFx.impactFx); // (polish pass 2)
    // the confetti's pieces are drawn in order and placed at random: a share of them is a sparser fall
    const cg = this.ceremony.confetti.geometry;
    const pieces = cg.index.count / 6;
    cg.setDrawRange(0, Math.round(pieces * this.tierFx.confetti) * 6);
  }

  stopCeremony() {
    const c = this._ceremony;
    if (c.t < 0) return;
    c.t = -1;
    this.ceremony.hide();
  }

  _ceremonyFrame(dt) {
    const c = this._ceremony;
    if (c.t < 0) return;
    c.t += dt;
    if (c.t >= CEREMONY.seconds) {
      c.t = -1;
      this.ceremony.hide();
      return;
    }
    this.ceremony.update(c.t);
    if (!c.roared && c.t >= CEREMONY.roarAt) {
      c.roared = true;
      this.audio?.crowd('bigApplause', 1);
      this.world.cheer?.(1);
    }
  }

  // later: wait until the caption is clear (the set break, after its calls)
  _showCard(card, later = false) {
    this.lastCard = card;
    if (!this.calloutsEnabled) return;
    if (this.menuOpen || later) {
      this._pendingCard = card; // after the menu closes
      return;
    }
    this.callout.show(card.title, { card, seconds: card.seconds || 7, color: card.color || TONES.good, force: !!card.force });
  }

  // One line for the pause menu: the session so far.
  sessionLine() {
    const g = this.game;
    if (!g) return '';
    const p = this._prac;
    const s = this.session;
    if (g.mode === 'rally') {
      const best = Math.max(s.bestRally, p.bestRally);
      return best > 0 ? `Session best rally ${best} · ${s.rallies + p.rallies} rallies` : '';
    }
    if (g.mode === 'drill') {
      const D = g.drill;
      return `Ball machine: score ${D.score} · ball ${Math.min(DRILL.balls, D.fed)}/${DRILL.balls} · best ${Math.max(D.score, D.bestNow)}`;
    }
    if (g.mode === 'serve') {
      const serves = s.serves + p.serves;
      if (!serves) return '';
      return `Session: ${s.servesIn + p.servesIn}/${serves} serves in · fastest ${Math.round(Math.max(s.bestServeKmh, p.bestKmh))} km/h`;
    }
    const m = this.match;
    if (m.near.points + m.far.points === 0) return '';
    if (g.state === 'matchOver' && this.lastCard) return this.lastCard.title; // "YOU WIN 6–4"
    // one line on the menu's first page (8 rows: a wrapped line would squeeze them)
    return `Aces ${m.near.aces}–${m.far.aces} · winners ${m.near.winners}–${m.far.winners} · top serve ${Math.round(m.near.fastest)} km/h`;
  }

  // ------------------------------------------------- challenges, replay --

  // The ball's position this frame into the trail (game time): in play, and
  // for a moment after a call ended the point (an OUT call stops play at the
  // bounce; the replay shows the ball going on past its mark).
  _record(game) {
    if (game.ballHeld === null && game.ball.active && (game.ballInPlay || (game.state === 'pointOver' && game.stateTime < 0.5))) {
      const p = game.ball.state.position;
      this.trail.push(game.time, p.x, p.y, p.z);
    }
    if (this._clipDue >= 0 && game.time >= this._clipDue) this._cutClip();
  }

  // A close live bounce: its exact point goes into the trail, and the clip
  // round it is cut a moment later (before the ring forgets its start).
  _markBounce(e) {
    const t = Number.isFinite(e.at) ? e.at : this.game ? this.game.time : 0;
    this.trail.push(t, e.position.x, e.position.y, e.position.z);
    const c = this._clipAt;
    c.t = t;
    c.x = e.position.x;
    c.y = e.position.y;
    c.z = e.position.z;
    this._clipDue = t + HAWK.after + 0.04;
  }

  _cutClip() {
    this._clipDue = -1;
    const c = this._clipAt;
    const n = this.trail.copyWindow(c.t - HAWK.before - 0.05, c.t + HAWK.after + 0.05, this.clip);
    this.clip.bounceT = c.t;
    this.clip.bx = c.x;
    this.clip.by = c.y;
    this.clip.bz = c.z;
    this.clip.valid = n >= 4;
  }

  // A challenge (or an automatic replay): the replay starts.
  _startReplay(game, e) {
    if (this._clipDue >= 0) this._cutClip();
    const b = e.bounce;
    const clip = this.clip;
    // the recorded flight if it is this bounce's, else one rebuilt from its velocities
    if (!(clip.valid && Math.abs(clip.bx - b.x) < 1e-4 && Math.abs(clip.bz - b.z) < 1e-4)) syntheticClip(clip, b, HAWK.before, HAWK.after);
    this.hawkEye.start(e, clip);
    this.counters.replays = (this.counters.replays || 0) + 1;
    // the crowd leans in
    if (this.audio) this.audio.crowd('gasp', 0.32);
  }

  _onReview(game, e) {
    this.hawkEye.reveal(e);
    const human = e.human && game.nearIsHuman;
    if (e.overturned) {
      this.audio?.crowd('bigApplause', 0.8);
      this.world.cheer(0.85);
      if (human) {
        this._pulse(this._handName, HAPTIC.point[0], HAPTIC.point[1]);
        this._tickAt = this.time + 0.12;
      }
    } else if (!e.auto) {
      this.audio?.crowd(human ? 'groan' : 'applause', human ? 0.35 : 0.45);
      this.world.cheer(0.4);
    } else this.audio?.crowd('ooh', 0.4);
  }

  // The replay panel: shown between points only; it renders its own view.
  _replay(dt, game, camera) {
    const h = this.hawkEye;
    if (!h.active) return;
    if (game.state === 'live' || game.state === 'toss' || game.mode !== 'match') {
      h.stop(); // never over a ball in play
      return;
    }
    h.update(dt, camera, this.vr, this.renderer);
  }

  _closeCall(e) {
    this.ring.position.set(e.position.x, 0.006, e.position.z);
    this.ring.visible = true;
    this._ringT = 2.8;
    this.lastClose = { position: e.position.clone(), margin: e.margin, time: this.time };
  }

  _updateRing(dt) {
    if (!this.ring.visible) return;
    this._ringT -= dt;
    if (this._ringT <= 0) {
      this.ring.visible = false;
      this.impactFx.closeRing(0, 0, 0, 0);
      return;
    }
    const t = 2.8 - this._ringT;
    const pulse = 0.75 + 0.25 * Math.sin(t * 9);
    this.ring.material.opacity = Math.min(1, t * 6, this._ringT * 2) * pulse;
    const s = 1 + 0.12 * Math.sin(t * 9);
    this.ring.scale.set(s, 1, s);
    this.impactFx.closeRing(this.ring.position.x, this.ring.position.z, s, this.ring.material.opacity);
  }

  // Audio listener on the camera; only touched when the head really moved.
  _listener(camera) {
    if (!this.audio) return;
    const e = camera.matrixWorld.elements;
    _lp.set(e[12], e[13], e[14]);
    _lf.set(-e[8], -e[9], -e[10]);
    if (_lp.distanceToSquared(this._listenerAt) < 4e-4 && _lf.dot(this._listenerFwd) > 0.9994) return;
    this._listenerAt.copy(_lp);
    this._listenerFwd.copy(_lf);
    _lu.set(e[4], e[5], e[6]);
    this.audio.setListener(_lp, _lf.normalize(), _lu.normalize());
  }
}

const capitalise = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1).toLowerCase();

// The end screen's stat rows (last pass: five at most, callout.js FINAL): the
// first five a match has of FINAL_KEEP, in the match's own order; the rest are
// on Your session › Details (moreStatsRows, main.js sessionReport).
export const FINAL_ROWS = 5;
// (round 9 final) the set break's rows: four at most (the card's top edge stays under -6 deg, its bottom over -27)
export const SET_BREAK_KEEP = Object.freeze(['1st serve in', 'Winners', 'Unforced errors', 'Break points won', 'Aces']);
export function setBreakRows(rows) {
  const out = [];
  for (const k of SET_BREAK_KEEP) {
    const r = rows.find((x) => x[0] === k);
    if (r && out.length < 4) out.push(r);
  }
  return out;
}
export const FINAL_KEEP = Object.freeze(['Total points won', 'Winners', 'Unforced errors', 'Aces', '1st serve in', 'Break points won', 'Double faults', 'Fastest serve (km/h)']);
function finalRows(rows) {
  const keep = FINAL_KEEP.filter((k) => rows.some((r) => r[0] === k)).slice(0, FINAL_ROWS);
  return rows.filter((r) => keep.includes(r[0]));
}
// The match's rows the end screen leaves out, as report lines ("MATCH  Won on 1st serve 62 %–48 %")
export function moreStatsRows(rows) {
  const shown = finalRows(rows);
  return rows.filter((r) => !shown.includes(r)).map((r) => `MATCH  ${r[0]} ${r[1]}–${r[2]}`);
}
