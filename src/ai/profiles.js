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
//   - speed/acceleration: ATP sprint 4.2-4.5 m/s, peak lateral accel ~4.8 m/s^2,
//     braking 5-8 m/s^2, club ~3-3.5 m/s and ~3 m/s^2. The game's "legend" is a
//     little faster than the measured averages (peak bursts, and a VR
//     opponent must reach balls a broadcast player would) - see maxSpeed.
//   - shots: tour FH 117-121 km/h at ~2700 rpm, BH 106-109 km/h ~1800-1950 rpm,
//     club FH 80-100 km/h 1200-1800 rpm; slice 80-110 (pro) / 60-80 (club);
//     serves: ATP 1st 180-220, 2nd 140-170, club 1st 130-160, 2nd 100-125;
//     serve spin flat ~1200, slice ~2200, kick ~3200 rpm.
//   - tactics: rally ~60-70% cross-court, 15-25% down the line; targets 1-2 m
//     inside the sideline and 1.5-4 m inside the baseline at high level
//     (4-7 m at club level); topspin clearance 0.6-1.5 m.
//   - execution error standard deviations (err, serve.*.err) were calibrated by
//     Monte-Carlo against the per-shot error rates in the build brief
//     (neutral rally: rookie ~20%, club ~10%, pro ~5%, legend ~3%) and
//     first/second serve percentages (see test/aiPlayer.test.js).
// Units: speeds km/h and spins rpm in the tables (converted where used),
// distances m, times s, angles deg in `err`.
import { SURFACES } from '../core/constants.js';

