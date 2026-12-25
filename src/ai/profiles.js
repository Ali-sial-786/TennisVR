// Player profiles: every tunable of the computer player, per level.
//
//   rookie  ~ NTRP 3.0 club beginner-intermediate
//   club    ~ NTRP 4.0-4.5 league player
//   pro     ~ strong college / Challenger
//   legend  ~ ATP top 10
//
// Where the numbers come from (research/animation.md sections 6-7 and
// research/physics.md section 5; [M] there means "coaching value, unverified"):
//   - reaction: ATP first movement ~0.31 s after the opponent's contact,
//     0.14-0.18 s on returns/volleys with a good split step; juniors 0.29-0.36.
//     Returns use 0.8x. A missed / mistimed split step adds noSplitPenalty.
//   - speed/acceleration: ATP sprint 4.2-4.5 m/s, peak lateral accel ~4.8 m/s^2,
//     braking 5-8 m/s^2, club ~3-3.5 m/s and ~3 m/s^2. The game's levels sit a
//     little above the measured averages (top speed is a peak, not a mean; the
//     brief asks ~3.2 m/s rookie .. ~7 m/s legend). `burst` is the explosive
//     first step out of a well-timed split step (burstTime s), never above
//     `decel`, which is the hardest acceleration a player ever produces.
//     Pro / legend accelerate harder since round 2 (7-7.4 m/s^2, burst
//     9-9.5): elite players cover 5 m in about 1.0-1.1 s from a standing
//     start, and with the old 5.6-5.9 m/s^2 a pro reached only ~63% of rally
//     balls landing 3-4 m to its side (docs/dev/reports/physics-realism.md).
//     Round 3: a longer explosive first two steps (burstTime 0.45 s) and
//     peak speeds of 5.4 / 5.9 m/s put pro / legend at ~1.2 / ~1.1 s for
//     5 m (they were ~1.3 s), the time the elite figure above asks for.
//   - reach: a lunge meets a ball up to BODY.maxStretch beyond the
//     comfortable contact point; club and up also play one at full stretch
//     (`reach`, up to BODY.maxReach), once they had time to get the legs
//     out (intercept FULL_T0/T1), at a pressure cost that makes the reply a
//     defensive one or a forced error. `anticipation` reads the percentage
//     reply off the striker's position (a corner: cross-court) and gets
//     moving a little earlier; `angle` shades the recovery toward the wider
//     cross-court reply (tactics.recoveryPosition).
//   - shots: tour FH 117-121 km/h at ~2700 rpm, BH 106-109 km/h ~1800-1950 rpm,
//     club FH 80-100 km/h 1200-1800 rpm; slice 80-110 (pro) / 60-80 (club);
//     serves: ATP 1st 180-220, 2nd 140-170, club 1st 130-160, 2nd 100-125;
//     serve spin flat ~1200, slice ~2200, kick ~3200 rpm. The tables are the
//     NEUTRAL rally ball; returns, defence and stretched shots are slower, so
//     the match averages come out a notch lower (see test/aiMatch.test.js).
//   - tactics: rally ~60-70% cross-court, 15-25% down the line; targets 1-2 m
//     inside the sideline and 1.5-4 m inside the baseline at high level
//     (4-7 m at club level); topspin clearance 0.6-1.5 m (it follows from pace,
//     spin and depth through the real flight model). A neutral rally ball goes
//     to the open court (awayRate) only from a comfortable ball (pressure <
//     awayPressure): changing direction off a ball that pressed you is the
//     classic error. Rally bases (baseDepth) are 1-2 m behind the baseline
//     at club level and above, deeper on clay; a short ball is stepped in to
//     (stepIn) and attacked; a player pushed wide and deep now and then
//     throws up a high defensive lob (defLob). Defensive balls and
//     first-serve returns go mostly cross-court (defendDirs, returnDirs:
//     the long diagonal over the low middle of the net). Off a comfortable
//     neutral ball club and up go for more (`risk`: pace and depth): most
//     tour unforced errors come from there, not from bad execution.
//   - execution error standard deviations (err, serve.*.err) were calibrated by
//     Monte-Carlo (test/aiPlayer.test.js) to neutralErr / inPct: comfortable
//     neutral rally ball rookie ~8.5%, club ~6%, pro ~5%, legend ~4% per
//     shot played safe (round 3; going for more, `risk`, adds 2-4 points);
//     first/second serves in 57.5/95, 59/95, 61.5/94, 63/95%. Pressure
//     (lunging, running, late preparation, awkward height, incoming pace above
//     paceComfort - measured at contact - and going for too much) multiplies
//     them by 1 + pressureGain * pressure, and adds frame mishits. Round 2
//     raised pro / legend from ~1% / 0.5%: their landings scattered less than
//     half as much as measured for advanced players (mean distance to target
//     1.2-1.6 m, Delgado-Garcia et al. 2019) and 82-87% of their points ended
//     in winners against ~33% on the tour (Match Charting Project); the ATP
//     cross-court forehand unforced-error rate is ~10% (Djokovic 7%).
//     Round 3 raised club / pro / legend again (with tour-like coverage
//     the rallies ran long: 9+ shots in ~24% of points, tour ~10%).
//   - round 4 (docs/dev/reports/physics-realism.md, "Round 4: opponent"):
//     * clay slides (`slide`): braking on clay is a slide, the slide is
//       part of the shot (a ball met sliding is played from a low, balanced
//       base) and of the reach; the body draws it (src/character).
//     * points are built (`construct`, shotMaker): off a comfortable ball a
//       pro / legend hits a short cross-court angle now and then, goes to
//       the open court when the opponent is pulled wide, and treats a slow
//       ball landing near the service line as a short one (stepped in to and
//       attacked; on clay only a really slow one: SURFACE_STYLE.weak).
//     * where a shot is MEANT to go is separate from how it scatters: the
//       direction tables (dirs, defendDirs, returnDirs) and the narrower
//       sideMargin are the intention; `errSplit` makes pressure grow the
//       depth and pace errors (long, net) much more than the direction
//       error, so a stretched ball misses long or into the net rather than
//       drifting to the middle (the cross-court share from a corner was
//       ~55% with ~25% landing in the middle; tour 69 / 12).
//     * rally positions: deeper bases (pro / legend 2.0 / 1.9 m) and a
//       planner that dislikes taking a rally ball on the rise (`riseCost`)
//       more than letting it take it back (`holdBase`): rally contact moved
//       back (it was ~0.4 m behind the baseline; tour 1-2 m).
//     * pace a notch up (pro / legend forehand 130 / 135, backhand 112 / 120
//       in the tables; attacks a little less above them, attackSpeed).
//   - round 6 (docs/dev/reports/physics-realism.md, "Round 6"):
//     * errors come from ambition (shotMaker AMBITION: chosen pace, lines,
//       a change of direction, the rise, an attack off a low ball; errSplit
//       .aim spreads the line part sideways) and count as unforced;
//     * a stronger Club (serve and second serve, depth, defence, returns,
//       sensible attacks) for a 65-75 % Pro vs Club ladder;
//     * the Beginner's own errors on the balls that undo beginners (`human`);
//     * between points: `personality` (aiPlayer REACT) and the serve
//       routine's `routine.bounces` (aiPlayer ROUTINE).
//   - the levels are a ladder a player can climb, not real-world NTRP gaps:
//     a beginner is a friendly hitting partner (slow, central, lands ~9 of 10
//     comfortable balls, loses by being slow and predictable), club is
//     steady at moderate pace, pro has pace, depth and placement and makes
//     tour-like errors, legend is a step above pro (wins ~60-70% of points
//     against it). Top speeds sit just above the measured ATP sprint figures;
//     the pace gaps between levels are what decides most points (see
//     docs/dev/reports/ai.md, docs/dev/reports/physics-realism.md).
//   - second serves: a kick's height off the court comes from how steeply it
//     drops in, so from its pace and net clearance, not its spin. At 150-163
//     km/h it cleared the net by 0.3 m and came through at 1.36 m; Pro and
//     Legend now kick it at 130-140 km/h, 4,000-4,300 rpm, about 0.45 m over the
//     net, nearer the service line. (A box is only so long: 0.6 m at 135 km/h
//     from 2.75 m is about the most that still lands in.)
// Units: speeds km/h and spins rpm in the tables (converted where used),
// distances m, times s, angles deg in `err`.
import { SURFACES } from '../core/constants.js';

