// The world-space caption: a restrained broadcast lower-third ('OUT',
// 'ACE · 189 KM/H', 'BREAK POINT · MORETTI') that floats low in front of
// the player for a moment, a quiet note for instructions, or a stats card
// (match summary, practice bests). It lazily follows head yaw rather than
// being head-locked (a head-locked label smears with every head movement);
// it settles in your view the way a broadcast caption would.
//
// Look and rules:
//   - small: a caption is 0.62 m x 0.155 m at 2.2 m (16 x 4 deg), its main
//     word ~1.2 deg tall, the second line ~0.7 deg; a card 0.96 x 0.6 m;
//   - low and out of the ball's way: 17 deg below eye level (the far court,
//     the net and a serve toss are all above that), centred;
//   - see-through: a dark translucent backing with an accent bar on the
//     left, no frame, no glow;
//   - depth-tested: it sits 2.2 m out, so your racket and hands (closer)
//     draw in front of it, never behind;
//   - never while you toss, nor while a ball is coming at you: the caller
//     passes hold = true and the caption fades out and waits (a call that
//     waited more than WAIT_MAX s is dropped, a card waits for its moment);
//   - capitals: calls are all caps on both lines (names, "8 CM OUT"); notes
//     (instructions, hints) keep sentence case under an all-caps title.
//
// Uploads: a caption is one 512 x 128 canvas (no mipmaps: it is shown at
// ~1:1, 256 KB per paint), a card its own 512 x 424 canvas (850 KB, only at
// a match's start and end or a practice's end); each is painted only when it
// starts, which only happens while the caller says it is safe. The serve
// hint has its own canvas, painted once at construction (warmGPU uploads it
// with everything else), so showing it while you hold the ball uploads
// nothing. The per-frame update moves, scales and fades it (no allocations).
//
// A card may carry a footer (card.footer: the actions it is waiting for,
// "A / X  Play again  ·  B / Y  Menu"), drawn on a strip along its bottom.
import * as THREE from 'three';
import { roundRect } from './scoreboard.js';

const W = 512;
const H = 424; // a card's canvas (8 stat rows and a footer)
const LABEL_H = 128; // a caption's canvas
const HINT_H = 168; // the serve hint's own canvas: up to four lines
const FOOTER_H = 50; // a card's action strip
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export const CALLOUT = Object.freeze({
  dist: 2.2, // m in front of the head
  dropDeg: 17, // the caption's centre below eye level
  cardDropDeg: 13,
  labelW: 0.62, // m
  cardW: 0.96,
  canvas: { w: W, h: H, labelH: LABEL_H },
  font: { main: 54, sub: 30, noteTitle: 34, note: 28, cardTitle: 32, cardSub: 20, cardRow: 26, cardHead: 24, cardFooter: 24 },
});
export const CAP_RATIO = 0.71;
const IN_T = 0.18;
const OUT_T = 0.3;
const MIN_HOLD = 0.45; // a queued caption waits at least this long before replacing the current one
const QUEUE_MAX = 3;
export const WAIT_MAX = 2.5; // s a held call may wait before it is dropped (cards wait)

const _head = new THREE.Vector3();

