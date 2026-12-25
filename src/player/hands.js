// The player's two hands, built in WebXR GRIP space so they can be posed
// straight from a controller's grip pose, with fingers that follow the
// controller:
//   the racket hand  wrapped round the racket handle; its index finger
//                    follows the trigger and the whole fist tightens a
//                    little with the grip (squeeze) button, never into the
//                    handle
//   the off hand     relaxed-open with nothing pressed; the index finger
//                    follows the analog trigger, the middle, ring and little
//                    fingers the grip button, the thumb a rule (below), up
//                    to a loose fist; it blends into a cup round the ball
//                    while the serve ball is in it and back out as the toss
//                    leaves
// Each hand is ONE mesh (one draw call): a bare hand in a skin tone ending
// in a towelling sweatband, GPU-skinned with 17 bones (below). The skin tone is four colour uniforms: changing it rebuilds
// nothing and uploads nothing.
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
// How a hand is built. A right hand is modelled in a HAND frame (x toward
// the little finger, y from the wrist toward the fingers, z out of the back
// of the hand; origin at the wrist) from real proportions: palm 9.5 cm from
// wrist crease to the middle knuckle and 8 cm across, phalanges from
// anthropometric bone lengths, fingers tapering ~25 % to the tip. Then:
//   - the palm is a loft of rounded cross-sections (heel, hollow, the
//     hypothenar pad), closed at the knuckles;
//   - each finger and the thumb is ONE continuous tube along its joint chain
//     (rounded joints, a knuckle bulge, a waist between joints, a flattened
//     cross-section, a domed fingertip, a nail): no seams between phalanges.
//     The thumb's tube starts wide inside the palm, which makes the thenar;
//   - poses are joint angles found by a contact solver: each joint flexes
//     until the phalanx touches the object (the handle, the ball, the curled
//     index for the thumb of a fist), within real joint limits;
//   - the sweatband is a slim band round the wrist (5.8 x 4.2 cm, 7.7 cm
//     long, tapering 5 % toward the elbow), textured with ribbed towelling
//     and the event emblem; its forearm hem rolls in onto the forearm
//     (round 8: a 13.5 cm cone of skin, widening toward the elbow and fading
//     out in its vertex alpha through a screen dither, so the band no
//     longer ends in an open pipe with a dish of skin inside).
// The hand frame maps to grip space by (x, y, z) -> (z, -y, x) plus a
// per-hand offset (palm on the handle / ball in the fingers); the left hand
// is the right one mirrored in grip x.
//
// Why skinning (and not morph targets). The fingers rotate through up to
// ~200° (summed down a finger) between open and fist, and the cup blend
// starts from whatever pose the buttons hold. Morph targets blend vertex
// POSITIONS linearly, so a phalanx turning by D between two targets shrinks
// by 1 - cos(D/2) half-way: under 2 % needs targets every ~23° of summed
// rotation, i.e. ~9 targets for the index, 9 for the other three, ~5 for
// the thumb, and the cup blend (from any pose) cannot be built from
// independent additive targets at all (open -> cup shrinks a fingertip by
// ~30 % half-way). ~25 targets x 1.9k vertices x position + normal is
// ~1.5 MB of morph texture per hand. Rigid bones keep every phalanx its
// length at any blend, and blending happens in joint-angle space, where the
// contact limits apply exactly. Linear-blend skinning only thins the one
// ring at a joint's crease by cos(dθ/2) for a flex dθ away from the bind
// pose; the off hand is bound in its cup pose, mid-way between open and fist
// (|dθ| <= ~45°: <= 8 % on that ring), the racket hand on the handle (a few
// degrees). Cost per hand: 17 mat4 uniforms (1 KB, a uniform update: no
// texture or buffer upload, unlike three's SkinnedMesh, whose bone texture
// is re-uploaded every frame), two matrix fetches per vertex, ~15 matrix
// products on the CPU per frame, no allocation.
//
// The racket hand's fist hugs a handle of radius GRIP_HANDLE_RADIUS along Z:
// every finger stays tangent to (never deep inside) it at any trigger /
// squeeze. It is posed from the RACKET's pose, not the controller's, with
// gripHandMount(), so it stays on the handle whatever the alignment trims
// are (see there).
//
// Budget per hand: 1 draw call, < 4.5k triangles (round 8: finer palm and fingers, the forearm); one shared 256 x 128
// sweatband texture (skin samples its white corner); vertex colours carry
// paint WEIGHTS (palm, nail, shade), the tone comes from uniforms;
// MeshStandardMaterial lit by the scene's hemisphere + sun like the racket.
// Built once per hand change, never per frame.
import * as THREE from 'three';
import { BALL } from '../core/constants.js';
import { RACKET } from '../racket/racketSpec.js';
import { paintEmblem } from '../world/branding.js';
import { addCharShade } from '../character/charShade.js';
import { NEAR_LIT_PARS, NEAR_LIT_SHADE, NEAR_LIT_OUT } from '../character/nearLit.js';

// Palm normal in grip space: -X for the right hand, +X for the left.
export const palmSign = (hand) => (hand === 'left' ? 1 : -1);

// The real hand on a Touch Plus sits a little toward the little finger from
// the grip origin (index on the trigger at z ≈ -0.026, little finger near
// z ≈ +0.055): the hands are centred there too.
const STACK_Z = 0.01;

// Where the ball's centre sits in grip space when held in the cupped hand:
// in front of the palm, in the curled fingers. (The serve toss starts from
// here; it is part of the game's feel, not just the look.)
const PALM_SURFACE = 0.009; // palm skin is this far from the grip origin toward the palm side
export const BALL_OFFSET = Object.freeze({
  right: Object.freeze(new THREE.Vector3(-(PALM_SURFACE + BALL.radius + 0.003), -0.056, STACK_Z)),
  left: Object.freeze(new THREE.Vector3(PALM_SURFACE + BALL.radius + 0.003, -0.056, STACK_Z)),
});
export const ballOffset = (hand, out = new THREE.Vector3()) => out.copy(hand === 'left' ? BALL_OFFSET.left : BALL_OFFSET.right);

// The racket handle the racket hand closes on: the octagonal pallet's
// corners (apothem 16.2 mm / cos 22.5°) plus an overgrip.
export const GRIP_HANDLE_RADIUS = RACKET.handle.apothem / Math.cos(Math.PI / 8) + 0.0005;

// createHandMesh's starting pose: 'grip' builds the racket hand, 'open' /
// 'hold' the off hand (open, or already cupped round the ball).
export const HAND_POSES = Object.freeze(['grip', 'hold', 'open']);

// Skin tones (the "Hands" setting; ids match SETTING_OPTIONS.handTone in
// src/ui/settings.js). skin: the back of the hand; palm: the lighter, less
// saturated palm and finger pads (proportionally lighter on darker skin).
// 'medium' is the tone the hands were first built with.
export const HAND_TONES = Object.freeze({
  light: Object.freeze({ skin: 0xf0cbad, palm: 0xf6dccb }),
  fair: Object.freeze({ skin: 0xe2b28c, palm: 0xefc9ae }),
  medium: Object.freeze({ skin: 0xcf9a74, palm: null }),
  tan: Object.freeze({ skin: 0xb27a52, palm: 0xd3a685 }),
  brown: Object.freeze({ skin: 0x8a5838, palm: 0xc29475 }),
  deep: Object.freeze({ skin: 0x5c3a26, palm: 0xae836a }),
});
export const DEFAULT_HAND_TONE = 'medium';

// Default look: the medium tone and a white towelling band.
export const HAND_LOOK = Object.freeze({ skin: HAND_TONES.medium.skin, band: 0xffffff });

// The bones: 0 the palm (and band), 1 + 3f .. 3 + 3f finger f's proximal,
// middle and distal phalanges (f = 0 index .. 3 little), 13 - 15 the thumb's
// metacarpal, proximal and distal phalanges, 16 the forearm with the band
// (its matrix's last element is how much of the arm shows, see aimArm).
export const HAND_BONES = 17;
const ARM_BONE = 16;
// Finger response: each input is followed with this time constant (95 % in
// 3 tau = 75 ms), and the ball cup blends in over CUP_IN and out over CUP_OUT.
export const FINGER_TAU = 0.025;
export const CUP_IN = 0.12;
export const CUP_OUT = 0.1;
// Joint limits every pose and every blend stays inside (radians): finger
// MCP / PIP / DIP flexion, and the spread of a finger from straight ahead.
const DEG = Math.PI / 180;
export const JOINT_LIMITS = Object.freeze({
  mcp: Object.freeze([-5 * DEG, 95 * DEG]),
  pip: Object.freeze([0, 110 * DEG]),
  dip: Object.freeze([-5 * DEG, 85 * DEG]),
  spread: Object.freeze([-20 * DEG, 25 * DEG]),
});

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (t) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------ anatomy --
// Right hand, HAND frame (x ulnar, y distal, z dorsal), metres.
// mcp: knuckle joint centre; len: proximal / middle / distal phalanx;
// rad: half-width at the knuckle, PIP, DIP and fingertip.
const FINGERS = [
  { mcp: V(-0.0262, 0.0912, 0.0006), len: [0.0402, 0.0232, 0.0172], rad: [0.0103, 0.0093, 0.0084, 0.0075], spread: -0.09 }, // index
  { mcp: V(-0.0083, 0.0952, 0.0014), len: [0.0445, 0.0272, 0.0182], rad: [0.0106, 0.0096, 0.0087, 0.0077], spread: -0.015 }, // middle
  { mcp: V(0.0094, 0.0912, 0.0006), len: [0.0415, 0.0258, 0.0178], rad: [0.01, 0.0091, 0.0083, 0.0074], spread: 0.06 }, // ring
  { mcp: V(0.0252, 0.0815, -0.0012), len: [0.0332, 0.0192, 0.0162], rad: [0.0089, 0.0082, 0.0075, 0.0067], spread: 0.15 }, // little
];
const THUMB = { cmc: V(-0.0185, 0.0255, -0.0075), len: [0.0425, 0.0305, 0.0242], rad: [0.0158, 0.0116, 0.0103, 0.0089] };
const DEPTH = 0.86; // finger cross-section: depth / width
const PALMAR = V(0, 0, -1);

// The palm loft: wrist (inside the band) to just short of the knuckle line.
const PALM_Y0 = -0.014;
const PALM_ROWS = 11;
// Round the palm: across the back a column along every tendon, the valleys
// between them and the slopes (m from the middle at the knuckles; they draw
// together toward the wrist), then the edges and the palm side.
const BACK_X = [0.0335, 0.0292, 0.0252, 0.0213, 0.0173, 0.0134, 0.0094, 0.005, 0.0005, -0.004, -0.0083, -0.0128, -0.0173, -0.0218, -0.0262, -0.0308, -0.0345];
const PALM_SIDE = 11;
const PALM_COLS = BACK_X.length + PALM_SIDE;
// Round a finger (degrees from its side, the back at 90): two columns close
// together at each edge of the nail, so that it has one
const FINGER_AT = [0, 24, 42, 53, 72, 90, 108, 127, 138, 156, 180, 216, 252, 288, 324].map((d) => (d * Math.PI) / 180);
const NAIL_ROWS = [0.07, 0.19]; // of the last phalanx past its joint: the skin at the nail's root, the nail
const knuckleY = (x) => {
  // the knuckle line through the four MCPs, flat beyond the ends
  const k = FINGERS;
  if (x <= k[0].mcp.x) return k[0].mcp.y;
  for (let i = 0; i < 3; i++) {
    const a = k[i].mcp;
    const b = k[i + 1].mcp;
    if (x <= b.x) return lerp(a.y, b.y, (x - a.x) / (b.x - a.x));
  }
  return k[3].mcp.y;
};

// The sweatband: superellipse round the wrist, profile along the forearm.
const BAND = { a: 0.029, b: 0.0208, cx: -0.0004, cz: -0.0008, n: 2.3, cols: 20 };
// [y, scale]: the distal rim rolled in onto the skin, the body tapering a
// little toward the elbow, the forearm hem rolled in
const BAND_PROFILE = [
  [0.0068, 0.62],
  [0.0063, 0.8],
  [0.0051, 0.91],
  [0.0031, 0.97],
  [0.0004, 0.995],
  [-0.005, 1.0],
  [-0.03, 0.988],
  [-0.052, 0.962],
  [-0.0588, 0.948],
  [-0.0638, 0.915],
  [-0.0672, 0.865],
  [-0.0692, 0.81],
  [-0.07, 0.765],
];
const BAND_EDGE_Y = 0.0068; // where skin meets the band (a soft contact shadow there)

