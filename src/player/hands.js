// The player's two hands, built in WebXR GRIP space so they can be posed
// straight from a controller's grip pose. Three poses:
//   'grip'  the racket hand: a fist wrapped round the racket handle
//   'hold'  the off hand with the ball: fingers cupped round it for the toss
//   'open'  the off hand without the ball: relaxed and open
// Each hand is ONE mesh (one draw call): a bare hand in a natural skin tone
// ending in a towelling sweatband, one geometry per pose. The off hand swaps
// between its 'hold' and 'open' geometries (setHandPose) on the same mesh
// and material, so the swap costs no draw call and compiles nothing.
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
//   - the fingers are posed by a contact solver: each joint flexes until the
//     phalanx touches the object (the handle for 'grip', the ball for
//     'hold'), within real joint limits; 'open' uses relaxed angles;
//   - the sweatband is a closed rounded band round the wrist, 6.5 cm long,
//     textured with ribbed towelling and the event emblem; its forearm end is
//     closed, so the hand looks finished from every angle.
// The hand frame maps to grip space by (x, y, z) -> (z, -y, x) plus a
// per-pose offset (palm on the handle / ball in the fingers); the left hand
// is the right one mirrored in grip x.
//
// The racket hand's fist hugs a handle of radius GRIP_HANDLE_RADIUS along Z:
// every finger stays tangent to (never deep inside) it. It is posed from the
// RACKET's pose, not the controller's, with gripHandMount(), so it stays on
// the handle whatever the alignment trims are (see there).
//
// Cost per hand: 1 draw call, ~2.8k triangles; one shared 256 x 128
// sweatband texture (skin samples its white corner), vertex colours (back of
// the hand, a lighter palm, nails, creases), MeshStandardMaterial lit by the
// scene's hemisphere + sun like the racket. Built once per hand change, never
// per frame.
import * as THREE from 'three';
import { BALL } from '../core/constants.js';
import { RACKET } from '../racket/racketSpec.js';
import { paintEmblem } from '../world/branding.js';

// Palm normal in grip space: -X for the right hand, +X for the left.
export const palmSign = (hand) => (hand === 'left' ? 1 : -1);

// The real hand on a Touch Plus sits a little toward the little finger from
// the grip origin (index on the trigger at z ≈ -0.026, little finger near
// z ≈ +0.055): the hands are centred there too.
const STACK_Z = 0.01;

// Where the ball's centre sits in grip space when held in the cupped 'hold'
// hand: in front of the palm, in the curled fingers. (The serve toss starts
// from here; it is part of the game's feel, not just the look.)
const PALM_SURFACE = 0.009; // palm skin is this far from the grip origin toward the palm side
export const BALL_OFFSET = Object.freeze({
  right: Object.freeze(new THREE.Vector3(-(PALM_SURFACE + BALL.radius + 0.003), -0.056, STACK_Z)),
  left: Object.freeze(new THREE.Vector3(PALM_SURFACE + BALL.radius + 0.003, -0.056, STACK_Z)),
});
export const ballOffset = (hand, out = new THREE.Vector3()) => out.copy(hand === 'left' ? BALL_OFFSET.left : BALL_OFFSET.right);

// The racket handle the 'grip' hand closes on: the octagonal pallet's
// corners (apothem 16.2 mm / cos 22.5°) plus an overgrip.
export const GRIP_HANDLE_RADIUS = RACKET.handle.apothem / Math.cos(Math.PI / 8) + 0.0005;

export const HAND_POSES = Object.freeze(['grip', 'hold', 'open']);

// Default look: a warm mid skin tone and a white towelling band.
export const HAND_LOOK = Object.freeze({ skin: 0xcf9a74, band: 0xffffff });

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DEG = Math.PI / 180;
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

