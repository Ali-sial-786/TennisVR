// Stroke animation: authored keys on the contact-relative timeline plus an
// analytic forward swing that is guaranteed to put the string-bed centre on
// the contact point at t = 0 with the planned racket-head velocity.
//
// How a stroke is played (all in body space, see skeleton.js):
//  1. Trunk: keyframed hip/shoulder rotation, lean, knee bend and weight shift
//     (unit turn, coil, hips-then-shoulders uncoil, finish), adapted to the
//     contact: bend the knees and lean for low balls, rise for high ones,
//     lunge (shift the pelvis) when the ball is beyond comfortable reach.
//  2. Racket before the forward swing (ready -> unit turn -> take-back -> the
//     lag / "pat the dog" slot) and after it (windshield wiper -> finish) are
//     keyframed relative to the CHEST, so they ride on the trunk rotation.
//  3. The contact pose is solved: the face normal from the outgoing direction
//     (closed for topspin, open for slice), the shaft in the string plane at
//     the stroke's natural droop, rotated just enough for the wrist to stay
//     in comfortable reach of the shoulder.
//  4. Forward swing (lag -> contact -> follow-through): the grip point runs
//     along a Bezier that arrives with the hand's share of the velocity, and
//     the racket rotates about the axis that supplies the rest (the lag
//     releasing). Both use accelerate-into / decelerate-out-of contact
//     profiles that hit the required rates exactly at t = 0, so position AND
//     velocity at contact are exact whenever the arm can reach.
//  5. The hitting arm is always solved with two-bone IK to the racket; the off
//     hand either holds the racket (throat / two-handed grip) or follows its
//     own keys (balance arm, toss arm).
import * as THREE from 'three';
import { STROKES, BODY, strokeStart, serveReleasePoint } from './strokeSpec.js';
import { DIM, PoseParams, FootState, SkeletonSolver, PELVIS_FLOOR, chestFrame, shoulderOf, RACKET_GRIP_Y, RACKET_HEAD_Y } from './skeleton.js';
import { FootRequest } from './locomotion.js';
import { GRIP, OFF_GRIP_Y } from './poses.js';
import { Track } from './tracks.js';
import { quatFromYZ, quatPelvis, twistAngle, clamp, lerp, ramp, smooth01, DEG } from './ik.js';

const REACH_G = RACKET_HEAD_Y - RACKET_GRIP_Y; // grip point to string-bed centre
const UP = new THREE.Vector3(0, 1, 0);

// --- profiles ---------------------------------------------------------------
// f(0)=0, f(1)=1, f'(0)=0, f'(1)=m : accelerate into contact
export function accelProfile(u, m) {
  if (m <= 3) return u * u * (3 - 2 * u) + m * u * u * (u - 1);
  return Math.pow(u, m);
}
export function accelProfileD(u, m) {
  if (m <= 3) return 6 * u - 6 * u * u + m * (3 * u * u - 2 * u);
  return m * Math.pow(u, m - 1);
}
// F(0)=0, F(1)=1, F'(0)=m, F'(1)=0 : decelerate out of contact
export const decelProfile = (u, m) => 1 - accelProfile(1 - u, m);

// --- stroke definitions -------------------------------------------------------
// Angles in degrees, positions in metres (body space, right-hander mirrored:
// +x = hitting side). Trunk rows: [t, pelvisYaw, chestYaw (vs pelvis),
// forward pitch, chest arch, side bend (+ toward hitting side), knee drop,
// pelvis shift x, pelvis shift z].
// Racket keys: h grip point, a shaft (butt -> tip), f face normal, pole elbow
// direction, w how much of the contact offset (vs nominal) the key follows.
// sp: 'body' keys are authored in body space at the nominal trunk and ride on
// the chest at run time; 'chest' keys are chest-relative already.
// Off-hand keys: on (0 free .. 1 holding the racket), h ball point, fing/palm
// hand directions, pole, body (1 = fixed in body space, e.g. the toss).

const R = (t, sp, h, a, f, pole, w = [0, 0, 0]) => ({ t, sp, h, a, f, pole, w });
const O = (t, on, sp, h, fing, palm, pole, body = 0) => ({ t, on, sp, h, fing, palm, pole, body });
const READY_RACKET = { h: [0.1, -0.25, 0.36], a: [-0.32, 0.62, 0.72], f: [0.95, 0.1, 0.3] };

const forehand = {
  side: 1,
  grip: 'semiWestern',
  offGrip: 'throat',
  tA: -0.22,
  tB: 0.14,
  speed: [18, 33],
  handFrac: 0.3,
  rise: (ts) => (ts >= 0 ? lerp(10, 34, ts) : 10 + 18 * ts),
  face: (ts) => (ts >= 0 ? -lerp(2, 8, ts) : -4 * ts),
  // a low ball is taken with the racket head well below the hand (and the
  // knees and trunk), not by crouching until the hand is at the ball
  droop: (y) => clamp(lerp(42, -6, (y - 0.35) / 1.25), -10, 44),
  reach: [0.43, 0.54],
  // elbow at contact: down and back, a little out
  contactPole: [0.35, -1, -0.35],
  adapt: { lowDrop: 0.42, lowPitch: 22, highRise: 0.05, highBend: -10 },
  trunk: [
    [-0.77, 0, 0, 16, 0, 0, 0.1, 0, 0],
    [-0.6, 36, 38, 15, 0, -3, 0.11, 0.02, 0],
    [-0.45, 52, 50, 14, 0, -5, 0.12, 0.05, -0.02],
    [-0.3, 57, 52, 13, 0, -7, 0.14, 0.08, -0.03],
    [-0.22, 54, 56, 13, 0, -8, 0.15, 0.09, -0.03],
    [-0.12, 30, 44, 12, 0, -6, 0.135, 0.07, 0],
    [-0.05, 6, 30, 12, 0, -3, 0.11, 0.04, 0.03],
    [0, -6, 20, 12, 0, -1, 0.095, 0.03, 0.04],
    [0.1, -26, -6, 12, 0, 3, 0.085, 0.0, 0.05],
    [0.22, -36, -20, 13, 0, 4, 0.09, -0.02, 0.05],
    [0.36, -32, -22, 14, 0, 3, 0.095, -0.02, 0.04],
    [0.5, -14, -8, 16, 0, 0, 0.1, 0, 0.02],
  ],
  pre: [
    R(-0.77, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.58, 'chest', [0.14, -0.18, 0.3], [-0.1, 0.85, 0.5], [0.95, 0.1, 0.1], [0.5, -1, -0.3]),
    R(-0.44, 'body', [0.34, 1.36, -0.14], [0.15, 0.9, -0.4], [0.9, -0.25, 0.3], [0.4, -0.7, -0.7]),
    R(-0.32, 'body', [0.42, 1.14, -0.2], [0.2, -0.2, -0.96], [0.5, -0.85, 0.1], [0.35, -0.8, -0.6], [0.2, 0.2, 0]),
    R(-0.22, 'body', [0.38, 0.97, -0.13], [0.15, -0.62, -0.77], [0.1, -0.78, 0.62], [0.35, -0.9, -0.45], [0.3, 0.35, 0.2]),
  ],
  post: [
    R(0.14, 'body', [0.02, 1.36, 0.5], [-0.75, 0.55, -0.35], [-0.1, -0.6, 0.6], [0.6, -0.3, 0.1], [0.2, 0.4, 0.2]),
    R(0.26, 'body', [-0.16, 1.5, 0.28], [-0.35, -0.15, -0.92], [-0.9, -0.3, 0.2], [0.8, 0.3, 0.3], [0.1, 0.2, 0]),
    R(0.36, 'body', [-0.18, 1.48, 0.24], [-0.3, -0.25, -0.92], [-0.9, -0.3, 0.2], [0.8, 0.3, 0.2]),
    R(0.5, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.77, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.5, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.38, 0, 'body', [0.74, 1.36, 0.34], [1, 0.05, 0.1], [0, -0.3, -1], [-0.1, -1, 0.5]),
    O(-0.2, 0, 'body', [0.7, 1.3, 0.46], [1, 0.0, 0.25], [0, -0.3, -1], [-0.1, -1, 0.5]),
    O(-0.06, 0, 'body', [0.06, 1.24, 0.38], [0.6, 0.2, 0.6], [-0.4, -0.5, -0.7], [-0.6, -1, 0]),
    O(0.08, 0, 'body', [-0.26, 1.14, 0.18], [0.2, 0.2, 1], [-0.9, -0.3, 0], [-0.6, -1, -0.4]),
    O(0.22, 0.6, 'body', [-0.22, 1.38, 0.26], [0.3, 0.7, 0.6], [0.9, 0.0, -0.3], [-0.6, -1, -0.2]),
    O(0.32, 1, 'chest', [-0.2, 0.0, 0.25], [0.2, 0.6, 0.7], [0.9, 0, -0.3], [-0.6, -1, -0.2]),
    O(0.5, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [0.42, -0.08, 28, 0.6], off: [-0.27, 0.1, 12, 0.25] },
    steps: [{ t: -0.6, foot: 0, to: [0.42, -0.08, 28], rel: 0.6, dur: 0.22, h: 0.06 }],
    lock: [-0.3, 0.2],
    heel: { hit: [[-0.12, 0], [0.04, 18], [0.2, 40], [0.36, 30]], off: [[-0.1, 0], [0.2, 0]] },
    pivot: { hit: [-0.05, 0.3], off: [-1, -1] },
    pivotYaw: { hit: [[-0.08, 0], [0.22, 55]], off: [[0, 0]] },
    recover: [{ t: 0.3, foot: 0, to: [0.24, 0.1, 10], rel: 0.2, dur: 0.24, h: 0.08 }],
  },
  look: [-0.14, 0.16],
};

