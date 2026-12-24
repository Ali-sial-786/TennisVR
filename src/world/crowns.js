// What stands over the stands, and what is seen beyond them, per surface (sixth audit: the three courts were
// one stadium in three colours). The right and the near side have a roof on all three, its edge in the same
// place: it is the edge of the shade on the court (sunlight.js).
//   hard   a city's arena: the cantilevered roof with its banner and truss all round, a skyline in the haze
//   clay   an open terrace on the left and beyond the far baseline: a balustrade with people and parasols,
//          plane trees and cypresses, a hillside town; the floodlights hang on a slim rail; striped awnings
//          over the other two sides
//   grass  a club: a low pitched roof over ivy and white windows, gables, a clock turret, old trees
//          behind it, a spire and a line of woods far off
// One of them exists at a time: world.js writes it into the end of the venue's own buffers when the surface
// changes (one draw, one program; tests and tools: createStadium().crown). K: stadium.js's own tools.
import * as THREE from 'three';
import { ROOF, STAND_TOP, roofY } from './layout.js';
import { SIDES } from './sunlight.js';
import { REGION, uvSub } from './branding.js';
import { makeRng } from './textures.js';

export const CROWNS = Object.freeze(['hard', 'clay', 'grass']);
export const crownOf = (surface) => (CROWNS.includes(surface) ? surface : 'hard');

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const C = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
const FLAT = { sun: 1 };

// ---- trees: the half of each clump that faces the court, in the atlas's leaves
const NU = 9;
const NV = 5;
function clump(b, x, y, z, r, ry, yaw, col, rng, o = {}) {
  const v0 = b.vertexCount;
  const co = Math.cos(yaw);
  const si = Math.sin(yaw);
  const pts = [];
  const u0 = rng() * 0.45;
  const f0 = rng() * 0.3;
  for (let j = 0; j < NV; j++)
    for (let i = 0; i < NU; i++) {
      const a = (-1 + (2 * i) / (NU - 1)) * 1.75;
      const e = -0.6 + (j / (NV - 1)) * (Math.PI / 2 + 0.6);
      const top = j === NV - 1;
      const k = top ? 0.98 : 0.88 + 0.24 * rng();
      const n = V3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
      pts.push([n, k]);
      const wx = n.x * co + n.z * si;
      const wz = -n.x * si + n.z * co;
      // (dark below and in the hollows between the clumps, the crown in the light)
      const s = (0.5 + 0.62 * THREE.MathUtils.smoothstep(n.y, -0.7, 0.85)) * (0.82 + 1.5 * (k - 0.88));
      const uv = uvSub(REGION.leaves, u0 + (0.5 * i) / (NU - 1), f0 + 0.65 * (1 - j / (NV - 1)), 1, 1);
      b._push(x + wx * r * k, y + n.y * ry * k, z + wz * r * k, wx, n.y, wz, col.r * s, col.g * s, col.b * s, uv[0], uv[3], o.sun ?? 1, null);
    }
  for (let j = 0; j < NV - 1; j++)
    for (let i = 0; i < NU - 1; i++) {
      const a = v0 + j * NU + i;
      b.idx.push(a, a + 1, a + NU + 1);
      if (j < NV - 2) b.idx.push(a, a + NU + 1, a + NU);
    }
}
// a broad tree: clumps round a crown; low: one
function tree(b, p, yaw, r, col, rng, haze = 0, air = 0xb9cbd8) {
  const c = mix(col, air, haze);
  if (b.lod === 'low') return clump(b, p.x, p.y, p.z, r, r * 0.95, yaw, c, rng);
  const co = Math.cos(yaw);
  const si = Math.sin(yaw);
  const at = (lx, ly, lz) => [p.x + (lx * co + lz * si) * r, p.y + ly * r, p.z + (-lx * si + lz * co) * r];
  clump(b, ...at(0, 0.28, -0.1), r * 0.74, r * 0.72, yaw, c, rng);
  clump(b, ...at(-0.5, -0.16, 0.12), r * 0.6, r * 0.55, yaw, c, rng);
  clump(b, ...at(0.52, -0.1, 0.05), r * 0.62, r * 0.58, yaw, c, rng);
}
// a cypress: a tall narrow flame
const cypress = (b, p, yaw, h, col, rng) => clump(b, p.x, p.y + h * 0.42, p.z, h * 0.15, h * 0.58, yaw, C(col), rng);

// a prism with a pitched roof: a house, a turret (its front along +z of yaw, its two sides, the roof)
function house(b, x, y, z, w, d, h, rise, yaw, wall, roof, o = FLAT) {
  const co = Math.cos(yaw);
  const si = Math.sin(yaw);
  const at = (lx, ly, lz) => V3(x + lx * co + lz * si, y + ly, z - lx * si + lz * co);
  const [w2, d2] = [w / 2, d / 2];
  const dim = C(wall, 0.78);
  b.quad(at(-w2, 0, d2), at(w2, 0, d2), at(w2, h, d2), at(-w2, h, d2), wall, null, o);
  b.quad(at(w2, 0, d2), at(w2, 0, -d2), at(w2, h, -d2), at(w2, h, d2), wall, null, o);
  b.quad(at(-w2, 0, -d2), at(-w2, 0, d2), at(-w2, h, d2), at(-w2, h, -d2), dim, null, o);
  const e = 0.12 * w;
  b.quad(at(-w2 - e, h - 0.05, d2 + e), at(w2 + e, h - 0.05, d2 + e), at(w2, h + rise, 0), at(-w2, h + rise, 0), roof, null, o);
}

