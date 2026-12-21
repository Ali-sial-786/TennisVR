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
// off, transparent with renderOrder 9990 / 9999, so they draw last in each
// eye (after the menu at 990 and callouts at 999) and never touch depth.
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

const vignetteFrag = /* glsl */ `
uniform float uInner;
uniform float uFeather;
uniform float uOpacity;
varying vec2 vTan;
void main() {
  float r = length(vTan);
  float a = smoothstep(uInner, uInner + uFeather, r);
  gl_FragColor = vec4(0.0, 0.0, 0.0, a * uOpacity);
}`;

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

function overlayMesh(geometry, material, renderOrder) {
  const m = new THREE.Mesh(geometry, material);
  m.frustumCulled = false;
  m.renderOrder = renderOrder;
  m.matrixAutoUpdate = false;
  m.visible = false;
  return m;
}

export class Vignette {
  // camera: the camera the renderer draws (the XR camera's base camera).
  constructor(camera, {
    startSpeed = 1.5, // m/s: no vignette below this
    fullSpeed = 6.0, // m/s: strongest at a sprint
    turnStrength = 0.85, // strength while smooth turning
    openTan = Math.tan(THREE.MathUtils.degToRad(62)), // clear radius at strength 0 (outside the Quest FOV)
    closedTan = Math.tan(THREE.MathUtils.degToRad(30)), // clear radius at strength 1
    feather = 0.32, // soft edge width (tan units)
    maxOpacity = 0.95,
    ease = 0.15, // seconds to (nearly) reach a new target
    enabled = true,
  } = {}) {
    Object.assign(this, { startSpeed, fullSpeed, turnStrength, openTan, closedTan, feather, maxOpacity, ease });
    this.enabled = enabled;
    this.strength = 0;
    this.material = overlayMaterial({
      uniforms: {
        uInner: { value: openTan },
        uOuter: { value: 6 }, // ~80 degrees: beyond any headset's FOV
        uFeather: { value: feather },
        uOpacity: { value: 0 },
      },
      vertexShader: vignetteVert,
      fragmentShader: vignetteFrag,
    });
    this.mesh = overlayMesh(ringGeometry(), this.material, 9990);
    this.mesh.name = 'comfort-vignette';
    if (camera) camera.add(this.mesh);
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled) {
      this.strength = 0;
      this.mesh.visible = false;
    }
  }

  // Clear at once (session start / end: update() isn't called on desktop
  // frames, so a vignette left mid-ease would stay on the monitor view).
  reset() {
    this.strength = 0;
    this.material.uniforms.uOpacity.value = 0;
    this.mesh.visible = false;
  }

  // speed: locomotion speed (m/s); turning: smooth turn in progress.
  update(dt, speed = 0, turning = false) {
    let target = 0;
    if (this.enabled) {
      const s = (speed - this.startSpeed) / (this.fullSpeed - this.startSpeed);
      target = Math.min(1, Math.max(0, s));
      target = target * target * (3 - 2 * target);
      if (turning) target = Math.max(target, this.turnStrength);
    }
    // exponential ease: ~95 % of the way in `ease` seconds
    const k = dt > 0 ? 1 - Math.exp((-3 * dt) / this.ease) : 0;
    this.strength += (target - this.strength) * k;
    if (this.strength < 0.002 && target === 0) this.strength = 0;
    const u = this.material.uniforms;
    u.uInner.value = this.openTan + (this.closedTan - this.openTan) * this.strength;
    u.uFeather.value = this.feather;
    u.uOpacity.value = this.maxOpacity * Math.min(1, this.strength * 1.5);
    this.mesh.visible = this.strength > 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

const fadeVert = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const fadeFrag = /* glsl */ `
uniform float uOpacity;
uniform vec3 uColor;
void main() { gl_FragColor = vec4(uColor, uOpacity); }`;

export class FadeScreen {
  constructor(camera, { color = 0x000000 } = {}) {
    const g = new THREE.BufferGeometry();
    // one triangle covering the whole viewport
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.material = overlayMaterial({
      uniforms: { uOpacity: { value: 0 }, uColor: { value: new THREE.Color(color) } },
      vertexShader: fadeVert,
      fragmentShader: fadeFrag,
    });
    this.mesh = overlayMesh(g, this.material, 9999);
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

  // A blink (see the header): dark in `seconds`.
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
    this.material.uniforms.uOpacity.value = o;
    this.mesh.visible = o > 0;
  }

  // Call every frame.
  update(dt) {
    if (this.blinking) {
      this._t += Math.max(0, dt);
      const u = Math.min(1, this._t / this._dur);
      const e = u * u * (3 - 2 * u);
      this._apply(this._from + (this._to - this._from) * e);
      if (u >= 1) {
        if (this._to >= 1) this.blinkDark = true; // dark: the move, then blinkIn
        else this.blinking = false;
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
