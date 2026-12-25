// Static-geometry accumulator. Everything static in the venue (stands, roof,
// posts, chair, benches, tape, frames, signage, the people on court) is
// appended here and becomes ONE merged mesh — one draw call for thousands of
// parts. Per vertex it carries:
//   color  — albedo multiplier (may carry a baked vertical gradient: darker at
//            the foot of an object, so the flat Lambert shading reads grounded)
//   uv     — a texel of the venue atlas (branding.js). Untextured parts point
//            every vertex of a triangle at one texel, so the GPU samples mip 0
//            exactly: the plain WHITE texel, or the transparent ACCENT texel
//            whose colour is the per-surface accent uniform (seats, chairs...).
//   aSun   — baked sun visibility (0 shadowed .. 1 lit) scaling direct light
//   aMove  — (dirX, dirZ, phase, freq): a vertex-shader sway (flags), 0 = static;
//            on a static part (x, y, w all 0) z is its gloss (o.gloss, GLOSS):
//            0 matt, (0, 1) a dielectric's white highlight of that strength
//            (paint, plastic, vinyl), 1 + k a metal's tinted highlight and
//            sky reflection of strength k (stadium.js createVenueMaterial)
import * as THREE from 'three';

// Gloss classes for o.gloss (see aMove above).
export const GLOSS = Object.freeze({ vinyl: 0.18, coated: 0.3, plastic: 0.42, glossy: 0.6, metal: 1.5, chrome: 1.75 });

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const _c = new THREE.Color();
const _lp = new THREE.Vector3();
const _ln = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _rounded = {};
const _tubes = {};

// Unit box with some faces left out (hidden end caps cost triangles for
// nothing). Faces: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z.
const _boxes = {};
export function unitBox(skip = []) {
  const key = skip.join(',');
  if (_boxes[key]) return _boxes[key];
  const src = new THREE.BoxGeometry(1, 1, 1);
  const idx = [];
  const ix = src.index.array;
  for (let f = 0; f < 6; f++) if (!skip.includes(f)) for (let k = 0; k < 6; k++) idx.push(ix[f * 6 + k]);
  src.setIndex(idx);
  src.clearGroups();
  _boxes[key] = src;
  return src;
}

// Box (sx, sy, sz) with every edge bevelled by r: 24 vertices (each corner
// three times, once per face, with that face's normal), 6 face quads, 12
// bevel quads and 8 corner triangles = 44 triangles. The bevels interpolate
// between the two faces' normals, so the edges shade round, at 40 % of the
// cost of a rounded box.
export function bevelBox(sx, sy, sz, r) {
  const h = [sx / 2, sy / 2, sz / 2];
  r = Math.min(r, h[0] * 0.9, h[1] * 0.9, h[2] * 0.9);
  const pos = [];
  const nor = [];
  const vid = (corner, axis) => corner * 3 + axis; // corner bits: x 1, y 2, z 4 (set = +)
  for (let c = 0; c < 8; c++) {
    const sg = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1];
    for (let a = 0; a < 3; a++) {
      for (let k = 0; k < 3; k++) pos.push(sg[k] * (k === a ? h[k] : h[k] - r));
      for (let k = 0; k < 3; k++) nor.push(k === a ? sg[k] : 0);
    }
  }
  const idx = [];
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  const tri = (i, j, k) => {
    // wind outward: the box is convex and centred on the origin
    const a = P(i);
    const b = P(j);
    const c = P(k);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const d = n[0] * (a[0] + b[0] + c[0]) + n[1] * (a[1] + b[1] + c[1]) + n[2] * (a[2] + b[2] + c[2]);
    if (d >= 0) idx.push(i, j, k);
    else idx.push(i, k, j);
  };
  const quad = (a, b, c, d) => {
    tri(a, b, c);
    tri(a, c, d);
  };
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3;
    const c = (a + 2) % 3;
    const bit = (ax, on) => (on ? 1 << ax : 0);
    for (const s of [0, 1]) {
      // face a at sign s: its four corners in order around the face
      const cs = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([p, q]) => bit(a, s) | bit(b, p) | bit(c, q));
      quad(vid(cs[0], a), vid(cs[1], a), vid(cs[2], a), vid(cs[3], a));
      // bevel along axis c between faces a (sign s) and b (sign t)
      for (const t of [0, 1]) {
        const c0 = bit(a, s) | bit(b, t);
        const c1 = c0 | bit(c, 1);
        quad(vid(c0, a), vid(c1, a), vid(c1, b), vid(c0, b));
      }
    }
  }
  for (let c = 0; c < 8; c++) tri(vid(c, 0), vid(c, 1), vid(c, 2));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

