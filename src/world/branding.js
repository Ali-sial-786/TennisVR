// Tournament identity for the fictional "TENNISVR OPEN": an original emblem
// (a ring around a ball seam) and a hand-built geometric logotype, drawn with
// canvas paths so it looks the same on every device (no font dependency).
//
// Everything printed in the venue lives in ONE 1024² atlas shared by the
// merged venue mesh and the windscreens, so branding costs no draw calls:
//   rgb   = printed colour,
//   alpha = 1 literal colour / 0 "accent": the shader substitutes the
//           per-surface accent colour (signage backgrounds, seats, chairs).
// The atlas is built as a DataTexture from two canvases (colour + coverage)
// so the colour under transparent texels stays defined and the mipmaps don't
// grow dark fringes around the lettering.
import * as THREE from 'three';
import { makeCanvas, makeRng } from './textures.js';

export const EVENT = Object.freeze({ name: 'TENNISVR OPEN', short: 'TVO' });

export const ATLAS = 1024;
// Regions in canvas pixels {x, y, w, h} (y down).
export const REGION = Object.freeze({
  plain: { x: 4, y: 4, w: 24, h: 24 }, // opaque white
  accent: { x: 36, y: 4, w: 24, h: 24 }, // transparent -> accent colour
  dark: { x: 68, y: 4, w: 24, h: 24 }, // opaque near-black (vomitory voids, lenses)
  stone: { x: 2, y: 32, w: 96, h: 30 }, // (blind audit 11) dressed stone, five courses of eight blocks (4.8 x 2 m), pale, for the vertex colour to tint
  word: { x: 0, y: 64, w: 1024, h: 160 }, // emblem + logotype, white on accent
  emblem: { x: 0, y: 232, w: 256, h: 256 }, // white on accent
  tape: { x: 256, y: 232, w: 768, h: 40 }, // navy print on the white net tape
  clock: { x: 256, y: 280, w: 512, h: 208 }, // the partner's panel over the big board (opaque; once a clock)
  flowers: { x: 768, y: 280, w: 256, h: 104 }, // planter top (opaque, tiles 2 m)
  foliage: { x: 768, y: 392, w: 256, h: 96 }, // planter front: leaves over the lip
  flag0: { x: 0, y: 496, w: 256, h: 160 },
  flag1: { x: 256, y: 496, w: 256, h: 160 },
  flag2: { x: 512, y: 496, w: 256, h: 160 },
  players: { x: 768, y: 496, w: 256, h: 64 }, // tunnel header
  camera: { x: 768, y: 568, w: 256, h: 88 }, // camera platform banner
  sections: { x: 0, y: 664, w: 1024, h: 64 }, // 8 section numbers, 128 px each
  // (sixth audit, crowns.js; in the place of a logotype nothing used) four building fronts side by side, leaves,
  // roof slates: opaque, pale, for the vertex colour to tint
  city: { x: 0, y: 736, w: 512, h: 160 },
  leaves: { x: 514, y: 736, w: 340, h: 160 },
  slates: { x: 856, y: 736, w: 168, h: 160 },
  seats: { x: 0, y: 904, w: 512, h: 48 }, // (polish pass 2) eight moulded seats side by side, shaded over the accent
  // (polish pass 2) the event's partners: six fictional sponsor marks (SPONSORS), in the atlas's
  // free strips (the top row beside the plain texels, the bottom row, beside the stripes)
  sp0: { x: 100, y: 2, w: 460, h: 58 },
  sp1: { x: 564, y: 2, w: 460, h: 58 },
  sp2: { x: 0, y: 956, w: 340, h: 66 },
  sp3: { x: 342, y: 956, w: 340, h: 66 },
  sp4: { x: 684, y: 956, w: 340, h: 66 },
  sp5: { x: 516, y: 906, w: 508, h: 46 },
});
// (Polish pass 2) The partners, obviously fictional: a simple mark and a
// wordmark each, in their own colours (opaque panels) or white on the
// surface's accent (accent: true). Real venues mix their boards like this
// instead of repeating the event's name on every surface.
export const SPONSORS = Object.freeze([
  Object.freeze({ id: 'nordvik', name: 'NORDVIK', sub: 'TIMING', region: 'sp0', bg: '#0f3b2e', ink: '#ffffff', mark: '#d9b45a' }),
  Object.freeze({ id: 'aurelia', name: 'aurelia', sub: 'sparkling water', region: 'sp1', bg: '#f6f7f9', ink: '#1d5fb8', mark: '#3c8ee0' }),
  Object.freeze({ id: 'kestrel', name: 'KESTREL AIR', sub: '', region: 'sp2', accent: true }),
  Object.freeze({ id: 'volta', name: 'VOLTA', sub: 'MOTORS', region: 'sp3', bg: '#121315', ink: '#ffffff', mark: '#e2343a' }),
  Object.freeze({ id: 'peakline', name: 'PEAKLINE', sub: '', region: 'sp4', bg: '#f26a21', ink: '#ffffff', mark: '#ffffff' }),
  Object.freeze({ id: 'coral', name: 'CORAL BANK', sub: '', region: 'sp5', accent: true }),
]);
export const sponsorRegion = (i) => REGION[SPONSORS[((i % SPONSORS.length) + SPONSORS.length) % SPONSORS.length].region];
export const regionAspect = (r) => r.w / r.h;