// ---- beyond the ground
// The haze between: what is far off goes to the horizon's colour, the more the farther (baked: the shader's own
// haze ends at 13 %), and pales toward its foot.
const AIR = 0xb7cadd;
function towers(b) {
  const rng = makeRng(612);
  if (b.lod === 'low') return;
  // three layers, the far one first: palest, widest apart, plain
  for (const [r0, r1, n, haze, hMin, hMax, wMin, wMax] of [[184, 196, 32, 0.84, 54, 78, 6, 14], [156, 170, 23, 0.7, 42, 64, 5, 11], [124, 142, 13, 0.52, 30, 49, 5, 10]]) {
    for (let i = 0; i < n; i++) {
      const az = -1.16 + (2.14 * (i + 0.15 + 0.7 * rng())) / n;
      const r = r0 + (r1 - r0) * rng();
      const edge = Math.min(1, Math.min(az + 1.3, 1.15 - az) / 0.45);
      const t = rng();
      const h = hMin + (hMax - hMin) * (0.25 * rng() + 0.75 * t * t) * edge;
      const w = wMin + (wMax - wMin) * rng() * (1.15 - 0.55 * t);
      const d = w * (0.7 + 0.5 * rng());
      const x = Math.sin(az) * r;
      const z = -Math.cos(az) * r;
      const yaw = -az - 0.42 + (rng() - 0.5) * 0.5;
      const co = Math.cos(yaw);
      const si = Math.sin(yaw);
      const at = (lx, y, lz) => V3(x + lx * co + lz * si, y, z - lx * si + lz * co);
      const kind = Math.floor(rng() * 4); // which front (REGION.city: glass, stone, concrete bands, piers)
      const base = [0x8fa9c4, 0xc4b49e, 0xb3b6b8, 0xa99a92][kind];
      const front = mix(base, AIR, haze);
      const sunny = mix(C(base, 1.22), AIR, haze * 0.85).multiply(new THREE.Color(1.08, 1, 0.9));
      const shady = mix(C(base, 0.72), AIR, haze);
      const foot = (c) => mix(c, 0xc6d5e2, 0.55);
      // the windows, 1.55 x 3.4 m each at the atlas's 16 x 20 px: only so many of the region's as the wall has
      const win = (fw, y0, y1, k) => {
        const u = Math.min(1, fw / 12.4);
        const v = Math.min(1, (y1 - y0) / 27);
        const o = rng() * (1 - u);
        return { sun: 1, uvRect: uvSub(REGION.city, (k + o) / 4, 0, (k + o + u) / 4, v) };
      };
      const block = (bw, bd, y0, y1) => {
        // (in storeys of the texture: a tall front is two or three rects)
        for (let y = y1; y > y0 + 0.01; y -= 27) {
          const a = Math.max(y0, y - 27);
          if (y < 14) break; // (behind the stands)
          const g = (c) => mix(foot(c), c, THREE.MathUtils.smoothstep(a, 14, 40));
          const gt = (c) => mix(foot(c), c, THREE.MathUtils.smoothstep(y, 14, 40));
          b.quad(at(-bw / 2, a, bd / 2), at(bw / 2, a, bd / 2), at(bw / 2, y, bd / 2), at(-bw / 2, y, bd / 2), g(front), gt(front), win(bw, a, y, kind));
          b.quad(at(bw / 2, a, bd / 2), at(bw / 2, a, -bd / 2), at(bw / 2, y, -bd / 2), at(bw / 2, y, bd / 2), g(sunny), gt(sunny), win(bd, a, y, kind));
          b.quad(at(-bw / 2, a, -bd / 2), at(-bw / 2, a, bd / 2), at(-bw / 2, y, bd / 2), at(-bw / 2, y, -bd / 2), g(shady), gt(shady), win(bd, a, y, kind));
        }
      };
      const cap = (lx, bw, bd, y, hh, lean) => {
        const [hw, hd, tw, td] = [bw / 2, bd / 2, (bw / 2) * (1 - lean), (bd / 2) * (1 - lean)];
        b.quad(at(lx - hw, y, hd), at(lx + hw, y, hd), at(lx + tw, y + hh, td), at(lx - tw, y + hh, td), front, null, FLAT);
        b.quad(at(lx + hw, y, hd), at(lx + hw, y, -hd), at(lx + tw, y + hh, -td), at(lx + tw, y + hh, td), sunny, null, FLAT);
        b.quad(at(lx - hw, y, -hd), at(lx - hw, y, hd), at(lx - tw, y + hh, td), at(lx - tw, y + hh, -td), shady, null, FLAT);
      };
      const top = Math.floor(rng() * 6);
      if (top <= 1 && h > 36) {
        // set back in one or two steps, a crown, sometimes a mast
        const y1 = h * (0.62 + 0.16 * rng());
        const y2 = y1 + (h - y1) * 0.62;
        block(w, d, 0, y1);
        block(w * 0.74, d * 0.74, y1, y2);
        block(w * 0.5, d * 0.5, y2, h);
        if (top === 0) cap(0, w * 0.5, d * 0.5, h, w * 0.5, 0.92);
        if (t > 0.6) b.beam(x, h, z, x, h + 7, z, 0.22, front, FLAT);
      } else {
        block(w, d, 0, h);
        if (top === 2) cap(0, w, d, h, 1.5 + w * 0.3, 0.45 + 0.5 * rng());
        else if (top === 3) cap(-w * 0.18, w * 0.38, d * 0.5, h, 1.8, 0), cap(w * 0.24, w * 0.22, d * 0.4, h, 1, 0);
        else if (top === 4) cap(0, w * 0.8, d * 0.8, h, 1.6, 0.05);
        else cap(w * 0.12, w * 0.5, d * 0.55, h, 1.1, 0);
      }
      // people are in: a lit window here and there at night (the lamps' level, faint by day)
      if (haze < 0.7)
        for (let q = 0; q < (haze < 0.5 ? 9 : 4); q++) {
          const y = 24 + rng() * Math.max(0.5, h * 0.95 - 25);
          if (y > h * 0.6 && top <= 1) continue;
          if (y > h - 1.6) continue;
          const lx = (rng() - 0.5) * (w - 1.8);
          const c = C([0x6b5636, 0x5e4d34, 0x4c4f52, 0x705a3c][Math.floor(rng() * 4)], (0.35 + 0.9 * rng() * rng()) * (1 - haze * 0.6));
          b.quad(at(lx - 0.45, y, d / 2 + 0.15), at(lx + 0.45, y, d / 2 + 0.15), at(lx + 0.45, y + 0.8, d / 2 + 0.15), at(lx - 0.45, y + 0.8, d / 2 + 0.15), c, null, { sun: 2.02 });
        }
    }
  }
}