// The kick serve's spin axis, Pro and Legend (topspin / sidespin / gyro shares
// of the total, right-hander): a real kicker's racket goes up and across, so
// the axis leans back and tilts, and the ball jumps sideways off the court
// (7-8 deg here; with the shared axis, shotMaker.js SERVE_SPIN, 4).
const PRO_KICK = Object.freeze({ kick: Object.freeze([0.84, 0.25, 0.48]) });

const BASE = {
  rookie: {
    label: 'Rookie',
    personality: 'showman', // between points (aiPlayer REACT): calm | fiery | showman
    routine: { bounces: 2 }, // the serve routine's ball bounces (aiPlayer ROUTINE: +-1 per point, a second serve 1-2)
    // --- movement
    reaction: [0.3, 0.05], // s after the opponent's contact (with a split step)
    noSplitPenalty: 0.09, // extra reaction when the split step was missed
    maxSpeed: 4.2, // m/s top speed
    accel: 5.0, // m/s^2 speeding up
    decel: 6.9, // m/s^2 braking (always >= accel and burst)
    burst: 6.5, // m/s^2 explosive first step for burstTime after a well-timed split step
    burstTime: 0.3,
    walkSpeed: 1.25,
    recoverDelay: 0.28, // s after contact before the first recovery step
    followSpeed: 0.35, // speed cap during the follow-through (fraction of maxSpeed)
    recoverSpeed: 0.75, // recovery speed cap (fraction of maxSpeed)
    positioning: 0.65, // 0 = drifts to the centre mark, 1 = recovers to the bisector
    angle: 0, // m from the net where the sharpest cross-court reply crosses the sideline (0: the corners; tactics.recoveryPosition)
    baseDepth: 0.5, // rally base, m behind the baseline
    maxBehind: 2.2, // retreating further behind the baseline for a ball is avoided
    returnDepth: [1.2, 0.3], // first / second serve
    split: { prob: 0.7, sd: 0.08, bias: 0.04 }, // split step: chance, timing scatter, lateness
    setTime: 0.3, // s: arrive this long before contact to be balanced
    runHit: 2.8, // m/s: never plays a ball it would reach only faster than this (brakes in, usually too late)
    runCost: 1, // weight of the planner's dislike of hitting on the run
    reach: 0.45, // m beyond the comfortable contact point it still meets a ball (BODY.maxStretch: a lunge, no full stretch)
    anticipation: 0, // 0..1: reads the percentage reply off the striker before the ball (aiPlayer ANTICIPATION)
    // clay: how this player slides (null: it stops in small steps instead)
    //   decel: m/s^2, the most it brakes on clay (the shoe slides: that is
    //     all the grip there is), replaces `decel` there
    //   hitV: m/s, a ball met while still sliding this fast is played from a
    //     balanced, low base (not on the run) ...
    //   run / press: ... at this share of the planner's run cost / of the
    //     run's pressure on the shot
    //   reach: m added to `reach` (the sliding front foot carries the body
    //     further out at full stretch)
    //   push: s of explosive first step out of a slide (the loaded leg)
    slide: null,
    // --- judgement
    judgeSd: 0.2, // m, misjudging where the ball lands
    leaveMargin: 0.25, // m: plays anything judged less than this out
    // --- intercept preferences
    aggression: 0.1, // taking the ball early / on the rise
    runAround: 0.06, // running around the backhand for a forehand
    bhPenalty: 0.12, // s-equivalent dislike of the backhand
    sliceRate: 0.12, // neutral backhands sliced
    sliceCost: 0.45, // s-equivalent dislike of a slice when nothing calls for one (low or stretched ball)
    lowRunSlice: 0, // ... less for a ball below 0.5 m played on the run (planner cost; 0: none)
    // --- strokes [mean, sd]: speed km/h, spin rpm (negative = backspin)
    shots: {
      forehand: { speed: [76, 7], spin: [1150, 250] },
      backhand: { speed: [68, 6], spin: [880, 200] },
      slice: { speed: [58, 5], spin: [-700, 180] },
      volley: { speed: [54, 7], spin: [-450, 150] },
      overhead: { speed: [86, 9], spin: [350, 150] },
      lob: { speed: [52, 5], spin: [700, 250] },
      drop: { speed: [40, 4], spin: [-1100, 250] },
    },
    // --- tactics
    depth: [4.0, 7.0], // neutral target, m inside the opponent's baseline
    sideMargin: [1.9, 2.8], // wide targets, m inside the sideline
    dirs: [0.32, 0.05, 0.63], // neutral [cross, down the line, middle]
    defendDirs: null, // ... of a defensive ball / defensive lob (null: shotMaker's DIRS_DEFEND)
    returnDirs: null, // ... of a first-serve return (null: DIRS_RETURN1)
    attackDirs: null, // ... of an attacking ball (null: DIRS_ATTACK)
    awayRate: 0.05, // hits to the open court when the opponent is off-centre
    awayPressure: 99, // ... in a neutral rally only from a ball under less pressure than this (99: any ball)
    risk: 0, // 0..1: goes for more pace and depth off a comfortable neutral ball (shotMaker RISK)
    attackDepth: 5.6, // incoming bounce this far inside the baseline = a short ball to attack
    sitterRate: 0.35, // x aggression: chance of attacking a comfortable ball inside the court that is not short
    stepIn: 0, // s per m: how much the planner dislikes letting a short ball come back behind the baseline
    riseCost: 0.3, // s x (1 - aggression): the planner's dislike of taking a rally ball on the rise
    holdBase: 0.12, // s per m x aggression: its dislike of letting a ball take it back behind the baseline
    construct: null, // building the point off comfortable balls: angles, the open court, weak replies attacked (shotMaker; null: never)
    attackSpeed: 1.08,
    attackMargin: [1.2, 1.9],
    attackLand: [0.7, 2.4], // attacking ball's target, m inside the opponent's baseline
    defendSpeed: 0.8, // pace of a defensive ball (x the neutral table; less when stretched)
    defendShort: 0, // m shorter a defensive ball lands when reached at a full lunge
    approachDepth: 6.5, // an incoming ball bouncing this far inside the baseline can be approached on ...
    approachSpeed: 0.9, // ... (approach shot pace x) ...
    netDepth: 3.2, // ... then the net position, m from the net
    netRush: 0, // chance of approaching such a ball
    serveVolley: 0, // chance of serving and volleying on a first serve
    dropRate: 0, // drop shot chance from inside the court ...
    dropBehind: 2.0, // ... against an opponent this far behind the baseline
    lobRate: 0.35, // against a net player
    defLob: 0, // a defensive lob when pushed wide and deep (chance)
    paceComfort: 50, // km/h of the ball AT CONTACT before its pace becomes pressure
    // --- execution error (1 sd in neutral conditions)
    err: { dir: 3.25, elev: 1.45, speed: 0.075, spin: 0.14 },
    neutralErr: 0.085, // calibration target: per-shot error on a comfortable neutral ball
    pressureGain: 0.8,
    errSplit: null, // {dir, elev, speed}: x pressureGain for each (null: all the same)
    mishit: 0.025, // chance of a frame / off-centre hit (x (1 + 1.5 pressure))
    // the balls that undo a beginner (aiPlayer._humanError; null above the
    // Beginner), round 6: against a gentle player who pushes every ball back
    // it never missed a soft one (a pusher won 46 % of points). Chance per
    // hit p of:
    //   short: a ball bouncing >= depth m inside the baseline, met below y m,
    //     netted (elev deg down, speed x)
    //   floater: slower than kmh at contact, met above y m: sailed long
    //     (elev deg up, speed x)
    //   sitter: slower than kmh, bouncing >= depth m inside, met between y:
    //     half overhit long (as a floater), half off the frame
    //   slow: reacts `delay` s later to a ball judged to bounce >= depth m
    //     inside the baseline or >= wide m to its side (no burst)
    //   impatience: the chances grow with the rally (a beginner loses
    //     patience against a player who sends everything back)
    human: {
      soft: 70, // km/h: a floater or a sitter is a softly struck ball (a heavy topspin ball that only sits up off the bounce is not)
      short: { depth: 5.0, y: 0.6, p: 0.03, elev: 5, speed: 0.92 },
      floater: { kmh: 45, y: 1.3, p: 0.06, elev: 3.5, speed: 1.12 },
      sitter: { kmh: 40, depth: 3.0, y: [0.75, 1.3], p: 0.03 },
      slow: { depth: 5.5, wide: 2.6, delay: 0.02 },
      impatience: { from: 4, per: 0.5 }, // x (1 + per) for each own rally hit beyond `from`
    },
    // --- serve
    serve: {
      contactY: 2.6,
      stanceX: 0.5, // m from the centre mark
      pause: [1.6, 3.0],
      first: {
        inPct: 0.575, // calibration target (Monte-Carlo, test/aiPlayer.test.js)
        types: { flat: 0.8, slice: 0.2 },
        speed: { flat: [112, 6], slice: [102, 6] },
        spin: { flat: 800, slice: 1300 },
        depth: [0.7, 1.7], // m inside the service line
        side: [0.7, 1.3], // m inside the box's side lines
        dirs: [0.22, 0.6, 0.18], // [T, body, wide]: rookies mostly serve at the middle of the box
        minClear: 0.06,
        err: { dir: 3.25, elev: 1.63, speed: 0.062, spin: 0.15 },
      },
      second: {
        inPct: 0.95,
        types: { kick: 0.25, slice: 0.75 },
        speed: { kick: [90, 5], slice: [94, 5] },
        spin: { kick: 1600, slice: 1200 },
        depth: [1.3, 2.4],
        side: [0.9, 1.5],
        dirs: [0.3, 0.5, 0.2],
        minClear: 0.4,
        err: { dir: 1.75, elev: 0.88, speed: 0.035, spin: 0.15 },
      },
    },
  },

  club: {
    label: 'Club',
    personality: 'calm',
    routine: { bounces: 3 },
    reaction: [0.27, 0.04],
    noSplitPenalty: 0.09,
    maxSpeed: 5.0,
    accel: 5.8,
    decel: 7.5,
    burst: 7.5,
    burstTime: 0.3,
    walkSpeed: 1.3,
    recoverDelay: 0.25,
    followSpeed: 0.38,
    recoverSpeed: 0.9,
    positioning: 0.88,
    angle: 7.5,
    baseDepth: 1.6,
    maxBehind: 2.6,
    returnDepth: [2.0, 0.45],
    split: { prob: 0.85, sd: 0.06, bias: 0.02 },
    setTime: 0.33,
    runHit: 99,
    runCost: 1.5,
    reach: 0.68,
    anticipation: 0.55,
    slide: { decel: 6.6, hitV: 2.0, run: 0.45, press: 0.5, reach: 0.05, push: 0.2 },
    judgeSd: 0.12,
    leaveMargin: 0.1,
    aggression: 0.28,
    runAround: 0.14,
    bhPenalty: 0.09,
    sliceRate: 0.12,
    sliceCost: 0.45,
    lowRunSlice: 0.3,
    shots: {
      forehand: { speed: [98, 8], spin: [1700, 300] },
      backhand: { speed: [88, 8], spin: [1350, 250] },
      slice: { speed: [72, 7], spin: [-1000, 250] },
      volley: { speed: [70, 8], spin: [-600, 200] },
      overhead: { speed: [110, 10], spin: [450, 180] },
      lob: { speed: [62, 6], spin: [1100, 300] },
      drop: { speed: [44, 4], spin: [-1500, 300] },
    },
    depth: [2.6, 4.8],
    sideMargin: [1.5, 2.3],
    dirs: [0.72, 0.14, 0.14],
    defendDirs: [0.8, 0.04, 0.16],
    returnDirs: [0.64, 0.1, 0.26],
    awayRate: 0.25,
    awayPressure: 0.3,
    attackDepth: 5.2,
    sitterRate: 0.2,
    risk: 0.35,
    stepIn: 0.2,
    riseCost: 0.3,
    holdBase: 0.12,
    construct: { press: 0.45, angle: 0.06, angleIn: 0.5, angleShort: 0.8, openX: 2.6, openBehind: 1.5, open: 0.2, weakKmh: 0.75, weakDepth: 0.8, defendMargin: 1.9 },
    attackSpeed: 1.1,
    attackMargin: [1.1, 1.7],
    attackLand: [1.2, 3.0],
    defendSpeed: 0.85,
    defendShort: 1.2,
    approachDepth: 5.0,
    approachSpeed: 1.0,
    netDepth: 3.0,
    netRush: 0.07, // (closing pass: was 0.03; the CPU almost never came in, docs/dev/reports/playability.md)
    serveVolley: 0,
    dropRate: 0.04,
    dropBehind: 1.0,
    lobRate: 0.3,
    defLob: 0.07,
    paceComfort: 68,
    err: { dir: 2.2, elev: 1.15, speed: 0.048, spin: 0.11 },
    neutralErr: 0.055,
    pressureGain: 0.76,
    errSplit: { dir: 0.4, elev: 1.3, speed: 1.3, aim: 1.0 },
    mishit: 0.02,
    serve: {
      contactY: 2.65,
      stanceX: 0.6,
      pause: [1.4, 2.6],
      first: {
        inPct: 0.62,
        types: { flat: 0.65, slice: 0.35 },
        speed: { flat: [150, 7], slice: [137, 6] },
        spin: { flat: 1000, slice: 1800 },
        depth: [0.45, 1.35],
        side: [0.4, 0.95],
        dirs: [0.45, 0.17, 0.38],
        minClear: 0.06,
        err: { dir: 1.9, elev: 0.95, speed: 0.036, spin: 0.12 },
      },
      second: {
        inPct: 0.95,
        types: { kick: 0.5, slice: 0.5 },
        speed: { kick: [120, 5], slice: [122, 5] },
        spin: { kick: 2800, slice: 1900 },
        depth: [0.9, 1.9],
        side: [0.8, 1.35],
        dirs: [0.32, 0.45, 0.23],
        minClear: 0.34,
        err: { dir: 1.56, elev: 0.78, speed: 0.03, spin: 0.12 },
      },
    },
  },

  pro: {
    label: 'Pro',
    personality: 'fiery',
    routine: { bounces: 4 },
    reaction: [0.26, 0.035],
    noSplitPenalty: 0.08,
    maxSpeed: 5.4,
    accel: 7.0,
    decel: 9.5,
    burst: 9.5,
    burstTime: 0.45,
    walkSpeed: 1.3,
    recoverDelay: 0.2,
    followSpeed: 0.4,
    recoverSpeed: 0.92,
    positioning: 0.95,
    angle: 6.4,
    baseDepth: 2.0,
    maxBehind: 3.0,
    returnDepth: [1.6, 0.6],
    split: { prob: 0.95, sd: 0.04, bias: 0.01 },
    setTime: 0.35,
    runHit: 99,
    runCost: 1.5,
    reach: 0.82,
    anticipation: 0.6,
    slide: { decel: 7.2, hitV: 2.6, run: 0.3, press: 0.35, reach: 0.08, push: 0.25 },
    judgeSd: 0.07,
    leaveMargin: 0.05,
    aggression: 0.5,
    runAround: 0.3,
    bhPenalty: 0.05,
    sliceRate: 0.09,
    sliceCost: 0.66,
    sliceWish: 0.9, // a neutral backhand it has chosen to slice (sliceRate): the wish beats the cost, so it does (default 0.45: only a low or stretched ball was ever sliced, 4 % of the backhands against a person)
    lowRunSlice: 0.1,
    shots: {
      forehand: { speed: [140, 9], spin: [2850, 350] },
      backhand: { speed: [118, 8], spin: [2000, 300] },
      slice: { speed: [84, 8], spin: [-1300, 300] },
      volley: { speed: [82, 9], spin: [-800, 250] },
      overhead: { speed: [128, 12], spin: [550, 200] },
      lob: { speed: [70, 6], spin: [1800, 400] },
      drop: { speed: [48, 4], spin: [-2000, 350] },
    },
    depth: [2.4, 4.8],
    sideMargin: [1.1, 1.9],
    dirs: [0.8, 0.14, 0.06],
    defendDirs: [0.84, 0.04, 0.12],
    returnDirs: [0.72, 0.12, 0.16],
    attackDirs: [0.6, 0.3, 0.1],
    awayRate: 0.15,
    awayPressure: 0.3,
    attackDepth: 5.0,
    sitterRate: 0.2,
    risk: 0.55,
    stepIn: 0.4,
    riseCost: 0.7,
    holdBase: 0.04,
    construct: { press: 0.55, angle: 0.3, angleIn: 0.45, angleShort: 1.0, openX: 2.4, openBehind: 2.0, open: 0.3, weakKmh: 0.8, weakDepth: 1.2, defendMargin: 1.2 },
    attackSpeed: 1.09,
    attackMargin: [0.95, 1.6],
    attackLand: [1.2, 3.0],
    defendSpeed: 1.0,
    defendShort: 1.5,
    approachDepth: 5.2, // (closing fixes: 5.2, closing pass 4.8, round 9 5.0: only off a shorter ball, closer in)
    approachSpeed: 0.95, // (closing fixes: was 1.05: a controlled approach, time to get in)
    netDepth: 2.6, // (closing fixes: was 2.9: a proper volley position)
    netRush: 0.32, // (closing fixes: 0.32, closing pass 0.25, round 9 0.16: followed in only behind a good approach, aiPlayer.js APPROACH_OK)
    serveVolley: 0.2, // (closing fixes: 0.2, closing pass 0.08, round 9 0.05)
    dropRate: 0.12,
    dropBehind: 0.7,
    lobRate: 0.28,
    defLob: 0.1,
    paceComfort: 66,
    err: { dir: 1.6, elev: 0.98, speed: 0.035, spin: 0.09 },
    neutralErr: 0.05,
    pressureGain: 0.72,
    errSplit: { dir: 0.4, elev: 1.4, speed: 1.4, aim: 1.0 },
    mishit: 0.012,
    serve: {
      contactY: 2.72,
      stanceX: 0.6,
      pause: [1.3, 2.4],
      first: {
        inPct: 0.615,
        types: { flat: 0.6, slice: 0.4 },
        speed: { flat: [190, 6], slice: [174, 6] },
        spin: { flat: 1200, slice: 2200 }, // (against a person: PERSON_SERVE)
        depth: [0.45, 1.3],
        side: [0.35, 0.85],
        dirs: [0.45, 0.15, 0.4],
        minClear: 0.06,
        err: { dir: 1.32, elev: 0.69, speed: 0.033, spin: 0.1 },
      },
      second: {
        inPct: 0.94,
        types: { kick: 0.75, slice: 0.25 },
        speed: { kick: [134, 5], slice: [142, 6] },
        spin: { kick: 4000, slice: 2400 },
        axis: PRO_KICK,
        depth: [0.8, 1.6],
        side: [0.7, 1.2],
        dirs: [0.37, 0.4, 0.23],
        minClear: 0.38,
        err: { dir: 1.33, elev: 0.62, speed: 0.028, spin: 0.1 },
      },
    },
  },

  legend: {
    label: 'Legend',
    personality: 'calm',
    routine: { bounces: 3 },
    reaction: [0.24, 0.03],
    noSplitPenalty: 0.07,
    maxSpeed: 5.9,
    accel: 7.4,
    decel: 10.5,
    burst: 10.5,
    burstTime: 0.45,
    walkSpeed: 1.3,
    recoverDelay: 0.18,
    followSpeed: 0.42,
    recoverSpeed: 0.95,
    positioning: 1.0,
    angle: 6.4,
    baseDepth: 1.9,
    maxBehind: 3.0,
    returnDepth: [1.8, 0.5],
    split: { prob: 1, sd: 0.025, bias: 0 },
    setTime: 0.37,
    runHit: 99,
    runCost: 1.5,
    reach: 0.88,
    anticipation: 0.9,
    slide: { decel: 7.6, hitV: 2.8, run: 0.25, press: 0.3, reach: 0.08, push: 0.25 },
    judgeSd: 0.04,
    leaveMargin: 0.03,
    aggression: 0.65,
    runAround: 0.4,
    bhPenalty: 0.03,
    sliceRate: 0.09,
    sliceCost: 0.68,
    sliceWish: 0.92, // (see pro)
    lowRunSlice: 0.1,
    shots: {
      forehand: { speed: [147, 9], spin: [3050, 400] },
      backhand: { speed: [126, 9], spin: [2150, 300] },
      slice: { speed: [90, 8], spin: [-1500, 300] },
      volley: { speed: [90, 10], spin: [-900, 250] },
      overhead: { speed: [140, 12], spin: [650, 200] },
      lob: { speed: [74, 6], spin: [2400, 400] },
      drop: { speed: [50, 4], spin: [-2300, 350] },
    },
    depth: [2.0, 4.2],
    sideMargin: [1.2, 2.0],
    dirs: [0.78, 0.16, 0.06],
    defendDirs: [0.84, 0.04, 0.12],
    returnDirs: [0.72, 0.12, 0.16],
    attackDirs: [0.6, 0.3, 0.1],
    awayRate: 0.2,
    awayPressure: 0.3,
    attackDepth: 4.8,
    sitterRate: 0.2,
    risk: 0.4,
    stepIn: 0.45,
    riseCost: 0.7,
    holdBase: 0.04,
    construct: { press: 0.6, angle: 0.32, angleIn: 0.5, angleShort: 1.0, openX: 2.3, openBehind: 2.2, open: 0.3, weakKmh: 0.8, weakDepth: 1.4, defendMargin: 1.2 },
    attackSpeed: 1.08,
    attackMargin: [1.0, 1.6],
    attackLand: [1.2, 2.8],
    defendSpeed: 1.0,
    defendShort: 1.5,
    approachDepth: 5.0, // (closing fixes: 5.0, closing pass 4.6, round 9 4.8)
    approachSpeed: 0.95, // (closing fixes: was 1.05)
    netDepth: 2.5, // (closing fixes: was 2.8)
    netRush: 0.38, // (closing pass: was 0.24)
    serveVolley: 0.2, // (closing fixes: 0.2, closing pass 0.1, round 9 0.07)
    dropRate: 0.14,
    dropBehind: 0.6,
    lobRate: 0.28,
    defLob: 0.1,
    paceComfort: 78,
    err: { dir: 1.25, elev: 0.79, speed: 0.031, spin: 0.08 },
    neutralErr: 0.03,
    pressureGain: 0.68,
    errSplit: { dir: 0.4, elev: 1.6, speed: 1.6, aim: 0.5 },
    mishit: 0.005,
    serve: {
      contactY: 2.8,
      stanceX: 0.55,
      pause: [1.3, 2.4],
      first: {
        inPct: 0.63,
        types: { flat: 0.6, slice: 0.4 },
        speed: { flat: [203, 6], slice: [186, 6] },
        spin: { flat: 1300, slice: 2400 }, // (against a person: PERSON_SERVE)
        depth: [0.4, 1.2],
        side: [0.4, 0.85],
        dirs: [0.48, 0.12, 0.4],
        minClear: 0.06,
        err: { dir: 1.4, elev: 0.73, speed: 0.032, spin: 0.08 },
      },
      second: {
        inPct: 0.95,
        types: { kick: 0.8, slice: 0.2 },
        speed: { kick: [140, 5], slice: [150, 6] },
        spin: { kick: 4300, slice: 2600 },
        axis: PRO_KICK,
        depth: [0.75, 1.5],
        side: [0.6, 1.1],
        dirs: [0.4, 0.37, 0.23],
        minClear: 0.38,
        err: { dir: 1.19, elev: 0.56, speed: 0.025, spin: 0.08 },
      },
    },
  },
};

