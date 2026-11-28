// In-VR pause menu: a floating canvas panel with big buttons and a laser
// pointer. Big targets matter more than looks here: a tracked controller
// shakes a little, so every button is a ~6 cm tall slab at arm's length.
//
// Spaces: `object3D` is a Group that holds the panel, the laser and the
// cursor dot. Add it to the scene ROOT (or any parent with an identity
// transform): open()'s anchor pose and update()'s aim pose are world poses
// and are applied to the children directly. The laser is managed inside
// `object3D` (also exposed as `menu.laser`); nothing else needs adding.
//
// Picking is analytic (ray vs the panel plane), no Raycaster, no per-frame
// allocations. The canvas only repaints when the hovered button or the items
// change.
import * as THREE from 'three';
import { roundRect } from './scoreboard.js';

const PX = 1024;
const SIZE = 0.9; // m, square panel
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const ACCENT = '#d9f23e';
const ACCENT_INK = '#10160a';

const TOP = 196; // px reserved for the title block
const BOTTOM = 92; // px reserved for the footer hint
const SIDE = 64;
const GAP = 16;

const _fwd = new THREE.Vector3();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _rel = new THREE.Vector3();
const _hit = new THREE.Vector3();
const _look = new THREE.Vector3();

export class VRMenu {
  // items: [{id, label, value?, tone?: 'primary' | 'danger'}]
  constructor({ items = [], title = 'Paused', footer = 'Point and pull the trigger  ·  Menu button to resume', canvas = null } = {}) {
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = PX;
    this.canvas.height = PX;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;

    this.panel = new THREE.Mesh(
      new THREE.PlaneGeometry(SIZE, SIZE),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false, depthWrite: false }),
    );
    this.panel.renderOrder = 990;

    // laser: a thin box spanning z in [-1, 0], scaled along z to the hit distance
    const beam = new THREE.BoxGeometry(0.0035, 0.0035, 1);
    beam.translate(0, 0, -0.5);
    this.laser = new THREE.Mesh(
      beam,
      // white, so it stays visible over the accent-coloured hovered button
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }),
    );
    this.laser.renderOrder = 991;
    this.laser.frustumCulled = false;

    this.cursor = new THREE.Mesh(
      new THREE.CircleGeometry(0.009, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.cursor.renderOrder = 992;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.009, 0.014, 24),
      new THREE.MeshBasicMaterial({ color: 0x0b1220, transparent: true, depthWrite: false, toneMapped: false }),
    );
    ring.renderOrder = 992;
    this.cursor.add(ring);

    this.object3D = new THREE.Group();
    this.object3D.name = 'vr-menu';
    this.object3D.add(this.panel, this.laser, this.cursor);
    this.object3D.visible = false;

    // panel frame (world), cached at open()
    this.normal = new THREE.Vector3(0, 0, 1);
    this.right = new THREE.Vector3(1, 0, 0);
    this.up = new THREE.Vector3(0, 1, 0);

    this.title = title;
    this.footer = footer;
    this.items = [];
    this.rects = []; // px rects per item: {x, y, w, h}
    this.hover = -1;
    this.hoveredId = null;
    this.hoverChanged = false; // true on the frame the hovered item changed (for a haptic tick)
    this.isOpen = false;
    this.dirty = true;
    this.setItems(items);
  }

  setItems(items) {
    this.items = items.map((it) => ({ ...it }));
    this._layout();
    if (this.hover >= this.items.length) this.hover = -1;
    this.hoveredId = this.hover >= 0 ? this.items[this.hover].id : null;
    this.dirty = true;
    if (this.isOpen) this._paint();
  }

  setTitle(title, footer) {
    this.title = title;
    if (footer !== undefined) this.footer = footer;
    this.dirty = true;
    if (this.isOpen) this._paint();
  }

  // anchorPose: {position, quaternion} of the head (world). The panel goes
  // 1.2 m ahead along the horizontal look direction, at chest height, facing you.
  open(anchorPose) {
    const p = anchorPose.position;
    _fwd.set(0, 0, -1).applyQuaternion(anchorPose.quaternion);
    _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-6) _fwd.set(0, 0, -1);
    _fwd.normalize();
    this.panel.position.set(p.x + _fwd.x * 1.2, p.y - 0.28, p.z + _fwd.z * 1.2);
    _look.copy(p);
    this.panel.lookAt(_look); // tilts slightly up toward the eyes
    this.panel.updateMatrix();
    this.normal.set(0, 0, 1).applyQuaternion(this.panel.quaternion);
    this.right.set(1, 0, 0).applyQuaternion(this.panel.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.panel.quaternion);
    this.cursor.quaternion.copy(this.panel.quaternion);

    this.isOpen = true;
    this.object3D.visible = true;
    this.laser.visible = false;
    this.cursor.visible = false;
    this.hover = -1;
    this.hoveredId = null;
    this._paint();
  }

  close() {
    this.isOpen = false;
    this.object3D.visible = false;
    this.hover = -1;
    this.hoveredId = null;
  }

  // aimPoseWorld: {position, quaternion} of the pointing controller's aim
  // space (world) or null. Returns the id of the item clicked this frame.
  update(aimPoseWorld, triggerPressed = false) {
    this.hoverChanged = false;
    if (!this.isOpen) return null;
    if (!aimPoseWorld) {
      this.laser.visible = false;
      this.cursor.visible = false;
      this._setHover(-1);
      return null;
    }

    _o.copy(aimPoseWorld.position);
    _d.set(0, 0, -1).applyQuaternion(aimPoseWorld.quaternion);

    let length = 2.5;
    let idx = -1;
    let onPanel = false;
    const denom = _d.dot(this.normal);
    if (denom < -1e-4) {
      _rel.subVectors(this.panel.position, _o);
      const t = _rel.dot(this.normal) / denom;
      if (t > 0) {
        _hit.copy(_d).multiplyScalar(t).add(_o);
        _rel.subVectors(_hit, this.panel.position);
        const lx = _rel.dot(this.right);
        const ly = _rel.dot(this.up);
        const half = SIZE / 2;
        if (Math.abs(lx) <= half && Math.abs(ly) <= half) {
          onPanel = true;
          length = t;
          const px = (lx / SIZE + 0.5) * PX;
          const py = (0.5 - ly / SIZE) * PX;
          idx = this._pick(px, py);
          this.cursor.position.copy(_hit).addScaledVector(this.normal, 0.002);
        }
      }
    }

    this.laser.visible = true;
    this.laser.position.copy(_o);
    this.laser.quaternion.copy(aimPoseWorld.quaternion);
    this.laser.scale.set(1, 1, length);
    this.laser.material.opacity = onPanel ? 0.8 : 0.3;
    this.cursor.visible = onPanel;

    this._setHover(idx);
    return triggerPressed && idx >= 0 ? this.items[idx].id : null;
  }

  dispose() {
    this.texture.dispose();
    for (const m of [this.panel, this.laser, this.cursor, this.cursor.children[0]]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }

  // ------------------------------------------------------------ internals --

  _setHover(idx) {
    if (idx === this.hover) return;
    this.hover = idx;
    this.hoveredId = idx >= 0 ? this.items[idx].id : null;
    this.hoverChanged = true;
    this._paint();
  }

  _pick(px, py) {
    for (let i = 0; i < this.rects.length; i++) {
      const r = this.rects[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y - GAP / 2 && py <= r.y + r.h + GAP / 2) return i;
    }
    return -1;
  }

  _layout() {
    const n = Math.max(1, this.items.length);
    const avail = PX - TOP - BOTTOM;
    const h = Math.min(112, Math.floor((avail - GAP * (n - 1)) / n));
    const total = n * h + (n - 1) * GAP;
    let y = TOP + Math.max(0, (avail - total) / 2);
    this.rects = this.items.map(() => {
      const r = { x: SIDE, y, w: PX - SIDE * 2, h };
      y += h + GAP;
      return r;
    });
  }

  _paint() {
    this.dirty = false;
    const g = this.ctx;
    g.clearRect(0, 0, PX, PX);
    g.textBaseline = 'middle';

    // panel
    const grad = g.createLinearGradient(0, 0, 0, PX);
    grad.addColorStop(0, '#121c2e');
    grad.addColorStop(1, '#090e18');
    g.fillStyle = grad;
    roundRect(g, 0, 0, PX, PX, 56);
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    roundRect(g, 2, 2, PX - 4, PX - 4, 54);
    g.stroke();

    // title block
    drawBall(g, SIDE + 34, 98, 34);
    g.textAlign = 'left';
    g.font = `800 64px ${FONT}`;
    g.fillStyle = '#ffffff';
    g.fillText('Tennis', SIDE + 88, 80);
    const tw = g.measureText('Tennis').width;
    g.fillStyle = ACCENT;
    g.fillText('VR', SIDE + 88 + tw, 80);
    g.font = `600 36px ${FONT}`;
    g.fillStyle = '#93a1b3';
    g.fillText(this.title, SIDE + 90, 138);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(SIDE, TOP - 26, PX - SIDE * 2, 3);

    // buttons
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      const r = this.rects[i];
      const hot = i === this.hover;
      const danger = it.tone === 'danger';
      const primary = it.tone === 'primary';
      if (hot) {
        g.shadowColor = danger ? 'rgba(255, 92, 80, 0.55)' : 'rgba(217, 242, 62, 0.5)';
        g.shadowBlur = 28;
      }
      g.fillStyle = hot ? (danger ? '#ff5c50' : ACCENT) : primary ? 'rgba(217, 242, 62, 0.14)' : 'rgba(255,255,255,0.065)';
      roundRect(g, r.x, r.y, r.w, r.h, 24);
      g.fill();
      g.shadowBlur = 0;
      g.shadowColor = 'transparent';
      if (!hot) {
        g.lineWidth = 3;
        g.strokeStyle = danger ? 'rgba(255, 92, 80, 0.55)' : primary ? 'rgba(217, 242, 62, 0.5)' : 'rgba(255,255,255,0.1)';
        roundRect(g, r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3, 23);
        g.stroke();
      }
      const ink = hot ? (danger ? '#ffffff' : ACCENT_INK) : danger ? '#ff8a80' : '#ffffff';
      const cy = r.y + r.h / 2 + 2;
      const fs = Math.min(52, Math.round(r.h * 0.46));
      g.textAlign = 'left';
      g.font = `700 ${fs}px ${FONT}`;
      g.fillStyle = ink;
      g.fillText(it.label, r.x + 40, cy);

      if (it.value !== undefined && it.value !== null && it.value !== '') {
        const v = String(it.value);
        g.font = `800 ${fs}px ${FONT}`;
        const vw = g.measureText(v).width;
        const rx = r.x + r.w - 40;
        g.textAlign = 'right';
        g.fillStyle = hot ? ACCENT_INK : ACCENT;
        g.fillText(v, rx - 44, cy);
        drawChevron(g, rx - 14, cy, fs * 0.32, hot ? ACCENT_INK : 'rgba(217, 242, 62, 0.75)');
        drawChevron(g, rx - 44 - vw - 30, cy, fs * 0.32, hot ? ACCENT_INK : 'rgba(217, 242, 62, 0.75)', true);
      }
    }

    // footer
    g.textAlign = 'center';
    g.font = `500 32px ${FONT}`;
    g.fillStyle = '#7d8a9c';
    g.fillText(this.footer, PX / 2, PX - BOTTOM / 2 - 6);

    this.texture.needsUpdate = true;
  }
}

function drawChevron(g, x, y, s, color, left = false) {
  g.strokeStyle = color;
  g.lineWidth = Math.max(4, s * 0.38);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  const d = left ? -1 : 1;
  g.moveTo(x - d * s * 0.5, y - s);
  g.lineTo(x + d * s * 0.5, y);
  g.lineTo(x - d * s * 0.5, y + s);
  g.stroke();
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
  g.lineWidth = r * 0.15;
  g.beginPath();
  g.arc(x - r * 1.25, y, r * 0.95, -0.9, 0.9);
  g.stroke();
  g.beginPath();
  g.arc(x + r * 1.25, y, r * 0.95, Math.PI - 0.9, Math.PI + 0.9);
  g.stroke();
  g.restore();
}
