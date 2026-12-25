// What the view leaves out (perf pass 6). The venue surrounds you: the stand behind you, and the people in
// it, went through the vertex shader every frame for nothing. A zone is a mesh with the box its parts stay
// in; before the scene is drawn each box is tested against the view (WebGLRenderer calls scene.onBeforeRender with
// the camera, once its pose is this frame's). In a session against each eye's: that camera's own projection is only
// the left eye's (three r187), and what only the right eye saw at its edge was missing there until perf pass 7.
//
// A box and not three's sphere: the sphere round a stand 30 m wide reaches over the court to where you
// stand, and is never out of view. The answer goes through three's own culling (an endless or an empty
// bounding sphere), so `visible` stays its owner's (the light path) and a mesh with frustumCulled = false
// (main.js primeBuffers) is always drawn.
//
// (perf pass 7) A box can be outside the view and yet outside none of its six planes: the stand behind you, when
// your head is turned or bent and a lower corner of the view points back, under the court. So the boxes' own faces
// are asked too: is all of the view above the ground on the far side of one?
import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _f = new THREE.Frustum();
const _v = new THREE.Vector3();
const FAR = 200; // m: past everything that has a zone
const GROUND = -0.5; // m: nothing in a zone is lower
const CORNERS = [-1, -1, 1, -1, 1, 1, -1, 1]; // (round the view)
const _ray = new Float64Array(12);

export class ViewZones {
  constructor() {
    this.list = [];
    this.rings = [];
    this.parts = [];
    this.min = new Float64Array(3); // the reach of the view above the ground
    this.max = new Float64Array(3);
  }

  // box: in world space (the venue never moves), with room for whatever the shader moves; or several, when the parts
  // are apart (perf pass 7: both side stands are one mesh, and one box round them held the court you stand on).
  add(mesh, box) {
    this._own(mesh);
    this.list.push({ mesh, boxes: Array.isArray(box) ? box : [box] });
    return mesh;
  }

  // (perf pass 7) A part of a mesh that is always drawn: show(true or false) sets whether it is in the mesh's range.
  part(box, show) {
    this.parts.push({ mark: this.add(new THREE.Object3D(), box), show });
  }

  // (perf pass 7) The ring (ringOf, below) is drawn in place of its two sources while both are shown: one draw, of the
  // shortest run of its sectors that holds all of them in view.
  ring(ring) {
    this._own(ring.mesh);
    ring.marks = ring.boxes.map((b) => {
      const mark = this.add(new THREE.Object3D(), b);
      const z = this.list.at(-1);
      z.ring = ring;
      z.hull = b.reduce((h, c) => h.union(c), new THREE.Box3());
      return mark;
    });
    this.rings.push(ring);
    return ring.mesh;
  }

  _own(mesh) {
    mesh.frustumCulled = true;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity); // (three reads the object's own first)
  }

  _put(x, y, z) {
    const { min, max } = this;
    if (x < min[0]) min[0] = x;
    if (x > max[0]) max[0] = x;
    if (y < min[1]) min[1] = y;
    if (y > max[1]) max[1] = y;
    if (z < min[2]) min[2] = z;
    if (z > max[2]) max[2] = z;
  }

  // The box round the part of the view that is above the ground: the eye, the four edges (to the ground or FAR), and
  // where the far face's sides go under the ground.
  _reach(camera) {
    const e = camera.matrixWorld.elements;
    this.min.fill(Infinity);
    this.max.fill(-Infinity);
    const ex = e[12];
    const ey = e[13];
    const ez = e[14];
    this._put(ex, ey, ez);
    for (let i = 0; i < 4; i++) {
      _v.set(CORNERS[i * 2], CORNERS[i * 2 + 1], 0.5).applyMatrix4(camera.projectionMatrixInverse);
      const k = FAR / -_v.z;
      const x = _v.x * k;
      const y = _v.y * k;
      const wx = e[0] * x + e[4] * y - e[8] * FAR;
      const wy = e[1] * x + e[5] * y - e[9] * FAR;
      const wz = e[2] * x + e[6] * y - e[10] * FAR;
      _ray[i * 3] = wx;
      _ray[i * 3 + 1] = wy;
      _ray[i * 3 + 2] = wz;
      const t = ey + wy < GROUND ? Math.max(0, (GROUND - ey) / wy) : 1;
      this._put(ex + wx * t, ey + wy * t, ez + wz * t);
    }
    for (let i = 0; i < 4; i++) {
      const a = i * 3;
      const b = ((i + 1) % 4) * 3;
      const ya = ey + _ray[a + 1] - GROUND;
      const yb = ey + _ray[b + 1] - GROUND;
      if (ya < 0 === yb < 0) continue;
      const t = ya / (ya - yb);
      this._put(ex + _ray[a] + (_ray[b] - _ray[a]) * t, GROUND, ez + _ray[a + 2] + (_ray[b + 2] - _ray[a + 2]) * t);
    }
  }

  // What this camera sees is shown (cull has hidden everything before the first).
  _look(camera) {
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _f.setFromProjectionMatrix(_m, camera.coordinateSystem, camera.reversedDepth);
    this._reach(camera);
    for (let i = 0; i < this.list.length; i++) {
      const z = this.list[i];
      if (z.mesh.boundingSphere.radius > 0 || (z.ring && !z.ring.on)) continue;
      if (z.hull && !this._sees(z.hull)) continue;
      for (let k = 0; k < z.boxes.length; k++) {
        if (!this._sees(z.boxes[k])) continue;
        z.mesh.boundingSphere.radius = Infinity;
        break;
      }
    }
  }

  _sees(b) {
    const { min: lo, max: hi } = this;
    return !(b.max.x < lo[0] || b.min.x > hi[0] || b.max.y < lo[1] || b.min.y > hi[1] || b.max.z < lo[2] || b.min.z > hi[2]) && _f.intersectsBox(b);
  }

  cull(camera) {
    const eyes = camera.isArrayCamera ? camera.cameras : null;
    const n = eyes ? eyes.length : 1;
    for (let i = 0; i < this.list.length; i++) this.list[i].mesh.boundingSphere.radius = -Infinity;
    for (let i = 0; i < this.rings.length; i++) this.rings[i].on = this.rings[i].a.visible && this.rings[i].b.visible;
    for (let e = 0; e < n; e++) this._look(eyes ? eyes[e] : camera);
    for (let i = 0; i < this.parts.length; i++) this.parts[i].show(this.parts[i].mark.boundingSphere.radius > 0);
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      r.mesh.boundingSphere.radius = r.on && r.turn() ? Infinity : -Infinity;
      if (r.on) r.a.boundingSphere.radius = r.b.boundingSphere.radius = -Infinity;
    }
  }
}

