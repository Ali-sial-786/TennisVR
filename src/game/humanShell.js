// The human side of the shell: turns one frame of tracked input (head and
// controllers in the XR reference space, i.e. rig-local) into the WORLD poses
// TennisGame wants, and moves the player around the court.
//
//   - one thumbstick turns you (settings turnStick: the right one by default,
//     whichever hand holds the racket), the other moves you, both through
//     Locomotion, inside
//     game.playerBounds (behind the baseline while serving)
//   - a snap turn or teleport resets the racket and toss velocity history
//   - game.spawnRequest is carried out behind a fade (fade out -> teleport ->
//     game.spawnDone() -> fade in), or at once when no fade is given (tests)
//
// Facing after a spawn: "forward" in your room should point at the net after
// every spawn, so a spawn turns the rig to face you at the net, but only when
// you are more than SPAWN_YAW_TOLERANCE off. A smaller error is left alone:
// re-aligning to wherever the head happens to look at that instant would
// just add a needless rotation and drift your room's forward. An explicit
// re-centre (A / X, game.spawnRequest.recentre) always faces the net.
//
// The same class runs in the headset (fed by XRInput), in the fake-XR debug
// mode and under RobotHuman in Node, so all three exercise the same path.
// update() allocates nothing.
//
// A long frame (a hitch) is clamped to the game's own step (GAME.maxDt):
// TennisGame.step slows the ball and the AI down rather than jump, so the
// rig must too. Moving the rig by the whole frame while the game advanced
// only 1/30 s would let you outrun the slowed ball, and RacketRig, which
// divides the racket's world motion by the game's dt, would read the extra
// rig jump as racket speed (+13 m/s on a 100 ms hitch at a sprint). Found
// running in an emulated WebXR session, where frames are that long.
//
// Comfort and control options (settings):
//   moveDir 'court' | 'head' | 'hand': the move stick moves you relative
//     to the court (round 8's default: stick forward runs at the net, stick x
//     along the baseline, whatever you look at; the court axis nearest the
//     rig's yaw, locomotion.js courtYaw, so after snap turns it follows your
//     room's forward in 90 degree steps), to where your head looks (the
//     default before round 8: watching a cross-court ball, "right" ran
//     diagonally) or to where the move stick's controller points;
//   recover (default off; only on the Assisted Play style; always on with
//     Auto-move, below): after your shot,
//     while it travels to the opponent and your stick is idle, you glide
//     gently (<= RECOVER.speed, RECOVER.accel) back toward the ready position
//     a beginner forgets to return to, and the glide ends the moment you
//     touch the stick or the opponent hits. The vignette covers it like any
//     stick motion;
//   stance 'standing' | 'seated': seated lifts the world's floor so your eyes
//     sit at a standing player's height (SEATED_EYE, or your own measured
//     standing eye height, eyeHeight) at every spawn, so a seated player
//     reaches the same balls (and the controllers ride up with the head: the
//     offset is the rig's, not a per-pose fudge);
//   sidestep (default off; only on the Assisted Play style): while the
//     opponent's ball comes toward you and your stick is idle, small
//     automatic steps sideways (<= SIDESTEP.speed, lateral only, easing to a
//     stop) put the ball's line at your forehand (or your backhand, if that
//     is nearer) contact point; any stick input ends it at once, and it stops
//     when the ball gets close. The vignette covers it like any stick motion;
//   backhand 'auto' | 'one' | 'two': Two-handed (Automatic: once it has rested there a moment) lets the off hand join the racket hand
//     on the handle (src/player/twoHand.js): the racket pose handed to the
//     game is then the two hands' fused pose, and input.twoHand (0..1) tells
//     the presenter to draw the off hand on the handle;
//   autoMove 'auto' | 'on' | 'off' (round 5, the Easy play style): Auto-move.
//     'auto' (the default) is on with Easy only, 'on' on Easy and Assisted.
//     When the opponent's ball comes, the game works out where your head
//     should be for it to pass ~0.55 m to your racket side between knee and
//     chest height (game.comfort) and you are carried there; after your shot
//     a short, slow glide takes you part of the way back to the middle. It
//     moves you by a planned displacement, not to a spot, so a step you take
//     in your room adds on top instead of being undone. The vignette covers
//     it like any stick motion.
//   ... and how (round 5b): autoMove 'autoBlink' | 'onBlink' blink you there
//     instead of the glide (settings.js; or autoMoveStyle 'glide' | 'blink').
//
// Auto-move, round 5b (docs/dev/reports/easy-mode.md, findings 3, 4, 6, 8, 11):
//   - the carry is PLANNED: as soon as the opponent's ball is known
//     (game.comfort), a jerk-limited S-curve (locomotion.js sCurve: the
//     acceleration ramps up, holds, ramps down, then the mirror to a stop: no
//     step in acceleration, ever) within AUTO_MOVE's limits (3 m/s, 4 m/s^2,
//     16 m/s^3), ending AUTO_MOVE.arriveEarly before the ball when it can,
//     stretched up to 2x (gentler still) when the ball leaves the time.
//     Against an opponent faster than the Beginner, a carry those limits
//     would end after the ball may use up to 3.5 m/s, 5.5 m/s^2, 60 m/s^3
//     (stretched to end just before it); one that could not end within
//     AUTO_MOVE.lost s of the ball is not started (out of reach: you stay).
//     No carry at all when the spot is within AUTO_MOVE.skip (the ball comes
//     within your reach), and a carry stops AUTO_MOVE.slack short of it (the
//     zone forgives that). A glide still going (the recovery) eases out
//     inside the new plan over AUTO_MOVE.blend s (no stop, no step);
//   - 'blink': instead of the glide, a short fade to dark, an instant move,
//     a fade back (the existing FadeScreen: no new draw call, already warm),
//     only while the ball is at least AUTO_MOVE.blinkLead s away: one for the
//     ball, one for the recovery (<= 2 a ball);
//   - the remainder is recomputed every frame from where the rig has really
//     carried your head (your own steps and turns taken out), so a snap or
//     smooth turn mid-carry (the rig turns about your head) no longer
//     leaves you 0.5 m off;
//   - a swing stops the carry only when it is a real forward swing (your
//     racket head toward the net at AUTO_MOVE.holdSwing m/s or more,
//     RELATIVE TO YOUR BODY: being carried is not a swing) within
//     AUTO_MOVE.brakeLead s of the ball, never a take-back; and smoothly
//     (a cubic stop from the speed and acceleration it has, <= 5 m/s^2);
//   - the stick cancels the carry only when it is tilted on purpose (past
//     AUTO_MOVE.deliberate, or any tilt held AUTO_MOVE.stickHold s); a
//     drifting stick (XRInput learns its rest) no longer cancels every ball;
//   - after your shot: part of the way back (AUTO_MOVE.recover), late and
//     slow, ended smoothly by the opponent's hit, a swing, the stick or
//     your own steps;
//   - the snap turn is ignored while your racket swings (faster
//     than TURN_HOLD.swing relative to your body) or the ball is within
//     TURN_HOLD.ball s of you (a stick knocked mid-swing was a 45 deg jump);
//     a stick held through that must come back to the centre before it
//     snaps (Locomotion opts.noTurn: never re-armed while ignored). A smooth
//     turn never stops for the ball or a swing (the systems audit: it froze
//     0.3-0.7 s around nearly every ball); only a stick on the racket's hand
//     first tilted in the middle of a swing (a thumb knocked: _knocked) does
//     nothing until the swing ends;
//   inp.rigMotion: the rig's velocity and yaw rate this frame (RacketRig's
//   body-relative velocity); inp.carried: Auto-move moved you this frame.
//   diag: 'automove.carries', 'automove.arrived', 'automove.late',
//   'automove.stickCancel', 'automove.brakes', 'automove.blinks', sample
//   'automove.metres' (each carry).
//
// Round 8 (docs/dev/reports/vr.md, "Round 8: real-device hardening"):
//   - the glide's profile: velocity steps instead of long ramps (AUTO_MOVE:
//     to its speed in ~0.2 s, never over 3 m/s; when the ball leaves time it
//     cruises slower with the same short ramps instead of stretching them);
//     the vignette closes in on being carried and on the acceleration
//     (comfort.js);
//   - your own steps along the carry shorten what is left of it (A.own: the
//     head's physical travel along the carry since it started; its positive
//     part takes the plan down to (d - own) / d of itself, never below what
//     the rig has already done, and the rig never moves you backwards):
//     stepping toward a wide ball no longer leaves you jammed on top of it;
//   - the room (ROOM): at each spawn, a standing player whose head is more
//     than ROOM.far from the middle of the play space (the reference space's
//     origin, or the centre of the guardian's bounds when the runtime gives
//     them: roomCentre, main.js) gets a marker on the floor there and a line
//     of text (main.js); the next point waits for them at most ROOM.hold s,
//     or until they are within ROOM.near (`roomHolding`); never mid-rally.
//     diag 'room.marker', sample 'room.offset';
//   - the floor against your measured eye height (FLOOR_CHECK.measured): a
//     standing eye height off by more than 8 cm from "Measure me" on two
//     spawns running sets `floorOff` (main.js offers to re-measure); nothing
//     is moved. diag sample 'floor.eyeDiffCm';
//   - the racket's velocity gets the real time between frames (inp.frameDt,
//     XRInput's from the frames' predicted display times): this class and
//     the game step at most GAME.maxDt, the hand moved for the whole frame
//     (RacketRig.update).
//
// The floor (round 5): a standing player whose eyes come out lower than
// FLOOR_CHECK.min or higher than FLOOR_CHECK.max above the 'local-floor'
// floor (a mis-set guardian floor, or sitting down without choosing Seated)
// is lifted (or lowered) to a standard eye height at each spawn, as Seated
// does; `floorAdjusted` says so (main.js tells the player once).
import * as THREE from 'three';
import { Locomotion, wrapAngle, yawFromQuaternion, sCurve, sAt, courtYawInto, SPRINT_LOCOMOTION } from '../player/locomotion.js';
import { GAME, SERVE_GATE, SERVE_HOLD } from './game.js';
import { NEAR, FAR, COURT } from '../core/constants.js';
import { TwoHandGrip } from '../player/twoHand.js';
import { VIGNETTE_HOLD } from '../player/comfort.js';
import { diag } from './diag.js';

export const SPAWN_YAW_TOLERANCE = THREE.MathUtils.degToRad(25);

// The recovery drift (Assisted): where to, how fast.
export const RECOVER = Object.freeze({
  speed: 2.2, // m/s at most (a brisk walk)
  accel: 5, // m/s^2
  depth: 0.8, // m behind the baseline
  minDist: 0.5, // m: closer than this to the ready spot is ready
  netZ: 9, // a player inside this (at the net) only recovers sideways
});
export const SEATED_EYE = 1.62; // m: the eye height a seated player is lifted to (unless measured)

// The automatic side-step (Assisted, opt-in): how fast, and where to.
export const SIDESTEP = Object.freeze({
  speed: 1.6, // m/s at most, sideways only (a shuffle, slower than the recovery glide)
  accel: 4, // m/s^2
  contactAhead: 0.45, // the ball's line is read this far in front of your head ...
  side: 0.8, // ... and put this far to your side (where a forehand / backhand meets it)
  minErr: 0.15, // closer than this: in place
  stopAhead: 1.2, // m: the ball this close in front of you (or past you): no more steps
  prep: 0.3, // m: the racket hand this far to one side of your head picks that side ...
  forehandBias: 0.8, // ... else the forehand, unless the backhand is this much nearer
});

