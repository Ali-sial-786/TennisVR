// The player's two gloves, built in WebXR GRIP space so they can be posed
// straight from a controller's grip pose:
//   'hold'  the off hand you toss with: loosely cupped round the ball
//   'grip'  the racket hand: a fist wrapped round the racket handle
// Same glove, same cuff, one merged geometry and one draw call each.
//
// Grip space (WebXR spec, and OpenXR's grip pose that Quest Browser passes
// through): if you hold a straight rod, the origin is the centroid of your
// curled fingers and -Z runs along the rod toward your thumb; +X comes out of
// the back of the RIGHT hand (so the right palm faces -X and the left palm
// faces +X); +Y = Z x X points back along the forearm toward the elbow. On a
// Touch / Touch Plus the rod is the controller's handle: the profile model
// (meta-quest-touch-plus, authored in grip space) has its handle along Z from
// z = +0.073 (bottom) to the face plate at z = -0.03..-0.05, the trigger on
// the -Y side (front, under the index finger) and the grip button on the
// finger side. So, holding a controller with the arm forward in a handshake:
// -Z is up and a little forward, -Y forward, +Y back toward the elbow.
//
// (An earlier version of this file modelled the glove with -Z as the
// direction the fist points and the forearm along +Z: 90 degrees about X
// from the real grip space, which on a headset would have shown the off-hand
// glove with its fingers pointing up out of the controller.)
//
// The 'grip' glove's fist hugs a handle of radius GRIP_HANDLE_RADIUS along
// Z: every finger bone is kept tangent to (never inside) it. It is posed
// from the RACKET's pose, not the controller's, with gripHandMount(), so it
// stays on the handle whatever the alignment trims are (see there).
//
// Real-hand size: palm 8.5 cm wide, hand ~18 cm long. About 1.5k triangles
// per glove, vertex colours (glove + cuff), MeshLambert.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALL } from '../core/constants.js';
import { RACKET } from '../racket/racketSpec.js';

// Palm normal in grip space: -X for the right hand, +X for the left.
export const palmSign = (hand) => (hand === 'left' ? 1 : -1);

// The real hand on a Touch Plus sits a little toward the little finger from
// the grip origin (index on the trigger at z ≈ -0.026, little finger near
// z ≈ +0.055): the gloves are centred there too.
const STACK_Z = 0.01;

// Where the ball's centre sits in grip space when held in the cupped 'hold'
// glove: in front of the palm, in the curled fingers.
const PALM_SURFACE = 0.009; // palm skin is this far from the grip origin toward the palm side
export const BALL_OFFSET = Object.freeze({
  right: Object.freeze(new THREE.Vector3(-(PALM_SURFACE + BALL.radius + 0.003), -0.056, STACK_Z)),
  left: Object.freeze(new THREE.Vector3(PALM_SURFACE + BALL.radius + 0.003, -0.056, STACK_Z)),
});
export const ballOffset = (hand, out = new THREE.Vector3()) => out.copy(hand === 'left' ? BALL_OFFSET.left : BALL_OFFSET.right);

// The racket handle the 'grip' glove closes on: the octagonal pallet's
// corners (apothem 16.2 mm / cos 22.5°) plus an overgrip.
export const GRIP_HANDLE_RADIUS = RACKET.handle.apothem / Math.cos(Math.PI / 8) + 0.0005;

const _a = new THREE.Vector3();
const _y = new THREE.Vector3(0, 1, 0);

// Capsule from point a to point b (grip space), radius r, coloured.
function bone(a, b, r, color, radial = 8) {
  const len = _a.subVectors(b, a).length();
  const g = new THREE.CapsuleGeometry(r, Math.max(0.0001, len), 3, radial, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(_y, _a.normalize());
  g.applyQuaternion(q);
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return paint(g, color);
}

function blob(center, scale, color, w = 14, h = 10) {
  const g = new THREE.SphereGeometry(1, w, h);
  g.scale(scale.x, scale.y, scale.z);
  g.translate(center.x, center.y, center.z);
  return paint(g, color);
}

function paint(g, color) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) (c[i * 3] = color.r), (c[i * 3 + 1] = color.g), (c[i * 3 + 2] = color.b);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

// ------------------------------------------------------------------ hold --

// The cupped glove was designed in a "pointing" frame (fingers along -Z,
// thumb +Y, forearm +Z); P() maps that frame into grip space (fingers -Y,
// thumb -Z, forearm +Y), shifted onto the real hand.
const P = (x, y, z) => new THREE.Vector3(x, z, -y + STACK_Z); // points
const D = (x, y, z) => new THREE.Vector3(x, z, -y); // directions