// Where the hand frame sits in grip space (hand point p maps to
// (p.z + t.x, -p.y + t.y, p.x + t.z)), and the palm's hollow.
//  grip: the handle (grip Z axis) lies across the palm just inside the distal
//        crease, 2 mm into the flesh (hand y = 0.068, z = -0.028; at 0.074 the
//        fingers met it with their middles and the tips stood off it);
//  off:  the palm skin PALM_SURFACE from the origin on the palm side,
//        knuckles 3.2 cm in front of it, the ball (BALL_OFFSET) 2 cm past the
//        middle knuckle in the cupped fingers.
const HAND_T = { racket: V(0.028, 0.068, 0.015), off: V(0.003, 0.06, 0.015) };
const CUP = { racket: 0.0018, off: 0.0036 };

const gripToHand = (p, t) => V(p.z - t.z, t.y - p.y, p.x - t.x);
const dirToHand = (d) => V(d.z, -d.y, d.x);

// ------------------------------------------------------------ colours --
// The tone's linear colours for the uniforms (three converts the sRGB hex).
function toneColors(tone, out = { skin: new THREE.Color(), palm: new THREE.Color(), nail: new THREE.Color() }) {
  const t = typeof tone === 'string' ? HAND_TONES[tone] || HAND_TONES[DEFAULT_HAND_TONE] : { skin: tone, palm: null };
  out.skin.setHex(t.skin);
  if (t.palm !== null && t.palm !== undefined) out.palm.setHex(t.palm);
  else {
    const hsl = { h: 0, s: 0, l: 0 };
    out.skin.getHSL(hsl);
    out.palm.setHSL(hsl.h * 0.92, Math.min(1, hsl.s * 0.92), Math.min(0.92, hsl.l * 1.13 + 0.03));
  }
  out.nail.copy(out.skin).lerp(_nailTint, 0.6);
  return out;
}
const _nailTint = new THREE.Color(0xf5dcd4);

// ------------------------------------------------------------ texture --
// 256 x 128: rows 0-15 white (the skin's texel: vertex colour x 1), rows
// 16-127 the band, half its circumference across (it repeats twice round
// the wrist): ribbed towelling, hems at both edges, the event emblem.
const TEX_W = 256;
const TEX_H = 128;
const TEX_BAND0 = 16;
const SKIN_UV = [0.5, 1 - 6 / TEX_H];
const BAND_V0 = 0.004;
const BAND_V1 = 1 - (TEX_BAND0 + 1) / TEX_H;
let bandTexture = null;

export function handTexture() {
  if (bandTexture) return bandTexture;
  const c = document.createElement('canvas');
  c.width = TEX_W;
  c.height = TEX_H;
  const g = c.getContext('2d');
  const img = g.createImageData(TEX_W, TEX_H);
  const d = img.data;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const bandRows = TEX_H - TEX_BAND0;
  for (let y = 0; y < TEX_H; y++) {
    for (let x = 0; x < TEX_W; x++) {
      let v = 1;
      if (y >= TEX_BAND0) {
        const by = y - TEX_BAND0;
        // ribs along the forearm, ~3 mm apart (8 px), soft-edged
        const rib = 0.5 + 0.5 * Math.cos((2 * Math.PI * (x + 0.5)) / 8);
        v = 0.905 + 0.095 * Math.pow(rib, 0.8);
        // towelling loops: fine speckle
        v *= 0.965 + 0.05 * rnd();
        // hems: a denser knit band at each edge, with a seam line
        const hem = Math.min(by, bandRows - 1 - by);
        if (hem < 7) v *= 0.93 + 0.04 * (y % 2);
        if (hem === 7) v *= 0.86;
      }
      const i = (y * TEX_W + x) * 4;
      d[i] = 246 * v;
      d[i + 1] = 244 * v;
      d[i + 2] = 238 * v;
      d[i + 3] = 255;
      if (y < TEX_BAND0) d[i] = d[i + 1] = d[i + 2] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // the emblem, once per half circumference (back of the wrist and inside),
  // stretched in x to undo the texel aspect
  g.save();
  g.translate(TEX_W / 2, TEX_BAND0 + bandRows * 0.46);
  g.scale(1.6, 1);
  paintEmblem(g, 0, 0, 14, '#1b2d55');
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  t.name = 'hand-sweatband';
  bandTexture = t;
  return t;
}

// --------------------------------------------------------- mesh parts --
// A part: positions, paint weights (palm, nail, shade), uvs, skin (bone a,
// bone b, weight of a), triangle indices (local), normals computed from its
// own faces (area-weighted) and welded across seams.
class Part {
  constructor() {
    this.p = [];
    this.c = [];
    this.uv = [];
    this.sk = [];
    this.idx = [];
    this.seams = []; // [i, j] vertex pairs at the same place (normals averaged)
    this.flip = false; // grid/fan winding: false when rows x columns faces outward
  }
  // paint: {p, n, s}; skin: [boneA, boneB, weightA]
  vert(pos, paint, u, v, skin = ROOT_SKIN) {
    this.p.push(pos.x, pos.y, pos.z);
    this.c.push(paint.p, paint.n, paint.s, paint.a === undefined ? 1 : paint.a);
    this.uv.push(u, v);
    this.sk.push(skin[0], skin[1], skin[2]);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) {
    this.idx.push(a, b, c);
  }
  // rows of `cols` vertices each; wrap = the last column joins the first
  grid(base, rows, cols, wrap) {
    const cc = wrap ? cols : cols - 1;
    for (let r = 0; r < rows - 1; r++) {
      for (let j = 0; j < cc; j++) {
        const j1 = (j + 1) % cols;
        const a = base + r * cols + j;
        const b = base + r * cols + j1;
        const c = base + (r + 1) * cols + j;
        const d = base + (r + 1) * cols + j1;
        if (this.flip) this.tri(a, b, c), this.tri(b, d, c);
        else this.tri(a, c, b), this.tri(b, c, d);
      }
    }
  }
  // close the last ring (cols vertices from `ring`) onto one apex vertex
  fan(ring, cols, apex, wrap = true) {
    const cc = wrap ? cols : cols - 1;
    for (let j = 0; j < cc; j++) {
      if (this.flip) this.tri(ring + j, ring + ((j + 1) % cols), apex);
      else this.tri(ring + j, apex, ring + ((j + 1) % cols));
    }
  }
  normals() {
    const n = new Float32Array(this.p.length);
    const P = this.p;
    const I = this.idx;
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k] * 3;
      const b = I[k + 1] * 3;
      const c = I[k + 2] * 3;
      const ux = P[b] - P[a];
      const uy = P[b + 1] - P[a + 1];
      const uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a];
      const vy = P[c + 1] - P[a + 1];
      const vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      for (const o of [a, b, c]) (n[o] += nx), (n[o + 1] += ny), (n[o + 2] += nz);
    }
    for (const [i, j] of this.seams) {
      for (let k = 0; k < 3; k++) {
        const s = n[i * 3 + k] + n[j * 3 + k];
        n[i * 3 + k] = n[j * 3 + k] = s;
      }
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= l;
      n[i + 1] /= l;
      n[i + 2] /= l;
    }
    this.n = n;
    return this;
  }
}
const ROOT_SKIN = [0, 0, 1];
// Round the wrist the skin goes over from the hand to the forearm (hand y)
const wristSkin = (y) => {
  const w = smooth((0.012 - y) / 0.03);
  return w > 0 ? [0, ARM_BONE, 1 - w] : ROOT_SKIN;
};
const paint = (p = 0, n = 0, s = 1) => ({ p, n, s });

// ------------------------------------------------------------- palm --
function palmPart(cup) {
  const part = new Part();
  const n = 2.6;
  const se = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / n);
  // the wrist end fits inside the band; the heel widens past it, the
  // knuckles narrower again
  const halfW = (v) => (v < 0.42 ? lerp(0.0266, 0.0396, smooth((v - 0.1) / 0.32)) : lerp(0.0396, 0.0374, smooth((v - 0.42) / 0.58)));
  const dorsal = (v) => lerp(0.0146, 0.0112, smooth(v / 0.7));
  const palmar = (v) => lerp(0.0172, 0.0116, smooth(v));
  const rings = [];
  // body rings v = 0..1, then three cap rings rounding over the knuckle end
  for (let r = 0; r < PALM_ROWS; r++) rings.push({ v: r / (PALM_ROWS - 1), cap: 0 });
  for (const phi of [32, 60, 82]) rings.push({ v: 1, cap: phi * DEG });
  const capLen = 0.0085;
  for (const ring of rings) {
    const v = ring.v;
    const s = Math.cos(ring.cap);
    const a = halfW(v) * s;
    for (let j = 0; j < PALM_COLS; j++) {
      let xn;
      let sn; // + the back, - the palm, 0 at the edges
      if (j < BACK_X.length) {
        // (together toward the wrist, spread to the hand's own width)
        const far = 0.0374 - (0.0374 - 0.0345) * smooth(Math.abs(BACK_X[j]) / 0.034);
        xn = clamp((BACK_X[j] / far) * lerp(0.93, 1, smooth(v / 0.7)), -0.985, 0.985);
        sn = Math.pow(1 - Math.pow(Math.abs(xn), n), 1 / n);
      } else {
        const th = Math.PI + ((j - BACK_X.length + 0.5) / PALM_SIDE) * Math.PI;
        xn = se(Math.cos(th));
        sn = se(Math.sin(th));
      }
      let x = -0.0008 + a * xn;
      let z = (sn >= 0 ? dorsal(v) : palmar(v)) * sn * s;
      const palmSide = sn < 0 ? -sn : 0; // 0..1 toward the palm
      // the hollow of the palm, deeper in the middle of the palm
      z += cup * (1 - xn * xn) * palmSide * Math.sin(Math.PI * clamp((v - 0.08) / 0.85, 0, 1)) * s;
      // hypothenar pad: the fleshy little-finger edge of the palm
      const hyp = smooth((xn - 0.2) / 0.6) * palmSide * Math.sin(Math.PI * clamp((v - 0.02) / 0.75, 0, 1));
      z -= 0.0026 * hyp * s;
      x += 0.0014 * hyp * s;
      // dorsal arch: the back of the hand is domed across
      if (sn > 0) z += 0.0012 * (1 - xn * xn) * sn * s;
      let y = PALM_Y0 + v * (knuckleY(x) - 0.0035 - PALM_Y0) + capLen * Math.sin(ring.cap);
      // the ball of the thumb, risen out of the palm: the thumb grows from it
      // (final round: its tube lay on the palm like a sausage)
      const ball = smooth(1.12 - Math.hypot((x + 0.0225) / 0.022, (y - 0.03) / 0.036));
      z -= 0.0072 * ball * palmSide * s;
      const pt = paint(smooth(palmSide * 1.6 - 0.15), 0, 1);
      if (sn > 0) {
        // the back (final round: it was a smooth mitten): four knuckles, the
        // tendons fanning out to them from the wrist, hollows between them
        let ridge = 0;
        let knuckle = 0;
        for (const f of FINGERS) {
          const u = clamp((y + 0.004) / (f.mcp.y + 0.004), 0, 1);
          const dx = x - lerp(f.mcp.x * 0.5, f.mcp.x, u);
          ridge = Math.max(ridge, Math.exp(-Math.pow(dx / 0.0042, 2)) * smooth(u / 0.45));
          knuckle = Math.max(knuckle, Math.exp(-Math.pow(dx / 0.0068, 2) - Math.pow((y - f.mcp.y + 0.002) / 0.0105, 2)));
        }
        const mid = smooth((0.92 - Math.abs(xn)) / 0.2);
        const far = smooth((y - 0.012) / 0.03);
        z += (0.0014 * ridge * (1 - knuckle) + 0.0027 * knuckle - 0.0012 * far * (1 - ridge)) * mid * sn * lerp(1, s, 0.5);
        pt.s *= 1 - (0.13 * far * (1 - Math.max(ridge, knuckle)) - 0.02 * ridge) * mid;
        // (creased skin over a knuckle, lighter where it is stretched)
        if (ring.cap > 0) pt.s *= 1 - 0.2 * (1 - knuckle);
        y -= 0.0028 * smooth((v - 0.85) / 0.15) * (1 - knuckle) * mid;
      }
      // a soft contact shadow at the band's edge
      pt.s *= 1 - 0.22 * smooth(1 - (y - BAND_EDGE_Y) / 0.011);
      // the crease round the ball of the thumb, and the one under the fingers
      if (palmSide > 0) pt.s *= 1 - (0.12 * smooth(1 - Math.abs(ball - 0.3) / 0.16) + 0.1 * smooth(1 - Math.abs(v - 0.8) / 0.09)) * smooth(palmSide * 1.5);
      part.vert(V(x, y, z), pt, SKIN_UV[0], SKIN_UV[1], wristSkin(y));
    }
  }
  part.grid(0, rings.length, PALM_COLS, true);
  const last = (rings.length - 1) * PALM_COLS;
  const apex = part.vert(V(-0.0008, knuckleY(0) - 0.0035 + capLen, 0.0003), paint(), SKIN_UV[0], SKIN_UV[1]);
  part.fan(last, PALM_COLS, apex);
  return part.normals();
}

