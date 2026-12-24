// In-VR pause menu: a floating canvas panel with big buttons and a laser
// pointer. Big targets matter more than looks here: a tracked controller
// shakes a little, so every button is a ~6 cm tall slab at arm's length.
//
// Legibility at Quest 3's ~25 px/deg: the 0.9 m panel 1.2 m ahead and
// 0.28 m below the eyes (1.23 m away) spans 41 deg for its 1024 px, about one
// canvas pixel per display pixel. Round 8: everything the player reads is at
// least MIN_FONT px (cap height 0.71 em: 1.2 deg from where you stand), the
// page title MENU_FONTS.title, and a page has at most MAX_ROWS rows (7: a
// full page's buttons are 96 px tall, their labels 44 px); words are cut to
// fit, the type never shrinks below MIN_FONT.
//
// Item kinds ({id, label, kind?, value?, tone?: 'primary' | 'danger'}):
//   'action'  (default) a button; a click returns its id
//   'choice'  label + value with chevrons; a click anywhere steps forward,
//             a click on the left chevron steps back (clickDir -1 / +1)
//   'stepper' label + [ − ] value [ + ]: only the − and + buttons click
//             (clickDir -1 / +1); for ranges, where wrapping round is wrong
//   'text'    wrapped text (instructions, results), not clickable
//   'stat'    one line, a label on the left and its value on the right (the
//             "Your session" page's numbers), not clickable
// An action with `nav: true` is a page link (drawn with a right chevron; its
// value, if any, left of the chevron: "Play style   Easy ›").
//
// Spaces: `object3D` is a Group that holds the panel, the laser and the
// cursor dot. Add it to the scene ROOT (or any parent with an identity
// transform): open()'s anchor pose and update()'s aim pose are world poses
// and are applied to the children directly. The laser is managed inside
// `object3D` (also exposed as `menu.laser`); nothing else needs adding.
//
// Picking is analytic (ray vs the panel plane), no Raycaster, no per-frame
// allocations. The canvas only repaints when the hovered button (or stepper
// part) or the items change.
//
// The title block: the brand, the page title under it and, on the right, a
// status of up to two lines (the score: "You 3–2 Pemberton" / "30–15 · your
// serve"; '\n' splits its lines), as wide as the title leaves it, so the
// buttons keep every row of the page.
//
// Every button row has an icon (src/ui/icons.js: ICON_FOR by item id, or
// item.icon) in one line weight, left of its label.
//
// Feedback: the hovered row lights up (a repaint when the hover changes,
// uploading only the two rows whose look changed: see ROW_HALO), the caller adds a haptic tick on a hover change and a click
// sound and a firmer tick on a press (main.js). A press "depresses" the
// button: for PRESS.s the panel's shader shrinks the pressed rect's content
// by PRESS.shrink about its centre and darkens it (two uniforms, no
// repaint, no upload), then lets it spring back.
import * as THREE from 'three';
import { roundRect } from './scoreboard.js';
import { FONT, COLORS } from './theme.js';
import { drawIcon, ICON_FOR } from './icons.js';

export const MENU_PX = 1024;
export const MENU_SIZE = 0.9; // m, square panel
const PX = MENU_PX;
const SIZE = MENU_SIZE;
const ACCENT = COLORS.accent;
const ACCENT_INK = COLORS.accentInk;
export const PRESS = Object.freeze({ down: 0.05, up: 0.17, shrink: 0.045, darken: 0.24 });
const ICON_GAP = 58; // px the label moves right for its icon

