// The drill's plate (round 6, src/game/drill.js; restyled in round 8): a
// small courtside panel beside the net on the right (outside the doubles
// sideline and the net post, turned to the drill's standing spot): in view
// whenever you look at the far court, never in front of the court or the
// ball, and it does not swim with your head.
//
// Round 8: the score and the best are on the tower board and the side board
// (and the round's card); the plate carries only what they do not:
//
//   BALL 7/20   ×3        (the ball of the round, the streak's multiplier)
//   DEEP CROSS            (the lit target; when a round is over: A/X: AGAIN)
//
// (Serve practice: IN 37/50.) It wears the cards' look (src/ui/theme.js):
// a rounded dark panel with the accent bar on its left, the words in the
// muted label colour, the numbers in white, the multiplier and the target
// in the lime accent, proportionally spaced like the cards' type (each
// glyph's own advance, not a fixed LED pitch).
//
// Legibility: from the drill's spot (head at 0, 1.7, 12.9) the plate is
// ~13 m away; a glyph's cap height is its quad's height x ~0.68: the
// digits (COUNTER.bigH) 1.29 deg, the target's name (lineH) 1.26 deg and
// the word before the numbers (smallH) 1.02 deg (round 9: it was 0.78 deg;
// docs/dev/reports/ui.md "Text sizes").
//
// The text is glyphs from one atlas painted once at construction (warmGPU
// uploads it with everything else); each character is a quad whose glyph
// and x position are uniforms (uGlyph, uX), so a new ball is a uniform
// write: no canvas repaint, no texture or buffer upload in play, nothing
// allocated (set() takes numbers only). ONE mesh, ONE draw call (the plate
// is a quad of the same mesh).
import * as THREE from 'three';
import { FONT, COLORS } from './theme.js';

export const GLYPHS = 'SCOREBALTDPNGHIWYX0123456789×/★: ';
const G = {};
for (let i = 0; i < GLYPHS.length; i++) G[GLYPHS[i]] = i;
const G0 = G['0'];
const COLS = 8;
const ROWS = Math.ceil(GLYPHS.length / COLS);
const CW = 80; // atlas cell px
export const COUNTER_GLYPH = Object.freeze({ cell: 88, font: 84 }); // (the atlas: a cell's height, its font)
const CH = COUNTER_GLYPH.cell;
const FONT_PX = COUNTER_GLYPH.font; // (a digit ~0.68 of the cell's height)
const ACCENT = 100; // a glyph index + ACCENT: drawn in the accent
const MUTED = 200; // ... + MUTED: in the label colour

// The words row 2 can show (set()'s `line`: an index, no strings in play).
// 1-3 the ball machine's targets (drill.js DRILL.zoneNames), 4-6 Serve
// practice's (DRILL.serveNames), 7 the prompt after a round.
export const COUNTER_LINES = Object.freeze(['', 'DEEP CROSS', 'DEEP LINE', 'SHORT ANGLE', 'WIDE', 'BODY', 'T', 'A / X: AGAIN']); // (round 9: the buttons as everywhere else, 'A / X')
export const LINE_AGAIN = 7;
// the words as glyph indices (-1: a space), made once: set() reads numbers only
const glyphsOf = (w) => Int16Array.from([...w].map((ch) => (ch === ' ' ? -1 : G[ch])));
const LINE_GLYPHS = COUNTER_LINES.map(glyphsOf);
const WORD_BALL = glyphsOf('BALL');
const WORD_IN = glyphsOf('IN');
const G_SLASH = G['/'];
const G_TIMES = G['×'];
// the glyph heights by index (set()'s helpers take integers only)
const H_SMALL = 0;
const H_BIG = 1;
const H_LINE = 2;

export const COUNTER = Object.freeze({
  bigH: 0.43, // m: a big glyph's quad (the numbers)
  lineH: 0.42, // ... the target's name
  smallH: 0.34, // ... the word before the numbers
  pad: 0.1, // m: the panel's inner margin
  bar: 0.05, // m: the accent bar on its left
  radius: 0.09, // m: its corners
  gap: 0.1, // m between the word, the numbers and the multiplier
  // slot groups (see set())
  label: 4, value: 7, mult: 3, line: 12,
  position: new THREE.Vector3(7.6, 1.3, 2.4),
  lookAt: new THREE.Vector3(0, 1.7, 12.9),
});
const NSLOTS = COUNTER.label + COUNTER.value + COUNTER.mult + COUNTER.line;
const HEIGHTS = new Float64Array([COUNTER.smallH, COUNTER.bigH, COUNTER.lineH]);
const S_L = 0;
const S_V = S_L + COUNTER.label;
const S_M = S_V + COUNTER.value;
const S_LN = S_M + COUNTER.mult;

