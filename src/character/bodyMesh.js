// Procedural player mesh: ONE skinned mesh with vertex colours (one draw
// call) built from smooth primitives - a lathed torso skinned across pelvis,
// spine and chest so the hips and shoulders can twist apart smoothly, and
// tapered capsules for the limbs whose joint end-caps share the joint centre
// and radius, so elbows and knees stay closed at any angle. Tennis kit
// (shirt with short sleeves, shorts, socks, shoes, wristbands, cap with a
// brim) is painted in the vertex colours. Plus a built-in racket (2 draw
// calls) and a one-quad blob shadow. No canvas or DOM needed: the string and
// shadow textures are DataTextures, so this also builds in Node.
import * as THREE from 'three';
import { DIM, BONE, BONE_COUNT } from './skeleton.js';
import { RACKET } from '../racket/racketSpec.js';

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
    this.si.push(bones[0], bones[1] ?? 0, 0, 0);
    this.sw.push(weights[0], weights[1] ?? 0, 0, 0);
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
      const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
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
function capsule(B, bone, len, r0, r1, mids, color, segs = 14, capRings = 4, opts = {}) {
  const rings = [];
  const sx = opts.sx ?? 1;
  const sz = opts.sz ?? 1;
  const zc = opts.zc ?? 0;
  for (let k = 0; k <= capRings; k++) {
    const a = -Math.PI / 2 + (k / capRings) * (Math.PI / 2);
    const r = r0 * Math.cos(a);
    rings.push({ y: r0 * Math.sin(a), rx: r * sx, rz: r * sz, zc, color: opts.color0 ?? color });
  }
  for (const m of mids) rings.push({ y: m[0], rx: m[1] * (m[3] ?? sx), rz: m[1] * (m[4] ?? sz), zc: m[5] ?? zc, color: m[2] ?? color });
  for (let k = 0; k <= capRings; k++) {
    const a = (k / capRings) * (Math.PI / 2);
    const r = r1 * Math.cos(a);
    rings.push({ y: len + r1 * Math.sin(a), rx: r * sx, rz: r * sz, zc, color: opts.color1 ?? color });
  }
  lathe(B, rings, segs, (p) => p, () => [[bone], [1]]);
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

function torso(B, colors) {
  const restPelvis = DIM.pelvisHeight;
  const restSpine = restPelvis + DIM.pelvisToSpine;
  const restChest = restSpine + DIM.spineToChest;
  const k = DIM.pelvisHeight / 0.995;
  const shirt = colors.shirt;
  const shorts = colors.shorts;
  const band = colors.shortsBand;
  // [y, halfWidth, halfDepth, zCentre]
  const prof = [
    [0.85, 0, 0, -0.012],
    [0.856, 0.08, 0.062, -0.012],
    [0.88, 0.15, 0.105, -0.013],
    [0.91, 0.176, 0.12, -0.014],
    [0.96, 0.181, 0.123, -0.012],
    [1.02, 0.168, 0.115, -0.006],
    [1.04, 0.164, 0.113, -0.004],
    [1.08, 0.152, 0.106, 0],
    [1.14, 0.15, 0.105, 0.006],
    [1.22, 0.162, 0.112, 0.012],
    [1.3, 0.178, 0.123, 0.016],
    [1.38, 0.19, 0.126, 0.014],
    [1.44, 0.196, 0.12, 0.004],
    [1.49, 0.186, 0.105, -0.008],
    [1.525, 0.15, 0.088, -0.016],
    [1.555, 0.1, 0.07, -0.022],
    [1.575, 0.062, 0.054, -0.026],
    [1.585, 0, 0, -0.026],
  ];
  const rings = prof.map(([y, a, b, zc]) => {
    const yy = y * k;
    let color = yy < 1.025 * k ? shorts : shirt;
    if (yy >= 1.005 * k && yy < 1.03 * k) color = band;
    return { y: yy, rx: a * k, rz: b * k, zc: zc * k, color };
  });
  const sk = (p) => {
    const y = p.y;
    const s1 = smoothstep(restPelvis - 0.0, restSpine - 0.0, y);
    const s2 = smoothstep(restSpine + 0.07, restChest + 0.02, y);
    if (s2 > 0) return [[BONE.spine, BONE.chest], [1 - s2, s2]];
    return [[BONE.pelvis, BONE.spine], [1 - s1, s1]];
  };
  lathe(B, rings, 26, (p) => p, sk, 2.3);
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
  const dark = new THREE.Color(0x1b1410);
  // neck
  capsule(B, BONE.neck, S(0.1), S(0.054), S(0.05), [], skin, 12, 3);
  // skull + face
  ellipsoid(B, BONE.head, [0, Hs(0.095), Hs(0.02)], Hs(0.077), Hs(0.106), Hs(0.097), skin, 18, 12);
  ellipsoid(B, BONE.head, [0, Hs(0.038), Hs(0.058)], Hs(0.056), Hs(0.048), Hs(0.052), skin, 14, 7);
  // nose, ears, eyes, mouth shadow
  ellipsoid(B, BONE.head, [0, Hs(0.078), Hs(0.118)], Hs(0.014), Hs(0.024), Hs(0.018), skin, 8, 5);
  for (const sx of [-1, 1]) {
    ellipsoid(B, BONE.head, [sx * Hs(0.077), Hs(0.086), Hs(0.012)], Hs(0.011), Hs(0.024), Hs(0.016), skin, 8, 5);
    ellipsoid(B, BONE.head, [sx * Hs(0.03), Hs(0.1), Hs(0.104)], Hs(0.012), Hs(0.008), Hs(0.007), dark, 8, 4);
  }
  // hair at the back and sides, below the cap
  ellipsoid(B, BONE.head, [0, Hs(0.098), Hs(0.0)], Hs(0.081), Hs(0.094), Hs(0.095), hair, 16, 9, { yMin: -0.45, yMax: 0.6 });
  // cap: crown and brim
  ellipsoid(B, BONE.head, [0, Hs(0.112), Hs(0.016)], Hs(0.084), Hs(0.1), Hs(0.104), cap, 18, 7, { yMin: 0.22, yMax: 1 });
  ellipsoid(B, BONE.head, [0, Hs(0.135), Hs(0.118)], Hs(0.076), Hs(0.008), Hs(0.07), colors.capBrim, 16, 3, {});
}

function arm(B, side, colors) {
  const k = DIM.pelvisHeight / 0.995;
  const S = (v) => v * k;
  const up = side > 0 ? BONE.upperArmHit : BONE.upperArmOff;
  const fo = side > 0 ? BONE.forearmHit : BONE.forearmOff;
  const ha = side > 0 ? BONE.handHit : BONE.handOff;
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
    S(0.055),
    S(0.038),
    [
      [S(0.02), S(0.058), shirt],
      [S(0.1), S(0.054), shirt],
      [S(0.125), S(0.052), shirt],
      [S(0.128), S(0.046), skin],
      [S(0.19), S(0.046), skin, 1, 1.08, S(0.004)],
      [S(0.26), S(0.04), skin],
    ],
    skin,
    14,
    4,
    { color0: shirt },
  );
  // forearm with a wristband
  capsule(
    B,
    fo,
    L2,
    S(0.038),
    S(0.027),
    [
      [S(0.05), S(0.044), skin, 1.1, 0.95],
      [S(0.12), S(0.038), skin, 1.08, 0.92],
      [S(0.19), S(0.029), skin],
      [S(0.2), S(0.034), band],
      [S(0.255), S(0.034), band],
      [S(0.262), S(0.028), skin],
    ],
    skin,
    12,
    3,
  );
  // hand: a closed fist around the handle (the palm point is DIM.palm)
  const thumb = side > 0 ? -1 : 1;
  ellipsoid(B, ha, [0, S(0.06), S(0.016)], S(0.042), S(0.056), S(0.03), skin, 12, 7, { e: 2.6 });
  ellipsoid(B, ha, [thumb * S(0.034), S(0.052), S(0.03)], S(0.014), S(0.03), S(0.016), skin, 8, 5);
  ellipsoid(B, ha, [0, S(0.09), S(0.04)], S(0.04), S(0.022), S(0.024), skin, 10, 5);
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
    S(0.098),
    S(0.056),
    [
      [S(0.03), S(0.108), shorts],
      [S(0.2), S(0.099), shorts],
      [S(0.215), S(0.096), shorts],
      [S(0.22), S(0.08), skin, 1, 1.08],
      [S(0.32), S(0.072), skin, 1, 1.06],
      [S(0.4), S(0.061), skin],
    ],
    skin,
    14,
    4,
    { color0: shorts },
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
      [S(0.335), S(0.039), sock],
      [S(0.41), S(0.036), sock],
    ],
    skin,
    12,
    3,
    { color1: sock },
  );
  // shoe: lathe along the foot (+Z toes, +Y up), sole on the ground plane
  const ground = -DIM.ankleHeight;
  const shoe = colors.shoes;
  const sole = colors.sole;
  const accent = colors.shoeAccent;
  // [z, halfWidth, top]
  const prof = [
    [-0.075, 0, 0.0],
    [-0.072, 0.025, 0.005],
    [-0.06, 0.04, 0.03],
    [-0.035, 0.046, 0.04],
    [0.0, 0.047, 0.035],
    [0.05, 0.049, 0.01],
    [0.1, 0.053, -0.02],
    [0.15, 0.051, -0.034],
    [0.185, 0.044, -0.042],
    [0.205, 0.03, -0.05],
    [0.215, 0, -0.056],
  ];
  const rings = prof.map(([z, w, top]) => {
    const t = S(top);
    const g = ground;
    return { y: S(z), rx: S(w), rz: (t - g) / 2, zc: (t + g) / 2, color: shoe, top: t, g };
  });
  const colorFn = (R, th2, p) => {
    if (p.z < R.g + S(0.016)) return sole;
    if (p.z < R.g + S(0.03) && Math.abs(Math.cos(th2)) > 0.6) return accent;
    return shoe;
  };
  // lathe builds rings along local Y; map (x, y, z) -> foot (x, z', y')
  const v0 = B.count;
  lathe(
    B,
    rings,
    14,
    (p) => new THREE.Vector3(p.x, p.z, p.y),
    () => [[ft], [1]],
    3,
    colorFn,
  );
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
  return {
    shirt,
    shorts: col(c.shorts),
    shortsBand: col(c.shortsBand ?? c.shorts).multiplyScalar(0.82),
    skin: col(c.skin),
    hair: col(c.hair),
    cap: col(c.cap ?? c.shirt),
    capBrim: col(c.capBrim ?? c.cap ?? c.shirt).multiplyScalar(0.85),
    wristband: col(c.wristband ?? c.shirt),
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
  else if (bone === BONE.chest) m.makeTranslation(0, y0 + DIM.pelvisToSpine + DIM.spineToChest, 0);
  return m;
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
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.name = 'playerBody';
  mesh.bindMode = THREE.AttachedBindMode;
  mesh.bind(skeleton, new THREE.Matrix4());
  // generous fixed bounds (serve reach ~2.9 m): never recomputed per frame
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.3, 0.2), 2.3);
  mesh.frustumCulled = true;
  return { mesh, bones, skeleton, material, geometry: g, triangles: B.idx.length / 3, colors };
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
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
  g.setIndex(B.idx);
  const frame = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
  frame.name = 'racketFrame';
  group.add(frame);
  // string bed: alpha-tested grid on an ellipse
  const ia = R?.head?.innerA ?? 0.1625;
  const ib = R?.head?.innerB ?? 0.125;
  const sg = new THREE.CircleGeometry(1, 40);
  sg.scale(ib, ia, 1);
  sg.translate(0, cy, 0);
  const strings = new THREE.Mesh(
    sg,
    new THREE.MeshBasicMaterial({ color: 0xeeeeee, map: stringTexture(), alphaTest: 0.35, transparent: false, side: THREE.DoubleSide }),
  );
  // UVs from position so the grid is regular
  const uv = sg.getAttribute('uv');
  const pa = sg.getAttribute('position');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pa.getX(i) / ib) * 0.5 + 0.5, ((pa.getY(i) - cy) / ia) * 0.5 + 0.5);
  strings.name = 'racketStrings';
  group.add(strings);
  return group;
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