// ------------------------------------------------------------- band --
const seN = (v, n) => Math.sign(v) * Math.pow(Math.abs(v), 2 / n);
function bandPart() {
  const part = new Part();
  part.flip = true;
  const { a, b, cx, cz, n } = BAND;
  const cols = BAND.cols;
  // texture v follows the outer surface's arc length along the profile
  const prof = BAND_PROFILE;
  const arc = [0];
  for (let i = 1; i < prof.length; i++) {
    const dy = prof[i][0] - prof[i - 1][0];
    const dr = (prof[i][1] - prof[i - 1][1]) * 0.026;
    arc.push(arc[i - 1] + Math.hypot(dy, dr));
  }
  const total = arc[arc.length - 1];
  for (let i = 0; i < prof.length; i++) {
    const [y, k] = prof[i];
    const tv = lerp(BAND_V0, BAND_V1, arc[i] / total);
    // the rolled hems turn away from the light a little: shade them
    const sh = 1 - 0.28 * smooth((1 - k) / 0.24);
    for (let j = 0; j <= cols; j++) {
      // u = 0 on the palm side, 0.5 (the emblem) on the back of the wrist
      const th = -Math.PI / 2 + (j / cols) * Math.PI * 2;
      const x = cx + a * k * seN(Math.cos(th), n);
      const z = cz + b * k * seN(Math.sin(th), n);
      const u = (j / cols) * 2;
      part.vert(V(x, y, z), paint(0, 0, sh), u, tv, wristSkin(y));
    }
  }
  const cc = cols + 1;
  part.grid(0, prof.length, cc, false);
  for (let i = 0; i < prof.length; i++) part.seams.push([i * cc, i * cc + cols]);
  return part.normals();
}

// The forearm (round 8; it replaced the shallow dish of skin that closed the
// band's hem, which read as a hollow pipe with a dish inside): a cone of
// skin from inside the band FOREARM.length toward the elbow, widening as a
// forearm does, aimed at the elbow (bone 16, HandRig.aimArm; rigid on the
// wrist it stuck out wherever a cocked wrist pointed it, across the racket)
// going on past the band for `length` before it fades out over `fade`, toward
// the elbow (blended: handMaterial. Final pass: it faded from the hem on, and
// from the eye, which looks nearly down the arm, all there was to see was the
// flat end of it inside the band: a cut-off wrist). [y, scale of the band's
// section, shade]; FOREARM.cols around: ~350 triangles.
export const FOREARM = Object.freeze({
  cols: 16,
  length: 0.1, // m of solid arm beyond the band's hem
  // m it fades out over (graphics audit: "a notched, hollow tube on every swing": at 0.11 the rings' own curves
  // showed; the cut is straight across as the eye sees it now, ARM_GLSL, and longer)
  fade: 0.18,
  // (polish pass 2: it goes into shade a little as it goes)
  profile: Object.freeze([
    [-0.06, 0.8, 0.7],
    [-0.072, 0.83, 0.82],
    [-0.095, 0.9, 0.95],
    [-0.125, 0.99, 1],
    [-0.16, 1.08, 1],
    [-0.2, 1.17, 0.98],
    [-0.237, 1.22, 0.94],
    [-0.273, 1.24, 0.9],
    [-0.31, 1.24, 0.86],
    [-0.35, 1.22, 0.84],
  ]),
  // Looking straight down the arm there is nothing but its open end: a
  // rounded one, inside where the fade starts, shows then and only then
  // (cosines of the angle between the arm and the line of sight, handMaterial)
  end: Object.freeze([[-0.164, 0.98], [-0.177, 0.9], [-0.188, 0.7], [-0.195, 0.4]]),
  endShows: Object.freeze([0.965, 0.992]),
  // a hand turned further than a wrist bends: the solid part this much shorter (m)
  short: 0.07,
  // the cut's lean: at most this many times the arm's radius (seen nearly end on there is no straight cut)
  lean: 2.2,
  radius: 0.036,
});
const ARM_SKIN = [ARM_BONE, ARM_BONE, 0]; // (weight 0: the walls of the arm, 1: its end)
const END_SKIN = [ARM_BONE, ARM_BONE, 1];
function forearmPart() {
  const part = new Part();
  part.flip = true;
  const { a, b, cx, cz, n } = BAND;
  const { cols, profile, end, fade } = FOREARM;
  const last = profile[profile.length - 1][0];
  const scaleAt = (y) => {
    let i = 1;
    while (i < profile.length - 1 && profile[i][0] > y) i++;
    const [y0, k0] = profile[i - 1];
    const [y1, k1] = profile[i];
    return k0 + ((k1 - k0) * (y - y0)) / (y1 - y0);
  };
  const ring = (y, k, sh, al, skin) => {
    const at = part.p.length / 3;
    for (let j = 0; j < cols; j++) {
      const th = (j / cols) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      // the inside of the forearm (palm side, -z) a little lighter, like the palm
      const pt = paint(0.35 * smooth(-sn * 1.2), 0, sh);
      pt.a = al;
      part.vert(V(cx + a * k * seN(cs, n), y, cz + b * k * 0.92 * seN(sn, n)), pt, SKIN_UV[0], SKIN_UV[1], skin);
    }
    return at;
  };
  // (the end first: the fading walls blend over it)
  const e0 = part.p.length / 3;
  let e1 = e0;
  for (const [y, k] of end) e1 = ring(y, k * scaleAt(end[0][0]), 0.95, 1, END_SKIN);
  part.grid(e0, end.length, cols, true);
  part.fan(e1, cols, part.vert(V(cx, end[end.length - 1][0] - 0.002, cz), paint(0, 0, 0.95), SKIN_UV[0], SKIN_UV[1], END_SKIN));
  // the walls; alpha: how far from where nothing is left, in fades (over 1: solid)
  const w0 = part.p.length / 3;
  for (const [y, k, sh] of profile) ring(y, k, sh, (y - last) / fade, ARM_SKIN);
  part.grid(w0, profile.length, cols, true);
  return part.normals();
}

// ------------------------------------------------------- finger tubes --
// Sample a joint chain (J0 inside the palm, J1.. joints, last = bone end)
// as a smooth path: straight bones, rounded joints. Returns points with
// arc length s and skin weights: the segment each lies on (a, b, weight of
// a), a joint's rounding blending from the segment before it to the next.
function chainPath(J, rads, interior) {
  const pts = [];
  const push = (p, a, b, w) => pts.push({ p, a, b, w });
  const dirs = [];
  const lens = [];
  for (let i = 0; i < J.length - 1; i++) {
    const d = new THREE.Vector3().subVectors(J[i + 1], J[i]);
    lens.push(d.length());
    dirs.push(d.normalize());
  }
  push(J[0].clone(), 0, 0, 1);
  for (let i = 1; i < J.length; i++) {
    const bone = i - 1; // the segment arriving at joint i
    if (i === J.length - 1) {
      // straight run to the end
      const startCut = i - 1 >= 1 ? Math.min(rads[i - 1] * 0.95, 0.35 * Math.min(lens[i - 2] ?? 1, lens[i - 1])) : 0;
      const k = interior[bone] ?? 1;
      for (let m = 1; m <= k; m++) {
        const t = startCut / lens[bone] + (1 - startCut / lens[bone]) * (k === 2 ? NAIL_ROWS[m - 1] : m / (k + 1));
        push(J[i - 1].clone().addScaledVector(dirs[bone], t * lens[bone]), bone, bone, 1);
      }
      push(J[i].clone(), bone, bone, 1);
      break;
    }
    const cIn = Math.min(rads[i] * 0.95, 0.35 * Math.min(lens[i - 1], lens[i]));
    const prevCut = i - 1 >= 1 ? Math.min(rads[i - 1] * 0.95, 0.35 * Math.min(lens[i - 2] ?? 1, lens[i - 1])) : 0;
    // interior samples along the straight part of this bone
    const k = bone === 0 ? 0 : interior[bone] ?? 1;
    const a0 = prevCut;
    const a1 = lens[bone] - cIn;
    for (let m = 1; m <= k; m++) push(J[i - 1].clone().addScaledVector(dirs[bone], a0 + (a1 - a0) * (m / (k + 1))), bone, bone, 1);
    // the joint: a quadratic Bezier from the cut-in to the cut-out
    const p0 = J[i].clone().addScaledVector(dirs[i - 1], -cIn);
    const p2 = J[i].clone().addScaledVector(dirs[i], cIn);
    for (const t of [0, 0.5, 1]) {
      const q = p0.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(J[i], 2 * t * (1 - t)).addScaledVector(p2, t * t);
      push(q, bone, bone + 1, 1 - t);
    }
  }
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) s += pts[i].p.distanceTo(pts[i - 1].p);
    pts[i].s = s;
  }
  return pts;
}