const BASE = {
  rookie: {
    label: 'Rookie',
    // --- movement
    reaction: [0.36, 0.07], // s after the opponent's contact (with a split step)
    noSplitPenalty: 0.1, // extra reaction when the split step was missed
    maxSpeed: 3.4, // m/s
    accel: 4.0, // m/s^2 speeding up
    decel: 5.2, // m/s^2 braking (always >= accel)
    walkSpeed: 1.25,
    recoverDelay: 0.34, // s after contact before the first recovery step
    followSpeed: 0.35, // speed cap during the follow-through (fraction of maxSpeed)
    recoverSpeed: 0.55, // recovery speed cap (fraction of maxSpeed)
    positioning: 0.3, // 0 = drifts to the centre mark, 1 = recovers to the bisector
    baseDepth: 0.5, // rally base, m behind the baseline
    maxBehind: 2.2, // retreating further behind the baseline for a ball is avoided
    returnDepth: [0.6, 0.2], // first / second serve
    split: { prob: 0.5, sd: 0.12, bias: 0.07 }, // split step: chance, timing scatter, lateness
    setTime: 0.28, // s: arrive this long before contact to be balanced
    // --- judgement
    judgeSd: 0.25, // m, misjudging where the ball lands
    leaveMargin: 0.3, // m: plays anything judged less than this out
    // --- intercept preferences
    aggression: 0.1, // taking the ball early / on the rise
    runAround: 0.04, // running around the backhand for a forehand
    bhPenalty: 0.14, // s-equivalent dislike of the backhand
    sliceRate: 0.12, // neutral backhands sliced
    // --- strokes [mean, sd]: speed km/h, spin rpm (negative = backspin)
    shots: {
      forehand: { speed: [70, 7], spin: [1000, 250] },
      backhand: { speed: [62, 6], spin: [780, 200] },
      slice: { speed: [56, 5], spin: [-650, 180] },
      volley: { speed: [52, 7], spin: [-450, 150] },
      overhead: { speed: [82, 9], spin: [350, 150] },
      lob: { speed: [52, 5], spin: [700, 250] },
      drop: { speed: [40, 4], spin: [-1100, 250] },
    },
    // --- tactics
    depth: [3.6, 6.8], // neutral target, m inside the opponent's baseline
    sideMargin: [1.5, 2.4], // wide targets, m inside the sideline
    dirs: [0.42, 0.1, 0.48], // neutral [cross, down the line, middle]
    awayRate: 0.15, // hits to the open court when the opponent is off-centre
    attackDepth: 4.2, // contact this far inside the baseline = short ball
    attackSpeed: 1.12,
    attackMargin: [1.0, 1.7],
    netRush: 0.04,
    serveVolley: 0,
    dropRate: 0.02,
    lobRate: 0.35,
    paceComfort: 55, // km/h incoming before pace becomes pressure
    // --- execution error (1 sd in neutral conditions)
    err: { dir: 3.0, elev: 1.35, speed: 0.07, spin: 0.15 },
    pressureGain: 1.0,
    // --- serve
    serve: {
      contactY: 2.6,
      stanceX: 0.5, // m from the centre mark
      pause: [1.6, 3.0],
      first: {
        types: { flat: 0.8, slice: 0.2 },
        speed: { flat: [113, 6], slice: [102, 6] },
        spin: { flat: 800, slice: 1300 },
        depth: [0.7, 1.7], // m inside the service line
        side: [0.6, 1.2], // m inside the box's side lines
        dirs: [0.3, 0.45, 0.25], // [T, body, wide]
        minClear: 0.06,
        err: { dir: 2.1, elev: 1.05, speed: 0.04, spin: 0.15 },
      },
      second: {
        types: { kick: 0.25, slice: 0.75 },
        speed: { kick: [90, 5], slice: [94, 5] },
        spin: { kick: 1500, slice: 1200 },
        depth: [1.3, 2.4],
        side: [0.9, 1.5],
        dirs: [0.3, 0.5, 0.2],
        minClear: 0.3,
        err: { dir: 2.0, elev: 1.0, speed: 0.04, spin: 0.15 },
      },
    },
  },

  club: {
    label: 'Club',
    reaction: [0.29, 0.05],
    noSplitPenalty: 0.09,
    maxSpeed: 4.3,
    accel: 5.2,
    decel: 6.6,
    walkSpeed: 1.3,
    recoverDelay: 0.3,
    followSpeed: 0.38,
    recoverSpeed: 0.68,
    positioning: 0.6,
    baseDepth: 0.8,
    maxBehind: 2.6,
    returnDepth: [1.0, 0.35],
    split: { prob: 0.8, sd: 0.07, bias: 0.03 },
    setTime: 0.32,
    judgeSd: 0.14,
    leaveMargin: 0.12,
    aggression: 0.28,
    runAround: 0.14,
    bhPenalty: 0.09,
    sliceRate: 0.12,
    shots: {
      forehand: { speed: [90, 8], spin: [1550, 300] },
      backhand: { speed: [80, 7], spin: [1250, 250] },
      slice: { speed: [70, 6], spin: [-950, 250] },
      volley: { speed: [68, 8], spin: [-600, 200] },
      overhead: { speed: [108, 10], spin: [450, 180] },
      lob: { speed: [62, 6], spin: [1100, 300] },
      drop: { speed: [44, 4], spin: [-1500, 300] },
    },
    depth: [2.6, 5.4],
    sideMargin: [1.05, 1.8],
    dirs: [0.55, 0.17, 0.28],
    awayRate: 0.35,
    attackDepth: 3.2,
    attackSpeed: 1.16,
    attackMargin: [0.75, 1.35],
    netRush: 0.18,
    serveVolley: 0.02,
    dropRate: 0.05,
    lobRate: 0.3,
    paceComfort: 75,
    err: { dir: 2.0, elev: 0.95, speed: 0.05, spin: 0.12 },
    pressureGain: 1.0,
    serve: {
      contactY: 2.65,
      stanceX: 0.6,
      pause: [1.4, 2.6],
      first: {
        types: { flat: 0.65, slice: 0.35 },
        speed: { flat: [145, 7], slice: [131, 6] },
        spin: { flat: 1000, slice: 1800 },
        depth: [0.55, 1.5],
        side: [0.45, 1.0],
        dirs: [0.4, 0.25, 0.35],
        minClear: 0.06,
        err: { dir: 1.6, elev: 0.8, speed: 0.03, spin: 0.12 },
      },
      second: {
        types: { kick: 0.5, slice: 0.5 },
        speed: { kick: [112, 5], slice: [116, 5] },
        spin: { kick: 2300, slice: 1700 },
        depth: [1.2, 2.2],
        side: [0.8, 1.35],
        dirs: [0.32, 0.45, 0.23],
        minClear: 0.32,
        err: { dir: 1.6, elev: 0.8, speed: 0.03, spin: 0.12 },
      },
    },
  },

  pro: {
    label: 'Pro',
    reaction: [0.23, 0.035],
    noSplitPenalty: 0.08,
    maxSpeed: 5.4,
    accel: 6.5,
    decel: 8.0,
    walkSpeed: 1.3,
    recoverDelay: 0.25,
    followSpeed: 0.4,
    recoverSpeed: 0.78,
    positioning: 0.85,
    baseDepth: 1.0,
    maxBehind: 3.0,
    returnDepth: [1.6, 0.6],
    split: { prob: 0.95, sd: 0.04, bias: 0.01 },
    setTime: 0.36,
    judgeSd: 0.07,
    leaveMargin: 0.05,
    aggression: 0.5,
    runAround: 0.3,
    bhPenalty: 0.05,
    sliceRate: 0.1,
    shots: {
      forehand: { speed: [111, 9], spin: [2300, 350] },
      backhand: { speed: [100, 8], spin: [1650, 300] },
      slice: { speed: [86, 7], spin: [-1300, 300] },
      volley: { speed: [84, 9], spin: [-800, 250] },
      overhead: { speed: [132, 12], spin: [550, 200] },
      lob: { speed: [70, 6], spin: [1800, 400] },
      drop: { speed: [48, 4], spin: [-2000, 350] },
    },
    depth: [1.8, 4.2],
    sideMargin: [0.8, 1.45],
    dirs: [0.63, 0.2, 0.17],
    awayRate: 0.55,
    attackDepth: 2.5,
    attackSpeed: 1.2,
    attackMargin: [0.55, 1.05],
    netRush: 0.28,
    serveVolley: 0.05,
    dropRate: 0.08,
    lobRate: 0.28,
    paceComfort: 95,
    err: { dir: 1.4, elev: 0.66, speed: 0.035, spin: 0.1 },
    pressureGain: 0.95,
    serve: {
      contactY: 2.72,
      stanceX: 0.6,
      pause: [1.3, 2.4],
      first: {
        types: { flat: 0.6, slice: 0.4 },
        speed: { flat: [182, 6], slice: [165, 6] },
        spin: { flat: 1200, slice: 2200 },
        depth: [0.45, 1.3],
        side: [0.35, 0.85],
        dirs: [0.45, 0.15, 0.4],
        minClear: 0.06,
        err: { dir: 1.05, elev: 0.55, speed: 0.022, spin: 0.1 },
      },
      second: {
        types: { kick: 0.75, slice: 0.25 },
        speed: { kick: [145, 6], slice: [150, 6] },
        spin: { kick: 3000, slice: 2200 },
        depth: [1.0, 2.0],
        side: [0.7, 1.2],
        dirs: [0.37, 0.4, 0.23],
        minClear: 0.35,
        err: { dir: 1.05, elev: 0.55, speed: 0.022, spin: 0.1 },
      },
    },
  },

  legend: {
    label: 'Legend',
    reaction: [0.19, 0.025],
    noSplitPenalty: 0.07,
    maxSpeed: 6.3,
    accel: 7.6,
    decel: 9.2,
    walkSpeed: 1.3,
    recoverDelay: 0.2,
    followSpeed: 0.42,
    recoverSpeed: 0.85,
    positioning: 0.95,
    baseDepth: 0.9,
    maxBehind: 3.0,
    returnDepth: [1.8, 0.5],
    split: { prob: 1, sd: 0.025, bias: 0 },
    setTime: 0.38,
    judgeSd: 0.04,
    leaveMargin: 0.03,
    aggression: 0.65,
    runAround: 0.4,
    bhPenalty: 0.03,
    sliceRate: 0.08,
    shots: {
      forehand: { speed: [121, 9], spin: [2750, 400] },
      backhand: { speed: [108, 8], spin: [1900, 300] },
      slice: { speed: [94, 7], spin: [-1600, 300] },
      volley: { speed: [94, 10], spin: [-900, 250] },
      overhead: { speed: [148, 12], spin: [650, 200] },
      lob: { speed: [74, 6], spin: [2400, 400] },
      drop: { speed: [50, 4], spin: [-2300, 350] },
    },
    depth: [1.4, 3.6],
    sideMargin: [0.65, 1.25],
    dirs: [0.65, 0.22, 0.13],
    awayRate: 0.7,
    attackDepth: 2.1,
    attackSpeed: 1.22,
    attackMargin: [0.45, 0.9],
    netRush: 0.32,
    serveVolley: 0.06,
    dropRate: 0.1,
    lobRate: 0.28,
    paceComfort: 110,
    err: { dir: 1.12, elev: 0.53, speed: 0.028, spin: 0.08 },
    pressureGain: 0.9,
    serve: {
      contactY: 2.8,
      stanceX: 0.55,
      pause: [1.3, 2.4],
      first: {
        types: { flat: 0.6, slice: 0.4 },
        speed: { flat: [201, 6], slice: [180, 6] },
        spin: { flat: 1300, slice: 2400 },
        depth: [0.4, 1.2],
        side: [0.3, 0.75],
        dirs: [0.48, 0.12, 0.4],
        minClear: 0.06,
        err: { dir: 0.95, elev: 0.5, speed: 0.02, spin: 0.08 },
      },
      second: {
        types: { kick: 0.8, slice: 0.2 },
        speed: { kick: [158, 6], slice: [162, 6] },
        spin: { kick: 3300, slice: 2400 },
        depth: [0.9, 1.9],
        side: [0.6, 1.1],
        dirs: [0.4, 0.37, 0.23],
        minClear: 0.36,
        err: { dir: 0.95, elev: 0.5, speed: 0.02, spin: 0.08 },
      },
    },
  },
};

