// How far the skin of the off hand and forearm is from the head (face, hair,
// cap and all), for a posed PlayerBody: along the ray from the middle of the
// head, against the furthest surface that way (a map of 3 degree bins, filled
// from the head's triangles).
import * as THREE from 'three';
import { BONE } from '../../src/character/skeleton.js';

const NU = 120; // around
const NV = 60; // pole to pole
const v = new THREE.Vector3();
const inv = new THREE.Matrix4();
const binOf = (p) => {
  const u = Math.floor(((Math.atan2(p.z, p.x) / (2 * Math.PI) + 1) % 1) * NU) % NU;
  return Math.min(NV - 1, Math.floor((Math.acos(Math.max(-1, Math.min(1, p.y / (p.length() || 1)))) / Math.PI) * NV)) * NU + u;
};

export class HeadClear {
  constructor(body) {
    this.body = body;
    const g = body.mesh.geometry;
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    this.arm = [];
    const head = [];
    for (let i = 0; i < si.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
      const b = si.getComponent(i, best);
      if (b === BONE.head) head.push(i);
      else if (b === BONE.handOff || b === BONE.forearmOff) this.arm.push(i);
    }
    this.into();
    const pts = new Map(head.map((i) => [i, this.at(i, new THREE.Vector3())]));
    this.mid = new THREE.Box3().setFromPoints([...pts.values()]).getCenter(new THREE.Vector3());
    for (const p of pts.values()) p.sub(this.mid);
    this.R = new Float32Array(NU * NV);
    const I = g.index.array;
    for (let t = 0; t < I.length; t += 3) {
      const [a, b, c] = [pts.get(I[t]), pts.get(I[t + 1]), pts.get(I[t + 2])];
      if (!a || !b || !c) continue;
      const n = Math.min(40, 2 + Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 0.003));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        v.set(0, 0, 0).addScaledVector(a, i / n).addScaledVector(b, j / n).addScaledVector(c, (n - i - j) / n);
        const k = binOf(v);
        this.R[k] = Math.max(this.R[k], v.length());
      }
    }
  }

  into() {
    this.body.group.updateMatrixWorld(true);
    inv.copy(this.body.bones[BONE.head].matrixWorld).invert();
  }

  // vertex i, posed, in the head's frame
  at(i, out) {
    this.body.mesh.getVertexPosition(i, out);
    return out.applyMatrix4(this.body.mesh.matrixWorld).applyMatrix4(inv);
  }

  // the least clearance now (m; under 0: inside the head)
  least(set = this.arm) {
    this.into();
    let least = 9;
    for (const i of set) {
      this.at(i, v).sub(this.mid);
      const d = v.length() - this.R[binOf(v)];
      if (d < least) {
        least = d;
        this.who = i;
      }
    }
    return least;
  }
}
