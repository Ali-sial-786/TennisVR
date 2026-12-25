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
import { SUN_DIR, BALL_KIDS } from './layout.js';
import { courtSun } from './sunlight.js';
import { RIG } from './officials.js';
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

// Day's cast (the session's own has no values: the ball view keeps Day's): the
// baked shadows' sun, and the stand's shade over the right of the court.
const GROUND = Math.hypot(SUN_DIR.x, SUN_DIR.z);
export const DAY_CAST = Object.freeze({ dir: Object.freeze([-SUN_DIR.x / GROUND, -SUN_DIR.z / GROUND]), perM: GROUND / SUN_DIR.y, plane: Object.freeze([0, 0, 0, 0]), opacity: 1, cross: false, day: true });

// sh: the body's shadow mesh (its position, scale and opacity as the body
// set them this frame); cast: the session's shadow values; tall: the body's height (m).
export function castPlayerShadow(sh, cast, tall = 1.75) {
  const m = sh.material;
  if (!sh.userData.blobMap) sh.userData.blobMap = m.map;
  if (cast.cross) {
    const map = crossShadowTexture();
    if (m.map !== map) m.map = map;
    const size = 2 * (CROSS_REACH + 0.25) * (tall / 1.75);
    sh.rotation.set(0, 0, 0);
    sh.scale.set(size, 1, size);
    m.opacity = Math.min(0.95, m.opacity * 2.1 * cast.opacity);
  } else {
    if (m.map !== sh.userData.blobMap) m.map = sh.userData.blobMap;
    // golden hour: in the stands' shade only the sky's soft blob under the feet
    const lit = cast.plane[2] > 0 ? planeLit(sh.position.x, 0, sh.position.z, cast.plane, 0.6) : cast.day ? courtSun(sh.position.x, sh.position.z) : 1;
    const len = tall * cast.perM * lit;
    // (in the sun as wide as the silhouette is drawn, in the shade the blob's own)
    const blob = Math.max(0.42, Math.min(sh.scale.x, sh.scale.z) * 0.9);
    const across = blob + ((BODY_SHADOW.width * tall) / 1.75 - blob) * lit;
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

// The shadows' material: black, its alpha from the map (the bodies' blob program).
function shadowMaterial(map, opacity, vertexColors = false) {
  return new THREE.MeshBasicMaterial({
    map,
    color: 0x000000,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertexColors,
  });
}

// The racket's shadow mesh (hidden; the presenter shows and places it).
// (round 9: the presenter draws it through ShadowQuads below; this mesh is
// only where it is placed)
export function createRacketShadow() {
  const g = new THREE.PlaneGeometry(1, 1);
  const m = shadowMaterial(racketShadowTexture(), RACKET_SHADOW.opacity);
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

// ---------------------------------------------------------------------------
// Round 9 (docs/dev/reports/perf.md "Draw calls"): the shadows on the court
// in ONE draw. Your blob, your racket's shadow and the far player's blob were
// three meshes, three draws per eye in every rally frame. Here they are three
// quads of one mesh: a 128 x 128 atlas holds the three alpha maps (the
// racket's 64 x 128 on the left, the round blob and night's four-lobe cross
// stacked on the right, each region on a 64-texel boundary, so no mip level
// above 1 x 1 mixes two regions and every region's border is clear), and
// each quad carries its own strength in a vertex alpha (the meshes'
// opacity). The look is the same: same textures, same black, same blend;
// only the draw order among the three is fixed (far blob, your blob, the
// racket's on top, as their render orders had it). The presenter places the
// old meshes as before (castPlayerShadow, racketShadowPose) and copies them in
// with setFrom* each frame: no allocation.
// (Polish pass 2) A fourth region, 64 x 128: a standing player's silhouette
// (bodyShadowAlpha) for a sun shadow, which a stretched blob only suggested:
// the feet's dark contact, the legs, the torso, the head at the far end,
// softer the farther from the feet (the penumbra). (Venue pass 5) And a fifth,
// 64 x 128: a limb's soft bar, for the arms. (Perf pass 7) And a sixth, 64 x 64: the ball's, which was a mesh, a
// texture and a draw per eye of its own. The atlas is 320 x 128.
export const SHADOW_ATLAS = Object.freeze({ size: 320, height: 128, racket: Object.freeze([0, 0, 64, 128]), blob: Object.freeze([64, 0, 64, 64]), cross: Object.freeze([64, 64, 64, 64]), body: Object.freeze([128, 0, 64, 128]), limb: Object.freeze([192, 0, 64, 128]), ball: Object.freeze([256, 0, 64, 64]) });
const REGIONS = [SHADOW_ATLAS.racket, SHADOW_ATLAS.blob, SHADOW_ATLAS.cross, SHADOW_ATLAS.body, SHADOW_ATLAS.limb, SHADOW_ATLAS.ball];
export const REGION = Object.freeze({ racket: 0, blob: 1, cross: 2, body: 3, limb: 4, ball: 5 });
// the silhouette's feet and the top of its head in the region (texture v, the
// head's end at 0, clear margins past both), the width it is drawn across (m,
// of a 1.75 m body) and the stretch (length / width) above which a blob is
// drawn as the silhouette
export const BODY_SHADOW = Object.freeze({ feetV: 0.86, headV: 0.1, width: 0.92, minStretch: 1.6 });
const BW = 64;
const BH = 128;
// A standing body's outline as the sun draws it on the court (venue pass 5:
// it was a box with a square head): [height 0..1, half-width m], one smooth
// curve from the ankles over hips, waist and shoulders into the neck, a gap
// between the legs that closes at the crotch, and the head, softer the
// farther from the feet (the penumbra).
const OUTLINE = [
  [0, 0.15],
  [0.1, 0.15],
  [0.28, 0.165],
  [0.42, 0.178],
  [0.52, 0.176],
  [0.61, 0.165],
  [0.71, 0.186],
  [0.785, 0.212],
  [0.815, 0.19],
  [0.845, 0.1],
  [0.87, 0.062],
  [1, 0.05],
];
export function bodyShadowAlpha() {
  const data = new Uint8Array(BW * BH * 4);
  const g = (x, s) => Math.exp(-(x * x) / (2 * s * s));
  const { feetV: F, headV: T, width } = BODY_SHADOW;
  const half = (h) => {
    let i = 0;
    while (i < OUTLINE.length - 2 && OUTLINE[i + 1][0] < h) i++;
    const [h0, w0] = OUTLINE[i];
    const [h1, w1] = OUTLINE[i + 1];
    const u = Math.max(0, Math.min(1, (h - h0) / (h1 - h0)));
    return w0 + (w1 - w0) * u * u * (3 - 2 * u);
  };
  for (let j = 0; j < BH; j++) {
    const v = (j + 0.5) / BH;
    const h = (F - v) / (F - T); // 0 at the feet .. 1 at the top of the head
    for (let i = 0; i < BW; i++) {
      const x = Math.abs((i + 0.5) / BW - 0.5) * width; // m
      const soft = 0.012 + 0.03 * Math.max(0, h);
      // the feet's contact
      let a = 0.95 * g(x, 0.1) * g(v - F, 0.035);
      if (h > -0.05) {
        const gap = 0.062 * (1 - Math.min(1, Math.max(0, h) / 0.45));
        const across = h < 0.88 ? Math.max(0, x - half(h), gap - x) : 9;
        const along = h < 0 ? -h * 1.75 : 0;
        const trunk = g(Math.hypot(across, along), soft) * (h > 0.845 ? 1 - smooth01((h - 0.845) / 0.035) : 1);
        // (an ellipse 0.17 x 0.25 m, its edge as soft as the shoulders')
        const r = Math.hypot(x / 0.088, ((h - 0.928) * 1.75) / 0.122);
        const head = r < 0.9 ? 1 : g((r - 0.9) * 0.1, soft);
        a = Math.max(a, 0.78 * Math.max(trunk, head) * (1 - 0.22 * Math.max(0, h)));
      }
      const k = (j * BW + i) * 4;
      data[k + 3] = Math.round(255 * Math.min(1, a));
    }
  }
  // the region's border clear (no bleed into its neighbours at any mip)
  for (let j = 0; j < BH; j++) for (const i of [0, BW - 1]) data[(j * BW + i) * 4 + 3] = 0;
  for (let i = 0; i < BW; i++) for (const j of [0, BH - 1]) data[(j * BW + i) * 4 + 3] = 0;
  return data;
}
// A limb's shadow (REGION.limb): a soft bar down the region, its joint end
// fading in (it lies over the shoulder's or the other half's shadow there).
// Drawn LIMB.width m across, `cap` m past both ends.
export const LIMB = Object.freeze({ width: 0.24, half: 0.04, cap: 0.09, shoulderY: 1.42, shoulderX: 0.17, trunk: 0.12 });
export function limbShadowAlpha() {
  const data = new Uint8Array(BW * BH * 4);
  for (let j = 1; j < BH - 1; j++) {
    const v = (j + 0.5) / BH;
    const ends = smooth01((v - 0.02) / 0.3) * smooth01((0.98 - v) / 0.24);
    for (let i = 1; i < BW - 1; i++) {
      const x = Math.abs((i + 0.5) / BW - 0.5) * LIMB.width;
      const d = Math.max(0, x - (LIMB.half - 0.01 * v) * Math.sqrt(ends)); // (round ends)
      data[(j * BW + i) * 4 + 3] = Math.round(255 * 0.64 * ends * Math.exp(-(d * d) / (2 * 0.02 * 0.02)));
    }
  }
  return data;
}
// The ball's shadow (REGION.ball): dark to a third of its radius, then falling evenly to nothing at its edge.
export function ballShadowAlpha(n = 64) {
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
      const a = r < 0.35 ? 1 - (0.2 * r) / 0.35 : Math.max(0, (0.8 * (1 - r)) / 0.65);
      data[(y * n + x) * 4 + 3] = Math.round(255 * a);
    }
  }
  return data;
}
// unit quads: the blob's plane is the court's (x, z), the racket's its own (x, y); corners in PlaneGeometry's order
const QUAD_XZ = new Float64Array([-0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5]);
const QUAD_XY = new Float64Array([-0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 0]);
const CORNER_UV = [0, 1, 1, 1, 0, 0, 1, 0];

let _atlas = null;
// blob: the bodies' round blob texture (a 64 x 64 DataTexture, src/character/bodyMesh.js)
export function shadowAtlas(blob) {
  if (_atlas) return _atlas;
  const S = SHADOW_ATLAS.size;
  const SH = SHADOW_ATLAS.height;
  const data = new Uint8Array(S * SH * 4);
  const put = (src, w, h, region) => {
    const [x0, y0] = region;
    for (let y = 0; y < h; y++) data.set(src.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * S + x0) * 4);
  };
  put(bodyShadowAlpha(), BW, BH, SHADOW_ATLAS.body);
  put(limbShadowAlpha(), BW, BH, SHADOW_ATLAS.limb);
  put(ballShadowAlpha(), 64, 64, SHADOW_ATLAS.ball);
  put(racketShadowAlpha(), RW, RH, SHADOW_ATLAS.racket);
  put(blob.image.data, blob.image.width, blob.image.height, SHADOW_ATLAS.blob);
  const cross = crossShadowTexture();
  put(cross.image.data, cross.image.width, cross.image.height, SHADOW_ATLAS.cross);
  const tex = new THREE.DataTexture(data, S, SH, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _atlas = tex;
  return tex;
}

// The ball kids' shadows, in the same draw: they were painted into the court's baked shadow and stayed at the
// post while the kid ran. Written when a kid moves or the light changes; at rest nothing is.
const KID_TALL = Object.freeze({ kneel: 0.9, stand: 1.45 });
export class KidShadows {
  // sh: a body's shadow mesh of its own (buildShadow), only where each is placed; first: its quads' start
  constructor(sh, first) {
    this.sh = sh;
    this.first = first;
    this.cast = null;
    this.at = new Float32Array(BALL_KIDS.length * 3);
  }

  update(Q, officials, cast) {
    const all = cast !== this.cast;
    this.cast = cast;
    const { dx, dz, leg } = officials;
    if (officials.statues && !all) return;
    for (let i = 0; i < BALL_KIDS.length; i++) {
      const r = RIG.kid0 + i;
      const o = i * 3;
      if (!all && this.at[o] === dx[r] && this.at[o + 1] === dz[r] && this.at[o + 2] === leg[r]) continue;
      this.at[o] = dx[r];
      this.at[o + 1] = dz[r];
      this.at[o + 2] = leg[r];
      const k = BALL_KIDS[i];
      const sh = this.sh;
      sh.position.set(k.x + dx[r], 0.004, k.z + dz[r]);
      sh.rotation.set(0, 0, 0);
      sh.scale.set(0.5, 1, 0.5);
      sh.material.opacity = 0.4;
      castPlayerShadow(sh, cast, KID_TALL[k.pose] + (KID_TALL.stand - KID_TALL[k.pose]) * leg[r]);
      Q.setFromBlob(this.first + i, sh);
    }
  }
}

export class ShadowQuads {
  // blob: the bodies' blob texture; n: the players' and the kids' quads; one more is the ball's (setBall), on top
  constructor(blob, n = 3) {
    this.ball = n;
    this.n = n += 1;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 12);
    this.uv = new Float32Array(n * 8);
    this.col = new Float32Array(n * 16); // rgb 0 (black, as the material), a: the quad's strength
    const idx = new Uint16Array(n * 6);
    for (let q = 0; q < n; q++) idx.set([q * 4, q * 4 + 2, q * 4 + 1, q * 4 + 2, q * 4 + 3, q * 4 + 1], q * 6);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mk = (arr, k) => {
      const a = new THREE.BufferAttribute(arr, k);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    g.setAttribute('position', mk(this.pos, 3));
    g.setAttribute('uv', mk(this.uv, 2));
    g.setAttribute('color', mk(this.col, 4));
    this.region = new Int8Array(n).fill(-1);
    this.alpha = new Float32Array(n);
    this._a = new Float64Array(2); // the strength handed to _set, the silhouette's feet (no double crosses a call: V8 boxes it)
    this.seg = new Float64Array(6); // a limb's two ends (world), for setLimb
    this._m = new THREE.Matrix4();
    const m = shadowMaterial(shadowAtlas(blob), 1, true);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.name = 'shadows';
    this.mesh.renderOrder = 1;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false; // (written in world space each frame)
    this.mesh.visible = false;
    this._dirty = false;
  }

  // Quad q from a unit plane in `corners` placed by the matrix `e`
  // (elements), drawn from atlas region r at strength this._a[0] (0 hides it).
  _set(q, e, corners, r) {
    const a = this._a[0];
    const P = this.pos;
    if (!(a > 0.002)) {
      if (this.alpha[q] !== 0) {
        P.fill(0, q * 12, q * 12 + 12);
        this.col[q * 16 + 3] = this.col[q * 16 + 7] = this.col[q * 16 + 11] = this.col[q * 16 + 15] = 0;
        this.alpha[q] = 0;
        this._dirty = true;
      }
      return;
    }
    // the silhouette: its feet where the body stands (this._a[1], z in the
    // quad), its head's top where the sun puts it (as far past the middle),
    // and the quad only as long as the region, so nothing is stretched or cut
    let z0 = -0.5;
    let z1 = 0.5;
    let kz = 0;
    if (r === REGION.body) {
      const zf = this._a[1];
      kz = (BODY_SHADOW.feetV - BODY_SHADOW.headV) / (-2 * zf);
      z1 = zf + BODY_SHADOW.feetV / kz;
      z0 = zf - (1 - BODY_SHADOW.feetV) / kz;
    }
    for (let k = 0; k < 4; k++) {
      const x = corners[k * 3];
      const y = corners[k * 3 + 1];
      const z = kz > 0 ? (k < 2 ? z0 : z1) : corners[k * 3 + 2];
      const o = q * 12 + k * 3;
      P[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      P[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      P[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      this.col[q * 16 + k * 4 + 3] = a;
    }
    this.alpha[q] = a;
    if (this.region[q] !== r) {
      this.region[q] = r;
      const [x0, y0, w, h] = REGIONS[r];
      for (let k = 0; k < 4; k++) {
        this.uv[q * 8 + k * 2] = (x0 + CORNER_UV[k * 2] * w) / SHADOW_ATLAS.size;
        this.uv[q * 8 + k * 2 + 1] = (y0 + CORNER_UV[k * 2 + 1] * h) / SHADOW_ATLAS.height;
      }
      this.mesh.geometry.attributes.uv.needsUpdate = true;
    }
    this._dirty = true;
  }

  // A blob shadow mesh (buildShadow's: the court's plane), as it is placed
  // now: its world matrix, its map (the round blob, or night's cross), its opacity.
  // (Polish pass 2) A sun's stretched blob is drawn as the silhouette (REGION.body), the feet at the
  // body's place: the stretch is placed as castPlayerShadow / the presenter do (the blob's width,
  // then the shadow's length beyond the feet, along the quad's +z).
  setFromBlob(q, sh, visible = true) {
    this._a[0] = visible && sh ? sh.material.opacity : 0;
    let r = REGION.blob;
    if (visible && sh && sh.material.map === _cross) r = REGION.cross;
    else if (visible && sh && sh.scale.z > sh.scale.x * BODY_SHADOW.minStretch) {
      r = REGION.body;
      this._a[1] = -(0.5 * (sh.scale.z - sh.scale.x)) / sh.scale.z;
    }
    this._set(q, visible && sh ? sh.matrixWorld.elements : null, QUAD_XZ, r);
  }

  // A limb between this.seg's two ends (world x, y, z each), as the sun `cast`
  // puts it on the court, as strong as its body's shadow `sh` is there (none
  // in the shade, under the floodlights or in a round blob).
  setLimb(q, sh, cast, k = 1, thick = 1) {
    const lit = cast.cross ? 0 : (sh.scale.z - sh.scale.x) / (1.6 * cast.perM);
    this._a[0] = lit > 0.05 ? sh.material.opacity * (lit < 1 ? lit : 1) * k : 0;
    const g = this.seg;
    const dx = cast.dir[0] * cast.perM;
    const dz = cast.dir[1] * cast.perM;
    const ax = g[0] + dx * g[1];
    const az = g[2] + dz * g[1];
    const bx = g[3] + dx * g[4];
    const bz = g[5] + dz * g[4];
    const l = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
    const ux = l > 1e-4 ? (bx - ax) / l : cast.dir[0];
    const uz = l > 1e-4 ? (bz - az) / l : cast.dir[1];
    const L = l + 2 * LIMB.cap;
    // A limb in front of the trunk casts its shadow into the trunk's: drawn over it the place would be
    // twice as dark, a box on the back. The share of it (at three places) over the trunk fades it.
    const back = (sh.scale.z - sh.scale.x) * 0.5; // (the feet: half the cast back from the quad's middle)
    let over = 0;
    for (let i = 0; i < 3; i++) {
      const t = 0.2 + 0.3 * i;
      const x = ax + (bx - ax) * t - sh.position.x + cast.dir[0] * back;
      const z = az + (bz - az) * t - sh.position.z + cast.dir[1] * back;
      const side = Math.abs(x * cast.dir[1] - z * cast.dir[0]);
      const up = (x * cast.dir[0] + z * cast.dir[1]) / cast.perM;
      over += (1 - smooth01((side - LIMB.trunk) / 0.14)) * (1 - smooth01((up - 1.45) / 0.2));
    }
    this._a[0] *= 1 - 0.9 * (over / 3);
    const e = this._m.elements;
    e[0] = -uz * LIMB.width * thick;
    e[2] = ux * LIMB.width * thick;
    e[4] = 0;
    e[5] = 1;
    e[8] = -ux * L; // (v grows toward -z: the joint's end first)
    e[10] = -uz * L;
    e[12] = (ax + bx) / 2;
    e[13] = 0.004;
    e[14] = (az + bz) / 2;
    this._set(q, e, QUAD_XZ, REGION.limb);
  }

  // The racket's shadow mesh (createRacketShadow's: racketShadowPose wrote its matrix).
  setFromRacket(q, rs) {
    this._a[0] = rs.visible ? rs.material.opacity : 0;
    this._set(q, rs.matrix.elements, QUAD_XY, REGION.racket);
  }

  // The ball's shadow as ballView.js placed it (a mesh that is not in the scene). The ball is placed after the
  // players (presenter.js update), so this commits on its own; the frame still uploads once.
  setBall(sh) {
    this._a[0] = sh.visible ? sh.material.opacity : 0;
    if (sh.visible) sh.updateMatrix();
    this._set(this.ball, sh.matrix.elements, QUAD_XZ, REGION.ball);
    this.commit();
  }

  hide(q) {
    this._a[0] = 0;
    this._set(q, null, QUAD_XZ, 0);
  }

  // After the frame's quads: upload what changed; drawn while any quad is.
  commit() {
    let any = false;
    for (let q = 0; q < this.n; q++) if (this.alpha[q] > 0) any = true;
    this.mesh.visible = any;
    if (!this._dirty) return;
    this._dirty = false;
    const at = this.mesh.geometry.attributes;
    at.position.needsUpdate = true;
    at.color.needsUpdate = true;
  }
}
