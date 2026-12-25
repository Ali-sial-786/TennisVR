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
import { SUN_DIR } from './layout.js';
import { REGION, uvRect, uvSub } from './branding.js';
import { makeRng } from './textures.js';

export const CROWNS = Object.freeze(['hard', 'clay', 'grass']);
export const crownOf = (surface) => (CROWNS.includes(surface) ? surface : 'hard');

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const C = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
const FLAT = { sun: 1 };

// ---- trees: the half of each clump that faces the court, in the atlas's leaves
// (Blind audit: "big smooth lumps with a stretched leaf texture and hard outlines".) A crown is a handful of
// uneven clumps, the leaves laid 3 m to the atlas's width and mirrored from cell to cell, dark underneath and
// where one clump stands behind another, and sprays of leaves stick out of its outline.
const tri = (t) => 1 - Math.abs(1 - (((t % 2) + 2) % 2));
function clump(b, x, y, z, r, ry, yaw, col, rng, o = {}) {
  const v0 = b.vertexCount;
  const NU = o.nu ?? 7;
  const NV = o.nv ?? 4;
  const co = Math.cos(yaw);
  const si = Math.sin(yaw);
  const [p0, q0] = [Math.floor(rng() * 4), Math.floor(rng() * 2)];
  const lit = o.lit ?? 1;
  const at = (nx, ny, nz, k) => [x + (nx * co + nz * si) * r * k, y + ny * ry * k, z + (-nx * si + nz * co) * r * k, nx * co + nz * si, ny, -nx * si + nz * co];
  // (dark below, the crown in the light, the bulges lighter than the hollows)
  const tone = (ny, k) => 0.7 * lit * (0.22 + 0.96 * THREE.MathUtils.smoothstep(ny, -0.7, 0.85)) * (0.78 + 1.5 * (k - 0.86));
  // ... and the sun on the side it comes from: a third darker away from it, two thirds lighter and yellower toward it
  const sunny = (n) => THREE.MathUtils.smoothstep(n[3] * SUN_DIR.x + n[4] * SUN_DIR.y + n[5] * SUN_DIR.z, -0.35, 0.95);
  const leaf = (n, t) => {
    const s = sunny(n);
    const w = t * (0.66 + 1.0 * s);
    return [col.r * w * (0.96 + 0.2 * s), col.g * w, col.b * w * (1.04 - 0.3 * s)];
  };
  for (let j = 0; j < NV; j++)
    for (let i = 0; i < NU; i++) {
      const top = j === NV - 1;
      const a = (-1 + (2 * i) / (NU - 1)) * 1.7 + (i > 0 && i < NU - 1 ? (rng() - 0.5) * 0.24 : 0);
      const e = -0.75 + (j / (NV - 1)) * (Math.PI / 2 + 0.75);
      const k = top ? 0.98 : 0.86 + 0.28 * rng();
      const p = at(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e), k);
      const uv = uvSub(REGION.leaves, 0.03 + 0.94 * tri((i + p0) * 0.5), 0.05 + 0.9 * tri(j + q0), 1, 1); // (not to the edge: its mipmaps are its neighbours')
      b._push(...p, ...leaf(p, tone(p[4], k)), uv[0], uv[3], o.sun ?? 1, null);
    }
  for (let j = 0; j < NV - 1; j++)
    for (let i = 0; i < NU - 1; i++) {
      const a = v0 + j * NU + i;
      b.idx.push(a, a + 1, a + NU + 1);
      if (j < NV - 2) b.idx.push(a, a + NU + 1, a + NU);
    }
  // the leaves round its outline (blind audit 11: "green boulders with hard edges"; they were saw teeth): small
  // bunches, each a diamond of leaves turned its own way, half in and half out of the crown, a few hanging clear
  // of it, close together at the top where the sky is behind them
  const n = o.sprays ? 2 * o.sprays : 0;
  if (!n) return;
  const f0 = -0.55 + 0.2 * rng();
  for (let q = 0; q < 8 * n + 3; q++) rng(); // (the draws the saw teeth took: every tree after this one stays where it was)
  const lr = makeRng(Math.floor(1e4 * f0 * f0) + n + Math.floor(Math.abs(x * 97 + z * 31)));
  const m = Math.round(n * 0.86);
  const flat = ry > r * 1.5 ? r / ry : 1; // (a cypress: its bunches were as stretched as the crown, long spikes)
  for (let q = 0; q < m; q++) {
    const f = -0.42 + (Math.PI + 0.84) * ((q + 0.15 + 0.7 * lr()) / m);
    const loose = lr() < 0.13;
    const size = (loose ? 0.07 : 0.1 + 0.12 * lr() * lr()) * (0.8 + 0.5 * lr()) * (flat < 1 ? 1.05 : 1);
    const d = loose ? 1.01 + 0.05 * lr() : 0.93 + 0.07 * lr();
    const [cx, cy] = [Math.cos(f) * d, Math.sin(f) * d];
    const turn = f + Math.PI / 2 + (lr() - 0.5) * 1.6;
    const [ux, uy] = [Math.cos(turn) * size * 1.25, Math.sin(turn) * size * 1.25];
    const t = tone(Math.sin(f), 0.9 + 0.12 * lr()) * (0.8 + 0.35 * lr());
    const [u0, v0] = [0.06 + 0.7 * lr(), 0.08 + 0.6 * lr()];
    const foot = b.vertexCount;
    for (const [px, py, u, v] of [[-ux, -uy, 0, 0], [uy * 0.62, -ux * 0.62, 0.1, 0], [ux, uy, 0.1, 0.22], [-uy * 0.62, ux * 0.62, 0, 0.22]]) {
      const p = at(cx + px, cy + py * flat, 0.1 + 0.05 * (q % 3), 1);
      const l = Math.hypot(cx, cy);
      p[3] = (cx / l) * co * 0.8 + 0.6 * si;
      p[4] = (cy / l) * 0.8;
      p[5] = -(cx / l) * si * 0.8 + 0.6 * co;
      const uv = uvSub(REGION.leaves, u0 + u, v0 + v, 1, 1);
      b._push(...p, ...leaf(p, t), uv[0], uv[3], o.sun ?? 1, null);
    }
    b.idx.push(foot, foot + 1, foot + 2, foot, foot + 2, foot + 3);
  }
}
// (blind audit 11) the way a tree turns the half of it that is built, and the ragged edge round it: to you, about your
// baseline, not square to its stand (beside you, you saw the smooth side of it)
const toYou = (p) => Math.atan2(-p.x, 11 - p.z);
// a broad tree: a core and four or five clumps about it, lower ones forward; `small`: three, for those behind
function tree(b, p, yaw, r, col, rng, haze = 0, small = false) {
  const c = mix(col, 0xb9cbd8, haze);
  if (b.lod === 'low') return clump(b, p.x, p.y, p.z, r, r * 0.95, yaw, c, rng);
  const co = Math.cos(yaw);
  const si = Math.sin(yaw);
  const one = (lx, ly, lz, k, ky, o) => {
    const tint = c.clone().multiplyScalar(0.88 + 0.26 * rng());
    clump(b, p.x + (lx * co + lz * si) * r, p.y + ly * r, p.z + (-lx * si + lz * co) * r, r * k, r * ky, yaw + (rng() - 0.5) * 0.5, tint, rng, o);
  };
  const j = () => (rng() - 0.5) * 0.16;
  one(j(), 0.34 + j(), -0.25, 0.6 + 0.1 * rng(), 0.56, { sprays: 7, lit: 1.04 });
  one(-0.52 + j(), 0.02 + j(), -0.1, 0.44 + 0.12 * rng(), 0.42, { sprays: 6, lit: 0.92 });
  one(0.54 + j(), 0.06 + j(), -0.14, 0.46 + 0.12 * rng(), 0.43, { sprays: 6, lit: 0.94 });
  if (small) return;
  one(0.1 + j(), -0.16 + j(), 0.22, 0.46 + 0.1 * rng(), 0.38, { sprays: 0, lit: 0.82 });
  one(-0.28 + j() * 2, 0.5 + j(), 0.02, 0.3 + 0.1 * rng(), 0.28, { sprays: 4, lit: 1.12, nu: 6 });
  if (rng() < 0.7) one(0.34 + j() * 2, 0.56 + j(), 0.0, 0.26 + 0.12 * rng(), 0.26, { sprays: 4, lit: 1.12, nu: 6 });
}
// a cypress: a tall narrow flame
// (three clumps up a stem, each narrower)
function cypress(b, p, yaw, h, col, rng, far = false) {
  const c = C(col);
  if (b.lod === 'low') return clump(b, p.x, p.y + h * 0.42, p.z, h * 0.15, h * 0.58, yaw, c, rng);
  if (far) return clump(b, p.x, p.y + h * 0.42, p.z, h * 0.15, h * 0.58, yaw, c, rng, { nu: 5, sprays: 1 }); // (150 m off: some 60 pixels high)
  clump(b, p.x, p.y + h * 0.3, p.z, h * 0.15, h * 0.42, yaw, c, rng, { nu: 6, sprays: 5, lit: 0.9 });
  clump(b, p.x + (rng() - 0.5) * 0.04 * h, p.y + h * 0.55, p.z, h * 0.12, h * 0.38, yaw, c, rng, { nu: 6, sprays: 7 });
}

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
  const e = 0.07 * w;
  const eave = h - 0.05 - (rise * e) / d2; // (it goes on down the slope: level with the wall it floated, seen from below)
  b.quad(at(-w2 - e, eave, d2 + e), at(w2 + e, eave, d2 + e), at(w2, h + rise, 0), at(-w2, h + rise, 0), roof, null, o);
}

