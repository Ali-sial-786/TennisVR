// A body seen from the other end of the court (perf pass 6). The far player is 14,000 triangles, 24 m away,
// where a pixel of the headset covers 17 mm of him: most of them are smaller than a pixel.
//
// addFarDetail() writes a second, coarser index behind the first one, over the same vertices: the vertices
// that share a cell of a few millimetres to a pixel (and the bone, the colour, the material and the side
// they face) become one of them, and the triangles that collapse are dropped. The skinning, the hands' poses
// and the material know nothing of it. FarDetail.pick() chooses between the two before each draw with the
// draw range: nothing is uploaded, linked or allocated.
import * as THREE from 'three';

// cell: m. from: the distance (m, at the headset's 25 pixels a degree) from which the coarse index is drawn, given back
// `back` m nearer. A camera that magnifies (the broadcast's 34 degrees) counts as that much nearer.
export const FAR_DETAIL = Object.freeze({ cell: 0.02, from: 16, back: 1.5, focal: 0.9 });

export function coarseIndex(geometry, cell) {
  const A = geometry.attributes;
  const p = A.position;
  const nor = A.normal;
  const idx = geometry.index.array;
  const cells = new Map();
  const rep = new Uint32Array(p.count);
  const members = [];
  for (let i = 0; i < p.count; i++) {
    let bone = 0;
    if (A.skinIndex) {
      let w = -1;
      for (let k = 0; k < 4; k++) if (A.skinWeight.getComponent(i, k) > w) (w = A.skinWeight.getComponent(i, k)), (bone = A.skinIndex.getComponent(i, k));
    }
    const col = A.color ? [A.color.getX(i), A.color.getY(i), A.color.getZ(i)].map((v) => Math.round(v * 12)).join() : '';
    const mat = A.aTvr ? [0, 1, 2, 3].map((k) => Math.round(A.aTvr.getComponent(i, k) * 4)).join() : '';
    const key = `${Math.floor(p.getX(i) / cell)},${Math.floor(p.getY(i) / cell)},${Math.floor(p.getZ(i) / cell)}|${bone}|${col}|${mat}|${nor.getX(i) > 0 ? 1 : 0}${nor.getZ(i) > 0 ? 1 : 0}`;
    let c = cells.get(key);
    if (c === undefined) {
      cells.set(key, (c = members.length));
      members.push([]);
    }
    members[c].push(i);
  }
  // of each cell the vertex nearest its middle stands for the others
  for (const m of members) {
    const c = [0, 0, 0];
    for (const i of m) for (let k = 0; k < 3; k++) c[k] += p.getComponent(i, k) / m.length;
    let best = m[0];
    let d0 = Infinity;
    for (const i of m) {
      const d = Math.hypot(p.getX(i) - c[0], p.getY(i) - c[1], p.getZ(i) - c[2]);
      if (d < d0) (d0 = d), (best = i);
    }
    for (const i of m) rep[i] = best;
  }
  const out = [];
  const seen = new Set();
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [rep[idx[t]], rep[idx[t + 1]], rep[idx[t + 2]]];
    if (a === b || b === c || a === c) continue;
    const key = a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a, b, c);
  }
  return out;
}

// Before the mesh's first draw.
export function addFarDetail(mesh, { cell = FAR_DETAIL.cell } = {}) {
  const g = mesh.geometry;
  const full = g.index.array;
  const far = coarseIndex(g, cell);
  const all = new full.constructor(full.length + far.length);
  all.set(full);
  all.set(far, full.length);
  g.setIndex(new THREE.BufferAttribute(all, 1));
  g.setDrawRange(0, full.length);
  g.userData.detail = { full: full.length, far: far.length, coarse: false };
  return mesh;
}

// The range to draw from this camera.
export function pickDetail(mesh, camera) {
  const d = mesh.geometry.userData.detail;
  if (!d) return;
  const m = mesh.matrixWorld.elements;
  const c = camera.matrixWorld.elements;
  const dist = (Math.hypot(m[12] - c[12], m[13] - c[13], m[14] - c[14]) * FAR_DETAIL.focal) / camera.projectionMatrix.elements[5];
  const coarse = dist > FAR_DETAIL.from - (d.coarse ? FAR_DETAIL.back : 0);
  if (coarse === d.coarse) return;
  d.coarse = coarse;
  mesh.geometry.setDrawRange(coarse ? d.full : 0, coarse ? d.far : d.full);
}