export class MeshBuilder {
  constructor({ plainUv = [0, 0] } = {}) {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.uv = [];
    this.sun = [];
    this.move = [];
    this.idx = [];
    this.plainUv = plainUv;
    // defaults applied when an add call gives none (set by the caller for a
    // block of parts, e.g. "everything from here on is in the accent colour")
    this.sunFn = null; // (worldPos) -> 0..1
    // 'low' (the Performance venue): roundBox() is a plain box and tube()
    // has 4 sides, so the light venue keeps its smaller budget
    this.lod = 'high';
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  _push(x, y, z, nx, ny, nz, r, g, b, u, v, sun, mv) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(r, g, b);
    this.uv.push(u, v);
    this.sun.push(sun);
    if (mv) this.move.push(mv[0], mv[1], mv[2], mv[3]);
    else this.move.push(0, 0, 0, 0);
  }

  _sunAt(o, x, y, z) {
    if (o.sun != null) return typeof o.sun === 'function' ? o.sun(x, y, z) : o.sun;
    return this.sunFn ? this.sunFn(x, y, z) : 1;
  }

  // Append a three.js geometry transformed by `matrix`. `color` is a hex or
  // THREE.Color, or a function (localPosition, worldPosition, localNormal) -> THREE.Color.
  // Options: aoBottom/aoHeight (darken toward the ground), uv ([u,v] or
  // fn(localPos, localNormal) -> [u,v]), sun (number | fn(x,y,z)), move
  // (fn(localPos, worldPos) -> [dx,dz,phase,freq] | null), faceColor (colour
  // chosen once per triangle from its centroid: crisp part borders).
  addGeometry(geo, matrix, color, o = {}) {
    const { aoBottom = 0, aoHeight = 1 } = o;
    const base = this.vertexCount;
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    _nm.getNormalMatrix(matrix);
    const colorFn = typeof color === 'function' ? color : null;
    const fixed = colorFn ? null : _c.set(color).clone();
    const uvFn = typeof o.uv === 'function' ? o.uv : null;
    const uvc = o.uv && !uvFn ? o.uv : this.plainUv;
    const gloss = o.gloss ? [0, 0, o.gloss, 0] : null;
    // a sun value per object is enough for small parts: sample at the centre
    let sunConst = null;
    if (o.sunPerVertex !== true) {
      geo.boundingSphere || geo.computeBoundingSphere();
      _v.copy(geo.boundingSphere.center).applyMatrix4(matrix);
      sunConst = this._sunAt(o, _v.x, _v.y, _v.z);
    }
    for (let i = 0; i < p.count; i++) {
      _lp.fromBufferAttribute(p, i);
      _v.copy(_lp).applyMatrix4(matrix);
      _ln.fromBufferAttribute(n, i);
      _n.copy(_ln).applyMatrix3(_nm).normalize();
      const c = fixed || colorFn(_lp, _v, _ln);
      let k = 1;
      if (aoBottom > 0) {
        // darken toward the ground (world height 0..aoHeight)
        const h = THREE.MathUtils.clamp(_v.y / aoHeight, 0, 1);
        k = 1 - aoBottom * (1 - h);
      }
      const uv = uvFn ? uvFn(_lp, _ln) : uvc;
      const sun = sunConst != null ? sunConst : this._sunAt(o, _v.x, _v.y, _v.z);
      const mv = o.move ? o.move(_lp, _v) : gloss;
      this._push(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, c.r * k, c.g * k, c.b * k, uv[0], uv[1], sun, mv);
    }
    if (geo.index) {
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i++) this.idx.push(base + ix[i]);
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
    return this;
  }

