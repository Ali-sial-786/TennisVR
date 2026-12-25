// Play style: how much the game helps a person in a headset hit the ball.
//
// The game was built as a strict simulation (the controller is a true-size
// racket, the ball is a true 33 mm ball, the impact is the real free-racket
// model), and the owner's first report from a headset was "unplayable, even
// on easy it's hard to hit a serve or return": a weightless controller gives
// no feel for where the strings are, so people whiff, frame it, or send it
// into the net or the back fence. The Play style setting puts help in four
// places, each tuned in one table per level below (ASSIST):
//
//   1. contact  The human's racket sweep tests the head against a bigger ball
//               and counts near misses close to the strings while the racket
//               is swinging (racketPhysics.sweepBallAssisted). What a touch
//               becomes (adjustContact): on Assisted every head, frame or
//               throat touch is a strings hit pulled toward the sweet spot
//               (no shanks); on Light a frame touch or near miss is a hit near
//               the rim (softened, slower), a strings hit stays where it is.
//   2. aim      The impact is resolved for real (resolveImpact), then an
//               assisted launch is solved through the real flight model
//               (shotSolver): the player's own direction (toward where the
//               physical shot would land, for a clean hit; the racket path's
//               heading for a frame touch or a near miss), clamped so it lands
//               inside the singles court,
//               pace from the swing speed between a floor and a cap, the spin
//               sense the swing gave, a safe net clearance and a depth that
//               grows with swing speed. The physical and the assisted launch
//               are blended by `strength`. The blended ball is then flown
//               once: if it would still miss, a gentle swing (up to `check`
//               m/s of head speed) is solved again at the blended pace, so a
//               block or a mishit comes off a little slower but goes over; a
//               faster swing gets one blend at `wild` instead, and if that
//               misses too it goes out (a hard swing lands in most of the
//               time, not always: skill still shows). assistShot().
//   3. serve    The same for the serve, into the correct service box: on
//               Assisted it is the solved serve (strength 1), any swing that
//               touches the ball, overhead, sidearm or underarm, pace from
//               the swing up to ~150 km/h; Light blends half-way, with the
//               same gentle / wild-swing check.
//   4. toss     Assisted: any release (the trigger let go, even without
//               moving the arm, or the upward gesture) sends the ball to an
//               ideal apex above and in front of the racket shoulder, about a
//               second before it falls through the contact height
//               (idealToss). Light: the existing toss assist
//               (serveToss.assistToss). Simulation: the Toss assist setting,
//               as before.
// Plus, outside this file: the Beginner opponent feeds a human who plays with
// help (src/ai/profiles.js FEEDING), and the court shows where the incoming
// ball will bounce and, on Assisted, when it is in reach (presenter, marks).
//
// 'off' ("Simulation") is the game without help: game.js then calls none of
// this, so Play-style code changes never move a seeded 'off' run (its hashes,
// and AI vs AI's, are pinned in test/assist.test.js; they are re-pinned only
// when the game itself changes, as round 4's contact-time fix did).
//
// 'easy' ("Easy", the default since round 5; docs/dev/reports/easy-mode.md):
// for a first-timer in a headset, by design margin. The owner's second report
// was that Assisted was still not playable. Easy is a different kind of help:
//   1. contact  swing-to-hit (src/game/easyHit.js): a ball that comes within
//               a zone round the racket arm and head (ASSIST.easy.contact) while
//               the racket really swings is hit at the closest approach,
//               taken from where it is (the presenter eases the drawn ball onto
//               the strings); a swing up to `window` s early or late still
//               counts; a touch without a swing is bunted back over the net;
//               never a frame or a shank;
//   2. aim      the assisted launch only (strength 1): the swing's direction
//               (where you look breaks a tie), well inside the singles court,
//               deep past the service line, high over the net, pace from the
//               swing with a floor (easyHeading, assistShot);
//   3. serve    a trigger press tosses to the ideal spot and the ball hangs,
//               falling slowly (ASSIST.easy.hang) through a long hittable
//               window; any swing that meets it serves into the box;
//   4. moving   Auto-move (HumanShell, setting autoMove): the game carries you
//               to where the ball will be comfortable to hit, and back after
//               your shot; and a "swing now" cue on the ball (presenter).
//
// Everything here runs on a contact frame or a toss, never per frame; the
// solves allocate their results (like the AI's), nothing else does.
import * as THREE from 'three';
import { COURT, BALL, GRAVITY, rpm, radPerSec } from '../core/constants.js';
import { solveShot, solveShotByClearance, flyFirstBounce, solveToss } from '../physics/shotSolver.js';
import { spinComponents } from '../physics/flight.js';
import { serviceBox } from './referee.js';
import { RACKET, SWEET_SPOT_Y, HEAD_CENTER_Y } from '../racket/racketSpec.js';
import { moveContactOnBed } from '../racket/racketPhysics.js';

export const ASSIST_LEVELS = Object.freeze(['easy', 'full', 'light', 'off']);
export const ASSIST_LABELS = Object.freeze({ easy: 'Easy', full: 'Assisted', light: 'Light', off: 'Simulation' });

const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};

// Easy's swing-to-hit contact (the zone: src/game/easyHit.js); see ASSIST.easy below.
const EASY_CONTACT = {
      zone: true, // swing-to-hit (easyHit.js), not the sweep
      headR: 0.6, // m: the zone round the racket head ...
      handR: 0.5, // ... narrowing to this at the hand ...
      armR: 0.4, // ... and round the arm, shoulder to hand
      vertical: 0.25, // a height difference counts this much (a swing at the wrong height still meets it)
      tipOut: 0.12, // the zone's head end this far beyond the head centre, toward the tip
      // (every speed here is the racket head's relative to your body: being carried is not a swing; round 5b)
      minSwing: 1.0, // m/s of head speed: a swing, a push included (it was 2: a gentle push did nothing) ...
      follow: 0.2, // ... and for this long after it slows (the follow-through; its speed is the swing's)
      backward: 0.6, // a head moving away from the net at more than this share of its speed is a backswing
      // a block (round 5b): no swing (the head under minSwing), the racket held out (its head centre above
      // your hip, hipBelowEyes m under your eyes, or inFront m in front of them) and the ball passing through
      // the hand / racket part of the zone (grown by blockGrow); or, however the racket hangs, the ball
      // within blockStrings m of the head centre
      block: true,
      hipBelowEyes: 0.75,
      blockGrow: 0.25, // m: the hand / racket part of the zone this much bigger for a block (0.75 m at the hand, 0.85 at the head)
      inFront: 0.2,
      blockStrings: 0.35,
      // a ball going out (its predicted bounce more than outMargin m out, round 5b) is only played by a
      // deliberate swing: at least `deliberate` m/s, mostly toward the net; never blocked or bunted
      outMargin: 0.5,
      deliberate: 4,
      window: 0.15, // s: a swing this early or late still meets the ball ...
      windowStep: 0.025,
      late: 0.5, // ... a ball that has passed your body by up to this much (m) included
      behind: 1.2, // m: a racket that really meets the ball may do it this far behind you
      snap: 1.2, // m: never a contact with the ball further than this from the head (the drawn ball eases onto the strings)
      // round 7 (docs/dev/reports/easy-mode.md "Round 7: contact feel"): a ball in the zone is taken
      // where the strings come nearest it, not where the zone's capsule does: while they are still
      // closing at a frame's end it waits a frame, at most `wait` s, the ball staying takeable
      closest: true,
      wait: 0.1,
      tossClosing: 0, // your own floating toss: only a racket head not moving away from it serves it (cos >= this) ...
      tossWait: 0.25, // ... and it waits up to this long for the strings (it floats: nothing is lost) ...
      tossMinSwing: 0.5, // ... and a push toward it at this speed (m/s) serves it (a take-back no longer does: round 7)
      minY: 0.18, // m: the zone reaches down to the shin ...
      overHead: 1.0, // ... and up to this far above the eyes
      // the bunt: no swing, the ball meets the racket (a bigger ball on the head, as Assisted's sweep)
      ballScale: 3,
      grow: 0,
      growAcross: 0,
      plane: 0,
      minSpeed: Infinity, // no near miss without a swing
      lookBack: 0,
      lookAhead: 0,
      maxJump: 0,
      frame: 'centre',
      pull: 0, // every contact is a sweet-spot hit
      maxR: 0.3,
    };