// How each court changes the way people play (on top of the ball physics,
// which the simulator already handles): deeper positions and more margin on
// slow, high-bouncing clay; flatter, lower, more net play on grass.
export const SURFACE_STYLE = Object.freeze({
  hard: Object.freeze({ baseDepth: 0, returnDepth: 0, maxBehind: 0, speed: 1, spin: 1, sliceRate: 1, netRush: 1, serveVolley: 1, dropRate: 1 }),
  clay: Object.freeze({ baseDepth: 0.9, returnDepth: 0.7, maxBehind: 1.2, speed: 0.97, spin: 1.1, sliceRate: 0.9, netRush: 0.6, serveVolley: 0.3, dropRate: 1.8 }),
  grass: Object.freeze({ baseDepth: -0.3, returnDepth: -0.4, maxBehind: -0.4, speed: 1.0, spin: 0.9, sliceRate: 1.7, netRush: 1.6, serveVolley: 3, dropRate: 0.7 }),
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
});

export const SKILLS = Object.freeze(['rookie', 'club', 'pro', 'legend']);

const deepCopy = (o) => JSON.parse(JSON.stringify(o));

export function surfaceId(surface) {
  if (typeof surface === 'string') return SURFACES[surface] ? surface : 'hard';
  return surface && SURFACES[surface.id] ? surface.id : 'hard';
}

// Effective (frozen) profile for a level on a surface. Allocates: call on
// setSkill / setSurface only.
export function resolveProfile(skill = 'club', surface = 'hard') {
  const id = BASE[skill] ? skill : 'club';
  const p = deepCopy(BASE[id]);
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
  return deepFreeze(p);
}

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}

export const PROFILES = deepFreeze(deepCopy(BASE));
