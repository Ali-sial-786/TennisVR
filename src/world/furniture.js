// Court furniture: the chair umpire's chair, the players' benches with their
// sunshades, drinks coolers, towel racks and bins, and the line judges'
// chairs. Real shapes (round tubes, upholstery with rounded edges, a fabric
// canopy, a ladder with handrails), all appended to the venue's shared
// MeshBuilder, so they cost triangles but no draw call. On the light venue
// (b.lod 'low') the same parts come out as plain boxes and 4-sided tubes.
//
// FURNITURE_SHADOWS lists the solid parts as boxes (and the soft contact
// patches under them), so the court's baked shadows (court.js) sit under
// these shapes and move with them.
import * as THREE from 'three';
import { UMPIRE, BENCHES, LINE_CHAIRS } from './layout.js';
import { REGION, uvRect, ACCENT_UV, SPONSORS } from './branding.js';
import { GLOSS } from './builder.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const acc = { uv: ACCENT_UV };
// accent multipliers (vertex colour × the per-surface accent colour)
const ACC = { upholstery: 0x9a9a9a, panel: 0x8a8a8a, canopyUnder: 0x6c6c6c };
const COL = {
  metal: 0xa3a9ad,
  frame: 0x2b3035, // powder-coated dark frames
  white: 0xecebe6,
  canopy: 0xf0efe9,
  seat: 0x23262a,
  deck: 0x2b2f2d,
  cooler: 0xe9e9e4,
  towel: 0xf2f2ee,
  towel2: 0xdfe6ee, // a second towel, cool white
  rubber: 0x16181a,
};

// A fabric canopy: a shallow arch across x (rising `rise` at the middle,
// the front edge `drop` lower than the back), white on top, accent beneath,
// with a valance hanging round the front and the two ends.
function canopy(b, xb, xf, y, z0, z1, { rise = 0.07, drop = 0.08, valance = 0.13, n = 5 } = {}) {
  const segs = b.lod === 'low' ? 2 : n;
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    pts.push([xb + (xf - xb) * t, y + rise * Math.sin(Math.PI * t) - drop * t]);
  }
  const th = 0.025;
  for (let i = 0; i < segs; i++) {
    const [xa, ya] = pts[i];
    const [xc, yc] = pts[i + 1];
    // top (normal up): a, b along z at the back edge, c, d at the front edge
    b.quad(V3(xa, ya + th, z0), V3(xa, ya + th, z1), V3(xc, yc + th, z1), V3(xc, yc + th, z0), COL.canopy, null, {});
    // underside (normal down)
    b.quad(V3(xa, ya, z1), V3(xa, ya, z0), V3(xc, yc, z0), V3(xc, yc, z1), ACC.canopyUnder, null, acc);
    // the two ends of the shell (outward, ±z)
    b.quad(V3(xa, ya, z1), V3(xc, yc, z1), V3(xc, yc + th, z1), V3(xa, ya + th, z1), COL.canopy, null, {});
    b.quad(V3(xc, yc, z0), V3(xa, ya, z0), V3(xa, ya + th, z0), V3(xc, yc + th, z0), COL.canopy, null, {});
  }
  // valance: front (facing +x, both faces) and the two ends
  const [xF, yF] = pts[segs];
  const v0 = yF - valance;
  b.quad(V3(xF + 0.004, v0, z1), V3(xF + 0.004, v0, z0), V3(xF + 0.004, yF + th, z0), V3(xF + 0.004, yF + th, z1), ACC.panel, null, acc);
  b.quad(V3(xF - 0.004, v0, z0), V3(xF - 0.004, v0, z1), V3(xF - 0.004, yF, z1), V3(xF - 0.004, yF, z0), ACC.canopyUnder, null, acc);
  for (const [z, s] of [[z1 + 0.004, 1], [z0 - 0.004, -1]]) {
    const xs = s > 0 ? [xb, xF] : [xF, xb];
    const ys = s > 0 ? [pts[0][1], yF] : [yF, pts[0][1]];
    b.quad(V3(xs[0], ys[0] - valance * 0.8, z), V3(xs[1], ys[1] - valance * 0.8, z), V3(xs[1], ys[1] + th, z), V3(xs[0], ys[0] + th, z), ACC.panel, null, acc);
  }
  return pts;
}

