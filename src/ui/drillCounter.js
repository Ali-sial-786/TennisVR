// The drill's compact counter (round 6, src/game/drill.js): your score, the
// streak multiplier and the ball, on a small dark plate standing low beside
// the court at the net post on the right (outside the doubles sideline, its
// top 1.45 m up), turned to the near baseline: in view whenever you look at
// the far court, never in the ball's path, and it does not swim with your
// head.
//
//   SCORE 1240 ×3
//   BALL 7/20  ★ 9
//
// The text is glyphs from one atlas painted once at construction (warmGPU
// uploads it with everything else); each character is a quad whose glyph
// is a uniform (uGlyph), so a new score is a uniform write: no canvas
// repaint, no texture upload in play, nothing allocated (set() writes
// numbers into the uniform array). ONE mesh, ONE draw call (the plate is a
// quad of the same mesh).
import * as THREE from 'three';
import { FONT } from './theme.js';

export const GLYPHS = 'SCOREBALT0123456789×/★ ';
const G = {};
for (let i = 0; i < GLYPHS.length; i++) G[GLYPHS[i]] = i;
const G0 = G['0'];
const COLS = 8;
const ROWS = Math.ceil(GLYPHS.length / COLS);
const CW = 64; // atlas cell px
const CH = 88;
export const COUNTER = Object.freeze({
  slots: 16, // characters a row ("BALL 20/20 ★99999")
  rows: 2,
  glyphH: 0.2, // m, the first row's characters (the second's 0.8 x)
  position: new THREE.Vector3(6.05, 1.18, 2.2),
  lookAt: new THREE.Vector3(0, 1.6, 12.4),
});

function atlas() {
  const c = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!c) return null;
  c.width = COLS * CW;
  c.height = ROWS * CH;
  const g = c.getContext('2d');
  if (!g) return null;
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i < GLYPHS.length; i++) {
    const ch = GLYPHS[i];
    if (ch === ' ') continue;
    g.font = `800 ${ch === '★' ? 60 : 74}px ${FONT}`;
    g.fillText(ch, (i % COLS) * CW + CW / 2, Math.floor(i / COLS) * CH + CH / 2 + 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

const vert = /* glsl */ `
attribute vec3 aSlot; // x: slot (-1: the plate), y, z: corner
uniform float uGlyph[${COUNTER.slots * COUNTER.rows}];
uniform vec2 uCell; // a cell's size in the atlas (uv)
uniform float uCols;
varying vec2 vUv;
varying float vKind; // 0 plate, 1 glyph, 2 accent glyph
void main() {
  vec2 c = aSlot.yz;
  if (aSlot.x < 0.0) {
    vKind = 0.0;
    vUv = c;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    return;
  }
  int i = int(aSlot.x + 0.5);
  float g = uGlyph[i];
  if (g < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float gi = mod(g, 100.0);
  vKind = g >= 100.0 ? 2.0 : 1.0;
  float col = mod(gi, uCols);
  float row = floor(gi / uCols);
  vUv = vec2((col + c.x) * uCell.x, 1.0 - (row + 1.0 - c.y) * uCell.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uInk;
uniform vec3 uAccent;
varying vec2 vUv;
varying float vKind;
void main() {
  if (vKind < 0.5) {
    vec2 m = min(vUv, 1.0 - vUv);
    float edge = smoothstep(0.0, 0.04, min(m.x * 0.35, m.y));
    gl_FragColor = vec4(0.05, 0.08, 0.14, 0.78 * edge);
    return;
  }
  float a = texture2D(uMap, vUv).a;
  gl_FragColor = vec4(vKind > 1.5 ? uAccent : uInk, a);
}`;

export class DrillCounter {
  constructor() {
    const S = COUNTER.slots;
    const N = S * COUNTER.rows;
    const gw = COUNTER.glyphH * 0.62; // advance
    const quads = N + 1;
    const pos = new Float32Array(quads * 4 * 3);
    const slot = new Float32Array(quads * 4 * 3);
    const index = [];
    const W = S * gw + 0.12;
    const H = COUNTER.glyphH * 1.8 + 0.1;
    const put = (q, x0, y0, x1, y1, s) => {
      const cs = [
        [x0, y0, 0, 0],
        [x1, y0, 1, 0],
        [x1, y1, 1, 1],
        [x0, y1, 0, 1],
      ];
      for (let c = 0; c < 4; c++) {
        const i = (q * 4 + c) * 3;
        pos[i] = cs[c][0];
        pos[i + 1] = cs[c][1];
        pos[i + 2] = s < 0 ? -0.004 : 0;
        slot[i] = s;
        slot[i + 1] = cs[c][2];
        slot[i + 2] = cs[c][3];
      }
      const b = q * 4;
      index.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    put(0, -W / 2, -H / 2, W / 2, H / 2, -1);
    for (let r = 0; r < COUNTER.rows; r++) {
      const h = COUNTER.glyphH * (r === 0 ? 1 : 0.8);
      const w = h * 0.73;
      const adv = gw * (r === 0 ? 1 : 0.8);
      const y1 = r === 0 ? H / 2 - 0.05 : H / 2 - 0.05 - COUNTER.glyphH * 1.02;
      for (let i = 0; i < S; i++) {
        const x0 = -W / 2 + 0.06 + i * adv;
        put(1 + r * S + i, x0, y1 - h, x0 + w, y1, r * S + i);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSlot', new THREE.BufferAttribute(slot, 3));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    this.glyphs = new Float32Array(N).fill(-1);
    this.uniforms = {
      uGlyph: { value: this.glyphs },
      uCell: { value: new THREE.Vector2(1 / COLS, 1 / ROWS) },
      uCols: { value: COLS },
      uMap: { value: atlas() },
      uInk: { value: new THREE.Color(0xffffff) },
      uAccent: { value: new THREE.Color(0xd9f23e) },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = 'drill-counter';
    this.mesh.position.copy(COUNTER.position);
    this.mesh.lookAt(COUNTER.lookAt);
    this.mesh.updateMatrix();
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this._key = -1;
  }

  // score, multiplier (1: not shown), ball / of, best: numbers only (no strings).
  set(score, mult, ball, of, best) {
    const key = ((score * 8 + mult) * 64 + ball) * 64 * 100000 + best;
    if (key === this._key) return;
    this._key = key;
    const g = this.glyphs;
    g.fill(-1);
    const S = COUNTER.slots;
    let i = this._word(0, 'SCORE');
    i = this._num(i + 1, score, 0);
    if (mult > 1) {
      g[i + 1] = G['×'] + 100;
      this._num(i + 2, mult, 100);
    }
    i = this._word(S, 'BALL');
    i = this._num(i + 1, ball, 0);
    g[i++] = G['/'];
    i = this._num(i, of, 0);
    if (best > 0) {
      g[i + 1] = G['★'] + 100;
      this._num(i + 2, best, 100);
    }
  }

  _word(i, w) {
    for (let k = 0; k < w.length; k++) this.glyphs[i++] = G[w[k]];
    return i;
  }

  // the digits of n (>= 0) from slot i; returns the next slot
  _num(i, n, accent) {
    n = Math.max(0, Math.floor(n));
    let d = 1;
    while (d * 10 <= n) d *= 10;
    for (; d >= 1; d = Math.floor(d / 10)) {
      this.glyphs[i++] = G0 + (Math.floor(n / d) % 10) + accent; // ('0'..'9' are consecutive in GLYPHS)
      if (d === 1) break;
    }
    return i;
  }
}
