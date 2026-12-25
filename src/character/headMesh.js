// The players' heads (polish pass 2): one sculpted surface from the chin to
// the crown - a skull, a jaw, cheekbones, a brow ridge, a nose bridge and
// tip, eye sockets, a mouth - on a grid that is denser across the face (the
// columns crowd toward the front, the rows through the features), shaded in
// its vertex colours (sockets, nostrils, the mouth line, under the chin).
// Eyes are eyeballs behind an almond opening cut by two lids (a shaded
// off-white sclera, an iris and a pupil, a dark lash line), eyebrows are thin
// strips on the brow, ears are turned shells with a darker bowl. Hair is a shell over
// the scalp that thins to nothing at an irregular hairline (temples, a
// sideburn, the nape), so it has a silhouette and no helmet edge; a few cuts
// (LOOKS). On top, a cap (a smooth crown with panel seams, a curved brim), a
// visor, a headband or nothing. All rigid on the head bone; no texture.
import * as THREE from 'three';
import { BONE, BONE_COUNT, DIM } from './skeleton.js';
import { MAT, smoothstep, bell, surface, blob, capsule, emblem, spline } from './meshKit.js';

// [y, halfWidth, frontZ, backZ, front exponent] of the head's cross-sections
// (head bone frame, metres at 1.85 m; +z the face): the front exponent < 2
// gives the jaw its point toward the chin, > 2 flattens the face.
const HEAD_ROWS = [
  [-0.028, 0, 0.074, 0.05, 2],
  [-0.025, 0.018, 0.09, 0.04, 2],
  [-0.018, 0.032, 0.097, 0.012, 2.055],
  [-0.008, 0.043, 0.1, -0.012, 2.11],
  [0.002, 0.051, 0.102, -0.028, 2.165],
  [0.014, 0.058, 0.103, -0.044, 2.22],
  [0.027, 0.062, 0.104, -0.059, 2.275],
  [0.04, 0.066, 0.105, -0.071, 2.302],
  [0.055, 0.069, 0.106, -0.081, 2.33],
  [0.07, 0.072, 0.107, -0.089, 2.33],
  [0.085, 0.074, 0.107, -0.094, 2.302],
  [0.1, 0.075, 0.106, -0.097, 2.248],
  [0.115, 0.076, 0.104, -0.098, 2.192],
  [0.13, 0.076, 0.099, -0.097, 2.138],
  [0.145, 0.075, 0.093, -0.094, 2.11],
  [0.158, 0.072, 0.085, -0.088, 2.055],
  [0.17, 0.066, 0.072, -0.079, 2.027],
  [0.183, 0.056, 0.054, -0.065, 2],
  [0.193, 0.042, 0.034, -0.047, 2],
  [0.2, 0.025, 0.016, -0.028, 2],
  [0.205, 0, -0.006, -0.006, 2],
];
const HEAD_Y0 = HEAD_ROWS[0][0];
const HEAD_Y1 = HEAD_ROWS[HEAD_ROWS.length - 1][0];
// grid rows (y): dense through the features
const GRID_Y = [
  -0.028, -0.025, -0.02, -0.013, -0.005, 0.003, 0.01, 0.016, 0.021, 0.0255, 0.0285, 0.031, 0.0335, 0.0365, 0.04, 0.044, 0.0485, 0.0525, 0.0565, 0.061, 0.066, 0.072, 0.079, 0.085, 0.091, 0.096,
  0.1, 0.104, 0.108, 0.112, 0.116, 0.1205, 0.126, 0.133, 0.142, 0.151, 0.161, 0.171, 0.181, 0.19, 0.198, 0.205,
];
export const HEAD_COLS = 40;
const WARP = 0.55; // column crowding toward the face (a = s - WARP sin s)

// What makes one face differ from the next (sixth audit: the cast was one mannequin in different kits). A
// head type gives the bones, a mood the brows, lids and mouth, the years the lines; on top of them a few per
// cent from the player's own colours, so a name always has the same face.
//   w      the head's width at the crown, the temples, the cheekbones, the jaw's corner and the chin (x)
//   len    the face below the nose, up the skull above the brow (x)
//   box    how square the jaw is (added to the cross-section's front exponent), chinZ the chin forward (m)
//   brows  thickness (x), height and tilt (m, + the outer end up: a frown), arch (x)
//   eyes   size and opening (x), cant and spacing (m)
//   nose   length, width (x), hump on the bridge and the tip's height (m)
//   cheek  the bones (x), full the flesh (x, below 0 hollow)
//   mouth  width, lips (x), corner (m, + up), gape (m, how far open), teeth
const SAME = Object.freeze({
  w: Object.freeze([1, 1, 1, 1, 1]), len: 0.94, up: 1, box: 0, chinZ: 0, ridge: 1,
  brow: 1, browY: 0, browTilt: 0, arch: 1, eye: 1.05, open: 1, cant: 0, eyeX: 0,
  nose: 1, noseW: 1, hump: 0, tip: 0, cheek: 1, full: 1,
  mouth: 1, lips: 1, corner: 0, gape: 0, teeth: 0, age: 0, hairUp: 0, recede: 0, ear: 1, rows: HEAD_ROWS,
});
export const FACE_TYPES = Object.freeze({
  oval: {},
  // a long, narrow face with a long nose
  long: { w: [0.94, 0.94, 0.92, 0.92, 0.96], len: 1.13, up: 1.05, nose: 1.22, noseW: 0.88, hump: 0.0016, tip: -0.002, cheek: 0.7, full: 0.2, eyeX: -0.0014, hairUp: 0.006 },
  // a wide jaw with corners, a flat strong chin
  square: { w: [1.0, 1.01, 1.03, 1.08, 1.2], len: 1.0, box: 0.6, chinZ: 0.004, ridge: 1.5, brow: 1.2, nose: 1.02, noseW: 1.12, cheek: 1.2, full: 0.3, mouth: 1.1 },
  // short and full in the cheeks, a small nose
  round: { w: [1.03, 1.04, 1.08, 1.05, 1.04], len: 0.88, up: 0.98, box: 0.15, chinZ: -0.002, ridge: 0.6, nose: 0.76, noseW: 1.14, tip: 0.0025, cheek: 0.6, full: 2.1, mouth: 0.92, eye: 1.1, eyeX: 0.0012 },
  // a broad brow and a small pointed chin
  heart: { w: [1.05, 1.06, 1.04, 0.91, 0.8], len: 0.92, chinZ: 0.0015, ridge: 0.6, nose: 0.84, noseW: 0.86, tip: 0.0018, cheek: 1.5, full: 0.9, mouth: 0.94, lips: 1.15, eye: 1.12, arch: 1.4, cant: 0.0012 },
  // high, wide cheekbones over hollow cheeks
  sharp: { w: [0.95, 0.95, 1.06, 0.95, 0.88], len: 1.04, up: 1.02, box: 0.35, chinZ: 0.003, ridge: 1.3, nose: 1.12, noseW: 0.92, hump: 0.0022, cheek: 1.6, full: -0.3, cant: 0.0018, lips: 0.9 },
  // heavy: a thick jaw and neck, a broad nose
  broad: { w: [1.02, 1.02, 1.06, 1.07, 1.12], len: 1.04, up: 1.0, box: 0.35, chinZ: 0.001, ridge: 1.4, brow: 1.1, nose: 1.05, noseW: 1.42, cheek: 1.5, full: 0.7, mouth: 1.18, lips: 1.2, eye: 0.98, eyeX: 0.001, ear: 1.12 },
});
export const MOODS = Object.freeze({
  calm: {},
  focus: { browY: -0.0004, browTilt: 0.0008, open: 0.88, lips: 0.85, corner: 0.0002 },
  fierce: { browY: -0.001, browTilt: 0.0026, open: 0.84, gape: 0.0062, teeth: 1, mouth: 1.12 },
  puff: { browY: 0.0016, browTilt: -0.0016, open: 0.95, gape: 0.0044, mouth: 0.86 },
  smile: { browY: 0.0012, open: 0.84, corner: 0.0042, mouth: 1.16, gape: 0.003, teeth: 1, full: 0.5 },
  stern: { browY: -0.0002, browTilt: 0.0002, open: 0.9, corner: -0.0012, lips: 0.9 },
  bright: { browY: 0.0034, open: 1.14, arch: 1.25, corner: 0.0014 },
});
// how a type's and a mood's shares join: these add, the rest multiply
const ADDS = new Set(['box', 'chinZ', 'browY', 'browTilt', 'cant', 'eyeX', 'hump', 'tip', 'corner', 'gape', 'teeth', 'hairUp', 'recede', 'full']);
let FACE = SAME; // while head() builds one
export function faceShape(colors) {
  let h = (Math.imul(colors.skin.getHex(), 0x9e3779b1) ^ Math.imul(colors.hair.getHex() + 7, 0x85ebca6b) ^ Math.imul(colors.shirt.getHex() + 3, 0xc2b2ae35)) >>> 0;
  const r = (lo, hi) => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = (h ^ (h >>> 12)) >>> 0;
    return lo + ((h & 0xffff) / 0xffff) * (hi - lo);
  };
  const look = colors.look;
  const w = colors.build.woman;
  const types = Object.keys(FACE_TYPES);
  const moods = Object.keys(MOODS);
  const T = FACE_TYPES[look.face] || FACE_TYPES[types[Math.floor(r(0, types.length - 0.001))]];
  const M = MOODS[look.mood] || MOODS[moods[Math.floor(r(0, moods.length - 0.001))]];
  const F = { ...SAME, age: look.age ?? 0.15 };
  for (const part of [T, M]) for (const key in part) if (key !== 'w') F[key] = ADDS.has(key) ? F[key] + part[key] : F[key] * part[key];
  const tw = T.w || SAME.w;
  // (a woman's jaw is finer and rounder, her brow smoother, her lips fuller)
  const fine = w ? [1, 1, 0.985, 0.95, 0.93] : [1, 1, 1, 1, 1];
  const jaw = r(0.97, 1.03) * colors.build.jaw;
  F.w = tw.map((v, i) => v * fine[i] * (i > 2 ? jaw : 1));
  if (w) {
    F.box *= 0.6;
    F.ridge *= 0.55;
    F.lips *= 1.18;
    F.brow *= 0.72;
    F.arch *= 1.25;
    F.eye *= 1.05;
  }
  F.nose *= r(0.92, 1.08);
  F.noseW *= r(0.95, 1.06);
  F.chin = F.w[4]; // (what the chin comes to, for the tests)
  F.len *= r(0.98, 1.02);
  F.mouth *= r(0.95, 1.06);
  F.brow *= r(0.85, 1.2);
  F.browTilt += r(-0.0008, 0.0008);
  F.recede += 0.012 * smoothstep(0.35, 1, F.age) * (w ? 0.2 : 1);
  // the head's cross-sections, reshaped
  const at = [[-0.014, F.w[4]], [0.03, F.w[3]], [0.08, F.w[2]], [0.13, F.w[1]], [0.18, F.w[0]]];
  F.rows = HEAD_ROWS.map(([y, W, front, back, e]) => [y, W * spline(at, 1, y), front + F.chinZ * bell((y + 0.008) / 0.035), back, e + F.box * bell((y - 0.012) / 0.045)]);
  return F;
}