  // Non-indexed geometry with one colour per triangle (chosen from the
  // triangle's local centroid), e.g. a head whose top faces are hair.
  addFaceColored(geo, matrix, faceColor, o = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position;
    const cols = [];
    const cen = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      cen.set(0, 0, 0);
      for (let k = 0; k < 3; k++) cen.x += p.getX(i + k) / 3, cen.y += p.getY(i + k) / 3, cen.z += p.getZ(i + k) / 3;
      const c = new THREE.Color().set(faceColor(cen));
      cols.push(c, c, c);
    }
    let vi = 0;
    return this.addGeometry(g, matrix, () => cols[vi++], o);
  }

  // Axis-aligned (optionally rotated) box given centre and size.
  box(cx, cy, cz, sx, sy, sz, color, o = {}) {
    const { rotY = 0, rotX = 0, rotZ = 0, skip } = o;
    const g = unitBox(skip || []);
    _q.setFromEuler(_e.set(rotX, rotY, rotZ, 'YXZ'));
    _m.compose(_p.set(cx, cy, cz), _q, _s.set(sx, sy, sz));
    return this.addGeometry(g, _m, color, o);
  }

  // Box spanning two points (a beam/strut) with square cross-section `t`.
  beam(ax, ay, az, bx, by, bz, t, color, o = {}) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    const g = unitBox(o.skip || [2, 3]);
    _v.set(dx, dy, dz).normalize();
    _q.setFromUnitVectors(_n.set(0, 1, 0), _v);
    _m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(t, len, t));
    return this.addGeometry(g, _m, color, o);
  }

  // Box with bevelled, smooth-shaded edges (bevel r): upholstery, lids,
  // panels. 44 triangles (bevelBox); a plain box on the light venue. Same
  // rotation options as box(); `skip` is not supported.
  roundBox(cx, cy, cz, sx, sy, sz, r, color, o = {}) {
    if (this.lod === 'low') return this.box(cx, cy, cz, sx, sy, sz, color, o);
    const key = `${sx.toFixed(4)},${sy.toFixed(4)},${sz.toFixed(4)},${r.toFixed(4)}`;
    const g = _rounded[key] || (_rounded[key] = bevelBox(sx, sy, sz, r));
    const { rotY = 0, rotX = 0, rotZ = 0 } = o;
    _q.setFromEuler(_e.set(rotX, rotY, rotZ, 'YXZ'));
    _m.compose(_p.set(cx, cy, cz), _q, _s.set(1, 1, 1));
    return this.addGeometry(g, _m, color, o);
  }

  // Round tube (open ends) of radius r from a to b: frames, legs, rails.
  // o.seg sides (8 by default; 4 on the light venue), o.caps closes the ends.
  tube(ax, ay, az, bx, by, bz, r, color, o = {}) {
    const seg = this.lod === 'low' ? Math.min(4, o.seg || 8) : o.seg || 8;
    const caps = !!o.caps;
    const key = `${seg}${caps ? 'c' : ''}`;
    const g = _tubes[key] || (_tubes[key] = new THREE.CylinderGeometry(1, 1, 1, seg, 1, !caps));
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    _q.setFromUnitVectors(_up, _v.set(dx / len, dy / len, dz / len));
    _m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(r, len, r));
    return this.addGeometry(g, _m, color, o);
  }

  // A tube through several points ([x, y, z] each): a bent rail.
  polyTube(points, r, color, o = {}) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const c = points[i];
      this.tube(a[0], a[1], a[2], c[0], c[1], c[2], r, color, o);
    }
    return this;
  }

  cylinder(cx, cy, cz, r, h, color, segments = 10, o) {
    const key = '_cyl' + segments;
    const g = MeshBuilder[key] || (MeshBuilder[key] = new THREE.CylinderGeometry(1, 1, 1, segments, 1));
    _m.compose(_p.set(cx, cy, cz), _q.identity(), _s.set(r, h, r));
    return this.addGeometry(g, _m, color, o);
  }

  // Quad from four corners (counter-clockwise seen from the front: a, b
  // along the bottom, c, d along the top). colorTop gives a vertical
  // gradient. o.uvRect = [u0, v0, u1, v1] maps the quad onto an atlas
  // region (u0,v0 at a; u1,v1 at c); otherwise o.uv or the plain texel.
  quad(a, b, c, d, color, colorTop = null, o = {}) {
    const base = this.vertexCount;
    _v.subVectors(b, a);
    _n.subVectors(d, a);
    let nx = _v.y * _n.z - _v.z * _n.y;
    let ny = _v.z * _n.x - _v.x * _n.z;
    let nz = _v.x * _n.y - _v.y * _n.x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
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
    const gloss = o.gloss ? [0, 0, o.gloss, 0] : null;
    const r = o.uvRect;
    const uvs = r
      ? [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]]
      : [0, 1, 2, 3].map(() => o.uv || this.plainUv);
    for (let i = 0; i < 4; i++) {
      const p = pts[i];
      const top = i >= 2;
      const sun = this._sunAt(o, p.x, p.y, p.z);
      const mv = o.move ? o.move(i, p) : gloss;
      this._push(p.x, p.y, p.z, nx, ny, nz, top ? r1 : r0, top ? g1 : g0, top ? b1 : b0, uvs[i][0], uvs[i][1], sun, mv);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    return this;
  }

  // depthKey(x, y, z), optional: the triangles are drawn in the order of their centres' keys, lowest
  // first (insideOut).
  // room: spare vertices at the end of the buffers for a part that is written later and again (setTail).
  build(material, depthKey = null, room = 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('aSun', new THREE.Float32BufferAttribute(this.sun, 1));
    geo.setAttribute('aMove', new THREE.Float32BufferAttribute(this.move, 4));
    const n = this.vertexCount + room;
    const idx = depthKey ? insideOut(this.pos, this.idx, depthKey) : this.idx;
    geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    if (room > 0) withRoom(geo, this.vertexCount, room);
    const mesh = new THREE.Mesh(geo, material);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}

