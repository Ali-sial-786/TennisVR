// Posed people for the static venue mesh: the chair umpire, line judges,
// ball kids, photographers, camera operators, an official and a few
// spectators walking the aisles, posed by a tiny 2-bone IK from hand/foot
// targets and merged into the venue's single draw call. Near you (fineBody)
// a figure is a smooth skin: a torso out of whose armholes the sleeves grow
// (people.js upperBody: neck, trapezius, shoulder and sleeve in one slope,
// shaded as one surface), a neck in a collar, arms and legs lofted through
// the elbow and the knee, a hand with a thumb, a head with a face in its
// shape under real hair or a cap, and a baked shade under the sleeves, the
// collar, the chin and the arms (about 750 triangles; `close`, the net kids, the umpire and the
// line judges beside you, about 1500). Far away and on the
// light venue it is capped limbs, a shaped torso and a 20-triangle head
// (about 230).
// Their heads turn in the venue shader; the people that do more (the crowd)
// are instanced. Round 9: a figure given `rig` (an index, src/world/
// officials.js) is a rigged official: its parts carry aMove = (pivot,
// 1000 + 16 rig + part) — part 0 the torso and neck (leaning about the hip),
// 1 / 2 the arms (about the shoulders), 3 / 4 the legs (about the hips), 5
// the pelvis, 6 / 7 the shoulders, 9 / 10 the shins (about the knees), 11 / 12
// the knees — and its head's aMove.w also carries the rig, so the venue
// shader (stadium.js) leans, signals, crouches and runs it from five
// uniform arrays: no new mesh, no new draw. `onRig(rig, hip, yaw)` gets the
// hip's world position.
import * as THREE from 'three';
import { READ_EYE } from './layout.js';
import { Skin, loft, upperBody, faceSkin, hairSkin, capSkin } from './people.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// a rigged part's aMove.w: RIG_PART_BASE + 16 rig + part (stadium.js decodes it)
export const RIG_PART_BASE = 1000;
const _m = new THREE.Matrix4();
const _basis = new THREE.Matrix4();
const _q0 = new THREE.Quaternion();
// people at least this far (m, on the ground) from the near baseline's eye get the light figure
export const FAR_LOD_M = 20;

// Unit limb along +y (y -0.5 .. 0.5), radius 0.5 in x and z at the bottom
// and `taper` x 0.5 at the top (so scaling by (w, len, d) gives a limb w
// wide and d deep at its root, like the unit box it replaces), smooth side
// normals, end caps on request. Cached per shape.
const _limbs = {};
export function limbGeo(sides = 6, taper = 1, caps = true) {
  const key = `${sides},${taper},${caps}`;
  if (_limbs[key]) return _limbs[key];
  const pos = [];
  const nor = [];
  const idx = [];
  const r0 = 0.5;
  const r1 = 0.5 * taper;
  const slope = r0 - r1; // over a height of 1
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const nl = Math.hypot(1, slope);
    pos.push(c * r0, -0.5, sn * r0, c * r1, 0.5, sn * r1);
    nor.push(c / nl, slope / nl, sn / nl, c / nl, slope / nl, sn / nl);
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a0 = 2 * i;
    const a1 = 2 * i + 1;
    const b0 = 2 * j;
    const b1 = 2 * j + 1;
    idx.push(a0, a1, b1, a0, b1, b0);
  }
  if (caps) {
    for (const [y, r, ny] of [[-0.5, r0, -1], [0.5, r1, 1]]) {
      const base = pos.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        nor.push(0, ny, 0);
      }
      for (let i = 1; i < sides - 1; i++) {
        if (ny > 0) idx.push(base, base + i + 1, base + i);
        else idx.push(base, base + i, base + i + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  _limbs[key] = g;
  return g;
}

// The light figure's upper arm: a limb whose root is round (it stood on the shoulder like a peg). Unit: y -0.5..0.5.
let _armRoot = null;
function armRootGeo() {
  if (_armRoot) return _armRoot;
  const sk = new Skin();
  const T = { k: 'shirt' };
  loft(sk, [{ c: V(0, -0.5, 0), r: [0.2, 0.2], tag: T }, { c: V(0, -0.41, 0), r: [0.47, 0.47], tag: T }, { c: V(0, -0.15, 0), r: [0.53, 0.53], tag: T }, { c: V(0, 0.5, 0), r: [0.42, 0.42], tag: T }], { sides: 6, capStart: true, capEnd: true });
  return (_armRoot = sk.geometry());
}

// Joint position of a 2-bone chain from root a to target c (lengths l1, l2),
// bending toward `pole`. Returns [joint, reachedEnd].
function ik(a, c, l1, l2, pole) {
  const d = c.clone().sub(a);
  let len = d.length();
  const maxL = (l1 + l2) * 0.999;
  const end = c.clone();
  if (len > maxL) {
    d.multiplyScalar(maxL / len);
    len = maxL;
    end.copy(a).add(d);
  }
  const dir = d.clone().normalize();
  const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const p = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir)));
  if (p.lengthSq() < 1e-8) p.set(0, 0, 1);
  p.normalize();
  return [a.clone().addScaledVector(dir, x).addScaledVector(p, h), end];
}