// (closing pass, docs/dev/reports/playability.md "Closing pass: Assisted")
// Assisted's contact: Easy's swing-to-hit, much smaller (it was the sweep with
// a 2.5x ball and a 30 / 20 ms window, which a novice who had learned Easy met
// 1 time in 3: Assisted was a cliff, 80 % of the points on Easy, 0 % here).
// The zone starts at about the old sweep's reach (0.14 m round the head, a
// 45 ms window: a club player meets the same balls as before) and the coach
// grows it for a player who misses (coach.js COACH.full: up to 4x, ~Easy's
// size, while you return under 85 %; from Club up, fullUp, 5x under 92 %); your aim stays yours (ownAim: the
// physical shot blended 0.8 with the assisted one, as before).
const ASSISTED_CONTACT = { ...EASY_CONTACT, headR: 0.14, handR: 0.11, armR: 0.08, vertical: 0.5, window: 0.045, blockGrow: 0.1, blockStrings: 0.25 };

// (closing pass) Assisted's contact until the closing pass: the sweep with a
// bigger ball (racketPhysics.sweepBallAssisted). Kept as a table of its own:
// the sweep's mechanics are pinned against it (test/assist.test.js), and the
// population tools compare with it.
export const ASSISTED_SWEEP = deepFreeze({
  ballScale: 2.5, // the ball's radius against the string bed and hoop, x 33 mm
  grow: 0.12, // near miss: the hoop outline grown by this much along the racket ...
  growAcross: 0.16, // ... and this much across it (where people miss: above / below a forehand) ...
  plane: 0.1, // ... and the ball centre this close to the string plane ...
  minSpeed: 1.0, // ... while the head moves at least this fast
  frame: 'centre', // frame / throat touches become strings hits toward the centre
  pull: 0.55, // every head contact moves to this fraction of its distance from the sweet spot
  maxR: 0.7, // and at most this far out on the bed (1 = the frame)
  lookBack: 0.03, // contact-time window (racketPhysics TIME_WINDOW): a swing up to
  lookAhead: 0.02, // this late / early still meets the ball (s), ...
  maxJump: 0.3, // ... moving the ball at most this far (m) to the strings
});

// The tunables, one table per level. Speeds m/s, spins rpm, distances m.
export const ASSIST = deepFreeze({
  full: {
    // (closing pass) Easy's swing-to-hit, smaller (ASSISTED_CONTACT); the sweep's
    // numbers stay in it for a touch without a swing (the bunt's sweep)
    contact: ASSISTED_CONTACT,
    // (closing pass) your own floating toss is met by a zone of its own (a serve swing at a ball
    // that waits: about half of Easy's, never the coach's growing rally zone)
    tossContact: { ...ASSISTED_CONTACT, headR: 0.36, handR: 0.3, armR: 0.2, window: 0.08 },
    ownAim: true, // (closing pass) the zone's contact, but your own aim (assistShot: not Easy's)
    aim: {
      strength: 0.8, // blend: 0 = the physical launch, 1 = the assisted one
      margin: 0.9, // landing at least this far inside the singles sidelines
      depth: [6.0, 2.6], // landing m inside the far baseline, gentle .. hard swing
      swing: [3, 16], // head speed (m/s) mapped onto that range
      pace: [13, 42], // ball speed floor (a push still lands in) .. cap
      paceBase: 8, // ball speed = paceBase + paceGain x head speed, clamped to `pace` ...
      paceGain: 1.25,
      knee: { from: 16, add: 14, span: 18, top: 3800, depth: 2.0, minClear: 0.35 }, // ... and past a hard swing a soft knee (swingPace; audit pass: it stood at 108 km/h)
      minClear: 0.55, // net clearance of the assisted ball ...
      maxClear: 2.4, // ... and no moonballs
      topspin: [700, 2400], // a low-to-high swing's topspin range
      slice: [-1400, -350], // a high-to-low swing's backspin range
      flat: 350, // neither: a little topspin keeps it in
      check: 13, // fly the blended ball; if it would still miss, solve it again at its pace,
      // for a swing up to this head speed (m/s): a block or a push always goes in ...
      wild: 0.9, // ... a faster swipe gets one more try blended this strongly, and if that
      // still misses it goes out: a hard swing lands in most of the time, not always
    },
    // A volley (your contact before the bounce, inside VOLLEY_Z of the net):
    // a block or a punch keeps some of the incoming pace and goes back deep,
    // low over the net, with a little underspin at most (a volley that lands
    // in the service boxes sits up for the opponent).
    volley: {
      depth: [3.2, 2.0], // m inside the far baseline, block .. full punch
      keep: 0.7, // at least this share of the incoming ball's speed
      pace: [15, 30],
      minClear: 0.3,
      maxClear: 1.3,
      spin: [-900, 500], // rpm: flat to a little slice; no loopy topspin
    },
    // An overhead (contact at least minY high, swinging down or level at
    // minSwing or faster): flat and fast, steeply down into the court.
    smash: {
      minY: 1.95,
      minSwing: 7,
      depth: [4.0, 2.0],
      pace: [20, 42], // up to ~150 km/h
      paceBase: 6,
      paceGain: 1.7,
      minClear: 0.15,
      maxClear: 1.0,
      topspin: 300,
    },
    serve: {
      strength: 1, // the serve is the solved serve
      margin: 0.45, // inside the box's lines
      depth: [2.4, 1.0], // landing m inside the service line, gentle .. hard
      swing: [3, 22],
      pace: [16, 41.7], // a tap still reaches the box .. 150 km/h
      paceBase: 5,
      paceGain: 1.5,
      minClear: 0.22,
      maxClear: 2.6,
      topspin: 900, // a flat serve's
      check: Infinity, // (strength 1: nothing to check)
      wild: 0,
    },
    // (closing pass) Easy's floating toss, falling about twice as fast (it was the ideal toss: a
    // second from the release to the contact height, which a novice met with 1 serve swing in 5)
    toss: 'hang',
    hang: { apexAboveContact: 0.25, aboveEyes: 0.2, inFront: 0.75, side: 0.3, speed: 0.85, ease: 0.2, slowBand: 0.55, fast: 1.4, floor: 0.75 },
    feed: true, // the Beginner feeds you (profiles.js FEEDING)
    ring: true, // landing ring on the court
    zone: true, // the ball glows in reach
    cue: true, // (closing pass) the "swing now" cue on the ball, as on Easy (presenter)
  },
  light: {
    contact: { ballScale: 2, grow: 0.105, growAcross: 0.125, plane: 0.08, minSpeed: 1.5, frame: 'rim', pull: 1, maxR: 0.92, lookBack: 0.029, lookAhead: 0.029, maxJump: 0.28 }, // frame touches and near misses: a hit near the rim (audit pass: the window was 20 + 10 ms, the jump 0.18 m, 7 cm around the head: a club player won 12 % against the Beginner)
    aim: {
      strength: 0.6, // (audit pass: was 0.4)
      margin: 0.6,
      depth: [5.0, 2.2],
      swing: [3, 18],
      pace: [10, 38],
      paceBase: 7,
      paceGain: 1.35,
      minClear: 0.45,
      maxClear: 2.6,
      topspin: [600, 2800],
      slice: [-1600, -300],
      flat: 250,
      check: 8, // a block or a push is solved again if it would miss ...
      wild: 0.76, // ... a faster swing gets one blend this strong, then it is what it is
    },
    volley: { depth: [2.9, 2.0], keep: 0.65, pace: [13, 32], minClear: 0.25, maxClear: 1.5, spin: [-1100, 700] },
    smash: { minY: 1.95, minSwing: 7, depth: [4.0, 2.0], pace: [18, 42], paceBase: 6, paceGain: 1.7, minClear: 0.12, maxClear: 1.2, topspin: 300 },
    serve: { strength: 0.65, margin: 0.35, depth: [2.0, 0.8], swing: [3, 24], pace: [15, 41.7], paceBase: 5, paceGain: 1.6, minClear: 0.15, maxClear: 2.6, topspin: 700, check: 12, wild: 0.85 },
    // the second serve: a safer blend (a real second serve trades pace for spin and margin)
    second: { strength: 0.9, margin: 0.5, check: 24, wild: 0.97 },
    toss: 'assist', // serveToss.assistToss
    feed: true,
    ring: true,
    zone: false,
  },
  // Easy: a first-timer's level (see the header; src/game/easyHit.js,
  // docs/dev/reports/easy-mode.md). Tuned against the scripted novice
  // (test/helpers/sloppyHuman.js NOVICE: 30 cm contact error, 150 ms timing,
  // 35 deg face, 2-12 m/s swings, one in ten swings 300 ms off, no stick).
  easy: {
    contact: EASY_CONTACT,
    aim: {
      strength: 1, // the assisted launch, nothing else
      margin: 0.9, // landing at least this far inside the singles sidelines
      depth: [4.6, 2.0], // landing m inside the far baseline: always past the service line
      swing: [2, 12], // head speed (m/s) mapped onto that range
      // (9 of 10 pass) softer at the soft end, and steeper there: 63 km/h from a push, 69 at 6 m/s of head, 92 at 10
      // (it was 65-71, 81 and 101; a real 10 m/s swing's ball does ~71), the hard end as it was. The opponents were eased by
      // what the slower ball gave them (profiles.js EASY_LADDER, FEEDING.ease.easy): the ladder stands
      pace: [17.5, 46], // a push still clears the net and lands deep; the top is the knee's
      paceBase: 7.2,
      paceGain: 2,
      // (audit pass) a harder swing is a harder ball all the way: from `from` m/s of head speed the pace
      // goes on by up to `add` m/s more, ~1 m/s a m/s at first, tapering (swingPace: 20 m/s of head 123
      // km/h, 30 143, 40 156; it stood at ~98 from 10 m/s on). It lands in by topspin, not by less pace: a ball that
      // would clip the net gets more of it, up to `top` rpm; it goes deeper (`depth` m inside the
      // baseline) and lower over the net (`minClear`)
      knee: { from: 8, add: 26, span: 22, top: 4200, depth: 1.4, minClear: 0.4 },
      minClear: 0.8, // safely over the net ...
      maxClear: 3,
      topspin: [800, 2200],
      slice: [-1200, -400],
      flat: 500,
      check: Infinity, // (strength 1: nothing to check)
      wild: 0,
      look: 0.35, // the swing's direction decides; where you look breaks a tie (weight when the swing has no clear direction)
      maxAngle: 34, // deg either side of straight down the court (EASY_SPREAD.most)
      // a touch or a block without a swing: 68 km/h, well past the service line, away from the
      // opponent (`open` m from the middle on the side it is not on; the middle when it is there)
      bunt: { depth: 3.6, pace: 19, minClear: 0.9, open: 2.4 },
    },
    volley: { depth: [3.4, 2.2], keep: 0.6, pace: [15, 32], minClear: 0.45, maxClear: 1.5, spin: [-800, 500] },
    smash: { minY: 1.95, minSwing: 6, depth: [4.0, 2.4], pace: [18, 46], paceBase: 6, paceGain: 1.6, minClear: 0.3, maxClear: 1.2, topspin: 400 },
    serve: {
      strength: 1,
      margin: 0.6, // well inside the box's lines
      depth: [2.2, 1.1], // landing m inside the service line, gentle .. hard
      swing: [2, 14],
      pace: [17, 53], // a tap still reaches the box .. ~185 km/h (a 45 m/s head)
      paceBase: 7,
      paceGain: 1.8,
      knee: { from: 16, add: 18, span: 15, top: 2600, depth: 0.7, minClear: 0.15 }, // (audit pass: it stood at 130 km/h from 16 m/s on)
      minClear: 0.3,
      maxClear: 2.6,
      topspin: 1000,
      check: Infinity,
      wild: 0,
    },
    toss: 'hang', // a trigger press tosses to the ideal spot and the ball hangs (game.js _advanceBall, _hangFloat, _hangEnd)
    // The hanging toss: up to apexAboveContact above your contact point, then
    // it floats down: easing to `speed` m/s over `ease` s, faster (`fast`)
    // once it is `slowBand` m below the contact point (sidearm and underarm
    // swings meet it lower), and below `floor` m it drops: a toss nobody hit
    // comes back to the hand (no fault).
    // The contact point (round 5b, finding 9): `aboveEyes` m above your eyes,
    // `inFront` m in front of them and `side` m to your racket side, so the
    // whole float stays in view: its apex 0.45 m up at 0.81 m is 29 deg
    // above the horizon (the rise and float at most 29.5 deg, measured), inside
    // the ~35 deg a Quest 3 shows above a player looking straight ahead. (It was the
    // Assisted toss's spot, 0.85 m above the eyes and 0.32 m in front: the
    // apex 1.15 m up at 0.42 m, ~70 deg: the ball left the view for ~2 s.)
    hang: { apexAboveContact: 0.25, aboveEyes: 0.2, inFront: 0.75, side: 0.3, speed: 0.42, ease: 0.3, slowBand: 0.55, fast: 0.85, floor: 0.75 },
    feed: true,
    ring: true,
    zone: true,
    cue: true, // the "swing now" cue on the ball (presenter)
  },
});