// ---- beyond the ground
// The haze between: what is far off goes to the horizon's colour, the more the farther (baked: the shader's own
// haze ends at 13 %), and pales toward its foot.
const AIR = 0xb7cadd;
// (Blind audit: "uniform striped boxes".) Two depths of haze with a gap between them: a pale band of silhouettes
// far off, and nearer towers with their own colours, dark enough to stand in front of it; fronts at their own scale
// (REGION.city), so no two have the same floors; roofs with something on them.
const SMOG = 0x89a4c5; // (the town's own air: a tone under the sky, so a ball in front of it stays the lightest thing)
const CITY = [
  // r, how many, haze, heights, widths
  { r0: 184, r1: 197, n: 30, haze: 0.86, h: [50, 82], w: [6, 15], far: true },
  { r0: 158, r1: 172, n: 17, haze: 0.55, h: [40, 64], w: [6, 13] },
  { r0: 122, r1: 142, n: 13, haze: 0.13, h: [28, 50], w: [6, 12] },
];
const FRONTS = [0x7f9fbe, 0xc2a88a, 0xb4b3ab, 0xa8796a, 0x56718c, 0xd0c4ae, 0x8d8a86, 0x6f8f9c]; // (glass, sandstone, concrete, brick, dark glass, limestone, slate, green glass)
const FRONT_KIND = [0, 1, 2, 1, 0, 3, 2, 0];
function towers(b) {
  const rng = makeRng(612);
  if (b.lod === 'low') return;
  let last = -1;
  for (const { r0, r1, n, haze, h: [hMin, hMax], w: [wMin, wMax], far } of CITY) {
    for (let i = 0; i < n; i++) {
      const az = -1.16 + (2.14 * (i + 0.12 + 0.76 * rng())) / n;
      const r = r0 + (r1 - r0) * rng();
      const edge = Math.min(1, Math.min(az + 1.3, 1.15 - az) / 0.45);
      const t = rng();
      const h = hMin + (hMax - hMin) * (0.3 * rng() + 0.7 * t * t) * edge;
      const w = wMin + (wMax - wMin) * rng() * (1.2 - 0.6 * t);
      const d = w * (0.6 + 0.7 * rng());
      const x = Math.sin(az) * r;
      const z = -Math.cos(az) * r;
      const yaw = -az - 0.42 + (rng() - 0.5) * 0.7;
      const co = Math.cos(yaw);
      const si = Math.sin(yaw);
      const at = (lx, y, lz) => V3(x + lx * co + lz * si, y, z - lx * si + lz * co);
      let q = Math.floor(rng() * FRONTS.length);
      if (q === last) q = (q + 3) % FRONTS.length; // (no twins side by side)
      last = q;
      const kind = far ? 0 : FRONT_KIND[q]; // (far off no window is a dark hole any more: the glass front's soft patches)
      const base = C(FRONTS[q], 0.46 + 0.2 * rng()); // (darker than the sky and the ball)
      const front = mix(base.clone().multiplyScalar(0.7), new THREE.Color(SMOG).multiplyScalar(0.8), haze);
      const sunny = mix(base.clone().multiplyScalar(1.34), SMOG, haze * 0.85).multiply(new THREE.Color(1.12, 1, 0.84)).multiplyScalar(0.65); // (no lighter than the sky: a lob crosses these)
      // (graphics audit: "towers are flat boxes": the side in the sun was no lighter than the front)
      const shady = mix(base.clone().multiplyScalar(0.5), new THREE.Color(SMOG).multiplyScalar(0.72), haze);
      const foot = (c) => mix(c, 0xb4c5d6, 0.45);
      const sc = far ? 1.7 : 0.85 + 0.75 * rng(); // (metres a texel, x the atlas's own)
      const tall = 27 * sc;
      const win = (fw, y0, y1) => {
        const u = Math.min(1, fw / (12.4 * sc));
        const v = Math.min(1, (y1 - y0) / tall);
        const o = rng() * (1 - u);
        return { sun: 1, uvRect: uvSub(REGION.city, (kind + o) / 4, 0, (kind + o + u) / 4, v) };
      };
      const plain = { sun: 1 };
      const block = (bw, bd, y0, y1) => {
        for (let y = y1; y > y0 + 0.01; y -= tall) {
          const a = Math.max(y0, y - tall);
          if (y < 14) break; // (behind the stands)
          const g = (c) => mix(foot(c), c, THREE.MathUtils.smoothstep(a, 14, 44));
          const gt = (c) => mix(foot(c), c, THREE.MathUtils.smoothstep(y, 14, 44));
          b.quad(at(-bw / 2, a, bd / 2), at(bw / 2, a, bd / 2), at(bw / 2, y, bd / 2), at(-bw / 2, y, bd / 2), g(front), gt(front), win(bw, a, y));
          b.quad(at(bw / 2, a, bd / 2), at(bw / 2, a, -bd / 2), at(bw / 2, y, -bd / 2), at(bw / 2, y, bd / 2), g(sunny), gt(sunny), win(bd, a, y));
          b.quad(at(-bw / 2, a, -bd / 2), at(-bw / 2, a, bd / 2), at(-bw / 2, y, bd / 2), at(-bw / 2, y, -bd / 2), g(shady), gt(shady), far ? plain : win(bd, a, y));
        }
      };
      // a frustum on the roof: a box (lean 0), a hipped roof, a spire (lean near 1); lift: its right side higher
      const cap = (lx, bw, bd, y, hh, lean, lift = 0, k = 1) => {
        const [hw, hd, tw, td] = [bw / 2, bd / 2, (bw / 2) * (1 - lean), (bd / 2) * (1 - lean)];
        const [cf, cs, cd] = [front, sunny, shady].map((c) => c.clone().multiplyScalar(0.78 * k)); // (plain, where the walls have windows: no lighter than they are)
        b.quad(at(lx - hw, y, hd), at(lx + hw, y, hd), at(lx + tw, y + hh + lift, td), at(lx - tw, y + hh, td), cf, null, plain);
        b.quad(at(lx + hw, y, hd), at(lx + hw, y, -hd), at(lx + tw, y + hh + lift, -td), at(lx + tw, y + hh + lift, td), cs, null, plain);
        if (!far) b.quad(at(lx - hw, y, -hd), at(lx - hw, y, hd), at(lx - tw, y + hh, td), at(lx - tw, y + hh, -td), cd, null, plain);
      };
      const mast = (lx, y, hh, k = 0.16) => {
        const p = at(lx, y, 0);
        b.beam(p.x, p.y, p.z, p.x, p.y + hh, p.z, k, front, plain);
      };
      const top = Math.floor(rng() * 8);
      if (top <= 1 && h > hMin + 8) {
        // set back in one or two steps, each with its parapet, a crown, sometimes a mast
        const y1 = h * (0.6 + 0.16 * rng());
        const y2 = y1 + (h - y1) * 0.62;
        block(w, d, 0, y1);
        cap(0, w * 1.03, d * 1.03, y1 - 0.1, 0.9, 0.02, 0, 0.9);
        block(w * 0.74, d * 0.74, y1, y2);
        block(w * 0.46, d * 0.46, y2, h);
        cap(0, w * 0.46, d * 0.46, h, w * (top ? 0.25 : 0.95), top ? 0.5 : 0.93);
        if (t > 0.5) mast(0, h + w * 0.2, 6 + 5 * rng());
      } else {
        block(w, d, 0, h);
        if (top === 2) cap(0, w, d, h, 1.5 + w * 0.35, 0.5 + 0.45 * rng(), 0, 0.92); // hipped
        else if (top === 3) cap(0, w, d, h, 0.6, 0, w * (0.25 + 0.3 * rng())); // a single slope
        else if (top === 4) {
          // plant: a lift house, a tank on legs, a mast
          cap(-w * 0.2, w * 0.36, d * 0.5, h, 2.2, 0, 0, 0.92);
          cap(w * 0.26, w * 0.2, d * 0.24, h + 1, 1.9, 0.02, 0, 0.75);
          if (!far) cap(w * 0.26, w * 0.21, d * 0.25, h + 2.9, 0.9, 0.9, 0, 0.7);
        } else if (top === 5) {
          cap(0, w * 1.05, d * 1.05, h - 1.4, 1.6, 0, 0, 1.12); // a cornice, a drum on it
          cap(0, w * 0.5, d * 0.5, h + 0.2, 2.6, 0.12);
        } else if (top === 6) {
          cap(0, w * 0.82, d * 0.82, h, 2.4, 0.04, 0, 0.8);
          for (const l of [-0.2, 0, 0.12]) if (!far) mast(w * l, h + 2.3, 2.5 + 5 * rng(), 0.1);
        } else cap(w * 0.12, w * 0.5, d * 0.55, h, 1.3, 0);
      }
      // people are in: a lit window here and there at night (the lamps' level, faint by day)
      if (!far)
        for (let q = 0; q < (haze < 0.5 ? 9 : 4); q++) {
          const y = 24 + rng() * Math.max(0.5, h * 0.95 - 25);
          if (y > h * 0.58 && top <= 1) continue;
          if (y > h - 1.6) continue;
          const lx = (rng() - 0.5) * (w - 1.8);
          const c = C([0x6b5636, 0x5e4d34, 0x4c4f52, 0x705a3c][Math.floor(rng() * 4)], (0.35 + 0.9 * rng() * rng()) * (1 - haze * 0.6));
          b.quad(at(lx - 0.45, y, d / 2 + 0.15), at(lx + 0.45, y, d / 2 + 0.15), at(lx + 0.45, y + 0.8, d / 2 + 0.15), at(lx - 0.45, y + 0.8, d / 2 + 0.15), c, null, { sun: 2.02 });
        }
    }
  }
  // a crane at work over the roofs
  {
    const [cx, cz] = [Math.sin(-0.5) * 150, -Math.cos(-0.5) * 150];
    const c = mix(0xc97b3a, AIR, 0.45);
    const [dx, dz] = [Math.cos(0.35), Math.sin(0.35)];
    b.beam(cx, 30, cz, cx, 61, cz, 0.34, c, FLAT);
    b.beam(cx - dx * 6, 58.5, cz - dz * 6, cx + dx * 19, 58.5, cz + dz * 19, 0.3, c, FLAT);
    b.beam(cx, 61, cz, cx + dx * 12, 58.7, cz + dz * 12, 0.09, c, FLAT);
    b.beam(cx, 61, cz, cx - dx * 5, 58.7, cz - dz * 5, 0.09, c, FLAT);
    b.box(cx - dx * 5.4, 57.8, cz - dz * 5.4, 1.8, 1.6, 1.4, mix(0x8a8d90, AIR, 0.45), { sun: 1 });
  }
}