// uv (0..1, v up) of a canvas pixel position
export const uvOf = (x, y) => [x / ATLAS, 1 - y / ATLAS];
// [u0, v0, u1, v1] of a region: (u0,v0) bottom-left, (u1,v1) top-right.
// inset (px) keeps bilinear taps inside the region.
export function uvRect(r, inset = 1.5) {
  return [(r.x + inset) / ATLAS, 1 - (r.y + r.h - inset) / ATLAS, (r.x + r.w - inset) / ATLAS, 1 - (r.y + inset) / ATLAS];
}
// a sub-rectangle of a region, fractions fx0..fx1 / fy0..fy1 (y down)
export function uvSub(r, fx0, fy0, fx1, fy1) {
  return uvRect({ x: r.x + fx0 * r.w, y: r.y + fy0 * r.h, w: (fx1 - fx0) * r.w, h: (fy1 - fy0) * r.h }, 1);
}
export const uvCenter = (r) => uvOf(r.x + r.w / 2, r.y + r.h / 2);
export const PLAIN_UV = uvCenter(REGION.plain);
export const ACCENT_UV = uvCenter(REGION.accent);
export const DARK_UV = uvCenter(REGION.dark);

// ------------------------------------------------------------- logotype

// Geometric stroke glyphs on a unit box (x right, y down).
const GLYPHS = {
  T: { w: 0.78, d: (p) => (p.m(0, 0), p.l(1, 0), p.m(0.5, 0), p.l(0.5, 1)) },
  E: { w: 0.62, d: (p) => (p.m(1, 0), p.l(0, 0), p.l(0, 1), p.l(1, 1), p.m(0, 0.5), p.l(0.82, 0.5)) },
  N: { w: 0.74, d: (p) => (p.m(0, 1), p.l(0, 0), p.l(1, 1), p.l(1, 0)) },
  I: { w: 0.12, d: (p) => (p.m(0.5, 0), p.l(0.5, 1)) },
  S: {
    w: 0.66,
    d: (p) => (p.m(0.98, 0), p.l(0.3, 0), p.q(0, 0, 0, 0.25), p.q(0, 0.5, 0.3, 0.5), p.l(0.7, 0.5), p.q(1, 0.5, 1, 0.75), p.q(1, 1, 0.7, 1), p.l(0.02, 1)),
  },
  V: { w: 0.8, d: (p) => (p.m(0, 0), p.l(0.5, 1), p.l(1, 0)) },
  R: { w: 0.68, d: (p) => (p.m(0, 1), p.l(0, 0), p.l(0.68, 0), p.q(1, 0, 1, 0.26), p.q(1, 0.52, 0.68, 0.52), p.l(0, 0.52), p.m(0.5, 0.52), p.l(1, 1)) },
  O: {
    w: 0.86,
    d: (p) => (p.m(0.32, 0), p.l(0.68, 0), p.q(1, 0, 1, 0.32), p.l(1, 0.68), p.q(1, 1, 0.68, 1), p.l(0.32, 1), p.q(0, 1, 0, 0.68), p.l(0, 0.32), p.q(0, 0, 0.32, 0), p.z()),
  },
  P: { w: 0.64, d: (p) => (p.m(0, 1), p.l(0, 0), p.l(0.68, 0), p.q(1, 0, 1, 0.27), p.q(1, 0.54, 0.68, 0.54), p.l(0, 0.54)) },
  ' ': { w: 0.32, d: () => {} },
};

