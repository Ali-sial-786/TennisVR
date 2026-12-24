// Shapes shared by the people of the venue (the officials of figures.js and
// the crowd's near rows, crowd.js): a head with a face in its shape, hair
// with a hairline, and an upper body whose sleeves grow out of the torso.
//
// Everything is built once at load from rings of vertices (Skin): a vertex
// carries a tag (what it is: 'shirt', 'skin', …; the arm it moves with; a
// baked shade 0..1) that each user turns into its own colours and codes.
// Normals are smoothed over welded positions, across the parts, so a sleeve
// and the torso it grows from shade as one surface (the rule of
// character/sleeveMesh.js weldShoulder, by construction).
//
// The head is a direction field: a vertex at polar angle `th` from the crown
// and `ph` from the front sits at r(th, ph) in the unit head (HEAD_R is its
// half width, height and depth, m), so the shader paints the eyes, brows and
// mouth (FACE_GLSL, crowd.js) at the directions the sockets, the brow ridge
// and the nose are modelled at.
import * as THREE from 'three';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180;
const sm = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));

// half width (without the hair), half height, half depth of an adult's head, m
export const HEAD_R = Object.freeze([0.08, 0.114, 0.098]);

// ---- rings of vertices -> an indexed, smooth-shaded skin

export class Skin {
  constructor() {
    this.p = [];
    this.t = [];
    this.i = [];
  }

  // tag: {k: colour key, ao: 0..1 shade, arm: which arm part (users decode it)}
  v(pos, tag) {
    this.p.push(pos.x, pos.y, pos.z);
    this.t.push(tag);
    return this.t.length - 1;
  }

  tri(a, b, c) {
    this.i.push(a, b, c);
  }

  // the strip between two rings of the same length, right-handed about the way from a to b
  strip(a, b, closed = true) {
    const n = a.length;
    for (let k = 0; k < (closed ? n : n - 1); k++) {
      const m = (k + 1) % n;
      this.tri(a[k], a[m], b[m]);
      this.tri(a[k], b[m], b[k]);
    }
  }

  // close a ring (its outside toward the way the rings go)
  cap(ring) {
    for (let k = 1; k < ring.length - 1; k++) this.tri(ring[0], ring[k], ring[k + 1]);
  }

  get triangles() {
    return this.i.length / 3;
  }

  // normals: area-weighted over every triangle that meets at a position (a tag's `g` keeps groups apart)
  normals() {
    const { p, t, i } = this;
    const key = (k) => `${Math.round(p[k * 3] * 2e4)},${Math.round(p[k * 3 + 1] * 2e4)},${Math.round(p[k * 3 + 2] * 2e4)},${t[k].g || 0}`;
    const sum = new Map();
    const keys = t.map((_, k) => key(k));
    const a = V3();
    const b = V3();
    const c = V3();
    for (let q = 0; q < i.length; q += 3) {
      a.fromArray(p, i[q] * 3);
      b.fromArray(p, i[q + 1] * 3).sub(a);
      c.fromArray(p, i[q + 2] * 3).sub(a);
      b.cross(c);
      for (let k = 0; k < 3; k++) {
        const w = keys[i[q + k]];
        if (!sum.has(w)) sum.set(w, V3());
        sum.get(w).add(b);
      }
    }
    const out = new Float32Array(p.length);
    for (let k = 0; k < t.length; k++) {
      const n = sum.get(keys[k]);
      if (n) a.copy(n).normalize();
      else a.set(0, 1, 0);
      a.toArray(out, k * 3);
    }
    return out;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals(), 3));
    g.setIndex(this.i.slice());
    g.computeBoundingSphere();
    return g;
  }
}

const _q = new THREE.Quaternion();
// v turned by the least rotation that takes unit a onto unit b
const turned = (v, a, b) => v.clone().applyQuaternion(_q.setFromUnitVectors(a, b));