const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

// The skull and jaw at height y, angle a round the head (0 = the face, +pi/2
// = +x): no features.
function basePoint(y, a, out) {
  const W = Math.max(0, spline(FACE.rows, 1, y));
  const F = spline(FACE.rows, 2, y);
  const Bk = spline(FACE.rows, 3, y);
  const c = Math.cos(a);
  const e = c > 0 ? spline(FACE.rows, 4, y) : 2;
  const zc = (F + Bk) / 2;
  const D = (F - Bk) / 2;
  return out.set(W * spow(Math.sin(a), 2 / e), y, zc + D * spow(c, 2 / e));
}

// Nose profile along y: [y, projection, half-width]
// (polish pass 2 review: a shorter, softer nose - the ridge only from the
// lower half of the bridge, rounder and wider, the wings low and soft; the
// long narrow wedge from the brow read as a mask's)
const NOSE = [
  [0.041, 0, 0.012],
  [0.0455, 0.002, 0.013],
  [0.0495, 0.0075, 0.0145],
  [0.055, 0.0155, 0.015],
  [0.061, 0.0175, 0.0135],
  [0.068, 0.0145, 0.0118],
  [0.077, 0.0095, 0.0112],
  [0.088, 0.0048, 0.0115],
  [0.1, 0.0018, 0.012],
  [0.111, 0.0006, 0.012],
  [0.12, 0, 0.012],
];
// The eye (m): the ball's radius r and how far its front stands out of the
// socket; the opening between the lids (half width w, up / down from the
// centre, the outer corner `cant` higher); iris and pupil radii; the lash
// line's height. Seen from the front: the upper lid covers the iris' top,
// the lower one touches it, the sclera shows either side.
export const EYE = Object.freeze({ x: 0.032, y: 0.1, socket: 0.0085, r: 0.0145, out: 0.0042, w: 0.0142, up: 0.0056, down: 0.0046, cant: 0.0012, iris: 0.0062, pupil: 0.0029, lash: 0.0017 });
// How much of the sculpted relief the skin's shading normals keep: the rest is
// the plain egg of the skull. The sun grazes a face for most of a match, and
// there every few-mm dip of the relief crossed the terminator: hard-edged
// dark patches on the cheeks, the chin and beside the nose (polish pass 2,
// second review). The features that should read keep more.
export const FACE_RELIEF = Object.freeze({ planes: 0.5, skin: 0.16, nose: 0.74, mouth: 0.8, brow: 0.4 });
// the egg's outward normal at p (head frame)
function eggNormal(p, out) {
  return out.set(p.x / (0.078 * 0.078), (p.y - 0.085) / (0.125 * 0.125), (p.z - 0.004) / (0.104 * 0.104)).normalize();
}
function reliefShare(p, a) {
  const ax = Math.abs(p.x);
  const F = FACE_RELIEF;
  const f = smoothstep(0.1, 0.6, Math.cos(a));
  const nose = bell(ax / 0.024) * smoothstep(0.042, 0.052, p.y) * smoothstep(0.112, 0.085, p.y);
  const mouth = bell(ax / 0.034) * bell((p.y - 0.034) / 0.018);
  const brow = bell(ax / 0.06) * bell((p.y - 0.116) / 0.016);
  return F.skin + f * Math.max((F.nose - F.skin) * nose, (F.mouth - F.skin) * mouth, (F.brow - F.skin) * brow);
}

// The face's relief at (x, y) (forward, m); `parts` collects each feature's
// share for the shading.
function relief(x, y, parts = null) {
  const ax = Math.abs(x);
  let dz = 0;
  // nose: bridge to tip, wings each side of the tip
  if (y > 0.039 && y < 0.122) {
    const yn = y - FACE.tip * bell((y - 0.056) / 0.024);
    const P = spline(NOSE, 1, yn) * FACE.nose + FACE.hump * bell((y - 0.082) / 0.018);
    const w = spline(NOSE, 2, yn) * FACE.noseW;
    const n = Math.max(0, P) * bell(ax / w);
    const wing = 0.003 * bell((ax - 0.0135 * FACE.noseW) / 0.009) * bell((y - 0.0525) / 0.0085);
    dz += n + wing;
    if (parts) {
      parts.nose = n;
      parts.nostril = bell((ax - 0.0085 * FACE.noseW) / 0.006) * bell((y - 0.048) / 0.0035) * smoothstep(0.004, 0.012, n + wing);
    }
  }
  // brow ridge (with a slight dip at the nose root)
  const brow = 0.0048 * FACE.ridge * bell((y - 0.1185) / 0.0115) * bell(ax / 0.06) * (1 - 0.35 * bell(ax / 0.012));
  dz += brow;
  // eye sockets (deeper under the brow, shallower toward the cheek)
  const ex = (ax - EYE.x - FACE.eyeX) / 0.0205;
  const ey = (y - EYE.y - 0.0025) / 0.0145;
  const sock = bell(Math.sqrt(ex * ex + ey * ey)) * EYE.socket;
  dz -= sock;
  // either side of the nose the face falls back toward the eyes; the cheeks
  // beside the mouth are full
  dz -= 0.002 * bell((ax - 0.019) / 0.01) * bell((y - 0.078) / 0.014);
  dz += 0.0038 * FACE.full * bell((ax - 0.042) / 0.022) * bell((y - 0.047) / 0.024);
  // the muzzle (teeth and lips stand forward of the cheeks), lips, mouth line
  dz += 0.0075 * bell(ax / 0.034) * bell((y - 0.028) / 0.03);
  const upper = 0.0032 * FACE.lips * bell(ax / (0.0225 * FACE.mouth)) * bell((y - 0.0365) / 0.006);
  const lower = 0.0038 * FACE.lips * bell(ax / (0.0195 * FACE.mouth)) * bell((y - 0.0245) / 0.0063);
  const line = 0.0026 * bell(ax / (0.0235 * FACE.mouth)) * bell((y - 0.0305) / 0.0028);
  dz += upper + lower - line * (1 + 260 * FACE.gape);
  // chin, the groove above it, the philtrum's ridges
  dz += 0.0058 * bell(ax / 0.024) * bell((y + 0.003) / 0.017);
  dz -= 0.0018 * bell(ax / 0.02) * bell((y - 0.0125) / 0.005);
  dz += 0.0008 * bell((ax - 0.004) / 0.003) * bell((y - 0.042) / 0.005);
  if (parts) {
    parts.socket = sock / EYE.socket;
    // (painted to the corners at full strength, then gone: faded out from the middle the mouth was a pout)
    const wide = smoothstep(0.029 * FACE.mouth, 0.0205 * FACE.mouth, ax);
    const lip = Math.max(bell((y - 0.0358) / 0.0052) * (1 - 0.75 * smoothstep(0.004, 0.02, ax)), bell((y - 0.0248) / 0.006) * (1 - 0.85 * smoothstep(0.004, 0.019, ax)));
    parts.lips = Math.min(1, 1.15 * lip) * wide;
    parts.line = bell((y - 0.0305) / 0.003) * wide;
    parts.brow = brow / (0.0048 * FACE.ridge);
  }
  return dz;
}
// sideways relief: cheekbones out, temples in
function reliefSide(x, y) {
  const ax = Math.abs(x);
  return 0.003 * FACE.cheek * bell((ax - 0.05) / 0.024) * bell((y - 0.079) / 0.017) + 0.0026 * (FACE.full - 1) * bell((ax - 0.058) / 0.026) * bell((y - 0.046) / 0.026) - 0.0028 * bell((ax - 0.07) / 0.016) * bell((y - 0.127) / 0.018);
}