// Auto-move (Easy; settings autoMove, autoMoveStyle; see the header). Round
// 8: never faster than 3 m/s, and to that speed in ~0.2 s (2 x jerk-limited
// 0.05 s + 0.1 s at 20 m/s^2): a brief velocity step the inner ear barely
// notices instead of 0.5-1 s of visual acceleration it does not feel (it was
// 3-3.5 m/s at 4-5.5 m/s^2, 16-60 m/s^3: 0.75-1 s to speed). Covering the
// Club's balls no longer needs 3.5 m/s: the short ramps save more time.
export const AUTO_MOVE = Object.freeze({
  // the S-curve's limits: speed m/s, acceleration m/s^2, jerk m/s^3 ...
  speed: 3.0,
  accel: 20,
  jerk: 400,
  // ... and when those would get you there after the ball, against an opponent faster than the
  // Beginner: the same (round 8: no faster glide; the urgent branch is kept for a tuning that wants it)
  speedMax: 3.0,
  accelMax: 20,
  jerkMax: 400,
  stretch: 1.2, // (9 of 10 pass: was 2: a third of the live play against Club and up spent being moved) the plan takes up to this x the shortest time the limits allow, when the ball leaves the time (a slower cruise: planMove)
  minT: 0.5, // s: the shortest carry
  arriveEarly: 0.8, // s: a carry ends this long before the ball reaches the spot (time to set up, as you would)
  skip: 0.4, // m: the spot this close: no carry (the ball comes within your reach)
  lost: 0.8, // s: a carry that would end this long after the ball: none (out of reach; you stay)
  runOn: 0.5, // s: the point over, a glide with more than this to go stops (eased) instead of running on
  slack: 0.2, // m: a carry stops this short of the spot
  kp: 2.5, // 1/s: the plan's position feedback (the bounds, a lagging start)
  holdSwing: 3, // m/s: your racket head toward the net this fast (relative to your body) ...
  brakeLead: 0.45, // s: ... this close to the ball's arrival: a smooth stop
  brake: 12, // m/s^2: that stop's peak deceleration ... (round 8: short stops; was 5)
  ease: 10, // m/s^2: ... and any other stop's (the point over, the ball played, a re-plan; was 3)
  minBrake: 0.15, // s (was 0.3)
  deliberate: 0.4, // the stick (past its dead zone) this far: it takes over at once ...
  stickHold: 0.2, // s: ... or past stickMin held this long; less is ignored while you are carried
  stickMin: 0.1, // (a worn stick's drift before XRInput has learned it reads ~0.03 here)
  blinkLead: 0.5, // s: a blink only while the ball is at least this far off
  blinkClear: 0.25, // s: (round 8) ... and over (the screen clear) at least this long before it: a blink still dark later moves nothing
  blinkOut: 0.035, // s: the blink's fade to dark ... (closing pass: dark <= 120 ms in all; was 0.07 + 0.12)
  blinkIn: 0.07, // s: ... and back
  // (closing pass) the blink style is a hybrid (AUTO_MOVE_HYBRID below)
  // after your shot: part of the way back to the middle, late and slow
  recover: Object.freeze({ delay: 0.35, share: 0.5, max: 1.5, minDist: 0.8, speed: 1.2, accel: 8, jerk: 160, ownStep: 0.6 }),
  track: 60, // m/s^2: Locomotion follows the plan's velocity exactly (its own ease never cuts in)
  blend: 0.4, // s: a glide still going when a new carry starts eases out inside it over this long (was 0.8)
  arrive: 0.05, // m: there
  // Approach + volley in the ball machine (round 7): after your approach shot, up to this far from
  // the net (inside DRILL.volleyFrom, where the machine feeds the ball to volley), in about `within` s
  volleyUp: Object.freeze({ z: 4.8, within: 1.6 }),
});

// Auto-move's blink style as a hybrid (closing pass, docs/dev/STATUS.md
// "Closing pass: visuals and comfort": ~190 ms of dark mid-flight on every
// incoming ball broke the ball's tracking). The setting's values stay
// ('autoBlink', the default, and 'onBlink'); what they do:
//   - a move of at most glideMax m (most of them: the opponent's ball comes
//     near you) is a slow glide: at most `speed` m/s, eased (accel, jerk),
//     the vignette held at VIGNETTE_HOLD.cap (HumanShell.autoLight); your
//     racket being carried is not your swing (as the glide style);
//   - a longer one is a blink, at most ONE for an incoming ball, started
//     within `window` s of the opponent's contact (game.landing.hitAt) and
//     never later than `flight` x the ball's flight to the net, dark for
//     blinkOut + blinkIn (+ a frame) <= 120 ms, never while your own swing
//     is on (the racket faster than AUTO_MOVE.holdSwing relative to you);
//     when it may not blink (late, swinging, a second time), it glides;
//   - (until the audit pass, below: no recovery after your shot).
// HumanShell.blinkGlide = 0 (tools) makes every move a blink, as before.
// (closing fixes) The slow glide only when, at its own limits, it is there
// `early` s before the ball (it was often late: more balls out of reach in a
// first session); else a blink when one may start, else the ordinary glide
// (AUTO_MOVE's). A move under `minBlink` m is never a blink (BLINK_REACH
// shortened some to a few cm): it glides.
// (audit pass) The blinks were still 1-3 a point against Club and up, dark just as the opponent hit, when
// you read the ball. Now a glide does nearly all of it:
//   - `back`: after your shot a short glide back toward the middle, while your own ball flies, only when you were
//     pulled well out of it (feel pass: 1.6 m, at most 1.2 m back; it was 0.6 m and 90 % of the way, a quarter of all
//     live play against Club and up spent being moved; 9 of 10 pass: only from 4 m out: nearer, the carry to the next
//     ball is as good without it, the same balls returned and points won, and it was half of all the gliding;
//     then not at all there, minDist beyond the court: the next carry starts from where you are); `skip`: on Easy against them a spot this near is no move;
//   - `long`: a move of up to long.max m glides, at up to long.speed m/s, started gently (accel, and `hurry` when it is
//     late: at most 8 m/s^2, it was 16-20), there long.settle s before the ball (the Beginner's slower balls: settleSlow, when
//     that is possible, as you get ready early for them); the vignette grows with the distance (long.vignette). It
//     may stop up to long.short m short of the spot (Easy's zone reaches that; half of it on Assisted, whose
//     zone is smaller);
//   - `lean`: against Club and up it starts as the opponent swings, once its shot is chosen (~0.25 s before
//     its contact: AIPlayer.shotAhead), toward the side the ball will go, as a player reads it: the time a
//     run needs, and the glide is under way when the ball is struck;
//   - a longer one blinks, never from the opponent's contact until `after` s after it (window: at the
//     latest), and only when the view is clear again `after` s before the bounce.
// (9 of 10 pass) At most one blink in a point of a match, at every level, and it carries you at most `blinkMax` m (it
// was up to 4 m and more, 0.75 to 1.3 times a point). After it the glide alone takes you, as far as it gets. A ball that
// would leave you more than `letGo` m to reach for is let go: a clean winner of the opponent's
// (diag 'automove.outOfReach'), not a chase. The glides are slower (long.speed, was 3: against Club and up;
// long.speedSlow against the Beginner, who has you set early) and start on smaller leans. (Second half of it: 2.2 m/s
// at 8 m/s^2, median 1.1-1.3; it sets off earlier, on a lean of 0.5 m. Against the Beginner
// 12 m/s^2, was 16: any gentler and a novice was not settled at his swing in 3-4 % of the first session.)
export const AUTO_MOVE_HYBRID = Object.freeze({
  glideMax: 1.2,
  speed: 2.0,
  accel: 5,
  jerk: 40,
  after: 0.15,
  window: 0.3,
  flight: 0.6,
  boost: 4,
  early: 0.25,
  minBlink: 0.8,
  backEasy: Object.freeze({ delay: 0.2, share: 0.5, max: 2, minDist: 4, speed: 2.0, accel: 5, jerk: 40, ownStep: 0.6 }), // (against the Beginner: slow balls, there early)
  back: Object.freeze({ delay: 0.2, share: 0.45, max: 1.2, minDist: 40, speed: 2.8, accel: 8, jerk: 60, ownStep: 0.6 }),
  long: Object.freeze({ max: 2.5, speed: 2.2, speedSlow: 3.0, accel: 8, accelSlow: 12, jerk: 120, jerkSlow: 200, settle: 0.25, settleSpent: 0.15, settleSlow: 1.5, short: 0.5, vignette: 0.45, hurry: Object.freeze([8, 200]) }),
  skip: 0.6,
  letGo: 1.05,
  blinkMax: 3.6,
  lean: Object.freeze({ min: 0.5, max: 2.0, side: 0.55, back: 0.6 }),
});

// The vignette's ceiling on any of those glides while it goes faster than `over` m/s (VIGNETTE_HOLD.cap is not drawn:
// comfort.js VIGNETTE.minDraw; 0.35 shades the view from 55 deg out); near the ball and in your swing it stays held (vignetteCap).
export const GLIDE_VIGNETTE = Object.freeze({ over: 1.5, light: 0.35 });

// (closing pass, docs/dev/reports/playability.md "Closing pass: the ladder")
// Auto-move's blink against Club and up: it moves you at most `extra` m plus
// `speed` m/s x the time the ball leaves (less `lead` s), measured from the
// ready position you would have recovered to after your shot: a quick player's run, not a teleport across the
// court (it carried a novice 3.7 m in 0.84 s at the median against the
// Legend, up to 11.6 m). A ball wide and fast enough is out of its reach, as
// it is of the glide's. Against the Beginner: anywhere, as before.
export const BLINK_REACH = Object.freeze({ speed: 5, extra: 0.5, lead: 0.05 });
// (the contest pass, docs/dev/STATUS.md "The contest on Easy") That reach was no limit in a rally:
// 5 m/s from the middle, wherever you really stood, met every ball, and on Easy every ball met lands
// in: Club could only wait to miss (a skilled player won 97 % of the points). In a match on Easy
// against Club and up the reach of a rally ball is a person's run instead:
//   - from where you would have got back to by now: from your last contact toward the ready position
//     at `recover` m/s (0.3 s after your shot), not from the middle for nothing: pulled wide twice in
//     a row you may be beaten;
//   - `speed` m/s x the time the ball leaves (less `lead` s) + `extra` m;
//   - less what your own legs do: a player who runs with the stick as the ball comes covers that part
//     himself (his usual top speed x OWN_LEGS.k, at most `own` m/s), so both have about the same reach;
//   - for a glide as for a blink (a shortened move that glided went all the way before).
// A serve keeps BLINK_REACH (always yours to return), as do Assisted, practice and the Beginner.
export const EASY_REACH = Object.freeze({
  club: Object.freeze({ speed: 2.42, extra: 0.8, lead: 0.2, recover: 3, own: 2.15 }),
  pro: Object.freeze({ speed: 3.8, extra: 0.9, lead: 0.2, recover: 2.6, own: 2.9 }),
  legend: Object.freeze({ speed: 4.5, extra: 0.95, lead: 0.2, recover: 2.6, own: 4.5 }),
});
// A blink on nearly every ball breaks the ball's tracking, so none is spent on a ball you are beaten by: one
// more than EASY_LOST m out of that reach (your own legs counted) moves you not at all.
export const EASY_LOST = 1.2;
export const OWN_LEGS = Object.freeze({ k: 1.65, minMove: 0.3, share: 0.3, settle: 0.3 });

// The opponent as it plays now (game.js playLevel: a Beginner that has stepped up half way to Club is one).
const levelOf = (game) => game.playLevel || game.difficulty;

// The ball machine's Approach + volley (round 7): the next ball is the one to
// volley / the ball in play is it (src/game/drill.js).
const volleyNext = (game) => game.mode === 'drill' && !!game.drill && game.drill.pattern === 'volley' && game.drill.volleyNext;
const volleyBall = (game) => game.mode === 'drill' && !!game.drill && game.drill.pattern === 'volley' && !!game.drill._feed && game.drill._feed.kind === 'volley';

// The turn is ignored (see the header): the racket head faster than `swing`
// m/s relative to your body, or the ball within `ball` s of you.
export const TURN_HOLD = Object.freeze({ swing: 3, knock: 6, ball: 0.4 }); // (knock: a racket only carried about is no swing)
// A standing player's eye height that cannot be right (see the header).
// Round 8: with a measured eye height, a standing eye height `measured` m off
// it on `spawns` spawns running (the same way) is flagged (`floorOff`).
export const FLOOR_CHECK = Object.freeze({ min: 1.15, max: 2.25, measured: 0.08, spawns: 2 });
// The room check at a spawn (round 8, see the header): the head this far (m)
// from the middle of your space shows the marker; within `near` it goes and
// the point starts; the point waits at most `hold` s.
export const ROOM = Object.freeze({ far: 0.5, near: 0.3, hold: 3 });

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _h = new THREE.Vector3();
const _h2 = new THREE.Vector3();
const _h3 = new THREE.Vector3();
const _bv = new THREE.Vector3();
export const TWO_HAND_OFFER = Object.freeze({ hold: 0.25, rallies: 2 }); // (_twoHandWatch)
const TWO_HAND_BACK = 0.03; // m to the racket hand's side of your head: nearer (or past it) is the backhand side
const HELP_ACCEL = 14; // m/s^2: your stick on top of a carry (_stickHelp)
const NO_STICK = Object.freeze({ x: 0, y: 0 });

