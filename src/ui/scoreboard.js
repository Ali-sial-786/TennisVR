// Broadcast-style scoreboard on one canvas texture, shown on two boards:
//
//   the big board at the far end (31 m from the near baseline) shows the
//   top of the canvas: the two player rows (server ball, name, games per
//   set, the current point in an accent box);
//   the side board on the right (16 m away) shows the whole canvas: the
//   same rows plus the info strip (serve or shot speed, rally length,
//   practice numbers, the one-line match summary) and its tag (2ND SERVE,
//   RALLY 7, FINAL, SET 2...).
//
// Legibility at Quest 3's ~25 px/deg: everything on either board is at
// least 0.6 deg tall from the near baseline (eye 1.7 m at z = 12.3), the
// score digits ~0.9 deg; test/boards.test.js computes it from the layout
// below and the board placements (layout.js). Text never shrinks below its
// size to fit: long names are condensed sideways (letters keep their
// height, down to MIN_CONDENSE), the strip drops its secondary parts first
// (the tag, then " · " segments), so nothing is ever drawn smaller.
// All caps throughout (it is a sign). Repaints only when `set()` changed
// something; the presenter keeps every repaint and upload out of play.
//
// Uploads (round 6, docs/dev/reports/performance.md): a repaint used to be one
// 1024 x 512 texImage2D (2 MB, plus mipmaps) in a single frame. With a
// `renderer` set (the presenter sets it), a repaint after the first upload
// goes to the GPU in bands of BAND_ROWS canvas rows, one band per flush()
// (the presenter flushes once a frame, between points only), through
// copyTextureToTexture from a band-sized canvas (as the VR menu does), and
// only the part that changed: the player rows (score, names, server) or the
// info strip, or both. The mipmaps are rebuilt once, with the last band, so
// the board (which is always seen minified: its mip levels are what shows)
// switches to the new score at once, never half painted. Without a renderer,
// before the first upload or with a full upload pending, draw() uploads the
// whole canvas as before.
import * as THREE from 'three';

const W = 1024;
const H = 512;
export const BAND_ROWS = 64; // canvas rows per band upload (256 KB, a caption's size)
// The canvas rows each part of the board covers (they meet at ROWS_END: the
// rows end at BOARD_LAYOUT.rowsH = 332, the strip's backing starts at 336)
const ROWS_END = 336;

// The layout, in canvas px (exported for the legibility test).
export const BOARD_LAYOUT = Object.freeze({
  canvas: { w: W, h: H },
  rowsH: 332, // the big board shows canvas rows 0..rowsH
  rows: [{ y: 4, h: 160 }, { y: 172, h: 160 }],
  strip: { y: 342, h: 166 },
  font: { name: 92, games: 116, points: 124, strip: 92, tag: 92 },
  ballX: 40,
  nameX: 72,
  colW: 104,
  ptsW: 170,
  pad: 14,
});
// cap height / font size of a bold sans (system-ui: Roboto 0.711, DejaVu 0.729)
export const CAP_RATIO = 0.71;
export const MIN_CONDENSE = 0.68;

const C = {
  board: '#0b1424',
  boardEdge: '#1d2a40',
  row: '#132036',
  rowAlt: '#101b2e',
  ink: '#ffffff',
  dim: '#7f8da3',
  setCol: 'rgba(255,255,255,0.07)',
  accent: '#d9f23e',
  accentInk: '#10160a',
  strip: '#050a13',
  win: '#d9f23e',
};

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MODE_LABEL = { match: 'MATCH', rally: 'RALLY PRACTICE', serve: 'SERVE PRACTICE' };

