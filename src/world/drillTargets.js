// The practice targets (round 6, src/game/drill.js): three zones on the far
// court, the lit one glowing with a bright edge, a slow pulse and a curtain
// of light rising 0.4 m from its edges (flat on the court 20 m away it was a
// sliver at eye height), the other two faint outlines; a hit flashes the zone and throws a small burst of
// gold sparks from the bounce. ONE mesh, ONE draw call, one program: the
// zones are quads whose corners the vertex shader places from uniform
// rectangles (uRect), the sparks are camera-facing quads the vertex shader
// flies from the burst's origin (uBurst) and collapses when it is over. A
// new layout, a lit zone, a hit or a burst is a uniform write: no geometry,
// no texture, nothing compiled or uploaded in play. Hidden outside the
// drill and Serve practice; main.js warmGPU shows it for the compile.
import * as THREE from 'three';

export const TARGET_LOOK = Object.freeze({
  lit: new THREE.Color(0xd9f23e), // the venue's accent
  idle: new THREE.Color(0xffffff),
  spark: new THREE.Color(0xffd34a),
  y: 0.012, // m above the court
  curtain: 0.4, // m: the lit zone's edges glow up this high (a flat zone 20 m away is a sliver at eye height)
  sparks: 36,
  sparkM: 0.17, // m across, at its start
  burstS: 0.9, // s a burst lasts
  flashS: 0.7, // s a hit flashes its zone
});

const vert = /* glsl */ `
attribute vec4 aInfo; // x: zone 0..2 (or -1: a spark), y, z: corner (0..1), w: a spark's seed, or a zone's part (0 its floor, 1..4 the curtain on an edge)
uniform vec4 uRect[3]; // x0, z0, x1, z1
uniform float uY;
uniform vec2 uClock; // x: the clock (s)
uniform vec4 uBurst; // the burst's origin (x, y, z) and its start (w, s)
uniform float uBurstS;
uniform float uCurtain;
uniform float uSparkM;
varying vec2 vUv;
varying vec2 vSize;
varying float vZone;
varying float vSpark;
float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  vZone = aInfo.x;
  vUv = aInfo.yz;
  vSpark = 0.0;
  if (aInfo.x >= 0.0) {
    vec4 r = aInfo.x < 0.5 ? uRect[0] : aInfo.x < 1.5 ? uRect[1] : uRect[2];
    vSize = abs(r.zw - r.xy);
    vec3 p = vec3(mix(r.x, r.z, aInfo.y), uY, mix(r.y, r.w, aInfo.z));
    if (aInfo.w > 0.5) {
      // a curtain on edge w: along it (y), up (z)
      vec2 a = aInfo.w < 1.5 ? r.xy : aInfo.w < 2.5 ? r.zy : aInfo.w < 3.5 ? r.zw : r.xw;
      vec2 b = aInfo.w < 1.5 ? r.zy : aInfo.w < 2.5 ? r.zw : aInfo.w < 3.5 ? r.xw : r.xy;
      vec2 q = mix(a, b, aInfo.y);
      p = vec3(q.x, uY + aInfo.z * uCurtain, q.y);
      vSpark = -1.0; // (a curtain)
    }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    return;
  }
  // a spark: out and up from the burst, falling, shrinking
  float age = uClock.x - uBurst.w;
  vSize = vec2(0.0);
  if (age < 0.0 || age > uBurstS) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // (collapsed, outside the clip volume)
    return;
  }
  float s = aInfo.w;
  float a = 6.2831853 * h1(s + 1.3);
  float up = 2.2 + 3.0 * h1(s + 7.1);
  float out_ = 1.2 + 2.2 * h1(s + 3.7);
  vec3 c = uBurst.xyz + vec3(cos(a) * out_ * age, up * age - 4.9 * age * age, sin(a) * out_ * age);
  c.y = max(c.y, uY + 0.01);
  float k = 1.0 - age / uBurstS;
  vSpark = k;
  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  mv.xy += (aInfo.yz - 0.5) * (uSparkM * (0.4 + 0.6 * k));
  gl_Position = projectionMatrix * mv;
}`;

