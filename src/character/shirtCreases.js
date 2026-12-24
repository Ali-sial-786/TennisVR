// The shirt's creases (blind audit: "sharper main shirt creases"). The body's vertices, a hand apart, carry the cloth's
// broad folds (bodyMesh.js clothFold); these are the sharp ones, a height field over the garment as it was cut (the
// bind pose, so they go with the cloth): from each armpit across the ribs, gathers from the flanks over the waist, a
// pull from each shoulder. No two alike, each with one steep side. As a texture of slopes, not a sum of terms in the
// shader: one fetch, and its mipmaps take the detail away with distance. The bodies' one material reads it
// (charShade.js addBodySkin), front and back alike.
import * as THREE from 'three';

export const CREASE = Object.freeze({ size: 256, x: 0.27, y0: 0.95, y1: 1.56, height: 0.0034, slope: 0.7 });
// [start x, y, the bend's x, y, end x, y (m, the reference body), depth, width (m)]
const LINES = [
  [0.166, 1.392, 0.1, 1.345, 0.04, 1.338, 1, 0.011],
  [0.172, 1.362, 0.12, 1.285, 0.055, 1.232, 0.95, 0.013],
  [0.172, 1.325, 0.148, 1.22, 0.112, 1.14, 0.7, 0.012],
  [-0.166, 1.396, -0.09, 1.365, -0.015, 1.3, 1, 0.012],
  [-0.172, 1.35, -0.13, 1.262, -0.07, 1.165, 0.95, 0.012],
  [-0.173, 1.295, -0.152, 1.2, -0.128, 1.115, 0.6, 0.011],
  [0.174, 1.162, 0.11, 1.102, 0.035, 1.093, 0.9, 0.012],
  [0.174, 1.1, 0.12, 1.052, 0.07, 1.048, 0.7, 0.01],
  [-0.172, 1.205, -0.1, 1.142, -0.005, 1.132, 0.95, 0.012],
  [-0.173, 1.122, -0.11, 1.083, -0.045, 1.035, 0.8, 0.011],
  [-0.178, 1.06, -0.13, 1.028, -0.085, 1.0, 0.6, 0.01],
  [0.03, 1.21, 0.046, 1.1, 0.034, 0.985, 0.5, 0.016],
  [-0.062, 1.11, -0.05, 1.035, -0.062, 0.975, 0.45, 0.014],
  [0.125, 1.5, 0.08, 1.462, 0.046, 1.395, 0.55, 0.012],
  [-0.135, 1.492, -0.1, 1.44, -0.035, 1.418, 0.55, 0.012],
  [0.192, 1.452, 0.226, 1.436, 0.246, 1.39, 0.7, 0.009],
  [-0.194, 1.44, -0.222, 1.42, -0.25, 1.4, 0.7, 0.009],
  [0.205, 1.398, 0.226, 1.386, 0.236, 1.362, 0.5, 0.008],
];

const ease = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function heights(n) {
  const h = new Float32Array(n * n);
  const [sx, sy] = [(2 * CREASE.x) / n, (CREASE.y1 - CREASE.y0) / n];
  for (const [ax, ay, bx, by, cx, cy, depth, w] of LINES) {
    // (the line as short straight steps; a texel takes the nearest one)
    const best = new Map();
    const N = 60;
    for (let q = 0; q <= N; q++) {
      const t = q / N;
      const px = (1 - t) * (1 - t) * ax + 2 * t * (1 - t) * bx + t * t * cx;
      const py = (1 - t) * (1 - t) * ay + 2 * t * (1 - t) * by + t * t * cy;
      const tx = (1 - t) * (bx - ax) + t * (cx - bx);
      const ty = (1 - t) * (by - ay) + t * (cy - by);
      const tl = Math.hypot(tx, ty);
      const r = 3 * w;
      for (let j = Math.max(0, Math.floor((py - r - CREASE.y0) / sy)); j <= Math.min(n - 1, (py + r - CREASE.y0) / sy); j++)
        for (let i = Math.max(0, Math.floor((px - r + CREASE.x) / sx)); i <= Math.min(n - 1, (px + r + CREASE.x) / sx); i++) {
          const dx = (i + 0.5) * sx - CREASE.x - px;
          const dy = (j + 0.5) * sy + CREASE.y0 - py;
          const d = Math.hypot(dx, dy);
          const k = j * n + i;
          const was = best.get(k);
          if (was && was[0] <= d) continue;
          const side = (tx * dy - ty * dx) / tl; // + one side of the line, - the other
          const u = d / ((side * Math.sign(ax) > 0 ? 1.7 : 0.55) * w);
          best.set(k, [d, depth * Math.exp(-u * u) * ease(0, 0.14, t) * (1 - ease(0.4, 1, t))]);
        }
    }
    for (const [k, v] of best) h[k] = Math.max(h[k], v[1]) + 0.3 * Math.min(h[k], v[1]);
  }
  return h;
}

let shared = null;
export function creaseTexture() {
  if (shared) return shared;
  const n = CREASE.size;
  const h = heights(n);
  const [sx, sy] = [(2 * CREASE.x) / n, (CREASE.y1 - CREASE.y0) / n];
  const data = new Uint8Array(n * n * 4).fill(128);
  const put = (s) => Math.round(128 + 127 * Math.max(-1, Math.min(1, s / CREASE.slope)));
  // (the outermost texels stay flat: everything that is not the shirt reads those)
  for (let j = 2; j < n - 2; j++)
    for (let i = 2; i < n - 2; i++) {
      const o = (j * n + i) * 4;
      data[o] = put((CREASE.height * (h[j * n + i + 1] - h[j * n + i - 1])) / (2 * sx));
      data[o + 1] = put((CREASE.height * (h[(j + 1) * n + i] - h[(j - 1) * n + i])) / (2 * sy));
    }
  shared = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  shared.minFilter = THREE.LinearMipmapLinearFilter;
  shared.magFilter = THREE.LinearFilter;
  shared.generateMipmaps = true;
  shared.anisotropy = 2;
  shared.needsUpdate = true;
  return shared;
}
