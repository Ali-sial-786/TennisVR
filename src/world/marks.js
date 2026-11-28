// Ball marks and clay dust. A ring buffer of 24 skid decals in ONE
// InstancedMesh (per-instance fade attribute), plus a small pool of dust puffs
// as camera-facing instanced quads animated entirely in the vertex shader.
// update() only touches a 24-float array.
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

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export function createMarks({ quality = 'high' } = {}) {
  const group = new THREE.Group();
  group.name = 'bounce-marks';

  // ---------- skid decals
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2); // flat; local z = length direction
  const fade = new Float32Array(MAX_MARKS);
  geo.setAttribute('aFade', new THREE.InstancedBufferAttribute(fade, 1));
  const mat = new THREE.MeshBasicMaterial({
    map: markTexture(),
    color: MARK_LOOK.clay.color,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
  };
  mat.customProgramCacheKey = () => 'tennis-marks-v1';
  const marks = new THREE.InstancedMesh(geo, mat, MAX_MARKS);
  marks.frustumCulled = false;
  marks.renderOrder = 1;
  _m.makeScale(0, 0, 0);
  for (let i = 0; i < MAX_MARKS; i++) marks.setMatrixAt(i, _m);
  group.add(marks);
  const birth = new Float32Array(MAX_MARKS).fill(-1e9);
  const strength = new Float32Array(MAX_MARKS);
  let next = 0;
  let look = MARK_LOOK.clay;
  let surface = 'clay';
  let clock = 0;
  let active = 0;

  // ---------- dust puffs (clay only)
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
    const origin = new Float32Array(n * 4); // xyz + birth time
    const seed = new Float32Array(n * 4); // dir xz, rise, size
    const rng = makeRng(31);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      seed[i * 4] = Math.cos(a);
      seed[i * 4 + 1] = Math.sin(a);
      seed[i * 4 + 2] = 0.3 + rng() * 0.7;
      seed[i * 4 + 3] = 0.6 + rng() * 0.8;
      origin[i * 4 + 3] = -1e6;
    }
    q.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origin, 4));
    q.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    q.instanceCount = n;
    dustUniforms = { uTime: { value: 0 }, uMap: { value: puffTexture() }, uColor: { value: new THREE.Color(0xd9916a) } };
    const dm = new THREE.ShaderMaterial({
      uniforms: dustUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 aOrigin;
        attribute vec4 aSeed;
        uniform float uTime;
        varying vec2 vUv;
        varying float vAlpha;
        void main() {
          float age = uTime - aOrigin.w;
          float life = 1.1;
          float k = clamp(age / life, 0.0, 1.0);
          float alive = step(0.0, age) * step(age, life);
          vec3 c = aOrigin.xyz + vec3(aSeed.x, 0.0, aSeed.y) * 0.22 * (1.0 - exp(-age * 5.0)) * aSeed.z
                 + vec3(0.0, 0.04 + 0.22 * aSeed.z * (1.0 - exp(-age * 3.0)), 0.0);
          vec4 mv = modelViewMatrix * vec4(c, 1.0);
          float size = (0.05 + 0.22 * sqrt(k)) * aSeed.w * alive;
          mv.xy += position.xy * size;
          vUv = uv;
          vAlpha = (1.0 - k) * (1.0 - k) * 0.42 * alive;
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
    dust.frustumCulled = false;
    dust.renderOrder = 2;
    group.add(dust);
  }

  function setSurface(id) {
    surface = MARK_LOOK[id] ? id : 'hard';
    look = MARK_LOOK[surface];
    mat.color.set(look.color);
    // existing marks belong to the old surface
    for (let i = 0; i < MAX_MARKS; i++) {
      fade[i] = 0;
      birth[i] = -1e9;
    }
    geo.attributes.aFade.needsUpdate = true;
    active = 0;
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
    _q.setFromAxisAngle(_up, yaw);
    _m.compose(_p.set(position.x, 0.002, position.z), _q, _s.set(width, 1, len));
    marks.setMatrixAt(i, _m);
    marks.instanceMatrix.needsUpdate = true;
    birth[i] = clock;
    strength[i] = look.alpha * THREE.MathUtils.clamp(0.45 + speed / 40, 0.45, 1);
    fade[i] = strength[i];
    geo.attributes.aFade.needsUpdate = true;
    active = MAX_MARKS;
    if (dust && surface === 'clay') {
      const attr = dust.geometry.attributes.aOrigin;
      const k = nextPuff;
      nextPuff = (nextPuff + 1) % PUFFS;
      for (let j = 0; j < PER_PUFF; j++) {
        const o = (k * PER_PUFF + j) * 4;
        attr.array[o] = position.x;
        attr.array[o + 1] = 0.02;
        attr.array[o + 2] = position.z;
        attr.array[o + 3] = clock + j * 0.012;
      }
      attr.needsUpdate = true;
    }
  }

  function update(dt) {
    clock += dt;
    if (dustUniforms) dustUniforms.uTime.value = clock;
    if (active === 0) return;
    let any = false;
    for (let i = 0; i < MAX_MARKS; i++) {
      if (fade[i] <= 0) continue;
      const age = clock - birth[i];
      const k = 1 - age / look.life;
      // hold, then ease out
      const f = k <= 0 ? 0 : strength[i] * Math.min(1, k * 1.6);
      fade[i] = f;
      any = true;
    }
    geo.attributes.aFade.needsUpdate = true;
    if (!any) active = 0;
  }

  return { group, add, update, setSurface };
}