// Plan a move of d m into P (see sCurve) with the limits (speed, accel,
// jerk): ending `avail` s from now when they leave time (up to
// AUTO_MOVE.stretch x the shortest time: round 8, a slower cruise with the
// same short ramps, cruiseFor), else as soon as they allow; only when that
// would be after avail + early - 0.05 (the ball) do the urgent limits
// (urgent: [speed, accel, jerk]) come in, ending just then.
// Returns the plan's time.
function planMove(P, d, avail, speed, accel, jerk, urgent = null, early = 0) {
  const t = sCurve(P, d, speed, accel, jerk, 1);
  const deadline = avail + early - 0.05;
  if (t <= Math.max(avail, AUTO_MOVE.minT) || !urgent || t <= deadline) {
    const T = Math.min(AUTO_MOVE.stretch * t, Math.max(avail, AUTO_MOVE.minT));
    return T > t * 1.001 ? cruiseFor(P, d, T, speed, accel, jerk) : t;
  }
  const tu = sCurve(P, d, urgent[0], urgent[1], urgent[2], 1);
  if (tu < deadline) return cruiseFor(P, d, deadline, urgent[0], urgent[1], urgent[2]);
  return tu;
}

// The S-curve over d m that takes T s with these ramps (accel, jerk) and the
// highest cruise speed <= speed that does (bisection: the time falls as the
// cruise speed rises). Fills P, returns its time. No allocation.
export function cruiseFor(P, d, T, speed, accel, jerk) {
  let lo = 0.02;
  let hi = speed;
  if (sCurve(P, d, lo, accel, jerk, 1) <= T) return sCurve(P, d, lo, accel, jerk, 1);
  for (let i = 0; i < 28; i++) {
    const m = 0.5 * (lo + hi);
    if (sCurve(P, d, m, accel, jerk, 1) > T) lo = m;
    else hi = m;
  }
  return sCurve(P, d, hi, accel, jerk, 1);
}

const makePose = () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() });
// The moveDir setting (round 8: 'court' is the default; an unknown value is it too)
const moveDirOf = (v) => (v === 'head' || v === 'hand' ? v : 'court');

export class HumanShell {
  // rig: the THREE.Group that parents the camera. opts: {settings, fade}
  constructor(rig, { settings = {}, fade = null } = {}) {
    this.rig = rig;
    this.loco = new Locomotion(rig, {
      moveSpeed: settings.moveSpeed ?? 1,
      turnMode: settings.turnMode ?? 'smooth',
      snapDeg: settings.snapDeg ?? 45,
    });
    this.fade = fade;
    this.hand = settings.hand === 'left' ? 'left' : 'right';
    this.moveDir = moveDirOf(settings.moveDir);
    this._courtYaw = NaN; // the court's forward for the stick (courtYaw's hysteresis)
    // (round 8 integration) the rig's yaw less the court yaw the last spawn faced you to (its target:
    // toward the net), so the court axis is the court's whatever way you stand in your room; only
    // turns since (snaps, smooth turns) move it
    this._courtRef = 0;
    this._ran = false; // the move stick was tilted last frame
    this._courtSt = new Float64Array([0, NaN, 0]);
    this.setupKnown = true; // main.js: false while the ready step asks for the hand and the stance (no room check)
    this.recover = settings.recover === true;
    this.seated = settings.stance === 'seated';
    this.eyeHeight = settings.eyeHeight > 0 ? settings.eyeHeight : 0; // measured standing eye height (0: SEATED_EYE)
    this.sidestep = settings.sidestep === true;
    this.autoMoveStyle = 'glide';
    // your own legs (OWN_LEGS): the usual top speed of your own steps to the opponent's ball (v), this ball's
    // metres and top speed so far, when you last hit
    this._legsOwn = { v: 0, m: 0, top: 0, back: 0, hitAt: -9.5, shots: -1, seen: false };
    this._ownPart = 0; // m of the last _overReach left to your own legs
    this.blinkGlide = AUTO_MOVE_HYBRID.glideMax; // (closing pass) the blink style glides moves up to this (m); 0: always a blink
    this.blinkOnly = false; // every move a blink, or none (settings autoMove 'blinkOnly')
    this._setAutoMove(settings.autoMove, settings.autoMoveStyle);
    this.autoSide = 1; // Auto-move puts the ball to your forehand (+1) or backhand (-1: the warm-up's backhand step)
    this.backhand = settings.backhand === 'two' || settings.backhand === 'one' ? settings.backhand : 'auto';
    this.twoHand = new TwoHandGrip();
    this.twoHand.auto = this.backhand === 'auto';
    this._fusedW = makePose();
    this.recovering = false; // the recovery drift is on this frame
    this.sidestepping = false; // the side-step drift is on this frame
    this.autoMoving = false; // Auto-move carried you this frame
    this._autoArrivedN = 0; // carries that arrived before the ball / late (the coach reads them: inp.autoArrived)
    this._autoLateN = 0;
    this.sprintLegs = false; // the robot's legs (setSprintLegs)
    this.blinked = false; // a blink moved you this frame
    this.floorAdjusted = 0; // m the last spawn lifted a standing player whose floor looked wrong (0: none)
    this.floorOff = 0; // (round 8) m your standing eye height has been off the measured one (0: not flagged)
    this._floorOffN = 0;
    this._floorOffSign = 0;
    // the room (round 8, ROOM): the middle of your play space (rig space; main.js sets it from the guardian's bounds) ...
    this.roomCentre = { x: 0, z: 0, bounded: false };
    // ... and this spawn's check: on (the marker), s since, the head's distance from the middle now, where the head is
    this.room = { active: false, t: 0, dist: 0, x: 0, z: 0, shown: 0 };
    this._drift = { x: 0, z: 0 };
    // Auto-move (see the header). mode: 'none' | 'carry' | 'recover' | 'brake' |
    // 'blink' (waiting for the fade); the plan: from where the rig had your
    // head (cx, cz: the rig's own displacement of your head since then),
    // along (ux, uz) for d m over T s from t0, for the ball due at `at`
    this._auto = { version: -1, cancelled: -1, on: false, mode: 'none', t0: 0, T: 0, d: 0, ux: 0, uz: 0, cx: 0, cz: 0, at: 0, sx: 0, sz: 0, metres: 0, vx: 0, vz: 0, ax: 0, az: 0, bt0: 0, bT: 0, bvx: 0, bvz: 0, bax: 0, baz: 0, then: 'none', recovered: -1, recoverAt: -1, blinks: 0, blinkX: 0, blinkZ: 0, kind: 'carry', started: false, wx: 0, wz: 0, wax: 0, waz: 0, own: 0, light: false, vmax: AUTO_MOVE.speedMax, blinkVer: -1, waitAt: -1, vig: 0, blinkPt: -1, leanShot: -1 };
    this._ahead = { x: 0, z: 0, tx: 0, tz: 0, t: 0, speed: 0 }; // the opponent's chosen shot (AIPlayer.shotAhead)
    this._thProbe = { grip: new TwoHandGrip(), t: 0, counted: false, rallies: 0 }; // (_twoHandWatch)
    this.twoHandDue = false;
    this._help = 0; // m/s: your stick going the carry's way (_stickHelp)
    this._dt = 0;
    this._stickT = 0; // s the move stick has been tilted (any amount)
    this._plan = new Float64Array(16); // the glide's S-curve (sCurve)
    this._planChk = new Float64Array(16); // (closing fixes) the hybrid's slow glide, timed before it is chosen
    this._urgent = new Float64Array(3); // its urgent limits this time
    this._lastHead = new THREE.Vector3(); // the head (world) at the end of the last update
    this._headOk = false;
    this.rigMotion = { vx: 0, vz: 0, w: 0, ox: 0, oz: 0 }; // this frame's (inp.rigMotion)
    this.menuOpen = false;
    this.spawnPhase = 'idle'; // 'idle' | 'out' | 'in'
    this.clearFor = SERVE_GATE.fadeClear; // (closing fixes) s the view has been clear since the last spawn's fade (the serve gate)
    this.spawns = 0;
    this.lastSpawnTurn = 0; // radians the last spawn turned the rig (0 = kept your facing)
    this.input = {
      head: makePose(),
      racketGrip: null,
      offGrip: null,
      off: { trigger: 0, squeeze: 0, thumb: false },
      racketButtons: { trigger: 0, squeeze: 0 }, // for the hands only (the racket never needs a button)
      canAct: true,
      twoHand: 0, // 0..1: the off hand is on the handle (Two-handed backhand)
      rigMotion: null, // the rig's motion this frame (RacketRig: the racket relative to your body)
      carried: false, // Auto-move moved you this frame
      frameDt: 0, // (round 8) s between this frame and the last, as the headset timed them (RacketRig: the hand's real motion)
      blinking: false, // (round 8) an Auto-move blink is on its way (the "swing now" cue waits for it: presenter.js)
      racketEmulated: false, // (set in update(); here so the object keeps one shape)
      autoArrived: undefined,
      autoLate: undefined,
    };
    this._racketW = makePose();
    this._offW = makePose();
    // Locomotion's per-frame arguments, reused (an object literal per frame
    // is garbage the Quest's GC has to collect mid-rally)
    this._locoIn = { move: null, turn: null, headYaw: 0, headLocal: null, moveYaw: NaN, drift: null, driftWorld: false };
    this._locoOpts = { locked: false, bounds: null, noTurn: false };
    this.turnStick = this.turnStick || 'right';
    this._rkStick = false; // the racket hand's stick was tilted before the swing (_knocked)
  }

  get offHand() {
    return this.hand === 'right' ? 'left' : 'right';
  }

  // The hands whose sticks turn and move you.
  get turnHand() {
    return this.turnStick === 'left' ? 'left' : 'right';
  }
  get moveHand() {
    return this.turnStick === 'left' ? 'right' : 'left';
  }

  applySettings(s) {
    if (s.hand !== undefined) this.hand = s.hand === 'left' ? 'left' : 'right';
    const L = this.loco.settings;
    if (s.moveSpeed !== undefined && !this.sprintLegs) L.moveSpeed = s.moveSpeed;
    if (s.turnStick !== undefined) this.turnStick = s.turnStick === 'left' ? 'left' : 'right';
    if (s.turnMode !== undefined) L.turnMode = s.turnMode;
    if (s.snapDeg !== undefined) L.snapDeg = s.snapDeg;
    if (s.moveDir !== undefined && !this.sprintLegs) this.moveDir = moveDirOf(s.moveDir); // (the robot's legs stay its own)
    if (s.recover !== undefined) this.recover = s.recover === true;
    if (s.stance !== undefined) {
      this.seated = s.stance === 'seated';
      if (!this.seated) this.rig.position.y = 0;
    }
    if (s.eyeHeight !== undefined) this.eyeHeight = s.eyeHeight > 0 ? s.eyeHeight : 0;
    if (s.sidestep !== undefined) this.sidestep = s.sidestep === true;
    if (s.autoMove !== undefined || s.autoMoveStyle !== undefined) this._setAutoMove(s.autoMove, s.autoMoveStyle);
    if (s.backhand !== undefined) {
      this.backhand = s.backhand === 'two' || s.backhand === 'one' ? s.backhand : 'auto';
      this.twoHand.auto = this.backhand === 'auto';
      if (this.backhand === 'one') this.twoHand.reset();
    }
  }

  // The eye height a seated player is lifted to.
  get seatedEye() {
    return this.eyeHeight > 0 ? this.eyeHeight : SEATED_EYE;
  }

  // Forget any spawn in progress and stop moving (XR session start / end: a
  // session that ended half-way through a fade must not leave the next one
  // waiting for a fade that will never come).
  reset() {
    this.spawnPhase = 'idle';
    this.menuOpen = false;
    this.loco.velocity.set(0, 0, 0);
    this.loco.speed = 0;
    this.loco.turnRate = 0;
    this.twoHand.reset();
    this._auto.mode = 'none';
    this._auto.on = false;
    this._headOk = false;
    this.room.active = false;
    this.room.shown = 0;
  }

  // RobotHuman's legs (round 8): the stick as it was before round 8 (6.5 m/s,
  // 0.3 s ramps, toward where the head looks). Its runs are planned for them.
  useSprintLegs() {
    Object.assign(this.loco.settings, SPRINT_LOCOMOTION);
    this.moveDir = 'head';
    this.sprintLegs = true; // (round 8 integration: kept whatever the settings say later: applySettings)
  }

  // (audit pass) Backhand on One-handed, the off hand on the handle all the same: TWO_HAND_OFFER.hold s of it in
  // TWO_HAND_OFFER.rallies rallies, and main.js offers Two-handed (twoHandDue), once. Changes nothing itself.
  _twoHandWatch(dt, game, rk) {
    const P = this._thProbe;
    const live = game.state === 'live' && !this.menuOpen && !!rk && !!rk.mountQuaternion;
    P.grip.update(dt, this.input.racketGrip, this.input.offGrip, live ? rk.mountQuaternion : null, live);
    if (!live) {
      P.t = 0;
      P.counted = false;
    } else if (P.grip.engaged && !P.counted && (P.t += dt) >= TWO_HAND_OFFER.hold) {
      P.counted = true;
      if (++P.rallies >= TWO_HAND_OFFER.rallies) this.twoHandDue = true;
    }
  }

