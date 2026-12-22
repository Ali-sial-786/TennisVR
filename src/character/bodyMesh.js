// Procedural player mesh: ONE skinned mesh with vertex colours (one draw
// call) built from smooth primitives - a lathed torso skinned across pelvis,
// spine and chest (through half-rotation twist helpers, so the waist keeps
// its volume at full hip-shoulder twist), and tapered capsules for the limbs
// whose joint end-caps share the joint centre and radius, so elbows and
// knees stay closed at any angle. Hands have a palm, thumb and four fingers,
// built in three poses (grip / open / cup) that PlayerBody blends on the CPU.
// One-piece head (chin to crown) with brow, eyes, nose, mouth, ears, hair
// under the cap. Tennis kit (shirt with collar and sleeve hems hanging over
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
import { hypot3 } from '../physics/hypot.js';
import { addCharShade, DITHER_GLSL } from './charShade.js';

const DEFAULT_COLORS = {
  shirt: 0x2e6fd8,
  shorts: 0xf2f2f2,
  skin: 0xd9a27a,
  hair: 0x3a2a1e,
  shoes: 0xf4f4f4,
  racket: 0x1d1d22,
};

class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.si = [];
    this.sw = [];
    this.idx = [];
  }
  get count() {
    return this.pos.length / 3;
  }
  vertex(p, c, bones, weights) {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(0, 0, 0);
    this.col.push(c.r, c.g, c.b);
    this.si.push(bones[0], bones[1] ?? 0, bones[2] ?? 0, 0);
    this.sw.push(weights[0], weights[1] ?? 0, weights[2] ?? 0, 0);
    return this.count - 1;
  }
  tri(a, b, c) {
    this.idx.push(a, b, c);
  }
  // Accumulates face normals for vertices [from, to)
  normals(from, iFrom) {
    const P = this.pos;
    const N = this.nrm;
    const I = this.idx;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let k = iFrom; k < I.length; k += 3) {
      const i0 = I[k] * 3;
      const i1 = I[k + 1] * 3;
      const i2 = I[k + 2] * 3;
      a.set(P[i1] - P[i0], P[i1 + 1] - P[i0 + 1], P[i1 + 2] - P[i0 + 2]);
      b.set(P[i2] - P[i0], P[i2 + 1] - P[i0 + 1], P[i2 + 2] - P[i0 + 2]);
      c.crossVectors(a, b);
      for (const i of [i0, i1, i2]) {
        N[i] += c.x;
        N[i + 1] += c.y;
        N[i + 2] += c.z;
      }
    }
    for (let v = from; v < this.count; v++) {
      const i = v * 3;
      const l = hypot3(N[i], N[i + 1], N[i + 2]) || 1;
      N[i] /= l;
      N[i + 1] /= l;
      N[i + 2] /= l;
    }
  }
}

const _p = new THREE.Vector3();