// A tube through rings. rings: [{c: centre, r: [r toward `side`, r across], tag, tag2?}] (tag2: the next
// strip starts in another colour, the border crisp); side: a direction, turned along with the axis;
// first: a ring already there (vertex indices) with its axis and its angles (upperBody's armhole).
export function loft(sk, rings, { sides = 6, side = V3(1, 0, 0), first = null, capEnd = false, capStart = false } = {}) {
  const n = rings.length;
  const seg = [];
  for (let k = 0; k < n - 1; k++) seg.push(rings[k + 1].c.clone().sub(rings[k].c).normalize());
  let axis = first ? first.axis.clone() : seg[0].clone();
  let u = side.clone().addScaledVector(axis, -side.dot(axis)).normalize();
  // (first.tag: the sleeve's own colour from the armhole on, a crisp seam)
  let prev = first ? (first.tag ? first.ring.map((k, j) => sk.v(V3().fromArray(sk.p, k * 3), first.tag(first.angles[j]))) : first.ring) : null;
  let last = null;
  const count = first ? first.ring.length : sides;
  for (let k = 0; k < n; k++) {
    const R = rings[k];
    const ax = (R.axis || (k === 0 ? seg[0] : k === n - 1 ? seg[n - 2] : seg[k - 1].clone().add(seg[k]))).clone().normalize();
    u = turned(u, axis, ax);
    axis = ax;
    const w = V3().crossVectors(ax, u);
    const make = (tag) => {
      const ring = [];
      for (let j = 0; j < count; j++) {
        const a = first ? first.angles[j] : (j / count) * Math.PI * 2;
        const pos = R.c.clone().addScaledVector(u, Math.cos(a) * R.r[0]).addScaledVector(w, Math.sin(a) * R.r[1]);
        ring.push(sk.v(pos, typeof tag === 'function' ? tag(a, pos) : tag));
      }
      return ring;
    };
    const ring = make(R.tag);
    if (prev) sk.strip(prev, ring);
    else if (capStart) sk.cap([...ring].reverse());
    prev = R.tag2 ? make(R.tag2) : ring;
    last = ring;
  }
  if (capEnd) sk.cap(last);
  return last;
}

// The upper body: a torso of rings [y, half width, front z, back z] (from the hem to the base of the
// neck) with an armhole each side (rings hole[0]..hole[1]) out of which the sleeve grows.
// cols: the columns' angles (degrees, 0 = +x, 90 the back, 180 = -x, 270 the front; the armholes are
// centred on the columns `at`), closed or open at the back; place(x, y, z) -> the figure's space;
// torsoTag(ring, angle, x, y, z) -> tag; arms: per side (-1, +1) {S, dir, rings: [{t along dir, r, tag}]}.
export function upperBody(sk, { rings, hole, cols, at, closed = true, place, torsoTag, arms, capTop = false }) {
  const grid = rings.map(([y, hw, f, b], r) =>
    cols.map((deg) => {
      const a = deg * RAD;
      const cx = Math.cos(a);
      const sz = -Math.sin(a);
      // (a little squarer than an ellipse: a chest, not a pipe)
      const x = Math.sign(cx) * Math.pow(Math.abs(cx), 0.86) * hw;
      const z = (f + b) / 2 + Math.sign(sz) * Math.pow(Math.abs(sz), 0.86) * ((f - b) / 2);
      return sk.v(place(x, y, z), torsoTag(r, deg, x, y, z));
    }),
  );
  const nc = cols.length;
  const inHole = (r, c) => {
    if (r < hole[0] || r >= hole[1]) return false;
    for (const m of at) for (const d of [-1, 0]) if ((m + d + nc) % nc === c) return true;
    return false;
  };
  for (let r = 0; r < rings.length - 1; r++) {
    for (let c = 0; c < (closed ? nc : nc - 1); c++) {
      if (inHole(r, c)) continue;
      const d = (c + 1) % nc;
      sk.tri(grid[r][c], grid[r][d], grid[r + 1][d]);
      sk.tri(grid[r][c], grid[r + 1][d], grid[r + 1][c]);
    }
  }
  if (capTop) sk.cap(grid[rings.length - 1]);
  const out = [];
  const o = place(0, 0, 0);
  const up = place(0, 1, 0).sub(o).normalize();
  for (let s = 0; s < 2; s++) {
    const m = at[s];
    const ax = place(s ? 1 : -1, 0, 0).sub(o).normalize();
    const cp = (m + 1) % nc;
    const cm = (m - 1 + nc) % nc;
    const h = hole[1] - hole[0];
    const ring = [grid[hole[0]][m]];
    for (let r = 0; r <= h; r++) ring.push(grid[hole[0] + r][cp]);
    ring.push(grid[hole[1]][m]);
    for (let r = h; r >= 0; r--) ring.push(grid[hole[0] + r][cm]);
    const angles = (h === 1 ? [0, 58, 122, 180, 238, 302] : [0, 45, 90, 135, 180, 225, 270, 315]).map((d) => d * RAD);
    const A = arms[s];
    const half = ax.clone().add(A.dir).normalize();
    out.push(
      loft(
        sk,
        A.rings.map((R) => ({ c: A.S.clone().addScaledVector(A.dir, R.t).addScaledVector(ax, R.out || 0), r: R.r, tag: R.tag, tag2: R.tag2, axis: R.half ? half : A.dir })),
        { side: up.clone().negate(), first: { ring, axis: ax, angles, tag: A.rootTag }, capEnd: A.capEnd },
      ),
    );
  }
  return out;
}