// Each glyph's advance (x its height): measured on the atlas's own font when
// there is a canvas, else a typical face's (digits 0.56, capitals 0.66).
const ADV = new Float32Array(GLYPHS.length);
function measureAdvances(g) {
  for (let i = 0; i < GLYPHS.length; i++) {
    const ch = GLYPHS[i];
    let a = ch === ' ' ? 0.3 : /[0-9]/.test(ch) ? 0.56 : ch === '/' || ch === ':' ? 0.36 : 0.66;
    if (g && ch !== ' ') {
      g.font = `800 ${FONT_PX}px ${FONT}`;
      const w = g.measureText(ch).width;
      if (w > 0) a = (w / FONT_PX) * (FONT_PX / CH) + 0.06; // (the quad is the cell's height; a little air)
    }
    ADV[i] = a;
  }
}

function atlas() {
  const c = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!c) {
    measureAdvances(null);
    return null;
  }
  c.width = COLS * CW;
  c.height = ROWS * CH;
  const g = c.getContext('2d');
  if (!g) {
    measureAdvances(null);
    return null;
  }
  measureAdvances(g);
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

const hex = (c) => new THREE.Color(c);

const vert = /* glsl */ `
attribute vec3 aSlot; // x: slot (-1: the plate), y, z: corner
uniform float uGlyph[${NSLOTS}];
uniform float uX[${NSLOTS}]; // each glyph's centre (m, the plate's x)
uniform vec2 uCell; // a cell's size in the atlas (uv)
uniform float uCols;
varying vec2 vUv;
varying float vKind; // 0 plate, 1 glyph, 2 accent glyph, 3 muted glyph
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
  vKind = g >= 200.0 ? 3.0 : g >= 100.0 ? 2.0 : 1.0;
  float col = mod(gi, uCols);
  float row = floor(gi / uCols);
  vUv = vec2((col + c.x) * uCell.x, 1.0 - (row + 1.0 - c.y) * uCell.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position + vec3(uX[i], 0.0, 0.0), 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uInk;
uniform vec3 uAccent;
uniform vec3 uMuted;
uniform vec3 uPanel;
uniform vec4 uShape; // the plate: width, height, corner radius, accent bar width (m)
varying vec2 vUv;
varying float vKind;
void main() {
  if (vKind < 0.5) {
    // the cards' panel: a rounded rectangle, a hairline edge, the accent bar on the left
    vec2 p = (vUv - 0.5) * uShape.xy;
    vec2 q = abs(p) - (0.5 * uShape.xy - uShape.z);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uShape.z;
    float a = 1.0 - smoothstep(-0.006, 0.0, d);
    if (a <= 0.0) discard;
    float edge = smoothstep(-0.016, -0.008, d);
    vec3 col = mix(uPanel, vec3(1.0), 0.14 * edge);
    if (vUv.x * uShape.x < uShape.w) col = uAccent;
    gl_FragColor = vec4(col, 0.9 * a + 0.1 * a * edge);
    return;
  }
  float a = texture2D(uMap, vUv).a;
  gl_FragColor = vec4(vKind > 2.5 ? uMuted : vKind > 1.5 ? uAccent : uInk, a);
}`;

