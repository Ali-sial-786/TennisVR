// The building blocks of the procedural player meshes (bodyMesh.js,
// headMesh.js): a vertex/index builder with per-vertex colour, skinning and
// a shading class (MAT, read by charShade.js BODY_SKIN), and the smooth
// primitives the body is made of (lathe, tapered capsule, ellipsoid, a
// parametric surface grid, a rotated blob).
import * as THREE from 'three';
import { hypot3 } from '../physics/hypot.js';

// Per-vertex shading class, the body material's aTvr attribute (charShade.js
// BODY_SKIN_GLSL): [wrap, subsurface, sheen, gloss], each 0..1.
//   wrap        how far the light wraps past the terminator (a soft edge)
//   subsurface  how warm that wrapped light is (skin: red under the edge)
//   sheen       a Blinn-Phong highlight's strength (sweat, eyes, leather)
//   gloss       its tightness (exponent 2^(2 + 9 gloss))
export const MAT = Object.freeze({
  fabric: Object.freeze([0.35, 0, 0, 0]),
  knit: Object.freeze([0.45, 0, 0, 0]), // socks, wristbands, headbands: fuzzier
  // (last character pass: a broader, softer highlight; at exponent 30 it was plastic's)
  skin: Object.freeze([0.7, 1, 0.05, 0.17]),
  lips: Object.freeze([0.7, 1, 0.16, 0.5]),
  eye: Object.freeze([0.15, 0, 0.85, 0.95]),
  sclera: Object.freeze([0.5, 0.4, 0.05, 0.6]), // (under 0.5 sheen: no sky glint, the iris has it)
  hair: Object.freeze([0.45, 0, 0.045, 0.2]), // (third audit: at 0.12, 0.36 a cut shone like a helmet)
  shoe: Object.freeze([0.3, 0, 0.07, 0.42]),
  sole: Object.freeze([0.2, 0, 0.02, 0.3]),
});

// Per-vertex hair, the body material's aHair attribute (charShade.js HAIR_GLSL): [how far inside the edge of the hair (cm,
// below 0 outside), its lightness, the coordinate across the strands (cm), how broken the
// edge is (0..1), or 1 + how much of the skin shows through (a buzz cut, stubble)]. The edge and the
// strands are cut per pixel: the head's vertices are 5 mm apart, and a hairline drawn by their colours was a smear.
export const NO_HAIR = Object.freeze([-2, 1, 0, 0]);

export class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.si = [];
    this.sw = [];
    this.idx = [];
    this.mat = [];
    this.hair = [];
    this.m = MAT.fabric; // the shading class new vertices get
  }
  get count() {
    return this.pos.length / 3;
  }
  vertex(p, c, bones, weights, hair = NO_HAIR) {
    if (bones.length > 4) throw new Error('a vertex on more than four bones');
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(0, 0, 0);
    this.col.push(c.r, c.g, c.b);
    this.si.push(bones[0], bones[1] ?? 0, bones[2] ?? 0, bones[3] ?? 0);
    this.sw.push(weights[0], weights[1] ?? 0, weights[2] ?? 0, weights[3] ?? 0);
    const m = this.m;
    this.mat.push(m[0], m[1], m[2], m[3]);
    this.hair.push(hair[0], hair[1], hair[2], hair[3]);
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
      const l = hypot3(N[i], N[i + 1], N[i + 2]) || 1;
      N[i] /= l;
      N[i + 1] /= l;
      N[i + 2] /= l;
    }
  }
  // Multiplies the colours of vertices [from, to) by f(v) (baked shading).
  shade(from, to, f) {
    const C = this.col;
    for (let v = from; v < to; v++) {
      const k = f(v);
      if (k === 1) continue;
      C[v * 3] *= k;
      C[v * 3 + 1] *= k;
      C[v * 3 + 2] *= k;
    }
  }
}

export function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
// A compact bump: 1 at 0, 0 from |u| >= 1, smooth.
export function bell(u) {
  const t = 1 - u * u;
  return t > 0 ? t * t : 0;
}