// Longer buffers: the mesh as built, then `room` vertices (and twice as many indices) not drawn yet.
function withRoom(geo, n, room) {
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.attributes[name];
    const arr = new Float32Array((n + room) * a.itemSize);
    arr.set(a.array);
    geo.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
  const old = geo.index.array;
  const idx = new old.constructor(old.length + room * 2);
  idx.set(old);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setDrawRange(0, old.length);
  geo.userData.tail = { v: n, i: old.length, room };
}
// (perf pass 7) The light path's last level draws the Performance tier's people round the court. The venue's
// mesh has both sets (full, light: [first vertex, end); every index order between them is free), and its index is put
// in the order [full] [everything else] [the top: setTail] [light], so setVenueLight only moves the draw range.
// Before setTail.
export function addLightPeople(mesh, full, light) {
  const geo = mesh.geometry;
  const T = geo.userData.tail;
  const src = geo.index.array;
  const parts = [[], [], []];
  for (let t = 0; t < T.i; t += 3) {
    const i = src[t];
    parts[i >= full[0] && i < full[1] ? 0 : i >= light[0] && i < light[1] ? 2 : 1].push(i, src[t + 1], src[t + 2]);
  }
  src.set(parts[0]);
  src.set(parts[1], parts[0].length);
  T.i = parts[0].length + parts[1].length;
  geo.userData.light = { full: parts[0].length, people: parts[2], on: false };
  drawVenue(geo);
}
// (perf pass 7) What splitOff took away (the stand behind you) comes back as an end of the index that is drawn only
// while it is in view (showAway): no draw of its own. Before the first end, [full], and after the last, [light], so
// both light levels' ranges reach it. After addLightPeople, before setTail; away's box stays its zone's.
export function foldAway(mesh, away) {
  const geo = mesh.geometry;
  const T = geo.userData.tail;
  const src = geo.index.array;
  const list = Array.from(away.geometry.index.array);
  const idx = new src.constructor(src.length + list.length * 2);
  idx.set(list);
  idx.set(src.subarray(0, T.i), list.length);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  T.i += list.length;
  geo.userData.away = { list, on: true };
  drawVenue(geo);
}
export function showAway(mesh, on) {
  const A = mesh.geometry.userData.away;
  if (!A || A.on === on) return;
  A.on = on;
  drawVenue(mesh.geometry);
}
// the range of the index [away] [full] [everything else] [the top] [light] [away] that is drawn now
function drawVenue(geo) {
  const { tail: T, light: L, away: A } = geo.userData;
  const a = A ? A.list.length : 0;
  const end = T.i + (T.n || 0);
  const start = L && L.on ? a + L.full : A && !A.on ? a : 0;
  geo.setDrawRange(start, (L && L.on ? end + L.people.length + (A && A.on ? a : 0) : end) - start);
}
export function setVenueLight(mesh, on) {
  const geo = mesh.geometry;
  const L = geo.userData.light;
  if (!L) return;
  L.on = on;
  drawVenue(geo);
}