  // Is the point waiting for you to step back to the middle of your space (ROOM)?
  get roomHolding() {
    return this.room.active;
  }

  // xr: {head:{position, quaternion, yaw, tracked}, hands:{left, right}} in
  // rig space (XRInput's shape). Returns the game's humanInput (reused).
  update(dt, xr, game) {
    // (round 8) the real time since the last frame, before the clamp: the headset's own when it says (XRInput)
    const frameDt = xr.frameDt > 0 ? xr.frameDt : dt;
    if (dt > GAME.maxDt) dt = GAME.maxDt; // the game's own step on a long frame (see the header)
    const racket = xr.hands[this.hand];
    const off = xr.hands[this.offHand];
    const mover = xr.hands[this.moveHand];
    const turner = xr.hands[this.turnHand];
    const knocked = this._knocked(game, racket); // (the racket hand's thumb, mid-swing)
    // keep Locomotion's head current before a spawn uses it
    this.loco.headLocal.copy(xr.head.position);
    if (Number.isFinite(xr.head.yaw)) this.loco.headYaw = xr.head.yaw;
    const spawns = this.spawns;
    this._spawn(game);
    if (this.spawns !== spawns) this._headOk = false;

    const moving = this.spawnPhase === 'idle';
    const locked = this.menuOpen || !moving;
    const li = this._locoIn;
    // the move stick: tilted on purpose, or a small tilt (a drifting stick, a resting thumb)
    const stick = !locked && mover && !(knocked && mover === racket) ? mover.stick : null;
    const sm = stick ? Math.sqrt(stick.x * stick.x + stick.y * stick.y) : 0;
    this._stickT = sm > AUTO_MOVE.stickMin ? this._stickT + dt : 0;
    const deliberate = sm > AUTO_MOVE.deliberate || this._stickT >= AUTO_MOVE.stickHold;
    li.move = stick;
    li.turn = this.menuOpen || !moving || !turner || (knocked && turner === racket && this.loco.settings.turnMode === 'smooth') ? null : turner.stick;
    // mid-swing, or the ball about to arrive: a snap is ignored (Locomotion: none the moment it ends either)
    const noTurn = !!li.turn && this.loco.settings.turnMode !== 'smooth' && this._turnHeld(game);
    li.headYaw = xr.head.yaw;
    li.headLocal = xr.head.position;
    // the stick's forward: the head's look, or the move stick's controller's point
    if (this.moveDir === 'court') {
      const cy = this._courtSt; // [rig yaw, the court yaw (kept), the spawn's reference] (courtYawInto: nothing boxed)
      cy[0] = this.rig.rotation.y;
      cy[2] = this._courtRef;
      // a smooth turn while you run: the way the stick runs you stays as it was when you tilted it (it changed by
      // 90 degrees under a held stick, half-way through the turn); let go, and it is the axis you face now
      if (!(this.loco.settings.turnMode === 'smooth' && sm > 0 && this._ran && cy[1] === cy[1])) courtYawInto(cy);
      this._ran = sm > 0;
      this._courtYaw = cy[1];
      li.moveYaw = cy[1];
    } else li.moveYaw = this.moveDir === 'hand' && mover && mover.aim && mover.aim.valid ? wrapAngle(this.rig.rotation.y + yawFromQuaternion(mover.aim.quaternion)) : NaN;
    // a glide while the stick is idle: Auto-move (Easy), or on Assisted the
    // recovery after your shot or the side-step toward the opponent's ball
    // (never both: one is your ball, the other theirs)
    const auto = this._autoMoveOn(game);
    if (game.wantComfort) game.wantComfort(auto, this.autoSide);
    let drift = false;
    let side = false;
    this.blinked = false;
    // the head with the rig where it was: what the rig does from here is the rig's
    const ha = this.loco.headWorld(_h2);
    const hax = ha.x;
    const haz = ha.z;
    // (round 8) your own steps along a carry in progress (see the header)
    const A0 = this._auto;
    if (this._headOk && A0.mode === 'carry' && A0.kind === 'carry') A0.own += (hax - this._lastHead.x) * A0.ux + (haz - this._lastHead.z) * A0.uz;
    this._roomStep(dt, game);
    if (!locked) {
      if (auto && (game.paused || this.menuOpen)) {
        // (round 8 integration) the game held (the menu, a card, a room check): its clock stands still, so
        // a glide planned on it must not go on carrying you (it ran on at its planned speed)
        drift = false;
      } else if (auto) {
        drift = this._autoMove(game, dt, deliberate);
        // while it carries you, a small tilt is not you taking over
        if (drift && (!deliberate || this._help > 0)) li.move = NO_STICK;
      } else {
        this._autoStop();
        drift = this._recoverDrift(game, false);
        if (!drift) drift = side = this._sidestepDrift(game);
      }
    } else if (this._auto.mode !== 'none') this._autoStop();
    li.drift = drift ? this._drift : null;
    li.driftWorld = auto; // (Auto-move's glide is planned in the world: a turn does not turn it)
    this.loco.settings.driftAccel = auto && drift ? AUTO_MOVE.track : side ? SIDESTEP.accel : RECOVER.accel;
    const lo = this._locoOpts;
    lo.locked = locked;
    lo.noTurn = noTurn;
    lo.bounds = game.playerBounds;
    const rx = this.rig.position.x;
    const rz = this.rig.position.z;
    const ryaw = this.rig.rotation.y;
    this.loco.update(dt, li, lo);
    const back = auto && this._auto.kind === 'recover'; // Auto-move's glide back after your shot
    this.recovering = this.loco.drifting && !side && (!auto || back);
    this.sidestepping = this.loco.drifting && side && !auto;
    this.autoMoving = (this.loco.drifting && auto && !back) || (this.blinked && !back);
    if (auto && (this.loco.drifting || this.blinked)) {
      // where the rig has carried your head (your own steps and turns taken out, see the header)
      const he = this.loco.headWorld(_h);
      this._auto.cx += he.x - hax;
      this._auto.cz += he.z - haz;
      const m = Math.sqrt((he.x - hax) * (he.x - hax) + (he.z - haz) * (he.z - haz));
      this._auto.metres += m;
      if (back) this._legsOwn.back += m;
    }
    if (this.loco.jumped) game.rigJumped();
    // the rig's own motion this frame (RacketRig's body-relative velocity), none across a jump
    const rm = this.rigMotion;
    if (this.loco.jumped || this.blinked || !(dt > 0)) rm.vx = rm.vz = rm.w = 0;
    else {
      rm.vx = (this.rig.position.x - rx) / dt;
      rm.vz = (this.rig.position.z - rz) / dt;
      let dy = this.rig.rotation.y - ryaw; // (inline: a call returning a double boxes it)
      if (dy > Math.PI) dy -= 2 * Math.PI;
      else if (dy < -Math.PI) dy += 2 * Math.PI;
      rm.w = dy / dt;
    }
    rm.ox = this.rig.position.x;
    rm.oz = this.rig.position.z;
    this._lastHead.copy(this.loco.headWorld(_h));
    this._headOk = true;

    const inp = this.input;
    this.loco.headWorld(inp.head.position);
    _q.setFromAxisAngle(UP, this.rig.rotation.y);
    inp.head.quaternion.multiplyQuaternions(_q, xr.head.quaternion);
    inp.racketGrip = racket && racket.tracked ? this.loco.poseToWorld(racket.grip, this._racketW) : null;
    inp.racketEmulated = !!(racket && racket.tracked && racket.grip && racket.grip.emulated); // dead-reckoned (RacketRig)
    inp.offGrip = off && off.tracked ? this.loco.poseToWorld(off.grip, this._offW) : null;
    // Two-handed backhand: the off hand on the handle guides the racket too
    const th = this.twoHand;
    const rk = game.racket;
    const allowed = this.backhand !== 'one' && !this.menuOpen && this.spawnPhase === 'idle' && !!rk && !!rk.mountQuaternion && !(game.ballHeld === NEAR && game.toss && game.toss.holding);
    if (inp.racketGrip) {
      // (the racket hand past the middle of the body, to the off hand's side: a backhand's)
      const hy = this.rig.rotation.y + this.loco.headYaw;
      const hx = (inp.racketGrip.position.x - inp.head.position.x) * Math.cos(hy) - (inp.racketGrip.position.z - inp.head.position.z) * Math.sin(hy);
      th.backSide = (this.hand === 'left' ? -hx : hx) < TWO_HAND_BACK;
    }
    th.update(dt, inp.racketGrip, inp.offGrip, rk ? rk.mountQuaternion : null, allowed);
    if (th.w > 0 && inp.racketGrip) inp.racketGrip = th.fuse(inp.racketGrip, inp.offGrip, this._fusedW);
    inp.twoHand = inp.racketGrip ? th.w : 0;
    if (this.backhand === 'one' && !this.twoHandDue) this._twoHandWatch(dt, game, rk);
    inp.off.trigger = off ? off.trigger : 0;
    inp.off.squeeze = off ? off.squeeze : 0;
    inp.off.thumb = !!(off && off.thumb);
    inp.racketButtons.trigger = racket ? racket.trigger || 0 : 0;
    inp.racketButtons.squeeze = racket ? racket.squeeze || 0 : 0;
    inp.canAct = !this.menuOpen && this.spawnPhase === 'idle';
    inp.rigMotion = this.rigMotion;
    inp.carried = this.autoMoving;
    inp.frameDt = frameDt;
    inp.blinking = this._auto.mode === 'blink';
    // Auto-move's running totals for the coach (src/game/coach.js: a pace from how often it gets you there)
    inp.autoArrived = this._autoArrivedN;
    inp.autoLate = this._autoLateN;
    // (closing fixes) the serve gate (game.js SERVE_GATE): the spawn's fade (a re-centre's included) clear
    // for less than fadeClear s, or Auto-move still placing you (a carry, a blink, a stop, a drift)
    if (this.spawnPhase !== 'idle') this.clearFor = 0;
    else if (!this.menuOpen && this.clearFor < SERVE_GATE.fadeClear) this.clearFor += dt;
    if (game.holdServe) {
      const placing = this._auto.mode !== 'none' || this.loco.drifting;
      game.holdServe('shell', (this.clearFor < SERVE_GATE.fadeClear ? SERVE_HOLD.fade : 0) | (placing ? SERVE_HOLD.move : 0));
    }
    return inp;
  }

  // The autoMove setting: where ('auto' Easy, 'on' Easy and Assisted, 'off')
  // and how ('...Blink': the blink, else the glide); style: 'glide' |
  // 'blink' on its own (tests, tools).
  _setAutoMove(v, style) {
    if (v !== undefined) {
      this.autoMove = v === 'on' || v === 'onBlink' ? 'on' : v === 'off' ? 'off' : 'auto';
      this.autoMoveStyle = v === 'autoBlink' || v === 'onBlink' || v === 'blinkOnly' ? 'blink' : 'glide';
      // 'blinkOnly' (comfort): never a glide, neither a short one nor a late one
      if (this.blinkOnly !== (v === 'blinkOnly')) {
        this.blinkOnly = v === 'blinkOnly';
        this.blinkGlide = this.blinkOnly ? 0 : AUTO_MOVE_HYBRID.glideMax;
      }
    }
    if (style !== undefined) this.autoMoveStyle = style === 'blink' ? 'blink' : 'glide';
  }

  // Auto-move applies (see the header): 'auto' on Easy, 'on' on Easy and Assisted.
  _autoMoveOn(game) {
    if (!game.nearIsHuman || this.autoMove === 'off') return false;
    // (closing pass) Assisted keeps Auto-move at your setting, as Easy (the middle step: without
    // it a novice who had learned Easy reached half the balls there); 'auto' and 'on' are the same since
    return game.assist === 'easy' || game.assist === 'full';
  }

  // Is the racket swinging (relative to your body: being carried is not a
  // swing)? forward: only toward the net (a take-back never counts).
  _swinging(game, forward, speed = AUTO_MOVE.holdSwing) {
    const rk = game.racket;
    if (!rk || !rk.valid) return false;
    if (!rk.bodyHeadVelocity) return rk.headSpeed > speed; // (a stand-in racket without it)
    rk.bodyHeadVelocity(_bv);
    return forward ? -_bv.z >= speed : _bv.x * _bv.x + _bv.y * _bv.y + _bv.z * _bv.z >= speed * speed;
  }

