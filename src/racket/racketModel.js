// Procedural tennis racket in the racket frame (see racketSpec.js): origin at
// the butt, +Y up the handle, strings in the XY plane.
//
// Built from the same primitives as the collision shape in racketPhysics.js
// (elliptical hoop tube, elliptical throat arms and shaft, the string bed in
// the middle of the beam, the handle), so the ball touches what you see.
//
// The player holds this 40 cm from their eyes, so the strings are real thin
// geometry (16 mains x 19 crosses, 1.3 mm square), not a texture: they stay
// sharp up close and MSAA keeps them steady further away; an alpha-tested
// texture would blur at this distance and break up into shimmer at 2 m.
//
// One draw call: five parts (frame, bumper/grommets, strings, grip, butt cap
// + collar) merged into one mesh, about 5.6k triangles. The paint and the
// grip wrap are canvas textures, created only in a browser so the module
// imports cleanly in Node.
import * as THREE from 'three';
import { still } from '../app/stillObjects.js';
import { RACKET, HEAD_CENTER_Y } from './racketSpec.js';
import { addCharShade } from '../character/charShade.js';
import { NEAR_LIT_PARS, NEAR_LIT_SHADE, NEAR_LIT_OUT } from '../character/nearLit.js';

const FR = RACKET.frame;
const YC = HEAD_CENTER_Y;
const A = FR.hoopA;
const B = FR.hoopB;
const TW = FR.width / 2;
const TD = FR.depth / 2;
const TH = RACKET.throat;
const SH = RACKET.shaft;
const HD = RACKET.handle;

export const DEFAULT_COLORS = Object.freeze({
  frame: 0x15171b, // graphite black
  accent: 0x1f7cf0, // paint
  trim: 0xf2f4f7, // pinstripes and lettering
  bumper: 0x26272b,
  strings: 0xe9e4cf,
  grip: 0xf1f1ec, // white overgrip
  gripTape: 0x1f7cf0,
  cap: 0x18191c,
});

const SEG_HOOP = 96;
const SEG_SECTION = 16;

class Builder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.idx = [];
  }
  get count() {
    return this.pos.length / 3;
  }
  vert(p, n, u, v) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    return this.count - 1;
  }
  tri(a, b, c) {
    this.idx.push(a, b, c);
  }
  // Grid of (rows x cols) vertices already pushed starting at `start`.
  // Winding is chosen so faces point along the supplied normals.
  grid(start, rows, cols) {
    const P = this.pos;
    const N = this.nor;
    const at = (i) => new THREE.Vector3(P[3 * i], P[3 * i + 1], P[3 * i + 2]);
    // pick a non-degenerate quad to decide the winding
    let flip = false;
    const r0 = Math.min(Math.floor(rows / 2), rows - 2);
    const c0 = Math.min(Math.floor(cols / 2), cols - 2);
    const a = start + r0 * cols + c0;
    const e1 = at(a + 1).sub(at(a));
    const e2 = at(a + cols).sub(at(a));
    const nrm = new THREE.Vector3(N[3 * a], N[3 * a + 1], N[3 * a + 2]);
    if (e1.cross(e2).dot(nrm) < 0) flip = true;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i = start + r * cols + c;
        const j = i + cols;
        if (flip) {
          this.tri(i, j, i + 1);
          this.tri(i + 1, j, j + 1);
        } else {
          this.tri(i, i + 1, j);
          this.tri(i + 1, j + 1, j);
        }
      }
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);