// Generic lathe along an axis. rings: [{y, rx, rz, zc?, xc?, color}], with
// rx/rz = 0 at a pole. `map(local) -> bind-space point` positions it, and
// `skin(local, ring) -> [bones, weights]` binds it. Cross-section is a
// superellipse (exponent e: 2 = ellipse, > 2 squarer).
function lathe(B, rings, segs, map, skin, e = 2, colorFn = null) {
  const v0 = B.count;
  const i0 = B.idx.length;
  const rowStart = [];
  for (let r = 0; r < rings.length; r++) {
    const R = rings[r];
    rowStart.push(B.count);
    const pole = R.rx < 1e-5 && R.rz < 1e-5;
    const n = pole ? 1 : segs;
    for (let s = 0; s < n; s++) {
      const th = (s / segs) * Math.PI * 2;
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const ex = 2 / e;
      const x = (R.xc ?? 0) + R.rx * Math.sign(c) * Math.pow(Math.abs(c), ex);
      const z = (R.zc ?? 0) + R.rz * Math.sign(sn) * Math.pow(Math.abs(sn), ex);
      _p.set(x, R.y, z);
      const col = colorFn ? colorFn(R, th, _p) : R.color;
      const [bones, weights] = skin(_p, R);
      const q = map(_p.clone());
      B.vertex(q, col, bones, weights);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    const a = rowStart[r];
    const b = rowStart[r + 1];
    const na = (r + 1 < rings.length ? rowStart[r + 1] : B.count) - a;
    const nb = (r + 2 < rings.length ? rowStart[r + 2] : B.count) - b;
    // counter-clockwise seen from outside
    if (na === 1 && nb > 1) {
      for (let s = 0; s < nb; s++) B.tri(a, b + s, b + ((s + 1) % nb));
    } else if (nb === 1 && na > 1) {
      for (let s = 0; s < na; s++) B.tri(a + s, b, a + ((s + 1) % na));
    } else if (na > 1 && nb > 1) {
      for (let s = 0; s < segs; s++) {
        const s1 = (s + 1) % segs;
        B.tri(a + s, b + s1, a + s1);
        B.tri(a + s, b + s, b + s1);
      }
    }
  }
  B.normals(v0, i0);
}

// Tapered capsule along local +Y from 0 (radius r0) to len (radius r1), with
// an optional radius profile in between: mids = [[y, r, color], ...].
// opts: sx/sz cross-section scale, sx1/sz1 for the far end cap, zc, color0 /
// color1 for the caps, tone (default 0.12): colour follows the radius a
// little (bulges lighter, narrow parts darker) so limbs read as muscle, not
// uniform tubes; colorFn(ring, theta) paints per vertex (stripes).
function capsule(B, bone, len, r0, r1, mids, color, segs = 14, capRings = 4, opts = {}) {
  const rings = [];
  const sx = opts.sx ?? 1;
  const sz = opts.sz ?? 1;
  const sx1 = opts.sx1 ?? sx;
  const sz1 = opts.sz1 ?? sz;
  const zc = opts.zc ?? 0;
  for (let k = 0; k <= capRings; k++) {
    const a = -Math.PI / 2 + (k / capRings) * (Math.PI / 2);
    const r = r0 * Math.cos(a);
    rings.push({ y: r0 * Math.sin(a), rx: r * sx, rz: r * sz, zc, color: opts.color0 ?? color, r: r0 });
  }
  for (const m of mids) rings.push({ y: m[0], rx: m[1] * (m[3] ?? sx), rz: m[1] * (m[4] ?? sz), zc: m[5] ?? zc, color: m[2] ?? color, r: m[1] });
  for (let k = 0; k <= capRings; k++) {
    const a = (k / capRings) * (Math.PI / 2);
    const r = r1 * Math.cos(a);
    rings.push({ y: len + r1 * Math.sin(a), rx: r * sx1, rz: r * sz1, zc, color: opts.color1 ?? color, r: r1 });
  }
  // (relative to a reference radius shared by a limb's segments, so the
  // joint caps of neighbouring segments get the same shade)
  const tone = opts.tone ?? 0.12;
  if (tone > 0) {
    const rRef = opts.rRef ?? Math.max(...rings.map((R) => R.r));
    for (const R of rings) if (R.color === color) R.color = R.color.clone().multiplyScalar(1 + tone * (Math.min(1.25, R.r / rRef) - 1));
  }
  lathe(B, rings, segs, (p) => p, () => [[bone], [1]], 2, opts.colorFn ?? null);
}

// Ellipsoid at centre c with radii, rigid on one bone (local coordinates).
function ellipsoid(B, bone, c, rx, ry, rz, color, segs = 14, rings = 9, opts = {}) {
  const list = [];
  const yMin = opts.yMin ?? -1;
  const yMax = opts.yMax ?? 1;
  for (let k = 0; k <= rings; k++) {
    const t = yMin + ((yMax - yMin) * k) / rings;
    const a = Math.asin(Math.max(-1, Math.min(1, t)));
    const r = Math.cos(a);
    const pole = (k === 0 && yMin <= -1) || (k === rings && yMax >= 1);
    list.push({ y: c[1] + ry * Math.sin(a), rx: pole ? 0 : rx * r, rz: pole ? 0 : rz * r, xc: c[0], zc: c[2], color });
  }
  lathe(B, list, segs, (p) => p, () => [[bone], [1]], opts.e ?? 2, opts.colorFn ?? null);
}

const YOKE = new THREE.Color(); // ring marker (torso colorFn)
function torso(B, colors) {
  const restPelvis = DIM.pelvisHeight;
  const restSpine = restPelvis + DIM.pelvisToSpine;
  const restChest = restSpine + DIM.spineToChest;
  const k = DIM.pelvisHeight / 0.995;
  const shirt = colors.shirt;
  const shorts = colors.shorts;
  const under = colors.shirtInner;
  const panel = colors.shirtPanel;
  // [y, halfWidth, halfDepth, zCentre, colour]: shorts up to the hip, then the
  // untucked shirt's hem as a lip over them (crisp colour edges: ring pairs)
  const prof = [
    [0.85, 0, 0, -0.012, shorts],
    [0.856, 0.08, 0.062, -0.012, shorts],
    [0.88, 0.15, 0.105, -0.013, shorts],
    [0.91, 0.176, 0.12, -0.014, shorts],
    [0.95, 0.181, 0.123, -0.012, shorts],
    [0.968, 0.18, 0.122, -0.011, shorts],
    [0.969, 0.18, 0.122, -0.011, under],
    [0.973, 0.187, 0.128, -0.011, shirt],
    [0.995, 0.182, 0.124, -0.009, shirt],
    [1.02, 0.172, 0.117, -0.006, shirt],
    [1.04, 0.165, 0.113, -0.004, shirt],
    [1.08, 0.152, 0.106, 0],
    [1.14, 0.15, 0.105, 0.006],
    [1.22, 0.162, 0.112, 0.012],
    [1.3, 0.178, 0.123, 0.016],
    [1.38, 0.19, 0.126, 0.014],
    // (yoke seam across the back: a crisp piped line, see colorFn)
    [1.398, 0.192, 0.124, 0.011, shirt],
    [1.399, 0.192, 0.124, 0.011, YOKE],
    [1.409, 0.193, 0.123, 0.009, YOKE],
    [1.41, 0.193, 0.123, 0.009, shirt],
    [1.44, 0.196, 0.12, 0.004],
    // shoulder line: the trapezius runs nearly flat from the neck out to the
    // shoulder caps (inside the upper arm's cap sphere at any arm angle), so
    // shoulders and sleeves read as one mass, not balls on a bottle neck
    [1.49, 0.194, 0.112, -0.007],
    [1.525, 0.188, 0.1, -0.014],
    [1.546, 0.168, 0.086, -0.019],
    [1.561, 0.122, 0.07, -0.023],
    [1.575, 0.07, 0.056, -0.026],
    [1.585, 0, 0, -0.026],
  ];
  const rings = prof.map(([y, a, b, zc, c]) => ({ y: y * k, rx: a * k, rz: b * k, zc: zc * k, color: c ?? shirt }));
  // shading: shirt a little darker low on the belly and on the flanks, the
  // shorts darker at the crotch; fabric, not a flat tube. Kit detail that
  // reads at 12-24 m: darker side panels down the shirt's flanks, a piped
  // yoke seam across the back, the shorts' side stripe (continued down the
  // legs)
  const tmp = new THREE.Color();
  const colorFn = (R, th) => {
    const y = R.y / k;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    const side = c * c;
    let f = 1 - 0.07 * side;
    let base = R.color === YOKE ? (sn < 0.3 ? colors.trim : shirt) : R.color;
    if (R.color === shirt || R.color === YOKE) {
      f *= 0.93 + 0.1 * smoothstep(0.98, 1.4, y);
      if (side > 0.86 && y > 0.975 && y < 1.37) base = panel;
    } else if (R.color === shorts) {
      f *= 0.9 + 0.1 * smoothstep(0.86, 0.95, y);
      if (side > 0.86 && y > 0.86) base = colors.shortsStripe;
    }
    return tmp.copy(base).multiplyScalar(f).clone();
  };
  // pelvis -> waist -> spine and spine -> belly -> chest: each helper carries
  // half of its joint's rotation, which halves the linear-blend shrink at
  // full twist
  const three = (a, m, b, t) => (t < 0.5 ? [[a, m], [1 - 2 * t, 2 * t]] : [[m, b], [2 - 2 * t, 2 * t - 1]]);
  const sk = (p) => {
    const y = p.y;
    const s1 = smoothstep(restPelvis - 0.0, restSpine - 0.0, y);
    const s2 = smoothstep(restSpine + 0.07, restChest + 0.02, y);
    if (s2 > 0) return three(BONE.spine, BONE.belly, BONE.chest, s2);
    return three(BONE.pelvis, BONE.waist, BONE.spine, s1);
  };
  lathe(B, rings, 24, (p) => p, sk, 2.3, colorFn);
  // collar: a rolled rib round the base of the neck, lower at the front
  const yC = restChest + 0.256 * k;
  const collar = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const r = 0.009 * k;
    collar.push({ y: r * Math.sin(a), rx: 0.078 * k + r * Math.cos(a), rz: 0.058 * k + r * Math.cos(a), zc: 0, color: colors.trim });
  }
  const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.1);
  lathe(B, collar, 18, (p) => p.applyQuaternion(tilt).add(new THREE.Vector3(0, yC, -0.024 * k)), () => [[BONE.chest], [1]], 2);
}

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function head(B, colors) {
  const k = DIM.pelvisHeight / 0.995;
  const S = (v) => v * k;
  const Hs = (v) => v * k * 1.08; // head parts: a touch larger reads better at distance
  const skin = colors.skin;
  const hair = colors.hair;
  const cap = colors.cap;
  const shade = skin.clone().multiplyScalar(0.9);
  const lips = skin.clone().lerp(new THREE.Color(0x8a3b32), 0.35).multiplyScalar(0.85);
  const sclera = new THREE.Color(0xe6e0d8);
  const iris = new THREE.Color(0x2b1d15);
  const brow = hair.clone().lerp(skin, 0.25);
  const H = BONE.head;
  // neck: thick, a little flattened front-to-back, darker under the jaw
  capsule(B, BONE.neck, S(0.1), S(0.062), S(0.054), [[S(0.05), S(0.058), skin]], skin, 12, 3, { sz: 0.92, tone: 0.18 });
  // head in one piece, chin to crown: the cross-section slides forward and
  // narrows toward the jaw, so face, jaw and skull blend with no seams
  // [y, halfWidth, zCentre, halfDepth]
  const headProf = [
    [-0.027, 0, 0.062, 0],
    [-0.019, 0.022, 0.058, 0.03],
    [0.0, 0.041, 0.047, 0.058],
    [0.025, 0.056, 0.036, 0.072],
    [0.05, 0.065, 0.026, 0.082],
    [0.08, 0.073, 0.017, 0.09],
    [0.11, 0.076, 0.012, 0.094],
    [0.14, 0.074, 0.01, 0.092],
    [0.17, 0.062, 0.008, 0.08],
    [0.19, 0.04, 0.008, 0.052],
    [0.2, 0, 0.008, 0],
  ];
  const headTone = new THREE.Color();
  lathe(
    B,
    headProf.map(([y, w, zc, d]) => ({ y: Hs(y), rx: Hs(w), rz: Hs(d), zc: Hs(zc), color: skin })),
    16,
    (p) => p,
    () => [[H], [1]],
    2.15,
    // a touch darker under the jaw and at the back
    (R, th) => headTone.copy(skin).multiplyScalar(0.93 + 0.07 * smoothstep(Hs(-0.02), Hs(0.06), R.y) - 0.03 * Math.max(0, -Math.sin(th))).clone(),
  );
  // brow ridge (casts the eyes a little into shade), nose with nostrils
  ellipsoid(B, H, [0, Hs(0.113), Hs(0.089)], Hs(0.058), Hs(0.012), Hs(0.02), shade, 12, 4);
  ellipsoid(B, H, [0, Hs(0.075), Hs(0.104)], Hs(0.0095), Hs(0.02), Hs(0.014), skin, 8, 6);
  ellipsoid(B, H, [0, Hs(0.06), Hs(0.105)], Hs(0.015), Hs(0.007), Hs(0.011), skin, 8, 4);
  // mouth
  ellipsoid(B, H, [0, Hs(0.034), Hs(0.104)], Hs(0.019), Hs(0.0034), Hs(0.006), lips, 10, 3);
  const socket = skin.clone().lerp(new THREE.Color(0x5a3a2c), 0.3).multiplyScalar(0.84);
  for (const sx of [-1, 1]) {
    // eyes: small, set under the brow in a shaded socket (what reads of a
    // face at 12-24 m: the dark band of brows and sockets); eyebrows; ears
    ellipsoid(B, H, [sx * Hs(0.03), Hs(0.1), Hs(0.0905)], Hs(0.02), Hs(0.0125), Hs(0.0085), socket, 8, 4);
    ellipsoid(B, H, [sx * Hs(0.029), Hs(0.097), Hs(0.093)], Hs(0.0105), Hs(0.0062), Hs(0.008), sclera, 8, 4);
    ellipsoid(B, H, [sx * Hs(0.029), Hs(0.097), Hs(0.0995)], Hs(0.0056), Hs(0.0058), Hs(0.003), iris, 8, 3);
    ellipsoid(B, H, [sx * Hs(0.03), Hs(0.1135), Hs(0.1035)], Hs(0.018), Hs(0.0046), Hs(0.006), brow, 8, 4);
    ellipsoid(B, H, [sx * Hs(0.077), Hs(0.087), Hs(0.008)], Hs(0.0095), Hs(0.024), Hs(0.015), skin, 7, 4);
  }
  // hair at the back and sides, its top hidden inside the cap: a short cut
  // that fades into the skin at the nape and thins to sideburns in front of
  // the ears (not a dark helmet edge), with a little strand variation
  const hairCol = new THREE.Color();
  const hairFade = hair.clone().lerp(skin, 0.55);
  const hy0 = Hs(0.098) - Hs(0.1) * 0.62;
  ellipsoid(B, H, [0, Hs(0.098), Hs(-0.004)], Hs(0.0805), Hs(0.1), Hs(0.093), hair, 14, 7, {
    yMin: -0.62,
    yMax: 0.52,
    colorFn: (R, th, p) => {
      const front = Math.sin(th); // +1 toward the face
      let fade = 1 - smoothstep(hy0, hy0 + Hs(0.035), R.y); // nape
      fade = Math.max(fade, smoothstep(0.35, 0.75, front) * (1 - smoothstep(Hs(0.11), Hs(0.15), R.y))); // sideburns
      const strand = 1 + 0.07 * Math.sin(th * 7 + R.y * 260) * Math.cos(th * 3 - R.y * 170);
      return hairCol.copy(hair).lerp(hairFade, Math.min(1, fade)).multiplyScalar(strand).clone();
    },
  });
  // cap: crown (deep enough to cover the hair line all round), brim, and a
  // small contrast logo on the front
  ellipsoid(B, H, [0, Hs(0.112), Hs(0.008)], Hs(0.085), Hs(0.1), Hs(0.108), cap, 16, 6, { yMin: 0.2, yMax: 1 });
  ellipsoid(B, H, [0, Hs(0.134), Hs(0.118)], Hs(0.077), Hs(0.008), Hs(0.07), colors.capBrim, 14, 3, {});
  ellipsoid(B, H, [0, Hs(0.16), Hs(0.1035)], Hs(0.015), Hs(0.009), Hs(0.005), colors.capLogo, 8, 3, {});
}