// The instances of two meshes of the same figure and material, sorted by their direction from where you play into
// `sectors` of about as many each, twice over in one buffer: any run of neighbouring sectors is one range of it, across
// the seam too. WebGL 2 has no first instance for a draw, so there is a geometry for each sector to start at: the
// same buffers, read from further on. pad: the room round a person's middle (their matrix's place + lift).
export function ringOf(a, b, { sectors = 32, centre = [0, 14], lift = 1.2, pad = [1.3, 1.4, 0.8] } = {}) {
  const from = [a, b].flatMap((m) => {
    const at = { instanceMatrix: m.instanceMatrix, ...(m.instanceColor && { instanceColor: m.instanceColor }) };
    for (const [k, v] of Object.entries(m.geometry.attributes)) if (v.isInstancedBufferAttribute) at[k] = v;
    return Array.from({ length: m.count }, (_, i) => {
      const e = m.instanceMatrix.array;
      const [x, y, z] = [e[i * 16 + 12], e[i * 16 + 13], e[i * 16 + 14]];
      return { at, i, x, y: y + lift, z, turn: Math.atan2(x - centre[0], z - centre[1]) }; // (0: right behind you)
    });
  });
  from.sort((p, q) => p.turn - q.turn);
  const n = from.length;
  sectors = Math.min(sectors, n);
  const kinds = Object.entries(from[0].at).map(([name, v]) => [name, v.itemSize]);
  const stride = kinds.reduce((t, k) => t + k[1], 0);
  const data = new Float32Array(2 * n * stride);
  from.forEach((p, j) => {
    let o = j * stride;
    for (const [name, size] of kinds) for (let k = 0; k < size; k++) data[o++] = p.at[name].array[p.i * size + k];
  });
  data.copyWithin(n * stride, 0, n * stride);
  const buffer = new THREE.InstancedInterleavedBuffer(data, stride);
  const first = Array.from({ length: sectors + 1 }, (_, s) => Math.round((s * n) / sectors));
  const boxes = [];
  const starts = [];
  for (let s = 0; s < sectors; s++) {
    // (a box for each of them: one round a sector's rows holds much that is out of view)
    boxes.push(from.slice(first[s], first[s + 1]).map((q) => new THREE.Box3().setFromCenterAndSize(q, new THREE.Vector3(...pad).multiplyScalar(2))));
    const start = { geometry: new THREE.BufferGeometry() };
    start.geometry.setIndex(a.geometry.index);
    for (const [k, v] of Object.entries(a.geometry.attributes)) if (!v.isInstancedBufferAttribute) start.geometry.setAttribute(k, v);
    let o = first[s] * stride;
    for (const [name, size] of kinds) {
      const view = new THREE.InterleavedBufferAttribute(buffer, size, o);
      view.dispose = () => {}; // (InstancedMesh.dispose asks for one; the renderer frees the shared buffer itself)
      if (name.startsWith('instance')) start[name] = view;
      else start.geometry.setAttribute(name, view);
      o += size;
    }
    starts.push(start);
  }
  const mesh = new THREE.InstancedMesh(starts[0].geometry, a.material, 0);
  Object.assign(mesh, starts[0]);
  mesh.count = n;
  mesh.name = `${a.name}+${b.name}`;
  mesh.userData.geometries = starts.map((s) => s.geometry); // (app/dispose.js)
  mesh.renderOrder = a.renderOrder;
  mesh.matrixAutoUpdate = false;
  return {
    mesh,
    a,
    b,
    boxes,
    marks: null,
    on: false,
    // Set the mesh to the sectors in view: all but the longest run of people out of view. False: nobody is in view.
    turn() {
      let most = -1;
      let begin = -1;
      let run = 0;
      for (let s = 0; s < 2 * sectors; s++) {
        if (this.marks[s % sectors].boundingSphere.radius < 0) {
          run += first[(s % sectors) + 1] - first[s % sectors];
          continue;
        }
        if (run > most) {
          most = run;
          begin = s % sectors;
        }
        run = 0;
      }
      if (begin < 0) return false;
      const to = starts[begin];
      if (mesh.geometry !== to.geometry) {
        mesh.geometry = to.geometry;
        mesh.instanceMatrix = to.instanceMatrix;
        if (to.instanceColor) mesh.instanceColor = to.instanceColor;
      }
      mesh.count = n - most;
      return true;
    },
  };
}
