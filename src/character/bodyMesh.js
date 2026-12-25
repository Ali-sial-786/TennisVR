// Procedural player mesh: ONE skinned mesh with vertex colours (one draw
// call) built from smooth primitives - a lathed torso skinned across pelvis,
// spine and chest (through half-rotation twist helpers, so the waist keeps
// its volume at full hip-shoulder twist), and tapered capsules for the limbs
// whose joint end-caps share the joint centre and radius, so elbows and
// knees stay closed at any angle. Hands have a palm, thumb and four fingers,
// built in three poses (grip / open / cup) that PlayerBody blends on the CPU.
// The head, face, hair and headwear are headMesh.js (polish pass 2: a
// sculpted head, several cuts and cap / visor / headband looks per kit);
// every vertex carries a shading class (meshKit.js MAT: skin, fabric, eyes,
// hair...) for the material's soft terminator and sheen. Tennis kit (shirt with collar and sleeve hems hanging over
// the shorts, shorts hems, socks with cuffs, shoes with soles and accents,
// wristbands, cap) is painted in the vertex colours, with gentle shading
// (limbs follow their muscle radius, fabric darker on flanks and low).
// Colours: shirt, shorts, skin, hair, shoes, racket and optional cap,
// capBrim, trim, wristband, socks, sole, shoeAccent.
// Plus a built-in racket (2 draw calls) and a one-quad blob shadow. No canvas
// or DOM needed: the string and shadow textures are DataTextures, so this
// also builds in Node.
import * as THREE from 'three';
import { DIM, BONE, BONE_COUNT } from './skeleton.js';
import { RACKET } from '../racket/racketSpec.js';
import { addCharShade, addBodySkin } from './charShade.js';
import { sunLine } from './sunLine.js';
import { Builder, MAT, lathe, capsule, ellipsoid, surface, smoothstep, bell, emblem, spline, flipFrom } from './meshKit.js';
import { head, lookFor } from './headMesh.js';
import { sleeve, shoulderRest, weldShoulder } from './sleeveMesh.js';
import { addHemBones, hemWeights } from './hemBones.js';

const DEFAULT_COLORS = {
  shirt: 0x2e6fd8,
  shorts: 0xf2f2f2,
  skin: 0xd9a27a,
  hair: 0x3a2a1e,
  shoes: 0xf4f4f4,
  racket: 0x1d1d22,
};

// A player's build (cast.js), as shares of this mesh; the joints stay the
// rig's but for the shoulders, which are drawn `shoulder` of the way out
// (PlayerBody.writeSleeves: the elbow and the hand stay where the arm was
// solved). wear: 'shorts', or for a woman also 'skirt' / 'dress'.
export const DEFAULT_BUILD = Object.freeze({ height: 1, woman: false, wear: 'shorts', shoulder: 1, chest: 1, waist: 1, hip: 1, limb: 1, leg: 1, neck: 1, jaw: 1 });
export const buildOf = (colors) => ({ ...DEFAULT_BUILD, ...((colors && colors.build) || {}) });
// The trunk's width at body height y (m at 1.85), over the usual one's.
const neckOf = (b) => 0.35 + 0.65 * b.neck; // the collar's share of the neck
function trunkWidth(b, y) {
  if (y < 1.16) return b.hip + (b.waist - b.hip) * smoothstep(0.955, 1.16, y);
  if (y < 1.36) return b.waist + (b.chest - b.waist) * smoothstep(1.17, 1.36, y);
  if (y < 1.47) return b.chest + (b.shoulder - b.chest) * smoothstep(1.36, 1.47, y);
  return b.shoulder + (neckOf(b) - b.shoulder) * smoothstep(1.52, NECK_Y, y);
}