const backhand = {
  side: -1,
  grip: 'twoHandBottom',
  offGrip: 'twoHandTop',
  tA: -0.22,
  tB: 0.15,
  speed: [18, 31],
  handFrac: 0.32,
  rise: (ts) => (ts >= 0 ? lerp(8, 30, ts) : 8 + 16 * ts),
  face: (ts) => (ts >= 0 ? -lerp(1, 7, ts) : -4 * ts),
  droop: (y) => clamp(lerp(38, -4, (y - 0.35) / 1.1), -8, 40),
  reach: [0.38, 0.54],
  contactPole: [-0.1, -1, -0.2],
  adapt: { lowDrop: 0.42, lowPitch: 20, highRise: 0.05, highBend: 8 },
  trunk: [
    [-0.77, 0, 0, 16, 0, 0, 0.1, 0, 0],
    [-0.6, -40, -36, 15, 0, 2, 0.11, -0.02, 0],
    [-0.45, -62, -50, 14, 0, 4, 0.12, -0.05, -0.02],
    [-0.3, -66, -52, 14, 0, 5, 0.135, -0.06, -0.02],
    [-0.22, -62, -55, 14, 0, 5, 0.14, -0.05, 0],
    [-0.12, -44, -46, 14, 0, 3, 0.13, -0.08, 0.06],
    [-0.05, -30, -34, 15, 0, 1, 0.12, -0.11, 0.1],
    [0, -24, -24, 15, 0, 0, 0.11, -0.12, 0.12],
    [0.1, -8, -4, 13, 0, -2, 0.1, -0.11, 0.12],
    [0.22, 4, 14, 11, 0, -3, 0.095, -0.09, 0.1],
    [0.36, 6, 16, 12, 0, -3, 0.095, -0.07, 0.08],
    [0.5, 0, 4, 16, 0, 0, 0.1, -0.02, 0.02],
  ],
  pre: [
    R(-0.77, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.52, 'body', [-0.28, 1.04, 0.02], [-0.2, 0.7, -0.68], [0.6, 0.55, 0.6], [0.3, -1, 0.2]),
    R(-0.36, 'body', [-0.34, 1.02, -0.14], [-0.22, 0.55, -0.8], [0.5, 0.65, 0.55], [0.4, -1, 0.2]),
    R(-0.22, 'body', [-0.3, 0.92, -0.18], [-0.25, -0.35, -0.9], [0.3, -0.85, 0.35], [0.3, -1, 0], [0.3, 0.35, 0.2]),
  ],
  post: [
    R(0.15, 'body', [-0.08, 1.34, 0.5], [0.6, 0.65, -0.35], [0.4, -0.5, 0.75], [-0.1, -1, 0.3], [0.2, 0.4, 0.2]),
    R(0.28, 'body', [0.16, 1.56, 0.18], [0.3, 0.1, -0.95], [0.9, -0.3, 0.2], [-0.6, -0.4, 0.4], [0.1, 0.2, 0]),
    R(0.38, 'body', [0.18, 1.52, 0.14], [0.28, 0.0, -0.96], [0.9, -0.3, 0.2], [-0.6, -0.4, 0.4]),
    R(0.52, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [O(-1, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.5, -1, -0.3]), O(0.6, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.5, -1, -0.3])],
  offGripYs: [[-0.77, OFF_GRIP_Y.throat], [-0.55, OFF_GRIP_Y.twoHand], [0.4, OFF_GRIP_Y.twoHand], [0.52, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [0.02, 0.3, -42, 0.3], off: [-0.4, -0.16, -15, 0.3] },
    steps: [
      { t: -0.62, foot: 1, to: [-0.4, -0.16, -15], rel: 0.3, dur: 0.2, h: 0.05 },
      { t: -0.4, foot: 0, to: [0.02, 0.3, -42], rel: 0.35, dur: 0.24, h: 0.07 },
    ],
    lock: [-0.16, 0.22],
    heel: { hit: [[0, 0]], off: [[-0.15, 0], [0.05, 22], [0.25, 38]] },
    pivot: { hit: [-1, -1], off: [-0.05, 0.32] },
    pivotYaw: { hit: [[0, 0]], off: [[-0.05, 0], [0.25, -40]] },
    recover: [{ t: 0.32, foot: 1, to: [-0.3, 0.12, -5], rel: 0.2, dur: 0.24, h: 0.08 }],
  },
  look: [-0.14, 0.16],
};

const slice = {
  side: -1,
  grip: 'backhand',
  offGrip: 'throat',
  tA: -0.24,
  tB: 0.16,
  speed: [12, 22],
  handFrac: 0.42,
  rise: (ts) => -lerp(18, 30, clamp(-ts, 0, 1)),
  face: (ts) => lerp(10, 18, clamp(-ts, 0, 1)),
  droop: (y) => clamp(lerp(12, -22, (y - 0.3) / 1.1), -26, 16),
  reach: [0.32, 0.56],
  contactPole: [0.2, -1, -0.1],
  adapt: { lowDrop: 0.45, lowPitch: 18, highRise: 0.04, highBend: 6 },
  trunk: [
    [-0.76, 0, 0, 16, 0, 0, 0.1, 0, 0],
    [-0.58, -48, -40, 14, 0, 2, 0.11, -0.02, 0],
    [-0.42, -70, -46, 12, 0, 3, 0.12, -0.04, -0.03],
    [-0.24, -74, -44, 12, 0, 3, 0.13, -0.05, -0.02],
    [-0.1, -64, -30, 13, 0, 1, 0.135, -0.09, 0.07],
    [0, -60, -22, 13, 0, 0, 0.13, -0.11, 0.1],
    [0.12, -54, -14, 12, 0, -1, 0.12, -0.11, 0.12],
    [0.26, -50, -10, 11, 0, -1, 0.115, -0.1, 0.1],
    [0.45, -20, -4, 15, 0, 0, 0.1, -0.03, 0.03],
  ],
  pre: [
    R(-0.76, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.5, 'body', [-0.28, 1.24, 0.02], [-0.25, 0.8, -0.55], [0.55, 0.45, 0.7], [0.4, -1, 0.1]),
    R(-0.24, 'body', [-0.34, 1.34, -0.12], [-0.12, 0.72, -0.68], [0.35, 0.55, 0.75], [0.5, -1, 0.1], [0.2, 0.3, 0]),
  ],
  // long through the ball, then out toward the target: the arm extends
  // forward and rises to about shoulder height on the right, racket pointing
  // at the target, face still open (not wrapped like a topspin finish)
  post: [
    R(0.16, 'body', [-0.1, 1.06, 0.72], [-0.45, 0.25, 0.86], [0.15, 0.85, 0.5], [0.4, -1, 0.2], [0.4, 0.6, 0.3]),
    R(0.3, 'body', [0.36, 1.3, 0.5], [0.3, 0.72, 0.62], [-0.2, 0.65, -0.73], [0.7, -0.6, 0.1], [0.2, 0.3, 0.2]),
    R(0.45, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.76, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.28, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.1, 0, 'body', [-0.5, 1.2, -0.4], [-0.45, -0.3, -0.85], [-0.6, 0.2, 0.2], [-0.4, -1, 0.3]),
    O(0.1, 0, 'body', [-0.64, 1.24, -0.6], [-0.6, -0.2, -0.75], [-0.4, 0.3, 0.4], [-0.3, -1, 0.4]),
    O(0.3, 0, 'body', [-0.62, 1.2, -0.56], [-0.6, -0.3, -0.7], [-0.4, 0.3, 0.4], [-0.3, -1, 0.4]),
    O(0.45, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [-0.06, 0.34, -55, 0.35], off: [-0.42, -0.2, -20, 0.3] },
    steps: [
      { t: -0.6, foot: 1, to: [-0.42, -0.2, -20], rel: 0.3, dur: 0.2, h: 0.05 },
      { t: -0.4, foot: 0, to: [-0.06, 0.34, -55], rel: 0.35, dur: 0.26, h: 0.07 },
    ],
    lock: [-0.14, 0.26],
    heel: { hit: [[0, 0]], off: [[-0.1, 0], [0.1, 20], [0.3, 25]] },
    pivot: { hit: [-1, -1], off: [-1, -1] },
    pivotYaw: { hit: [[0, 0]], off: [[0, 0]] },
    recover: [{ t: 0.34, foot: 1, to: [-0.3, 0.1, -10], rel: 0.2, dur: 0.24, h: 0.08 }],
  },
  look: [-0.14, 0.18],
};

