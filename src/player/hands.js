// The off hand you toss the ball with: a simple stylised glove, cupped to
// hold a ball, built in WebXR GRIP space so it can be posed straight from the
// controller's grip pose.
//
// Grip space (as in the contract): origin in the centre of the fist, -Z runs
// along the held rod toward the thumb/index side (where the fist points),
// +X is the back of the RIGHT hand (so the right palm faces -X and the left
// palm faces +X), +Y up the thumb side in a handshake grip. The forearm leaves
// toward +Z. Fingers lie along -Z and curl toward the palm.
//
// One merged geometry with vertex colours (glove + cuff) = one draw call,
// about 1.5k triangles. Real-hand size: palm 8.5 cm wide, hand ~18 cm long.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALL } from '../core/constants.js';

// Palm normal in grip space: -X for the right hand, +X for the left.
export const palmSign = (hand) => (hand === 'left' ? 1 : -1);

// Where the ball's centre sits in grip space when held in the cupped hand:
// resting on the base of the curled fingers in front of the palm, the way a
// server holds the ball in the fingertips.
const PALM_SURFACE = 0.009; // palm skin is this far from the grip origin toward the palm side
export const BALL_OFFSET = Object.freeze({
  right: Object.freeze(new THREE.Vector3(-(PALM_SURFACE + BALL.radius + 0.003), 0, -0.056)),
  left: Object.freeze(new THREE.Vector3(PALM_SURFACE + BALL.radius + 0.003, 0, -0.056)),
});
export const ballOffset = (hand, out = new THREE.Vector3()) => out.copy(hand === 'left' ? BALL_OFFSET.left : BALL_OFFSET.right);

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

// A curled finger: three segments starting at the knuckle, running along -Z
// and bending toward the palm by increasing angles.
function finger(parts, s, knuckle, lengths, bends, r, color) {
  let p = knuckle.clone();
  let ang = 0;
  for (let i = 0; i < lengths.length; i++) {
    ang += bends[i];
    // direction in the X/Z plane: -Z rotated toward the palm (s * X)
    const d = new THREE.Vector3(s * Math.sin(ang), 0, -Math.cos(ang));
    const q = p.clone().addScaledVector(d, lengths[i]);
    parts.push(bone(p, q, r * (1 - 0.08 * i), color, 7));
    p = q;
  }
}

export function createHandMesh(hand = 'left', { color = 0xf2f2ee, cuffColor = 0x1f4f8f } = {}) {
  const s = palmSign(hand);
  const glove = new THREE.Color(color);
  const cuff = new THREE.Color(cuffColor);
  const parts = [];

  // Palm: a flattened ellipsoid, back of the hand bulging away from the palm.
  parts.push(blob(new THREE.Vector3(-s * 0.006, 0, 0.012), new THREE.Vector3(0.016, 0.042, 0.05), glove));

  // Fingers (index at the thumb side, +Y). Knuckles along the front of the palm.
  const fingers = [
    { y: 0.027, l: [0.044, 0.026, 0.021], r: 0.0095 }, // index
    { y: 0.009, l: [0.048, 0.029, 0.022], r: 0.0098 }, // middle
    { y: -0.009, l: [0.045, 0.027, 0.021], r: 0.0094 }, // ring
    { y: -0.026, l: [0.036, 0.021, 0.018], r: 0.0085 }, // little
  ];
  for (const f of fingers) {
    const k = new THREE.Vector3(-s * 0.004, f.y, -0.032);
    finger(parts, s, k, f.l, [0.35, 0.5, 0.45], f.r, glove);
  }

  // Thumb: from the base of the palm on the thumb side, angled forward and
  // across toward the palm so it closes around the ball.
  const t0 = new THREE.Vector3(-s * 0.002, 0.032, 0.025);
  const t1 = new THREE.Vector3(s * 0.012, 0.05, -0.005);
  const t2 = new THREE.Vector3(s * 0.028, 0.052, -0.03);
  const t3 = new THREE.Vector3(s * 0.042, 0.045, -0.048);
  parts.push(bone(t0, t1, 0.0125, glove), bone(t1, t2, 0.0105, glove), bone(t2, t3, 0.0095, glove, 7));

  // Wrist cuff (a different colour so the hand reads at a glance).
  parts.push(bone(new THREE.Vector3(-s * 0.004, 0, 0.06), new THREE.Vector3(-s * 0.004, 0, 0.095), 0.03, cuff, 14));

  const geom = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  geom.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = `hand-${hand}`;
  const group = new THREE.Group();
  group.name = `hand-${hand}-grip`;
  group.add(mesh);
  return group;
}