  // The racket hand's stick was first tilted in the middle of this swing: a knock (see the header).
  _knocked(game, racket) {
    const s = racket ? racket.stick : null;
    const tilted = !!s && s.x * s.x + s.y * s.y > 0.0025;
    if (!tilted || !this._swinging(game, false, TURN_HOLD.knock)) this._rkStick = tilted;
    return tilted && !this._rkStick;
  }

  // The snap turn is ignored now (see the header)?
  _turnHeld(game) {
    if (this._swinging(game, false, TURN_HOLD.swing)) return true;
    if (game.state !== 'live' || game.lastHitBy !== FAR) return false;
    const b = game.ball;
    if (!b || !b.active) return false;
    const v = b.state.velocity;
    if (!(v.z > 0.5)) return false;
    const t = (this.loco.headWorld(_h3).z - b.state.position.z) / v.z; // until it is level with you
    return t < TURN_HOLD.ball && t > -0.3;
  }

  // Your own running with the stick as the opponent's ball comes (OWN_LEGS), a ball at a time: at your contact the
  // ball's top speed goes into the average (0 when you hardly moved). No allocation.
  _noteLegs(game, live, deliberate, dt) {
    const L = this._legsOwn;
    const shots = game.stats ? game.stats.humanHits : 0;
    if (shots !== L.shots) {
      if (L.seen) L.v += OWN_LEGS.share * ((L.m > OWN_LEGS.minMove ? L.top : 0) - L.v);
      L.shots = shots;
      L.hitAt = game.time;
      L.back = 0; // (audit pass) m glided back to the middle since
      L.seen = false;
    }
    if (!live || game.lastHitBy !== FAR) return;
    if (!L.seen) {
      L.seen = true;
      L.m = 0;
      L.top = 0;
    }
    if (!deliberate) return;
    const v = this.loco.velocity;
    const s = Math.sqrt(v.x * v.x + v.z * v.z);
    L.m += s * dt;
    if (s > L.top) L.top = s;
  }

  // The speed (m/s) of your own stick when it points the way the carry goes (within ~70 degrees), else 0.
  _stickHelp(game, live) {
    if (this.autoMoveStyle !== 'blink' || !(this.blinkGlide > 0)) return 0; // (the hybrid only: the glide style's stick ends the carry, as before)
    const A = this._auto;
    const c = game.comfort;
    let ux = A.ux;
    let uz = A.uz;
    if (live && game.lastHitBy === FAR && c && c.ready && c.version !== A.version) {
      // (the carry about to start)
      const h = this.loco.headWorld(_h3);
      ux = c.x - h.x;
      uz = c.z - h.z;
    } else if (!(A.waitAt >= 0 || A.mode === 'blink' || (A.mode === 'carry' && A.kind === 'carry') || (A.mode === 'recover' && A.kind === 'lean'))) return 0;
    const l = Math.sqrt(ux * ux + uz * uz);
    const m = this._locoIn.move;
    if (!m || !(l > 1e-6)) return 0;
    const L = this.loco.settings;
    const yaw = Number.isFinite(this._locoIn.moveYaw) ? this._locoIn.moveYaw : this.loco.headYawWorld();
    const sn = Math.sin(yaw);
    const cs = Math.cos(yaw);
    // forward (-sin, -cos), right (cos, -sin), as Locomotion
    const wx = cs * m.x + sn * m.y;
    const wz = -sn * m.x + cs * m.y;
    const mag = Math.sqrt(wx * wx + wz * wz);
    if (!(mag > 1e-4) || wx * ux + wz * uz < 0.35 * mag * l) return 0;
    return L.maxSpeed * L.moveSpeed * Math.pow(mag < 1 ? mag : 1, L.stickCurve);
  }

  // EASY_REACH's row for this ball: a rally ball in a match on Easy against Club and up, else null.
  _easyReach(game) {
    if (game.assist !== 'easy' || game.mode !== 'match' || (game.referee && game.referee.phase === 'serveFlight')) return null;
    return EASY_REACH[levelOf(game)] || null;
  }

  // How far (m) over your reach a carry from h to the spot (A.sx, A.sz) is, <= 0: within it
  // (against Club and up only: BLINK_REACH, EASY_REACH).
  _overReach(game, h) {
    const A = this._auto;
    const atNet = h.z < RECOVER.netZ;
    let bx = atNet ? h.x : 0;
    let bz = atNet ? h.z : COURT.halfLength + RECOVER.depth;
    const E = this._easyReach(game);
    const R = E || BLINK_REACH;
    let speed = R.speed;
    const T = Math.max(0, A.at - game.time - R.lead);
    this._ownPart = 0;
    this._ownCut = 0;
    if (E) {
      const own = Math.min(E.own, OWN_LEGS.k * this._legsOwn.v);
      speed -= own;
      this._ownCut = own * T;
      this._ownPart = Math.max(own, this._legsOwn.v) * T; // (a fast runner's real speed: his ball is not beaten yet)
      if (!atNet) {
        // where you would have got back to by now
        const dx = bx - h.x;
        const dz = bz - h.z;
        const q = Math.sqrt(dx * dx + dz * dz);
        const back = Math.max(0, E.recover * Math.max(0, game.time - this._legsOwn.hitAt - OWN_LEGS.settle) - this._legsOwn.back); // (less what the glide back has really done)
        const f = q > back ? back / q : 1;
        bx = h.x + dx * f;
        bz = h.z + dz * f;
      }
    }
    const can = R.extra + speed * T;
    const ex = A.sx - bx;
    const ez = A.sz - bz;
    return Math.sqrt(ex * ex + ez * ez) - AUTO_MOVE.slack - can;
  }

  // Auto-move (see the header): plans and runs the carry to the opponent's
  // ball, the recovery after your shot, their smooth stops and the blinks.
  // Sets this._drift and returns true while it glides you.
  _autoMove(game, dt, deliberate) {
    const A = this._auto;
    const now = game.time;
    const live = game.state === 'live';
    this._noteLegs(game, live, deliberate, dt);
    // (audit pass) the stick on purpose, the way the carry goes (or would go): you run with it, at the
    // faster of the two; it no longer ends the carry (a glide takes longer than the blink it replaces)
    this._help = deliberate ? this._stickHelp(game, live) : 0;
    // the stick on purpose, any other way: the ball is yours (any carry or recovery ends at once)
    if (deliberate && !(this._help > 0)) {
      if (A.mode !== 'none') {
        if (A.mode === 'carry' || A.mode === 'blink' || A.then === 'carry') {
          A.cancelled = A.version;
          diag.count('automove.stickCancel');
        }
        this._autoStop();
      }
      const c = game.comfort;
      if (live && game.lastHitBy === FAR && c && c.ready && c.version !== A.version) {
        A.version = A.cancelled = c.version; // (this ball is yours)
        diag.count('automove.stickCancel');
      }
      return false;
    }
    // the opponent's ball: a new comfortable spot
    const c = game.comfort;
    // (closing pass) the hybrid's blink starts within AUTO_MOVE_HYBRID.window s of the opponent's contact,
    // and the game's flight prediction (LANDING_BUDGET intervals a frame) gives `comfort` only ~100 ms
    // after it (72 Hz): for the first frames after the contact, `boost` more of its steps a frame
    // (~0.05 ms each on a desktop), so it is there in 1-2 frames
    if (live && game.lastHitBy === FAR && this.autoMoveStyle === 'blink' && this.blinkGlide > 0 && c && c.version === A.version && game.landing && game.landing.active && now - game.landing.hitAt < AUTO_MOVE_HYBRID.window && typeof game.advanceLanding === 'function') {
      for (let k = 0; k < AUTO_MOVE_HYBRID.boost && c.version === A.version; k++) game.advanceLanding();
    }
    if (live && game.lastHitBy === FAR && c && c.ready && c.version !== A.version) {
      A.version = c.version;
      if (volleyBall(game)) {
        // (round 7) the ball machine's ball to volley: you stay up at the net for it (its comfortable
        // spot is after the bounce, behind you); (round 8) the move up, if still going (its quicker
        // glide crosses DRILL.volleyFrom sooner), stops now, smoothly: still before the ball comes
        if (A.mode === 'carry' && A.kind === 'moveUp') this._brake(now, 'none', false, dt);
      } else {
        A.at = Number.isFinite(c.at) ? c.at : now + 1.5; // (when the ball gets there; unknown: soon)
        A.sx = c.x;
        A.sz = c.z;
        if (A.mode === 'carry') this._autoEnd(false); // (a carry for the last ball, still going)
        this._dt = dt;
        this._startCarry(game);
      }
    } else if (A.waitAt >= 0) {
      // (audit pass) a blink waiting for the opponent's contact to be over (AUTO_MOVE_HYBRID.after)
      if (!live || game.lastHitBy !== FAR) A.waitAt = -1;
      else if (now >= A.waitAt) {
        A.waitAt = -1;
        this._dt = dt;
        this._startCarry(game);
      }
    }
    // (audit pass) the opponent about to play: on the way already (AUTO_MOVE_HYBRID.lean)
    if (live && game.lastHitBy === NEAR && A.leanShot !== (game.stats ? game.stats.humanHits : 0) && (A.mode === 'none' || A.mode === 'recover')) this._lean(game, dt);
    // your shot: part of the way back, a moment later (planned once a shot)
    const shot = game.stats ? game.stats.humanHits : 0;
    if (live && game.lastHitBy === NEAR && A.mode === 'none' && A.recovered !== shot) {
      const b = game.ball;
      if (A.recoverAt < 0) A.recoverAt = now + this._backCfg(game).delay;
      else if (now >= A.recoverAt && b && b.active && b.state.velocity.z < 0 && !this._swinging(game, false)) {
        A.recovered = shot;
        A.recoverAt = -1;
        // (round 7) Approach + volley: after the approach ball, up to the net for the volley, not back
        if (volleyNext(game) && this.loco.headWorld(_h3).z > AUTO_MOVE.volleyUp.z + AUTO_MOVE.skip) this._startMoveUp(game);
        else this._startRecover(game);
      }
    } else if (game.lastHitBy !== NEAR) A.recoverAt = -1;
    // (the point over, or the ball played: a glide runs on to its end, already easing to a stop;
    // a long one stops, eased; nothing goes on into the next point; the move up to the net runs on)
    if ((A.mode === 'carry' || A.mode === 'recover') && A.kind !== 'moveUp' && game.state !== 'live' && (game.state !== 'pointOver' || A.t0 + A.T - now > AUTO_MOVE.runOn)) this._brake(now, 'none', false, dt);
    if (A.mode === 'recover') {
      // never against you: a swing, or your own steps, end it
      const own = this._headOk && dt > 0 ? Math.sqrt((this.loco.headWorld(_h3).x - this._lastHead.x) ** 2 + (_h3.z - this._lastHead.z) ** 2) / dt : 0;
      if (this._swinging(game, false) || own > this._backCfg(game).ownStep) this._brake(now, 'none', false, dt);
    } else if (A.mode === 'carry' && A.at - now < AUTO_MOVE.brakeLead && now - A.t0 < A.T - AUTO_MOVE.minBrake && this._swinging(game, true)) {
      // a real forward swing, the ball nearly here, the carry not about to end anyway: stop (smoothly)
      diag.count('automove.brakes');
      this._brake(now, 'none', true, dt);
    }
    if (A.mode === 'blink') return this._blinkStep(game);
    if (A.mode === 'brake') {
      const t = now - A.bt0;
      if (t >= A.bT) {
        this._drift.x = this._drift.z = 0;
        A.vx = A.vz = A.ax = A.az = 0;
        if (A.then === 'carry' && live && game.lastHitBy === FAR && A.cancelled !== A.version) {
          this._autoEnd(false); // (the glide before it, if it was a carry)
          this._startCarry(game);
        } else this._autoEnd(false);
        if (A.mode !== 'carry') return false;
      } else {
        // a cubic stop from the speed and acceleration it had: no step in acceleration, at most brake m/s^2
        const u = t / A.bT;
        const h00 = 2 * u * u * u - 3 * u * u + 1;
        const h10 = (u * u * u - 2 * u * u + u) * A.bT;
        let bx = A.bvx * h00 + A.bax * h10;
        let bz = A.bvz * h00 + A.baz * h10;
        const bs = Math.sqrt(bx * bx + bz * bz);
        if (bs > A.vmax) {
          bx *= A.vmax / bs;
          bz *= A.vmax / bs;
        }
        this._drift.x = bx;
        this._drift.z = bz;
        A.on = A.then === 'carry';
        return true;
      }
    }
    if (A.mode !== 'carry' && A.mode !== 'recover') return false;
    // the plan: the S-curve from 0 to d over T; where the rig has really carried you (cx, cz); a little feedback
    const t = now - A.t0;
    const u = t >= A.T ? 1 : t <= 0 ? 0 : t / A.T;
    // (where you should be now: the plan at the start of this frame's step, tp; its velocity over the step: at t)
    const tp = t - dt;
    // (round 8) your own steps along the carry: the plan shrinks to (d - own) / d of itself (never longer)
    const ks = A.kind === 'carry' && A.own > 0 && A.d > 1e-6 ? Math.max(0, 1 - A.own / A.d) : 1;
    const sRef = ks * sAt(this._plan, tp)[0];
    const S = sAt(this._plan, t);
    const vRef = ks * S[1];
    const aRef = ks * S[2];
    // the motion it started with, easing out over AUTO_MOVE.blend (h00; its distance H = u - u^3 + u^4 / 2)
    let ex = A.cx;
    let ez = A.cz;
    let bx = 0;
    let bz = 0;
    if (A.wx || A.wz || A.wax || A.waz) {
      const B = AUTO_MOVE.blend;
      const p = tp >= B ? 1 : tp <= 0 ? 0 : tp / B;
      const p2 = p * p;
      const p3 = p2 * p;
      const H0 = (p - p3 + 0.5 * p2 * p2) * B; // the integral of h00 ...
      const H1 = (0.25 * p2 * p2 - (2 / 3) * p3 + 0.5 * p2) * B * B; // ... and of B h10
      ex -= A.wx * H0 + A.wax * H1;
      ez -= A.wz * H0 + A.waz * H1;
      const w = t >= B ? 1 : t <= 0 ? 0 : t / B;
      const w2 = w * w;
      const w3 = w2 * w;
      const g0 = 2 * w3 - 3 * w2 + 1;
      const g1 = (w3 - 2 * w2 + w) * B;
      bx = A.wx * g0 + A.wax * g1;
      bz = A.wz * g0 + A.waz * g1;
    }
    const along = ex * A.ux + ez * A.uz;
    const across = -ex * A.uz + ez * A.ux;
    // (the feedback fades out over the last quarter: the plan ends at rest)
    const fw = u < 0.75 ? 1 : 4 * (1 - u);
    let ev = AUTO_MOVE.kp * (sRef - along);
    ev = (ev > 0.4 ? 0.4 : ev < -0.4 ? -0.4 : ev) * fw;
    let ep = -AUTO_MOVE.kp * across;
    ep = (ep > 0.3 ? 0.3 : ep < -0.3 ? -0.3 : ep) * fw;
    if (u >= 1) {
      this._autoEnd(now <= A.at - 0.05);
      return false;
    }
    let v = vRef + ev;
    let vmax = A.vmax;
    if (this._help > 0 && A.kind !== 'recover') {
      if (along >= A.d - 0.02) {
        this._autoEnd(now <= A.at - 0.05); // there: the stick is yours again
        return false;
      }
      const up = Math.sqrt(A.vx * A.vx + A.vz * A.vz) + HELP_ACCEL * dt;
      const vh = this._help < up ? this._help : up;
      if (vh > v) v = vh;
      if (vh > vmax) vmax = vh;
    }
    if (v > vmax) v = vmax; // (closing pass: the hybrid's short glide, AUTO_MOVE_HYBRID.speed)
    else if (v < 0) v = 0; // (round 8) never back against you
    let dx = A.ux * v - A.uz * ep + bx;
    let dz = A.uz * v + A.ux * ep + bz;
    const dv = Math.sqrt(dx * dx + dz * dz);
    if (dv > vmax) {
      // (the cap holds for the corrections and the easing-out motion too)
      dx *= vmax / dv;
      dz *= vmax / dv;
    }
    this._drift.x = dx;
    this._drift.z = dz;
    A.vx = this._drift.x;
    A.vz = this._drift.z;
    A.ax = A.ux * aRef;
    A.az = A.uz * aRef;
    A.on = A.mode === 'carry';
    return true;
  }