// A curled finger: three segments starting at the knuckle, running forward
// and bending toward the palm by increasing angles.
function holdFinger(parts, s, knuckle, lengths, bends, r, color) {
  let p = knuckle.clone();
  let ang = 0;
  for (let i = 0; i < lengths.length; i++) {
    ang += bends[i];
    const d = D(s * Math.sin(ang), 0, -Math.cos(ang));
    const q = p.clone().addScaledVector(d, lengths[i]);
    parts.push(bone(p, q, r * (1 - 0.08 * i), color, 7));
    p = q;
  }
}

function holdGlove(s, glove, cuff) {
  const parts = [];
  // Palm: a flattened ellipsoid, back of the hand bulging away from the palm.
  const pc = P(-s * 0.006, 0, 0.012);
  parts.push(blob(pc, new THREE.Vector3(0.016, 0.05, 0.042), glove));
  // Fingers (index at the thumb side). Knuckles along the front of the palm.
  const fingers = [
    { y: 0.027, l: [0.044, 0.026, 0.021], r: 0.0095 }, // index
    { y: 0.009, l: [0.048, 0.029, 0.022], r: 0.0098 }, // middle
    { y: -0.009, l: [0.045, 0.027, 0.021], r: 0.0094 }, // ring
    { y: -0.026, l: [0.036, 0.021, 0.018], r: 0.0085 }, // little
  ];
  for (const f of fingers) holdFinger(parts, s, P(-s * 0.004, f.y, -0.032), f.l, [0.35, 0.5, 0.45], f.r, glove);
  // Thumb: from the base of the palm on the thumb side, angled forward and
  // across toward the palm so it closes around the ball.
  const t0 = P(-s * 0.002, 0.032, 0.025);
  const t1 = P(s * 0.012, 0.05, -0.005);
  const t2 = P(s * 0.028, 0.052, -0.03);
  const t3 = P(s * 0.042, 0.045, -0.048);
  parts.push(bone(t0, t1, 0.0125, glove), bone(t1, t2, 0.0105, glove), bone(t2, t3, 0.0095, glove, 7));
  // Wrist cuff (a different colour so the hand reads at a glance).
  parts.push(bone(P(-s * 0.004, 0, 0.06), P(-s * 0.004, 0, 0.095), 0.03, cuff, 14));
  return parts;
}

// ------------------------------------------------------------------ grip --

// Wrap a finger round the handle: from the knuckle, each phalanx is laid
// along the tangent to the circle (radius d about the Z axis) that the
// finger's centre line must not cross, so it hugs the handle without going
// into it. b = +1 for the right hand (back of the hand toward +X), -1 left.
// The wrap runs from the palm (+bX) round the front (-Y) to the far side.
function gripFinger(parts, b, knuckle, lengths, r, color, zDrift = 0) {
  const d = GRIP_HANDLE_RADIUS + r;
  let x = b * knuckle.x; // work with the right hand's x, mirror at the end
  let y = knuckle.y;
  let z = knuckle.z;
  let prev = new THREE.Vector3(b * x, y, z);
  for (let i = 0; i < lengths.length; i++) {
    const rr = Math.sqrt(x * x + y * y);
    const th = Math.atan2(y, x);
    const beta = Math.acos(Math.min(1, d / Math.max(rr, d))); // tangent point angle
    // clockwise (decreasing angle): palm (+X) -> front (-Y) -> far side (-X)
    const tx = d * Math.cos(th - beta) - x;
    const ty = d * Math.sin(th - beta) - y;
    const tl = Math.sqrt(tx * tx + ty * ty) || 1;
    // a little extra curl each joint so the finger closes like a real one
    const curl = 0.12 * (i + 1);
    const c = Math.cos(-curl);
    const sn = Math.sin(-curl);
    const dx = (tx / tl) * c - (ty / tl) * sn;
    const dy = (tx / tl) * sn + (ty / tl) * c;
    x += dx * lengths[i];
    y += dy * lengths[i];
    // never inside the handle
    const m = Math.sqrt(x * x + y * y);
    if (m < d) (x *= d / m), (y *= d / m);
    z += zDrift * lengths[i];
    const next = new THREE.Vector3(b * x, y, z);
    parts.push(bone(prev, next, r * (1 - 0.07 * i), color, 7));
    prev = next;
  }
}