// The palm loft: wrist (inside the band) to just short of the knuckle line.
const PALM_Y0 = -0.014;
const PALM_ROWS = 11;
const PALM_COLS = 18;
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
const BAND = { a: 0.0304, b: 0.0236, cx: -0.0004, cz: -0.0008, n: 2.3, cols: 18 };
// [y, scale]: the distal rim rolled in onto the skin, the body, the soft
// closed end (a rounded cushion, not a lid)
const BAND_PROFILE = [
  [0.0072, 0.6],
  [0.0068, 0.78],
  [0.0056, 0.9],
  [0.0036, 0.965],
  [0.001, 0.995],
  [-0.004, 1.0],
  [-0.025, 1.01],
  [-0.045, 1.0],
  [-0.0495, 0.985],
  [-0.0532, 0.93],
  [-0.0558, 0.8],
  [-0.0572, 0.58],
  [-0.0578, 0.3],
];
const BAND_END_Y = -0.058;
const BAND_END_RING = 9; // profile rings from here on are the closed end
const BAND_EDGE_Y = 0.0072; // where skin meets the band (a soft contact shadow there)

// Per pose: where the hand frame sits in grip space (hand point p maps to
// (p.z + t.x, -p.y + t.y, p.x + t.z)), and the palm's hollow.
//  grip: the handle (grip Z axis) lies across the palm at the distal crease,
//        2 mm into the flesh (hand y = 0.074, z = -0.028);
//  hold / open: the palm skin PALM_SURFACE from the origin on the palm side,
//        knuckles 3.2 cm in front of it, the ball (BALL_OFFSET) 2 cm past the
//        middle knuckle in the cupped fingers.
const POSE_T = {
  grip: V(0.028, 0.074, 0.015),
  hold: V(0.003, 0.06, 0.015),
  open: V(0.003, 0.06, 0.015),
};
const CUP = { grip: 0.0018, hold: 0.0042, open: 0.0028 };

const gripToHand = (p, t) => V(p.z - t.z, t.y - p.y, p.x - t.x);
const dirToHand = (d) => V(d.z, -d.y, d.x);

