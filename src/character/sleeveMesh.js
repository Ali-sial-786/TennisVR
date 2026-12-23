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
import { MAT, smoothstep } from './meshKit.js';

// bones after the solver's and the ponytail's (headMesh TAIL_BONE)
export const SLEEVE_BONE = Object.freeze({ hitHalf: BONE_COUNT + 1, hitFull: BONE_COUNT + 2, offHalf: BONE_COUNT + 3, offFull: BONE_COUNT + 4 });
const k = DIM.pelvisHeight / 0.995;
// the upper arm's direction in the rest (chest frame, hitting side +x): out,
// down and a little forward, the middle of what a tennis player's arm does
export const REST_DIR = new THREE.Vector3(0.62, -0.68, 0.39).normalize();
// the joint at rest (body space, as the torso's bind pose)
export function shoulderRest(side, out = new THREE.Vector3()) {
  return out.set(side * DIM.shoulder[0], DIM.pelvisHeight + DIM.pelvisToSpine + DIM.spineToChest + DIM.shoulder[1], DIM.shoulder[2]);
}

// The shoulder blade's share, as drawn (the solved arm keeps its elbow): the
// joint slides `in` m toward the breastbone and `fwd` m forward as the arm
// goes across the body, `up` m up (and `upIn` in) as it goes overhead and
// `back` m back behind it.
export const GIRDLE = Object.freeze({ in: 0.03, fwd: 0.018, up: 0.022, upIn: 0.02, back: 0.014 });

// Rings: [along, up, forward, radius up, radius forward, w, kind]. Up to the
// joint the path runs outward from the chest (along = m short of the joint,
// negative), from it down the arm. w: 0 chest .. 0.5 half swing .. 1 full.
const RINGS = [
  [-0.062, -0.024, 0.006, 0.054, 0.072, 0, 'shirt'],
  [-0.045, -0.0205, 0.005, 0.053, 0.068, 0.04, 'shirt'],
  [-0.028, -0.0175, 0.004, 0.0515, 0.0625, 0.16, 'shirt'],
  [-0.012, -0.0145, 0.003, 0.05, 0.057, 0.34, 'shirt'],
  [0.004, -0.0115, 0.002, 0.0485, 0.0535, 0.52, 'shirt'],
  [0.022, -0.008, 0.001, 0.048, 0.0515, 0.72, 'shirt'],
  [0.045, -0.004, 0, 0.048, 0.0505, 0.9, 'shirt'],
  [0.075, 0, 0, 0.0485, 0.0505, 1, 'shirt'],
  [0.118, 0, 0, 0.0515, 0.0525, 1, 'shirt'],
  [0.1185, 0, 0, 0.0518, 0.0528, 1, 'trim'],
  [0.128, 0, 0, 0.0514, 0.0524, 1, 'trim'],
  [0.1285, 0, 0, 0.0475, 0.048, 1, 'inner'],
  [0.122, 0, 0, 0.044, 0.044, 1, 'inner'],
];
const SEGS = 18;

export function sleeve(B, side, colors) {
  const bones = side > 0 ? [SLEEVE_BONE.hitHalf, SLEEVE_BONE.hitFull] : [SLEEVE_BONE.offHalf, SLEEVE_BONE.offFull];
  const J = shoulderRest(side);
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
    const base = kind === 'trim' ? colors.trim : kind === 'inner' ? colors.shirtInner : colors.shirt;
    for (let i = 0; i < SEGS; i++) {
      const th = (i / SEGS) * Math.PI * 2;
      const cu = Math.cos(th);
      const sf = Math.sin(th);
      p.copy(c).addScaledVector(U, cu * ru * k).addScaledVector(F, sf * rf * k);
      // the armpit side in shade, a soft fold round the armhole
      let f = 1 - 0.24 * Math.max(0, -cu) * smoothstep(0.1, -0.01, s) - 0.05 * smoothstep(0.02, -0.02, s) * Math.max(0, Math.cos(th * 3));
      if (kind === 'shirt' && s > 0.05) f *= 1 - 0.05 * Math.max(0, -cu);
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
}