// A long hill or wood on the horizon: r m out, its outline by two sines, from its foot up in the haze.
function ridge(b, r, h0, h1, col, seed, az0 = -1.5, az1 = 1.25, uv = null) {
  const n = 26;
  const rng = makeRng(seed);
  const ph = [rng() * 6, rng() * 6, rng() * 6];
  const H = (a) => h0 + (h1 - h0) * (0.5 + 0.26 * Math.sin(a * 2.3 + ph[0]) + 0.16 * Math.sin(a * 5.1 + ph[1]) + 0.08 * Math.sin(a * 13 + ph[2]));
  const foot = mix(col, 0xa9bbcb, 0.3);
  for (let i = 0; i < n; i++) {
    const [a, c] = [az0 + ((az1 - az0) * i) / n, az0 + ((az1 - az0) * (i + 1)) / n];
    const at = (q, y) => V3(Math.sin(q) * r, y, -Math.cos(q) * r);
    b.quad(at(a, 8), at(c, 8), at(c, H(c)), at(a, H(a)), foot, col, uv ? { sun: 1, uvRect: uvSub(REGION.leaves, 0.02, 0.1, 0.98, 0.9) } : FLAT);
  }
  return H;
}

function town(b) {
  if (b.lod === 'low') return;
  // (low, and as blue as the air before them: a green hillside up to the clouds stood where the sunny sky belongs)
  ridge(b, 192, 38, 49, mix(0x6f9cc8, AIR, 0.35), 21);
  const H = ridge(b, 160, 32, 43, mix(0x55809c, AIR, 0.3), 9);
  const rng = makeRng(77);
  for (let i = 0; i < 54; i++) {
    const az = -1.3 + (2.3 * (i + rng())) / 54;
    const r = 148 - 22 * rng();
    const y = (H(az) * (0.62 + 0.27 * rng()) - 3) * (0.88 + 0.12 * (r / 160));
    const w = 5 + 5 * rng();
    const k = 0.1 + 0.1 * rng();
    const wall = mix([0xcdb994, 0xc9a97c, 0xb98f63, 0xd6c8ac][Math.floor(rng() * 4)], AIR, k).multiplyScalar(0.52); // (the ball is lighter)
    house(b, Math.sin(az) * r, y, -Math.cos(az) * r, w, w * 0.8, 3 + 3.5 * rng(), 1.6 + rng(), -az - 0.35 + rng() * 0.7, wall, mix([0x8a3a16, 0x7a3212, 0x964a20][Math.floor(rng() * 3)], AIR, k));
    if (i % 3 === 0) cypress(b, V3(Math.sin(az + 0.035) * r, y - 1, -Math.cos(az + 0.035) * r), -az, 8 + 4 * rng(), mix(0x44603f, AIR, 0.35), rng, true);
  }
  // the church, its bell tower
  const [x, z] = [Math.sin(-0.2) * 140, -Math.cos(-0.2) * 140];
  const wall = mix(0xeadcc4, AIR, 0.3).multiplyScalar(0.55);
  const roof = mix(0x8a3a16, AIR, 0.14);
  house(b, x, 24, z, 9, 9, 8, 3, 0.1, wall, roof);
  house(b, x + 6.5, 24, z + 1, 3.6, 3.6, 15, 3.4, 0.1, wall, roof);
}

