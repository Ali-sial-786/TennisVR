// Canvas texture helpers for the world: seeded randomness, tileable noise and
// small painting utilities. Every texture in the game is generated here at
// load time, so there are no image files to fetch and colours stay in sync
// with SURFACES in constants.js.
import * as THREE from 'three';

// Deterministic RNG (mulberry32) so the court looks the same every load.
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Tileable 2-D value noise: a grid of random values with period `period`,
// smoothly interpolated. fbm() sums octaves; everything wraps at the edges so
// the result can be used with RepeatWrapping.
export function makeTileNoise(period, rng) {
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  const s = (t) => t * t * (3 - 2 * t);
  return function noise(x, y) {
    // x, y in grid units, wrapped to the period
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = s(x - xi);
    const fy = s(y - yi);
    const x0 = ((xi % period) + period) % period;
    const y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const a = g[y0 * period + x0];
    const b = g[y0 * period + x1];
    const c = g[y1 * period + x0];
    const d = g[y1 * period + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

// Fractal noise over a size×size tile (0..1), wrapping seamlessly.
export function fbmTile(size, baseCells, octaves, rng, gain = 0.5) {
  const out = new Float32Array(size * size);
  const layers = [];
  for (let o = 0; o < octaves; o++) layers.push(makeTileNoise(baseCells << o, rng));
  let norm = 0;
  for (let o = 0, amp = 1; o < octaves; o++, amp *= gain) norm += amp;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (let o = 0, amp = 1; o < octaves; o++, amp *= gain) {
        const cells = baseCells << o;
        v += amp * layers[o]((x / size) * cells, (y / size) * cells);
      }
      out[y * size + x] = v / norm;
    }
  }
  return out;
}

export function canvasTexture(canvas, { srgb = true, repeat = false, anisotropy = 4, mipmaps = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  t.generateMipmaps = mipmaps;
  t.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

export const hex = (c) => '#' + c.toString(16).padStart(6, '0');

// Scale an 0xRRGGBB colour's brightness (sRGB space, good enough for paint).
export function shade(c, k, alpha = 1) {
  const r = Math.min(255, Math.max(0, Math.round(((c >> 16) & 255) * k)));
  const g = Math.min(255, Math.max(0, Math.round(((c >> 8) & 255) * k)));
  const b = Math.min(255, Math.max(0, Math.round((c & 255) * k)));
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

export function mixHex(a, b, t) {
  const ch = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

// Soft round blob (radial gradient) — the workhorse for wear, dirt, shadows.
export function blob(g, x, y, rx, ry, color, alpha, rot = 0) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(rx, ry);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, color.replace('A', alpha));
  gr.addColorStop(1, color.replace('A', 0));
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

// A small tileable grain pattern drawn over large canvases (cheaper than a
// per-pixel loop over millions of pixels).
export function grainPattern(g, size, rng, strength, mono = true) {
  const c = makeCanvas(size, size);
  const cg = c.getContext('2d');
  const img = cg.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = rng();
    const dark = v < 0.5;
    const a = Math.abs(v - 0.5) * 2 * strength * 255;
    const lum = dark ? 0 : 255;
    img.data[i * 4] = mono ? lum : lum;
    img.data[i * 4 + 1] = lum;
    img.data[i * 4 + 2] = lum;
    img.data[i * 4 + 3] = a;
  }
  cg.putImageData(img, 0, 0);
  return g.createPattern(c, 'repeat');
}