const TOP = 196; // px reserved for the title block
const BOTTOM = 92; // px reserved for the footer hint
const SIDE = 64;
const GAP = 16;
const GAP_FULL = 10; // between the rows of a full page (7 rows: buttons of 96 px, labels of 44 px)
export const MAX_ROWS = 7; // rows on a page (round 8): more would take the labels under MIN_FONT
// Round 8 sizes (px on the 1024 px canvas): MIN_FONT is 1.2 deg of cap height
// from 1.23 m (2 atan(0.71 x 42 x 0.9 / 1024 / 2 / 1.23) = 1.23 deg)
export const MIN_FONT = 42;
// (buttonMax: a short page's labels stop at 46 px, so every page's type looks the same and long values fit beside them)
export const MENU_FONTS = Object.freeze({ brand: 42, title: 52, status: 42, footer: 42, text: 42, buttonMax: 46 });
const TEXT_FONT = MENU_FONTS.text; // px, 'text' and 'stat' rows
const DESC_LABEL_FONT = 46; // px, a two-line row's label (its description: MIN_FONT)
const TEXT_LINE = 52;
const DENSE_PAD = 4; // a dense text row's padding (the report's rows: the same type, closer together)
const DENSE_GAP = 2;
const STEP_BTN = 84; // px, width of a stepper's − / + button
const VALUE_GAP = 28; // px, the least between a label and what stands right of it
const STEP_VALUE = 200; // px, the value between them
export const STATUS_FONT = MENU_FONTS.status; // px, the title block's status lines
const STATUS_MAX_W = 640; // px, the status column's widest (it gives way to the page title)
const BRAND_W = 230; // px the brand line takes (ball and "TennisVR" at 42 px)
// A hover change repaints the canvas as usual but uploads only the bands of
// the rows whose look changed (the old and the new hovered row, each with
// this many px above and below for the lit row's glow, shadowBlur 28 = a
// Gaussian of sigma 14, so 64 px is beyond 4.5 sigma; nothing else on the
// panel depends on the hover, so the rows outside the bands are already
// right on the GPU): copyTextureToTexture from a band-sized canvas, through
// the renderer given to the menu. It was the whole 1024 x 1024 canvas (4 MB
// plus mipmaps) on every hover change. (The repaint is not clipped to the
// bands: Chrome blurs a shadow from the clipped shape, so the rows' shadows
// came out lighter near a clip edge.)
const ROW_HALO = 64;
const MAX_BANDS = 4; // more pending bands than this: one full upload instead

const _fwd = new THREE.Vector3();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _rel = new THREE.Vector3();
const _hit = new THREE.Vector3();
const _look = new THREE.Vector3();