function gripGlove(s, glove, cuff) {
  const b = -s; // back of the hand: +X right, -X left
  const R = GRIP_HANDLE_RADIUS;
  const parts = [];
  const z0 = STACK_Z;
  // Palm on the back-of-hand side of the handle, metacarpals running back
  // toward the wrist (+Y); thenar (thumb ball) and heel pads either end.
  parts.push(blob(new THREE.Vector3(b * (R + 0.0115), 0.014, z0 - 0.002), new THREE.Vector3(0.0125, 0.038, 0.043), glove));
  parts.push(blob(new THREE.Vector3(b * (R + 0.006), 0.012, z0 - 0.034), new THREE.Vector3(0.012, 0.024, 0.014), glove));
  parts.push(blob(new THREE.Vector3(b * (R + 0.006), 0.02, z0 + 0.034), new THREE.Vector3(0.011, 0.024, 0.013), glove));
  // Fingers from the knuckles at the front edge of the palm, index nearest
  // the thumb (-Z); the index reaches up the handle a little ("trigger finger").
  const fingers = [
    { z: -0.021, l: [0.043, 0.025, 0.02], r: 0.0095, drift: -0.12 }, // index
    { z: -0.002, l: [0.046, 0.028, 0.021], r: 0.0098, drift: 0 }, // middle
    { z: 0.017, l: [0.043, 0.026, 0.02], r: 0.0094, drift: 0.03 }, // ring
    { z: 0.034, l: [0.034, 0.021, 0.018], r: 0.0085, drift: 0.06 }, // little
  ];
  for (const f of fingers) {
    const k = new THREE.Vector3(b * (R + 0.012), -0.012, z0 + f.z);
    parts.push(blob(k, new THREE.Vector3(0.0105, 0.0105, 0.0105), glove, 10, 8)); // knuckle
    gripFinger(parts, b, k, f.l, f.r, glove, f.drift);
  }
  // Thumb: from the thenar across the front of the handle, above the index
  // finger, its tip resting on the far side.
  const t0 = new THREE.Vector3(b * (R + 0.009), 0.012, z0 - 0.04);
  const t1 = new THREE.Vector3(b * (R + 0.002), -0.014, z0 - 0.047);
  const t2 = new THREE.Vector3(b * -0.004, -(R + 0.011), z0 - 0.045);
  const t3 = new THREE.Vector3(b * -(R + 0.004), -0.013, z0 - 0.04);
  parts.push(bone(t0, t1, 0.012, glove), bone(t1, t2, 0.0105, glove), bone(t2, t3, 0.0095, glove, 7));
  // Wrist cuff, back along the forearm.
  parts.push(bone(new THREE.Vector3(b * (R + 0.006), 0.055, z0), new THREE.Vector3(b * (R + 0.006), 0.09, z0), 0.03, cuff, 14));
  return parts;
}

// hand: 'left' | 'right'. pose: 'hold' (off hand, cupped round the ball) or
// 'grip' (racket hand, fist round the handle). Returns a Group in grip space.
export function createHandMesh(hand = 'left', { pose = 'hold', color = 0xf2f2ee, cuffColor = 0x1f4f8f } = {}) {
  const s = palmSign(hand);
  const glove = new THREE.Color(color);
  const cuff = new THREE.Color(cuffColor);
  const parts = pose === 'grip' ? gripGlove(s, glove, cuff) : holdGlove(s, glove, cuff);
  const geom = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  geom.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = `hand-${hand}-${pose}`;
  const group = new THREE.Group();
  group.name = `hand-${hand}-${pose}-grip`;
  group.add(mesh);
  return group;
}

// ------------------------------------------------------- racket mounting --

const DEG = Math.PI / 180;
const ONE = new THREE.Vector3(1, 1, 1);
// RacketRig's nominal mount basis (racket X = -grip Y, Y = -grip Z, Z = +grip X)
const BASIS_INV = new THREE.Quaternion()
  .setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)))
  .invert();
const _qr = new THREE.Quaternion();
const _pm = new THREE.Vector3();

// Where the 'grip' glove sits in the RACKET frame: handWorld = racketWorld x
// gripHandMount(hand, trims). The glove's origin is the palm point on the
// handle (racket y = gripOriginY - offset, i.e. exactly the controller's grip
// origin), it follows the pitch trim so the handle always runs straight
// through the fist, and it ignores the roll trim (the handle turns inside a
// round fist, so the glove keeps the real palm's orientation). With zero
// pitch the glove is exactly on the controller's grip pose. Mirrors
// racketRig.mountPose's conventions (roll sign per hand, slide clamp).
export function gripHandMount(hand = 'right', trims = {}, out = new THREE.Matrix4()) {
  const rollDeg = (trims && trims.rollDeg) || 0;
  const offsetMm = (trims && trims.offsetMm) || 0;
  const handSign = hand === 'left' ? 1 : -1;
  _qr.setFromAxisAngle(_y, -handSign * rollDeg * DEG).multiply(BASIS_INV);
  const gripY = Math.min(0.19, Math.max(0.02, RACKET.gripOriginY - offsetMm / 1000));
  return out.compose(_pm.set(0, gripY, 0), _qr, ONE);
}
