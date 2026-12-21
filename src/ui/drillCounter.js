// The drill's counter (round 6, src/game/drill.js): your score, the streak
// multiplier, the ball, your best and the lit target's name, on a dark
// courtside board beside the net on the right (outside the doubles sideline
// and the net post, turned to the drill's standing spot): in view whenever
// you look at the far court, never in front of the court or the ball, and
// it does not swim with your head.
//
//   SCORE 1240 ×3        (the numbers big, the words small)
//   BALL    7/20  ★800   (Serve practice: IN 37/50, no star: the best is the ball machine's)
//   DEEP CROSS           (the lit target; when a round is over: A/X: AGAIN)
//
// Round 6 review: it was ~0.5 deg tall from where you stand. From the drill's
// spot (head at 0, 1.7, 12.9) the board's centre is 12.9 m away; the big
// digits' cap height is COUNTER.bigH x the atlas' digit share (~0.68: 0.29
// m), 1.3 deg, the target's name ~1.2 deg, the small words ~0.8 deg (they
// only say what the big numbers are).
//
// The text is glyphs from one atlas painted once at construction (warmGPU
// uploads it with everything else); each character is a quad whose glyph
// is a uniform (uGlyph), so a new score is a uniform write: no canvas
// repaint, no texture upload in play, nothing allocated (set() takes numbers
// only). ONE mesh, ONE draw call (the plate is a quad of the same mesh).
import * as THREE from 'three';
import { FONT } from './theme.js';

export const GLYPHS = 'SCOREBALTDPNGHIWYX0123456789×/★: ';
const G = {};
for (let i = 0; i < GLYPHS.length; i++) G[GLYPHS[i]] = i;
const G0 = G['0'];
const COLS = 8;
const ROWS = Math.ceil(GLYPHS.length / COLS);
const CW = 80; // atlas cell px
const CH = 88;
const FONT_PX = 84; // (a digit ~0.68 of the cell's height)

// The words row 3 can show (set()'s `line`: an index, no strings in play).
// 1-3 the ball machine's targets (drill.js DRILL.zoneNames), 4-6 Serve
// practice's (DRILL.serveNames), 7 the prompt after a round.
export const COUNTER_LINES = Object.freeze(['', 'DEEP CROSS', 'DEEP LINE', 'SHORT ANGLE', 'WIDE', 'BODY', 'T', 'A/X: AGAIN']);
export const LINE_AGAIN = 7;