// How each court changes the way people play (on top of the ball physics,
// which the simulator already handles): deeper positions and more margin on
// slow, high-bouncing clay; flatter, lower, more net play on grass. `slide`:
// whether players slide into the ball (prof.slide); `weak` scales the pace
// below which a reply counts as weak (prof.construct.weakKmh): every ball
// sits up slow off clay, so only a really slow one there is a weak ball (with
// the hard-court threshold, clay points turned into attack-the-slow-ball
// exchanges and played faster than grass).
export const SURFACE_STYLE = Object.freeze({
  hard: Object.freeze({ baseDepth: 0, returnDepth: 0, maxBehind: 0, speed: 1, spin: 1, sliceRate: 1, netRush: 1, serveVolley: 1, dropRate: 1, slide: 0, weak: 1 }),
  clay: Object.freeze({ baseDepth: 0.9, returnDepth: 0.7, maxBehind: 1.2, speed: 0.94, spin: 1.15, sliceRate: 0.9, netRush: 0.6, serveVolley: 0.3, dropRate: 1.8, slide: 1, weak: 0.6 }),
  grass: Object.freeze({ baseDepth: -0.3, returnDepth: -0.4, maxBehind: -0.4, speed: 1.0, spin: 0.9, sliceRate: 1.7, netRush: 1.4, serveVolley: 3, dropRate: 0.7, slide: 0, weak: 1 }),
});