// Torso: unit high (hips at y = 0, shoulder line at 1), an elliptical
// 8-sided (or `sides`) loft: hips (half-width bw), waist, chest (tw), then rounded
// shoulders curving in to the neck, smooth normals, a cap over the top.
// dd is the depth at the hips. Built once per (bw, tw, dd).
const _torsos = {};
export function torsoGeo(bw, tw, dd, sides = 8) {
  const key = `${bw},${tw},${dd},${sides}`;
  if (_torsos[key]) return _torsos[key];
  // [y, half-width, half-depth]
  const rings = [
    [0, bw, dd * 0.5],
    [0.8, tw, dd * 0.5],
    [0.95, tw * 0.95, dd * 0.43],
    [1.0, tw * 0.6, dd * 0.33],
  ];
  const pos = [];
  for (const [y, rx, rz] of rings) {
    for (let i = 0; i < sides; i++) {
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      pos.push(Math.cos(a) * rx, y, Math.sin(a) * rz);
    }
  }
  const idx = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const a0 = r * sides + i;
      const b0 = r * sides + j;
      const a1 = a0 + sides;
      const b1 = b0 + sides;
      idx.push(a0, a1, b1, a0, b1, b0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // top cap (under the neck) with its own upward normals
  const top = rings.length - 1;
  const p = Array.from(g.attributes.position.array);
  const n = Array.from(g.attributes.normal.array);
  const base = p.length / 3;
  for (let i = 0; i < sides; i++) {
    const k = (top * sides + i) * 3;
    p.push(p[k], p[k + 1], p[k + 2]);
    n.push(0, 1, 0);
  }
  for (let i = 1; i < sides - 1; i++) idx.push(base, base + i + 1, base + i);
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  out.setIndex(idx);
  out.computeBoundingSphere();
  _torsos[key] = out;
  return out;
}
// the light figure's head: 20 triangles on the light venue, 56 at the far end (a round outline)
const headGeo = [new THREE.IcosahedronGeometry(1, 0), new THREE.SphereGeometry(1, 8, 6)].map((g) => {
  g.attributes.normal.copy(g.attributes.position);
  g.computeBoundingSphere();
  return g;
});
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// default palette pieces
export const KIT = {
  official: { shirt: 0x1c2740, legs: 0x2a2d33, shoes: 0x16181b },
  // (polish pass 2: white sleeves and a white collar on the kids' teal)
  ballkid: { shirt: 0x1f6f86, sleeve: 0xe9ebe6, trim: 0x1f6f86, collar: 0xe9ebe6, legs: 0x1b2438, shoes: 0x2f4468, sole: 0xe6e6e0, hat: 0xf2f2ee, socks: 0xf2f2ee },
  media: { shirt: 0x3a3d42, legs: 0x2b2a28, shoes: 0x1a1a1a },
};

// ---- the near figure: one smooth skin (people.js) per moving part of the body

// the torso's rings, m along the spine from the hip: [y, half width, front, back]; the armholes between rings 2 and 3
// (fourth audit: the sides ran up into the neck in one slope, a bottle's. The shoulders are 3 cm wider and
// 1 cm higher and end in a corner over the deltoid; the neck is a third shorter, the head 6 % larger)
const TORSO_RINGS = [[-0.045, 0.17, 0.122, -0.118], [0.13, 0.152, 0.116, -0.102], [0.33, 0.174, 0.128, -0.108], [0.494, 0.161, 0.086, -0.092], [0.522, 0.113, 0.064, -0.072], [0.54, 0.064, 0.047, -0.06]];
const TORSO_COLS = [0, 36, 72, 108, 144, 180, 216, 252, 288, 324];
const SHOULDER = [0.176, 0.448, -0.004];
const NECK_DROP = 0.018;
const HEAD_SCALE = 1.06;
// the same body for those 5-8 m from you every point (f.close): more columns, a ring more round the shoulder
const CLOSE_RINGS = [[-0.055, 0.184, 0.136, -0.13], [0.05, 0.161, 0.12, -0.11], [0.16, 0.154, 0.118, -0.102], [0.324, 0.173, 0.128, -0.108], [0.42, 0.175, 0.112, -0.104], [0.494, 0.16, 0.086, -0.092], [0.522, 0.114, 0.064, -0.072], [0.54, 0.064, 0.047, -0.06]];
const CLOSE_COLS = [0, 36, 62, 90, 118, 144, 180, 216, 242, 270, 298, 324];
// A point on that torso's facets (what lies on it follows them: a collar on its own curve cut in
// and out of the shirt): at height y, `ph` degrees from the front (+ toward +x) -> [x, z].
function onRings(rings, cols, ph, y) {
  let k = 1;
  while (k < rings.length - 1 && rings[k][0] < y) k++;
  const A = rings[k - 1];
  const B = rings[k];
  const t = Math.min(1, Math.max(0, (y - A[0]) / (B[0] - A[0])));
  const deg = (((270 + ph) % 360) + 360) % 360;
  let c = 0;
  while (c < cols.length - 1 && cols[c + 1] <= deg) c++;
  const d0 = cols[c];
  const d1 = c + 1 < cols.length ? cols[c + 1] : 360;
  const u = (deg - d0) / (d1 - d0);
  const at = (R, d) => {
    const cx = Math.cos((d * Math.PI) / 180);
    const sz = -Math.sin((d * Math.PI) / 180);
    return [Math.sign(cx) * Math.pow(Math.abs(cx), 0.86) * R[1], (R[2] + R[3]) / 2 + Math.sign(sz) * Math.pow(Math.abs(sz), 0.86) * ((R[2] - R[3]) / 2)];
  };
  const out = [0, 0];
  for (const [R, w] of [[A, 1 - t], [B, t]]) {
    const p = at(R, d0);
    const q = at(R, d1);
    out[0] += w * (p[0] + (q[0] - p[0]) * u);
    out[1] += w * (p[1] + (q[1] - p[1]) * u);
  }
  return out;
}
// the front of that torso at x
function torsoFront(rings, cols, x, y) {
  let lo = -89;
  let hi = 89;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (onRings(rings, cols, m, y)[0] < x) lo = m;
    else hi = m;
  }
  return onRings(rings, cols, (lo + hi) / 2, y)[1];
}
const _white = new THREE.Color(1, 1, 1);

