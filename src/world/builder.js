// Static-geometry accumulator. Everything untextured in the venue (stands,
// posts, chair, benches, tape, frames) is appended here with a per-vertex
// colour and becomes ONE merged mesh — one draw call for hundreds of parts.
// Colours may carry a baked vertical gradient (darker at the foot of an object)
// so the flat Lambert shading still reads as grounded.
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const _c = new THREE.Color();

export class MeshBuilder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.idx = [];
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  // Append a three.js geometry transformed by `matrix`. `color` is a hex or
  // THREE.Color, or a function (localPosition, worldPosition) -> THREE.Color.
  addGeometry(geo, matrix, color, { aoBottom = 0, aoHeight = 1 } = {}) {
    const base = this.vertexCount;
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    _nm.getNormalMatrix(matrix);
    const fixed = typeof color === 'function' ? null : _c.set(color).clone();
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const local = typeof color === 'function' ? _v.clone() : null;
      _v.applyMatrix4(matrix);
      this.pos.push(_v.x, _v.y, _v.z);
      _n.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize();
      this.nor.push(_n.x, _n.y, _n.z);
      const c = fixed || color(local, _v);
      let k = 1;
      if (aoBottom > 0) {
        // darken toward the ground (world height 0..aoHeight)
        const h = THREE.MathUtils.clamp(_v.y / aoHeight, 0, 1);
        k = 1 - aoBottom * (1 - h);
      }
      this.col.push(c.r * k, c.g * k, c.b * k);
    }
    if (geo.index) {
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i++) this.idx.push(base + ix[i]);
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
    return this;
  }

  // Axis-aligned (optionally yawed) box given centre and size.
  box(cx, cy, cz, sx, sy, sz, color, { rotY = 0, rotX = 0, rotZ = 0, aoBottom = 0, aoHeight = 1 } = {}) {
    const g = MeshBuilder._box || (MeshBuilder._box = new THREE.BoxGeometry(1, 1, 1));
    _q.setFromEuler(_e.set(rotX, rotY, rotZ, 'YXZ'));
    _m.compose(_p.set(cx, cy, cz), _q, _s.set(sx, sy, sz));
    return this.addGeometry(g, _m, color, { aoBottom, aoHeight });
  }

  // Box spanning two points (a beam/strut) with square cross-section `t`.
  beam(ax, ay, az, bx, by, bz, t, color, opts) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    const g = MeshBuilder._box || (MeshBuilder._box = new THREE.BoxGeometry(1, 1, 1));
    _v.set(dx, dy, dz).normalize();
    _q.setFromUnitVectors(_n.set(0, 1, 0), _v);
    _m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(t, len, t));
    return this.addGeometry(g, _m, color, opts);
  }

  cylinder(cx, cy, cz, r, h, color, segments = 10, opts) {
    const key = '_cyl' + segments;
    const g = MeshBuilder[key] || (MeshBuilder[key] = new THREE.CylinderGeometry(1, 1, 1, segments, 1));
    _m.compose(_p.set(cx, cy, cz), _q.identity(), _s.set(r, h, r));
    return this.addGeometry(g, _m, color, opts);
  }

  // Quad from four corners (counter-clockwise seen from the front).
  quad(a, b, c, d, color, colorTop = null) {
    const base = this.vertexCount;
    _v.subVectors(b, a);
    _n.subVectors(d, a);
    const nx = _v.y * _n.z - _v.z * _n.y;
    const ny = _v.z * _n.x - _v.x * _n.z;
    const nz = _v.x * _n.y - _v.y * _n.x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const c0 = _c.set(color);
    const r0 = c0.r;
    const g0 = c0.g;
    const b0 = c0.b;
    let r1 = r0;
    let g1 = g0;
    let b1 = b0;
    if (colorTop != null) {
      const c1 = _c.set(colorTop);
      r1 = c1.r;
      g1 = c1.g;
      b1 = c1.b;
    }
    const pts = [a, b, c, d];
    for (let i = 0; i < 4; i++) {
      const p = pts[i];
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(nx / nl, ny / nl, nz / nl);
      const top = i >= 2;
      this.col.push(top ? r1 : r0, top ? g1 : g0, top ? b1 : b0);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    return this;
  }

  build(material) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    const n = this.vertexCount;
    geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}

export function freeze(obj) {
  obj.matrixAutoUpdate = false;
  obj.updateMatrix();
  return obj;
}