// ------------------------------------------------------------ umpire chair

export function addUmpireChair(b) {
  const U = UMPIRE;
  const x0 = U.x - U.width / 2;
  const x1 = U.x + U.width / 2;
  const z0 = U.z - U.depth / 2;
  const z1 = U.z + U.depth / 2;
  const deckY = 1.47;
  const ao = { aoBottom: 0.35, aoHeight: 0.8 };
  // tower: four round legs on rubber feet, a ring at knee height and an X
  // brace across the back (the court side is behind the branded panels)
  const lx0 = x0 + 0.03;
  const lx1 = x1 - 0.03;
  const lz0 = z0 + 0.03;
  const lz1 = z1 - 0.03;
  for (const [x, z] of [[lx0, lz0], [lx1, lz0], [lx0, lz1], [lx1, lz1]]) {
    b.tube(x, 0.02, z, x, deckY, z, 0.03, COL.frame, { ...ao, gloss: GLOSS.coated });
    b.box(x, 0.012, z, 0.09, 0.024, 0.09, COL.rubber, { skip: [3] });
  }
  for (const y of [0.5]) {
    b.tube(lx0, y, lz0, lx1, y, lz0, 0.018, COL.frame, { gloss: GLOSS.coated });
    b.tube(lx0, y, lz1, lx1, y, lz1, 0.018, COL.frame, { gloss: GLOSS.coated });
    b.tube(lx0, y, lz0, lx0, y, lz1, 0.018, COL.frame, { gloss: GLOSS.coated });
    b.tube(lx1, y, lz0, lx1, y, lz1, 0.018, COL.frame, { gloss: GLOSS.coated });
  }
  b.tube(lx0, 0.12, lz0, lx0, 1.4, lz1, 0.015, COL.frame, { gloss: GLOSS.coated });
  b.tube(lx0, 0.12, lz1, lx0, 1.4, lz0, 0.015, COL.frame, { gloss: GLOSS.coated });
  // deck the umpire's feet rest on
  b.roundBox(U.x + 0.05, deckY, U.z, U.width + 0.12, 0.05, U.depth + 0.06, 0.018, COL.deck);
  // branded skirt: the court-side panel with the emblem and the two sides
  b.roundBox(x1 + 0.0275, 1.15, U.z, 0.035, 1.1, U.depth + 0.05, 0.012, ACC.panel, acc);
  for (const z of [z0 - 0.012, z1 + 0.012]) b.roundBox(U.x, 1.15, z, U.width + 0.02, 1.1, 0.03, 0.012, ACC.panel, acc);
  const em = uvRect(REGION.emblem, 4);
  {
    const px = x1 + 0.047;
    const r = 0.33;
    const yc = 1.2;
    b.quad(V3(px, yc - r, U.z + r), V3(px, yc - r, U.z - r), V3(px, yc + r, U.z - r), V3(px, yc + r, U.z + r), 0xffffff, null, { uvRect: em });
  }
  // white capping rail round the top of the skirt
  b.tube(x1 + 0.03, 1.71, z0 - 0.04, x1 + 0.03, 1.71, z1 + 0.04, 0.022, COL.white, { seg: 6, gloss: GLOSS.coated });
  for (const z of [z0 - 0.012, z1 + 0.012]) b.tube(x0 + 0.02, 1.71, z, x1 + 0.03, 1.71, z, 0.02, COL.white, { seg: 6 });
  // the seat: a pedestal, a padded seat and a reclined padded back, padded
  // armrests on posts
  const sx = U.x - 0.05;
  b.tube(sx, deckY + 0.02, U.z, sx, U.seatY - 0.04, U.z, 0.035, COL.frame, { gloss: GLOSS.coated });
  b.roundBox(sx, deckY + 0.03, U.z, 0.36, 0.03, 0.36, 0.012, COL.frame); // pedestal foot
  b.roundBox(sx, U.seatY, U.z, 0.52, 0.09, 0.54, 0.035, COL.seat, { gloss: GLOSS.vinyl });
  b.roundBox(x0 + 0.06, U.seatY + 0.4, U.z, 0.08, 0.68, 0.52, 0.035, ACC.upholstery, { ...acc, rotZ: 0.1, gloss: GLOSS.vinyl });
  for (const z of [z0 + 0.06, z1 - 0.06]) {
    b.roundBox(sx + 0.02, U.seatY + 0.25, z, 0.44, 0.05, 0.07, 0.022, COL.seat, { gloss: GLOSS.vinyl });
    b.tube(sx + 0.16, U.seatY + 0.04, z, sx + 0.16, U.seatY + 0.23, z, 0.013, COL.metal, { seg: 6, gloss: GLOSS.metal });
  }
  // desk with the scoring tablet, and a microphone on a gooseneck
  b.roundBox(x1 - 0.02, U.seatY + 0.36, U.z, 0.26, 0.03, 0.56, 0.01, 0x2e3236, { rotZ: -0.35, gloss: GLOSS.plastic });
  b.box(x1 - 0.04, U.seatY + 0.4, U.z + 0.08, 0.16, 0.012, 0.22, 0x0e0f11, { rotZ: -0.35, gloss: GLOSS.glossy });
  b.polyTube([[x1 - 0.06, U.seatY + 0.4, U.z - 0.18], [x1 - 0.1, U.seatY + 0.58, U.z - 0.16], [x1 - 0.2, U.seatY + 0.72, U.z - 0.12]], 0.011, 0x1a1a1a, { seg: 5, gloss: GLOSS.plastic });
  b.box(x1 - 0.22, U.seatY + 0.74, U.z - 0.115, 0.045, 0.03, 0.03, 0x111111);
  // ladder at the back: two rails, round rungs, and a handrail loop each
  // side from the deck down along the ladder
  const lb = x0 - 0.58; // foot of the ladder
  const lt = x0 - 0.02; // top
  const lz = 0.22;
  for (const s of [-1, 1]) {
    const z = U.z + s * lz;
    b.tube(lb, 0, z, lt, deckY, z, 0.022, COL.metal, { gloss: GLOSS.metal });
    b.box(lb + 0.01, 0.01, z, 0.08, 0.02, 0.05, COL.rubber, { skip: [3] });
    const zh = U.z + s * (lz + 0.05);
    b.polyTube([[lb + 0.17, 0.45, zh], [lt - 0.06, deckY + 0.8, zh], [lt + 0.02, deckY + 0.86, zh], [lt + 0.06, deckY + 0.02, zh]], 0.016, COL.metal, { seg: 6, gloss: GLOSS.metal });
  }
  for (let k = 1; k <= 5; k++) {
    const t = k / 6;
    const x = lb + (lt - lb) * t;
    b.tube(x, deckY * t, U.z - lz, x, deckY * t, U.z + lz, 0.016, COL.metal, { seg: 6, gloss: GLOSS.metal });
  }
  // sunshade: two masts from the back of the deck, a fabric canopy on them
  const cy = U.seatY + 1.45;
  for (const z of [z0 + 0.04, z1 - 0.04]) {
    b.tube(x0 + 0.03, deckY, z, x0 + 0.03, cy, z, 0.022, COL.frame, { gloss: GLOSS.coated });
    // a stay from the mast to the canopy's front
    b.tube(x0 + 0.03, cy - 0.45, z, x1 - 0.1, cy - 0.03, z, 0.012, COL.frame, { seg: 6, gloss: GLOSS.coated });
  }
  canopy(b, x0 - 0.18, x1 + 0.2, cy, z0 - 0.17, z1 + 0.17, { rise: 0.08, drop: 0.12, valance: 0.14 });
}