// Adds a near figure. K: the skeleton addFigure posed.
function fineBody(b, f, c, K, opts) {
  const { s, rig, hip, up, lean, headC, feet, hands, kneePole, elbowPoles, toWorld, base } = K;
  const yawQ = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), f.yaw || 0);
  _m.compose(toWorld(V(0, 0, 0)), yawQ, V(s, s, s));
  const M = _m.clone();
  const pal = {};
  for (const [k, hex] of Object.entries({ shirt: c.shirt, sleeve: c.sleeve ?? c.shirt, trim: c.trim ?? c.shirt, collar: c.collar ?? c.shirt, legs: c.legs, skin: c.skin, face: c.skin, ear: c.skin, hair: c.hair, shoes: c.shoes, socks: c.socks ?? c.legs, sole: c.sole ?? c.shoes, hat: c.hat ?? 0xffffff, tie: c.tie ?? 0x7a2430, inner: c.inner ?? 0xf0f0ec })) pal[k] = new THREE.Color(hex);
  // a skin in the figure's frame into the venue's mesh: the tags' colours, shades and rig parts
  const col = new THREE.Color();
  const put = (sk, move) => {
    const g = sk.geometry();
    let i = 0;
    let j = 0;
    b.addGeometry(
      g,
      M,
      () => {
        const t = sk.t[i++];
        col.copy(pal[t.k]);
        if (t.hair) col.lerp(pal.hair, t.hair);
        if (t.warm) col.multiply(_white.setRGB(1 + 0.05 * t.warm, 1 - 0.09 * t.warm, 1 - 0.1 * t.warm));
        return col.multiplyScalar(1 - (t.ao || 0));
      },
      move ? { ...base, move: () => move(sk.t[j++]) } : base,
    );
  };
  const hipW = toWorld(hip);
  // ---- the upper body: a torso, the sleeves out of its armholes
  const fwd = V(0, -Math.sin(lean), Math.cos(lean));
  const place = (x, y, z) => hip.clone().addScaledVector(up, y).addScaledVector(fwd, z).add(V(x, 0, 0));
  const S = [-1, 1].map((sd) => place(sd * SHOULDER[0], SHOULDER[1], SHOULDER[2]));
  const chain = S.map((sh, i) => ik(sh, hands[i], 0.285, 0.265, elbowPoles[i]));
  const long = !!f.longSleeves;
  const HEM = 0.18;
  const close = !!f.close;
  const R = close ? CLOSE_RINGS : TORSO_RINGS;
  const COLS = close ? CLOSE_COLS : TORSO_COLS;
  const sk = new Skin();
  const arms = S.map((sh, i) => {
    const dirn = chain[i][0].clone().sub(sh).normalize();
    const arm = 1 + i;
    // (a = 0 the armpit side: darker toward the body and toward the hem's fold)
    const tag = (k, ao0, ao1, part = arm) => (a) => ({ k, ao: ao0 + ao1 * (0.5 + 0.5 * Math.cos(a)) ** 2, arm: part });
    const rings = [{ t: 0.012, out: 0.01, r: [0.054, 0.057], half: true, tag: tag('sleeve', 0, 0.3, arm + 5) }];
    if (close) {
      // (the shoulder's round: over the joint, the deltoid, then the sleeve hanging from it)
      rings[0] = { t: 0.004, out: 0.004, r: [0.057, 0.06], half: true, tag: tag('sleeve', 0, 0.3, arm + 5) };
      rings.push({ t: 0.04, out: 0.004, r: [0.0575, 0.06], tag: tag('sleeve', 0, 0.28) }, { t: 0.09, r: [0.055, 0.058], tag: tag('sleeve', 0.01, 0.26) });
    }
    if (long) rings.push({ t: 0.17, r: [0.05, 0.051], tag: tag('sleeve', 0.02, 0.26) });
    else {
      rings.push({ t: HEM - 0.03, r: [0.053, 0.056], tag: tag('sleeve', 0.03, 0.24), tag2: c.trim != null ? tag('trim', 0.03, 0.24) : undefined });
      rings.push({ t: HEM, r: [0.054, 0.057], tag: tag('trim', 0.06, 0.24), tag2: () => ({ k: 'trim', ao: 0.55, arm, g: 3 }) });
      rings.push({ t: HEM - 0.012, r: [0.04, 0.041], tag: () => ({ k: 'trim', ao: 0.7, arm, g: 3 }) });
    }
    return { S: sh, dir: dirn, rings, rootTag: c.sleeve != null ? tag('sleeve', 0, 0.3, 0) : null };
  });
  const last = R.length - 1;
  upperBody(sk, {
    rings: R,
    hole: close ? [3, 5] : [2, 3],
    cols: COLS,
    at: [COLS.length / 2, 0],
    place,
    arms,
    torsoTag: (r, deg, x, y, z) => {
      const side = Math.abs(Math.cos((deg * Math.PI) / 180));
      const low = 0.1 * side + (z > 0 && lean > 0.15 ? 0.14 : 0.03);
      const ao = r === 0 ? 0.2 : r === last ? 0.3 : r === last - 1 ? 0.1 : close ? (r === 1 ? low + 0.04 : r === 2 ? low : r === 3 ? 0.34 * side * side : r === 4 ? 0.2 * side * side : 0) : r === 1 ? low : r === 2 ? 0.34 * side * side : 0;
      return { k: 'shirt', ao, arm: 0 };
    },
  });
  // the collar and what shows in it
  const on = (x, y, d) => place(x, y, torsoFront(R, COLS, x, y) + d);
  const T = (k, ao = 0, g = 4) => ({ k, ao, arm: 0, g });
  const jacket = !!f.jacket;
  {
    // a band folded over the base of the neck and lying on the shoulders, open at the front, its points on
    // the chest: every ring of it on the torso's own facets
    const PH = close ? [13, 32, 60, 90, 126, 180, -126, -90, -60, -32, -13] : [16, 54, 110, 180, -110, -54, -16];
    const stand = [];
    const fold = [];
    const fall = [];
    const rad = (ph, y, d, up2) => {
      const [x, z] = onRings(R, COLS, ph, y);
      const l = Math.hypot(x, z) || 1;
      return place(x + (x / l) * d, y + up2, z + (z / l) * d);
    };
    for (const ph of PH) {
      const a = (ph * Math.PI) / 180;
      const fr = 0.5 + 0.5 * Math.cos(a);
      const tip = Math.abs(ph) < 20;
      stand.push(sk.v(place(Math.sin(a) * 0.062, 0.576 - 0.03 * fr, -0.01 + Math.cos(a) * 0.06), T('collar', 0.25)));
      fold.push(sk.v(place(Math.sin(a) * 0.078, 0.576 - 0.026 * fr, -0.01 + Math.cos(a) * 0.075), T('collar', 0)));
      fall.push(sk.v(tip ? on(Math.sign(ph) * 0.046, 0.476, 0.012) : rad(ph, Math.abs(ph) < 56 ? 0.508 : 0.514, 0.012, 0.013), T('collar', tip ? 0 : 0.06)));
    }
    sk.strip(fold, stand, false);
    sk.strip(fall, fold, false);
    const tri = (pts, k, ao, g) => {
      const v = pts.map((p) => sk.v(p, T(k, ao, g)));
      sk.tri(v[0], v[1], v[2]);
      if (v.length > 3) sk.tri(v[0], v[2], v[3]);
    };
    const yv = jacket ? 0.35 : 0.452;
    // (the V: a shirt under a jacket, else skin, laid on the chest ring by ring; a tie, or the placket)
    {
      const k = jacket ? 'inner' : 'skin';
      const Y = [yv, 0.494, 0.522, 0.54]; // (the torso's own rings: between them it is flat)
      let prev = null;
      for (const y of Y) {
        const w = Math.min(0.002 + (0.036 * (y - yv)) / (0.54 - yv), y > 0.535 ? 0.022 : 0.034);
        const row = [-w, w].map((x) => sk.v(on(x, y, 0.004), T(k, jacket ? 0.04 : 0.16 + 0.8 * Math.max(0, y - 0.504), 5)));
        if (prev) sk.tri(prev[0], prev[1], row[1]), sk.tri(prev[0], row[1], row[0]);
        prev = row;
      }
    }
    if (jacket) {
      tri([on(-0.018, 0.365, 0.008), on(0.018, 0.365, 0.008), on(0.013, 0.488, 0.009), on(-0.013, 0.488, 0.009)], 'tie', 0, 6);
      tri([on(-0.013, 0.486, 0.009), on(0.013, 0.486, 0.009), on(0.017, 0.53, 0.009), on(-0.017, 0.53, 0.009)], 'tie', 0.12, 6);
      for (const sd of [-1, 1]) {
        const p = [on(0, yv - 0.012, 0.006), on(sd * 0.062, 0.44, 0.008), on(sd * 0.075, 0.5, 0.008), on(sd * 0.036, 0.525, 0.012)];
        tri(sd > 0 ? p : p.reverse(), 'collar', 0, 7);
      }
    } else tri([on(-0.008, 0.385, 0.004), on(0.008, 0.385, 0.004), on(0.008, yv + 0.008, 0.004), on(-0.008, yv + 0.008, 0.004)], c.trim != null || c.collar != null ? 'collar' : 'shirt', 0.18, 6);
  }
  // the neck, shaded under the chin
  loft(sk, [{ c: place(0, 0.5, -0.012), r: [0.061, 0.057], tag: T('skin', 0.3, 8) }, { c: headC.clone().add(V(0, -0.05 * 1, -0.018)), r: [0.057, 0.055], tag: T('skin', 0.42, 8) }], { sides: close ? 10 : 7 });
  // ---- the arms below the sleeves, the hands
  for (let i = 0; i < 2; i++) {
    const arm = 1 + i;
    const [elbow, wrist] = chain[i];
    const d0 = elbow.clone().sub(S[i]).normalize();
    const d1 = wrist.clone().sub(elbow).normalize();
    const k = long ? 'sleeve' : 'skin';
    const t = (key, ao = 0, g = 0) => ({ k: key, ao, arm, g });
    const side = V(i ? 1 : -1, 0, 0);
    const rr = long
      ? [
          { c: S[i].clone().addScaledVector(d0, 0.17), r: [0.05, 0.051], tag: t(k, 0.08) },
          { c: elbow, r: [0.044, 0.047], tag: t(k, 0.04) },
          { c: elbow.clone().addScaledVector(d1, 0.12), r: [0.041, 0.043], tag: t(k) },
          { c: wrist.clone().addScaledVector(d1, -0.012), r: [0.033, 0.035], tag: t(k, 0.05), tag2: t('inner', 0.1, 9) },
          { c: wrist.clone().addScaledVector(d1, 0.004), r: [0.031, 0.033], tag: t('inner', 0.12, 9) },
        ]
      : [
          { c: S[i].clone().addScaledVector(d0, HEM - 0.03), r: [0.041, 0.043], tag: t(k, 0.5) },
          { c: S[i].clone().addScaledVector(d0, HEM + 0.035), r: [0.04, 0.042], tag: t(k, 0.12) },
          { c: elbow, r: [0.036, 0.04], tag: t(k, 0.06) },
          { c: elbow.clone().addScaledVector(d1, 0.075), r: [0.038, 0.042], tag: t(k) },
          { c: wrist, r: [0.024, 0.029], tag: t(k, 0.04) },
        ];
    if (rig < 0 && !long) rr.splice(1, 1);
    if (close && !long) rr.splice(2, 1, { c: elbow.clone().addScaledVector(d0, -0.03), r: [0.037, 0.04], tag: t(k, 0.03) }, { c: elbow.clone().addScaledVector(d1, 0.02), r: [0.037, 0.041], tag: t(k, 0.08) });
    if (close && long) rr.splice(1, 1, { c: elbow.clone().addScaledVector(d0, -0.03), r: [0.045, 0.048], tag: t(k, 0.02) }, { c: elbow.clone().addScaledVector(d1, 0.025), r: [0.044, 0.047], tag: t(k, 0.1) });
    loft(sk, rr, { sides: close ? 8 : 6, side });
    // a hand: a flat palm, the fingers a little curled, a thumb
    const wide = Math.abs(d1.z) > 0.5 ? V(1, 0, 0) : V(0, 0, 1);
    const pn = V().crossVectors(d1, wide).normalize();
    if (pn.y > 0 && Math.abs(d1.z) > 0.5) pn.negate(); // palm down
    const h = (q, down, r, ao) => ({ c: wrist.clone().addScaledVector(d1, q).addScaledVector(pn, down), r, tag: t('skin', ao, 10) });
    if (!close) loft(sk, [h(-0.03, 0, [0.02, 0.018], 0.1), h(0.05, 0.002, [0.041, 0.017], 0), h(0.1, 0.012, [0.036, 0.014], 0.08), h(0.15, 0.036, [0.022, 0.009], 0.16)], { sides: 6, side: wide, capEnd: true });
    else {
      loft(sk, [h(-0.034, 0, [0.018, 0.015], 0.04), h(0.004, 0.001, [0.027, 0.0185], 0.02), h(0.03, 0.001, [0.036, 0.0165], 0), h(0.078, 0.005, [0.038, 0.013], 0.06), h(0.088, 0.007, [0.03, 0.008], 0.3)], { sides: 7, side: wide, capEnd: true });
      // four fingers, parted, bending down at the middle joint
      for (let q = 0; q < 4; q++) {
        const u = (q - 1.5) * 0.0186;
        const len = [0.062, 0.074, 0.071, 0.056][q];
        const fg = (d, down, r, ao) => ({ c: wrist.clone().addScaledVector(d1, 0.07 + d).addScaledVector(wide, u * (1 + d * 1.6)).addScaledVector(pn, 0.004 + down), r: [r, r * 0.95], tag: t('skin', ao, 12 + q) });
        loft(sk, [fg(0, 0, 0.0095, 0.25), fg(len * 0.52, 0.006, 0.0088, 0.02), fg(len, 0.026, 0.0058, 0.14)], { sides: 4, side: wide, capEnd: true });
      }
    }
    const inw = V(i ? -1 : 1, 0, 0).dot(wide) >= 0 ? 1 : -1;
    const tw = Math.abs(d1.z) > 0.5 ? inw : 1;
    loft(sk, [{ c: wrist.clone().addScaledVector(d1, 0.02).addScaledVector(wide, tw * 0.022), r: [0.016, 0.014], tag: t('skin', 0.05, 11) }, { c: wrist.clone().addScaledVector(d1, 0.078).addScaledVector(wide, tw * 0.056).addScaledVector(pn, 0.014), r: [0.009, 0.008], tag: t('skin', 0, 11) }], { sides: 3, side: wide });
  }
  const PART = (t) => t.arm || 0;
  const piv = [hipW, toWorld(S[0]), toWorld(S[1])];
  put(sk, rig < 0 ? null : (t) => {
    const a = PART(t);
    const p = piv[a > 5 ? a - 5 : a];
    return [p.x, p.y, p.z, RIG_PART_BASE + 16 * rig + a];
  });
  // ---- the legs: hip, knee, calf, ankle in one skin, a sock, a shoe
  for (let i = 0; i < 2; i++) {
    const hp = hip.clone().add(V(i ? 0.088 : -0.088, -0.01, 0));
    const [knee, ankle] = ik(hp, feet[i], 0.44, 0.43, kneePole);
    const d0 = knee.clone().sub(hp).normalize();
    const d1 = ankle.clone().sub(knee).normalize();
    const lg = new Skin();
    const bare = !!f.bareShins;
    // (part 0 the thigh, 1 the shin and the shoe, about the knee, 2 the knee itself: half of its bend)
    const t = (k, ao = 0, g = 0, part = 0) => ({ k, ao, g, part });
    const side = V(1, 0, 0);
    if (bare) {
      // shorts to above the knee, a hem, the leg out of it
      const h0 = knee.clone().addScaledVector(d0, -0.09);
      const hm = close ? 0.9 : 1;
      loft(lg, [{ c: hp, r: [0.08, 0.088], tag: t('legs', 0.18) }, { c: h0, r: [0.082 * hm, 0.088 * hm], tag: t('legs', 0.04), axis: d0, tag2: t('legs', 0.5, 1) }, { c: h0.clone().addScaledVector(d0, -0.014), axis: d0, r: [0.066 * hm, 0.07 * hm], tag: t('legs', 0.65, 1) }], { sides: close ? 11 : 8, side });
      loft(
        lg,
        [
          { c: h0.clone().addScaledVector(d0, -0.02), r: [0.054, 0.057], tag: t('skin', 0.45) },
          ...(close ? [{ c: knee.clone().addScaledVector(d0, -0.035), r: [0.051, 0.055], tag: t('skin', 0.04, 0, 0) }, { c: knee.clone().addScaledVector(d0, 0.004).addScaledVector(d1, 0.004), r: [0.049, 0.053], tag: t('skin', 0, 0, 2) }, { c: knee.clone().addScaledVector(d1, 0.045), r: [0.044, 0.05], tag: t('skin', 0.08, 0, 1) }] : [{ c: knee, r: [0.05, 0.054], tag: t('skin', 0.02, 0, 2) }]),
          { c: knee.clone().addScaledVector(d1, 0.13), r: [0.048, 0.056], tag: t('skin', 0.06, 0, 1) },
          { c: ankle, r: [0.032, 0.036], tag: t('skin', 0.1, 0, 1) },
        ],
        { sides: close ? 9 : 7, side },
      );
      if (c.socks != null) loft(lg, [{ c: ankle.clone().addScaledVector(d1, -0.135), r: [0.045, 0.051], tag: t('socks', 0, 2, 1) }, { c: ankle.clone().addScaledVector(d1, 0.02), r: [0.038, 0.042], tag: t('socks', 0.12, 2, 1) }], { sides: close ? 9 : 7, side });
    } else
      loft(
        lg,
        [
          { c: hp, r: [0.082, 0.09], tag: t('legs', 0.18) },
          { c: knee.clone().addScaledVector(d0, -0.03), r: [0.06, 0.066], tag: t('legs', 0.02) },
          { c: knee.clone().addScaledVector(d1, 0.05), r: [0.058, 0.062], tag: t('legs', 0.02) },
          ...(close ? [{ c: knee.clone().addScaledVector(d1, 0.2), r: [0.056, 0.062], tag: t('legs', 0.05) }] : []),
          { c: ankle.clone().addScaledVector(d1, 0.015), r: [0.05, 0.058], tag: t('legs', 0.16) },
        ],
        { sides: close ? 11 : 8, side },
      );
    // a shoe: heel, instep, toe
    const toe = (f.toes && f.toes[i]) || V(0, 0, 1);
    const at = (q, y, r, ao) => ({ c: ankle.clone().add(V(0, y, 0)).addScaledVector(toe, q), r, tag: t('shoes', ao, 3, 1), axis: toe });
    if (close) {
      // (blind audit: "real shoe shapes") an upper with a heel counter, a throat that rises to the ankle and a low toe
      // box, on a sole that stands out round it, narrow at the waist; a training shoe has its laces as well. y: over
      // the ground, across the foot whichever way it points
      const upF = V(0, 1, 0).addScaledVector(toe, -toe.y).normalize();
      const acr = V().crossVectors(upF, toe);
      const o0 = ankle.clone().addScaledVector(toe.z > 0.9 ? V(0, 1, 0) : upF, -0.085);
      const pin = (q, x, y) => o0.clone().addScaledVector(toe, q).addScaledVector(acr, x).addScaledVector(upF, y);
      const sport = !!f.bareShins;
      const [H0, H1] = sport ? [0.03, 0.022] : [0.03, 0.012]; // the sole's height, heel and toe
      const PRINT = [[-0.093, 0.014], [-0.076, 0.031], [-0.03, 0.036], [0.03, 0.033], [0.09, 0.044], [0.14, 0.045], [0.183, 0.032], [0.204, 0.012]];
      const edge = [...PRINT.map(([q, x]) => [q, x]), ...PRINT.slice().reverse().map(([q, x]) => [q, -x])];
      const hy = (q) => H0 + (H1 - H0) * Math.min(1, Math.max(0, (q + 0.02) / 0.09));
      const ringOf = (k, y, ao) => edge.map(([q, x]) => lg.v(pin(q * (k > 0 ? 1 : 0.86), x * (k > 0 ? 1.04 : 0.5), y < 0 ? hy(q) + (k > 0 ? 0 : 0.005) : y), t('sole', ao, k > 0 ? 3 : 4, 1)));
      const [foot, brim, lip] = [ringOf(1, 0, 0.25), ringOf(1, -1, 0), ringOf(0, -1, 0.12)];
      for (let q = 0; q < edge.length; q++) {
        const m = (q + 1) % edge.length;
        lg.tri(foot[q], brim[m], foot[m]), lg.tri(foot[q], brim[q], brim[m]);
        lg.tri(brim[q], lip[m], brim[m]), lg.tri(brim[q], lip[q], lip[m]);
      }
      // [along, half width, top]
      const UPPER = [[-0.089, 0.016, 0.082], [-0.074, 0.03, 0.096], [-0.03, 0.036, 0.1], [0.025, 0.0365, 0.099], [0.068, 0.04, 0.08], [0.115, 0.0435, 0.058], [0.165, 0.037, 0.047], [0.197, 0.018, 0.034]];
      loft(lg, UPPER.map(([q, w, top]) => ({ c: pin(q, 0, (top + 0.012) / 2), r: [w, (top - 0.012) / 2], axis: toe, tag: (a) => t('shoes', 0.32 * Math.max(0, -Math.cos(a - Math.PI / 2)), 5, 1) })), { sides: 8, side, capStart: true, capEnd: true });
      if (sport)
        for (const [q, y] of [[0.05, 0.0915], [0.071, 0.0815], [0.092, 0.0715]]) {
          const v = [[-0.004, -0.021], [-0.004, 0.021], [0.005, 0.021], [0.005, -0.021]].map(([d, x]) => lg.v(pin(q + d, x, y - 0.45 * d - 7 * x * x + 0.002), t('socks', 0.05, 6, 1)));
          lg.tri(v[0], v[2], v[1]), lg.tri(v[0], v[3], v[2]);
        }
    } else loft(lg, [at(-0.075, -0.045, [0.034, 0.036], 0.1), at(0.03, -0.038, [0.041, 0.046], 0), at(0.13, -0.053, [0.045, 0.031], 0), at(0.2, -0.066, [0.03, 0.015], 0.05)], { sides: 6, side, capStart: true, capEnd: true });
    const pv = toWorld(hp);
    const kn = toWorld(knee);
    put(lg, rig < 0 ? null : (q) => (q.part ? [kn.x, kn.y, kn.z, RIG_PART_BASE + 16 * rig + (q.part === 1 ? 9 : 11) + i] : [pv.x, pv.y, pv.z, RIG_PART_BASE + 16 * rig + 3 + i]));
  }
  // the hips: a rounded block between the shirt's hem and the thighs
  {
    const pv = new Skin();
    const t = (ao) => ({ k: 'legs', ao });
    loft(pv, [{ c: hip.clone().add(V(0, -0.115, 0)), r: [0.11, 0.075], tag: t(0.4) }, { c: hip.clone().add(V(0, -0.075, 0)), r: [0.162, 0.108], tag: t(0.2) }, { c: hip.clone().add(V(0, 0.04, 0)), r: [0.146, 0.1], tag: t(0.12) }], { sides: 8, side: V(1, 0, 0), capStart: true });
    put(pv, rig < 0 ? null : () => [hipW.x, hipW.y, hipW.z, RIG_PART_BASE + 16 * rig + 5]);
  }
  // ---- the head
  const { hc, headYaw, headMove } = opts;
  const hs = s * HEAD_SCALE * (f.headScale || 1);
  const tilt = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), (f.headPitch || 0) + lean * 0.4);
  M.compose(hc, new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), headYaw).multiply(tilt), V(hs, hs, hs));
  const hat = c.hat != null;
  const h = new Skin();
  // (soft 0: the hair is its shell, with its own edge. Blended into the face's few vertices, a grey head's
  // hair lay over a dark cheek and temple as a pale patch)
  faceSkin(h, { detail: close ? 'close' : rig >= 0 ? 'fine' : 'light', soft: 0, nape: true, brim: hat && f.brim !== false ? 0.16 : 0 });
  if (!hat) hairSkin(h, { close, tag: (j) => ({ k: 'hair', ao: j === 3 ? 0 : j === 0 ? 0.02 : 0.05, g: 6 }) });
  else capSkin(h, { rows: close ? 4 : 3, cols: close ? 18 : 12, peak: f.brim === false ? 0 : close ? 9 : 6, close });
  if (f.bun) {
    // hair tied back: a knot behind the crown
    const pc = V(0, 0.022, -0.118);
    loft(h, [{ c: pc.clone().add(V(0, 0.035, 0.012)), r: [0.012, 0.012], tag: { k: 'hair', ao: 0, g: 11 } }, { c: pc, r: [0.034, 0.03], tag: { k: 'hair', ao: 0.05, g: 11 } }, { c: pc.clone().add(V(0, -0.13, -0.004)), r: [0.012, 0.01], tag: { k: 'hair', ao: 0.2, g: 11 } }], { sides: close ? 8 : 5, capStart: true });
  }
  const from = b.vertexCount;
  put(h, headMove && ((t) => headMove(t)));
  // (blind audit 11: the jaw's underside took all its light from the court: a green or a red beard. Turned
  // less than half as far down; what the chin keeps from the light is in its colour, people.js headShade)
  for (let k = 0; k < h.t.length; k++) {
    const o = (from + k) * 3;
    if (h.t[k].k === 'hair' || b.nor[o + 1] > -0.1) continue;
    const y = -0.1 + 0.35 * (b.nor[o + 1] + 0.1);
    const l = Math.hypot(b.nor[o], y, b.nor[o + 2]) || 1;
    b.nor[o] /= l;
    b.nor[o + 1] = y / l;
    b.nor[o + 2] /= l;
  }
  // (the venue shader paints the face where aSun is positive: not on hair or a hat)
  if (headMove) for (let k = 0; k < h.t.length; k++) if (h.t[k].k !== 'face') b.sun[from + k] *= -1;
}