const _bp = new THREE.Vector3();
// The head's surface point (features included) at height y, angle a.
export function headPoint(y, a, out, parts = null) {
  basePoint(y, a, out);
  const c = Math.cos(a);
  const front = smoothstep(0.15, 0.55, c);
  if (front > 0) out.z += relief(out.x, y, parts) * front;
  const sd = reliefSide(out.x, y) * smoothstep(0.0, 0.5, c) * smoothstep(-0.2, 0.6, Math.abs(Math.sin(a)));
  out.x += sd * Math.sign(Math.sin(a));
  // the mouth: its corners up or down, the lips apart (the jaw drops more than the lip lifts)
  if (y > 0.002 && y < 0.062 && front > 0) {
    const ax = Math.abs(out.x);
    const m = 0.0235 * FACE.mouth;
    const d = y - 0.031;
    if (FACE.corner) out.y += FACE.corner * smoothstep(0.35 * m, m, ax) * bell((ax - m) / 0.022) * bell(d / 0.02) * front;
    if (FACE.gape) out.y += FACE.gape * (d > 0 ? 0.25 : -0.75) * smoothstep(0, 0.0022, Math.abs(d)) * bell(d / 0.03) * bell(ax / (1.25 * m)) * front;
  }
  // the lower face longer or shorter, the skull higher or lower
  if (y < 0.05) out.y = 0.05 + (out.y - 0.05) * FACE.len;
  else if (y > 0.13) out.y = 0.13 + (y - 0.13) * FACE.up;
  return out;
}
// Outward normal of headPoint (finite differences).
const _hp0 = new THREE.Vector3();
const _hp1 = new THREE.Vector3();
const _hp2 = new THREE.Vector3();
const _hp3 = new THREE.Vector3();
function headNormal(y0, a, out) {
  // (near the crown the angle's derivative vanishes: up there, straight up)
  const top = smoothstep(HEAD_Y1 - 0.012, HEAD_Y1, y0);
  if (top >= 1) return out.set(0, 1, 0);
  const y = Math.min(y0, HEAD_Y1 - 0.004);
  const e = 0.002;
  headPoint(y + e, a, _hp0);
  headPoint(y - e, a, _hp1);
  headPoint(y, a + e * 8, _hp2);
  headPoint(y, a - e * 8, _hp3);
  _hp0.sub(_hp1);
  _hp2.sub(_hp3);
  out.crossVectors(_hp0, _hp2).normalize();
  // (y up x a toward +x at the face: (0,1,0) x (1,0,0) = (0,0,-1): flip)
  out.negate();
  if (top > 0) out.lerp(_hp0.set(0, 1, 0), top).normalize();
  return out;
}
// ... and of the head's large planes alone: brow, cheekbones, jaw, chin, taken over a finger's width, so that
// they turn the light and no dip of a few mm does.
const _hp4 = new THREE.Vector3();
function planeAt(y, a, out) {
  basePoint(y, a, out);
  const c = Math.cos(a);
  const ax = Math.abs(out.x);
  out.x += 1.6 * reliefSide(out.x, y) * smoothstep(0, 0.5, c) * smoothstep(-0.2, 0.6, Math.abs(Math.sin(a))) * Math.sign(Math.sin(a));
  out.z += smoothstep(0.15, 0.55, c) * (0.006 * bell((y + 0.001) / 0.026) * bell(ax / 0.034) + 0.0065 * bell((y - 0.03) / 0.036) * bell(ax / 0.042) + 0.005 * FACE.ridge * bell((y - 0.122) / 0.022) * bell(ax / 0.07) - 0.0055 * bell((y - 0.1) / 0.022) * bell((ax - 0.034) / 0.03) + 0.0025 * FACE.cheek * bell((y - 0.077) / 0.022) * bell((ax - 0.046) / 0.026));
  return out;
}
function planeNormal(y0, a, out) {
  const y = Math.max(HEAD_Y0 + 0.008, Math.min(HEAD_Y1 - 0.012, y0));
  planeAt(y + 0.007, a, _hp0);
  planeAt(y - 0.007, a, _hp1);
  planeAt(y, a + 0.11, _hp2);
  planeAt(y, a - 0.11, _hp3);
  return out.crossVectors(_hp2.sub(_hp3), _hp0.sub(_hp1)).normalize();
}
const colAngle = (i) => {
  const s = -Math.PI + (i / HEAD_COLS) * Math.PI * 2;
  return s - WARP * Math.sin(s);
};

// The hairline (y) at angle a, per cut: [|a| deg, y]
const HAIRLINE = [
  [0, 0.163],
  [22, 0.16],
  [42, 0.15],
  [58, 0.147],
  [68, 0.136],
  [74, 0.112],
  [79, 0.088],
  [84, 0.098],
  [90, 0.12],
  [104, 0.125],
  [118, 0.104],
  [138, 0.07],
  [160, 0.047],
  [180, 0.042],
];
function hairline(a) {
  const d = (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) * 180) / Math.PI;
  // (a broken edge: a few mm up and down from one lock to the next)
  return spline(HAIRLINE, 1, d) + FACE.hairUp * smoothstep(70, 45, d) + FACE.recede * bell((d - 34) / 30) - (FACE.band ? 0.01 * smoothstep(64, 44, d) : 0) + 0.0019 * Math.sin(a * 31) + 0.0015 * Math.sin(a * 53 + 1.3);
}
// How far (cm) a point of the head is inside the hair: over the hairline, measured across it (it is steep at the temples)
const HEAD_R = 0.085;
function scalpIn(y, a) {
  const e = 0.03;
  const slope = (hairline(a + e) - hairline(a - e)) / (2 * e * HEAD_R);
  return (100 * (y - hairline(a))) / Math.sqrt(1 + slope * slope);
}
// the coordinate across the strands (cm), round the head and one with itself at the nape
const across = (a) => 100 * HEAD_R * Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) + 1.8 * Math.sin(a);
// one lock (column of the hair) lighter or darker than the next, 0..1
const lock = (i) => {
  const s = Math.sin((i % HEAD_COLS) * 78.233 + 4.1) * 43758.5453;
  return s - Math.floor(s);
};

// Hair cuts and headwear. A body's look: colors.look, else one picked from
// the kit (LOOKS, by the shirt colour), so each tournament entrant differs.
// The ponytail's bone (one past the solver's): its rest is the tail's pivot
// in the head's frame (bodyMesh restMatrix), PlayerBody writes it each frame.
export const TAIL_BONE = BONE_COUNT;
export const HAIR_STYLES = Object.freeze(['crop', 'quiff', 'curly', 'ponytail', 'buzz', 'bun', 'bob', 'shag', 'afro']);
export const HEADWEAR = Object.freeze(['cap', 'visor', 'headband', 'none']);
export const LOOKS = Object.freeze([
  Object.freeze({ hair: 'crop', headwear: 'cap', beard: 0.25 }),
  Object.freeze({ hair: 'curly', headwear: 'headband', beard: 0 }),
  Object.freeze({ hair: 'ponytail', headwear: 'visor', beard: 0 }),
  Object.freeze({ hair: 'quiff', headwear: 'none', beard: 0.45 }),
  Object.freeze({ hair: 'buzz', headwear: 'none', beard: 0.6 }),
  Object.freeze({ hair: 'crop', headwear: 'visor', beard: 0.1 }),
  Object.freeze({ hair: 'curly', headwear: 'none', beard: 0.2 }),
  Object.freeze({ hair: 'quiff', headwear: 'cap', beard: 0 }),
  Object.freeze({ hair: 'buzz', headwear: 'headband', beard: 0.35 }),
  Object.freeze({ hair: 'ponytail', headwear: 'cap', beard: 0 }),
]);
// the house kits (src/game/presenter.js FAR_KIT / NEAR_KIT) and the
// tournament's entrants (src/game/tournament.js KITS, by shirt) each keep a
// look of their own; any other kit gets one by a hash of its shirt colour
const HOUSE_LOOK = { 0xe4553f: 0, 0x1f4fa8: 1, 0x2f9e6e: 2, 0x7a4fd0: 3, 0xf0b429: 5, 0x1f8fd6: 7, 0xd23f7a: 6, 0x3c4655: 4, 0x15a3a3: 8, 0xb5512b: 9 };
export function lookFor(colorsIn = {}) {
  if (colorsIn.look) return { ...LOOKS[0], ...colorsIn.look };
  const shirt = typeof colorsIn.shirt === 'number' ? colorsIn.shirt : 0x2e6fd8;
  if (HOUSE_LOOK[shirt] !== undefined) return { ...LOOKS[HOUSE_LOOK[shirt]] };
  // (a hash of the colour: deterministic, spread over the table)
  let h = Math.imul(shirt | 0, 0x9e3779b1) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return { ...LOOKS[h % LOOKS.length] };
}

// The cuts that hang (a bob to the jaw, a player's long hair to the collar): how far down (y), from the
// temples back; the front's hairline is everybody's.
const HANGS = Object.freeze({ bob: 0.006, shag: 0.022 });
// (blind audit 11: long hair hung as two slabs) one lock ends higher than the next
const tuft = (a) => {
  const s = Math.sin(Math.round(a * 12.7) * 41.7 + 2.3) * 9631.7;
  return s - Math.floor(s);
};
function hairEnd(style, a) {
  const y = hairline(a);
  const L = HANGS[style];
  if (L === undefined) return y;
  const d = (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) * 180) / Math.PI;
  const low = L + (style === 'shag' ? 0.004 * Math.sin(a * 13) + 0.012 * smoothstep(150, 95, d) + 0.007 * tuft(a) : 0.002 * Math.sin(a * 17) + 0.005 * tuft(a));
  return y + (Math.min(y, low) - y) * smoothstep(64, 73, d);
}