// The rally-practice partner: same legs, but feeds a steady, friendly ball.
export const COOPERATIVE = Object.freeze({
  speed: [74, 4], // km/h
  spin: [1400, 150], // rpm topspin
  errScale: 0.22, // of the profile's execution error
  pressureGain: 0.3,
  inFront: 1.25, // aim the ball this far in front of the partner ...
  toForehand: 0.65, // ... and this far to their forehand side
  height: 0.95, // at this height
  margin: 1.0, // keep the bounce at least this far inside the lines
  playOut: 0.6, // keeps playing balls judged up to this far out
});

// The Beginner against a person who plays with help (Play style Assisted or
// Light, src/game/assist.js): a hitting partner who still plays the point.
// Every rally ball is solved through the real flight model (the cooperative
// zone solve, keeping a friendly pace) to come through a strike zone in front
// of you and to your forehand, knee to chest high, with big margins; its
// serves are slow and land in the middle of the box on the line to your
// forehand. Its legs and judgement are the Beginner's own and so is its
// execution error, scaled down (it aims with care): with the full error a
// third of its balls missed your forehand by more than 1 m (3.25 deg at
// 24 m is 1.4 m), and a larger error did not win you more points (its extra
// misses were offset by balls you could not reach). It misses when your ball
// moves it around or comes fast. The game turns this on only for a human
// against the Beginner with help on: AI-vs-AI play never uses it
// (test/aiMatch.test.js, aiBehaviour.test.js), nor do Club and above.
// Measured in docs/dev/reports/assist.md.
export const FEEDING = Object.freeze({
  speed: [64, 4], // km/h launch (about 40-50 km/h at the bounce)
  spin: [1000, 150], // rpm topspin
  inFront: 1.0, // the zone: this far in front of you ...
  toForehand: 0.6, // ... this far to your forehand side ...
  height: 0.95, // ... at this height (between knee and chest)
  margin: 1.1, // the bounce at least this far inside the lines
  minClear: 0.6, // net clearance of a feed
  // the first `hits` rally balls of a point (the rally's shots 2-5) are the
  // cooperative feed: its frame mis-hits x `mishit`, its own errors on the
  // balls that undo beginners (BASE.rookie.human) x `human`. Round 6 review:
  // 6.1 % of those balls were errors against the standard novice on Easy,
  // 3.8 % of them off the frame and 0.5 % its own; the own errors are what
  // end a pusher's rallies (its soft floaters), so they stay
  calm: Object.freeze({ hits: 2, mishit: 0.4, human: 1 }),
  errScale: 0.45, // of the Beginner's execution error: it aims with care (its misses come under pressure, and on the balls that undo beginners: BASE.rookie.human)
  // (audit pass) a person who aims for himself misses more, so a Beginner that sends nearly everything
  // back was the hardest opponent on Assisted (a novice won 37 % against it, 51 % against Club), and a
  // club player went from 75 % there to 12 % on Light: per Play style, on every rally ball at least this chance of its own beginner's error (netted or long: BASE.rookie.human). Easy: none
  // (9 of 10 pass: a little, for the softer ball a gentle swing now sends: assist.js ASSIST.easy.aim.pace)
  // (easeMiss: [deg, x speed], what such a miss does to its soft ball: into the net / long)
  ease: Object.freeze({ easy: 0.16, full: 0.18, light: 0.21 }),
  steady: 0.2, // (feel pass) on Light, where nothing carries you to the ball: x its error, rally (and serve: sideways) (half its balls passed out of your reach)
  calmEase: 0.5, // (x that on the calm ones)
  easeMiss: Object.freeze({ net: Object.freeze([-6, 0.92]), long: Object.freeze([8, 1.35]) }),
  serve: {
    speed: [[77, 4], [73, 3]], // km/h, first / second serve (the slow end of 70-95: more time to return it)
    spin: 900, // rpm, mostly topspin: it dips into the box
    depth: [1.6, 2.4], // bounce m inside the service line (the middle of the box)
    margin: 0.8, // at least this far inside the box's side lines
    minClear: 0.45,
  },
  // (audit pass) On Assisted, whose Auto-move puts you there too: a little slower than `serve`; (feel pass) slower
  // again and nearer to you, with the return's bigger zone (coach.js COACH.start): a novice was aced on 10-14 % of
  // the points, now 3 %. Not slower still: test/assistPlay.test.js keeps Assisted's serve at 65-95 km/h.
  assistedServe: Object.freeze({
    speed: Object.freeze([Object.freeze([69, 1.5]), Object.freeze([68, 1.5])]),
    toForehand: 0.4,
    inFront: 0.3,
  }),
  // (feel pass) On Light, where you stand still behind the baseline: deeper in the box and a little quicker, so it
  // still comes up to you (the slow one reached you at 0.35 m, a metre to the side: out of reach), nearer to you.
  lightServe: Object.freeze({
    speed: Object.freeze([Object.freeze([78, 3]), Object.freeze([74, 3])]),
    toForehand: 0.4,
    inFront: 0.4,
    depth: Object.freeze([0.7, 1.3]),
  }),
  // On the Easy play style (round 5, docs/dev/reports/easy-mode.md): the
  // serve slower still, and on the line to your comfortable zone (the ball
  // ~0.55 m to your forehand side, a little in front: where Easy's
  // Auto-move puts you for it), so a first-timer's return has time.
  easyServe: {
    speed: [[62, 3], [60, 3]],
    toForehand: 0.55,
    inFront: 0.45,
  },
});

