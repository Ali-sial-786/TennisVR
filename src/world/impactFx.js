// Impact effects (polish pass 2): the short visual transients of the ball's
// contacts, all in ONE instanced draw, a ring buffer of IMPACT_FX.max quads.
// Owned by the feel pass (the venue's persistent marks and the clay's slow
// dust cloud are src/world/marks.js; these complement them and are gone in
// under 0.4 s):
//
//   your contact     the string bed lights up round the contact (a soft glow
//                    on the strings' plane, carried with the racket: uBed
//                    is the racket's matrix each frame), and on a heavy hit a few felt motes fly
//                    off where the ball was struck;
//   a bounce         hard: a rubber scuff (a quick white flash along the
//                    skid); clay: a kick of grit (motes, low and fast);
//                    grass: a skid sheen (a light streak along the path)
//                    and green flecks; on a line, whatever the court: a
//                    chalk puff (white, rising): the tell for "in";
//   the net          the mesh: a ripple running out from where the ball hit
//                    it, clipped to the net; the tape: a tick of light on
//                    the cord and a short streak along it (the ball brushing
//                    the tape).
//
// Every quad is a camera-facing billboard or lies in a given plane (two
// axes); its kind, colour, size, growth, rise, birth and life are instance
// attributes written once when it is spawned (a 4-float range of five
// small buffers: ~80 B uploaded per spawn, never per frame); the fade is
// computed from a time uniform. No texture. One program (warmGPU compiles it
// with the presenter's drillObjects), drawn only while an effect is alive
// (+1 draw call then, 2 triangles a quad: at most 2 x max). Premultiplied
// blending, so one draw can lay dust down (normal) and light up (additive:
// alpha 0). Depth-tested, never depth-written, renderOrder 4 (over the
// court's marks, under the hit flash and the interface). It never hides the
// ball: every effect is small, translucent and off the ball's path within a
// frame. setLevel(): the graphics tier's share (perfGovernor.js TIER_FX
// impactFx: 1, the Performance tier 0.5: the main layer of each event only,
// dimmer; 0: none).
import * as THREE from 'three';
import { NET, COURT } from '../core/constants.js';

export const IMPACT_FX = Object.freeze({
  max: 32,
  order: 4,
  // the kinds (the fragment shader's branches)
  kind: Object.freeze({ puff: 0, ring: 1, streak: 2, flash: 3, bed: 4, motes: 5, netRing: 6, hit: 7, ball: 8, close: 9 }),
  // a line is hit when the ball's contact patch reaches its paint: within half the line's width and this of its edge
  linePatch: 0.015,
  heavyHit: 28, // m/s: a hit this fast throws felt motes
});

const K = IMPACT_FX.kind;