export class VRMenu {
  // items: see the header
  constructor({ items = [], title = 'Paused', footer = 'Trigger: choose  ·  B / Y: resume', canvas = null } = {}) {
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = PX;
    this.canvas.height = PX;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    // band uploads (see ROW_HALO): set `renderer` (main.js does) to enable;
    // without one a band repaint uploads the whole canvas as before
    this.renderer = null;
    this._bands = []; // [y0, y1, ...] canvas rows repainted but not uploaded
    this._bandCanvas = null;
    this._bandTex = null;
    this.bandUploads = 0;
    this.fullUploads = 0;

    // the press: a rect (canvas uv) whose content shrinks and darkens
    this.pressUniforms = { uPress: { value: 0 }, uPressRect: { value: new THREE.Vector4(0, 0, 0, 0) } };
    // (round 9 final) the menu, its laser and cursor draw over everything but the fade: no depth test (renderOrder
    // only sorts transparent objects; confetti or a stand near your head would cover a depth-tested menu)
    const panelMat = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false, depthWrite: false, depthTest: false });
    panelMat.onBeforeCompile = (shader) => {
      shader.uniforms.uPress = this.pressUniforms.uPress;
      shader.uniforms.uPressRect = this.pressUniforms.uPressRect;
      shader.fragmentShader = 'uniform float uPress;\nuniform vec4 uPressRect;\n' + shader.fragmentShader.replace('#include <map_fragment>', PRESS_MAP_FRAGMENT);
    };
    panelMat.customProgramCacheKey = () => 'tennis-vrmenu-press-v1';
    this.panel = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), panelMat);
    this.panel.renderOrder = 990;
    // pending band uploads go up just before the panel is drawn
    this.panel.onBeforeRender = () => {
      if (this._bands.length) this._flushBands();
    };

    // laser: a thin box spanning z in [-1, 0], scaled along z to the hit distance
    const beam = new THREE.BoxGeometry(0.0035, 0.0035, 1);
    beam.translate(0, 0, -0.5);
    this.laser = new THREE.Mesh(
      beam,
      // white, so it stays visible over the accent-coloured hovered button
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false, depthTest: false, toneMapped: false }),
    );
    this.laser.renderOrder = 991;
    this.laser.frustumCulled = false;

    this.cursor = new THREE.Mesh(
      new THREE.CircleGeometry(0.009, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }),
    );
    this.cursor.renderOrder = 992;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.009, 0.014, 24),
      new THREE.MeshBasicMaterial({ color: 0x0b1220, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }),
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
    this.status = '';
    this.statusLines = [];
    this.statusW = STATUS_MAX_W;
    this.items = [];
    this.rects = []; // px rects per item: {x, y, w, h}
    this._gap = GAP; // px between rows (the layout's)
    this.lines = []; // wrapped lines per 'text' item
    this.hover = -1;
    this.hoverPart = 0; // stepper: -1 on the − button, +1 on the +, 0 elsewhere
    this.hoveredId = null;
    this.hoverChanged = false; // true on the frame the hovered item (or part) changed (for a haptic tick)
    this.clickDir = 0; // direction of the last click: -1 / +1 (choices and steppers)
    this.pressT = -1; // s since the last press (-1: none animating)
    this.presses = 0;
    this.isOpen = false;
    this.dirty = true;
    this.setItems(items);
  }

  setItems(items) {
    this.items = items.map((it) => ({ ...it }));
    this._layout();
    if (this.hover >= this.items.length || (this.hover >= 0 && (this.items[this.hover].kind === 'text' || this.items[this.hover].kind === 'stat'))) this.hover = -1;
    this.hoveredId = this.hover >= 0 ? this.items[this.hover].id : null;
    this.dirty = true;
    if (this.isOpen) this._paint();
  }

  // status: up to two lines at the right of the title block ('' for none)
  setTitle(title, footer, status) {
    const retitled = title !== this.title;
    this.title = title;
    if (footer !== undefined) this.footer = footer;
    if ((status !== undefined && status !== this.status) || retitled) {
      if (status !== undefined) this.status = status || '';
      // the status takes what the page title leaves (a short title: a wide status)
      this.ctx.font = `800 ${MENU_FONTS.title}px ${FONT}`;
      const tw = this.ctx.measureText(String(this.title || '')).width;
      this.statusW = Math.max(300, Math.min(STATUS_MAX_W, PX - 2 * SIDE - Math.max(BRAND_W, tw) - 32));
      this.ctx.font = `600 ${STATUS_FONT}px ${FONT}`;
      // lines given ('\n'): one each (condensed a little if it must); else the text wrapped
      const parts = this.status ? this.status.split('\n') : [];
      const lines = parts.length > 1 ? parts : parts.length ? wrap(this.ctx, parts[0], this.statusW) : [];
      this.statusLines = lines.filter(Boolean).slice(0, 2);
    }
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
    this.hoverPart = 0;
    this.hoveredId = null;
    this._paint();
  }

  close() {
    this.isOpen = false;
    this.object3D.visible = false;
    this.pressT = -1;
    this.pressUniforms.uPress.value = 0;
    this.hover = -1;
    this.hoverPart = 0;
    this.hoveredId = null;
  }

  // aimPoseWorld: {position, quaternion} of the pointing controller's aim
  // space (world) or null. Returns the id of the item clicked this frame
  // (and sets clickDir for choices and steppers). dt: the frame time (the
  // press animation).
  update(aimPoseWorld, triggerPressed = false, dt = 1 / 72) {
    this.hoverChanged = false;
    if (!this.isOpen) return null;
    this._animatePress(dt);
    if (!aimPoseWorld) {
      this.laser.visible = false;
      this.cursor.visible = false;
      this._setHover(-1, 0);
      return null;
    }

    _o.copy(aimPoseWorld.position);
    _d.set(0, 0, -1).applyQuaternion(aimPoseWorld.quaternion);

    let length = 2.5;
    let idx = -1;
    let part = 0;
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
          if (idx >= 0) part = this._part(idx, px);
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

    this._setHover(idx, part);
    if (!triggerPressed || idx < 0) return null;
    const it = this.items[idx];
    if (it.kind === 'stepper') {
      if (part === 0) return null;
      this.clickDir = part;
    } else this.clickDir = it.kind === 'choice' ? (part < 0 ? -1 : 1) : 0;
    this._press(idx, it.kind === 'stepper' ? part : 0);
    return it.id;
  }

  // Start the press animation on item i (a stepper's − / + button: part).
  _press(i, part) {
    const r = this.rects[i];
    let x = r.x;
    let y = r.y;
    let w = r.w;
    let h = r.h;
    if (part !== 0) {
      const g = stepperGeometry(r);
      const bh = Math.min(r.h - 14, 84);
      x = part < 0 ? g.minusX : g.plusX;
      y = r.y + (r.h - bh) / 2;
      w = STEP_BTN;
      h = bh;
    }
    // canvas px -> texture uv (the canvas is flipped: v = 1 at its top)
    this.pressUniforms.uPressRect.value.set(x / PX, 1 - (y + h) / PX, (x + w) / PX, 1 - y / PX);
    this.pressT = 0;
    this.presses++;
    this.pressUniforms.uPress.value = 0;
  }

  _animatePress(dt) {
    if (this.pressT < 0) return;
    this.pressT += Math.max(0, dt);
    const t = this.pressT;
    let v;
    if (t < PRESS.down) v = t / PRESS.down;
    else {
      const k = Math.min(1, (t - PRESS.down) / PRESS.up);
      v = 1 - k * k * (3 - 2 * k);
    }
    if (t >= PRESS.down + PRESS.up) {
      v = 0;
      this.pressT = -1;
    }
    this.pressUniforms.uPress.value = v;
  }

  // Canvas px of an item's centre, or of its − (part -1) / + (part +1)
  // button: where to aim to press it (the fake-XR driver uses this).
  itemPoint(id, part = 0) {
    const i = this.items.findIndex((it) => it.id === id);
    if (i < 0) return null;
    const r = this.rects[i];
    const it = this.items[i];
    const cy = r.y + r.h / 2;
    if (part !== 0 && it.kind === 'stepper') {
      const g = stepperGeometry(r);
      return { x: part < 0 ? g.minusX + STEP_BTN / 2 : g.plusX + STEP_BTN / 2, y: cy };
    }
    if (part < 0 && it.kind === 'choice') return { x: this._chevronLeftX(i), y: cy };
    return { x: r.x + r.w / 2, y: cy };
  }

  dispose() {
    this.texture.dispose();
    if (this._bandTex) this._bandTex.dispose();
    for (const m of [this.panel, this.laser, this.cursor, this.cursor.children[0]]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }

  // ------------------------------------------------------------ internals --

  _setHover(idx, part) {
    if (idx === this.hover && part === this.hoverPart) return;
    const prev = this.hover;
    this.hover = idx;
    this.hoverPart = part;
    this.hoveredId = idx >= 0 ? this.items[idx].id : null;
    this.hoverChanged = true;
    // upload only the rows whose look changed (see ROW_HALO)
    if (this._paint(true)) {
      this._uploadRow(prev);
      if (idx !== prev) this._uploadRow(idx);
    }
  }

  // Queue the band of row i (its rect and ROW_HALO px round it) for upload.
  _uploadRow(i) {
    if (i < 0 || i >= this.rects.length) return;
    if (this._bands.length >= MAX_BANDS * 2) {
      // too many waiting: the whole canvas instead
      this._bands.length = 0;
      this.texture.needsUpdate = true;
      this.fullUploads++;
      return;
    }
    const r = this.rects[i];
    this._bands.push(Math.max(0, Math.floor(r.y - ROW_HALO)), Math.min(PX, Math.ceil(r.y + r.h + ROW_HALO)));
  }

  // Upload the painted bands: each through a band-sized canvas into its
  // rows of the panel's texture. Before the texture's first upload, or with
  // a full upload pending (it includes the bands), there is nothing to do.
  _flushBands() {
    const bands = this._bands;
    const r = this.renderer;
    const tex = this.texture;
    const props = r && r.properties.get(tex);
    if (!props || !props.__webglTexture || props.__version !== tex.version) {
      bands.length = 0;
      return;
    }
    if (!this._bandCanvas) {
      this._bandCanvas = document.createElement('canvas');
      this._bandCanvas.width = PX;
      this._bandTex = new THREE.Texture(this._bandCanvas); // only a source for copyTextureToTexture: never drawn, never uploaded itself
      this._bandAt = new THREE.Vector2();
    }
    const c = this._bandCanvas;
    const bg = c.getContext('2d');
    for (let k = 0; k < bands.length; k += 2) {
      const y0 = bands[k];
      const h = bands[k + 1] - y0;
      if (c.height !== h) c.height = h; // (a resize clears it)
      else bg.clearRect(0, 0, PX, h);
      bg.drawImage(this.canvas, 0, y0, PX, h, 0, 0, PX, h);
      // flipY: canvas rows y0..y1 are texture rows PX - y1 .. PX - y0
      r.copyTextureToTexture(this._bandTex, tex, null, this._bandAt.set(0, PX - y0 - h));
      this.bandUploads++;
    }
    bands.length = 0;
  }

  _pick(px, py) {
    for (let i = 0; i < this.rects.length; i++) {
      if (this.items[i].kind === 'text' || this.items[i].kind === 'stat') continue;
      const r = this.rects[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y - this._gap / 2 && py <= r.y + r.h + this._gap / 2) return i;
    }
    return -1;
  }

  // which part of item i is under canvas x = px
  _part(i, px) {
    const it = this.items[i];
    if (it.kind === 'stepper') {
      const g = stepperGeometry(this.rects[i]);
      if (px >= g.minusX - 10 && px <= g.minusX + STEP_BTN + 10) return -1;
      if (px >= g.plusX - 10 && px <= g.plusX + STEP_BTN + 10) return 1;
      return 0;
    }
    if (it.kind === 'choice') {
      const cx = this._chevronLeftX(i);
      return px >= cx - 60 && px <= cx + 34 ? -1 : 1;
    }
    return 0;
  }

  _chevronLeftX(i) {
    const it = this.items[i];
    const r = this.rects[i];
    const fs = this._fontSize(r);
    this.ctx.font = `800 ${fs}px ${FONT}`;
    const vw = Math.min(r.w * 0.6, this.ctx.measureText(String(it.value ?? '')).width);
    return r.x + r.w - 40 - 44 - vw - 30;
  }

  _fontSize(r) {
    return Math.min(this._maxFont || MENU_FONTS.buttonMax, Math.round(r.h * 0.46));
  }

  // The lines a 'text' row with this label takes (pages that split long text: the report's Details).
  lineCount(text) {
    this.ctx.font = `600 ${TEXT_FONT}px ${FONT}`;
    return wrap(this.ctx, String(text || ''), PX - SIDE * 2 - 24).length;
  }

  _layout() {
    const g = this.ctx;
    const avail = PX - TOP - BOTTOM;
    const wrapW = PX - SIDE * 2 - 24;
    let textH = 0;
    let buttons = 0;
    this.lines = this.items.map((it) => {
      if (it.kind === 'stat') {
        textH += TEXT_LINE + DENSE_PAD;
        return [String(it.label || '')];
      }
      if (it.kind !== 'text') {
        buttons++;
        return null;
      }
      g.font = `600 ${TEXT_FONT}px ${FONT}`;
      const lines = wrap(g, String(it.label || ''), wrapW);
      textH += lines.length * TEXT_LINE + (it.dense ? DENSE_PAD : 8);
      return lines;
    });
    // a page with two-line rows (a label and its description: the Play style's) keeps every label the same size
    this._maxFont = this.items.some((it) => it.desc) ? DESC_LABEL_FONT : MENU_FONTS.buttonMax;
    const n = Math.max(1, this.items.length);
    // a full page (7 rows) closes up the gaps so its rows stay 96 px tall
    const gap = n >= MAX_ROWS ? GAP_FULL : GAP;
    this._gap = gap;
    // (a dense text row (the Session report's, round 6) sits DENSE_GAP under the row before it when that is dense too)
    let gaps = 0;
    for (let i = 1; i < n; i++) gaps += this.items[i].dense && this.items[i - 1].dense ? DENSE_GAP : gap;
    const h = buttons ? Math.max(48, Math.min(112, Math.floor((avail - textH - gaps) / buttons))) : 0;
    const total = textH + buttons * h + gaps;
    // (round 8 integration) a page of reading (Your session, Details: dense rows) starts at the top,
    // as text does; a page of buttons is centred
    const reading = this.items.some((it) => it.dense);
    let y = TOP + (reading ? 0 : Math.max(0, (avail - total) / 2));
    this.rects = this.items.map((it, i) => {
      const rh = it.kind === 'stat' ? TEXT_LINE + DENSE_PAD : it.kind === 'text' ? this.lines[i].length * TEXT_LINE + (it.dense ? DENSE_PAD : 8) : h;
      if (i > 0 && it.dense && this.items[i - 1].dense) y += DENSE_GAP - gap;
      const r = { x: SIDE, y, w: PX - SIDE * 2, h: rh };
      y += rh + gap;
      return r;
    });
  }

  // Paint the whole panel. hoverOnly: only the hover changed since the last
  // paint; then (with a renderer to upload bands through) it returns true
  // and the caller queues the rows it changed (_uploadRow). Otherwise the
  // whole canvas goes up.
  _paint(hoverOnly = false) {
    const g = this.ctx;
    const bands = hoverOnly && this.renderer !== null && !this.dirty;
    this.dirty = false;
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

    // title block: the brand, the page title under it, the status on the right
    drawBall(g, SIDE + 22, 64, 22);
    g.textAlign = 'left';
    g.font = `800 ${MENU_FONTS.brand}px ${FONT}`;
    g.fillStyle = '#8b98ab';
    g.fillText('Tennis', SIDE + 56, 66);
    const tw = g.measureText('Tennis').width;
    g.fillStyle = ACCENT;
    g.fillText('VR', SIDE + 56 + tw, 66);
    g.font = `800 ${MENU_FONTS.title}px ${FONT}`;
    g.fillStyle = '#ffffff';
    g.fillText(this.title, SIDE, 136, PX - 2 * SIDE - (this.statusLines.length ? this.statusW + 32 : 0));
    if (this.statusLines.length) {
      // right-aligned, level with the title block
      g.textAlign = 'right';
      g.font = `600 ${STATUS_FONT}px ${FONT}`;
      g.fillStyle = '#d5dde8';
      const n = this.statusLines.length;
      const y0 = n > 1 ? 74 : 104;
      for (let k = 0; k < n; k++) g.fillText(this.statusLines[k], PX - SIDE - 8, y0 + k * 56, this.statusW);
      g.textAlign = 'left';
    }
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(SIDE, TOP - 26, PX - SIDE * 2, 3);

    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      const r = this.rects[i];
      if (it.kind === 'text') this._paintText(g, it, r, this.lines[i]);
      else if (it.kind === 'stat') this._paintStat(g, it, r);
      else this._paintButton(g, it, r, i === this.hover);
    }

    // footer
    g.textAlign = 'center';
    g.font = `600 ${MENU_FONTS.footer}px ${FONT}`;
    g.fillStyle = '#9aa7b8';
    g.fillText(this.footer, PX / 2, PX - BOTTOM / 2 - 6, PX - 2 * SIDE);

    if (!bands) {
      this._bands.length = 0;
      this.texture.needsUpdate = true;
      this.fullUploads++;
    }
    return bands;
  }

  _paintText(g, it, r, lines) {
    g.textAlign = 'left';
    g.font = `600 ${TEXT_FONT}px ${FONT}`;
    g.fillStyle = it.tone === 'good' ? ACCENT : it.tone === 'danger' ? COLORS.dangerInk : COLORS.other;
    for (let k = 0; k < lines.length; k++) g.fillText(lines[k], r.x + 12, r.y + 4 + TEXT_LINE / 2 + k * TEXT_LINE);
  }

  // a number on the "Your session" page: its label muted on the left, the value on the right
  _paintStat(g, it, r) {
    const cy = r.y + 2 + TEXT_LINE / 2;
    g.font = `800 ${TEXT_FONT}px ${FONT}`;
    const v = String(it.value ?? '');
    const vw = Math.min(g.measureText(v).width, r.w * 0.55);
    g.textAlign = 'right';
    g.fillStyle = it.tone === 'good' ? ACCENT : it.tone === 'warn' ? COLORS.warn : it.tone === 'danger' ? COLORS.dangerInk : '#ffffff';
    g.fillText(v, r.x + r.w - 12, cy, r.w * 0.55);
    g.textAlign = 'left';
    g.font = `600 ${TEXT_FONT}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    g.fillText(String(it.label || ''), r.x + 12, cy, r.w - vw - 48);
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(r.x + 12, r.y + r.h - 1, r.w - 24, 2);
  }

  _paintButton(g, it, r, hot) {
    const danger = it.tone === 'danger';
    const primary = it.tone === 'primary';
    const stepper = it.kind === 'stepper';
    // a stepper highlights only the − / + under the cursor; its row gets a soft glow
    const rowHot = hot && !stepper;
    if (rowHot) {
      g.shadowColor = danger ? 'rgba(255, 122, 92, 0.55)' : 'rgba(217, 242, 62, 0.5)';
      g.shadowBlur = 28;
    }
    g.fillStyle = rowHot ? (danger ? COLORS.danger : ACCENT) : hot ? 'rgba(255,255,255,0.11)' : primary ? 'rgba(217, 242, 62, 0.14)' : 'rgba(255,255,255,0.065)';
    roundRect(g, r.x, r.y, r.w, r.h, 24);
    g.fill();
    g.shadowBlur = 0;
    g.shadowColor = 'transparent';
    if (!rowHot) {
      g.lineWidth = 3;
      g.strokeStyle = danger ? 'rgba(255, 122, 92, 0.55)' : primary || hot ? 'rgba(217, 242, 62, 0.5)' : 'rgba(255,255,255,0.1)';
      roundRect(g, r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3, 23);
      g.stroke();
    }
    const ink = rowHot ? (danger ? '#ffffff' : ACCENT_INK) : danger ? COLORS.dangerInk : '#ffffff';
    const cy = r.y + r.h / 2 + 2;
    const fs = this._fontSize(r);
    g.textAlign = 'left';
    g.font = `700 ${fs}px ${FONT}`;
    g.fillStyle = ink;
    // the label never runs into the value: a gap of VALUE_GAP px at least between the label and the value (or the
    // chevron before it). (Blind audit: "Opponent‹ Beginner" had 9.) Where the row is too short for both, the
    // value's type goes down to MIN_FONT, both condense a little (8 and 12 %), and only then it ends in an ellipsis.
    const lx = r.x + 40 + ICON_GAP - 12;
    let valueW = 0;
    let value = '';
    let vfs = fs;
    let valueMax = r.w * 0.6;
    if (!stepper && it.value !== undefined && it.value !== null && it.value !== '') {
      value = String(it.value);
      const beside = VALUE_GAP + (it.kind === 'choice' ? 44 + 30 + Math.ceil(fs * 0.42) : it.nav ? 40 : 0);
      const labelW = g.measureText(String(it.label || '')).width;
      const room = Math.max(r.w * 0.3, Math.min(r.w * 0.6, r.w - (lx - r.x) - 40 - beside - labelW * 0.92));
      const width = () => {
        g.font = `800 ${vfs}px ${FONT}`;
        return g.measureText(value).width;
      };
      while (width() > room && vfs > MIN_FONT) vfs--;
      while (width() * 0.88 > room && value.length > 4) value = `${value.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
      valueMax = Math.min(width(), room);
      valueW = valueMax + beside;
      g.font = `700 ${fs}px ${FONT}`;
    }
    // the icon, then the label
    const icon = it.icon || ICON_FOR[it.id] || 'dot';
    const iconInk = rowHot ? ink : danger ? COLORS.dangerInk : primary ? ACCENT : 'rgba(217, 242, 62, 0.9)';
    drawIcon(g, icon, r.x + 30 + fs * 0.44, it.desc ? cy - Math.round(r.h * 0.2) - 1 : cy - 1, fs * 0.44, iconInk);
    const labelMax = stepper ? r.w - (lx - r.x) - 40 - (STEP_BTN * 2 + STEP_VALUE + 16) : r.w - (lx - r.x) - 40 - valueW;
    if (it.desc) {
      // two lines: the label, and what it is under it
      const dy = Math.round(r.h * 0.2);
      g.fillText(it.label, lx, cy - dy, labelMax);
      g.font = `600 ${MIN_FONT}px ${FONT}`;
      g.fillStyle = rowHot ? ACCENT_INK : COLORS.body;
      g.fillText(String(it.desc), lx, cy + dy + 2, r.w - (lx - r.x) - 40);
      g.font = `700 ${fs}px ${FONT}`;
      g.fillStyle = ink;
    } else g.fillText(it.label, lx, cy, labelMax);

    if (it.nav) {
      // a page link: one chevron on the right (its value, if any, left of it)
      drawChevron(g, r.x + r.w - 46, cy, fs * 0.34, rowHot ? ACCENT_INK : 'rgba(217, 242, 62, 0.85)');
      if (it.value !== undefined && it.value !== null && it.value !== '') {
        g.font = `800 ${vfs}px ${FONT}`;
        g.textAlign = 'right';
        g.fillStyle = rowHot ? ACCENT_INK : ACCENT;
        g.fillText(value, r.x + r.w - 80, cy, valueMax);
      }
      return;
    }
    if (it.value === undefined || it.value === null || it.value === '') return;
    const v = String(it.value);
    if (stepper) {
      const sg = stepperGeometry(r);
      const bh = Math.min(r.h - 14, 84);
      const by = r.y + (r.h - bh) / 2;
      for (const [x, sign] of [[sg.minusX, -1], [sg.plusX, 1]]) {
        const on = hot && this.hoverPart === sign;
        if (on) {
          g.shadowColor = 'rgba(217, 242, 62, 0.5)';
          g.shadowBlur = 22;
        }
        g.fillStyle = on ? ACCENT : 'rgba(217, 242, 62, 0.16)';
        roundRect(g, x, by, STEP_BTN, bh, 18);
        g.fill();
        g.shadowBlur = 0;
        g.shadowColor = 'transparent';
        drawSign(g, x + STEP_BTN / 2, by + bh / 2, Math.min(18, bh * 0.24), on ? ACCENT_INK : ACCENT, sign > 0);
      }
      g.textAlign = 'center';
      g.font = `800 ${fs}px ${FONT}`;
      g.fillStyle = ACCENT;
      g.fillText(v, sg.minusX + STEP_BTN + STEP_VALUE / 2, cy, STEP_VALUE - 12);
      return;
    }
    g.font = `800 ${vfs}px ${FONT}`;
    const vMax = valueMax;
    const vw = Math.min(vMax, g.measureText(value).width);
    const rx = r.x + r.w - 40;
    g.textAlign = 'right';
    g.fillStyle = rowHot ? ACCENT_INK : ACCENT;
    if (it.kind !== 'choice') {
      g.fillText(value, rx, cy, vMax); // an action with a value: just the value
      return;
    }
    g.fillText(value, rx - 44, cy, vMax);
    const back = hot && this.hoverPart < 0;
    drawChevron(g, rx - 14, cy, fs * 0.32, rowHot ? ACCENT_INK : 'rgba(217, 242, 62, 0.75)');
    drawChevron(g, rx - 44 - vw - 30, cy, fs * (back ? 0.42 : 0.32), rowHot ? ACCENT_INK : 'rgba(217, 242, 62, 0.75)', true);
  }
}