// The torso's lathe map (polish pass 2): a chest that stands a little
// forward of the belly (two soft pectoral masses), shoulder blades at the
// back, and the shirt's fabric over them.
const chestShape = (build) => (p) => {
  const ax = Math.abs(p.x);
  const y = p.y;
  if (build.woman && p.z > 0) p.z += 0.021 * bell((ax - 0.062) / 0.078) * bell((y - (y > 1.345 ? 1.345 : 1.355)) / (y > 1.345 ? 0.12 : 0.075)) * Math.min(1, p.z / 0.05);
  if (p.z > 0) p.z += 0.008 * bell((ax - 0.07) / 0.085) * bell((y - 1.35) / 0.09) * Math.min(1, p.z / 0.06);
  else p.z -= 0.007 * bell((ax - 0.085) / 0.07) * bell((y - 1.4) / 0.08) * Math.min(1, -p.z / 0.06);
  // the untucked hem hangs loose, in a few soft waves
  const w = smoothstep(1.05, 0.97, y) * smoothstep(0.9695, 0.972, y);
  if (w > 0) {
    const f = 1 + 0.018 * w * Math.sin(6 * Math.atan2(p.z, p.x) + 0.7);
    p.x *= f;
    p.z *= f;
  }
  return p;
};
// A point on the torso's front at body-space (x, y) (rest pose; the lathe's
// rings interpolated, its superellipse and chestShape).
function torsoPoint(prof, k, x, y, out, shape) {
  let i = 0;
  while (i < prof.length - 2 && prof[i + 1][0] * k < y) i++;
  const t = Math.max(0, Math.min(1, (y - prof[i][0] * k) / ((prof[i + 1][0] - prof[i][0]) * k)));
  const rx = (prof[i][1] + (prof[i + 1][1] - prof[i][1]) * t) * k;
  const rz = (prof[i][2] + (prof[i + 1][2] - prof[i][2]) * t) * k;
  const zc = (prof[i][3] + (prof[i + 1][3] - prof[i][3]) * t) * k;
  // x = rx sgn(c)|c|^(2/e) -> c; z = zc + rz |s|^(2/e) (front)
  const e = 2.3;
  const c = Math.sign(x) * Math.pow(Math.min(1, Math.abs(x) / rx), e / 2);
  const sn = Math.sqrt(Math.max(0, 1 - c * c));
  out.set(x, y, zc + rz * Math.pow(sn, 2 / e));
  return shape(out);
}
// The shirt's broad folds: how deep (0..1, below 0 a ridge) at height y and
// round the body (c = across, +-1 the flanks; sn > 0 the front). From each
// armpit down toward the middle of the belly, two gathering over the waist,
// one across the chest from the off shoulder. Used for the baked shade and
// for the shading normals (torso), so the light finds them.
function clothFold(y, c, sn) {
  const ax = Math.abs(c);
  const k = sn > 0 ? 1 : 0.75;
  const diag = y + 0.12 * (1 - ax);
  let f = bell((diag - 1.35) / 0.04) * smoothstep(0.2, 0.6, ax) - 0.45 * bell((diag - 1.3) / 0.035) * smoothstep(0.2, 0.6, ax);
  f += 0.9 * bell((y - 0.1 * (1 - ax) - 1.15) / 0.05) * smoothstep(0.08, 0.5, ax) * (c > 0 ? 1 : 0.65);
  f += 0.9 * bell((y + 0.09 * (1 - ax) - 1.09) / 0.05) * smoothstep(0, 0.4, ax) * (c > 0 ? 0.7 : 1);
  if (sn > 0) f += 0.7 * bell((y - 1.35 - 0.2 * (c + 0.35)) / 0.036) * bell((c + 0.4) / 0.45);
  // (sixth audit: from the opponent's baseline the shirts were smooth: the cloth hangs from the chest and
  // the shoulder blades in long folds, deeper toward the hem, and pulls from the shoulder to the breastbone)
  const hang = smoothstep(1.34, 1.12, y) * (0.75 + 0.25 * smoothstep(1.12, 1.0, y));
  f += 0.5 * hang * (sn > 0 ? Math.sin(8.2 * c + 0.9 + 4 * (y - 1.1)) : Math.sin(7.4 * c - 0.6 - 3 * (y - 1.1)));
  f += 0.55 * bell((y - 1.475 + 0.17 * (1 - ax)) / 0.03) * bell((ax - 0.55) / 0.4) * (sn > 0 ? 1 : 0.7);
  return f * k;
}
// The kit's second colour down the flanks (last character pass: a flat red
// shirt read as one block): |cos| of the angle round the body the panels
// start at, and the angles the torso's rings are built at, evenly spread but
// for a pair at each edge (the edges stay crisp).
const PANEL = 0.8;
const EDGE = 1e-9; // (rad or m: half of a crisp colour edge)
// ... narrowing from the ribs up to the armpit, where the sleeve and the yoke's seam close them off (blind audit: they
// stopped square across the ribs). A lathe point (x, z) of ring R, moved round the body.
const PANEL_TOP = 0.34; // rad, half the panel at the armpit
function taper(p, R, y) {
  const t = smoothstep(1.2, 1.395, y) * (1 - smoothstep(1.412, 1.475, y));
  if (t === 0 || R.rx < 1e-5) return p;
  const e = 1.15;
  const a = Math.atan2(Math.pow(Math.abs(p.z - R.zc) / R.rz, e), Math.pow(Math.abs(p.x) / R.rx, e));
  const a0 = Math.acos(PANEL);
  const g = a0 + (PANEL_TOP - a0) * t;
  const b = a < a0 ? (a * g) / a0 : g + ((a - a0) * (Math.PI / 2 - g)) / (Math.PI / 2 - a0);
  p.x = Math.sign(p.x) * R.rx * Math.pow(Math.cos(b), 1 / e);
  p.z = R.zc + Math.sign(p.z - R.zc) * R.rz * Math.pow(Math.max(0, Math.sin(b)), 1 / e);
  return p;
}
const TORSO_ANGLES = (() => {
  const e = Math.acos(PANEL);
  // (the pair at the edge is one point with two colours: with a strip of cloth between them, however thin, the
  // headset's MSAA shades it from pixels beside it, and the seam was a row of dark dots: blind audit)
  const q = [0, 0.33, e - EDGE, e + EDGE, 0.86, 1.09, 1.33];
  const out = [];
  for (let n = 0; n < 4; n++) {
    const l = q.map((a) => (n & 1 ? Math.PI / 2 - a : a) + (n * Math.PI) / 2);
    if (n & 1) l.reverse();
    // (0 and 180 deg belong to quadrants 0 and 2, 90 and 270 come with 1 and 3)
    if (n & 1) l.unshift((n * Math.PI) / 2), l.pop();
    out.push(...l);
  }
  return out;
})();
const FOLD_DEPTH = 0.0065; // m, as the light sees it
const YOKE = new THREE.Color(); // ring marker (torso colorFn)
// The shirt's outline [y, halfWidth, halfDepth, zCentre], one smooth curve
// through these: it falls straight from the chest with a slight taper to the
// waist and hangs loose over the hips; at the top the trapezius slopes from
// the neck down into the shoulders (sleeveMesh.js weldShoulder rounds the
// two into each other). (Second review: a pinched waist, and a step across
// the chest where two rows had drifted apart.)
const NECK_Y = 1.6; // the shirt's top edge, under the collar
export const SHIRT = Object.freeze([
  [0.968, 0.197, 0.143, -0.012],
  [1.0, 0.192, 0.1365, -0.009],
  [1.06, 0.18, 0.125, -0.003],
  [1.12, 0.172, 0.119, 0.003],
  [1.18, 0.1705, 0.117, 0.008],
  [1.24, 0.1735, 0.118, 0.012],
  [1.3, 0.18, 0.121, 0.0145],
  [1.36, 0.1865, 0.1235, 0.0135],
  [1.42, 0.19, 0.122, 0.007],
  [1.46, 0.1885, 0.118, 0],
  [1.5, 0.182, 0.11, -0.008],
  // (sixth audit: the trapezius runs up to the neck, which stood on a flat shoulder line as on a shelf)
  [1.532, 0.1695, 0.1, -0.015],
  [1.557, 0.146, 0.087, -0.02],
  [1.58, 0.1135, 0.0745, -0.024],
  [NECK_Y, 0.0815, 0.0625, -0.026],
]);
const SHIRT_ROWS = [0.9715, 0.99, 1.03, 1.075, 1.12, 1.158, 1.196, 1.234, 1.27, 1.315, 1.36, 1.3985 - EDGE, [1.3985 + EDGE, 'yoke'], [1.409 - EDGE, 'yoke'], 1.409 + EDGE, 1.43, 1.45, 1.47, 1.49, 1.51, 1.531, 1.553, 1.576, NECK_Y].map((v) => (Array.isArray(v) ? v : [v, 'shirt']));
function torso(B, colors) {
  const restPelvis = DIM.pelvisHeight;
  const restSpine = restPelvis + DIM.pelvisToSpine;
  const restChest = restSpine + DIM.spineToChest;
  const k = DIM.pelvisHeight / 0.995;
  const build = colors.build;
  const shape = chestShape(build);
  const skirted = build.wear !== 'shorts';
  // (round and in proportion: the depth takes most of the width's change)
  const deep = (f) => 1 - (1 - f) * 0.72;
  const OUTLINE = SHIRT.map(([y, a, b, zc]) => [y, a * trunkWidth(build, y), b * deep(trunkWidth(build, y)), zc]);
  const shirt = colors.shirt;
  const shorts = colors.shorts;
  const under = colors.shirtInner;
  const foot = colors.skin.clone().multiplyScalar(0.62);
  const panel = colors.shirtPanel;
  // [y, halfWidth, halfDepth, zCentre, colour]: shorts up to the hip, then the
  // untucked shirt's hem as a lip over them (crisp colour edges: ring pairs)
  const prof = [
    // (polish pass 3: the seat comes down between the legs, one garment; it
    // was two cylinders with a dark wedge between them)
    [0.832, 0, 0, -0.008, shorts],
    [0.837, 0.045, 0.058, -0.008, shorts],
    [0.855, 0.094, 0.076, -0.002, shorts],
    [0.882, 0.146 * build.hip, 0.0955 * build.hip, -0.0075, shorts],
    [0.912, 0.174 * build.hip, 0.113 * build.hip, -0.011, shorts],
    [0.968, 0.18 * build.hip, 0.122 * build.hip, -0.011, shorts],
    // (on up inside the shirt, which lifts off them at the hem: hemWeights; then the shirt's inside)
    ...(skirted ? [] : [[1.01, 0.163 * build.hip, 0.107 * build.hip, -0.008, shorts]]),
    [0.996, (skirted ? 0.183 : 0.172) * build.hip, (skirted ? 0.126 : 0.116) * build.hip, -0.0095, under],
    [0.9712, spline(OUTLINE, 1, 0.9715) - 0.0015, spline(OUTLINE, 2, 0.9715) - 0.0015, spline(OUTLINE, 3, 0.9715), under],
    ...SHIRT_ROWS.map(([y, c]) => [y, spline(OUTLINE, 1, y), spline(OUTLINE, 2, y), spline(OUTLINE, 3, y), c === 'yoke' ? YOKE : shirt]),
    // (the neck's foot, seen inside the collar: skin in its shade)
    [NECK_Y + 0.0002, spline(OUTLINE, 1, NECK_Y), spline(OUTLINE, 2, NECK_Y), -0.026, foot],
    [NECK_Y + 0.01, 0, 0, -0.026, foot],
  ];
  const rings = prof.map(([y, a, b, zc, c]) => ({ y: y * k, rx: a * k, rz: b * k, zc: zc * k, color: c ?? shirt }));
  // shading: shirt a little darker low on the belly and on the flanks, the
  // shorts darker at the crotch; fabric, not a flat tube. Kit detail that
  // reads at 12-24 m: darker side panels down the shirt's flanks, a piped
  // yoke seam across the back (the shorts' side stripe is the legs': the
  // seat's own end of it showed as a sliver behind the hip)
  const tmp = new THREE.Color();
  const colorFn = (R, th) => {
    const y = R.y / k;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    const side = c * c;
    let f = 1 - 0.07 * side;
    let base = R.color === YOKE ? (sn < 0.3 ? colors.trim : shirt) : R.color;
    if (R.color === shirt || R.color === YOKE) {
      f *= 0.86 + 0.18 * smoothstep(0.98, 1.4, y);
      if (Math.abs(c) > PANEL && y > 0.965 && y < 1.3985) base = panel;
      // broad folds of the cloth: from the armpits down toward the middle of
      // the belly, gathering over the waist, and one across the chest's off side
      // (where the trunk turns from); the armpits in shade
      f *= 1 - 0.33 * clothFold(y, c, sn);
      f *= 1 - 0.1 * smoothstep(1.03, 0.975, y) * (0.5 + 0.5 * Math.sin(6 * th - 0.9));
      f *= 1 - 0.3 * Math.pow(side, 3) * bell((y - 1.395) / 0.1);
      if (sn > 0) {
        // the collar bones under the cloth, and the shade under the chest
        const ax = Math.abs(c);
        const yb = y - 1.523 - 0.03 * ax;
        f *= 1 + (0.1 * bell(yb / 0.016) - 0.13 * bell((yb + 0.026) / 0.02)) * bell((ax - 0.5) / 0.42);
        f *= 1 - 0.2 * bell((ax - 0.4) / 0.4) * bell((y - 1.295) / 0.045);
      } else f *= 1 - 0.14 * bell(c / 0.2) * bell((y - 1.3) / 0.2); // the hollow of the back

    } else if (R.color === shorts) {
      // (dark in the fork, as the legs' inner sides are, and under the shirt's hem)
      f *= (0.78 + 0.22 * smoothstep(0.84, 0.925, y)) * (1 - HEM_SHADE * smoothstep(0.925, 0.965, y));
    }
    return tmp.copy(base).multiplyScalar(f).clone();
  };
  // pelvis -> waist -> spine and spine -> belly -> chest: each helper carries
  // half of its joint's rotation, which halves the linear-blend shrink at
  // full twist
  const three = (a, m, b, t) => (t < 0.5 ? [[a, m], [1 - 2 * t, 2 * t]] : [[m, b], [2 - 2 * t, 2 * t - 1]]);
  const sk = (p, R) => {
    const y = p.y;
    const s1 = smoothstep(restPelvis - 0.0, restSpine - 0.0, y);
    const s2 = smoothstep(restSpine + 0.07, restChest + 0.02, y);
    // (the shirt's hem lies on the thighs as they come up, and goes back with them)
    if (R.color !== shorts && y < HEMLINE.top * k) {
      const f = smoothstep(-SKIRT.zb, SKIRT.zf, p.z / k);
      const [bones, weights] = hemWeights(0.5 * HEMLINE.front * smoothstep(HEMLINE.top, HEMLINE.full, y / k), HEMLINE.back * smoothstep(HEMLINE.topBack, HEMLINE.fullBack, y / k), f, smoothstep(-SKIRT.split, SKIRT.split, p.x / k));
      const [bb, bw] = three(BONE.pelvis, BONE.waist, BONE.spine, s1);
      const n = weights[0];
      const own = [];
      bones.forEach((b, i) => i && weights[i] > 0 && own.push([b, weights[i]]));
      return [[...bb, ...own.map((o) => o[0])], [n * bw[0], n * bw[1], ...own.map((o) => o[1])]];
    }
    if (s2 > 0) return three(BONE.spine, BONE.belly, BONE.chest, s2);
    return three(BONE.pelvis, BONE.waist, BONE.spine, s1);
  };
  const t0 = B.count;
  const ti = B.idx.length;
  lathe(B, rings, TORSO_ANGLES, (p, R) => shape(taper(p, R, p.y / k)), sk, 2.3, colorFn);
  const t1 = B.count;
  const tj = B.idx.length;
  smoothPairs(B, t0, t1, TORSO_ANGLES.length, 0.0022);
  // the folds in the shading normals
  for (let v = t0; v < t1; v++) {
    const o = v * 3;
    const y = B.pos[o + 1] / k;
    if (y < 0.968) {
      // (the seat hangs from the hips as the legs' cloth does: with its true normals, facing down, it
      // was a grey wedge between two white legs)
      const ny = B.nrm[o + 1] * 0.25;
      const l = Math.hypot(B.nrm[o], ny, B.nrm[o + 2]) || 1;
      B.nrm[o] /= l;
      B.nrm[o + 1] = ny / l;
      B.nrm[o + 2] /= l;
      continue;
    }
    if (y < 1.0 || y > 1.46) continue;
    const c = Math.max(-1, Math.min(1, B.pos[o] / (spline(OUTLINE, 1, y) * k)));
    const sn = B.pos[o + 2];
    const d = (FOLD_DEPTH * (clothFold(y + 0.015, c, sn) - clothFold(y - 0.015, c, sn))) / 0.03;
    const e = (FOLD_DEPTH * (clothFold(y, c + 0.1, sn) - clothFold(y, c - 0.1, sn))) / (0.2 * 0.18);
    const nx = B.nrm[o] + e * Math.abs(B.nrm[o + 2]);
    const ny = B.nrm[o + 1] + d;
    const l = Math.hypot(nx, ny, B.nrm[o + 2]) || 1;
    B.nrm[o] = nx / l;
    B.nrm[o + 1] = ny / l;
    B.nrm[o + 2] /= l;
  }
  // the chest mark: the event's ball emblem on the off side
  const lv = B.count;
  emblem(
    B,
    BONE.chest,
    0.0165 * k,
    (u, v, lift, out) => {
      torsoPoint(prof, k, -0.085 * k * build.chest + u, (build.woman ? 1.446 : 1.432) * k + v, out, shape);
      out.z += 0.0028 + lift;
      return out;
    },
    colors.logo,
    shirt,
  );
  // (faces front, whichever way it was laid)
  if (B.nrm[lv * 3 + 2] < 0) flipFrom(B, lv);
  // collar: a sewn neckband, lower at the front: from the seam (a stitched
  // line in the shirt's shade) a flat rib stands up round the neck and turns
  // in over its edge (last character pass: it was a round ring lying on the
  // shoulders)
  const yC = restChest + 0.28 * k;
  const seam = shirt.clone().multiplyScalar(0.88); // (at 0.7 where it left the cloth's facets showed as scallops)
  const inside = colors.trim.clone().multiplyScalar(0.55);
  const collar = neckOf(build);
  const band = [
    // [y, out from the band's top edge, colour]
    // (it goes into the cloth straight down, and starts there in the cloth's own colour and light, after the lathe:
    // where it met the cloth's facets in a colour of its own, its edge was a saw)
    [-0.019, 0.0182, seam],
    [0.0002, 0.0174, seam],
    [0.0003, 0.0176, colors.trim],
    [0.008, 0.0122, colors.trim],
    [0.0155, 0.0055, colors.trim],
    [0.0182, 0.0018, colors.trim],
    [0.017, 0, colors.trim],
    [0.0169, 0, inside],
    [-0.004, 0.003, inside],
  ].map(([y, o, color]) => ({ y: y * k, rx: (0.068 * collar + o) * k, rz: (0.0565 * collar + o * 0.85) * k, zc: 0, color }));
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.13);
  const rib = new THREE.Color();
  // (the seam follows the shirt it is sewn to: where the two only crossed,
  // the edge wandered in and out of the cloth)
  const onShirt = (x, z) => {
    let i = prof.length - 2;
    let last = 0;
    for (let y = NECK_Y; y > 1.5; y -= 0.001) {
      while (i > 0 && prof[i][0] > y) i--;
      const t = (y - prof[i][0]) / (prof[i + 1][0] - prof[i][0]);
      const at = (c) => (prof[i][c] + (prof[i + 1][c] - prof[i][c]) * t) * k;
      const f = Math.pow(Math.abs(x) / at(1), 2.3) + Math.pow(Math.abs(z - at(3)) / at(2), 2.3) - 1;
      if (f >= 0) {
        last = f;
        continue;
      }
      return (y + (last > 0 ? (0.001 * -f) / (last - f) : 0)) * k; // (between the two steps: whole millimetres made the edge a saw)
    }
    return 1.5 * k;
  };
  // the cloth itself, straight under or over (x, z): its height, colour and normal there
  const cloth = { y: 0, c: [0, 0, 0], n: [0, 0, 0] };
  const clothAt = (x, z) => {
    let best = -1;
    for (let t = ti; t < tj; t += 3) {
      const [i0, i1, i2] = [B.idx[t] * 3, B.idx[t + 1] * 3, B.idx[t + 2] * 3];
      const [y0, y1, y2] = [B.pos[i0 + 1], B.pos[i1 + 1], B.pos[i2 + 1]];
      if (Math.min(y0, y1, y2) < 1.48 * k || Math.max(y0, y1, y2) > (NECK_Y + 0.0001) * k) continue;
      const [ax, az, bx, bz] = [B.pos[i1] - B.pos[i0], B.pos[i1 + 2] - B.pos[i0 + 2], B.pos[i2] - B.pos[i0], B.pos[i2 + 2] - B.pos[i0 + 2]];
      const det = ax * bz - bx * az;
      if (Math.abs(det) < 1e-12) continue;
      const [px, pz] = [x - B.pos[i0], z - B.pos[i0 + 2]];
      const u = (px * bz - bx * pz) / det;
      const v = (ax * pz - px * az) / det;
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
      const y = y0 + u * (y1 - y0) + v * (y2 - y0);
      if (y <= best) continue;
      best = y;
      for (let q = 0; q < 3; q++) {
        cloth.c[q] = B.col[i0 + q] * (1 - u - v) + B.col[i1 + q] * u + B.col[i2 + q] * v;
        cloth.n[q] = B.nrm[i0 + q] * (1 - u - v) + B.nrm[i1 + q] * u + B.nrm[i2 + q] * v;
      }
    }
    cloth.y = best;
    return best > 0;
  };
  const sew = (p) => {
    const h = p.y / k;
    p.applyQuaternion(tilt);
    p.y += yC;
    p.z -= 0.0235 * k;
    const y = clothAt(p.x, p.z) ? cloth.y : onShirt(p.x, p.z);
    if (h < 0.001) p.y = y + (h < -0.01 ? -0.0015 : h < 0.00025 ? 0.0034 : 0.0036) * k;
    else if (p.y < y + 0.006 * k) p.y = y + 0.006 * k;
    return p;
  };
  const c0 = B.count;
  lathe(B, band, 28, sew, () => [[BONE.chest], [1]], 2, (R, th) => rib.copy(R.color).multiplyScalar(1 - 0.06 * Math.max(0, Math.sin(th - 0.4))).clone());
  for (let v = c0; v < c0 + 56; v++) {
    if (!clothAt(B.pos[v * 3], B.pos[v * 3 + 2])) continue;
    const shade = v < c0 + 28 ? 1 : 0.6; // (an even line of shade under the rib)
    for (let q = 0; q < 3; q++) {
      B.col[v * 3 + q] = cloth.c[q] * shade;
      B.nrm[v * 3 + q] = cloth.n[q];
    }
  }
  // (the shoulder's fillet, sleeveMesh.js weldShoulder, on the outline itself,
  // finer than the rings)
  const outline = [[0.95, 0.181 * build.hip, 0.123 * build.hip, -0.012]];
  for (let y = 0.98; y < NECK_Y - 0.0005; y += y < 1.49 ? 0.02 : 0.012) outline.push([y, spline(OUTLINE, 1, y), spline(OUTLINE, 2, y), spline(OUTLINE, 3, y)]);
  outline.push(OUTLINE[OUTLINE.length - 1], [NECK_Y + 0.01, 0, 0, -0.026]);
  const sk0 = B.count;
  if (skirted) skirt(B, colors, k);
  return { from: t0, to: t1, prof: outline, skirt: [sk0, B.count], hem: SHIRT_ROWS[0][0] * k };
}

