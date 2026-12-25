// Comfort helpers: a tunnelling vignette while you run or smooth-turn, and a
// fade to black for repositioning between points.
//
// Both are drawn as screen-space overlays: the vertex shader writes clip
// coordinates directly, so the overlay sits exactly on each eye's view in
// stereo (three's XR ArrayCamera renders the scene once per eye with that
// eye's projectionMatrix) and can never be clipped by the near plane or
// hidden by geometry. They are parented to the camera you pass only so they
// are part of the scene graph and follow the camera's visibility.
//
// Vignette: a ring mesh whose inner edge is placed in each eye's tangent
// space (tan of the angle off the eye's axis, from projectionMatrix), so the
// clear window is a true circle of view angle on asymmetric per-eye frusta.
// The centre of the ring is not covered by geometry at all, so the cost is
// only the darkened periphery, and the mesh is hidden (zero cost) when idle.
//
// Checked against three r187's XR path (WebXRManager / WebGLRenderer): with
// an ArrayCamera and no multiview, renderScene() runs once per eye with that
// eye's sub-camera, its own viewport, and setProgram() uploads that eye's
// (asymmetric) projectionMatrix. The vertex shader maps view-space direction
// (t.x, t.y, -1) through it, so ndc = (t.x*P00 - P20, t.y*P11 - P21) and the
// clear window is centred on each eye's own optical axis (ndc (-P20, -P21),
// not the viewport centre), which is what makes the two eyes' rings fuse at
// infinity. The overlays are frustumCulled = false, depthTest / depthWrite
// off and transparent, and never touch depth. Round 9 (docs/dev/reports/ui.md
// "Render order"): the vignette draws at OVERLAY_ORDER.vignette (950), after
// the captions, cards and the lesson's panel (898-906) and BEFORE the menu
// (990, depth-tested, so the menu covers it), the laser and its cursor
// (991-992); the fade to black at OVERLAY_ORDER.fade (9999), over everything.
//
// Round 8 (docs/dev/reports/vr.md, "Round 8: real-device hardening"): the
// vignette also closes in on motion you did not make yourself (`carried`:
// Auto-move's glide, the recovery, the side-step: at least CARRY_STRENGTH,
// whatever the speed) and on acceleration (`accel`, m/s^2: a start or a stop
// is the part of a move the inner ear does not agree with), not only on
// speed; it comes in fast (easeIn) and leaves slowly (easeOut). (Closing
// pass: only a start's acceleration, capped; eased in; held low near your
// shot: VIGNETTE, VIGNETTE_HOLD, vignetteCap.) While you are
// carried the darkened ring shows a faint grid fixed to the world's
// directions (a horizon and lines every 15 degrees, drawn in the same shader:
// no draw call, no texture, no new program): content at infinity does not
// stream past during a translation, so the periphery shows a frame that
// agrees with the body's "I am standing still".
//
// RoomMarker (round 8): a ring with an arrow on your real floor at the middle
// of your play space, between points, when your steps have taken you away
// from it (HumanShell's room check). One small quad, a 64 x 64 alpha texture
// made in code, the callouts' kind of material.
//
// FadeScreen: fadeOut(seconds) / fadeIn(seconds) return Promises that resolve
// when the fade completes. It is driven by update(dt) from the render loop
// (not timers) so it runs inside the XR frame loop. `opacity`, `isBlack`,
// `isClear` expose the state. Starting a new fade resolves any pending one.
// blink(out) / blinkIn(in) (round 5b, Auto-move's 'blink' style): the same
// screen, no Promise (nothing allocated): `blinkDark` once it is fully dark
// (HumanShell moves you then and calls blinkIn), `blinking` until it is
// clear again; any fadeOut / fadeIn / set cancels a blink.
import * as THREE from 'three';

const RING_SEGMENTS = 48;

const vignetteVert = /* glsl */ `
uniform float uInner;
uniform float uOuter;
varying vec2 vTan;
void main() {
  // position.xy: unit direction, position.z: 0 = inner edge, 1 = outer edge
  float r = mix(uInner, uOuter, position.z);
  vec2 t = position.xy * r;
  vTan = t;
  // view-space point (t.x, t.y, -1) through this eye's projection
  vec2 ndc = vec2(t.x * projectionMatrix[0][0] - projectionMatrix[2][0],
                  t.y * projectionMatrix[1][1] - projectionMatrix[2][1]);
  gl_Position = vec4(ndc, 0.0, 1.0);
}`;