export class Callout {
  constructor({ canvas = null, hintText = '' } = {}) {
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = LABEL_H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = noMips(new THREE.CanvasTexture(this.canvas));
    // cards (match intro, match summary, practice bests)
    this.cardCanvas = document.createElement('canvas');
    this.cardCanvas.width = W;
    this.cardCanvas.height = H;
    this.cardCtx = this.cardCanvas.getContext('2d');
    this.cardTexture = noMips(new THREE.CanvasTexture(this.cardCanvas));
    // the serve hint, painted once
    this.hintText = hintText;
    this.hintCanvas = document.createElement('canvas');
    this.hintCanvas.width = W;
    this.hintCanvas.height = HINT_H;
    this.hintTexture = noMips(new THREE.CanvasTexture(this.hintCanvas));
    if (hintText) paintLabel(this.hintCanvas.getContext('2d'), { text: hintText, sub: '', color: '#e8f5a8', note: true }, HINT_H, 4);
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthTest: true, // the racket and hands are closer: they draw in front
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    });
    this.material.userData.textures = [this.texture, this.hintTexture, this.cardTexture]; // warmGPU uploads all three
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = 900; // after the opaque world, depth-tested
    this.mesh.frustumCulled = false;
    this.object3D = new THREE.Group();
    this.object3D.name = 'callout';
    this.object3D.add(this.mesh);
    this.object3D.visible = false;

    this.queue = [];
    this.current = null;
    this.age = 0;
    this.yaw = 0;
    this.placed = false;
    this.vis = 0; // 0..1: faded out while held
    this.held = false; // the last update's hold
    this.paints = 0; // canvas paints (each one is an upload)
  }

  // Show a caption. If one is already up it gives way after MIN_HOLD seconds.
  // opts: {sub, color (CSS colour of the main line and the accent bar),
  //   seconds = 1.6, small / note (an instruction: sentence case, quieter),
  //   card ({title, sub, cols:[a, b], rows:[[label, a, b?, better?]]})}
  show(text, { sub = '', color = '#ffffff', seconds = 1.6, small = false, note = false, card = null } = {}) {
    const item = { text: String(text), sub: sub ? String(sub) : '', color, seconds: Math.max(0.5, seconds), note: !!(small || note), card, hint: this.hintText && String(text) === this.hintText, waited: 0 };
    if (!this.current) {
      // nothing up: start now unless the last frame said to hold (then the
      // next safe update starts it)
      if (this.held || this.queue.length) this.queue.push(item);
      else this._start(item);
      return;
    }
    // same text again (e.g. repeated 'FAULT'): just restart it
    if (this.current.text === item.text && this.current.sub === item.sub && this.queue.length === 0) {
      this.age = Math.min(this.age, IN_T);
      this.current.seconds = item.seconds;
      return;
    }
    if (this.queue.length >= QUEUE_MAX) this.queue.shift();
    this.queue.push(item);
  }

  // A different serve hint (the Play style changed): repainted now, from a
  // settings change, never in play (main.js uploads it at once). Returns
  // true if it changed.
  setHint(text) {
    text = String(text || '');
    if (text === this.hintText) return false;
    if (this.current && this.current.hint) this.clear();
    this.hintText = text;
    paintLabel(this.hintCanvas.getContext('2d'), { text, sub: '', color: '#e8f5a8', note: true }, HINT_H, 4);
    this.hintTexture.needsUpdate = true;
    return true;
  }

  clear() {
    this.queue.length = 0;
    this.current = null;
    this.object3D.visible = false;
    this.vis = 0;
  }

  // Fade the current caption out now (if it shows `text`, when given), and
  // drop it from the queue if it has not started.
  dismiss(text = null) {
    for (let i = this.queue.length - 1; i >= 0; i--) if (text !== null && this.queue[i].text === text) this.queue.splice(i, 1);
    const cur = this.current;
    if (!cur || (text !== null && cur.text !== text)) return;
    this.age = Math.max(this.age, cur.seconds - OUT_T);
  }

  get active() {
    return !!this.current || this.queue.length > 0;
  }

  _start(item) {
    this.current = item;
    this.age = 0;
    const card = !!item.card;
    if (item.hint) {
      this.material.map = this.hintTexture;
    } else if (card) {
      this.material.map = this.cardTexture;
      paintCard(this.cardCtx, item.card, item.color);
      this.cardTexture.needsUpdate = true;
      this.paints++;
      // the mesh shows the drawn part (the top of the canvas)
      const frac = cardHeight(item.card) / H;
      this.cardTexture.repeat.set(1, frac);
      this.cardTexture.offset.set(0, 1 - frac);
    } else {
      this.material.map = this.texture;
      paintLabel(this.ctx, item, LABEL_H);
      this.texture.needsUpdate = true;
      this.paints++;
    }
    const w = card ? CALLOUT.cardW : CALLOUT.labelW;
    this.mesh.scale.set(w, (w * (card ? cardHeight(item.card) : item.hint ? HINT_H : LABEL_H)) / W, 1);
    this.object3D.visible = true;
  }

  // camera: the (XR) camera; its matrixWorld gives the head pose.
  // hold: true while a caption must not show (your toss, a ball coming at
  // you): the current one fades out and waits, nothing new starts.
  update(dt, camera, hold = false) {
    this.held = hold;
    // waiting calls go stale (cards and notes wait for their moment)
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i];
      if (hold) q.waited += dt;
      if (!q.card && !q.note && q.waited > WAIT_MAX) this.queue.splice(i, 1);
    }
    if (!this.current) {
      if (hold || !this.queue.length) {
        this.object3D.visible = false;
        return;
      }
      this._start(this.queue.shift());
    }
    const cur = this.current;
    this.vis = hold ? Math.max(0, this.vis - dt * 8) : Math.min(1, this.vis + dt * 6);
    if (hold) {
      cur.waited += dt;
      if (!cur.card && !cur.note && cur.waited > WAIT_MAX) this.age = cur.seconds; // stale: drop it
    } else this.age += dt;

    // a waiting caption cuts the current one short (but never before MIN_HOLD)
    if (this.queue.length && this.age < cur.seconds - OUT_T && this.age >= MIN_HOLD) {
      this.age = Math.max(this.age, cur.seconds - OUT_T);
    }
    if (this.age >= cur.seconds) {
      this.current = null;
      const next = !hold && this.queue.shift();
      if (next) this._start(next);
      else {
        this.object3D.visible = false;
        this.placed = false;
        this.vis = 0;
        return;
      }
    }
    const item = this.current;

    // head pose from the camera's world matrix
    const e = camera.matrixWorld.elements;
    _head.set(e[12], e[13], e[14]);
    let fx = -e[8];
    let fz = -e[10];
    if (fx * fx + fz * fz < 1e-6) {
      // looking straight up/down: use the camera's up vector instead
      fx = e[4];
      fz = e[6];
    }
    const targetYaw = Math.atan2(fx, fz);
    if (!this.placed) {
      this.yaw = targetYaw;
      this.placed = true;
    } else {
      let d = targetYaw - this.yaw;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      // lazy: drift slowly for small head turns, catch up faster for big ones
      const rate = Math.abs(d) > 0.6 ? 5 : Math.abs(d) > 0.2 ? 2.5 : 0.8;
      this.yaw += d * (1 - Math.exp(-rate * dt));
    }

    const a = this.age;
    const t = item.seconds;
    let opacity = 1;
    let lift = 0;
    if (a < IN_T) opacity = a / IN_T;
    else if (a > t - OUT_T) {
      const k = Math.min(1, (a - (t - OUT_T)) / OUT_T);
      opacity = 1 - k * k;
      lift = 0.02 * k;
    }
    const drop = ((item.card ? CALLOUT.cardDropDeg : CALLOUT.dropDeg) * Math.PI) / 180;
    const o = this.object3D;
    const horiz = CALLOUT.dist * Math.cos(drop);
    o.position.set(_head.x + Math.sin(this.yaw) * horiz, _head.y - CALLOUT.dist * Math.sin(drop) + lift, _head.z + Math.cos(this.yaw) * horiz);
    o.lookAt(_head); // Object3D.lookAt uses three's internal scratch, no allocation
    this.material.opacity = opacity * this.vis;
    o.visible = this.material.opacity > 0.002;
  }

  dispose() {
    this.texture.dispose();
    this.hintTexture.dispose();
    this.cardTexture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

function noMips(t) {
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

// Draw text condensed sideways to fit maxW (letters keep their height).
function fitDraw(g, text, x, y, maxW, align = 'left') {
  const w = g.measureText(text).width;
  const k = w > maxW ? maxW / w : 1;
  g.save();
  g.translate(x, y);
  g.scale(k, 1);
  g.textAlign = align;
  g.fillText(text, 0, 0);
  g.restore();
  return k;
}

// Greedy word wrap to maxW with the current font, at most `max` lines.
export function wrapLines(g, text, maxW, max = 2) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && g.measureText(t).width > maxW && lines.length < max - 1) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

// The caption's text as drawn: calls in capitals, notes as written.
export function captionText(item) {
  if (item.note) return { title: item.sub ? item.text.toUpperCase() : '', body: item.sub || item.text };
  return { main: item.text.toUpperCase(), sub: item.sub.toUpperCase() };
}

// A caption on the top h px: translucent backing, accent bar on the left.
// A note wraps to `maxLines` lines (3 on a caption, 4 on the serve hint).
function paintLabel(g, item, h, maxLines = 3) {
  const F = CALLOUT.font;
  g.clearRect(0, 0, W, H);
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(6, 10, 18, 0.66)';
  roundRect(g, 0, 0, W, h, 14);
  g.fill();
  g.fillStyle = item.color;
  roundRect(g, 0, 0, 10, h, 5);
  g.fill();
  const x = 28;
  const maxW = W - x - 20;
  if (item.note) {
    const { title, body } = captionText(item);
    let y = h / 2;
    if (title) {
      g.font = `800 ${F.noteTitle}px ${FONT}`;
      g.fillStyle = item.color;
      fitDraw(g, title, x, 30, maxW);
    }
    g.font = `600 ${F.note}px ${FONT}`;
    g.fillStyle = '#e6ecf3';
    const lines = wrapLines(g, body, maxW, title ? 2 : maxLines);
    const lh = F.note + 6;
    y = title ? 72 : h / 2 - ((lines.length - 1) * lh) / 2;
    for (let i = 0; i < lines.length; i++) fitDraw(g, lines[i], x, y + i * lh, maxW);
    return;
  }
  const { main, sub } = captionText(item);
  g.font = `900 ${F.main}px ${FONT}`;
  g.fillStyle = item.color;
  fitDraw(g, main, x, sub ? 46 : h / 2 + 2, maxW);
  if (sub) {
    g.font = `700 ${F.sub}px ${FONT}`;
    g.fillStyle = '#dce4ee';
    fitDraw(g, sub, x, 98, maxW);
  }
}

// A stats card on the whole canvas: a small all-caps kicker (sub) and the
// title, then rows on a fixed grid: the label left, one right-aligned value
// column per player (names over them), the better number of a pair in the
// accent; rows with one value (Longest rally, practice bests) run the full
// width with the value at the right edge.
// card: {title, sub, cols: [nameA, nameB], rows: [[label, a, b?, better?]],
// footer?} where better is 'high' (default) | 'low' | 'none'. The card's
// height follows its rows (the mesh shows the whole canvas, so the unused
// part below is transparent), the footer sits under the last row.
export const CARD_GRID = Object.freeze({ x: 24, colA: 372, colB: 488, rowY: 122, rowH: 31, headY: 94, factX: 196 });
function paintCard(g, card, color = '#d9f23e') {
  const F = CALLOUT.font;
  const G = CARD_GRID;
  const ch = cardHeight(card);
  g.clearRect(0, 0, W, H);
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(6, 10, 18, 0.8)';
  roundRect(g, 0, 0, W, ch, 16);
  g.fill();
  g.fillStyle = color;
  roundRect(g, 0, 0, 10, ch, 5);
  g.fill();

  g.fillStyle = '#9aa7b8';
  g.font = `700 ${F.cardSub}px ${FONT}`;
  if (card.sub) fitDraw(g, String(card.sub).toUpperCase(), G.x, 22, W - G.x - 20);
  g.fillStyle = color;
  g.font = `900 ${F.cardTitle}px ${FONT}`;
  fitDraw(g, String(card.title || '').toUpperCase(), G.x, 54, W - G.x - 20);
  g.fillStyle = 'rgba(255,255,255,0.14)';
  g.fillRect(G.x, 76, W - G.x - 20, 2);

  const rows = card.rows || [];
  const cols = card.cols || [];
  const paired = rows.some((r) => r.length > 2 && r[2] !== undefined && r[2] !== null);
  const colW = G.colB - G.colA - 12;
  if (paired && cols.length === 2) {
    g.fillStyle = '#9aa7b8';
    g.font = `800 ${F.cardHead}px ${FONT}`;
    fitDraw(g, String(cols[0]).toUpperCase(), G.colA, G.headY, colW, 'right');
    fitDraw(g, String(cols[1]).toUpperCase(), G.colB, G.headY, colW, 'right');
  }
  let y = paired ? G.rowY : G.headY + 4;
  for (let i = 0; i < rows.length; i++) {
    const [label, a, b, better = 'high'] = rows[i];
    const single = b === undefined || b === null;
    if (single && paired) {
      // a full-width row below the pairs, set off by a rule
      g.fillStyle = 'rgba(255,255,255,0.1)';
      g.fillRect(G.x, y - G.rowH / 2 + 2, W - G.x - 20, 2);
      y += 6;
    }
    g.font = `600 ${F.cardRow}px ${FONT}`;
    g.fillStyle = paired ? '#dce4ee' : '#9fb0c4';
    if (!paired) {
      // a card of facts (the match intro): labels in a narrow column, values left-aligned after them
      fitDraw(g, String(label), G.x, y, G.factX - G.x - 12);
      g.font = `800 ${F.cardRow}px ${FONT}`;
      g.fillStyle = '#ffffff';
      fitDraw(g, String(a), G.factX, y, W - G.factX - 20);
      y += G.rowH;
      continue;
    }
    fitDraw(g, String(label), G.x, y, (single ? G.colB - 90 : G.colA - colW - 12) - G.x);
    g.font = `800 ${F.cardRow}px ${FONT}`;
    if (single) {
      g.fillStyle = '#ffffff';
      fitDraw(g, String(a), G.colB, y, 120, 'right');
    } else {
      const na = Number(a);
      const nb = Number(b);
      const cmp = better === 'none' || !Number.isFinite(na) || !Number.isFinite(nb) || na === nb ? 0 : better === 'low' ? nb - na : na - nb;
      g.fillStyle = cmp > 0 ? color : '#ffffff';
      fitDraw(g, String(a), G.colA, y, colW, 'right');
      g.fillStyle = cmp < 0 ? color : '#ffffff';
      fitDraw(g, String(b), G.colB, y, colW, 'right');
    }
    y += G.rowH;
  }
  if (card.footer) {
    const fy = ch - FOOTER_H;
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(10, fy, W - 10, FOOTER_H - 6);
    g.font = `700 ${F.cardFooter}px ${FONT}`;
    g.fillStyle = '#e6ecf3';
    fitDraw(g, String(card.footer), (W + 10) / 2, fy + (FOOTER_H - 6) / 2, W - 40, 'center');
  }
}

// The card's drawn height for its rows (and footer), at most the canvas.
export function cardHeight(card) {
  const rows = card.rows || [];
  const paired = rows.some((r) => r.length > 2 && r[2] !== undefined && r[2] !== null);
  const singlesAfterPairs = paired ? rows.filter((r) => r[2] === undefined || r[2] === null).length : 0;
  const body = (paired ? CARD_GRID.rowY : CARD_GRID.headY + 4) + Math.max(0, rows.length - 0.5) * CARD_GRID.rowH + singlesAfterPairs * 6 + 12;
  return Math.min(H, Math.ceil(body + (card.footer ? FOOTER_H : 0)));
}