// Tube of elliptical section along a list of centre points with in-plane
// normals: point = c + n (hw cos phi + grow) + Z (hd sin phi + grow).
// phi runs [phi0, phi1]; uv: u from `us[i]`, v = v0 + (phi - phi0)/(2 pi) * vh.
function tube(bld, centres, normals, us, hw, hd, { phi0 = 0, phi1 = Math.PI * 2, sections = SEG_SECTION, v0 = 0, vh = 1, grow = 0 } = {}) {
  const start = bld.count;
  const cols = sections + 1;
  for (let i = 0; i < centres.length; i++) {
    const c = centres[i];
    const nn = normals[i];
    for (let k = 0; k <= sections; k++) {
      const phi = phi0 + ((phi1 - phi0) * k) / sections;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      _p.copy(c).addScaledVector(nn, (hw + grow) * cp).addScaledVector(Z, (hd + grow) * sp);
      _n.copy(nn).multiplyScalar(cp / (hw + grow)).addScaledVector(Z, sp / (hd + grow)).normalize();
      bld.vert(_p, _n, us[i], v0 + ((phi - phi0) / (Math.PI * 2)) * vh);
    }
  }
  bld.grid(start, centres.length, cols);
}

// Hoop centre line at parameter t (0 = tip, pi/2 = +X side)
function hoopPoint(t, out) {
  return out.set(B * Math.sin(t), YC + A * Math.cos(t), 0);
}
function hoopNormal(t, out) {
  return out.set(A * Math.sin(t), B * Math.cos(t), 0).normalize();
}

function hoopRings(t0, t1, n) {
  const cs = [];
  const ns = [];
  const us = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    cs.push(hoopPoint(t, new THREE.Vector3()));
    ns.push(hoopNormal(t, new THREE.Vector3()));
    us.push(t / (Math.PI * 2));
  }
  return { cs, ns, us };
}

// Straight tube from (x0, y0) to (x1, y1) in the string plane, with an
// ellipsoidal cap at the far end when capEnd is set.
function segmentRings(x0, y0, x1, y1, n, hw, capEnd = 0) {
  const a = new THREE.Vector3(x0, y0, 0);
  const b = new THREE.Vector3(x1, y1, 0);
  const d = b.clone().sub(a).normalize();
  const nn = new THREE.Vector3(-d.y, d.x, 0);
  const cs = [];
  const ns = [];
  const us = [];
  const scale = [];
  for (let i = 0; i <= n; i++) {
    cs.push(a.clone().lerp(b, i / n));
    ns.push(nn.clone());
    us.push(i / n);
    scale.push(1);
  }
  for (let i = 1; i <= capEnd; i++) {
    const beta = ((Math.PI / 2) * i) / capEnd;
    cs.push(b.clone().addScaledVector(d, hw * Math.sin(beta)));
    ns.push(nn.clone());
    us.push(1);
    scale.push(Math.max(0.02, Math.cos(beta)));
  }
  return { cs, ns, us, scale };
}

// Tube whose section shrinks ring by ring (for the caps)
function scaledTube(bld, rings, hw, hd, v0, vh) {
  const start = bld.count;
  const sections = SEG_SECTION;
  for (let i = 0; i < rings.cs.length; i++) {
    const s = rings.scale[i];
    const c = rings.cs[i];
    const nn = rings.ns[i];
    for (let k = 0; k <= sections; k++) {
      const phi = (Math.PI * 2 * k) / sections;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      _p.copy(c).addScaledVector(nn, hw * s * cp).addScaledVector(Z, hd * s * sp);
      // ellipsoid-ish normal on the cap, tube normal elsewhere
      _n.copy(nn).multiplyScalar(cp / hw).addScaledVector(Z, sp / hd);
      if (s < 1) {
        const d = new THREE.Vector3().subVectors(rings.cs[rings.cs.length - 1], rings.cs[0]).normalize();
        _n.normalize().multiplyScalar(s).addScaledVector(d, Math.sqrt(1 - s * s));
      }
      _n.normalize();
      bld.vert(_p, _n, rings.us[i], v0 + (k / sections) * vh);
    }
  }
  bld.grid(start, rings.cs.length, sections + 1);
}

