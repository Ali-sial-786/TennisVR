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
import { hypot2, hypot3 } from '../physics/hypot.js';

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

// ---------------------------------------------------------------------------
// Round 8: your own shadows in first person (the presenter draws them while a
// person plays: 2 draws, both MeshBasicMaterial + map like the bodies' blob,
// so no new program).
//   body    a head-tracked blob under the headset, cast like a player's blob
//           (castPlayerShadow at golden hour and night, the Day stretch
//           otherwise); see humanBlob below
//   racket  the racket's own shadow: one quad whose texture is the frame's
//           ring, a lighter string bed and the throat (racketShadowTexture),
//           placed by projecting the racket's head centre and its two in-plane
//           axes along the session's light onto the court (racketShadowPose).
//           It is the depth cue for a contact: you judge how far the ball is
//           above the court by its shadow, and the racket's against it.

// The racket's shadow. Its quad covers the racket's plane from y0 to y1
// (racket frame, m: the shaft just above the hand to past the tip) and
// `width` across; `opacity` at full strength (Day; the session's shadow
// opacity scales it), fading out as the head rises from fadeY[0] to fadeY[1]
// (m above the court: a serve's contact is up there, and a shadow that far
// below is soft and faint) and as a projected axis stretches past
// stretch[0] .. stretch[1] times its length (a grazing projection: a long
// smear). Night: straight down under the banks, `night` x as dark and
// `nightGrow` x as big (the floodlights' soft, four-way shadow).
export const RACKET_SHADOW = Object.freeze({ y0: 0.2, y1: 0.71, width: 0.3, opacity: 0.38, fadeY: Object.freeze([1.6, 2.4]), stretch: Object.freeze([2.4, 4.0]), night: 0.55, nightGrow: 1.12, lift: 0.004 });
const RW = 64;
const RH = 128;
let _racketTex = null;
// 64 x 128 alpha (black): the frame's ring (head 0.337 x 0.262 m outside)
// full, the string bed 0.45 (strings let light through), the throat's two
// arms and the shaft; edges softened by ~5 mm (a sun's penumbra at a metre
// and the frame's depth turning).
export function racketShadowTexture() {
  if (_racketTex) return _racketTex;
  const data = racketShadowAlpha();
  const tex = new THREE.DataTexture(data, RW, RH, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _racketTex = tex;
  return tex;
}
const smoothEdge = (d, hw, soft) => (d <= hw ? 1 : d >= hw + soft ? 0 : 1 - (d - hw) / soft);
function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - ax - vx * t, py - ay - vy * t);
}
// The texture's RGBA bytes (exported for tests: the frame is dark, the bed lighter, the corners clear).
export function racketShadowAlpha() {
  const S = RACKET_SHADOW;
  const cy = 0.5105;
  const ha = 0.1685;
  const hb = 0.131;
  const data = new Uint8Array(RW * RH * 4);
  for (let j = 0; j < RH; j++) {
    const y = S.y0 + ((j + 0.5) / RH) * (S.y1 - S.y0);
    for (let i = 0; i < RW; i++) {
      const x = (((i + 0.5) / RW) - 0.5) * S.width;
      // distance to the hoop's centre line, near enough for an ellipse this round
      const ex = x / hb;
      const ey = (y - cy) / ha;
      const r = Math.hypot(ex, ey);
      const scale = r > 1e-6 ? Math.hypot(x, y - cy) / r : hb;
      const dRing = Math.abs(r - 1) * scale;
      let a = smoothEdge(dRing, 0.0075, 0.006);
      if (r < 1) a = Math.max(a, 0.45);
      // the throat's arms (racketSpec throat: 0.0045, 0.238 -> 0.0733, 0.371) and the bridge
      const ax = Math.abs(x);
      a = Math.max(a, smoothEdge(segDist(ax, y, 0.0045, 0.238, 0.0733, 0.371), 0.0065, 0.005));
      // the shaft into the hand, fading out at its foot
      if (y < 0.245) a = Math.max(a, smoothEdge(ax, 0.011, 0.005) * Math.min(1, Math.max(0, (y - S.y0) / 0.03)));
      const k = (j * RW + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = 0;
      data[k + 3] = Math.round(255 * Math.min(1, a));
    }
  }
  return data;
}

// Place the racket's shadow quad (a 1 x 1 plane in its XY plane) for a racket
// at `racket` (its world matrix: x across the head, y along the handle, z the
// string normal), lit from `light` ([x, y, z] toward the light, unit; y > 0)
// onto the court plane y = ground. Writes the quad's matrix into `out` and
// returns its strength (0 .. 1: the fades above; the caller multiplies the
// session's opacity in). No allocation.
export function racketShadowPose(out, racket, light, ground = 0, grow = 1) {
  const S = RACKET_SHADOW;
  const e = racket.elements;
  const lx = light[0];
  const ly = Math.max(0.05, light[1]);
  const lz = light[2];
  const W = S.width * grow;
  const L = (S.y1 - S.y0) * grow;
  const yc = (S.y0 + S.y1) / 2;
  // the quad's centre and the head's centre, in the world
  const qx = e[12] + e[4] * yc;
  const qy = e[13] + e[5] * yc;
  const qz = e[14] + e[6] * yc;
  const headY = e[13] + e[5] * 0.5105;
  // project along the light onto y = ground
  const tq = (qy - ground) / ly;
  const cx = qx - lx * tq;
  const cz = qz - lz * tq;
  // the in-plane axes (unit in the racket frame), projected
  let Xx = e[0] - (lx * e[1]) / ly;
  let Xz = e[2] - (lz * e[1]) / ly;
  const Yx = e[4] - (lx * e[5]) / ly;
  const Yz = e[6] - (lz * e[5]) / ly;
  // (round 9: hypot2 / hypot3, the builtin's results without its per-call allocation)
  const sx = hypot2(Xx, Xz) / Math.max(1e-6, hypot3(e[0], e[1], e[2]));
  const sy = hypot2(Yx, Yz) / Math.max(1e-6, hypot3(e[4], e[5], e[6]));
  // the quad faces up whichever way the racket turns (its texture is symmetric across)
  if (Xz * Yx - Xx * Yz < 0) {
    Xx = -Xx;
    Xz = -Xz;
  }
  const o = out.elements;
  o[0] = Xx * W;
  o[1] = 0;
  o[2] = Xz * W;
  o[3] = 0;
  o[4] = Yx * L;
  o[5] = 0;
  o[6] = Yz * L;
  o[7] = 0;
  o[8] = 0;
  o[9] = 1;
  o[10] = 0;
  o[11] = 0;
  o[12] = cx;
  o[13] = ground + S.lift;
  o[14] = cz;
  o[15] = 1;
  const st = Math.max(sx, sy);
  const fh = 1 - smooth01((headY - S.fadeY[0]) / (S.fadeY[1] - S.fadeY[0]));
  const fs = 1 - smooth01((st - S.stretch[0]) / (S.stretch[1] - S.stretch[0]));
  return headY < ground ? 0 : fh * fs;
}
const smooth01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// The racket's shadow mesh (hidden; the presenter shows and places it).
export function createRacketShadow() {
  const g = new THREE.PlaneGeometry(1, 1);
  const m = new THREE.MeshBasicMaterial({
    map: racketShadowTexture(),
    color: 0x000000,
    transparent: true,
    opacity: RACKET_SHADOW.opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'racket-shadow';
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false; // (its matrix is written each frame; the 1 x 1 plane's bounds would be wrong)
  mesh.visible = false;
  return mesh;
}

// The light a session's racket shadow is cast by ([x, y, z] toward it):
// Day and golden hour their sun, night straight down.
export function racketShadowLight(session) {
  return session && session.shadow.cross ? NIGHT_DOWN : session ? session.light.sunDir : null;
}
const NIGHT_DOWN = Object.freeze([0, 1, 0]);