function arm(B, side, colors, trunk) {
  const k = DIM.pelvisHeight / 0.995;
  const S = (v) => v * k;
  const b = colors.build;
  const R = (v) => v * k * b.limb; // the arm's thickness; the wrist's is the hand's
  const W = (v) => v * k * (1 - (1 - b.limb) * 0.45);
  const up = side > 0 ? BONE.upperArmHit : BONE.upperArmOff;
  const fo = side > 0 ? BONE.forearmHit : BONE.forearmOff;
  const skin = colors.skin;
  const band = colors.wristband;
  const L1 = DIM.upperArm;
  const L2 = DIM.forearm;
  // the sleeve and the shoulder (sleeveMesh.js), then the bare arm from
  // inside it: biceps in front, triceps behind, narrow above the elbow
  const sl = sleeve(B, side, colors);
  weldShoulder(B, side, trunk, sl);
  B.m = MAT.skin;
  // (it starts 10 cm down, hidden in the sleeve: nothing at the joint itself,
  // which moves in and forward with the shoulder blade, sleeveMesh GIRDLE. The
  // sleeve comes up to 3.7 cm down the arm with it, a raised arm's most: from
  // 7.5 cm the arm's end stood out of the shoulder there as a dark sliver, and
  // the biceps, already full at 15 cm, out of the hem)
  // (last character pass: the deltoid's end, the biceps and the narrow above
  // the elbow drawn apart: it was one tube)
  const el = R(0.0375);
  const armRings = [
    [S(0.102), 0, 0, 0],
    [S(0.105), R(0.0425), R(0.0425), 0],
    [S(0.13), R(0.0442), R(0.0448), S(0.0005)],
    [S(0.16), R(0.0448), R(0.0464), S(0.0015)],
    [S(0.187), R(0.0446), R(0.0516), S(0.005)],
    [S(0.215), R(0.0424), R(0.0482), S(0.0035)],
    [S(0.245), R(0.0394), R(0.0418), S(0.001)],
    [S(0.275), R(0.0378), R(0.0375), 0],
    ...[0, 1, 2, 3].map((i) => {
      const a = (i / 3) * (Math.PI / 2);
      return [L1 + el * Math.sin(a), i === 3 ? 0 : el * Math.cos(a), i === 3 ? 0 : el * Math.cos(a), 0];
    }),
  ].map(([y, rx, rz, zc]) => ({ y, rx, rz, zc, color: skin }));
  lathe(B, armRings, 14, muscleForm(up, side, 0.14, 0.28), () => [[up], [1]]);
  // forearm with a wristband; it rolls with the hand (pronation), so the
  // wrist end is flattened like a real wrist (wide thumb-to-little-finger)
  capsule(
    B,
    fo,
    L2,
    R(0.038),
    W(0.0255),
    [
      // (the bulge below the elbow stands out on the thumb's side, then a
      // long taper to a flat, narrow wrist)
      [S(0.03), R(0.0425), skin, 1.06, 0.98, 0, S(-0.002) * side],
      [S(0.062), R(0.0452), skin, 1.1, 0.95, 0, S(-0.004) * side],
      [S(0.1), R(0.0415), skin, 1.12, 0.9, 0, S(-0.0025) * side],
      [S(0.145), R(0.0342), skin, 1.14, 0.86],
      [S(0.19), W(0.0288), skin, 1.18, 0.8],
      [S(0.1955), W(0.0284), skin, 1.18, 0.8],
      [S(0.196), W(0.0325), band, 1.14, 0.86],
      [S(0.2), W(0.0338), band, 1.14, 0.86],
      [S(0.251), W(0.0332), band, 1.14, 0.86],
      [S(0.255), W(0.0318), band, 1.14, 0.86],
      [S(0.2555), W(0.0268), skin, 1.2, 0.76],
    ],
    skin,
    12,
    3,
    { sx1: 1.2, sz1: 0.76, rRef: R(0.042), matOf: (c) => (c === skin ? MAT.skin : MAT.knit), warp: muscleForm(fo, side, 0.03, 0.18) },
  );
  // (the hand is built separately: see hand())
}

// --- hands -----------------------------------------------------------------------
// Hand frame (skeleton.js): origin at the wrist, +Y toward the fingers, +Z out
// of the palm; the hitting hand's thumb is on -X, the off hand's on +X. A hand
// is a palm, a thumb and four fingers (tubes along jointed centre lines), built
// once per pose with identical topology so the body can blend the poses on
// the CPU (bodyMesh exports the ranges; PlayerBody writes the blend):
//   grip : wrapped round a handle through DIM.palm (the racket axis)
//   open : relaxed open hand, fingers lightly curled
//   cup  : palm cupped round a ball resting at DIM.ballInHand
export const HAND_POSES = Object.freeze(['grip', 'open', 'cup']);
const BALL_R = 0.0335;
const HANDLE_R = 0.0172; // grip with overgrip (racketSpec apothem 0.0162)
// shaft vs fingers angle used for the wrap (grips use 52-58 hitting, 62-78 off)
const WRAP_ANGLE = { hit: 54, off: 66 };
// [x across (thumb side +), y, z] knuckle, segment lengths, radius base -> tip,
// spread (deg toward the thumb)
const FINGERS = [
  { k: [0.0295, 0.093, -0.003], len: [0.042, 0.025, 0.021], r: [0.0097, 0.0081], spread: 4 },
  { k: [0.0098, 0.097, -0.003], len: [0.045, 0.028, 0.022], r: [0.0099, 0.0083], spread: 0 },
  { k: [-0.0102, 0.094, -0.003], len: [0.042, 0.027, 0.021], r: [0.0094, 0.0079], spread: -3 },
  { k: [-0.0295, 0.087, -0.003], len: [0.034, 0.02, 0.019], r: [0.0085, 0.0072], spread: -6 },
];
// finger flexion per pose (deg at the three joints, + toward the palm)
const FLEX = { open: [16, 24, 10], cup: [42, 40, 24] };

const _hv = new THREE.Vector3();
const _hd = new THREE.Vector3();
const _ha = new THREE.Vector3();
// Points along a jointed chain at arc lengths sList: start K, direction d0,
// each joint bends by angles[j] about `axis`.
function chainPoints(K, d0, axis, angles, lens, sList) {
  const out = [];
  for (const s of sList) {
    const p = K.clone();
    const d = d0.clone();
    let left = s;
    for (let j = 0; j < lens.length && left > 1e-9; j++) {
      d.applyAxisAngle(axis, angles[j]);
      const step = j === lens.length - 1 ? left : Math.min(left, lens[j]);
      p.addScaledVector(d, step);
      left -= step;
    }
    out.push(p);
  }
  return out;
}

// Points wrapped round a cylinder (axis through A, direction ax) starting at
// K, moving round it with sign sg, radius easing to rr(s), drifting along
// the axis by `drift` per metre.
function wrapPoints(K, A, ax, sg, sList, rr, drift) {
  const rel = K.clone().sub(A);
  const a0 = rel.dot(ax);
  const radial = rel.clone().addScaledVector(ax, -a0);
  const rho0 = radial.length();
  const e1 = radial.clone().divideScalar(rho0);
  const e2 = new THREE.Vector3().crossVectors(ax, e1);
  const out = [];
  let phi = 0;
  let prevS = 0;
  let prevRho = rho0;
  for (const s of sList) {
    const ease = smoothstep(0, 0.026, s);
    const rho = rho0 + (rr(s) - rho0) * ease;
    phi += (sg * (s - prevS)) / Math.max(0.012, (rho + prevRho) / 2);
    prevS = s;
    prevRho = rho;
    out.push(
      A.clone()
        .addScaledVector(ax, a0 + drift * s)
        .addScaledVector(e1, rho * Math.cos(phi))
        .addScaledVector(e2, rho * Math.sin(phi)),
    );
  }
  return out;
}

// Points from P0 to P1 round a cylinder (axis through A, direction ax):
// angle, radius and axial position interpolated in cylinder coordinates,
// going the way round that avoids the direction `avoid` (the palm).
function arcPoints(P0, P1, A, ax, uList, avoid) {
  const cyl = (P) => {
    const rel = P.clone().sub(A);
    const a = rel.dot(ax);
    const r = rel.addScaledVector(ax, -a);
    return { a, r };
  };
  const c0 = cyl(P0);
  const c1 = cyl(P1);
  const e1 = c0.r.clone().normalize();
  const e2 = new THREE.Vector3().crossVectors(ax, e1);
  const ang = (v) => Math.atan2(v.dot(e2), v.dot(e1));
  const rho0 = c0.r.length();
  const rho1 = c1.r.length();
  let d = ang(c1.r);
  const av = avoid.clone().addScaledVector(ax, -avoid.dot(ax));
  let pa = ang(av);
  // the avoided angle must not lie between 0 and d
  const between = (x) => (d > 0 ? x > 0 && x < d : x < 0 && x > d);
  if (between(pa)) d = d > 0 ? d - Math.PI * 2 : d + Math.PI * 2;
  return uList.map((u) => {
    const phi = d * u;
    const rho = rho0 + (rho1 - rho0) * smoothstep(0, 0.6, u);
    return A.clone()
      .addScaledVector(ax, c0.a + (c1.a - c0.a) * u)
      .addScaledVector(e1, rho * Math.cos(phi))
      .addScaledVector(e2, rho * Math.sin(phi));
  });
}

// Pushes points out of a sphere (centre C, radius R + r_i).
function pushOutOfSphere(pts, radii, C, R) {
  for (let i = 0; i < pts.length; i++) {
    _hv.subVectors(pts[i], C);
    const d = _hv.length();
    const min = R + radii[i] + 0.0008;
    if (d < min && d > 1e-6) pts[i].copy(C).addScaledVector(_hv, min / d);
  }
}