export class Scoreboard {
  // opts: {width: the big board's width (m), canvas?: an existing <canvas>}
  // The big board's mesh (`mesh`) shows the rows; `sideGeometry` is a plane
  // of the whole canvas (1 m wide) for the side board.
  constructor({ width = 5.6, canvas = null } = {}) {
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8; // read at a grazing angle from the side of the court
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false });
    const rowsAspect = BOARD_LAYOUT.rowsH / W;
    const geo = new THREE.PlaneGeometry(1, rowsAspect);
    // the top rowsH px of the canvas (flipY: v = 1 is the canvas top)
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (1 - uv.getY(i)) * (BOARD_LAYOUT.rowsH / H));
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'scoreboard';
    this.mesh.scale.setScalar(width);
    this.sideGeometry = new THREE.PlaneGeometry(1, H / W);
    this.width = width;
    this.height = width * rowsAspect;

    this.snapshot = null;
    this.extras = { names: { near: 'YOU', far: 'OPPONENT' }, info: '', sub: '', mode: 'match' };
    this.dirty = true;
    this._key = '';
    this._rowsKey = ''; // what the player rows were last painted from
    this._stripKey = ''; // ... and the strip
    this.lastStrip = null; // what the strip drew (tests): {left, right, condense}
    // band uploads (see the header)
    this.renderer = null;
    this._bands = []; // [y0, y1, ...] canvas rows painted but not on the GPU yet
    this._bandCanvas = null;
    this._bandTex = null;
    this._bandAt = null;
    this.bandUploads = 0;
    this.fullUploads = 0;
  }

  // snapshot: MatchScore.snapshot() or null (practice modes: names + info only)
  // extras: {names:{near, far}, info, sub, mode}; omitted fields keep their value
  set(snapshot, extras) {
    if (snapshot !== undefined) this.snapshot = snapshot;
    if (extras) {
      if (extras.names) this.extras.names = { ...this.extras.names, ...extras.names };
      for (const k of ['info', 'sub', 'mode']) if (k in extras) this.extras[k] = extras[k] ?? '';
    }
    // cheap change detection so callers can set() every frame
    const key = JSON.stringify([this.snapshot, this.extras]);
    if (key !== this._key) {
      this._key = key;
      this.dirty = true;
    }
  }

  // Repaint if set() changed something. With band uploads (see the header)
  // only the changed part is queued for flush(); otherwise the whole canvas
  // goes up at the next render. parts (perf pass 3, the presenter): one part of
  // the board a call, the rows and then the strip (`dirty` until both are
  // done), and only its own pixels: painting and rasterising all of it was the
  // point's end's one long frame.
  draw(parts = false) {
    if (!this.dirty) return false;
    this.dirty = false;
    const snap = this.snapshot;
    const x = this.extras;
    const rowsKey = JSON.stringify([snap, x.names]);
    const stripKey = JSON.stringify([x.info, x.sub, x.mode, snap ? [snap.isOver, snap.winner, snap.isTiebreak, (snap.sets || []).length] : null]);
    const rows = rowsKey !== this._rowsKey;
    const strip = stripKey !== this._stripKey;
    if (parts && (rows || strip) && this._uploaded()) {
      const [y0, y1] = rows ? [0, ROWS_END] : [ROWS_END, H];
      const g = this.ctx;
      g.save();
      g.beginPath();
      g.rect(0, y0, W, y1 - y0);
      g.clip();
      this.lastStrip = paint(g, snap, x);
      g.restore();
      if (rows) this._rowsKey = rowsKey;
      else this._stripKey = stripKey;
      this.dirty = rows && strip;
      this._queue(y0, y1);
      return true;
    }
    this.lastStrip = paint(this.ctx, snap, x);
    this._rowsKey = rowsKey;
    this._stripKey = stripKey;
    if (!this._uploaded()) {
      this._full();
      return true;
    }
    if (rows) this._queue(0, ROWS_END);
    if (strip) this._queue(ROWS_END, H);
    return true;
  }

  // Bands still to upload (flush them between points).
  get pending() {
    return this._bands.length > 0 || (this.dirty && this._uploaded());
  }

  // What is painted is all on the GPU: the next part may be painted.
  get painted() {
    return this._bands.length === 0;
  }

  // Upload up to `max` queued bands (the presenter calls this once a frame
  // while it is safe). Returns the number uploaded.
  flush(max = 1) {
    const bands = this._bands;
    if (!bands.length) return 0;
    const r = this.renderer;
    const tex = this.texture;
    if (!r || !this._uploaded()) {
      // (not on the GPU yet, or a full upload pending: it includes the bands)
      bands.length = 0;
      return 0;
    }
    if (!this._bandCanvas) {
      this._bandCanvas = document.createElement('canvas');
      this._bandCanvas.width = W;
      this._bandTex = new THREE.Texture(this._bandCanvas); // only a source for copyTextureToTexture: never drawn, never uploaded itself
      this._bandAt = new THREE.Vector2();
    }
    const c = this._bandCanvas;
    const g = c.getContext('2d');
    let n = 0;
    while (bands.length && n < max) {
      const y0 = bands.shift();
      const y1 = bands.shift();
      const h = y1 - y0;
      if (c.height !== h) c.height = h; // (a resize clears it)
      else g.clearRect(0, 0, W, h);
      g.drawImage(this.canvas, 0, y0, W, h, 0, 0, W, h);
      // the mipmaps once, with the last band (until then the board shows the old score whole)
      tex.mipmapsAutoUpdate = bands.length === 0 && !this.dirty;
      try {
        // flipY: canvas rows y0..y1 are texture rows H - y1 .. H - y0
        r.copyTextureToTexture(this._bandTex, tex, null, this._bandAt.set(0, H - y0 - h));
      } finally {
        tex.mipmapsAutoUpdate = true;
      }
      this.bandUploads++;
      n++;
    }
    return n;
  }

  // The texture is on the GPU and up to date (nothing to upload whole).
  _uploaded() {
    const r = this.renderer;
    if (!r) return false;
    const props = r.properties.get(this.texture);
    return !!(props && props.__webglTexture && props.__version === this.texture.version);
  }

  _full() {
    this._bands.length = 0;
    this.texture.needsUpdate = true;
    this.fullUploads++;
  }

  // Queue canvas rows y0..y1 in bands of BAND_ROWS (a band already queued is not queued twice).
  _queue(y0, y1) {
    const bands = this._bands;
    for (let y = y0; y < y1; y += BAND_ROWS) {
      const e = Math.min(y1, y + BAND_ROWS);
      let have = false;
      for (let i = 0; i < bands.length; i += 2) if (bands[i] === y && bands[i + 1] === e) have = true;
      if (!have) bands.push(y, e);
    }
  }

  dispose() {
    if (this._bandTex) this._bandTex.dispose();
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.sideGeometry.dispose();
  }
}

