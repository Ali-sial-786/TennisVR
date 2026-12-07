// Shared stroke timing and body measurements. The AI brain (src/ai) plans
// with these numbers and the animated body (src/character) plays them, so the
// racket arrives at the ball exactly when the brain says it does.
//
// All stroke times are in seconds relative to ball contact (t = 0).
// A stroke runs from t = -(windup + swing) to t = +follow.
//   windup : preparation (unit turn, take-back). May be held longer.
//   swing  : forward swing into contact. Fixed length: this is what the eye
//            reads as racket speed.
//   follow : follow-through. The player can't start a new stroke until it ends
//            and moves at reduced speed during it.
import * as THREE from 'three';

export const STROKES = Object.freeze({
  forehand: Object.freeze({ windup: 0.55, swing: 0.22, follow: 0.5 }),
  backhand: Object.freeze({ windup: 0.55, swing: 0.22, follow: 0.5 }), // two-handed drive
  slice: Object.freeze({ windup: 0.5, swing: 0.26, follow: 0.45 }), // one-handed backhand slice
  forehandVolley: Object.freeze({ windup: 0.22, swing: 0.12, follow: 0.25 }),
  backhandVolley: Object.freeze({ windup: 0.22, swing: 0.12, follow: 0.25 }),
  overhead: Object.freeze({ windup: 0.7, swing: 0.2, follow: 0.5 }),
  // Serve: the full motion from the start of the toss. `release` is when the
  // ball leaves the tossing hand (seconds before contact).
  serve: Object.freeze({ windup: 1.75, swing: 0.25, follow: 0.7, release: 1.0 }),
});

export const strokeStart = (type) => -(STROKES[type].windup + STROKES[type].swing);
export const strokeEnd = (type) => STROKES[type].follow;

// Body measurements for a 1.85 m player holding a 0.685 m racket.
// Offsets are in the player's own frame: +forward toward where the body
// faces, +side toward the hitting-arm side (right for a right-hander).
export const BODY = Object.freeze({
  height: 1.85,
  shoulderHeight: 1.52,
  hipHeight: 0.98,
  armLength: 0.66, // shoulder to grip
  racketReach: 0.41, // palm (0.10 m up the handle) to the centre of the strings
  // Comfortable contact point of the racket's sweet spot, relative to the feet
  contact: Object.freeze({
    forehand: Object.freeze({ side: 0.72, forward: 0.38, minY: 0.35, idealY: 0.95, maxY: 1.75 }),
    backhand: Object.freeze({ side: -0.58, forward: 0.42, minY: 0.35, idealY: 0.9, maxY: 1.55 }),
    slice: Object.freeze({ side: -0.62, forward: 0.3, minY: 0.25, idealY: 0.85, maxY: 1.6 }),
    forehandVolley: Object.freeze({ side: 0.6, forward: 0.5, minY: 0.3, idealY: 1.25, maxY: 2.0 }),
    backhandVolley: Object.freeze({ side: -0.5, forward: 0.5, minY: 0.3, idealY: 1.2, maxY: 1.9 }),
    overhead: Object.freeze({ side: 0.22, forward: 0.3, minY: 2.0, idealY: 2.6, maxY: 2.95 }),
    serve: Object.freeze({ side: 0.18, forward: 0.42, minY: 2.6, idealY: 2.72, maxY: 2.85 }),
  }),
  maxStretch: 0.45, // extra reach (m) available when lunging; costs accuracy
  // Full stretch: the most a contact point can lie beyond the comfortable one
  // (a long last step - an open-stance lunge or a slide - with the pelvis
  // over the outside foot, the trunk leaning out and the arm long). Only a
  // defensive "get" is played from out there; how much of it a player uses
  // is footwork skill (the AI profiles' `reach`).
  maxReach: 0.9,
});

// Body facing. yaw is the rotation about +y of a body whose own forward is +z:
// forward = (sin yaw, 0, cos yaw). yaw = 0 faces +z, yaw = PI faces -z.
export function forwardOf(yaw, out = new THREE.Vector3()) {
  return out.set(Math.sin(yaw), 0, Math.cos(yaw));
}
// Unit vector toward the hitting-arm side of the body.
export function hittingSideOf(yaw, handed = 'right', out = new THREE.Vector3()) {
  const s = handed === 'left' ? 1 : -1;
  // right of a body facing +z is -x
  return out.set(s * Math.cos(yaw), 0, -s * Math.sin(yaw));
}

// World position of a stroke's contact point for a player standing at `feet`
// facing `yaw`, at contact height y.
export function contactPointFor(type, feet, yaw, handed, y, out = new THREE.Vector3()) {
  const c = BODY.contact[type];
  const f = forwardOf(yaw, _f);
  const s = hittingSideOf(yaw, handed, _s);
  return out.copy(feet).addScaledVector(f, c.forward).addScaledVector(s, c.side).setY(y);
}

// Where the ball leaves the tossing hand on a serve: arm extended up and
// slightly forward on the non-hitting side.
export function serveReleasePoint(feet, yaw, handed, out = new THREE.Vector3()) {
  const f = forwardOf(yaw, _f);
  const s = hittingSideOf(yaw, handed, _s);
  return out.copy(feet).addScaledVector(f, 0.38).addScaledVector(s, -0.08).setY(1.95);
}

const _f = new THREE.Vector3();
const _s = new THREE.Vector3();