// A long hill or wood on the horizon: r m out, its outline by two sines, from its foot up in the haze.
function ridge(b, r, h0, h1, col, seed, az0 = -1.5, az1 = 1.25, uv = null) {
  const n = 26;
  const rng = makeRng(seed);
  const ph = [rng() * 6, rng() * 6, rng() * 6];
  const H = (a) => h0 + (h1 - h0) * (0.5 + 0.26 * Math.sin(a * 2.3 + ph[0]) + 0.16 * Math.sin(a * 5.1 + ph[1]) + 0.08 * Math.sin(a * 13 + ph[2]));
  const foot = mix(col, 0xc6d5e2, 0.4);
  for (let i = 0; i < n; i++) {
    const [a, c] = [az0 + ((az1 - az0) * i) / n, az0 + ((az1 - az0) * (i + 1)) / n];
    const at = (q, y) => V3(Math.sin(q) * r, y, -Math.cos(q) * r);
    b.quad(at(a, 8), at(c, 8), at(c, H(c)), at(a, H(a)), foot, col, uv ? { sun: 1, uvRect: uvSub(REGION.leaves, 0.02, 0.1, 0.98, 0.9) } : FLAT);
  }
  return H;
}

function town(b) {
  if (b.lod === 'low') return;
  ridge(b, 192, 50, 68, mix(0x7089a0, AIR, 0.5), 21);
  const H = ridge(b, 160, 42, 58, mix(0x3f5a2c, AIR, 0.16), 9);
  const rng = makeRng(77);
  for (let i = 0; i < 54; i++) {
    const az = -1.3 + (2.3 * (i + rng())) / 54;
    const r = 148 - 22 * rng();
    const y = (H(az) * (0.62 + 0.27 * rng()) - 3) * (0.88 + 0.12 * (r / 160));
    const w = 5 + 5 * rng();
    const k = 0.1 + 0.1 * rng();
    const wall = mix([0xcdb994, 0xc9a97c, 0xb98f63, 0xd6c8ac][Math.floor(rng() * 4)], AIR, k);
    house(b, Math.sin(az) * r, y, -Math.cos(az) * r, w, w * 0.8, 3 + 3.5 * rng(), 1.6 + rng(), -az - 0.35 + rng() * 0.7, wall, mix([0x8a3a16, 0x7a3212, 0x964a20][Math.floor(rng() * 3)], AIR, k));
    if (i % 3 === 0) cypress(b, V3(Math.sin(az + 0.035) * r, y - 1, -Math.cos(az + 0.035) * r), -az, 8 + 4 * rng(), mix(0x44603f, AIR, 0.35), rng);
  }
  // the church, its bell tower
  const [x, z] = [Math.sin(-0.2) * 140, -Math.cos(-0.2) * 140];
  const wall = mix(0xeadcc4, AIR, 0.3);
  const roof = mix(0x8a3a16, AIR, 0.14);
  house(b, x, 32, z, 9, 9, 8, 3, 0.1, wall, roof);
  house(b, x + 6.5, 32, z + 1, 3.6, 3.6, 17, 3.4, 0.1, wall, roof);
}