// Draw a word in the geometric face. (x, y) top-left of the cap height h;
// sw = stroke width (px); returns the advance.
function drawWord(g, text, x, y, h, sw, track = 0.16, draw = true) {
  let cx = x;
  for (const ch of text) {
    const gl = GLYPHS[ch] || GLYPHS[' '];
    const w = gl.w * h;
    if (draw && ch !== ' ') {
      const ix = cx + sw / 2;
      const iy = y + sw / 2;
      const iw = Math.max(w - sw, 0.001);
      const ih = h - sw;
      const P = (u, v) => [ix + u * iw, iy + v * ih];
      g.beginPath();
      gl.d({
        m: (u, v) => g.moveTo(...P(u, v)),
        l: (u, v) => g.lineTo(...P(u, v)),
        q: (a, b, u, v) => g.quadraticCurveTo(...P(a, b), ...P(u, v)),
        z: () => g.closePath(),
      });
      g.lineWidth = sw;
      g.stroke();
    }
    cx += w + track * h;
  }
  return cx - x - track * h;
}

// The emblem: a ring around a tennis-ball seam with a small sun spark.
export function paintEmblem(g, cx, cy, r, color) {
  g.save();
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = r * 0.13;
  g.beginPath();
  g.arc(cx, cy, r * 0.93, 0, Math.PI * 2);
  g.stroke();
  // ball and seam
  g.lineWidth = r * 0.09;
  g.beginPath();
  g.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
  g.stroke();
  g.save();
  g.beginPath();
  g.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
  g.clip();
  g.lineWidth = r * 0.075;
  g.beginPath();
  g.arc(cx - r * 0.78, cy, r * 0.5, -0.9, 0.9);
  g.stroke();
  g.beginPath();
  g.arc(cx + r * 0.78, cy, r * 0.5, Math.PI - 0.9, Math.PI + 0.9);
  g.stroke();
  g.restore();
  // four-point spark at the top right of the ring
  const sx = cx + r * 0.66;
  const sy = cy - r * 0.66;
  const s = r * 0.3;
  g.beginPath();
  g.moveTo(sx, sy - s);
  g.quadraticCurveTo(sx, sy, sx + s, sy);
  g.quadraticCurveTo(sx, sy, sx, sy + s);
  g.quadraticCurveTo(sx, sy, sx - s, sy);
  g.quadraticCurveTo(sx, sy, sx, sy - s);
  g.fill();
  g.restore();
}

// Emblem + "TENNISVR OPEN" fitted into a w × h box at (x, y) (centred).
// Used for the atlas and painted straight onto the court surround.
export function paintWordmark(g, x, y, w, h, color, { emblem = true, skew = -0.14 } = {}) {
  g.save();
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineJoin = 'miter';
  g.miterLimit = 3;
  g.lineCap = 'butt';
  const capH = h * 0.62;
  const heavy = capH * 0.2;
  const light = capH * 0.11;
  // measure
  const wa = drawWord(g, 'TENNISVR', 0, 0, capH, heavy, 0.15, false);
  const wb = drawWord(g, 'OPEN', 0, 0, capH, light, 0.2, false);
  const gap = capH * 0.42;
  const er = h * 0.46;
  const eGap = emblem ? er * 2 + capH * 0.45 : 0;
  const total = eGap + wa + gap + wb;
  const k = Math.min(1, (w * 0.96) / total);
  const ox = x + (w - total * k) / 2;
  const oy = y + h / 2;
  g.translate(ox, oy);
  g.scale(k, k);
  if (emblem) paintEmblem(g, er, 0, er, color);
  g.transform(1, 0, skew, 1, 0, 0);
  drawWord(g, 'TENNISVR', eGap, -capH / 2, capH, heavy, 0.15);
  drawWord(g, 'OPEN', eGap + wa + gap, -capH / 2, capH, light, 0.2);
  g.restore();
}

// --------------------------------------------------------------- the atlas

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// Seven-segment digit (for the speed display): segments a..g lit by mask.
const SEG = { 0: 0x3f, 1: 0x06, 2: 0x5b, 3: 0x4f, 4: 0x66, 5: 0x6d, 6: 0x7d, 7: 0x07, 8: 0x7f, 9: 0x6f, '-': 0x40 };
export function segDigit(g, ch, x, y, w, h, on, off) {
  const t = w * 0.18;
  const m = SEG[ch] ?? 0;
  const segs = [
    [x + t * 0.6, y, w - t * 1.2, t], // a
    [x + w - t, y + t * 0.6, t, h / 2 - t * 0.9], // b
    [x + w - t, y + h / 2 + t * 0.3, t, h / 2 - t * 0.9], // c
    [x + t * 0.6, y + h - t, w - t * 1.2, t], // d
    [x, y + h / 2 + t * 0.3, t, h / 2 - t * 0.9], // e
    [x, y + t * 0.6, t, h / 2 - t * 0.9], // f
    [x + t * 0.6, y + h / 2 - t / 2, w - t * 1.2, t], // g
  ];
  segs.forEach((s, i) => {
    g.fillStyle = m & (1 << i) ? on : off;
    g.fillRect(s[0], s[1], s[2], s[3]);
  });
}

