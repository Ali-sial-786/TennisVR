// Ball marks and clay dust. A ring buffer of 24 skid decals in ONE
// instanced draw, plus a small pool of dust puffs as camera-facing instanced
// quads animated entirely in the vertex shader. Both read their per-mark /
// per-puff data from uniform arrays and fade from a time uniform: update()
// writes two floats, a bounce writes a few uniform values, and no vertex
// buffer is ever re-uploaded after the first draw.
import * as THREE from 'three';
import { makeCanvas, canvasTexture, makeRng } from './textures.js';

const MAX_MARKS = 24;
const PUFFS = 6;
const PER_PUFF = 7;

function markTexture() {
  const W = 64;
  const H = 192;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const rng = makeRng(5);
  // elongated oval: soft body, slightly stronger rim, streaks along the skid
  g.translate(W / 2, H / 2);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, W / 2);
  gr.addColorStop(0, 'rgba(255,255,255,0.75)');
  gr.addColorStop(0.75, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.92, 'rgba(255,255,255,0.5)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.save();
  g.scale(1, H / W);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, W / 2, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(0,0,0,${0.15 + rng() * 0.3})`;
    g.fillRect((rng() - 0.5) * W * 0.8, (rng() - 0.5) * H * 0.9, 1 + rng() * 2, 10 + rng() * 40);
  }
  return canvasTexture(c, { anisotropy: 4 });
}

function puffTexture() {
  const N = 64;
  const c = makeCanvas(N, N);
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, N, N);
  return canvasTexture(c, { anisotropy: 1 });
}

const MARK_LOOK = {
  hard: { color: 0xe4e6d2, alpha: 0.22, life: 3.5, length: 0.1, perSpeed: 0.003 },
  grass: { color: 0x2a4a20, alpha: 0.28, life: 5, length: 0.1, perSpeed: 0.004 },
  clay: { color: 0x7b2d15, alpha: 0.62, life: 45, length: 0.1, perSpeed: 0.0085 },
};

export const MARK_LOOKS = MARK_LOOK;

// Ball marks without per-frame uploads: a mark's place, heading, size,
// strength and birth time live in two uniform arrays (indexed by the
// instance id in the vertex shader), the fade is computed from a time
// uniform. Adding a mark writes 8 floats of uniform data; nothing is ever
// re-uploaded as a buffer, neither per frame nor per bounce (the clay fade
// used to re-upload its fade attribute every frame for the 45 s a mark lives).
const markVert = /* glsl */ `
uniform vec4 uMarkA[${MAX_MARKS}]; // x, z, yaw, birth time
uniform vec4 uMarkB[${MAX_MARKS}]; // width, length, strength, 0
uniform float uTime;
uniform float uLife;
varying vec2 vUv;
varying float vFade;
void main() {
  vec4 a = uMarkA[gl_InstanceID];
  vec4 b = uMarkB[gl_InstanceID];
  float k = 1.0 - (uTime - a.w) / uLife;
  // hold, then ease out
  vFade = k <= 0.0 ? 0.0 : b.z * min(1.0, k * 1.6);
  vUv = uv;
  if (vFade <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 l = position.xz * b.xy;
  float c = cos(a.z), s = sin(a.z);
  vec3 w = vec3(a.x + l.x * c + l.y * s, 0.002, a.y - l.x * s + l.y * c);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const markFrag = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
varying vec2 vUv;
varying float vFade;
void main() {
  float a = texture2D(uMap, vUv).a * vFade;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}`;

export function createMarks({ quality = 'high' } = {}) {
  const group = new THREE.Group();
  group.name = 'bounce-marks';

  // ---------- skid decals
  const geo = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  plane.rotateX(-Math.PI / 2); // flat; local z = length direction
  geo.index = plane.index;
  geo.setAttribute('position', plane.attributes.position);
  geo.setAttribute('uv', plane.attributes.uv);
  geo.instanceCount = MAX_MARKS;
  const markA = [];
  const markB = [];
  for (let i = 0; i < MAX_MARKS; i++) {
    markA.push(new THREE.Vector4(0, 0, 0, -1e9));
    markB.push(new THREE.Vector4(0, 0, 0, 0));
  }
  const uniforms = {
    uMarkA: { value: markA },
    uMarkB: { value: markB },
    uTime: { value: 0 },
    uLife: { value: MARK_LOOK.clay.life },
    uMap: { value: markTexture() },
    uColor: { value: new THREE.Color(MARK_LOOK.clay.color) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: markVert,
    fragmentShader: markFrag,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const marks = new THREE.Mesh(geo, mat);
  marks.name = 'marks';
  marks.frustumCulled = false;
  marks.renderOrder = 1;
  group.add(marks);
  let next = 0;
  let look = MARK_LOOK.clay;
  let surface = 'clay';
  let clock = 0;

  // ---------- dust puffs (clay only): origins and birth times in a uniform
  // array too (6 puffs of 7 quads; the instance id picks its puff)
  const dustOn = quality !== 'low';
  let dust = null;
  let dustUniforms = null;
  let nextPuff = 0;
  if (dustOn) {
    const n = PUFFS * PER_PUFF;
    const q = new THREE.InstancedBufferGeometry();
    q.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    q.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    q.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(n * 4); // dir xz, rise, size
    const rng = makeRng(31);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      seed[i * 4] = Math.cos(a);
      seed[i * 4 + 1] = Math.sin(a);
      seed[i * 4 + 2] = 0.3 + rng() * 0.7;
      seed[i * 4 + 3] = 0.6 + rng() * 0.8;
    }
    q.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    q.instanceCount = n;
    const puffs = [];
    for (let i = 0; i < PUFFS; i++) puffs.push(new THREE.Vector4(0, 0, 0, -1e6));
    dustUniforms = { uTime: { value: 0 }, uPuff: { value: puffs }, uMap: { value: puffTexture() }, uColor: { value: new THREE.Color(0xe9b38c) } };
    const dm = new THREE.ShaderMaterial({
      uniforms: dustUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec4 uPuff[${PUFFS}]; // x, y, z, birth time
        varying vec2 vUv;
        varying float vAlpha;
        void main() {
          vec4 o = uPuff[gl_InstanceID / ${PER_PUFF}];
          float age = uTime - (o.w + float(gl_InstanceID % ${PER_PUFF}) * 0.012);
          float life = 1.1;
          float k = clamp(age / life, 0.0, 1.0);
          float alive = step(0.0, age) * step(age, life);
          vec3 c = o.xyz + vec3(aSeed.x, 0.0, aSeed.y) * 0.22 * (1.0 - exp(-age * 5.0)) * aSeed.z
                 + vec3(0.0, 0.04 + 0.22 * aSeed.z * (1.0 - exp(-age * 3.0)), 0.0);
          vec4 mv = modelViewMatrix * vec4(c, 1.0);
          float size = (0.05 + 0.22 * sqrt(k)) * aSeed.w * alive;
          mv.xy += position.xy * size;
          vUv = uv;
          vAlpha = (1.0 - k) * (1.0 - k) * 0.55 * alive;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying float vAlpha;
        void main() {
          float a = texture2D(uMap, vUv).a * vAlpha;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }`,
    });
    dust = new THREE.Mesh(q, dm);
    dust.name = 'dust';
    dust.frustumCulled = false;
    dust.renderOrder = 2;
    group.add(dust);
  }

  function setSurface(id) {
    surface = MARK_LOOK[id] ? id : 'hard';
    look = MARK_LOOK[surface];
    uniforms.uColor.value.set(look.color);
    uniforms.uLife.value = look.life;
    // existing marks belong to the old surface
    for (let i = 0; i < MAX_MARKS; i++) markA[i].w = -1e9;
  }

  // position: Vector3 on the court; speed: impact speed (m/s);
  // velocity (optional): ball velocity, used to orient the skid.
  function add(position, speed = 15, velocity = null) {
    const i = next;
    next = (next + 1) % MAX_MARKS;
    let yaw = 0;
    if (velocity && velocity.x * velocity.x + velocity.z * velocity.z > 1e-6) yaw = Math.atan2(velocity.x, velocity.z);
    const len = Math.min(0.45, look.length + speed * look.perSpeed);
    const width = surface === 'clay' ? 0.068 : 0.06;
    markA[i].set(position.x, position.z, yaw, clock);
    markB[i].set(width, len, look.alpha * THREE.MathUtils.clamp(0.45 + speed / 40, 0.45, 1), 0);
    if (dust && surface === 'clay') {
      const k = nextPuff;
      nextPuff = (nextPuff + 1) % PUFFS;
      dustUniforms.uPuff.value[k].set(position.x, 0.02, position.z, clock);
    }
  }

  function update(dt) {
    clock += dt;
    uniforms.uTime.value = clock;
    if (dustUniforms) dustUniforms.uTime.value = clock;
  }

  return { group, add, update, setSurface, uniforms };
}