export function buildFrameGeometry() {
  const bld = new Builder();
  // Hoop: texture rows v in [0, 0.5)
  const h = hoopRings(0, Math.PI * 2, SEG_HOOP);
  tube(bld, h.cs, h.ns, h.us, TW, TD, { phi0: -Math.PI, phi1: Math.PI, v0: 0, vh: 0.5 });
  // Throat arms: rows [0.5, 0.75)
  for (const s of [1, -1]) {
    const r = segmentRings(s * TH.x0, TH.y0, s * TH.x1, TH.y1, 10, TH.halfWidth);
    tube(bld, r.cs, r.ns, r.us, TH.halfWidth, TH.halfDepth, { v0: 0.5, vh: 0.25 });
  }
  // Shaft with a rounded top in the crotch of the V: rows [0.75, 1)
  const sr = segmentRings(0, HD.length + 0.012, 0, SH.y1, 3, SH.halfWidth, 5);
  scaledTube(bld, sr, SH.halfWidth, SH.halfDepth, 0.75, 0.25);
  // Web fillet in the crotch of the V: a U-shaped rib joining the arms. The
  // gap there is narrower than the ball, so the collision shape needs no
  // counterpart.
  const slope = (TH.x1 - TH.x0) / (TH.y1 - TH.y0);
  const yt = SH.y1 + 0.038;
  const xw = TH.x0 + (yt - TH.y0) * slope - 0.004;
  const yb = SH.y1 + 0.012;
  const cs = [];
  const ns = [];
  const us = [];
  const n = 10;
  for (let i = 0; i <= n; i++) {
    const t = -1 + (2 * i) / n;
    cs.push(new THREE.Vector3(t * xw, yb + (yt - yb) * t * t, 0));
    // in-plane normal of the parabola, pointing up into the open throat
    ns.push(new THREE.Vector3(-2 * (yt - yb) * t, xw, 0).normalize());
    us.push(0.5);
  }
  tube(bld, cs, ns, us, 0.0035, TH.halfDepth * 0.78, { sections: 10, v0: 0.75, vh: 0.25 });
  return bld.geometry();
}

export function buildBumperGeometry() {
  const bld = new Builder();
  const grow = 0.0007;
  // Bumper guard over the tip (10:30 to 1:30), wrapping the outer wall
  const b = hoopRings(-0.8, 0.8, 26);
  tube(bld, b.cs, b.ns, b.us, TW, TD, { phi0: -1.75, phi1: 1.75, sections: 10, grow });
  // Grommet strips along the sides of the head (3 and 9 o'clock)
  for (const t of [Math.PI / 2, (3 * Math.PI) / 2]) {
    const g = hoopRings(t - 0.32, t + 0.32, 10);
    tube(bld, g.cs, g.ns, g.us, TW, TD, { phi0: -0.7, phi1: 0.7, sections: 4, grow: grow * 0.6 });
  }
  return bld.geometry();
}

// One square string from a to b (axis X or Y), side `g`.
function stringPrism(bld, a, b, g) {
  const d = new THREE.Vector3().subVectors(b, a).normalize();
  const side = new THREE.Vector3().crossVectors(Z, d); // in plane, across the string
  const h = g / 2;
  const faces = [
    [Z, side],
    [side, Z.clone().negate()],
    [Z.clone().negate(), side.clone().negate()],
    [side.clone().negate(), Z],
  ];
  for (const [nrm, along] of faces) {
    const start = bld.count;
    for (const end of [a, b]) {
      for (const s of [-1, 1]) {
        _p.copy(end).addScaledVector(nrm, h).addScaledVector(along, s * h);
        bld.vert(_p, nrm, 0, 0);
      }
    }
    bld.grid(start, 2, 2);
  }
}

// String positions (mains along Y at x_i, crosses along X at y_j)
export function stringLayout() {
  const { mains, crosses } = RACKET.stringBed;
  const head = RACKET.head;
  const mainGap = (2 * head.innerB) / (mains + 1.2);
  const crossGap = (2 * head.innerA) / (crosses + 1.2);
  const xs = [];
  const ys = [];
  for (let i = 0; i < mains; i++) xs.push((i - (mains - 1) / 2) * mainGap);
  for (let j = 0; j < crosses; j++) ys.push(YC + (j - (crosses - 1) / 2) * crossGap);
  return { xs, ys, mainGap, crossGap };
}