// Tube along a centre line with a rounded tip; consistent ring orientation
// (parallel transport from `ref`) so poses built from the same counts blend.
function tube(B, pts, radii, ref, bone, colorFn, segs) {
  const v0 = B.count;
  const i0 = B.idx.length;
  const n = pts.length;
  const T = new THREE.Vector3();
  const N = ref.clone();
  const Bn = new THREE.Vector3();
  const rows = [];
  const tan = (i) => {
    if (i === 0) return T.subVectors(pts[1], pts[0]).normalize();
    if (i === n - 1) return T.subVectors(pts[n - 1], pts[n - 2]).normalize();
    return T.subVectors(pts[i + 1], pts[i - 1]).normalize();
  };
  const ring = (c, r, t) => {
    rows.push(B.count);
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      _hd.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(Bn, Math.sin(a));
      _ha.copy(c).addScaledVector(_hd, r);
      B.vertex(_ha, colorFn(t, _hd), [bone], [1]);
    }
  };
  // base pole (inside the palm)
  tan(0);
  N.addScaledVector(T, -N.dot(T)).normalize();
  Bn.crossVectors(N, T);
  rows.push(B.count);
  B.vertex(_ha.copy(pts[0]).addScaledVector(T, -radii[0] * 0.8), colorFn(0, _hd.copy(T).negate()), [bone], [1]);
  for (let i = 0; i < n; i++) {
    tan(i);
    N.addScaledVector(T, -N.dot(T)).normalize();
    Bn.crossVectors(N, T);
    ring(pts[i], radii[i], i / (n - 1));
  }
  // rounded tip
  const pe = pts[n - 1];
  const re = radii[n - 1];
  ring(_hv.copy(pe).addScaledVector(T, re * 0.6), re * 0.8, 1);
  rows.push(B.count);
  B.vertex(_ha.copy(pe).addScaledVector(T, re), colorFn(1, T), [bone], [1]);
  // stitch (same winding as lathe)
  for (let r = 0; r < rows.length - 1; r++) {
    const a = rows[r];
    const b = rows[r + 1];
    const na = r === 0 ? 1 : segs;
    const nb = r + 1 === rows.length - 1 ? 1 : segs;
    if (na === 1) for (let k = 0; k < nb; k++) B.tri(a, b + k, b + ((k + 1) % nb));
    else if (nb === 1) for (let k = 0; k < na; k++) B.tri(a + k, b, a + ((k + 1) % na));
    else
      for (let k = 0; k < segs; k++) {
        const k1 = (k + 1) % segs;
        B.tri(a + k, b + k1, a + k1);
        B.tri(a + k, b + k, b + k1);
      }
  }
  B.normals(v0, i0);
}

// One hand in one pose. side +1 hitting, -1 off.
function hand(B, side, pose, colors) {
  const k = DIM.pelvisHeight / 0.995;
  const S = (v) => v * k;
  const bone = side > 0 ? BONE.handHit : BONE.handOff;
  const t = side > 0 ? -1 : 1; // thumb side (x sign)
  const skin = colors.skin;
  const palmCol = colors.palm;
  const nail = colors.nail;
  const v3 = (x, y, z) => new THREE.Vector3(t * S(x), S(y), S(z));
  // palm-side faces are lighter, the knuckle side a touch darker
  const shade = (n) => (n.z > 0.35 ? palmCol : skin);
  // palm: rounded slab, knuckle line slanted down toward the little finger
  const cup = pose === 'cup' ? 1 : 0;
  const prof = [
    [-0.006, 0, 0, 0],
    [0.0, 0.021, 0.013, -0.004],
    [0.016, 0.033, 0.0148, -0.004],
    [0.042, 0.041, 0.0145, -0.004],
    [0.07, 0.0445, 0.013, -0.0045],
    [0.088, 0.044, 0.0118, -0.0045],
    [0.099, 0.036, 0.0088, -0.0045],
    [0.104, 0, 0, -0.0045],
  ];
  const rings = prof.map(([y, rx, rz, zc]) => ({ y: S(y), rx: S(rx), rz: S(rz), zc: S(zc), xc: t * S(0.002) }));
  lathe(
    B,
    rings,
    12,
    (p) => {
      // slant: the index side of the knuckle line sits higher
      const u = smoothstep(S(0.05), S(0.1), p.y);
      p.y += t * p.x * 0.22 * u;
      // cup: hollow the palm a little
      if (cup && p.z > 0) p.z -= S(0.004) * Math.max(0, 1 - (p.x / S(0.04)) ** 2) * smoothstep(S(0.0), S(0.05), p.y);
      return p;
    },
    () => [[bone], [1]],
    2.6,
    (R, th) => (Math.sin(th) > 0.3 ? palmCol : R.y > S(0.08) && Math.sin(th) < -0.3 ? colors.knuckle : skin),
  );
  // finger centre lines
  const flexAxis = new THREE.Vector3(1, 0, 0); // + angle bends +Y toward +Z
  const A = new THREE.Vector3(DIM.palm[0], DIM.palm[1], DIM.palm[2]);
  const wa = (side > 0 ? WRAP_ANGLE.hit : WRAP_ANGLE.off) * (Math.PI / 180);
  const hAx = new THREE.Vector3(t * Math.sin(wa), Math.cos(wa), 0).normalize();
  const ball = new THREE.Vector3(DIM.ballInHand[0], DIM.ballInHand[1], DIM.ballInHand[2]);
  for (const f of FINGERS) {
    const K = v3(f.k[0], f.k[1], f.k[2]);
    K.y += t * K.x * 0.22 * smoothstep(S(0.05), S(0.1), K.y);
    const L = S(f.len[0] + f.len[1] + f.len[2]);
    const r0 = S(f.r[0]);
    const r1 = S(f.r[1]);
    const sList = [0, S(f.len[0]) * 0.5, S(f.len[0]), S(f.len[0] + f.len[1] * 0.5), S(f.len[0] + f.len[1]), S(f.len[0] + f.len[1]) + S(f.len[2]) * 0.45, L - r1];
    const radii = sList.map((s) => r0 + (r1 - r0) * (s / L));
    const spread = f.spread * (Math.PI / 180);
    const d0 = new THREE.Vector3(t * Math.sin(spread), Math.cos(spread), 0);
    const lens = [S(f.len[0]), S(f.len[1]), S(f.len[2])];
    let pts;
    if (pose === 'grip') {
      // round the handle; the wrap goes over the top, away from the palm
      const tryWrap = (sg) => wrapPoints(K, A, hAx, sg, sList, (s) => HANDLE_R + r0 + (r1 - r0) * (s / L) + 0.0006, 0);
      const pa = tryWrap(1);
      pts = pa[1].y - pa[0].y > 0 ? pa : tryWrap(-1);
    } else {
      const fl = FLEX[pose].map((a) => a * (Math.PI / 180));
      const ax = flexAxis.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), -t * spread);
      pts = chainPoints(K, d0, ax, fl, lens, sList);
      if (pose === 'cup') pushOutOfSphere(pts, radii, ball, BALL_R);
    }
    tube(B, pts, radii, new THREE.Vector3(0, 0, -1), bone, (u, n) => (u > 0.93 && n.z < -0.2 ? nail : n.z > 0.4 ? palmCol : n.z < -0.2 && (u < 0.1 || Math.abs(u - 1 / 3) < 0.09) ? colors.knuckle : skin), 6);
  }
  // thumb: carpometacarpal (inside the thenar pad) -> MCP -> two phalanges
  {
    const cmc = v3(0.012, 0.012, -0.002);
    const mcpOpen = v3(0.039, 0.047, 0.004);
    const mcp = pose === 'cup' ? v3(0.036, 0.046, 0.013) : pose === 'grip' ? v3(0.037, 0.047, 0.012) : mcpOpen;
    const l1 = S(0.034);
    const l2 = S(0.03);
    const rT = [S(0.0145), S(0.0135), S(0.0112), S(0.0104), S(0.0098), S(0.0094), S(0.0088)];
    const sList = [l1 * 0.5, l1, l1 + l2 * 0.45, l1 + l2 - rT[6]];
    let tail;
    if (pose === 'grip') {
      // the other way round the handle: tip on its front, by the middle
      // finger's middle joint
      const L = l1 + l2;
      const tip = A.clone()
        .addScaledVector(hAx, S(0.006))
        .add(new THREE.Vector3(0, 0, HANDLE_R + rT[6] + 0.0008));
      tail = arcPoints(mcp, tip, A, hAx, sList.map((s2) => s2 / (L - rT[6])), new THREE.Vector3(0, 0, -1));
    } else {
      const dir = pose === 'cup' ? v3(0.5, 0.66, 0.56).normalize() : v3(0.5, 0.8, 0.33).normalize();
      const fl = (pose === 'cup' ? [16, 20] : [8, 12]).map((a) => a * (Math.PI / 180));
      const ax = new THREE.Vector3().crossVectors(dir, v3(0.2, 0, 1)).normalize();
      tail = chainPoints(mcp, dir, ax, fl, [l1, l2], sList);
      if (pose === 'cup') pushOutOfSphere(tail, rT.slice(3), ball, BALL_R);
    }
    const pts = [cmc, cmc.clone().lerp(mcp, 0.5), mcp, ...tail];
    tube(B, pts, rT, new THREE.Vector3(0, 0, -1), bone, (u, n) => (u > 0.95 && n.z < -0.2 ? nail : n.z > 0.4 ? palmCol : skin), 7);
  }
}

// A tennis skirt over fitted shorts: a yoke on the hips, then pleats opening
// to the hem, sharp in the light (their two faces painted a shade apart). It
// hangs from the pelvis and goes with the thighs, the front more than the
// back, each side with its own leg.
const PLEATS = 12;
// How the hems hang (tuned over match poses: test/kitFit.test.js). Heights are m on the reference body, the
// legs' distances m down the thigh, the radii m.
const SHORTS = Object.freeze([0.077, 0.082, 0.098]); // the loose shorts' leg: at its cap, 3 cm and 9 cm down
const HEM_SHADE = 0.26; // on the shorts, under the shirt's hem
// the shirt's hem follows the thighs from `top` down, all of `front` (`back`) from `full` on
const HEMLINE = Object.freeze({ top: 1.115, full: 0.978, front: 1, topBack: 1.14, fullBack: 0.98, back: 0.75 });
// the skirt: where it starts to follow each thigh and where it does so fully ([front, back]), the back's
// share; the width of the change from one side to the other (split) and from back to front (zb, zf);
// the fitted shorts' cap and radii under it; its rings above the hem [y, half width, half depth]
const SKIRT = Object.freeze({
  top: [1.034, 1.03],
  full: [0.972, 0.942],
  back: 0.98,
  split: 0.12,
  zb: 0.01,
  zf: 0.018,
  cap: 0.057,
  r0: 0.056,
  r1: 0.075,
  r2: 0.0842,
  rings: [[0.785, 0.225, 0.1765], [0.86, 0.2065, 0.155], [0.925, 0.189, 0.134], [0.985, 0.181, 0.123]],
});
function skirt(B, colors, k) {
  const hip = colors.build.hip;
  const col = colors.build.wear === 'dress' ? colors.shirt : colors.shorts;
  const inside = col.clone().multiplyScalar(0.42);
  const hem = colors.build.wear === 'dress' ? colors.trim : colors.shortsStripe;
  // [y, halfWidth, halfDepth, colour]
  const rings = [
    [0.86, 0.2, 0.149, inside],
    [0.6905, 0.241, 0.1935, inside],
    [0.69, 0.2435, 0.196, hem],
    [0.7018, 0.2412, 0.1937, hem],
    [0.7018 + EDGE, 0.2412, 0.1937, col],
    ...SKIRT.rings.map((r) => [...r, col]),
  ].map(([y, rx, rz, color]) => ({ y: y * k, rx: rx * hip * k, rz: rz * hip * k, zc: -0.012 * k, color }));
  const n = PLEATS * 3;
  const c = new THREE.Color();
  const out = new THREE.Vector3();
  const from = B.count;
  B.m = MAT.fabric;
  lathe(
    B,
    rings,
    n,
    (p) => {
      // (each pleat a saw tooth: a long face, then a short one folded under)
      const d = 0.0085 * k * smoothstep(0.92, 0.69, p.y / k);
      const s = Math.round((Math.atan2(p.z + 0.012 * k, p.x) / (Math.PI * 2)) * n + n) % 3;
      out.set(p.x, 0, p.z + 0.012 * k).normalize();
      return p.addScaledVector(out, s === 0 ? d : s === 1 ? 0.35 * d : -d);
    },
    (p) => {
      const y = p.y / k;
      const T = SKIRT;
      const f = smoothstep(-T.zb, T.zf, p.z / k); // 1 the front, 0 the back
      return hemWeights(smoothstep(T.top[0], T.full[0], y), T.back * smoothstep(T.top[1], T.full[1], y), f, smoothstep(-T.split, T.split, p.x / k));
    },
    2.15,
    (R, th) => {
      const s = Math.round((th / (Math.PI * 2)) * n) % 3;
      const fold = smoothstep(0.92, 0.72, R.y / k);
      return c.copy(R.color).multiplyScalar((s === 0 ? 1 + 0.04 * fold : s === 1 ? 1 : 1 - 0.42 * fold) * (0.9 + 0.1 * smoothstep(0.99, 0.95, R.y / k))).clone();
    },
  );
  return from;
}