// (feel pass) An opponent easing off for a player who is losing (the coach's `relief`, src/game/coach.js; the
// game sets it: AIPlayer.setRelief). At 1: Club and up play `speed` less pace and leave `aim` of their
// placement away from you (the middle of their range instead), and miss more (`err` more of their execution error); the Beginner makes at least `miss` of its own errors.
// Legs, reach, reactions and judgement are untouched.
// (9 of 10 pass) Below 0, to -1 (Club on Assisted against a player who wins nearly every point: COACH.relief.full): it
// digs in: `digErr` less of its execution error, `digSpeed` more pace.
export const RELIEF = Object.freeze({ speed: 0.2, aim: 0.8, err: 0.7, miss: 0.8, digErr: 0.35, digSpeed: 0.1 });

// (closing pass, docs/dev/reports/playability.md "Closing pass: the ladder")
// Club and up against a person on the Easy play style. On Easy every one of
// your contacts lands in, deep and safe, and Auto-move takes you to the ball,
// so with their own error rates Club, Pro and Legend all lost about 2 points
// in 3 to a novice: their misses on that safe ball were the points, and the
// ladder was flat above the Beginner. Here a better player wins points the way
// better players do: it misses that ball less (`err` x its execution error
// and its serve's: more first serves in, `mishit` x its frame mishits), hits
// harder and deeper (`speed` x its shot pace, `deep` m deeper), and goes for
// the open court and the angle more (`away`, `angle`; `wide` m: further
// inside the sidelines). Coming in behind a short ball is its own level's
// (netRush, raised in the closing pass for everyone). Auto-move's reach does
// the rest (humanShell.js BLINK_REACH): a fast, wide ball can be out of it.
// Measured after the audit pass (below): the novice wins ~43 / 36 / 27 %
// against Club / Pro / Legend.
// Each entry edits the level's profile copy (resolveProfile's style hook,
// after a tournament style's): the game sets it (game.js _applyFeeding,
// AIPlayer.setVsEasy) for a human on Easy in a match against Club and up
// only: never the Beginner, another Play style or AI-vs-AI play.
//
// The contest pass (docs/dev/STATUS.md "The contest on Easy"): a player past
// the novice still won 85-98 % against every level: he reached every ball
// (humanShell.js EASY_REACH now is a person's run) and the opponent sent it
// back to the middle until it missed. Club and up now play to win the point:
// nearer the lines (`wide` < 0), more often to the open court once you are
// pulled out of the middle (`open`, `openX`: from |x| that much nearer the
// middle), more attacks of a comfortable ball (`sitter`, `attack` m nearer
// the lines) and more pace and depth when they have time (`risk`); Club swings
// harder (audit pass, when your own hard swing became a harder ball: 1.42 x; its rally balls 76 / 110 / 134
// km/h at p10 / p50 / p90 stay under Pro's 82 / 127 / 154), Pro and Legend as their own level or a little more.
// Their legs, reach and reactions are the level's own, untouched.
// (9 of 10 pass) Auto-move now blinks at most once a point and lets a ball go that is too far (humanShell.js
// AUTO_MOVE_HYBRID.blinkMax, letGo): the opponents aim a little further inside the lines (`wide`) and miss a little more
// (`err`; were 0.83 / 0.87 / 0.62), so that costs a novice nothing.
export const EASY_LADDER = Object.freeze({
  club: Object.freeze({ err: 0.95, mishit: 0.9, speed: 1.42, deep: 0, away: 0.6, angle: 0.3, wide: 0.1, open: 0.7, openX: -0.8, risk: 0.55, sitter: 0, attack: -0.3 }),
  pro: Object.freeze({ err: 0.96, mishit: 0.35, speed: 1.04, deep: 0.8, away: -0.1, angle: 0, wide: 0.35, open: 0, openX: 0, risk: 0.55, sitter: 0.3, attack: 0 }),
  legend: Object.freeze({ err: 0.75, mishit: 0.5, speed: 1.05, deep: 1.2, away: 0, angle: 0, wide: 0.35, open: 0, openX: 0, risk: 0.6, sitter: 0, attack: 0 }),
});
function easyEdit(L) {
  return (p) => {
    for (const k of ['dir', 'elev', 'speed', 'spin']) {
      p.err[k] *= L.err;
      p.serve.first.err[k] *= L.err;
      p.serve.second.err[k] *= L.err;
    }
    p.mishit *= L.mishit;
    for (const k of Object.keys(p.shots)) if (k !== 'drop' && k !== 'lob') p.shots[k].speed[0] *= L.speed;
    p.depth = p.depth.map((d) => Math.max(1.2, d - L.deep));
    p.awayRate = Math.max(0, Math.min(0.9, p.awayRate + L.away));
    if (p.construct) {
      p.construct.angle = Math.max(0, Math.min(0.8, p.construct.angle + L.angle));
      p.construct.open = Math.max(0, Math.min(0.9, p.construct.open + L.open));
      p.construct.openX += L.openX;
    }
    p.sideMargin = p.sideMargin.map((m) => Math.max(0.8, m + L.wide));
    p.attackMargin = p.attackMargin.map((m) => Math.max(0.8, m + L.attack));
    p.risk += L.risk;
    p.sitterRate += L.sitter;
  };
}
export const EASY_OPPONENT = Object.freeze({ club: easyEdit(EASY_LADDER.club), pro: easyEdit(EASY_LADDER.pro), legend: easyEdit(EASY_LADDER.legend) });
// (9 of 10 pass) The same against a person on Assisted, where the capped blink is the contest for a good player (he
// won 96 points of 96 against Club while it carried him to everything): only what a weaker player lost by it is given back.
export const ASSISTED_LADDER = Object.freeze({
  club: Object.freeze({ err: 1.02, mishit: 1, speed: 0.98, deep: 0, away: 0, angle: 0, wide: 0.2, open: 0, openX: 0, risk: 0, sitter: 0, attack: 0.2 }),
  pro: Object.freeze({ err: 1.45, mishit: 1, speed: 0.92, deep: 0, away: -0.1, angle: 0, wide: 0.7, open: 0, openX: 0, risk: 0, sitter: 0, attack: 0.3 }),
  legend: Object.freeze({ err: 1.45, mishit: 1, speed: 0.88, deep: 0, away: -0.1, angle: 0, wide: 0.5, open: 0, openX: 0, risk: 0, sitter: 0, attack: 0.3 }),
});
export const ASSISTED_OPPONENT = Object.freeze({ club: easyEdit(ASSISTED_LADDER.club), pro: easyEdit(ASSISTED_LADDER.pro), legend: easyEdit(ASSISTED_LADDER.legend) });