export class DrillCounter {
  constructor() {
    const C = COUNTER;
    const tex = atlas(); // (measures the advances first)
    const wide = (w, h) => [...w].reduce((a, ch) => a + ADV[G[ch]] * h, 0);
    // the widest row 1 (a drill's "BALL 20/20 ×4", Serve practice's "IN 150/150") and row 2 ("SHORT ANGLE") decide the plate's width
    const digit = Math.max(...[...'0123456789'].map((ch) => ADV[G[ch]]));
    const row1 = Math.max(wide('BALL', C.smallH) + C.gap + (4 * digit + ADV[G['/']]) * C.bigH + C.gap + (ADV[G['×']] + digit) * C.bigH, wide('IN', C.smallH) + C.gap + (6 * digit + ADV[G['/']]) * C.bigH);
    let row2 = 0;
    for (const w of COUNTER_LINES) row2 = Math.max(row2, wide(w, C.lineH));
    const W = C.bar + 2 * C.pad + Math.max(row1, row2);
    const H = 2 * C.pad + C.bigH + 0.06 + C.lineH;
    this.size = { width: W, height: H };
    this._left = -W / 2 + C.bar + C.pad; // where the words start (m)
    const quads = NSLOTS + 1;
    const pos = new Float32Array(quads * 4 * 3);
    const slot = new Float32Array(quads * 4 * 3);
    const index = [];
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
    // a group's quads: centred on x = 0 (the shader moves each to its uX), h tall, bottom at yb
    const group = (s0, n, yb, h) => {
      const w = h * (CW / CH);
      for (let i = 0; i < n; i++) put(1 + s0 + i, -w / 2, yb, w / 2, yb + h, s0 + i);
    };
    const top = H / 2 - C.pad;
    const b0 = top - C.bigH;
    const b1 = b0 - 0.06 - C.lineH;
    const lift = (C.bigH - C.smallH) * 0.18; // (the small word sits on the digits' baseline, more or less)
    group(S_L, C.label, b0 + lift, C.smallH);
    group(S_V, C.value, b0, C.bigH);
    group(S_M, C.mult, b0, C.bigH);
    group(S_LN, C.line, b1, C.lineH);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSlot', new THREE.BufferAttribute(slot, 3));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    this.glyphs = new Float32Array(NSLOTS).fill(-1);
    this.xs = new Float32Array(NSLOTS);
    this.uniforms = {
      uGlyph: { value: this.glyphs },
      uX: { value: this.xs },
      uCell: { value: new THREE.Vector2(1 / COLS, 1 / ROWS) },
      uCols: { value: COLS },
      uMap: { value: tex },
      uInk: { value: hex(COLORS.ink) },
      uAccent: { value: hex(COLORS.accent) },
      uMuted: { value: hex(COLORS.muted) },
      uPanel: { value: new THREE.Color(0.031, 0.051, 0.09) }, // (COLORS.panel's rgb)
      uShape: { value: new THREE.Vector4(W, H, C.radius, C.bar) },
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
    this._last = new Float64Array(5).fill(NaN); // what set() last drew (a change of any number redraws)
    this._cur = new Float64Array(1); // the x (m) where the next glyph goes (a double kept here: returned, it would be boxed)
  }

  // score (on the boards: not drawn), multiplier (1: not shown), ball / of,
  // best (on the boards: not drawn), line (COUNTER_LINES' index), serve
  // (Serve practice: "IN" for "BALL"). Numbers only.
  set(score, mult, ball, of, best, line = 0, serve = false) {
    const L = this._last;
    const sv = serve ? 1 : 0;
    if (L[0] === mult && L[1] === ball && L[2] === of && L[3] === line && L[4] === sv) return;
    L[0] = mult;
    L[1] = ball;
    L[2] = of;
    L[3] = line;
    L[4] = sv;
    const C = COUNTER;
    const g = this.glyphs;
    const X = this._cur;
    g.fill(-1);
    X[0] = this._left;
    this._word(S_L, serve ? WORD_IN : WORD_BALL, MUTED, H_SMALL, S_V);
    X[0] += C.gap;
    let i = this._num(S_V, ball, 0, S_M, H_BIG);
    if (i < S_M) i = this._glyph(i, G_SLASH, 0, H_BIG);
    this._num(i, of, 0, S_M, H_BIG);
    if (mult > 1) {
      X[0] += C.gap;
      this._glyph(S_M, G_TIMES, ACCENT, H_BIG);
      this._num(S_M + 1, mult, ACCENT, S_M + C.mult, H_BIG);
    }
    X[0] = this._left;
    this._word(S_LN, LINE_GLYPHS[line] || LINE_GLYPHS[0], ACCENT, H_LINE, S_LN + C.line);
  }

  // glyph gi (+ tone) in slot i at the cursor, HEIGHTS[hk] tall; returns the next slot
  // (every argument an integer: a double passed to a call that is not inlined is boxed, an allocation)
  _glyph(i, gi, tone, hk) {
    const a = ADV[gi] * HEIGHTS[hk];
    this.glyphs[i] = gi + tone;
    this.xs[i] = this._cur[0] + a / 2;
    this._cur[0] += a;
    return i + 1;
  }

  // a word (its glyph indices: -1 a space) from slot i at the cursor, never at or past slot `end`
  _word(i, w, tone, h, end) {
    for (let k = 0; k < w.length && i < end; k++, i++) {
      const gi = w[k] < 0 ? G[' '] : w[k];
      this._glyph(i, gi, tone, h);
      if (w[k] < 0) this.glyphs[i] = -1;
    }
    return i;
  }

  // the digits of n (>= 0) from slot i at the cursor, never at or past `end`; returns the next slot
  _num(i, n, tone, end, h) {
    n = Math.max(0, Math.floor(n));
    let d = 1;
    while (d * 10 <= n) d *= 10;
    for (; d >= 1 && i < end; d = Math.floor(d / 10)) {
      i = this._glyph(i, G0 + (Math.floor(n / d) % 10), tone, h); // ('0'..'9' are consecutive in GLYPHS)
      if (d === 1) break;
    }
    return i;
  }
}