// (closing pass) Easy against an opponent at the net (inside `z` m of it, on
// its side): your groundstroke passes it, low (at most pass.maxClear over the
// net) down the open side `pass.depth` m inside the baseline; a gentle swing
// (head under `lobBelow` m/s) lobs it, `lob.clearance` m over the net and
// deep. Before this the safe deep ball to the middle went straight to the
// volleyer: a CPU at the net won every such point.
export const NET_PLAY = Object.freeze({
  z: 6.4,
  lobBelow: 4,
  pass: Object.freeze({ depth: 2.5, maxClear: 1.3 }),
  lob: Object.freeze({ depth: 2.5, pace: 18, minClear: 3, maxClear: 7, clearance: 4.5, topspin: 1200 }),
});

// (the contest pass) Easy in a match against Club and Pro: a gentle swing's groundstroke lands shorter (always
// in; under 3 m/s it comes down ~0.7 m short of the service line, before ~1.5 m past it) and a middling one
// up to ~3 m/s slower, so a better opponent can step in to it; a full swing (11 m/s and up) is the same shot. Against the Beginner, and in practice, Easy's own table.
// Against the Legend it is Easy's own table too: that opponent needs no help to attack a novice's soft ball.
const EASY_VS_AIM = deepFreeze({ ...ASSIST.easy, aim: { ...ASSIST.easy.aim, depth: [6.2, 2.0], swing: [3, 11] } });
export function easyVs(cfg, difficulty) {
  return cfg === ASSIST.easy && (difficulty === 'club' || difficulty === 'pro') ? EASY_VS_AIM : cfg;
}

// 'easy' | 'full' | 'light' | 'off' from anything (unknown: 'off').
export function assistLevel(x) {
  return x === 'easy' || x === 'full' || x === 'light' ? x : 'off';
}

// The table of a level, or null for 'off'.
// (audit pass) Simulation's optional serve help (settings serveHelp): Light's, for your own toss only.
export const SERVE_HELP = deepFreeze({ contact: ASSIST.light.contact, aim: ASSIST.light.aim, serve: ASSIST.light.serve, second: ASSIST.light.second, toss: 'assist', feed: false, ring: false, zone: false });

export function assistConfig(level) {
  return ASSIST[assistLevel(level)] || null;
}

// The sweep's options for a level (racketPhysics.sweepBallAssisted), reused.
export function sweepOptions(cfg, out = {}) {
  const c = cfg.contact;
  out.radius = c.ballScale * BALL.radius;
  out.grow = c.grow;
  out.growAcross = c.growAcross;
  out.plane = c.plane;
  out.minSpeed = c.minSpeed;
  out.lookBack = c.lookBack || 0;
  out.lookAhead = c.lookAhead || 0;
  out.maxJump = c.maxJump || 0;
  return out;
}

