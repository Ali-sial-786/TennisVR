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
import { DIM, PoseParams, FootState, SkeletonSolver, PELVIS_FLOOR, LEG_DROP, chestFrame, shoulderOf, RACKET_GRIP_Y, RACKET_HEAD_Y } from './skeleton.js';
import { FootRequest, STEP_ARGS, AIR_JOIN, SLIDE_FOOT } from './locomotion.js';
import { GRIP, OFF_GRIP_Y } from './poses.js';
import { Track } from './tracks.js';
import { seedDoubles } from '../core/shape.js';
import { quatFromYZ, quatPelvis, clamp, lerp, DEG, N, qAxisAngle, qSlerp, vNormalize, vLerp, vLerpVectors, vDistance } from './ik.js';

const REACH_G = RACKET_HEAD_Y - RACKET_GRIP_Y; // grip point to string-bed centre
const UP = new THREE.Vector3(0, 1, 0);

// 0 below a, 1 above b, smooth between
const ramp = (x, a, b) => {
  const u = clamp((x - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};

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
const READY_RACKET = { h: [0.06, -0.2, 0.24], a: [-0.3, 0.7, 0.6], f: [0.95, 0.1, 0.3] }; // (= poses.js athleticPose)

const forehand = {
  flowT: 0.05,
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
  // (last pass: from chest height up the head rises above the hand: held
  // level, a ball over ~1.25 m had the hand up beside the face, the racket
  // hanging from it and the elbow above the head)
  droop: (y) => lerp(clamp(lerp(42, -6, (y - 0.35) / 1.25), -10, 44), -38, ramp(y, 0.9, 1.3)),
  reach: [0.43, 0.54],
  // elbow at contact: down and back, a little out
  contactPole: [0.35, -1, -0.35],
  // (highPitch, highLift: over a high ball the trunk leans back and the
  // shoulder comes up, not the elbow)
  adapt: { lowDrop: 0.42, lowPitch: 22, highRise: 0.05, highBend: -10, highPitch: -18, highLift: 0.07 },
  // (round 8: ~5 cm more knee drop round the contact, ~17 deg more knee
  // flexion: from 24 m the contact read upright on straight legs; the
  // backhand's likewise)
  trunk: [
    [-0.77, 0, 0, 16, 0, 0, 0.1, 0, 0],
    [-0.6, 36, 38, 15, 0, -3, 0.11, 0.02, 0],
    [-0.45, 52, 50, 14, 0, -5, 0.12, 0.05, -0.02],
    [-0.3, 57, 52, 13, 0, -7, 0.15, 0.08, -0.03],
    [-0.22, 54, 56, 13, 0, -8, 0.17, 0.09, -0.03],
    [-0.12, 30, 44, 12, 0, -6, 0.175, 0.07, 0],
    [-0.05, 6, 30, 12, 0, -3, 0.16, 0.04, 0.03],
    [0, -6, 20, 12, 0, -1, 0.145, 0.03, 0.04],
    [0.1, -26, -6, 12, 0, 3, 0.13, 0.0, 0.05],
    // (the arm folds first, the trunk catches up with it and comes back)
    [0.22, -36, -20, 13, 0, 4, 0.12, -0.02, 0.05],
    [0.34, -41, -24, 13, 0, 4, 0.108, -0.02, 0.045],
    [0.5, -20, -12, 15, 0, 1, 0.1, 0, 0.02],
  ],
  pre: [
    R(-0.77, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.58, 'chest', [0.14, -0.18, 0.3], [-0.1, 0.85, 0.5], [0.95, 0.1, 0.1], [0.5, -1, -0.3]),
    R(-0.44, 'body', [0.34, 1.36, -0.14], [0.15, 0.9, -0.4], [0.9, -0.25, 0.3], [0.4, -0.7, -0.7]),
    R(-0.32, 'body', [0.42, 1.14, -0.2], [0.2, -0.2, -0.96], [0.5, -0.85, 0.1], [0.35, -0.8, -0.6], [0.2, 0.2, 0]),
    R(-0.22, 'body', [0.38, 0.97, -0.13], [0.15, -0.62, -0.77], [0.1, -0.78, 0.62], [0.35, -0.9, -0.45], [0.3, 0.35, 0.2]),
  ],
  // The finish (third review: the arm was held almost straight across the chest):
  // the arm runs out after the ball, then folds: the elbow bent ~100 degrees at
  // chest to chin height and pointing at the opponent, the hand past the off
  // side of the neck, the racket head dropping behind the off shoulder; it
  // settles while the trunk catches up and unwinds over the shoulder into the
  // ready position by ~0.8 s (past `follow` the body plays the keys on by itself,
  // PlayerBody's release). The first key only gives the second its direction of
  // travel: the keys take over from the swing between flowT and tB. Chest
  // space from the fold on: clear of the head, neck, chest and off arm.
  post: [
    // (heights ride on the chest, which a low ball has lowered already: following the
    // contact's height as well took the hand out of reach and the trunk dived after it)
    R(0.05, 'body', [0.482, 1.182, 0.971], [-0.562, 0.469, 0.682], [-0.185, 0.796, 0.577], [0.263, -0.635, 0.727], [0.7, 0, 0.6]),
    R(0.14, 'body', [-0.178, 1.232, 0.742], [-0.664, 0.514, -0.543], [-0.843, -0.254, 0.474], [-0.166, -0.636, 0.754], [0.3, 0, 0.3]),
    R(0.26, 'chest', [-0.165, 0.329, 0.127], [-0.349, 0.295, -0.89], [-0.613, 0.084, 0.786], [0.087, 0.252, 0.964]),
    R(0.38, 'chest', [-0.187, 0.275, 0.122], [-0.368, -0.243, -0.898], [-0.941, 0.009, 0.339], [0.276, 0.289, 0.916]),
    R(0.52, 'chest', [-0.188, 0.201, 0.205], [-0.57, -0.17, -0.804], [-0.688, -0.422, 0.59], [0.884, -0.18, 0.431]),
    R(0.66, 'chest', [-0.064, -0.033, 0.47], [-0.764, 0.491, -0.418], [-0.287, -0.32, 0.903], [-0.712, -0.515, -0.477]),
    R(0.82, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  // A flat drive: the same fold lower, the racket round the off upper arm.
  postFlat: [
    R(0.05, 'body', [0.248, 1.138, 0.956], [0.115, 0.726, 0.678], [0.253, 0.611, 0.75], [0.234, -0.682, 0.693], [0.7, 0, 0.6]),
    R(0.14, 'body', [-0.268, 1.302, 0.629], [-0.568, 0.371, -0.734], [0.361, -0.621, 0.696], [-0.359, -0.535, 0.765], [0.3, 0, 0.3]),
    R(0.26, 'chest', [-0.236, 0.191, 0.211], [-0.535, 0.305, -0.788], [-0.137, -0.258, 0.956], [0.138, 0.13, 0.982]),
    R(0.38, 'chest', [-0.21, 0.18, 0.203], [-0.595, -0.501, -0.628], [-0.949, 0.242, 0.203], [0.365, 0.064, 0.929]),
    R(0.52, 'chest', [-0.291, 0.1, 0.26], [-0.757, 0.132, -0.64], [0.251, -0.519, 0.817], [0.681, 0.731, 0.036]),
    R(0.66, 'chest', [-0.069, -0.114, 0.256], [-0.578, 0.707, -0.407], [-0.445, -0.667, 0.598], [0.098, -0.385, 0.918]),
    R(0.82, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  // Low across the body (second audit: one finish for every forehand): the
  // hand comes to the off hip, the racket past it. A flat ball off the front
  // foot, a high one swatted down.
  postWrap: [
    R(0.05, 'body', [0.28, 1.122, 0.895], [-0.36, 0.346, 0.866], [-0.188, -0.327, 0.926], [0.534, -0.323, 0.782], [0.7, 0, 0.6]),
    R(0.14, 'body', [-0.325, 1.179, 0.649], [-0.717, 0.609, -0.338], [0.349, -0.078, 0.934], [-0.606, -0.412, 0.68], [0.3, 0, 0.3]),
    R(0.26, 'chest', [-0.219, -0.069, 0.274], [-0.931, -0.143, -0.337], [-0.295, 0.436, 0.85], [-0.003, -0.546, 0.838]),
    R(0.38, 'chest', [-0.243, -0.095, 0.246], [-0.654, -0.644, -0.397], [-0.345, 0.535, 0.771], [0.232, 0.075, 0.97]),
    R(0.52, 'chest', [-0.209, -0.057, 0.335], [-0.954, -0.237, -0.186], [-0.157, 0.393, 0.906], [-0.289, -0.63, 0.721]),
    R(0.66, 'chest', [-0.169, -0.019, 0.295], [-0.971, 0.084, 0.223], [0.012, -0.096, 0.995], [-0.624, -0.527, 0.577]),
    R(0.82, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  // Over the head (the buggy whip), hit on the full run or dug out low and
  // late: straight up the back of the ball, the racket whips round behind the
  // head and comes back on the hitting side.
  postWhip: [
    R(0.05, 'body', [0.518, 1.322, 0.926], [-0.093, 0.992, 0.09], [-0.637, -0.285, 0.716], [-0.982, 0.048, 0.185], [0.7, 0, 0.6]),
    R(0.14, 'body', [0.31, 1.517, 0.543], [-0.571, 0.793, -0.212], [0.343, -0.263, 0.902], [-0.291, -0.761, 0.58], [0.3, 0, 0.3]),
    R(0.26, 'chest', [0.247, 0.629, 0.175], [-0.375, 0.361, -0.854], [-0.494, 0.605, 0.624], [0.654, 0.297, 0.696]),
    R(0.38, 'chest', [0.249, 0.558, 0.043], [-0.199, 0.03, -0.979], [0.257, 0.966, 0.019], [0.032, -0.406, 0.913]),
    R(0.52, 'chest', [0.511, 0.238, 0.226], [0.132, 0.647, -0.751], [0.669, 0.43, 0.607], [0.716, -0.506, 0.48]),
    R(0.66, 'chest', [0.17, -0.12, 0.38], [0.093, 0.83, 0.551], [0.604, -0.018, 0.797], [0.488, -0.752, 0.442]),
    R(0.82, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  // A return blocked back: the racket goes on after the ball, face to the
  // net, and stops in front.
  postBlock: [
    R(0.05, 'body', [0.534, 1.127, 0.824], [0.639, 0.721, 0.268], [-0.106, -0.18, 0.978], [0.298, -0.954, 0.016], [0.7, 0, 0.6]),
    R(0.14, 'body', [0.155, 1.139, 0.77], [-0.176, 0.748, 0.64], [0.277, -0.569, 0.774], [0.364, -0.869, 0.335], [0.3, 0, 0.3]),
    R(0.26, 'chest', [0.107, 0.048, 0.52], [0.387, 0.889, 0.245], [0.296, -0.501, 0.813], [0.118, -0.993, -0.012]),
    R(0.38, 'chest', [0.014, 0.015, 0.541], [-0.116, 0.926, 0.358], [-0.076, -0.264, 0.962], [0.254, -0.967, -0.002]),
    R(0.52, 'chest', [-0.01, -0.072, 0.442], [-0.557, 0.74, 0.376], [0.131, -0.328, 0.936], [-0.119, -0.983, -0.143]),
    R(0.66, 'chest', [-0.023, -0.131, 0.456], [-0.596, 0.803, -0.011], [0.566, -0.166, 0.808], [0.372, -0.75, -0.548]),
    R(0.82, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.77, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.58, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.36, 0, 'body', [0.74, 1.36, 0.34], [1, 0.05, 0.1], [0, -0.3, -1], [-0.1, -1, 0.5]),
    O(-0.2, 0, 'body', [0.7, 1.3, 0.46], [1, 0.0, 0.25], [0, -0.3, -1], [-0.1, -1, 0.5]),
    O(-0.06, 0, 'body', [0.06, 1.24, 0.38], [0.6, 0.2, 0.6], [-0.4, -0.5, -0.7], [-0.6, -1, 0]),
    O(0.08, 0, 'body', [-0.26, 1.14, 0.18], [0.2, 0.2, 1], [-0.9, -0.3, 0], [-0.6, -1, -0.4]),
    // tucked in front of the chest under the hitting arm; back on the throat as the racket comes round
    O(0.24, 0, 'chest', [-0.003, -0.261, 0.308], [0.7, 0.35, 0.3], [-0.2, -0.3, -0.9], [-0.579, -0.813, -0.065]),
    O(0.44, 0, 'chest', [-0.003, -0.261, 0.308], [0.7, 0.35, 0.3], [-0.2, -0.3, -0.9], [-0.579, -0.813, -0.065]),
    O(0.66, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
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
  flowT: 0.06,
  clear: [0.1, 0.12],
  across: 0.085,
  speed: [18, 31],
  handFrac: 0.32,
  rise: (ts) => (ts >= 0 ? lerp(8, 30, ts) : 8 + 16 * ts),
  face: (ts) => (ts >= 0 ? -lerp(1, 7, ts) : -4 * ts),
  droop: (y) => lerp(clamp(lerp(38, -4, (y - 0.35) / 1.1), -8, 40), -45, ramp(y, 1.2, 1.4)), // (as the forehand, from higher up: a two-hander takes a chest-high ball level)
  reach: [0.45, 0.54], // (the hands well out from the body: 0.38 had the elbow at 77 deg)
  contactPole: [-0.2, -0.9, -0.1],
  adapt: { lowDrop: 0.42, lowPitch: 20, highRise: 0.05, highBend: 8, highPitch: -12, highLift: 0.05 },
  trunk: [
    [-0.77, 0, 0, 16, 0, 0, 0.1, 0, 0],
    [-0.6, -40, -36, 15, 0, 2, 0.11, -0.02, 0],
    [-0.45, -62, -50, 14, 0, 4, 0.12, -0.05, -0.02],
    [-0.3, -66, -52, 14, 0, 5, 0.145, -0.06, -0.02],
    [-0.22, -62, -55, 14, 0, 5, 0.16, -0.05, 0],
    [-0.12, -44, -46, 14, 0, 3, 0.17, -0.05, 0.02],
    [-0.05, -30, -34, 13, 0, 1, 0.17, -0.07, 0.04],
    [0, -24, -24, 13, 0, 0, 0.16, -0.07, 0.05],
    [0.1, -8, -4, 12, 0, -2, 0.145, -0.08, 0.07],
    // (the chest turns on past the net, so that the hands get to the hitting
    // shoulder without the off arm being drawn through the neck)
    [0.22, 11, 24, 11, 0, -3, 0.125, -0.09, 0.1],
    [0.36, 21, 48, 12, 0, -3, 0.105, -0.07, 0.08],
    [0.5, 17, 27, 15, 0, -1, 0.1, -0.02, 0.03],
  ],
  pre: [
    R(-0.77, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
    R(-0.52, 'body', [-0.3, 1.04, 0.05], [-0.2, 0.7, -0.68], [0.6, 0.55, 0.6], [0.3, -1, 0.2]),
    R(-0.36, 'body', [-0.36, 1.02, -0.11], [-0.22, 0.55, -0.8], [0.5, 0.65, 0.55], [0.4, -1, 0.2]),
    R(-0.22, 'body', [-0.32, 0.92, -0.15], [-0.25, -0.35, -0.9], [0.3, -0.85, 0.35], [0.3, -1, 0], [0.3, 0.35, 0.2]),
  ],
  // The finish (third review: the hands finished high beside the chin, the off
  // arm in the neck): both arms out after the ball, then over the hitting
  // shoulder, the hands beside and in front of it, the elbows bent and forward,
  // the racket head behind the back; it settles and comes back round the front.
  // The first key gives the second its direction of travel (see the forehand).
  post: [
    R(0.05, 'body', [-0.168, 0.986, 0.741], [0.248, 0.639, 0.728], [0.17, -0.307, 0.936], [-0.545, -0.827, 0.138], [0.6, 0, 0.5]),
    R(0.15, 'body', [-0.06, 1.241, 0.698], [0.183, 0.983, -0.019], [0.221, -0.384, 0.897], [-0.094, -0.935, 0.342], [0.25, 0, 0.2]),
    R(0.27, 'chest', [0.244, 0.4, 0.197], [0.001, 0.497, -0.868], [0.68, 0.342, 0.648], [0.355, -0.243, 0.903]),
    R(0.38, 'chest', [0.298, 0.359, 0.168], [-0.126, -0.153, -0.98], [0.9, 0.391, 0.192], [-0.494, -0.729, -0.474]),
    R(0.52, 'chest', [0.274, 0.267, 0.287], [0.267, 0.496, -0.826], [0.937, 0.021, 0.349], [0.125, -0.553, 0.824]),
    R(0.66, 'chest', [0.154, 0.01, 0.352], [0.361, 0.87, 0.335], [0.856, -0.303, -0.419], [0.304, -0.953, -0.009]),
    R(0.84, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-1, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.5, -1, -0.3]),
    O(-0.25, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.5, -1, -0.3]),
    O(-0.04, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.8, -0.5, 0.1]),
    O(0.05, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.57, -0.7, 0.1]),
    O(0.15, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [0.153, -0.902, 0.403]),
    O(0.28, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.013, -0.573, 0.819]),
    O(0.5, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.305, -0.671, 0.676]),
    O(0.66, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.669, -0.736, 0.103]),
    O(0.82, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.5, -1, -0.3]),
  ],
  offGripYs: [[-0.77, OFF_GRIP_Y.throat], [-0.55, OFF_GRIP_Y.twoHand], [0.5, OFF_GRIP_Y.twoHand], [0.84, OFF_GRIP_Y.throat]],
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
  flowT: 0.07,
  clear: [0.1, 0],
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
    R(0.16, 'body', [0.06, 1.14, 0.7], [-0.45, 0.25, 0.86], [0.15, 0.85, 0.5], [0.4, -1, 0.2], [0.4, 0.6, 0.3]),
    R(0.3, 'body', [0.38, 1.34, 0.5], [0.42, 0.74, 0.52], [-0.2, 0.65, -0.73], [0.7, -0.6, 0.1], [0.2, 0.3, 0.2]),
    // (third review: it settles instead of standing still)
    R(0.45, 'body', [0.34, 1.1, 0.44], [0, 0.62, 0.78], [-0.2, 0.65, -0.73], [0.7, -0.6, 0.1], [0.1, 0.15, 0.1]),
    R(0.75, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.76, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.28, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.1, 0, 'body', [-0.5, 1.2, -0.4], [-0.45, -0.3, -0.85], [-0.6, 0.2, 0.2], [-0.4, -1, 0.3]),
    O(0.1, 0, 'body', [-0.64, 1.24, -0.6], [-0.6, -0.2, -0.75], [-0.4, 0.3, 0.4], [-0.3, -1, 0.4]),
    O(0.3, 0, 'body', [-0.62, 1.2, -0.56], [-0.6, -0.3, -0.7], [-0.4, 0.3, 0.4], [-0.3, -1, 0.4]),
    O(0.45, 0, 'body', [-0.56, 1.14, -0.46], [-0.55, -0.4, -0.7], [-0.4, 0.3, 0.4], [-0.3, -1, 0.4]),
    O(0.75, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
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
    // (closing pass: a compact take-back, the racket head up in front of the shoulder; it went above and
    // behind the head)
    R(-0.2, 'body', [0.44, 1.24, 0.28], [0.34, 0.8, -0.08], [-0.2, 0.3, 0.9], [0.5, -1, -0.4], [0.6, 0.45, 0.4]),
    R(-0.12, 'body', [0.46, 1.26, 0.25], [0.38, 0.78, -0.12], [-0.15, 0.3, 0.9], [0.5, -1, -0.4], [0.7, 0.5, 0.5]),
  ],
  post: [
    R(0.1, 'body', [0.36, 1.14, 0.62], [0.45, 0.7, 0.1], [-0.2, 0.3, 0.9], [0.5, -1, -0.4], [0.75, 0.45, 0.5]), // (third review: less of the contact's height, so the arm stays off the chest on a low ball hit running; much less to the side snaps the racket back from a ball out of reach)
    // (polish pass 2: back to ready over 0.32 s, the end of it played on by
    // the body's release after `follow`: in 0.15 s it was a snap)
    R(0.42, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.34, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.22, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    // (third review: the hand opens in front of the chest for balance; folded back
    // against its own shoulder it threw the elbow through the chest on low balls)
    O(-0.1, 0, 'chest', [-0.017, 0.023, 0.427], [0.35, 0.45, 0.82], [0.6, -0.35, -0.72], [-0.443, -0.896, 0.033]),
    O(0.05, 0, 'chest', [-0.171, -0.048, 0.486], [0.35, 0.45, 0.82], [0.6, -0.35, -0.72], [-0.525, -0.804, 0.277]),
    O(0.15, 0, 'chest', [-0.216, -0.04, 0.461], [0.35, 0.45, 0.82], [0.6, -0.35, -0.72], [-0.511, -0.826, 0.237]),
    O(0.38, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.582, -0.79, -0.194]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    // (third audit: a crossover: the off foot comes across in front of the other)
    stance: { hit: [0.3, -0.06, 34, 0.3], off: [0.1, 0.42, 48, 0.45] },
    steps: [{ t: -0.2, foot: 1, to: [0.1, 0.42, 48], rel: 0.5, dur: 0.22, h: 0.06 }],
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
    // (closing pass: compact, in front of the shoulder)
    R(-0.2, 'body', [-0.3, 1.24, 0.28], [-0.36, 0.8, -0.08], [0.2, 0.25, 0.95], [0.4, -1, 0.1], [0.6, 0.45, 0.4]),
    R(-0.12, 'body', [-0.32, 1.26, 0.25], [-0.4, 0.78, -0.12], [0.2, 0.25, 0.95], [0.4, -1, 0.1], [0.7, 0.5, 0.5]),
  ],
  post: [
    R(0.1, 'body', [-0.23, 1.16, 0.66], [-0.5, 0.75, 0.15], [0.2, 0.25, 0.95], [0.3, -1, 0.1], [0.3, 0.5, 0.4]), // (as the forehand volley)
    R(0.42, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.34, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.1, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    // (second review: the hand clear of the shoulder: folded against it, the
    // elbow was thrown right round, through the chest, in a tenth of a second)
    O(0.04, 0, 'body', [-0.5, 1.14, 0.3], [-0.5, -0.2, -0.8], [-0.6, 0.3, 0.2], [-0.3, -1, -0.5]),
    O(0.14, 0, 'body', [-0.66, 1.12, -0.02], [-0.5, -0.2, -0.8], [-0.6, 0.3, 0.2], [-0.3, -1, -0.5]),
    O(0.25, 0, 'body', [-0.52, 1.1, 0.06], [-0.5, -0.3, -0.8], [-0.6, 0.3, 0.2], [-0.3, -1, -0.5]),
    O(0.5, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [-0.1, 0.42, -48, 0.45], off: [-0.3, -0.06, -34, 0.3] },
    steps: [{ t: -0.2, foot: 0, to: [-0.1, 0.42, -48], rel: 0.5, dur: 0.22, h: 0.06 }],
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
  speed: [30, 46],
  handFrac: 0.28,
  rise: () => -3,
  face: () => -2,
  droop: () => -78,
  reach: [0.5, 0.565],
  contactPole: [0.6, -0.3, -0.5],
  adapt: { lowDrop: 0.1, lowPitch: 8, highRise: 0.1, highBend: 0 },
  trunk: [
    [-0.9, 0, 0, 14, 0, 0, 0.1, 0, 0],
    [-0.7, 50, 40, 6, -4, -6, 0.07, 0.02, -0.04],
    [-0.4, 58, 46, 2, -10, -14, 0.08, 0.04, -0.06],
    [-0.2, 56, 44, 0, -14, -18, 0.09, 0.06, -0.06],
    [-0.1, 40, 36, 2, -12, -16, 0.02, 0.05, -0.02],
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
    // (third review: down past the off hip in one arc; without the key at 0.24 the
    // racket went into the body and its head jumped on a smash hit moving in)
    R(0.16, 'body', [0.06, 1.42, 0.62], [-0.159, -0.663, 0.732], [-0.932, -0.215, 0.29], [0.55, -0.773, 0.317], [0.3, 0.4, 0.3]),
    R(0.24, 'body', [-0.081, 1.186, 0.584], [-0.292, -0.898, 0.329], [-0.79, 0.212, 0.575], [0.58, -0.749, 0.321], [0.2, 0.2, 0.2]),
    R(0.32, 'body', [-0.222, 0.986, 0.372], [-0.422, -0.827, -0.371], [-0.643, 0.193, 0.741], [0.414, -0.905, 0.095], [0.1, 0.1, 0.1]),
    R(0.5, 'body', [-0.205, 1.037, 0.345], [-0.912, -0.3, -0.28], [-0.353, 0.318, 0.88], [0.237, -0.942, 0.238]),
    R(0.75, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  off: [
    O(-0.9, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
    O(-0.7, 0.2, 'body', [0.08, 1.9, 0.42], [0.1, 0.95, 0.2], [0.3, 0, 1], [-0.6, -0.4, -0.2]),
    O(-0.4, 0, 'body', [0.16, 2.08, 0.5], [0.15, 0.95, 0.2], [0.3, 0, 1], [-0.6, -0.4, -0.2]),
    O(-0.14, 0, 'body', [0.14, 2.0, 0.5], [0.15, 0.95, 0.2], [0.3, 0, 1], [-0.6, -0.4, -0.2]),
    O(0.02, 0, 'body', [-0.18, 1.3, 0.3], [0.1, -0.5, 0.8], [0.8, 0, -0.3], [-0.554, -0.831, -0.049]),
    O(0.2, 0, 'body', [-0.3, 1.0, 0.14], [0.1, -0.8, 0.4], [0.8, 0, -0.3], [-0.338, -0.889, -0.308]),
    O(0.5, 1, 'chest', [-0.2, -0.25, 0.4], [0.2, 0.5, 0.8], [0.9, 0, -0.3], [-0.4, -1, -0.5]),
  ],
  offGripYs: [[-1, OFF_GRIP_Y.throat]],
  feet: {
    stance: { hit: [0.3, -0.34, 80, 0.2], off: [-0.12, 0.16, 45, 0.2] },
    steps: [
      { t: -0.8, foot: 0, to: [0.3, -0.34, 80], rel: 0.2, dur: 0.24, h: 0.07 },
      { t: -0.6, foot: 1, to: [-0.12, 0.16, 45], rel: 0.2, dur: 0.22, h: 0.05 },
    ],
    // scissor kick: the legs switch in the air, land on the off foot, then the
    // hitting leg comes through. (Second audit: two steps at fixed times to
    // spots chosen at take-off, whatever the run and the ball's height: at
    // 2-6 m/s the feet were left up to 0.8 m behind the hips and off the court
    // for 0.9 s.) The jump is a jump now (LEAP): as high as the contact asks,
    // off the court as long as that takes. Up to it the running steps go on
    // (StrokeLayer.footRun), the last one put under the hips; `second` s after
    // the off foot the other lands (a running player's sooner). A ball met
    // without leaving the court gets a step through instead.
    leap: {
      second: [0.2, 0.13],
      foot: [
        { to: [0.2, 0.2, 30], toe: 0.5 },
        { to: [-0.15, -0.06, 40], toe: 0.4 },
      ],
      through: { t: 0.03, foot: 0, to: [0.24, 0.3, 30], dur: 0.32, h: 0.12 },
    },
    lock: [-0.4, 0.45],
    heel: { hit: [[-0.3, 0], [-0.18, 20]], off: [[-0.3, 0], [-0.14, 18]] },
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
  speed: [30, 50],
  handFrac: 0.26,
  rise: (ts) => lerp(4, 28, clamp(ts, 0, 1)),
  face: () => -3,
  droop: () => -76,
  // (nearly straight, the elbow at ~160 deg; regrip: how far the hand has turned
  // on the handle by the hit - the forearm's pronation - for a flat and per
  // unit of topspin, rad: the wrist is ~5 cm elsewhere for it)
  reach: [0.569, 0.572],
  regrip: [-2.55, -0.9],
  vary: 1,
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
    [-0.26, 66, 35, 0, -17, -23, 0.05, 0.11, 0.11],
    [-0.14, 49, 28, 6, -12, -29, -0.03, 0.1, 0.09],
    [-0.06, 32, 17, 12, -6, -31, -0.09, 0.095, 0.1],
    [0, 16, 6, 18, 0, -31, -0.12, 0.09, 0.13],
    [0.1, -2, -8, 28, 7, -20, -0.11, 0.06, 0.24],
    [0.2, -11, -14, 33, 9, -6, 0.08, 0.02, 0.36],
    [0.32, -16, -16, 35, 10, 0, 0.15, 0.0, 0.48],
    [0.45, -18, -16, 32, 6, 0, 0.15, 0.0, 0.54],
    [0.7, -6, -4, 16, 0, 0, 0.11, 0.0, 0.5],
  ],
  pre: [
    R(-2.0, 'body', [0.11, 1.05, 0.17], [-0.05, 0.42, 0.9], [-1, 0.1, 0], [0.6, -1, -0.2]),
    // (polish pass 2 review: further from the belly, the arm went into it)
    R(-1.6, 'body', [0.27, 0.93, -0.05], [-0.05, -0.2, 0.98], [-1, 0.0, 0], [0.6, -1, -0.2]),
    R(-1.25, 'body', [0.4, 0.96, -0.18], [0.1, -0.6, -0.8], [0.0, 0.8, -0.6], [0.7, -0.6, -0.4]),
    // the racket never parks: up into the trophy (tip rising through
    // vertical), on over the head, then falling behind the back into the drop
    R(-0.95, 'body', [0.41, 1.14, -0.3], [0.12, -0.3, -0.95], [0.6, 0.75, 0.1], [0.9, -0.6, -0.3]),
    // trophy (round 8: it used to be the arm straight up beside the toss
    // arm, then a drop and up again: an up-down-up that read as robotic from
    // the receiver): the upper arm out from the trunk at about 90 deg, the
    // elbow at shoulder height and bent about 90 deg, the forearm up, the
    // racket head up and a little behind the head; the hand stays at head
    // height from here to the drop, so the only big motion is the racket
    // turning down behind the back and the swing up
    R(-0.7, 'body', [0.2, 1.5, -0.32], [0.2, 0.62, -0.76], [0.8, 0.4, 0.3], [0.6, -0.3, -0.75]),
    R(-0.5, 'body', [0.11, 1.7, -0.17], [0.12, 0.86, -0.5], [0.75, 0.25, 0.6], [0.4, -0.08, -0.92]),
    R(-0.36, 'body', [0.1, 1.77, -0.14], [0.08, 0.93, -0.36], [0.7, 0.2, 0.7], [0.35, 0.0, -0.94]),
    // racket drop: the elbow rises beside the head while the racket falls
    // behind the back (shoulder external rotation), the hand by the head.
    // (closing pass: it was shallow, the head's lowest ~1.45 m: now it starts
    // at -0.30, and at the lowest point, tA, the racket hangs straight down
    // behind the back (head ~1.2 m), the elbow up at head height; the
    // analytic swing from tA throws it up with the pronation into contact)
    R(-0.3, 'body', [0.05, 1.8, -0.1], [0.0, 0.3, -0.95], [0.88, 0.1, 0.45], [0.25, 0.35, -0.9]),
    R(-0.21, 'body', [0.08, 1.73, -0.1], [0.02, -0.6, -0.8], [0.95, 0.0, 0.25], [0.25, 0.65, -0.7]),
    R(-0.12, 'body', [0.12, 1.63, -0.1], [0.02, -0.99, -0.13], [0.97, 0.0, 0.18], [0.2, 0.88, 0.42], [0.3, 0.3, 0.2]),
  ],
  post: [
    // past contact the arm stays long, pronated, sweeping forward and down
    // across the body (the hand ~0.55 m from the shoulder; it used to fold
    // back to the shoulder, elbow ~12 deg)
    R(0.17, 'body', [0.03, 1.3, 1.14], [-0.2, -0.7, 0.68], [-0.95, -0.2, 0.15], [0.6, -0.6, 0.3], [0.3, 0.3, 0.3]),
    R(0.36, 'body', [-0.24, 0.95, 0.68], [-0.55, -0.7, -0.4], [-0.6, 0.4, 0.7], [0.3, -1, 0.3], [0.1, 0.1, 0.1]),
    R(0.7, 'chest', READY_RACKET.h, READY_RACKET.a, READY_RACKET.f, [0.5, -1, -0.25]),
  ],
  // toss: down together, up together, release at serveReleasePoint, arm stays up
  // pointing at the ball through the trophy, then tucks in.
  off: [
    O(-2.0, 0, 'body', [-0.06, 1.17, 0.53], [0.2, 0.3, 0.9], [0.1, 1, -0.3], [-0.6, -1, -0.3], 1),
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
    ],
    // leg drive: the knees straighten until the hips leave the legs' reach
    // (SPRING), the long legs hang from them through the hit, and the server
    // lands on the front foot in the court while the back leg kicks up behind.
    // (Third audit: the feet were pulled up 0.3-0.4 m from the push-off: the
    // knees bent to 96 deg at the hit, a player sitting in the air.)
    // land: s after the hit it comes down; back: m it trails behind; leg: LEGS
    spring: [
      { to: [0.24, 0.5, 40], toe: 0.6, land: 0.46, back: 0.16 },
      { to: [0.0, 0.5, 30], toe: 0.6, land: 0.02, back: 0.06 },
    ],
    lock: [-1.4, 0.5],
    heel: { hit: [[-0.9, 0], [-0.6, 20], [-0.3, 20], [-0.12, 10]], off: [[-0.7, 0], [-0.35, 10], [-0.12, 10]] },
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
const _lg = new Float64Array(3); // last frame's lunge x, drop, z (solveContact)
// Knee drop (pelvis below standing) is soft-limited: linear up to DROP_SOFT,
// then saturating at DROP_SOFT + DROP_RANGE (pelvis ~0.52 m, a full lunge).
const DROP_SOFT = 0.33;
// Widest stroke stance (m between the balls of the feet).
const STANCE_MAX = 0.92;
const LUNGE_X = 0.32;
// A full stretch (a ball out beyond a plain lunge, which reaches about
// STRETCH_FROM m past the nominal contact; the brain plays one up to
// BODY.maxReach out): blended in over the next STRETCH_SPAN m, the pelvis
// goes up to STRETCH_LUNGE further out and STRETCH_DROP lower over a front
// foot planted STRETCH_FOOT further out (the stance up to STRETCH_STANCE
// wider); the arm and the trunk lean (PlayerBody.reachFixup) do the rest.
const STRETCH_FROM = 0.5;
const STRETCH_SPAN = 0.4;
const STRETCH_LUNGE = 0.16;
const STRETCH_DROP = 0.08;
const STRETCH_FOOT = 0.22;
const STRETCH_STANCE = 0.12;
const PHI_JUMP = 0.4; // rad in a frame: the shaft at the hit going from up to down (solveContact)
const PHI_LATE = -0.4; // s: no more of that after
// Most the wrist target lies beyond the stroke's reach window when the ball
// is out of reach (m, approached softly): the arm at full stretch and the
// trunk leaning toward the ball.
const REACH_STRETCH = 0.16;
// The contact is solved for where the feet will be when the ball is met, not
// for where they are now (polish pass 3: on the run the ball is a metre away
// until the last tenths, so the lunge hung at its limit and then gave way as
// fast as the player ran: the chest stopped dead for 0.1 s and jumped on).
// The feet carry on at their speed, and the legs can still bend that toward
// the comfortable place by 1/2 STEER t^2.
const STEER = 7; // m/s^2
const REGRIP_RATE = 20; // rad/s
const HIGH_LIFT_MAX = 0.045; // m, the shoulder's rise over a high ball (adapt.highLift per m)
const LUNGE_VMAX = 1.2; // m/s the lunge moves the chest over the feet, at most
const LUNGE_ACC = 14; // m/s^2
const STRETCH_RATE = 5; // 1/s
const REACH_STRETCH_SHORT = 0.08; // serves (the arm is overhead already: a lean gains less)
// On the run the hips stay up (polish pass 3: a low ball met at 3-6 m/s took
// them down a full lunge, over feet still behind: the player ran on the
// knees): at most RUN_DROP[0] m lower at RUN_DROP[1] m/s, easing to
// RUN_DROP[2] m at RUN_DROP[3] m/s. The trunk folds at the hip for the rest,
// RUN_FOLD rad per metre.
const RUN_DROP = [0.42, 1, 0.1, 4];
const CLEAR_BACK = Object.freeze([-0.84, -0.3]); // clip time of clearChest's take-back part
const RUN_FOLD = 2;
// The overhead's jump: the hips leave the legs' reach at LEAP.top m (up on
// the toes) and are LEAP.g m/s^2 of fall away from the contact height at the
// hit, both ways; a contact they reach without that gets a hop of LEAP.hop s
// each way, one lower than LEAP.from .. +0.06 m a step through on the court.
// The push starts from LEAP.low m, the landing goes down to it; the running
// player's last step starts at most LEAP.set s before the push and comes down
// for it; the other foot goes LEAP.lead s before.
const LEAP = Object.freeze({ top: 1.045, g: 14.5, hop: 0.14, from: 1, low: 0.84, set: 0.5, lead: 0.05 });
// The serve's: the knees are straight as the hips pass SPRING.top m, the feet
// leave at SPRING.reach (a ball met lower: from the toes, a step in after the
// hit), SPRING.g m/s^2 round the hit; loaded to and caught at SPRING.low.
const SPRING = Object.freeze({ top: 1.035, reach: 1.045, g: 10, low: 0.835, least: 0.05 });
// Leg length through a jump (share of the whole leg): long until the hit; then
// the landing leg gives a little and the other one folds behind.
const LEGS = Object.freeze({ long: 0.99, land: 0.965, fold: 0.72, smash: 0.9 });
const LEG = DIM.thigh + DIM.shin;
const ROOM = 0.12; // m: most the hips give way to a ball too close (a backhand or slice, each axis)
const PIVOT_RATE = 9; // rad/s: fastest a planted foot turns on its ball
// Compact take-back of a late-started stroke (StrokeLayer.compact): it starts
// with COMPACT_FROM of the windup's time missing and is full from
// COMPACT_FULL; at full, the trunk turns COMPACT_TURN less and the hand is
// pulled COMPACT_HAND of the way back to the ready position (chest space).
const COMPACT_FROM = 0.25;
const COMPACT_FULL = 1.0;
const COMPACT_TURN = 0.3;
const COMPACT_HAND = 0.35;
// ... and a block (started after the windup should have ended): up to
// BLOCK_TURN less turn and BLOCK_HAND more of the hand pulled back, the
// racket turned BLOCK_FACE of the way to its contact orientation.
const BLOCK_TURN = 0.3;
const BLOCK_HAND = 0.35;
const BLOCK_FACE = 0.8;
const BLOCK_SPEED = 0.35;
// The racket keys follow the contact's offset from the nominal contact up to
// KEY_FOLLOW (m), then saturate KEY_FOLLOW_SOFT further out.
const KEY_FOLLOW = 0.45;
const KEY_FOLLOW_SOFT = 0.2;
// How far (m) the stroke stance follows the contact point away from its
// nominal spot. The brain may still be metres from the ball when the stroke
// starts; the stance is taken where the body is.
const STANCE_FOLLOW_X = 0.45;
const STANCE_FOLLOW_Z = 0.4;
const DROP_RANGE = DIM.pelvisHeight - 0.52 - DROP_SOFT;
// Most the chest turns on the pelvis (rad), whatever the stroke adds.
const SEP_MAX = 58 * DEG;

// Trunk channels (radians / metres) -> PoseParams trunk fields
function applyTrunk(p, ch) {
  p.pelvis.x = ch[TR.sx];
  p.pelvis.y = DIM.pelvisHeight - ch[TR.drop];
  p.pelvis.z = ch[TR.sz];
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
  // (a flat drive's own finish, where the stroke has one)
  def.flatTrack = def.postFlat ? new Track(racketRows(def.postFlat)) : def.postTrack;
  def.wrapTrack = def.postWrap ? new Track(racketRows(def.postWrap)) : def.postTrack;
  def.whipTrack = def.postWhip ? new Track(racketRows(def.postWhip)) : def.postTrack;
  def.blockTrack = def.postBlock ? new Track(racketRows(def.postBlock)) : def.postTrack;
  def.trunkTrack.eval(0, _tr);
  def.finishes = def.postWrap !== undefined;
  def.pYaw0 = _tr[TR.pYaw];
  def.cYaw0 = _tr[TR.cYaw];
  // (polish pass 2) the racket's orientation between keys: the keys' own
  // orientations (chest space, each on the same side of the quaternion
  // sphere as the one before) on the same smooth spline, normalised. The
  // shaft and face vectors interpolated on their own and rebuilt into an
  // orientation every frame could pass near parallel between two keys, and
  // the racket head whipped round there: 15 m/s in a forehand's take-back,
  // 35 m/s in a late backhand's.
  const quatTrack = (rows) => {
    const out = [];
    let prev = null;
    for (const r of rows) {
      const q = quatFromYZ(new THREE.Vector3(r[4], r[5], r[6]), new THREE.Vector3(r[7], r[8], r[9]), new THREE.Quaternion());
      if (prev && prev.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      out.push([r[0], q.x, q.y, q.z, q.w]);
      prev = q;
    }
    return new Track(out);
  };
  // (the ground strokes and volleys; the serve and the overhead, tuned and
  // measured as they are, keep the vectors)
  const qk = def.jump === undefined && type !== 'serve';
  def.preTrack.qTrack = qk ? quatTrack(racketRows(def.pre)) : null;
  def.postTrack.qTrack = qk ? quatTrack(racketRows(def.post)) : null;
  if (def.postFlat) def.flatTrack.qTrack = quatTrack(racketRows(def.postFlat));
  if (def.postWrap) def.wrapTrack.qTrack = quatTrack(racketRows(def.postWrap));
  if (def.postWhip) def.whipTrack.qTrack = quatTrack(racketRows(def.postWhip));
  if (def.postBlock) def.blockTrack.qTrack = quatTrack(racketRows(def.postBlock));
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
  def.leap = ft.leap ?? null;
  def.spring = ft.spring ?? null;
  def.clear ??= null;
  def.across ??= 0;
  def.start = strokeStart(type);
  def.end = STROKES[type].follow;
  def.gripQ = GRIP[def.grip];
  // def.jump exists only on the jumping strokes: its polymorphic load (a
  // double on some maps, undefined on others) would be boxed per frame
  // m of finish height between a flat drive (topspin 0) and full topspin (1)
  def.finishLift = type === 'forehand' ? 0.1 : type === 'backhand' ? 0.08 : 0;
  def.flowT ??= def.tB; // from here to tB the swing hands over to the post keys
  def.finishMid = type === 'forehand' ? 0.75 : 0.5; // (the topspin the keys are set for)
  def.isJump = def.jump !== undefined;
  def.jumpOr0 = def.jump ?? 0;
  def.regrip ??= null;
  def.adapt.highPitch ??= 0;
  def.adapt.highLift ??= 0;
  def.vary ??= 0;
  def.jumpOr005 = def.jump ?? 0.05;
  def.contactPoleV = new THREE.Vector3(def.contactPole[0], def.contactPole[1], def.contactPole[2]);
  def.offGripQ = GRIP[def.offGrip];
  return def;
}
// (all of one shape: a field read from more than four hidden classes boxes
// its number, ~400 B a frame in trunkAt alone)
function oneShape(defs) {
  const keys = new Set();
  for (const d of defs) for (const k of Object.keys(d)) keys.add(k);
  return defs.map((d) => {
    const o = {};
    for (const k of keys) o[k] = d[k];
    return seedDoubles(o);
  });
}
{
  const types = Object.keys(STROKE_DEFS);
  const defs = types.map((t) => compile(STROKE_DEFS[t], t));
  const adapts = oneShape(defs.map((d) => d.adapt));
  defs.forEach((d, i) => (d.adapt = adapts[i]));
  oneShape(defs).forEach((d, i) => (STROKE_DEFS[types[i]] = d));
}

// --- the stroke layer -----------------------------------------------------------
const _pre = new Float64Array(15);
const _qv = new Float64Array(4); // a racket key's orientation (racketKey)
const _qk = new THREE.Quaternion();
const _off = new Float64Array(18);
const _one = new Float64Array(1);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _ph = new Float64Array(4); // searchShaft: [0] angle in, [1] violation / distance out, [2] phi0 in, [3] angle out
const FLAT_FINISH = 0.5; // topspin (-1..1; 0.5 = 1500 rpm) below which a forehand finishes round the shoulder, not over it
// The finishes of a forehand (StrokeLayer.finish): over the off shoulder, round
// it, low across the body, over the head, blocked; and how much of the
// trunk's turn through the ball each one keeps.
export const FINISH = Object.freeze({ over: 0, round: 1, wrap: 2, whip: 3, block: 4 });
const FINISH_TURN = new Float64Array([1, 1, 0.9, 0.55, 0.35]);
const RETURN_IDLE = 6; // s without a stroke of one's own: the next one is a return (rally strokes are 2-4 s apart)
const OFF_OWN = Object.freeze([-0.6, -0.42, -0.14, 0.035]); // clip time in, full, out from; s sooner or later
const FINISH_PITCH = 3; // rad per m of the finish's lift (racketKey): about the forearm's length
const _lb = new Float64Array(1);
const _T = new Float64Array(1); // clip time for trunkAt / racketKey / swingAt / girdleAt / tracks
const _sw = new Float64Array(1); // bezierBuf parameter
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
    this.compact = 0; // 0..1 compact take-back (a late start), see begin()
    this.block = 0; // 0..1 a block (a very late start), see begin()
    this.blockSign = 1; // which way round a block turns the face (setupSwing)
    this.rawKey = false;
    this.look = new THREE.Vector3();
    this.lookWeightContact = 0;
    // contact solution (body space)
    this.C = new THREE.Vector3(); // contact point the racket meets (within reach)
    this.Cball = new THREE.Vector3(); // the brain's contact point (the ball)
    this.reachCut = 0; // m the contact point was pulled in toward the shoulder
    this.release = SERVE_RELEASE_BODY.clone(); // where the toss leaves the hand (PlayerBody scales it with the player)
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
    this.atHit = new PoseParams(); // the trunk at the hit (solveContact)
    this.hitDrop = 0; // m the legs will hold its hips lower
    this.lungeDrop = 0;
    // the lunge as solved (this.lunge follows it, see easeLunge) and its speed
    this.lungeV = new THREE.Vector3(); // x, z: the lunge; y: the drop
    this.serves = 0; // hit so far, and what is particular to this one (def.vary), each -1..1
    this.vary = new Float64Array(3);
    // this ball's (from where it is met: a match plays back the same) and this player's (0..1 each)
    this.shot = new Float64Array(4);
    this.style = new Float64Array([0.5, 0.5, 0.5]);
    this.finish = 0; // the finish this stroke plays (FINISH) ...
    this.finishHeld = -1; // ... or the one it is to play (tests)
    this.now = 0; // s, the owner's clock, and when the last stroke of one's own was
    this.lastHit = -99;
    this.isReturn = false;
    this.turn = 1; // how much of the trunk's turn after the hit
    this.regrip = 0; // the hand's turn on the handle the contact is planned with (def.regrip)
    this.handTurn = 0; // ... and what it was last frame (PlayerBody, from the solver)
    this.lungeSet = false;
    this.Cheld = new THREE.Vector3(); // the contact point in body space, once struck
    this.struck = false;
    this.stretch = 0; // 0..1: how much of a full stretch this contact takes (STRETCH_*)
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
    this.Hflow = new THREE.Vector3();
    this.Qflow = new THREE.Quaternion();
    this.poleFlow = new THREE.Vector3();
    this.poleC = new THREE.Vector3();
    this.reachErr = 0; // > 0 when the contact is beyond reach
    this.phiPrev = 0; // last frame's contact shaft angle (see solveContact)
    this.contactRise = 0; // pelvis above standing height at contact (m)
    this.phiValid = false;
    // running stroke (the body still moving fast into the ball): 0..1 and
    // the trunk lean / hip heading it brings (body space, smoothed)
    this.run = 0;
    this.runSpeed = 0;
    this.footRun = 0; // 0..1 how far the feet keep the running gait (the stroke's own footwork: 1 - footRun)
    this.leap = 0; // the overhead's jump: 0 not yet, 2 one foot gone, 3 off the court, 4 landed
    this.leapFoot = 1; // the foot that pushes off
    this.leapUp = 0; // s from the push-off to the hit, and from the hit to the landing
    this.leapW = 0; // 0..1 this contact takes a jump
    this.leaveAt = 0; // clip time a server's feet leave the court
    this.legShort = 0; // m the hips were held down by the legs last frame (PlayerBody)
    this.toes = 0; // 0..1 ... and how far their toes point down
    this.legLen = new Float64Array(2); // m, hip to ankle: each leg through a jump
    this.runPeak = 0; // ... held a while as the player brakes (RUN_DROP)
    this.runInit = false;
    this.runHip = 0;
    this.runLean = 0;
    this.runPitch = 0;
    this.acc = new THREE.Vector3(); // the body's acceleration (body space, smoothed; set by the owner each frame)
    this.ankles = [new THREE.Vector3(), new THREE.Vector3()];
    this._footTmp = [new FootState(1), new FootState(-1)];
    // clay slide (0..1, set by the owner each frame): the stroke is played
    // from the slide's low, wide base - no running stroke, no scripted
    // steps, the hips SLIDE_FOOT.drop lower
    this.slide = 0;
    this.dt = 0; // frame time, set by the owner before update()
    // def.rise / face / droop at the last inputs (see updateCurves)
    this.curveDef = null;
    this.curveTs = NaN;
    this.post = null; // the finish this stroke plays (its post track)
    this.curveY = NaN;
    this.curveRise = 0;
    this.curveFace = 0;
    this.curveDroop = 0;
    seedDoubles(this); // (round 9: compact & co. widened mid-session, src/core/shape.js)
  }

  // Starts a new stroke instance from the PlayerPose stroke.
  begin(stroke) {
    const type = stroke.type;
    const def = STROKE_DEFS[type];
    if (def.vary > 0) {
      const n = ++this.serves;
      const y = this.vary;
      y[0] = 2 * ((n * 0.6180339) % 1) - 1;
      y[1] = 2 * ((n * 0.7548777 + 0.3) % 1) - 1;
      y[2] = 2 * ((n * 0.5698403 + 0.6) % 1) - 1;
    }
    // (from the contact point, whatever the frame rate: its decimals)
    const c0 = stroke.contactPoint;
    const h0 = Math.abs(Math.sin(c0.x * 127.1 + c0.z * 311.7 + c0.y * 74.7)) * 4375.85;
    const r4 = this.shot;
    r4[0] = h0 % 1;
    r4[1] = (h0 * 7.13) % 1;
    r4[2] = (h0 * 17.37) % 1;
    r4[3] = (h0 * 29.71) % 1;
    this.isReturn = type !== 'serve' && this.now - this.lastHit > RETURN_IDLE;
    this.turn = 1;
    this.finish = 0;
    this.active = true;
    this.def = def;
    this.post = def.postTrack;
    this.curveDef = null; // (updateCurves picks the finish)
    this.type = stroke.type;
    this.t0 = stroke.t;
    this.lastT = stroke.t;
    this.firedUpTo = -Infinity;
    this.phiValid = false;
    this.lungeSet = false;
    this.struck = false;
    this.leap = 0;
    this.leapW = 0;
    // A rushed start compresses the windup; with less time than the forward
    // swing needs, the analytic swing itself is shortened (real time).
    const late = stroke.t > def.tA - 0.1;
    this.tA = late ? Math.max(def.tA, Math.min(-0.06, stroke.t + 0.08)) : def.tA;
    // ... and, like a player who picks the ball up late, a compact
    // take-back: less shoulder turn and the hand kept nearer the body (a
    // block / abbreviated swing), not the full windup at double speed.
    // compact: 0 on time .. 1 with ~a quarter of the windup's time or less
    // (missing: the share of the windup the stroke started without). Not
    // the serve (its timing is the toss) nor the overhead.
    // block: started after the windup should have ended (0..1), the racket
    // is barely taken back and its face set early (a block / chip return)
    if (type === 'serve' || def.isJump) {
      this.compact = 0;
      this.block = 0;
    } else {
      const missing = (stroke.t - def.start) / (def.tA - def.start);
      let u = (missing - COMPACT_FROM) / (COMPACT_FULL - COMPACT_FROM);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      this.compact = u * u * (3 - 2 * u);
      u = (missing - 1) / 0.3;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      this.block = u * u * (3 - 2 * u);
    }
  }

  // PlayerPose time -> authored clip time (this.tau). From this.tA on the
  // clip runs in real time (the analytic swing); before it the windup
  // [t0, tA] is squeezed onto [start, def.tA] when the stroke began late. The
  // serve keeps the toss release on its exact time.
  // (Per frame, this layer passes no double to a call and returns none: V8
  // boxes them when it does not inline the call. Clip times go through _T,
  // other scalars through _ph / _sw / N; ramp / smooth01 / clamp / lerp are
  // written out.)
  warpInto(stroke) {
    const def = this.def;
    const t = stroke.t;
    this.tau = t;
    if (t >= this.tA) return;
    const t0 = Math.min(this.t0, this.tA - 0.05);
    if (t0 <= def.start && this.tA === def.tA) return;
    const t0c = Math.max(t0, def.start);
    if (this.type === 'serve') {
      const rel = -STROKES.serve.release;
      if (t0c < rel - 0.25) {
        if (t >= rel) return;
        let u = (t - t0c) / (rel - t0c);
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        this.tau = def.start + u * (rel - def.start);
        return;
      }
    }
    // compress the windup at most 1.5x; with less time than that, play only
    // its last part (a compact take-back) and let the fade-in cover the rest
    // (a compact take-back covers less ground: it may be played faster)
    const ws = Math.max(def.start, def.tA - (this.tA - t0c) * (1.5 + 0.9 * this.compact));
    let u = (t - t0c) / (this.tA - t0c);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    this.tau = ws + u * (def.tA - ws);
  }
  // Trunk at clip time _T[0] with the contact adaptation applied.
  trunkAt(p) {
    const tau = _T[0];
    const def = this.def;
    def.trunkTrack.evalBuf(_T, _tr);
    if (this.compact > 0) {
      // compact take-back: less turn and side bend through the windup, back
      // to the authored trunk by just after contact
      let v = (tau - def.tA) / (0.06 - def.tA);
      v = v < 0 ? 0 : v > 1 ? 1 : v;
      const k = 1 - (COMPACT_TURN * this.compact + BLOCK_TURN * this.block) * (1 - v * v * (3 - 2 * v));
      _tr[TR.pYaw] *= k;
      _tr[TR.cYaw] *= k;
      _tr[TR.bend] *= k;
    }
    if (tau > 0 && this.turn !== 1) {
      // (a finish that turns less through the ball)
      let v = tau / 0.16;
      v = v > 1 ? 1 : v;
      const k = 1 - (1 - this.turn) * v * v * (3 - 2 * v);
      _tr[TR.pYaw] = def.pYaw0 + (_tr[TR.pYaw] - def.pYaw0) * k;
      _tr[TR.cYaw] = def.cYaw0 + (_tr[TR.cYaw] - def.cYaw0) * k;
    }
    // adaptEnvelope(tau)
    let a = def.start;
    let b = def.start + 0.35;
    let u = (tau - a) / (b - a);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    let r = u * u * (3 - 2 * u);
    a = def.end - 0.25;
    b = def.end;
    u = (tau - a) / (b - a);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const env = r * (1 - u * u * (3 - 2 * u));
    const low = Math.max(0, def.ideal - this.C.y);
    const high = Math.max(0, this.C.y - def.ideal);
    const ad = def.adapt;
    const run = this.run;
    // running: a lighter knee bend, more of a low ball taken by the trunk
    if (_tr[TR.drop] > 0) _tr[TR.drop] *= 1 - 0.4 * run;
    if (def.vary > 0) {
      // no two serves alike: the turn, the side bend, the knee bend and how
      // far the hips go out over the line differ a little (this.vary)
      u = (tau + 1.5) / 0.6;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      r = (tau - 0.1) / 0.5;
      r = r < 0 ? 0 : r > 1 ? 1 : r;
      const w = def.vary * u * u * (3 - 2 * u) * (1 - r * r * (3 - 2 * r));
      const y = this.vary;
      _tr[TR.pYaw] += 6 * DEG * w * y[0];
      _tr[TR.bend] += 4 * DEG * w * y[1];
      _tr[TR.arch] += 4 * DEG * w * y[2];
      _tr[TR.sz] += 0.03 * w * y[1];
      if (_tr[TR.drop] > 0) _tr[TR.drop] *= 1 + 0.22 * w * y[2];
    }
    _tr[TR.drop] += env * (ad.lowDrop * (1 - 0.3 * run) * low - ad.highRise * high);
    _tr[TR.pitch] += env * ad.lowPitch * (1 + 0.35 * run) * DEG * low;
    _tr[TR.bend] += env * ad.highBend * DEG * high;
    _tr[TR.pitch] += env * ad.highPitch * DEG * high;
    // lungeEnvelope(tau)
    // (a jump for a high ball rises over a longer time: the pelvis's rate is
    // limited, see PlayerBody LEAP_VMAX)
    a = def.isJump ? def.tA - 0.6 : def.tA - 0.25;
    b = -0.04;
    u = (tau - a) / (b - a);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    r = u * u * (3 - 2 * u);
    a = 0.12;
    b = def.end;
    u = (tau - a) / (b - a);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const lw = r * (1 - u * u * (3 - 2 * u));
    let ld = lw;
    if (def.isJump && tau < 0) {
      // (a leap is asked for sooner than it is there: the legs follow, PlayerBody)
      u = (tau - (def.tA - 0.6)) / (-0.19 - def.tA + 0.6);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      ld = u * u * (3 - 2 * u);
    }
    _tr[TR.sx] += lw * this.lunge.x;
    _tr[TR.sz] += lw * this.lunge.z;
    _lb[0] = _tr[TR.drop];
    _tr[TR.drop] += ld * this.lungeDrop + SLIDE_FOOT.drop * this.slide;
    if (this.leapW > 0) this.leapAt();
    if (run > 0) {
      // lean into the run (side bend toward it, a little forward), hips
      // opened toward the travel with the shoulders kept where the stroke
      // has them (the racket keys ride on the chest)
      // runEnv(tau) * run
      a = def.start;
      b = def.start + 0.2;
      u = (tau - a) / (b - a);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      r = u * u * (3 - 2 * u);
      a = def.end - 0.3;
      b = def.end;
      u = (tau - a) / (b - a);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const re = r * (1 - u * u * (3 - 2 * u)) * run;
      _tr[TR.bend] += re * this.runLean;
      _tr[TR.pitch] += re * this.runPitch;
      let hy = this.runHip - _tr[TR.pYaw];
      hy = hy < -1.05 ? -1.05 : hy > 1.05 ? 1.05 : hy;
      const dy = re * 0.5 * hy;
      _tr[TR.pYaw] += dy;
      _tr[TR.cYaw] -= dy;
    }
    // hip-shoulder separation stays in a spine's range (a running stroke's
    // open hips used to wring the waist to ~86 deg): the excess turns the
    // hips instead, so the chest - and the racket keys riding on it - stay
    const cy = _tr[TR.cYaw];
    if (cy > SEP_MAX || cy < -SEP_MAX) {
      const ex = cy > 0 ? cy - SEP_MAX : cy + SEP_MAX;
      _tr[TR.cYaw] -= ex;
      _tr[TR.pYaw] += ex;
    }
    // the knees bend at most to a full lunge (pelvis ~0.52 m), reached softly
    const d = _tr[TR.drop];
    if (d > DROP_SOFT) _tr[TR.drop] = DROP_SOFT + DROP_RANGE * Math.tanh((d - DROP_SOFT) / DROP_RANGE);
    if (!def.isJump && this.slide < 1) {
      u = (this.runPeak - RUN_DROP[1]) / (RUN_DROP[3] - RUN_DROP[1]);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      if (u > 0) {
        const cap = RUN_DROP[0] + (RUN_DROP[2] - RUN_DROP[0]) * u;
        const over = (_tr[TR.drop] - cap) * (1 - this.slide);
        if (over > 0) {
          _tr[TR.drop] -= over;
          _tr[TR.pitch] += RUN_FOLD * over;
        }
      }
    }
    applyTrunk(p, _tr);
  }

  // Root speed / heading -> the running-stroke amounts (body space).
  updateRun(root) {
    const dt = this.dt;
    root.dirWorldToBody(root.velocity, _d);
    const sp = Math.sqrt(_d.x * _d.x + _d.z * _d.z);
    const k = this.runInit ? 1 - Math.exp(-10 * dt) : 1;
    this.runInit = true;
    this.runSpeed += (sp - this.runSpeed) * k;
    this.runPeak = Math.max(this.runSpeed, k === 1 ? 0 : this.runPeak - 2.5 * dt);
    // jumping strokes play their own footwork until they have landed
    // (ramp(this.runSpeed, 1.3, 2.8), ramp(this.tau, 0.28, 0.42))
    let u = (this.runSpeed - 1.3) / (2.8 - 1.3);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    this.run = u * u * (3 - 2 * u) * (1 - this.slide);
    this.footRun = this.run;
    if (this.def.isJump) {
      u = (this.tau - 0.28) / (0.42 - 0.28);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      this.run *= u * u * (3 - 2 * u);
      if (this.def.leap === null) this.footRun = this.run;
      else {
        u = (this.runSpeed - 0.8) / (1.8 - 0.8);
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        u = this.leap > 0 && this.leap < 4 ? 0 : u * u * (3 - 2 * u) * (1 - this.slide);
        // (down again, the run is taken up over a tenth of a second)
        this.footRun = this.leap < 4 ? u : Math.min(u, this.footRun + 10 * this.dt);
      }
    }
    if (sp > 0.3) {
      const heading = Math.atan2(_d.x, _d.z); // + toward the hitting side
      const ah = Math.abs(heading);
      const hipT = ah < 115 * DEG ? (heading < -100 * DEG ? -100 * DEG : heading > 100 * DEG ? 100 * DEG : heading) : Math.sign(heading) * 80 * DEG;
      this.runHip += (hipT - this.runHip) * k;
      let lx = _d.x / 4.5;
      lx = lx < -1 ? -1 : lx > 1 ? 1 : lx;
      // (polish pass 2 review: into the start and against the stop, not with
      // the speed alone - the trunk stood upright through both; quiet round
      // the hit)
      u = this.tau < 0 ? (-this.tau - 0.08) / 0.15 : (this.tau - 0.05) / 0.12;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const ak = u * u * (3 - 2 * u);
      let ax = this.acc.x / 10;
      ax = ax < -1 ? -1 : ax > 1 ? 1 : ax;
      let az = this.acc.z / 10;
      az = az < -1 ? -1 : az > 1 ? 1 : az;
      const lean = (lx * (12 - 4 * ak) + ax * 13 * ak) * DEG;
      let pz = _d.z / 4.5;
      pz = pz < -0.6 ? -0.6 : pz > 1 ? 1 : pz;
      const pitch = (pz * (8 - 2 * ak) + az * 11 * ak) * DEG;
      this.runLean += (lean - this.runLean) * k;
      this.runPitch += (pitch - this.runPitch) * k;
    }
  }

  // serve/overhead: the shoulder girdle rises with the arm above the head;
  // a drive at a high ball: with the ball's height, round the hit (clip time
  // in _T[0])
  // 0..1: the hitting arm lies across the chest (clip time in _T[0]; -> N[3])
  acrossAt() {
    let u = _T[0] < 0 ? (_T[0] + 0.34) / 0.2 : 1 - _T[0] / 0.16;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    N[3] = u * u * (3 - 2 * u);
  }

  girdleAt(out) {
    out.set(0, 0, 0);
    if (this.type === 'serve' || this.type === 'overhead') {
      // ramp(tau, start + 0.6, -0.4) * (1 - ramp(tau, 0.1, 0.4))
      const tau = _T[0];
      const a = this.def.start + 0.6;
      let u = (tau - a) / (-0.4 - a);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const r = u * u * (3 - 2 * u);
      u = (tau - 0.1) / (0.4 - 0.1);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const up = r * (1 - u * u * (3 - 2 * u));
      out.y = 0.05 * up;
      out.z = 0.012 * up;
    } else if (this.def.adapt.highLift > 0) {
      let l = this.def.adapt.highLift * (this.C.y - this.def.ideal);
      l = l < 0 ? 0 : l > HIGH_LIFT_MAX ? HIGH_LIFT_MAX : l;
      let u = _T[0] < 0 ? (_T[0] + 0.4) / 0.3 : 1 - (_T[0] - 0.1) / 0.3;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      out.y = l * u * u * (3 - 2 * u);
    }
    if (this.def.across > 0) {
      // an arm that swings across the body takes its shoulder forward with it
      this.acrossAt();
      const k = this.def.across * N[3];
      out.x -= 0.6 * k;
      out.z += k;
    }
    return out;
  }

  // Racket key (pre or post track) at clip time _T[0] -> grip point +
  // orientation (body space)
  racketKey(track, outH, outQ, outPole) {
    track.evalBuf(_T, _pre);
    this.trunkAt(_P);
    chestFrame(_P, _cp, _cq);
    outH.x = _pre[0];
    outH.y = _pre[1];
    outH.z = _pre[2];
    if (this.compact > 0 && track === this.def.preTrack) {
      // compact take-back: the hand stays nearer the ready position (chest
      // space), so the lag slot - where the forward swing starts - is closer
      // to the contact too: a shorter swing to the same contact
      const k = COMPACT_HAND * this.compact + BLOCK_HAND * this.block;
      outH.x += (READY_RACKET.h[0] - outH.x) * k;
      outH.y += (READY_RACKET.h[1] - outH.y) * k;
      outH.z += (READY_RACKET.h[2] - outH.z) * k;
    }
    outH.applyQuaternion(_cq).add(_cp);
    let pitch = 0; // of the racket, with the finish's height
    if (track === this.post && this.def.finishLift > 0 && this.finish < 2) {
      // the finish follows the spin: heavy topspin ends over the shoulder, a
      // flat drive round it (nothing at the contact's side or at the ready end)
      let w = (_T[0] < 0.42 ? _T[0] - 0.12 : 0.66 - _T[0]) / (_T[0] < 0.42 ? 0.16 : 0.2);
      w = w < 0 ? 0 : w > 1 ? 1 : w;
      const ts = this.curveTs < 0 ? 0 : this.curveTs;
      const lift = this.def.finishLift * (ts - (track === this.def.postTrack ? this.def.finishMid : 0.25) + (this.def.side < 0 ? 0.5 : 0.4) * (this.shot[2] - 0.5)) * w * w * (3 - 2 * w);
      outH.y += lift;
      pitch = lift * FINISH_PITCH;
    }
    // follow part of the contact offset from the nominal contact (an offset
    // beyond KEY_FOLLOW is followed less and less: a ball on the far side
    // of the body would carry the take-back and the finish out of reach)
    _d.subVectors(this.C, this.def.nominal);
    const dl = Math.sqrt(_d.x * _d.x + _d.y * _d.y + _d.z * _d.z);
    if (dl > KEY_FOLLOW) {
      const k = (KEY_FOLLOW + KEY_FOLLOW_SOFT * Math.tanh((dl - KEY_FOLLOW) / KEY_FOLLOW_SOFT)) / dl;
      _d.x *= k;
      _d.y *= k;
      _d.z *= k;
    }
    outH.x += _d.x * _pre[12];
    outH.y += _d.y * _pre[13];
    outH.z += _d.z * _pre[14];
    if (track.qTrack !== null) {
      // (the keys' orientation spline, chest space -> body space)
      track.qTrack.evalBuf(_T, _qv);
      const ql = 1 / (Math.sqrt(_qv[0] * _qv[0] + _qv[1] * _qv[1] + _qv[2] * _qv[2] + _qv[3] * _qv[3]) || 1);
      _qk._x = _qv[0] * ql;
      _qk._y = _qv[1] * ql;
      _qk._z = _qv[2] * ql;
      _qk._w = _qv[3] * ql;
      outQ.multiplyQuaternions(_cq, _qk);
      if (pitch !== 0) {
        // the racket pitches with the forearm, or the wrist would run out
        // of range and the solver throw the elbow up to spare it
        _qk._x = Math.sin(pitch / 2);
        _qk._y = 0;
        _qk._z = 0;
        _qk._w = Math.cos(pitch / 2);
        outQ.premultiply(_qk);
      }
    } else {
      _a.x = _pre[3];
      _a.y = _pre[4];
      _a.z = _pre[5];
      _a.applyQuaternion(_cq);
      _b.x = _pre[6];
      _b.y = _pre[7];
      _b.z = _pre[8];
      _b.applyQuaternion(_cq);
      quatFromYZ(_a, _b, outQ);
    }
    if (this.block > 0 && track === this.def.preTrack && !this.rawKey) {
      // a block: the face is set toward the contact orientation early,
      // always round the same way (the way the take-back's last key goes,
      // setupSwing's blockSign): the shortest way from each frame's key
      // flipped as the angle between them passed half a turn
      const w = BLOCK_FACE * this.block;
      const sg = this.blockSign;
      const Qc = this.Qc;
      const bx = Qc._x * sg;
      const by = Qc._y * sg;
      const bz = Qc._z * sg;
      const bw = Qc._w * sg;
      const dot = outQ._x * bx + outQ._y * by + outQ._z * bz + outQ._w * bw;
      let s0 = 1 - w;
      let s1 = w;
      if (dot < 0.9995 && dot > -0.9995) {
        const th = Math.acos(dot);
        const si = Math.sin(th);
        s0 = Math.sin((1 - w) * th) / si;
        s1 = Math.sin(w * th) / si;
      }
      const x = outQ._x * s0 + bx * s1;
      const y = outQ._y * s0 + by * s1;
      const z = outQ._z * s0 + bz * s1;
      const ww = outQ._w * s0 + bw * s1;
      const l = 1 / (Math.sqrt(x * x + y * y + z * z + ww * ww) || 1);
      outQ._x = x * l;
      outQ._y = y * l;
      outQ._z = z * l;
      outQ._w = ww * l;
      outQ._onChangeCallback();
    }
    if (outPole) {
      outPole.x = _pre[9];
      outPole.y = _pre[10];
      outPole.z = _pre[11];
      outPole.applyQuaternion(_cq);
    }
  }

  // The finish, chosen until the ball is struck (second audit: 111 forehands
  // ended within 8 cm of each other). What the ball asks for first - blocked
  // when it is a return hit softly, over the head on the full run or from
  // down at the knees, round the shoulder or low across the body when it is
  // hit flat or high - then the player's own taste and this shot's.
  pickFinish(stroke) {
    const def = this.def;
    const ts = stroke.topspin ?? 0.5;
    const r = this.shot;
    const q = this.style;
    let k = 0;
    if (!def.finishes) {
      this.turn = def.side < 0 && def.finishLift > 0 ? 0.96 + 0.14 * r[1] : 1;
      return;
    }
    const y = this.C.y;
    const run = this.runSpeed;
    if (this.isReturn && r[0] < 0.45 + 0.3 * q[0] + 0.5 * this.compact) k = 4;
    else if (run > 3.4 + 0.8 * q[1] || this.stretch > 0.5) k = r[0] < 0.75 ? 3 : 0;
    else if (y < 0.72 + 0.12 * q[1] && ts > 0.6) k = r[0] < 0.45 ? 3 : 0;
    else if (ts < FLAT_FINISH) k = r[0] < 0.5 ? 1 : 2;
    else if (y > 1.22 - 0.12 * q[2]) k = r[0] < 0.6 ? 2 : 0;
    else if (r[0] < 0.1 + 0.25 * q[2]) k = 2;
    else if (r[0] > 0.97 - 0.12 * q[1]) k = 3;
    if (this.finishHeld >= 0) k = this.finishHeld;
    this.finish = k;
    this.post = k === 0 ? def.postTrack : k === 1 ? def.flatTrack : k === 2 ? def.wrapTrack : k === 3 ? def.whipTrack : def.blockTrack;
    this.turn = FINISH_TURN[k];
  }

  // def.rise / face / droop are authored per stroke (a call V8 cannot inline:
  // boxed argument and result); they are pure, so they are evaluated only
  // when their input changes (the topspin, the contact height), mostly once
  // per stroke.
  // (Each curve gives the same value for 0 and -0, so === is a safe test.)
  updateCurves(def, ts, y) {
    this.curveDef = def;
    this.curveTs = ts;
    this.curveY = y;
    this.curveRise = def.rise(ts);
    this.curveFace = def.face(ts);
    this.curveDroop = def.droop(y);
  }

  // this.C (the contact in today's body space) -> in the body space of the
  // moment of contact (see STEER). Once the ball is struck the stroke plays on
  // from where it met it, carried along by the body.
  predictContact(stroke, root) {
    const C = this.C;
    if (this.struck) {
      C.x = this.Cheld.x;
      C.y = this.Cheld.y;
      C.z = this.Cheld.z;
      return;
    }
    const t = -stroke.t;
    root.dirWorldToBody(root.velocity, _d);
    const sp = Math.sqrt(_d.x * _d.x + _d.z * _d.z);
    C.x -= _d.x * t;
    C.z -= _d.z * t;
    if (t <= 0) {
      this.struck = true;
      this.Cheld.copy(C);
      return;
    }
    if (this.type === 'serve') return;
    // (a player who has arrived stays put; one yet to start will)
    let u = sp / 1.2;
    u = u > 1 ? 1 : u;
    let w = u * u * (3 - 2 * u);
    u = (t - 0.45) / 0.3;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    w = Math.max(w, u * u * (3 - 2 * u));
    const ex = C.x - this.def.nominal.x;
    const ez = C.z - this.def.nominal.z;
    const e = Math.sqrt(ex * ex + ez * ez);
    if (e < 1e-6) return;
    const k = (w * Math.min(e, 0.5 * STEER * t * t)) / e;
    C.x -= ex * k;
    C.z -= ez * k;
  }

  // The lunge moves the chest over the feet no faster than LUNGE_VMAX,
  // setting off and stopping at LUNGE_ACC. In: the solved lunge (this.lunge,
  // this.lungeDrop), last frame's in _lg.
  easeLunge() {
    const dt = this.dt;
    const V = this.lungeV;
    if (!this.lungeSet || !(dt > 0)) {
      this.lungeSet = true;
      V.set(0, 0, 0);
      return;
    }
    const L = this.lunge;
    const dv = LUNGE_ACC * dt;
    for (let i = 0; i < 3; i++) {
      if (i === 1 && this.def.isJump) continue; // (a leap's height is the legs' to make, see PlayerBody)
      const from = _lg[i];
      const to = i === 0 ? L.x : i === 1 ? this.lungeDrop : L.z;
      const v0 = i === 0 ? V.x : i === 1 ? V.y : V.z;
      const d = to - from;
      // (slow enough to stop there)
      let v = Math.min(LUNGE_VMAX, Math.sqrt(2 * LUNGE_ACC * 0.7 * Math.abs(d)), Math.abs(d) / dt);
      if (d < 0) v = -v;
      v = v > v0 + dv ? v0 + dv : v < v0 - dv ? v0 - dv : v;
      const x = from + v * dt;
      if (i === 0) {
        L.x = x;
        V.x = v;
      } else if (i === 1) {
        this.lungeDrop = x;
        V.y = v;
      } else {
        L.z = x;
        V.z = v;
      }
    }
  }

  // --- contact solve -------------------------------------------------------
  solveContact(stroke, root, stepper) {
    const def = this.def;
    root.worldToBody(stroke.contactPoint, this.C);
    this.predictContact(stroke, root);
    // outgoing direction in body space
    root.dirWorldToBody(stroke.swingDir, _d);
    if (_d.x * _d.x + _d.y * _d.y + _d.z * _d.z < 1e-8) _d.set(0, 0, 1);
    vNormalize(_d);
    const dy = _d.y;
    const elev = Math.asin(dy < -0.95 ? -0.95 : dy > 0.95 ? 0.95 : dy);
    _e.x = _d.x;
    _e.y = 0;
    _e.z = _d.z;
    if (_e.x * _e.x + _e.y * _e.y + _e.z * _e.z < 1e-6) _e.set(0, 0, 1);
    vNormalize(_e); // heading
    const tsp = stroke.topspin ?? 0.5;
    const ts = tsp < -1 ? -1 : tsp > 1 ? 1 : tsp;
    if (def !== this.curveDef || ts !== this.curveTs || this.C.y !== this.curveY) this.updateCurves(def, ts, this.C.y);
    const beta = elev + this.curveRise * DEG;
    const gamma = elev + this.curveFace * DEG;
    const pw = stroke.power ?? 0.7;
    // (a block is a shorter, slower swing: the ball's pace is the game's)
    const speed = (def.speed[0] + (def.speed[1] - def.speed[0]) * (pw < 0 ? 0 : pw > 1 ? 1 : pw)) * (1 - BLOCK_SPEED * this.block);
    const vs = Math.cos(beta) * speed;
    this.V.x = _e.x * vs;
    this.V.y = _e.y * vs;
    this.V.z = _e.z * vs;
    this.V.y = Math.sin(beta) * speed;
    const ns = Math.cos(gamma);
    this.n.x = _e.x * ns;
    this.n.y = _e.y * ns;
    this.n.z = _e.z * ns;
    this.n.y = Math.sin(gamma);

    // string plane basis: e_side (toward the stroke's side), e_up
    const sideSign = def.side;
    _a.crossVectors(UP, this.n);
    if (_a.x * _a.x + _a.y * _a.y + _a.z * _a.z < 1e-6) _a.set(1, 0, 0);
    vNormalize(_a).multiplyScalar(sideSign);
    _b.crossVectors(this.n, _a).multiplyScalar(sideSign);
    if (_b.y < 0) _b.negate();
    const phi0 = -this.curveDroop * DEG;
    if (def.regrip) {
      // the hand's real turn on the handle once the swing is on its way
      const want = def.regrip[0] + def.regrip[1] * ts;
      let g = this.handTurn - want;
      g = Math.atan2(Math.sin(g), Math.cos(g));
      // (not for a ball nowhere near a serve's: two shaft angles about as good)
      const far = this.phiPrev - phi0 > 0.7 || this.phiPrev - phi0 < -0.7;
      g = this.tau < -0.1 || far ? 0 : g > 1.2 ? 1.2 : g < -1.2 ? -1.2 : g;
      g = want + g - this.regrip;
      const m = this.phiValid ? REGRIP_RATE * this.dt : 9;
      if (this.tau <= 0 || !this.phiValid) this.regrip += g > m ? m : g < -m ? -m : g;
    }

    // lunge: when no shaft angle keeps the wrist within reach, shift the
    // pelvis (and the whole upper body) toward the ball and try again
    _lg[0] = this.lunge.x;
    _lg[1] = this.lungeDrop;
    _lg[2] = this.lunge.z;
    this.lunge.set(0, 0, 0);
    this.lungeDrop = 0;
    const maxRise = def.jumpOr005;
    // (the contact's offset out to the stroke's side past the nominal one)
    let st = ((this.C.x - def.nominal.x) * (def.nominal.x < 0 ? -1 : 1) - STRETCH_FROM) / STRETCH_SPAN;
    st = st < 0 ? 0 : st > 1 ? 1 : st;
    // (groundstrokes and volleys: a serve or a smash is reached by the leap)
    st = def.jumpOr0 < 0.1 ? st * (1 - this.run) : 0;
    if (this.lungeSet && this.dt > 0) {
      const m = STRETCH_RATE * this.dt;
      const ds = st - this.stretch;
      st = this.stretch + (ds > m ? m : ds < -m ? -m : ds);
    }
    this.stretch = st;
    const lungeX = LUNGE_X + STRETCH_LUNGE * this.stretch;
    const dropMax = 0.15 + STRETCH_DROP * this.stretch;
    let best = phi0;
    _T[0] = 0;
    this.girdleAt(_P.girdleHit);
    const legAware = def.jumpOr0 < 0.1 && this.predictAnkles(root, stepper);
    let eased = false;
    this.hitDrop = 0;
    for (let it = 0; it < 6; it++) {
      _T[0] = 0;
      this.trunkAt(_P);
      if (legAware) {
        // the feet decide how high the pelvis can be at contact (the
        // solver's own model: toe-off, the floor)
        // (running, the feet will have stepped again by then: no prediction)
        quatPelvis(_P, _q3);
        SkeletonSolver.legDropInto(_P, this.ankles, _q3, null, this._footTmp);
        // ramp(this.run, 0.05, 0.3)
        let u = (this.run - 0.05) / (0.3 - 0.05);
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const drop = Math.min(0.25, LEG_DROP[0]) * (1 - u * u * (3 - 2 * u));
        const y = _P.pelvis.y;
        _P.pelvis.y = Math.max(PELVIS_FLOOR, y - drop);
        this.hitDrop = y - _P.pelvis.y;
      }
      shoulderOf(_P, 1, _sh);
      _ph[2] = phi0;
      this.searchShaftBuf(_a, _b);
      best = _ph[3];
      if (eased) break;
      if (this.reachErr <= 0.002 || it === 4) {
        if (def.clear !== null) {
          // a ball right up against the body: the hips make room for the arms
          let j = this.C.x - def.nominal.x;
          this.lunge.x += j < 0 ? 0 : j > ROOM ? ROOM : j;
          j = def.nominal.z - this.C.z;
          this.lunge.z -= j < 0 ? 0 : j > ROOM ? ROOM : j;
        }
        // the lunge as far as it gets this frame, and the arm for that
        this.easeLunge();
        eased = true;
        continue;
      }
      // wristAt(best, _a, _b, _w)
      _ph[0] = best;
      this._wristDistBuf(_a, _b);
      _w.copy(_e);
      _w.sub(_sh);
      const d = Math.sqrt(_w.x * _w.x + _w.y * _w.y + _w.z * _w.z);
      const push = d > this.def.reach[1] ? this.reachErr + 0.012 : -(this.reachErr + 0.012); // too far / too cramped
      const ws = push / Math.max(d, 1e-6);
      _w.x *= ws;
      _w.y *= ws;
      _w.z *= ws;
      // at most over the front foot: beyond that the trunk leans out (the
      // reach fix-up) and the feet stay under the body
      let lx = this.lunge.x + _w.x;
      this.lunge.x = lx < -lungeX ? -lungeX : lx > lungeX ? lungeX : lx;
      lx = this.lunge.z + _w.z;
      this.lunge.z = lx < -0.25 ? -0.25 : lx > 0.42 ? 0.42 : lx;
      lx = this.lungeDrop - _w.y;
      this.lungeDrop = lx < -maxRise ? -maxRise : lx > dropMax ? dropMax : lx;
    }
    // The shaft up or the shaft down can both be within reach, about equally
    // far from the natural droop: whichever it has stays, unless there is time
    // to change and it has become much the worse (a backhand up against the
    // body had the shaft 55 deg down through the whole swing and 43 deg up a
    // frame before the hit: the hands jumped 0.6 m)
    if (this.phiValid && (best - this.phiPrev > PHI_JUMP || this.phiPrev - best > PHI_JUMP)) {
      const err = this.reachErr;
      _ph[2] = this.phiPrev;
      this.searchShaftBuf(_a, _b);
      let ph = _ph[3];
      const worse = Math.abs(ph - phi0) - Math.abs(best - phi0);
      if (this.reachErr <= err + 0.002 && (this.tau > PHI_LATE || worse < 0.45)) {
        for (let k = 0; k < 4; k++) {
          const next = ph + (ph > phi0 ? -DEG : DEG);
          _ph[0] = next;
          this._violationBuf(_a, _b);
          if (_ph[1] > this.reachErr + 0.001) break;
          ph = next;
        }
        best = ph;
      } else this.reachErr = err;
    }
    // Through the forward swing the shaft solution stays where it was (the
    // search may otherwise jump to the other side of a reach limit as the
    // body settles, ~30 deg in a frame); it drifts toward the natural droop
    // only along angles that stay within reach.
    if (this.phiValid && this.tau > this.tA - 0.12) {
      let ph = this.phiPrev;
      const tol = this.reachErr + 0.001;
      _ph[0] = ph;
      this._violationBuf(_a, _b);
      if (_ph[1] <= tol) {
        for (let k = 0; k < 6 && Math.abs(best - ph) > 1e-5; k++) {
          let st = best - ph;
          st = Math.min(Math.max(st, -DEG), DEG); // clamp (bounds as phi inputs would be boxed)
          const next = ph + st;
          _ph[0] = next;
          this._violationBuf(_a, _b);
          if (_ph[1] > tol) break;
          ph = next;
        }
        best = ph;
      }
    }
    this.phiPrev = best;
    this.phiValid = true;
    // A ball beyond what the lunge and the arm can reach (the brain swings
    // at it anyway: it will miss) is met at the reachable point on the way
    // to it: the wrist target is pulled back toward the shoulder, softly
    // saturating REACH_STRETCH beyond the stroke's reach window (the trunk
    // leans the rest of the way, see PlayerBody.reachFixup). The arm used to
    // be aimed at a point metres away: the hand pinned at full stretch, the
    // swing reduced to the racket turning, and the take-back keys pushed out
    // of reach. A ball the brain does hit is within reach (a few mm of
    // excess at most): the shift there is ~1e-5 m.
    this.reachCut = 0;
    if (this.reachErr > 0) {
      _ph[0] = best;
      this._wristDistBuf(_a, _b); // wrist in _e, distance from the shoulder _sh in _ph[1]
      const d = _ph[1];
      const ex = d - def.reach[1];
      if (ex > 0 && d > 1e-6) {
        const rs = this.type === 'serve' ? REACH_STRETCH_SHORT : REACH_STRETCH;
        const cut = ex - rs * Math.tanh(ex / rs);
        this.reachCut = cut;
        const k = cut / d;
        this.C.x -= (_e.x - _sh.x) * k;
        this.C.y -= (_e.y - _sh.y) * k;
        this.C.z -= (_e.z - _sh.z) * k;
      }
    }
    _ph[0] = best;
    this.contactShaftBuf(_a, _b, this.aC);
    _T[0] = 0;
    this.trunkAt(this.atHit);
    this.girdleAt(this.atHit.girdleHit);
    this.contactRise = this.atHit.pelvis.y - DIM.pelvisHeight; // > 0: in the air at contact
    if (def.leap !== null && this.tau <= 0) {
      const yC = DIM.pelvisHeight + this.contactRise;
      const h = yC - LEAP.top;
      let u = (yC - LEAP.from) / 0.06;
      this.leapW = u < 0 ? 0 : u > 1 ? 1 : u;
      u = (yC - LEAP.from - 0.03) / 0.08;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      this.leapUp = Math.max(0.09 + (LEAP.hop - 0.09) * u, h > 0 ? Math.sqrt((2 * h) / LEAP.g) : 0);
    } else if (def.spring !== null && this.tau <= 0) {
      const yC = DIM.pelvisHeight + this.contactRise;
      this.leapW = 1;
      this.leapUp = Math.sqrt((2 * Math.max(SPRING.least, yC - SPRING.top)) / SPRING.g);
      const h = yC - SPRING.reach;
      this.leaveAt = h > 0 ? -Math.sqrt((2 * h) / SPRING.g) : 0.04;
      this.toes = h > 0.07 ? 1 : h > 0 ? h / 0.07 : 0;
    }
    quatFromYZ(this.aC, this.n, this.Qc);
    // this.Hc.copy(this.C).addScaledVector(this.aC, -REACH_G)
    this.Hc.x = this.C.x + this.aC.x * -REACH_G;
    this.Hc.y = this.C.y + this.aC.y * -REACH_G;
    this.Hc.z = this.C.z + this.aC.z * -REACH_G;

    // split the head velocity: hand carries part, the racket rotation the rest
    const va = this.V.x * this.aC.x + this.V.y * this.aC.y + this.V.z * this.aC.z;
    _c.x = this.aC.x * va; // along the shaft
    _c.y = this.aC.y * va;
    _c.z = this.aC.z * va;
    _d.subVectors(this.V, _c); // across
    const hf = def.handFrac;
    this.Vh.x = _d.x * hf + _c.x;
    this.Vh.y = _d.y * hf + _c.y;
    this.Vh.z = _d.z * hf + _c.z;
    const rf = 1 - hf;
    _d.x *= rf;
    _d.y *= rf;
    _d.z *= rf;
    this.axis.crossVectors(this.aC, _d);
    const ir = 1 / REACH_G;
    this.axis.x *= ir;
    this.axis.y *= ir;
    this.axis.z *= ir;
    const ax = this.axis;
    this.omega = Math.sqrt(ax.x * ax.x + ax.y * ax.y + ax.z * ax.z);
    if (this.omega > 1e-6) {
      const io = 1 / this.omega;
      ax.x *= io;
      ax.y *= io;
      ax.z *= io;
    } else this.axis.set(0, 1, 0);
    // elbow direction at contact, chest relative
    chestFrame(_P, _cp, _cq);
    this.poleC.copy(def.contactPoleV).applyQuaternion(_cq);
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
      if (o.dir.x * o.dir.x + o.dir.y * o.dir.y + o.dir.z * o.dir.z < 1e-6) o.dir.set(0, 0, 1);
      vNormalize(o.dir);
      SkeletonSolver.ankleOf(o, this.ankles[i]);
    }
    return true;
  }

  // Contact shaft direction for the angle in _ph[0] (in the string plane)
  contactShaftBuf(eSide, eUp, out) {
    const phi = _ph[0];
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    out.x = eSide.x * c + eUp.x * s;
    out.y = eSide.y * c + eUp.y * s;
    out.z = eSide.z * c + eUp.z * s;
    return vNormalize(out);
  }

  // Shaft angle in the string plane nearest phi0 that keeps the wrist inside
  // the stroke's reach window from the shoulder (_sh). Sets this.reachErr.
  // (~100 evaluations per frame: phi0 goes in through _ph[2] and the angle
  // comes out through _ph[3], each candidate through _ph[0] / _ph[1], not as
  // arguments / return values, which V8 boxes when it does not inline the
  // call)
  searchShaftBuf(eSide, eUp) {
    const phi0 = _ph[2];
    _ph[0] = phi0;
    this._violationBuf(eSide, eUp);
    const v0 = _ph[1];
    this.reachErr = 0;
    _ph[3] = phi0;
    if (v0 <= 0) return;
    let best = phi0;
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
          _ph[3] = hi;
          return;
        }
      }
    }
    this.reachErr = bestV;
    _ph[3] = best;
  }

  // How far the wrist would be outside the stroke's reach window at contact
  // (_violationBuf), and the wrist's distance from the shoulder
  // (_wristDistBuf, leaving the wrist in _e), for the angle in _ph[0]; the
  // result in _ph[1]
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
    _q2.copy(_q);
    if (this.def.regrip) {
      N[0] = this.regrip;
      _q2.multiply(qAxisAngle(_qi, UP));
    }
    _q2.multiply(_qi.copy(this.def.gripQ).invert()); // hand
    _palm.x = DIM.palm[0];
    _palm.y = DIM.palm[1];
    _palm.z = DIM.palm[2];
    _palm.applyQuaternion(_q2);
    // _e.copy(this.C).addScaledVector(_c, -REACH_G).sub(_palm), written out
    const rg = -REACH_G;
    _e.x = this.C.x + _c.x * rg - _palm.x;
    _e.y = this.C.y + _c.y * rg - _palm.y;
    _e.z = this.C.z + _c.z * rg - _palm.z;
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
    _T[0] = def.tA;
    if (this.block > 0) {
      // (the block's rotation: the take-back's last key onto the contact)
      this.rawKey = true;
      this.racketKey(def.preTrack, this.Hlag, this.Qlag, this.poleLag);
      this.rawKey = false;
      const Q = this.Qlag;
      const Qc = this.Qc;
      this.blockSign = Q._x * Qc._x + Q._y * Qc._y + Q._z * Qc._z + Q._w * Qc._w < 0 ? -1 : 1;
      _T[0] = def.tA;
    }
    this.racketKey(def.preTrack, this.Hlag, this.Qlag, this.poleLag);
    // twist of the lag about the swing axis, the rest is a residual that fades
    _q.copy(this.Qlag).multiply(_qi.copy(this.Qc).invert()); // D
    twistAngleN(_q, this.axis);
    let lam = -N[3];
    if (lam < 0) lam += Math.PI * 2 * (lam < -2.6 ? 1 : 0);
    lam = Math.max(lam, (this.omega * T) / 6, 0.35);
    this.lam = lam;
    N[0] = lam;
    qAxisAngle(_q2, this.axis);
    this.Elag.copy(_q2).multiply(_q);
    this.pExp = (this.omega * T) / lam;
    // hand path
    const Vh = this.Vh;
    const vh = Math.sqrt(Vh.x * Vh.x + Vh.y * Vh.y + Vh.z * Vh.z);
    const vd = this.VhDir.copy(Vh);
    if (vh > 1e-6) {
      const k = 1 / vh;
      vd.x *= k;
      vd.y *= k;
      vd.z *= k;
    }
    vDistance(this.Hlag, this.Hc);
    const chord = N[3];
    let L2 = 0.42 * chord;
    L2 = L2 < 0.04 ? 0.04 : L2 > 0.45 ? 0.45 : L2;
    const B = this.B;
    B[0].copy(this.Hlag);
    B[3].copy(this.Hc);
    B[2].x = this.Hc.x + vd.x * -L2;
    B[2].y = this.Hc.y + vd.y * -L2;
    B[2].z = this.Hc.z + vd.z * -L2;
    N[0] = 0.35;
    vLerpVectors(B[1], this.Hlag, B[2]);
    B[1].y -= 0.04 * chord; // the hand drops a touch as the swing starts
    this.pH = (vh * T) / (3 * L2);

    // follow-through
    _T[0] = Tf;
    this.racketKey(this.post, this.Hpost, this.Qpost, this.polePost);
    _q.copy(this.Qpost).multiply(_qi.copy(this.Qc).invert()); // Df
    twistAngleN(_q, this.axis);
    let lamF = N[3];
    if (lamF < 0) lamF += Math.PI * 2 * (lamF < -2.6 ? 1 : 0);
    lamF = Math.max(lamF, (this.omega * Tf) / 5, 0.35);
    this.lamF = lamF;
    N[0] = -lamF;
    qAxisAngle(_q2, this.axis);
    this.Epost.copy(_q2).multiply(_q);
    this.qExp = (this.omega * Tf) / lamF;
    vDistance(this.Hc, this.Hpost);
    const chordF = N[3];
    let L2f = 0.4 * chordF;
    L2f = L2f < 0.04 ? 0.04 : L2f > 0.45 ? 0.45 : L2f;
    const BF = this.BF;
    BF[0].copy(this.Hc);
    BF[1].x = this.Hc.x + vd.x * L2f;
    BF[1].y = this.Hc.y + vd.y * L2f;
    BF[1].z = this.Hc.z + vd.z * L2f;
    BF[3].copy(this.Hpost);
    N[0] = 0.65;
    vLerpVectors(BF[2], BF[1], this.Hpost);
    this.qH = (vh * Tf) / (3 * L2f);
  }

  // Racket during the analytic window (clip time in _T[0])
  // (accelProfile / decelProfile written out)
  swingAt(outH, outQ) {
    const def = this.def;
    const tau = _T[0];
    if (tau <= 0) {
      const T = -this.tA;
      let u = (tau - this.tA) / T;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      let m = this.pExp;
      const ap = m <= 3 ? u * u * (3 - 2 * u) + m * u * u * (u - 1) : Math.pow(u, m);
      const sig = -this.lam * (1 - ap);
      m = this.pH;
      _sw[0] = m <= 3 ? u * u * (3 - 2 * u) + m * u * u * (u - 1) : Math.pow(u, m);
      bezierBuf(this.B, outH);
      // the lag's leftover turn (beyond the twist about the swing's axis) goes
      // from rest and is gone at contact with no rate left (polish pass 2
      // review: (1 - u)^2 set off at full rate, and a volley's racket head
      // stepped from ~3 to ~13 m/s in the first frame of the forward swing)
      // ((1 - u)^2 (1 + 2u) and (1 - u)^3 (1 + 3u), half and half: most of it
      // before the swing is fast)
      const r1 = 1 - u;
      const r = 0.5 * r1 * r1 * (1 + 2 * u + r1 * (1 + 3 * u));
      _q3.identity();
      N[0] = r;
      qSlerp(_q3, this.Elag);
      N[0] = sig;
      qAxisAngle(_q, this.axis);
      outQ.copy(_q).multiply(_q3).multiply(this.Qc);
    } else {
      const Tf = def.tB;
      let u = tau / Tf;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const v = 1 - u;
      let m = this.qExp;
      const dp = 1 - (m <= 3 ? v * v * (3 - 2 * v) + m * v * v * (v - 1) : Math.pow(v, m));
      const sig = this.lamF * dp;
      m = this.qH;
      _sw[0] = 1 - (m <= 3 ? v * v * (3 - 2 * v) + m * v * v * (v - 1) : Math.pow(v, m));
      bezierBuf(this.BF, outH);
      _q3.identity();
      // (the residual on a smoothstep: all of it at tB with no rate left,
      // where u^2 ended at full rate and the follow-through keys took the
      // racket on from rest - a step of up to 15 m/s at tB)
      N[0] = u * u * (3 - 2 * u);
      qSlerp(_q3, this.Epost);
      N[0] = sig;
      qAxisAngle(_q, this.axis);
      outQ.copy(_q).multiply(_q3).multiply(this.Qc);
    }
  }

  // --- per frame ----------------------------------------------------------------
  // Writes this.params / this.req (the owner sets this.dt first). Returns
  // false when the stroke has finished.
  update(stroke, root, stepper) {
    const def = this.def;
    this.warpInto(stroke);
    const tau = this.tau;
    this.updateRun(root);
    this.solveContact(stroke, root, stepper);
    if (tau <= 0) {
      this.pickFinish(stroke);
      this.lastHit = this.now;
    }
    this.setupSwing();
    const p = this.params;
    _T[0] = tau;
    this.trunkAt(p);
    p.headPitch = 0;
    p.lookWeight = 1;
    this.girdleAt(p.girdleHit);
    p.girdleOff.set(0, 0, 0);
    if (def.across > 0 && def.offGrip === 'twoHandTop') {
      this.acrossAt();
      p.girdleOff.z = def.across * N[3];
    }
    if (this.type === 'serve') {
      // the shoulder line tips into the hit: the off shoulder down
      let u = this.tau < 0 ? (this.tau + 0.28) / 0.24 : 1 - (this.tau - 0.08) / 0.25;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      p.girdleOff.y = -0.04 * u * u * (3 - 2 * u);
    }

    // racket
    if (stroke.t < this.tA) {
      this.racketKey(def.preTrack, p.racketPos, p.racketQuat, p.hitPole);
    } else if (tau < def.tB) {
      this.swingAt(p.racketPos, p.racketQuat);
      // elbow: lag pole -> contact pole -> follow pole
      // (smooth01((tau - tA) / -tA), smooth01(tau / tB))
      let u = tau <= 0 ? (tau - this.tA) / -this.tA : tau / def.tB;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      N[0] = u * u * (3 - 2 * u);
      if (tau <= 0) vLerpVectors(p.hitPole, this.poleLag, this.poleC);
      else vLerpVectors(p.hitPole, this.poleC, this.polePost);
      if (tau > def.flowT) {
        // the follow-through keys take over while the swing is still running
        // out (it ends at tB at rest: the hand stopped there for 0.05 s and
        // the finish was a second movement)
        u = (tau - def.flowT) / (def.tB - def.flowT);
        u = u * u * (3 - 2 * u);
        this.racketKey(this.post, this.Hflow, this.Qflow, this.poleFlow);
        N[0] = u;
        vLerp(p.racketPos, this.Hflow);
        qSlerp(p.racketQuat, this.Qflow);
        vLerp(p.hitPole, this.poleFlow);
      }
    } else {
      this.racketKey(this.post, p.racketPos, p.racketQuat, p.hitPole);
    }
    p.gripQuat.copy(def.gripQ);
    if (def.clear !== null && tau < 0) this.clearChest(p);

    // off hand
    _T[0] = tau;
    let own = 0;
    if (def.finishes && tau < 0 && tau > OFF_OWN[0]) {
      // (a forehand's pointing arm: bent and raised by this player's habit
      // and this shot's, out and back a little sooner or later)
      let u = (tau - OFF_OWN[0]) / (OFF_OWN[1] - OFF_OWN[0]);
      u = u > 1 ? 1 : u;
      let v = tau / OFF_OWN[2];
      v = v > 1 ? 1 : v;
      own = u * u * (3 - 2 * u) * v * v * (3 - 2 * v);
      _T[0] = tau + OFF_OWN[3] * (2 * this.shot[3] - 1) * own;
    }
    // (from over the head the racket comes back on the hitting side: the off
    // hand waits for it, reaching across took the arm through the chest)
    if (this.finish === 3 && tau > 0.44) _T[0] = 0.44 + (tau - 0.44) * 0.65;
    def.offTrack.evalBuf(_T, _off);
    _T[0] = tau;
    if (own > 0) {
      const k = 1 - own * (0.02 + 0.16 * this.style[1] + 0.1 * this.shot[1]);
      _off[1] = -0.19 + (_off[1] + 0.19) * k;
      _off[2] = 0.13 + (_off[2] - 0.13) * k + own * (0.14 * (this.style[2] - 0.5) + 0.09 * (this.shot[2] - 0.5));
      _off[3] *= k;
    }
    this.trunkAt(_P);
    chestFrame(_P, _cp, _cq);
    p.offOnRacket = _off[0];
    p.offHandPos.x = _off[1];
    p.offHandPos.y = _off[2];
    p.offHandPos.z = _off[3];
    p.offHandPos.applyQuaternion(_cq).add(_cp);
    const o13 = _off[13];
    const bw = o13 < 0 ? 0 : o13 > 1 ? 1 : o13;
    if (bw > 0) {
      _a.x = _off[14];
      _a.y = _off[15];
      _a.z = _off[16];
      if (this.type === 'serve') {
        // the toss is exact: release at serveReleasePoint (body space)
        const R0 = this.release;
        _T[0] = -STROKES.serve.release;
        def.offTrack.evalBuf(_T, _off);
        _a.x += R0.x - _off[14];
        _a.y += R0.y - _off[15];
        _a.z += R0.z - _off[16];
        _T[0] = tau;
        def.offTrack.evalBuf(_T, _off);
      }
      N[0] = bw;
      vLerp(p.offHandPos, _a);
    }
    _a.x = _off[4];
    _a.y = _off[5];
    _a.z = _off[6];
    _a.applyQuaternion(_cq);
    _b.x = _off[7];
    _b.y = _off[8];
    _b.z = _off[9];
    _b.applyQuaternion(_cq);
    quatFromYZ(_a, _b, p.offHandQuat);
    p.offPole.x = _off[10];
    p.offPole.y = _off[11];
    p.offPole.z = _off[12];
    p.offPole.applyQuaternion(_cq);
    _T[0] = tau;
    def.offGripTrack.evalBuf(_T, _one);
    p.offGripY = _one[0];
    p.offGripQuat.copy(def.offGripQ);

    // look: lock on the contact point through the hit
    // ramp(tau, look[0] - 0.08, look[0]) * (1 - ramp(tau, look[1], look[1] + 0.12))
    let a = def.look[0] - 0.08;
    let b = def.look[0];
    let u = (tau - a) / (b - a);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const r = u * u * (3 - 2 * u);
    a = def.look[1];
    b = def.look[1] + 0.12;
    u = (tau - a) / (b - a);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const lw = r * (1 - u * u * (3 - 2 * u));
    this.lookWeightContact = lw;
    this.look.copy(stroke.contactPoint); // eyes on the ball itself
    if (this.type === 'serve' || this.type === 'overhead') {
      // watch the ball fall onto the contact point
      let k = -tau / 0.6;
      k = k < 0 ? 0 : k > 1 ? 1 : k;
      this.look.y += 0.6 * k;
    }

    this.updateFeet(stroke, root, stepper);
    this.lastT = stroke.t;
    return stroke.t < def.end;
  }

  // The hands' straight way back from the ready position, and on to the ball,
  // leads through the chest: round it, by up to def.clear m forward of it
  // (take-back, forward swing), nothing and no speed of its own at the ends.
  clearChest(p) {
    const c = this.def.clear;
    const tau = this.tau;
    let k = 0;
    if (tau > this.tA) {
      const u = 1 - tau / this.tA;
      k = c[1] * 45.56 * u * u * u * u * (1 - u) * (1 - u);
    } else if (tau < CLEAR_BACK[1]) {
      let u = (tau - CLEAR_BACK[0]) / (CLEAR_BACK[1] - CLEAR_BACK[0]);
      u = u < 0 ? 0 : u;
      k = c[0] * 28.93 * u * u * (1 - u) * (1 - u) * (1 - u);
    }
    if (k === 0) return;
    chestFrame(p, _cp, _cq);
    _a.x = 0;
    _a.y = 0;
    _a.z = k;
    _a.applyQuaternion(_cq);
    p.racketPos.x += _a.x;
    p.racketPos.y += _a.y;
    p.racketPos.z += _a.z;
  }

  // The overhead's jump (def.feet.leap).
  updateLeap(root, stepper) {
    const J = this.def.leap;
    const tau = this.tau;
    const F = stepper.feet;
    const off = -this.leapUp; // the push-off
    if (this.leapW < 0.5 && this.leap < 2 && !this.outgrown()) {
      // from the court: the back foot steps through after the hit
      const e = J.through;
      if (tau >= e.t && this.leap < 1) {
        this.leap = 4;
        if (this.footRun < 0.5 && !F[e.foot].swinging) {
          _a.x = e.to[0];
          _a.y = 0;
          _a.z = e.to[1];
          _b.x = Math.sin(e.to[2] * DEG);
          _b.y = 0;
          _b.z = Math.cos(e.to[2] * DEG);
          const S = STEP_ARGS;
          S[0] = e.dur;
          S[1] = e.h;
          S[2] = 0;
          S[3] = 0.4;
          stepper.stepToBuf(e.foot, root, _a, _b);
        }
      }
      return;
    }
    if (this.leap === 0) {
      // the running steps are timed to it (Stepper.aim)
      const go = off - LEAP.lead - tau;
      if (go > 0 && !this.outgrown()) {
        if (this.footRun > 0.3 && go < LEAP.set) stepper.aim = go;
        return;
      }
      if (tau > 0) return;
      // pushed off the foot on the court; the other one goes first
      const vx = root.velocity.x;
      const vz = root.velocity.z;
      const ahead = (F[0].cur.x - F[1].cur.x) * vx + (F[0].cur.z - F[1].cur.z) * vz > 0 ? 0 : 1;
      const a = F[0].swinging;
      this.leapFoot = this.footRun < 0.3 ? 1 : a === F[1].swinging ? ahead : a ? 1 : 0;
      this.leap = 2;
      this.airStep(1 - this.leapFoot, root, stepper);
    }
    stepper.push = this.leap === 2 || this.leap === 3;
    if (this.leap === 2 && tau >= off) {
      this.leap = 3;
      this.airStep(this.leapFoot, root, stepper);
    } else if (this.leap === 3 && !(F[0].air && F[1].air)) {
      this.leap = 4;
    }
    // (the jump's height is known better and better)
    if (this.leap > 1) for (let i = 0; i < 2; i++) if (F[i].air) {
      this.landing(i);
      STEP_ARGS[0] = N[3] - tau;
      stepper.airFor(i);
    }
    if (this.leap > 1) this.legsAt();
  }

  // the hips through the overhead's jump (clip time in _T[0]; the trunk row in
  // _tr, _lb[0] the authored drop): pushed off, thrown and caught
  leapAt() {
    const tau = _T[0];
    if (tau === 0) return; // (the contact's height is this row's)
    const yC = DIM.pelvisHeight + this.contactRise;
    const spring = this.def.spring !== null;
    let low = DIM.pelvisHeight - _lb[0];
    if (spring && tau > 0 && low < SPRING.low) low = SPRING.low; // (a low ball's deeper bend is the loading's)
    const T = this.leapUp;
    const g = spring ? SPRING.g : LEAP.g;
    const v = g * T;
    const top = yC - 0.5 * v * T;
    const t = tau < 0 ? -tau : tau;
    let y = yC - 0.5 * g * t * t;
    if (t > T) {
      let lo = top - 0.06;
      const most = spring ? SPRING.low : LEAP.low;
      lo = lo < most ? lo : most;
      if (spring && low < lo) lo = low;
      const te = (2 * (top - lo)) / v;
      let q = T + te - t;
      q = q > 0 ? q : 0;
      y = lo + ((top - lo) * q * q) / (te * te);
      if (spring && tau > 0) {
        // (the landing's own depth takes over smoothly: where the row was
        // still above the fall the hips went back up 3 cm in a frame)
        q = (t - T) / 0.16;
        q = q > 1 ? 1 : q;
        if (low > y) y += (low - y) * q * q * (3 - 2 * q);
      } else y = q > 0 && y > low ? y : low;
    }
    _tr[TR.drop] += (DIM.pelvisHeight - y - _tr[TR.drop]) * this.leapW;
  }

  // A server's take-off (def.spring): both feet as the legs run out.
  updateSpring(root, stepper) {
    const tau = this.tau;
    const F = stepper.feet;
    if (this.leap === 0 && (tau >= this.leaveAt || this.outgrown()) && tau < 0.15) {
      this.leap = 3;
      for (let i = 0; i < 2; i++) {
        const J = this.def.spring[i];
        _a.x = J.to[0];
        _a.y = 0;
        _a.z = J.to[1];
        const yaw = J.to[2] * DEG;
        _b.x = Math.sin(yaw);
        _b.y = 0;
        _b.z = Math.cos(yaw);
        const S = STEP_ARGS;
        S[0] = J.land - tau + (i === 0 ? 0 : this.leaveAt < 0 ? -this.leaveAt : 0.2);
        S[1] = 0.03;
        S[2] = J.toe * this.toes;
        S[3] = 0;
        S[4] = S[0];
        S[5] = J.back;
        stepper.airToBuf(i, root, _a, _b);
      }
    } else if (this.leap === 3 && !F[0].air && !F[1].air) this.leap = 4;
    if (this.leap === 3) this.legsAt();
  }

  // the hips are on their way up to the hit and a planted foot holds them down
  // (feet left wide or behind by a ball off the usual spot)
  outgrown() {
    // (on the run the steps are on their way to the take-off: only just before it)
    const from = this.def.spring === null && this.footRun > 0.3 ? this.tA - 0.1 : this.tA - 0.28;
    return this.tau > from && this.tau < 0.03 && this.legShort > 0.012;
  }

  // how long each leg is in the air now (this.legLen)
  legsAt() {
    const tau = this.tau;
    let u = tau / 0.12;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    u = u * u * (3 - 2 * u);
    this.legLen[1] = LEG * (LEGS.long + (LEGS.land - LEGS.long) * u);
    const fold = this.def.spring !== null ? LEGS.fold : LEGS.smash;
    let v = (tau - 0.26) / 0.18;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    v = v * v * (3 - 2 * v);
    this.legLen[0] = LEG * (LEGS.long + (fold - LEGS.long) * u + (LEGS.land - fold) * v);
  }

  // clip time foot i comes down from the overhead's jump (-> N[3])
  landing(i) {
    const s = this.def.leap.second;
    let u = this.runSpeed / 4;
    u = u > 1 ? 1 : u;
    N[3] = this.leapUp + 0.035 + (i === 1 ? 0 : s[0] + (s[1] - s[0]) * u);
  }

  airStep(i, root, stepper) {
    const L = this.def.leap;
    const J = L.foot[i];
    // (tucked up as high as the jump has time for)
    let k = 0.3 + (this.leapUp - 0.09) * 5;
    k = k > 1.1 ? 1.1 : k;
    _a.x = J.to[0] + 0.6 * this.lunge.x;
    _a.y = 0;
    _a.z = J.to[1] + 0.6 * this.lunge.z;
    const yaw = J.to[2] * DEG;
    _b.x = Math.sin(yaw);
    _b.y = 0;
    _b.z = Math.cos(yaw);
    const S = STEP_ARGS;
    this.landing(i);
    S[0] = N[3] - this.tau;
    S[1] = 0.03;
    S[2] = J.toe * k;
    S[3] = 0;
    S[4] = AIR_JOIN;
    S[5] = 0;
    stepper.airToBuf(i, root, _a, _b);
  }

  updateFeet(stroke, root, stepper) {
    const tau = this.tau;
    const def = this.def;
    const ft = def.feet;
    const r = this.req;
    _d.subVectors(this.C, def.nominal);
    const fk = 1 - this.run;
    const dx = _d.x;
    // (a full stretch plants the front foot further out)
    const fx = STANCE_FOLLOW_X + STRETCH_FOOT * this.stretch;
    _d.x = (dx < -fx ? -fx : dx > fx ? fx : dx) * fk;
    const dz = _d.z;
    _d.z = Math.min(Math.max(dz, -STANCE_FOLLOW_Z), STANCE_FOLLOW_Z) * fk;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? ft.stance.hit : ft.stance.off;
      const rest = r.rest[i];
      rest.x = s[0] + _d.x * s[3];
      rest.y = 0;
      rest.z = s[1] + _d.z * s[3];
      const py = s[2] * DEG;
      const rd = r.restDir[i];
      rd.x = Math.sin(py);
      rd.y = 0;
      rd.z = Math.cos(py);
      _T[0] = tau;
      def.heelTracks[i].evalBuf(_T, _one);
      r.restPitch[i] = _one[0];
    }
    // a ball further out is reached by the lunge and the arm, not by
    // planting the feet wider: the stance stays within STANCE_MAX
    vDistance(r.rest[0], r.rest[1]);
    const w = N[3];
    const wMax = STANCE_MAX + STRETCH_STANCE * this.stretch;
    if (w > wMax) {
      _a.addVectors(r.rest[0], r.rest[1]).multiplyScalar(0.5);
      const k = wMax / w;
      for (let i = 0; i < 2; i++) {
        const rest = r.rest[i].sub(_a);
        rest.x *= k;
        rest.y *= k;
        rest.z *= k;
        rest.add(_a);
      }
    }
    r.maxStance = wMax + 0.08;
    r.lat.set(1, 0, 0);
    r.shuffle = 0;
    r.walk = 0;
    r.auto = tau >= ft.lock[0] && tau <= ft.lock[1] ? 0 : 1;
    r.tol = 0.12;
    r.yawTol = 40 * DEG;
    r.stepHeight = 0.07;
    // scripted steps whose time has come (running into the ball, the gait
    // keeps stepping instead)
    const scripted = this.footRun < 0.5 && this.slide < 0.3;
    for (let k = 0; k < def.events.length; k++) {
      const ev = def.events[k];
      if (ev.t > this.firedUpTo && ev.t <= tau) {
        if (tau - ev.t > ev.dur * 0.8 || !scripted) continue; // too late to play it
        _a.x = ev.to[0] + _d.x * ev.rel;
        _a.y = 0;
        _a.z = ev.to[1] + _d.z * ev.rel;
        const yaw = ev.to[2] * DEG;
        _b.x = Math.sin(yaw);
        _b.y = 0;
        _b.z = Math.cos(yaw);
        const S = STEP_ARGS;
        S[0] = ev.dur - (tau - ev.t);
        S[1] = ev.h;
        S[2] = ev.toe ?? 0;
        S[3] = 0.4;
        stepper.stepToBuf(ev.foot, root, _a, _b);
      }
    }
    this.firedUpTo = Math.max(this.firedUpTo, tau);
    if (def.leap !== null) this.updateLeap(root, stepper);
    else if (def.spring !== null) this.updateSpring(root, stepper);
    // pivot planted feet on the ball of the foot
    for (let i = 0; i < 2; i++) {
      const win = i === 0 ? ft.pivot.hit : ft.pivot.off;
      const f = stepper.feet[i];
      if (tau >= win[0] && tau <= win[1] && !f.swinging) {
        _T[0] = tau;
        def.pivotYawTracks[i].evalBuf(_T, _one);
        const target = _one[0];
        const prev = f.pivotAcc ?? 0;
        // (a foot that comes down with the pivot under way joins it, no snap)
        const m = PIVOT_RATE * this.dt;
        let dYaw = target - prev;
        dYaw = dYaw > m ? m : dYaw < -m ? -m : dYaw;
        f.pivotAcc = prev + dYaw;
        // rotate the world toe direction about +y (body handedness via the root)
        N[0] = dYaw;
        root.rotateWorldDirAboutUpN(f.dir);
      } else if (!(tau >= win[0] && tau <= win[1])) f.pivotAcc = 0;
    }
  }
}

// bezier with the parameter in _sw[0] (the vector maths written out)
function bezierBuf(B, out) {
  const s = _sw[0];
  const u = 1 - s;
  const b0 = u * u * u;
  const b1 = 3 * u * u * s;
  const b2 = 3 * u * s * s;
  const b3 = s * s * s;
  out.x = b0 * B[0].x + b1 * B[1].x + b2 * B[2].x + b3 * B[3].x;
  out.y = b0 * B[0].y + b1 * B[1].y + b2 * B[2].y + b3 * B[3].y;
  out.z = b0 * B[0].z + b1 * B[1].z + b2 * B[2].z + b3 * B[3].z;
  return out;
}

// N[3] = ik.twistAngle(q, axis)
function twistAngleN(q, axis) {
  const p = q._x * axis.x + q._y * axis.y + q._z * axis.z;
  let w = q._w;
  let s = p;
  if (w < 0) {
    w = -w;
    s = -s;
  }
  N[3] = 2 * Math.atan2(s, w);
}

// serveReleasePoint in body space (it is defined relative to the feet and yaw)
const SERVE_RELEASE_BODY = (() => {
  const p = serveReleasePoint(new THREE.Vector3(), 0, 'left', new THREE.Vector3());
  // left-handed body facing +z is unmirrored: body x = world x
  return new THREE.Vector3(p.x, p.y, p.z);
})();
export { SERVE_RELEASE_BODY, REACH_G };