function woods(b) {
  if (b.lod === 'low') return;
  ridge(b, 190, 46, 62, mix(0x6d8a94, AIR, 0.66), 5);
  ridge(b, 150, 32, 42, mix(0x4f7048, AIR, 0.42), 31, -1.5, 1.25, true);
  // a village church's spire over it
  const [x, z] = [Math.sin(0.33) * 138, -Math.cos(0.33) * 138];
  const stone = mix(0xb9b0a0, AIR, 0.34);
  house(b, x, 24, z, 5, 5, 16, 0.4, -0.7, stone, stone);
  const at = (lx, y, lz) => V3(x + lx, y, z + lz);
  const slate = mix(0x59666e, AIR, 0.34);
  b.quad(at(-2.7, 40, 1.6), at(1.6, 40, 2.7), at(0.05, 56, 0), at(-0.05, 56, 0), slate, null, FLAT);
  b.quad(at(1.6, 40, 2.7), at(2.7, 40, -1.6), at(0.05, 56, 0), at(0.05, 56, 0.05), C(slate, 1.2), null, FLAT);
}

// ---- the tops of the stands
const yAt = (K, s, along, d) => {
  const p = K.P(s, along, d, 0);
  return roofY(p.x, p.z);
};

// The clay's terrace.
function terrace(b, s, si, K) {
  const { P } = K;
  const rng = makeRng(900 + si);
  const dB = ROOF.outer;
  const dC = ROOF.inner;
  const e = s.H + dB;
  const far = si === 3;
  const f = far ? 0.5 : 1; // (a lob at the far end is seen against it: its stone stays in the shade, green with age)
  const stone = (hex, k) => (far ? mix(hex, 0x22301f, 0.62).multiplyScalar(0.42 * k) : C(hex, k));
  const yaw = Math.atan2(-s.n[0], -s.n[1]);
  const q = (a0, a1, d, y0, y1, c0, c1, o = FLAT) => b.quad(P(s, a0, d, y0), P(s, a1, d, y0), P(s, a1, d, y1), P(s, a0, d, y1), c0, c1, o);
  const n = b.lod === 'low' ? 4 : 10;
  const yT = STAND_TOP + 1.15;
  for (let i = 0; i < n; i++) {
    const a0 = -e + (2 * e * i) / n;
    const a1 = -e + (2 * e * (i + 1)) / n;
    q(a0, a1, dB, STAND_TOP, yT, stone(0x9a8a70, 1), stone(0xc9b798, 1));
    // the coping, and a pier at each joint
    q(a0, a1, dB - 0.06, yT, yT + 0.12, stone(0xe0d2b6, 1.4), null);
    if (b.lod !== 'low') {
      const p = P(s, a0, dB - 0.05, STAND_TOP + 0.72);
      b.box(p.x, p.y, p.z, 0.42, 1.44, 0.3, stone(0xd6c6a8, 1.1), { rotY: K.alongRot(s), skip: [3, 5], sun: 1 });
    }
    // the clipped hedge behind it: the dark the ball is seen against
    q(a0, a1, dB + 1.6, yT - 0.4, yT + (far ? 1.1 : 0.55), C(0x24381f, 0.75), C(0x3a5a2c, 0.95), { sun: far ? 0.45 : 1, uvRect: uvSub(REGION.leaves, 0.02, 0.05, 0.98, 0.45) });
  }
  if (b.lod !== 'low') {
    // parasols on the terrace: eight-sided, in the event's green and the clay's red, and people under them
    const m = far ? 7 : 9;
    for (let i = 0; i < m; i++) {
      const a = -e * 0.86 + ((2 * e * 0.86) / (m - 1)) * i + (rng() - 0.5) * 1.2;
      const c = P(s, a, dB + 0.75, STAND_TOP + 3.0 + rng() * 0.25);
      const col = i % 3 === 1 ? 0xb9553a : i % 3 === 2 ? 0xd9c7a2 : 0x2f6b4e;
      const R = 1.55;
      for (let k = 0; k < 8; k++) {
        const t0 = (k / 8) * Math.PI * 2;
        const t1 = ((k + 1) / 8) * Math.PI * 2;
        const at = (t) => V3(c.x + Math.cos(t) * R, c.y - 0.55, c.z + Math.sin(t) * R);
        const [u, w] = [at(t1), at(t0)];
        const k1 = (k % 2 ? 0.86 : 1.05) * (far ? 0.72 : 1);
        b.quad(u, w, V3(c.x, c.y, c.z), V3(c.x, c.y, c.z), C(col, k1), C(col, k1 * 1.08), { sun: far ? 0.6 : 1 });
        // (seen from below too: the light through the cloth)
        b.quad(w, u, V3(c.x, c.y - 0.03, c.z), V3(c.x, c.y - 0.03, c.z), C(col, 0.62), C(col, 0.5), { sun: far ? 0.5 : 0.9 });
        // the valance
        const low = (v) => V3(v.x, v.y - 0.2, v.z);
        const cx = (u.x + w.x) / 2 - c.x;
        const cz = (u.z + w.z) / 2 - c.z;
        if (cx * -s.n[0] + cz * -s.n[1] > 0) b.quad(low(u), low(w), w, u, C(col, k1 * 0.72), null, { sun: 0.7 });
      }
      b.beam(c.x, STAND_TOP + 0.6, c.z, c.x, c.y - 0.1, c.z, 0.06, 0xe9e2d2, { sun: 1 });
    }
    // (sixth audit, night) a festoon from parasol to parasol: not at the far end, where a warm dot is a ball
    if (!far) festoon(b, s, K, -e * 0.86, e * 0.86, m - 1, dB + 0.35, () => STAND_TOP + 2.75);
    const people = far ? 12 : 16;
    for (let i = 0; i < people; i++) K.onlooker(b, s, -e * 0.9 + 1.8 * e * rng(), dB + 0.25, STAND_TOP + 0.05, rng, f);
    // the lamps' rail: masts leaning in from the balustrade, a slim beam between their heads
    const span = s.H + dC;
    let prev = null;
    const posts = Math.round(span / 3);
    for (let k = 0; k <= posts; k++) {
      const a = -span + (2 * span * k) / posts;
      const h = P(s, a, dC - 0.1, yAt(K, s, a, dC) + 0.04);
      if (k > 0 && k < posts && k % 2 === 1) {
        const r = P(s, a * 1.02, dB - 0.1, yT);
        const knee = P(s, a * 1.02, dB - 0.35, h.y - 0.1);
        b.beam(r.x, r.y, r.z, knee.x, knee.y, knee.z, 0.13, 0xcfcabd, { sun: 1 });
        b.beam(knee.x, knee.y, knee.z, h.x, h.y, h.z, 0.09, 0xcfcabd, { sun: 1 });
      }
      if (prev) b.beam(prev.x, prev.y, prev.z, h.x, h.y, h.z, 0.1, 0xc2beb2, { sun: 1 });
      prev = h;
    }
    const flags = far ? 3 : 4;
    for (let k = 0; k < flags; k++) {
      const a = -e * 0.8 + ((k + 0.5) / flags) * 1.6 * e;
      const p = P(s, a, dB + 0.05, yT);
      b.beam(p.x, p.y, p.z, p.x, p.y + 5, p.z, 0.07, 0xd8d8d4, { sun: 1 });
      K.addFlag(b, V3(p.x, p.y + 3.6, p.z), k + si, rng() * 6.283);
    }
  }
  // the trees behind: planes in leaf, cypresses between
  const trees = b.lod === 'low' ? 5 : far ? 11 : 13;
  for (let i = 0; i < trees; i++) {
    const a = -e * 1.05 + (2.1 * e * (i + 0.2 + 0.6 * rng())) / trees;
    if (far && (Math.abs(a + e * 0.42) < 2.6 || Math.abs(a - e * 0.3) < 3.4)) continue; // (the town between them)
    const d = dB + 5 + 6 * rng();
    const r = 2.9 + 1.9 * rng();
    const p = P(s, a, d, STAND_TOP + 1.9 + r * 0.5 + rng() * 1.6);
    if (i % 4 === 2) cypress(b, V3(p.x, STAND_TOP - 1, p.z), yaw, 10.5 + 3 * rng(), 0x3f6a3a, rng);
    else tree(b, p, yaw, r, rng() < 0.5 ? 0x6f9a48 : 0x5d8a42, rng);
  }
}

