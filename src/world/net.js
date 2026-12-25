// The net. The mesh is one quad strip whose cords are evaluated analytically
// in the fragment shader (a box-filtered grid): sharp 3 mm cords at arm's
// length, a soft weave where a cord is under a pixel, and an even dark veil
// where it is under a fifth of one (NET_FADE, NET_VEIL). It is blended, after everything opaque (the one quad strip, no
// depth written: what is on the ground in front of it never overlaps it):
// alpha-to-coverage had four steps of cover to draw a third of a pixel with,
// and its cords broke into dashes and speckle.
// The top edge follows netHeightAt(x) exactly (straight from the centre
// strap to the singles sticks, level out to the posts) because the physics
// uses that function. Tape, strap, posts and sticks go into the shared
// vertex-coloured static mesh.
import * as THREE from 'three';
import { NET, netHeightAt } from '../core/constants.js';
import { REGION, uvRect, ACCENT_UV } from './branding.js';
import { GLOSS } from './builder.js';

const CELL = 0.042; // mesh square (m)
const CORD = 0.0032; // cord thickness (m)
const BOTTOM = 0.025; // net hangs just clear of the ground
const TAPE = NET.tapeWidth;

// how wide a cord is on screen (px, per axis) where the grid is all there, and where it has turned into
// its even tint (the filter's footprint, `soft` px wide, keeps a thin cord from crawling meanwhile)
export const NET_FADE = Object.freeze({ full: 0.7, even: 0.2, soft: 1.3 });
// The even tint of 3 mm cords covers 15 %: as a flat tint that is no net at all (thin black cords read far
// darker than their mean). So the cover thickens as the cords thin out: 1 - (1 - cover)^NET_VEIL.
export const NET_VEIL = 2.6;
const BAND = 0.24; // the doubled cords' band under the tape (m)
const BAND_EDGE = 1.5; // px

const netPars = /* glsl */ `
varying vec2 vNetUv;
varying float vFromTop;
uniform float uCordFrac;
float gridCover(vec2 p, float frac) {
  // fraction of the pixel footprint covered by cords (IQ's filtered grid)
  vec2 px = max(abs(dFdx(p)), abs(dFdy(p))) + 1e-5;
  vec2 w = px * ${NET_FADE.soft.toFixed(2)};
  float N = 1.0 / frac;
  vec2 a = p + 0.5 * w;
  vec2 b = p - 0.5 * w;
  vec2 i = (floor(a) + min(fract(a) * N, 1.0) - floor(b) - min(fract(b) * N, 1.0)) / (N * w);
  i = mix(vec2(frac), clamp(i, 0.0, 1.0), smoothstep(${NET_FADE.even.toFixed(2)}, ${NET_FADE.full.toFixed(2)}, uCordFrac / px));
  float thin = 1.0 - smoothstep(0.3, 1.3, uCordFrac / min(px.x, px.y));
  return 1.0 - pow((1.0 - i.x) * (1.0 - i.y), mix(1.0, ${NET_VEIL.toFixed(2)}, thin));
}
`;
const netFrag = /* glsl */ `
{
  // doubled cords in the top band, like a real tournament net. Its lower edge is ${BAND_EDGE.toFixed(1)} px
  // soft, and it fades out as a cord goes under a pixel (a hard edge there was a stair-step across the net
  // in every baseline view: the band is a drawing of cords, and there are none left to draw)
  float edge = ${(BAND_EDGE / 2).toFixed(2)} * max(fwidth(vFromTop), 1e-5);
  vec2 cell = fwidth(vNetUv);
  float band = (1.0 - smoothstep(${BAND.toFixed(2)} - edge, ${BAND.toFixed(2)} + edge, vFromTop)) * smoothstep(0.45, 1.3, uCordFrac / max(max(cell.x, cell.y), 1e-5));
  float frac = uCordFrac * mix(1.0, 1.7, band);
  float cover = gridCover(vNetUv, frac);
  // looking along the net the cords stack up: thicken with grazing angle
  float ndv = abs(dot(normalize(vViewPosition), normal));
  diffuseColor.a = 1.0 - pow(1.0 - cover, 1.0 / max(ndv, 0.12));
}
`;