  // The carry to the comfortable spot (A.sx, A.sz) from where you are now:
  // the plan, or a blink, or nothing when the ball comes within your reach.
  _startCarry(game) {
    const A = this._auto;
    const now = game.time;
    const h = this.loco.headWorld(_h3);
    // still gliding (the recovery): that motion eases out over AUTO_MOVE.blend s
    // inside the new plan (it covers half its speed x blend on the way), no stop first
    const moving = A.mode === 'carry' || A.mode === 'recover' || A.mode === 'brake';
    // (with the acceleration it has: v = w h00 + B a h10, no step in acceleration)
    const B = AUTO_MOVE.blend;
    A.wx = moving ? this._drift.x : 0;
    A.wz = moving ? this._drift.z : 0;
    A.wax = moving ? A.ax : 0;
    A.waz = moving ? A.az : 0;
    const hb = 0.5 * B;
    const ha = B * B / 12; // its distance: w B / 2 + a B^2 / 12
    const dx = A.sx - h.x - A.wx * hb - A.wax * ha;
    const dz = A.sz - h.z - A.wz * hb - A.waz * ha;
    const d0 = Math.sqrt(dx * dx + dz * dz);
    const easyBlink = this.autoMoveStyle === 'blink' && this.blinkGlide > 0 && game.assist === 'easy' && !!game.difficulty && levelOf(game) !== 'rookie';
    if (A.mode === 'blink') this._clearBlink(); // (a new plan mid-blink: the view comes back first)
    A.mode = 'none';
    A.then = 'none';
    A.on = false;
    // it comes within your reach: stay (feel pass: on Easy against Club and up a little further off too, HY.skip)
    if (d0 < (easyBlink ? AUTO_MOVE_HYBRID.skip : AUTO_MOVE.skip) && !moving) return;
    let d = d0 > AUTO_MOVE.skip ? d0 - AUTO_MOVE.slack : 0;
    A.ux = d0 > 1e-6 ? dx / d0 : 1;
    A.uz = d0 > 1e-6 ? dz / d0 : 0;
    A.d = d;
    A.cx = A.cz = 0;
    A.own = 0;
    A.metres = 0;
    A.blinks = 0;
    A.kind = 'carry';
    A.started = d > 0;
    A.light = false;
    A.vmax = AUTO_MOVE.speedMax;
    // (closing pass) the blink style is a hybrid (AUTO_MOVE_HYBRID): a short move glides, slowly; a long
    // one blinks, once a ball, right after the opponent's contact, never in your swing; else it glides
    const hybrid = this.autoMoveStyle === 'blink' && this.blinkGlide > 0;
    const HY = AUTO_MOVE_HYBRID;
    // (closing fixes) the slow glide only when, at its own limits, it is there HY.early s before the
    // moment the carry plans to have you set (AUTO_MOVE.arriveEarly before the ball), and it is planned so
    const LG = HY.long;
    A.vig = 0;
    A.waitAt = -1;
    let over = 0;
    const dist0 = d;
    const strong = game.difficulty && levelOf(game) !== 'rookie';
    const easyR = (hybrid || this.blinkOnly) && strong ? this._easyReach(game) : null;
    if (easyR) {
      // (the contest pass) on Easy in a match a person's run from where you really are, however you are moved
      over = this._overReach(game, h);
      if (over - this._ownPart > EASY_LOST) {
        // beaten: the move would not bring the ball within your swing. No move for nothing
        diag.count('automove.outOfReach');
        d = 0;
      } else {
        // (a glide and your own run go on together, they do not add up as after a blink: your part stays in it)
        const og = over - this._ownCut;
        if (og > 0) d = Math.max(0, d - og);
      }
      A.d = d;
      A.started = d > 0;
      if (d <= 0 && !moving) return;
    }
    // (the easing-out motion's own deceleration, 1.5 v / blend at its peak, comes off the plan's)
    let wa = (1.5 * Math.sqrt(A.wx * A.wx + A.wz * A.wz)) / B + Math.sqrt(A.wax * A.wax + A.waz * A.waz);
    if (hybrid) {
      // (audit pass: a motion already going your way takes nothing off it: its easing out and the plan's start cancel)
      const wl = A.wx * A.ux + A.wz * A.uz;
      const wc = A.wx * A.uz - A.wz * A.ux;
      if (wl > 0) wa = (1.5 * Math.abs(wc)) / B + Math.sqrt(A.wax * A.wax + A.waz * A.waz) * 0.5;
    }
    const vLong = strong ? LG.speed : LG.speedSlow;
    const inMatch = hybrid && strong && game.mode === 'match'; // (9 of 10 pass: no glide of a match against Club and up is faster than that)
    const lightAvail = A.at - now - (strong ? AUTO_MOVE.arriveEarly + HY.early : LG.settleSlow - 0.2);
    const lightOk = hybrid && d <= this.blinkGlide && sCurve(this._planChk, d, HY.speed, Math.max(1.5, HY.accel - wa), HY.jerk) <= lightAvail;
    // (audit pass) the longer glide (HY.long): the whole way, or a little short of it, in time
    // (spent: the point's one blink is: the glide goes as far as it gets, just in time)
    const spent = hybrid && game.mode === 'match' && A.blinkPt === this._pointNo(game);
    const longAvail = A.at - now - (spent ? LG.settleSpent : strong ? LG.settle : AUTO_MOVE.arriveEarly);
    // (what the plan aims at: set earlier for a slow ball)
    const setBy = strong ? 0 : A.at - now - LG.settleSlow;
    let longOk = false;
    if (hybrid && !lightOk && d > 0) {
      const spare = !strong ? 0 : spent ? d : game.assist !== 'easy' ? 0.5 * LG.short : LG.short;
      const steps = spent ? 12 : 3;
      for (let k = 0; k <= steps && !longOk; k++) {
        const dk = d - (spare * k) / steps;
        if (dk <= 0) break;
        if (dk <= LG.max && sCurve(this._planChk, dk, vLong, Math.max(1.5, LG.accel - wa), LG.jerk) <= longAvail) {
          longOk = true;
          d = dk;
          A.d = d;
        }
        if (spare === 0) break;
      }
      if (spent && strong && (!longOk || dist0 - d > HY.letGo)) {
        // it would not get you there: the ball is let go, a clean winner of the opponent's, not a chase
        diag.count('automove.outOfReach');
        A.d = 0;
        A.started = false;
        if (!moving) return;
        A.T = Math.max(sCurve(this._plan, 0, 1, 1, 1, 1), B);
        A.t0 = now - this._dt;
        A.mode = 'carry';
        A.on = true;
        return;
      }
    }
    if (hybrid && !spent && !lightOk && !longOk && dist0 - Math.max(0, over) >= HY.minBlink && A.blinkVer !== A.version && game.landing && now - game.landing.hitAt < HY.after - 1e-6 && now >= game.landing.hitAt) {
      // a blink, but not while you read the opponent's contact: in a moment (a glide back still going stops, eased)
      // (meanwhile the glide is on its way: what is left then may no longer need one)
      A.waitAt = game.landing.hitAt + HY.after;
      longOk = true;
    }
    const waiting = A.waitAt >= 0;
    let blinkOk = this.autoMoveStyle === 'blink' && !spent && A.at - now >= AUTO_MOVE.blinkLead && (!hybrid || (!lightOk && !longOk && dist0 - Math.max(0, over) >= HY.minBlink && A.blinkVer !== A.version && this._blinkWindow(game) && !this._swinging(game, false)));
    // the blink's move: from where you are when a glide is still going (it stops under the blink's fade)
    let bd = easyR ? Math.max(0, dist0 - Math.max(0, over)) : d;
    let bux = A.ux;
    let buz = A.uz;
    if (hybrid && blinkOk && moving) {
      const rx = A.sx - h.x;
      const rz = A.sz - h.z;
      const r0 = Math.sqrt(rx * rx + rz * rz);
      bd = Math.max(0, r0 - AUTO_MOVE.slack - Math.max(0, over));
      bux = r0 > 1e-6 ? rx / r0 : 1;
      buz = r0 > 1e-6 ? rz / r0 : 0;
    }
    let short = false;
    if (easyR) short = over > 0;
    else if (blinkOk && (hybrid || !moving) && strong) {
      // (closing pass) against Club and up a blink reaches as far as a quick player runs (BLINK_REACH),
      // (closing fixes) measured from the ready position you would have recovered to after your shot (the
      // middle behind your baseline; at the net, where you stand: there is no way back to recover to)
      over = this._overReach(game, h);
      if (over > 0) {
        short = true;
        bd = Math.max(0, bd - over);
      }
    }
    // (closing fixes) a hybrid blink of a few cm is no blink: it glides
    if (hybrid && blinkOk && bd < HY.minBlink) {
      diag.count('automove.blinkTooShort');
      blinkOk = false;
    }
    if (hybrid && !blinkOk) {
      if (waiting) diag.count('automove.blinkWaits');
      else if (lightOk || longOk) diag.count('automove.glides');
      else diag.count('automove.blinkWithheld');
    }
    if (hybrid && blinkOk && strong && game.mode === 'match' && bd > HY.blinkMax) {
      // (9 of 10 pass) no jump across the court: up to HY.letGo more than that you reach for it, further is the opponent's winner
      if (bd > HY.blinkMax + HY.letGo) {
        diag.count('automove.outOfReach');
        blinkOk = false;
        d = 0;
        A.started = false;
        if (!moving) return;
      } else bd = HY.blinkMax;
    }
    if (blinkOk && (hybrid || !moving)) {
      A.blinkVer = A.version;
      A.blinkPt = this._pointNo(game);
      if (hybrid && moving) {
        // (a glide still going: it stops under the blink's fade, the blink places you: from where you are)
        this._drift.x = this._drift.z = 0;
        A.wx = A.wz = A.wax = A.waz = 0;
        A.ux = bux;
        A.uz = buz;
      }
      if (short) diag.count('automove.blinkShort');
      A.d = bd;
      A.started = bd > 0;
      if (!A.started) return;
      diag.count('automove.carries');
      this._startBlink(A.ux * bd, A.uz * bd, 'carry');
      return;
    }
    if (this.blinkOnly) {
      // too late for a blink (or nearly there): you stay
      diag.count('automove.blinkWithheld');
      A.d = 0;
      A.started = false;
      return;
    }
    // (closing pass) the hybrid's short glide: slower and gentler, the vignette held low (autoLight)
    const lightGlide = lightOk;
    if (lightGlide) {
      A.light = true;
      A.vig = VIGNETTE_HOLD.cap;
      A.vmax = AUTO_MOVE_HYBRID.speed;
    } else if (longOk) {
      A.vig = VIGNETTE_HOLD.cap + (LG.vignette - VIGNETTE_HOLD.cap) * Math.min(1, d / LG.max);
      A.vmax = vLong;
    }
    const avail = lightGlide ? (strong ? lightAvail : setBy) : longOk ? (strong ? longAvail : setBy) : A.at - now - AUTO_MOVE.arriveEarly;
    const U = this._urgent;
    U[0] = AUTO_MOVE.speedMax;
    U[1] = Math.max(2, AUTO_MOVE.accelMax - wa);
    U[2] = AUTO_MOVE.jerkMax;
    const urgent = game.difficulty && levelOf(game) !== 'rookie' ? U : null; // (the Beginner: always gentle, a late arrival rather)
    const H = HY;
    if (lightGlide) {
      // (at most H.speed, eased; when that is late for the ball the urgent ramps, never a faster cruise)
      U[0] = H.speed;
      U[1] = Math.max(2, AUTO_MOVE.accelMax - wa);
      U[2] = AUTO_MOVE.jerkMax;
    } else if (longOk || inMatch) U[0] = vLong;
    if (inMatch) {
      // (a hurry too is a gentle start: it was accelMax's 20 m/s^2)
      U[1] = Math.max(2, LG.hurry[0] - wa);
      U[2] = LG.hurry[1];
    }
    A.T = lightGlide
      ? Math.max(planMove(this._plan, d, avail, H.speed, Math.max(1.5, H.accel - wa), H.jerk, urgent, AUTO_MOVE.arriveEarly), moving ? B : 0)
      : longOk
        ? Math.max(planMove(this._plan, d, avail, vLong, Math.max(1.5, (strong ? LG.accel : LG.accelSlow) - wa), strong ? LG.jerk : LG.jerkSlow, urgent, strong ? LG.settle : AUTO_MOVE.arriveEarly), moving ? B : 0)
        : Math.max(planMove(this._plan, d, avail, inMatch ? LG.speed : AUTO_MOVE.speed, Math.max(1.5, AUTO_MOVE.accel - wa), AUTO_MOVE.jerk, urgent, AUTO_MOVE.arriveEarly), moving ? B : 0);
    if (d > 0 && !waiting && A.T > A.at - now + AUTO_MOVE.lost) {
      // the ball is out of reach: no carry (a long chase you cannot win is just motion; a glide still going eases out)
      diag.count('automove.outOfReach');
      A.started = false;
      A.d = 0;
      if (!moving) return;
      A.T = Math.max(sCurve(this._plan, 0, 1, 1, 1, 1), B);
    }
    if (waiting) A.started = false; // (counted once, when it is decided)
    if (A.started) diag.count('automove.carries');
    A.t0 = now - this._dt; // (this frame is already a step into it: the motion goes on without a pause)
    A.mode = 'carry';
    A.on = true;
  }