// Hair thickness (m) over the scalp at (y, a) for a cut, before the edge taper.
// calm: 1, or 0 without its waves (what a band lies on: its edges followed them)
function hairDepth(style, y, a, calm = 1) {
  const c = Math.cos(a);
  const top = smoothstep(0.1, 0.2, y);
  switch (style) {
    case 'quiff':
      return 0.005 + 0.005 * top + 0.016 * smoothstep(0.3, 0.95, c) * smoothstep(0.125, 0.18, y) * (1 - 0.4 * smoothstep(0.19, 0.205, y));
    case 'curly':
      // (review: closer to the head: a headband sits on it, not on a cushion)
      return 0.0075 + 0.0035 * top + calm * 0.0022 * Math.sin(a * 9 + y * 70) * Math.sin(y * 110 - a * 4);
    case 'ponytail':
    case 'bun':
      return 0.0045 + 0.0025 * top;
    case 'buzz':
      return 0;
    case 'afro': {
      // (a band or a visor presses its own way round)
      const d = 0.024 + 0.02 * top + calm * 0.002 * Math.sin(a * 11 + y * 90) * Math.sin(y * 130 - a * 5);
      return d * (FACE.band ? 1 - 0.91 * bell((y - bandY('headband', a) - 0.013) / 0.045) : 1);
    }
    case 'bob':
      return 0.009 + 0.003 * top + 0.007 * smoothstep(0.1, 0.04, y) * smoothstep(-0.012, 0.03, y);
    case 'shag':
      return 0.0085 + 0.003 * top + 0.004 * smoothstep(0.1, 0.05, y) + calm * 0.002 * Math.sin(a * 7 + y * 60);
    default:
      return 0.0055 + 0.0045 * top;
  }
}

// How much beard at a point of the face, per cut (0..1): 'full' (to the sideburns), 'goatee', 'moustache'.
export const BEARDS = Object.freeze(['full', 'goatee', 'moustache']);
// How far inside its edge (cm, below 0 outside): the edge itself is cut per pixel (charShade.js HAIR_GLSL).
function beardIn(cut, ax, y, a) {
  const u = Math.min(1.2, ax / 0.031);
  // the moustache, down round the mouth's corners; clear of the lips
  const tash = Math.min(0.56 - 0.2 * u * u - 100 * Math.abs(y - 0.0432 + 0.0068 * u * u), 100 * (0.031 - ax));
  if (cut === 'moustache') return tash;
  const w = 0.025 * FACE.mouth;
  const lips = 100 * 0.0098 * (Math.hypot(ax / w, (y - 0.0302) / 0.0098) - 1);
  const ring = y < 0.045 ? 0.46 - Math.abs(lips - 0.5) : -2;
  if (cut === 'goatee') return Math.max(tash, Math.min(100 * HEAD_R * (0.95 - Math.abs(a)), Math.max(ring, Math.min(lips, 100 * (0.0245 - Math.hypot(ax, 0.9 * (y + 0.004)))))));
  // the cheek's line, from the moustache up to the sideburn; behind, short of the ear
  const edge = 0.03 + 0.055 * smoothstep(0.026, 0.07, ax) + 0.022 * bell((Math.abs(a) - 1.36) / 0.2);
  const back = 100 * HEAD_R * (1.62 - Math.abs(a) - 0.25 * smoothstep(0.03, 0.0, y));
  return Math.max(tash, Math.min(lips, 78 * (edge - y), back));
}

// The band a cap / visor / headband sits on: its lower edge (y) at angle a.
function bandY(kind, a) {
  const c = Math.cos(a);
  if (kind === 'headband') return 0.138 - 0.014 * (1 - c) * 0.5;
  return 0.137 - 0.036 * (1 - c) * 0.5;
}