// The same against a person on Light, whose real strings and own feet meet Club's ball half as often as the Beginner's
// feed (a club player went from 63 % of the points to 12-21 %): slower, less wide, more misses. With the coach's
// relief (coach.js relief.light) and OPENING the levels are a ladder there too.
export const LIGHT_LADDER = Object.freeze({
  club: Object.freeze({ err: 1.2, mishit: 1, speed: 0.92, deep: 0, away: -0.1, angle: 0, wide: 0.4, open: 0, openX: 0, risk: 0, sitter: 0, attack: 0.3 }),
  pro: Object.freeze({ err: 1.45, mishit: 1, speed: 0.84, deep: 0, away: -0.15, angle: 0, wide: 0.8, open: 0, openX: 0, risk: 0, sitter: 0, attack: 0.5 }),
  legend: Object.freeze({ err: 1.5, mishit: 1, speed: 0.82, deep: 0, away: -0.15, angle: 0, wide: 0.8, open: 0, openX: 0, risk: 0, sitter: 0, attack: 0.5 }),
});
export const LIGHT_OPPONENT = Object.freeze({ club: easyEdit(LIGHT_LADDER.club), pro: easyEdit(LIGHT_LADDER.pro), legend: easyEdit(LIGHT_LADDER.legend) });

// A long rally against a person on Assisted, against Club (AIPlayer.setLong; Pro and Legend end theirs in 5-6 shots as they are). A good player lands every ball there and
// Auto-move brings him to every one: against Club a point took 11-18 of its shots, 38-57 s. From its `from`th rally ball of a
// point on it goes for more, in full at the `full`th: attacks (`attack` more of its comfortable balls), builds the
// point (`build` x more of its angles and balls to the open court), hits harder (`speed`) and nearer the lines (`margin` m),
// with what that costs, and misses more as rallies go (`err`): the point is won or lost in 5-8.
export const LONG_RALLY = Object.freeze({
  full: Object.freeze({
    club: Object.freeze({ from: 6, full: 9, attack: 0.6, build: 1.5, speed: 0.1, margin: 0.4, err: 0.7 }),
  }),
});

