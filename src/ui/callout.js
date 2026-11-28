// Big world-space toast ('OUT', 'ACE · 187 km/h', 'DEUCE') that floats in
// front of the player for a moment. It lazily follows head yaw rather than
// being head-locked: a head-locked label smears with every head movement and
// is uncomfortable, while one that drifts after you settles in your view the
// way a broadcast caption would. Drawn on a canvas once per toast; the
// per-frame update only moves, scales and fades it (no allocations).
import * as THREE from 'three';
import { roundRect } from './scoreboard.js';

const W = 1024;
const H = 320;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const DIST = 2.2; // m in front of the head
const DROP = 0.32; // m below eye level
const PLANE_W = 1.5; // m: the canvas is 37 degrees wide at 2.2 m; a short word's pill is about half that
const IN_T = 0.18;
const OUT_T = 0.32;
const MIN_HOLD = 0.45; // a queued toast waits at least this long before replacing the current one
const QUEUE_MAX = 3;

const _head = new THREE.Vector3();

export class Callout {
  constructor({ canvas = null } = {}) {
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(PLANE_W, (PLANE_W * H) / W), this.material);
    this.mesh.renderOrder = 999; // over everything, it ignores depth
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
  }

  // Show a toast. If one is already up it gives way after MIN_HOLD seconds.
  // opts: {sub, color (CSS colour for the main text), seconds = 1.6}
  show(text, { sub = '', color = '#ffffff', seconds = 1.6 } = {}) {
    const item = { text: String(text), sub: sub ? String(sub) : '', color, seconds: Math.max(0.5, seconds) };
    if (!this.current) {
      this._start(item);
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

  clear() {
    this.queue.length = 0;
    this.current = null;
    this.object3D.visible = false;
  }

  get active() {
    return !!this.current;
  }

  _start(item) {
    this.current = item;
    this.age = 0;
    paint(this.ctx, item);
    this.texture.needsUpdate = true;
    this.object3D.visible = true;
  }

  // camera: the (XR) camera; its matrixWorld gives the head pose.
  update(dt, camera) {
    const cur = this.current;
    if (!cur) return;
    this.age += dt;

    // a waiting toast cuts the current one short (but never before MIN_HOLD)
    if (this.queue.length && this.age < cur.seconds - OUT_T && this.age >= MIN_HOLD) {
      this.age = Math.max(this.age, cur.seconds - OUT_T);
    }
    if (this.age >= cur.seconds) {
      const next = this.queue.shift();
      if (next) this._start(next);
      else {
        this.current = null;
        this.object3D.visible = false;
        this.placed = false;
        return;
      }
    }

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
    const t = cur.seconds;
    let opacity = 1;
    let scale = 1;
    let lift = 0;
    if (a < IN_T) {
      const k = a / IN_T;
      opacity = k;
      scale = 0.82 + 0.18 * easeOutBack(k);
    } else if (a > t - OUT_T) {
      const k = Math.min(1, (a - (t - OUT_T)) / OUT_T);
      opacity = 1 - k * k;
      scale = 1 - 0.04 * k;
      lift = 0.05 * k;
    }

    const o = this.object3D;
    o.position.set(_head.x + Math.sin(this.yaw) * DIST, _head.y - DROP + lift, _head.z + Math.cos(this.yaw) * DIST);
    o.lookAt(_head); // Object3D.lookAt uses three's internal scratch, no allocation
    o.scale.setScalar(scale);
    this.material.opacity = opacity;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

function easeOutBack(k) {
  const c = 1.7;
  const x = k - 1;
  return 1 + (c + 1) * x * x * x + c * x * x;
}

function paint(g, { text, sub, color }) {
  g.clearRect(0, 0, W, H);
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  // size the main line to fit, then size the pill around the text
  let size = sub ? 132 : 156;
  g.font = `900 ${size}px ${FONT}`;
  let tw = g.measureText(text).width;
  const maxW = W - 120;
  if (tw > maxW) {
    size = Math.floor(size * (maxW / tw));
    g.font = `900 ${size}px ${FONT}`;
    tw = g.measureText(text).width;
  }
  let sw = 0;
  let subSize = 58;
  if (sub) {
    g.font = `700 ${subSize}px ${FONT}`;
    sw = g.measureText(sub).width;
    if (sw > maxW) {
      subSize = Math.floor(subSize * (maxW / sw));
      g.font = `700 ${subSize}px ${FONT}`;
      sw = g.measureText(sub).width;
    }
  }
  const boxW = Math.min(W - 16, Math.max(tw, sw) + 110);
  const boxH = sub ? H - 16 : Math.min(H - 16, size + 70);
  const bx = (W - boxW) / 2;
  const by = (H - boxH) / 2;

  g.fillStyle = 'rgba(6, 10, 18, 0.78)';
  roundRect(g, bx, by, boxW, boxH, 40);
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = colorWithAlpha(color, 0.9);
  roundRect(g, bx + 3, by + 3, boxW - 6, boxH - 6, 37);
  g.stroke();

  const mainY = sub ? by + boxH * 0.4 : H / 2 + size * 0.04;
  g.font = `900 ${size}px ${FONT}`;
  g.fillStyle = color;
  g.shadowColor = 'rgba(0,0,0,0.5)';
  g.shadowBlur = 12;
  g.fillText(text, W / 2, mainY);
  if (sub) {
    g.shadowBlur = 0;
    g.font = `700 ${subSize}px ${FONT}`;
    g.fillStyle = '#d5dde8';
    g.fillText(sub, W / 2, by + boxH * 0.77);
  }
  g.shadowBlur = 0;
  g.shadowColor = 'transparent';
}

// '#rrggbb' -> rgba with alpha; other CSS colours are returned unchanged
function colorWithAlpha(c, a) {
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (!m) return c;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