function arm(B, side, colors) {
  const k = DIM.pelvisHeight / 0.995;
  const S = (v) => v * k;
  const up = side > 0 ? BONE.upperArmHit : BONE.upperArmOff;
  const fo = side > 0 ? BONE.forearmHit : BONE.forearmOff;
  const skin = colors.skin;
  const shirt = colors.shirt;
  const band = colors.wristband;
  const L1 = DIM.upperArm;
  const L2 = DIM.forearm;
  // upper arm with a short sleeve
  capsule(
    B,
    up,
    L1,
    S(0.05),
    S(0.038),
    [
      [S(0.02), S(0.054), shirt],
      [S(0.1), S(0.054), shirt],
      [S(0.118), S(0.0555), shirt],
      [S(0.119), S(0.0555), colors.trim],
      [S(0.128), S(0.055), colors.trim],
      [S(0.1285), S(0.049), colors.shirtInner],
      [S(0.131), S(0.0458), skin],
      [S(0.19), S(0.046), skin, 1, 1.08, S(0.004)],
      [S(0.26), S(0.04), skin],
    ],
    skin,
    14,
    4,
    { color0: shirt, rRef: S(0.042) },
  );
  // forearm with a wristband; it rolls with the hand (pronation), so the
  // wrist end is flattened like a real wrist (wide thumb-to-little-finger)
  capsule(
    B,
    fo,
    L2,
    S(0.038),
    S(0.0255),
    [
      [S(0.05), S(0.044), skin, 1.08, 0.96],
      [S(0.12), S(0.038), skin, 1.12, 0.88],
      [S(0.19), S(0.0295), skin, 1.18, 0.8],
      [S(0.1955), S(0.0295), skin, 1.18, 0.8],
      [S(0.196), S(0.0335), band, 1.14, 0.86],
      [S(0.255), S(0.0335), band, 1.14, 0.86],
      [S(0.2555), S(0.0285), skin, 1.2, 0.78],
    ],
    skin,
    12,
    3,
    { sx1: 1.2, sz1: 0.76, rRef: S(0.042) },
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
    (R, th) => (Math.sin(th) > 0.3 ? palmCol : skin),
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
    tube(B, pts, radii, new THREE.Vector3(0, 0, -1), bone, (u, n) => (u > 0.93 && n.z < -0.2 ? nail : n.z > 0.4 ? palmCol : skin), 6);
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

function leg(B, side, colors) {
  const k = DIM.pelvisHeight / 0.995;
  const S = (v) => v * k;
  const th = side > 0 ? BONE.thighHit : BONE.thighOff;
  const sh = side > 0 ? BONE.shinHit : BONE.shinOff;
  const ft = side > 0 ? BONE.footHit : BONE.footOff;
  const skin = colors.skin;
  const shorts = colors.shorts;
  const sock = colors.socks;
  // thigh with the shorts leg
  capsule(
    B,
    th,
    DIM.thigh,
    S(0.082),
    S(0.056),
    [
      [S(0.03), S(0.108), shorts],
      [S(0.19), S(0.1), shorts],
      [S(0.1905), S(0.1005), colors.shortsBand],
      [S(0.212), S(0.101), colors.shortsBand],
      [S(0.2125), S(0.094), colors.shortsInner],
      [S(0.218), S(0.082), skin, 1, 1.06],
      [S(0.32), S(0.072), skin, 1, 1.06],
      [S(0.4), S(0.061), skin],
    ],
    skin,
    14,
    4,
    {
      color0: shorts,
      rRef: S(0.065),
      // the side stripe down the outside (and inside) of each leg
      colorFn: (R, t) => (R.color === shorts && Math.cos(t) ** 2 > 0.86 ? colors.shortsStripe : R.color),
    },
  );
  // shin: calf bulge at the back, sock at the ankle
  capsule(
    B,
    sh,
    DIM.shin,
    S(0.056),
    S(0.034),
    [
      [S(0.08), S(0.06), skin, 1, 1.1, S(-0.012)],
      [S(0.16), S(0.056), skin, 1, 1.06, S(-0.01)],
      [S(0.28), S(0.041), skin],
      [S(0.33), S(0.037), skin],
      [S(0.3305), S(0.0405), sock],
      [S(0.3385), S(0.041), sock],
      [S(0.339), S(0.041), colors.sockStripe],
      [S(0.3465), S(0.041), colors.sockStripe],
      [S(0.347), S(0.041), sock],
      [S(0.36), S(0.038), sock],
      [S(0.41), S(0.036), sock],
    ],
    skin,
    12,
    3,
    { color1: sock, rRef: S(0.065) },
  );
  // shoe: a boxy sole (a touch wider, toe spring) and the upper on top,
  // both lathed along the foot (+Z toes, +Y up); accent stripe on the sides,
  // a lighter lace panel and a heel tab
  const ground = -DIM.ankleHeight;
  const shoe = colors.shoes;
  const sole = colors.sole;
  const accent = colors.shoeAccent;
  const lace = shoe.clone().lerp(new THREE.Color(0xffffff), 0.5).multiplyScalar(0.96);
  // [z, halfWidth, top]
  const prof = [
    [-0.075, 0, 0.0],
    [-0.072, 0.025, 0.006],
    [-0.06, 0.04, 0.032],
    [-0.035, 0.046, 0.042],
    [0.0, 0.047, 0.036],
    [0.05, 0.049, 0.01],
    [0.1, 0.053, -0.02],
    [0.15, 0.051, -0.034],
    [0.185, 0.044, -0.042],
    [0.205, 0.03, -0.05],
    [0.215, 0, -0.056],
  ];
  const soleTop = S(0.02);
  const solePole = (i) => i === 0 || i === prof.length - 1;
  const soleRings = prof.map(([z, w], i) => {
    const toe = smoothstep(S(0.15), S(0.215), S(z)) * S(0.009); // toe spring
    const g = ground + toe;
    const t = ground + soleTop + toe * 0.5;
    const ww = solePole(i) ? 0 : S(w) + S(0.004);
    return { y: S(z + (i === 0 ? -0.004 : i === prof.length - 1 ? 0.004 : 0)), rx: ww, rz: solePole(i) ? 0 : (t - g) / 2, zc: (t + g) / 2, color: sole };
  });
  const upperRings = prof.map(([z, w, top]) => {
    const t = S(top);
    const g = ground + S(0.012);
    return { y: S(z), rx: S(w), rz: (t - g) / 2, zc: (t + g) / 2, color: shoe, top: t, g, zz: z };
  });
  const tmpC = new THREE.Color();
  const upperColor = (R, th2, p) => {
    const c = Math.cos(th2);
    const sn = Math.sin(th2);
    const h = (p.z - R.g) / Math.max(1e-6, R.top - R.g);
    if (R.zz > -0.01 && R.zz < 0.13 && sn > 0.75 && Math.abs(p.x) < S(0.022)) return lace;
    if (Math.abs(c) > 0.55 && h > 0.25 && h < 0.55 && R.zz > -0.05 && R.zz < 0.12) return accent;
    if (R.zz < -0.055 && sn > 0.2) return accent;
    return tmpC.copy(shoe).multiplyScalar(0.94 + 0.06 * h).clone();
  };
  // lathe builds rings along local Y; map (x, y, z) -> foot (x, z', y')
  const v0 = B.count;
  lathe(B, soleRings, 12, (p) => new THREE.Vector3(p.x, p.z, p.y), () => [[ft], [1]], 5);
  lathe(B, upperRings, 14, (p) => new THREE.Vector3(p.x, p.z, p.y), () => [[ft], [1]], 2.6, upperColor);
  // the axis swap mirrors the winding: flip those triangles back
  flipFrom(B, v0);
}

function flipFrom(B, v0) {
  const I = B.idx;
  for (let k = 0; k < I.length; k += 3) {
    if (I[k] >= v0) {
      const t = I[k + 1];
      I[k + 1] = I[k + 2];
      I[k + 2] = t;
    }
  }
  const N = B.nrm;
  for (let v = v0; v < B.count; v++) {
    N[v * 3] = -N[v * 3];
    N[v * 3 + 1] = -N[v * 3 + 1];
    N[v * 3 + 2] = -N[v * 3 + 2];
  }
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
    shirtPanel: shirt.clone().multiplyScalar(lum(shirt) > 0.55 ? 0.8 : 0.72),
    shortsStripe: col(c.shortsStripe ?? c.shirt).lerp(col(c.shorts), 0.15),
    sockStripe: col(c.sockStripe ?? c.shirt),
    skin: col(c.skin),
    hair: col(c.hair),
    cap: col(c.cap ?? c.shirt),
    capBrim: col(c.capBrim ?? c.cap ?? c.shirt).multiplyScalar(0.85),
    capLogo: lum(col(c.cap ?? c.shirt)) > 0.55 ? col(c.cap ?? c.shirt).multiplyScalar(0.4) : col(c.cap ?? c.shirt).lerp(col(0xffffff), 0.7),
    wristband: col(c.wristband ?? c.shirt),
    palm: col(c.skin).lerp(new THREE.Color(0xf3d2bd), 0.28),
    nail: col(c.skin).lerp(new THREE.Color(0xf6e3da), 0.45),
    socks: col(c.socks ?? 0xf6f6f6),
    shoes: col(c.shoes),
    sole: col(c.sole ?? 0x2a2a30),
    shoeAccent: col(c.shoeAccent ?? c.shirt),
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

export function buildBody(colorsIn) {
  const colors = resolveColors(colorsIn);
  const B = new Builder();
  torso(B, colors);
  head(B, colors);
  arm(B, 1, colors);
  arm(B, -1, colors);
  leg(B, 1, colors);
  leg(B, -1, colors);
  limbOcclusion(B);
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
  g.setIndex(B.idx);

  const bones = [];
  const inverses = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    const b = new THREE.Bone();
    b.name = Object.keys(BONE).find((k) => BONE[k] === i);
    bones.push(b);
    inverses.push(restMatrix(i).invert());
  }
  const skeleton = new THREE.Skeleton(bones, inverses);
  // Lambert with the session's shade and the sky rim (round 8, charShade.js)
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => addCharShade(shader, { rim: true });
  material.customProgramCacheKey = () => 'tvr-body-shade-1';
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.name = 'playerBody';
  mesh.bindMode = THREE.AttachedBindMode;
  mesh.bind(skeleton, new THREE.Matrix4());
  // generous fixed bounds (serve reach ~2.9 m): never recomputed per frame
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.3, 0.2), 2.3);
  mesh.frustumCulled = true;
  return { mesh, bones, skeleton, material, geometry: g, triangles: B.idx.length / 3, colors, hands };
}

