// The shoulder and the short sleeve (polish pass 2 review): one open tube of
// shirt from an armhole just inside the torso, round the shoulder joint and
// down the upper arm to the hem, modelled with the arm half raised (REST_DIR)
// the way a garment is, so no pose is far from its rest. It has no end cap:
// the old sleeve was a capped tube on the arm bone, and whichever way the cap
// was shaped it stood out of the shoulder line as a ball when the arm left
// the side. It follows two helper bones per arm at the shoulder joint, both
// free of the arm's own twist: one with half the arm's swing from REST_DIR,
// one with all of it (PlayerBody.writeSleeves), so the deltoid keeps its
// volume from the take-back to a serve.
import * as THREE from 'three';
import { BONE, BONE_COUNT, DIM } from './skeleton.js';
import { MAT, smoothstep, bell } from './meshKit.js';

// bones after the solver's and the ponytail's (headMesh TAIL_BONE)
export const SLEEVE_BONE = Object.freeze({ hitHalf: BONE_COUNT + 1, hitFull: BONE_COUNT + 2, offHalf: BONE_COUNT + 3, offFull: BONE_COUNT + 4 });
const k = DIM.pelvisHeight / 0.995;
// the upper arm's direction in the rest (chest frame, hitting side +x): out,
// down and a little forward, the middle of what a tennis player's arm does
export const REST_DIR = new THREE.Vector3(0.62, -0.68, 0.39).normalize();
// the joint at rest (body space, as the torso's bind pose)
// (narrower or broader shoulders, bodyMesh DEFAULT_BUILD: the joint as drawn)
export const shoulderIn = (build) => DIM.shoulder[0] * (1 - ((build && build.shoulder) ?? 1));
export function shoulderRest(side, out = new THREE.Vector3(), build = null) {
  return out.set(side * (DIM.shoulder[0] - shoulderIn(build)), DIM.pelvisHeight + DIM.pelvisToSpine + DIM.spineToChest + DIM.shoulder[1], DIM.shoulder[2]);
}

// The shoulder blade's share, as drawn (the solved arm keeps its elbow): the
// joint slides `in` m toward the breastbone and `fwd` m forward as the arm
// goes across the body, `up` m up (and `upIn` in) as it goes overhead and
// `back` m back behind it.
export const GIRDLE = Object.freeze({ in: 0.03, fwd: 0.018, up: 0.026, upIn: 0.006, back: 0.014 });

// Rings: [along, up, forward, radius up, radius forward, w, kind]. Up to the
// joint the path runs outward from the chest (along = m short of the joint,
// negative), from it down the arm. w: 0 chest .. 0.5 half swing .. 1 full.
const RINGS = [
  [-0.062, -0.034, 0.004, 0.044, 0.066, 0, 'shirt'],
  [-0.045, -0.0325, 0.004, 0.0445, 0.0635, 0.01, 'shirt'],
  [-0.028, -0.0305, 0.003, 0.0455, 0.0595, 0.07, 'shirt'],
  [-0.012, -0.0275, 0.002, 0.0465, 0.0555, 0.2, 'shirt'],
  [0.004, -0.023, 0.001, 0.0475, 0.053, 0.42, 'shirt'],
  // (the deltoid under the cloth, then in a little to the hem)
  [0.022, -0.017, 0.0005, 0.0498, 0.0528, 0.68, 'shirt'],
  [0.045, -0.009, 0, 0.0525, 0.0535, 0.92, 'shirt'],
  [0.075, -0.003, 0, 0.0525, 0.053, 1, 'shirt'],
  // (the cloth and the hem's band share a line: bodyMesh EDGE)
  [0.118, 0, 0, 0.0518, 0.0528, 1, 'shirt'],
  [0.118, 0, 0, 0.0518, 0.0528, 1, 'trim'],
  [0.128, 0, 0, 0.052, 0.053, 1, 'trim'],
  [0.1285, 0, 0, 0.0475, 0.048, 1, 'inner'],
  [0.122, 0, 0, 0.044, 0.044, 1, 'inner'],
];
const SEGS = 18;