const forehandVolley = {
  side: 1,
  grip: 'continental',
  offGrip: 'throat',
  tA: -0.12,
  tB: 0.1,
  speed: [5, 12],
  handFrac: 0.6,
  rise: () => -9,
  face: () => 12,
  droop: (y) => clamp(lerp(-4, -52, (y - 0.4) / 0.9), -55, -4), // head above the wrist (level only very low)
  reach: [0.3, 0.54],
  contactPole: [0.5, -1, -0.5],
  // a low volley is taken with the knees, the trunk stays fairly upright
  adapt: { lowDrop: 0.7, lowPitch: 8, highRise: 0.04, highBend: -8 },
  trunk: [
    [-0.34, 0, 0, 16, 0, 0, 0.12, 0, 0],
    [-0.2, 30, 10, 15, 0, -2, 0.13, 0.03, 0],
    [-0.12, 34, 10, 15, 0, -2, 0.135, 0.03, 0.02],
    [0, 18, 6, 16, 0, -1, 0.14, 0.03, 0.1],
    [0.1, 12, 2, 16, 0, 0, 0.14, 0.02, 0.12],
    [0.25, 2, 0, 16, 0, 0, 0.12, 0, 0.06],
  ],
  pre: [
    R(-0.34, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.2, 'body', [0.46, 1.28, 0.16], [0.25, 0.85, -0.3], [-0.2, 0.3, 0.9], [0.5, -1, -0.4], [0.6, 0.45, 0.4]),
    R(-0.12, 'body', [0.48, 1.3, 0.12], [0.3, 0.8, -0.35], [-0.15, 0.3, 0.9], [0.5, -1, -0.4], [0.7, 0.5, 0.5]),
  ],
  post: [
    R(0.1, 'body', [0.36, 1.14, 0.62], [0.45, 0.7, 0.1], [-0.2, 0.3, 0.9], [0.5, -1, -0.4], [0.8, 0.8, 0.5]),
    R(0.25, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.34, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.22, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.1, 0, 'body', [0.12, 1.32, 0.5], [0.5, 0.3, 0.8], [0.3, -0.2, -1], [-0.4, -1, 0]),
    O(0.1, 0, 'body', [-0.08, 1.28, 0.48], [0.3, 0.4, 0.8], [0.3, -0.2, -1], [-0.4, -1, 0]),
    O(0.25, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [0.3, -0.06, 20, 0.3], off: [-0.04, 0.34, 32, 0.3] },
    steps: [{ t: -0.18, foot: 1, to: [-0.04, 0.34, 32], rel: 0.35, dur: 0.2, h: 0.06 }],
    lock: [-0.04, 0.12],
    heel: { hit: [[-0.1, 0], [0.05, 18]], off: [[0, 0]] },
    pivot: { hit: [-1, -1], off: [-1, -1] },
    pivotYaw: { hit: [[0, 0]], off: [[0, 0]] },
    recover: [],
  },
  look: [-0.12, 0.12],
};