// ---- the head

// where the hair ends (degrees from the crown) by the angle from the front: a level hairline over the
// forehead, back at the temples, a sideburn, over the ear, down to the nape
const RIM = [[0, 50], [28, 49], [50, 53], [66, 70], [82, 99], [100, 93], [134, 116], [180, 126]];
export function hairRim(ph) {
  const a = Math.min(180, Math.abs(ph));
  for (let k = 1; k < RIM.length; k++) {
    if (a <= RIM[k][0]) {
      const [a0, t0] = RIM[k - 1];
      const [a1, t1] = RIM[k];
      return t0 + ((t1 - t0) * (a - a0)) / (a1 - a0);
    }
  }
  return RIM[RIM.length - 1][1];
}
// a direction of the unit head
const dir = (th, ph) => V3(Math.sin(th * RAD) * Math.sin(ph * RAD), Math.cos(th * RAD), Math.sin(th * RAD) * Math.cos(ph * RAD));
// the head's radius in that direction (1 = the unit ball): brow, sockets, nose, cheekbones, lips, chin, a narrower jaw
function headR(th, ph) {
  const a = Math.abs(ph);
  let r = 1;
  r += 0.03 * bump(th, 71, 8) * bump(a, 14, 26); // the brow
  r -= 0.075 * bump(th, 84, 9) * bump(a, 24, 13); // the sockets
  r += 0.03 * bump(th, 97, 9) * bump(a, 46, 16); // the cheekbones
  // (blind audit: "a better face": the nose was a blade of one ridge: a straight bridge, a round tip, its wings)
  const nose = th < 102 ? sm(74, 102, th) : 1 - sm(102, 110, th);
  r += (0.05 * bump(th, 84, 10) + 0.175 * nose) * bump(a, 0, 7.5) + 0.075 * nose * sm(88, 101, th) * bump(a, 9, 5.5);
  r += (0.042 * bump(th, 118, 3.4) + 0.045 * bump(th, 126, 4.2)) * bump(a, 0, 17); // the lips, the mouth between them
  r -= 0.02 * bump(th, 134, 5) * bump(a, 0, 22); // under them
  r += 0.07 * bump(th, 147, 12) * bump(a, 0, 24); // the chin
  r -= 0.1 * sm(96, 140, th) * sm(20, 95, a) * (1 - sm(120, 170, a)); // the jaw
  return r;
}
// the shade the head's own shape keeps from the sky (baked): the sockets, beside and under the nose, under the lip and the jaw
function headShade(th, ph) {
  const a = Math.abs(ph);
  return Math.min(
    0.6,
    0.2 * bump(th, 82, 8) * bump(a, 21, 12) + 0.26 * bump(th, 110, 5) * bump(a, 0, 14) + 0.12 * bump(th, 129, 5) * bump(a, 0, 20) + 0.42 * sm(150, 172, th) + 0.16 * sm(110, 150, th) * sm(35, 80, a) + 0.14 * sm(78, 105, a) * sm(60, 100, th),
  );
}