// Add one figure to builder b.
// f = { x, y = 0, z, yaw, scale = 1, lean = 0, hip: Vector3 (local),
//       feet: [L, R] ankle targets (local), hands: [L, R] wrist targets,
//       kneePole, elbowPole: local hints, colours {shirt, legs, skin, hair,
//       shoes, hat?; near you also sleeve?, trim? (the sleeves' hems),
//       collar?, socks?, tie?, inner? (the shirt under a jacket)},
//       longSleeves, jacket (lapels, a shirt and a tie), bun (hair tied back) }
// Local frame: facing +z, x to the figure's left... (x positive = figure's left
// hand side when it faces +z is -x? we keep it simple: index 0 = -x side).
export function addFigure(b, f) {
  const s = f.scale || 1;
  const cos = Math.cos(f.yaw || 0);
  const sin = Math.sin(f.yaw || 0);
  const ox = f.x;
  const oy = f.y || 0;
  const oz = f.z;
  const toWorld = (v) => V(ox + (v.x * cos + v.z * sin) * s, oy + v.y * s, oz + (-v.x * sin + v.z * cos) * s);
  const sideW = V(cos, 0, -sin); // local +x in world
  const c = {
    shirt: 0x1c2740,
    legs: 0x2a2d33,
    skin: 0xd9a27a,
    hair: 0x3a2c22,
    shoes: 0x1a1a1a,
    ...f.colors,
  };
  let opt = f.sun != null ? { sun: f.sun } : {};
  // people standing on the court get the ground's occlusion up their legs
  // (as the chairs and benches do): darker shoes and shins, grounded
  if (oy < 0.5) Object.assign(opt, { aoBottom: 0.32, aoHeight: oy + 0.75 });
  // (round 9) a rigged official: each part's pivot and code (see the header)
  const rig = Number.isInteger(f.rig) && f.rig >= 0 ? f.rig : -1;
  const base = opt;
  const rigOpt = (pivotW, part) => (rig < 0 ? base : { ...base, move: () => [pivotW.x, pivotW.y, pivotW.z, RIG_PART_BASE + 16 * rig + part] });
  // Detail: near you the smooth skin (fineBody); 'low' (the light venue, b.figureLod, and anyone 20 m
  // or more from where you play, f.lod) has 5-sided capped limbs, 4-sided hands, shoes and brim, a
  // 6-sided torso and a 20-triangle head.
  const lod = f.lod || (Math.hypot(ox - READ_EYE.x, oz - READ_EYE.z) >= FAR_LOD_M ? 'low' : 'high');
  const low = b.figureLod === 'low' || lod === 'low';
  const sides = 5;
  const small = 4; // hands, shoes, brim
  // a part along p -> q (world): geometry geo (unit, along +y, centred),
  // cross-section w x d, extended by ext (x its width) past both ends so
  // neighbouring limbs overlap at the joints
  const part = (p, q, w, d, color, geo, ext = 0) => {
    const dir = q.clone().sub(p);
    let len = dir.length();
    if (len < 1e-4) return;
    const y = dir.divideScalar(len);
    const x = sideW.clone().sub(y.clone().multiplyScalar(sideW.dot(y)));
    if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
    x.normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    const mid = p.clone().add(q).multiplyScalar(0.5);
    len += 2 * ext * w * s;
    _basis.makeBasis(x.multiplyScalar(w * s), y.multiplyScalar(len), z.multiplyScalar(d * s));
    _basis.setPosition(mid);
    b.addGeometry(geo, _basis, color, opt);
  };
  // a limb: smooth tapered frustum (taper = end width / root width)
  const limb = (p, q, w, d, color, taper = 1, ext = 0.22) => part(p, q, w * 1.08, d * 1.08, color, limbGeo(sides, taper, true), ext);

  // ---- skeleton (local)
  const lean = f.lean || 0;
  const hip = f.hip ? f.hip.clone() : V(0, 0.93, 0);
  const up = V(0, Math.cos(lean), Math.sin(lean));
  const torsoLen = 0.52;
  const neck = hip.clone().addScaledVector(up, torsoLen);
  const headC = neck.clone().addScaledVector(up, 0.142 - NECK_DROP).add(V(0, 0.02, 0.012));
  const shX = b.figureLod === 'low' ? 0.182 : 0.172; // (into the torso's slope)
  const shoulderL = neck.clone().add(V(-shX, -0.05, 0));
  const shoulderR = neck.clone().add(V(shX, -0.05, 0));
  const hipL = hip.clone().add(V(-0.095, 0, 0));
  const hipR = hip.clone().add(V(0.095, 0, 0));
  const feet = f.feet || [V(-0.11, 0.08, 0.03), V(0.11, 0.08, 0.03)];
  const hands = f.hands || [V(-0.22, hip.y - 0.12, 0.02), V(0.22, hip.y - 0.12, 0.02)];
  const kneePole = f.kneePole || V(0, 0, 1);
  const elbowPoles = f.elbowPoles || [V(-0.3, -0.2, -1), V(0.3, -0.2, -1)];

  const hipW = toWorld(hip);
  if (rig >= 0 && f.onRig) f.onRig(rig, hipW, f.yaw || 0, [toWorld(shoulderL), toWorld(shoulderR)]);
  // the head turns toward the play in the venue shader (unless f.look is false: photographers and
  // camera operators keep their eye on the viewfinder): aMove carries the head's centre and its rest
  // yaw (stadium.js createVenueMaterial); a rigged head's w also its rig: -(10 (rig + 1) + 2 + rest yaw + pi)
  const headYaw = (f.yaw || 0) + (f.headYaw || 0);
  const hc = toWorld(headC);
  const headMove = f.look === false ? null : () => [hc.x, hc.y, hc.z, -(rig >= 0 ? 10 * (rig + 1) : 0) - 2 - (wrapAngle(headYaw) + Math.PI)];
  if (!low) {
    fineBody(b, f, c, { s, rig, hip, up, lean, headC, feet, hands, kneePole, elbowPoles, toWorld, base }, { hc, headYaw, headMove });
    return;
  }
  // torso (hips to rounded shoulders, leaning about the hip)
  opt = rigOpt(hipW, 0);
  {
    const g = torsoGeo(0.165, 0.2, 0.23, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), up);
    const yawQ = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), f.yaw || 0);
    _m.compose(toWorld(hip.clone().add(V(0, -0.04, 0))), yawQ.multiply(q), V(s, torsoLen * s + 0.04, s));
    b.addGeometry(g, _m, c.shirt, opt);
  }
  // pelvis / shorts: a rounded 8-sided block
  opt = rigOpt(hipW, 5);
  part(toWorld(hip.clone().add(V(0, b.figureLod === 'low' ? 0.05 : -0.02, 0))), toWorld(hip.clone().add(V(0, -0.12, 0))), b.figureLod === 'low' ? 0.34 : 0.32, b.figureLod === 'low' ? 0.23 : 0.2, c.legs, limbGeo(6, 0.92, true));
  // head: 20 triangles, the crown hair or a hat, the front skin
  {
    const yawQ = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), headYaw);
    const tilt = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), (f.headPitch || 0) + lean * 0.4);
    _m.compose(hc, yawQ.multiply(tilt), V(0.094 * s, 0.12 * s, 0.106 * s));
    const hat = c.hat;
    const ho = headMove ? { ...base, move: headMove } : base;
    const headColor = (p) => {
      if (b.figureLod === 'low') {
        if (p.y > 0.5 || (p.y > 0.15 && p.z < 0.05)) return hat != null ? hat : c.hair;
        return p.z < -0.4 ? c.hair : c.skin;
      }
      // (whole rows and columns of the ball: a level rim, not a zigzag through its triangles)
      if (p.y > 0.42) return hat != null ? hat : c.hair;
      const col = Math.floor((Math.atan2(p.x, p.z) / Math.PI) * 4 + 1e-6);
      return p.y > -0.45 && (col >= 2 || col < -2) ? c.hair : c.skin;
    };
    b.addFaceColored(headGeo[b.figureLod === 'low' ? 0 : 1], _m, headColor, ho);
    if (hat != null && f.brim !== false) {
      const far = b.figureLod !== 'low';
      const brim = far ? new THREE.Matrix4().compose(V(0, 0.47, 0.72), _q0, V(1.7, 0.07, 1.9)) : new THREE.Matrix4().compose(V(0, 0.36, 0.86), _q0, V(1.75, 0.07, 1.05));
      b.addGeometry(limbGeo(far ? 8 : small, 1, true), _m.clone().multiply(brim), hat, ho);
    }
  }
  // neck
  opt = rigOpt(hipW, 0);
  part(toWorld(neck.clone().add(V(0, -0.05, 0))), toWorld(headC.clone().add(V(0, -0.06, 0))), 0.106, 0.1, c.skin, limbGeo(sides, 0.94, false));
  // arms: upper arm (sleeve), forearm, hand
  for (let i = 0; i < 2; i++) {
    const sh = i ? shoulderR : shoulderL;
    const [elbow, wrist] = ik(sh, hands[i], 0.29, 0.27, elbowPoles[i]);
    const sw = toWorld(sh);
    const ew = toWorld(elbow);
    const ww = toWorld(wrist);
    opt = rigOpt(sw, 1 + i);
    const fore = f.longSleeves ? c.shirt : c.skin;
    if (b.figureLod === 'low') limb(sw, ew, 0.1, 0.105, c.shirt, 0.82);
    else {
      // (a short sleeve ends above the elbow, the bare arm goes on)
      const cut = f.longSleeves ? 1 : 0.68;
      const mid = sw.clone().lerp(ew, cut);
      if (!f.longSleeves) limb(sw.clone().lerp(ew, 0.5), ew, 0.078, 0.082, c.skin, 0.95, 0.12);
      part(sw.clone().add(V(0, 0.035 * s, 0)), mid, 0.108, 0.115, c.sleeve ?? c.shirt, armRootGeo(), 0.05);
    }
    limb(ew, ww, 0.078, 0.082, fore, 0.72);
    const hdir = wrist.clone().sub(elbow).normalize();
    part(toWorld(wrist.clone().addScaledVector(hdir, -0.005)), toWorld(wrist.clone().addScaledVector(hdir, 0.1)), 0.075, 0.042, c.skin, limbGeo(small, 0.8, true));
  }
  // legs: thigh, shin, shoe
  for (let i = 0; i < 2; i++) {
    const hp = i ? hipR : hipL;
    const [knee, ankle] = ik(hp, feet[i], 0.44, 0.43, kneePole);
    opt = rigOpt(toWorld(hp), 3 + i);
    const shin = f.bareShins ? c.skin : c.legs;
    // (they start under the shirt's hem: higher, they came through it in steps)
    if (b.figureLod === 'low') limb(toWorld(hp), toWorld(knee), 0.145, 0.155, c.legs, 0.74);
    else limb(toWorld(hp.clone().add(V(0, -0.045, 0))), toWorld(knee), 0.135, 0.14, c.legs, 0.8, 0.1);
    opt = rigOpt(toWorld(knee), 9 + i);
    limb(toWorld(knee), toWorld(ankle), 0.11, 0.115, shin, 0.66);
    // shoe: from ankle forward along the figure's facing (or f.toe), a
    // rounded 6-sided last with a flat sole
    const toe = (f.toes && f.toes[i]) || V(0, 0, 1);
    const a = ankle.clone().add(V(0, -0.045, 0)).addScaledVector(toe, -0.05);
    part(toWorld(a), toWorld(a.clone().addScaledVector(toe, 0.25)), 0.1, 0.085, c.shoes, limbGeo(small, 0.85, true));
  }
}

