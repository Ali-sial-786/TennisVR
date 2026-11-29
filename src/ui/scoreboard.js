// Broadcast-style scoreboard on a canvas texture, for the big board at the
// end of the court. Two rows (names, games per set, current point in an
// accent box), a ball by the server's name, and an info strip underneath for
// serve speed / rally length. It has to read from the far baseline (about
// 25 m) in a headset, so the type is huge, the contrast is high and nothing
// subtle carries meaning. Only repaints when `set()` changed something.
import * as THREE from 'three';

const W = 1024;
const H = 512;

const C = {
  board: '#0b1424',
  boardEdge: '#1d2a40',
  header: '#070d18',
  row: '#132036',
  rowAlt: '#101b2e',
  ink: '#ffffff',
  dim: '#7f8da3',
  setCol: 'rgba(255,255,255,0.06)',
  accent: '#d9f23e',
  accentInk: '#10160a',
  strip: '#050a13',
  win: '#d9f23e',
};

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MODE_LABEL = { match: 'MATCH', rally: 'RALLY PRACTICE', serve: 'SERVE PRACTICE' };

export class Scoreboard {
  // opts: {width (m), height (m), canvas?: an existing <canvas> to draw into}
  constructor({ width = 3.2, height = 1.6, canvas = null } = {}) {
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8; // read at a grazing angle from the side of the court
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.material);
    this.mesh.name = 'scoreboard';
    this.width = width;
    this.height = height;

    this.snapshot = null;
    this.extras = { names: { near: 'YOU', far: 'OPPONENT' }, info: '', sub: '', mode: 'match' };
    this.dirty = true;
    this._key = '';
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