// (close: the net kids, the umpire and the nearest line judges, 5-8 m from you)
const FACE_COLS = { close: [0, 5, 10.5, 18, 31, 50, 76, 108], fine: [0, 10, 25, 46, 74, 108], light: [0, 11, 31, 64, 106] };
const FACE_ROWS = { close: [40, 60, 71, 78, 85, 93, 101.5, 109, 117.5, 122, 126, 134, 150, 175], fine: [40, 60, 72, 84, 101, 109, 121, 134, 153, 176], light: [40, 66, 84, 101, 110, 126, 152, 177] };

// The face, the jaw and the ears, about the head's centre in metres (HEAD_R): what the hair (hairSkin)
// leaves to see; no scalp under it. Tags: {k: 'face' | 'ear', ao, hair: 0..1 the hair's colour at the hairline, rim: 0.5 at the hair's edge}.
export function faceSkin(sk, { detail = 'fine', rim = hairRim, ears = true, soft = 15, brim = 0, nape = false, under = 0 } = {}) {
  const half = FACE_COLS[detail];
  const cols = [...half.slice(1).reverse().map((a) => -a), ...half];
  const pt = (th, ph, k = 1) => {
    const d = dir(th, ph).multiplyScalar(headR(th, ph) * k);
    return V3(d.x * HEAD_R[0], d.y * HEAD_R[1], d.z * HEAD_R[2]);
  };
  const rows = FACE_ROWS[detail].map((th) =>
    cols.map((ph) => {
      const over = th - rim(ph);
      // (a cap's peak shades the forehead and the eyes)
      const shade = headShade(th, ph) + brim * sm(100, 74, th);
      // (soft 0: what the hair covers is drawn in, out of its shell's flat facets)
      return sk.v(pt(th, ph, soft ? 1 : 1 - 0.05 * sm(1, -9, over)), { k: 'face', ao: Math.min(0.7, shade), hair: soft ? 1 - sm(2, soft, over) : 0, rim: Math.min(1, Math.max(0, 0.5 - over / 32)), g: 1 });
    }),
  );
  // (seen from outside: left to right along a row, then down)
  // (under: degrees from the crown above which the outermost columns lie under the hair on any head)
  for (let r = 0; r < rows.length - 1; r++) {
    const cut = FACE_ROWS[detail][r + 1] <= under ? 1 : 0;
    sk.strip(rows[r + 1].slice(cut, cols.length - cut), rows[r].slice(cut, cols.length - cut), false);
  }
  // (the back of the jaw and the nape under the hair: without them you saw through behind the ear)
  if (nape) {
    const last = half[half.length - 1];
    const back = [last, 142, 180, -142, -last];
    const at = [88, 112, 136, 162].map((th) => back.map((ph) => sk.v(pt(th, ph, Math.abs(ph) > last ? 1 - 0.05 * sm(1, -9, th - rim(ph)) : soft ? 1 : 1 - 0.05 * sm(1, -9, th - rim(ph))), { k: 'ear', ao: 0.12 + 0.4 * sm(108, 158, th), hair: 0, g: 1 })));
    for (let r = 0; r < at.length - 1; r++) sk.strip(at[r + 1], at[r], false);
  }
  if (ears && detail === 'close') {
    // a rim round a hollow
    const EAR = [[79, 86, 1.07], [76, 95, 1.17], [84, 103, 1.2], [94, 101, 1.15], [104, 91, 1.05], [97, 84, 1.02], [88, 82, 1.02]];
    for (const s of [-1, 1]) {
      const at = (th, ph, k, ao) => sk.v(pt(th, s * ph, k), { k: 'ear', ao, hair: 0, g: 2 + s });
      const rim = EAR.map(([th, ph, k]) => at(th, ph, k, 0.04));
      const root = EAR.map(([th, ph]) => at(th, ph + (ph > 90 ? 3 : -1), 0.98, 0.35));
      const mid = at(90, 92, 1.04, 0.42);
      const n = rim.length;
      for (let q = 0; q < n; q++) {
        const m = (q + 1) % n;
        if (s > 0) sk.tri(mid, rim[m], rim[q]), sk.tri(rim[q], rim[m], root[m]), sk.tri(rim[q], root[m], root[q]);
        else sk.tri(mid, rim[q], rim[m]), sk.tri(rim[q], root[m], rim[m]), sk.tri(rim[q], root[q], root[m]);
      }
    }
  } else if (ears) {
    for (const s of [-1, 1]) {
      const at = (th, ph, k) => sk.v(pt(th, s * ph, k), { k: 'ear', ao: k > 1.05 ? 0.05 : 0.35, hair: 0, g: 2 + s });
      const [t, m, l, b] = [at(78, 91, 1.11), at(88, 101, 1.15), at(103, 90, 1.02), at(92, 80, 0.98)];
      if (s > 0) sk.tri(b, l, m), sk.tri(b, m, t);
      else sk.tri(b, m, l), sk.tri(b, t, m);
    }
  }
  return sk;
}