export function buildStringGeometry() {
  const bld = new Builder();
  const g = RACKET.stringBed.gauge;
  const { xs, ys } = stringLayout();
  // Strings end at the tube's centre line, inside the frame
  for (const x of xs) {
    const half = A * Math.sqrt(Math.max(0, 1 - (x / B) ** 2));
    stringPrism(bld, new THREE.Vector3(x, YC - half, 0), new THREE.Vector3(x, YC + half, 0), g);
  }
  for (const y of ys) {
    const half = B * Math.sqrt(Math.max(0, 1 - ((y - YC) / A) ** 2));
    stringPrism(bld, new THREE.Vector3(-half, y, 0.0002), new THREE.Vector3(half, y, 0.0002), g);
  }
  return bld.geometry();
}

// Octagonal handle profile (8 faces with small chamfered corners), apothem a.
function octagon(a, chamfer = 0.0016) {
  const pts = []; // [x, z, nx, nz] per vertex, faces duplicated for flat shading
  const half = a * Math.tan(Math.PI / 8);
  for (let k = 0; k < 8; k++) {
    const th = (k * Math.PI) / 4;
    const nx = Math.cos(th);
    const nz = Math.sin(th);
    const tx = -nz;
    const tz = nx;
    // main face
    const h = half - chamfer;
    pts.push([[a * nx - h * tx, a * nz - h * tz], [a * nx + h * tx, a * nz + h * tz], [nx, nz]]);
    // corner chamfer to the next face
    const th2 = th + Math.PI / 4;
    const nx2 = Math.cos(th2);
    const nz2 = Math.sin(th2);
    const tx2 = -nz2;
    const tz2 = nx2;
    const cn = [Math.cos(th + Math.PI / 8), Math.sin(th + Math.PI / 8)];
    pts.push([[a * nx + h * tx, a * nz + h * tz], [a * nx2 - h * tx2, a * nz2 - h * tz2], cn]);
  }
  return pts;
}

function prismAlongY(bld, profile, y0, y1, v0 = 0, v1 = 1) {
  // perimeter for u
  let per = 0;
  for (const [p, q] of profile) per += Math.hypot(q[0] - p[0], q[1] - p[1]);
  let acc = 0;
  for (const [p, q, nrm] of profile) {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const start = bld.count;
    const n = _n.set(nrm[0], 0, nrm[1]);
    for (const [y, v] of [[y0, v0], [y1, v1]]) {
      bld.vert(_p.set(p[0], y, p[1]), n, acc / per, v);
      bld.vert(_p.set(q[0], y, q[1]), n, (acc + len) / per, v);
    }
    bld.grid(start, 2, 2);
    acc += len;
  }
}

export function buildGripGeometry() {
  const bld = new Builder();
  prismAlongY(bld, octagon(HD.apothem + 0.0004), HD.buttCap, HD.length - 0.004, 0, 1);
  return bld.geometry();
}