// The start of a rally against a person who plays with help, Club and up (AIPlayer.setOpening): its first `hits`
// rally balls of a point `ease` of the way to a losing player's (RELIEF: nearer you, slower), passing at most `room` m
// to a side of where you stand, and `err` x its error; and its serve's pace x `serve`. On Easy a point against Club was its serve, your return and a winner or a miss: 1.8-2.5 of its
// shots; the ladder's own numbers come in after that.
// (fourth round, Easy: err .8 / .75 / .8, were .65 / .65 / .75, Club's and Pro's serve .01-.02 slower: moved less
// (humanShell.js), a first-timer met fewer balls and won 38 in 100 from Club where he had won 45; with it 45 again)
export const OPENING = Object.freeze({
  easy: Object.freeze({
    club: Object.freeze({ hits: 4, room: 1.2, ease: 0.2, err: 0.8, serve: 0.9 }),
    pro: Object.freeze({ hits: 4, room: 1.3, ease: 0.15, err: 0.75, serve: 0.85 }),
    legend: Object.freeze({ hits: 4, room: 1.3, ease: 0.2, err: 0.8, serve: 0.84 }),
  }),
  full: Object.freeze({
    club: Object.freeze({ hits: 4, room: 1.1, ease: 0.3, err: 0.8, serve: 0.8 }),
    pro: Object.freeze({ hits: 4, room: 1.3, ease: 0.2, err: 0.7, serve: 0.84 }),
    legend: Object.freeze({ hits: 4, room: 1.2, ease: 0.2, err: 0.75, serve: 0.8 }),
  }),
  light: Object.freeze({
    club: Object.freeze({ hits: 3, room: 1.8, ease: 0.3, err: 0.9, serve: 0.9 }),
    pro: Object.freeze({ hits: 3, room: 1.8, ease: 0.3, err: 0.9, serve: 0.85 }),
    legend: Object.freeze({ hits: 3, room: 1.8, ease: 0.3, err: 0.9, serve: 0.85 }),
  }),
});

