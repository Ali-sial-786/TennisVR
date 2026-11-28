// The venue around the court: windscreen walls at the play boundary, a
// ring of tiered stands with a canopy, the umpire chair, player benches,
// line-judge chairs and the scoreboard mount. All untextured parts go into
// the shared MeshBuilder (one draw call); the windscreens are one textured
// mesh. The stand builder also returns the seat positions for the crowd.
import * as THREE from 'three';
import { makeRng, makeCanvas, canvasTexture } from './textures.js';
import { WALL, STANDS, rowFloor, rowFront, STAND_TOP, STAND_BACK, UMPIRE, BENCHES, LINE_CHAIRS, SCOREBOARD } from './layout.js';

const W = WALL.x;
const L = WALL.z;

const COL = {
  concrete: 0x8e8a83,
  concreteDark: 0x6b6862,
  aisle: 0xa39f97,
  seat: 0x2a5a4a,
  seatBack: 0x244d40,
  backWall: 0x2a3440,
  canopy: 0x30353c,
  fascia: 0x1d2633,
  lamp: 0xe9edf2,
  cap: 0x2c3136,
  chair: 0x1f4232,
  chairPanel: 0x1b3a2b,
  metal: 0x9aa0a4,
  white: 0xecebe6,
  board: 0x111418,
};

// The four sides: n = outward normal, t = along-axis chosen so t × n = +y.
const SIDES = [
  { n: new THREE.Vector3(1, 0, 0), t: new THREE.Vector3(0, 0, 1), D: W, H: L, long: true },
  { n: new THREE.Vector3(-1, 0, 0), t: new THREE.Vector3(0, 0, -1), D: W, H: L, long: true },
  { n: new THREE.Vector3(0, 0, 1), t: new THREE.Vector3(-1, 0, 0), D: L, H: W, long: false },
  { n: new THREE.Vector3(0, 0, -1), t: new THREE.Vector3(1, 0, 0), D: L, H: W, long: false },
];
const P = (s, along, d, y) => new THREE.Vector3(s.t.x * along + s.n.x * (s.D + d), y, s.t.z * along + s.n.z * (s.D + d));

// ------------------------------------------------------------- windscreens