// Butt cap (flared octagon + end face) and the tapered collar up to the shaft
export function buildCapGeometry() {
  const bld = new Builder();
  const cap = octagon(HD.apothem + 0.0012, 0.002);
  prismAlongY(bld, cap, 0.0016, HD.buttCap + 0.001);
  // chamfered bottom edge and end face
  const inner = octagon(HD.apothem - 0.0006, 0.002);
  for (let i = 0; i < cap.length; i++) {
    const [p, q, nrm] = cap[i];
    const [pi, qi] = inner[i];
    const n = _n.set(nrm[0] * 0.7, -0.7, nrm[1] * 0.7).normalize();
    const s = bld.count;
    bld.vert(_p.set(pi[0], 0, pi[1]), n, 0, 0);
    bld.vert(_p.set(qi[0], 0, qi[1]), n, 0, 0);
    bld.vert(_p.set(p[0], 0.0016, p[1]), n, 0, 0);
    bld.vert(_p.set(q[0], 0.0016, q[1]), n, 0, 0);
    bld.grid(s, 2, 2);
  }
  const c = bld.vert(_p.set(0, 0, 0), _n.set(0, -1, 0), 0.5, 0.5);
  for (const [pi, qi] of inner) {
    const a = bld.vert(_p.set(pi[0], 0, pi[1]), _n.set(0, -1, 0), 0, 0);
    const b = bld.vert(_p.set(qi[0], 0, qi[1]), _n.set(0, -1, 0), 0, 0);
    bld.tri(c, a, b);
  }
  // Collar: octagon at the top of the grip tapering to the shaft
  const y0 = HD.length - 0.006;
  const y1 = HD.length + 0.016;
  const oct = octagon(HD.apothem + 0.0006, 0.002);
  const start = bld.count;
  const rows = 6;
  const per = oct.length * 2;
  for (let r = 0; r <= rows; r++) {
    const f = r / rows;
    const y = y0 + (y1 - y0) * f;
    const ease = f * f * (3 - 2 * f);
    for (let k = 0; k < per; k++) {
      // blend from the octagon outline to the shaft's ellipse
      const [p, q] = oct[k >> 1];
      const src = k & 1 ? q : p;
      const ang = Math.atan2(src[1], src[0]);
      const ex = 1.04 * SH.halfWidth * Math.cos(ang);
      const ez = 1.04 * SH.halfDepth * Math.sin(ang);
      const x = src[0] + (ex - src[0]) * ease;
      const z = src[1] + (ez - src[1]) * ease;
      const slope = (Math.hypot(src[0], src[1]) - Math.hypot(ex, ez)) / (y1 - y0);
      _n.set(Math.cos(ang), slope * 6 * f * (1 - f), Math.sin(ang)).normalize();
      bld.vert(_p.set(x, y, z), _n, k / per, f);
    }
    // close the loop
    const [p0] = oct[0];
    const ang0 = Math.atan2(p0[1], p0[0]);
    const x = p0[0] + (1.04 * SH.halfWidth * Math.cos(ang0) - p0[0]) * ease;
    const z = p0[1] + (1.04 * SH.halfDepth * Math.sin(ang0) - p0[1]) * ease;
    _n.set(Math.cos(ang0), 0, Math.sin(ang0));
    bld.vert(_p.set(x, y, z), _n, 1, f);
  }
  bld.grid(start, rows + 1, per + 1);
  return bld.geometry();
}

// ------------------------------------------------------------- textures

const hex = (c) => `#${new THREE.Color(c).getHexString()}`;