const HAIR_COLS = [0, 26, 50, 67, 84, 103, 136, 180];
const HAIR_COLS_CLOSE = [0, 14, 28, 40, 51, 60, 69, 80, 91, 103, 120, 148, 180];
// The hair: a shell from the crown to the rim, thin at its edge, 70 triangles. grow: thicker on top;
// tag(ring 0..3, angle from the front, lower) -> tag; split: that ring twice (lower true the second
// time, where the next strip starts: a crisp border, a cap's edge).
export function hairSkin(sk, { rim = hairRim, thick = 0.1, edge = 0.045, tag, split = 0, close = false, fall = null }) {
  const half = close ? HAIR_COLS_CLOSE : HAIR_COLS;
  const cols = [...half, ...half.slice(1, -1).reverse().map((a) => -a)];
  const R = 3;
  const pt = (th, ph, j) => {
    // (flush at the temples and the ears: no gap to see through)
    const e = j === R ? edge * (1 - 0.85 * bump(Math.abs(ph), 82, 26)) : edge;
    const k = headR(th, ph) * (1 + e + (thick - e) * Math.sin(Math.PI * Math.min(1, 0.35 + (0.65 * j) / R)));
    const d = dir(th, ph).multiplyScalar(k);
    return V3(d.x * HEAD_R[0], d.y * HEAD_R[1], d.z * HEAD_R[2]);
  };
  const top = sk.v(V3(0, HEAD_R[1] * (1 + thick), 0), tag(0, 0));
  let prev = null;
  for (let j = 1; j <= R; j++) {
    const make = (lower) => cols.map((ph) => sk.v(pt((rim(ph) * j) / R, ph, j), tag(j, ph, lower)));
    const ring = make(false);
    if (!prev) for (let k = 0; k < ring.length; k++) sk.tri(top, ring[k], ring[(k + 1) % ring.length]);
    else sk.strip(ring, prev);
    prev = split === j ? make(true) : ring;
  }
  // (fall: one ring more in the last one's place, which a shader draws down as long hair)
  if (fall) sk.strip(cols.map((ph) => sk.v(pt(rim(ph), ph, R), fall(ph))), prev);
  return sk;
}