function leg(B, side, colors) {
  const k = DIM.pelvisHeight / 0.995;
  const S = (v) => v * k;
  const b = colors.build;
  const R = (v) => v * k * b.leg; // the leg's thickness; the ankle's is the shoe's
  const A = (v) => v * k * (1 - (1 - b.leg) * 0.5);
  const th = side > 0 ? BONE.thighHit : BONE.thighOff;
  const sh = side > 0 ? BONE.shinHit : BONE.shinOff;
  const ft = side > 0 ? BONE.footHit : BONE.footOff;
  const skin = colors.skin;
  const shorts = colors.shorts;
  const sock = colors.socks;
  const fitted = b.wear !== 'shorts'; // (the short shorts under a skirt)
  // thigh with the shorts leg (its stripe crisp: a pair of angles at each edge)
  const v0 = B.count;
  const round = (fitted ? [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330] : [0, 26, 52, 78, 104, 132, 160 - 1e-6, 160 + 1e-6, 180, 200 - 1e-6, 200 + 1e-6, 228, 256, 282, 308, 334]).map((a) => deg(side > 0 ? a : a + 180));
  // The shorts' leg hangs (venue pass 5: it was a rigid tube): cut wider
  // toward the hem, longer, in soft creases that fall from the hip and open
  // out at the hem, a double seam, and the thigh in its own shade inside.
  const hemY = b.woman ? 0.2 : 0.238;
  const edge = fitted ? 0.285 : hemY; // (a skirt's hem is lower)
  const crease = (y, t) => smoothstep(0.05, hemY, y) * (0.62 * Math.sin(4 * t + 0.6 * side + 5 * y) + 0.38 * Math.sin(7 * t + 1.9 + 9 * y));
  const cloth = (c) => c === shorts || c === colors.shortsBand || c === colors.shortsInner;
  const H = (v) => S(v) * (b.woman ? 0.95 : 1) * (b.leg > 1 ? b.leg : 1 - (1 - b.leg) * 0.6);
  const rings = fitted
    ? [
        // (inside the skirt all the way: a wider pair came through it in specks)
        [S(0.03), S(SKIRT.r0), shorts],
        [S(0.13), S(SKIRT.r1), shorts],
        [S(0.215), R(SKIRT.r2), shorts, 1, 1.04],
        [S(0.2155), R(SKIRT.r2 - 0.0015), skin, 1, 1.06],
      ]
    : [
        [S(0.03), S(SHORTS[1]) * b.hip, shorts],
        [S(0.09), H(SHORTS[2]), shorts],
        [S(0.15), H(0.1015), shorts, 1, 1.03],
        [S(hemY - 0.0198 - EDGE), H(0.098), shorts, 1, 1.05],
        [S(hemY - 0.0198), H(0.098), colors.shortsBand, 1, 1.05],
        [S(hemY), H(0.0965), colors.shortsBand, 1, 1.05],
        [S(hemY + EDGE), H(0.0965), colors.shortsInner, 1, 1.05],
        [S(hemY - 0.02), H(0.083), colors.shortsInner, 1, 1.06],
        [S(hemY - 0.0195), R(0.0815), skin, 1, 1.06],
      ];
  const shade = new THREE.Color();
  const form = muscleForm(th, side, 0.24, 0.415);
  capsule(
    B,
    th,
    DIM.thigh,
    S(fitted ? SKIRT.cap : SHORTS[0]),
    R(0.056),
    [
      ...rings,
      // (the thigh's front muscles end in a fuller part above the knee's inside)
      [S(0.3), R(0.0745), skin, 1, 1.07, S(0.002)],
      [S(0.36), R(0.067), skin, 1.02, 1.04, S(0.002)],
      [S(0.405), R(0.0592), skin],
    ],
    skin,
    round,
    3,
    {
      color0: shorts,
      cap0: 1,
      rRef: R(0.065),
      matOf: (c) => (c === skin ? MAT.skin : MAT.fabric),
      // the side stripe down the outside of each leg; the creases' shade, and
      // the hem's on the thigh under it
      colorFn: (R0, t) => {
        const y = R0.y / k;
        const c = R0.color;
        if (!cloth(c)) return y < edge + 0.06 ? shade.copy(c).multiplyScalar(1 - 0.34 * smoothstep(edge + 0.05, edge - 0.02, y)).clone() : c;
        const base = !fitted && c === shorts && Math.cos(t) * side < -Math.cos(deg(20)) ? colors.shortsStripe : c;
        return fitted ? base : shade.copy(base).multiplyScalar((1 + 0.36 * crease(y, t)) * (1 - HEM_SHADE * smoothstep(0.095, 0.035, y))).clone();
      },
      warp: (p, R0) => {
        if (fitted || (R0.color !== shorts && R0.color !== colors.shortsBand && R0.color !== colors.shortsInner)) return cloth(R0.color) ? p : form(p);
        const f = 1 + 0.052 * crease(p.y / k, Math.atan2(p.z, p.x));
        p.x *= f;
        p.z *= f;
        return p;
      },
    },
  );
  smoothPairs(B, v0 + 1, B.count, round.length, 0.003);
  // The shorts are one garment: near the fork the legs' inner sides are lit as
  // the seat between them is, and there is no seam to see.
  if (!fitted)
    for (let v = v0; v < B.count; v++) {
      const y = B.pos[v * 3 + 1] / k;
      const inw = B.nrm[v * 3] * side;
      if (inw <= 0 || y > 0.2) continue;
      const nx = B.nrm[v * 3] * (1 - 0.8 * (1 - smoothstep(0.1, 0.2, y)));
      const l = Math.hypot(nx, B.nrm[v * 3 + 1], B.nrm[v * 3 + 2]) || 1;
      B.nrm[v * 3] = nx / l;
      B.nrm[v * 3 + 1] /= l;
      B.nrm[v * 3 + 2] /= l;
    }
  // shin: calf bulge at the back, sock at the ankle
  capsule(
    B,
    sh,
    DIM.shin,
    R(0.056),
    A(0.034),
    [
      // (last character pass: a calf with a high, full belly that narrows
      // into the tendon; a crew sock with a turned, striped cuff)
      [S(0.03), R(0.0555), skin, 0.99, 1.03, S(-0.002)],
      [S(0.068), R(0.0585), skin, 1, 1.13, S(-0.012)],
      [S(0.112), R(0.0605), skin, 1.02, 1.19, S(-0.0195)],
      [S(0.155), R(0.0572), skin, 1.02, 1.16, S(-0.0185)],
      [S(0.2), R(0.0478), skin, 1.01, 1.09, S(-0.0115)],
      [S(0.245), A(0.0405), skin, 1, 1.03, S(-0.005)],
      [S(0.288), A(0.0368), skin],
      [S(0.2885), A(0.0398), sock],
      [S(0.292), A(0.0418), sock],
      [S(0.299 - EDGE), A(0.0418), sock],
      [S(0.299), A(0.0418), colors.sockStripe],
      [S(0.307 - EDGE), A(0.0416), colors.sockStripe],
      [S(0.307), A(0.0416), sock],
      [S(0.321), A(0.0396), sock],
      [S(0.3215), A(0.0372), colors.sockShade],
      [S(0.33), A(0.0368), sock],
    ],
    skin,
    12,
    3,
    { color1: sock, rRef: R(0.065), tone: 0.12, matOf: (c) => (c === skin ? MAT.skin : MAT.knit), warp: muscleForm(sh, side, 0.05, 0.27) },
  );
  shoe(B, ft, S, colors);
}

// The shoe (last character pass: the accents were airbrushed smears on one
// smooth shape): a boxy sole (an outsole, a pale midsole and the accent's line,
// crisp round its side), and the upper: a coloured panel over the midfoot, a
// heel tab, a lined opening, a tongue with laces across it.
const SHOE = [
  // [z, halfWidth, top]
  [-0.075, 0, 0.0],
  [-0.072, 0.025, 0.006],
  [-0.06, 0.039, 0.032],
  [-0.035, 0.044, 0.042],
  [0.0, 0.0445, 0.036],
  [0.05, 0.048, 0.01],
  [0.1, 0.0525, -0.018],
  [0.15, 0.0515, -0.034],
  [0.185, 0.045, -0.042],
  [0.202, 0.036, -0.048],
  [0.212, 0.022, -0.054],
  [0.2155, 0, -0.06],
];
const SHOE_E = 2.6; // its section's superellipse
const deg = (a) => (a * Math.PI) / 180;
function shoe(B, bone, S, colors) {
  const ground = -DIM.ankleHeight;
  const { shoes, sole, shoeAccent: accent, shoeTongue: tongue, shoeLace: lace, midsole } = colors;
  // --- the sole, lathed along the foot (its y is the foot's z): the angles
  // that put its side's colour edges at their heights (-1 the ground .. 1)
  const E = 5;
  const at = (h) => Math.sign(h) * Math.asin(Math.pow(Math.abs(h), E / 2));
  const h1 = 0.12; // outsole | midsole
  const h2 = 0.66; // midsole | the line
  const d = 0.0008;
  const wall = [at(-0.92), at(h1) - d, at(h1) + d, at(h2) - d, at(h2) + d, at(0.92)];
  const angles = [...wall.slice(2), ...wall.map((a) => Math.PI - a).reverse(), ...wall.slice(0, 2).map((a) => a + Math.PI * 2)];
  const soleRings = SHOE.map(([z, w], i) => {
    const pole = i === 0 || i === SHOE.length - 1;
    const toe = smoothstep(0.15, 0.215, z) * S(0.009); // toe spring
    const g = ground + toe;
    const t = ground + S(0.022) + toe * 0.5;
    return { y: S(z + (i === 0 ? -0.002 : pole ? 0.002 : 0)), rx: pole ? 0 : S(w + 0.0022), rz: pole ? 0 : (t - g) / 2, zc: (t + g) / 2, color: midsole };
  });
  const v0 = B.count;
  B.m = MAT.sole;
  lathe(B, soleRings, angles, (p) => new THREE.Vector3(p.x, p.z, p.y), () => [[bone], [1]], E, (R, th) => {
    const h = Math.sign(Math.sin(th)) * Math.pow(Math.abs(Math.sin(th)), 2 / E);
    return h < h1 ? sole : h > h2 ? accent : midsole;
  });
  // --- the upper: a point at z along the foot, angle th round it (90 deg the
  // top), `lift` m proud
  const upper = (z, th, lift, out) => {
    let i = 0;
    while (i < SHOE.length - 2 && SHOE[i + 1][0] < z) i++;
    const u = Math.max(0, Math.min(1, (z - SHOE[i][0]) / (SHOE[i + 1][0] - SHOE[i][0])));
    const w = SHOE[i][1] + (SHOE[i + 1][1] - SHOE[i][1]) * u;
    const top = S(SHOE[i][2] + (SHOE[i + 1][2] - SHOE[i][2]) * u);
    const g = ground + S(0.014);
    const c = Math.cos(th);
    const sn = Math.sin(th);
    // (below its widest it goes straight down into the sole, no tuck under it)
    if (sn < -0.01) return out.set(S(w) * 0.945 * Math.sign(c), g, S(z));
    return out.set((S(w) + lift) * Math.sign(c) * Math.pow(Math.abs(c), 2 / SHOE_E), (top + g) / 2 + ((top - g) / 2 + lift) * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / SHOE_E), S(z));
  };
  const T1 = deg(54); // the tongue's edge
  const ths = [0, 20, 38].map(deg);
  const half = [...ths, T1 - EDGE, T1 + EDGE];
  const round = [...half, Math.PI / 2, ...half.map((a) => Math.PI - a).reverse(), deg(218), deg(322)];
  const e = 0.0006;
  // [z, colours of the sides, of the top]
  const zs = [
    [-0.075, accent, accent],
    [-0.072, accent, accent],
    [-0.05 - e, accent, accent],
    [-0.05 + e, shoes, tongue],
    [-0.022 - e, shoes, tongue],
    [-0.022 + e, accent, tongue],
    [0.046 - e, accent, tongue],
    [0.046 + e, shoes, tongue],
    [0.096 - e, shoes, tongue],
    [0.096 + e, shoes, shoes],
    [0.15, shoes, shoes],
    [0.185, shoes, shoes],
    [0.202, shoes, shoes],
    [0.212, shoes, shoes],
    [0.2155, shoes, shoes],
  ];
  const p = new THREE.Vector3();
  const col = new THREE.Color();
  B.m = MAT.shoe;
  const u0 = B.count;
  surface(
    B,
    bone,
    round.length,
    zs.length,
    (i, j) => {
      const [z, sides, top] = zs[j];
      const th = round[i];
      upper(z, th, 0, p);
      // (the panel's edges lean forward toward the laces)
      const lean = 0.32 * smoothstep(-0.055, -0.022, z) * smoothstep(0.1, 0.046, z);
      if (lean > 0) upper(z + lean * (p.y / S(1) + 0.03), th, 0, p);
      const onTop = Math.abs(th - Math.PI / 2) < Math.PI / 2 - T1;
      // (a seam's shade low down and round the toe cap)
      const f = 0.9 + 0.1 * smoothstep(-0.07, -0.02, p.y / S(1));
      return { p: p.clone(), c: col.copy(onTop ? top : sides).multiplyScalar(f).clone() };
    },
    { poles: [true, true] },
  );
  // (outward whichever way it was laid)
  smoothPairs(B, u0, B.count, round.length, 0.0022);
  let out = 0;
  for (let v = u0; v < B.count; v++) out += B.nrm[v * 3] * B.pos[v * 3];
  if (out < 0) flipFrom(B, u0);
  // (its foot is inside the sole: the wall is lit as a wall down to the seam)
  for (let v = u0; v < B.count; v++) {
    const a = v * 3;
    const l = Math.hypot(B.nrm[a], B.nrm[a + 2]);
    if (B.nrm[a + 1] >= 0 || l < 0.05) continue;
    B.nrm[a] /= l;
    B.nrm[a + 1] = 0;
    B.nrm[a + 2] /= l;
  }
  // the tongue's end, standing up in front of the sock (further back it came
  // through the sock's front with the toes pointed), and the laces
  ellipsoid(B, bone, [0, S(0.028), S(0.036)], S(0.021), S(0.015), S(0.0085), tongue, 8, 4);
  for (let n = 0; n < 5; n++) {
    const z = 0.016 + n * 0.0165;
    const l0 = B.count;
    surface(
      B,
      bone,
      5,
      2,
      (i, j) => {
        const a = (i / 4) * 2 - 1;
        upper(z + (j ? 0.0036 : -0.0036) + 0.0022 * (n & 1 ? a : -a), Math.PI / 2 - a * (Math.PI / 2 - T1) * 1.12, S(0.0022), p);
        return { p: p.clone(), c: lace };
      },
      { wrap: false },
    );
    if (B.nrm[l0 * 3 + 1] < 0) flipFrom(B, l0);
  }
  // (the sole's axis swap mirrored its winding)
  flipRange(B, v0, u0);
  B.m = MAT.fabric;
}