function windscreenTexture(quality) {
  const N = quality === 'low' ? 256 : 512;
  const c = makeCanvas(N, N); // one 3.2 m × 3.2 m panel
  const g = c.getContext('2d');
  const rng = makeRng(77);
  const ppm = N / 3.2;
  g.fillStyle = '#e6e6e6';
  g.fillRect(0, 0, N, N);
  // weave: fine cross-hatch of alternating light/dark threads
  const img = g.getImageData(0, 0, N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const weave = ((x + y) & 1 ? 8 : -8) + (rng() - 0.5) * 14;
      img.data[i] += weave;
      img.data[i + 1] += weave;
      img.data[i + 2] += weave;
    }
  }
  g.putImageData(img, 0, 0);
  // gentle vertical folds where the fabric hangs from its ties
  for (let k = 0; k < 18; k++) {
    const x = rng() * N;
    const w = (0.05 + rng() * 0.25) * ppm;
    const gr = g.createLinearGradient(x - w, 0, x + w, 0);
    const a = 0.04 + rng() * 0.05;
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(0.5, rng() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(x - w, 0, 2 * w, N);
  }
  // panel seam (vertical, at the tile edge) with stitching
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.fillRect(0, 0, Math.max(2, 0.012 * ppm), N);
  g.fillStyle = 'rgba(255,255,255,0.10)';
  g.fillRect(Math.max(2, 0.012 * ppm), 0, Math.max(1, 0.006 * ppm), N);
  // hems: top band with tie grommets, darker bottom band
  const hem = 0.06 * ppm;
  g.fillStyle = 'rgba(255,255,255,0.12)';
  g.fillRect(0, 0, N, hem);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(0, hem, N, 2);
  for (let k = 0; k < 8; k++) {
    const x = ((k + 0.5) / 8) * N;
    g.fillStyle = 'rgba(220,220,220,0.9)';
    g.beginPath();
    g.arc(x, hem * 0.5, Math.max(1.5, 0.012 * ppm), 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(0, N - 0.1 * ppm, N, 0.1 * ppm);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(0, N - 0.1 * ppm, N, 2);
  return canvasTexture(c, { repeat: true, anisotropy: 4 });
}

function createWindscreens(quality) {
  const pos = [];
  const uv = [];
  const col = [];
  const nor = [];
  const idx = [];
  const H = WALL.height;
  const ao = new THREE.Color();
  const pushV = (p, u, v, n, k) => {
    pos.push(p.x, p.y, p.z);
    uv.push(u, v);
    nor.push(n.x, n.y, n.z);
    ao.setScalar(k);
    col.push(ao.r, ao.g, ao.b);
  };
  for (const s of SIDES) {
    // inner face at the boundary, facing the court; 3 rows of vertices so
    // the foot of the wall can be darkened (contact occlusion)
    const n = s.n.clone().negate();
    const ys = [0, 0.35, H];
    const ks = [0.55, 1, 1];
    const base = pos.length / 3;
    for (let r = 0; r < 3; r++) {
      const a = P(s, -s.H, 0, ys[r]);
      const b = P(s, s.H, 0, ys[r]);
      pushV(a, -s.H / 3.2, ys[r] / 3.2, n, ks[r]);
      pushV(b, s.H / 3.2, ys[r] / 3.2, n, ks[r]);
    }
    for (let r = 0; r < 2; r++) {
      const i = base + r * 2;
      // order so the face points toward the court
      idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ map: windscreenTexture(quality), vertexColors: true, color: 0x1b2d4f });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'windscreens';
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

// ------------------------------------------------------------------ stands

// Segment boundaries along a side at offset d: the ends are mitred at the
// corners (|along| = H + d) so neighbouring sides meet on the diagonal.
function segments(s) {
  const aisles = s.long ? STANDS.aislesLong : STANDS.aislesShort;
  const out = [];
  let lo = -Infinity;
  for (const a of aisles) {
    out.push({ lo, hi: a - STANDS.aisleHalf, aisle: false });
    out.push({ lo: a - STANDS.aisleHalf, hi: a + STANDS.aisleHalf, aisle: true });
    lo = a + STANDS.aisleHalf;
  }
  out.push({ lo, hi: Infinity, aisle: false });
  return out;
}
const clampAlong = (s, a, d) => Math.max(-(s.H + d), Math.min(s.H + d, a));

function addStands(b, seats, rng) {
  for (const s of SIDES) {
    const segs = segments(s);
    const yaw = Math.atan2(-s.n.x, -s.n.z);
    for (let i = 0; i < STANDS.rows; i++) {
      const d0 = rowFront(i);
      const d1 = rowFront(i + 1);
      const y = rowFloor(i);
      const yPrev = i === 0 ? y - 0.45 : rowFloor(i - 1);
      for (const g of segs) {
        const a0 = clampAlong(s, g.lo, d0);
        const b0 = clampAlong(s, g.hi, d0);
        const a1 = clampAlong(s, g.lo, d1);
        const b1 = clampAlong(s, g.hi, d1);
        const top = g.aisle ? COL.aisle : (i % 2 ? COL.concrete : 0x938f88);
        b.quad(P(s, a0, d0, y), P(s, b0, d0, y), P(s, b1, d1, y), P(s, a1, d1, y), top);
        b.quad(P(s, a0, d0, yPrev), P(s, b0, d0, yPrev), P(s, b0, d0, y), P(s, a0, d0, y), COL.concreteDark, g.aisle ? 0x8a867f : 0x76736c);
        if (g.aisle) {
          // half-height stair step in the aisle
          const dm = d0 + STANDS.rowDepth * 0.5;
          const ym = y + STANDS.riser * 0.5;
          const am = clampAlong(s, g.lo, dm);
          const bm = clampAlong(s, g.hi, dm);
          b.quad(P(s, am, dm, ym), P(s, bm, dm, ym), P(s, clampAlong(s, g.hi, d1), d1, ym), P(s, clampAlong(s, g.lo, d1), d1, ym), COL.aisle);
          b.quad(P(s, am, dm, y), P(s, bm, dm, y), P(s, bm, dm, ym), P(s, am, dm, ym), 0x7d7973);
          continue;
        }
        // seat run: cushion block + backrest, stopping short of the mitre
        const lim = s.H + d0 + 0.3;
        const lo = Math.max(g.lo, -lim);
        const hi = Math.min(g.hi, lim);
        if (hi - lo < 0.4) continue;
        const mid = (lo + hi) / 2;
        const len = hi - lo;
        const cs = P(s, mid, d0 + 0.6, y + 0.21);
        b.box(cs.x, cs.y, cs.z, len, 0.42, 0.4, COL.seat, { rotY: Math.atan2(-s.t.z, s.t.x), aoBottom: 0.4, aoHeight: y + 0.42 });
        const cb = P(s, mid, d0 + 0.79, y + 0.62);
        b.box(cb.x, cb.y, cb.z, len, 0.42, 0.05, COL.seatBack, { rotY: Math.atan2(-s.t.z, s.t.x) });
        // crowd seats along this run
        for (let a = lo + 0.3; a <= hi - 0.25; a += STANDS.seatSpacing) {
          const p = P(s, a + (rng() - 0.5) * 0.04, d0 + 0.4, y);
          const centre = 1 - Math.abs(a) / (s.H + d0); // 1 mid-stand, 0 corner
          seats.push({ x: p.x, y: p.y, z: p.z, yaw, row: i, centre, long: s.long });
        }
      }
    }
    // back wall, canopy underside and fascia with floodlights
    const yTop = STAND_TOP;
    const yc = yTop + 2.9;
    const dB = STAND_BACK;
    const dC = dB - 4.4;
    const e = (d) => s.H + d;
    b.quad(P(s, -e(dB), dB, yTop), P(s, e(dB), dB, yTop), P(s, e(dB), dB, yc), P(s, -e(dB), dB, yc), 0x1e252e, COL.backWall);
    // underside faces down: reverse winding
    b.quad(P(s, -e(dC), dC, yc), P(s, -e(dB), dB, yc + 0.25), P(s, e(dB), dB, yc + 0.25), P(s, e(dC), dC, yc), COL.canopy);
    b.quad(P(s, -e(dC), dC, yc), P(s, e(dC), dC, yc), P(s, e(dC), dC, yc + 0.7), P(s, -e(dC), dC, yc + 0.7), COL.fascia);
    // fascia top (seen from high cameras) and roof top
    b.quad(P(s, -e(dC), dC, yc + 0.7), P(s, e(dC), dC, yc + 0.7), P(s, e(dB), dB, yc + 0.95), P(s, -e(dB), dB, yc + 0.95), 0x5a6068);
    // floodlight housings along the fascia
    const nl = Math.floor((2 * s.H) / 4.2);
    for (let k = 0; k <= nl; k++) {
      const a = -s.H + (k / nl) * 2 * s.H;
      const p = P(s, a, dC - 0.12, yc - 0.12);
      b.box(p.x, p.y, p.z, 0.7, 0.22, 0.18, COL.lamp, { rotY: Math.atan2(-s.t.z, s.t.x), rotX: 0 });
    }
    // windscreen wall: cap and back face (the textured face is separate)
    const c = P(s, 0, WALL.thickness / 2, WALL.height + 0.025);
    const lenW = 2 * s.H + 2 * WALL.thickness;
    b.box(c.x, c.y, c.z, lenW, 0.05, WALL.thickness + 0.02, COL.cap, { rotY: Math.atan2(-s.t.z, s.t.x) });
    b.quad(P(s, s.H + WALL.thickness, WALL.thickness, 0), P(s, -s.H - WALL.thickness, WALL.thickness, 0), P(s, -s.H - WALL.thickness, WALL.thickness, WALL.height), P(s, s.H + WALL.thickness, WALL.thickness, WALL.height), 0x23282e);
  }
}

// ----------------------------------------------------------- court furniture

function addUmpireChair(b) {
  const U = UMPIRE;
  const x0 = U.x - U.width / 2;
  const x1 = U.x + U.width / 2;
  const z0 = U.z - U.depth / 2;
  const z1 = U.z + U.depth / 2;
  const ao = { aoBottom: 0.35, aoHeight: 0.8 };
  for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) b.box(x, (U.seatY - 0.05) / 2, z, 0.05, U.seatY - 0.05, 0.05, COL.chair, ao);
  for (const y of [0.55, 1.05]) {
    b.box(U.x, y, z0, U.width, 0.035, 0.035, COL.chair);
    b.box(U.x, y, z1, U.width, 0.035, 0.035, COL.chair);
    b.box(x0, y, U.z, 0.035, 0.035, U.depth, COL.chair);
  }
  b.box(U.x + 0.05, 1.47, U.z, U.width + 0.1, 0.04, U.depth, 0x2b2f2d); // footrest platform
  b.box(x1 + 0.01, 1.15, U.z, 0.03, 1.1, U.depth + 0.04, COL.chairPanel); // court-side panel
  b.box(x1 + 0.03, 1.66, U.z, 0.03, 0.06, U.depth + 0.04, COL.white); // panel trim
  b.box(U.x - 0.05, U.seatY, U.z, 0.6, 0.08, 0.6, 0x23262a); // seat
  b.box(x0 + 0.05, U.seatY + 0.38, U.z, 0.06, 0.72, 0.58, COL.chair); // backrest
  for (const z of [z0 + 0.04, z1 - 0.04]) b.box(U.x - 0.05, U.seatY + 0.24, z, 0.5, 0.04, 0.04, COL.chair); // armrests
  b.box(x1 - 0.02, U.seatY + 0.36, U.z, 0.25, 0.03, 0.55, 0x2e3236, { rotZ: -0.35 }); // desk / tablet shelf
  // ladder at the back
  for (const z of [U.z - 0.22, U.z + 0.22]) b.beam(x0 - 0.55, 0, z, x0 - 0.02, 1.47, z, 0.04, COL.metal);
  for (let k = 1; k <= 5; k++) {
    const t = k / 6;
    b.box(x0 - 0.55 + 0.53 * t, 1.47 * t, U.z, 0.05, 0.025, 0.44, COL.metal);
  }
  // sun shade
  for (const z of [z0 + 0.03, z1 - 0.03]) b.box(x0 + 0.03, U.seatY + 0.85, z, 0.03, 1.3, 0.03, COL.metal);
  b.box(U.x, U.seatY + 1.5, U.z, U.width + 0.3, 0.06, U.depth + 0.3, COL.white);
  b.box(U.x, U.seatY + 1.45, U.z, U.width + 0.32, 0.05, U.depth + 0.32, COL.chair);
}

function addBench(b, bench) {
  const { x, z, length } = bench;
  const ao = { aoBottom: 0.3, aoHeight: 0.45 };
  b.box(x, 0.45, z, 0.46, 0.06, length, COL.chair); // seat
  b.box(x - 0.23, 0.74, z, 0.05, 0.5, length, COL.chair); // backrest
  for (const dz of [-length / 2 + 0.08, length / 2 - 0.08]) {
    b.box(x + 0.15, 0.21, z + dz, 0.04, 0.42, 0.04, COL.metal, ao);
    b.box(x - 0.2, 0.36, z + dz, 0.04, 0.72, 0.04, COL.metal, ao);
  }
  // sunshade canopy on two poles
  for (const dz of [-length / 2 - 0.1, length / 2 + 0.1]) b.box(x - 0.35, 1.05, z + dz, 0.04, 2.1, 0.04, COL.metal, ao);
  b.box(x, 2.12, z, 0.95, 0.04, length + 0.4, COL.white);
  // cooler box and towel bin beside the bench
  b.box(x + 0.05, 0.22, z + length / 2 + 0.42, 0.4, 0.44, 0.34, 0x2f5f9e, ao);
  b.box(x + 0.05, 0.45, z + length / 2 + 0.42, 0.42, 0.03, 0.36, COL.white);
  b.box(x + 0.05, 0.3, z - length / 2 - 0.4, 0.34, 0.6, 0.34, 0x3a3d40, ao);
}

function addLineChair(b, c) {
  const s = Math.sin(c.yaw);
  const co = Math.cos(c.yaw);
  const at = (lx, lz) => [c.x + lx * co + lz * s, c.z - lx * s + lz * co];
  const ao = { aoBottom: 0.3, aoHeight: 0.45 };
  for (const [lx, lz] of [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]]) {
    const [x, z] = at(lx, lz);
    b.box(x, 0.22, z, 0.035, 0.44, 0.035, COL.metal, ao);
  }
  const [sx, sz] = at(0, 0);
  b.box(sx, 0.46, sz, 0.46, 0.05, 0.42, COL.chair, { rotY: c.yaw });
  const [bx, bz] = at(0, -0.2);
  b.box(bx, 0.72, bz, 0.46, 0.42, 0.04, COL.chair, { rotY: c.yaw });
}

function addScoreboardMount(b, anchor) {
  const { width, height } = SCOREBOARD;
  const m = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const part = (lx, ly, lz, sx, sy, sz, color) => {
    local.compose(new THREE.Vector3(lx, ly, lz), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
    m.multiplyMatrices(anchor.matrix, local);
    b.addGeometry(geo, m, color);
  };
  part(0, 0, -0.08, width + 0.24, height + 0.24, 0.12, COL.board); // housing
  part(0, height / 2 + 0.1, -0.02, width + 0.24, 0.04, 0.04, 0x3b4148); // top trim
  // two legs down to the wall cap
  const legH = SCOREBOARD.y - height / 2 - 0.12 - WALL.height;
  for (const lx of [-width / 3, width / 3]) part(lx, -height / 2 - 0.12 - legH / 2, -0.1, 0.1, legH, 0.1, 0x2a2f35);
}

export function createStadium({ quality = 'high', rng = makeRng(99) } = {}) {
  return {
    windscreens: createWindscreens(quality),
    build(b, seats) {
      addStands(b, seats, rng);
      addUmpireChair(b);
      for (const bench of BENCHES) addBench(b, bench);
      for (const c of LINE_CHAIRS) addLineChair(b, c);
    },
    scoreboardAnchor(b) {
      const anchor = new THREE.Object3D();
      anchor.name = 'scoreboard-anchor';
      anchor.position.set(SCOREBOARD.x, SCOREBOARD.y, SCOREBOARD.z);
      anchor.lookAt(0, 1.7, 11.885); // +z of the anchor faces the near baseline
      anchor.updateMatrix();
      anchor.userData.size = { width: SCOREBOARD.width, height: SCOREBOARD.height };
      addScoreboardMount(b, anchor);
      return anchor;
    },
  };
}
