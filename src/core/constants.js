// Shared constants: court geometry, ball, air, surfaces. SI units throughout.
//
// World frame (three.js, right-handed, y up):
//   origin  = centre of the court on the ground, directly under the net
//   x       = along the net (positive to the near player's right as they face the net)
//   z       = along the court. The net is the plane z = 0.
//   NEAR    = the human player's half, z > 0  (baseline at z = +11.885)
//   FAR     = the opponent's half,     z < 0  (baseline at z = -11.885)
// The human faces -z, which is also WebXR's default forward.
import * as THREE from 'three';

export const NEAR = 'near';
export const FAR = 'far';
export const other = (side) => (side === NEAR ? FAR : NEAR);
// +1 for the near half (z > 0), -1 for the far half (z < 0)
export const zSign = (side) => (side === NEAR ? 1 : -1);
export const sideOfZ = (z) => (z >= 0 ? NEAR : FAR);

export const COURT = Object.freeze({
  length: 23.77,
  halfLength: 11.885, // net to baseline
  singlesWidth: 8.23,
  singlesHalf: 4.115,
  doublesWidth: 10.97,
  doublesHalf: 5.485,
  serviceLine: 6.4, // net to service line
  lineWidth: 0.05,
  baselineWidth: 0.1,
  centreMark: 0.1, // length of the centre mark on the baseline
  runBack: 6.4, // clear space behind each baseline
  runSide: 3.66, // clear space beside each doubles sideline
  fenceHeight: 3.2, // back and side walls
});

// Playing-area limits (walls). Balls and players stay inside these.
export const BOUNDS = Object.freeze({
  x: COURT.doublesHalf + COURT.runSide, // 9.145
  z: COURT.halfLength + COURT.runBack, // 18.285
});

export const NET = Object.freeze({
  centreHeight: 0.914,
  postHeight: 1.07,
  postX: COURT.doublesHalf + 0.914, // 6.399: posts 0.914 m outside the doubles lines
  singlesStickX: COURT.singlesHalf + 0.914, // 5.029: singles sticks hold the net at 1.07 m
  tapeWidth: 0.05, // white band along the top (5 cm each side)
  cordRadius: 0.006,
  postRadius: 0.04,
});

// Height of the top of the net at lateral position x. The centre strap pulls
// the net down to 0.914 m; it rises in a straight line to 1.07 m at the
// singles sticks and stays there out to the posts.
export function netHeightAt(x) {
  const ax = Math.abs(x);
  if (ax >= NET.singlesStickX) return NET.postHeight;
  return NET.centreHeight + (NET.postHeight - NET.centreHeight) * (ax / NET.singlesStickX);
}

export const BALL = Object.freeze({
  mass: 0.0577, // kg (ITF: 56.0 - 59.4 g)
  radius: 0.0335, // m  (ITF: 65.4 - 68.6 mm diameter)
  inertiaFactor: 0.55, // I = 0.55 m R^2 (hollow rubber shell with felt)
});
export const BALL_INERTIA = BALL.inertiaFactor * BALL.mass * BALL.radius * BALL.radius;
export const BALL_AREA = Math.PI * BALL.radius * BALL.radius;

export const AIR = Object.freeze({
  density: 1.21, // kg/m^3 at about 20 C, sea level
  cd: 0.55, // drag coefficient of a new ball (flat across rally speeds)
  clMax: 0.35, // lift coefficient cap; CL = S / (2S + 1), S = R w / v
  spinDecay: 0.0067, // 1/m: dw/dt = -spinDecay * v * w
});

export const GRAVITY = 9.81;
export const GRAVITY_VEC = Object.freeze(new THREE.Vector3(0, -GRAVITY, 0));

// Court surfaces. `cor` is the vertical coefficient of restitution for a
// medium-speed oblique bounce, `mu` the sliding friction coefficient, `corX`
// the tangential restitution when the ball grips. See src/physics/bounce.js.
// ITF court pace rating: CPR = 100 (1 - mu) + 150 (0.81 - cor), which puts
// these at 41.5 (hard, medium-fast), 22 (clay, slow) and 51 (grass, fast).
// (Closing pass: grass was 0.78 / 0.58, its bounce only 7-9 % lower than
// hard's; at 0.77 / 0.55 a flat ball's apex after the bounce is 14-16 %
// below hard's and it keeps a little more pace through the court: a skid.
// 0.75 / 0.52 overshot, 23 % lower, and its forehand rebounded flatter than
// it came in, outside Lane et al.'s 0-10 deg (physicsReference.test.js).
// The ITF drop test is hard's: unchanged.)
export const SURFACES = Object.freeze({
  hard: Object.freeze({ id: 'hard', name: 'Hard court', cor: 0.8, mu: 0.6, corX: 0.1, court: 0x2f5f9e, surround: 0x2d7a55, line: 0xf4f4f0 }),
  clay: Object.freeze({ id: 'clay', name: 'Clay', cor: 0.83, mu: 0.75, corX: 0.1, court: 0xc2603a, surround: 0xb5562f, line: 0xf2ede4 }),
  grass: Object.freeze({ id: 'grass', name: 'Grass', cor: 0.77, mu: 0.55, corX: 0.05, court: 0x4c8c3a, surround: 0x3f7d31, line: 0xf6f6f2 }),
});

export const rpm = (radPerSec) => (radPerSec * 60) / (2 * Math.PI);
export const radPerSec = (rpmValue) => (rpmValue * 2 * Math.PI) / 60;
export const kmh = (mps) => mps * 3.6;
export const mps = (kmhValue) => kmhValue / 3.6;