// ------------------------------------------------------------ colours --
// Linear-space colours for vertex paint (three converts the sRGB hex).
function palette(skinHex, bandHex) {
  const skin = new THREE.Color(skinHex);
  const hsl = { h: 0, s: 0, l: 0 };
  skin.getHSL(hsl);
  const palm = new THREE.Color().setHSL(hsl.h * 0.92, Math.min(1, hsl.s * 0.92), Math.min(0.92, hsl.l * 1.13 + 0.03));
  const crease = new THREE.Color().copy(skin).multiply(new THREE.Color(0.86, 0.78, 0.76));
  const knuckle = new THREE.Color().copy(skin).lerp(new THREE.Color(0xc77a6a), 0.18);
  const nail = new THREE.Color().copy(skin).lerp(new THREE.Color(0xf3d6cf), 0.62);
  const nailTip = new THREE.Color().copy(skin).lerp(new THREE.Color(0xfbf1ea), 0.82);
  const pulp = new THREE.Color().copy(palm).lerp(new THREE.Color(0xe9a39a), 0.18);
  const band = new THREE.Color(bandHex);
  const bandEnd = new THREE.Color().copy(band).multiplyScalar(0.8);
  return { skin, palm, crease, knuckle, nail, nailTip, pulp, band, bandEnd };
}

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
  // stretched in x to undo the texel aspect (0.38 mm across, 0.68 mm along)
  g.save();
  g.translate(TEX_W / 2, TEX_BAND0 + bandRows / 2);
  g.scale(1.75, 1);
  paintEmblem(g, 0, 0, 15, '#1b2d55');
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
// A part: positions, colours, uvs, triangle indices (local), normals
// computed from its own faces (area-weighted) and welded across seams.
class Part {
  constructor() {
    this.p = [];
    this.c = [];
    this.uv = [];
    this.idx = [];
    this.seams = []; // [i, j] vertex pairs at the same place (normals averaged)
    this.flip = false; // grid/fan winding: false when rows x columns faces outward
  }
  vert(pos, col, u, v) {
    this.p.push(pos.x, pos.y, pos.z);
    this.c.push(col.r, col.g, col.b);
    this.uv.push(u, v);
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

// ------------------------------------------------------------- palm --
function palmPart(pose, C) {
  const part = new Part();
  const cup = CUP[pose];
  const n = 2.6;
  const se = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / n);
  // the wrist end fills the band's rim; the heel is thick, the knuckles less
  const halfW = (v) => (v < 0.4 ? lerp(0.0278, 0.0396, smooth(v / 0.4)) : lerp(0.0396, 0.0374, smooth((v - 0.4) / 0.6)));
  const dorsal = (v) => lerp(0.0152, 0.0118, smooth(v / 0.7));
  const palmar = (v) => lerp(0.0178, 0.0116, smooth(v));
  const rings = [];
  // body rings v = 0..1, then three cap rings rounding over the knuckle end
  for (let r = 0; r < PALM_ROWS; r++) rings.push({ v: r / (PALM_ROWS - 1), cap: 0 });
  for (const phi of [32, 60, 82]) rings.push({ v: 1, cap: phi * DEG });
  const capLen = 0.0085;
  const col = new THREE.Color();
  for (const ring of rings) {
    const v = ring.v;
    const s = Math.cos(ring.cap);
    const a = halfW(v) * s;
    for (let j = 0; j < PALM_COLS; j++) {
      const th = (j / PALM_COLS) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const xn = se(cs);
      let x = -0.0008 + a * xn;
      let z = (sn >= 0 ? dorsal(v) : palmar(v)) * se(sn) * s;
      const palmSide = sn < 0 ? -se(sn) : 0; // 0..1 toward the palm
      // the hollow of the palm, deeper in the middle of the palm
      z += cup * (1 - xn * xn) * palmSide * Math.sin(Math.PI * clamp((v - 0.08) / 0.85, 0, 1)) * s;
      // hypothenar pad: the fleshy little-finger edge of the palm
      const hyp = smooth((xn - 0.2) / 0.6) * palmSide * Math.sin(Math.PI * clamp((v - 0.02) / 0.75, 0, 1));
      z -= 0.0026 * hyp * s;
      x += 0.0014 * hyp * s;
      // dorsal arch: the back of the hand is domed across
      if (sn > 0) z += 0.0012 * (1 - xn * xn) * sn * s;
      const y = PALM_Y0 + v * (knuckleY(x) - 0.0035 - PALM_Y0) + capLen * Math.sin(ring.cap);
      // colour: palm side lighter, a soft contact shadow at the band's edge
      col.copy(C.skin).lerp(C.palm, smooth(palmSide * 1.6 - 0.15));
      if (sn > 0 && v > 0.88) col.lerp(C.knuckle, 0.35 * smooth((v - 0.88) / 0.12) * sn);
      const sh = 1 - 0.2 * smooth(1 - (y - BAND_EDGE_Y) / 0.011);
      col.multiplyScalar(sh);
      part.vert(V(x, y, z), col, SKIN_UV[0], SKIN_UV[1]);
    }
  }
  part.grid(0, rings.length, PALM_COLS, true);
  const last = (rings.length - 1) * PALM_COLS;
  const apex = part.vert(V(-0.0008, knuckleY(0) - 0.0035 + capLen, 0.0003), C.skin, SKIN_UV[0], SKIN_UV[1]);
  part.fan(last, PALM_COLS, apex);
  return part.normals();
}

// ------------------------------------------------------------- band --
function bandPart(C) {
  const part = new Part();
  part.flip = true;
  const { a, b, cx, cz, n } = BAND;
  const cols = BAND.cols;
  const se = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / n);
  // texture v follows the outer surface's arc length along the profile
  const prof = BAND_PROFILE;
  const arc = [0];
  for (let i = 1; i < prof.length; i++) {
    const dy = prof[i][0] - prof[i - 1][0];
    const dr = (prof[i][1] - prof[i - 1][1]) * 0.03;
    arc.push(arc[i - 1] + Math.hypot(dy, dr));
  }
  const endStart = BAND_END_RING;
  const col = new THREE.Color();
  for (let i = 0; i < prof.length; i++) {
    const [y, k] = prof[i];
    const end = i >= endStart;
    const tv = lerp(BAND_V0, BAND_V1, Math.min(1, arc[i] / arc[endStart]));
    col.copy(C.band).lerp(C.bandEnd, smooth((1 - k) / 0.7));
    for (let j = 0; j <= cols; j++) {
      // u = 0 on the palm side, 0.5 (the emblem) on the back of the wrist
      const th = -Math.PI / 2 + (j / cols) * Math.PI * 2;
      const x = cx + a * k * se(Math.cos(th));
      const z = cz + b * k * se(Math.sin(th));
      const u = (j / cols) * 2;
      if (end) part.vert(V(x, y, z), col, SKIN_UV[0], SKIN_UV[1]);
      else part.vert(V(x, y, z), C.band, u, i === 0 ? BAND_V0 : tv);
    }
  }
  const cc = cols + 1;
  part.grid(0, prof.length, cc, false);
  for (let i = 0; i < prof.length; i++) part.seams.push([i * cc, i * cc + cols]);
  const apex = part.vert(V(cx, BAND_END_Y, cz), C.bandEnd, SKIN_UV[0], SKIN_UV[1]);
  part.fan((prof.length - 1) * cc, cc, apex, false);
  return part.normals();
}