// A cap: a smooth crown (the head's ball, not its brows and sockets: they made its edge wavy) down to a
// level rim, a peak grown out of that rim, and the hair below it. rim(ph): degrees from the crown.
export const capRim = (ph) => 59 + 21 * sm(20, 130, Math.abs(ph));
export function capSkin(sk, { rows = 4, cols = 14, peak = 7, reach = 0.162, hair = true, close = false } = {}) {
  const pt = (th, ph, k) => {
    const d = dir(th, ph).multiplyScalar(k);
    return V3(d.x * HEAD_R[0] * 1.02, d.y * HEAD_R[1], d.z * HEAD_R[2]);
  };
  const EDGE = 1.1;
  const ring = [];
  for (let c = 0; c < cols; c++) ring.push((c / cols) * 360 - 180);
  const top = sk.v(pt(0, 0, 1.13), { k: 'hat', ao: 0, g: 7 });
  let prev = null;
  for (let j = 1; j <= rows; j++) {
    const u = j / rows;
    const k = EDGE + 0.045 * Math.sin(Math.PI * Math.min(1, 0.22 + 0.78 * u)) + 0.02 * (1 - u);
    const row = ring.map((ph) => sk.v(pt(capRim(ph) * Math.pow(u, 0.9), ph, k), { k: 'hat', ao: j === rows ? 0.1 : 0, g: 7 }));
    if (!prev) for (let c = 0; c < cols; c++) sk.tri(top, row[c], row[(c + 1) % cols]);
    else sk.strip(row, prev);
    prev = row;
  }
  // (its inside edge: dark, no gap between the rim and the head)
  const inside = ring.map((ph) => sk.v(pt(capRim(ph) + 1, ph, 0.99), { k: 'hat', ao: 0.6, g: 12 }));
  sk.strip(inside, ring.map((ph) => sk.v(pt(capRim(ph), ph, EDGE), { k: 'hat', ao: 0.45, g: 12 })));
  if (hair) {
    const PH = close ? [60, 74, 88, 104, 124, 150, 180, -150, -124, -104, -88, -74, -60] : [60, 84, 104, 140, 180, -140, -104, -84, -60];
    const h = (th, k, ao) => PH.map((ph) => sk.v(pt(th(ph), ph, k), { k: 'hair', ao, g: 8 }));
    const lo = h((ph) => hairRim(ph), 1.0, 0.12);
    const mid = h((ph) => hairRim(ph) - 7, 1.055, 0.02);
    sk.strip(lo, mid, false);
    sk.strip(mid, h((ph) => Math.min(capRim(ph) - 4, hairRim(ph) - 8), 1.05, 0.3), false);
  }
  if (peak) {
    const A = [];
    for (let q = 0; q < peak; q++) A.push(-66 + (132 * q) / (peak - 1));
    const edge = (y, k, ao, g) =>
      A.map((ph) => {
        const p = ph * RAD;
        return sk.v(V3(Math.sin(p) * 0.093, 0.054 - 0.026 * Math.sin(p) ** 2 + y, 0.04 + Math.cos(p) * (reach - 0.04)), { k, ao, g });
      });
    const root = (y, k, ao, g) => A.map((ph) => sk.v(pt(capRim(ph) - 1.5, ph, EDGE - 0.004).add(V3(0, y, 0)), { k, ao, g }));
    sk.strip(edge(0.002, 'hat', 0, 9), root(0.001, 'hat', 0.08, 9), false);
    sk.strip(edge(-0.002, 'hat', 0.2, 13), edge(0.002, 'hat', 0, 13), false);
    sk.strip(root(-0.004, 'hat', 0.6, 10), edge(-0.002, 'hat', 0.42, 10), false);
  }
  return sk;
}
