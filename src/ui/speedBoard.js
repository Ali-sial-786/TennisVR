// The courtside speed display: a small LED board (1.6 m x 0.6 m, beside the
// umpire chair, facing the near baseline) that shows the last serve's speed
// for either player and, for the human, each groundstroke's speed and spin.
// It exists because the big scoreboard (a 1024 x 512 canvas) only repaints
// after the point when a person is playing: re-uploading it mid-rally was a
// dropped frame on a headset. This board is its own 256 x 96 canvas
// (~100 KB instead of 2 MB, in bands of 12 KB a frame), so it can update during play, at a
// moment that cannot coincide with your own contact (speedBoardSafe).
//
// Layout (every letter >= 0.6 deg tall from the near baseline, 13.5 m
// away; test/boards.test.js): three big amber seven-segment digits (70 px of
// the 96, 0.44 m: ~1.9 deg), and a column of two short words in condensed
// capitals 33 px tall (0.62 deg): for a serve, who served (a three-letter
// code, YOU for you) over 1ST / 2ND; for your shot, the spin (TOPSPIN,
// SLICE, FLAT) over its rate in rpm. No unit: a speed board's digits are
// km/h. Repainted only when the readout changes.

// Readouts queue (at most a serve and your latest shot): a serve not yet
// shown keeps its turn, so the CPU's serve speed still appears when you
// return it (both become paintable as your return crosses the net), and each
// readout stays up at least SPEED_HOLD seconds before the next replaces it.
import * as THREE from 'three';
import { NEAR, rpm } from '../core/constants.js';
import { segDigit } from '../world/branding.js';

export const SPEED_BOARD_PX = Object.freeze({ w: 256, h: 96 });
export const SPEED_BOARD_SIZE = Object.freeze({ width: 1.6, height: 0.6 });
// After any racket contact, no repaint for this long (the old scoreboard rule)
export const SPEED_HIT_GUARD = 0.2;
// Below this many rpm a shot reads FLAT (the scoreboard's rule too)
export const FLAT_RPM = 150;
// (polish pass 2) Once the board is on the GPU a new readout goes up in bands of this many canvas rows,
// one a frame (12 KB each, eight frames: the digits change from the top down, as a LED board scans),
// never the whole 98 KB in one frame of a rally; the mipmaps come with the last band.
export const SPEED_BAND_ROWS = 12;
// Minimum time a readout stays up before a queued one replaces it (s)
export const SPEED_HOLD = Object.freeze({ serve: 1.5, shot: 0.6, blank: 0 });

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const AMBER = '#ffb547';
const AMBER_OFF = 'rgba(255,181,71,0.09)';

// May the board's texture be re-uploaded now? It must never land on a frame
// near your own racket contact:
//   - not within SPEED_HIT_GUARD s of any hit;
//   - not while you toss to serve;
//   - not while a ball is coming at you (in a rally, or a dead ball still
//     flying your way after the call);
//   - in a rally, only while the ball is on the far half going away from you:
//     right after your shot crosses the net, at least ~0.6 s before your next
//     contact (the old scoreboard rule, kept for this small board only).
// With no person playing (the exhibition) only the hit guard applies.
export function speedBoardSafe(game, sinceHit) {
  if (sinceHit <= SPEED_HIT_GUARD) return false;
  if (!game.nearIsHuman) return true;
  if (game.state === 'toss' && game.server === NEAR) return false;
  const free = game.ballHeld === null && game.ballInPlay;
  const st = game.ball.state;
  if (game.state === 'live') return free && st.position.z < -1 && st.velocity.z < 0;
  if (free && st.velocity.z > 0) return false; // still coming at you
  return true;
}

// The board's name for a player: 'YOU' for the human, 'CPU' for the CPU
// opponent in your game, else the surname (the exhibition), at most 9 letters.
export function boardName(name, isYou = false) {
  if (isYou) return 'YOU';
  const s = String(name || '').trim().toUpperCase();
  if (!s) return '';
  if (/\bCPU$/.test(s)) return 'CPU';
  const words = s.split(/\s+/);
  return words[words.length - 1].slice(0, 9);
}

const digits = (kmh) => String(Math.max(0, Math.min(999, Math.round(kmh))));