const backhandVolley = {
  side: -1,
  grip: 'backhand',
  offGrip: 'throat',
  tA: -0.12,
  tB: 0.1,
  speed: [5, 12],
  handFrac: 0.6,
  rise: () => -9,
  face: () => 12,
  droop: (y) => clamp(lerp(-4, -52, (y - 0.4) / 0.9), -55, -4), // head above the wrist (level only very low)
  reach: [0.3, 0.55],
  contactPole: [0.3, -1, 0],
  adapt: { lowDrop: 0.7, lowPitch: 8, highRise: 0.04, highBend: 8 },
  trunk: [
    [-0.34, 0, 0, 16, 0, 0, 0.12, 0, 0],
    [-0.2, -40, -14, 15, 0, 2, 0.13, -0.03, 0],
    [-0.12, -44, -14, 15, 0, 2, 0.135, -0.04, 0.02],
    [0, -32, -10, 16, 0, 1, 0.14, -0.06, 0.1],
    [0.1, -26, -6, 16, 0, 0, 0.14, -0.06, 0.12],
    [0.25, -6, 0, 16, 0, 0, 0.12, 0, 0.06],
  ],
  pre: [
    R(-0.34, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.2, 'body', [-0.3, 1.28, 0.16], [-0.3, 0.85, -0.3], [0.2, 0.25, 0.95], [0.4, -1, 0.1], [0.6, 0.45, 0.4]),
    R(-0.12, 'body', [-0.32, 1.3, 0.12], [-0.32, 0.82, -0.35], [0.2, 0.25, 0.95], [0.4, -1, 0.1], [0.7, 0.5, 0.5]),
  ],
  post: [
    R(0.1, 'body', [-0.2, 1.14, 0.64], [-0.5, 0.75, 0.15], [0.2, 0.25, 0.95], [0.3, -1, 0.1], [0.8, 0.8, 0.5]),
    R(0.25, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.34, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.1, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(0.04, 0, 'body', [-0.42, 1.2, -0.02], [-0.5, -0.2, -0.8], [-0.6, 0.3, 0.2], [-0.4, -1, 0.2]),
    O(0.14, 0, 'body', [-0.52, 1.18, -0.16], [-0.5, -0.2, -0.8], [-0.6, 0.3, 0.2], [-0.4, -1, 0.2]),
    O(0.25, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [0.04, 0.34, -32, 0.3], off: [-0.3, -0.06, -20, 0.3] },
    steps: [{ t: -0.18, foot: 0, to: [0.04, 0.34, -32], rel: 0.35, dur: 0.2, h: 0.06 }],
    lock: [-0.04, 0.12],
    heel: { hit: [[0, 0]], off: [[-0.1, 0], [0.05, 18]] },
    pivot: { hit: [-1, -1], off: [-1, -1] },
    pivotYaw: { hit: [[0, 0]], off: [[0, 0]] },
    recover: [],
  },
  look: [-0.12, 0.12],
};

const overhead = {
  side: 1,
  grip: 'continental',
  offGrip: 'throat',
  tA: -0.13,
  tB: 0.16,
  jump: 0.42,
  jumpVMax: 1.33, // m/s: pelvis rate limit through the take-off and landing (1.5 cm a frame at 90 Hz)
  airScale: (y) => clamp((y - 2.05) / 0.7, 0.15, 1.15),
  speed: [30, 46],
  handFrac: 0.28,
  rise: () => -3,
  face: () => -2,
  droop: () => -78,
  reach: [0.5, 0.565],
  contactPole: [0.6, -0.3, -0.5],
  adapt: { lowDrop: 0.55, lowPitch: 8, highRise: 0.1, highBend: 0 },
  trunk: [
    [-0.9, 0, 0, 14, 0, 0, 0.1, 0, 0],
    [-0.7, 50, 40, 6, -4, -6, 0.07, 0.02, -0.04],
    [-0.4, 58, 46, 2, -10, -14, 0.08, 0.04, -0.06],
    [-0.2, 56, 44, 0, -14, -18, 0.11, 0.06, -0.06],
    [-0.1, 40, 36, 2, -12, -16, 0.06, 0.05, -0.02],
    [0, 8, 10, 12, 0, -14, 0.0, 0.02, 0.06],
    [0.12, -12, -10, 26, 6, -4, 0.02, 0, 0.12],
    [0.3, -22, -18, 30, 6, 0, 0.07, 0, 0.14],
    [0.5, -4, -6, 18, 0, 0, 0.1, 0, 0.06],
  ],
  pre: [
    R(-0.9, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.6, 'body', [0.2, 1.66, -0.1], [0.05, 0.9, -0.4], [0.25, 0.4, 0.9], [0.9, 0.0, -0.4]),
    R(-0.3, 'body', [0.22, 1.72, -0.14], [0.1, 0.95, -0.3], [0.3, 0.3, 0.9], [0.9, 0.0, -0.3]),
    R(-0.13, 'body', [0.22, 1.62, -0.22], [0.0, -0.75, -0.66], [0.9, 0.1, -0.2], [0.8, 0.3, -0.4], [0.2, 0.3, 0]),
  ],
  post: [
    R(0.16, 'body', [0.06, 1.42, 0.62], [0.0, -0.6, 0.8], [-0.9, -0.3, 0.2], [0.6, -0.8, 0.2], [0.3, 0.4, 0.3]),
    R(0.32, 'body', [-0.24, 0.98, 0.32], [-0.55, -0.6, -0.55], [-0.6, 0.2, 0.75], [0.3, -1, 0.3], [0.1, 0.1, 0.1]),
    R(0.5, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.9, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.7, 0.2, 'body', [0.08, 1.9, 0.42], [0.1, 0.95, 0.2], [0.3, 0, 1], [-0.6, -0.4, -0.2]),
    O(-0.4, 0, 'body', [0.16, 2.08, 0.5], [0.15, 0.95, 0.2], [0.3, 0, 1], [-0.6, -0.4, -0.2]),
    O(-0.14, 0, 'body', [0.14, 2.0, 0.5], [0.15, 0.95, 0.2], [0.3, 0, 1], [-0.6, -0.4, -0.2]),
    O(0.02, 0, 'body', [-0.18, 1.3, 0.3], [0.1, -0.5, 0.8], [0.8, 0, -0.3], [-0.6, -1, -0.2]),
    O(0.2, 0, 'body', [-0.3, 1.0, 0.14], [0.1, -0.8, 0.4], [0.8, 0, -0.3], [-0.6, -1, -0.2]),
    O(0.5, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [0.3, -0.34, 80, 0.2], off: [-0.12, 0.16, 45, 0.2] },
    steps: [
      { t: -0.8, foot: 0, to: [0.3, -0.34, 80], rel: 0.2, dur: 0.24, h: 0.07 },
      { t: -0.6, foot: 1, to: [-0.12, 0.16, 45], rel: 0.2, dur: 0.22, h: 0.05 },
      // scissor kick: push off the back leg, the legs switch in the air,
      // land on the off foot, then the hitting leg comes through
      { t: -0.28, foot: 0, to: [0.22, 0.28, 30], rel: 0.1, dur: 0.72, h: 0.5, toe: 0.5, air: true },
      { t: -0.24, foot: 1, to: [-0.16, -0.12, 40], rel: 0.1, dur: 0.48, h: 0.42, toe: 0.4, air: true },
    ],
    lock: [-0.4, 0.45],
    heel: { hit: [[-0.3, 0], [-0.18, 30]], off: [[-0.3, 0], [-0.14, 25]] },
    pivot: { hit: [-1, -1], off: [-1, -1] },
    pivotYaw: { hit: [[0, 0]], off: [[0, 0]] },
    recover: [],
  },
  look: [-0.5, 0.12],
};

// Serve: the 8-stage model. Start side-on, ball and racket together; toss arm
// lifts and releases at -release at serveReleasePoint; knee bend and trophy
// position; racket drop; leg drive off the ground; contact at full extension;
// pronation; land on the front foot inside the court; recovery.
const SR = STROKES.serve.release;
const serve = {
  side: 1,
  grip: 'continental',
  offGrip: 'throat',
  tA: -0.12,
  tB: 0.17,
  jump: 0.3,
  jumpVMax: 1.33,
  airScale: (y) => clamp((y - 2.42) / 0.33, 0.35, 1.2),
  speed: [30, 50],
  handFrac: 0.26,
  rise: (ts) => lerp(4, 28, clamp(ts, 0, 1)),
  face: () => -3,
  droop: () => -76,
  reach: [0.535, 0.568],
  contactPole: [0.6, -0.2, -0.5],
  adapt: { lowDrop: 0.9, lowPitch: 0, highRise: 0.4, highBend: 0 },
  // knee bend to ~65 deg into the trophy, then one long, even leg drive into
  // the jump (pelvis rising ~0.35 m at ~1 m/s: smooth at 72 Hz too), and a
  // landing that bends the front knee
  trunk: [
    [-2.0, 62, 22, 6, 0, 0, 0.04, -0.02, -0.06],
    [-1.6, 66, 22, 10, 0, 2, 0.05, -0.04, -0.1],
    [-1.25, 68, 24, 4, -2, -4, 0.06, 0.02, 0.0],
    [-1.0, 72, 28, 0, -6, -12, 0.09, 0.06, 0.06],
    [-0.78, 77, 33, -2, -12, -19, 0.145, 0.09, 0.09],
    [-0.62, 79, 35, -2, -16, -21, 0.16, 0.11, 0.11],
    [-0.5, 80, 36, -2, -18, -22, 0.15, 0.12, 0.12],
    [-0.38, 77, 36, -2, -18, -22, 0.11, 0.12, 0.13],
    [-0.26, 66, 35, -1, -17, -21, 0.03, 0.11, 0.16],
    [-0.14, 49, 28, 2, -12, -19, -0.07, 0.085, 0.2],
    [-0.06, 32, 17, 5, -6, -17, -0.145, 0.065, 0.26],
    [0, 16, 6, 10, 0, -16, -0.185, 0.05, 0.3],
    [0.1, -2, -8, 22, 7, -7, -0.16, 0.03, 0.4],
    [0.2, -11, -14, 30, 9, -2, -0.08, 0.01, 0.48],
    [0.32, -16, -16, 34, 10, 0, 0.02, 0.0, 0.54],
    [0.45, -18, -16, 32, 6, 0, 0.08, 0.0, 0.56],
    [0.7, -6, -4, 16, 0, 0, 0.1, 0.0, 0.5],
  ],
  pre: [
    R(-2.0, 'body', [0.02, 1.02, 0.32], [-0.05, 0.42, 0.9], [-1, 0.1, 0], [0.6, -1, -0.2]),
    R(-1.6, 'body', [0.16, 0.86, 0.12], [-0.05, -0.2, 0.98], [-1, 0.0, 0], [0.6, -1, -0.2]),
    R(-1.25, 'body', [0.4, 0.96, -0.18], [0.1, -0.6, -0.8], [0.0, 0.8, -0.6], [0.7, -0.6, -0.4]),
    // the racket never parks: up into the trophy (tip rising through
    // vertical), on over the head, then falling behind the back into the drop
    R(-0.95, 'body', [0.41, 1.14, -0.3], [0.12, -0.3, -0.95], [0.6, 0.75, 0.1], [0.9, -0.6, -0.3]),
    R(-0.7, 'body', [0.38, 1.42, -0.33], [0.15, 0.45, -0.88], [0.8, 0.4, 0.3], [0.9, -0.2, -0.35]),
    R(-0.5, 'body', [0.33, 1.6, -0.31], [0.08, 0.9, -0.42], [0.75, 0.25, 0.6], [0.9, 0.0, -0.4]),
    R(-0.36, 'body', [0.31, 1.66, -0.3], [0.02, 0.98, -0.16], [0.7, 0.2, 0.7], [0.9, 0.1, -0.4]),
    R(-0.25, 'body', [0.3, 1.68, -0.28], [-0.02, 0.72, -0.7], [0.85, 0.1, 0.5], [0.9, 0.15, -0.35]),
    R(-0.17, 'body', [0.3, 1.66, -0.26], [0.03, 0.15, -0.99], [0.95, 0.0, 0.2], [0.85, 0.3, -0.35]),
    R(-0.12, 'body', [0.3, 1.62, -0.24], [0.05, -0.85, -0.5], [0.95, 0.0, 0.2], [0.8, 0.4, -0.4], [0.3, 0.3, 0.2]),
  ],
  post: [
    R(0.17, 'body', [0.08, 1.68, 0.78], [0.25, -0.55, 0.8], [-0.95, -0.2, 0.15], [0.6, -0.6, 0.3], [0.3, 0.3, 0.3]),
    R(0.36, 'body', [-0.3, 0.92, 0.6], [-0.55, -0.7, -0.4], [-0.6, 0.4, 0.7], [0.3, -1, 0.3], [0.1, 0.1, 0.1]),
    R(0.7, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  // toss: down together, up together, release at serveReleasePoint, arm stays up
  // pointing at the ball through the trophy, then tucks in.
  off: [
    O(-2.0, 0, 'body', [-0.06, 1.13, 0.6], [0.2, 0.3, 0.9], [0.1, 1, -0.3], [-0.6, -1, -0.3], 1),
    O(-1.6, 0, 'body', [-0.08, 0.94, 0.42], [0.1, -0.4, 0.9], [0.1, 1, 0.3], [-0.5, -1, -0.5], 1),
    O(-1.3, 0, 'body', [-0.1, 1.24, 0.44], [0.1, 0.7, 0.7], [0.2, -0.2, 1], [-0.6, -1, -0.4], 1),
    O(-SR - 0.12, 0, 'body', [-0.09, 1.58, 0.41], [0.1, 0.9, 0.4], [0.2, -0.2, 1], [-0.6, -1, -0.3], 1),
    O(-SR, 0, 'body', [-0.08, 1.95, 0.38], [0.1, 0.95, 0.25], [0.2, 0.2, 1], [-0.7, -0.6, -0.3], 1),
    O(-SR + 0.2, 0, 'body', [-0.04, 2.18, 0.4], [0.1, 0.98, 0.15], [0.3, 0.2, 1], [-0.8, -0.3, -0.3], 1),
    O(-0.3, 0, 'body', [0.0, 2.16, 0.42], [0.1, 0.98, 0.15], [0.3, 0.2, 1], [-0.8, -0.3, -0.3], 0.6),
    O(-0.12, 0, 'body', [-0.12, 1.62, 0.42], [0.2, 0.2, 0.95], [0.8, 0, -0.3], [-0.7, -1, -0.2], 0),
    O(0.04, 0, 'body', [-0.3, 1.26, 0.26], [0.1, -0.6, 0.8], [0.8, 0, -0.3], [-0.6, -1, -0.2], 0),
    O(0.3, 0, 'body', [-0.32, 1.0, 0.32], [0.1, -0.9, 0.3], [0.8, 0, -0.3], [-0.5, -1, -0.3], 0),
    O(0.7, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5], 0),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [0.2, -0.3, 92, 0], off: [-0.12, 0.1, 48, 0] },
    steps: [
      // platform: the back foot slides up beside the front foot while loading
      { t: -1.15, foot: 0, to: [0.06, -0.08, 80], rel: 0, dur: 0.32, h: 0.025 },
      // leg drive: both feet leave the ground, land on the front foot in the court
      { t: -0.2, foot: 1, to: [0.0, 0.62, 30], rel: 0, dur: 0.44, h: 0.28, toe: 0.5, air: true },
      { t: -0.21, foot: 0, to: [0.3, 0.42, 40], rel: 0, dur: 0.66, h: 0.4, toe: 0.6, air: true },
    ],
    lock: [-1.4, 0.5],
    heel: { hit: [[-0.9, 0], [-0.6, 25], [-0.3, 35]], off: [[-0.7, 0], [-0.35, 18], [-0.2, 30]] },
    pivot: { hit: [-1, -1], off: [-1, -1] },
    pivotYaw: { hit: [[0, 0]], off: [[0, 0]] },
    recover: [{ t: 0.45, foot: 1, to: [-0.15, 0.55, 10], rel: 0, dur: 0.24, h: 0.06 }],
  },
  look: [-0.12, 0.08],
};

export const STROKE_DEFS = { forehand, backhand, slice, forehandVolley, backhandVolley, overhead, serve };

// --- trunk ------------------------------------------------------------------
const TR = { pYaw: 0, cYaw: 1, pitch: 2, arch: 3, bend: 4, drop: 5, sx: 6, sz: 7 };
const _tr = new Float64Array(8);
// Knee drop (pelvis below standing) is soft-limited: linear up to DROP_SOFT,
// then saturating at DROP_SOFT + DROP_RANGE (pelvis ~0.52 m, a full lunge).
const DROP_SOFT = 0.33;
// Widest stroke stance (m between the balls of the feet).
const STANCE_MAX = 0.92;
const LUNGE_X = 0.32;
// How far (m) the stroke stance follows the contact point away from its
// nominal spot. The brain may still be metres from the ball when the stroke
// starts; the stance is taken where the body is.
const STANCE_FOLLOW_X = 0.45;
const STANCE_FOLLOW_Z = 0.4;
const DROP_RANGE = DIM.pelvisHeight - 0.52 - DROP_SOFT;

// Trunk channels (radians / metres) -> PoseParams trunk fields
function applyTrunk(p, ch) {
  p.pelvis.set(ch[TR.sx], DIM.pelvisHeight - ch[TR.drop], ch[TR.sz]);
  p.pelvisYaw = ch[TR.pYaw];
  p.spineYaw = ch[TR.cYaw] * 0.45;
  p.chestYaw = ch[TR.cYaw] * 0.55;
  p.pelvisPitch = ch[TR.pitch] * 0.4;
  p.spinePitch = ch[TR.pitch] * 0.35;
  p.chestPitch = ch[TR.pitch] * 0.25 + ch[TR.arch];
  p.pelvisBend = ch[TR.bend] * 0.3;
  p.spineBend = ch[TR.bend] * 0.35;
  p.chestBend = ch[TR.bend] * 0.35;
}

// --- compile the definitions (once, at load) -----------------------------------
const _P = new PoseParams();
const _cp = new THREE.Vector3();
const _cq = new THREE.Quaternion();
const _cqi = new THREE.Quaternion();
const _v = new THREE.Vector3();

function compile(def, type) {
  const deg = (row) => [row[0], row[1] * DEG, row[2] * DEG, row[3] * DEG, row[4] * DEG, row[5] * DEG, row[6], row[7], row[8]];
  def.type = type;
  def.trunkTrack = new Track(def.trunk.map(deg));
  const c = BODY.contact[type];
  def.nominal = new THREE.Vector3(c.side, c.idealY, c.forward);
  def.ideal = c.idealY;
  const toChest = (t, vec, isPoint) => {
    def.trunkTrack.eval(t, _tr);
    applyTrunk(_P, _tr);
    chestFrame(_P, _cp, _cq);
    _cqi.copy(_cq).invert();
    _v.set(vec[0], vec[1], vec[2]);
    if (isPoint) _v.sub(_cp);
    _v.applyQuaternion(_cqi);
    return [_v.x, _v.y, _v.z];
  };
  const toBody = (t, vec) => {
    def.trunkTrack.eval(t, _tr);
    applyTrunk(_P, _tr);
    chestFrame(_P, _cp, _cq);
    _v.set(vec[0], vec[1], vec[2]).applyQuaternion(_cq).add(_cp);
    return [_v.x, _v.y, _v.z];
  };
  const racketRows = (keys) =>
    keys.map((k) => {
      const chest = k.sp === 'chest';
      const h = chest ? k.h : toChest(k.t, k.h, true);
      const a = chest ? k.a : toChest(k.t, k.a, false);
      const f = chest ? k.f : toChest(k.t, k.f, false);
      const pole = chest ? k.pole : toChest(k.t, k.pole, false);
      return [k.t, ...h, ...a, ...f, ...pole, ...k.w];
    });
  def.preTrack = new Track(racketRows(def.pre));
  def.postTrack = new Track(racketRows(def.post));
  def.offTrack = new Track(
    def.off.map((k) => {
      const chest = k.sp === 'chest';
      const h = chest ? k.h : toChest(k.t, k.h, true);
      const hb = chest ? toBody(k.t, k.h) : k.h;
      const fing = chest ? k.fing : toChest(k.t, k.fing, false);
      const palm = chest ? k.palm : toChest(k.t, k.palm, false);
      const pole = chest ? k.pole : toChest(k.t, k.pole, false);
      return [k.t, k.on, ...h, ...fing, ...palm, ...pole, k.body, ...hb];
    }),
  );
  def.offGripTrack = new Track(def.offGripYs.map((r) => [r[0], r[1]]));
  const ft = def.feet;
  def.heelTracks = [new Track(ft.heel.hit.map((r) => [r[0], r[1] * DEG])), new Track(ft.heel.off.map((r) => [r[0], r[1] * DEG]))];
  def.pivotYawTracks = [new Track(ft.pivotYaw.hit.map((r) => [r[0], r[1] * DEG])), new Track(ft.pivotYaw.off.map((r) => [r[0], r[1] * DEG]))];
  def.events = [...ft.steps, ...ft.recover].sort((a, b) => a.t - b.t);
  def.start = strokeStart(type);
  def.end = STROKES[type].follow;
  def.gripQ = GRIP[def.grip];
  def.offGripQ = GRIP[def.offGrip];
  return def;
}
for (const [type, def] of Object.entries(STROKE_DEFS)) compile(def, type);

// --- the stroke layer -----------------------------------------------------------
const _pre = new Float64Array(15);
const _off = new Float64Array(18);
const _one = new Float64Array(1);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _ph = new Float64Array(2); // searchShaft: angle in, violation / distance out
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _sh = new THREE.Vector3();
const _w = new THREE.Vector3();
const _palm = new THREE.Vector3();

export class StrokeLayer {
  constructor() {
    this.params = new PoseParams();
    this.req = new FootRequest();
    this.active = false;
    this.def = null;
    this.type = null;
    this.t0 = 0;
    this.lastT = 0;
    this.tau = 0;
    this.tA = -0.2;
    this.firedUpTo = -Infinity;
    this.look = new THREE.Vector3();
    this.lookWeightContact = 0;
    // contact solution (body space)
    this.C = new THREE.Vector3();
    this.V = new THREE.Vector3();
    this.Vh = new THREE.Vector3();
    this.VhDir = new THREE.Vector3();
    this.n = new THREE.Vector3();
    this.aC = new THREE.Vector3();
    this.Qc = new THREE.Quaternion();
    this.Hc = new THREE.Vector3();
    this.axis = new THREE.Vector3(0, 1, 0);
    this.omega = 0;
    this.lunge = new THREE.Vector3();
    this.lungeDrop = 0;
    // forward swing
    this.Hlag = new THREE.Vector3();
    this.Qlag = new THREE.Quaternion();
    this.Elag = new THREE.Quaternion();
    this.lam = 1;
    this.pExp = 2;
    this.B = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.pH = 1;
    this.Hpost = new THREE.Vector3();
    this.Qpost = new THREE.Quaternion();
    this.Epost = new THREE.Quaternion();
    this.lamF = 1;
    this.qExp = 2;
    this.BF = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.qH = 1;
    this.poleLag = new THREE.Vector3();
    this.polePost = new THREE.Vector3();
    this.poleC = new THREE.Vector3();
    this.reachErr = 0; // > 0 when the contact is beyond reach
    this.phiPrev = 0; // last frame's contact shaft angle (see solveContact)
    this.contactRise = 0; // pelvis above standing height at contact (m)
    this.phiValid = false;
    // running stroke (the body still moving fast into the ball): 0..1 and
    // the trunk lean / hip heading it brings (body space, smoothed)
    this.run = 0;
    this.runSpeed = 0;
    this.runInit = false;
    this.runHip = 0;
    this.runLean = 0;
    this.runPitch = 0;
    this.ankles = [new THREE.Vector3(), new THREE.Vector3()];
    this._footTmp = [new FootState(1), new FootState(-1)];
  }

  // Starts a new stroke instance from the PlayerPose stroke.
  begin(stroke) {
    const def = STROKE_DEFS[stroke.type];
    this.active = true;
    this.def = def;
    this.type = stroke.type;
    this.t0 = stroke.t;
    this.lastT = stroke.t;
    this.firedUpTo = -Infinity;
    this.phiValid = false;
    // A rushed start compresses the windup; with less time than the forward
    // swing needs, the analytic swing itself is shortened (real time).
    const late = stroke.t > def.tA - 0.1;
    this.tA = late ? Math.max(def.tA, Math.min(-0.06, stroke.t + 0.08)) : def.tA;
  }

  // PlayerPose time -> authored clip time. From this.tA on the clip runs in
  // real time (the analytic swing); before it the windup [t0, tA] is squeezed
  // onto [start, def.tA] when the stroke began late. The serve keeps the toss
  // release on its exact time.
  warp(t) {
    const def = this.def;
    if (t >= this.tA) return t;
    const t0 = Math.min(this.t0, this.tA - 0.05);
    if (t0 <= def.start && this.tA === def.tA) return t;
    const t0c = Math.max(t0, def.start);
    if (this.type === 'serve') {
      const rel = -STROKES.serve.release;
      if (t0c < rel - 0.25) {
        if (t >= rel) return t;
        const u = (t - t0c) / (rel - t0c);
        return def.start + clamp(u, 0, 1) * (rel - def.start);
      }
    }
    // compress the windup at most 1.8x; with less time than that, play only
    // its last part (a compact take-back) and let the fade-in cover the rest
    const ws = Math.max(def.start, def.tA - (this.tA - t0c) * 1.8);
    const u = (t - t0c) / (this.tA - t0c);
    return ws + clamp(u, 0, 1) * (def.tA - ws);
  }

  // Trunk at clip time tau with the contact adaptation applied.
  trunkAt(tau, p) {
    const def = this.def;
    def.trunkTrack.eval(tau, _tr);
    const env = this.adaptEnvelope(tau);
    const low = Math.max(0, def.ideal - this.C.y);
    const high = Math.max(0, this.C.y - def.ideal);
    const ad = def.adapt;
    const run = this.run;
    // running: a lighter knee bend, more of a low ball taken by the trunk
    if (_tr[TR.drop] > 0) _tr[TR.drop] *= 1 - 0.4 * run;
    _tr[TR.drop] += env * (ad.lowDrop * (1 - 0.3 * run) * low - ad.highRise * high);
    _tr[TR.pitch] += env * ad.lowPitch * (1 + 0.35 * run) * DEG * low;
    _tr[TR.bend] += env * ad.highBend * DEG * high;
    const lw = this.lungeEnvelope(tau);
    _tr[TR.sx] += lw * this.lunge.x;
    _tr[TR.sz] += lw * this.lunge.z;
    _tr[TR.drop] += lw * this.lungeDrop;
    if (run > 0) {
      // lean into the run (side bend toward it, a little forward), hips
      // opened toward the travel with the shoulders kept where the stroke
      // has them (the racket keys ride on the chest)
      const re = this.runEnv(tau) * run;
      _tr[TR.bend] += re * this.runLean;
      _tr[TR.pitch] += re * this.runPitch;
      const dy = re * 0.5 * clamp(this.runHip - _tr[TR.pYaw], -1.05, 1.05);
      _tr[TR.pYaw] += dy;
      _tr[TR.cYaw] -= dy;
    }
    // the knees bend at most to a full lunge (pelvis ~0.52 m), reached softly
    const d = _tr[TR.drop];
    if (d > DROP_SOFT) _tr[TR.drop] = DROP_SOFT + DROP_RANGE * Math.tanh((d - DROP_SOFT) / DROP_RANGE);
    applyTrunk(p, _tr);
  }

  // How much of the running-stroke trunk applies at clip time tau: through
  // the stroke, fading out over the follow-through.
  runEnv(tau) {
    const def = this.def;
    return ramp(tau, def.start, def.start + 0.2) * (1 - ramp(tau, def.end - 0.3, def.end));
  }

  // Root speed / heading -> the running-stroke amounts (body space).
  updateRun(dt, root) {
    root.dirWorldToBody(root.velocity, _d);
    const sp = Math.sqrt(_d.x * _d.x + _d.z * _d.z);
    const k = this.runInit ? 1 - Math.exp(-10 * dt) : 1;
    this.runInit = true;
    this.runSpeed += (sp - this.runSpeed) * k;
    // jumping strokes play their own footwork until they have landed
    this.run = ramp(this.runSpeed, 1.3, 2.8);
    if (this.def.jump !== undefined) this.run *= ramp(this.tau, 0.28, 0.42);
    if (sp > 0.3) {
      const heading = Math.atan2(_d.x, _d.z); // + toward the hitting side
      const ah = Math.abs(heading);
      const hipT = ah < 115 * DEG ? clamp(heading, -100 * DEG, 100 * DEG) : Math.sign(heading) * 80 * DEG;
      this.runHip += (hipT - this.runHip) * k;
      const lean = clamp(_d.x / 4.5, -1, 1) * 12 * DEG;
      const pitch = clamp(_d.z / 4.5, -0.6, 1) * 8 * DEG;
      this.runLean += (lean - this.runLean) * k;
      this.runPitch += (pitch - this.runPitch) * k;
    }
  }

  // serve/overhead: the shoulder girdle rises with the arm above the head
  girdleAt(tau, out) {
    out.set(0, 0, 0);
    if (this.type === 'serve' || this.type === 'overhead') {
      const up = ramp(tau, this.def.start + 0.6, -0.4) * (1 - ramp(tau, 0.1, 0.4));
      out.set(0, 0.05 * up, 0.012 * up);
    }
    return out;
  }

  adaptEnvelope(tau) {
    const def = this.def;
    return ramp(tau, def.start, def.start + 0.35) * (1 - ramp(tau, def.end - 0.25, def.end));
  }

  lungeEnvelope(tau) {
    // (a jump for a high ball rises over a longer time: the pelvis may move
    // at most jumpVMax, see PlayerBody)
    const t0 = this.def.jump !== undefined ? this.def.tA - 0.6 : this.def.tA - 0.25;
    return ramp(tau, t0, -0.04) * (1 - ramp(tau, 0.12, this.def.end));
  }

  // Racket key (pre or post track) at clip time -> grip point + orientation (body space)
  racketKey(track, tau, outH, outQ, outPole) {
    track.eval(tau, _pre);
    this.trunkAt(tau, _P);
    chestFrame(_P, _cp, _cq);
    outH.set(_pre[0], _pre[1], _pre[2]).applyQuaternion(_cq).add(_cp);
    // follow part of the contact offset from the nominal contact
    _d.subVectors(this.C, this.def.nominal);
    outH.x += _d.x * _pre[12];
    outH.y += _d.y * _pre[13];
    outH.z += _d.z * _pre[14];
    _a.set(_pre[3], _pre[4], _pre[5]).applyQuaternion(_cq);
    _b.set(_pre[6], _pre[7], _pre[8]).applyQuaternion(_cq);
    quatFromYZ(_a, _b, outQ);
    if (outPole) outPole.set(_pre[9], _pre[10], _pre[11]).applyQuaternion(_cq);
  }

  // --- contact solve -------------------------------------------------------
  solveContact(stroke, root, stepper) {
    const def = this.def;
    root.worldToBody(stroke.contactPoint, this.C);
    // outgoing direction in body space
    root.dirWorldToBody(stroke.swingDir, _d);
    if (_d.lengthSq() < 1e-8) _d.set(0, 0, 1);
    _d.normalize();
    const elev = Math.asin(clamp(_d.y, -0.95, 0.95));
    _e.set(_d.x, 0, _d.z);
    if (_e.lengthSq() < 1e-6) _e.set(0, 0, 1);
    _e.normalize(); // heading
    const ts = clamp(stroke.topspin ?? 0.5, -1, 1);
    const beta = elev + def.rise(ts) * DEG;
    const gamma = elev + def.face(ts) * DEG;
    const speed = lerp(def.speed[0], def.speed[1], clamp(stroke.power ?? 0.7, 0, 1));
    this.V.copy(_e).multiplyScalar(Math.cos(beta) * speed);
    this.V.y = Math.sin(beta) * speed;
    this.n.copy(_e).multiplyScalar(Math.cos(gamma));
    this.n.y = Math.sin(gamma);

    // string plane basis: e_side (toward the stroke's side), e_up
    const sideSign = def.side;
    _a.crossVectors(UP, this.n);
    if (_a.lengthSq() < 1e-6) _a.set(1, 0, 0);
    _a.normalize().multiplyScalar(sideSign);
    _b.crossVectors(this.n, _a).multiplyScalar(sideSign);
    if (_b.y < 0) _b.negate();
    const phi0 = -def.droop(this.C.y) * DEG;

    // lunge: when no shaft angle keeps the wrist within reach, shift the
    // pelvis (and the whole upper body) toward the ball and try again
    this.lunge.set(0, 0, 0);
    this.lungeDrop = 0;
    const maxRise = def.jump ?? 0.05;
    let best = phi0;
    this.girdleAt(0, _P.girdleHit);
    const legAware = (def.jump ?? 0) < 0.1 && this.predictAnkles(root, stepper);
    for (let it = 0; it < 5; it++) {
      this.trunkAt(0, _P);
      if (legAware) {
        // the feet decide how high the pelvis can be at contact (the
        // solver's own model: toe-off, the floor)
        // (running, the feet will have stepped again by then: no prediction)
        quatPelvis(_P, _q3);
        const drop = Math.min(0.25, SkeletonSolver.legDrop(_P, this.ankles, _q3, null, this._footTmp)) * (1 - ramp(this.run, 0.05, 0.3));
        _P.pelvis.y = Math.max(PELVIS_FLOOR, _P.pelvis.y - drop);
      }
      shoulderOf(_P, 1, _sh);
      best = this.searchShaft(phi0, _a, _b);
      if (this.reachErr <= 0.002) break;
      this.wristAt(best, _a, _b, _w);
      _w.sub(_sh);
      const d = _w.length();
      const push = d > this.def.reach[1] ? this.reachErr + 0.012 : -(this.reachErr + 0.012); // too far / too cramped
      _w.multiplyScalar(push / Math.max(d, 1e-6));
      // at most over the front foot: beyond that the trunk leans out (the
      // reach fix-up) and the feet stay under the body
      this.lunge.x = clamp(this.lunge.x + _w.x, -LUNGE_X, LUNGE_X);
      this.lunge.z = clamp(this.lunge.z + _w.z, -0.25, 0.42);
      this.lungeDrop = clamp(this.lungeDrop - _w.y, -maxRise, 0.15);
    }
    // Through the forward swing the shaft solution stays where it was (the
    // search may otherwise jump to the other side of a reach limit as the
    // body settles, ~30 deg in a frame); it drifts toward the natural droop
    // only along angles that stay within reach.
    if (this.phiValid && this.tau > this.tA - 0.12) {
      let ph = this.phiPrev;
      const tol = this.reachErr + 0.001;
      if (this.violation(ph, _a, _b) <= tol) {
        for (let k = 0; k < 6 && Math.abs(best - ph) > 1e-5; k++) {
          const next = ph + clamp(best - ph, -DEG, DEG);
          if (this.violation(next, _a, _b) > tol) break;
          ph = next;
        }
        best = ph;
      }
    }
    this.phiPrev = best;
    this.phiValid = true;
    this.contactShaft(best, _a, _b, this.aC);
    this.trunkAt(0, _P);
    this.contactRise = _P.pelvis.y - DIM.pelvisHeight; // > 0: in the air at contact
    quatFromYZ(this.aC, this.n, this.Qc);
    this.Hc.copy(this.C).addScaledVector(this.aC, -REACH_G);

    // split the head velocity: hand carries part, the racket rotation the rest
    _c.copy(this.aC).multiplyScalar(this.V.dot(this.aC)); // along the shaft
    _d.subVectors(this.V, _c); // across
    this.Vh.copy(_d).multiplyScalar(def.handFrac).add(_c);
    _d.multiplyScalar(1 - def.handFrac);
    this.axis.crossVectors(this.aC, _d).divideScalar(REACH_G);
    this.omega = this.axis.length();
    if (this.omega > 1e-6) this.axis.divideScalar(this.omega);
    else this.axis.set(0, 1, 0);
    // elbow direction at contact, chest relative
    chestFrame(_P, _cp, _cq);
    this.poleC.set(def.contactPole[0], def.contactPole[1], def.contactPole[2]).applyQuaternion(_cq);
  }

  // Ankles (body space) the feet will most likely have at contact: planted
  // feet where they are, stepping feet where they land.
  predictAnkles(root, stepper) {
    if (!stepper) return false;
    for (let i = 0; i < 2; i++) {
      const f = stepper.feet[i];
      const o = this._footTmp[i];
      if (f.swinging) {
        root.worldToBody(f.to, o.ball);
        root.dirWorldToBody(f.toDir, o.dir);
        o.pitch = 0;
      } else {
        o.ball.copy(stepper.out[i].ball);
        o.dir.copy(stepper.out[i].dir);
        o.pitch = stepper.out[i].pitch;
      }
      o.dir.y = 0;
      if (o.dir.lengthSq() < 1e-6) o.dir.set(0, 0, 1);
      o.dir.normalize();
      SkeletonSolver.ankleOf(o, this.ankles[i]);
    }
    return true;
  }

  contactShaft(phi, eSide, eUp, out) {
    return out.copy(eSide).multiplyScalar(Math.cos(phi)).addScaledVector(eUp, Math.sin(phi)).normalize();
  }

  // Shaft angle in the string plane nearest phi0 that keeps the wrist inside
  // the stroke's reach window from the shoulder (_sh). Sets this.reachErr.
  // (~100 evaluations per frame: the angle goes in and the violation comes
  // out through _ph, not as arguments / return values, which V8 boxes when it
  // does not inline the call)
  searchShaft(phi0, eSide, eUp) {
    let best = phi0;
    const v0 = this.violation(phi0, eSide, eUp);
    this.reachErr = 0;
    if (v0 <= 0) return best;
    let bestV = v0;
    const step = 3 * DEG;
    for (let k = 1; k <= 55; k++) {
      for (let si = 0; si < 2; si++) {
        const s = si === 0 ? 1 : -1;
        const ph = phi0 + s * k * step;
        _ph[0] = ph;
        this._violationBuf(eSide, eUp);
        const vv = _ph[1];
        if (vv < bestV) {
          bestV = vv;
          best = ph;
        }
        if (vv === 0) {
          // refine back toward phi0
          let lo = ph - s * step;
          let hi = ph;
          for (let r = 0; r < 8; r++) {
            const mid = (lo + hi) / 2;
            _ph[0] = mid;
            this._violationBuf(eSide, eUp);
            if (_ph[1] === 0) hi = mid;
            else lo = mid;
          }
          return hi;
        }
      }
    }
    this.reachErr = bestV;
    return best;
  }

  wristAt(phi, eSide, eUp, out) {
    this.wristDist(phi, eSide, eUp);
    return out.copy(_e);
  }

  // How far the wrist would be outside the stroke's reach window at contact
  violation(phi, eSide, eUp) {
    _ph[0] = phi;
    this._violationBuf(eSide, eUp);
    return _ph[1];
  }

  wristDist(phi, eSide, eUp) {
    _ph[0] = phi;
    this._wristDistBuf(eSide, eUp);
    return _ph[1];
  }

  // violation / wristDist with phi in _ph[0] and the result in _ph[1]
  _violationBuf(eSide, eUp) {
    this._wristDistBuf(eSide, eUp);
    const d = _ph[1];
    const r = this.def.reach;
    _ph[1] = d < r[0] ? r[0] - d : d > r[1] ? d - r[1] : 0;
  }

  _wristDistBuf(eSide, eUp) {
    const phi = _ph[0];
    // contactShaft (copy, multiplyScalar, addScaledVector, normalize), written out
    const cs = Math.cos(phi);
    const sn = Math.sin(phi);
    let cx = eSide.x * cs + eUp.x * sn;
    let cy = eSide.y * cs + eUp.y * sn;
    let cz = eSide.z * cs + eUp.z * sn;
    const k = 1 / (Math.sqrt(cx * cx + cy * cy + cz * cz) || 1);
    cx *= k;
    cy *= k;
    cz *= k;
    _c.x = cx;
    _c.y = cy;
    _c.z = cz;
    quatFromYZ(_c, this.n, _q);
    _q2.copy(_q).multiply(_qi.copy(this.def.gripQ).invert()); // hand
    _palm.x = DIM.palm[0];
    _palm.y = DIM.palm[1];
    _palm.z = DIM.palm[2];
    _palm.applyQuaternion(_q2);
    _e.copy(this.C).addScaledVector(_c, -REACH_G).sub(_palm);
    // _e.distanceTo(_sh), written out
    const dx = _e.x - _sh.x;
    const dy = _e.y - _sh.y;
    const dz = _e.z - _sh.z;
    _ph[1] = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  // --- forward swing set-up --------------------------------------------------
  setupSwing() {
    const def = this.def;
    const T = -this.tA;
    const Tf = def.tB;
    // lag pose
    this.racketKey(def.preTrack, def.tA, this.Hlag, this.Qlag, this.poleLag);
    // twist of the lag about the swing axis, the rest is a residual that fades
    _q.copy(this.Qlag).multiply(_qi.copy(this.Qc).invert()); // D
    let lam = -twistAngle(_q, this.axis);
    if (lam < 0) lam += Math.PI * 2 * (lam < -2.6 ? 1 : 0);
    lam = Math.max(lam, (this.omega * T) / 6, 0.35);
    this.lam = lam;
    _q2.setFromAxisAngle(this.axis, lam);
    this.Elag.copy(_q2).multiply(_q);
    this.pExp = (this.omega * T) / lam;
    // hand path
    const vh = this.Vh.length();
    const vd = this.VhDir.copy(this.Vh);
    if (vh > 1e-6) vd.divideScalar(vh);
    const chord = this.Hlag.distanceTo(this.Hc);
    const L2 = clamp(0.42 * chord, 0.04, 0.45);
    this.B[0].copy(this.Hlag);
    this.B[3].copy(this.Hc);
    this.B[2].copy(this.Hc).addScaledVector(vd, -L2);
    this.B[1].lerpVectors(this.Hlag, this.B[2], 0.35);
    this.B[1].y -= 0.04 * chord; // the hand drops a touch as the swing starts
    this.pH = (vh * T) / (3 * L2);

    // follow-through
    this.racketKey(def.postTrack, Tf, this.Hpost, this.Qpost, this.polePost);
    _q.copy(this.Qpost).multiply(_qi.copy(this.Qc).invert()); // Df
    let lamF = twistAngle(_q, this.axis);
    if (lamF < 0) lamF += Math.PI * 2 * (lamF < -2.6 ? 1 : 0);
    lamF = Math.max(lamF, (this.omega * Tf) / 5, 0.35);
    this.lamF = lamF;
    _q2.setFromAxisAngle(this.axis, -lamF);
    this.Epost.copy(_q2).multiply(_q);
    this.qExp = (this.omega * Tf) / lamF;
    const chordF = this.Hc.distanceTo(this.Hpost);
    const L2f = clamp(0.4 * chordF, 0.04, 0.45);
    this.BF[0].copy(this.Hc);
    this.BF[1].copy(this.Hc).addScaledVector(vd, L2f);
    this.BF[3].copy(this.Hpost);
    this.BF[2].lerpVectors(this.BF[1], this.Hpost, 0.65);
    this.qH = (vh * Tf) / (3 * L2f);
  }

  // Racket during the analytic window
  swingAt(tau, outH, outQ) {
    const def = this.def;
    if (tau <= 0) {
      const T = -this.tA;
      const u = clamp((tau - this.tA) / T, 0, 1);
      const sig = -this.lam * (1 - accelProfile(u, this.pExp));
      bezier(this.B, accelProfile(u, this.pH), outH);
      const r = (1 - u) * (1 - u);
      _q3.identity().slerp(this.Elag, r);
      _q.setFromAxisAngle(this.axis, sig);
      outQ.copy(_q).multiply(_q3).multiply(this.Qc);
    } else {
      const Tf = def.tB;
      const u = clamp(tau / Tf, 0, 1);
      const sig = this.lamF * decelProfile(u, this.qExp);
      bezier(this.BF, decelProfile(u, this.qH), outH);
      _q3.identity().slerp(this.Epost, u * u);
      _q.setFromAxisAngle(this.axis, sig);
      outQ.copy(_q).multiply(_q3).multiply(this.Qc);
    }
  }

  // --- per frame ----------------------------------------------------------------
  // Writes this.params / this.req. Returns false when the stroke has finished.
  update(dt, stroke, root, stepper) {
    const def = this.def;
    const tau = this.warp(stroke.t);
    this.tau = tau;
    this.updateRun(dt, root);
    this.solveContact(stroke, root, stepper);
    this.setupSwing();
    const p = this.params;
    this.trunkAt(tau, p);
    p.headPitch = 0;
    p.lookWeight = 1;
    this.girdleAt(tau, p.girdleHit);
    p.girdleOff.set(0, 0, 0);

    // racket
    if (stroke.t < this.tA) {
      this.racketKey(def.preTrack, tau, p.racketPos, p.racketQuat, p.hitPole);
    } else if (tau < def.tB) {
      this.swingAt(tau, p.racketPos, p.racketQuat);
      // elbow: lag pole -> contact pole -> follow pole
      if (tau <= 0) p.hitPole.lerpVectors(this.poleLag, this.poleC, smooth01((tau - this.tA) / -this.tA));
      else p.hitPole.lerpVectors(this.poleC, this.polePost, smooth01(tau / def.tB));
    } else {
      this.racketKey(def.postTrack, tau, p.racketPos, p.racketQuat, p.hitPole);
    }
    p.gripQuat.copy(def.gripQ);

    // off hand
    def.offTrack.eval(tau, _off);
    this.trunkAt(tau, _P);
    chestFrame(_P, _cp, _cq);
    p.offOnRacket = _off[0];
    p.offHandPos.set(_off[1], _off[2], _off[3]).applyQuaternion(_cq).add(_cp);
    const bw = clamp(_off[13], 0, 1);
    if (bw > 0) {
      _a.set(_off[14], _off[15], _off[16]);
      if (this.type === 'serve') {
        // the toss is exact: release at serveReleasePoint (body space)
        const R0 = SERVE_RELEASE_BODY;
        def.offTrack.eval(-STROKES.serve.release, _off);
        _a.x += R0.x - _off[14];
        _a.y += R0.y - _off[15];
        _a.z += R0.z - _off[16];
        def.offTrack.eval(tau, _off);
      }
      p.offHandPos.lerp(_a, bw);
    }
    _a.set(_off[4], _off[5], _off[6]).applyQuaternion(_cq);
    _b.set(_off[7], _off[8], _off[9]).applyQuaternion(_cq);
    quatFromYZ(_a, _b, p.offHandQuat);
    p.offPole.set(_off[10], _off[11], _off[12]).applyQuaternion(_cq);
    def.offGripTrack.eval(tau, _one);
    p.offGripY = _one[0];
    p.offGripQuat.copy(def.offGripQ);

    // look: lock on the contact point through the hit
    const lw = ramp(tau, def.look[0] - 0.08, def.look[0]) * (1 - ramp(tau, def.look[1], def.look[1] + 0.12));
    this.lookWeightContact = lw;
    root.bodyToWorld(this.C, this.look);
    if (this.type === 'serve' || this.type === 'overhead') {
      // watch the ball fall onto the contact point
      const k = clamp(-tau / 0.6, 0, 1);
      this.look.y += 0.6 * k;
    }

    this.updateFeet(dt, stroke, root, stepper, tau);
    this.lastT = stroke.t;
    return stroke.t < def.end;
  }

  updateFeet(dt, stroke, root, stepper, tau) {
    const def = this.def;
    const ft = def.feet;
    const r = this.req;
    _d.subVectors(this.C, def.nominal);
    const fk = 1 - this.run;
    _d.x = clamp(_d.x, -STANCE_FOLLOW_X, STANCE_FOLLOW_X) * fk;
    _d.z = clamp(_d.z, -STANCE_FOLLOW_Z, STANCE_FOLLOW_Z) * fk;
    const st = [ft.stance.hit, ft.stance.off];
    for (let i = 0; i < 2; i++) {
      const s = st[i];
      r.rest[i].set(s[0] + _d.x * s[3], 0, s[1] + _d.z * s[3]);
      const py = s[2] * DEG;
      r.restDir[i].set(Math.sin(py), 0, Math.cos(py));
      def.heelTracks[i].eval(tau, _one);
      r.restPitch[i] = _one[0];
    }
    // a ball further out is reached by the lunge and the arm, not by
    // planting the feet wider: the stance stays within STANCE_MAX
    const w = r.rest[0].distanceTo(r.rest[1]);
    if (w > STANCE_MAX) {
      _a.addVectors(r.rest[0], r.rest[1]).multiplyScalar(0.5);
      r.rest[0].sub(_a).multiplyScalar(STANCE_MAX / w).add(_a);
      r.rest[1].sub(_a).multiplyScalar(STANCE_MAX / w).add(_a);
    }
    r.maxStance = STANCE_MAX + 0.08;
    r.lat.set(1, 0, 0);
    r.shuffle = 0;
    r.walk = 0;
    r.auto = tau >= ft.lock[0] && tau <= ft.lock[1] ? 0 : 1;
    r.tol = 0.12;
    r.yawTol = 40 * DEG;
    r.stepHeight = 0.07;
    // scripted steps whose time has come (running into the ball, the gait
    // keeps stepping instead)
    const scripted = this.run < 0.5;
    for (let k = 0; k < def.events.length; k++) {
      const ev = def.events[k];
      if (ev.t > this.firedUpTo && ev.t <= tau) {
        if (tau - ev.t > ev.dur * 0.8 || !scripted) continue; // too late to play it
        _a.set(ev.to[0] + _d.x * ev.rel, 0, ev.to[1] + _d.z * ev.rel);
        const yaw = ev.to[2] * DEG;
        _b.set(Math.sin(yaw), 0, Math.cos(yaw));
        const h = ev.air && def.airScale ? ev.h * def.airScale(this.C.y) : ev.h;
        stepper.stepTo(ev.foot, root, _a, _b, ev.dur - (tau - ev.t), h, ev.toe ?? 0, 0.4);
      }
    }
    this.firedUpTo = Math.max(this.firedUpTo, tau);
    // pivot planted feet on the ball of the foot
    for (let i = 0; i < 2; i++) {
      const win = i === 0 ? ft.pivot.hit : ft.pivot.off;
      const f = stepper.feet[i];
      if (tau >= win[0] && tau <= win[1] && !f.swinging) {
        def.pivotYawTracks[i].eval(tau, _one);
        const target = _one[0];
        const prev = f.pivotAcc ?? 0;
        const dYaw = (target - prev) * (def.side > 0 ? 1 : 1);
        f.pivotAcc = target;
        // rotate the world toe direction about +y (body handedness via the root)
        root.rotateWorldDirAboutUp(f.dir, dYaw);
      } else if (!(tau >= win[0] && tau <= win[1])) f.pivotAcc = 0;
    }
  }
}

function bezier(B, s, out) {
  const u = 1 - s;
  const b0 = u * u * u;
  const b1 = 3 * u * u * s;
  const b2 = 3 * u * s * s;
  const b3 = s * s * s;
  out.set(
    b0 * B[0].x + b1 * B[1].x + b2 * B[2].x + b3 * B[3].x,
    b0 * B[0].y + b1 * B[1].y + b2 * B[2].y + b3 * B[3].y,
    b0 * B[0].z + b1 * B[1].z + b2 * B[2].z + b3 * B[3].z,
  );
  return out;
}

// serveReleasePoint in body space (it is defined relative to the feet and yaw)
const SERVE_RELEASE_BODY = (() => {
  const p = serveReleasePoint(new THREE.Vector3(), 0, 'left', new THREE.Vector3());
  // left-handed body facing +z is unmirrored: body x = world x
  return new THREE.Vector3(p.x, p.y, p.z);
})();
export { SERVE_RELEASE_BODY, REACH_G };