export function sleeve(B, side, colors) {
  const bones = side > 0 ? [SLEEVE_BONE.hitHalf, SLEEVE_BONE.hitFull] : [SLEEVE_BONE.offHalf, SLEEVE_BONE.offFull];
  const J = shoulderRest(side, undefined, colors.build);
  const kr = k * (1 + (colors.build.limb - 1) * (colors.build.limb > 1 ? 0.92 : 0.5)); // (the sleeve hangs looser on a thin arm)
  const d = new THREE.Vector3(side * REST_DIR.x, REST_DIR.y, REST_DIR.z);
  const outX = new THREE.Vector3(side, 0, 0);
  const T = new THREE.Vector3();
  const U = new THREE.Vector3();
  const F = new THREE.Vector3();
  const c = new THREE.Vector3();
  const p = new THREE.Vector3();
  const col = new THREE.Color();
  const v0 = B.count;
  const i0 = B.idx.length;
  const path = [];
  B.m = MAT.fabric;
  for (const [s, up, fwd, ru, rf, w, kind] of RINGS) {
    // the ring's axis turns from outward to down the arm round the joint
    T.copy(outX).lerp(d, smoothstep(-0.05, 0.035, s)).normalize();
    // up: away from the armpit; F completes the ring
    U.set(0, 1, 0).addScaledVector(T, -T.y).normalize();
    F.crossVectors(outX, U).multiplyScalar(side).addScaledVector(T, 0);
    F.addScaledVector(T, -F.dot(T)).normalize();
    if (F.z < 0) F.negate();
    c.copy(J).addScaledVector(s < 0 ? outX : d, s * k);
    c.addScaledVector(U, up * k).addScaledVector(F, fwd * k);
    if (kind === 'shirt') path.push({ c: c.clone(), T: T.clone(), U: U.clone(), F: F.clone(), ru: ru * kr, rf: rf * kr });
    const base = kind === 'trim' ? colors.trim : kind === 'inner' ? colors.shirtInner : colors.shirt;
    for (let i = 0; i < SEGS; i++) {
      const th = (i / SEGS) * Math.PI * 2;
      const cu = Math.cos(th);
      const sf = Math.sin(th);
      // (the underside is deeper round the joint: with the arm down it is
      // inside the torso, with the arm up it is the cloth under the shoulder)
      const under = kind === 'shirt' && cu < 0 ? 1 + 0.42 * bell((s - 0.004) / 0.066) : 1;
      p.copy(c).addScaledVector(U, cu * ru * under * kr).addScaledVector(F, sf * rf * kr);
      // the armpit side in shade, a soft fold round the armhole
      let f = 1 - 0.34 * Math.max(0, -cu) * smoothstep(0.1, -0.01, s);
      if (kind === 'shirt') f *= 1 - 0.22 * bell((s - 0.012) / 0.032) * Math.abs(sf) + 0.07 * bell((s - 0.058) / 0.04) * Math.max(0, sf) - 0.2 * bell((s - 0.092 - 0.014 * Math.sin(th * 2 + 0.7)) / 0.017) * (0.45 + 0.55 * Math.sin(th * 3 + side)); // (and creases over the hem)
      if (kind === 'shirt' && s > 0.05) f *= 1 - 0.14 * Math.max(0, -cu);
      col.copy(base).multiplyScalar(f);
      const b = w <= 0 ? [BONE.chest] : w < 0.5 ? [BONE.chest, bones[0]] : w < 1 ? [bones[0], bones[1]] : [bones[1]];
      const wt = w <= 0 || w >= 1 ? [1] : w < 0.5 ? [1 - 2 * w, 2 * w] : [2 - 2 * w, 2 * w - 1];
      B.vertex(p, col, b, wt);
    }
  }
  // (F x U against T decides the winding: mirrored on the off side)
  for (let r = 0; r < RINGS.length - 1; r++)
    for (let i = 0; i < SEGS; i++) {
      const a = v0 + r * SEGS + i;
      const b = v0 + r * SEGS + ((i + 1) % SEGS);
      if (side > 0) {
        B.tri(a, a + SEGS, b + SEGS);
        B.tri(a, b + SEGS, b);
      } else {
        B.tri(a, b + SEGS, a + SEGS);
        B.tri(a, b, b + SEGS);
      }
    }
  B.normals(v0, i0);
  // outward? (the shirt rings' normals away from the ring's own centre)
  let out = 0;
  for (let i = 0; i < SEGS; i++) {
    const a = (v0 + 7 * SEGS + i) * 3;
    const o = (v0 + 7 * SEGS + ((i + SEGS / 2) % SEGS)) * 3;
    for (let q = 0; q < 3; q++) out += B.nrm[a + q] * (B.pos[a + q] - B.pos[o + q]);
  }
  if (out < 0) {
    for (let t = i0; t < B.idx.length; t += 3) {
      const x = B.idx[t + 1];
      B.idx[t + 1] = B.idx[t + 2];
      B.idx[t + 2] = x;
    }
    for (let i = v0 * 3; i < B.nrm.length; i++) B.nrm[i] = -B.nrm[i];
  }
  return { from: v0, to: B.count, path, J };
}