// A colour edge is a pair of vertices all but in one place, each with the
// normal of its own side: the light would draw the edge as a crease too.
// Within eps m of the next one round (v + 1) or along (v + n), they share one.
function smoothPairs(B, from, to, n, eps) {
  const P = B.pos;
  const N = B.nrm;
  for (const d of [1, n])
    for (let v = from; v + d < to; v++) {
      const a = v * 3;
      const b = (v + d) * 3;
      if (Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]) > eps) continue;
      const x = N[a] + N[b];
      const y = N[a + 1] + N[b + 1];
      const z = N[a + 2] + N[b + 2];
      const l = Math.hypot(x, y, z);
      if (l < 1) continue;
      N[a] = N[b] = x / l;
      N[a + 1] = N[b + 1] = y / l;
      N[a + 2] = N[b + 2] = z / l;
    }
}

// flipFrom for the vertices [from, to) only
function flipRange(B, from, to) {
  const I = B.idx;
  for (let t = 0; t < I.length; t += 3)
    if (I[t] >= from && I[t] < to) {
      const x = I[t + 1];
      I[t + 1] = I[t + 2];
      I[t + 2] = x;
    }
  for (let i = from * 3; i < to * 3; i++) B.nrm[i] = -B.nrm[i];
}

// The flanks' colour: the shorts' with a little of the shirt. Dark shorts' own
// colour read as a hole between arm and shirt in the shade: a dark one is
// lifted to PANEL_LUM (a mid tone, still under half the shirt's).
const PANEL_LUM = 0.078;
function flankColor(shorts, shirt, lum) {
  const light = lum(shorts) > lum(shirt);
  const c = shorts.lerp(shirt, light ? 0.08 : 0.2);
  const want = Math.min(PANEL_LUM, 0.45 * lum(shirt));
  return !light && lum(c) < want ? c.multiplyScalar(want / lum(c)) : c;
}

// A palm or a nail: the same skin, a little paler (a fixed step toward a pale
// one turned a dark player's hand white).
function paler(skin, t) {
  const l = 0.2126 * skin.r + 0.7152 * skin.g + 0.0722 * skin.b;
  return skin.lerp(new THREE.Color(0xf3d2bd), t * Math.min(1, 0.35 + 1.6 * l));
}

function resolveColors(colors = {}) {
  const c = { ...DEFAULT_COLORS, ...colors };
  const col = (v) => new THREE.Color(v);
  const shirt = col(c.shirt);
  const lum = (x) => 0.2126 * x.r + 0.7152 * x.g + 0.0722 * x.b;
  // trim (collar, sleeve hems): a lighter or darker shade of the shirt
  const trim = c.trim !== undefined ? col(c.trim) : lum(shirt) > 0.55 ? shirt.clone().multiplyScalar(0.78) : shirt.clone().lerp(new THREE.Color(0xffffff), 0.55);
  return {
    shirt,
    trim,
    shirtInner: shirt.clone().multiplyScalar(0.55),
    shortsInner: col(c.shorts).multiplyScalar(0.55),
    shorts: col(c.shorts),
    shortsBand: col(c.shortsBand ?? c.shorts).multiplyScalar(0.82),
    // side panels / shorts stripe / sock stripe: the shirt and trim colours
    // (the second kit colour down the flanks; when it is all but the shirt's, a shade of it)
    shirtPanel: Math.abs(lum(col(c.shorts)) - lum(shirt)) > 0.05 ? flankColor(col(c.shorts), shirt, lum) : shirt.clone().multiplyScalar(lum(shirt) > 0.55 ? 0.72 : 0.6),
    shortsStripe: col(c.shortsStripe ?? c.shirt).lerp(col(c.shorts), 0.15),
    sockStripe: col(c.sockStripe ?? c.shirt),
    sockShade: col(c.socks ?? 0xf6f6f6).multiplyScalar(0.7),
    skin: col(c.skin),
    hair: col(c.hair),
    cap: col(c.cap ?? c.shirt),
    headband: col(c.headband ?? c.cap ?? c.shirt),
    eyes: c.eyes,
    look: lookFor(colors),
    build: buildOf(colors),
    capBrim: col(c.capBrim ?? c.cap ?? c.shirt).multiplyScalar(0.85),
    // (a light cap carries the shirt's colour as its logo)
    capLogo: lum(col(c.cap ?? c.shirt)) > 0.55 ? (c.cap !== undefined && c.cap !== c.shirt ? shirt.clone() : col(c.cap ?? c.shirt).multiplyScalar(0.4)) : col(c.cap ?? c.shirt).lerp(col(0xffffff), 0.7),
    wristband: col(c.wristband ?? c.shirt),
    // the chest logo: white on a dark or saturated shirt, dark on a light one
    logo: col(c.logo ?? (lum(shirt) > 0.6 ? 0x1c2230 : 0xf4f4f0)),
    palm: paler(col(c.skin), 0.24),
    knuckle: warm(col(c.skin), 0.75),
    nail: paler(col(c.skin), 0.26),
    socks: col(c.socks ?? 0xf6f6f6),
    shoes: col(c.shoes),
    sole: col(c.sole ?? 0x2a2a30),
    shoeAccent: col(c.shoeAccent ?? c.shirt),
    // (white shoes: a grey tongue under white laces; dark ones the other way round)
    shoeTongue: lum(col(c.shoes)) > 0.3 ? col(c.shoes).multiplyScalar(0.42) : col(c.shoes).lerp(new THREE.Color(0xffffff), 0.14),
    shoeLace: new THREE.Color(0xf4f4f2),
    midsole: new THREE.Color(0xe9e7e1),
    racket: col(c.racket),
  };
}

// Bind (rest) transforms: torso bones sit at their rest heights; every other
// bone's geometry is authored in its own frame (identity bind).
function restMatrix(bone) {
  const m = new THREE.Matrix4();
  const y0 = DIM.pelvisHeight;
  if (bone === BONE.pelvis) m.makeTranslation(0, y0, 0);
  else if (bone === BONE.spine) m.makeTranslation(0, y0 + DIM.pelvisToSpine, 0);
  else if (bone === BONE.chest || bone === BONE.belly) m.makeTranslation(0, y0 + DIM.pelvisToSpine + DIM.spineToChest, 0);
  else if (bone === BONE.waist) m.makeTranslation(0, y0 + DIM.pelvisToSpine, 0);
  return m;
}

// Baked occlusion (round 8): the inner faces of the upper arms and the
// thighs, where they hang next to the torso and each other, darkened to
// OCCLUSION.inner at the joint, fading out down the limb (by OCCLUSION.arm /
// OCCLUSION.thigh m from the joint) and round to the outer faces. In the
// vertex colours (no attribute, no shader). The limbs are authored in their
// bones' frames: y down the limb, x across the body (the hitting side's
// inner side is +x, the other's -x, in both hands' meshes).
export const OCCLUSION = Object.freeze({ inner: 0.8, arm: 0.32, thigh: 0.36 });
// The factor for a vertex of `bone` at `y` m down it with its normal's x `nx` (bone frame).
export function limbOcclusionAt(bone, y, nx) {
  const arm = bone === BONE.upperArmHit || bone === BONE.upperArmOff;
  const thigh = bone === BONE.thighHit || bone === BONE.thighOff;
  if (!arm && !thigh) return 1;
  const side = bone === BONE.upperArmHit || bone === BONE.thighHit ? 1 : -1;
  const inward = nx * side;
  if (inward <= 0) return 1;
  const len = arm ? OCCLUSION.arm : OCCLUSION.thigh;
  const along = 1 - smoothstep(len * 0.45, len, y);
  return 1 - (1 - OCCLUSION.inner) * inward * along;
}
function limbOcclusion(B) {
  const P = B.pos;
  const Nn = B.nrm;
  const C = B.col;
  const SI = B.si;
  for (let v = 0; v < B.count; v++) {
    const k = limbOcclusionAt(SI[v * 4], P[v * 3 + 1], Nn[v * 3]);
    if (k === 1) continue;
    C[v * 3] *= k;
    C[v * 3 + 1] *= k;
    C[v * 3 + 2] *= k;
  }
}