// ------------------------------------------------------- finger tubes --
// Sample a joint chain (J0 inside the palm, J1.. joints, last = bone end)
// as a smooth path: straight bones, rounded joints. Returns points with
// arc length s and the index of the bone each lies on.
function chainPath(J, rads, interior) {
  const pts = [];
  const push = (p, bone) => pts.push({ p, bone });
  const dirs = [];
  const lens = [];
  for (let i = 0; i < J.length - 1; i++) {
    const d = new THREE.Vector3().subVectors(J[i + 1], J[i]);
    lens.push(d.length());
    dirs.push(d.normalize());
  }
  push(J[0].clone(), 0);
  for (let i = 1; i < J.length; i++) {
    const bone = i - 1; // the bone arriving at joint i
    if (i === J.length - 1) {
      // straight run to the end
      const startCut = i - 1 >= 1 ? Math.min(rads[i - 1] * 0.95, 0.35 * Math.min(lens[i - 2] ?? 1, lens[i - 1])) : 0;
      const k = interior[bone] ?? 1;
      for (let m = 1; m <= k; m++) {
        const t = startCut / lens[bone] + (1 - startCut / lens[bone]) * (m / (k + 1));
        push(J[i - 1].clone().addScaledVector(dirs[bone], t * lens[bone]), bone);
      }
      push(J[i].clone(), bone);
      break;
    }
    const cIn = Math.min(rads[i] * 0.95, 0.35 * Math.min(lens[i - 1], lens[i]));
    const prevCut = i - 1 >= 1 ? Math.min(rads[i - 1] * 0.95, 0.35 * Math.min(lens[i - 2] ?? 1, lens[i - 1])) : 0;
    // interior samples along the straight part of this bone
    const k = bone === 0 ? 0 : interior[bone] ?? 1;
    const a0 = prevCut;
    const a1 = lens[bone] - cIn;
    for (let m = 1; m <= k; m++) push(J[i - 1].clone().addScaledVector(dirs[bone], a0 + (a1 - a0) * (m / (k + 1))), bone);
    // the joint: a quadratic Bezier from the cut-in to the cut-out
    const p0 = J[i].clone().addScaledVector(dirs[i - 1], -cIn);
    const p2 = J[i].clone().addScaledVector(dirs[i], cIn);
    for (const t of [0, 0.5, 1]) {
      const q = p0.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(J[i], 2 * t * (1 - t)).addScaledVector(p2, t * t);
      push(q, t < 0.5 ? bone : bone + 1);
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
// flattened cross-section and the nail stay on the right side.
function tubePart(J, rkeys, S, C, { cols = 10, interior = [], nail = true, thumb = false, depth = DEPTH } = {}) {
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
  const col = new THREE.Color();
  const ringAt = (center, tan, r, sArc, scaleR, tip) => {
    Sx.copy(S).addScaledVector(tan, -S.dot(tan)).normalize();
    U.crossVectors(tan, Sx); // dorsal
    for (let j = 0; j < cols; j++) {
      const th = (j / cols) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const w = r * scaleR;
      const dpt = r * depth * scaleR * (sn < 0 ? 1.02 : 0.98);
      const p = center.clone().addScaledVector(Sx, w * cs).addScaledVector(U, dpt * sn);
      // colour: back of the finger skin, the front palm-coloured; creases
      // over the joints; the nail on the last phalanx
      const palmSide = smooth(-sn * 1.4 + 0.1);
      col.copy(C.skin).lerp(C.palm, palmSide);
      for (let k = 1; k < jointS.length - 1; k++) {
        const near = 1 - Math.abs(sArc - jointS[k]) / 0.006;
        if (near > 0 && sn > 0.2) col.lerp(k === 1 ? C.knuckle : C.crease, 0.5 * near * sn);
      }
      if (sArc > distal0 + 0.003 && sn < -0.3) col.lerp(C.pulp, 0.5 * smooth((sArc - distal0) / 0.01));
      if (nail) {
        const along = (sArc - (distal0 + 0.0042)) / (total - distal0 - 0.0042);
        const across = Math.abs(cs);
        if ((along > 0 || tip > 0) && sn > 0.45 && across < 0.72) {
          const edge = smooth((0.72 - across) / 0.12) * smooth((sn - 0.45) / 0.15);
          col.lerp(tip > 0.3 ? C.nailTip : C.nail, edge);
        }
      }
      if (thumb && sArc < jointS[1] && sn < 0) col.lerp(C.palm, 0.3);
      part.vert(p, col, SKIN_UV[0], SKIN_UV[1]);
    }
  };
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)].p;
    const b = pts[Math.min(pts.length - 1, i + 1)].p;
    T.subVectors(b, a).normalize();
    ringAt(pts[i].p, T, radAt(pts[i].s), pts[i].s, 1, 0);
  }
  // the fingertip: a dome
  const end = pts[pts.length - 1].p;
  const rTip = rkeys[rkeys.length - 1];
  const domes = [26, 52, 74];
  for (const phi of domes) {
    const c = end.clone().addScaledVector(T, rTip * 0.92 * Math.sin(phi * DEG));
    ringAt(c, T, rTip, total + rTip * Math.sin(phi * DEG), Math.cos(phi * DEG), phi / 90);
  }
  const rings = pts.length + domes.length;
  part.grid(0, rings, cols, true);
  const apex = part.vert(end.clone().addScaledVector(T, rTip * 0.92), C.pulp, SKIN_UV[0], SKIN_UV[1]);
  part.fan((rings - 1) * cols, cols, apex);
  return part.normals();
}