  // The start of the carry before the opponent's contact (AUTO_MOVE_HYBRID.lean): toward where its shot will
  // pass, sideways only. The plan runs on into the carry's (_startCarry: `moving`).
  _lean(game, dt) {
    const L = AUTO_MOVE_HYBRID.lean;
    if (this.autoMoveStyle !== 'blink' || !(this.blinkGlide > 0) ) return;
    const S = this._ahead;
    if (!game.far || !game.far.shotAhead || !game.far.shotAhead(S) || !(S.tz > S.z + 1)) return;
    const A = this._auto;
    const h = this.loco.headWorld(_h3);
    if (h.z < RECOVER.netZ) return;
    // its line, on to a little in front of you
    const x = S.x + ((S.tx - S.x) * (h.z - L.back - S.z)) / (S.tz - S.z);
    const dx = x - L.side * this.autoSide * (this.hand === 'left' ? -1 : 1) - h.x;
    const s = dx < 0 ? -1 : 1;
    if (s * dx < L.min) return;
    const G = AUTO_MOVE_HYBRID.long;
    const moving = A.mode === 'recover';
    const B = AUTO_MOVE.blend;
    A.wx = moving ? this._drift.x : 0;
    A.wz = moving ? this._drift.z : 0;
    A.wax = moving ? A.ax : 0;
    A.waz = moving ? A.az : 0;
    A.d = Math.min(L.max, s * dx - AUTO_MOVE.slack);
    A.ux = s;
    A.uz = 0;
    A.cx = A.cz = 0;
    A.own = 0;
    A.metres = 0;
    A.kind = 'lean';
    A.leanShot = game.stats ? game.stats.humanHits : 0; // (once a shot)
    A.started = false;
    A.light = false;
    A.vig = VIGNETTE_HOLD.cap;
    A.vmax = G.speed;
    A.recoverAt = -1;
    A.recovered = game.stats ? game.stats.humanHits : 0;
    A.T = Math.max(sCurve(this._plan, A.d, G.speed, Math.max(6, G.accel - (1.5 * Math.abs(A.wx)) / B), G.jerk, 1), moving ? B : 0);
    A.t0 = game.time - dt;
    A.mode = 'recover'; // (a swing or a step of yours ends it, as the glide back)
    A.then = 'none';
    A.on = false;
    diag.count('automove.leans');
  }

  // The glide back after your shot: the hybrid's own (AUTO_MOVE_HYBRID.back), else AUTO_MOVE.recover.
  _backCfg(game) {
    if (!(this.autoMoveStyle === 'blink' && this.blinkGlide > 0)) return AUTO_MOVE.recover;
    return levelOf(game) === 'rookie' ? AUTO_MOVE_HYBRID.backEasy : AUTO_MOVE_HYBRID.back;
  }

  // The recovery after your shot (see AUTO_MOVE.recover): part of the way
  // toward the ready position, slowly (or a blink).
  _startRecover(game) {
    const A = this._auto;
    const R = this._backCfg(game);
    // (round 8 integration) the blink style: no recovery blink (a second dark moment while your ball is
    // in flight); (audit pass) the hybrid glides back, slowly (AUTO_MOVE_HYBRID.back)
    const hybrid = R !== AUTO_MOVE.recover;
    if (this.autoMoveStyle === 'blink' && !hybrid) return;
    if (hybrid && game.mode === 'drill') return; // (the ball machine feeds the place where you stand: no way back, as before)
    const h = this.loco.headWorld(_h3);
    const tz = h.z < RECOVER.netZ ? h.z : COURT.halfLength + RECOVER.depth;
    const dx = -h.x;
    const dz = tz - h.z;
    const dr = Math.sqrt(dx * dx + dz * dz);
    if (dr < R.minDist) return;
    const d = Math.min(R.max, R.share * dr);
    A.ux = dx / dr;
    A.uz = dz / dr;
    A.d = d;
    A.cx = A.cz = 0;
    A.metres = 0;
    A.kind = 'recover';
    A.started = false;
    A.light = false;
    A.vig = hybrid ? VIGNETTE_HOLD.cap : 0;
    A.vmax = hybrid ? R.speed : AUTO_MOVE.speedMax;
    A.wx = A.wz = A.wax = A.waz = 0;
    A.T = planMove(this._plan, d, 0, R.speed, R.accel, R.jerk);
    A.t0 = game.time;
    A.mode = 'recover';
    A.then = 'none';
  }

  // Approach + volley (round 7): after your approach shot, the carry up to
  // the net (AUTO_MOVE.volleyUp: half way to the middle, volleyUp.z m from
  // the net), within the carry's gentle limits, and it stays there for the
  // ball to volley (the machine feeds that ball only once you are inside
  // DRILL.volleyFrom). A blink style blinks you there.
  _startMoveUp(game) {
    const A = this._auto;
    const now = game.time;
    const h = this.loco.headWorld(_h3);
    const dx = 0.5 * -h.x;
    const dz = AUTO_MOVE.volleyUp.z - h.z;
    const d0 = Math.sqrt(dx * dx + dz * dz);
    if (d0 < AUTO_MOVE.skip) return;
    const d = d0 - AUTO_MOVE.slack;
    A.ux = dx / d0;
    A.uz = dz / d0;
    A.d = d;
    A.cx = A.cz = 0;
    A.metres = 0;
    A.blinks = 0;
    A.kind = 'moveUp';
    A.started = true;
    A.light = false;
    A.vmax = AUTO_MOVE.speedMax;
    A.wx = A.wz = A.wax = A.waz = 0;
    diag.count('automove.volleyUp');
    if (this.autoMoveStyle === 'blink') {
      this._startBlink(A.ux * d, A.uz * d, 'carry');
      A.at = now + AUTO_MOVE.volleyUp.within;
      return;
    }
    A.T = planMove(this._plan, d, AUTO_MOVE.volleyUp.within, AUTO_MOVE.speed, AUTO_MOVE.accel, AUTO_MOVE.jerk);
    A.at = now + A.T + 0.1;
    A.t0 = now;
    A.mode = 'carry';
    A.then = 'none';
    A.on = true;
  }

  // A smooth stop from the glide's present velocity and acceleration, then `then`.
  // A swing's stop (hard: AUTO_MOVE.brake) or any other (AUTO_MOVE.ease):
  // its peak deceleration is 1.5 v / T + a / 4.
  // (dt: this frame's step: the stop's first frame is already a step into it)
  _brake(now, then, hard = false, dt = 0) {
    const A = this._auto;
    const v = Math.sqrt(A.vx * A.vx + A.vz * A.vz);
    // the acceleration along the motion carries over (a sideways one would curve the stop)
    const aa = v > 1e-6 ? (A.ax * A.vx + A.az * A.vz) / v : 0;
    const lim = hard ? AUTO_MOVE.brake : AUTO_MOVE.ease;
    const T = (1.5 * v) / Math.max(0.5, lim - 0.25 * (aa > 0 ? aa : 0));
    A.bt0 = now - dt;
    A.bT = T < AUTO_MOVE.minBrake ? AUTO_MOVE.minBrake : T > 1.2 ? 1.2 : T;
    A.bvx = A.vx;
    A.bvz = A.vz;
    A.bax = v > 1e-6 ? (A.vx / v) * aa : 0;
    A.baz = v > 1e-6 ? (A.vz / v) * aa : 0;
    A.mode = 'brake';
    A.then = then;
  }

  // A blink (the 'blink' style): fade to dark, move by (dx, dz), fade back.
  // Without a fade (tests, tools) the move is at once.
  _startBlink(dx, dz, kind) {
    const A = this._auto;
    A.blinkX = dx;
    A.blinkZ = dz;
    A.then = kind;
    A.mode = 'blink';
    A.on = kind === 'carry';
    if (this.fade && this.fade.blink) this.fade.blink(AUTO_MOVE.blinkOut);
  }

  // The point in play (at most one blink in it).
  _pointNo(game) {
    return game.stats && game.stats.points !== undefined ? game.stats.points : game.version || 0;
  }