// A partner's board in region r: its colours (or white on the accent: g is the coverage canvas then).
function paintSponsor(g, opaque, r, sp) {
  const { x, y, w, h } = r;
  const white = !opaque;
  const ink = white ? '#fff' : sp.ink;
  const mk = white ? '#fff' : sp.mark;
  g.save();
  if (opaque) {
    opaque(r);
    g.fillStyle = sp.bg;
    g.fillRect(x, y, w, h);
  }
  g.beginPath();
  g.rect(x + 1, y + 1, w - 2, h - 2);
  g.clip();
  const cy = y + h / 2;
  const mr = h * 0.33; // the mark's radius
  const mx = x + h * 0.62;
  g.fillStyle = mk;
  g.strokeStyle = mk;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (sp.id === 'nordvik') {
    // a watch face: a ring, two hands
    g.lineWidth = h * 0.07;
    g.beginPath();
    g.arc(mx, cy, mr, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(mx, cy);
    g.lineTo(mx, cy - mr * 0.7);
    g.moveTo(mx, cy);
    g.lineTo(mx + mr * 0.5, cy + mr * 0.25);
    g.stroke();
  } else if (sp.id === 'aurelia') {
    // a drop with a bubble
    g.beginPath();
    g.moveTo(mx, cy - mr * 1.15);
    g.bezierCurveTo(mx + mr * 0.2, cy - mr * 0.6, mx + mr * 0.85, cy - mr * 0.05, mx + mr * 0.85, cy + mr * 0.3);
    g.arc(mx, cy + mr * 0.3, mr * 0.85, 0, Math.PI);
    g.bezierCurveTo(mx - mr * 0.85, cy - mr * 0.05, mx - mr * 0.2, cy - mr * 0.6, mx, cy - mr * 1.15);
    g.fill();
    g.fillStyle = sp.bg;
    g.beginPath();
    g.arc(mx + mr * 0.25, cy + mr * 0.25, mr * 0.2, 0, Math.PI * 2);
    g.fill();
  } else if (sp.id === 'kestrel') {
    // a bird in two strokes (a swept chevron)
    g.lineWidth = h * 0.09;
    g.beginPath();
    g.moveTo(mx - mr * 1.1, cy - mr * 0.2);
    g.quadraticCurveTo(mx - mr * 0.3, cy + mr * 0.1, mx, cy + mr * 0.55);
    g.quadraticCurveTo(mx + mr * 0.35, cy - mr * 0.5, mx + mr * 1.2, cy - mr * 0.75);
    g.stroke();
  } else if (sp.id === 'volta') {
    // a bolt in a ring
    g.lineWidth = h * 0.06;
    g.beginPath();
    g.arc(mx, cy, mr, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(mx + mr * 0.15, cy - mr * 0.8);
    g.lineTo(mx - mr * 0.35, cy + mr * 0.1);
    g.lineTo(mx + mr * 0.05, cy + mr * 0.1);
    g.lineTo(mx - mr * 0.15, cy + mr * 0.8);
    g.lineTo(mx + mr * 0.4, cy - mr * 0.15);
    g.lineTo(mx, cy - mr * 0.15);
    g.closePath();
    g.fill();
  } else if (sp.id === 'peakline') {
    // two peaks
    g.beginPath();
    g.moveTo(mx - mr * 1.2, cy + mr * 0.7);
    g.lineTo(mx - mr * 0.35, cy - mr * 0.75);
    g.lineTo(mx + mr * 0.1, cy);
    g.lineTo(mx + mr * 0.5, cy - mr * 0.45);
    g.lineTo(mx + mr * 1.2, cy + mr * 0.7);
    g.closePath();
    g.fill();
  } else {
    // a shell: a fan of arcs
    g.lineWidth = h * 0.05;
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.arc(mx, cy + mr * 0.7, mr * (0.55 + 0.45 * k), Math.PI * 1.05, Math.PI * 1.95);
      g.stroke();
    }
  }
  // the wordmark (and its line, smaller), left-aligned after the mark, fitted to the board
  const tx = x + h * 1.35;
  const room = w - h * 1.35 - h * 0.3;
  const serif = sp.id === 'aurelia';
  const capH = h * (sp.sub ? 0.5 : 0.56);
  g.fillStyle = ink;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  const font = (px) => `${serif ? 'italic ' : ''}bold ${Math.round(px)}px ${serif ? 'Georgia, serif' : 'Helvetica, Arial, sans-serif'}`;
  if ('letterSpacing' in g) g.letterSpacing = serif ? '0px' : `${Math.round(h * 0.06)}px`;
  let px = capH * 1.35;
  g.font = font(px);
  let tw = g.measureText(sp.name).width;
  const subW = sp.sub ? room * 0.42 : 0;
  if (tw > room - subW) {
    px *= (room - subW) / tw;
    g.font = font(px);
    tw = g.measureText(sp.name).width;
  }
  const base = cy + px * 0.36;
  g.fillText(sp.name, tx, base);
  if (sp.sub) {
    g.fillStyle = white ? '#fff' : sp.mark;
    if ('letterSpacing' in g) g.letterSpacing = `${Math.round(h * 0.04)}px`;
    g.font = `bold ${Math.round(px * 0.42)}px Helvetica, Arial, sans-serif`;
    g.fillText(sp.sub.toUpperCase(), tx + tw + h * 0.25, base);
  }
  g.restore();
}

// The skyline's fronts, leaves and slates (crowns.js).
function paintCrownArt(g, opaque, R) {
  const rng = makeRng(4242); // (a stream of its own)
  const px = (v) => `rgb(${v | 0},${v | 0},${v | 0})`;
  {
    // (blind audit: "uniform striped boxes") four fronts, each its own rhythm, 128 x 160 px = 12.4 x 27 m at scale 1
    const r = R.city;
    opaque(r);
    const w = r.w / 4;
    const box = (x, y, bw, bh, c) => {
      g.fillStyle = c;
      g.fillRect(x, y, bw, bh);
    };
    const rgb = (v, b) => `rgb(${v | 0},${(v + b * 0.45) | 0},${Math.min(255, v + b) | 0})`; // (b: bluer, as glass)
    {
      // a glass curtain wall: the sky in it, brighter upward and in broad patches; thin mullions, a plant floor
      const x0 = r.x;
      for (let j = 0; j < 16; j++)
        for (let i = 0; i < 8; i++) {
          const patch = 22 * Math.sin(i * 0.9 + j * 0.35) * Math.sin(j * 0.21 + 1.2);
          const v = 146 + (15 - j) * 2.6 + patch + 14 * (rng() - 0.5) + (rng() < 0.05 ? -34 : 0);
          box(x0 + i * 16, r.y + j * 10, 16, 10, rgb(v, 34));
          box(x0 + i * 16, r.y + j * 10 + 8, 16, 2, rgb(v - 16, 24));
          if (i % 2 === 0) box(x0 + i * 16, r.y + j * 10, 2, 10, rgb(214, 10));
        }
      box(x0, r.y + 100, w, 9, rgb(132, 14));
      for (let i = 0; i < 32; i++) box(x0 + i * 4, r.y + 101, 2, 7, rgb(168, 12));
    }
    {
      // masonry: windows in pairs, a wide bay of three between them, sills, a string course every fourth floor
      const x0 = r.x + w;
      box(x0, r.y, w, r.h, px(232));
      for (let k = 0; k < 500; k++) box(x0 + rng() * (w - 6), r.y + rng() * (r.h - 2), 5, 1.5, px(220 + 24 * rng()));
      for (let j = 0; j < 10; j++) {
        const y = r.y + j * 16;
        for (const [x, ww] of [[7, 8], [18, 8], [36, 7], [46, 12], [61, 7], [79, 8], [90, 8], [108, 8], [118, 7]]) {
          const v = 78 + 62 * rng(); // (blind audit 11: windows darker, the nearest towers' fronts read)
          box(x0 + x - 1, y + 3, ww + 2, 11, px(208));
          box(x0 + x, y + 4, ww, 9, rgb(v, 18));
          box(x0 + x - 1, y + 13, ww + 2, 1.5, px(250));
          if (rng() < 0.3) box(x0 + x, y + 4, ww, 4, px(214)); // (a blind half down)
        }
        if (j % 4 === 3) box(x0, y + 14.5, w, 1.5, px(196));
      }
    }
    {
      // slabs and ribbon windows, cut by columns at uneven bays; balconies on one side
      const x0 = r.x + 2 * w;
      box(x0, r.y, w, r.h, px(226));
      for (let j = 0; j < 12; j++) {
        const y = r.y + j * 13.3;
        if (j === 7) continue; // (a blank plant floor)
        let x = 0;
        while (x < 84) {
          const ww = [18, 26, 12][Math.floor(rng() * 3)];
          box(x0 + x + 2, y + 4, Math.min(ww, 84 - x) - 3, 7, rgb(92 + 52 * rng(), 20));
          x += ww;
        }
        box(x0 + 88, y + 2, 38, 9, rgb(92 + 34 * rng(), 10));
        box(x0 + 87, y + 8, 40, 4, px(240));
      }
    }
    {
      // piers from the ground to the crown, two narrow and a broad one, dark slots and spandrels between
      const x0 = r.x + 3 * w;
      box(x0, r.y, w, r.h, px(236));
      for (const [x, ww] of [[5, 9], [18, 9], [36, 14], [55, 9], [68, 9], [86, 14], [105, 9], [117, 8]]) {
        for (let j = 0; j < 14; j++) {
          box(x0 + x, r.y + j * 11.5, ww, 8, rgb(82 + 56 * rng(), 18));
          box(x0 + x, r.y + j * 11.5 + 8, ww, 3.5, px(184));
        }
        box(x0 + x + ww, r.y, 1.5, r.h, px(206));
      }
    }
  }
  {
    // foliage: sprays of leaves, each lit on its crown and dark round its foot, the near ones over the far ones
    // (crowns.js lays it 3 m to the width and mirrors it: no light direction in it but in front to back)
    const r = R.leaves;
    opaque(r);
    g.save();
    g.beginPath();
    g.rect(r.x, r.y, r.w, r.h);
    g.clip();
    g.fillStyle = '#3b3d36';
    g.fillRect(r.x, r.y, r.w, r.h);
    const leaf = (x, y, s, v, a) => {
      g.fillStyle = `rgb(${v * 0.97 | 0},${v | 0},${v * (0.86 - 0.12 * (v / 255)) | 0})`;
      g.beginPath();
      g.ellipse(x, y, s, s * 0.52, a, 0, Math.PI * 2);
      g.fill();
    };
    for (let i = 0; i < 1500; i++) leaf(r.x + rng() * r.w, r.y + rng() * r.h, 2.5 + 2.5 * rng(), 62 + 46 * rng(), rng() * 3.14);
    const sprays = 120;
    for (let k = 0; k < sprays; k++) {
      const [cx, cy, R0] = [r.x + rng() * r.w, r.y + rng() * r.h, 11 + 13 * rng()];
      const front = 0.62 + (0.5 * k) / sprays; // (later: nearer, lighter)
      g.fillStyle = 'rgba(28,32,24,0.42)';
      g.beginPath();
      g.ellipse(cx + 1, cy + 3, R0 * 1.02, R0 * 0.88, 0, 0, Math.PI * 2);
      g.fill();
      for (let i = 0; i < 46; i++) {
        const t = i / 46; // from the rim in
        const a = rng() * 6.283;
        const d = R0 * (1.02 - 0.9 * t) * (0.75 + 0.35 * rng());
        leaf(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.85, 2.4 + 2.2 * rng(), Math.min(250, (96 + 118 * t + 44 * (rng() - 0.3)) * front), a + (rng() - 0.5) * 1.4);
      }
    }
    g.restore();
  }
  {
    const r = R.stone;
    opaque(r);
    const bw = r.w / 8;
    for (let j = 0; j < 5; j++)
      for (let i = 0; i < 9; i++) {
        const v = 214 + 34 * rng();
        const x = r.x + (i - (j % 2) * 0.5) * bw;
        const [x0, x1] = [Math.max(r.x, x), Math.min(r.x + r.w, x + bw)];
        if (x1 <= x0) continue;
        g.fillStyle = px(178);
        g.fillRect(x0, r.y + j * 6, x1 - x0, 6);
        g.fillStyle = px(v);
        g.fillRect(x0, r.y + j * 6, Math.max(0, x1 - x0 - (x1 < r.x + r.w ? 1 : 0)), 5);
        g.fillStyle = px(Math.min(255, v + 12));
        g.fillRect(x0, r.y + j * 6, Math.max(0, x1 - x0 - 1), 1);
      }
  }
  {
    const r = R.slates;
    opaque(r);
    g.fillStyle = '#8c8c8c';
    g.fillRect(r.x, r.y, r.w, r.h);
    for (let j = 0; j < 10; j++)
      for (let i = -1; i < 14; i++) {
        g.fillStyle = px(172 + 70 * rng());
        const x = r.x + i * 12 + (j % 2) * 6;
        const x0 = Math.max(r.x, x + 0.6);
        const x1 = Math.min(r.x + r.w, x + 11.4);
        if (x1 > x0) g.fillRect(x0, r.y + j * 16, x1 - x0, 14);
      }
  }
}

export function createAtlas() {
  const N = ATLAS;
  const col = makeCanvas(N, N);
  const cov = makeCanvas(N, N);
  const g = col.getContext('2d');
  const a = cov.getContext('2d');
  const rng = makeRng(808);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, N, N);
  a.fillStyle = '#000';
  a.fillRect(0, 0, N, N);
  const opaque = (r) => {
    a.fillStyle = '#fff';
    a.fillRect(r.x, r.y, r.w, r.h);
  };
  const R = REGION;
  opaque(R.plain);
  opaque(R.dark);
  g.fillStyle = '#08090b';
  g.fillRect(R.dark.x, R.dark.y, R.dark.w, R.dark.h);

  // logotype + emblem, white on accent (coverage only; colour stays white)
  paintWordmark(a, R.word.x + 24, R.word.y + 18, R.word.w - 48, R.word.h - 36, '#fff');
  paintEmblem(a, R.emblem.x + 128, R.emblem.y + 128, 104, '#fff');

  paintCrownArt(g, opaque, R);

  // net tape print
  opaque(R.tape);
  g.fillStyle = '#f1f1ec';
  g.fillRect(R.tape.x, R.tape.y, R.tape.w, R.tape.h);
  paintWordmark(g, R.tape.x + 40, R.tape.y + 6, R.tape.w - 80, R.tape.h - 12, '#1b2d55', { emblem: true });

  // the panel over the big board: a partner's (second audit: it was a painted clock that always said
  // 16:24 over an empty speed readout; the serve speed is on the courtside display)
  {
    const r = R.clock;
    opaque(r);
    g.fillStyle = '#0c1a30';
    g.fillRect(r.x, r.y, r.w, r.h);
    g.fillStyle = '#c9a24a';
    g.fillRect(r.x, r.y + r.h - 10, r.w, 10);
    // the kestrel (SPONSORS: a bird in two strokes), its name over what it is
    const mx = r.x + 104;
    const cy = r.y + r.h / 2 - 4;
    const mr = 62;
    g.save();
    g.strokeStyle = '#ffffff';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.lineWidth = 18;
    g.beginPath();
    g.moveTo(mx - mr * 1.1, cy - mr * 0.2);
    g.quadraticCurveTo(mx - mr * 0.3, cy + mr * 0.1, mx, cy + mr * 0.55);
    g.quadraticCurveTo(mx + mr * 0.35, cy - mr * 0.5, mx + mr * 1.2, cy - mr * 0.75);
    g.stroke();
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    const line = (text, y, px, room, ink) => {
      g.fillStyle = ink;
      g.font = `bold ${px}px Helvetica, Arial, sans-serif`;
      const w = g.measureText(text).width;
      if (w > room) g.font = `bold ${Math.floor((px * room) / w)}px Helvetica, Arial, sans-serif`;
      g.fillText(text, r.x + 206, y);
    };
    line('KESTREL', cy - 4, 74, 290, '#ffffff');
    line('AIR', cy + 66, 74, 290, '#ffffff');
    g.restore();
  }

  // planter: flowers seen from above, and the leafy front lip
  {
    const r = R.flowers;
    opaque(r);
    g.fillStyle = '#2e4a22';
    g.fillRect(r.x, r.y, r.w, r.h);
    const pal = ['#f4f1ea', '#f4f1ea', '#d8344a', '#e8758a', '#f7d9e0', '#c22d3a'];
    for (let i = 0; i < 900; i++) {
      const x = r.x + 2 + rng() * (r.w - 4);
      const y = r.y + 2 + rng() * (r.h - 4);
      const leaf = rng() < 0.55;
      g.fillStyle = leaf ? (rng() < 0.5 ? '#3f6a2c' : '#22381a') : pal[Math.floor(rng() * pal.length)];
      g.beginPath();
      g.arc(x, y, leaf ? 2 + rng() * 3 : 1.5 + rng() * 2.2, 0, Math.PI * 2);
      g.fill();
    }
    const f = R.foliage;
    opaque(f);
    g.fillStyle = '#26401d';
    g.fillRect(f.x, f.y, f.w, f.h);
    for (let i = 0; i < 700; i++) {
      const x = f.x + 2 + rng() * (f.w - 4);
      const t = rng();
      const y = f.y + 2 + t * t * (f.h - 4);
      const flower = t < 0.35 && rng() < 0.35;
      g.fillStyle = flower ? pal[Math.floor(rng() * pal.length)] : rng() < 0.5 ? '#3d6a2a' : '#1d3216';
      g.beginPath();
      g.ellipse(x, y, 2 + rng() * 3, 3 + rng() * 4, rng() * 3, 0, Math.PI * 2);
      g.fill();
    }
  }

  // flags (opaque): navy with emblem, coral with logotype band, white with navy emblem
  {
    const f0 = R.flag0;
    opaque(f0);
    g.fillStyle = '#16294f';
    g.fillRect(f0.x, f0.y, f0.w, f0.h);
    paintEmblem(g, f0.x + f0.w * 0.45, f0.y + f0.h / 2, f0.h * 0.32, '#f2f2ee');
    const f1 = R.flag1;
    opaque(f1);
    g.fillStyle = '#e8613f';
    g.fillRect(f1.x, f1.y, f1.w, f1.h);
    g.fillStyle = '#f6f2ea';
    g.fillRect(f1.x, f1.y + f1.h * 0.36, f1.w, f1.h * 0.28);
    paintWordmark(g, f1.x + 10, f1.y + f1.h * 0.37, f1.w - 30, f1.h * 0.26, '#16294f', { emblem: false });
    const f2 = R.flag2;
    opaque(f2);
    g.fillStyle = '#f4f3ee';
    g.fillRect(f2.x, f2.y, f2.w, f2.h);
    g.fillStyle = '#16294f';
    g.fillRect(f2.x, f2.y + f2.h - 22, f2.w, 22);
    paintEmblem(g, f2.x + f2.w * 0.45, f2.y + f2.h * 0.44, f2.h * 0.27, '#16294f');
  }

  // tunnel header, camera banner, section numbers: white on accent
  a.fillStyle = '#fff';
  a.textAlign = 'center';
  a.textBaseline = 'middle';
  a.font = 'bold 40px sans-serif';
  if ('letterSpacing' in a) a.letterSpacing = '6px';
  a.fillText('PLAYERS', R.players.x + R.players.w / 2, R.players.y + R.players.h / 2 + 2);
  paintWordmark(a, R.camera.x + 10, R.camera.y + 14, R.camera.w - 20, R.camera.h - 28, '#fff');
  a.font = 'bold 44px sans-serif';
  if ('letterSpacing' in a) a.letterSpacing = '2px';
  for (let i = 0; i < 8; i++) {
    a.fillText(String(101 + i), R.sections.x + 64 + i * 128, R.sections.y + 34);
    a.fillRect(R.sections.x + 34 + i * 128, R.sections.y + 58, 60, 3);
  }
  // the seats: the accent colour shows through; black coverage darkens the gaps between them and
  // under the lip, white coverage lights the moulded edge
  {
    const r = R.seats;
    const w = r.w / 8;
    g.fillStyle = '#000';
    g.fillRect(r.x, r.y, r.w, r.h);
    a.fillStyle = 'rgb(205,205,205)';
    a.fillRect(r.x, r.y, r.w, r.h);
    for (let i = 0; i < 8; i++) {
      const x = r.x + i * w;
      a.fillStyle = 'rgb(20,20,20)';
      rr(a, x + 5, r.y + 3, w - 10, r.h + 12, 12);
      a.save();
      a.beginPath();
      a.rect(r.x, r.y, r.w, r.h);
      a.clip();
      rr(a, x + 5, r.y + 3, w - 10, r.h + 12, 12);
      a.fill();
      // the scooped middle, a little deeper toward the seat
      const gr = a.createLinearGradient(0, r.y + 10, 0, r.y + r.h);
      gr.addColorStop(0, 'rgb(20,20,20)');
      gr.addColorStop(1, 'rgb(95,95,95)');
      a.fillStyle = gr;
      rr(a, x + 12, r.y + 11, w - 24, r.h + 4, 9);
      a.fill();
      a.restore();
    }
  }
  // the partners' marks (polish pass 2)
  for (const sp of SPONSORS) paintSponsor(sp.accent ? a : g, sp.accent ? null : opaque, R[sp.region], sp);

  // ---- combine: rgb from col, alpha from cov, rows flipped so v = 1 - y/N
  const ci = g.getImageData(0, 0, N, N).data;
  const ai = a.getImageData(0, 0, N, N).data;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    const src = y * N * 4;
    const dst = (N - 1 - y) * N * 4;
    for (let x = 0; x < N * 4; x += 4) {
      data[dst + x] = ci[src + x];
      data[dst + x + 1] = ci[src + x + 1];
      data[dst + x + 2] = ci[src + x + 2];
      data[dst + x + 3] = ai[src + x];
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  tex.name = 'venue-atlas';
  return tex;
}