// A tube along a joint chain. J: [base, joint1, ..., end]; radius keys at
// each J; S: the chain's side axis (normal of its flexion plane), so the
// flattened cross-section and the nail stay on the right side. bones: the
// rig bone of each segment. web: skin weights run linearly from the first
// segment's bone to the last's along the tube instead.
function tubePart(J, rkeys, S, bones, { at = null, cols = at ? at.length : 10, interior = [], nail = true, thumb = false, depth = DEPTH, web = false, gaps = 0 } = {}) {
  const part = new Part();
  part.flip = true;
  const pts = chainPath(J, rkeys, interior);
  // arc length at each joint (closest sample)
  const jointS = J.map((j) => {
    let best = 0;
    let bd = Infinity;
    for (const q of pts) {
      const d = q.p.distanceTo(j);
      if (d < bd) (bd = d), (best = q.s);
    }
    return best;
  });
  // radius along the path: the keys at the joints, a waist between them,
  // a knuckle bulge at the base joint
  const radAt = (s) => {
    for (let i = 0; i < jointS.length - 1; i++) {
      if (s <= jointS[i + 1] || i === jointS.length - 2) {
        const t = clamp((s - jointS[i]) / Math.max(1e-6, jointS[i + 1] - jointS[i]), 0, 1);
        const r = lerp(rkeys[i], rkeys[i + 1], t);
        const waist = i >= 1 ? 1 - 0.045 * Math.sin(Math.PI * t) : 1;
        return r * waist;
      }
    }
    return rkeys[rkeys.length - 1];
  };
  const total = pts[pts.length - 1].s;
  const distal0 = jointS[jointS.length - 2]; // last joint (DIP / thumb IP)
  const T = new THREE.Vector3();
  const Sx = new THREE.Vector3();
  const U = new THREE.Vector3();
  const lastBone = bones[bones.length - 1];
  const skinOf = (q, sArc) => {
    if (web) {
      const w = smooth(sArc / Math.max(1e-6, total));
      return [bones[0], lastBone, 1 - w];
    }
    return q ? [bones[q.a], bones[q.b], q.w] : [lastBone, lastBone, 1];
  };
  const nail0 = distal0 + 0.4 * (NAIL_ROWS[0] + NAIL_ROWS[1]) * (total - distal0) + 0.35 * Math.min(rkeys[rkeys.length - 2] * 0.95, 0.35 * (total - distal0));
  const ringAt = (center, tan, r, sArc, scaleR, tip, skin) => {
    Sx.copy(S).addScaledVector(tan, -S.dot(tan)).normalize();
    U.crossVectors(tan, Sx); // dorsal
    for (let j = 0; j < cols; j++) {
      const th = at ? at[j] : (j / cols) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const w = r * scaleR;
      const dpt = r * depth * scaleR * (sn < 0 ? 1.02 : 0.98);
      const p = center.clone().addScaledVector(Sx, w * cs).addScaledVector(U, dpt * sn);
      // paint: back of the finger skin, the front palm-coloured; creases
      // over the joints; the nail on the last phalanx; fuller pads
      const pt = paint(smooth(-sn * 1.4 + 0.1), 0, 1);
      for (let k = 1; k < jointS.length - 1; k++) {
        const near = 1 - Math.abs(sArc - jointS[k]) / 0.0045;
        // (wrinkled skin over a joint, the crease in front of it)
        if (near > 0 && Math.abs(sn) > 0.2) pt.s *= 1 - (k === 1 ? 0.08 : sn > 0 ? 0.15 : 0.2) * near * Math.abs(sn);
      }
      if (sArc > distal0 + 0.003 && sn < -0.3) pt.p = lerp(pt.p, 1, 0.5 * smooth((sArc - distal0) / 0.01));
      if (nail && sn > 0.3) {
        // the nail: an edge at its sides and its root, in a fold of darker skin
        const across = Math.abs(cs);
        const on = sArc > nail0;
        if (on && across < 0.65) pt.n = 1;
        else if (sArc > nail0 - 0.0035 && across < 0.8) pt.s *= tip > 0 ? 0.93 : 0.8;
        if (pt.n > 0 && tip > 0.5) pt.s *= 1.08; // (its free edge)
      }
      // the gaps between the fingers: hardly any light gets in there (gaps: 1 a finger on the +side, 2 on the -side, 3 both)
      if (gaps && Math.abs(cs) > 0.6 && gaps & (cs > 0 ? 1 : 2)) pt.s *= 1 - 0.38 * smooth((Math.abs(cs) - 0.55) / 0.35) * smooth(1 - (sArc - jointS[1]) / (total * 0.62));
      if (thumb && sArc < jointS[1] && sn < 0) pt.p = lerp(pt.p, 1, 0.3);
      part.vert(p, pt, SKIN_UV[0], SKIN_UV[1], skin);
    }
  };
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)].p;
    const b = pts[Math.min(pts.length - 1, i + 1)].p;
    T.subVectors(b, a).normalize();
    ringAt(pts[i].p, T, radAt(pts[i].s), pts[i].s, 1, 0, skinOf(pts[i], pts[i].s));
  }
  // the fingertip: a dome
  const end = pts[pts.length - 1].p;
  const rTip = rkeys[rkeys.length - 1];
  const domes = [26, 52, 74];
  const endSkin = skinOf(null, total);
  for (const phi of domes) {
    const c = end.clone().addScaledVector(T, rTip * 0.92 * Math.sin(phi * DEG));
    ringAt(c, T, rTip, total + rTip * Math.sin(phi * DEG), Math.cos(phi * DEG), phi / 90, endSkin);
  }
  const rings = pts.length + domes.length;
  part.grid(0, rings, cols, true);
  const apex = part.vert(end.clone().addScaledVector(T, rTip * 0.92), paint(1, 0, 1), SKIN_UV[0], SKIN_UV[1], endSkin);
  part.fan((rings - 1) * cols, cols, apex);
  return part.normals();
}

// --------------------------------------------------------- the solver --
// Flex a chain in its plane until each phalanx touches a circle (centre
// (u, w) in the plane coordinates (along D, along N), need(r): how far a
// finger axis of radius r must stay from the centre), within [minF, maxF]
// per joint; `clear` keeps that much more gap (a relaxed grip). No circle:
// maxF. Returns the joint angles (radians, relative to the previous bone).
// A phalanx already touching at its minimum flex straightens (down to 90°
// less, never past the joint limit `floor`) rather than go into the object;
// the last one is checked with its fingertip (rads[last] past the bone end).
function solveFlex(lens, rads, circle, minF, maxF, margin = 0.85, clear = 0, floor = null) {
  const out = [];
  let qu = 0;
  let qw = 0;
  let phi = 0;
  const last = lens.length - 1;
  for (let i = 0; i < lens.length; i++) {
    let f = minF ? minF[i] : 0;
    if (circle) {
      const need = circle.need(rads[i] * margin) + clear;
      const L = lens[i] + (i === last ? rads[i] * 0.95 : 0);
      // scan up from well below the minimum: the most flex before contact,
      // once clear of the object (or, touching everywhere, the clearest)
      const lo = Math.max(minF[i] - 90 * DEG, floor ? floor[i] : -Infinity);
      let ok = null;
      let bestA = minF[i];
      let bestC = -Infinity;
      for (let a = lo; a <= maxF[i] + 1e-9; a += 0.25 * DEG) {
        const eu = qu + L * Math.cos(phi + a);
        const ew = qw + L * Math.sin(phi + a);
        const c = segPointDist(qu, qw, eu, ew, circle.u, circle.w) - need;
        if (c > bestC) (bestC = c), (bestA = a);
        if (c < 0) {
          if (ok !== null) break;
          continue;
        }
        ok = a;
      }
      f = ok === null ? bestA : ok;
      // straighten below the minimum only when touching there
      if (f < minF[i]) {
        const eu = qu + L * Math.cos(phi + minF[i]);
        const ew = qw + L * Math.sin(phi + minF[i]);
        if (segPointDist(qu, qw, eu, ew, circle.u, circle.w) >= need) f = minF[i];
      }
    } else f = maxF[i];
    out.push(f);
    phi += f;
    qu += lens[i] * Math.cos(phi);
    qw += lens[i] * Math.sin(phi);
  }
  return out;
}

// The joint points after P for flex angles in the plane (P; D, N).
function chainJoints(P, D, N, lens, angles) {
  const out = [];
  let qu = 0;
  let qw = 0;
  let phi = 0;
  for (let i = 0; i < lens.length; i++) {
    phi += angles[i];
    qu += lens[i] * Math.cos(phi);
    qw += lens[i] * Math.sin(phi);
    out.push(P.clone().addScaledVector(D, qu).addScaledVector(N, qw));
  }
  return out;
}

// The held ball in each finger's plane (at the cup's spread): its centre
// (u, w), its offset h from the plane, and each phalanx's radius at its two
// ends. A phalanx keeps its surface BALL_CLEAR off the ball: its axis stays
// sqrt((R + r)^2 - h^2) from the centre in the plane, r the phalanx's
// radius at the closest point, flattened toward the palm (DEPTH) when the
// ball is in front of the finger rather than beside it.
let ballCircles = null;
function ballCircle(i) {
  if (!ballCircles) {
    const center = gripToHand(BALL_OFFSET.right, HAND_T.off);
    ballCircles = FINGERS.map((F) => {
      const D = fingerD(F.spread * CUP_SPREAD);
      const S = new THREE.Vector3().crossVectors(D, PALMAR);
      const c = new THREE.Vector3().subVectors(center, F.mcp);
      return { u: c.dot(D), w: c.dot(PALMAR), h: Math.abs(c.dot(S)), r0: [F.rad[0] * 1.08, F.rad[1], F.rad[2]], r1: [F.rad[1], F.rad[2], F.rad[3]] };
    });
  }
  return ballCircles[i];
}

// Is finger i clear of the ball with its flex at fraction _frac[0] from O
// to A? (The fraction is passed in a typed array: a double argument to a
// call that is not inlined is boxed, i.e. garbage every frame.)
const _frac = new Float64Array(1);
function fingerClear(i, A, O) {
  const m = _frac[0];
  const b = ballCircle(i);
  const F = FINGERS[i];
  let qu = 0;
  let qw = 0;
  let phi = 0;
  for (let k = 0; k < 3; k++) {
    phi += lerp(O[i * 4 + 1 + k], A[i * 4 + 1 + k], m);
    const L = F.len[k] + (k === 2 ? F.rad[3] * 0.95 : 0);
    const vx = L * Math.cos(phi);
    const vy = L * Math.sin(phi);
    const t = clamp(((b.u - qu) * vx + (b.w - qw) * vy) / (vx * vx + vy * vy), 0, 1);
    const dx = qu + vx * t - b.u;
    const dy = qw + vy * t - b.w;
    const d = Math.sqrt(dx * dx + dy * dy); // (not Math.hypot: a builtin call boxes its arguments)
    const r = lerp(b.r0[k], b.r1[k], t);
    const R = BALL.radius + r * (DEPTH + (1 - DEPTH) * Math.min(1, b.h / (BALL.radius + r))) + BALL_CLEAR;
    if (R > b.h && d * d + b.h * b.h < R * R) return false;
    qu += F.len[k] * Math.cos(phi);
    qw += F.len[k] * Math.sin(phi);
  }
  return true;
}

// Each finger of A (rig angles) closes from O (relaxed, clear of the ball)
// no further than touching the held ball: the largest fraction of the way
// that is clear (bisection, no allocation). Returns A.
function ballContact(A, O) {
  for (let i = 0; i < 4; i++) {
    _frac[0] = 1;
    if (fingerClear(i, A, O)) continue;
    let lo = 0;
    let hi = 1;
    for (let n = 0; n < 16; n++) {
      _frac[0] = 0.5 * (lo + hi);
      if (fingerClear(i, A, O)) lo = _frac[0];
      else hi = _frac[0];
    }
    for (let k = 1; k <= 3; k++) A[i * 4 + k] = lerp(O[i * 4 + k], A[i * 4 + k], lo);
  }
  return A;
}

function segPointDist(ax, ay, bx, by, px, py) {
  const vx = bx - ax;
  const vy = by - ay;
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1), 0, 1);
  return Math.hypot(ax + vx * t - px, ay + vy * t - py);
}

// The object a pose closes on, in the hand frame: a line (a cylinder's axis:
// the handle, or a curled finger for the thumb) or a sphere (the ball).
// Returns its circle in the plane (P; D, N): centre (u, w) and need(r), how
// far a finger axis of radius r must stay from that centre (for the ball, in
// 3D: the plane may pass beside its centre).
function circleIn(obj, P, D, N) {
  const S = new THREE.Vector3().crossVectors(D, N);
  if (obj.kind === 'line') {
    // the axis meets the plane at one point (fingers run across it)
    const t = -new THREE.Vector3().subVectors(obj.point, P).dot(S) / obj.dir.dot(S);
    const c = obj.point.clone().addScaledVector(obj.dir, t).sub(P);
    const rho = obj.radius / Math.abs(obj.dir.dot(S));
    return { u: c.dot(D), w: c.dot(N), need: (r) => rho + r };
  }
  const c = new THREE.Vector3().subVectors(obj.center, P);
  const h = c.dot(S);
  if (Math.abs(h) >= obj.radius + 0.011) return null; // the finger passes beside it
  return { u: c.dot(D), w: c.dot(N), need: (r) => Math.sqrt(Math.max(0, (obj.radius + r) * (obj.radius + r) - h * h)) };
}

const fingerD = (spread) => V(Math.sin(spread), Math.cos(spread), 0);
// The racket hand at rest (trigger and grip released): how far each joint
// (MCP, PIP, DIP) of each finger opens from the wrapped grip (radians).
const RACKET_LOOSE = [
  // (fourth audit: up to 32 deg in all, and nobody holds the grip button down
  // to play: the fingers stood off the handle)
  [4 * DEG, 2 * DEG, 2 * DEG],
  [0.6 * DEG, 0.6 * DEG, 0.8 * DEG],
  [0.6 * DEG, 0.6 * DEG, 0.8 * DEG],
  [0.6 * DEG, 0.6 * DEG, 0.8 * DEG],
];
// The fist's thumb: its MCP from the CMC, where its pad rests (along the
// curled index's middle phalanx, out to its radial side by this many thumb
// radii, toward the palm), and which way it bends.
const FIST_THUMB = { mcp: V(-0.0205, 0.0345, -0.0145), along: 0.45, side: 0.85, palmar: 0, bend: V(0.5, 0, -1) };
const FLOOR = [JOINT_LIMITS.mcp[0], JOINT_LIMITS.pip[0], JOINT_LIMITS.dip[0]];
const BALL_CLEAR = 0.0003; // a held ball's skin gap to the fingers (m)
const CUP_SPREAD = 1.15; // the cup spreads the fingers a little round the ball