// The vignette at a tangent-space point: (colour, alpha).
const vignetteGLSL = /* glsl */ `
uniform float uInner;
uniform float uFeather;
uniform float uOpacity;
uniform float uGrid;
varying vec2 vTan;
vec4 vignetteAt() {
  float r = length(vTan);
  float a = smoothstep(uInner, uInner + uFeather, r);
  vec3 col = vec3(0.0);
  if (uGrid > 0.001) {
    // the view direction in the world (rotation only: a direction at infinity)
    vec3 d = normalize(vec3(vTan, -1.0) * mat3(viewMatrix));
    float el = asin(clamp(d.y, -1.0, 1.0));
    float az = atan(d.x, -d.z);
    vec2 g = vec2(az, el) * 3.819719; // 15 degree cells
    vec2 f = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2(1e-4));
    float line = 1.0 - min(min(f.x, f.y), 1.0);
    float horizon = 1.0 - min(abs(el) / max(fwidth(el), 1e-4) * 0.5, 1.0);
    col = vec3(0.62, 0.68, 0.74) * (max(0.45 * line, horizon) * 0.5 * uGrid);
  }
  return vec4(col, a * uOpacity);
}`;

const vignetteFrag = /* glsl */ `
${vignetteGLSL}
void main() { gl_FragColor = vignetteAt(); }`;

function ringGeometry() {
  const pos = new Float32Array((RING_SEGMENTS + 1) * 2 * 3);
  const idx = [];
  for (let i = 0; i <= RING_SEGMENTS; i++) {
    const a = (i / RING_SEGMENTS) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pos.set([c, s, 0, c, s, 1], i * 6);
    if (i < RING_SEGMENTS) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function overlayMaterial(opts) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    // one pass: three draws a transparent DoubleSide material twice (back,
    // then front faces) and flags it for an update before each draw, which
    // rebuilds its program parameters every frame. These are flat,
    // non-overlapping shapes in screen space: one pass, the same pixels.
    forceSinglePass: true,
    toneMapped: false,
    fog: false,
    ...opts,
  });
}

// The overlays' place in the transparent pass (see the header).
export const OVERLAY_ORDER = Object.freeze({ vignette: 950, fade: 9999 });

function overlayMesh(geometry, material, renderOrder) {
  const m = new THREE.Mesh(geometry, material);
  m.frustumCulled = false;
  m.renderOrder = renderOrder;
  m.matrixAutoUpdate = false;
  m.visible = false;
  return m;
}

// The vignette's defaults (see the header): the strength carried motion gets
// at least, and the acceleration that starts / fills the vignette.
// Closing pass (docs/dev/STATUS.md "Closing pass: visuals and comfort"): it
// closed in at the moment of the shot (stopping with the stick decelerates
// at ~40 m/s^2, which drove it to 0.85, a 30 degree window, in the 0.3 s
// before contact: the racket went into black). Now:
//   - only sustained speed and acceleration FROM REST raise it (a start; the
//     acceleration term is capped at accelStrength); a stop, a cut or a
//     slow-down never does (update() gates the acceleration it is given);
//   - it eases in (easeIn, and never faster than `rate` per second) instead
//     of jumping;
//   - it is held at most HOLD.cap while the incoming ball is within
//     HOLD.ball s of your reach or your racket head moves faster than
//     HOLD.swing m/s (vignetteCap; main.js passes it as `cap`), easing down
//     to it over HOLD.ease s: the ball and your racket are never in the dark.
// (closing fixes) minDraw: under this strength the mesh is not drawn. Up to 0.2 (VIGNETTE_HOLD.cap: the
// cap near your shot and on Auto-move's short glide) its soft edge starts 58 deg from the view's centre
// and darkens only the Quest 3's extreme corners (~59 deg), by at most ~3 %: nobody sees it, and it was a
// draw call an eye in the emulator's busiest rally frames (42 -> 40 stereo)
export const VIGNETTE = Object.freeze({ carry: 0.6, accelStart: 2, accelFull: 12, accelStrength: 0.5, easeIn: 0.2, easeOut: 0.3, rate: 2.5, riseMin: 0.5, minDraw: 0.21 });
export const VIGNETTE_HOLD = Object.freeze({ ball: 0.6, reach: 1.0, swing: 6, cap: 0.2, ease: 0.1 });

