// A brief visual impact on your racket: a small puff of light (a soft core
// and an expanding ring) where your strings met the ball, for about a tenth
// of a second. It lands on the same frame as the contact, with the sound and
// the haptic pulse, so the eye gets the "thock" too.
//
//   - one camera-facing quad, billboarded in the vertex shader from the
//     view matrix, so it faces each eye correctly in stereo; one draw call
//     while it shows, none (hidden) otherwise;
//   - everything that changes is a uniform: firing it or animating it
//     builds nothing, uploads nothing and allocates nothing;
//   - it is in the scene from the start (hidden) so main.js warmGPU() links
//     its program and uploads its 4 vertices on the 2D page, never mid-rally;
//   - a clean hit is a bright, warm-white pop that grows with the ball's
//     speed; an off-centre hit is smaller and dimmer; a frame hit a dull,
//     dusty one; a hit the Play style rescued (a near miss) is faint.
// Additive and depth-tested (the racket's frame and your hand in front of
// it hide it), no depth write, never fogged or tone mapped.
import * as THREE from 'three';
import { hitGrade } from '../game/hitGrade.js';

export const HIT_FLASH = Object.freeze({
  life: 0.11, // s
  size: [0.05, 0.12], // m: the ring's final radius, slow .. fast ball
  fullSpeed: 40, // m/s of ball speed for the biggest, brightest flash
});

const vert = /* glsl */ `
uniform vec3 uCenter;
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vec4 mv = viewMatrix * vec4(uCenter, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
}`;

const frag = /* glsl */ `
uniform float uAge;   // 0 .. 1 of the flash's life
uniform float uGain;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float ring = uAge * 0.85 + 0.15;            // the ring runs out to the edge
  float band = exp(-pow((r - ring) / 0.12, 2.0)) * (1.0 - uAge);
  float core = exp(-r * r / (0.08 + 0.25 * uAge)) * pow(1.0 - uAge, 2.0);
  float a = (0.75 * band + core) * uGain;
  gl_FragColor = vec4(uColor * a, a);
}`;

// A float uniform of its own class, created holding a non-integer: V8 then
// keeps `value` as an unboxed double field and a write per frame allocates
// nothing (a plain { value: 0 } shares its hidden class with every uniform
// that holds a Vector3 or a texture, so each float written to it is a new
// 16 B heap number).
class FloatUniform {
  constructor(v) {
    this.value = 0.5;
    this.value = v;
  }
}

const COLORS = {
  clean: new THREE.Color(1.0, 0.95, 0.78),
  frame: new THREE.Color(0.75, 0.62, 0.48),
  rescue: new THREE.Color(0.85, 0.88, 0.8),
};

export class HitFlash {
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uCenter: { value: new THREE.Vector3() },
        uSize: new FloatUniform(0.08),
        uAge: new FloatUniform(0),
        uGain: new FloatUniform(0),
        uColor: { value: COLORS.clean.clone() },
      },
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = 'hit-flash';
    this.mesh.frustumCulled = false; // placed in the shader
    this.mesh.renderOrder = 5; // after the opaque racket, before the interface
    this.mesh.visible = false;
    this.age = 0.5; // (a double field from the start: see FloatUniform)
    this.age = -1; // s since the flash fired (-1: none)
    this.fired = 0;
    this.fx = null; // (joinFx)
  }

  // (perf pass 7) The flash drawn with the impact effects (src/world/impactFx.js), which light the string bed at the
  // same moment: one draw per eye less. The uniforms stay what it is made of.
  joinFx(fx) {
    this.fx = fx;
    this.mesh.removeFromParent();
  }

  // position: the contact (world); speed: the ball's exit speed (m/s);
  // kind: 'clean' | 'off' | 'frame' | 'rescue'.
  fire(position, speed = 20, kind = 'clean') {
    const u = this.material.uniforms;
    const p = Math.min(1, Math.max(0, speed / HIT_FLASH.fullSpeed));
    u.uCenter.value.copy(position);
    u.uSize.value = HIT_FLASH.size[0] + (HIT_FLASH.size[1] - HIT_FLASH.size[0]) * p * (kind === 'clean' ? 1 : 0.6);
    u.uGain.value = kind === 'clean' ? 0.55 + 0.45 * p : kind === 'off' ? 0.35 + 0.25 * p : kind === 'frame' ? 0.4 : 0.25;
    u.uColor.value.copy(kind === 'frame' ? COLORS.frame : kind === 'rescue' ? COLORS.rescue : COLORS.clean);
    u.uAge.value = 0;
    this.age = 0;
    this.fired++;
    if (this.fx) this.fx.hitFlash(position, u.uSize.value, u.uColor.value, u.uGain.value, HIT_FLASH.life);
    this.mesh.visible = true;
  }

  // Call every frame (dt 0 while paused holds the flash).
  update(dt) {
    if (this.age < 0) return;
    this.age += dt > 0 ? dt : 0;
    const k = this.age / HIT_FLASH.life;
    if (k >= 1) {
      this.age = -1;
      this.mesh.visible = false;
      return;
    }
    this.material.uniforms.uAge.value = k;
  }

  // Hide at once (a new game, a session change).
  reset() {
    this.age = -1;
    this.mesh.visible = false;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

// What a hit event looks like: 'clean' | 'off' | 'frame' | 'rescue'.
// (polish pass 2: src/game/hitGrade.js grades it once for the sound, the hand and the eye; a ball Easy fetched
// is drawn as a rescued one: faint)
export function flashKind(e) {
  const g = hitGrade(e);
  return g === 'reach' ? 'rescue' : g === 'near' ? 'off' : g;
}