function frameTexture(colors) {
  if (typeof document === 'undefined') return null;
  const W = 2048;
  const H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const base = hex(colors.frame);
  const accent = hex(colors.accent);
  const trim = hex(colors.trim);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);

  // --- Hoop (rows 0..256): x = t / 2pi (0 = tip, 90 = +X side), y = beam
  // section angle: 128 = outer wall, 192 = +Z face, 64 = -Z face, the seam
  // (0/256) on the inner wall under the strings.
  const HH = H / 2;
  const tx = (deg) => (deg / 360) * W;
  const py = (deg) => ((deg + 180) / 360) * HH;
  // subtle carbon weave on the bare graphite
  g.globalAlpha = 0.07;
  g.fillStyle = '#ffffff';
  for (let x = 0; x < W; x += 6) for (let y = (x / 6) % 2 ? 0 : 3; y < HH; y += 6) g.fillRect(x, y, 3, 3);
  g.globalAlpha = 1;
  // accent paint on both faces along the sides of the head, with raked ends;
  // a pinstripe on the edge toward the outer wall
  const bands = [[36, 144], [216, 324], [158, 202]];
  for (const face of [90, -90]) {
    const c = py(face);
    const w = py(52) - py(0);
    const outer = face > 0 ? -1 : 1; // direction (in rows) toward the outer wall
    for (const [t0, t1] of bands) {
      const rake = tx(8) * outer;
      g.fillStyle = accent;
      g.beginPath();
      g.moveTo(tx(t0), c + outer * w);
      g.lineTo(tx(t1), c + outer * w);
      g.lineTo(tx(t1) - rake, c - outer * w);
      g.lineTo(tx(t0) + rake, c - outer * w);
      g.closePath();
      g.fill();
      g.fillStyle = trim;
      g.fillRect(tx(t0 + 1.5), c + outer * w - (outer > 0 ? 3 : 0), tx(t1 - t0 - 3), 3);
    }
  }
  // where the paint meets the graphite: a hairline shadow, so the band reads as
  // a layer; the inner wall (by the grommets) in the strings' shade
  // (polish pass 2 review)
  for (const face of [90, -90]) {
    const c = py(face);
    const w = py(52) - py(0);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, c - w - 2, W, 2);
    g.fillRect(0, c + w, W, 2);
  }
  for (const [y0, y1] of [[0, 26], [HH, HH - 26]]) {
    const sh = g.createLinearGradient(0, y0, 0, y1);
    sh.addColorStop(0, 'rgba(0,0,0,0.55)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sh;
    g.fillRect(0, Math.min(y0, y1), W, 26);
  }
  // outer-wall lettering at 3 and 9 o'clock (squeezed: u is 2.2 px/mm, v ~2.7)
  g.fillStyle = trim;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const letter = (text, t, size, rows, flip) => {
    g.save();
    g.translate(tx(t), rows);
    g.scale(0.8, 1);
    if (flip) g.rotate(Math.PI);
    g.font = `bold ${size}px sans-serif`;
    g.fillText(text, 0, 0);
    g.restore();
  };
  letter('T V R   1 0 0', 90, 26, py(0), true);
  letter('T V R   1 0 0', 270, 26, py(0), false);
  // string pattern on the throat bridge faces
  letter('16 × 19', 180, 20, py(90), false);
  letter('16 × 19', 180, 20, py(-90), true);

  // --- Throat arms (rows 256..384): x = along the arm (0 shaft .. 1 hoop),
  // y = phi. Accent on the faces, fading to graphite toward the hoop.
  const y0 = HH;
  const yh = H / 4;
  for (const face of [0.25, 0.75]) {
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, accent);
    grad.addColorStop(0.55, accent);
    grad.addColorStop(0.8, base);
    g.fillStyle = grad;
    g.fillRect(0, y0 + yh * face - yh * 0.17, W, yh * 0.34);
    g.fillStyle = trim;
    g.fillRect(0, y0 + yh * face - yh * 0.17, W * 0.62, 2);
  }
  // --- Shaft (rows 384..512): graphite with an accent ring near the collar
  g.fillStyle = accent;
  g.fillRect(0, (3 * H) / 4, W * 0.12, H / 4);
  g.fillStyle = trim;
  g.fillRect(W * 0.12, (3 * H) / 4, 6, H / 4);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.flipY = false; // v = 0 is the top row
  return tex;
}