// ---- ready-made poses (local space; the caller sets x, z, yaw, colours)

// The angles of a pose's legs (rad from straight down, forward > 0): thigh and shin, left then right
// (officials.js: where a ball kid's run starts from)
export function legAngles(pose) {
  const out = [];
  for (let i = 0; i < 2; i++) {
    const hp = pose.hip.clone().add(V(i ? 0.088 : -0.088, -0.01, 0));
    const [knee, ankle] = ik(hp, pose.feet[i], 0.44, 0.43, pose.kneePole || V(0, 0, 1));
    out.push(Math.atan2(knee.z - hp.z, hp.y - knee.y), Math.atan2(ankle.z - knee.z, knee.y - ankle.y));
  }
  return out;
}

// sitting on a seat of height h, hands on the knees, leaning forward
export function seatedPose(h, { lean = 0.25, handsOnKnees = true, feetZ = 0.44 } = {}) {
  const hip = V(0, h + 0.1, -0.06);
  return {
    hip,
    lean,
    feet: [V(-0.13, 0.085, feetZ), V(0.13, 0.085, feetZ)],
    hands: handsOnKnees ? [V(-0.13, h + 0.16, 0.34), V(0.13, h + 0.16, 0.34)] : [V(-0.12, h + 0.12, 0.2), V(0.12, h + 0.12, 0.2)],
    kneePole: V(0, 1, 1),
    elbowPoles: [V(-0.45, -0.6, -1), V(0.45, -0.6, -1)],
  };
}

