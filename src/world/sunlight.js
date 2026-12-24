// Baked sunlight for the venue: the big occluders (windscreen walls with the
// front row above them, the stands' back walls and the sweeping roof) as
// planar quads, a soft ray test against them, and their ground projection.
// The same list shades the stands, the crowd, the people on court and the
// court surface, so a shadow on the ground matches the darkening of whatever
// stands in it. Pure math on layout data: imports cleanly in Node.
import { SUN_DIR, WALL, STAND_TOP, ROOF, roofY, rowFront, rowFloor, STANDS } from './layout.js';

// The four sides: n = outward normal (x, z), t = along-axis with t × n = +y.
export const SIDES = [
  { n: [1, 0], t: [0, 1], D: WALL.x, H: WALL.z, long: true },
  { n: [-1, 0], t: [0, -1], D: WALL.x, H: WALL.z, long: true },
  { n: [0, 1], t: [-1, 0], D: WALL.z, H: WALL.x, long: false },
  { n: [0, -1], t: [1, 0], D: WALL.z, H: WALL.x, long: false },
];
// side-local (along, d = distance behind the wall, y) -> world [x, y, z]
export const sidePoint = (s, along, d, y) => [s.t[0] * along + s.n[0] * (s.D + d), y, s.t[1] * along + s.n[1] * (s.D + d)];

// Direct light kept inside a shadow (the sky still sees most of it): gentle
// enough that a ball crossing a shadow edge never disappears.
export const SHADOW_LEVEL = 0.14;

function makeQuad(a, b, c, d, opacity = 1, kind = 'wall') {
  // plane from a, b, d; inside test by the two triangles' edge functions
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const minY = Math.min(a[1], b[1], c[1], d[1]);
  const maxY = Math.max(a[1], b[1], c[1], d[1]);
  return { pts: [a, b, c, d], n, w: n[0] * a[0] + n[1] * a[1] + n[2] * a[2], minY, maxY, opacity, kind };
}

let _occ = null;
export function occluders() {
  if (_occ) return _occ;
  const out = [];
  const segs = 6;
  for (const s of SIDES) {
    const e = (d) => s.H + d;
    // windscreen wall, and the front row's heads/shoulders just behind it
    out.push(makeQuad(sidePoint(s, -e(0), 0, 0), sidePoint(s, e(0), 0, 0), sidePoint(s, e(0), 0, WALL.height), sidePoint(s, -e(0), 0, WALL.height)));
    const d1 = rowFront(0) + 0.45;
    const yh = STANDS.firstFloor + 1.2;
    out.push(makeQuad(sidePoint(s, -e(d1), d1, WALL.height), sidePoint(s, e(d1), d1, WALL.height), sidePoint(s, e(d1), d1, yh), sidePoint(s, -e(d1), d1, yh), 0.55, 'crowd'));
    // (kind: how soft the court paints its edge, court.js paintVenueShadows. The roof's falls 14-20 m: the
    // sun's half a degree makes its edge 0.16 m wide from end to end; blurred over a metre it read as haze)
    // the rows between the front row and the back wall, for whatever is on the court (rayVis: the stand's own
    // points are under this plane): without them a stripe of sun came through the stand
    const rows = makeQuad(sidePoint(s, -e(d1), d1, yh), sidePoint(s, e(d1), d1, yh), sidePoint(s, e(ROOF.outer), ROOF.outer, STAND_TOP + 0.05), sidePoint(s, -e(ROOF.outer), ROOF.outer, STAND_TOP + 0.05), 1, 'crowd');
    rows.court = true;
    out.push(rows);
    // back wall and roof, in segments so the sweeping edge stays planar
    const dB = ROOF.outer;
    const dC = ROOF.inner;
    for (let k = 0; k < segs; k++) {
      const f0 = -1 + (2 * k) / segs;
      const f1 = -1 + (2 * (k + 1)) / segs;
      const cB0 = sidePoint(s, f0 * e(dB), dB, 0);
      const cB1 = sidePoint(s, f1 * e(dB), dB, 0);
      const cC0 = sidePoint(s, f0 * e(dC), dC, 0);
      const cC1 = sidePoint(s, f1 * e(dC), dC, 0);
      const yB0 = roofY(cB0[0], cB0[2]) + ROOF.thick;
      const yB1 = roofY(cB1[0], cB1[2]) + ROOF.thick;
      const yC0 = roofY(cC0[0], cC0[2]);
      const yC1 = roofY(cC1[0], cC1[2]);
      out.push(makeQuad([cB0[0], STAND_TOP, cB0[2]], [cB1[0], STAND_TOP, cB1[2]], [cB1[0], yB1, cB1[2]], [cB0[0], yB0, cB0[2]], 1, 'wall'));
      // canopy: underside at the fascia foot to the roof top at the back
      out.push(makeQuad([cC0[0], yC0, cC0[2]], [cC1[0], yC1, cC1[2]], [cB1[0], yB1, cB1[2]], [cB0[0], yB0, cB0[2]], 1, 'wall'));
      // fascia face
      out.push(makeQuad([cC0[0], yC0, cC0[2]], [cC1[0], yC1, cC1[2]], [cC1[0], yC1 + ROOF.fascia, cC1[2]], [cC0[0], yC0 + ROOF.fascia, cC0[2]], 1, 'wall'));
    }
  }
  _occ = out;
  return out;
}