function woods(b) {
  if (b.lod === 'low') return;
  ridge(b, 190, 38, 49, mix(0x6f9cc8, AIR, 0.35), 5);
  ridge(b, 150, 28, 37, mix(0x4f7048, 0x7ea3c4, 0.45), 31, -1.5, 1.25, true);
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
  const stone = (hex, k) => (far ? mix(hex, 0x22301f, 0.62).multiplyScalar(0.42 * k) : C(hex, 0.5 * k));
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
  // the trees behind: planes in leaf, cypresses between; farther back smaller-looking, paler ones in the gaps
  const trees = b.lod === 'low' ? 5 : far ? 11 : 12;
  const gap = (a) => far && (Math.abs(a + e * 0.42) < 2.6 || Math.abs(a - e * 0.3) < 3.4); // (the town between them)
  if (b.lod !== 'low') {
    const back = far ? 8 : 9;
    for (let i = 0; i < back; i++) {
      const a = -e * 1.2 + (2.4 * e * (i + 0.2 + 0.6 * rng())) / back;
      const r = 2.6 + 2.6 * rng();
      const p = P(s, a, dB + 17 + 8 * rng(), STAND_TOP + 2.2 + r * 0.55 + rng() * 1.8);
      if (!gap(a)) tree(b, p, toYou(p), r, [0x7f9c5a, 0x64874c, 0x55784a][Math.floor(rng() * 3)], rng, 0.2, true);
    }
  }
  for (let i = 0; i < trees; i++) {
    const a = -e * 1.05 + (2.1 * e * (i + 0.2 + 0.6 * rng())) / trees;
    const d = dB + 5 + 6 * rng();
    // (in front of the town lower ones, side by side: a dark ground for a ball over the far stand)
    const open = gap(a);
    const r = open ? 3.4 + 0.6 * rng() : i % 3 === 1 ? 2.1 + 0.8 * rng() : 3.2 + 1.9 * rng();
    const p = P(s, a, d, STAND_TOP + (open ? 3.7 + 0.6 * rng() : 1.7 + r * 0.45 + rng() * 1.3));
    if (i % 4 === 2 && !open) cypress(b, V3(p.x, STAND_TOP - 1, p.z), toYou(p), 10.5 + 3 * rng(), 0x3f6a3a, rng);
    // (a lob is seen against the far ones, which stay dark; those at the side are in the light)
    else tree(b, p, toYou(p), r, C([0x6f9a48, 0x5d8a42, 0x82a04e, 0x4f7d3e][Math.floor(rng() * 4)], far ? 1 : 1.55), rng);
  }
}