const IA = RACKET.head.innerA;
const IB = RACKET.head.innerB;
const YC = HEAD_CENTER_Y;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const clamp01 = (x) => clamp(x, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------ contact

// What an assisted touch becomes (see the header). Mutates and returns the
// contact from sweepBallAssisted; contacts without `assist` pass through.
export function adjustContact(contact, cfg) {
  const a = contact.assist;
  if (!a || !cfg) return contact;
  const C = cfg.contact;
  a.converted = false;
  if (a.kind === 'handle') return contact; // a ball on your hand: as it is
  const p = contact.pointLocal;
  let x = p.x;
  let y = p.y;
  if (a.kind === 'throat') {
    // the strings just above the throat, on the face the ball is on
    if (Math.abs(contact.normalLocal.z) < 0.3) contact.normalLocal.set(0, 0, contact.ballCenterLocal.z >= 0 ? 1 : -1);
    x = clamp(x, -0.4 * IB, 0.4 * IB);
    y = YC - 0.95 * IA;
  } else if (C.frame !== 'centre' && a.kind === 'strings') return contact; // Light: a strings hit is what it is
  if (C.frame === 'centre') {
    x *= C.pull;
    y = SWEET_SPOT_Y + (y - SWEET_SPOT_Y) * C.pull;
  }
  const u = x / IB;
  const v = (y - YC) / IA;
  const r = Math.sqrt(u * u + v * v);
  if (r > C.maxR) {
    x *= C.maxR / r;
    y = YC + (y - YC) * (C.maxR / r);
  }
  moveContactOnBed(contact, x, y);
  a.converted = a.kind !== 'strings';
  return contact;
}

// --------------------------------------------------------------------- aim

const _sc = {};
const _fl = {};
const _target = new THREE.Vector3();
const _dir = { x: 0, z: -1 };
const ZERO3 = new THREE.Vector3();

// Ball speed (m/s) for a head speed hs (m/s) on aim or serve table A: paceBase
// + paceGain x hs up to the knee, then a soft one (A.knee: `add` m/s more at
// most, 1 / e of it still to come `span` m/s later): never a flat top.
export function swingPace(A, hs) {
  const K = A.knee;
  if (!K || hs <= K.from) return A.paceBase + A.paceGain * hs;
  return A.paceBase + A.paceGain * K.from + K.add * (1 - Math.exp((K.from - hs) / K.span));
}
// How far past the knee (0 .. 1, at 2 spans): the depth, the spin and the clearance follow it.
const pastKnee = (A, hs) => (A.knee && hs > A.knee.from ? Math.min(1, (hs - A.knee.from) / (1.5 * A.knee.span)) : 0);

// The player's horizontal intent (unit x, z): for a clean strings hit the
// way the physical shot goes (toward where it would land, when that is over
// the net: its sidespin curve is part of the intent), else the racket path's
// heading, else the physical launch's, else straight on.
function heading(from, Vp, Wp, Hv, clean, zo, out) {
  const ph = Math.sqrt(Vp.x * Vp.x + Vp.z * Vp.z);
  const pz = Vp.z * zo;
  const rh = Math.sqrt(Hv.x * Hv.x + Hv.z * Hv.z);
  const rz = Hv.z * zo;
  if (clean && pz > 2 && pz > 0.5 * ph) {
    const fl = flyFirstBounce(from, Vp, Wp, _fl);
    const lx = fl.x - from.x;
    const lz = fl.z - from.z;
    const l = Math.sqrt(lx * lx + lz * lz);
    if (fl.landed && fl.z * zo > 1 && lz * zo > 0.5 * l) {
      out.x = lx / l;
      out.z = lz / l;
      out.from = 'shot';
      return out;
    }
    out.x = Vp.x / ph;
    out.z = Vp.z / ph;
    out.from = 'shot';
  } else if (rh > 2 && rz > 0.4 * rh) {
    out.x = Hv.x / rh;
    out.z = Hv.z / rh;
    out.from = 'racket';
  } else if (pz > 1 && pz > 0.3 * ph) {
    out.x = Vp.x / ph;
    out.z = Vp.z / ph;
    out.from = 'shot';
  } else {
    const l = Math.sqrt(1 + from.x * from.x * 0.0025);
    out.x = (-from.x * 0.05) / l;
    out.z = zo / l;
    out.from = 'none';
  }
  return out;
}

// Easy's direction (unit x, z toward the other half): the racket head's
// horizontal path, as far as it has one (a swing slower than ~1 m/s
// sideways-and-forward has none), within A.maxAngle of straight down the
// court; where you look (look: a horizontal forward, or null) breaks the tie
// when the swing has no clear direction (an underarm lift, a chop, a push
// straight up), and a little pull toward the middle settles the rest (round
// 5b: toward the open court, openX, when the opponent's place is known: a
// push or a block to the middle came straight back). A swing that goes
// backward has no say.
// (fourth round) Where you aim is where it goes. The court you hit into is about 20 degrees wide from the baseline, so taken
// as it is 10 degrees off straight already meant the sideline, and swings of 12, 20 and 40 degrees were one shot. In a match
// (o.spread, 0 .. 1) the landing place runs from straight ahead of you to the aim's margin inside the sideline over
// `full` degrees of heading (easyHeading's, ~0.9 of the swing's), a little faster at first (`curve`), and from there
// to `line` m inside it at `most` degrees: a down-the-line, a middle, a cross-court and a sharp one. Past `past`
// degrees a clean hit (o.own) is aimed over the line, up to `over` m of it, where errors count (o.ownErrs: never
// against the Beginner): only aiming that far off does it.
export const EASY_SPREAD = Object.freeze({ full: 22, curve: 0.85, most: 34, line: 0.35, past: 40, over: 0.35 });
const DEG = Math.PI / 180;
function easyHeading(from, Hv, look, zo, A, out, openX = NaN) {
  const lim = A.maxAngle * DEG;
  const hh = Math.sqrt(Hv.x * Hv.x + Hv.z * Hv.z);
  let ws = clamp01((hh - 1) / 3);
  let ang = Math.atan2(Hv.x, Hv.z * zo); // 0: straight at the far court, + toward +x
  if (Math.abs(ang) > 100 * DEG) ws = 0; // going backward
  else if (Math.abs(ang) > 60 * DEG) ws *= (100 * DEG - Math.abs(ang)) / (40 * DEG); // mostly sideways: a weaker say
  ang = clamp(ang, -lim, lim);
  let la = 0;
  let wl = 0;
  if (look) {
    const ll = Math.sqrt(look.x * look.x + look.z * look.z);
    if (ll > 1e-6) {
      la = clamp(Math.atan2(look.x, look.z * zo), -lim, lim);
      wl = A.look * (1 - 0.75 * ws);
    }
  }
  const mid = clamp(Math.atan2((openX === openX ? openX : 0) - from.x, COURT.halfLength + Math.abs(from.z)), -lim, lim); // toward the middle (the open court) of the far court
  const wm = 0.15 * (1 - 0.7 * ws);
  const a = (ws * ang + wl * la + wm * mid) / (ws + wl + wm);
  out.x = Math.sin(a);
  out.z = zo * Math.cos(a);
  out.from = ws > 0.5 ? 'racket' : wl > 0 ? 'look' : 'none';
  return out;
}

// Where across the court (m, world x) an aim of `ang` rad (0: straight at the far court, + toward +x) from `x0` lands, as
// EASY_SPREAD has it; margin: the aim's own m inside the sideline.
export function spreadX(x0, ang, margin) {
  const S = EASY_SPREAD;
  const s = ang < 0 ? -1 : 1;
  const a = Math.abs(ang) / DEG;
  const half = COURT.singlesHalf - margin;
  const mid = clamp(x0, -half, half);
  if (a <= S.full) return mid + (s * half - mid) * Math.pow(a / S.full, S.curve);
  return s * (half + (margin - S.line) * clamp01((a - S.full) / (S.most - S.full)));
}
// The swing's own angle off straight down the court (rad), 0 with none.
const swingAngle = (Hv, zo) => (Hv.x * Hv.x + Hv.z * Hv.z > 1 ? Math.atan2(Hv.x, Hv.z * zo) : 0);

// (perf pass 5) The solves of one contact, kept while it lasts: the search for a hard swing's spin or pace
// (spinForPace, paceForSpin) ends on the very solve solveAssisted starts with, so a shot was flown twice in the
// frame of your hit. Same arguments, same answer: only the second flight is saved. from and target are the
// contact's own (newContact forgets the last one's).
const MEMO = 12;
const _memoArg = new Float64Array(MEMO * 5);
const _memoSol = new Array(MEMO).fill(null);
let _memoN = 0;
function newContact() {
  _memoN = 0;
  _memoSol.fill(null);
}
function solveLow(from, target, speed, topspin, sidespin) {
  const A = _memoArg;
  for (let i = 0, k = 0; i < _memoN; i++, k += 5) {
    if (A[k] === speed && A[k + 1] === topspin && A[k + 2] === sidespin && A[k + 3] === target.x && A[k + 4] === target.z) return _memoSol[i];
  }
  const sol = solveShot({ from, target, speed, topspin, sidespin, loft: 'low', fine: false });
  if (_memoN < MEMO) {
    A.set([speed, topspin, sidespin, target.x, target.z], _memoN * 5);
    _memoSol[_memoN++] = sol;
  }
  return sol;
}

// A launch from `from` landing on `target` at about `speed` with `top`
// (rad/s) topspin, clearing the net by minClear..maxClear. The speed gives
// way first, a little (too flat: slower; a moonball: faster). A target out of
// range at that pace (a push from behind the baseline) is solved for a high
// clearance instead: the slowest ball that gets there is a loopy one, not a
// flat fast one. Coarse-step solves (shotSolver `fine: false`) keep a contact
// frame cheap. null if nothing works.
// quick: only the fixed-pace solves (no pace raise, no by-clearance): null
// when the pace can't be kept.
// side: sidespin (rad/s, a slice serve's), 0 for everything else.
export function solveAssisted(from, target, speed, top, minClear, maxClear, quick = false, side = 0) {
  let v = speed;
  let last = null;
  for (let k = 0; k < (quick ? 2 : 3); k++) {
    const r = solveLow(from, target, v, top, side);
    if (!r) {
      if (quick) return null;
      if (k === 0) {
        v *= 1.3; // just out of range: a little more pace, the low root is then a loopy ball
        continue;
      }
      // still out of range: loop it over by clearance
      const loop = solveShotByClearance({ from, target, clearance: Math.max(minClear, Math.min(1.8, maxClear - 0.4)), topspin: top, sidespin: side, fine: false });
      if (loop) return loop;
      break;
    }
    if (r.netClearance < minClear) {
      last = r;
      v *= 0.88;
      continue;
    }
    if (r.netClearance > maxClear) {
      last = r;
      v *= 1.1;
      continue;
    }
    return r;
  }
  if (last && last.netClearance >= minClear && last.netClearance <= maxClear + 1) return last;
  if (quick) return null;
  return (
    solveShotByClearance({ from, target, clearance: Math.max(minClear, 0.4) + 0.2, topspin: top, sidespin: side, fine: false }) ||
    solveShotByClearance({ from, target, clearance: 1.2, topspin: 0, fine: false })
  );
}

// The topspin (rpm, from `top` up to `most`) with which a ball of `speed`
// clears the net by minClear on its way to `target`: a hard ball dips in, it
// is not slowed down.
function spinForPace(from, target, speed, top, most, minClear, side = 0) {
  for (let k = 0; k < 4 && top < most; k++) {
    const r = solveLow(from, target, speed, radPerSec(top), side);
    if (r ? r.netClearance >= minClear : top >= 0) return top; // (null: out of range at that pace, no more spin will help; a slice floats past it: less backspin does)
    top = Math.min(most, top + Math.max(300, r ? (minClear - r.netClearance) * 2500 : 0));
  }
  return top;
}

// The most pace (m/s, `speed` at most) with which a ball of that spin clears the net by minClear: down in steps of
// 0.88, as solveAssisted slows one, then three halvings back up, to within 1.5 % (so that a little more swing is a
// little more pace, not a step of 12 %).
function paceForSpin(from, target, speed, top, minClear, side = 0, halvings = 3) {
  let v = speed;
  let over = 0; // the slowest pace that did not clear
  for (let k = 0; k < 6; k++, v *= 0.88) {
    const r = solveLow(from, target, v, radPerSec(top), side);
    if (!r) break; // (out of range already)
    if (r.netClearance < minClear) {
      over = v;
      continue;
    }
    if (!(over > 0)) return v;
    for (let i = 0; i < halvings; i++) {
      const m = 0.5 * (v + over);
      const q = solveLow(from, target, m, radPerSec(top), side);
      if (q && q.netClearance >= minClear) v = m;
      else over = m;
    }
    return v;
  }
  return speed;
}

// A hard slice stays a slice: the least backspin (rpm) a swing past the knee's pace may leave on it, reached over
// `over` m/s of swing past the knee. (It could rise to the flat ball's topspin at once: 73 km/h at -1200 rpm from
// an 8 m/s swing on Easy, 96 km/h at +222 rpm from 9 m/s.)
// (9 of 10 pass: -1000 rpm at least, was -600: that was a flat drive with a little underspin; a little less pace for it)
export const HARD_SLICE = Object.freeze({ least: -1050, over: 3 });

// (audit pass) Your own share of the shot on Easy: from the first match on, a
// good contact (the ball met near the strings, `snap` m from them, a real
// swing, `head` m/s and faster) turns the assisted ball by share[0] ..
// share[1] (the harder the more) of the way to the one your racket really
// sent: its direction, and its spin; `up` x that of its height (the part that
// would cost points for a degree of the wrist). The pace is the swing's, up to `pace` x `own` more for a clean one
// (fourth round: 7 % at most; the share was at most 0.25, from 8 m/s). A
// ball that would then miss is solved to land where it was heading, just
// inside the line; only a really hard swing (`risk` m/s; a novice's never
// is one) sent more than `bold` degrees off straight, that would land within `miss` m outside goes out: an error of yours
// (ownErrs: never against the Beginner, game.js).
export const OWN_SHOT = Object.freeze({ snap: Object.freeze([0.15, 0.35]), head: Object.freeze([6, 14]), share: Object.freeze([0, 0.45]), up: 0.2, pace: 0.15, risk: 15, bold: 16, miss: 0.5, inside: 0.4 });
export function ownShare(snap, hs) {
  const O = OWN_SHOT;
  if (!(hs > O.head[0]) || !(snap < O.snap[1])) return 0;
  const near = clamp01((O.snap[1] - snap) / (O.snap[1] - O.snap[0]));
  return near * lerp(O.share[0], O.share[1], clamp01((hs - O.head[0]) / (O.head[1] - O.head[0])));
}

// (9 of 10 pass) A wild swing, well past a comfortable one, is not safe either from Club up (ownErrs): from
// head[0] m/s of head speed at the contact on it keeps up to `share` of your own shot wherever the strings were, and
// it may go out as a clean one may (OWN_SHOT.miss). Nothing under head[0]: no gentle or normal swing.
export const WILD_SWING = Object.freeze({ head: Object.freeze([16, 26]), share: 0.16 });
export const wildness = (hs) => clamp01((hs - WILD_SWING.head[0]) / (WILD_SWING.head[1] - WILD_SWING.head[0]));

const _own = new THREE.Vector3();
const _spin0 = new THREE.Vector3();

// out (a solved launch) turned toward the physical one (Vp, Wp) by `own`.
function blendOwn(out, from, Vp, Wp, own, hs, zo, top, minClear, maxClear, errs, spread, margin, far) {
  const O = OWN_SHOT;
  const V = out.velocity;
  const sp = V.length() * (top < 0 ? 1 : 1 + O.pace * own); // (a slice: none, a harder one floats long)
  const ph = Math.sqrt(Vp.x * Vp.x + Vp.z * Vp.z);
  if (!(Vp.z * zo > 0.5 * ph) || !(ph > 1)) return; // (it did not go forward: nothing to take from it)
  const va = Math.sqrt(V.x * V.x + V.z * V.z);
  const yaw = Math.atan2(V.x, V.z * zo);
  const pitch = Math.atan2(V.y, va);
  // (its direction as the aim's own is taken: spreadX; the pull of the racket's face then shows, inside the same court)
  const raw = Math.atan2(Vp.x, Vp.z * zo);
  let py = raw;
  if (spread > 0) py = lerp(py, Math.atan2(spreadX(from.x, py, margin) - from.x, Math.abs(out.target.z - from.z)), spread);
  const y2 = far ? yaw : yaw + own * (py - yaw);
  const p2 = pitch + own * O.up * (Math.atan2(Vp.y, ph) - pitch);
  const c = Math.cos(p2);
  _own.set(sp * c * Math.sin(y2), sp * Math.sin(p2), zo * sp * c * Math.cos(y2));
  _spin0.copy(out.spin);
  out.spin.lerp(Wp, own);
  const fl = flyFirstBounce(from, _own, out.spin, _fl);
  const over = fl.landed && fl.netClearance > 0.08 && fl.z * zo > 0.3;
  if (over) {
    const past = Math.max(Math.abs(fl.x) - COURT.singlesHalf, fl.z * zo - COURT.halfLength); // m outside the lines (< 0: inside)
    // (fourth round) out only for an aim far off the court or a really wild swing, not for a clean hard one that would be long
    const bold = far || (hs >= O.risk && (Math.abs(raw) > O.bold * DEG || hs > WILD_SWING.head[1]));
    if (past <= -0.1 || (errs && bold && past > 0.05 && past <= O.miss)) {
      V.copy(_own);
      out.own = own;
      return;
    }
  }
  // it would miss: the same ball, landing where it was heading but inside (aimed far off the court: just over the sideline)
  const M = O.inside;
  const lx = far ? out.target.x : clamp(over ? fl.x : out.target.x + (y2 - yaw) * 20, -COURT.singlesHalf + M, COURT.singlesHalf - M);
  const lz = zo * clamp(over ? fl.z * zo : COURT.halfLength - 2.5, COURT.serviceLine, COURT.halfLength - M);
  _own.set(lx, 0, lz);
  const sol = solveAssisted(from, _own, sp, radPerSec(top), minClear, maxClear);
  if (!sol) {
    out.spin.copy(_spin0); // (the assisted ball as it was)
    return;
  }
  V.copy(sol.velocity);
  out.spin.copy(sol.spin);
  out.target.copy(_own);
  out.own = own;
}

// Is a first bounce (x, z) inside the far singles court (rally) or the box
// (serve) with `margin` to spare?
function landsIn(x, z, zo, box, margin) {
  if (box) return x >= box.xMin + margin && x <= box.xMax - margin && z >= box.zMin + margin && z <= box.zMax - margin;
  return Math.abs(x) <= COURT.singlesHalf - margin && z * zo >= 0.3 && z * zo <= COURT.halfLength - margin;
}

// The serve's spin from your swing (Assisted and Light). The ball leaves
// your toss with no spin, so the spin of the real impact is exactly what the
// racket's brush across the ball gave it: up the back of the ball (the face
// travelling up as it meets it) is topspin, a kick serve; across it, sidespin,
// a slice; straight through, flat. The kind is read from that spin, and the
// assisted serve is solved with a realistic amount of it (a kick clears the
// net higher and comes off slower, a slice curves and skids). rpm.
export const SERVE_SPIN = Object.freeze({
  flatMax: 1100, // less total spin than this: a flat serve (the level's `topspin`)
  kickRatio: 0.9, // topspin at least this x |sidespin|: a kick, else a slice
  kick: Object.freeze({ top: [2200, 3400], side: 0.35, pace: 0.82, minClear: 0.45, most: 3800 }), // side: share of your sidespin kept
  slice: Object.freeze({ side: [1400, 2600], top: 500, pace: 0.9, minClear: 0.3, most: 2400 }),
  // (9 of 10 pass) A faster serve swing is never a slower serve. The brush takes pace off by its angle (rpm of spin for
  // each m/s of head: none at brush[0], the kind's `pace` x at brush[1]), not all at once at flatMax, and a hard one that
  // would clip the net gets more topspin (up to `most` rpm), then only the pace it must lose, not steps of 12 %.
  // (On Easy 20 m/s of head served 127 km/h, 17 m/s 133.)
  brush: Object.freeze([30, 90]),
  flatTop: 2200, // the most topspin (rpm) a flat one gets to clear the net at its pace (Easy: its knee's)
});

// 'flat' | 'kick' | 'slice' from a serve's spin components (rpm).
export function serveKind(topRpm, sideRpm) {
  if (Math.sqrt(topRpm * topRpm + sideRpm * sideRpm) < SERVE_SPIN.flatMax) return 'flat';
  if (topRpm > 0 && topRpm >= SERVE_SPIN.kickRatio * Math.abs(sideRpm)) return 'kick';
  return Math.abs(sideRpm) > 300 ? 'slice' : 'flat';
}

// How much of its pace a serve's brush leaves it (SERVE_SPIN.brush): 1 for a flat one.
function brushPace(topRpm, sideRpm, k) {
  if (!(k > 0)) return 1;
  if (topRpm > 0 && topRpm >= SERVE_SPIN.kickRatio * Math.abs(sideRpm)) return lerp(1, SERVE_SPIN.kick.pace, k);
  return lerp(1, SERVE_SPIN.slice.pace, (k * Math.abs(sideRpm)) / Math.sqrt(topRpm * topRpm + sideRpm * sideRpm));
}
const brushOf = (topRpm, sideRpm, hs) => (hs > 1 ? clamp01((Math.sqrt(topRpm * topRpm + sideRpm * sideRpm) / hs - SERVE_SPIN.brush[0]) / (SERVE_SPIN.brush[1] - SERVE_SPIN.brush[0])) : 0);

// The assisted launch for a human contact.
//   cfg: assistConfig(level); o: {from (ball centre at contact), velocity,
//   spin (the physical result), head (racket velocity at the contact point,
//   world, swing power included), clean (a strings hit where it really
//   was: not a near miss, not converted), serve: null | {server, serveSide,
//   second (the second serve)}, volley (your contact before the bounce,
//   near the net), inSpeed (the ball's speed before the contact, m/s),
//   look (Easy: your head's horizontal forward, the direction's tie-breaker;
//   optional), spread (Easy: 0 .. 1, EASY_SPREAD), bunt (Easy: a touch or a block without a swing), opponentX
//   (Easy: where the opponent stands across the court, x; the bunt goes away from it)}
// Writes and returns out = {velocity, spin, target, physicalSpeed,
// speed, headSpeed, strength, solved (false: kept the physical launch),
// checked (re-solved after the blend), heading ('shot' | 'racket' | 'look' |
// 'none'), shot ('ground' | 'volley' | 'smash' | 'serve' | 'bunt'),
// serveKind ('flat' | 'kick' | 'slice' for a serve, else '')}.
export function assistShot(cfg, o, out = makeAssistOut()) {
  newContact();
  const serve = !!o.serve;
  const easy = !!(cfg.contact && cfg.contact.zone) && !cfg.ownAim; // Easy: swing direction, safe everything (see the header; Assisted's zone keeps your aim: ownAim)
  const bunt = easy && !serve && !!o.bunt; // Easy: a touch without a swing
  const S = cfg.smash;
  const Hv = o.head;
  const hs = Hv.length();
  const from = o.from;
  // which shot: a serve, an overhead (high, swinging level or down), a volley, a groundstroke
  const shot = serve ? 'serve' : bunt ? 'bunt' : S && from.y >= S.minY && hs >= S.minSwing && Hv.y <= 0.25 * hs ? 'smash' : o.volley && cfg.volley ? 'volley' : 'ground';
  const A = serve ? cfg.serve : cfg.aim;
  const sec = serve && o.serve.second && cfg.second ? cfg.second : null; // the second serve's safety (Light)
  // (audit pass) your own share of a well-hit ball (ownShare); from Club up a wild swing's too (WILD_SWING)
  const own = easy && !serve && !bunt ? Math.max(o.own || 0, o.ownErrs === true ? WILD_SWING.share * wildness(hs) : 0) : 0;
  const strength = sec ? sec.strength : A.strength;
  const Vp = o.velocity;
  const Wp = o.spin;
  const zo = from.z > 0 ? -1 : 1; // toward the other half
  out.physicalSpeed = Vp.length();
  out.headSpeed = hs;
  out.strength = strength;
  out.checked = false;
  out.own = 0;
  out.shot = shot;
  out.serveKind = '';
  // (Easy: the open court, away from the opponent: the side it is not on, else cross-court)
  const B = cfg.aim.bunt;
  const openX = easy && B && B.open && Number.isFinite(o.opponentX) ? (Math.abs(o.opponentX) > 0.4 ? -Math.sign(o.opponentX) : from.x < 0 ? 1 : -1) * B.open : NaN;
  if (easy) easyHeading(from, bunt ? ZERO3 : Hv, o.look || null, zo, cfg.aim, _dir, openX);
  else heading(from, Vp, Wp, Hv, o.clean, zo, _dir);
  out.heading = _dir.from;

  // where: the player's heading, as deep as the swing, inside the lines
  const f = clamp01((hs - A.swing[0]) / (A.swing[1] - A.swing[0]));
  // how hard: the swing, between a floor and a cap
  let speed = clamp(swingPace(A, hs), A.pace[0], A.pace[1]);
  const kn = pastKnee(A, hs); // (audit pass) 0 .. 1: how much more than a normal swing
  let depthIn = lerp(A.depth[0], A.depth[1], f);
  let minClear = A.minClear;
  if (kn > 0) {
    depthIn = lerp(depthIn, A.knee.depth, kn);
    minClear = lerp(minClear, A.knee.minClear, kn);
  }
  let maxClear = A.maxClear;
  let bx = NaN; // (the bunt: its x, away from the opponent)
  const margin = sec ? sec.margin : A.margin;
  if (shot === 'volley') {
    // a block keeps some of the incoming pace, and every volley goes deep
    const V = cfg.volley;
    speed = clamp(Math.max(swingPace(A, hs), V.keep * (o.inSpeed || 0)), V.pace[0], V.pace[1]);
    depthIn = lerp(V.depth[0], V.depth[1], Math.max(f, clamp01((speed - V.pace[0]) / (V.pace[1] - V.pace[0]))));
    minClear = V.minClear;
    maxClear = V.maxClear;
  } else if (shot === 'smash') {
    speed = clamp(S.paceBase + S.paceGain * hs, S.pace[0], S.pace[1]);
    depthIn = lerp(S.depth[0], S.depth[1], clamp01((speed - S.pace[0]) / (S.pace[1] - S.pace[0])));
    minClear = S.minClear;
    maxClear = S.maxClear;
  } else if (shot === 'bunt') {
    // away from the opponent (round 5b: a block to the middle came straight back, every time)
    bx = openX;
    speed = B.pace;
    depthIn = B.depth;
    minClear = B.minClear;
  }
  // (closing pass) Easy against an opponent at the net (inside NET_PLAY.z of it): a groundstroke
  // passes it (to the open side, low) or, from a gentle swing, lobs it (high, deep)
  let pass = 0; // 1 a passing shot, 2 a lob
  if (easy && shot === 'ground' && Number.isFinite(o.opponentZ) && Number.isFinite(o.opponentX) && Math.abs(o.opponentZ) < NET_PLAY.z && o.opponentZ * zo > 0) {
    const N = NET_PLAY;
    if (hs < N.lobBelow) {
      pass = 2;
      depthIn = N.lob.depth;
      speed = N.lob.pace;
      minClear = N.lob.minClear;
      maxClear = N.lob.maxClear;
      bx = clamp(-o.opponentX * 0.5, -1.5, 1.5); // over it, away from where it stands
    } else {
      pass = 1;
      const side = Math.abs(o.opponentX) > 0.3 ? -Math.sign(o.opponentX) : from.x < 0 ? 1 : -1;
      bx = side * (COURT.singlesHalf - A.margin);
      depthIn = N.pass.depth;
      maxClear = N.pass.maxClear;
    }
  }
  out.passing = pass;
  const box = serve ? serviceBox(o.serve.server, o.serve.serveSide) : null;
  const zT = zo * ((box ? COURT.serviceLine : COURT.halfLength) - depthIn);
  const t = (zT - from.z) / _dir.z;
  let xT = bx === bx ? bx : from.x + _dir.x * (t > 0 ? t : 0);
  if (box) xT = clamp(xT, box.xMin + margin, box.xMax - margin);
  else xT = clamp(xT, -COURT.singlesHalf + margin, COURT.singlesHalf - margin);
  let far = 0; // how far past EASY_SPREAD.past you aimed, 0 .. 1 (a clean hit from Club up: over the line)
  if (easy && !serve && o.spread > 0 && bx !== bx) {
    xT = lerp(xT, spreadX(from.x, Math.atan2(_dir.x, _dir.z * zo), margin), o.spread);
    if (o.ownErrs === true && o.own > 0 && shot === 'ground') far = clamp01((Math.abs(swingAngle(Hv, zo)) / DEG - EASY_SPREAD.past) / 10) * clamp01((95 - Math.abs(swingAngle(Hv, zo)) / DEG) / 10);
    if (far > 0) xT += Math.sign(xT) * far * (EASY_SPREAD.line + EASY_SPREAD.over);
  }
  _target.set(xT, 0, zT);
  out.target.copy(_target);

  // which spin: the sense the swing gave (low-to-high topspin, high-to-low slice)
  let top;
  let side = 0;
  spinComponents(Vp, Wp, _sc);
  if (serve) {
    // flat, kick or slice: the brush of your swing (SERVE_SPIN)
    const topP = rpm(_sc.topspin);
    const sideP = rpm(_sc.sidespin);
    const kind = serveKind(topP, sideP);
    const brush = brushOf(topP, sideP, hs); // 0 .. 1
    out.serveKind = kind;
    top = A.topspin;
    if (kind === 'kick') {
      const K = SERVE_SPIN.kick;
      top = clamp(topP, K.top[0], K.top[1]);
      side = clamp(sideP * K.side, -1200, 1200);
      minClear = Math.max(minClear, lerp(minClear, K.minClear, brush));
    } else if (kind === 'slice') {
      const L = SERVE_SPIN.slice;
      side = Math.sign(sideP) * clamp(Math.abs(sideP), L.side[0], L.side[1]);
      top = L.top;
      minClear = Math.max(minClear, lerp(minClear, L.minClear, brush));
    }
    speed = Math.max(A.pace[0], speed * brushPace(topP, sideP, brush));
  } else if (shot === 'smash') top = S.topspin;
  else {
    const topP = rpm(_sc.topspin);
    const rise = hs > 1e-6 ? Hv.y / hs : 0;
    let sense = 0;
    if (o.clean && Math.abs(topP) > 300) sense = Math.sign(topP);
    else if (hs > 2) sense = rise > 0.15 ? 1 : rise < -0.2 ? -1 : 0;
    if (sense > 0) top = clamp(o.clean ? Math.abs(topP) : 900 + 1500 * Math.min(1, rise), A.topspin[0], A.topspin[1]);
    else if (sense < 0) top = clamp(o.clean ? topP : -600 + 1000 * Math.max(-1, rise), A.slice[0], A.slice[1]);
    else top = A.flat;
    if (shot === 'volley') top = clamp(top, cfg.volley.spin[0], cfg.volley.spin[1]);
  }

  if (serve) {
    const spun = out.serveKind !== 'flat';
    if (spun) top = lerp(top, Math.max(top, SERVE_SPIN[out.serveKind].most), clamp01((speed - 24) / 10));
    else top = spinForPace(from, _target, speed, kn > 0 ? Math.max(top, lerp(top, 0.7 * A.knee.top, kn)) : top, A.knee ? A.knee.top : SERVE_SPIN.flatTop, minClear);
    speed = paceForSpin(from, _target, speed, top, minClear, radPerSec(side), 5);
  } else if (kn > 0 && !side && shot === 'ground' && !pass && top > 0) {
    // the hard swing's spin: more of it the harder you swing, and as much as keeps its pace in
    top = Math.max(top, lerp(top, 0.7 * A.knee.top, kn));
    top = spinForPace(from, _target, speed, top, A.knee.top, minClear);
  }
  else if (kn > 0 && !side && shot === 'ground' && !pass && top < 0) {
    // a hard slice: driven, flatter the harder (a floating one only gets slower with the swing), a third of the knee's
    // pace; what its backspin will not carry over the net it gives up in pace (HARD_SLICE)
    speed = Math.min(speed, A.paceBase + A.paceGain * A.knee.from + 0.35 * (swingPace(A, hs) - A.paceBase - A.paceGain * A.knee.from));
    top = spinForPace(from, _target, speed, top, lerp(top, Math.max(top, HARD_SLICE.least), clamp01((hs - A.knee.from) / HARD_SLICE.over)), minClear);
  }
  if (A.knee && shot === 'ground' && !pass && top < 0) speed = paceForSpin(from, _target, speed, top, minClear);
  if (pass === 2) top = NET_PLAY.lob.topspin;
  let sol = pass === 2 ? solveShotByClearance({ from, target: _target, clearance: NET_PLAY.lob.clearance, topspin: radPerSec(top), fine: false }) || solveAssisted(from, _target, speed, radPerSec(top), minClear, maxClear, false, 0) : solveAssisted(from, _target, speed, radPerSec(top), minClear, maxClear, false, radPerSec(side));
  if (!sol && easy) {
    // Easy never keeps a physical launch: a high, safe ball to the middle of the court (or the box)
    if (box) _target.set((box.xMin + box.xMax) / 2, 0, (box.zMin + box.zMax) / 2);
    else _target.set(0, 0, zo * (COURT.halfLength - 4.5));
    out.target.copy(_target);
    sol = solveShotByClearance({ from, target: _target, clearance: serve ? 0.6 : 1.5, topspin: radPerSec(serve ? 900 : 1000), fine: false }) || solveShotByClearance({ from, target: _target, clearance: 2.5, topspin: 0, fine: false });
  }
  if (!sol) {
    out.velocity.copy(Vp);
    out.spin.copy(Wp);
    out.solved = false;
    out.speed = out.physicalSpeed;
    return out;
  }
  out.solved = true;
  if (own > 1 - strength && shot === 'ground' && !pass) {
    // (the coach's edge, once it is the larger share, is the plain blend below, as before)
    out.velocity.copy(sol.velocity);
    out.spin.copy(sol.spin);
    blendOwn(out, from, Vp, Wp, own, hs, zo, top, minClear, maxClear, o.ownErrs === true, o.spread || 0, margin, far > 0);
    out.speed = out.velocity.length();
    return out;
  }
  // blend: V = Va + (1 - s)(Vp - Va), the spin likewise
  out.velocity.copy(sol.velocity).lerp(Vp, 1 - strength);
  out.spin.copy(sol.spin).lerp(Wp, 1 - strength);
  const check = sec ? sec.check : A.check;
  const wild = sec ? sec.wild : A.wild;
  if (strength < 1 && (hs <= check || wild)) {
    let fl = flyFirstBounce(from, out.velocity, out.spin, _fl);
    let ok = fl.landed && fl.netClearance > 0.1 && landsIn(fl.x, fl.z, zo, box, 0.2);
    if (!ok && hs > check) {
      // a wild swipe: one tighter blend, then it is what it is
      out.velocity.copy(sol.velocity).lerp(Vp, 1 - wild);
      out.spin.copy(sol.spin).lerp(Wp, 1 - wild);
      out.checked = true;
      ok = true;
    }
    if (!ok) {
      // the physical part would still cost the point: the same shot at the
      // blended pace (a mishit stays a little slower, but goes over)
      // (no slower than 90 % of the first solution: a slower one may not reach)
      const pace = shot === 'volley' ? cfg.volley.pace : shot === 'smash' ? S.pace : A.pace;
      const v2 = clamp(out.velocity.length(), Math.max(pace[0], 0.9 * sol.speed), pace[1]);
      const sol2 = (Math.abs(v2 - sol.speed) > 0.3 && solveAssisted(from, _target, v2, radPerSec(top), minClear, maxClear, true, radPerSec(side))) || sol;
      out.velocity.copy(sol2.velocity);
      out.spin.copy(sol2.spin);
      out.checked = true;
    }
  }
  out.speed = out.velocity.length();
  return out;
}

export function makeAssistOut() {
  return { velocity: new THREE.Vector3(), spin: new THREE.Vector3(), target: new THREE.Vector3(), physicalSpeed: 0, speed: 0, headSpeed: 0, strength: 0, own: 0, solved: false, checked: false, heading: 'none', shot: 'ground', serveKind: '', passing: 0 };
}

// --------------------------------------------------------------------- toss

// The Assisted toss: from the ball in the off hand to an apex above and a
// little in front of the racket-hand shoulder, timed so it falls through the
// comfortable contact point (head + contactAboveHead) about a second after it
// leaves the hand, whatever the hand did.
export const IDEAL_TOSS = Object.freeze({
  shoulderOut: 0.19, // racket shoulder, m to the racket side of the head
  outward: 0.08, // contact a little outside it ...
  inFront: 0.32, // ... and in front (toward the net)
  contactAboveHead: 0.85, // the contact height above the eyes
  apexAboveContact: 0.6, // apex above it: ~0.35 s from the apex down to the contact
  minRise: 0.5,
});

const _ct = new THREE.Vector3();

// Your serve's contact height above your eyes from your measured overhead
// reach (the racket hand's grip above your eyes with the arm straight up,
// Controls › Movement & comfort › Measure me): at the contact the racket leans forward,
// so the strings are ~0.35 m above the hand. 0 (not measured): the default
// (IDEAL_TOSS.contactAboveHead, a 0.5 m reach).
export const REACH_TO_CONTACT = 0.35;
export function contactAboveEyes(reach) {
  return reach > 0 ? clamp(reach + REACH_TO_CONTACT, 0.6, 1.15) : IDEAL_TOSS.contactAboveHead;
}

// The ideal contact point (above and in front of the racket shoulder) for
// idealToss / hangToss: writes and returns out.
export function idealContact(from, head, forward, racketSide, out, contactAboveHead = 0) {
  const T = IDEAL_TOSS;
  const cah = contactAboveHead > 0 ? contactAboveHead : T.contactAboveHead;
  let fx = forward ? forward.x : 0;
  let fz = forward ? forward.z : -1;
  const l = Math.sqrt(fx * fx + fz * fz) || 1;
  fx /= l;
  fz /= l;
  // right of forward: (-fz, 0, fx)
  const out2 = racketSide * (T.shoulderOut + T.outward);
  const base = head || from;
  return out.set(base.x - fz * out2 + fx * T.inFront, (head ? head.y : from.y + 0.5) + cah, base.z + fx * out2 + fz * T.inFront);
}

// from: release point (world); head: head position (world); forward:
// horizontal facing (toward the opponent); racketSide: +1 when the racket
// hand is on the right of `forward`, -1 on the left; contactAboveHead: your
// own (contactAboveEyes), else the default. Writes out (velocity).
export function idealToss(from, head, forward, racketSide, out = new THREE.Vector3(), contactAboveHead = 0) {
  const T = IDEAL_TOSS;
  idealContact(from, head, forward, racketSide, _ct, contactAboveHead);
  const rise = Math.max(T.minRise, _ct.y + T.apexAboveContact - from.y);
  const time = Math.sqrt((2 * rise) / GRAVITY) + Math.sqrt((2 * T.apexAboveContact) / GRAVITY);
  return out.copy(solveToss({ from, to: _ct, time }));
}

// Easy's float spot (ASSIST.easy.hang: aboveEyes, inFront, side) for your
// head and facing: writes and returns out.
export function hangContact(from, head, forward, racketSide, H, out) {
  let fx = forward ? forward.x : 0;
  let fz = forward ? forward.z : -1;
  const l = Math.sqrt(fx * fx + fz * fz) || 1;
  fx /= l;
  fz /= l;
  const o = racketSide * H.side; // right of forward: (-fz, 0, fx)
  const base = head || from;
  return out.set(base.x - fz * o + fx * H.inFront, (head ? head.y : from.y + 0.5) + H.aboveEyes, base.z + fx * o + fz * H.inFront);
}

// Easy's hanging toss (ASSIST.easy.hang): straight up to apexAbove over the
// contact point, arriving there with no horizontal speed left to matter (the
// game stops it at the apex and lets it float down). Writes the launch
// velocity into out and the apex into apexOut. H: the hang table (its own
// spot, in view: hangContact); without one, the ideal toss's spot.
export function hangToss(from, head, forward, racketSide, apexAbove, out, apexOut, contactAboveHead = 0, H = null) {
  if (H && H.inFront !== undefined) hangContact(from, head, forward, racketSide, H, apexOut);
  else idealContact(from, head, forward, racketSide, apexOut, contactAboveHead);
  apexOut.y += apexAbove;
  const rise = Math.max(IDEAL_TOSS.minRise, apexOut.y - from.y);
  const vy = Math.sqrt(2 * GRAVITY * rise);
  const tUp = vy / GRAVITY;
  return out.set((apexOut.x - from.x) / tUp, vy, (apexOut.z - from.z) / tUp);
}