// ------------------------------------------------------------------ benches

export function addBench(b, bench) {
  const { x, z, length: L } = bench;
  const ao = { aoBottom: 0.3, aoHeight: 0.45 };
  const zA = z - L / 2;
  const zB = z + L / 2;
  // frame: end and middle trestles (front leg, a rear leg that carries the
  // back, a foot rail), long rails under the seat; armrests at the ends
  const fx = x + 0.19;
  const rx = x - 0.25; // rear legs lean back behind the back cushion
  const rxAt = (y) => rx - 0.08 * (y / 0.98);
  for (const dz of [-L / 2 + 0.05, 0, L / 2 - 0.05]) {
    const zz = z + dz;
    b.tube(fx, 0.01, zz, fx, 0.42, zz, 0.018, COL.frame, { ...ao, gloss: GLOSS.coated });
    b.tube(rx, 0.01, zz, rxAt(0.98), 0.98, zz, 0.018, COL.frame, { ...ao, gloss: GLOSS.coated });
    b.tube(fx, 0.08, zz, rxAt(0.08), 0.08, zz, 0.012, COL.frame, { seg: 6, gloss: GLOSS.coated });
    if (dz !== 0) {
      b.tube(fx, 0.42, zz, fx, 0.66, zz, 0.016, COL.frame, { seg: 6, gloss: GLOSS.coated });
      b.roundBox(x - 0.01, 0.67, zz, 0.46, 0.04, 0.065, 0.018, COL.seat, { gloss: GLOSS.vinyl });
    }
  }
  b.tube(fx, 0.4, zA + 0.05, fx, 0.4, zB - 0.05, 0.015, COL.frame, { seg: 6, gloss: GLOSS.coated });
  b.tube(rxAt(0.4), 0.4, zA + 0.05, rxAt(0.4), 0.4, zB - 0.05, 0.015, COL.frame, { seg: 6, gloss: GLOSS.coated });
  // padded seat and reclined padded back (the accent colour)
  b.roundBox(x - 0.005, 0.46, z, 0.46, 0.075, L - 0.14, 0.03, ACC.upholstery, { ...acc, gloss: GLOSS.vinyl });
  const th = 0.13; // recline (rad)
  const bc = { x: x - 0.235, y: 0.76 };
  b.roundBox(bc.x, bc.y, z, 0.07, 0.44, L - 0.14, 0.03, ACC.upholstery, { ...acc, rotZ: th, gloss: GLOSS.vinyl });
  // logotype on the backrest's front face, in its plane
  {
    const nx = Math.cos(th);
    const ny = Math.sin(th);
    const ux = -Math.sin(th);
    const uy = Math.cos(th);
    const cx = bc.x + nx * 0.037;
    const cyy = bc.y + ny * 0.037;
    // (polish pass 2) the far bench carries the water partner's board, the near one the event's
    const sp = z < 0 ? REGION[SPONSORS[1].region] : null;
    const asp = sp ? sp.w / sp.h : 6.4;
    const lw = Math.min(L * 0.8, 0.29 * asp);
    const lh = lw / asp;
    const P = (along, up) => V3(cx + ux * up, cyy + uy * up, z + along);
    b.quad(P(lw / 2, -lh / 2), P(-lw / 2, -lh / 2), P(-lw / 2, lh / 2), P(lw / 2, lh / 2), 0xffffff, null, { uvRect: uvRect(sp || REGION.word, 2) });
  }
  // folded towels on the seat (one white, one in the event colour)
  b.roundBox(x + 0.02, 0.52, z - 0.38, 0.3, 0.045, 0.36, 0.018, COL.towel);
  b.roundBox(x + 0.02, 0.52, z + 0.4, 0.3, 0.045, 0.36, 0.018, COL.towel2);
  if (b.lod !== 'low') {
    // (polish pass 2) the player's racket bag on the ground by the bench: a long soft body, a coloured
    // panel, the straps, two racket grips out of the end; and a kit bag under the seat
    const bz = zA + 0.42;
    const bx = x + 0.44;
    const [c0, c1] = z < 0 ? [0x23262b, 0xd8452f] : [0xe9e6de, 0x2a62a8];
    b.roundBox(bx, 0.17, bz, 0.3, 0.32, 0.8, 0.09, c0, { ...ao, gloss: GLOSS.vinyl });
    b.roundBox(bx + 0.025, 0.2, bz + 0.02, 0.29, 0.13, 0.62, 0.05, c1, { gloss: GLOSS.vinyl });
    for (const dz of [-0.2, 0.16]) b.polyTube([[bx - 0.1, 0.33, bz + dz], [bx - 0.02, 0.42, bz + dz + 0.03], [bx + 0.07, 0.42, bz + dz + 0.05], [bx + 0.12, 0.32, bz + dz + 0.06]], 0.012, 0x2a2c30, { seg: 5 });
    for (const [dx, dy] of [[-0.05, 0.02], [0.06, -0.01]]) b.tube(bx + dx, 0.24 + dy, bz - 0.36, bx + dx, 0.27 + dy, bz - 0.6, 0.017, 0xf0efea, { seg: 6, caps: true });
    b.roundBox(x - 0.02, 0.13, z + 0.32, 0.32, 0.25, 0.46, 0.08, 0x3a4350, { ...ao, gloss: GLOSS.vinyl });
  }
  // sunshade: two posts behind, a stay each to the canopy's front
  const py = 2.12;
  for (const zz of [zA - 0.12, zB + 0.12]) {
    b.tube(x - 0.36, 0, zz, x - 0.36, py, zz, 0.022, COL.frame, { ...ao, gloss: GLOSS.coated });
    b.box(x - 0.36, 0.01, zz, 0.16, 0.02, 0.16, COL.frame, { skip: [3], gloss: GLOSS.coated });
    b.tube(x - 0.36, py - 0.5, zz, x + 0.25, py - 0.06, zz, 0.012, COL.frame, { seg: 6, gloss: GLOSS.coated });
  }
  canopy(b, x - 0.48, x + 0.5, py, zA - 0.2, zB + 0.2, { rise: 0.06, drop: 0.1, valance: 0.13 });
  // drinks cooler: rounded body with the emblem, a lid in the event colour,
  // a carry handle, and bottles on top
  const cz = zB + 0.42;
  const cx = x + 0.05;
  b.roundBox(cx, 0.205, cz, 0.4, 0.39, 0.34, 0.04, COL.cooler, { ...ao, gloss: GLOSS.plastic });
  b.roundBox(cx, 0.425, cz, 0.43, 0.06, 0.37, 0.025, ACC.panel, { ...acc, gloss: GLOSS.plastic });
  b.quad(V3(cx + 0.2015, 0.08, cz + 0.11), V3(cx + 0.2015, 0.08, cz - 0.11), V3(cx + 0.2015, 0.3, cz - 0.11), V3(cx + 0.2015, 0.3, cz + 0.11), 0xffffff, null, { uvRect: uvRect(REGION.emblem, 4) });
  b.polyTube([[cx - 0.08, 0.455, cz - 0.15], [cx - 0.08, 0.49, cz - 0.11], [cx - 0.08, 0.49, cz + 0.11], [cx - 0.08, 0.455, cz + 0.15]], 0.009, COL.rubber, { seg: 5 });
  if (b.lod !== 'low') {
    const bottles = [[0.07, -0.1, 0x9cc4dd], [0.08, 0.0, 0xf08a24], [0.02, 0.1, 0x9cc4dd]];
    for (const [dx, dz, c] of bottles) {
      b.tube(cx + dx, 0.455, cz + dz, cx + dx, 0.66, cz + dz, 0.032, c, { seg: 8, caps: true, gloss: GLOSS.glossy });
      b.tube(cx + dx, 0.66, cz + dz, cx + dx, 0.69, cz + dz, 0.016, 0xf4f4f0, { seg: 6, caps: true });
    }
  }
  // a bin behind the cooler
  b.tube(cx - 0.02, 0, cz + 0.42, cx - 0.02, 0.46, cz + 0.42, 0.13, 0x50565c, { seg: 10, caps: true, ...ao, gloss: GLOSS.plastic });
  b.tube(cx - 0.02, 0.44, cz + 0.42, cx - 0.02, 0.47, cz + 0.42, 0.14, 0x3a3f44, { seg: 10, caps: true, gloss: GLOSS.plastic });
  // towel rack at the other end: two uprights on feet, a top bar, towels
  // hung over it (white, and one in the event colour)
  const tz = zA - 0.42;
  const tx = x + 0.02;
  for (const s of [-1, 1]) {
    const zz = tz + s * 0.24;
    b.tube(tx, 0, zz, tx, 0.95, zz, 0.014, COL.metal, { seg: 6, gloss: GLOSS.metal });
    b.tube(tx - 0.16, 0.015, zz, tx + 0.16, 0.015, zz, 0.014, COL.metal, { seg: 6, gloss: GLOSS.metal });
  }
  b.tube(tx, 0.95, tz - 0.27, tx, 0.95, tz + 0.27, 0.014, COL.metal, { seg: 6, gloss: GLOSS.metal });
  for (const [dz, c] of [[-0.11, COL.towel], [0.11, COL.towel2]]) {
    b.box(tx + 0.025, 0.7, tz + dz, 0.014, 0.5, 0.2, c, { rotZ: -0.06, skip: [3] });
    b.box(tx - 0.025, 0.74, tz + dz, 0.014, 0.42, 0.2, c, { rotZ: 0.06, skip: [3] });
    b.roundBox(tx, 0.958, tz + dz, 0.06, 0.018, 0.2, 0.008, c);
  }
}