// --------------------------------------------------------- the poser --
// Flex a chain in its plane (D distal, N the flexing direction, both unit,
// origin P) until each phalanx touches a circle (centre (cu, cw) in the
// plane, radius rho), within [minF, maxF] per joint. No circle: maxF.
// Returns the joint points after P.
// A phalanx already touching at its minimum flex straightens (down to 90°
// less) rather than go into the object; the last one is checked with its
// fingertip (rads[last] past the bone end).
function flexChain(P, D, N, lens, rads, circle, minF, maxF, margin = 0.85) {
  const out = [];
  let qu = 0;
  let qw = 0;
  let phi = 0;
  const last = lens.length - 1;
  for (let i = 0; i < lens.length; i++) {
    let f = minF ? minF[i] : 0;
    if (circle) {
      const need = circle.need(rads[i] * margin);
      const L = lens[i] + (i === last ? rads[i] * 0.95 : 0);
      // scan up from well below the minimum: the most flex before contact,
      // once clear of the object (or, touching everywhere, the clearest)
      let ok = null;
      let bestA = minF[i];
      let bestC = -Infinity;
      for (let a = minF[i] - 90 * DEG; a <= maxF[i] + 1e-9; a += 0.5 * DEG) {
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
    phi += f;
    qu += lens[i] * Math.cos(phi);
    qw += lens[i] * Math.sin(phi);
    out.push(P.clone().addScaledVector(D, qu).addScaledVector(N, qw));
  }
  return out;
}

function segPointDist(ax, ay, bx, by, px, py) {
  const vx = bx - ax;
  const vy = by - ay;
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1), 0, 1);
  return Math.hypot(ax + vx * t - px, ay + vy * t - py);
}