// Skin is not one colour (last character pass: evenly tinted, the limbs read
// as plastic). Warmer where the blood is near (elbows, knees, knuckles, the
// throat), paler where the sun does not get (inside the arms, the back of the
// knee), and a slow, faint mottle; in the vertex colours, over any skin tone.
function warm(c, w) {
  c.r *= 1 + 0.05 * w;
  c.g *= 1 - 0.17 * w;
  c.b *= 1 - 0.2 * w;
  return c;
}
const PALE = [0.1, 0.13, 0.17]; // added share at full
const KNEE = 0.4; // the knee's warmth (an elbow's is 0.7)
// [warm, pale] of a skin vertex at (x, y, z) in its limb's frame (+z: a leg's
// front; an upper arm's biceps, a forearm's palm side)
function skinToneAt(bone, x, y, z, out) {
  let w = 0;
  let q = 0;
  // (at a joint the two bones' tones are the same all round: their surfaces
  // cross there, turned against each other)
  let joint = 0;
  let warmth = 0.7;
  if (bone === BONE.upperArmHit || bone === BONE.upperArmOff) {
    joint = smoothstep(DIM.upperArm - 0.06, DIM.upperArm - 0.02, y);
    q = 0.8 * smoothstep(-0.005, 0.035, z);
  } else if (bone === BONE.forearmHit || bone === BONE.forearmOff) {
    joint = smoothstep(0.06, 0.02, y);
    q = 0.8 * smoothstep(-0.005, 0.03, z) - 0.35 * smoothstep(0.005, -0.03, z);
  } else if (bone === BONE.thighHit || bone === BONE.thighOff) {
    joint = smoothstep(DIM.thigh - 0.16, DIM.thigh - 0.045, y);
    warmth = KNEE;
    q = 0.4 * smoothstep(0, -0.05, z);
  } else if (bone === BONE.shinHit || bone === BONE.shinOff) {
    joint = smoothstep(0.16, 0.034, y);
    warmth = KNEE;
    q = 0.45 * smoothstep(0.02, 0.05, z) * bell((y - 0.19) / 0.13);
  } else if (bone === BONE.neck) w = 0.3 * smoothstep(0.02, 0.05, z);
  const m = Math.sin(31 * y + 23 * x + bone) * Math.sin(27 * z - 19 * y + 2 * bone) + 0.5 * Math.sin(71 * y - 47 * z);
  out[0] = (w + 0.2 * m) * (1 - joint) + warmth * joint;
  out[1] = q * (1 - joint);
}
// The thigh's and the shin's caps cross at the knee in a jagged line, as two
// spheres of flat facets do: with one colour (skinToneAt) and the joint's own
// radial normals on both, the light does not draw it.
// (blind audit: "a hard ring at the elbow": the arm's two bones the same.)
function jointNormals(B) {
  const P = B.pos;
  const N = B.nrm;
  for (let v = 0; v < B.count; v++) {
    const bone = B.si[v * 4];
    const thigh = bone === BONE.thighHit || bone === BONE.thighOff;
    const upper = bone === BONE.upperArmHit || bone === BONE.upperArmOff;
    const arm = upper || bone === BONE.forearmHit || bone === BONE.forearmOff;
    if (!thigh && !arm && bone !== BONE.shinHit && bone !== BONE.shinOff) continue;
    const a = v * 3;
    const y = P[a + 1] - (thigh ? DIM.thigh : upper ? DIM.upperArm : 0);
    const d = Math.hypot(P[a], y, P[a + 2]);
    if (d < 1e-6) continue;
    const u = arm ? 1 - smoothstep(0.046, 0.075, d) : smoothstep(0.08, 0.062, d);
    if (u === 0) continue;
    const x1 = N[a] * (1 - u) + (P[a] / d) * u;
    const y1 = N[a + 1] * (1 - u) + (y / d) * u;
    const z1 = N[a + 2] * (1 - u) + (P[a + 2] / d) * u;
    const l = Math.hypot(x1, y1, z1);
    N[a] = x1 / l;
    N[a + 1] = y1 / l;
    N[a + 2] = z1 / l;
  }
}
// The muscles, as shade (fourth blind audit: the limbs were smooth tubes): the
// grooves between them a little darker, their bellies and the bones under the
// skin a little lighter. a: the angle round the limb from its front (a leg's
// shin side, an arm's biceps or palm side), + outward; y down it (m at 1.85).
const hump = (x, at, w) => bell((x - at) / w);
// (as linear light: 0.7 of it is a step of 15 % on the screen)
const MUSCLE = { dark: 2.3, light: 1.7, depth: 0.2 };
export function muscleShade(bone, y, a) {
  // (nothing at the elbow and the knee themselves, where two bones' surfaces cross)
  const upper = bone === BONE.upperArmHit || bone === BONE.upperArmOff;
  const fore = bone === BONE.forearmHit || bone === BONE.forearmOff;
  const w = upper ? smoothstep(DIM.upperArm / (DIM.pelvisHeight / 0.995) - 0.012, DIM.upperArm / (DIM.pelvisHeight / 0.995) - 0.045, y) : fore ? smoothstep(0.012, 0.045, y) : 1;
  const f = (muscleAt(bone, y, a) - 1) * w;
  return 1 + f * (f < 0 ? MUSCLE.dark : MUSCLE.light);
}
// ... and as shape: a skin vertex of a limb's lathe moved in or out with it
// (y0..y1, clear of the joints, where two bones' surfaces meet; side +1 the hitting one's)
function muscleForm(bone, side, y0, y1) {
  const k = DIM.pelvisHeight / 0.995;
  return (p) => {
    const y = p.y / k;
    const w = smoothstep(y0, y0 + 0.03, y) * smoothstep(y1, y1 - 0.03, y);
    if (w === 0) return p;
    const f = 1 + MUSCLE.depth * w * (muscleShade(bone, y, Math.atan2(-p.x * side, p.z)) - 1);
    p.x *= f;
    p.z *= f;
    return p;
  };
}
function muscleAt(bone, y, a) {
  const o = Math.abs(a);
  if (bone === BONE.thighHit || bone === BONE.thighOff) {
    let f = 1 + 0.09 * hump(o, 0.62, 0.5) * hump(y, 0.34, 0.08); // the two heads over the knee
    f -= 0.13 * hump(o, 0, 0.4) * hump(y, 0.375, 0.05); // the tendon between them
    f -= 0.15 * hump(o, 1.5, 0.5) * smoothstep(0.2, 0.28, y) * smoothstep(0.42, 0.36, y); // front from back
    f -= 0.2 * hump(o, Math.PI, 0.7) * hump(y, 0.425, 0.07); // the hollow of the knee
    return f;
  }
  if (bone === BONE.shinHit || bone === BONE.shinOff) {
    let f = 1 + 0.07 * hump(o, 0, 0.7) * smoothstep(0.03, 0.0, y); // the kneecap
    f -= 0.2 * hump(o, 0.45, 0.75) * hump(y, 0.052, 0.034); // ... and what is under it
    f += 0.09 * hump(a, -0.2, 0.55) * smoothstep(0.06, 0.1, y) * smoothstep(0.27, 0.2, y); // the shin bone
    f -= 0.17 * hump(o, 1.35, 0.55) * hump(y, 0.135, 0.1); // shin from calf
    f -= 0.16 * hump(o, Math.PI, 0.55) * hump(y, 0.175, 0.07); // the calf's two heads
    f -= 0.12 * smoothstep(1.7, 2.4, o) * hump(y, 0.23, 0.06); // under them
    f -= 0.18 * hump(o, Math.PI, 0.8) * smoothstep(0.05, 0.02, y); // the hollow of the knee
    return f;
  }
  if (bone === BONE.upperArmHit || bone === BONE.upperArmOff) {
    let f = 1 - 0.3 * smoothstep(0.16, 0.13, y); // under the sleeve
    f += 0.07 * hump(o, 0, 0.8) * hump(y, 0.19, 0.06);
    f -= 0.2 * hump(o, 1.5, 0.55) * hump(y, 0.21, 0.08); // biceps from triceps
    f -= 0.14 * hump(o, 0, 0.8) * hump(y, 0.28, 0.035); // the crook
    f -= 0.1 * hump(o, Math.PI, 0.6) * hump(y, 0.245, 0.05);
    return f;
  }
  if (bone === BONE.forearmHit || bone === BONE.forearmOff) {
    let f = 1 + 0.06 * hump(o, 0.9, 0.7) * hump(y, 0.065, 0.05);
    f -= 0.14 * hump(o, 0, 0.6) * hump(y, 0.025, 0.03);
    f -= 0.16 * hump(o, 1.75, 0.6) * hump(y, 0.1, 0.09);
    f -= 0.1 * hump(o, 0, 0.5) * hump(y, 0.13, 0.07);
    return f;
  }
  return 1;
}
function skinTones(B) {
  const k = DIM.pelvisHeight / 0.995;
  const P = B.pos;
  const C = B.col;
  const M = B.mat;
  const t = [0, 0];
  const c = { r: 0, g: 0, b: 0 };
  for (let v = 0; v < B.count; v++) {
    const bone = B.si[v * 4];
    if (M[v * 4 + 1] !== MAT.skin[1] || M[v * 4 + 2] !== MAT.skin[2] || bone === BONE.head) continue;
    skinToneAt(bone, P[v * 3], P[v * 3 + 1], P[v * 3 + 2], t);
    c.r = C[v * 3] * (1 + PALE[0] * t[1]);
    c.g = C[v * 3 + 1] * (1 + PALE[1] * t[1]);
    c.b = C[v * 3 + 2] * (1 + PALE[2] * t[1]);
    warm(c, t[0]);
    const x = P[v * 3];
    const m = muscleShade(bone, P[v * 3 + 1] / k, Math.atan2(bone === BONE.thighHit || bone === BONE.shinHit || bone === BONE.upperArmHit || bone === BONE.forearmHit ? -x : x, P[v * 3 + 2]));
    c.r *= m;
    c.g *= m;
    c.b *= m;
    C[v * 3] = c.r;
    C[v * 3 + 1] = c.g;
    C[v * 3 + 2] = c.b;
    // (blind audit: "like mannequins": one even shine) ... and the shine: sweat on the outer forearm, over the shoulder,
    // down the shin and on the knee, less where the skin folds; tighter where there is more of it
    const o = Math.max(-1, Math.min(1, B.nrm[v * 3 + 2]));
    const shin = bone === BONE.shinHit || bone === BONE.shinOff;
    const s = 1 + 1.1 * (shin ? Math.max(0, o) : 0.55 * Math.max(0, -o)) + 0.5 * Math.sin(43 * P[v * 3 + 1] + 31 * x) * Math.sin(37 * P[v * 3 + 2] - 29 * P[v * 3 + 1] + bone) - 0.4 * t[1];
    M[v * 4 + 2] = MAT.skin[2] * Math.max(0.35, s);
    M[v * 4 + 3] = MAT.skin[3] + 0.09 * Math.max(0, s - 1);
  }
}

// sun: the player's line of shade (sunLine.js), a uniform of the body's and the racket's materials
export function buildBody(colorsIn, sun = sunLine()) {
  const colors = resolveColors(colorsIn);
  const B = new Builder();
  B.m = MAT.fabric;
  const trunk = torso(B, colors);
  const hd = head(B, colors);
  arm(B, 1, colors, trunk);
  arm(B, -1, colors, trunk);
  // (where the clothes are in the buffers: test/kitFit.test.js)
  const parts = { torso: [trunk.from, trunk.to], skirt: trunk.skirt, hem: trunk.hem, legs: [B.count] };
  leg(B, 1, colors);
  parts.legs.push(B.count);
  leg(B, -1, colors);
  parts.legs.push(B.count);
  limbOcclusion(B);
  skinTones(B);
  jointNormals(B);
  B.m = MAT.skin;
  // hands last: each a contiguous vertex range, built in every pose
  const hands = [];
  for (const side of [1, -1]) {
    const from = B.count;
    hand(B, side, 'grip', colors);
    const to = B.count;
    const shapes = {};
    for (const pose of HAND_POSES) {
      const T = new Builder();
      hand(T, side, pose, colors);
      if (T.count !== to - from) throw new Error('hand pose topology mismatch');
      shapes[pose] = { pos: new Float32Array(T.pos), nrm: new Float32Array(T.nrm) };
    }
    hands.push({ side, from, to, shapes });
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(B.si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(B.sw, 4));
  // the shading class per vertex (meshKit.js MAT), 4 bytes: charShade.js addBodySkin
  g.setAttribute('aTvr', new THREE.Uint8BufferAttribute(B.mat.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)), 4, true));
  g.setAttribute('aHair', new THREE.Float32BufferAttribute(B.hair, 4)); // (HAIR_GLSL)
  g.setIndex(B.idx);

  const bones = [];
  const inverses = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    const b = new THREE.Bone();
    b.name = Object.keys(BONE).find((k) => BONE[k] === i);
    bones.push(b);
    inverses.push(restMatrix(i).invert());
  }
  // (polish pass 2) the ponytail's bone (TAIL_BONE; at the head's when no
  // tail: bound but never weighted)
  const tail = new THREE.Bone();
  tail.name = 'tail';
  bones.push(tail);
  const tailPivot = hd.tailPivot ? hd.tailPivot.clone() : new THREE.Vector3();
  inverses.push(new THREE.Matrix4().makeTranslation(-tailPivot.x, -tailPivot.y, -tailPivot.z));
  // the sleeves' helpers (sleeveMesh.js SLEEVE_BONE), resting at the joints
  const J = new THREE.Vector3();
  for (const [name, side] of [['sleeveHitHalf', 1], ['sleeveHitFull', 1], ['sleeveOffHalf', -1], ['sleeveOffFull', -1]]) {
    const b = new THREE.Bone();
    b.name = name;
    bones.push(b);
    shoulderRest(side, J, colors.build);
    inverses.push(new THREE.Matrix4().makeTranslation(-J.x, -J.y, -J.z));
  }
  addHemBones(bones, inverses);
  const skeleton = new THREE.Skeleton(bones, inverses);
  // Lambert with the session's shade and the sky rim (round 8, charShade.js),
  // and per vertex a soft terminator, the skin's warmth and a sheen (polish
  // pass 2: charShade.js addBodySkin, the aTvr attribute; same program)
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const hair = { value: colors.hair.clone() };
  material.onBeforeCompile = (shader) => addBodySkin(addCharShade(shader, { rim: true, sun }), hair);
  material.customProgramCacheKey = () => 'tvr-body-shade-2';
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.name = 'playerBody';
  mesh.bindMode = THREE.AttachedBindMode;
  mesh.bind(skeleton, new THREE.Matrix4());
  // generous fixed bounds (serve reach ~2.9 m): never recomputed per frame
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.3, 0.2), 2.3);
  mesh.frustumCulled = true;
  return { mesh, bones, skeleton, material, geometry: g, triangles: B.idx.length / 3, colors, hands, parts, tailPivot: hd.tailPivot ? tailPivot : null };
}