// -------------------------------------------------------------- line chairs

export function addLineChair(b, c) {
  const s = Math.sin(c.yaw);
  const co = Math.cos(c.yaw);
  const at = (lx, lz) => [c.x + lx * co + lz * s, c.z - lx * s + lz * co];
  const ao = { aoBottom: 0.3, aoHeight: 0.45 };
  for (const [lx, lz] of [[-0.19, 0.17], [0.19, 0.17]]) {
    const [x, z] = at(lx, lz);
    b.tube(x, 0, z, x, 0.44, z, 0.013, COL.metal, { ...ao, seg: 6, gloss: GLOSS.metal });
  }
  // back legs run on up as the back's uprights, leaning back a little
  for (const lx of [-0.19, 0.19]) {
    const [xa, za] = at(lx, -0.17);
    const [xb, zb] = at(lx, -0.23);
    b.tube(xa, 0, za, xb, 0.9, zb, 0.013, COL.metal, { ...ao, seg: 6, gloss: GLOSS.metal });
  }
  const [sx, sz] = at(0, 0);
  b.roundBox(sx, 0.465, sz, 0.44, 0.045, 0.42, 0.018, ACC.upholstery, { rotY: c.yaw, ...acc, gloss: GLOSS.vinyl });
  const [bx, bz] = at(0, -0.215);
  b.roundBox(bx, 0.76, bz, 0.42, 0.24, 0.035, 0.015, ACC.upholstery, { rotY: c.yaw, rotX: -0.1, ...acc, gloss: GLOSS.vinyl });
}