// The object a pose closes on, in the hand frame: a line (the handle axis)
// or a sphere (the ball). Returns its circle in the plane (P; D, N): centre
// (u, w) and need(r), how far a finger axis of radius r must stay from that
// centre (for the ball, in 3D: the plane may pass beside its centre).
function circleIn(obj, P, D, N) {
  const S = new THREE.Vector3().crossVectors(D, N);
  if (obj.kind === 'line') {
    // the handle axis meets the plane at one point (fingers run across it)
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

// Joint chains for every finger and the thumb, in the hand frame.
function poseChains(pose) {
  const t = POSE_T[pose];
  const chains = [];
  const palmar = V(0, 0, -1);
  let obj = null;
  if (pose === 'grip') {
    const R = GRIP_HANDLE_RADIUS;
    obj = { kind: 'line', point: gripToHand(V(0, 0, 0), t), dir: dirToHand(V(0, 0, 1)).normalize(), radius: R };
  } else if (pose === 'hold') {
    obj = { kind: 'sphere', center: gripToHand(BALL_OFFSET.right, t), radius: BALL.radius };
  }
  FINGERS.forEach((f, i) => {
    const spread = pose === 'grip' ? (i === 0 ? -0.05 : 0) : pose === 'hold' ? f.spread * 1.15 : f.spread;
    const D = V(Math.sin(spread), Math.cos(spread), 0);
    const N = palmar.clone();
    const S = new THREE.Vector3().crossVectors(D, N);
    let joints;
    if (pose === 'grip') {
      const c = circleIn(obj, f.mcp, D, N);
      joints = flexChain(f.mcp, D, N, f.len, f.rad, c, [0, 0, 0], [96 * DEG, 108 * DEG, 78 * DEG], 0.82);
    } else if (pose === 'hold') {
      const c = circleIn(obj, f.mcp, D, N);
      const k = i * 0.05;
      const lo = [(14 + 18 * k) * DEG, (20 + 20 * k) * DEG, 12 * DEG];
      const hi = [(52 + 10 * k) * DEG, 64 * DEG, 40 * DEG];
      // a finger beside the ball (its plane misses it) curls part way
      joints = c ? flexChain(f.mcp, D, N, f.len, f.rad, c, lo, hi, 0.92) : flexChain(f.mcp, D, N, f.len, f.rad, null, null, lo.map((a, j) => lerp(a, hi[j], 0.55)));
    } else {
      const k = i / 3; // a natural cascade: the little finger curls most
      joints = flexChain(f.mcp, D, N, f.len, f.rad, null, null, [(7 + 9 * k) * DEG, (12 + 12 * k) * DEG, (7 + 6 * k) * DEG]);
    }
    const base = f.mcp.clone().addScaledVector(D, -0.017).addScaledVector(N, 0.0012);
    const J = [base, f.mcp.clone(), ...joints];
    const r = f.rad;
    chains.push({ J, rad: [r[0] * 1.02, r[0] * 1.08, r[1], r[2], r[3]], S, interior: [0, 1, 1, 1] });
  });

  // thumb: the metacarpal from the CMC (inside the thenar) to the MCP, then
  // two phalanges flexing round the object
  const cmc = THUMB.cmc;
  let mcp;
  let D;
  let N;
  let flex;
  if (pose === 'grip') {
    // the thumb comes round the handle from the other side, over the index
    mcp = gripToHand(V(0.0262, 0.0226, -0.0348), t);
    const axisP = obj.point;
    const ax = obj.dir;
    const rel = new THREE.Vector3().subVectors(mcp, axisP);
    rel.addScaledVector(ax, -rel.dot(ax));
    const out = rel.clone().normalize();
    const tang = new THREE.Vector3().crossVectors(ax, out).normalize(); // round the axis, the other way from the fingers
    D = tang.addScaledVector(out, 0.22).normalize();
    N = new THREE.Vector3().crossVectors(ax, D).normalize();
    const c = circleIn(obj, mcp, D, N);
    flex = flexChain(mcp, D, N, THUMB.len.slice(1), THUMB.rad.slice(1), c, [0, 0], [82 * DEG, 76 * DEG], 0.82);
  } else if (pose === 'hold') {
    // opposing the fingers, its pad on the ball's thumb side
    mcp = V(-0.0455, 0.0585, -0.0185);
    const ball = obj.center;
    const target = ball.clone().add(V(-BALL.radius * 0.9, -0.012, 0.004));
    D = new THREE.Vector3().subVectors(target, mcp).normalize();
    D.lerp(new THREE.Vector3().subVectors(mcp, cmc).normalize(), 0.35).normalize();
    N = new THREE.Vector3().subVectors(ball, mcp);
    N.addScaledVector(D, -N.dot(D)).normalize();
    const c = circleIn(obj, mcp, D, N);
    flex = flexChain(mcp, D, N, THUMB.len.slice(1), THUMB.rad.slice(1), c, [4 * DEG, 6 * DEG], [40 * DEG, 48 * DEG], 0.92);
  } else {
    // relaxed beside the index, a little in front of the palm
    mcp = cmc.clone().add(V(-0.0272, 0.0315, -0.0085));
    D = V(-0.36, 0.86, -0.36).normalize();
    N = V(0.45, 0.05, -0.89);
    N.addScaledVector(D, -N.dot(D)).normalize();
    flex = flexChain(mcp, D, N, THUMB.len.slice(1), THUMB.rad.slice(1), null, null, [10 * DEG, 14 * DEG]);
  }
  const m = new THREE.Vector3().subVectors(mcp, cmc).normalize();
  const base = cmc.clone().addScaledVector(m, -0.011);
  const S = new THREE.Vector3().crossVectors(D, N).normalize();
  const tr = THUMB.rad;
  chains.push({ J: [base, cmc.clone(), mcp, ...flex], rad: [tr[0] * 0.95, tr[0], tr[1], tr[2], tr[3]], S, interior: [0, 1, 1, 1], thumb: true });

  // the web between thumb and index: a wide flat band of skin from the side
  // of the index metacarpal to the thumb's first phalanx, and the thenar
  // muscle filling the angle between the thumb's metacarpal and the palm
  // (without them the thumb reads as a stick growing out of the wrist)
  const flat = (a, b, r0, r1, depth) => {
    const t = new THREE.Vector3().subVectors(b, a).normalize();
    const n = new THREE.Vector3().crossVectors(t, new THREE.Vector3().subVectors(FINGERS[0].mcp, a)).normalize();
    chains.push({ J: [a, b], rad: [r0, r1], S: new THREE.Vector3().crossVectors(t, n).normalize(), interior: [1], web: true, depth });
  };
  flat(V(-0.0262, 0.0635, -0.0035), mcp.clone().lerp(flex[0], 0.3), 0.0148, 0.0098, 0.4);
  flat(V(-0.0135, 0.024, -0.0085), cmc.clone().lerp(mcp, 0.7).lerp(V(-0.02, 0.06, -0.006), 0.25), 0.0145, 0.0118, 0.72);
  return chains;
}

// ------------------------------------------------------ the geometry --
function buildGeometry(hand, pose, C) {
  const parts = [palmPart(pose, C), bandPart(C)];
  for (const ch of poseChains(pose)) {
    const opts = ch.web ? { cols: 8, interior: ch.interior, nail: false, depth: ch.depth } : { cols: 10, interior: ch.interior, thumb: !!ch.thumb };
    parts.push(tubePart(ch.J, ch.rad, ch.S, C, opts));
  }
  let nv = 0;
  let ni = 0;
  for (const p of parts) (nv += p.p.length / 3), (ni += p.idx.length);
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const t = POSE_T[pose];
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
      col[(vo + i) * 3] = p.c[i * 3];
      col[(vo + i) * 3 + 1] = p.c[i * 3 + 1];
      col[(vo + i) * 3 + 2] = p.c[i * 3 + 2];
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
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  g.name = `hand-${hand}-${pose}`;
  return g;
}

// hand: 'left' | 'right'. pose: 'grip' (racket hand round the handle),
// 'hold' (off hand cupped round the ball) or 'open'. extraPoses: more poses
// to build for the same mesh (setHandPose swaps between them). color: skin;
// cuffColor: the sweatband's tint (the texture is white towelling).
// Returns a Group in grip space holding one Mesh.
export function createHandMesh(hand = 'left', { pose = 'hold', extraPoses = [], color = HAND_LOOK.skin, cuffColor = HAND_LOOK.band } = {}) {
  const C = palette(color, cuffColor);
  const poses = {};
  for (const p of [pose, ...extraPoses]) if (!poses[p]) poses[p] = buildGeometry(hand, p, C);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: handTexture(), roughness: 0.64, metalness: 0 });
  mat.name = 'hand';
  const mesh = new THREE.Mesh(poses[pose], mat);
  mesh.name = `hand-${hand}-${pose}`;
  const group = new THREE.Group();
  group.name = `hand-${hand}-${pose}-grip`;
  group.add(mesh);
  group.userData.poses = poses;
  group.userData.pose = pose;
  group.userData.mesh = mesh;
  return group;
}