  // (closing pass) may a hybrid blink start now? Within AUTO_MOVE_HYBRID.window s of the opponent's
  // contact (game.landing.hitAt) and within `flight` x the ball's flight to the net.
  _blinkWindow(game) {
    const L = game.landing;
    const now = game.time;
    const e = L && Number.isFinite(L.hitAt) ? now - L.hitAt : 0;
    if (e > AUTO_MOVE_HYBRID.window + 1e-6 || e < AUTO_MOVE_HYBRID.after - 1e-6) return false;
    // clear again `after` s before the bounce (your eyes are on it)
    if (L && L.ready && L.bounceAt - now < AUTO_MOVE_HYBRID.after + AUTO_MOVE.blinkOut + AUTO_MOVE.blinkIn) return false;
    const b = game.ball;
    if (b && b.active && b.state) {
      const p = b.state.position;
      const v = b.state.velocity;
      if (p.z < 0 && v.z > 0.5 && e > AUTO_MOVE_HYBRID.flight * (e + -p.z / v.z)) return false;
    }
    return true;
  }

  // (closing pass) Auto-move's glide now is the hybrid's short, slow one: main.js holds the vignette
  // at VIGNETTE_HOLD.cap for it (comfort.js vignetteCap)
  get autoLight() {
    const A = this._auto;
    return A.light && (A.mode === 'carry' || A.mode === 'brake');
  }

  // (audit pass) the vignette's ceiling for the hybrid's glides now: 0 none of its own, VIGNETTE_HOLD.cap
  // for a slow short one and the glide back, more the longer the glide (AUTO_MOVE_HYBRID.long.vignette)
  get autoVignette() {
    const A = this._auto;
    if (!(A.mode === 'carry' || A.mode === 'brake' || A.mode === 'recover')) return 0;
    // over GLIDE_VIGNETTE.over m/s never less than the light one (the short glide and the glide back had none)
    if (A.vig > 0 && A.vig < GLIDE_VIGNETTE.light && this._drift.x * this._drift.x + this._drift.z * this._drift.z > GLIDE_VIGNETTE.over * GLIDE_VIGNETTE.over) return GLIDE_VIGNETTE.light;
    return A.vig;
  }

  _blinkStep(game) {
    const A = this._auto;
    const f = this.fade && this.fade.blink ? this.fade : null;
    if (f && !f.blinkDark) {
      if (!f.blinking) this._autoEnd(false); // the fade was taken over (a spawn): no move
      return false;
    }
    // (round 8) a carry's blink that could not be over AUTO_MOVE.blinkClear s before the ball
    // (a slow frame kept it dark): no move, straight back; the ball is never hidden at your contact
    if (f && A.then === 'carry' && A.kind === 'carry' && game.time + AUTO_MOVE.blinkIn > A.at - AUTO_MOVE.blinkClear) {
      diag.count('automove.blinkLate');
      f.blinkIn(AUTO_MOVE.blinkIn);
      this._autoEnd(false);
      return false;
    }
    // dark (or no fade): the move, at once, and back
    this.loco.shift(A.blinkX, A.blinkZ);
    this.blinked = true;
    diag.count('automove.blinks');
    if (f) f.blinkIn(AUTO_MOVE.blinkIn);
    A.metres = Math.sqrt(A.blinkX * A.blinkX + A.blinkZ * A.blinkZ);
    this._autoEnd(game.time <= A.at - AUTO_MOVE.blinkLead + 0.1);
    return false;
  }

  // (round 8 integration) a blink left before its move (stopped, locked, the
  // stick, a new plan): the view comes back. Before this the fade stayed dark
  // until the next blink or spawn (the menu under it, for as long as it was open).
  _clearBlink() {
    const f = this.fade;
    if (f && f.blinking && f.blinkIn) f.blinkIn(AUTO_MOVE.blinkIn);
  }

  // The carry or recovery is over (arrived: before the ball; a carry a swing
  // or the end of the point stopped is late).
  _autoEnd(arrived) {
    const A = this._auto;
    if (A.started) {
      A.started = false;
      diag.count(arrived ? 'automove.arrived' : 'automove.late');
      if (A.kind === 'carry' && A.own > 0.05) diag.sample('automove.ownStep', A.own); // (round 8: metres of your own steps along it)
      if (arrived) this._autoArrivedN++;
      else this._autoLateN++;
      diag.sample('automove.metres', A.metres);
    }
    A.mode = 'none';
    A.then = 'none';
    A.on = false;
  }

  // Auto-move off, locked or another glide taking over: forget the plan (Locomotion eases out).
  _autoStop() {
    const A = this._auto;
    if (A.mode === 'blink') this._clearBlink(); // (round 8 integration: never left dark)
    A.waitAt = -1;
    A.started = false;
    A.mode = 'none';
    A.then = 'none';
    A.on = false;
    A.vx = A.vz = A.ax = A.az = 0;
  }

  // The recovery drift (see the header): sets this._drift and returns true
  // while it applies. With Auto-move it is always on.
  _recoverDrift(game, auto = false) {
    if (!(auto || (this.recover && game.assist === 'full')) || !game.nearIsHuman || game.state !== 'live' || game.lastHitBy !== NEAR) return false;
    const b = game.ball;
    if (!b || !b.active || !(b.state.velocity.z < 0)) return false; // your shot, on its way to the opponent
    const h = this.loco.headWorld(_h);
    const tz = h.z < RECOVER.netZ ? h.z : COURT.halfLength + RECOVER.depth;
    const dx = -h.x;
    const dz = tz - h.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < RECOVER.minDist + 0.02) return false;
    // easing to a stop at minDist from the spot: v = sqrt(2 a (d - minDist)), at most speed
    const v = Math.min(RECOVER.speed, Math.sqrt(2 * RECOVER.accel * (d - RECOVER.minDist)));
    this._drift.x = (dx / d) * v;
    this._drift.z = (dz / d) * v;
    return true;
  }

  // The automatic side-step (see the header): sets this._drift (sideways
  // only) and returns true while it applies.
  _sidestepDrift(game) {
    if (!this.sidestep || game.assist !== 'full' || !game.nearIsHuman || game.state !== 'live' || game.lastHitBy !== FAR) return false;
    const b = game.ball;
    if (!b || !b.active) return false;
    const v = b.state.velocity;
    const p = b.state.position;
    if (!(v.z > 1)) return false; // not coming toward you
    const h = this.loco.headWorld(_h);
    const zc = h.z - SIDESTEP.contactAhead;
    if (zc - p.z < SIDESTEP.stopAhead) return false; // close: your own feet now
    // where its line crosses your contact plane (straight on in x / z: drag
    // slows both components alike; the curve and the bounce move it a little)
    const xc = p.x + (v.x * (zc - p.z)) / v.z;
    const hs = this.hand === 'left' ? -1 : 1;
    const fx = xc - SIDESTEP.side * hs; // the head for a forehand ...
    const bx = xc + SIDESTEP.side * hs; // ... and for a backhand
    // which: the side your racket hand is getting ready on (a unit turn takes
    // it across), else the forehand unless the backhand is clearly nearer
    const rk = game.racket;
    const prep = rk && rk.valid ? (rk.pose.position.x - h.x) * hs : 0;
    const dF = fx > h.x ? fx - h.x : h.x - fx;
    const dB = bx > h.x ? bx - h.x : h.x - bx;
    const tx = prep > SIDESTEP.prep ? fx : prep < -SIDESTEP.prep ? bx : dB < dF - SIDESTEP.forehandBias ? bx : fx;
    const b0 = game.playerBounds;
    const goal = b0 ? Math.min(b0.maxX, Math.max(b0.minX, tx)) : tx;
    const e = goal - h.x;
    const ae = e < 0 ? -e : e;
    if (ae < SIDESTEP.minErr) return false;
    const sp = Math.min(SIDESTEP.speed, Math.sqrt(2 * SIDESTEP.accel * (ae - SIDESTEP.minErr * 0.5)));
    this._drift.x = e > 0 ? sp : -sp;
    this._drift.z = 0;
    return true;
  }

  // Move the head to the game's spawn spot (behind a fade when there is one).
  _spawn(game) {
    const req = game.spawnRequest;
    if (this.spawnPhase === 'idle') {
      if (!req) return;
      if (!this.fade) {
        this._teleport(game, req);
        return;
      }
      this.spawnPhase = 'out';
      this.fade.fadeOut(0.18);
    } else if (this.spawnPhase === 'out') {
      if (!this.fade.isBlack) {
        // the fade was cut short (fade.set() elsewhere): start it again
        if (!this.fade.busy) this.fade.fadeOut(0.18);
        return;
      }
      if (req) this._teleport(game, req);
      this.spawnPhase = 'in';
      this.fade.fadeIn(0.22);
    } else if (this.spawnPhase === 'in') {
      if (this.fade.isClear || !this.fade.busy) this.spawnPhase = 'idle';
    }
  }

  _teleport(game, req) {
    const yaw = this.spawnYaw(req.yaw, !!req.recentre);
    this.lastSpawnTurn = wrapAngle(yaw - this.loco.headYawWorld());
    this.loco.teleport(req.position, yaw);
    // (round 8 integration) the court's forward is the spawn's target (toward the net), not the rig's yaw
    // (rig yaw = that yaw less your physical yaw in the room: stick forward was sideways or backwards)
    this._courtRef = wrapAngle(this.rig.rotation.y - (Number.isFinite(req.yaw) ? req.yaw : yaw));
    this._courtYaw = NaN;
    this._courtSt[1] = NaN;
    // seated: lift the floor so the eyes are at a standing player's height
    // (re-measured at every spawn, so sitting up or slouching is followed);
    // standing with eyes at a height that can't be right (a wrong floor, or
    // sitting without choosing Seated): the same, either way (FLOOR_CHECK)
    const eye = this.loco.headLocal.y;
    let lift = 0;
    if (this.seated) lift = Math.max(0, this.seatedEye - eye);
    else if (eye < FLOOR_CHECK.min || eye > FLOOR_CHECK.max) lift = this.seatedEye - eye;
    this.floorAdjusted = this.seated ? 0 : lift;
    this.rig.position.y = lift;
    this._floorAgainstMeasured(eye, lift);
    // (round 8 integration) the room check only once the hand and the stance are known (not under the ready step's questions)
    if (this.setupKnown) this._roomCheck();
    else this.room.active = false;
    this.spawns++;
    game.spawnDone();
  }

  // (round 8) A standing eye height off the measured one (FLOOR_CHECK.measured,
  // see the header): flagged, never moved.
  _floorAgainstMeasured(eye, lift) {
    if (this.seated || !(this.eyeHeight > 0) || lift !== 0) {
      this._floorOffN = 0;
      return;
    }
    const diff = eye - this.eyeHeight;
    diag.sample('floor.eyeDiffCm', diff * 100);
    const sign = diff > FLOOR_CHECK.measured ? 1 : diff < -FLOOR_CHECK.measured ? -1 : 0;
    this._floorOffN = sign !== 0 && sign === this._floorOffSign ? this._floorOffN + 1 : sign !== 0 ? 1 : 0;
    this._floorOffSign = sign;
    if (this._floorOffN >= FLOOR_CHECK.spawns && !this.floorOff) {
      this.floorOff = diff;
      diag.count('floor.offMeasured');
    }
  }

  // (round 8) The room check at a spawn (ROOM, see the header).
  _roomCheck() {
    const R = this.room;
    R.active = false;
    if (this.seated) return;
    const dx = this.loco.headLocal.x - this.roomCentre.x;
    const dz = this.loco.headLocal.z - this.roomCentre.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (!Number.isFinite(d)) return;
    diag.sample('room.offset', d);
    if (d <= ROOM.far) return;
    R.active = true;
    R.t = 0;
    R.dist = d;
    R.x = this.loco.headLocal.x;
    R.z = this.loco.headLocal.z;
    R.shown++;
    diag.count('room.marker');
  }

  // ... and each frame while it is on: it ends within ROOM.near of the middle,
  // after ROOM.hold s, or when a ball is in play (never mid-rally).
  _roomStep(dt, game) {
    const R = this.room;
    if (!R.active) return;
    const dx = this.loco.headLocal.x - this.roomCentre.x;
    const dz = this.loco.headLocal.z - this.roomCentre.z;
    R.dist = Math.sqrt(dx * dx + dz * dz);
    R.x = this.loco.headLocal.x;
    R.z = this.loco.headLocal.z;
    R.t += dt;
    if (R.dist < ROOM.near || R.t >= ROOM.hold || game.state === 'live' || game.state === 'toss') {
      R.active = false;
      if (R.dist < ROOM.near) diag.count('room.back');
    }
  }

  // The world yaw to face after a spawn toward `target` (see the header).
  spawnYaw(target, recentre = false) {
    const now = this.loco.headYawWorld();
    if (!recentre && Math.abs(wrapAngle(target - now)) < SPAWN_YAW_TOLERANCE) return now;
    return target;
  }

  // Head position in the world right now.
  headWorld(out = _h) {
    return this.loco.headWorld(out);
  }
}