const vert = /* glsl */ `
attribute vec4 aA; // centre (world; the bed: racket-local), birth time
attribute vec4 aB; // u axis (0: a billboard), half size along u (m)
attribute vec4 aC; // v axis, half size along v (m)
attribute vec4 aD; // colour rgb, kind
attribute vec4 aE; // life (s), strength, growth (size x at the end), rise (m over the life) | additive flag in the sign of strength
uniform float uTime;
uniform mat4 uBed;
uniform vec3 uHead; // the ball's streak (ballView.js): its two ends
uniform vec3 uTail;
uniform float uRadius;
uniform float uOpacity;
uniform vec4 uClose; // the close call's ring: x, z, size, strength
varying vec2 vUv;
varying float vAge;
varying vec4 vCol;
varying float vKind;
varying vec3 vW;
varying float vAdd;
varying float vSeed;
void main() {
  if (gl_InstanceID >= ${IMPACT_FX.max}) {
    // (perf pass 7) the two that are moved each frame: uniforms, no birth
    vAge = 0.0;
    vAdd = 0.0;
    vSeed = 0.0;
    vUv = position.xy;
    if (gl_InstanceID == ${IMPACT_FX.max}) {
      // a ribbon from the tail to the ball that faces the eye: thin and clear at the tail
      vKind = ${IMPACT_FX.kind.ball}.0;
      vec3 h = (viewMatrix * vec4(uHead, 1.0)).xyz;
      vec3 t = (viewMatrix * vec4(uTail, 1.0)).xyz;
      float along = position.y * 0.5 + 0.5;
      vec3 d = h - t;
      float len = length(d);
      d = len > 1e-5 ? d / len : vec3(0.0, 1.0, 0.0);
      vec3 p = mix(t, h, along);
      vec3 side = normalize(cross(d, normalize(-p)) + vec3(1e-6));
      float w = mix(0.25, 0.95, along);
      vCol = vec4(0.917647, 1.0, 0.541176, uOpacity); // (0xeaff8a, as it is shown)
      vW = vec3(position.x * w, w, along); // (the side as a quotient: a quad of two triangles has no seam then)
      gl_Position = uOpacity > 0.0 ? projectionMatrix * vec4(p + side * (position.x * w * uRadius), 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    } else {
      vKind = ${IMPACT_FX.kind.close}.0;
      vCol = vec4(1.0, 0.878431, 0.290196, uClose.w); // (0xffe04a)
      vW = vec3(uClose.x + position.x * 0.175 * uClose.z, 0.006, uClose.y + position.y * 0.175 * uClose.z);
      gl_Position = uClose.w > 0.0 ? projectionMatrix * viewMatrix * vec4(vW, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    }
    return;
  }
  float age = (uTime - aA.w) / aE.x;
  vSeed = fract(aA.w * 7.31 + aA.x * 3.7);
  if (age < 0.0 || age >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vUv = position.xy;
  vAge = age;
  vKind = aD.w;
  vCol = vec4(aD.rgb, abs(aE.y));
  vAdd = aE.y < 0.0 ? 1.0 : 0.0;
  float grow = mix(1.0, aE.z, sqrt(age));
  vec3 c = aA.xyz + vec3(0.0, aE.w * age, 0.0);
  if (dot(aB.xyz, aB.xyz) < 0.25) {
    vec4 mv = viewMatrix * vec4(c, 1.0);
    mv.xy += position.xy * vec2(aB.w, aC.w) * grow;
    vW = c;
    gl_Position = projectionMatrix * mv;
  } else {
    vec3 w = c + (aB.xyz * position.x * aB.w + aC.xyz * position.y * aC.w) * grow;
    vec4 ww = aD.w > 3.5 && aD.w < 4.5 ? uBed * vec4(w, 1.0) : vec4(w, 1.0);
    vW = ww.xyz;
    gl_Position = projectionMatrix * viewMatrix * ww;
  }
}`;