// Builds the head, face, ears, eyes, brows, hair and headwear into B, and
// the neck. colors: resolved body colours (bodyMesh resolveColors).
export function head(B, colors) {
  const k = DIM.pelvisHeight / 0.995;
  const H = BONE.head;
  const look = colors.look;
  const skin = colors.skin;
  const hair = colors.hair;
  const tmp = new THREE.Color();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  FACE = faceShape(colors);
  FACE.band = look.headwear === 'headband' || look.headwear === 'visor';

  // --- neck: thick, flattened a little front to back, flaring into the
  // trapezius at the base, darker under the jaw
  B.m = MAT.skin;
  const nk = 0.92 * colors.build.neck * k;
  capsule(B, BONE.neck, 0.1 * k, 0.068 * nk, 0.054 * nk, [[0.022 * k, 0.0615 * nk, skin], [0.045 * k, 0.0578 * nk, skin], [0.07 * k, 0.0565 * nk, skin]], skin, 16, 2, {
    sz: 0.9,
    tone: 0.1,
    cap0: 1,
    // the muscles from behind the ears to the collarbones' heads, the hollow between them at the throat
    warp: (p, R) => {
      const th = Math.atan2(p.z, Math.abs(p.x));
      const m = 1.35 - 1.05 * smoothstep(0.0, 0.085 * k, R.y); // (its angle: nearly in front below, at the side above)
      const f = 1 + 0.045 * bell((th - m) / 0.42) - 0.05 * bell((th - 1.57) / 0.5) * smoothstep(0.06 * k, 0.02 * k, R.y);
      p.x *= f;
      p.z *= f;
      return p;
    },
    // (venue pass 5: the head's own shade on the throat, deepest under the jaw and all round it)
    colorFn: (R, th) => tmp.copy(R.color).multiplyScalar(1 - (0.2 + 0.16 * smoothstep(-0.4, 0.5, Math.sin(th))) * smoothstep(0.02 * k, 0.07 * k, R.y)).clone(),
  });

  // --- the head surface
  const lips = skin.clone().lerp(new THREE.Color(colors.build.woman ? 0xa83038 : 0x923431), colors.build.woman ? 0.6 : 0.42).multiplyScalar(colors.build.woman ? 0.88 : 0.82);
  const socketCol = skin.clone().lerp(new THREE.Color(0x3a221c), 0.55).multiplyScalar(0.6);
  // (a dark skin's eyes stay readable under a peak; blind audit 11: there it is no darker than the cheeks at all)
  const fair = Math.min(1, (skin.r + skin.g + skin.b) / 1.1);
  const peakShade = 0.02 + 0.26 * fair;
  // (of the skin's own colour, redder: mixed toward one fixed red it was a blotch on dark skins)
  const flush = (k1) => new THREE.Color(skin.r * (1 + 0.1 * k1), skin.g * (1 - 0.2 * k1), skin.b * (1 - 0.18 * k1));
  const blush = flush(0.5);
  const stubble = skin.clone().lerp(hair, 0.2).multiplyScalar(0.94);
  // (a beard without a cut of its own: a short one with an edge, as dense as it is long; the least only a shadow)
  const cut = look.beardCut || (look.beard >= 0.3 && !colors.build.woman ? 'full' : null);
  const dense = look.beardCut ? 1 : 0.3 + 0.55 * look.beard;
  const mouthCol = new THREE.Color(0x1c0807);
  const teeth = new THREE.Color(0xcfc6b8);
  const parts = {};
  const nv = GRID_Y.length;
  const headFrom = B.count;
  const headTris = B.idx.length;
  // a point of the head: where it is (in p), its colour, its shading class, its hair
  const skinAt = (y, a) => {
      for (const key in parts) parts[key] = 0;
      let jaw = 1;
      headPoint(y, a, p, parts);
      const c = tmp.copy(skin);
      const ax = Math.abs(p.x);
      const front = smoothstep(0.2, 0.6, Math.cos(a));
      // warmth over the cheeks and nose, beard shadow on the jaw
      c.lerp(blush, front * (bell((ax - 0.045) / 0.03) * bell((y - 0.068) / 0.025) + 0.75 * smoothstep(0.006, 0.018, parts.nose || 0)));
      const beard = Math.min(1, look.beard) * (cut ? 0.35 : 1) * smoothstep(0.07, 0.04, y) * (1 - 0.75 * bell((y - 0.03) / 0.011) * bell(ax / 0.025)) * smoothstep(-0.6, 0.3, Math.cos(a));
      c.lerp(stubble, beard);
      // the planes of the face, painted (its normals are mostly the skull's, FACE_RELIEF): beside the nose, under
      // the cheekbones, under the lip and the sides in shade; the brow, the bones and the nose's ridge lighter
      {
        const hollow = 0.55 + 0.45 * Math.max(-1, 1 - FACE.full);
        let f = 1 - 0.2 * bell((ax - (0.0165 - 0.09 * (y - 0.052)) * FACE.noseW) / 0.0085) * smoothstep(0.048, 0.056, y) * smoothstep(0.108, 0.07, y);
        f -= 0.24 * hollow * bell((ax - 0.05) / 0.021) * bell((y - 0.049) / 0.021);
        f -= 0.22 * bell((y - 0.0135) / 0.006) * bell(ax / 0.02);
        f -= 0.16 * smoothstep(0.55, 0.05, Math.cos(a)) * smoothstep(-0.35, 0, Math.cos(a));
        f += 0.09 * FACE.cheek * bell((ax - 0.046) / 0.02) * bell((y - 0.079) / 0.013) + 0.07 * bell(ax / 0.03) * bell((y - 0.142) / 0.03) + 0.1 * smoothstep(0.004, 0.012, parts.nose || 0) * bell(ax / 0.009) * bell((y - 0.061) / 0.03) + 0.12 * bell((y - 0.0245) / 0.004) * bell(ax / 0.014) + 0.06 * bell(ax / 0.016) * bell((y + 0.004) / 0.012);
        // the jaw: its edge from the chin up to the ear's lobe, a plane in shade under it
        {
          const line = -0.013 + 0.052 * smoothstep(0.1, -0.012, p.z);
          jaw = 1 - 0.42 * smoothstep(line + 0.005, line - 0.01, y);
          f += 0.07 * bell((y - line - 0.011) / 0.011) * smoothstep(0.02, 0.045, ax);
        }
        if (f > 1) f = 1 + (f - 1) * (2.4 - 1.4 * fair); // (a dark skin shows its bones by the light on them, not by the shade between)
        // the years: from the nose to the mouth's corners, under the eyes, across the brow
        const g = FACE.age;
        f -= (0.08 + 0.26 * g) * (colors.build.woman ? 0.55 : 1) * bell((ax - 0.0165 - (0.052 - y) * 0.52) / 0.0065) * smoothstep(0.018, 0.03, y) * smoothstep(0.06, 0.05, y);
        f -= 0.3 * g * bell((y - 0.0855) / 0.0055) * bell((ax - EYE.x) / 0.017);
        f -= 0.22 * smoothstep(0.35, 1, g) * bell(ax / 0.045) * (bell((y - 0.133) / 0.005) + bell((y - 0.151) / 0.006));
        c.multiplyScalar(1 + (f - 1) * front + (front < 1 ? (f - 1) * (1 - front) * 0.6 : 0)).multiplyScalar(jaw);
      }
      if (parts.lips) c.lerp(lips, smoothstep(0.12, 0.62, parts.lips) * 0.92 * front);
      // a beard with a shape: out from the skin, in the hair's colour
      const inBeard = cut ? beardIn(cut, ax, y, a) : -2;
      const bd = smoothstep(-0.1, 0.5, inBeard) * dense;
      if (bd > 0) {
        const o = (0.0042 * bd * (1 - (parts.lips || 0))) / Math.max(0.02, Math.hypot(p.x, p.z));
        p.x += p.x * o;
        p.z += p.z * o;
        p.y -= 0.004 * bd * smoothstep(0.012, -0.012, y);
      }
      // sockets, nostrils, the mouth line: darker (occlusion in the colour)
      if (parts.socket) c.lerp(socketCol, Math.pow(parts.socket, 1.3) * 0.5 * front);
      if (parts.nostril) c.multiplyScalar(1 - 0.72 * parts.nostril * front);
      if (parts.line) c.multiplyScalar(1 - 0.92 * parts.line * front);
      if (FACE.gape && Math.abs(y - 0.031) < 0.003) {
        const u = front * bell(ax / (0.027 * FACE.mouth));
        c.lerp(y > 0.032 && FACE.teeth ? teeth : mouthCol, Math.min(1, 1.7 * u) * (y < 0.03 ? 0 : 1));
      }
      // under the nose, the jaw's underside, the back of the jaw
      c.multiplyScalar(1 - 0.32 * bell(ax / 0.015) * bell((y - 0.0455) / 0.0042) * front);
      // the headwear's shade on the brow and the eyes (a peak's reaches the cheekbones)
      if (look.headwear === 'cap' || look.headwear === 'visor') c.multiplyScalar(1 - peakShade * smoothstep(0.078, 0.122, y) * smoothstep(-0.1, 0.45, Math.cos(a)));
      // the hair's roots and the beard: layers, cut per pixel
      const inHair = scalpIn(y, a);
      const isHair = inHair > inBeard;
      const far = Math.max(-1.9, Math.min(1.5, isHair ? inHair : inBeard));
      const h = [far, isHair ? 0.85 : 0.9 - 0.25 * smoothstep(0.0, -0.02, y), across(a), isHair ? (look.hair === 'buzz' ? 1.3 : 0.9) : look.beardCut ? 0.55 : 2 - dense];
      const m = far > 0 ? MAT.hair : parts.lips > 0.4 ? MAT.lips : MAT.skin;
      return { p: p.clone(), c: c.clone(), m, h };
  };
  surface(B, H, HEAD_COLS, nv, (i, j) => skinAt(GRID_Y[j] * k, colAngle(i)), { poles: [true, true] });
  orientOutward(B, headFrom, new THREE.Vector3(0, 0.09, 0));
  // the scalp under the hair (or the cap) is never seen: its triangles go
  if (look.hair !== 'buzz') {
    const seen = (v) => {
      const y1 = B.pos[v * 3 + 1];
      const y = y1 > 0.13 ? 0.13 + (y1 - 0.13) / FACE.up : y1;
      return y < hairline(Math.atan2(B.pos[v * 3] / 0.074, (B.pos[v * 3 + 2] - 0.004) / 0.1)) + 0.014;
    };
    let w = headTris;
    for (let t = headTris; t < B.idx.length; t += 3) {
      if (!seen(B.idx[t]) && !seen(B.idx[t + 1]) && !seen(B.idx[t + 2])) continue;
      B.idx[w++] = B.idx[t];
      B.idx[w++] = B.idx[t + 1];
      B.idx[w++] = B.idx[t + 2];
    }
    B.idx.length = w;
  }
  // the shading normals: mostly the smooth egg's (FACE_RELIEF)
  const lit = (v, own) => {
    const o = v * 3;
    p.set(B.pos[o], B.pos[o + 1], B.pos[o + 2]);
    const a = Math.atan2(p.x / 0.074, (p.z - 0.004) / 0.1);
    const w = own ? reliefShare(p, Math.atan2(p.x, p.z)) : 0;
    planeNormal(p.y, a, _hp4);
    eggNormal(p, n);
    const planes = FACE_RELIEF.planes * (1 - w) * smoothstep(0.19, 0.16, p.y);
    n.multiplyScalar(1 - w - planes).addScaledVector(_hp4, planes);
    n.x += B.nrm[o] * w;
    n.y += B.nrm[o + 1] * w;
    n.z += B.nrm[o + 2] * w;
    n.normalize();
    B.nrm[o] = n.x;
    B.nrm[o + 1] = n.y;
    B.nrm[o + 2] = n.z;
  };
  for (let v = headFrom; v < B.count; v++) lit(v, true);
  // under the chin and jaw: darker where the surface faces down
  B.shade(headFrom, B.count, (v) => {
    const ny = B.nrm[v * 3 + 1];
    const y = B.pos[v * 3 + 1];
    return y < 0.06 ? 1 - 0.36 * smoothstep(0.1, 0.85, -ny) : 1;
  });

  // --- eyes and brows
  for (const sx of [-1, 1]) {
    eye(B, sx, colors, k);
    // eyebrow: a strip on the brow in the skin's own colour, wider than the brow, which is cut out of it per pixel
    // like the rest of the hair: tapered, its outer end lower, thin at both ends
    const b0 = B.count;
    surface(
      B,
      H,
      9,
      3,
      (i, j) => {
        const u = i / 8; // 0 by the nose .. 1 at the temple
        const x = sx * (0.0125 + 0.037 * u + FACE.eyeX) * k;
        const half = 0.0036 * FACE.brow * (0.8 + 0.35 * bell((u - 0.32) / 0.6)) * (1 - 0.62 * smoothstep(0.5, 1, u));
        const y = (0.1158 + FACE.browY + FACE.browTilt * (u - 0.4) + 0.0046 * FACE.arch * bell((u - 0.62) / 0.75) - 0.0045 * smoothstep(0.7, 1, u) + (j - 1) * (half + 0.0025)) * k;
        const a = surfaceA(x, y);
        const s = skinAt(y, a);
        s.p.z += 0.0009;
        const end = Math.min(u, 1 - u) * 3.7 - 0.25;
        s.h = [Math.min(j === 1 ? 100 * half : -0.25, end), 0.72, across(a) + 60 * y * sx, 0.3];
        return s;
      },
      { wrap: false },
    );
    orientOutward(B, b0, new THREE.Vector3(0, 0.09, -0.05));
    for (let v = b0; v < B.count; v++) lit(v, false);
  }
  const q = new THREE.Quaternion();

  // --- ears: a shell turned out from the head, a darker bowl
  // (graphics audit: "ears are flat ovals") its rim, the groove inside it, the fold, the bowl, and the lobe
  B.m = MAT.skin;
  const earCol = flush(0.6);
  // [share of the outline, how far it stands out (m), shade]
  const EAR = [[0.9, -0.005, 0.8], [1, 0.0045, 0.66], [0.92, 0.0078, 1.04], [0.74, 0.0042, 0.72], [0.56, 0.0062, 0.92], [0.34, 0.0, 0.5], [0, -0.001, 0.42]];
  if (HANGS[look.hair] === undefined)
    for (const sx of [-1, 1]) {
      q.setFromEuler(new THREE.Euler(-0.16, -sx * 0.36, 0, 'YXZ'));
      const ear = new THREE.Vector3(sx * (0.0745 * spline(FACE.rows, 1, 0.086)) / 0.0741 * k, 0.084 * k, -0.013 * k);
      const e0 = B.count;
      surface(
        B,
        H,
        12,
        EAR.length,
        (i, j) => {
          const t = (i / 12) * Math.PI * 2;
          const [up, fwd] = [Math.sin(t), Math.cos(t)];
          const [r, out, f] = EAR[j];
          const lobe = smoothstep(0.5, 0.95, -up);
          const near = smoothstep(0.1, 0.9, fwd) * (1 - 0.5 * lobe); // (in front it lies on the head)
          const w = 0.0165 * (1 + 0.16 * up) * (1 - 0.24 * lobe);
          const high = out > 0 ? (out * (1 - lobe) + 0.0048 * lobe) * (1 - 0.8 * near) : out;
          p.set(sx * high, (0.0305 * up + 0.002) * r - 0.004 * (1 - r), w * fwd * r + 0.004 * (1 - r)).multiplyScalar(FACE.ear * k).applyQuaternion(q).add(ear);
          const shade = r > 0.4 ? f + (0.97 - f) * lobe : f;
          return { p: p.clone(), c: tmp.copy(earCol).multiplyScalar(shade).clone() };
        },
        { poles: [false, true] },
      );
      orientOutward(B, e0, ear.clone().addScaledVector(new THREE.Vector3(sx, 0, 0), -0.02));
    }

  // --- hair: a shell over the scalp, thinning to nothing at the hairline
  const style = look.hair;
  const wear = look.headwear;
  let tailPivot = null;
  const hairCol = new THREE.Color();
  if (style !== 'buzz') {
    // under a cap only the hair below the band shows
    const yCut = wear === 'cap' ? (a) => bandY('cap', a) + 0.012 : null;
    const rows = yCut ? 7 : 11; // (under a cap: a short strip, the rest is the crown's triangles)
    const hFrom = B.count;
    const hairTris = B.idx.length;
    const hangs = HANGS[style] !== undefined;
    B.m = MAT.hair;
    surface(
      B,
      H,
      HEAD_COLS,
      rows,
      (i, j) => {
        const a = colAngle(i);
        const y0 = hairEnd(style, a) + 0.003; // (its roots are on the skin: scalpIn)
        const y1 = yCut ? Math.max(y0 + 0.0005, Math.min(HEAD_Y1 - 0.001, yCut(a))) : HEAD_Y1 - 0.0005;
        const s = j / (rows - 1);
        const y = j === rows - 1 && !yCut ? HEAD_Y1 : y0 + (y1 - y0) * (1 - (1 - s) * (1 - s) * 0.35 - 0.65 * (1 - s));
        // (hair that hangs falls from the temples, it does not follow the jaw in)
        const yh = hangs ? Math.max(y, 0.1) : y;
        headPoint(yh, a, p);
        headNormal(yh, a, n);
        if (yh > y) {
          p.y = y;
          n.y = 0;
          n.normalize();
        }
        // thickness: 0.6 mm at the edge (no gap, no fight with the scalp),
        // the cut's depth a little above it
        // (under a cap the hair is pressed flat toward its edge, tucked under it)
        const under = yCut ? smoothstep(yCut(a), bandY('cap', a) - 0.008, y) : 1;
        let d = 0.0006 + hairDepth(style, y, a) * (0.9 + 0.2 * lock(i)) * (hangs && yh > y ? Math.min(1, j) : smoothstep(-0.002, style === 'afro' ? 0.03 : 0.008 + 0.012 * smoothstep(0.5, 0.1, Math.cos(a)), y - y0)) * under;
        // (under a band no lock stands higher than the band does: points of hair came through its edge)
        if (FACE.band) d = Math.min(d, bandLift(style, wear, a) - 0.0005 + (style === 'afro' && y > bandY(wear, a) ? 2.4 : 0.9) * Math.max(0, Math.abs(y - bandY(wear, a) - BAND_H / 2) - BAND_H / 2 - 0.008));
        p.addScaledVector(n, d);
        // strands: a little variation, darker at the roots of the edge
        let light = 1 + (hangs ? 0.3 : 0.16) * (lock(i) - 0.5);
        light *= hangs && yh > y ? 0.6 + 0.4 * smoothstep(0, 0.09, y) : 0.85 + 0.15 * smoothstep(0, 0.02, y - y0); // (the ends in the head's shade)
        return { p: p.clone(), c: hairCol.copy(hair).multiplyScalar(light).clone(), h: [1.5, light, across(a), 1] };
      },
      { poles: [false, !yCut] },
    );
    orientOutward(B, hFrom, new THREE.Vector3(0, 0.09, 0));
    if (hangs) {
      // (its inside, seen past the cheek: the lower rows again, the other way round, in the shade)
      const inner = [];
      const n0 = B.idx.length;
      const at = (v) => {
        if (inner[v] === undefined) {
          p.set(B.pos[v * 3], B.pos[v * 3 + 1], B.pos[v * 3 + 2]);
          hairCol.copy(hair).multiplyScalar(0.3);
          inner[v] = B.count;
          B.vertex(p, hairCol, [H], [1], [1.5, 0.3, B.hair[v * 4 + 2], 1]);
          for (let q = 0; q < 3; q++) B.nrm[inner[v] * 3 + q] = B.nrm[v * 3 + q]; // (lit as the outside is: a dark strand, not a hole)
        }
        return inner[v];
      };
      for (let t = hairTris; t < n0; t += 3) {
        const [i, j, l] = [B.idx[t], B.idx[t + 1], B.idx[t + 2]];
        if (Math.min(B.pos[i * 3 + 1], B.pos[j * 3 + 1], B.pos[l * 3 + 1]) > 0.085) continue;
        B.tri(at(i), at(l), at(j));
      }
    }
    if (style === 'ponytail') {
      // a tail from the back of the crown, down the nape
      const tail = [];
      const P0 = headPoint(0.125, Math.PI, new THREE.Vector3());
      tail.push(P0.clone().add(new THREE.Vector3(0, 0.004, 0.012)));
      tail.push(P0.clone().add(new THREE.Vector3(0, -0.014, -0.016)));
      tail.push(P0.clone().add(new THREE.Vector3(0, -0.06, -0.026)));
      tail.push(P0.clone().add(new THREE.Vector3(0, -0.11, -0.022)));
      tail.push(P0.clone().add(new THREE.Vector3(0, -0.15, -0.012)));
      if (colors.build.woman) for (let i = 1; i < tail.length; i++) tail[i].y -= 0.016 * i; // (longer)
      // (on its own bone, TAIL_BONE, pivoting at the band: PlayerBody lets
      // it lag behind the head's turns)
      hairTube(B, TAIL_BONE, tail, colors.build.woman ? [0.0115, 0.0155, 0.0155, 0.012, 0.0045] : [0.011, 0.0135, 0.0125, 0.009, 0.0045], hair, 9);
      tailPivot = P0.clone().add(new THREE.Vector3(0, -0.008, -0.01));
      // the band holding it
      blob(B, H, P0.clone().add(new THREE.Vector3(0, -0.01, -0.01)), [0.0125, 0.0125, 0.007], new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.9), colors.cap, 10, 4);
    } else if (style === 'bun') {
      // tied up at the back of the crown, clear of a cap's strap
      const P0 = headPoint(0.142, Math.PI, new THREE.Vector3());
      const q0 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.5);
      blob(B, H, P0.clone().add(new THREE.Vector3(0, -0.004, -0.021)), [0.0265, 0.0245, 0.022], q0, hair, 9, 6, (d) => hair, (d) => [1.5, 0.94 + 0.12 * Math.sin(7 * Math.atan2(d.y, d.x) + 5 * d.z), 3 * d.x + 2 * d.z, 1]);
      blob(B, H, P0.clone().add(new THREE.Vector3(0, -0.002, -0.004)), [0.016, 0.016, 0.008], q0, colors.cap, 10, 4);
    }
  }

  // --- headwear
  if (wear === 'cap') cap(B, colors, style);
  else if (wear === 'visor') visor(B, colors, style);
  else if (wear === 'headband') headband(B, colors, style);
  B.m = MAT.fabric;
  FACE = SAME;
  return { tailPivot };
}