// (9 of 10 pass) Pro's and Legend's first serve against a person: with a tour serve's spin (medians ~2050 rpm; tour
// first serves turn ~2000-2500 on average; it was ~1260 / 1580), at the same pace. The extra dip lands more of them,
// so the errors are a little larger: the same share goes in (62 / 61 %). Between two CPUs the serve is as it was: those
// matches are pinned bit for bit (test/assist.test.js). The game sets it (AIPlayer.setVsPerson).
export const PERSON_SERVE = Object.freeze({
  pro: Object.freeze({ spin: Object.freeze({ flat: 1900, slice: 2900 }), dir: 1.35, elev: 0.77 }),
  legend: Object.freeze({ spin: Object.freeze({ flat: 2000, slice: 3000 }), dir: 1.42, elev: 0.77 }),
});
export function personServe(p, skill) {
  const S = PERSON_SERVE[skill];
  if (!S) return;
  Object.assign(p.serve.first.spin, S.spin);
  p.serve.first.err.dir = S.dir;
  p.serve.first.err.elev = S.elev;
}

// (9 of 10 pass) The Beginner against a person on Easy who wins nearly every point (the coach's `step`,
// src/game/coach.js; the game sets it: AIPlayer.setStep): k 0 .. 1 of the way to Club. Everything Club does
// better than the Beginner - legs, reach, pace, depth, placement, errors - goes k of the way to Club's (on Easy:
// EASY_LADDER.club), its beginner's errors fade by `human` x k, and k of its rally balls are its own shots
// instead of the feed to your forehand; its serve is up to `serve` x quicker. In quarters: a profile a step.
export const STEP_UP = Object.freeze({ levels: 4, human: 0.8, serve: 0.3 });
export function stepUpEdit(k) {
  return (p) => {
    const C = deepCopy(BASE.club);
    EASY_OPPONENT.club(C);
    toward(p, C, k);
    for (const h of ['short', 'floater', 'sitter']) if (p.human) p.human[h].p *= 1 - STEP_UP.human * k;
  };
}
// p's numbers k of the way to c's; what only one of them has comes in half way.
function toward(p, c, k) {
  for (const key of Object.keys(c)) {
    if (key === 'human' || key === 'routine') continue;
    const a = p[key];
    const b = c[key];
    if (typeof a === 'number' && typeof b === 'number') p[key] = a + k * (b - a);
    else if (a && b && typeof a === 'object' && typeof b === 'object') toward(a, b, k);
    else if (typeof b !== 'string' && k >= 0.5) p[key] = b;
  }
}

export const SKILLS = Object.freeze(['rookie', 'club', 'pro', 'legend']);

const deepCopy = (o) => JSON.parse(JSON.stringify(o));

export function surfaceId(surface) {
  if (typeof surface === 'string') return SURFACES[surface] ? surface : 'hard';
  return surface && SURFACES[surface.id] ? surface.id : 'hard';
}

// Effective (frozen) profile for a level on a surface. Allocates: call on
// setSkill / setSurface only. style: an optional function that edits the
// level's copy before the surface's changes (a tournament entrant's playing
// style, src/game/tournament.js STYLES; round 7 hook).
export function resolveProfile(skill = 'club', surface = 'hard', style = null) {
  const id = BASE[skill] ? skill : 'club';
  const p = deepCopy(BASE[id]);
  if (typeof style === 'function') style(p);
  const st = SURFACE_STYLE[surfaceId(surface)];
  p.skill = id;
  p.surface = surfaceId(surface);
  p.baseDepth += st.baseDepth;
  p.returnDepth = p.returnDepth.map((d) => Math.max(-0.2, d + st.returnDepth));
  p.maxBehind += st.maxBehind;
  for (const k of Object.keys(p.shots)) {
    p.shots[k].speed[0] *= st.speed;
    p.shots[k].spin[0] *= st.spin;
  }
  p.sliceRate = Math.min(0.6, p.sliceRate * st.sliceRate);
  p.netRush = Math.min(0.8, p.netRush * st.netRush);
  p.serveVolley = Math.min(0.5, p.serveVolley * st.serveVolley);
  p.dropRate = Math.min(0.4, p.dropRate * st.dropRate);
  if (p.construct) p.construct.weakKmh *= st.weak;
  // clay: braking is a slide (the profile's slide.decel is all the grip
  // there is), and a full stretch is a slide too (a little further out);
  // elsewhere nobody slides
  if (st.slide && p.slide) {
    p.decel = Math.min(p.decel, p.slide.decel);
    p.reach += p.slide.reach;
  } else p.slide = null;
  return deepFreeze(p);
}

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}

export const PROFILES = deepFreeze(deepCopy(BASE));