// The panel's map lookup with the press: inside the pressed rect the
// content is sampled from a slightly larger area (it shrinks toward the
// rect's centre) and darkened, by uPress (0..1).
const PRESS_MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
  float inR = step(uPressRect.x, vMapUv.x) * step(vMapUv.x, uPressRect.z) * step(uPressRect.y, vMapUv.y) * step(vMapUv.y, uPressRect.w) * step(0.001, uPress);
  vec2 pc = 0.5 * (uPressRect.xy + uPressRect.zw);
  vec2 pUv = mix(vMapUv, pc + (vMapUv - pc) * (1.0 + ${PRESS.shrink.toFixed(3)} * uPress), inR);
  vec4 sampledDiffuseColor = texture2D( map, pUv );
  sampledDiffuseColor.rgb *= 1.0 - ${PRESS.darken.toFixed(3)} * uPress * inR;
  diffuseColor *= sampledDiffuseColor;
#endif
`;

// x of a stepper row's − and + buttons
function stepperGeometry(r) {
  const plusX = r.x + r.w - 16 - STEP_BTN;
  const minusX = plusX - STEP_VALUE - STEP_BTN;
  return { minusX, plusX };
}

// Greedy word wrap to maxW px with the current font.
function wrap(g, text, maxW) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && g.measureText(t).width > maxW) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function drawSign(g, x, y, s, color, plus) {
  g.strokeStyle = color;
  g.lineWidth = Math.max(5, s * 0.42);
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x - s, y);
  g.lineTo(x + s, y);
  if (plus) {
    g.moveTo(x, y - s);
    g.lineTo(x, y + s);
  }
  g.stroke();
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