// The shoulder as one surface (second review: the sleeve stood up out of the
// shoulder line and met the chest in a crease): the torso and the sleeve are
// two solids, and near where they meet the vertices of each are pushed out
// to their smooth union (a fillet about WELD m wide) and take its normal, so
// trapezius, deltoid and sleeve run into each other in one slope and the
// shading has no edge. Vertices well inside the other solid stay hidden.
export const WELD = 0.07;
export function weldShoulder(B, side, trunk, sl) {
  const { prof } = trunk;
  const p = new THREE.Vector3();
  const g = new THREE.Vector3();
  const d = new THREE.Vector3();
  const e = 2.3;
  // about signed distances (m): the level function over its slope
  const torsoF = (x, y, z) => {
    const yy = y / k;
    let i = 0;
    while (i < prof.length - 2 && prof[i + 1][0] < yy) i++;
    const t = Math.max(0, Math.min(1, (yy - prof[i][0]) / (prof[i + 1][0] - prof[i][0] || 1)));
    const at = (c) => (prof[i][c] + (prof[i + 1][c] - prof[i][c]) * t) * k;
    const rx = Math.max(0.004, at(1));
    const rz = Math.max(0.004, at(2));
    const over = Math.max(0, yy - prof[prof.length - 1][0]) * 10;
    return Math.pow(Math.pow(Math.abs(x) / rx, e) + Math.pow(Math.abs(z - at(3)) / rz, e), 1 / e) - 1 + over;
  };
  const sleeveF = (x, y, z) => {
    let best = Infinity;
    const P = sl.path;
    for (let i = 0; i < P.length - 1; i++) {
      const A = P[i];
      const C = P[i + 1];
      const lx = C.c.x - A.c.x;
      const ly = C.c.y - A.c.y;
      const lz = C.c.z - A.c.z;
      let t = ((x - A.c.x) * lx + (y - A.c.y) * ly + (z - A.c.z) * lz) / (lx * lx + ly * ly + lz * lz);
      t = Math.max(0, Math.min(1, t));
      d.set(x - A.c.x - lx * t, y - A.c.y - ly * t, z - A.c.z - lz * t);
      const u = (d.dot(A.U) * (1 - t) + d.dot(C.U) * t) / (A.ru + (C.ru - A.ru) * t);
      const f = (d.dot(A.F) * (1 - t) + d.dot(C.F) * t) / (A.rf + (C.rf - A.rf) * t);
      const s = (d.dot(A.T) * (1 - t) + d.dot(C.T) * t) / 0.05;
      best = Math.min(best, Math.sqrt(u * u + f * f + s * s) - 1);
    }
    return best;
  };
  const h = 0.0025;
  const dist = (f, x, y, z) => {
    const v = f(x, y, z);
    const gx = f(x + h, y, z) - f(x - h, y, z);
    const gy = f(x, y + h, z) - f(x, y - h, z);
    const gz = f(x, y, z + h) - f(x, y, z - h);
    return (v * 2 * h) / Math.max(1e-3, Math.sqrt(gx * gx + gy * gy + gz * gz));
  };
  const J = sl.J;
  // (over the top of the shoulder only: under the arm the cloth folds, and a
  // fillet there would stand out as a bulge once the arm is raised)
  const width = (y) => Math.max(1e-4, WELD * smoothstep(J.y - 0.075, J.y - 0.005, y));
  let W = 0; // (held while a vertex' gradient is taken)
  const union = (x, y, z) => {
    const a = dist(torsoF, x, y, z);
    const b = dist(sleeveF, x, y, z);
    const m = Math.max(W - Math.abs(a - b), 0) / W;
    return Math.min(a, b) - (m * m * W) / 4;
  };
  for (const [from, to, other] of [[trunk.from, trunk.to, sleeveF], [sl.from, sl.to, torsoF]]) {
    for (let v = from; v < to; v++) {
      const o = v * 3;
      p.set(B.pos[o], B.pos[o + 1], B.pos[o + 2]);
      if (p.x * side < 0.05 || p.distanceTo(J) > 0.2) continue;
      const kind = from === sl.from ? RINGS[Math.floor((v - from) / SEGS)][6] : 'shirt';
      if (kind !== 'shirt') continue;
      const dO = dist(other, p.x, p.y, p.z);
      W = width(p.y);
      if (dO < -0.09 || dO > W || W < 0.004) continue;
      const inside = dO < -0.006;
      if (inside && p.y < J.y - 0.02) continue;
      for (let it = 0; it < 4; it++) {
        const m = union(p.x, p.y, p.z);
        g.set(union(p.x + h, p.y, p.z) - union(p.x - h, p.y, p.z), union(p.x, p.y + h, p.z) - union(p.x, p.y - h, p.z), union(p.x, p.y, p.z + h) - union(p.x, p.y, p.z - h)).normalize();
        // (one just inside comes to 3 mm under the surface: left deep, the
        // triangles from it to its pushed-out neighbour stood up as a step)
        if (it < 3) p.addScaledVector(g, Math.max(-0.004, Math.min(0.012, (inside ? -0.003 : 0) - m)));
      }
      B.pos[o] = p.x;
      B.pos[o + 1] = p.y;
      B.pos[o + 2] = p.z;
      // (its own normal back in toward the fillet's far edge)
      const w = (1 - smoothstep(W * 0.6, W, dO)) * smoothstep(0, WELD * 0.4, W);
      const l = Math.hypot(g.x * w + B.nrm[o] * (1 - w), g.y * w + B.nrm[o + 1] * (1 - w), g.z * w + B.nrm[o + 2] * (1 - w)) || 1;
      B.nrm[o] = (g.x * w + B.nrm[o] * (1 - w)) / l;
      B.nrm[o + 1] = (g.y * w + B.nrm[o + 1] * (1 - w)) / l;
      B.nrm[o + 2] = (g.z * w + B.nrm[o + 2] * (1 - w)) / l;
    }
  }
}