// Warm bulbs (at the lamps' level: pale beads by day) on a string that sags between its `spans` hooks: round ones
// (graphics audit: square pixels), the light in the middle, the glass darker round it.
function festoon(b, s, K, a0, a1, spans, d, y) {
  const per = 4;
  const yaw = Math.atan2(-s.n[0], -s.n[1]);
  const [w, col, dim] = [0.055, C(0xa87d46), C(0x7a5730)];
  const [cx, cz] = [Math.cos(yaw) * w, -Math.sin(yaw) * w];
  for (let i = 1; i < spans * per; i++) {
    const u = (i % per) / per;
    const a = a0 + ((a1 - a0) * i) / (spans * per);
    const p = K.P(s, a, d, y(a) - 0.42 * 4 * u * (1 - u));
    const at = (k) => {
      const t = ((k + 0.5) * Math.PI) / 3;
      return V3(p.x + cx * 1.1 * Math.cos(t), p.y + w * 1.1 * Math.sin(t), p.z + cz * 1.1 * Math.cos(t));
    };
    // (a hexagon in two halves, 4 triangles, darker underneath)
    b.quad(at(2), at(3), at(4), at(5), dim, col, { sun: 2.02 });
    b.quad(at(5), at(0), at(1), at(2), col, null, { sun: 2.02 });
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
    // (blind audit 11: "bare beige wall": dressed stone in courses, a darker plinth, the light of the court fading up it
    // into the shade under the cloth, each bay weathered a little differently)
    const age = (i) => 0.9 + 0.13 * Math.sin(i * 1.7) * Math.sin(i * 0.61 + 1);
    const wall = (y0, y1, hex, k0, k1, rows, o) =>
      b.quad(P(s, aB0, dB, STAND_TOP + y0), P(s, aB1, dB, STAND_TOP + y0), P(s, aB1, dB, STAND_TOP + y1), P(s, aB0, dB, STAND_TOP + y1), C(hex, k0 * age(k)), C(hex, k1 * age(k + 0.5)), { sun: K.BOUNCE.concourse, uvRect: uvSub(REGION.stone, (o % 4) / 8 + 0.005, 0.01, (o % 4) / 8 + (low ? 0.48 : 0.495), rows / 5) });
    const yW = Math.min(yB0, yB1) - STAND_TOP - 0.3;
    wall(0, 0.8, 0x857457, 0.62, 0.96, 2, k);
    wall(0.8, 2.8, 0xa8967a, 1.14, 1.0, 5, k + 1);
    const yM = Math.min(yW, 4.8);
    wall(2.8, yM, 0x9c8a6c, 0.98, 0.74, (yM - 2.8) / 0.4, k + 2);
    // (under the cloth and the vines: the deepest shade)
    b.quad(P(s, aB0, dB, STAND_TOP + yM), P(s, aB1, dB, STAND_TOP + yM), P(s, aB1, dB, yB1), P(s, aB0, dB, yB0), C(0x9c8a6c, 0.68 * age(k)), C(0x7a6a50, 0.3), { sun: K.BOUNCE.concourse });
    // a string course and vines over the wall
    const band = (y, h, c) => b.quad(P(s, aB0, dB - 0.05, STAND_TOP + y), P(s, aB1, dB - 0.05, STAND_TOP + y), P(s, aB1, dB - 0.05, STAND_TOP + y + h), P(s, aB0, dB - 0.05, STAND_TOP + y + h), c, null, { sun: K.BOUNCE.concourse });
    if (!low) {
      band(2.75, 0.16, C(0xc9b898, 0.9));
      const vine = (i) => 0.75 + 0.95 * (0.5 + 0.5 * Math.sin(i * 1.1) * Math.sin(i * 0.37 + 1));
      b.quad(P(s, aB0, dB - 0.06, yB0 - vine(k)), P(s, aB1, dB - 0.06, yB1 - vine(k + 1)), P(s, aB1, dB - 0.06, yB1), P(s, aB0, dB - 0.06, yB0), C(0x46702f, 0.8), C(0x2f5222, 0.8), { sun: 0.75, uvRect: uvSub(REGION.leaves, 0.02, 0.4, 0.5, 0.95) });
    }
    const mid = (aB0 + aB1) / 2;
    if (!low && k % 4 === 1) {
      // the event's emblem on a painted board, a real wall's one thing to look at
      const e2 = (h, d) => [P(s, mid - h, dB - d, STAND_TOP + 1.78 - h), P(s, mid + h, dB - d, STAND_TOP + 1.78 - h), P(s, mid + h, dB - d, STAND_TOP + 1.78 + h), P(s, mid - h, dB - d, STAND_TOP + 1.78 + h)];
      b.quad(...e2(0.74, 0.04), C(0xd6c7a6, 0.95), C(0xb5a582, 0.8), { sun: K.BOUNCE.concourse });
      b.quad(...e2(0.66, 0.05), C(0xcfd3c8, 0.8), C(0xa9ada2, 0.7), { sun: K.BOUNCE.concourse, uvRect: uvRect(REGION.emblem, 3) });
    }
    if (!low && k % 2 === 0) {
      // (the arch's dressed surround, light against the wall, dark in its own thickness)
      const g = (a, y, a2, y2) => b.quad(P(s, mid - a, dB - 0.03, STAND_TOP + y), P(s, mid + a, dB - 0.03, STAND_TOP + y), P(s, mid + a2, dB - 0.03, STAND_TOP + y2), P(s, mid - a2, dB - 0.03, STAND_TOP + y2), C(0xd8c8a6, 0.74), C(0xd8c8a6, 0.95), { sun: K.BOUNCE.concourse });
      g(1.02, 0, 1.02, 1.8);
      g(1.02, 1.8, 0.62, 2.7);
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
    const r = (i % 3 === 1 ? 2.8 : 4.4) + 2.4 * rng();
    const p = P(s, a, d, yAt(K, s, a, dB) + 1.2 + rng() * 3.2);
    tree(b, p, toYou(p), r, [0x4f7d3c, 0x5c8a45, 0x436c38, 0x6b8f46][Math.floor(rng() * 4)], rng, i % 3 === 2 ? 0.26 : 0.05, i % 3 === 2);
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