// A serve: speed, which serve, who served.
export function serveReadout(kmh, serveNumber = 1, who = '') {
  const d = digits(kmh);
  const mid = serveNumber === 2 ? '2ND SERVE' : '1ST SERVE';
  return { kind: 'serve', digits: d, unit: 'KM/H', mid, low: who, key: `s|${d}|${mid}|${who}` };
}

// A groundstroke or volley: speed and spin. topspin: rad/s about the axis
// that makes topspin positive (game 'hit' events' `topspin`).
export function shotReadout(kmh, topspin = 0) {
  const d = digits(kmh);
  const r = Math.round(Math.abs(rpm(topspin)) / 10) * 10;
  const flat = r < FLAT_RPM;
  const mid = flat ? 'FLAT' : topspin > 0 ? 'TOPSPIN' : 'SLICE';
  const low = flat ? '' : `${r} RPM`;
  return { kind: 'shot', digits: d, unit: 'KM/H', mid, low, key: `h|${d}|${mid}|${low}` };
}

export const BLANK_READOUT = Object.freeze({ kind: 'blank', digits: '', unit: 'KM/H', mid: 'SPEED', low: '', key: 'blank' });

export class SpeedBoard {
  constructor({ width = SPEED_BOARD_SIZE.width, height = SPEED_BOARD_SIZE.height } = {}) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = SPEED_BOARD_PX.w;
    this.canvas.height = SPEED_BOARD_PX.h;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.texture.name = 'speed-board';
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.material);
    this.mesh.name = 'speed-board';
    this.mesh.position.z = 0.002; // just proud of the housing
    this.queue = []; // readouts waiting to be painted (at most 2)
    this.shown = BLANK_READOUT; // the readout on the board
    this.holdUntil = 0;
    this.paints = 0;
    this.renderer = null; // main.js sets it: band uploads (without it, or before the first draw, the whole canvas)
    this._band = -1; // the next row to upload (-1: nothing pending)
    this.bandUploads = 0;
    paint(this.ctx, BLANK_READOUT);
  }

  // Part of the shown readout is not on the GPU yet (flush()).
  get pending() {
    return this._band >= 0;
  }

  // Uploads the next band, if any (the presenter calls it once a frame).
  flush() {
    if (this._band < 0) return false;
    const W = SPEED_BOARD_PX.w;
    const H = SPEED_BOARD_PX.h;
    const h = SPEED_BAND_ROWS;
    if (!this._bandCanvas) {
      this._bandCanvas = document.createElement('canvas');
      this._bandCanvas.width = W;
      this._bandCanvas.height = h;
      this._bandCtx = this._bandCanvas.getContext('2d');
      this._bandTex = new THREE.Texture(this._bandCanvas); // only a source for copyTextureToTexture
      this._bandAt = new THREE.Vector2();
    }
    const y0 = this._band;
    this._band = y0 + h < H ? y0 + h : -1;
    this._bandCtx.drawImage(this.canvas, 0, y0, W, h, 0, 0, W, h);
    this.texture.mipmapsAutoUpdate = this._band < 0;
    try {
      // (flipY: canvas rows y0.. are texture rows H - y0 - h ..)
      this.renderer.copyTextureToTexture(this._bandTex, this.texture, null, this._bandAt.set(0, H - y0 - h));
    } finally {
      this.texture.mipmapsAutoUpdate = true;
    }
    this.bandUploads++;
    return true;
  }

  _uploaded() {
    const r = this.renderer;
    const p = r && r.properties ? r.properties.get(this.texture) : null;
    return !!(p && p.__webglTexture && p.__version === this.texture.version);
  }

  // the newest readout, painted or not
  get readout() {
    return this.queue.length ? this.queue[this.queue.length - 1] : this.shown;
  }

  // something is waiting to be painted
  get dirty() {
    return this.queue.length > 0;
  }

  // Queue a readout. A blank clears the board's queue (a new game). Your
  // shots replace each other; a serve not yet shown keeps its place.
  set(readout) {
    if (!readout) return;
    const q = this.queue;
    if (readout.kind === 'blank') {
      q.length = 0;
      this.holdUntil = 0;
      if (this.shown.key !== readout.key) q.push(readout);
      return;
    }
    if (readout.key === this.readout.key) return;
    const last = q[q.length - 1];
    if (last && (last.kind !== 'serve' || readout.kind === 'serve')) q[q.length - 1] = readout;
    else q.push(readout);
    if (q.length > 2) q.splice(0, q.length - 2);
  }

  // A readout is waiting and the one on the board has been up long enough.
  ready(now) {
    return this.queue.length > 0 && now >= this.holdUntil;
  }

  // Paint the next queued readout (call when ready() and the moment is
  // safe). Returns true when the texture will be re-uploaded.
  draw(now = 0) {
    if (!this.queue.length) return false;
    const r = this.queue.shift();
    this.shown = r;
    this.holdUntil = now + (SPEED_HOLD[r.kind] ?? 0);
    paint(this.ctx, r);
    if (this._uploaded()) this._band = 0;
    else this.texture.needsUpdate = true;
    this.paints++;
    return true;
  }

  dispose() {
    if (this._bandTex) this._bandTex.dispose();
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

// The layout in canvas px (exported for the legibility test).
export const SPEED_LAYOUT = Object.freeze({ digit: { w: 38, h: 70, gap: 5, x: 6, y: 13 }, col: { x: 138, w: 112 }, font: 33, lines: [30, 70], minCondense: 0.62 });

// A player's three-letter code on the board (YOU stays YOU).
export const playerCode = (name) => String(name || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);

// The column's two words for a readout: [top, bottom], each a list of
// forms, longest first (the painter takes the first that fits condensed).
export function speedBoardLines(r) {
  if (r.kind === 'serve') return [[playerCode(r.low)], [r.mid.startsWith('2') ? '2ND' : '1ST']];
  if (r.kind === 'shot') return [[r.mid, r.mid.slice(0, 3)], [r.low ? r.low.replace(/\s*RPM$/, '') : '']];
  return [[''], ['']];
}

// Draw the first form that fits maxW condensed to >= minCondense (else the
// last form, condensed to fit): letters keep their height.
function fitWord(g, forms, x, y, maxW) {
  const L = SPEED_LAYOUT;
  g.font = `800 ${L.font}px ${FONT}`;
  let text = forms[forms.length - 1];
  let w = g.measureText(text).width;
  for (const f of forms) {
    const fw = g.measureText(f).width;
    if (fw * L.minCondense <= maxW) {
      text = f;
      w = fw;
      break;
    }
  }
  if (!text) return;
  const k = Math.min(0.92, maxW / Math.max(1, w));
  g.save();
  g.translate(x, y);
  g.scale(k, 1);
  g.fillText(text, 0, 0);
  g.restore();
}

// The LED matrix behind everything: faint dots. (perf pass 3: 1536 rectangles, drawn once: they were most
// of a repaint, and a readout is repainted in the middle of a rally)
let _back = null;
function backdrop(W, H) {
  if (_back) return _back;
  _back = document.createElement('canvas');
  _back.width = W;
  _back.height = H;
  const g = _back.getContext('2d');
  g.fillStyle = '#05070a';
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 2; y < H; y += 4) for (let x = 2; x < W; x += 4) g.fillRect(x, y, 1, 1);
  return _back;
}

function paint(g, r) {
  const W = SPEED_BOARD_PX.w;
  const H = SPEED_BOARD_PX.h;
  g.drawImage(backdrop(W, H), 0, 0);
  // three digit cells, right-aligned, unlit segments faintly visible
  const L = SPEED_LAYOUT;
  const { w: dw, h: dh, gap, x: x0, y: y0 } = L.digit;
  const d = r.digits;
  for (let i = 0; i < 3; i++) {
    const ch = d.length ? d[d.length - 3 + i] : '-';
    const x = x0 + i * (dw + gap);
    if (ch === undefined) segDigit(g, '8', x, y0, dw, dh, AMBER_OFF, AMBER_OFF);
    else segDigit(g, ch, x, y0, dw, dh, AMBER, AMBER_OFF);
  }
  // the column: two short words, condensed capitals
  const [top, bottom] = speedBoardLines(r);
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillStyle = '#d9f23e';
  fitWord(g, top, L.col.x, L.lines[0], L.col.w);
  g.fillStyle = '#eef2f6';
  fitWord(g, bottom, L.col.x, L.lines[1], L.col.w);
}
