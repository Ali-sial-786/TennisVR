// The courtside speed display: a small LED board (1.6 m x 0.6 m, beside the
// umpire chair, facing the near baseline) that shows the last serve's speed
// for either player and, for the human, each groundstroke's speed and spin.
// It exists because the big scoreboard (a 1024 x 512 canvas) only repaints
// after the point when a person is playing: re-uploading it mid-rally was a
// dropped frame on a headset. This board is its own 256 x 96 canvas
// (~100 KB per upload instead of 2 MB), so it can update during play, at a
// moment that cannot coincide with your own contact (speedBoardSafe).
//
// Layout: three big amber seven-segment digits (0.45 m tall: ~2° from the
// near baseline, ~13 px even at the emulator's ~7 px/°), and a column with
// the unit, what it was (1ST SERVE / 2ND SERVE / TOPSPIN / SLICE / FLAT) and
// who served or the spin rate. Repainted only when the readout changes.
//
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
    paint(this.ctx, BLANK_READOUT);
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
    this.texture.needsUpdate = true;
    this.paints++;
    return true;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

function fitText(g, text, x, y, maxW, size, weight = 700) {
  let s = size;
  g.font = `${weight} ${s}px ${FONT}`;
  while (s > 9 && g.measureText(text).width > maxW) {
    s -= 1;
    g.font = `${weight} ${s}px ${FONT}`;
  }
  g.fillText(text, x, y);
}

function paint(g, r) {
  const W = SPEED_BOARD_PX.w;
  const H = SPEED_BOARD_PX.h;
  g.fillStyle = '#05070a';
  g.fillRect(0, 0, W, H);
  // the LED matrix behind everything: faint dots
  g.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 2; y < H; y += 4) for (let x = 2; x < W; x += 4) g.fillRect(x, y, 1, 1);
  // three digit cells, right-aligned, unlit segments faintly visible
  const dw = 42;
  const dh = 72;
  const gap = 8;
  const x0 = 8;
  const y0 = 12;
  const d = r.digits;
  for (let i = 0; i < 3; i++) {
    const ch = d.length ? d[d.length - 3 + i] : '-';
    const x = x0 + i * (dw + gap);
    if (ch === undefined) segDigit(g, '8', x, y0, dw, dh, AMBER_OFF, AMBER_OFF);
    else segDigit(g, ch, x, y0, dw, dh, AMBER, AMBER_OFF);
  }
  // the column: unit, what, who / spin
  const cx = x0 + 3 * (dw + gap) + 4;
  const cw = W - cx - 6;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillStyle = '#aeb6c2';
  fitText(g, r.unit, cx, 22, cw, 18);
  g.fillStyle = '#d9f23e';
  fitText(g, r.mid, cx, 49, cw, 19);
  g.fillStyle = '#eef2f6';
  if (r.low) fitText(g, r.low, cx, 75, cw, 18);
}