// ------------------------------------------------ baked ground shadows (court.js)

// Solid parts as world boxes [x0, x1, z0, z1, h0, h1, sunVisibility] for the
// court's cast shadows, and contact patches [x, z, rx, rz, occlusion] for
// the darkening right under them (it takes some of the sun too).
function benchParts(bn) {
  const zA = bn.z - bn.length / 2;
  const zB = bn.z + bn.length / 2;
  const x = bn.x;
  const cz = zB + 0.42;
  const tz = zA - 0.42;
  return {
    boxes: [
      [x - 0.24, x + 0.22, zA + 0.07, zB - 0.07, 0.42, 0.5, 0.3], // seat
      [x - 0.3, x - 0.2, zA + 0.07, zB - 0.07, 0.55, 0.98, 0.35], // back
      [x - 0.48, x + 0.5, zA - 0.2, zB + 0.2, 2.0, 2.15, 0.4], // canopy
      [x - 0.15, x + 0.26, cz - 0.18, cz + 0.18, 0.0, 0.46, 0.25], // cooler
      [x - 0.15, x + 0.11, cz + 0.29, cz + 0.55, 0.0, 0.47, 0.3], // bin
      [x - 0.02, x + 0.06, tz - 0.22, tz + 0.22, 0.45, 0.96, 0.45], // towels on the rack
      [x + 0.3, x + 0.58, zA + 0.04, zA + 0.8, 0, 0.32, 0.3], // the racket bag
    ],
    contact: [
      [x - 0.02, bn.z, 0.3, bn.length / 2 + 0.05, 0.62],
      [x + 0.44, zA + 0.42, 0.2, 0.44, 0.45], // the racket bag
      [x + 0.05, cz, 0.24, 0.21, 0.45],
      [x - 0.02, cz + 0.42, 0.16, 0.16, 0.45],
      [x + 0.02, tz, 0.12, 0.28, 0.7],
    ],
  };
}