// --- racket -----------------------------------------------------------------
export function buildRacket(colorsIn, sun = sunLine()) {
  const colors = resolveColors(colorsIn);
  const group = new THREE.Group();
  group.name = 'racket';
  const R = RACKET;
  const B = new Builder();
  const frameCol = colors.racket;
  const accent = colors.racket.clone().lerp(new THREE.Color(0xffffff), 0.35);
  const gripCol = new THREE.Color(0xf0f0ea);
  // handle (octagon) + butt cap
  const hl = R?.handle?.length ?? 0.2;
  const hr = R?.handle?.apothem ?? 0.0162;
  const ring = (y, r, col) => ({ y, rx: r, rz: r * 0.92, color: col });
  lathe(
    B,
    [ring(0, 0, gripCol), ring(0.0, hr * 1.12, frameCol), ring(0.01, hr * 1.12, frameCol), ring(0.012, hr, gripCol), ring(hl, hr * 0.98, gripCol), ring(hl + 0.004, hr * 0.8, frameCol), ring(R?.shaft?.y1 ?? 0.246, 0.0105, frameCol), ring((R?.shaft?.y1 ?? 0.246) + 0.002, 0, frameCol)],
    8,
    (p) => p,
    () => [[0], [1]],
    2,
  );
  // throat arms + hoop as one tube path (centre line in the XY plane)
  const hoopA = R?.frame?.hoopA ?? 0.1685;
  const hoopB = R?.frame?.hoopB ?? 0.131;
  const cy = R?.head?.centerY ?? 0.5105;
  const tw = (R?.frame?.width ?? 0.012) / 2 + 0.001;
  const td = (R?.frame?.depth ?? 0.023) / 2;
  const tube = (pts, closed) => {
    const v0 = B.count;
    const i0 = B.idx.length;
    const segs = 6;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const t = new THREE.Vector3();
      if (closed) t.subVectors(pts[(i + 1) % n], pts[(i - 1 + n) % n]);
      else if (i === 0) t.subVectors(pts[1], pts[0]);
      else if (i === n - 1) t.subVectors(pts[n - 1], pts[n - 2]);
      else t.subVectors(pts[i + 1], pts[i - 1]);
      t.normalize();
      const nIn = new THREE.Vector3(-t.y, t.x, 0); // in-plane normal
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const q = p.clone().addScaledVector(nIn, Math.cos(a) * tw).add(new THREE.Vector3(0, 0, Math.sin(a) * td));
        const col = Math.abs(Math.sin(a)) < 0.4 && i % 9 < 2 ? accent : frameCol;
        B.vertex(q, col, [0], [1]);
      }
    }
    const rows = closed ? n : n - 1;
    for (let i = 0; i < rows; i++) {
      const a = v0 + i * segs;
      const b = v0 + ((i + 1) % n) * segs;
      for (let s = 0; s < segs; s++) {
        const s1 = (s + 1) % segs;
        B.tri(a + s, b + s1, b + s);
        B.tri(a + s, a + s1, b + s1);
      }
    }
    B.normals(v0, i0);
  };
  const hoop = [];
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * Math.PI * 2;
    hoop.push(new THREE.Vector3(hoopB * Math.sin(a), cy - hoopA * Math.cos(a), 0));
  }
  tube(hoop, true);
  const th = R?.throat ?? { x0: 0.0045, y0: 0.238, x1: 0.0733, y1: 0.371 };
  for (const sx of [-1, 1]) {
    const arm = [];
    for (let i = 0; i <= 8; i++) {
      const u = i / 8;
      arm.push(new THREE.Vector3(sx * (th.x0 + (th.x1 - th.x0) * Math.pow(u, 0.8)), th.y0 + (th.y1 - th.y0) * u, 0));
    }
    tube(arm, false);
  }
  // bridge across the throat
  tube([new THREE.Vector3(-th.x1 * 0.62, th.y0 + (th.y1 - th.y0) * 0.62, 0), new THREE.Vector3(th.x1 * 0.62, th.y0 + (th.y1 - th.y0) * 0.62, 0)], false);
  // string bed: an alpha-tested grid on an ellipse, unlit. It is part of the
  // frame's mesh (one draw instead of two): aStr = 1 marks its vertices, which
  // take the grid texture and skip the lighting (racketMaterial), so they
  // draw exactly as the old MeshBasicMaterial({color: 0xeeeeee}) did. Both
  // faces are in the geometry (the old string mesh was DoubleSide).
  const nFrame = B.count;
  const ia = R?.head?.innerA ?? 0.1625;
  const ib = R?.head?.innerB ?? 0.125;
  const sg = new THREE.CircleGeometry(1, 40);
  sg.scale(ib, ia, 1);
  sg.translate(0, cy, 0);
  const pa = sg.getAttribute('position');
  const si = sg.index.array;
  const strCol = new THREE.Color(0xeeeeee);
  const sp = new THREE.Vector3();
  for (const nz of [1, -1]) {
    const v0 = B.count;
    for (let i = 0; i < pa.count; i++) {
      B.vertex(sp.fromBufferAttribute(pa, i), strCol, [0], [1]);
      B.nrm[B.nrm.length - 1] = nz;
    }
    for (let k = 0; k < si.length; k += 3) {
      if (nz > 0) B.tri(v0 + si[k], v0 + si[k + 1], v0 + si[k + 2]);
      else B.tri(v0 + si[k], v0 + si[k + 2], v0 + si[k + 1]);
    }
  }
  sg.dispose();
  const n = B.count;
  const uv = new Float32Array(n * 2);
  const str = new Float32Array(n);
  for (let v = nFrame; v < n; v++) {
    // UVs from position so the grid is regular
    uv[v * 2] = (B.pos[v * 3] / ib) * 0.5 + 0.5;
    uv[v * 2 + 1] = ((B.pos[v * 3 + 1] - cy) / ia) * 0.5 + 0.5;
    str[v] = 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aStr', new THREE.BufferAttribute(str, 1));
  g.setIndex(B.idx);
  const mesh = new THREE.Mesh(g, racketMaterial(sun));
  mesh.name = 'racketParts';
  group.add(mesh);
  return group;
}

// The string bed (closing pass: it read as a white dotted paddle at 5-14 m:
// the old 128 px grid texture's mipmapped alpha averaged ~0.56, above the
// cut, so from its third mip down the bed was solid). Now analytic: the
// mains and crosses (RACKET.stringBed) as a periodic box-filtered pulse
// train in the bed's uv (fract + fwidth: the exact share of each pixel a
// string covers, which tends to FAR_STRINGS.width per axis as the cells
// shrink: never a moire, never solid), blended (polish pass 3: the screen
// dither it was cut through read as a checkerboard on the opponent's racket;
// like the net, src/world/net.js, the material is a transparent one, in one
// pass, but it writes depth: the frame is drawn first, opaque, and what the
// strings cover is the opponent, drawn before). When the head is
// under FAR_STRINGS.px[1] pixels across it blends toward a FAR_STRINGS.fill
// see-through fill in the strings' colour (all of it under px[0]): at a
// distance the head reads as its frame around a translucent bed, as on
// broadcast footage; seen along the bed the strings stack up. No texture. (Derivatives outside the branch: uniform
// control flow.) The human's racket (src/racket/racketModel.js) has real
// string geometry and is not affected.
export const FAR_STRINGS = Object.freeze({ width: 0.085, fill: 0.17, px: Object.freeze([32, 64]) });
const FAR_STRINGS_GLSL = /* glsl */ `
vec2 strG = vStrUv * vec2( ${(RACKET?.stringBed?.mains ?? 16).toFixed(1)}, ${(RACKET?.stringBed?.crosses ?? 19).toFixed(1)} );
vec2 strF = max( fwidth( strG ), vec2( 1e-4 ) );
vec2 strUv = fwidth( vStrUv );
float strPx = 1.0 / max( max( strUv.x, strUv.y ), 1e-4 );
vec2 strC = min( ( tvrStrInt( strG + 0.5 * strF ) - tvrStrInt( strG - 0.5 * strF ) ) / strF, vec2( 1.0 ) );
if ( vStr > 0.5 ) {
  float strCov = 1.0 - ( 1.0 - strC.x ) * ( 1.0 - strC.y );
  float strA = mix( ${FAR_STRINGS.fill.toFixed(2)}, strCov, smoothstep( ${FAR_STRINGS.px[0].toFixed(1)}, ${FAR_STRINGS.px[1].toFixed(1)}, strPx ) );
  // (third audit: an even fill was a grey glass plate at 12 m: the same share of the light, but gathered in
  // two strings of five, so there is still a weave to see; box-filtered as well, so even again further off)
  vec2 strH = strG * 0.4;
  vec2 strK = strF * 0.4;
  vec2 strD = min( ( tvrStrInt( strH + 0.5 * strK ) - tvrStrInt( strH - 0.5 * strK ) ) / strK, vec2( 1.0 ) );
  strA += ( 1.0 - ( 1.0 - strD.x ) * ( 1.0 - strD.y ) - 0.16 ) * ( 1.0 - smoothstep( ${FAR_STRINGS.px[0].toFixed(1)}, ${FAR_STRINGS.px[1].toFixed(1)}, strPx ) );
  diffuseColor.rgb *= 0.45; // a neutral grey, the shade of strings against the light
  diffuseColor.a = strA;
}`;
// the integral of the strings' pulse train (width FAR_STRINGS.width, centred on whole cells)
const STR_INT_GLSL = /* glsl */ `
vec2 tvrStrInt( vec2 x ) {
  const float h = ${(FAR_STRINGS.width / 2).toFixed(4)};
  vec2 f = fract( x );
  return floor( x ) * ${FAR_STRINGS.width.toFixed(4)} + clamp( f, 0.0, h ) + max( f - ( 1.0 - h ), 0.0 );
}`;

// The far racket's one material: Lambert with vertex colours for the frame;
// the string vertices (aStr = 1) are the analytic grid above, blended by its
// cover and not lit.
function racketMaterial(sun) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', 'attribute float aStr;\nvarying float vStr;\nvarying vec2 vStrUv;\n#include <common>')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvStr = aStr;\n\tvStrUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', 'varying float vStr;\nvarying vec2 vStrUv;\n#include <common>\n' + STR_INT_GLSL)
      .replace('#include <map_fragment>', FAR_STRINGS_GLSL)
      .replace('#include <opaque_fragment>', 'if ( vStr > 0.5 ) {\n\t\toutgoingLight = diffuseColor.rgb;\n\t\tdiffuseColor.a = 1.0 - pow( 1.0 - diffuseColor.a, 1.0 / max( abs( dot( normalize( vViewPosition ), normal ) ), 0.55 ) );\n\t}\n\t#include <opaque_fragment>');
    addCharShade(shader, { sun });
  };
  mat.customProgramCacheKey = () => 'far-racket-v7';
  return mat;
}

// --- blob shadow ----------------------------------------------------------------
let _shadowTex = null;
function shadowTexture() {
  if (_shadowTex) return _shadowTex;
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (x + 0.5) / N - 0.5;
      const dy = (y + 0.5) / N - 0.5;
      const r = Math.sqrt(dx * dx + dy * dy) * 2;
      const a = Math.max(0, 1 - r);
      const i = (y * N + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
      data[i + 3] = Math.round(255 * Math.pow(a, 1.6));
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  _shadowTex = tex;
  return tex;
}

export function buildShadow() {
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.MeshBasicMaterial({
    map: shadowTexture(),
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    color: 0x000000,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'playerShadow';
  mesh.renderOrder = 1;
  return mesh;
}

export { resolveColors };