// One eye (EYE): the front of the ball (sclera), the iris and the pupil as a
// cap just over it, and the two lids, each a small surface from its edge on
// the ball to the skin of the socket's rim.
function eye(B, sx, colors, k) {
  const H = BONE.head;
  const z = FACE.eye;
  const E = { x: EYE.x + FACE.eyeX, y: EYE.y, r: EYE.r * z, out: EYE.out, w: EYE.w * z, up: EYE.up * z * FACE.open, down: EYE.down * z * (0.5 + 0.5 * FACE.open), cant: EYE.cant + FACE.cant, iris: EYE.iris * z, pupil: EYE.pupil * z, lash: EYE.lash * (colors.build.woman ? 1.5 : 1.1) };
  const skin = colors.skin;
  const cx = sx * E.x * k;
  const cy = E.y * k;
  const zc = surfaceZ(cx, cy) + (E.out - E.r) * k;
  const C = new THREE.Vector3(cx, cy, zc);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const col = new THREE.Color();
  // (x toward the temple, y, on a ball of radius r about C)
  const onBall = (u, v, r, out) => out.set(cx + sx * u * k, cy + v * k, zc + Math.sqrt(Math.max(1e-8, r * r - u * u - v * v)) * k);
  // off-white, never pure: a little of the skin's light in it, in the upper
  // lid's shade, pinker and darker into the corners
  const white = new THREE.Color(0xddd5cb).lerp(skin, 0.18);
  const v0 = B.count;
  B.m = MAT.sclera;
  surface(
    B,
    H,
    9,
    6,
    (i, j) => {
      const u = -1 + i / 4;
      const v = j / 5;
      const y = -E.down * 1.25 + (E.up + E.down) * 1.25 * v;
      onBall(u * E.w * 0.95, y, E.r, p);
      col.copy(white).multiplyScalar((0.8 - 0.4 * smoothstep(0.45, 1, v)) * (1 - 0.4 * smoothstep(0.55, 1, Math.abs(u))));
      return { p: p.clone(), c: col.clone() };
    },
    { wrap: false },
  );
  orientOutward(B, v0, C);
  // iris and pupil: crisp edges (ring pairs), a darker rim, lighter below
  const i0 = B.count;
  const iris = new THREE.Color(colors.eyes ?? 0x5a3a22);
  const pupil = new THREE.Color(0x070605);
  const SEG = 14;
  const rings = [
    [0, pupil, 1],
    [E.pupil, pupil, 1],
    [E.pupil, iris, 0.95],
    [E.iris * 0.8, iris, 1.15],
    [E.iris, iris, 0.4],
  ];
  B.m = MAT.eye;
  surface(
    B,
    H,
    SEG,
    rings.length,
    (i, j) => {
      const [r, c, f] = rings[j];
      const th = (i / SEG) * Math.PI * 2;
      // (looking a little inward)
      onBall(r * Math.cos(th) - 0.0004, r * Math.sin(th) + 0.0003, E.r + 0.0005, p);
      col.copy(c).multiplyScalar(j < 2 ? 1 : f * (1 - 0.3 * Math.sin(th)));
      return { p: p.clone(), c: col.clone() };
    },
    { poles: [true, false] },
  );
  orientOutward(B, i0, C);
  // the catchlight (blind audit 11: "an eye glint"): a window of sky on the iris' upper edge, on the side the
  // face is turned from; geometry, so it is there in the shade and at night as well
  {
    const g0 = B.count;
    const lit = new THREE.Color(0xf4f6fa);
    for (const [gx, gy] of [[-0.0013, -0.001], [0.0011, -0.0014], [0.0014, 0.001], [-0.001, 0.0013]]) {
      onBall(-0.0021 + sx * 0.0004 + gx, 0.0022 + gy, E.r + 0.0009, p);
      B.vertex(p, lit, [H], [1]);
      n.copy(p).sub(C).normalize();
      B.nrm[(B.count - 1) * 3] = n.x;
      B.nrm[(B.count - 1) * 3 + 1] = n.y;
      B.nrm[(B.count - 1) * 3 + 2] = n.z;
    }
    if (sx > 0) {
      B.tri(g0, g0 + 1, g0 + 2);
      B.tri(g0, g0 + 2, g0 + 3);
    } else {
      B.tri(g0, g0 + 2, g0 + 1);
      B.tri(g0, g0 + 3, g0 + 2);
    }
  }
  // lids
  const lidCol = skin.clone().lerp(new THREE.Color(0x6a3a2c), 0.14).multiplyScalar(0.92);
  const crease = skin.clone().lerp(new THREE.Color(0x4a2a20), 0.3).multiplyScalar(0.78);
  const lash = new THREE.Color(0x120c0a).lerp(colors.hair, 0.25);
  const edge = (u, up) => {
    const g = Math.pow(Math.max(0, 1 - u * u), up ? 0.62 : 0.8);
    return (up ? E.up : -E.down) * g + E.cant * u;
  };
  for (const up of [true, false]) {
    const l0 = B.count;
    const s = up ? 1 : -1;
    // [height past the edge, how far on to the skin (0 on the ball), colour]
    const rows = up
      ? [
          [-0.0002, 0, lash],
          [E.lash, 0, lash],
          [E.lash, 0, lidCol],
          [0.0036, 0.12, lidCol],
          [0.0052, 0.62, crease],
          [0.0085, 1, skin],
        ]
      : [
          [-0.0002, 0, crease],
          [0.0007, 0, lidCol],
          [0.0026, 0.4, lidCol],
          [0.0062, 1, skin],
        ];
    B.m = MAT.skin;
    surface(
      B,
      H,
      11,
      rows.length,
      (i, j) => {
        const u = -1 + i / 5;
        const [h, on, c] = rows[j];
        // the lash line thins toward the nose; the outer rows reach round the corners
        const hh = up && h === E.lash ? h * (0.45 + 0.55 * smoothstep(-1, 0.4, u)) : h;
        const x = u * (E.w + 0.0035 * on + 0.0008);
        const y = edge(u, up) + s * hh * (on > 0 ? 0.6 + 0.4 * (1 - u * u) : 1);
        onBall(x, y, E.r + 0.0011, p);
        const zs = surfaceZ(p.x, p.y) + 0.0003;
        const z = on >= 1 ? zs : Math.max(zs, p.z + (zs - p.z) * on);
        p.z = Math.abs(u) > 0.99 && on < 1 ? Math.max(zs, zc) : z;
        return { p: p.clone(), c };
      },
      { wrap: false },
    );
    orientOutward(B, l0, new THREE.Vector3(cx, cy, zc - 0.03));
    // shaded like the face round them
    for (let v = l0; v < B.count; v++) {
      const o = v * 3;
      p.set(B.pos[o], B.pos[o + 1], B.pos[o + 2]);
      eggNormal(p, n).multiplyScalar(0.65);
      n.x += B.nrm[o] * 0.35;
      n.y += B.nrm[o + 1] * 0.35;
      n.z += B.nrm[o + 2] * 0.35;
      n.normalize();
      B.nrm[o] = n.x;
      B.nrm[o + 1] = n.y;
      B.nrm[o + 2] = n.z;
    }
  }
}