function inTri(p, a, b, c, n) {
  // same-side tests with the plane normal
  const e = (q, r) => {
    const ex = r[0] - q[0];
    const ey = r[1] - q[1];
    const ez = r[2] - q[2];
    const px = p[0] - q[0];
    const py = p[1] - q[1];
    const pz = p[2] - q[2];
    return n[0] * (ey * pz - ez * py) + n[1] * (ez * px - ex * pz) + n[2] * (ex * py - ey * px);
  };
  const s0 = e(a, b);
  const s1 = e(b, c);
  const s2 = e(c, a);
  return (s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0);
}

const _p = [0, 0, 0];
// transmittance along one ray from (x, y, z) in direction dir (unit)
function rayVis(x, y, z, dir, occ) {
  let vis = 1;
  for (let i = 0; i < occ.length; i++) {
    const q = occ[i];
    if (q.maxY <= y || (q.court && y > WALL.height)) continue; // the ray only rises
    const den = q.n[0] * dir[0] + q.n[1] * dir[1] + q.n[2] * dir[2];
    if (Math.abs(den) < 1e-9) continue;
    const t = (q.w - (q.n[0] * x + q.n[1] * y + q.n[2] * z)) / den;
    if (t <= 0.02) continue;
    _p[0] = x + dir[0] * t;
    _p[1] = y + dir[1] * t;
    _p[2] = z + dir[2] * t;
    if (_p[1] < q.minY - 1e-6 || _p[1] > q.maxY + 1e-6) continue;
    const [a, b, c, d] = q.pts;
    if (inTri(_p, a, b, c, q.n) || inTri(_p, a, c, d, q.n)) {
      vis *= 1 - q.opacity;
      if (vis <= 0.001) return 0;
    }
  }
  return vis;
}

// Soft sun visibility 0..1 at a world point: five rays across a sun disc of
// ~1.1° radius (the real one is 0.27°: a crisp line across a stand without aliasing
// on vertex-resolution baking).
const SOFT = 0.02;
const DIRS = (() => {
  const s = [SUN_DIR.x, SUN_DIR.y, SUN_DIR.z];
  // two tangents
  const t1 = [-s[2], 0, s[0]];
  const l1 = Math.hypot(...t1);
  t1[0] /= l1;
  t1[2] /= l1;
  const t2 = [s[1] * t1[2] - s[2] * t1[1], s[2] * t1[0] - s[0] * t1[2], s[0] * t1[1] - s[1] * t1[0]];
  const out = [s];
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const d = [s[0] + SOFT * (a * t1[0] + b * t2[0]), s[1] + SOFT * (a * t1[1] + b * t2[1]), s[2] + SOFT * (a * t1[2] + b * t2[2])];
    const l = Math.hypot(...d);
    out.push([d[0] / l, d[1] / l, d[2] / l]);
  }
  return out;
})();