// Warm bulbs (at the lamps' level: pale beads by day) on a string that sags between its `spans` hooks.
function festoon(b, s, K, a0, a1, spans, d, y) {
  const per = 7;
  const yaw = Math.atan2(-s.n[0], -s.n[1]);
  const [w, col] = [0.055, C(0x9c7440)];
  const [cx, cz] = [Math.cos(yaw) * w, -Math.sin(yaw) * w];
  for (let i = 0; i < spans * per; i++) {
    const u = (i % per) / per;
    const a = a0 + ((a1 - a0) * i) / (spans * per);
    const p = K.P(s, a, d, y(a) - 0.42 * 4 * u * (1 - u));
    b.quad(V3(p.x - cx, p.y - w, p.z - cz), V3(p.x + cx, p.y - w, p.z + cz), V3(p.x + cx, p.y + w, p.z + cz), V3(p.x - cx, p.y + w, p.z - cz), col, null, { sun: 2.02 });
  }
}

// The clay's awnings: cloth in broad stripes over the sides that shade the court.
function awning(b, s, K) {
  const { P } = K;
  const dB = ROOF.outer;
  const dC = ROOF.inner;
  const e = (d) => s.H + d;
  const low = b.lod === 'low';
  const bays = Math.round((2 * e(dC)) / (low ? 6 : 3));
  const [cream, green] = [0xe9dcc0, 0x3d7257];
  for (let k = 0; k < bays; k++) {
    const f0 = -1 + (2 * k) / bays;
    const f1 = -1 + (2 * (k + 1)) / bays;
    const [aB0, aB1, aC0, aC1] = [f0 * e(dB), f1 * e(dB), f0 * e(dC), f1 * e(dC)];
    const [yC0, yC1] = [yAt(K, s, aC0, dC), yAt(K, s, aC1, dC)];
    const [yB0, yB1] = [yAt(K, s, aB0, dB) + ROOF.thick, yAt(K, s, aB1, dB) + ROOF.thick];
    // the back: a rendered wall, an arch in every other bay
    b.quad(P(s, aB0, dB, STAND_TOP), P(s, aB1, dB, STAND_TOP), P(s, aB1, dB, yB1), P(s, aB0, dB, yB0), C(0x9c8a6c, 0.92), C(0x84745a, 0.9), { sun: K.BOUNCE.concourse });
    // a string course and vines over the wall
    const band = (y, h, c) => b.quad(P(s, aB0, dB - 0.05, STAND_TOP + y), P(s, aB1, dB - 0.05, STAND_TOP + y), P(s, aB1, dB - 0.05, STAND_TOP + y + h), P(s, aB0, dB - 0.05, STAND_TOP + y + h), c, null, { sun: K.BOUNCE.concourse });
    if (!low) {
      band(2.75, 0.16, C(0xc9b898, 0.9));
      const vine = (i) => 0.75 + 0.95 * (0.5 + 0.5 * Math.sin(i * 1.1) * Math.sin(i * 0.37 + 1));
      b.quad(P(s, aB0, dB - 0.06, yB0 - vine(k)), P(s, aB1, dB - 0.06, yB1 - vine(k + 1)), P(s, aB1, dB - 0.06, yB1), P(s, aB0, dB - 0.06, yB0), C(0x46702f, 0.8), C(0x2f5222, 0.8), { sun: 0.75, uvRect: uvSub(REGION.leaves, 0.02, 0.4, 0.5, 0.95) });
    }
    const mid = (aB0 + aB1) / 2;
    if (!low && k % 2 === 0) {
      const q = (a0, a1, y0, y1, h0, h1) => b.quad(P(s, mid + a0, dB - 0.04, STAND_TOP + y0), P(s, mid + a1, dB - 0.04, STAND_TOP + y0), P(s, mid + h1, dB - 0.04, STAND_TOP + y1), P(s, mid + h0, dB - 0.04, STAND_TOP + y1), C(0x54412a), C(0x35281b), { sun: 2.02 });
      q(-0.8, 0.8, 0.02, 1.7, -0.8, 0.8);
      q(-0.8, 0.8, 1.7, 2.2, -0.58, 0.58);
      q(-0.58, 0.58, 2.2, 2.45, -0.2, 0.2);
    }
    const col = k % 2 ? cream : green;
    // the cloth from below, the sun through it; it sags between the poles
    b.quad(P(s, aC0, dC, yC0), P(s, aB0, dB, yB0 - 0.35), P(s, aB1, dB, yB1 - 0.35), P(s, aC1, dC, yC1), C(col, k % 2 ? 0.62 : 0.9), C(col, k % 2 ? 0.44 : 0.62), { sun: K.BOUNCE.canopy });
    b.quad(P(s, aC0, dC, yC0 + ROOF.fascia), P(s, aC1, dC, yC1 + ROOF.fascia), P(s, aB1, dB, yB1), P(s, aB0, dB, yB0), C(col), null, FLAT);
    // the valance, each stripe hanging in a tongue
    const f = (u, y, d = 0) => P(s, aC0 + (aC1 - aC0) * u, dC - d, yC0 + (yC1 - yC0) * u + y);
    b.quad(f(0, 0), f(1, 0), f(1, ROOF.fascia), f(0, ROOF.fascia), C(col, 0.94), C(col, 1.05), FLAT);
    b.quad(f(0.18, -0.24), f(0.82, -0.24), f(1, 0), f(0, 0), C(col, 0.84), C(col, 0.94), FLAT);
    if (!low && k > 0 && k % 2 === 0) {
      const p0 = P(s, aB0, dB - 1.5, STAND_TOP - 0.7);
      const p1 = P(s, aB0 * 0.995, dC + 0.1, yC0 + 0.02);
      b.beam(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.1, C(0xcfcabd, 0.85), { sun: K.BOUNCE.structure });
    }
  }
  if (!low) festoon(b, s, K, -e(dC), e(dC), Math.round(bays / 2), dC + 1.1, (a) => yAt(K, s, a, dC + 1.1) - 0.15);
}