// A pose: finger spreads and flex angles, the thumb's MCP position, flexion
// plane (D, N) and two flex angles. Names:
//   grip       racket hand, wrapped on the handle (trigger and grip held)
//   gripLoose  racket hand at rest: every finger joint a few degrees open
//              (the index most, lifted up the handle), the thumb 2 mm off it
//   open       off hand, relaxed and open
//   fist       off hand, a loose fist (thumb against the curled index)
//   cup        off hand, cupped round the ball
function solvePose(name) {
  const racket = name === 'grip' || name === 'gripLoose';
  const t = racket ? HAND_T.racket : HAND_T.off;
  const loose = name === 'gripLoose';
  let obj = null;
  if (racket) obj = { kind: 'line', point: gripToHand(V(0, 0, 0), t), dir: dirToHand(V(0, 0, 1)).normalize(), radius: GRIP_HANDLE_RADIUS };
  else if (name === 'cup') obj = { kind: 'sphere', center: gripToHand(BALL_OFFSET.right, t), radius: BALL.radius };
  const fingers = FINGERS.map((f, i) => {
    let spread;
    let flex;
    if (racket) {
      spread = i === 0 ? -0.05 : 0;
      const D = fingerD(spread);
      const c = circleIn(obj, f.mcp, D, PALMAR);
      flex = solveFlex(f.len, f.rad, c, [0, 0, 0], [96 * DEG, 108 * DEG, 78 * DEG], 0.82, 0, FLOOR);
      // at rest every joint opens a few degrees from the wrapped grip (the
      // index most: the trigger finger lifts up the handle), so the fingers
      // only ever move one way, off the handle, as you let go
      if (loose) flex = flex.map((a, k) => Math.max(FLOOR[k], a - RACKET_LOOSE[i][k]));
    } else if (name === 'cup') {
      spread = f.spread * CUP_SPREAD;
      const D = fingerD(spread);
      const c = circleIn(obj, f.mcp, D, PALMAR);
      const k = i * 0.05;
      const lo = [(14 + 18 * k) * DEG, (20 + 20 * k) * DEG, 12 * DEG];
      const hi = [(52 + 10 * k) * DEG, 64 * DEG, 40 * DEG];
      // a finger beside the ball (its plane misses it) curls part way
      flex = c ? solveFlex(f.len, f.rad, c, lo, hi, 0.92, 0, FLOOR) : lo.map((a, j) => lerp(a, hi[j], 0.55));
    } else if (name === 'fist') {
      // a loose fist: the little finger curls most, the index least
      spread = f.spread * 0.4;
      const k = i / 3;
      flex = [(62 + 12 * k) * DEG, (84 + 8 * k) * DEG, (44 + 10 * k) * DEG];
    } else {
      // open: a natural cascade, the little finger curls most
      spread = f.spread;
      const k = i / 3;
      flex = [(7 + 9 * k) * DEG, (12 + 12 * k) * DEG, (7 + 6 * k) * DEG];
    }
    return { spread, flex };
  });
  if (name === 'cup') {
    // the solver's margin is a little generous for a finger beside the ball:
    // settle every finger exactly on the contact model the rig enforces
    const A = new Float64Array(16);
    const O = new Float64Array(16);
    const open = solvePose('open').fingers;
    fingers.forEach((fp, i) => {
      for (let k = 0; k < 3; k++) (A[i * 4 + 1 + k] = fp.flex[k]), (O[i * 4 + 1 + k] = open[i].flex[k]);
    });
    ballContact(A, O);
    fingers.forEach((fp, i) => (fp.flex = [A[i * 4 + 1], A[i * 4 + 2], A[i * 4 + 3]]));
  }

  // thumb: the metacarpal from the CMC (inside the thenar) to the MCP, then
  // two phalanges flexing in the plane (D, N)
  const cmc = THUMB.cmc;
  const L = THUMB.len.slice(1);
  const R = THUMB.rad.slice(1);
  let mcp;
  let D;
  let N;
  let flex;
  if (racket) {
    // the thumb comes round the handle from the other side, over the index
    mcp = gripToHand(V(0.0262, 0.0226, -0.0348), t);
    const ax = obj.dir;
    const rel = new THREE.Vector3().subVectors(mcp, obj.point);
    rel.addScaledVector(ax, -rel.dot(ax));
    const out = rel.clone().normalize();
    const tang = new THREE.Vector3().crossVectors(ax, out).normalize(); // round the axis, the other way from the fingers
    D = tang.addScaledVector(out, 0.22).normalize();
    N = new THREE.Vector3().crossVectors(ax, D).normalize();
    flex = solveFlex(L, R, circleIn(obj, mcp, D, N), [0, 0], [82 * DEG, 76 * DEG], 0.82, loose ? 0.002 : 0);
  } else if (name === 'cup') {
    // opposing the fingers, its pad on the ball's thumb side
    mcp = V(-0.0455, 0.0585, -0.0185);
    const ball = obj.center;
    const target = ball.clone().add(V(-BALL.radius * 0.9, -0.012, 0.004));
    D = new THREE.Vector3().subVectors(target, mcp).normalize();
    D.lerp(new THREE.Vector3().subVectors(mcp, cmc).normalize(), 0.35).normalize();
    N = new THREE.Vector3().subVectors(ball, mcp);
    N.addScaledVector(D, -N.dot(D)).normalize();
    flex = solveFlex(L, R, circleIn(obj, mcp, D, N), [4 * DEG, 6 * DEG], [40 * DEG, 48 * DEG], 0.92);
  } else if (name === 'fist') {
    // folded in front of the palm, its pad against the radial side of the
    // curled index's middle phalanx
    const f = FINGERS[0];
    const fp = fingers[0];
    const Df = fingerD(fp.spread);
    const J = chainJoints(f.mcp, Df, PALMAR, f.len, fp.flex);
    mcp = cmc.clone().add(FIST_THUMB.mcp);
    const sideS = new THREE.Vector3().crossVectors(Df, PALMAR).normalize(); // radial
    const target = J[0].clone().lerp(J[1], FIST_THUMB.along).addScaledVector(sideS, f.rad[1] + R[1] * FIST_THUMB.side).addScaledVector(PALMAR, FIST_THUMB.palmar);
    // two phalanges flexed b1, b2 = 1.3 b1, aimed so the pad lands on target
    const toT = new THREE.Vector3().subVectors(target, mcp);
    const dist = toT.length();
    const dirT = toT.normalize();
    const Nc = FIST_THUMB.bend.clone().normalize().addScaledVector(dirT, -FIST_THUMB.bend.clone().normalize().dot(dirT)).normalize();
    let best = null;
    for (let b1 = 0; b1 <= 60 * DEG; b1 += 0.5 * DEG) {
      const b2 = 1.3 * b1;
      const tu = L[0] * Math.cos(b1) + (L[1] + R[1] * 0.6) * Math.cos(b1 + b2);
      const tw = L[0] * Math.sin(b1) + (L[1] + R[1] * 0.6) * Math.sin(b1 + b2);
      const err = Math.abs(Math.hypot(tu, tw) - dist);
      if (!best || err < best.err) best = { err, b1, b2, al: Math.atan2(tw, tu) };
    }
    D = dirT.clone().multiplyScalar(Math.cos(best.al)).addScaledVector(Nc, -Math.sin(best.al));
    N = dirT.clone().multiplyScalar(Math.sin(best.al)).addScaledVector(Nc, Math.cos(best.al));
    flex = [best.b1, best.b2];
  } else {
    // relaxed beside the index, a little in front of the palm
    mcp = cmc.clone().add(V(-0.0272, 0.0315, -0.0085));
    D = V(-0.36, 0.86, -0.36).normalize();
    N = V(0.45, 0.05, -0.89);
    N.addScaledVector(D, -N.dot(D)).normalize();
    flex = [10 * DEG, 14 * DEG];
  }
  return { name, racket, t, fingers, thumb: { mcp, D, N, flex } };
}

// Joint chains for every finger, the thumb and the thumb's webs (hand
// frame), for building the mesh in this pose.
function poseChains(P) {
  const chains = [];
  FINGERS.forEach((f, i) => {
    const fp = P.fingers[i];
    const D = fingerD(fp.spread);
    const N = PALMAR.clone();
    const S = new THREE.Vector3().crossVectors(D, N);
    const joints = chainJoints(f.mcp, D, N, f.len, fp.flex);
    const base = f.mcp.clone().addScaledVector(D, -0.017).addScaledVector(N, 0.0012);
    const r = f.rad;
    chains.push({ J: [base, f.mcp.clone(), ...joints], rad: [r[0] * 1.02, r[0] * 1.08, r[1], r[2], r[3]], S, interior: [0, 1, 1, 2], gaps: i === 0 ? 1 : i === 3 ? 2 : 3, bones: [0, 1 + 3 * i, 2 + 3 * i, 3 + 3 * i] });
  });
  const { mcp, D, N, flex } = P.thumb;
  const cmc = THUMB.cmc;
  const fl = chainJoints(mcp, D, N, THUMB.len.slice(1), flex);
  const m = new THREE.Vector3().subVectors(mcp, cmc).normalize();
  const base = cmc.clone().addScaledVector(m, -0.011);
  const S = new THREE.Vector3().crossVectors(D, N).normalize();
  const tr = THUMB.rad;
  chains.push({ J: [base, cmc.clone(), mcp.clone(), ...fl], rad: [tr[0] * 0.95, tr[0], tr[1], tr[2], tr[3]], S, interior: [0, 1, 1, 2], thumb: true, bones: [0, 13, 14, 15] });
  // the web between thumb and index: a wide flat band of skin from the side
  // of the index metacarpal to the thumb's first phalanx (without it the
  // thumb reads as a stick growing out of the wrist; the ball of the thumb is
  // the palm's own, palmPart)
  const flat = (a, b, r0, r1, depth, bones) => {
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    const n = new THREE.Vector3().crossVectors(t, new THREE.Vector3().subVectors(FINGERS[0].mcp, a)).normalize();
    chains.push({ J: [a, b], rad: [r0, r1], S: new THREE.Vector3().crossVectors(t, n).normalize(), interior: [1], web: true, depth, bones });
  };
  flat(V(-0.0262, 0.0635, -0.0035), mcp.clone().lerp(fl[0], 0.3), 0.0148, 0.0098, 0.4, [0, 14]);
  return chains;
}

// --------------------------------------------------- rig pose (runtime) --
// A pose in the form the rig blends: per finger [spread, a1, a2, a3]
// (linear), the thumb as local rotations (slerp) and its metacarpal length.
function rigPose(P) {
  const f = new Float64Array(16);
  P.fingers.forEach((fp, i) => {
    f[i * 4] = fp.spread;
    f[i * 4 + 1] = fp.flex[0];
    f[i * 4 + 2] = fp.flex[1];
    f[i * 4 + 3] = fp.flex[2];
  });
  const { mcp, D, N, flex } = P.thumb;
  const cmc = THUMB.cmc;
  const S = new THREE.Vector3().crossVectors(D, N).normalize();
  const lm = mcp.distanceTo(cmc);
  const frame = (Y, X) => {
    const x = X.clone().addScaledVector(Y, -X.dot(Y)).normalize();
    const z = new THREE.Vector3().crossVectors(x, Y);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, Y, z));
  };
  const Ym = new THREE.Vector3().subVectors(mcp, cmc).normalize();
  const d1 = D.clone().multiplyScalar(Math.cos(flex[0])).addScaledVector(N, Math.sin(flex[0]));
  const d2 = D.clone().multiplyScalar(Math.cos(flex[0] + flex[1])).addScaledVector(N, Math.sin(flex[0] + flex[1]));
  const Q13 = frame(Ym, S);
  const Q14 = frame(d1, S);
  const Q15 = frame(d2, S);
  const q14 = Q13.clone().invert().multiply(Q14);
  const q15 = Q14.clone().invert().multiply(Q15);
  // (lm in a typed array: a number field written every frame can end up
  // boxed, i.e. a fresh heap number per write)
  return { f, tq: [Q13, q14, q15], lm: new Float64Array([lm]), thumbFlex: flex.slice() };
}