const frag = /* glsl */ `
uniform float uLevel;
varying vec2 vUv;
varying float vAge;
varying vec4 vCol;
varying float vKind;
varying vec3 vW;
varying float vAdd;
varying float vSeed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 p = vUv;
  float r = length(p);
  float t = vAge;
  float fade = 1.0 - t;
  float a = 0.0;
  if (vKind > 6.5) {
    // (perf pass 7) the three that had a mesh and a draw each; no tier's share
    if (vKind < 7.5) {
      // the flash on your strings (hitFlash.js): a core, and a ring that runs out to the edge
      if (r > 1.0) discard;
      float band = exp(-pow((r - t * 0.85 - 0.15) / 0.12, 2.0)) * fade;
      float core = exp(-r * r / (0.08 + 0.25 * t)) * fade * fade;
      a = (0.75 * band + core) * vCol.a;
      gl_FragColor = vec4(min(vCol.rgb * a, 1.0) * min(a, 1.0), 0.0);
    } else {
      if (vKind < 8.5) {
        float side = vW.x / vW.y;
        a = vCol.a * vW.z * vW.z * (1.0 - side * side);
      } else {
        float e = fwidth(r);
        a = vCol.a * smoothstep(0.857 - e, 0.857, r) * (1.0 - smoothstep(1.0 - e, 1.0, r));
      }
      gl_FragColor = vec4(vCol.rgb * a, a);
    }
    return;
  }
  if (vKind < 0.5) {
    // puff: a soft cloud with a lobed edge (its own, from the seed), thinning as it spreads
    float ang = atan(p.y, p.x);
    float edge = 0.74 + 0.13 * sin(ang * 5.0 + vSeed * 6.28) + 0.09 * sin(ang * 3.0 - vSeed * 11.0);
    float body = 0.75 + 0.25 * sin(p.x * 7.0 + vSeed * 9.0) * sin(p.y * 6.0 - vSeed * 5.0);
    a = (1.0 - smoothstep(edge * 0.2, edge, r)) * body * pow(fade, 1.5);
  } else if (vKind < 1.5 || vKind > 5.5) {
    // ring: a band running out from the centre (the net's ripple is clipped to the net)
    float ring = 0.12 + 0.88 * t;
    a = exp(-pow((r - ring) / 0.1, 2.0)) * fade;
    if (vKind > 5.5) {
      float top = ${NET.centreHeight.toFixed(4)} + ${(NET.postHeight - NET.centreHeight).toFixed(4)} * min(abs(vW.x) / ${NET.singlesStickX.toFixed(4)}, 1.0);
      if (vW.y > top - 0.03 || vW.y < 0.02 || abs(vW.x) > ${NET.postX.toFixed(4)}) discard;
      a *= 0.7 + 0.3 * step(0.5, fract((vW.x + vW.y) * 40.0)); // through the mesh's squares
    }
  } else if (vKind < 2.5) {
    // streak: along u, its head at +1 bright, the tail fading toward -1
    float along = clamp((p.x + 1.0) * 0.5, 0.0, 1.0);
    a = (1.0 - smoothstep(0.35, 1.0, abs(p.y))) * smoothstep(0.0, 0.35, along) * (1.0 - smoothstep(0.7, 1.0, length(vec2(max(p.x - 0.3, 0.0) * 1.43, p.y)))) * fade;
  } else if (vKind < 3.5) {
    // flash: a hot core
    a = exp(-r * r * 5.0) * fade * fade;
  } else if (vKind < 4.5) {
    // the string bed: a soft glow round the contact, lighting the strings there (a drawn grid of its
    // own would not lie on the real strings)
    a = exp(-r * r * 3.2) * fade * fade;
  } else {
    // motes: specks flying out from the centre (the quad grows: they spread), each its own size
    vec2 cell = floor(p * 4.0);
    float h = hash(cell + 7.0 + vSeed * 13.0);
    vec2 q = fract(p * 4.0) - 0.5 - (vec2(hash(cell + 1.0), hash(cell + 2.0)) - 0.5) * 0.5;
    float d = length(q);
    float rad = 0.12 + 0.12 * hash(cell + 4.0);
    a = step(0.42, h) * (1.0 - smoothstep(rad * 0.4, rad, d)) * fade * (1.0 - smoothstep(0.7, 1.0, r));
  }
  if (r > 1.0 && abs(vKind - 2.0) > 0.5) discard;
  a *= vCol.a * uLevel;
  if (a < 0.004) discard;
  // premultiplied: alpha 0 adds light, alpha a lays colour down
  gl_FragColor = vec4(vCol.rgb * a, a * (1.0 - vAdd));
}`;

class FloatUniform {
  constructor(v) {
    this.value = 0.5;
    this.value = v;
  }
}

const COL = Object.freeze({
  chalk: [0.96, 0.96, 0.92],
  scuff: [1, 0.98, 0.92],
  grit: [0.84, 0.56, 0.42], // (lighter than the court: the dry dust over the brick)
  sheen: [0.75, 0.92, 0.6],
  fleck: [0.22, 0.4, 0.15],
  felt: [0.85, 0.95, 0.35],
  bed: [1, 0.97, 0.85],
  net: [1, 1, 1],
});

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();