// --- racket -----------------------------------------------------------------
export function buildRacket(colorsIn) {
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
  const mesh = new THREE.Mesh(g, racketMaterial());
  mesh.name = 'racketParts';
  group.add(mesh);
  return group;
}

// The string bed's alpha (round 8): near, the grid's cut at FAR_STRINGS.cut
// (smoothstep over the alpha's own footprint, through the screen dither:
// charShade.js DITHER_GLSL, so its edge is antialiased a little);
// when the head is under FAR_STRINGS.px[1] pixels across (the bed's uv
// footprint) it blends toward a FAR_STRINGS.fill opaque fill, all of it under
// px[0] (24 m from you: ~15 px on a Quest 3): the strings as a racket's head
// reads at a distance, a faint disc, not a grid that sparkles or vanishes.
// (Derivatives outside the branch: uniform control flow.)
export const FAR_STRINGS = Object.freeze({ cut: 0.35, fill: 0.4, px: Object.freeze([10, 22]) });
const FAR_STRINGS_GLSL = /* glsl */ `
vec4 sampledDiffuseColor = texture2D( map, vMapUv );
float strW = max( fwidth( sampledDiffuseColor.a ), 1e-3 );
vec2 strUv = fwidth( vMapUv );
float strPx = 1.0 / max( max( strUv.x, strUv.y ), 1e-4 );
if ( vStr > 0.5 ) {
  diffuseColor.rgb *= sampledDiffuseColor.rgb;
  float strCut = smoothstep( ${FAR_STRINGS.cut.toFixed(2)} - strW, ${FAR_STRINGS.cut.toFixed(2)} + strW, sampledDiffuseColor.a );
  float strA = mix( ${FAR_STRINGS.fill.toFixed(2)}, strCut, smoothstep( ${FAR_STRINGS.px[0].toFixed(1)}, ${FAR_STRINGS.px[1].toFixed(1)}, strPx ) );
  if ( strA <= tvrDither( gl_FragCoord.xy ) ) discard;
}`;