const frag = /* glsl */ `
uniform float uActive;
uniform vec2 uClock;
uniform float uFlash; // the hit's start (s)
uniform float uFlashS;
uniform vec3 uLit;
uniform vec3 uIdle;
uniform vec3 uSpark;
varying vec2 vUv;
varying vec2 vSize;
varying float vZone;
varying float vSpark;
void main() {
  if (vZone < 0.0) {
    vec2 d = vUv - 0.5;
    float r = 1.0 - smoothstep(0.15, 0.5, length(d));
    gl_FragColor = vec4(uSpark * (1.4 * r), r * vSpark);
    return;
  }
  bool lit = abs(vZone - uActive) < 0.5;
  float pulse = 0.5 + 0.5 * sin(uClock.x * 3.6);
  float f = uClock.x - uFlash;
  float flash = f >= 0.0 && f < uFlashS ? 1.0 - f / uFlashS : 0.0;
  if (vSpark < -0.5) {
    // the lit zone's curtain: bright at the court, fading up
    if (!lit) discard;
    float up = 1.0 - vUv.y;
    gl_FragColor = vec4(mix(uLit, vec3(1.0), 0.5 * flash), up * up * (0.5 + 0.2 * pulse + 0.3 * flash));
    return;
  }
  // the edge: 6 cm whatever the zone's size
  vec2 m = min(vUv, 1.0 - vUv) * vSize;
  float e = min(m.x, m.y);
  float edge = 1.0 - smoothstep(0.05, 0.1, e);
  if (!lit) {
    gl_FragColor = vec4(uIdle * 0.9, 0.22 * edge);
    return;
  }
  float fill = 0.24 + 0.1 * pulse + 0.45 * flash;
  vec3 col = mix(uLit, vec3(1.0), 0.55 * flash);
  gl_FragColor = vec4(col * (1.0 + flash), clamp(fill + edge * (0.75 + 0.25 * pulse), 0.0, 1.0));
}`;

export class DrillTargets {
  constructor() {
    const S = TARGET_LOOK.sparks;
    const Z = 3 * 5; // each zone: its floor and four curtains
    const quads = Z + S;
    const info = new Float32Array(quads * 4 * 4);
    const pos = new Float32Array(quads * 4 * 3); // (unused by the shader: three wants a position)
    const index = [];
    for (let q = 0; q < quads; q++) {
      const zone = q < Z ? Math.floor(q / 5) : -1;
      const seed = q < Z ? q % 5 : (q - Z) * 1.618 + 0.37;
      const corners = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      for (let c = 0; c < 4; c++) {
        const i = (q * 4 + c) * 4;
        info[i] = zone;
        info[i + 1] = corners[c][0];
        info[i + 2] = corners[c][1];
        info[i + 3] = seed;
      }
      const b = q * 4;
      index.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
    geo.setIndex(index);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -6), 12);
    this.uniforms = {
      uRect: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
      uY: { value: TARGET_LOOK.y },
      uClock: { value: new THREE.Vector2() }, // (a vector's x: a double written in place each frame, nothing allocated)
      uActive: { value: 0 },
      uFlash: { value: -1e6 },
      uFlashS: { value: TARGET_LOOK.flashS },
      uBurst: { value: new THREE.Vector4(0, 0, 0, -1e6) },
      uBurstS: { value: TARGET_LOOK.burstS },
      uCurtain: { value: TARGET_LOOK.curtain },
      uSparkM: { value: TARGET_LOOK.sparkM },
      uLit: { value: TARGET_LOOK.lit.clone() },
      uIdle: { value: TARGET_LOOK.idle.clone() },
      uSpark: { value: TARGET_LOOK.spark.clone() },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = 'drill-targets';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    this._version = -1;
    this.now = new Float64Array(1);
  }

  // Follow the drill (drill.js Drill): its zones and the lit one, at the
  // presenter's clock this.now[0] (written before the call: no double crosses it).
  sync(drill) {
    const u = this.uniforms;
    u.uClock.value.x = this.now[0];
    if (drill.version === this._version) return;
    this._version = drill.version;
    const R = u.uRect.value;
    for (let i = 0; i < 3; i++) {
      const z = drill.zones[i];
      R[i].set(z.x0, z.z0, z.x1, z.z1);
    }
    u.uActive.value = drill.active;
  }

  // A hit on the lit zone at (x, z): its flash and a burst of sparks; t the clock.
  hit(x, y, z, t, zone) {
    const u = this.uniforms;
    u.uFlash.value = t;
    u.uActive.value = zone;
    u.uBurst.value.set(x, Math.max(TARGET_LOOK.y, y), z, t);
  }
}