export function standingPose({ hands = 'side', lean = 0.04, spread = 0.12 } = {}) {
  const hip = V(0, 0.93, 0);
  const hp =
    hands === 'behind'
      ? [V(-0.06, 0.92, -0.17), V(0.06, 0.92, -0.17)]
      : hands === 'front'
        ? [V(-0.06, 0.88, 0.16), V(0.06, 0.88, 0.16)]
        : [V(-0.24, 0.72, 0.02), V(0.24, 0.72, 0.02)];
  return {
    hip,
    lean,
    feet: [V(-spread, 0.085, 0.02), V(spread, 0.085, 0.02)],
    hands: hp,
    kneePole: V(0, 0, 1),
    elbowPoles: hands === 'behind' ? [V(-0.6, 0, -1), V(0.6, 0, -1)] : [V(-0.4, 0, -1), V(0.4, 0, -1)],
  };
}

// ball kid on one knee, ready to sprint, hands resting on the front knee
export function kneelPose() {
  return {
    hip: V(0, 0.52, -0.02),
    lean: 0.42,
    feet: [V(-0.11, 0.06, -0.4), V(0.12, 0.085, 0.42)],
    toes: [V(0, -0.15, -1).normalize(), V(0, 0, 1)],
    hands: [V(-0.02, 0.5, 0.36), V(0.13, 0.56, 0.43)],
    kneePole: V(0, -0.35, 1),
    elbowPoles: [V(-0.6, -1, -0.2), V(0.6, -1, -0.2)],
  };
}

// walking up/down an aisle (one foot on the next step)
export function walkingPose(step = 0.22) {
  return {
    hip: V(0, 0.93 + step * 0.5, 0),
    lean: 0.08,
    feet: [V(-0.1, 0.085, -0.18), V(0.1, 0.085 + step, 0.24)],
    hands: [V(-0.22, 0.74 + step * 0.5, 0.12), V(0.22, 0.74 + step * 0.5, -0.1)],
    kneePole: V(0, 0, 1),
    elbowPoles: [V(-0.4, 0, -1), V(0.4, 0, -1)],
  };
}