// ------------------------------------------------------ the geometry --
// One skin over the palm, the finger roots, the thumb and the web between
// them, which are parts pushed into each other: near a join each takes some
// of the others' direction, so the light runs on over it (it drew a hard line
// round the ball of the thumb and round every finger's root).
const JOIN = 0.0085; // m
function joinNormals(parts) {
  const near = [];
  parts.forEach((p, k) => {
    for (let i = 0; i < p.n.length; i += 3) {
      const a = p.sk[i];
      if ((a === 0 || a === 13 || p.sk[i + 1] === 0 || p.sk[i + 1] === 13) && p.p[i + 1] > 0.004) near.push([k, i]);
    }
  });
  const out = [];
  for (const [k, i] of near) {
    const A = parts[k];
    let x = A.n[i];
    let y = A.n[i + 1];
    let z = A.n[i + 2];
    const [n0, n1, n2] = [x, y, z];
    for (const [l, j] of near) {
      if (l === k) continue;
      const B = parts[l];
      const d = Math.hypot(A.p[i] - B.p[j], A.p[i + 1] - B.p[j + 1], A.p[i + 2] - B.p[j + 2]);
      if (d >= JOIN) continue;
      const dot = n0 * B.n[j] + n1 * B.n[j + 1] + n2 * B.n[j + 2];
      if (dot <= 0.15) continue;
      const w = 0.8 * dot * (1 - d / JOIN) ** 2;
      x += w * B.n[j];
      y += w * B.n[j + 1];
      z += w * B.n[j + 2];
    }
    const l = Math.hypot(x, y, z) || 1;
    out.push(x / l, y / l, z / l);
  }
  near.forEach(([k, i], m) => {
    for (let c = 0; c < 3; c++) parts[k].n[i + c] = out[m * 3 + c];
  });
}

// The mesh in the bind pose, in grip space, with the skin attribute
// (boneA, boneB, weightA).
function buildGeometry(hand, kind, bind) {
  const parts = [palmPart(CUP[kind]), bandPart(), forearmPart()];
  for (const ch of poseChains(bind)) {
    const opts = ch.web ? { cols: 8, interior: ch.interior, nail: false, depth: ch.depth, web: true } : { at: FINGER_AT, interior: ch.interior, thumb: !!ch.thumb, gaps: ch.gaps };
    parts.push(tubePart(ch.J, ch.rad, ch.S, ch.bones, opts));
  }
  joinNormals([parts[0], ...parts.slice(3)]);
  let nv = 0;
  let ni = 0;
  for (const p of parts) (nv += p.p.length / 3), (ni += p.idx.length);
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 4);
  const uv = new Float32Array(nv * 2);
  const sk = new Float32Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const t = HAND_T[kind];
  const mx = hand === 'left' ? -1 : 1; // the left hand: mirrored in grip x
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const n = p.p.length / 3;
    for (let i = 0; i < n; i++) {
      const x = p.p[i * 3];
      const y = p.p[i * 3 + 1];
      const z = p.p[i * 3 + 2];
      // hand (x, y, z) -> grip (z, -y, x) + t
      pos[(vo + i) * 3] = mx * (z + t.x);
      pos[(vo + i) * 3 + 1] = -y + t.y;
      pos[(vo + i) * 3 + 2] = x + t.z;
      nrm[(vo + i) * 3] = mx * p.n[i * 3 + 2];
      nrm[(vo + i) * 3 + 1] = -p.n[i * 3 + 1];
      nrm[(vo + i) * 3 + 2] = p.n[i * 3];
      for (let k = 0; k < 3; k++) sk[(vo + i) * 3 + k] = p.sk[i * 3 + k];
      for (let k = 0; k < 4; k++) col[(vo + i) * 4 + k] = p.c[i * 4 + k];
      uv[(vo + i) * 2] = p.uv[i * 2];
      uv[(vo + i) * 2 + 1] = p.uv[i * 2 + 1];
    }
    // (x,y,z) -> (z,-y,x) is a proper rotation; the left hand's mirror in
    // x flips the winding
    const flip = hand === 'left';
    for (let k = 0; k < p.idx.length; k += 3) {
      idx[io + k] = p.idx[k] + vo;
      idx[io + k + 1] = p.idx[k + (flip ? 2 : 1)] + vo;
      idx[io + k + 2] = p.idx[k + (flip ? 1 : 2)] + vo;
    }
    vo += n;
    io += p.idx.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4)); // (paint weights, and the forearm's fade in alpha)
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('handSkin', new THREE.BufferAttribute(sk, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  g.name = `hand-${hand}-${kind}`;
  return g;
}

// ------------------------------------------------------------ the rig --
// out = slerp(a, b, _w[0]) (out may be a). The weight comes through a typed
// array so the call takes no double (see HandRig.update).
const _w = new Float64Array(1);
function slerpW(out, a, b) {
  const t = _w[0];
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cos = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  let ka = 1 - t;
  let kb = t;
  if (cos < 0.9995) {
    const th = Math.acos(cos);
    const sn = Math.sin(th);
    ka = Math.sin((1 - t) * th) / sn;
    kb = Math.sin(t * th) / sn;
  }
  let x = ka * a.x + kb * bx;
  let y = ka * a.y + kb * by;
  let z = ka * a.z + kb * bz;
  let w = ka * a.w + kb * bw;
  const l = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
  x /= l;
  y /= l;
  z /= l;
  w /= l;
  // (assigning the private fields: Quaternion's setters call back)
  out._x = x;
  out._y = y;
  out._z = z;
  out._w = w;
}


// Scratch (the rig's update allocates nothing).
const _F = new THREE.Matrix4();
const _K = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _o = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);

// The wrist (hand frame), the arm behind it (m) and how far a wrist bends:
// back and forth, toward the little finger and toward the thumb (a few
// degrees over the textbook's 70 / 35 / 20: the hand gives on the handle
// too); the arm fades over the last of these beyond that.
const WRIST_Y = -0.004;
const WRIST = new THREE.Vector3(0, WRIST_Y, 0);
const ELBOW = Object.freeze({ fore: 0.26, upper: 0.29 });
export const WRIST_RANGE = Object.freeze({ flex: 75 * DEG, ulnar: 42 * DEG, radial: 30 * DEG, fade: 28 * DEG });
export const ARM_TAU = 0.05; // s: the forearm's response

// The bones of a hand, its inputs and the 17 skinning matrices (grip space)
// the shader reads.
//   setInput(trigger, squeeze, thumbTouch)  the controller, 0..1 analog
//   readInput({trigger, squeeze, thumb})    the same, per frame (no boxing)
//   setHolding(bool)                        the serve ball is in this hand
//   update(dt)                              follow the inputs, pose, write
//                                           the matrices (no allocation)
//   snap()                                  jump to the inputs at once
// Off hand: index = trigger; middle, ring, little = squeeze; thumb =
// max(squeeze, 0.6 x trigger, 0.45 if the thumb rests on a stick / button /
// thumbrest): squeezing closes the thumb over the fingers, a resting thumb
// lies part way down, a lifted thumb stands relaxed. While holding the ball
// no joint closes past the cup (the ball is in the way), and the hand blends
// to the cup over CUP_IN; once the ball has left it blends back over
// CUP_OUT. Racket hand: index between lifted (MCP 14° open) and wrapped
// with the trigger, the other fingers and the thumb from a few degrees open
// to on the handle with squeeze (RACKET_LOOSE).
export class HandRig {
  constructor(hand, kind, geometry) {
    this.hand = hand;
    this.kind = kind; // 'racket' | 'off'
    this.geometry = geometry;
    this.bones = new Float32Array(HAND_BONES * 16); // the uniform's data
    this.trigger = 0; // targets
    this.squeeze = 0;
    this.thumbTouch = false;
    this.holding = false;
    this.t = 0; // smoothed index (trigger)
    this.s = 0; // smoothed squeeze
    this.h = 0; // smoothed thumb
    this.cup = 0; // 0..1 linear ramp of the ball cup (shown through smoothstep)
    this.angles = new Float64Array(16); // the pose shown: per finger [spread, a1, a2, a3]
    this.thumbQ = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
    this.hBall = 1; // the thumb's limit (0..1 of its open -> fist path) with the ball in the hand
    const names = kind === 'racket' ? ['gripLoose', 'grip'] : ['open', 'fist', 'cup'];
    this.poses = {};
    for (const n of names) this.poses[n] = rigPose(solvePose(n));
    // hand frame -> grip space (G) and back
    const T = HAND_T[kind];
    const mx = hand === 'left' ? -1 : 1;
    this.G = new THREE.Matrix4().set(0, 0, mx, mx * T.x, 0, -1, 0, T.y, 1, 0, 0, T.z, 0, 0, 0, 1);
    const Ginv = this.G.clone().invert();
    this.Ginv = Ginv;
    // the forearm: which way it goes from the wrist (hand frame, unit), how
    // much of it shows, the time since it was last aimed
    this.arm = new Float64Array([0, -1, 0, 1, 0]);
    this.aimed = false;
    // per bone: (bind frame)^-1 x G^-1, so matrix = G x frame x bindInv
    const bind = this.poses[kind === 'racket' ? 'grip' : 'cup'];
    this._shown = { f: this.angles, tq: this.thumbQ, lm: new Float64Array(1) }; // the pose shown, for _frames
    // writes bone b's matrix into the uniform (made once: a closure created
    // in the frame path is garbage every frame)
    const out = this.bones;
    const G = this.G;
    const inv = (this.bindInv = []);
    this._writeBone = (b, F) => _K.multiplyMatrices(G, F).multiply(inv[b]).toArray(out, b * 16);
    this._frames(bind, (b, F) => {
      this.bindInv[b] = F.clone().invert().multiply(Ginv);
    });
    this.bindInv[0] = new THREE.Matrix4().identity();
    this.snap();
  }

  setInput(trigger = 0, squeeze = 0, thumbTouch = false) {
    this.trigger = Math.min(1, Math.max(0, trigger || 0));
    this.squeeze = Math.min(1, Math.max(0, squeeze || 0));
    this.thumbTouch = !!thumbTouch;
  }

  // The same from a controller's button state {trigger, squeeze, thumb}
  // (XRInput's hand, HumanShell's off / racketButtons; null: released),
  // without passing numbers (the per-frame path: see update).
  readInput(src) {
    if (!src) {
      this.trigger = this.squeeze = 0;
      this.thumbTouch = false;
      return;
    }
    this.trigger = Math.min(1, Math.max(0, src.trigger || 0));
    this.squeeze = Math.min(1, Math.max(0, src.squeeze || 0));
    this.thumbTouch = !!src.thumb;
  }

  setHolding(holding) {
    this.holding = !!holding && this.kind === 'off';
  }

  // Per frame. Everything from here down is written so that no call takes
  // or returns a double: V8 boxes those when it does not inline the call
  // (it often does not in functions this size), and the Quest's GC then
  // collects the garbage mid-rally. Blend weights go through _w.
  update(dt) {
    if (dt > 0) {
      this.arm[4] += dt;
      const k = 1 - Math.exp(-dt / FINGER_TAU);
      this.t += (this.trigger - this.t) * k;
      this.s += (this.squeeze - this.s) * k;
      // the thumb: the racket hand's follows the grip; the off hand's
      // max(squeeze, 0.6 x trigger, 0.45 resting on the controller)
      const ht = this.kind === 'racket' ? this.squeeze : Math.max(this.squeeze, 0.6 * this.trigger, this.thumbTouch ? 0.45 : 0);
      this.h += (ht - this.h) * k;
      if (this.holding) this.cup = Math.min(1, this.cup + dt / CUP_IN);
      else this.cup = Math.max(0, this.cup - dt / CUP_OUT);
    }
    this._pose();
  }

  snap() {
    this.t = this.trigger;
    this.s = this.squeeze;
    this.h = this.kind === 'racket' ? this.squeeze : Math.max(this.squeeze, 0.6 * this.trigger, this.thumbTouch ? 0.45 : 0);
    this.cup = this.holding ? 1 : 0;
    this._pose();
  }

  // The pose from the smoothed inputs, then the matrices.
  _pose() {
    const A = this.angles;
    const P = this.poses;
    const tq = this.thumbQ;
    const L = this._shown.lm;
    const t = this.t;
    const s = this.s;
    if (this.kind === 'racket') {
      const a = P.gripLoose;
      const b = P.grip;
      for (let i = 0; i < 16; i++) A[i] = a.f[i] + (b.f[i] - a.f[i]) * (i < 4 ? t : s);
      _w[0] = s;
      for (let k = 0; k < 3; k++) slerpW(tq[k], a.tq[k], b.tq[k]);
      L[0] = a.lm[0] + (b.lm[0] - a.lm[0]) * s;
    } else {
      const o = P.open;
      const f = P.fist;
      const c = P.cup;
      for (let i = 0; i < 16; i++) A[i] = o.f[i] + (f.f[i] - o.f[i]) * (i < 4 ? t : s);
      let h = this.h;
      if (this.holding) {
        // the ball is in the way: nothing closes past the cup
        // (and the fingers keep the cup's spread, or a closing little finger
        // would swing into the ball's plane)
        for (let i = 0; i < 16; i++) if (i % 4 === 0 || A[i] > c.f[i]) A[i] = c.f[i];
        if (h > this.hBall) h = this.hBall;
      }
      _w[0] = h;
      for (let k = 0; k < 3; k++) slerpW(tq[k], o.tq[k], f.tq[k]);
      L[0] = o.lm[0] + (f.lm[0] - o.lm[0]) * h;
      const u = Math.min(1, Math.max(0, this.cup));
      const w = u * u * (3 - 2 * u);
      if (w > 0) {
        for (let i = 0; i < 16; i++) A[i] += (c.f[i] - A[i]) * w;
        _w[0] = w;
        for (let k = 0; k < 3; k++) slerpW(tq[k], tq[k], c.tq[k]);
        L[0] += (c.lm[0] - L[0]) * w;
      }
      if (this.holding) this._ballContact();
    }
    this._write();
  }