// The vignette's ceiling now (see VIGNETTE_HOLD): HOLD.cap while the ball in
// play comes within HOLD.ball s of your reach (HOLD.reach m around your head,
// across the court plane), or is within it, or your racket head moves faster
// than HOLD.swing m/s; `light` (Auto-move's short glide) caps it at HOLD.cap
// too; else 1. head: your head in the world. turn (0..1): your smooth turn's share of its full rate: a glide's low
// ceiling is for the glide, not for a turn you make during it. No allocation.
export function vignetteCap(game, head, light = false, turn = 0) {
  const H = VIGNETTE_HOLD;
  if (light === true && !(turn > H.cap)) return H.cap;
  let top = light === true ? H.cap : light > 0 ? light : 1; // (audit pass) a longer glide's own ceiling (HumanShell.autoVignette)
  if (turn > top) top = turn < 1 ? turn : 1;
  if (!game) return top;
  const rk = game.racket;
  if (rk && rk.valid && rk.headSpeed > H.swing) return H.cap;
  const b = game.ball;
  if (!b || !b.active || !head || !b.state) return top;
  const p = b.state.position;
  const v = b.state.velocity;
  const dx = p.x - head.x;
  const dz = p.z - head.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d <= H.reach) return H.cap;
  const closing = -(dx * v.x + dz * v.z) / d; // m/s toward you
  return closing > 0.5 && (d - H.reach) / closing < H.ball ? H.cap : top;
}