function gripTexture(colors) {
  if (typeof document === 'undefined') return null;
  const W = 256;
  const H = 1024;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = hex(colors.grip);
  g.fillRect(0, 0, W, H);
  // An overgrip, wrapped: each turn (24 mm of a 27 mm tape) lies over the one
  // below, its free edge proud of it: the tape bows (lighter in the middle),
  // the edge catches the light and throws a soft shadow on the turn it
  // covers. (polish pass 2 review: the shading of a real wrap in the
  // texture; it was thin grey lines on a flat white handle)
  const len = HD.length - 0.004 - HD.buttCap;
  const pitch = (0.024 / len) * H;
  const band = (y, h, style) => {
    g.fillStyle = style;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y - pitch);
    g.lineTo(W, y - pitch - h - 0.5);
    g.lineTo(0, y - h - 0.5);
    g.closePath();
    g.fill();
  };
  for (let k = -2; k < len / 0.024 + 2; k++) {
    const yA = H - k * pitch;
    const N = 22;
    for (let i = 0; i < N; i++) {
      // from the edge that covers the turn below (i = 0) up to the next edge
      const u = (i + 0.5) / N;
      const bow = Math.sin(Math.PI * Math.min(1, u * 1.15)); // the tape's bow
      const shadow = Math.exp(-(1 - u) / 0.1); // under the next turn's edge
      const edge = Math.exp(-u / 0.035); // the free edge, rolled over
      const d = 0.17 * (1 - bow) * 0.5 + 0.42 * shadow - 0.5 * edge;
      band(yA - u * pitch + (0.5 / N) * pitch, pitch / N, d > 0 ? `rgba(40,42,50,${d.toFixed(3)})` : `rgba(255,255,255,${Math.min(0.9, -d).toFixed(3)})`);
    }
    // perforations: two rows of fine holes
    g.fillStyle = 'rgba(30,32,40,0.2)';
    for (const row of [0.36, 0.62])
      for (let i = 0; i < 26; i++) {
        const u = (i + (row > 0.5 ? 0.5 : 0)) / 26;
        g.beginPath();
        g.ellipse(u * W, yA - pitch * u - pitch * row, 1.6, 2.2, 0, 0, Math.PI * 2);
        g.fill();
      }
  }
  // the palm's wear: a little darker and warmer where the hand sits
  const wear = g.createLinearGradient(0, H * 0.35, 0, H);
  wear.addColorStop(0, 'rgba(120,100,80,0)');
  wear.addColorStop(0.5, 'rgba(120,100,80,0.13)');
  wear.addColorStop(1, 'rgba(120,100,80,0.05)');
  g.fillStyle = wear;
  g.fillRect(0, H * 0.35, W, H * 0.65);
  // finishing tape at the top
  g.fillStyle = hex(colors.gripTape);
  g.fillRect(0, 0, W, 0.06 * H);
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.fillRect(0, 0.06 * H - 3, W, 3);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  // v runs bottom (butt) -> top
  tex.flipY = true;
  return tex;
}

// The parts differ only in colour, roughness, metalness and which texture
// they wear, so those ride on the vertices of one merged geometry and one
// MeshStandardMaterial draws them all: one draw per eye instead of five, each
// of which re-bound the standard program's lights and environment.
//   color : the part's colour (linear; white under a texture)
//   aPart : (roughness, metalness, texture: 0 none, 1 frame paint, 2 grip wrap)
// The fragment shader reads the part's own texture, one or none (each part's values are constant over its
// triangles, so the branch goes one way for all of a triangle and the mipmap derivatives are a plain textured
// mesh's). It is lit by nearLit.js; the vertex shader and the uniforms are MeshStandardMaterial's.
const RACKET_FRAG = /* glsl */ `
uniform sampler2D map;
uniform sampler2D gripMap;
varying vec4 vColor;
varying vec2 vMapUv;
varying vec3 vPart;
${NEAR_LIT_PARS}
void main() {
  vec3 color = vColor.rgb;
  if (vPart.z > 1.5) color *= texture2D(gripMap, vMapUv).rgb;
  else if (vPart.z > 0.5) color *= texture2D(map, vMapUv).rgb;
  ReflectedLight reflectedLight = nearLit(normalize(vNormal), color, vPart.x, vPart.y);
  ${NEAR_LIT_SHADE}
  gl_FragColor = vec4(reflectedLight.directDiffuse + reflectedLight.directSpecular + reflectedLight.indirectDiffuse, 1.0);
  ${NEAR_LIT_OUT}
}
`;