// z of the head's surface (features included) in front of (x, y), by a
// search over the face's angle.
const surfaceZ = (x, y) => headPoint(y, surfaceA(x, y), _bp).z;
function surfaceA(x, y) {
  let lo = -1.3;
  let hi = 1.3;
  for (let it = 0; it < 40; it++) {
    const mid = (lo + hi) / 2;
    headPoint(y, mid, _bp);
    if (_bp.x < x) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Makes sure the faces built from v0 on face away from `centre`.
function orientOutward(B, v0, centre) {
  let out = 0;
  for (let v = v0; v < B.count; v++) {
    const i = v * 3;
    out += (B.pos[i] - centre.x) * B.nrm[i] + (B.pos[i + 1] - centre.y) * B.nrm[i + 1] + (B.pos[i + 2] - centre.z) * B.nrm[i + 2];
  }
  if (out < 0) {
    const I = B.idx;
    for (let t = 0; t < I.length; t += 3) {
      if (I[t] >= v0) {
        const s = I[t + 1];
        I[t + 1] = I[t + 2];
        I[t + 2] = s;
      }
    }
    for (let v = v0 * 3; v < B.nrm.length; v++) B.nrm[v] = -B.nrm[v];
  }
}

// A tube of hair along points (radii per point, closed ends).
function hairTube(B, bone, pts, radii, color, segs) {
  const v0 = B.count;
  const i0 = B.idx.length;
  const T = new THREE.Vector3();
  const Nn = new THREE.Vector3(1, 0, 0);
  const Bn = new THREE.Vector3();
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const rows = [];
  const tip = (pt, dir) => {
    rows.push(B.count);
    B.vertex(pt, color, [bone], [1], [1.5, 1, 2, 1]);
  };
  tip(pts[0].clone().addScaledVector(T.subVectors(pts[1], pts[0]).normalize(), -radii[0] * 0.5));
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) T.subVectors(pts[1], pts[0]);
    else if (i === pts.length - 1) T.subVectors(pts[i], pts[i - 1]);
    else T.subVectors(pts[i + 1], pts[i - 1]);
    T.normalize();
    Nn.addScaledVector(T, -Nn.dot(T)).normalize();
    Bn.crossVectors(T, Nn);
    rows.push(B.count);
    for (let s = 0; s < segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      v.copy(pts[i]).addScaledVector(Nn, Math.cos(th) * radii[i] * 0.85).addScaledVector(Bn, Math.sin(th) * radii[i]);
      c.copy(color).multiplyScalar(1 + 0.1 * Math.sin(th * 5 + i));
      B.vertex(v, c, [bone], [1], [1.5, 1 + 0.1 * Math.sin(th * 5 + i), 1.6 * Math.abs(th - Math.PI) + 0.8 * Math.sin(th), 1]);
    }
  }
  tip(pts[pts.length - 1].clone().addScaledVector(T, radii[radii.length - 1] * 0.6));
  for (let r = 0; r < rows.length - 1; r++) {
    const a = rows[r];
    const b = rows[r + 1];
    if (r === 0) for (let s = 0; s < segs; s++) B.tri(a, b + ((s + 1) % segs), b + s);
    else if (r === rows.length - 2) for (let s = 0; s < segs; s++) B.tri(a + s, a + ((s + 1) % segs), b);
    else
      for (let s = 0; s < segs; s++) {
        const s1 = (s + 1) % segs;
        B.tri(a + s, a + s1, b + s1);
        B.tri(a + s, b + s1, b + s);
      }
  }
  B.normals(v0, i0);
  // (winding: outward from the tube's axis)
  let out = 0;
  for (let k = v0; k < B.count; k++) out += B.nrm[k * 3] * (B.pos[k * 3] - pts[2].x) + B.nrm[k * 3 + 1] * (B.pos[k * 3 + 1] - pts[2].y) + B.nrm[k * 3 + 2] * (B.pos[k * 3 + 2] - pts[2].z);
  if (out < 0) {
    for (let t = i0; t < B.idx.length; t += 3) {
      const s = B.idx[t + 1];
      B.idx[t + 1] = B.idx[t + 2];
      B.idx[t + 2] = s;
    }
    for (let k = v0 * 3; k < B.nrm.length; k++) B.nrm[k] = -B.nrm[k];
  }
}