// Catmull-Rom through a table's column k at y (clamped at the ends).
export function spline(rows, k, y) {
  const n = rows.length;
  let i = 0;
  while (i < n - 2 && rows[i + 1][0] < y) i++;
  const y0 = rows[i][0];
  const y1 = rows[i + 1][0];
  const t = Math.max(0, Math.min(1, (y - y0) / (y1 - y0)));
  const p0 = rows[Math.max(0, i - 1)][k];
  const p1 = rows[i][k];
  const p2 = rows[i + 1][k];
  const p3 = rows[Math.min(n - 1, i + 2)][k];
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

const _p = new THREE.Vector3();

// Generic lathe along an axis. rings: [{y, rx, rz, zc?, xc?, color}], with
// rx/rz = 0 at a pole. `map(local) -> bind-space point` positions it, and
// `skin(local, ring) -> [bones, weights]` binds it. Cross-section is a
// superellipse (exponent e: 2 = ellipse, > 2 squarer). segs: how many even
// steps round, or the angles themselves (rad, rising from 0: a pair of all
// but equal ones is a crisp colour edge along the axis).
export function lathe(B, rings, segs, map, skin, e = 2, colorFn = null) {
  const angles = Array.isArray(segs) ? segs : null;
  if (angles) segs = angles.length;
  const v0 = B.count;
  const i0 = B.idx.length;
  const rowStart = [];
  for (let r = 0; r < rings.length; r++) {
    const R = rings[r];
    if (R.m) B.m = R.m;
    rowStart.push(B.count);
    const pole = R.rx < 1e-5 && R.rz < 1e-5;
    const n = pole ? 1 : segs;
    for (let s = 0; s < n; s++) {
      const th = angles ? angles[s] : (s / segs) * Math.PI * 2;
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const ex = 2 / e;
      const x = (R.xc ?? 0) + R.rx * Math.sign(c) * Math.pow(Math.abs(c), ex);
      const z = (R.zc ?? 0) + R.rz * Math.sign(sn) * Math.pow(Math.abs(sn), ex);
      _p.set(x, R.y, z);
      const col = colorFn ? colorFn(R, th, _p) : R.color;
      const [bones, weights] = skin(_p, R);
      const q = map(_p.clone(), R);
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
// an optional radius profile in between: mids = [[y, r, color, sx, sz, zc, xc], ...].
// opts: sx/sz cross-section scale, sx1/sz1 for the far end cap, zc, color0 /
// color1 for the caps, tone (default 0.12): colour follows the radius a
// little (bulges lighter, narrow parts darker) so limbs read as muscle, not
// uniform tubes; colorFn(ring, theta) paints per vertex (stripes); warp(p,
// ring) moves a vertex (creases in cloth); sy0
// squashes the start cap along the limb (an oblate dome).
export function capsule(B, bone, len, r0, r1, mids, color, segs = 14, capRings = 4, opts = {}) {
  const rings = [];
  const sx = opts.sx ?? 1;
  const sz = opts.sz ?? 1;
  const sx1 = opts.sx1 ?? sx;
  const sz1 = opts.sz1 ?? sz;
  const zc = opts.zc ?? 0;
  // (opts.matOf(colour) -> a MAT class per ring: skin, fabric, knit)
  const mo = opts.matOf ?? (() => undefined);
  const cap0 = opts.cap0 ?? capRings; // (fewer where the start is inside something)
  for (let k = 0; k <= cap0; k++) {
    const a = -Math.PI / 2 + (k / cap0) * (Math.PI / 2);
    const r = r0 * Math.cos(a);
    rings.push({ y: r0 * Math.sin(a) * (opts.sy0 ?? 1), rx: r * sx, rz: r * sz, zc, color: opts.color0 ?? color, r: r0, m: mo(opts.color0 ?? color) });
  }
  for (const m of mids) rings.push({ y: m[0], rx: m[1] * (m[3] ?? sx), rz: m[1] * (m[4] ?? sz), zc: m[5] ?? zc, xc: m[6] ?? 0, color: m[2] ?? color, r: m[1], m: mo(m[2] ?? color) });
  for (let k = 0; k <= capRings; k++) {
    const a = (k / capRings) * (Math.PI / 2);
    const r = r1 * Math.cos(a);
    rings.push({ y: len + r1 * Math.sin(a), rx: r * sx1, rz: r * sz1, zc, color: opts.color1 ?? color, r: r1, m: mo(opts.color1 ?? color) });
  }
  // (relative to a reference radius shared by a limb's segments, so the
  // joint caps of neighbouring segments get the same shade)
  const tone = opts.tone ?? 0.12;
  if (tone > 0) {
    const rRef = opts.rRef ?? Math.max(...rings.map((R) => R.r));
    for (const R of rings) if (R.color === color) R.color = R.color.clone().multiplyScalar(1 + tone * (Math.min(1.25, R.r / rRef) - 1));
  }
  lathe(B, rings, segs, opts.warp ?? ((p) => p), () => [[bone], [1]], 2, opts.colorFn ?? null);
}

// Ellipsoid at centre c with radii, rigid on one bone (local coordinates).
export function ellipsoid(B, bone, c, rx, ry, rz, color, segs = 14, rings = 9, opts = {}) {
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

// An ellipsoid (radii r) turned by quaternion q and centred at c (bone
// frame). colorFn(local unit direction) -> Color, optional.
export function blob(B, bone, c, r, q, color, segs = 10, rings = 6, colorFn = null, hairFn = null) {
  const v0 = B.count;
  const i0 = B.idx.length;
  const rowStart = [];
  const d = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let k = 0; k <= rings; k++) {
    const phi = -Math.PI / 2 + (k / rings) * Math.PI;
    rowStart.push(B.count);
    const n = k === 0 || k === rings ? 1 : segs;
    for (let s = 0; s < n; s++) {
      const th = (s / segs) * Math.PI * 2;
      d.set(Math.cos(phi) * Math.cos(th), Math.sin(phi), Math.cos(phi) * Math.sin(th));
      p.set(d.x * r[0], d.y * r[1], d.z * r[2]).applyQuaternion(q).add(c);
      B.vertex(p, colorFn ? colorFn(d) : color, [bone], [1], hairFn ? hairFn(d) : undefined);
    }
  }
  for (let k = 0; k < rings; k++) {
    const a = rowStart[k];
    const b = rowStart[k + 1];
    if (k === 0) for (let s = 0; s < segs; s++) B.tri(a, b + s, b + ((s + 1) % segs));
    else if (k === rings - 1) for (let s = 0; s < segs; s++) B.tri(a + s, b, a + ((s + 1) % segs));
    else
      for (let s = 0; s < segs; s++) {
        const s1 = (s + 1) % segs;
        B.tri(a + s, b + s1, a + s1);
        B.tri(a + s, b + s, b + s1);
      }
  }
  B.normals(v0, i0);
}

// A parametric surface: rows j = 0..nv-1, columns i = 0..nu-1 (closed round
// in u when wrap). at(i, j) -> { p: Vector3, c: Color, m: MAT class, h: hair } (bone frame). poles:
// [bottom, top] - a row that is a single point (its at(0, j) is used).
// flip: reverse the winding. Returns the first vertex index.
export function surface(B, bone, nu, nv, at, { wrap = true, poles = [false, false], flip = false } = {}) {
  const v0 = B.count;
  const i0 = B.idx.length;
  const rowStart = [];
  for (let j = 0; j < nv; j++) {
    rowStart.push(B.count);
    const pole = (j === 0 && poles[0]) || (j === nv - 1 && poles[1]);
    const n = pole ? 1 : nu;
    for (let i = 0; i < n; i++) {
      const v = at(i, j);
      if (v.m) B.m = v.m;
      B.vertex(v.p, v.c, [bone], [1], v.h);
    }
  }
  const t = flip ? (a, b, c) => B.tri(a, c, b) : (a, b, c) => B.tri(a, b, c);
  const cols = wrap ? nu : nu - 1;
  for (let j = 0; j < nv - 1; j++) {
    const a = rowStart[j];
    const b = rowStart[j + 1];
    const pa = (j === 0 && poles[0]);
    const pb = (j + 1 === nv - 1 && poles[1]);
    for (let i = 0; i < cols; i++) {
      const i1 = (i + 1) % nu;
      if (pa) t(a, b + i1, b + i);
      else if (pb) t(a + i, a + i1, b);
      else {
        t(a + i, a + i1, b + i1);
        t(a + i, b + i1, b + i);
      }
    }
  }
  B.normals(v0, i0);
  return v0;
}

// Reverses the winding (and normals) of everything built from vertex v0 on.
export function flipFrom(B, v0) {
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

// The event's emblem, a tennis ball (a disc with its two seams), laid on a
// surface: place(u, v, lift, out) gives the point u right, v up of its
// centre (m), `lift` m proud. Crisp at any distance: colour edges are
// geometry. 84 triangles.
export function emblem(B, bone, r, place, col, seamCol) {
  const p = new THREE.Vector3();
  const SEG = 20;
  surface(B, bone, SEG, 3, (i, j) => {
    const th = (i / SEG) * Math.PI * 2;
    const q = (r * j) / 2;
    return { p: place(q * Math.cos(th), q * Math.sin(th), 0, p).clone(), c: col };
  }, { poles: [true, false] });
  // the seams: arcs of a circle beside the ball, cut where they meet its edge
  const D = 1.28; // centre, x r
  const R = 0.86; // radius, x r
  const half = 0.085 * r;
  const aMax = Math.acos((D * D + R * R - 0.94 * 0.94) / (2 * D * R));
  for (const sx of [-1, 1]) {
    surface(B, bone, 7, 2, (i, j) => {
      const a = (-1 + i / 3) * aMax;
      const q = R * r + (j ? half : -half);
      return { p: place(sx * (D * r - q * Math.cos(a)), q * Math.sin(a), 0.0008, p).clone(), c: seamCol };
    }, { wrap: false, flip: sx > 0 });
  }
}