export function sunVisibility(x, y, z, occ = occluders()) {
  let v = 0;
  for (const d of DIRS) v += rayVis(x, y, z, d, occ);
  return v / DIRS.length;
}

// The day's sun on the court (0..1) at (x, z), from a table of half-metre cells (the sun's centre ray, blended
// between cells): the moving shadows' (playerShadow.js), which fade in the shade of the stand. No allocation.
const CELL = 0.5;
const NX = Math.ceil((2 * WALL.x) / CELL) + 1;
const NZ = Math.ceil((2 * WALL.z) / CELL) + 1;
let _court = null;
export function courtSun(x, z) {
  if (!_court) {
    _court = new Float32Array(NX * NZ);
    const occ = occluders();
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) _court[j * NX + i] = rayVis(Math.min(WALL.x - 0.05, i * CELL - WALL.x + 0.05), 0.01, Math.min(WALL.z - 0.05, j * CELL - WALL.z + 0.05), DIRS[0], occ);
  }
  const u = Math.max(0, Math.min(NX - 1.001, (x + WALL.x) / CELL));
  const v = Math.max(0, Math.min(NZ - 1.001, (z + WALL.z) / CELL));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const a = u - i;
  const o = j * NX + i;
  return (_court[o] * (1 - a) + _court[o + 1] * a) * (1 - v + j) + (_court[o + NX] * (1 - a) + _court[o + NX + 1] * a) * (v - j);
}

// Direct-light factor for a vertex: SHADOW_LEVEL in full shadow.
export const sunFactor = (x, y, z) => SHADOW_LEVEL + (1 - SHADOW_LEVEL) * sunVisibility(x, y, z);

// (Blind audit: "stands lit evenly by day") The shade of the roof on the seats of the two stands that face the sun
// (left, far). Worked out from the roof's own edge, which is where it is for the shade on the court, only the back
// row was in it; the edge here is taken ROOF_SHADE m farther in, along a row, so four rows sit in the shade and six in
// the sun. Those two roofs' shade never reaches the court.
export const ROOF_SHADE = Object.freeze({ d: 5.35, soft: 0.3 });
export function standSun(x, y, z) {
  const k = sunFactor(x, y, z);
  const d = Math.max(-x - WALL.x, -z - WALL.z);
  if (d < ROOF_SHADE.d - ROOF_SHADE.soft || x > WALL.x || z > WALL.z) return k;
  // (the edge falls with the height: what sticks up into the light of the row in front is lit)
  const up = (y - rowFloor(Math.min(STANDS.rows - 1, Math.max(0, Math.floor((d - STANDS.start) / STANDS.rowDepth))))) * 0.35;
  const t = Math.max(0, Math.min(1, (d - up - ROOF_SHADE.d + ROOF_SHADE.soft) / (2 * ROOF_SHADE.soft)));
  return Math.min(k, 1 + (SHADOW_LEVEL - 1) * t * t * (3 - 2 * t));
}

// Ground projection of a point along the sun.
export function projectToGround(p) {
  const k = p[1] / SUN_DIR.y;
  return [p[0] - SUN_DIR.x * k, p[2] - SUN_DIR.z * k];
}

// Stand helpers for ambient occlusion: how deep under the roof a stand point is.
export function underRoof(d) {
  const t = (d - (ROOF.inner - 1.2)) / (ROOF.outer - ROOF.inner + 1.2);
  return Math.max(0, Math.min(1, t));
}