export const COUNTER = Object.freeze({
  bigH: 0.43, // m: a big glyph's quad (the numbers)
  lineH: 0.4, // ... the target's name
  smallH: 0.26, // ... the words and the best
  adv: 0.62, // a glyph's advance, x its height (monospaced, like a courtside LED board)
  pad: 0.08,
  // slot groups: [first slot, count, height] (see the layout in the constructor)
  label0: 5, value0: 7, label1: 5, value1: 7, best: 5, line: 11,
  position: new THREE.Vector3(7.6, 1.3, 2.4),
  lookAt: new THREE.Vector3(0, 1.7, 12.9),
});
const NSLOTS = COUNTER.label0 + COUNTER.value0 + COUNTER.label1 + COUNTER.value1 + COUNTER.best + COUNTER.line;
const S_L0 = 0;
const S_V0 = S_L0 + COUNTER.label0;
const S_L1 = S_V0 + COUNTER.value0;
const S_V1 = S_L1 + COUNTER.label1;
const S_B = S_V1 + COUNTER.value1;
const S_LN = S_B + COUNTER.best;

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
    g.font = `800 ${ch === '★' ? 70 : FONT_PX}px ${FONT}`;
    g.fillText(ch, (i % COLS) * CW + CW / 2, Math.floor(i / COLS) * CH + CH / 2 + 4, CW - 2);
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
uniform float uGlyph[${NSLOTS}];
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
    float edge = smoothstep(0.0, 0.02, min(m.x * 0.5, m.y));
    gl_FragColor = vec4(0.04, 0.07, 0.12, 0.86 * edge);
    return;
  }
  float a = texture2D(uMap, vUv).a;
  gl_FragColor = vec4(vKind > 1.5 ? uAccent : uInk, a);
}`;

export class DrillCounter {
  constructor() {
    const C = COUNTER;
    const quads = NSLOTS + 1;
    const pos = new Float32Array(quads * 4 * 3);
    const slot = new Float32Array(quads * 4 * 3);
    const index = [];
    const big = C.bigH * C.adv;
    const small = C.smallH * C.adv;
    const lineAdv = C.lineH * C.adv;
    const labelW = C.label0 * small;
    // the rows: (words) value, (words) value best, the line
    const row1W = labelW + C.pad + 5 * big + C.pad + C.best * small; // ("20/20 ★800": a drill's widest)
    const W = 2 * C.pad + Math.max(labelW + C.pad + C.value0 * big, labelW + C.pad + C.value1 * big, row1W, C.line * lineAdv);
    const H = 2 * C.pad + 2 * C.bigH + C.lineH + 2 * 0.05;
    this.size = { width: W, height: H };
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
    // a group of n slots from x0, its glyphs h tall with their bottom at yb
    const group = (s0, n, x0, yb, h) => {
      const w = h * (CW / CH);
      const a = h * C.adv;
      for (let i = 0; i < n; i++) {
        const x = x0 + i * a - (w - a) / 2; // (the cell is wider than the advance: centred on it)
        put(1 + s0 + i, x, yb, x + w, yb + h, s0 + i);
      }
    };
    const left = -W / 2 + C.pad;
    const vx = left + labelW + C.pad;
    const top = H / 2 - C.pad;
    // (the small words sit on the big digits' baseline, more or less: the atlas' glyphs are centred in their cells)
    const b0 = top - C.bigH;
    const b1 = b0 - 0.05 - C.bigH;
    const b2 = b1 - 0.05 - C.lineH;
    const lift = (C.bigH - C.smallH) * 0.18;
    group(S_L0, C.label0, left, b0 + lift, C.smallH);
    group(S_V0, C.value0, vx, b0, C.bigH);
    group(S_L1, C.label1, left, b1 + lift, C.smallH);
    group(S_V1, C.value1, vx, b1, C.bigH);
    group(S_B, C.best, vx + 5 * big + C.pad, b1 + lift, C.smallH);
    group(S_LN, C.line, left, b2, C.lineH);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSlot', new THREE.BufferAttribute(slot, 3));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    this.glyphs = new Float32Array(NSLOTS).fill(-1);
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
    this._last = new Float64Array(7).fill(NaN); // what set() last drew (a change of any number redraws)
  }

  // score, multiplier (1: not shown), ball / of, best (0: not shown), line
  // (COUNTER_LINES' index), serve (Serve practice: "IN" for "BALL"). Numbers only.
  set(score, mult, ball, of, best, line = 0, serve = false) {
    const L = this._last;
    const sv = serve ? 1 : 0;
    if (L[0] === score && L[1] === mult && L[2] === ball && L[3] === of && L[4] === best && L[5] === line && L[6] === sv) return;
    L[0] = score;
    L[1] = mult;
    L[2] = ball;
    L[3] = of;
    L[4] = best;
    L[5] = line;
    L[6] = sv;
    const g = this.glyphs;
    g.fill(-1);
    this._word(S_L0, 'SCORE', 0);
    let i = this._num(S_V0, score, 0, S_V0 + COUNTER.value0);
    if (mult > 1 && i + 2 < S_V0 + COUNTER.value0) {
      g[i + 1] = G['×'] + 100;
      this._num(i + 2, mult, 100, S_V0 + COUNTER.value0);
    }
    this._word(S_L1, serve ? 'IN' : 'BALL', 0);
    i = this._num(S_V1, ball, 0, S_V1 + COUNTER.value1);
    if (i < S_V1 + COUNTER.value1) g[i++] = G['/'];
    this._num(i, of, 0, S_V1 + COUNTER.value1);
    if (best > 0) {
      g[S_B] = G['★'] + 100;
      this._num(S_B + 1, best, 100, S_B + COUNTER.best);
    }
    const w = COUNTER_LINES[line] || '';
    this._word(S_LN, w, 100);
  }

  _word(i, w, accent) {
    const end = i + (i === S_LN ? COUNTER.line : COUNTER.label0);
    for (let k = 0; k < w.length && i < end; k++, i++) this.glyphs[i] = w[k] === ' ' ? -1 : G[w[k]] + accent;
    return i;
  }

  // the digits of n (>= 0) from slot i, never at or past `end`; returns the next slot
  _num(i, n, accent, end) {
    n = Math.max(0, Math.floor(n));
    let d = 1;
    while (d * 10 <= n) d *= 10;
    for (; d >= 1 && i < end; d = Math.floor(d / 10)) {
      this.glyphs[i++] = G0 + (Math.floor(n / d) % 10) + accent; // ('0'..'9' are consecutive in GLYPHS)
      if (d === 1) break;
    }
    return i;
  }
}