export function createNetMesh() {
  // strip: two vertices (bottom, top) at each x knot
  const knots = [-NET.postX, -NET.singlesStickX, 0, NET.singlesStickX, NET.postX];
  const pos = [];
  const uv = [];
  const top = [];
  const idx = [];
  for (let i = 0; i < knots.length; i++) {
    const x = knots[i];
    const h = netHeightAt(x) - TAPE * 0.5;
    pos.push(x, BOTTOM, 0, x, h, 0);
    uv.push(x / CELL, BOTTOM / CELL, x / CELL, h / CELL);
    top.push(h - BOTTOM, 0);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('netUv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('fromTop', new THREE.Float32BufferAttribute(top, 1));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();

  const mat = new THREE.MeshLambertMaterial({ color: 0x101312, side: THREE.DoubleSide });
  mat.transparent = true;
  mat.depthWrite = false;
  mat.forceSinglePass = true; // (three draws a two-sided transparent mesh twice otherwise)
  const uniforms = { uCordFrac: { value: CORD / CELL } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 netUv;\nattribute float fromTop;\nvarying vec2 vNetUv;\nvarying float vFromTop;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvNetUv = netUv;\nvFromTop = fromTop;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + netPars)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n' + netFrag);
  };
  mat.customProgramCacheKey = () => 'tennis-net-v4';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'net';
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

const v = (x, y, z) => new THREE.Vector3(x, y, z);

// Tape over the top, centre strap, posts, singles sticks -> static builder.
export function addNetHardware(b) {
  const white = 0xf1f1ec;
  const post = 0x1d3a2b;
  const knots = [-NET.postX, -NET.singlesStickX, 0, NET.singlesStickX, NET.postX];
  const t = 0.009; // half thickness of the folded tape
  // the outer tape (singles stick to post, level at 1.07 m) carries the
  // event logotype on both faces, at the print's natural aspect
  const tape = uvRect(REGION.tape, 1.5);
  const printLen = TAPE * (REGION.tape.w / REGION.tape.h) * 0.98;
  // (blind audit 11: "light lacks sparkle") coated webbing: a soft sheen on the band, a brighter one along the fold
  const band = (x0, x1, h0, h1, o0) => {
    const o = { gloss: GLOSS.vinyl, ...o0 };
    b.quad(v(x0, h0 - TAPE, t), v(x1, h1 - TAPE, t), v(x1, h1, t), v(x0, h0, t), 0xc6c7c6, white, o);
    // back face starts at x1, which is on the left seen from behind: same uvs read right
    b.quad(v(x1, h1 - TAPE, -t), v(x0, h0 - TAPE, -t), v(x0, h0, -t), v(x1, h1, -t), 0xc6c7c6, white, o);
  };
  for (let i = 1; i < knots.length; i++) {
    const x0 = knots[i - 1];
    const x1 = knots[i];
    const h0 = netHeightAt(x0);
    const h1 = netHeightAt(x1);
    // front (+z) and back (-z) faces of the band, and the rounded-ish top
    if (i === 1 || i === knots.length - 1) {
      const xm = (x0 + x1) / 2;
      const p0 = xm - printLen / 2;
      const p1 = xm + printLen / 2;
      band(x0, p0, h0, h0, {});
      band(p0, p1, h0, h0, { uvRect: tape });
      band(p1, x1, h0, h1, {});
    } else band(x0, x1, h0, h1, {});
    b.quad(v(x0, h0, t), v(x1, h1, t), v(x1, h1 + 0.004, 0), v(x0, h0 + 0.004, 0), white, white, { gloss: GLOSS.plastic });
    b.quad(v(x1, h1, -t), v(x0, h0, -t), v(x0, h0 + 0.004, 0), v(x1, h1 + 0.004, 0), white, white, { gloss: GLOSS.plastic });
  }
  // centre strap: 5 cm white band, both faces, anchored to the ground
  const hc = NET.centreHeight;
  for (const s of [1, -1]) {
    const z = s * (t + 0.002);
    const a = v(-0.025 * s, 0.0, z);
    const bb = v(0.025 * s, 0.0, z);
    b.quad(a, bb, v(0.025 * s, hc + 0.006, z), v(-0.025 * s, hc + 0.006, z), 0xcfcfca, white);
  }
  b.box(0, 0.01, 0, 0.12, 0.02, 0.06, 0x2a2a2a);
  // posts with caps, a winder on the right post, and base plates
  for (const sx of [-1, 1]) {
    const x = sx * NET.postX;
    b.cylinder(x, (NET.postHeight + 0.03) / 2, 0, NET.postRadius, NET.postHeight + 0.03, post, 12, { aoBottom: 0.45, aoHeight: 0.6, gloss: GLOSS.coated });
    b.cylinder(x, NET.postHeight + 0.04, 0, NET.postRadius * 1.15, 0.025, 0x16271d, 12, { gloss: GLOSS.coated });
    b.box(x, 0.006, 0, 0.16, 0.012, 0.16, 0x3a3f3c);
    // cord tie from the tape to the post
    b.box(x - sx * 0.03, netHeightAt(x) - 0.01, 0, 0.04, 0.012, 0.012, 0xe8e8e4);
    // singles stick: slim dark pole holding the net up to 1.07 m
    const xs = sx * NET.singlesStickX;
    b.box(xs, NET.postHeight / 2, 0, 0.024, NET.postHeight + 0.005, 0.024, 0x2b2f2d, { aoBottom: 0.3, aoHeight: 0.5 });
  }
  // small emblem plates on the posts, both faces
  const em = uvRect(REGION.emblem, 4);
  for (const sx of [-1, 1]) {
    const x = sx * NET.postX;
    for (const sz of [-1, 1]) {
      b.box(x, 0.72, sz * (NET.postRadius + 0.006), 0.13, 0.17, 0.012, 0xa0a0a0, { uv: ACCENT_UV });
      const z = sz * (NET.postRadius + 0.0185);
      const r = 0.055;
      const xa = sz > 0 ? x - r : x + r;
      const xb = sz > 0 ? x + r : x - r;
      b.quad(v(xa, 0.72 - r, z), v(xb, 0.72 - r, z), v(xb, 0.72 + r, z), v(xa, 0.72 + r, z), 0xffffff, null, { uvRect: em });
    }
  }
  // winder (crank housing + handle) on the right post, facing the near side
  b.box(NET.postX, 0.55, 0.06, 0.06, 0.12, 0.05, 0x101a14);
  b.box(NET.postX + 0.04, 0.52, 0.1, 0.1, 0.018, 0.018, 0xbfc3c0, { gloss: GLOSS.chrome });
  // net side bindings at the posts (vertical white cord)
  for (const sx of [-1, 1]) {
    const x = sx * (NET.postX - 0.02);
    b.box(x, NET.postHeight / 2, 0, 0.012, NET.postHeight - 0.03, 0.012, 0xdedede);
  }
}