// The offset of headwear over the hair at (y, a).
// (a cap presses the hair flat; a band sits on it)
const overHair = (style, y, a, kind = 'cap') => (kind === 'cap' ? 0.35 : style === 'afro' ? 1.1 : 0.85) * hairDepth(style, y, a, 0) + (kind === 'cap' ? 0.0035 : style === 'afro' ? 0.0035 : 0.0025);

// How far off the head a band lies at angle a: one depth and one way out for its whole height. (By the hair at
// each edge it stood off with the hair that rises there: its corners flared like a bell.)
const bandLift = (style, kind, a) => overHair(style, bandY(kind, a) + BAND_H / 2, a, 'band');
const BAND_H = 0.028;

// A brim along the band's front (a in [-span, span]), its outer edge
// `reach` m out, curved down at the sides; top, bottom and the rim.
function brim(B, colors, style, kind, reach, span, col) {
  const H = BONE.head;
  const nu = 17;
  const nr = 4;
  const top = new THREE.Color().copy(col);
  const under = col.clone().multiplyScalar(0.55).lerp(new THREE.Color(0x203020), 0.25);
  const pts = [];
  const p = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  for (let i = 0; i < nu; i++) {
    const u = -1 + (2 * i) / (nu - 1);
    const a = u * span;
    const y = bandY(kind, a) + 0.003;
    headPoint(y, a, p);
    headNormal(y, a, nrm);
    p.addScaledVector(nrm, kind === 'cap' ? overHair(style, y, a, 'cap') : bandLift(style, kind, a) + 0.004);
    const out = new THREE.Vector3(0.4 * Math.sin(a), 0, Math.cos(a)).normalize();
    const L = reach * Math.pow(Math.max(0, 1 - u * u), 0.55);
    const row = [];
    for (let r = 0; r < nr; r++) {
      const t = r / (nr - 1);
      const q = p.clone().addScaledVector(out, L * t);
      // pitched down a little, curved down at the sides
      // (and into the band at its two ends, where it hung down as square tabs)
      q.y -= L * t * 0.28 + 0.03 * u * u * t * (L / reach);
      row.push(q);
    }
    pts.push(row);
  }
  const th = 0.0028;
  B.m = MAT.fabric;
  // top and underside
  for (const side of [1, -1]) {
    const v0 = B.count;
    const i0 = B.idx.length;
    for (let i = 0; i < nu; i++) for (let r = 0; r < nr; r++) B.vertex(pts[i][r].clone().add(new THREE.Vector3(0, side * th, 0)), side > 0 ? top : under, [H], [1]);
    for (let i = 0; i < nu - 1; i++)
      for (let r = 0; r < nr - 1; r++) {
        const a = v0 + i * nr + r;
        const b = a + nr;
        if (side > 0) {
          B.tri(a, a + 1, b + 1);
          B.tri(a, b + 1, b);
        } else {
          B.tri(a, b + 1, a + 1);
          B.tri(a, b, b + 1);
        }
      }
    B.normals(v0, i0);
    // (the up side faces up)
    let up = 0;
    for (let v = v0; v < B.count; v++) up += B.nrm[v * 3 + 1];
    if ((up > 0) !== (side > 0)) {
      for (let t = i0; t < B.idx.length; t += 3) {
        const s = B.idx[t + 1];
        B.idx[t + 1] = B.idx[t + 2];
        B.idx[t + 2] = s;
      }
      for (let v = v0 * 3; v < B.nrm.length; v++) B.nrm[v] = -B.nrm[v];
    }
  }
  // the rim: a strip round the outer edge
  const v0 = B.count;
  const i0 = B.idx.length;
  const edge = col.clone().multiplyScalar(0.8);
  for (let i = 0; i < nu; i++) {
    const e = pts[i][nr - 1];
    B.vertex(e.clone().add(new THREE.Vector3(0, th, 0)), edge, [H], [1]);
    B.vertex(e.clone().add(new THREE.Vector3(0, -th, 0)), edge, [H], [1]);
  }
  for (let i = 0; i < nu - 1; i++) {
    const a = v0 + i * 2;
    B.tri(a, a + 1, a + 3);
    B.tri(a, a + 3, a + 2);
  }
  B.normals(v0, i0);
  let out = 0;
  for (let v = v0; v < B.count; v++) out += B.nrm[v * 3 + 2] * B.pos[v * 3 + 2] + B.nrm[v * 3] * B.pos[v * 3];
  if (out < 0) {
    for (let t = i0; t < B.idx.length; t += 3) {
      const s = B.idx[t + 1];
      B.idx[t + 1] = B.idx[t + 2];
      B.idx[t + 2] = s;
    }
    for (let v = v0 * 3; v < B.nrm.length; v++) B.nrm[v] = -B.nrm[v];
  }
}

// A cap: a smooth crown from the band to the top (six panels, their seams a
// shade darker, a logo block on the front, a button), and a brim.
function cap(B, colors, style) {
  const H = BONE.head;
  const col = colors.cap;
  const seam = col.clone().multiplyScalar(0.8);
  const logo = colors.capLogo;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const rows = 10; // (6 showed the crown's outline as facets)
  const c = new THREE.Color();
  B.m = MAT.fabric;
  const v0 = B.count;
  surface(
    B,
    H,
    HEAD_COLS,
    rows,
    (i, j) => {
      const a = colAngle(i);
      const y0 = bandY('cap', a);
      const s = j / (rows - 1);
      const y = j === rows - 1 ? HEAD_Y1 : y0 + (HEAD_Y1 - y0) * (1 - Math.pow(1 - s, 1.6));
      headPoint(Math.min(y, HEAD_Y1), a, p);
      headNormal(Math.min(y, HEAD_Y1 - 0.0005), a, n);
      // the crown stands a little proud of the head, more at the front
      const lift = 0.004 * Math.sin(Math.PI * Math.min(1, s * 1.2)) * (0.6 + 0.4 * Math.max(0, Math.cos(a)));
      p.addScaledVector(n, overHair(style, y, a) + lift);
      c.copy(col);
      // panel seams (at 0, +-60, +-120, 180 deg), the sweatband edge
      const d = ((a / (Math.PI / 3)) % 1 + 1) % 1;
      const sd = Math.min(d, 1 - d);
      if (sd < 0.035 && s > 0.1) c.copy(seam);
      if (j === 0) c.multiplyScalar(0.85);
      // a logo block on the front panel
      return { p: p.clone(), c: c.clone() };
    },
    { poles: [false, true] },
  );
  orientOutward(B, v0, new THREE.Vector3(0, 0.12, 0));
  // the button
  blob(B, H, new THREE.Vector3(0, 0.13 + (HEAD_Y1 - 0.13) * FACE.up + overHair(style, HEAD_Y1, 0) + 0.0008, -0.004), [0.007, 0.0025, 0.007], new THREE.Quaternion(), seam, 8, 3);
  badge(B, style, 'cap', 0.021, 0.0135, logo, col);
  brim(B, colors, style, 'cap', 0.07, 0.98, colors.capBrim);
}

// The event's ball emblem on the front of a cap or a headband (meshKit.js
// emblem: crisp edges, its own few triangles), its centre `up` m above the
// band's edge, radius r.
function badge(B, style, kind, up, r, col, ground) {
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  B.m = MAT.fabric;
  const y0 = bandY(kind === 'cap' ? 'cap' : 'headband', 0) + up;
  const v0 = B.count;
  emblem(
    B,
    BONE.head,
    r,
    (u, v, lift, out) => {
      const a = u / 0.082;
      const y = y0 + v;
      headPoint(y, a, p);
      headNormal(kind === 'cap' ? y : bandY('headband', a) + BAND_H / 2, a, n);
      return out.copy(p).addScaledVector(n, (kind === 'cap' ? overHair(style, y, a, kind) + 0.0052 : bandLift(style, 'headband', a) + 0.0048) + lift);
    },
    col,
    ground,
  );
  orientOutward(B, v0, new THREE.Vector3(0, 0.12, 0));
}

// A strip round the head (headband / visor band) between the band's lower
// edge and `height` above it.
function band(B, colors, style, kind, height, col, terry) {
  const H = BONE.head;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Color();
  const rows = 4;
  B.m = terry ? MAT.knit : MAT.fabric;
  const v0 = B.count;
  surface(
    B,
    H,
    HEAD_COLS,
    rows,
    (i, j) => {
      const a = colAngle(i);
      const y0 = bandY(kind, a);
      const s = j / (rows - 1);
      const y = y0 + height * (0.15 + 0.7 * s) + (j === 0 ? -0.002 : j === rows - 1 ? 0.002 : 0);
      headPoint(y, a, p);
      headNormal(y0 + BAND_H / 2, a, n);
      const edge = j === 0 || j === rows - 1;
      p.addScaledVector(n, bandLift(style, kind, a) + (edge ? 0.0015 : 0.004));
      c.copy(col);
      if (terry) c.multiplyScalar(1 + 0.06 * Math.sin(i * 2.7) * Math.cos(j * 3.1));
      if (edge) c.multiplyScalar(0.88);
      return { p: p.clone(), c: c.clone() };
    },
    {},
  );
  orientOutward(B, v0, new THREE.Vector3(0, 0.12, 0));
}

function visor(B, colors, style) {
  band(B, colors, style, 'visor', 0.03, colors.cap, false);
  brim(B, colors, style, 'visor', 0.066, 1.0, colors.capBrim);
}

function headband(B, colors, style) {
  band(B, colors, style, 'headband', BAND_H, colors.headband, true);
  badge(B, style, 'band', 0.0135, 0.0082, colors.capLogo, colors.headband);
}

export { HEAD_Y0, HEAD_Y1, hairline, bandY };