// (perf pass 6) The still triangles whose centre is `there` leave the mesh for one of their own: the same
// vertex buffers and material, another index. Nothing that the shader moves (aMove: a rig, a head, a flag)
// goes with them, so userData.box holds them all. Before setTail; null: there are none.
export function splitOff(mesh, there) {
  const geo = mesh.geometry;
  const p = geo.attributes.position;
  const mv = geo.attributes.aMove;
  const T = geo.userData.tail;
  const src = geo.index.array;
  const n = T ? T.i : src.length;
  const keep = [];
  const away = [];
  const box = new THREE.Box3();
  for (let t = 0; t < n; t += 3) {
    let x = 0;
    let y = 0;
    let z = 0;
    let still = true;
    for (let k = 0; k < 3; k++) {
      const i = src[t + k];
      x += p.getX(i) / 3;
      y += p.getY(i) / 3;
      z += p.getZ(i) / 3;
      if (mv.getX(i) !== 0 || mv.getY(i) !== 0 || mv.getW(i) !== 0) still = false;
    }
    const go = still && there(x, y, z, src[t]);
    for (let k = 0; k < 3; k++) {
      (go ? away : keep).push(src[t + k]);
      if (go) box.expandByPoint(_v.fromBufferAttribute(p, src[t + k]));
    }
  }
  if (!away.length) return null;
  const Index = src.constructor;
  const idx = new Index(src.length - away.length);
  idx.set(keep);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  if (T) {
    T.i = keep.length;
    geo.setDrawRange(0, keep.length);
  }
  const g = new THREE.BufferGeometry();
  for (const name of Object.keys(geo.attributes)) g.setAttribute(name, geo.attributes[name]);
  g.setIndex(new THREE.BufferAttribute(new Index(away), 1));
  const out = new THREE.Mesh(g, mesh.material);
  out.userData.box = box;
  out.matrixAutoUpdate = false;
  out.updateMatrix();
  return out;
}

// Writes builder b's parts into the room at the end of a mesh's buffers, in place of what was there: only
// that part is uploaded again.
export function setTail(mesh, b, depthKey = null) {
  const geo = mesh.geometry;
  const T = geo.userData.tail;
  const n = b.vertexCount;
  const idx = depthKey ? insideOut(b.pos, b.idx, depthKey) : b.idx;
  if (n > T.room || idx.length > T.room * 2) throw new Error(`the venue's top: ${n} vertices, ${idx.length} indices in a room of ${T.room}`);
  const put = (a, src, from) => {
    a.array.set(src, from);
    a.clearUpdateRanges();
    a.addUpdateRange(from, src.length);
    a.needsUpdate = true;
  };
  const A = geo.attributes;
  put(A.position, b.pos, T.v * 3);
  put(A.normal, b.nor, T.v * 3);
  put(A.color, b.col, T.v * 3);
  put(A.uv, b.uv, T.v * 2);
  put(A.aSun, b.sun, T.v);
  put(A.aMove, b.move, T.v * 4);
  const L = geo.userData.light;
  const away = geo.userData.away;
  put(geo.index, idx.map((i) => i + T.v).concat(L ? L.people : [], away ? away.list : []), T.i);
  T.n = idx.length;
  drawVenue(geo);
  for (let v = 0; v < n; v++) geo.boundingSphere.expandByPoint(_v.fromArray(b.pos, v * 3));
}

// (polish pass 2, docs/dev/reports/perf.md "Pixel cost") The index buffer of a merged mesh in the order
// of a key that grows away from every place the camera can be: the nearer triangles first, so early
// depth rejects the ones behind them before they are shaded (the venue shaded 3.3 fragments for every
// one seen from the baseline). Buckets of 0.25, each in its old order (the vertex cache keeps its runs).
export function insideOut(pos, idx, key) {
  const n = idx.length / 3;
  const buckets = new Map();
  for (let t = 0; t < n; t++) {
    const a = idx[t * 3] * 3;
    const b = idx[t * 3 + 1] * 3;
    const c = idx[t * 3 + 2] * 3;
    const k = Math.round(4 * key((pos[a] + pos[b] + pos[c]) / 3, (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3));
    const list = buckets.get(k);
    if (list) list.push(t);
    else buckets.set(k, [t]);
  }
  const out = new Array(idx.length);
  let o = 0;
  for (const k of [...buckets.keys()].sort((x, y) => x - y)) {
    for (const t of buckets.get(k)) {
      out[o++] = idx[t * 3];
      out[o++] = idx[t * 3 + 1];
      out[o++] = idx[t * 3 + 2];
    }
  }
  return out;
}

export function freeze(obj) {
  obj.matrixAutoUpdate = false;
  obj.updateMatrix();
  return obj;
}