// The grass court's low roof.
function pavilion(b, s, si, K) {
  const { P } = K;
  const rng = makeRng(950 + si);
  const dB = ROOF.outer;
  const dC = ROOF.inner;
  const far = si === 3;
  const f = far ? 0.42 : 1;
  const e = (d) => s.H + d;
  const yaw = Math.atan2(-s.n[0], -s.n[1]);
  const span = 2 * e(dC);
  const low = b.lod === 'low';
  const bays = Math.max(4, Math.round(span / (low ? 9 : 4.5)));
  const RISE = 2.35; // the ridge over the eave
  const EAVE = 0.3;
  const green = 0x2f5a3c;
  for (let k = 0; k < bays; k++) {
    const f0 = -1 + (2 * k) / bays;
    const f1 = -1 + (2 * (k + 1)) / bays;
    const [aB0, aB1, aC0, aC1] = [f0 * e(dB), f1 * e(dB), f0 * e(dC), f1 * e(dC)];
    const [yC0, yC1] = [yAt(K, s, aC0, dC), yAt(K, s, aC1, dC)];
    const [yB0, yB1] = [yAt(K, s, aB0, dB), yAt(K, s, aB1, dB)];
    const q = (a0, a1, d, y0, y1, c0, c1, o = FLAT) => b.quad(P(s, a0, d, y0), P(s, a1, d, y0), P(s, a1, d, y1), P(s, a0, d, y1), c0, c1, o);
    // the back of the stand in ivy, a row of white sashes in it, lit inside
    const ivy = { sun: far ? 0.3 : 0.6, uvRect: uvSub(REGION.leaves, 0.02, 0.05, 0.98, 0.95) };
    b.quad(P(s, aB0, dB, STAND_TOP), P(s, aB1, dB, STAND_TOP), P(s, aB1, dB, yB1 + 0.9), P(s, aB0, dB, yB0 + 0.9), C(0x54803e, f), C(0x3c6130, f), ivy);
    if (!low) {
      const w = aB1 - aB0;
      for (const u of [0.27, 0.73]) {
        const a = aB0 + w * u;
        const y0 = STAND_TOP + 1.15;
        q(a - 0.62, a + 0.62, dB - 0.03, y0, y0 + 1.5, C(0xe9e8df, f * 0.9), null, { sun: 0.7 });
        const lit = 0.35 + 0.65 * rng();
        for (const sg of [-1, 1]) q(a + sg * 0.29 - 0.24, a + sg * 0.29 + 0.24, dB - 0.05, y0 + 0.12, y0 + 1.38, C(0x4b4a42, lit * (far ? 0.4 : 1)), C(0x6d624c, lit * (far ? 0.4 : 1)), { sun: 2.02 });
      }
      if (rng() < 0.6) K.onlooker(b, s, aB0 + w * (0.4 + 0.2 * rng()), dB - 0.1, STAND_TOP + 0.05, rng, f);
      // a slim white post and its bracket
      const p0 = P(s, aB0, dB - 1.5, STAND_TOP - 0.7);
      const p1 = P(s, aB0, dB - 1.5, (yB0 + yC0) / 2 + 0.35);
      if (k > 0) b.beam(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.12, C(0xe6e5dc, far ? 0.55 : 0.9), { sun: K.BOUNCE.structure });
    }
    // boarded underneath, painted white (in the court's bounce)
    b.quad(P(s, aC0, dC, yC0), P(s, aB0, dB, yB0 + 0.85), P(s, aB1, dB, yB1 + 0.85), P(s, aC1, dC, yC1), C(0x8f9a8c, far ? 0.8 : 1), C(0x6e7a6c, far ? 0.6 : 1), { sun: K.BOUNCE.canopy });
    // the eave: a thin board, white under it
    b.quad(P(s, aC0, dC, yC0), P(s, aC1, dC, yC1), P(s, aC1, dC, yC1 + EAVE), P(s, aC0, dC, yC0 + EAVE), C(green, 1.15), null, FLAT);
    b.quad(P(s, aC0, dC - 0.03, yC0 - 0.1), P(s, aC1, dC - 0.03, yC1 - 0.1), P(s, aC1, dC - 0.03, yC1 + 0.03), P(s, aC0, dC - 0.03, yC0 + 0.03), 0xe8e8e2, null, FLAT);
    // the slates, up to the ridge
    b.quad(P(s, aC0, dC - 0.05, yC0 + EAVE), P(s, aC1, dC - 0.05, yC1 + EAVE), P(s, aB1, dB, yC1 + EAVE + RISE), P(s, aB0, dB, yC0 + EAVE + RISE), C(0x587c62), C(0x466851), { sun: 1, uvRect: uvSub(REGION.slates, 0.02, 0.02, 0.98, 0.98) });
    const r0 = P(s, aB0, dB, yC0 + EAVE + RISE);
    const r1 = P(s, aB1, dB, yC1 + EAVE + RISE);
    if (!low) b.beam(r0.x, r0.y, r0.z, r1.x, r1.y, r1.z, 0.16, C(0x3a5a45), { sun: 1 });
    // a gable over every third bay: a white-edged triangle with a round window
    if (!low && k % 3 === 1) {
      const a = (aC0 + aC1) / 2;
      const y = (yC0 + yC1) / 2 + EAVE;
      const g = (da, d, dy) => P(s, a + da, dC - 0.1 + d, y + dy);
      b.quad(g(-1.5, 0, 0), g(1.5, 0, 0), g(0.02, 0, 1.75), g(-0.02, 0, 1.75), C(0xe3e2d8), null, FLAT);
      b.quad(g(-1.15, -0.03, 0.14), g(1.15, -0.03, 0.14), g(0.02, -0.03, 1.46), g(-0.02, -0.03, 1.46), C(green, 1.3), null, FLAT);
      // its little roof running back into the slope
      b.quad(g(1.62, -0.08, -0.06), g(1.62, 0.3, -0.02), g(0, 2.25, 1.8), g(0, -0.08, 1.88), C(0x55805f), null, FLAT);
      b.quad(g(-1.62, 0.3, -0.02), g(-1.62, -0.08, -0.06), g(0, -0.08, 1.88), g(0, 2.25, 1.8), C(0x446a50), null, FLAT);
    }
  }
  if (!low) {
    // the clock turret in the middle of the ridge, two chimney stacks
    const a = far ? 3.6 : -2;
    const yR = yAt(K, s, a, dC) + EAVE + RISE;
    const c = P(s, a, dB - 0.4, yR - 0.5);
    house(b, c.x, c.y, c.z, 1.9, 1.9, 2.1, 0.02, yaw, C(0xeae8de), C(0xeae8de));
    for (let q = 0; q < 4; q++) {
      const t = yaw + (q * Math.PI) / 2;
      const at = (lx, y, lz) => V3(c.x + lx * Math.cos(t) + lz * Math.sin(t), c.y + y, c.z - lx * Math.sin(t) + lz * Math.cos(t));
      b.quad(at(-1.15, 2.1, 1.15), at(1.15, 2.1, 1.15), at(0.03, 4.1, 0.03), at(-0.03, 4.1, 0.03), C(q === 1 ? 0x4f7a5a : 0x3e644a), null, FLAT);
    }
    const n = V3(-s.n[0], 0, -s.n[1]);
    const face = (r, y, out, col) => {
      const at = (t) => V3(c.x + n.x * (0.96 + out) + s.t[0] * Math.cos(t) * r, c.y + y + Math.sin(t) * r, c.z + n.z * (0.96 + out) + s.t[1] * Math.cos(t) * r);
      for (let i = 0; i < 6; i += 1) {
        const t0 = (i / 6) * Math.PI * 2;
        const [u, v, w] = [at(t0), at(t0 + Math.PI / 6), at(t0 + Math.PI / 3)];
        const m = V3(c.x + n.x * (0.96 + out), c.y + y, c.z + n.z * (0.96 + out));
        b.quad(m, u, v, w, col, null, FLAT);
      }
    };
    face(0.72, 1.12, 0.01, C(0x2a3a30));
    face(0.62, 1.12, 0.02, C(0xf4f2e8));
    const hand = (t, l, w) => {
      const o = V3(c.x + n.x * 0.99, c.y + 1.12, c.z + n.z * 0.99);
      const d = V3(s.t[0] * Math.sin(t), Math.cos(t), s.t[1] * Math.sin(t));
      const e2 = V3(s.t[0] * Math.cos(t) * w, -Math.sin(t) * w, s.t[1] * Math.cos(t) * w);
      const tip = o.clone().addScaledVector(d, l);
      b.quad(o.clone().sub(e2), o.clone().add(e2), tip.clone().add(e2), tip.clone().sub(e2), 0x1a2420, null, FLAT);
    };
    hand(1.15, 0.36, 0.045);
    hand(3.4, 0.52, 0.03);
    K.addFlag(b, V3(c.x, c.y + 4.0, c.z), 1 + si, rng() * 6.283);
    for (const u of s.long ? [-0.7, -0.38, 0.45, 0.8] : [-0.62, 0.72]) {
      const at = P(s, u * e(dC), dB - 0.7, yAt(K, s, u * e(dC), dC) + EAVE + RISE + 0.25);
      b.box(at.x, at.y, at.z, 1.15, 2.3, 0.7, C(0x8a6152), { rotY: K.alongRot(s), skip: [3, 5], sun: 1 });
      b.box(at.x, at.y + 1.2, at.z, 1.3, 0.14, 0.84, C(0xcbb9a4), { rotY: K.alongRot(s), skip: [3, 5], sun: 1 });
    }
  }
  // old trees behind, over the ridge
  const trees = low ? 5 : [7, 11, 4, 9][si];
  for (let i = 0; i < trees; i++) {
    const a = -e(dB) * 1.1 + (2.2 * e(dB) * (i + 0.15 + 0.7 * rng())) / trees;
    const d = dB + 7 + 9 * rng();
    const r = 4.2 + 2.6 * rng();
    const p = P(s, a, d, yAt(K, s, a, dB) + 1.2 + rng() * 3.2);
    tree(b, p, yaw, r, [0x4f7d3c, 0x5c8a45, 0x436c38, 0x6b8f46][Math.floor(rng() * 4)], rng, 0.06);
  }
}

// kind: CROWNS. Everything goes into b (a MeshBuilder with the venue's sunFn and lod).
export function addCrown(b, kind, K) {
  for (let si = 0; si < 4; si++) {
    const s = SIDES[si];
    if (kind === 'clay' && si % 2 === 0) awning(b, s, K);
    else if (kind === 'clay') terrace(b, s, si, K);
    else if (kind === 'grass') pavilion(b, s, si, K);
    else K.addRoof(b, s, si, makeRng(640 + si));
    if (kind !== 'hard') K.addLamps(b, s);
  }
  if (kind === 'clay') town(b);
  else if (kind === 'grass') woods(b);
  else towers(b);
}