  draw() {
    if (!this.dirty) return false;
    this.dirty = false;
    paint(this.ctx, this.snapshot, this.extras);
    this.texture.needsUpdate = true;
    return true;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

// ---------------------------------------------------------------- drawing --

function paint(g, snap, extras) {
  g.clearRect(0, 0, W, H);
  g.textBaseline = 'middle';

  // board
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#101c31');
  grad.addColorStop(1, C.board);
  g.fillStyle = grad;
  roundRect(g, 0, 0, W, H, 34);
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = C.boardEdge;
  roundRect(g, 2, 2, W - 4, H - 4, 32);
  g.stroke();

  // ---- header: brand + set / tiebreak / final
  const HY = 0;
  const HH = 70;
  g.save();
  roundRect(g, 0, 0, W, H, 34);
  g.clip();
  g.fillStyle = C.header;
  g.fillRect(0, HY, W, HH);
  g.restore();
  drawBall(g, 44, HY + HH / 2, 17);
  g.fillStyle = C.ink;
  g.font = `800 38px ${FONT}`;
  g.textAlign = 'left';
  g.fillText('TENNIS', 74, HY + HH / 2 + 2);
  const tw = g.measureText('TENNIS').width;
  g.fillStyle = C.accent;
  g.fillText('VR', 74 + tw, HY + HH / 2 + 2);

  let tag = MODE_LABEL[extras.mode] || String(extras.mode || '').toUpperCase();
  let tagAccent = false;
  if (snap) {
    if (snap.isOver) {
      tag = 'FINAL';
      tagAccent = true;
    } else if (snap.isTiebreak) {
      tag = 'TIEBREAK';
      tagAccent = true;
    } else if (extras.mode === 'match' || !extras.mode) {
      tag = `SET ${Math.max(1, (snap.sets || []).length)}`;
    }
  }
  if (tag) {
    g.font = `800 34px ${FONT}`;
    const w = g.measureText(tag).width + 36;
    const x = W - 24 - w;
    g.fillStyle = tagAccent ? C.accent : 'rgba(255,255,255,0.1)';
    roundRect(g, x, HY + 12, w, HH - 24, 12);
    g.fill();
    g.fillStyle = tagAccent ? C.accentInk : '#c9d3e0';
    g.textAlign = 'center';
    g.fillText(tag, x + w / 2, HY + HH / 2 + 1);
  }

  // ---- the two player rows
  const rowX = 18;
  const rowW = W - 36;
  const rowH = 138;
  const rowY = [HH + 14, HH + 14 + rowH + 8];
  // Fixed order (YOU on top) so the player never has to search for their row.
  const sides = ['near', 'far'];

  const sets = snap ? normaliseSets(snap) : [];
  const nSets = sets.length;
  const ptsW = snap && !snap.isOver ? 196 : 0;
  const colW = 104;
  const ptsX = rowX + rowW - ptsW;
  const setsRight = ptsX - (ptsW ? 14 : 18);
  const nameX = rowX + 96;
  const nameMax = setsRight - nSets * colW - nameX - 16;
  const winner = snap && snap.isOver ? snap.winner : null;

  for (let r = 0; r < 2; r++) {
    const side = sides[r];
    const y = rowY[r];
    const cy = y + rowH / 2;

    g.fillStyle = r === 0 ? C.row : C.rowAlt;
    roundRect(g, rowX, y, rowW, rowH, 18);
    g.fill();

    // server ball / winner tick
    if (snap && !snap.isOver && snap.server === side) drawBall(g, rowX + 50, cy, 27);
    if (winner === side) drawTick(g, rowX + 50, cy, 30);

    // name
    const name = String((extras.names && extras.names[side]) || side.toUpperCase());
    g.textAlign = 'left';
    g.fillStyle = winner && winner !== side ? C.dim : C.ink;
    const nameW = fitText(g, name, nameX, cy + 4, nameMax, 96, 800);
    // the opponent's level ('PRO'), small and dim after the name, when it fits
    const level = extras.names && extras.names.levels && extras.names.levels[side];
    if (level) {
      g.font = `700 40px ${FONT}`;
      const lw = g.measureText(level).width;
      if (nameW + 22 + lw <= nameMax) {
        g.fillStyle = C.dim;
        g.fillText(String(level), nameX + nameW + 22, cy + 4);
      }
    }

    // games per set, the set in progress is the last column
    for (let i = 0; i < nSets; i++) {
      const x = setsRight - (nSets - i) * colW;
      const [a, b] = sets[i];
      const mine = side === 'near' ? a : b;
      const theirs = side === 'near' ? b : a;
      const current = !snap.isOver && i === nSets - 1;
      if (current) {
        g.fillStyle = C.setCol;
        g.fillRect(x + 6, y + 10, colW - 12, rowH - 20);
      }
      const wonSet = !current && mine > theirs;
      g.fillStyle = current ? C.ink : wonSet ? C.ink : C.dim;
      g.font = `${current || wonSet ? 800 : 600} 92px ${FONT}`;
      g.textAlign = 'center';
      g.fillText(String(mine), x + colW / 2, cy + 5);
      // tiebreak score of a finished 7-6 set, as a small superscript
      const tb = snap.tiebreaks && snap.tiebreaks[i];
      if (!current && tb && !wonSet) {
        g.font = `700 34px ${FONT}`;
        g.fillText(String(side === 'near' ? tb[0] : tb[1]), x + colW - 14, y + 34);
      }
    }

    // current point in the accent box
    if (ptsW) {
      const pts = pointText(snap, side);
      g.fillStyle = C.accent;
      roundRect(g, ptsX, y + 8, ptsW - 8, rowH - 16, 14);
      g.fill();
      g.fillStyle = C.accentInk;
      g.textAlign = 'center';
      fitText(g, pts, ptsX + (ptsW - 8) / 2, cy + 5, ptsW - 28, 100, 900, 'center');
    }
  }

  // ---- info strip
  const sy = rowY[1] + rowH + 10;
  const sh = H - sy - 14;
  g.fillStyle = C.strip;
  roundRect(g, rowX, sy, rowW, sh, 16);
  g.fill();
  g.fillStyle = C.accent;
  roundRect(g, rowX, sy, 10, sh, 5);
  g.fill();

  let info = extras.info || '';
  if (!info && snap && snap.isOver && snap.winner) info = 'GAME, SET AND MATCH';
  const sub = extras.sub || '';
  g.textAlign = 'left';
  g.fillStyle = C.ink;
  const subW = sub ? Math.min(380, measure(g, sub, 54, 700) + 10) : 0;
  fitText(g, info, rowX + 36, sy + sh / 2 + 3, rowW - 72 - subW - (sub ? 24 : 0), 60, 700);
  if (sub) {
    g.textAlign = 'right';
    g.fillStyle = C.accent;
    fitText(g, sub, rowX + rowW - 28, sy + sh / 2 + 3, subW, 54, 700, 'right');
  }
}

// The snapshot's `sets` already includes the set in progress (score.js).
// Accept a `games` field too, in case a caller passes completed sets only.
function normaliseSets(snap) {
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

function measure(g, text, size, weight) {
  g.font = `${weight} ${size}px ${FONT}`;
  return g.measureText(text).width;
}

// Draw text at the largest size <= `size` that fits in maxW.
function fitText(g, text, x, y, maxW, size, weight, align) {
  if (align) g.textAlign = align;
  let s = size;
  g.font = `${weight} ${s}px ${FONT}`;
  let w = g.measureText(text).width;
  if (w > maxW && maxW > 0) {
    s = Math.max(24, Math.floor(s * (maxW / w)));
    g.font = `${weight} ${s}px ${FONT}`;
    w = g.measureText(text).width;
  }
  g.fillText(text, x, y);
  return w;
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