// ---------------------------------------------------------------- strip --

// The strip's text from the game's info line: capitals, the speed without
// "Okafor serve" / "Your serve", the percentage dropped; then candidates
// with fewer " · " parts, most first.
export function stripCandidates(info) {
  let s = String(info || '').toUpperCase().trim();
  s = s.replace(/^[A-Z'’-]+ SERVE\s+/, '').replace(/\s*\(\d+\s*%\)/, '');
  s = s.replace(/\s+/g, ' ');
  if (!s) return [''];
  const parts = s.split(' · ');
  const out = [];
  for (let k = parts.length; k >= 1; k--) out.push(parts.slice(0, k).join(' · '));
  return out;
}

// Width of text at size px with a sideways condense factor.
function widthAt(g, text, size, weight = 800) {
  g.font = `${weight} ${size}px ${FONT}`;
  return g.measureText(text).width;
}

// Lay out the strip: [left text, right tag] at the strip font, condensed if
// need be; drops the tag, then segments, before giving up on width.
export function layoutStrip(g, info, sub, maxW) {
  const size = BOARD_LAYOUT.font.strip;
  const tagSize = BOARD_LAYOUT.font.tag;
  const cands = stripCandidates(info);
  const tag = String(sub || '').toUpperCase();
  const gap = 40;
  const tries = tag ? [true, false] : [false];
  for (const withTag of tries) {
    const tw = withTag ? widthAt(g, tag, tagSize) * 0.86 : 0;
    for (const left of cands) {
      const lw = widthAt(g, left, size);
      const room = maxW - (withTag ? tw + gap : 0);
      if (lw * MIN_CONDENSE <= room || !left) return { left, right: withTag ? tag : '', condense: left ? Math.min(1, room / lw) : 1, tagCondense: 0.86 };
    }
  }
  const left = cands[cands.length - 1];
  const lw = widthAt(g, left, size);
  return { left, right: '', condense: Math.min(1, maxW / lw), tagCondense: 0.86 };
}

// Draw text condensed sideways by k (height unchanged). align: left | right | center.
function drawCondensed(g, text, x, y, k, align = 'left') {
  g.save();
  g.translate(x, y);
  g.scale(k, 1);
  g.textAlign = align;
  g.fillText(text, 0, 0);
  g.restore();
}

// Fit a name in maxW at size px: the condense factor (>= MIN_CONDENSE when it fits).
export function nameCondense(g, name, maxW) {
  const w = widthAt(g, name, BOARD_LAYOUT.font.name);
  return w <= maxW ? 1 : maxW / w;
}

// ---------------------------------------------------------------- drawing --

function paint(g, snap, extras) {
  const Lt = BOARD_LAYOUT;
  g.clearRect(0, 0, W, H);
  g.textBaseline = 'middle';

  // board
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#101c31');
  grad.addColorStop(1, C.board);
  g.fillStyle = grad;
  roundRect(g, 0, 0, W, Lt.rowsH, 26);
  g.fill();
  g.fillStyle = C.board;
  roundRect(g, 0, Lt.strip.y - 6, W, H - Lt.strip.y + 6, 26);
  g.fill();

  // ---- the two player rows (YOU on top: the player never has to search)
  const sides = ['near', 'far'];
  const sets = snap ? normaliseSets(snap) : [];
  const nSets = sets.length;
  const ptsW = snap && !snap.isOver ? Lt.ptsW : 0;
  const rowX = 8;
  const rowW = W - 16;
  const ptsX = rowX + rowW - ptsW;
  const setsRight = ptsX - (ptsW ? 8 : Lt.pad);
  const nameMax = setsRight - nSets * Lt.colW - Lt.nameX - Lt.pad;
  const winner = snap && snap.isOver ? snap.winner : null;
  const names = [];

  for (let r = 0; r < 2; r++) {
    const side = sides[r];
    const { y, h } = Lt.rows[r];
    const cy = y + h / 2;
    g.fillStyle = r === 0 ? C.row : C.rowAlt;
    roundRect(g, rowX, y, rowW, h, 16);
    g.fill();

    // server ball / winner tick
    if (snap && !snap.isOver && snap.server === side) drawBall(g, rowX + Lt.ballX - 8, cy, 25);
    if (winner === side) drawTick(g, rowX + Lt.ballX - 8, cy, 28);

    // name, condensed sideways if it is long (never smaller)
    const name = String((extras.names && extras.names[side]) || side.toUpperCase()).toUpperCase();
    g.fillStyle = winner && winner !== side ? C.dim : C.ink;
    g.font = `800 ${Lt.font.name}px ${FONT}`;
    const k = nameCondense(g, name, nameMax);
    names.push({ name, condense: k });
    drawCondensed(g, name, Lt.nameX, cy + 5, Math.max(MIN_CONDENSE * 0.9, k));

    // games per set, the set in progress is the last column
    for (let i = 0; i < nSets; i++) {
      const x = setsRight - (nSets - i) * Lt.colW;
      const [a, b] = sets[i];
      const mine = side === 'near' ? a : b;
      const theirs = side === 'near' ? b : a;
      const current = !snap.isOver && i === nSets - 1;
      // each set in its own cell, the one in progress lighter
      g.fillStyle = current ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.035)';
      roundRect(g, x + 5, y + 10, Lt.colW - 10, h - 20, 10);
      g.fill();
      const wonSet = !current && mine > theirs;
      g.fillStyle = current || wonSet ? C.ink : C.dim;
      g.font = `${current || wonSet ? 800 : 600} ${Lt.font.games}px ${FONT}`;
      g.textAlign = 'center';
      g.fillText(String(mine), x + Lt.colW / 2, cy + 6);
    }

    // current point in the accent box
    if (ptsW) {
      const pts = pointText(snap, side);
      g.fillStyle = C.accent;
      roundRect(g, ptsX, y + 6, ptsW, h - 12, 14);
      g.fill();
      g.fillStyle = C.accentInk;
      g.font = `900 ${Lt.font.points}px ${FONT}`;
      const pw = g.measureText(pts).width;
      drawCondensed(g, pts, ptsX + ptsW / 2, cy + 6, Math.min(1, (ptsW - 16) / Math.max(1, pw)), 'center');
    }
  }

  // ---- info strip (the side board only): text left, tag right
  const { y: sy, h: sh } = Lt.strip;
  g.fillStyle = C.strip;
  roundRect(g, rowX, sy, rowW, sh, 16);
  g.fill();
  g.fillStyle = C.accent;
  roundRect(g, rowX, sy, 12, sh, 6);
  g.fill();

  let info = extras.info || '';
  let tag = extras.sub || '';
  if (snap && snap.isOver && snap.winner) {
    if (!info) info = 'GAME, SET AND MATCH';
    if (!tag) tag = 'FINAL';
  } else if (!tag && snap && (extras.mode === 'match' || !extras.mode)) {
    // (the short formats, src/game/score.js FORMATS: their own words)
    if (snap.format === 'tiebreak') tag = 'TIEBREAK TO 7';
    else if (snap.format === 'quick') tag = snap.isTiebreak ? 'TIEBREAK TO 5' : 'FIRST TO 4';
    else tag = snap.isTiebreak ? 'TIEBREAK' : `SET ${Math.max(1, (snap.sets || []).length)}`;
  } else if (!info && !snap) info = MODE_LABEL[extras.mode] || '';
  const maxW = rowW - 40 - 30;
  const L = layoutStrip(g, info, tag, maxW);
  g.font = `800 ${Lt.font.strip}px ${FONT}`;
  g.fillStyle = C.ink;
  if (L.left) drawCondensed(g, L.left, rowX + 40, sy + sh / 2 + 4, L.condense);
  if (L.right) {
    g.font = `800 ${Lt.font.tag}px ${FONT}`;
    g.fillStyle = C.accent;
    drawCondensed(g, L.right, rowX + rowW - 26, sy + sh / 2 + 4, L.tagCondense, 'right');
  }
  return { ...L, names };
}

// The snapshot's `sets` already includes the set in progress (score.js).
// Accept a `games` field too, in case a caller passes completed sets only.
function normaliseSets(snap) {
  // a tiebreak-only match has no games: no set column while it is played (the
  // points box is the score), its points as the one column once it is over
  if (snap.format === 'tiebreak') {
    const tb = snap.tiebreaks && snap.tiebreaks[0];
    return snap.isOver && tb ? [tb.slice()] : [];
  }
  const sets = Array.isArray(snap.sets) ? snap.sets.map((s) => (Array.isArray(s) ? s : [s.near ?? 0, s.far ?? 0])) : [];
  const won = snap.setsWon ? (Array.isArray(snap.setsWon) ? snap.setsWon[0] + snap.setsWon[1] : (snap.setsWon.near || 0) + (snap.setsWon.far || 0)) : 0;
  if (!snap.isOver && snap.games && sets.length <= won) {
    const g = snap.games;
    sets.push(Array.isArray(g) ? g : [g.near || 0, g.far || 0]);
  }
  if (!sets.length && !snap.isOver) sets.push([0, 0]);
  return sets;
}

const POINT_NAMES = ['0', '15', '30', '40'];
function pointText(snap, side) {
  const p = snap.points || {};
  const v = p[side];
  if (typeof v === 'string') return v;
  if (typeof v !== 'number') return '0';
  if (snap.isTiebreak) return String(v);
  const o = p[side === 'near' ? 'far' : 'near'] || 0;
  if (v >= 3 && o >= 3) return v > o ? 'AD' : '40';
  return POINT_NAMES[Math.min(3, v)];
}

function drawBall(g, x, y, r) {
  const grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grad.addColorStop(0, '#f4ff8a');
  grad.addColorStop(1, '#b9d81e');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.clip();
  g.strokeStyle = '#ffffff';
  g.lineWidth = Math.max(2, r * 0.16);
  g.beginPath();
  g.arc(x - r * 1.25, y, r * 0.95, -0.9, 0.9);
  g.stroke();
  g.beginPath();
  g.arc(x + r * 1.25, y, r * 0.95, Math.PI - 0.9, Math.PI + 0.9);
  g.stroke();
  g.restore();
}

function drawTick(g, x, y, r) {
  g.fillStyle = C.win;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = C.accentInk;
  g.lineWidth = r * 0.24;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x - r * 0.45, y + r * 0.02);
  g.lineTo(x - r * 0.1, y + r * 0.36);
  g.lineTo(x + r * 0.48, y - r * 0.32);
  g.stroke();
}

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