function racketMaterial(frameMap, gripMap) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: frameMap });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.gripMap = { value: gripMap };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aPart;\nvarying vec3 vPart;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = aPart;');
    addCharShade(shader); // round 8: the session's shade (src/character/charShade.js)
    shader.fragmentShader = frameMap && gripMap ? RACKET_FRAG : RACKET_FRAG.replace(/  if \(vPart\.z[^\n]*\n  else[^\n]*\n/, '').replace('varying vec2 vMapUv;', '');
  };
  mat.customProgramCacheKey = () => 'tennis-racket-v3';
  mat.userData.textures = gripMap ? [gripMap] : []; // warmGPU uploads it (it is not a material slot)
  return mat;
}

// Concatenate the parts, adding each part's colour and (roughness, metalness,
// texture) to its vertices.
function mergeParts(parts) {
  let nv = 0;
  let ni = 0;
  for (const { geometry: g } of parts) {
    nv += g.attributes.position.count;
    ni += g.index.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const color = new Float32Array(nv * 3);
  const part = new Float32Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const c = new THREE.Color();
  let v0 = 0;
  let i0 = 0;
  for (const { geometry: g, color: hex, roughness, metalness, texture } of parts) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, v0 * 3);
    nor.set(g.attributes.normal.array, v0 * 3);
    uv.set(g.attributes.uv.array, v0 * 2);
    c.set(hex); // sRGB hex -> working (linear) colour, as Material.color does
    for (let k = v0; k < v0 + n; k++) {
      color[3 * k] = c.r;
      color[3 * k + 1] = c.g;
      color[3 * k + 2] = c.b;
      part[3 * k] = roughness;
      part[3 * k + 1] = metalness;
      part[3 * k + 2] = texture;
    }
    const gi = g.index.array;
    for (let k = 0; k < gi.length; k++) idx[i0 + k] = gi[k] + v0;
    v0 += n;
    i0 += gi.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  out.setAttribute('aPart', new THREE.BufferAttribute(part, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// The paint and the grip wrap, painted once per colour scheme and shared:
// the match builds two rackets in the same colours (yours and the near
// body's), and each set is a 2048 x 512 + 256 x 1024 canvas to paint and
// about 6 MB of GPU memory with mipmaps. (Nothing disposes a racket's
// textures; a disposed texture would simply upload again on its next use.)
const MAPS = new Map();
function racketMaps(col) {
  const key = JSON.stringify(col);
  let maps = MAPS.get(key);
  if (!maps) {
    maps = { frameMap: frameTexture(col), gripMap: gripTexture(col) };
    MAPS.set(key, maps);
  }
  return maps;
}

// Returns a THREE.Group in the racket frame (one mesh, one draw call).
// colors: any of DEFAULT_COLORS' keys.
export function createRacketMesh({ colors = {} } = {}) {
  const col = { ...DEFAULT_COLORS, ...colors };
  const group = new THREE.Group();
  group.name = 'racket';
  const { frameMap, gripMap } = racketMaps(col);
  const geometry = mergeParts([
    { geometry: buildFrameGeometry(), color: frameMap ? 0xffffff : col.frame, roughness: 0.2, metalness: 0.12, texture: frameMap ? 1 : 0 },
    { geometry: buildBumperGeometry(), color: col.bumper, roughness: 0.75, metalness: 0, texture: 0 },
    { geometry: buildStringGeometry(), color: col.strings, roughness: 0.32, metalness: 0, texture: 0 },
    { geometry: buildGripGeometry(), color: gripMap ? 0xffffff : col.grip, roughness: 0.85, metalness: 0, texture: gripMap ? 2 : 0 },
    { geometry: buildCapGeometry(), color: col.cap, roughness: 0.45, metalness: 0.05, texture: 0 },
  ]);
  const mesh = new THREE.Mesh(geometry, racketMaterial(frameMap, gripMap));
  mesh.name = 'racket-parts';
  still(mesh);
  group.add(mesh);
  return group;
}