// Show another pose built for this hand (extraPoses). No allocation.
export function setHandPose(group, pose) {
  const u = group.userData;
  if (u.pose === pose || !u.poses || !u.poses[pose]) return false;
  u.pose = pose;
  u.mesh.geometry = u.poses[pose];
  return true;
}

// Free a hand's geometries (all poses) and material. The shared sweatband
// texture stays.
export function disposeHandMesh(group) {
  const u = group.userData;
  if (u.poses) for (const k in u.poses) u.poses[k].dispose();
  if (u.mesh) u.mesh.material.dispose();
}

// ------------------------------------------------------- racket mounting --

const _y = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
// RacketRig's nominal mount basis (racket X = -grip Y, Y = -grip Z, Z = +grip X)
const BASIS_INV = new THREE.Quaternion()
  .setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)))
  .invert();
const _qr = new THREE.Quaternion();
const _pm = new THREE.Vector3();

// Where the 'grip' hand sits in the RACKET frame: handWorld = racketWorld x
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
  _qr.setFromAxisAngle(_y, -handSign * rollDeg * DEG).multiply(BASIS_INV);
  const gripY = Math.min(0.19, Math.max(0.02, RACKET.gripOriginY - offsetMm / 1000));
  return out.compose(_pm.set(0, gripY, 0), _qr, ONE);
}