export function furnitureShadows() {
  const U = UMPIRE;
  const x0 = U.x - U.width / 2;
  const x1 = U.x + U.width / 2;
  const z0 = U.z - U.depth / 2;
  const z1 = U.z + U.depth / 2;
  const boxes = [];
  const contact = [];
  for (const [x, z] of [[x0 + 0.03, z0 + 0.03], [x1 - 0.03, z0 + 0.03], [x0 + 0.03, z1 - 0.03], [x1 - 0.03, z1 - 0.03]]) boxes.push([x - 0.03, x + 0.03, z - 0.03, z + 0.03, 0, 1.47, 0.25]);
  boxes.push([x0, x1 + 0.05, z0 - 0.03, z1 + 0.03, 0.6, 1.72, 0.25]); // skirt + deck
  boxes.push([x0 - 0.02, x0 + 0.14, z0 + 0.04, z1 - 0.04, U.seatY, U.seatY + 0.9, 0.2]); // back + umpire
  boxes.push([x0 - 0.18, x1 + 0.2, z0 - 0.17, z1 + 0.17, U.seatY + 1.3, U.seatY + 1.45, 0.25]); // canopy
  boxes.push([x0 - 0.58, x0, U.z - 0.24, U.z + 0.24, 0.3, 1.0, 0.7]); // ladder (open: rungs)
  contact.push([U.x, U.z, U.width / 2 + 0.12, U.depth / 2 + 0.12, 0.6]);
  contact.push([x0 - 0.3, U.z, 0.3, 0.27, 0.85]);
  for (const bn of BENCHES) {
    const p = benchParts(bn);
    boxes.push(...p.boxes);
    contact.push(...p.contact);
  }
  for (const lc of LINE_CHAIRS) {
    boxes.push([lc.x - 0.22, lc.x + 0.22, lc.z - 0.22, lc.z + 0.22, 0.42, 0.5, 0.4]);
    boxes.push([lc.x - 0.2, lc.x + 0.2, lc.z - 0.2, lc.z + 0.2, 0.5, 0.95, 0.5]);
    contact.push([lc.x, lc.z, 0.26, 0.26, 0.7]);
  }
  return { boxes, contact };
}