export class Vignette {
  // camera: the camera the renderer draws (the XR camera's base camera).
  constructor(camera, {
    startSpeed = 1.5, // m/s: no vignette below this
    fullSpeed = 6.0, // m/s: strongest at a sprint
    turnStrength = 0.85, // strength while smooth turning
    carryStrength = VIGNETTE.carry, // at least this while you are carried (round 8)
    accelStart = VIGNETTE.accelStart, // m/s^2: no vignette from acceleration below this ...
    accelFull = VIGNETTE.accelFull, // ... accelStrength at this
    accelStrength = VIGNETTE.accelStrength,
    openTan = Math.tan(THREE.MathUtils.degToRad(62)), // clear radius at strength 0 (outside the Quest FOV)
    closedTan = Math.tan(THREE.MathUtils.degToRad(30)), // clear radius at strength 1
    feather = 0.32, // soft edge width (tan units)
    maxOpacity = 0.95,
    easeIn = VIGNETTE.easeIn, // seconds to (nearly) reach a stronger target ...
    easeOut = VIGNETTE.easeOut, // ... and a weaker one
    rate = VIGNETTE.rate, // strength per second at most, closing in (closing pass)
    holdEase = VIGNETTE_HOLD.ease, // s: down to the hold's cap (closing pass)
    enabled = true,
  } = {}) {
    Object.assign(this, { startSpeed, fullSpeed, turnStrength, carryStrength, accelStart, accelFull, accelStrength, openTan, closedTan, feather, maxOpacity, easeIn, easeOut, rate, holdEase });
    this.enabled = enabled;
    this.strength = 0;
    this._lastSpeed = 0; // (the acceleration's gate: a start from rest only)
    this._rising = false;
    this._riseFrom = 0;
    this.grid = 0; // 0..1: the world-fixed grid in the ring (while carried)
    this.material = overlayMaterial({
      uniforms: {
        uInner: { value: openTan },
        uOuter: { value: 6 }, // ~80 degrees: beyond any headset's FOV
        uFeather: { value: feather },
        uOpacity: { value: 0 },
        uGrid: { value: 0 },
      },
      vertexShader: vignetteVert,
      fragmentShader: vignetteFrag,
    });
    this.mesh = overlayMesh(ringGeometry(), this.material, OVERLAY_ORDER.vignette);
    this.mesh.name = 'comfort-vignette';
    if (camera) camera.add(this.mesh);
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled) {
      this.strength = 0;
      this.grid = 0;
      this.material.uniforms.uGrid.value = 0;
      this.mesh.visible = false;
    }
  }

  // Clear at once (session start / end: update() isn't called on desktop
  // frames, so a vignette left mid-ease would stay on the monitor view).
  reset() {
    this.strength = 0;
    this.grid = 0;
    this._lastSpeed = 0;
    this._rising = false;
    this.material.uniforms.uOpacity.value = 0;
    this.material.uniforms.uGrid.value = 0;
    this.mesh.visible = false;
  }

  // The strength the vignette heads for (0..1). speed: locomotion speed
  // (m/s); turning: smooth turn in progress (or 0..1: its share of the full rate); carried: the game moves you
  // (Auto-move, the recovery, the side-step: true for carryStrength, or a
  // number: that strength); accel: m/s^2 of a start from rest (update()
  // gates it; capped at accelStrength; see VIGNETTE).
  target(speed = 0, turning = false, carried = false, accel = 0) {
    if (!this.enabled) return 0;
    const s = (speed - this.startSpeed) / (this.fullSpeed - this.startSpeed);
    let target = Math.min(1, Math.max(0, s));
    target = target * target * (3 - 2 * target);
    if (turning) target = Math.max(target, this.turnStrength * (turning === true ? 1 : Math.min(1, turning)));
    if (carried === true) target = Math.max(target, this.carryStrength);
    else if (typeof carried === 'number' && carried > 0) target = Math.max(target, Math.min(1, carried));
    if (accel > this.accelStart) {
      const a = Math.min(1, (accel - this.accelStart) / (this.accelFull - this.accelStart));
      target = Math.max(target, this.accelStrength * a * a * (3 - 2 * a));
    }
    return target;
  }

  // cap: the strength's ceiling now (vignetteCap: the ball near your reach, a swing).
  update(dt, speed = 0, turning = false, carried = false, accel = 0, cap = 1) {
    // (closing pass) the acceleration counts only while the speed rises from below startSpeed (a start);
    // a stop, a slow-down or a cut at speed never closes the vignette in
    if (dt > 0) {
      const dv = (speed - this._lastSpeed) / dt;
      if (dv > VIGNETTE.riseMin) {
        if (!this._rising) this._riseFrom = this._lastSpeed;
        this._rising = true;
      } else this._rising = false;
      this._lastSpeed = speed;
    }
    const acc = this._rising && this._riseFrom < this.startSpeed ? accel : 0;
    let target = this.target(speed, turning, carried, acc);
    if (target > cap) target = cap;
    // exponential ease: ~95 % of the way in easeIn (stronger) / easeOut (weaker) seconds; down to a
    // hold's cap in holdEase; closing in never faster than `rate` per second
    const ease = target > this.strength ? this.easeIn : this.strength > cap ? this.holdEase : this.easeOut;
    const k = dt > 0 ? 1 - Math.exp((-3 * dt) / ease) : 0;
    let next = this.strength + (target - this.strength) * k;
    if (dt > 0 && next > this.strength + this.rate * dt) next = this.strength + this.rate * dt;
    this.strength = next;
    if (this.strength < 0.002 && target === 0) this.strength = 0;
    const gt = carried && this.enabled ? 1 : 0;
    const kg = dt > 0 ? 1 - Math.exp((-3 * dt) / (gt > this.grid ? this.easeIn : this.easeOut)) : 0;
    this.grid += (gt - this.grid) * kg;
    if (this.grid < 0.002 && gt === 0) this.grid = 0;
    const u = this.material.uniforms;
    u.uInner.value = this.openTan + (this.closedTan - this.openTan) * this.strength;
    u.uFeather.value = this.feather;
    u.uOpacity.value = this.maxOpacity * Math.min(1, this.strength * 1.5);
    u.uGrid.value = this.grid;
    this.mesh.visible = this.strength >= VIGNETTE.minDraw; // (closing fixes: not at a strength nobody sees)
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

// The room marker's 64 x 64 alpha: a ring, and an arrow on its +z side (the
// player's side once the quad is turned) pointing in at the centre.
function roomMarkerTexture(n = 64) {
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      // u right, v up (texture rows run bottom to top); the quad lies flat with v toward -z
      const u = ((i + 0.5) / n) * 2 - 1;
      const v = ((j + 0.5) / n) * 2 - 1;
      const r = Math.sqrt(u * u + v * v);
      let a = Math.max(0, 1 - Math.abs(r - 0.62) / 0.06); // the ring
      a = Math.max(a, r < 0.1 ? 1 : 0); // the middle
      // the arrow: a chevron at v -0.95 .. -0.7 pointing to +v (the centre)
      const t = v + 0.95;
      if (t >= 0 && t <= 0.32) {
        const half = 0.3 - t * 0.9;
        if (Math.abs(u) < half && Math.abs(u) > half - 0.16) a = 1;
      }
      const k = (j * n + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = 255;
      data[k + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export const ROOM_MARKER = Object.freeze({ size: 0.9, color: 0xd9f23e, opacity: 0.85, height: 0.006 });

export class RoomMarker {
  // parent: the XR rig (the marker sits in your room's own coordinates)
  constructor(parent = null) {
    this.texture = roomMarkerTexture();
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, color: ROOM_MARKER.color, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, opacity: ROOM_MARKER.opacity });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_MARKER.size, ROOM_MARKER.size), this.material);
    this.mesh.name = 'room-marker';
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.rotation.order = 'YXZ';
    if (parent) parent.add(this.mesh);
  }

  // Show it at (x, z) of the room (rig space), the arrow on the side toward
  // (fromX, fromZ) (where you stand); or hide it (show(false)).
  show(on, x = 0, z = 0, fromX = 0, fromZ = 1) {
    this.mesh.visible = !!on;
    if (!on) return;
    // (round 8 integration) on the court's floor even when the rig is lifted (a floor check raised a
    // standing player: rig.position.y > 0); the rig is the parent, so take its height off
    const lift = this.mesh.parent ? this.mesh.parent.position.y : 0;
    this.mesh.position.set(x, ROOM_MARKER.height - lift, z);
    this.mesh.rotation.set(-Math.PI / 2, Math.atan2(fromX - x, fromZ - z), 0, 'YXZ');
  }

  get visible() {
    return this.mesh.visible;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

const fadeVert = /* glsl */ `
varying vec2 vTan;
void main() {
  // this eye's tangent-space point (the inverse of the vignette's projection)
  vTan = vec2((position.x + projectionMatrix[2][0]) / projectionMatrix[0][0], (position.y + projectionMatrix[2][1]) / projectionMatrix[1][1]);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
// (perf pass 7) A fade up over a vignette still easing out draws both, as one layer of the same picture: one draw.
const fadeFrag = /* glsl */ `
${vignetteGLSL}
uniform float uFade;
uniform vec3 uColor;
void main() {
  gl_FragColor = vec4(uColor, uFade);
  if (uOpacity > 0.0) {
    vec4 v = vignetteAt();
    float a = 1.0 - (1.0 - v.a) * (1.0 - uFade);
    gl_FragColor = vec4((v.rgb * v.a * (1.0 - uFade) + uColor * uFade) / max(a, 1e-4), a);
  }
}`;

// (round 8 integration) the longest a blink stays fully dark (real time) before it clears by itself
export const BLINK_MAX_DARK = 0.3;

export class FadeScreen {
  constructor(camera, { color = 0x000000 } = {}) {
    const g = new THREE.BufferGeometry();
    // one triangle covering the whole viewport
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.material = overlayMaterial({
      uniforms: { uFade: { value: 0 }, uColor: { value: new THREE.Color(color) }, uInner: { value: 1 }, uFeather: { value: 1 }, uOpacity: { value: 0 }, uGrid: { value: 0 } },
      vertexShader: fadeVert,
      fragmentShader: fadeFrag,
    });
    this.mesh = overlayMesh(g, this.material, OVERLAY_ORDER.fade);
    this.mesh.name = 'comfort-fade';
    if (camera) camera.add(this.mesh);
    this.opacity = 0;
    this._from = 0;
    this._to = 0;
    this._dur = 0;
    this._t = 0;
    this._resolve = null;
    this.blinking = false; // a blink in progress (out, dark, back in)
    this.blinkDark = false; // ... fully dark now: move
    this._blinkDur = 0;
    this._darkT = 0; // s (real time) a blink has been fully dark
  }

  get isBlack() {
    return this.opacity >= 1 && this._resolve === null;
  }

  get isClear() {
    return this.opacity <= 0 && this._resolve === null;
  }

  get busy() {
    return this._resolve !== null;
  }

  fadeOut(seconds = 0.25) {
    return this._start(1, seconds);
  }

  fadeIn(seconds = 0.25) {
    return this._start(0, seconds);
  }

  // A blink (see the header): dark in `seconds`. (BLINK_MAX_DARK: the longest it stays dark.)
  blink(seconds = 0.07) {
    if (this._resolve) return false; // a spawn's fade is on: no blink
    this.blinking = true;
    this.blinkDark = false;
    this._from = this.opacity;
    this._to = 1;
    this._dur = Math.max(1e-3, seconds);
    this._t = 0;
    return true;
  }

  // ... and back to clear in `seconds`.
  blinkIn(seconds = 0.12) {
    if (!this.blinking) return;
    this.blinkDark = false;
    this._from = this.opacity;
    this._to = 0;
    this._dur = Math.max(1e-3, seconds);
    this._t = 0;
  }

  // Jump straight to an opacity (0..1), cancelling any fade.
  set(opacity) {
    this._finish();
    this.blinking = this.blinkDark = false;
    this._apply(Math.min(1, Math.max(0, opacity)));
  }

  _start(to, seconds) {
    this._finish();
    this.blinking = this.blinkDark = false;
    this._from = this.opacity;
    this._to = to;
    this._dur = Math.max(0, seconds);
    this._t = 0;
    const p = new Promise((res) => (this._resolve = res));
    if (this._dur === 0) this.update(0);
    return p;
  }

  _finish() {
    const r = this._resolve;
    this._resolve = null;
    if (r) r();
  }

  _apply(o) {
    this.opacity = o;
    this.material.uniforms.uFade.value = o;
    this.mesh.visible = o > 0;
    this._share();
  }

  // (perf pass 7) The vignette this fade draws while it is up (above): one overlay at a time.
  joinVignette(vignette) {
    this._vignette = vignette;
  }

  _share() {
    const v = this._vignette;
    if (!v) return;
    const on = v.enabled && v.strength >= VIGNETTE.minDraw;
    const u = this.material.uniforms;
    const from = v.material.uniforms;
    u.uOpacity.value = on && this.mesh.visible ? from.uOpacity.value : 0;
    u.uInner.value = from.uInner.value;
    u.uFeather.value = from.uFeather.value;
    u.uGrid.value = from.uGrid.value;
    v.mesh.visible = on && !this.mesh.visible;
  }

  // Call every frame (after the vignette's update).
  update(dt) {
    this._step(dt);
    this._share();
  }

  _step(dt) {
    if (this.blinking) {
      this._t += Math.max(0, dt);
      const u = Math.min(1, this._t / this._dur);
      const e = u * u * (3 - 2 * u);
      this._apply(this._from + (this._to - this._from) * e);
      if (u >= 1) {
        if (this._to >= 1) {
          // dark: the move, then blinkIn; (round 8 integration) a backstop on real time: a blink
          // nobody brings back (its move given up, the game held) clears after BLINK_MAX_DARK s
          if (!this.blinkDark) this._darkT = 0;
          this.blinkDark = true;
          this._darkT += Math.max(0, dt);
          if (this._darkT > BLINK_MAX_DARK) this.blinkIn();
        } else this.blinking = false;
      }
      return;
    }
    if (!this._resolve) return;
    this._t += Math.max(0, dt);
    const u = this._dur > 0 ? Math.min(1, this._t / this._dur) : 1;
    const e = u * u * (3 - 2 * u);
    this._apply(this._from + (this._to - this._from) * e);
    if (u >= 1) this._finish();
  }

  dispose() {
    this._finish();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
