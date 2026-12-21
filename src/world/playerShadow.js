// A player's blob shadow in a time-of-day session other than Day
// (timeOfDay.js SESSIONS[t].shadow; the presenter's _sunShadow hands it
// here; Day keeps its own code there, unchanged):
//   golden hour  the Day shadow's shape along the low sun: longer (1.75 m of
//                body at 2.25 m of shadow per metre) and a little lighter; in
//                the stands' shade (the session's half-space) only a soft blob
//                under the feet
//   night        four faint shadows crossing under the feet, one from each
//                floodlight bank (the court's axes), in the same quad and draw:
//                the body's material gets a 64 x 64 four-lobe texture instead
//                of its round blob (same format: no program change)
import * as THREE from 'three';
import { planeLit } from './timeOfDay.js';

const N = 64;
let _cross = null;
// four soft lobes from the centre along +x, -x, +z, -z, widening and fading
// with distance (a long bank's penumbra), and the feet's contact darkening
export function crossShadowTexture() {
  if (_cross) return _cross;
  const data = new Uint8Array(N * N * 4);
  const lobes = [
    [1, 0, 0.3],
    [-1, 0, 0.27],
    [0, 1, 0.32],
    [0, -1, 0.25],
  ];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = ((x + 0.5) / N) * 2 - 1;
      const v = ((y + 0.5) / N) * 2 - 1;
      let a = 0.55 * Math.exp(-(u * u + v * v) / (2 * 0.075 * 0.075));
      for (const [dx, dz, k] of lobes) {
        const along = u * dx + v * dz; // 0 at the feet .. 1 at the quad's edge
        const across = Math.abs(u * dz - v * dx);
        if (along < -0.1) continue;
        const w = 0.09 + 0.1 * Math.max(0, along);
        const fall = Math.pow(Math.max(0, 1 - Math.max(0, along) / 0.95), 0.9) * Math.min(1, (along + 0.1) / 0.18);
        a += k * fall * Math.exp(-(across * across) / (2 * w * w));
      }
      const i = (y * N + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
      data[i + 3] = Math.round(255 * Math.min(0.85, a));
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  _cross = tex;
  return tex;
}

// Lobe length (m beyond the feet) of the night shadows: a 1.75 m body under
// banks about 40 degrees up.
export const CROSS_REACH = 1.25;

// sh: the body's shadow mesh (its position, scale and opacity as the body
// set them this frame); cast: the session's shadow values.
export function castPlayerShadow(sh, cast) {
  const m = sh.material;
  if (!sh.userData.blobMap) sh.userData.blobMap = m.map;
  if (cast.cross) {
    const map = crossShadowTexture();
    if (m.map !== map) m.map = map;
    const size = 2 * (CROSS_REACH + 0.25);
    sh.rotation.set(0, 0, 0);
    sh.scale.set(size, 1, size);
    m.opacity = Math.min(0.95, m.opacity * 2.1 * cast.opacity);
  } else {
    if (m.map !== sh.userData.blobMap) m.map = sh.userData.blobMap;
    // golden hour: in the stands' shade only the sky's soft blob under the feet
    const lit = cast.plane[2] > 0 ? planeLit(sh.position.x, 0, sh.position.z, cast.plane, 0.6) : 1;
    const len = 1.75 * cast.perM * lit;
    const across = Math.max(0.42, Math.min(sh.scale.x, sh.scale.z) * 0.9);
    sh.position.x += cast.dir[0] * len * 0.5;
    sh.position.z += cast.dir[1] * len * 0.5;
    sh.rotation.set(0, Math.atan2(cast.dir[0], cast.dir[1]), 0);
    sh.scale.set(across, 1, across + len);
    m.opacity = Math.min(0.62, m.opacity * 1.45) * cast.opacity * (0.65 + 0.35 * lit);
  }
  sh.updateMatrix();
  sh.updateMatrixWorld();
}

// Back to the round blob (a switch to Day: the presenter's own code takes over).
export function restorePlayerShadow(sh) {
  if (sh && sh.userData.blobMap && sh.material.map !== sh.userData.blobMap) sh.material.map = sh.userData.blobMap;
}