  _ballContact() {
    ballContact(this.angles, this.poses.open.f);
  }

  // Bone frames (hand frame) for a pose {f: finger params, tq: thumb
  // locals, lm: thumb metacarpal length}: calls fn(bone, frameMatrix) for
  // bones 1..15 (the matrix is scratch).
  _frames(pose, fn) {
    const f = pose.f;
    const tq = pose.tq;
    const lm = pose.lm[0];
    // (plain element arithmetic: a Vector3 / Matrix4 method taking doubles,
    // left un-inlined in a function this size, boxes them: garbage)
    const e = _F.elements;
    for (let i = 0; i < 4; i++) {
      const F = FINGERS[i];
      const sp = f[i * 4];
      const dx = Math.sin(sp);
      const dy = Math.cos(sp);
      // X = S = D x N with N = (0, 0, -1): (-dy, dx, 0)
      let ox = F.mcp.x;
      let oy = F.mcp.y;
      let oz = F.mcp.z;
      let phi = 0;
      for (let k = 0; k < 3; k++) {
        phi += f[i * 4 + 1 + k];
        const c = Math.cos(phi);
        const s = Math.sin(phi);
        // Y = D cos + N sin; Z = X x Y
        const yx = dx * c;
        const yy = dy * c;
        const yz = -s;
        e[0] = -dy;
        e[1] = dx;
        e[2] = 0;
        e[3] = 0;
        e[4] = yx;
        e[5] = yy;
        e[6] = yz;
        e[7] = 0;
        e[8] = dx * yz;
        e[9] = dy * yz;
        e[10] = -dy * yy - dx * yx;
        e[11] = 0;
        e[12] = ox;
        e[13] = oy;
        e[14] = oz;
        e[15] = 1;
        fn(1 + i * 3 + k, _F);
        const L = F.len[k];
        ox += yx * L;
        oy += yy * L;
        oz += yz * L;
      }
    }
    // thumb
    _qa.copy(tq[0]);
    _o.copy(THUMB.cmc);
    _F.compose(_o, _qa, _one);
    fn(13, _F);
    // the next joint: len along the bone's +Y (inline: no double arguments)
    let q = _qa;
    let len = lm;
    _o.x += len * 2 * (q.x * q.y - q.w * q.z);
    _o.y += len * (1 - 2 * (q.x * q.x + q.z * q.z));
    _o.z += len * 2 * (q.y * q.z + q.w * q.x);
    _qb.multiplyQuaternions(_qa, tq[1]);
    _F.compose(_o, _qb, _one);
    fn(14, _F);
    q = _qb;
    len = THUMB.len[1];
    _o.x += len * 2 * (q.x * q.y - q.w * q.z);
    _o.y += len * (1 - 2 * (q.x * q.x + q.z * q.z));
    _o.z += len * 2 * (q.y * q.z + q.w * q.x);
    _qc.multiplyQuaternions(_qb, tq[2]);
    _F.compose(_o, _qc, _one);
    fn(15, _F);
  }

  _write() {
    _K.identity().toArray(this.bones, 0);
    // (its last row: the middle of the forearm across, for ARM_GLSL)
    this.bones[3] = this.G.elements[8] * BAND.cz + this.G.elements[12];
    this.bones[11] = this.G.elements[2] * BAND.cx + this.G.elements[14];
    this._frames(this._shown, this._writeBone);
    this._writeArm();
  }

  // The forearm, aimed from the wrist at where the elbow must be. Called as
  // the hand is drawn (onBeforeRender): hand is its world matrix, head the
  // camera's. The shoulder is guessed from the head (turned part of the way
  // to where the hand is), the elbow is where two arm bones meet between it
  // and the wrist, below and to the side, and rather where the hand's own
  // direction puts it. The wrist bends no further than a wrist does; from
  // there on (a controller held some other way) the arm ends sooner behind the
  // band. No allocation, no doubles passed.
  aimArm(hand, head) {
    const A = this.arm;
    const dt = A[4];
    if (this.aimed && dt <= 0) return;
    const e = hand.elements;
    const h = head.elements;
    const mx = this.hand === 'left' ? -1 : 1;
    const T = HAND_T[this.kind];
    // where the eye is, in the hand's own space, for the cut of the fade (ARM_GLSL): one eye's for both, as
    // the arm in both is one arm
    const B = this.bones;
    const qx = h[12] - e[12];
    const qy = h[13] - e[13];
    const qz = h[14] - e[14];
    B[ARM_BONE * 16 + 3] = e[0] * qx + e[1] * qy + e[2] * qz;
    B[ARM_BONE * 16 + 7] = e[4] * qx + e[5] * qy + e[6] * qz;
    B[ARM_BONE * 16 + 11] = e[8] * qx + e[9] * qy + e[10] * qz;
    // the wrist (world), from the head
    const px = mx * T.x;
    const py = T.y - WRIST_Y;
    const pz = T.z;
    const wx = e[0] * px + e[4] * py + e[8] * pz + e[12] - h[12];
    const wy = e[1] * px + e[5] * py + e[9] * pz + e[13] - h[13];
    const wz = e[2] * px + e[6] * py + e[10] * pz + e[14] - h[14];
    if (wx * wx + wy * wy + wz * wz > 1.4 * 1.4) return; // (seen by some other camera)
    // which way the shoulders face: the head's heading, drawn toward the hand
    let l = Math.sqrt(h[0] * h[0] + h[2] * h[2]) || 1;
    let fx = h[2] / l;
    let fz = -h[0] / l;
    fx += wx * 1.3;
    fz += wz * 1.3;
    l = Math.sqrt(fx * fx + fz * fz) || 1;
    fx /= l;
    fz /= l;
    // shoulder -> wrist (the neck is behind the eyes, the shoulder below and beside it)
    let dx = wx - 0.07 * h[8] + 0.18 * mx * fz;
    let dy = wy - 0.07 * h[9] + 0.22;
    let dz = wz - 0.07 * h[10] - 0.18 * mx * fx;
    const L = Math.max(0.06, Math.sqrt(dx * dx + dy * dy + dz * dz));
    dx /= L;
    dy /= L;
    dz /= L;
    // the elbow: ELBOW.fore from the wrist, back along that line by a, off it by b
    const a = Math.min(ELBOW.fore, Math.max(-ELBOW.fore, (ELBOW.fore * ELBOW.fore - ELBOW.upper * ELBOW.upper + L * L) / (2 * L)));
    const b = Math.sqrt(ELBOW.fore * ELBOW.fore - a * a);
    // off it toward: down, out and back a little, and the hand's own direction
    let ox = 1.6 * e[4] - 0.25 * mx * fz - 0.15 * fx;
    let oy = 1.6 * e[5] - 0.7;
    let oz = 1.6 * e[6] + 0.25 * mx * fx - 0.15 * fz;
    const along = ox * dx + oy * dy + oz * dz;
    ox -= along * dx;
    oy -= along * dy;
    oz -= along * dz;
    l = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1;
    const vx = (b * ox) / l - a * dx;
    const vy = (b * oy) / l - a * dy;
    const vz = (b * oz) / l - a * dz;
    // in the hand frame (x = grip z, y = -grip y, z = grip x, mirrored)
    let x = e[8] * vx + e[9] * vy + e[10] * vz;
    let y = -(e[4] * vx + e[5] * vy + e[6] * vz);
    let z = mx * (e[0] * vx + e[1] * vy + e[2] * vz);
    l = Math.sqrt(x * x + y * y + z * z) || 1;
    x /= l;
    y /= l;
    z /= l;
    // the wrist's range
    const bend = Math.acos(y < -1 ? 1 : y > 1 ? -1 : -y);
    const s = Math.sqrt(x * x + z * z);
    let show = 1;
    if (s > 1e-5) {
      const ux = x / s / (x > 0 ? WRIST_RANGE.ulnar : WRIST_RANGE.radial);
      const uz = z / s / WRIST_RANGE.flex;
      const most = 1 / Math.sqrt(ux * ux + uz * uz);
      if (bend > most) {
        show = 1 - (bend - most) / WRIST_RANGE.fade;
        show = show < 0 ? 0 : show * show * (3 - 2 * show);
        const sn = Math.sin(most);
        x = (x / s) * sn;
        z = (z / s) * sn;
        y = -Math.cos(most);
      }
    }
    const k = this.aimed ? 1 - Math.exp(-dt / ARM_TAU) : 1;
    this.aimed = true;
    A[4] = 0;
    A[0] += (x - A[0]) * k;
    A[1] += (y - A[1]) * k;
    A[2] += (z - A[2]) * k;
    l = Math.sqrt(A[0] * A[0] + A[1] * A[1] + A[2] * A[2]);
    if (l < 1e-3) {
      A[0] = A[2] = 0;
      A[1] = -1;
      l = 1;
    }
    A[0] /= l;
    A[1] /= l;
    A[2] /= l;
    A[3] += (show - A[3]) * k;
    this._writeArm();
  }

  // Bone 16: the shortest turn from the hand's own line (-y) to the arm's, about the wrist
  _writeArm() {
    const A = this.arm;
    const qx = -A[2];
    const qz = A[0];
    const qw = Math.max(1e-3, 1 - A[1]);
    const n = 1 / Math.sqrt(qx * qx + qz * qz + qw * qw);
    _qa._x = qx * n;
    _qa._y = 0;
    _qa._z = qz * n;
    _qa._w = qw * n;
    _o.copy(WRIST).applyQuaternion(_qa);
    _o.x = WRIST.x - _o.x;
    _o.y = WRIST.y - _o.y;
    _o.z = WRIST.z - _o.z;
    _F.compose(_o, _qa, _one);
    const B = this.bones;
    const i = ARM_BONE * 16;
    const ex = B[i + 3];
    const ey = B[i + 7];
    const ez = B[i + 11];
    _K.multiplyMatrices(this.G, _F).multiply(this.Ginv).toArray(B, i);
    // (its last row: the eye, and how much of the arm there is)
    B[i + 3] = ex;
    B[i + 7] = ey;
    B[i + 11] = ez;
    B[i + 15] = A[3];
  }

  // CPU skinning of vertex i (tests, previews, bounds): out in grip space.
  skinned(i, out = new THREE.Vector3()) {
    const g = this.geometry;
    const p = g.attributes.position;
    const sk = g.attributes.handSkin.array;
    const a = sk[i * 3];
    const b = sk[i * 3 + 1];
    const w = sk[i * 3 + 2];
    const m = this.bones;
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const tr = (o, r) => m[o + r] * x + m[o + 4 + r] * y + m[o + 8 + r] * z + m[o + 12 + r];
    const oa = a * 16;
    const ob = b * 16;
    out.set(w * tr(oa, 0) + (1 - w) * tr(ob, 0), w * tr(oa, 1) + (1 - w) * tr(ob, 1), w * tr(oa, 2) + (1 - w) * tr(ob, 2));
    return out;
  }
}