export class ImpactFx {
  constructor(max = IMPACT_FX.max) {
    this.max = max;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = {};
    for (const k of ['aA', 'aB', 'aC', 'aD', 'aE']) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array((max + 2) * 4), 4); // (+ the ball's streak, the close call's ring)
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(k, a);
      this.attrs[k] = a;
    }
    // every slot born long ago: nothing drawn until spawned
    for (let i = 0; i < max; i++) {
      this.attrs.aA.array[i * 4 + 3] = -1e6;
      this.attrs.aE.array[i * 4] = 0.1;
    }
    g.instanceCount = max + 2;
    this.geometry = g;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: new FloatUniform(0),
        uLevel: new FloatUniform(1),
        uBed: { value: new THREE.Matrix4() },
        uHead: { value: new THREE.Vector3() },
        uTail: { value: new THREE.Vector3() },
        uRadius: { value: 0 },
        uOpacity: { value: 0 },
        uClose: { value: new THREE.Vector4() },
      },
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide, // (a quad on the court or the strings is seen from either side)
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      toneMapped: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = 'impact-fx';
    this.mesh.frustumCulled = false; // placed in the shader
    this.mesh.renderOrder = IMPACT_FX.order;
    this.mesh.visible = false;
    this.time = 0.5; // (a double field from the start)
    this.time = 0;
    this.until = -1; // the last effect alive ends then
    this.streakOn = false;
    this.ringOn = false;
    this.next = 0;
    this.level = 1;
    this.spawned = 0;
    this.counts = { bed: 0, motes: 0, chalk: 0, scuff: 0, grit: 0, sheen: 0, ripple: 0, tape: 0 };
  }

  // The graphics tier's share (1, 0.5 or 0).
  setLevel(k) {
    this.level = Math.max(0, Math.min(1, Number(k)));
    this.material.uniforms.uLevel.value = this.level > 0 ? 0.6 + 0.4 * this.level : 0;
  }

  // One quad. kind (K), c centre, u / v axes (null: a billboard), su / sv half sizes,
  // col [r,g,b], strength (+ normal, - additive), life, grow, rise.
  _spawn(kind, cx, cy, cz, u, v, su, sv, col, strength, life, grow = 1, rise = 0) {
    if (this.level <= 0) return;
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    const o = i * 4;
    const A = this.attrs;
    const a = A.aA.array;
    a[o] = cx;
    a[o + 1] = cy;
    a[o + 2] = cz;
    a[o + 3] = this.time;
    const b = A.aB.array;
    const c = A.aC.array;
    b[o] = u ? u.x : 0;
    b[o + 1] = u ? u.y : 0;
    b[o + 2] = u ? u.z : 0;
    b[o + 3] = su;
    c[o] = v ? v.x : 0;
    c[o + 1] = v ? v.y : 0;
    c[o + 2] = v ? v.z : 0;
    c[o + 3] = sv;
    const d = A.aD.array;
    d[o] = col[0];
    d[o + 1] = col[1];
    d[o + 2] = col[2];
    d[o + 3] = kind;
    const e = A.aE.array;
    e[o] = life;
    e[o + 1] = strength;
    e[o + 2] = grow;
    e[o + 3] = rise;
    for (const k in A) {
      A[k].addUpdateRange(o, 4);
      A[k].needsUpdate = true;
    }
    this.until = Math.max(this.until, this.time + life);
    this.mesh.visible = true;
    this.spawned++;
  }

  // Your contact: the string bed lights round it (racketMatrix: the racket's
  // pose now; contact: the strings' point, world), and a heavy hit throws felt.
  // kind: hitFlash.js flashKind ('clean' | 'off' | 'frame' | 'rescue'); face:
  // the face the ball met (+1 +Z, -1 -Z): the glow lies just off the other
  // face, the one toward you, so the strings never cover it.
  contact(racketMatrix, contact, speed = 20, kind = 'clean', face = 1) {
    if (this.level <= 0 || !racketMatrix || !contact) return;
    const p = Math.max(0, Math.min(1, speed / 40));
    if (kind === 'clean' || kind === 'off') {
      // the contact in the racket's own frame (the glow rides with the racket)
      this.material.uniforms.uBed.value.copy(racketMatrix);
      _m.copy(racketMatrix).invert();
      _v.copy(contact).applyMatrix4(_m);
      const clean = kind === 'clean';
      this._spawn(K.bed, _v.x, _v.y, face < 0 ? 0.004 : -0.004, X, Y, clean ? 0.075 + 0.03 * p : 0.06, clean ? 0.09 + 0.035 * p : 0.07, COL.bed, -(clean ? 0.55 + 0.35 * p : 0.35), 0.11 + 0.04 * p, 1.25);
      this.counts.bed++;
    }
    if (this.level >= 1 && speed >= IMPACT_FX.heavyHit && kind !== 'rescue') {
      this._spawn(K.motes, contact.x, contact.y, contact.z, null, null, 0.05, 0.05, COL.felt, 0.5, 0.22, 3.2, 0.02);
      this.counts.motes++;
    }
  }

  // Keep the string bed's glow on the racket (each frame, the racket's pose).
  followRacket(racketMatrix) {
    if (this.mesh.visible && racketMatrix) this.material.uniforms.uBed.value.copy(racketMatrix);
  }

  // A bounce at `p` (world) on `surface`, incoming `vel` (world, optional),
  // impact speed `speed` (m/s, vertical). line: it touched a line's paint.
  bounce(p, surface = 'hard', vel = null, speed = 5, line = false) {
    if (this.level <= 0 || !p) return;
    const y = 0.004;
    let dx = 0;
    let dz = 1;
    if (vel && vel.x * vel.x + vel.z * vel.z > 1e-6) {
      const h = Math.sqrt(vel.x * vel.x + vel.z * vel.z);
      dx = vel.x / h;
      dz = vel.z / h;
    }
    _U.set(dx, 0, dz);
    _V.set(-dz, 0, dx);
    const k = Math.max(0.3, Math.min(1, speed / 9));
    if (line) {
      // the chalk: a white puff off the line, rising (the tell for "in"); on a hard court's paint smaller
      const hard = surface === 'hard';
      this._spawn(K.puff, p.x + dx * 0.04, 0.03, p.z + dz * 0.04, null, null, hard ? 0.05 : 0.07, hard ? 0.05 : 0.07, COL.chalk, hard ? 0.55 : 0.8, 0.36, hard ? 2.2 : 2.6, hard ? 0.05 : 0.12);
      this.counts.chalk++;
      if (this.level < 1) return;
    }
    if (surface === 'clay') {
      this._spawn(K.motes, p.x + dx * 0.08, 0.03, p.z + dz * 0.08, null, null, 0.06, 0.045, COL.grit, 0.85, 0.3, 2.6 + 1.2 * k, 0.05);
      if (this.level >= 1) this._spawn(K.puff, p.x + dx * 0.12, 0.04, p.z + dz * 0.12, null, null, 0.05, 0.035, COL.grit, 0.35, 0.32, 3, 0.06); // (a quick low puff ahead of the venue's slow cloud)
      this.counts.grit++;
    } else if (surface === 'grass') {
      const len = 0.16 + 0.14 * k;
      this._spawn(K.streak, p.x + dx * len * 0.6, y, p.z + dz * len * 0.6, _U, _V, len, 0.035, COL.sheen, -0.4, 0.34, 1.1);
      this.counts.sheen++;
      if (this.level >= 1) this._spawn(K.motes, p.x + dx * 0.1, 0.025, p.z + dz * 0.1, null, null, 0.05, 0.035, COL.fleck, 0.6, 0.26, 2.4, 0.04);
    } else {
      this._spawn(K.streak, p.x + dx * 0.05, y, p.z + dz * 0.05, _U, _V, 0.07 + 0.04 * k, 0.03, COL.scuff, -0.28 * k, 0.16, 1.15);
      this.counts.scuff++;
    }
  }

  // The ball on the net at `p` (world): 'mesh' a ripple out from it; 'tape' a tick on the cord and a streak along it.
  net(p, kind = 'mesh', speed = 15) {
    if (this.level <= 0 || !p) return;
    const k = Math.max(0.3, Math.min(1, speed / 25));
    if (kind === 'tape') {
      const top = netTop(p.x);
      this._spawn(K.flash, p.x, top, p.z, null, null, 0.06, 0.06, COL.net, -0.8, 0.12, 1.6);
      if (this.level >= 1) this._spawn(K.streak, p.x, top, p.z + 0.001, XW, YW, 0.22 + 0.15 * k, 0.012, COL.net, -0.5, 0.2, 1.3);
      this.counts.tape++;
    } else if (kind === 'mesh') {
      this._spawn(K.netRing, p.x, Math.max(0.05, p.y), 0.002, XW, YW, 0.6, 0.6, COL.net, -0.38 * k, 0.36, 1.25);
      this.counts.ripple++;
    }
  }

  update(dt) {
    this.time += dt > 0 ? dt : 0;
    this.material.uniforms.uTime.value = this.time;
    if (this.mesh.visible) this._show();
  }

  _show() {
    this.mesh.visible = this.streakOn || this.ringOn || this.time <= this.until + 0.05;
  }

  // (perf pass 7) The ball's streak: ballView.js's own uniforms, drawn here (joinFx).
  streak(on) {
    if (this.streakOn === on) return;
    this.streakOn = on;
    if (!on) this.material.uniforms.uOpacity.value = 0;
    this._show();
  }

  // The ring round a close call: where, how big (1: 0.175 m), how strong (0: none). presenter.js _updateRing.
  closeRing(x, z, size, strength) {
    this.material.uniforms.uClose.value.set(x, z, size, strength);
    this.ringOn = strength > 0;
    this._show();
  }

  // The flash on your strings (hitFlash.js fire); on every tier at its full strength.
  hitFlash(p, size, color, gain, life) {
    const level = this.level;
    this.level = 1;
    this._spawn(K.hit, p.x, p.y, p.z, null, null, size, size, [color.r, color.g, color.b], -gain, life);
    this.level = level;
  }

  // Nothing alive any more (a new game, a session change).
  reset() {
    for (let i = 0; i < this.max; i++) this.attrs.aA.array[i * 4 + 3] = -1e6;
    this.attrs.aA.needsUpdate = true;
    this.until = -1;
    this._show();
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

const X = Object.freeze(new THREE.Vector3(1, 0, 0)); // the racket's across (local)
const Y = Object.freeze(new THREE.Vector3(0, 1, 0)); // ... its length
const XW = X;
const YW = Y;
const _U = new THREE.Vector3();
const _V = new THREE.Vector3();

function netTop(x) {
  const ax = Math.abs(x);
  return ax >= NET.singlesStickX ? NET.postHeight : NET.centreHeight + (NET.postHeight - NET.centreHeight) * (ax / NET.singlesStickX);
}

// Did a bounce at (x, z) touch a line's paint? The court's lines (singles
// and doubles sidelines, the baselines, the service lines and the centre
// service line), each `COURT.lineWidth` wide (the baselines wider); the
// ball's contact patch reaches IMPACT_FX.linePatch past its centre.
export function onLine(x, z) {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  const w = COURT.lineWidth / 2 + IMPACT_FX.linePatch;
  const wb = COURT.baselineWidth / 2 + IMPACT_FX.linePatch;
  if (az <= COURT.halfLength + wb && (Math.abs(ax - COURT.singlesHalf) <= w || Math.abs(ax - COURT.doublesHalf) <= w)) return true;
  if (ax <= COURT.doublesHalf + w && Math.abs(az - COURT.halfLength) <= wb) return true;
  if (ax <= COURT.singlesHalf + w && Math.abs(az - COURT.serviceLine) <= w) return true;
  if (az <= COURT.serviceLine + w && ax <= w) return true;
  return false;
}