// The far racket's one material: Lambert with vertex colours for the frame;
// the string vertices (aStr = 1) multiply in the grid texture, are cut by its
// alpha (FAR_STRINGS: a dithered cut since round 8) and are not lit (the frame samples the texture too
// but keeps its colour: no branch around the sample, plain derivatives).
function racketMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: stringTexture() });
  // (round 8) the strings' cut through a screen dither, not alphaTest: at
  // 24 m the alpha-tested grid vanished or sparkled; see FAR_STRINGS
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', 'attribute float aStr;\nvarying float vStr;\n#include <common>')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvStr = aStr;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', 'varying float vStr;\n#include <common>\n' + DITHER_GLSL)
      .replace('#include <map_fragment>', FAR_STRINGS_GLSL)
      .replace('#include <opaque_fragment>', 'if ( vStr > 0.5 ) outgoingLight = diffuseColor.rgb;\n\t#include <opaque_fragment>');
    addCharShade(shader); // (round 8: the session's shade)
  };
  mat.customProgramCacheKey = () => 'far-racket-v3';
  return mat;
}

let _stringTex = null;
function stringTexture() {
  if (_stringTex) return _stringTex;
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  const mains = RACKET?.stringBed?.mains ?? 16;
  const crosses = RACKET?.stringBed?.crosses ?? 19;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N;
      const v = (y + 0.5) / N;
      const du = Math.abs(((u * mains) % 1) - 0.5);
      const dv = Math.abs(((v * crosses) % 1) - 0.5);
      const on = du > 0.36 || dv > 0.36;
      const i = (y * N + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 240;
      data[i + 3] = on ? 255 : 40;
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _stringTex = tex;
  return tex;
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
