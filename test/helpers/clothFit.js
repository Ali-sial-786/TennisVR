// How well a garment covers the limb under it, in a pose: the garment's
// triangles and the limb's vertices, both skinned with the pose's matrices
// (bodyPoses.js). Brute force, no scene.
import * as THREE from 'three';

const M = new THREE.Matrix4();
const V = new THREE.Vector3();

// geometry vertices `list` skinned with a pose -> Float32Array (x, y, z each)
export function skinned(body, list, pose) {
  const g = body.geometry;
  const P = g.attributes.position;
  const SI = g.attributes.skinIndex;
  const SW = g.attributes.skinWeight;
  const mats = [];
  const out = new Float32Array(list.length * 3);
  for (let n = 0; n < list.length; n++) {
    const v = list[n];
    let x = 0;
    let y = 0;
    let z = 0;
    for (let j = 0; j < 4; j++) {
      const w = SW.array[v * 4 + j];
      if (w === 0) continue;
      const b = SI.array[v * 4 + j];
      if (!mats[b]) {
        mats[b] = M.clone().multiplyMatrices(pose.m[b], body.skeleton.boneInverses[b]);
      }
      V.fromBufferAttribute(P, v).applyMatrix4(mats[b]);
      x += V.x * w;
      y += V.y * w;
      z += V.z * w;
    }
    out[n * 3] = x;
    out[n * 3 + 1] = y;
    out[n * 3 + 2] = z;
  }
  return out;
}

// a garment: the triangles whose three vertices pass `take(v)`; its lower and
// upper edges are where it ends
export function garment(body, take) {
  const I = body.geometry.index.array;
  const id = new Map();
  const list = [];
  const tri = [];
  const at = (v) => {
    // (vertices in one place are one: a colour edge does not end the cloth)
    if (!id.has(v)) id.set(v, list.push(v) - 1);
    return id.get(v);
  };
  for (let t = 0; t < I.length; t += 3) if (take(I[t]) && take(I[t + 1]) && take(I[t + 2])) tri.push(at(I[t]), at(I[t + 1]), at(I[t + 2]));
  const edges = new Map();
  for (let t = 0; t < tri.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = tri[t + e];
      const b = tri[t + ((e + 1) % 3)];
      const k = a < b ? a * 65536 + b : b * 65536 + a;
      edges.set(k, (edges.get(k) || 0) + 1);
    }
  const edge = new Uint8Array(list.length);
  for (const [k, n] of edges) if (n === 1) edge[Math.floor(k / 65536)] = edge[k % 65536] = 1;
  return { list, tri: Uint16Array.from(tri), edge };
}

// For each point: how far it is outside the garment (m, > 0 outside, its
// nearest point not on the garment's edge), the worst; [depth, point index].
export function worstOutside(G, pos, pts, min = 0) {
  const T = G.tri;
  const n = T.length / 3;
  const N = new Float32Array(pos.length);
  for (let t = 0; t < n; t++) {
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    const ux = pos[b] - pos[a];
    const uy = pos[b + 1] - pos[a + 1];
    const uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a];
    const vy = pos[c + 1] - pos[a + 1];
    const vz = pos[c + 2] - pos[a + 2];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      N[i] += x;
      N[i + 1] += y;
      N[i + 2] += z;
    }
  }
  const A = new THREE.Vector3();
  const tri = new THREE.Triangle();
  const p = new THREE.Vector3();
  const c = new THREE.Vector3();
  const w = new THREE.Vector3();
  const out = [];
  for (let i = 0; i < pts.length; i += 3) {
    p.set(pts[i], pts[i + 1], pts[i + 2]);
    let best = Infinity;
    let bt = -1;
    for (let t = 0; t < n; t++) {
      // (cheap reject on the first vertex: no triangle of these is over 9 cm long)
      const a = T[t * 3] * 3;
      const dx = pos[a] - p.x;
      const dy = pos[a + 1] - p.y;
      const dz = pos[a + 2] - p.z;
      const d0 = Math.sqrt(dx * dx + dy * dy + dz * dz) - 0.14;
      if (d0 > 0 && d0 * d0 > best) continue;
      tri.a.fromArray(pos, a);
      tri.b.fromArray(pos, T[t * 3 + 1] * 3);
      tri.c.fromArray(pos, T[t * 3 + 2] * 3);
      tri.closestPointToPoint(p, A);
      const d = A.distanceToSquared(p);
      if (d < best) {
        best = d;
        bt = t;
        c.copy(A);
      }
    }
    tri.a.fromArray(pos, T[bt * 3] * 3);
    tri.b.fromArray(pos, T[bt * 3 + 1] * 3);
    tri.c.fromArray(pos, T[bt * 3 + 2] * 3);
    if (!tri.getBarycoord(c, w)) continue;
    const vs = [T[bt * 3], T[bt * 3 + 1], T[bt * 3 + 2]];
    // (on the garment's edge: past the hem or above the waist, not through the cloth)
    const inner = (w.x > 1e-4 && !G.edge[vs[0]]) || (w.y > 1e-4 && !G.edge[vs[1]]) || (w.z > 1e-4 && !G.edge[vs[2]]);
    if (!inner) continue;
    let s = 0;
    for (let j = 0; j < 3; j++) {
      const o = vs[j] * 3;
      const l = Math.hypot(N[o], N[o + 1], N[o + 2]) || 1;
      s += (w.getComponent(j) * (N[o] * (p.x - c.x) + N[o + 1] * (p.y - c.y) + N[o + 2] * (p.z - c.z))) / l;
    }
    if (s > min) out.push([Math.min(s, Math.sqrt(best)), i / 3]);
  }
  return out.sort((a, b) => b[0] - a[0]);
}