// ---------------------------------------------------------- material --
// MeshStandardMaterial with the skinning and the tone in onBeforeCompile:
// one program for both hands (customProgramCacheKey), its uniforms per
// material.
// Vertex: the bones; and how solid the arm is (bone 16's last element: 1, or
// less where its hand is turned further than a wrist: then it ends sooner)
// The fade runs along the arm as the eye sees it, not from ring to ring: a ring is a circle, seen aslant its near side
// lies further along than its two ends, and the arm ended in a V with nothing between its sides. (lean: radii along the
// arm for one radius toward the eye.)
const f3 = (x) => x.toFixed(4);
const ARM_GLSL = `
float armShort = uHandBones[${ARM_BONE}][3].w;
bool isArm = handSkin.x > ${ARM_BONE - 1}.5;
if (isArm && handSkin.z > 0.5) transformed.y -= (1.0 - armShort) * ${f3(FOREARM.short)};
transformed = (handM * vec4(transformed, 1.0)).xyz;
if (isArm) {
  if (handSkin.z > 0.5) {
    vec3 armAxis = normalize((modelViewMatrix * vec4(handM[1].xyz, 0.0)).xyz);
    vec3 armEye = normalize((modelViewMatrix * vec4(transformed, 1.0)).xyz);
    vColor.a = smoothstep(${f3(FOREARM.endShows[0])}, ${f3(FOREARM.endShows[1])}, -dot(armAxis, armEye));
    if (vColor.a < 0.01) transformed = handM[3].xyz; // (folded away: it drew a line through the fading walls)
  } else {
    vec3 armOut = normalize(handM[1].xyz);
    vec3 armMid = (handM * vec4(uHandBones[0][0].w, position.y, uHandBones[0][2].w, 1.0)).xyz;
    vec3 armEye = normalize(vec3(handM[0].w, handM[1].w, handM[2].w) - armMid);
    float along = dot(armOut, armEye);
    vec3 facing = armEye - along * armOut;
    float across = max(length(facing), 1e-3);
    float lean = clamp(along / across, -${f3(FOREARM.lean)}, ${f3(FOREARM.lean)}) * (1.0 - smoothstep(0.88, ${f3(FOREARM.endShows[0])}, along)); // (and none when it is seen end on)
    float sooner = max(0.0, lean) * ${f3(FOREARM.radius)} - lean * dot(transformed - armMid, facing) / across;
    vColor.a -= ((1.0 - armShort) * ${f3(FOREARM.short)} + sooner) * ${f3(1 / FOREARM.fade)}; // (over 1 or under 0 till the pixel: straight between the rings)
  }
}`;
// The light is nearLit.js's (perf pass 7), and the skin's own: (final round: one skin, one light, as the bodies': the
// sun reaches round the edge of the shade, reddened, and the court lights what faces it. Without them the
// shaded side of the arm was half as bright as the hand)
// vertex colour = paint weights: palm, nail, shade, and how solid the arm is; the band (texture rows below the white
// skin texels) takes the band colour.
// (Perf pass 7 also tried the fade as MSAA coverage, the hand opaque and drawn first: a stipple against the dark walls.)
const HAND_FRAG = `
uniform sampler2D map;
uniform vec3 uHandSkin;
uniform vec3 uHandPalm;
uniform vec3 uHandNail;
uniform vec3 uHandBand;
varying vec4 vColor;
varying vec2 vMapUv;
${NEAR_LIT_PARS}
void main() {
  float a = clamp(vColor.a, 0.0, 1.0);
  a = a * a * (3.0 - 2.0 * a); // (no discard: what is under 1 % is folded away in the vertex shader)
  vec3 color = texture2D(map, vMapUv).rgb * mix(uHandBand, mix(mix(uHandSkin, uHandPalm, vColor.r), uHandNail, vColor.g), step(0.9, vMapUv.y)) * vColor.b;
  vec3 normal = normalize(vNormal);
  ReflectedLight reflectedLight = nearLit(normal, color, 0.64, 0.0);
  ${NEAR_LIT_SHADE}
#if NUM_DIR_LIGHTS > 0
  float nl = dot(normal, directionalLights[0].direction);
  float round = saturate((nl + 0.6) / 1.6) - saturate(nl);
  reflectedLight.directDiffuse += round * vec3(1.0, 0.62, 0.48) * directionalLights[0].color * color * RECIPROCAL_PI;
#endif
#if NUM_HEMI_LIGHTS > 0
  float down = 0.5 - 0.5 * dot(normal, hemisphereLights[0].direction);
  reflectedLight.indirectDiffuse += (0.25 + 0.55 * down) * hemisphereLights[0].groundColor * vec3(1.25, 0.98, 0.9) * color;
#endif
  gl_FragColor = vec4(reflectedLight.directDiffuse + reflectedLight.directSpecular + reflectedLight.indirectDiffuse, a);
  ${NEAR_LIT_OUT}
}
`;
function handMaterial(rig, tone) {
  // (polish pass 2 review: blended, so the forearm fades out instead of
  // breaking up into dots. Everything but the fade is at alpha 1 and writes
  // depth; the hand is the nearest thing there is and draws after the
  // opaque scene. One mesh, one draw, one program, as before)
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: handTexture(), roughness: 0.64, metalness: 0, transparent: true });
  mat.name = 'hand';
  const cols = toneColors(tone);
  const u = {
    uHandBones: { value: rig.bones },
    uHandSkin: { value: cols.skin },
    uHandPalm: { value: cols.palm },
    uHandNail: { value: cols.nail },
    uHandBand: { value: new THREE.Color(HAND_LOOK.band) },
  };
  mat.userData.handUniforms = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <skinning_pars_vertex>', '#include <skinning_pars_vertex>\nuniform mat4 uHandBones[17];\nattribute vec3 handSkin;')
      .replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nmat4 handM = uHandBones[int(handSkin.x + 0.5)] * handSkin.z + uHandBones[int(handSkin.y + 0.5)] * (1.0 - handSkin.z);\nobjectNormal = mat3(handM) * objectNormal;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + ARM_GLSL);
    addCharShade(shader); // round 8: the session's shade on your hands (no rim)
    shader.fragmentShader = HAND_FRAG;
  };
  mat.customProgramCacheKey = () => 'tvr-hand-skin-7';
  return mat;
}

// Change a hand's skin tone (a uniform: nothing rebuilt, nothing uploaded).
export function setHandTone(group, tone) {
  const mesh = group.userData.mesh;
  const u = mesh && mesh.material.userData.handUniforms;
  if (!u) return;
  toneColors(tone, { skin: u.uHandSkin.value, palm: u.uHandPalm.value, nail: u.uHandNail.value });
  group.userData.tone = tone;
}

// (drawn from the player's eyes: both matrices are this frame's, and the bone
// goes up with the rest of the hand's uniforms)
function aimArmAt(renderer, scene, camera) {
  this.parent.userData.rig.aimArm(this.matrixWorld, camera.matrixWorld);
}

// hand: 'left' | 'right'. pose: 'grip' (the racket hand round the handle),
// 'open' or 'hold' (the off hand, open or cupped round the ball). tone: a
// HAND_TONES id (or color: a skin hex). cuffColor: the sweatband's tint.
// Returns a Group in grip space holding one Mesh; group.userData.rig is its
// HandRig (call rig.setInput / setHolding / update each frame).
export function createHandMesh(hand = 'left', { pose = 'open', tone = DEFAULT_HAND_TONE, color = null, cuffColor = HAND_LOOK.band } = {}) {
  const kind = pose === 'grip' ? 'racket' : 'off';
  const bind = solvePose(kind === 'racket' ? 'grip' : 'cup');
  const geometry = buildGeometry(hand, kind, bind);
  const rig = new HandRig(hand, kind, geometry);
  if (kind === 'off') {
    rig.hBall = thumbBallLimit(rig);
    rig.setHolding(pose === 'hold');
    rig.snap();
  }
  setBounds(rig);
  const mat = handMaterial(rig, color !== null ? color : tone);
  mat.userData.handUniforms.uHandBand.value.setHex(cuffColor);
  const mesh = new THREE.Mesh(geometry, mat);
  // after the blended things of the scene (marks 1, shadows 1-3, ball streak
  // 4, impacts, glow 11), before the interface (898+): the fading forearm
  // writes depth and would otherwise cut them out behind it
  mesh.renderOrder = 12;
  mesh.onBeforeRender = aimArmAt;
  mesh.name = `hand-${hand}-${kind}`;
  const group = new THREE.Group();
  group.name = `hand-${hand}-${kind}-grip`;
  group.add(mesh);
  group.userData.rig = rig;
  group.userData.mesh = mesh;
  group.userData.kind = kind;
  group.userData.tone = color !== null ? null : tone;
  return group;
}

// The largest thumb closure (0..1 along open -> fist) that keeps the thumb
// clear of the held ball, with the fingers in the cup.
function thumbBallLimit(rig) {
  const g = rig.geometry;
  const sk = g.attributes.handSkin.array;
  const ball = BALL_OFFSET[rig.hand];
  const thumbVerts = [];
  for (let i = 0; i < g.attributes.position.count; i++) if (sk[i * 3] >= 13 || sk[i * 3 + 1] >= 13) thumbVerts.push(i);
  const saved = [rig.trigger, rig.squeeze, rig.thumbTouch, rig.holding];
  rig.hBall = 1;
  rig.setHolding(false);
  let limit = 0;
  const p = new THREE.Vector3();
  for (let k = 0; k <= 20; k++) {
    rig.h = k / 20;
    rig.t = rig.s = 0;
    rig.cup = 0;
    rig._pose();
    let min = Infinity;
    for (const i of thumbVerts) min = Math.min(min, rig.skinned(i, p).distanceTo(ball));
    if (min < BALL.radius + 0.0003) break;
    limit = k / 20;
  }
  [rig.trigger, rig.squeeze, rig.thumbTouch, rig.holding] = saved;
  return limit;
}

// Bounds covering every pose the hand can show (frustum culling).
function setBounds(rig) {
  const g = rig.geometry;
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  const states = rig.kind === 'racket' ? [[0, 0], [1, 1], [0, 1], [1, 0]] : [[0, 0, false], [1, 1, false], [1, 0, false], [0, 1, false], [0, 0, true]];
  const saved = [rig.trigger, rig.squeeze, rig.holding];
  for (const [t, s, hold] of states) {
    rig.setInput(t, s, false);
    rig.setHolding(!!hold);
    rig.snap();
    for (let i = 0; i < g.attributes.position.count; i++) box.expandByPoint(rig.skinned(i, p));
  }
  rig.setInput(saved[0], saved[1], false);
  rig.setHolding(saved[2]);
  rig.snap();
  box.expandByScalar(0.3); // (the forearm swings about the wrist)
  g.boundingBox = box;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
}

// Snap a hand to a pose for a still (previews, tests): the off hand 'open'
// or 'hold', with optional inputs. Returns true if it changed.
// cup: show the ball-cup blend part way (0..1 of its ramp) instead of done.
export function setHandPose(group, pose, { trigger = 0, squeeze = 0, thumbTouch = false, cup = null } = {}) {
  const rig = group.userData.rig;
  if (!rig || (rig.kind === 'racket') !== (pose === 'grip')) return false;
  rig.setInput(trigger, squeeze, thumbTouch);
  rig.setHolding(pose === 'hold');
  rig.snap();
  if (cup !== null && rig.kind === 'off') {
    rig.cup = clamp(cup, 0, 1);
    rig.update(0);
  }
  return true;
}

// Free a hand's geometry and material. The shared sweatband texture stays.
export function disposeHandMesh(group) {
  const u = group.userData;
  if (u.mesh) {
    u.mesh.geometry.dispose();
    u.mesh.material.dispose();
  }
}

// ------------------------------------------------------- racket mounting --

const _yAxis = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
// RacketRig's nominal mount basis (racket X = -grip Y, Y = -grip Z, Z = +grip X)
const BASIS_INV = new THREE.Quaternion()
  .setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)))
  .invert();
const _qr = new THREE.Quaternion();
const _pm = new THREE.Vector3();

// Where the racket hand sits in the RACKET frame: handWorld = racketWorld x
// gripHandMount(hand, trims). The hand's origin is the palm point on the
// handle (racket y = gripOriginY - offset, i.e. exactly the controller's grip
// origin), it follows the pitch trim so the handle always runs straight
// through the fist, and it ignores the roll trim (the handle turns inside a
// round fist, so the hand keeps the real palm's orientation). With zero
// pitch the hand is exactly on the controller's grip pose. Mirrors
// racketRig.mountPose's conventions (roll sign per hand, slide clamp).
export function gripHandMount(hand = 'right', trims = {}, out = new THREE.Matrix4()) {
  const rollDeg = (trims && trims.rollDeg) || 0;
  const offsetMm = (trims && trims.offsetMm) || 0;
  const handSign = hand === 'left' ? 1 : -1;
  _qr.setFromAxisAngle(_yAxis, -handSign * rollDeg * DEG).multiply(BASIS_INV);
  const gripY = Math.min(0.19, Math.max(0.02, RACKET.gripOriginY - offsetMm / 1000));
  return out.compose(_pm.set(0, gripY, 0), _qr, ONE);
}
